# Démarre la version active : node.exe boot.mjs, depuis le dossier de la version. boot.mjs gère le port et le navigateur.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot 'Launcher.psm1') -Force

try {
    $state = Read-LauncherState $root
    if ($null -eq $state.Current) {
        Write-Host "Aucune version de Notrecode n'est installée." -ForegroundColor Yellow
        Write-Host "Lancez Update.cmd et installez le zip d'une version."
        exit 2
    }
    $dir = Get-VersionDirectory $root $state.Current
    $problems = @(Test-VersionLayout $dir)
    if ($problems.Count -gt 0) { throw "La version « $($state.Current) » est incomplète : $($problems -join ' ; ')." }
}
catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host "Pour réparer : lancez Update.cmd, puis revenez à la version précédente ou réinstallez le zip."
    exit 3
}

# Démarrage prévisible : aucune option Node héritée de l'environnement ne s'injecte dans le processus.
Remove-Item -Path Env:NODE_OPTIONS, Env:NODE_PATH -ErrorAction SilentlyContinue
$env:NOTRE_PORTABLE_ROOT = $root
$env:NOTRE_PORTABLE_VERSION = $state.Current

Set-Location -LiteralPath $dir
[System.Environment]::CurrentDirectory = $dir
Write-Host "Notrecode $($state.Current)"
& (Join-Path $dir 'node.exe') 'boot.mjs' @args
exit $LASTEXITCODE
