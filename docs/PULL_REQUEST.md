Ce socle introduit une API locale permettant à un agent de demander un paiement simulé sous une permission déterministe. Une demande sans confirmation humaine est refusée ; après approbation exacte par le propriétaire, elle est réservée durablement puis simulée, et une nouvelle tentative avec le même identifiant, nonce ou intention est bloquée.

Les trois modules séparent l’adaptateur de portefeuille simulé, le moteur d’autorisation et les utilitaires de confidentialité. Le journal SQLite rend atomiques les contrôles de budgets et la réservation. Les permissions expirent et sont révocables ; les plafonds incluent le maximum des frais. L’administration est accessible uniquement par CLI propriétaire, sans endpoint agent.

La documentation comprend un audit V1 en lecture seule au commit `f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699`, les décisions d’architecture, le modèle de menaces, les limites réglementaires et un mandat de revue indépendante pour Claude Code. Aucun code V1 n’a été copié.

Validation locale : `npm run check` réussit avec 51 tests, dont concurrence entre six processus et arrêt brutal après réservation. `npm run demo` confirme `403 → 201 → 409` sur le vrai transport HTTP Unix. `npm audit --json` signale 0 vulnérabilité connue dans les dépendances de développement verrouillées.

Cette PR doit rester en brouillon pour revue. Le stockage n’est pas chiffré, les modules partagent encore un processus et les protections de fichiers ne confinent pas un agent ayant le shell du propriétaire. Aucun portefeuille, clé de portefeuille, fonds réel, appel IA, déploiement, mainnet ou modification de production n’est inclus. Le raccordement Monero stagenet demeure désactivé avant la revue de sécurité.
