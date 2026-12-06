# CA-02 — état livré et racine de confiance manquante

## Décision effective

Aucun fournisseur de témoin non restaurable n'est qualifié dans cet environnement. Le conteneur
livré n'expose ni dispositif TPM ni outil de compteur NV. Le disque, SQLite, un second fichier,
un volume Docker et un vTPM inclus dans un snapshot ne constituent pas une racine non restaurable.
Nous n'avons ni provisionné ni modifié le TPM Windows de l'utilisateur, ni créé de service distant.

**Le gateway livré bloque tous les paiements avec `ROLLBACK_PROTECTION_UNAVAILABLE` (503), même
si les plafonds permettent la dépense. L'approbation CLI est aussi bloquée.** Il n'existe aucun
paramètre HTTP, option CLI, variable d'environnement ou booléen de configuration pour contourner
ce blocage. Les lectures et la préparation des plafonds restent possibles côté propriétaire.
Monero demeure désactivé. C'est le repli explicitement autorisé par la mission ; CA-02 n'est
pas présenté comme une protection matérielle déjà implémentée.

L'implémentation `TestWitness` se trouve dans `tests/support/` et n'est copiée dans aucune image
gateway/agent. Les tests et la démo l'injectent explicitement. Son assurance est littéralement
`simulation-only`. Le protocole de réservation est exécutable et testé avec ce modèle ; le
fichier du modèle reste restaurable. Aucun adaptateur réel n'est accepté par `PaymentService`.

## Protocole de référence implémenté pour les simulations

Chaque registre a un UUID de portefeuille créé côté propriétaire. Le témoin détient indépendamment
`(walletId, sequence, digest)`. SHA-256 est utilisé comme empreinte ordonnée des tables financières,
y compris credentials, permissions, limites, révocations, alias, approbations, historique et horloge.
Ce hachage est une empreinte d'intégrité standard ; ce n'est ni du chiffrement ni une preuve de
non-restauration à lui seul. La séquence dans SQLite n'est jamais suffisante à elle seule.

```mermaid
sequenceDiagram
  participant G as Registre SQLite
  participant W as Témoin indépendant
  G->>G: BEGIN IMMEDIATE
  G->>W: Vérifier identité, séquence et empreinte actuelles
  W-->>G: Correspondance exacte requise
  G->>G: Vérifier plafonds puis préparer la mutation
  G->>W: CAS durable vers la prochaine empreinte
  W-->>G: Avance durable acquittée
  G->>G: COMMIT FULL avant tout appel adaptateur
```

Le témoin avance AVANT le commit SQLite. Un arrêt entre ces deux écritures bloque les opérations
suivantes : aucune reprise, remise à zéro ou réinscription automatique n'est tentée. Une perte
d'acquittement est donc une indisponibilité conservatrice. Après commit et avant adaptateur, une
réservation reste consommée et anti-rejouable. Après résultat incertain, la réservation reste bloquée.
Les mutations d'autorisation sont également empreintées : restaurer une ancienne révocation ou
un ancien plafond n'est pas moins dangereux que restaurer des dépenses.

Deux copies de la base avec le même UUID peuvent toutes deux avoir une empreinte initialement
valide. Le CAS unique du témoin empêche leur progression divergente : une seule branche gagne,
l'autre bloque. Les restaurations partielles sont détectées en recalculant l'empreinte, pas seulement
en comparant un numéro de séquence copié dans la base. Les montants restent des chaînes uint64
calculées avec `bigint` ; aucune somme financière ne passe par le SUM int64 de SQLite.

Le modèle de témoin n'enregistre qu'une pointe. Il détecte les écarts, mais ne permet pas à lui seul
de reconstruire des données perdues : un journal protégé des intentions préparées et réservations
sera nécessaire pour une récupération exploitable. En son absence, maintenir le gel.

## Options étudiées avant une future qualification

