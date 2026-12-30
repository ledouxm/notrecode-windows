# Lanceur portable Notrecode : état des versions, installation d'un zip vérifié, retour arrière.
# Windows PowerShell 5.1, aucun droit administrateur. Tout reste sous la racine de la distribution.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:RequiredFiles = @('node.exe', 'notre.mjs', 'boot.mjs')
$script:RequiredDirectories = @('chunks','isolation','node_modules','codex')
$script:RequiredNodeMajor = 24
$script:MaxEntries = 200000
$script:MaxTotalBytes = [long]8GB
$script:MetadataName = '.notre-portable.json'
$script:IdPattern = '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
$script:ReservedNames = @('CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$') + (1..9 | ForEach-Object { "COM$_" }) + (1..9 | ForEach-Object { "LPT$_" })
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding $false

function Test-ReservedName([string]$Name) {
    $base = $Name.Split('.')[0].TrimEnd(' ')
    return $script:ReservedNames -contains $base
}

function Test-VersionId([string]$Id) {
    if ([string]::IsNullOrEmpty($Id)) { return $false }
    if ($Id -cnotmatch $script:IdPattern) { return $false }
    # Windows ignore le point final : « v1. » et « v1 » désigneraient le même dossier.
    if ($Id.EndsWith('.')) { return $false }
    return -not (Test-ReservedName $Id)
}

function ConvertTo-VersionId([string]$Name) {
    $id = ($Name -replace '[^A-Za-z0-9._-]', '-') -replace '^[^A-Za-z0-9]+', ''
    if ($id.Length -gt 64) { $id = $id.Substring(0, 64) }
    $id = $id.TrimEnd('.')
    if ($id -eq '') { return 'version' }
    if (Test-ReservedName $id) { $id = "v-$id" }
    if ($id.Length -gt 64) { $id = $id.Substring(0, 64).TrimEnd('.') }
    return $id
}

# Accepte l'empreinte seule, une ligne de sha256sum ou la sortie de Get-FileHash.
function ConvertTo-Sha256([string]$Text) {
    if ($null -eq $Text) { $Text = '' }
    $found = @([regex]::Matches($Text, '(?<![0-9A-Fa-f])[0-9A-Fa-f]{64}(?![0-9A-Fa-f])') | ForEach-Object { $_.Value.ToLowerInvariant() } | Select-Object -Unique)
    if ($found.Count -eq 1) { return $found[0] }
    if ($found.Count -gt 1) { throw "Plusieurs empreintes SHA256 différentes dans le texte fourni : collez une seule empreinte." }
    throw "Empreinte SHA256 invalide : il faut 64 caractères hexadécimaux (0-9, a-f)."
}

function ConvertTo-Hex([byte[]]$Bytes) {
    $builder = New-Object System.Text.StringBuilder ($Bytes.Length * 2)
    foreach ($b in $Bytes) { [void]$builder.Append($b.ToString('x2')) }
    return $builder.ToString()
}

function Get-LauncherPaths([string]$Root) {
    $full = [System.IO.Path]::GetFullPath($Root)
    $versions = Join-Path $full 'versions'
    return [pscustomobject]@{
        Root     = $full
        Versions = $versions
        State    = Join-Path $versions 'state.json'
        Lock     = Join-Path $versions '.update.lock'
    }
}

function Get-JsonString($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property -or $null -eq $property.Value) { return $null }
    if ($property.Value -isnot [string]) { throw "Champ « $Name » invalide." }
    if ($property.Value -eq '') { return $null }
    return $property.Value
}

function Read-LauncherState([string]$Root) {
    $paths = Get-LauncherPaths $Root
    if (-not [System.IO.File]::Exists($paths.State)) {
        return [pscustomobject]@{ Current = $null; Previous = $null }
    }
    try {
        $data = [System.IO.File]::ReadAllText($paths.State) | ConvertFrom-Json
        $current = Get-JsonString $data 'current'
        $previous = Get-JsonString $data 'previous'
    }
    catch {
        throw "Fichier d'état illisible ($($paths.State)). Lancez Update.cmd et choisissez « Activer une version installée » pour le réécrire."
    }
    foreach ($id in @($current, $previous)) {
        if ($null -ne $id -and -not (Test-VersionId $id)) {
            throw "Fichier d'état invalide ($($paths.State)) : identifiant de version refusé « $id ». Lancez Update.cmd et choisissez « Activer une version installée »."
        }
    }
    return [pscustomobject]@{ Current = $current; Previous = $previous }
}

