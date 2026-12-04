$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'stockbot.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw "Helper parse failed: $errors" }
$cacheFunction = $ast.FindAll({ param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Cache-IdfTools'
}, $true) | Select-Object -First 1
if (-not $cacheFunction) { throw 'Cache-IdfTools must exist.' }
Invoke-Expression $cacheFunction.Extent.Text
$root = Join-Path $env:TEMP "stockbot-idf-cache-$([guid]::NewGuid().ToString('N'))"
$oldTools = $env:IDF_TOOLS_PATH
$oldIdf = $env:IDF_PATH
$pins = @{ ESP_IDF_VERSION = 'v5.3.2' }
New-Item -ItemType Directory $root | Out-Null
try {
    $env:IDF_TOOLS_PATH = $root
    $env:IDF_PATH = $null
    $tools = Join-Path $root 'esp-idf/v5.3.2/tools'
    New-Item -ItemType Directory -Force $tools | Out-Null
    $source = Join-Path $root 'source.zip'
    [IO.File]::WriteAllBytes($source, [byte[]](1, 2, 3, 4, 5))
    $hash = (Get-FileHash $source -Algorithm SHA256).Hash.ToLowerInvariant()
    $download = @{ url = 'https://example.invalid/original.zip'; rename_dist = 'rom-elfs-renamed.zip'; size = 5; sha256 = $hash }
    $manifest = @{ tools = @(@{ name = 'esp-rom-elfs'; versions = @(@{ status = 'recommended'; any = $download }) }) }
    $manifestPath = Join-Path $tools 'tools.json'
    $manifest | ConvertTo-Json -Depth 8 | Set-Content $manifestPath
    $script:downloads = 0
    function Run-Tool {
        param([string]$Name, [string[]]$Arguments)
        if ($Name -ne (Join-Path $env:SystemRoot 'System32\curl.exe')) {
            throw "Certificate recovery must use Windows curl, found $Name"
        }
        $position = [Array]::IndexOf($Arguments, '--output')
        if ($position -lt 0) { throw 'Missing output path.' }
        Copy-Item -LiteralPath $source -Destination $Arguments[$position + 1]
        $script:downloads += 1
    }
    Cache-IdfTools
    $archive = Join-Path $root 'dist/rom-elfs-renamed.zip'
    if (-not (Test-Path $archive) -or $script:downloads -ne 1) { throw 'The any-platform archive must land in the selected Cargo cache with its manifest name.' }
    Cache-IdfTools
    if ($script:downloads -ne 1) { throw 'A verified cached archive should be reused.' }
    [IO.File]::WriteAllBytes($archive, [byte[]](9, 9, 9, 9, 9))
    Cache-IdfTools
    if ($script:downloads -ne 2 -or (Get-FileHash $archive -Algorithm SHA256).Hash -ne $hash) { throw 'Equal-size corrupt cache must be recovered.' }
    foreach ($failure in @('size', 'hash')) {
        if ($failure -eq 'size') { $download.size = 99 } else { $download.size = 5; $download.sha256 = '0' * 64 }
        $manifest | ConvertTo-Json -Depth 8 | Set-Content $manifestPath
        $rejected = $false
        try { Cache-IdfTools } catch { $rejected = $true }
        if (-not $rejected) { throw "Downloaded archive with wrong $failure was accepted." }
        if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $hash -or (Test-Path "$archive.stockbot-download")) {
            throw 'Failed recovery must preserve the prior cache and remove the temporary download.'
        }
    }
    Write-Host 'ESP-IDF certificate cache recovery passed: any platform, cache root, archive name, size and SHA-256.'
} finally {
    $env:IDF_TOOLS_PATH = $oldTools
    $env:IDF_PATH = $oldIdf
    Remove-Item $root -Recurse -Force
}
exit 0
