# Dépendances et vérification

## Base de confiance actuelle

Le code d’exécution importe seulement des modules de la bibliothèque standard Node et les modules locaux. Aucun SDK de paiement, fournisseur IA, portefeuille, package de cryptographie npm ou composant V1 n’a été ajouté.

Runtime observé pendant la livraison : Node **v24.22.1**, SQLite **3.53.4**, OpenSSL **3.5.9**. Ces versions viennent du runtime de l’environnement ; leur chaîne de compilation n’a pas été auditée ici. L’absence de dépendance npm d’exécution ne supprime pas cette base de confiance.

| Paquet | Version exacte | Usage | Provenance vérifiée |
| --- | --- | --- | --- |
| `typescript` | 5.9.3 | Vérification statique seulement | Registry npm officiel ; repository annoncé `microsoft/TypeScript` ; intégrité du tarball dans le lock |
| `@types/node` | 24.10.1 | Types de la bibliothèque standard | Registry npm officiel ; repository annoncé DefinitelyTyped ; intégrité dans le lock |
| `undici-types` | 7.16.0 | Dépendance de types transitive | URL registry et intégrité fixées dans le lock ; aucun import runtime |

Les métadonnées de provenance et les checksums ont été examinés ; aucun audit indépendant du contenu de ces paquets n’est revendiqué. `npm ci --ignore-scripts` utilise le lock et désactive les scripts d’installation ; `.npmrc` impose aussi `ignore-scripts=true`. La racine est `private: true` et `UNLICENSED`, pour éviter une publication accidentelle avant décision de licence.

## Commandes exécutées

```sh
npm view typescript@5.9.3 version dist.integrity repository.url
npm view @types/node@24.10.1 version dist.integrity repository.url
npm install --ignore-scripts
npm ls --all --json
npm run check
npm run demo
npm audit --json
```

Dans l’environnement de livraison, le cache npm a été placé dans un répertoire de travail temporaire, sans écriture dans le répertoire personnel.

Résultat : vérification TypeScript stricte réussie, **51 tests réussis**, démonstration HTTP locale `403 → 201 → 409`, et **0 vulnérabilité connue signalée par npm audit** dans le graphe verrouillé au moment du contrôle. `npm audit` ne vérifie pas la logique métier, Node/OpenSSL/SQLite ni les failles non référencées. Les mesures obtenues ne constituent pas une certification de sécurité.

## Tests utiles

`protocol.test.ts` vérifie montants, fenêtres, réseau, schémas, condensat et contexte de décision. `payments.test.ts` couvre budgets, dates, révocations, approbations exactes, rejeux, persistance et erreurs d’adaptateur. `gateway.test.ts` utilise le vrai serveur sur socket Unix et teste authentification, routes et corps malveillants. `durability.test.ts` lance six processus indépendants et simule un arrêt brutal après réservation ; il vérifie aussi les modes de fichiers et le refus des liens symboliques.

Un contrôle supplémentaire du parcours CLI a réussi : génération des exemples, création d’agent, installation de permission, inspection, approbation exacte, démarrage du vrai processus gateway, paiement HTTP simulé `201` et arrêt propre par `SIGTERM`. Aucun jeton n’a été affiché.

Aucun service distant de paiement, test V1, appel à une base de production, portefeuille, mainnet, ou pipeline facturable n’a été exécuté. La vérification navigateur n’est pas pertinente pour ce socle sans interface web : le transport HTTP local a été testé directement.
