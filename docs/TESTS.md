# Impulsion Music PC 0.1.0

## Import et pochettes du 23 décembre 2026

- 102 tests Rust et 44 tests Vitest réussis. Les trois parcours de navigation ont réussi avec Brave en 1 280, 860 et 600 pixels de large.
- Le moteur a identifié les deux publications recherchées malgré la répétition du nom d’un invité et la mention « Album Version ». La vérification s’est limitée aux métadonnées et aux formats disponibles.
- La bibliothèque a relu 28 images intégrées. Les 28 fiches Spotify correspondantes ont fourni une pochette, dont quatre légèrement rectangulaires. Une erreur de réseau temporaire a nécessité une seconde demande. Les imports prévoient désormais une nouvelle tentative automatique dans ce cas.
- Les tests sur MP3 temporaires ont confirmé l’intégration et la relecture de pochettes Spotify de 640 × 640 pixels et Deezer de 1 000 × 1 000 pixels. La recherche MusicBrainz et le chargement de la pochette depuis Cover Art Archive ont également réussi.
- Dans le lecteur Windows avec un profil jetable, la répétition d’un import a produit un résumé de doublon sans alerte ni nouveau transfert. L’acceptation d’une pochette de catalogue a modifié l’affichage en conservant le SHA-256 du MP3.

