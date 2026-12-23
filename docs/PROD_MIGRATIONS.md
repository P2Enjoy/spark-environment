# Contrat de déploiement

Ce document décrit ce qu'un humain doit appliquer sur le serveur, dans l'ordre. Il
ne doit jamais dériver de l'état réel du projet : toute modification touchant le
schéma, le service `sparkd`, la configuration de la Forge ou les variables
d'environnement le met à jour **dans le même changement**.

Aucune opération de ce document ne s'exécute automatiquement. Aucune migration
n'est appliquée en production sans instruction humaine explicite.

---

## 1. Baseline de production

**Mise à jour le 2026-12-23**, relevé en lecture seule par l'agent : build `b61ee3f62`, schéma **035**, préflight à
**28** contrôles — 0 bloquant, **1 signalé** (`SEC-IDS-OUTILS` : Suricata et CrowdSec ne sont pas installés, OP-66),
**3 non mesurés** (les trois autres contrôles SEC-IDS, faute des outils). Le disque `sdb` signalé en faute le 2026-11-18
est remplacé : `STO-MIROIR` et `SYS-RAID` sont verts.

**Relevée le 2026-09-07** sur la Forge de test, par le préflight du paquet et par
lecture directe de la machine. Les **17** contrôles du §31 du [DAT](DAT.md) sont
verts — 0 bloquant, 0 signalé, 0 non mesuré (relevé du 2026-09-30, après OP-28).

| Élément | État |
|---|---|
| Forge cible | `51.158.54.202` — Dell R320, **réinstallée le 2026-09-01** depuis un schéma de partitionnement qui réservait `sda5` et `sdb5` (SPK-28) |
| Système | Ubuntu **26.04.1 LTS**, noyau **7.0.0-44** en service (relevé du 2026-12-23), cgroup v2 |
| Disposition disque | 2 × 6 To. `md0` RAID1 → `/boot`, `md1` RAID1 200 Gio → `/`, et **`sda5` + `sdb5` libres pour le pool** |
| Incus | **7.7** (relevé du 2026-12-23), installé depuis le dépôt amont Zabbly. Les dépôts Ubuntu sont **inutilisables**, voir §2.0 |
| Pool de stockage | pool ZFS `spark`, **miroir ZFS natif** sur `sda5`+`sdb5` — 5,25 Tio. **`ONLINE` au relevé du 2026-12-23**, `sda5` et `sdb5` sans erreur, `md0` et `md1` complets : le disque `sdb`, en faute le 2026-11-18, a été remplacé. La disposition sur fichier a été retirée (SPK-28) |
| `zfs_arc_max` | **16 Gio**, persisté dans `/etc/modprobe.d/zfs.conf` |
| Bridge `sparkbr0` | créé, `10.77.0.1/24`, NAT actif, DNS sur `10.77.0.1:53` |
| Plage DHCP de `sparkbr0` | **restreinte** à `10.77.0.240-10.77.0.254` — OP-02 appliqué |
| Caddy | **v2.6.2**, porté par `caddy-api.service` (`--resume`, `Restart=on-failure`), `caddy.service` masqué — OP-28 ; API d'administration sur `127.0.0.1:2019` ; HTTP/1.1 et HTTP/2 seulement, `Alt-Svc: clear` sur chaque réponse — OP-27 (relevé du 2026-09-30) |
| `sparkd` | **déployé** en service systemd, activé au démarrage — OP-04 |
| Registre | `/var/lib/sparkd/spark.db`, **version de schéma 035** (relevé du 2026-12-23, table `schema_migration`) — la `032` et la `033` appliquées le **2026-12-02T02:46:52Z** (OP-63), la `034` et la `035` le **2026-12-21T16:38:37Z** (OP-70, OP-71) ; build **`0.post1.dev1188+gb61ee3f62`**, installée le **2026-12-21T16:38:33Z** — relevé `/healthz` le 2026-12-23. Chaque mise à jour par « Code déployé » sauvegarde le registre en première phase |
| Pare-feu du bridge | `inet spark_filter` rendue par `sparkd` (`pare_feu`), `spark-firewall.service` actif ; `input` accepte tcp `{53, 80, 443}` et udp `{53, 67}` depuis `sparkbr0`, `drop` final ; `forward` ferme `sparkbr0 → sparkbr0` ; `input` et `forward` couvrent `spn*` (établi, 53, 67, ICMP, puis `drop` ; rien routé depuis ni vers) ; `forward` accepte `ct status dnat` — les liens privés — après l'établi et avant les drop — OP-11, **OP-21 (2026-09-17)**, **OP-22 (2026-09-18)**, **OP-23 (2026-09-18)**, **OP-24 (2026-09-18)** |
| Réseaux privés | pool `10.78.0.0/16` en `/24`, le premier laissé de côté — **0 attribué** après la preuve d'OP-23 ; aucun bridge `spn<n>` — OP-23, appliqué le 2026-09-18 |
| Isolation des cellules | chaque cellule porte `security.port_isolation` et `security.ipv4_filtering` — les deux cellules de locataires depuis OP-22 (2026-09-18) ; les deux cellules d'essai du lot 6, supprimées par le produit le 2026-09-18 une fois les preuves jouées ; `NET-ISOLATION` « ok » |
| Topologie relevée | 4 cœurs / 8 threads, 94 Gio, réserve 18,0 Gio (ARC 16 + marge 2), **76 Gio allouables** |
| Surface réseau | `22`, `80`, `443` exposés en TCP ; en UDP, seul le client DHCP de `systemd-networkd` écoute sur l'adresse publique (`:68`) — relevé du 2026-09-30, après OP-27 ; `9876` et `2019` sur la boucle locale |

Cette baseline décrit une Forge de **test**, qui porte néanmoins un Spark en
service. Sa disposition de stockage n'est plus une dette ni un choix par
défaut : le partitionnement fourni à la création a libéré deux partitions, et le
pool est un miroir ZFS natif (DAT §8).

**Comment la revérifier**, en lecture seule et sans rien modifier :

```
sudo /opt/sparkd/venv/bin/python -m sparkd.preflight          # texte lisible, code 1 si bloquant
sudo /opt/sparkd/venv/bin/python -m sparkd.preflight --json   # pour archiver le relevé
```

## 2.0 Contrainte de version : Incus ≥ 6.19, depuis le dépôt amont

**Obligatoire, et non négociable.** Avec Incus 6.0.0 — la version des dépôts
Ubuntu 24.04 — aucun conteneur Docker ne démarre dans un Spark
(cf. `docs/DAT.md` §3.1). Le paquet doit venir du dépôt amont :

```
Enabled: yes
Types: deb
URIs: https://pkgs.zabbly.com/incus/stable
Suites: noble
Components: main
Architectures: amd64
Signed-By: /etc/apt/keyrings/zabbly.asc
```

Vérification : `incus version` doit rendre au moins `6.19`. Toute installation
depuis les dépôts Ubuntu est un échec de déploiement, pas une variante acceptable.

**Vérifié le 2026-08-18 en 7.3** : pile Compose réelle fonctionnelle dans un Spark
non privilégié, à idmap isolé, AppArmor actif, sans contournement — `HTTP 200`
depuis la Forge sur l'IP privée du Spark.

**Deux règles d'ordre, apprises dans un incident et non négociables :**

1. **Installer la version cible d'Incus AVANT de créer le moindre Spark.** La montée
   de 6.0.0 vers 7.3 sous une instance en marche l'a laissée « RUNNING » mais
   injoignable (`Failed to retrieve PID of executing child process`), ses hooks
   sortant en 127 ; `stop --force` et `delete --force` restaient bloqués et l'arrêt
   du démon s'est figé en `deactivating`. Il a fallu tuer le démon, démonter les
   résidus sous `/var/lib/incus` et réinitialiser.
2. **Un Spark garde le profil AppArmor produit à son démarrage.** Redémarrer le démon
   ne le régénère pas. Après toute montée de version, arrêter puis redémarrer chaque
   Spark, sans quoi le correctif ne s'applique pas.

Résidu à connaître : après une réinitialisation, l'interface `sparkbr0` survit dans
le noyau et empêche la recréation du réseau géré. La supprimer d'abord :
`ip link delete sparkbr0`.

## 2. Prérequis humains

L'accès SSH est obtenu : ce prérequis est levé.

La disposition du stockage est **tranchée** (SPK-28, OP-01 close) : ce prérequis
est levé lui aussi. Reste à choisir, pour une machine neuve, laquelle des deux
dispositions du DAT §8.5 elle emploiera — le README dit comment obtenir l'une ou
l'autre.

1. Confirmer que le serveur est bien dédié à cet usage et qu'aucune donnée
   existante ne doit y être préservée. La création du pool est destructive pour les
   périphériques qu'elle consomme — `scripts/creer-pool.sh` refuse d'ailleurs
   d'écrire sur un périphérique non vide, et montre ce qu'il y a trouvé.

2. Décider des domaines qui pointeront vers la machine, avant toute configuration
   de Caddy : l'émission automatique de certificats suppose des enregistrements DNS
   déjà résolus.

## 2 bis. Sauvegarder le registre

```bash
sudo /opt/sparkd/venv/bin/python -m sparkd.sauvegarde /var/backups/sparkd
```

À exécuter **avant toute migration** et avant toute opération de cette liste. Le
registre est le seul état que le produit ne sait pas reconstruire : les cellules
vivent dans Incus, la configuration dans `scripts/install-serveur.sh`, mais la
correspondance Spark ↔ quotas ↔ routes ↔ clés n'existe nulle part ailleurs.

Ne copiez pas le fichier à la main : il est en WAL, et une copie perd en silence
ce qui n'a pas encore été reversé (`docs/CONTINGENCE.md` §2.2).

## 2 ter. Le lot prêt à déployer (relevé le 2026-12-01)

