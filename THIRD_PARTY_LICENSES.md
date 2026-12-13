# Provenance et redistribution

Le [profil public](src-tauri/tauri.public.conf.json) inclut le lecteur, le programme d’installation en ligne de WebView2, les licences, les notices et les manifestes. Il exclut les quatre exécutables du tableau ci-dessous. Sur demande de l’utilisateur, le lecteur les télécharge directement chez leurs distributeurs et vérifie les empreintes des archives et des exécutables. L’application et l’installateur ne sont pas signés.

Le code adapté d’AudioForge 0.1.14 est fourni avec [sa licence MIT](LICENSE). Le symbole et des conventions de données proviennent d’Impulsion Music Android 1.3.3, voir [la licence des contributeurs Pulse Music](docs/LICENSE-Android). Aucun APK Android n’est embarqué.

L’inventaire [inventory.json](src-tauri/notices/inventory.json) et les [notices](src-tauri/notices/THIRD_PARTY_NOTICES.txt) couvrent les dépendances compilées. Le générateur utilise les fichiers de verrouillage Cargo et npm. L’interface, les polices et les icônes sont locales. Le [mode WebView2 de Tauri](https://v2.tauri.app/distribute/windows-installer/) est `embedBootstrapper` pour la version GitHub et `offlineInstaller` pour les essais locaux. La signature Authenticode des deux programmes d’installation [Microsoft](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) a été vérifiée.

| Processus séparé Windows x64 | Version prévue | Provenance et licence |
|---|---|---|
| FFmpeg et ffprobe | 9.0.2 | [Gyan Essentials](https://www.gyan.dev/ffmpeg/builds/), configuration réellement lue avec --enable-gpl et --enable-version3. [Conditions de FFmpeg](https://ffmpeg.org/legal.html). |
| yt-dlp | 2026.11.23 | [Version du moteur](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23). L’exécutable PyInstaller relève de la [GPLv3 ou ultérieure](https://github.com/yt-dlp/yt-dlp#licensing). |
| Deno | 2.9.8 | [Version officielle](https://github.com/denoland/deno/releases/tag/v2.9.8), MIT. |

Les quatre SHA-256 attendus sont intégrés dans le programme à partir de [tool-lock.json](src-tauri/binaries/tool-lock.json). Les liens d’archives et empreintes des paquets se trouvent dans [sources.lock.json](src-tauri/binaries/sources.lock.json). Les licences des outils sont dans [binaries/licenses](src-tauri/binaries/licenses). Les références de code exactes disponibles figurent aussi dans [notices.lock.json](src-tauri/binaries/notices.lock.json).

**Paquet hors ligne réservé aux essais locaux.** Les manifestes d’archives binaires ne remplacent pas une livraison des sources correspondantes. Le jeu complet des sources des outils GPL, bibliothèques liées et recettes de compilation exactes de cette distribution n’a pas été rassemblé. La conformité d’une redistribution à des tiers reste à établir. La seule licence MIT du lecteur ne s’étend pas à l’ensemble du paquet. Ne pas publier cette compilation en l’état.
