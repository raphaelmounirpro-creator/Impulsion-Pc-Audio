# Impulsion Music PC

Ce document suit le développement local du lecteur Windows. Le [cahier des charges complet](docs/PROMPT_IMPULSION_MUSIC_PC.md) reste la référence pour les quinze sections et les tests. Voir aussi la [matrice de parité](docs/PARITE.md), le [guide utilisateur](README.md) et le [rapport de validation](docs/TESTS.md).

## Décisions du 12 décembre 2026

- Projet PC distinct dans **Impulsion Pc Audio**. La référence Android locale est au tag v1.3.3. Les sources AudioForge MIT v0.1.14 comprennent des modifications de travail. Leur copie a été adaptée ici, sans changement dans les projets d’origine.
- Windows x64, application gratuite et locale. Tauri 2, React, TypeScript strict, Vite, Tailwind, Lucide, Rust, SQLite et Lofty. Interface française, clavier et souris.
- Dix bandes directement accessibles, selon le choix du propriétaire. De 31,25 Hz à 16 kHz, gain de −12 à +12 dB. Traitement PCM stéréo dans Rust, sortie WinMM et contrôles multimédias SMTC. FFmpeg permet de couvrir aussi l’Opus avec le même chemin audio. Pas de pile Rodio ou Symphonia supplémentaire. Le volume est propre à l’application.
- Conversion des dix bandes en trois moyennes arrondies pour le JSON Android. Les quatre premières forment les basses, les trois suivantes les médiums, les trois dernières les aigus. En sens inverse chaque valeur est répétée dans son groupe. Cette conversion perd du détail. Les réglages Windows complets sont conservés dans le profil PC.
- Identité dérivée du symbole vectoriel Android. Aucun faux artiste, aucune pochette inventée, aucun contenu de démonstration intégré.
- La fenêtre locale utilise le dialogue Tauri, le menu de notification et un verrou Windows par profil. Pas de mise à jour automatique, de démarrage automatique ou d’accès au presse-papiers à l’ouverture.
- Scripts et tests à lancer depuis la racine. Le moteur de lecture est dans `src-tauri/src/sound.rs`, l’index dans `library.rs`, les écritures dans `files.rs`, l’import dans `catalog.rs`, `queue.rs` et `engine.rs`. La file de lecture et les écrans utilisent un contrôleur unique dans `src/player.ts`. Les compétences de maintenance sont dans `.agents/skills`.

## Évolutions

La synchronisation du téléphone et les sources NAS restent hors du périmètre actuel. Pour OpenSubsonic, étendre MusicSource avec une ressource de lecture distante résolue à la demande et une politique de cache explicite. Maintenir les UUID des pistes, leur disponibilité et l’indépendance des listes. Aucun serveur n’est créé.
