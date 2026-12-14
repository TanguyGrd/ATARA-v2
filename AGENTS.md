# Reprendre ATARA V2

Lire [l’état du développement](docs/DEVELOPMENT_STATUS.md), [l’architecture](docs/ARCHITECTURE.md),
le [modèle de menaces](docs/THREAT_MODEL.md) et [SECURITY.md](SECURITY.md).
Vérifier la branche, les changements locaux et les PR en cours. Préserver le travail existant.

- Isoler le Core, le Lab web et les expériences de signature. Conserver l’application mobile dans son dépôt historique.
- Utiliser des données fictives. Ne jamais ajouter de secret, clé privée, seed ou donnée financière réelle aux fichiers ou aux journaux.
- Exprimer les montants en unités atomiques exactes. Vérifier les permissions au moment de la décision. Une approbation ne dispense jamais des contrôles du signataire.
- Reproduire les défauts, ajouter les tests de régression et exécuter les [commandes du composant](docs/DEVELOPMENT_STATUS.md#validation). Signaler les tests bloqués.
- Documenter garanties et limites. Préparer une PR avec preuves, demander une revue de sécurité pour les contrôles financiers. Aucune fusion ni mise en production sans accord explicite.
