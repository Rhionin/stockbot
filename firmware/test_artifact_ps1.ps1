$ErrorActionPreference = 'Stop'
foreach ($name in @('stockbot.ps1', 'artifact.ps1')) {
    $tokens = $null
    $errors = $null
    [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw "$name parse failed: $errors" }
}
. (Join-Path $PSScriptRoot 'artifact.ps1')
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
    Write-Host 'Artifact generator, manifest validation and flash dispatch tests passed.'
} finally {
    Remove-Item $root -Recurse -Force
}
