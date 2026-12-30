# Vérifications de win01

ZIP testé sur Windows x64 10.0.26300.10251, empreinte SHA256 b78f4b09bbd82bf5d99be7edf9e06b8b35c226e6d1872b5984cb294f6ac8a1d9. Le fichier reçu sur Windows a la même empreinte que l'archive Linux. Build Linux avec Node 24.22.0, sous le minimum déclaré 24.22.3, runtime livré 24.22.3.

- 40 tests Node réussis pour les adaptations et la détection des programmes.
- 15 tests PowerShell réussis, avec le vrai node.exe et des cas de refus d'archives.
- Deux serveurs simultanés sur les ports 49191 et 49192, chacun dans un profil vierge. Edge a ouvert l'assistant, le serveur a créé un fil dans un chemin accentué et installé le plugin de démonstration. La configuration a changé à chaud. Exécution de PowerShell, ConPTY, saisie interactive, lecture du résultat calculé et fermeture du terminal vérifiées.
- Deux exécutions de Codex avec une API de test locale ont rendu NCW_OK. Identifiants de runs 5da90fee-6117-4bd8-9882-5913474509f0 et e088cf8a-24da-4034-8e7c-129fcd857d44.
- Sur le port 49193, remplacement du code du plugin hello avec plugins.update et réponse modifiée vérifiée dans le même processus.
- Archive signée du même build activée sous build-26d4c342235ad5dc. Start.cmd --version vérifié avant et après retour à win01. Signature altérée refusée, état inchangé.
