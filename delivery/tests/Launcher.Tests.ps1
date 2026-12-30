# Tests du lanceur portable, sans Pester : powershell -NoProfile -ExecutionPolicy Bypass -File tests\Launcher.Tests.ps1
# -NodeExe <chemin de node.exe 24 Windows x64> ajoute les tests de bout en bout (test de démarrage, Start.ps1 réel).
param([string]$NodeExe = $env:NOTRE_TEST_NODE_EXE)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$dist = Join-Path (Split-Path -Parent $here) 'dist'
Import-Module (Join-Path $dist 'launcher\Launcher.psm1') -Force
Add-Type -AssemblyName System.IO.Compression
$powershell = (Get-Process -Id $PID).Path
$workspace = Join-Path ([System.IO.Path]::GetTempPath()) ("notre-launcher-tests-" + [guid]::NewGuid().ToString('N'))
[void][System.IO.Directory]::CreateDirectory($workspace)
$script:passed = 0
$script:failed = New-Object System.Collections.Generic.List[string]

function Test-Case([string]$Name, [scriptblock]$Body) {
    try { & $Body; $script:passed++; Write-Host "  ok    $Name" -ForegroundColor Green }
    catch { $script:failed.Add($Name); Write-Host "  ECHEC $Name`n        $($_.Exception.Message)" -ForegroundColor Red }
}
function Assert-True($Condition, [string]$Message) { if (-not $Condition) { throw "attendu vrai : $Message" } }
function Assert-Equal($Expected, $Actual, [string]$Message) { if ($Expected -ne $Actual) { throw "$Message : attendu « $Expected », obtenu « $Actual »" } }
function Assert-Throws([scriptblock]$Body, [string]$Like) {
    try { & $Body } catch {
        if ($_.Exception.Message -notlike "*$Like*") { throw "erreur inattendue : $($_.Exception.Message)" }
        return
    }
    throw "aucune erreur levée (attendu : $Like)"
}

function New-TestRoot {
    $root = Join-Path $workspace ([guid]::NewGuid().ToString('N'))
    [void][System.IO.Directory]::CreateDirectory((Join-Path $root 'launcher'))
    foreach ($name in 'Start.cmd', 'Update.cmd') { Copy-Item -LiteralPath (Join-Path $dist $name) -Destination $root }
    Copy-Item -Path (Join-Path $dist 'launcher\*') -Destination (Join-Path $root 'launcher')
    return $root
}

# En-tête PE minimal : MZ, e_lfanew = 0x40, signature PE, machine demandée.
function New-FakePe([int]$Machine = 0x8664) {
    $bytes = New-Object byte[] 128
    $bytes[0] = 0x4D; $bytes[1] = 0x5A; $bytes[0x3C] = 0x40
    $bytes[0x40] = 0x50; $bytes[0x41] = 0x45
    $bytes[0x44] = $Machine -band 0xFF; $bytes[0x45] = ($Machine -shr 8) -band 0xFF
    return , $bytes
}

function Get-ValidEntries([string]$Marker = 'v1') {
    $entries = [ordered]@{}
    $entries['node.exe'] = New-FakePe
    $entries['notre.mjs'] = "import './notre-$Marker.mjs'"
    $entries['boot.mjs'] = "// $Marker"
    $entries['web/'] = $null
    foreach ($folder in 'chunks','node_modules','codex','isolation') { $entries[$folder + '/'] = $null }
    $entries['web/index.html'] = "<p>$Marker</p>"
    $entries['chunks/a.mjs'] = 'export {}'
    return $entries
}

