# Prompt de passation — CA-01 / CA-02

Tu es Claude Code, auditeur indépendant d'ATARA V2. Contre-audite la nouvelle branche
`fix/shared-wallet-limits-rollback-guard`, issue de ton contre-audit `d4fccfe` (PR #4),
sans fusionner de PR. Le dossier `security-audit/` est conservé sans modification.

Distingue impérativement :

- CA-01 : moteur réellement implémenté, trois niveaux et réservations atomiques.
- CA-02 : protocole exécutable testé avec témoin logiciel **simulé**, mais aucune racine
  non restaurable qualifiée. Le gateway livré et la CLI d'approbation sont donc bloqués.
  Ne transforme pas cette décision de repli en verdict « anti-rollback matériel implémenté ».
- Chiffrement : préparation et sonde de refus du SQLite non chiffré, aucun chiffrement actif.

Exécute :

```sh
npm ci --ignore-scripts
npm run check
npm run demo
npm run test:adversarial
node scripts/test-isolation.mjs
npm run benchmark -- 5000
```

Vérifie notamment :

1. Impossible de choisir un portefeuille/recipientId dans la requête agent. Identité de
   portefeuille locale immuable ; alias propriétaires immuables et destinataire canonique.
   Deux agents, deux permissions, plusieurs alias ou destinataires ne doivent pas dépasser
   le plafond concerné. Frais et états `reserved`/`completed`/`unknown` comptent toujours.
2. Atomicité inter-processus, révocations/réductions sans remise à zéro, exposition propriétaire
   consolidée incluant les agents/destinataires révoqués. `exposure-all` marque explicitement
   les données non vérifiées lorsque le témoin manque. Aucune route HTTP d'administration.
3. Migrations de vrais schémas 1 et 2 : historique et anti-rejeu conservés, limites nouvelles
   non implicites, bénéficiaires historiques inconnus laissés NULL et portefeuille gelé.
4. CA-02 : ancienne base, fichier SQLite seul, restauration de tables, limites ou révocations,
   témoin manquant, copies concurrentes et crash après avance du témoin AVANT commit SQLite.
   Tout écart bloque sans réinscription automatique. Le contrôle négatif de restauration du
   témoin logiciel ET de la base doit rester exploitable dans le modèle ; c'est une limite
   attendue et démontrée, pas une preuve de protection.
5. En image gateway réelle : pas de `tests/support`, aucun bouton/env/CLI de simulation, aucune
   approbation ou réservation possible sans fournisseur qualifié, zéro appel d'adaptateur.
   Vérifie UID/GID, montages, absence de Docker socket, réseau et capacités comme dans ta PR #4.
   Le contrôle d'UID détecte une erreur de lancement, sans attester à lui seul le conteneur.
6. Chiffrement : le backend `node:sqlite` doit échouer à la sonde SQLCipher. Ne pas confondre
   version SQLCipher, clé chargée et base effectivement chiffrée. Aucune clé réelle présente.
7. Benchmark : conserver les métriques et leur environnement, examiner le coût des balayages
   d'historique et du recalcul d'empreintes ; ne pas déduire une capacité de production du simulateur.

Rapporte sévérité, reproduction, fichier/ligne et niveau de confiance. Indique clairement les
conditions restant ouvertes pour qualifier un vrai témoin indépendant, le chiffrement et un
futur signataire. Aucun mécanisme de reset ou ré-ancrage forcé n'est livré ; examiner la procédure
propriétaire de réconciliation dans `CA02_ROLLBACK_DESIGN.md`.

Aucune V1, production, clé ou fonds réel. Aucune connexion Monero, même stagenet. Les tests ne sont
pas une garantie absolue de sécurité. Ne pas fusionner ni autoriser stagenet automatiquement.
