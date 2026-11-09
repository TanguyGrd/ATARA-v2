# Confidentialité, limites et réglementation

## Engagement de conception

Les fonctions locales qui peuvent légalement fonctionner sans identification ne doivent pas dépendre d’une identité civile. Les identifiants techniques sont pseudonymes et leur collecte est minimale. ATARA ne doit jamais recevoir les clés privées ou phrases de récupération des utilisateurs ; le logiciel doit limiter les données transmises aux prestataires et permettre une vérification indépendante de ses mécanismes.

Ce sont des exigences de la cible. Aujourd’hui, la simulation n’appelle aucun réseau financier et ne traite aucune transaction réelle. Son stockage SQLite n’est pas chiffré : les seules protections actuelles sont la minimisation et les permissions OS. Ne pas présenter le prototype comme un portefeuille privé ou un système anonyme.

## Qui pourrait apprendre quoi dans la cible

| Partie | Données possibles | Mesure envisagée et limite |
| --- | --- | --- |
| Logiciel local / propriétaire | Autorisations, paiements, soldes, portefeuille | Contrôle utilisateur, chiffrement local éprouvé, séparation des privilèges ; un poste compromis reste une menace |
| Fournisseur IA | Informations présentes dans prompts, sorties et outils | Ne pas envoyer clé, jeton, historique ou identité civile ; résolution et authentification dans un outil local hors contexte du modèle |
| Nœud RPC distant | IP, horaires, requêtes et diffusion | Préférer nœud contrôlé et étudier Tor ; pas de confidentialité absolue du trafic |
| Commerçant | Commande, adresse de livraison, compte client, montant et horaire | Séparer la donnée commerçante du protocole de paiement ; la connaissance commerciale ne disparaît pas avec Monero |
| Onramp / prestataire de services | Identité, source des fonds, références de transferts selon son rôle | Consentement et traitement distincts ; ne pas promettre l’accès sans identification |
| Observateur réseau | Volumes et temporalité du trafic | Réduction et transport approprié à étudier ; corrélation temporelle résiduelle |
| Opérateur ATARA éventuel | Données strictement nécessaires à un service optionnel | Éviter serveur central par défaut ; finalités, durées et accès à documenter avant lancement |

Monero protège des données de chaîne avec ses mécanismes existants ; cela ne retire pas les informations révélées ailleurs. Les nœuds distants représentent notamment une frontière de confiance documentée par [le projet Monero](https://www.getmonero.org/resources/moneropedia/remote-node.html).

## Périmètre juridique à qualifier

Aucune juridiction d’exploitation n’a été fournie. Les exemples européens ci-dessous sont des points de revue, pas une qualification d’ATARA ni une conclusion de conformité. Le caractère non custodial ou la publication d’un logiciel ne permettent pas, à eux seuls, de conclure qu’aucune obligation ne s’applique.

Dans l’Union européenne, le règlement 2023/1113 encadre les informations accompagnant certains transferts impliquant des prestataires. Il s’applique depuis le 30 décembre 2024 et distingue les transferts entre personnes sans prestataire. Cette distinction doit être analysée sur le service réel, notamment en présence d’onramps ou d’intermédiaires : [texte officiel, articles 2 et 40](https://eur-lex.europa.eu/eli/reg/2023/1113/oj/eng).

Le règlement 2024/1624 contient à l’article 79 des restrictions visant les comptes anonymes ou permettant l’anonymisation auprès des établissements et prestataires concernés, y compris via des cryptoactifs renforçant l’anonymat. Son application générale est prévue à partir du 10 juillet 2027, avec exceptions indiquées dans le texte. Ne pas en déduire une interdiction générale de posséder Monero ou d’écrire un portefeuille local : [texte officiel, articles 79 et 90](https://eur-lex.europa.eu/eli/reg/2024/1624/oj/eng).

Avant lancement réel, faire qualifier par un conseil compétent le rôle exact d’ATARA et des intégrateurs : autorisations de services, AML/KYC et sanctions lorsque applicables, obligations de transfert, droit fiscal, protection des consommateurs et données personnelles. Définir finalités, conservation, export, effacement et obligations légales de rétention. Une preuve ZK ne remplace pas automatiquement une obligation d’identification.

La confidentialité doit protéger les usages légitimes sans promettre le contournement des obligations. Aucune procédure de conformité, identification ou filtrage n’est prétendue implémentée dans ce prototype fictif.

Références consultées le 8 novembre 2026. Les textes et l’interprétation applicables devront être revérifiés au moment de la décision produit.

## Stratégie locale après audit

Voir [LOCAL_ENCRYPTION_PLAN.md](LOCAL_ENCRYPTION_PLAN.md) pour le périmètre SQLite/journaux/sauvegardes, la gestion des clés via coffre OS et les critères de migration. Ce document prépare le chiffrement, sans prétendre qu’il est livré. Le profil [isolé](ISOLATED_DEPLOYMENT.md) interdit à l’agent l’accès à l’état propriétaire ; les corrélations par temps, montant, identifiants et destinataires demeurent possibles pour un lecteur légitime de la base.