# Les valeurs : $null pour un dossier, byte[] ou texte pour un fichier. Le nom est écrit tel quel dans le zip.
# $Extra : paires (nom, valeur) ajoutées après, pour des noms qu'un dictionnaire PowerShell confondrait (casse).
function New-TestZip([string]$Path, $Entries, [object[]]$Extra = @()) {
    $pairs = New-Object System.Collections.Generic.List[object]
    foreach ($name in $Entries.Keys) { $pairs.Add(@($name, $Entries[$name])) }
    foreach ($pair in $Extra) { $pairs.Add($pair) }
    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::CreateNew)
    try {
        $archive = New-Object System.IO.Compression.ZipArchive ($stream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
        try {
            foreach ($pair in $pairs) {
                $entry = $archive.CreateEntry($pair[0])
                $value = $pair[1]
                if ($null -eq $value) { continue }
                if ($value -is [string]) { $value = [System.Text.Encoding]::UTF8.GetBytes($value) }
                $writer = $entry.Open()
                try { $writer.Write($value, 0, $value.Length) } finally { $writer.Dispose() }
            }
        }
        finally { $archive.Dispose() }
    }
    finally { $stream.Dispose() }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

function New-ZipIn([string]$Root, [string]$Name, $Entries, [object[]]$Extra = @()) {
    $folder = Join-Path $workspace ("zips-" + [guid]::NewGuid().ToString('N'))
    [void][System.IO.Directory]::CreateDirectory($folder)
    $path = Join-Path $folder $Name
    $sha = New-TestZip $path $Entries $Extra
    return [pscustomobject]@{ Path = $path; Sha256 = $sha }
}

function Get-VersionNames([string]$Root) {
    $versions = Join-Path $Root 'versions'
    if (-not (Test-Path -LiteralPath $versions)) { return @() }
    return @(Get-ChildItem -LiteralPath $versions -Directory -Force | ForEach-Object { $_.Name } | Sort-Object)
}

function Invoke-Script([string]$Path, [string[]]$Arguments = @()) {
    & $powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File $Path @Arguments | Out-Null
    return $LASTEXITCODE
}

Write-Host "Lanceur portable : tests ($workspace)"

Test-Case 'identifiants de version' {
    foreach ($ok in 'v1', 'notre-2026.12.30', 'A_b-c.9') { Assert-True (Test-VersionId $ok) $ok }
    foreach ($bad in '', '.', '..', '.staging-x', 'a/b', 'a\b', '..\..\Windows', 'CON', 'nul.txt', 'COM1', 'v1.', 'a b', ('x' * 65)) {
        Assert-True (-not (Test-VersionId $bad)) "refusé : $bad"
    }
    foreach ($raw in 'notre 2026 (1)', 'CON', '...', '-x-', ('y' * 80)) { Assert-True (Test-VersionId (ConvertTo-VersionId $raw)) "converti : $raw" }
    Assert-Equal 'notre-2026.12.30' (ConvertTo-VersionId 'notre-2026.12.30') 'nom conservé'
}

Test-Case 'empreintes SHA256 acceptées et refusées' {
    $hash = 'AB' * 32
    Assert-Equal $hash.ToLowerInvariant() (ConvertTo-Sha256 $hash) 'majuscules'
    Assert-Equal $hash.ToLowerInvariant() (ConvertTo-Sha256 "  $hash  notre.zip`n") 'ligne sha256sum'
    Assert-Equal $hash.ToLowerInvariant() (ConvertTo-Sha256 "SHA256  $hash  C:\x\notre.zip") 'sortie Get-FileHash'
    Assert-Throws { ConvertTo-Sha256 'abc' } 'invalide'
    Assert-Throws { ConvertTo-Sha256 ('a' * 65) } 'invalide'
    Assert-Throws { ConvertTo-Sha256 (('a' * 64) + ' ' + ('b' * 64)) } 'Plusieurs'
}

Test-Case 'installation, activation, retour arrière aller-retour' {
    $root = New-TestRoot
    $one = New-ZipIn $root 'notre-v1.zip' (Get-ValidEntries 'v1')
    $result = Install-VersionZip -Root $root -ZipPath $one.Path -Sha256 $one.Sha256 -Activate -SkipSmokeTest
    Assert-Equal 'notre-v1' $result.Id 'identifiant'
    Assert-True (Test-Path -LiteralPath (Join-Path $root 'versions\notre-v1\web\index.html')) 'web extrait'
    Assert-True (Test-Path -LiteralPath (Join-Path $root 'versions\notre-v1\chunks\a.mjs')) 'sous-dossier extrait'
    $state = Read-LauncherState $root
    Assert-Equal 'notre-v1' $state.Current 'active après la première installation'
    Assert-Equal $null $state.Previous 'pas de précédente'

    $two = New-ZipIn $root 'notre-v2.zip' (Get-ValidEntries 'v2')
    [void](Install-VersionZip -Root $root -ZipPath $two.Path -Sha256 $two.Sha256 -Activate -SkipSmokeTest)
    $state = Read-LauncherState $root
    Assert-Equal 'notre-v2' $state.Current 'nouvelle active'
    Assert-Equal 'notre-v1' $state.Previous 'ancienne gardée'

    $state = Undo-ActiveVersion $root
    Assert-Equal 'notre-v1' $state.Current 'retour arrière'
    Assert-Equal 'notre-v2' $state.Previous 'retour possible vers v2'
    $state = Undo-ActiveVersion $root
    Assert-Equal 'notre-v2' $state.Current 'second retour : retour à v2'
    Assert-Equal 'notre-v1,notre-v2' ((Get-VersionNames $root) -join ',') 'aucun dossier temporaire restant'
}

Test-Case 'empreinte fausse : rien installé, état inchangé' {
    $root = New-TestRoot
    $zip = New-ZipIn $root 'notre-v1.zip' (Get-ValidEntries)
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 ('0' * 64) -Activate -SkipSmokeTest } 'différente'
    Assert-Equal 0 @(Get-VersionNames $root).Count 'aucun dossier de version'
    Assert-Equal $null (Read-LauncherState $root).Current 'aucune version active'
}

