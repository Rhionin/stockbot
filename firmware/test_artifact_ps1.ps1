$ErrorActionPreference = 'Stop'
foreach ($name in @('stockbot.ps1', 'artifact.ps1', 'serial.ps1')) {
    $tokens = $null
    $errors = $null
    [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw "$name parse failed: $errors" }
}
. (Join-Path $PSScriptRoot 'serial.ps1')
. (Join-Path $PSScriptRoot 'artifact.ps1')
$realPortSelector = ${function:Select-TargetPort}
$pins = @{ ESPFLASH_VERSION = '3.3.0' }
$root = Join-Path $env:TEMP "stockbot-bundle-test-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory $root | Out-Null
try {
    foreach ($name in @('stockbot-scanner-esp', 'bootloader.bin', 'partitions_8mb_ota.csv', 'firmware.bin')) {
        [IO.File]::WriteAllText((Join-Path $root $name), "fixture stockbot-fw-target:sticks3_u173`0")
    }
    $env:GITHUB_REPOSITORY = 'Rhionin/stockbot'
    $env:GITHUB_RUN_ID = '12345'
    $env:FIRMWARE_SOURCE_SHA = 'a' * 40
    $env:GITHUB_SHA = 'b' * 40
    $env:ESPFLASH_VERSION = '3.3.0'
    $env:ESP_IDF_VERSION = 'v5.3.2'
    & python.exe (Join-Path $PSScriptRoot '../scripts/firmware_bundle.py') $root 'sticks3_u173'
    if ($LASTEXITCODE -ne 0) { throw 'Real CI manifest generator failed.' }
    $manifestPath = Join-Path $root 'manifest.json'
    $original = Get-Content $manifestPath -Raw
    $BundlePath = $root
    $RunId = $null
    $script:commands = @()
    function Get-FlashTool { return 'test-espflash' }
    function Select-TargetPort { return 'COM4' }
    function Run-Tool { param($Name, $Arguments); $script:commands += ,@($Name, $Arguments) }
    Invoke-ArtifactFlash
    if ($script:commands.Count -ne 1) { throw 'Valid bundle must flash exactly once.' }
    $arguments = $script:commands[0][1]
    foreach ($flag in @('--flash-size', '8mb', '--before', 'usb-reset', '--port', 'COM4')) {
        if ($flag -notin $arguments) { throw "Missing flash argument: $flag" }
    }
    if ((Join-Path $root 'bootloader.bin') -notin $arguments -or
        (Join-Path $root 'partitions_8mb_ota.csv') -notin $arguments) { throw 'Must flash bundled bootloader and partitions.' }
    foreach ($failure in @('hash', 'target', 'runConflict', 'missingFile', 'size')) {
        $original | Set-Content $manifestPath
        $manifest = $original | ConvertFrom-Json
        $RunId = $null
        switch ($failure) {
            hash { $manifest.files.'bootloader.bin'.sha256 = '0' * 64 }
            target { $manifest.target = 'atoms3lite_u173_bench' }
            runConflict { $RunId = '12345' }
            missingFile { Rename-Item (Join-Path $root 'bootloader.bin') 'bootloader.hidden' }
            size { $manifest.files.'bootloader.bin'.size += 1 }
        }
        $manifest | ConvertTo-Json -Depth 6 | Set-Content $manifestPath
        $script:commands = @()
        $rejected = $false
        try { Invoke-ArtifactFlash } catch { $rejected = $true }
        if (-not $rejected -or $script:commands.Count) { throw "Invalid bundle reached flash: $failure" }
        if ($failure -eq 'missingFile') { Rename-Item (Join-Path $root 'bootloader.hidden') 'bootloader.bin' }
    }
    # The real helper must route artifact actions before looking for Python or Cargo.
    $manifest.target = 'wrong_target'
    $manifest | ConvertTo-Json -Depth 6 | Set-Content $manifestPath
    $pwsh = (Get-Process -Id $PID).Path
    # Windows PowerShell 5.1 turns captured stderr into a terminating error under 'Stop'.
    $ErrorActionPreference = 'Continue'
    $output = & $pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'stockbot.ps1') FlashArtifact -BundlePath $root -PythonPath 'missing-python.exe' 2>&1
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -eq 0 -or ($output | Out-String) -notmatch 'Unsupported or mismatched') {
        throw 'Artifact dispatch must validate the bundle before any build-tool setup.'
    }
    $LASTEXITCODE = 0
    # Re-enumeration must reject the old COM port after a download-mode transition.
    Set-Item function:Select-TargetPort $realPortSelector
    $script:ports = @('COM3')
    function Get-CurrentSerialPorts { return $script:ports }
    function Get-CimInstance { return @() }
    $Port = 'COM3'
    if ((Select-TargetPort) -ne 'COM3') { throw 'Explicit normal-mode port should work.' }
    $script:ports = @('COM4')
    $rejected = $false
    try { Select-TargetPort | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw 'Stale COM3 must fail after the device moves to COM4.' }
    $Port = 'COM4'
    if ((Select-TargetPort) -ne 'COM4') { throw 'New download-mode port should work.' }
    $original | Set-Content $manifestPath
    # Report collection must never infer success from a completed flash.
    function Read-Host { return 'skipped' }
    $RunId = $null
    $CaptureSeconds = 0
    $ReportDirectory = Join-Path $root 'report'
    Invoke-BenchReport
    $report = Get-Content (Join-Path $ReportDirectory 'results.md') -Raw
    if ($report -notmatch ('a' * 40) -or $report -notmatch '12345' -or
        $report -match '\| pass \|' -or $report -notmatch '\| RecoverableI2C \| skipped \|') {
        throw 'Bench report must preserve firmware identity and explicit skipped observations.'
    }
    # The serial session must log what the device says, redact it, and send scheduled commands.
    $script:written = ''
    $script:chunks = New-Object System.Collections.Queue
    foreach ($chunk in @("boot ok`r`nWi-Fi ssid Hom", "eNet`r`nTLM {`"t`":`"amp`"}`r`n")) { $script:chunks.Enqueue($chunk) }
    function Open-SerialDevice {
        $device = [pscustomobject]@{ DtrEnable = $false; RtsEnable = $false }
        $device | Add-Member ScriptMethod ReadExisting { if ($script:chunks.Count) { $script:chunks.Dequeue() } else { '' } }
        $device | Add-Member ScriptMethod Write { param($text) $script:written += $text }
        $device | Add-Member ScriptMethod Close { }
        return $device
    }
    $serialLog = Join-Path $root 'serial.log'
    Invoke-SerialSession -PortName 'COM4' -Destination $serialLog -Seconds 1 -Send @('0:!scan 041220576463')
    $captured = Get-Content $serialLog -Raw
    if ($captured -notmatch 'boot ok' -or $captured -notmatch 'TLM \{"t":"amp"\}') { throw 'Device lines must be logged.' }
    if ($captured -match 'HomeNet' -or $captured -match '041220576463') { throw 'Network names and barcodes must not be logged.' }
    if ($script:written -ne "!scan 041220576463`n") { throw 'Scheduled command must reach the device once.' }

    Write-Host 'Artifact generator, manifest validation, flash dispatch and serial capture tests passed.'
} finally {
    Remove-Item $root -Recurse -Force
}
exit 0
