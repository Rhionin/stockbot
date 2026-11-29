param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('Setup', 'Build', 'BuildFlash')]
    [string]$Action,
    [string]$Port,
    [string]$TargetDir = 'C:\sbt'
)

$ErrorActionPreference = 'Stop'
$crate = Join-Path $PSScriptRoot 'rust\crates\stockbot-scanner-esp'
$pins = @{}
Get-Content (Join-Path $PSScriptRoot 'rust\esp-toolchain.env') | ForEach-Object {
    if ($_ -match '^([A-Z_]+)=(\S+)$') { $pins[$Matches[1]] = $Matches[2] }
}
$cargoBin = Join-Path $HOME '.cargo\bin'
$env:Path = "$cargoBin;$env:Path"

function Run-Tool {
    param([string]$Name, [string[]]$Arguments)
    & $Name @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE." }
}

function Install-Package {
    param([string]$Id)
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw "Install $Id and rerun Setup. Windows Package Manager (winget) is unavailable."
    }
    Run-Tool 'winget.exe' @('install', '--id', $Id, '--exact', '--accept-package-agreements', '--accept-source-agreements')
}

function Refresh-Path {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$cargoBin;$machinePath;$userPath;$env:Path"
}

function Cache-IdfTools {
    $root = Join-Path $env:SystemDrive '.embuild\espressif'
    $manifest = Join-Path $root "esp-idf\$($pins.ESP_IDF_VERSION)\tools\tools.json"
    if (-not (Test-Path $manifest)) { throw "ESP-IDF tool manifest not found at $manifest. See the build output above." }
    $dist = Join-Path $root 'dist'
    New-Item -ItemType Directory -Force $dist | Out-Null
    $toolNames = @('xtensa-esp-elf', 'esp-clang', 'esp-rom-elfs', 'cmake', 'ninja', 'esp32ulp-elf')
    $tools = (Get-Content $manifest -Raw | ConvertFrom-Json).tools
    foreach ($tool in $tools | Where-Object { $_.name -in $toolNames }) {
        $version = @($tool.versions | Where-Object { $_.status -eq 'recommended' })
        if ($version.Count -ne 1) { throw "Cannot determine the recommended version of $($tool.name)." }
        $download = $version[0].win64
        if (-not $download) { continue }
        $archive = Join-Path $dist ([System.IO.Path]::GetFileName(([uri]$download.url).AbsolutePath))
        if ((Test-Path $archive) -and (Get-FileHash $archive -Algorithm SHA256).Hash -eq $download.sha256) { continue }
        $temporary = "$archive.stockbot-download"
        try {
            Run-Tool 'curl.exe' @('--fail', '--location', '--retry', '2', '--output', $temporary, $download.url)
            if ((Get-Item $temporary).Length -ne $download.size -or (Get-FileHash $temporary -Algorithm SHA256).Hash -ne $download.sha256) {
                throw "Downloaded archive failed verification: $($download.url)"
            }
            Move-Item $temporary $archive -Force
        } finally {
            if (Test-Path $temporary) { Remove-Item $temporary -Force }
        }
    }
}