function Write-TextFileAtomic([string]$Path, [string]$Text) {
    $temporary = "$Path.tmp"
    [System.IO.File]::WriteAllText($temporary, $Text, $script:Utf8NoBom)
    if ([System.IO.File]::Exists($Path)) { [System.IO.File]::Replace($temporary, $Path, $Path + '.bak') }
    else { [System.IO.File]::Move($temporary, $Path) }
}

function Write-LauncherState([string]$Root, [string]$Current, [string]$Previous) {
    foreach ($id in @($Current, $Previous)) {
        if (-not [string]::IsNullOrEmpty($id) -and -not (Test-VersionId $id)) { throw "Identifiant de version refusé : « $id »." }
    }
    if ([string]::IsNullOrEmpty($Current)) { $Current = $null }
    if ([string]::IsNullOrEmpty($Previous) -or $Previous -eq $Current) { $Previous = $null }
    $paths = Get-LauncherPaths $Root
    [void][System.IO.Directory]::CreateDirectory($paths.Versions)
    $json = [ordered]@{ current = $Current; previous = $Previous; updatedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json
    Write-TextFileAtomic $paths.State $json
}

function Test-ReparsePoint([string]$Path) {
    $attributes = [System.IO.File]::GetAttributes($Path)
    return ($attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
}

function Get-VersionDirectory([string]$Root, [string]$Id) {
    if (-not (Test-VersionId $Id)) { throw "Identifiant de version refusé : « $Id »." }
    $path = Join-Path (Get-LauncherPaths $Root).Versions $Id
    if (-not [System.IO.Directory]::Exists($path)) { throw "La version « $Id » n'est pas installée (dossier $path absent)." }
    if (Test-ReparsePoint $path) { throw "Le dossier de la version « $Id » est un lien (jonction ou lien symbolique) : refusé." }
    return $path
}

function Read-VersionMetadata([string]$Path) {
    $file = Join-Path $Path $script:MetadataName
    if (-not [System.IO.File]::Exists($file)) { return $null }
    try { return [System.IO.File]::ReadAllText($file) | ConvertFrom-Json } catch { return $null }
}

function Get-InstalledVersions([string]$Root) {
    $paths = Get-LauncherPaths $Root
    if (-not [System.IO.Directory]::Exists($paths.Versions)) { return @() }
    $list = foreach ($dir in [System.IO.Directory]::GetDirectories($paths.Versions)) {
        $id = [System.IO.Path]::GetFileName($dir)
        if (-not (Test-VersionId $id) -or (Test-ReparsePoint $dir)) { continue }
        $meta = Read-VersionMetadata $dir
        $installed = [System.IO.Directory]::GetCreationTimeUtc($dir)
        $sha = $null
        if ($null -ne $meta) {
            $sha = Get-JsonString $meta 'sha256'
            # PowerShell 7 convertit déjà les dates ISO de ConvertFrom-Json, PowerShell 5.1 les laisse en texte.
            $at = $meta.PSObject.Properties['installedAt']
            if ($null -ne $at -and $at.Value -is [datetime]) { $installed = $at.Value.ToUniversalTime() }
            elseif ($null -ne $at -and $at.Value -is [string]) {
                $installed = [datetime]::Parse($at.Value, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
            }
        }
        [pscustomobject]@{ Id = $id; Path = $dir; Sha256 = $sha; InstalledAt = $installed }
    }
    return @($list | Sort-Object -Property InstalledAt -Descending)
}

# Renvoie le champ Machine de l'en-tête PE (0x8664 pour x64), ou $null si le fichier n'est pas un exécutable Windows.
function Get-PeMachine([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $reader = New-Object System.IO.BinaryReader $stream
        if ($stream.Length -lt 0x40) { return $null }
        if ($reader.ReadUInt16() -ne 0x5A4D) { return $null }
        $stream.Position = 0x3C
        $offset = [long]$reader.ReadInt32()
        if ($offset -lt 0x40 -or $offset + 6 -gt $stream.Length) { return $null }
        $stream.Position = $offset
        if ($reader.ReadUInt32() -ne 0x00004550) { return $null }
        return [int]$reader.ReadUInt16()
    }
    finally { $stream.Dispose() }
}

function Test-VersionLayout([string]$Path) {
    $problems = New-Object System.Collections.Generic.List[string]
    foreach ($name in $script:RequiredFiles) {
        if (-not [System.IO.File]::Exists((Join-Path $Path $name))) { $problems.Add("fichier manquant : $name") }
    }
    foreach ($name in $script:RequiredDirectories) {
        if (-not [System.IO.Directory]::Exists((Join-Path $Path $name))) { $problems.Add("dossier manquant : $name\") }
    }
    $node = Join-Path $Path 'node.exe'
    if ([System.IO.File]::Exists($node)) {
        $machine = Get-PeMachine $node
        if ($null -eq $machine) { $problems.Add("node.exe n'est pas un exécutable Windows (binaire Linux copié par erreur ?)") }
        elseif ($machine -ne 0x8664) { $problems.Add(("node.exe n'est pas un exécutable Windows x64 (machine 0x{0:X4})" -f $machine)) }
    }
    return $problems.ToArray()
}

# Chemin relatif sûr pour une entrée de zip, ou une erreur. Refuse tout ce qui pourrait sortir du dossier cible
# ou désigner autre chose sous Windows (lecteur, flux NTFS, nom de périphérique, point ou espace final).
function Get-SafeEntryPath([string]$Name) {
    $normalized = $Name.Replace('\', '/')
    if ($normalized -eq '') { throw "Entrée de zip sans nom." }
    if ($normalized.StartsWith('/')) { throw "Entrée de zip avec chemin absolu refusée : « $Name »." }
    if ($normalized.Contains(':')) { throw "Entrée de zip refusée (lecteur ou flux NTFS) : « $Name »." }
    $isDirectory = $normalized.EndsWith('/')
    $segments = $normalized.TrimEnd('/').Split('/')
    foreach ($segment in $segments) {
        if ($segment -eq '' -or $segment -eq '.' -or $segment -eq '..') { throw "Entrée de zip refusée (chemin relatif dangereux) : « $Name »." }
        if ($segment -match '[\x00-\x1F<>"|?*]') { throw "Entrée de zip refusée (caractère interdit) : « $Name »." }
        if ($segment.EndsWith('.') -or $segment.EndsWith(' ')) { throw "Entrée de zip refusée (point ou espace final) : « $Name »." }
        if (Test-ReservedName $segment) { throw "Entrée de zip refusée (nom réservé Windows) : « $Name »." }
    }
    return [pscustomobject]@{ Relative = ($segments -join [System.IO.Path]::DirectorySeparatorChar); IsDirectory = $isDirectory }
}

# Calcule le SHA256 et extrait depuis le même descripteur, ouvert sans partage en écriture :
# le fichier ne peut pas changer entre la vérification et l'extraction.
function Expand-VerifiedZip([string]$ZipPath, [string]$ExpectedSha256, [string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression
    $expected = ConvertTo-Sha256 $ExpectedSha256
    $zipFull = [System.IO.Path]::GetFullPath($ZipPath)
    if (-not [System.IO.File]::Exists($zipFull)) { throw "Fichier zip introuvable : $zipFull" }
    $destinationFull = [System.IO.Path]::GetFullPath($Destination).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
    $prefix = $destinationFull + [System.IO.Path]::DirectorySeparatorChar
    [void][System.IO.Directory]::CreateDirectory($destinationFull)

    $stream = [System.IO.File]::Open($zipFull, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
    try {
        $hasher = [System.Security.Cryptography.SHA256]::Create()
        try { $actual = ConvertTo-Hex ($hasher.ComputeHash($stream)) } finally { $hasher.Dispose() }
        if ($actual -ne $expected) {
            throw "Empreinte SHA256 différente : le zip est refusé, rien n'a été installé.`n  attendue : $expected`n  calculée : $actual"
        }
        [void]$stream.Seek(0, [System.IO.SeekOrigin]::Begin)
        $archive = New-Object System.IO.Compression.ZipArchive ($stream, [System.IO.Compression.ZipArchiveMode]::Read, $true)
        try {
            $entries = @($archive.Entries)
            if ($entries.Count -gt $script:MaxEntries) { throw "Zip refusé : plus de $($script:MaxEntries) entrées." }
            $plan = New-Object System.Collections.Generic.List[object]
            $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
            $total = [long]0
            foreach ($entry in $entries) {
                $safe = Get-SafeEntryPath $entry.FullName
                $target = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($destinationFull, $safe.Relative))
                if (-not $target.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Entrée de zip hors du dossier cible : « $($entry.FullName) »." }
                if (-not $seen.Add($target)) {
                    if ($safe.IsDirectory) { continue }
                    throw "Entrée de zip en double : « $($entry.FullName) »."
                }
                if ($safe.IsDirectory -and $entry.Length -ne 0) { throw "Entrée de zip incohérente : « $($entry.FullName) »." }
                $total += $entry.Length
                if ($total -gt $script:MaxTotalBytes) { throw "Zip refusé : contenu décompressé supérieur à $([math]::Round($script:MaxTotalBytes / 1GB)) Gio." }
                $plan.Add([pscustomobject]@{ Entry = $entry; Target = $target; IsDirectory = $safe.IsDirectory })
            }
            $buffer = New-Object byte[] 81920
            foreach ($item in $plan) {
                if ($item.IsDirectory) { [void][System.IO.Directory]::CreateDirectory($item.Target); continue }
                [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($item.Target))
                $declared = $item.Entry.Length
                $source = $item.Entry.Open()
                try {
                    $output = [System.IO.File]::Open($item.Target, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
                    try {
                        $written = [long]0
                        while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
                            $written += $read
                            if ($written -gt $declared) { throw "Zip refusé : « $($item.Entry.FullName) » dépasse la taille annoncée." }
                            $output.Write($buffer, 0, $read)
                        }
                        if ($written -ne $declared) { throw "Zip refusé : « $($item.Entry.FullName) » est tronqué." }
                    }
                    finally { $output.Dispose() }
                }
                finally { $source.Dispose() }
            }
        }
        finally { $archive.Dispose() }
    }
    finally { $stream.Dispose() }
    return $actual
}

function Invoke-WithRetry([scriptblock]$Action) {
    for ($attempt = 1; ; $attempt++) {
        try { return & $Action }
        catch [System.IO.IOException], [System.UnauthorizedAccessException] {
            # Un antivirus ou l'indexation garde souvent un fichier tout juste écrit ouvert quelques instants.
            if ($attempt -ge 15) { throw }
            Start-Sleep -Milliseconds (100 * $attempt)
        }
    }
}

function Remove-DirectoryTree([string]$Path) {
    if (-not [System.IO.Directory]::Exists($Path)) { return }
    # Un lien est supprimé seul, sans toucher sa cible. Directory.Delete ne suit pas les jonctions internes.
    if (Test-ReparsePoint $Path) { [System.IO.Directory]::Delete($Path, $false); return }
    Invoke-WithRetry { [System.IO.Directory]::Delete($Path, $true) }
}

function Invoke-WithUpdateLock([string]$LockRoot, [scriptblock]$LockedAction) {
    $lockPaths = Get-LauncherPaths $LockRoot
    [void][System.IO.Directory]::CreateDirectory($lockPaths.Versions)
    try {
        $lockStream = [System.IO.File]::Open($lockPaths.Lock, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    }
    catch [System.IO.IOException] {
        throw "Une autre mise à jour est déjà en cours. Fermez l'autre fenêtre Update puis réessayez."
    }
    try { & $LockedAction } finally { $lockStream.Dispose() }
}

function Invoke-NodeSmokeTest([string]$VersionPath) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $VersionPath 'node.exe'
    $info.Arguments = '--version'
    $info.WorkingDirectory = $VersionPath
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.CreateNoWindow = $true
    [void]$info.EnvironmentVariables.Remove('NODE_OPTIONS')
    try { $process = [System.Diagnostics.Process]::Start($info) }
    catch { throw "node.exe ne démarre pas : $($_.Exception.Message)" }
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(60000)) {
            try { $process.Kill() } catch { }
            throw "node.exe --version n'a pas répondu en 60 s."
        }
        $process.WaitForExit()
        $text = $stdout.Result.Trim()
        [void]$stderr.Result
        if ($process.ExitCode -ne 0) { throw "node.exe --version a échoué (code $($process.ExitCode))." }
    }
    finally { $process.Dispose() }
    $parsed = [regex]::Match($text, '^v(\d+)\.\d+\.\d+')
    if (-not $parsed.Success) { throw "node.exe --version a répondu « $text »." }
    if ([int]$parsed.Groups[1].Value -ne $script:RequiredNodeMajor) { throw "node.exe est en version $text ; Node $($script:RequiredNodeMajor) est requis." }
    return $text
}

function Get-FlatLayoutHint([string]$Path) {
    $files = @([System.IO.Directory]::GetFiles($Path))
    $dirs = @([System.IO.Directory]::GetDirectories($Path))
    if ($files.Count -eq 0 -and $dirs.Count -eq 1 -and [System.IO.File]::Exists((Join-Path $dirs[0] 'node.exe'))) {
        return "`nLe zip contient le dossier « $([System.IO.Path]::GetFileName($dirs[0])) » : il faut zipper son contenu à plat (node.exe à la racine du zip)."
    }
    return ''
}

function Set-ActiveVersionUnlocked([string]$Root, [string]$Id) {
    $path = Get-VersionDirectory $Root $Id
    $problems = @(Test-VersionLayout $path)
    if ($problems.Count -gt 0) { throw "La version « $Id » est incomplète : $($problems -join ' ; ')." }
    $state = Read-LauncherState $Root
    if ($state.Current -eq $Id) { return $state }
    Write-LauncherState $Root $Id $state.Current
    return Read-LauncherState $Root
}

function Set-ActiveVersion([string]$Root, [string]$Id) {
    Invoke-WithUpdateLock $Root { Set-ActiveVersionUnlocked $Root $Id }
}

# Retour à la version précédente. Un second appel revient à la version d'origine.
function Undo-ActiveVersion([string]$Root) {
    Invoke-WithUpdateLock $Root {
        $state = Read-LauncherState $Root
        if ($null -eq $state.Previous) { throw "Aucune version précédente enregistrée : rien à annuler." }
        Set-ActiveVersionUnlocked $Root $state.Previous
    }
}

function Install-VersionZip {
    param(
        [Parameter(Mandatory = $true)][string]$Root,
        [Parameter(Mandatory = $true)][string]$ZipPath,
        [Parameter(Mandatory = $true)][string]$Sha256,
        [string]$Id,
        [switch]$Activate,
        [switch]$SkipSmokeTest
    )
    $hash = ConvertTo-Sha256 $Sha256
    if ([string]::IsNullOrEmpty($Id)) { $Id = ConvertTo-VersionId ([System.IO.Path]::GetFileNameWithoutExtension($ZipPath)) }
    elseif (-not (Test-VersionId $Id)) { throw "Identifiant de version refusé : « $Id » (lettres, chiffres, . _ -, 64 caractères au plus)." }

    Invoke-WithUpdateLock $Root {
        $paths = Get-LauncherPaths $Root
        foreach ($old in [System.IO.Directory]::GetDirectories($paths.Versions, '.staging-*')) { Remove-DirectoryTree $old }

        # Même nom déjà installé : même contenu, on le réutilise ; sinon on suffixe par le début de l'empreinte.
        $existing = $null
        foreach ($candidate in @($Id, ("{0}-{1}" -f $Id.Substring(0, [math]::Min($Id.Length, 55)), $hash.Substring(0, 8)))) {
            $candidatePath = Join-Path $paths.Versions $candidate
            if (-not [System.IO.Directory]::Exists($candidatePath)) { $Id = $candidate; break }
            $meta = Read-VersionMetadata $candidatePath
            if ($null -ne $meta -and (Get-JsonString $meta 'sha256') -eq $hash) { $existing = $candidate; break }
            $Id = $null
        }
        if ($null -eq $existing -and $null -eq $Id) { throw "Une autre version porte déjà ce nom. Renommez le zip ou passez -Id <nom>." }

        $nodeVersion = $null
        if ($null -ne $existing) {
            $Id = $existing
        }
        else {
            $staging = Join-Path $paths.Versions (".staging-" + [guid]::NewGuid().ToString('N'))
            $final = Join-Path $paths.Versions $Id
            try {
                [void](Expand-VerifiedZip $ZipPath $hash $staging)
                $problems = @(Test-VersionLayout $staging)
                if ($problems.Count -gt 0) { throw ("Zip refusé, contenu incomplet : " + ($problems -join ' ; ') + '.' + (Get-FlatLayoutHint $staging)) }
                $metadata = [ordered]@{ sha256 = $hash; source = [System.IO.Path]::GetFileName($ZipPath); installedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json
                [System.IO.File]::WriteAllText((Join-Path $staging $script:MetadataName), $metadata, $script:Utf8NoBom)
                Invoke-WithRetry { [System.IO.Directory]::Move($staging, $final) }
            }
            finally {
                # Un reste éventuel est nettoyé au prochain passage : ne pas masquer l'erreur d'origine.
                try { Remove-DirectoryTree $staging } catch { }
            }
            if (-not $SkipSmokeTest) {
                try { $nodeVersion = Invoke-NodeSmokeTest $final }
                catch {
                    $reason = $_.Exception.Message
                    Remove-DirectoryTree $final
                    throw "Version refusée, rien n'a changé : $reason"
                }
            }
        }
        $state = $null
        if ($Activate) { $state = Set-ActiveVersionUnlocked $Root $Id }
        [pscustomobject]@{ Id = $Id; Sha256 = $hash; AlreadyInstalled = ($null -ne $existing); NodeVersion = $nodeVersion; State = $state }
    }
}

function Get-RunningVersionIds([string]$Root) {
    $prefix = (Get-LauncherPaths $Root).Versions + [System.IO.Path]::DirectorySeparatorChar
    try { $processes = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'node.exe'" -ErrorAction Stop) }
    catch { return @() }
    $ids = foreach ($process in $processes) {
        $exe = $process.ExecutablePath
        if ($null -ne $exe -and $exe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            $exe.Substring($prefix.Length).Split([System.IO.Path]::DirectorySeparatorChar)[0]
        }
    }
    return @($ids | Select-Object -Unique)
}

# Versions supprimables : ni l'active, ni la précédente (retour arrière), ni une version en cours d'exécution.
function Get-PruneCandidates([string]$Root) {
    $state = Read-LauncherState $Root
    $running = @(Get-RunningVersionIds $Root)
    return @(Get-InstalledVersions $Root | Where-Object { $_.Id -ne $state.Current -and $_.Id -ne $state.Previous -and $running -notcontains $_.Id })
}

function Remove-InstalledVersion([string]$Root, [string]$Id) {
    Invoke-WithUpdateLock $Root {
        $path = Get-VersionDirectory $Root $Id
        $state = Read-LauncherState $Root
        if ($Id -eq $state.Current -or $Id -eq $state.Previous) { throw "La version « $Id » est active ou sert au retour arrière : elle est conservée." }
        if (@(Get-RunningVersionIds $Root) -contains $Id) { throw "La version « $Id » est en cours d'exécution : fermez Notrecode d'abord." }
        Remove-DirectoryTree $path
    }
}

Export-ModuleMember -Function Test-VersionId, ConvertTo-VersionId, ConvertTo-Sha256, Get-LauncherPaths, Read-LauncherState, Write-LauncherState,
    Get-VersionDirectory, Get-InstalledVersions, Get-PeMachine, Test-VersionLayout, Expand-VerifiedZip, Invoke-WithUpdateLock,
    Invoke-NodeSmokeTest, Set-ActiveVersion, Undo-ActiveVersion, Install-VersionZip, Get-RunningVersionIds, Get-PruneCandidates,
    Remove-InstalledVersion
