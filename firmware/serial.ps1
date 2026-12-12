# Serial capture and bench console for the StickS3. Loaded by stockbot.ps1.
# `espflash monitor` records nothing when its output is redirected, so this reads the port itself.

function Format-SerialLine {
    param([string]$Line)
    $clean = $Line -replace "$([char]27)\[[0-9;]*m", ''
    if ($clean -match '(?i)token|password|passwd|ssid|SBP-|SBSETUP|barcode|credential|wifi: connecting to (?!the saved network)') {
        return '[redacted line containing a credential or scan field]'
    }
    return $clean
}

function Open-SerialDevice {
    param([string]$Name)
    $device = New-Object System.IO.Ports.SerialPort $Name, 115200
    $device.DtrEnable = $false
    $device.RtsEnable = $false
    $device.ReadTimeout = 200
    $device.WriteTimeout = 1000
    $device.Open()
    return $device
}

# RTS drives the chip's reset line. Windows only passes an RTS change on when DTR is written too.
function Reset-SerialDevice {
    param($Device)
    $Device.DtrEnable = $false
    $Device.RtsEnable = $true
    $Device.DtrEnable = $false
    Start-Sleep -Milliseconds 100
    $Device.RtsEnable = $false
    $Device.DtrEnable = $false
}

# -Send takes "seconds:command" items. -CommandFile is read as it grows, one command per line.
function Invoke-SerialSession {
    param(
        [Parameter(Mandatory = $true)][string]$PortName,
        [Parameter(Mandatory = $true)][string]$Destination,
        [int]$Seconds = 15,
        [string[]]$Send = @(),
        [string]$CommandFile,
        [switch]$NoReset
    )
    if ($Seconds -le 0) { return }
    $schedule = @(foreach ($item in $Send) {
            if ($item -notmatch '^(\d+):(.+)$') { throw "Send items look like 10:!reboot, not '$item'." }
            [pscustomobject]@{ At = [int]$Matches[1]; Command = $Matches[2]; Sent = $false }
        })
    $writer = New-Object System.IO.StreamWriter $Destination, $true, (New-Object System.Text.UTF8Encoding $false)
    $writer.AutoFlush = $true
    $note = { param($text) $writer.WriteLine("$([DateTime]::UtcNow.ToString('HH:mm:ss.fff')) $text") }
    $device = $null
    $partial = ''
    $sentFromFile = 0
    $clock = [Diagnostics.Stopwatch]::StartNew()
    try {
        & $note "# capture on $PortName"
        $device = Open-SerialDevice $PortName
        if (-not $NoReset) { & $note '# reset'; Reset-SerialDevice $device }
        while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
            try {
                if (-not $device) { $device = Open-SerialDevice $PortName; & $note '# port reopened' }
                $commands = @()
                foreach ($step in $schedule) {
                    if (-not $step.Sent -and $clock.Elapsed.TotalSeconds -ge $step.At) {
                        $commands += $step.Command
                        $step.Sent = $true
                    }
                }
                if ($CommandFile -and (Test-Path -LiteralPath $CommandFile)) {
                    $all = @(Get-Content -LiteralPath $CommandFile)
                    if ($all.Count -gt $sentFromFile) {
                        $commands += $all[$sentFromFile..($all.Count - 1)]
                        $sentFromFile = $all.Count
                    }
                }
                foreach ($command in $commands) {
                    if (-not $command) { continue }
                    & $note "> $($command -replace '\d{6,}', '#')"
                    $device.Write("$command`n")
                }
                $partial += $device.ReadExisting()
                while (($end = $partial.IndexOf("`n")) -ge 0) {
                    & $note (Format-SerialLine $partial.Substring(0, $end).TrimEnd("`r"))
                    $partial = $partial.Substring($end + 1)
                }
            } catch [System.IO.IOException], [System.InvalidOperationException], [System.UnauthorizedAccessException], [System.TimeoutException] {
                # The port drops while the chip re-enumerates.
                & $note "# port lost: $($_.Exception.GetType().Name)"
                if ($device) { try { $device.Close() } catch { Write-Verbose "close: $_" } }
                $device = $null
                Start-Sleep -Milliseconds 300
            }
            Start-Sleep -Milliseconds 20
        }
        if ($partial) { & $note (Format-SerialLine $partial) }
    } finally {
        if ($device) { try { $device.Close() } catch { Write-Verbose "close: $_" } }
        $writer.Dispose()
    }
}
