# Sécurité du prototype

Utiliser exclusivement des données fictives. Cette version n’est pas un portefeuille et n’a pas reçu d’audit de sécurité indépendant.

Les vérifications automatisées démontrent des propriétés limitées de l’implémentation simulée. Elles ne démontrent ni sécurité globale, ni confidentialité face à un système compromis, ni exécution exactement une fois sur une chaîne.

Ne jamais donner au modèle de clé de portefeuille, seed, accès shell du propriétaire, accès au fichier SQLite ou aux commandes d’administration. Le jeton de démonstration ne donne que la capacité de demander des paiements simulés dans les limites d’une permission.

Un résultat `unknown` ou `reserved` après un arrêt interdit tout nouvel essai de cette intention. Le budget reste réservé ; aucune procédure de récupération automatique n’est livrée. Ne pas effacer le journal, restaurer une sauvegarde ancienne ou recréer l’état pour débloquer un paiement : cela détruit les preuves anti-rejeu.

Pour la revue, transmettre les constats dans un canal privé convenu avec le propriétaire du dépôt. Ne pas publier de secret ni de détail exploitable dans une issue publique. Aucun canal de signalement officiel V2 n’a encore été désigné.

Voir [le modèle de menaces](docs/THREAT_MODEL.md) et [la passation](docs/CLAUDE_HANDOFF.md) avant toute intégration stagenet.

## Après le contre-audit CA-01/CA-02

Le gateway ne peut exécuter ni approuver de paiement faute de témoin indépendant non restaurable
qualifié (`ROLLBACK_PROTECTION_UNAVAILABLE`). Le protocole testé utilise un modèle explicitement
limité aux simulations, absent des images gateway/agent. Restaurer aussi ce modèle logiciel trompe
le modèle : ce contrôle négatif est exécuté et publié. Voir `docs/CA02_ROLLBACK_DESIGN.md`.
Les plafonds partagés sont implémentés ; SQLite reste non chiffré. Aucune connexion Monero.