Test-Case 'entrées de zip dangereuses refusées sans rien écrire dehors' {
    $root = New-TestRoot
    $evil = @('../evil.txt', '..\evil.txt', '/evil.txt', 'C:/evil.txt', 'web/../../evil.txt', 'web/aux.txt', 'web/COM1.js',
        'node.exe:flux', 'web./x.txt', 'web /x.txt', 'web//x.txt', './boot2.mjs')
    Assert-Throws { & (Get-Module Launcher) { Get-SafeEntryPath "web/a`tb.txt" } } "refusée"
    foreach ($name in $evil) {
        $entries = Get-ValidEntries
        $entries[$name] = 'pwned'
        $zip = New-ZipIn $root 'notre-evil.zip' $entries
        Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'refusée'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'evil.txt'))) "rien à la racine ($name)"
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'versions\evil.txt'))) "rien dans versions ($name)"
        Assert-Equal 0 @(Get-VersionNames $root).Count "aucun dossier restant ($name)"
    }
}

Test-Case 'entrée en double (casse différente) refusée' {
    $root = New-TestRoot
    $zip = New-ZipIn $root 'notre-dup.zip' (Get-ValidEntries) @(, @('BOOT.MJS', 'double'))
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'double'
    Assert-Equal 0 @(Get-VersionNames $root).Count 'aucun dossier restant'
}

Test-Case 'contenu incomplet, dossier imbriqué, node.exe non Windows' {
    $root = New-TestRoot
    $entries = Get-ValidEntries; $entries.Remove('boot.mjs')
    $zip = New-ZipIn $root 'a.zip' $entries
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'boot.mjs'

    $nested = [ordered]@{}
    foreach ($pair in (Get-ValidEntries).GetEnumerator()) { $nested["notre-v1/$($pair.Key)"] = $pair.Value }
    $zip = New-ZipIn $root 'b.zip' $nested
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'à plat'

    $elf = New-Object byte[] 128
    $elf[0] = 0x7F; $elf[1] = 0x45; $elf[2] = 0x4C; $elf[3] = 0x46
    $entries = Get-ValidEntries; $entries['node.exe'] = $elf
    $zip = New-ZipIn $root 'c.zip' $entries
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'Linux'

    $entries = Get-ValidEntries; $entries['node.exe'] = New-FakePe 0xAA64
    $zip = New-ZipIn $root 'd.zip' $entries
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'x64'
    Assert-Equal 0 @(Get-VersionNames $root).Count 'aucun dossier restant'
}

