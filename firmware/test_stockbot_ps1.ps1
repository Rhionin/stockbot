$ErrorActionPreference = 'Stop'
$helperPath = Join-Path $PSScriptRoot 'stockbot.ps1'
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
    $helperPath,
    [ref]$tokens,
    [ref]$parseErrors
)
if ($parseErrors.Count -gt 0) {
    throw "PowerShell helper parse failed: $($parseErrors -join '; ')"
}

$setupBlock = $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.IfStatementAst] -and
        $node.Clauses[0].Item1.Extent.Text -match '\$Action\s+-eq\s+''Setup'''
}, $true) | Select-Object -First 1
if (-not $setupBlock -or -not $setupBlock.Clauses[0].Item2.Find({
    param($node)
    $node -is [System.Management.Automation.Language.ReturnStatementAst]
}, $true)) {
    throw 'Setup must return after installing tools instead of falling through into a build.'
}
if ($ast.Extent.Text -notmatch '\$partitionTable\s*=\s*Join-Path\s+\$PSScriptRoot\s+''partitions_8mb_ota\.csv''') {
    throw 'BuildFlash must pass the committed partition table using its firmware-directory path.'
}

$finder = $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Find-Python'
}, $true) | Select-Object -First 1
if (-not $finder) { throw 'Find-Python function was not found.' }
Invoke-Expression $finder.Extent.Text

$root = Join-Path $env:TEMP "stockbot-ps-test-$PID"
$testBin = Join-Path $root 'bin'
$testLocalAppData = Join-Path $root 'localappdata'
New-Item -ItemType Directory -Force $testBin, $testLocalAppData | Out-Null
$oldPath = $env:PATH
$oldLocalAppData = $env:LOCALAPPDATA
$PythonPath = $null

try {
    $sourcePython = (Get-Command python.exe -ErrorAction Stop).Source
    $pythonVersion = & $sourcePython -c 'import sys; print("%s.%s" % sys.version_info[:2])'
    if ($pythonVersion -ne '3.11') { throw "Test requires Python 3.11, found $pythonVersion." }

    $sourcePythonDirectory = Split-Path -Parent $sourcePython
    $env:LOCALAPPDATA = $testLocalAppData
    $env:PATH = "$testBin;$PSHOME;$env:SystemRoot\System32"

    # No launcher and no Python must fail discovery cleanly.
    if (Find-Python) { throw 'Python discovery unexpectedly succeeded with no Python candidates.' }

    # A missing py.exe should fall back to the working python.exe on PATH.
    $env:PATH = "$sourcePythonDirectory;$PSHOME;$env:SystemRoot\System32"
    $found = Find-Python
    if ([IO.Path]::GetFullPath($found) -ne [IO.Path]::GetFullPath($sourcePython)) {
        throw "Python fallback returned an unexpected path: $found"
    }

    # A broken py.exe should also fall back to python.exe on PATH.
    New-Item -ItemType File -Path (Join-Path $testBin 'py.exe') | Out-Null
    $env:PATH = "$testBin;$sourcePythonDirectory;$PSHOME;$env:SystemRoot\System32"
    $found = Find-Python
    if ([IO.Path]::GetFullPath($found) -ne [IO.Path]::GetFullPath($sourcePython)) {
        throw "Broken launcher fallback returned an unexpected path: $found"
    }

    # Explicit bad paths must fail with a useful message.
    $PythonPath = Join-Path $root 'missing-python.exe'
    try {
        Find-Python | Out-Null
        throw 'An explicit invalid PythonPath should fail.'
    } catch {
        if ($_.Exception.Message -notmatch 'PythonPath must point to a working Python 3\.11 executable') { throw }
    }

    # Exercise Build's preflight without starting a firmware build.
    $pwshExe = (Get-Process -Id $PID).Path
    $buildOutput = & $pwshExe -NoProfile -File $helperPath -Action Build -PythonPath $PythonPath -TargetDir (Join-Path $root 'target') 2>&1
    if ($LASTEXITCODE -eq 0 -or ($buildOutput | Out-String) -notmatch 'PythonPath must point to a working Python 3\.11 executable') {
        throw 'Build must reject a broken explicit Python path before trying to compile.'
    }
    $LASTEXITCODE = 0
} finally {
    $env:PATH = $oldPath
    $env:LOCALAPPDATA = $oldLocalAppData
    Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host 'PowerShell helper checks passed: parser, Setup exit, Python fallback, invalid path, and Build dispatch.'
exit 0
