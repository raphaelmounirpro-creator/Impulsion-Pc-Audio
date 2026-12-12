---
name: music-library-manager
description: Modifier le scan, la déduplication, les playlists ou les restaurations Android dans Impulsion Music PC.
---
Partir de src-tauri/src/library.rs, migrations/music001.sql, src/model.ts et src/backup.ts. Une piste garde son UUID et ses fichiers ont chacun leur emplacement. Comparer les SHA-256 complets avant toute fusion physique. Garder les références indisponibles.
Exécuter real_scan, middle et npm.cmd test. Vérifier les deux ordres de restauration Android, les collisions q1, l’idempotence et les doublons de file. Réserver les opérations physiques à des copies temporaires pour les tests.