Pour refaire les contrôles en ligne, utiliser les commandes suivantes depuis le dossier du projet. Les services publics peuvent limiter les requêtes ou changer les publications disponibles.

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib network_catalog_ -- --ignored --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib public_album_cover -- --ignored --nocapture
```

## Installateur GitHub du 13 décembre 2026

Le paquet public de 8 069 394 octets a pour SHA-256 `c6b55cec24f42a95f8d34f94f9357b3224b4de9112fead75282afacebc159050`. L’extraction du NSIS avec 7-Zip confirme la présence du lecteur, de l’installateur en ligne de WebView2 (signature valide), des licences et des notices. Aucun des quatre exécutables à télécharger au premier lancement ne figure dans le paquet.

- Les 30 tests Vitest ont réussi, y compris le consentement au téléchargement et la reprise après une erreur. Les trois parcours Playwright ont réussi sous Chrome, Edge étant absent.
- Avec le lecteur extrait du paquet, un profil temporaire et un dossier `binaries` sans exécutables, `node scripts/native-smoke.mjs .local/web-verified/impulsion.exe --public` a validé le téléchargement après clic, les quatre empreintes, la lecture des sept formats, la reprise, la conversion et la restauration de la sauvegarde.
- Pour tester l’installation, placer le fichier dans `release/public/Impulsion-Music-0.1.0-x64-setup.exe` et exécuter `node scripts/sandbox.mjs --public`. Le contrôle des applications de Windows Sandbox a bloqué le lancement de l’installateur non signé (0x800711C7). Le cycle installation, désinstallation et réinstallation de cette version reste à confirmer.

## Paquet hors ligne du 12 décembre 2026

## Livrables locaux

| Élément | Emplacement | SHA-256 |
|---|---|---|
| Installateur NSIS x64 | `release\Impulsion-Music-0.1.0-x64-setup.exe` | `6185408395d065d74eba39d063697086b1b911bc5a00db3e1a553b3652ebd3b1` |
| Lecteur avec dossiers voisins | `release\Impulsion Music\impulsion.exe` | `73dec0bdaefa56192710ecc2509d871c36d1803c4f48e2a1abeb5c87fd8db63c` |

Les deux binaires sont non signés. Taille mesurée du paquet 444 181 379 octets. Le manifeste local `release\SHA256SUMS.txt` correspond à la compilation du poste de test. Une nouvelle compilation peut produire des empreintes différentes. Voir la [matrice et les limites](PARITE.md).

## Résultats

- Poste de compilation Windows 11 10.0.26300 x64, Ryzen 5 5600X, Node 26.13.0, Cargo 1.98.1, WebView2 installé 158.0.4370.61. Compilation TypeScript stricte, Vite et Tauri 2.12.5 de production réussies.
- Rust en mode release, 96 tests déterministes réussis, aucune erreur, 11 essais facultatifs ignorés par cette commande. Six ont été exécutés séparément. Les cinq autres concernent des rapprochements locaux ou des publications de catalogue particulières et n’ont pas été lancés.
- Clippy terminé avec 8 avertissements sur l’ensemble bibliothèque et tests, dont 5 pour la bibliothèque. Ils concernent des simplifications, des tranches, l’ordre des modules et des bornes de motifs dans l’encodeur FLAC hérité. Aucun blocage de compilation.
- Vitest, 29 réussites sur 29. Les quatre contrôles complémentaires couvrent l’ordre M3U8 avec dialogue simulé, les scores MusicBrainz, la restriction réseau et une collision q1. Playwright sur Edge en mouvement réduit, 3 réussites sur 3, fenêtres de 1 280 × 820, 860 × 605 et 600 × 460. Le test web contrôle la navigation et la saisie. Le test natif distinct vérifie l’accès disque et le lecteur.
- 10 000 courts WAV PCM distincts de 0,15 s dans un dossier temporaire. Premier scan en 5,962 s, second en 1,871 s avec 10 000 empreintes réutilisées. Zéro doublon et zéro fichier ignoré. Une mesure de recherche sur 10 000 lignes synthétiques a donné 43 ms. Ni la mémoire maximale ni la concurrence avec une écoute longue n’ont été mesurées.
- Test matériel device, signal WAV généré de 2 s démarré à 1,25 s. Sortie WinMM, vérification du gain de 6 dB à 1 kHz et de l’isolation des canaux. Essai natif séparé avec MP3, M4A, FLAC, Opus, Ogg, WAV et AAC. La tête de lecture avance et SMTC est initialisé. Aucun enregistrement de la sortie physique.
- Écriture de tags et de pochettes sur fichiers générés, comparaison des flux et contrôle du refus d’un ancien aperçu. Déplacement d’un doublon temporaire vers la Corbeille. Le test du programme a modifié un WAV sous le même UUID et créé un FLAC séparé. Le premier essai avait refusé le fichier temporaire sans extension. Correction et nouvel essai réussis.
- Profil natif isolé sous le dossier temporaire, analyse de sept fichiers, ouverture de l’album, lecture et pause, création de la playlist Essai local par sélection, redémarrage en pause avec entrée et position restaurées. Dernier essai à 2 010 ms. Export JSON v2 par le module de sauvegarde sur un fichier de test, réimport en mémoire deux fois, écriture du résultat dans le profil SQLite et vérification de la playlist à l’écran. Le test ne pilote pas le sélecteur de fichiers JSON Windows.
- Réseau facultatif. Playlist Deezer 3155776842, 100 titres. Artiste Deezer 27, dix résultats avec indication partielle. Album Spotify 7o6CmwqbQ4epcwULBagSaM, un titre. Playlist Spotify 37i9dQZF1DXcBWIGoYBM5M, 50 titres. File de téléchargement toujours vide après ces analyses. Les résultats d’un service externe peuvent changer.
- Transfert séparé du fichier [Inherently funny word.opus, Arlo Barnes, CC0](https://commons.wikimedia.org/wiki/File:Inherently_funny_word.opus) par la file native dans un répertoire temporaire, conversion MP3 et contrôle par décodage complet. Fichier de 15 149 889 octets lors du dernier essai. Aucun fichier de test intégré à l’application.
- Windows Sandbox, réseau et presse-papiers désactivés, utilisateur WDAGUtilityAccount. Installation silencieuse sous C:\ImpulsionValidation, contrôle des quatre SHA-256, fenêtre Impulsion Music réactive et base music.sqlite créée. Désinstallation avec disparition de l’exécutable, conservation de la base et d’un contrôle dans Musique. Réinstallation et réouverture réussies. Séquence répétée avec le script Node du projet, bac à sable fermé. Cela ne démontre ni l’installation sur un compte Windows standard indépendant, ni le fonctionnement de tous les codecs dans l’environnement isolé.
- Les notices de 9 paquets npm, 202 crates et 11 suppléments sont à jour. Les quatre outils correspondent à tool-lock.json. Les essais ont été réalisés localement, sans modification du projet Android ni installation du programme sur l’hôte.

## Reproduire

Après les commandes de construction du [README](../README.md), ouvrir PowerShell à la racine. Les tests de lecture produisent un son bref à faible volume. Les commandes réseau sont isolées du parcours local.

```powershell
$env:Path = "$HOME\.cargo\bin;$env:Path"
$env:CARGO_HOME = "$PWD\.local\cargo"
node scripts/native-smoke.mjs "release/Impulsion Music/impulsion.exe"
node scripts/sandbox.mjs
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib sound::tests::device -- --ignored
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib ten_thousand -- --ignored --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib round_trip_audio -- --ignored
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib real_recycle_bin -- --ignored
```

Le script de bureau lance exactement le programme fourni avec un dossier de données de test et un profil WebView2 distinct. Il ne consulte pas la bibliothèque personnelle. Il crée des signaux à partir de FFmpeg, utilise l’interface de commande locale pour la sélection du dossier et les opérations sur les copies, et pilote les écrans du lecteur via Playwright. Il recrée les captures dans docs/captures. Les profils d’essai se trouvent sous %TEMP%\\impulsion-UUID. Le script Sandbox demande la disponibilité de Windows Sandbox et de wsb.exe.

```powershell
# Uniquement pour vérifier les services publics
node scripts/native-smoke.mjs "release/Impulsion Music/impulsion.exe" --online
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib public_playlist -- --ignored --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib cc0 -- --ignored --nocapture
```

## Captures de l’application

[Accueil](captures/accueil.png) · [Bibliothèque](captures/bibliotheque.png) · [Lecture](captures/lecteur.png) · [Égaliseur](captures/egaliseur.png)

## Acceptation encore ouverte

Voir chaque ligne de [la matrice](PARITE.md). Aucune capture réseau exhaustive, bascule Wi-Fi/Ethernet, injection de panne aux différentes étapes d’écriture, campagne de disque plein, essai en Bluetooth, veille prolongée, revue Narrateur ou mesure DPI Windows de 100 à 200 %. Le montage d’une distribution publique avec l’intégralité des sources GPL correspondantes reste à réaliser.