if ($Action -eq 'Setup') {
    if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) { Install-Package 'Git.Git'; throw 'Open a new PowerShell window and rerun Setup.' }
    if (-not (Get-Command rustup.exe -ErrorAction SilentlyContinue)) { Install-Package 'Rustlang.Rustup'; throw 'Open a new PowerShell window and rerun Setup.' }
    if (-not (Get-Command py.exe -ErrorAction SilentlyContinue)) { Install-Package 'Python.Python.3.11'; throw 'Open a new PowerShell window and rerun Setup.' }
    & py.exe -3.11 -c 'import sys' 2>$null
    if ($LASTEXITCODE -ne 0) { Run-Tool 'py.exe' @('install', '3.11') }
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $compiler = if (Test-Path $vswhere) { & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath }
    if (-not $compiler) {
        if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) { throw 'Install Visual Studio Build Tools with the Desktop development with C++ workload, then rerun Setup.' }
        Run-Tool 'winget.exe' @('install', '--id', 'Microsoft.VisualStudio.2022.BuildTools', '--exact', '--accept-package-agreements', '--accept-source-agreements', '--override', '--wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended')
        throw 'Visual Studio Build Tools installed. Open a new PowerShell window and rerun Setup.'
    }
    New-Item -ItemType Directory -Force $cargoBin | Out-Null
    $espup = Join-Path $cargoBin 'espup.exe'
    if (-not (Test-Path $espup)) {
        Invoke-WebRequest "https://github.com/esp-rs/espup/releases/download/v$($pins.ESPUP_VERSION)/espup-x86_64-pc-windows-msvc.exe" -OutFile $espup
    }
    $espflash = Join-Path $cargoBin 'espflash.exe'
    if (-not (Test-Path $espflash)) {
        $zip = Join-Path $env:TEMP 'stockbot-espflash.zip'
        Invoke-WebRequest "https://github.com/esp-rs/espflash/releases/download/v$($pins.ESPFLASH_VERSION)/espflash-x86_64-pc-windows-msvc.zip" -OutFile $zip
        Expand-Archive $zip -DestinationPath $cargoBin -Force
    }
    Run-Tool 'rustup.exe' @('toolchain', 'install', $pins.ESP_HOST_RUST_VERSION, '--profile', 'minimal')
    Run-Tool 'cargo.exe' @("+$($pins.ESP_HOST_RUST_VERSION)", 'install', 'ldproxy', '--locked', '--version', $pins.LDPROXY_VERSION)
    Run-Tool $espup @('install', '--targets', 'esp32s3', '--toolchain-version', $pins.ESP_RUST_VERSION)
    Refresh-Path
}

if (-not (Get-Command py.exe -ErrorAction SilentlyContinue)) { throw 'Python 3.11 is missing. Run Setup first.' }
$python = & py.exe -3.11 -c 'import sys; print(sys.executable)'
if ($LASTEXITCODE -ne 0 -or -not $python) { throw 'Python 3.11 is missing. Run Setup first.' }
$env:Path = "$(Split-Path -Parent $python);$env:Path"
$env:CARGO_TARGET_DIR = $TargetDir
$env:ESP_IDF_VERSION = $pins.ESP_IDF_VERSION

Push-Location $crate
try {
    $buildLog = Join-Path $env:TEMP 'stockbot-firmware-build.log'
    $oldPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & cargo.exe build --release --locked --features sticks3_u173 2>&1 | Tee-Object -FilePath $buildLog
        $buildExit = $LASTEXITCODE
    } finally { $ErrorActionPreference = $oldPreference }
    if ($buildExit -ne 0) {
        if (Select-String -Path $buildLog -SimpleMatch 'CERTIFICATE_VERIFY_FAILED' -Quiet) {
            Write-Host 'Retrying ESP-IDF downloads with the Windows certificate store.'
            Cache-IdfTools
            Run-Tool 'cargo.exe' @('build', '--release', '--locked', '--features', 'sticks3_u173')
        } else { throw "Firmware build failed. Log: $buildLog" }
    }
    if ($Action -eq 'BuildFlash') {
        $release = Join-Path $TargetDir 'xtensa-esp32s3-espidf\release'
        $elf = Join-Path $release 'stockbot-scanner-esp'
        $bytes = [System.IO.File]::ReadAllBytes($elf)
        if (-not ([System.Text.Encoding]::ASCII.GetString($bytes).Contains('stockbot-fw-target:sticks3_u173'))) {
            throw 'The built image does not contain the StickS3 target marker.'
        }
        $bootloaders = @(Get-ChildItem (Join-Path $release 'build') -Recurse -File -Filter bootloader.bin | Where-Object { $_.FullName -like '*esp-idf-sys*' })
        if ($bootloaders.Count -ne 1) { throw "Expected one ESP-IDF bootloader, found $($bootloaders.Count)." }
        $arguments = @('flash', '--bootloader', $bootloaders[0].FullName, '--partition-table', 'partitions_8mb_ota.csv', '--monitor')
        if ($Port) { $arguments += @('--port', $Port) } else { $arguments += '--confirm-port' }
        $arguments += $elf
        Run-Tool (Join-Path $cargoBin 'espflash.exe') $arguments
    }
} finally { Pop-Location }
