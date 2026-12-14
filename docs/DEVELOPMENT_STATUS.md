# ATARA V2 · état et feuille de route

Point de reprise du 14 décembre 2026. La [PR 13](https://github.com/TanguyGrd/ATARA-v2/pull/13)
a consolidé les travaux V2 dans `main` à `bed368b`. Cette branche de correction ajoute la
publication atomique de l’état du Lab. Vérifier sa fusion avant d’attribuer cette garantie à une autre version.

## Vision et décisions produit

Sécurité, confidentialité et liberté financière guident les trois produits. Ils doivent partager
un Core indépendant de l’interface et du moyen de paiement, accessible progressivement par SDK et API.
Réutiliser les contrôles existants. Les décisions financières critiques restent déterministes et indépendantes d’un LLM.

- **App** doit servir les particuliers en fiat seul, crypto seule ou les deux, sans obligation d’agent.
  Conserver React Native et Expo, les contacts, les groupes, le partage de dépenses, les paiements,
  l’historique et les wallets compatibles. Prévoir pseudonymes, comptes externes, alertes et permissions.
- **Protect** doit servir les particuliers et les entreprises. Observer analyse et alerte, Guard demande une
  confirmation, Enforcer impose une restriction uniquement sur un chemin d’exécution contrôlé.
- **BlindPay** ouvre un budget limité aux agents et applications externes. L’agent ne doit avoir accès
  ni à la clé principale ni au patrimoine total. Réutiliser les [wallets externes compatibles](../experiments/atara-mvp/WALLET_ARCHITECTURE.md).

Garder les actifs crypto sous le contrôle du propriétaire. Aucun token spéculatif ni blockchain propriétaire.
Minimiser les données, protéger les secrets et évaluer la conformité avant tout usage réel.
Étudier Monero Stagenet et les preuves à divulgation nulle de connaissance progressivement. Zcash est hors du périmètre initial.
Pour le fiat, séparer compte bancaire, wallet et budget. Le choix du partenaire reste ouvert.

## Périmètres vérifiables

| Composant | Disponible | Limite |
|---|---|---|
| [Core](ARCHITECTURE.md) | TypeScript, SQLite, socket Unix, [plafonds partagés](CA01_SHARED_LIMITS.md), approbation liée à la demande et suivi des [issues incertaines](UNKNOWN_RECONCILIATION.md) | Transferts simulés. Le gateway bloque paiements et approbations sans [témoin anti-restauration qualifié](ROOT_QUALIFICATION.md). |
| [Lab](../experiments/atara-mvp/README.md) | Connexion EOA ou code local, budget par agent, contrôle du bénéficiaire, approbation et révocation, journal JSON | Serveur de simulation indépendant, sans plafond commun entre agents ni délégation financière on-chain. |
| [Signataire hors ligne](OFFLINE_PAYMENT_CHAIN.md) | Validation indépendante par politique, frais et rejeu, signataire et portefeuille fictifs | Pas de RPC Monero réel. Les cumuls du signataire par politique ne reproduisent pas tous les plafonds partagés du registre. |
| [Expérience Base](../experiments/phase0-base-sepolia/) | Délégation testée séparément sur Anvil | Aucun règlement public démontré par le Lab. |
| App et fiat | Application historique React Native / Expo conservée séparément | Pas de connexion V2 à un compte bancaire ni d’intégration mobile du Core démontrée ici. |

## Ordre de travail

| Priorité | Mission suivante et preuve attendue |
|---|---|
| P0 · intégrité | Après la revue du Lab, garantir également au signataire fictif les cumuls partagés sur plusieurs politiques. Tester concurrence, frais, révocation, redémarrage et résultat incertain. Maintenir le verrou anti-restauration. |
| P1 · Protect | Réutiliser les règles pour produire ALLOW, REQUIRE_APPROVAL ou DENY avec identifiant, motif, règles, risque, validations, version et capacités. Tester qu’ALLOW ne remplace jamais le contrôle final. |
| P2 · adaptateurs | Déclarer et tester les capacités effectives par moyen de paiement. Refuser toute action non prise en charge. |
| P3 · BlindPay | Relier la preuve de délégation à Base Sepolia avec actifs de test uniquement. Prouver par reçus le paiement autorisé et vérifier refus, révocation et récupération autonome avant x402. |
| P4 · App | Brancher progressivement les contrats stabilisés dans l’app existante, en commençant par une consultation sans agent. Conserver les parcours existants. |

## Validation

Depuis la racine, utiliser la version de Node indiquée dans `.nvmrc` et un environnement Linux
acceptant les sockets Unix. Installer séparément les dépendances des expériences.

```sh
npm ci --ignore-scripts
npm run check
npm run test:adversarial
npm install --prefix experiments/atara-mvp --ignore-scripts --no-package-lock
npm run check --prefix experiments/atara-mvp
npm install --prefix experiments/phase0-base-sepolia --ignore-scripts --no-package-lock
npm run typecheck --prefix experiments/phase0-base-sepolia
```

La [CI du Lab](../.github/workflows/atara-mvp.yml) complète ces tests avec Chrome et
`playwright-core`. La [CI de sécurité](../.github/workflows/security.yml) vérifie aussi
l’isolation Docker et les versions de Node. Aucun de ces tests ne qualifie un réseau public.
