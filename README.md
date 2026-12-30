# NOTREcode Windows x64

Distribution pilote indépendante pour Windows x64, sans WSL. Le serveur Node écoute sur la boucle locale et ouvre l'interface web de NOTREcode dans le navigateur par défaut. Le paquet contient Node 24.22.3, Codex CLI 0.163.0, les modules natifs x64, le terminal ConPTY et le lanceur Windows PowerShell 5.1. La voix de Codex est exclue.

## Utilisation

[Télécharger NOTREcode Windows x64](https://github.com/ledouxm/notrecode-windows/releases/download/win01/Notrecode-Windows-x64.zip) · [Empreinte SHA256](https://github.com/ledouxm/notrecode-windows/releases/download/win01/Notrecode-Windows-x64.zip.sha256) · [Guide utilisateur](delivery/dist/LISEZ-MOI.txt)

1. Extraire tout le ZIP dans un dossier personnel accessible en écriture.
2. Ouvrir `Start.cmd` et garder la fenêtre ouverte.
3. Lancer `Connexion-Codex.cmd` pour connecter son propre compte, puis choisir un dossier de projet et Codex dans l’interface.

Le profil de l'application et le dossier Codex vivent sous %LOCALAPPDATA%\NotrecodeWindows\profile. Un profil est partagé par les versions lancées depuis le même compte Windows.

## Construction isolée

Sous Linux, dans une copie neuve de ce dépôt, avec Node 24.22.3 ou ultérieur compatible, npm 11, pnpm 12.23.0, Python 3.11+, Git, tar et rsync, exécuter

    bash build.sh /chemin/vers/maocode
    bash verify-source.sh /chemin/vers/maocode
    cd release && sha256sum -c Notrecode-Windows-x64.zip.sha256

Les sources sont exportées par git archive au commit 6b8d1fc60f824a4335c23e3410ce640caf8f2562. Le build modifie uniquement le dossier local source/. Le script de vérification utilise une seconde extraction upstream/. Le dépôt amont et ses worktrees ne reçoivent aucun fichier. Les versions des modules Windows sont épinglées dans package-lock.json. npm ci --force permet de préparer leurs binaires depuis Linux, avec les scripts d’installation désactivés. L’avertissement ConPTY du patcher concerne le dossier Linux. Le build vérifie la présence du module Windows dans stage/.

Le patch de détection Codex conserve la recherche Windows dans which.ts. Le lancement passe par adapters/patch.mjs pour les exécutables natifs, scripts, processus et terminaux. runtime-patch.mjs traite les chemins de projets et le chargement des enfants isolés. Lors d'un changement de révision, mettre à jour le commit dans les deux scripts, vérifier les ancres et exécuter à nouveau tous les tests dans une copie neuve.

## Vérification Windows

Depuis un répertoire temporaire dédié, extraire le ZIP dans final/, copier smoke.mjs, codex-test.mjs, le dossier delivery/ et le dossier source/docs/guide/hello-plugin sous le nom hello-plugin. Edge est utilisé en mode sans fenêtre. Ces tests créent des profils temporaires dans le répertoire courant. Exécuter avec un port libre

    final\versions\win01\node.exe smoke.mjs final\versions\win01 49191
    final\versions\win01\node.exe codex-test.mjs final
    powershell -NoProfile -File delivery\tests\Launcher.Tests.ps1 -NodeExe "%CD%\final\versions\win01\node.exe"

Le test Codex utilise le programme du paquet avec une réponse locale déterministe. Aucun compte n'est fourni. Le test d'interface utilise le lien à usage unique et un plugin de démonstration isolé auquel le test accorde explicitement la permission réseau. Sans mécanisme de filtrage réseau adapté, certains plugins sont refusés par défaut. Ne pas désactiver l'isolation globalement.

## Mise à jour locale

Pour une nouvelle version validée, le mainteneur lance

    python3 package.py update
    node sign.mjs release/Update.zip

La clé privée .release-key.pem reste sur le poste du mainteneur. Conserver une sauvegarde privée. Le lanceur vérifie les mises à jour avec delivery/dist/launcher/release.pub. Le ZIP initial n'est pas signé Authenticode. Transmettre Update.zip et Update.zip.sig ensemble. Installer-MAJ.cmd active la nouvelle version au prochain démarrage. Retour.cmd inverse l'activation. Le profil et les éventuelles migrations de données restent en place. Update.cmd sert à la gestion manuelle avec vérification SHA256.

Il n'y a pas de serveur de publication. Les amis n'ont pas besoin de compiler. La distribution ne suit pas automatiquement chaque commit amont.

## Limites de la version pilote

Essais sur un seul PC Windows x64 avec deux profils de données distincts. Aucune connexion facturée ou validation d'un compte tiers. Les agents autres que Codex, les fonctions Unix, l'installation en service, les plugins exigeant une sandbox Unix et la reprise de tâches pendant un redémarrage ne sont pas certifiés. Les scripts shell Unix peuvent échouer. Les processus détachés de leur parent peuvent survivre à la fermeture de celui-ci. Le hot reload vérifié concerne un plugin serveur et sa configuration. Le remplacement de la distribution nécessite une relance.