Test-Case 'même zip deux fois, même nom autre contenu' {
    $root = New-TestRoot
    $one = New-ZipIn $root 'notre.zip' (Get-ValidEntries 'v1')
    [void](Install-VersionZip -Root $root -ZipPath $one.Path -Sha256 $one.Sha256 -Activate -SkipSmokeTest)
    $again = Install-VersionZip -Root $root -ZipPath $one.Path -Sha256 $one.Sha256 -Activate -SkipSmokeTest
    Assert-True $again.AlreadyInstalled 'reconnu comme déjà installé'
    Assert-Equal 'notre' $again.Id 'même identifiant'
    $other = New-ZipIn $root 'notre.zip' (Get-ValidEntries 'v2')
    $result = Install-VersionZip -Root $root -ZipPath $other.Path -Sha256 $other.Sha256 -Activate -SkipSmokeTest
    Assert-Equal ("notre-" + $other.Sha256.Substring(0, 8).ToLowerInvariant()) $result.Id 'suffixe par empreinte'
    Assert-Equal 'notre' (Read-LauncherState $root).Previous 'précédente'
}

Test-Case 'fichier état corrompu ou détourné refusé' {
    $root = New-TestRoot
    $paths = Get-LauncherPaths $root
    [void][System.IO.Directory]::CreateDirectory($paths.Versions)
    [System.IO.File]::WriteAllText($paths.State, '{ pas du json')
    Assert-Throws { Read-LauncherState $root } 'illisible'
    [System.IO.File]::WriteAllText($paths.State, '{"current":"..\\..\\Windows","previous":null}')
    Assert-Throws { Read-LauncherState $root } 'refusé'
    Assert-Equal 3 (Invoke-Script (Join-Path $root 'launcher\Start.ps1')) 'Start.ps1 refuse de démarrer'
    Assert-Throws { Write-LauncherState $root '..' $null } 'refusé'
}

Test-Case 'Start.ps1 sans version installée : code 2' {
    $root = New-TestRoot
    Assert-Equal 2 (Invoke-Script (Join-Path $root 'launcher\Start.ps1')) 'code de sortie'
}

Test-Case 'verrou : une seule mise à jour à la fois' {
    $root = New-TestRoot
    $zip = New-ZipIn $root 'notre-v1.zip' (Get-ValidEntries)
    $paths = Get-LauncherPaths $root
    [void][System.IO.Directory]::CreateDirectory($paths.Versions)
    $held = [System.IO.File]::Open($paths.Lock, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    try { Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest } 'déjà en cours' }
    finally { $held.Dispose() }
    [void](Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -SkipSmokeTest)
}

Test-Case 'nettoyage : active et précédente conservées' {
    $root = New-TestRoot
    foreach ($n in 1..3) {
        $zip = New-ZipIn $root "notre-v$n.zip" (Get-ValidEntries "v$n")
        [void](Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -Activate -SkipSmokeTest)
    }
    $candidates = @(Get-PruneCandidates $root | ForEach-Object { $_.Id })
    Assert-Equal 'notre-v1' ($candidates -join ',') 'seule la plus ancienne est supprimable'
    Assert-Throws { Remove-InstalledVersion $root 'notre-v2' } 'conservée'
    Remove-InstalledVersion $root 'notre-v1'
    Assert-Equal 'notre-v2,notre-v3' ((Get-VersionNames $root) -join ',') 'versions restantes'
}

