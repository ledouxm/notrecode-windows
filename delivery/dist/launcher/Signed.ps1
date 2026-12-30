$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'Launcher.psm1')
$root = Split-Path -Parent $PSScriptRoot
$dir = Get-VersionDirectory $root (Read-LauncherState $root).Current
& (Join-Path $dir 'node.exe') (Join-Path $PSScriptRoot 'signed.mjs')
exit $LASTEXITCODE
