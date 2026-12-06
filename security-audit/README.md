# Audit indépendant ATARA V2 — index

Revue indépendante de la branche `dev/local-payment-foundation` (commit `3de0bca`), mandatée pour vérifier le travail de Codex avant toute intégration Monero. Ne modifie aucun fichier de production ; tout le contenu de ce dossier est additif.

## Documents

- [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md) — méthodologie, vérification des affirmations de Codex, constats classés par sévérité (SA-01 à SA-04), contrôles qui résistent à l'attaque.
- [`THREAT_MODEL_REVIEW.md`](THREAT_MODEL_REVIEW.md) — complément au modèle de menaces de Codex.
- [`PRIVACY_REVIEW.md`](PRIVACY_REVIEW.md) — ce que le registre révèle réellement, démontré par lecture directe du fichier.
- [`CODEX_FIX_REQUESTS.md`](CODEX_FIX_REQUESTS.md) — demandes de correction priorisées avec critères de validation.
- [`MONERO_INTEGRATION_REVIEW.md`](MONERO_INTEGRATION_REVIEW.md) — recommandations pour la prochaine étape stagenet.
- [`adversarial/`](adversarial/) — 5 scripts de preuve de concept, exécutés réellement (pas seulement écrits), résultats consignés dans `SECURITY_AUDIT.md`.

## Verdict

**GO SOUS CONDITIONS.**

Le socle déterministe (validation, plafonds, anti-rejeu, révocations) est solide et tient sous attaque adversariale réelle, y compris une concurrence inter-processus plus dure que la suite de tests existante (25 processus sur une requête identique, `adversarial/02-*.ts`). Codex a documenté honnêtement la plupart de ses propres limites avant même cet audit.

Deux conditions bloquantes avant tout raccordement, même à un stagenet isolé sans valeur réelle :

1. **SA-01 (critique)** — la confirmation humaine n'a aucune frontière technique face à un agent colocalisé avec l'outillage propriétaire ; démontré de bout en bout, pas théorique.
2. **SA-02 (élevée)** — aucun plafond agrégé par agent ; l'exposition réelle est la somme de toutes les permissions actives, sans visibilité pour le propriétaire.

Voir `CODEX_FIX_REQUESTS.md` pour les corrections demandées et leurs critères de validation vérifiables.