**Déploiement annoncé le 2026-12-02 par le responsable** (« c'est déployé », sur `spark-experiment`). **Les trois relevés qu'il attendait ont été faits sur `spark-experiment` par l'agent le 2026-12-23**, en lecture seule :
- le préflight : 28 contrôles, 0 bloquant ;
- `egress.reconcile` au journal pour les 9 cellules, le 2026-12-02 entre 02:46:52Z et 02:46:56Z, au passage des migrations 032 et 033 ;
- trois analyses complètes du minuteur, les 6, 13 et 20 décembre.

Le lot est donc en place sur `spark-experiment`. Seules les opérations dont l'état le dit ont vu leur « Vérifier » joué : un « Vérifier » qui écrit sur un Spark de locataire (variable de test, amorçage, port 587) attend une instruction du responsable (`CLAUDE.md` §9). Le `CHANGELOG.md` garde ce lot sous « Non publié » jusqu'à ce que le responsable le déclare publié (§6).

**Build installée, relevée le 2026-12-23** par l'agent, en lecture seule (`/opt/sparkd/build.json` et `/healthz` sur chaque Forge, table `schema_migration` du registre ouverte en lecture seule) :
- `spark-experiment` porte `sparkd` **`b61ee3f62`**, installée le 2026-12-21T16:38:33Z. Les migrations 034 et 035 y sont passées à 16:38:37Z. Elle porte SPK-211, SPK-213 à SPK-216 (OP-68 à OP-72) ; SPK-217 n'y est qu'une spécification, sans code. `ed6dd93`, la build de `spark-010`, porte les mêmes unités. Incus 7.7, miroir `spark` ONLINE sur `sda5` et `sdb5`, RAID `md0` et `md1` complets ;
- `spark-010` porte **`ed6dd93`**, installée le 2026-12-21T01:46Z, sans changement depuis le relevé du 2026-12-21 (tables des migrations 034 et 035). Préflight relu : 28 contrôles, 0 bloquant, les trois SEC-ANALYSE verts.

Sur `spark-010`, seule OP-70 a été vérifiée (son état, ci-dessous) ; les « Vérifier » des autres opérations n'y ont pas été joués.

**Cible : `spark-experiment` d'abord** (décision du responsable, 2026-12-01), `spark-010` ensuite. **Le lot est le code de `5b750f9`** : les commits qui le suivent ne touchent que la documentation, les épreuves du banc et leurs
captures — le bloc « Code déployé » de la console propose la tête de `main` tant qu'elle est publiée. Il couvre **OP-30 à OP-64** d'un seul geste : une mise à jour de `sparkd` et le redémarrage de la console du poste.

**Ce qui a été prouvé sur ce lot** (aucune de ces preuves n'est une preuve sur une Forge réelle) :
- `make sparkd-test` : 3101 verts · suite de la console : 2205 verts · `make contract-check` vert · campagne E2E : 174 sur 174 ;
- le banc complet de `HEAD` (`make forge-vm`, Forge du cloud-init, redémarrage réel de la machine) : vert, 241 s ;
- **la répétition du déploiement** (`repetition-deploiement`, DAT §51.6) : la machine porte le `sparkd` de la baseline de production (`a003ac285`, schéma 22), un locataire réel (il tourne, sa route est servie par Caddy, une variable
  et un secret, une note, une clé, un instantané) et un Spark sans cellule créé par la console ; **« Mettre à jour sparkd »**, dans le bloc « Code déployé » — le geste ci-dessous —, rend « Mise à jour prouvée » en une
  trentaine de secondes ; les migrations 023 à 033 passent sur ce registre peuplé (schéma 22 → 33) ; le locataire retrouve tout ; il est filtré sans geste (`egress.reconcile` au journal) ; le préflight n'a aucun bloquant ;
  la fenêtre du locataire et ses 12 facettes s'ouvrent sans erreur du navigateur ; puis **« Revenir à la build précédente » rétablit le registre sauvegardé juste avant** (schéma 22, locataire intact) ;
- les épreuves du banc **rejouées à HEAD le 2026-12-01** : `fumee-fenetre-spark`, `spk195-sortie` (la mise à jour d'une Forge qui portait déjà un Spark), `spk182-rattrapage`, `spk193-produit`, `spk198-analyse` (analyse complète, 21 min), puis `spk199-securite` et `spk200-quarantaine` **sur une machine fraîche** — elles supposent « une Forge jamais analysée » et rougissent si elles suivent `spk198-analyse` dans le même démarrage.

**Le geste** (par le responsable, `CLAUDE.md` §9) : 1. `git pull` sur le poste, puis redémarrer la console locale ; 2. relever le préflight avant (`sudo /opt/sparkd/venv/bin/python -m sparkd.preflight`) ; 3. onglet Forge, bloc
« Code déployé », **« Mettre à jour sparkd »** (la sauvegarde du registre est la première phase) ; 4. **rejouer l'amorce** (`sudo /opt/spark-amorce.sh`) pour les paquets d'analyse (OP-64) ; 5. les « Vérifier » de chaque OP ci-dessous.

**Ce qu'on doit lire au préflight avant le rejeu de l'amorce** (relevé par la répétition) : 24 contrôles, **0 bloquant**, `SEC-ANALYSE-OUTILS` en note (les outils ne sont pas installés) et `SEC-ANALYSE-SIGNATURES` non mesuré. Après le rejeu, tout est vert.

**Ce que la répétition ne prouve PAS**, et que seul le déploiement prouvera — donc ce qui garde les unités du lot en `[~]` : les vrais volumes et le vrai parc, ses Sparks rootless et Docker ;
un S3 réel (OP-54 à OP-62) ; les certificats réels de Caddy ; le `sudo` sans invite du compte SSH de la console (la quarantaine, SPK-200) ; ce que les Sparks
du parc joignaient hors 22, 80, 443 et ICMP (OP-63 : la coupure est acceptée, DAT §78.3). Le retour arrière rétablit le registre et le code, **pas** les ACL d'Incus posées sur les cellules (OP-63, « Retour arrière »).
**Ce que le déploiement a prouvé** (relevé du 2026-12-23) : les deux Forges tournent sur Incus 7.7 (`spark-experiment`) et 7.8 (`spark-010`) ; l'analyse complète passe sur un vrai disque (1 h 40 le 6 décembre sur `spark-experiment`, trois complètes sur chaque Forge).

## 3. Opérations en attente

### OP-72 · L'amorçage pose `git` : `sparkd` (SPK-216)

```
État          : CODE EN PLACE sur spark-experiment depuis le 2026-12-21 (sparkd b61ee3f62). Relu par l'agent le 2026-12-23 :
                le briefing des cellules redaction-devis et crm porte la ligne « git : présent après l'amorçage… ».
                La « Vérification » ci-dessous (amorcer un Spark Debian 13) n'est PAS jouée : elle écrit dans une cellule.
                Code en place aussi sur spark-010 (ed6dd93 suit ef670a6), « Vérification » non jouée. Indépendante des autres opérations.
Quoi          : `git` devient un élément du relevé d'amorçage (DAT §42.15) : détecté par `git --version`, posé
                s'il manque depuis les paquets de la distribution, sur toutes les familles servies sauf Gentoo ;
                la capacité `git` dans le catalogue ; une ligne de définition dans le briefing et le dossier.
Migration     : AUCUNE.
À redéployer  : sparkd. La console n'a pas changé : elle rend les lignes que sparkd lui donne.
Variables     : AUCUNE.
Effet visible : un Spark déjà amorcé dont l'image n'a pas `git` montre une ligne « git — absent » au prochain
                relevé, et son amorçage n'est plus dit complet. Rien n'est posé tant qu'on n'amorce pas.
Vérification  : sur un Spark Debian 13 (l'image Incus ne porte pas `git`, à confirmer au relevé) :
                « Relever l'état » → ligne git « absent » ; « Amorcer ce Spark » → ligne git « installé » avec sa
                version, et seuls `git` (et les clés si le registre les réécrit) sont rejoués — aucune commande
                Docker ; puis, dans la cellule : git --version. Sur un Spark Ubuntu 26.04 (`app-lumissoly`), la
                ligne doit dire « en place » sans rien poser : l'image Incus d'Ubuntu porte `git`.
Retour arrière: redéployer le sparkd précédent ; un `git` déjà posé reste dans la cellule, sans effet.
Risques       : les gabarits ont été mesurés dans des images de CONTENEUR des distributions, pas dans des cellules
                Incus ; une famille dont la pose échouerait sur la Forge rend « échoué » sur la ligne git, avec les
                dernières lignes de l'erreur (DAT §42.9.7), sans toucher aux autres éléments déjà posés.
```

### OP-71 · Le repère « À recréer » et la recréation dans le même flux — `sparkd` (migration 035) et la console (SPK-211)

```
État          : CODE ET MIGRATION 035 EN PLACE sur spark-experiment depuis le 2026-12-21 (sparkd b61ee3f62, 035 passée à
                16:38:37Z). Relu par l'agent le 2026-12-23 : env_delivery porte 18 lignes (9 cellules, 2 fichiers) ; le prérequis
                est rempli sur redaction-devis (Docker Compose v5.5.1, `config --no-env-resolution` présent). La « Vérification »
                ci-dessous n'est PAS jouée : elle pose une variable sur un Spark de locataire. Sur spark-010, le code et la 035
                sont en place depuis ed6dd93, « Vérification » non jouée. Indépendante des autres opérations, mais la
                migration 035 suit la 034 (OP-70) : un registre ne s'applique pas de 035 sans 034.
Quoi          : la table env_delivery (migration 035) ; `sparkd` y retient, à chaque dépôt d'environnement réussi,
                l'empreinte HMAC du contenu de /etc/spark/env et /run/spark/secrets, et date leur changement réel ;
                GET /v1/sparks/{nom} rend `env_delivery` (chemins et changed_at, jamais l'empreinte). La console
                marque « À recréer » les conteneurs dont le env_file: lit un fichier changé après leur création,
                et offre de les recréer depuis l'onglet Docker, l'avis d'écriture, l'acceptation et l'import
                (DAT §43.7 bis).
Migration     : 035_env_delivery — crée une table vide ; aucune donnée transformée. Les lignes naissent au premier
                dépôt, SANS instant : le veilleur des démarrages dépose dans chaque cellule en marche au démarrage de
                sparkd. Aucun conteneur n'est donc marqué au déploiement ; un conteneur déjà périmé ce jour-là le sera
                au premier changement suivant de son fichier (DAT §43.7 bis.2).
                Retour arrière : le `down` supprime la table ; seul le repère est perdu.
À redéployer  : sparkd, PUIS la console du poste. Une console à jour face à un sparkd d'avant : chaque conteneur qui
                lit l'environnement est dit « environnement non vérifié », jamais « à jour ».
Prérequis     : Compose dans chaque cellule doit accepter `config --no-env-resolution` (mesuré sur v5.8.1 au poste).
                ACTION HUMAINE de vérification, en lecture seule, sur une cellule de la Forge :
                  docker compose version ; docker compose config --help | grep no-env-resolution
                Un Compose qui la refuse rend le repère « environnement non vérifié » pour ce projet.
Variables     : AUCUNE. Le doublon d'épreuve SPARK_DOCKER_COMMAND gagne deux clés (config, creations), ignorées sans
                SPARK_EPREUVE=1.
Vérification  : ouvrir l'onglet Docker d'un Spark en marche (aucun repère attendu au déploiement) ; poser une
                variable de test dans l'onglet Environnement → l'avis nomme les conteneurs qui lisent /etc/spark/env ;
                l'onglet Docker les marque « À recréer » ; les retirer puis retirer la variable de test.
Risques       : Recréer supprime le conteneur (ce qu'il avait écrit hors de ses volumes est perdu) — le geste reste
                confirmé, et la case de l'acceptation se décoche.
```

### OP-70 · Un domaine tenu ailleurs : la route porte son ancre DNS — `sparkd` (migration 034) et la console (SPK-214)

```
État          : APPLIQUÉ le 2026-12-21 sur spark-010 (sparkd ed6dd93, installé à 01:46Z), avec la conversion de
                Lumissoly ci-dessous, faite le même jour sur instruction du responsable, à l'écran de la console :
                étape 1 confirmée par la session du projet Lumissoly (clients Keycloak, environnement du Spark, dépôt)
                et par le responsable (webhook Stripe et toute autre adresse : app|oauth.lumissoly.com) ; oauth puis
                app ; « Vérifier » ci-dessous lu en entier, conforme. APPLIQUÉ sur spark-experiment le 2026-12-21 (sparkd
                b61ee3f62, migration 034 passée à 16:38:37Z) : relu par l'agent le 2026-12-23, la colonne dns_anchor existe et
                aucune route n'y porte d'ancre ; la conversion ne visait que Lumissoly, sur spark-010.
Quoi          : la colonne ingress_route.dns_anchor (migration 034) ; POST/PATCH /v1/ingress acceptent dns_anchor,
                /v1/ingress/match rend `via` ; la console lit le côté propriétaire d'un domaine hors du compte aux
                serveurs qui font autorité, propose l'ancre dans « Ajouter une route », dit un verdict par route
                externe, et l'inventaire DNS tient une ancre pour servie (DAT §82).
Migration     : 034_ancre_dns — ajoute une colonne NULL et un index unique ; aucune donnée transformée.
                Retour arrière : le `down` retire la colonne ; les enregistrements d'ancre restent dans les zones, et
                l'inventaire les range alors parmi les noms qu'aucune route ne sert (ne pas les retirer : ils font
                marcher le domaine du client).
À redéployer  : sparkd (« Mettre à jour sparkd », la sauvegarde du registre est la première phase), PUIS la console
                du poste. Une console à jour face à un sparkd d'avant : POST /v1/ingress ignore dns_anchor — la route
                naît « sans ancre », sans casse.
Variables     : AUCUNE en exploitation. SPARK_DNS_RESOLVER est un doublon d'épreuve, ignoré sans SPARK_EPREUVE=1.
Réseau        : le poste de la console interroge désormais le DNS public (UDP/TCP 53) pour les routes externes :
                ses résolveurs, puis les serveurs qui font autorité pour la zone du client.
Après le déploiement — la conversion de Lumissoly (DAT §82.10), pour app puis oauth :
                1. ACTION HUMAINE : vérifier que rien n'emploie *.lumissoly.customers.lelabs.tech directement —
                   adresses de retour déclarées chez le fournisseur OAuth, configuration de l'application ;
                2. retirer la route app.lumissoly.customers.lelabs.tech (le trafic de app.lumissoly.com n'en dépend pas) ;
                3. « Rattacher une ancre » sur app.lumissoly.com : zone lelabs.tech, libellé app.lumissoly.customers ;
                4. « Revérifier ».
Vérifier      : onglet Routes de app-lumissoly : deux lignes, app.lumissoly.com et oauth.lumissoly.com, chacune
                « CNAME → ancre » avec « Ancre DNS : … » en texte (aucun lien) ; Forge → DNS : les deux A de
                lelabs.tech en « Ancre de … », sans case ; https://app.lumissoly.com répond comme avant.
Risques       : étape 2 si une adresse de retour OAuth vise encore le nom interne — d'où l'étape 1. Le certificat
                déjà émis pour le nom interne reste dans le stockage de Caddy jusqu'à expiration, sans effet.
```

### OP-69 · Le briefing dit qu'un SLA peut être programmé, et ce qu'un instantané capture : `sparkd` (SPK-215)

```
État          : CODE EN PLACE sur spark-experiment depuis le 2026-12-21 (sparkd b61ee3f62) et sur spark-010 depuis ed6dd93.
                Relu par l'agent le 2026-12-23 dans les cellules redaction-devis et crm (briefings réécrits au démarrage de
                sparkd, 16:38Z) : « Un SLA peut être programmé… ». Ces deux Spark ont un SLA : la phrase « Aucun SLA : … » d'un
                Spark sans SLA n'est PAS relue. Indépendante des autres opérations.
Quoi          : la section « Instantanés » du briefing (/etc/spark/BRIEFING.md) et du dossier (§7 bis) dit, avec ou sans SLA,
                ce qu'une prise capture (toute la cellule en un seul instant, sans cohérence applicative), qu'un SLA peut être
                programmé et ses bornes, que la personne le règle (console ou PUT /v1/sparks/<nom>/sla) et que la cellule ne peut
                que le demander, l'instantané manuel et la restauration (DAT §44.12 bis). briefing.json gagne
                snapshots.whole_cell et snapshots.limits.
Migration     : AUCUNE. Retour arrière : le code seul.
À redéployer  : sparkd seul. La console montre le texte que sparkd rend : rien à redéployer de son côté.
Variables     : AUCUNE.
Après le déploiement : le dossier montré par la console est le nouveau dès l'ouverture du Spark (il est composé à la
                lecture). Le fichier DANS la cellule, lui, n'est réécrit qu'au prochain geste qui la projette (SLA, sonde,
                variable, amorçage…) : sparkd ne réécrit pas les briefings du parc à son démarrage. Pour le Spark de la
                vérification, un geste suffit — par exemple programmer puis retirer un SLA, ce qui ne supprime aucun instantané.
Vérifier      : sur un Spark amorcé sans SLA, après un tel geste, `cat /etc/spark/BRIEFING.md` dans la cellule : la section « Instantanés » commence
                par « Aucun SLA : rien ne prend d'instantané automatique de ce Spark. Un SLA peut être programmé… » ; le dossier,
                déplié dans la console, dit de même.
Risques       : aucun sur les données : du texte seulement.
```

### OP-68 · L'amorçage rootless remet au compte l'identité créée avant lui : `sparkd` et la console (SPK-213)

```
État          : CODE EN PLACE sur spark-experiment depuis le 2026-12-21 (sparkd b61ee3f62) et sur spark-010 depuis ed6dd93.
                Relu par l'agent le 2026-12-23 : le briefing de redaction-devis et de crm nomme l'identité de spark-docker et sa
                remise par l'amorçage. Le « Vérifier » ci-dessous n'est PAS joué : il amorce un Spark. Indépendante des autres
                opérations.
Quoi          : à chaque amorçage dont le relevé final dit rootless, sparkd remet au compte spark-docker la paire que root porte
                (même clé, même empreinte), si et seulement si le compte n'en a aucune ; jamais de génération ni de remplacement
                (DAT §17.7). Compte rendu : ligne « identité SSH du compte rootless », sort « repris » ; journal : spark.bootstrap
                (items `identite`) et spark.identity.create (`by: bootstrap`). GET /v1/sparks/{name}/identity rend `account_settled`.
                Le briefing et le dossier de l'agent nomment l'identité et le compte sous lequel cloner.
Migration     : AUCUNE. Retour arrière : le code seul. Une clé déjà remise reste chez le compte (copie, celle de root intacte).
À redéployer  : sparkd ET la console. La console d'avant n'affiche pas le sort « repris » (la ligne apparaît sans son badge) ;
                la console de maintenant face à un sparkd d'avant ne dit rien du compte non fixé (champ absent : elle se tait).
Variables     : AUCUNE.
Après le déploiement : tout Spark rootless dont l'identité est restée sous /root (constaté le 2026-12-19 sur un Spark neuf de
                production) se répare en rejouant « Amorcer ce Spark » en rootless depuis la console : rien n'est réinstallé, la clé
                est remise. « Créer l'identité » donne le même résultat. Rien à changer chez GitHub.
Vérifier      : sur ce Spark, le compte rendu porte « identité SSH du compte rootless — repris » avec l'empreinte déjà posée chez
                GitHub ; l'onglet Clés montre /home/spark-docker/.ssh/id_ed25519 et la même empreinte ; sous spark-docker,
                `ssh -T git@github.com` répond « successfully authenticated ».
Risques       : aucun sur les données. La copie de root reste valide chez le tiers : la retirer de GitHub n'est utile qu'après
                un « Remplacer… ».
```

### OP-67 · La clé d'hôte d'un Spark retenue sous son identifiant : `sparkd` et la console (SPK-212)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Indépendante des autres opérations.
Quoi          : toute connexion SSH vers un Spark composée par le produit porte `-o HostKeyAlias=spark-<id>` (DAT §81) : les commandes
                de la section Accès et du dossier de déploiement, le fragment `ssh_config` (`HostKeyAlias spark-<id>`), et les connexions
                que la console lance (sonde, terminal, terminal de conteneur, onglet Docker, gestes Docker, sondage du shell).
Migration     : AUCUNE. Retour arrière : le code seul (sparkd et la console).
À redéployer  : sparkd (les commandes et le fragment) ET la console (ses propres connexions). L'un sans l'autre fonctionne, mais une clé
                apprise par la console ne servirait pas à la commande copiée, et inversement.
Variables     : AUCUNE.
Effet à connaître : chaque Spark est RÉAPPRIS une fois sous son alias — la console l'accepte d'elle-même (`accept-new`), un humain reçoit
                l'invite ordinaire d'OpenSSH (DAT §81.6). Les anciennes lignes `10.77.0.x` du `known_hosts` du poste ne servent plus ; la
                console n'y touche pas (`ssh-keygen -R 10.77.0.x` pour les retirer, manuel M6).
Vérifier      : depuis la console, ouvrir l'onglet Docker de `redaction-devis` (spark-experiment), puis celui de `magiline-dev-demo` (spark-010),
                les deux portant 10.77.0.17 : aucun « La clé d'hôte SSH de ce Spark a changé ». La section Accès montre
                `ssh -o HostKeyAlias=spark-<id> -J … root@10.77.0.17` ; collée dans un terminal du poste, elle entre dans chacun des deux.
Risques       : la première confiance, une fois par Spark (DAT §81.6). Aucun sur les données.
```

### OP-66 · La détection d'intrusions : Suricata et CrowdSec, sans partage, sans videur actif (SPK-204)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. MESURÉE sur la machine du banc (Ubuntu 26.04) ; PAS sur une Forge réelle, ni sur Ubuntu 24.04 (Suricata y est une autre version).
Avant         : **le responsable recoupe l'empreinte de la clé du dépôt de CrowdSec** — `6A89E3C2303A901A889971D3376ED5326E93CD0C` — avec la documentation de CrowdSec. Elle a été relevée par TLS sur le dépôt lui-même
                (DAT §80.14, décision 2) : cela prouve que c'est celle qu'il sert, pas qu'elle est la bonne.
Quoi          : les paquets `suricata`, `suricata-update` (Ubuntu), `crowdsec` et `crowdsec-firewall-bouncer-nftables` (dépôt amont, suite `any`), sans leurs recommandations ; l'unité de Suricata (drop-in
                `/etc/systemd/system/suricata.service.d/spark.conf`, interface de la route par défaut) ; `/etc/crowdsec/config.yaml.local` (aucun partage) ; `spark-ids-maj.service` et `.timer` ; les contrôles de préflight SEC-IDS-*.
Migration     : AUCUNE. Retour arrière : `systemctl disable --now spark-ids-maj.timer suricata crowdsec`, `apt-get remove --purge suricata suricata-update crowdsec crowdsec-firewall-bouncer-nftables`, puis
                supprimer `/etc/apt/sources.list.d/crowdsec.sources`, `/etc/apt/keyrings/crowdsec.asc` et le drop-in.
À redéployer  : sparkd (la mise à jour de la console), **puis rejouer l'amorce** (`sudo /opt/spark-amorce.sh`), qui pose les paquets : une mise à jour de sparkd seule n'installe rien (le préflight le dit : SEC-IDS-OUTILS).
Variables     : AUCUNE.
Effet à connaître : **+ 620 Mio de mémoire résidente** (Suricata 467 Mio avec 53 625 règles, CrowdSec 176 Mio) ; une Forge à mémoire serrée le sentira. La Forge joint `rules.emergingthreats.net` (46 Mio de règles, chaque nuit),
                `packagecloud.io` (le dépôt) et le hub de CrowdSec. **Aucun port n'est ouvert** (CrowdSec n'écoute que sur 127.0.0.1:8080 et :6060). **Aucun contact avec le service central de CrowdSec** : la Forge n'y est pas enrôlée
                (réponse `debconf` `crowdsec/capi=false`) et le partage est coupé en ceinture. **Rien n'est encore bloqué** : le videur est installé mais désactivé (SPK-206), Suricata alerte sans couper.
Vérifier      : `sudo python -m sparkd.preflight` : SEC-IDS-OUTILS, SEC-IDS-SERVICES, SEC-IDS-REGLES, SEC-IDS-PARTAGE verts ; `sudo wc -c /etc/crowdsec/online_api_credentials.yaml` rend 0 ;
                `systemctl is-enabled crowdsec-firewall-bouncer` rend `disabled` ; `sudo nft list tables` ne montre aucune table `crowdsec` ; `systemctl list-timers spark-ids-maj.timer` donne une échéance.
Risques       : **une Forge DÉJÀ enrôlée** (un CrowdSec posé à la main avant) n'est pas désenrôlée : le préflight le dit (SEC-IDS-PARTAGE) et le partage y est coupé par `config.yaml.local` ; Suricata sur Ubuntu 24.04 n'est pas mesuré ;
                la suite `any` du dépôt amont n'est pas celle d'une distribution : une version incompatible avec la distribution de la Forge se verrait à l'installation, jamais en silence.
```

### OP-65 · Modifier le socle de sortie de la Forge : `sparkd` et la console (SPK-196, tranche A : le serveur)

```
État          : EN ATTENTE — APRÈS OP-63 (le socle et ses ACL doivent exister). Le serveur ET l'écran (l'onglet « Sortie » de la Forge) sont codés. Mesuré sur Incus 7.7 (banc, `spk196-socle`, M6 : une cellule en marche, sans redémarrage) ; PAS sur la Forge (documentée en Incus 7.4).
Quoi          : `POST /v1/forge/egress`, `POST /v1/forge/egress/validate`, `DELETE /v1/forge/egress/{id}` ; `GET /v1/forge/egress` rend en plus `sparks` ; l'audit `egress.socle.add` et `egress.socle.remove` ;
                le texte du dossier de chaque Spark dit que le socle se règle à la console ; l'onglet « Sortie » de l'écran Forge.
Migration     : AUCUNE (la table `egress_rule` porte déjà `scope = 'forge'`, DAT §78.5). Retour arrière : le code seul ; les règles posées au socle restent au registre et dans l'ACL `spark-socle`.
À redéployer  : sparkd ET la console (l'onglet « Sortie » de la Forge ; le lien de la facette d'un Spark).
Variables     : AUCUNE.
Effet à connaître : **ouvrir une sortie au socle l'ouvre à TOUS les Sparks filtrés**, et est refusé tant qu'un Spark filtré est protégé (423). Retirer une règle du socle coupe, sur chaque Spark filtré, ce qu'elle ouvrait : le geste ne l'empêche pas.
Vérifier      : onglet Forge → **Sortie** : les quatre règles d'origine et le compte des Sparks filtrés ; sur un Spark de TEST filtré, y ajouter `udp 123` puis `incus network acl show spark-socle` la montre, et la retirer la retire — **sans redémarrer la cellule** (la mesure M6, jouée sur le banc, jamais sur une Forge réelle).
Risques       : la propagation d'une ACL partagée à une cellule en marche est mesurée sur le banc (Incus 7.7) seulement ; la Forge est documentée en Incus 7.4. Une Forge qui garde un Spark protégé ne peut pas élargir son socle sans lever cette protection (423) : c'est voulu (DAT §78.16.2), et à confirmer par le responsable.
```

### OP-64 · Les analyses de sécurité de la Forge : outils, analyseur et minuteurs (SPK-198, première tranche)

```
État          : APPLIQUÉ sur spark-experiment, déployée le 2026-12-02. Vérifié par l'agent le 2026-12-23, en lecture seule :
                - au préflight, SEC-ANALYSE-OUTILS, SEC-ANALYSE-MINUTEURS et SEC-ANALYSE-SIGNATURES sont verts (signatures à 0,7 jour) ;
                - `systemctl list-timers` montre les deux échéances ; clamav-freshclam est actif ;
                - 23 rapports du minuteur, du 2026-12-02 au 2026-12-22, dont trois complets (la complète du 6 : 1 h 40) ;
                - 23 `forge.scan_result` au journal.
                Les 7 rapports en « détection » portent tous la ligne BPFDoor « processus disparu avant vérification », un faux positif
                mesuré (DAT §79.14, SPK-218). Ils ont envoyé 5 `forge.scan_detection` et 5 `forge.scan_clean`.
                Sur spark-010 : préflight relu (les trois SEC-ANALYSE verts) et 22 rapports sans détection ; le reste du « Vérifier »
                n'est pas joué. La quarantaine (sudo sans invite du compte de la console) n'est éprouvée sur aucune des deux Forges.
Quoi          : les paquets clamav, clamav-freshclam, chkrootkit, debsums (phase `dependencies`, avec `clamav-freshclam.service` activée) ; le module `sparkd.analyse` ;
                les unités `spark-analyse@.service`, `spark-analyse-rapide.timer` (chaque nuit 03:30), `spark-analyse-complete.timer` (dimanche 02:00) ; les rapports sous
                `/var/lib/spark-analyse/rapports/` (DAT §79.4 à §79.6) ; la lecture `GET /v1/forge/analyses` et `GET /v1/forge/analyses/{id}` ;
                les contrôles de préflight SEC-ANALYSE-OUTILS, SEC-ANALYSE-MINUTEURS, SEC-ANALYSE-SIGNATURES (avertissements).
Migration     : aucune.
À redéployer  : sparkd (bloc « Code déployé » ou `python -m sparkd.install`) : il pose et active les deux minuteurs, et accepte au journal
                l'action `forge.scan` de la console (SPK-199). La console, locale, se redémarre sur le poste pour offrir l'onglet « Sécurité ».
                Le fil `sparkd-analyses` (SPK-201) démarre avec sparkd : il alerte par le canal hors bande s'il est configuré (§47), et s'en passe sinon.
                La quarantaine (SPK-200) lance `/opt/sparkd/venv/bin/python -m sparkd.quarantaine` en sudo : le compte SSH de la console doit avoir sudo sans invite.
                PUIS rejouer l'amorce (`sudo /opt/spark-amorce.sh`) pour installer les quatre paquets : une mise à jour de sparkd seule ne les installe pas.
                Sur spark-010 et spark-experiment, les paquets ont déjà été installés à la main le 2026-12-01 ; le rejeu ne change alors que l'activation de clamav-freshclam.
Variables     : AUCUNE.
Effet à connaître : une analyse complète lit tout le disque de la Forge et des Sparks en service, en priorité basse, pendant plusieurs heures la nuit du dimanche ; jusqu'à 3 Gio de mémoire.
                Tant que les paquets manquent, chaque analyse rend un rapport `echec` (outil absent) : rien ne casse, mais rien n'est analysé.
Vérifier      : au préflight, SEC-ANALYSE-OUTILS, SEC-ANALYSE-MINUTEURS et SEC-ANALYSE-SIGNATURES verts (avant le rejeu de l'amorce, OUTILS est en avertissement et le dit) ;
                `systemctl list-timers 'spark-analyse*'` montre les deux échéances ; `sudo systemctl start spark-analyse@rapide.service` puis
                `sudo ls /var/lib/spark-analyse/rapports/` : un rapport `…-rapide.json`, statut `propre` (ou les détections à lire) ; `freshclam` actif (`systemctl is-active clamav-freshclam`).
Retour arrière: `systemctl disable --now spark-analyse-rapide.timer spark-analyse-complete.timer` ; les paquets peuvent rester. Les rapports se suppriment avec `/var/lib/spark-analyse`.
Risques       : durée d'une analyse complète : 20,9 min sur la machine du banc (102 429 fichiers) ; 100 min pour l'analyse manuelle de spark-experiment le 2026-12-01 (376 452 fichiers, 26,9 Gio, lxcfs non exclu) ;
                l'onglet, la quarantaine et l'alerte sont les unités suivantes (SPK-199 à SPK-201) ; d'ici là, un rapport se lit par `curl -s http://127.0.0.1:9876/v1/forge/analyses`.
```

### OP-63 · La sortie des Sparks : migration 032, ACL d'Incus, relevé avant le filtre (SPK-193)

```
État          : DÉPLOYÉE sur spark-experiment le 2026-12-02 (migrations 032 et 033 passées à 02:46:52Z, avec un `egress.reconcile` au journal
                pour chacune des 9 cellules). Relu par l'agent le 2026-12-23 : NET-SORTIE est « ok » au préflight (9 cellules à la sortie
                filtrée) ; `incus network acl list` montre `spark-socle` et neuf `spark-sortie-<id>` ; Incus 7.7. Le refus du port 587 sur un
                Spark de TEST n'est PAS joué, et les étapes 2 à 4 de la séquence (SPK-203) ne sont pas relues ici.
                Mesurée sur la machine d'épreuve (Incus 7.7 : M1 à M5 du DAT §78.6).
Quoi          : la migration 032 (table `egress_rule`, le socle TCP 22/80/443 + ICMP, colonne `spark.egress_filtered`) ; les ACL réseau d'Incus `spark-socle` et `spark-sortie-<id>` ;
                `GET /v1/forge/egress`, `GET|POST /v1/sparks/{nom}/egress`, `DELETE /v1/sparks/{nom}/egress/{id}`, `POST …/egress/validate`, `POST …/egress/filter` ;
                les méthodes `put_network_acl`, `delete_network_acl`, `unset_device_keys` du client Incus ; le contrôle de préflight NET-SORTIE ; la fiche de sauvegarde porte les règles du Spark.
Migration     : 032_sortie.sql, puis 033_sortie_parc.sql (SPK-202). **Tous les Sparks sont filtrés**, existants compris :
                au démarrage, sparkd attache le socle et l'ACL de chaque Spark à son eth0 (une entrée d'audit `egress.reconcile` par
                Spark rattrapé). Retour arrière : `downgrade` supprime la colonne et la table ; les ACL attachées restent dans Incus :
                les détacher par `incus config device unset <cellule> eth0 security.acls` (et les deux clés
                `security.acls.default.*`), puis `incus network acl delete`.
À redéployer  : sparkd ET la console (la facette « Sortie », SPK-195).
Variables     : AUCUNE.
Effet à connaître : **AU DÉPLOIEMENT, CHAQUE SPARK NE SORT PLUS QUE PAR 22, 80, 443 ET L'ICMP.** Ce qu'il joignait d'autre est
                refusé en une seconde environ (reject) jusqu'au temps 2 : la coupure est acceptée par le responsable
                (DAT §78.3, arbitrage 4).
Ordre         : spark-experiment D'ABORD (décision du responsable, 2026-12-01) : déploiement, rétablissement et vérification
                de ses Sparks ; spark-010 ensuite.
Séquence      : 1. déployer (le responsable) ; vérifier NET-SORTIE au préflight ;
                2. l'agent lit le contenu de chaque Spark et OUVRE les sorties qu'il emploie (SPK-203) ;
                3. l'agent déclare ces sorties dans le dépôt de chaque projet hébergé (SPK-203) ;
                4. le propriétaire relit la facette « Sortie » de chaque Spark.
Vérifier      : NET-SORTIE au préflight : AVERTISSEMENT qui nomme les Sparks non filtrés, OK quand tous le sont ; `incus network acl list` montre `spark-socle` ; sur un Spark de TEST filtré,
                `bash -c 'exec 3<>/dev/tcp/<hôte>/587'` est refusé, et une règle `tcp 587` l'ouvre.
Retour arrière: voir ci-dessus.
Risques       : l'import d'une archive dont l'`eth0` nomme une ACL absente n'a pas été joué sur Incus réel (le produit la pose avant l'import : DAT §78.15) ; un Spark filtré qui emploie un port
                que le relevé n'a pas vu (une tâche mensuelle) le perd jusqu'à ce qu'une règle l'ouvre.
```

### OP-62 · La récupération d'un Spark depuis la sauvegarde externe : migrations 030 et 031 (SPK-166, livraisons A, B et C)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, APRÈS OP-61. Éprouvée sur la pile de preuve (un vrai MinIO, le double d'Incus) ; PAS sur la Forge ni sur un Incus réel.
Quoi          : les migrations 030 (table `backup_recovery`) et 031 (table `backup_read_key`, la source d'une récupération) ; la console (l'écran de récupération, la section Clé : `POST /v1/backup/read-keys`) ; `POST /v1/backup/recover/preview` (les contrôles R1 à R11, rien d'écrit), `POST /v1/backup/recover` (le geste, `202`, un fil de fond),
                `GET /v1/backup/recoveries/{id}` ; la méthode `unset_instance_config` du client Incus ; le tri des instantanés du manifeste par ordre de création (`created_at, rowid`).
Migration     : 030_recuperation_sauvegarde.sql (une table, deux index), puis 031_cles_de_lecture.sql (une table `backup_read_key`, deux colonnes de source). Retour arrière : `downgrade` supprime les tables ; le S3 n'est pas touché (récupérer ne l'écrit jamais), les Sparks récupérés restent.
À redéployer  : sparkd ET la console (l'écran de récupération). Le seed (`--autre-forge`) ne vaut que pour le développement : rien à déployer.
Variables     : AUCUNE.
Effet à connaître : **UNE CLÉ DE LECTURE GARDÉE OUVRE LES ARCHIVES D'UNE AUTRE FORGE** : `backup.read_key` est notifié, il exige le mot de passe de garde, et `DELETE /v1/backup/read-keys/<id>` la retire. La clé saisie pour une récupération n'est jamais écrite.
                **RÉCUPÉRER CRÉE UN SPARK ET LUI RÉTABLIT SES CLÉS SSH** : le geste est journalisé et NOTIFIÉ (`backup.recover`, liste fermée du §47.2 : un canal d'alerte réglé le verra). Il télécharge
                l'export entier (plusieurs Gio : le lien et le disque de la Forge sont tenus ; le fournisseur peut facturer la sortie), n'écrit rien sur le S3, ne se lance pas pendant une génération,
                et rend le Spark ARRÊTÉ. **Elle rétablit aussi routes (Caddy est rechargé), ports publiés (devices Incus), adhésions aux réseaux privés et protection** — jamais en écrasant : un conflit est nommé et non rétabli.
Vérifier      : sur un Spark de TEST sauvegardé puis détruit : `POST /v1/backup/recover/preview` rend onze lignes et `ok: true` sans rien écrire ; `POST /v1/backup/recover` rend `202` ; `GET /v1/backup/recoveries/<id>`
                passe `terminee` ; le Spark revient `stopped`, ses instantanés retrouvent leurs coches (`GET /v1/sparks/<nom>/backup`). **À jouer aussi, c'est la preuve due : une COPIE à côté de l'original
                (`<nom>-recupere`) démarre** — `unset_instance_config` efface `volatile.eth0.hwaddr` et `cgroup.rebaser_raw_lxc` pose les cgroups sous le nouveau nom : éprouvé sur la machine virtuelle d'épreuve (Incus 7.6), **à rejouer sur la Forge de production**.
Retour arrière: voir ci-dessus. Un Spark à moitié récupéré (`error`) se supprime, puis la récupération se relance.
Risques       : une récupération depuis une autre Forge n'a été jouée que contre un MinIO local avec deux Forges de preuve (jamais deux vraies Forges ni un S3 réel) ; le remède de la MAC et la réécriture des cgroups du `raw.lxc` d'une copie (éprouvés sur la machine virtuelle d'épreuve en Incus 7.6, pas sur la Forge de production, documentée en Incus 7.4) ; le nettoyage des devices de l'instance importée (retrait des `pub-*`, `lnk-*` et NIC de réseaux privés, puis écriture de ceux du registre : `PUT` de l'instance) et la réécriture d'`ipv4.address` d'`eth0`,
                prouvés par la forme des requêtes ; le retrait des proxys et des NIC privés n'a pas été joué sur Incus réel (l'épreuve n'en porte aucun) ; l'export (plusieurs Gio) téléchargé en flux sans disque intermédiaire — un import long tient le lien ; les modes CPU à cœurs attribués (`dedicated`, `shared-pinned`) sont refusés. Corrige aussi l'application d'un Spark `shared-pinned` (500 sur la cellule du Spark lui-même).
```

### OP-61 · La restauration avec perte lève la garde par le volume (SPK-168)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Éprouvée par la FORME des requêtes ET sur un Incus 7.6 réel (machine virtuelle d'épreuve) ; pas sur la Forge de production.
Quoi          : « Restaurer en perdant ces instantanés » (SPK-13, DAT §26.5) pose `zfs.remove_snapshots` sur le VOLUME de l'instance, plus sur son périphérique `root` ; l'option est retirée ensuite.
Migration     : AUCUNE. Retour arrière : redéployer le code précédent (la restauration avec perte échouera alors de nouveau sur Incus 7.6).
À redéployer  : sparkd.
Variables     : AUCUNE.
Effet à connaître : la restauration SANS acceptation de la perte ne change pas. Si la garde ne peut pas être reposée après une restauration réussie, `sparkd` le dit (`zfs.remove_snapshots` reste posée sur le volume :
                la retirer à la main par `incus storage volume unset <pool> container/<nom> zfs.remove_snapshots`).
Vérifier      : sur un Spark de TEST à plusieurs instantanés, « Restaurer en perdant ces instantanés » aboutit ; `incus storage volume get <pool> container/<nom> zfs.remove_snapshots` ne rend rien ensuite.
Risques       : éprouvé sur Incus 7.6, non établi sur Incus 7.4 (version documentée de la Forge) : si l'API refuse la séquence, la restauration avec perte échoue comme avant (le refus par défaut, lui, reste intact).
                La restauration ne pose plus aucun marqueur `volatile.spark.restoring` sur l'instance : Incus 7.6 refuse une clé inconnue.
```

### OP-60 · La vérification en profondeur et les travaux de la sauvegarde externe : migration 029 (SPK-165, livraison C)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, APRÈS OP-59. Éprouvée sur la pile de preuve (contre un vrai MinIO) ; PAS sur la Forge.
Quoi          : la migration 029 (`backup_generation.deep_verified_at`, `deep_result`) ; `POST /v1/sparks/{nom}/backup/verify-deep` ; `GET /v1/backup/jobs`.
Migration     : 029_verification_profonde.sql (deux colonnes). Retour arrière : `downgrade` retire les colonnes ; le S3 n'est pas touché.
À redéployer  : sparkd.
Variables     : AUCUNE.
Effet à connaître : **UNE VÉRIFICATION EN PROFONDEUR TÉLÉCHARGE L'EXPORT ENTIER** (plusieurs Gio) : le lien de la Forge est tenu, le fournisseur peut facturer la sortie de données. Elle ne part
                que sur demande, une à la fois, jamais en même temps qu'une génération ; rien ne la déclenche seul. Elle n'écrit rien sur le S3.
Vérifier      : sur un Spark de TEST sauvegardé, `POST /v1/sparks/<nom>/backup/verify-deep` : `202` ; `GET /v1/backup/jobs` montre le travail ; puis `GET /v1/sparks/<nom>/backup` porte `deep_result.ok: true`.
Retour arrière: voir ci-dessus.
Risques       : le temps et le coût de sortie d'un export volumineux (non mesurés sur un S3 réel).
```

### OP-59 · L'inventaire de la sauvegarde externe : migration 028 (SPK-165, livraison B)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, APRÈS OP-58. Éprouvée sur la pile de preuve (contre un vrai MinIO) ; PAS sur la Forge.
Quoi          : la migration 028 (`backup_target.inventory`, `inventory_at` : le cache de l'inventaire) ; `GET/POST /v1/backup/inventory` ; la purge d'un export sans manifeste.
Migration     : 028_inventaire_sauvegarde.sql (deux colonnes). Retour arrière : `downgrade` retire les colonnes ; le S3 n'est pas touché, l'inventaire se relit.
À redéployer  : sparkd.
Variables     : AUCUNE.
Effet à connaître : `POST /v1/backup/inventory` LIT tout le bucket sous le préfixe de la destination (une pagination de `ListObjectsV2`, plus `forge.json` de chaque Forge) : sur un bucket qui
                grossit, c'est une lecture par ouverture de la fenêtre — sans mot de passe, sans écriture. Elle ne déchiffre rien.
Vérifier      : `POST /v1/backup/inventory` rend la Forge et ses Sparks avec `read_at` ; `GET` le rend sans requête (`cached: true`) ; arrêter le S3 : `POST` rend `502` avec la dernière lecture.
Retour arrière: voir ci-dessus.
Risques       : un bucket très volumineux rend la lecture lente (non mesuré : l'inventaire n'est pas paginé côté API en v1) ; un bucket partagé avec d'autres usages montre leurs objets sous le préfixe seulement.
```

### OP-58 · Le plafond de débit réglable et la purge d'une sauvegarde externe (SPK-165, livraison A)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, APRÈS OP-57. Éprouvée sur la pile de preuve (contre un vrai MinIO) ; PAS sur la Forge.
Quoi          : `PUT /v1/backup/target/settings` (le plafond de débit de l'envoi, 0 = illimité) ; `POST /v1/backup/purge` (une génération, ou toutes celles d'un Spark).
Migration     : AUCUNE. Retour arrière : redéployer le code précédent ; une purge déjà jouée ne se défait pas (voir ci-dessous).
À redéployer  : sparkd.
Variables     : AUCUNE.
Effet à connaître : **LA PURGE DÉTRUIT DES POINTS DE REPRISE SUR LE S3** : le manifeste, puis l'export, de chaque génération visée. Elle exige le mot de passe de garde ET la frappe du nom du Spark
                (appliqués par le serveur), ne vise que les générations de CETTE Forge, refuse une génération en cours, et notifie (`backup.purge`). Rien ne la déclenche seul. Le plafond
                de débit vaut dès la génération suivante.
Vérifier      : sur un Spark de TEST sauvegardé, `POST /v1/backup/purge` sans mot de passe : `403` ; avec le mot de passe et un mauvais nom : `422` ; l'un et l'autre refus laissent le bucket intact (lister le préfixe).
Retour arrière: une purge ne se défait pas : seule une nouvelle génération (« Sauvegarder maintenant ») recrée un point de reprise.
Risques       : la destruction elle-même ; une génération purgée dont l'export ne peut être supprimé laisse un objet orphelin (rapporté, `orphans`).
```

### OP-57 · Les marques de sauvegarde et « Vérifier » une génération (SPK-164, livraison A)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, APRÈS OP-56. Éprouvée sur la pile de preuve (contre un vrai MinIO) ; PAS sur la Forge.
Quoi          : `GET /v1/sparks/{nom}/backup` rend, pour chaque instantané, sa marque (`sauvegarde` / `non_sauvegarde` / `en_cours` / `destination_en_panne`) et son détail, la
                destination (état, visible), la génération courante et, pendant l'envoi, les octets envoyés ; `POST /v1/sparks/{nom}/backup/verify` relit le manifeste et la taille
                de l'objet d'export ; la réponse d'une DESTRUCTION porte `last_backup` (la dernière génération validée du Spark détruit, ou `null`).
Migration     : AUCUNE. Retour arrière : redéployer le code précédent ; rien n'est écrit au registre ni au S3 par ces ajouts.
À redéployer  : sparkd (et la console, livraison B).
Variables     : AUCUNE.
Effet à connaître : « Vérifier » LIT le S3 (deux requêtes : le manifeste, la taille de l'export) ; c'est une lecture sans mot de passe, journalisée `backup.verify`, qui ne notifie pas.
                La réponse de `POST /v1/sparks/{nom}/delete` gagne une clé : un client qui comparait la réponse entière à `{"deleted": nom}` doit être adapté.
Vérifier      : sur un Spark de TEST déjà sauvegardé, `POST /v1/sparks/<nom>/backup/verify` rend `ok: true` et cinq lignes ; supprimer l'objet d'export au S3 (compte de TEST) : `ok: false`,
                cause `export_absent`.
Risques       : aucun nouveau ; la lecture du S3 est de deux requêtes.
```

### OP-56 · Sauvegarder d'office, et prévenir : la file de la sauvegarde externe, migration 027, les alertes de panne (SPK-163, livraisons A et B)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, APRÈS OP-54 et OP-55. Éprouvée sur la pile de preuve (contre un vrai MinIO) ; PAS sur la Forge.
Quoi          : la migration 027 (`backup_job`, une demande de génération ouverte par Spark au plus) ; la file qui décide de qui est sauvegardé et quand ; les
                déclencheurs ; la reprise ; `POST /v1/sparks/{nom}/backup/retry` ; (livraison B) `backup.degraded` / `backup.healed` : le propriétaire est prévenu,
                par les canaux d'alerte configurés, quand la destination tombe (sonde, ou trois échecs d'envoi consécutifs), quand elle se rétablit, et toutes les 24 h
                tant que la panne dure. Aucune migration de plus.
Migration     : 027_file_sauvegarde.sql. Retour arrière : supprime la file ; les générations déjà produites et le S3 ne sont pas touchés.
À redéployer  : sparkd.
Variables     : AUCUNE.
Effet à connaître : **CHANGE CE QUE FAIT LA FORGE.** Jusqu'ici, rien ne partait sans qu'on le demande. Désormais, DÈS QUE la destination est `saine` (clé confirmée),
                chaque instantané — manuel ou du SLA — déclenche, 10 minutes plus tard, un EXPORT COMPLET du Spark vers le S3 : il lit le disque, tient le lien de la Forge, et
                Incus écrit d'abord l'archive SUR LA RACINE (`storage.backups_volume` à décider AVANT, OP-55). Une destination configurée mais NON finalisée n'envoie rien.
                Pour que rien ne parte : ne pas finaliser la clé, ou désactiver la destination. Livraison B : **une destination dégradée continue de recevoir des générations**
                (c'est l'envoi qui aboutit qui la rétablit) ; sans canal d'alerte actif, la panne ne se dit que dans la console (l'onglet le signale).
Vérifier      : sur UN Spark de TEST, créer un instantané : 10 minutes plus tard `GET /v1/sparks/<nom>/backup` montre une génération `validee` et `à jour` ; couper la destination :
                la demande suivante échoue puis est reprise à 5 min, 15 min, 1 h ; après trois échecs d'envoi de suite (tous Sparks), `GET /v1/backup/target` dit `degradee`, cause `generations`, et
                UN message `backup.degraded` part sur chaque canal ; relancer le S3 : la reprise aboutit, `saine`, UN message `backup.healed`.
Retour arrière: désactiver la destination (plus aucune génération ne part), ou `downgrade` de la 027 puis redéployer le code précédent.
Risques       : la charge d'un export sur les disques et le lien d'une Forge qui héberge de vrais Sparks (mesuré indicatif sur disques virtuels seulement, SPK-160 critère (c)) ;
                la place sur la racine.
```

### OP-55 · Les générations de la sauvegarde externe : migration 026, export Incus, routes et fil (SPK-162, livraisons A et B)

```
État          : EN ATTENTE — à jouer sur instruction du responsable, avec OP-54 (qui doit la précéder). Éprouvée sur la pile de preuve.
Quoi          : la migration 026 (`backup_generation`, `backup_generation_snapshot`, sans clé étrangère vers `spark`, au plus une génération
                `en_cours` par index unique partiel) ; `export_instance` / `import_instance` dans le client Incus RÉEL (jamais éprouvé contre un vrai
                Incus : seulement la forme de ses requêtes) ; `POST/GET /v1/sparks/{nom}/backup` ; un fil de plus dans `sparkd` (`Generateur`,
                connexion propre). Une génération produit un export CHIFFRÉ sur le S3 de la destination (OP-54) : un export et un manifeste, par Spark.
Migration     : 026_generations_sauvegarde.sql. Retour arrière : supprime les deux tables ; le S3 n'est pas touché.
À redéployer  : sparkd.
Variables     : AUCUNE.
Effet à connaître : rien ne part automatiquement : une génération se DEMANDE (`POST /v1/sparks/<nom>/backup`). Un export lit le disque du Spark et tient
                le lien de la Forge ; Incus écrit d'abord l'archive côté serveur, SUR LA RACINE (`/var/lib/incus/backups`, 200 Gio sur la Forge cible) :
                pour un gros Spark, **poser `storage.backups_volume` sur le pool est une décision à prendre AVANT le premier export réel** (DAT §67.7). Faute de
                place, la génération attend ; elle n'échoue pas.
Vérifier      : sparkd démarre ; sur un Spark de TEST, `POST /v1/sparks/<nom>/backup` puis `GET` : la génération passe `validee`, et le bucket porte
                `export.enc` et `manifeste.enc` — rien de lisible. À ne PAS jouer d'abord sur un Spark d'un locataire.
Retour arrière: `downgrade` de la 026, puis redéployer le code précédent.
Risques       : aucun connu.
```

### OP-54 · La destination de la sauvegarde externe : migration 025, client S3, routes, sonde et onglet (SPK-161, livraisons A, B et C)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Éprouvée sur la pile de preuve (75 preuves contre un vrai MinIO,
                17 sur la migration) ; PAS encore sur la Forge.
Quoi          : la migration 025 (`forge.uid`, immuable et posé pour la ligne qui existe ; `backup_target`, une ligne à l'état
                `non_configuree` ; suppression de l'ancienne table `backup`, jamais écrite ni lue) ; la dépendance `boto3` (32 Mo).
                Les routes `GET/PUT /v1/backup/target`, `…/verify`, `…/disable`, `…/enable`, `…/key/confirm`, `…/key/reveal` (écritures
                gardées par un mot de passe PROPRE, posé à son premier usage) et la sonde horaire (un fil de plus dans `sparkd`, à
                connexion propre). Trois actions rejoignent la liste fermée des alertes : `backup.configure`, `backup.disable`,
                `backup.key_reveal`. Et l'onglet **Forge → Sauvegarde** de la console, qui les porte (redéployer la console avec `sparkd`).
Migration     : 025_sauvegarde_externe.sql. Le retour arrière recrée `backup` vide et supprime `backup_target` ET `forge.uid`.
À redéployer  : sparkd ET la console. `pip install` de la version suivante installe `boto3` : la Forge doit joindre PyPI à cette occasion.
Variables     : AUCUNE.
Effet à connaître : tant qu'aucune destination n'est configurée, la sonde ne fait RIEN et ne charge pas la clé de la Forge. Une destination
                configurée envoie, à la configuration, `forge.json` et `cles/<id>.verif` sur le S3 — et rien d'autre ; aucune archive
                ne part avant SPK-162. `forge.uid` est tiré au hasard pour la Forge existante ; il identifiera ses archives sur le S3 (§67.3) et ne
                change plus — une base restaurée d'avant la 025 en recevrait un NOUVEAU : ses archives anciennes ne seraient plus
                les siennes. Sauvegarder le registre d'abord (§2 bis).
Vérifier      : `sparkd` démarre ; `sqlite3 <registre> "SELECT uid FROM forge; SELECT state FROM backup_target;"` rend un uid de 32
                hexadécimaux et `non_configuree` ; `python -c "import boto3"` dans le venv de `sparkd`.
Retour arrière: redéployer le code précédent ET défaire la migration (`downgrade`) avant ; le registre sauvegardé d'abord.
Risques       : la dépendance de plus sur chaque Forge ; l'`uid` perdu si le registre est restauré d'avant la 025.
```

### OP-53 · `http://` d'une route TLS renvoie vers `https://` (SPK-113)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Mesuré et prouvé contre un vrai Caddy 2.6.2 en conteneur
                (`scripts/mesures-spk113.sh` : renvoi 308, route en clair intacte, 404 intact, défi ACME HTTP-01 qui passe) ;
                PAS encore éprouvé sur la Forge.
Quoi          : `sparkd` pose, avant la route de proxy de chaque route TLS, une route `308` vers `https://` ; la lecture de la
                configuration vivante (diagnostic des routes) l'ignore ; le briefing de l'agent dit le renvoi quand il existe.
Migration     : AUCUNE.
À redéployer  : sparkd (le redémarrage réconcilie l'ingress et pose la nouvelle configuration, SPK-129).
Variables     : AUCUNE.
Effet à connaître : CHANGE LE COMPORTEMENT PUBLIC DE TOUTES LES ROUTES TLS de la Forge, celles des locataires comprises. Un appelant
                qui consommait une route TLS en `http://` et ne suit pas les redirections échouera. Une route TLS dont le
                certificat n'est pas encore émis renvoie vers un `https://` qui échoue, là où elle répondait en clair.
Vérifier      : `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://<route TLS>/x?y=1` → `308 https://<route TLS>/x?y=1` ;
                une route `tls = 0` → réponse de la pile, sans renvoi ; un domaine non routé → 404 ; le renouvellement d'un
                certificat (journal d'émission, onglet Routes) continue d'aboutir. Sur une CELLULE D'ESSAI d'abord, jamais d'emblée
                sur celle d'un locataire.
Retour arrière: redéployer le code précédent ; le redémarrage de sparkd repose la configuration d'avant (sans redirection).
Risques       : les appelants en `http://` sans suivi de redirection ; un défi HTTP-01 qui ne passerait plus (non observé : mesuré
                avec une autorité ACME locale) — surveiller le journal d'émission au premier renouvellement.
```

### OP-52 · Les sondes standards et le compte des scripts sans observation (SPK-190)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Les quatre commandes ont été JOUÉES dans de vraies cellules
                (« Tester » du produit, lecture seule, le 2026-11-19 : crm, magiline-mcp, sso-p2enjoy) ; le bouton lui-même et la
                correction du compte ne sont éprouvés que sur la pile d'épreuve.
Quoi          : GET et POST /v1/sparks/{nom}/health/standard (quatre sondes : disque, memoire, cpu, docker, posées par leur nom,
                jamais une existante modifiée) ; le bouton dans l'onglet Santé ; une ligne au briefing de l'agent ; et la CORRECTION
                du compte d'un script sur un Spark dont le Docker rootless n'a jamais été relevé (la cellule est interrogée).
Migration     : AUCUNE.
À redéployer  : sparkd et la console.
Variables     : AUCUNE.
Effet à connaître : le compte des scripts change pour un Spark DOCKER ACTIVÉ SANS OBSERVATION qui a le compte `spark-docker`
                (aujourd'hui : magiline-mcp sur spark-010) — ses scripts de santé existants partiront sous ce compte au lieu de root.
                C'est la correction voulue : `docker ps` y sortait en code 1.
Vérifier      : sur magiline-mcp, onglet Santé > « Tester » la sonde `docker` : elle doit réussir (elle échouait avant, code 1) ;
                puis « Ajouter les sondes standards » sur un Spark de test, et constater les quatre sondes et la phrase relue.
Retour arrière: redéployer le code précédent ; les sondes posées restent des sondes ordinaires (retirables une à une).
Risques       : les seuils (90 % disque, 10 % mémoire, 90 % CPU) sont des valeurs de départ, pas un engagement ; la sonde `cpu`
                dure 5 secondes par relevé.
```

### OP-51 · L'aperçu du SLA dit le taux d'occupation et recalcule un autre horaire (SPK-189)

```
État          : APPLIQUÉ le 2026-11-19 sur spark-010 (sparkd 59133e7, par « Code déployé »). Prouvé sur la Forge réelle, sans
                écrire sur le Spark d'un locataire. spark-experiment n'a PAS reçu ce code.
Quoi          : `load` dans la réponse de POST /v1/sparks/{nom}/sla/preview ; la barre de taux sous chaque prise et le bouton
                « Calculer un autre horaire » de la modale (console).
Migration     : AUCUNE. Variables : AUCUNE. Lecture du registre seule : l'aperçu n'écrit rien.
À redéployer  : sparkd et la console.
Vérifier      : ouvrir la modale d'un SLA : chaque prise porte sa barre et sa phrase ; « Calculer un autre horaire » change
                l'heure et la minute et relance l'aperçu ; fermer par Échap ne change rien.
Retour arrière: redéployer le code précédent : l'aperçu perd `load`, rien n'est à défaire.
```

### OP-50 · Le briefing d'un Spark dit la surveillance et les instantanés (SPK-187)

```
État          : APPLIQUÉ le 2026-11-19 sur spark-010 (sparkd b751ebf, par « Code déployé »). Cellule réelle relue :
                BRIEFING.md et briefing.json portent la sonde, le compte spark-docker et le SLA. spark-experiment n'a
                PAS reçu ce code.
Quoi          : les clés health et snapshots du modèle du briefing, deux sections de BRIEFING.md, une section 7 bis du
                dossier ; le briefing est réécrit après chaque geste de sonde et de SLA.
Migration     : AUCUNE. Variables : AUCUNE.
À redéployer  : sparkd. Les cellules existantes reçoivent le nouveau briefing à leur prochaine projection (un geste de
                sonde, de SLA, de route, de variable…, ou le veilleur au démarrage).
Vérifier      : ssh <spark> 'sed -n "/## Surveillance de ce Spark/,/## Proposer/p" /etc/spark/BRIEFING.md'.
Retour arrière: redéployer le code précédent : le briefing perd les deux sections, rien n'est à défaire.
```

### OP-49 · Les onglets « SLA » et « Santé » de la Forge (SPK-188)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Prouvé sur la pile d'épreuve (pilote
                factice, registre réel) ; PAS encore sur une Forge réelle.
Quoi          : deux lectures de parc, GET /v1/forge/sla (avec la charge de la semaine) et
                GET /v1/forge/health, et les deux onglets de la console qui les affichent.
Migration     : AUCUNE. Lecture seule du registre ; aucune écriture, aucune ligne d'audit.
À redéployer  : sparkd (les deux routes) et la console (les onglets).
Variables     : AUCUNE.
Vérifier      : Forge > SLA et Forge > Santé : les chiffres de la synthèse égalent le nombre de lignes ;
                un lien « Ouvrir … » mène au Spark sur le bon onglet ; Relire ne change rien au journal.
Retour arrière: redéployer le code précédent : les onglets disparaissent, rien n'est à défaire.
Risques       : aucun connu ; la lecture parcourt les Sparks un à un dans le registre (quelques
                requêtes par Spark), sans toucher aucune cellule.
```

### OP-48 · Le canal SMTP des alertes hors bande (SPK-62)

```
État          : APPLIQUÉ le 2026-11-18 sur spark-010, sur instruction du responsable. Canal réglé depuis
                l'écran avec les réglages du relais de l'autre Forge (secrets compris, jamais affichés) ;
                destinataire martino@p2enjoy.studio ; un vrai geste a produit un courriel REÇU dans la boîte
                (21:10:02), et les deux canaux (courriel + webhook) ont été prouvés ensemble puis indépendants
                sur cette Forge. Le webhook d'épreuve a été retiré ; le courriel reste actif. Le mot de passe
                des canaux de spark-010 vit dans ~/.config/spark/op48-garde-spark-010 (0600, sur le poste).
Quoi          : un second canal d'alerte, par courriel, aux côtés du webhook.
Migration     : AUCUNE (la table notify_channels de la 016 porte déjà les colonnes).
À redéployer  : sparkd (le code d'envoi) et la console (la carte « Courriel »).
Variables     : AUCUNE. Le canal se règle depuis Forge > Alertes, au registre.
Secrets       : le mot de passe SMTP est scellé avec la clé de la Forge
                (SPARKD_SECRET_KEY_FILE, déjà en place). Si la clé change, le
                mot de passe devient illisible : le canal se dit mal configuré.
Vérifier      : régler le canal depuis l'onglet, lever puis remettre la protection
                d'un Spark de test, et constater le courriel chez le destinataire.
Retour arrière: désactiver le canal depuis l'onglet (un avis part par lui) ; le code
                précédent ignore simplement les colonnes smtp_*.
Risques       : un serveur SMTP muet tient un fil jusqu'à son délai de garde ; il ne
                retarde jamais un geste ni l'autre canal. Aucune remise garantie.
```

### OP-47 · La santé d'un Spark dans `sparkd` : migration 024, relevés et alertes (SPK-184)

```
État          : APPLIQUÉ le 2026-11-18 sur spark-010 (schéma 22 → 24, par « Code déployé »). Sondes script
                prouvées dans une vraie cellule ; proposition health.? relue et acceptée ; sonde HTTPS prouvée
                contre le vrai Caddy ; script rootless prouvé contre un vrai Docker APRÈS correction d'un défaut
                (docker_mode lu au mauvais endroit) : spark-010 sert c995f32. Rien ne reste à mesurer.
État          : EN ATTENTE — à jouer sur instruction du responsable.
Objectif      : sparkd porte les sondes de santé (DAT §75) : HTTPS vers une route
                du Spark par la boucle locale (127.0.0.1:443, SNI), ou script dans
                la cellule sous le compte de la pile. Migration 024 : health_check
                et health_result (au plus 100 relevés par sonde). Un fil,
                « sparkd-sante », à pool de quatre, relève les sondes échues.
                Six routes : GET .../health, POST .../health/validate,
                POST .../health/test, PUT|DELETE .../health/{sonde},
                POST .../health/{sonde}/{suspend|resume}. Septième paire
                `.?` (SPK-185) : /etc/spark/health, régénéré depuis le registre,
                et /etc/spark/health.?, que la cellule remplit pour PROPOSER. health.down et health.up entrent dans la liste
                fermée de la notification (DAT §47.2), avec leur exception
                `runtime` nommée. Aucune variable d'environnement.
Dépend de     : OP-46 (la migration 023 précède la 024) ; SPK-62 pour que
                l'alerte PARTE — sans canal configuré, l'état et le journal
                portent la panne, rien ne part hors bande.
Ordre         : 1. sauvegarder le registre (§ 2 bis) ; 2. mettre à jour sparkd
                (bloc « Code déployé » de la console) — la migration 024
                s'applique au démarrage ; 3. relancer la console.
Vérification  : GET /v1/sparks/<nom>/health rend {"checks": [], "limit": 20} ;
                une sonde HTTPS posée sur une route du Spark passe `healthy` au
                premier relevé (≤ 30 s) ; un domaine qui n'est pas une route du
                Spark est refusé en 422 ; sur un canal configuré, une panne
                (seuil atteint) envoie UN message health.down, puis UN message
                health.up au rétablissement.
MESURÉ        : le script sous le compte rootless contre un vrai Docker
                (`runuser -u spark-docker … docker ps`) et la sonde HTTPS contre
                le vrai Caddy, le 2026-11-18 sur spark-010 — ce qui a révélé un
                défaut du mode Docker (lu au mauvais endroit), corrigé.
Retour arrière: réinstaller la build précédente ; la migration 024 se défait
                (sparkd rollback) : les sondes et leur historique disparaissent,
                JAMAIS un Spark ni un instantané.
Risques       : un script s'exécute dans la cellule sans qu'une personne regarde,
                sous le compte de la pile : il consomme le quota du Spark. La
                sortie d'un script n'est ni stockée ni envoyée. Si la Forge
                tombe, plus aucune sonde ni alerte ne part (DAT §75.7). L'onglet
                Santé de la console (SPK-186) règle les sondes et relit les
                propositions health.? ; il a été vu sur spark-010 le 2026-11-18.
```

### OP-46 · Le SLA des instantanés dans `sparkd` : migration 023 et planificateur (SPK-182)

```
État          : APPLIQUÉ le 2026-11-18 sur spark-010 (schéma 22 → 24, par « Code déployé »). Prise réelle
                SLA_20261118-203029 acceptée par Incus, rétention par nombre jouée par le vrai planificateur.
                RESTE : le rattrapage après un arrêt réel de sparkd. spark-experiment n'a PAS reçu ce code.
État          : EN ATTENTE — à jouer sur instruction du responsable.
Objectif      : sparkd porte la politique de prise automatique et de
                rétention des instantanés (DAT §74). Migration 023 : la table
                sla (une politique par Spark) et snapshot.origin ('manual' ou
                'sla'). Un fil, « sparkd-sla », démarre avec sparkd : il prend
                les instantanés échus, nommés SLA_AAAAMMJJ-HHMMSS, et applique
                la rétention. Cinq routes : GET, PUT, DELETE
                /v1/sparks/{nom}/sla, POST .../sla/preview et
                .../sla/{suspend|resume}. Aucune variable d'environnement.
Dépend de     : rien. L'écran (SPK-183) n'est PAS livré : sans lui la
                politique se règle par l'API seulement.
Ordre         : 1. sauvegarder le registre (§ 2 bis) ; 2. mettre à jour
                sparkd (bloc « Code déployé » de la console) — la migration
                023 s'applique au démarrage ; 3. relancer la console.
Vérification  : GET /v1/sparks/<nom>/sla rend {"configured": false, ...} ;
                les instantanés existants portent origin "manual" ; une
                politique posée par l'API prend sa première prise à l'heure
                dite (journal : snapshot.create, acteur « sla », classe runtime).
MESURÉ        : le vrai Incus ACCEPTE le nom SLA_… (majuscule et souligné)
                — prise réelle SLA_20261118-203029 le 2026-11-18 sur spark-010
                (DAT §74.4). Le repli en minuscules n'est donc pas nécessaire.
Retour arrière: réinstaller la build précédente ; la migration 023 se défait
                (sparkd rollback), ce qui supprime les politiques et la
                colonne origin, JAMAIS un instantané. Les instantanés nommés
                SLA_… restent dans Incus et se suppriment à la main.
Risques       : une rétention supprime sans qu'on le lui demande. Elle ne
                touche que origin = 'sla', garde toujours le plus récent, et
                l'enregistrement d'une rétention qui supprimerait refuse sans
                confirmation (DAT §74.7). Un SLA mal borné n'est pas possible :
                au moins une rétention est exigée. Les instantanés comptent
                dans le quota du Spark (§19.4). Pas de notification hors
                bande d'un échec de SLA en v1 : il se lit au journal.
```

### OP-45 · Appliquer les mises à jour du système depuis la console : `sparkd` et la console (SPK-181) — **APPLIQUÉ le 2026-11-18**

```
État          : APPLIQUÉ le 2026-11-18, sur instruction du responsable
                (« sparkd + tous les paquets »), par la console :
                - Forge de test : sparkd a003ac285 → 6a74834dc par « Code
                  déployé » (sauvegarde spark-20261118-140523.db) ; puis, depuis
                  l'onglet, « Tout sélectionner » : 35 paquets appliqués (dont
                  incus 7.6, systemd), liste relue vide, demande et issue
                  signées au journal. Relevé après : /readyz « ready », 9 Sparks
                  RUNNING, préflight 19 contrôles (2 signalés : disque sdb).
                  Redémarrage requis (noyaux et libc6 en attente depuis avant) :
                  NON fait — c'est le geste séparé de l'écran Forge.
                - spark-010 : sparkd à jour, nano appliqué en preuve.
                Reste : relancer la console d'exploitation du poste (son geste).
Objectif      : l'onglet Forge → Mises à jour choisit et applique les paquets
                en attente. L'hôte console les applique par SSH (sudo -n
                apt-get --only-upgrade), comme la mise à jour de sparkd ;
                sparkd, durci, n'écrit pas le système. sparkd accepte en plus
                l'action déclarée system.upgrade (clé packages, issue error)
                — DAT §73.2. Aucune migration ; un septième doublon d'épreuve,
                SPARK_UPGRADE_COMMAND, inactif hors SPARK_EPREUVE=1.
Dépend de     : OP-43 (l'onglet et sa route de lecture). Le compte SSH de la
                console doit avoir sudo sans invite sur la Forge (déjà requis
                pour la mise à jour de sparkd).
Ordre         : 1. mettre à jour sparkd (bloc « Code déployé » de la console) ;
                2. relancer la console (son propre geste).
Vérification  : Forge → Mises à jour : une case par paquet, décochée ; un
                paquet appliqué sort de la liste ; le journal porte deux lignes
                system.upgrade, la demande signée puis l'issue.
Retour arrière: réinstaller la build précédente : l'onglet redevient en lecture
                seule. Un paquet déjà mis à jour le reste (apt ne revient pas
                en arrière tout seul).
Risques       : un paquet mis à jour peut redémarrer son service (Incus, Caddy,
                sshd) ; les Sparks continuent de tourner. La Forge n'est jamais
                redémarrée par ce geste.
```

### OP-44 · La console pose la clé d'un Spark chez GitHub : `sparkd` et la console (SPK-178)

```
État          : EN ATTENTE — à jouer sur instruction du responsable. Rien n'est
                déployé. La preuve sur le vrai GitHub n'est pas faite (étape 4).
Objectif      : - la console pose, vérifie et retire la clé d'identité d'un Spark en
                  deploy key sur son dépôt GitHub — DAT §71 ;
                - sparkd admet au journal trois actions de plus
                  (spark.deploykey_add, _replace, _remove) et trois clés de charge
                  (repository, fingerprint, access), à valeurs bornées — DAT §71.5.
                Aucune migration de schéma.
Dépend de     : OP-42 (l'identité d'un Spark rootless) pour un Spark rootless.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) : sans lui, la console fait son
                   geste puis dit que le journal n'a pas pu le noter ;
                3. relancer la console (`sparkui stop`, puis `sparkui`) ;
                4. pour l'activer : créer un jeton GitHub fine-grained limité aux
                   dépôts visés, permission de dépôt « Administration » en écriture,
                   et le poser dans le `.env` du poste (§4). Sans jeton, la section
                   dit « Aucun jeton GitHub » et rien d'autre ne change.
Vérification  : - Sparks → un Spark → Clés : la carte « Dépôt GitHub » sous l'identité ;
                - sur un dépôt JETABLE : Vérifier (non posée), Poser (posée · lecture
                  seule), la clé apparaît chez GitHub sous le titre spark:<nom>, puis
                  Retirer ;
                - le journal du Spark porte spark.deploykey_add puis _remove ;
                - poser la même clé sur un SECOND dépôt jetable : noter la réponse de
                  GitHub — elle mesure l'hypothèse du DAT §71.1.
Retour arrière: retirer SPARK_GITHUB_DEPLOY_TOKEN du `.env` désactive la fonction.
                Les clés déjà posées chez GitHub restent : se retirent depuis la carte,
                ou depuis GitHub (Settings → Deploy keys). Réinstaller la build
                précédente de sparkd (runbook A.2).
Risques       : le jeton « Administration » est large : il agit sur les réglages des
                dépôts qu'il couvre. Le limiter aux dépôts visés, ne pas le partager,
                le révoquer à la moindre fuite. Il ne quitte jamais le poste.
```

### OP-43 · Ce que `spark-010` a appris : `sparkd` et la console (SPK-169 à SPK-172, SPK-175 à SPK-177) — **APPLIQUÉ le 2026-11-18**

```
État          : APPLIQUÉ le 2026-11-18, sur instruction du responsable
                (« Les deux Forges »), par le bloc « Code déployé » de la
                console (e2e/forge-reelle/op43-mise-a-jour.mjs).
                - Forge de test : 765241507 → a003ac285, sauvegardes
                  /var/lib/sparkd/sauvegardes/spark-20261118-122303.db et
                  spark-20261118-122557.db ; « Mise à jour prouvée ».
                - spark-010 : → bcaa43e33, « Mise à jour prouvée ».
                - Console d'exploitation du poste relancée par son propre
                  geste (aucune session de terminal ouverte).
                Relevé après : préflight de la Forge de test 19 contrôles,
                0 bloquant, 2 signalés (STO-MIROIR, SYS-RAID : disque sdb) ;
                /readyz « ready » ; colonne Signature « clé reconnue par la
                Forge » sur les deux Forges ; onglet Mises à jour lu sur
                chacune. La pose des signataires, tentée avant la mise à jour
                (« sparkd à mettre à jour »), repart désormais après elle
                (SPK-172, DAT §70.3).
Objectif      : - préflight à 19 contrôles : STO-MIROIR (zpool status) et
                  SYS-RAID (/proc/mdstat) — DAT §70.1 ;
                - l'amorce et forge_install n'importent plus un pool importable
                  qui n'est pas sain — DAT §70.2 ;
                - l'amorce reconstruit l'environnement Python de sparkd après une
                  montée d'Ubuntu — DAT §70.4, runbook §A.5 ;
                - SPARKD_ALLOWED_SIGNERS vaut par défaut
                  /etc/sparkd/allowed_signers, et la console y pose sa ligne
                  console/<serveur> à la connexion — DAT §70.3 ;
                - GET /v1/forge/systeme (lecture seule) et l'onglet Forge →
                  Mises à jour de la console — DAT §70.5 ;
                - la mise à niveau ZFS proposée, décochée, dans l'installation
                  de la Forge (forge_install accepte storage.zfsUpgrade) — DAT
                  §70.6. Elle n'est PAS jouée par cette opération : c'est un
                  choix irréversible, laissé au responsable ;
                - la conformité de l'installation lit caddy-api.service — DAT
                  §70.8 (console seule).
                Aucune migration de schéma. Aucune variable nouvelle : le défaut
                d'une variable existante change, et une valeur posée l'emporte.
Dépend de     : rien.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2, ou le bloc « Code déployé »
                   de la console) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`) : à la
                   première ouverture du tunnel, elle pose sa ligne.
Vérification  : - préflight : 19 contrôles. Sur la Forge de test, STO-MIROIR et
                  SYS-RAID sont SIGNALÉS tant que le disque sdb n'est pas
                  remplacé (relevé du 2026-11-18 : sdb5 FAULTED, sdb3 et sdb4
                  sortis de md0 et md1) — c'est le défaut que SPK-169 rend
                  visible, pas une régression ;
                - écran Serveurs, colonne Signature : « clé reconnue par la
                  Forge » (la ligne posée à la main le 2026-09-14 est la même) ;
                - un geste signé (armer puis lever une protection) entre au
                  journal « signée » ;
                - Forge → Mises à jour : la version, le noyau et l'état des
                  paquets de la Forge, sans le badge « relevé de démonstration ».
Retour arrière: réinstaller la build précédente (runbook A.2). Le fichier
                allowed_signers reste en place ; la ligne posée par la console
                est celle qu'OP-09 posait à la main.
Risques       : faibles. Le changement de défaut ne touche pas une Forge qui pose
                déjà la variable (c'est le cas de la Forge de test). Sur une
                Forge sans la variable ni le fichier, rien ne change : la
                vérification reste désactivée jusqu'à la première pose.
```

### OP-42 · L'identité d'un Spark rootless est posée pour le compte rootless : `sparkd` seul (SPK-167) — **APPLIQUÉ le 2026-11-10**

```
État          : APPLIQUÉ le 2026-11-10 sur `spark-experiment`, sur instruction du
                responsable : commit `ae21a9dbf`, préflight 17/17, registre
                sauvegardé avant (`spark-20261110-205045.db`, 2025 entrées de
                journal, chaîne intacte). VÉRIFIÉ sur la Forge avec un Spark
                jetable (clé lue par `spark-docker`, `git clone` par SSH qui
                aboutit, remplacement, suppression) — DAT §17.6, BACKLOG SPK-167.
                Spark `crm` : sa paire a été reprise par `spark-docker` depuis la
                console (même empreinte `SHA256:DLHp+DvfmO…`, journal
                `adopted: true`) ; son usage DANS la cellule de `crm` n'a pas été
                exercé — c'est le `git clone` ci-dessous, à jouer une fois.
Objectif      : sur un Spark amorcé en rootless, « Créer l'identité » pose la
                paire dans `/home/spark-docker/.ssh/` (propriété du compte
                `spark-docker`, clé privée 0600), et non plus sous `/root/.ssh`
                où ce compte — celui qui clone — ne pouvait pas la lire
                (docs/DAT.md §17.6). Un Spark enraciné est inchangé. Aucune
                migration, aucune variable d'environnement, aucun changement
                d'écran : seul le chemin affiché sous « Dans la cellule » change.
Dépend de     : rien.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2). La console n'est pas à
                   relancer : elle n'a pas changé.
Vérification  : `/healthz` rend le commit déployé. Sur un Spark rootless :
                Spark → Clés → Identité du Spark → « Dans la cellule » affiche
                `/home/spark-docker/.ssh/id_ed25519`. Dans la cellule,
                `incus exec <cellule> -- ls -l /home/spark-docker/.ssh` montre
                `id_ed25519` (`-rw-------`) et `id_ed25519.pub` (`-rw-r--r--`)
                tous deux à `spark-docker`, dans un dossier resté
                `root:spark-docker` en 0750. Depuis la seconde porte,
                `ssh-keygen -y -f ~/.ssh/id_ed25519` rend la clé publique.
Sparks déjà touchés : un Spark rootless qui porte une identité sous `/root/.ssh`
                (l'état laissé par le défaut) affichera « Aucune identité » après
                la mise à jour — le compte, lui, n'en a pas. Un seul geste suffit :
                « Créer l'identité ». La paire de `root` est alors COPIÉE au
                compte (même clé, même empreinte), donc la clé de déploiement déjà
                posée chez GitHub reste valide et rien n'est à y changer. Le
                journal (`spark.identity.create`) dit « reprise » et porte
                l'empreinte. Un « Remplacer » en revanche génère une clé neuve et
                invalide celle du tiers.
Retour arrière: réinstaller la build précédente (runbook A.2). Les paires posées
                chez le compte restent en place sans effet, et celles de `root`
                n'ont jamais été modifiées ni supprimées : l'ancienne build relit
                simplement la copie de `root`.
Risques       : la paire reprise existe désormais à DEUX endroits (`root` et
                `spark-docker`) — c'est voulu : la porte administrative l'utilise
                peut-être, et retirer une clé que le locataire emploie ne se fait
                pas pour lui. Le compte ne peut ni supprimer ni remplacer sa
                paire (dossier à root, DAT §17.6). `known_hosts` : le compte ne
                peut pas y écrire ; `ssh` le signale et continue quand l'hôte est
                accepté (mesuré dans un conteneur Debian 13, pas sur une Forge).
```

### OP-41 · CVE-2026-98432 : le filtre des options IPv4, puis le noyau corrigé (SPK-157)

```
État          : ÉTAPE 1 APPLIQUÉE le 2026-10-30 (à la main, sur instruction du
                responsable) ; étapes 2 à 4 EN ATTENTE.
Objectif      : aucun paquet TCP IPv4 porteur d'options n'atteint la pile de
                la Forge ni un Spark (docs/DAT.md §65), jusqu'au noyau corrigé
                et au-delà ; puis le noyau corrigé, seul à fermer le chemin
                depuis l'intérieur d'un Spark.
Dépend de     : étape 3 : rien, mais elle déploie aussi OP-39 et OP-40, en
                attente sur la même branche ; étape 4 : la publication par
                Ubuntu du noyau corrigé (attendu : 7.0.0-43.43).
Ordre         : 1. FAIT — /etc/sparkd/ipopts.nft (tables ip et bridge
                   spark_ipopts) validé par `nft -c`, chargé par `nft -f` ;
                   NE SURVIT PAS à un redémarrage ;
                2. sauvegarder le registre (§2 bis) ;
                3. mettre à jour sparkd (runbook A.2) : l'installation repose
                   /etc/sparkd/firewall.nft avec les deux tables et recharge
                   spark-firewall.service ; puis
                   `sudo rm /etc/sparkd/ipopts.nft` (copie de l'étape 1, plus
                   lue par rien) ;
                4. dès que `apt-cache policy linux-image-generic` propose le
                   noyau corrigé (suivi Ubuntu de CVE-2026-98432) :
                   `sudo apt-get install linux-generic` puis redémarrage, dans
                   une fenêtre annoncée — les sept Sparks redémarrent avec la
                   Forge.
Vérification  : étape 3 : `sudo nft list tables` montre `table ip
                spark_ipopts` et `table bridge spark_ipopts`, après un
                `sudo systemctl restart spark-firewall` comme après un
                redémarrage ; un SYN à option Timestamp depuis un Spark vers
                10.77.0.1:443 reste sans réponse, un SYN ordinaire passe
                (docs/DAT.md §65.4) ; les routes publiques répondent.
                Étape 4 : `uname -r` rend le noyau corrigé.
Retour arrière: `sudo nft delete table ip spark_ipopts; sudo nft delete table
                bridge spark_ipopts` retire le filtre immédiatement ; à
                l'étape 3, réinstaller la build précédente. Étape 4 : choisir
                le noyau précédent au menu GRUB.
Risques       : faibles. Le filtre ne rejette que des paquets qu'aucune
                application servie n'émet ; vérifié le 2026-10-30 : SSH et
                neuf routes publiques sur dix inchangés — polaris rend 502
                parce que son application ne répond plus depuis sa propre
                cellule, ce que le filtre ne voit pas. L'étape 4 interrompt
                tous les Sparks le temps du redémarrage.
```

### OP-40 · L'émetteur de certificats déclaré, et le journal d'émission : `sparkd` et la console (SPK-155, SPK-156)

```
État          : EN ATTENTE — à jouer sur instruction du responsable.
Objectif      : la configuration que sparkd pose sur Caddy déclare un seul
                émetteur, Let's Encrypt (le repli ZeroSSL échouait à chaque
                tentative : caddy_legacy_user_removed), et un journal
                d'émission /var/log/caddy/emission-tls.log que le diagnostic
                des routes relit (docs/DAT.md §18.3, §18.9). La console montre,
                sous une route dont le certificat ne vient pas, ce que Caddy a
                rencontré. Aucune migration, aucune variable.
Dépend de     : rien (OP-38 et OP-39 peuvent être jouées avant ou après).
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) — son démarrage
                   réconcilie et pose la nouvelle configuration (§18.1) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : `/healthz` rend le commit déployé.
                Sur la Forge : `curl -s 127.0.0.1:2019/config/apps/tls` rend
                {"automation":{"policies":[{"issuers":[{"module":"acme"}]}]}} ;
                `curl -s 127.0.0.1:2019/config/logging` porte le journal
                « emission ». Les certificats en place restent servis : page
                Routes d'un Spark servi en TLS → « TLS valide · N j » inchangé.
                Le préflight rend ING-CONCORDE conforme.
                Le fichier /var/log/caddy/emission-tls.log n'apparaît qu'au
                premier événement d'émission (déclaration ou renouvellement) :
                son absence juste après le déploiement est normale.
Retour arrière: réinstaller la build précédente (runbook A.2) : son démarrage
                repose l'ancienne configuration, sans émetteur ni journal
                (ZeroSSL redevient le repli, en échec). Le fichier de journal
                reste sur le disque, inoffensif ; il peut être supprimé.
Risques       : faibles, mesurés sur Caddy 2.6.2 (scripts/mesures-spk155.sh) :
                /load accepte la configuration, les certificats déjà émis sont
                rangés sous la même clé et restent servis. Un /load refusé
                laisserait Caddy sur sa configuration précédente — l'ingress ne
                tombe pas — et la page Routes dirait « Réappliquer ».
```

### OP-39 · Les commandes SSH d'un Spark, prêtes à copier : `sparkd` et la console (SPK-154)

```
État          : EN ATTENTE — à jouer sur instruction du responsable.
Objectif      : `GET /v1/sparks/{name}/briefing` rend `ssh_commands`, une
                commande par porte du Spark (docs/DAT.md §44.9.8) ; la console
                les affiche dans Infos → Accès, avec un bouton Copier. Aucune
                migration, aucune variable ; le dossier pour un agent garde
                exactement les mêmes lignes.
Dépend de     : rien (OP-38 peut être jouée avant ou après).
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : `/healthz` rend le commit déployé. Spark → Infos → Accès →
                « Se connecter en SSH » : la ligne de root porte
                `ssh -J <compte>@<forge>[:port] root@10.77.0.x`, celle de
                `spark-docker` en plus sur un Spark amorcé en rootless ;
                « Copier » puis coller dans un terminal ouvre la session.
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console. Une console relancée AVANT sparkd affiche « Les
                commandes SSH n'ont pas pu être lues » dans le bloc, le reste de
                l'écran intact : relancer la console après sparkd.
Risques       : aucun sur les données — une lecture, déjà faite par le dossier.
```

### OP-38 · Le mode CPU « partagé plafonné » : migration 022, `sparkd` et la console (SPK-152)

```
État          : EN ATTENTE — code livré et vérifié sur la VM du banc le
                2026-10-06 ; à jouer sur instruction du responsable.
Objectif      : servir le cinquième mode CPU (docs/DAT.md §7.2 quater) et le
                plafond relu dans l'usage (§49.8). La migration
                `022_mode_partage_plafonne` reconstruit la table `spark` pour
                élargir ses `CHECK`, clés étrangères suspendues
                (docs/SCHEMA.md §12.3 bis) : aucune donnée n'est transformée,
                mais c'est la première migration qui reconstruit une table
                parente. Aucune variable.
Dépend de     : OP-37 (même chemin de mise à jour).
Ordre         : 1. sauvegarder le registre (§2 bis) — obligatoire, la migration
                   reconstruit `spark` ;
                2. mettre à jour sparkd (runbook A.2) — `sparkd.install`
                   applique la migration 022 ;
                3. relancer la console (« Redémarrer la console »).
Vérification  : `/readyz` rend `schema_version: 22` ; le nombre de Sparks, de
                routes et de notes est celui d'avant la mise à jour ; dans la
                modale « Ressources » d'un Spark, le mode « Partagé plafonné »
                est proposé.
Retour arrière: `down` de 022 — refusé tant qu'un Spark est dans ce mode
                (repassez-le dans un autre mode d'abord) ; puis réinstaller la
                build précédente (runbook A.2).
Risques       : la reconstruction de `spark` ; éprouvée sur une copie du
                registre (lignes filles intactes, `foreign_key_check` vide),
                d'où la sauvegarde de l'étape 1.
```

### OP-37 · L'aperçu du message d'alerte : `sparkd` et la console (SPK-151)

```
État          : JOUÉE LE 2026-10-06, VÉRIFICATION INCOMPLÈTE — sur
                instruction du responsable (« oui, maintenant »). Fait :
                1. sauvegarde `/var/backups/sparkd/spark-20261006-114827.db`
                (structure ok, journal 1 427 entrées, chaîne intacte) ;
                2. runbook A.2 depuis `main` (6ebe664), préflight 17 sur 17 ;
                3. console relancée. **Non fait** : la relecture de `/healthz`
                — refusée à l'agent par sa garde de permissions.
Objectif      : servir `POST /v1/notify/preview` (docs/DAT.md §47.3.1) et
                relancer la console qui l'affiche sous le gabarit de l'onglet
                Alertes. Un calcul : aucune migration, aucune variable, rien au
                journal, rien d'envoyé.
Dépend de     : OP-34 (même chemin de mise à jour).
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : `/healthz` rend le commit déployé ; dans l'onglet Alertes,
                « Voir le message » rend le gabarit enregistré sur l'événement
                d'exemple — une lecture, aucune alerte ne part.
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console ; la console précédente n'appelle pas cette route.
Risques       : aucun connu — la route ne lit que le nom de la Forge.
```

### OP-36 · Le dossier pour un agent impose la configuration par la cellule et les trois notes (SPK-150)

```
État          : EN ATTENTE — à jouer sur instruction du responsable.
Objectif      : le dossier copié pour un LLM, et `BRIEFING.md` dans chaque
                cellule, s'ouvrent sur trois règles — la configuration par
                `/etc/spark/env` et `/run/spark/secrets` seuls, les trois notes
                proposées, un compte rendu en cinq rubriques — ; un piège de
                plus au modèle JSON ; l'annonce de la console le nomme
                (DAT §44.11). Aucune migration, aucune variable.
Dépend de     : rien.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : `/healthz` rend le commit déployé ; le préflight reste vert.
                Spark → Infos → « Dossier pour un agent » : l'annonce dit
                « Ce texte impose à l'agent ses règles de déploiement », et le
                texte déplié commence par « ## 0. Ce que ce déploiement doit
                respecter » puis se termine par « ## 10. Avant de dire que
                c'est fini ». Dans une cellule, après un geste qui la touche
                (un démarrage suffit) : `head -20 /etc/spark/BRIEFING.md`
                montre « ## Ce que tout déploiement ici doit respecter ».
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console ; les briefings des cellules reprennent l'ancien texte
                au geste suivant.
Risques       : aucun sur les données. Le `BRIEFING.md` d'une cellule n'est
                réécrit qu'au prochain geste du plan de contrôle qui la touche
                (§44.8) : jusque-là, il garde l'ancien texte.
```

### OP-35 · La recette « Site web » ne pose le « www » que sur demande : la console (SPK-153)

```
État          : JOUÉE LE 2026-10-06 AVEC OP-37, VÉRIFICATION INCOMPLÈTE —
                la console d'exploitation (`make runProd`, port 5175) a été
                relancée vers 11 h 48 UTC depuis `main` (6ebe664), qui porte
                SPK-153 (2b12f05). Constaté en lecture seule : son
                `GET /api/dns/recipes` sert le paramètre `www` de `site-web`,
                case à cocher, sans valeur par défaut. **Non fait** : le
                constat à l'écran ci-dessous, à faire par le responsable.
Objectif      : la case « Poser aussi le « www » » de la recette `site-web`,
                décochée par défaut (DAT §38.6.4). Le changement vit dans la
                console seule : rien sur `sparkd`, aucune migration, aucune
                variable.
Dépend de     : rien.
Ordre         : 1. mettre à jour le dépôt du poste qui porte la console ;
                2. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : Spark → Routes → « Appliquer une recette DNS » → « Site web
                sur le domaine nu » : la case « Poser aussi le « www » » est
                décochée, et l'aperçu ne montre que le nom saisi ; la cocher
                ajoute la ligne et la route du `www`.
Retour arrière: revenir au commit précédent du dépôt et relancer la console.
Risques       : un script qui appelait `POST /api/dns/recipe` de la console
                pour `site-web` sans `params.www` ne pose plus le `www` ; il
                doit envoyer `"www": true`. Une valeur autre que `true` ou
                `false` est refusée en 422. Les `www` déjà posés restent.
```

### OP-34 · Valeurs exactes des quotas, mode mémoire souple refusé, aide des alertes, panneau d'installation (SPK-144, SPK-146 à SPK-148)

```
État          : JOUÉE LE 2026-10-06, VÉRIFICATION INCOMPLÈTE — sur
                instruction du responsable (« oui, maintenant »). Fait :
                1. sauvegarde `/var/backups/sparkd/spark-20261006-111017.db`
                (structure ok, journal 1 415 entrées, chaîne intacte) ;
                2. runbook A.2 depuis `main`, préflight final 17 sur 17 ;
                3. console relancée. **Non fait** : la relecture de `/healthz`
                et le relevé de `memory_enforce = 'soft'` au registre —
                refusés à l'agent par sa garde de permissions. Reste à
                constater par le responsable avant de passer « APPLIQUÉ ».
Objectif      : la fenêtre « Ressources » pré-remplit les valeurs exactes et
                n'envoie que les réglages changés (SPK-144, §49.2 bis) ; la
                création refuse `memory_enforce=soft` (SPK-146, §7.6) ; l'aide
                du gabarit d'alerte nomme les dix champs (SPK-147, §47.3.1) ; le
                panneau « Installer cette Forge » dit « Forge en service » quand
                `sparkd` répond (SPK-148, §50.1 bis). Aucune migration, aucune
                variable.
Dépend de     : OP-33 (même chemin de mise à jour).
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : `/healthz` rend le commit déployé ; le préflight reste vert.
                Avant ou après, relever au registre si un Spark porte
                `memory_enforce = 'soft'` — il le garde, rien ne le réécrit,
                mais il se figera au premier dépassement (§7.6).
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console.
Risques       : une création qui envoyait `memory_enforce=soft` par l'API est
                désormais refusée — la console, elle, ne l'envoie pas.
```

### OP-33 · Retrait de route confirmé par Caddy, refus lus dans la ligne, saisie des alertes gardée, réseau en deux valeurs (SPK-139 à SPK-142)

```
État          : JOUÉE LE 2026-10-03, VÉRIFICATION INCOMPLÈTE — sur
                instruction du responsable (« oui, maintenant »). Fait :
                1. sauvegarde `/var/backups/sparkd/spark-20261002-231534.db`
                (structure ok, journal 1 349 entrées, chaîne intacte) ;
                2. runbook A.2 depuis `main`, préflight final 17 sur 17 ;
                3. console relancée (`sparkui stop`, `sparkui`). **Non fait** :
                la relecture de `/healthz` après la mise à jour — refusée à
                l'agent par sa garde de permissions. Reste à constater par le
                responsable avant de passer « APPLIQUÉ ».
Objectif      : `DELETE /v1/ingress/{domain}` ne retire la route du registre
                qu'une fois Caddy confirmé (SPK-141, docs/DAT.md §18.8) ; la
                console rend le refus de « Retirer la route » et de
                « Réappliquer » dans la ligne (SPK-139), et garde la saisie des
                alertes au refus (SPK-140) ; la réservation et le plafond
                réseau se règlent séparément, le plafond est posé sur `eth0`,
                et une incohérence est un refus nommé au lieu d'un `500`
                (SPK-142, §49.7). Aucune migration, aucune variable.
Dépend de     : OP-32 (même chemin de mise à jour).
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) ;
                3. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : `/healthz` rend le commit déployé ; le préflight reste vert.
                Le comportement se prouve sur la VM du banc, pas sur la Forge :
                arrêter Caddy pour provoquer un refus n'appartient pas à cette
                opération.
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console. Rien n'est écrit que le retour arrière aurait à défaire.
Risques       : un retrait coûte désormais une lecture de la configuration
                vivante de Caddy en plus de la pose.
```

### OP-32 · Secrets reposés à chaque démarrage, UDP au préflight, débit déclaré, classes peintes (SPK-133 à SPK-136)

```
État          : JOUÉE LE 2026-09-30, VÉRIFICATION INCOMPLÈTE — sur
                instruction du responsable. Fait : 1. sauvegarde
                `/var/backups/sparkd/spark-20260930-210609.db` (structure ok,
                journal 1 336 entrées, chaîne intacte) ; 2. runbook A.2 depuis
                `main`, dont le préflight final rend 17 contrôles verts et
                `SEC-PORTS` « TCP : 22, 80, 443 · UDP : 68 ». Avant : build
                `0.post1.dev880+gcc7d119fe`, schéma 20. **Non fait** : la
                relecture de `/healthz`, `/readyz` et `/v1/forge` après la mise
                à jour, et le `test -f` dans une cellule — refusés à l'agent
                par sa garde de permissions. L'étape 3 (relancer la console)
                est faite le 2026-10-03, avec OP-33.
                Reste à constater par le responsable avant de passer
                « APPLIQUÉ » et de déplacer la baseline.
Objectif      : servir le veilleur des démarrages et le chemin « après
                démarrage » unique (SPK-133) ; `SEC-PORTS` qui lit aussi l'UDP
                (SPK-134) ; la migration `021_source_debit` et le débit déclaré
                (SPK-135) ; la console dont les classes peignent (SPK-136).
                Une migration, additive ; une variable, facultative et absente
                sur cette Forge — sa carte annonce 1 Gbit/s.
Dépend de     : OP-31 et OP-30 peuvent se jouer dans la même mise à jour : la
                build la plus récente les porte toutes.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) — `sparkd.install`
                   applique la migration 021, puis redémarre `sparkd`, dont le
                   veilleur repose l'environnement de chaque cellule en marche ;
                3. relancer la console (« Redémarrer la console »).
Vérification  : `/readyz` rend `schema_version: 21` ; `/v1/forge` rend
                `network.source: "measured"` ; le préflight rend 17 contrôles
                verts et `SEC-PORTS` relève « UDP : 68 » ; dans une cellule qui
                déclare des secrets, `test -f /run/spark/secrets` réussit —
                une lecture, jamais une écriture sur une cellule de locataire.
                La preuve des trois causes de redémarrage est celle du banc
                (`make forge-vm`) : redémarrer un Spark de locataire pour
                l'éprouver n'appartient pas à cette opération.
Retour arrière: réinstaller la build précédente (runbook A.2) ; le `@down` de
                021 retire la colonne `network_source` sans toucher au débit.
Risques       : au redémarrage de `sparkd`, le veilleur réécrit
                l'environnement de chaque cellule en marche — les mêmes
                fichiers, régénérés depuis le registre, comme à chaque geste
                d'environnement.
```

### OP-31 · Recréer un conteneur de pile Compose : `sparkd` et la console (SPK-132)

```
État          : EN ATTENTE — SPK-132 est livré sur `main`. À jouer sur
                instruction du responsable ; si OP-27 à OP-30 ne sont pas encore
                jouées, dans la même mise à jour : la build qui porte l'une
                porte les autres.
Objectif      : sparkd admet au journal l'action `spark.container_recreate`
                et corrige la phrase du dossier pour un agent (« recréer », et
                non « au démarrage suivant ») ; la console offre le geste
                « Recréer » dans l'onglet Docker (docs/DAT.md §37.7.5) et
                corrige la phrase de l'onglet Environnement (§43.7). Aucune
                migration, aucune variable.
Dépend de     : rien. Mais l'ORDRE compte : une console à jour devant un
                sparkd qui ne l'est pas recrée bien le conteneur, et le journal
                REFUSE de l'inscrire — l'écran dit alors « le journal n'a pas
                pu l'enregistrer ».
Ordre         : 1. mettre à jour sparkd (runbook A.2) ;
                2. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : par le parcours canonique, sur la cellule d'essai `essai-a` :
                depuis son terminal, une pile Compose d'une ligne qui lit
                `env_file: [/etc/spark/env]` ; depuis l'onglet Environnement,
                poser `ESSAI_RECREER=1` ; l'onglet Docker, le conteneur,
                « Recréer », la confirmation qui nomme le fichier de
                composition, puis « Recréer : c'est fait » ; depuis le terminal,
                `docker exec <conteneur> env | grep ESSAI_RECREER` rend 1 ; le
                journal du Spark porte `spark.container_recreate`. Le conteneur
                de `redaction-devis` n'est recréé qu'à la demande explicite du
                responsable : c'est de la production.
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console. Un conteneur recréé ne se « dé-recrée » pas : il tourne
                d'après son fichier, comme après un `docker compose up -d`.
Risques       : le geste recrée d'après le fichier de composition TEL QU'IL
                EST : une modification de ce fichier, faite dans la cellule et
                jamais appliquée, l'est pour ce service. La confirmation nomme
                le fichier pour cette raison.
```

### OP-30 · Une note proposée se relit en deux colonnes : `sparkd` et la console (SPK-131)

```
État          : EN ATTENTE — SPK-131 est livré sur `main`. À jouer sur
                instruction du responsable ; si OP-27 à OP-29 ne sont pas encore
                jouées, dans la même mise à jour : la build qui porte l'une
                porte les autres.
Objectif      : `GET /v1/sparks/{nom}/suggestions` rend, pour les trois
                notes, `replacement` — le texte que l'acceptation écrirait
                (docs/DAT.md §55.8, §55.9.3) — et la console le compare au
                texte actuel en deux colonnes. Lecture seule : aucune
                migration, aucune variable, aucune route nouvelle, rien au
                journal.
Dépend de     : rien. Une console à jour devant une Forge qui ne l'est pas
                compare le `.?` tel quel et le dit au-dessus de la
                comparaison ; une console ancienne ignore le champ.
Ordre         : 1. mettre à jour sparkd (runbook A.2) ;
                2. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : par le parcours canonique, sur une cellule d'essai
                (`essai-a`) : depuis son terminal, recopier
                `/etc/spark/notes/README.md` dans `README.md.?` et en changer
                une ligne ; puis l'accueil de la console, le Spark, l'onglet
                Notes — la carte README.md porte le compte « 1 ligne retirée,
                1 ajoutée », les deux colonnes, la ligne changée face à face,
                et AUCUN en-tête « spark:note » dans la colonne de droite, ni
                la mention d'une Forge qui ne rend pas le texte accepté.
                « Refuser » vide le `.?` ; la note n'a pas changé.
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console. Rien n'a été écrit que le retour arrière aurait à
                défaire.
Risques       : aucun connu — le champ est calculé à la lecture, par la
                fonction que l'acceptation emploie déjà.
```

### OP-29 · Le diagnostic en direct des routes : `sparkd` et la console (SPK-130) — **APPLIQUÉ le 2026-09-30**

```
État          : APPLIQUÉ — constaté le 2026-09-30 : la Forge sert la build
                0.post1.dev880+gcc7d119fe, installée à 09:14:51Z par une mise
                à jour ordinaire (runbook A.2 ou geste de la console) ; une
                seule mise à jour a joué OP-27, OP-28 et OP-29.
                Vérifié par le parcours canonique (spk128-alt-svc.mjs) :
                l'onglet Routes de sso-p2enjoy relève « Caddy ici · 302 » et
                « TLS valide · 66 j », sans sondes factices.
Objectif      : servir `GET /v1/ingress/diagnostic` (docs/DAT.md §18.7) et
                relancer la console qui l'affiche. Lecture seule : aucune
                migration, aucune variable, aucun service nouveau, rien au
                journal. La sonde envoie un `GET /` par route et par visite de
                l'onglet Routes, signé `sparkd-diagnostic` : les locataires le
                verront dans leurs journaux.
Dépend de     : rien — mais une Forge sans OP-28 montrera, à juste titre,
                « Caddy : route absente » après son prochain redémarrage.
Ordre         : 1. mettre à jour sparkd (runbook A.2) — c'est celle d'OP-27 et
                   d'OP-28 ;
                2. relancer la console (`sparkui stop`, puis `sparkui`).
Vérification  : par le parcours canonique — l'accueil de la console, le Spark
                `sso-p2enjoy`, l'onglet Routes — la ligne « Caddy et
                certificats relevés à … » apparaît, SANS mention de sondes
                factices ; `oauth.lelabs.tech` porte « Caddy ici · 302 » et
                « TLS valide » avec l'émetteur Let's Encrypt au survol ;
                « Revérifier » redate la ligne ; le journal de `sparkd` ne gagne
                aucune entrée. Preuve jouée par
                `make forge-reelle SCRIPT=spk128-alt-svc ARGS="sso-p2enjoy oauth.lelabs.tech crm.lelabs.tech"`
                — le visiteur, le dossier, puis l'onglet Routes, capturés.
Retour arrière: réinstaller la build précédente (runbook A.2) et relancer la
                console ; la console précédente n'appelle pas cette route.
Risques       : une requête par route et par visite vers chaque pile ; une pile
                qui traiterait `GET /` comme une écriture en recevrait une.
```

### OP-28 · Caddy porté par `caddy-api.service`, et `sparkd` qui réconcilie à son démarrage (SPK-129) — **APPLIQUÉ le 2026-09-30**

```
État          : APPLIQUÉ — constaté le 2026-09-30 : la Forge sert la build
                0.post1.dev880+gcc7d119fe, installée à 09:14:51Z par une mise
                à jour ordinaire (runbook A.2 ou geste de la console) ; une
                seule mise à jour a joué OP-27, OP-28 et OP-29.
                Vérifié en lecture seule : caddy.service masqué, caddy-api
                actif avec Restart=on-failure, `ingress.reconcile` au
                démarrage de sparkd (runtime, 5 routes, 09:14:55Z), préflight
                17 sur 17. Le redémarrage de contrôle de la Forge n'a PAS été
                fait : il arrête les Sparks des locataires.
Objectif      : `caddy.service` désactivé et masqué, `caddy-api.service`
                (`caddy run --resume`) activé avec `Restart=on-failure` ;
                `sparkd.service` ordonné après lui ; `sparkd` réconcilie
                l'ingress à son démarrage. Aucune migration, aucune variable.
Dépend de     : rien.
Ordre         : 1. vérifier, sans rien écrire, que la sauvegarde de Caddy porte
                   la configuration de `sparkd` :
                   `sudo python3 -c 'import json; c=json.load(open("/var/lib/caddy/.config/caddy/autosave.json")); print(list(c["apps"]["http"]["servers"]))'`
                   doit rendre `['spark']`. C'est d'elle que `caddy-api.service`
                   repart ;
                2. mettre à jour sparkd (runbook A.2) : `sparkd.install` aligne
                   l'unité de Caddy, puis redémarre `sparkd`, qui réconcilie.
                   L'ingress n'est coupé que le temps du passage d'une unité à
                   l'autre.
Vérification  : `systemctl is-enabled caddy` rend `masked` ;
                `systemctl is-enabled caddy-api` et `is-active` rendent
                `enabled` et `active` ; `systemctl show caddy-api -p Restart`
                rend `Restart=on-failure` ; le préflight rend `ING-UNITE` et
                `ING-CONCORDE` verts ; chaque domaine servi rend le même statut
                qu'avant ; le journal porte un `ingress.reconcile` au démarrage
                de `sparkd`.
                Le redémarrage de contrôle de la Forge elle-même arrête les
                Sparks des locataires : il ne fait PAS partie de cette
                opération, et se décide à part.
Retour arrière: réinstaller la build précédente (runbook A.2), puis
                `sudo systemctl disable --now caddy-api && sudo systemctl unmask caddy && sudo systemctl enable --now caddy`,
                puis `curl -s -X POST http://127.0.0.1:9876/v1/ingress/reconcile`
                — `caddy.service` repart du `Caddyfile`, sans aucune route,
                tant que cette réconciliation n'est pas faite.
Risques       : une coupure de l'ingress le temps du passage d'une unité à
                l'autre. Si l'étape 1 ne rend pas `['spark']`, `caddy-api`
                repartirait d'une autre configuration jusqu'à la réconciliation
                du démarrage de `sparkd`, qui suit aussitôt.
```

### OP-27 · Mettre à jour `sparkd` : l'ingress cesse d'annoncer HTTP/3 et pose `Alt-Svc: clear` (SPK-128) — **APPLIQUÉ le 2026-09-30**

```
État          : APPLIQUÉ — constaté le 2026-09-30 : la Forge sert la build
                0.post1.dev880+gcc7d119fe, installée à 09:14:51Z par une mise
                à jour ordinaire (runbook A.2 ou geste de la console) ; une
                seule mise à jour a joué OP-27, OP-28 et OP-29.
                Vérifié : aucune écoute UDP/443 ; oauth.lelabs.tech et
                crm.lelabs.tech rendent `alt-svc: clear` à un Chromium neuf, en
                HTTP/2 ; le dossier de sso-p2enjoy porte les quatre lignes.
Objectif      : poser la configuration de l'ingress du §18.2 révisé :
                `protocols: ["h1", "h2"]` et la route commune qui pose
                `Alt-Svc: clear`. Les navigateurs qui ont mémorisé l'annonce
                l'effacent à leur prochaine réponse de la Forge.
                Aucune migration, aucune variable, aucun service nouveau,
                aucune règle réseau. La console ne change pas.
Dépend de     : rien.
Ordre         : 1. mettre à jour sparkd (runbook A.2) ;
                2. rien d'autre : la build porte aussi SPK-129, et `sparkd`
                   réconcilie l'ingress à son démarrage (docs/DAT.md §51.5).
                   Mesuré sur Caddy 2.6.2 : ce `POST /load` à chaud ferme
                   l'écoute UDP/443 sans redémarrer Caddy ni couper les
                   routes.
Vérification  : le journal porte, au démarrage de `sparkd`, un
                `ingress.reconcile` qui compte les mêmes routes qu'avant ;
                `sudo ss -lnuH | grep ':443 '` ne rend plus rien ;
                depuis le poste, `curl -sI https://oauth.lelabs.tech/` et
                `curl -sI https://crm.lelabs.tech/` portent `alt-svc: clear`,
                et plus aucun `h3=` ; le statut de chaque domaine servi est
                inchangé ; un domaine non routé rend toujours `404` ; le
                dossier d'un Spark à route, ouvert dans la console, nomme
                `Alt-Svc: clear` et dit que l'ingress ne sert pas HTTP/3.
Retour arrière: réinstaller la build précédente (runbook A.2) puis
                réconcilier à la main — la build précédente ne le fait pas à
                son démarrage :
                `curl -s -X POST http://127.0.0.1:9876/v1/ingress/reconcile`.
                Caddy réécoute UDP/443 et réannonce HTTP/3. Rien n'est écrit
                au registre.
Risques       : aucun sur les routes servies — même amont, même filtre, même
                ordre de préséance ; la route commune ne sert rien, elle pose
                un en-tête et passe la main. Un client qui ne parlerait QUE
                HTTP/3 n'atteindrait plus la Forge : il ne l'atteignait déjà
                pas, la poignée de main n'aboutissait pas.
```

### OP-26 · Migration `020_projets` : ranger les Sparks en projets (SPK-116) — **APPLIQUÉ le 2026-09-23**

```
État          : APPLIQUÉ le 2026-09-23 (21:52Z), sur instruction du
                responsable. Registre sauvegardé d'abord
                (spark-20260923-215139.db, structure saine, chaîne intacte) ;
                build 0.post1.dev865+ge989c1a83 installée par le runbook A.2 ;
                préflight 15/15 ; `/readyz` rend `schema_version: 20` ;
                `project` et `spark_project` présents ; `/v1/projects` rend
                `{"projects": []}` et les trois Sparks portent `projects: []`.
                Console relancée ; relue par le parcours canonique en lecture
                seule — rangée Tous | Projets, gestion vide, modale de rangement
                qui explique et n'offre que « Fermer ». Aucun projet créé.
                Une migration, aucune variable, aucun service nouveau, aucune
                règle réseau.
Objectif      : créer `project` et `spark_project` (docs/SCHEMA.md §10 octies)
                et servir `/v1/projects` et `PUT /v1/sparks/{nom}/projects`
                (docs/DAT.md §61.3). Un projet range et ne fait rien d'autre :
                ni pilote appelé, ni cellule écrite. La console (onglets Tous /
                un par projet / Projets, section Projets de la facette Infos)
                est locale : elle se relance (`sparkui stop`, puis `sparkui`).
Dépend de     : rien. Se joue dans la MÊME mise à jour qu'OP-25 : la build
                qui porte l'une porte l'autre.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) — `sparkd.install`
                   applique la migration 020 ;
                3. relancer la console.
Vérification  : `GET /healthz` rend le commit déployé ; `GET /v1/forge` rend
                la version de schéma 020 ; `GET /v1/projects` rend
                `{"projects": []}` ; `GET /v1/sparks` porte `projects: []` pour
                chaque Spark. Aucun projet n'est créé sur la Forge pour la
                preuve : la lecture suffit, et un rangement de démonstration
                chez un locataire n'aurait rien à y faire.
Retour arrière: le `@down` de 020 supprime les deux tables — seul le
                rangement est perdu, aucun Spark n'en dépend ; puis réinstaller
                la build précédente (runbook A.2).
Risques       : aucun sur les Sparks — la migration n'ajoute que deux tables
                et un index, et ne touche aucune table existante.
```

### OP-25 · Mettre à jour `sparkd` : ce que la cellule lit des routes, ce qu'une acceptation laisse en attente, et les propositions de toute la Forge (SPK-112, SPK-114, SPK-115) — **APPLIQUÉ le 2026-09-23**

```
État          : APPLIQUÉ le 2026-09-23 : la build 0.post1.dev863+gb1cc34ed7
                (SPK-112, SPK-114, SPK-115) était installée à 21:25Z, puis
                remplacée à 21:51Z par celle d'OP-26, qui les porte aussi.
                Vérifié : la build servie, et `GET /v1/suggestions` qui lit les
                trois cellules (aucune proposition en attente), vu aussi dans
                l'onglet Forge → Propositions. NON rejoué : la vérification
                dans une cellule (en-tête de `routes.?`, `B=` conservé), qui
                exige une cellule d'ESSAI — aucune n'existe aujourd'hui, et les
                cellules de locataires ne reçoivent pas d'écriture d'épreuve.
                Aucune migration, aucune variable, aucun service nouveau.
Objectif      : servir les textes corrigés de SPK-112 (docs/DAT.md §55.3.1,
                §44.2 bis) : l'en-tête de `/etc/spark/routes.?`,
                `/etc/spark/routes`, `BRIEFING.md` et le dossier disent de la
                pile qu'elle sert « en HTTP simple », et que le dernier mot d'une
                route règle son côté public. Tant que la Forge tourne la build
                0.post1.dev856+g565e5c688, une cellule y lit encore « servez en
                CLAIR » sous la grammaire `[tls|clair]`.
                SPK-114 (docs/DAT.md §55.5, §55.8) : `apply` lit `conserver` et
                laisse dans le `.?` ce qui n'a pas été retenu. L'ancienne build
                l'ignore et vide tout le fichier.
                SPK-115 (docs/DAT.md §60.2) : `GET /v1/suggestions`, lecture
                seule, sert l'onglet Propositions de la Forge. Contre l'ancienne
                build, l'onglet affiche le refus `404` de sparkd.
                La console (case TLS, « Activer le TLS », lignes conservées,
                onglet Propositions) est
                locale : elle ne se déploie pas, elle se relance (`sparkui
                stop`, puis `sparkui`).
Dépend de     : rien.
Ordre         : 0. NE PAS trancher de proposition partielle avec la console
                   relancée avant l'étape 1 : elle annonce que les lignes non
                   retenues restent, et l'ancienne build les viderait ;
                1. mettre à jour sparkd depuis la console (runbook A.2) ;
                2. rien d'autre : ouvrir l'onglet Routes ou Environnement d'un
                   Spark réécrit `/etc/spark/routes` et repose les en-têtes des
                   `.?` vides (§55.5) ; le briefing est réécrit à sa prochaine
                   projection, dont tout changement de route.
Vérification  : `GET /v1/forge` rend la nouvelle build ; depuis le terminal
                d'une cellule d'ESSAI, après l'ouverture de son onglet Routes
                dans la console, `head -20 /etc/spark/routes.?` montre « LE
                DERNIER MOT RÈGLE LE CÔTÉ PUBLIC » et `grep -ci 'en clair'
                /etc/spark/routes` rend 0 ; sur la même cellule d'essai, une
                proposition `A=1` / `B=` dont on n'accepte que `A` laisse `B=`
                dans `/etc/spark/env.?` — jamais sur une cellule de locataire ;
                l'onglet Forge → Propositions liste `B=` sous cette cellule
                (« 1 ligne(s) ») et son lien ouvre l'onglet Environnement.
Retour arrière: réinstaller la build précédente (runbook A.2) : rien n'est
                écrit au registre, les textes redeviennent les anciens.
Risques       : aucun sur les routes servies — ni le registre ni la
                configuration du proxy ne changent.
```

### OP-24 · Migration `019_portee_port_publie` et règle `ct status dnat` de `spark_filter` (SPK-111) — **APPLIQUÉ le 2026-09-18**

```
État          : APPLIQUÉ. Mise à jour jouée le 2026-09-18 par le runbook A.2
                (build `0.post1.dev854+g37eafe5ca`) : migration 019 appliquée
                au démarrage, `firewall.nft` réécrit, `forward` = établi,
                `ct status dnat accept`, puis les trois drop ; préflight 15
                verts ; aucun port publié d'Internet sur cette Forge, donc
                rien à recopier. Preuve jouée le même jour par la console sur
                les deux cellules d'essai (`e2e/forge-reelle/spk111-lien-prive.mjs`) :
                réseau `essai`, `essai-b` membre, un service dans `essai-a`
                hors du réseau, son port 8080 publié dans `essai` depuis
                l'onglet Routes ; depuis `essai-b`, `10.78.1.1:8080` répond
                200, 8081, l'eth0 d'essai-a et le sshd de la Forge par spn
                sont fermés ; `essai-a` a lu `10.78.1.16` ; tout défait,
                Forge relue vide. Captures `e2e/captures/spk111-forge-*`,
                `spk111-terminal-*`.
Objectif      : donner une PORTÉE aux ports publiés — `published_port.scope`
                et `network_id`, `UNIQUE (scope, public_port)`, table
                reconstruite (docs/SCHEMA.md §6 bis) — et poser dans la
                chaîne `forward` de `spark_filter` la règle `ct status dnat
                accept`, après l'établi et avant les drop (docs/DAT.md §59.3) ;
                `sparkd` sert `/v1/networks/{name}/links` et `scope` sur
                `/v1/ports`.
Dépend de     : OP-23 — un lien est un port publié dans un réseau privé.
Ordre         : 1. sauvegarder le registre (§2 bis) — la migration reconstruit
                   une table ;
                2. mettre à jour sparkd (runbook A.2) : la migration 019
                   s'applique au démarrage, l'installateur réécrit
                   `firewall.nft` et recharge `spark-firewall.service` ;
                3. vérifier que les ports publiés d'Internet sont inchangés —
                   `GET /v1/ports`, chacun en `scope: internet` — et que leurs
                   devices `pub-*` sont toujours posés ;
                4. preuve sur les deux cellules d'essai — jamais sur une
                   cellule de locataire.
Vérification  : `nft list chain inet spark_filter forward` montre `ct status
                dnat accept` entre `ct state established,related accept` et le
                premier drop ; préflight 15 verts. Puis, par la console : un
                réseau d'essai, essai-b membre, un service dans essai-a, le port
                publié dans le réseau depuis l'onglet Routes d'essai-a avec la
                portée du réseau ; depuis le terminal d'essai-b,
                `<passerelle>:<port>` répond, un autre port et l'eth0 d'essai-a
                ne répondent pas ; le journal du service dans essai-a lit
                l'adresse d'essai-b ; lien retiré, réseau défait.
Retour arrière: sparkd arrêté, le `@down` de la migration 019 RETIRE LES LIENS
                puis rend l'ancienne table — les ports d'Internet sont
                conservés ; les devices `lnk-*` posés se retirent par `incus
                config device remove` ; retirer la règle `ct status dnat` du
                fichier rendu et recharger `spark-firewall.service`. Aucune
                donnée de locataire touchée.
Risques       : la reconstruction de la table est le seul geste qui touche
                des lignes existantes ; elle recopie tout, et la sauvegarde du
                pas 1 couvre le reste. La règle `dnat` n'ouvre rien tant
                qu'aucun lien n'existe : sans device proxy, rien n'est traduit.
```

### OP-23 · Migration `018_reseaux_prives` et règles `spn*` de `spark_filter` (SPK-110) — **APPLIQUÉ le 2026-09-18**

```
État          : APPLIQUÉ. Mise à jour jouée le 2026-09-18 par le runbook A.2
                (build `0.post1.dev850+g67c28aae0`, puis `dev851+g4e2b295a0`
                pour la lecture d'`os-release` d'une cellule arrêtée) :
                migration 018 appliquée au démarrage, `firewall.nft` réécrit
                avec les règles `spn*`, préflight 15 verts, catalogue « 0 sur
                255 ». Preuve jouée le même jour par la console, sur les deux
                cellules d'essai (`e2e/forge-reelle/spk110-reseau-prive.mjs`) :
                réseau `essai` créé sur `10.78.1.0/24`, `essai-a` attachée en
                marche, `essai-b` attachée arrêtée puis démarrée ; depuis le
                terminal d'`essai-a`, `essai-b.essai` → `10.78.1.17`, `ping`
                par nom joint, `10.78.1.1:22` refusé, Internet par `spn1` sans
                réponse, par `eth0` en 200 ; `essai-b` détachée, injoignable ;
                réseau supprimé, `incus network list` sans `spn1`. Captures
                `e2e/captures/spk110-forge-*`, `spk110-dossier-essai-*`,
                `spk110-terminal-nom-joint`.
Objectif      : créer `private_network`, `private_network_member` et la colonne
                `forge.private_pool_cidr` (docs/SCHEMA.md §6 ter) ; poser dans
                `spark_filter` les règles `input` et `forward` des interfaces
                `spn*` (docs/DAT.md §58.3) ; `sparkd` sert `/v1/networks`.
Dépend de     : OP-22 — un réseau privé rouvre À DESSEIN ce que l'isolation
                ferme, et n'a pas de sens avant.
Ordre         : 1. sauvegarder le registre (§2 bis) ;
                2. mettre à jour sparkd (runbook A.2) : la migration 018
                   s'applique au démarrage ; l'installateur réécrit
                   `firewall.nft` avec les règles `spn*` et recharge
                   `spark-firewall.service` (mécanisme d'OP-21) ;
                3. depuis la console, écran Forge : la section « Réseaux
                   privés » compte « 0 attribués sur 255 » ;
                4. preuve sur deux cellules d'essai créées par le produit —
                   jamais sur une cellule de locataire.
Vérification  : `nft list chain inet spark_filter input` montre les acceptations
                `iifname "spn*"` (établi, 53, 67, ICMP) puis le drop ;
                `nft list chain inet spark_filter forward` montre
                `iifname "spn*" drop` et `oifname "spn*" drop` ; préflight
                NET-ISOLATION toujours « ok », 15 contrôles verts ;
                `GET /v1/networks` répond avec le pool. Puis, par la console :
                créer un réseau d'essai, attacher essai-a et essai-b depuis leurs
                dossiers, et depuis le terminal d'essai-a `ping -c1
                essai-b.<réseau>` répond ; `curl` vers Internet par
                `--interface spn<n>` ne répond pas ; `nc -zw3 10.78.<n>.1 22`
                refusé ; détacher, supprimer le réseau — `incus network list`
                ne montre plus `spn<n>`.
Retour arrière: sparkd arrêté, le `@down` de la migration 018 retire la
                colonne et les deux tables — comme toute migration, il n'est
                jamais joué seul ; `incus config device remove <cellule>
                spn<n>` puis `incus network delete spn<n>` pour ce qui a été
                créé ; retirer les règles `spn*` du fichier rendu et recharger
                `spark-firewall.service`. Aucune donnée de locataire touchée.
Risques       : aucun sur les cellules existantes — rien ne change pour un
                Spark membre de rien. Un réseau privé créé puis oublié laisse un
                bridge `spn<n>` sur la Forge : le catalogue le montre, avec ses
                membres.
```

### OP-22 · Isoler le parc : chaque Spark isolé du réseau des autres (SPK-109) — **APPLIQUÉ le 2026-09-18**

```
État          : APPLIQUÉ. Mise à jour jouée le 2026-09-17 (build
                `0.post1.dev845+geb7586543`, chaîne forward posée), puis le
                rattrapage joué le 2026-09-18 à 00:0x, sur FEU VERT du
                responsable (« oui à tout », 2026-09-18), par le parcours
                canonique — console redémarrée sur la build du jour, écran
                Forge, section « Isolation du réseau », « Les isoler
                maintenant », confirmation, geste. Rendu : « 3 cellules
                isolées : essai-b, redaction-devis, sso-p2enjoy. 1 l'était
                déjà. » Relevé après : `bridge -d link` → 4 × `isolated on` ;
                les deux clés à `true` sur les quatre cellules ; préflight
                15 contrôles verts, NET-ISOLATION « 4 cellule(s) isolée(s),
                verrou forward posé » ; journal : trois `spark.isolate` en
                `ok`, aucun pour la cellule déjà isolée. Depuis le terminal
                de `redaction-devis` : `10.77.0.16` (le SSO) injoignable en
                TCP comme en ICMP, passerelle jointe, DNS résolu, Internet 200,
                ingress 302. Captures `e2e/captures/spk109-forge-*`,
                `spk109-dossier-locataire-isole`,
                `spk109-terminal-voisine-injoignable`.
Objectif      : poser security.port_isolation et security.ipv4_filtering sur
                l'eth0 de chaque Spark, et la chaîne forward de spark_filter
                (docs/DAT.md §57). Change le comportement des Sparks existants.
Dépend de     : OP-21 (les cellules doivent joindre l'ingress AVANT d'être
                isolées, sinon un service voisin devient injoignable par les
                deux chemins) ; sparkd mis à jour avec SPK-109.
Ordre         : 1. relevé des flux Spark <-> Spark DANS chaque cellule —
                   `incus exec <cellule> -- ss -tn` —, conntrack n'étant pas
                   installé sur la Forge ; premier relevé du 2026-09-17 au
                   journal : zéro ;
                2. mise à jour de sparkd (runbook A.2) : l'installateur pose la
                   chaîne forward de spark_filter (mécanisme d'OP-21) et les
                   Sparks créés désormais naissent isolés ;
                3. depuis la console, écran Forge, section « Isolation du
                   réseau » : le geste « Isoler le parc », sur FEU VERT EXPLICITE
                   du responsable — il touche les cellules des locataires. Une
                   entrée d'audit par Spark ; un Spark protégé reste « non
                   encore isolé », visiblement, jusqu'à ce que sa protection
                   soit levée.
Vérification  : depuis le terminal de chaque cellule : `nc -zw3 <voisin> 22`
                refusé ; DNS résolu ; sortie HTTPS en 200 ; ingress en 200
                (OP-21) ; `bridge -d link` montre `isolated on` ; préflight
                NET-ISOLATION en « ok ».
Retour arrière: `incus config device unset <spark> eth0 security.port_isolation`
                (et ipv4_filtering) par Spark ; retirer la chaîne forward du
                fichier rendu et recharger spark-firewall.service. Aucune
                donnée touchée.
Risques       : un montage de locataire qui s'appuyait sur le latéral cesse de
                fonctionner — c'est le but, et c'est pourquoi le relevé
                précède. Sur la Forge de validation, le parc est de deux
                cellules : sso-p2enjoy et redaction-devis.
```

### OP-21 · Ouvrir l'ingress de la Forge aux cellules, 80 et 443 (SPK-108) — **APPLIQUÉ le 2026-09-17**

```
État          : APPLIQUÉ le 2026-09-17 à 20:34Z, par la mise à jour de sparkd
                (build `0.post1.dev841+g90fc7262d`), sans redemander — c'est
                l'arbitrage du responsable du même jour. Relevé après
                application : `/etc/sparkd/firewall.nft` réécrit (empreinte
                changée), `spark-firewall.service` actif, la table effective
                accepte tcp {53, 80, 443} et udp {53, 67} avant le drop ;
                préflight 14 contrôles verts, NET-REMONTEE « ok » en nommant
                les ensembles. Depuis la cellule `redaction-devis` :
                `https://oauth.lelabs.tech/` répond **302** — le SSO —,
                Internet 200, et `10.77.0.1:22` reste injoignable. Rejoué par
                le parcours canonique (console → terminal du Spark), captures
                `e2e/captures/spk108-*.jpg`.
Objectif      : qu'un Spark joigne les services publics de sa propre Forge —
                le cas du SSO rapporté le 2026-09-17 — par un accept borné à
                tcp 80 et 443 depuis sparkbr0, avant le drop de spark_filter
                (docs/DAT.md §56). Sans DNAT, sans MASQUERADE.
Dépend de     : OP-11 (la table spark_filter existe sur cette Forge, posée à
                la main le 2026-08-21) ; sparkd mis à jour avec SPK-108.
Commande      : la mise à jour de sparkd du runbook A.2, et rien d'autre —
                décision du responsable du 2026-09-17, pas de recette manuelle :
                  sudo /opt/sparkd/venv/bin/pip install --upgrade \
                    "git+https://github.com/P2Enjoy/spark-environment.git@main#subdirectory=services/sparkd"
                  sudo /opt/sparkd/venv/bin/python -m sparkd.install
                L'installateur rend /etc/sparkd/firewall.nft, le compare au
                fichier posé par OP-11, l'écrit s'il diffère et recharge
                spark-firewall.service (docs/DAT.md §56.3). Le redémarrage de
                sparkd joue OP-19 (migration 017) du même geste.
                NE PAS utiliser `nft add rule` en session : la règle
                disparaîtrait au redémarrage sans que rien ne le dise.
Vérification  : `nft list table inet spark_filter` montre l'accept avant le
                drop ; depuis le terminal d'un Spark par la console :
                `curl -sS -o /dev/null -w '%{http_code}' https://<domaine servi>/`
                rend 200, et `nc -zw3 10.77.0.1 22` est refusé ; préflight
                NET-REMONTEE en « ok » en nommant {53, 67, 80, 443}.
Retour arrière: retirer la ligne du fichier et recharger le service. Aucune
                donnée touchée.
Risques       : nul pour les données. Une ligne mal placée APRÈS le drop est
                sans effet — la vérification le voit. Une ligne trop large
                (sans dport) rouvrirait le 22 : NET-REMONTEE rend alors un
                échec, c'est ce pour quoi il lit les règles effectives.
```

### OP-20 · Migration `016_canaux_notification` et reprise du canal d'alerte (SPK-62) — **APPLIQUÉE le 2026-09-14**

```
État          : MIGRATION APPLIQUÉE le 2026-09-14T12:55Z, au démarrage de la
                build 0.post1.dev817+gcd1480daa. Relevé EN LECTURE SEULE sur la
                Forge le 2026-09-14 : `schema_migration` porte la 016, la table
                `notify_channels` existe.

                LA REPRISE DE CONFIGURATION EST FAITE, elle aussi :
                `GET /v1/forge` rend `notify.source = "registre"` et
                `configured = true`. Le canal ne vit donc plus dans une variable
                d'environnement, et les deux pièges décrits ci-dessous ont été
                franchis sans dommage.

                UNE ACTION HUMAINE RESTE DUE, et elle est mineure :
                `/etc/sparkd/sparkd.env` porte ENCORE `SPARKD_NOTIFY_URL` et
                `SPARKD_NOTIFY_TEMPLATE`. Le registre l'emporte (§47.3), donc
                elles ne servent plus à rien — mais elles restent lisibles par
                qui lit ce fichier, et le §21.3 traite déjà l'URL comme
                sensible : elle porte un jeton.
Objectif      : faire passer la configuration du canal d'alerte hors bande des
                variables d'environnement au REGISTRE (docs/DAT.md §47.3,
                docs/SCHEMA.md §11).
Dépend de     : rien. Table nouvelle, sans clé étrangère.
Commande      : appliquée automatiquement au démarrage de sparkd. Faite.
Reste à faire : retirer `SPARKD_NOTIFY_URL` et `SPARKD_NOTIFY_TEMPLATE` de
                `/etc/sparkd/sparkd.env`, puis redémarrer `sparkd`. Vérifier
                ensuite que `notify.source` vaut toujours `registre` et
                `configured` toujours `true` : c'est la seule façon de
                constater que le registre porte bien ce qu'on croit, avant de
                jeter le repli.
Les deux pièges, conservés : ils n'ont plus d'objet sur CETTE Forge, mais ils
                valent pour toute autre reprise. (1) la première écriture POSE
                le mot de passe du §47.3.3 : celui qu'on tape devient le garde
                de toutes les suivantes. (2) dès la première écriture, la
                variable cesse d'être le repli — y compris si l'on enregistre
                sans cocher « actif » —, et le canal devient alors muet.
                MESURÉ le 2026-09-14 : `live.source` passe de
                `environnement`/`configured=true` à `registre`/`configured=false`
                sur une simple écriture de gabarit. Poser l'URL, le gabarit ET
                cocher « actif » dans la MÊME écriture.
Déployé       : depuis le 2026-09-14, cette coupure est ANNONCÉE par le canal
                qu'elle coupe (§47.3.3 bis, six preuves). Ce correctif est sur
                la Forge depuis la build d'OP-21 (2026-09-17) ; elle tourne
                0.post1.dev856+g565e5c688 depuis le 2026-09-23.
Retour arrière: le `down` supprime la table, donc la configuration du canal ET
                le mot de passe. Le repli par variable redevient seul maître :
                s'il a été retiré de `sparkd.env` à l'étape ci-dessus, il faut
                l'y remettre AVANT de redescendre, sans quoi la Forge repart
                sans aucune surveillance hors bande.
Risque        : nul pour le registre — c'est fait. Le seul risque restant est
                celui du retrait des variables : le faire sans avoir constaté
                `source = registre` couperait la surveillance.
```

### OP-19 · Migration `017_notes_spark` du registre (SPK-104) — **APPLIQUÉE le 2026-09-14**

```
État          : APPLIQUÉE. Relevé EN LECTURE SEULE le 2026-09-17 :
                `schema_migration` porte la 017, appliquée le
                2026-09-14T18:40:11Z — au démarrage d'une build déployée ce
                soir-là, après le relevé de midi qui la disait absente. Cette
                fiche l'a dite « non appliquée » pendant trois jours : le
                contrat n'avait pas suivi le déploiement. Depuis le
                2026-09-17, la Forge tourne `0.post1.dev841+g90fc7262d`
                (OP-21), qui porte SPK-104 à SPK-108.
Objectif      : créer `spark_note`, qui porte les trois notes d'un Spark —
                README, CONTRIBUTORS, INSTALL — leur révision et leur origine
                (docs/SCHEMA.md §10 septies, docs/DAT.md §54). Les suggestions
                du §55 n'ont AUCUNE table : le fichier `.?` dans la cellule est
                l'état de la proposition.
Dépend de     : rien. Table nouvelle, référencée seulement par `spark`.
Commande      : appliquée automatiquement au démarrage de sparkd, dès que la
                build déployée porte SPK-104. Elle s'appliquera donc APRÈS la
                016, dans l'ordre numérique, sans rien à séquencer à la main.
Après         : AUCUNE action humaine. Les Sparks en service n'ont aucune note :
                la table naît vide, l'API rend un texte vide en révision 0, et
                l'écran dit « personne n'a encore écrit » — pas « vide ».
                Aucun fichier n'est posé dans une cellule tant qu'une note n'a
                pas été écrite, depuis la console ou depuis la cellule.
Vérification  : `GET /v1/sparks/<nom>/notes` rend les trois notes en révision 0
                avec `cell_read` vrai sur un Spark en marche. Puis, après un
                enregistrement depuis la console,
                `incus exec <cellule> -- stat -c '%U:%G %a'
                /etc/spark/notes/README.md` rend `root:root 600` sur un Spark
                enraciné et `root:spark-docker 640` sur un Spark rootless
                (docs/DAT.md §54.8).
Retour arrière: le `down` supprime la table, donc les notes du registre. Les
                fichiers déjà posés restent dans les cellules, mais ils ne sont
                qu'une projection : ce n'est pas une sauvegarde sur laquelle
                compter. Comme toute migration, il n'est jamais joué seul.
Risque        : faible. Une table nouvelle, aucun champ existant modifié, aucun
                geste existant altéré. Le risque réel est dans la cellule et il
                est borné : le produit écrit désormais sous `/etc/spark/notes/`,
                un chemin qu'il n'occupait pas, et pose à côté de chaque fichier
                qu'il projette un voisin vide en `.?` (SPK-105, §55.5). Un `.?`
                déjà porteur d'une proposition n'est JAMAIS écrasé.
```

### OP-18 · Migration `015_identite_rootless`, ouverture des fichiers et de la seconde porte (SPK-94, SPK-95)

```
État          : MIGRATION APPLIQUÉE le 2026-09-07 sur la Forge de test — le
                registre y porte la version de schéma 015 et le paquet installé
                est 0.post1.dev731+gaf3fa6809.

                UNE ACTION HUMAINE RESTE DUE, et elle vise un Spark EN SERVICE.
                Relevé le 2026-09-07 sur `sso-p2enjoy`, amorcé en rootless AVANT
                cette migration :

                  observation      docker_mode=rootless, docker_uid/gid = NULL
                  /etc/spark       0700 root:root
                  /etc/spark/env   0600 root:root — ILLISIBLE par spark-docker
                  seconde porte    /home/spark-docker/.ssh/authorized_keys ABSENT

                Ce Spark est donc dans l'état exact que SPK-94 et SPK-95
                corrigent : sa pile Compose ne peut pas lire les deux `env_file:`
                que le briefing lui impose, et l'on ne peut pas y entrer en
                `spark-docker`. Le §44.4 interdit de reconstituer le relevé
                rétrospectivement : seul un nouvel amorçage rend le uid et le
                gid, donc rouvre les fichiers.

                Le geste : console → le Spark → « Amorcer ce Spark », en
                rootless. Sur une cellule déjà complète il n'installe rien et se
                contente de relever, puis de reprojeter les droits — mais il
                exécute des commandes dans la cellule d'un locataire, et
                CLAUDE.md §9 le réserve à une instruction humaine explicite. Il
                n'a donc PAS été fait.
Objectif      : garder le UID et le GID du compte `spark-docker` relevés dans la
                cellule, pour que les fichiers d'environnement, le briefing ET
                la seconde porte SSH soient posés `root:spark-docker 0640` sur
                un Spark amorcé en rootless (docs/DAT.md §42.2 ter et §42.2
                quater, docs/SCHEMA.md §10 quinquies).
Dépend de     : 012_briefing (la table qu'elle étend) et 013_briefing_systeme.
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : AUCUNE action humaine, mais un effet à connaître. Les deux
                colonnes naissent NULL sur toutes les lignes existantes, y
                compris celles des Sparks déjà amorcés en rootless : le relevé
                ne se reconstitue pas rétrospectivement (§44.4). Leurs fichiers
                restent donc `0600 root` — donc leur pile Compose reste en
                échec, et leur seconde porte SSH fermée — jusqu'à ce que
                l'amorçage soit redemandé sur eux. C'est un geste de la console,
                sans interruption de service : sur une cellule déjà complète il
                ne pose rien et se contente de relever.
Vérification  : sur un Spark rootless, redemander l'amorçage, puis
                `incus exec <cellule> -- stat -c '%U:%G %a' /etc/spark/env`
                rend `root:spark-docker 640`. Puis, sous le compte de service,
                `docker compose config` sur une pile portant ses deux
                `env_file:` rend les variables au lieu d'un « permission
                denied ». Le même `stat` sur
                `/home/spark-docker/.ssh/authorized_keys` rend lui aussi
                `root:spark-docker 640` : sans quoi `sshd` ne sait pas lire la
                seconde porte et l'entrée en `spark-docker` échoue en
                « Permission denied (publickey) » (§42.2 quater, mesuré le
                2026-09-07). Sur un Spark ENRACINÉ, le premier `stat` doit
                rendre `root:root 600` et le second chemin ne doit pas exister —
                l'ouverture ne doit pas déborder.
Retour arrière: le `down` retire les deux colonnes. Les fichiers déjà posés
                gardent leur groupe : la migration décrit ce que sparkd SAIT,
                pas ce que la cellule PORTE. Pour revenir aussi sur les
                permissions, il faut redemander l'amorçage avec une build
                antérieure. Comme toute migration, il n'est jamais joué seul —
                « Revenir à la build précédente » restaure le registre depuis sa
                sauvegarde (SPK-91), et le piège de l'OP-15 vaut ici : une build
                antérieure REFUSE de servir une base portant la 015.
Risque        : faible et borné aux cellules rootless. Deux colonnes nullables
                sur une table que rien n'indexe. Le risque réel n'est pas dans
                le registre mais dans la cellule : ouvrir `/etc/spark` au groupe
                du compte de service élargit qui peut lire les secrets du
                locataire à l'intérieur de SON Spark — c'est le compte qui fait
                déjà tourner ses conteneurs, donc aucun privilège nouveau, mais
                cela doit être un choix conscient et non un effet de bord.
```

### OP-16 · Migration `014_metriques_historique` et supervision continue (SPK-93) — **APPLIQUÉ le 2026-09-07**

```
État          : APPLIQUÉ le 2026-09-07 sur la Forge de test. Le registre porte la
                version de schéma 014, et l'historien tourne réellement :
                `GET /v1/forge/metrics` rend `enabled=true`, cadence 15 s,
                rétention 7 jours, avec un relevé daté de la minute courante.
Objectif      : la Forge relève l'usage de ses Sparks en continu et le conserve,
                pour que les écrans de supervision puissent tracer des courbes
                (docs/DAT.md §52, docs/SCHEMA.md §10 sexies).
Dépend de     : 001_socle_registre (la table `spark`, dont la cascade dépend).
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : l'historien démarre AVEC sparkd. Aucune action humaine. Les
                courbes sont vides jusqu'au premier tic, puis se remplissent à
                la cadence configurée. Le passé n'est jamais reconstitué : les
                fenêtres longues restent partiellement vides pendant les
                premiers jours, et les écrans le disent (§52.9).
Variables     : SPARKD_METRICS_INTERVAL (défaut 15s) et
                SPARKD_METRICS_RETENTION (défaut 7d). AUCUNE des deux n'est
                obligatoire ; ne rien poser donne le comportement par défaut.
                INTERVAL=0 désactive l'historien, RETENTION=0 désactive la purge
                — la seconde fait croître le registre sans limite, et c'est une
                décision d'exploitant, jamais un défaut.
Vérification  : sparkd démarre, puis `sqlite3 <registre>
                "SELECT count(*), max(sampled_at) FROM metric_sample"` rend un
                compte qui augmente d'un par Spark et par tic. Puis, dans la
                console, Forge → Supervision montre un dernier relevé daté de
                moins d'une cadence.
Espace disque : borné par la rétention. À 15 s et 7 jours, ~5 760 lignes par
                Spark et par jour, soit ~403 000 lignes et ~25 Mio pour dix
                Sparks (calcul du §52.12, PAS une mesure). Le registre vit sur
                md1, le RAID1 système, pas sur le pool ZFS : cette taille se
                prend sur les 200 Gio système.
Retour arrière: le `down` de la migration supprime la table et ses index. Tout
                l'historique est perdu, et c'est sans conséquence pour le
                produit : aucune règle d'admission, d'autorisation ni de cycle
                de vie ne lit cette table. Comme toute migration, il n'est
                JAMAIS joué seul — « Revenir à la build précédente » restaure le
                registre depuis sa sauvegarde (SPK-91, docs/DAT.md §40.7), et
                le piège de l'OP-15 vaut ici à l'identique : une build
                antérieure REFUSE de servir une base portant la 014.
Risque        : nul pour les données existantes. Une table neuve, alimentée par
                un seul écrivain, qu'aucune règle métier ne consulte. Le risque
                porte sur les ÉCRITURES : un tic par cadence sur le RAID1
                système. À vérifier sur la Forge chargée avant de déclarer
                l'unité close — c'est la vérification due nommée au §52.12.
```

### OP-15 · Migration `013_briefing_systeme` du registre (SPK-85) — **APPLIQUÉ le 2026-09-07**

```
État          : APPLIQUÉ le 2026-09-07 sur la Forge de test — le registre porte la
                version de schéma 013. Les trois colonnes naissent NULL sur les
                lignes existantes : le relevé ne se reconstitue pas
                rétrospectivement, et c'est le même amorçage à redemander que
                celui de l'OP-18.
Objectif      : le relevé d'amorçage conserve la distribution, la suite et
                l'architecture de la cellule, pour que le dossier de déploiement
                puisse les donner sans entrer dans le Spark (docs/DAT.md §44.9.2,
                docs/SCHEMA.md §10 quinquies).
Dépend de     : 012_briefing (la table `spark_bootstrap_observation`).
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : RIEN d'automatique. Les trois colonnes naissent NULL sur les
                lignes déjà écrites, et le restent : le produit ne reconstitue
                pas rétrospectivement ce qu'une cellule déclarait à une date
                passée. Elles se remplissent au premier amorçage suivant, et le
                dossier des Sparks amorcés AVANT la migration dit « système non
                relevé » jusque-là. Relever à nouveau ne suffit pas : c'est
                l'amorçage qui écrit cette ligne.
Vérification  : sparkd démarre, et `sqlite3 <registre>
                ".schema spark_bootstrap_observation"` montre `os_id`,
                `os_suite` et `arch`.
Retour arrière: le `down` de la migration retire les trois colonnes ; le reste
                de la ligne — versions, mode, composants gérés — survit intact.
                MAIS il n'est JAMAIS joué tout seul : le §40.6 du DAT interdit à
                « Revenir à la build précédente » de descendre une migration.
Retour arrière: RÉVISÉ le 2026-09-02 (SPK-91). « Revenir à la build
                précédente » restaure désormais AUSSI le registre de sparkd,
                depuis la sauvegarde que la mise à jour prend juste avant de
                muter, et l'écran annonce sa date. Le piège ci-dessous ne vaut
                donc plus que pour une mise à jour SANS sauvegarde — celles
                conduites par une console antérieure à SPK-91.
Piège, MESURÉ le 2026-09-02 : sans restauration du registre, une fois la 013
                appliquée, **la build précédente refuse de servir**. `check_registry` migre puis VÉRIFIE au
                démarrage (docs/SCHEMA.md §12.4), et une base qui porte une
                migration dont le code n'a pas le fichier est rejetée — « cette
                base a été migrée par un autre code que celui-ci ». sparkd ne
                démarre pas, `/healthz` ne répond pas, et le retour arrière
                échoue à ses propres preuves. Ce n'est pas propre à cette
                migration : c'est vrai de toute mise à jour qui en porte une.
                Pour revenir en arrière POUR DE BON dans ce cas : jouer le
                `down` de la 013 sur le registre — sauvegarde du §2 bis
                d'abord —, puis réinstaller l'ancienne build. Sinon, avancer.
Espace disque : chaque mise à jour dépose désormais une sauvegarde datée dans
                /var/lib/sparkd/sauvegardes. Le produit n'en purge aucune : la
                rétention est une décision humaine (docs/DAT.md §40.7.4).
Risque        : nul pour les données. Trois colonnes nullables ajoutées à une
                table informative, qu'aucune règle d'admission ni d'autorisation
                ne consulte. Le risque est celui du retour arrière ci-dessus,
                et il porte sur la DISPONIBILITÉ, pas sur les données.
```

### OP-17 · Mettre à jour `sparkd` pour lire le dépôt d'images (SPK-92) — **APPLIQUÉ le 2026-09-07**

```
État          : APPLIQUÉ le 2026-09-07 sur la Forge de test. `GET /v1/images/depot`
                y rend 200, et le catalogue de la Forge propose cinq images.
                Constaté auparavant EN ATTENTE.
Pourquoi      : « Forge → Images → Ajouter depuis le dépôt » demande à la Forge
                ce que le dépôt publie (`GET /v1/images/depot`), pose les
                références cochées en lot (`POST /v1/images` avec `references`)
                et retire une entrée (`DELETE /v1/images/{id}`). Une Forge
                antérieure à SPK-92 n'a aucune des trois.
Symptôme      : la fenêtre du dépôt rend « Le dépôt n'a pas répondu ». Le repli
                reste opérant : « Saisir une référence » fonctionne sur une
                Forge non mise à jour, et l'entrée y naît non relevée comme
                avant. Le retrait, lui, n'est pas offert par l'ancienne build.
Réseau        : la lecture du dépôt est le SEUL appel sortant de ce geste. La
                Forge doit joindre `images.linuxcontainers.org` en HTTPS au
                moment où l'on ouvre la fenêtre — ce qu'elle doit déjà pouvoir
                faire pour télécharger une image. Aucune ouverture nouvelle.
Ce qu'il faut : 1. committer et pousser le code de SPK-92 ;
                2. console → Forge → « Mettre à jour sparkd ».
Migration     : AUCUNE. `image_catalog` porte déjà toutes les colonnes ; rien
                n'est ajouté, ni renommé, ni migré.
Retour arrière: « Revenir à la build précédente » depuis le même écran. Les
                entrées ajoutées entre-temps RESTENT au catalogue — ce sont des
                lignes ordinaires — et redeviennent seulement non retirables
                depuis la console.
Risque        : nul pour les données. Le retrait est le seul geste destructif
                ajouté, il porte sur une ligne de catalogue, et il est refusé
                tant qu'un Spark référence l'image.
```


### OP-14 · Mettre à jour `sparkd` pour l'inventaire DNS (SPK-77) — **APPLIQUÉ le 2026-09-07**

```
État          : APPLIQUÉ le 2026-09-07 sur la Forge de test. `POST /v1/ingress/match`
                y rend 200, et « Forge → DNS » relève réellement : trois
                enregistrements pointant vers l'adresse de la Forge, dont deux
                rapprochés de leurs routes et un « aucune route ne le sert ».
                Le message « antérieur à SPK-77 » a disparu de l'écran.
                Constaté auparavant EN ATTENTE le 2026-09-02.
Pourquoi      : la page « Forge → DNS » demande à la Forge quelles routes servent
                les noms relevés (`POST /v1/ingress/match`, docs/DAT.md §38.8.4).
                Une Forge antérieure à SPK-77 n'a pas cette route ; l'appel y
                tombe sur `DELETE /v1/ingress/{domain}` et rend **405**.
Symptôme      : la page affiche « Cette Forge exécute un sparkd antérieur à
                SPK-77 ». Aucun relevé n'est possible tant que la mise à jour
                n'est pas faite — et c'est voulu : sans rapprochement, déclarer
                « perdu » offrirait de supprimer des routes en service.
Ce qu'il faut : 1. committer et pousser le code de SPK-77 ;
                2. console → Forge → « Mettre à jour sparkd » ;
                3. rouvrir Forge → DNS et relever.
Migration     : AUCUNE. La route est en lecture seule, ne touche pas le registre,
                et n'ajoute aucune colonne.
Retour arrière: « Revenir à la build précédente » depuis le même écran. La page
                DNS redevient alors inopérante, en le disant.
Risque        : nul pour les données. La route ne lit que la table des routes.
```


### OP-01 · CLOSE le 2026-08-20 — la disposition du stockage est tranchée

```
État          : CLOSE, et par les faits. Réinstallation du 2026-08-30, puis
                arbitrage du responsable du 2026-09-02 (SPK-28).
Ce qui change : cette opération demandait de libérer une paire de partitions pour
                un pool ZFS natif. C'est FAIT : la machine a été réinstallée
                depuis un schéma de partitionnement, « sda5 » et « sdb5 »
                sont libres, et le pool « spark » est un miroir ZFS natif sur
                cette paire.
Motif         : le partitionnement ne se change pas après livraison ; il se
                décide à la commande. La réinstallation était la voie la moins
                risquée sur une machine encore vide.
Ce qui reste  : rien à faire sur cette Forge. Le README décrit la commande qui
                produit le schéma à fournir à la création d'un serveur
                (« scripts/preparer-forge.py », SPK-158), et
                « scripts/creer-pool.sh » crée le miroir sans qu'aucune valeur
                soit codée en dur.
À SAVOIR      : le pool sur fichier, qui fut la disposition de cette machine
                jusqu'au 2026-08-30, est retiré du produit depuis le 2026-09-02
                (DAT §8.5). Une Forge exige désormais deux disques. La corruption
                silencieuse est ici détectée ET réparée, puisque c'est ZFS qui
                gère le miroir.
```

### OP-02 · Restreindre la plage DHCP dynamique du bridge privé — **APPLIQUÉ le 2026-08-19**

> **Une installation neuve n'en a plus besoin** (constaté le 2026-09-14) :
> `forge_install.phase_foundation` crée le bridge avec cette plage. Conservé pour
> les Forges antérieures, et pour mémoire.

> Relevé : `ipv4.dhcp.ranges = 10.77.0.240-10.77.0.254`. Contrôle `NET-DHCP`.
> Conservé ici pour mémoire ; il n'y a rien à faire.


```
Objectif      : rendre la plage DHCP disjointe de celle qu'attribue le registre,
                pour que dnsmasq ne distribue jamais une adresse déjà promise.
Dépend de     : le bridge sparkbr0 existant
Commande      : incus network set sparkbr0 ipv4.dhcp.ranges=10.77.0.240-10.77.0.254
Vérification  : une instance NON gérée par Spark obtient une adresse ≥ .240 ;
                un Spark épinglé sous .240 conserve la sienne.
Retour arrière: incus network unset sparkbr0 ipv4.dhcp.ranges
Risques       : sans cette restriction, une instance non gérée peut recevoir une
                adresse que le registre a déjà attribuée à un Spark. La collision
                se manifeste alors comme une panne réseau intermittente, très loin
                de sa cause.
```

### OP-04 · Déployer `sparkd` en service systemd

```
Objectif      : que sparkd survive a un redemarrage. Mesure le 2026-08-19 : il
                tournait depuis une session ssh. Un plan de controle lance a la
                main disparait au premier redemarrage, et les Sparks continuent
                de tourner sans que rien ne les administre : la panne est
                silencieuse et ne se decouvre qu'a la premiere operation.
Depend de     : Incus >= 6.19, pool de stockage, bridge prive
Commande      : apt-get update ; apt-get install -y --no-install-recommends git
                python3-venv ; python3 -m venv /opt/sparkd/venv ; puis
                /opt/sparkd/venv/bin/pip install --upgrade
                "git+https://github.com/P2Enjoy/spark-environment.git@main#subdirectory=services/sparkd"
                et /opt/sparkd/venv/bin/python -m sparkd.install (en root).
                Le paquet porte les migrations SQL et les unités systemd : aucun
                checkout du dépôt ne vit sur la Forge.
Apres         : POST /v1/host/sync — un registre neuf ignore la capacite de la
                machine tant qu'elle n'a pas ete relevee.
Verification  : /opt/sparkd/venv/bin/python -m sparkd.preflight -> controle RUN-SPARKD vert, qui
                exige « active » ET « enabled » ; puis GET /readyz, qui sonde
                reellement Incus et Caddy.
Retour arriere: systemctl disable --now sparkd. Le registre est conserve dans
                /var/lib/sparkd et n'est jamais efface par le script.
Risques       : l'installateur redémarre le service. Un sparkd lancé à la main
                sur le même port doit être arrêté avant, sinon l'unité ne peut
                pas se lier. Une mise à jour se conclut seulement si /healthz
                sert la version du paquet attendu ; un téléchargement réussi ne
                suffit pas.
État          : APPLIQUÉ le 2026-08-19 sur la Forge de validation.
```

### OP-03 · Migration `002_part_arc` du registre

```
Objectif      : persister séparément le plafond de l'ARC ZFS et la marge
                d'exploitation, jusqu'ici confondus dans memory_reserve_bytes.
                La console des pools énonce la soustraction terme à terme, ce
                qui indique laquelle des deux vannes tourner.
Dépend de     : 001_socle_registre
Commande      : appliquée automatiquement au démarrage de sparkd, qui migre son
                registre lui-même (docs/SCHEMA.md §12).
Après         : POST /v1/host/sync — sans ce relevé les deux colonnes restent à
                zéro. La console affiche alors la soustraction sans ses termes,
                ce qui est exact et non trompeur.
Vérification  : GET /v1/host rend reserves.arc_bytes et reserves.margin_bytes,
                dont la somme vaut reserves.memory_bytes.
Retour arrière: fourni. ALTER TABLE host DROP COLUMN, sans perte : les colonnes
                retirées sont dérivées d'un relevé reproductible.
Risques       : aucun sur les données. Deux colonnes ajoutées à zéro ; aucune
                valeur existante n'est modifiée ni devinée.
```

### OP-05 · Migration `004_protection_spark` du registre

```
Objectif      : donner à chaque Spark un interrupteur de protection (SPK-34,
                docs/DAT.md §35). Quatre colonnes, plus deux déclencheurs qui
                portent leur invariant : les quatre NULL, ou les quatre
                renseignées. SQLite n'ajoutant pas de CHECK à une table
                existante, la contrainte ne peut PAS être une colonne.
Dépend de     : 001_socle_registre
Commande      : appliquée automatiquement au démarrage de sparkd, qui migre son
                registre lui-même (docs/SCHEMA.md §12).
Après         : rien. Aucun relevé, aucune reconfiguration.
Vérification  : GET /v1/sparks rend « protected: false » sur chaque Spark.
                Puis, sur un Spark de test : POST /v1/sparks/{nom}/protection
                rend 200, et une commande y répond ensuite 423.
Retour arrière: fourni. Les quatre colonnes et les deux déclencheurs sont
                retirés. PERTE ASSUMÉE et documentée : les protections armées
                disparaissent, et les Sparks concernés redeviennent modifiables.
                Ce n'est pas une perte de données du locataire.
Risques       : aucun sur l'existant. Les colonnes naissent NULL : AUCUNE
                protection n'est armée rétroactivement — l'inverse
                verrouillerait des Sparks dont personne ne connaîtrait le mot
                de passe.
Point d'exploitation : il n'y a AUCUNE récupération d'un mot de passe perdu par
                l'API (§35.3). Elle se fait ici, en root, par un UPDATE mettant
                les quatre colonnes à NULL sur la ligne du Spark concerné.
```

### OP-06 · Migration `005_journal_acteur` du registre

```
Objectif      : donner au journal la CLASSE de son acteur, et le verrouiller en
                écriture seule (SPK-37, docs/DAT.md §21.6). Trois déclencheurs :
                UPDATE refusé, DELETE refusé, classe hors domaine refusée.
Dépend de     : 001_socle_registre
Commande      : appliquée automatiquement au démarrage de sparkd, qui migre son
                registre lui-même (docs/SCHEMA.md §12).
Après         : rien. Aucun relevé, aucune reconfiguration.
Vérification  : GET /v1/audit rend « actor_class » sur chaque entrée, à valeurs
                dans {human, runtime}. Puis, en base : un UPDATE et un DELETE
                sur audit_log échouent tous deux.
Retour arrière: fourni. Colonne et déclencheurs retirés, sans perte : aucune
                entrée n'est supprimée.
Risques       : aucun sur l'existant. Les lignes déjà écrites reçoivent
                « runtime » : leur acteur réel n'est pas connu, et le supposer
                humain inventerait une attribution.
Point d'exploitation : À CONNAÎTRE AVANT LA PREMIÈRE MAINTENANCE. Tout script
                qui corrigeait ou purgeait audit_log échouera désormais, et
                c'est le but. La purge du §36.5 n'est pas tranchée : le jour où
                elle le sera, elle passera par une migration qui suspend le
                déclencheur, scelle le préfixe dans un point de contrôle, et le
                repose. Ne PAS supprimer les déclencheurs à la main.
```

### OP-07 · Migration `006_journal_chaine` du registre

```
Objectif      : chaîner les entrées du journal (SPK-38, docs/DAT.md §36.9).
                Deux colonnes, `entry_hash` et `prev_hash`.
Dépend de     : 005_journal_acteur
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : rien. Aucun relevé, aucune reconfiguration.
Vérification  : GET /v1/audit/verify rend « intact: true » et une tête non nulle
                dès la première écriture qui suit la migration.
Retour arrière: fourni. Colonnes retirées, sans perte d'entrée.
Risques       : aucun sur l'existant. Les lignes ANTÉRIEURES ne sont pas
                chaînées rétroactivement, et c'est délibéré : une chaîne
                recalculée ne prouverait que la capacité à calculer un sha256.
                Elles gardent la chaîne vide et la vérification les traverse
                sans les juger.
Point d'exploitation : LE JOURNAL NE SE PURGE PAS. C'est une décision, pas un
                oubli (§36.5). Une purge sans scellement casserait la chaîne de
                façon indétectable. Le jour où le volume l'imposera, elle
                passera par une migration qui scelle le préfixe supprimé dans
                une ligne de point de contrôle — jamais par une commande
                d'exploitation.
```

### OP-08 · Migration `008_ports_publies` du registre

```
Objectif      : publier un port de la Forge vers un Spark, pour ce qui ne parle
                pas HTTP — SMTP, Postgres, Redis, SSH (SPK-49,
                docs/DAT.md §39, docs/SCHEMA.md §6 bis). Une table
                `published_port`, dont le port public est UNIQUE.
Dépend de     : 007_forge
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : RIEN d'automatique. Aucun port n'est ouvert par la migration
                elle-même — la table naît vide.
Vérification  : GET /v1/ports rend une liste vide et la liste des ports
                réservés, chacun avec la raison qui le tient.
Retour arrière: fourni. La table et son index sont retirés. Les publications
                déjà faites seraient perdues ; les devices « pub-* » posés sur
                les instances, eux, SURVIVRAIENT au retour arrière. Les retirer
                avant de redescendre, sans quoi des ports resteraient ouverts
                sans rien au registre pour les décrire.
Risques       : la publication ouvre un port sur l'adresse publique de la Forge.
                Vérifier que le pare-feu de l'hébergeur laisse passer ce port,
                et que l'application dans le Spark fait SON PROPRE TLS — un port
                publié ne passe pas devant le proxy et ne reçoit donc aucun
                certificat (§39.3).
Variable      : SPARKD_RESERVED_PORTS, facultative. Liste d'entiers séparés par
                des virgules, ajoutée aux ports que le produit réserve déjà
                (22, 80, 443). À renseigner si la Forge en occupe d'autres.
```

### OP-09 · Migration `009_journal_signature` du registre

```
Objectif      : le journal porte la SIGNATURE d'un geste, les octets qu'elle
                couvre et sa version (SPK-40, docs/DAT.md §36.10,
                docs/SCHEMA.md §10 bis). Root peut alors supprimer ou tronquer,
                mais pas FABRIQUER un geste authentique.
Dépend de     : 006_journal_chaine
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : RIEN d'automatique. Les trois colonnes naissent nulles, et les
                lignes déjà écrites restent non signées — elles l'étaient.
                Les colonnes n'entrent PAS dans l'empreinte de la chaîne : la
                migration ne casse donc aucune vérification antérieure.
Vérification  : GET /v1/audit rend « signed: false » sur chaque entrée
                existante, et la vérification de chaîne reste intacte.
Retour arrière: fourni. Les trois colonnes, le déclencheur et l'index partiel
                sont retirés. Les signatures déjà inscrites seraient perdues —
                les lignes, elles, survivent.
Risques       : aucun tant que SPARKD_ALLOWED_SIGNERS n'est pas posée : sans
                fichier de signataires, la vérification se DÉSACTIVE et toute
                requête passe non signée, ce qui est le comportement voulu
                (§36.10.5). Le risque apparaît à l'inverse — poser la variable
                sur un fichier vide ou illisible ferait refuser en 422 tout
                geste porteur d'une signature.
Variable      : SPARKD_ALLOWED_SIGNERS, facultative. Chemin d'un fichier
                `allowed_signers` d'OpenSSH, ne contenant que des clés
                PUBLIQUES, chaque ligne nommant le principal sous lequel la
                console se déclare — « console/<nom-du-serveur> », l'identité
                exacte de l'en-tête x-spark-actor (§36.10.8). Un principal qui
                ne coïncide pas ferait refuser des signatures valides.
```

### OP-13 · Migration `010_environnement` du registre

```
Objectif      : le registre porte l'environnement d'un Spark — variables
                ordinaires et secrets DÉCLARÉS (SPK-58, docs/DAT.md §43,
                docs/SCHEMA.md §10 ter).
Dépend de     : 001_socle_registre (la table `spark`).
Commande      : appliquée automatiquement au démarrage de sparkd.
Après         : RIEN d'automatique. La table naît vide ; aucun Spark existant
                ne change de comportement tant qu'aucune entrée n'est posée.
Nouveau paquet: le runtime dépend désormais de `cryptography` (PyCA). Une mise
                à jour de sparkd sans réinstaller ses dépendances échouerait à
                l'import. Réinstaller le paquet, pas seulement le code.
Vérification  : sparkd démarre, et `sqlite3 <registre> ".schema env_entry"`
                montre la table, ses deux index PARTIELS et ses deux
                déclencheurs.
Retour arrière: fourni, et IRRÉVERSIBLE pour les secrets — le chiffré part avec
                la ligne, et réappliquer la migration ne le ramène pas. Les
                variables ordinaires sont perdues aussi. À ne jouer que sur un
                registre dont on a la sauvegarde du §2 bis.
Risques       : la clé de chiffrement est CRÉÉE au premier besoin, en 0600, à
                côté du registre. Elle n'entre dans AUCUNE sauvegarde qui ne
                copierait que le `.db` — et sans elle, les secrets sont perdus
                définitivement, les variables ordinaires restant lisibles.
                Ajouter ce fichier à la sauvegarde du §2 bis est une action
                humaine, à faire AVANT de poser le premier secret.
Variable      : SPARKD_SECRET_KEY_FILE, facultative. Chemin de la clé de
                chiffrement des secrets. Défaut : `secret.key` dans le
                répertoire DU REGISTRE, quel qu'il soit. Une clé présente mais de taille
                différente de 32 octets fait échouer le geste plutôt que d'être
                remplacée — la remplacer rendrait tous les secrets déjà écrits
                indéchiffrables, en silence.
```

### OP-10 · Restreindre la clé d'accès du responsable

> **Révisée le 2026-11-28 (SPK-119)** : un quatrième geste, **facultatif tant que SPK-120 n'est pas livré** — les deux comptes par usage
> du lot 7 (rebond et secours), avec le fragment `sshd` que produit `scripts/comptes-forge.sh`. Il ne touche pas à la clé du
> responsable : les trois gestes d'origine restent tels quels. Mesuré sur Ubuntu 26.04 / OpenSSH 10.2p1 (`scripts/mesures-spk119.sh`,
> `docs/DAT.md` §46.8).

> **Révisée le 2026-09-26** : un troisième geste s'ajoute — la ligne 1 porte
> désormais DEUX réglages. Motif MESURÉ (docs/DAT.md §46.7) : la restriction des
> redirections vers une socket UNIX repose entièrement sur `permitopen`, donc sur
> une option d'une ligne ; `AllowStreamLocalForwarding no` la double côté serveur.
> L'opération avait été suspendue le matin même sur une crainte que la mesure a
> **infirmée** : la ligne produite refuse déjà ce canal.

```
Objectif      : la clé SSH du responsable n'ouvre plus de shell sur la Forge.
                Elle garde ce dont la console a besoin — le tunnel vers sparkd,
                le rebond vers un Spark, le dépannage du §37.3 — et rien d'autre
                (SPK-61, docs/DAT.md §46).
Dépend de     : sparkd installé et son port connu.
Ordre         : les deux gestes vont ENSEMBLE. Poser la ligne sans le réglage
                serveur donne une console EN PANNE ; poser le réglage sans la
                ligne ne protège de rien.

  1. sshd_config de la Forge, DEUX réglages :

         AllowTcpForwarding local
         AllowStreamLocalForwarding no

     MESURÉ (§46.2) : à « AllowTcpForwarding no », TOUT tombe, y compris avec une
     clé sans aucune option, sur « administratively prohibited: open failed ».
     Certaines distributions l'ont ainsi par défaut. « local » et non « yes » : il
     autorise -L et -W, dont la console a besoin, et refuse -R.

     MESURÉ (§46.7) : « AllowStreamLocalForwarding no » ferme les redirections
     vers une socket UNIX QUELLE QUE SOIT la ligne de clé, et ne casse ni le
     tunnel ni le rebond. Sans lui, la seule chose qui sépare cette clé de
     /var/lib/incus/unix.socket — donc d'Incus en root — est le « permitopen » de
     la ligne : une option, dans une ligne, que ce script existe pour ne pas
     avoir à recopier à la main.
     Puis : systemctl reload ssh

  2. La garde, posée sur la Forge :

         install -m 0755 scripts/garde-ssh.sh /usr/local/sbin/spark-garde-ssh

  3. La ligne, PRODUITE et non recopiée :

         ./scripts/cle-restreinte.sh ~/.ssh/id_ed25519.pub 9876

     Elle remplace la ligne existante de CETTE clé dans le
     ~/.ssh/authorized_keys de la Forge. Une ligne recopiée à la main est une
     ligne où l'on oublie une virgule, et une virgule oubliée y ouvre une porte
     en silence : sshd n'avertit de rien.

  4. (SPK-119, facultatif jusqu'à SPK-120) Les deux comptes par usage — un compte
     par usage, parce qu'une clé à permitopen ne peut pas joindre une socket
     (§46.7.2) :

         useradd --create-home --shell /usr/sbin/nologin spark-rebond
         useradd --create-home --shell /usr/sbin/nologin spark-secours
         ./scripts/comptes-forge.sh > /etc/ssh/sshd_config.d/91-spark-comptes.conf
         sshd -t && systemctl reload ssh

     Le script n'écrit rien ; les noms se changent par --rebond et --secours (et le
     contrôle du préflight attend les noms par défaut : en changer demande de changer
     aussi COMPTE_REBOND / COMPTE_SECOURS). Le rebond n'atteint que le port 22 ; le
     secours atteint la socket de sparkd — et, MESURÉ, tout ce que la Forge écoute :
     c'est le compte de l'installateur, le fermer lui retire sa socket. Aucune clé
     n'est posée dans ces comptes par cette opération (c'est SPK-122).

Après         : RIEN d'automatique. Aucun redémarrage de sparkd n'est requis.
Vérification  : GARDER UNE SECONDE SESSION OUVERTE pendant tout le geste. Puis,
                depuis une NOUVELLE connexion, les six cas mesurés au §46 :

                  doivent PASSER
                    ssh -W 127.0.0.1:<port sparkd> <forge>
                    ssh -J <forge> root@<ip privée d'un Spark> id
                    ssh <forge> incus exec <cellule> -- /bin/bash

                  doivent ÊTRE REFUSÉS
                    ssh <forge>                      (shell interactif)
                    ssh <forge> "cat /etc/hostname"  (lecture d'un fichier)
                    ssh -W 127.0.0.1:22 <forge>      (autre service)
                    ssh -L 5555:/var/lib/incus/unix.socket <forge>
                      puis une connexion sur 127.0.0.1:5555 — elle ne doit RIEN
                      atteindre. Le sshd journalise alors « Received request to
                      connect to path …, but the request was denied. » (§46.7)

                Et depuis la console : le tunnel s'ouvre, un terminal de Spark
                s'ouvre, le dépannage s'ouvre.

                Geste 4 posé : le préflight (contrôle SSH-COMPTES) doit rendre OK et nommer
                « spark-rebond : conforme ; spark-secours : conforme » — il lit
                `sshd -T -C user=<compte>`, la configuration que sshd applique.
Retour arrière: immédiat et sans perte — remettre la ligne d'origine dans
                authorized_keys. Geste 4 : supprimer le fragment 91-spark-comptes.conf
                et recharger sshd (les comptes vides se retirent par userdel). C'est pourquoi la seconde session ouverte n'est
                pas une précaution facultative : elle EST le retour arrière.
Risques       : s'enfermer dehors. Une ligne mal écrite refuse la clé, et sans
                session ouverte il ne reste que la console de l'hébergeur.
                Second risque, moins visible : « restrict » SEUL ne ferme pas
                l'exécution de commande (§46.1, MESURÉ). Une ligne sans
                « command= » laisse lire tout le registre, et l'opération serait
                réputée faite sans l'être.
Concession    : « permitopen="*:22" » autorise à rebondir sur le port 22 de
                toute machine joignable depuis la Forge, pas seulement des
                Sparks. C'est le prix d'une ligne qui ne se réécrit pas à chaque
                création de Spark ; OpenSSH n'interprète aucun motif d'adresse
                (§46.5, MESURÉ).
Variable      : aucune.
```

### OP-11 · Fermer la remontée d'un Spark vers sa Forge — **APPLIQUÉ le 2026-08-21**

> **Une installation neuve n'en a plus besoin** (constaté le 2026-09-14) :
> `forge_install.phase_foundation` pose la règle, la persiste dans sa propre table
> `inet spark_filter` par une unité systemd activée, et marque le réseau. Sur la
> Forge de test, `/etc/sparkd/firewall.nft` date de l'installation — `Aug 30
> 22:01` — et non de cette opération. Conservé pour les Forges antérieures.

**Appliqué et vérifié sur la Forge de validation**, sur instruction explicite du
responsable. Vérification depuis le Spark `helo` : `10.77.0.1:22` **refusé** la
ou il repondait, `9876` toujours refuse, DNS resolu, sortie HTTPS en 200.
Preflight : `NET-REMONTEE` en « ok », 12 controles, 0 bloquant.

**QUATRE corrections que l'application a imposees**, integrees a la recette
ci-dessous — sans elles, la protection cassait ce qu'elle protege :

0. **LES CONNEXIONS ETABLIES doivent etre acceptees EN PREMIER**, et c'est la
   correction la plus grave. Le produit va de la Forge VERS ses Sparks — rebond
   `ssh -J`, tunnels, releves Docker. Les REPONSES reviennent par `sparkbr0` et
   tombent sur le `drop`. MESURE : avec la recette d'origine, la Forge ne
   joignait plus le port 22 de son propre Spark. Le durcissement cassait
   exactement ce qu'il protege, et la premiere verification ne le voyait pas
   parce qu'elle n'eprouvait que le sens Spark -> Forge. La regle est
   `iifname "sparkbr0" ct state established,related accept`, et elle vient avant
   tout le reste ;
1. **la table `inet filter` N'EXISTAIT PAS.** Incus tient sa propre table
   `inet incus` ; `nft add rule inet filter input ...` echoue tant que la table
   et la chaine ne sont pas creees ;
2. **le DHCP doit etre accepte** — port 67. La chaine d'Incus l'accepte, mais un
   `drop` dans NOTRE chaine l'emporte : sans cette ligne, un Spark perd son
   adresse au renouvellement du bail. La panne ne se voit pas a la pose, elle se
   voit au bail suivant ;
3. **l'ICMP utile doit etre accepte** — `destination-unreachable`,
   `time-exceeded`, `parameter-problem` —, faute de quoi la decouverte de MTU
   casse et les grandes reponses se perdent sans message.

**Le piege de la persistance, et il est grave** : le `/etc/nftables.conf`
d'Ubuntu commence par `flush ruleset`. Activer le service avec ce fichier tel
quel **efface la table d'Incus** — NAT, DNS et DHCP de tous les Sparks — au
premier redemarrage. Le fichier pose ne flushe donc RIEN : il supprime et recree
sa seule table. Verifie : apres rechargement, `nft list tables` rend bien
`inet incus` **et** `inet filter`.

### OP-11 · Recette de reference

```
Objectif      : un Spark ne doit pas atteindre le `sshd` de la Forge. MESURÉ le
                2026-08-20 depuis un Spark en service : 10.77.0.1:9876 et
                10.77.0.1:2019 sont injoignables — la propriété attendue — mais
                10.77.0.1:22 RÉPOND (SPK-55, docs/DAT.md §48.1). Le sens du
                produit est à sens unique : aucun de ses chemins ne part d'un
                Spark vers sa Forge.
Dépend de     : le bridge privé « sparkbr0 » (OP-02).
Ordre         : le DNS D'ABORD, la fermeture ENSUITE. Inversé, la règle qui
                tombe en premier ferme tout et chaque Spark devient muet — une
                panne, pas une protection.

    nft add rule inet filter input iifname "sparkbr0" udp dport 53 accept
    nft add rule inet filter input iifname "sparkbr0" tcp dport 53 accept
    nft add rule inet filter input iifname "sparkbr0" drop
    incus network set sparkbr0 user.spark.input_policy=drop

                La dernière ligne n'est pas décorative : c'est elle que le
                préflight lit pour rendre NET-REMONTEE en « ok ». Sans elle, la
                règle est posée mais la Forge se déclare toujours ouverte.
Après         : RIEN d'automatique. Aucun redémarrage n'est requis.
Vérification  : /opt/sparkd/venv/bin/python -m sparkd.preflight → NET-REMONTEE en « ok ».
                Puis, DEPUIS UN SPARK, et c'est la vérification qui compte :

                  doit être REFUSÉ   : nc -z -w 2 10.77.0.1 22
                  doivent MARCHER    : getent hosts deb.debian.org
                                       curl -sI https://deb.debian.org

                Le durcissement ne doit pas casser ce qu'il protège : un Spark
                garde son résolveur et sa sortie internet.

                ET, DEPUIS LA FORGE — la moitie de la verification qui manquait :

                  doit MARCHER       : nc -z -w 5 <ip-du-Spark> 22
                                       ssh -J <forge> root@<ip-du-Spark> hostname

                Le produit va de la Forge vers ses Sparks. Ne verifier que le
                sens inverse laisse passer une coupure totale de ce chemin-la.
Retour arrière: immédiat — `nft flush chain inet filter input` retire les règles
                de la session, et `incus network unset sparkbr0
                user.spark.input_policy` remet l'état déclaré. Les règles `nft`
                ne survivent pas à un redémarrage tant qu'elles ne sont pas
                persistées : c'est un retour arrière, et c'est aussi un RISQUE.
Risques       : les règles ci-dessus sont VOLATILES. Les persister
                (`/etc/nftables.conf` + `systemctl enable nftables`) est
                nécessaire, faute de quoi la protection disparaît au premier
                redémarrage sans que rien ne le dise — le préflight, lui,
                continuerait de lire « drop » dans la configuration d'Incus et
                rendrait « ok ». C'est l'écart le plus dangereux de cette
                opération : vérifier APRÈS redémarrage, pas seulement après pose.
Variable      : aucune.
```

### OP-13 · Armer la vérification des signatures — **APPLIQUÉ le 2026-09-14**

**Appliqué et vérifié sur la Forge de test**, sur instruction explicite du
responsable. Un geste réel signé par l'agent SSH du poste est entré au journal
en « signée ».

```
Objectif      : la Forge VÉRIFIE les signatures que la console lui envoie
                (SPK-40, docs/DAT.md §36.10). Sans ce réglage, une signature ne
                peut être rattachée à personne et n'est pas inscrite.
Dépend de     : rien.
Ordre         : le fichier AVANT la variable — sparkd lit la variable au
                démarrage, et la pointer sur un fichier absent ferait refuser
                toute signature au lieu de les ignorer.

  1. Le fichier des signataires autorisés. Le PRINCIPAL est
     « console/<nom-du-serveur-dans-l-inventaire> », et RIEN d'autre :
     l'empreinte que la console ajoute à son identité n'est pas un nom, et un
     principal ne peut pas contenir d'espace (§36.10.2 bis).

         console/spark-experiment namespaces="spark-audit" ssh-ed25519 AAAA… commentaire

     dans /etc/sparkd/allowed_signers, en 0644.

  2. La variable, dans /etc/sparkd/sparkd.env :

         SPARKD_ALLOWED_SIGNERS=/etc/sparkd/allowed_signers

     puis : systemctl restart sparkd

  3. CÔTÉ POSTE, et c'est la moitié qu'on oublie : déclarer le chemin de la clé
     PUBLIQUE dans l'écran « Serveurs » de la console, puis REDÉMARRER la
     console — elle lit l'inventaire à l'ouverture du tunnel, et une clé
     déclarée sur un tunnel déjà ouvert ne sert à rien.

Après         : RIEN d'automatique.
Vérification  : faire un geste sensible et RÉVERSIBLE depuis la console — armer
                puis lever une protection —, puis lire le journal : la ligne
                doit porter « signée ». « non signée » veut dire que la console
                n'a pas signé ; un refus 422 « signature_invalide » veut dire
                qu'elle a signé et que la Forge n'a pas reconnu la clé.
Retour arrière: retirer la variable et redémarrer. Les gestes repartent non
                signés, ce qui est un état NORMAL et non une panne (§36.10.8).
Risques       : aucun pour l'exploitation. Une signature absente n'empêche
                jamais un geste ; seule une signature PRÉSENTE et invalide est
                refusée, parce que l'inscrire ferait mentir le journal.
Variable      : SPARKD_ALLOWED_SIGNERS.
```

### OP-12 · Desactiver X11Forwarding sur la Forge — **APPLIQUE le 2026-08-21**

> **Une installation neuve n'en a plus besoin** (constaté le 2026-09-14) :
> `forge_install.phase_foundation` écrit `X11Forwarding no` dans
> `sshd_config.d/90-spark.conf`, après un `sshd -t`. Conservé pour mémoire.

Applique sur la Forge de validation : `X11Forwarding no`, configuration validee
par `sshd -t` **avant** le rechargement — recharger une configuration invalide
sur la seule voie d'acces est le geste qui coupe l'acces a la machine. `sshd -T`
rend `x11forwarding no`, et la session en cours a survecu.

### OP-12 · Recette de reference

```
Objectif      : retirer une surface qui ne sert à rien. Le produit n'ouvre
                jamais de fenêtre (SPK-55, docs/DAT.md §48.2).
Dépend de     : rien.
Commande      : X11Forwarding no dans /etc/ssh/sshd_config,
                puis systemctl reload ssh
Après         : RIEN. Aucune session en cours n'est coupée par un « reload ».
Vérification  : /opt/sparkd/venv/bin/python -m sparkd.preflight → SSH-X11 en « ok ».
Retour arrière: remettre « yes » et recharger.
Risques       : aucun pour le produit. Un exploitant qui se servirait de X11 par
                ailleurs le perdrait — d'où un AVERTISSEMENT au préflight et non
                un échec : ce n'est pas au produit de refuser une Forge pour
                cela.
Variable      : aucune.
```

Les opérations suivantes — installation d'Incus, création du pool, `zfs_arc_max`,
bridge privé, Caddy, `sparkd` — seront ajoutées ici à mesure que les unités SPK-03
et SPK-26 seront livrées.

Structure de chaque opération :

```
### OP-NN · Intitulé
Objectif    :
Dépend de   :
Commande    :
Vérification:
Retour arrière:
Risques     :
```

## 4. Variables et secrets à poser

Aucun secret n'est requis à ce stade. Les variables du service `sparkd` sont
documentées dans le `README.md` ; toutes ont une valeur par défaut sûre.

`SPARK_GITHUB_DEPLOY_TOKEN` (OP-44) est un secret **du poste de l'exploitant**, pas de la
Forge : il se pose dans le `.env` de la console, jamais dans `servers.json`, jamais sur la
Forge. Facultatif : son absence désactive la pose des clés chez GitHub (README, variables
de `apps/webui`).

`SPARKD_ALLOWED_SIGNERS` (OP-09) ne porte que des clés **publiques** : ce n'est
pas un secret, et le fichier peut être versionné hors de ce dépôt. La clé privée
correspondante ne quitte jamais le poste du responsable — la console la fait
employer par l'agent SSH, elle ne la lit pas (§36.10.8).

`SPARKD_SECRET_KEY_FILE` (OP-13) désigne en revanche un fichier qui EST un
secret : les 32 octets qui déchiffrent tous les secrets d'environnement de la
Forge. Il ne se versionne pas, ne se copie pas hors de la machine autrement que
dans la sauvegarde, et ne se régénère pas — le perdre perd les secrets, et le
produit refuse de le remplacer plutôt que de les rendre indéchiffrables en
silence (`docs/DAT.md` §43.9.2).

Un réglage système est en revanche obligatoire dès la création du pool :
`zfs_arc_max` doit être posé explicitement, et sa valeur reportée dans
`host.memory_reserve_bytes`. Sans cela le registre compte comme allouable de la
mémoire que l'ARC consomme (DAT §8.5).

## 5. Vérifications post-déploiement

**Automatisées** — même série qu'avant l'installation (DAT §31.1), en lecture
seule :

```
sudo /opt/sparkd/venv/bin/python -m sparkd.preflight
```

| Code | Ce qu'il établit |
|---|---|
| `INC-VERSION` | Incus ≥ 6.19, sans quoi aucun conteneur Docker ne démarre dans un Spark |
| `STO-POOL` | pool ZFS présent ; nomme la disposition et ce qu'elle ne couvre pas |
| `STO-MIROIR` | `zpool status` : miroir sain ; dégradé signalé (support nommé, remède `zpool replace`), hors service bloquant (DAT §70.1) |
| `SYS-RAID` | `/proc/mdstat` : chaque `md` a tous ses membres ; un membre sorti est signalé (DAT §70.1) |
| `STO-COMPRESSION` | compression active |
| `MEM-ARC` | plafond de l'ARC posé et ≤ 16 Gio |
| `NET-BRIDGE` | bridge privé présent |
| `NET-DHCP` | plage DHCP disjointe de celle qu'attribue le registre |
| `ING-CADDY` | Caddy administrable sur la boucle locale |
| `SEC-PORTS` | seuls `22`, `80`, `443` joignables depuis le réseau |
| `RUN-SPARKD` | unité systemd **active ET activée au démarrage** |

Puis `GET /readyz`, qui **sonde** Incus, Caddy et le registre et nomme la cause
de toute dépendance en panne.

**Restant à faire à la main**, parce que ces contrôles ne peuvent pas les rendre :

1. le scan des ports **depuis l'extérieur**, pas depuis la machine : `SEC-PORTS`
   lit ce que la Forge déclare écouter, un pare-feu amont peut différer ;
2. un Spark de test qui se crée, démarre, obtient son IP privée, et dont le quota
   disque refuse effectivement l'écriture au-delà de la limite — c'est une mesure
   de comportement, pas une condition (DAT §31.5, §13).

## 6. Retour arrière

Tant qu'aucune baseline n'existe, le retour arrière consiste à réinstaller la
machine. Cette situation cesse dès la première mise en service : à partir de là,
chaque opération porte sa propre procédure de retour arrière, ou documente
pourquoi elle n'en a pas.

## 7. Risques connus

- La création du pool est destructive pour les périphériques consommés.
- `md1` était en resynchronisation lors du relevé du 2026-08-18, pour environ
  8 heures. Aucune mesure de débit disque menée avant la fin n'a de valeur, et toute
  opération disque y est plus lente.
- La découpe d'un pool de CPU dédiés reconfigure le cpuset de **tous** les Sparks
  partagés. Le caractère non disruptif de l'opération est une hypothèse non
  vérifiée (DAT §13, point 2).
- Sans DNS résolu, Caddy échoue à émettre les certificats et la route reste
  inactive.
