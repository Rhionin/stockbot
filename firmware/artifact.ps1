# Loaded by stockbot.ps1 before any local build preflight.
function Read-FlashBundle {
    param([string]$Directory)
    $directoryInfo = Get-Item -LiteralPath $Directory -ErrorAction Stop
    if (-not $directoryInfo.PSIsContainer -or ($directoryInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'BundlePath must be a real directory containing an extracted CI bundle.'
    }
    $manifest = Get-Content -LiteralPath (Join-Path $Directory 'manifest.json') -Raw | ConvertFrom-Json
    if ($manifest.schemaVersion -ne 1 -or $manifest.repository -cne 'Rhionin/stockbot' -or
        $manifest.target -cne 'sticks3_u173' -or $manifest.flashSize -cne '8mb' -or
        $manifest.sourceSha -cnotmatch '^[0-9a-f]{40}$' -or $manifest.runId -notmatch '^[0-9]+$' -or
        $manifest.espflashVersion -ne $pins.ESPFLASH_VERSION) {
        throw 'Unsupported or mismatched StickS3 flash bundle manifest.'
    }
    foreach ($name in @('stockbot-scanner-esp', 'bootloader.bin', 'partitions_8mb_ota.csv', 'firmware.bin')) {
        $expected = $manifest.files.PSObject.Properties[$name].Value
        $file = Get-Item -LiteralPath (Join-Path $Directory $name) -ErrorAction Stop
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            -not $expected -or $expected.size -le 0 -or $file.Length -ne $expected.size -or
            $expected.sha256 -notmatch '^[0-9a-fA-F]{64}$' -or
            (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $expected.sha256) {
            throw "Bundle file failed verification: $name"
        }
    }
    $elf = [IO.File]::ReadAllBytes((Join-Path $Directory 'stockbot-scanner-esp'))
    $markers = [regex]::Matches([Text.Encoding]::ASCII.GetString($elf), 'stockbot-fw-target:([a-z0-9_]+)')
    if ($markers.Count -eq 0 -or @($markers | Where-Object { $_.Groups[1].Value -cne 'sticks3_u173' }).Count -gt 0) {
        throw 'The bundle ELF does not match the StickS3 target.'
    }
    return $manifest
}

function Get-ArtifactBundle {
    if ($BundlePath -and $RunId) { throw 'Choose either RunId or BundlePath.' }
    if ($BundlePath) {
        return (Resolve-Path -LiteralPath $BundlePath).Path
    }
    if ($RunId -notmatch '^[0-9]+$') { throw 'Supply a successful CI RunId, or an extracted BundlePath.' }
    if (-not (Get-Command gh.exe -ErrorAction SilentlyContinue)) {
        throw 'Install GitHub CLI (winget install GitHub.cli), run gh auth login, then retry.'
    }
    $raw = & gh.exe api "repos/Rhionin/stockbot/actions/runs/$RunId"
    if ($LASTEXITCODE -ne 0) { throw 'Could not read CI run. Check gh auth status and RunId.' }
    $run = $raw | ConvertFrom-Json
    if ($run.status -ne 'completed' -or $run.conclusion -ne 'success' -or
        $run.path -notin @('.github/workflows/firmware-rust.yml', '.github/workflows/ci.yml')) {
        throw 'Select a completed, successful firmware or CI workflow run.'
    }
    $destination = Join-Path $env:TEMP "stockbot-artifact-$RunId-$([guid]::NewGuid().ToString('N'))"
    Run-Tool 'gh.exe' @('run', 'download', $RunId, '--repo', 'Rhionin/stockbot', '--name', 'firmware-rust-sticks3_u173', '--dir', $destination)
    $manifest = Read-FlashBundle $destination
    if ([string]$manifest.runId -ne $RunId -or $manifest.sourceSha -ne $run.head_sha) {
        throw 'Downloaded artifact does not match the selected CI run and source commit.'
    }
    return $destination
}

function Get-FlashTool {
    $directory = Join-Path $env:LOCALAPPDATA "Stockbot\tools\espflash-$($pins.ESPFLASH_VERSION)"
    $exe = Join-Path $directory 'espflash.exe'
    if (-not (Test-Path -LiteralPath $exe)) {
        New-Item -ItemType Directory -Force $directory | Out-Null
        $archive = Join-Path $directory 'espflash.zip'
        try {
            Invoke-WebRequest "https://github.com/esp-rs/espflash/releases/download/v$($pins.ESPFLASH_VERSION)/espflash-x86_64-pc-windows-msvc.zip" -OutFile $archive
            Expand-Archive -LiteralPath $archive -DestinationPath $directory -Force
        } finally {
            Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
        }
    }
    $version = & $exe --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch "^espflash $([regex]::Escape($pins.ESPFLASH_VERSION))$") {
        throw "Expected espflash $($pins.ESPFLASH_VERSION) at $exe. Remove that tools directory and retry."
    }
    return $exe
}

function Get-CurrentSerialPorts {
    return @([IO.Ports.SerialPort]::GetPortNames() | Sort-Object)
}

