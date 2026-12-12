---
name: rust-audio-engine
description: Vérifier ou faire évoluer le moteur PCM Windows d’Impulsion Music, la sortie, le minutage ou les dix bandes.
---
Repérer le contrat entre src/player.ts et src-tauri/src/sound.rs. Le signal est stéréo, signé 16 bits à 48 kHz, soit 192 octets par milliseconde. Compter uniquement les tampons rendus. Vérifier la génération de session avant toute mise à jour asynchrone.
Ne jamais libérer d’en-tête WinMM en vol. Contrôler le gain et l’isolation des canaux avec le test boost_1khz. Sur un PC doté d’une sortie, lancer le test device explicitement avec un signal faible. Distinguer tampon rendu et mesure acoustique.