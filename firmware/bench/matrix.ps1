# Run from the repository root. Everything under target/matrix-* stays private.
param(
    [ValidateSet('Build','Flash','Run','Check','SelfTest')] [string]$Action = 'Check',
    [ValidatePattern('^[a-f0-9]{12}$')] [string]$BuildId,
    [ValidatePattern('^[ABCDEF]+$')] [string]$Modes = 'ABCDE',
    [ValidateRange(1,5)] [int]$Repeats = 5,
    [string]$PythonPath = 'python.exe',
    [switch]$Unloaded,
    [string]$TargetDir = 'C:\sbr'
)
$ErrorActionPreference = 'Stop'
if ($Unloaded -and ($Modes -ne 'B' -or $Action -ne 'Run')) {
    throw 'Unloaded comparison requires -Action Run -Modes B with Grove physically disconnected.'
}
. "$PSScriptRoot\..\serial.ps1"
$partition = "$PSScriptRoot\..\partitions_8mb_ota.csv"
function Get-StickPort {
    $ports = @(Get-PnpDevice -PresentOnly -Class Ports -ErrorAction SilentlyContinue |
        Where-Object { $_.InstanceId -like 'USB\VID_303A&PID_1001&MI_00\*' })
    if ($ports.Count -ne 1 -or $ports[0].FriendlyName -notmatch '\((COM\d+)\)') {
        throw 'Expected exactly one ESP USB serial device.'
    }
    return $Matches[1]
}
function Get-ReceiptCount {
    $snapshot = Join-Path $run ([guid]::NewGuid().ToString('N'))
    docker compose -f "$PSScriptRoot\docker-compose.yml" cp stockbot:/data $snapshot
    if ($LASTEXITCODE) { throw 'Bench snapshot failed' }
    $count = & $PythonPath "$PSScriptRoot\receipts.py" "$snapshot\pantry.db"
    if ($LASTEXITCODE -or $count -notmatch '^\d+$') { throw 'Receipt count unavailable' }
    return [int]$count
}
if ($Action -eq 'Build') {
    $env:STOCKBOT_MATRIX = '1'
    $env:STOCKBOT_BENCH_CA = (Resolve-Path target/bench-tls/ca.pem).Path
    & "$PSScriptRoot\..\stockbot.ps1" Build -PythonPath $PythonPath -TargetDir $TargetDir
    $BuildId = $env:STOCKBOT_BUILD_SHA
    $release = "$TargetDir\xtensa-esp32s3-espidf\release"
    $boots = @(Get-ChildItem "$release\build" -Recurse -Filter bootloader.bin |
        Where-Object { $_.FullName -like '*esp-idf-sys*' })
    if ($boots.Count -ne 1) { throw 'Ambiguous bootloader' }
    $dir = New-Item -ItemType Directory -Path "target/matrix-$BuildId"
    Copy-Item "$release\stockbot-scanner-esp" $dir
    Copy-Item $boots[0].FullName $dir
    Copy-Item $partition $dir
    $hashes = @{}
    foreach ($file in Get-ChildItem $dir -File) { $hashes[$file.Name] = (Get-FileHash $file).Hash }
    @{ build=$BuildId; base=(git rev-parse HEAD); hashes=$hashes } |
        ConvertTo-Json | Set-Content "$dir\manifest.json"
}
if ($Action -notin 'Check','SelfTest' -and !$BuildId) { throw 'Specify -BuildId' }
if ($BuildId) {
    $dir = (Resolve-Path "target/matrix-$BuildId").Path
    $manifest = Get-Content "$dir\manifest.json" -Raw | ConvertFrom-Json
    if ($manifest.build -ne $BuildId) { throw 'Build mismatch' }
    foreach ($name in 'stockbot-scanner-esp','bootloader.bin','partitions_8mb_ota.csv') {
        if ((Get-FileHash "$dir\$name").Hash -ne $manifest.hashes.$name) { throw "Hash mismatch $name" }
    }
    if ((Get-FileHash $partition).Hash -ne $manifest.hashes.'partitions_8mb_ota.csv') { throw 'Partition mismatch' }
    $elf = "$dir\stockbot-scanner-esp"
    $image = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($elf))
    if (!$image.Contains("MATRIX $BuildId ") -or !$image.Contains('stockbot-fw-target:sticks3_u173')) {
        throw 'Missing StickS3 matrix identity'
    }
    Write-Host "Verified $BuildId" $manifest.hashes.'stockbot-scanner-esp'
    if ($Action -eq 'Build') { return }
}
$run = New-Item -ItemType Directory -Path ("target/matrix-run-" + [guid]::NewGuid().ToString('N'))
if ($Action -ne 'SelfTest') {
$before = Get-ReceiptCount
Write-Host "Private evidence $run baseline=$before"
if ($Action -eq 'Check') { return }
if ($Action -eq 'Flash') {
    $port = Get-StickPort
    Write-Host "Flashing $BuildId to $port"
    & "$HOME\.cargo\bin\espflash.exe" flash --port $port --flash-size 8mb --before usb-reset --bootloader "$dir\bootloader.bin" --partition-table $partition $elf
    if ($LASTEXITCODE) { throw 'Flash failed' }
    Start-Sleep -Seconds 4
}
$port = Get-StickPort
$device = Open-SerialDevice $port
}
$script:boot = ''
$script:partial = ''
$log = "$run\events.log"
function Write-Event([string]$line) {
    Add-Content $log ("{0:o} {1}" -f [DateTime]::UtcNow,$line)
}
function Wait-Mode([string]$mode,[int]$duration) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $start = $null
    $previous = 0
    $supply = [int]($mode -notin '0','A')
    $wifi = if ($mode -in 'B','D','F') { 'off' } else { 'up' }
    $ready = if ($Unloaded) { 0 } else { $supply }
    $railAt = $null
    $decode = [int]($mode -in 'D','E')
    while ($timer.Elapsed.TotalSeconds -lt ($duration + 30)) {
        $script:partial += $device.ReadExisting()
        while (($eol = $script:partial.IndexOf([char]10)) -ge 0) {
            $line = Format-SerialLine $script:partial.Substring(0,$eol).Trim()
            $script:partial = $script:partial.Substring($eol+1)
            if ($line -match '^CHARGER usb=([01]) enabled=([01]) restore=([01])$') {
                Write-Event $line
                if ($mode -eq 'F' -and $null -ne $start -and $line -ne 'CHARGER usb=1 enabled=0 restore=1') {
                    throw 'Charger control diverged'
                }
            }
            if ($line -match 'power: vbat=\d+ low=\d+ vin=\d+ out=\d+ cfg=0x[0-9a-f]+') { Write-Event $Matches[0] }
            if ($line -match 'out=(\d+) cfg=0x1f') {
                if ([int]$Matches[1] -ge 4500) { $railAt = $timer.Elapsed.TotalSeconds }
                else { $railAt = $null }
            }
            if ($line -match 'power: before this reset: (\{[a-zA-Z0-9",:]+\})') { Write-Event $Matches[0] }
            if ($line -match 'scanner: trigger mode readback failed|scanner: U173 not found|scanner: U173 read failed') { Write-Event $Matches[0] }
            if ($line -match 'scanner: read at \d+') { Write-Event $Matches[0] }
            if ($line -match '"bootId":"[a-z0-9-]+","firmware":"[a-z0-9.-]+","build":"[a-z0-9.-]+","target":"[a-z0-9_]+","reset":"[a-z0-9_]+","storage":"[a-z0-9_]+","uptimeS":\d+') { Write-Event $Matches[0] }
            if ($line -notmatch '^MATRIX ([a-f0-9]{12}) ([a-f0-9]{8}) (\d+) ([0A-F]) ([012]) (\w+) ([01]) ([01]) (\w+)$') { continue }
            Write-Event $line
            if ($Matches[1] -ne $BuildId) { throw 'Unexpected running firmware' }
            if ($script:boot -and $script:boot -ne $Matches[2]) { throw "Unexpected reset $($Matches[9])" }
            if (!$script:boot -and $Matches[9] -eq 'Brownout') { throw 'Brownout at baseline' }
            $script:boot = $Matches[2]
            $now = [long]$Matches[3]
            if ($Matches[4] -ne $mode -or $Matches[5] -ne "$supply" -or $Matches[6] -ne $wifi -or
                $Matches[7] -ne "$ready" -or $Matches[8] -ne "$decode") {
                if ($null -ne $start) { throw "Mode $mode diverged" }
                continue
            }
            if ($Unloaded -and $mode -eq 'B' -and ($null -eq $railAt -or $timer.Elapsed.TotalSeconds - $railAt -gt 3)) {
                if ($null -ne $start) { throw 'Unloaded output unconfirmed' }
                continue
            }
            if ($null -eq $start) { $start = $now }
            elseif ($now -le $previous -or $now - $previous -gt 3500) { throw 'Telemetry gap' }
            $previous = $now
            if ($now - $start -ge $duration * 1000) { return }
        }
        Start-Sleep -Milliseconds 40
    }
    throw "No verified $mode interval"
}
if ($Action -eq 'SelfTest') {
    $BuildId = '012345abcdef'
    $device = [pscustomobject]@{data=''}
    $device | Add-Member ScriptMethod ReadExisting { $this.data }
    foreach ($case in '0 0 up 0 0','A 0 up 0 0','B 1 off 1 0','C 1 up 1 0','D 1 off 1 1','E 1 up 1 1','F 1 off 1 0') {
        $device.data = (0..120 | ForEach-Object {
            "MATRIX $BuildId abcdef00 $($_ * 1000) $case PowerOn" + [char]10
        }) -join ''
        Wait-Mode $case.Substring(0,1) 120
    }
    foreach ($fault in 'abcdef00 2000 A 1 up 0 0 PowerOn','abcdef01 2000 A 0 up 0 0 Brownout') {
        $device.data = "MATRIX $BuildId abcdef00 1000 A 0 up 0 0 PowerOn" + [char]10 + "MATRIX $BuildId $fault" + [char]10
        try { Wait-Mode 'A' 120; throw 'Missed fault' }
        catch { if ($_.Exception.Message -notmatch 'diverged|Unexpected reset Brownout') { throw } }
    }
    $Unloaded = $true
    $device.data = ("power: vbat=4030 low=4030 vin=5080 out=5020 cfg=0x1f" + [char]10 +
        "MATRIX $BuildId abcdef00 1000 B 1 off 0 0 PowerOn" + [char]10 +
        "MATRIX $BuildId abcdef00 2000 B 1 off 0 0 PowerOn" + [char]10)
    Wait-Mode 'B' 1
    $device.data = $device.data.Replace('2000 B 1 off 0','2000 B 1 off 1')
    try { Wait-Mode 'B' 1; throw 'Missed connected reader' }
    catch { if ($_.Exception.Message -notmatch 'diverged') { throw } }
    Write-Host 'Six simulated modes, unloaded output, drift and brownout detection passed'
    return
}
try {
    Write-Event "Start $port $BuildId baseline=$before unloaded=$Unloaded"
    Wait-Mode '0' 3
    $device.WriteLine('!tlm')
    foreach ($mode in $Modes.ToUpperInvariant().ToCharArray()) {
        foreach ($i in 1..$Repeats) {
            Write-Host "Starting $mode $i"
            Write-Event "Start $mode $i"
            $device.WriteLine("!matrix $mode")
            Wait-Mode "$mode" 120
            $device.WriteLine('!matrix stop')
            Wait-Mode '0' 3
            Write-Event "Pass $mode $i"
        }
    }
} catch {
    Write-Event "Stopped $($_.Exception.Message)"
    throw
} finally {
    try { if ($script:boot) { $device.WriteLine('!matrix stop') } } catch { Write-Warning 'Stop unavailable. Device timeout applies.' }
    $device.Dispose()
    $after = Get-ReceiptCount
    Write-Event "Receipts delta=$($after-$before)"
    Write-Host "Receipt delta $($after-$before)"
}