function Select-TargetPort {
    $names = @(Get-CurrentSerialPorts)
    if ($names.Count -eq 0) { throw 'No serial ports found. Connect the StickS3, enter download mode, and retry.' }
    Get-CimInstance Win32_SerialPort -ErrorAction SilentlyContinue | ForEach-Object {
        Write-Host "$($_.DeviceID): $($_.Name) [$($_.PNPDeviceID)]"
    }
    Write-Host "Current ports: $($names -join ', '). Download mode may use a different COM port."
    $selected = $Port
    if (-not $selected) { $selected = Read-Host 'Enter the StickS3 COM port from this list' }
    if ($selected -notin $names) { throw "Port $selected is not currently present. Recheck the StickS3 download-mode port." }
    return $selected
}

function Invoke-ArtifactFlash {
    $directory = Get-ArtifactBundle
    $manifest = Read-FlashBundle $directory
    $tool = Get-FlashTool
    $selected = Select-TargetPort
    Write-Host "Flashing StickS3 commit $($manifest.sourceSha), CI run $($manifest.runId), on $selected"
    Run-Tool $tool @('flash', '--flash-size', '8mb', '--before', 'usb-reset', '--port', $selected,
        '--bootloader', (Join-Path $directory 'bootloader.bin'), '--partition-table',
        (Join-Path $directory 'partitions_8mb_ota.csv'), (Join-Path $directory 'stockbot-scanner-esp'))
    Write-Host 'Flash completed. Recheck the normal-mode COM port before running Bench.'
}

function Save-SerialSample {
    param([string]$SelectedPort, [string]$Destination)
    if ($CaptureSeconds -eq 0) { return }
    $tool = Get-FlashTool
    $raw = Join-Path $env:TEMP "stockbot-serial-$([guid]::NewGuid().ToString('N'))"
    $process = $null
    try {
        $process = Start-Process -FilePath $tool -ArgumentList @('monitor', '--port', $SelectedPort) -PassThru -NoNewWindow -RedirectStandardOutput "$raw.out" -RedirectStandardError "$raw.err"
        if (-not $process.WaitForExit($CaptureSeconds * 1000)) {
            $process.Kill()
            $process.WaitForExit()
        }
        Get-Content -LiteralPath "$raw.out", "$raw.err" -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_ -match '(?i)token|password|passwd|ssid|SBP-|SBSETUP|barcode|credential') {
                '[redacted line containing a credential or scan field]'
            } else { $_ }
        } | Set-Content -LiteralPath $Destination -Encoding UTF8
    } finally {
        if ($process) { $process.Dispose() }
        Remove-Item -LiteralPath "$raw.out", "$raw.err" -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-BenchReport {
    $directory = Get-ArtifactBundle
    $manifest = Read-FlashBundle $directory
    $selected = Select-TargetPort
    if (-not $ReportDirectory) { $ReportDirectory = Join-Path (Get-Location) ("stockbot-bench-" + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
    New-Item -ItemType Directory -Force $ReportDirectory | Out-Null
    Write-Host "Capturing up to $CaptureSeconds seconds of serial output on $selected. Do not enter setup credentials during capture."
    Save-SerialSample $selected (Join-Path $ReportDirectory 'serial.log')
    $tests = [ordered]@{
        Boot = 'Confirm boot target/version and the setup or ready screen.'
        OfflineReboot = 'With Wi-Fi off, scan five distinct barcodes, reboot, reconnect; confirm order and one entry per scan.'
        PowerCycle = 'Repeat the five-scan test with a power disconnect.'
        Drain = 'Confirm Saved scans sent, zero waiting, then reboot and confirm no scan returns.'
        ResetReasons = 'Record diagnostic codes for controlled software reset, USB reset, and battery disconnect. A reset code alone does not establish a power fault.'
        OfflineDiagnostics = 'Boot with Wi-Fi unavailable, reconnect, then confirm the queued diagnostic appears once and remains single after another heartbeat/reboot.'
        RecoverableI2C = 'If a safe documented method is available, induce one recoverable reader/sensor error and confirm recovery plus one diagnostic. Otherwise mark skipped.'
        FactoryReset = 'On a test pairing, confirm factory reset removes queued scans before re-pairing.'
    }
    $lines = @('# StickS3 bench report', '', "Commit: $($manifest.sourceSha)", "CI run: $($manifest.runId)",
        "Port at start: $selected", "Started: $([DateTime]::UtcNow.ToString('o'))", '', '| Check | Result |', '|---|---|')
    $lines | Set-Content -LiteralPath (Join-Path $ReportDirectory 'results.md') -Encoding UTF8
    foreach ($entry in $tests.GetEnumerator()) {
        Write-Host $entry.Value
        do { $result = Read-Host "$($entry.Key): pass / fail / skipped" } while ($result -notin @('pass', 'fail', 'skipped'))
        $lines += "| $($entry.Key) | $result |"
        $lines | Set-Content -LiteralPath (Join-Path $ReportDirectory 'results.md') -Encoding UTF8
    }
    Write-Host "Report saved to $ReportDirectory. Results are operator observations; flashing alone does not pass a check."
}
