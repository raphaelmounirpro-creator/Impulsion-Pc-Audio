---
name: tauri-windows
description: Construire, tester et empaqueter Impulsion Music sous Windows avec Tauri 2 et NSIS hors ligne.
---
Utiliser npm.cmd run desktop:build pour inclure le protocole local et les ressources. Garder la capacité main limitée à la fenêtre locale. Ne jamais donner de commande native à une page de catalogue.
Exécuter node scripts/native-smoke.mjs avec le profil jetable du script. Contrôler les licences dans notices, les empreintes des outils et la présence du programme autonome WebView2. Consigner séparément compilation, essai de l’exécutable et installation.