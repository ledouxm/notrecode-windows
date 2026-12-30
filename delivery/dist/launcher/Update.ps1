# Mise à jour locale depuis un zip vérifié par SHA256, retour arrière, nettoyage. Aucun téléchargement.
# Glisser un zip sur Update.cmd l'installe ; sans argument, un menu s'affiche.
param(
    [Parameter(Position = 0)][string]$ZipPath,
    [string]$Sha256,
    [string]$Id,
    [switch]$Rollback,
    [string]$Activate,
    [switch]$List,
    [switch]$Prune,
    [switch]$Yes
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot 'Launcher.psm1') -Force

function Write-Failure([string]$Message) { Write-Host $Message -ForegroundColor Red }

function Get-StateOrEmpty {
    try { return Read-LauncherState $root }
    catch {
        Write-Host $_.Exception.Message -ForegroundColor Yellow
        return [pscustomobject]@{ Current = $null; Previous = $null }
    }
}

function Show-State {
    $state = Get-StateOrEmpty
    $current = if ($state.Current) { $state.Current } else { '(aucune)' }
    $previous = if ($state.Previous) { $state.Previous } else { '(aucune)' }
    Write-Host "Version active    : $current"
    Write-Host "Version précédente : $previous"
}

function Show-RestartHint {
    $running = @(Get-RunningVersionIds $root)
    if ($running.Count -gt 0) {
        Write-Host "Notrecode tourne encore ($($running -join ', ')) : fermez sa fenêtre puis relancez Start.cmd pour utiliser la version active." -ForegroundColor Yellow
    }
    else { Write-Host "Lancez Start.cmd pour démarrer." }
}

function Select-ZipFile {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        $owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
        $dialog = New-Object System.Windows.Forms.OpenFileDialog
        $dialog.Title = 'Choisir le zip de la nouvelle version de Notrecode'
        $dialog.Filter = 'Archive zip (*.zip)|*.zip'
        $dialog.Multiselect = $false
        try {
            if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { return $dialog.FileName }
            return $null
        }
        finally { $dialog.Dispose(); $owner.Dispose() }
    }
    catch { return (Read-Host 'Chemin du fichier zip') }
}

function Invoke-Install([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { $Path = Select-ZipFile }
    if ([string]::IsNullOrWhiteSpace($Path)) { Write-Host 'Aucun fichier choisi.'; return 1 }
    $Path = $Path.Trim().Trim('"')
    Write-Host "Zip : $Path"
    $hash = $Sha256
    if ([string]::IsNullOrWhiteSpace($hash)) { $hash = Read-Host "Collez l'empreinte SHA256 fournie avec ce zip" }
    try { $hash = ConvertTo-Sha256 $hash } catch { Write-Failure $_.Exception.Message; return 1 }
    Write-Host 'Vérification et installation...'
    try { $result = Install-VersionZip -Root $root -ZipPath $Path -Sha256 $hash -Id $Id -Activate }
    catch { Write-Failure $_.Exception.Message; return 1 }
    if ($result.AlreadyInstalled) { Write-Host "Cette version était déjà installée sous « $($result.Id) » : elle est activée." -ForegroundColor Green }
    else { Write-Host "Version « $($result.Id) » installée et activée (Node $($result.NodeVersion))." -ForegroundColor Green }
    Show-State
    Show-RestartHint
    return 0
}

function Invoke-Rollback {
    try { $state = Undo-ActiveVersion $root }
    catch { Write-Failure $_.Exception.Message; return 1 }
    Write-Host "Retour effectué : « $($state.Current) » est active. Refaire un retour revient à « $($state.Previous) »." -ForegroundColor Green
    Show-RestartHint
    return 0
}

function Invoke-Activate([string]$Target) {
    if ([string]::IsNullOrWhiteSpace($Target)) {
        $versions = @(Get-InstalledVersions $root)
        if ($versions.Count -eq 0) { Write-Host 'Aucune version installée.'; return 1 }
        for ($i = 0; $i -lt $versions.Count; $i++) { Write-Host ("  {0}. {1}  (installée le {2:yyyy-MM-dd HH:mm})" -f ($i + 1), $versions[$i].Id, $versions[$i].InstalledAt.ToLocalTime()) }
        $choice = Read-Host 'Numéro de la version à activer'
        $number = 0
        if (-not [int]::TryParse($choice, [ref]$number) -or $number -lt 1 -or $number -gt $versions.Count) { Write-Host 'Choix annulé.'; return 1 }
        $Target = $versions[$number - 1].Id
    }
    try { [void](Set-ActiveVersion $root $Target) }
    catch { Write-Failure $_.Exception.Message; return 1 }
    Write-Host "« $Target » est active." -ForegroundColor Green
    Show-State
    Show-RestartHint
    return 0
}

function Invoke-List {
    Show-State
    $versions = @(Get-InstalledVersions $root)
    if ($versions.Count -eq 0) { Write-Host 'Aucune version installée.'; return 0 }
    Write-Host 'Versions installées :'
    foreach ($version in $versions) {
        $sha = if ($version.Sha256) { $version.Sha256.Substring(0, 12) } else { '?' }
        Write-Host ("  {0}  {1:yyyy-MM-dd HH:mm}  sha256 {2}..." -f $version.Id, $version.InstalledAt.ToLocalTime(), $sha)
    }
    return 0
}

function Invoke-Prune {
    $candidates = @(Get-PruneCandidates $root)
    if ($candidates.Count -eq 0) { Write-Host 'Rien à supprimer : seules la version active et la précédente sont installées.'; return 0 }
    Write-Host 'Versions supprimables (ni active, ni précédente, ni en cours) :'
    foreach ($candidate in $candidates) { Write-Host "  $($candidate.Id)" }
    if (-not $Yes) {
        $answer = Read-Host 'Supprimer ces versions ? (o/N)'
        if ($answer -notmatch '^(o|oui|y|yes)$') { Write-Host 'Rien supprimé.'; return 0 }
    }
    $code = 0
    foreach ($candidate in $candidates) {
        try { Remove-InstalledVersion $root $candidate.Id; Write-Host "  supprimée : $($candidate.Id)" }
        catch { Write-Failure "  $($candidate.Id) : $($_.Exception.Message)"; $code = 1 }
    }
    return $code
}

function Show-Menu {
    Write-Host 'Notrecode - mise à jour locale' -ForegroundColor Cyan
    Show-State
    Write-Host ''
    Write-Host '  1. Installer une nouvelle version (fichier zip + empreinte SHA256)'
    Write-Host '  2. Revenir à la version précédente'
    Write-Host '  3. Activer une autre version installée'
    Write-Host '  4. Lister les versions installées'
    Write-Host '  5. Supprimer les anciennes versions'
    Write-Host '  Q. Quitter'
    switch ((Read-Host 'Choix').Trim().ToUpperInvariant()) {
        '1' { return Invoke-Install $null }
        '2' { return Invoke-Rollback }
        '3' { return Invoke-Activate $null }
        '4' { return Invoke-List }
        '5' { return Invoke-Prune }
        default { return 0 }
    }
}

if ($Rollback) { exit (Invoke-Rollback) }
if ($Activate) { exit (Invoke-Activate $Activate) }
if ($List) { exit (Invoke-List) }
if ($Prune) { exit (Invoke-Prune) }
if ($ZipPath) { exit (Invoke-Install $ZipPath) }
exit (Show-Menu)