| Option | Garantie envisageable | Limite bloquante / travail requis |
| --- | --- | --- |
| Compteur NV de TPM physique | Avance indépendante des sauvegardes du disque | Enrôlement, identité/authentification du TPM, effacement/remplacement, endurance et débit à qualifier ; un vTPM restaurable ne suffit pas |
| Stockage protégé par l'OS | Interdit certaines écritures à des comptes non privilégiés | Permissions, keyring et chiffrement ne prouvent pas la fraîcheur après restauration complète |
| Journal append-only séparé | Détecte une base ancienne si le journal reste courant et hors du domaine de restauration | `chattr +a` ne résiste pas à un administrateur ou au retour arrière d'un volume entier ; ne pas qualifier un simple deuxième volume |
| Autorité indépendante sur autre domaine de panne | CAS durable et journal non réinscriptible depuis le gateway | Authentification standard, enrôlement, sauvegarde indépendante, panne réseau, anti-clonage et politique de restauration à vérifier ; aucun service créé ici |

Un futur fournisseur doit lier une identité de portefeuille/signataire déjà enrôlée, pas accepter
un UUID libre comme moyen de sélectionner de nouveaux fonds. Le signataire refusera tout ledger non
lié à son portefeuille. Ni l'agent ni le gateway ne doivent pouvoir réinitialiser la racine externe.
Le débit/endurance peut imposer une conception de réservations par lots conservatrices ; rien de
cela n'est simulé comme acquis dans cette livraison.

## Résultats et procédure de réconciliation

Tests spécifiques : ancienne base complète, seul fichier SQLite, suppression d'une table de paiements,
restauration de limites/révocations, témoin manquant, deux copies concurrentes, arrêt après avance du
témoin avant commit SQLite, échec avant l'avance, migration v2 avec bénéficiaire inconnu. Un contrôle
négatif restaure **aussi** le témoin logiciel et démontre que le modèle ne détecte plus ce retour :
c'est précisément la raison de ne pas l'utiliser pour autoriser le gateway livré.

En cas d'écart :

1. Geler le portefeuille et révoquer les jetons si nécessaire. Ne pas diffuser, rejouer avec de
   nouveaux identifiants, créer un nouveau registre ou changer son UUID pour débloquer des fonds.
2. Isoler les copies de la base, ses journaux et les preuves du témoin. Les sauvegarder de façon
   cohérente et chiffrée ; ne pas réécrire le témoin depuis la base restaurée.
3. Comparer côté propriétaire l'identité et la pointe indépendante, puis toutes les dépenses et
   réservations du journal protégé. Une empreinte seule ne reconstitue pas un historique perdu.
   Les états incertains conservent leur coût maximum, frais compris.
4. Une copie exacte du dernier état reconnu pourrait être restaurée après vérification indépendante.
   Sinon, maintenir le gel jusqu'à récupération de preuves suffisantes. Ne jamais abaisser les
   compteurs ou lever un `unknown` parce qu'une transaction est absente d'une recherche.
5. Une future commande de réconciliation auditée devra présenter les écarts, conserver des compteurs
   au moins aussi élevés que les dépenses/réservations prouvées, obtenir une revue humaine hors agent
   et avancer la même autorité externe. **Aucune commande `force`, reset ou ré-ancrage n'est livrée.**

Même une base de nouveau cohérente ne débloque pas le gateway actuel : il reste sans fournisseur
qualifié. La qualification du témoin et une revue de sécurité indépendante précèdent toute décision stagenet.

Sources primaires consultées le 9 novembre 2026 :
[compteurs NV tpm2-tools](https://tpm2-tools.readthedocs.io/en/stable/man/tpm2_nvincrement.1/),
[architecture TPM 2.0](https://trustedcomputinggroup.org/wp-content/uploads/TPM-2.0-1.83-Part-1-Architecture.pdf),
[attributs de fichiers du noyau Linux](https://www.kernel.org/pub/linux/docs/man-pages/book/man-pages-6.8.pdf),
[commit atomique SQLite](https://www.sqlite.org/atomiccommit.html).
