# Builds wiki.exe so that it runs on a Windows without the Visual C++ package.
# Usage, in program/: ./build-windows.ps1 [-Out wiki.exe] [-Blood path\to\blood.exe]
# "blood build" links the C runtime as a DLL, VCRUNTIME140.dll, that not every Windows has (compiler issue 1470).
# So this takes the code that Blood hands to Clang, together with the script of Blood that builds it, and puts the
# runtime into the program instead.
param([string]$Out = "wiki.exe", [string]$Blood = "blood")
$ErrorActionPreference = "Stop"
$Out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
$work = Join-Path ([IO.Path]::GetTempPath()) ("wiki-build-" + [guid]::NewGuid())
$env:BLOOD_QUERY_V2_COLD = "1"
$env:BLOOD_CPU = "x86-64" # leaves out instructions that older processors do not have
try {
    & $Blood build wiki.main --emit ir --target windows-x64 -o $work
    if ($LASTEXITCODE -ne 0) { throw "blood build failed" }
    $changes = @{
        "MANIFEST.txt"  = @(, @("-fms-runtime-lib=dll", "-fms-runtime-lib=static"))
        "bootstrap.ps1" = @(@("-fms-runtime-lib=dll", "-fms-runtime-lib=static"), @("/NODEFAULTLIB:libcmt", "/NODEFAULTLIB:msvcrt"),
            @("'-lmsvcrt', '-lucrt', '-lvcruntime'", "'-llibcmt', '-llibucrt', '-llibvcruntime'"))
    }
    foreach ($name in $changes.Keys) {
        $file = Join-Path $work $name
        $text = [IO.File]::ReadAllText($file)
        foreach ($c in $changes[$name]) {
            if (-not $text.Contains($c[0])) { throw "$name has no $($c[0]): this version of Blood builds in another way" }
            $text = $text.Replace($c[0], $c[1])
        }
        [IO.File]::WriteAllText($file, $text)
    }
    & (Join-Path $work "bootstrap.ps1")
    Move-Item -Force (Join-Path $work "blood0.exe") $Out
} finally { if (Test-Path $work) { Remove-Item -Recurse -Force $work } }
