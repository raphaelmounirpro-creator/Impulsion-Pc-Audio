# Parité avec Impulsion Music Android 1.3.3

Inventaire initial du 12 décembre 2026. Dossier PC vide sous Windows 11 build 26300 x64. Référence Android locale au tag v1.3.3. AudioForge 0.1.14 contenait déjà 28 modifications ou fichiers non suivis. Lecture et copie sélective uniquement. Les originaux ont été préservés.

Les résultats portent sur le périmètre indiqué dans la colonne Essai. « Partiel » indique une fonction incomplète ou dont l’acceptation reste à établir. Les tests réseau sont séparés des essais déterministes.

| Fonction Android | Équivalent PC | Essai | Résultat et limite |
|---|---|---|---|
| Accueil, navigation, thème | Interface React locale et vinyles | Captures de la fenêtre et trois tailles Playwright | Réussi sur les tailles testées. Narrateur et DPI réels à vérifier. |
| Bibliothèque et sources | LocalMusicSource, pistes et emplacements SQLite | real_scan et parcours natif | Réussi sur MP3, AAC, M4A, FLAC, Opus, Ogg Vorbis et WAV. Le scan sonde le début, pas toute la piste. |
| Empreinte rapide et SHA complet | q1 grand-boutiste, SHA-256 complet, cache par taille et date | middle, real_scan, ten_thousand | Réussi pour le milieu différent, le doublon et le cache. Un fichier altéré sans changer taille ni date exige Analyse complète. |
| Perte de support | Masquage et copie de secours visible | real_scan | Retour testé avec exclusion et retrait d’une copie. Pas de débranchement physique. |
| Recherche et tri | Normalisation locale, listes de titres virtualisées | Vitest sur 10 000 titres et Ctrl+F | Réussi. Recherche en mémoire, sans index SQLite FTS. Pas de limite de 500. |
| Albums et artistes | Artiste d’album puis disque et numéro de piste | Parcours album | Partiel. Pas de validation exhaustive de compilation multidisque. |
| Pochettes | Lofty, images voisines, choix local ou en ligne | Tests des tags et rendu de disques sans image | Partiel. Choix local stocké dans le profil, galerie distante limitée. |
| Lecteur unique | FFmpeg PCM, WinMM, position, pause, volume | device et sept lectures natives | Réussi pour la progression et le rendu des tampons. Aucune mesure acoustique. |
| File et reprise | Occurrences, boucle, mélange et sauvegarde locale | Vitest et fermeture/réouverture | Reprise en pause validée. Cycles longs et réordonnancement pendant lecture à approfondir. |
| Minuterie | Échéance native et fin du titre | Inspection du code | Durées réelles et verrouillage non testés. |
| Égaliseur Android | **Ajout PC** de dix bandes directes et 50 profils maximum | boost_1khz, UI et conversion JSON | Gain isolé et affichage validés. La conversion en trois moyennes perd du détail. |
| Statistiques | Temps des tampons lus, seuil, historique et périodes | Test de seuil et pause native | Partiel. Les dernières secondes avant fermeture brutale peuvent manquer. Changements de période non testés. |
| Favoris, humeurs, playlists | Listes UUID locales | Création par sélection, persistance, JSON | Création et retour validés. Pas de batterie exhaustive de toutes les actions. |
| M3U8 | Lecture UTF-8, aperçu, absents, chemins relatifs à l’export | Vitest avec dialogue isolé | Ordre et absent validés côté interface. Aller-retour avec dialogue Windows non exécuté. |
| Sauvegardes Android | Lecture PulseMusic v1/v2, export v2, fusion | Tests JSON et restauration du profil de test via SQLite | V1 et v2 synthétiques. Pas de fichier personnel ni de vrai aller-retour sur téléphone. Ambiguïtés laissées indisponibles. |
| Corrections d’affichage | Champs locaux et rétablissement | Tests de fusion | Partiel. La provenance de chaque champ n’est pas détaillée. |
| Édition physique | Copie temporaire, validation audio, secours, journal, ReplaceFileW | Tests de six formats et édition WAV dans le programme | UUID et nouvelle empreinte confirmés sur WAV. Injection de panne et disque plein non validés. Édition refusée pour plusieurs emplacements. |
| Conversion et suppression | MP3 V0, M4A, Opus, FLAC et Corbeille Windows | WAV vers FLAC, doublon temporaire à la Corbeille | Partiel. Pas d’essai de toutes les conversions ni de Corbeille indisponible. Retrait collectif des références absent. |
| Métadonnées | MusicBrainz et Cover Art Archive, propositions et remplissage | Vitest avec réponses simulées pour le choix de l’album, la confirmation manuelle et les restrictions réseau | La recherche essaie l’édition, puis le groupe de sorties et une autre édition du même album. Galerie limitée et aucune reprise automatique des traitements interrompus. |
| Wi-Fi uniquement | Blocage en cas de route inconnue | Test avant requête | Incomplet. Pas de validation positive d’un trajet Wi-Fi, ni d’arrêt garanti en cours de transfert. |
| Catalogues | Spotify et Deezer, liens régionaux, intégrés, courts et artistes | Essais publics et tests des parseurs | Deux playlists, un artiste et un album répondent. Pagination > 100, liens courts, contenus privés et toutes les combinaisons à vérifier. |
| Déjà présent | Titre crédité, artiste, durée, index ISRC du moteur | Tests d’identité et d’indisponibilité | Partiel. L’index ISRC n’est pas appliqué à toute la bibliothèque lors de la présélection. |
| Sources audio | Moteur AudioForge, vérification des versions, essais bornés | Tests des scores et des reprises | La sélection peut exclure une source légitime. Pas d’essai complet des huit transferts successifs. |
| Téléchargements | File SQLite, contrôle de destination, validation et publication sans écrasement | Opus CC0 vers MP3 et tests de redémarrage | Transfert réussi. Reprise à l’octet non garantie. Tags, visuel M4A et notifications à compléter. |
| Mise à jour du moteur | Outils verrouillés et contrôle des empreintes | tools:verify et rejet de binaire modifié | Le remplacement interactif avec somme, signature et retour arrière n’est pas livré. |
| **Ajout PC** — playlist de catalogue | Créer ou remplir avec les titres locaux reconnus | Inspection du code | Partiel. Les absences sont comptées et ignorées. Réexécuter l’ajout après transfert. |
| **Ajout PC** — bureau | SMTC, verrou, sortie, menu de notification, mini-lecteur | SMTC initialisé pendant les sept lectures | Pas d’essai de touches matérielles, Bluetooth, veille ou sortie débranchée. Pas de démarrage automatique ni de raccourcis globaux configurables. |
| **Ajout PC** — confort | ReplayGain de piste, niveau instantané et fichiers LRC | Présents dans l’interface et le moteur | Pas de fondu enchaîné, de lecture garantie sans interruption ni d’analyse spectrale. Tests dédiés à poursuivre. |
| **Ajout PC** — distribution | Installation NSIS x64 avec WebView2 | Deux cycles Windows Sandbox réseau désactivé | Installation et réinstallation réussies. Mise à niveau depuis une ancienne version, Windows 10 et poste standard indépendant à vérifier. |

Le stockage de la collection est relationnel. L’organisation est conservée dans des documents JSON en base, avec un document par contexte. La file de lecture est pilotée par le contrôleur TypeScript tandis que le moteur audio, la minuterie et les transferts s’exécutent côté Rust. Les vues masquées ou fortement ralenties peuvent donc retarder le passage automatique à la piste suivante. Le NAS et la synchronisation sont différés.