Test-Case 'test de démarrage échoué : version retirée, état inchangé' {
    $root = New-TestRoot
    $zip = New-ZipIn $root 'notre-v1.zip' (Get-ValidEntries)
    Assert-Throws { Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -Activate } 'rien n''a changé'
    Assert-Equal 0 @(Get-VersionNames $root).Count 'dossier retiré'
    Assert-Equal $null (Read-LauncherState $root).Current 'état inchangé'
}

Test-Case 'fichiers livrés : scripts en UTF-8 avec BOM, .cmd en ASCII' {
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $dist 'launcher') -File -Filter "*.ps*") {
        $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
        Assert-True ($bytes.Length -gt 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) "BOM UTF-8 : $($file.Name) (sinon PowerShell 5.1 lit les accents de travers)"
    }
    foreach ($name in 'Start.cmd', 'Update.cmd') {
        $bytes = [System.IO.File]::ReadAllBytes((Join-Path $dist $name))
        Assert-True (-not ($bytes | Where-Object { $_ -gt 0x7F })) "ASCII : $name"
    }
}

if ($NodeExe) {
    Test-Case 'bout en bout avec un vrai node.exe : installation, Start.ps1, environnement' {
        $root = New-TestRoot
        $entries = Get-ValidEntries
        $entries['node.exe'] = [System.IO.File]::ReadAllBytes($NodeExe)
        $entries['boot.mjs'] = @'
import { writeFileSync } from 'node:fs'
writeFileSync(process.argv[2], JSON.stringify({ cwd: process.cwd(), root: process.env.NOTRE_PORTABLE_ROOT, version: process.env.NOTRE_PORTABLE_VERSION, nodeOptions: process.env.NODE_OPTIONS ?? null, arg: process.argv[3] }))
'@
        $zip = New-ZipIn $root 'notre-e2e.zip' $entries
        $result = Install-VersionZip -Root $root -ZipPath $zip.Path -Sha256 $zip.Sha256 -Activate
        Assert-True ($result.NodeVersion -like 'v24.*') "version de Node : $($result.NodeVersion)"
        $report = Join-Path $workspace ("report-" + [guid]::NewGuid().ToString('N') + '.json')
        $saved = $env:NODE_OPTIONS
        $env:NODE_OPTIONS = '--require=C:\nulle-part.js'
        try { $code = Invoke-Script (Join-Path $root 'launcher\Start.ps1') @($report, 'avec espace') }
        finally { $env:NODE_OPTIONS = $saved }
        Assert-Equal 0 $code 'code de sortie de Start.ps1'
        $seen = [System.IO.File]::ReadAllText($report) | ConvertFrom-Json
        Assert-Equal (Join-Path $root 'versions\notre-e2e') $seen.cwd 'dossier courant = dossier de la version'
        Assert-Equal ([System.IO.Path]::GetFullPath($root)) $seen.root 'NOTRE_PORTABLE_ROOT'
        Assert-Equal 'notre-e2e' $seen.version 'NOTRE_PORTABLE_VERSION'
        Assert-Equal $null $seen.nodeOptions 'NODE_OPTIONS retiré'
        Assert-Equal 'avec espace' $seen.arg 'arguments transmis'
    }
}
else { Write-Host '  (bout en bout ignoré : passez -NodeExe <node.exe> pour le lancer)' -ForegroundColor Yellow }

try { Remove-Item -LiteralPath $workspace -Recurse -Force } catch { Write-Host "Dossier de test laissé : $workspace" }
Write-Host ''
if ($script:failed.Count -gt 0) {
    Write-Host "$($script:passed) réussi(s), $($script:failed.Count) échec(s) : $($script:failed -join ' | ')" -ForegroundColor Red
    exit 1
}
Write-Host "$($script:passed) réussi(s), 0 échec" -ForegroundColor Green
exit 0
