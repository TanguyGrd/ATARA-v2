# Audit V1 — lecture seule

Audit statique réalisé le 8 novembre 2026. Dépôt : [KnappHQ/ATARA-phase1-mvp](https://github.com/KnappHQ/ATARA-phase1-mvp), branche `main`, commit **`f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699`**. Les liens ci-dessous sont figés sur ce commit.

## Méthode et limites

Clone superficiel de la branche par défaut, lecture des sources, schéma Prisma, manifests, tests et documents. Aucune modification du contenu V1, aucun push, aucun appel aux services de production, aucun contrat déployé, aucune dépendance V1 installée et aucun script V1 exécuté. La destination de push de la copie locale a été neutralisée, uniquement dans sa configuration Git locale.

La revue couvre les parcours frontend, authentification, portefeuille et vérification des paiements, le backend Express/PostgreSQL, les frontières fournisseurs, le stockage local, les tests et les droits de réutilisation. Elle ne couvre pas tout l’historique Git, les configurations des tableaux de bord fournisseurs, les binaires natifs, les secrets distants, ni un pentest. Les versions figurant dans les manifests sont des observations, pas une attestation de sécurité de chaque dépendance.

## Architecture observée

- React Native 0.81.5, React 19.1, Expo 54, navigation Expo Router, stores Zustand, SecureStore et AsyncStorage : [manifest frontend](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/package.json).
- Backend Express 5.1, Prisma 7.10/PostgreSQL, JWT HS256 et fournisseurs RPC : [manifest backend](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/package.json), [schéma](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/prisma/schema.prisma).
- Portefeuilles Privy et chemin externe Reown ; smart accounts Alchemy `sma-b`, signatures EVM `personal_sign`, `eth_signTransaction`, `eth_signTypedData_v4` : [service du smart account](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/services/smartAccount.service.ts#L160), [provider Privy](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/providers/PrivyProvider.tsx#L37), [provider Reown](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/providers/ReownExternalWalletRuntime.tsx#L95).
- Paiements ETH/USDC/USDT sur Base ou Base Sepolia, liens de paiement et dépenses de groupe ; vérification de reçus par RPC. Coffres Solidity utilisant OpenZeppelin, avec membres et votes enregistrés sur EVM : [preuve de paiement](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/paymentProof.service.ts#L25), [coffre](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/contracts/src/AtaraGroupVault.sol#L1).
- La politique d’agent existante est limitée à des capacités de lecture et ne constitue pas une passerelle de paiement : [agentAccessPolicy](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/utils/agentAccessPolicy.ts#L1).

## Réutilisation recommandée

| Élément V1 | Décision V2 | Justification |
| --- | --- | --- |
| `frontend/components/common/EmptyState.tsx`, composants de confirmation et états de chargement | Candidats visuels après autorisation | Présentation indépendante de la chaîne ; vérifier assets, textes, accessibilité et dépendances avant extraction |
| `frontend/components/send/PaymentReview.tsx` | Reprendre le principe UX, reconstruire la logique | Récapitulatif clair du destinataire, montant et frais ; types et règles actuels EVM/USDC incompatibles avec XMR |
| Défis à usage unique, tokenVersion, contrôles de reçus et déduplication | Réutiliser les exigences et scénarios de test | Bonnes propriétés à conserver ; nouvelle frontière locale et nouveau protocole nécessaires |
| `frontend/utils/privacyScrub.ts`, `backend/utils/logger.ts` | Réutiliser l’objectif, pas les regex telles quelles | Bonne minimisation existante ; règles centrées sur adresses hex, pas sur toutes les données Monero ou les métadonnées |
| Contrats, ABI, Alchemy, ERC-4337, allowances, réseau Base, tokens et gas en USDC | Exclure du socle initial | Ne se transposent pas à Monero ; Monero n’offre pas nativement ces smart contracts/stablecoins |
| Privy comme parcours d’accès principal au signataire | Reconstruire | Dépendance fournisseur contraire à l’autonomie locale recherchée ; le partage effectif des clés exige une analyse fournisseur distincte |
| JWT serveur et table d’identité sociale | Reconstruire pour le protocole local | Inutile de connaître un handle, email ou propriétaire civil pour une permission locale fictive |
| Registre PostgreSQL social des transactions | Incompatible avec la confidentialité V2 par défaut | Centralise identité, graphe social, montants, adresses, notes et horaires |
| Onramp, cartes, miles, abonnements | Différer et isoler | Métadonnées et obligations propres ; ne doivent pas imposer une identité au paiement local de base |

**Aucun code, asset, ABI ou dépendance de la V1 n’a été copié dans cette livraison.** Les listes ci-dessus désignent des candidats, pas une autorisation de réutilisation.

## Constats et risques

La sévérité ci-dessous décrit le risque pour l’objectif V2. Une incompatibilité de confidentialité ne constitue pas automatiquement une vulnérabilité exploitable de la V1, dont le fonctionnement public sur Base est documenté.

| ID | Sévérité | Preuve | Conclusion et confiance |
| --- | --- | --- | --- |
| V1-01 | Haute, confidentialité | [User / identifiants](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/prisma/schema.prisma#L10) et [Transaction](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/prisma/schema.prisma#L188) ; [écriture avec rapprochement destinataire](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/transaction.service.ts#L177) | Le backend peut relier profil, adresses, montants, hash et notes. Aucun chiffrement applicatif de ces champs observé. Confiance haute dans le constat ; le chiffrement disque géré par l’hébergeur n’est pas vérifié et ne masquerait pas ces données à l’application. |
| V1-02 | Haute, corrélation | [Transport Alchemy et adresse de compte](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/services/smartAccount.service.ts#L211), [preuve RPC](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/paymentProof.service.ts#L31) | Chaîne EVM publique et fournisseurs voient des références de paiement ; les requêtes peuvent fournir IP et horaires. Confiance haute sur les flux ; conservation et recoupement effectifs des fournisseurs non vérifiés. |
| V1-03 | Moyenne, stockage local | [Registre des comptes AsyncStorage](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/stores/useAccountRegistryStore.ts#L86), [contenu des comptes](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/utils/accountRegistry.ts#L46), [carnet d’adresses](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/stores/useAddressBookStore.ts#L94) | Labels, identifiants de comptes et carnet local ne bénéficient pas ici d’un chiffrement applicatif explicite. Risque en cas d’accès au stockage/sauvegardes. Confiance haute ; aucun vol distant démontré. Le jeton de session utilise séparément SecureStore. |
| V1-04 | Moyenne, télémétrie | [Sentry activé par DSN](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/app/_layout.tsx#L24), [user.id conservé](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/utils/privacyScrub.ts#L90) | Les rapports filtrés peuvent rester corrélables par identifiant stable et métadonnées de transport. Confiance haute sur le code, moyenne sur l’exposition effective puisque le DSN de production n’a pas été consulté. |
| V1-05 | Moyenne, rétention | [Suppression de compte et maintien du registre partagé](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/user.service.ts#L117) | Les profils sont neutralisés mais le registre partagé et certaines références de paiement restent. C’est un choix d’intégrité documenté, pas une promesse d’effacement de toute trace. Confiance haute ; justification juridique et durée de rétention à confirmer. |
| V1-06 | Moyenne, conditionnelle | [Vérification d’adresse volontairement non bloquante](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/frontend/services/smartAccount.service.ts#L245) | La redérivation en arrière-plan peut aboutir à `unverified` ou `mismatch` et ne constitue pas une frontière de signature. Le code V1 prévoit des avertissements de réception ; aucun détournement de fonds n’est démontré ici. Confiance haute sur le comportement, moyenne sur le risque dans l’ensemble des écrans. Pour V2, bloquer dans la frontière de paiement si une vérification obligatoire échoue. |
| V1-07 | Haute pour un usage sans corrélation | [Création du lien MoonPay](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/onramp.service.ts#L102) | Adresse de portefeuille, monnaie, montant éventuel et contrainte d’IP font partie du flux fournisseur. L’onramp peut exiger l’identification indépendamment du portefeuille. Confiance haute sur le flux ; aucune donnée personnelle réelle n’a été utilisée. |

Aucune exploitation critique de signature ou d’authentification n’a été démontrée dans cette revue limitée. Cela ne permet pas d’affirmer leur absence.

## Protections existantes à conserver comme exigences

- [Défi de connexion](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/auth.service.ts#L107) : vérification du contexte, expiration, signature et consommation conditionnelle du nonce.
- [Middleware d’authentification](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/middleware/auth.middleware.ts#L35) : algorithme JWT explicitement fixé et version de session vérifiée en base.
- [Vérification des paiements](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/services/paymentProof.service.ts#L25) : chaîne, statut, deux confirmations, token, destinataire, expéditeur et cohérence du bloc.
- [Réduction des logs](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/utils/logger.ts#L19) et [erreurs HTTP](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/backend/middleware/error.middleware.ts) : suppression de jetons, queries et corps sensibles ; ne pas conclure pour autant que toutes les métadonnées sont cachées.

## Tests et dépendances

56 fichiers suivis dont le chemin contient `test` ont été recensés. Ils comprennent des tests backend d’authentification, ledger, confidentialité, groupes et webhooks ; des tests frontend de paiement, frais, compte et route ; des tests de preview et contrats. Le nombre de fichiers n’est pas une mesure de couverture.

Les manifests fixent ou bornent des SDK tiers importants (Privy, Reown, Alchemy, ethers/viem, Prisma, Sentry, OpenZeppelin). Trois `package-lock.json` sont suivis. Les tests V1 n’ont pas été exécutés et aucun `npm audit` V1 n’a été lancé : aucun score de vulnérabilité ou résultat de test V1 n’est revendiqué. Le backend comporte notamment un `postinstall` Prisma ; il n’a pas été déclenché. Les tests V2 sont entièrement nouveaux.

## Propriété intellectuelle et accords requis

Aucun fichier de licence globale n’a été trouvé parmi les fichiers suivis du snapshot. Le backend déclare `MIT` dans son manifest et des contrats portent un en-tête SPDX MIT. Ces indices ne prouvent pas une licence couvrant le frontend, les documents, les visuels, la marque ou toutes les contributions. Le [README V1](https://github.com/KnappHQ/ATARA-phase1-mvp/blob/f8bab4e9fbb4477c86039e8397ccfc7cc4a0e699/README.md#L327) demande d’ailleurs de définir le lien source après clarification de la publication et de la licence.

Avant extraction, faire confirmer les droits de KnappHQ, des contributeurs et des prestataires, la licence applicable à chaque fichier, les notices à conserver et les droits sur les assets et la marque. L’accès GitHub ou l’appartenance à une organisation ne prouve pas à lui seul la propriété des droits. Les licences de bibliothèques tierces doivent être revues séparément.

Décision actuelle : réimplémentation indépendante ; aucune réutilisation de code V1 tant que les droits ne sont pas clarifiés.
