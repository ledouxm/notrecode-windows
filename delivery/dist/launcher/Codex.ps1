$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'Launcher.psm1')
$root = Split-Path -Parent $PSScriptRoot
$dir = Get-VersionDirectory $root (Read-LauncherState $root).Current
$env:CODEX_HOME = Join-Path $env:LOCALAPPDATA 'NotrecodeWindows\profile\codex'
[void][System.IO.Directory]::CreateDirectory($env:CODEX_HOME)
Set-Location -LiteralPath $env:CODEX_HOME
& (Join-Path $dir 'codex\bin\codex.exe') login
exit $LASTEXITCODE
