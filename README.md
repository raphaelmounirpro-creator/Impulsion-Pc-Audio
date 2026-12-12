# Impulsion Music pour Windows · 0.1.0

Première version locale x64, en français et sans compte. La bibliothèque et la lecture utilisent les fichiers du PC. Les accès en ligne sont facultatifs. L’état détaillé figure dans [la matrice de parité](docs/PARITE.md) et [le rapport d’essais](docs/TESTS.md).

![Premier lancement de la version Windows](docs/captures/accueil.png)

## Installer ou lancer

Ce dépôt contient les sources, les tests et la documentation. Pour obtenir le dossier local `release\`, suivre [Construire et vérifier](#construire-et-vérifier). Les exécutables restent exclus du dépôt pour les [raisons de redistribution détaillées ici](THIRD_PARTY_LICENSES.md).

1. Vérifier les fichiers locaux avec `release\SHA256SUMS.txt`. La commande PowerShell `Get-FileHash -Algorithm SHA256 .\release\Impulsion-Music-0.1.0-x64-setup.exe` calcule l’empreinte de l’installateur.
2. Exécuter `release\Impulsion-Music-0.1.0-x64-setup.exe`. Le programme NSIS installe l’application pour l’utilisateur courant et embarque le programme d’installation autonome de WebView2. L’installateur et le lecteur sont **non signés**. Garder les protections Windows actives.
3. Pour un essai sans installation sur un PC déjà équipé de WebView2, ouvrir `release\Impulsion Music\impulsion.exe`. Garder les dossiers voisins `binaries` et `notices`. L’exécutable seul ne suffit pas pour lire la musique.
4. Pour désinstaller, quitter le lecteur puis utiliser Paramètres Windows → Applications → Applications installées → Impulsion Music. Conserver les données de l’application pour retrouver le profil. Ne jamais sélectionner la suppression de données pour une simple réinstallation.

Cible Windows 10 et 11 x64. Essais effectués sous Windows 11 build 26300 et dans son bac à sable. Windows 10 et une seconde machine physique restent à vérifier.

## Utilisation

- **Accueil** → Ajouter un dossier. Le bouton Musique Windows analyse le dossier Musique du compte. Actualiser réutilise les empreintes des fichiers inchangés. Dans Paramètres, Analyse complète recalcule les empreintes. L’actualisation périodique est facultative.
- **Musique** → Albums → choisir un vinyle → Tout lire. Un clic sur le titre démarre aussi la lecture. Le menu à trois points et le clic droit ouvrent les actions. Une case sélectionne plusieurs pistes. Les flèches de la file permettent le réordonnancement au clavier.
- **En écoute** s’ouvre avec la pochette de la barre basse. Déplacer le curseur circulaire ou linéaire pour changer de position. La minuterie fonctionne pour 15, 30, 45, 60 minutes ou jusqu’à la fin du titre. Pour des paroles synchronisées, placer un fichier UTF-8 du même nom avec extension .lrc à côté de la musique.
- **Paramètres** → Égaliseur. Les dix bandes sont directement visibles. Changer un gain active le traitement PCM. Neutre remet les gains à zéro. Créer jusqu’à 50 profils. ReplayGain exploite le gain de piste présent dans les tags au prochain démarrage du titre.
- **Playlists** → Nouvelle playlist. Dans Musique, cocher une ou plusieurs pistes et choisir Ajouter à une playlist. Dans le menu d’un titre, sélectionner une ou plusieurs humeurs. Importer une liste locale M3U/M3U8 après avoir indexé la musique. L’export privilégie les chemins relatifs sous le dossier de destination. Les chemins absolus peuvent révéler vos dossiers.
- **Vos écoutes** agrège les temps joués et les événements qui atteignent la moitié d’un morceau ou 30 secondes, selon le premier seuil atteint.
- Utiliser le bouton de réduction en bas à gauche pour conserver la lecture dans la zone de notification. Utiliser Quitter pour arrêter l’application. La fermeture de la fenêtre termine le processus.
- **Modifier les informations affichées** conserve les originaux. **Modifier le fichier audio** applique les modifications sur disque après confirmation et contrôles. Arrêter la piste active avant de l’éditer. Les copies multiples empêchent cette édition. La conversion crée un autre fichier sans écrasement. Une conversion FLAC ne recrée aucune information perdue.
- Masquer un dossier retire sa disponibilité. Retirer une référence indisponible affecte son historique et ses listes. Corbeille concerne le chemin physique affiché. Lire chaque confirmation.

![Lecture sur les fichiers temporaires du test](docs/captures/lecteur.png)

| Raccourci | Action |
|---|---|
| Ctrl+O | Choisir des fichiers |
| Ctrl+F | Recherche locale |
| Espace | Lecture ou pause hors des contrôles de saisie et des boutons |
| Échap | Fermer le panneau ou revenir |
| Ctrl+V | Coller dans le champ actif |
| Tab, Maj+Tab, Entrée | Naviguer et activer les commandes |

## Passer du téléphone au PC

Sur Android, exporter une sauvegarde JSON complète ou de playlists. Copier séparément les fichiers audio sur Windows. Indexer le dossier puis ouvrir Paramètres → Importer une sauvegarde. Examiner les quantités avant de fusionner et choisir si les réglages compatibles doivent être remplacés. Importer avant le scan est également possible. L’association automatique après scan s’appuie sur le SHA-256 complet ou le chemin local M3U8. Pour une ancienne empreinte partielle seule, contrôler les références dans Indisponibles. Une URI Android n’est pas transformée en chemin Windows.

Le JSON PulseMusic v2 exclut audio, images, contenu de la file, paramètres réseau et dossiers exclus. Les réglages de l’égaliseur PC sont ramenés à trois valeurs pour Android. Le détail des dix bandes n’est donc pas transférable par ce format. Les sauvegardes complètes contiennent l’historique privé, les références M3U8 peuvent contenir des chemins. Garder les sauvegardes en lieu sûr.

## Importer

1. Dans Spotify ou Deezer, ouvrir une playlist publique. Choisir Partager → Copier le lien. Dans Impulsion, choisir Importer → Coller → Analyser. Un lien de titre vise un morceau, un lien d’album une sortie, un lien d’artiste une sélection limitée. Si un lien court échoue, essayer l’adresse publique complète.
2. La sélection conserve les résultats et le format localement. Un catalogue identifie les morceaux. Aucun audio protégé n’est extrait de Spotify ou Deezer. Créer une playlist locale utilise les correspondances déjà indexées et ignore les absences. Le transfert audio est une autre commande.
3. Vérifier les cases, le format et la destination. Le dossier proposé est Musique\\Impulsion. Confirmer uniquement un contenu dont l’enregistrement est autorisé par le titulaire des droits et la source. Une recherche peut échouer faute d’identité, de durée, d’autorisation ou de disponibilité. Ne pas substituer un autre titre.
4. Les tâches sont conservées dans SQLite. Réessayer une interruption manuellement. Réindexer les fichiers terminés si le transfert est terminé mais le fichier manque dans Musique. Les fichiers intermédiaires ne garantissent pas une reprise au dernier octet.

## Stockage et confidentialité

Les bases `music.sqlite` et `imports.sqlite` se trouvent sous `%LOCALAPPDATA%\\be.raph.impulsion.pc`. Le profil comprend dossiers, noms, historique, file, préférences, images choisies, brouillon et liens. Il n’est pas chiffré par l’application. Le journal exportable est limité à 300 erreurs catégorisées. Aucune télémétrie applicative. Le presse-papiers n’est consulté que par l’action Coller. Le réseau dépend des demandes d’import ou de recherche et des réglages d’automatisation.

La fonction Wi-Fi uniquement bloque les recherches de métadonnées tant que le trajet ne peut pas être certifié. Son extension aux imports bloque les nouveaux lancements. Elle ne coupe pas de manière garantie les échanges engagés. Pour éviter tout transfert, laisser les automatismes désactivés et ne pas lancer de recherche ou d’import.

## Dépannage

- Aucun son. Vérifier volume et sortie dans Paramètres. Changer de sortie puis réessayer. Vérifier les composants dans À propos si la lecture échoue.
- Titre indisponible. Rebrancher le disque, réintégrer le dossier et actualiser. La vue Indisponibles permet un rattachement confirmé si les informations concordent.
- Écriture interrompue. Conserver les copies dont le nom commence par `.impulsion-original-`. Relancer avec le disque connecté. Si le compteur de récupération reste non nul, mettre à l’abri le morceau et la copie avant toute autre intervention.
- Un transfert peut exiger un dossier local NTFS autorisant les liens physiques. Éviter les destinations redirigées. Ne pas déplacer les composants natifs de leur dossier.

## Construire et vérifier

Ouvrir PowerShell à la racine. Environnement de développement testé avec Node.js 26.13.0, npm, Rust MSVC x64 1.98.1, outils C++ et SDK Windows. Le premier approvisionnement des outils et des dépendances de développement nécessite un réseau ou des caches disponibles. Le produit installé embarque les outils de lecture.

```powershell
$env:Path = "$HOME\.cargo\bin;$env:Path"
$env:CARGO_HOME = "$PWD\.local\cargo"
npm.cmd ci
# Si les quatre outils ne sont pas déjà présents
npm.cmd run tools:fetch
npm.cmd run tools:verify
npm.cmd run notices:deps
npm.cmd test
npm.cmd run test:ui
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --release --locked --lib --tests
npm.cmd run desktop:build
node scripts/release.mjs
node scripts/native-smoke.mjs "release/Impulsion Music/impulsion.exe"
```

Le script de construction Tauri embarque le frontend. Une simple compilation Cargo sans fonctionnalité custom-protocol peut chercher le serveur Vite. Les tests Playwright d’interface utilisent Microsoft Edge. Voir [les commandes des essais séparés](docs/TESTS.md) pour le réseau, le matériel et le bac à sable. Les trois skills de maintenance se trouvent sous `.agents/skills`.

[Licences, origine des outils et limites de redistribution](THIRD_PARTY_LICENSES.md) · [Décisions PC](IMPULSION_MUSIC_PC.md)
