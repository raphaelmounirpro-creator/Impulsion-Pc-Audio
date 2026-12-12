# Prompt de développement | Impulsion Music pour PC

Tu es responsable du développement d’**Impulsion Music pour Windows**, un lecteur, gestionnaire et outil d’import musical en français. Développe une application de bureau complète, installable et testée. Livre les sources, un exécutable et un installateur. La mission couvre la réalisation, les tests et la documentation. Une maquette seule ne suffit pas.

## 1. Référence et périmètre

Reproduis les fonctions d’Impulsion Music Android 1.3.3, qui réunit le lecteur Pulse Music et les fonctions d’AudioForge intégrées à Impulsion. Adapte les interactions à une fenêtre Windows redimensionnable, au clavier et à la souris. Garde la même identité, les mêmes termes et les mêmes règles de protection des données.

- Si disponible, consulte le dépôt [Impulsion Music 1.3.3](https://github.com/raphaelmounirpro-creator/Impulsion-music/tree/v1.3.3). Le présent prompt reste utilisable seul. Si tu as le dépôt, lis aussi `AGENTS.md`, `PULSE_MUSIC.md`, `README.md`, `CHANGELOG.md`, `DESIGN.md`, les tests et le code sous `app/src/main/java/be/raph/pulse`. Les fonctions réellement présentes dans cette version priment sur les anciens plans de Pulse Music.
- Travaille dans un projet PC distinct. Inspecte d’abord le dossier et les modifications existantes. Préserve l’application Android, ses données, les fichiers de l’utilisateur et les autres projets. Si un projet PC existe, réutilise les parties compatibles.
- Vise Windows 10 et 11 x64 par défaut. Vérifie les versions minimums de tes dépendances avant de promettre la compatibilité. Signale les versions de Windows réellement testées.
- La priorité est la parité fonctionnelle. Les ajouts propres au PC sont identifiés ci-dessous. Le NAS et la synchronisation entre appareils restent des évolutions futures.

## 2. Règles permanentes

1. **100 % gratuit.** Aucun abonnement, achat, publicité, compte obligatoire, API payante, quota payant, télémétrie, service cloud imposé ou envoi automatique de diagnostics. Aucun média de démonstration ni artiste fictif dans le produit.
2. **Lecture locale hors ligne dès le premier lancement**, y compris après installation sans Internet. Le scan, les pochettes locales, les playlists, la recherche, les statistiques, les sauvegardes, l’édition et la conversion fonctionnent sans réseau.
3. Les seuls usages réseau prévus sont les métadonnées et pochettes facultatives, l’analyse des liens publics, les téléchargements autorisés et la mise à jour manuelle du moteur d’import. Chaque utilisation dépend d’une action ou d’un réglage explicite. Aucun accès silencieux au presse-papiers, aux comptes ou aux cookies du navigateur.
4. N’importe que les contenus que l’utilisateur a le droit d’enregistrer, dans le respect des conditions des sources. Aucun contournement de DRM, de contrôle d’accès ou d’authentification. Un refus doit produire une explication compréhensible en français.
5. Conserve les fichiers et les données de l’utilisateur par défaut. Toute opération destructive exige une action distincte, une explication et une confirmation. Les tests de suppression, d’écriture ou de panne utilisent exclusivement des copies temporaires.
6. Vérifie les licences, la provenance, la maintenance et les conditions de redistribution de chaque dépendance avant intégration. Le projet Android documente le code Pulse Music sous MIT et son APK combiné sous GPL-3.0. Vérifie séparément les obligations du paquet Windows et de la configuration FFmpeg retenue. Fournis les notices, licences et sources correspondantes requises.

## 3. Architecture Windows

Si le dossier est vide, envisage Tauri 2, Rust, React, TypeScript strict et SQLite avec recherche plein texte. Choisis un moteur audio local éprouvé, compatible avec les sorties Windows et permettant le traitement PCM. Prévois FFmpeg et ffprobe pour les opérations sur les fichiers, ainsi que yt-dlp pour les sources compatibles. Avant de figer ces choix, fais fonctionner une lecture réelle avec recherche de position, égalisation et commandes multimédias. Si une autre pile gratuite convient mieux au projet existant, explique brièvement le choix et garde les mêmes exigences.

- Sépare interface, état des écrans, services métier, dépôts de données, moteur audio, analyse des fichiers, import réseau et stockage. Utilise des opérations asynchrones annulables, une concurrence limitée et des transactions. Évite de multiplier les abstractions.
- Une seule instance du lecteur, indépendante des écrans, pilote l’audio et la file. L’interface et les commandes Windows partagent cet état. La progression ne doit pas provoquer le recalcul de toute la bibliothèque.
- Crée une base locale versionnée avec migrations explicites et non destructives. Sépare pistes, emplacements physiques, albums et artistes, favoris, playlists ordonnées, humeurs, événements d’écoute, file et reprise, corrections, suggestions, pochettes, index ISRC, tâches d’import et préférences.
- Utilise un contrat `MusicSource` pour identifier la source, détecter les changements, parcourir les titres et résoudre une ressource lisible. Implémente `LocalMusicSource`. Ne lie jamais les favoris ou playlists à une lettre de lecteur.
- Stocke base, paramètres, cache de pochettes et journaux dans les dossiers utilisateur appropriés. Les fichiers musicaux doivent rester lisibles indépendamment de l’application. Charge les moteurs coûteux à la première action utile. Afficher une version ne doit lancer ni Python, ni FFmpeg, ni yt-dlp.
- Garde les accès disque et l’exécution des outils dans le processus natif. Limite les permissions. Passe les arguments séparément aux exécutables de confiance, sans commande shell construite depuis des liens, chemins ou tags. Isole tout contenu web externe des fonctions natives. Ne charge aucun élément d’interface depuis un CDN.

## 4. Expérience et identité visuelle

Reprends la palette d’Impulsion. Utilise le bleu nuit `#111A32`, les surfaces violettes `#241E3B` et `#42355E`, le lavande `#B69BFF`, le violet `#8B5CF6`, le rose `#EC4899`, le texte principal `#F8FAFC` et secondaire `#E0D8EC`. Garde le symbole d’impulsion sonore, les lueurs diffuses discrètes, les vinyles à sillons et les vraies pochettes. En l’absence d’image, affiche un disque neutre.

**Organisation proposée sur PC**

- À gauche, une barre rétractable avec Accueil, Musique, Recherche, Playlists, Importer, Vos écoutes et Paramètres. Dans Paramètres, donne accès à l’égaliseur, aux métadonnées, aux dossiers, aux sauvegardes et au diagnostic.
- Au centre, la collection et les listes. À droite, un panneau de file d’attente repliable. En bas, une barre de lecture persistante avec pochette, titre, artiste, favori, précédent, lecture/pause, suivant, position, durée, volume et accès au lecteur complet.
- Dans « En écoute », place le grand vinyle à gauche et les informations, commandes et file à droite. En petite fenêtre, replie les panneaux secondaires sans cacher les actions. Préserve la sélection, la position de défilement et l’écran précédent quand l’utilisateur revient en arrière.
- Prévois clic droit, menus à trois points, double-clic pour lire, sélection multiple et glisser-déposer avec équivalent clavier. Propose Espace pour lecture/pause, Ctrl+F pour chercher, Ctrl+O pour ouvrir, Ctrl+V dans le champ d’import et Échap pour fermer un panneau. Ne détourne pas les touches de saisie.
- Vérifie le contraste, le focus visible, les libellés accessibles, le lecteur d’écran, la réduction des animations et le zoom Windows de 100 à 200 %. Tous les messages sont en français, y compris les erreurs des outils externes. Prévois les états vide, en cours, annulé, partiel, hors ligne et erreur avec action utile.

## 5. Accueil, bibliothèque et recherche

### Accueil

Affiche « Votre musique. Votre univers. », le nombre de titres disponibles, les dossiers à ajouter au premier lancement, l’actualisation, la reprise du titre courant ou la lecture aléatoire de toute la bibliothèque. Donne accès aux écoutes et à la bibliothèque. Présente une collection de vinyles cliquables ouvrant leurs albums, les mix par humeur, les dernières écoutes ou, à défaut, les ajouts récents.

### Indexation locale

- Laisse choisir plusieurs dossiers et sous-dossiers, y compris sur disque externe. Propose le dossier Musique de Windows et accepte le dépôt de fichiers ou dossiers. Permets d’exclure puis de réintégrer un dossier et ses descendants sans effacer de fichier ni perdre de références.
- Surveille les modifications de manière regroupée. Fournis « Actualiser » et « Analyse complète ». Analyse en arrière-plan avec progression, annulation et bilan des titres lus, empreintes réutilisées, doublons, fichiers ignorés et raisons. Une analyse interrompue ne doit pas marquer tout le disque comme absent.
- Vérifie les flux audio réellement décodables. Couvre au minimum MP3, FLAC, M4A/AAC, Opus, Ogg Vorbis et WAV. Lis titre, artiste, album, artiste d’album, genre, année, disque, piste, durée, date d’ajout et pochette. Priorité à l’image intégrée puis à une image voisine telle que cover.jpg, folder.jpg ou front.jpg. Respecte les choix manuels.
- Gère les tags absents ou mal encodés, les accents et les caractères non latins. Distingue les champs inconnus des valeurs certaines. Un nom de chaîne ou un nom de fichier ne prouve pas l’identité de l’artiste.
- Propose Titres, Albums, Artistes, Favoris et Indisponibles. Trie titres et favoris par titre, artiste, album, ajout récent ou durée. Mémorise le tri. Regroupe les compilations par artiste d’album et lis les albums par disque puis piste. « Tout lire » suit l’ordre affiché. « Aléatoire » agit sur la sélection courante.
- Recherche instantanée locale par titre, artiste et album, insensible à la casse, aux accents et aux ligatures. Combine plusieurs préfixes, accepte la ponctuation littérale et traite « ecole » comme « École » et « coeur » comme « Cœur ». Signale la limite de 500 résultats ou propose une pagination. Virtualise les longues listes.

### Identité et doublons

Attribue à chaque morceau un UUID stable distinct du chemin, de l’identifiant externe et de la ressource de lecture. Réutilise les empreintes des fichiers inchangés. Pour les fichiers nouveaux ou suspects, utilise la taille et le premier et dernier Mio comme présélection. Vérifie le SHA-256 complet avant toute fusion de copies. Deux fichiers identiques aux extrémités peuvent différer au milieu.

- Une copie strictement identique apparaît une seule fois. Préfère une copie disponible et visible, puis la plus ancienne avec un départage stable. Regroupe favoris, humeurs, écoutes et entrées sans doublon. Conserve tous les fichiers physiques. Si la copie principale disparaît ou est masquée, utilise une copie visible.
- Ne fusionne jamais sur le titre, la durée, l’ISRC ou le couple titre/artiste seuls. Un MP3 et un FLAC, un live et une version studio restent distincts. Distingue la fusion physique du simple avertissement « déjà présent » à l’import.
- Conserve les références après déplacement, renommage, exclusion ou débranchement. Affiche les absences dans Indisponibles. Pour « Relier à un fichier présent », propose les candidats de titre et artiste connus concordants et de durée à ±2 secondes, puis demande confirmation. Autorise le retrait individuel ou collectif des références indisponibles avec aperçu des conséquences.

## 6. Lecture, son et statistiques

- Lecture, pause, précédent, suivant, position interactive et temps écoulé/restant. Précédent redémarre le morceau après quelques secondes, sinon revient au précédent. Le vinyle tourne uniquement en lecture et respecte les animations réduites. Dessine le bras de lecture, la progression circulaire cliquable et déplaçable et une barre linéaire accessible.
- Ajoute à la file, joue directement une entrée, remonte, descends, déplace et retire une entrée. Indique la piste active. Préserve l’ordre des occurrences répétées. L’aléatoire reste indépendant de la répétition désactivée, d’un titre ou de toute la file. En boucle aléatoire, conserve l’ordre mélangé du cycle.
- « Retrouver la file au démarrage » restaure file, titre, position, aléatoire et répétition **en pause**. Ne déclenche jamais le son à l’ouverture. Gère un fichier absent ou corrompu avec « Réessayer » et « Passer le titre ».
- Minuterie de sommeil de 15, 30, 45 ou 60 minutes ou jusqu’à la fin du titre. Affiche le temps restant, permets l’annulation et applique la pause même fenêtre réduite ou session verrouillée.
- Égaliseur logiciel PCM activable, basses, médiums et aigus de −12 à +12 dB. Réglage neutre, état et gains réellement appliqués, avertissement de saturation, mémorisation automatique, création, application et suppression de 50 profils nommés au maximum. Déplacer un curseur ou appliquer un profil active l’effet sans recréer la sortie audio.
- Sur PC, ajoute volume, sourdine, touches multimédias, affichage de la piste dans les contrôles Windows, réduction dans la zone de notification et commande Quitter explicite. Gère casque, Bluetooth, changement de sortie, déconnexion, veille et réveil. Ignore proprement les commandes système invalides ou incomplètes.
- Persiste les événements et la durée réellement écoutée. Exclus les pauses et sauts de position. Compte une écoute au premier seuil atteint entre 30 secondes et la moitié du morceau, ou à 30 secondes si la durée est inconnue. Évite le double comptage après reprise. Affiche historique, temps total, nombre d’écoutes, titres et artistes les plus écoutés sur 7 jours, le mois en cours, l’année en cours et tout l’historique.

## 7. Favoris, playlists et humeurs

- Le cœur ajoute ou retire un favori depuis les listes et le lecteur. Propose un menu par morceau donnant accès aux actions applicables, y compris ajouter à la file ou à une playlist, classer par humeur, modifier l’affichage, changer la pochette, modifier le fichier, convertir, supprimer ou relier un titre absent.
- Crée, nomme, renomme et supprime des playlists avec confirmation. Ajoute, retire et réordonne les morceaux, avec une seule entrée par morceau identifié dans une playlist. Permets la lecture complète ou aléatoire. Retirer un titre de la liste ou supprimer une playlist ne doit jamais effacer la musique.
- Gère les mix manuels **Calme, Énergie, Concentration et Entraînement**. Permets de classer et déclasser les titres dans plusieurs humeurs et de lancer le mix depuis l’accueil. Aucun service d’IA nécessaire.
- Dans Playlists, importe et exporte du M3U8 local UTF-8. Référence Android de 2 Mio et 5 000 entrées. Accepte les chemins Windows relatifs et absolus. Présente un aperçu des fichiers retrouvés, ambigus et manquants. Laisse choisir les correspondances incertaines. Conserve les références indisponibles et l’ordre. À l’export, propose les chemins relatifs quand c’est possible et avertis si des chemins privés sont inclus.
- **Ajout PC souhaité**. Après l’analyse d’une playlist en ligne, propose « Créer une playlist locale » ou « Ajouter à une playlist ». Réutilise les titres locaux vérifiés, garde l’ordre et signale les absences. N’associe les nouveaux fichiers qu’après succès. Ne lance aucune récupération audio en cliquant sur « Créer ». Sur Android 1.3.3, la création et les ajouts se font manuellement. Il n’existe aucune synchronisation automatique avec Spotify ou Deezer.

## 8. Informations musicales et pochettes

Distingue clairement deux actions dans le menu. « Modifier les informations affichées » ne change que la base locale. « Modifier le fichier audio » écrit physiquement sur le disque et suit les protections de la section 9.

- Saisie locale du titre, artiste, album, artiste de l’album, genre et année. Préserve les corrections aux actualisations. Permets « Rétablir les informations du fichier ». Pour la pochette, propose une image locale ou une galerie de résultats en ligne avec aperçu. Garde la provenance de chaque valeur.
- Dans Paramètres, propose « Recherche automatique » après actualisation, « Pochettes automatiques », « Wi-Fi uniquement », « Compléter les infos manquantes », « Analyser toute la bibliothèque » et « Arrêter ». Affiche la progression, les résultats identifiés, sans résultat et à confirmer. Montre les valeurs actuelles et proposées côte à côte avec Accepter ou Refuser.
- MusicBrainz et Cover Art Archive restent facultatifs. Pour les recherches musicales, limite les données envoyées au titre, à l’artiste et à l’album. Utilise les identifiants publics des sorties pour demander leurs images. N’envoie jamais le fichier, son empreinte, son chemin ou l’historique. Respecte les limites des services, temporise et réessaie les erreurs transitoires. Essaie la pochette de la sortie puis celle du groupe de sorties.
- Pour compléter automatiquement, exige un score d’au moins 90, un titre et un artiste connus concordants et une durée à ±3 secondes. Remplis uniquement les champs manquants. Si le résultat est incertain mais atteint 60, soumets-le à validation. Sinon indique l’absence de résultat. Préserve toujours les choix manuels.
- Garde un cache borné de pochettes, affiche sa taille et propose son vidage après explication et confirmation. Distingue clairement les images choisies par l’utilisateur des fichiers temporaires. Évite de perdre une image manuelle lors du nettoyage PC.
- **Réseau**. Pour les métadonnées et pochettes, y compris les recherches manuelles, vérifie le réseau autorisé avant la requête et pendant le transfert. Si « Wi-Fi uniquement » est activé, bloque Ethernet, les données mobiles et tout trajet non vérifiable. La seule présence d’une carte Wi-Fi ne suffit pas. Interromps au changement de route, affiche l’attente et ne reprends que si la tâche reste autorisée. Désactiver l’automatisme annule les tâches automatiques. Sur PC, propose aussi d’appliquer cette restriction à tous les imports et mises à jour, avec une portée clairement affichée.

## 9. Outils de fichiers et restauration après panne

1. **Modifier sur disque.** Autorise MP3, FLAC, M4A, Opus, Ogg et WAV jusqu’à 256 Mio pour la parité initiale. Propose titre, artiste et album, ainsi que pochette JPEG ou PNG pour MP3, M4A et FLAC. Préserve les autres tags compatibles et recopie le son sans réencodage. Bloque l’édition de la piste active, les fichiers verrouillés ou en lecture seule et les formats non pris en charge.
2. **Protéger l’original.** Affiche le fichier et les changements, demande confirmation et contrôle l’espace libre. Verrouille les opérations concurrentes et vérifie que le fichier n’a pas changé depuis l’aperçu. Prépare une copie de secours vérifiée et une sortie temporaire sur le même volume. Sonde le résultat, contrôle la présence et l’intégrité du flux audio, les tags, la pochette et la durée à ±2 secondes. Vérifie les octets écrits par rapport à la sortie préparée. Remplace atomiquement lorsque le système le permet. Si le remplacement sûr est impossible, conserve l’original.
3. **Réconcilier.** Journalise les étapes pour restaurer ou terminer après panne. Garde la copie de secours jusqu’à la validation du fichier final et de la transaction de bibliothèque. Adopte la nouvelle empreinte sous le même UUID. Conserve favoris, playlists, humeurs et écoutes. Retire uniquement les corrections devenues redondantes. En cas d’incertitude, garde les deux fichiers et explique la récupération.
4. **Convertir dans un autre format.** Crée une nouvelle copie avec ses tags en MP3 V0, M4A AAC 256 kbit/s, Opus 160 kbit/s ou FLAC. Montre la destination et évite tout écrasement. Une conversion vers FLAC ne restaure aucune information déjà perdue.
5. **Supprimer du PC.** Distingue masquer un dossier, retirer une référence et effacer le fichier physique. Sur Windows, utilise par défaut la Corbeille après confirmation du chemin. Si elle est indisponible, annule ou demande un accord distinct pour une suppression définitive. Ne supprime jamais les autres copies. Mets à jour la file et conserve les données du morceau devenu indisponible.

## 10. Importer des liens et retrouver les bons morceaux

### Parcours

1. Dans **Importer**, propose Coller, Effacer, Analyser, Arrêter et « Importer une liste TXT ou M3U ». Accepte un lien HTTPS seul, inclus dans un texte partagé ou déposé depuis le navigateur. Remplir le champ ne déclenche aucune requête. Seul « Analyser » lance la recherche. Cette étape ne télécharge aucun fichier audio.
2. Reconnais d’abord les liens Spotify et Deezer, y compris chemins régionaux, intégrés et liens courts. Vérifie les redirections et refuse les destinations inadaptées. Un lien de catalogue non pris en charge reçoit une explication en français au lieu d’être transmis comme source audio à yt-dlp.
3. Pour YouTube, YouTube Music, SoundCloud, Bandcamp et les autres sites compatibles et autorisés, affiche les éléments disponibles, avec une limite de 2 000 entrées par playlist ou chaîne. Pour les listes TXT, M3U et M3U8 de liens, conserve jusqu’à 2 000 liens HTTPS distincts dans l’ordre et réunis les résultats. Ignore commentaires, fichiers locaux et manifestes HLS. Signale les échecs partiels.
4. Affiche nom, source, nombre de titres, artiste, album, durée si connue, statut de présence et cases à cocher. Permets Tout cocher, Tout décocher et la sélection individuelle. Préserve la sélection et le format en naviguant. Sur PC, restaure le brouillon local après redémarrage sans relancer de requêtes.
5. Intègre une aide simple pour Spotify et Deezer. Ouvrir une playlist publique dans l’application ou le navigateur, utiliser le menu de la playlist ou son icône de partage, choisir « Copier le lien », puis « Importer → Coller → Analyser ». Aucun besoin de désinstaller une application. Explique la différence entre le lien d’un morceau, d’un artiste et d’une playlist. En cas de lien court en échec, suggère l’adresse complète de la page publique.

### Catalogues publics Spotify et Deezer

- Gère titre, album, playlist et artiste sans connexion à un compte. Utilise uniquement les informations accessibles publiquement pour identifier les morceaux. **Aucun fichier audio protégé n’est extrait de Spotify ou de Deezer.** Ne promets pas qu’un lien privé, incomplet ou indisponible fonctionnera.
- Pour un artiste, affiche les titres populaires disponibles, jusqu’aux dix premiers proposés par Deezer, en précisant que la sélection peut être incomplète. Pour une sortie précise, suggère le lien de l’album ou du titre.
- Conserve l’ordre des listes. Pour Spotify, si la première page contient 100 titres, tente de lire la suite publique jusqu’à 5 000. En cas d’échec, garde les éléments obtenus et signale que la liste est partielle. Pour Deezer, traite jusqu’à 2 000 entrées et regroupe les répétitions d’un même identifiant. Borne les réponses, les redirections et les délais. Si une vue web isolée est nécessaire, efface sa session temporaire après usage.
- **Déjà présent**. Décoche par défaut uniquement si le titre normalisé, l’artiste principal connu, la version et la durée à ±2 secondes concordent, ou si un ISRC connu renvoie de façon univoque à un fichier toujours présent de durée compatible à ±2 secondes. Un ancien nom de fichier ou un ISRC sans fichier vérifié ne suffit pas. Explique la raison et laisse modifier la sélection. Conserve l’ISRC fourni, notamment par Deezer, dans les tags et l’index local. Ne présume pas qu’un lien Spotify en fournit un.
- **Recherche de la source audio autorisée**. Pour chaque titre de catalogue demandé, évalue le titre, le crédit de l’artiste, la version et la durée. Tolérance de ±2 secondes avec ISRC et ±5 sans ISRC. Ignore les mentions de présentation comme « official audio », mais conserve les distinctions live, remix, reprise, acoustique, instrumental, karaoké et versions accélérées. Favorise les sources officielles à pertinence comparable. Une durée inconnue ou un artiste incertain bloque l’association automatique.
- Si une source compatible échoue, essaie automatiquement les suivantes, au maximum huit par titre, en conservant le format et les métadonnées choisis. Arrête immédiatement sur annulation. Si aucune source fiable n’aboutit, explique l’échec sans substituer un autre morceau.

## 11. Téléchargements et mises à jour

- Propose MP3, M4A (AAC), Opus et FLAC, avec la meilleure source disponible compatible. Montre avant l’ajout à la file le nombre sélectionné, le format et le dossier de destination modifiable, par défaut le sous-dossier Impulsion du dossier Musique Windows. À partir de 20 titres, affiche l’estimation de taille et l’espace libre avec avertissement et confirmation. Contrôle aussi l’espace pour chaque fichier temporaire.
- Écris les tags fiables, l’ISRC disponible et une pochette carrée pour les imports MP3 et M4A. Utilise des noms « Artiste - Titre » sûrs pour Windows, y compris noms réservés, chemins longs et collisions. N’écrase jamais un morceau déjà présent.
- Affiche l’avancement global et par titre, la source, l’attente, la recherche, le transfert, le traitement, le succès, l’échec, l’interruption ou l’annulation. Prévois Annuler, Réessayer, Tout reprendre, Tout annuler, Effacer terminés, notifications et ouverture du dossier. Les tâches continuent fenêtre réduite.
- Persiste la file et l’index ISRC de façon atomique. Après coupure ou fermeture brutale, retrouve les tâches interrompues et propose la relance manuelle. Reprends au dernier octet uniquement si la source et le fichier partiel le permettent. Sinon explique le redémarrage du transfert. Une tentative ancienne ne doit jamais écraser le résultat d’une nouvelle.
- Valide le fichier temporaire avant publication, indexe-le dans la bibliothèque et conserve une trace de l’opération. Si seul l’index échoue après création du fichier, répare l’index sans télécharger une deuxième copie. Nettoie uniquement les temporaires appartenant à la tâche.
- Embarque des versions Windows maintenues et vérifiées des outils nécessaires. Consigne versions, architecture, provenance, empreintes et licences. Pour « Mettre à jour » de yt-dlp, vérifie au minimum le SHA-256 publié, et la signature officielle si disponible. Refuse toute divergence, teste le moteur de remplacement et garde une version de secours. Mets FFmpeg à jour via une distribution contrôlée et reteste chaque codec. Aucun téléchargement automatique au démarrage.

## 12. Sauvegardes, transfert depuis Android et diagnostic

Propose « Tout sauvegarder », « Exporter les playlists » et « Importer une sauvegarde ». L’utilisateur choisit le fichier JSON. Explique les données incluses, la portée de la fusion et la confidentialité de l’historique.

**Compatibilité Android à reproduire**

- Lis les sauvegardes `PulseMusic` v1 et v2. Exporte en v2 UTF-8. Respecte `format`, `version`, `playlistsOnly` et les collections ci-dessous. La référence de validation est `data/backup/BackupManager.kt`. Ne change pas silencieusement le format existant pour stocker des options Windows.
- `tracks` contient `id, source, external, title, artist, album, duration, fingerprint` et éventuellement `sha256, playlistPath`. La durée est en millisecondes. `playlists` contient `id, name`. `entries` contient `playlist, track, position`. `favorites` liste les identifiants de morceaux. `events` contient `id, track, at, ms, counted`. `moods` contient `track, mood`.
- En v2, `corrections` conserve `track, title, artist, album, albumArtist, genre, year`. Gère `restoreQueue`, `sort` parmi Title, Artist, Album, Recent et Duration, ainsi que `equalizer`, une **chaîne JSON** contenant enabled, bass, mid, treble et profiles. Chaque profil contient id, name, bass, mid, treble. En mode playlists seules, limite les morceaux à ceux référencés et n’importe pas de préférences étrangères à ces listes.
- Le JSON portable exclut les fichiers audio, images, contenu de la file, dossiers exclus et réglages réseau. La préférence de restauration de la file est distincte de son contenu. Conserve les références absentes. Une sauvegarde de playlists seule ne doit pas réinitialiser les paramètres.
- Pour reconnaître les empreintes Android `q1:`, calcule le SHA-256 de la taille en octets codée sur 8 octets en ordre grand-boutiste, suivie du contenu entier jusqu’à 2 Mio inclus, sinon du premier et du dernier Mio. Préfixe l’hexadécimal par `q1:`. Reconnais également les anciens SHA-256 complets. Si seule une empreinte partielle est disponible et que le rapprochement est ambigu, demande validation.
- Documente le passage du téléphone au PC. Exporter le JSON, copier séparément la musique, indexer le dossier Windows, importer avec aperçu, puis relier les absences. Teste aussi l’ordre inverse, restauration avant scan. Une URI Android ne devient jamais un chemin Windows par simple substitution.
- Valide en mémoire avant d’ouvrir la destination en écriture. Pour la compatibilité Android, limite le document à 32 Mio, 100 000 titres, 10 000 playlists, 300 000 entrées et 200 000 événements. Vérifie types, bornes, identifiants, références et positions. Écris dans un temporaire, relis, vérifie et remplace uniquement après succès. Préserve l’ancienne sauvegarde en cas d’erreur.
- Montre un aperçu de fusion, demande confirmation et applique l’import de manière transactionnelle. Un second import du même fichier ne doit ni dupliquer les entrées et écoutes, ni effacer les données existantes. En cas de conflit, conserve les données locales et propose un choix explicite.
- Journal technique local borné, exportable et effaçable à la demande. Garde heure, composant et type d’erreur. Exclus titres, fichiers, chemins, adresses complètes, cookies, secrets et traces brutes des outils externes. Dans « À propos », affiche version, licences, source et limites connues.

## 13. Ordre de réalisation

Commence par un inventaire du dossier et une matrice de parité. Pour chaque ligne, indique la fonction Android, l’équivalent Windows, le test, son résultat et la limite éventuelle. Distingue les ajouts PC. Présente un plan court puis commence le développement. Ne t’arrête pas à la remise du plan.

| Étape | Résultat à démontrer avant de poursuivre |
| --- | --- |
| 1. Fondations | Fenêtre française, stockage local, migrations, thème, première lecture d’un vrai fichier avec égalisation et commandes Windows. |
| 2. Bibliothèque | Dossiers, scans, pochettes, recherche, identités, doublons, exclusions, disque débranché et retour des morceaux. |
| 3. Lecture | Accueil, mini-lecteur, vinyle, file, aléatoire, répétition, reprise, minuterie, profils et changement de sortie. |
| 4. Organisation | Favoris, playlists, humeurs, M3U8, historique et statistiques persistants. |
| 5. Données | Import/export JSON Android, édition locale, fichier physique, récupération après panne, conversion et suppression contrôlée. |
| 6. Réseau facultatif | Métadonnées, suggestions, pochettes et vérification du réglage Wi-Fi. |
| 7. Import | Liens, catalogues, sélection, création locale, correspondances, téléchargements, interruptions et mises à jour vérifiées. |
| 8. Livraison | Accessibilité, tests de régression, performances, installateur hors ligne, documentation et vérification sur un autre environnement Windows. |

Compile et teste à chaque étape. Corrige les régressions avant de passer à la suite. Poursuis les travaux indépendants si un service tiers est indisponible. Ne présente pas une fonction simulée ou un test non exécuté comme validé.

## 14. Tests d’acceptation indispensables

Utilise des fichiers de test générés ou autorisés dans un dossier isolé. Ajoute des tests unitaires, d’intégration et des parcours de bout en bout. Sépare les tests déterministes des essais avec de vrais services en ligne.

- [ ] Installer sur un compte Windows standard sans outils de développement. Couper Internet, ouvrir l’application, indexer et lire chacun des formats, créer une playlist, redémarrer et vérifier l’absence de requêtes réseau non demandées.
- [ ] Tester 10 000 titres, les dossiers imbriqués, les accents et ligatures, les chemins longs, un fichier corrompu et une compilation multidisque. Mesurer premier scan, second scan, mémoire et temps de recherche sans bloquer la lecture.
- [ ] Comparer deux fichiers identiques, deux fichiers au milieu différent mais aux extrémités identiques, deux homonymes, un live et un studio. Exclure le dossier principal puis débrancher et rebrancher son disque. Vérifier chaque favori et chaque entrée de playlist.
- [ ] Déplacer la tête de lecture sur le vinyle, réordonner la file en cours de lecture, combiner aléatoire et boucles, changer de profil et de sortie, réduire, verrouiller, envoyer des commandes multimédias incomplètes puis rouvrir en pause. Vérifier le son réellement produit et la minuterie.
- [ ] Mesurer les écoutes sur un morceau court, un morceau long, une pause et un saut de position. Contrôler les classements et les changements de période.
- [ ] Faire un aller-retour M3U8 avec fichier absent et un double import JSON v1/v2. Tester une sauvegarde tronquée, des références invalides, un disque plein et un arrêt au milieu de l’écriture. Vérifier que l’état précédent reste utilisable.
- [ ] Modifier des copies audio, comparer le flux audio avant/après, interrompre avant et après le remplacement puis rouvrir. Contrôler la restauration, les tags, les pochettes, la durée et les liens en base. Tester conversion et Corbeille sans toucher à la bibliothèque personnelle.
- [ ] Activer Wi-Fi uniquement, passer au réseau Ethernet pendant une requête, puis simuler une connexion inconnue. Vérifier l’absence de transfert hors du réseau autorisé, y compris les pochettes manuelles, redirections et nouvelles tentatives.
- [ ] Analyser des liens publics Spotify et Deezer pour titre, album, artiste et playlist. Vérifier les liens courts, la pagination au-delà de 100 titres, les listes privées, les réponses partielles et l’absence de transfert audio avant confirmation. Tester séparément l’import TXT et M3U de liens.
- [ ] Tester une durée inconnue, un mauvais artiste, une reprise, une version remixée, un ISRC obsolète et une source refusée. Vérifier le passage à la source compatible suivante, la limite de huit essais, l’annulation et le maintien du format demandé.
- [ ] Transférer un contenu autorisé, interrompre le processus, reprendre, puis simuler l’échec de l’index après publication. Vérifier un seul fichier final et la persistance de la sélection. Rejeter une mise à jour dont la somme est incorrecte.
- [ ] Examiner les écrans en petite et grande fenêtre, à 100 %, 150 % et 200 %, au clavier seul et avec animations réduites. Tester mise à niveau, désinstallation et réinstallation sans destruction des fichiers personnels.

## 15. Livrables et limites

- Projet PC complet, sources organisées, versions des dépendances verrouillées, migrations, jeux de test isolés et scripts reproductibles de construction et de validation.
- Exécutable Windows x64, installateur hors ligne et sommes SHA-256. Inclure les prérequis redistribuables autorisés. Indiquer clairement si la distribution est signée ou non. Ne demande jamais de désactiver les protections Windows.
- README en français avec installation, désinstallation, commandes exactes, raccourcis, stockage, confidentialité, transfert Android, import Spotify et Deezer, dépannage, licences et limites. Ajouter des captures de la vraie version PC.
- Matrice de parité et rapport de tests avec environnement, résultats, points non vérifiés, anomalies et chemins des livrables. Distingue compilation réussie, installation vérifiée et utilisation réelle.
- Prépare l’extension future NAS/OpenSubsonic via le contrat de source, la disponibilité, une ressource de lecture indépendante du stockage et un éventuel cache hors ligne. Ne crée ni serveur, ni fausse bibliothèque distante, ni écran inactif. Aucune connexion au téléphone n’est requise pour lire la musique sur PC.
- Travaille localement. Aucun envoi GitHub, publication, achat, intervention sur le téléphone ou installation sur un autre ordinateur sans demande du propriétaire.

Termine par une démonstration reproductible du parcours principal. Ouvre un dossier réel de test, lance un album, crée une playlist, ferme puis rouvre l’application en pause, restaure une sauvegarde, analyse une playlist publique et vérifie l’import d’un fichier autorisé. Indique précisément tout ce qui reste à faire.
