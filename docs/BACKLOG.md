# BACKLOG

Statuts : `[ ]` non commencé · `[~]` en cours ou implémenté mais insuffisamment
vérifié · `[x]` terminé et intégralement vérifié.

Un identifiant `SPK-NN` est **stable** : il est cité par les commentaires `@spec`
du code et `@verifies` des tests. Il ne se renumérote pas.

Une unité ne passe à `[x]` qu'après validation de sa Definition of Done, y compris
la preuve E2E depuis le parcours canonique.

---

## Lot 0 — Socle

### [x] SPK-01 · Socle documentaire et structure du monorepo

Persister l'idée, l'architecture, le modèle de données et le découpage avant
toute ligne de code, puis câbler l'espace de travail.

- Spécification : `docs/DAT.md` §10, `docs/SCHEMA.md`, `docs/ORIGIN_CONVERSATION.md`
- **Clos le 2026-08-18.** Espace de travail conforme au DAT §10 :
  `apps/webui`, `services/sparkd`, `packages/contract`, `deploy`, `scripts`, avec
  un `Makefile` comme point d'entrée reproductible. `pnpm -r test`, `build` et
  `typecheck` traversent les deux paquets TypeScript ; `make sparkd-test` rend
  **19 tests verts**.
- `apps/webui` et `packages/contract` sont déclarés sans source, à dessein :
  `CLAUDE.md` §4 impose la lecture intégrale du design system avant toute
  écriture d'interface, et cette lecture appartient à l'unité qui construit
  l'interface (SPK-18), pas au squelette.

### [x] SPK-02 · Accès au serveur cible et relevé de topologie

Accès SSH obtenu le 2026-08-18. Topologie relevée et consignée : Dell R320,
Xeon E5-1410 v2 (4 cœurs / 8 threads, frères SMT `(0,4) (1,5) (2,6) (3,7)`),
94 Gio de RAM, 2 × 6 To mécaniques en RAID1 `ext4` sur `/`, lien 1 Gbit/s,
Ubuntu 24.04.3 / noyau 6.8 / cgroup v2, VT-x présent.

- Spécification : `docs/DAT.md` §8.1, `docs/JOURNAL.md`
- **Clos le 2026-08-18.** `incus info --resources` rapporte `Core 0 → threads
  id 0, id 4`, `Core 1 → 1, 5`, `Core 2 → 2, 6`, `Core 3 → 3, 7` : concordance
  exacte avec `/sys`, frèrage SMT compris.

### [x] SPK-03 · Installation Incus, pool de stockage et bridge privé sur l'hôte

- Spécification : `docs/DAT.md` §3, §5, §8.5, §16
- Dépend de : SPK-28 pour l'exploitation réelle
- **Clos le 2026-08-19.** Les quatre exigences sont satisfaites et archivées :
  Incus 7.3 installé depuis le dépôt amont, pool ZFS et bridge créés, un
  conteneur démarre et obtient `10.77.0.16` sur `sparkbr0`, le quota `size`
  s'arrête exactement à 10 Gio sous écriture incompressible, et `zfs_arc_max`
  est posé à 16 Gio **puis reporté** dans `host.memory_reserve_bytes`.
- Effet du dernier point : le pool mémoire annoncé passe de **98,0 Gio à
  76,2 Gio réellement allouables**, et l'admission control refuse désormais sur
  la capacité corrigée.

## Lot 1 — Registre et admission control

### [x] SPK-04 · Migrations et registre SQLite

- Spécification : `docs/SCHEMA.md` §2 à §12
- **Clos le 2026-08-18.** `migrations/001_socle_registre.sql` crée les douze
  tables ; le moteur applique chaque fichier dans une transaction unique
  englobant l'enregistrement de sa version, et refuse de servir une base dérivée
  (fichier disparu, checksum divergent, trou dans la séquence).
- Preuves : 59 tests verts, dont l'atomicité d'une migration en échec, les trois
  refus, le retour arrière puis la remigration, et les contraintes de la vraie
  migration. Au démarrage réel : le registre se crée, le second lancement ne
  rejoue rien, et un checksum falsifié fait sortir `sparkd` en code 3.

### [x] SPK-05 · Admission control et comptabilité des pools

L'invariant `Σ réservations ≤ capacité × surengagement`, les réserves de l'hôte,
et le refus motivé.

- Spécification : `docs/DAT.md` §7.3, §7.3 bis, §7.7
- **Livré et prouvé en unitaire le 2026-08-18.** `admission.py` calcule les pools
  et rend une décision motivée. 25 tests dédiés, dont les quatre cas limites de
  la DoD, la comptabilité de chaque mode CPU, tous les états de Spark, et le
  refus d'un Spark dédié qui asphyxierait les Sparks partagés déjà admis.
- **Clos le 2026-08-19.** L'appelant existe : toute création de Spark traverse
  l'admission control, dans la même transaction que l'écriture de la ligne.
  Prouvé sur l'hôte réel — une demande de 9 CPU est refusée en `409` avec
  « 9 CPU demandés, 3.5 disponibles (capacité 4, alloué 0.5) — il manque
  5.5 CPU », et le refus est journalisé.

### [x] SPK-06 · Allocation des cœurs dédiés et découpe dynamique du pool

Retrait de cœurs physiques entiers du pool partagé, frères SMT compris, et
reconfiguration du cpuset **et du poids** de tous les Sparks partagés.

- Spécification : `docs/DAT.md` §7.4, §7.4 bis, §7.4 ter, §7.5
- **Clos le 2026-08-19, prouvé sur l'hôte réel, sans aucun redémarrage.**
  - Découpe de 2 cœurs : le pool passe de 4 à 2 cœurs (`CPU 2,3,6,7`), le Spark
    dédié reçoit les cœurs 0 et 1 soit `CPU 0,1,4,5` — frères SMT emportés
    ensemble.
  - Le Spark partagé **suit** : `cpuset 0-7 → 2-3,6-7` et poids **120 → 245**,
    car `0,5 / 2 × 1000 = 250 %`. Sa réservation absolue est préservée alors que
    le pool a été divisé par deux.
  - Restitution : retour à 4 cœurs, `cpuset 0-7`, poids 120.
  - `uptime` du Spark partagé continu dans les deux sens — 8,4 → 16,1 → 20,4 s.
- Dette notée : le choix des cœurs ignore la topologie NUMA. L'hôte de validation
  n'a qu'un nœud, et une règle qu'on ne peut pas éprouver ne s'implémente pas
  (`docs/DAT.md` §7.4 ter).

## Lot 2 — Runtime serveur

### [x] SPK-07 · `sparkd` : service HTTP local, santé, inventaire hôte

- Spécification : `docs/DAT.md` §5, §5.1 à §5.3
- **Clos le 2026-08-18, prouvé sur l'hôte réel.**
  - `sparkd` déployé sur `spark-experiment`, relève la topologie via l'API REST
    d'Incus 7.3 : 4 cœurs / 8 threads, frères `(0,4) (1,5) (2,6) (3,7)` écrits
    dans `cpu_core`/`cpu_thread`, 105 226 698 752 octets de RAM, 1 Gbit/s,
    207 030 845 440 octets pour le pool `spark`.
  - `GET /v1/host` expose les pools — l'admission control a enfin un appelant —
    et `POST /v1/host/sync` trace le relevé dans `audit_log`.
  - **Scan depuis l'extérieur** (poste de développement → `51.158.54.202`) pendant
    que le service tournait : `22` ouvert, **`9876` refusé**, ainsi que `8443`,
    `2019`, `80` et `443`. La surface réseau du serveur est celle qu'annonce le
    DAT §5.

### [x] SPK-08 · Pilote Incus : traduction du manifeste Spark

Traduction des quatre modes CPU, mémoire, réseau, stockage, nesting, idmap
isolé.

- Spécification : `docs/DAT.md` §7.2, §7.2 bis, §7.2 ter, §7.5, §7.6
- **Clos le 2026-08-18.** 31 tests de traduction, et application réelle vérifiée
  sur l'hôte : `incus config show` rend exactement la configuration produite, et
  le noyau applique `cpu.weight=120` — soit `125 − 10 + 5`, la loi mesurée —,
  `cpu.max=max` (burst réel), `memory.max=2 Gio`, une classe `htb`
  `rate 100Mbit ceil 100Mbit`, un quota disque de 10 Gio effectif, et un idmap
  `1131072` disjoint de celui du Spark voisin.
- Reste hors de cette unité : le choix des cœurs dédiés (SPK-06) et la création
  effective par l'API (SPK-09). Le traducteur ne parle à personne, il transforme.

### [x] SPK-09 · Cycle de vie : create, start, stop, restart, delete

- Spécification : `docs/DAT.md` §14
- **Clos le 2026-08-19, prouvé de bout en bout sur l'hôte réel.** Créé par
  `POST /v1/sparks`, appliqué, démarré — instance Incus obtenant `10.77.0.138`
  sur le bridge privé —, arrêté, supprimé, et la capacité intégralement rendue
  (`alloué=0`, `dispo=4.0`). Le noyau applique `cpu.weight=120`,
  `memory.max=2 Gio`, et le locataire voit 2 Gio de RAM et 10 Gio de disque.
- 86 tests dédiés : toutes les transitions interdites, la réconciliation des
  quatre états transitoires au démarrage, et le refus d'admission de bout en
  bout.

### [x] SPK-10 · Réseau privé et adressage stable

- Spécification : `docs/DAT.md` §15
- **Clos le 2026-08-19, les deux moitiés de la DoD prouvées sur l'hôte.**
  - **Adresse stable** : `10.77.0.16` attribuée par le registre *avant* toute
    instance Incus, conservée à travers un redémarrage du Spark **et** un
    `incus restart` direct.
  - **Plafond réseau mesuré par transfert réel** (iperf3, 10 s) : **95,6 Mbit/s**
    sous un plafond de 100 Mbit/s, puis **478 Mbit/s** après relèvement à
    500 Mbit/s. Le plafond mord, et il s'ajuste à chaud.
- La plage DHCP dynamique est restreinte à `10.77.0.240-254`, disjointe de celle
  du registre — opération de déploiement, voir `docs/PROD_MIGRATIONS.md`.

### [x] SPK-11 · Clés SSH et provisionnement de l'accès

L'injection par cloud-init est **écartée** : elle ne s'exécute qu'au premier
démarrage, donc ne peut pas retirer une clé (`docs/DAT.md` §17.1).

- Spécification : `docs/DAT.md` §17, `docs/SCHEMA.md` §7
- **Clos le 2026-08-19, la DoD prouvée depuis le poste.**
  - Un Spark créé et démarré par `sparkd` **seul** reçoit `openssh-server`,
    l'authentification par mot de passe désactivée, et les clés voulues.
  - `ssh -J ubuntu@<hôte> root@10.77.0.16` **réussit** depuis le poste : on entre
    dans le Spark `neuf`, en `root`.
  - Après `DELETE /v1/sparks/neuf/ssh-keys/poste-admin`, la même commande rend
    **`Permission denied (publickey)`**.
  - Le port 22 du Spark reste injoignable de l'extérieur : l'accès passe par le
    rebond, jamais par une exposition publique.

### [x] SPK-12 · Ingress Caddy et réconciliation

- Spécification : `docs/DAT.md` §9, §18
- **Les trois exigences de la DoD sont prouvées sur l'hôte, le 2026-08-19.**
  - `domaine → spark → port` **appliqué à chaud** : une pile Compose réelle
    (nginx) dans le Spark `site` répond `HTTP 200` et son contenu par
    `site.exemple.test → 10.77.0.16:8080`. Le retrait fait cesser le trafic.
  - **Reconstruction complète** depuis le registre par
    `POST /v1/ingress/reconcile`.
  - **Conflit de domaine refusé** : `409`, en nommant le Spark propriétaire.
  - Défaut corrigé au passage : sans route terminale, Caddy rendait `200` et un
    corps vide pour **tout** domaine non routé. Il rend désormais `404`.
- **Depuis SPK-47, le DNS n'est plus l'obstacle** : la console pose
  l'enregistrement d'une route, et une écriture réelle a été mesurée le
  2026-08-20. Ce qui manque est désormais une Forge **joignable depuis
  l'extérieur**, sans quoi l'autorité de certification ne peut pas valider.
- **Close le 2026-08-20 : l'émission TLS est prouvée sur un domaine réel.**
  `helo.spark.lelabs.tech` a été posé par la console vers `51.158.54.202`, la
  route déclarée par l'API, et le certificat émis par Let's Encrypt. Mesuré
  **depuis l'extérieur**, pas depuis la Forge :
  - `https://helo.spark.lelabs.tech/` → `200`, `ssl_verify_result=0`, HTTP/2 ;
  - `subject=CN = helo.spark.lelabs.tech`, `issuer=Let's Encrypt`, valide du
    2026-08-20 au 2026-11-18 ;
  - `http://51.158.54.202/`, domaine non routé → `404`, le comportement corrigé
    plus haut.

### [x] SPK-13 · Instantanés et restauration de cellule

Périmètre réduit le 2026-08-18 : les applications hébergées sauvegardent déjà leurs
**données** vers un S3 externe. L'instantané sert donc au retour arrière de la
**cellule entière** — système, images Docker, Compose, volumes, configuration — ce
qu'une sauvegarde applicative ne restaure pas. L'export hors machine reste une
opération manuelle et n'est pas planifié.

- Spécification : `docs/DAT.md` §8.3, §19
- **Clos le 2026-08-19, prouvé sur l'hôte.** Cellule cassée volontairement —
  fichier réécrit, `/srv/site` supprimé, **images Docker effacées** — puis
  restaurée : les trois sont revenus à l'identique et le Spark est resté
  `RUNNING`. Le retour des images Docker est ce qu'aucune sauvegarde applicative
  ne restaure : c'est l'argument du §8.3, vérifié.
- Restaurer un instantané ancien est **refusé** tant que des plus récents
  existent ; le refus nomme ce qui bloque et la sortie, et l'acceptation de la
  perte est un drapeau de requête (§19.1).
- La distinction instantané / sauvegarde est portée par l'API — la liste rappelle
  qu'un instantané ne protège ni de la perte du pool ni de celle de la machine.
  **Obligation reportée à SPK-18 et suivantes** : l'interface visuelle devra la
  porter aussi.

### [x] SPK-14 · Métriques d'usage et état temps réel

- Spécification : `docs/DAT.md` §20
- **Clos le 2026-08-19, prouvé sur l'hôte.** `GET /v1/sparks/<nom>/usage` rend les
  quatre ressources, chacune comparée à ce qui est **réellement appliqué** :
  mémoire `167 Mio / 2 Gio = 8,1 %`, disque `510 Mio / 10 Gio = 5,0 %`, CPU par
  taux calculé sur fenêtre, réseau comparé au **plafond** et non à la réservation.
- Le premier relevé rend `null`, jamais `0` : un taux exige deux points.
- Découverte de la mesure, portée au §20.3 bis : un Spark réservant `0,5 CPU`
  chargé sur un hôte au repos consomme **1,996 CPU**. Ce n'est pas un
  dépassement mais le burst du mode partagé. L'API distingue donc `burst` de
  `over_limit`, ce dernier n'existant qu'en mode `capped`.

### [x] SPK-15 · Journal d'audit et filtrage des secrets

- Spécification : `docs/SCHEMA.md` §9, `docs/DAT.md` §21
- **Clos le 2026-08-19, prouvé sur l'hôte.** Un parcours réel poussant une clé
  publique, une clé privée et un instantané a laissé **17 entrées** : ni le corps
  de la clé publique, ni l'en-tête `BEGIN OPENSSH PRIVATE KEY`, ni le contenu de
  la clé privée n'y figurent — et le journal reste lisible, empreintes et noms de
  Sparks compris.
- Les cinq modules qui écrivaient chacun leur `INSERT` passent par une fonction
  unique. Un test lit les sources pour vérifier qu'aucun autre fichier ne
  mentionne `audit_log` : l'omission devient impossible, pas seulement
  improbable.

## Lot 3 — Console locale

### [x] SPK-16 · Hôte console : inventaire serveurs et tunnels SSH

- Spécification : `docs/DAT.md` §6, §22
- **Clos le 2026-08-19, prouvé depuis le poste vers le serveur réel.**
  - **Ouverture** : vrai `ssh -L` vers `51.158.54.202`, état `ready`, port local
    attribué par le système.
  - **`sparkd` joint à travers le tunnel** : `spark-experiment`, 4 cœurs /
    8 threads, 76,2 Gio allouables, Spark `site (running)`.
  - **Perte de connexion** : le processus `ssh` tué sous les pieds donne
    `502 tunnel_unavailable`, avec le motif, l'âge de la dernière réponse et la
    mise en garde explicite contre l'affichage de données périmées.
  - **Fermeture** propre.
- Défaut trouvé par la preuve réelle : la première sonde courait plus vite que
  l'établissement du tunnel, et déclarait rompu un tunnel qui se connectait.
- **Deux défauts trouvés le 2026-09-02, sur la Forge réelle du responsable**
  (`docs/DAT.md` §22.3, journal du même jour). Une requête qui n'aboutissait pas
  **à travers** le tunnel n'était rattrapée nulle part : elle rendait un `500`
  anonyme, sans nommer le tunnel — d'où un écran des pools qui accusait le
  transport SSH sur un tunnel ouvert. Elle rend désormais
  `502 forge_unreachable`, avec le motif et le tunnel resondé. Et le motif
  rapporté par `ssh` était recouvert par le `fetch failed` de la sonde, qui
  s'exécute toutes les cinq secondes : il prime maintenant sur elle.
- **Défaut rapporté par le responsable le 2026-09-16, sur une console ouverte
  depuis plus de 24 h : elle ne se reconnectait plus.** Le geste *Reconnecter* du
  §22.4.6 rendait le tunnel existant **sans regarder son état** — un tunnel tombé
  dans la nuit restait tombé, et la seule issue était d'arrêter la console et de
  la relancer. Recharger la page ne suffisait pas : l'ouverture au démarrage
  (§22.6) passe par la même porte. Trois choses manquaient, toutes écrites au
  §22.4.6 bis : relancer le transport tombé, **abandonner** la tentative
  précédente — un `ssh` figé vit toujours, sa sonde survivait à chaque essai, et
  son râle rompait la connexion suivante —, et faire suivre l'écran, qui
  affichait « Tunnel ouvert » au-dessus du refus de la Forge et n'offrait donc
  jamais la commande de reconnexion.
- **La DoD de SPK-41 exigeait ce parcours — « rompre le tunnel et le rouvrir
  depuis l'écran » — et il manquait** : le parcours du catalogue en portait le
  mot dans son titre, pas dans son corps. Il existe désormais, et il COUPE la
  vraie Forge : `e2e/parcours.test.mjs`, captures `spk16-tunnel-rompu`,
  `spk16-tunnel-rompu-mobile` et `spk16-tunnel-rejoint`, observées.
- 40 tests pour l'hôte console, dont 4 sur la reconnexion.

### [x] SPK-17 · Contrat d'API partagé

**Arbitrage du responsable, 2026-09-14 : la garde passe en LOCAL.** La CI GitHub
est abandonnée pour cette unité — Actions n'a jamais tourné et son activation
n'est pas acquise. La vérification du contrat est posée dans un hook `pre-push`,
prouvée sur une dérive réelle.

- **Posée et éprouvée le 2026-09-14.** `.githooks/pre-push`, installé par
  `make hooks` via `core.hooksPath` — et non recopié dans `.git/hooks`, où il se
  périmerait en silence dès que le hook change.
- **Éprouvée sur une VRAIE dérive**, pas sur une simulation : une route
  `/v1/derive-eprouvee` a été ajoutée au code sans régénérer le contrat. Le hook
  a refusé le push, affiché le diff et nommé la commande de correction. Le code
  a ensuite été rétabli et la garde est repassée au vert.
- **`.github/workflows/` est SUPPRIMÉ** du dépôt. Un workflow qui n'a jamais
  tourné et qui ne tournera pas est pire qu'une absence : il se lit comme une
  garantie.
- **La limite est écrite au README, dans les limites connues, sans détour** : la
  garde ne protège que les postes qui l'ont posée, et `git push --no-verify` la
  contourne sans rien dire. Ce n'est pas équivalent à une intégration continue,
  et le document ne laisse pas croire que si.

- Spécification : `docs/DAT.md` §23
- **Livré et prouvé le 2026-08-19.** `packages/contract/openapi/sparkd.json`
  committé, 20 chemins, généré de façon déterministe ; 1183 lignes de types
  TypeScript dérivées par `openapi-typescript` ; `make contract-check` sort en
  code 1 sur une vraie dérive provoquée, avec le diff et la marche à suivre.
- **Reste, et c'est pourquoi l'unité n'est pas `[x]`** : la CI est écrite
  (`.github/workflows/verification.yml`) mais **jamais exécutée**. Le 2026-08-22,
  le contrôle du contrat et de ses types a été isolé dans un job indépendant et
  `workflow_dispatch` a été ajouté : une panne antérieure de la campagne ne peut
  plus le masquer. Après le push `5867c63`, l'API publique GitHub déclarait le
  workflow `active` mais toujours **zéro run** ; le déclenchement manuel répond
  `401 Requires authentication` et la page Actions publique répond `404`.
  Tant qu'Actions n'est pas activé ou qu'un accès authentifié ne déclenche pas
  puis n'observe pas ce job, « dérive détectée en CI » reste une intention, pas
  une preuve.

### [x] SPK-18 · Écran liste des Sparks

- Spécification : `docs/DESIGN_SYSTEM.md` (lu intégralement), `docs/DESIGN_SYSTEM_APP.md`
- **Clos le 2026-08-19.** Les quatre états sont traités et **observés en
  capture** : chargement par squelettes, vide nommant l'absence, erreur portant
  son motif, données longues tronquées sans casser la mise en page. Navigation
  clavier vérifiée, anneau de focus visible.
- **Cinq défauts trouvés par l'observation des captures**, invisibles aux tests :
  séparateur décimal anglais dans une interface francophone ; deux précisions
  juxtaposées dans « 2.0 sur 0.50 » ; un nom long élargissant sa colonne et
  faisant replier toutes les autres ; des mesures coupées en deux lignes ; et un
  débordement horizontal **non signalé** au mobile, ce que le §14.2 interdit.
- Captures : `e2e/captures/`, régénérables par `node e2e/captures.mjs`.

### [x] SPK-19 · Écran détail d'un Spark

Identité, état, ressources, accès, instantanés et journal d'un Spark, avec les
commandes que le runtime déclare possibles.

- Spécification : `docs/DAT.md` §24, `docs/DESIGN_SYSTEM.md` §6.3 à §6.6, §6.22,
  §6.23, §14.9 · `docs/DESIGN_SYSTEM_APP.md`
- **Clos le 2026-08-19.** `allowed_commands` est publié par le runtime, dérivé
  de la table qui applique le refus ; un test passe à la vue un état inventé
  pour prouver qu'elle ne redérive rien. Un Spark `running` n'affiche que
  « Redémarrer, Arrêter, Supprimer » — pas de « Démarrer », même désactivé. Un
  état `creating` n'affiche **aucun bouton** et explique pourquoi.
- Confirmation de suppression intégrée au flux, ouverte **au clavier**, nommant
  le Spark et la conséquence, focus dedans, annulation rendant le focus.
- Cinq captures observées. **Deux défauts trouvés par l'observation** : le
  runtime publiant `allowed_commands` par ordre alphabétique, « Supprimer »
  arrivait en tête — l'action la plus dangereuse était la plus proéminente et la
  première atteinte au clavier ; et le journal affichait `ok`, valeur brute du
  backend, au lieu de « réussi ».

### [x] SPK-20 · Création d'un Spark avec aperçu d'admission

Afficher la capacité restante avant validation, et le refus motivé du backend.

- Spécification : `docs/DAT.md` §25 · `docs/DESIGN_SYSTEM.md` §6.9, §6.12,
  §7.1, §14.9
- **Clos le 2026-08-19.** Le bouton n'est désactivé que pendant l'envoi, jamais
  sur la foi de l'estimation locale — un test soumet une demande énorme mais bien
  formée et vérifie qu'aucun contrôle local ne la rejette. L'avertissement local
  utilise `accent` et dit « c'est le serveur qui décide » ; seul le refus de
  `sparkd` est rouge, et il conserve intégralement la saisie.
- Cinq captures observées. **Deux défauts trouvés par l'observation** : le refus
  affichait des octets bruts (`64424509440`) et le mot `memory` en anglais, alors
  que toute l'interface formate ; et l'avertissement estimé restait affiché à
  côté du refus qui fait autorité — deux messages disant la même chose, dont un
  moins fiable.

### [x] SPK-21 · Écrans ingress, clés SSH, snapshots

Rendre agissantes les trois sections que l'écran détail affiche en lecture seule
depuis SPK-19 : routes publiques, clés autorisées, instantanés.

Spécification : `docs/DAT.md` §26, qui s'appuie sur §17 (accès SSH), §18
(réconciliation de l'ingress) et §19 (instantanés).

- Trois panneaux du détail, pas trois écrans : une route et un instantané
  n'existent pas sans leur Spark (§26.1).
- Chaque formulaire s'ouvre dans le flux, un seul à la fois ; le focus y entre,
  l'annulation le rend au déclencheur, un refus conserve la saisie (§26.2).
- Routes : déclarer, retirer avec confirmation nommant le domaine, réappliquer
  sans confirmation ; `applied_at` vide s'affiche en `accent` et non en `danger`
  (§26.3).
- Clés : accorder depuis le registre, enregistrer une clé nouvelle, révoquer sans
  confirmation ; révoquer la dernière clé nomme sa conséquence ; l'empreinte
  affichée est celle du serveur ; le fragment `ssh_config` est donné à copier
  (§26.4).
- Instantanés : prendre sans confirmation, supprimer et restaurer avec ;
  `stateful` n'est pas proposé (§26.5).
- **Le refus `blocked_by_newer_snapshots` liste nommément les instantanés qui
  bloquent, et l'acceptation de leur perte n'est offerte qu'APRÈS ce refus,
  jamais avant** (§26.5).

DoD : les gestes partent réellement vers `sparkd` et l'écran relit l'état après
chaque succès ; aucun contrôle d'unicité de domaine côté interface ; l'ordre
refus-puis-acceptation est éprouvé par un test ; états chargement, erreur et
absence traités ; navigation clavier ; console du navigateur vierge ; captures
observées.

- **Close le 2026-08-19.** 35 tests de rendu et **8 parcours navigateur
  assertifs** (`e2e/gestes.test.mjs`, intégrés à `make test`) qui ouvrent le
  Spark depuis la liste, cliquent et saisissent. Ils vérifient que chaque geste
  part avec la bonne méthode et le bon corps, et que l'écran relit ensuite.
- Le parcours central est éprouvé deux fois : la première tentative de
  restauration part avec un corps `{}`, le refus nomme l'instantané bloquant, et
  `accept_losing_newer` ne part **qu'ensuite**.
- Neuf captures observées (20 à 28). **Deux défauts trouvés par l'observation** :
  les listes n'avaient pas les séparateurs du §6.19, si bien que dans la colonne
  étroite des instantanés le groupe d'actions passait à la ligne et se retrouvait
  entre deux instantanés — l'action voisine étant « Supprimer » ; et le refus de
  restauration ne nommait pas l'instantané visé.
- **Limite assumée** : ces parcours s'exécutent contre un faux `sparkd`. Il
  n'existe pas encore de pile locale à interroger — c'est SPK-23 — et l'E2E
  contre la pile réelle appartient à SPK-24. C'est le même niveau de preuve que
  SPK-18 à SPK-20, augmenté des parcours assertifs.

### [x] SPK-22 · Vue des pools de ressources de l'hôte

Écran de l'hôte : rendre l'admission control observable, c'est-à-dire permettre
de répondre à « pourquoi cette création serait-elle refusée, et de combien ? ».

Spécification : `docs/DAT.md` §27, qui s'appuie sur §7.7 (ce que l'admission
compte), §16 (la réserve de l'hôte) et §15 (adressage).

- Un écran à part, atteignable depuis la navigation principale : les pools ne
  dépendent d'aucun Spark et concernent tous les Sparks (§27.1).
- Chaque ressource montre **trois** grandeurs — capacité, alloué, disponible —
  jamais deux (§27.2).
- La soustraction de la mémoire est énoncée terme à terme : `MemTotal`, plafond
  de l'ARC, marge d'exploitation (§27.3, §16.1).
- Le CPU se lit à deux endroits : le pool partagé et la carte des cœurs, parce
  qu'un Spark `dedicated` retire des cœurs au lieu de consommer une réservation
  (§27.4).
- Le facteur de surengagement est affiché à côté de la capacité ; l'absence de
  facteur sur le stockage est nommée, pas laissée en blanc (§27.5).
- La portée de la réservation est **lue dans la réponse** (`reservation_guarantee`)
  et non écrite en dur (§27.6).
- `409 host_not_synced` est présenté comme une action à faire, pas comme une
  erreur ; `topology_synced_at` accompagne toujours la capacité (§27.8).

DoD : les trois grandeurs par ressource ; la soustraction mémoire visible ; la
carte des cœurs nomme le Spark propriétaire ; le surengagement affiché et son
absence sur le stockage expliquée ; `reservation_guarantee` relayée depuis la
réponse ; `host_not_synced` offre son remède comme bouton ; le relevé ne demande
aucune confirmation ; états chargement et erreur traités ; navigation clavier ;
console du navigateur vierge ; captures observées.

- **Close le 2026-08-19.** 28 tests de rendu, 2 parcours navigateur — l'écran est
  atteint AU CLAVIER depuis la liste, et le relevé part réellement — et une
  preuve d'API qui vérifie que les deux termes se recomposent en la réserve
  annoncée et que la soustraction aboutit à la capacité allouable.
- **Migration `002_part_arc`** livrée en préalable : `memory_reserve_bytes`
  portait la somme de l'ARC et de la marge, et la somme seule ne dit pas laquelle
  des deux vannes tourner. Voir OP-03 du contrat de déploiement.
- Quatre captures observées (29 à 32). **Trois défauts trouvés par
  l'observation** : `aria-current` était écrit en dur sur « Sparks » et mentait
  sur l'écran de l'hôte ; les deux liens de navigation se touchaient ; et mes
  faux Sparks sans identifiant faisaient afficher « S3 » là où le produit affiche
  un nom — la capture montrait un comportement que le produit n'a pas.

## Lot 4 — Qualité et exploitation

### [x] SPK-23 · Pile de développement autonome et seed

- Spécification : `docs/DAT.md` §12 (principes) et §28 (le contrat).
  *La référence pointait vers le §11, « Sécurité » — corrigé le 2026-08-19.*
- Deux processus, aucun service à orchestrer : `sparkd` avec le pilote factice et
  l'hôte console (§28.1). L'écart à la conteneurisation de `CLAUDE.md` §3 est
  assumé et tombe dès qu'un service réel entre dans la pile.
- L'inventaire accepte un serveur de genre `local`, joint directement : `sparkd`
  refusant toute adresse routable, un accès direct ne peut atteindre qu'un
  `sparkd` de boucle locale (§28.2).
- Le seed appelle les **routes HTTP de `sparkd`**, jamais du SQL direct : un seed
  en SQL peut produire des états que l'application ne sait pas atteindre (§28.3).
- Le pilote factice persiste ses instances : sans cela un Spark seedé « en
  marche » refuse `Arrêter` après un redémarrage (§28.4).
- `make seed` repart d'un registre neuf ; les noms sont stables (§28.6).

DoD : seed couvrant Sparks en marche, arrêtés, en erreur, en attente et dédié,
refus d'admission **réel**, routes d'ingress dont une non appliquée, clés dont un
Spark sans aucune, instantanés permettant le refus de restauration, historique
d'audit couvrant `ok`, `denied` et `error` ; `make runDev` démarre la pile et
`make seed` la peuple ; la console parcourue de bout en bout contre ce `sparkd`
RÉEL ; captures observées.

- **Close le 2026-08-19.** 12 preuves du seed, dont trois sur le seed lui-même :
  il repart d'un registre neuf, il est rejouable à l'identique, et il refuse un
  pilote réel.
- La console tourne **contre un `sparkd` réel** pour la première fois : six
  captures (40 à 45) parcourues à la souris depuis l'accueil, avec vrai registre,
  vrai contrôle d'admission et vrai journal d'audit.
- **Un défaut trouvé par l'observation** : un Spark `pending`, jamais appliqué,
  annonçait « Mesure en cours » alors que rien n'était mesurable — le §14.6
  interdit de confondre un calcul en cours avec une donnée inexistante. Aucun
  faux `sparkd` n'avait jamais produit ce cas.
- Deux constats étrangers consignés au registre : **INC-01** (le journal d'audit
  affiche les états techniques) et **INC-02** (un refus de création n'est
  rattachable à aucune demande). Tous deux attendent un arbitrage.

### [x] SPK-24 · Tests E2E Playwright depuis le parcours canonique

- Spécification : `docs/DAT.md` §29.
- Le harnais monte **sa propre pile** — `sparkd` et l'hôte console sur des ports
  libres, registre jetable seedé (§29.2). Un verdict qui dépend de ce qu'un
  humain a fait avant lui ne prouve rien.
- Aucune URL profonde, aucun appel d'API pour **agir** ; lire l'API pour
  **constater** un effet backend est au contraire exigé (§29.3).
- Les quatre refus réels du produit sont provoqués par l'interface et constatés à
  l'écran : capacité insuffisante, commande impossible dans l'état, restauration
  bloquée, domaine déjà pris (§29.4). Ce produit n'a pas de comptes
  d'utilisateurs : prétendre éprouver une authentification inexistante
  produirait un test décoratif.
- Un échec produit une capture et le texte de l'écran sous `e2e/captures/echecs/`
  (§29.5).
- La console du navigateur fait partie du verdict (§29.6).

DoD : parcours complets, souris et clavier uniquement, aucun accès direct à une
URL profonde ni appel d'API en contournement ; le harnais monte et démonte sa
pile ; les quatre refus couverts ; les effets backend constatés côté `sparkd` ;
la commande est documentée et entre dans `make test` ; console du navigateur
vierge de tout message applicatif.

- **Close le 2026-08-19.** 11 parcours (`make e2e`, dans `make test`).
- **Le harnais a trouvé deux défauts réels dès ses premières exécutions**, tous
  deux invisibles à tout ce qui existait :
  - **la console n'ouvrait jamais son tunnel.** Une console ouverte sur une
    machine fraîche affichait « Tunnel fermé » et « Les Sparks n'ont pas pu être
    chargés », sans aucun moyen d'y remédier. Le défaut a survécu à trois écrans
    et vingt captures parce que tous les harnais ouvraient le tunnel par un appel
    direct à l'API — le contournement même que cette DoD interdit. Corrigé, et le
    §22.6 du DAT dit désormais qui l'ouvre ;
  - **`validate` jetait le port d'un serveur local** et rendait toujours 9876 :
    une pile montée sur un port libre pointait sur un `sparkd` qui n'était pas le
    sien. Les preuves existantes ne le voyaient pas, l'une fixant `remotePort`,
    l'autre utilisant justement 9876.
- **Un défaut trouvé par l'observation** : le badge disait « rompu » et le bandeau
  « broken » à quelques centimètres. Le vocabulaire du tunnel vit désormais dans
  `tokens.js`, à un seul endroit.

### [x] SPK-25 · Manuel utilisateur

- Plan : `docs/MANUAL_PLAN.md`. Contrat de fraîcheur : `docs/DAT.md` §30.
- Les illustrations sont **produites** par un harnais contre la pile réelle
  seedée, jamais collectées à la main (§30.1). Si le parcours change au point que
  le harnais n'atteint plus l'écran, il échoue plutôt que de laisser une image
  périmée.
- Le lien manuel-image est vérifié **dans les deux sens** : toute image citée
  existe, et toute image produite est citée (§30.2). Une image orpheline n'est vue
  de personne et survit indéfiniment à l'écran qu'elle montrait.
- Un chapitre dont l'unité n'est pas livrée **n'est pas rédigé** : il figure avec
  sa raison et l'unité qui le débloque (§30.3).

DoD : les chapitres dont le comportement est livré et observable sont rédigés à
partir de la pile réelle ; les autres sont nommés avec leur blocage ; le harnais
d'illustrations et le contrôle des deux sens entrent dans `make test` ; aucun
secret ni adresse réelle ; captures observées.

- **Close le 2026-08-19.** Dix chapitres sous `docs/manuel/`, neuf illustrations
  produites par `make manuel` contre la pile seedée, sept contrôles dans la
  campagne.
- **M2 « Installer le serveur » n'est pas rédigé** : l'installation n'est pas
  outillée (SPK-26) et le repartitionnement du stockage attend un arbitrage
  (SPK-28). Le sommaire l'annonce avec ces deux unités.
- M6 et M7 portent une limite explicite : le déploiement d'une pile Compose dans
  un Spark est **mesuré sur matériel réel** et non reproductible sur la pile de
  développement ; l'émission d'un certificat n'a pas été éprouvée, faute de
  domaine (SPK-12).
- Le contrôle des deux sens vaut surtout pour les **orphelines** : une image
  citée mais absente laisse un cadre vide que quelqu'un finira par voir, alors
  qu'une image plus citée par personne survit indéfiniment à l'écran qu'elle
  montrait.

### [x] SPK-26 · Contrat de déploiement et procédure d'installation serveur

- Spécification : `docs/DAT.md` §31. Contrat : `docs/PROD_MIGRATIONS.md`.
- **Une seule liste de contrôles**, employée avant l'installation pour savoir ce
  qui manque et après pour constater l'état (§31.1). Deux listes divergeraient,
  et c'est l'après qui deviendrait faux.
- Chaque contrôle rend le verdict, la **valeur relevée** et la **commande** qui
  corrige ; `inconnu` se distingue d'`échec` (§31.2).
- La vérification est **lecture seule**, l'installation est un script distinct
  (§31.3) : un outil qui vérifie et répare finit par réparer ce qu'on voulait
  constater.
- **Mesuré le 2026-08-19** : le seul manque réel est que `sparkd` tourne depuis
  un terminal et ne survivrait pas à un redémarrage (§31.4). L'installation pose
  une unité systemd ; la vérification contrôle qu'elle est **activée au
  démarrage**, pas seulement démarrée.
- Le contrat de déploiement est remis à l'état mesuré : sa baseline n'est plus
  vide, et OP-02 est appliqué.

DoD : les contrôles sont éprouvés par des tests avec relevés injectés ; ils sont
**exécutés contre l'hôte cible réel** et leur sortie consignée ; l'unité systemd
et son script d'installation existent ; le contrat de déploiement décrit l'état
mesuré, sans opération déjà faite présentée comme en attente ; le chapitre M2 du
manuel est mis au niveau de ce qui est réellement outillé.

- **Close le 2026-08-19.** 35 preuves avec relevés injectés, et **l'installation
  réellement exécutée sur l'hôte cible** : les neuf contrôles y sont verts,
  `sparkd` est en service systemd activé au démarrage, et la topologie relevée
  donne 76,2 Gio allouables — soit exactement la soustraction du §16.1.
- **Le premier passage contre l'hôte a trouvé un défaut dans le contrôle
  lui-même** : la surface réseau dénonçait le port 53 de `dnsmasq`, lié au bridge
  **privé** que les Sparks doivent joindre, et ne reconnaissait pas
  `127.0.0.53%lo` comme de la boucle locale. Il classe désormais l'adresse.
- **`readyz` était figé** : il annonçait « degraded » et deux pilotes « non
  implémentés » quoi qu'il arrive. Un endpoint de disponibilité qui rend toujours
  la même chose ne distingue pas un serveur sain d'un serveur en panne, et c'est
  de lui que dépend la vérification de déploiement. Il sonde désormais.
- **OP-02 était présenté comme en attente alors qu'il est appliqué.** Corrigé.
- Reste hors de CETTE unité, et le chapitre M2 le dit : la mise en place des
  prérequis et le choix du stockage. SPK-28 en a livré le geste de création ;
  SPK-68 doit désormais l'intégrer au parcours complet d'installation distante.

### [x] SPK-27 · Vérification par mesure des hypothèses du DAT §13

Les points listés au §13 du DAT, chacun mesuré sur l'hôte cible et consigné.
*L'unité annonçait « sept points » ; le §13 en compte treize — corrigé le
2026-08-19.*

- Spécification : `docs/DAT.md` §13 lui-même. Elle existe et énumère ce qui reste
  à mesurer : la réécrire pour se donner un commit documentaire serait une
  session en échec.
- Restaient au 2026-08-19 : le point **12**, la tenue de l'ARC **sous charge** —
  la mesure statique ne disait que le plafond —, et le point **13**, ce que le
  quota compte lorsque la compression est active.
- Le point 12 impose un livrable de code : une mesure ponctuelle répond une fois.
  La consommation réelle de l'ARC doit être **observable en continu**, faute de
  quoi la vérification périme dès qu'on la termine.

- DoD : chaque hypothèse est soit confirmée par une mesure archivée, soit
  infirmée et le DAT corrigé en conséquence ; la consommation de l'ARC est
  exposée par le runtime et visible à l'écran ; le manuel énonce ce que « 10 Gio »
  désigne réellement.

- **Close le 2026-08-19.** Les treize points du §13 sont désormais mesurés et
  archivés. Aucun n'était en attente.
- **Point 12** — 24 Gio incompressibles écrits puis relus : l'ARC monte à
  16,00 Gio et n'y dépasse pas. La réserve du §16.1 est donc **nécessaire** — il
  atteint son plafond dès qu'on lui donne de quoi le remplir — et **suffisante**.
- **Point 13** — dans un quota de 2 Gio, 8 Gio de zéros ont coûté 24 Kio, et
  2 Gio incompressibles l'ont épuisé exactement. Décision : la compression reste
  active, l'écart est documenté. Il joue toujours en faveur du locataire.
- Livrable de code : la consommation de l'ARC est publiée par le runtime, lue à
  chaque requête et non persistée, et affichée face à son plafond. Vérifié sur
  l'hôte réel — 0,80 Gio annoncés, 0,80 Gio dans `arcstats`.

### [x] SPK-29 · Regrouper les Sparks sous un parent cgroup de poids maîtrisé

Mesuré le 2026-08-18 : Incus place chaque Spark à la **racine** de cgroup v2, frère
de `system.slice`, `user.slice` et `init.scope`, tous à `cpu.weight=100`. Le poids
d'un Spark est donc arbitré contre l'hôte et pas seulement contre les autres
Sparks : la réservation n'est proportionnelle qu'entre Sparks, jamais absolue.

C'est la correction la plus lourde de la campagne : elle touche la promesse
centrale du produit.

- Spécification : `docs/DAT.md` §7.3 bis (le constat) et **§32** (la correction).
- **Mesuré le 2026-08-19** : `raw.lxc` avec `lxc.cgroup.dir.container` place le
  Spark dans `spark.slice`. La loi de poids du §7.2 bis s'y applique inchangée
  (`25 % − 10 + 5 = 20`) et `cpu.max` reste `max`, donc le burst est préservé.
- Le poids de la tranche **n'est pas une constante** : `W = H × f / (1 − f)` avec
  `f = Σr / C`. Une constante rendrait la réservation absolue pour un seul taux
  de remplissage et fausse partout ailleurs (§32.2).
- Une **réserve CPU de l'hôte** devient nécessaire : sans elle `f → 1` et l'hôte
  n'ordonnance plus rien, pas même de quoi corriger la situation (§32.3).
- La tranche est une **unité systemd** : créée à la main elle disparaît au
  redémarrage, et la réservation redeviendrait proportionnelle en silence (§32.4).

- DoD **RÉVISÉE le 2026-08-21 par l'arbitrage du responsable**, et le motif est
  écrit au §32.2 : l'égalité stricte `r / capacité` obligerait à **retirer** du
  CPU à un locataire quand la Forge est au repos — donc à supprimer le burst pour
  être exact — et ferait bouger le poids sur un signal qui n'est pas un
  changement d'allocation. La DoD devient donc : **la réservation est un
  plancher**, tenu sous contention totale et dépassé sinon, mesuré et archivé.
  L'ancienne formulation n'est pas conservée à côté : elle décrivait une règle
  qui n'est plus celle du produit.

**Le mécanisme est LIVRÉ et prouvé sur l'hôte ; la DoD ne l'est pas encore.**

- Livré : le traducteur place tout Spark dans `spark.slice` ; le runtime
  recalcule le poids à la création, à la suppression et au démarrage ; la
  délégation des contrôleurs se réaffirme ; la tranche est une unité systemd ; le
  préflight gagne le contrôle `RUN-SLICE` ; `SPARKD_CPU_RESERVE` existe.
- Prouvé sur l'hôte : un Spark créé par `sparkd` atterrit **dans** la tranche,
  poids `245` — la loi `250 − 10 + 5` du §7.2 bis s'applique inchangée — et
  `cpu.max` reste `max`, donc le burst est préservé. Le poids de la tranche est
  passé à `100` à la création d'un Spark réservant 1 CPU, exactement la valeur du
  tableau du §32.2.
**MESURE SOUS CONTENTION TOTALE, le 2026-08-21**, sur la Forge de validation —
et elle a trouve un DEFAUT GRAVE avant de pouvoir rien mesurer.

- **Le poids etait ecrase par systemd, en silence.** `spark.slice` est une unite
  systemd, donc systemd est l'autorite sur ses proprietes de cgroup ; l'unite
  porte `CPUWeight=1` comme point de depart et le **reaffirme** a chaque
  reconciliation. Le produit ecrivait le fichier `cpu.weight` : sa valeur tenait
  jusqu'au premier `daemon-reload`, puis retombait a **1**. MESURE :
  `ecriture -> 180`, `daemon-reload -> 1`. La promesse centrale du produit
  s'evaporait sans qu'aucun controle ne rougisse — le registre et le calcul
  restaient justes. **Corrige** : le poids se pose par
  `systemctl set-property`, et systemd le reaffirme au lieu de l'ecraser
  (§32.4 bis). Verifie sur la Forge : 180 avant ET apres reconciliation.
- **Le mecanisme est ensuite verifie au pour-cent pres** : `spark.slice` a 180
  contre deux tranches a 100, la loi predit `180/(180+200) = 47,4 %`, la machine
  rend **47,9 %** sur 25 secondes de contention a trois.
- **La mesure corrige la loi une seconde fois** : `init.scope` est reste a
  **zero** — il ne contient que PID 1 et n'est jamais executable. Le `H = 300`
  pose est donc optimiste, le `H` reel vaut 200, et la tranche obtient
  systematiquement PLUS que la part visee.

- **Reste avant `[x]`, et c'est un ARBITRAGE du responsable, plus une mesure** :
  garder `H = 300` pose — la reservation reste un **plancher** tenu et depasse,
  ce que le produit fait et annonce aujourd'hui — ou **mesurer `H`** pour que la
  reservation devienne une egalite, au prix d'un poids qui bouge avec l'activite
  de la Forge. Les deux voies sont ecrites au §32.2.
**CLOSE le 2026-08-21.** L'arbitrage rendu, la DoD révisée est satisfaite :

- **le mécanisme est mesuré au pour-cent près** — 47,9 % obtenus pour 47,4 %
  prédits, sous contention des trois tranches ;
- **la portée est ÉNONCÉE par le produit**, et lue et non écrite en dur : le
  runtime publie `floor_under_contention`, l'écran des pools rend
  « Réservation garantie sous contention totale, dépassée sinon » — vérifié en
  capture (`e2e/captures/29-hote-pools.png`). La mécanique de lecture posée au
  §27.6 a fait exactement ce pour quoi elle existait : l'écran a suivi le
  changement de règle sans qu'on y touche ;
- **le manuel M4 dit la même chose**, avec le chiffre de la mesure ;
- **les mentions devenues fausses ont été RETIRÉES** partout où elles vivaient —
  DAT §7.3, §27.6, module d'admission, runtime, manuel — et non doublées d'une
  note.

### [x] SPK-30 · Marge de métadonnées au-dessus du quota vendu

Mesuré le 2026-08-18 : un Spark qui remplit son quota empêche Incus d'écrire son
`backup.yaml`, situé **dans** le jeu de données contingenté. Toute reconfiguration
échoue alors, y compris l'agrandissement qui débloquerait la situation.

- Spécification : `docs/DAT.md` §8.7 (le fait mesuré) et **§8.8** (le contrat).
- Portée : `SPARKD_STORAGE_METADATA_MARGIN`, défaut 64 MiB, refusée négative ;
  le traducteur pose `storage_bytes + marge` sur le disque racine ; l'admission
  évalue la demande et compte l'alloué du pool **marge comprise** ; le registre
  stocke la taille vendue et elle seule, donc aucune migration ; la console
  affiche la taille vendue comme limite et calcule le ratio sur elle.
- Ne change pas : la forme du refus d'admission (§7.7), la sémantique du quota sur
  les octets stockés (§8.7 fait 1), l'imputation des instantanés (§8.7 fait 2).
- DoD, aux trois niveaux du §8.8.5 :
  1. **traduction** — *T* octets vendus produisent un `root.size` de *T* + marge,
     et de *T* exactement quand la marge est nulle ;
  2. **admission** — un Spark qui tiendrait tout juste sans la marge est refusé
     avec elle, et le pool rend un alloué qui l'inclut ;
  3. **sur un hôte réel** — remplir un Spark jusqu'au refus d'écriture, puis
     l'agrandir, et constater que l'agrandissement aboutit. C'est le seul niveau
     qui prouve le fait du §8.7. Tant qu'il n'est pas exécuté, l'unité reste `[~]`.

**NIVEAU 3 EXÉCUTÉ le 2026-08-21 sur la Forge de validation, et il a INFIRMÉ la
promesse avant de la rétablir.**

Un Spark à 1 Gio, marge de 64 Mio, rempli de données incompressibles jusqu'au
refus (`Disk quota exceeded`, 0 octet disponible). Puis, sur ce dataset saturé :

| Geste | Résultat |
|---|---|
| écrire la **configuration** de l'instance | **ÉCHOUE** — `backup.yaml: disk quota exceeded` |
| agrandir la **taille du device** | **RÉUSSIT**, et la cellule respire aussitôt |

- **La marge ne protège PAS ce que le §8.8.1 affirmait.** Le quota ZFS porte sur
  le jeu de données ENTIER : le `df` de la cellule montre `vendue + marge`, et le
  locataire remplit donc la marge. Elle n'est ni invisible ni inaccessible.
- **Le produit posait la configuration AVANT le disque** — donc échouait
  précisément sur un Spark plein, le seul cas où l'agrandissement est urgent.
  **Corrigé** : le disque d'abord, la configuration ensuite. Une preuve garde
  l'ordre, car rien d'autre ne dirait qu'il compte.
- **Le niveau 3 est ensuite passé de bout en bout, par le produit** : Spark
  saturé, `PATCH` à 10 Gio, `applied: true` sans erreur, et le locataire écrit de
  nouveau. La cellule a été rendue à son état exact.

- **Reste un ARBITRAGE, pas une mesure** : rendre la marge réellement
  inaccessible exigerait `refquota = taille vendue` en plus de
  `quota = vendue + marge`. Incus ne pose que `quota`. Accepter la marge
  consommable — la promesse tient alors par l'ordre des gestes, ce que le produit
  fait — ou piloter `refquota` en contournant l'abstraction d'Incus. Écrit au
  §8.8.1.

**Le mécanisme est LIVRÉ et prouvé aux niveaux 1 et 2 ; le niveau 3 l'est depuis
le 2026-08-21.**

- Livré : `SPARKD_STORAGE_METADATA_MARGIN` (défaut 64 MiB, zéro accepté, négatif
  refusé au démarrage) ; le traducteur pose `taille vendue + marge` ; l'admission
  évalue la demande marge comprise et l'alloué du pool la porte ; `GET /v1/host`
  publie la marge unitaire **et** son coût total ; la carte du disque énonce
  l'écart et nomme la vanne ; M4 l'explique.
- Aucune migration : le registre stocke la taille vendue et elle seule, le quota
  est dérivé (§8.8.2 règle 1).
- Prouvé : 550 tests Python — dont la traduction pour quatre tailles × quatre
  marges, la marge nulle, la marge négative refusée, l'alloué du pool, le refus
  de ce qui tiendrait tout juste sans elle, et l'égalité des trois défauts
  (module, configuration, DAT) ; 215 tests de console ; un parcours E2E qui lit
  l'explication à l'écran **et** vérifie côté serveur que l'alloué vaut
  `Σ vendues + marge × Sparks`.
- Observé : illustration `docs/manuel/images/m4-pools.png`, reproduite depuis la
  pile seedée — cinq Sparks, 320 Mio de marge annoncés — et captures
  `e2e/captures/29-hote-pools.png` et `30-hote-mobile.png`, à 1440 et 390 px.
- **Reste à prouver, et c'est le seul écart** : le niveau 3. Il exige un hôte
  Incus avec un pool réel, pour remplir un Spark jusqu'au refus d'écriture puis
  l'agrandir. Aucun Incus n'est joignable depuis la machine de cette session
  (`which incus` ne rend rien). Les niveaux 1 et 2 prouvent que le quota posé
  porte bien la marge et que le pool la compte ; ils ne prouvent pas qu'elle
  suffit à `backup.yaml` sur le pilote réel.

### [x] SPK-31 · Version minimale d'Incus imposée par le nesting Docker

Mesuré le 2026-08-18 : avec Incus 6.0.0 (version d'Ubuntu 24.04), **aucun**
conteneur Docker ne démarre dans un Spark. `runc` ≥ 1.3 écrit ses sysctls à travers
un montage procfs détaché depuis le correctif de CVE-2025-52881 ; le profil AppArmor
qu'Incus applique au Spark interprète cet accès comme un accès à `/sys/...` et le
refuse :

```
open sysctl net.ipv4.ip_unprivileged_port_start file: reopen fd 8: permission denied
```

Le défaut est en amont, pas dans la configuration : il touche tout conteneur, avec
ou sans publication de port, et `--security-opt apparmor=unconfined` côté Docker ne
le contourne pas puisque le profil fautif est celui du Spark. Le correctif est dans
**Incus 6.19**.

- **Vérifié le 2026-08-18.** Incus porté en **7.3** depuis le dépôt amont Zabbly.
  Dans un Spark non privilégié, à idmap isolé, AppArmor actif et sans aucun
  `raw.lxc` de contournement : `docker compose up -d` démarre, et `nginx` répond
  **HTTP 200 depuis l'hôte** sur `10.77.0.38:8080`. Docker retient `overlayfs`
  au-dessus du rootfs ZFS, cgroup v2.
- Conséquence portée au contrat de déploiement : Incus ≥ 6.19 obligatoire, version
  des dépôts Ubuntu interdite, et installation **avant** la création du moindre
  Spark. Ce n'est pas une préférence, c'est une condition de fonctionnement.

### [~] SPK-28 · Partitionnement fourni à la création du serveur

**Arbitrage du responsable, 2026-09-14 : la création du miroir est éprouvée sur
la Forge ACTUELLE.**

**Ce que cela ne veut PAS dire, et il faut l'écrire avant d'agir** : le pool
`spark` de la Forge porte les Sparks du responsable. Il n'est ni recréé, ni
détruit, ni touché. Ce qui est éprouvé est le **chemin de création d'un miroir**,
sur des supports jetables, puis défait — sans quoi l'épreuve détruirait
précisément ce que l'unité existe pour protéger (`CLAUDE.md` §9).

**Arbitrage du responsable, 2026-09-02. Il n'y a plus qu'une disposition.** Le
pool de la Forge est un miroir ZFS natif sur deux supports portés par deux
disques physiques distincts — disques entiers ou partitions réservées —, ou un
pool ZFS existant qu'on réutilise. Le pool sur fichier est **retiré** : il
n'apportait pas la protection contre la corruption silencieuse, n'a jamais été
exécuté sur une Forge réelle, et portait la plus grande part de la surface
d'installation. Il en découle une **règle d'éligibilité** : une Forge exige deux
disques ; une machine à disque unique, ou n'offrant qu'un seul support libre,
n'est pas installable, et le diagnostic le nomme au lieu de basculer vers un
repli (`docs/DAT.md` §8.5 révisé).

Ce qui reste vrai de l'arbitrage du 2026-08-20 qu'il remplace : ce qui est dû
n'est pas un repartitionnement de la machine existante, mais le moyen d'obtenir
d'emblée une machine bien partitionnée, et de rendre le reste configurable. Ce
qui cesse d'être vrai : les « deux dispositions de rang égal ». La Forge de
validation tourne d'ailleurs sur un miroir natif depuis la réinstallation du
2026-08-30, ce qui a retiré à la disposition sur fichier son dernier usage réel.

- Spécification : `docs/DAT.md` §8.2, §8.5, §8.6 · `README.md`.
- Portée :
  1. le `README.md` compose le **schéma de partitionnement JSON** à fournir à
     Scaleway à la création du serveur, qui laisse d'emblée une paire de
     partitions libres pour le pool ZFS en miroir. Un exploitant qui part d'une
     machine neuve n'a alors rien à repartitionner ;
  2. **tout est configurable** : supports du miroir, nom du pool, pilote. Aucune
     de ces valeurs ne reste codée en dur, ni dans les scripts, ni dans le
     contrat de déploiement.
- Le §8.5 énonce UNE disposition, et dit ce que la disposition retirée
  n'apportait pas — sur fichier, ZFS ne gère pas le
  miroir et ne répare pas la corruption silencieuse.
- DoD : le schéma JSON figure au README, avec ce qu'il produit et comment le
  fournir ; un exploitant qui suit le README obtient les partitions attendues ;
  aucune valeur de stockage n'est codée en dur — vérifié par une recherche, pas
  par mémoire ; le §8.5 et le contrat de déploiement disent la même chose que le
  README.
- Note d'exploitation conservée : aucune mesure de débit disque menée sur un pool
  sur fichier ne caractérise la machine — elle traverse deux systèmes de fichiers.

**Livré le 2026-08-20.**

- **§8.5 révisé** : deux DISPOSITIONS, plus une cible et un repli. Ce que la
  disposition sur fichier n'apporte pas est dit franchement — la protection
  contre la corruption silencieuse est **absente**, pas dégradée.
- **§8.5 bis écrit** : le contrat des valeurs configurables, réparties selon une
  frontière qui n'est pas arbitraire — `sparkd` ne CRÉE aucun pool, il en lit un.
- **Trois valeurs codées en dur trouvées par recherche** et retirées de
  `sparkd.preflight`. Sur une Forge dont le pool s'appelle `tank`, la
  vérification annonçait « pool « spark » absent ».
- **`scripts/creer-pool.sh`** : le pool se crée par un geste paramétré, dans
  l'une ou l'autre disposition. Trois refus, dont celui d'écrire sur un
  périphérique non vide — **avant** d'écrire, en montrant ce qui a été trouvé.
- **Le schéma JSON est au README**, avec ce qu'il produit et pourquoi `sda5` et
  `sdb5` restent des périphériques nus.
- **OP-01 close**, avec son motif. Plus aucun document ne dit « provisoire ».
- **Preuves** : 11 du geste et du schéma — le premier script du dépôt à être
  éprouvé, exécuté pour de vrai avec `id`, `incus` et `wipefs` doublés —, plus
  4 du préflight configurable. 722 preuves Python au total.

- **Corrigé le 2026-08-28** : le schéma publié n'avait pas la forme de
  `scaleway.baremetal.v1.Schema`. `disks` et `raids` y étaient des objets indexés
  par périphérique là où l'API attend des **listes**, deux libellés — `bios`,
  `pool` — n'existent pas dans l'énumération, et `size: 0` ne vaut pas « tout
  l'espace restant ». Aucune preuve ne pouvait le voir : elles lisaient la forme
  qu'elles avaient elles-mêmes supposée. Le schéma est refait sur la géométrie
  réelle des disques de la Forge, et les preuves tiennent désormais la forme et
  les énumérations de l'API.
- **Reste avant `[x]`, et c'est le seul écart** : le schéma JSON n'a **jamais été
  soumis à un hébergeur**. Il est conforme au schéma publié de l'API, et une
  preuve le relit depuis le README pour garder que la paire reste libre — mais
  « un exploitant qui suit le README obtient les partitions attendues » demande
  soit un appel à `partitioning-schemas/validate`, soit une machine commandée,
  que la session ne peut pas fournir. **Nécessite une action humaine.**

### [x] SPK-32 · Catalogue d'images vérifié et choix par liste à la création

`spark.image` est aujourd'hui un texte libre, et le seul contrôle local porte sur
le **dépôt**, pas sur l'alias : `translate.split_image()` accepte
`images:debian/31`. Le refus ne vient alors que d'Incus, à `apply`, après que la
ligne du registre a été écrite et la ressource comptée (§14.2) ; le Spark reste en
`error` avec ses quotas engagés jusqu'à sa suppression.

- Spécification : `docs/DAT.md` §33, §25.3 · `docs/DESIGN_SYSTEM.md` §5.4, §6.27
  (la liste vit dans une section de fenêtre) · `docs/SCHEMA.md` (migration due
  avec l'unité) · manuel M5.
- Portée : table de catalogue dans le registre + migration ; seed des références
  connues ; `GET /v1/images` ; relevé explicite daté, avec les trois états
  `verified` / `missing` / `unknown` (§33.3) ; refus à la création d'une référence
  absente ou non vérifiée, **avant** écriture de la ligne ; liste déroulante à la
  création alimentée par le catalogue (§33.5) ; ajout d'une image au catalogue
  comme geste explicite, hors formulaire de création.
- Dépend de : rien. Ne dépend **pas** de SPK-28 ni de SPK-29.
- Hypothèse à mesurer avant clôture : la voie de vérification — index
  simplestreams du dépôt, et `GET /1.0/images` d'Incus pour ce qui est local — n'a
  jamais été mesurée sur l'hôte (§33.3). Tant qu'elle ne l'est pas, l'unité reste
  au mieux `[~]`.
- DoD : un alias inexistant est refusé **à la création**, avec un message qui le
  nomme, et le registre reste inchangé — prouvé par un test d'API ; l'écran de
  création ne présente plus de champ libre — prouvé par un parcours E2E depuis le
  parcours canonique ; le relevé affiche sa date et distingue les trois états ;
  seed, manuel M5 et captures refaits ; `@spec` / `@verifies` posés.

**Livré et prouvé, sauf deux points de la DoD.**

- **Mesuré d'abord** (§33.3 corrigé) : la clé de produit porte le nom de code, et
  l'alias vit dans un champ à part — `debian/13/amd64` n'existe pas. Relevé réel :
  quatre références vérifiées sur 272 produits, `images:debian/31` donnée absente.
- Migration `003_catalogue_images`, module de catalogue, trois routes, refus
  **avant** l'écriture de la ligne, liste déroulante à la création.
- 17 preuves d'API et 6 de rendu. Celle qui porte l'unité compare l'allocation du
  pool avant et après un refus : rien n'est engagé.
- Le seed employait `images:debian/99` pour provoquer son Spark en erreur, ce que
  l'unité rend impossible. Il s'appuie désormais sur sa seule injection de faute —
  le vrai chemin d'erreur, au lieu d'une référence impossible.
- **Close le 2026-08-19.** Les deux manques sont livrés.
  1. **L'écran du catalogue** — onglet Images sous Hôte, comme le §34.1 le
     prescrit. Il affiche la date du dernier relevé, les trois états avec des
     libellés et des couleurs distincts, et ce que le relevé a constaté pour
     chaque entrée. « Non relevée » est en `accent` et non en `danger` : ce n'est
     pas une panne mais un relevé qui n'a pas eu lieu. Les entrées absentes
     restent affichées, et l'écran dit pourquoi.
  2. **Trois parcours E2E** depuis l'accueil, à la souris : l'absence de champ
     libre, les options comparées à ce que `sparkd` déclare proposable, et le
     geste d'ajout qui crée une entrée non relevée.
- Le geste d'ajout existe désormais par l'interface, et le relevé aussi.
- Les trois états ont été observés de bout en bout contre le vrai dépôt :
  `images:debian/31` ajoutée naît « Non relevée », puis le relevé la donne
  « Absente des 272 produits publiés ».
- **Un défaut trouvé par le parcours E2E** : le formulaire de création était
  peint deux fois, et une saisie faite entre les deux était effacée par le second
  rendu. La fenêtre s'est élargie quand le catalogue a ajouté une requête, et le
  refus de capacité n'arrivait plus parce que le nom avait disparu.

### [x] SPK-33 · Refonte de la navigation selon les trois degrés

La console rendait une barre horizontale à deux liens, trois panneaux
d'administration empilés dans le détail, et des formulaires ouverts dans le flux.
Le design system retient trois degrés : barre latérale, onglets, puis fenêtre en
lecture avec une modale par section.

- Spécification : `docs/DESIGN_SYSTEM.md` §5.4, §6.27, §9.1 ·
  `docs/DESIGN_SYSTEM_APP.md` §1 · `docs/DAT.md` §34.
- Portée : barre latérale de premier degré (Sparks, Hôte) avec le sélecteur de
  serveur et l'état du tunnel au-dessus ; onglets de second degré — *Instances*
  sous Sparks, *Pools* et *Images* sous Hôte ; **fenêtre** d'un Spark ouverte
  depuis la liste, portant ses propres onglets — Infos, Routes, Clés, Instantanés,
  Journal — puis ses sections ; chaque section porte ses commandes, qui ouvrent
  une modale **limitée à cette section**, en modification comme en insertion ;
  composant de modale unique, conforme au contrat du §6.27. Onglets portés par des
  liens et non un `tablist`, puisque ce sont de véritables destinations.
- La hiérarchie est une orientation. Ce que la revue vérifiera, ce sont les trois
  invariants du §5.4 : ce qui s'affiche et ce qui se saisit ne partagent pas la
  même surface, chaque surface a un seul sujet, une action sensible se confirme.
- Ne change pas : les confirmations restent dans le flux (§6.22, §6.23), l'écran
  de création garde sa destination, les commandes de cycle de vie restent des
  boutons de l'onglet Aperçu (`docs/DAT.md` §34.2).
- Conséquence documentaire : le §26.2 du DAT cesse de dire « pas de modale » dans
  le même changement, et le tableau de `docs/DESIGN_SYSTEM_APP.md` §1 cesse de
  décrire une cible pour décrire l'écran.
- DoD : les parcours E2E du §29 passent **sans que leur intention change** —
  seuls leurs sélecteurs bougent ; le contrat clavier est prouvé pour les trois
  degrés (§9.1) : destination courante annoncée, onglet atteignable et annoncé,
  modale avec focus entrant, focus retenu, `Échap`, focus rendu au déclencheur ;
  captures refaites et observées, y compris sous 768 px et 1024 px ; manuel M3,
  M5, M7, M8, M9 mis à jour avec leurs illustrations ; `@spec` / `@verifies`
  posés.

**Livrée et intégralement prouvée le 2026-08-19.**

- **Degré 1** : barre latérale, avec le sélecteur de serveur au-dessus — c'est le
  contexte de toutes les destinations, pas une destination. Sous 1024 px elle
  passe en barre supérieure, libellés conservés.
- **Degré 2** : onglets — *Instances* sous Sparks, *Pools* et *Images* sous Hôte.
- **Degré 3** : la fenêtre d'un Spark répartit ses facettes en onglets — Aperçu,
  Routes, Clés, Instantanés, Journal —, chacune une véritable destination.
- Tous les onglets sont des **liens** avec `aria-current="page"`, jamais un
  `tablist` : le critère est l'URL, et un parcours vérifie qu'une facette survit
  au rechargement.
- **Les 14 parcours E2E passent sans que leur intention change** : seuls leurs
  sélecteurs ont bougé, comme la DoD l'exigeait. Deux parcours de plus éprouvent
  le contrat clavier des trois degrés et le rechargement d'une facette.
- **Un défaut trouvé par la mesure** : la page défilait horizontalement à 1024 et
  768 px — une piste de grille ne rétrécit pas sous la largeur de son contenu, et
  le tableau poussait la page entière. Vérifié après correction à 1440, 1024, 768
  et 390 px.
- Manuel M3 et M8 mis à jour ; captures et illustrations refaites.

- **La modale est livrée**, en un composant unique : `dialog` ouvert par
  `showModal()`, nom accessible égal au titre de la section, focus entrant dans le
  premier champ, focus retenu, `Échap` qui vaut annulation, focus rendu au
  déclencheur — **retrouvé par son identifiant**, jamais par `document.activeElement`,
  que le repaint détache —, arrière-plan inerte, une seule à la fois, plein écran
  sous 768 px. Les **quatre** saisies de la console y passent : route, clé,
  instantané, et l'ajout au catalogue d'images.
- Le §26.2 du DAT est réécrit et décrit la modale ; il conserve l'argument de coût
  qui avait fait choisir le formulaire dans le flux, pour qu'on ne le refasse pas.
  Le §33.2 dit que le catalogue suit la même règle, et le tableau de
  `docs/DESIGN_SYSTEM_APP.md` §1 décrit l'écran au lieu d'une cible.
- **Trois défauts trouvés par la mesure**, pas par l'œil : la modale collée au
  bord supérieur, qu'une règle d'espacement de bloc écrasait ; sous 768 px, un
  cadre resté à la hauteur de son contenu, laissant l'engagement flotter au milieu
  de l'écran ; et une attente de parcours devenue vraie d'avance, qui guettait la
  disparition d'une classe que plus aucun composant n'émettait.
- Manuel : M3 énonce ce qu'une saisie garantit au clavier, M5 nomme où vit le
  geste d'ajout au catalogue et l'illustre. Les illustrations des facettes sont
  recadrées — 1400 px était la hauteur des panneaux empilés.
- **Preuves exécutées** : 539 tests Python, 211 Node de la console, 6 de contrat,
  8 gestes, **18 parcours E2E**, 7 contrôles du manuel, build, contrat sans
  dérive, 35 captures et 10 illustrations refaites et observées. Modale mesurée et
  observée à 1440, 1024, 768 et 390 px : centrée, focus dans le premier champ,
  aucun débordement horizontal.

### [x] SPK-34 · Sparks protégés contre la modification accidentelle

Un interrupteur de protection par Spark. Tant qu'il est armé, **le runtime**
refuse toute écriture visant ce Spark — donc l'API comme la console. Il s'arme
avec un mot de passe et se lève avec ce même mot de passe.

- Spécification : `docs/DAT.md` §35 · `docs/DESIGN_SYSTEM.md` §6.23 (une action
  sensible se confirme ; un objet protégé se déverrouille d'abord) ·
  `docs/SCHEMA.md` (migration due avec l'unité) · manuel M8.
- Portée : colonnes de protection dans `spark` + migration ; empreinte `scrypt`
  à sel par Spark, jamais le mot de passe en clair, jamais journalisé (§21) ;
  `POST` et `DELETE /v1/sparks/{name}/protection` ; refus `423 spark_protected`
  sur toute écriture visant un Spark protégé — commandes, reconfiguration,
  routes, **octroi** de clé, instantanés y compris la restauration ; état protégé
  visible dans la liste et dans la fenêtre ; contrat d'API régénéré.
- **La révocation d'une clé n'est jamais refusée**, ni sur un Spark protégé, ni
  au registre général. Elle suit l'ordre refus-puis-acceptation du §26.5 : un
  premier appel rend `409 protected_sparks_affected` avec la **liste nommée** des
  Sparks protégés touchés, la console la présente en confirmation, un second appel
  porte `accept_protected` et aboutit. Aucun mot de passe n'est demandé sur ce
  chemin, et aucune protection n'est levée. Motif au §35.2 : une protection ne
  retient jamais un geste qui réduit un risque — clé qui a fuité, personne partie.
- Explicitement **hors** protection : la redistribution des cœurs (§7.4 bis) et
  la repondération de `spark.slice` (§32.2). Les bloquer ferait échouer la
  création d'un autre Spark.
- Ce que l'unité ne prétend pas : ce n'est pas un contrôle d'accès. Qui détient
  une clé SSH de l'hôte atteint `sparkd`, qui détient `root` atteint le registre
  (§35.1). La console ne présentera jamais la protection comme une frontière de
  sécurité, et le manuel non plus.
- DoD : un test d'API prouve le refus `423` sur **chacune** des écritures listées,
  avec les vrais droits, sans passer par l'interface ; un test prouve que les deux
  recalculs globaux passent toujours sur un Spark protégé ; un test prouve qu'une
  **révocation aboutit** sur un Spark protégé après acceptation, et que le premier
  appel a nommé les Sparks concernés ; un test prouve qu'aucun mot de passe
  n'atteint `audit_log`, et que la révocation y consigne les Sparks protégés
  touchés ; deux parcours E2E depuis le parcours canonique — armer, échouer à
  modifier, lever, modifier, réarmer ; puis révoquer une clé malgré le gel en
  passant par la confirmation qui nomme les Sparks ; captures observées ; manuel
  M8 et seed mis à jour ; `@spec` / `@verifies` posés.

**Livrée et intégralement prouvée le 2026-08-19.**

- Migration `004_protection_spark` : quatre colonnes, dont l'invariant — les
  quatre NULL ou les quatre renseignées — est porté par **deux déclencheurs**,
  SQLite n'ajoutant pas de `CHECK` à une table existante. Elles naissent NULL :
  aucune protection n'est armée rétroactivement. `docs/SCHEMA.md` §4.1.
- `POST` et `DELETE /v1/sparks/{name}/protection`, plus un `GET` qui publie un
  booléen et une date — jamais l'empreinte, le sel ni les paramètres.
- Refus `423 spark_protected` sur les cinq familles d'écriture. Le Spark visé par
  un **retrait** de route se lit sur la route, pas sur l'URL.
- Le runtime cesse de publier `allowed_commands` sur un Spark protégé (§24.1) :
  l'écran n'a rien à redériver, et la barre nomme la protection au lieu de
  laisser croire que c'est l'état qui l'interdit.
- Révocation : ordre refus-puis-acceptation sur les deux routes, liste **nommée**,
  aucun mot de passe demandé, aucune protection levée, Sparks touchés consignés
  au journal.
- Seed : « analytics » protégé — le seul Spark qu'aucun autre parcours ne pilote,
  et son état `pending` rend la démonstration plus parlante. La vérification du
  seed envoie une commande et **exige un 423** : un badge posé sur une protection
  qui ne mord pas mentirait.
- **Preuves** : 586 tests Python — dont 20 sur le module, 16 par l'API avec les
  vrais droits et sans passer par l'interface, couvrant chacune des écritures
  listées, les deux recalculs globaux, les trois cas de révocation et l'absence
  de mot de passe au journal ; 224 tests de console ; 8 gestes ; **21 parcours
  E2E**, dont les deux que la DoD nomme ; 7 contrôles du manuel ; build ; contrat
  régénéré et sans dérive.
- **Observé** : `e2e/captures/36-liste-protege.png`, `37-fenetre-protegee.png`,
  `38-protection-modale.png` et `docs/manuel/images/m8-protection.png`.
- Deux preuves **révisées avec leur raison** : le seed tronqué, que la protection
  rendait incapable d'échouer, et la forme du refus `423`, qui sortait sans
  l'enveloppe `detail` de toutes les autres erreurs du produit.

---

## Lot 5 — Sécurité et continuité

Deux unités d'**instruction**. Elles ne livrent pas de fonctionnalité : elles
produisent une décision écrite, des unités de suite, et la liste motivée de ce qui
est écarté. Une instruction dont il ne sort qu'une intention est une instruction
ratée.

### [x] SPK-35 · Instruire la sécurisation des actions sensibles

Le §6.23 du design system impose une confirmation à toute action sensible, et
SPK-34 ajoute un verrou par Spark. Aucun des deux ne demande de **prouver qui
agit** : la confirmation ne distingue pas le responsable d'un script qui détient
sa clé.

L'unité instruit cette question, et elle commence par ce qui manque le plus :
**écrire le modèle de menace**. Sans lui, chaque option se discute au sentiment.

**Arbitrage du responsable, 2026-08-20 : le modèle de menace s'écrit D'ABORD, et
aucune option technique n'est choisie dans cette unité.** Elle est une
instruction pure — menaces hiérarchisées, options évaluées contre chacune, ce que
le produit ne prétend pas traiter — et le choix se fait ensuite, sur pièces.

Conséquence directe : **SPK-40** (signature des gestes par la clé du responsable)
reste subordonnée à cet arbitrage, et ne peut pas être livrée avant lui.

Menaces à nommer et à hiérarchiser, au minimum :

- une **clé SSH d'accès à l'hôte** volée, copiée ou restée active après un départ ;
- un **poste de travail compromis** sur lequel la console est ouverte, tunnel établi ;
- un **script d'exploitation** lancé sur le mauvais nom ou le mauvais serveur ;
- l'**erreur de main** du responsable lui-même — la seule que SPK-34 traite déjà.

Ce que le produit ne prétendra pas traiter doit être écrit aussi : `root` sur
l'hôte défait tout mécanisme dont le secret vit sur l'hôte, et le §35.1 l'assume
déjà pour la protection.

Options à évaluer, chacune contre le modèle de menace, son coût et son mode de
panne — la liste est ouverte, elle n'est pas un menu à cocher :

| Piste | Ce qu'elle apporte | Ce qu'elle coûte, et où elle casse |
|---|---|---|
| **TOTP** (RFC 6238), compatible Google Authenticator, optionnel par Spark ou global | un facteur que la clé SSH volée ne donne pas ; standard, hors ligne, sans matériel | le secret vit dans le registre, donc `root` sur l'hôte le lit ; dérive d'horloge ; enrôlement et **codes de secours** à concevoir, sinon un téléphone perdu enferme le responsable dehors |
| **Signature par la clé SSH déjà présente** — `sparkd` émet un défi, l'agent le signe | aucun secret nouveau, aucun enrôlement, lie le geste à la clé physique ; réutilise ce que le produit exige déjà ; **sert aussi de preuve d'audit non répudiable** (§36.3, SPK-39) | ne protège **pas** du scénario « clé volée », qui est le premier de la liste ; suppose un agent atteignable depuis l'hôte console |
| **WebAuthn / FIDO2** sur la console locale | facteur non exportable, résistant à l'hameçonnage ; `127.0.0.1` est un contexte sécurisé, donc techniquement ouvert | matériel à acheter et à doubler ; enrôlement, perte, récupération ; la charge de conception la plus lourde des quatre |
| **Ré-authentification à durée limitée** (« mode sudo ») | ramène le coût sur les seules actions sensibles au lieu de chaque geste | dépend de l'heure, donc du même défaut que le déverrouillage temporaire écarté au §35.4 — à trancher, pas à supposer |
| **Confirmation par frappe du nom** de l'objet | quasi gratuit, efficace contre l'erreur de main | ne prouve rien sur l'identité ; ne traite que la menace déjà traitée |
| **Application différée et annulable** d'une action destructive | rattrape l'erreur après coup, y compris celle qu'on n'a pas vue tout de suite | un geste « annulable » invite à moins réfléchir avant ; complique la machine à états du §14 |
| **Notification hors bande** des actions sensibles | détecte ce qu'aucun verrou n'a arrêté ; peu coûteux | introduit une dépendance sortante que le produit n'a pas aujourd'hui ; **détecte**, ne prévient pas |
| **Console en lecture seule par défaut**, bascule explicite | supprime la classe entière des clics accidentels | une bascule que l'on laisse active en permanence ne protège plus de rien |

- Spécification produite par l'unité : nouvelle section du `docs/DAT.md`, et
  extension du §6.23 du design system si une règle réutilisable en sort.
- Dépend de : SPK-34 pour l'articulation — un second facteur et un verrou ne
  doivent pas se recouvrir sans qu'on ait dit lequel prime.
- DoD : le modèle de menace est écrit et hiérarchisé ; chaque piste ci-dessus est
  soit retenue soit **écartée avec son motif** ; les pistes retenues deviennent des
  unités `SPK-NN` avec leur DoD propre ; la question de la **récupération** —
  facteur perdu, téléphone cassé, clé matérielle égarée — est tranchée avant toute
  implémentation, faute de quoi la première mise en service enferme le responsable
  dehors ; rien n'est implémenté sous cette unité.

**Instruction RENDUE le 2026-08-20 — `docs/DAT.md` §45.**

- **Le résultat principal**, et il déplace la question : tant que la clé du
  responsable ouvre un **shell** sur la Forge, un second facteur placé devant
  l'API de `sparkd` ne protège de rien contre une clé volée. Qui a la clé n'a
  aucune raison de passer par l'API — il entre par SSH et atteint le registre.
  Le facteur serait un guichet fermé à côté d'une porte ouverte.
- **Les cinq menaces se rangent en deux familles** qui n'appellent pas le même
  remède : l'**erreur** (acteur légitime, intention fausse → friction et nommage,
  déjà largement livré) et l'**usurpation** (acteur qui n'est pas celui que la clé
  désigne → un facteur, et seulement s'il ne vit pas là où le premier a été volé).
- **Ce que le produit ne prétendra pas traiter, écrit franchement** : un poste de
  travail compromis. Aucun facteur saisi sur ce poste n'y survit.
- **Retenues** : SPK-61 (restreindre la clé — préalable à tout facteur), SPK-62
  (notification hors bande — elle détecte, et c'est la seule mesure qui serve
  encore quand tout le reste a échoué), SPK-63 (frappe du nom sur les gestes
  destructifs).
- **Écartées avec leur motif** : WebAuthn (disproportion — sa résistance à
  l'hameçonnage traite une menace que ce produit n'a pas), ré-authentification à
  durée limitée (c'est le déverrouillage temporaire déjà écarté au §35.4),
  console en lecture seule (une bascule laissée active ne protège plus),
  application différée (ce qu'elle apporte est fourni par la notification, sans
  toucher à la machine à états). **TOTP est reportée**, pas rejetée : elle ne
  devient discutable qu'après SPK-61.
- **SPK-40 requalifiée** : ce n'est pas un mécanisme d'authentification — la clé
  volée signe. C'est de la **non-répudiation d'audit**, ce que le §36.3 disait
  déjà.
- **Récupération tranchée** (§45.5) : tout facteur futur aura pour unique voie de
  secours `root` sur la Forge, comme au §35.3. Le produit n'inventera pas un
  second mécanisme : il en aurait deux à défendre, et le plus faible ferait la
  sécurité de l'ensemble.
- **Articulation avec le §35** (§45.6) : le verrou porte sur un OBJET, un facteur
  porterait sur l'ACTEUR. Le verrou prime, et un facteur ne lèverait jamais une
  protection au passage.
- Rien n'a été implémenté, conformément à l'arbitrage.

### [x] SPK-67 · Le pilote factice doit mentir aussi peu que le vrai

**Relevé le 2026-08-21, en corrigeant SPK-36, et c'est ce défaut qui a permis
au précédent de survivre à 900 preuves.**

`FakeIncus` diverge du pilote réel sur deux points mesurés :

1. **il rendait la mauvaise exception.** Sur une instance absente,
   `set_instance_state` levait `IncusError` là où le vrai lève
   `InstanceAbsente` (`incus.py:_request`, tout 404). La route du cycle de vie
   attrapait donc l'une et laissait fuir l'autre : **vert en preuve, 500 sur la
   Forge**. Corrigé pour cette méthode ; les autres n'ont pas été revues ;
2. **il ne relit jamais son fichier d'état.** `__post_init__` charge une fois,
   puis `created` vit en mémoire. Le vrai pilote n'a aucun cache : il interroge
   Incus à chaque appel. Une cellule qui disparaît sous le produit est donc
   invisible au factice tant que le service tourne — l'évènement même que
   `docs/CONTINGENCE.md` §4 instruit ne peut pas être joué contre lui.

Le principe est déjà écrit dans le code, à côté de `delete_instance` : « le
pilote factice doit la rendre comme le vrai, sans quoi la règle serait éprouvée
sur une forme qui ne tournera jamais en production ». Il n'a été appliqué qu'à
une méthode.

Ce que l'unité doit trancher, pas seulement corriger :

- **jusqu'où** va la fidélité exigée. Un doublon n'imite pas tout : le §12 du
  DAT dit déjà qu'il ne prouve jamais qu'un quota est appliqué. La ligne se
  trace entre ce qu'il **imite** et ce qu'il **admet ne pas savoir** ;
- si l'état doit être **relu à chaque appel** — fidèle, et cela rend jouable la
  perte de cellule en preuve — ou si un levier explicite suffit. Le coût est à
  mesurer, pas à supposer ;
- toute divergence qui subsiste est **écrite près du code**, avec ce qu'elle
  empêche de prouver.

- Spécification : `docs/DAT.md` §12 · `docs/CONTINGENCE.md` §4.5.
- Portée : `services/sparkd/src/sparkd/incus.py`, classe `FakeIncus`.
- DoD : une preuve compare, méthode par méthode, l'exception rendue par le
  factice et celle du vrai pilote sur la même condition ; la perte d'une cellule
  hors du produit est jouable contre la pile de développement **sans redémarrer
  le service** ; les divergences restantes sont documentées.

**LIVRÉ le 2026-08-21, et l'unité s'est révélée plus large que son relevé.**

- **Le fait qui a tout décidé, et qui n'était pas dans le relevé initial** : le
  client RÉEL emploie **trois** aides privées, et une instance absente en
  ressortait en `InstanceAbsente` ou en `IncusError` selon celle qu'une méthode
  employait. « Lire l'état d'une cellule » ne savait donc pas dire qu'elle avait
  disparu, quand « la supprimer » le savait. La distinction sur laquelle
  reposent SPK-52 et le §14.6 dépendait d'un détail d'implémentation qu'aucun
  appelant ne peut connaître. Ce n'était pas le doublon qui mentait tout seul.
- **Contrat écrit AVANT le code** : `docs/DAT.md` §12.1, en quatre parties — le
  fait mesuré, la règle uniforme, ce que le doublon doit et ce qu'il admet ne
  pas savoir, et ce que la règle exige des appelants.
- **Le contrat est uniforme** : les trois transports mappent le 404 vers
  `InstanceAbsente`, et rien d'autre ne le fait. Deux bornes le tiennent : une
  collection n'est pas une instance, un code de sortie non nul reste une réponse.
- **Le doublon est aligné** sur trois points, chacun tiré d'un écart mesuré :
  la même exception que le vrai pour la même condition ; savoir simuler un
  pilote injoignable sur **chaque** méthode, contre quatre auparavant, faute de
  quoi la borne du §33.3 y était inéprouvable ; et relire son état à chaque
  opération, le vrai n'ayant aucun cache.
- **Une erreur de la session, corrigée avant clôture, et elle vaut d'être
  retenue.** Le relevé d'ouverture accusait `snapshots()` de rendre `[]` sur une
  instance absente là où le vrai « dirait » ne pas la trouver. La mesure sur la
  Forge, contre un vrai Incus, dit l'inverse : `GET .../snapshots` rend **200 et
  une liste vide** pour une instance inconnue, seul point du contrat à ne pas
  rendre 404. Le doublon était fidèle, et mon correctif l'avait fait diverger.
  La règle du §12.1.3 s'énonce donc dans l'autre sens : un doublon ne doit pas
  **en savoir plus** que le vrai, si inconfortable que ce soit. La première
  « mesure » était une lecture de code plus un 404 simulé — c'est-à-dire une
  supposition déguisée en mesure.
- **Neuf routes nomment désormais l'absence** — usage, instantanés, amorçage,
  clés — avec la même réponse que le cycle de vie : `409`, `cellule_absente`. La
  borne qui les en distingue est éprouvée : elles n'ayant posé aucun état
  transitoire, elles refusent **sans rien écrire**, et leur message n'annonce
  pas une panne qui n'a pas eu lieu.
- **Deux défauts que seule la vérification visuelle a montrés** : le seed
  retirait l'instance de la MÉMOIRE du pilote sans jamais l'écrire — donc
  « Prendre un instantané » sur le Spark orphelin RÉUSSISSAIT depuis que le
  doublon relit son état —, et le refus nommait « Reprendre » sur un écran qui
  n'offre que « Démarrer » et « Supprimer ». La garde du seed vérifie maintenant
  ce que le PRODUIT verra, et non ce que le seed se rappelle.
- **Preuves** : 45 qui comparent les deux pilotes **par énumération du
  protocole** — une méthode ajoutée demain y entre d'elle-même —, 18 sur les
  routes, et un parcours qui part de l'accueil, saisit au clavier et lit le refus
  dans la modale. Captures observées à 1440 et 390 px, console du navigateur
  vierge.
- INC-15 est **pris en charge** par cette unité, et corrigé au passage : il
  annonçait neuf routes, la mesure en donne six.

- **Les divergences ASSUMÉES sont écrites près du code**, dans la docstring de
  `FakeIncus`, comme le §12.1.3 l'exige : quota jamais appliqué, délais et états
  intermédiaires sautés, noyau et confinement absents. Chacune est de NATURE et
  non une dette — la combler demanderait un vrai Incus, auquel cas le doublon
  n'aurait plus de raison d'être.

### [~] SPK-36 · Instruire les plans de contingence et les gestes d'urgence

**Arbitrage du responsable, 2026-08-20 : commencer par la SAUVEGARDE DU REGISTRE.**
C'est le scénario le moins coûteux et le plus évident du lot, et c'est le seul du
lot qui se livre en **code vérifiable ici** plutôt qu'en document : sauvegarde ET
restauration, avec un test qui rejoue la restauration. Les six autres scénarios
suivront, et l'exercice réel que la DoD exige appartient au responsable, sur
l'hôte.

Le produit n'a **aucun** document d'urgence. Ce qu'il faut faire quand le pool
disparaît, quand l'hôte ne redémarre pas, quand le registre est corrompu ou
qu'une clé a fuité n'existe nulle part — et se découvre donc le jour où ça
arrive, sous pression, sans notes.

Scénarios à instruire, chacun avec **signal, geste immédiat, vérification,
reprise, et ce qui est perdu** :

- **perte du pool de stockage** — les instantanés vivent dedans (§19) : ils
  disparaissent avec lui. C'est le trou le plus grave et il doit être écrit tel
  quel, y compris dans le manuel ;
- **perte ou corruption du registre** `spark.db` — un fichier, et toute la
  correspondance Spark ↔ ressources ↔ routes ↔ clés avec lui. Sa sauvegarde est le
  candidat le plus évident du lot, et le moins coûteux ;
- **hôte qui ne redémarre pas** — reconstruction depuis `scripts/install-serveur.sh`
  et le contrat de déploiement : ce chemin est-il réellement praticable de bout en
  bout, et en combien de temps ;
- **`spark.slice` absente au démarrage** (§32.4) — la réservation redevient
  proportionnelle en silence : quel signal, quelle vérification ;
- **Incus indisponible ou incompatible après mise à jour** — SPK-31 a montré
  qu'une version en moins suffit à tout arrêter ;
- **saturation d'un pool** — disque (SPK-30), mémoire, adresses IPv4 (§15) ;
- **fuite d'une clé SSH** — le geste existe désormais et passe malgré le gel
  (§35.2) ; reste à écrire l'ordre des opérations et ce qu'on vérifie après ;
- **mot de passe de protection perdu** (§35.3) — la levée se fait sur l'hôte : la
  procédure doit être écrite, et journalisée quand elle est employée ;
- **Spark compromis de l'intérieur** — le locataire est maître de sa pile : que
  fait-on du Spark, de ses routes, de ses instantanés ;
- **entrée fantôme au registre** (INC-03) — une ressource comptée pour un Spark
  qui n'existe plus.

Ce que l'unité doit trancher, pas seulement décrire :

- les objectifs de reprise, **chiffrés** — combien de temps, combien de données
  perdues, par scénario. Un plan sans chiffre ne se vérifie pas ;
- ce qui est **sauvegardé** par le produit et ce qui reste à la charge du
  locataire. Aujourd'hui l'export hors machine est écarté et les applications
  sauvegardent vers un S3 externe par leurs propres moyens : cette frontière doit
  être énoncée là où on la lit, pas seulement dans le backlog ;
- qui exécute, avec quel accès, et ce qu'on fait quand cette personne est
  indisponible.

- Livrable : un document d'urgence dédié — `docs/CONTINGENCE.md` ou équivalent —
  lié depuis le README et le manuel, plus les unités de suite qu'il fait
  apparaître.
- DoD : chaque scénario ci-dessus a sa fiche complète ; **au moins un exercice
  réel** est exécuté sur l'hôte de validation et archivé — restauration du registre
  et reconstruction d'un Spark au minimum. Un plan jamais joué est une fiction, et
  ce dépôt ne déclare pas fait ce qui n'a pas été éprouvé ; les chiffres de reprise
  observés pendant l'exercice remplacent les chiffres espérés.

**Premier scénario livré le 2026-08-20 : la sauvegarde du registre.**

- **Le point de l'unité, mesuré** : le registre est en WAL, et une copie de
  fichier perd EN SILENCE ce qui n'a pas été reversé — 490 lignes sur 500, et la
  copie s'ouvre sans se plaindre. C'est le pire mode de panne d'une sauvegarde.
  L'API de sauvegarde en ligne rend 500 sur 500 sans arrêter le service.
- `sparkd.sauvegarde` **vérifie ce qu'elle vient d'écrire** — structure SQLite et
  chaîne d'audit — et **retire** une copie douteuse : la garder ferait croire
  qu'une sauvegarde existe, ce qui est pire que de n'en avoir aucune.
- La restauration refuse si `sparkd` répond, refuse un fichier qui ne se vérifie
  pas, et **déplace** le registre remplacé. Les `-wal` et `-shm` partent avec lui,
  sans quoi SQLite les rejouerait par-dessus le fichier restauré.
- **`docs/CONTINGENCE.md` créé**, lié depuis le README et le contrat de
  déploiement. Il porte la **frontière** — ce que le produit sauvegarde et ce
  qu'il ne sauvegarde pas — et nomme le trou le plus grave : les instantanés
  vivent DANS le pool, donc ils ne protègent pas de sa perte.
- **Preuves** : 10, dont une qui rejoue la mesure du WAL pour qu'une future
  « simplification » en `shutil.copy` rougisse immédiatement.

**L'EXERCICE DE RESTAURATION A ÉTÉ JOUÉ le 2026-08-21**, sur la Forge de
validation, de bout en bout et avec les seules commandes du document. Les
chiffres du §2.6 ne sont plus espérés :

```
sauvegarde   : 253 952 octets, 0,10 s, service en marche
restauration : 0,08 s
interruption : ~20 s, dominee par l'arret et le redemarrage de sparkd
verifications: preflight 12/0/0 · 2 Sparks avec leurs etats reels
               GET /v1/audit/verify -> intact: true, 51 entrees
```

- **La perte a été DÉMONTRÉE, pas affirmée** : une variable posée **après** la
  sauvegarde n'existe plus après restauration, celles posées avant sont là. La
  fenêtre de perte est l'intervalle entre deux sauvegardes, et rien d'autre.
- **Le dispositif s'est comporté comme écrit** : la restauration a refusé de
  s'exécuter tant que `sparkd` tournait, et elle a **déplacé** l'ancien registre
  au lieu de l'écraser.
- La Forge a été rendue à son état, données de démonstration comprises.

**DEUXIÈME SCÉNARIO INSTRUIT le 2026-08-21 : l'entrée fantôme, et la
reconstruction avec elle** — `docs/CONTINGENCE.md` §4. Instruit sur un cas
**réel** : la Forge de validation en portait un depuis deux jours, `mesure-cpu`,
que ni le préflight ni la console ne signalaient.

- **Ce qu'il coûtait, mesuré** : 1,5 CPU alloué au lieu de 0,5, et un poids de
  tranche de 180 au lieu de 43. La loi du §32.2 s'est vérifiée au chiffre près
  après suppression par le produit.
- **Contrôle `REG-FANTOME` ajouté au préflight** : il compare ce que le registre
  déclare à ce qu'Incus connaît, nomme les Sparks concernés **et ce qu'ils
  coûtent**, distingue un Spark jamais appliqué d'un fantôme, et rend « non
  mesuré » quand Incus est injoignable. Vu vert ET vu **rouge** sur la Forge.
- **La reconstruction a été JOUÉE** — le point 2 ci-dessous — sur un Spark
  jetable dont la cellule a été détruite hors du produit. `helo` n'a pas été
  touché et a été vérifié intact après coup.
- **L'exercice a fait sortir deux défauts de production** qu'aucune preuve
  existante ne pouvait voir, faute de détruire une cellule sous le produit :
  un Spark dont la cellule disparaît restait **coincé sans aucune commande**
  (corrigé, et c'est le plus sérieux), et le refus **exposait un chemin de
  l'API d'Incus** à l'exploitant (corrigé, §20).
- **Preuves** : 4 pour le contrôle, 8 pour la reprise — dont une qui reproduit
  la phrase du VRAI pilote, la seule forme sous laquelle la fuite était visible.

- **Reste avant `[x]`** :
  1. les **sept autres scénarios**, listés au §3 de `docs/CONTINGENCE.md` avec ce
     qui manque à chacun. Le huitième — *mot de passe de protection perdu* — est
     **instruit et joué de bout en bout** le 2026-09-14 (§5), sur un Spark
     jetable de la Forge de test.

     **Le jouer a révélé un défaut qu'aucune lecture n'aurait donné** : le geste
     de secours est **muet**. Un `UPDATE` qui retire les quatre colonnes de
     protection ne laisse aucune ligne au journal, parce qu'aucun chemin audité
     n'existe pour lui. Le seul geste capable de défaire une protection est donc
     aussi le seul que personne ne verrait. La procédure inscrit désormais la
     trace délibérément, et le §5.5 nomme les deux manques qui restent.

     **Arbitrage du responsable, 2026-09-14 : le geste est joué sur un Spark
     JETABLE de la Forge de test, et la procédure écrite comme jouée.** Lever une
     protection revient à retirer son empreinte du registre, sur l'hôte. C'est un
     affaiblissement, et le document doit le dire : ce geste **prouve que la
     protection ne résiste pas à `root` sur la Forge** — ce que le §35.1 affirme
     déjà, mais qu'un plan de contingence rend opératoire. Motif de la décision :
     un garde-fou dont personne ne sait se sortir devient un piège le jour où le
     mot de passe est perdu ;
  2. l'**ancre de la console** au §2.5 point 4 : la signaler exige la console
     lancée avec son tunnel, que l'exercice n'a pas monté. Le comportement
     attendu reste écrit, il n'est pas mesuré.

  La vérification visuelle du refus est **faite** : parcours depuis l'accueil à
  la souris et au clavier, captures observées à 1440, 900 et 390 px, focus atteint
  à la seule tabulation. Elle a sorti un défaut qu'aucune preuve ne voyait — le
  message nommait « retry » et « delete » quand les boutons portaient
  « Reprendre » et « Supprimer » — et un défaut voisin, INC-16.

### [x] SPK-37 · Un acteur réel dans le journal, et un journal qu'on ne récrit pas par mégarde

Le champ `actor` vaut aujourd'hui la chaîne littérale « responsable » ou
« sparkd » : le journal ne sait pas qui agit. Toute idée de signature bute d'abord
là-dessus (§36.7).

- Spécification : `docs/DAT.md` §21, §36.7 · `docs/SCHEMA.md` §9.
- Portée : identité réelle de l'appelant portée jusqu'à `audit.record()` — au
  minimum l'empreinte de la clé SSH qui a ouvert le tunnel, et la distinction
  explicite entre un geste humain et un événement du runtime (§36.4) ; complétude
  de la couverture des **écritures**, y compris celles du runtime ; verrou
  d'écriture sur `audit_log` — `UPDATE` et `DELETE` refusés au niveau de la base,
  pas seulement par convention de code.
- Ne journalise **pas** les lectures (§36.7), à deux exceptions : ouverture d'un
  tunnel, vérification d'intégrité.
- DoD : un test prouve qu'un `UPDATE` ou un `DELETE` sur `audit_log` échoue,
  exécuté directement en base et non par l'application ; un test recense les
  écritures de chaque module et prouve qu'aucune n'échappe au journal ; l'acteur
  d'un geste passé par la console est distinct de celui d'un événement du runtime,
  prouvé de bout en bout ; INC-02 est réexaminé au passage — un refus de création
  doit-il porter le nom demandé.

**Livrée le 2026-08-19, sauf un point de preuve nommé plus bas.**

- Migration `005_journal_acteur` : colonne `actor_class`, et **trois
  déclencheurs** — `UPDATE` et `DELETE` refusés, classe hors domaine refusée.
  SQLite n'ajoutant pas de `CHECK` à une table existante, la contrainte ne peut
  pas être une colonne. Contrat au §21.6, schéma au §9.1.
- La constante `"responsable"` **disparaît du dépôt** : elle affirmait une
  identité que rien n'établissait. L'acteur voyage par un contexte de requête,
  pour la raison qui avait imposé le chemin d'écriture unique — ce qui se passe
  à quatorze endroits s'oublie au quinzième. Sans déclaration : `inconnu` et
  `runtime`.
- Les cinq recalculs globaux se déclarent explicitement `runtime`, y compris
  déclenchés par une requête humaine (§36.4).
- L'hôte console pose `X-Spark-Actor` : le serveur, et l'empreinte de la clé SSH
  quand OpenSSH la lui dit. Un en-tête venu du navigateur est **écrasé**.
- La console affiche l'auteur de chaque ligne, et dit « déclaré », jamais
  « signé » : l'identité attribue, elle ne prouve pas (§21.6.2).
- **Preuves** : 604 tests Python — dont 18 propres à l'unité : `UPDATE` et
  `DELETE` directs **en base** qui échouent, `INSERT` qui reste libre, complétude
  vérifiée par lecture du code source, et la distinction des deux classes prouvée
  de bout en bout par l'API ; 232 de console ; 22 parcours E2E dont un dédié ;
  contrat régénéré. Capture `e2e/captures/39-journal-auteur.png` observée.
- **INC-02 réexaminé, et NON tranché** : l'arbitrage appartient au responsable.
  Ce que l'unité change se mesure — un refus portait « responsable » et porte
  maintenant l'identité déclarée, ce qui rend deux refus consécutifs
  distinguables par qui les a demandés. L'écart subsiste sur le **nom demandé**,
  toujours absent du message, et un test le constate au lieu de le masquer.
**MESURÉ CONTRE UN VRAI `sshd` le 2026-08-21**, sur la Forge de validation — et
la mesure a trouvé que **le relevé ne fonctionnait pas du tout**.

- **Le produit demandait le mauvais niveau de journalisation.** `Server accepts
  key` est un message `debug1:` ; le produit posait `LogLevel=VERBOSE`, qui
  s'arrête un cran avant. Mesuré, tunnel ouvert avec les options exactes du
  produit :

  ```
  LogLevel=VERBOSE ->  1 ligne,  0 « Server accepts key »
  LogLevel=DEBUG1  -> 81 lignes, 1 « Server accepts key »
  ```

  La branche « empreinte déterminée » du §21.6.3 ne se produisait donc
  **jamais**. Et rien ne le signalait : l'en-tête retombait sur
  `console/<serveur>`, une valeur de repli légitime, impossible à distinguer
  d'un repli mérité. **Corrigé** en `DEBUG1`.
- **L'analyseur, lui, était juste** : sur le flux réel il rend l'empreinte du
  poste et **ignore celle de l'HÔTE**, qui apparaît pourtant AVANT dans le flux.
  Une expression qui aurait pris « la première `SHA256:` » aurait attribué chaque
  geste à l'empreinte du serveur — identique pour tous, donc une identité qui
  n'identifie personne. Une preuve garde désormais ce piège.
- **Second défaut, trouvé en corrigeant le premier** : le flux d'erreur était lu
  **bloc par bloc**, et seule la première ligne du bloc était testée. Tout ce qui
  suivait une ligne bénigne atterrissait dans `lastError`, que `describe()`
  publie — un diagnostic affiché sur un tunnel qui va bien. Sous VERBOSE, la
  seule ligne émise, « Authenticated to … », y tombait à chaque tunnel réussi.
  Le passage à 81 lignes en aurait fait la règle. **Corrigé** : lecture ligne par
  ligne, et le succès d'authentification n'est plus pris pour une panne.
- **La chaîne entière est prouvée sur la Forge** — tunnel réel, geste réel,
  journal réel :

  ```
  env.set | classe: human | acteur: console/validation key=SHA256:Vf2N7ryPnZ…
  ```

  Les entrées antérieures au correctif portent, dans le même journal,
  `console/forge1` **sans clé** : l'avant et l'après se lisent côte à côte.
- **Preuves** : 4 de plus (29 sur le tunnel), dont deux vérifiées comme
  **échouant sans le correctif**.

### [x] SPK-38 · Chaîne d'intégrité du journal et ancre tenue par la console

Chaque entrée porte l'empreinte de la précédente, et la console retient la tête
qu'elle a vue. C'est l'ancre qui donne sa valeur à la chaîne, pas la chaîne
(§36.1, §36.2).

- Spécification : `docs/DAT.md` §36.1 à §36.5 · `docs/SCHEMA.md` (migration due).
- Dépend de : SPK-37 — chaîner un journal dont l'acteur est une constante n'a
  pas d'intérêt.
- Portée : sérialisation **canonique** figée et documentée ; empreinte de la
  ligne et de la précédente, calculées et insérées dans la **même transaction**
  que la lecture de la tête ; lignes de point de contrôle ; `GET` de vérification
  rendant l'état de la chaîne et la première rupture s'il y en a une ; ancre
  côté console — dernière tête connue par serveur dans l'inventaire local, et
  signalement lorsqu'une histoire ne la prolonge pas.
- Tranché avant la première ligne écrite : le journal **ne se purge pas**, ou une
  purge scelle le préfixe dans un point de contrôle (§36.5). Laisser la question
  ouverte reviendrait à casser la chaîne le jour où le fichier grossit.
- DoD : un test modifie une ligne en base et prouve que la vérification la
  **désigne** ; un test supprime une ligne au milieu et prouve la détection ; un
  test tronque la fin et prouve que **seule l'ancre** la détecte — la chaîne seule
  ne le peut pas, et le test le documente ; un test prouve qu'un trou
  d'identifiant, produit par un `ROLLBACK` réel, **ne** déclenche **pas** d'alerte ;
  un parcours E2E montre l'ancre signalant une histoire qui ne prolonge pas la
  précédente.

**Livrée le 2026-08-19, close le 2026-08-20 par le parcours au navigateur.**

- Migration `006_journal_chaine` : `entry_hash` et `prev_hash`, défaut à la chaîne
  vide. Les lignes antérieures **ne sont pas chaînées rétroactivement** — une
  chaîne recalculée ne prouverait que la capacité à calculer un `sha256`.
- Sérialisation **canonique figée** (§36.9.2), `id` exclu de l'empreinte.
- La tête se lit et la ligne s'écrit sous une même transaction ; quand une
  transaction est déjà ouverte, `record()` n'en ouvre pas une seconde — ce qui
  laisse un refus être journalisé hors transaction (§21.1).
- `GET /v1/audit/verify` : première rupture désignée, motif distingué —
  `entry_hash` (ligne récrite) ou `prev_hash` (ligne retirée ou insérée).
- **Purge tranchée** : le journal ne se purge pas. La vérification connaît déjà le
  point de contrôle, pour ne pas devoir être modifiée le jour de la purge.
- **Ancre** côté console : cinq verdicts, dont `shrunk` et `diverged`, les deux
  attaques que la chaîne seule ne voit pas. Jamais écrasée sur une alerte.
- **Preuves** : 617 tests Python — dont 13 propres à l'unité : ligne modifiée
  **désignée**, ligne supprimée au milieu **détectée**, ligne insérée détectée,
  troncature **non détectée et le test le documente**, trou d'identifiant sans
  alerte, refus hors transaction toujours chaîné ; 246 de console dont 11 sur
  l'ancre et 3 de bout en bout console → tunnel → `sparkd` ; 22 parcours E2E ;
  contrat régénéré.
- **Correction de spécification, mesurée** : le §36.5 affirmait qu'`AUTOINCREMENT`
  consomme un identifiant qu'un `ROLLBACK` abandonne. C'est **faux sur SQLite**,
  qui annule aussi `sqlite_sequence`. Le DAT est corrigé ; la règle « ne jamais
  juger la continuité des `id` » reste, comme garantie de conception.
- **Parcours E2E livré le 2026-08-20**, le dernier point de la DoD. Depuis
  l'accueil, à la souris et au clavier : la console pose sa référence, on coupe
  la fin du journal **en base**, et le même geste rend « le journal a raccourci »
  pendant que la chaîne, elle, s'affiche **intacte**. Un troisième relevé alerte
  encore — l'ancre n'est pas écrasée par l'alerte (§36.9.6).
- **Mesuré en écrivant ce parcours** : le verrou d'immuabilité de SPK-37 refuse
  le `DELETE`. Le parcours lève donc le déclencheur, coupe, puis le rétablit et
  **vérifie qu'il est revenu**. C'est le pouvoir que l'ancre suppose à
  l'adversaire (§36.1) ; ce n'est pas un contournement du produit, et le parcours
  ne s'exécuterait plus contre la Forge livrée s'il laissait la garde désarmée.
- **Défaut d'interface trouvé et corrigé au passage** : la rupture de chaîne
  portait `role="alert"`, l'alerte d'ancre non. Deux signaux de même gravité dont
  un seul est annoncé — et le muet était justement le seul que la chaîne ne sait
  pas voir. Règle écrite en `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-06**.
- **Fuite d'état corrigée** : le harnais de captures ne passait pas de chemin
  d'ancre, donc il écrivait dans le `~/.config/spark` du poste et le verdict de
  la capture dépendait de la machine qui la produisait. Chemin jetable désormais.
- Le parcours **ampute le journal de la pile** : il est le dernier du fichier, et
  un commentaire dit pourquoi il doit le rester. Même contrainte pour
  l'illustration `m12-ancre-alerte.png`, produite en dernier.
- Captures observées : `e2e/captures/44-journal-ancre-alerte.png`,
  `45-journal-ancre-mobile.png`, `docs/manuel/images/m12-ancre-alerte.png`.

### [x] SPK-39 · Onglet de supervision du journal

Le journal devient une destination sous **Hôte** (§34.1, §36.8) : il couvre tous
les Sparks.

- Spécification : `docs/DAT.md` §36.8 · `docs/DESIGN_SYSTEM.md` §5.4, §6.14
  (tableau), §6.13 (états de vue) · manuel M12.
- Dépend de : SPK-37 et SPK-38.
- Portée : entrées filtrables par résultat, action, acteur et période ; état de la
  chaîne et date du dernier relevé ; comparaison avec l'ancre de la console ;
  **classe** de chaque entrée — geste humain signé, ou événement du runtime
  (§36.4) ; la vérification est un relevé explicite, jamais rejoué à chaque
  affichage.
- À traiter dans la même unité : INC-01. Cet onglet expose sur une page entière
  l'écart de vocabulaire entre les messages du runtime et les libellés de
  l'interface ; il le rend plus visible qu'aujourd'hui, il ne l'invente pas.
- DoD : parcours E2E depuis le parcours canonique — ouvrir l'onglet, filtrer,
  lancer la vérification, lire son résultat ; un parcours montre l'écran quand la
  chaîne est **rompue**, et il est capturé ; captures observées, y compris état
  vide et données longues ; manuel M12 mis à jour.

**Livrée et intégralement prouvée le 2026-08-19.**

- `#/hote/journal`, troisième onglet de second degré. Il couvre **tous** les
  Sparks ; la facette d'un Spark reste, et répond à l'autre question.
- Cinq filtres au runtime — résultat, action (par **préfixe**), acteur (par
  sous-chaîne), classe, date minimale. Un filtre à valeur inconnue est **refusé**
  en `422`, jamais ignoré.
- La chaîne **et** l'ancre sont rendues à part, jamais résumées en un indicateur :
  une chaîne intacte avec une ancre qui alerte est exactement la troncature.
  Tant qu'aucun relevé n'a eu lieu, l'écran le dit au lieu d'afficher « intacte ».
- La vérification est un relevé **explicite**, jamais rejoué à l'affichage.
- L'écran n'écrit **jamais** « signé » — une preuve l'interdit.
- **Preuves** : 617 tests Python, 260 de console dont 14 propres à cet écran, 8
  gestes, **23 parcours E2E** dont celui que la DoD nomme — ouvrir, filtrer,
  vérifier, lire —, 7 contrôles du manuel, build, contrat régénéré.
- **Observé** : `e2e/captures/40-journal-supervision.png`, `41-journal-integrite.png`,
  `42-journal-mobile.png` (390 px), **`43-journal-chaine-rompue.png`**, et
  l'illustration `docs/manuel/images/m12-journal.png`.
- **Trois défauts trouvés par la mesure** : les filtres partaient en escalier
  (alignement par le bas, avec une aide de trois lignes) ; l'auteur tronqué
  n'était plus consultable ; et un « Tout afficher » s'affichait alors que tout
  était déjà affiché.
- **INC-01 traité comme la DoD le demande** : l'écart change d'échelle et la
  nouvelle mesure est consignée au registre. L'onglet ne réécrit aucun message —
  le trancher **serait** l'arbitrage, qui appartient au responsable — mais le
  manuel M12 le nomme, pour qu'on ne cherche pas une erreur là où il n'y en a pas.

### [x] SPK-40 · Signature des gestes par la clé du responsable

**Arbitrage du responsable, 2026-09-14 : le geste est signé par l'agent RÉEL —
FAIT le même jour, et il a trouvé un défaut que rien d'autre ne pouvait trouver.**

Ce que l'épreuve a demandé, dans l'ordre : poser `allowed_signers` sur la Forge
et régler `SPARKD_ALLOWED_SIGNERS` ; déclarer la clé de signature **depuis
l'écran Serveurs**, comme un exploitant ; redémarrer la console, parce qu'elle
lit l'inventaire à l'ouverture du tunnel ; puis armer une protection sur
`rootless-96` — un geste sensible et **réversible**.

**Le défaut, et il rendait l'unité inopérante en exploitation.** La Forge a
refusé : `422 signature_invalide`, alors que l'agent signait correctement.
L'identité déclarée est `console/<serveur> key=SHA256:…` (§21.6.3), et la Forge
la passait **telle quelle** à `ssh-keygen -Y verify -I`, qui en fait un
*principal*. Un principal d'`allowed_signers` ne peut pas contenir d'espace.

**Dès que la console connaissait son empreinte — c'est-à-dire toujours, en
exploitation — aucune signature ne pouvait se vérifier.** Le harnais ne le
voyait pas : son doublon signe pour un serveur `local` dont le tunnel ne porte
aucune empreinte, de sorte que l'identité y est le principal nu et qu'elle
passe. C'est exactement ce que le §36.3 annonce — *où la signature est produite
décide de ce qu'elle vaut* — appliqué à la vérification.

Corrigé au §36.10.2 bis : ce qui est **signé** garde l'identité complète, ce qui
sert de **principal** est réduit à `console/<serveur>`. L'empreinte reste au
journal, où elle dit quelle clé a servi ; elle cesse de prétendre être un nom.

**Preuve, après correction et redéploiement** — relevée dans le journal par
l'écran :

```
2026-09-14 15:47  réussi  spark.protect
console/spark-experiment key=SHA256:Oa0szulf…   signée
Protection armée sur « rootless-96 ».
```

Un agent SSH **réel** a signé un geste **réel**, et la Forge l'a **vérifié**. La
protection d'épreuve a été levée ensuite.

La console signe la requête avec la clé SSH du responsable, par son agent ;
`sparkd` conserve la signature et les octets signés. Root sur l'hôte peut alors
supprimer ou tronquer, mais **pas fabriquer** un geste authentique (§36.3).

- Spécification : `docs/DAT.md` §36.3, §36.4.
- **Requalifiée le 2026-08-20 par l'arbitrage de SPK-35 (§45.4).** Elle figurait
  parmi les pistes d'**authentification** ; elle n'en est pas une, puisque la clé
  volée signe. Ce qu'elle apporte réellement est la **non-répudiation d'audit** :
  elle ne prouve pas *qui* agit, elle prouve qu'un geste inscrit a bien été
  demandé et n'a pas été fabriqué par la Forge. Elle reste due à ce titre, et
  l'arbitrage qui la bloquait est rendu : **elle est démarrable**.
- Ce que l'unité ne prétendra pas : la signature atteste l'**intention**, pas ce
  que le runtime a fait ensuite ; le résultat reste couvert par la chaîne. Et une
  ligne produite par le runtime n'est signée par personne — la supervision le dit
  au lieu de le masquer.

**Contrat écrit et poussé avant le code, le 2026-08-21** : `docs/DAT.md` §36.10,
après mesure de SSHSIG sur OpenSSH 8.9p1.

**Découpage**, parce que les deux moitiés vivent sur des machines différentes et
que chacune se prouve seule :

1. **Côté Forge** — le registre porte la signature, `sparkd` la vérifie à la
   réception et l'expose ; plus l'outil de vérification hors ligne. C'est ce qui
   se prouve entièrement ici, avec un vrai `ssh-keygen`.
2. **Côté console** — la signature produite par l'agent du responsable sur chaque
   geste mutant. Elle suppose un agent atteignable, que la pile de développement
   n'a pas.

**Première tranche livrée le 2026-08-21 : côté Forge.**

- **Le point du contrat** : une requête **non signée passe**, une signature
  **présente et invalide** est refusée en `422`. Les confondre ferait de ce
  mécanisme un contrôle d'accès, ce que le §45.4 dit qu'il n'est pas — et
  l'inscrire ferait mentir le journal.
- **Mesuré sur OpenSSH 8.9p1** : les quatre refus rendent tous `255`. L'espace de
  noms `spark-audit` empêche de rejouer ici une signature faite pour un commit.
- **Migration 009** : trois colonnes qui vont ensemble ou pas du tout, un
  déclencheur l'impose. Elles n'entrent **pas** dans l'empreinte de la chaîne.
- **La vérification hors ligne** (`verifier_journal`) est celle qui porte la
  preuve, et une preuve simule l'attaque : root récrit une ligne et y colle une
  signature fabriquée.
- **Deux écarts fermés par les preuves** : un événement du runtime héritait de la
  signature de la requête déclenchante ; et le journal exposait la signature
  entière à chaque page, contre le §36.10.7.
- **Preuves** : 17 du module, 12 de route, avec de vraies clés et un vrai
  `ssh-keygen`. 762 preuves Python au total.

**Deuxième tranche livrée le 2026-08-21 : la console signe.**

- **Mesuré** : avec un agent, `ssh-keygen -Y sign -f <clé PUBLIQUE>` signe **sans
  que la clé privée soit sur le disque** — éprouvé en la retirant. La console
  signe donc sans jamais tenir le secret (§36.3).
- **Ne pas pouvoir signer ne retient jamais le geste** : le module rend un
  MOTIF, il ne lève pas. Un exploitant dont l'agent vient de se vider ne doit pas
  découvrir que son produit s'est verrouillé.
- Le message d'OpenSSH est **traduit** en ce qui manque vraiment (§14.7), et dit
  quoi faire — `ssh-add`.
- Une **lecture n'est pas signée** : signer ce qui ne laisse pas de trace ne
  prouverait rien.
- `signingKey` entre dans l'inventaire pour **tous** les genres de serveur, et
  ne porte qu'une clé **publique**.
- **Preuves** : 16, avec un vrai `ssh-keygen`, un vrai agent et de vraies clés.

**Troisième tranche livrée le 2026-08-21 : ce que les écrans en disent.**
Contrat écrit et poussé avant le code — `docs/DAT.md` §36.10.9, et §36.8.5 révisé.

- **La chaîne complète est éprouvée d'un clic.** Le harnais des parcours produit
  une VRAIE paire de clés dans son dossier jetable, la Forge la reconnaît par
  `SPARKD_ALLOWED_SIGNERS` sous l'identité `console/local` — celle-là même que
  la console déclare —, et `SPARK_SIGN_COMMAND` répond PAR GESTE comme le
  doublon Docker du §37.6 ter : il échoue sur le relevé de topologie et délègue
  tout le reste au vrai `ssh-keygen -Y sign`. Une seule pile porte la chaîne
  signée ET l'échec dit.
- **Le journal dit, ligne à ligne, ce que la Forge a VÉRIFIÉ** : « signée »,
  « non signée » — un état normal, jamais peint en rouge —, « sans objet » pour
  une ligne du runtime, que personne n'a demandée. La mention générale « Aucune
  entrée n'est signée » a disparu : vraie avant SPK-40, fausse après, et lue
  comme vraie sur la page même où l'on vient chercher une garantie.
- **L'échec de signature se dit dans la COQUILLE**, pas dans l'écran du geste :
  sa cause est l'état du poste, elle survit au geste et frappera le suivant. Il
  persiste à travers un changement d'écran et **s'efface de lui-même** dès qu'un
  geste repart signé. Règle réutilisable extraite : `docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-10.
- **Le motif voyage en JETON**, la phrase vit dans `tokens.js` — un en-tête HTTP
  ne transporte pas d'accent, et le §14.7 interdit le jeton brut à l'écran. Une
  preuve garde que les deux tables ne dérivent pas : un motif sans phrase serait
  un échec tu.
- **La clé de signature se déclare depuis l'écran *Serveurs***, pour tous les
  genres. Sans ce champ elle ne se déclarait qu'en éditant un fichier à la main
  — le défaut même que SPK-41 existe pour supprimer.
- **Preuves** : 2 parcours E2E, 7 de composant, 5 du vocabulaire, 2 de relais ;
  3 captures observées (`e2e/captures/47`, `48`, `49`).

- ~~**Reste avant `[x]` : aucun agent SSH réel n'a signé un geste.**~~ **Comblé
  le 2026-09-14** — voir en tête d'unité. Le harnais éprouvait la chaîne avec la
  clé privée voisine de la publique, le cas du poste sans agent que le §36.10.8
  admet ; c'est précisément cette différence qui cachait le défaut du §36.10.2
  bis.

### [x] SPK-41 · Catalogue local des serveurs, tenu depuis la console

Le catalogue **existe** — `~/.config/spark/servers.json`, validé, sans secret, et
`GET`/`POST /api/servers` le servent (SPK-16). Ce qui manque, c'est tout ce qui
permet de s'en servir sans éditeur de texte.

Constaté dans le code le 2026-08-19 :

- aucune interface n'appelle `POST /api/servers` : une entrée s'ajoute **à la
  main** dans le fichier ;
- il n'existe pas de `DELETE /api/servers` : une entrée ne se retire pas ;
- la console prend `servers[0]` au démarrage — **aucun sélecteur**, alors que
  `docs/DESIGN_SYSTEM_APP.md` §1 place le serveur courant au-dessus du premier
  degré de navigation ;
- le tunnel n'est ouvert **qu'au démarrage** (§22.6) : un tunnel rompu ensuite
  n'a aucune commande de reconnexion à l'écran.

- Spécification : `docs/DAT.md` §22.4, **§22.4 bis**, §22.5, §22.6 ·
  `docs/DESIGN_SYSTEM.md` §5.4, §6.27 (le catalogue est une section, l'ajout une
  modale) · `docs/DESIGN_SYSTEM_APP.md` §1 · manuel M3.
- Portée : ajout, modification et retrait depuis la console ; sélecteur de
  serveur courant, avec le dernier utilisé retenu ; commande de reconnexion
  explicite et reprise automatique visible ; alias `ssh` accepté en plus du
  triplet (§22.4 bis) ; proposition — jamais l'ajout d'office — des `Host` du
  `~/.ssh/config` ; **épreuve avant enregistrement** : le tunnel est ouvert et
  `/healthz` puis `/readyz` sont appelés **à travers lui**, et le résultat est
  affiché ; champ de version dans le fichier, pour que sa forme puisse évoluer
  sans deviner ; fichier en `0600`.
- L'épreuve **informe, elle ne décide pas** : un serveur injoignable au moment de
  l'ajout peut être enregistré quand même, avec l'avertissement. C'est la règle du
  §25.1, et elle vaut ici pour la même raison — la machine peut être éteinte.
- Prévoir le champ d'**ancre d'audit** par serveur (§36.2) : c'est ce fichier qui
  retiendra la dernière tête connue. SPK-38 l'écrit, SPK-41 lui laisse la place.
- Ne fait **pas** partie de la portée : stocker une clé, une phrase de passe ou un
  mot de passe (§22.4), et désactiver la vérification de la clé d'hôte (§22.4 bis).
- DoD : parcours E2E depuis le parcours canonique — ajouter un serveur, voir
  l'épreuve, basculer entre deux serveurs, rompre le tunnel et le rouvrir depuis
  l'écran, retirer l'entrée ; un test prouve qu'aucun champ de secret n'est
  accepté, même envoyé explicitement ; un test prouve qu'une entrée par alias
  `ssh` ouvre le tunnel sans que le produit connaisse ni `user` ni `port` ;
  captures observées, dont l'état « aucun serveur enregistré » ; manuel M3 et
  seed mis à jour.

**Le socle et le contexte sont LIVRÉS ; l'écran d'administration du catalogue ne
l'est pas.** Contrat au §22.4 ter du DAT, écrit et committé avant le code.

- **Livré et prouvé** :
  - genre **`alias`** — l'entrée ne nomme qu'un `Host` du `ssh_config`, et le
    produit ne connaît ni `user`, ni `port`, ni le rebond. Le tunnel passe le
    `Host` tel quel, sans `-p` ni `user@`, et **ne désactive jamais** la
    vérification de la clé d'hôte ;
  - **version du fichier** : la forme historique se lit encore et n'est **pas**
    réécrite à la lecture ; la conversion attend un enregistrement ;
  - **serveur courant persisté**, et sélecteur à l'écran dès qu'il y a le choix ;
  - `DELETE /api/servers` — **ferme le tunnel** avant d'effacer, et donne la place
    au suivant si c'est le courant qui part ;
  - `POST /api/servers/current`, `GET /api/ssh-hosts` (proposition, jamais ajout
    d'office, motifs écartés), `POST /api/servers/probe` ;
  - **épreuve** : tunnel temporaire, `/healthz` puis `/readyz` **à travers lui**,
    refermé dans tous les cas. Elle informe et ne décide pas — un serveur
    injoignable s'enregistre quand même ;
  - **commande de reconnexion** sur un tunnel rompu, la tentative étant montrée.
    Elle ne relançait rien jusqu'au 2026-09-16 : voir SPK-16 et le §22.4.6 bis.
- **Preuves** : 88 tests de l'hôte console, dont 13 propres aux nouvelles routes —
  secret refusé même envoyé explicitement, épreuve qui n'enregistre rien et ne
  laisse aucun `ssh`, retrait du courant, entrée par alias sans `user` ni `port` ;
  284 tests de console ; 617 Python ; 23 parcours E2E ; build.
- **Observé** : `e2e/captures/09-tunnel-rompu.png` — sélecteur, badge et commande
  de reconnexion, après correction d'un contexte qui était **écrasé** dans une
  barre latérale de 240 px.
- Deux preuves **révisées avec leur raison** : le message d'un genre inconnu
  énumère trois genres, et le fichier a un objet à sa racine.
**L'écran est LIVRÉ le 2026-08-20**, et sa surface est tranchée au §22.4.7 bis.

- Destination **« Serveurs »** au premier degré : elle gère ce qui est **déclaré**,
  là où le sélecteur au-dessus choisit ce qu'on **regarde**. Elle ne pouvait pas
  être un onglet sous *Hôte* — un catalogue rangé là disparaîtrait avec le tunnel
  qui le sert, alors qu'il est ce qui permet d'en choisir un autre.
- Tableau des serveurs, ligne du courant signalée, bascule, retrait confirmé qui
  **nomme** le serveur et dit ce qui n'est pas touché.
- Modale d'ajout dont les **champs suivent le genre** (§22.4.7 ter), candidats du
  `ssh_config` proposés dans une liste où l'on peut saisir librement, et
  **épreuve** dont le verdict ne bloque jamais l'enregistrement.
- **Défaut trouvé en produisant la capture de la DoD** : sans aucun serveur, la
  console affichait une erreur globale et l'écran du catalogue était
  **inatteignable** — alors que c'est le seul endroit d'où en déclarer un. Elle y
  mène désormais.
- **Défaut trouvé par le parcours E2E** : sur un fichier en forme historique, où
  le courant est nul, l'ajout d'un second serveur lui **volait le contexte**,
  alors que la lecture montrait le premier. Le test unitaire ne le voyait pas — il
  partait d'un fichier neuf.
- **Preuves** : 300 tests de console dont 16 propres à cet écran, 88 de l'hôte
  console, 617 Python, **25 parcours E2E** dont les deux de cette unité — le
  parcours complet de la DoD (ajouter, éprouver, basculer, retirer, avec l'effet
  constaté sur l'inventaire du poste à chaque étape) et le refus d'un secret ;
  build ; contrat sans dérive.
- **Observé** : `e2e/captures/44-serveurs.png`, `45-serveurs-ajout.png`,
  `46-serveurs-aucun.png` (l'état que la DoD nomme), et
  `docs/manuel/images/m3-serveurs.png`. Manuel M3 réécrit.
**Close le 2026-08-20.**

- **Modification** d'une entrée existante : chaque ligne porte son bouton, la
  modale s'ouvre **pré-remplie depuis l'entrée réelle** — un alias n'a ni
  utilisateur ni port, et les valeurs par défaut rempliraient des champs que le
  produit ne connaît pas. Le **nom y est en lecture seule** (§22.4.7 ter) : `POST`
  remplaçant par le nom, le changer créerait une seconde entrée en laissant la
  première. Le genre, lui, reste modifiable.
- **Pile de développement** : elle écrivait encore un tableau nu — la forme qui a
  causé le vol de contexte — et un seul serveur. Elle écrit la version 1 et
  **deux** serveurs, dont un par alias délibérément injoignable : sans lui, ni le
  sélecteur ni un tunnel fermé ne se verraient, et l'écran ne présenterait que le
  cas heureux.
- **Défaut trouvé sur la capture** : le focus entrait dans le champ « Nom », en
  lecture seule — la saisie commençait là où elle est impossible. Le composant de
  modale saute désormais les contrôles verrouillés, ce qui vaut pour toutes les
  modales du produit.
- **Preuves** : 617 Python, **305 de console** dont 21 propres à cet écran, 88 de
  l'hôte console, 6 de contrat, 8 gestes, **26 parcours E2E** dont les trois de
  cette unité — le parcours complet de la DoD, le refus d'un secret, et la
  modification qui ne duplique pas —, 7 contrôles du manuel, build, contrat sans
  dérive.
- **Observé** : `44-serveurs.png`, `45-serveurs-ajout.png`, `46-serveurs-aucun.png`,
  `47-serveurs-modifier.png`, et `docs/manuel/images/m3-serveurs.png`.

### [x] SPK-42 · Nommer la machine qui porte `sparkd`, et propager le nom

**ARBITRÉ le 2026-08-20 : la machine est une « Forge ».**

Un Spark est une fraction de machine, `sparkd` est le démon — la machine, elle,
n'avait pas de nom de produit. Elle était appelée « l'hôte », terme déjà pris :
le §22 nomme « hôte console » le processus Node du poste local. Le même mot
désignait donc deux machines différentes, et la console affichait les deux.

**Forge** lève la collision, se pluralise sans ambiguïté, survit en identifiant
de code comme en segment d'URL, et ne ment pas sur la portée : une Forge est
**une** machine, pas une grappe. Elle produit des Sparks, ce que le mot dit.

- Candidats instruits dans `docs/JOURNAL.md` (entrée du 2026-08-19) : **Forge**
  — retenu —, **Foyer**, et les écartés avec leur motif.
- Critères retenus pour trancher : lever la collision avec « hôte console » ;
  survivre en identifiant de code et en segment d'URL ; se pluraliser sans
  ambiguïté ; ne pas mentir sur la portée — c'est **une** machine, pas une grappe.
- Portée de l'unité, une fois le nom arbitré : glossaire du DAT et du design
  system d'application, libellés d'interface, `docs/manuel/`, puis la table
  `host`, la route `/v1/host`, le contrat d'API et ses types générés, le fichier
  `servers.json` et son schéma.
- **À faire maintenant ou pas du tout.** Le contrat n'a qu'un consommateur, le
  dépôt lui-même. Chaque unité livrée après cet arbitrage augmente le coût du
  renommage, et un produit qui garde deux mots pour la même chose finit par les
  employer tous les deux au hasard.
- DoD : le nom est arbitré et écrit ; plus aucune occurrence du terme abandonné
  dans le sens visé — vérifié par une recherche, pas par mémoire ; migration de
  la table et du contrat livrées ensemble ; `make contract-check` vert ; manuel
  et captures refaits.

**Le CODE est renommé le 2026-08-20 ; la documentation ne l'est pas encore.**

Le contrat du renommage est au **§1 bis** du DAT, écrit et committé avant le
code. Le point qui décide de tout y est écrit : c'est un renommage **sémantique**,
jamais textuel — `host` a trois sens ici et deux ne bougent pas.

- **Livré** :
  - migration `007_forge` : `ALTER TABLE host RENAME TO forge`. SQLite renomme
    sans recopier et met à jour les clés étrangères ; aucune donnée ne bouge.
    `hostname` **reste**, elle porte le nom réseau et non le concept ;
  - `GET /v1/forge`, `POST /v1/forge/sync`, `GET /v1/forge/cores`, refus
    `forge_not_synced`, contrat régénéré. **Aucun alias** sur l'ancien chemin ;
  - console : destination `#/forge`, entrée de navigation « Forge », et les
    libellés — « Ressources de la Forge », « Sections de la Forge », « réserve de
    la Forge », « tranches de la Forge », « mesurable sur cette Forge ».
- **Volontairement inchangé** (§1 bis.1) : le mot au sens **réseau** — `hostname`,
  `SPARKD_BIND`, le `host` d'un serveur dans `servers.json`, `sshHost`, et le
  libellé « Hôte, utilisateur et port » du formulaire d'un serveur SSH. Et
  « hôte console », dont la collision disparaît puisque l'autre sens s'en va.
- **Preuves** : 617 Python, 217 de console, 88 de l'hôte console, 6 de contrat,
  8 gestes, **26 parcours E2E**, 7 contrôles du manuel, build, `contract-check`
  vert. Captures et illustrations refaites ; `29-hote-pools.png` observée.
- **Cinq preuves révisées avec leur raison** : la liste des tables — qui exige en
  plus que `host` n'existe plus —, les chemins du contrat — qui exigent qu'aucun
  alias ne subsiste —, le chemin relayé par l'hôte console, et deux libellés.
- **Reste à livrer, et c'est pourquoi l'unité n'est pas `[x]`** :
  1. **la documentation** — `docs/DAT.md`, `docs/SCHEMA.md`, `docs/PROD_MIGRATIONS.md`,
     `docs/MANUAL_PLAN.md` et le **manuel** (M2, M3, M6, M10, M11, M12) emploient
     encore « hôte » au sens de la machine. C'est la tranche 3 du §1 bis.2, et
     elle est purement rédactionnelle — mais elle doit distinguer les trois sens,
     comme le code l'a fait ;
  2. les **noms de fichiers** de la console — `host-view.js`, `host-images.js`,
     `host-journal.js` — et leurs identifiants internes portent encore l'ancien
     mot. Aucun n'est visible de l'utilisateur ni du contrat ; c'est le dernier
     morceau, et le moins urgent ;
  3. la vérification finale de la DoD — « plus aucune occurrence dans le sens
     visé » — ne peut être faite qu'après 1 et 2.

**Tranche 3 livrée le 2026-08-20 : l'unité est close.**

- **Fichiers de la console renommés** : `host-view.js`, `host-images.js` et
  `host-journal.js` deviennent `forge-*`, et leurs identifiants suivent —
  `renderHostView`, `renderJournalHote`, `titre-journal-hote`.
- **211 occurrences renommées au sens de la machine** : 142 dans la
  documentation — DAT, schéma, contrat de déploiement, plan du manuel, design
  system d'application et neuf chapitres du manuel — et 69 dans le code du
  runtime, les harnais E2E et le `README.md`. Le contrat d'API portait la
  description de la route des pools et a été régénéré.
- **Le sens RÉSEAU n'a pas bougé**, comme le §1 bis.1 l'exige. Deux tournures
  ont rejoint la liste des protégées en cours de route : « un hôte Docker »,
  qu'un Spark **est** — ce n'est pas une Forge —, et « hôte inconnu », message
  d'OpenSSH.
- **Trois défauts trouvés en RELISANT le résultat**, pas en le supposant : des
  accords restés au masculin — Forge est féminin —, et surtout la **mention
  historique** du §1 bis, qui explique qu'on disait « l'hôte » : la remplacer
  détruisait l'explication elle-même.
- **Vérification finale de la DoD, par recherche** : plus aucune occurrence du
  terme abandonné dans le sens visé, hors `docs/JOURNAL.md`, `docs/BACKLOG.md`,
  `CHANGELOG.md` et `docs/ORIGIN_CONVERSATION.md`, qui sont des **archives** —
  y réécrire le passé le falsifierait.
- **Preuves** : 653 Python, 413 de console et d'hôte console, 6 de contrat,
  8 gestes, **39 parcours E2E**, 7 contrôles du manuel, build et
  `contract-check` vert. 13 illustrations du manuel refaites et observées.

### [x] SPK-46 · La console traduit les états que le serveur rapporte

**Arbitrage du responsable, 2026-08-20** (registre, INC-01) : le journal reste un
enregistrement technique, et c'est la **console** qui traduit à l'affichage.

- Spécification : `docs/DAT.md` §21.5 bis · `docs/DESIGN_SYSTEM.md` §14.7 ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-01 (les libellés d'état).
- Portée : les messages venus du serveur — journal d'audit, erreurs de l'hôte
  console — sont traduits **à l'affichage**, sur les formes que la console sait
  reconnaître : les transitions d'état (« `starting` → `running` ») et les états
  de tunnel (« broken »). Un seul endroit, partagé par la facette *Journal* d'un
  Spark et l'onglet de supervision.
- **Ce qu'elle ne fait pas** : deviner. Ce que la console ne reconnaît pas est
  affiché **tel quel**, sans être déformé — un message inconnu mal traduit serait
  pire que le même message resté technique. Aucun message n'est réécrit côté
  serveur.
- DoD : un test prouve qu'une transition connue est traduite dans les DEUX
  surfaces ; un test prouve qu'un message inconnu traverse **intact** ; le
  message d'erreur de tunnel du §22.3 est traduit lui aussi, ce que le registre
  signalait comme le même motif ; captures de la facette *Journal* et de l'onglet
  de supervision refaites et observées ; INC-01 retiré du registre dans le même
  changement.
- **Livré et vérifié le 2026-08-20.**
  - La traduction vit dans `tokens.js`, où vivent déjà les libellés, et les deux
    surfaces l'emploient. Le message d'erreur de tunnel est traduit lui aussi.
  - 6 preuves sur la traduction elle-même, 3 sur l'onglet de supervision, 2 sur
    la facette *Journal*. Elles gardent surtout ce qu'elle NE fait pas : un nom
    de serveur cité entre guillemets n'est pas un état et n'est pas déformé, un
    message inconnu traverse mot pour mot, et seul l'état connu d'un message
    mixte est traduit.
  - Détail d'implémentation qui compte : la table est consultée **directement**
    et non par `stateOf`, dont le repli « État inconnu (…) » aurait déformé tout
    mot cité qui n'est pas un état.
  - Captures `73-` et `74-` observées : plus aucun vocabulaire technique sur les
    deux écrans, et les messages que la console ne reconnaît pas sont intacts.
- **INC-01 est retiré.** C'était la dernière entrée du registre, qui a donc été
  **supprimé du dépôt** — `CLAUDE.md` §5 : un registre vide qu'on garde se lit
  comme un registre qu'on ne tient plus. Il réapparaîtra au premier écart
  constaté.

### [x] SPK-43 · Terminal dans un Spark depuis la console

Le transport de tous les outils du §37, et le premier d'entre eux.

- Spécification : `docs/DAT.md` §37.1 à §37.5, complétée le 2026-08-20 par les
  §37.4.1 à §37.4.5 — le transport, la vie de la session, la limite du
  redimensionnement, la surface d'API et ce que le journal reçoit ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-04 · manuel M8.
- **Décision de transport (§37.4.1)** : un flux d'évènements et des envois, pas
  une WebSocket. La console n'a AUCUNE dépendance d'exécution — mesuré — et le
  navigateur porte `EventSource` nativement. `ssh -tt` fournit le
  pseudo-terminal côté Spark, ce qui évite aussi `node-pty`.
- Portée : pseudo-terminal servi par l'hôte console sur la boucle locale, rendu
  dans le navigateur ; transport **SSH vers le Spark** par le tunnel existant,
  avec la clé du responsable — `sparkd` n'est pas dans ce chemin (§37.1) ;
  fermeture de l'onglet qui **termine** le processus distant ; fermeture après
  inactivité, annoncée avant ; propagation du redimensionnement ; mode lecteur
  d'écran activable et retenu ; entrée d'audit à l'ouverture et à la fermeture,
  avec l'acteur, la cible, le chemin et la durée — **et rien du contenu** (§37.5).
- Chemin de dépannage `incus exec`, aux quatre conditions du §37.3 : Spark en
  `error` ou `sshd` muet, confirmation qui **nomme le pouvoir employé**, action
  d'audit distincte `spark.rescue_exec`, bannière visible toute la session. Ce
  n'est jamais le chemin par défaut.
- Cas à traiter explicitement, pas à laisser en erreur technique : un Spark sans
  `sshd` — l'image de base n'en a pas (§17.1). L'écran nomme ce qui manque.
- Le terminal reste **ouvert sous gel** (§37.7), avec l'état protégé affiché en
  permanence.
- DoD : parcours E2E depuis le parcours canonique — ouvrir la fenêtre d'un Spark,
  entrer dans le terminal, exécuter une commande, la voir répondre, quitter et
  vérifier que le processus distant est mort ; un test prouve que le journal porte
  l'ouverture et la fermeture **et rien de ce qui a été tapé** ; un parcours
  montre l'écran d'un Spark sans `sshd` ; un parcours emprunte le dépannage et
  prouve son audit distinct ; captures observées, dont la bannière de dépannage ;
  manuel M8 mis à jour.

**Première tranche livrée le 2026-08-20 — le TRANSPORT et sa traçabilité.**

- **Livré et prouvé** :
  - `apps/webui/host/terminal.js` : une session lance `ssh -tt` vers le Spark
    par rebond sur sa Forge, avec la clé du poste. **18 preuves**, dont les deux
    qui portent l'unité : ce que la session décrit ne contient aucune frappe ni
    aucune sortie, et le module ne retient **aucun historique même en mémoire**.
    Fermer tue le distant ; l'arrêt de l'hôte console ne laisse aucun shell ;
    l'avis d'inactivité arrive **avant** la fermeture et une frappe la repousse ;
    l'identifiant est tiré au hasard et ne dérive pas du nom du Spark.
  - `Tunnel.jumpArgs()` : le rebond se construit sur le tunnel, qui sait déjà
    comment on atteint son serveur.
  - **`POST /v1/audit`**, la porte étroite du §37.4.6, avec **8 preuves** : liste
    blanche d'actions, acteur pris de l'en-tête et non du corps, charge bornée à
    `path`, `reason` et `duration_seconds`. L'entrée rejoint la chaîne
    d'intégrité sans être distinguée.
**Deuxième tranche, 2026-08-20 : les routes sont prouvées, et l'écran existe.**

- **L'obstacle de la tranche 1 était un DÉFAUT DU PRODUIT**, pas du harnais :
  Node n'émet pas les en-têtes d'une réponse tant que rien n'y est écrit.
  L'ouverture du flux ne se terminait donc **jamais** côté client — un
  `EventSource` de navigateur serait resté pendu, sans qu'aucune erreur ne le
  dise. Les en-têtes sont poussés, un commentaire d'amorce prouve que le flux est
  ouvert, et l'en-tête qui désactive la mise en tampon d'un intermédiaire
  l'accompagne.
- **Les cinq routes sont prouvées** : 10 preuves dans leur propre fichier, dont
  qu'aucun octet de la session n'atteint le journal, que la fermeture du flux tue
  le distant, et qu'un Spark sans adresse est nommé plutôt que rendu par une
  erreur technique.
- **L'écran existe** : une facette *Terminal* de la fenêtre d'un Spark, avec
  16 preuves. L'état protégé et le chemin employé restent affichés pendant toute
  la session ; l'écran prévient que quitter l'onglet termine la session ; il ne
  porte aucun bouton d'action Docker ; les motifs de fermeture sont dits en
  français ; le mode lecteur d'écran fait du terminal une région annoncée.
  Captures `75-` à `77-` observées, format étroit compris.
- **Défaut corrigé en capturant** : la facette manquait au motif du routeur.
  L'adresse n'était pas rechargeable — ce que SPK-DS-04 exige d'une destination —
  et l'onglet menait silencieusement à « Infos ».

**Troisième tranche, 2026-08-20 : l'écran est câblé et le parcours de la DoD passe.**

- **Le câblage est livré** : le bouton ouvre, `EventSource` porte la sortie, les
  frappes partent **groupées** (§37.4.1 — sans quoi coller un script ferait une
  requête par ligne), la taille se propage, et quitter l'onglet termine la
  session — par le changement d'adresse **et** par une balise quand la page se
  démonte. `sendBeacon` ne sait que POSTer et c'est le seul envoi qui parte encore
  à la fermeture d'un onglet, d'où `POST /api/terminal/fermeture` ; sans elle,
  fermer le navigateur laissait un shell root vivant jusqu'au délai d'inactivité.
- **Les octets vont DIRECTEMENT au DOM** : l'état de l'écran n'en garde aucune
  trace, parce qu'un tampon dans l'état serait sérialisé.
- **Le parcours de la DoD passe** : entrer dans le terminal, écrire au clavier,
  voir répondre, quitter, et constater que le journal porte l'ouverture et la
  fermeture avec sa durée — et **rien** de ce qui a été tapé. Deux autres
  parcours : changer d'onglet termine la session, et un Spark sans cellule nomme
  ce qui manque.
- **Doublon du transport** (§37.4.2 bis) : `SPARK_TERMINAL_COMMAND` remplace la
  commande lancée, pas le mécanisme — tout le reste du chemin est celui de la
  production. Absente en production.
- **Défaut corrigé, trouvé par un parcours** : je jugeais qu'un Spark n'avait rien
  où se connecter à son **adresse**, alors qu'elle est attribuée dès l'écriture au
  registre. Un Spark `pending` porte déjà la sienne, et s'y fier laissait ouvrir
  un terminal vers rien. Le signal est la **cellule**, comme au §39.4.
- **Preuves** : 665 Python, 461 de console et d'hôte console, 6 de contrat,
  8 gestes, **42 parcours E2E**, 7 contrôles du manuel, build et
  `contract-check`. Captures `78-` à `81-` observées, format étroit compris.
  Manuel M8 mis à jour.

**Quatrième tranche, 2026-08-20 : le chemin de dépannage, ses quatre conditions
tenues.**

- Le dépannage ne se connecte PAS au Spark — c'est lui qui ne répond pas. Il vise
  la **Forge** et lui fait exécuter `incus exec <cellule> -- /bin/bash`. Sur une
  Forge locale, aucun `ssh` n'est lancé : `incus` s'exécute sur place.
- **La règle d'accès est appliquée par l'hôte console**, qui est le backend de ce
  chemin puisque `sparkd` n'y est pas (§37.1). Masquer un bouton n'aurait été
  qu'une aide d'interface (`CLAUDE.md` §10) : sept preuves passent par la route,
  aucune par le composant.
- **Point qui décide, et qui n'était pas dans la spécification** : « le `sshd` ne
  répond pas » et « le `sshd` répond et refuse la clé » ne sont pas le même
  incident. Le second se règle en réaccordant la clé, et l'écran le renvoie à
  l'onglet *Clés*. Un échec **non reconnu** n'ouvre rien non plus — ouvrir sur un
  doute reviendrait à ouvrir toujours, puisque toute panne finit par produire un
  message inconnu. Et un `ssh` introuvable ne fait pas conclure que le `sshd`
  distant est muet, sinon le dépannage s'ouvrirait parce que la console est mal
  installée.
- Le sondage emprunte **exactement** le chemin du terminal normal et n'exécute que
  `true` : sonder autrement mesurerait un autre chemin que celui qu'on s'apprête à
  déclarer indisponible. Il n'a pas lieu quand l'état suffit — un Spark en erreur
  ouvre le chemin sans cinq secondes d'attente de plus.
- Confirmation **dans le flux** (§6.22) qui nomme le pouvoir employé, action
  d'audit **distincte** `spark.rescue_exec` avec son motif, et bannière portant le
  chemin RÉEL de la session, qui tient après la fin du shell distant.
- **Deux défauts que seules les captures ont montrés** : `bouton--danger`
  n'existe pas dans la feuille de style — le point d'engagement se rendait en
  secondaire là où le §6.23 exige la variante destructive —, et le libellé du
  chemin, tenu dans une pastille `white-space: nowrap`, se coupait au tiers sous
  390 px. Vingt-six preuves de composant étaient vertes avec le premier en place.
  D'où le contrôle du §12.3, jusque-là absent : `apps/webui/src/styles/classes.test.js`.
- **Correction du 2026-08-20, à propos de ce contrôle même** : posé dans
  `src/styles/`, il n'était balayé par aucun motif du script de test de la
  console — `host/*.test.js src/components/*.test.js`. Il était donc vert quand
  on le lançait à la main, et **jamais joué par la campagne**. Un garde-fou qui ne
  tourne pas ne garde rien. Réparé par `449b4fd`, qui ajoute les motifs
  manquants ; la console rend désormais 549 preuves au lieu de 543.
- **Preuves** : 667 Python, 35 d'hôte console et 19 de routes, 27 de composant,
  3 de classes CSS, **45 parcours E2E** dont deux neufs. Captures `78-` à `82-`
  observées, format étroit compris. Manuel M8 mis à jour, illustration
  `m8-depannage.png`.

**Cinquième tranche, 2026-08-20 : l'écran dit ce qui manque, et une course est
corrigée.**

- `GET /api/terminal/diagnostic` **mesure** au lieu de deviner, et mesure du
  DEHORS de la session : la console ne retient aucun octet de ce qui a transité
  (§37.5), donc elle ne peut pas inspecter la sortie pour en déduire la cause.
  Lecture pure, rien d'ouvert, rien de journalisé (§36.7).
- L'écran nomme les trois issues et les distingue : `sshd` muet — qui ouvre le
  dépannage, offert juste à côté —, clé refusée — qui renvoie à l'onglet *Clés*,
  parce que le dépannage ne réglerait pas ce problème-là —, et serveur qui
  répond. Les trois états de la mesure ne se confondent pas non plus (§6.13,
  §14.6) : en cours, rendue, **impossible**.
- **Défaut trouvé par le parcours, et il comptait plus que le reste** : un distant
  qui meurt AVANT que le flux soit branché diffusait sa fin à zéro abonné, et
  `fermer()` vidait ensuite la liste. L'écran restait sur « session ouverte »
  pour une session morte, indéfiniment. C'est la course exacte d'un `sshd` muet,
  où `ssh` sort en quelques millisecondes. La fin est désormais rejouée à
  l'abonnement quand elle a déjà eu lieu.
- **Le doublon du transport résout sa commande par Spark ET par chemin** (§37.4.2
  bis). Un doublon qui ne sait représenter qu'un distant vivant ne peut pas
  éprouver ce qui arrive quand il meurt ; et sur un Spark au `sshd` muet, le
  chemin normal meurt tandis que le dépannage fonctionne — c'est toute la raison
  d'être du §37.3. Même idée que le `fail_next` du pilote factice. Une table
  illisible est **refusée**, pas ignorée : la taire reviendrait à lancer un vrai
  `ssh` depuis un harnais, contre une adresse qui n'existe pas.
- **Preuves** : 667 Python, 43 d'hôte console, 25 de routes, 34 de composant,
  **46 parcours E2E** dont un neuf. Captures `83-` et `84-` observées, plus
  `docs/manuel/images/m8-sshd-muet.png`. Manuel M8 mis à jour.

**VERIFIE sur la Forge de validation le 2026-08-21**, sur instruction explicite
du responsable. La connexion atteint REELLEMENT un Spark, et par les DEUX chemins
du §37.2 :

- **le rebond `incus exec`** : `incus exec helo -- /bin/bash -c "hostname; id"`
  rend `helo`, `root`, et `Debian GNU/Linux 13` — l'OS du SPARK, pas l'Ubuntu de
  la Forge. On est bien dans la cellule ;
- **le rebond SSH** : `ssh -J <forge> root@10.77.0.17` aboutit, avec la cle du
  responsable deja posee dans le Spark **par le registre** — l'amorcage rend
  « cles -> present | conformes au registre ».

Le `sshd` que l'image de base n'embarque pas est bien installe et actif : c'est
SPK-54 qui l'a pose, et le relevé d'amorcage le confirme sur la vraie cellule.

**Clôturé sur la Forge de validation le 2026-08-21.** Une console d'exploitation
lancée avec son tunnel a suivi le parcours visible *Sparks* → `helo` → *Terminal* :
`echo SPK43-REAL-CLOSE-AUDIT; exit` a répondu dans la cellule, la terminaison
distante a déclenché `GET /api/terminal/diagnostic` et l'écran a établi que le
serveur SSH répondait. Le journal de la fiche du Spark montre ensuite l'ouverture
et la fermeture (`distant_termine`) au bon identifiant immuable, sans la commande.
La preuve a trouvé deux défauts réels, corrigés et testés : une fin de shell ne
déclarait pas sa fermeture, et les événements de terminal visaient le nom plutôt
que l'identifiant du Spark, donc restaient invisibles dans cette fiche. Captures
observées : `/tmp/spk43-journal-real-forge-fixed.png`.

### [x] SPK-44 · Onglet Docker : inventaire, mesures et inspection

Ce que le locataire fait tourner, observé sans rien y toucher.

- Spécification : `docs/DAT.md` §37.6 · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-05 ·
  `docs/DESIGN_SYSTEM.md` §6.14, §6.13 · manuel M8.
- Dépend de : SPK-43 — les commandes empruntent le même transport.
- Portée : conteneurs et leur état, mesures d'usage, inspection d'un conteneur,
  journaux, réseaux et volumes ; collecte à l'ouverture de l'onglet, rafraîchie
  tant qu'il est ouvert, **arrêtée** quand il est quitté ; mesures du Spark et
  mesures des conteneurs jamais fondues dans la même jauge, chacune affichée avec
  son référentiel.
- Lecture **seule**. Aucun geste **sur un conteneur** dans cette unité — les
  boutons qui DEMANDENT une lecture en font partie, puisque l'inspection et les
  journaux ne se collectent jamais d'office (§37.6 ter).
- États à traiter, chacun nommé et non rendu par un tableau vide : Docker absent
  du Spark, Docker présent sans conteneur, Spark arrêté, `sshd` muet.
- DoD : parcours E2E depuis le parcours canonique sur une pile Compose réelle du
  seed — lire l'inventaire, ouvrir l'inspection, lire les journaux ; un test
  prouve que la collecte **cesse** à la fermeture de l'onglet ; captures observées,
  dont les quatre états d'absence et un conteneur aux journaux très longs ; manuel
  M8 mis à jour.

**Première tranche livrée le 2026-08-20 : l'inventaire et ses absences.**

- Contrat écrit et poussé **avant le code** : DAT §37.6 bis — le chemin, les
  commandes exactes, la forme des refus, la cadence. Écrit après mesure sur un
  vrai Docker.
- **Le chemin est SSH depuis la console**, celui du §37.2 et du terminal. Pas
  `incus exec` : le §37.3 réserve le plan de contrôle au dépannage, et lire
  l'inventaire d'un locataire n'en est pas un. Conséquence assumée — un Spark au
  `sshd` muet n'a pas d'onglet Docker, et l'écran le dit dans les termes du §37.2.
- **Le point de l'unité, mesuré** : c'est le **code de sortie** qui distingue les
  absences, pas la sortie, vide dans deux cas sur trois. `127` quand `docker` est
  introuvable, `1` quand la commande existe et que le démon ne répond pas, `0`
  avec zéro ligne quand tout va bien. Les deux premiers se confondent à l'œil et
  n'appellent pas le même geste : l'un s'amorce, l'autre se redémarre. Les fondre
  enverrait réinstaller ce qui est déjà là — donc redémarrer le démon du locataire
  et interrompre sa production pour rien.
- Zéro conteneur est un **état normal**, pas un tableau vide.
- **SPK-DS-05 tenu** : l'écran écrit que ces mesures viennent de Docker *à
  l'intérieur* de la cellule ; une preuve le garde, sans quoi la règle se perdrait
  au premier remaniement. Une mesure absente se dit « non mesuré » et ne devient
  jamais zéro (§14.6).
- **Aucun bouton** : l'unité est en lecture, les gestes sont SPK-45, et une preuve
  garde qu'aucun n'apparaît.
- **La collecte cesse** au départ de l'onglet — changement de facette, de page, ou
  fermeture du navigateur. Prouvé en **comptant** les requêtes sur deux cadences
  complètes, avec zéro attendu : c'est la façon de prouver une absence d'effet.
- **Preuves** : 17 du module, 13 de composant, 2 parcours E2E, 654 de console au
  total. Captures `93-` à `97-` observées, dont les deux absences **côte à côte**
  et le format étroit, plus `docs/manuel/images/m8-docker.png` produite depuis la
  pile réelle. Manuel M8 complété.

**Deuxième tranche livrée le 2026-08-20 : l'inspection, les journaux, les réseaux
et les volumes.**

- Contrat écrit et poussé **avant le code** : DAT §37.6 ter, après mesure sur un
  vrai conteneur `alpine` créé puis supprimé pour l'occasion.
- **Demandés, jamais collectés d'office.** Relever les journaux de dix conteneurs
  toutes les cinq secondes coûterait dix fois le §37.6 au quota du locataire, pour
  un texte que personne ne lit dix fois à la fois. Ouvrir un conteneur **suspend**
  le relevé de la liste, qui a cédé la place.
- **Journaux bornés à deux cents lignes**, et `truncated` est **rendu** par
  l'hôte, jamais déduit de la longueur : déduire marcherait aujourd'hui et
  mentirait le jour où un conteneur a exactement deux cents lignes.
- **Mesuré, et gardé par des preuves** : le nom que Docker rend est préfixé d'une
  barre oblique ; le code de sortie n'existe que pour un conteneur **arrêté**, en
  rendre `0` pour un conteneur en marche ferait lire qu'il s'est terminé sans
  erreur (§14.6) ; les horodatages sont ceux du locataire et sont rendus **tels
  quels**, les retraduire décalerait l'écran de ce qu'il lit chez lui ; une ligne
  sans horodatage n'en reçoit pas un inventé.
- Une **liste non lue est nulle, pas vide** : « aucun réseau attaché » et « non
  lus » sont deux faits, et l'un des deux ferait chercher une panne inexistante.
  L'identité survit à l'échec des listes — savoir qu'un conteneur est mort en 137
  vaut mieux que rien.
- Un conteneur **disparu** entre l'inventaire et l'inspection rend `1`. C'est une
  course normale, pas une panne : le locataire a le droit de le supprimer pendant
  qu'on le regarde. L'écran le dit en **avertissement**, pas en refus.
- **Défaut trouvé par le parcours, jamais par une preuve unitaire** : le relevé se
  résolvait sur `exit`, qui précède le drainage de `stdout`. Sur deux cents lignes,
  l'écran en montrait cent soixante-quatorze et les montages revenaient vides —
  une **troncature silencieuse**, le pire défaut pour un écran dont le seul rôle
  est de rapporter. Corrigé en attendant `close`, et gardé par une preuve qui
  rejoue cet ordre exact.
- **Quatre défauts d'écran vus seulement à la capture** : le titre venait du nom
  cliqué et non de ce que la Forge a rendu (§14.9) ; le retour à la liste était en
  pied, sous deux cents lignes ; un conteneur disparu s'affichait en **rouge** sous
  un texte disant « pas une panne » (§25.1) ; et quand seuls les journaux le
  trouvaient disparu, l'écran restait **muet** en affichant une fiche complète d'un
  conteneur qui n'existait plus (§14.5).
- **Une règle révisée, pas contournée** : la preuve « aucun bouton » interdisait,
  sans le vouloir, le seul moyen de demander une lecture. Ce qu'elle gardait était
  « aucun geste **sur** le conteneur ». Elle dit désormais cela, l'explication est
  écrite dans le fichier, et elle éprouve l'absence de tout libellé de démarrage,
  d'arrêt, de redémarrage ou de suppression — qui restent SPK-45.
- **Le §8.1 mesuré séparément** : le journal et la fiche ne débordent pas la page
  sur 390 px. La barre d'onglets, elle, déborde de 247 px — c'est INC-07,
  antérieur à cette unité, reconstaté avec sa mesure et laissé inchangé.
- **Preuves** : 32 du module, 32 de composant, 8 parcours E2E. Captures `98-` à
  `101-` observées, dont un conteneur en marche aux journaux à la borne, un
  conteneur arrêté en 137, un conteneur disparu et le format étroit ; plus
  `docs/manuel/images/m8-docker-conteneur.png` produite depuis la pile réelle.
  Manuel M8 complété.

**EPROUVE sur une pile Compose REELLE le 2026-08-21**, par le chemin exact du
produit — `ssh -J <forge> root@<ip-du-Spark>` — et non par un doublon :

| Commande | Ce qu'elle a rendu |
|---|---|
| `docker ps` | `helo-web-1 \| nginx:alpine \| Up 20 minutes` |
| `docker inspect` | `/helo-web-1 running nginx:alpine` |
| `docker logs --tail 2` | deux vraies lignes de nginx, horodatees |

Le doublon du §37.4.2 bis ne remplace donc plus la commande : elle a ete lue a
travers le tunnel, sur une cellule qui fait tourner une pile.

### [x] SPK-45 · Gestes sur un conteneur, et terminal dans un conteneur

- Spécification : `docs/DAT.md` §37.7, §37.4 · `docs/DESIGN_SYSTEM.md` §6.23 ·
  manuel M8.
- Dépend de : SPK-43 et SPK-44.
- Portée : démarrer, arrêter, redémarrer, tuer un conteneur ; terminal **dans** un
  conteneur en marche, avec le même contrat qu'au §37.4 et le même audit qu'au
  §37.5 ; chaque geste confirmé en **nommant le conteneur et l'effet**.
- Hors portée, et pas seulement « plus tard » : Compose — `up`, `down`, `pull`,
  édition du fichier —, la construction d'images et les registres. Le §1 les exclut
  du périmètre du produit.
- **Le gel bloque ces gestes, pas la lecture ni le terminal** (§37.7). Le refus est
  rendu par la console à partir de l'état publié par le runtime : c'est un écart
  assumé à « une interdiction s'applique côté serveur », parce que ces gestes ne
  passent délibérément pas par `sparkd`. L'écart est écrit au §37.7 et doit être
  rappelé dans le manuel : la protection est un garde-fou, pas un contrôle d'accès.
- DoD : parcours E2E depuis le parcours canonique — arrêter puis redémarrer un
  conteneur du seed, avec sa confirmation nommée ; ouvrir un terminal dans un
  conteneur et y exécuter une commande ; un parcours prouve qu'un Spark **gelé**
  refuse le geste, laisse la lecture et laisse le terminal ; captures observées ;
  manuel M8 mis à jour.

**Découpage décidé le 2026-08-20**, parce que l'unité porte deux mécanismes qui
n'ont rien en commun — un appel court qui aboutit ou non, et une session
interactive qui vit — et qu'un seul des deux tient dans une session :

1. **Le cycle de vie d'un conteneur** — les quatre gestes, leur confirmation, le
   refus sous gel, le journal. Spécifié au §37.7.1 à §37.7.4.
2. **Le terminal dans un conteneur** — `docker exec -it`, avec le contrat du
   §37.4 et l'audit du §37.5. Spécifié au §37.4.7 le 2026-08-20.

**Contrat écrit et poussé avant le code** : DAT §37.7.1 (les quatre commandes et
leurs codes, mesurés sur Docker 29.6.1), §37.7.2 (demandé, confirmé, constaté),
§37.7.3 (où le refus du gel est rendu), §37.7.4 (la route et les quatre actions
d'audit).

**Première tranche livrée le 2026-08-20 : le cycle de vie d'un conteneur.**

- **Le point de l'unité, mesuré** : le code `1` a DEUX causes, et seule la sortie
  d'erreur les sépare — `No such container` et `is not running`. Inverse exact du
  §37.6 bis. Les confondre annoncerait une disparition à propos d'un conteneur
  simplement arrêté. Un échec non reconnu n'est PAS qualifié.
- `start` et `stop` sont **idempotents** ; `kill` ne l'est pas. Et « le geste a
  abouti » ne promet pas un arrêt propre : un conteneur qui ignore `SIGTERM`
  finit en `137` pendant que `docker stop` rend `0`.
- **Le gel refuse AVANT toute connexion**, pour les quatre gestes, et une preuve
  vérifie qu'aucun `ssh` ne part. Le refus nomme la **levée**. Les boutons
  restent présents, désactivés et expliqués (§1.4). La lecture n'est pas touchée,
  et le terminal non plus — l'objection du §6.23 est levée au §37.7.3.
- **Quatre actions d'audit**, dénombrables séparément. La porte figeait
  `result: "ok"` : elle admet désormais `denied`, borné. **Seul un geste abouti
  est un succès** — inscrire `ok` sur un conteneur disparu ferait dire au journal
  qu'un conteneur a été arrêté alors qu'il ne s'est rien passé.
- **Après le geste, l'écran relit** l'inspection et affiche ce que la Forge rend,
  jamais l'état supposé (§14.9).
- **Deux règles de design system introduites** : SPK-DS-08 (un troisième bloc
  d'issue, vert — sans lui un succès s'écrivait dans la couleur du danger, et son
  existence rend visible qu'un conteneur déjà arrêté n'est PAS un succès) et
  SPK-DS-09 (une confirmation sensible n'a pas la couleur d'une destructive).
- **Preuves** : 19 du module, 9 de route, 17 de la porte d'audit, 48 de
  composant, 5 parcours E2E dont la DoD du gel. Captures `102-` à `104-`
  observées, plus `docs/manuel/images/m8-docker-geste.png`. Manuel M8 complété
  d'un chapitre *Agir sur un conteneur*.

**Deuxième tranche livrée le 2026-08-20 : le terminal DANS un conteneur.**

- **Le point de l'unité, mesuré** : un binaire manquant fait rendre `127` à
  `docker exec`, **avec son message sur la SORTIE STANDARD**. Ne lire que
  `stderr` ferait prendre l'échec pour un shell ouvert et muet.
- **On sonde avant d'ouvrir** (§37.4.7), comme le §37.3.1 sonde `sshd`. `bash`
  préféré, `sh` accepté, aucun des deux = un état NOMMÉ — une image *distroless*
  n'en embarque délibérément pas, et c'est un choix de sécurité du locataire.
- **Une seule session, un seul mécanisme** : la route existante avec un champ
  `container`. Un refus arrive en `409`, aucune session n'est ouverte et rien
  n'est journalisé.
- **Deux actions d'audit distinctes** de celles du Spark, et la fermeture porte
  la durée. Les deux routes de fermeture, qui figeaient `path: 'ssh'` en copie,
  partagent désormais une fonction qui lit le chemin réel — le dépannage cesse
  par là même d'être journalisé comme un `ssh` normal.
- **Le gel LAISSE entrer**, c'est la seconde moitié de la DoD, prouvée au
  parcours. C'est aussi la réponse à l'objection du §37.7.3.
- **Preuves** : 16 du sondage, 48 du terminal, 8 de la route, 19 de la porte
  d'audit, 83 de composant, 5 parcours E2E. Captures `105-` et `106-` observées,
  plus `docs/manuel/images/m8-terminal-conteneur.png`, toutes produites par le
  vrai parcours. Manuel M8 complété d'un chapitre *Entrer dans un conteneur*.

**EPROUVE sur une pile Compose REELLE le 2026-08-21**, par le chemin exact du
produit :

- **le sondage du shell**, avec la commande EXACTE du §37.4.7 —
  `docker exec helo-web-1 sh -c "command -v bash || command -v sh"` — rend
  `/bin/sh`. C'est le cas « pas de bash, mais un sh » que l'ecran doit savoir
  distinguer, et il est venu d'un vrai conteneur ;
- **un geste sur conteneur** : `docker restart helo-web-1` aboutit, et
  l'inspection RELUE derriere rend `running`. Le geste choisi est REVERSIBLE —
  un `stop` aurait laisse la pile du locataire a l'arret (§29.2).

### [x] SPK-47 · Le DNS entre dans le produit : zones lues, enregistrement d'ingress posé

Le produit disait « le DNS est extérieur au produit », et SPK-12 restait
`[~]` faute d'un domaine qui résolve. Cette unité retire cette cause.

- Spécification : `docs/DAT.md` §38 (§38.1 où vit le secret, §38.2 le périmètre,
  §38.3 ce qui est écrit, §38.4 poser n'est pas résoudre, §38.5 la garde) ·
  `docs/DAT.md` §22.4 (l'inventaire ne porte aucun secret) · `docs/DESIGN_SYSTEM.md`
  §6.27 (la modale bornée à une section) · manuel M7.
- **Révise** une affirmation du produit, à trois endroits, dans le même
  changement : `apps/webui/src/components/spark-admin.js`, `docs/manuel/M7-domaine.md`
  et `docs/DAT.md` disaient que le DNS était extérieur au produit. Ce n'est plus
  vrai ; la preuve qui l'affirmait est révisée en expliquant pourquoi, jamais
  supprimée.
- Portée : lire les zones du compte ; lire les enregistrements d'une zone ;
  créer ou mettre à jour **un** enregistrement `A`/`AAAA` pour le domaine d'une
  route d'ingress, avec l'adresse publique de la Forge et un TTL court.
- Hors portée, et pas « plus tard » : achat et renouvellement de domaine,
  transfert de zone, changement de serveurs de noms, suppression d'un
  enregistrement que le produit n'a pas posé.
- Le jeton vit dans un `.env` de l'**hôte console**, hors dépôt et hors registre.
  `sparkd` ne le voit jamais. Jeton absent n'est pas une panne : la fonction se
  désactive et l'écran le dit.
- Gardes éprouvées une à une : apex refusé, type autre que `A`/`AAAA` refusé,
  domaine hors de la zone refusé.
- États à traiter, chacun nommé : aucun jeton configuré, jeton refusé par le
  fournisseur, fournisseur injoignable, compte sans zone, zone sans
  enregistrement, enregistrement déjà posé à la bonne valeur.
- DoD : tests unitaires sur les gardes et sur le calcul du nom relatif ; un test
  prouve qu'aucun secret n'entre dans l'inventaire ni dans le registre ; parcours
  E2E **depuis le parcours canonique** — se connecter, atteindre l'onglet d'un
  Spark, ouvrir la modale, choisir une zone, poser l'enregistrement ; captures
  observées, dont les états d'absence ; manuel M7 révisé ; §38 tenu à jour.
- **Livré et vérifié le 2026-08-20.**
  - 22 tests du module — les trois refus, le suffixe trompeur, la casse, le
    point final, les bornes du TTL, l'absence de méthode de suppression sur la
    surface publique du client.
  - Un test prouve que le jeton **n'atteint ni l'inventaire ni `sparkd`**, et un
    autre qu'il ne sort pas d'un fournisseur sérialisé. Défaut trouvé par ce
    test et corrigé : le jeton était un champ public.
  - 10 tests d'écran, 9 tests de routes, **2 parcours E2E** : poser
    l'enregistrement, et se voir refuser l'apex. Le parcours constate chez le
    fournisseur que le `MX`, le `TXT` de vérification et le `A` voisin n'ont pas
    bougé, et que la demande interdit la création d'une zone.
  - **Écriture RÉELLE mesurée** sur `test.spark.lelabs.tech` depuis le parcours
    canonique, contre le compte du responsable : l'enregistrement `A` existe
    chez le fournisseur avec `ttl=300`, et la garde d'espace de noms a refusé
    `gram.lelabs.tech` sans qu'aucune requête ne parte. Captures `48-` à `52-`
    observées, dont le format étroit.
  - Défaut corrigé au passage : l'aperçu de l'enregistrement ne suivait pas la
    saisie et montrait une valeur qui n'aurait pas été écrite.
- **Révisé le 2026-08-20, sur arbitrage du responsable.** Deux défauts nommés par
  lui, corrigés dans la même unité :
  - la borne d'espace de noms bridait **sa** console, alors que le §38.5 disait
    depuis le début qu'elle valait pour le harnais. Elle vit désormais dans un
    fichier d'environnement distinct, réservé aux vérifications autonomes de
    l'agent, que la console ne lit jamais (§38.5.3) ;
  - le refus d'écrire à l'**apex** interdisait un site sur le domaine nu —
    `johndalia.com` —, cas ordinaire et explicitement attendu. Le refus est levé
    (§38.5.1) : l'écriture visant un nom ET un type exacts, les `NS`, le `MX` et
    les `TXT` de la zone sont protégés par le §38.2, pas par une liste de noms.
  - en remplacement, l'écran **montre ce qui est déjà là** avant de l'écraser
    (§38.5.2) : « posera », « remplacera *valeur actuelle* », ou « aucun
    changement ». Cela vaut pour tous les noms, l'apex compris.
- **Reste hors de cette unité** : l'émission TLS elle-même (SPK-12), qui exige un
  serveur joignable depuis l'extérieur.

### [x] SPK-48 · Le joker sur une route, et la préséance du plus spécifique

Une API qui donne un sous-domaine par client ne peut pas déclarer une route et un
enregistrement DNS par locataire, à la main, indéfiniment.

- Spécification : `docs/DAT.md` §18.3 bis (le joker et sa préséance), §18.4
  (l'unicité appartient à la base), §38.3 · `docs/SCHEMA.md` · manuel M7.
- Portée : `*.monapi.fr` devient une route valide ; un enregistrement DNS joker
  se pose depuis le même bouton qu'au §38 ; l'écran NOMME le Spark dont une
  route exacte prend le pas quand elle est avalée par le joker d'un autre.
- **Et la vue inverse** (arbitrage du 2026-08-20) : consulter les routes d'un
  Spark montre, sur chaque route joker, **les noms qui lui sont soustraits** et
  le Spark qui les sert. Dire la surcharge à sa création ne suffit pas — ce
  message passe une fois, et l'exploitant du Spark porteur ne l'a peut-être
  jamais lu. Routes actives seulement, et les noms exacts du même Spark ne
  comptent pas comme une surcharge.
- Bornes, portées par la base : un seul niveau, en tête seulement. `*.*.x.tld`,
  `api.*.x.tld` et `*` seul sont refusés, et le refus dit laquelle des trois
  bornes s'applique.
- Ce qui NE change pas : deux routes de même texte se refusent toujours. Un
  joker et un nom exact ne sont pas le même nom.
- Hors portée : le certificat joker, qui exige une validation `DNS-01`. Le §18.3
  continue de valoir — l'écran n'affirme jamais qu'un certificat est émis.
- DoD : tests des trois bornes et de la préséance ; un test prouve qu'un nom
  exact l'emporte sur un joker au niveau de la configuration produite, pas
  seulement à l'écran ; parcours E2E depuis le parcours canonique — déclarer
  `*.exemple.test` sur un Spark, puis `admin.exemple.test` sur un autre, et voir
  l'écran NOMMER le premier ; captures observées ; manuel M7 mis à jour.
- **Livré et vérifié le 2026-08-20.**
  - **Défaut de préséance corrigé** : `build_config` émettait les routes dans
    l'ordre alphabétique, où `*` précède les lettres. Caddy retenant la première
    correspondance, le joker l'emportait sur le nom exact — l'inverse exact de la
    règle. Les routes sont triées par spécificité, et un test lit l'ordre dans la
    **configuration produite**, pas à l'écran.
  - 20 tests d'unité : les trois bornes nommées une à une, la couverture d'un
    seul niveau, la préséance, l'ordre entre deux jokers, le relevé du joker
    dépassé, et les quatre cas où rien ne doit être signalé.
  - **3 parcours E2E** depuis le parcours canonique : lire depuis le joker ce qui
    lui est soustrait, déclarer un nom avalé par le joker d'un autre Spark et
    voir ce Spark nommé, se voir refuser un joker mal placé avec sa borne.
  - **Seed** : `*.boutique.example.com` sur `boutique` et
    `vip.boutique.example.com` sur `crm-production`, posés avant le bloc
    `caddy.fail` pour ne pas détruire la fixture du §18.5.
  - Captures `56-` à `59-` observées, format étroit compris. Défaut visuel
    corrigé : la liste des surcharges se posait à côté de la route au lieu d'être
    imbriquée dessous.
- **Reste hors de cette unité** : le certificat joker, qui exige une validation
  `DNS-01` — écrit comme limite connue dans le manuel M7.

### [x] SPK-49 · Publier un port de la Forge vers un Spark

Ce qui ne parle pas HTTP n'a aucun autre chemin : un SMTP, un Postgres, un Redis
ou un SSH joignable de l'extérieur ne se route pas par nom.

- Spécification : `docs/DAT.md` §39 (§39.1 pourquoi deux mécanismes, §39.2 un
  port est une ressource de la Forge, §39.3 ce qu'il fait perdre) · §18 ·
  `docs/SCHEMA.md` · `docs/DESIGN_SYSTEM.md` §6.27 · manuel M7.
- Dépend de : rien. C'est le prérequis de SPK-51.
- Portée : déclarer `port public de la Forge → adresse privée et port du Spark` ;
  l'unicité du port portée par la **base** ; le pare-feu ouvert à la déclaration
  et refermé au retrait ; la liste des ports publiés d'une Forge.
- Refus à éprouver, chacun nommant sa raison : port déjà pris — en NOMMANT le
  Spark qui le détient —, port réservé au système de la Forge (`22`, `80`,
  `443`, et la liste configurable), port hors bornes.
- L'écran propose le **nom d'abord** et annonce ce que le port publié coûte : pas
  de certificat automatique, l'application doit faire son TLS. Il ne l'interdit
  pas, il le dit (§39.3).
- DoD : tests unitaires des refus ; un test d'intégration prouve que l'unicité
  vient de la base et non de l'écran ; un test prouve que le retrait REFERME le
  pare-feu ; parcours E2E depuis le parcours canonique — publier un port,
  constater le conflit nommé sur un second Spark, retirer ; captures observées ;
  manuel M7 mis à jour.
- **Livré le 2026-08-20, et `[~]` pour une seule raison, nommée au §39.7.**
  - Spécification complétée avant tout code : §39.4 (un device `proxy` d'Incus
    et non du netfilter — c'est la frontière du §2), §39.5 (le modèle et où vit
    l'unicité), §39.6 (l'API), §39.7 (ce qui ne se prouve pas sans hôte réel).
    Migration `008`, `docs/SCHEMA.md` §6 bis, opération OP-08.
  - 17 tests d'unité et d'API, **4 parcours E2E** depuis le parcours canonique,
    captures `60-` à `64-` observées, format étroit compris, console vierge.
  - Deux défauts trouvés par les preuves. Je jugeais qu'un Spark avait une
    instance à sa seule **adresse**, alors qu'elle est attribuée dès l'écriture
    au registre : la publication échouait en `502` sur un Spark encore
    `pending`. Le signal est `incus_name`, ce qu'emploie déjà `_apply_keys` — et
    l'application d'un Spark ouvre désormais les ports déclarés avant sa
    création. Second : les ports réservés étaient rendus dans un dictionnaire
    indexé par le port, dont les clés JSON sont des chaînes.
- **Close le 2026-08-20 : la connexion entrante est prouvée sur la Forge réelle.**
  Port `18080` publié vers `helo:8080`, puis frappé **depuis Internet** :
  - `http://51.158.54.202:18080/` → `200`, et le contenu servi est celui du Spark ;
  - le device posé est bien un `proxy` d'Incus, et non du netfilter (§39.4) :
    `pub-18080 · listen tcp:0.0.0.0:18080 · connect tcp:10.77.0.17:8080` ;
  - **refus éprouvés, chacun nommant sa raison** : port déjà publié → `409` en
    nommant le Spark qui le détient ; `22` → « tenu par le sshd de la Forge, seule
    porte du système » ; `443` → « tenu par le proxy, qui sert les routes publiques
    en TLS » ; `70000` → hors bornes ;
  - **retrait** : `DELETE` → `200`, le port est **refermé depuis l'extérieur** et
    le device a disparu de l'instance.
  Il ne restait que cette mesure ; tout le reste était déjà éprouvé.

### [x] SPK-50 · Recettes DNS : un jeu d'enregistrements posé ensemble

Une recette à moitié posée est pire qu'une recette absente : un `MX` sans SPF
fait recevoir du courrier qu'on ne peut pas renvoyer.

- Spécification : `docs/DAT.md` §38.6 (les recettes), §38.7 (ce que le DNS ne
  peut pas faire), §38.2, §38.5 · manuel M7.
- Dépend de : SPK-47.
- Portée : la garde du §38.5 s'élargit à `MX`, `TXT`, `SRV` et `CNAME`, chacun
  avec la forme que sa donnée doit avoir (§38.6.2) ; une recette est présentée
  **entière** avant écriture et rend compte enregistrement par enregistrement
  après ; chaque enregistrement continue de viser un nom ET un type exacts.
- **Une recette est une FONCTION, pas une donnée stockée** (§38.6.1) : une
  recette enregistrée divergerait du code dès la première correction, et deux
  vérités coexisteraient sans qu'on sache laquelle est appliquée.
- **Deux recettes livrées** (§38.6.4) : `site-web`, qui ne dépend de rien et
  prouve le mécanisme ; et `relais-transactionnel`, mesurée sur une zone réelle,
  qui exerce `MX` et `TXT` et surtout le cas de la **valeur que l'exploitant doit
  fournir** — la clé DKIM ne s'invente pas.
- **On n'annule pas ce qui est passé** (§38.6.3) : défaire supposerait de
  connaître la valeur d'avant, que le produit n'a pas retenue, et le §38.2 lui
  interdit de supprimer ce qu'il n'a pas posé.
- **L'interdiction de toucher ce que le produit n'a pas posé se durcit** : ce
  sont précisément les enregistrements dont la disparition arrête une messagerie
  sans bruit.
- Une recette affiche les **actions humaines restantes** qu'elle ne peut pas
  faire (§38.7) : le `PTR`, qui n'est pas dans la zone ; le port 25 sortant,
  bloqué par défaut chez l'hébergeur ; la réputation d'une adresse neuve.
- DoD : tests de la garde élargie ; un test prouve qu'une recette dont un
  enregistrement échoue rend compte des deux — ce qui est passé et ce qui ne
  l'est pas — sans prétendre à un succès ; parcours E2E depuis le parcours
  canonique contre le doublon local ; captures observées ; manuel M7 mis à jour.
- **Livré et vérifié le 2026-08-20.**
  - Spécification complétée avant tout code : §38.6.1 à §38.6.5.
  - 16 tests du module, 6 tests de routes, 8 tests d'écran, **2 parcours E2E**
    contre le doublon local.
  - **Écriture RÉELLE mesurée** sur `test.recette.lelabs.tech` et son `www`,
    depuis le parcours canonique, contre le compte du responsable. Après
    écriture, la zone porte 18 enregistrements : le `MX` de `noreply`, le DKIM et
    le `A` de `gram` intacts. Captures `65-` à `68-` observées, format étroit
    compris, console du navigateur vierge.
  - Deux défauts trouvés au parcours, et non par relecture : les écoutes des
    paramètres n'avaient jamais été posées ; et le bloc d'aperçu se vidait
    pendant la relecture, faisant rétrécir la modale et **dérober le bouton
    d'engagement entre l'appui et le relâchement** — même défaut qu'au §38.5.2,
    même correction.
- **Défaut corrigé le 2026-09-02** (`docs/DAT.md` §38.1.1) : la clé du poste
  ayant expiré, le fournisseur refusait la lecture des zones et le sélecteur de
  la modale des recettes restait **vide et muet**. Le chargement ne retenait la
  raison que lorsque le poste n'avait AUCUN jeton ; un refus du fournisseur —
  corps `{error, message}` sans champ `configured` — passait au travers. La
  raison est désormais un état propre (`zonesRefus`), affiché sous le champ, et
  que la remise à zéro de l'aperçu n'efface plus.

- **Ce qui n'est PAS dans cette unité** : la recette de messagerie complète, qui
  est SPK-51 et dépend de SPK-43 pour lire la clé DKIM dans le Spark. La recette
  `relais-transactionnel` livrée ici couvre l'ÉMISSION seule.

### [~] SPK-61 · Restreindre la clé d'accès du responsable au seul tunnel

**Arbitrage du responsable, 2026-09-14 : l'unité reste `[~]` DÉFINITIVEMENT.**

Ce n'est pas un report, et le document ne doit pas le laisser lire comme tel. La
décision est prise en connaissance de son coût, et ce coût s'énonce sans le
tempérer : **tant que cette clé ouvre un shell, une clé volée donne l'accès
total et silencieux à la Forge**, et tout second facteur devant l'API de `sparkd`
ne protégerait de rien contre elle.

OP-10 reste écrit, mesuré et prêt à être joué — la garde `scripts/garde-ssh.sh`
existe, les six cas de vérification sont écrits, et le retour arrière est
immédiat. Rien n'attend : c'est un choix, pas un blocage.

**Un manque comblé le 2026-09-14, et il reste INERTE.** La garde journalisait ses
refus en `auth.warning`, dans le syslog de la Forge : lisible si quelqu'un va le
lire, invisible sinon. Or une clé restreinte qui tente un shell est ou bien une
erreur de l'exploitant, ou bien quelqu'un qui essaie la clé qu'il vient de
voler — exactement ce qu'une alerte hors bande existe pour porter (§45.4).

La garde **déclare** désormais à la porte étroite du §37.4.6 ; c'est `sparkd` qui
inscrit et qui alerte. `forge.shell_refused` est le **seul refus** de la liste
fermée du §47.2, et l'exception est portée par une liste et non par une
condition : un jour on ajoutera un refus, et il faudra le décider.

**Éprouvé de bout en bout sur la Forge le 2026-09-14** — la garde exécutée sans
commande, donc une demande de shell interactif :

```
refus rendu   : « Cette clé n'autorise pas cette commande. »
journal       : denied · garde-ssh · « Une cle restreinte a tente un geste
                que la garde refuse. Le detail est au syslog… »
canal         : envois 2, échecs 0 — l'alerte est partie
```

**La phrase est FIXE et ne recopie pas la commande refusée** : celle-ci est du
texte fourni par qui tente, et l'alerte part vers un salon de discussion. L'y
recopier ferait écrire l'attaquant chez le responsable. Le détail reste au
syslog, et la phrase y envoie.

Trois bornes gardées par des preuves, parce que la garde s'exécute à **chaque**
connexion : l'appel part détaché, borné à deux secondes, son échec avalé, et il
n'existe que sur le chemin du refus.

**Tout ceci ne s'exécute nulle part aujourd'hui** : la garde n'est installée que
par OP-10. Le dire vaut mieux que de laisser croire que la Forge est surveillée
sur ce point.

**Arbitrage du responsable, 2026-09-14 : l'unité RESTE `[~]`.** La clé n'est pas
restreinte pour l'instant, et ce n'est pas un oubli : la décision est prise en
connaissance du coût. Tant qu'elle ouvre un shell, une clé volée donne l'accès
total et silencieux à la Forge, et tout second facteur devant l'API ne protège de
rien. OP-10 reste écrit, mesuré et prêt à être joué.

Retenue par l'arbitrage de SPK-35 (`docs/DAT.md` §45.3), et **préalable à tout
second facteur** : tant que cette clé ouvre un shell sur la Forge, un facteur
devant l'API de `sparkd` ne protège de rien contre une clé volée.

- Spécification : `docs/DAT.md` §45.3 · §11 · §37.2 (le rebond existe déjà).
- Portée : une clé d'accès dont les options OpenSSH — `restrict`, `permitopen=`,
  et `command=` si nécessaire — n'autorisent que le transfert de port vers
  `sparkd`. Le README et le contrat de déploiement disent comment la poser.
- Ce qu'elle ne fait PAS, et qui doit être écrit : elle ne supprime pas la
  menace. Une clé restreinte volée donne toujours l'API, donc les gestes. Elle
  transforme « accès total et silencieux » en « accès aux gestes, journalisés ».
- **Le point qui décidera de sa faisabilité** : le §37.2 fait entrer la console
  dans les Sparks par **rebond** depuis la Forge, et le §37.3 exécute `incus` SUR
  la Forge pour le dépannage. Il faut donc mesurer ce que chaque chemin exige
  réellement de la clé avant de la restreindre — une clé restreinte qui casse le
  terminal de dépannage aurait échangé une protection contre une panne.
- DoD : la clé restreinte est posée sur la Forge de validation et **tous** les
  chemins du produit sont éprouvés avec elle — tunnel, terminal d'un Spark,
  dépannage, gestes Docker ; un test prouve qu'un shell interactif est refusé ;
  le README et `docs/PROD_MIGRATIONS.md` portent la marche à suivre.

**Mesurée, spécifiée et construite le 2026-08-21** — `docs/DAT.md` §46, écrit et
committé avant la première ligne de code.

- **Le résultat qui décide de tout, et il inverse une intuition** : `restrict`
  est un FAUX AMI. Il retire le pseudo-terminal, l'agent, le X11 — il ne retire
  **pas** l'exécution d'une commande. MESURÉ sur un `sshd` réel : avec
  `restrict,port-forwarding,permitopen=…`, `ssh forge "cat <fichier>"` rend `0`
  et lit. Une clé « restreinte » à ce seul sens laisse le registre entier
  lisible, et l'unité aurait été réputée faite sans l'être.
- **`command=` ferme la porte, et ne casse ni le tunnel ni le rebond** : `-L` et
  `-W` sont des canaux `direct-tcpip`, auxquels `command=` ne s'applique pas.
  MESURÉ.
- **Le dépannage (§37.3) est le seul chemin cassé**, et c'est le piège que
  l'unité annonçait. Résolu par une GARDE : `scripts/garde-ssh.sh`, posée en
  `command=`, n'accepte que `incus exec <nom> -- <shell>` et refuse tout le
  reste. Contrat FERMÉ — énumérer laisse passer trop peu, ce qui se voit ;
  filtrer les interdits laisse passer ce qu'on n'a pas prévu.
- **Une condition SERVEUR, découverte en montant le banc** : sans
  `AllowTcpForwarding local`, tout tombe, y compris avec une clé sans aucune
  option. Certaines distributions l'ont à `no` par défaut. La ligne seule
  donnerait une console en panne, pas une console protégée.
- **`permitopen` n'interprète aucun motif d'ADRESSE** — MESURÉ, `172.17.0.*:22`
  est refusé. Le joker d'HÔTE, lui, fonctionne : `permitopen="*:22"` s'écrit une
  fois et survit à chaque création de Spark. Concession écrite au §46.5.
- **La ligne est PRODUITE**, pas recopiée : `scripts/cle-restreinte.sh`. Une
  ligne d'`authorized_keys` recopiée est une ligne où l'on oublie une virgule, et
  `sshd` n'avertit de rien.
- **Deux défauts trouvés par les preuves elles-mêmes** : sans `set -f`,
  `incus exec * -- /bin/bash` se développait sur le répertoire courant et la
  garde LANÇAIT un dépannage que personne n'avait nommé ; et `${2:-9876}`
  confondait un port vide avec un port absent, rendant silencieusement une ligne
  sur le mauvais port.
- **Preuves** : 32, dont le contrat fermé de la garde éprouvé sur 18 commandes
  refusées, et une preuve CROISÉE qui garde que le shell admis par la garde est
  celui que la console lance. Plus **six chemins mesurés de bout en bout** contre
  un `sshd` réel, avec la ligne réellement produite par le dépôt et la garde
  réellement posée.

- **Reste avant `[x]`, et cela ne dépend pas d'une session** : la clé n'est pas
  posée sur une Forge de validation. Le banc de mesure est un `sshd` jetable, pas
  la Forge du produit ; les chemins y sont éprouvés avec un `incus` de doublon.
  Poser la ligne sur la vraie Forge est un geste humain (`CLAUDE.md` §9), et
  OP-10 le décrit pas à pas — **nécessite une action humaine**.

### [x] SPK-62 · Notification hors bande des actions sensibles

**Trois des quatre chunks sont BÂTIS le 2026-09-14**, et éprouvés sur la Forge
réelle avec un vrai webhook Discord. Ce qui a été mesuré, par l'écran :

| Ce qui a été fait | Ce qui a été constaté |
|---|---|
| bascule au registre | `source: "registre"`, et l'avertissement d'environnement disparaît |
| mauvais mot de passe | `403`, configuration **inchangée** |
| gabarit fautif | `422` **à l'enregistrement**, nommant le champ |
| couper le canal | envois **2 → 3** : il a porté son propre avis de décès |
| canal coupé, geste sensible | envois restent à 3 : muet |
| réactiver | l'URL est **conservée**, hôte `discord.com` |
| l'URL en lecture | ne sort **jamais** — seul son hôte |

Preuves : 14 du module `canaux`, 15 de l'onglet, 1 parcours E2E, captures
observées à 1440 et 390 px.

**Arbitrage du responsable, 2026-09-14 sur l'ordre des chunks restants** : la
**configuration au registre et son onglet** d'abord. Motif : c'est le chunk qui
rend les deux autres possibles — un mot de passe n'a de sens que sur une
configuration qui vit au registre —, et c'est celui qui sert le plus vite. Un
canal ne s'éprouve aujourd'hui qu'en provoquant un vrai geste sensible, ce qui a
été fait trois fois sur le salon du responsable pendant cette session.

**Arbitrage du responsable, 2026-09-14 : deux destinataires, et ils diffèrent.**
En local, un `ntfy`. Sur la Forge distante, un **webhook Discord**, dont l'URL a
été fournie directement et n'entre nulle part au dépôt — c'est un secret au sens
du §21.3 : qui la détient peut écrire dans le salon. Elle se pose dans
`/etc/sparkd/sparkd.env`, sous `SPARKD_NOTIFY_URL`.

Retenue par l'arbitrage de SPK-35 (`docs/DAT.md` §45.4). Elle ne prévient pas :
elle **détecte**, et c'est la seule mesure qui serve encore quand tout le reste a
échoué — y compris contre un poste compromis, que le §45.2 assume ne pas traiter.

- Spécification : `docs/DAT.md` §45.4 · §21 (le journal) · §36.4 (les deux
  classes de lignes).
- Portée : sur les gestes destructifs et sur les levées de protection, un envoi
  vers un canal choisi par le responsable. Le contenu NOMME l'objet et le geste,
  et ne porte **aucun secret** — c'est le §21.2 appliqué à une sortie.
- **Tranché le 2026-08-21 (§47.3)** : **deux canaux**, réglés depuis un **onglet
  de la Forge**, activables et désactivables **séparément** —
  1. un **webhook** avec un **gabarit** : substitution de texte sur les champs
     nommés du §47.4, jamais une exécution, rendu **montré avant** enregistrement,
     et passé par le filtre du §21.2 pour qu'un gabarit ne puisse pas faire sortir
     ce que le contenu interdit ;
  2. un **SMTP** — serveur, port, TLS, compte, mot de passe **traité en secret**
     (§43.3), adresse d'envoi et de destination.
  Les deux peuvent être actifs ensemble, et **l'échec de l'un n'empêche pas
  l'autre** : deux témoins indépendants, pas une chaîne.
- **Toute modification exige un mot de passe, fixé au premier usage** (§47.3.3),
  et c'est le **même mécanisme** que la protection d'un Spark (§35.3) — `scrypt`,
  sel propre, empreinte au registre, jamais la valeur. Motif : qui peut couper le
  témoin en silence peut agir sans témoin, et c'est le premier geste qu'un
  attaquant tenterait. Une **désactivation notifie**, par le canal qu'elle coupe
  et pendant qu'il fonctionne encore.
- La configuration quitte les variables d'environnement pour le **registre** : un
  canal qu'on ne peut ni voir ni éprouver depuis l'écran est un canal dont on ne
  sait pas s'il veille.
- Un canal injoignable ne doit jamais faire échouer le geste — ce serait
  transformer une panne de traçabilité en panne d'exploitation (§37.4.5) —, et
  l'écart doit être visible.
- DoD : un geste destructif produit une notification **sur chacun des deux
  canaux** ; un canal injoignable laisse le geste aboutir, le SIGNALE, et
  **n'empêche pas l'autre canal** — prouvé en coupant l'un des deux ; un gabarit
  qui référence un champ inconnu est refusé **à l'enregistrement** et non à
  l'envoi ; un gabarit ne peut pas faire sortir ce que le §47.4 interdit, prouvé
  en tentant explicitement ; une modification sans mot de passe est refusée, et la
  **désactivation d'un canal part par ce canal** avant qu'il ne se taise ; les
  trois états — aucun canal, configuré mais désactivé, actif en échec — sont
  distingués à l'écran ; aucun secret n'y transite, prouvé sur
  ce que l'envoi porte réellement ; l'absence de canal configuré n'est pas une
  panne, la fonction se désactive et l'écran le dit (§14.5).

**Spécifiée et construite le 2026-08-21** — `docs/DAT.md` §47, écrit et committé
avant la première ligne de code.

- **Elle s'accroche à `audit.record()`**, qui est le SEUL chemin vers le journal
  (§21.1). S'accrocher à la console laisserait sortir sans un mot exactement les
  gestes qu'on cherche à détecter : ceux qu'on fait en la contournant. C'est le
  `CLAUDE.md` §10 appliqué à une sortie.
- **La liste des actions est FERMÉE**, neuf entrées énumérées. Un motif du genre
  « tout ce qui contient `delete` » laisserait passer `spark.unprotect`, qui est
  le geste le plus grave de la liste, et notifierait `spark.settle` le jour où on
  le renommerait.
- **Les lignes du runtime ne notifient pas**, ni les refus, ni les gestes de
  construction : un canal qui crie tout le temps n'est plus lu, et c'est la panne
  la plus probable de ce dispositif.
- **Un canal injoignable ne fait JAMAIS échouer un geste** (§37.4.5) : envoi dans
  un fil séparé — jamais dans la transaction SQLite, où un `POST` de trois
  secondes bloquerait l'unique écrivain de la Forge —, délai de garde de cinq
  secondes, file BORNÉE, et aucune exception qui remonte.
- **Le `payload` n'est PAS envoyé** : c'est là que vivent les valeurs d'un geste.
  Un champ qu'on n'envoie pas ne fuit pas.
- **L'échec est DIT** : `GET /v1/forge` rend `notify`, et l'écran de la Forge le
  montre. Sans canal, il écrit en toutes lettres que **rien n'est surveillé** —
  les compteurs valent alors zéro, et zéro ressemble à « tout va bien » (§14.6).
- **Preuves** : 33 du module, sur un VRAI serveur HTTP local et non un doublon de
  la fonction d'envoi ; 6 de l'écran ; 1 parcours E2E depuis un geste réel au
  clavier — la levée d'une protection, choisie parce qu'elle est RÉVERSIBLE. Le
  canal est branché sur la pile de TOUS les parcours : s'il cassait un geste, la
  série entière le dirait. Captures observées : `e2e/captures/50-notify-sans-canal.png`
  et `51-notify-en-echec.png`.

- **Écart de vocabulaire corrigé le 2026-08-21** : `spark.delete` nomme désormais
  le Spark dans son message de transition. C'est cette ligne qui notifie ;
  `spark.deleted` reste un événement runtime et ne double donc jamais l'alerte.
  Une preuve traverse la transition et garde ce nom avant la disparition de la
  ligne du registre.
- **Le canal a parlé à un vrai destinataire le 2026-09-14, et il a été REFUSÉ.**
  Webhook Discord posé dans `/etc/sparkd/sparkd.env` de la Forge de test, puis un
  geste sensible réel depuis la console — armement puis **levée** de la protection
  de `void-98`, `spark.unprotect`, le geste le plus grave de la liste fermée.
  Résultat mesuré :

  ```
  POST → webhook Discord : HTTP 400
  {"message": "Cannot send an empty message", "code": 50006}
  ```

  **Le corps du §47.4 n'est accepté par aucun des services visés tel quel.**
  Discord attend `{"content": …}`, Slack `{"text": …}` ; notre JSON structuré ne
  porte ni l'un ni l'autre, et un destinataire réel n'en veut pas. Le doublon
  local acceptait tout : c'est précisément ce que le responsable a nommé en
  disant que les tests sur le faux ne valent rien.

  **Trois exigences de la DoD sont prouvées d'un coup, sur matériel réel** : un
  canal en échec laisse le geste **aboutir** — la protection a bien été levée —,
  il le **signale**, et l'écran distingue l'état *actif en échec* :
  *« 1 alerte(s) ne sont pas parties. Les gestes, eux, ont abouti : un canal muet
  n'empêche jamais d'agir. Dernier motif : HTTP Error 400: Bad Request. »*

- **Le gabarit est posé, et Discord reçoit — mesuré le 2026-09-14.** Le §47.3.1
  est construit : `SPARKD_NOTIFY_TEMPLATE`, substitution de texte sur les seuls
  champs publiés, valeurs échappées pour le contexte JSON, et un nom inconnu qui
  **n'arme pas** le canal. Après déploiement sur la Forge et un nouveau
  `spark.unprotect` réel depuis la console, l'écran rend *« Toutes les alertes
  sont parties · Envoyées 1 · En échec 0 »*.

  **Et le message existe VRAIMENT dans le salon**, ce qu'un code `2xx` ne prouve
  pas à lui seul : un envoi avec `?wait=true` rend l'objet créé par Discord —
  identifiant de message, salon, horodatage, et le contenu rendu par le gabarit.
  Le canal a donc parlé à un destinataire réel, qui l'a **matérialisé**.

  Trois autres exigences de la DoD tombent avec : un gabarit qui nomme un champ
  inconnu est refusé **avant** l'envoi ; un gabarit ne peut pas faire sortir le
  `payload`, tenté explicitement ; les trois états — aucun canal, mal configuré,
  actif en échec — sont distingués à l'écran. 42 preuves du module contre un vrai
  serveur HTTP, 2 de l'écran.

- **Ce qui reste avant `[x]`.** Elle
  n'annonçait qu'un écart — « le canal n'a jamais parlé à un vrai destinataire ».
  La DoD en compte bien davantage, et le §47.3 les spécifie depuis le
  2026-08-21 sans qu'ils soient construits :
  1. ~~le gabarit du §47.3.1~~ — **fait le 2026-09-14** ;
  2. la configuration **au registre** plutôt qu'en variable d'environnement, et
     l'**onglet** qui la rend visible et essayable ;
  3. le **mot de passe** exigé pour toute modification (§47.3.3), et la
     **désactivation qui notifie par le canal qu'elle coupe** ;
  4. le **second canal, SMTP**, et la preuve que l'échec de l'un n'empêche pas
     l'autre — **contrat écrit le 2026-11-18 (DAT §47.3.2, §47.3.2 bis, §47.3.2 ter),
     avant le code**, voir « Chunk SMTP » ci-dessous.

  Ce n'est plus « une action humaine » qui manque : c'est du code, et il est
  spécifié.
- **Corrigé le 2026-09-14** : le troisième état — canal configuré, gabarit
  nommant un champ inconnu — portait une classe `erreur` **qui n'existe dans
  aucune feuille de style**. Le bloc s'affichait sans fond : le message le plus
  grave de l'écran était le seul rendu nu, et la preuve du §12.3 était rouge. Le
  remède n'est pas de peindre `erreur` en rouge : SPK-DS-08 réserve le rouge au
  **refus du serveur**, et ici rien n'est refusé — le produit **constate** une
  faute de configuration. Le bloc prend donc l'accent, et sa gravité reste portée
  par le texte et `role="alert"`. La règle SPK-DS-08 est complétée de ce cas, qui
  l'avait fait dévier, et une preuve pinne la classe pour qu'on n'y revienne pas.
  Vérifié à l'écran depuis l'accueil, sur une pile de développement montée avec
  un gabarit fautif — `SPARKD_NOTIFY_URL=… SPARKD_NOTIFY_TEMPLATE='{"content":
  "{champ_inconnu}"}' ./scripts/dev.sh --state … up` — puis Forge au clic :
  `spk62-canal-mal-configure.jpg` et `-mobile.jpg`, console vierge, aucun
  débordement à 390 px.

**Chunk SMTP (2026-11-18) — le second canal et l'indépendance des deux.**

- Spécification : `docs/DAT.md` **§47.3.2** (mode TLS, certificat toujours vérifié, mot de passe
  scellé, adresses, message), **§47.3.2 bis** (deux témoins indépendants), **§47.3.2 ter** (couper
  un canal le dit, par lui), §47.6 (agrégat et détail) · `docs/SCHEMA.md` §8 (la colonne porte le
  chiffré) · manuel M11 · `docs/DESIGN_SYSTEM_APP.md` · `docs/DESIGN_SYSTEM.md` §6.11, §6.13, §14.6.
- Portée : un `CanalSmtp` aux côtés du webhook (file, fil, compteurs propres), un `Ensemble` qui les
  alimente chacun isolément ; le mot de passe scellé ; l'enregistrement qui valide l'ensemble
  (hôte, port, mode, adresses, compte sans TLS refusé) ; l'avis de coupure par canal ; `live_smtp`
  et `notify.channels` ; la carte « Courriel (SMTP) » de l'onglet Alertes et le détail par canal
  sur l'écran de la Forge ; le manuel ; le seed (aucune donnée : un canal ne se seede pas, c'est
  une configuration de la Forge, et le destinataire est un tiers).
- DoD : un geste destructif produit un message **sur chacun des deux canaux** — prouvé contre un
  **vrai serveur SMTP local** (socket), STARTTLS et TLS implicite compris avec un vrai certificat ;
  l'échec de l'un n'empêche pas l'autre, prouvé **en coupant chacun à tour de rôle**, y compris un
  serveur qui accepte puis se tait ; un geste n'est jamais retardé ; ce que le message porte est
  mesuré sur un geste dont le payload contient un secret ; le mot de passe n'est jamais rendu ni
  journalisé ; refus directs par l'API (mot de passe du garde, compte sans TLS, adresse injectant
  un en-tête) ; parcours E2E depuis l'accueil, à la souris et au clavier, jusqu'à un courriel reçu
  par un serveur SMTP local ; captures observées (desktop, mobile) ; manuel et changelog à jour.
- **État (2026-11-18) : construit, `[~]`.** Prouvé : 19 tests du canal (`test_canal_smtp.py`) contre un **vrai
  serveur SMTP local** — STARTTLS et TLS implicite avec un vrai certificat, mot de passe qui ne part qu'après la
  montée en TLS, absence de repli en clair, certificat toujours vérifié, mauvais mot de passe, serveur muet qui ne
  retarde pas le geste, message sans `payload`, aucun en-tête injectable — dont l'**indépendance** : webhook
  injoignable → le courriel part, SMTP muet → le webhook part sans attendre, exception d'un canal → l'autre part ;
  24 tests d'API (`test_canal_smtp_api.py`) dont les refus par requêtes directes, le mot de passe ni rendu ni au
  registre en clair ni au journal, la reprise au démarrage, le mot de passe illisible, l'avis de coupure par les deux
  canaux ; 14 tests de composant ; parcours E2E depuis l'accueil (souris et clavier) jusqu'à un courriel reçu par un
  serveur SMTP, le refus affiché dans son formulaire, la coupure dite par les deux canaux ; captures desktop et
  mobile observées ; manuel M11. **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable) — `[x]`.** Canal courriel réglé depuis l'écran
  avec le relais de l'AUTRE Forge (Scaleway TEM, TLS implicite, port 2465, certificat vérifié ; identifiants lus dans la cellule qui
  les porte et jamais affichés ni capturés ; mot de passe scellé, absent de l'API). **Un vrai geste** (supprimer un instantané) a
  produit **le courriel `[spark-01] snapshot.delete — …`, REÇU dans la boîte de `martino@p2enjoy.studio` à 21:10:02**, avec les dix
  champs du §47.4. **Les DEUX canaux sur la même Forge réelle** : un webhook posé à côté du courriel a reçu le même geste de son
  côté ; **le webhook coupé, le geste suivant l'a fait échouer et le dire** (« Connection refused ») **et le courriel est parti
  malgré tout** — l'indépendance de §47.3.2 bis, sur de vrais serveurs. Couper le webhook depuis l'écran a envoyé l'avis par les
  canaux qui veillaient. **Un défaut de ma part, corrigé à la demande du responsable** : j'avais choisi `admin@lelabs.tech` comme
  destinataire, déduit de la configuration du SSO sans pouvoir le vérifier ; cette boîte n'existe pas, le destinataire est
  `martino@p2enjoy.studio`. Les six premiers courriels sont partis vers une adresse inexistante ; seule la réception du septième,
  à la bonne adresse, a été constatée. **Reste à savoir, sans bloquer** : l'objet du courriel porte l'identifiant interne de la cible,
  pas le nom du Spark (le corps, lui, le nomme) — un confort à décider.
- **Ne pourra pas être prouvé ici** : l'acceptation par un vrai fournisseur (Scaleway TEM, Gmail,
  un relais d'entreprise) — authentification, limites, anti-spam. L'unité reste `[~]` tant
  qu'un courriel n'a pas été reçu d'une vraie Forge par un vrai destinataire.

### [x] SPK-63 · Frappe du nom sur les gestes destructifs

Retenue par l'arbitrage de SPK-35 (`docs/DAT.md` §45.4). Elle traite les menaces
1 et 2 — les plus fréquentes de la liste — pour un coût quasi nul.

- Spécification : `docs/DAT.md` §45.1 · `docs/DESIGN_SYSTEM.md` §6.23.
- Portée : la suppression d'un Spark, et elle seule pour commencer. La
  confirmation demande de **frapper le nom** de l'objet avant d'engager.
- Ce qu'elle ne prouve pas, et qui doit rester écrit : rien sur l'identité. Elle
  ne traite que l'erreur, et le §45.1 la range explicitement dans cette famille.
- **Tranché le 2026-08-20, et la règle est au design system** (§6.23, « Frapper
  le nom ») : on l'exige quand les TROIS conditions tiennent — action
  irréversible, objet confondable avec d'autres, nom court et visible. Dès
  qu'une manque, on ne l'exige pas. La suppression d'un Spark les réunit ; aucun
  autre geste du produit ne les réunit aujourd'hui, et c'est pourquoi l'unité
  s'arrête là.
- DoD : la suppression exige la frappe exacte du nom ; une frappe fausse ou
  partielle n'engage rien ; le parcours est éprouvé au clavier ; si une règle
  réutilisable en sort, `docs/DESIGN_SYSTEM.md` §6.23 est étendu.

**Livrée et vérifiée le 2026-08-20.**

- **La règle réutilisable est au design system** (§6.23, « Frapper le nom ») avec
  ses trois conditions. La troisième — nom **court et visible** — n'est pas une
  commodité : faire recopier un identifiant long apprend à le coller sans le lire.
- **La comparaison est exacte**, casse et espaces compris. Deux Sparks qui ne
  diffèrent que par la casse existent.
- **Le bouton reste présent et désactivé** (§9.9), et le focus entre dans le
  CHAMP — un focus sur un contrôle inerte laisse croire qu'on est bloqué.
- **Une frappe incomplète n'est pas une erreur** : rien n'a été tenté, donc pas
  la couleur du refus.
- **Défaut trouvé par le parcours** : repeindre à chaque caractère perdait la
  frappe. Le §6.9 bis avait déjà enseigné la leçon pour les curseurs ; seuls les
  éléments qui dépendent de la valeur sont réécrits.
- **Preuves** : 8 de composant, 2 parcours E2E dont la révision de la suppression
  existante. Captures `13-` et `111-` observées, plus
  `docs/manuel/images/m10-suppression-nom-frappe.png`. Manuel M10 complété.

### [~] SPK-51 · Un Spark qui héberge une messagerie, et sa recette DNS

**Arbitrage du responsable, 2026-09-14 : le relais retenu est celui qui est DÉJÀ
en service**, `noreply.lelabs.tech`, avec son sélecteur DKIM. Motif : le port 25
sortant est bloqué par l'hébergeur, un Spark ne peut donc pas remettre
directement ; et un relais déjà en service porte un `PTR` cohérent et une
réputation établie, ce qu'un relais neuf n'a pas.

- Spécification : `docs/DAT.md` §38.6, §38.7, §39 · manuel M7 et M8.
- Dépend de : SPK-49 (les ports 25, 465, 587, 143, 993 ne passent pas par le
  proxy), SPK-50 (la recette), et SPK-43 pour lire la clé DKIM dans le Spark.
- Portée : préréglage « messagerie » qui compose la recette du §38.6 à partir du
  domaine et de l'adresse de la Forge, et publie les ports nécessaires.
- **Architecture visée (§38.6 bis)** : le Spark **reçoit** — `MX` vers la Forge,
  port 25 entrant publié — et **émet par le relais transactionnel** du
  fournisseur, ce qui fait tomber trois des limites du §38.7 : plus de port 25
  sortant à débloquer, un `PTR` déjà cohérent, une réputation déjà établie.
  Mesuré : ce relais est **déjà en service** sur `noreply.lelabs.tech`, et son
  sélecteur DKIM est l'identifiant de projet du compte.
- **Deux vérifications préalables, à faire AVANT de coder** : les quotas, la
  tarification et les conditions d'usage du relais pour de la correspondance
  humaine et non des messages applicatifs ; et que le port 25 **entrant** soit
  ouvert sur le serveur retenu. C'est ce couple qui décide entre « émettre par le
  relais » et « émettre en direct ».
- **La valeur DKIM ne s'invente pas.** Tant que SPK-43 n'existe pas, la recette
  pose ce qu'elle connaît et **demande la clé à l'exploitant en disant où la
  trouver** — une clé inventée produirait une signature invalide, donc l'effet
  exact qu'elle prétend éviter.
- DoD : parcours E2E depuis le parcours canonique jusqu'à la recette posée et ses
  actions humaines restantes affichées ; captures observées ; manuel mis à jour.
  Le fonctionnement réel d'un envoi **ne pourra pas être prouvé** tant que le
  port 25 sortant n'est pas débloqué par l'hébergeur : cette limite est écrite
  dans l'unité, elle n'est pas contournée par une simulation.

**Prérequis re-mesurés le 2026-08-21, avant toute ligne de code.** La
documentation officielle de TEM le limite aux e-mails transactionnels générés
par une application; elle n'établit pas que le relais peut porter la
correspondance de boîtes humaines. En outre, la Forge de validation n'écoute pas
sur TCP/25 et une tentative de connexion externe expire. L'architecture candidate
« réception locale + relais TEM » n'est donc ni autorisée ni déployable à ce
stade.

**Nécessite une action humaine** : choisir et autoriser un relais compatible
avec des boîtes humaines (ou l'émission directe), ses conditions et ses quotas;
choisir le domaine et la Forge de réception; puis ouvrir et vérifier TCP/25
entrant. Sans ces décisions, aucune recette DNS ni préconfiguration de serveur
ne peut être écrite honnêtement.

### [x] SPK-52 · Une instance déjà absente vaut suppression réussie

Arbitrage du responsable du 2026-08-20, qui remplace l'entrée INC-03 du rapport
d'incohérences — retirée dans le même changement.

- Spécification : `docs/DAT.md` §14.5, §14.4, §14.3 · §33.3 (ne pas savoir n'est
  pas savoir que ce n'est pas là) · §35.
- Portée : quand le pilote rapporte l'instance absente, `delete` réussit, la
  ligne part et les ressources sont rendues.
- Trois bornes, chacune éprouvée : l'audit porte `instance_absente: true` et le
  dit en toutes lettres ; un pilote **injoignable** rend toujours une panne ; un
  Spark **protégé** reste refusé par le §35 d'abord.
- DoD : test unitaire des trois bornes ; test d'intégration sur le registre réel
  prouvant que les ressources sont rendues et que l'admission les récupère ;
  parcours E2E depuis le parcours canonique sur un Spark dont le pilote factice
  rapporte l'instance absente ; le journal montre les deux suppressions
  distinctement ; captures observées.
- **Livré et vérifié le 2026-08-20.**
  - L'absence rapportée porte son propre type, `InstanceAbsente`, qui **n'hérite
    pas** d'`IncusError` : un appelant qui rattrape `IncusError` pour conclure à
    une panne ne doit pas l'attraper par mégarde. Côté pilote réel, un `404`
    d'Incus est la seule réponse qui autorise à conclure que la chose n'est pas
    là.
  - 6 tests d'intégration sur la pile réelle : la suppression réussit, la place
    revient au pool de la Forge, le journal distingue les deux suppressions, un
    pilote **muet** rend toujours `502` et laisse la ligne, un Spark **protégé**
    refuse d'abord, et un Spark jamais appliqué se supprime sans solliciter le
    pilote.
  - **1 parcours E2E** depuis le parcours canonique sur la fixture `orphelin` du
    seed, avec les trois effets constatés côté `sparkd`. Captures `69-` à `72-`
    observées, console du navigateur vierge.
  - Deux preuves révisées avec leur raison : celle qui énumérait les Sparks
    seedés, et celle qui **figeait leur nombre** à cinq — le compte se lit
    désormais sur le registre, ce qui est ce que la preuve voulait dire.

### [x] SPK-53 · La build installée se nomme, et la console dit si la pile est en retard

- Spécification : `docs/DAT.md` §40 · `docs/PROD_MIGRATIONS.md` OP-04 ·
  `docs/DESIGN_SYSTEM.md` §14.6 (« inconnue » n'est pas zéro).
- Portée : `build.json` écrit à l'installation ; `sparkd.build` qui le lit ;
  `/healthz` et `/v1/forge` qui le publient ; comparaison côté console avec le
  dépôt local et les **cinq** situations du §40.3. La commande qui modifie une
  Forge est volontairement séparée dans SPK-69 : comparer est une lecture,
  mettre à jour est un geste d'administration.
- **Livré et vérifié le 2026-08-20 pour le runtime** : module `build.py`,
  4 tests d'unité, estampille écrite par `scripts/install-serveur.sh`, et
  `/healthz` de la Forge réelle qui rend le commit déployé.
**Comparaison côté console livrée le 2026-08-20.**

- `apps/webui/host/build.js` : les **six** verdicts. Le §40.3 en annonçait cinq ;
  le sixième — **aucun dépôt sur le poste** — est apparu en l'implémentant, et
  c'est le cas le plus probable en exploitation, chez un exploitant qui ne
  développe pas. Le ranger dans « build étrangère » aurait été faux : on ne sait
  pas si elle est étrangère, on n'a rien pour le dire. Le §40.3 est corrigé.
- **Ce qui décide de l'unité n'est pas la comparaison, c'est ce qu'on dit quand
  elle est impossible.** Trois verdicts sur six sont des non-réponses, et un seul
  affirme que tout va bien — celui qui l'a mesuré.
- **Le cas qui trompe le plus** : « c'est le poste qui est en retard » n'est ni en
  rouge ni annoncé. Traité comme un défaut de la Forge, il enverrait redéployer
  une version *plus ancienne* que celle qui tourne — un écran qui se trompe là ne
  se contente pas d'informer mal, il fait régresser une machine en service. Une
  preuve garde cette différence, et le §40.3 porte désormais la conséquence.
- La comparaison vit dans l'**hôte console**, seul endroit qui ait à la fois le
  tunnel et le dépôt — la Forge est déployée par `rsync` sans `.git` (§40.1). Il
  rend le verdict **et son libellé** : le libellé est le contrat du §40.3, et une
  copie côté navigateur en aurait fait une seconde vérité.
- Un `git` en échec est une **réponse**, jamais une panne : lever ferait d'une
  absence de comparaison une panne d'écran.
- **Preuves** : 10 du module — montées sur un vrai dépôt jetable et non sur un
  `git` simulé, parce que c'est l'ascendance des commits qu'on éprouve et qu'un
  doublon ne prouverait que sa propre fidélité —, 48 d'hôte console, 47 de
  composant. Captures `90-` à `92-` observées, plus
  `docs/manuel/images/m4-code-deploye.png` produite depuis la pile réelle.
  Manuel M4 complété.

- **Frontière explicitement tenue** : la commande de mise à jour depuis l'écran
  est SPK-69, qui a son propre contrat de confirmation, de compte rendu et de
  retour arrière. SPK-53 reste une lecture : elle compare sans jamais modifier
  la Forge.

### [x] SPK-54 · Amorcer un Spark depuis la console

**La preuve partagée par SPK-54 et SPK-60 est FAITE le 2026-09-14**, et elle
l'est depuis le poste, avec le **seul dossier** que le produit remet.

Le dossier a été obtenu par le geste du produit — bouton *Copier pour un LLM* sur
l'écran du Spark `rootless-96` —, et rien d'autre n'a servi. Il donne deux portes
et une lecture sans shell ; les trois ont été employées telles quelles :

```
$ ssh -J ubuntu@<forge> root@10.77.0.21 'head -6 /etc/spark/BRIEFING.md'
# Briefing du Spark rootless-96 …

$ ssh -J ubuntu@<forge> spark-docker@10.77.0.21 'whoami; docker --version'
spark-docker
Docker version 29.8.0, build 88096ef

$ ssh -J ubuntu@<forge> spark-docker@10.77.0.21 'docker compose up -d …'
 Container depuis-le-dossier-vitrine-1 Started
 depuis-le-dossier-vitrine-1 Up 4 seconds
 <title>Welcome to nginx!</title>
```

**Une pile joignable, déployée depuis le seul dossier**, sur une cellule amorcée
en rootless par la console. L'image vient d'un registre public — ce qui n'était
pas possible avant SPK-96, corrigé le même jour.

**La mention de blocage qui figurait ici est RETIRÉE**, et elle avait cessé
d'être vraie : elle attendait « la réconciliation explicitement autorisée » d'une
empreinte d'hôte changée sur `briefing-e2e` — un Spark qui n'existe plus sur la
Forge. Une cellule neuve n'a pas d'empreinte périmée ; il n'y avait plus rien à
réconcilier, seulement la preuve à refaire.

Mesuré en montant `helo` de bout en bout (§41) : un Spark neuf n'a **ni `sshd`**,
et `docker.io` de la distribution y est **inutilisable** — son profil AppArmor
`docker-default` refuse `socketpair()`. Les deux se répètent à chaque création.

- Spécification : `docs/DAT.md` §41 (les constats), **§42** (le geste) ·
  `docs/DESIGN_SYSTEM.md` §6.23, §6.27 · manuel M6.
- Portée : geste « Amorcer ce Spark », en **détection** — relever, n'installer que
  les manques, rendre un compte rendu ligne à ligne ; `sshd`, clés réécrites
  depuis le registre, dépôt Docker **amont**, `docker-ce`, `docker-compose-plugin` ;
  option **rootless**, non retenue par défaut (§42.2) ; passage par `incus exec`
  avec confirmation nommée et action d'audit distincte (§42.3).
- Point qui décide de l'unité : la détection porte sur l'**origine** du paquet
  Docker, pas sur sa présence. Un `docker.io` présent est un défaut à corriger,
  pas un état acceptable — sans quoi l'amorçage déclarerait bon un Spark où
  aucune pile ne tournera.
- DoD : un amorçage sur cellule vierge la rend joignable en SSH et capable de
  `docker compose up`, prouvé par un parcours E2E depuis le parcours canonique ;
  un second amorçage ne fait **rien** et le dit — prouvé, car c'est là qu'un geste
  bavard casserait la production du locataire ; un test prouve la détection d'un
  `docker.io` de distribution ; le mode rootless est éprouvé sur une pile qui le
  supporte ; captures observées ; manuel M6 mis à jour.

**Livrée le 2026-08-20, sauf deux points nommés plus bas.**

- **Contrat écrit AVANT le code** : §42.5 à §42.8 du DAT — ce qui manquait au
  pilote, ce que la détection exécute, le contrat d'API, ce que le journal
  reçoit. Commit documentaire dédié, poussé avant la première ligne.
- **Le constat qui a ouvert l'unité** : `exec_command` poste la commande et n'en
  rend RIEN. Suffisant pour ordonner un geste, insuffisant pour DÉTECTER, qui est
  le principe du §42.1. D'où `exec_capture`, et sa règle : **un code de sortie
  non nul n'est pas une erreur du pilote** — `command -v sshd` qui rend `1` est
  une réponse, pas une panne.
- **L'origine, pas la présence** : un `docker.io` est rendu `defect`, entre dans
  les manques, et l'installation le **purge** avant de poser `docker-ce`. Les
  laisser cohabiter ne réparerait rien : c'est son profil AppArmor qui casse, et
  il resterait posé.
- **Deux routes** : le relevé n'écrit rien et ne se journalise pas, l'amorçage
  agit. Faire de la détection l'effet de bord d'une écriture obligerait à amorcer
  pour savoir s'il y a lieu d'amorcer.
- **Le relevé ne part pas de lui-même** depuis l'écran : il exécute une commande
  dans la cellule du locataire, et le lancer à chaque ouverture ferait entrer la
  console chez lui à chaque coup d'œil. « Pas encore relevé » n'est donc ni
  « rien à faire », ni « tout va bien ».
- **Deux manques du doublon**, trouvés en écrivant les parcours et de même nature
  que celui du terminal : le pilote factice ne reflétait pas l'effet des scripts,
  ni l'empreinte des clés écrites. Sans le second, l'amorçage réécrivait les clés
  à chaque passage et n'était **jamais** idempotent.
- **Correction de spécification après mesure** : le refus d'un Spark protégé rend
  `423` et non `409`, code déjà fixé par le §35.5. La table du §42.7 disait
  `409`, ce qui était une supposition.
- **Preuves** : 21 de `sparkd` propres à l'unité, 48 de composant, 4 parcours E2E
  neufs (**50 au total**). Captures `85-` à `88-` observées, format étroit
  compris, plus `docs/manuel/images/m6-amorcage.png` produite depuis la pile
  réelle. Manuel M6 complété.
- **Défaut trouvé en observant la capture du manuel** : « absent » était écrit
  deux fois sur la même ligne — la pastille et le détail. Corrigé, avec sa preuve.

**Mode rootless livré le 2026-08-20 (§42.2, §42.2 bis).**

- Contrat écrit et poussé avant le code : §42.2 bis — comment l'option voyage, ce
  qu'elle change à l'installation, et ce qui arrive quand on la demande sur une
  cellule déjà pourvue.
- **Le point de la tranche** : demander l'autre mode sur une cellule déjà pourvue
  est **refusé**, pas exécuté. Basculer déplacerait le démon sous un autre compte,
  et avec lui les conteneurs, les volumes et les réseaux du locataire — sa
  production, sans qu'il l'ait demandé. Une preuve compte les commandes : un refus
  ne touche pas la cellule. Le refus joue dans les deux sens, et redemander le
  **même** mode reste idempotent — les confondre rendrait un second amorçage
  impossible.
- `enable-linger` n'est pas une précaution : sans lui le démon meurt à la fin de
  la session du compte, ce qui donnerait une cellule qui marche jusqu'au premier
  redémarrage — et cela ne se verrait qu'alors.
- L'option **énonce ses trois coûts** au lieu de les vendre, et une preuve garde
  qu'aucun argument de vente ne s'y glisse. Le mode est une **observation** rendue
  par le relevé, et il figure au journal même quand rien n'a été fait.
- **Preuves** : 30 de `sparkd` propres à l'unité, 53 de composant.

- **Reste à livrer, et c'est pourquoi l'unité n'est pas `[x]`** :
  1. ~~les deux parcours du rootless et la capture~~ — **fait le 2026-08-20**.
     Exécutés en ciblé, un par un, plutôt qu'en campagne complète. Le premier
     était **rouge** et a trouvé un défaut réel : le compte rendu de l'amorçage
     reconstruit ses lignes champ par champ et perdait le `mode` que le relevé
     portait. Les trente preuves d'unité ne pouvaient pas le voir — elles
     interrogeaient le relevé, pas le compte rendu. Corrigé en `4c88a97` avec sa
     preuve. Capture `89-amorcage-rootless.png` produite et observée ;
  2. le mode rootless **éprouvé sur une pile qui le supporte**, que la DoD
     demande. Le doublon représente l'effet des scripts, pas le comportement d'un
     vrai démon rootless ;
  3. la preuve qu'un amorçage rend une cellule **réellement** joignable et
     capable de `docker compose up` : elle exige une Forge réelle avec Incus, et
     c'est la même limite qu'au §39.7.

**Reprise réelle du 2026-08-21.** Le paquet courant `c5bff4e` est posé sur la
Forge `51.158.54.202` (préflight 13/13), puis l'amorçage idempotent de
`briefing-e2e` rend Docker **rootless**, Docker CE et Compose installés : le
démon utilisateur et son socket répondent réellement. Le briefing réel porte
le contexte `spark-docker` et son gabarit de socket. La console a été corrigée
pour choisir ce socket pour la lecture, les gestes et les terminaux de
conteneur; la comparaison visuelle garde `helo` lisible sur Docker enraciné.

Une pile Compose réelle sous `spark-docker` a joint `rootless-e2e-web-1` à son
réseau privé et répondu `HTTP 200` sur `10.77.0.16:18080`; elle a ensuite été
retirée (conteneur et réseau absents, port fermé). Cette preuve directe par
`incus exec` établissait le démon, Compose et le réseau rootless, **pas** le
parcours agent partant du seul briefing. Ce dernier est fait — voir la preuve en
tête d'unité.
La campagne est rejouée le 2026-08-22, par ses étapes pour laisser le harnais E2E
fermer proprement sa pile : `sparkd-test` (1 017 verts, plus de gel TestClient),
contrat, 891 tests de packages, 8 gestes, 84 parcours E2E et 7 vérifications du
manuel sont verts; la build l'est aussi. Deux écarts ont été trouvés puis corrigés
par cette ligne de base : la reprise rootless omettait `systemd-container`, et
deux preuves E2E comparaient l'audit au nom mutable du Spark au lieu de son ID
immuable.

### [x] SPK-55 · Durcir la Forge : ce que l'audit du 2026-08-20 a trouvé

**Arbitrage du responsable, 2026-09-14 : l'installation PREND le réseau en
charge.** Motif : une règle qui ne vit que dans un runbook dérive. La voie « le
préflight la pose lui-même » est écartée — un contrôle qui répare n'est plus un
contrôle.

**Et en relisant le code pour l'y ajouter, on a trouvé qu'elle y était déjà, et
qu'elle avait DÉJÀ été posée par l'installation sur la Forge réelle.** Le
backlog affirmait le contraire parce qu'il regardait `scripts/install-serveur.sh`,
qui n'est qu'un relais local pour un développeur. Le véritable installateur est
`forge_install.phase_foundation`, et le relevé du 2026-09-14 le prouve :

```
/etc/sparkd/firewall.nft          -rw-r--r-- root root 383  Aug 30 22:01
spark-firewall.service            enabled
nft list tables                   table inet incus
                                  table inet spark_filter
incus network get … input_policy  drop
```

**`Aug 30 22:01` est l'heure de l'installation**, et `spark_filter` est la table
que la phase écrit — jamais celle d'Incus. La règle n'a donc pas été posée par
OP-11 à la main : elle l'a été par l'installation, et elle a survécu au
redémarrage du 2026-09-14 (`NET-REMONTEE` en « ok » au retour).

**Les quatre sens de la DoD, mesurés le 2026-09-14** — car la moitié qui manque
d'ordinaire est celle du produit lui-même :

| Depuis | Vers | Attendu | Mesuré |
|---|---|---|---|
| un Spark | `10.77.0.1:22` (le `sshd` de la Forge) | refusé | **refusé** |
| un Spark | `10.77.0.1:9876` (`sparkd`) | refusé | **refusé** |
| un Spark | DNS, puis HTTPS sortant | intacts | **intacts** |
| la Forge | `:22` d'un Spark | doit marcher | **marche** |

Le durcissement ne casse donc pas ce qu'il protège, dans les deux sens.

Audit mené sur la Forge réelle pendant la mise en place de `helo`. La posture est
bonne sur l'essentiel — seuls `22`, `80`, `443` répondent depuis l'extérieur,
`sparkd` et l'API d'administration de Caddy sont sur la boucle locale, l'API
d'Incus n'est exposée qu'en socket unix, `sshd` refuse les mots de passe, aucun
correctif de sécurité n'est en attente. Trois points restent.

- **Un Spark atteint le `sshd` de la Forge.** Mesuré depuis `helo` :
  `10.77.0.1:9876` et `10.77.0.1:2019` sont injoignables — c'est la propriété
  attendue —, mais `10.77.0.1:22` **répond**. Le chemin d'accès du produit va de
  la Forge vers le Spark, jamais l'inverse : un locataire compromis n'a aucune
  raison d'atteindre le service qui l'héberge. La chaîne `input` du bridge est en
  `policy accept`.
- **Aucun pare-feu par défaut.** `ufw` est inactif : ce qui n'est pas joignable ne
  l'est que parce que rien ne s'y lie. Le jour où un service se lie à `0.0.0.0`,
  il est public sans que personne ne l'ait décidé.
- **`sparkd` tourne en `root`**, avec `ProtectSystem=strict`, `PrivateTmp` et
  `NoNewPrivileges`. C'est défendable — il repondère `spark.slice` et parle à la
  socket d'Incus — mais ce doit être une décision écrite, pas un héritage.
  `X11Forwarding` reste par ailleurs à `yes` sans usage.
- Spécification à produire par l'unité : section de durcissement du DAT et
  contrôles ajoutés au préflight, pour que la posture soit **vérifiée** et non
  constatée une fois.
- DoD : un contrôle de préflight échoue si un Spark atteint un port de la Forge
  autre que ceux dont il a besoin ; la règle est posée par l'installation, pas à
  la main ; un test prouve qu'un Spark garde son DNS et sa sortie internet après
  durcissement — le durcissement ne doit pas casser ce qu'il protège.

**Spécifiée et commencée le 2026-08-21** — `docs/DAT.md` §48, écrit et committé
avant la première ligne de code.

- **Deux contrôles neufs au préflight** : `NET-REMONTEE` — l'entrée du bridge
  privé n'accepte pas tout, et le port 22 de la Forge n'est pas atteignable
  depuis le réseau des Sparks — et `SSH-X11`.
- **Le remède ouvre le DNS AVANT de fermer le reste**, et une preuve garde cet
  ordre : inversé, la règle qui tombe en premier ferme tout et chaque Spark
  devient muet. Le durcissement ne doit pas casser ce qu'il protège.
- **Un quatrième état de verdict**, `AVERTISSEMENT`, non bloquant. `X11Forwarding`
  ouvert n'est pas une faille : refuser l'installation d'une Forge pour cela
  serait disproportionné, et un préflight qui échoue pour un détail apprend à
  passer outre ses échecs. Le rendu le compte à part — « signalé » n'est ni
  « bloquant » ni « non mesuré ».
- **`sparkd` en `root` est ASSUMÉ et écrit** (§48.2), et `ufw` est **écarté**
  (§48.3) : deux jeux de règles qui se recouvrent, et le jour où l'un bloque ce
  que l'autre autorise, personne ne sait lequel a tranché.
- **OP-11 et OP-12** portent la marche à suivre. OP-11 nomme l'écart le plus
  dangereux : les règles `nft` sont VOLATILES, et le préflight lirait toujours
  « drop » dans la configuration d'Incus après un redémarrage qui les a perdues.
- **Preuves** : 9, dont l'ordre du remède et le comptage séparé des
  avertissements. 836 preuves Python au total.

**APPLIQUE sur la Forge de validation le 2026-08-21**, sur instruction explicite
du responsable. OP-11 et OP-12 sont posees et persistees ; le preflight rend
**12 controles, 0 bloquant, 0 signale**.

- **Le durcissement ne casse pas ce qu'il protege** — c'est la verification qui
  comptait, et elle est faite DEPUIS un Spark : `10.77.0.1:22` est refuse la ou
  il repondait, tandis que le DNS resout et que la sortie HTTPS rend 200.
- **TROIS omissions de la recette, trouvees en l'appliquant** : la table
  `inet filter` n'existait pas ; le **DHCP** devait etre accepte, faute de quoi
  un Spark perd son adresse au bail suivant — une panne differee, donc pire ; et
  l'**ICMP utile** aussi, sans quoi la decouverte de MTU casse en silence.
- **Un piege de persistance, evite** : le `/etc/nftables.conf` d'Ubuntu commence
  par `flush ruleset`, ce qui aurait efface la table d'Incus au premier
  redemarrage — NAT, DNS et DHCP de tous les Sparks. Le fichier pose ne flushe
  que sa propre table.

**Relevé renouvelé le 2026-08-22.** Le service réellement actif emploie
`/opt/sparkd/venv/bin/python`, jamais le Python système ; le préflight lancé par
ce venv rend **13 contrôles, 0 bloquant, 0 signalé, 0 inconnu**. `NET-REMONTEE`
est `ok` (`drop`), `SSH-X11` est `ok`, et les règles persistées conservent les
connexions établies, DNS, DHCP et ICMP utile avant le `drop`. Les procédures
opérationnelles et le message post-restauration ont été alignés sur cet
interpréteur empaqueté : `python3 -m sparkd.preflight` aurait échoué sur la Forge
réelle.

- **Ce point n'a plus lieu d'être**, et il était faux : il affirmait que la règle
  n'est pas posée par l'installation, en regardant le mauvais script. Le §48.2 bis
  décrit désormais le mécanisme réel, et le relevé ci-dessus le prouve sur la
  Forge.

### [x] SPK-56 · L'écran nomme, le manuel explique — et le manuel devient joignable

Constat du responsable, 2026-08-20 : l'écran de la Forge portait des paragraphes
entiers — pourquoi le disque n'est pas surengageable, ce que ZFS reprend sous les
Sparks, ce qu'une marge de métadonnées évite. Vérifié : **le manuel M4 disait déjà
les trois**, mot pour mot en substance. L'écran dupliquait donc une explication
qu'il ne pouvait que faire diverger.

- Spécification : `docs/DESIGN_SYSTEM.md` **§1.5 bis** (la règle), §1.4 (pas de
  commande morte) · `docs/DAT.md` §27, §30 · `docs/manuel/M4`, `M12`.
- **Livré et vérifié le 2026-08-20** :
  - écran de la Forge et écran du journal allégés — le fait, l'unité, le réglage
    qui la commande et la mesure vive restent ; le raisonnement part au manuel ;
  - le manuel est **servi depuis `docs/manuel/`**, sa source unique, par trois
    routes de l'hôte console, et devient une destination de premier degré ;
  - rendu Markdown restreint à ce que le manuel emploie, sans dépendance ;
  - 10 tests de composant, 7 tests d'hôte, 479 tests de console verts.
- Ce qui a **failli** être introduit et ne l'a pas été : un renvoi « Manuel M4 »
  qui ne mène nulle part. C'est le §1.4 — une commande morte — et c'est pourquoi
  le manuel est servi dans le même changement que l'allègement.
**Clos le 2026-08-20 : le balayage, la vérification visuelle et la relecture du
manuel.**

- **Quatre paragraphes retirés**, chaque fois après avoir VÉRIFIÉ que le manuel
  les portait : le droit d'ordonnancement (Ressources → M5), le geste accidentel
  (Protection → M8), l'argumentation des trois coûts du rootless et le
  « pourquoi » de l'amorçage (→ M6), le développement sur le catalogue (→ M5).
  Pour ce dernier le manuel ne disait rien : **le chapitre a été écrit d'abord**.
- **La limite du §1.5 bis, posée** : il vise le raisonnement de fond, et ne prime
  pas sur le §6.23 — une confirmation doit NOMMER sa conséquence. Les trois
  conséquences du rootless restent donc à l'écran ; seule leur argumentation
  part. Deux preuves l'ont imposé, et le motif est écrit dans les fichiers.
- **La vérification visuelle a trouvé ce qu'elle seule pouvait trouver** : le
  manuel n'avait aucune capture, et sur 390 px `#/manuel/M5` montrait douze liens
  avant le chapitre demandé. Empilés, le chapitre passe désormais avant le
  sommaire.
- **Garde durable** : `apps/webui/src/styles/renvois.test.js` exige que chaque
  renvoi `#/manuel/Mx` désigne un chapitre présent, et que tout écran ayant
  délégué porte un renvoi. Un renvoi mort est une commande morte (§1.4).
- **M4 et M12 relus** : ils portent bien le surengagement, la marge de
  métadonnées, `zfs_arc_max` et la chaîne d'intégrité que les écrans ont cessé
  d'expliquer.
- **Preuves** : 772 de console dont 58 du détail, 86 de l'administration, 25 du
  catalogue et des renvois. Captures `107-` à `110-` observées, plus
  `14-detail-mobile` refaite. Campagne complète verte.

### [x] SPK-57 · Redimensionner un Spark existant

**Trou constaté le 2026-08-20, sur question du responsable.** Le produit crée et
supprime ; il ne sait pas **ajuster**. Relevé du contrat servi par la Forge
réelle : aucune route ne modifie les quotas — ni `PATCH /v1/sparks/{name}`, ni
équivalent. Les seules écritures sont le cycle de vie, la protection, les
instantanés et les clés.

Aujourd'hui, agrandir un Spark suppose de le supprimer et de le recréer : on perd
la cellule, ses images Docker, ses volumes et sa configuration. Pour un produit
dont l'unité **est** une cellule à quota, c'est le geste d'exploitation le plus
courant qui manque.

Le comble est déjà écrit ailleurs : SPK-30 existe pour qu'un Spark saturé reste
**reconfigurable** (§8.7) — une propriété au service d'un geste qui n'a jamais
été spécifié.

- Spécification à produire : section du DAT, `docs/SCHEMA.md` si le registre doit
  garder une trace des redimensionnements, manuel M8.
- Portée : modifier mémoire, plafond et réservation CPU, débit réseau, taille de
  disque, et le **mode CPU** ; l'admission control rejoué sur le **delta**, pas
  sur la demande entière ; le registre écrit avant Incus (§14.2) ; refus chiffré
  comme à la création (§7.7) ; journal d'audit ; geste refusé sur un Spark protégé
  (§35.2).
- Ce que l'unité doit **mesurer avant de promettre**, chaque cas séparément :
  - à chaud ou non — le cpuset se reconfigure à chaud (§13), la mémoire aussi ;
    le disque et le mode CPU restent à établir ;
  - **rétrécir** n'est pas agrandir : réduire la mémoire sous l'usage courant
    invite l'OOM killer, réduire un disque sous ce qu'il contient est un refus, et
    passer de `dedicated` à `shared` rend des cœurs qu'il faut redistribuer
    (§7.4 bis) puis repondérer (§32.2) ;
  - un Spark **arrêté** et un Spark **en marche** ne se redimensionnent pas de la
    même façon : dire lequel exige un redémarrage, et le dire à l'écran avant
    d'agir, pas après.
- DoD : tests d'unité des refus, dont chaque rétrécissement impossible nommé ;
  test d'intégration prouvant que l'admission compte le **delta** ; preuve sur la
  Forge réelle qu'un agrandissement à chaud est appliqué et **mesurable dans la
  cellule** — un quota changé au registre mais pas dans le noyau serait le pire
  des cas ; parcours E2E depuis le parcours canonique ; manuel M8 et captures.

**Spécifiée et commencée le 2026-08-21** — `docs/DAT.md` §49, écrit et committé
avant la première ligne de code.

- **Le point qui décide de tout est livré et prouvé** : l'admission compte le
  DELTA. `pools(connection, sauf=<id>)` et `admit(..., sauf=<id>)` **rendent** au
  pool le Spark visé avant d'évaluer sa nouvelle demande.
- **« Rendre d'abord, admettre ensuite » et NON « admettre le delta »**, et le
  motif est écrit au §49.1 : soustraire ferait lire « il manque 2 Gio sur une
  demande de 2 Gio » à qui en demande 8 — un message exact sur des chiffres faux
  est pire qu'un message absent. Une preuve garde que le refus porte les chiffres
  SAISIS.
- **Rétrécir ne peut jamais manquer de place** : sans l'exclusion, une Forge
  saturée refuserait de rendre de la mémoire. Prouvé.
- **Les cœurs DÉDIÉS suivent la même règle**, et c'est là qu'elle compte le plus :
  passer de `dedicated` à `shared` rend des cœurs physiques, donc augmente la
  capacité du pool partagé. Prouvé sur la capacité, pas seulement sur l'alloué.
- **Preuves** : 7, dont celle qui montre le défaut évité — la même demande est
  REFUSÉE sans exclusion et admise avec. 843 preuves Python au total.

**Le geste est livré côté serveur le 2026-08-21.**

- **`PATCH /v1/sparks/{name}`** ajuste mémoire, réservation et plafond CPU, mode
  CPU, débit réseau et taille de disque. Le nom, l'image et l'adresse privée sont
  refusés : ce sont des identités, pas des quotas (§49.2).
- **Le registre d'abord, Incus ensuite** (§49.2, §14.2), dans une transaction qui
  couvre l'admission et l'écriture.
- **Trois refus, et ils ne se confondent PAS** : `423 Locked` sur un Spark
  protégé — le code que le produit emploie déjà, en inventer un second ferait
  traiter le même refus de deux façons dans la console ; `409 admission_refused`,
  chiffré comme à la création ; `409 shrink_refused`, qui dit « ce que vous
  voulez retirer est UTILISÉ » et non « il n'y a pas la place ». Les mélanger
  enverrait l'exploitant libérer de la place sur la Forge alors que le problème
  est dans la cellule (§49.3).
- **Un Spark en état transitoire est refusé** (§49.5) : un quota écrit pendant
  une transition le serait sur un état qui n'existe déjà plus.
- **L'usage de la cellule est RELEVÉ avant d'agir**, et son absence est une
  RÉPONSE, pas une panne : sans mesure, les refus de rétrécissement ne sont
  simplement pas prononcés, et le code le dit au lieu d'inventer une occupation.
- **Preuves** : 18 — 7 de l'admission, 11 du service et de la route, dont celle
  qui montre le point de l'unité : une demande de 7 Gio est REFUSÉE à la création
  et ADMISE en redimensionnement, puisque le Spark rend ses 6. 861 preuves Python
  au total.

**La cellule reçoit le quota, le 2026-08-21.** La seconde moitié du §49.2 est
livrée : après le registre, la route pose les nouvelles limites sur la cellule.

- **Un champ `applied`, à TROIS valeurs qui ne se confondent pas** (§14.6) :
  `true` — registre et noyau disent la même chose ; `false` avec `apply_error` —
  le quota est **promis**, pas en vigueur ; `null` — il n'y avait rien à poser,
  le Spark n'a pas de cellule, et ce n'est pas un échec.
- **Un échec de pose ne défait PAS le registre**, et le §49.2 dit pourquoi :
  annuler ferait perdre l'admission déjà accordée et rouvrirait la course que la
  transaction du §14.2 vient de fermer. Entre surestimer et sous-estimer
  l'occupation, le produit surestime — c'est déjà la règle de la création.
- **Mais l'écart ne se tait pas** : c'est exactement le pire des cas que la DoD
  de cette unité nomme, « un quota changé au registre mais pas dans le noyau ».
- **Preuves** : 3 de plus, dont l'échec de pose éprouvé sur un client Incus qui
  refuse. 864 preuves Python au total.

**L'écran s'ouvre, le 2026-08-21.** La section *Ressources* de la fenêtre d'un
Spark porte sa commande — « Modifier les quotas » — et ouvre une modale dont le
sujet est cette section (`DESIGN_SYSTEM.md` §6.27).

- **Le disque ANNONCE son redémarrage avant qu'on agisse** (§49.4) : tant que la
  prise à chaud n'est pas mesurée sur une Forge réelle, l'écran promet moins que
  ce qu'il fait. L'inverse coupe un service en production.
- **La modale prépare au refus qu'elle peut recevoir** : elle dit que ce qu'on
  retire doit être libre, ce qui distingue à l'avance « il n'y a pas la place »
  de « ce que vous voulez retirer est utilisé » (§49.3).
- **Un Spark protégé garde la commande, DÉSACTIVÉE, avec sa raison** (§9.9) : la
  faire disparaître ferait croire que le produit ne sait pas redimensionner.
- **Preuves** : 7 de composant. 821 preuves de console au total.

**Le geste est ATTEIGNABLE au clavier, le 2026-08-21.** La modale est câblée :
elle s'ouvre pré-remplie des valeurs du Spark affiché, envoie le `PATCH`, et rend
le refus DANS la modale sans effacer la saisie (§6.27).

- **Deux parcours E2E**, depuis le parcours canonique et au clavier : le
  redimensionnement qui aboutit — l'effet est constaté côté Forge, et le Spark
  **existe toujours** —, et le refus qui reste dans la modale avec sa saisie.
- **Ce que les parcours ont MESURÉ, et qui vaut d'être écrit** : rétrécir la
  mémoire d'un Spark EN MARCHE est refusé, et c'est le produit qui a raison
  (§49.3). Le parcours vise donc le disque d'un Spark ARRÊTÉ, et d'assez loin
  au-dessus de son occupation : rendre du disque ne peut jamais manquer de
  place.
- **Preuves** : 2 parcours E2E. 821 preuves de console.

**Captures et manuel, le 2026-08-21.** Trois captures observées —
`52-quotas-commande.png`, `53-quotas-modale.png`, `54-quotas-mobile.png` : la
commande dans sa section, la modale pré-remplie avec son annonce de redémarrage,
et la même sous 768 px où elle occupe l'écran sans changer de contrat (§6.27).
Le manuel M8 porte le geste, ses deux familles de refus et ce qui n'est pas
encore possible.

**Le mode CPU se change depuis l'écran, le 2026-08-21.** La modale porte un
sélecteur des quatre modes, et **les champs qui suivent dépendent de lui** —
réservation en partagé, plafond en plafonné, cœurs en dédié. Laisser saisir des
valeurs que le produit ignorera serait un contrôle mort (§1.4).

- **Les réglages de l'ancien mode ne SURVIVENT pas** : une réservation sur un
  Spark plafonné serait une valeur que rien n'emploie, et que le prochain lecteur
  croirait vraie. Prouvé côté registre par le parcours.
- **Le mode annonce son redémarrage** avant qu'on agisse, comme le disque (§49.4).
- **La table des modes est importée**, jamais recopiée (§12.5) — une seconde
  copie finirait par proposer un mode que le runtime ne connaît pas.
- **Preuves** : 4 de composant, 1 parcours E2E qui va du clavier au registre.
  825 preuves de console.

**Le refus du DISQUE devient atteignable, le 2026-08-21.** La route relevait la
seule mémoire : le refus du §49.3 sur le disque était prouvé au service et ne se
prononçait jamais en production. Un refus inatteignable ne protège personne.

- **Deux grandeurs, deux conditions**, et la dissymétrie est écrite au §49.3
  avant d'être codée : la **mémoire** n'est relevée que sur une cellule EN
  MARCHE — une cellule arrêtée n'en occupe aucune, et refuser sur un chiffre
  périmé interdirait un rétrécissement légitime ; le **disque** est relevé quel
  que soit l'état, parce qu'un Spark arrêté occupe toujours son jeu de données.
- **L'occupation compte les INSTANTANÉS**, et c'est la bonne quantité : le quota
  porte sur le jeu de données entier. Se fonder sur les seuls fichiers vivants
  laisserait poser un quota que le pool ne peut pas honorer.
- **Le runtime muet ne refuse rien** : l'absence de mesure reste une réponse,
  jamais une occupation inventée (§31.2).
- **Preuves** : 3 de route — le refus prononcé avec son occupation mesurée, la
  dissymétrie éprouvée sur un même Spark arrêté, le runtime muet qui laisse
  passer. 867 preuves Python. 1 parcours E2E : le refus arrive dans la modale et
  ne dit PAS « capacité insuffisante ». Capture `55-quotas-refus-disque.png`
  observée.

**CLOSE le 2026-08-21, sur la Forge de validation réelle**, sur instruction
explicite du responsable. Les trois mesures qui manquaient sont faites, et l'une
d'elles a trouvé un DÉFAUT :

- **le disque prend à chaud** : 10 → 12 Gio, la cellule voit la nouvelle taille
  sans redémarrer (`df` rend 13161594880) ; le rétrécissement aussi ;
- **le mode CPU prend à chaud** : `shared` → `capped` pose
  `cpu.max = 50000 100000` dans le cgroup du NOYAU, et le retour rend `max` ;
- **une instance ARRÊTÉE rend bien `disk.root.usage`** — 598029312 octets sur
  `helo` — là où `memory.usage` tombe à zéro. Le refus du §49.3 est donc
  atteignable sur un Spark arrêté, et il a été éprouvé sur la Forge : le refus
  porte le chiffre mesuré et le registre reste intact ;
- **DÉFAUT TROUVÉ ET CORRIGÉ** : la route rendait `applied: true` sans rien
  poser. La taille du disque vit dans le **device** `root`, pas dans la
  configuration de l'instance. C'était le pire des cas que la DoD de l'unité
  nomme — « un quota changé au registre mais pas dans le noyau » —, aggravé par
  un `applied` qui affirmait le contraire. Corrigé, avec la preuve qui regarde le
  device (§49.4 bis).

**Conséquence portée jusqu'à l'écran** : la modale annonçait « exige un
redémarrage » pour le disque et le mode CPU. La mesure l'a démenti ; l'annonce
est retirée de l'écran, du manuel M8, et les preuves qui la gardaient ont été
RÉVISÉES en expliquant pourquoi dans le fichier.

### [x] SPK-58 · Variables d'environnement et secrets d'un Spark

> **Révisée par SPK-64 le 2026-08-21.** Cette unité a livré ce que le §43.6
> demandait alors : un héritage **automatique** de toute entrée de la Forge par
> tous ses Sparks. Le responsable a relevé que cela dépose un secret en clair
> dans des cellules qui n'en ont aucun usage. Le modèle devient une **sélection**,
> et SPK-64 porte le changement. Ce qui est écrit ci-dessous reste le récit exact
> de ce qui a été livré et prouvé.

Le locataire fait tourner une pile Compose ; le produit n'a aucun moyen de lui
passer une valeur. Aujourd'hui, une adresse de relais SMTP ou un jeton d'API se
saisit à la main dans la cellule, par SSH, sans trace et sans état voulu.

**Faisable, et par un mécanisme déjà mesuré** : `push_file` écrit dans la cellule
et sert déjà `authorized_keys` depuis SPK-11. Rien de neuf n'est à inventer côté
transport.

- **Mesuré avant d'écrire la story** (§43.0, six essais sur la Forge réelle) : un
  conteneur n'hérite jamais de l'environnement ambiant ; `.env` et le shell ne
  servent que si le compose **nomme** la variable ; `env_file:` est la seule voie
  qui porte tout un jeu sans énumérer les noms ; et `/etc/profile.d` échoue pour
  tout ce que systemd démarre — donc au redémarrage.
- Spécification : `docs/DAT.md` **§43** · `docs/SCHEMA.md` (migration due) ·
  `docs/DESIGN_SYSTEM.md` §5.4, §6.27, §14.6 · manuel M6 et M8.
- Portée : jeu de variables **de la Forge** et jeu **du Spark** qui le surcharge
  nom par nom (§43.6) ; fichier unique `/etc/spark/env` en `root:root 0600`,
  réécrit **en entier** depuis l'état voulu, réappliqué à la création, au
  changement et **après restauration d'instantané** ; onglet *Environnement* dans
  la fenêtre du Spark, avec une section par niveau et une modale par section ;
  audit du geste **sans jamais la valeur**.
- **Ce qui décide de l'unité, et qui n'est pas le transport** : un secret l'est
  parce qu'on le **déclare**, jamais parce que son nom en a l'air. Mesuré sur le
  filtre du §21.2 : il caviarde `STRIPE_API_KEY` et `SMTP_PASSWORD`, et laisse
  passer `DATABASE_URL` — qui porte un mot de passe neuf fois sur dix. Une entrée
  déclarée secrète n'est plus jamais rendue par l'API, ni réaffichée, ni
  journalisée : l'écran n'en montre que le **nom**, une **empreinte** et la date
  du dernier changement, ce qui suffit à comparer deux Sparks sans rien révéler.
- **Arbitrage rendu le 2026-08-20 : clé sur la Forge** (§43.5). L'unité n'est plus
  bloquée. Conséquence à porter jusqu'au manuel : `sparkd` déchiffre, et la valeur
  est **en clair dans la cellule** — elle doit l'être, `docker compose` ne
  déchiffre rien. Le chiffrement au repos achète **une** chose : une copie du seul
  fichier de registre ne livre plus les secrets. Rien contre `root`.
- **Deux fichiers, pas un** (§43.5.2), et c'est le point que la mesure a imposé :
  `/run` est un **tmpfs** dans la cellule, donc un secret qui y vit n'entre dans
  **aucun instantané**. Avec les secrets dans le fichier persistant, restaurer un
  instantané ancien **ressusciterait un secret révoqué**, en silence, pendant que
  le registre le croirait remplacé. Les secrets vont donc dans
  `/run/spark/secrets`, réécrit à chaque `start` comme `authorized_keys`.
- Ce que l'unité ne fera pas, et qui doit rester écrit : elle ne redémarre pas la
  pile du locataire (§1), elle ne porte pas de **fichiers** — certificats, clés de
  service —, et elle ne protège de personne qui détient `root` sur la Forge
  (§43.4). Le manuel devra le dire aussi clairement que le DAT.
- DoD : un test prouve qu'une valeur déclarée secrète **n'apparaît nulle part** —
  ni réponse d'API, ni journal, ni aperçu, ni export — en la cherchant
  explicitement dans chacun ; un test prouve que le fichier est réécrit en entier
  et qu'un retrait retire ; un test prouve la réapplication **après restauration
  d'instantané**, là où l'ancien fichier revient ; un test d'API prouve le refus
  sur un Spark protégé ; un parcours E2E depuis le parcours canonique pose une
  variable héritée, la surcharge sur un Spark, et lit d'où vient chaque valeur ;
  preuve sur la Forge réelle qu'un `docker compose` du locataire consomme
  effectivement le fichier — déjà obtenue en instruisant l'unité (§43.0, essai F),
  à refaire sur le fichier que le produit écrit ;
  un test prouve qu'une variable **ajoutée après coup** arrive sans que le
  fichier de composition soit retouché, ce qui est la raison d'être de
  `env_file:` ; un test prouve qu'un **instantané ne capture aucun secret**, et
  qu'une restauration ne ressuscite donc pas une valeur révoquée — c'est la
  preuve qui justifie le second fichier ; un test prouve que le fichier volatil
  est **reposé au démarrage** de la cellule ; manuel M6/M8 et
  seed mis à jour.

### [x] SPK-59 · Les quotas se règlent au curseur

**Demande du responsable, 2026-08-20.** Les quotas de l'écran de création se
saisissent au clavier, chiffre par chiffre, alors que ce sont des valeurs bornées
dont on cherche un ordre de grandeur bien plus souvent qu'une valeur exacte. Un
curseur montre la plage en même temps que la valeur ; une saisie ne montre que ce
qu'on y a tapé.

La préférence n'est pas absolue et ne doit pas le devenir : elle ne vaut que
lorsque les bornes sont connues, qu'un pas traverse la plage en un nombre de crans
manipulables, et que ce pas ne détruit pas la granularité que la valeur signifie.

- Spécification : `docs/DESIGN_SYSTEM.md` **§6.9 bis** (la règle générale et ses
  trois conditions) · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-07** (son application
  ici) · `docs/DAT.md` §25.1, §25.3 · `docs/manuel/M5`.
- Portée : les six quotas de l'écran de création — réservation CPU, plafond CPU,
  cœurs, mémoire, disque, débit. Rien d'autre ne change de forme ; les **ports**
  restent des saisies, et c'est le contre-exemple qui fixe la règle.
- **Ce qui décide de l'unité** : la borne haute est la **capacité totale de la
  Forge**, jamais le disponible. Borner sur le disponible ferait décider l'écran
  à la place de `sparkd` (§25.1) et rendrait le refus d'admission inatteignable
  depuis le parcours canonique.
- Repli obligatoire : capacité inconnue, ou plage impossible à parcourir sans
  perdre la granularité métier — le champ redevient une **saisie numérique**, et
  l'écran ne s'en cache pas.
- DoD : tests de composant sur les deux branches — curseur et repli — et sur le
  calcul des bornes ; parcours E2E qui règle un quota **au clavier** depuis le
  parcours canonique et obtient le refus réel du serveur ; captures observées aux
  trois formats ; manuel M5 et design system mis à jour dans le même changement.
- **Clos le 2026-08-20.** Livré et vérifié :
  - règle générale au `docs/DESIGN_SYSTEM.md` **§6.9 bis**, application au
    **SPK-DS-07**, raisonnement de la borne au `docs/DAT.md` **§25.4** ;
  - **585 tests de console verts**, dont 20 propres à l'unité : borne prise sur la
    capacité et non sur le disponible, cœurs bornés par les cœurs physiques,
    repli en saisie quand la capacité manque, repli quand la plage dépasse les
    crans atteignables, seuil de crans calculé et non déclaré, valeur en clair et
    `aria-valuetext`, deux bornes écrites, borne basse qui ne produit jamais une
    valeur refusée, libellé qui ne porte l'unité que pour la saisie ;
  - **deux garde-fous de non-application** : un port de connexion et un port
    publié doivent rester des saisies. Ce sont eux qui empêcheront la préférence
    de déborder sur ce qu'elle ne doit pas toucher ;
  - **50 parcours E2E verts**, dont REFUS 1 réécrit : il pousse le curseur de
    mémoire à sa borne haute **au clavier** (`Fin`), vérifie que la demande
    dépasse le disponible relevé chez `sparkd`, constate que le bouton n'est
    jamais désactivé avant l'envoi, et obtient le refus réel du serveur ;
  - **captures observées** à 1440, 1024, 768 et 390 px, plus l'état de repli
    (`19b-creation-sans-capacite.png`) : aucun débordement horizontal, la valeur
    et les bornes tiennent à 390 px ;
  - illustrations du manuel `m5-formulaire` et `m5-refus` refaites depuis
    l'application, et observées.
- **Mesure qui vaut d'être retenue** : sur la pile de validation, le pool mémoire
  est de 5,4 Gio et le pool disque de 192 Gio — les deux passent au curseur. Sur
  la Forge réelle, dont les deux disques de 6 To donnent plus de 5 000 Gio, le
  disque **retombe en saisie** par la condition 3. La règle sépare donc bien les
  deux cas sur du matériel réel, sans qu'on ait eu à écrire d'exception.
- **Corrigé dans le même changement, parce que le curseur le rendait intenable** :
  l'avertissement de capacité ne se rafraîchissait jamais pendant la saisie —
  seul un changement de mode CPU provoquait un repeint. La capture 17 d'avant
  cette unité le montre : 64 Gio demandés, 64 Gio libres annoncés, aucun mot. Il
  se rafraîchit maintenant sans repeindre le formulaire, ce qui arracherait la
  poignée en cours de glissement.
- **Défaut voisin alors non corrigé** : **INC-08** — l'erreur d'un champ survit
  à sa correction jusqu'à la soumission suivante. Antérieur à cette unité,
  mesuré sur la capture d'avant ; sa décision est désormais consignée dans
  `docs/JOURNAL.md` (2026-08-21).
- **Amendement du responsable, 2026-08-20, livré le même jour** : la mémoire se
  règle par pas de **256 Mio** et non de 1 Gio. Le gibioctet rendait inatteignables
  les 512 Mio que le seed emploie, et n'offrait que cinq crans sur le pool de 5,4
  Gio de la pile de validation. Deux suites : un format **exact** pour la mémoire,
  `formatOctetsExact` (`formatBytes` rendait « 1,3 Gio » pour 1,25 et « 10 Gio »
  pour 10,25, soit trois crans sur quatre invisibles), et la règle du §6.9 bis
  complétée — la valeur affichée doit être exacte sur la grille du curseur, sans
  quoi c'est le pas qui est mauvais. Détail au `docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-07.
- **Preuve de l'amendement, close le 2026-08-20** : **599 tests de console
  verts** ; captures 15 à 19b et illustrations M5 refaites **et observées après**
  le changement — sur la pile de validation, le curseur de mémoire passe de cinq
  crans à vingt, de 256 Mio à 5,25 Gio ; parcours **`REFUS 1` vert**, seul
  parcours que l'amendement touche, rejoué **isolément** et non par la campagne
  complète (voir le motif ci-dessous). Il pousse le curseur à sa borne haute au
  clavier, vérifie que la demande dépasse le disponible relevé chez `sparkd`, et
  obtient le refus réel.
- **Motif de l'arrêt, et il vaut d'être écrit** : les campagnes E2E ont **saturé
  la mémoire de la machine** et l'ont fait tomber quatre fois. Deux commandes se
  sont terminées en code **137**, un `SIGKILL` — signature du tueur de mémoire.
  `make e2e` monte cinquante fois une pile complète — `sparkd`, hôte console et
  Chromium — et trois sessions en lançaient en parallèle sur le même hôte WSL2.
  La contention avait déjà été mesurée le même jour comme cause de rouges
  erratiques ; la conclusion qu'elle pouvait aussi tuer l'hôte n'en avait pas été
  tirée.
- **Règle qui en sort, et qui dépasse cette unité** : pour éprouver UN parcours,
  `node --test --test-concurrency=1 --test-name-pattern="<nom exact>"` monte
  **une** pile au lieu de cinquante et rend en 2,5 s. La campagne complète reste
  la preuve de non-régression de l'ensemble, mais elle n'est pas l'outil d'une
  vérification ciblée, et elle ne doit pas tourner sur un hôte partagé sans que
  les autres sessions aient confirmé qu'elles ne lancent rien. Portée le
  2026-08-20 dans `docs/AGENT_RUNBOOK.md` §F, avec le chiffre qui la rend non
  négociable : la VM de développement dispose de **7,5 Gio**, pas de la mémoire
  de la machine hôte.
- **Amendement du responsable, 2026-09-02, livré le même jour** : la réservation
  et le plafond CPU se règlent par pas de **0,25 CPU**, borne basse comprise, et
  non plus de 0,05. Motif : 0,25 CPU est la plus petite part que le produit
  partage ; les quatre crans intermédiaires ne correspondaient à aucune part
  demandée, et la borne basse tombait sur 0,05 CPU, que personne ne demande. Ce
  n'est **pas** une limite de la machine — `sparkd` sait poser plus fin, environ
  0,024 CPU sur un pool de 4 CPU à la priorité par défaut (`docs/DAT.md`
  §7.2 bis) —, et le motif que la table du SPK-DS-07 portait pour 0,05 CPU,
  « la plus petite part que le produit sait poser », était donc faux. Détail au
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-07, manuel M5 mis à jour.

**Spécifiée et commencée le 2026-08-21.** `docs/DAT.md` **§43.9** et
`docs/SCHEMA.md` §10 ter écrits et committés **avant la première ligne de code** :
le §43 posait la doctrine, pas le modèle, ni le chiffrement, ni l'empreinte, ni
la résolution. Le **découpage en quatre tranches** est écrit au §43.9.6 plutôt
que laissé à la mémoire d'une conversation.

**Tranche 1 — le magasin — est LIVRÉE et prouvée le 2026-08-21.**

- **Une table pour les deux portées** (`env_entry`), et non deux : les deux
  niveaux du §43.6 partagent les mêmes colonnes et les mêmes règles.
- **Deux index PARTIELS** portent l'unicité, et c'est une contrainte de SQLite,
  pas un choix de style : un `UNIQUE (scope, spark_id, name)` ne protégerait rien
  au niveau Forge, SQLite tenant deux `NULL` pour distincts.
- **La base refuse elle-même une ligne secrète portant sa valeur en clair**, par
  déclencheur, comme au §10 bis pour la signature. Compter sur le code appelant
  produirait exactement la fuite que l'unité existe pour empêcher.
- **AES-256-GCM, le NOM en donnée associée** : un chiffré déplacé d'une variable
  à une autre ne se déchiffre pas. Écartés, avec leur motif au §43.9.2 : la
  bibliothèque standard, qui n'embarque aucun chiffrement symétrique, et
  `openssl enc`, dont le mode GCM ne gère pas l'étiquette d'authentification.
- **L'empreinte est un HMAC pris avec la clé de la Forge**, jamais un hachage nu
  qui livrerait `changeme` par force brute. Comparable entre deux Sparks de la
  même Forge — ce que le §43.3 demande — et pas d'une Forge à l'autre.
- **La clé est créée si elle manque, et JAMAIS remplacée** : la refabriquer
  rendrait tous les secrets indéchiffrables en silence.
- **Preuves** : 19, dont celle de la DoD — la valeur d'un secret est **cherchée**
  dans la réponse, dans le journal et dans la table, et ne s'y trouve pas. Une
  première version de cette preuve ne prouvait rien : `str(sqlite3.Row)` ne rend
  pas son contenu, et elle cherchait le secret dans une adresse mémoire.

**Tranche 2 — la matérialisation — est livrée le 2026-08-21, sauf ses routes.**

- **La MESURE a corrigé le contrat** (§43.9.7, Docker Compose v5.1.4) :
  l'analyseur d'`env_file:` n'est pas littéral. `A=abc$def` arrive comme `abc`,
  les guillemets sont retirés, les blancs rognés — **un mot de passe contenant
  `$` serait tronqué en silence**. Et l'idiome du shell `'ab'\''cd'` fait
  échouer la lecture du **fichier entier** : une apostrophe dans un mot de passe
  viderait tout l'environnement de la pile. D'où les guillemets doubles avec
  échappement, mesurés sur de vrais conteneurs.
- **Trois fichiers, deux grammaires** : Compose et le shell n'encodent pas
  pareil, et l'idiome que l'un exige est celui que l'autre refuse.
- **Le fichier de confort ne porte AUCUN secret** — trouvé en codant : il vit
  dans `/etc`, donc dans les instantanés, et y écrire les secrets annulerait
  exactement ce que le §43.5.2 protège.
- **La clé se DÉRIVE du chemin du registre** — trouvé en codant aussi : le
  défaut codé en dur la cherchait dans `/var/lib/sparkd` alors que le registre
  est ailleurs en test et en développement.
- **Posé à la création, au démarrage et après restauration.** Le fichier volatil
  est reposé à chaque démarrage : sans cela, un Spark redémarré perdrait ses
  secrets.
- **Preuves** : 13 de plus — 10 sur l'écriture et les trois fichiers, 3 qui
  vérifient ce que la CELLULE a reçu. 899 preuves Python.

**Tranche 2 — COMPLÈTE le 2026-08-21.** Les six routes du §43.9.5 sont ouvertes,
et écrire repose les fichiers : le « au changement » du §43.2 était le dernier des
quatre moments qui manquait.

- **`PUT` avec le nom dans le CHEMIN**, pas `POST` sur la collection : le geste
  est idempotent — « cette variable vaut ceci » — et rejouer la requête doit
  donner le même état, pas une seconde entrée.
- **Un geste de FORGE face à un Spark gelé** : la question n'était pas tranchée,
  et une variable de la Forge descend dans tous les Sparks. La convention EXISTE
  déjà dans le produit — la révocation d'une clé (§35.2) — et on s'y range :
  **informer, puis accepter** (§43.9.5 bis). Un refus ferme gèlerait toute la
  Forge dès qu'un Spark est protégé, et l'exploitant lèverait la protection pour
  contourner : cela protégerait moins, pas plus.
- **Une écriture au niveau du Spark reste refusée en `423`** : le verrou porte
  sur l'objet, et c'est une écriture qui LE vise.
- **Le SEED pose les cinq situations** que l'écran devra distinguer — les trois
  origines et deux secrets, dont un hérité — par les **vraies routes** (§28.3).
  Sa vérification échoue si une origine manque ou si un secret rend sa valeur.
- **Preuves** : 10 de plus, dont celle de la DoD qui cherche la valeur du secret
  dans **chaque** sortie de l'API. 909 preuves Python. Contrat d'API régénéré.

**Tranche 3 — l'écran — livrée le 2026-08-21.** Une facette *Environnement* dans
la fenêtre d'un Spark, **deux sections, une par niveau** (§43.6).
`docs/DESIGN_SYSTEM.md` relu intégralement avant (`CLAUDE.md` §4).

- **Le tableau rend le jeu RÉSOLU**, avec l'**origine** de chaque valeur —
  héritée, propre, ou surchargeant celle de la Forge. Montrer deux jeux sans les
  résoudre ferait faire le calcul de tête, et c'est le calcul qu'on se trompe à
  faire. La surcharge est une règle métier : l'écran la demande au serveur plutôt
  que de croiser deux listes (`DESIGN_SYSTEM.md` §1.2).
- **La valeur d'un secret n'est jamais rendue** : un badge « Secret » et son
  empreinte. Un blanc laisserait croire qu'aucun secret n'est posé (§14.6).
- **La modale annonce que rien ne redémarre** (§43.7), et dit ce qu'une
  déclaration de secret engage. Un refus y reste, sans effacer la saisie.
- **Un Spark protégé garde la commande, DÉSACTIVÉE, avec sa raison** (§9.9) ;
  celle de la Forge reste ouverte, son geste suivant le §43.9.5 bis.
- **Deux défauts trouvés par la CAPTURE et le contrôle de classes**, invisibles
  aux tests : la colonne *Nom* était centrée — un `th scope="row"` hérite du
  centrage par défaut là où le §6.14 veut le texte à gauche — et une classe
  `tableau` inventée ne peignait rien, le produit ayant déjà `tableau-enveloppe`.
- **Preuves** : 11 de composant, 836 preuves de console. Captures
  `56-environnement.png` et `57-environnement-modale.png` observées.

**Deux parcours E2E le 2026-08-21**, depuis le parcours canonique : l'origine de
chaque valeur est à l'écran, et **la valeur d'un secret ne s'affiche nulle part**
— la preuve cherche les deux valeurs seedées dans tout le texte rendu. C'est le
point central de la Definition of Done, et il est tenu.

**Tranche 3 CLOSE le 2026-08-21, et le parcours a trouvé un vrai défaut.**

- **`Échap` ne fermait pas la modale d'environnement.** `onFermer` oubliait
  l'état de la facette : `close()` s'exécutait, puis la repeinte trouvait `open`
  encore vrai et rappelait `showModal()`. La modale se rouvrait dans le même
  tour. C'est le défaut que le §6.27 existe pour empêcher, et **seul un parcours
  pouvait le voir** — les preuves de composant ne rejouent pas le cycle de
  fermeture. Corrigé, et éprouvé.
- **L'hypothèse de la session précédente était FAUSSE** : le refus s'affichait
  bien. Le filet posé au §18 — un échec qui se NOMME au lieu de se perdre — l'a
  montré du premier coup. Il reste en place : une promesse qui rejette laisserait
  sinon la modale sur « Envoi… » indéfiniment.
- **Quatre parcours E2E** : les deux de lecture, la pose au clavier avec son
  retrait, et le refus d'un nom hors grammaire avec sa fermeture par `Échap`.
- **Le manuel porte le geste** : M6 dit au locataire comment attacher les deux
  fichiers à ses services et ce que le fichier volatil implique ; M8 dit à
  l'exploitant les trois origines, ce qu'une déclaration de secret engage et ce
  qu'elle **ne protège pas**.

**CLOSE le 2026-08-21, sur la Forge de validation réelle.** Le dernier écart est
levé : l'essai F du §43.0 a été refait **sur le fichier que le produit écrit**.
Sur instruction explicite du responsable, la build du jour a été installée sur la
Forge, la migration `010` s'est appliquée, et un `docker compose` du locataire a
reçu les trois valeurs — une héritée de la Forge, une propre au Spark, un secret
depuis le fichier volatil. Une quatrième, posée **après** le premier démarrage,
est arrivée **sans que le fichier de composition la nomme** : c'est ce qui
justifie `env_file:`.

Relevé au même instant dans la cellule : les deux fichiers en `root:root 0600`,
le secret absent du fichier persistant et du fichier de confort, et la clé de
chiffrement créée en `0600` à côté du registre.

### [x] SPK-60 · Le briefing d'un Spark, pour l'agent qui s'y connecte

**La preuve partagée par SPK-54 et SPK-60 est FAITE le 2026-09-14**, et elle
l'est depuis le poste, avec le **seul dossier** que le produit remet.

Le dossier a été obtenu par le geste du produit — bouton *Copier pour un LLM* sur
l'écran du Spark `rootless-96` —, et rien d'autre n'a servi. Il donne deux portes
et une lecture sans shell ; les trois ont été employées telles quelles :

```
$ ssh -J ubuntu@<forge> root@10.77.0.21 'head -6 /etc/spark/BRIEFING.md'
# Briefing du Spark rootless-96 …

$ ssh -J ubuntu@<forge> spark-docker@10.77.0.21 'whoami; docker --version'
spark-docker
Docker version 29.8.0, build 88096ef

$ ssh -J ubuntu@<forge> spark-docker@10.77.0.21 'docker compose up -d …'
 Container depuis-le-dossier-vitrine-1 Started
 depuis-le-dossier-vitrine-1 Up 4 seconds
 <title>Welcome to nginx!</title>
```

**Une pile joignable, déployée depuis le seul dossier**, sur une cellule amorcée
en rootless par la console. L'image vient d'un registre public — ce qui n'était
pas possible avant SPK-96, corrigé le même jour.

**La mention de blocage qui figurait ici est RETIRÉE**, et elle avait cessé
d'être vraie : elle attendait « la réconciliation explicitement autorisée » d'une
empreinte d'hôte changée sur `briefing-e2e` — un Spark qui n'existe plus sur la
Forge. Une cellule neuve n'a pas d'empreinte périmée ; il n'y avait plus rien à
réconcilier, seulement la preuve à refaire.

Un agent qui entre dans une cellule fraîche ne sait rien : ni ses quotas, ni où
lire l'environnement injecté, ni ce qui est installé, ni pourquoi certaines
choses vont échouer. Il découvre par essais, et chaque essai raté coûte un
aller-retour.

- **Mesuré avant d'écrire la story** (§44.1), et cela décide de la forme : le
  message d'accueil SSH n'est rendu que pour un **shell de connexion
  interactif**. `ssh spark 'commande'` — ce que fait un agent — ne l'affiche
  **jamais**, `-tt` compris. Un message d'accueil seul n'atteindrait donc pas son
  destinataire : il marcherait quand un humain le teste, et serait invisible en
  usage réel.
- Spécification : `docs/DAT.md` **§44** · §41, §43 (les pièges qu'il énonce) ·
  `docs/AGENT_RUNBOOK.md` · manuel M6.
- Dépend de : SPK-54 — c'est l'amorçage qui pose le briefing la première fois.
- Portée : `/etc/spark/BRIEFING.md` et `/etc/spark/briefing.json`, même contenu,
  l'un lisible et l'autre analysable ; message d'accueil réduit à trois lignes
  dont **le chemin du briefing** ; réécriture en entier depuis l'état voulu, comme
  `authorized_keys` (§17.1), reposée à chaque changement du plan de contrôle —
  route, port publié, variable, redimensionnement, protection.
- Contenu, dicté par ce que l'agent **ne peut pas apprendre seul** depuis la
  cellule (§44.2, `sparkd` y est injoignable et c'est voulu) : identité et
  adresses, quotas **avec leur sémantique** — `nproc` et `free` rapportent la
  machine, pas la cellule —, routes d'ingress, ports publiés, **noms** des
  variables et secrets injectés et leurs deux chemins, état de protection.
- Ce qu'il ne porte **pas** (§44.3) : aucune valeur de secret — un briefing est
  affiché, copié, collé, c'est le trajet qu'un secret ne doit pas faire ; aucune
  liste de paquets prétendue à jour — le produit inscrit ce qu'il a installé
  lui-même **avec la date**, et donne la commande pour le reste.
- Doit énoncer les pièges qui coûtent chacun un aller-retour (§44.5) : Docker
  depuis le dépôt amont sous peine de refus AppArmor, les deux lignes `env_file:`
  sans lesquelles aucune variable n'arrive, `/run` en tmpfs, et le fait qu'on
  n'expose rien depuis l'intérieur — une route se **demande** au plan de contrôle.
- Règle de fond (§44.6) : un briefing **énonce des faits**, il ne donne pas
  d'ordre, et il dit qui l'a écrit — le locataire est `root` dans sa cellule et
  peut le réécrire, donc un agent ne s'en sert jamais pour décider de ce qu'il a
  le droit de faire.
- DoD : un test prouve qu'aucune **valeur** de secret n'entre dans le briefing, en
  la cherchant explicitement dans les deux fichiers ; un test prouve la réécriture
  après ajout d'une route et après une variable ; un test prouve que les deux
  formats portent **le même** contenu ; parcours E2E depuis le parcours canonique —
  amorcer un Spark, s'y connecter en `ssh spark 'cat …'` et **lire le briefing
  sans shell interactif**, ce qui est le cas d'usage réel ; preuve sur la Forge
  réelle qu'un agent partant du seul briefing déploie une pile joignable ; manuel
  M6 et `docs/AGENT_RUNBOOK.md` mis à jour.

**Contrat de données écrit le 2026-08-21, avant le code** : DAT §44.8 et SCHEMA
§10 quinquies. Les deux formats viennent d'un modèle unique; le relevé daté de
l'amorçage est conservé sans jamais transformer un composant déjà présent en
installation prétendument faite par le plan de contrôle. La suite est
l'implémentation et les preuves, dont la Forge réelle dépend de SPK-54.

**Runtime et documentation livrés le 2026-08-21.** La migration `012` conserve
le relevé daté; le briefing JSON, le Markdown et le panneau `/etc/motd` sont
écrits depuis le même modèle, avec permissions `0600`, `0600`, `0644`. Les
routes, ports, variables, quotas et protection le reposent depuis le registre;
les 77 preuves ciblées cherchent une valeur de secret dans chaque projection,
jouent les réécritures et gardent le cas d'un Docker déjà présent. Le contrat
d'API reste vert.

**Lecture SSH réelle jouée le 2026-08-21.** La Forge `51.158.54.202` sert le
paquet `2c8d02766`, schéma 12 et préflight 13/13. L'amorçage idempotent de `helo`
n'a rien modifié, a écrit les fichiers en `600`, `600`, `644`, puis
`ssh -J ubuntu@51.158.54.202 root@10.77.0.17 'cat /etc/spark/BRIEFING.md'` les a
lus sans shell interactif. Le JSON et le Markdown portent le même ingress, les
trois noms d'environnement et le seul nom de secret, sans sa valeur. Il reste le
déploiement d'une pile joignable depuis le seul briefing, qui partagera la
preuve matérielle de SPK-54.

**Écart réel relevé dans la preuve rootless le 2026-08-21.** Debian 13 ne porte
pas `machinectl` : le script installait les paquets rootless mais s'arrêtait
avant le service utilisateur; Docker apparaissait présent, sans mode, et un
second geste ne savait pas reprendre. Contrat corrigé et poussé avant le code :
DAT §42.2 bis distingue cette reprise d'une bascule et exige `systemd-container`.
Le correctif local est couvert : une reprise n'exécute pas le démon root, et un
code d'installation non nul répond `bootstrap_failed` sans audit de succès. La
preuve a été rejouée le 2026-09-14 sur `rootless-96`, avec le paquet courant.

**Contexte rootless complété le 2026-08-21.** Le modèle unique ajoute le mode
Docker et, lorsqu'il est rootless, `spark-docker`, le socket
`/run/user/<uid>/docker.sock` et la source de cet UID. Ni valeur de secret ni
privilège supplémentaire ne sont introduits. Le manuel et le runbook disent le
même contexte. La preuve pure est verte et la projection réelle est maintenant
posée sur `rootless-96`. La dernière preuve, qui devait partir **du seul dossier
via SSH**, est faite — voir en tête d'unité.

### [x] SPK-64 · L'héritage de l'environnement devient une sélection

**Correction d'un défaut de sécurité de SPK-58**, relevé par le responsable le
2026-08-21. Le modèle livré fait descendre **toute** entrée de la Forge dans
**tous** ses Sparks. Or le §43.5.1 établit que la valeur redevient **en clair
dans la cellule** : définir un secret une fois à la Forge le dépose donc en clair
dans trente cellules, dont celles qui n'en ont aucun usage et celle qu'un
locataire compromettra.

- Spécification : `docs/DAT.md` **§43.6 révisé** · §43.2 (réécriture en entier
  depuis l'état voulu) · §43.5.1 · `docs/SCHEMA.md` §10 quater.
- Portée : la Forge tient un **catalogue** ; chaque Spark **coche** ce qui descend
  chez lui. Une entrée de catalogue n'a **aucun effet** tant qu'aucun Spark ne l'a
  cochée. Un Spark garde ses entrées propres, qui **gagnent** sur une entrée
  cochée de même nom.
- Migration : `011_env_selection.sql` coche pour chaque Spark existant tout ce
  qu'il recevait déjà, sinon la mise à jour retirerait en silence des variables
  dont des piles dépendent. Le comportement observable ne change pas au moment
  de la migration ; ce sont les **ajouts suivants** qui cessent de descendre
  tout seuls.
- Écran : l'onglet de la Forge porte le catalogue ; la facette *Environnement* d'un
  Spark porte les cases et ses entrées propres. Chaque valeur dit **d'où elle
  vient** — cochée, propre, ou propre en **masquant** une cochée.
- À proposer au responsable, sans l'implémenter d'office : une entrée du catalogue
  pourrait être **proposée par défaut à la création** d'un Spark. Ce serait un
  défaut de formulaire, pas un héritage — la sélection resterait stockée par
  Spark, donc changer le défaut plus tard ne changerait rien aux Sparks existants.
  Utile si cocher les cinq mêmes entrées trente fois devient pénible.
- **Livré et prouvé le 2026-08-21, côté runtime** : migration `011` avec son
  déclencheur et la reprise de l'existant ; `catalogue()`, `cocher()`,
  `decocher()` ; les deux routes de sélection ; `selected_by` publié ; le seed
  coche ce qu'il faut **et laisse une entrée cochée nulle part**, seul moyen de
  montrer à l'écran une valeur définie qui ne descend pas. **938 preuves Python
  vertes**, contrat régénéré.
- **Interface, preuve et manuel livrés** : l'onglet Forge rend le catalogue et
  son compte `selected_by`, la facette du Spark porte les cases et distingue une
  entrée cochée d'une valeur propre qui la masque. Les preuves de composant, le
  parcours canonique et la capture du catalogue couvrent l'ajout sans descente,
  le cochage puis le décochage réel. Les manuels M6/M8 décrivent le même modèle.
- DoD : un test prouve qu'une entrée ajoutée au catalogue **ne change
  l'environnement d'aucun Spark existant** ; un test prouve que **décocher retire
  réellement** de la cellule, et pas seulement du registre ; un test prouve qu'une
  entrée propre l'emporte sur une entrée cochée de même nom ; un test prouve que la
  migration **préserve** l'environnement effectif de chaque Spark existant ;
  parcours E2E depuis le parcours canonique — définir au catalogue, constater qu'il
  ne descend nulle part, cocher sur un Spark, le voir arriver, décocher, le voir
  partir ; manuel M6/M8 et seed mis à jour.

### [x] SPK-65 · La console dit quand elle sert du code périmé

**Trois fois en deux jours**, le responsable a perdu du temps sur un défaut qui
n'en était pas un : le processus servait du code plus ancien que le dépôt.

| Symptôme rapporté | Cause réelle |
|---|---|
| « le manuel est vide » | la console tournait depuis avant les routes du manuel |
| « la Forge dit `build inconnue` » | `sparkd` réinstallé sans son estampille |
| « l'onglet Docker ne fonctionne pas » | la console tournait depuis **15 heures**, avant SPK-44 |

Aucun de ces trois n'est un défaut du code. Les trois se voient de la même façon
— on cherche longtemps dans le produit ce qui n'y est pas — et se corrigent par
un redémarrage. **Ce qui manque n'est pas un correctif, c'est un signal.**

SPK-53 a résolu exactement ce problème **pour la Forge** : la console compare la
build déployée au dépôt et nomme les six situations. Elle ne le fait pas pour
**elle-même**.

- Spécification : `docs/DAT.md` §40 (le modèle de SPK-53, à étendre) ·
  `docs/DESIGN_SYSTEM.md` §14.6 (trois situations ne se confondent pas).
- Portée : l'hôte console relève, à son démarrage, ce qu'il exécute — commit du
  dépôt, ou date des fichiers servis quand il n'y a pas de dépôt — et le compare à
  l'état courant. Le décalage est **annoncé dans l'interface**, pas seulement
  journalisé : celui qui subit le symptôme n'est pas dans les journaux.
- Ce que le signal doit dire, et qui décide de l'unité : **quoi faire**. « Console
  démarrée avant 12 commits · redémarrer pour en bénéficier » est utile ; « version
  différente » ne l'est pas.
- Cas à ne pas confondre (§14.6) : dépôt absent — une console installée chez un
  exploitant qui ne développe pas —, dépôt présent et identique, dépôt en avance,
  et **dépôt en retard sur la console**, qui n'est pas une anomalie.
- Ce que l'unité ne fait pas : redémarrer toute seule. Un processus qui se relance
  sous les doigts de quelqu'un est pire que le décalage qu'il corrige.
- **Livré et observé le 2026-08-21** : l'hôte capture sa tête au démarrage (ou la
  date des seuls fichiers servis sans dépôt), compare l'ascendance à chaque
  lecture et expose le verdict sans tunnel. La coquille affiche en accent
  « Console à redémarrer » avec le nombre de commits et le geste explicite, sans
  redémarrage automatique — le bouton qui l'exécute est venu avec SPK-117. Les six scénarios de comparaison et la
  route sont verts ; une console d'exploitation volontairement démarrée un
  commit avant `main` l'a montré dans la vue Forge, tunnel réel ouvert vers
  `validation`.
- DoD : un test prouve qu'un dépôt avancé d'un commit produit le signal ; un test
  prouve que l'absence de dépôt ne le produit **pas** ; un parcours E2E montre le
  signal à l'écran ; captures observées ; le signal nomme le geste, prouvé sur son
  texte.

### [x] SPK-66 · `sparkd` s'installe comme un paquet, pas comme une copie du dépôt

Question du responsable, 2026-08-21 : « pourquoi `sparkd` n'est pas simplement une
dépendance Python qu'on installerait par `pip install git+…` ? Le dépôt est
public, on ne devrait pas cloner le dépôt sur chaque Forge, et la mise à jour se
ferait par `pip install -U`. »

Elle est juste, et le paquet existe déjà à moitié : `services/sparkd` porte un
`pyproject.toml` complet, et `install-serveur.sh` fait déjà
`pip install "$SOURCE/services/sparkd"` — depuis une copie locale du dépôt.
**C'est la copie qui est en trop, pas le paquet.**

Ce que le déploiement actuel envoie sur une Forge pour installer un service
Python : la console Node, les parcours E2E, le manuel, les captures, les
documents. Rien de tout cela n'y sert.

- Spécification à produire : section du DAT · `docs/PROD_MIGRATIONS.md` (OP-04
  réécrite) · `docs/AGENT_RUNBOOK.md` §A.2 · `README.md`.
- Portée : rendre le paquet installable depuis l'URL du dépôt ; **embarquer les
  unités systemd** (`sparkd.service`, `spark.slice`) et le schéma SQL comme
  données de paquet, sans quoi l'installation resterait à moitié dans le dépôt ;
  une commande d'installation exposée par le paquet lui-même — `python -m
  sparkd.install` ou un `console_script` — qui fasse ce que le script fait
  aujourd'hui ; `AGENT_RUNBOOK.md` §A.2 réécrite autour de deux lignes plutôt que
  d'un `rsync`.
- **Ce que cela résout au-delà de la commodité**, et qui justifie l'unité à soi
  seul : l'estampille de build (§40) cesse d'être passée à la main. Le responsable
  a constaté ce matin une Forge en `0.0.0+inconnue` parce qu'une réinstallation
  avait oublié `SPARKD_BUILD_COMMIT`. Un paquet installé porte sa version dans ses
  métadonnées ; `importlib.metadata.version()` la lit, et **plus personne ne peut
  l'oublier**. Le mécanisme actuel est un rappel à la vigilance ; celui-ci est une
  propriété.
- **Les trois arbitrages sont rendus, le 2026-08-21** :
  1. **Pull direct depuis la branche**, sans épinglage. La Forge se met à jour au
     fil de l'eau ; c'est le mode de travail assumé aujourd'hui — un responsable,
     une branche, une livraison continue ;
  2. **la dépendance au réseau sortant est acceptée** : « une Forge sans Internet
     ne sert à rien ». Le cas hors ligne sort du périmètre et n'a pas à être
     couvert ;
  3. **le dépôt reste public.** La question du jeton sur la Forge ne se pose pas.
- **Le piège de la première décision, à traiter DANS l'unité** : avec
  `version = "0.0.0"` figée au `pyproject`, `pip install -U git+…@main` **ne
  réinstalle rien**. Pip lit la version du dépôt distant, la compare à celle qui
  est posée, les trouve égales et conclut « déjà satisfait ». La mise à jour
  paraîtrait faite et ne le serait pas — exactement le mode de panne qui a produit
  la Forge en `0.0.0+inconnue`, mais silencieux cette fois.
  Deux voies, à mesurer avant de choisir : une version **dérivée du dépôt**, de
  sorte que chaque commit en porte une distincte — ce qui alimente du même coup
  l'estampille du §40 —, ou un `--force-reinstall` assumé et écrit. La première
  est plus propre ; la seconde ne demande rien. **Aucune ne se décide sans
  mesure** : la DoD exige de constater qu'une mise à jour change réellement le
  code en service.
- Ne change **rien** côté poste : la console reste servie depuis le dépôt, puisque
  c'est une application Node servie telle quelle. Le dépôt disparaît de la
  **Forge**, pas du poste.
- DoD : une Forge neuve est installée **sans qu'aucun fichier du dépôt n'y soit
  copié**, prouvé sur la machine ex-novo `212.47.246.142` ; `/healthz` rend une
  version **issue des métadonnées du paquet**, sans variable passée à la main ;
  **une mise à jour est jouée et le commit servi CHANGE** — c'est la preuve qui
  ferme le piège ci-dessus, et une mise à jour qui ne change rien doit rougir ;
  un retour à une version antérieure est joué et mesuré ;
  le préflight reste vert ; `PROD_MIGRATIONS.md` OP-04 et le runbook §A.2 réécrits
  dans le même changement.

**Commencé le 2026-08-21, et déjà mesuré sur la Forge existante.** Le wheel porte
ses migrations, ses deux unités et `sparkd.install`; le premier essai réel a
trouvé qu'il ne fallait pas résoudre le lien symbolique du Python du venv, sous
peine d'écrire `/usr/bin/python…` dans `ExecStart` et de perdre le paquet. Le
correctif a été publié puis installé depuis l'URL Git publique : la Forge sert
maintenant `c95a7fcea`, les 13 contrôles de préflight et `/readyz` sont verts, et
les routes d'environnement auparavant en `500` répondent de nouveau.

**Clôturé le 2026-08-21.** La Forge neuve `212.47.246.142` contient le paquet dans
`/opt/sparkd/venv` (`0.post1.dev592+g4420cfb97`) et **aucun** dépôt sous
`/opt/sparkd`; son service reste volontairement inactif tant que SPK-68 n'a pas
posé Incus, Caddy et le pool. Sur `51.158.54.202`, la mise à jour et le retour
arrière ont réellement servi, dans cet ordre,
`c95a7fceac37 → 0e8c41f40bd8 → c95a7fceac37 → 0e8c41f40bd8`; chaque étape a
relancé l'installateur de paquet, passé les 13 contrôles de préflight et servi le
commit attendu à `/healthz`. Le wheel construit localement porte les migrations
SQL et les deux unités systemd ; 71 preuves de paquet sont vertes.

### [~] SPK-68 · Assistant complet d'installation distante d'une Forge

**Besoin exprimé le 2026-08-21.** Une Forge peut être atteignable en SSH tout en
n'ayant jamais reçu `sparkd` — ou après la perte de son environnement Python.
Aujourd'hui, la console assimile ce cas à un tunnel rompu, car elle exige
`/healthz` pour le déclarer prêt. Elle ne peut donc ni le nommer correctement, ni
proposer le remède qui convient.

**En cours le 2026-08-22.** Le contrat détaillé est désormais fixé dans le
`DAT.md` §50 et sa première tranche est livrée : deux états séparés pour SSH et
`sparkd`, diagnostic sans écriture, relevé structuré et stockage sans choix
implicite. La nouvelle Forge réelle a rendu `SSH établi`, `sparkd inactive`,
aucun Incus/Caddy et un seul disque racine de 10 Go explicitement exclu ;
l'assistant ne l'a ni choisi ni modifié. Les preuves d'hôte, de tunnel et de vue
desktop/mobile sont vertes. Il manque encore l'exécuteur versionné, ses
confirmations de stockage, sa reprise persistée et les deux installations réelles
de la DoD : l'unité reste donc honnêtement ouverte.

**Deuxième tranche livrée le 2026-08-22, exclusivement contre les Forges
réelles.** L'écran recueille maintenant pool, bridge, réserves CPU/mémoire,
plafond ARC et — sans défaut implicite — taille du pool fichier et espace à
laisser libre. L'hôte refait le diagnostic SSH au moment du geste puis compose
un contrat fermé : `sudo` interactif, mémoire entièrement réservée, capacité
insuffisante et supports qui ne sont plus ceux du relevé sont refusés avant
toute écriture. Sur `spark-experiment`, le plan conserve le pool ZFS `spark` ;
sur `212.47.246.142`, une demande de 20 Gio + 1 Gio a été refusée face aux
5,2 Gio réellement libres, puis un plan explicite 4 Gio + 1 Gio a été rendu sans
être exécuté. Les vues desktop et 390 px ont été observées. Le diagnostic du
paquet a aussi été corrigé après que la vue réelle eut montré une contradiction :
le venv `/opt/sparkd` est désormais reconnu et l'unité active ne paraît plus
« non installée ».

**Troisième tranche livrée le 2026-08-22, exclusivement contre les Forges
réelles.** Le paquet porte maintenant `sparkd-forge-install`, exécuteur fermé du
plan version 1. Il revalide Ubuntu, architecture, mémoire, stockage et
confirmations avant toute écriture ; installe ou conserve les dépendances, le
pool ZFS et son ARC, le bridge/DHCP/durcissement, la configuration et les unités,
puis exige préflight, `/healthz`, `/readyz` et la synchronisation de topologie.
Le bridge choisi est désormais lu par le runtime et par la liste unique de
préflight. Sur `51.158.54.202`, le premier passage a servi `6570b954b`, 13/13
contrôles et `readyz=ready`; le second passage identique a rendu
`changed:false` pour dépendances, stockage, socle et contrôle sans changer la
date de build. Sur `212.47.246.142`, une confirmation volontairement fausse du
plan fichier a été refusée dans la phase `access`; après le refus, le service
restait inactif, le fichier absent et la liste des pools vide.

**Quatrième tranche livrée le 2026-08-22, exclusivement contre les Forges
réelles.** L'hôte reconstruit le plan sur un dernier diagnostic, exige la
confirmation générale puis celle du stockage et ne lance que l'exécuteur fermé.
Son journal borné vit dans un fichier privé distinct de l'inventaire ; le verrou
est posé avant la première attente et un second lancement sur la même Forge rend
`409 install_in_progress`. Après redémarrage du processus console, la vue a
retrouvé les douze événements puis lancé exactement un nouveau diagnostic SSH.
Sur `spark-experiment`, les six phases ont toutes rendu `changed:false`, Incus
7.3, pool `spark`, ARC 16 Gio et bridge `sparkbr0`; la recette finale a mesuré
13 contrôles sans blocage, `/healthz=ok`, `/readyz=ready` et la topologie. Les
vues desktop et 390 px ont été observées sans débordement de page. Après la
correction qui rend le formulaire de nouveau disponible sous un journal terminé,
un second passage complet a encore rendu tous les écarts à `false`, cette fois
avec le paquet `b712c4c37`; la build a été comparée `a_jour` au commit publié.

**Cinquième tranche livrée le 2026-08-22, exclusivement contre les Forges
réelles.** La console sait maintenant amorcer le paquet avant l'exécuteur : le
commit complet vient de la build chargée, doit être `main` publié, et ni URL, ni
branche, ni commande ne viennent du navigateur. Le script shell et le plan JSON
passent par deux SSH distincts. Sur `212.47.246.142`, le paquet est passé de
`6570b954b` à `a9705e5ea`; aucun checkout, pool ou démarrage de service n'a été
produit, puis le second passage a rendu `package unchanged`. Sur
`51.158.54.202`, le parcours complet a amorcé le même paquet, conservé Incus
7.3, le pool `spark`, l'ARC 16 Gio et `sparkbr0`, puis rendu 13/13 contrôles,
`healthz=ok`, `readyz=ready` et la topologie. Le passage suivant a rendu
`changed:false` pour l'amorçage et les quatre phases mutantes. La vue conserve
la ligne d'amorçage, distingue **SSH établi · sparkd sans réponse** du plan de
contrôle, et ne produit plus de faux `502`, de refus rouge ni de faux bouton de
reconnexion. Les vues 1440 et 390 px des deux Forges n'ont ni débordement ni
erreur navigateur.

**Preuve complémentaire le 2026-08-22, exclusivement sur la nouvelle Forge
réelle.** L'ancien venv a été conservé par déplacement réversible vers
`/opt/sparkd.pre-bootstrap-a9c5ee57-20260822`, puis l'absence effective de
`/opt/sparkd` a été contrôlée avant l'appel. L'amorceur exact de la console a
installé le commit publié complet `a9c5ee57db800634cd89a99f575b884aab4c19ed`
(`0.post1.dev666+ga9c5ee57d`) et rendu `package done`. Le point d'entrée
`sparkd-forge-install` est exécutable, aucun checkout ni pool n'existe et le
service reste inactif. Un second appel identique a rendu immédiatement
`package unchanged`; l'ancienne build `a9705e5ea` demeure récupérable dans la
sauvegarde. Aucun driver local ou factice n'a servi de preuve.

**Correction du 2026-09-02, constatée sur la Forge réelle `spark-experiment`.**
L'assistant était inadéquat à la configuration réelle du serveur et ne concluait
pas. Trois causes, toutes mesurées : le relevé lançait `incus storage list` sous
l'identité SSH ordinaire, à qui la socket du démon est refusée — le mode d'emploi
d'`incus` remontait à la place de la liste, le pool ZFS `spark` devenait
invisible, et le plan proposait de **créer un pool fichier** sur une Forge qui
portait déjà son miroir ; le relevé ne lisait pas `/etc/sparkd/sparkd.env`, si
bien que le formulaire reproposait toujours `spark`/`sparkbr0` et les réserves du
contrat, quelle que soit la configuration installée ; et rien n'appelait
`/healthz` ni `/readyz`, donc aucune conclusion n'était possible.

Depuis, le droit d'administration constaté pour `sudo` sert aussi aux lectures
qui l'exigent, une sortie sans la forme attendue est écartée au décodage, cinq
clés nommées de `sparkd.env` et le plafond ARC sont relevés, et les deux codes
HTTP sont mesurés. Le relevé conclut par dix contrôles ; le plan reprend la
configuration déclarée par la Forge et présente `terminée` toute phase de nouveau
constatée conforme. Sur `spark-experiment`, le diagnostic rend désormais
`pool spark,zfs`, `bridge sparkbr0`, ARC 16 Gio, `healthz=200`, `readyz=200`,
`ready: true`, et le plan `reuse` avec ses six phases terminées. Voir
`docs/DAT.md` §50.2 bis et §50.4.

**Arbitrage du responsable, 2026-09-02 : le stockage n'a plus que deux
branches.** Soit un pool ZFS existe et il est réutilisé, soit deux supports
libres sur deux disques distincts forment le miroir, soit la machine n'est pas
une Forge et le refus le dit. Le pool sur fichier est retiré du produit
(`docs/DAT.md` §8.5 révisé, SPK-28). Le premier test porte sur le **zpool**, non
sur le pool Incus : ce sont deux objets distincts — mesuré le 2026-09-02, le pool
Incus ne porte qu'un `zfs.pool_name` qui référence le zpool —, si bien qu'une
machine dont l'OS a été réinstallé en conservant ses disques de données a son
pool intact et invisible pour la console. Trois constats, trois gestes non
destructifs : réutiliser, déclarer le pool Incus sur un zpool importé, ou
importer le zpool puis le déclarer.

**Correction complémentaire du 2026-09-02, sur arbitrage du responsable.** La
proposition de stockage ne considérait que des **disques entiers** et écartait
tout disque portant une partition. Or une Forge n'est jamais vide : elle est
soit un serveur dédié partitionné à la commande — dont le schéma réserve `sda5`
et `sdb5` au pool (`docs/DAT.md` §8.6) —, soit un VPS aux disques montés. Le
miroir natif était donc impossible à proposer sur le matériel que le produit
vise, et le pool fichier restait le seul chemin offert. Un candidat est
désormais un disque entier libre **ou une partition libre**, y compris sur le
disque qui porte le système ; la paire doit tenir sur deux disques physiques
distincts, sans quoi le miroir ne promettrait rien. Les partitions système GPT
— amorçage BIOS, EFI — sont nommées et écartées, et le refus du miroir dit
laquelle des trois situations on a sous les yeux. Le chemin natif était en outre
inatteignable depuis l'écran : le formulaire n'envoyait aucun périphérique et le
plan refusait systématiquement ; il reprend maintenant la paire que le relevé
vient de déclarer libre, l'engagement continuant d'exiger la frappe de
`EFFACER /dev/… /dev/…`.

**Livré le 2026-09-02, après l'arbitrage.** Le relevé interroge `zpool list` et
`zpool import` — sans argument, ce dernier ne fait que lister —, distingue les
trois constats de pool, et l'écran n'offre plus de choix de disposition : il
annonce ce qui sera fait. La branche fichier est sortie du plan, de
`validate_envelope`, de `phase_storage`, du formulaire et de `creer-pool.sh` ;
`SPARK_POOL_SOURCE` est obligatoire. Le préflight rend un avertissement sur un
pool sur fichier au lieu d'un vert. Sur `spark-experiment`, le relevé rend
`zpool spark ONLINE` à côté du pool Incus, les douze supports avec leur motif, et
le plan conserve le pool sans rien écrire ; les vues 1440 et 390 px ont été
observées, sans débordement ni erreur navigateur.

**Joué sur une machine NUE le 2026-11-29** (`make forge-vm ARGS="--nue --epreuve …"`, DAT §51.6 : SSH et deux
disques vierges, aucune Forge ; l'assistant est piloté depuis l'accueil de la console, `sparkd` vient de `main`
publié) :

- **Le miroir natif** (`spk68-installation`, VERT en 176 s) : « SSH établi · sparkd sans réponse », le diagnostic
  en lecture seule (rien d'écrit sur la machine), deux supports libres sur deux disques distincts proposés sans
  en choisir un, **la case relue ne suffit pas, une frappe partielle non plus, la frappe exacte de `EFFACER
  /dev/vdb /dev/vdc` ouvre l'engagement**, l'installation réelle jusqu'à « Forge prête — recette finale mesurée »
  (pool miroir sur `vdb1` et `vdc1`, `sparkd` actif, `/healthz` et `/readyz`, préflight 20 contrôles verts, le dépôt
  jamais copié sur la Forge), puis **un second diagnostic qui ne trouve plus rien à faire, sans support à
  effacer, et un pool au même identifiant**.
- **La machine inéligible** (`spk68-ineligible`, VERT) : `/dev/vdc` porte un système de fichiers monté, il reste un
  seul support libre — « Cette machine n'est pas une Forge installable », aucune confirmation destructive, aucun repli,
  aucun plan vérifié, rien d'installé, les données de `/dev/vdc` intactes.
- **La reprise après une vraie panne** (`spk68-reprise`, VERT en 205 s) : le port 9876 pris par un autre service pendant
  l'installation, la phase « Paquet sparkd et unités systemd » échoue (« sparkd ne répond pas sur
  127.0.0.1:9876/healthz »), la tentative est « arrêtée sur un échec » avec sa cause et « Reprendre le diagnostic » ;
  le port libéré, le plan conserve le pool (aucune confirmation destructive redemandée), la reprise rend « Forge
  prête » avec « aucun écart appliqué » sur **chaque** phase et **le même pool** (même identifiant de zpool).
- **Les deux refus** (`spk68-refus`, VERT en 136 s) : `sudo` qui demande un mot de passe — le relevé dit « Droit
  d'administration non », aucun plan n'est vérifié, « Exécuter » n'existe pas, rien n'est écrit ; et l'**absence d'Internet**
  (route par défaut retirée, SSH répond encore) — l'installation s'arrête sur un échec nommé dès la **première phase**
  (« Le paquet d'installation n'a pas pu être amorcé », avec la cause : `git clone … github.com` injoignable), les six
  suivantes restent « à faire », aucun paquet système, aucun pool, disques vierges (seul le venv de la première phase,
  non destructive, existe). Le message d'échec est **exploitable mais bruyant** : la sortie de `needrestart` d'`apt`
  précède la cause.
- **Deux garde-fous** (`spk68-garde-fous`, VERT en 139 s) : **une clé SSH refusée** (la machine refuse celle du poste pendant une fenêtre bornée, un minuteur la
  rétablit) — « Tunnel rompu », « Les ressources de la Forge n'ont pas pu être lues », la cause exacte `ubuntu@127.0.0.1: Permission denied (publickey).`, et le
  diagnostic demandé dit « Diagnostic impossible … La Forge n'a reçu aucune commande d'installation », sans formulaire de plan ; **un support devenu occupé ENTRE le
  plan et l'exécution** (`/dev/vdc` reçoit un système de fichiers monté pendant que le plan vérifié est à l'écran) — l'hôte refait le diagnostic et **refuse avant toute
  écriture** (aucun paquet, aucun pool, aucun `/opt/sparkd`, les données de `/dev/vdc` intactes). **Défaut d'interface trouvé là, et corrigé** : l'écran montrait le
  refus rouge AU-DESSUS du plan qu'il venait de refuser — « Exécuter le plan vérifié » encore actif, la frappe `EFFACER …` encore en place — et un relevé qui disait
  toujours « deux supports libres ». Un refus qui dit que la machine a changé (`not_eligible`, `unsafe_devices`, `sudo_required`, `diagnostic_required`,
  `memory_too_small`, `invalid_plan`, `zfs_upgrade_unavailable`) **retire** maintenant le plan, sa case et sa frappe, **refait le relevé** et redit le refus
  (« Le plan n'est plus valable : la machine a changé depuis le relevé, qui vient d'être refait ») ; les refus qui ne disent rien de la machine laissent le plan.
  Règle `refusInvalidantLePlan` (2 preuves de composant, rouges d'abord), DESIGN_SYSTEM_APP SPK-DS-12. Le refus se lit trois fois à l'écran (dans le tableau du stockage,
  au-dessus du formulaire, sous le bouton) : noté, non corrigé.
- **L'adoption d'un zpool VIDE** (`spk68-adoption-vide`, VERT) : exporté, il est importé puis déclaré à Incus, même
  identifiant, préflight vert.
- **Défaut mesuré : l'adoption d'un zpool qui PORTE des données échoue** (`spk68-adoption`, ROUGE, à dessein) — Incus
  refuse `storage create … source=<zpool>` quand la source n'est pas vide. L'échec est sûr (rien d'effacé, cause nommée)
  mais le plan promettait l'adoption. **Attend l'arbitrage du responsable** : `docs/INCONSISTENCY_REPORT.md`, DAT §50.3.

**Reste avant `[x]`** : l'arbitrage ci-dessus et son remède, qui tient le troisième parcours de la DoD (« le zpool est là
mais qu'Incus l'ignore ») ; les illustrations des
manuels M2/M3 depuis cette machine (SPK-138, phase 4). **L'échec `pip` est couvert** (relu le 2026-12-01) : dans l'épreuve sans Internet, la phase qui échoue est un
`git clone` lancé par `pip` (« subprocess-exited-with-error × git clone … Failed to connect to github.com port 443 »), et l'écran en rend la cause exacte, dans un bloc rouge,
sous la phase fautive — exploitable, mais précédée de la sortie de `needrestart` d'`apt`. Les deux Forges réelles du 2026-08-22 restent la preuve de la réutilisation d'un pool déjà déclaré.

- **Décision complétée le 2026-08-21** : le remède n'est pas un bouton qui pose
  seulement le paquet Python. C'est un **assistant de bout en bout** qui part
  d'une machine accessible par SSH et la rend Forge utilisable, en montrant
  chaque étape et son résultat.
- Dépend de : SPK-26 pour la liste unique de contrôles, SPK-28 pour les deux
  dispositions du pool et le geste `creer-pool.sh`, SPK-31 pour la version
  minimale d'Incus, SPK-55 pour le durcissement, et SPK-66 pour le paquet pip.
  L'assistant orchestre ces contrats ; il ne maintient pas une seconde recette
  d'installation qui pourrait diverger.
- Portée : distinguer l'**accès SSH établi** de la **réponse de `sparkd`** dans
  l'état du tunnel. Quand le transport est vivant mais que `127.0.0.1:9876` ne
  répond pas, un relevé SSH borné distingue le paquet absent, l'unité arrêtée,
  l'unité en échec et l'installation incomplète. L'assistant « Installer cette
  Forge » est proposé quand elle n'est pas installée, ou pour reprendre une
  installation incomplète ; un service simplement arrêté reçoit son geste de
  démarrage, pas une réinstallation. La console ne présente jamais la Forge
  comme utilisable avant le retour de `/healthz` puis de `/readyz`.

**Parcours de l'assistant.** Chaque phase affiche `à faire`, `en cours`,
`terminée`, `avertissement` ou `échec`, avec la sortie utile au fil de l'eau :

1. **Accès et relevé initial** — vérifier l'identité de la machine, le système,
   l'architecture, l'accès Internet, l'espace libre et un droit d'administration
   non interactif ; relever ce qui est déjà installé sans rien modifier.
2. **Plan d'installation** — montrer ce qui sera conservé, installé ou configuré
   et recueillir les valeurs de la Forge : nom du pool et du bridge, réserves CPU
   et mémoire, plafond ARC, ports réservés et réglages facultatifs de `sparkd`.
   Les défauts viennent du contrat de déploiement, jamais du composant d'écran.
3. **Choix du stockage** — chercher d'abord un pool Incus conforme et proposer de
   le réutiliser. À défaut, inventorier une paire de périphériques bloc réellement
   libres et sans signature pour la disposition native en miroir ; ne jamais
   proposer le disque racine, un périphérique monté ou porteur de données. S'il
   n'existe aucune paire sûre, proposer la disposition sur fichier dans le
   système de fichiers courant, comme sur `spark-experiment`, avec emplacement,
   taille, espace disponible et avertissement explicite : quotas et instantanés
   fonctionnent, mais ZFS ne protège alors pas le miroir contre la corruption
   silencieuse. Aucun périphérique n'est effacé ni choisi automatiquement.
4. **Dépendances et runtimes** — installer les paquets système requis, le dépôt
   amont et Incus ≥ 6.19, ZFS, Python/venv/pip et Caddy. Une version Incus trop
   ancienne est remplacée avant la création du moindre Spark, conformément à
   SPK-31.
5. **Socle de la Forge** — initialiser Incus si nécessaire ; créer ou retenir le
   pool choisi avec compression ; poser et persister `zfs_arc_max` ; créer le
   bridge privé, le NAT et la plage DHCP disjointe ; régler Caddy et son API
   locale ; poser les règles réseau et SSH retenues par SPK-55. Chaque sous-étape
   est idempotente et vérifie son état après écriture.
6. **Plan de contrôle** — installer `sparkd` depuis le paquet pip de SPK-66,
   écrire `/etc/sparkd/sparkd.env`, poser `spark.slice` et `sparkd.service`, faire
   `systemctl daemon-reload`, activer les unités au démarrage et démarrer le
   démon. Le dépôt n'est jamais copié sur la Forge.
7. **Recette finale** — exécuter la liste de préflight de SPK-26, appeler
   `/healthz` et `/readyz`, relever la topologie dans le registre, vérifier la
   build servie et rappeler les seules actions humaines restantes, notamment le
   DNS public. La Forge ne devient `prête` qu'après cette phase.

- **Progression réelle, pas animation locale** : l'hôte console diffuse des
  événements structurés produits par l'installation distante. Fermer puis
  rouvrir l'écran retrouve l'étape et le journal courants ; une déconnexion SSH
  marque l'étape interrompue et permet de reprendre après reconnexion. Deux
  installations simultanées sur la même Forge sont refusées.
- **Reprise** : relancer l'assistant relit d'abord l'état et saute les étapes déjà
  conformes. Il ne réinstalle pas un runtime sain et ne recrée jamais un pool.
  Une reprise après échec recommence à la première étape non conforme ; le
  registre, un pool existant et les instances éventuelles sont toujours
  conservés.
- **Engagements dangereux** : le plan complet est confirmé avant la première
  écriture. La création du miroir porte une confirmation séparée qui nomme chacun
  des deux supports et ce qu'il perdra — c'est la seule écriture destructive du
  parcours, la réutilisation d'un pool n'en produisant aucune. Une modification
  d'un service déjà présent est annoncée ; un constat ambigu bloque cette étape
  au lieu de deviner.
- Le geste reste borné : l'hôte console lance un installateur versionné avec des
  arguments validés, sans shell libre ni commande construite par le navigateur.
  Un mot de passe `sudo` demandé, une clé SSH refusée, un dépôt inaccessible ou
  un prérequis incompatible sont des résultats nommés, pas une invite cachée ni
  un faux succès. Le flux et le compte rendu filtrent les secrets.
- Articulation avec SPK-61 à décider dans la spécification : la clé restreinte ne
  doit pas retrouver un shell général. Si une garde SSH évolue pour porter ce
  geste, elle n'accepte que le contrat fermé de l'installateur, pas une commande
  construite depuis l'interface.
- DoD : depuis la console, une machine Ubuntu accessible en SSH devient une
  Forge complète sans copie du dépôt. Deux parcours réels sont joués : un sur
  **deux supports libres**, où l'assistant crée le miroir natif ; un sur une
  machine dont le **pool ZFS existe déjà**, où il le réutilise sans rien écrire —
  y compris le cas où le zpool est là mais qu'Incus l'ignore. Un troisième
  constat est vérifié sans être un parcours : une machine **inéligible** — un
  seul disque, ou un seul support libre — reçoit un refus nommé et aucune
  proposition de repli. La progression de chaque phase est observée ; Incus, ZFS, bridge, DHCP, Caddy, durcissement, paquet pip,
  unités systemd et configuration sont vérifiés ; les trois sondes (`SSH`,
  `/healthz`, `/readyz`) deviennent vertes et la topologie est relevée. Une panne
  au milieu est reprise sans refaire les étapes conformes ; un second lancement
  ne détruit ni pool, ni registre, ni instance ; refus d'autorisation, absence
  d'Internet, périphérique occupé et échec pip gardent un diagnostic exploitable.
  Tests de l'installateur et de l'hôte, parcours E2E, captures desktop/mobile et
  manuel M2/M3 mis à jour.

### [x] SPK-69 · Mettre à jour `sparkd` à distance et recharger son unité

**Arbitrage du responsable, 2026-09-14 : la perturbation réversible est
AUTORISÉE. FAITE le même jour, et c'est le dernier écart de l'unité.**

Les deux estampilles ont été neutralisées sur la Forge de test : `build.json`
vidé, et la version du paquet installé ramenée à `0.0.0` dans ses métadonnées —
c'est elle qui prime, et c'est elle qu'aucune installation normale ne peut
produire sans commit. Relevé de la Forge pendant la perturbation :

```
"build": {"commit": null, "version": "0.0.0+inconnue", "installed_at": null}
```

Le produit refuse au passage de présenter `0.0.0` comme une version plausible et
rend `0.0.0+inconnue` — c'est le §40.2 appliqué, et il n'avait jamais été vu à
l'œuvre sur matériel réel.

**Ce que l'écran a rendu, observé** (`Code déployé`) :

> ● **Build non estampillée** — *Cette Forge ne dit pas quel code elle exécute.
> Réinstallez-la pour le savoir.*
> Version installée : `0.0.0+inconnue` · Dépôt de ce poste : `d6eca2125efb sur main`

Et **un seul bouton, « Comparer à nouveau »** : aucun bouton de mise à jour. Les
**quatre** verdicts non sûrs ont donc été observés sur une Forge réelle sans
qu'aucun n'expose de geste. La DoD est close.

**Restauration vérifiée** : réinstallation du paquet depuis git, `build.json`
revenu à `d6eca2125`, version `0.post1.dev791+gd6eca2125`, préflight 14/14. La
perturbation n'a jamais arrêté `sparkd` — elle ne changeait que ce que la Forge
**dit** d'elle-même, pas ce qu'elle fait.

**Suite de SPK-68, demandée le 2026-08-21.** Quand une Forge déjà joignable dit
que sa build est en retard sur le dépôt du poste, l'écran sait le signaler
(SPK-53) mais oblige encore à se connecter à la machine et à rejouer le
déploiement. Avec l'installation par pip de SPK-66, cette mise à jour doit être
un geste de la console, pas une procédure parallèle.

- Dépend de : SPK-53 pour le verdict de version, SPK-66 pour l'artefact et
  SPK-68 pour le transport et le contrat d'administration à distance.
- Portée : proposer « Mettre à jour `sparkd` » **seulement** quand la comparaison
  établit que la build de la Forge est un ancêtre de celle du poste. Une build
  locale en retard, une histoire divergente, une build inconnue ou l'absence de
  dépôt ne proposent jamais une mise à jour : l'action pourrait régresser ou
  remplacer un code dont la console ne connaît pas l'origine.
- Après une confirmation qui nomme l'interruption brève du plan de contrôle,
  l'hôte console exécute le chemin de mise à jour du paquet : `pip install -U`
  de la source retenue par SPK-66, mise à jour des unités qu'elle fournit,
  `systemctl daemon-reload`, puis redémarrage de `sparkd`. Aucune commande libre,
  aucun mot de passe et aucun jeton ne traversent le navigateur.
- Le résultat n'est un succès qu'après reconnexion et lecture de `/healthz`,
  `/readyz` et de la build : la version servie doit avoir changé dans le sens
  attendu. Un téléchargement réussi suivi d'un service arrêté, d'une sonde
  dégradée ou d'une version inchangée est un échec qui conserve son diagnostic.
  Le contrat décide aussi le retour arrière vers la version précédente et le
  mesure ; un redémarrage seul ne vaut pas mise à jour.
- DoD : une Forge de banc en retard est mise à jour par l'écran, `daemon-reload`
  et le redémarrage sont observés, puis la build et les sondes concordent ; les
  quatre verdicts non sûrs n'exposent aucun bouton ; une erreur pip et un échec
  au redémarrage restent lisibles sans masquer la dernière build connue ; un
  retour arrière est joué ; tests d'hôte et de composant, parcours E2E, captures,
  journal d'administration et manuel M2/M4/M8 mis à jour.

**Livré et éprouvé sur la Forge réelle le 2026-08-22.** Le parcours a mis à
jour `c5bff4e28` jusqu'à `6ab7974f9`, joué un retour volontaire, gardé un échec
pip sans mutation, puis provoqué un échec réel de redémarrage : les sept phases,
la tentative automatique de retour et la dernière build connue sont restées
lisibles. Après retrait du drop-in de preuve, la Forge est revenue `ready` et la
mise à jour a réussi. Les verdicts *poste en retard*, *build étrangère* et
*aucun dépôt* ont été observés contre cette Forge sans bouton. Reste à observer
*build non estampillée* sur une Forge réelle : neutraliser temporairement les
deux estampilles du paquet a été refusé par la garde d'exécution, et aucune
installation normale actuelle ne peut produire cet état. L'unité reste `[~]`
jusqu'à une autorisation explicite de cette perturbation réversible ou la mise à
disposition d'une Forge réellement non estampillée.

### [x] SPK-70 · Terminal interactif fiable et sessions visibles

**Besoin exprimé le 2026-08-21.** Le terminal intégré affiche actuellement les
séquences de contrôle ANSI telles quelles — par exemple `\x1b[1;34m`,
`\x1b[m` ou `\x1b[6n` — au lieu d'interpréter les couleurs, les effacements,
les déplacements du curseur et les demandes de position. Une console qui rend
ces octets littéralement devient illisible et ne peut pas servir d'outil
d'exploitation.

Le même écran n'offre aujourd'hui qu'un champ texte séparé pour saisir les
octets. Ce détour casse les usages attendus d'un terminal — curseur, sélection,
copier-coller, touches de contrôle et raccourcis — et n'a pas lieu d'être. La
frappe doit se faire directement dans la grille du terminal, comme dans un vrai
terminal local. Il manque aussi une vue des sessions encore ouvertes : l'opérateur
doit retrouver toutes les sessions vivantes — terminal d'un Spark, terminal d'un
conteneur et dépannage — sans devoir deviner quel onglet les porte.

- Dépend de : SPK-43 pour le transport et le cycle de vie des terminaux, SPK-45
  pour le terminal d'un conteneur. Étend leur contrat sans changer le transport
  SSH existant.
- **Émulateur de terminal complet** : remplacer l'affichage texte et son champ de
  saisie séparé par un composant éprouvé, compatible xterm/ECMA-48 (par exemple
  `xterm.js`), et ne pas tenter de réimplémenter ce protocole dans l'application.
  Il interprète notamment SGR (couleurs et attributs), retour chariot,
  effacement, positionnement du curseur et réponse à `DSR 6` (`CSI 6 n`). Le
  clavier, les touches de contrôle et de fonction, le collage, la sélection et
  la copie se font dans la grille ; les octets reçus sont envoyés sans les
  transformer au transport existant. La taille de la grille envoyée au
  pseudo-terminal et celle rendue à l'écran restent cohérentes ; aucun `stty
  rows … cols …` injecté par la console ne doit devenir du texte parasite. Le
  repli lecteur d'écran garde une restitution lisible et sûre, sans exposer les
  séquences brutes.
- **Confidentialité et audit** : la frappe directe ne devient pas un historique.
  SPK-43 continue d'interdire de retenir les frappes ou la sortie — jamais de
  clé privée, jeton, mot de passe ou valeur d'environnement en clair. Le journal
  d'audit durable trace uniquement l'ouverture et la fermeture de la session,
  avec son acteur, sa cible, son chemin et sa durée.
- **Registre de sessions** : un panneau à gauche, visible depuis la console,
  liste toutes les sessions ouvertes de l'utilisateur sur toutes les Forges :
  type (Spark, conteneur ou dépannage), Forge, Spark, conteneur éventuel, chemin
  réel, heure d'ouverture, dernière activité et état. Une ligne sélectionne la
  session correspondante ; une fermeture explicite demande confirmation et tue
  le processus distant. Le registre se met à jour à l'ouverture, l'inactivité,
  la fermeture distante, le changement d'onglet et la déconnexion de la Forge ;
  il ne ressuscite jamais une session terminée. En vue étroite, il devient un
  tiroir accessible plutôt qu'un panneau qui masque le terminal.
- **Identité de la surface** : une session reste attachée à sa Forge et à son
  Spark ; le nom identique de la facette ne constitue jamais une raison de
  présenter le shell de A sous la fenêtre de B.
  **RÉVISÉ par SPK-75 le 2026-09-02** : naviguer de `Spark A / Terminal` vers
  `Spark B / Terminal` ne tue plus la session de A. Les deux vivent, et le
  widget les montre toutes les deux. La règle d'origine tuait A, et c'est
  précisément ce qui faisait perdre le travail au moindre changement de page.
- Ce que l'unité ne fait pas : elle ne fournit pas un shell libre sur une Forge,
  ne conserve pas un historique de commandes et ne transforme pas le journal
  d'audit en enregistreur de frappes.
- DoD : un parcours E2E exécute `ls --color=always` et montre les couleurs sans
  aucune séquence `ESC[` visible ; un second prouve que les requêtes de position
  du terminal reçoivent une réponse et que le curseur reste cohérent après un
  redimensionnement ; un parcours saisit directement dans la grille, utilise une
  touche de contrôle et colle une commande, puis constate les mêmes octets dans
  le Spark ; un test prouve que le journal d'audit ne contient ni frappe ni
  sortie ; un parcours ouvre un terminal de Spark et un de conteneur, les voit
  tous deux dans le panneau, ferme l'un depuis ce panneau et constate que seul
  son processus distant meurt ; fermeture distante, inactivité et déconnexion
  retirent chacune la ligne ; un parcours passe directement du terminal d'un
  Spark à celui d'un autre et constate la fermeture du premier. Le script de
  sélection du contexte Docker est soumis au vrai parseur `sh`, afin qu'un
  relevé positif ne puisse pas coexister avec un onglet cassé par une syntaxe
  invalide ; captures desktop/mobile et manuel M8 mis à jour.

---

### [x] SPK-71 · La tranche des Sparks délègue ses contrôleurs, sur le systemd d'aujourd'hui

**Arbitrage du responsable, 2026-09-14 : le redémarrage est AUTORISÉ.**

**FAIT le 2026-09-14, et c'est la preuve qui manquait.** Les six cellules
arrêtées proprement — `void-98` a demandé `--force`, runit n'honorant pas le
signal d'arrêt qu'Incus envoie —, puis `systemctl reboot`. Au retour :

| | avant le redémarrage | après |
|---|---|---|
| `spark.slice/cgroup.controllers` | `cpuset cpu io memory hugetlb pids rdma misc dmem` | `cpuset cpu io memory pids` |
| `spark-delegation.service` | active, enabled | **active, enabled** |
| préflight `RUN-SLICE` | ok | **ok** — *« controleurs cpuset cpu io memory pids, static, delegation enabled »* |

La liste rétrécit, et c'est le résultat ATTENDU, pas une perte : les contrôleurs
supplémentaires venaient du repli écrit une fois par l'installation
(`+cpu +cpuset +memory +io +pids` dans `subtree_control`, plus ce que le parent
portait). Après un démarrage propre, la tranche porte **exactement** ce que
`Delegate=` de l'unité déclare. C'est la démonstration que la délégation vient de
l'unité et non d'une écriture d'installation — précisément ce que l'unité
affirmait et ne pouvait pas prouver.

Préflight complet au retour : **14 contrôles, 0 bloquant**. Les six cellules ont
été redémarrées et ont retrouvé leurs adresses.

**Un écart de conduite à noter** : la Forge a mis **une vingtaine de minutes** à
revenir, muette sur SSH, HTTP et ICMP pendant tout ce temps. Rien n'indique une
cause imputable au produit — aucun changement de réseau, de pare-feu ni de
démarrage n'avait été déployé —, et le préflight est vert au retour. Le fait est
consigné parce qu'il change ce qu'il faut dire à qui redémarrera la prochaine
fois : **prévoir vingt minutes, pas deux.**

**Trouvé le 2026-09-01 sur la Forge réinstallée**, et c'est la promesse centrale
du produit qui tombait en silence. Après réinstallation depuis le schéma JSON, la
machine est passée à **Ubuntu 26.04.1 / noyau 7.0.0-15 / systemd 259**. Le
préflight rend `RUN-SLICE` rouge : `controleurs delegues : ''`.

- Spécification : `docs/DAT.md` **§32.4 ter** (le mécanisme retenu), §32.4 (la
  tranche survit au redémarrage), §32.4 bis (systemd est l'autorité).
- **Cause mesurée.** `spark.slice` s'en remettait à `CPUAccounting=` /
  `MemoryAccounting=` / `IOAccounting=` et ne portait **aucun `Delegate=`**.
  systemd 259 a retiré `CPUAccounting=` — il le journalise mot pour mot. Avec
  `Delegate=no` et zéro unité fille, systemd n'active jamais `cpu`/`cpuset`/
  `memory` dans le `subtree_control` de la tranche, et l'efface à chaque
  réalisation de l'arbre.
- Les trois options d'`Accounting` n'ont d'ailleurs **jamais** peuplé le
  `subtree_control` de la tranche elle-même, seulement celui de son parent. Le
  mécanisme sur lequel l'unité reposait n'était donc pas seulement périmé : il
  était mal compris. Les garder entretiendrait la croyance qui a produit le
  défaut.
- **L'écriture unique de `install.py` ne suffit pas et ne peut pas suffire** :
  le journal d'installation montre `control` `done` et `verification` `failed` à
  la **même seconde**, `22:01:38`. `systemctl enable` puis `restart sparkd`
  réalisent l'arbre entre les deux et remettent le fichier à vide.
- **Conséquence si on ne corrige pas** : les limites posées par Incus ne
  s'appliquent pas *dans* la tranche ; la réservation redevient proportionnelle
  sans qu'aucun contrôle ne rougisse une fois le préflight passé outre. Aucun
  locataire lésé au moment du constat — la Forge portait **zéro Spark**.
- **Premier correctif ESSAYÉ PUIS INFIRMÉ, le 2026-09-01** : poser
  `Delegate=cpu cpuset io memory pids` sur la tranche. Déployé sur la Forge, il
  n'a rien changé — `systemctl show spark.slice -p Delegate` rend `no` alors que
  l'unité porte la directive, et rien ne le signale. **`Delegate=` est ignoré
  sur une tranche** : la délégation n'est honorée que pour les unités de service
  et de portée.
- **Correctif retenu, mesuré** : le paquet pose `spark-delegation.service`, une
  unité `Slice=spark.slice` portant `Delegate=cpu cpuset io memory pids`. Le
  manuel le dit à la phrase suivante — « *any controllers that are delegated
  will be enabled for the parent and sibling units of the unit with
  delegation* » — donc ce n'est pas la tranche qu'on délègue, mais une unité
  DEDANS. Relevé sur la Forge : unité démarrée → `cpuset cpu io memory pids`,
  après `daemon-reload` → inchangé, unité arrêtée → vide. C'est l'arrêt qui
  établit la causalité.
- Elle ne rend aucun service : elle n'existe que pour son cgroup. Un processus
  **vivant** est nécessaire — un cgroup sans tâche disparaît, et avec lui la
  raison qu'a systemd d'activer les contrôleurs chez le parent.
- **Pourquoi rien ne les réclamait** : les Sparks ne sont pas des unités systemd,
  Incus les place par `lxc.cgroup.dir.container`. Le défaut n'attendait donc pas
  une Forge vide : une Forge pleine l'aurait subi au premier `daemon-reload`.
- Les trois `…Accounting=` sont retirés, et `Delegate=` n'est **pas** posé sur la
  tranche, avec le motif écrit dans l'unité pour que personne ne le rajoute.
- Le repli d'écriture directe de `install.py` et la réaffirmation par
  `cgroup.ensure_delegation()` **restent**, et ne sont plus que cela : ils
  tiennent jusqu'à la prochaine réconciliation.
- Ce que l'unité ne fait pas : elle ne change ni la loi de poids du §32.2, ni la
  pose du poids par `systemctl set-property` (§32.4 bis).
- DoD : un test unitaire prouve que `spark-delegation.service` est
  `Slice=spark.slice`, porte les cinq contrôleurs et garde un processus vivant ;
  un test prouve que la tranche ne porte **pas** `Delegate=` ni aucun
  `…Accounting=` ; un test prouve que `RUN-SLICE` refuse des contrôleurs que
  rien ne maintiendra ; sur la Forge réelle, `subtree_control` contient
  `cpuset cpu io memory pids` **après un `daemon-reload`** — la vérification qui
  compte est celle d'après la réconciliation (§32.4 bis) — et le préflight rend
  `RUN-SLICE` vert.

**PROUVÉ SUR LA FORGE le 2026-09-01**, par le chemin réel du produit — paquet
depuis `main`, puis `sparkd.forge_install` :

```
systemctl show spark-delegation.service -p DelegateControllers
                              → cpu cpuset io memory pids
subtree_control               → cpuset cpu io memory pids
après daemon-reload           → cpuset cpu io memory pids
après restart de sparkd       → cpuset cpu io memory pids
après systemd-run transitoire → cpuset cpu io memory pids
```

Le préflight rend **13 contrôles, 0 bloquant, 0 signalé** — vert intégral pour la
première fois sur cette Forge. `RUN-SLICE` relève « presente, controleurs cpuset
cpu io memory pids, static, delegation enabled ».

**Reste avant `[x]`, et une seule chose** : la preuve du **redémarrage**. L'unité
est `enabled` et §32.4 exige qu'elle revienne d'elle-même, mais la machine n'a
pas été redémarrée.

**La raison de ce report a CHANGÉ, et l'ancienne est levée.** Elle était le
`grub-pc` à moitié configuré par l'installation de l'hébergeur : rebooter une
machine nue distante dans cet état n'était pas un risque à prendre. SPK-84 a posé
le contrôle `PKG-DPKG`, et le préflight relevé sur la Forge le 2026-09-08 rend
*« Système de paquets cohérent — aucun paquet en défaut »*. `dpkg` est sain, la
Forge a d'ailleurs été réinstallée depuis (§ baseline du contrat de déploiement).

**Ce qui reste, et c'est autre chose** : la Forge de test porte un Spark **en
service**, et redémarrer l'arrête. Le geste appartient au responsable —
SPK-87 le dit de son côté dans les mêmes termes. Il ne demande plus d'attendre
quoi que ce soit : seulement d'être autorisé, et de choisir son moment.

---

### [x] SPK-72 · Le préflight lit la configuration SSH EFFECTIVE, pas un seul fichier

**Trouvé le 2026-09-01, en diagnostiquant SPK-71.** Le contrôle `SSH-X11`
signalait `X11Forwarding yes` sur une Forge où `sshd -T` répond
`x11forwarding no`. Faux positif **structurel**, et pas un cas limite.

- Spécification : `docs/DAT.md` **§48.2** (ce que le préflight vérifie).
- Cause : `x11_sans_usage` lisait `/etc/ssh/sshd_config` seul. Or
  `phase_foundation` écrit sa règle dans `/etc/ssh/sshd_config.d/90-spark.conf`,
  et le fichier principal garde le `X11Forwarding yes` de la distribution. Le
  contrôle ignorait donc précisément le fichier que l'installateur écrit
  lui-même : il ne pouvait **jamais** passer au vert sur une Forge correctement
  installée.
- Le coût réel n'est pas le verdict : c'est qu'un préflight qui ment sur un
  contrôle apprend à passer outre les treize autres.
- Correctif : interroger la configuration effective par `sshd -T`, qui applique
  les fragments et la règle du premier gagnant. La lecture du fichier reste en
  **repli** pour un hôte où `sshd` n'est pas invocable, et le relevé dit alors
  laquelle des deux sources a parlé.
- DoD : un test prouve le vert quand `sshd -T` rend `x11forwarding no` alors que
  `/etc/ssh/sshd_config` porte encore `yes` — le cas réel de la Forge ; un test
  prouve l'avertissement quand `sshd -T` rend `yes` ; un test prouve le repli sur
  le fichier quand `sshd -T` échoue, et `INCONNU` quand aucune source ne répond ;
  sur la Forge réelle, `SSH-X11` est vert et le préflight est **intégralement**
  vert.

**CLOSE le 2026-09-01.** Les cinq preuves unitaires passent. Sur la Forge,
`SSH-X11` relève « désactivé (sshd -T) » alors que `/etc/ssh/sshd_config` porte
toujours `X11Forwarding yes` à sa ligne 113 — c'est exactement le cas qui
rendait le contrôle faux. Le préflight rend 13 contrôles, 0 bloquant,
**0 signalé**.

---

### [x] SPK-73 · L'amorce d'une Forge est un artefact versionné et rejouable

**Arbitrage du responsable, 2026-09-14 : l'amorce est rejouée sur la Forge
ACTUELLE. FAIT le même jour — `CODE=0`, six phases, registre intact.**

Le blocage d'origine — `dpkg` incohérent sur l'image de l'hébergeur — avait cessé
d'être vrai : la Forge a été réinstallée depuis, et `PKG-DPKG` rend « aucun paquet
en défaut ».

**Un écart trouvé en préparant le rejeu** : le script du dépôt et celui de la
Forge n'étaient **plus identiques**. L'unité affirmait pourtant « identique bit
pour bit (`sha256` comparé) » — vrai le 2026-09-01, faux depuis que SPK-84 y a
ajouté la préparation de GRUB sur RAID. Une Forge amorcée le 1er septembre garde
le script de ce jour-là : c'est normal, `cloud-init` ne le repose pas, et c'est
précisément ce que la procédure de rejeu existe pour corriger. Le script du dépôt
a donc été posé — `sha256` de nouveau identique — **puis** rejoué.

**Le second passage, mesuré** :

| Phase | Verdict |
|---|---|
| `access` | done — plan version 1 et Forge concordants |
| `dependencies` | done — **`changed: false`**, Incus 7.4 |
| `storage` | done — **`changed: false`**, pool `spark`, ARC 16 Gio |
| `foundation` | done — **`changed: false`**, bridge `sparkbr0` |
| `control` | done — `changed: true`, le paquet est réinstallé |
| `verification` | done — préflight 14 contrôles 0 bloquant, `healthz` ok, `readyz` ready, schéma 15 |

Les quatre premières phases ne changent **rien** : c'est l'idempotence, mesurée
plutôt qu'affirmée. Seule `control` change, parce qu'elle réinstalle le paquet,
ce qui est son travail.

**Le registre est intact, au sens qui compte.** Le fichier a grossi de 8 Kio —
`sparkd` a redémarré et journalisé, ce que toute base SQLite vivante fait. Mais
la table `spark` est **strictement identique**, empreinte comprise :

```
avant : 3aa16ac86ae838d6a929cad747115559
après : 3aa16ac86ae838d6a929cad747115559
```

Six Sparks, mêmes états, mêmes quotas, mêmes adresses, mêmes images. Aucun n'a
été arrêté, et aucun n'a été réinitialisé.

**Demandé par le responsable le 2026-09-01** : « les serveurs sont désormais
créés au format JSON et le cloud-init doit être idempotent — rejouable, il remet
l'installation d'aplomb sans réinitialiser les Sparks existants ».

- Spécification : `docs/DAT.md` §50.4-§50.6 (l'exécuteur fermé), `README.md`
  (schéma de partitionnement et amorçage), `docs/AGENT_RUNBOOK.md` §A.
- Constat : le script d'amorce n'existait **que sur la machine**
  (`/opt/spark-amorce.sh`), produit par le `user_data` du serveur. Ni versionné,
  ni relisible en revue, ni testable. Une Forge ne pouvait pas être reconstruite
  depuis le dépôt.
- L'idempotence, elle, est déjà réelle et se démontre plutôt qu'elle ne
  s'ajoute : gardes `zpool list || import`, `incus storage show || create`,
  `[ -x venv ] ||` ; exécuteur `forge_install` fermé, stockage `kind: reuse` et
  `destructive: false` ; `install.py` ne touche jamais `/var/lib/sparkd/spark.db`
  et les migrations sont additives.
- Ce qui manquait est la **procédure de rejeu** : `runcmd` ne s'exécute qu'une
  fois par instance ; le rejeu passe par `sudo /opt/spark-amorce.sh`, jamais par
  `cloud-init` seul. Non écrit, ce détail transforme un correctif en
  réinstallation.
- Ce que l'unité ne fait pas : elle ne rend pas `runcmd` réexécutable par
  `cloud-init`, et ne provisionne aucun serveur — la création reste le geste de
  l'hébergeur.
- DoD : le script vit dans `deploy/cloud-init/` avec son en-tête `@spec` ; un test
  le soumet au vrai parseur `sh` pour qu'une syntaxe invalide ne puisse pas
  passer la revue ; le `README.md` documente le rejeu et ce qu'il préserve ; sur
  la Forge réelle, un second passage complet se termine **sans erreur** et laisse
  le registre intact.

**Fait le 2026-09-01** : le script est versionné sous `deploy/cloud-init/`, avec
son gabarit `user-data`, et il est identique bit pour bit à celui posé sur la
Forge (`sha256` comparé). Sept preuves unitaires le couvrent, dont le passage au
vrai parseur `sh`, l'absence de tout geste destructeur sur le pool et l'absence
de toute mention du registre dans le CODE — cette dernière a d'ailleurs échoué
d'abord sur un commentaire du script, ce qui a fait distinguer la prose du code
dans la preuve elle-même. La **queue** de l'amorce (paquet + exécuteur, sans la
tête `apt`) a été rejouée deux fois sur la Forge : `changed: false` sur
`dependencies`, `storage` et `foundation`, registre intact, `{"sparks":[]}`
inchangé.

**BLOQUÉ avant `[x]` par un défaut de la MACHINE, pas du produit.** Le passage
complet échoue à sa première commande `apt-get install`, parce que l'image de
l'hébergeur a laissé `dpkg` dans un état incohérent :

```
grub-pc  iF  (half-configured)   grub2  iU  (unpacked, non configuré)
postinst : mdadm: /dev/md does not appear to be an md device
           grub-install: error: ioctl RAID_VERSION error
```

`grub-pc/install_devices` est **vide** avec `cloud_style_installation: true`, et
le postinst sonde un `/dev/md` qui n'est pas un nœud de périphérique. Aucun
`apt-get install` ne peut aboutir tant que ce paquet n'est pas configuré — donc
aucune amorce complète non plus.

Relevé pour l'arbitrage, en lecture seule : GRUB est **déjà** dans le MBR de
`/dev/sda` et `/dev/sdb`, `/boot/grub/i386-pc` existe, les deux disques portent
une partition `BIOS boot` de 512 Mio, et la machine démarre. Poser
`grub-pc/install_devices` sur les deux disques puis `dpkg --configure -a`
réécrirait le même GRUB sur les mêmes disques. La décision revient au
responsable : c'est du chargeur d'amorçage sur une machine nue distante.

---

### [x] SPK-74 · Le Spark présente une identité SSH, et la console en donne la clé publique

**Demandé par le responsable le 2026-09-01** : « d'un bouton on crée une clé
privée SSH, la clé publique est visible dans l'interface et copiable au
presse-papier, pour que je puisse ensuite ajouter la clé du Spark au dépôt GitHub
concerné ».

Le besoin est le **sens inverse** de SPK-11. Les clés de SPK-11 laissent entrer
dans un Spark ; celle-ci laisse le Spark **sortir** — se présenter à GitHub pour
cloner un dépôt privé, en clé de déploiement. Confondre les deux mettrait une
clé d'accès là où il faut une identité, et l'écran le dirait mal.

- Spécification : `docs/DAT.md` **§17.5** · `docs/SCHEMA.md` §7 (ce qui n'y entre
  pas) · `docs/DESIGN_SYSTEM.md` (section, copie au presse-papier) ·
  `docs/MANUAL_PLAN.md` M6 (déployer sa pile, donc cloner un dépôt privé).
- Dépend de : SPK-11 pour l'écran des clés qui l'accueille, SPK-54 pour
  `exec_capture`, qui est le seul moyen de faire naître la clé **dans** la
  cellule.

**La clé privée ne quitte jamais le Spark, et ne peut pas le quitter.** Elle naît
dans la cellule par `ssh-keygen`, y reste, et rien ne la lit — ni l'API, ni la
console, ni le journal d'audit. C'est la règle du §17.2 tenue par la
construction et pas par la consigne : le registre porte une contrainte
`CHECK (public_key NOT LIKE '%PRIVATE KEY%')`, et ici on ne lui demande même
rien.

- **Pas de seconde vérité.** L'identité n'est pas recopiée au registre : la
  cellule en est la source, et la console la relit. Une copie au registre
  divergerait dès qu'on régénère la clé à la main dans le Spark, et l'écran
  afficherait alors une clé publique qui n'ouvre plus rien.
- **Un Spark éteint ne ment pas.** La clé ne se lit que dans une cellule qui
  tourne. Éteint, l'écran dit « Spark arrêté », pas « aucune identité » : §14.6
  du design system — ne pas confondre zéro, en cours et indisponible.
- **Régénérer est destructeur et se confirme.** Remplacer l'identité invalide la
  clé de déploiement déjà posée chez GitHub, et le dépôt cesse d'être clonable
  sans que rien sur la Forge ne le signale. Le geste demande donc la frappe du
  nom du Spark (SPK-63), et l'écran dit ce qui casse **avant** le geste. Créer
  une identité qui n'existe pas encore n'est, lui, pas destructeur et ne
  confirme pas.
- **La copie au presse-papier a un repli.** `navigator.clipboard` n'existe pas
  hors contexte sûr et peut être refusée. Le bloc reste donc sélectionnable et
  le bouton dit ce qui s'est passé — copié, ou « copie refusée, sélectionnez le
  texte ». Un bouton qui ne fait rien en silence est pire que pas de bouton.
- Ce que l'unité ne fait pas : elle ne pose aucune clé chez GitHub — aucun jeton
  d'API n'entre dans le produit —, ne gère pas plusieurs identités par Spark, et
  ne connaît ni `known_hosts` ni configuration `~/.ssh/config`.
- DoD : un test unitaire prouve que la génération refuse d'écraser une identité
  existante sans le drapeau de remplacement ; un test prouve que la clé privée
  n'apparaît dans aucune réponse ni dans le journal d'audit ; un test prouve que
  le relevé d'un Spark arrêté rend « indisponible » et non « absente » ; un test
  d'API couvre les trois codes — créée, déjà présente, Spark arrêté ; un test de
  composant prouve le rendu des trois états et la présence du bouton de copie ;
  un parcours E2E crée l'identité depuis l'écran des clés, lit l'empreinte,
  copie au presse-papier et vérifie le contenu copié ; la vérification visuelle
  part de l'accueil et passe par la souris et le clavier seuls ; manuel M6 et
  captures mis à jour.

**CLOSE le 2026-09-01.** 14 preuves serveur, 12 de composant, 3 parcours E2E
contre la pile réelle — création avec lecture du **presse-papier**, remplacement
par la frappe du nom avec la clé réellement changée côté cellule, et Spark
arrêté qui rend « illisible » sans offrir de créer. Contrat d'API régénéré ;
manuel M6 et sa capture posés.

**La vérification visuelle a trouvé un défaut que rien d'autre n'a vu**, et c'est
le cas du §12.3 du design system : la clé publique était affichée dans le même
conteneur que le fragment `ssh_config`, qui **défile**. Une clé n'a pas de
lignes — la capture l'a montrée coupée net au bord droit, en 1440 px comme en
390 px, alors que les 12 preuves de composant étaient vertes : elles cherchaient
la classe dans la chaîne rendue, pas ce qu'elle peint. Trois des quatre classes
écrites ne peignaient d'ailleurs **rien**, ce que la preuve `classes.test.js` a
dit dès qu'elle a été lancée. Corrigé en repliant la clé au lieu de la faire
défiler, et la règle est écrite : `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-15**.

---

### [x] SPK-75 · Le registre devient un widget flottant permanent, et un terminal survit à la navigation

- **Défaut trouvé et corrigé le 2026-09-02**, en éprouvant la navigation au
  clavier pendant SPK-77 : le widget est reconstruit toutes les trois secondes,
  et le focus qui s'y trouvait tombait sur `<body>`. La tabulation repartait du
  début de la page, sans que l'exploitant ait rien fait
  (`docs/DESIGN_SYSTEM.md` §14.3). Le focus est maintenant rendu au contrôle
  retrouvé par son **identité déclarée** — jamais par sa position, la liste
  changeant entre deux relevés. Preuve rouge avant correction, parcours E2E
  dédié.

**Constaté avec le responsable le 2026-09-02**, et mesuré avant d'être discuté :

```
terminal ouvert     → /api/terminal/sessions = 1, le panneau montre la ligne
clic sur « Forge »  → /api/terminal/sessions = 0, « Aucune session ouverte. »
```

Le shell est **tué par la navigation**. Ce n'est pas un défaut d'affichage :
c'est le contrat du §37.4.2, appliqué exactement. Et l'écran le dit lui-même —
« Quitter cet onglet **termine** la session ».

Deux reproches distincts, et il faut les traiter tous les deux.

- **Le panneau est impraticable là où il est.** C'est une colonne permanente
  d'environ 355 px, entre la navigation et le contenu, qui porte une carte et
  beaucoup de vide, et qui rétrécit la grille du terminal — l'écran même qu'elle
  accompagne.
- **Il est vide au moindre changement de page**, parce que la session n'existe
  plus.

- Spécification : `docs/DAT.md` **§37.4.2 révisé** (ce qui tue une session),
  **§37.4.8** (l'inventaire permanent et sa reprise) ·
  `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-04 révisé** et **SPK-DS-16** (le widget
  flottant) · `docs/MANUAL_PLAN.md` M8.
- Dépend de : SPK-70 pour le registre et le transport, SPK-43 pour la session,
  SPK-44 pour le relevé Docker.

**Ce qui tue une session, désormais.** Arbitrage du responsable, 2026-09-02 :
la fermeture explicite, l'inactivité de 15 minutes — le délai existe déjà et ne
change pas —, la mort du shell distant, et l'arrêt de la console. **Plus rien
d'autre.** Ni le changement de page, ni le rechargement, ni la fermeture de
l'onglet du navigateur. C'est ce qui rend « retrouver son terminal à la
reconnexion » possible : sans cela il n'y aurait rien à retrouver.

Le §37.4.2 disait l'inverse, et il le disait pour une raison qu'il faut nommer
plutôt qu'effacer : un shell root qui survit à son écran est un shell dont
personne ne se souvient. **Ce qui répond à ce risque n'est plus la mort à la
navigation, c'est le widget** : tant que la console tourne, tout shell vivant est
visible en permanence, en bas à droite, avec sa cible et sa dernière activité.
On ne l'oublie pas parce qu'on ne peut plus le perdre de vue. L'inactivité reste
le filet.

**Le widget.** Flottant en bas à droite, au-dessus du contenu, **toujours
visible**, sur toutes les routes. Il n'occupe plus de colonne et ne rétrécit plus
rien. Il porte l'inventaire de la Forge courante :

- **tous les Sparks, en permanence**, tant que la console est branchée à la
  Forge — ils sont déjà en mémoire, les lister ne coûte rien ;
- **les conteneurs d'un Spark quand on le déplie** : un relevé Docker à ce
  moment-là, rafraîchi tant qu'il reste déplié, et plus rien quand on le replie.
  Arbitrage du responsable : le §37.6 tient — un Spark qu'on ne regarde pas
  n'est jamais interrogé. Interroger Docker en boucle sur chaque Spark ferait
  exécuter une commande en continu chez chaque locataire ;
- une entrée qui porte une **session vivante** le montre, et un clic y retourne ;
  une entrée sans session ouvre un terminal. Le widget devient donc le point de
  départ des terminaux, pas seulement leur liste.
- Il se **replie** en une pastille qui compte les sessions vivantes, et son état
  replié/déplié survit au changement de page. En vue étroite il reste une
  pastille et son contenu s'ouvre au-dessus du contenu, jamais à côté.

**La reprise.** Au chargement de la console — donc après un rechargement, une
reconnexion du tunnel, ou la réouverture de l'onglet —, les sessions vivantes de
l'hôte sont relues et **réattachées** : le widget les montre, et ouvrir la
facette Terminal d'un Spark qui en porte une **reprend la sienne** au lieu d'en
créer une seconde.

- Ce que l'unité ne fait pas : elle ne retient toujours **aucun octet** de
  session (§37.5) — ni frappe, ni sortie, ni historique ; le widget ne montre
  que ce que `describe()` rend. Elle ne fait pas survivre un shell à l'arrêt de
  la console, et ne rend pas les sessions partageables entre deux postes.
- DoD : un test d'hôte prouve qu'un flux qui se ferme **ne tue plus** la session
  et qu'un second abonnement la retrouve ; un test prouve que l'inactivité et la
  fermeture explicite la tuent toujours ; un test de composant couvre le widget
  replié, déplié, avec et sans session, et un Spark déplié montrant ses
  conteneurs ; un parcours E2E ouvre un terminal, **change de page**, constate
  que la session vit encore et que le widget la montre, y revient par le widget
  et retrouve sa grille ; un parcours **recharge la page** et retrouve la
  session ; un parcours déplie un Spark et voit ses conteneurs sans qu'aucun
  autre Spark n'ait été interrogé ; vérification visuelle depuis l'accueil, en
  1440 px et en 390 px, widget replié et déplié ; manuel M8 et captures mis à
  jour ; le §37.4.2, SPK-DS-04 et la ligne de SPK-70 qui promettait la mort à la
  navigation sont **corrigés**, pas doublés d'une note.

**CLOSE le 2026-09-02.** Le reproche est vérifié avant d'être traité :

```
avant : terminal ouvert → sessions = 1 ; clic sur « Forge » → 0, panneau vide
après : terminal ouvert → sessions = 1 ; clic sur « Forge » → 1, widget la montre
```

29 preuves de route d'hôte — dont celle qui établit qu'un flux fermé ne tue plus
et qu'un second abonnement retrouve la session —, 11 de composant, 4 parcours
E2E nouveaux et 3 révisés, vérification visuelle en 1440 px et 390 px avec un
shell vivant montré depuis une autre page. Manuel M8 et sa capture.

**Deux défauts trouvés par la vérification, pas par la relecture** :

- le widget déplié **interceptait le clic** sur « Fermer la session » du
  terminal. Le parcours a refusé de cliquer en nommant l'élément qui
  s'interposait — la règle « le widget ne masque jamais une action du contenu »
  était écrite dans SPK-DS-16 et pas implémentée. La page réserve désormais la
  hauteur de la pastille ; déplié, le panneau recouvre volontairement, et la
  pastille le referme ;
- le widget rendait les états **bruts** — « running », « stopped » — pendant que
  le tableau voisin disait « En marche », « Arrêté ». Il emploie maintenant la
  même table (SPK-DS-01). Trouvé à la capture, pas aux preuves.

L'ancienne route de fermeture par balise est retirée : plus rien ne l'appelait.

---

### [x] SPK-76 · L'amorçage relève la famille de la cellule, et refuse ce qu'il ne sert pas

Signalé par le responsable le 2026-09-02, sur deux cellules réelles. `alpine-demo`
rend `Operation Incus en echec (POST …/exec) : Command not found`, et une cellule
Ubuntu 24.04 rend `L'installation de « docker » a échoué (code 1)` — en ayant
tout de même installé Docker.

Même cause, et elle est de spécification : le §42.6 a été écrit en regardant
`images:debian/13`, rien ne vérifiait que la cellule était celle-là, et le
catalogue du §33 en propose **quatre**. Trois des quatre images proposées par le
produit ne sont pas amorçables correctement, et rien ne le disait avant l'échec.

- Spécification : `docs/DAT.md` **§42.9** (écrite et committée avant la première
  ligne de code), §41.2 amendé, §42.6 et §42.7 mis en accord · manuel M6.
- Portée : relevé de `/etc/os-release` ; exécution en `sh -c` avec `PATH` posé,
  au lieu de `bash -lc` ; dépôt Docker amont construit depuis le relevé —
  distribution **et** suite — au lieu des constantes `linux/debian` / `trixie` ;
  `docker.list` jugé sur son **contenu** ; `docker-ce` venu d'un autre dépôt
  rendu `defect` ; refus `409 bootstrap_unsupported_os` pour une famille non
  servie ; `set -e` sur les scripts de pose et remontée du `stderr` dans
  `bootstrap_failed` ; le catalogue d'images dit ce que l'amorçage sait servir.
- **Hors périmètre, et c'est un choix** : servir Alpine. La doctrine du §41.2 —
  Docker vient du dépôt amont — n'y a pas d'équivalent : Docker ne publie aucun
  dépôt Alpine. Ce serait une seconde doctrine, à mesurer, pas une traduction de
  commandes (§42.9.5).
- Dépend de : SPK-54, dont elle corrige la spécification, et SPK-32 pour le
  catalogue qui propose les images.
- Point qui décide de l'unité : **un dépôt joignable n'est pas un dépôt juste.**
  `download.docker.com/linux/debian` publie réellement `trixie` ; posé sur une
  Ubuntu `noble`, `apt-get update` réussit et rien ne signale l'erreur avant
  qu'`apt` ne refuse les paquets. C'est pourquoi la détection porte sur la
  **correspondance** entre le dépôt et la cellule, jamais sur la présence du
  fichier.
- Second point, indépendant de la famille : **un script de pose sans `set -e`
  rend le code de sa dernière ligne.** Une installation ratée suivie d'un
  `systemctl` réussi rendait « succès ». Le défaut est symétrique de celui que
  le responsable a vu, et plus grave que lui.
- DoD : un amorçage réussit de bout en bout sur une cellule **Ubuntu 24.04** et
  sur une **Debian 13**, prouvé sur Forge réelle depuis le parcours canonique ;
  une cellule Alpine rend un refus qui **nomme** sa distribution, sans qu'aucune
  commande de pose ne soit exécutée — prouvé par un test qui compte les
  exécutions ; un `docker.list` pointant la mauvaise distribution est rendu
  `defect` puis réécrit ; un script de pose qui échoue en son **milieu** rend
  `bootstrap_failed` avec sa cause, prouvé par un test ; l'écran de création dit
  quelles images sont amorçables ; captures observées ; manuel M6 et M5 mis à
  jour ; `@spec` / `@verifies` posés.
**Implémentée et prouvée localement le 2026-09-02, puis ÉPROUVÉE SUR FORGE
RÉELLE le 2026-09-07 — les trois cellules exigées par la DoD.**

- Contrat écrit et poussé AVANT la première ligne de code (commit `e35be09`) :
  `docs/DAT.md` §42.9, §41.2 amendé, §42.6 et §42.7 mis en accord.
- Le relevé passe en `sh -c` avec son `PATH` posé ; le dépôt amont se construit
  depuis `/etc/os-release` ; `docker.list` et la version de `docker-ce` sont
  jugés sur leur CORRESPONDANCE avec la cellule ; `set -e` sur les poses, et le
  `stderr` remonte avec le code.
- **Trois défauts trouvés en chemin, aucun par les tests**, tous par la §16 du
  CLAUDE.md : le relevé d'un Spark débordait sur la fiche du suivant ; un échec
  cohabitait avec le verdict « cellule complète » ; un moteur dont le mode était
  illisible n'affichait rien. Détail au `docs/JOURNAL.md` du 2026-09-02.
- **Preuves** : 13 d'unité et d'API propres à l'unité (1058 vertes au total,
  hors une rougeur qui préexiste dans `main` sur l'admission au
  redimensionnement) ; 5 de composant ; 4 parcours E2E depuis l'accueil, dont
  le refus d'une Alpine qui COMPTE les exécutions pour prouver qu'aucune pose
  n'est partie ; captures `spk76-` en 1440 et 390 px, observées.
- Seed enrichi de `ubuntu-24` et `alpine-demo` : sans eux, le seed ne démontrait
  que le cas où l'amorçage fonctionne, et c'est ce biais qui a laissé passer le
  défaut.
- **ÉPROUVÉE SUR FORGE RÉELLE le 2026-09-07, et close.** Les trois preuves que la
  DoD réclamait sont faites sur la Forge de test, chacune depuis le parcours
  canonique — accueil, création, application, démarrage, puis amorçage :
  - **Ubuntu 24.04** (`rootless-mesure`) : dépôt réécrit en `ubuntu noble`,
    Docker 29.8.0, Compose v5.5.1, cellule complète. Déjà obtenu en enraciné le
    2026-09-02, refait ce jour en rootless ;
  - **Debian 13** (`debian13-mesure`) : dépôt `debian trixie`, Docker 29.8.0
    **enraciné**, Compose v5.5.1, cellule complète. Capture
    `spk76-forge-debian13-amorce.jpg` ;
  - **Alpine 3.21** (`alpine-mesure`) : le relevé rend un refus qui **nomme la
    distribution** — « L'amorçage ne sait pas servir *alpine*. Il installe SSH et
    Docker sur les distributions de la famille Debian » —, dit que la cellule
    reste utilisable, et **retire le bouton d'amorçage** au lieu de le laisser
    échouer. Vérifié dans la cellule ensuite : ni `docker`, ni `sshd`, ni dépôt
    posé. Rien n'a été exécuté. Capture `spk76-forge-alpine-refus.jpg`.
  Les trois cellules ont été supprimées après mesure.
- Reste à trancher avec le responsable : la **progression** pendant l'amorçage,
  signalée le même jour — « on n'a pas de *progress* quand on amorce un Spark ».
  Une pose complète dure plusieurs minutes derrière un `POST` synchrone muet.
  Une progression *honnête* exige que le serveur rende la main pendant qu'il
  travaille ; l'afficher sans cela serait une animation qui invente son
  avancement. Non couvert par cette unité, à spécifier séparément.

### [x] SPK-77 · L'inventaire DNS de la Forge, et le nettoyage des entrées perdues

Demandé par le responsable le 2026-09-02 : « on doit pouvoir lister depuis une
Forge tous les DNS qui pointent vers elle, retrouver vers quoi ils pointent ou
s'ils sont perdus, et nettoyer les entrées perdues ».

Un nom qui pointe vers la Forge n'est pas une donnée inerte : la Forge reçoit son
trafic. Sans route pour le servir, elle rend une erreur — ou le joker d'un autre
Spark le sert par accident.

- Spécification : `docs/DAT.md` **§38.8** (écrite et committée avant la première
  ligne de code), §38.2 révisé, §18.3 bis pour le rapprochement ·
  `docs/DESIGN_SYSTEM.md` §6.13, §14.5 · manuel M7.
- Dépend de : SPK-47 (les zones, le jeton, la garde), SPK-48 (le joker et sa
  préséance).
- Portée : une section `#/forge/dns` ; relevé des zones du compte, filtré aux
  seuls `A`/`AAAA` portant **exactement** l'adresse publique de la Forge
  courante ; rapprochement avec les routes déclarées ; deux verdicts ; sélection
  et suppression des entrées qu'aucune route ne sert.
- **Le périmètre est étroit par nécessité** (§38.8.1) : tout ce qui ne pointe pas
  vers cette Forge est hors sujet. Ce n'est pas une simplification, c'est ce qui
  borne le pouvoir de suppression.
- **« Aucune route ne le sert » n'est pas « inutile »** (§38.8.2) : le produit ne
  sait pas si l'exploitant sert ce nom autrement sur la Forge. Le libellé qui
  affirmerait l'inutilité ferait supprimer ce qui marchait.
- **Le §38.2 est révisé, pas contourné** (§38.8.3) : la règle « ne supprime
  jamais ce qu'il n'a pas posé » était inapplicable — le produit ne tient aucun
  registre de ses écritures. Elle est remplacée par quatre conditions, dont trois
  sont **reconstatées par le serveur** avant chaque suppression.
- **Le rapprochement se fait chez `sparkd`** (§38.8.4) : `covers` doit rester
  identique à ce que fait Caddy, et une seconde implémentation en JavaScript
  divergerait — au prix d'une suppression fausse. Nouvelle route
  `POST /v1/ingress/match`.
- DoD : test unitaire du filtre et des verdicts ; test d'API prouvant qu'une
  suppression est **refusée** quand l'entrée est servie, quand elle pointe
  ailleurs, et quand elle n'est pas un `A`/`AAAA` — la preuve passe par l'API,
  pas par l'écran ; parcours E2E depuis l'accueil contre le doublon local, y
  compris le refus ; captures observées ; manuel M7 mis à jour ; `@spec` /
  `@verifies` posés.
- **Implémenté et vérifié en local le 2026-09-02**, statut `[~]` : 12 preuves du
  module d'inventaire, 7 preuves d'API — dont les trois refus, prouvés par l'API
  et non par l'écran —, 6 preuves du rapprochement côté `sparkd`, 14 preuves
  d'écran, 1 parcours E2E depuis l'accueil, captures observées en 1440 px et
  420 px.
- **CLOSE le 2026-09-07.** Le commit `179991b` a livré le code le 2026-09-02, et
  l'**OP-14** est appliquée : la Forge de test exécute une build postérieure à
  l'unité, `POST /v1/ingress/match` y rend `200`, et le message « cette Forge
  exécute un `sparkd` antérieur à SPK-77 » a disparu de l'écran.
  **Éprouvée sur la Forge réelle le 2026-09-07, depuis le parcours canonique** —
  accueil, puis Forge → DNS : la page relève les zones du compte, ne retient que
  les `A`/`AAAA` portant exactement l'adresse publique de la Forge, et rapproche
  chacun de ses routes. Trois entrées rendues, deux **servies** avec le nom du
  Spark qui les sert, une **« aucune route ne le sert »**. Le bouton de retrait
  reste inerte tant que rien n'est désigné. Aucune entrée n'a été supprimée : la
  zone appartient à un locataire, et le geste destructif n'était pas le sujet de
  la vérification. Capture observée (`spk77-forge-dns-reel.jpg`).
  **Ce que la mesure du 2026-09-02 avait établi reste vrai** et garde son sens :
  une Forge antérieure n'a pas cette route, l'appel y tombe sur
  `DELETE /v1/ingress/{domain}` et rend **405** ; la console le dit en nommant le
  geste au lieu de rendre un code nu, et la page reste inopérante jusqu'à la mise
  à jour — sans rapprochement, déclarer « perdu » offrirait de supprimer des
  routes en service.
- **Constaté au parcours, et corrigé** : deux défauts trouvés à la capture et non
  par relecture. Le doublon DNS du harnais servait les mêmes enregistrements pour
  **toutes** ses zones, faisant apparaître chaque nom deux fois ; et un nettoyage
  partiel — une entrée retirée, une refusée — se présentait comme un simple
  refus, en laissant à l'écran une liste périmée où le retrait déjà fait
  paraissait encore à faire.

### [x] SPK-89 · Corriger le port d'une route, sans la refaire

Constat du responsable le 2026-09-02 : « il n'est pas possible de modifier le
port d'affectation d'une route existante ». C'est exact : une route n'avait que
deux gestes, la déclarer et la retirer. Corriger un port supposait de retirer
puis redéclarer — donc de couper le service entre les deux, et de perdre
l'identifiant de la route, sa place dans le journal et la trace de ce qu'elle
avait dépassé.

- Spécification : `docs/DAT.md` **§18.3 ter** (écrite et committée avant la
  première ligne de code) · §18.4 (l'unicité porte sur le domaine), §18.5
  (l'écart reste visible), §35 (la protection), §21.1 (le journal) ·
  `docs/SCHEMA.md` §6 · manuel M7.
- Dépend de : SPK-12.
- Portée : `PATCH /v1/ingress/{domain}` qui change le **port** et le **TLS** ;
  `applied_at` remis à zéro puis réconciliation ; action de journal
  `ingress.update` portant l'ANCIENNE et la nouvelle valeur ; un geste
  « Modifier » sur chaque route de la facette.
- **Un port n'est pas une identité** : ce qui identifie une route est son
  domaine. Le port et le TLS sont des propriétés de la cible, et une propriété se
  corrige.
- **Le domaine et le Spark ne se modifient PAS** : changer le domaine créerait un
  doublon au lieu de déplacer (§22.4.7 ter) ; déplacer une route vers un autre
  Spark change qui répond sans que l'exploitant du premier l'apprenne — ce
  geste-là doit se voir dans le journal des deux, donc se fait en retirant et en
  déclarant.
- **Le journal porte l'avant ET l'après** : une entrée qui ne dirait que la
  nouvelle valeur ne permettrait pas de savoir ce qu'on a corrigé.
- **AUCUNE migration** : `target_port` et `tls` existent déjà, seule leur
  mutabilité est nouvelle.
- DoD : tests unitaires de la mise à jour, du refus sur Spark protégé, du refus
  d'un port hors bornes, et du journal qui porte les deux valeurs ; test d'API ;
  parcours E2E qui corrige un port depuis la facette et constate la nouvelle
  valeur dans le registre ET l'état « non appliquée » puis appliqué ; captures
  observées ; manuel M7 mis à jour ; `@spec` / `@verifies` posés.
- **CLOSE le 2026-09-07, et le backlog avait dérivé.** Livrée au commit `03c416f`
  du 2026-09-02 — `PATCH /v1/ingress/{domain}`, la modale « Modifier », six
  preuves d'API dont le port hors bornes, le domaine inconnu, l'`applied_at`
  remis à zéro et le journal portant l'avant et l'après, le parcours E2E qui
  corrige un port et constate l'identité conservée —, l'unité était pourtant
  restée `[ ]`. Le seul manque réel était les **captures**, ajoutées ce jour au
  parcours : `spk89-route-modale-modifier.jpg`, son état à 390 px, et
  `spk89-route-corrigee.jpg`. Observées.

### [x] SPK-88 · Une recette pose AUSSI sa route, et les trois blocs se ressemblent

Constat du responsable le 2026-09-02 : « quand on fait une recette DNS, pourquoi
je ne peux pas sélectionner un port sur le Spark ? et pourquoi la recette ne crée
pas la route ? Sans compter que la présentation et la vérif sont moches. »

**Le fait** : la recette ne l'a jamais fait — le §38.6.1 la définissait comme un
jeu d'enregistrements. Cette définition était trop étroite : la recette se lance
depuis les ROUTES d'un Spark, écrit une adresse qui désigne la Forge, et sans
route la Forge répond une erreur pour ce nom.

- Spécification : `docs/DAT.md` **§38.6.4 bis** et **§38.6.4 ter** (écrites et
  committées avant la première ligne de code), §38.6.1 révisé, §38.6.5 ·
  §18.4 (l'unicité), §26.3 (le port ne se devine pas) ·
  `docs/DESIGN_SYSTEM.md` §12.3 (une classe qui ne peint rien est un défaut) ·
  manuel M7.
- Dépend de : SPK-50 pour les recettes, SPK-12 pour la déclaration de route,
  SPK-83 pour le chemin d'écriture réemployé.
- Portée : `site-web` gagne un paramètre **port** et déclare les routes de son
  domaine et de son `www` ; l'aperçu montre l'état de chaque route comme il
  montre celui de chaque enregistrement ; le compte rendu rend le sort des deux
  familles ; un gabarit unique pour l'aperçu, le compte rendu et le relevé.
- **La route AVANT le DNS** (§38.6.4 bis) : les deux effets vivent sur deux
  systèmes, et l'ordre choisit le mode de panne. DNS d'abord, une route ratée
  laisse un nom qui pointe vers une Forge qui ne le sert pas — au pire capté par
  le joker d'un autre Spark. Route d'abord, un DNS raté laisse une route que rien
  ne désigne : personne ne le voit. On choisit l'échec inoffensif.
- **Une route déjà là vers le MÊME Spark n'est pas un refus** : l'état visé est
  atteint, et l'écran dit « déjà en place ». Vers un autre, c'est un refus qui
  NOMME ce Spark.
- **Le rapprochement se fait sur le domaine EXACT** : l'unicité porte sur lui, et
  mêler `covers` ici recréerait la seconde vérité que le §38.8.4 refuse.
- **`recette-lignes` ne peignait rien** : elle figure dans les manquantes connues
  de `src/styles/classes.test.js`. La corriger retire l'exemption — une liste
  d'exemptions qui survit à sa correction masque le retour du même défaut.
- DoD : tests unitaires des routes composées et de leurs trois états ; test
  d'écran du gabarit commun ; parcours E2E qui applique `site-web` et constate
  **la route posée dans le registre ET l'enregistrement dans la zone**, dans cet
  ordre ; un parcours prouve qu'une route déjà tenue par un autre Spark est
  refusée sans empêcher le reste ; captures observées ; `recette-lignes` retirée
  des manquantes connues ; manuel M7 mis à jour ; `@spec` / `@verifies` posés.
- **CLOSE le 2026-09-07, et le backlog avait dérivé.** Livrée au commit `03c416f`
  du 2026-09-02 — le paramètre `port`, les deux routes du domaine et de son
  `www`, le gabarit unique, `recette-lignes` retirée des manquantes connues, le
  manuel M7 —, l'unité était pourtant restée `[ ]`. Deux manques réels ont été
  comblés ce jour :
  - le **parcours du refus partiel**, que la DoD exigeait et qui n'existait pas :
    il fait poser le nom nu par `crm-production`, demande la recette depuis
    `boutique`, et constate que le refus NOMME le Spark qui tient le nom, que le
    `www` passe quand même, et surtout que la route prise n'a **ni changé de
    Spark ni vu son port réécrit** — c'est là que se verrait un refus mal borné ;
  - un **défaut trouvé par la capture de ce parcours**, et corrigé : l'en-tête du
    compte rendu affichait « 2 écrit(s), **0 en échec** » au-dessus d'une ligne
    rouge « refusée ». `failed` ne compte que les enregistrements DNS ; le total
    compte désormais les deux familles. Le bloc était déjà en avertissement, mais
    son titre démentait la liste qu'il surmonte — le succès simulé que le §38.6.3
    nomme comme le pire mensonge possible ici. Deux preuves d'écran, dont une du
    rouge au vert, et la symétrie qui garde d'inventer un échec là où il n'y en a
    pas. Captures `spk88-recette-apercu.jpg`, `-compte-rendu.jpg` et
    `-refus-partiel.jpg`, observées.

### [x] SPK-83 · Affecter une entrée DNS trouvée à un Spark, depuis l'inventaire

Demandé par le responsable le 2026-09-02, en lisant l'inventaire de SPK-77 : « si
on a des routes trouvées non affectées, on doit pouvoir les affecter directement
depuis la page à un Spark disponible sur la Forge ».

Une entrée qu'aucune route ne sert est le plus souvent un **geste laissé à
moitié** : le DNS est posé, la route ne l'est pas. N'offrir que le retrait, c'est
offrir la destruction là où l'exploitant voulait terminer son geste.

- Spécification : `docs/DAT.md` **§38.8.5 bis** (écrite et committée avant la
  première ligne de code), §38.8.6 · §18.3 bis (les bornes et la préséance),
  §18.4 (l'unicité portée par la base), §35 (la protection) ·
  `docs/DESIGN_SYSTEM.md` §1.5 bis, §6.13, §6.27 · manuel M7.
- Dépend de : SPK-77 pour l'inventaire et ses verdicts, SPK-12 pour la
  déclaration de route.
- Portée : chaque entrée sans route porte **deux** issues — l'affecter ou la
  retirer —, sans hiérarchie ; une modale qui recueille le Spark, le port interne
  et le TLS ; la déclaration passe par `POST /v1/ingress`, celui-là même que
  l'écran d'un Spark emploie ; relevé refait après coup.
- **Affecter n'écrit RIEN dans la zone**, et l'écran le dit : l'enregistrement
  pointe déjà vers la Forge. Sur une page dont le sujet est le DNS, on peut
  légitimement croire l'inverse.
- **Aucune route neuve côté hôte console** (§38.8.6) : en ajouter une ferait deux
  chemins vers la même écriture, donc deux endroits où la garde du §18.3 bis
  pourrait diverger.
- **La liste des Sparks n'écarte personne d'avance** : un Spark protégé refuse
  l'écriture, et c'est le refus RÉEL qui doit s'afficher (§1.5 bis).
- DoD : tests d'écran des deux issues et du refus ; parcours E2E depuis l'accueil
  qui affecte une entrée trouvée, constate qu'elle passe à « servi », et
  qu'**aucune écriture n'est partie vers le fournisseur DNS** ; un second
  parcours prouve le refus d'un domaine déjà routé ; captures observées ; manuel
  M7 mis à jour ; `@spec` / `@verifies` posés.
- **Implémenté et vérifié en local le 2026-09-02**, statut `[~]` : 9 preuves
  d'écran, 2 parcours E2E — l'un constate la route posée dans le registre de la
  Forge ET que le nombre de requêtes reçues par le fournisseur DNS n'a pas bougé.
  Captures observées, dont un refus RÉEL — « analytics » protégé — rendu dans la
  modale sans effacer la saisie.
- **RÉVISÉ le 2026-09-02** (§38.8.5 bis) : après une affectation réussie, l'écran
  ouvre les **routes du Spark**. La route vient d'être posée ; sa place est dans
  la facette qui la porte, avec ses voisines et son état DNS. Rester sur
  l'inventaire obligeait à aller la vérifier de mémoire, ailleurs.
- **CLOSE le 2026-09-07.** Le commit `12a10e2` a livré le code le 2026-09-02, et
  l'OP-14 dont l'unité dépend est appliquée. Le geste **Affecter** est présent
  sur la Forge réelle, et seulement sur l'entrée qu'aucune route ne sert — les
  deux entrées servies n'en portent pas, ce qui est la règle. L'affectation
  elle-même n'a pas été jouée sur cette Forge : elle poserait une route sur un
  nom du locataire, et CLAUDE.md §9 la réserve à une instruction humaine. Elle
  reste prouvée par ses deux parcours E2E, dont l'un constate que le nombre de
  requêtes reçues par le fournisseur DNS n'a pas bougé.

### [x] SPK-78 · Une écriture DNS se vérifie, et l'état DNS d'une route se voit

Signalé par le responsable le 2026-09-02 : « j'ai appliqué une recette et elle est
restée en suspens, pas moyen de faire une vérification ; au rechargement elle a
disparu, alors qu'elle était bien posée dans le DNS ».

- Spécification : `docs/DAT.md` **§38.9** (écrite et committée avant la première
  ligne de code), §38.4 et §38.5.2 inchangés · manuel M7.
- Dépend de : SPK-47, SPK-50, et SPK-77 pour le relevé qu'elle réemploie.
- Portée : une action « Vérifier » sur le compte rendu d'une recette, qui relit
  la zone et rend ligne par ligne `conforme` / `différent` / `absent` ; l'état
  DNS relevé par route dans la facette « Routes » d'un Spark.
- **On relit, on ne persiste pas** (§38.9.1) : un compte rendu persisté
  vieillirait sans le dire, et affirmerait ce qui a été écrit une fois au lieu de
  ce qui est en place. C'est la faute que le §38.4 interdit.
- **Conforme ne veut pas dire résolu** (§38.9.2) : le §38.4 reste entier, l'écran
  dit ce que le fournisseur porte, jamais ce que le monde répond.
- DoD : test unitaire des trois états de vérification ; parcours E2E qui écrit
  une recette, vérifie, **modifie la valeur chez le fournisseur** et vérifie de
  nouveau pour obtenir `différent` ; captures observées ; manuel M7 mis à jour ;
  `@spec` / `@verifies` posés.
- **Implémenté et vérifié en local le 2026-09-02**, statut `[~]` : 7 preuves du
  module, 3 preuves d'API, 7 preuves d'écran, **2 parcours E2E** — l'un déplace
  la valeur chez le fournisseur entre deux vérifications et obtient
  `différent` avec la valeur trouvée nommée ; captures observées.
- **Quatre états de route, et non trois** : le relevé distingue *zone hors du
  compte* de *aucun enregistrement*. Les confondre ferait chercher un oubli là où
  le DNS du nom est simplement tenu ailleurs.
- **CLOSE le 2026-09-07.** Le commit `179991b` a livré le code le 2026-09-02.
  Cette unité ne dépendait d'aucune opération de déploiement : l'état DNS des
  routes ne demande aucun rapprochement, contrairement à SPK-77. Vérifiée sur la
  Forge réelle le 2026-09-07 — la facette « Routes » de `sso-p2enjoy` rend l'état
  DNS de chacune de ses deux routes, relevé chez le fournisseur et non déduit du
  registre : les deux portent **« DNS ici »**. C'est **un** des quatre états ;
  les trois autres — `différent`, `aucun enregistrement`, `zone hors du compte` —
  restent prouvés par les preuves d'unité et par les deux parcours contre le
  doublon, dont l'un déplace la valeur chez le fournisseur entre deux
  vérifications pour obtenir `différent`. Les produire sur cette Forge
  demanderait d'altérer la zone d'un locataire, ce que la vérification n'a pas
  fait. Capture observée (`spk78-forge-routes-etat-dns.jpg`).

---

---

---

### [x] SPK-91 · Le retour arrière de `sparkd` ramène AUSSI le registre, et dit à quelle date

Constat du responsable, 2026-09-02, après la livraison de l'avertissement de
SPK-85 : « un bouton qui rétablit mais casse l'outil, il faut être crétin pour le
proposer. Si on rétablit, on rollback TOUT et il faut informer qu'on va tout
rétablir à la date xxxx, date de la dernière sauvegarde ».

Il a raison, et l'avertissement livré la veille traitait le symptôme : la build
précédente refuse de servir un registre migré au-delà d'elle (§12.4, mesuré), et
« Revenir à la build précédente » laissait donc la Forge arrêtée. Nommer la
panne valait mieux que la taire, mais ne valait pas la corriger.

- Spécification : `docs/DAT.md` **§40.7** et §40.6 révisé (écrits et committés
  avant la première ligne de code) · `docs/CONTINGENCE.md` §2 (le mécanisme de
  sauvegarde, inchangé) · `docs/PROD_MIGRATIONS.md` · manuel M8.
- Dépend de : SPK-36 pour la sauvegarde et la restauration du registre, SPK-69
  pour la recette de mise à jour et son reçu.
- **Périmètre, à ne pas confondre** : le **registre de `sparkd`** — l'état du
  plan de contrôle. Rien à voir avec les **instantanés d'un Spark** (§19), qui
  appartiennent au locataire et qu'aucune mise à jour ne touche.
- Portée : la recette gagne une phase `sauvegarde`, qui précède toute mutation
  et **fait échouer la mise à jour** si elle ne peut pas aboutir ; le reçu porte
  le fichier produit et sa date ; le retour arrière arrête `sparkd`, restaure ce
  fichier, puis réinstalle la build précédente — dans cet ordre ; la
  confirmation **annonce la date** et ce qui sera perdu.
- **On ne mute pas ce qu'on ne sait pas rendre** (§40.7.1) : c'est le seul refus
  que la recette s'autorise à opposer à une mise à jour par ailleurs éligible.
- **L'ordre décide** (§40.7.2) : restaurer AVANT de réinstaller. L'inverse ferait
  démarrer l'ancienne build sur le registre migré, donc le refus du §12.4.
- **Le chemin de la sauvegarde ne vient jamais de la page** : il vient du reçu,
  et la console le refuse s'il ne ressemble pas à ce que SPK-36 produit. Il finit
  dans une commande exécutée en root sur la Forge.
- **Ce que la restauration ne rattrape pas** (§40.7.3) : le registre est l'état
  voulu, la machine l'état réel. L'écart se traite avec les outils existants, et
  l'ancre du journal signalera une histoire raccourcie — ce qui est vrai.
- DoD : preuves d'hôte de la phase `sauvegarde`, de son échec bloquant, de
  l'ordre restauration → réinstallation, et du refus d'un chemin non conforme ;
  preuves d'écran des deux confirmations — avec sauvegarde datée, et sans ;
  captures observées ; manuel M8 mis à jour ; contrat de déploiement mis à jour ;
  `@spec` / `@verifies` posés.
- **Implémenté et vérifié en local le 2026-09-02**, statut `[~]` : 7 preuves
  d'hôte — l'ordre des phases lu dans la recette elle-même, le refus de quatre
  chemins piégés, la restauration passée au retour arrière volontaire ET au
  retour arrière automatique, et le cas sans sauvegarde —, 2 preuves de service
  pour la sortie machine du §36, 6 preuves d'écran, 3 captures observées.
- **Le retour arrière automatique restaure lui aussi.** Il ne le faisait pas dans
  la première écriture, et c'était le même défaut : un échec survenu APRÈS que
  `sparkd.install` a migré laissait la Forge arrêtée, sans que personne n'ait
  cliqué sur quoi que ce soit.
- **La phase `sauvegarde` s'exécute avec la build EN PLACE** (§40.7.1), et la
  première écriture l'ignorait : elle réclamait un drapeau `--chemin` que seule
  la build cible connaissait. La première mise à jour distante réelle a échoué
  le **2026-09-07** sur `unrecognized arguments: --chemin`, avant toute mutation.
  Le refus était correct mais **définitif** — la seule build qui connaisse le
  drapeau est celle qu'on ne peut pas installer sans lui, et aucune Forge
  n'aurait jamais franchi cette version. Le drapeau est retiré ; la recette lit
  le chemin **à sa forme** dans le compte rendu, la même forme qui l'autorise
  ensuite à repartir dans une commande root, écrite une seule fois dans le
  script.
- **Le jalon d'échec ne sortait pas.** Sous `set -e`, `fichier=$(commande en
  échec)` quittait le script AVANT `SPARK_UPDATE backup failed` : la console
  recevait la sortie brute et ne savait pas quelle phase avait cédé — ce que le
  responsable a vu le 2026-09-07. L'affectation est désormais dans un `if`.
- **CLOSE le 2026-09-07 : la mise à jour distante réelle est passée**, depuis le
  bouton de la console, sur la Forge de test. Vingt secondes, sept phases
  terminées — Paquet, Unités, `daemon-reload`, Redémarrage, `healthz`, `readyz`,
  Build —, et le verdict « Mise à jour prouvée. La Forge sert `f47bf9c59147` et
  ses dépendances répondent ». La build est passée de `af3fa6809405` à
  `f47bf9c59147`.
  **La phase `sauvegarde` a bien tourné**, et c'était le point : le fichier
  `/var/lib/sparkd/sauvegardes/spark-20260907-192317.db` porte l'horodatage de la
  seconde même où le geste a été engagé — donc pris par la build EN PLACE, avant
  toute mutation, comme le §40.7.1 l'exige. L'écran annonce ensuite ce que le
  retour arrière rétablirait : *« Revenir rétablira aussi le registre au
  2026-09-07 19:23 : tout ce qui a été enregistré depuis sera perdu. »*
- **Un défaut trouvé en regardant cet écran, et corrigé.** La liste des phases
  commençait au **Paquet** : la recette émet pourtant son jalon `backup` depuis
  le début, et un échec de sauvegarde sort en 70 sans rien installer. L'écran
  affichait alors sept phases « à faire » — exact, et muet sur celle qui avait
  cédé. La sauvegarde ouvre désormais la liste, et c'est elle qui s'annonce « en
  cours » au démarrage plutôt que le paquet, qui n'a pas encore commencé. Trois
  preuves d'écran, toutes trois du rouge au vert.
  **Le correctif est vérifié sur la Forge réelle**, par une seconde mise à jour
  distante jouée après son déploiement : l'écran rend désormais **huit** phases,
  « Sauvegarde du registre » en tête, et le fichier
  `spark-20260907-195304.db` porte l'horodatage de l'engagement. Capture
  `spk91-forge-maj-phases.jpg`.
- **Corrigé et vérifié en local le 2026-09-07** : la panne rejouée à l'identique
  avec la build antérieure, puis la recette RÉELLE exécutée contre cette même
  build — jalons `backup in_progress` / `SPARK_BACKUP <chemin>` / `backup done`,
  et sur une sauvegarde impossible, `backup failed` et sortie 70 sans rien
  installer. Deux preuves d'hôte et deux preuves de service ajoutées.

### [x] SPK-85 · Le dossier de déploiement d'un Spark, copié pour un agent

Demandé par le responsable le 2026-09-02 : « pour un Spark configuré, un bouton
*LLM* comme le font certains sites — un texte copié dans le presse-papier, à
coller à un agent, pour qu'il prépare sur son dépôt local le déploiement prêt à
lancer le `docker compose` sur le Spark cible ».

Le briefing du SPK-60 existe déjà, mais il vit **dans** la cellule, en `0600` :
pour le lire il faut y entrer, donc être amorcé, avoir une clé accordée et passer
le rebond. Tout ce qui décide de la préparation est hors de portée au moment
précis où l'on prépare.

- Spécification : `docs/DAT.md` **§44.9** (écrite et committée avant la première
  ligne de code), §44.8 révisé et §42.6 révisé · `docs/SCHEMA.md` §10 quinquies ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-19 · manuel M8.
- Dépend de : SPK-60 pour le modèle unique, SPK-54 pour le relevé d'amorçage,
  SPK-11 pour le fragment `ssh_config`.
- Portée : une route `GET /v1/sparks/{name}/briefing` qui rend le **modèle** du
  §44.8 et sa présentation Markdown ; une section « Dossier pour un agent » sur la
  facette *Infos* de la fenêtre d'un Spark, avec le texte replié et un bouton qui
  le copie ; la persistance de la distribution, de la suite et de l'architecture
  au relevé d'amorçage (migration `013`).
- **Un seul modèle, trois présentations** (§44.9.1) : le JSON et le Markdown posés
  dans la cellule, et le dossier copié depuis la console. La console **ne
  recompose pas** le texte à partir du modèle : elle copie celui que le runtime
  rend, sans quoi une troisième vérité naîtrait et divergerait comme le §44.8
  l'interdit déjà entre les deux premières.
- **Des fragments contractuels, jamais un gabarit** (§44.9.2) : les deux
  `env_file:`, le port que chaque route vise dans la cellule, les ports publiés,
  l'accès par rebond. Le §44.7 reste entier — aucune image choisie, aucun service
  proposé, aucune politique de redémarrage.
- **La route n'entre pas dans la cellule** (§44.9.4) : elle lit le registre, donc
  elle répond sur un Spark **arrêté**, ce qui est justement l'état où l'on prépare
  un déploiement. Un Spark jamais amorcé répond `200` et le dossier dit « amorçage
  jamais relevé » ; un Spark sans cellule se refuse en `409`.
- **Aucune valeur de secret, aucune clé privée** (§44.9.3) : ce texte est fait
  pour être collé dans une conversation avec un modèle tiers. C'est le pire trajet
  possible pour un secret, et le seul moyen sûr est qu'il n'y entre jamais.
- DoD : un test prouve qu'aucune valeur de secret n'entre dans le dossier, en
  posant un secret puis en cherchant sa valeur dans le texte rendu ; tests d'API
  des trois états — amorcé, jamais amorcé, sans cellule ; preuves d'écran de la
  section et de ses états ; parcours E2E qui part de l'accueil, ouvre un Spark,
  copie le dossier et **relit le presse-papier** ; captures observées ; seed
  amorçant un Spark pour que la section ne soit pas vide ; manuel M8 mis à jour ;
  `@spec` / `@verifies` posés ; migration inscrite au contrat de déploiement.
- **Implémenté et vérifié en local le 2026-09-02**, statut `[~]` : 8 preuves de
  service et d'API — dont l'absence d'une valeur de secret réellement posée, le
  refus de cinq cibles de rebond piégées, et le dossier rendu sur un Spark
  arrêté et jamais amorcé —, 15 preuves d'écran, **2 parcours E2E** qui partent
  de l'accueil, cliquent, et **relisent le presse-papier** pour y constater la
  commande d'entrée, les deux `env_file:`, les noms des secrets et l'absence de
  leurs valeurs. Six captures observées —
  bureau, texte déplié, après copie, focus clavier, Spark jamais amorcé, 390 px
  — sans débordement horizontal ni message de console. Les captures sont
  reproductibles : `node e2e/dossier.mjs` monte sa propre pile seedée et les
  refait, comme `e2e/manuel.mjs` refait les illustrations.
- **La commande d'entrée est venue d'une demande du responsable en cours de
  route** : le dossier ne portait que le fragment `ssh_config`, qui suppose un
  alias défini sur le poste. Il porte désormais la ligne complète, composée par
  le runtime à partir de la cible que la console tient de son inventaire — le
  plan de contrôle ne la connaît pas. Une cible qui n'est pas un
  `[compte@]hôte[:port]` ne produit AUCUNE commande : ce texte est collé dans un
  shell, et le seul échappement sûr est de ne pas écrire ce qu'on ne reconnaît
  pas. Une console servie SUR la Forge rend une commande directe, sans `-J`.
- **Le seed n'amorce AUCUN Spark, et c'est une décision mesurée.** Amorcer
  « crm-production » au seed rendait le dossier complet dès l'ouverture, mais
  faisait rougir **deux parcours de SPK-54** : ils viennent constater que
  l'amorçage pose ce qui manque, et trouvaient « rien n'a été fait ». La
  démonstration complète reste à un clic — « Amorcer ce Spark » —, et c'est le
  chemin que prennent le parcours E2E, l'illustration du manuel et les captures.
  Le `verify` du seed exige en revanche que le dossier soit **lisible** sur un
  Spark jamais amorcé, et qu'il nomme les deux secrets seedés sans leurs valeurs.
- **Étendue le 2026-09-02, sur constat du responsable** : « le bouton revenir à
  la version précédente ne sert à rien si on ne backupe pas la BDD […] il faut
  que le bouton de rollback exprime bien cela ». La confirmation de
  « Revenir à la build précédente » (SPK-69, §40.6) dit désormais si la mise à
  jour a **franchi une migration**, et ce que cela coûte : la build précédente
  refusera de servir le registre migré, l'API restera arrêtée, la remise en état
  est manuelle. La console le SAIT — `/readyz` publie `schema_version`, relevée
  avant la mise à jour et relue après — au lieu de le supposer ; quand elle n'a
  pas pu relever, elle le dit et énonce le risque au conditionnel.
- **CLOSE le 2026-09-08 : la Forge est à jour.** Le seul point restant était le
  déploiement, fait deux fois le 2026-09-07 — par le paquet puis par le bouton de
  la console —, et le registre de la Forge de test porte la version de schéma
  **015**, donc la `013` de cette unité. L'effet est **observable** : le dossier
  de `sso-p2enjoy`, relu sur la Forge réelle, porte « Distribution : ubuntu
  resolute » et « Architecture : x86_64 » là où il aurait dit « système non
  relevé ». L'OP-15 est marquée appliquée au contrat de déploiement.
- **Ce qui reste vrai, et qui n'est pas un manque** : la migration
  `013` n'est PAS un geste manuel — `check_registry` l'applique au démarrage de
  `sparkd`, donc au redémarrage que `sparkd.install` déclenche depuis
  « Mettre à jour sparkd ». Ce qui reste humain, c'est la décision de déployer,
  la sauvegarde du registre (§2 bis), et de savoir qu'**après cette mise à jour,
  « Revenir à la build précédente » ne rétablit plus rien** : mesuré le
  2026-09-02, l'ancienne build refuse de servir une base migrée au-delà d'elle.
  Consigné en OP-15 et au §40.6 du DAT. Tant qu'elle n'est pas appliquée, le dossier des
  Sparks déjà amorcés dira « système non relevé » jusqu'à leur amorçage suivant.

### [x] SPK-82 · L'amorçage rend la cellule JOIGNABLE, pas seulement équipée

Demandé par le responsable le 2026-09-02, après l'amorçage réel de `ubuntu-demo`
(SPK-76) : « l'amorçage devrait aussi pousser la clef publique courante de la
console dans le spark sinon on peut pas s'y connecter ».

Constat qui l'accompagne, relevé sur la même Forge : le **registre commun ne
contient aucune clé**. `authorized_keys` est donc vide dans la cellule, et
l'amorçage affiche pourtant *clés d'accès — en place, conformes au registre*.
C'est littéralement vrai — un vide correspond à un vide — et pratiquement faux :
**personne ne peut entrer**. Le §42 promet une cellule « joignable en SSH » et
l'écran le confirme sur une cellule que nul n'atteint.

- Spécification : `docs/DAT.md` §42.10 (à écrire et committer avant le code) ·
  `docs/DESIGN_SYSTEM.md` §6.23 · manuel M6.
- Portée : la console détermine **quelle** clé du poste OpenSSH emploie pour
  joindre CETTE Forge, en croisant l'empreinte que le tunnel capte déjà
  (§21.6.3) avec les clés de l'agent et de `~/.ssh/*.pub` ; l'amorçage
  l'**enregistre au registre** puis l'accorde au Spark, par les routes de clés
  existantes ; la ligne *clés d'accès* cesse de rendre `present` quand aucune
  clé n'est accordée.
- **Le point qui décide** : la clé passe par le **registre**, jamais par une
  écriture directe dans la cellule. `_apply_keys` régénère `authorized_keys` en
  ENTIER depuis le registre (§17.1) — c'est ce qui fait qu'une révocation
  révoque réellement. Une clé poussée hors registre fonctionnerait après
  l'amorçage puis disparaîtrait au premier changement de clés, sans que rien ne
  le dise. Le piège serait pire que le manque qu'il corrige.
- Corollaire : la clé devient **visible et révocable** dans le panneau Clés, ce
  qu'une injection silencieuse n'aurait pas été. Accorder un accès sans qu'il se
  voie contredirait le §10.
- Dépend de : SPK-37 pour l'empreinte que le tunnel capte, SPK-11 pour le
  registre de clés, SPK-76 pour l'amorçage qu'elle complète.
- Cas à traiter, et à ne pas deviner : la console peut n'avoir **aucune** clé —
  un serveur local n'en emploie pas, un agent muet n'en déclare pas. L'écran le
  DIT alors, au lieu de laisser croire que la cellule sera joignable.
**Livrée et ÉPROUVÉE SUR FORGE RÉELLE le 2026-09-02 ; gardée par une épreuve
automatique sur la machine virtuelle du banc depuis le 2026-11-29 : `[x]`.**

- Cycle complet mesuré sur `ubuntu-demo` : après amorçage, `ssh -J` **aboutit**
  (Ubuntu 24.04.4, Docker 29.7.2) ; la révocation depuis l'onglet Clés rend
  `Permission denied (publickey)` et le relevé passe en *absent — personne ne
  peut s'y connecter*, verdict retiré ; un nouvel amorçage rétablit l'accès.
- **Défaut trouvé par le dernier geste** : réenregistrer une clé déjà connue rend
  `422`, et le code n'attendait qu'un `409` que le runtime n'émet pas. Un
  amorçage rejoué après révocation n'accordait donc rien. La console cherche
  désormais la clé par son **empreinte** avant d'écrire — se fier au code ou au
  texte d'un refus aurait répété le défaut corrigé au §42.9.9 le même jour.
- **Garde automatique faite le 2026-11-29** (épreuve `spk82-amorcage-joignable`, console branchée sur la machine virtuelle du
  banc — la vraie clé du poste identifiée par le tunnel, sans le doublon de la pile —, Incus réel, `sshd` réel de la cellule) :
  avant d'engager, l'écran dit QUELLE clé sera accordée, qu'elle entre au registre et qu'elle restera révocable ; le compte rendu
  dit « Clé console-… accordée à ce Spark » ; **la commande SSH affichée par la console, jouée depuis le poste par le rebond de
  l'inventaire, ABOUTIT** (`JOIGNABLE`, code 0) ; la clé est visible et révocable dans l'onglet Clés (donc passée par le
  REGISTRE : une clé posée directement dans la cellule ne s'y verrait pas) ; une fois révoquée, la MÊME commande est refusée
  (`Permission denied (publickey)`) ; le relevé dit « aucune clé n'est accordée à ce Spark : personne ne peut s'y connecter » —
  la cellule sans clé n'est plus dite « en place » ; **un nouvel amorçage rétablit l'accès** (la clé est retrouvée par son
  empreinte, puis réaccordée). Captures `spk82-vm-*` observées. Tout le DoD est tenu, et le dernier point nommé — la garde
  automatique du chemin heureux — l'est par la machine, pas par un doublon.

- DoD : après un amorçage sur une Forge réelle, `ssh <spark>` par rebond
  **aboutit** depuis le poste qui a lancé l'amorçage — prouvé par une connexion
  réelle, pas par la présence du fichier ; la clé apparaît au panneau Clés et sa
  révocation la retire effectivement de la cellule ; une cellule sans aucune clé
  accordée n'est plus dite « en place » ; un test prouve que la clé passe par le
  registre et non par une écriture directe ; manuel M6 et captures mis à jour.

---

### [x] SPK-84 · L'amorce prévient le `grub-pc` cassé, et le préflight le nomme

Mesuré sur la Forge `spark-experiment` le 2026-09-02, à la demande du
responsable : `apt full-upgrade` refusait, `grub-pc` restant en `iF` et `grub2`
en `iU`. Détail de la cause au `docs/AGENT_RUNBOOK.md` §C.5 — le postinst du
paquet dérive la cible de `grub-install` en retirant les chiffres finaux de
`grub-probe -t device /boot`, ce qui transforme `/dev/md0` en `/dev/md`.

**Ce n'est pas une gêne d'exploitation, c'est une panne du produit.** Un `dpkg`
incohérent fait échouer toute installation, donc :

- l'**amorce d'une Forge** (`deploy/cloud-init/spark-amorce.sh`) s'interrompt à
  sa deuxième ligne utile — `apt-get install ca-certificates curl gnupg …` sous
  `set -eu` — en désignant ces paquets et jamais GRUB ;
- l'**amorçage de chaque Spark** (SPK-76) échoue à `apt-get install`, et la
  console ne dit rien de la vraie raison.

- Spécification : `docs/DAT.md` §50.7 (à écrire et committer avant le code) ·
  `docs/AGENT_RUNBOOK.md` §C.5 déjà posé · `docs/DAT.md` §31 (le préflight).
- Portée, deux volets :
  1. **prévenir** — l'amorce pose les réponses `debconf` **avant son premier
     `apt`** : `grub-pc/install_devices` sur les disques du RAID, et
     `grub-pc/cloud_style_installation` à faux ;
  2. **nommer** — le préflight gagne un contrôle « système de paquets cohérent »
     qui rend `ECHEC` quand `dpkg` porte un paquet en défaut, avec le remède.
- **Le point qui décide du premier volet** : la pose est **conditionnelle et
  dérivée**. Conditionnelle — seulement si la machine démarre en BIOS *et* que
  `/boot` est sur un RAID ; sur une Forge EFI ou à disque simple, écrire dans le
  `debconf` de GRUB serait une régression, pas une précaution. Dérivée — les
  disques se lisent dans les membres du RAID (`/sys/block/<md>/slaves`), jamais
  écrits en dur : une Forge en NVMe donne `/dev/nvme0n1`, et un `sda` figé la
  casserait.
- **Les DEUX disques**, jamais le premier seul : c'est ce qui fait que la machine
  démarre encore quand l'un lâche, ce pour quoi le RAID1 est là.
- **Où cela ne va pas** : dans le `user-data` brut. `runcmd` ne joue qu'une fois
  par instance et le rejeu passe par `sudo /opt/spark-amorce.sh` (SPK-73). Une
  étape posée hors du script ne serait ni rejouable, ni versionnée, ni éprouvée.
- Dépend de : SPK-73 pour l'amorce rejouable, SPK-76 pour l'amorçage qu'un `dpkg`
  cassé empêche.
- DoD : l'amorce reste **idempotente** — un second passage ne change rien —
  prouvé par un test ; sur une Forge EFI ou sans RAID simulée, elle n'écrit
  **aucune** réponse `debconf`, prouvé par un test ; le contrôle de préflight
  rend `ECHEC` sur un relevé `dpkg` portant un `iF`, `OK` sur un relevé sain et
  `INCONNU` quand `dpkg` est illisible — « pas mesuré » n'est pas « mesuré
  sain » ; le préflight est relevé sur la Forge réelle et l'écran observé ;
  `@spec` / `@verifies` posés.
- **CLOSE le 2026-09-07, et le backlog avait dérivé.** Les deux volets sont
  livrés depuis le 2026-09-02 : la préparation `debconf` conditionnelle et
  dérivée dans l'amorce, et le contrôle `PKG-DPKG` du préflight avec ses cinq
  preuves — `ECHEC` sur un `iF`, `OK` sur des `rc` qui sont l'état normal d'un
  paquet retiré, `INCONNU` sur un `dpkg` illisible, la liste bornée à six, et
  l'appartenance à la série. Le préflight a été **relevé sur la Forge réelle le
  2026-09-07**, deux fois : à l'installation de `sparkd` et seul. Résultat
  observé — *14 contrôles, 0 bloquant, 0 signalé, 0 non mesuré*, dont
  `PKG-DPKG · Système de paquets cohérent — aucun paquet en défaut`.
- **Une substitution de preuve, assumée et nommée** (commit `ddeff8d`) : la DoD
  demandait d'éprouver les gardes EFI et RAID « sur une Forge simulée ». Les deux
  preuves écrites en ce sens étaient **vertes sans rien garder** — celle de la
  garde EFI passait parce que le poste de développement EST en EFI, et serait
  passée au rouge sur une machine BIOS sans qu'aucun code ait changé ; celle de
  la garde RAID doublait `grub-probe` par une fonction shell à tiret, que `dash`
  refuse, si bien que l'erreur de syntaxe se lisait comme une absence de pose.
  Elles ont été retirées et remplacées par des assertions de **source** — gardes
  présentes, disques dérivés des membres du RAID, aucun `/dev/sda` en dur,
  préparation avant le premier `apt` — et par la **mesure sur la Forge réelle**,
  écritures neutralisées, où la fonction a retrouvé d'elle-même les deux disques
  du RAID. Une preuve verte qui ne garde rien est pire que son absence : elle
  fait croire le contraire.

---

### [x] SPK-87 · Redémarrer la Forge depuis la console, et refuser quand c'est dangereux

Demandé par le responsable le 2026-09-02 : « il devrait y avoir un bouton
redémarrer la forge pour convenance mais il faudrait double confirmer ».

Le besoin est réel : après une mise à jour de noyau, la Forge tourne sur l'ancien
tant qu'elle n'a pas redémarré — mesuré le jour même, `7.0.0-15` en marche pour
`7.0.0-30` installé — et le seul recours était `ssh` à la main.

*(`SPK-86` n'est employé par aucune unité. Il avait été réservé le temps
d'arbitrer une collision sur `SPK-84`, tranchée depuis : l'identifiant est
simplement libre, et rien n'est en attente derrière lui.)*

- Spécification : `docs/DAT.md` §51 (à écrire et committer avant le code) ·
  `docs/DESIGN_SYSTEM.md` §« Frapper le nom » · `docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-22 · manuel M4.
- **Le point qui décide de l'unité, et ce n'est pas le bouton** : ce que le geste
  REFUSE. Un redémarrage vers un noyau dépourvu de module ZFS laisse le pool
  indisponible au démarrage, donc **tous les Sparks à terre**, et cela ne se voit
  qu'après. Le relevé du 2026-09-02 l'a évité à la main ; le produit doit
  l'éviter par construction.
- Portée : un relevé — ce qu'un redémarrage coûterait — puis le geste ;
  confirmation **par frappe du nom de la Forge** (`DESIGN_SYSTEM.md`, les trois
  conditions tiennent : irréversible, une Forge parmi plusieurs au sélecteur,
  nom court et visible) ; passage par le même exécuteur SSH que la mise à jour ;
  action d'audit distincte.
- Ce que le relevé doit dire, parce que chaque ligne change la décision :
  1. le **noyau** qui démarrera, et s'il porte un module ZFS — sinon **refus** ;
  2. combien de **Sparks en marche** vont s'arrêter, et lesquels ;
  3. si un redémarrage est seulement **nécessaire** (`/var/run/reboot-required`),
     pour ne pas le proposer comme une routine.
- **Un Spark protégé n'empêche PAS le redémarrage** (§35) : la protection garde
  les écritures qui visent un Spark, pas l'arrêt de la machine qui les héberge.
  Prétendre le contraire donnerait une garantie fausse. Le relevé nomme en
  revanche les Sparks protégés qui vont s'arrêter.
- La console **perd le contact** après le geste : l'écran le dit d'avance et
  n'affiche aucune donnée antérieure comme actuelle (§22.3).
- Dépend de : SPK-69 pour l'exécuteur SSH réutilisé, SPK-84 pour le préflight qui
  lit déjà l'état de l'hôte.
- DoD : le refus « pas de module ZFS pour le noyau visé » est prouvé par un test,
  et **aucune commande n'est envoyée** dans ce cas — prouvé en comptant les
  exécutions ; la frappe d'un nom faux laisse le bouton présent et désactivé
  (`DESIGN_SYSTEM.md`) ; le relevé nomme les Sparks qui vont s'arrêter ; un
  parcours E2E depuis l'accueil ouvre la confirmation, frappe le nom et constate
  le refus sur une Forge simulée sans ZFS ; captures observées ; manuel M4 et
  changelog mis à jour ; `@spec` / `@verifies` posés.
- **CLOSE le 2026-09-07, et le backlog avait dérivé.** Livrée au commit `e75b15b`
  du 2026-09-02 — le relevé, le refus sans module ZFS, la frappe du nom, l'audit
  distinct, le manuel M4, deux preuves d'écran, le parcours E2E et deux captures
  observées (`spk87-releve.jpg`, `spk87-confirmation.jpg`) —, l'unité était
  pourtant restée `[ ]`. Le seul manque réel était l'**entrée au changelog**,
  écrite ce jour. Relevé revérifié à l'écran : le noyau en marche, le noyau visé,
  les Sparks qui s'arrêteront nommés, et la mention « un redémarrage est
  nécessaire ».
- **Non couvert** : le redémarrage réel d'une Forge de production. Il sera
  éprouvé sur la Forge de test, sur instruction explicite du responsable — un
  redémarrage arrête les Sparks de son locataire, et ce n'est pas un geste
  d'agent (§9, §G du runbook).

---

### [x] SPK-90 · Supprimer arrête d'abord, et un refus d'Incus se lit

Signalé par le responsable le 2026-09-02, sur la Forge de démonstration :

```
Incus a refuse DELETE /1.0/instances/ubuntu-demo : Client error '400 Bad Request'
for url 'http://incus/1.0/instances/ubuntu-demo' For more information check:
https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/400
```

Mesuré sur la même Forge, en interrogeant la socket directement, Incus disait :

```json
{"error_code":400,"error":"Instance is running"}
```

**Deux défauts, et le second dépasse largement la suppression.**

1. **Le geste est incomplet.** `delete_instance` envoie un `DELETE` sans arrêter
   la cellule. Incus refuse de supprimer une instance en marche, donc supprimer
   un Spark démarré échoue toujours — et c'est le cas ordinaire, pas un cas
   limite.
2. **Le produit jette l'explication d'Incus.** Les trois transports du pilote
   formatent l'**exception HTTP** au lieu de lire le champ `error` du corps.
   L'exploitant reçoit un lien vers MDN là où le serveur avait écrit la cause en
   trois mots. Cela vaut pour **tout** refus d'Incus, pas seulement celui-ci.

- Spécification : `docs/DAT.md` §5.3 (à écrire et committer avant le code) ·
  §14.5 (l'absence rapportée reste distincte) · manuel M10.
- Portée : une aide unique qui extrait `error` du corps, employée par `_get`,
  `_request` et `_raw_push` ; l'arrêt de la cellule avant sa suppression.
- **Ce que la correction du message ne doit PAS casser** : le `404` continue de
  lever `InstanceAbsente` et non `IncusError` (§14.5). Confondre les deux ferait
  effacer une ligne du registre parce qu'on n'a pas pu poser la question.
- **L'arrêt fait partie de la suppression**, il ne se demande pas à part : on
  détruit la cellule, l'arrêter n'ajoute aucune perte. Mais il est **forcé**, car
  une cellule qui refuse de s'arrêter proprement bloquerait une suppression que
  l'exploitant a déjà confirmée.
- Une cellule **déjà arrêtée** ne doit pas faire échouer la suppression : l'arrêt
  est un moyen, pas une condition.
- Dépend de : SPK-52 pour `InstanceAbsente`, qui ne doit pas régresser.
- **Troisième défaut, signalé dans la foulée** (§5.5) : après l'échec, reprendre
  le Spark rendait `POST /1.0/instances : Instance "ubuntu-demo" already exists`
  — une **création**. `settle` mettait le Spark en `error`, alors que sa propre
  documentation prescrit l'inverse pour la suppression, et depuis `error` la
  table des transitions fait de `RETRY` une création. Une suppression ratée rend
  désormais le Spark à l'état que la machine MONTRE, relu chez Incus, d'où la
  suppression se relance.
- DoD : supprimer un Spark **en marche** aboutit, prouvé par un test qui compte
  les appels au pilote — arrêt puis suppression — et par une suppression réelle
  sur la Forge de démonstration ; un refus d'Incus affiche **le texte d'Incus**,
  prouvé par un test sur le corps réel `{"error":"Instance is running"}` ; le
  `404` lève toujours `InstanceAbsente` ; manuel M10 et changelog mis à jour ;
  `@spec` / `@verifies` posés.
- **CLOSE le 2026-09-07, et le backlog avait dérivé.** Le code, les preuves et le
  manuel étaient livrés depuis le 2026-09-02 — quatre commits — mais l'unité était
  restée `[ ]`, ce que la relecture de ce jour a corrigé. Deux manques réels ont
  été comblés :
  - la **suppression réelle sur Forge**, jamais faite : la cellule
    `rootless-mesure`, **en marche**, a été supprimée depuis la console de la
    Forge de test. Aboutie en 4 s, cellule disparue chez Incus, ligne partie du
    registre, journal portant « running » → « deleting » puis « supprimé,
    ressources rendues ». Capture `spk90-apres-suppression.jpg` — qui remplace
    un fichier du même nom ne montrant qu'un squelette de chargement, donc ne
    prouvant rien ;
  - le **parcours E2E propre à l'unité**, absent : les parcours couvraient le
    Spark orphelin et la frappe du nom, jamais le cas ordinaire d'un Spark qui
    tourne. Le nouveau crée son Spark par l'écran, le démarre, le supprime sans
    l'arrêter, et constate le `404` et la mémoire rendue **exactement** au pool.
  Les cinq preuves d'unité couvraient déjà l'arrêt avant destruction, la cellule
  déjà arrêtée, l'autorité du corps d'Incus, l'absence de cause inventée et le
  `404` qui reste une absence.

### [x] SPK-92 · Le dépôt d'images se lit en direct, et le catalogue se coche

Demandé par le responsable le 2026-09-07, en constatant que la liste des images
déployables — Debian 13, Debian 12, Ubuntu 24.04, Alpine 3.21 — ne vient d'aucune
source vivante : ce sont **quatre tuples écrits en dur** dans `images.DEFAULTS`,
posés au démarrage par `seed_defaults()`.

Mesuré le même jour sur `images.linuxcontainers.org` : le dépôt publie **296
produits** et **229 alias**, dans **24 familles**. Le produit en propose 4, et
l'écart se creuse tout seul — 272 produits le 2026-08-19, 286 au relevé du
responsable, 296 aujourd'hui. Rien à l'écran ne dit que cet écart existe.

Ajouter une image se fait aujourd'hui en **tapant une référence à la main**. C'est
la forme la plus faible du geste explicite voulu par le §33.2 : elle accepte
`images:debian/31`, écrit une ligne `unknown`, et il faut un second geste — le
relevé — pour apprendre que la référence n'existe pas.

- Spécification : `docs/DAT.md` §33.6 (la lecture directe et le lot), §33.7 (le
  retrait et ses deux refus), §33.3 **corrigé** (la variante est dans l'alias) ·
  `DESIGN_SYSTEM.md` §6.10 (cases à cocher), §6.27 (modale limitée à une
  section), §1.3 (pas de succès simulé), §6.13 (états systématiques d'une vue) ·
  §42.9.6 (annoncer l'amorçabilité) · manuel M5. **Écrite et committée avant le
  code.**
- Portée : `GET /v1/images/depot`, qui lit le dépôt en direct et rend les alias
  **groupés** famille → version, variantes en second niveau, chacun marqué
  « déjà au catalogue » et « amorçable » — 229 alias rendus en 59 lignes, sans
  qu'aucun alias publié ne devienne inatteignable ; ajout **en lot** de références cochées,
  reconfirmées par le serveur contre le dépôt avant écriture, nées `verified` et
  datées de **sa** lecture ; `DELETE /v1/images/{id}` avec ses deux refus ; la
  modale d'ajout devient une liste à cocher filtrable, la saisie libre y restant
  offerte en repli.
- **Aucune migration** : `image_catalog` porte déjà tout. Si une migration devient
  nécessaire, c'est que le dessin a dérivé du §33.6.
- Ce que l'unité ne doit PAS casser : une entrée saisie à la main naît toujours
  `unknown` (§33.3) ; une entrée `missing` reste **visible** au catalogue ; le
  relevé explicite existant (`POST /v1/images/verify`) n'est pas remplacé — il
  couvre les entrées déjà tenues, la lecture du dépôt couvre celles qu'on
  pourrait tenir ; la création n'accepte toujours que `verified`.
- Le repli est **obligatoire** : dépôt injoignable, la modale le nomme et la
  saisie libre reste utilisable. Un écran qui se contenterait d'échouer
  supprimerait la seule voie existante.
- En pilote `fake`, `fake_fetch` rend les 4 alias pré-renseignés : la liste en
  montre 4, sans réseau, comme `FakeIncus` et `FakeCaddy`.
- Dépend de : SPK-32, dont elle prolonge le catalogue sans le remplacer, et
  SPK-76 pour l'annonce d'amorçabilité.
- DoD : depuis le parcours canonique — connexion sur la page d'accueil, puis
  Forge → Images —, cocher une image absente du catalogue l'y ajoute **déjà
  vérifiée**, et elle est immédiatement choisissable à la création d'un Spark,
  prouvé de bout en bout ; un dépôt injoignable rend un écran qui le **nomme** et
  laisse la saisie libre opérante, prouvé par un test ; une référence cochée dont
  le serveur ne retrouve pas l'alias à la reconfirmation est **refusée**, jamais
  écrite `verified` ; retirer une image employée par un Spark est refusé avec le
  **nom** des Sparks ; retirer l'entrée par défaut est refusé ; tests unitaires,
  tests d'API et test E2E propres à l'unité ; captures observées aux principaux
  formats, états de chargement, d'erreur et de repli compris ; manuel M5, DAT,
  design system et changelog mis à jour ; `@spec` / `@verifies` posés.


### [x] SPK-93 · La supervision continue : courbes d'usage de la Forge et de chaque Spark

Demandé par le responsable le 2026-09-07 : « voir les statistiques en direct de
tous les Sparks, comme un mini Grafana pour une Forge et tous ses Sparks, et le
même limité au Spark courant sur sa page. Mémoire, CPU, bande passante et disque
en direct, avec des courbes historiques. »

**Ce que le produit sait faire aujourd'hui, et où il s'arrête.** SPK-14 rend
l'usage d'un Spark **à l'instant où on le demande** : `GET /v1/sparks/<nom>/usage`,
quatre ressources, chacune comparée à ce qui est réellement appliqué. C'est un
contrat complet pour « maintenant », et il ne répond à rien d'autre. Le
`RateTracker` ne garde qu'**un** point, vit en mémoire, et n'est alimenté que par
la requête d'un humain : une console fermée ne mesure rien. Il n'existe, à ce
jour, **aucune donnée historique** dans le produit — ni table, ni fichier, ni
relevé de fond —, et **aucune courbe** dans la console, qui ne contient pas une
seule balise SVG.

**Ce que l'accumulation côté console ne peut pas être.** Empiler les réponses de
`/usage` dans le navigateur ne couvrirait que le temps où l'écran reste ouvert,
disparaîtrait au rechargement, et ne dirait jamais ce qui s'est passé cette
nuit — c'est-à-dire le seul moment où l'on regarde une courbe. Ce n'est pas une
version économique de la fonction, c'est une autre fonction. **Arbitré par le
responsable le 2026-09-07 : historien persisté dans le registre, cadence 15
secondes, rétention 7 jours.**

- Spécification : `docs/DAT.md` §52 (l'historien, ses sept sous-contrats),
  §20 (nature de chaque grandeur, inchangée), §20.3 (les référentiels, appliqués
  au temps), §20.4 (un Spark arrêté), §12.1.3 (ce que le doublon doit) ·
  `docs/SCHEMA.md` §10 sexies (`metric_sample`) · `docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-20 (la courbe), SPK-DS-02 (le burst), SPK-DS-03 (nommer l'absence de
  mesure), SPK-DS-05 (deux origines ne partagent pas un graphique) ·
  `DESIGN_SYSTEM.md` §6.13 (états systématiques d'une vue), §9.2 et §9.7
  (accessibilité), §14.6 (mesure indisponible et zéro) · `docs/PROD_MIGRATIONS.md`
  OP-16 · manuel M8. **Écrite et committée avant le code.**
- Portée serveur : migration `014_metriques_historique.sql` ; module
  `historian.py` — fil d'exécution, tic, écriture groupée, purge ;
  `GET /v1/forge/metrics` et `GET /v1/sparks/<nom>/metrics`, tous deux avec
  `window` et `points`, ré-échantillonnage par moyenne de seaux **au serveur** ;
  deux variables d'environnement, `SPARKD_METRICS_INTERVAL` et
  `SPARKD_METRICS_RETENTION`.
- Portée console : un composant de graphique en SVG **sans dépendance** — le
  dépôt n'en a aucune pour cet usage et n'en introduit pas pour quatre courbes —,
  l'onglet **Forge → Supervision** au second degré, la facette **Mesures** d'un
  Spark au troisième.
- Portée doublon : `FakeIncus` fait **avancer** ses compteurs CPU et réseau selon
  un profil déterministe par instance (§52.10). Un compteur qui n'avance pas
  n'est pas un compteur, et quatre lignes plates ne prouvent aucune des règles de
  cette unité. Cela ne prouve toujours pas qu'une mesure est juste : la borne du
  §12 est inchangée.
- Portée seed : l'historique de développement est produit en rejouant **le
  writer de l'historien** contre le doublon sur des horodatages antérieurs, et
  non par des lignes fabriquées à la main (CLAUDE.md §8). Sans lui, tout écran de
  supervision démarre vide pendant plusieurs minutes et aucune capture n'est
  possible.
- Ce que l'unité ne doit PAS casser : `/v1/sparks/<nom>/usage` garde son contrat
  et son propre `RateTracker` — deux consommateurs d'un même compteur qui
  partageraient un traqueur calculeraient chacun leur taux sur la fenêtre de
  l'autre, et les deux seraient faux (§52.2) ; `null` ne devient jamais `0`, ni
  en base, ni dans un seau, ni à l'écran ; la mesure d'un conteneur Docker ne
  rejoint aucune de ces courbes (SPK-DS-05).
- Ce que l'unité ne livre PAS, et qui est écrit au §52.9 : aucune alerte, aucun
  seuil, aucune notification ; aucun historique des conteneurs ; aucun historique
  de l'hôte lui-même ; aucun remplissage du passé.
- Cadence `0` désactive l'historien, rétention `0` désactive la purge. Les deux
  sont des décisions d'exploitant, et les écrans les **nomment** au lieu
  d'afficher un vide.
- DoD : depuis le parcours canonique — la page d'accueil, puis Forge →
  Supervision, puis la fenêtre d'un Spark → Mesures — les quatre ressources sont
  tracées sur les fenêtres offertes, avec leur ligne de référence, et le dernier
  relevé est daté à l'écran ; un Spark arrêté produit un trou **nommé** « Arrêté
  — aucune mesure d'exécution », distinct d'une période sans relevé, prouvé de
  bout en bout ; un seau vide rend `null` et jamais `0`, prouvé par un test ; la
  somme de la Forge publie le nombre de Sparks de chaque seau ; la purge retire
  ce qui dépasse la rétention et la suppression d'un Spark emporte ses mesures,
  prouvé sur la base réelle ; les deux routes refusent une fenêtre ou un nombre
  de points hors bornes ; tests unitaires, tests d'API et test E2E propres à
  l'unité ; captures observées à 1440 et 390 px, états de chargement, vide,
  erreur et « historien désactivé » compris ; contrat d'API régénéré ; manuel M8,
  DAT, SCHEMA, design system, contrat de déploiement et changelog mis à jour ;
  `@spec` / `@verifies` posés.
- **CLOSE le 2026-09-07.** Le serveur, les écrans et les preuves étaient livrés ;
  il manquait les **captures**, et elles manquaient pour une raison qui vaut
  d'être écrite : `e2e/captures.mjs` **n'allait pas jusqu'à elles**. Quatre
  défauts du harnais l'arrêtaient en chemin, tous corrigés ce jour — voir le
  journal. Le script va désormais au bout et rend **109 captures**, console
  vierge.
  Les huit vues de supervision sont produites et observées : les quatre
  ressources tracées avec leur ligne de référence et le dernier relevé daté
  (`112`), le repère au clavier (`113`), la facette d'un Spark (`114`), les
  quatre courbes empilées à 390 px (`116`).
  **Les trois trous se nomment différemment, et c'est le point de l'unité** : un
  Spark arrêté rend « Arrêté — aucune mesure d'exécution » (`115`), une période
  sans relevé « Aucun relevé sur cette période » (`117`), et un historien éteint
  « Supervision désactivée sur cette Forge : `SPARKD_METRICS_INTERVAL` vaut 0 »
  (`118`) — une configuration, pas une panne. Une lecture en échec dit que « les
  Sparks continuent de tourner : c'est la lecture des mesures qui a échoué, pas
  la Forge » (`119`).
- **Éprouvée sur la Forge RÉELLE le 2026-09-07**, ce que le doublon ne prouve
  pas : l'historien y tourne depuis son déploiement — cadence 15 s, rétention
  7 jours —, et l'écran rend de vraies courbes, avec la pointe CPU d'un amorçage
  et l'avertissement « le nombre de Sparks mesurés varie sur la période (de 1 à
  2 ; 2 au dernier relevé) ». Capture `spk93-forge-supervision.jpg`.
  **La cascade est prouvée sur la base réelle** : trois Sparks créés, mesurés
  puis supprimés dans la journée n'ont laissé **aucune ligne** dans
  `metric_sample` — 312 lignes restantes, toutes rattachées au seul Spark
  survivant, zéro orpheline.
- **Ce qui n'est pas observé, et ne pouvait pas l'être en un jour** : la purge de
  rétention à sept jours. Elle reste prouvée par ses preuves d'unité ; la Forge
  de test ne porte pas encore sept jours d'historique.

- **Assaini le 2026-09-14** : le parcours « un Spark ARRÊTÉ nomme l'arrêt »
  échouait par intermittence dans la campagne et passait toujours seul. Ce
  n'était **pas** une lenteur, contrairement à ce que son symptôme disait — un
  délai dépassé sur `.entete-entite`. Le diagnostic laissé par le harnais portait
  la vraie cause en toutes lettres : *« Le serveur a refusé cette création —
  processeur : il manque 0,25 CPU »*. Le parcours créait sa cellule avec la
  réservation par DÉFAUT, donc il dépendait de ce que les parcours précédents
  avaient laissé au pool — la dépendance que le §29.2 proscrit, et celle que les
  deux tentatives précédentes avaient déjà cherché à fuir.
  Deux corrections, aucune n'est un délai rallongé : la cellule est créée avec la
  réservation **minimale**, posée **au clavier** sur le curseur (`Home`), puisque
  ce Spark n'est jamais démarré et n'a besoin d'aucun processeur ; et l'attente
  accepte désormais **l'écran du Spark OU le refus du serveur**, de sorte qu'un
  refus se présente comme un refus au lieu de se déguiser en lenteur. Une
  troisième preuve relit la réservation chez `sparkd` : sans elle, le parcours
  passerait pour la mauvaise raison le jour où le curseur cesserait de répondre.

### [x] SPK-94 · Ce que le compte rootless doit pouvoir lire, et le panneau qu'on enterrait

Ouverte le 2026-09-07 sur une question du responsable — « quels utilisateurs sont
réellement installés quand on amorce en rootless ? » —, dont la réponse a mis au
jour un défaut que rien ne signalait.

En rootless, Compose tourne sous `spark-docker` et lit `env_file:` **côté
client**. Or `push_file` force `X-Incus-uid: 0, X-Incus-gid: 0` : `/etc/spark` est
`0700 root`, `/etc/spark/env` et `/run/spark/secrets` sont `0600 root:root`. Le
compte ne peut donc ni traverser le dossier ni lire les fichiers, et les deux
lignes `env_file:` que le briefing présente comme obligatoires (§44.5) échouent —
alors que la même pile fonctionne en enraciné. Aucun `chown` ni `chgrp` n'existe
dans le dépôt.

Le responsable proposait le groupe `docker` ; il est **écarté** au profit du
groupe primaire de `spark-docker`. Le groupe `docker` est l'ACL du démon
enraciné, équivalent-root, et lui faire porter « le groupe qui lit les secrets du
locataire » le rendrait à la fois illisible et dangereux le jour où un démon
enraciné réapparaît sur la cellule. Raisonnement complet au journal du
2026-09-07.

Second volet, demandé le même jour : le bandeau « Welcome to Ubuntu… » vient des
scripts `/etc/update-motd.d/` que `pam_motd` exécute **avant** `/etc/motd`. Nos
trois lignes — celles qui renvoient au briefing — arrivaient sous une dizaine de
lignes de documentation Canonical, ce qui explique qu'un agent qui atterrit ne
comprenne pas qu'il doit lire le briefing.

- Spécification : `docs/DAT.md` §42.2 ter (le gid relevé, ce que le compte lit,
  la reprojection), §44.10 (permissions du briefing, le piège du locataire) ·
  `docs/SCHEMA.md` §10 septies (migration 015) · manuel M6. **Écrite et
  committée avant le code.**
- Portée : le relevé rend le **uid et le gid** du compte rootless — observés dans
  la cellule, jamais inventés, et seulement quand le démon est réellement
  utilisable ; migration 015 les garde à côté de `docker_mode` ; `push_file`
  accepte un propriétaire ; `_apply_env` et `_apply_briefing` posent
  `root:spark-docker 0640` (dossiers `0750`) en rootless et restent `0600 root`
  sinon ; l'amorçage désactive `/etc/update-motd.d/*` quand le dossier existe ;
  le motd devient impératif ; le briefing nomme le piège des fichiers du
  locataire déposés dans `/srv` par root.
- **Le défaut d'origine est NON MESURÉ** : la chaîne de permissions est lue dans
  le code, pas observée sur la Forge. Le §18 s'applique — reproduire d'abord sur
  un Spark rootless réel, écrire le test qui échoue, puis corriger.
- Une règle plutôt que trois rustines : un amorçage rootless **réussi** vient de
  créer le compte dont dépendent ces fichiers ; il les **reprojette** en sortant.
  Sans cela, tout n'est correct qu'au prochain changement de variable.
- Ce que l'unité ne doit PAS casser : le mode reste une **observation** (§42.2
  bis), jamais une préférence stockée ; un compte présent sans démon utilisable
  ne donne toujours ni mode ni gid ; les variables posées **avant** l'amorçage
  restent `0600 root` et ne sont pas une erreur ; `/etc/motd` reste `0644` et
  trois lignes, pas un second briefing (§44.1) ; le silence du bandeau est
  tolérant à l'absence de `/etc/update-motd.d`.
- Ce que l'unité ne livre PAS : le raccourci `docker` dans
  `/etc/profile.d/spark-env.sh` pour le shell root, proposé puis laissé sans
  arbitrage — SPK-95 le rend largement inutile.
- Dépend de : SPK-54 (l'amorçage et son mode), SPK-58 (les fichiers
  d'environnement), SPK-60 (le briefing).
- **MESURÉE SUR FORGE RÉELLE le 2026-09-07, et close.** Le serveur était écrit et
  éprouvé — relevé, migration 015, ouverture des fichiers et du briefing, silence
  du bandeau, panneau impératif, 15 preuves dont deux qui passent du ROUGE au
  vert. Il ne manquait que la mesure ; elle est faite, sur la cellule
  `rootless-mesure` de la Forge de test, créée et amorcée en rootless depuis la
  console par le parcours canonique :
  - la chaîne de permissions est **exactement** le tableau du §42.2 ter —
    `/etc/spark` `0750 root:spark-docker`, `env`, `BRIEFING.md`, `briefing.json`,
    `/run/spark/secrets` et `spark-env.sh` en `0640`, `/etc/motd` inchangé en
    `0644` — et le compte lit les trois fichiers ;
  - une variable posée **après** l'amorçage garde ces droits : la reprojection
    tient dans le temps, ce qui était le point de l'unité ;
  - une **pile Compose réelle** portant ses deux `env_file:` démarre sous
    `spark-docker` et reçoit les deux valeurs —
    `RECU_ORDINAIRE=valeur-visible RECU_SECRETE=valeur-cachee`, conteneur sorti
    en `0` ;
  - le motd affiché à la connexion ne porte plus le bandeau de la distribution et
    renvoie au briefing ; les scripts `/etc/update-motd.d/` ont perdu leur bit
    d'exécution.
  - **L'image de la pile a dû être fournie sans registre** (`docker import`) :
    non pour un défaut de cette unité, mais parce que le démon rootless ne résout
    aucun nom — défaut distinct, mesuré le même jour et ouvert en **SPK-96**.
- DoD : depuis le parcours canonique — connexion sur la page d'accueil, puis un
  Spark → Amorçage en rootless, puis son terminal —, une pile Compose réelle
  portant ses deux `env_file:` démarre sous `spark-docker`, prouvé de bout en
  bout ; le même parcours échoue **avant** le correctif, prouvé par un test qui
  passe du rouge au vert ; le motd affiché à la connexion ne porte plus le
  bandeau de la distribution et renvoie au briefing ; un Spark amorcé en
  **enraciné** garde ses fichiers `0600 root`, prouvé par un test ; la migration
  015 se rejoue et se défait localement ; tests unitaires, tests d'API et test
  E2E propres à l'unité ; captures observées aux principaux formats ; manuel M6,
  DAT, SCHEMA, contrat de déploiement et changelog mis à jour ; `@spec` /
  `@verifies` posés.


### [x] SPK-95 · La seconde porte : entrer dans un Spark rootless en `spark-docker`

Demandée par le responsable le 2026-09-07 : « le terminal intégré doit laisser
choisir si entrer en root ou en spark-docker, sinon en root seulement ; et le
briefing donne root pour l'administratif ET le SSH de rebond pour spark-docker si
le Spark a été amorcé en rootless. »

La proposition initiale — entrer en `spark-docker` **au lieu** de root — a été
refusée et retenue comme **ajout**. Remplacer root est un défaut : le briefing est
`0600 root`, le chemin de dépannage donne un shell root, et un amorçage rootless à
moitié raté est précisément le moment où il faut root. Mais l'objection ne tient
pas contre une seconde porte : un agent dont le travail est de faire tourner la
pile n'a rien à faire en root, `docker` y marche sans incantation, et il ne peut
pas casser la cellule.

- Spécification : `docs/DAT.md` §37.3 ter (le compte du terminal, le sondage,
  l'audit), §42.2 ter (la seconde porte et le relevé des deux fichiers) ·
  `DESIGN_SYSTEM.md` (le sélecteur de compte) · manuel M6. **Écrite et committée
  avant le code.**
- Portée : `authorized_keys` est écrit sur les **deux** comptes en rootless, avec
  le propriétaire de chacun ; le relevé d'amorçage juge les **deux** portes ; le
  terminal intégré propose le compte — root seul hors rootless — et `sshArgs()`
  comme le sondage `sonderSshd` prennent ce compte au lieu de `root@` en dur ;
  `spark.terminal_open` et `spark.terminal_close` portent le compte ; le briefing
  donne les deux commandes de rebond.
- **Établi par la mesure le 2026-09-07, et ce n'était pas `StrictModes`** : sur
  une cellule Ubuntu 24.04 réellement amorcée en rootless, la porte
  `spark-docker` ne s'ouvrait **jamais**. `sshd` lit `authorized_keys` après
  avoir pris les droits du compte visé, et `push_file` posait
  `/home/spark-docker/.ssh` en `0700 root:root` avec un `authorized_keys`
  `0600 root:root` : illisible pour lui. Le journal de `sshd` le nommait —
  *Could not open user 'spark-docker' authorized keys … : Permission denied* —,
  le client rendait « Permission denied (publickey) ». Les deux chemins passent
  donc `root:spark-docker 0750/0640` (§42.2 quater), root gardant la propriété
  pour que le compte de service ne puisse pas se réécrire ses accès.
- Ce que l'unité ne doit PAS casser : **root reste le défaut et la porte
  administrative** ; le second compte n'est offert que si le relevé dit
  `rootless`, jamais parce qu'un compte existe (§42.2 bis) ; le fichier reste
  régénéré EN ENTIER des deux côtés, sans quoi une clé révoquée survivrait dans
  celui qu'on oublie (§17.1) ; le chemin de dépannage `incus exec` reste root ;
  le terminal de conteneur (§37.4.7) ne change pas — il choisit déjà son contexte
  par commande.
- Dépend de : SPK-94, dont elle réutilise le uid et le gid relevés, et SPK-43
  (le terminal et son sondage).
- **État au 2026-09-07 — `[~]`, et ce qui manque est nommé.** Le serveur, l'hôte
  console et l'écran sont écrits et éprouvés : clés sur les deux comptes, relevé
  qui juge les deux portes, sélecteur conforme à SPK-DS-21, sonde et audit qui
  nomment le compte, deux commandes de rebond au dossier. Trois parcours E2E
  joués contre la pile réelle, captures observées à 1440 et 390 px
  (`spk95-terminal-selecteur.jpg`, `-mobile`, `-ouvert-seconde-porte`,
  `-porte-unique`) — le débordement du sélecteur à 390 px a été trouvé là, et
  corrigé.
- **MESURÉE SUR FORGE RÉELLE le 2026-09-07, et close — la mesure a trouvé un
  défaut, pas une confirmation.** Sur la cellule `rootless-mesure`, la porte ne
  s'ouvrait **jamais** : `push_file` posait `/home/spark-docker/.ssh` en
  `0700 root:root` et son `authorized_keys` en `0600 root:root`, or `sshd` lit ce
  fichier après avoir pris les droits du compte visé. Les preuves étaient vertes
  parce que le doublon n'exécute pas de `sshd`. Corrigé — les deux chemins passent
  `root:spark-docker 0750/0640`, root gardant la propriété — et l'ouverture vit
  dans `_apply_keys`, sans quoi le §17.1 refermerait la porte au premier
  changement de clé. Trois preuves de plus, dont deux du ROUGE au vert.
  Éprouvé ensuite **par le produit et non à la main**, sur la même cellule :
  amorçage redemandé depuis la console → droits posés ; sélecteur offrant les deux
  comptes ; session `spark-docker` ouverte depuis le terminal intégré, `docker ps`
  répondant sans incantation ; clé autorisée puis révoquée depuis l'onglet Clés,
  retirée des **deux** fichiers, la porte restant ouverte après les deux
  changements.
- DoD : depuis le parcours canonique — connexion sur la page d'accueil, puis un
  Spark rootless → Terminal —, le sélecteur propose les deux comptes, la session
  ouverte en `spark-docker` répond à `docker ps` **sans incantation**, et celle
  ouverte en root reste administrative, prouvé de bout en bout ; sur un Spark
  enraciné le sélecteur n'offre que root, prouvé par un test ; retirer une clé la
  retire des **deux** fichiers, prouvé sur la cellule réelle ; le relevé signale
  une seconde porte vide ou périmée au lieu d'afficher « clés conformes » ;
  l'audit nomme le compte de chaque ouverture ; tests unitaires, tests d'API et
  test E2E propres à l'unité ; captures observées aux principaux formats, le
  sélecteur et son état réduit à un seul compte compris ; manuel M6, DAT, design
  system et changelog mis à jour ; `@spec` / `@verifies` posés.
- **DÉFAUT TROUVÉ APRÈS COUP, le 2026-09-08, et corrigé — le diagnostic sondait
  root quelle que soit la porte.** Signalé par le responsable : « le terminal
  intégré ne semble pas bien fonctionner lorsque l'on choisit le user non root ».
  Reproduit sur la Forge de test, sur `sso-p2enjoy` : la session `spark-docker`
  meurt aussitôt — la seconde porte y est réellement absente, c'est l'action
  humaine encore due de l'OP-18 — et l'écran répondait *« Le serveur SSH de ce
  Spark répond … Rouvrir devrait marcher »*. Ce verdict venait de la clé de root.
  Le §37.4.9 exigeait déjà le contraire et `sonderSshd` acceptait déjà un compte :
  c'est la route `GET /api/terminal/diagnostic` qui ne le lui passait pas, et
  l'écran qui ne l'envoyait pas. Un verdict d'une autre porte est pire qu'aucun
  verdict — il envoie chercher ailleurs.
  Corrigé : le compte voyage dans la question et dans la réponse (`sshd.compte`),
  la mesure porte sur la porte de la session qui vient de mourir, et le refus de
  clé sur la SECONDE porte renvoie à l'amorçage — pas à l'onglet Clés, qui ne
  peut rien pour elle tant que le relevé ne porte ni uid ni gid (§42.2 ter).
  Quatre preuves de plus, toutes du ROUGE au vert : trois sur la route, une sur
  l'écran. **Vérifié sur la Forge réelle depuis le parcours canonique**, captures
  observées.
- **Reste ouvert, et nommé** : la pile de preuves locale n'a qu'un seul Spark
  rootless, et le parcours du terminal exige que sa seconde porte VIVE. Le cas du
  refus sur la seconde porte n'a donc pas de parcours dans la campagne locale ; il
  est éprouvé par les preuves d'unité et par la Forge réelle. Le combler demande
  un second Spark rootless dans la campagne, ce qui est une tâche à part.


### [x] SPK-96 · Le démon rootless ne sortait pas, et l'amorçage promettait le contraire

**Le titre a changé, et c'est le résumé de l'unité.** Elle s'appelait « ne résout
aucun nom ». La résolution n'était pas en cause : le démon ne pouvait ouvrir
**aucun socket**. Le symptôme mentait, et il a menti trois fois.

**Premier arbitrage du 2026-09-14, rendu sur un diagnostic FAUX** : écrire un
`/etc/resolv.conf` statique visant la passerelle du bridge. Le remède a été
spécifié, codé, déployé — et n'a **rien corrigé**. Il est défait. La trace est
gardée ici parce que le symptôme sera relu, et qu'il envoie au mauvais endroit.

**Ce que la mesure a établi, le 2026-09-14, sur la cellule `rootless-96` de la
Forge de test :**

| Ce qu'on a changé | Ce que `docker pull` a rendu |
|---|---|
| `resolv.conf` → passerelle du bridge | échec, **identique** |
| `resolv.conf` → `1.1.1.1` (résolveur public) | échec, identique — ce n'est donc pas l'adresse |
| retrait de `mymachines` de `nsswitch.conf` | le message CHANGE : `socket: permission denied` |
| DNS en TCP (`options use-vc`) | `socket: permission denied` — ce n'est pas la résolution |
| `network inet, inet6,` sur `rootlesskit` **et** `slirp4netns` | **l'image est tirée** |

**Deux leurres, et le second est de notre fait.** Le premier est le
`nameserver 127.0.0.53` : il a l'air coupable et ne l'est pas. Le second est
`mymachines` dans `nsswitch.conf`, qui fait rendre à Go un « no such host » là où
le noyau dit « permission denied » — et `mymachines` est posé par
`systemd-container`, que **notre propre amorçage installe** (§42.2 bis). Nous
avions donc fabriqué le brouillard que nous avons mis une semaine à traverser.

**La cause, lue dans le journal du noyau et non supposée :**

```
apparmor="DENIED" operation="create" class="net" info="failed af match"
profile="rootlesskit" comm="dockerd" family="inet" sock_type="dgram"
```

**Second arbitrage du responsable, rendu sur le diagnostic corrigé** : l'amorçage
pose la règle, en rootless seulement, et **la plus petite qui fonctionne**. Le
§42.4.1 porte la progression complète des mesures, qui est la justification de
son périmètre.

**Ce que cela n'élargit pas.** L'init de la cellule tourne `unconfined` : son root
peut déjà créer n'importe quel socket. Le profil `rootlesskit` était donc **plus
strict que la cellule qui le contient**, et la règle ne fait que corriger cette
incohérence. Le locataire, root chez lui, pouvait écrire ces deux fichiers
lui-même.

- **Éprouvée par le produit, depuis le parcours canonique.** Sur `rootless-96`,
  remise **exactement** dans l'état que la distribution livre — profils fermés,
  `resolv.conf` d'origine, `nsswitch.conf` d'origine —, l'amorçage demandé depuis
  la console a posé les deux règles lui-même. Puis, par le **terminal de la
  console**, porte `spark-docker` choisie à la souris, au clavier :

  ```
  spark-docker@rootless-96:~/pile$ docker compose up -d
   ✔ Image nginx:alpine   Pulled
   ✔ Network pile_default Created
   ✔ Container pile-web-1 Started
  spark-docker@rootless-96:~/pile$ wget -qO- http://127.0.0.1:8099 | head -4
  <title>Welcome to nginx!</title>
  ```

  C'est la DoD, mot pour mot : une pile dont l'image vient d'un registre public
  **démarre**.
- **Le Spark enraciné est inchangé**, prouvé par un test et vérifié sur la Forge :
  `dns-96` ne porte aucun des deux fichiers, et son `resolv.conf` est celui que la
  distribution livre.
- **La résolution ordinaire de la cellule est intacte** : l'amorçage n'écrit ni
  `resolv.conf` ni `nsswitch.conf`, et une preuve garde ce constat pour qu'il ne
  soit pas réécrit de bonne foi la prochaine fois que quelqu'un relira le symptôme.
- **Un second amorçage ne redémarre pas le démon** : mesuré sur la Forge —
  « Rien n'a été fait : tout était déjà en place ».
- **Preuves** : 9 tests d'unité, 1 parcours E2E propre à l'unité, captures
  observées. Le doublon porte l'EFFET du geste — et un défaut y a été corrigé au
  passage : il concluait « ouvert » en se contentant de LIRE le relevé, dont le
  script nomme le même chemin.

**Trouvé par la mesure le 2026-09-07**, sur la Forge de test, en éprouvant la
pile Compose de SPK-94 sur la cellule `rootless-mesure` (Ubuntu 24.04, amorcée en
rootless par la console). Aucune image ne peut être téléchargée :

```
Error response from daemon: failed to resolve reference
"docker.io/library/alpine:3.21": … dial tcp: lookup registry-1.docker.io:
no such host
```

**La cause, mesurée et non supposée.** La résolution fonctionne partout ailleurs
dans la cellule — depuis root par `incus exec`, et depuis le shell de
`spark-docker`, qui rendent l'un et l'autre les enregistrements `A` et `AAAA`.
Elle échoue dans le **seul** espace réseau du démon rootless :

```
/etc/resolv.conf de la cellule      : nameserver 127.0.0.53   (stub systemd-resolved)
/proc/<rootlesskit>/root/etc/resolv.conf : nameserver 127.0.0.53
```

RootlessKit recopie le `resolv.conf` de la cellule dans son propre espace réseau.
`127.0.0.53` y désigne une boucle locale **qui n'existe pas** : le stub de
`systemd-resolved` n'écoute pas dans ce namespace. Le démon n'a donc aucun
résolveur, et n'en a jamais eu.

**Pourquoi rien ne le voyait.** Le doublon n'exécute ni `dockerd`, ni
`rootlesskit`, ni `sshd` : il ne peut pas produire ce défaut. Et l'amorçage
lui-même n'a jamais eu besoin de résoudre depuis le démon — il installe
`docker-ce` par `apt`, qui passe, lui, par le résolveur de la cellule. Le mode
enraciné n'est pas touché : son démon partage l'espace réseau de la cellule.

**Ce que cela rend faux, et c'est le vrai sujet.** Le compte rendu d'amorçage
conclut « Cette cellule est complète : elle est joignable en SSH et **capable de
faire tourner une pile Compose** ». En rootless, c'est faux au sens du §41.2 :
présent et inutilisable. Une pile ne démarre que si ses images sont **déjà** là —
ce que la mesure a dû faire à la main (`docker import`) pour éprouver SPK-94.

- **Un résolveur stable existe déjà dans le dessin du produit** : `10.77.0.1`, la
  passerelle du bridge `sparkbr0` (§10), qui est précisément l'amont que
  `systemd-resolved` interroge dans la cellule (`resolvectl status` :
  *Current DNS Server: 10.77.0.1*). Y pointer le démon rootless n'est pas de la
  gestion de configuration au sens du §42.4 : c'est employer le réseau que le
  produit provisionne lui-même.
- **À arbitrer par le responsable**, et c'est pourquoi l'unité n'est pas
  commencée : le remède porte sur la cellule, et trois voies existent — écrire un
  `resolv.conf` statique visant la passerelle, désactiver le stub
  (`DNSStubListener=no`), ou n'agir que dans l'espace du démon. La première
  change ce que TOUTE la cellule résout, la dernière ne survit peut-être pas à un
  redémarrage du service. Le §42.4 borne ce que l'amorçage a le droit de
  configurer, et cette frontière doit être tranchée avant la première ligne.
- Ce que l'unité ne doit PAS casser : le mode **enraciné**, qui n'a pas ce défaut
  et ne doit rien recevoir ; la résolution ordinaire de la cellule, dont dépend
  `apt` ; le §42.1 — un amorçage rejoué ne doit pas redémarrer le démon pour
  poser un fichier déjà correct.
- **Tant que ce n'est pas corrigé, le compte rendu ne doit pas promettre ce
  qu'il ne tient pas** : soit la cellule sait tirer une image, soit la phrase du
  §42.10 le dit autrement en rootless. Laisser les deux en l'état est le défaut
  que le §41.2 nomme.
- Spécification : à écrire au `docs/DAT.md` §42 (l'amorçage et sa frontière),
  §10 (le bridge et sa passerelle) · manuel M6. **Écrite et committée avant le
  code**, comme toute unité.
- DoD : depuis le parcours canonique, sur un Spark amorcé en rootless, un
  `docker compose up` sur une pile dont l'image vient d'un registre public
  **démarre**, prouvé sur la Forge de test ; un Spark **enraciné** est inchangé,
  prouvé par un test ; la résolution ordinaire de la cellule est intacte après le
  geste ; un second amorçage ne redémarre pas le démon ; tests unitaires et test
  E2E propres à l'unité ; captures observées ; DAT, manuel M6, contrat de
  déploiement et changelog mis à jour ; `@spec` / `@verifies` posés.


### [x] SPK-97 · Coller un `.env` : importer variables et secrets en un geste

Demandé par le responsable le 2026-09-08 : « on devrait pouvoir importer des
variables et des secrets comme le fait Netlify : on ouvre une modale avec une
case de texte et on y colle des variables avec leur valeur, style bash. Et à
l'import on crée les variables et les secrets dans le Spark ou la Forge. »

L'écran ne sait aujourd'hui poser qu'**une entrée à la fois** : ouvrir la modale,
nommer, saisir, déclarer, engager. C'est le bon geste pour corriger une valeur.
Pour installer une pile, dont le `.env` porte couramment vingt à quarante lignes,
c'est une raison de ne pas se servir de l'écran — et ce que l'exploitant fait
alors est prévisible : il écrit le fichier à la main dans la cellule, où la
prochaine réécriture depuis l'état voulu l'effacera sans prévenir (§43.2).

- Spécification : `docs/DAT.md` §43.10 (la grammaire lue, le lot, les refus),
  §43.10.2 (le secret reste déclaré), §43.10.3 (une route de lot et pas N
  appels), §43.9.5 (tableau des routes complété) · `DESIGN_SYSTEM_APP.md`
  SPK-DS-23 · manuel M8. **Écrite et committée avant le code.**
- Portée : `POST /v1/env/import` et `POST /v1/sparks/{nom}/env/import`, corps
  `{"entries": [{"name", "value", "secret"}], "accept_protected"}` ; un analyseur
  de texte collé dans la console, inverse exact de `citer()` (§43.9.7) ; une
  modale à deux pas — coller, puis relire — sur le catalogue de la Forge **et**
  sur la facette *Environnement* d'un Spark.
- **Aucune migration** : `env_entry` porte déjà tout, et un import n'ajoute aucun
  état. Si une migration devient nécessaire, c'est que le dessin a dérivé du
  §43.10.4 — « ce n'est pas une synchronisation ».
- **Aucun changement de seed** : l'import est un geste, pas un état. Le seed
  couvre déjà les trois origines et un secret ; une entrée née d'un lot ne se
  distingue pas d'une entrée saisie, et elle ne le doit pas.
- Ce que l'unité ne doit PAS casser : le §43.3 — aucune valeur de secret n'est
  rendue par l'API après écriture, l'import n'ouvrant aucune voie de relecture ;
  le §43.6 révisé — un lot importé au catalogue de la Forge ne descend nulle
  part de lui-même ; le §43.9.5 bis — les Sparks protégés destinataires sont
  nommés avant, et aucune protection n'est levée ; le geste unitaire `PUT`, qui
  reste la voie normale pour une valeur.
- **Trois refus doivent exister et se distinguer** : une ligne sans `=`, un nom
  hors grammaire du shell, un guillemet ouvert non refermé — cette dernière étant
  la valeur multiligne, refusée plutôt que devinée, parce qu'une clé privée
  tronquée en silence ne se voit qu'au démarrage de la pile.
- Dépend de : SPK-58 pour le magasin et l'encodage, SPK-64 pour la sélection que
  l'import ne contourne pas, et SPK-33 pour la modale.
- DoD : depuis le parcours canonique — connexion sur la page d'accueil, puis
  Forge → Environnement, et Spark → Environnement —, coller un texte de plusieurs
  lignes, l'analyser, cocher un secret, importer, et constater les entrées à
  l'écran **et** sur `sparkd`, prouvé de bout en bout ; une valeur déclarée
  secrète à l'import n'est **jamais** rendue ensuite, cherchée explicitement dans
  la réponse d'API ; une ligne fautive est **nommée avec son numéro** et
  n'empêche pas les autres d'être proposées ; un lot dont un nom est hors
  grammaire est refusé **en entier**, et la modale garde le texte ; un import au
  catalogue qui touche un Spark protégé demande sa confirmation avant d'écrire ;
  la valeur relevée dans `/etc/spark/env` et recollée redonne la même valeur,
  prouvé par un test sur `citer()` et l'analyseur ; tests unitaires côté console
  et côté service, tests d'API, test E2E propres à l'unité ; captures observées
  aux principaux formats, états de refus compris ; manuel M8, DAT, design system,
  contrat d'API et changelog mis à jour ; `@spec` / `@verifies` posés.
- **Clos le 2026-09-08.** `POST /v1/env/import` et
  `POST /v1/sparks/{nom}/env/import` livrées, contrat d'API régénéré. **19
  preuves** côté service et API — dont l'atomicité, éprouvée en cassant
  volontairement la troisième écriture d'un lot de trois, et l'absence de la
  valeur d'un secret **cherchée** dans quatre routes —, **27 côté console** pour
  l'analyseur et la modale, et **3 gestes navigateur** qui prouvent ce qu'un rendu
  ne peut pas dire : un lot part en **un seul appel**, un refus garde la modale et
  le texte collé intacts, et l'acceptation du §43.9.5 bis n'est envoyée
  qu'**après** la question, jamais d'avance.
- Deux parcours E2E contre la pile réelle, depuis la page d'accueil : coller un
  `.env` de cinq lignes dans un Spark, en déclarer une secrète, importer, et
  constater les trois entrées à l'écran **et** sur `sparkd` — la ligne fautive,
  nommée par son numéro, n'ayant rien écrit, et la valeur secrète n'apparaissant
  ni dans le corps de la route ni à l'écran ; puis un lot importé au **catalogue**
  qui ne descend dans aucun Spark.
- Captures observées : `spk97-import-relecture.jpg`, `spk97-import-pose.jpg` et
  `spk97-import-catalogue.jpg` depuis la pile réelle, `127` à `131` du harnais —
  les deux pas, en 1440 px et en 390 px, plus l'état sans aucune ligne
  exploitable. **Trois défauts n'ont été trouvés que par elles** : la modale à
  34 rem coupait `relais.neuf.example` sur trois lignes, la règle qui l'élargit
  défaisait le plein écran sous 768 px, et la ligne refusée se rangeait à côté de
  sa raison au lieu de dessous.
- Un défaut **étranger à l'unité** a été trouvé en relisant ces captures, puis
  corrigé sur arbitrage du responsable : la fixture de `e2e/captures.mjs`
  choisissait sa réponse d'environnement sur une chaîne de requête que le relais
  supprime, si bien que la capture censée prouver le §43.6 montrait le jeu résolu
  d'un Spark — **depuis SPK-64**. Journal du 2026-09-08.


### [x] SPK-98 · Une famille sert ce qu'elle sait servir, et l'écran ne montre que cela

Demandée par le responsable le 2026-09-08, à l'issue de la **campagne du
catalogue** : ajouter les images du catalogue à la Forge de test, créer un Spark
de chacune, tenter l'amorçage, et configurer au maximum — variables, SSH, clés,
identité, terminal, et Docker pour celles qui le supportent. Puis : « pour les
images dont Docker n'est pas compatible, le Spark ne doit pas afficher le Docker,
ne doit pas afficher les onglets de Docker — mais on doit quand même configurer
tout le reste de ce qui est configurable », et « il faut signaler dans le registre
des images chaque famille avec quoi elle est compatible ou pas ».

- Spécification : `docs/DAT.md` §42.11 (l'amorçage sert par élément), §42.12 (le
  contrat d'API : `capabilities`), §42.13 (ce que le registre retient), §42.14
  (le catalogue publie une table, pas un booléen), §42.9.5 révisé ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-24 · `docs/SCHEMA.md` §4 ·
  `docs/manuel/M6` · `docs/JOURNAL.md` 2026-09-08
- Dépend de : SPK-76 (la famille de la cellule décide), SPK-54 (l'amorçage),
  SPK-32 et SPK-92 (le catalogue), SPK-95 (le terminal et ses portes).

**Ce que la campagne a mesuré, et qui fonde l'unité.** Les quatre images `apt`
du catalogue — `debian/13`, `debian/12`, `ubuntu/24.04`, `ubuntu/26.04` —
s'amorcent intégralement en ~35 s : `sshd`, clés, dépôt amont juste, Docker
29.8.0, Compose v5.5.1, panneau, et une pile `nginx:alpine` qui démarre
réellement sous AppArmor et seccomp actifs. Rien à corriger de ce côté.

L'image `alpine/3.21`, elle, était refusée en bloc — et l'inventaire de sa
cellule montrait que le produit y avait **déjà** posé `/etc/spark/env`,
`/run/spark/secrets` et `/root/.ssh/authorized_keys`. Il manquait le `sshd` qui
aurait ouvert la porte que ces clés venaient de garnir. Trois commandes
mesurées — `apk add openssh`, `rc-update add sshd default`, `rc-service sshd
start` — et la connexion depuis le poste réussit avec la clé du registre, sans
toucher à `PermitRootLogin`. **Le refus global privait la cellule de la seule
chose qui restait à faire pour qu'elle serve.**

**Ce que l'unité livre :**

1. **Des branches par famille dans l'amorçage**, toutes mesurées sur la Forge
   (§42.11) : `apt` (Debian, Ubuntu, dérivées), `apk` (Alpine), `dnf` (Fedora,
   CentOS, RHEL et dérivées), `zypper` (openSUSE), `pacman` (Arch). Chacune
   déclare son paquet SSH, sa commande d'activation, et si un dépôt Docker amont
   existe pour elle. `dnf` en a un — **mesuré** : `docker-ce 29.8.0-1.el9`
   depuis `linux/centos`, `nginx:alpine` qui démarre sous AppArmor et seccomp.
   `apk`, `zypper` et `pacman` n'en ont pas. Une famille inconnue reste refusée
   en `409` : on ne devine pas un gestionnaire de paquets.
1 bis. **Trois défauts du code en service, corrigés dans la même unité**
   (§42.11 bis) : la suite d'une dérivée se lit dans `DEBIAN_CODENAME` /
   `UBUNTU_CODENAME` au lieu d'être recopiée de `VERSION_CODENAME` — Kali posait
   `linux/debian kali-rolling`, qui n'a pas de `Release` ; l'élément « dépôt »
   installe `curl` lui-même au lieu de l'hériter de l'élément « serveur SSH » —
   sur Kali, l'amorçage rendait « Command not found » ; et le catalogue cesse de
   contredire le relevé en annonçant depuis la même table des familles.
1 ter. **L'amorçage attend la résolution de noms.** Mesuré sur Arch : la même
   commande échoue puis réussit selon que `systemd-resolved` a fini de
   s'établir. Un amorçage lancé juste après `start` ne doit pas rendre un échec
   qui n'en est pas un.
2. **Un relevé qui ne suppose pas systemd.** `systemctl is-active ssh` n'existe
   pas sur Alpine. Le relevé interroge les deux gestionnaires de services, reste
   **une** commande, et n'écrit toujours rien.
3. **`items` borné à la famille.** Une Alpine ne rend pas `depot: absent` : elle
   ne rend pas de ligne `depot` du tout. Décrire un manque qu'aucun geste ne
   comblera est le contraire du §14.5.
4. **`complete` et son verdict, par famille.** Une Alpine joignable est complète.
   La phrase « capable de faire tourner une pile Compose » ne s'écrit que là où
   c'est vrai.
5. **Le catalogue publie `family` et `capabilities`** — `ssh`, `identity`, `env`,
   `terminal`, `docker`, `compose` — calculées à la lecture, jamais stockées.
   `bootstrappable` survit et signifie « une doctrine existe ».
6. **`spark.docker_enabled` cesse d'être une colonne morte** : posée à la
   création depuis la famille de l'image, elle est la trace au registre de ce que
   la cellule ne pourra pas avoir. Aucune route ne l'expose en écriture.
7. **L'écran retire Docker en entier** quand la capacité manque : l'onglet n'est
   pas construit, son adresse retombe sur la facette par défaut, les lignes
   Docker du relevé disparaissent, l'option rootless avec elles. Le reste —
   routes, clés, instantanés, mesures, environnement, terminal, journal — reste
   entier (SPK-DS-24).

**Ce que l'unité ne doit PAS casser** : les quatre familles `apt` gardent
exactement le comportement que la campagne vient de valider, Docker compris ;
`supported: false` reste un `409` pour une famille inconnue ; le terminal de
**dépannage** par `incus exec` (§37.3) reste ouvert partout, y compris là où
`ssh` ne l'est pas — c'est ce qui permet d'entrer dans une cellule qu'on n'a pas
su équiper ; et le catalogue ne devient pas un filtre (§42.9.6) : une entrée
reste choisissable quelles que soient ses capacités.

**Le balayage est fait, et il fonde l'unité.** Les 24 familles publiées par le
dépôt amont ont chacune eu son Spark sur la Forge de test le 2026-09-08 : import
au catalogue, cellule, sonde, retrait. Le relevé complet est au journal. Sept
familles restent sans doctrine et le document dit laquelle et pourquoi ;
`freebsd` est hors du `runtime: container` du produit, Incus ne la publiant qu'en
machine virtuelle.

**DoD** : sur la Forge réelle, un Spark de **chaque** famille servie est créé
depuis le parcours canonique, amorcé, et ses fonctions de base éprouvées une par
une — amorçage, terminal, identité, variables, clés, secrets, briefing —, Docker
compris là où la famille le porte ; un Spark Alpine est **joignable en SSH**
depuis le poste avec la clé du registre, et sa fenêtre ne montre nulle part
Docker ; l'adresse `#/sparks/<nom>/docker` d'un tel Spark retombe sur la facette
par défaut ; le catalogue affiche la table des capacités par entrée ; tests
unitaires, tests d'API et test E2E propres à l'unité ; captures observées aux
principaux formats ; DAT, design system, manuel M6, runbook, `SCHEMA.md` et
changelog mis à jour ; `@spec` / `@verifies` posés.

**Correction due au passage, trouvée par la campagne** : le runbook §C.2 affirmait
que `images:debian/13` n'embarque pas de `sshd`. Les images d'aujourd'hui en ont
un, et le relevé le montre « active, inchangé ». La mention est corrigée.

- **État au 2026-09-08 — `[~]`, et ce qui reste est nommé.** Le serveur, le
  catalogue, l'écran, le terminal et le briefing sont écrits, et **éprouvés sur
  la Forge réelle**, image par image, avec redéploiement du paquet à chaque
  correction :

  | Famille | Éprouvée sur | Résultat mesuré |
  |---|---|---|
  | `apt` | `debian/13` | `sshd`, clés, dépôt `debian trixie`, Docker 29.8.0, Compose v5.5.1, `nginx:alpine` qui démarre |
  | `apt` sans dépôt | `kali/current` | `docker_enabled = 0` dès la création, aucune commande Docker n'part, complète en 0,8 s |
  | `apk` | `alpine/3.22` | complète en 7,6 s ; SSH ouvert **depuis le poste** avec la clé du registre ; identité créée ; `docker` absent |
  | `dnf` | `almalinux/9` | complète en 1 min 14 ; `docker-ce 29.8.0-1.el9` du dépôt `linux/centos` ; `overlayfs · cgroup 2 · [apparmor seccomp cgroupns]` ; `nginx:alpine` qui démarre |
  | `zypper` | `opensuse/tumbleweed` | complète ; SSH ouvert depuis le poste ; pas de Docker |
  | `pacman` | `archlinux/current` | complète en 20,7 s après la correction du trousseau ; SSH ouvert depuis le poste |

- **Trois défauts de plus, trouvés PAR L'ÉCRAN et non par un test.** Le terminal
  d'une Alpine renvoyait à un amorçage pour découvrir un second compte qui
  n'existera jamais ; le panneau d'accueil de la cellule promettait un « contexte
  Docker » à qui entre ; le briefing répondait « Docker n'a pas été relevé comme
  utilisable », ce qui envoie amorcer pour rien. Les trois sont corrigés et
  couverts (SPK-DS-24 étendu aux surfaces qui vivent DANS la cellule).
- **Deux défauts de doctrine, trouvés par la mesure et non par la lecture.** Le
  trousseau `pacman` d'une image Arch n'est pas initialisé, et
  `archlinux-keyring` ne peut pas se vérifier lui-même — il faut `pacman-key
  --init` puis `--populate`. Et la capacité Docker se décide par
  **distribution**, pas par famille : le catalogue annonçait « SSH + Docker » sur
  Amazon Linux et Devuan, ce qu'une capture a montré.
- **Preuves.** 1 265 tests serveur, 1 279 preuves d'interface, 126 parcours E2E
  — dont celui de l'unité : un Spark sans Docker s'amorce, sa fenêtre n'en montre
  nulle part, l'adresse de la facette retirée retombe sur la facette par défaut,
  et le registre garde la trace. Le seed porte `busybox-demo` pour que l'écran de
  refus garde un sujet, et accorde une clé à `alpine-demo` pour que le verdict
  d'une cellule complète **sans** Docker soit montrable. Captures observées à
  1440 et 390 px : `spk98-spark-sans-docker.jpg`, `-mobile`,
  `spk98-spark-avec-docker.jpg`, `spk98-catalogue-capacites.jpg`, `-mobile`.
- **Les trois questions ouvertes sont TRANCHÉES par la mesure, le 2026-09-14**,
  une cellule par cas sur la Forge de test (§42.11 ter, quater, quinquies) :
  - **Void, Gentoo et Alt entrent dans la table.** Elles y apportent une
    quatrième forme de doctrine — **activer sans installer** — et un troisième
    gestionnaire de services, `runit`. Ce n'est pas une économie : sur Void
    `xbps-install` rend un code **non nul** quand le paquet est déjà là, ce dont
    le §42.5 ferait un échec d'amorçage, et sur Gentoo l'arbre Portage est
    **absent** de l'image. Sur Alt l'installation marche, mais coûte 1 min 31
    mesurées pour ne rien poser. Le relevé, qui ne connaissait que `systemd` et
    `openrc`, déclarait `absent` un `sshd` qui **écoute réellement sur le port
    22** — corrigé ;
  - **openSUSE reste sans Docker, par CONSTAT** : Docker publie bien
    `linux/sles`, mais son `15/` ne contient que `s390x/` et `source/`. Le chemin
    que son propre `docker-ce.repo` annonce rend **404** sur `x86_64`. C'est un
    dépôt IBM Z ;
  - **Oracle, Amazon Linux et openEuler restent sans Docker, et pour trois
    raisons différentes.** Amazon (`$releasever` 2023) et openEuler (24.03)
    n'existent pas chez Docker. Oracle Linux 9 **est** servie — `docker-ce…el9`
    est trouvé — mais `container-selinux` n'est fourni par **aucun dépôt que son
    image déclare** ; l'ajouter demanderait de poser un dépôt éditeur que la
    distribution n'a pas choisi, ce que le §42.9.2 bis interdit.
- **Éprouvée par le produit le 2026-09-14 — `[x]`.** Les trois familles
  ajoutées ont chacune EU son Spark sur la Forge de test ce jour-là, créé
  **depuis l'écran de création** et non par l'API : `void-98` (`images:voidlinux/current`, xbps ·
  runit), `gentoo-98` (`images:gentoo/systemd`, emerge · systemd) et `alt-98`
  (`images:alt/p11`, apt-rpm · systemd). Pour chacun, par la console et par des
  clics : création, application, démarrage, amorçage, terminal SSH, clés,
  identité de sortie, variable d'environnement, et — sur `void-98` — un secret.
  Aucun des trois n'affichait Docker nulle part, et l'écran d'amorçage disait
  pourquoi. Les trois cellules écoutaient sur le port 22, relevé sur la Forge.

  **Les trois cellules ont été supprimées depuis**, le 2026-09-14 à 14h51, par
  la console. La preuve, elle, est faite et consignée ci-dessous : elle ne
  dépend pas de cellules qui survivent. Le temps du verbe est corrigé pour que
  personne n'aille les chercher.

  | Famille | Spark | Amorçage | Terminal | Identité | Variable dans la cellule |
  |---|---|---|---|---|---|
  | `xbps` | `void-98` | SSH **installé, active** | `FAMILLE=void` | posée | `/etc/spark/env` |
  | `emerge` | `gentoo-98` | SSH **installé, active** | `FAMILLE=gentoo` | posée | `/etc/spark/env` |
  | `apt-rpm` | `alt-98` | SSH **inchangé, active** | `FAMILLE=altlinux` | posée | `/etc/spark/env` |

- **Deux défauts trouvés PAR LE PRODUIT, que la mesure en cellule n'avait pas
  vus** — c'est le point du §16, et ils n'auraient pas pu l'être autrement :
  - **la doctrine `emerge` disait `openrc`, et l'image servie est systemd.** La
    campagne du 8 avait mesuré `images:gentoo/openrc` ; le catalogue offre
    `images:gentoo/systemd`. L'amorçage aurait posé `rc-update` sur une cellule
    qui n'a pas `rc-service`. Corrigé, et la limite consignée au §42.11 ter :
    les deux variantes amont déclarent le même `ID=gentoo`, donc la table ne
    peut en servir qu'une, et c'est celle du catalogue ;
  - **sur runit, l'activation ne rendait pas compte de son résultat.** Le premier
    amorçage de `void-98` a déclaré l'élément « serveur SSH » **échoué** sur une
    cellule dont `sshd` allait écouter cinq secondes plus tard : `ln -sf` ne
    démarre rien, `runsvdir` ne balaie son répertoire que périodiquement. Un faux
    négatif, et le plus coûteux des deux sens. L'activation attend désormais.
- **Limite conservée** : la campagne locale ne monte pas de cellule RPM —
  arbitrage écrit dans `seed.py` : le pool CPU du doublon ne le permet pas sans
  faire échouer un autre parcours, et la doctrine `dnf` est portée par les tests
  d'unité, ceux d'API et la Forge réelle.


### [x] SPK-99 · Le dossier dit quoi lire en arrivant, et par où passent les variables

Demandé par le responsable le 2026-09-14, en deux points tenant au même texte —
celui que le bouton **Copier pour un LLM** met dans le presse-papier :

1. « le texte LLM n'instruit pas à lire le brief sur la machine, je sais que la
   connexion SSH le fait déjà mais certains LLM font des commandes ssh cli single
   line » — le `motd` du §44.1 n'est affiché qu'à l'ouverture d'un shell de
   connexion, et `ssh hôte 'commande'` n'en ouvre aucun. L'agent qui entre ainsi
   ne saura jamais que `/etc/spark/BRIEFING.md` existe ;
2. « expliquer au LLM d'instruire le propriétaire de pousser les variables dans
   la Forge, lui préparer un bloc de variables à importer comme un fichier
   `.env` » — **seul le propriétaire peut poser une variable** ; écraser
   `/etc/spark/env` ou `/run/spark/secrets` depuis la cellule ne sert à rien,
   ils sont recréés en entier au prochain geste du plan de contrôle et au
   prochain démarrage (§43.2, §43.5.2).

- Spécification : `docs/DAT.md` **§44.9.2** point 4 (quoi lire en arrivant) et
  **§44.9.7** (le lot que l'agent rend), §44.9.6 complété · manuel M8.
  **Écrite et committée avant le code.**
- Dépend de : SPK-85 pour le dossier, SPK-60 pour le briefing de la cellule,
  SPK-97 pour l'import de lot que le bloc vise.
- Portée : le seul rendu `briefing.dossier()`. **Aucune route nouvelle, aucune
  migration, aucun changement de seed** — rien de ce que le dossier dit n'est un
  état de plus ; tout vient déjà du modèle unique (§44.8) ou est une propriété
  du produit.
- Ce que l'unité ne doit PAS casser : le §44.9.3 — aucune valeur de secret, dans
  aucun sens ; le §44.7 — aucun nom de variable inventé pour le locataire, le
  bloc d'exemple reste générique ; le §44.9.2 — la commande de lecture emploie le
  **même** rebond validé que les commandes d'entrée, et une cible non reconnue
  n'en produit aucune.
- DoD : un test prouve que le dossier nomme `/etc/spark/BRIEFING.md` **et** donne
  la ligne non interactive qui le lit, avec le rebond ; un test prouve qu'un
  rebond refusé ne produit pas davantage cette ligne-là ; un test prouve que le
  dossier dit l'inutilité d'écrire les deux fichiers depuis la cellule et nomme
  le geste de la console ; un test prouve qu'aucune valeur de secret n'entre dans
  le texte après ces ajouts ; le parcours E2E du presse-papier constate les
  nouvelles lignes dans ce qui est réellement collé ; captures observées aux deux
  formats ; manuel M8, DAT et changelog mis à jour ; `@spec` / `@verifies` posés.
- **Clos le 2026-09-14.** Quatre preuves de service et d'API : la ligne de
  lecture composée avec le rebond, son absence sur trois cibles piégées — le
  second usage du rebond ne rouvre pas ce que le premier ferme —, le bloc `.env`
  et ses quatre règles, et le garde-fou du §44.9.3 rejoué sur le texte augmenté,
  où une valeur **non secrète** est cherchée elle aussi : le bloc d'exemple ne
  doit pas devenir un export déguisé. 1276 preuves serveur au vert, contrat
  d'API inchangé — aucune route nouvelle.
- Le parcours E2E du presse-papier constate les deux ajouts **dans ce qui est
  réellement collé**, et non dans le rendu de l'écran.
- Captures observées, produites par `node e2e/dossier.mjs` contre sa pile
  seedée : `spk99-01-lecture-briefing.jpg`, `spk99-02-bloc-variables.jpg` et
  `spk99-03-bloc-variables-mobile.jpg` — plus les six captures de SPK-85,
  refaites, qui dataient d'avant la seconde porte du SPK-95. Le `<pre>` du
  dossier a son propre défilement : le harnais y **défile jusqu'à la ligne
  visée**, sans quoi une capture de la page ne montrerait que le début du texte
  et ne prouverait rien des ajouts. À 390 px, la ligne la plus longue du bloc —
  `AUTRE_VARIABLE="valeur avec des espaces"` — tient sans débordement.


### [x] SPK-100 · Aucune option cachée : huit leviers que la documentation ne nommait pas

Arbitrage du responsable le 2026-09-14 : « je DÉTESTE les options cachées, tu le
sais et tu les as faites quand même ». Un inventaire des lectures d'environnement
du dépôt — confrontées aux deux tables du README et à tout `docs/` — en a trouvé
huit non documentées, introduites entre le 2026-08-19 et le 2026-09-02
(`53027c3`, `fed6212`, `17d8327`, `c589d6e`, `c157a82`, `e75b15b`, `7a9f927`,
`cbef6a7`). Aucune n'avait été demandée.

**Cinq ne sont posées par personne, nulle part** : ni écran, ni fichier, ni
script, ni test. Elles n'existent que comme porte dérobée pour qui sait leur nom.
Les trois autres sont des doublons que le harnais pose réellement — mais rien ne
les borne : `SPARK_DOCKER_COMMAND` exporté dans un shell remplace la commande
`docker` que la console exécute en exploitation.

`SPARKD_NETWORK_BRIDGE` a été relevée avec elles **à tort** : elle est posée par
le champ *Bridge* de l'écran d'installation de la Forge et écrite dans
`/etc/sparkd/sparkd.env` par le produit. Son seul défaut est de manquer à la
table du README.

- Spécification : `docs/DAT.md` **§53** (la règle, les retraits, l'interrupteur
  d'épreuve, les arguments nommés), §37.4.2 bis révisé · README, deux tables ·
  manuel M12. **Écrite et committée avant le code.**
- Portée, quatre traitements distincts :
  1. **Supprimées** — `SPARK_SSH_CONFIG`, `SPARK_CONSOLE_ANCHORS`,
     `SPARK_FORGE_INSTALL_STATE` : lues, jamais écrites, et les tests passent
     déjà par paramètre. Le chemin par défaut et le paramètre restent (§53.2) ;
  2. **Bornées et visibles** — `SPARK_TERMINAL_COMMAND`, `SPARK_DOCKER_COMMAND`,
     `SPARK_REBOOT_COMMAND`, `SPARK_SIGN_COMMAND` : ignorées hors
     `SPARK_EPREUVE=1`, refus écrit au démarrage quand elles sont vues sans lui,
     et avertissement durable dans la coquille quand l'interrupteur est actif
     (§53.3) ;
  3. **Arguments nommés** — `SPARKD_PREFIX` → `--prefix`, `SPARK_DEV_STATE` →
     `--state`, avec `--help` et refus d'un argument inconnu (§53.4) ;
  4. **Documentées** — `SPARKD_NETWORK_BRIDGE` et `SPARK_EPREUVE` entrent dans
     les tables du README, avec qui les pose.
- Dépend de : SPK-45 et SPK-75 pour le terminal, SPK-87 pour le redémarrage,
  SPK-40 pour la signature, SPK-68 pour l'écran d'installation.
- **Aucune migration, aucune route de Forge, aucun changement de seed** : rien de
  ceci n'est un état du registre.
- Ce que l'unité ne doit PAS casser : les parcours E2E, qui dépendent des quatre
  doublons — le harnais pose donc l'interrupteur ; le §37.4.2 bis, dont le
  doublon reste le seul moyen d'éprouver le transport sans Spark ; les tests qui
  déplacent un chemin par paramètre.
- DoD : un test prouve que chacune des quatre variables d'épreuve est **ignorée**
  sans l'interrupteur, et lue avec ; un test prouve que le refus est **écrit** au
  démarrage quand une variable est vue sans interrupteur ; un test prouve que la
  coquille affiche l'avertissement quand l'interrupteur est actif, et rien quand
  il ne l'est pas ; un test prouve que les trois variables supprimées ne sont
  plus lues ; un test par script prouve `--help`, la valeur par défaut, l'argument
  posé et le refus d'un argument inconnu ; parcours E2E depuis l'accueil
  constatant le bandeau ; captures observées aux deux formats ; README, DAT,
  manuel M12 et changelog mis à jour ; `@spec` / `@verifies` posés.
- **Conséquence assumée** : les illustrations du manuel et les captures du
  harnais porteront le bandeau d'épreuve. C'est exact — elles viennent d'une pile
  doublée — et le §13 du design system demande l'état réellement exécuté.
- **Clos le 2026-09-14.** **8 preuves côté console** — l'inertie des quatre
  variables sans interrupteur, le refus écrit qui les nomme, le silence quand
  aucune n'est posée, la lecture sous interrupteur et la valeur vide qui ne
  devient pas une commande, `« 1 »` seule qui arme, la table des quatre doublons,
  et les deux états de la route, dont la preuve qu'aucune **valeur** de commande
  ne la traverse. Le test de `dev.sh` passe désormais `--state`.
- **Un défaut trouvé en écrivant le code, et corrigé** : `signerIntention` vit au
  **scope module**, hors de la fonction où l'interrupteur est relevé. Écrit
  naïvement, le branchement y aurait laissé un `process.env` — donc la porte
  ouverte à l'endroit le plus sensible du produit. L'interrupteur lui est passé
  en argument, et son défaut, en l'absence d'argument, est de ne rien doubler.
- **Un arbitrage de forme, tranché dans `dev.sh`** : une **option** inconnue est
  refusée avant tout effet, une **commande** inconnue l'est par le `case` du bas,
  après la fusion de l'inventaire — c'est le chemin qu'emploie la preuve du
  SPK-41, et il n'a rien d'un levier caché. Les deux sont refusées, aucune n'est
  ignorée.
- Parcours E2E depuis l'accueil : le bandeau existe, **nomme les quatre
  commandes**, porte `role="status"`, survit à un changement d'écran — il
  appartient à la coquille —, et la route le confirme sans rendre aucune valeur.
- **Complété le 2026-09-14 sur arbitrage du responsable** : « ne jamais
  introduire de variables cachées non documentées et TOUJOURS les ajouter dans
  les fichiers `.env.example` avec un commentaire explicatif. Aucune exception
  ne sera tolérée. » La règle entre dans `CLAUDE.md` §3 — reprise en §5, dans la
  Definition of Done du §17 et dans les priorités du §26 —, le contrat au §53.1
  bis, et **toutes** les variables du dépôt sont rattrapées dans deux fichiers
  d'exemple commentés : `.env.example` et `services/sparkd/sparkd.env.example`.
- **La règle est tenue par une preuve qui balaie le dépôt** —
  `test_variables_documentees.py`, quatre contrôles : présence en fichier
  d'exemple, présence au README, commentaire au-dessus de chaque variable, et
  non-retour des leviers retirés. **Elle a trouvé une NEUVIÈME variable dès sa
  première exécution** : `SPARKD_NOTIFY_TEMPLATE`, que l'inventaire manuel avait
  manquée — documentée au README, absente du fichier d'exemple.
- Les 28 illustrations du manuel sont refaites : elles portent le bandeau
  d'épreuve, puisqu'elles sortent de la pile doublée. Comparées une à une à leur
  version précédente, la mise en page est inchangée — seul le bandeau s'ajoute.
- Captures observées, reproductibles par `node e2e/epreuve.mjs` :
  `spk100-01-bandeau.jpg` et `spk100-02-bandeau-mobile.jpg`. À 390 px la barre
  latérale devient une rangée et le bandeau y prend sa propre ligne, sans
  débordement horizontal.


### [x] SPK-101 · Le brief dit par quel chemin on vous atteint, et nomme la route qu'il ne peut pas servir

**Mesuré sur un agent réel le 2026-09-14.** Le responsable a confié le dossier
d'un Spark à un agent externe pour y installer un Keycloak. Le `GOAL.md` que
l'agent en a tiré montre ce que le texte laisse croire :

1. **il a cru devoir publier un port et faire re-router l'ingress** — « la pile
   écoute sur un port haut publiable en rootless ; le responsable demande depuis
   la console la publication du port et le routage de l'ingress vers lui ». Il en
   a fait un arbitrage, une limite et une ligne de contrat de déploiement. Le
   §39.1 nomme pourtant **Keycloak** parmi les services qui n'ont besoin d'**aucun**
   port publié ;
2. **il ne savait pas qui termine le TLS** — le texte dit « (TLS, active) » et
   jamais que le certificat vit sur la Forge et que la pile sert **en clair** ;
3. **le brief lui demandait une chose impossible sans le dire** : les deux routes
   visent `443` **dans la cellule**, qui est rootless — où un port `< 1024` ne se
   publie pas (§42). Deux phrases vraies, contradictoires, et aucune ne nommait
   l'autre. Devant une contradiction, un agent invente ;
4. **trois faits d'exploitation manquaient** : peut-il tirer une image, qu'est-ce
   qui relance sa pile au redémarrage, où vivent ses données. Il a supposé pour
   les trois.

Ce qu'il a **bien** compris vient des ajouts de SPK-99 : le briefing de la
cellule, les deux portes SSH et leur rôle, et toute la procédure d'import des
variables. La méthode marche ; il manque la moitié réseau.

- Spécification : `docs/DAT.md` **§44.2 bis** (le chemin par lequel on vous
  atteint, et les trois faits d'exploitation), **§44.2 ter** (la route qu'une
  cellule rootless ne peut pas servir), §44.2 complété · manuel M8.
  **Écrite et committée avant le code.**
- Dépend de : SPK-60 pour le modèle unique, SPK-85 pour le dossier, SPK-95 pour
  le mode relevé, SPK-99 pour la forme des ajouts.
- Portée : le **modèle** du §44.8 porte la collision par entrée d'ingress et de
  port publié ; les deux présentations la rendent ; le briefing et le dossier
  portent le mécanisme d'ingress et les trois faits d'exploitation.
- **Arbitrage du responsable** : la collision se **nomme** dans le dossier et le
  briefing. Elle n'est ni signalée dans la console ni refusée à la déclaration —
  un Spark peut passer en rootless après coup, et deux routes existantes sont
  déjà dans ce cas.
- **Aucune route d'API nouvelle, aucune migration, aucun changement de seed** :
  la collision se CALCULE depuis ce que le registre porte déjà.
- Ce que l'unité ne doit PAS casser : le §44.7 — aucune image, aucun service,
  aucune politique de redémarrage prescrite : ces faits sont énoncés ; le §44.3 —
  aucune valeur de secret ; le §44.8 — un seul modèle, deux présentations.
- DoD : un test prouve qu'une route visant un port `< 1024` sur un Spark rootless
  est **nommée comme inservable** dans le modèle, le Markdown et le dossier ; un
  test prouve que la même route sur un Spark **enraciné** ne l'est pas ; un test
  prouve qu'un port publié visant un port privilégié en rootless est nommé de la
  même façon ; un test prouve que le dossier dit qui termine le TLS et qu'une
  route ne demande aucun port publié ; parcours E2E constatant les ajouts dans le
  presse-papier ; captures observées ; manuel M8 et changelog mis à jour ;
  `@spec` / `@verifies` posés.
- **Clos le 2026-09-14.** **6 preuves de service** : la route vers `443` nommée
  inservable dans le modèle, le Markdown et le dossier ; la MÊME route sur une
  cellule enracinée qui ne bloque rien — c'est le mode qui décide, pas le
  numéro ; un port publié dont la **cible** est privilégiée nommé de même, et son
  symétrique — un port **public** bas ne bloque rien, la Forge n'étant pas
  rootless ; le dossier qui dit qui termine le TLS et qu'aucun port n'est à
  demander ; les trois faits d'exploitation, dont la phrase qui nomme `linger` en
  rootless et `docker.service` en enraciné ; et une cellule **sans Docker** qui ne
  promet ni `docker pull` ni `restart:` — les dire sans démon serait mentir.
- Le parcours E2E du presse-papier constate les six ajouts **dans ce qui est
  réellement collé**. Le texte rendu sur le cas réel — `oauth.lelabs.tech` visant
  `443` sur une cellule rootless — a été relu en entier.
- **Le piège qui avait induit l'erreur est scindé.** « Une route ou un port
  public se demande au plan de contrôle » était vrai et incomplet : il parlait de
  ce qu'on crée, jamais de ce qui existe déjà. Il devient deux pièges, dont « une
  route active est déjà un chemin complet ».


### [x] SPK-102 · Le brief dit ce que « TLS » implique, et qui filtre quoi

**Seconde mesure sur le même agent, le 2026-09-14**, après les ajouts de SPK-101.
Interrogé sur l'absence de HTTPS dans sa pile, il a rendu une réponse **juste** —
ne pas mettre de proxy, le TLS est déjà terminé, le rootless interdit `443` et le
défi ACME —, mais il a dû **reconstruire tout le raisonnement** et l'écrire dans
son propre dossier d'architecture. Le briefing lui donnait `(TLS, active)` comme
un fait, sans jamais dire ce que ce fait **implique**.

Trois manques, et une erreur d'attribution :

1. **l'origine publique n'est écrite nulle part.** `https://<domaine>` est ce
   qu'une application doit connaître pour ne pas émettre des URL en `http://` —
   la panne la plus banale derrière un terminateur TLS. Il l'a résolue par
   `KC_HOSTNAME`, ce qui est juste pour Keycloak, mais chaque pile la
   redécouvrira ;
2. **« dois-je mettre un proxy dans ma pile ? » n'a pas de réponse écrite.** Il a
   dû l'argumenter, correctement, en cinq paragraphes ;
3. **ce que l'ingress n'ajoute pas** — HSTS, CSP, redirection d'un nom vers un
   autre, limitation de débit — n'est écrit nulle part. Vérifié : la
   configuration Caddy générée ne contient qu'un `reverse_proxy` et la route
   terminale de refus. Il l'a déduit juste, il n'aurait pas dû avoir à le
   déduire ;
4. **il a attribué au produit un filtrage qui n'est pas le sien.** « La cellule
   filtre la sortie SMTP sur 25, 465 et 587 » : le produit ne pose qu'une chaîne
   `input` sur le bridge (§48.1) et exige que la sortie NAT soit préservée. Le
   blocage vient de l'hébergeur. La mesure était bonne, la cause désignait le
   mauvais interlocuteur.

- Spécification : `docs/DAT.md` **§44.2 quater** (ce que TLS implique, ce que
  l'ingress n'ajoute pas) et **§44.2 quinquies** (le plan de contrôle ne filtre
  rien en sortie) · manuel M8. **Écrite et committée avant le code.**
- Dépend de : SPK-101 pour le mécanisme d'ingress, SPK-60 pour le modèle unique.
- Portée : le seul rendu — briefing de la cellule et dossier. **Aucune route,
  aucune migration, aucun champ de modèle nouveau** : tout se dérive de `tls`,
  que le modèle porte déjà.
- **Ce qui n'entre PAS dans le brief, et pourquoi** : les en-têtes que
  `reverse_proxy` transmet (`X-Forwarded-Proto`, `-For`, `-Host`) n'ont jamais
  été mesurés dans ce dépôt. Le §44 ne porte que des faits constatés ; la
  conséquence est donc écrite sous la forme qui n'en dépend pas — l'origine
  publique est connue, à l'application d'en être informée. **La mesure reste
  due** : elle exige une route réelle, ou un Caddy local rejouant la
  configuration générée.
- DoD : un test prouve qu'une route `tls` dit l'origine `https://` dans le
  briefing et le dossier ; un test prouve qu'une route **sans** TLS dit `http://`
  et ne prétend pas l'inverse ; un test prouve que le dossier dit ce que
  l'ingress n'ajoute pas et qu'un proxy dans la pile n'y changerait rien ; un
  test prouve que le texte attribue le filtrage sortant à l'hébergeur et non au
  plan de contrôle ; parcours E2E constatant les ajouts dans le presse-papier ;
  captures observées ; manuel M8 et changelog mis à jour ; `@spec` / `@verifies`
  posés.
- **Clos le 2026-09-14.** **7 preuves de service** : l'origine `https://` d'une
  route TLS dans les deux présentations ; une route **sans** TLS qui dit
  `http://` et ne prétend pas l'inverse ; le comportement de l'ingress qui
  **change avec lui** — on lui donne un handler d'en-têtes et la phrase « n'ajoute
  aucun en-tête » disparaît, ce qui est la preuve qu'il est calculé et non écrit ;
  les en-têtes transmis énumérés par le relevé et non récités ; l'attribution du
  filtrage sortant à l'hébergeur ; et deux preuves sur `ingress.comportement()`
  lui-même, dont le cas sans aucune route servie.
- **Mesuré sur la Forge réelle le 2026-09-14**, et c'est ce qui autorise à
  l'écrire : un Caddy **jetable** du même binaire que la production — 2.6.2 —,
  sur la boucle locale, rejouant la forme exacte de la configuration générée
  contre un amont qui rend ce qu'il reçoit. `X-Forwarded-For`,
  `X-Forwarded-Host`, `X-Forwarded-Proto` sont transmis et le `Host` demandé est
  conservé. La production n'a été **ni touchée ni configurée** : aucun processus,
  aucun fichier, aucun port laissés derrière — vérifié après coup.
- **Un fait de plus est tombé de cette mesure** : Caddy refuse de démarrer hors
  root parce que sa gestion automatique du TLS ouvre un écouteur de
  **redirection sur `:80`**. C'est la preuve, sur le binaire réel, qu'une route
  TLS reçoit sa redirection `http` → `https` sans que le produit l'écrive.
- **Ce qui reste dû** : la valeur `https` de `X-Forwarded-Proto` est **déduite**,
  pas mesurée — la sonde TLS sur port haut n'a rien rendu. Le texte dit donc « le
  schéma de la connexion reçue par la Forge », qui est mesuré, et non « `https` »
  comme un constat direct.
- Le parcours E2E du presse-papier constate les cinq ajouts dans ce qui est
  réellement collé.


### [x] SPK-103 · Variables et secrets se lisent en deux blocs, et se cherchent

Demandé par le responsable le 2026-09-14 : « sépare la vue entre variables et
secrets, un bloc des variables et un bloc des secrets, et rends-les
cherchables. »

L'écran mêle aujourd'hui les deux natures dans un seul tableau — au catalogue de
la Forge comme sur la facette d'un Spark — et sa colonne *Valeur* porte tantôt
une valeur, tantôt un badge « Secret » suivi d'une empreinte. Deux conséquences,
constatées sur le catalogue seedé :

1. **« quels secrets cette cellule reçoit-elle ? » se paie d'une lecture ligne à
   ligne.** C'est pourtant la question de la revue, celle qu'on pose avant
   d'ouvrir un accès, et le §43.4 borne exactement ce que leur déclaration
   protège. Une question qu'on fait payer est une question qu'on saute ;
2. **le tableau ne se cherche pas.** Le `.env` d'un locataire en porte vingt à
   quarante (§43.10) : depuis SPK-97 on sait en poser quarante d'un geste, et
   toujours pas en retrouver un.

- Spécification : `docs/DAT.md` **§43.11** (deux natures, deux blocs, et la
  recherche porte sur le NOM) · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-25** ·
  manuel M8. **Écrite et committée avant le code.**
- Portée : le seul RENDU de la console — `spark-env.js`, `forge-env.js`, leur
  état d'interface et la feuille de style. **Aucune route, aucune migration,
  aucun champ de modèle nouveau** : `is_secret` existe depuis SPK-58, et la
  recherche ne quitte jamais le navigateur.
- **Aucun changement de seed** : il pose déjà une variable **et** un secret à
  chacun des trois niveaux — catalogue de la Forge, entrées cochées d'un Spark,
  entrées propres d'un Spark. Les quatre blocs de `crm-production` sont donc
  peuplés, et ceux de `boutique` vides : les deux états se démontrent sans rien
  ajouter.
- Ce que l'unité ne doit PAS casser : le §43.3 — la valeur d'un secret ne
  s'affiche nulle part, et la recherche ne lui ouvre aucune voie ; le §43.6
  révisé — les deux niveaux gardent CHACUN leur section, la nature se découpant
  à l'intérieur et jamais à leur place ; le §43.9.4 — l'origine reste écrite sur
  chaque ligne ; le §14.4 — pas de champ de recherche là où il n'y a rien à
  chercher.
- **La recherche porte sur le NOM, et sur lui seul.** Chercher aussi dans les
  valeurs ferait d'un secret une ligne qu'aucune frappe ne trouve jamais :
  l'écran répondrait « aucun résultat » sur une entrée qui existe, et il le
  ferait pour la seule nature dont on ne peut pas vérifier le contraire.
- Dépend de : SPK-58 pour la déclaration de secret, SPK-64 pour la sélection au
  catalogue, SPK-97 pour le volume qui rend la recherche nécessaire.
- DoD : depuis le parcours canonique — page d'accueil, puis Forge →
  Environnement, et Spark → Environnement —, constater les blocs peuplés, frapper
  un fragment de nom et voir la vue se restreindre, **catalogue à cocher
  compris** ; constater qu'aucune frappe ne révèle la valeur d'un secret,
  cherchée explicitement dans le texte rendu ; constater qu'un bloc vidé par la
  recherche le DIT autrement qu'un bloc vide ; le champ reste atteignable quand
  il ne reste rien, sans quoi on ne pourrait plus sortir de l'état qu'il a causé ;
  tests unitaires de composant et test E2E propres à l'unité ; captures observées
  en 1440 px et 390 px, blocs vides compris ; manuel M8, DAT, design system et
  changelog mis à jour ; `@spec` / `@verifies` posés.
- **Clos le 2026-09-14.** **12 preuves** sur la logique partagée — dont celle qui
  ne se voit sur aucune capture : la recherche NE trouve PAS une entrée par sa
  valeur, y compris quand cette valeur est affichée —, **9 de plus** sur la
  facette d'un Spark et **6** sur le catalogue de la Forge, plus **2 parcours**
  contre la pile réelle depuis la page d'accueil.
- **Deux défauts n'ont été trouvés que par le clavier et par les captures**, et
  aucun n'aurait été vu autrement :
  - frapper « DATABASE » dans le champ écrivait **« ESABATAD »**. La repeinture
    reconstruit le champ, `focus()` le rend focusable et remet le curseur à
    l'offset 0. Aucune preuve existante ne pouvait le voir : toutes posent la
    valeur d'un coup avec `fill()`. La restauration rend désormais la
    **sélection** avec le focus (`DESIGN_SYSTEM.md` §14.3 complété), et la
    recherche du dépôt d'images — qui portait le même défaut depuis SPK-92 — en
    profite ;
  - la colonne des noms du catalogue était ferrée **à droite** : un
    `th scope="row"` sans la classe que le projet a écrite pour cela. Un seul
    tableau le cachait ; deux blocs de largeurs différentes l'ont rendu criant.
- Le parcours prouve aussi ce qu'un rendu ne peut pas dire : la frappe ne
  provoque **aucun appel** au serveur, et une entrée que la recherche masque
  **descend toujours** — constaté sur `sparkd`, pas à l'écran.
- **Série rejouée après synchronisation** : une autre session a poussé SPK-102 et
  SPK-93 pendant l'implémentation. Sur la branche à jour, les **131 parcours**
  passent, ainsi que 1326 preuves de service, 1325 de console et 6 du contrat.
- Captures observées : `spk103-blocs-spark.jpg`, `spk103-recherche-spark.jpg`,
  `spk103-recherche-sans-resultat.jpg`, `spk103-catalogue-blocs.jpg` et leurs
  deux variantes en 390 px, depuis la pile réelle.
- **Une reformulation qui n'était pas demandée** : « Variables propres à ce
  Spark » était devenu faux le jour où la section a porté aussi des secrets. La
  section porte des **entrées** ; leur nature se lit un cran plus bas. Le bouton
  suit — « Poser une entrée ». **Soumise au responsable et retenue le
  2026-09-14.**
- **Rien ne reste dû.** Le responsable a constaté la livraison complète le
  2026-09-14, et tranché les trois questions qu'elle laissait ouvertes : la
  reformulation est retenue, les absences par bloc restent telles quelles, et la
  recherche ne quitte pas l'interface. Étendre le même champ aux autres facettes
  n'est pas retenu et ne constitue pas une dette de cette unité
  (`docs/JOURNAL.md`, 2026-09-14).



### [x] SPK-104 · Trois notes de Spark : README, CONTRIBUTORS, INSTALL

Demandé par le responsable le 2026-09-14 : « un champ de texte libre associé à
chaque Spark, ajouté au brief et au LLMs.txt, qui permette au propriétaire de
donner des indications sur ce qui fait ce Spark et à quoi cela sert ». Puis,
précisé dans le même message : **trois** fichiers — un `README` qui décrit le
Spark, un `CONTRIBUTORS` qui dit comment il est configuré (sources, fichiers de
configuration, artefacts déployés, où se lisent les variables), un `INSTALL` qui
dit comment s'interfacer avec ce qui y est exposé (points d'entrée, routes,
jetons).

Le §44.7 dit depuis toujours que le briefing « ne décrit pas l'application du
locataire ». C'est ce trou-là que l'unité comble, sans le combler avec des faits
inventés : le produit ne connaît pas l'application, il **transporte** ce que ceux
qui la connaissent ont écrit.

- Spécification : `docs/DAT.md` **§54** (les trois notes, la garde des secrets,
  les permissions, la surface d'API, la console) · `docs/SCHEMA.md` **§10
  septies** (`spark_note`) · §44.5 et §44.9.2 complétés ·
  `docs/DESIGN_SYSTEM_APP.md` · manuel M8. **Écrite et committée avant le code.**
- Dépend de : SPK-60 pour le briefing, SPK-85 et SPK-99 pour le dossier, SPK-58
  pour les secrets que la garde compare, SPK-94/SPK-95 pour le régime de
  permissions de la seconde porte. **SPK-105 porte le canal par lequel la cellule
  propose une note** : les deux unités se livrent ensemble.

**Les arbitrages du responsable, tranchés le 2026-09-14 avant toute ligne de
code** (`docs/JOURNAL.md`) :

1. **le dossier pour un LLM porte les trois textes en entier ; le `BRIEFING.md`
   les NOMME** (§54.5). Celui qui lit le briefing est déjà dans la cellule, à
   trois lignes de commande des fichiers ; celui qui lit le dossier n'y est pas
   encore entré et ne peut rien ouvrir ;
2. **le produit refuse un texte qui porte la valeur d'un secret connu du Spark**,
   au-dessus d'un plancher de huit caractères, en nommant la variable et jamais
   la valeur (§54.6). La garde vaut aux **deux** entrées : l'enregistrement
   depuis la console et l'acceptation d'une suggestion ;
3. **les notes sont une PROJECTION, comme tout le reste** (§54.4) —
   **arbitrage révisé le même jour**. La première rédaction en faisait des
   fichiers à double sens, réconciliés contre la cellule ; le responsable a
   tranché ensuite que ce qui vient de la cellule passe par le fichier `.?` de
   SPK-105. Le produit n'a donc plus **aucune** exception à « le registre écrit,
   la cellule reçoit », et l'unité perd sa réconciliation, son empreinte de
   projection et sa quarantaine ;
4. **en rootless, la seconde porte lit la note et peut écrire sa proposition**
   (§54.8) : écrire la note elle-même ne servirait à rien, puisque le produit la
   réécrit.

**Portée, et découpage persisté** (CLAUDE.md §5 : le plan de découpage est un
artefact, pas une narration) :

1. **Documentation seule** — DAT §54, SCHEMA §10 septies, cette unité, journal,
   changelog, contrat de déploiement. Aucun code. *Fait.*
2. **Registre et service** — migration `017_notes_spark.sql`, module `notes.py`
   (modèle, garde des secrets, projection), `pull_file` sur les deux pilotes,
   routes `GET`/`PUT`, contrat d'API régénéré, audit. Preuves d'unité et d'API.
   *Fait : 18 preuves propres.* L'en-tête nomme désormais le `.?` par lequel la
   cellule propose une note — il n'a été ajouté qu'une fois ce fichier réel
   (SPK-105), un document ne désignant pas un fichier absent.
3. **Briefing et dossier** — les notes nommées dans `BRIEFING.md` avec la
   commande qui les lit, portées en entier dans le dossier, et les points du
   §54.7 écrits dans les deux. Preuves de rendu, dont la garde du §44.9.3
   rejouée sur un dossier augmenté. *Fait, avec le chunk 3 de SPK-105 : les
   deux textes se rédigent ensemble ou ils se contrediraient.*
4. **Console** — facette *Notes*, trois éditeurs, les trois états du §54.10, le
   refus `409` qui ne perd pas la saisie. Preuves de composant, design system.
   *Fait : 17 preuves de composant, 846 de console au vert ; SPK-DS-26 et
   SPK-DS-27 écrites ; manuel M8 illustré depuis la pile réelle.* Deux défauts
   trouvés **à l'écran** et corrigés : le titre répétait « README README.md » et
   passait sur deux lignes à 390 px ; le routeur portait une liste de facettes
   RECOPIÉE, qui rendait `#/sparks/x/notes` inatteignable — elle est désormais
   dérivée de la table des onglets.
5. **Seed, E2E, captures, manuel, README** — un Spark seedé porte ses trois
   notes par le vrai chemin d'API ; un parcours les écrit depuis l'interface et
   les relit dans la cellule ; captures observées aux deux formats. *Fait.* Le
   seed pose les **trois** états d'une note et laisse `install` non écrite :
   sans elle, la distinction du §14.6 serait invérifiable à l'œil. Le parcours
   `une note écrite à l'écran arrive DANS la cellule` frappe le texte **touche à
   touche** (§14.3) et constate le **fichier posé**, qu'aucune route ne sert.

- **Aucune variable d'environnement** n'est introduite (§53). Le seul état neuf
  est la table `spark_note`.
- Ce que l'unité ne doit PAS casser : le §43.5.1 — les valeurs de secrets entrent
  dans la garde et n'en sortent jamais ; le §35.2 — un Spark protégé refuse
  l'enregistrement d'une note (`423`) ; le §21.4 — le journal porte
  l'identifiant, la révision et la longueur, jamais le texte.
- DoD : un test prouve qu'une note jamais écrite se distingue d'une note vide ;
  un test prouve le `409` sur révision périmée ; un test prouve le refus nommant
  la variable **sans** rendre la valeur ; un test prouve qu'un Spark protégé
  refuse en `423` ; un test prouve que le dossier porte les trois textes et que
  le `BRIEFING.md` ne porte que leurs chemins ; un parcours E2E écrit une note
  depuis la console et la relit dans la cellule, par l'interface, sans URL
  profonde ni appel d'API pour agir ; captures observées aux deux formats ;
  README, DAT, SCHEMA, design system, manuel M8, changelog et contrat de
  déploiement à jour ; `@spec` / `@verifies` posés.

- **Clos le 2026-09-14.** 1388 preuves de service, 864 de console, 14 de
  harnais, 6 de contrat, `make build` au vert, et **131 parcours verts** sur la
  campagne complète. Les deux parcours de cette unité en font partie.
- **Trois parcours restent rouges dans la campagne, et aucun n'appartient à
  cette unité.** Ils forment une seule chaîne, enracinée dans le parcours
  *Alertes* de **SPK-62**, encore non committé : sa séquence de nettoyage
  remplit ses champs sans attendre le repaint de la réponse précédente, laisse
  donc un gabarit au registre, et les deux parcours d'alerte suivants ne
  reconnaissent plus le corps par défaut du §47.4. **Mesuré dans les deux
  sens** : leur parcours passe contre la build d'avant I-02 et échoue contre
  celle d'après. L'ancien code masquait leur course par un `vider(3.0)` que la
  correction a supprimé — le produit est juste, leur parcours a une course, et
  la correction appartient à la session qui porte SPK-62 (`docs/JOURNAL.md`).
- **Déployé** : la migration `017` est appliquée sur la Forge depuis le
  2026-09-14T18:40Z (OP-19), et la Forge tourne depuis le 2026-09-17 une build
  qui porte SPK-104 à SPK-108 (OP-21) — relevé en lecture seule le 2026-09-23 :
  `0.post1.dev856+g565e5c688`.



### [x] SPK-105 · Le fichier `.?` : le seul canal par lequel la cellule propose

Demandé par le responsable le 2026-09-14, en deux temps. D'abord : « un agent
peut déposer des fichiers de variables et des secrets souhaités ; l'UI surveille
ces fichiers et propose un bouton pour inspecter les variables suggérées et les
ajouter au Spark ; les fichiers sont remis à zéro à l'acceptation ou au refus, et
persistent s'ils sont seulement consultés. Cette mécanique doit exister aussi
pour les routes. » Puis, en voyant que cela recouvrait SPK-104 : « chaque fichier
aurait le fichier sans extension — les valeurs réelles — et le même avec `.?`,
qui existe seulement pour proposer une modification ».

**C'est la seconde formulation qui fait l'unité**, et elle vaut mieux : elle ne
crée pas un mécanisme de plus à côté des fichiers existants, elle donne au
produit **une seule règle, sans exception** — tout fichier posé est régénéré
depuis le registre, et le `.?` voisin est le seul endroit où la cellule propose.

- Spécification : `docs/DAT.md` **§55** (la règle, les six paires, le cycle de
  vie, la garde d'empreinte, les permissions, ce que le dossier doit dire, la
  surface d'API, la console), §55.3.1 (le fichier `/etc/spark/routes`, nouveau) ·
  §44.9.7 complété · `docs/DESIGN_SYSTEM_APP.md` · manuel M8. **Écrite et
  committée avant le code.**
- Dépend de : SPK-104 pour les notes et la lecture de fichiers dans la cellule,
  SPK-97 pour l'import de lot que l'acceptation emploie, SPK-64/SPK-58 pour
  l'environnement, SPK-20 pour la création de route.

**Ce qui décide de l'unité, et qu'il ne faut pas perdre de vue :**

1. **Une suggestion n'est pas une écriture** (§55.4). Le §35.1 tient entier : un
   fichier déposé dans une cellule n'a aucun effet tant qu'un humain ne l'ouvre
   pas. Il n'existe **aucun** mode d'acceptation automatique, et il n'en
   existera pas ;
2. **consulter ne consomme pas** (§55.5). Accepter ou refuser **vide** le
   fichier — il n'est jamais supprimé : le `.?` existe toujours, posé vide par le
   produit, ce qui le rend découvrable d'un `ls` et permet à la seconde porte
   d'y écrire sans que le dossier lui soit ouvert. Une acceptation **partielle**
   ne retire que ce qu'elle accepte : ce qui n'a pas été retenu reste en attente
   — règle révisée par le responsable le 2026-09-23 (SPK-114) ;
3. **la projection ne l'écrase jamais quand il n'est pas vide** : écraser une
   proposition en attente détruirait ce que l'unité existe pour transporter ;
4. **un refus du produit ne consomme pas** — garde des secrets, grammaire
   fautive, domaine déjà pris laissent le fichier intact et nomment la cause ;
5. **le chemin EST la déclaration de nature** — `variables.env` / `secrets.env`
   (§55.3) —, et elle reste une **proposition** : le propriétaire coche ligne par
   ligne, comme au §43.10.2 ;
6. **en rootless, `root` comme `spark-docker` écrivent les `.?`** (§55.6) ; ni
   l'un ni l'autre ne décide. La seule divulgation possible serait
   `/run/spark/secrets`, que le §42.2 ter ouvre **déjà** en lecture au groupe ;
7. **l'agent apprend le sort de sa demande par ce qui est déjà vrai** (§55.5.1) :
   le `.?` redevenu vide, et le fichier réel d'à côté. Aucun accusé de réception
   n'est écrit — ce serait une vérité de plus à tenir fraîche ;
8. **`/etc/spark/routes` est un fichier nouveau** (§55.3.1), qui manquait : la
   cellule ne pouvait lire les routes qui la visent qu'en analysant une
   présentation. Il porte la **même grammaire** que sa proposition.

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT §55, cette unité, journal, changelog. *Fait.*
2. **Service et API** — module `suggestions.py` (pose des `.?`, lecture,
   empreinte, application, vidage), le fichier `/etc/spark/routes`, trois
   routes, contrat régénéré, audit. Preuves d'unité et d'API.
   *Fait : 28 preuves propres, 1377 preuves de service au vert.* **L'analyse
   reste dans la console** (§55.8, révisé avant implémentation) : la grammaire
   du §43.10.1 existe une seule fois, dans `env-import.js`, et le §43.10.3 pose
   que le serveur reçoit des entrées structurées et jamais du texte.
3. **Dossier pour un LLM** — la section du §55.7 et la consigne d'accès unique,
   dans le même chunk que celles de SPK-104. *Fait.* Le texte **ne nomme aucun
   écran** : il dit ce qui arrive à la proposition, pas où le propriétaire la
   lit. Nommer un écran ferait dépendre ce dossier d'une interface qu'il ne
   connaît pas — et l'aurait fait mentir tant que celle-ci n'existe pas.
4. **Console** — bannières et écrans d'acceptation sur les facettes
   *Environnement*, *Routes* et *Notes*, réemployant la relecture du §43.10.2.
   *Fait : 18 preuves de composant.* La grammaire de `routes.conf` est écrite
   **une fois**, dans la console, à côté de celle des `.env` (§55.8). Un défaut
   trouvé à l'écran : le compte rendu disparaissait avec la proposition qu'il
   décrivait — l'exploitant venait d'agir et n'avait plus aucune confirmation
   (§1.3, §6.11).
5. **Seed, E2E, captures, manuel, README** — un Spark seedé porte une proposition
   de chaque nature ; un parcours dépose depuis la cellule, inspecte, accepte
   partiellement et constate le vidage **et** l'effet au registre. *Fait.* Le
   parcours `une proposition déposée dans la cellule s'accepte EN PARTIE` ouvre
   la relecture, la **referme sans trancher** et vérifie que la proposition est
   toujours là — sans quoi « consulter ne consomme pas » ne serait qu'affirmé —,
   puis constate les trois effets : ce qui entre au registre, ce qui n'y entre
   pas, et le `.?` vidé. Une proposition voisine, que personne n'a touchée,
   reste intacte.

- **Aucune migration, aucune variable d'environnement** : le fichier dans la
  cellule EST l'état.
- Ce que l'unité ne doit PAS casser : le §35.1 — rien ne s'applique sans geste
  humain ; le §43.3 — la nature reste déclarée par le propriétaire ; le §18.4 et
  le §43.9 — l'application passe par les contrôles existants et n'ouvre aucun
  chemin d'écriture propre ; le §39 — les ports publiés restent hors suggestion ;
  le §43.5.2 — une proposition de secret vit dans le tmpfs et n'y survit pas au
  redémarrage, ce que le dossier doit dire.
- DoD : un test prouve qu'une consultation ne vide rien ; un test prouve
  qu'accepter et refuser vident, y compris sur acceptation partielle ; un test
  prouve qu'une projection n'écrase pas une proposition en attente ; un test
  prouve le `409` sur empreinte périmée ; un test prouve qu'un fichier illisible
  est nommé avec sa ligne et n'offre que le refus ; un test prouve qu'un refus
  du produit ne consomme pas ; un test prouve qu'un domaine déjà pris est refusé
  par le contrôle existant ; un test prouve qu'un Spark protégé refuse en `423`
  les deux gestes ; un parcours E2E dépose, inspecte, accepte partiellement et
  vérifie les trois effets — registre, `.?` vidé, fichier réel reprojeté ;
  captures observées aux deux formats ; documentation complète ; `@spec` /
  `@verifies` posés.

- **Clos le 2026-09-14**, avec SPK-104 : les deux unités se livrent ensemble, et
  leurs preuves sont les mêmes suites. Les trois parcours rouges de la campagne
  sont ceux décrits ci-dessus, tous enracinés dans SPK-62 et aucun dans cette
  unité.
- **Déployé** avec la build d'OP-21 (2026-09-17). Le journal de la Forge porte
  des propositions acceptées depuis la console le 2026-09-23.



### [x] SPK-106 · Un verrou exclusif : une seule épreuve à la fois sur le poste

**Demandé par le responsable le 2026-09-14, après que je lui ai coûté des heures
de travail.** J'ai lancé quatre campagnes E2E coup sur coup en tâche de fond ;
chacune monte `sparkd`, la console et un Chromium. La mémoire du poste a été
épuisée, le noyau a tué le dernier processus (code 137), et cette mort brutale a
emporté la restauration de fichier qu'il devait faire en sortant.

Sa demande, mot pour mot : « mets un mutex, un mutex exclusif inviolable : si tu
es trop con pour t'en rappeler, que ça te pète à la gueule ».

- Spécification : `docs/DAT.md` **§29.8**, **§29.8 bis** (complété le
  2026-09-17 : le plafond mémoire du harnais, et le refus d'une épave dont la
  pile survit) · README, section du harnais · `CLAUDE.md` §15 bis.
- **Aucune variable d'environnement, aucun argument de contournement** (§53) :
  un verrou qu'on peut lever est un verrou qu'on lève le jour où il sert.
- **Complété le 2026-09-17**, après un second incident : un harnais tué en
  `137` laissait ses Chromium vivants, et l'épave était reprise. Le verrou
  inscrit la session du porteur et refuse tant qu'un processus de cette session
  vit, en nommant ce qu'il faut tuer (1 preuve de plus, 8 au total). Et le
  harnais entier tourne dans un scope systemd plafonné à 8 Go : un emballement
  est tué à la borne, jamais la machine.
- Ce qui décide de l'unité :
  1. **il est posé dans `monterPile()`**, pas dans le `Makefile`. Une cible
     qu'on oublie d'emprunter ne protège rien, et `node e2e/…` monte la même
     pile. Les cinq scripts qui lancent un navigateur sans monter de pile le
     prennent à l'import ;
  2. **il refuse, il n'attend pas**, et le refus NOMME le porteur ;
  3. **une épave se reprend en le disant** — `SIGKILL` ne laisse aucun
     nettoyage, et c'est exactement le cas qui a causé l'incident ;
  4. **un verrou illisible est refusé**, jamais repris : on ne devine pas.
- DoD : 7 preuves dans `e2e/verrou.test.mjs`, dont aucune ne monte de pile —
  le verrou doit être éprouvable sans payer ce qu'il existe pour empêcher. Une
  preuve emploie un VRAI second processus : deux appels dans le même
  processus partageraient la variable en mémoire et ne prouveraient rien. Une
  preuve vérifie que le message de refus ne nomme aucun réglage de
  contournement. Refus constaté à l'écran contre `monterPile()` : aucune pile,
  aucun navigateur n'est alloué avant le refus.

### [x] SPK-107 · Une proposition peut DEMANDER une valeur, et dire à quoi elle sert

**Demandé par le responsable le 2026-09-16**, en deux phrases : « on instruit
l'agent qu'il peut aussi poser dans les suggestions une variable (ou un secret)
VIDE, et dans ce cas là l'UI force l'utilisateur à saisir une valeur pour
l'importer » ; et « les variables et les secrets suggérés peuvent être
accompagnés d'un commentaire : pour le poser il faut précéder la déclaration
d'un commentaire, une seule ligne, tronqué à 120 chars ».

Le canal `.?` de SPK-105 transporte ce qu'un agent **sait**. Il ne transportait
pas ce qu'il **ignore** — et c'est le cas ordinaire : celui qui installe une pile
sait qu'il lui faut `SMTP_PASSWORD`, et c'est exactement la valeur qu'il ne peut
pas connaître. Sans cette unité, il invente une valeur de remplissage que le
propriétaire accepte sans la voir, ou il se tait.

- Spécification : `docs/DAT.md` **§55.3.3** (le vide est une demande, le
  commentaire est une étiquette), **§55.9.1** (le champ, le bouton désactivé, ce
  qui survit au repli), §55.7 complété (en-tête et dossier pour un LLM),
  §43.10.1 complété (la ligne `#` est portée par la déclaration suivante) ·
  `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-28** · manuel M8. **Écrite et committée
  avant le code.**
- Dépend de : SPK-105 pour le canal et l'écran d'acceptation, SPK-97 pour la
  grammaire et la relecture d'un lot.

**Ce qui décide de l'unité :**

1. **`NOM=` dans un `.?` d'environnement veut dire « posez-la »**, pas « vide ».
   La console ouvre un champ et refuse d'importer la ligne tant qu'il est vide ;
2. **le lot collé, lui, garde `A=` pour une valeur vide** (§43.10.1). La
   divergence est voulue et écrite : ce qui sépare les deux n'est pas la syntaxe,
   c'est **qui a écrit la ligne**. Celui qui colle est l'auteur de son texte ;
   celui qui relit une proposition ne peut pas demander à son auteur ce qu'il
   voulait dire ;
3. **écarter la ligne reste la sortie** (§55.5) : aucun mécanisme neuf pour
   refuser une demande, et aucun bouton de plus ;
4. **le commentaire est une étiquette, pas une documentation** : une seule ligne,
   la plus proche, 120 caractères, coupure **visible**. Une ligne séparée par un
   blanc ne se rattache à rien ;
5. **le commentaire n'entre jamais au registre.** Il explique la demande ; il ne
   fait pas partie de la valeur, et rien ne le conserve après la décision ;
6. **la grammaire reste écrite une seule fois** (§55.8), donc le commentaire se
   lit AUSSI à la relecture d'un lot collé. Le §44.9.7 invite l'agent à remettre
   le même texte de la main à la main : un texte qui perdrait ses commentaires
   selon la porte empruntée ferait mentir cette phrase ;
7. **la valeur tapée se lit en clair**, même sur une ligne secrète (§43.10.2) :
   elle sort du clavier de qui la lit, la masquer empêcherait de vérifier sa
   frappe sans rien protéger ;
8. **ce qui est tapé survit au repli**, et la frappe ne repeint pas le tableau
   (§14.3).

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT §55.3.3, §55.9.1, §55.7 et §43.10.1 complétés,
   cette unité, SPK-DS-28, journal, changelog. *Fait, et committé avant le code.*
2. **Grammaire et console** — le commentaire lu dans `env-import.js`, le champ de
   saisie et la garde du bouton dans `spark-suggestions.js`, l'état des valeurs
   saisies dans `app.js`. *Fait : 8 preuves de grammaire, 9 de composant.* Ce qui
   part au serveur est construit **à côté** de ce qui s'affiche —
   `entreesAppliquees` — plutôt qu'en ligne dans `app.js` : c'est la même
   garantie qu'au §55.8, et c'est ce qui la rend éprouvable.
3. **Ce que la cellule lit** — l'en-tête des deux `.?` d'environnement et la
   section du dossier pour un LLM disent les deux gestes, avec un exemple.
   *Fait : 2 preuves de service.*
4. **Seed, E2E, captures, manuel** — la proposition seedée porte une variable
   vide commentée ; le parcours la saisit, l'applique, et constate la valeur au
   registre. *Fait.* Trois défauts trouvés **à l'écran** et corrigés avant de
   clore (SPK-DS-28) : l'étiquette héritait de la graisse de l'en-tête de ligne
   et se lisait comme un second nom ; la phrase de la ligne se démentait dès la
   première touche, alors qu'elle ne se repeint pas ; et le tableau ne signalait
   son défilement que par une ombre, alors que ce qui sort de l'écran peut
   désormais être le champ que le geste attend.

- **Aucune migration, aucune variable d'environnement, aucune route nouvelle** :
  le serveur reçoit déjà des entrées structurées (§55.8), et une valeur saisie à
  l'écran est une valeur comme une autre.
- Ce que l'unité ne doit PAS casser : le §43.10.1 — un lot collé garde sa valeur
  vide ; le §55.5 — consulter ne consomme pas (et, depuis SPK-114, écarter non
  plus) ; le §43.3 — la nature reste déclarée par le propriétaire ; le
  §14.3 — rien ne se repeint sous les doigts.
- **Clos le 2026-09-16.** Campagne E2E rejouée **avant et après** le changement,
  à l'identique : 132 parcours verts, 3 rouges — `onglet Alertes`, `alerte hors
  bande` et `révoquer une clé malgré le gel` — **exactement les mêmes dans les
  deux séries**, donc étrangers à cette unité. La preuve de classes CSS reste
  rouge sur ses quatre classes antérieures, elles aussi inchangées.
- **Déployé** avec la build d'OP-21 (2026-09-17), comme SPK-105.
- DoD : une preuve montre qu'une ligne `#` collée à une déclaration est portée
  par elle, et qu'une ligne séparée par un blanc ne l'est pas ; une preuve montre
  la coupure à 120 caractères ; une preuve montre que le commentaire n'est pas
  envoyé au serveur ; une preuve montre le champ rendu pour une valeur vide et le
  bouton désactivé avec sa raison ; une preuve montre qu'une ligne vide
  **écartée** ne bloque plus ; une preuve montre que la valeur saisie part au
  serveur à la place du vide ; une preuve montre que l'en-tête des deux `.?`
  d'environnement dit les deux gestes ; un parcours E2E saisit la valeur demandée
  depuis l'écran et la constate au registre ; captures observées aux deux
  formats ; documentation complète ; `@spec` / `@verifies` posés.

### [x] SPK-112 · Une route sans TLS le dit et se corrige d'un geste, et la cellule ne la propose plus par méprise

**Constat du responsable le 2026-09-23** : « j'ai accepté la suggestion d'une
route et appuyé sur DNS pour poser le record, mais je vois une pastille "sans
TLS" et je ne vois rien pour résoudre ce sujet ». Proposition de correction
validée le même jour.

Relevé en lecture seule sur la Forge le même jour : `crm.lelabs.tech` a été
déclarée `tls: false` par l'acceptation d'une proposition de la cellule
(`spark.suggestion.apply` routes et `ingress.declare`, 14:33:51Z), puis corrigée
`tls false → true` par *Modifier* à 15:30:20Z ; le certificat a été émis et
`https://` répond. Trois défauts, un par étage :

1. **la cellule a proposé `clair` par méprise, et le produit l'y a conduite.**
   `/etc/spark/routes` pose la grammaire `[tls|clair]` puis, deux lignes plus
   bas, « servez en CLAIR » ; le briefing répète « servez en clair » et « la pile
   doit écouter sur N, en clair ». Le même mot désigne le protocole de la pile —
   qui écoute bien en HTTP simple — et le côté public de la route ;
2. **l'écran d'acceptation ne le signalait pas** : « en clair » dans une
   colonne, sans avertissement ni moyen de passer la ligne en TLS avant
   d'accepter ;
3. **la pastille « sans TLS » était une impasse** : le remède — *Modifier*, puis
   *Certificat TLS automatique* — existait, mais rien ne le reliait à la
   pastille, et le manuel ne le disait pas.

- Spécification : `docs/DAT.md` **§18.3 quater** (une route sans TLS le dit, et
  se corrige d'un geste), **§55.3.1** précisé (le dernier mot règle le côté
  PUBLIC ; la pile ne se dit plus « en clair »), **§55.9.2** (la case TLS de la
  relecture), §44.2 bis corrigé · §18.3 ter, §18.5 · `docs/DESIGN_SYSTEM.md` §6.8
  (une pastille d'écart porte sa sortie) · `docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-31 · manuel M7, M8. **Écrite et committée avant le code.**
- Dépend de : SPK-89 (corriger une route), SPK-105 (le canal `.?`), SPK-101 et
  SPK-102 (le briefing).

**Ce qui décide de l'unité :**

1. **la grammaire ne change pas.** `tls` reste le défaut, `clair` reste le mot
   qui publie en `http://` : changer un mot casserait les fichiers déjà écrits
   et les propositions en attente. Ce qui change est ce que le produit dit
   autour — la pile sert « en HTTP simple », et chaque texte qui montre la
   grammaire dit que le dernier mot règle le côté public ;
2. **la relecture d'une proposition de routes porte une case *TLS* par ligne**,
   pré-cochée d'après la proposition, comme la case *Secret* de
   l'environnement : le propriétaire a le dernier mot, et ce qui part est la case
   telle qu'elle est cochée. Une ligne proposée sans TLS le dit en toutes
   lettres, et la mention reste vraie quelle que soit la case ;
3. **une route sans TLS porte un bouton *Activer le TLS*** à côté de sa
   pastille : la correction du §18.3 ter, port inchangé — même `PATCH`, même
   journal, même passage par « non appliquée ». Réparateur, sans paramètre,
   réversible : pas de confirmation ;
4. **rien de nouveau côté API ni registre** : aucune migration, aucune route
   d'API, aucune variable d'environnement.

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT, cette unité et SPK-113, design system,
   journal. *Fait, committé avant le code.* Le changelog suit le code : il ne
   décrit que ce qui existe.
2. **Textes remis à la cellule** — `suggestions.py` (en-tête de `routes.?`,
   `/etc/spark/routes`) et `briefing.py` (grammaire, consignes de la pile) ;
   preuves sparkd. *Fait : quatre preuves rouges avant la correction, vertes
   après ; 1461 preuves sparkd au vert.*
3. **Console** — case *TLS* et avertissement dans la relecture ; bouton
   *Activer le TLS* ; preuves de composant. *Fait : sept preuves rouges avant,
   vertes après ; la campagne de composants est verte hors des quatre classes
   CSS déjà consignées au rapport d'incohérences.*
4. **Seed, E2E, captures, manuel** — une route seedée sans TLS, une proposition
   seedée `clair` ; un parcours accepte la proposition en cochant TLS et
   constate `tls` au registre ; un parcours active le TLS d'une route depuis sa
   ligne et le constate ; captures observées aux deux formats ; M7 et M8.
   *Fait : seed prouvé (`intranet.example.com` en clair et une proposition
   `clair` sur `ubuntu-24`) ; les deux parcours passent — la case cochée au
   clavier entre au registre en TLS, « Activer le TLS » garde l'identité et le
   port de la route, écrit `ingress.update` avec l'avant et l'après, rend le
   focus à « Modifier », et un Spark protégé refuse dans la section ; sept
   captures observées, dont 390 px ; manuel M7 et M8 et leurs deux
   illustrations, `m7-route-sans-tls` et `m8-proposition-routes`, produites par
   le harnais et observées.*
5. **Déploiement** — OP-25 : les textes remis à la cellule sont servis par
   `sparkd` et n'atteignent la Forge qu'à sa mise à jour. La console est locale
   et se relance. *Appliqué le 2026-09-23 — il porte aussi SPK-114 et SPK-115 ;
   la lecture dans une cellule d'essai n'a pas été rejouée, faute de cellule
   d'essai.*

- **Clos le 2026-09-23.** Campagne E2E entière : **138 verts sur 141**, les trois
  rouges étant ceux du rapport d'incohérences du 2026-09-18 (canal d'alerte hors
  bande), sans rapport avec cette unité. Deux corrections de parcours en
  chemin, aucune du produit : deux sélecteurs qui lisaient le premier
  avertissement et le premier badge de la ligne, et une lecture du focus faite
  avant qu'il soit posé — elle attend désormais la condition.
- **Déployé le 2026-09-23** (OP-25).

- Ce que l'unité ne doit PAS casser : une route volontairement en clair reste
  déclarable et proposable (`clair`) ; les fichiers déjà écrits se lisent à
  l'identique ; §55.4 — rien ne s'applique sans geste humain ; §18.3 ter — ni le
  domaine ni le Spark ne se corrigent.
- DoD : preuves sparkd que les textes remis à la cellule ne disent plus « en
  clair » de la pile et disent ce que règle le dernier mot ; preuves de composant
  de la case *TLS* (pré-cochée d'après la proposition, envoyée telle que cochée),
  de la mention et de l'avertissement, et du bouton présent sur une route sans
  TLS seulement ; parcours E2E des deux gestes, qui constatent l'effet au
  registre ; captures observées ; seed ; manuel ; `@spec` / `@verifies` posés.

### [~] SPK-113 · Une route TLS ne se sert plus en clair : `http://` renvoie vers `https://`

**Constaté le 2026-09-23** en vérifiant SPK-112 : `http://crm.lelabs.tech/` et
`http://devis.lelabs.tech/`, deux routes `tls = 1`, répondent `200` en clair sans
renvoyer vers `https://`. Le §18.3 le consigne désormais comme l'état réel.
Ajouté au backlog avec l'accord du responsable du même jour, **en unité
distincte de SPK-112** : elle change le comportement public de toutes les routes
TLS de la Forge — celles des locataires comprises —, et elle exige une mesure
avant d'écrire une ligne.

- Spécification : `docs/DAT.md` §18.2 (la forme produite), §18.3 (la mesure et la
  décision) · `docs/AGENT_RUNBOOK.md` · `docs/PROD_MIGRATIONS.md` (OP-53).
- **Mesure faite le 2026-11-25**, sur Caddy 2.6.2 en conteneur jetable, avec la
  configuration produite par `build_config` — ni Forge, ni cellule de locataire :
  l'hypothèse est **confirmée** (un seul serveur sur `:80` et `:443` : aucune redirection
  automatique) ; une **route de redirection explicite `308`** par route TLS, posée juste
  avant sa route de proxy, redirige ; une route `tls = 0` reste servie en clair ; un domaine
  non routé garde son `404` ; **un défi `HTTP-01` passe** (certificat obtenu auprès d'une
  autorité ACME locale, `TLS-ALPN` désactivé).
- Portée : `ingress.build_config` émet la redirection ; `_nb_servies` et `comportement()` ne
  la comptent pas comme un site servi ; le briefing d'un agent dit ce que fait l'ingress
  (calculé depuis la configuration, jamais écrit en dur) ; le manuel M7 le dit à
  l'exploitant.
- DoD : mesure consignée (fait) ; preuve unitaire de la configuration rendue ; banc
  `scripts/mesures-spk113.sh` vert contre un vrai Caddy ; DAT, manuel, runbook agent et
  contrat de déploiement à jour ; `@spec` / `@verifies` posés ; **preuve sur la Forge**
  depuis une cellule d'essai — sur instruction du responsable (OP-53), jamais sur une cellule
  de locataire.
- **Vérifié le 2026-11-28, hors Forge** : 2424 preuves `sparkd` (dont `test_ingress_redirection.py`, huit, rouges avant le code) ;
  banc `scripts/mesures-spk113.sh` vert sur Caddy 2.6.2 ; parcours « copier le dossier d'un Spark » (le briefing dit le `308`) ;
  **campagne complète 176 sur 176**. Un test existant a révélé un vrai défaut en route : la lecture de la configuration vivante
  (`_cibles_vivantes`) prenait la redirection pour la route du domaine. **Reste `[~]`** : la preuve sur une cellule d'essai de la
  Forge, sur instruction du responsable (OP-53) — l'unité change le comportement public de toutes les routes TLS.

### [x] SPK-114 · Écarter une ligne proposée ne la refuse pas : elle reste en attente

**Décision du responsable le 2026-09-23** : « les suggestions que je ne coche
pas, elles sont écartées (si valeur vide en attente de saisie) ; ce n'est pas
bon, je peux très bien les écarter de l'acceptation car je n'ai pas les valeurs
là maintenant, et donc je veux qu'elles restent dans la pile des suggestions.
Seul un refus ou une acceptation explicite doit supprimer de la pile de
suggestion. »

Elle remplace la règle d'origine de SPK-105 — une acceptation partielle vidait
tout le fichier, « ce qui n'a pas été retenu a été refusé, pas ajourné ».

- Spécification : `docs/DAT.md` **§55.5** révisé (écarter n'est pas refuser),
  §55.5.1 (ce que l'agent lit du sort de sa demande), §55.8 (`apply` porte
  `conserver`), §55.3.3 et §55.9.1 (une demande écartée reste en attente), §55.9
  (ce que l'écran dit du reste) · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-27,
  SPK-DS-28 · manuel M8. **Écrite et committée avant le code.**
- Dépend de : SPK-105, SPK-107 ; s'appuie sur la case *TLS* de SPK-112 pour les
  routes.

**Ce qui décide de l'unité :**

1. **seule une décision explicite retire une ligne** : l'accepter (elle entre au
   registre et sort du `.?`) ou « Tout refuser » (le `.?` est vidé) ;
2. **une ligne non retenue reste dans le `.?`**, telle que son auteur l'a
   écrite, avec son étiquette ; une ligne illisible aussi ; le fichier n'est
   vidé que quand plus rien n'attend ;
3. **refuser une partie seulement se fait en deux temps** — accepter ce qu'on
   garde, puis « Tout refuser » sur le reste. Aucun troisième état par ligne :
   la case *Retenir* garde deux sens, accepter maintenant ou laisser attendre ;
4. **le serveur ne lit toujours aucune grammaire** (§55.8) : la console envoie
   les numéros des lignes à conserver, le serveur réécrit l'en-tête suivi de ces
   lignes. L'empreinte relue (§55.5.2) garde la réécriture ;
5. **l'écran le dit** : sous les boutons, que les lignes non retenues restent en
   attente ; après une acceptation partielle, combien ont été appliquées et
   combien attendent ; le journal compte les lignes laissées, sans leur contenu.

- Portée : variables, secrets et routes. Une note se tranche en entier et
  n'est pas concernée.
- Aucune migration, aucune variable d'environnement : le fichier dans la
  cellule EST l'état de la proposition.
- Ce que l'unité ne doit PAS casser : consulter ne consomme pas (§55.5) ; la
  garde d'empreinte (§55.5.2) ; un refus du produit ne consomme pas ; « Tout
  refuser » vide toujours ; le §55.4 — rien ne s'applique sans geste humain.
- DoD : preuves sparkd — `conserver` réécrit l'en-tête et ces lignes seules,
  une liste vide vide le fichier, l'empreinte périmée refuse sans rien écrire,
  le journal compte sans contenu ; preuves de composant — les lignes à
  conserver (entrée non retenue, son étiquette, ligne illisible) et le texte
  sous les boutons ; parcours E2E qui écarte une demande sans valeur, accepte le
  reste, constate au registre ce qui est entré, puis rouvre et retrouve la
  demande en attente, et la refuse ; seed inchangé ou complété ; captures ;
  manuel M8 ; `@spec` / `@verifies` posés.

- **Clos le 2026-09-23.** Spécification committée avant le code (`4ddfbe5`).
  `suggestions.a_conserver` valide les numéros **avant** toute application et
  refuse en `422` (`invalid_keep`) ce qui n'est pas une liste d'entiers de la
  proposition relue ; `reecrire` repose l'en-tête et ces lignes, ou vide quand
  il ne reste que des commentaires ; le journal porte `pending`. Console :
  `lignesAConserver` — entrée non retenue avec son étiquette, ligne illisible,
  supplantée qui suit sa gagnante —, le texte sous les boutons, le compte rendu
  « appliquée en partie ». Preuves : onze sparkd et cinq de composant, rouges
  avant, vertes après ; 42 preuves de propositions et la campagne de
  composants au vert, hors des quatre classes CSS déjà consignées. Seed : une
  demande `MAPS_TOKEN=` étiquetée sur `ubuntu-24`. Parcours : celui de
  l'acceptation partielle constate que la ligne écartée reste dans le `.?`, et
  un nouveau écarte la demande sans valeur, accepte le reste, retrouve la
  demande seule et la refuse ; captures `spk114-*` et
  `spk105-proposition-appliquee` observées ; manuel M8.
- Campagne entière : 138 verts sur 141, les trois rouges du 2026-09-18. Elle a
  révélé une course du **doublon** Incus — deux requêtes simultanées se volent
  son fichier provisoire —, consignée au rapport d'incohérences et non corrigée
  ici ; le parcours attend l'écran relu avant de lire `sparkd`.
- **Déployé le 2026-09-23** (OP-25) : la Forge lit `conserver`.

### [x] SPK-115 · Les propositions en attente de toute la Forge, dans un onglet

**Demandé par le responsable le 2026-09-23** : « un onglet dans la Forge qui
reprend tous les Sparks avec toutes les suggestions en suspens, et aller au
Spark concerné, onglet concerné, avec un clic ».

- Spécification : `docs/DAT.md` **§60** · §55.9 (le geste se conclut là où vit
  l'objet) · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-32 · manuel M8. **Écrite et
  committée avant le code.**
- Dépend de : SPK-105, SPK-114.

**Ce qui décide de l'unité :**

1. **l'onglet ne tranche rien** : chaque ligne est un lien vers la facette du
   Spark où la proposition se décide ;
2. **aucune valeur ne transite** : le serveur rend la nature et un nombre de
   lignes, jamais le corps ;
3. **lecture seule** : `GET /v1/suggestions` ne pose aucun `.?` ;
4. **quatre états** : aucune proposition, des propositions, une cellule non
   consultée — nommée —, une erreur ; lecture à l'ouverture et au bouton,
   jamais en tâche de fond.

- Aucune migration, aucune variable d'environnement.
- DoD : preuves sparkd (agrégat, aucun corps rendu, aucun `.?` posé, Spark
  sans cellule absent, cellule illisible nommée) ; preuves de composant (lien
  par nature, états) ; parcours E2E qui part de la Forge, suit le lien et arrive
  sur la facette où la proposition est dépliable ; captures ; manuel ;
  `@spec` / `@verifies`.
- **Vérifié le 2026-09-23** : cinq preuves sparkd (`test_suggestions_forge.py`),
  sept preuves de composant, le parcours E2E « la Forge liste les propositions
  en attente… » ; captures `spk115-propositions-forge` et `-mobile` observées —
  la première version peignait ses liens au bleu du navigateur et décalait
  l'heure de lecture, corrigés (`.lien-spark`, `.relecture`) ; illustration
  `m8-propositions-forge`. Déployé le 2026-09-23 (OP-25), et l'onglet relu
  sur la Forge : trois cellules lues, aucune proposition.

### [x] SPK-116 · Des projets pour ranger les Sparks

**Demandé par le responsable le 2026-09-23** : « même si ce n'est que du
visuel, on devrait pouvoir rattacher des Sparks à des projets (un Spark,
plusieurs projets) ; le premier onglet des Sparks les liste tous, puis un onglet
par projet. Il doit exister un menu pour gérer les projets. Supprimer un projet
désaffecte simplement les Sparks du projet supprimé. »

- Spécification : `docs/DAT.md` **§61** · `docs/SCHEMA.md` **§10 octies**
  (migration `020_projets`) · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-33 · manuel M3
  et M8 · `docs/PROD_MIGRATIONS.md` (OP-26). **Écrite et committée avant le
  code.**
- Dépend de : SPK-33 (les onglets du second degré).

**Ce qui décide de l'unité — et les choix pris par défaut, à corriger si le
responsable le veut :**

1. **un projet range et ne fait rien d'autre** ; supprimer un projet ne touche
   aucun Spark ; la protection ne s'y applique pas (§61.1) ;
2. **au registre de la Forge**, pas dans l'inventaire du poste : deux consoles
   voient le même rangement, la sauvegarde l'emporte (§61.2) — *choix par
   défaut* ;
3. **onglets *Tous*, un par projet, puis *Projets*** pour la gestion — *le
   « menu » demandé est cet onglet, choix par défaut* ;
4. **on range un Spark depuis sa fenêtre**, onglet *Infos*, section *Projets*
   — *choix par défaut* ;
5. nom libre de 1 à 40 caractères, unique sans égard à la casse.

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. registre et API — migration `020`, `/v1/projects`, adhésions, journal ;
   preuves sparkd ; contrat — *fait le 2026-09-23* ;
3. console — onglets, gestion, section *Projets* ; preuves de composant —
   *fait le 2026-09-23* ;
4. seed, E2E, captures, manuel — *fait le 2026-09-23* ;
5. déploiement — OP-26 (migration) — *appliqué le 2026-09-23*.

- Aucune variable d'environnement.
- DoD : preuves sparkd (création, unicité insensible à la casse, renommage,
  suppression qui désaffecte sans toucher aux Sparks, adhésions multiples, Spark
  protégé rangé, journal) ; preuves de composant ; parcours E2E qui crée un
  projet, y range deux Sparks depuis leur fenêtre, ouvre l'onglet du projet, le
  supprime et constate les Sparks intacts ; migration avec `down` ; seed ;
  captures ; manuel ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-23** : seize preuves sparkd (`test_projets.py`), treize
  preuves de composant (`sparks-projets.test.js`), le parcours E2E « un projet
  se crée, range deux Sparks… », qui passe aussi par le refus d'un nom pris, le
  renommage et un rechargement à 390 px ; neuf captures `spk116-*` observées ;
  illustrations `m3-projets-*`. Deux écarts pris à l'implémentation et portés
  au DAT §61.4 : les adresses en `~`, l'onglet courant amené dans la rangée
  visible (journal du 2026-09-23). Déployé le 2026-09-23 (OP-26), après
  sauvegarde du registre, et relu sur la Forge en lecture seule.

### [x] SPK-117 · La console se redémarre depuis son propre avertissement

**Demandé par le responsable le 2026-09-24** : « je dois arrêter la console et
la relancer chaque fois que le code local de l'interface reçoit un commit. C'est
pénible. Ajouter un bouton qui la relance, depuis l'interface, avec le dernier
code. »

- Spécification : `docs/DAT.md` **§62** (et §40.5 révisé) ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-11 (révisé) · manuel M3. **Écrite et
  committée avant le code.**
- Dépend de : SPK-65 (la console sait qu'elle est périmée).

**Ce qui décide de l'unité — et les choix pris par défaut, à corriger si le
responsable le veut :**

1. **un lanceur** (`host/lanceur.js`) démarre `main.js` et le redémarre quand il
   l'annonce ; `runProd`, `runDev` et `pnpm dev` passent par lui. Pid et groupe
   inchangés : `sparkui` continue de fonctionner (§62.1) ;
2. **le bouton vit dans l'avertissement « Console à redémarrer »**, et nulle part
   ailleurs — *choix par défaut* ;
3. **refusé** pendant une mise à jour ou une installation de Forge, et quand le
   nouveau code ne se charge pas ; **les sessions de terminal ne sont pas un
   refus**, elles sont nommées dans la confirmation et fermées — *choix par
   défaut* (§62.2) ;
4. **l'avertissement est relu quand l'onglet redevient visible** : il apparaît
   sans recharger après un commit fait depuis l'éditeur (§62.4) ;
5. la route exige un corps JSON, pour qu'aucune page tierce ne puisse arrêter la
   console (§62.2).

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. hôte — lanceur, route, préflight de chargement, cibles de lancement ; preuves
   unitaires et de route — *fait le 2026-09-24* ;
3. écran — bouton, confirmation, attente de la nouvelle instance, relecture à la
   visibilité ; preuves de composant — *fait le 2026-09-24* ;
4. E2E, captures, manuel M3 — *fait le 2026-09-24*.

- Aucune variable d'environnement, aucun argument. Aucune migration, aucune
  opération de déploiement : la console vit sur le poste.
- DoD : preuves du lanceur (relance annoncée, panne non relancée, signal
  transmis, canal fermé) ; preuves de route (chacun des cinq refus, `415`, `202`
  puis arrêt) ; preuves de composant (bouton, absence de bouton hors lanceur,
  confirmation qui nomme les sessions, refus, attente) ; parcours E2E qui rend la
  console périmée, redémarre depuis l'avertissement et constate une nouvelle
  instance ; captures observées ; manuel ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-24** : sept preuves du lanceur, douze du refus et du
  préflight, onze de route, douze de composant ; le parcours E2E « une console
  périmée se redémarre… » — refus d'un code cassé, correctif, redémarrage au
  clavier, autre instance sous le même lanceur, session fermée — et quatre
  parcours voisins rejoués après la retouche de la pile ; captures `spk117-*`
  et illustrations `m3-console-*` observées ; lanceur réel éprouvé à la main
  (pid et groupe conservés, `SIGTERM` et `SIGKILL` du lanceur sans orphelin),
  et le chemin Git rejoué sur une console démarrée avant le commit de l'unité.
  Deux défauts trouvés en chemin et corrigés : le flux du terminal coupé à
  l'arrêt, et « avant 0 commit » hors dépôt (SPK-65). Limite : Chromium sans
  tête n'émet jamais `visibilitychange` ; le parcours l'émet (journal du
  2026-09-24).

### [x] SPK-118 · La console n'obéit qu'à sa propre page

**Demandé par le responsable le 2026-09-24**, sur le constat fait en livrant
SPK-117 : n'importe quelle page ouverte dans le navigateur pouvait faire agir la
console — ajouter un serveur, faire relayer (et signer) la suppression d'un
Spark —, et une page en *DNS rebinding* pouvait en lire tout le contenu.

- Spécification : `docs/DAT.md` **§63** (et §62.2 révisé) · manuel M11.
  **Écrite et committée avant le code.**
- Dépend de : SPK-16 (l'hôte console), SPK-40 (le relais signe).

**Ce qui décide de l'unité** : trois gardes — hôte, origine, corps JSON —
posées **une fois**, avant toute route, et non route par route ; la page ne
change que par les appels sans corps — huit directs et l'utilitaire `appel()` —,
qui déclarent désormais leur type.

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. hôte — la garde, ses preuves unitaires et de route ; retrait de la garde
   propre à `POST /api/console/relance`, devenue commune ;
3. page — les appels sans corps ; preuves ;
4. E2E : l'attaque rejouée par un vrai navigateur — une page d'une autre origine
   tente de supprimer un Spark, un nom piégé résolu en `127.0.0.1` tente de lire
   l'inventaire — et la campagne complète, qui prouve qu'aucun geste légitime
   n'est refusé ; manuel M11.

- Aucune variable d'environnement, aucune migration, aucune opération de
  déploiement.
- DoD : preuves de la garde (chaque refus, chaque passage légitime,
  `localhost`, `Origin: null`, absence d'`Origin`) ; preuves de route (les refus
  atteignent aussi le relais, le flux et les fichiers) ; parcours E2E de
  l'attaque ; campagne complète verte ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-24** : huit preuves de la garde, quatre de route contre un
  vrai hôte relié à un faux `sparkd` (rien ne l'atteint) ; le parcours E2E de
  l'attaque, par un vrai navigateur — une page d'une autre origine, un nom piégé
  résolu en `127.0.0.1` — **rouge sans la garde** (le formulaire caché ajoutait
  `intrus` à l'inventaire), vert avec ; la campagne complète, **145 sur 145**, et
  `make gestes`, 13 sur 13 : aucun geste légitime n'est refusé. Cent appels de
  test qui jouaient la page déclarent désormais leur type, comme elle. En
  chemin, une course latente du parcours *Alertes* corrigée (journal du
  2026-09-24). Non rejoué : `make captures`, dont un seul appel a changé de la
  même façon.

### [x] SPK-128 · L'ingress ne sert pas HTTP/3, et cesse de l'annoncer

**Signalé le 2026-09-30** par l'exploitant du SSO du domaine, transmis par le
responsable : `oauth.lelabs.tech` répond `alt-svc: h3=":443"; ma=2592000`, alors
qu'une connexion HTTP/3 forcée reste sans réponse ; les navigateurs mémorisent
l'annonce trente jours et tentent QUIC d'abord. Deux remèdes proposés : ouvrir
UDP/443 jusqu'aux cellules, ou cesser l'annonce et émettre `Alt-Svc: clear` le
temps que les mémoires expirent. **Le second est retenu** — mesures et motifs au
§18.6 du DAT et au journal du 2026-09-30.

- Spécification : `docs/DAT.md` §18.2, **§18.6**, §44.2 quater · manuel M8
  (« Ce que l'ingress fait, et ce qu'il ne fait pas »). **Écrite et committée
  avant le code.**
- Dépend de : SPK-12 (la réconciliation), SPK-102 (le comportement de l'ingress
  calculé depuis sa configuration).

**Ce qui décide de l'unité** : l'ingress **déclare** ses protocoles au lieu de
recevoir ceux de Caddy par défaut, et le `clear` **suit les protocoles**, pas une
date — une seule constante porte les deux.

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. `build_config` : `protocols` à `h1`, `h2`, et la route commune qui pose
   `Alt-Svc: clear` ; `comportement()` lit dans la configuration les en-têtes
   posés, HTTP/3, et ce que le proxy retire ; briefing et dossier le disent ;
   preuves unitaires — *fait* ;
3. banc rejouable sur Caddy 2.6.2 — la version de la Forge —, qui pose la
   configuration **produite par `build_config`** et non une copie à la main
   (`scripts/mesures-spk128.sh`) — *fait* ;
4. E2E local : le parcours qui copie le dossier ; captures du dossier ; manuel
   M8 — *fait* ;
5. OP-27 : mise à jour de `sparkd` sur la Forge, **sur instruction du
   responsable** ; preuve sur Forge réelle, par le navigateur et par la console
   (`e2e/forge-reelle/spk128-alt-svc.mjs`) — *fait*.

- Aucune variable d'environnement, aucune migration. Une opération de
  déploiement : OP-27.
- DoD : preuves unitaires de la configuration et du comportement calculé ; banc
  Caddy 2.6.2 vert (plus d'écoute UDP/443, `alt-svc: clear` seul sur une route
  servie en HTTP/2 et HTTP/1.1 et sur le refus `404`, passage à chaud par
  `POST /load`) ; parcours E2E du dossier ; OP-27 joué ; preuve sur la Forge :
  `alt-svc: clear` sur `oauth.lelabs.tech`, aucune écoute UDP/443, dossier relu
  dans la console ; manuel M8 ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-30, hors Forge** : neuf preuves unitaires (protocoles
  déclarés, route commune en tête et unique, `clear` lié à HTTP/3, en-tête de
  sécurité reconnu, compte de réconciliation, briefing et dossier), dont huit
  **rouges sur l'ancien code** ; suite de `sparkd` complète, 1 502 sur 1 502 ;
  banc Caddy 2.6.2 vert, et **rouge sur l'ancien code** avec ses quatre écarts
  nommés ; parcours E2E « copier le dossier » vert ; captures
  `spk128-01-ingress-http3` et `spk128-02-ingress-http3-mobile` observées —
  les quatre lignes lisibles, aucun débordement, console vierge ; contrat
  inchangé. Le banc prouve aussi, depuis, qu'un WebSocket traverse la forme
  produite (`101`, écho reçu).
- **Vérifié sur la Forge le 2026-09-30**, après la mise à jour constatée à 09:14Z (build `0.post1.dev880+gcc7d119fe`, OP-27 à OP-29) : aucune écoute UDP/443 ; `oauth.lelabs.tech` et
  `crm.lelabs.tech` rendent `alt-svc: clear` à un Chromium neuf, en HTTP/2, à
  chaque réponse de la chaîne ; le dossier de `sso-p2enjoy`, ouvert depuis
  l'accueil de la console, porte les quatre lignes (preuve
  `spk128-alt-svc.mjs`, captures `spk128-forge-dossier-ingress`, `-mobile`).

### [x] SPK-129 · Une Forge reprend seule après un redémarrage total

**Demandé par le responsable le 2026-09-30** : « la Forge doit pouvoir faire un
redémarrage total et reprendre à fonctionner comme attendu ; assure-toi que le
cloud-init d'une nouvelle Forge configure tout comme il le faut ». **Constaté le
même jour** dans les journaux de la Forge : au redémarrage du 2026-09-14, Caddy
est reparti sur `/etc/caddy/Caddyfile` — un serveur de fichiers par défaut — et a
écrasé sa sauvegarde automatique ; aucune route n'a été servie pendant deux
heures, jusqu'à ce qu'une modification de port déclenche une réconciliation. La
console, elle, affichait les routes « appliquées ».

- Spécification : `docs/DAT.md` **§51.5**, §18.1, §18.5 · runbook §A ·
  `docs/PROD_MIGRATIONS.md` OP-28. **Écrite et committée avant le code.**
- Dépend de : SPK-12 (la réconciliation), SPK-68 et SPK-73 (l'exécuteur et
  l'amorce), SPK-128 (une build en attente de déploiement : même mise à jour).

**Ce qui décide de l'unité** : chaque maillon d'une reprise est **nommé et
éprouvé**, et un seul redémarrage réel, sur une Forge **montée par le cloud-init
du dépôt**, en fait la preuve — pas une lecture de configuration.

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. exécuteur (`forge_install`) : Caddy porté par `caddy-api.service`
   (`--resume`), `caddy.service` désactivé et **masqué**, reprise sur panne ;
   `sparkd.service` ordonné après Caddy ; preuves unitaires — *fait* ;
3. `sparkd` réconcilie l'ingress **à son démarrage**, et démarre même si Caddy
   ne répond pas — l'échec au journal, le relevé de SPK-130 à l'écran ;
   preuves — *fait* ;
4. préflight : un contrôle de l'unité qui porte Caddy, et un contrôle de
   concordance entre la configuration vivante de Caddy et le registre —
   *fait* (`ING-UNITE`, `ING-CONCORDE`) ;
5. banc de redémarrage : une VM Ubuntu 26.04 montée par
   `deploy/cloud-init/`, deux disques pour le miroir, un Spark et une route
   créés par l'API, **redémarrage**, puis tout revérifié sans aucun geste ;
   rouge sur le code d'avant, vert sur le nouveau — *fait* (`make forge-vm`) ;
6. OP-28 sur la Forge — *fait*, par la mise à jour ordinaire, comme prévu.

- Aucune variable d'environnement, aucune migration.
- DoD : preuves unitaires ; banc de redémarrage vert (route servie, `sparkd`
  prêt, pare-feu posé, Spark en marche, préflight vert, **aucun geste**), et
  rouge sur le code d'avant ; OP-28 joué ; préflight vert sur la Forge ; runbook,
  DAT, manuel et contrat de déploiement à jour ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-30, hors Forge** : banc de redémarrage **rouge** sur la
  roue d'avant (`…+gf6d06e497`) — la route rend la page du `Caddyfile` après le
  redémarrage, et l'ancien préflight se dit vert, 15 sur 15 — puis **vert** sur
  la nouvelle : route servie dès que `sparkd` est prêt, sans geste, préflight
  17 sur 17 ; suite de `sparkd` complète verte ; preuves unitaires de
  l'alignement (ordre, idempotence, absence de `caddy.service`, lecture par
  `systemctl show`), de l'exécuteur d'une Forge neuve, de la réconciliation au
  démarrage et de son échec, de `ING-UNITE` et `ING-CONCORDE`.
- **Vérifié sur la Forge le 2026-09-30**, après la mise à jour constatée à 09:14Z (build `0.post1.dev880+gcc7d119fe`, OP-27 à OP-29) : la mise à jour a aligné Caddy d'elle-même —
  `caddy.service` masqué, `caddy-api.service` actif avec `Restart=on-failure` —,
  `sparkd` a réconcilié à son démarrage (`ingress.reconcile`, runtime, 5 routes,
  09:14:55Z), préflight **17 sur 17** verts, `ING-UNITE` et `ING-CONCORDE`
  compris ; les quatre domaines répondent. Le redémarrage de contrôle de la
  Forge elle-même reste une décision à part : il arrête les Sparks des
  locataires.

### [x] SPK-130 · La page des routes diagnostique en direct : DNS, Caddy, certificat

**Demandé par le responsable le 2026-09-30** : « sur la page des routes il
faudra aussi ajouter, autre que DNS ici, aussi Caddy ici et SSL ici, qui sont
donc vérifiés en live lors de la visite de la page. Si la console ne fait pas du
vrai diagnostic, on est mal. » Le défaut de SPK-129 en est la démonstration :
pendant deux heures, l'écran disait « appliquée » d'une route que Caddy ne
portait plus.

- Spécification : `docs/DAT.md` **§18.7**, §18.5, §38.9.1 ·
  `docs/DESIGN_SYSTEM.md` (à lire en entier avant l'écran) · manuel M7.
  **Écrite et committée avant le code.**
- Dépend de : SPK-78 (l'état DNS relevé à chaque visite), SPK-129 (la
  concordance registre ↔ Caddy).

**Ce qui décide de l'unité** : chaque badge dit ce qui a été **relevé à
l'instant**, par le composant qui peut le savoir — la zone chez le fournisseur
pour le DNS, la configuration vivante de Caddy et une requête réelle pour Caddy,
une poignée de main TLS réelle pour le certificat. Aucun souvenir d'écriture ne
tient lieu de preuve.

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. `sparkd` : `GET /v1/ingress/diagnostic`, lecture seule ; les sondes réelles
   (configuration vivante, requête sur la boucle locale, poignée de main TLS
   vérifiée) et leurs doubles déterministes pour le pilote factice ; contrat
   d'API ; preuves unitaires, dont des sondes contre de vrais serveurs locaux —
   *fait* ;
3. console : les badges Caddy et certificat à côté du badge DNS, relevés à
   chaque visite, leurs états de chargement et d'erreur ; « Réappliquer »
   offert dès que Caddy ne porte pas la route ; seed ; preuves — *fait* ;
4. E2E : le parcours de la page des routes, captures observées ; manuel M7 —
   *fait* ;
5. preuve sur la Forge réelle, après déploiement — *fait* (OP-29).

- Aucune variable d'environnement, aucune migration, aucune écriture : le
  diagnostic lit.
- DoD : preuves unitaires et de route ; parcours E2E ; captures observées
  (bureau, mobile, chaque état) ; relu sur la Forge réelle ; manuel M7, design
  system, DAT à jour ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-30, hors Forge** : 22 preuves du diagnostic, dont 11
  contre de **vrais serveurs TLS locaux** signés par une autorité de test
  (valide, échéance proche, auto-signé, autre nom, absent par alerte, port
  fermé, statut lu derrière un certificat invalide, `User-Agent` envoyé) ;
  preuves de route (404, rien au journal) et du seed ; 11 preuves de composant ;
  deux parcours E2E par le chemin canonique (badges relevés, sondes factices
  dites, « Revérifier » qui relance la requête, pile muette, joker) ; captures
  `spk130-routes-diagnostic`, `-mobile`, `spk130-pile-muette` observées, et
  `spk130-etats-degrades` (route absente avec Réappliquer, autre cible, échéance
  proche, certificat absent) produite par `make captures`.
- **Vérifié sur la Forge le 2026-09-30**, après la mise à jour constatée à 09:14Z (build `0.post1.dev880+gcc7d119fe`, OP-27 à OP-29) : l'onglet Routes de `sso-p2enjoy`, ouvert depuis l'accueil,
  relève « DNS ici · Caddy ici · 302 · TLS valide · 66 j » pour
  `oauth.lelabs.tech` et `www.oauth.lelabs.tech`, sans mention de sondes
  factices (captures `spk130-forge-routes`, `-mobile`).

### [x] SPK-131 · Une note proposée se relit en deux colonnes, comme une revue de code

**Demandé par le responsable le 2026-09-30** : « lors des propositions de
changement des fichiers INSTALL, CONTRIB, README, on devrait afficher un côte à
côte comme GitHub, avec les différences, avant d'accepter ». Le §55.9 posait déjà
que la relecture d'une note est « la comparaison des deux textes » ; l'écran ne
montrait que la version proposée, et telle que le `.?` la porte — en-tête
recopié compris, que l'acceptation retire.

- Spécification : `docs/DAT.md` **§55.9.3**, §55.8 (le champ `replacement`),
  §55.9 · `docs/DESIGN_SYSTEM.md` **§6.29** (règle générique : comparer deux
  versions d'un texte avant d'accepter un remplacement) ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-27 révisé · manuel M8 ·
  `docs/PROD_MIGRATIONS.md` OP-30. **Écrite et committée avant le code.**
- Dépend de : SPK-104 (les notes), SPK-105 (le canal `.?`).

**Ce qui décide de l'unité** : l'écran montre ce que l'acceptation fera, ligne
par ligne, avant qu'on la décide. La colonne de droite est le texte que
l'acceptation écrirait, rendu par `sparkd` — jamais le fichier brut ;
l'alignement est calculé par la console ; la couleur n'est jamais seule à dire
ce qui change.

**Portée, et découpage :**

1. Documentation — DAT, design system, backlog, journal, OP-30 — *fait,
   committée avant le code* (`c92c014`) ;
2. `sparkd` : `replacement` dans la lecture des propositions de note ; preuves —
   un texte recopié avec l'en-tête du produit, un texte écrit sans — *fait* ;
3. console : la comparaison (alignement de Myers borné, appariement des lignes
   d'un même bloc, mots changés, replis des lignes identiques), rendue en deux
   colonnes et en une ; replis dépliés sans repeinture, et qui survivent à
   elle ; les quatre états nommés ; repli sur le `.?` brut, dit, quand `sparkd`
   ne rend pas `replacement` ; preuves d'unité et de composant — *fait* ;
4. seed : une proposition de README qui **modifie** une note écrite, recopiée
   avec l'en-tête du produit comme le fait un agent — sans elle, l'écran ne
   montre que des ajouts, et ni les lignes retirées, ni les mots changés, ni un
   repli, ni le retrait de l'en-tête ne se voient — *fait* ;
5. E2E, captures, manuel : un parcours depuis l'accueil relit la comparaison,
   déplie un repli, accepte, puis constate le registre et la cellule ; captures
   à 1440 et 390 px observées ; manuel M8 et ses illustrations — *fait*.

- Aucune variable d'environnement, aucune migration, aucune route nouvelle.
- Hors de la demande, consigné au §55.9.3 et non corrigé : l'acceptation ne porte
  pas la révision comparée à gauche.
- DoD : preuves d'unité de l'alignement (identiques, ajout, retrait,
  remplacement, lignes vides, borne atteinte, mots changés) ; preuves de
  composant (deux colonnes et une, signes et texte pour la synthèse vocale,
  replis et leurs libellés, quatre états, échappement du HTML, repli dit sans
  `replacement`) ; preuve `sparkd` du `replacement` ; parcours E2E ; captures
  observées ; manuel M8, design system, DAT à jour ; `@spec` / `@verifies`.
- **Clos le 2026-09-30.** 4 preuves `sparkd` du `replacement` et 1 du seed
  (`sparkd` 1549/1549) ; 26 preuves du module de comparaison, dont une propriété
  sur 400 couples tirés au hasard contre une plus longue sous-suite commune
  calculée à part, et 5 de la facette (console 1539/1540, l'échec restant étant
  celui, antérieur, des classes de SPK-104) ; le parcours
  `spk131-note-comparee` — compte, colonnes, mots marqués, repli déplié à la
  souris puis replié et redéplié au clavier sans perdre le focus, repli qui
  survit au refus de la note voisine, une colonne à 390 px sans défilement,
  acceptation, registre et cellule relus ; campagne E2E complète 148/148 ;
  gestes 13/13. Captures `spk131-note-comparee`, `-depliee`, `-mobile` et
  `spk104-notes-*` observées ; deux défauts vus à l'écran et corrigés avant le
  commit (en-têtes en chasse fixe, ligne repliée repartant sous le signe).
  **Déploiement** : OP-30, en attente d'instruction.

### [x] SPK-132 · Recréer un conteneur de pile Compose, pour qu'il relise son environnement

**Demandé par le responsable le 2026-09-30**, après une panne réelle : une
application disait son envoi de courriel « non configuré » alors que ses
variables SMTP venaient d'être posées. Il demandait un bouton « rebuild » dans
l'onglet Docker. La mesure (`docs/DAT.md` §37.7.5) a montré que le geste utile
est de **recréer** le conteneur — une variable d'`env_file:` est figée à sa
création, et aucun redémarrage ne la relit —, et le responsable a retenu
« Recréer » parmi « Recréer », « Reconstruire », les deux, ou un texte seul.

- Spécification : `docs/DAT.md` **§37.7.5** (la mesure, la commande, ce qui est
  offert, les états), §37.7 et §37.7.4 révisés (la décision « pas Compose »
  révisée sur ce seul point ; une cinquième action), §37.8, **§43.7 corrigé**
  (« prochain démarrage » était faux), §44.9.7 ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-35 · manuel M8 et M6 ·
  `docs/PROD_MIGRATIONS.md` OP-31. **Écrite et committée avant le code.**
- Dépend de : SPK-45 (les gestes sur un conteneur, leur route, leur journal),
  SPK-44 (l'inspection), SPK-58 (les deux fichiers d'environnement).

**Ce qui décide de l'unité** : le geste fait relire à un conteneur son
environnement, et rien d'autre de Compose n'entre — ni construction, ni
téléchargement, ni `down`, ni un second service. La commande se compose à partir
des étiquettes que Compose a posées, relues au moment du geste.

**Portée, et découpage :**

1. Documentation — DAT, design system, backlog, journal, OP-31 — *fait,
   committée avant le code* (`a86bb81`) ;
2. hôte console : l'inspection lit les étiquettes Compose ; le geste `recreate`
   (étiquettes relues, commande composée et citée, délai de 60 s, états
   distincts) ; la route l'admet ; le doublon d'épreuve le reconnaît. Preuves
   d'unité ; **un banc contre un vrai Docker** qui exécute la commande que le
   code compose et constate la valeur relue — *fait* ;
3. `sparkd` : l'action `spark.container_recreate` admise au journal ; la phrase
   du dossier pour un agent corrigée ; preuves — *fait* ;
4. console : le bouton *Recréer* sur un conteneur de pile Compose, sa
   confirmation destructive qui nomme le fichier, la ligne qui explique son
   absence ; la phrase de l'onglet *Environnement* corrigée ; preuves de
   composant — *fait* ;
5. E2E, captures, manuel : un parcours depuis l'accueil ouvre un conteneur,
   recrée, constate le journal ; un conteneur hors Compose n'offre pas le
   geste ; un Spark protégé le refuse ; captures observées ; manuels M8 et M6
   — *fait*.

- Aucune variable d'environnement, aucune migration.
- DoD : preuves d'unité de la commande (citations, fichiers multiples, fichier
  d'environnement, conteneur ponctuel, étiquettes absentes) et du classement ;
  banc réel vert ; preuve `sparkd` de l'action et de la phrase ; preuves de
  composant ; parcours E2E ; captures observées ; DAT, design system, manuels,
  README à jour ; `@spec` / `@verifies`.
- **Clos le 2026-09-30.** Banc `node scripts/mesures-spk132.mjs` vert contre un
  vrai Docker (9 constats) ; hôte console : 10 preuves de la recréation et 5 des
  étiquettes ; `sparkd` : l'action au journal et la phrase du dossier ; console :
  5 preuves de composant et celle de l'onglet Environnement, réécrite ; parcours
  `spk132-recreer` — inspection qui nomme la pile, confirmation destructive qui
  nomme le fichier, engagement au clavier, journal `ok`, conteneur hors Compose
  sans le geste, refus de Compose rendu tel quel et journalisé `denied`, 390 px
  sans débordement — et les parcours voisins (arrêter, gel, variable au
  clavier). Campagne E2E complète 149/149 à la seconde passe — la première
  avait un rouge intermittent, antérieur et étranger à l'unité, consigné au
  rapport d'incohérences ; gestes 13/13 ; `sparkd` 1551/1551 ; console
  1559/1560 (l'échec antérieur des classes de SPK-104). Captures
  `spk132-recreer-*` et illustration `m8-docker-recreer` observées.
  **Déploiement** : OP-31, en attente d'instruction.

### [~] SPK-133 · Le fichier des secrets est reposé à chaque démarrage de la cellule, quelle qu'en soit la cause

**Signalé par le responsable le 2026-09-30** : « le fichier de secrets ne se
recrée pas si on redémarre le Spark ». **Confirmé dans le code** :
`/run/spark/secrets` vit dans un tmpfs (§43.5.2) et disparaît à l'arrêt ; le
geste *Démarrer* le repose, mais le geste *Redémarrer* relance la cellule sans
rien reposer, et aucun démarrage que `sparkd` n'a pas commandé — redémarrage de
la Forge, `reboot` tapé dans la cellule, `incus restart` à la main — ne le
repose jamais. La réconciliation du §14.3 que le §43.5.2 invoquait ne le fait
pas.

- Spécification : `docs/DAT.md` **§43.5.3**, §43.5.2 révisé · manuel M8.
  **Écrite et committée avant le code.**
- Dépend de : SPK-58 (l'environnement), SPK-129 (la Forge qui reprend seule).

**Ce qui décide de l'unité** : la cellule dit elle-même qu'elle a démarré — son
processus d'init change de PID à chaque démarrage. `sparkd` le relève, et repose
ce que le tmpfs a perdu, **quelle que soit la cause** du démarrage.

**Portée, et découpage :**

1. Documentation — *fait, committé avant le code* ;
2. un seul chemin « après démarrage » pour *Démarrer* et *Redémarrer* ; un
   veilleur des démarrages dans `sparkd`, qui compare le PID d'init de chaque
   cellule à celui du dernier dépôt et repose l'environnement quand il change ;
   le doublon Incus rend un PID qui change à chaque démarrage ; preuves ;
3. banc de redémarrage étendu : un secret posé par l'API, puis le fichier relu
   après *Redémarrer*, après un `reboot` dans la cellule, après le redémarrage
   de la Forge — rouge sur le code d'avant, vert sur le nouveau ;
4. OP-32 sur la Forge, **sur instruction du responsable**.

- Aucune variable d'environnement, aucune migration.
- DoD : preuves unitaires et de route ; banc de redémarrage vert sur les trois
  causes, rouge sur le code d'avant ; DAT, manuel, contrat de déploiement à
  jour ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-30 sur machine virtuelle à installation fraîche** (banc
  `make forge-vm`, la seule validation locale admise — DAT §28.7) : avec la
  roue d'avant (`0.post1.dev886+g611a460e2`), **rouge, trois écarts, les
  seuls** — fichier des secrets absent après *Redémarrer*, après un `reboot`
  dans la cellule, après le redémarrage de la Forge ; avec la roue de l'arbre
  de travail, **vert** sur les trois, fichier présent dès le retour de
  *Redémarrer*, revenu seul après le `reboot` et après le redémarrage de la
  Forge ; une ligne automatique `spark.cell_started` après le `reboot`, aucune
  inventée après le redémarrage de la Forge. Les preuves `pytest` sur le
  doublon (20, rouges sur l'ancien code pour *Redémarrer* et pour les écritures
  simultanées) sont des diagnostics. **Reste `[~]`** : OP-32 sur la Forge (point
  4), sur instruction du responsable.

### [~] SPK-134 · Le préflight relève aussi les écoutes UDP

**Constaté le 2026-09-30** (SPK-128) : `SEC-PORTS` ne lit que `ss -lnt`, et
l'écoute UDP/443 de Caddy, exposée, n'a jamais paru au préflight. Demandé par
le responsable le même jour : « corrige ».

- Spécification : `docs/DAT.md` **§31.6** · manuel M2. **Écrite et committée
  avant le code.**
- Dépend de : SPK-26 (le préflight).

**Portée** : `SEC-PORTS` relève TCP **et** UDP ; en UDP, n'est admis exposé que
le client DHCP (`:68`), relevé sur la Forge ; une écoute liée au bridge privé ou
à un réseau privé (`%sparkbr0`, `%spn*`) n'est pas exposée ; preuves sur le
relevé réel du 2026-09-30, et sur celui d'avant OP-27 (UDP/443 dénoncé).

- Aucune variable, aucune migration, aucune opération : le préflight lit.
- DoD : preuves unitaires ; préflight rejoué sur la Forge ; manuel M2, DAT à
  jour ; `@spec` / `@verifies`.
- **Vérifié le 2026-09-30, hors Forge** : `SEC-PORTS` lit TCP et UDP ; preuves
  sur le relevé UDP **réel** de la Forge (vert, « TCP : 22, 80, 443 · UDP :
  68 ») et sur celui d'avant OP-27 (rouge, « 443/udp ») ; écoutes liées à
  `sparkbr0` et `spn*` privées ; UDP non mesuré → inconnu ; cinq preuves rouges
  sur l'ancien code.
- **Joué sur la VM le 2026-11-29 avec de VRAIS sockets** (épreuve `spk134-udp`, Forge d'installation fraîche) : sans écoute de plus,
  `SEC-PORTS` est vert ; **une écoute UDP sur `0.0.0.0:5555`** le rougit et nomme `5555/udp` (code de sortie non nul) ; la même
  écoute liée au bridge privé (`10.77.0.1`) ou à la boucle locale n'est **pas** dénoncée ; les écoutes retirées, la Forge redevient verte.
  **Reste `[~]`** : rejoué sur la Forge avec OP-32.

### [~] SPK-135 · Une Forge dont la carte n'annonce pas son débit s'installe, avec un débit déclaré

**Constaté le 2026-09-30** (banc de SPK-129) : une carte `virtio` n'annonce
aucun débit, le relevé de topologie refuse une capacité réseau nulle, et
l'amorce d'une Forge sur machine virtuelle échoue à sa recette finale. Demandé
par le responsable le même jour : « corrige ».

- Spécification : `docs/DAT.md` **§5.3 bis** · `docs/SCHEMA.md` (`forge`,
  migration 021) · README (variables) · manuel M2 et M4. **Écrite et committée
  avant le code.**
- Dépend de : SPK-07 (le relevé), SPK-68 et SPK-73 (l'exécuteur et l'amorce).

**Ce qui décide de l'unité** : un débit **déclaré** ne remplace jamais un débit
mesuré ; il ne sert que lorsque la carte n'en annonce aucun, et il se **dit**
déclaré partout où la capacité s'affiche.

**Portée** : réglage `SPARKD_NETWORK_CAPACITY_MBIT` ; le relevé retient le
mesuré, sinon le déclaré, sinon refuse en nommant le réglage ; la source est
gardée au registre (`forge.network_source`, migration 021) et rendue par l'API ;
l'écran de la Forge dit « déclaré » ; l'exécuteur accepte `networkCapacityMbit`
et l'amorce `NET_MBIT` ; banc de redémarrage joué une fois sur carte `virtio`
avec un débit déclaré ; OP-32.

- Une variable d'environnement, documentée ; une migration, additive.
- DoD : preuves unitaires (relevé, exécuteur, migration, API, écran) ; banc sur
  carte `virtio` vert ; DAT, SCHEMA, README, `.env.example`, manuels à jour ;
  `@spec` / `@verifies`.
- **Vérifié le 2026-09-30 sur machine virtuelle à installation fraîche** (banc
  `make forge-vm ARGS="--carte virtio"`) : l'amorce du cloud-init, `NET_MBIT`
  déclaré, monte la Forge sur une carte qui n'annonce aucun débit — là où elle
  échouait à sa recette finale —, et `/v1/forge` rend `1000000000` bit/s,
  source `declared` ; le reste du banc est vert, redémarrage compris. **Reste
  `[~]`** : la mention « déclarée » de l'onglet Forge n'est vue que par ses
  preuves de composant — la vérification visuelle par la console branchée sur
  la machine virtuelle n'est pas encore outillée (DAT §28.7) — et OP-32.
- **Vue le 2026-10-01 dans la console branchée sur la VM** (épreuve
  `spk135-debit`) : « Capacité déclarée par SPARKD_NETWORK_CAPACITY_MBIT » sous
  le pool Réseau ; capture observée. **Reste `[~]`** : la vérification d'OP-32
  sur la Forge.

### [x] SPK-136 · Toute classe qu'écrit un composant peint quelque chose

**Constaté le 2026-09-18** (rapport d'incohérences) et rouge depuis : quatre
classes écrites sans règle de style — `erreur` (`forge-alertes.js`),
`proposition` et `note-carte` (`spark-notes.js`), `proposition`
(`spark-suggestions.js`). Demandé par le responsable le 2026-09-30 :
« corrige ».

- Spécification : `docs/DESIGN_SYSTEM.md` §12.3 · `docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-26, SPK-DS-27.
- Dépend de : SPK-62, SPK-104, SPK-105.

**Arbitrage** : le message d'échec des alertes prend la forme existante d'un
refus (`.refus`) ; `proposition` et `note-carte` ne peignaient rien — les
conteneurs le sont par `carte bloc` — et ne servaient que de crochets à des
scripts : ils sont retirés, et les scripts visent des attributs `data-*`, qui
existent pour cela.

- DoD : la preuve des classes verte ; les scripts qui les visaient rejoués ;
  capture de l'erreur des alertes observée ; entrée retirée du rapport
  d'incohérences.
- **Vérifié le 2026-09-30** : suite de la console **1 560 sur 1 560** — verte
  pour la première fois depuis SPK-104 ; campagne E2E 149 sur 149, dont le
  parcours des notes qui visait `section.note-carte` ; `e2e/notes.mjs`,
  `e2e/propositions.mjs` et `make manuel` (45 illustrations) rejoués avec les
  attributs `data-*` ; capture `spk136-alertes-refus` observée — le refus du
  gabarit a la forme d'un refus. **Vu en chemin, et non corrigé** : ce refus
  vide le champ du gabarit (rapport d'incohérences, 2026-09-30).
- **Repassé `[~]` le même jour** : tout ce qui précède tourne sur le pilote
  factice ou sur un faux `sparkd` — des diagnostics, qui ne valident pas une
  unité (DAT §28.7, règle du responsable rappelée le 2026-09-30). Reste :
  voir les trois écrans — refus des alertes, notes, propositions — dans la
  console branchée sur une machine virtuelle à installation fraîche.
- **Le refus des alertes vu sur VM le 2026-10-01** (épreuve `spk140-alertes`) :
  il a la forme `.refus`. Restaient les notes et les propositions.
- **Les notes et les propositions vues sur VM le 2026-11-29** (épreuve `spk136-notes-propositions`, console branchée sur
  la machine, depuis l'accueil, avec de VRAIS fichiers `.?` posés dans une VRAIE cellule par `incus exec` — ce que
  l'« agent » fait ; le terminal de la cellule n'est pas nécessaire) : les trois notes, la frappe touche à touche, la
  note enregistrée arrivée dans la cellule sous l'en-tête du produit ; une proposition de note lue **comparée** au texte
  qu'elle remplacerait (deux colonnes, ligne retirée, lignes ajoutées, mot changé souligné), acceptée, puis le fichier `.?`
  vidé ; des variables proposées dont une **demande** vide (geste refusé, l'écran nomme `BILLING_API_KEY`), acceptation
  partielle, valeur saisie touche à touche, ligne retenue et demande au registre, ligne écartée **restée dans le fichier de la
  cellule**, fichier réel `/etc/spark/env` reposé par le produit, valeurs citées ; aucun débordement à 390 px ; console vierge.
  Captures `spk136-vm-*` observées. Les trois écrans de l'unité sont vus sur une machine à installation fraîche : `[x]`.

### [x] SPK-137 · La console se vérifie sur une Forge de machine virtuelle à installation fraîche

**Décidé par le responsable le 2026-09-30.** À la question « le banc démonte sa
machine en sortant, donc la console ne peut pas s'y brancher pour la
vérification visuelle — en faire une unité ? », réponse : « oui ». C'est la
suite directe de la règle du DAT §28.7 : une unité qui touche l'écran ne se
valide que dans la console branchée sur une VM à installation fraîche.

- Spécification : `docs/DAT.md` **§51.6**, §28.7 — **validée le 2026-10-01**
  (« oui »).
- Ce que l'unité doit rendre possible : monter la VM du banc, la garder en
  vie tant qu'on vérifie, et y brancher la console par son chemin ordinaire —
  inventaire, tunnel SSH, connexion depuis l'accueil —, pour jouer les
  parcours et les captures contre elle, souris et clavier (`CLAUDE.md` §16).
  Une seule VM à la fois, sous le verrou des épreuves lourdes.
- Débloque : la vérification visuelle de SPK-135, SPK-136, SPK-139, SPK-140,
  et la preuve de SPK-141 par l'écran.
- Limite écrite d'avance (§51.6) : pas de terminal de cellule dans ce premier
  incrément — les adresses `10.77.0.x` de la VM se confondent avec celles de
  la Forge réelle dans le `known_hosts` du poste.
- **Vérifié le 2026-10-01** : `--epreuve` joue trois épreuves vertes contre la
  console branchée sur une VM à installation fraîche — Spark, route et
  protection créés par la console ; `--garder` garde la machine, sa console
  répond, et `Ctrl-C` démonte tout (machine, console, verrou, répertoire
  jetable) ; le verrou est réentrant pour son porteur, refusé à tout autre
  processus (preuve dans `e2e/verrou.test.mjs`, 9 sur 9). README, DAT §51.6.

### [~] SPK-138 · La pile de développement sans pilote factice

**Décidé par le responsable le 2026-09-30.** À la question « veux-tu aussi
retirer complètement le pilote factice de la pile de développement ? »,
réponse : « oui ».

- Spécification : **`docs/DAT.md` §28.8, écrite le 2026-11-29** (les cinq phases, leur preuve, le séquencement, ce que la
  machine coûte et ne remplace pas). Elle dit que `make runDev`, `make seed`, `make e2e`, `make captures`, `make gestes` et
  `make manuel` migrent phase par phase, et que les doublons des preuves unitaires (`FakeIncus`, `FakeCaddy`) restent hors
  périmètre. **Séquencement à valider par le responsable** : la pile factice n'est retirée qu'à la phase 5 (le plan du 2026-10-06
  la disait retirée dès la phase 1), `make runDevFactice` en tenant lieu jusque-là.
- **Phase 3, lot 1, le 2026-11-29** : **trois des quatre parcours instables absorbés sont migrés** — épreuves `spk138-lot1-clavier` (les trois degrés
  s'atteignent au clavier, `aria-current`, focus visible) et `spk138-lot1-alerte-gel` (un geste sensible envoie une alerte à un VRAI récepteur de webhook, le
  payload et le mot de passe n'y sont pas, un geste ordinaire n'envoie rien ; une clé se révoque malgré le gel par la confirmation qui NOMME le Spark, sans lever
  la protection), VERTES du premier coup ; les trois parcours de la pile factice sont retirés de `e2e/parcours.test.mjs`. **Le quatrième — « un conteneur ARRÊTÉ
  montre son code de sortie » — ne migre pas** : l'onglet Docker d'une cellule de la machine se heurte à la limite du `known_hosts` (DAT §51.6, mesurée : un `HOME`
  de banc n'y change rien, OpenSSH lit le répertoire du passwd) ; il reste sur la pile factice, avec tous les parcours Docker et terminal, **jusqu'à une décision** : un
  réseau privé configurable, ou une option `UserKnownHostsFile` par serveur de l'inventaire de la console.
- **Phase 3, l'outil (2026-12-02)** : `make forge-vm-campagne` (`scripts/campagne-machine.sh`, DAT §51.6) rejoue TOUTES les épreuves de la machine en 21 groupes, une machine fraîche et un seul groupe à la fois ;
  il fallait une commande qui les porte, sans quoi les parcours migrés ne seraient rejoués par personne. Le premier essai a rendu **deux épreuves périmées** (jamais le produit) : `spk152-plafond` attendait le
  schéma 22 exactement alors que HEAD est au 33, `spk139-141-routes` cherchait le domaine d'une route dans un `span` alors que SPK-179 en a fait un lien — corrigées, groupe 2 vert (73 verdicts). Groupes 2, 8, 9, 14
  joués par le script (verts) ; la campagne complète d'un trait reste à jouer.
- **Phases** : `[x]` 1 `make runDev` sur la machine (livrée le 2026-11-29 : `--rapide`, Forge prête en 141 s, la console atteint la Forge réelle par son tunnel, `Ctrl-C` démonte machine, console et verrou) · `[ ]` 2 le seed client de l'API de la machine · `[ ]` 3 les parcours par
  lots · `[ ]` 4 captures et manuel · `[ ]` 5 le pilote factice retiré de la configuration du runtime.
- Dépend de : SPK-137 (la VM qui remplace la pile factice).
- **Arbitré le 2026-10-06** : « oui, la spécifier » — la spécification est
  écrite et soumise au responsable avant tout code. Proposition soumise le même
  jour (journal) et **validée : par phases** — 1. `make runDev` sur la VM du
  banc gardée ; 2. le seed par l'API de la VM ; 3. les parcours migrés par lots
  en épreuves de la VM ; 4. captures et manuel depuis la VM ; 5. le pilote
  factice gardé aux seules preuves unitaires.
- **Absorbe** (arbitré le 2026-10-01) le parcours « les trois degrés
  s'atteignent au clavier », rouge une fois sur deux campagnes sur la pile
  factice : il n'est pas corrigé à part, il est rejoué contre la VM quand la
  pile factice disparaît, et son entrée sort alors du rapport d'incohérences.
- **Absorbe** (tranché le 2026-10-11, boucle du registre, sur le précédent
  ci-dessus) trois parcours rouges en campagne et verts joués seuls, relevés le
  2026-10-06 pendant SPK-149 avant et après le changement (148 sur 151 ; 145 sur
  149 sur l'arbre committé) : « révoquer une clé malgré le gel, par la
  confirmation qui NOMME », « un conteneur ARRÊTÉ montre son code de sortie, et
  son silence se distingue » — son attente s'arrête sur un signal déjà vrai, et
  lit `.principal` avant l'inspection —, « un geste sensible envoie une alerte
  hors bande, un geste ordinaire non ». Ils sont rejoués contre la VM quand la
  pile factice disparaît ; s'ils y rougissent encore, leurs attentes sont
  corrigées alors.

### [~] SPK-139 · Le refus de « Retirer la route » et de « Réappliquer » s'affiche sous la route

**Constaté le 2026-09-23** (rapport d'incohérences), **arbitré le 2026-10-01** :
« corriger ». Dans la section Routes d'un Spark, un refus de ces deux gestes —
Spark protégé (`423`), Caddy injoignable (`502`) — était rangé sous le panneau
de la modale « Routes publiques », fermée à ce moment : on clique, rien ne se
passe, aucune raison.

- Spécification : `docs/DESIGN_SYSTEM.md` §7.1 (la raison du refus près de
  l'action concernée), §9.7 (`role="alert"`), §1.3 · `docs/DESIGN_SYSTEM_APP.md`
  **SPK-DS-36** · manuel M7 (« Quand la Forge refuse Retirer ou Réappliquer »).
- Dépend de : SPK-112 (les gestes de la section), SPK-130 (le diagnostic en
  direct, qui fait de *Réappliquer* le geste naturel).
- Portée : le refus de ces deux gestes se rend dans la section, sous la route
  visée, que la modale soit ouverte ou non ; preuve de composant rouge sur le
  code d'avant ; vérification visuelle dans la console branchée sur une VM à
  installation fraîche (SPK-137), un refus réel provoqué par une protection.
- **Corrigé le 2026-10-01, non vérifié visuellement.** Les deux gestes ont leur
  panneau, `route-ligne`, qui porte le domaine de la ligne ; le refus se rend
  dans cette ligne, et le focus revient à son bouton. Preuves de composant :
  trois rouges sur le code d'avant, vertes après ; suite de la console 1 570 sur
  1 570 — des diagnostics. Le retrait refusé en `502` qui avait déjà retiré la
  route, vu en chemin, est traité par SPK-141.
- **Vérifié le 2026-10-01 sur VM à installation fraîche** (épreuve
  `spk139-141-routes`) : le refus réel d'un Spark protégé s'affiche dans la
  ligne de la route, le focus revient à « Retirer » ; capture
  `spk139-vm-refus-protege-dans-la-ligne` observée. **Reste `[~]`** : OP-33.

### [~] SPK-140 · Un gabarit d'alerte refusé garde ce qu'on a tapé

**Constaté le 2026-09-30** (capture de SPK-136), **arbitré le 2026-10-01** :
« corriger ». Onglet Alertes de la Forge : un gabarit qui nomme un champ
inconnu est refusé avec sa raison, mais le champ « Gabarit du message » se
repeint avec la valeur relue au serveur — la saisie refusée disparaît.

- Spécification : `docs/DESIGN_SYSTEM.md` §6.11 (« un refus n'efface pas la
  saisie »), §7.1 (conserver la saisie, raison près de l'action) · manuel M11
  (les alertes) · `docs/DAT.md` §47.3.0 bis.
- Dépend de : SPK-62 (le canal d'alerte), SPK-136 (la forme du refus).
- Portée (DAT §47.3.0 bis) : au refus, le formulaire garde ce qui a été tapé —
  gabarit, adresse, case « Le canal veille » — ; le mot de passe n'est pas
  réécrit dans la page ; au succès, il repart de la configuration relue ;
  preuve de composant rouge sur le code d'avant ; vérification visuelle sur VM
  (SPK-137).
- **Corrigé le 2026-10-01, non vérifié visuellement.** Preuves de composant :
  rouges sur le code d'avant (le gabarit, l'adresse et la case repartaient du
  registre), vertes après ; suite de la console 1 566 sur 1 566 — des
  diagnostics.
- **Vérifié le 2026-10-01 sur VM à installation fraîche** (épreuve
  `spk140-alertes`) : refusé par la vraie `sparkd`, le formulaire garde le
  gabarit, l'adresse et la case, le mot de passe est vide ; corrigé, il est
  enregistré ; captures observées. **Reste `[~]`** : OP-33.


### [~] SPK-141 · Une route ne sort du registre qu'une fois Caddy confirmé

**Constaté le 2026-10-01** en écrivant SPK-139 (rapport d'incohérences),
**décidé le même jour** par le responsable : « on ne retire que si confirmé
supprimé chez Caddy ».

- Spécification : `docs/DAT.md` **§18.8** · manuel M7 (« Quand la Forge refuse
  Retirer ou Réappliquer »).
- Dépend de : SPK-09 (l'ingress), SPK-139 (le refus lu dans la ligne).
- Portée : `DELETE /v1/ingress/{domain}` pose la configuration sans la route,
  relit la configuration vivante, et ne retire la route du registre que si
  Caddy ne la sert plus ; sinon `502` et la route reste ; journal `error` de la
  tentative. Preuves d'API rouges sur le code d'avant ; validation sur la VM
  (SPK-137) : Caddy arrêté, le retrait refusé et la route toujours là,
  Caddy relancé, le retrait abouti.
- **Corrigé le 2026-10-01, non validé sur VM.** `ingress.retirer` pose sans la
  route, relit `GET /config/`, puis seulement retire ; l'ancien `withdraw`, qui
  retirait sans confirmation, est supprimé. Preuves : sur le code d'avant, un
  second retrait après un `502` rendait `404` — la route avait déjà disparu ;
  vertes après, suite `sparkd` 1 604 sur 1 604 — des diagnostics.
- **Vérifié le 2026-10-01 sur VM à installation fraîche** (épreuve
  `spk139-141-routes`) : Caddy arrêté sur la VM, le retrait est refusé dans la
  ligne, la route reste au registre (relu par l'API) et à l'écran après retour
  sur la page ; Caddy relancé, le retrait aboutit et Caddy ne la sert plus
  (configuration vivante relue) ; captures observées. **Reste `[~]`** : OP-33.


### [~] SPK-142 · Une réservation et un plafond se règlent séparément, avec leurs contrôles de cohérence

**Constaté le 2026-10-01** (rapport d'incohérences) : monter le débit réseau
d'un Spark échouait en `500` — la modale « Plafond réseau » écrivait la
réservation, jamais le plafond, et la contrainte `plafond ≥ réservation` du
registre levait une erreur que rien ne rattrapait.

**Décidé par le responsable le même jour** : « pour le network on a une
réservation et un burst max ? dans ce cas, je veux gérer les deux séparément, et
si d'autres métriques ont un fonctionnement similaire je les veux aussi. Avec
checks de cohérence. »

- Spécification : `docs/DAT.md` **§49.7** (§7.6, §15.4, §49.2) ·
  `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-37** · manuels M5 et M8. Aucune
  migration : les deux colonnes et la contrainte existent (SCHEMA §2).
- **Périmètre arbitré le 2026-10-01** : « ok pour réseau » — l'unité porte le
  **réseau** seul. CPU et mémoire : leur faisabilité se mesure d'abord sur la VM
  (SPK-143). Disque : « cela reste en dur » — un quota, sans réservation
  distincte.
- Relevé du modèle, pour décider de ce périmètre :
  - **réseau** — deux valeurs indépendantes : la réservation (admission) et le
    plafond (`limits.max`, seule valeur posée sur la carte). Création : l'API
    accepte les deux, la console n'en envoie qu'une ; redimensionnement : la
    réservation seule ;
  - **CPU** — un mode porte soit une réservation (`shared`, burst illimité),
    soit un plafond (`capped`) ; Incus n'exprime pas les deux à la fois par
    `limits.cpu.allowance`. Les avoir ensemble serait un cinquième mode, à
    mesurer ;
  - **mémoire** — une seule valeur (`limits.memory`) et un mode, `hard` ou
    `soft` ; Incus n'offre pas de second seuil indépendant ;
  - **disque** — un quota, sans réservation distincte ni surengagement (§7.7).
- **Vérifié le 2026-10-01 sur VM à installation fraîche** (épreuve
  `spk142-reseau`) : un Spark créé par la console à 10 Mbit/s — le plafond suit
  la réservation ; la réservation montée seule à 100 Mbit/s est refusée en
  clair, saisie gardée, rien d'écrit ; le plafond monté à 200 Mbit/s est
  accepté, posé sur `eth0` et appliqué **à chaud** par le noyau (classe `htb`
  `rate 200Mbit`) ; la fiche montre les deux. Preuves `pytest` (13) et de
  composant : diagnostics. Captures observées. **Reste `[~]`** : OP-33.

### [x] SPK-143 · Mesurer sur la VM si le CPU et la mémoire peuvent porter une réservation ET un plafond

**Décidé par le responsable le 2026-10-01** : « ok pour tester cpu et mémoire et
disque on inspecte la faisabilité sur la VM locale puis on avisera », puis
« disque cela reste en dur, mémoire peut-être cela pourrait servir mais je sais
pas ». Le disque sort donc du périmètre.

- Nature : **une mesure, pas une fonctionnalité.** Elle se joue sur la VM du
  banc (SPK-137), se consigne dans `docs/EXPLORATION_QUOTAS.md`, et rend la main
  au responsable, qui décide ensuite.
- À mesurer, dans une cellule réelle :
  - **CPU** — une réservation (poids sous contention) et un plafond (`cpu.max`)
    peuvent-ils coexister sur une même cellule, par quels réglages Incus, et
    l'ordonnanceur les respecte-t-il sous charge ?
  - **mémoire** — un seuil garanti et un plafond distincts (`memory.low` /
    `memory.high` / `memory.max`) : lesquels Incus pose, lesquels on peut poser,
    et ce que fait la cellule sous pression.
- Aucun code produit, aucune migration.
- **Mesuré le 2026-10-01** (`make forge-vm ARGS="--epreuve mesures-quotas"`),
  consigné dans `docs/EXPLORATION_QUOTAS.md` : pour le CPU comme pour la
  mémoire, une réservation (poids, plancher `memory.low`) et un plafond
  (`cpu.max`, `memory.max`) **coexistent** sur une même cellule quand le second
  réglage passe par `raw.lxc`, et le plafond tient sous charge ; le mode mémoire
  « souple » d'Incus **freine** une cellule jusqu'au blocage au lieu de la
  laisser déborder. Non mesurés : le poids sous contention, le plancher sous
  pression de la Forge. **La décision revient au responsable.**

### [~] SPK-144 · La fenêtre « Ressources » pré-remplit les valeurs exactes et n'envoie que ce qui change

**Constaté le 2026-10-01** sur la VM du banc (capture
`spk142-vm-reservation-et-plafond`), **arbitré le 2026-10-03** : « oui, corriger
— pré-remplir la valeur exacte et n'envoyer que les réglages modifiés ». Un
Spark de 512 Mio en ressortait à 1 Gio quand on ne changeait que le réseau : la
modale arrondissait la mémoire au gibioctet, puis renvoyait la valeur arrondie.

- Spécification : `docs/DAT.md` **§49.2 bis** · `docs/DESIGN_SYSTEM.md` §6.9
  bis (la valeur affichée est exacte) · manuel M8.
- Portée : chaque champ est pré-rempli à sa valeur exacte, sur la grille de son
  curseur ; seuls les réglages que l'exploitant a changés partent ; preuve
  rouge sur le code d'avant ; vérification par la console sur la VM.
- **Codé le 2026-10-03** — le code est parti par erreur dans le commit
  `e7a5002` (journal du 2026-10-06) : `valeursDesQuotas` pré-remplit les
  valeurs exactes, `corpsDesQuotas` n'envoie que les réglages changés ; cinq
  preuves de composant, dont le cas constaté (512 Mio, seul le réseau changé →
  la mémoire ne part pas).
- **Vérifié le 2026-10-06 sur VM à installation fraîche** (épreuve
  `spk142-reseau`) : la fenêtre montre « 0.5 » pour un Spark de 512 Mio, et la
  mémoire, non touchée, reste 512 Mio après « Appliquer les quotas ». **Reste
  `[~]`** : OP-34.

### [x] SPK-145 · Mesurer si la réservation CPU garde son effet sous contention quand un plafond est posé

**Arbitré le 2026-10-03** : avant de décider d'un mode CPU « réservation +
plafond », « mesurer d'abord la concurrence ». SPK-143 a montré que les deux
réglages coexistent et que le plafond tient ; il n'a pas montré que le poids
garde son effet face à une autre cellule.

- Nature : une mesure, sur la VM du banc, consignée dans
  `docs/EXPLORATION_QUOTAS.md` ; puis décision du responsable.
- À mesurer : deux cellules en concurrence sur les mêmes cœurs, l'une avec un
  poids et un plafond, l'autre avec un poids seul ; la part de chacune, avec et
  sans plafond.
- **Mesuré le 2026-10-06** (`make forge-vm ARGS="--epreuve
  mesures-cpu-concurrence"`), consigné dans `docs/EXPLORATION_QUOTAS.md` §1 : sur
  un même cœur, poids 75/25 → 0,75/0,25 ; le plus lourd plafonné à 0,5 →
  0,50/0,50 ; le plus léger plafonné à 0,6 → 0,25/0,75. La part vaut le plus
  petit du poids et du plafond ; un plafond n'efface pas la réservation. **La
  décision d'un mode « réservation + plafond » revient au responsable.**

### [~] SPK-146 · Le mode mémoire « souple » sort de l'API de création

**Arbitré le 2026-10-03** : « le retirer de l'API ». Mesuré le 2026-10-01
(SPK-143) : `memory_enforce=soft` pose `memory.high`, et une cellule qui le
dépasse est freinée jusqu'au blocage — ce n'est pas un débordement.

- Spécification : `docs/DAT.md` **§7.6** (« La mémoire est un plafond strict »).
- Portée : la création refuse `soft` en le nommant, en `422`. Les Sparks
  existants gardent leur valeur ; le relevé du registre de production — y en
  a-t-il ? — revient au responsable : sa lecture est refusée à l'agent par sa
  garde de permissions.
- **Codé le 2026-10-06** : la création refuse `soft` en `422 quota_incoherent`
  (champ `memory_enforce`) ; deux preuves, rouges puis vertes ; suite `sparkd`
  1 619 sur 1 619 — des diagnostics.
- **Vérifié le 2026-10-06 sur la `sparkd` d'une VM à installation fraîche**
  (épreuve `spk146-memoire`) : `soft` refusé en le nommant, rien de créé.
  **Reste `[~]`** : OP-34, et le relevé du registre de production par le
  responsable.

### [~] SPK-147 · L'aide du gabarit d'alerte et le manuel nomment les dix champs

**Constaté le 2026-10-01** (capture `spk140-vm-refus-garde-la-saisie`),
**arbitré le 2026-10-03** : « l'aide et M11 nomment les 10 ». La Forge accepte
`version`, `ts`, `forge`, `action`, `actor`, `actor_class`, `target_type`,
`target_id`, `result`, `message` ; l'aide de l'onglet Alertes et le manuel M11
n'en nommaient que huit.

- Spécification : `docs/DAT.md` §47.3.1 (« Les champs offerts ») · manuel M11.
- Portée : l'écran et le manuel disent les dix ; la Forge ne change pas. En
  écrivant la spécification, un paragraphe périmé du §47.3.1 — « ce n'est pas
  encore le registre » — est remplacé : SPK-62 l'a rendu faux.
- **Codé le 2026-10-06** : l'aide et M11 nomment les dix ; preuve de composant
  rouge sur l'aide d'avant (huit champs), verte après.
- **Vérifié le 2026-10-06 sur VM** (épreuve `spk140-alertes`) : l'aide nomme les
  dix champs, ceux que le refus de la Forge énumère ; capture observée. **Reste
  `[~]`** : OP-34.

### [~] SPK-148 · Le panneau « Installer cette Forge » dit la vérité sur une Forge en service

**Constaté le 2026-10-01** (capture `spk135-vm-forge-virtio`), **arbitré le
2026-10-03** : « le cacher quand sparkd répond ». Sur une Forge installée, le
panneau disait « peut accepter SSH sans encore porter `sparkd` », accents graves
compris.

- **Révisé le 2026-10-06** : le manuel M2 (« Lire la conformité constatée »)
  fait de ce panneau le chemin du diagnostic d'une Forge EN SERVICE ; le cacher
  aurait retiré ce geste. Question reposée au responsable : « garder le
  diagnostic, sans la phrase ».
- Spécification : `docs/DAT.md` **§50.1 bis** · manuel M2.
- Portée : sur une Forge dont `sparkd` répond, le panneau garde son bouton et
  dit « Forge en service : le diagnostic relit sa conformité, sans rien
  écrire. » ; la phrase « sans encore porter `sparkd` » ne se rend que quand
  `sparkd` ne répond pas ; rien n'est affirmé pendant le chargement ; noms en
  `<code>` ; preuve de composant rouge avant ; vérification par la console sur
  la VM.
- **Codé le 2026-10-06** : trois preuves de composant, rouges sur le panneau
  d'avant, vertes après ; console 1 595 sur 1 595 — des diagnostics.
- **Vérifié le 2026-10-06 sur VM** (épreuve `spk135-debit`) : sur la Forge en
  service, le panneau dit « Forge en service : le diagnostic relit sa
  conformité, sans rien écrire. », sans accent grave, bouton présent ; capture
  observée. **Reste `[~]`** : OP-34.

### [~] SPK-149 · Une recette DNS écrit ce que son aperçu a montré, et accepte un sous-domaine à plusieurs niveaux

**Signalé le 2026-10-06** par le responsable : une recette appliquée à
`evoliz-mcp.<zone>` « enregistre la racine et ignore le sous-domaine » ;
`mcp.evoliz.<zone>` « ne peut pas être créé du tout ». **Arbitré le même jour** :
expliquer, corriger.

- Spécification : `docs/DAT.md` **§38.6.6** (le nom dans la zone, plusieurs
  niveaux, chaque niveau validé, l'aperçu fait foi) · §38.6.3, §38.6.4 bis ·
  manuel M7 (« Appliquer une recette DNS ») · `docs/DESIGN_SYSTEM.md` §6.27 (le
  message dans la modale, près de l'engagement, sans effacer la saisie), §14.3.
- Dépend de : SPK-50, SPK-88.
- Constat, reproduit à l'écran le 2026-10-06 sur la pile jetable et le doublon
  DNS : `evoliz-mcp` saisi au clavier, puis « Écrire la recette » cliqué
  aussitôt, déclare les routes `exemple.test` et `www.exemple.test` et écrit le
  DNS de `evoliz-mcp` et `www.evoliz-mcp`. `evoliz` fait de même : **le tiret
  n'y est pour rien**. `mcp.evoliz` est refusé par la garde du libellé.
- Portée : l'écriture refuse un aperçu qui n'a pas été lu pour la saisie
  courante, le relit, et le dit ; un libellé à plusieurs niveaux compose son nom
  dans la zone ; chaque niveau est validé ; preuves unitaires rouges sur le code
  d'avant ; parcours E2E au clavier, sans attente entre la saisie et le clic ; le
  parcours SPK-88 « route tenue par un autre Spark » attend l'aperçu de SA
  saisie — il s'arrêtait sur l'aperçu précédent, le défaut même de cette unité ;
  vérification visuelle.
- **Vérification sur VM à arbitrer** : la console du banc (§51.6) lit le `.env`
  du poste et ne porte aucun doublon DNS ; une épreuve de recette y écrirait dans
  le compte réel du fournisseur.
- **Hors de cette unité** : `site-web` posait aussi le `www` du nom choisi, y
  compris sous un sous-domaine (`www.evoliz-mcp`) — c'était sa définition
  (§38.6.4). SPK-153 la révise : ce `www` devient une option, décochée par
  défaut.
- **Corrigé le 2026-10-06, non vérifié sur VM.** La garde de l'écriture compare
  l'aperçu lu à la saisie courante (`cleApercuRecette`, `apercuAJour`) ; refusée,
  l'écriture relit l'aperçu et rend le focus au bouton (SPK-DS-38) ; la saisie
  est figée au moment où l'écriture part. `dansLaZone` compose plusieurs niveaux
  et valide chacun. Vu en capture et corrigé dans le même changement : le rôle
  « Le domaine nu est servi par ce Spark » s'affichait à côté d'un sous-domaine,
  et l'aide du champ se coupait entre « et son contenu.
  - Preuves unitaires rouges sur le code d'avant, vertes après : composition
    (multi-niveaux, niveaux invalides, rôles, aide), garde de l'écran (aperçu
    d'une autre saisie, relecture en cours, recette sans route), route
    `/api/dns/recipe` (deux niveaux écrits, niveau vide refusé sans appel au
    fournisseur). Suite de la console 1 592 sur 1 592.
  - Parcours E2E au clavier contre le doublon DNS : le nouveau parcours
    « tapé puis écrit aussitôt » **rouge sur le code d'avant** (« route
    exemple.test déclarée ») et vert après ; « deux niveaux » vert ; les trois
    parcours qui s'arrêtaient sur l'aperçu précédent attendent celui de leur
    saisie. Captures `spk149-*` observées, 1440 px et 390 px.
  - Campagne E2E complète : 148 sur 151. Les trois rouges — « révoquer une clé
    malgré le gel », « un conteneur ARRÊTÉ montre son code de sortie », « un
    geste sensible envoie une alerte hors bande » — passent isolément et sont
    rouges aussi sur l'arbre committé sans ce changement (145 sur 149, un
    quatrième en plus) : étrangers à cette unité, consignés au rapport
    d'incohérences.
  - **Reste `[~]`** : la vérification sur VM, à arbitrer (ci-dessus).

### [~] SPK-150 · Le dossier pour un agent impose la configuration par la cellule et les trois notes

**Signalé le 2026-10-06** par le responsable : la plupart des agents qui
déploient à partir du texte pour le LLM poussent un fichier `.env` ou écrivent
les variables dans l'`ENV` du `Dockerfile`, au lieu des environnements posés ;
la grande majorité n'écrivent pas `README.md.?`, `CONTRIBUTORS.md.?` ni
`INSTALL.md.?`. **Arbitré le même jour** : ils DOIVENT utiliser les
environnements posés, et enregistrer les trois notes.

- Spécification : `docs/DAT.md` **§44.11** (les trois règles, la section 0, la
  liste finale, le briefing de la cellule) · §44.5 (le piège de la
  redéclaration) · §44.6 (révisé : faits ET conditions) · §44.9.3, §44.9.7
  (révisés) · §54.7 (révisé) · manuel M8 (« Donner à un agent de quoi préparer
  le déploiement »).
- Dépend de : SPK-85, SPK-99, SPK-104, SPK-105, SPK-107.
- Constat, sur un dossier rendu le 2026-10-06 : il s'annonçait comme un texte
  de faits seulement ; la section 6 exigeait les deux `env_file:` sans
  interdire les autres voies ; une note vide s'achevait sur une invitation ;
  rien ne disait ce que l'agent rend. **Mesuré** sur Compose 5.5.1 : un nom
  injecté redéclaré sous `environment:` — `- NOM` comme `- NOM=${NOM}` — arrive
  VIDE dans le conteneur.
- Portée :
  - une section **0** ouvre le dossier : la configuration vient de la cellule
    seule, avec les cinq voies interdites ; les trois notes font partie du
    travail rendu, avec la commande qui écrit un `.?` depuis le poste ; le
    compte rendu en cinq rubriques, et ce qu'il porte sans accès à la cellule ;
  - la phrase d'ouverture « il énonce des faits » est retirée ; une note vide
    renvoie à la règle 2 ; la section 6 nomme le piège de la redéclaration ;
  - le dossier se termine par « Avant de dire que c'est fini », en cases à
    cocher ;
  - le briefing de la cellule ouvre sur les mêmes règles, par la même fonction,
    avec la commande locale ;
  - un piège de plus au §44.5, donc au modèle JSON ;
  - une cellule sans Docker reçoit la règle 1 dans ses mots ;
  - l'annonce de la section *Dossier pour un agent* le nomme ; le manuel M8 dit
    ce que l'agent rend.
- Preuves attendues : unitaires et API (`test_briefing.py`) — ordre des
  sections, voies interdites, commandes citées entre apostrophes, absence de
  commande sans accès, cellule sans Docker, briefing de la cellule, aucune
  valeur divulguée ; parcours E2E « copier le dossier » qui relit la section 0
  dans le presse-papier ; captures `spk150-*` au format bureau et étroit ;
  illustration `m8-dossier` reproduite.
- **Hors de cette unité** : vérifier que les agents obéissent. Le produit ne
  voit pas le dépôt de l'agent ; la preuve est le texte, et l'observation de
  déploiements réels par le responsable.
- **Codé le 2026-10-06, non vérifié sur VM ni en production.** `briefing.py` :
  `_lignes_regles` (une seule rédaction pour le dossier et le briefing),
  `_lignes_fin`, `_ecriture` ; un piège de plus à `PIEGES`. L'annonce de
  `spark-dossier.js` nomme les règles.
  - Preuves unitaires et API (`test_briefing.py`, `@verifies SPK-150`) : dix
    preuves, **rouges toutes les dix** sur le `briefing.py` d'avant, vertes
    après ; suite `sparkd` 1 629 sur 1 629. Preuve de composant de l'annonce,
    rouge avant, verte après ; console 1 607 sur 1 607. Garde du contrat verte.
  - Parcours E2E « copier le dossier » : le presse-papier RELU porte la
    section 0 avant l'entrée, les voies interdites, la commande
    `ssh root@… "cat > '/etc/spark/notes/README.md.?'" <<'EOF'`, l'état des
    notes du seed et la liste finale en dernier. Les trois parcours du dossier
    verts.
  - Captures `spk150-01` à `spk150-04` observées, 1440 px et 390 px : la
    commande se replie dans sa carte, aucun débordement de page, console vierge.
    Illustration `m8-dossier` reproduite ; preuves du manuel 7 sur 7.
  - **Vérifié sur la VM du banc le 2026-11-29** (épreuve `spk150-154-dossier-acces`, une cellule RÉELLEMENT amorcée en rootless —
    Docker 29.10.1 installé depuis le dépôt amont) : un Spark jamais amorcé donne son dossier et le dit ; après l'amorçage, le
    presse-papier RELU porte la section 0 avant l'entrée dans la cellule, sans la phrase « il énonce des faits », les trois
    voies interdites nommées, la commande qui écrit une note depuis le poste avec l'adresse réelle du Spark, les cinq rubriques du
    compte rendu, la liste à cocher en dernière section, le relevé d'une cellule réelle (« Distribution : ubuntu noble »), et
    aucune clé privée. Captures `spk150-vm-*` observées.
  - **Reste `[~]`** : OP-36, sur instruction du responsable.

### [~] SPK-151 · L'onglet Alertes montre le message tel qu'il partirait, avant d'enregistrer

**Constaté le 2026-10-03** (rapport d'incohérences) : le DAT §47.3.1 promet que
l'écran montre le rendu du gabarit sur un événement d'exemple avant
d'enregistrer ; l'onglet Alertes n'en montre aucun. **Arbitré le 2026-10-06** :
« construire l'aperçu ».

- Spécification : `docs/DAT.md` **§47.3.1** (« L'aperçu ») ·
  `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-40** · manuel M11.
- Portée : sous le gabarit, le message tel qu'il partirait, rendu par la Forge
  — le même rendu, le même filtre des secrets que l'envoi réel — sur un
  événement d'exemple, sans rien enregistrer ni rien envoyer ; un champ inconnu
  y est dit avant l'enregistrement ; vérification par la console sur la VM.
- **Vérifié le 2026-10-06 sur VM à installation fraîche** (épreuve
  `spk140-alertes`) : « Voir le message » montre `{"content": "spark.unprotect
  sur exemple"}` pour le gabarit tapé, le mot de passe déjà saisi reste en
  place, un champ inconnu est signalé avant d'enregistrer ; rien n'est écrit au
  journal ni envoyé (preuves `pytest`, sur le doublon) ; capture observée.
  **Reste `[~]`** : OP-37.

### [~] SPK-152 · Un mode CPU qui porte une réservation ET un plafond

**Arbitré le 2026-10-06**, sur la mesure de SPK-145 (`docs/EXPLORATION_QUOTAS.md`
§1 : la part d'une cellule vaut le plus petit de son poids et de son plafond, et
un plafond n'efface pas la réservation) : « oui, le spécifier ».

- Spécification : `docs/DAT.md` **§7.2** (le cinquième mode), **§7.2 quater**
  (sémantique, traduction, ce qui remet le plafond à `max`, contrôles de
  cohérence), **§7.7** (l'admission compte la réservation), **§49.8** (le
  plafond prend effet au démarrage ; `ceiling`, `ceiling_in_force`,
  `ceiling_status` dans l'usage) · `docs/SCHEMA.md` **§4** (`cpu_mode`,
  `cpu_max ≥ cpu_reservation`), **§12.3 bis** (reconstruire une table parente,
  clés étrangères suspendues ; migration `022`) · `docs/DESIGN_SYSTEM_APP.md`
  **SPK-DS-41** · manuels M5 (les modes CPU) et M8 (redimensionner) ·
  `docs/PROD_MIGRATIONS.md` **OP-38**. Écrite le 2026-10-06 sur les quatre
  arbitrages du même jour.
- Découpage, dans cet ordre, chaque étape prouvée avant la suivante :
  1. le moteur de migrations suspend les clés étrangères sur demande ; la
     migration `022` élargit les `CHECK` de `spark` ;
  2. `sparkd` : cohérence, admission, traduction (`raw.lxc`), redistribution
     des cœurs, plafond relu dans l'usage, dossier de cellule, seed ;
  3. la console : création, modale « Ressources », fiche et annonce ;
  4. manuels, changelog, OP-38 ;
  5. épreuve sur la VM du banc, dans la peau de l'exploitant.
- **Livré et vérifié le 2026-10-06 sur VM à installation fraîche** (épreuve
  `spk152-plafond`, 21 verdicts verts, rejouée après corrections) : la Forge
  fraîche sert le schéma 22 ; la création dans le mode, avec un refus nommé
  (« Le plafond CPU (0,5 CPU) est sous la réservation (1 CPU) »), saisie
  intacte ; au premier démarrage `cpu.max = 75000 100000` et deux boucles
  occupées plafonnent à **0,75 CPU** ; un plafond monté à 1,25 n'est **pas**
  appliqué à chaud et la fiche l'annonce ; « Redémarrer pour l'appliquer » le
  pose (**1,25 CPU** mesurés), à la souris puis au clavier, focus au titre de
  la section ; une réservation reposée remet `cpu.max` à `max`, et la fiche le
  dit. Preuves : `test_migration_cles_suspendues`, `test_schema_partage_plafonne`,
  `test_partage_plafonne`, `spark-partage-plafonne.test.js` ; suites `sparkd`
  (1 681) et console (1 625) vertes ; captures observées, bureau et 390 px.
- Trois défauts vus **en capture** et corrigés avant livraison : le libellé du
  mode coupé dans le sélecteur de création (raccourci) ; le refus de la Forge
  écrit « 0.5 » (désormais « 0,5 CPU ») ; l'annonce placée après le réseau, lue
  avec la note réseau (déplacée sous les lignes CPU). Et un défaut antérieur :
  un refus de création sans manque chiffré n'affichait pas sa raison.
- **Reste `[~]`** : OP-38.
- Ce qu'elle doit trancher : le nom du mode, ce que l'admission compte (la
  réservation, ou le plafond comme le mode `capped`), les contrôles de
  cohérence (plafond ≥ réservation, plafond ≤ cœurs partagés), le plafond posé
  par `raw.lxc` et le redémarrage qu'il demande pour changer — annoncé, jamais
  caché.
- **Arbitré le 2026-10-06** sur la proposition (journal du même jour) :
  l'admission compte **la réservation** ; avant de décider comment un nouveau
  plafond prend effet, **mesurer** sur la VM si l'écrire en direct dans le
  cgroup d'une cellule du produit — dans la tranche `spark.slice` — l'applique
  sans redémarrer.
- **Mesuré le 2026-10-06** (`docs/EXPLORATION_QUOTAS.md` §1 bis) : l'écriture
  directe s'applique aussitôt, mais Incus la remet à `max` dès qu'il repose une
  réservation à chaud ; `raw.lxc` tient après un redémarrage, dans la tranche.
  Le choix revient au responsable.
- **Arbitré le 2026-10-06** : « au redémarrage, avec bouton » — le plafond va
  dans `raw.lxc` ; tant que la cellule ne l'a pas, l'écran dit qu'il prendra
  effet au prochain démarrage et offre « Redémarrer pour l'appliquer ». Rien ne
  peut l'effacer en silence.

### [~] SPK-153 · La recette « site-web » ne pose le « www » que sur demande

**Demandé le 2026-10-06** par le responsable : « dans la recette, rendre la pose
du `www.` optionnelle, décochée par défaut ». La recette posait toujours le
`www` du nom choisi, y compris sous un sous-domaine (`www.evoliz-mcp`), avec sa
route.

- Spécification : `docs/DAT.md` **§38.6.4** (le `www` est une option, décochée
  par défaut ; une valeur autre que vrai ou faux est refusée ; rien n'est
  retiré) · §38.6.4 bis (une recette ne déclare que ce qu'elle écrit) · §38.6.6
  (la case entre dans la clé de l'aperçu) · manuel M7 (« Appliquer une recette
  DNS ») · `docs/DESIGN_SYSTEM.md` §6.10 · `docs/DESIGN_SYSTEM_APP.md`
  **SPK-DS-39**.
- Dépend de : SPK-50, SPK-88, SPK-149.
- Portée : un paramètre « case à cocher » dans le catalogue des recettes, rendu
  par la modale avec le composant `.case` (§6.10) ; `site-web` décochée ne
  compose qu'un enregistrement et qu'une route, cochée les deux comme avant ;
  l'hôte refuse une valeur qui n'est ni `true` ni `false` ; cocher ou décocher
  relit l'aperçu ; preuves unitaires rouges sur le code d'avant ; preuve de
  route sur l'hôte ; parcours E2E au clavier — décochée, un seul nom écrit et
  routé ; cochée, les deux — ; vérification visuelle 1440 px et 390 px ;
  `docs/PROD_MIGRATIONS.md` OP-35 (relancer la console).
- **Codé le 2026-10-06.** Le catalogue porte un paramètre `aCocher` ; `site-web`
  compose le `www` — enregistrement et route — seulement si `www` vaut `true` ;
  `coche()` refuse toute autre valeur que vrai ou faux. La modale rend la case
  avec `.case`, l'écran l'envoie en booléen (`checked`, pas `value`).
  - Preuves unitaires **rouges sur le code d'avant**, vertes après : la
    composition (décochée, cochée, valeurs refusées, catalogue) ; la route
    `/api/dns/recipe` (un seul `PATCH` sans la case, `"true"` refusé en `422`
    sans appel au fournisseur — rouge avant : `www.boutique` écrit) ; la case
    rendue décochée, cochée par `true` seul. Console 1 607 sur 1 607.
  - Parcours E2E contre le doublon DNS : le nouveau parcours au clavier —
    Tab du nom à la case, Espace coche puis décoche, l'aperçu suit, un seul nom
    écrit et routé — vert, avec les mesures du §6.10 (case 24 px, ligne de
    40 px au moins, un seul écart de 8 px). Les cinq parcours qui attendaient
    le `www` le cochent à la souris ou n'attendent plus que le nom : les huit
    parcours de recette sont verts.
  - Vérifié à l'écran sur la pile jetable, depuis l'accueil : captures
    `spk153-sans-www`, `-avec-www`, leurs variantes à 390 px, et
    `-compte-rendu` (« 1 écrit(s) », aucune route `www`) observées. Vu en
    capture à 390 px et corrigé dans le même changement : la description de la
    recette se coupait entre « www et » ; ses guillemets portent désormais des
    espaces insécables, et une preuve le garde.
  - OP-35 jouée avec OP-37 le 2026-10-06 : la console d'exploitation, relancée
    depuis 6ebe664, sert la case `www` (constaté en lecture seule sur son
    catalogue).
  - **Reste `[~]`** : le constat à l'écran d'OP-35, par le responsable.

### [~] SPK-154 · Les commandes SSH d'un Spark, prêtes à copier, dans la section Accès

**Demandé le 2026-10-11** par le responsable : « dans les infos d'un spark,
ajoute un panel avec prêtes à copier la chaîne de connexion ssh pour le spark et
le docker user en fonction de la config d'amorçage ».

- Spécification : `docs/DAT.md` **§44.9.8** (la propriété `ssh_commands`, le
  rebond de l'inventaire, le bloc « Se connecter en SSH ») · §44.9.4 (la surface
  d'API) · §42.2 quater (les portes) · §44.9.2 (la commande, refusée plutôt que
  piégée) · manuel M6 (« Se connecter ») · `docs/DESIGN_SYSTEM_APP.md`
  **SPK-DS-42** · SPK-DS-19, SPK-DS-21, SPK-DS-24 · `docs/DESIGN_SYSTEM.md`
  §1.3, §6.19, §14.5.
- Dépend de : SPK-85, SPK-95, SPK-98.
- Portée : `entrees_ssh` dans `briefing.py`, employée par le dossier et rendue
  par la route `/briefing` en `ssh_commands` ; la console la garde avec le
  dossier, sans requête de plus ; le bloc dans la section *Accès*, un bouton de
  copie par porte ; la phrase de la porte unique partagée avec le terminal ;
  preuves unitaires (composition, route, rendu) rouges sur le code d'avant ;
  parcours E2E — un Spark rootless offre deux commandes, un Spark enraciné une
  seule et le dit, la copie de `spark-docker` au clavier relue dans le
  presse-papier ; vérification visuelle 1440 px et 390 px ; illustration
  `m6-connexion` ; `docs/PROD_MIGRATIONS.md` OP-39 (sparkd et console).
- **Codé le 2026-10-11.** `briefing.entrees_ssh` rend une entrée par porte de
  `comptes_du_spark`, avec la ligne de `commande_ssh` ; le dossier l'emploie pour
  sa section 1, la route la rend en `ssh_commands`, hors du modèle. La console
  la garde avec le dossier (`chargerDossier`), `spark-acces.js` rend le bloc, et
  `phrasePorteUnique` — sortie du terminal — dit l'absence de seconde porte aux
  deux endroits. Contrat OpenAPI régénéré (la docstring de la route).
  - Preuves sparkd (`test_commandes_ssh.py`) : **7 rouges sur le code d'avant**,
    vertes après — deux portes en rootless, une en enraciné, jamais amorcé ou
    sans Docker ; aucune commande sans rebond ou sur une cible piégée ; la route
    rend les mêmes lignes que le dossier, au caractère près, et rien dans le
    modèle. Suite sparkd 1 688 sur 1 688, `contract-check` vert.
  - Preuves de composant (`spark-acces.test.js`, 8) : rouges avant (module
    absent), vertes après ; console 1 633 sur 1 633.
  - Parcours E2E « la section Accès donne une commande SSH par porte, et la
    copie au clavier » vert, avec les deux parcours d'amorçage qui le
    précèdent : `boutique` (rootless) rend deux lignes, Tab depuis la commande
    de `spark-docker` mène à SON bouton, Entrée copie, le presse-papier relu
    vaut la commande, un seul « copiée », le focus reste sur le bouton ;
    `crm-production` (enraciné) une ligne et la phrase du terminal.
  - Vu à l'écran depuis l'accueil, à la souris et au clavier : captures
    `spk154-acces-rootless`, `-copiee`, `-mobile` (390 px), `-enracine`
    observées. Les commandes longues d'un vrai rebond, absentes de la pile
    d'épreuve qui sert la console sur la Forge, ont été rendues avec la feuille
    de style réelle à 1440 px et 390 px : elles se replient sans déborder.
    Corrigé en capture : « ouvre ces portes » au pluriel sous une seule porte.
  - Manuel : M6 « La commande toute prête », illustration `m6-connexion` ;
    `m6-amorcage`, `m3-projets-ranger`, `m8-erreur`, `m8-protection`,
    `m10-suppression`, `-nom-frappe`, `m13-attacher`, `m13-membre` renouvelées —
    elles montrent la facette Infos, et le bloc y figure désormais.
  - Campagne E2E complète après la boucle du registre : 150 sur 153. Le
    nouveau parcours est vert dans la campagne. Deux rouges sont ceux que
    SPK-138 absorbe (« révoquer une clé malgré le gel… », « un geste sensible
    envoie une alerte… ») ; le troisième, « changer le MODE CPU depuis l'écran,
    au clavier », est refusé par la capacité, et rouge aussi sur le code
    d'avant SPK-154 : consigné au registre le 2026-10-11.
  - **Vérifié sur la VM du banc le 2026-11-29** (épreuve `spk150-154-dossier-acces`, console branchée sur la machine, cellule
    amorcée en rootless pour de vrai) : deux commandes, `root` (« administrer la cellule ») et `spark-docker` (« faire tourner
    la pile »), à l'adresse du registre, **avec le vrai rebond de l'inventaire** — `ssh -J ubuntu@127.0.0.1:2222 root@10.77.0.17`,
    ce que la pile factice ne montrait pas ; Tab depuis la commande de `spark-docker` mène à SON bouton, Entrée copie, le
    presse-papier RELU vaut la commande affichée, un seul « copiée », le focus reste sur le bouton ; la commande longue se replie
    sans déborder à 390 px. Captures `spk154-vm-*` observées.
  - **Reste `[~]`** : OP-39, sur instruction du responsable.

### [~] SPK-155 · L'ingress déclare son émetteur de certificats : Let's Encrypt, et lui seul

**Constaté le 2026-10-11** sur la Forge, en diagnostiquant `gram.lelabs.tech`
dont le certificat ne venait pas ; **demandé le même jour** par le responsable :
« oui et corrige ». Chaque repli de Caddy vers ZeroSSL échoue, pour tout nom, avec
`HTTP 422: caddy_legacy_user_removed` : quand Let's Encrypt refuse, il n'y a
aucune issue.

- Spécification : `docs/DAT.md` **§18.3** (« L'émetteur est déclaré ») · §18.2
  (la forme de la configuration).
- Dépend de : SPK-12 (la réconciliation).
- Portée : `ingress.build_config` pose `apps.tls.automation.policies` à un seul
  émetteur `acme` ; preuves unitaires rouges sur le code d'avant ; mesure
  `scripts/mesures-spk155.sh` sur Caddy 2.6.2 en conteneur, avec la
  configuration produite par le code — `/load` accepté, configuration relue égale
  à la configuration posée, un seul émetteur tenté ; `docs/PROD_MIGRATIONS.md`
  OP-40 ; validation sur la Forge après OP-40 : `GET /config/apps/tls` porte la
  politique, et les certificats en place restent servis.
- **Codé le 2026-10-11.** `ingress.EMETTEURS` et la politique `apps.tls` de
  `build_config`, constante, portée par toute configuration posée — y compris
  celle d'avant un retrait (§18.8) et celle qu'attend le préflight.
  - Preuves (`test_ingress_emetteur.py`, 5) : **rouges sur le code d'avant**,
    vertes après.
  - Banc `scripts/mesures-spk155.sh` sur Caddy 2.6.2 : **vert** — la forme
    d'avant tente Let's Encrypt puis ZeroSSL ; la forme produite est acceptée,
    relue à l'identique, et ne tente que
    `acme-v02.api.letsencrypt.org-directory`, la clé des certificats déjà émis.
    Le banc de SPK-128 reste vert sur la forme produite.
  - **Reste `[~]`** : OP-40, sur instruction du responsable, puis la
    vérification sur la Forge.

### [~] SPK-156 · Le diagnostic d'une route dit pourquoi son certificat ne vient pas

**Constaté le 2026-10-11** sur la Forge (même incident que SPK-155) : pendant
vingt minutes, le certificat de `gram.lelabs.tech` n'est pas venu — Let's Encrypt
validait encore l'ancienne adresse, puis refusait le nom pour une heure — et la
console ne pouvait dire que « TLS absent ». **Demandé le même jour** par le
responsable : « oui et corrige ».

- Spécification : `docs/DAT.md` **§18.9** · §18.7 (le badge certificat) · §18.2
  (le journal d'émission dans la configuration) · manuel M7 (« Quand le
  certificat ne vient pas ») · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-43** ·
  SPK-DS-08, SPK-DS-17, SPK-DS-34 · `docs/DESIGN_SYSTEM.md` §1.5 bis, §6.13,
  §14.6.
- Dépend de : SPK-130 (le diagnostic en direct), SPK-155 (la même pose de
  configuration).
- Portée : le journal `emission` dans la configuration posée ; la lecture du
  journal et son analyse nom par nom (`ingress_diagnostic`), avec le double des
  sondes factices et sa déclaration au seed ; `issuance` et `issuance_journal`
  dans `GET /v1/ingress/diagnostic` ; le bloc sous la route dans la console ;
  preuves unitaires (analyse, sur des lignes réelles de Caddy 2.6.2), d'API et
  de composant rouges sur le code d'avant ; parcours E2E depuis l'accueil
  jusqu'au bloc de `vip.boutique.example.com` ; vérification visuelle 1440 px et
  390 px ; manuel M7 et son illustration ; OP-40 ; validation sur la Forge après
  OP-40.
- **Codé le 2026-10-11.** Le journal `emission` dans `build_config` ;
  `analyser_emission`, `lire_journal_emission` et `ReleveEmission` dans
  `ingress_diagnostic`, la méthode `emission()` des deux sondes ; `issuance` et
  `issuance_journal` dans la réponse ; le double déclaré par le seed sur
  `vip.boutique.example.com` ; `renderEmission` et la ligne du relevé dans la
  console. **Appris en mesurant** : une tentative limitée en débit ne tente
  aucune validation — l'adresse jointe est celle de la dernière validation
  refusée depuis le dernier succès, datée (DAT §18.9.2 et SPK-DS-43 précisés) ;
  une tentative commencée sans issue encore est `pending`.
  - Preuves sparkd (`test_ingress_emission.py`, 19), dont l'analyse sur **les
    lignes réelles de Caddy 2.6.2 de l'incident** (anonymisées,
    `caddy-2.6.2-emission.jsonl`) : rouges sur le code d'avant (module sans
    `analyser_emission`), vertes après. Suite sparkd **1 712 sur 1 712** ;
    contrat OpenAPI régénéré, `contract-check` vert.
  - Banc `scripts/mesures-spk155.sh` : Caddy 2.6.2 écrit le fichier déclaré, le
    journal par défaut garde les mêmes lignes, l'analyse de sparkd lit l'échec.
  - Preuves de composant (`spark-admin.test.js`, 9) : rouges avant
    (`renderEmission` absent), vertes après ; console **1 642 sur 1 642**.
  - Parcours E2E « un certificat qui ne vient pas dit pourquoi, sous sa route,
    et renvoie au manuel au clavier » vert : depuis l'accueil, au clic jusqu'à
    la facette Routes de `crm-production`, le bloc daté sous `vip`, l'adresse,
    la limite, l'erreur ; aucun bloc sous `crm.example.com` ; Tab depuis
    *Retirer* atteint le renvoi, Entrée ouvre M7.
  - Vu à l'écran : captures `spk156-emission-echec` (1440 px) et `-mobile`
    (390 px) observées — le bloc pleine largeur, l'erreur repliée, aucun
    défilement de page.
  - Manuel : M7 « Quand le certificat ne vient pas », illustration
    `m7-emission-echec` ; `m7-route` renouvelée (son arrière-plan montre le
    bloc). La « limite connue » de M7 — émission jamais constatée de bout en
    bout — est retirée : la Forge a émis `gram` et `pfia2026` le 2026-10-11.
  - **Reste `[~]`** : OP-40, sur instruction du responsable, puis la
    vérification sur la Forge.

### [P] SPK-157 · Aucun paquet TCP IPv4 porteur d'options n'atteint la Forge ni ses Sparks (CVE-2026-98432)

**Demandé le 2026-10-30** par le responsable : patcher immédiatement la Forge et
ses Sparks contre une faille critique du noyau Linux, par le pare-feu si c'est
plus simple, et l'ajouter à la recette cloud-init.

- Spécification : `docs/DAT.md` **§65** · §56.3 (le fichier qui remplace sa propre
  table) · §48.2 bis (rien n'est flushé) · `docs/JOURNAL.md` 2026-10-30.
- Dépend de : SPK-108 (`pare_feu`), SPK-73 (l'amorce).
- Portée : `pare_feu.rendre` rend `ip spark_ipopts` et `bridge spark_ipopts` après
  `spark_filter` ; `regles()` ne lit toujours que `spark_filter` ; l'amorce
  cloud-init pose les mêmes tables avant le premier `apt` ; preuves unitaires
  rouges sur le code d'avant ; OP-41 ; vérification sur la Forge après OP-41.
- **Posé à la main sur la Forge le 2026-10-30** (OP-41 étape 1) et mesuré (DAT
  §65.4) — non persistant jusqu'à OP-41 étape 3.
- Hors portée, dit pour que la question ne se repose pas : les images Docker, les
  sources et les dépôts des applications des Sparks — un conteneur n'a pas de
  noyau à lui (DAT §65.1).
- **Codé le 2026-10-30.** `pare_feu.OPTIONS_IPV4`, rendu après `spark_filter` ;
  `regles()` ferme la chaîne en cours à chaque table ; l'amorce pose les mêmes
  tables avant le premier `apt`, sans nft elle le dit et continue.
  - Preuves (`test_pare_feu.py`, `test_amorce.py`) : **six rouges sur le code
    d'avant**, vertes après ; suite sparkd **1 715 sur 1 715** ; `sh -n` de
    l'amorce.
  - Sur la Forge, sans rien appliquer : le fichier complet rendu par `rendre`
    passe `nft -c`. Le bloc de l'amorce est identique à `OPTIONS_IPV4`.
  - **Reste `[P]`** : OP-41 étapes 2 et 3 (mise à jour de sparkd, qui emporte
    aussi OP-39 et OP-40) sur instruction du responsable, puis la vérification
    d'OP-41 ; étape 4, le noyau corrigé, à sa publication par Ubuntu.

### [x] SPK-173 · La liste des Sparks montre Mémoire et Disque en anneau, et un total face à la Forge

**Demandé le 2026-11-18** par le responsable, depuis la liste des Sparks : la mémoire et
le disque se lisent en chiffres seulement, là où le CPU a sa jauge ; et il manque une
ligne des totaux face à ce que la Forge a au total. Arbitrages du jour : la forme est un
**anneau** (camembert) à côté des chiffres, qui passe au **rouge au-delà d'un seuil de
90 %** ; la ligne des totaux n'existe **que dans l'onglet « Tous »**.

- Spécification : `docs/DAT.md` **§68** · `docs/DESIGN_SYSTEM.md` §1.5, §6.14, §9.4,
  §14.6 · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-44** · `docs/JOURNAL.md` 2026-11-18.
- Dépend de : SPK-18 (la liste), SPK-14 (les mesures), SPK-22 (la capacité de la Forge).
- Portée : un anneau par cellule Mémoire et Disque dont l'usage et la limite sont
  connus ; **un bloc « Total de la Forge » au-dessus du tableau**, dans l'onglet « Tous »
  seulement — **un graphique** (anneau par ressource : utilisé, alloué non consommé,
  disponible, capacité au centre) et sa légende, **pas une copie de l'écran Forge** (*révisé
  deux fois le 2026-11-18, remplace le pied de tableau livré en be5c710*) ; capacité, alloué et
  disponible viennent de `/v1/forge`, lue avec la liste.
- Hors périmètre : la colonne CPU (inchangée) ; les onglets de projet (aucune ligne de
  totaux) ; tout nouveau champ de l'API ; toute variable d'environnement.
- DoD : tests unitaires de l'anneau et de la ligne de totaux ; épreuve E2E depuis
  l'accueil (connexion, clic, capture) ; captures observées (desktop, mobile, absence de
  capacité, un Spark arrêté, un Spark au-delà du seuil) ; manuel M3, DAT, design system,
  seed (un Spark près de sa limite) et changelog à jour.
- **État au 2026-11-29 : livré et vérifié, `[x]`** — la preuve sur la machine virtuelle à installation fraîche (voir
  « Preuve sur la VM » ci-dessous) a levé le dernier écart. **Vérifié d'abord, le 2026-11-18, sur la pile de développement
  factice (un diagnostic, DAT §28.7).** Prouvé : 1775 tests unitaires de la console verts,
  dont `sparks-totaux.test.js` ; le parcours E2E « la liste montre Mémoire et Disque en
  anneau… » vert, depuis l'accueil, à la souris — anneaux et texte dit s'accordent au seuil,
  bloc « Total de la Forge » : trois anneaux, capacité au centre, alloué et disponible
  égaux à ceux de `/v1/forge`, aucune liste terme / valeur, bloc absent de l'onglet d'un
  projet et de retour dans « Tous » ; captures observées (desktop, mobile, onglet de
  projet) ; illustration `m3-liste` du manuel renouvelée. Le seed n'a pas été
  modifié : le doublon fait déjà franchir 90 % de leur quota mémoire à plusieurs Sparks, et
  alloue 92 % du CPU partagé (voir le journal du 2026-11-18). Le manuel est M8 (« Lire les
  mesures »).
- **Preuve sur la VM le 2026-11-29** (épreuve `spk173-179-liste-routes`, Incus 7.6 réel, console branchée sur la machine, depuis
  l'accueil) : un anneau accompagne « usage / limite » pour une cellule réellement mesurée (56 Mio / 512 Mio, 10 %) ; le bloc
  « Total de la Forge » est un graphique de trois anneaux, avant le tableau, sans liste recopiée, et sa capacité, son alloué
  et son disponible (Mémoire 2,8 Gio, Disque 15 Gio) sont ceux de `/v1/forge`, **réconciliés** ; **une vraie cellule poussée
  à 95 % de sa limite** (430 Mio de mémoire réellement consommés dans la cellule) passe en alerte, et le texte pour lecteurs
  d'écran dit « 95 % de la limite, proche de la limite » ; **l'état « CPU mesuré »** — jusque-là unitaire seulement — est vu :
  « Utilisé 0,07 CPU », un chiffre et non « Mesure en cours » ; un Spark arrêté a des cellules vides ; **la capacité non
  relevée** (panne de `/v1/forge` **simulée dans la page**, dite telle dans le verdict) se dit — « Capacité de la Forge non
  relevée : seul l'utilisé est affiché » — sans inventer ni capacité ni disponible. Captures `spk173-vm-*` observées à 1440 et
  390 px.

### [x] SPK-174 · Désigner l'image proposée par défaut à la création

**Demandé le 2026-11-18** par le responsable, en lisant le refus de retrait du catalogue :
« « images:debian/13 » est l'image proposée par défaut à la création. Le produit n'offre
pas encore de geste pour en désigner une autre : elle n'est donc pas retirable. » Le DAT
§33.7 notait cette limite et la laissait ouverte : `is_default` n'est posé que par le
pré-renseignement, donc l'entrée par défaut n'est retirable par personne.

- Spécification : `docs/DAT.md` **§69** · §33.5 (la présélection à la création), §33.7
  (les deux refus du retrait) · `docs/DESIGN_SYSTEM.md` §1.3, §1.4, §6.24, §9.9, §14.9 ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-53 · manuel M5 · `docs/JOURNAL.md` 2026-11-18.
- Dépend de : SPK-32 (le catalogue), SPK-92 (le retrait et ses refus).
- Portée : `PUT /v1/images/{id}/default` désigne l'entrée par défaut, atomiquement ; un
  bouton « Définir par défaut » par ligne du catalogue, sur les entrées `verified` ; le
  refus de retrait de l'entrée par défaut **dit comment s'en sortir** ; la « limite
  connue » du §33.7 disparaît.
- Hors périmètre : le relevé, l'ajout et le retrait eux-mêmes ; la création d'un Spark ;
  toute migration (`is_default` existe, son invariant se tient en transaction) ; toute
  variable d'environnement.
- DoD : preuve rouge avant correction (le refus actuel) ; tests unitaires (service et
  composant), API contre le vrai registre — y compris un refus par requête directe —, E2E
  depuis l'accueil (Forge → Images → désigner → retirer l'ancienne) ; captures observées ;
  manuel M5, DAT §33.7, README si concerné, seed et changelog à jour.

**État (2026-11-18) : livré et vérifié, `[x]`.** **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable)** — « Définir par défaut » depuis la console sur la
Forge réelle : une seule entrée par défaut côté Forge, puis l'état d'avant rétabli (`op48-preuves.mjs image`).
Prouvé : 14 tests de service et d'API contre le vrai registre
(`test_image_defaut.py` : atomicité sous panne d'audit, une seule entrée par défaut, idempotence sans écriture,
refus `missing`/`unknown`/inconnue par requête directe, journal `image.default`, pas d'alerte hors bande, retrait
de l'ancienne entrée possible ensuite) ; 12 tests de composant (bouton seulement sur une entrée vérifiée,
pastille, refus, phrase annoncée ; présélection de la création) ; parcours E2E depuis l'accueil, au clavier
(désigner → la pastille change de ligne → la création présélectionne la nouvelle entrée → le retrait de l'ancienne
n'est plus refusé pour cette raison → requêtes directes refusées → la pile est remise dans l'état du seed) ;
captures desktop et mobile observées. **Défauts trouvés par le parcours et corrigés** : l'écran de création
figeait `images:debian/13`, donc le défaut du catalogue n'avait aucun effet ; les deux boutons côte à côte
rognaient « Retirer » à 1440 px.

### [x] SPK-179 · Le domaine d'une route est un lien, ouvert dans un nouvel onglet

**Demandé le 2026-11-18** par le responsable : « dans les routes, les URL, ce serait
pratique qu'elles soient des URL cliquables, qui s'ouvrent dans un nouvel onglet. » Dans la
section *Routes* d'un Spark, le domaine d'une route est du texte : pour voir ce que la route
sert, on le recopie dans la barre d'adresse.

- Spécification : `docs/DAT.md` **§72** · §18.3, §18.3 bis (le joker) · `docs/DESIGN_SYSTEM.md`
  §1.5, §9.1, §9.2, §9.6, §10 (icônes) · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-49** · manuel M7 ·
  `docs/JOURNAL.md` 2026-11-18.
- Dépend de : SPK-47 (la section Routes), SPK-112 (le TLS d'une route).
- Portée : le domaine d'une route de la section *Routes* d'un Spark devient un lien
  `https://<domaine>/` (`http://` si la route est sans TLS), `target="_blank"` et
  `rel="noopener noreferrer"`, avec une icône « lien externe » et un texte pour lecteurs
  d'écran qui annonce le nouvel onglet. Un **joker** (`*.monapi.fr`) n'est pas un lien : il ne
  désigne pas une adresse.
- Hors périmètre : les propositions de routes (rien n'est encore servi), les noms que la
  préséance soustrait à un joker, l'inventaire DNS, les routes d'un autre Spark ; aucun
  changement d'API, de schéma ni de variable d'environnement.
- DoD : tests unitaires (schéma selon le TLS, joker, domaine invalide, échappement) ; E2E
  depuis l'accueil (Spark → Routes → lien, `target` et `rel` lus, clic qui ouvre un nouvel
  onglet sans quitter la console) ; captures observées (desktop, mobile, joker, route sans
  TLS) ; manuel M7, DAT, design system et changelog à jour.
- **État au 2026-11-29 : livré et vérifié, `[x]`** — la preuve sur la machine virtuelle l'a levé (« Preuve sur la VM »
  ci-dessous). **Vérifié d'abord, le 2026-11-18, sur la pile de développement factice (un diagnostic, DAT §28.7).** Prouvé : tests unitaires de la console verts, dont
  `spark-routes-lien.test.js` (schéma selon le TLS, joker, noms invalides et hostiles
  échappés) ; le parcours E2E « le domaine d'une route est un lien… » vert depuis l'accueil
  — `target` et `rel` lus, clic à la souris **et** Entrée au clavier ouvrent un nouvel onglet
  sans `window.opener` et sans que la console quitte sa page, joker en texte, route sans TLS
  en `http://` — réseau intercepté, aucun vrai domaine contacté ; captures observées
  (desktop, mobile, joker). Le seed n'a pas été modifié : il porte déjà une route avec TLS,
  un joker, une route sans TLS et une route non appliquée.
- **Preuve sur la VM le 2026-11-29** (épreuve `spk173-179-liste-routes`, console branchée sur la machine, depuis l'accueil) :
  le domaine d'une route **servie par le vrai Caddy** de la Forge (`temoin.banc.test`, sans TLS) est un lien `http://` avec
  `target="_blank"` et `rel="noopener noreferrer"`, l'icône décorative et le texte « s'ouvre dans un nouvel onglet » ; le
  clic à la souris **et** Entrée au clavier ouvrent un nouvel onglet sans quitter la console et sans `window.opener` ; une
  route joker déclarée par la console reste du texte. Seul le nom du banc est répondu dans la page (aucun vrai domaine
  contacté). **Pas rejoué sur la VM** : le lien `https://` d'une route avec TLS — l'émission d'un certificat y viserait Let's
  Encrypt pour un nom de banc ; le schéma selon le TLS reste prouvé par les tests unitaires et le parcours E2E. Captures
  `spk179-vm-*` observées à 1440 et 390 px.

### [~] SPK-182 · Le SLA des instantanés dans `sparkd` : prise automatique et rétention

**Demandé le 2026-11-18** par le responsable, comme « un truc important à faire » : dans
l'onglet Instantanés, un **SLA** — on y programme la **fréquence** des instantanés
automatiques (une chaîne crontab, avec un menu déroulant des fréquences courantes), le
**nommage** suit l'horodatage avec le préfixe `SLA_`, et la **rétention** se règle par
ancienneté et/ou par nombre total d'instantanés, avec **suppression automatique**.

Cette unité est le **service** : le modèle, l'analyseur crontab, le planificateur, la
rétention et l'API. L'écran est SPK-183.

- Spécification : `docs/DAT.md` **§74** · §19 (les instantanés), §19.1 (restaurer détruit les
  suivants), §19.4 (le quota) · `docs/SCHEMA.md` **§8 ter** · `docs/JOURNAL.md` 2026-11-18.
- Dépend de : SPK-13 (les instantanés), SPK-34 (la protection), SPK-15 et SPK-37 (le journal et
  l'acteur).
- Portée : migration (`sla`, `snapshot.origin`) ; l'analyseur crontab à cinq champs, maison ;
  un planificateur sur son propre fil, comme l'historien et le veilleur ; la prise, le
  rattrapage, la reprise après échec ; la rétention par âge et/ou par nombre, qui ne touche
  **que** les instantanés d'origine SLA et garde toujours le plus récent ;
  `GET`, `PUT`, `DELETE /v1/sparks/{nom}/sla` et l'aperçu de ce que la rétention supprimerait.
- **Le nom `SLA_…` est refusé aujourd'hui** : `snapshots.NAME` n'accepte que minuscules,
  chiffres et tirets. Le préfixe devient **réservé** au planificateur (§74.4), et le
  caractère `_` reste à **mesurer** sur Incus avant de le tenir (repli : `sla-…`).
- DoD : preuve rouge avant correction ; tests unitaires (analyseur, calcul de la prochaine
  prise, sélection de la rétention) ; API contre le vrai registre — y compris les refus par
  requête directe (Spark protégé, rétention absente, fréquence trop rapprochée, suppression non
  confirmée) ; une prise et une rétention réelles par le planificateur contre le doublon ;
  migration et `docs/PROD_MIGRATIONS.md` à jour.
- **État au 2026-11-18 : prouvé sur la Forge réelle spark-010 pour la prise et la rétention — reste `[~]` pour le
  rattrapage après un arrêt réel de `sparkd`.** **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable)** — SLA `*/15` sur un Spark d'essai : **le vrai planificateur a pris
  `SLA_20261118-203029`** (20:30:29, statut `ok`, taille mesurée 192 512 o), puis `…-204530`, puis `…-210000` — et au
  troisième passage **a supprimé de lui-même le plus ancien** (rétention par nombre, 2). **Incus accepte le nom `SLA_…`**
  (majuscules, souligné), vérifié aussi à la main. Prouvé en local : Prouvé : l'analyseur crontab (55 tests : formes,
  refus avec raison, « ou » du jour, bissextile, écart minimal, phrases) ; le service (50 tests,
  horloge injectée : sélection de la rétention, aperçu, confirmation, rattrapage unique, reprises,
  Spark sans cellule, provenance, acteur `sla`/`runtime`) ; l'API (23 tests, **refus par requête
  directe** : Spark protégé 423 sur chaque écriture, rétention absente, alias, fréquence trop
  rapprochée, suppression non confirmée qui nomme les instantanés, aperçu sans écriture) ; la
  migration dans les deux sens (10 tests) ; le seed (trois SLA par le vrai planificateur) ; la
  suite complète de `sparkd` verte, contrat OpenAPI régénéré. **Défaut trouvé par les tests** :
  `Planificateur.un_pas` ouvrait la connexion avant son `try`, donc une panne du registre tuait le
  fil. Décisions du rédacteur à confirmer : DAT §74.11.
- **Le rattrapage après un VRAI arrêt de `sparkd`, prouvé le 2026-12-01** (épreuve `spk182-rattrapage`, Incus réel, sans ruse d'horloge : la machine attend vraiment, 1 480 s) :
  un SLA `*/15` est programmé, `sparkd` est arrêté (service inactif, API muette), la machine attend que **deux** occurrences soient échues (19:30 et 19:45) ; pendant l'arrêt
  aucun instantané n'est pris ; au redémarrage **un seul** instantané `SLA_20261201-194609` apparaît chez Incus — pas un par occurrence manquée —, l'audit `sla.catchup` dit
  « 2 occurrence(s) échue(s) depuis 2026-12-01T19:30:00+00:00 » et nomme l'instantané, et la prochaine prise (20:00) est strictement après maintenant. L'unité n'a plus
  que la confirmation des décisions du rédacteur (DAT §74.11) et son déploiement.

### [x] SPK-183 · Le SLA des instantanés dans la console : le panneau et sa modale

Suite de SPK-182 : l'**écran**. Dans l'onglet Instantanés d'un Spark, une section « SLA des
instantanés » et la modale qui la règle.

- Spécification : `docs/DAT.md` **§74.10** · `docs/DESIGN_SYSTEM.md` §1.3, §6.9, §6.23, §6.27,
  §9, §14.6 · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-50** · manuel M9.
- Dépend de : SPK-182.
- Portée : la section (état, fréquence lisible, prochaine prise, dernière prise, rétention) ;
  la modale (menu des fréquences courantes, chaîne crontab, rétention, aperçu des
  suppressions et confirmation dans le flux) ; suspendre, reprendre, retirer ; le badge `SLA`
  dans la liste des instantanés ; le seed ; le manuel.
- DoD : tests unitaires de composant ; E2E depuis l'accueil, à la souris et au clavier ;
  captures observées (desktop, mobile, états : sans SLA, actif, suspendu, en échec, aperçu de
  suppression) ; manuel M9, seed et changelog à jour.
- **État au 2026-11-18 : livré et vérifié, `[x]`.** **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable)** — le SLA est programmé **depuis l'onglet Instantanés** sur un Spark
  d'essai, la section dit l'état réel, et la Forge l'exécute (voir SPK-182). Prouvé en local : 34 tests de composant (le menu ne stocke rien, l'engagement
  change de nom et de variante quand l'enregistrement supprimerait, un SLA illisible ne se rend pas
  comme une absence, UTC puis fuseau) ; le parcours E2E « le SLA des instantanés se programme… » vert
  depuis l'accueil — **souris et clavier** (Entrée ouvre, Échap ferme et rend le focus), chaîne refusée
  avec sa raison et engagement désactivé, aperçu qui nomme les trois suppressions **sans rien supprimer**,
  enregistrement qui supprime exactement ce qui a été montré, deux instantanés manuels intacts, suspendre,
  reprendre, annuler un retrait, refus d'un Spark protégé dit dans la modale avec la saisie conservée ;
  captures observées (desktop, mobile, chaîne refusée, aperçu de suppression, suspendu, refus) ;
  illustrations `m9-sla`, `m9-sla-apercu` et `m9-restauration-refusee` renouvelées. Sur le
  doublon la taille des instantanés est nulle (« 0 o ») ; sur la Forge réelle elle est mesurée. Décisions du rédacteur à confirmer : DAT §74.11.

### [x] SPK-184 · La santé d'un Spark dans `sparkd` : sondes HTTPS et scripts, états et alertes

**Demandé le 2026-11-18** par le responsable : un onglet « Santé » par Spark, qui exécute soit
une requête HTTPS soit un script et, **en erreur, passe par l'alerte hors bande**. Débattu avec
lui le même jour ; arbitrages : sondes depuis la Forge **vers les routes du Spark** (A) **et**
scripts **dans la cellule** (C) ; **seuil d'échecs par ligne** ; **cadence par ligne**, en
chaîne crontab, « au 5 minutes près » ; pas de type « Docker natif » — un script s'exécute dans
le Spark et peut interroger Docker lui-même.

Cette unité est le **service** : le modèle, les deux exécuteurs, le planificateur, la machine à
états, l'intégration à la notification hors bande et l'API. La paire `health.?` est SPK-185,
l'écran SPK-186.

- Spécification : `docs/DAT.md` **§75** · §47 (la notification hors bande), §18.7 (la sonde par la
  boucle locale) · `docs/SCHEMA.md` **§8 quater** · `docs/JOURNAL.md` 2026-11-18.
- Dépend de : SPK-62 (le canal hors bande — **encore `[~]`**), SPK-130 (la sonde Caddy par la
  boucle locale), SPK-43 (l'exécution dans une cellule), SPK-182 (l'analyseur crontab).
- Portée : migration (`health_check`, `health_result`) ; l'analyseur crontab généralisé à un écart
  minimal par appelant ; sonde HTTPS par la boucle locale, vers un domaine **déclaré par le Spark** ;
  script exécuté dans la cellule sous le compte de la pile ; un planificateur à pool borné ; la
  machine à états (inconnu, sain, instable, en panne, arrêté, suspendu) ; `health.down` et
  `health.up` ajoutés à la liste fermée du §47.2, avec leur exception nommée ; l'API
  (lister, poser, tester, suspendre, retirer).
- DoD : preuve rouge avant correction ; tests unitaires (machine à états, grammaire de cible,
  validation) ; API contre le vrai registre — y compris les refus par requête directe (domaine qui
  n'est pas une route du Spark, joker, Spark protégé, cadence trop rapprochée, seuil hors bornes) ;
  une sonde HTTPS et un script réels contre le doublon ; une alerte réellement émise vers un canal
  d'épreuve ; migration et `docs/PROD_MIGRATIONS.md` à jour.
- **État au 2026-11-18 : livré et vérifié, `[x]`, sur la Forge réelle spark-010 — où un défaut que les doublons cachaient a été
  trouvé et corrigé.** **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable)** — deux sondes script exécutées par la **vraie cellule** (`incus exec`) : `true` → Saine,
  `exit 2` → En panne (« code de sortie 2 (attendu 0) »), relevés planifiés toutes les 5 minutes, « Tester » sans écriture.
  **Sonde HTTPS contre le vrai Caddy et un vrai certificat** : sur une route TLS de `magiline-mcp`, « Tester » rend « HTTP 302 »
  en 70 ms (certificat vérifié, requête par la boucle locale avec SNI), puis la sonde posée relève sainement trois fois ; elle a
  ensuite été **retirée** (le Spark du locataire retrouve sa configuration : aucune sonde). **Script sous le compte rootless contre
  un vrai Docker** (amorçage rootless réel, Docker 29.10, Compose 5.8) : **défaut trouvé** — `docker ps` sortait en code 1, parce que
  `docker_mode` vit dans l'observation d'amorçage et non sur la ligne du Spark que lisait le runner : un Spark rootless jouait ses
  scripts sous `root`, sans accès à son socket. Corrigé (deux tests, rouges avant), redéployé (`c995f32`) : « Tester » réussit en
  174 ms, et le **relevé planifié suivant passe de En panne à Saine** (21:25:27). 
  Prouvé en local : Prouvé : la machine à états (pure, 5 tests) ; la validation (la
  cible ne peut viser que les routes du Spark : adresse IP, localhost, API de Caddy, route d'un autre
  Spark, joker, port, identifiants, route en clair — tous refusés avec leur raison) ; les deux
  exécuteurs ; l'alerte **réellement reçue par un serveur HTTP local** — deux messages pour sept
  relevés, jamais un par relevé ; un canal muet qui ne fait pas échouer le relevé ; la sortie d'un script
  jamais stockée ni envoyée (un secret injecté n'est retrouvé ni au registre ni sur le réseau) ;
  l'arrêt, puis le rétablissement d'une panne annoncée ; l'historique borné ; le fil à pool borné et sa
  survie à une panne du registre ; l'API (refus par requête directe : Spark protégé 423 sur chaque
  écriture et sur le test, domaine étranger 422) ; la migration dans les deux sens ; le seed. Les doublons passaient un dictionnaire où `docker_mode` avait été écrit à la main : c'est
  pourquoi ce défaut n'a été vu que sur une vraie cellule. Décisions du rédacteur à confirmer :
  DAT §75.11.

### [x] SPK-185 · La paire `health` / `health.?` : l'agent propose une sonde

Suite de SPK-184 : le fichier réel `/etc/spark/health`, régénéré depuis le registre, et sa
proposition `/etc/spark/health.?`, comme les six paires du DAT §55.

- Spécification : `docs/DAT.md` **§75.9** · §55 (le fichier `.?`), §55.3 (ce qu'une acceptation fait),
  §55.6 (qui propose, qui décide), §55.7 (ce que les fichiers disent à un agent).
- Dépend de : SPK-184, SPK-105.
- Portée : la septième paire ; la grammaire d'une ligne ; la validation côté serveur avant toute
  acceptation ; l'en-tête qui apprend la grammaire à l'agent ; le dossier et le brief.
- DoD : tests unitaires de la grammaire ; API (une proposition ne pose rien, ne retire rien, écarter
  n'est pas refuser) ; la proposition d'un script se montre avec sa commande exacte.
- **État au 2026-11-18 : livré et vérifié, `[x]`.** **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable)** — sparkd a lui-même écrit `/etc/spark/health` et
  `/etc/spark/health.?` dans la cellule ; une ligne écrite dans `health.?` apparaît dans l'onglet avec le verdict du serveur,
  **ne pose rien**, et l'acceptation pose la sonde. Prouvé en local : la septième paire (en-tête qui apprend la grammaire et le script ; fichier réel régénéré après
  chaque geste, qui dit l'état au dernier relevé sans jamais une sortie, et qu'écrire à la main ne
  change pas) ; une proposition **ne pose aucune sonde** ; l'acceptation passe par le chemin normal et
  **vide** le fichier ; une ligne refusable refuse **tout**, laisse la première **non posée** et **ne
  consomme pas** la proposition ; accepter ne retire rien et remplace par nom ; `validate` sans écriture,
  ouvert sur un Spark protégé ; le brief nomme `health.?` ; la grammaire console (15 tests : cible
  jusqu'à la fin de ligne, refus nommés, nom doublé dit, étiquette). L'écran qui montre la proposition
  avec la commande exacte d'un script, et ses refus ligne par ligne, est SPK-186 (livré).

### [x] SPK-186 · L'onglet « Santé » dans la console

Suite de SPK-184 et SPK-185 : la facette « Santé » de la fenêtre d'un Spark.

- Spécification : `docs/DAT.md` **§75.10** · `docs/DESIGN_SYSTEM.md` §1.3, §1.5, §6.9, §6.13, §6.23,
  §6.27, §9, §14.6 · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-51** · manuel.
- Dépend de : SPK-184, SPK-185.
- Portée : la liste des sondes (état, dernier relevé, latence, durée, échecs consécutifs sur seuil,
  frise des derniers résultats) ; la bannière des propositions ; la modale (HTTPS ou script, route,
  chemin, cadence avec son menu, seuil) et son bouton « Tester » ; suspendre, reprendre, retirer ;
  la mention de l'absence de canal d'alerte ; le seed ; le manuel.
- DoD : tests unitaires de composant ; E2E depuis l'accueil, à la souris et au clavier ; captures
  observées (desktop, mobile, sans sonde, sain, instable, en panne, arrêté, proposition) ; manuel,
  seed et changelog à jour.

**État (2026-11-18) : livré et vérifié, `[x]`.** **Preuve sur FORGE RÉELLE (spark-010, 2026-11-18, sur instruction du responsable)** — liste, essai, ajout, proposition relue ligne par ligne et acceptée,
sur une vraie cellule (captures `op48-spark-010-sante-*`, `-proposition*`). Un défaut d'ergonomie vu là — une sonde HTTPS sans
route recevait un refus avant toute saisie — est corrigé et épinglé par le parcours. Prouvé en local : tests de composant (`sante-view.test.js`,
`sante-import.test.js`, `spark-suggestions-sante.test.js`), parcours E2E depuis l'accueil à la souris et au clavier
(liste du seed saine / instable / en panne, Spark arrêté, proposition relue ligne par ligne, ajout partiel, essai
sans écriture, cadence refusée, suspendre / reprendre / retirer, Spark protégé), captures desktop et mobile
observées, manuel M14. Le cas « aucun canal d'alerte » est prouvé au rendu (la pile des parcours a un canal) ; sur la
Forge réelle, il disparaît dès que le canal courriel est actif.

### [x] SPK-187 · Le briefing d'un Spark dit la surveillance et les instantanés

**Demandé le 2026-11-19** par le responsable : « est-ce que le dossier pour un agent a ajouté les descriptions des nouvelles
fonctionnalités ? est-ce que le projet consigne de garder les fonctionnalités exposées aux agents à jour ? devons-nous
rattraper ? » — réponse : non, et non. Le SLA (SPK-182/183) et la santé (SPK-184 à 186) ne sont pas dans le briefing, sauf la
paire `health.?` qui s'y inscrit par construction ; aucune règle ne l'exigeait.

- Spécification : `docs/DAT.md` **§44.12** · §44.4 (un état se commande, ne se copie pas), §44.6 (un fait, jamais une
  autorisation), §44.8 (le modèle unique) · §74, §75 · `docs/AGENT_RUNBOOK.md`.
- Dépend de : SPK-60 (le briefing), SPK-185 (`health.?`), SPK-182 (le SLA).
- Portée : les clés `health` et `snapshots` du modèle ; les sections « Surveillance de ce Spark » et « Instantanés » de
  `BRIEFING.md` ; la section « 7 bis » du dossier ; la réécriture du briefing après tout geste de sonde et de SLA ; une
  rubrique du runbook agent ; la règle inscrite à `CLAUDE.md` §17 et au DAT.
- Hors périmètre : le canal d'alerte, l'image par défaut (réglages de la Forge, pas d'un agent) ; tout état de sonde.
- DoD : preuve rouge avant (le briefing actuel ne nomme ni les sondes ni le SLA) ; tests de modèle, de rendu et d'API contre
  le vrai registre ; **une cellule réelle** relue après une sonde et un SLA posés par la console ; briefing, dossier, runbook,
  DAT, changelog et manuel à jour ; la règle de `CLAUDE.md` en place.

**État (2026-11-19) : livré et vérifié, `[x]`.** **Preuve sur une cellule RÉELLE (spark-010, `b751ebf`)** : un Spark d'essai rootless,
une sonde `docker ps` et un SLA `*/15` posés **depuis la console** ; `/etc/spark/BRIEFING.md`, relu dans la cellule, nomme la
sonde, dit le compte `spark-docker` pour les scripts (lu dans l'observation d'amorçage, pas sur la ligne du Spark), la politique du
SLA en clair et les `SLA_…` gérés par la Forge ; `briefing.json` porte les clés `health` et `snapshots` sans aucun état. Le Spark
d'essai a ensuite été supprimé. Prouvé en local : 25 tests (`test_briefing_surveillance.py`,
22 rouges avant) — le modèle (limites tirées de `health.py`, compte rootless lu dans l'observation d'amorçage, définition seule
d'une sonde, politique seule du SLA, aucun état), le rendu des deux présentations (absences nommées, aucun mot du canal d'alerte,
aucune permission, section « 7 bis » sans renumérotation), l'API contre le vrai registre et **le fichier réellement poussé dans la
cellule** réécrit après chaque geste de sonde (poser, suspendre, retirer) et de SLA (programmer, suspendre, retirer), `briefing.json`
sans état ; la suite `sparkd` complète verte. Le modèle est construit à UN seul endroit (`_modele_du_spark`) : deux sites le
construisaient, et le troisième champ aurait été oublié dans l'un. Runbook agent : section H et le geste « image par défaut » en
B.1 ; manuel M6 ; règle inscrite à `CLAUDE.md`. Rien ne reste.

### [x] SPK-188 · Les onglets « SLA » et « Santé » de la Forge : le tableau de bord de la surveillance

**Demandé le 2026-11-19** par le responsable : dans la page de la Forge, deux onglets, **SLA** et **Santé**, qui regroupent
des statistiques sur ces fonctionnalités **activées sur cette Forge** et, avec un lien, **ouvrent le Spark directement sur le
bon onglet** — « un dashboard de tous les SLA et de toutes les santés déployés sur la Forge ».

- Spécification : `docs/DAT.md` **§76** · §74 (le SLA), §75 (la santé), §60 (le patron « index » : un onglet de la Forge qui
  couvre tous les Sparks et mène à l'objet) · `docs/DESIGN_SYSTEM.md` §5.2, §6.13, §6.14, §1.5, §14.5, §14.6 ·
  `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-54** · manuel M8 · `docs/SCHEMA.md` §8 ter, §8 quater (lus, non modifiés).
- Dépend de : SPK-182 à SPK-186.
- Portée : `GET /v1/forge/sla` et `GET /v1/forge/health` (lecture seule, registre seul, aucune cellule touchée) ; les routes
  `#/forge/sla` et `#/forge/sante` et leurs deux onglets ; pour chacun, des chiffres de synthèse, un tableau trié du plus
  préoccupant au plus sain, et un lien par ligne vers `#/sparks/{nom}/instantanes` ou `#/sparks/{nom}/sante` ; les Sparks sans
  SLA ou sans sonde **nommés** ; la date de la lecture et un bouton qui relit ; le seed ; le manuel.
- **Ajouté le 2026-11-19** par le responsable : sur l'onglet SLA, **un graphe de l'occupation des prises d'instantanés par
  tranches de 15 minutes sur une semaine, du lundi au dimanche** — une colonne d'un pixel par tranche — pour mieux replanifier
  les ressources et savoir quand les instantanés sont pris (DAT §76.3 bis, SPK-DS-54).
- Hors périmètre : tout geste (programmer, suspendre, retirer, ajouter une sonde) — il reste dans la fenêtre du Spark, un seul
  endroit pour décider ; tout relevé nouveau (l'onglet lit ce que les planificateurs ont écrit) ; l'historique long.
- DoD : tests unitaires de l'agrégation et du rendu ; API contre le vrai registre (agrégat exact, Spark sans cellule, aucune
  commande de script ni sortie rendue) ; E2E depuis l'accueil, à la souris et au clavier (onglet, lien, retour) ; captures
  observées (desktop, mobile, vide, problème en tête) ; contrat OpenAPI régénéré ; manuel, seed, changelog à jour.
- **État au 2026-11-19 : livré et vérifié sur la pile d'épreuve, `[x]` ; non éprouvé sur une Forge réelle** (aucun élément
  de la DoD ne l'exige : la lecture est celle du registre). Prouvé : 11 tests de la charge de semaine (672 tranches, lundi
  00:00 UTC, jour de semaine et mensuel, empilement, suspendu exclu, cinq plus chargées) ; 15 tests d'API contre le **vrai
  registre** (états exclusifs et additifs, ordre, taille cumulée inconnue ≠ zéro, sonde suspendue sortie de son état, **ni cible ni
  commande de script**, aucune écriture ni cellule touchée — Incus remplacé par un objet qui échoue au moindre appel — et seul
  `GET` accepté) ; 21 tests de rendu (liens exacts, aucun geste, états chargement/erreur/vide, nom hostile échappé, survol) ;
  la suite `sparkd` (2381) et celle de la console (1952) vertes ; contrat OpenAPI à jour. Le parcours E2E « les onglets SLA et
  Santé de la Forge… » est vert **depuis l'accueil, à la souris et au clavier** : synthèse = API, ordre, graphe de 672 pixels
  mesuré, survol, lien au clavier qui ouvre le bon Spark sur le bon onglet puis retour, *Relire* sans journal, pas de défilement
  horizontal de la page à 390 px ; captures observées (desktop et mobile des deux onglets). **Défaut vu à la capture et corrigé** :
  la synthèse répétait le mot de l'état à côté de sa pastille, et la taille cumulée des instantanés n'était pas affichée.
  Décisions du rédacteur à confirmer : DAT §76.7.

### [x] SPK-189 · L'aperçu du SLA dit le taux d'occupation de chaque prise, et recalcule un autre horaire

**Demandé le 2026-11-19** par le responsable : « lors de la création du SLA, voir le taux d'occupation du preview des 3 exécutions
planifiées, visualisé, et avec un bouton pour calculer un autre horaire (modifier heure et minutes) ».

- Spécification : `docs/DAT.md` **§74.14** · §76.3 bis (la charge de la semaine, SPK-188), §74.7 (l'aperçu est un calcul), §74.3 ·
  `docs/DESIGN_SYSTEM.md` §1.5, §6.27, §14.3, §14.6 · `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-55** · manuel M9.
- Dépend de : SPK-183 (la modale), SPK-188 (`charge_semaine`).
- Portée : `load` dans la réponse de `POST /v1/sparks/{name}/sla/preview` ; la barre de taux et sa phrase sous chaque prise ; la
  légende ; le bouton « Calculer un autre horaire » (heure et minute, UTC) qui relance l'aperçu ; le manuel.
- Hors périmètre : toute écriture ; une suggestion automatique du créneau le plus calme ; les durées de prise ; l'onglet SLA de la
  Forge (SPK-188, déjà livré).
- DoD : tests de service, d'API contre le vrai registre et de composant ; E2E depuis l'accueil, souris et clavier ; captures
  observées (desktop, mobile, collision, aucune autre prise, horaire recalculé) ; manuel et changelog à jour.

**État (2026-11-19) : livré et vérifié, `[x]`.** **Preuve sur la Forge RÉELLE (spark-010, `59133e7`)** : un SLA `0 3 * * *` posé sur un
Spark d'essai ; la modale de `magiline-mcp` (qui porte son propre SLA, posé par le responsable) lue **sans rien enregistrer** : à 02:00,
« aucune autre prise dans cette tranche » ; après « Calculer un autre horaire » à 03:00, « 1 autre prise dans cette tranche
(03:00–03:15 UTC) : essai-spk · 100 % » sur les trois prises, barres pleines ; Échap, et la politique de `magiline-mcp` est inchangée.
Prouvé en local : 14 tests de service et d'API contre le vrai
registre (`test_sla_charge_apercu.py`, 13 rouges avant : collision exacte, bornes de la tranche, deux SLA qui s'additionnent,
taux relatif au pic, jour de semaine, jour de mois, taux borné à 1, zéro sans division, SLA du Spark et suspendus exclus, aucun
écrit) ; 13 tests de composant (barre, phrase nommée, absence nommée, légende une fois, nom hostile échappé, zone repliée et
ouverte, remplacement de minute et d'heure, `*/15` devenu quotidien, bornes) ; parcours E2E depuis l'accueil, **au clavier et à la
souris** (le taux de chaque prise lu à l'écran et en largeur rendue, Entrée ouvre puis calcule sans soumettre, la chaîne réécrite,
les barres qui se vident, aucune écriture, jour de semaine gardé, bornes refusées, Échap) ; captures desktop et mobile observées.
**Défaut vu à la capture et corrigé** : la phrase d'une prise semblait collée à la date suivante.

### [x] SPK-190 · Les sondes standards : un bouton qui pose celles qui manquent

**Demandé le 2026-11-19** par le responsable, après la proposition de sondes sur les deux Forges : la surveillance du **disque**, de la
**mémoire**, de l'**usage du CPU** et des **conteneurs Docker en mauvaise santé** est « pratiquement standard » ; elle doit s'ajouter
**par défaut, d'un simple bouton, dans la page des sondes** d'un Spark, et **le bouton ajoute celles qui manquent, par leur nom**.

- Spécification : `docs/DAT.md` **§77** · §75 (la santé : états, sondes script, grammaire), §75.5 (la commande exacte se montre) ·
  `docs/DESIGN_SYSTEM.md` §1.3, §1.4, §6.13, §6.22 (une confirmation n'est pas toujours nécessaire), §6.24, §14.3, §14.4 ·
  `docs/DESIGN_SYSTEM_APP.md` **SPK-DS-56** · manuel M14.
- Dépend de : SPK-184, SPK-185, SPK-186.
- Portée : un catalogue de **quatre sondes standards** (`disque`, `memoire`, `cpu`, `docker`) dans le code de `sparkd` ; `GET` et
  `POST /v1/sparks/{nom}/health/standard` (ce qui serait ajouté / ce qui l'est : seules les sondes **absentes par leur nom**, jamais une
  existante modifiée) ; le bouton **« Ajouter les sondes standards »** dans l'onglet Santé, avec les commandes exactes sous un repli ;
  `docker` seulement sur un Spark où Docker est activé ; le seed ; le manuel ; une ligne de définition au briefing de l'agent.
- Hors périmètre : modifier ou remplacer une sonde existante ; un catalogue réglable par l'utilisateur ; des seuils par Spark (ils se
  règlent ensuite sonde par sonde) ; une sonde « standard » par image ou par pile.
- DoD : preuve rouge avant ; tests unitaires du catalogue (chaque entrée passe la validation du §75, noms distincts, commandes sous
  2000 caractères) et de la sélection ; API contre le vrai registre — y compris le **refus par requête directe** d'un Spark protégé
  (423) ; l'idempotence ; E2E depuis l'accueil (souris et clavier) ; captures observées ; **les quatre commandes jouées dans de vraies
  cellules** par « Tester » avant de tenir l'unité pour finie ; contrat OpenAPI, manuel, seed, changelog, OP-53.
- **État au 2026-11-19 : livré et vérifié, `[x]` ; le bouton lui-même n'est pas encore éprouvé sur une Forge réelle (OP-53 en attente).**
  **Preuve sur CELLULES RÉELLES** (« Tester » du produit, lecture seule) : les quatre commandes réussissent sur `crm`, `magiline-mcp` (sauf `docker`,
  voir plus bas) et `sso-p2enjoy` ; **trois témoins négatifs** (seuils poussés à l'extrême : disque, mémoire, CPU) **échouent** comme ils le doivent,
  donc les commandes mesurent vraiment quelque chose. **Défaut trouvé par cette preuve et corrigé dans la même unité** : sur `magiline-mcp`, `docker`
  échouait en code 1 parce que le registre n'avait jamais relevé son Docker rootless — le script partait sous `root` (DAT §75.5, « Mesuré à nouveau »).
  Prouvé en local : 17 tests de service et d'API contre le **vrai registre** (catalogue, sélection, idempotence, une existante jamais modifiée, borne de
  20, **Spark protégé refusé par requête directe (423) avec le vrai mot de passe**, GET sans écriture, quatre cas du compte rootless) ; 2 tests du
  briefing ; 9 tests de rendu ; la suite `sparkd` et celle de la console vertes ; deux parcours E2E depuis l'accueil, **clavier et souris** (compte du
  bouton, commandes lues avant le clic, phrase relue qui reçoit le focus, `disque` du propriétaire intacte, idempotence, `docker` indisponible sans
  Docker, refus d'un Spark protégé à l'écran **et** par requête directe) ; captures observées (desktop, mobile, sans Docker, refus). **Défaut vu à la
  capture et corrigé** : la ligne `docker` du repli cassait après son nom (les enfants d'un `li` flex). Décisions du rédacteur à confirmer : DAT §77.8.

---

## Lot 6 — Réseau entre Sparks

Quatre unités ouvertes le 2026-09-17 sur décision du responsable, dans l'ordre
qu'il a fixé : l'ingress d'abord, puis l'isolation et sa migration, puis les
réseaux privés, puis les liens privés. Étude, relevés et arbitrages dans
`docs/EXPLORATION_RESEAU_PRIVE.md` et `docs/JOURNAL.md` (2026-09-17). Contrats
au `docs/DAT.md` §56 à §59, **écrits et committés avant le code**.

### [x] SPK-108 · Un Spark joint les services publics de sa propre Forge

**Demandé par le responsable le 2026-09-17**, à partir d'un rapport de locataire :
le Spark `redaction-devis` ne joint pas le SSO servi par sa propre Forge. Le
rapport concluait à un hairpin manquant sur « le routeur » ; le relevé du jour
montre que l'adresse publique est celle de la Forge et que le paquet tombe sur
le `drop` d'`input` de SPK-55. Il n'y a rien à traduire : il y a un `accept` à
poser, borné aux ports de l'ingress.

- Spécification : `docs/DAT.md` **§56** (le fait mesuré, la décision, le
  mécanisme, ce qui reste fermé), §48.1 amendé · README, limites connues ·
  manuel M11 · `docs/PROD_MIGRATIONS.md` OP-21. **Écrite et committée avant le
  code.**
- Dépend de : SPK-55 pour la table `spark_filter` et le préflight `NET-REMONTEE`.

**Ce qui décide de l'unité :**

1. **`80` et `443` seulement**, depuis `sparkbr0` vers la Forge, avant le `drop`.
   Sans DNAT — Caddy écoute déjà sur toutes les adresses — et sans masquage :
   l'adresse de la cellule reste lisible par Caddy ;
2. **la pose devient idempotente par comparaison du fichier rendu**, plus par
   l'étiquette `user.spark.input_policy` : sans cela, une Forge déjà durcie ne
   recevrait jamais une règle nouvelle. `spark-firewall.service` est rechargé
   quand, et seulement quand, le fichier a changé ;
3. **`NET-REMONTEE` lit les règles effectives** et nomme les ports acceptés ;
   `ok` seulement pour exactement `{53, 67, 80, 443}` ; `22` accepté est un échec ;
   une Forge antérieure sans `80`/`443` est un avertissement nommé ;
4. **les ports publiés restent injoignables** depuis une cellule (§56.4) : le
   besoin n'est pas établi, et ce serait une autre unité.

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT §56, §48.1 amendé, cette unité, OP-21, journal,
   changelog. *Fait, et committé avant le code.*
2. **Rendu et pose** — `firewall.nft` rendu comme fonction pure, écrit si
   changé, service rechargé ; preuves unitaires sur le rendu et sur l'absence
   d'écriture à l'identique. *Fait le 2026-09-17 : module `pare_feu`, 8
   preuves ; `phase_foundation` et `sparkd.install` l'appellent tous deux, et
   l'installateur lit le bridge dans `sparkd.env` (2 preuves) ; le fichier
   rendu validé en `nft -c` sur la Forge.*
3. **Préflight** — `NET-REMONTEE` sur les règles effectives, quatre relevés
   fixés : conforme, trop ouvert, antérieur, illisible. *Fait : 9 preuves, dont
   le relevé réel de la Forge du 2026-09-17 ; l'étiquette seule rend INCONNU.
   Suite `sparkd` complète : 1412 vertes.*
4. **Forge réelle** — OP-21 joué par la mise à jour du paquet ; preuve depuis
   le terminal du Spark par la console ; captures ; README et limite connue.
   *Fait le 2026-09-17 : build `0.post1.dev841+g90fc7262d` déployée à 20:34Z,
   table effective en `{53, 80, 443}`, préflight 14 verts avec `NET-REMONTEE`
   qui nomme les ensembles. Preuve par le parcours canonique
   (`e2e/forge-reelle/spk108-ingress.mjs`) depuis `redaction-devis` : la
   découverte OIDC répond `404` — ce SSO ne la sert pas à ce chemin —, la
   racine `302`, certificat vérifié ; `nc 10.77.0.1 22` échoue. Captures
   `spk108-terminal-sso-joint`, `-mobile` et `spk108-terminal-22-ferme`
   observées. OP-19 s'est révélé APPLIQUÉ depuis le 2026-09-14T18:40Z : le
   contrat le disait en attente, corrigé. Manuel M11 écrit ; limite connue
   retirée du README.*

- **Clos le 2026-09-17.** Suite `sparkd` : 1412 preuves vertes après
  synchronisation. Ce que la preuve a appris : une session de terminal survit
  à la navigation (SPK-95), donc une preuve interrompue en laisse une derrière
  elle — le script ferme une session résiduelle avant d'en ouvrir une, comme un
  exploitant. Sur le format mobile, le widget « Sparks & conteneurs » recouvre
  deux lignes de la grille : un trait de SPK-75, antérieur, sans effet sur la
  preuve — noté, non traité ici.

- Ce que l'unité ne doit PAS casser : le §48.1 sur `22`, `9876` et `2019` ; le
  DNS et la sortie des Sparks ; la persistance par `spark-firewall.service` ;
  l'idempotence d'une installation rejouée.
- DoD : une preuve montre le rendu attendu ; une preuve montre qu'un fichier
  identique n'est ni réécrit ni rechargé, et qu'un fichier différent l'est ;
  quatre preuves de `NET-REMONTEE` ; sur la Forge, `curl` en `200` depuis le
  terminal d'un Spark et `22` refusé, captures observées ; OP-21 basculé dans la
  baseline ; documentation complète ; `@spec` / `@verifies` posés.

### [x] SPK-109 · Chaque Spark est isolé du réseau des autres

**Demandé par le responsable le 2026-09-17** : « chaque Spark isolé du réseau
des autres, autrement dit ils ne peuvent pas se parler même s'ils connaissent
l'IP privée de l'autre ». Le relevé du jour : bridge partagé, ports `isolated
off`, aucune clé `security.*` sur les `eth0`, `br_netfilter` absent — les
cellules s'échangent leurs trames en couche 2.

- Spécification : `docs/DAT.md` **§57** (les deux étages, la migration du parc,
  `NET-ISOLATION`, les mesures dues) · README, limites connues · manuel M11 ·
  `docs/PROD_MIGRATIONS.md` OP-22. **Écrite et committée avant le code.**
- Dépend de : SPK-108 pour le mécanisme de pose par comparaison ; SPK-55.

**Ce qui décide de l'unité :**

1. **`security.port_isolation` et `security.ipv4_filtering` sur l'`eth0` de
   tout Spark**, rendues par `translate.py` — l'isolation est la règle du
   produit, pas une donnée du registre ;
2. **une chaîne `forward` dans `spark_filter`** ferme le détour par la
   passerelle ; deux étages parce qu'aucun ne couvre l'autre ;
3. **l'état se lit dans Incus**, jamais dans une étiquette : « isolé » / « non
   encore isolé » au dossier, `NET-ISOLATION` au préflight ;
4. **la migration est une opération explicite sur tout le parc**, après un
   relevé des flux fait dans les cellules par `ss -tn` ; un Spark protégé la
   refuse et reste visiblement non isolé ;
5. **trois mesures avant d'implémenter**, sur des cellules d'essai, réversibles :
   l'application à chaud, la survie du `drop` en `forward`, l'anti-usurpation.

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT §57, cette unité, OP-22, journal, changelog.
   *Fait, et committé avant le code.*
2. **Mesures** — les trois du §57.5, consignées au journal avec commandes et
   résultats ; si l'une infirme la conception, retour à l'arbitrage avant tout
   code. *Fait le 2026-09-17, les trois réponses sont oui : isolation de port
   à chaud, `drop` en `forward` qui survit à l'`accept` d'Incus, anti-usurpation
   à chaud. Cellules d'essai `essai-a`/`essai-b` créées par le produit ;
   `scripts/mesures-spk109.sh`.*
3. **Rendu et pose** — les clés dans `translate.py`, la chaîne dans
   `firewall.nft`, preuves unitaires par témoin. *Fait le 2026-09-17 :
   `translate` rend les deux clés pour tout Spark ; `pare_feu` rend la chaîne
   `forward` ; le pilote gagne `update_device_config`, réel et factice.*
4. **État et geste** — l'état au dossier, *Isoler le parc* côté Forge avec audit
   par Spark et refus du protégé ; `NET-ISOLATION` ; preuves API et E2E ;
   captures ; SPK-DS si un composant naît. *Fait : module `isolation` et trois
   routes (9 preuves d'API) ; `NET-ISOLATION` (5 preuves) ; section de la
   Forge et section *Réseau* du dossier (6 preuves de composant, SPK-DS-29) ;
   seed avec « boutique » non encore isolée ; parcours E2E `isolation-du-parc`
   vert, 5 captures observées aux deux formats ; manuel M8 et M11. Suite
   `sparkd` : 1430 vertes ; console : 1401 vertes, la preuve de classes CSS
   toujours rouge sur ses quatre classes antérieures.*
5. **Forge réelle** — relevé `ss` dans les deux cellules, OP-22 joué sur
   instruction, preuve depuis les terminaux : `A` ne joint pas `B`, résout, sort,
   joint l'ingress ; manuel M11 ; la limite connue retirée. *Fait : relevé
   (zéro flux) ; mise à jour le 2026-09-17 (build `eb7586543`), chaîne
   `forward` posée ; rattrapage joué le 2026-09-18 sur feu vert, par la console
   (`e2e/forge-reelle/spk109-isolation.mjs`, `make forge-reelle`) : « 3
   cellules isolées : essai-b, redaction-devis, sso-p2enjoy. 1 l'était déjà » ;
   `bridge` → 4 × `isolated on`, préflight 15 verts, trois `spark.isolate ok`
   au journal ; depuis le terminal de `redaction-devis`, le SSO voisin est
   injoignable en TCP et en ICMP, passerelle, DNS, Internet (200) et ingress
   (302) intacts. Six captures observées. Limite connue retirée du README.*

- **Clos le 2026-09-18.** Ce que le responsable a corrigé en chemin : le geste
  se lisait comme un choix ; la section dit désormais « cellules créées avant
  la règle » et « Les isoler maintenant », et disparaît quand il n'en reste
  aucune. Les cellules d'essai `essai-a`/`essai-b` sont restées en place pour
  les mesures et les preuves de SPK-110 et SPK-111, puis ont été supprimées par
  le produit le 2026-09-18, le lot clos.

- **Ce que la preuve E2E a coûté, et ce qu'elle a appris** (2026-09-17) : trois
  OOM du poste avant de comprendre qu'un `assert.equal(await page.$(…), null)`
  fautif faisait inspecter à Node le graphe entier du client Playwright. Le
  harnais est désormais plafonné (`docs/DAT.md` §29.8 bis, `CLAUDE.md`
  §15 bis), le verrou refuse une épave dont la pile survit, et les assertions
  du parcours portent sur des booléens calculés dans la page.

- Ce que l'unité ne doit PAS casser : DNS, DHCP, NAT, ingress (SPK-108) et
  rebond SSH de chaque Spark ; le sens Forge → Spark (`ct state established`
  en tête) ; les Sparks protégés.
- DoD : trois mesures consignées ; preuves unitaires du rendu ; preuve API que
  l'application pousse les clés et que le geste refuse le protégé en le
  nommant ; parcours E2E de l'état et du geste, captures observées ; sur la
  Forge, `A` ne joint pas `B` depuis le terminal et tout le reste tient ;
  OP-22 dans la baseline ; documentation complète ; `@spec` / `@verifies`
  posés.

### [x] SPK-110 · Réseaux privés : un commutateur de la Forge auquel on attache des Sparks

**Demandé par le responsable le 2026-09-17** : « on devrait pouvoir créer des
VPN sur la Forge et y attacher des Sparks si on veut créer des mini-switchs de
Sparks interconnectés ». Le produit dit *réseau privé* : un commutateur interne
à la Forge, de couche 2, sans tunnel ni chiffrement.

- Spécification : `docs/DAT.md` **§58** (l'objet, le modèle, le mécanisme, les
  gestes, la console, ce que le locataire voit) · `docs/SCHEMA.md` §6 ter à
  l'écriture de la migration `018` · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-30 ·
  manuel, chapitre M13 *Relier des Sparks entre eux* · `docs/PROD_MIGRATIONS.md`
  OP-23. **Écrite et committée avant le code.**
- Dépend de : SPK-109 — un réseau privé rouvre ce que l'isolation ferme, et n'a
  pas de sens avant.

**Ce qui décide de l'unité :**

1. **un réseau géré d'Incus par réseau privé**, `ipv4.nat=false`, sans IPv6, avec
   son résolveur ; **un device NIC par adhésion**, `spn<n>` sur la Forge comme
   dans la cellule, sans isolation de port et sans plafond de débit — décisions
   du responsable ;
2. **le registre attribue le sous-réseau et les adresses**, pool
   `10.78.0.0/16` en `/24`, champ du plan d'installation `privatePoolCidr`
   persisté dans `host` — jamais une variable d'environnement ;
3. **`spark_filter` couvre `spn*`** : rien n'est routé depuis ni vers un réseau
   privé ; la porte du §48.1 ne se rouvre pas par lui ;
4. **supprimer un réseau habité est refusé**, en nommant ce qui reste ; un
   Spark protégé refuse l'attachement ;
5. **les membres se joignent par nom**, promis après vérification sur la Forge.

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT §58, cette unité, journal, changelog. *Fait,
   et committé avant le code.*
2. **Mesure** — les noms entre membres, sur deux cellules d'essai ; consignée.
3. **Registre** — migration `018`, attribution des sous-réseaux et des adresses,
   SCHEMA §6 ter, opération de déploiement ; preuves unitaires et API. *Fait le
   2026-09-18 : `reseaux.py`, `test_reseaux.py`, OP-23.*
4. **Rendu et gestes** — réseau Incus, device, `firewall.nft` ; `/v1/networks`
   et ses membres, refus nommés, audit ; pilote factice éprouvé. *Fait le
   2026-09-18 ; le drop-in networkd posé dans la cellule, et l'adhésion qui dit
   quand elle n'a pas pu l'être (§58.6).*
5. **Console** — catalogue de la Forge, section *Réseau* du dossier ; SPK-DS-30 ;
   E2E et captures ; seed à deux membres et un Spark hors réseau. *Fait le
   2026-09-18 : parcours « relier des Sparks », douze captures observées ; le
   refus de suppression journalisé, que l'épreuve a réclamé.*
6. **Forge réelle** — `A` joint `B` par nom, `C` non ; ni Internet ni `sparkbr0`
   par `spn<n>` ; manuel. *Fait le 2026-09-18 : manuel M13 illustré par le
   harnais ; déployé (OP-23, build `4e2b295a0`) ; preuve jouée par la console
   (`e2e/forge-reelle/spk110-reseau-prive.mjs`, `make forge-reelle`) — voir
   ci-dessous.*

- **Clos le 2026-09-18.** Sur la Forge, depuis la console : réseau `essai` créé
  sur `10.78.1.0/24` (`spn1`) ; `essai-a` attachée en marche (`.16`), `essai-b`
  attachée **arrêtée** (`.17`, « cellule arrêtée : configuration posée, prise
  au démarrage ») puis démarrée par le produit ; sa clé accordée par l'onglet
  Clés, le terminal d'`essai-a` dit : `spn1` porte `10.78.1.16/24`,
  `essai-b.essai` résout en `10.78.1.17`, `ping` par nom et par adresse joint,
  le `sshd` de la Forge sur `10.78.1.1:22` est refusé, Internet par `spn1` ne
  répond pas, Internet par `eth0` répond `200`, la passerelle est jointe ;
  `essai-b` détachée, `10.78.1.17` ne répond plus ; tout défait, catalogue à
  « 0 attribués sur 255 », plus de bridge `spn1`, journal `network.create`,
  `attach` ×2, `detach` ×2, `delete` en `ok`, préflight 15 verts. Trois
  échecs en chemin, tous instructifs : `/etc/os-release` est un lien et Incus
  rend sa cible (corrigé, doublon aligné) ; le `known_hosts` du poste gardait
  la clé d'une cellule recréée (retirée à la main) ; le terminal d'une cellule
  d'essai exige la clé du poste, accordée par l'onglet Clés (le script le fait
  par ce chemin). Six captures de Forge réelle observées, douze du doublon.

- Ce que l'unité ne doit PAS casser : l'isolation de SPK-109 hors des réseaux ;
  la régénération entière des devices (§39.4) ; l'`eth0` et ses quotas.
- DoD : mesure des noms consignée ; migration avec `down` ; preuves unitaires du
  rendu et de l'attribution, épuisement compris ; preuves API des refus, des
  cascades et du protégé ; parcours E2E complet, captures aux deux formats ;
  preuve sur la Forge depuis les terminaux ; seed ; SCHEMA, DAT, design system,
  manuel, README à jour ; `@spec` / `@verifies` posés.

### [x] SPK-111 · Liens privés : un port d'un Spark publié dans un réseau privé

**Demandé par le responsable le 2026-09-17** : « attacher ce port de ce Spark au
network de cet autre Spark, ainsi ce dernier peut joindre seulement celui-ci
mais pas les autres du network du premier — une sorte de private link ». Le
produit dit *lien privé*, et le modélise comme **un port publié dont la portée
n'est pas Internet** : un objet de moins, l'unicité par portée.

- Spécification : `docs/DAT.md` **§59** (la portée, le modèle, `nat=true` et la
  règle `ct status dnat`, les gestes), §39.2 précisé · `docs/SCHEMA.md` §6 bis
  complété à la migration `019` · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-30 ·
  manuel, même chapitre que SPK-110 · `docs/PROD_MIGRATIONS.md`. **Écrite et
  committée avant le code.**
- Dépend de : SPK-110 pour la portée ; SPK-109 pour la chaîne `forward`.

**Ce qui décide de l'unité :**

1. **la portée est toujours un réseau**, un réseau à un seul membre étant
   valide ; le Spark qui expose n'est pas membre ;
2. **un device `proxy` en `nat=true`**, écoute sur la passerelle du réseau ; une
   seule règle statique, `ct status dnat accept` ; **le Spark exposé voit
   l'adresse du membre** — décision du responsable ;
3. **`UNIQUE (scope, public_port)`** remplace l'unicité sur la machine ; les
   ports réservés le sont dans toute portée, plus `53` et `67` ;
4. **le geste *Publier un port* gagne un choix de portée** et donne l'adresse à
   employer ; la facette *Réseau* liste l'exposé et le consommable ;
5. **une mesure avant d'implémenter** : `nat=true` sur un bridge privé,
   `ct status dnat` en `forward`, l'adresse source lue côté exposé.

**Portée, et découpage persisté :**

1. **Documentation seule** — DAT §59, §39.2 précisé, cette unité, journal,
   changelog. *Fait, et committé avant le code.*
2. **Mesure** — celle du §59.6, sur cellules d'essai ; consignée. *Fait le
   2026-09-18 : `scripts/mesures-spk111.sh`, les cinq réponses sont oui
   (`docs/DAT.md` §59.6, `docs/JOURNAL.md`).*
3. **Registre** — migration `019`, unicité par portée, SCHEMA §6 bis ;
   opération de déploiement. *Fait le 2026-09-18 : deux colonnes, `scope` pour
   l'unicité et `network_id` pour le `RESTRICT` ; OP-24.*
4. **Rendu et gestes** — le device, la règle, `/v1/networks/{name}/links`,
   `scope` sur `/v1/ports` ; refus nommés ; audit avec portée ; pilote factice.
   *Fait le 2026-09-18 : `lnk-<interface>-<port>` en `nat=true`, `ct status
   dnat accept` rendu et éprouvé à sa place ; les deux pilotes remplacent
   `pub-*` et `lnk-*` ensemble ; le refus de supprimer un réseau porteur nomme
   membres et liens.*
5. **Console** — choix de portée, adresse donnée, facette ; SPK-DS-30 ; E2E,
   captures ; seed avec un lien et un port laissé hors lien. *Fait le
   2026-09-18 : parcours « relier un port », sept captures observées ; seed :
   le Postgres de `postgres-dedie` dans `backoffice`, et `15432` sur
   Internet.*
6. **Forge réelle** — `B` joint `<passerelle>:<port>` ; pas un autre port de
   `A`, pas son `eth0` ; `A` lit l'adresse de `B` ; manuel. *Fait le
   2026-09-18 : déployé (OP-24, build `37eafe5ca`), preuve jouée par la console
   (`e2e/forge-reelle/spk111-lien-prive.mjs`) — voir ci-dessous.*

- **Clos le 2026-09-18.** Sur la Forge, depuis la console : réseau `essai`
  créé, `essai-b` attachée (`10.78.1.16`), `essai-a` hors du réseau ; un
  service lancé dans `essai-a` par son terminal ; son port `8080` publié dans
  `essai` depuis l'onglet Routes, portée choisie dans la modale — la ligne dit
  « ses membres le joignent en 10.78.1.1:8080 » ; depuis le terminal
  d'`essai-b`, `10.78.1.1:8080` répond `200`, `10.78.1.1:8081` est fermé,
  `10.77.0.18:8080` (l'`eth0` d'`essai-a`) est fermé, `10.78.1.1:22` est fermé ;
  depuis le terminal d'`essai-a`, le service a lu **`10.78.1.16`**, l'adresse du
  membre ; lien retiré, membre détaché, réseau supprimé, Forge relue vide,
  journal `port.publish` et `port.withdraw` avec leur portée. Le chemin du
  terminal a coûté trois passes : une Entrée perdue dans une frappe de
  plusieurs lignes, puis un marqueur lu dans l'écho de la commande avant son
  résultat — le script frappe désormais une commande à la fois, attend son
  propre rendu, et garde ses marqueurs hors de l'écho. Quatre captures de
  Forge réelle observées, sept du doublon.

- Ce que l'unité ne doit PAS casser : les ports publiés d'aujourd'hui — `scope`
  absent vaut Internet, `DELETE /v1/ports/{port}` inchangé ; le refus de
  supprimer un réseau porteur (§58.4) ; l'isolation de SPK-109.
- DoD : mesure consignée ; migration avec `down` ; preuves unitaires de
  l'unicité par portée, des ports réservés, du rendu du device et de la chaîne
  assemblée ; preuves API des refus et de la compatibilité ; parcours E2E,
  captures ; preuve sur la Forge depuis le terminal de `B` ; seed ; SCHEMA, DAT,
  design system, manuel à jour ; `@spec` / `@verifies` posés.

---

## Lot 7 — La console hébergée derrière le SSO du domaine

Neuf unités ouvertes le 2026-09-26 sur décision du responsable, au terme de six
séries de questions consignées au journal du même jour. Contrat au
`docs/DAT.md` **§64**, qui porte les décisions, leurs motifs, l'architecture,
ce qui reste à mesurer et l'ordre de livraison ; **écrit et committé avant le
code**. L'ordre ci-dessous est celui du §64.7, et il n'est pas indifférent :
chaque unité dépend de la précédente.

**Dépendance hors de ce dépôt** — dans `P2Enjoy/lelabs-sso`, selon ses propres
règles et son backlog : un second facteur (WebAuthn ou TOTP) obligatoire pour le
rôle `admin`, un niveau `acr` publié dans le jeton, des comptes et un client de
développement pour la console Spark. À livrer et déployer **avant** que `sparkd`
n'exige le second facteur (SPK-120 sur la Forge de validation).

### [~] SPK-119 · Un compte par usage sur la Forge, et le préflight qui le garde

- Spécification : `docs/DAT.md` **§46.7** (mesuré), §64.2, §64.3 point 9 ·
  `docs/PROD_MIGRATIONS.md` OP-10.
- **Mesure faite le 2026-09-26**, avant tout code (§46.7) : sur un banc Ubuntu
  26.04 / OpenSSH 10.2p1, c'est `permitopen` — et lui seul — qui refuse une
  redirection vers une socket UNIX ; `restrict,port-forwarding` ne la ferme pas,
  et atteint la socket d'Incus, donc Incus en `root`. `AllowStreamLocalForwarding
  no` la ferme quelle que soit la ligne, sans casser tunnel ni rebond. La crainte
  qui avait suspendu OP-10 est **infirmée** ; OP-10 a repris, avec ce réglage.
- Portée : le modèle de comptes de la Forge — un compte de **rebond** (`Match
  User` : `PermitOpen *:22`, `AllowStreamLocalForwarding no`, ni TTY ni commande)
  et un compte de **secours** (redirection vers socket ouverte, donc sans
  `permitopen` — §46.7.2) ; le script qui produit cette configuration, comme
  `cle-restreinte.sh` produit sa ligne ; un contrôle de préflight qui lit la
  configuration **effective** (`sshd -T`, fragments compris) et refuse une Forge
  dont un compte a dérivé.
- DoD : les cas du §46.7 rejoués **par compte** sur un banc, et consignés ;
  preuves du script ; contrôle de préflight prouvé en échec et en succès ; OP-10
  et le README à jour ; `@spec` / `@verifies`.
- **Décidé et mesuré le 2026-11-28** (`docs/DAT.md` §46.8) : les comptes sont `spark-rebond` et `spark-secours` ; le secours
  exige `AllowTcpForwarding local` ET `AllowStreamLocalForwarding local`, sans `PermitOpen` — fermer son TCP ferme aussi sa socket ;
  le contrôle `SSH-COMPTES` lit `sshd -T -C user=…` (sans `-C`, aucun `Match` n'est évalué) ; un compte absent n'est pas un échec
  tant que SPK-120 ne l'exige pas. Livrables : `scripts/comptes-forge.sh` (rend le fragment, n'écrit rien), le contrôle, le banc
  `scripts/mesures-spk119.sh` sur Ubuntu 26.04 / OpenSSH 10.2p1.
- **Vérifié le 2026-11-28, hors Forge** : 30 preuves (`tests/test_preflight_comptes.py`, rouges avant le code : les quatre issues du
  contrôle, chaque écart nommé, secours trop fermé = échec, sshd muet = inconnu, le fragment du script égal à ce que le contrôle attend,
  noms invalides refusés, le script n'écrit rien) ; la série du préflight 130 sur 130 ; **banc `scripts/mesures-spk119.sh` vert sur un
  vrai `sshd` Ubuntu 26.04** (rebond et secours rejoués avec une clé nue, rebond réel par `ssh -W`, portée du `Match`, dérives réelles
  attrapées). **Reste `[~]`** : la preuve sur une Forge réelle (OP-10 geste 4, sur instruction du responsable) ; SPK-120 rendra l'absence
  de ces comptes bloquante.

### [ ] SPK-126 · Le SSO épinglé en développement et en E2E

- Spécification : `docs/DAT.md` §64.3 point 11, §64.5, §28.1 (l'écart qui tombe).
- Dépend de : l'unité de `lelabs-sso` (comptes et client de développement).
- Portée : un fichier du dépôt nomme `lelabs-sso` et le commit attendu ;
  `make bootstrap` le récupère par SSH dans un dossier ignoré ; la pile de
  développement et le harnais E2E lancent la pile de développement du SSO (vrai
  Keycloak) ; connexion réelle dans les parcours, TOTP calculé, authentificateur
  WebAuthn virtuel ; README et §28 mis à jour (Docker requis).
- DoD : un parcours E2E se connecte au vrai Keycloak avec chacun des deux
  facteurs ; la révision épinglée est vérifiée à l'amorçage ; la campagne tient
  sous la borne de 8 Go ; aucune variable non documentée.

### [ ] SPK-120 · `sparkd` authentifie : trois entrées, l'identité vérifiée au journal

- Spécification : `docs/DAT.md` §64.3 points 1 à 6, **§64.4** · `docs/SCHEMA.md`
  (réglages du SSO au registre) · `docs/PROD_MIGRATIONS.md`.
- Dépend de : SPK-119, SPK-126, et le second facteur livré dans `lelabs-sso`.
- Portée : socket de la console (jeton exigé : signature, émetteur, client
  accepté, rôle `admin`, niveau second facteur, échéance ; chaque refus nomme sa
  cause) ; socket de secours (groupe, `SO_PEERCRED`, classe `secours`, alerte hors
  bande à chaque écriture) ; TCP réduit à la santé ; réglages du SSO au registre,
  écrits par le secours seulement ; **la console locale passe au secours dans la
  même unité**.
- DoD : preuves de chaque refus avec des jetons signés localement ; preuves des
  trois entrées ; parcours E2E avec le vrai Keycloak ; l'alerte du secours reçue ;
  migration avec retour arrière ; aucune route non authentifiée hors santé.

### [ ] SPK-121 · Le drapeau infrastructure, et le mot de passe de protection réinitialisé par le secours

- Spécification : `docs/DAT.md` §64.3 point 7 · §35 (qu'il supplante) ·
  `docs/SCHEMA.md` · `docs/DESIGN_SYSTEM_APP.md`.
- Dépend de : SPK-120.
- Portée : le drapeau, posé et retiré par le secours seulement ; tout geste que la
  protection bloquerait est refusé depuis la console hébergée, sans mot de passe
  qui passe outre ; le secours change un mot de passe de protection ; l'écran le
  dit.
- DoD : preuves directes (refus par la socket de la console, acceptation par
  celle du secours) ; parcours E2E ; captures ; manuel.

### [ ] SPK-124 · La console en mode hébergé

- Spécification : `docs/DAT.md` §64.3 points 1, 3, 5, §64.4 · §22 (à amender) ·
  §63 (la garde, en mode hébergé) · `docs/DESIGN_SYSTEM_APP.md` · manuel M3.
- Dépend de : SPK-120, SPK-121.
- Portée : connexion par le SSO (flux « code » + PKCE, client confidentiel,
  session en cookie `httpOnly`) ; transport par la socket remise par Incus ;
  Forge figée ; écrans du secours absents ; pages de refus (sans rôle,
  `verified` sans `admin`, sans second facteur) ; paquet Compose
  `deploy/console/` et son `.env.example` commenté ; secrets de la cellule.
- DoD : preuves unitaires et de route ; parcours E2E de connexion et de refus ;
  vérification visuelle en utilisateur ; design system et manuel.

### [ ] SPK-123 · Le terminal et Docker par `sparkd`

- Spécification : `docs/DAT.md` §64.3 point 8 · §37 (à amender).
- Dépend de : SPK-124.
- Portée : `exec` interactif d'Incus avec pseudo-terminal, dans les comptes
  `root` et `spark-docker` ; les gestes Docker ; journalisés sous l'identité SSO ;
  la console hébergée garde le protocole de flux et de saisie existant ; la
  console locale garde ses chemins SSH de secours.
- DoD : preuves ; parcours E2E (ouvrir, écrire, fermer ; un geste Docker) ;
  vérification visuelle.

### [ ] SPK-122 · Les clés des admins : dépôt, échéance, rebond

- Spécification : `docs/DAT.md` §64.3 point 9 · §17 (le registre des clés).
- Dépend de : SPK-119, SPK-124.
- Portée : dépôt depuis la console hébergée ; propriétaire (le `sub` du jeton) ;
  échéance de 7 jours renouvelée à chaque connexion avec `admin` et second
  facteur ; `authorized_keys` du compte de rebond et des cellules régénérés par
  `sparkd`, réconciliation périodique ; révocation par tout admin ; alertes.
- DoD : preuves (échéance, renouvellement, révocation, régénération) ; parcours
  E2E : déposer, rebondir par `ssh -J`, retirer le rôle, constater l'échéance.

### [ ] SPK-125 · Installer la console hébergée, et la mettre à jour avec la Forge

- Spécification : `docs/DAT.md` §64.3 points 7 et 10 · §40.6, §50 (à amender).
- Dépend de : SPK-122.
- Portée : un geste guidé de la console locale — créer le Spark, poser le
  drapeau, la route, déployer la build, composer la déclaration du client à
  coller dans l'interface du SSO, recevoir le secret, vérifier (client connu,
  connexion d'essai) avant d'activer ; la mise à jour de la Forge met à jour la
  console, avec un retour arrière commun.
- DoD : parcours E2E du geste entier contre le SSO de développement ; retour
  arrière prouvé ; manuel.

### [ ] SPK-127 · Le parcours officiel, et la bascule de la Forge de validation

- Spécification : `docs/DAT.md` §64.3 point 11, §64.7 · README ·
  `docs/AGENT_RUNBOOK.md` · `docs/PROD_MIGRATIONS.md` · manuel M3, M11.
- Dépend de : toutes les unités du lot.
- Portée : le parcours officiel au README — `cloud-init` → `sparkd` → le SSO par
  la console locale → la console hébergée → le client déclaré dans l'interface du
  SSO → la vérification ; les opérations ordonnées pour la Forge de validation,
  chacune avec seconde session ouverte et retour arrière écrit.
- DoD : la Forge de validation administrée par `https://forge.lelabs.tech`, par un
  admin avec second facteur ; le secours éprouvé ; OP-10 remplacée.

---

## Lot 8 — Commander une Forge sans rien éditer à la main

Deux unités ouvertes le 2026-11-10 sur demande du responsable, à partir d'un
constat fait en commandant une machine neuve (journal du jour) : le schéma de
partitionnement du README était celui du Dell R320 et pas celui de la machine
commandée ; le gabarit `user-data.yaml`, collé tel quel, posait une amorce
**vide** ; l'amorce supposait un pool que le schéma ne livre pas. Contrat au
`docs/DAT.md` §66, **écrit et committé avant le code**.

### [x] SPK-158 · Une commande produit le schéma de partitionnement et le cloud-init complets d'une Forge

**Demandé par le responsable le 2026-11-10** : « une commande qui output le json de
format et le cloud init complet prêt à copier-coller, renseignée dans le README en
lien et en place des textes bruts ».

- Spécification : `docs/DAT.md` **§66.1 à §66.5**, §8.5, §8.6 · `README.md`
  (« Obtenir d'emblée une machine partitionnée ») · `scripts/README.md` ·
  `docs/AGENT_RUNBOOK.md` §A · manuel M2.
- Dépend de : SPK-159 (l'amorce dont le cloud-init porte le texte), SPK-28 (le
  schéma de partitionnement), SPK-73 (l'amorce).
- Portée :
  1. `scripts/preparer-forge.py`, bibliothèque standard seule : `partitionnement`
     et `cloud-init`, qui lisent le **schéma par défaut de l'offre** (`--defaut`) ;
  2. la règle de dérivation du §66.3 : tout est conservé, la partition `root` est
     bornée, une partition `data` prend le reste, sur chaque disque ;
  3. le cloud-init embarque `spark-amorce.sh` et `creer-pool.sh` **octet pour
     octet**, et lance l'amorce avec ses arguments nommés ;
  4. le README, le runbook et le manuel nomment la commande et ne portent plus
     ni JSON ni YAML ; `deploy/cloud-init/user-data.yaml` est supprimé ;
  5. le banc `make forge-vm` monte sa Forge avec le cloud-init **que la commande
     produit** ;
  6. *(ajouté le 2026-11-16, sur demande du responsable)* les schémas par défaut
     des offres relevées — `EM-L101X-SATA`, `EM-B311X-SATA` — sont versionnés sous
     `deploy/cloud-init/offres/`, et les preuves dérivent chacun d'eux (DAT §66.7) ;
  7. *(décisions du 2026-11-16, corrigées le 2026-11-17)* le schéma produit **déclare le
     pool ZFS** comme le schéma éprouvé de `spark-experiment` (partition `data`, section
     `zfs` : miroir `spark`, `ashift=12`), qu'une preuve exige de reproduire octet pour
     octet ; `--sans-zfs` pour l'ancien comportement ; chaque offre
     connue a son **JSON de partition versionné** sous `deploy/cloud-init/offres/forge/`,
     tenu à jour par une preuve, et son **cloud-init se produit à la demande par son
     nom** (`--offre`) — il n'est jamais versionné, parce qu'il embarque l'amorce qui
     évolue (DAT §66.8) ;
  8. *(2026-11-16, après le refus « UserData: greater than max » de l'hébergeur sur
     19 431 octets)* le cloud-init est **léger par défaut** : il télécharge les deux
     scripts à un commit épinglé et vérifie leur sha256, environ 1,5 Ko ; `--embarquer`
     garde l'ancien mode, **sans les lignes de commentaire des scripts** (suggestion du
     responsable : 19,7 Ko → 11,4 Ko, 6,8 Ko avec `--compresser`) (DAT §66.9) ;
  9. *(décision du responsable du 2026-11-18)* **qui crée le pool se décide par offre** :
     chaque offre versionnée porte `hebergeur` (le schéma déclare le pool) ou `amorce`
     (aucun pool déclaré, l'amorce le crée) ; EM-B311X-SATA est `amorce`, et son JSON
     de partition versionné est celui sans pool déclaré ; une offre versionnée sans
     cette donnée est refusée (DAT §66.8, décision 3).
- Aucune migration, aucune variable d'environnement, aucune opération de
  production.
- DoD : preuves unitaires (dérivation, refus, NVMe, UEFI, YAML relu, contenu
  embarqué identique aux sources) ; preuve E2E de la commande lancée comme un
  utilisateur, sur le schéma par défaut relevé le 2026-11-10 ; banc de redémarrage
  vert sur le cloud-init produit ; README, DAT §8.2 et §8.6, runbook, manuel,
  `scripts/README.md`, changelog à jour ; `@spec` / `@verifies`.
- **L'acceptation par l'hébergeur**, condition posée ici avant le code, est **établie**
  le 2026-11-18 sur la première machine livrée (voir plus bas).
- **Codé le 2026-11-10**, dans le même changement que SPK-159 : le gabarit
  `user-data.yaml` ne pouvait pas survivre entre les deux sans documenter un état
  déjà faux.
  - `scripts/preparer-forge.py` (`partitionnement`, `cloud-init`, `--defaut`,
    `--racine-gio`, `--pool-source`, `--arc-gib`, `--net-mbit`, `--compresser`) ;
    `deploy/cloud-init/user-data.yaml` supprimé ; README, DAT §8.6 et §51.5,
    manuel M2, `scripts/README.md`, `deploy/README.md`, contrat de déploiement
    corrigés.
  - Preuves (`test_preparer_forge.py`, 74 cas) : la règle sur le **schéma par défaut
    réel** du 2026-11-10 (le résultat est celui que la console a validé), sur NVMe
    et UEFI **construits** (non relevés), en snake_case, neuf refus, le YAML relu
    par PyYAML (contenu identique aux sources, ligne `runcmd` acceptée par
    l'analyseur de l'amorce embarquée), la commande lancée comme un utilisateur
    (fichier, entrée standard, codes de sortie, rien sur la sortie standard en cas
    de refus). Suite sparkd : **1 809 sur 1 809**.
  - **Défauts trouvés par les preuves, avant la livraison** : `$` d'une expression
    régulière Python accepte une fin de ligne finale, donc `/dev/sda5\n` passait
    pour un support sûr ; `grep -q` de l'amorce réussit dès qu'**une** ligne
    convient, donc une première ligne valide laissait passer la suite. Les deux
    sont corrigés, avec leurs preuves rouges d'abord.
  - **Mesuré** : le `user-data` fait environ **19 Ko** en clair (l'estimation
    écrite d'abord, 13 Ko, était fausse) ; `--compresser` le ramène à 11,5 Ko. La
    limite du champ chez l'hébergeur reste inconnue.
  - **Pool déclaré, JSON de partition versionné et cloud-init par nom d'offre, le 2026-11-16** (point 7) :
    `deriver` écrit la partition 5 et la section `zfs`, `--sans-zfs` garde l'ancien schéma ; `--offre <NOM>` désigne une offre connue ;
    `preparer-forge.py offres [--verifier]` écrit et vérifie
    `deploy/cloud-init/offres/forge/<offre>.partitionnement.json` pour chaque offre (2
    fichiers versionnés) ; **aucun cloud-init n'est versionné** (une première version le
    faisait : erreur relevée par le responsable avant le commit du code, retirée). La
    suite de la commande compte **109 cas** ; elle porte la preuve que les JSON
    versionnés sont ceux que la commande produit, qu'aucun cloud-init pré-compilé n'est
    versionné, et que celui que produit `--offre` embarque l'amorce courante. Le DAT §8.6 et §66.3, le README,
    l'en-tête de l'amorce sont corrigés : la raison de l'ancienne règle était périmée.
    **Corrigé le 2026-11-17** : ce schéma s'écartait du schéma éprouvé de
    `spark-experiment` sur trois points sans preuve — libellé `zfs` au lieu de `data`,
    `options: ["ashift=12"]` et `filesystemOptions: []` absents. Les installations faites
    avec lui se figent après la synchronisation de `md1` (cause non prouvée). La règle
    reproduit désormais le schéma éprouvé octet pour octet (preuve sur
    `deploy/cloud-init/offres/reference/`), accepte un `root` final à taille fixe et
    `"pools": []`. **Non éprouvé** : une installation réelle de l'offre EM-B311X-SATA
    avec le schéma corrigé.
  - **Cloud-init léger, le 2026-11-16** (point 8) : Scaleway a refusé le `user-data` de
    19 431 octets (« UserData: greater than max »). `cloud-init` télécharge désormais les
    scripts au **commit épinglé** et vérifie leur sha256 (**1 058 octets** mesurés) ;
    `--embarquer` garde l'ancien mode **sans commentaires** (11 116 o, 6 639 o compressé,
    mesurés) ; `epingler` refuse un script local différent du commit ou un commit non
    poussé. La suite de la commande compte **136 cas** : épinglage sur un dépôt Git jetable,
    téléchargement et vérification d'empreinte **joués** avec un `curl` doublé (une
    empreinte fausse ne pose rien et ne lance rien), scripts sans commentaires passés au
    même analyseur et rendant la même aide, `creer-pool.sh` sans commentaires rejoué avec
    les mêmes doubles. **Relevé réel** : les deux scripts sont servis anonymement par
    `raw.githubusercontent.com` au `HEAD`, sha256 identique au local. **Non vérifié** :
    l'acceptation du `user-data` léger par Scaleway, et le téléchargement depuis une
    machine livrée ; le banc éprouve le mode `--embarquer`.
  - **Offres versionnées le 2026-11-16** (point 6) : `EM-L101X-SATA.json` (le
    premier schéma relevé, déplacé par `git mv` depuis la fixture de test) et
    `EM-B311X-SATA.json`, sous `deploy/cloud-init/offres/` avec leur README ; la
    commande les dérive tous deux, et la suite de la commande compte **82 cas** (8 de
    plus) dont un par fichier du dossier. Rien n'a été noté sur la capacité des
    disques : aucune source ne la rattache à une offre.
  - **Banc `make forge-vm` rejoué le 2026-11-10, sur le cloud-init que produit la
    commande** (`--pool-source /dev/vdb,/dev/vdc --arc-gib 1`) : **VERT en 409 s**,
    puis **VERT en 284 s** avec le verdict de topologie ajouté. Le cloud-init monte
    la Forge (`status: done`), la route sert la pile avant et après le
    redémarrage sans aucun geste, le préflight est vert (17 sur 17).
  - **Variante `--carte virtio` rejouée le 2026-11-10** : VERT en 279 s — le cloud-init de la
    commande passe `--net-mbit 1000`, `/v1/forge` rend `1000000000` bit/s, source `declared`,
    et le reste du banc est vert, redémarrage compris.
  - **Première machine livrée, le 2026-11-18** (EM-B311X-SATA, Ubuntu 24.04) : avec le
    pool déclaré, aucune installation n'aboutit (l'installateur de l'hébergeur se fige
    après la synchronisation de `md1`) ; avec le schéma **sans pool déclaré** et le
    cloud-init **léger**, l'installation aboutit. La console **accepte** le JSON produit
    et le `user-data` léger de 1 142 octets ; la machine **télécharge** les deux scripts au
    commit épinglé, empreintes vérifiées, et l'amorce va au bout : cloud-init `done`,
    préflight 17 sur 17, `/healthz` et `/readyz` verts. L'acceptation par l'hébergeur,
    qui était le « Reste » de cette unité, est donc **établie** pour les deux sorties.
  - **Point 9 codé le 2026-11-18** : `CREATION_POOL` porte `amorce` pour EM-B311X-SATA et
    `hebergeur` pour EM-L101X-SATA ; `partitionnement --offre` suit l'offre, `--sans-zfs`
    force l'amorce, et une offre versionnée absente de la table est refusée avec son nom.
    Le JSON versionné d'EM-B311X-SATA est régénéré (`"zfs": null`) : c'est celui qui s'est
    installé. La suite de la commande compte **152 cas**, et la suite sparkd **1 921 sur
    1 921**.
  - **`--compresser`, prouvé le 2026-11-18 par le vrai cloud-init**
    (`scripts/mesures-spk158-compresser.sh`, VERT). La commande produit les deux
    sorties ; cloud-init 26.2 (Ubuntu 26.04), dans un conteneur jetable, déclare leurs
    schémas valides. Son module `write_files` dépose, pour l'une comme pour l'autre,
    `spark-amorce.sh` (sha256 `5b792db8…`) et `creer-pool.sh` (`cb9699f3…`),
    **identiques octet pour octet**, en `0755`, analyseurs passés, aide rendue.
    - **Puis sur la VM du banc, de bout en bout**, le même jour : `make forge-vm
      ARGS="--compresser"` (nouvelle option), **VERT en 220 s**.
      - Le cloud-init est celui de `preparer-forge.py cloud-init --embarquer
        --compresser`. cloud-init l'a décodé et a lancé l'amorce.
      - sparkd a été installé depuis `main` publié (ead39a1). C'est l'écart du banc,
        imprimé : le texte compressé ne se modifie pas.
      - Après le redémarrage, sparkd est prêt et le préflight rend 19 sur 19.
      - Une première tentative avait été tuée (137) par le délai de 10 minutes de
        l'outil qui la lançait, sans laisser de processus orphelin. Le banc a ensuite
        été relancé seul, avec 9,4 Gio libres.
      - Rejoué une seconde fois le même jour : VERT en 224 s.
      - **Preuve acceptée par le responsable le 2026-11-18.**
  - **Fermée le 2026-11-18.** Les preuves unitaires NVMe et UEFI que la DoD demande
    existent. Le **relevé** de ces schémas chez l'hébergeur n'en fait pas partie : il
    demande une machine de ces offres, et il se fera à la première commande (README
    des offres : une offre nouvelle a sa règle de repli `--sans-zfs`).

### [x] SPK-159 · L'amorce se suffit à elle-même au premier démarrage

**Constaté le 2026-11-10**, en lisant l'amorce contre le schéma : elle adopte un
pool « livré », or le schéma ne déclare pas de pool (`"zfs": null`, §8.6). Au
premier démarrage elle installe Incus et ZFS puis s'arrête à `zpool import -f
spark`. Ses réglages dépendants de la machine (`ARC_GIB`, `NET_MBIT`) se changent
en éditant le fichier, serveur par serveur.

- Spécification : `docs/DAT.md` **§66.2 points 5 à 7 et §66.4**, §50.4 à §50.6,
  §8.5 bis · `README.md` (« Amorcer la Forge au premier démarrage ») ·
  CLAUDE.md §3 (« un réglage d'installation est un argument nommé »).
- Dépend de : SPK-73.
- Portée :
  1. `spark-amorce.sh` prend `--pool-source`, `--arc-gib`, `--net-mbit` et
     `--help` ; un argument inconnu ou une valeur invalide est refusé avant
     toute écriture ;
  2. **le pool n'est créé que si `--pool-source` est donné et qu'aucun pool ne
     peut être importé** — par `creer-pool.sh`, qui refuse un support non vide ;
     sans l'argument, l'amorce n'a jamais créé et ne crée toujours rien : le rejeu
     manuel `sudo /opt/spark-amorce.sh` reste sans danger pour les Sparks (le
     contrat de SPK-73, reformulé) ;
  3. le banc `make forge-vm` ne crée plus le pool avant l'amorce et ne modifie
     plus le texte de l'amorce : il lui passe ses arguments ;
  4. **`creer-pool.sh` est corrigé** : il écrit `source=mirror /dev/a /dev/b` ;
     la documentation d'Incus (reference/storage_zfs, relue le 2026-11-10) donne
     `source=mirror=/dev/a,/dev/b` — le type de vdev, `=`, puis les
     périphériques séparés par des virgules. Ses preuves assertaient la forme
     fautive contre un `incus` doublé : elles ne pouvaient pas la contredire.
     Établi par la documentation, **puis éprouvé sur un Incus réel le 2026-11-10** :
     le banc de redémarrage crée le pool par l'amorce et relève `mirror-0` sur les
     deux disques.
- Aucune migration. Aucune variable d'environnement nouvelle (`creer-pool.sh`
  lit toujours les trois du README, inchangées).
- DoD : preuves unitaires (arguments, refus, création gardée, rejeu sans
  création, `sh -n`, et la forme `source=mirror=…` de `creer-pool.sh`, rouge
  avant correction) ; banc de redémarrage vert, **le pool créé par l'amorce
  elle-même sur un Incus réel** ; README et DAT à jour ; `@spec` / `@verifies`.
- **Codé le 2026-11-10** : `spark-amorce.sh` (arguments nommés validés avant toute
  écriture, pool créé sur `--pool-source` seulement), `creer-pool.sh`
  (`source=mirror=/dev/a,/dev/b`), banc adapté.
  - Preuves (`test_amorce.py`, `test_creer_pool.py`) : l'amorce lancée **pour de
    vrai** avec les commandes qui écrivent doublées sur le `PATH` — aide et
    refus n'en appellent aucune, **rouge sur l'ancienne amorce** (5 appels, dont
    `nft`) ; le bloc du pool extrait du script et joué dans cinq situations (pool
    présent, importable, absent sans argument, absent avec argument, `creer-pool`
    absent) ; la forme `source=mirror=…` **rouge avant correction** ; aucune
    variable d'environnement lue. Suite sparkd : **1 809 sur 1 809**.
  - Contrat de SPK-73 reformulé (« jamais » → « seulement sur `--pool-source` ») :
    **arbitré par le responsable le 2026-11-18** (DAT §66.2 point 6, ci-dessous).
  - **Éprouvé sur un Incus réel le 2026-11-10** (`make forge-vm`, VM Ubuntu 26.04
    à deux disques vierges) : le banc ne crée plus le pool, **l'amorce le crée**
    par `creer-pool.sh` sur `--pool-source`, et le verdict ajouté relève
    `mirror-0` avec `vdb` et `vdc` `ONLINE` après le redémarrage. La forme
    `source=mirror=/dev/a,/dev/b` est donc acceptée — ce n'est plus seulement la
    documentation d'Incus qui le dit. VERT en 409 s, puis en 284 s.
  - **`--net-mbit` éprouvé sur un Incus réel le 2026-11-10** (`make forge-vm
    ARGS="--carte virtio"`, VM sans débit annoncé) : l'amorce reçoit `--net-mbit 1000`,
    `/v1/forge` rend `1000000000` bit/s en source `declared` — l'argument, et non plus un
    texte remplacé. VERT en 279 s, redémarrage compris.
  - **Première machine livrée, le 2026-11-18** (EM-B311X-SATA, schéma sans pool déclaré) :
    l'amorce va au bout, mais **elle n'a pas créé le pool** : elle a importé (`zpool import
    -f spark`) un pool laissé sur `sda5`/`sdb5` par une installation ratée du 2026-11-16,
    créé par l'installateur de l'hébergeur. Sa moitié `sdb5` est en faute (« label missing
    or invalid ») : l'étiquette ZFS lue sur `sdb5` est celle de `sda5`. Cause vraisemblable,
    non vérifiée : la synchronisation de `md1` de l'installation par défaut, intercalée entre
    les deux, a recopié `sda` sur `sdb` sur cette zone. Le miroir n'en est pas un. La création
    par `creer-pool.sh` sur une machine livrée n'est donc **pas éprouvée** (SPK-170).
  - **Création éprouvée sur la machine livrée, le 2026-11-18**, avec le feu vert du
    responsable : pool importé détruit, `sda5` et `sdb5` effacés (`zpool labelclear`,
    `wipefs -a`), puis `sudo /opt/spark-amorce.sh --pool-source /dev/sda5,/dev/sdb5`.
    L'amorce écrit « aucun pool « spark » : creation par creer-pool.sh », Incus crée le
    miroir (`zpool history` : `zpool create … spark mirror /dev/sda5 /dev/sdb5`),
    `mirror-0` `ONLINE` sur les deux partitions, `ashift` 12, compression active. Recette
    finale : préflight 17 sur 17, `/healthz` et `/readyz` verts. **Après un redémarrage**,
    le pool, Incus, sparkd et Caddy reviennent sans geste, et le préflight reste 17 sur 17.
  - **Arbitrage du responsable sur le contrat de SPK-73, le 2026-11-18** : « faire un
    partitionnement sans zfs mais installer le pilote zfs dans le cloud init puis créer
    le pool zfs dans data ». L'amorce crée donc le pool quand `--pool-source` est donné
    (DAT §66.2 point 6). Le rejeu sans l'argument ne crée toujours rien.
  - **Close le 2026-11-18.** Reste ouvert, hors de cette unité : l'adoption silencieuse
    d'un pool étranger (SPK-170).

### [x] SPK-169 · Le préflight dit l'état du miroir, pas seulement son pilote

**Constaté le 2026-11-18, sur deux Forges réelles.** `STO-POOL` rend « zfs … — miroir ZFS
natif », OK, sans lire l'état du pool. Or `spark-experiment` tourne **dégradée** (`sdb5`
FAULTED, 6 erreurs de lecture et 283 d'écriture ; `sdb3` et `sdb4` sortis de `md0` et `md1`),
et la nouvelle Forge EM-B311X-SATA aussi (`sdb5` FAULTED dès l'installation). Les deux
rendent un préflight vert, 17 sur 17. Le produit promet un miroir (DAT §8.5) : un pool
qui n'en a plus qu'une moitié ne tient pas cette promesse, et l'écran le dit vert.

- Spécification : `docs/DAT.md` §70.1 (écrite le 2026-11-18, sous le mandat du
  responsable) — deux contrôles de plus, `STO-MIROIR` (`zpool status`) et `SYS-RAID`
  (`/proc/mdstat`) ; un miroir dégradé est **signalé**, un pool hors service est un
  **échec** ; la série passe à 19 · §8.5 (la promesse du miroir) · §31.2.
- Dépend de : SPK-28.
- DoD : test unitaire rouge avant correction sur les sorties `zpool status` relevées le
  2026-11-18 ; verdict observé sur une Forge réelle ; manuel et DAT à jour.
- **Fait le 2026-11-18.**
  - **Tests** : dix tests, rouges avant le code, sur les sorties réelles `zpool status` et
    `/proc/mdstat` : `spark-010` sain, `spark-experiment` dégradé, plus un pool sans
    redondance et un pool suspendu. La série complète est gardée à 19 codes, et la suite
    sparkd passe en entier.
  - **Machine réelle** : la nouvelle série, jouée sur `spark-010` depuis une copie du
    paquet, rend 19 sur 19, avec `STO-MIROIR` « spark ONLINE — mirror-0 : sda5, sdb5 ».
  - **Cas dégradé** : les relevés réels de `spark-experiment`, lus en lecture seule et
    passés au code en local, rendent deux avertissements, `sdb5 FAULTED (lecture 6,
    écriture 283)` puis `sdb3` et `sdb4` sortis. On n'a rien écrit sur cette Forge de
    production.
  - **Documentation** : manuel M2, `docs/PROD_MIGRATIONS.md`, runbook (19 contrôles) et
    la limite retirée du README.

### [x] SPK-170 · L'amorce n'adopte pas en silence un pool qu'elle n'a pas créé

**Constaté le 2026-11-18** (SPK-159, première machine livrée). Lancée avec
`--pool-source` sur un schéma sans pool déclaré, l'amorce a importé un pool `spark` laissé
par une installation précédente, créé par une autre machine (nom d'hôte
`linuxkit-44a8421c3c28`), dégradé, et l'a confié à Incus. Le refus de `creer-pool.sh` (un
support déjà signé) n'a jamais été atteint : l'adoption passe avant. L'installateur de
l'hébergeur n'efface pas les partitions entre deux installations.

- Spécification : `docs/DAT.md` §70.2 (tranchée le 2026-11-18 sous le mandat du
  responsable) — un pool **importable** qui n'est pas `ONLINE` n'est jamais importé :
  l'amorce s'arrête et donne les deux issues ; un pool importable sain reste adopté et
  l'amorce le dit ; la même règle vaut pour `forge_install` ; l'option « refuser tout
  pool non créé par l'installation » est écartée, raison écrite · §66.2 point 6, §66.8.
- Dépend de : SPK-159.
- DoD : preuve rouge avant correction (le bloc du pool de l'amorce joué sur un pool
  importable étranger et dégradé) ; création par `creer-pool.sh` éprouvée sur une machine
  livrée aux partitions vierges.
- **Fait le 2026-11-18.**
  - **Preuve rouge, puis verte** : le bloc du pool de l'amorce, joué avec un `zpool`
    doublé qui liste le pool dégradé de `spark-010`, échouait sur l'amorce précédente (le
    pool était importé). L'amorce corrigée s'arrête en code 1, nomme `DEGRADED` et
    `sdb5`, et n'importe ni ne crée rien. Un pool importable sain est adopté et l'amorce
    le dit ; un pool déjà importé est adopté sans lecture.
  - **La console** : `forge_install` refuse d'importer un zpool importable non sain. La
    preuve est jouée sur un `_run` doublé (`test_forge_install.py`), rouge sur l'ancien
    exécuteur.
  - **Création par `creer-pool.sh`** : éprouvée sur la machine livrée aux partitions
    effacées le 2026-11-18 (SPK-159).
  - **Rejeu sur `spark-010`** : la nouvelle amorce adopte le pool déjà importé, sans
    refus, code 0 ; la recette rend 19 contrôles.


### [x] SPK-171 · Un onglet de la Forge suit les mises à jour du système (apt)

**Demandé par le responsable le 2026-11-18**, à l'installation de la Forge `spark-010` :
« la forge devrait avoir un onglet pour surveiller les mises à jour apt ». Ce matin-là, la
machine signalait d'elle-même un redémarrage requis et une version d'Ubuntu disponible ;
rien dans la console ne le montrait.

- Spécification : `docs/DAT.md` §70.5 (écrite le 2026-11-18) — onglet **Mises à jour**
  (`#/forge/mises-a-jour`), `GET /v1/forge/systeme`, sources nommées champ par champ,
  aucun `apt update` lancé, relevé de démonstration visible sous pilote factice ;
  **lecture seule** : appliquer depuis la console n'est pas décidé ici ·
  `docs/DESIGN_SYSTEM_APP.md` (l'onglet, à écrire avec le code) · `docs/manuel/M8-exploiter.md`.
- Dépend de : rien d'ouvert.
- DoD : test unitaire du relevé, test d'API, E2E de l'onglet depuis le parcours
  canonique, vérification visuelle, manuel à jour.
- **Codé le 2026-11-18.**
  - **Relevé** : `sparkd.systeme`, avec 10 preuves sur les sorties réelles de
    `spark-010` (`zpool upgrade`, `apt-check` à « 0;0 »), y compris l'API sous pilote
    factice et l'absence d'écriture au journal.
  - **Écran** : composant `forge-systeme.js`, 6 preuves.
  - **E2E** `e2e/mises-a-jour.test.mjs`, vert : depuis l'accueil, *Forge* puis
    *Mises à jour*. Le relevé de démonstration est affiché et la sécurité en tête ;
    *Relire* au clavier rend le focus sans rien journaliser, et le renvoi ZFS mène à
    *Pools*.
  - **Captures observées** : `spk171-mises-a-jour`, `-mobile`.
  - **Documentation** : manuel M8, SPK-DS-46, OP-43.
  - **Écart au contrat écrit** : le nombre de paquets sur l'onglet est retiré (DAT
    §70.5, raison écrite).
- **Lu sur `spark-010` le 2026-11-18** (`e2e/forge-reelle/spk171-176-systeme.mjs`,
  build c58ec92 posée par le runbook §A.2, console à part sur le port 5191).
  - **Parcours** : depuis l'accueil, *Forge* puis *Mises à jour*.
  - **Relevé réel, sans badge de démonstration** : Ubuntu 26.04.1 LTS, noyau
    `7.0.0-43-generic`, « à jour », liste relue à 09:55, aucun redémarrage requis,
    aucune version disponible, `spark` avec 7 fonctionnalités à activer.
  - **Vérification visuelle** : captures `spk171-reel-mises-a-jour` et `-mobile`,
    observées.

### [x] SPK-172 · Les signataires autorisés d'une Forge se posent sans geste manuel

**Constaté le 2026-11-18 sur `spark-010`.** La console signe les gestes avec la clé
déclarée pour le serveur, et la Forge refuse une signature qu'elle ne peut rattacher à
personne (« Aucun fichier de signataires autorisés n'est configuré sur cette Forge »).
L'ajout d'une image au catalogue échouait donc. **Aucune étape du produit n'écrit
`allowed_signers`** : ni l'amorce, ni `sparkd.forge_install`, ni la console. Sur
`spark-experiment`, le fichier a été posé à la main le 2026-09-14. Sur `spark-010`, il a
été posé à la main le 2026-11-18 : la ligne `console/spark-010 namespaces="spark-audit"`
avec la clé publique déclarée dans `servers.json`, et `SPARKD_ALLOWED_SIGNERS` dans
`/etc/sparkd/sparkd.env`.

- Spécification : `docs/DAT.md` §70.3 (tranchée le 2026-11-18 sous le mandat du
  responsable) — `SPARKD_ALLOWED_SIGNERS` vaut par défaut `/etc/sparkd/allowed_signers` ;
  la **console** pose la ligne `console/<serveur>` à la première ouverture du tunnel,
  par SSH et `python -m sparkd.signataires poser`, remplace la ligne de ce principal si
  la clé change, garde les autres ; l'état du geste se voit sur la carte du serveur ·
  §36.10.5, §36.10.8.
- Dépend de : SPK-40.
- DoD : preuve qu'une Forge neuve accepte la première signature de la console sans geste
  manuel ; refus d'une clé non déclarée toujours prouvé ; runbook à jour.
- **Codé le 2026-11-18.** Ce qui est en place :
  - `sparkd.signataires`, avec 20 preuves : pose, remplacement, refus de forme, et
    vérification par la Forge à travers le fichier posé ;
  - le défaut de `SPARKD_ALLOWED_SIGNERS` ;
  - le script fermé de la console (`forge-signataires.js`) et la pose une fois par
    tunnel, au premier passage à prêt ;
  - la colonne *Signature* de l'écran *Serveurs* (SPK-DS-45) ;
  - le manuel M12 et OP-43.

  Les suites passent : sparkd 1 961, webui 1 687. Le refus d'une clé non déclarée reste
  prouvé (`test_signature_route.py`, `test_signataires.py`).
- **Prouvé sur `spark-010` le 2026-11-18** (`e2e/forge-reelle/spk172-signataires.mjs`,
  joué contre une console à part sur le port 5191, avec une copie de l'inventaire).
  - **Préparation** : sparkd mis à jour depuis `main` (build bf2881f), puis la ligne
    `console/spark-010` retirée de `/etc/sparkd/allowed_signers`. Le fichier était
    alors vide, comme sur une Forge neuve.
  - **Pose** : depuis l'accueil, *Serveurs* puis le serveur courant. La colonne
    *Signature* dit « clé posée à la connexion », et la ligne est revenue sur la Forge
    (`0644 root`).
  - **Geste signé** : *Sparks*, *Projets*, *Créer un projet* (« essai-spk172 »). La
    ligne `project.create` du journal dit « signée ». Le projet est ensuite supprimé
    par le même écran.
  - **Vérification visuelle** : captures `spk172-serveurs-signature`, `-mobile`,
    `spk172-projet-cree` et `spk172-journal-signe`, observées. Sur mobile, le tableau
    défile dans son conteneur, avec l'indication.
  - **Écart à noter** : « Relever le catalogue » n'est pas un témoin, car il entre au
    journal comme un geste automatique, non signé.
  - **Console d'exploitation (port 5175), le 2026-11-18 à 11:37**
    (`e2e/forge-reelle/op43-console.mjs`) :
    - elle est redémarrée par son propre geste, après confirmation qui disait
      qu'aucune session de terminal n'était ouverte ;
    - elle montre « clé reconnue par la Forge » pour `spark-010`, et l'onglet
      *Mises à jour* répond ;
    - les captures versionnées `spk172-serveurs-signature` et `-mobile` masquent les
      adresses : le dépôt est public.
  - **Forge de test, après OP-43, le 2026-11-18 à 12:29** : même script, contre la
    console d'exploitation. La colonne dit « clé reconnue par la Forge ». La ligne
    `project.create` du projet d'essai est « signée » par `console/spark-experiment`.
    Le projet est ensuite supprimé, vérifié absent du registre, et le serveur
    courant rétabli sur `spark-010`.

### [x] SPK-175 · Une Forge survit à la montée de version majeure d'Ubuntu

**Constaté le 2026-11-18 sur `spark-010`** (24.04 → 26.04, journal du jour). Deux gestes
manuels ont été nécessaires :
1. **sparkd ne redémarre plus** : `/opt/sparkd/venv` est lié à l'interpréteur de la version
   d'origine (3.12), et `python3` devient 3.14. Rejouer l'amorce ne suffit pas tant que
   l'environnement existe (`[ -x /opt/sparkd/venv/bin/python ]` reste vrai). Il faut
   d'abord le mettre de côté.
2. **Le dépôt Zabbly** est désactivé par la montée et reste sur `noble`. Rejouer l'amorce
   le réécrit pour la nouvelle version.

Hors produit, mais sur la même machine : un `core.efi` laissé par l'image de l'hébergeur
fait échouer `grub-efi-amd64-signed` sur une machine BIOS. Déplacé à la main.

- Spécification : `docs/DAT.md` §70.4 (écrite le 2026-11-18) — l'amorce compare la
  version de l'interpréteur de l'environnement à celle de `python3`, met de côté un
  environnement qui ne correspond plus et le reconstruit ; le dépôt Incus est déjà
  réécrit à chaque passage · `docs/AGENT_RUNBOOK.md` §A.5 (la procédure de montée).
- Dépend de : SPK-159.
- DoD : test unitaire de la détection ; procédure du runbook jouée sur une Forge réelle.
- **Fait le 2026-11-18.**
  - **Tests** : le vrai bloc de l'amorce est joué avec de faux interpréteurs dans cinq
    cas : versions différentes, interpréteur qui ne s'exécute plus, environnement juste
    (rien ne bouge), sauvegarde précédente jamais écrasée, absence d'environnement.
  - **Sur `spark-010`** : l'environnement est remis dans l'état d'après la montée
    (interpréteur 3.12) et sparkd ne démarre plus. Le seul rejeu de l'amorce répare :
    « lie a Python 3.12, le systeme fournit 3.14 : mis de cote sous
    /opt/sparkd/venv.avant-3.12, puis reconstruit », sparkd actif, `/readyz` 200, recette
    à 19 contrôles. Les copies de l'essai ont ensuite été retirées.
  - **La procédure du runbook (§A.5)** est celle jouée à la main le matin même pour la
    vraie montée.

### [x] SPK-176 · L'installation de la Forge propose la mise à niveau du pool ZFS, sans l'imposer

**Demandé par le responsable le 2026-11-18** : « dans l'amorce UI de la forge pense à
proposer le zfs upgrade comme optionnel quand disponible ». Sur `spark-010`, montée en
26.04 (ZFS 2.4.1), le pool créé en 24.04 a huit fonctionnalités à activer ; `zpool
upgrade` est irréversible, et n'a pas été lancé.

- Spécification : `docs/DAT.md` §70.6 — le diagnostic lit `zpool upgrade` ; l'écran
  d'installation propose une case **décochée par défaut** quand le zpool du plan a des
  fonctionnalités à activer, avec l'irréversibilité dite et la liste ; le plan ne porte
  `storage.zfsUpgrade: true` que si elle est cochée, et la console le refuse sans relevé
  qui le justifie ; `forge_install` relit puis lance `zpool upgrade <zpool>` · §50.1-§50.5
  · `docs/DESIGN_SYSTEM_APP.md` (la case, à écrire avec le code) · `docs/manuel/M2-installer.md`.
- Dépend de : SPK-68.
- DoD : test unitaire du relevé et du plan ; test de la phase `storage` ; E2E de l'écran
  d'installation ; vérification visuelle ; manuel à jour.
- **Codé le 2026-11-18.**
  - **Relevé** : le filtre du script fermé est joué par le vrai `awk` sur la sortie
    réelle de `spark-010`, et chaque ligne devient un pool (fonctionnalités `(*)` à
    part).
  - **Plan** : sans demande, aucune clé ; demandé et justifié, `zfsUpgrade: true` et
    la phase de stockage rouverte ; demandé sans relevé, refusé
    (`zfs_upgrade_unavailable`).
  - **Écran** : case absente sans relevé, décochée par défaut, plan relu qui dit
    « irréversible ».
  - **Exécuteur** : `zfsUpgrade` vaut `true` seulement, et il est refusé sur un pool
    qu'on crée. `mettre_a_niveau_zfs` relit, lance, puis vérifie ; un pool déjà à
    niveau n'est pas touché, et un pool encore listé après le geste est un échec.
  - **Documentation** : manuel M2, SPK-DS-47, OP-43.
- **Joué sur `spark-010` le 2026-11-18**, par le même script, depuis le renvoi de
  l'onglet *Mises à jour* et *Diagnostiquer la Forge*.
  - **La case** est proposée et décochée. Son aide dit « Irréversible » et les 7
    fonctionnalités, sans `dynamic_gang_header(*)`.
  - **Sans la case**, le plan conserve le pool sans rien mettre à niveau.
  - **Cochée au clavier**, le plan dit « puis activer les fonctionnalités ZFS
    disponibles — irréversible », et la phase de stockage est à faire.
  - **Le plan n'est PAS exécuté** : la mise à niveau est une décision du
    responsable (OP-43).
  - **Vérification visuelle** : captures `spk176-installation-zfs`, `-coche` et
    `-mobile`, observées.
  - **Erreur passagère** : un 502 passager au premier passage (premier appel d'une
    console tout juste démarrée), absent au second, avec la relève des réponses 5xx.
- **Défaut réel, corrigé le 2026-11-18.** Le responsable a coché la case sur la Forge
  de test. `zpool upgrade spark` a réussi (11 fonctionnalités activées sur 12,
  `zpool history` à 12:33:25), mais l'installation s'est arrêtée à la phase
  *Stockage* : la vérification comptait `dynamic_gang_header(*)`, que `zpool upgrade`
  n'active jamais. L'exécuteur lit maintenant la liste sans les `(*)`, comme le
  diagnostic. Deux tests sur la sortie réelle d'après la mise à niveau, rouges avant
  correction ; DAT §70.6 révisé.

### [x] SPK-177 · Le diagnostic de l'installation lit l'unité de Caddy que le produit emploie

**Constaté le 2026-11-18** sur `spark-010`, pendant la preuve de SPK-176. La conformité
de l'installation affiche « Caddy actif : inactive — à faire » sur une Forge saine, et
la phase *Dépendances* reste « à faire ». Le script fermé du diagnostic lit
`systemctl is-active caddy.service` (`apps/webui/host/forge-diagnostic.js`), or Caddy
est porté par `caddy-api.service` et `caddy.service` est **masqué** depuis SPK-129
(DAT §51.5). Le préflight, lui, dit juste (`ING-UNITE`).

- Spécification : `docs/DAT.md` §70.8 (écrite le 2026-11-18) — le diagnostic relève
  `caddy-api.service` et `caddy.service` ; « Caddy actif » est conforme sur le premier
  seul, et le détail nomme les deux · §50.2 bis · §51.5.
- Dépend de : SPK-129.
- DoD : relevé réel de `spark-010` en jeu d'essai, rouge avant correction ; écran
  d'installation « conforme » sur une Forge saine.
- **Fait le 2026-11-18.**
  - **Tests** : trois tests sur le relevé réel de `spark-010`, rouges avant correction.
    Les jeux d'essai « Forge conforme » de `forge-diagnostic` et `forge-install`
    décrivaient une Forge d'avant SPK-129 ; ils sont alignés sur la Forge réelle
    (`caddy-api.service` actif, `caddy.service` inactif).
  - **Suites** : host et installation, 614 tests verts.
  - **Sur `spark-010`**, depuis l'accueil, avec *Diagnostiquer la Forge* : « Caddy
    actif » conforme, détail `caddy-api.service : active · caddy.service : inactive`
    (`e2e/forge-reelle/spk171-176-systeme.mjs`).

### [~] SPK-178 · La console pose la clé du Spark en deploy key sur son dépôt GitHub

**Demandé le 2026-11-18** par le responsable : un jeton GitHub porté par la console,
comme le jeton DNS, pour associer l'identité d'un Spark à son dépôt sans copier la clé
à la main. **Périmètre tranché par lui : un Spark, un dépôt.**

- Spécification : `docs/DAT.md` §71 (écrite le 2026-11-18) — jeton `SPARK_GITHUB_DEPLOY_TOKEN`
  dans le `.env` du poste, jamais sur la Forge (§71.2) ; gestes *Vérifier*, *Poser*
  (lecture seule par défaut), *Retirer* confirmé, sans frappe du nom (§71.3) ; réponses de GitHub (§71.4) ·
  `docs/DAT.md` §17.5 (l'identité présentée), §38.1 et §38.5 (le modèle du jeton et de la
  garde) · `docs/DESIGN_SYSTEM_APP.md` (la section, à écrire avec le code) ·
  `docs/manuel/M6-*` (l'identité).
- Dépend de : SPK-74, SPK-167, SPK-47.
- Aucune migration. `sparkd` : la porte d'audit admet trois actions et trois clés de charge à valeurs bornées (§71.5).
- **Point ouvert à mesurer, pas à supposer** : GitHub refuserait la même clé en deploy key
  sur deux dépôts. Le contrat repose dessus ; la mesure sur deux dépôts jetables est une
  **action humaine** (jeton du responsable), §71.8.
- **Pris sans arbitrage du responsable** (à renverser s'il le veut) : nom de variable
  propre au produit plutôt que `GITHUB_TOKEN` ; lecture seule par défaut ; dépôt saisi au
  geste et non conservé au registre.
- Variables : `SPARK_GITHUB_DEPLOY_TOKEN` ; `SPARK_GITHUB_BASE_URL` (épreuve seulement,
  sous `SPARK_EPREUVE=1`). Les deux au `.env.example`, au README et au §53.3, avec le test
  de garde.
- DoD : tests unitaire, d'API de l'hôte et E2E depuis l'accueil ; captures desktop et
  mobile observées ; README, `.env.example`, manuel M6, design system, changelog ; preuve
  réelle sur deux dépôts jetables. Sans cette dernière, l'unité reste `[~]`.
- **Codé le 2026-11-18.**
  - **Hôte** : `host/github.js` (client, garde, états) et quatre routes dans `main.js` ;
    la clé posée est relue chez `sparkd`, jamais prise de la requête. 27 preuves du
    module, 24 des routes (dont la requête directe qui contourne l'écran), 1774 tests de
    l'hôte et des composants verts.
  - **`sparkd`** : trois actions d'audit et trois clés de charge bornées, 4 preuves
    (`test_audit_declare.py`) ; suite complète, 1984 verts.
  - **Variables** : `SPARK_GITHUB_DEPLOY_TOKEN` et le sixième doublon
    `SPARK_GITHUB_BASE_URL`, au `.env.example` et au README ; la garde des variables lit
    désormais `env.SPARK_…`.
  - **Écran** : `spark-depot-cle.js`, 20 preuves.
  - **E2E** `e2e/depot-cle.test.mjs`, 8 sur 8, depuis l'accueil, contre
    `e2e/github-doublon.mjs`. **Captures observées** : `spk178-*` ; un défaut vu à
    l'image (le succès précédent restait sous la confirmation) est corrigé et gardé par
    une assertion.
  - **Documentation** : DAT §71 (révisé : retrait sans frappe, journal chez `sparkd`, pas
    de donnée seedée), §53.3, SPK-DS-48, manuel M6, OP-44, changelog.
  - **Reste** : la preuve réelle (action humaine, jeton du responsable, deux dépôts
    jetables), qui mesure l'hypothèse « une clé ne sert qu'un dépôt ». `make e2e` complet
    non rejoué : seuls les parcours d'identité et le bandeau d'épreuve de `parcours.test.mjs`
    l'ont été.
  - **Illustration du manuel non produite** : `e2e/manuel.mjs` efface puis refait toutes
    les images (DAT §30.1), ce qui mêlerait cette unité à tout le reste. Le texte de M6
    est à jour ; l'image de la carte reste à produire par ce harnais.

---

## Lot 9 — La sauvegarde externe des instantanés

Sept unités ouvertes le 2026-11-10 sur demande du responsable : chaque Forge se voit
configurer un S3 externe, vérifié, et ses Sparks y sont sauvegardés d'office — disque
(instantanés) et fiche —, avec une coche par instantané et une récupération qui
recrée un Spark détruit. Contrat au `docs/DAT.md` §67, **écrit et committé avant le
code** ; modèle de données au `docs/SCHEMA.md` §8 bis. Le journal du jour consigne ce
que le responsable a arbitré et ce qui reste *proposé* (§67.12).

**Remplace** la ligne « Export hors machine planifié : écarté » de la section
*Réservé*, retirée dans le même changement : son motif (les applications ont leur
propre sauvegarde) reste vrai pour les données applicatives, pas pour le Spark.

**Règles communes à toutes les unités du lot.**

- Aucune variable d'environnement : tout réglage vit au registre (§67.13).
- Toute unité qui touche l'interface commence par la **lecture intégrale** de
  `docs/DESIGN_SYSTEM.md` et de `docs/DESIGN_SYSTEM_APP.md` (CLAUDE.md §4), et se
  vérifie visuellement **depuis l'accueil, à la souris et au clavier** (§16).
- Épreuves lourdes (MinIO, `sparkd`, console, Chromium) : une seule à la fois, sous
  `e2e/verrou.mjs` (CLAUDE.md §15 bis).
- Le seed couvre chaque état livré (§67.13) ; le manuel (M9 étendu ou chapitre dédié),
  le README, le DAT, le design system, `docs/PROD_MIGRATIONS.md` et le changelog sont à
  jour **dans le changement qui livre**, pas après.

### [~] SPK-160 · Mesurer l'export Incus optimisé avec instantanés, et son import sous un autre nom

**Mesure d'abord**, comme SPK-143 et SPK-145. La décision de format du §67.2 repose sur
une propriété que la documentation d'Incus affirme et que personne n'a mesurée ici :
qu'un export optimisé ZFS ne répète pas les blocs partagés avec les instantanés.

- Spécification : `docs/DAT.md` §67.2 (la décision et son seuil d'infirmation), §67.7
  (l'espace de travail), §8.5.
- Dépend de : SPK-129 (le banc `make forge-vm` : un Incus et un ZFS réels).
- **Périmètre arrêté avec le responsable le 2026-11-10** : la mesure se joue **sur la
  VM du banc seulement** ; le Spark de test porte **2 Gio** de données incompressibles ;
  le banc gagne un argument nommé `--travail <dossier>` (défaut inchangé : `/tmp`, qui est
  un `tmpfs`, donc de la RAM) pour que les disques de la VM s'écrivent sur disque ;
  MinIO est **validé seul, d'abord**, avant que la VM ne démarre.
- Portée, sur la VM, avec un Spark de 2 Gio de données incompressibles, à 0, 1, 3 et 5
  instantanés. Entre deux instantanés : **200 Mio de blocs neufs**, plus une étape qui
  **réécrit 200 Mio de blocs existants** (l'instantané retient alors les anciens) :
  0. **MinIO seul, avant la VM** : un conteneur éphémère sur `127.0.0.1`, identifiants
     jetables ; aller-retour `PutObject` / `GetObject`, envoi par parts de plus de 5
     Mio, utilisateurs en lecture seule et sans suppression, forme exacte de chaque
     refus. Rien d'autre ne démarre tant que ce n'est pas vert ;
  1. la taille de l'export optimisé, de l'export non optimisé, et des données utiles ;
  2. la durée, le CPU et les E/S de la Forge pendant l'export, Spark au repos puis en
     écriture, et l'effet sur un Spark voisin — **indicatif seulement** : disques
     virtuels, pas des disques mécaniques (§67.2, critère (c)) ;
  3. **où** Incus écrit l'archive avant de la servir, l'espace de travail requis, et si
     elle se lit en flux pendant sa production ;
  4. l'import sous un autre nom : instantanés intacts, restauration d'un instantané,
     démarrage ;
  5. l'export d'un Spark **en marche** : un témoin écrit avant, pendant et après ;
  6. un envoi par parts de l'export vers MinIO : débit, mémoire du processus ;
  7. **l'import dans un pool recréé** : détruire le pool de la VM, le recréer, importer
     l'export dessus — le scénario du sinistre, celui que toute la fonctionnalité sert ;
  8. **la compression** : l'export sans compression et avec `zstd`, taille et CPU.
- **Étape 0 faite le 2026-11-10** : `make s3-minio` (`e2e/s3/spk160-minio.mjs`, sondes
  `e2e/s3/spk160_minio_sondes.py`) joue **38 faits** contre trois MinIO éphémères —
  principal, réglé sur `eu-west-3`, TLS auto-signé — et tous tiennent ; une attente
  volontairement fausse la rend rouge (code 1). Elle a **corrigé le contrat** : V4 ne
  peut pas se typer sur un `HEAD`, le balayage des envois abandonnés ne peut pas se fier
  au préfixe, la région se compare (DAT §67.3, §67.6, §67.13). **Étapes 1 à 8 faites le 2026-11-10 (essais 2 et 4,
  deux passes concordantes à 30 Ko près)** : **la décision de format est confirmée, le
  repli n'est pas retenu** (DAT §67.2, « Ce que la mesure a établi »). (a) tient — 3 552
  Mio pour 3 527 Mio de données utiles, +0,7 %, quand l'export non optimisé pèse ×3,9 dès 3
  instantanés. (b) tient — l'import sous un autre nom restitue `s1` à `s5` et la
  restauration de `s2` rend les données d'avant la réécriture ; l'import dans un pool
  **détruit puis recréé** aussi (8,7 s). L'envoi vers MinIO est exact à l'octet (53 Mio de
  mémoire). **Trois faits d'Incus 7.6, mesurés et reportés dans les unités qui les
  portent** : la copie à côté de l'original ne démarre pas faute d'une MAC effacée
  (→ SPK-166) ; l'espace de travail est le flux complet de l'état le plus ancien, sur la
  racine (→ SPK-162) ; **l'appel de restauration forcée de `sparkd` est rejeté** (→
  SPK-168, défaut).
- Aucune migration, aucune variable d'environnement, aucune opération de production.
- Une épreuve **lourde** (VM de 6 Gio) : verrou `e2e/verrou.mjs`, et rien n'est lancé
  tant que la mémoire disponible est inférieure à 12 Gio.
- DoD : les chiffres consignés dans le DAT §67.2 et au journal ; la décision
  **confirmée, ou infirmée avec repli sur l'archive par instantané** (§67.2), §67.2 et
  §67.3 réécrits en conséquence ; `@spec` sur le script de mesure et sur la modification
  du banc ; l'aide du banc et `scripts/README.md` à jour pour `--travail`.
- **Reste, dès la mesure faite : le critère (c) du §67.2 (coût pour les Sparks voisins)
  n'est établi que sur des disques virtuels.** Il est tranché par le responsable sur ces
  chiffres, **à confirmer sur la Forge réelle avant la première mise en production**
  (SPK-166) : nécessite une action humaine, la session n'a pas le feu vert pour charger
  une machine qui héberge de vrais Sparks.

### [~] SPK-161 · La destination S3 d'une Forge : configurer, vérifier, rester vérifiée

- Spécification : `docs/DAT.md` §67.4 (la clé de sauvegarde), §67.5, §67.6, §67.9
  (`backup.configure`, `backup.disable`, `backup.key_reveal`), §67.10 (l'onglet, état
  vide et modale de configuration), §67.13 · `docs/SCHEMA.md` §8 bis · §47.3.3 (le
  garde) · DESIGN_SYSTEM §6.27, §6.23 ; DESIGN_SYSTEM_APP SPK-DS-10, SPK-DS-17.
- Dépend de : rien.
- Portée :
  1. `forge.uid` et `backup_target` (migration, retour arrière), suppression de
     l'ancienne table `backup` ;
  2. le client S3 — dépendance tranchée ici sur mesure et justifiée au DAT (CLAUDE.md
     §19) ;
  3. la batterie V1 à V12, typée, avec cause et remède lisibles, chacune prouvée en
     échec par un cas distinct ;
  4. les cinq états, la sonde horaire (fil de fond à connexion propre), l'API
     `GET/PUT /v1/backup/target`, `POST …/verify`, `…/disable`, `…/enable`,
     `…/key/confirm`, `…/key/reveal`, toutes gardées par le mot de passe (sauf les
     lectures) ;
  5. la clé de sauvegarde : génération, affichage unique, confirmation par retape, bloc
     `cles/<id>.verif`, `forge.json` ;
  6. l'onglet *Forge → Sauvegarde externe* : état vide, modale de configuration
     (saisie → rapport → clé), avertissement de coquille ;
  7. MinIO épinglé dans la pile de développement, destination seedée par l'API.
- DoD : unitaires (chaque cause typée contre MinIO : mauvaise clé secrète, bucket
  absent, lecture seule, sans suppression, TLS invalide, hôte injoignable, horloge
  simulée) ; **API directe** : configurer, désactiver, afficher la clé et vérifier sans
  mot de passe sont refusés ; **aucun secret** dans une réponse, le journal ou un log
  (preuve par recherche) ; E2E depuis l'onglet au clavier, y compris le refus de
  clé non confirmée ; captures observées ; manuel, README, DAT, DESIGN_SYSTEM_APP,
  PROD_MIGRATIONS, changelog ; `@spec` / `@verifies`.
- **Reste, pour passer `[x]` : nécessite une action humaine** — la preuve contre le
  S3 réel du propriétaire (§67.13).
- **Découpage décidé le 2026-11-28** (l'unité tient en trois livraisons, chacune committée et vérifiée ; elle reste `[ ]` tant que la
  troisième n'est pas faite, et ne passe `[x]` qu'avec la preuve réelle) :
  **A. le socle** — migration (`forge.uid`, `backup_target`, suppression de `backup`), client S3 `boto3` (décision au DAT §67.13), la
  batterie V1 à V12 typée, chaque cause prouvée en échec contre un vrai MinIO ;
  **B. l'état et les routes** — les cinq états, la sonde horaire, `GET/PUT /v1/backup/target` et ses gestes gardés par le mot de passe,
  la clé de sauvegarde (génération, affichage unique, retape, `cles/<id>.verif`, `forge.json`) avec la construction STREAM du §67.4,
  audit et notification ; refus prouvés par requête directe, aucun secret dans une réponse ni un journal ;
  **C. l'écran et la pile** — l'onglet *Forge → Sauvegarde externe*, sa modale, MinIO épinglé dans la pile de développement et le seed,
  E2E au clavier, captures observées, manuel, DESIGN_SYSTEM_APP.
- **Livraison A faite le 2026-11-28** : migration 025 (17 preuves), `destination_s3.py` et la batterie V1–V12 (75 preuves, une cause typée par
  compte restreint contre un vrai MinIO), `boto3` dans le projet. Elle a attrapé un défaut au passage : la règle « http seulement vers le local
  ou le privé » s'appuyait sur `ipaddress.is_private`, qui range les plages de documentation parmi les privées. **Restent B puis C** ; l'unité
  reste `[ ]`.
- **Livraison B1 faite le 2026-11-28** : `sauvegarde_chiffrement.py` (la construction STREAM, la clé de sauvegarde, son identifiant, le bloc de
  vérification) — 46 preuves, dont le refus de chaque altération et un décodeur indépendant. **Reste B2** (l'état, la sonde horaire, les
  routes gardées, l'audit et la notification) **puis C**.
- **Livraison B2 faite le 2026-11-28** : `cible_sauvegarde.py` (états, garde, configuration vérifiée avant d'être enregistrée, clé montrée une
  fois / retapée / réaffichée, désactivation, sonde), les sept routes, la sonde horaire sur son fil, les trois actions de la liste fermée des
  alertes, le contrat d'API. 46 preuves contre un vrai MinIO, dont les refus par requête directe — le garde neutralisé les fait rougir.
  **Reste C** (l'écran, MinIO dans la pile de développement, le seed, l'E2E au clavier, les captures, le manuel, DESIGN_SYSTEM_APP), puis
  la preuve sur le S3 réel du propriétaire.
- **Livraison C faite le 2026-11-28** : l'onglet **Sauvegarde** (`forge-sauvegarde.js`, 26 preuves de composant), le câblage de la console, le parcours
  E2E contre un vrai MinIO (état vide → refus → clé → retape → gestes gardés → désactivation, refus par requête directe, clavier, 390 px), les
  captures **observées** (qui ont révélé trois défauts corrigés : la clé rognée dans un champ d'une ligne, un tableau dont le détail sortait de
  l'écran à 390 px, la barre d'onglets qui repoussait *Journal*), le chapitre M15, SPK-DS-56. **Passée `[~]`** : tout ce qui se prouve hors S3
  réel l'est. **Fait aussi le 2026-11-28** : MinIO dans la pile de développement et la destination seedée par l'API (point 7 de la portée,
  5 preuves du seed contre un vrai MinIO, la vraie commande rejouée). **Restent** : **la preuve contre le S3 réel du propriétaire — nécessite une action humaine** (§67.13) ; la relecture extérieure de la construction STREAM
  (due avant le `[x]` de SPK-162).

### [~] SPK-162 · Une génération : fiche, manifeste, chiffrement, export et envoi

- Spécification : `docs/DAT.md` §67.2 (le format, la règle de remplacement), §67.3,
  §67.4 (la construction), §67.5 · `docs/SCHEMA.md` §8 bis.
- Dépend de : SPK-160 (la décision de format), SPK-161 (la destination).
- Portée :
  1. `export_instance` / `import_instance` dans le protocole `IncusClient`, dans
     `UnixSocketIncus` et dans `FakeIncus` ;
  2. la **fiche** du Spark et sa preuve de complétude (§67.2) ;
  3. le flux chiffré par segments, et sa relecture ;
  4. l'envoi par parts, le manifeste **en dernier**, la validation, la règle de
     remplacement `⊆` et la suppression manifeste-d'abord ;
  5. `backup_generation`, `backup_generation_snapshot` (migration) ;
  6. `POST /v1/sparks/{nom}/backup` (une génération maintenant) et
     `GET /v1/sparks/{nom}/backup` (générations, couverture), journal
     `backup.generation`;
  7. **l'espace de travail, mesuré par SPK-160** : `sparkd` lit le flux d'export et l'envoie par
     parts sans le poser sur disque ; avant chaque export, l'attente d'espace compare l'espace
     libre de la racine (ou du volume de sauvegardes d'Incus) à `refer` + `usedbysnapshots`
     (DAT §67.7) ; la décision de poser `storage.backups_volume` sur le pool, que la
     racine de 200 Gio ne porte pas pour un gros Spark, est prise ici.
- DoD : unitaires — les **cinq altérations** du flux sont refusées (segment altéré,
  segments permutés, flux tronqué, mauvaise clé, objet déplacé), la règle `⊆` par
  tableau de cas (dont la restauration qui détruit `b`), la fiche qui échoue quand une
  table à `spark_id` n'est ni couverte ni exclue ; intégration contre MinIO — un
  envoi coupé laisse un orphelin ignoré et ses parts annulées, aucun octet de clair
  sur le S3 (lecture directe du bucket) ; **relecture de la construction par une
  personne qui n'en est pas l'auteur** ; preuve sur Incus réel par `make forge-vm`.
  Documents, `@spec` / `@verifies`.
- **Découpage décidé le 2026-11-28** : **A** — la fiche et sa preuve de complétude, le manifeste, l'identifiant, la règle de remplacement `⊆`, la
  migration 026 ; **B** — `export_instance` / `import_instance` (protocole `IncusClient`, `FakeIncus`, `UnixSocketIncus`), le flux d'export chiffré
  envoyé par parts sans passer par le disque, le manifeste en dernier, la validation, le nettoyage manifeste-d'abord, l'attente d'espace, les routes
  `POST/GET /v1/sparks/{nom}/backup`, le journal `backup.generation`. **Livraison A faite le 2026-11-28** : 31 preuves ; la preuve de complétude a
  désigné `sla`, `health_check` (apparues depuis le §67.2) et la table `backup_generation` elle-même.
- **Livraison B faite le 2026-11-28** : `export_instance` / `import_instance` (13 preuves : le double, et la FORME des requêtes du client réel), l'exécuteur et le fil
  (15 preuves contre un vrai MinIO, lecture directe du bucket), les routes et la couverture (10 preuves d'intégration par l'API, dont le redémarrage qui reprend), le
  briefing et le runbook de l'agent.
- **Preuve sur Incus réel faite le 2026-11-29** (machine virtuelle d'épreuve, Incus 7.6 + ZFS miroir réels, MinIO réel : épreuve de SPK-166) : une génération demandée par la route produit un VRAI export `optimized` (378 Mio chiffrés, 4 objets au S3 : export, manifeste, clé vérificatrice, fiche), relu et rejoué par une récupération qui retrouve les octets (empreinte comparée au manifeste). **Restent, et nécessitent une action humaine** : la décision sur `storage.backups_volume` (un export de plusieurs Gio sur la racine de 200 Gio de la Forge réelle — la machine virtuelle n'en pose pas) ; la relecture extérieure de la construction STREAM (due avant le `[x]`) ; la preuve contre le S3 réel (SPK-161).

### [~] SPK-163 · Sauvegarder d'office, ressayer, prévenir le propriétaire

- Spécification : `docs/DAT.md` §67.7, §67.9, §67.6 (« remonter au propriétaire ») ·
  §47.2 (la liste fermée) · §21.5 bis · §52.2.
- Dépend de : SPK-162.
- Portée :
  1. `backup_job` (migration) et le fil d'exécution, une génération à la fois, repris
     au redémarrage ;
  2. les déclencheurs : instantané créé (calme de 10 min), finalisation de la
     destination, « Sauvegarder maintenant » ;
  3. la reprise à 5 min / 15 min / 1 h / 6 h, « Réessayer maintenant », l'attente
     d'espace, le plafond de débit ;
  4. `backup.degraded` et `backup.healed` : transitions, rappel de 24 h, **exception
     nommée** dans `notification.py`, vocabulaire du journal, preuve de fermeture de
     la liste ;
  5. l'avertissement de coquille, tant que la cause dure.
- DoD : unitaires (déclencheurs, calme, backoff, transitions sans doublon, aucun
  message sur un échec isolé, file reprise après redémarrage) ; intégration — MinIO
  arrêté puis relancé, la génération reprend et aboutit, **un seul** message de panne
  et **un seul** de rétablissement partent ; la panne de tous les canaux ne bloque
  rien (§47.5) ; E2E avec captures ; documents, `@spec` / `@verifies`.
- **Découpage décidé le 2026-11-28** : **A** — `backup_job` (migration 027), la file, les déclencheurs (instantané + calme, finalisation, maintenant), la reprise et « Réessayer
  maintenant », l'attente d'espace ; **B** — `backup.degraded` / `backup.healed` (transitions de la destination, trois échecs consécutifs tous Sparks confondus, rappel de 24 h,
  exception nommée dans `notification.py`, vocabulaire du journal, preuve de fermeture de la liste), l'intégration « MinIO arrêté puis relancé : un seul message de panne, un
  seul de rétablissement », l'E2E avec captures. **Livraison A faite le 2026-11-28** : 20 preuves de la file (l'exécuteur scripté), 5 d'intégration par l'API contre un vrai
  MinIO. **Livraison B faite le 2026-11-28** : `backup.degraded` / `backup.healed` sur transition (sonde, ou trois échecs d'envoi consécutifs tous Sparks confondus ; rappel de 24 h ;
  exception nommée du runtime ; la liste fermée comparée entière), une destination dégradée qui continue de recevoir et se rétablit par l'envoi qui aboutit, l'écran qui dit « trois
  envois de suite ont échoué » ; 17 preuves (registre seul, puis contre un vrai MinIO arrêté et relancé avec un vrai webhook : UN message de panne, UN de rétablissement, la panne
  des canaux ne bloque rien), E2E avec capture observée. **Restent** : la preuve sur une Forge RÉELLE (OP-56, **nécessite une action humaine**) ; le réglage du plafond de débit
  par le propriétaire (fait par SPK-165) ; le vocabulaire du journal n'est pas traduit par décision (§21.5 bis).

### [x] SPK-164 · La coche « Sauvegarde externe » de chaque instantané, et la destruction qui la lit

- Spécification : `docs/DAT.md` §67.8 · §19.5 · DESIGN_SYSTEM §1.5, §6.22, §6.23 ;
  DESIGN_SYSTEM_APP SPK-DS-29, SPK-DS-26 · `docs/SCHEMA.md` §8 bis
  (`backup_generation_snapshot`) · manuel M9.
- Dépend de : SPK-162, SPK-163.
- Portée :
  1. la marque et le bouton à côté de chaque instantané, aux quatre états, plus la
     coche globale du Spark ;
  2. « Sauvegarder maintenant » depuis ✗ ; le détail et « Vérifier » depuis ✓ ;
  3. la confirmation de destruction qui liste les marques et offre « Prendre un dernier
     instantané et le sauvegarder », geste séparé ; le message de sortie qui nomme la
     dernière sauvegarde ;
  4. le seed : un ✓, un ✗ planifié, un échec, un en cours, un Spark détruit
     récupérable.
- DoD : unitaires et E2E au clavier ; **rien n'est vert avant que le manifeste existe**
  (preuve) ; la couleur n'est jamais seule (§1.5) ; captures sur les formats d'écran
  usuels, données longues comprises ; le §19.5 respecté dans les libellés ; M9 mis à
  jour avec captures renouvelées.
- **Découpage décidé le 2026-11-28** : **A** — le service : `couverture` rend, pour chaque instantané, sa marque (`sauvegarde` / `non_sauvegarde` / `en_cours` /
  `destination_en_panne`) et son détail, et si les marques sont visibles (destination finalisée) ; la progression de l'envoi (en mémoire du fil, sans migration) ;
  `POST /v1/sparks/{nom}/backup/verify` (relit le manifeste et la taille de l'objet) ; la réponse de la destruction qui porte la dernière sauvegarde du Spark détruit ;
  contrat, briefing et runbook. **B** — l'onglet *Instantanés* : la marque à côté de chaque instantané, la coche globale, ✗ → « Sauvegarder maintenant », ✓ → détail et
  « Vérifier » ; le seed ; M9 ; la règle SPK-DS. **C** — la destruction : la confirmation qui liste les marques, « Prendre un dernier instantané et le sauvegarder » (geste
  séparé, avec sa progression dans le flux), le message de sortie qui nomme la dernière sauvegarde. Le lien vers la **récupération** n'est offert qu'avec SPK-166 : le message
  de sortie nomme la sauvegarde et dit que la récupération n'est pas encore offerte par la console.
- **Livraison A faite le 2026-11-28** : le service (marques et détail dérivés, destination, génération courante, progression en mémoire, `POST /v1/sparks/{nom}/backup/verify` en cinq
  lignes, `last_backup` dans la réponse d'une destruction) ; 25 preuves du registre seul, 14 contre un vrai MinIO abîmé par lecture/écriture directe, 10 par l'API ; contrat, briefing et
  runbook de l'agent, OP-57. **Livraison B faite le 2026-11-28** : l'onglet *Instantanés* (une marque par ligne aux quatre états, le détail dans le flux, la coche globale,
  ✗ → « Sauvegarder maintenant », ✓ → détail et « Vérifier », le suivi qui relit tout seul), le seed (✓, ✗ planifié, ✗ échec par une panne réellement injectée, un Spark détruit
  récupérable), M9 avec captures, SPK-DS-57 ; 35 preuves de composant, un parcours E2E depuis la liste des Sparks (S3 coupé, puis **gelé** pour « en cours »), captures
  observées à 1440 px et 390 px ; un défaut corrigé (l'ordre des générations se lisait à l'identifiant, trié à la seconde). **Reste** : C (la destruction : la confirmation qui
  liste les marques, « Prendre un dernier instantané et le sauvegarder », le message de sortie). Le seed ne montre pas « sauvegarde en cours » (voir DAT §67.13) : le E2E, si.
- **Livraison C faite le 2026-11-29 — l'unité est complète** : la confirmation de suppression liste chaque instantané avec sa marque, dit la perte, offre « Prendre un dernier instantané et le
  sauvegarder » (geste séparé, progression dans le flux, ne détruit rien) et laisse détruire quand même ; le message de sortie nomme la dernière sauvegarde (la récupération n'est pas promise : SPK-166) ;
  la frappe du nom survit à une repeinture ; 22 preuves de composant, de fiche et de liste ; le parcours E2E au clavier détruit deux Sparks du seed à l'écran, avec un nom d'instantané de 62 caractères
  à 390 px ; M10, SPK-DS-57. **Ce que `[x]` ne couvre pas** : l'export sur un Incus réel et le S3 réel (SPK-162, SPK-161 : `make forge-vm`, action humaine) ; la récupération (SPK-166).

### [x] SPK-165 · La fenêtre de gestion complète : inventaire, vérification, réglages, purge

- Spécification : `docs/DAT.md` §67.10 · DESIGN_SYSTEM §6.27, §6.13, §6.23 ;
  DESIGN_SYSTEM_APP SPK-DS-17, SPK-DS-26.
- Dépend de : SPK-162, SPK-164 (la lecture de l'inventaire et les marques).
- Portée :
  1. les cinq sections (*État*, *Sparks sauvegardés*, *Travaux*, *Réglages*, *Clé*) et
     leur composition, fixée après lecture intégrale du design system ;
  2. l'inventaire lu sur S3, mis en cache, daté ; les anciennes générations conservées
     et ce qu'elles portent seules ; les octets retenus ;
  3. « Vérifier » et « Vérifier en profondeur » ;
  4. les réglages : plafond de débit, désactiver, réactiver, changer de destination
     (avec l'avertissement du §67.6) ;
  5. la **purge** : confirmation dans le flux, frappe du nom du Spark, mot de passe de
     garde, journal et notification `backup.purge` ;
  6. le bandeau « N Sparks sauvegardés ne sont pas sur cette Forge ».
- DoD : unitaires ; API directe — la purge sans mot de passe est refusée ; E2E au
  clavier ; états chargement / vide / erreur par section ; captures ; manuel, DESIGN_SYSTEM_APP
  (une règle SPK-DS), changelog.
- **Découpage décidé le 2026-11-29** (décisions écrites au DAT §67.10, « Décisions d'écriture ») : **A** — les réglages (`PUT /v1/backup/target/settings` : le plafond de débit, gardé) et la
  **purge** (`POST /v1/backup/purge` : le mot de passe de garde ET le nom du Spark frappé, appliqués par le serveur ; le manifeste d'abord ; `backup.purge` journalisé et notifié) ; **B** — l'inventaire
  lu sur le S3, daté, mis en cache (migration 028), avec les anciennes générations conservées, ce qu'elles portent seules, les octets retenus et le compte des Sparks qui ne sont pas sur cette
  Forge ; **C** — « Vérifier en profondeur » (travail de la file, téléchargement, déchiffrement, SHA-256 comparé au manifeste ; résultat gardé) ; **D** — l'onglet : les cinq sections, leurs états
  chargement / vide / erreur, la purge dans le flux, les réglages en modale, le bandeau ; E2E contre un vrai MinIO ; manuel, SPK-DS.
- **Livraison A faite le 2026-11-29** : `PUT /v1/backup/target/settings` et `POST /v1/backup/purge` ; 20 preuves contre un vrai MinIO — les refus (mot de passe, nom, génération inconnue ou d'un autre Spark, en
  cours, destination inactive, génération distante) par requête directe avec le bucket relu intact ; l'ordre manifeste → export → registre prouvé par un espion ; le plafond qui ralentit réellement ;
  `backup.purge` dans la liste fermée des alertes ; briefing, runbook, contrat, OP-58.
- **Livraison D décidée le 2026-11-29** (DAT §67.11, « livraison D ») : une modale limitée à la section, trois étapes dans la même surface (choix et contrôles, déroulé, rapport), trois portes (le bouton de chaque Spark, le message de sortie d'une destruction, le bandeau) ; la section *Clé* gagne les clés de lecture (liste, retrait, ajout par
  `POST /v1/backup/read-keys`) ; le seed fait vivre une seconde Forge réelle (`--autre-forge`) ; le parcours E2E canonique du §67.15 (sans le « témoin », qui exige un vrai disque : action humaine).
- **Livraison E faite le 2026-11-29** : `docs/CONTINGENCE.md` §6 « Perte de la Forge : récupérer depuis la sauvegarde externe » (ce qu'il faut avoir avant — la clé gardée ailleurs —, ce que la sauvegarde porte et ne porte pas, le geste en sept temps, quand ça se passe mal) — **écrit et prouvé sur la pile de preuve, NON JOUÉ sur une Forge réelle**, et dit tel ; le §1 et le §3 du même document corrigés ; manuel M15 et M10 ; README.
  **SPK-166 reste `[~]`** : tout le code, les tests et les documents sont livrés, et le parcours du §67.15 a été **joué sur un Incus 7.6 réel** (voir « Preuve sur Incus réel » ci-dessous). Ce qui manque est **hors de portée d'une session** et **nécessite une action humaine** — le même parcours sur la **Forge de production** (Incus 7.4 documenté), l'import d'un export de plusieurs Gio, la mesure du coût d'un export pour les Sparks voisins (critère de SPK-160, feu vert écrit), et la preuve contre le S3 réel du propriétaire.
- **Preuve sur Incus réel faite le 2026-11-29** (machine virtuelle d'épreuve : Ubuntu 26.04, Incus 7.6 et pool ZFS miroir réels, MinIO réel ; épreuve `e2e/forge-vm/epreuves/spk166-recuperation.mjs`, `make forge-vm ARGS="--epreuve spk166-recuperation"`, verdict VERT en 289 s) : une génération réelle (export et manifeste au S3), le Spark détruit, les onze contrôles qui passent, la récupération par la console jusqu'au rapport, le Spark de retour **arrêté avec son identité d'origine**, l'instantané choisi seul porté par l'instance, **le témoin** (le fichier écrit avant l'instantané est là, celui d'après n'y est plus), la garde ZFS du volume retirée, le S3 relu intact (4 objets avant et après), puis **la copie `<nom>-recupere` qui démarre à côté de l'original en marche**, avec une MAC neuve et les deux témoins ; captures observées (`e2e/captures/spk166-vm-*.jpg`). **Trois défauts d'Incus réel trouvés et corrigés** (invisibles au double) : Incus 7.6 refuse la clé de configuration inconnue `volatile.spark.restoring` (marqueur de restauration, retiré — il n'était lu par personne) ; le `raw.lxc` d'une copie portait les chemins de cgroup de l'original (`cgroup.rebaser_raw_lxc`, 4 preuves) ; l'épreuve entrait en collision avec un Spark du banc (renommée). **Cela clôt, pour l'unité, les preuves « Incus réel » du DoD** (la copie démarre, le témoin, la voie du volume de SPK-168) ; reste ce que la machine virtuelle ne peut pas montrer : la Forge de production (Incus 7.4 documenté), un export de plusieurs Gio (celui-ci : 378 Mio), le retrait de ports publiés et de réseaux privés d'un import réel, le coût pour les Sparks voisins, le S3 réel.
- **Livraison D faite le 2026-11-29** : l'écran (DAT §67.11, « Réalisé (SPK-166, livraison D) ») — la modale en trois étapes, les trois portes, l'engagement qui se désactive à la frappe, les clés de lecture de la section Clé, `POST /v1/backup/read-keys`, le seed `--autre-forge` ; 36 preuves de composant, le parcours E2E canonique contre un vrai MinIO (dont une AUTRE Forge réelle), captures
  observées à 1440 et 390 px, manuel M15 et M10, SPK-DS-59.
- **Livraison C faite le 2026-11-29** : migration 031 (`backup_read_key`, `backup_recovery.source_*`) ; la source par `forge_uid` + `spark_id` + `generation`, retrouvée par liste, grammaires validées ; R2 « clé » avant le manifeste, contre `cles/<id>.verif` ; la clé saisie nulle part ; la clé de lecture gardée sur coche avec le mot de passe de garde
  (`403` d'abord, rien si la clé ne passe pas), `backup.read_key` notifié, liste et retrait gardé ; lignes R1 à R11 ; 37 preuves dont **deux Forges réelles** sur un MinIO et sept mutations qui rougissent chacune une preuve.
- **Livraison C décidée le 2026-11-29** (DAT §67.11, « livraison C ») : la source par `forge_uid` + `spark_id` + `generation` (le dossier retrouvé par LISTE, aucune clé d'objet composée d'un texte non reconnu) ; le contrôle R2 de la clé, avant tout manifeste, contre `cles/<id>.verif` ; la clé
  saisie jamais écrite ; la clé de lecture gardée sur coche explicite avec le mot de passe de garde (migration 031, `backup.read_key` notifié) ; lignes de contrôle renumérotées R1 à R11.
- **Livraison B faite le 2026-11-29** : `sauvegarde_inventaire.py` et la migration 028 ; `GET/POST /v1/backup/inventory` (lu sans déchiffrer, mis en cache, daté, la dernière lecture rendue quand le S3 est muet) ;
  les anciennes générations conservées, ce qu'elles portent seules, les octets retenus, le compte des Sparks qui ne sont pas sur cette Forge ; la purge d'un export sans manifeste ; 14 preuves contre un vrai MinIO
  dont l'identité et les objets d'une autre Forge écrits sous le produit ; OP-59.
- **Livraison C faite le 2026-11-29** : la migration 029 ; `POST /v1/sparks/{nom}/backup/verify-deep` (un travail de la file, jamais concurrent d'une génération, à la demande) et `GET /v1/backup/jobs` (ce qui court, attend, issues récentes) ; 12 preuves contre un vrai MinIO,
  dont **un bit changé dans un objet de même taille** que « Vérifier » déclare conforme et que la vérification en profondeur rougit ; briefing, runbook, OP-60.
- **Livraison D faite le 2026-11-29 — l'unité est complète** : les cinq sections de l'onglet (*État*, *Sparks sauvegardés*, *Travaux*, *Réglages*, *Clé*), le bandeau, Vérifier / Vérifier en profondeur / Purger dans le flux (frappe du nom, mot de passe jamais
  retenu), le plafond de débit en modale, le suivi des travaux ; le seed (ancienne génération conservée, vérification en profondeur, Spark détruit au bandeau) ; 33 preuves du composant ; le parcours E2E depuis la liste des Sparks contre un vrai MinIO, **dont
  les refus du serveur par requête directe (bucket relu intact) et une purge réelle relue au S3** ; captures observées à 1440 et 390 px ; manuel M15 (« La fenêtre de gestion »), SPK-DS-58. **Trois défauts vus aux captures et corrigés** : une génération dont l'export a disparu
  s'affichait « sans manifeste » (cause propre `export`) ; un registre qui tient pour valide ce que le S3 n'a plus n'était pas contredit en texte ; le message « Purge faite » vivait sous le bloc du Spark purgé, qui disparaît (désormais en haut de la section).
  **Ce que `[x]` ne couvre pas** : « Récupérer » (SPK-166) ; la lecture d'un gros bucket et le coût d'une vérification en profondeur sur un S3 réel (non mesurés) ; « Réessayer maintenant » est prouvé par l'API et le composant, pas par le parcours.

### [~] SPK-166 · Récupérer un Spark depuis la sauvegarde externe

- Spécification : `docs/DAT.md` §67.11, §67.4 (clés de lecture), §14.2 · `docs/DAT.md`
  §35 (protection) · `docs/CONTINGENCE.md` (à étendre).
- Dépend de : SPK-162, SPK-165, SPK-168 (le retour à un instantané choisi).
- Portée :
  1. les contrôles préalables, l'admission control par la fonction de création, le
     nom, l'adresse ;
  2. le registre d'abord, l'import en flux avec comparaison de l'empreinte, la reprise
     de l'identité, le rattachement des instantanés, le retour à un instantané choisi ;
  3. la fiche rattachée ligne par ligne, chaque conflit rapporté ; le Spark rendu
     arrêté ; le rapport ; `backup.recover` et sa notification ;
  4. une autre Forge du même bucket : le sélecteur, la clé demandée, la clé de lecture
     conservée sur coche ;
  5. les trois portes (fenêtre, message de destruction, bandeau de connexion).
- DoD : unitaires (chaque étape défaite à l'échec, capacité refusée sans rien
  écrire, nom pris, empreinte différente) ; intégration contre MinIO et Incus réel ;
  **E2E du parcours canonique du §67.15** : détruire un Spark, le récupérer, retrouver le
  témoin d'avant l'instantané et perdre celui d'après ; une Forge neuve (registre
  vide) qui récupère avec la seule clé ; **la récupération d'une COPIE à côté de
  l'original démarre** (le remède de SPK-160 — `volatile.eth0.hwaddr` effacé — est ici
  éprouvé, il ne l'a pas été) ; le retour à un instantané choisi passe par la voie du
  volume (dépend de SPK-168) ; **avant la première mise en production, le coût d'un
  export pour les Sparks voisins est mesuré sur la Forge réelle** (critère (c) de
  SPK-160, action humaine, feu vert écrit) ; `CONTINGENCE.md`, manuel, README, changelog ;
  **le lot clos** : `[x]` seulement après la preuve contre le S3 réel du propriétaire
  (action humaine).
- **Découpage décidé le 2026-11-29** (décisions écrites au DAT §67.11, « Décisions d'écriture », puis « livraison B » le même jour : l'instance importée est purgée de la configuration réseau de l'original, le rapport suit l'ordre des dépendances F11 réseaux, F12 routes, F13 ports, F14 protection, un contrôle R10 dit les conflits avant le geste) : **A** — le noyau : les contrôles sans rien écrire (`POST /v1/backup/recover/preview`), puis la récupération d'un Spark de CETTE Forge
  (`POST /v1/backup/recover`) — le registre d'abord, l'import en flux avec l'empreinte comparée AVANT de déclarer quoi que ce soit, les instantanés rattachés, le retour à un instantané choisi, la ligne `spark` et ce que le registre porte
  seul (clés SSH, environnement et secrets rechiffrés, sélections, notes, projets, sondes, SLA), le Spark rendu **arrêté**, le rapport, `backup.recover` notifié ; migration 030 (`backup_recovery`) ; **B** — ce qui touche à l'extérieur, **appliqué
  seulement sans conflit et chaque conflit nommé** : routes, ports publiés, réseaux privés, la protection ; **C** — une autre Forge du même bucket : le sélecteur, la clé de sauvegarde demandée et vérifiée contre `cles/<id>.verif` AVANT tout
  téléchargement, la clé de lecture gardée sur coche ; **D** — l'écran (les trois portes : la fenêtre, le message de sortie d'une destruction, le bandeau) et le parcours canonique du §67.15 en E2E ; **E** — `docs/CONTINGENCE.md`, le manuel, le README.
- **Livraison B faite le 2026-11-29** (DAT §67.11, « livraison B » puis « Réalisé ») : réseaux privés (F11), routes (F12), ports publiés et liens (F13), protection restituée telle quelle en dernier (F14), chacun par la fonction du geste
  ordinaire ; un conflit nommé et jamais résolu, un réseau absent jamais créé, le contrôle R10 qui le dit avant le geste, une route ou un port refusé par Caddy ou Incus enregistré et dit « non appliqué » ; l'instance importée purgée
  de la configuration réseau de l'original (proxys, NIC) et `eth0` sur l'adresse du registre ; 31 preuves, dont huit mutations qui rougissent chacune une preuve.
- **Livraison A faite le 2026-11-29** (DAT §67.11, « Réalisé ») : migration 030 ; `POST /v1/backup/recover/preview` (neuf contrôles, **rien d'écrit — pas même au journal**), `POST /v1/backup/recover` (`202`, un fil de fond),
  `GET /v1/backup/recoveries/{id}` ; le registre d'abord, l'import en flux, l'empreinte comparée au manifeste, l'identité reprise ou la copie `<nom>-recupere` (MAC effacée par la nouvelle `unset_instance_config`), le retour à
  un instantané choisi, la fiche rattachée ligne par ligne (secrets rechiffrés avec le coffre de cette Forge), le Spark rendu arrêté, chaque étape défaite à l'échec, un redémarrage en pleine récupération rendu en erreur,
  la file de sauvegarde retenue pendant une récupération ; `backup.recover` (le geste, notifié) et `backup.recovered` (l'issue, runtime) ; 22 preuves contre un vrai MinIO dont une mutation par décision ; un défaut d'ordre des
  instantanés (même seconde) trouvé et corrigé ; briefing, runbook, contrat, OP-62. Ce que la livraison A laissait (livré depuis : l'extérieur par B, une autre Forge par C, l'écran par D, `CONTINGENCE.md` et le manuel par E). **Toujours vrai** : les modes CPU à cœurs attribués, `dedicated` et `shared-pinned`, sont refusés par R7.

### [x] SPK-167 · L'identité SSH d'un Spark rootless appartient au compte rootless

**Défaut signalé par le responsable le 2026-11-10** : sur un Spark amorcé en rootless,
l'identité est créée sous `/root/.ssh/id_ed25519`, donc le compte `spark-docker`
— celui qui fait tourner la pile et qui clone — ne peut pas s'en servir. Classé grave :
la console affiche une clé que l'exploitant pose chez GitHub, et le clone échoue sans
que rien n'indique pourquoi.

- Spécification : `docs/DAT.md` **§17.6** (le compte qui présente l'identité), §17.5
  (la clé privée naît dans la cellule), §42.2 bis (le mode est une observation), §42.2 ter
  et §42.2 quater (ce que le compte rootless doit pouvoir lire ; le dossier reste à root) ·
  `docs/MANUAL_PLAN.md` M6 · `docs/manuel/M6-acces.md`.
- Corrige : SPK-74 (qui posait le chemin en dur) ; dépend de SPK-94 et SPK-95.
- **Règle.** Mode relevé `rootless` : la paire vit dans
  `/home/spark-docker/.ssh/` (`spark-docker`, clé `0600`, publique `0644`, dossier
  `root:spark-docker 0750` inchangé). Sinon : `/root/.ssh/`, comme avant. Le relevé et la
  création lisent le **même** chemin ; `path` rend celui du compte.
- **Une identité déjà posée sous `/root` d'un Spark rootless** (l'état laissé par le
  défaut) : créer sans remplacement donne au compte une **copie de la même paire**, donc la
  clé de déploiement déjà posée reste valide ; la copie de `root` n'est ni déplacée ni
  supprimée. Lire n'écrit rien : le relevé rend `absente` tant que ce geste n'a pas eu lieu.
- Ce que l'unité ne fait pas : elle ne gère pas `known_hosts` (non mesuré sur une Forge
  réelle), ne change ni l'écran ni le contrat d'API — le champ `path` existait. La remise
  d'office de la clé de `root` au compte, qu'elle ne faisait pas, est l'objet de SPK-213
  (l'amorçage rootless la fait, DAT §17.7).
- DoD : un test unitaire prouve que le script de création vise le foyer du compte en
  rootless et `/root` sinon, et le **joue pour de vrai** (le shell réel, `ssh-keygen`
  réel) : refus d'écraser, remplacement, reprise de la paire de `root` ; une preuve dans une
  conteneur Debian 13 montre que le compte `spark-docker` **lit** la clé (`ssh-keygen -y`
  sous ce compte) alors qu'il ne le pouvait pas sous `/root` ; un test d'API sur un Spark
  réellement amorcé en rootless couvre créer / relire / refus / remplacer / reprise, et le
  même Spark enraciné garde `/root` ; un parcours E2E crée l'identité depuis l'écran des
  clés d'un Spark rootless et lit le chemin du compte ; la vérification visuelle part de
  l'accueil, à la souris et au clavier ; manuel M6, README, changelog.
- **Établi le 2026-11-10 (code et diagnostics).** 28 preuves `pytest` neuves (le vrai `sh` et
  `ssh-keygen`, l'API sur un Spark amorcé en rootless) et 6 dans un conteneur Debian 13 où
  `spark-docker` s'authentifie auprès d'un vrai `sshd` avec la paire reprise ; la suite
  `sparkd` entière passe (1843) ; une mutation du `chown` rougit 6 preuves. Le parcours E2E
  « sur un Spark rootless, l'identité est créée POUR LE COMPTE qui clone » passe (créé au
  clavier, chemin du compte lu à l'écran, commande passée à la cellule et ligne de journal
  constatées) ; captures `e2e/captures/spk167-*.jpg` observées, bureau et mobile. Campagne
  complète : 152 sur 155, les trois rouges étant **les mêmes sur le code du commit
  précédent** (`docs/INCONSISTENCY_REPORT.md`).
- **Clos le 2026-11-10 — déployé sur la Forge `spark-experiment` (OP-42, commit `ae21a9dbf`) et
  éprouvé dessus avec un Spark JETABLE**, par la console réelle, depuis l'accueil
  (`make forge-reelle SCRIPT=spk167-identite`, captures `spk167-reelle-*.jpg` observées) :
  1. identité créée avant l'amorçage : `/root/.ssh/id_ed25519` ; amorçage rootless (Docker 29.9.3) ;
  2. la console dit « Aucune identité » (le compte n'en a pas), « Créer l'identité » au clavier la
     **reprend** : même empreinte, chemin `/home/spark-docker/.ssh/id_ed25519` ;
  3. dans le terminal de la console, **sous `spark-docker`** : `spark-docker:spark-docker 600`,
     `ssh-keygen -y` dérive la même empreinte, et **`git clone ssh://…` aboutit** contre un `sshd`
     de la cellule qui n'accepte que cette clé ;
  4. « Remplacer… » (frappe du nom) : clé neuve chez le compte, et le clone aboutit encore.
  Le Spark jetable est supprimé, la capacité rendue (CPU 3,75/4,0 avant et après), l'identité de
  `crm` — reprise par la console — intacte.
  **Mesuré** : le compte ne peut pas écrire `known_hosts` (dossier à root) ; `ssh` avertit
  (« Failed to add the host to the list of known hosts »), le fichier n'est jamais créé, et
  l'authentification et le clone réussissent (`StrictHostKeyChecking=accept-new`).
  **Non mesurés, et hors de cette unité** : un clone contre GitHub réel, le mode `ask` hors
  terminal, et l'usage de la clé *dans la cellule de `crm`* (relue par `sparkd`, pas exercée).


### [~] SPK-168 · La restauration qui accepte la perte d'instantanés plus récents lève la garde par le volume

**Défaut trouvé par la mesure de SPK-160, le 2026-11-10** (journal), sur Incus 7.6.0 — hors
du périmètre de cette unité, consigné ici et **non corrigé**.

`sparkd/incus.py` (`restore_snapshot(force=True)`) lève la garde du DAT §19.1 en posant
`zfs.remove_snapshots` sur le **périphérique `root`** de l'instance, par un `PATCH`. Incus 7.6
**rejette** cet appel : `Invalid device option "zfs.remove_snapshots"` — mesuré avec le corps
littéral de `sparkd`, sur une instance à 5 instantanés (2 essais). Conséquence : « Restaurer
en perdant ces instantanés » (SPK-13, DAT §26.5) échoue sur une Forge en 7.6, et le retour à
un instantané choisi de SPK-166 en dépend. **La voie qui fonctionne a été mesurée** :
`incus storage volume set <pool> container/<nom> zfs.remove_snapshots=true`, la restauration,
puis le retrait de l'option — il reste `s1 s2`, avec les données d'avant la réécriture.

- Spécification : `docs/DAT.md` §19.1 (note mesurée), §26.5 · SPK-13.
- Dépend de : rien. **Précède** SPK-166.
- Portée : (1) la preuve **rouge d'abord**, sur un Incus réel (`make forge-vm`, épreuve) ;
  (2) l'option de volume dans le protocole `IncusClient`, `UnixSocketIncus` et `FakeIncus` ;
  (3) la garde est **reposée dans tous les cas**, comme aujourd'hui (`finally`) ; (4) établir
  si la Forge accepte l'ancien appel — elle est documentée en Incus 7.4 : régression de
  version, ou défaut ancien masqué par un `FakeIncus` qui ne valide rien.
- Non établi : le comportement d'Incus 7.4.
- DoD : preuve rouge puis verte sur Incus réel ; unitaires ; DAT §19.1 ; changelog ;
  `@spec` / `@verifies`.
- **Code fait le 2026-11-29** : `UnixSocketIncus.restore_snapshot(force=True)` pose puis RETIRE `zfs.remove_snapshots` sur le **volume** (pool et type relus d'Incus, lecture-modification-écriture), reposé même après un échec, dit
  quand il ne peut pas l'être ; 9 preuves de la FORME des requêtes (aucun appel au périphérique `root`, les autres options du volume conservées, une machine virtuelle, une instance sans pool refusée) ; DAT §19.1 ; OP-61 ;
  la mesure `spk160-export` de `make forge-vm` gagne deux verdicts qui rejouent la séquence.
- **Preuve sur Incus réel faite le 2026-11-29** (machine virtuelle d'épreuve, Incus 7.6 + ZFS miroir réels) : **rouge** — l'ancien appel est rejeté par Incus 7.6 (`Invalid device option "zfs.remove_snapshots"`, mesuré par SPK-160 avec le corps littéral de `sparkd`) ; **vert** — la séquence du volume aboutit (épreuves `spk160-export` et `spk166-recuperation`) : il ne reste que l'instantané choisi, les données sont celles d'avant, l'option du volume n'est plus posée. **La preuve a aussi trouvé un second défaut, que le double ne pouvait pas voir** : `restore_snapshot(force=True)` posait un marqueur `volatile.spark.restoring` que personne ne lisait et qu'Incus 7.6 refuse (clé inconnue) — il est retiré, avec une preuve unitaire dont l'hôte de test refuse les clés inconnues. **Non établi, et sans moyen de l'établir ici** : le comportement d'Incus 7.4 (version documentée de la Forge de production : le banc est en 7.6) — **nécessite une action humaine** au déploiement d'OP-61 (vérification dans le contrat). L'unité reste `[~]` pour cette seule raison ; SPK-166 en dépend pour « le retour à un instantané choisi ».

---

## Lot 10 — Ce qui sort d'un Spark

**Demandé par le responsable le 2026-12-01** : « tout ce que je veux c'est maîtriser ce qui sort et qui rentre des
Sparks, avec le même système des `.?` pour les suggérer ». Il a donné la **priorité** à ce lot. Contrat :
`docs/DAT.md` **§78**, écrit et committé avant le code. Trois arbitrages du responsable, le même jour (§78.3) : un
socle de sortie TCP 22, 80, 443 et ICMP pour tous les Sparks, y compris ceux qui existent déjà ; un Spark peut ouvrir
au-delà (union) ; **aucun filtre d'entrée par Spark**, car l'entrée se fait déjà uniquement par les routes, les ports
publiés et les liens privés. Ce lot reprend `docs/EXPLORATION_EGRESS.md`.

**Confirmé le même jour** : les décisions du DAT §78.13, et « code-le, et une fois déployé tu peux suggérer les egress
pour chaque Spark et Forge afin de ne pas disrupter les fonctionnements actuels ». D'où l'état « sortie filtrée »
(§78.5 bis) : un Spark existant reste non filtré jusqu'au geste de son propriétaire, et le relevé propose (SPK-197).
Les scans de sécurité des Forges, qui conditionnaient tout geste sur une Forge (§78.3, arbitrage 5), sont terminés et
propres : le responsable l'a confirmé le 2026-12-01.

**Précisé le même jour, troisième message** : « après mon déploiement, tu ajoutes les suggestions egress pour
récupérer la connectivité perdue en fonction du contenu de chaque Spark, et tu rétroportes le changement sur chaque
sous-dossier projet du parent ». Arbitré : le parc existant est **filtré au déploiement** (SPK-202) ; l'agent rétablit
ensuite ce que chaque Spark emploie, depuis son contenu, **sans attendre d'acceptation**, et déclare ces sorties dans le
dépôt de chaque projet (SPK-203). DAT §78.3, arbitrages 4 et 6.

Ordre : SPK-193, SPK-194, SPK-195, SPK-202, puis le déploiement (OP-63) et SPK-203. SPK-196 vient ensuite.

### [~] SPK-193 · Le registre des sorties et son application par les ACL d'Incus

- Spécification : `docs/DAT.md` **§78.2 à §78.6**, §78.8, §78.10, §78.11 · `docs/SCHEMA.md` (table `egress_rule`, à
  écrire avec la migration).
- Dépend de : SPK-109 (isolation), SPK-111 (ports publiés en `nat=true`).
- Portée : la table et sa migration, le socle posé par la migration ; l'état `egress_filtered` (§78.5 bis : les
  Sparks existants à `0`, les nouveaux à `1`) et le geste « Filtrer la sortie » ; le rendu de l'ACL du socle et de
  l'ACL de chaque Spark, régénérées en entier ; les clés `security.acls*` de l'`eth0` d'un Spark filtré seulement
  (défauts `reject` en sortie et `allow` en entrée ; `ipv4_filtering` est déjà posé par SPK-109) ; la suppression de
  l'ACL avec le Spark ; l'API du §78.8 hors propositions ; le contrôle de préflight ; l'opération de
  `docs/PROD_MIGRATIONS.md` ; le §44.2 quinquies réécrit et le briefing.
- **Premier livrable : les mesures M1 à M5 sur la machine du banc.** **Fait le 2026-12-01, toutes vertes** (Incus 7.7,
  `e2e/forge-vm/epreuves/spk193-mesures.mjs`) : les ACL d'Incus sont retenues, le repli du §78.6 n'est pas pris.
- DoD : preuves unitaires du rendu ; API contre le vrai registre (audit, `423` par requête directe, `404`) ; M1 à M5
  rejouées par une épreuve de la machine ; le briefing nomme `firewall.?`, prouvé par un test.
- **État au 2026-12-01 : implémenté et vérifié hors production, `[~]` jusqu'au déploiement (OP-63).** Prouvé : la
  migration 032 (le socle, `egress_filtered` à 0 sur un registre existant, à 1 pour un Spark neuf), `sortie.py`
  (validation, couverture « déjà ouverte », rendu de l'ACL), les ACL posées AVANT l'instance et retirées avec le Spark,
  l'API du §78.8, `NET-SORTIE`, la section « Sortie » du briefing et du dossier (§44.2 quinquies réécrit), la fiche de
  sauvegarde et la récupération (§78.15), le seed — 83 preuves nouvelles, suite Python entière verte. **Sur Incus 7.7
  réel** (machine du banc, roue construite depuis `efcc62a`, `spk193-produit`, vert) : un Spark créé par l'API naît
  filtré et sa cellule porte le socle et son ACL ; 443 sort ; `tcp/18587` est refusé en 1019 ms ; une règle posée par
  l'API l'ouvre, la retirer le referme ; `NET-SORTIE` est vert au préflight de la Forge ; supprimer le Spark retire son
  ACL et garde le socle. **Ce qui reste** : le déploiement (OP-63), après SPK-202 qui filtre le parc existant ;
  le geste « Filtrer la sortie » sur Incus réel (un Spark non filtré n'existe que sur une Forge migrée : il sera joué au
  déploiement) ; le parcours à la souris avec la facette (SPK-195). Le briefing nommera `firewall.?` avec SPK-194.

### [~] SPK-194 · La paire `firewall` / `firewall.?` : l'agent propose une ouverture

- Spécification : `docs/DAT.md` **§78.7**, §78.8 · §55 (le fichier `.?`), §55.3.3 (l'étiquette), §75.9 (toutes les
  lignes validées avant la première pose).
- Dépend de : SPK-193, SPK-105.
- Portée : la huitième paire ; la grammaire lue par la console ; la validation côté serveur ; l'en-tête qui apprend la
  grammaire à l'agent ; le fichier réel régénéré (socle en commentaire, puis les règles du Spark) ; le dossier et le
  brief.
- DoD : tests unitaires de la grammaire (chaque refus nommé, « déjà ouverte ») ; API (une proposition ne pose rien, ne
  retire rien, un refus ne vide pas le fichier) ; sur la machine du banc, une ligne écrite par la cellule dans
  `firewall.?`, acceptée à la console, ouvre réellement la sortie.
- **État au 2026-12-01 : le côté serveur est fait, `[~]`.** La huitième paire (`/etc/spark/firewall` régénéré : l'état
  filtré ou non, le socle en commentaire, les règles du Spark précédées de leur étiquette ; `firewall.?` posé vide, son
  en-tête apprend la grammaire, ce qui est refusé et l'étiquette) ; l'acceptation par `suggestions/firewall/apply` passe
  par `sortie.ajouter` (origine `suggestion`), valide toutes les lignes avant la première pose, pose dans une
  transaction avec l'ACL, rend « déjà ouverte » sans redoubler ; un refus du produit (`422 egress_refused`) ou d'Incus
  (`502`) ne vide pas la proposition ; un Spark protégé refuse (`423`, requête directe). Le briefing et le dossier nomment
  `/etc/spark/firewall` et `firewall.?`, et le canal `.?` porte la grammaire des sorties. 15 preuves nouvelles, suite
  Python entière verte (3070). **Ce qui manque** : la lecture de la proposition par la console (grammaire, relecture
  ligne par ligne, verdict du serveur par `egress/validate`), qui vit dans la facette « Sortie » (SPK-195) ; puis
  l'épreuve du banc (une ligne écrite dans la cellule, acceptée à la console, ouvre la sortie).

### [~] SPK-195 · La facette « Sortie » de la fenêtre d'un Spark

- Spécification : `docs/DAT.md` **§78.9** · `docs/DESIGN_SYSTEM.md`, lu en entier avant l'écran et complété · manuel
  du Spark.
- Dépend de : SPK-193, SPK-194.
- Portée : le socle en lecture seule, les règles du Spark (ajout, retrait), la phrase « Tout le reste est refusé », la
  bannière des propositions et leur comparaison.
- DoD : E2E depuis l'accueil, à la souris et au clavier (ajouter, voir dans `/etc/spark/firewall`, retirer ; accepter
  une proposition) ; états vide, erreur et refus ; captures observées ; manuel à jour ; seed qui montre un Spark avec
  une règle propre et une proposition en attente.
- **État au 2026-12-01 : codée, committée, VÉRIFIÉE À L'ÉCRAN sur Incus réel — `[~]` jusqu'au déploiement (OP-63).** Le code : `apps/webui/src/components/sortie-view.js`, `sortie-import.js` et
  leurs tests, les hunks « Sortie » de `app.js`, `spark-detail.js`, `spark-suggestions.js` (nature `firewall`), `forge-images.js`, `forge-propositions.js` ; `docs/DESIGN_SYSTEM_APP.md` SPK-DS-60 ;
  `docs/manuel/M16-sortie.md`, M11 et le sommaire ; l'épreuve `spk195-sortie`. **Le blocage de la passation est élucidé et corrigé** (« la console n'ouvre pas la fenêtre d'un Spark ») : une
  **collision de nom** dans l'état de `app.js` — `etat.sortie` existait déjà pour le message de sortie d'une destruction (SPK-164), SPK-195 y a mis l'état de sa facette sous la même clé, le
  second `sortie: null` du littéral a écrasé le premier **en silence** (une clé répétée n'est pas une erreur de JavaScript), et `Object.assign(etat.sortie, …)` levait « Cannot convert undefined or
  null to object » à l'ouverture de n'importe quelle fenêtre. L'état de SPK-195 s'appelle maintenant `sortieSpark` ; une preuve (`etat-initial.test.js`) lit les clés de premier niveau de l'état
  initial et refuse tout doublon — rouge sur l'état reconstitué d'avant le correctif, vert après. **Vérifié à l'écran** : `fumee-fenetre-spark` (la fenêtre s'ouvre depuis la liste, les 12 facettes
  s'ouvrent, aucune erreur du navigateur) et `spk195-sortie` (21 verdicts sur Incus réel : le Spark qui existait est filtré sans geste à la mise à jour, la facette dit « Filtrée » et « Tout le
  reste est refusé », la sortie déjà ouverte par le socle désactive l'engagement, ajouter et retirer passent par la modale et la confirmation, la proposition se relit avec la ligne refusée
  nommée, la sortie acceptée passe réellement dans la cellule) ; captures `spk195-*` observées à 1440 et 390 px ; suite console 2205 verts. Une course de l'épreuve corrigée : le focus de
  l'issue se lit après le rechargement du détail, pas à l'instant où le texte paraît. **Seed fait le 2026-12-01** : `crm-production` porte deux sorties propres (SPK-193), `boutique` une proposition de sorties en attente avec ses trois cas — une ligne nouvelle (`tcp 465`), une déjà ouverte par le socle (`tcp 443`), une refusée (`tcp 80 10.77.0.20`, une adresse du réseau privé de la Forge) ; `verify()` du seed et `test_une_proposition_de_sorties_attend_avec_ses_trois_cas` la constatent (la lire ne la consomme pas). **Reste** : le déploiement (OP-63).

### [~] SPK-202 · Le parc existant filtré au déploiement : la migration 033 et la réconciliation au démarrage

- Spécification : `docs/DAT.md` **§78.5 bis**, §78.11 (temps 1) · §78.3, arbitrage 4.
- Dépend de : SPK-193.
- Portée : la migration 033 (`egress_filtered = 1` pour tout Spark) ; au démarrage de `sparkd`, pour chaque Spark filtré
  qui a une cellule, le socle et son ACL posés puis attachés à son `eth0` s'ils n'y sont pas, une entrée d'audit par
  Spark rattrapé, un échec dit et non masqué ; `NET-SORTIE` et OP-63 mis à jour.
- DoD : preuves de la migration (un registre d'avant devient filtré) ; API (le démarrage rattrape une cellule sans
  clés, ne touche pas une cellule à jour, journalise, dit un échec d'Incus) ; sur la machine du banc, un Spark créé
  avant la mise à jour est filtré après elle, sans geste, et sa sortie hors socle est refusée.
- **État au 2026-12-01 : implémenté, `[~]`.** La migration 033 et `sortie.reconcilier`, appelé à la création de
  l'application après la reprise de l'ingress ; 5 preuves nouvelles (la 032 laisse non filtré, la 033 filtre, son
  retour arrière ne défait rien ; au démarrage une cellule sans filtre le reçoit et c'est journalisé en `runtime`, un
  Spark non filtré d'une archive ne l'est pas en douce, un échec d'Incus est dit sans empêcher le démarrage). **Vérifié
  sur Incus réel le 2026-12-01** (`spk195-sortie`, machine du banc installée avec le `sparkd` de `099528b`, puis mise à
  jour par une roue de HEAD) : le Spark qui existait est **filtré sans geste**, sa cellule le porte, sa sortie hors socle
  est refusée, et `egress.reconcile` est au journal. **Reste** : le déploiement (OP-63).

### [ ] SPK-203 · Après le déploiement : rétablir la sortie de chaque Spark depuis son contenu, et la déclarer dans le dépôt de son projet

- Spécification : `docs/DAT.md` **§78.11** (temps 2 et 3) · §78.3, arbitrages 4 et 6.
- Dépend de : SPK-202, et le déploiement d'OP-63 par le responsable.
- Portée : une **opération** de l'agent, sur instruction du responsable, Forge par Forge — pas un code du produit.
  Lecture seule de chaque cellule (pile Compose, noms des variables, routes, notes) ; chaque sortie déduite ouverte par
  `POST …/egress` (origine `suggestion`, étiquette qui dit la source) ; puis, pour chaque projet du dossier parent
  hébergé par un Spark, ses sorties déclarées dans sa documentation de déploiement et ses consignes d'agent, committées
  dans son dépôt.
- DoD : pour chaque Spark, la liste de ce qui a été ouvert et pourquoi, consignée au journal ; dans chaque cellule,
  chaque sortie ouverte vérifiée (une connexion de la pile vers elle aboutit) ; un commit par dépôt de projet.

### [~] SPK-210 · La console actuelle face à un `sparkd` plus ancien : une requête qui n'arrive jamais

**Demandé par le responsable le 2026-12-01** (« l'investiguer maintenant »), après un constat du banc.

- **Constat** (`spk195-sortie`, 2026-12-01) : la console de l'arbre de travail, branchée sur une Forge dont le `sparkd`
  date de `099528b` (avant la migration 032), ne crée pas de Spark (« Création… » sans fin) et n'ouvre pas sa fenêtre.
  Le journal de `sparkd` ne montre **aucune** des requêtes de ces gestes : seuls passent les relevés de santé et la liste.
  La même console, branchée sur un `sparkd` à jour, fonctionne.
- **Cause établie le 2026-12-01 : ce n'était pas le `sparkd` d'avant, c'était la console.** L'état de `app.js` portait deux clés `sortie` (le message de sortie d'une destruction, SPK-164, et l'état de la facette
  SPK-195), la seconde `null` écrasait la première, et `Object.assign(null, …)` levait à l'ouverture de la fenêtre de n'importe quel Spark — face à n'importe quel `sparkd`, y compris à jour (voir SPK-195). Corrigé et gardé par
  `etat-initial.test.js`. **Prouvé face au `sparkd` de la baseline de production** (`repetition-deploiement`, schéma 22) : la console de HEAD ouvre la fenêtre d'un Spark, **crée un Spark** par le formulaire (la fenêtre du Spark neuf
  s'ouvre, sans erreur du navigateur) et offre « Mettre à jour sparkd ». **Reste, à valider par le responsable** : la garantie générale de l'unité (un geste face à un `sparkd` périmé aboutit ou échoue en le disant) n'a pas de
  code propre — le symptôme constaté s'explique entièrement par la collision ; faut-il une garde plus générale ?
- ~~**À établir d'abord**~~ : où la requête s'arrête — **établi ci-dessus** : nulle part, elle n'était jamais émise (le rendu levait avant).
- **Ce que l'unité doit garantir** (`docs/DESIGN_SYSTEM.md` §1.3, §6.13) : face à un `sparkd` plus ancien, un geste
  **aboutit**, ou **échoue en le disant** — jamais une attente sans fin. La coquille dit déjà quand le code d'une Forge
  est périmé (SPK-DS-11) ; un geste ne doit pas rester suspendu derrière.
- Spécification : à écrire au DAT avant le code, une fois la cause établie.
- DoD : preuve rouge puis verte ; sur la machine du banc, la console actuelle face au `sparkd` d'avant crée un Spark ou
  dit pourquoi elle ne le peut pas.

### [ ] SPK-197 · Le relevé des sorties en cours, proposé dans `firewall.?`

**Abandonnée le 2026-12-01** : remplacée par la lecture du contenu de chaque Spark (SPK-203, arbitrage 4 du DAT §78.3).
Un relevé du trafic ne voit pas ce qu'un filtre posé au déploiement refuse déjà. Ce qui suit est conservé pour mémoire.

- Spécification : `docs/DAT.md` **§78.11** (les quatre temps du déploiement) · §55 (le relevé propose, il ne pose
  rien).
- Dépend de : SPK-193, SPK-194.
- Portée : une commande de `sparkd`, en lecture seule sur le trafic, avec la durée en **argument nommé** : elle relève
  les connexions sortantes de chaque Spark que le socle ne couvre pas, et les écrit dans son `firewall.?`, une
  étiquette par ligne qui dit d'où elle vient. Une ligne déjà proposée ou déjà ouverte n'est pas redite.
- **À mesurer d'abord sur la machine du banc** : la source du relevé. **Mesuré le 2026-12-01** : ni l'outil
  `conntrack` ni `/proc/net/nf_conntrack` n'existent sur Ubuntu 26.04, et la cellule ne voit pas les connexions de
  ses conteneurs (DAT §78.11). Piste : le paquet `conntrack`, posé par l'installation, en mode d'événements.
- DoD : tests unitaires de l'agrégation ; sur la machine du banc, une sortie `tcp/587` d'une cellule non filtrée
  apparaît dans son `firewall.?`, s'accepte à la console, et le Spark filtré garde cette sortie.
- **Jouée sur les Forges réelles après le déploiement.**

### [~] SPK-196 · Modifier le socle de sortie de la Forge depuis la console

- Spécification : `docs/DAT.md` **§78.16, écrite le 2026-12-02 avant le code** (la surface d'API, ce que le serveur refuse, l'atomicité, l'onglet « Sortie » de la Forge, les décisions du rédacteur, les preuves) · §78.5 (le socle est une
  donnée du registre), §78.8 · `docs/DESIGN_SYSTEM.md` §6.23 · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-63 (à écrire avec l'écran).
- Dépend de : SPK-193, SPK-195.
- Portée : `POST /v1/forge/egress`, `POST /v1/forge/egress/validate`, `DELETE /v1/forge/egress/{id}` ; l'ouverture du socle refusée en `423` tant qu'un Spark protégé est filtré, le retrait confirmé ; l'ACL `spark-socle` reposée dans la
  transaction ; l'onglet « Sortie » de l'écran Forge ; le lien depuis la facette « Sortie » d'un Spark ; le seed ; le manuel M16.
- **Décisions du rédacteur à confirmer par le responsable** (§78.16.5) : l'ouverture du socle refusée tant qu'un Spark protégé est filtré ; le retrait jamais refusé ; pas d'alerte hors bande ; le nom de l'onglet. Le code suit la lecture la plus prudente.
- DoD : §78.16.7, dont **la mesure M6 sur Incus réel** (une cellule en marche, sans redémarrage) — **jouée le 2026-12-02 sur Incus 7.7, verte** ; l'unité reste `[~]` jusqu'à une Forge réelle et la confirmation des décisions du rédacteur.
- **Tranche A, faite le 2026-12-02** : `sortie.py` (`ajouter_socle`, `retirer_socle`, `sparks_du_socle`, `poser_acl_socle`, `SocleProtege`), les trois routes et la lecture enrichie, le `423` par requête directe, l'audit `egress.socle.add` / `egress.socle.remove`,
  les briefings de tout le parc rafraîchis, le contrat d'API régénéré, le seed (une sortie `udp 123` au socle ; l'ouvrir de nouveau refusé en nommant `analytics`), la phrase du dossier de l'agent. **Prouvé** : 32 preuves nouvelles (16 du service sans HTTP ; 15 de l'API contre le vrai registre,
  dont le refus par requête directe, le retrait sur un Spark protégé, le `502` à registre intact, « seule l'ACL du socle est reposée », la phrase du dossier de l'agent ; 1 du seed, rouge sans lui) ; `make sparkd-test` : **3134 verts** ; `make contract-check` vert. **Les tranches B et C (l'écran, l'épreuve, la mesure M6) suivent ci-dessous.**
- **Tranches B et C, faites le 2026-12-02** : l'onglet « Sortie » de la Forge (`forge-sortie.js`, câblé dans `app.js`), le lien depuis la facette d'un Spark, SPK-DS-63, le manuel M16, et l'épreuve **`spk196-socle`** sur Incus réel (28 verdicts, VERTE, ajoutée à la
  campagne `make forge-vm-campagne`, groupe 22). **Prouvé** : suite de la console **2227 verts** (19 nouveaux pour l'onglet, 1 pour la destination redite) ; **la mesure M6** — une règle ajoutée au socle ouvre une destination à une cellule EN MARCHE et la retirer la referme, **même processus**
  (`PID` identique avant, après l'ajout, après le retrait), `incus network acl show spark-socle` et `/etc/spark/firewall` suivent ; le refus du serveur nomme le Spark protégé dans la modale (saisie gardée) ; le retrait aboutit sur un Spark protégé, confirmé en le nommant, protection intacte ; clavier
  (la modale rend le focus, `Échap`, annuler une confirmation) ; 390 px sans débordement ; captures observées. **Deux défauts vus en capture, corrigés** : une destination dite deux fois (`tcp 5432 203.0.113.10/32 vers 203.0.113.10/32`, héritage de SPK-195 — la facette d'un Spark en est corrigée aussi) et les compteurs rejetés à l'autre bout d'une carte pleine largeur.
  **Corrigé en passant** : `etat-initial.test.js`, le garde-fou contre une clé répétée dans l'état de la console, n'était pas dans le script `npm test` — il y est. **Pas encore** : la Forge réelle (Incus 7.4, une Forge qui porte des Sparks protégés) ; les décisions du rédacteur (§78.16.5) restent à confirmer par le responsable.
- **Tranches** (le plan de découpage est un artefact, `CLAUDE.md` §5) : **A** le serveur — `sortie.py`, les trois routes, le refus `423`, l'audit, le briefing, le contrat d'API, le seed, les tests unitaires et d'API · **B** l'écran — l'onglet « Sortie »,
  le lien de la facette, SPK-DS-63, le manuel M16, l'E2E à la souris et au clavier, les captures observées · **C** la mesure M6 et l'épreuve `spk196-socle` sur le banc (Incus réel), ajoutée à la campagne `make forge-vm-campagne`.

## Lot 11 — Les analyses de sécurité de la Forge

**Demandé par le responsable le 2026-12-01**, après un signalement de l'ANSSI relayé par Scaleway sur deux IP
flexibles du compte. Les audits à la main de `spark-010` et `spark-experiment` n'ont trouvé aucune compromission. La
demande : installer les outils d'analyse dès l'amorçage, vérifier qu'ils sont présents et tenus à jour, analyser
régulièrement, et lire les rapports dans un onglet de la Forge. Contrat : `docs/DAT.md` **§79**, écrit et committé
avant le code. Quatre arbitrages du responsable le même jour (§79.2) :

- la Forge et les disques des Sparks ;
- une analyse rapide chaque nuit, une complète chaque semaine, et un geste à la demande ;
- un rapport et une alerte, plus une quarantaine manuelle avec restauration ;
- une liste fermée et vérifiée des faux positifs de chkrootkit.

**Confirmé le même jour** : les décisions du rédacteur (§79.12), toutes. Ce lot avance **en parallèle du lot 10**,
dans une autre session ; chacune ne committe que ses fichiers. `spark-010` est laissée à la session qui l'a auditée.

Ordre interne : SPK-198, puis SPK-199, puis SPK-200 et SPK-201.

### [~] SPK-198 · Installer et tenir à jour les outils d'analyse, et analyser selon deux minuteurs

- Spécification : `docs/DAT.md` **§79.3 à §79.6**, §79.11, §79.13 · §66 (l'amorce et l'exécuteur), §50 ·
  `docs/PROD_MIGRATIONS.md` (rejeu de l'amorce sur les Forges existantes, à écrire avec le code) ·
  `docs/manuel/M8-exploiter.md`.
- Portée :
  - la phase `dependencies` installe `clamav`, `clamav-freshclam`, `chkrootkit` et `debsums` ;
  - le module `sparkd.analyse`, ses deux unités et ses deux minuteurs ;
  - la liste fermée des faux positifs ;
  - le rapport et sa rotation ;
  - `GET /v1/forge/analyses` et `GET /v1/forge/analyses/{id}` ;
  - les trois contrôles du préflight ;
  - le fichier EICAR du seed.
- DoD : §79.11, plus une analyse complète réelle sur `spark-experiment`.
- **Première tranche codée le 2026-12-01** : l'analyseur, ses unités, l'installation (OP-64).
  - `sparkd.analyse` : debsums, chkrootkit et ClamAV, les trois catégories, la liste fermée et ses preuves, le
    rapport borné, le verrou et l'analyse sautée, l'analyse en cours, la rotation des 30.
  - `spark-analyse@.service` et ses deux minuteurs, posés et activés par `python -m sparkd.install` ; les quatre
    paquets et `clamav-freshclam` par la phase `dependencies`.
  - **Unitaires** : 26 preuves de l'analyseur, sur les sorties réelles de `spark-experiment` (chaque entrée de la
    liste fermée, preuve réussie puis manquante) ; l'installation et la phase `dependencies`. Suite sparkd : 3 043.
  - **Ce que la mesure a corrigé dans la spécification** : le point de montage d'une cellule (`containers/<nom>`),
    `/var/lib/incus-lxcfs` à exclure, `IPAddressDeny=any` au lieu de `PrivateNetwork=yes`, le lien
    `coreutils-from-uutils` (DAT §79.4, §79.5).
- **Deuxième tranche codée le 2026-12-01** : la lecture et le préflight.
  - `GET /v1/forge/analyses` (analyse en cours ou interrompue, rapports résumés, signatures, minuteurs) et
    `GET /v1/forge/analyses/{id}` (`404` hors forme ou inconnu). Le contrat d'API est régénéré.
  - `SEC-ANALYSE-OUTILS`, `SEC-ANALYSE-MINUTEURS` et `SEC-ANALYSE-SIGNATURES`, en avertissement : un échec ferait
    refuser une mise à jour de sparkd sur une Forge qui n'attend que le rejeu de son amorce (DAT §79.3, révisé).
  - **API et unitaires** : 11 preuves de lecture, dont l'API sur de vrais rapports écrits par l'analyseur (aucune
    écriture, pas même au journal) ; 3 preuves de préflight et la liste fermée des codes.
  - Le manuel M2 et le runbook ne donnent plus de nombre de contrôles, déjà faux avant cette unité (19 annoncés,
    24 réels).
  - **Le fichier EICAR** se pose dans l'épreuve du banc (`e2e/forge-vm/epreuves/spk198-analyse.mjs`), par `incus
    exec`, et non dans le seed de la pile factice, où rien ne le verrait (DAT §79.6, révisé).
- **Prouvé sur la machine du banc le 2026-12-01** (`spk198-analyse`, 32 verdicts sur 32, troisième passage),
  sur une Ubuntu 26.04 neuve montée par le cloud-init.
  - **L'installation** : les quatre outils posés par l'amorce, préflight vert (24 contrôles), minuteurs et
    `freshclam` actifs.
  - **Les analyses** : la rapide est propre en 56 s, les 8 constats de chkrootkit reconnus sur preuve. Le fichier
    EICAR, posé dans la cellule `temoin`, est détecté par l'analyse complète (20,9 min, 102 429 fichiers),
    attribué à son Spark, avec son empreinte, et laissé intact.
  - **Le verrou** : une analyse demandée pendant une autre est sautée, puis nommée par le rapport.
  - **Deux défauts trouvés par le banc, corrigés avec une preuve rouge d'abord** :
    - `chkrootkit` installait postfix (port 25, SEC-PORTS rouge) ; corrigé par `--no-install-recommends` ;
    - un saut survenu pendant une analyse était perdu ; corrigé par un fichier par saut, ramassé à la fin du
      passage.
- **Reste** :
  - une analyse par l'unité sur `spark-experiment`, sur instruction du responsable (OP-64) : c'est une Forge qui
    sert des sites publics. L'analyse manuelle du même jour (ClamAV, 376 452 fichiers, aucune détection) ne
    l'éprouve pas ;
  - l'E2E par l'écran passe par l'onglet (SPK-199).

### [x] SPK-199 · L'onglet « Sécurité » de la Forge, et « Analyser maintenant »

- Spécification : `docs/DAT.md` **§79.7** · `docs/DESIGN_SYSTEM.md` (à lire intégralement avant le code) ·
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-18 · `docs/manuel/M8-exploiter.md`.
- Dépend de : SPK-198.
- Portée : l'onglet `#/forge/securite` et ses sept états ; `POST /api/forge/analyses` par l'hôte console (`422`,
  `409`, `202`) ; l'audit `forge.scan` signé.
- DoD : §79.11, E2E depuis l'accueil, captures observées.
- **Codé le 2026-12-01.**
  - **Console** : l'onglet `#/forge/securite` (`components/forge-securite.js`), son chargement, le suivi toutes les
    5 s, l'ouverture d'un rapport de l'historique.
  - **Hôte** : `POST /api/forge/analyses` (`host/forge-analyses.js`, script fermé par SSH ; `422`, `409`, `502`,
    `202`).
  - **sparkd** : `forge.scan` et `scan_type` dans les listes fermées du journal.
  - **Unitaires** : composant 12, hôte 6, route 6 (par requête directe, sans écran), sparkd 1 ; la liste des
    onglets de la Forge, figée par sa preuve. Console : 2 193.
  - Manuel M8 « Analyser la Forge » ; SPK-DS-61.
- **Vérifié sur la machine du banc le 2026-12-01** (`spk199-securite`), depuis l'accueil, au clavier et à la souris.
  - **Premier passage, 27 verdicts sur 27.** Les captures ont pourtant montré six défauts, corrigés avec leurs preuves
    de composant (SPK-DS-61).
  - **Second passage, vert.** Les six corrections sont vues à l'écran, à 1440 et à 390 px.
  - **Captures observées** : `spk199-jamais-analysee`, `-rapide-propre`, `-en-cours`, `-detection`,
    `-detection-mobile`.
  - **Ce qui reste hors de l'unité** : la Forge réelle attend le déploiement groupé (OP-64, sur instruction du
    responsable).

### [~] SPK-200 · Mettre en quarantaine un fichier détecté, et le restaurer

- Spécification : `docs/DAT.md` **§79.8** · `docs/DESIGN_SYSTEM.md` §6.22, §6.23 · §37.4.6 (les listes fermées du
  journal) · `docs/manuel/M8-exploiter.md`.
- Dépend de : SPK-199.
- Portée :
  - les deux gestes par l'hôte console, avec leurs refus `404` et `409` (fichier changé, chemin occupé, cellule
    arrêtée) ;
  - la fiche de quarantaine ;
  - les confirmations ;
  - l'audit signé, demande puis issue.
- DoD : §79.11, dont l'E2E sur le fichier EICAR, déplacé puis restauré à l'identique.
- **Codé le 2026-12-01.**
  - **sparkd** : `sparkd.quarantaine`, lancé en root par l'hôte, et la quarantaine dans les lectures.
  - **Hôte** : `POST /api/forge/analyses/quarantaine` et `/restauration`, par un script fermé.
  - **Console** : la colonne et les deux confirmations ; la section Quarantaine.
  - **Unitaires** :
    - sparkd : 9 preuves sur de vrais fichiers (déplacé, restauré à l'identique, fichier changé, chemin occupé,
      parent absent, cellule arrêtée) et 2 de lecture ;
    - hôte : 5, dont la route par requête directe ;
    - composant : 4.
  - Le briefing nomme la quarantaine ; manuel M8 ; SPK-DS-62.
- **Reste** : l'épreuve `spk200-quarantaine` sur le banc, jouée après `spk199-securite`, et ses captures.

### [~] SPK-201 · L'alerte d'une analyse : une transition, pas un relevé

- Spécification : `docs/DAT.md` **§79.9**, §79.10 · §47.2, §47.4, §47.5 · §75.7 (le patron) · §44.12 (le
  briefing).
- Dépend de : SPK-198. SPK-62 est encore `[~]` : les preuves de cette unité s'arrêtent là où s'arrêtent celles du
  canal.
- Portée :
  - le fil de sparkd qui lit les nouveaux rapports ;
  - `forge.scan_result` au journal ;
  - les quatre alertes de transition, sans chemin de fichier d'un Spark ;
  - la phrase du briefing, et son test.
- DoD : §79.11, dont l'alerte reçue par un vrai récepteur, puis l'absence de nouvelle alerte au rapport suivant.
- **Codé le 2026-12-01.**
  - **sparkd** : le fil `sparkd-analyses` (`veilleur_analyses.py`) ; les quatre transitions dans
    `notification.ACTIONS` et `RUNTIME_NOTIFIABLES`, et nommées au DAT §47.2 ; la phrase du briefing.
  - **Unitaires** : 7 preuves du veilleur, sur de vrais rapports et le vrai registre (une contre-épreuve, la
    comparaison cassée, les fait bien rougir), la liste fermée des alertes, le briefing dans ses deux présentations.
- **Reste** : l'alerte reçue par un vrai récepteur sur la machine du banc (le patron de `spk138-lot1-alerte-gel`),
  puis l'absence de réalerte. SPK-62 est encore `[~]`.

### [ ] SPK-218 · Le contrôle « BPFDoor » de chkrootkit tranché par une vraie preuve

- **Demandé par le responsable le 2026-12-23.** Constat : 7 des 23 rapports de `spark-experiment` sont en détection,
  avec la même ligne BPFDoor, « processus disparu avant vérification », et une alerte part à chaque fois.
  - Cause mesurée : le motif de chkrootkit est une sous-chaîne qui attrape aussi `unix_seqpacket_recvmsg` (les `runc`
    des Docker rootless, `chronyd`).
  - Elle est aggravée par une preuve relue une minute trop tard, et par une preuve qui vérifie le fichier de la Forge
    pour un processus de cellule.
- Spécification : `docs/DAT.md` **§79.14** (constat, mesures, preuve, relevé des sockets paquet, preuve du
  détenteur, limites, vérification) · §79.5 entrée 2 (révisée) · §79.9 (les alertes, inchangées) ·
  `docs/manuel/M8-exploiter.md` (ce qu'un faux positif reconnu veut dire) · `docs/AGENT_RUNBOOK.md` A.3 ·
  `docs/PROD_MIGRATIONS.md` OP-73.
- Dépend de : SPK-198.
- Portée :
  - `sparkd.analyse` relit chaque ligne BPFDoor :
    - processus né après chkrootkit traité comme disparu ;
    - trame `packet_recvmsg` exacte ou socket `AF_PACKET` détenue ;
    - le relevé des sockets paquet de tous les espaces réseau ;
    - la preuve du détenteur (`systemd-networkd` sur la Forge ou dans une cellule, `suricata` sur la Forge seulement,
      identité du fichier, `dpkg` de la Forge, avec `--root` pour une cellule) ;
  - les preuves unitaires, rouges d'abord sur le code d'avant ;
  - l'épreuve du banc `spk218-bpfdoor`, versée à la campagne ;
  - le manuel M8 et le runbook, qui disent la nouvelle preuve.
- Hors portée : l'entrée 3 (`PACKET SNIFFER`), qui garde sa preuve par le chemin (§79.14.6) ; elle ne reconnaît pas
  Suricata, ce qui est consigné au rapport d'incohérences. L'onglet et l'alerte ne changent pas.
- DoD : §79.14.7, plus le premier rapport de `spark-experiment` après le déploiement (OP-73).

## Lot 12 — Détecter les intrusions et y répondre par degrés

**Demandé par le responsable le 2026-12-01** : un IDS dans la Forge, un journal des flux suspects conservé pour
analyse, une réponse progressive (lent, ban temporaire, ban permanent), tenus à jour par minuteur et amorcés à
l'installation. Contrat : `docs/DAT.md` **§80**, écrit et committé avant le code. Arbitrages du responsable le même
jour (§80.2) :

- Suricata pour la détection, CrowdSec pour la réponse ;
- le partage communautaire en opt-in, Forge par Forge ;
- une sortie suspecte d'un Spark donne une alerte et une sortie restreinte au socle ;
- l'échelle lent, 4 h, 24 h, 7 jours, permanent, sur 30 jours.

**Confirmé le même jour** : les décisions du rédacteur (§80.12), toutes ; la levée d'une restriction sur un Spark
protégé est refusée (`423`). Ordre décidé par le responsable : SPK-200 d'abord (il ferme le lot 11), puis ce lot.
SPK-207 dépend du lot 10 (le filtre de sortie).

### [~] SPK-204 · Installer et tenir à jour Suricata et CrowdSec

- Spécification : `docs/DAT.md` **§80.8**, §80.3 · §79.3 (le patron de l'installation) · **§80.13 (les mesures du 2026-12-02, qui corrigent le §80.3 et le §80.8) et §80.14 (les décisions du rédacteur, à confirmer)**.
- **Mesuré avant le code** (`spk204-mesures-suricata`, `-crowdsec`, `-partage`, `-videur`, sur Ubuntu 26.04) : l'interface publique n'est pas `eno1` ; `suricata-update` est un paquet à part ; **le dépôt amont de CrowdSec n'a pas de suite pour 26.04** (suite `any`) ; **le paquet CrowdSec active le partage avec le service central à l'installation** — évité par une réponse `debconf` ; le videur est installé inactif et crée ses propres tables (`input` et `forward`).
- Portée : la phase `dependencies` (paquets, dépôt et clé vérifiés, réponse `debconf`) ; le rendu et la pose de l'unité de Suricata, de la configuration de CrowdSec (partage coupé) et du minuteur `spark-ids-maj.timer` ; les contrôles de préflight `SEC-IDS-OUTILS`, `SEC-IDS-SERVICES`, `SEC-IDS-REGLES`, `SEC-IDS-PARTAGE` ; l'épreuve du banc. **Hors portée, SPK-206** : le videur, la liste blanche, le profil de l'échelle.
- **Codé le 2026-12-02.** `sparkd.ids` (l'unité de Suricata sur l'interface RELEVÉE, la configuration de CrowdSec sans partage, le dépôt et sa clé vérifiée, l'alignement des services — le videur y est DÉSACTIVÉ), `sparkd.ids_maj` et `spark-ids-maj.service`/`.timer` (nocturne, 02:30, rechargement seulement si quelque chose a changé), la phase `dependencies` de l'exécuteur (la réponse `debconf` donnée AVANT l'installation de CrowdSec), l'installateur du paquet, les quatre contrôles `SEC-IDS-*`.
  - **Prouvé** : 57 preuves nouvelles (37 du module et de la mise à jour, 11 de l'installateur et de l'exécuteur — dont l'ordre « `debconf` avant l'installation » et « une clé d'empreinte inattendue n'installe rien » —, 9 du préflight) ; `make sparkd-test` : **3191 verts** ; `make contract-check` vert ; **l'épreuve `spk204-ids` sur la machine du banc, VERTE (22 verdicts)** : la Forge du cloud-init porte les quatre paquets sans courriel, Suricata tourne sur `enp0s2` avec 69 602 règles, **les identifiants en ligne de CrowdSec sont vides (0 octet)**, le videur est désactivé et aucune table `crowdsec` n'existe, le minuteur est actif et son passage garde le même processus, **rejouer l'installateur ne redémarre ni Suricata ni CrowdSec**, le préflight rend ses quatre contrôles verts sans aucun bloquant. Mémoire tenue : **622 Mio**.
  - **Pas encore** : Ubuntu 24.04 (Suricata y est la 7.x, jamais mesuré) ; une Forge réelle ; **l'empreinte de la clé du dépôt n'est pas recoupée avec une source indépendante (§80.14, décision 2) — c'est au responsable** ; les décisions du rédacteur du §80.14, à confirmer. Aucune interface : l'onglet « Intrusions » est SPK-208, le manuel suivra avec lui.

### [ ] SPK-205 · La détection Suricata et le journal des alertes

- Spécification : `docs/DAT.md` **§80.3**, §80.7. Dépend de : SPK-204.

### [ ] SPK-206 · CrowdSec : l'échelle progressive, « lent » et la liste blanche

- Spécification : `docs/DAT.md` **§80.4**, §80.5, §80.7. Dépend de : SPK-204.

### [ ] SPK-207 · La sortie restreinte d'un Spark suspect

- Spécification : `docs/DAT.md` **§80.6** · §78.5, §78.5 bis. Dépend de : SPK-205 et le lot 10 (SPK-193).

### [ ] SPK-208 · L'onglet « Intrusions » de la console

- Spécification : `docs/DAT.md` **§80.9** · `docs/DESIGN_SYSTEM.md` (à lire intégralement avant le code).
- Dépend de : SPK-205, SPK-206.

### [ ] SPK-209 · L'opt-in de partage de CrowdSec, Forge par Forge

- Spécification : `docs/DAT.md` **§80.2** point 2, §80.9. Dépend de : SPK-206.

## Réservé, non planifié

- **Serveur MCP sur un Spark** : piste étudiée le 2026-09-02 et laissée hors
  backlog par arbitrage du responsable. Le besoin, les décisions prises et les
  raisons sont conservés dans `docs/EXPLORATION_MCP.md`, qui n'est ni une
  spécification ni un contrat. Aucun identifiant n'est réservé.
- `runtime: vm` pour charges non maîtrisées — VT-x est présent sur l'hôte, donc
  techniquement ouvert.
- Multi-serveurs. Le **transfert d'un Spark entre deux Forges** a été exploré le
  2026-11-17 avec le responsable, et laissé non planifié : `docs/EXPLORATION_TRANSFERT.md`
  (il se bâtirait sur le lot 9).
- Quotas d'E/S disque par Spark au-delà de la priorité.
- **Jobs d'un Spark (planification)** : piste étudiée le 2026-11-18 et laissée hors backlog
  par arbitrage du responsable, qui n'a pas décidé s'il est utile d'exposer la mécanique —
  les jobs se planifient aujourd'hui avec la pile Docker Compose, projet par projet. Les
  options, du statu quo à un `cron.?` contrôlé, sont conservées dans
  `docs/EXPLORATION_JOBS.md`, qui n'est ni une spécification ni un contrat. Aucun
  identifiant n'est réservé.

### [x] SPK-180 · Changer de serveur ne laisse pas la fenêtre d'un Spark de l'autre Forge

**Rapporté par le responsable le 2026-11-18** : « j'ai switch de forge et il a essayé de
rester sur le spark de l'autre (`#/sparks/gram/routes` alors que je venais de
sélectionner spark-010) ». Le sélecteur de serveur relisait l'adresse courante telle
quelle, y compris celle d'un Spark que la nouvelle Forge n'a pas.

- Spécification : `docs/DAT.md` §22.4.5 (complété le 2026-11-18) — au changement de
  serveur, une adresse qui nomme un Spark ou un projet devient `#/sparks` ; les
  sections de la Forge et la liste sont gardées et relues.
- Dépend de : SPK-41.
- DoD : test unitaire de la règle d'adresse ; E2E au sélecteur depuis la fenêtre d'un
  Spark ; vérification visuelle.
- **Fait le 2026-11-18.**
  - **Règle** : `adresseApresChangementDeServeur`, deux preuves unitaires, rouges avant
    le code (la fonction n'existait pas).
  - **E2E** `e2e/changement-serveur.test.mjs`, vert. Un second serveur est déclaré par
    l'écran *Serveurs*. Depuis l'onglet *Routes* d'un Spark, changer de serveur mène à
    `#/sparks` ; depuis *Forge → Mises à jour*, la section est gardée.
  - **Capture observée** : `spk180-apres-changement`.

### [x] SPK-181 · Appliquer les mises à jour du système depuis l'onglet Mises à jour

**Demandé par le responsable le 2026-11-18** : « lister les mises à jour sans pouvoir les
exécuter (ou sélectionner), ce tab ne sert pas à grand-chose ».

- Spécification : `docs/DAT.md` §73 — cases par paquet, décochées ; *Tout sélectionner*
  et *Sécurité seulement* ; confirmation dans le flux qui nomme les paquets et dit que
  la Forge n'est jamais redémarrée par ce geste ; `POST /v1/forge/systeme/appliquer`
  (`422` hors liste, `409` occupé ou `dpkg` verrouillé, `202` en arrière-plan,
  `apt-get install --only-upgrade`, audit `system.upgrade`) ; `GET` pour l'état ; relevé
  relu à la fin · §70.5 (révisé) · `docs/DESIGN_SYSTEM_APP.md` SPK-DS-46 (à compléter) ·
  `docs/manuel/M8-exploiter.md`.
- Dépend de : SPK-171.
- DoD : §73.4.
- **Codé le 2026-11-18.**
  - **Unitaire** : validation (refus hors liste, nom invalide, vide, plus de 500), la
    commande exacte, les issues terminée et échec bornées, `409` occupé ou `dpkg`
    verrouillé, sans inscription d'un geste refusé.
  - **API** sous pilote factice : le paquet sort du relevé, et le journal porte la
    demande puis l'issue ; un refus `422` n'inscrit rien.
  - **Composant** : 7 preuves.
  - **E2E** `e2e/mises-a-jour.test.mjs`, vert. Une case cochée au clavier, la
    confirmation (focus sur *Appliquer*), *Entrée* : le paquet sort de la liste, et la
    demande est **signée** au journal.
  - **Captures observées** : `spk181-confirmation`, `-mobile`, `spk181-appliquee`.
  - **Suites** : sparkd 1 992, webui 1 799.
  - **Défaut trouvé par l'E2E, corrigé** : une application déjà finie à la réponse
    laissait la liste périmée 3 s.
  - **Échec réel sur `spark-010`, le 2026-11-18** : `apt-get` lancé par sparkd échoue
    en code 100 (`seteuid failed`, système en lecture seule). C'est le durcissement
    de son unité, voulu. Le geste passe désormais par la console, en SSH (DAT §73.2
    révisé) ; la route de sparkd est retirée.
- **Prouvé sur `spark-010` le 2026-11-18** (`e2e/forge-reelle/spk181-appliquer.mjs`,
  console à part).
  - **Préparation** : sparkd mis à jour par le bloc *Code déployé*, puis `nano`
    ramené à sa version d'origine (8.7.1-1) pour qu'une mise à jour soit en attente.
  - **Geste** : dans l'onglet, la case de `nano`, *Appliquer*, la confirmation.
    L'onglet dit « Mises à jour appliquées : nano », et `nano` sort de la liste
    relue.
  - **Sur la machine** : `nano` est en 8.7.1-1ubuntu0.1, `apt` ne le voit plus en
    attente. Le journal porte la demande puis l'issue, toutes deux **signées** par
    `console/spark-010`.
  - **Suites** : sparkd 1 989, webui 1 806. L'E2E de la pile est vert avec le
    doublon `SPARK_UPGRADE_COMMAND`.

### [ ] SPK-191 · Un bouton « Rebuild » : à côté de chaque conteneur de l'onglet Docker, et à côté de « Restart » d'un Spark

**Demandé le 2026-11-21** par le responsable, consigné pour mémoire : le projet est fermé, **rien n'est à coder pour l'instant**.

- **Demande, verbatim** : « le bouton "rebuild" a côté des instances docker dans le onglet docker des sparkd […] et le bouton rebuild
  et restant a côté de retstart un Spark ».
- **Deux gestes** :
  - dans l'**onglet Docker** d'un Spark (SPK-44, `docs/DAT.md` §37.6), un bouton « Rebuild » à côté de chaque conteneur ;
  - dans les **commandes de cycle de vie** d'un Spark (SPK-09), un bouton « Rebuild » à côté de « Restart ».
- **À trancher avant toute spécification** (questions au responsable) :
  - ce que « rebuild » fait pour un **conteneur** : `docker compose up -d --build --no-deps <service>` de la pile qui le porte, ou
    une simple recréation sans reconstruire l'image ; et quand le conteneur n'appartient à aucune pile Compose connue ;
  - ce que « rebuild » fait pour un **Spark** : recréer l'instance depuis son image en gardant ses volumes, ou rejouer son
    amorçage ; ce qui est conservé (disques, secrets, routes, instantanés) ;
  - les confirmations, la protection d'un Spark protégé (refus `423`), et la trace au journal d'audit ;
  - l'écart avec SPK-44, qui a fait de l'onglet Docker une surface en **lecture seule** : ce bouton serait le premier geste sur un
    conteneur.
- Spécification, DoD : à écrire si le projet rouvre (`docs/DAT.md`, `docs/DESIGN_SYSTEM_APP.md`, manuel M8 et le manuel du cycle de
  vie ; preuve rouge avant, API contre le vrai registre, E2E souris et clavier, captures observées).

### [ ] SPK-192 · La santé du stockage d'une Forge, en direct (pool ZFS, RAID `md`), et la purge des paquets, dans l'onglet des mises à jour

**Demandé le 2026-11-25** par le responsable, consigné pour mémoire : le projet est fermé, **rien n'est à coder pour l'instant**.

- **Constat qui motive l'unité** (incident de la Forge d'expérience, `docs/JOURNAL.md` 2026-11-25) : c'est **en mode secours** qu'on a découvert que
  `sdb3` et `sdb4` étaient sortis de leurs RAID1 depuis le 27 septembre et que `/` et `/boot` tournaient sur un seul disque. Rien dans la console ne le disait.
- **Ce qui existe** : `STO-MIROIR` (`zpool status`) et `SYS-RAID` (`/proc/mdstat`) du préflight (SPK-169, `docs/DAT.md` §70.1) lisent bien l'état — mais
  **une seule fois**, à l'installation et à la reprise. Aucun onglet de la Forge ne les montre en direct ; l'onglet *Système* (SPK-171) ne parle que
  des mises à jour et de `zpool upgrade` ; aucune alerte ne part quand un disque sort ; **aucun `scrub` n'est planifié ni relevé par le produit**.
- **Demande, verbatim** : « there should be a pool health tab somewhere on the forge, right? because I always learn something wrong on rescue but never on
  the sparkui and how the pool repair itself? does it need a command or we just wait for it to happen? »
- **Ce que l'unité devra montrer** (à spécifier) : l'état du pool et de chaque membre avec ses compteurs d'erreurs ; chaque `md` et ses membres sortis ;
  la dernière passe de `scrub` et son résultat, une resynchronisation en cours et son avancement ; la santé SMART des disques ; une **alerte sur la
  transition** `saine → dégradée` (comme `backup.degraded`, DAT §60), jamais à chaque relevé.
- **Réponse de fond à « comment ça se répare »** (à reporter dans le manuel quand l'unité existera) :
  - ZFS corrige seul un bloc corrompu **quand il le lit** et lors d'un `scrub` ; une resynchronisation démarre seule après `zpool online` ou `zpool replace`.
    Mais un disque **sorti ou `FAULTED` ne revient pas seul** : il faut `zpool clear` / `zpool online`, ou `zpool replace` après remplacement par l'hébergeur.
  - `md` ne réintègre **jamais** seul un membre sorti : `mdadm --add` (ou `--re-add`), puis la resynchronisation est automatique.
  - Un disque qui sort à répétition avec des erreurs d'écriture est suspect même si `smartctl -H` répond `PASSED` : le remplacement se décide, il ne s'attend pas.
- **À trancher avant toute spécification** (questions au responsable) :
  - l'écran **montre** seulement, ou propose les gestes de réparation (`zpool clear`, `zpool replace`, `mdadm --add`) — qui sont des opérations sur des données
    partagées et exigent confirmation, signature et sauvegarde vérifiée (`CLAUDE.md` §9) ;
  - où le placer : un onglet *Stockage* de la Forge, ou une section de l'onglet *Système* ;
  - si le produit planifie lui-même les `scrub` (Ubuntu en planifie un par mois sur les pools sains : à vérifier avant de le doubler) ;
  - la source SMART (`smartctl` n'est pas garanti installé sur une Forge).
- **Ajout du 2026-11-25 — la purge des paquets, dans le même onglet que les mises à jour** (SPK-171 liste, SPK-181 applique). Demande, verbatim :
  « add to the unit the purge of packages on the forge in the same tab of the updates ».
  - **Ce qui existe** : l'onglet liste les mises à jour en attente et en applique une sélection (`apt-get install --only-upgrade`, par SSH, signé). **Rien ne retire
    jamais un paquet** : aucun `autoremove`, aucune purge. Preuve sur la Forge d'expérience : les noyaux 7.0.0-31, -43 et -44 s'y accumulent dans `/boot`.
  - **Ce que le geste ferait** (à spécifier) : lire en simulation (`apt-get -s autoremove --purge`) ce qui serait retiré, le montrer **avant** le clic, puis le
    jouer par le même chemin que l'application d'une mise à jour (SSH, demande puis issue **signées** au journal).
  - **Garde-fou** : la purge ne doit **jamais** retirer le noyau en marche **ni le précédent** : le précédent est le repli si un noyau neuf ne démarre pas, et un noyau neuf
    ne se juge qu'au redémarrage suivant. Elle refuse aussi tout ce qui n'a pas été montré à l'écran.
  - **À trancher** : la politique de conservation des noyaux (combien) ; si la purge est offerte seule ou proposée après une mise à jour qui vient d'installer un noyau
    (le noyau neuf ne se juge qu'au redémarrage suivant, donc l'ancien doit rester jusque-là) ; si les paquets `rc` (configuration résiduelle) sont inclus.
- Dépend de : SPK-169 (les lectures existantes), SPK-171 (l'onglet des mises à jour, où la purge prend place), SPK-181 (le chemin d'application par SSH, signé),
  SPK-184 à SPK-186 (le modèle d'alerte sur transition).
- Spécification, DoD : à écrire si le projet rouvre (`docs/DAT.md`, `docs/DESIGN_SYSTEM_APP.md`, manuel, seed ; relevés réels de `spark-experiment` comme
  cas dégradé ; preuve rouge avant, API contre le vrai registre, E2E souris et clavier, captures observées).

### [~] SPK-211 · Une valeur changée dans la fenêtre d'un Spark arrive aux conteneurs qui la lisent

**Rapporté le 2026-12-10** par le responsable : « quand je modifie les valeurs dans la SparkUI, le conteneur ne le lit pas, et si
je tente un rebuild il me dit interdit ».

- **Constat mesuré** (Spark `devis`, Forge de production, 2026-12-10, relevé en lecture seule puis réparé à la main) :
  - un secret est changé depuis la console ; `/run/spark/secrets` est réécrit à 02:32:43 UTC ;
  - la cellule a redémarré à 02:32:42 (`uptime -s`) ; Docker relance le conteneur de la pile (`restart: unless-stopped`) :
    **le même conteneur**, créé à 01:31:38, `RestartCount` 0, démarré à 02:32:47 ;
  - l'environnement du conteneur porte encore l'**ancienne** valeur (empreintes sha-256 comparées, aucun secret affiché) ;
    l'application échoue (`401` du service appelé) pendant 40 minutes, alors que la valeur posée est juste ;
  - seul `docker compose -f … up -d --force-recreate`, joué à la main dans la cellule, fait lire la valeur (03:11:38).
- **Ce qui existe** : SPK-132 (§37.7.5) a établi qu'un conteneur ne lit `env_file:` qu'à sa création ; la modale
  d'environnement le dit (« ni l'écrire ici, ni un redémarrage ne lui font lire la nouvelle valeur ») et renvoie au geste
  *Recréer* de l'onglet Docker. Le briefing le dit à l'agent. **Le parcours reste piégeant** : écrire la valeur, puis
  redémarrer le Spark, laisse l'exploitant devant un conteneur périmé que rien ne signale, et le geste *Recréer* est refusé
  sur un Spark protégé (`gestes-docker.js`, refus `protege`).
- **Non établi, et sans incidence sur la décision** : qui a redémarré la cellule à 02:32:42 (le geste *Redémarrer*, ou un
  redémarrage hors du produit), et lequel des refus le responsable a reçu en tentant un « rebuild ». Le repère du DAT §43.7 bis
  couvre les deux chemins : il ne dépend ni de la cause du redémarrage, ni du geste tenté.
- **Ce que l'unité garantit** : une valeur enregistrée dans la fenêtre d'un Spark **arrive** aux conteneurs qui la lisent, ou
  l'écran **dit** lesquels ne l'ont pas encore et offre le geste qui la leur fait lire. Jamais un conteneur périmé en silence.
- **Décision du responsable, 2026-12-19** (demande : « make it recreate automatically after accepting or ask it recreate
  automatically after accepting (which should have been the default from the start) or mark the docker tab for requiring
  recreate and allows an easier way to do it […] either one or all in one button from the tab ») — contrat au **DAT §43.7 bis** :
  - acceptation d'une proposition (`env.?`, `secrets.?`) et import d'un lot : case « Recréer ensuite les conteneurs qui lisent
    ce fichier », **cochée par défaut**, qui nomme ces conteneurs ; recréer sans demander a été écarté (geste destructif) ;
  - enregistrement d'une seule valeur : l'avis nomme les conteneurs concernés et offre *Recréer les N* ;
  - onglet Docker : le repère « À recréer » (fichier lu, date du changement), *Recréer* sur la ligne, *Recréer les N* pour
    l'onglet, une confirmation qui nomme chaque conteneur, puis les recréations une par une, chacune journalisée ;
  - « lit ce fichier » = le `env_file:` du service le nomme, lu par `compose config --no-env-resolution` (mesuré : aucune
    valeur rendue) ; « a changé » = l'empreinte HMAC du contenu déposé diffère de la précédente (`env_delivery`, migration
    035) — un fichier volatil reposé à l'identique au démarrage ne marque rien ;
  - Spark protégé : l'écriture d'une valeur y est déjà refusée (§43.7, gel) ; une valeur du catalogue poussée avec
    `accept_protected` y marque les conteneurs, et les boutons refusent en nommant la levée (`423`, §37.7.3).
- **Découpage** (persisté ici, `CLAUDE.md` §5) :
  - **A** · `sparkd` : migration 035, l'empreinte au dépôt (`_apply_env`), `env_delivery` dans `GET /v1/sparks/{nom}` ;
    unitaires, API contre le vrai registre (un dépôt identique ne change pas `changed_at`, un changement le change, un
    dépôt raté ne le retient pas, le premier dépôt le laisse nul) ;
  - **B** · hôte console : `env` par conteneur dans l'inventaire (création, lecture des définitions au plus une fois par
    minute et par projet, les cinq états du §43.7 bis.3), la clé `config` du doublon ; la **preuve rouge d'abord** (une
    valeur changée puis un redémarrage laisse le conteneur sur l'ancienne valeur, et l'inventaire ne le dit pas) ; la
    mesure rejouée contre un vrai Docker (`scripts/mesures-spk211.mjs`) ;
  - **C** · onglet Docker : repère, *Recréer* sur la ligne, *Recréer les N*, avancement par ligne, refus sur Spark protégé ;
  - **D** · onglet Environnement : l'avis après une écriture, la case cochée par défaut à l'acceptation et à l'import ;
  - **E** · le briefing et le dossier de l'agent (ce que l'acceptation fait par défaut, et qu'il ne doit pas compter dessus),
    le manuel M8, `docs/DESIGN_SYSTEM_APP.md`, le seed, OP de déploiement ; E2E souris et clavier, captures observées.
- **Ce qui reste hors de l'unité** : reconstruire une image (SPK-191, toujours ouverte pour ce sens de « rebuild »).
- **État au 2026-12-19 — A à E implémentés et vérifiés en local** :
  - A : migration 035, `env_livraison.py`, `env_delivery` dans la description ; `tests/test_env_livraison.py` (18, dont 7
    preuves d'API **rouges sur le code d'avant**, et le seed qui date un changement des deux fichiers de `crm-production`) ;
  - B : `apps/webui/host/docker-env.js` et son branchement à `GET /api/spark/docker` ; `docker-env.test.js` (18) ; banc
    `node scripts/mesures-spk211.mjs` **vert contre un vrai Docker** (29.10.2, Compose v5.8.1), constat de `devis` rejoué ;
  - C et D : `recreation.js` (partagé), onglet Docker, onglet Environnement, proposition, import ; tests de rendu (27) ;
  - E : briefing et dossier (`tests/test_briefing_recreation.py`), manuel M8, SPK-DS-65, seed, OP-71 ; E2E dédié
    `e2e/recreation-env.test.mjs` vert (souris et clavier depuis l'accueil, refus `423` par requête directe), dix captures
    observées ; l'E2E dédié rejoint la campagne `make e2e`.
  - Campagne `make e2e` après synchronisation : 180 sur 182 ; l'assertion de « poser une variable AU CLAVIER » qui
    attendait l'ancien texte de la modale suit le nouveau (vert rejoué) ; « relier un port » (le focus après le choix de
    la portée, §14.3) échoue aussi avec la console d'avant SPK-211 — hors de cette unité, signalé à SPK-214.
  - **Reste pour `[x]`** : rejouer la lecture `compose config --no-env-resolution` sur le Compose d'une Forge réelle
    (OP-71, prérequis), et le déploiement vérifié.
- Dépend de : SPK-132 (le geste *Recréer*), SPK-45 (les gestes de cycle de vie), SPK-105 et SPK-114 (l'acceptation), SPK-97 (l'import d'un lot),
  SPK-58 et SPK-133 (le dépôt et le veilleur).

### [~] SPK-212 · La clé d'hôte d'un Spark est retenue sous son identifiant, pas sous son adresse

**Rapporté le 2026-12-15** par le responsable : « je suis sur Scaleway avec mon metal et pourtant de temps à autre j'ai
ça : REMOTE HOST IDENTIFICATION HAS CHANGED » pour `10.77.0.17`, sans avoir recréé de Spark ; puis « fix les connexions
générées ».

- **Constat mesuré** (lecture seule, 2026-12-15) : `redaction-devis` sur `spark-experiment` et `magiline-dev-demo` sur
  `spark-010` portent tous deux `10.77.0.17`, chacun avec sa clé stable ; le `known_hosts` du poste les retient sous la seule
  adresse. Détail et empreintes : `docs/DAT.md` §81.1.
- Spécification : `docs/DAT.md` **§81** (le contrat : `HostKeyAlias=spark-<id>` sur toute connexion vers un Spark composée par
  le produit) · §44.9.2 (la commande, refusée plutôt que piégée) · §44.9.8 (`ssh_commands`) · §17.4 (le fragment) · §37.2,
  §37.4, §37.4.7, §37.6, §37.7 (les connexions de la console) · §22.4 bis (la clé d'hôte jamais contournée) · §51.6 (la limite
  du banc que ce contrat lève) · manuel M6 (« Se connecter »).
- Dépend de : SPK-154, SPK-43.
- Portée : `commande_ssh`, `entrees_ssh`, `dossier` et `_acces_ssh` dans sparkd ; dans la console, une seule fonction qui
  compose la cible SSH d'un Spark, employée par `terminal.js` (sonde, session, conteneur), `docker.js`, `gestes-docker.js`,
  `shell-conteneur.js` ; preuves unitaires rouges sur le code d'avant ; la collision prouvée contre un vrai `sshd` ; parcours
  E2E de la section *Accès* ; vérification visuelle 1440 px et 390 px ; manuel M6, runbook agent, README si concerné ;
  `docs/PROD_MIGRATIONS.md` (sparkd et console à redéployer, aucune migration, aucune variable).
- DoD : celle du `CLAUDE.md` §17. Reste `[~]` tant que le redéploiement n'a pas été fait et vérifié sur une Forge réelle.
- **Codé le 2026-12-15.** sparkd : `alias_cle_hote`, `commande_ssh` / `entrees_ssh` / `dossier` reçoivent `spark_id`, le fragment
  porte `HostKeyAlias`. Console : `spark-ssh.js` (`cibleSsh`), employé par la sonde, la session, le terminal de conteneur, l'onglet
  Docker, les gestes et le sondage du shell ; `CibleSshError` → `409`.
  - Preuves sparkd `test_cle_hote_alias.py` : **8 rouges sur le code d'avant**, vertes après. `test_cle_hote_alias_sshd.py` : un
    vrai `sshd` (conteneur Debian 13), deux clés à la même adresse — l'ancienne forme reproduit le refus, l'alias l'évite, une clé
    qui change sous le même alias reste refusée (4 verts, jouée à part). Suite sparkd 3199 sur 3199 ; contrat OpenAPI régénéré.
  - Preuves console `spark-ssh.test.js` : **7 rouges sur le code d'avant** (les six connexions et le refus sans identifiant),
    12 vertes après ; console 2239 sur 2239. Les jeux de données des tests du terminal et de Docker portent désormais un `id`,
    comme tout Spark rendu par sparkd.
  - E2E : campagne complète **174 sur 174** ; « la section Accès donne une commande SSH par porte » et « copier le dossier »
    attendent l'alias, relu dans le presse-papier. Captures `spk154-acces-*` et `m6-connexion` observées (1440 px, 390 px).
  - **Pas éprouvé** : sur la machine du banc (verdict ajouté à `spk150-154-dossier-acces`, non rejoué) ni sur une Forge réelle (OP-67).

### [~] SPK-213 · L'identité créée avant l'amorçage est remise au compte rootless par l'amorçage

**Rapporté le 2026-12-19** par le responsable, sur un Spark **neuf** amorcé en rootless dès son premier amorçage :
l'identité SSH est restée sous `/root/.ssh`, le compte `spark-docker` ne peut pas cloner, et la console dit « Aucune
identité » alors que la clé de `root` est déjà la clé de déploiement du dépôt.

- **Constat mesuré** (lecture seule, 2026-12-19, journal de la Forge) : `spark.identity.create` à 10:00:45 (`path`
  `/root/.ssh/id_ed25519`), `spark.bootstrap` rootless à 10:02:27. L'identité a été créée avant tout relevé d'amorçage,
  et la règle du DAT §17.6 « aucun relevé → `root` » s'est appliquée. Rien ne la remet ensuite au compte.
- Spécification : `docs/DAT.md` **§17.7** (la remise par l'amorçage, ce qu'elle ne fait jamais, `account_settled`,
  l'écran avant l'amorçage) · §17.6 · §42.7 (la ligne `identite`, le sort `repris`) · §42.8 · §42.9.7 ·
  `docs/DESIGN_SYSTEM.md` §1.5 bis, §14.6, §1.3 · `docs/MANUAL_PLAN.md` M6 · `docs/manuel/M6-acces.md` (« Cloner un
  dépôt privé : l'identité du Spark »).
- Corrige : SPK-167 (la limite « aucune clé migrée d'office », retirée). Dépend de : SPK-74, SPK-167, SPK-54, SPK-95.
- Portée : (a) `identity.REMISE` et `identity.remettre` ; la remise jouée par `run_bootstrap` à chaque amorçage dont le
  relevé final dit rootless, sa ligne de compte rendu, sa ligne de journal ; le doublon de pilote. (b)
  `account_settled` dans `GET /v1/sparks/{name}/identity` ; la section « Identité du Spark » le nomme avant l'amorçage ;
  le sort `repris` dans le compte rendu de l'amorçage. Contrat OpenAPI régénéré ; manuel M6 ; changelog ;
  `docs/PROD_MIGRATIONS.md` (OP-68 : `sparkd` et console à redéployer, puis rejouer l'amorçage du Spark concerné ;
  aucune migration, aucune variable).
- Hors périmètre : `known_hosts` (DAT §17.6) ; la pose de `git` par l'amorçage, constat du même jour traité par SPK-216.
- DoD : celle du `CLAUDE.md` §17. Preuves attendues : le script de remise joué au vrai `sh` (paire de `root` remise
  avec la même empreinte ; rien sans paire de `root` ; rien si le compte a déjà une partie de paire ; jamais de
  `ssh-keygen` ; la copie de `root` intacte), **rouges sur le code d'avant** au niveau de l'API (identité créée avant un
  amorçage rootless : le compte n'a rien après l'amorçage) ; l'API : remise, idempotence (second amorçage : rien),
  amorçage enraciné (rien), Spark sans identité (rien), ligne de compte rendu, deux lignes de journal, échec de la
  remise rendu en `502` ; `account_settled` avant et après l'amorçage ; la console : les deux phrases avant l'amorçage,
  le sort `repris` ; un parcours E2E qui crée l'identité, amorce en rootless au clavier et lit le chemin du compte ;
  vérification visuelle depuis l'accueil, 1440 px et 390 px. Reste `[~]` tant que le redéploiement n'est pas fait et
  vérifié sur une Forge réelle.
- **Codé le 2026-12-19.** sparkd : `identity.REMISE` / `remettre` (relu après coup, empreinte comparée), joué par
  `run_bootstrap` quand le relevé final dit rootless ; ligne `identite` au sort `repris` ; `spark.identity.create`
  (`by: bootstrap`) ; `account_settled` ; une ligne de définition dans le briefing et le dossier (`_ligne_identite`).
  Console : `compteProvisoire` dans `spark-identity.js`, sort `repris` dans `SORTS_AMORCAGE` (un sort inconnu y
  disparaissait sans rien dire). Contrat OpenAPI et `types.d.ts` régénérés (ce dernier rattrape aussi le retard laissé
  après SPK-196, signalé par SPK-212).
  - Preuves sparkd `test_identite_remise_amorcage.py` (27) : au vrai `sh`, la remise copie la paire telle quelle, ne
    génère jamais (`ssh-keygen` enregistré, jamais appelé), ne remplace rien, est idempotente ; à l'API, **8 rouges sur
    le code d'avant** ; le briefing et le dossier nomment le chemin et le compte. `test_identite_remise_conteneur_debian.py`
    (4, Debian 13, vrai `chown`, vrai `sshd`) : le tiers refuse `spark-docker` avant la remise et l'accepte après, même
    empreinte. Deux preuves de SPK-167 qui supposaient l'ancien comportement posent désormais l'état d'avant le correctif
    explicitement. Suite sparkd 3234 sur 3234 ; console 2245 sur 2245 (`spark-identite-compte.test.js`, rouge d'abord).
  - E2E `e2e/identite-amorcage.test.mjs` (pile à part, ajouté à `make e2e`) : vert ; captures `spk213-*` observées
    (1440 px, 390 px) ; illustration `m6-identite` renouvelée. Les 20 parcours de la campagne qui touchent l'amorçage ou
    l'identité, rejoués à part : 19 verts ; « amorcer ACCORDE la clé de la console » échoue **à l'identique sur le code
    d'avant** joué de la même façon (la création de son Spark n'aboutit pas hors de la campagne complète).
  - **Pas éprouvé** : la campagne E2E complète d'un trait (elle dépasse la durée d'une commande au premier plan) ; une
    Forge réelle (OP-68).

### [~] SPK-214 · Un domaine tenu ailleurs : la route porte son ancre DNS, l'assistant compose la consigne du propriétaire

**Demandé le 2026-12-19** par le responsable, sur `#/sparks/app-lumissoly/routes` : premier domaine dont la zone est tenue
par le client, en `CNAME` vers un nom de `lelabs.tech`. Le montage marche, mais l'écran montre comme des routes les noms
internes qui ne servent qu'à recevoir le `CNAME`. Décision : « go ahead, one anchor per route, refuse direct A ».

- **Constat mesuré** (lecture seule, 2026-12-19) : quatre routes pour deux noms publics ; les deux routes
  `*.lumissoly.customers.lelabs.tech` ne servent aucun trafic (Caddy apparie `Host: app.lumissoly.com`), ajoutent une
  seconde origine publique, et ne peuvent pas être retirées sans que l'inventaire offre de supprimer leur `A`. Détail :
  `docs/DAT.md` §82.1.
- Spécification : `docs/DAT.md` **§82** (l'ancre portée par la route, le mode déduit, le `A` direct refusé, la lecture aux
  serveurs qui font autorité, les verdicts, l'assistant, la conversion de Lumissoly, le doublon `SPARK_DNS_RESOLVER`, la
  surface d'API) · §38.8.2 et §38.8.3 révisés (une ancre est servie) · §38.9.2 révisé (l'exception du côté propriétaire) ·
  §38.6.4 bis (la route d'abord) · §38.5.2 · §53.3 (le huitième doublon) · §67.2 (la fiche) · `docs/SCHEMA.md` §6
  (`dns_anchor`, migration 034) · `docs/DESIGN_SYSTEM.md` §6.27, §6.13 · `docs/MANUAL_PLAN.md` M7 ·
  `docs/manuel/M7-domaine.md`.
- Dépend de : SPK-47, SPK-77, SPK-78, SPK-88, SPK-89, SPK-100.
- Portée : (a) sparkd — migration 034, `declare` / `update` / `match` / `listing`, les bornes du §82.2, la fiche et la
  récupération, le seed (une route externe avec ancre), la ligne de définition du briefing ; contrat OpenAPI régénéré.
  (b) console hôte — la lecture publique (`dns-public.js`), le classement, les verdicts, la consigne, les routes
  `/api/dns/externe/*`, `etat-routes` étendu, le doublon `SPARK_DNS_RESOLVER` (`epreuve.js`, `.env.example`, README).
  (c) écran — l'assistant dans « Ajouter une route », le champ « Ancre DNS » de « Modifier », le verdict par route, la ligne
  « Ancre DNS », l'inventaire « servi — ancre de » ; design system ; manuel M7 ; `docs/PROD_MIGRATIONS.md` (sparkd et
  console à redéployer, migration 034, puis la conversion de Lumissoly du §82.10).
- DoD : celle du `CLAUDE.md` §17, avec les preuves du DAT §82.14. Reste `[~]` tant que le déploiement et la conversion de
  Lumissoly n'ont pas été faits et vérifiés sur la Forge réelle.
- **Codé le 2026-12-19.** Révision en codant, portée au DAT §82.2 : l'écran **propose** l'ancre sans l'exiger — aucune
  API ne peut tenir cette règle (`sparkd` ignore les zones du compte), et un refus tenu par le seul navigateur n'en est
  pas un (CLAUDE.md §10). Ajouts en codant : une ancre à l'apex d'une zone est refusée (§82.7) ; la pile E2E monte le
  doublon du DNS public dès qu'elle double le fournisseur, faute de quoi la campagne interrogerait les vrais serveurs.
  - Preuves sparkd `test_ingress_ancre.py` (31) : migration 034 aller et retour, bornes nommées, `update` sans toucher
    `applied_at`, `match` et `via`, fiche et récupération (ancre prise : nommée, route rétablie sans elle), briefing ;
    **25 rouges sur le code d'avant**. Seed : une route externe avec ancre, une sans (`test_seed.py`). Contrat OpenAPI et
    `types.d.ts` régénérés.
  - Preuves console : `dns-public.test.js` (11, le vrai résolveur de Node contre un serveur UDP), `dns-externe.test.js`
    (20, une par ligne du tableau des verdicts), `dns-externe-routes.test.js` (11, par l'API de l'hôte : l'ancre relue
    chez `sparkd`, refus 404/409/422, l'inventaire et la suppression refusée), `spark-routes-externe.test.js` (14),
    `forge-dns.test.js`, `epreuve.test.js` (le huitième doublon). Lecture réelle, en lecture seule, de `lumissoly.com` :
    `CNAME` des deux sous-domaines, apex en `A`, nom absent en `inexistant`.
  - E2E `e2e/domaine-externe.test.mjs` (pile à part, ajouté à `make e2e`) : 4 sur 4 — le seed lu, l'assistant au clavier
    (refus de l'apex, aperçu, pose), « Rattacher une ancre » puis le CNAME posé et relu, l'inventaire et le refus de
    suppression par requête directe. Captures `spk214-*` observées à 1440 px et 390 px ; deux défauts vus en capture et
    corrigés (le suffixe de zone rogné, une ancre longue qui débordait dans l'inventaire). Illustration `m7-domaine-externe`.
  - Défauts trouvés par la campagne et corrigés avant le commit (DESIGN_SYSTEM §14.3, SPK-DS-64) : le classement
    repeignait pendant le `change` du domaine et la frappe du port s'y versait (« 8080boutique.exemple.test ») ; toute
    repeinture rendait le focus au premier contrôle de la modale ; le curseur d'un champ numérique revenait au début.
    Preuve E2E rouge d'abord (« 3000app.client.test », puis « 0030 »), verte ensuite. Sous-campagne
    `parcours.test.mjs` filtrée sur routes, DNS, jokers et refus : 25 sur 26 ; l'échec restant (« redemander l'autre
    mode est REFUSÉ ») dépend d'un amorçage fait par un parcours que le filtre écarte.
  - Un échec intermittent de « Rattacher une ancre » (1 sur 7 exécutions, avant ces correctifs, délai sans erreur) ;
    non reproduit depuis. Une capture d'échec reste armée dans la preuve.
  - Campagne E2E complète rejouée après SPK-211 : 180 sur 182 ; les deux échecs corrigés (dont « relier un port »,
    `ed6dd93`) et rejoués seuls, verts ; la campagne entière n'a pas été rejouée après ces correctifs.
  - **Éprouvé sur la Forge réelle `spark-010`** (sparkd `ed6dd93`, 2026-12-21) : la conversion de Lumissoly (DAT §82.10),
    à l'écran de la console — deux routes internes retirées, deux ancres rattachées (aperçu « Aucun changement »),
    verdicts « CNAME → ancre », inventaire « Ancre de … » sans case ; `app.lumissoly.com` et `oauth.lumissoly.com`
    répondent comme avant.
  - **Pas éprouvé** : `spark-experiment`, qui porte encore `f0e58a9` (OP-70 en attente).

### [~] SPK-215 · Le briefing dit qu'un SLA peut être programmé, et ce qu'un instantané capture

**Demandé le 2026-12-19** par le responsable, devant la réponse d'un agent qui lisait le dossier d'un Spark sans SLA (« rien
dans le dépôt ne décrit les instantanés du Spark… vérifiez la fréquence, la conservation, l'emplacement, l'atomicité par
volume ») : « un agent qui regarde ne sait même pas que les Sparks peuvent être configurés pour prendre des instantanés ».

- **Constat** (code relu, 2026-12-19) : sans SLA, la section « Instantanés » de `BRIEFING.md` et du dossier §7 bis dit
  « Aucun SLA : ce Spark n'est pas sauvegardé automatiquement » et rien de ce qu'un SLA règle, de qui le règle ni de ce
  qu'un instantané capture. Détail : `docs/DAT.md` §44.12 bis.
- Spécification : `docs/DAT.md` **§44.12 bis** · §44.12 (la section, complétée) · §44.4, §44.6 · §19.1 à §19.5 · §74.2 à
  §74.8 · §55.3 (pas de paire `sla.?`) · `docs/AGENT_RUNBOOK.md` §H · `docs/MANUAL_PLAN.md` M6 · `docs/manuel/M6-acces.md`.
- Dépend de : SPK-187 (la section), SPK-182 (le SLA), SPK-13 (les instantanés).
- Portée : `_lignes_instantanes` (les sept points du §44.12 bis, avec et sans SLA) ; les clés `whole_cell` et `limits` de
  `snapshots` (écart lu dans `cron`) ; un test qui tient « un seul disque » contre `translate` ; runbook §H (le renvoi) ;
  manuel M6 ; changelog.
- Hors périmètre : une paire `sla.?` (la cellule ne propose pas de SLA, elle le demande) ; tout état d'instantané au
  briefing ; toute évolution du SLA lui-même.
- DoD : celle du `CLAUDE.md` §17, avec les preuves du DAT §44.12 bis (rouges avant ; modèle, rendu des deux présentations,
  garde « un seul disque », API contre le vrai registre ; E2E depuis l'accueil ; capture du dossier observée). Reste `[~]`
  tant que le briefing d'une cellule réelle n'a pas été relu après déploiement.

**État (2026-12-19) : implémenté et vérifié en local, `[~]`.** `tests/test_briefing_instantanes.py` : 16 preuves, **9 rouges sur le
code d'avant** (le modèle sans `whole_cell` ni `limits` ; les deux présentations, avec et sans SLA, ne disaient aucune des définitions ;
le dossier rendu par l'API et le briefing poussé dans la cellule non plus) ; la garde « un seul disque » contre `translate`. Les 514
tests `sparkd` qui touchent le briefing sont verts. E2E « le dossier d'un Spark sans SLA dit qu'un SLA peut être programmé… » vert :
depuis l'accueil, `api-plafonnee`, dossier déplié ; SLA programmé au clavier ; dossier relu (politique en clair, définitions
toujours là) ; SLA retiré par l'écran. Captures `spk215-dossier-sans-sla`, `-avec-sla`, `-avec-sla-mobile` observées. Console 2245
verts. **Reste** : relire `/etc/spark/BRIEFING.md` dans une cellule réelle après déploiement de `sparkd` (OP-69).

### [~] SPK-216 · L'amorçage pose `git` sur toute famille qui sait le recevoir

**Demandé le 2026-12-19** par le responsable (« git should be part of the bootstrap »), après le constat fait sur
`app-lumissoly` : `git` y venait de l'image Ubuntu, et l'amorçage ne le pose nulle part. Mesuré le même jour, aucune image de
conteneur des familles servies ne porte `git` ; un Spark Debian 13 a une identité pour cloner, et rien pour cloner.

- Spécification : `docs/DAT.md` **§42.15** (le constat mesuré, la règle, l'ordre, les familles, ce que voit un Spark déjà
  amorcé, ce que l'agent en lit, hors de l'unité) · §42.1 (la ligne `git` de la table) · §42.14 (la capacité `git`) ·
  §42.11 et §42.11 ter (les gabarits de pose, `xbps` et `apt-rpm`) · §42.12 (aucune ligne sur une famille qui ne le reçoit
  pas) · §44 (le briefing et le dossier) · `docs/MANUAL_PLAN.md` M6 · `docs/manuel/M6-acces.md` (« Amorcer le Spark, une
  fois »).
- Dépend de : SPK-54 (l'amorçage), SPK-98 (la table des familles), SPK-74 / SPK-167 / SPK-213 (l'identité qui sert à cloner).
- Portée : `familles.GIT`, l'élément ajouté aux familles servies sauf `emerge`, `capabilities.git` ; la ligne `git` du relevé
  et du jugement ; `script_pour("git")` par le gabarit de la famille, avec un gabarit pour `xbps` et `apt-rpm` ; le doublon de
  pilote qui porte l'effet de la pose ; la ligne de définition du briefing et du dossier ; manuel M6 et son illustration de
  l'amorçage ; changelog ; `docs/PROD_MIGRATIONS.md` (OP : `sparkd` à redéployer, puis rejouer l'amorçage d'un Spark sans
  `git` ; aucune migration, aucune variable). `run_bootstrap` n'a pas à changer : il joue le script de chaque élément qui
  manque.
- Hors périmètre : `known_hosts`, `git config`, identifiants HTTPS ; la colonne du catalogue (elle ne nomme pas `git`).
- DoD : celle du `CLAUDE.md` §17. Preuves attendues : **rouges sur le code d'avant** — le relevé d'une cellule sans `git`
  rend une ligne `git` absente, l'amorçage la pose et la rend « installé » ; la pose jouée au vrai gestionnaire de paquets
  dans un conteneur Debian 13 (le script que le code compose, puis `git --version`) ; un Spark complet qui n'a que `git` à
  recevoir ne rejoue que `git` (aucune commande Docker) ; aucune ligne `git` pour `emerge` ; un gabarit pour chaque famille
  qui le reçoit ; le briefing et le dossier nomment `git` dans les trois cas (amorcé, jamais amorcé, famille sans `git`) ;
  un parcours E2E depuis l'accueil qui amorce et lit la ligne *git* ; vérification visuelle, 1440 px et 390 px. Reste `[~]`
  tant que la pose n'est pas éprouvée sur une Forge réelle.
- **Codé le 2026-12-19.** sparkd : `familles.GIT` (toutes les familles servies sauf `emerge`, qui passe à `SSH_SEUL`),
  `capabilities.git` ; `git` dans `bootstrap.RELEVE` (gardé contre le pipeline vide), sa ligne dans `juger` après les clés,
  `script_pour("git")` par le gabarit de la famille, gabarits `xbps` et `apt-rpm` ; le doublon de pilote porte l'effet de
  la pose ; `briefing._ligne_git` (briefing et dossier). `run_bootstrap` inchangé. Contrat OpenAPI inchangé
  (`capabilities` n'y est pas typé).
  - Preuves `test_amorcage_git.py` (38) : **36 rouges sur le code d'avant** ; relevé, jugement, ordre, familles, gabarits
    mesurés, capacité, API (pose, second passage inchangé, Spark amorcé avant qui ne reçoit que `git`, journal, Alpine,
    catalogue), texte de l'agent dans les trois cas. `test_amorcage_git_conteneur_debian.py` (4, `debian:13-slim`) : le
    relevé réel dit `git` absent, la commande que le code compose le pose, le relevé suivant le voit, le compte qui
    clonerait l'exécute. Huit preuves d'avant qui figeaient cinq éléments ou une cellule « complète » sans `git` suivent
    la nouvelle règle. Suite sparkd verte.
  - E2E `e2e/amorcage-git.test.mjs` (pile à part, ajouté à `make e2e`) : vert — depuis l'accueil, relevé au clavier (ligne
    git « absent », entre les clés et le dépôt), amorçage au clavier (« installé », version), second amorçage
    (« inchangé », aucune pose rejouée), journal. Captures `spk216-*` observées (1440 px, 390 px) ; illustration
    `m6-amorcage` renouvelée. Trois parcours de la campagne qui comptaient les lignes suivent la règle (6, 7, 4).
  - **Pas éprouvé** : la campagne E2E complète d'un trait ; une Forge réelle (OP-72).

### [ ] SPK-217 · Les projections d'une cellule sont verrouillées depuis la Forge

**Demandé le 2026-12-21** par le responsable : un agent connecté en SSH, root ou rootless, écrit dans les fichiers générés
(`/etc/spark/env`…) au lieu de déposer une proposition `.?` ; `sparkd` doit continuer de les générer, et la pile de les lire.

- Spécification : `docs/DAT.md` **§83** (le constat, la règle, les mesures V1 à V10, ce qui est verrouillé, le geste « lever,
  écrire, reposer », le pilote de stockage, ce qui n'est jamais tu, ce que l'agent lit, ce qui ne change pas, la limite, le
  pilote factice, les paragraphes que le code réécrira, hors périmètre, preuves attendues) · §43.2, §43.5.2, §54.7, §54.8,
  §55.6, §44 (réécrits avec le code, §83.12) · `docs/AGENT_RUNBOOK.md`.
- Dépend de : SPK-58 (l'environnement), SPK-94 (l'ouverture au compte rootless), SPK-104 / SPK-105 (notes et `.?`),
  SPK-133 (le veilleur des démarrages), SPK-211 (l'empreinte de livraison).
- **Mesuré avant le code, le 2026-12-21** (`e2e/forge-vm/epreuves/spk217-mesures.mjs`, banc `make forge-vm`, Incus 7.8,
  ZFS 2.4.1, noyau 7.0.0-34, cellules `ubuntu/24.04` créées et amorcées par l'API ; 66 verdicts verts au troisième passage,
  les deux premiers rouges sur des défauts du script de mesure) : `chattr +i` posé depuis la Forge dans le bac à sable de
  `sparkd.service` tient sur ZFS et tmpfs ; root de la cellule et un conteneur `--privileged` ne peuvent ni écrire, ni
  déplacer, ni lever ; les `.?` restent écrivables ; la pile lit (`env_file:`, montages) ; Incus réécrit sur place (inode
  inchangé) ; sans levée, l'écriture du produit échoue **en silence** (API 200) et le démarrage ne livre plus les secrets ;
  un Spark arrêté n'offre aucun chemin ; arrêt, instantané, restauration et suppression aboutissent ; un `mount --bind`
  par-dessus passe (la limite du §83.10).
- Portée : un gestionnaire de contexte unique « lever, écrire, reposer » par Spark (compteur d'imbrication, verrou par Spark,
  `finally`), autour de toute application de projections, ouverture rootless et création de `/etc/spark` comprises ; la
  levée et la repose par `chattr` sur `/proc/<PID>/root/…` ; la liste lue dans la cellule (tout fichier sauf `*.?`, et les
  trois dossiers, plus `/etc/profile.d/spark-env.sh`) ; aucune écriture sur un Spark arrêté, nommée dans la réponse ;
  le démarrage qui lève puis verrouille `/run/spark` ; le verrou seulement sur un pool `zfs`, l'avertissement
  `VERROU-PROJECTIONS` au préflight ; l'audit `projection.lock_failed` ; le pilote factice qui porte l'attribut ; la
  définition du §83.8 au briefing, au dossier, au runbook et dans l'en-tête des projections ; manuel si un écran change ;
  changelog ; `docs/PROD_MIGRATIONS.md` (OP : redéployer `sparkd`, relever `lsattr` dans une cellule ; aucune migration,
  aucune variable).
- Hors périmètre : la détection et la conversion d'une écriture contournée ; `authorized_keys` ; les pilotes `btrfs` et
  `dir` ; le démon rootless inactif après un amorçage rendu 200 (`docs/INCONSISTENCY_REPORT.md`).
- DoD : celle du `CLAUDE.md` §17, preuves du §83.14. Reste `[~]` tant que le verrou n'est pas relevé sur une Forge réelle.

### [ ] SPK-219 · L'amorçage rootless rend « installé » sans démon rootless actif : le premier geste ne suffit pas

**Demandé le 2026-12-23** par le responsable : consigner le constat au backlog, **sans le coder**.

- Constat (sur la Forge de production **spark-010**, `sparkd` `ed6dd93`, le 2026-12-23, trois Sparks créés et amorcés par
  la console, image `images:debian/13`) : `POST /v1/sparks/{nom}/bootstrap` avec `{"rootless": true}` rend `200`,
  `changed: true`, la ligne `docker` en `installé` **avec `mode: null`** ; dans la cellule, `docker-ce-rootless-extras` et
  `uidmap` sont posés, mais aucun service utilisateur `docker` n'existe pour `spark-docker`
  (`systemctl --user is-active docker` → inactif, pas de `/run/user/1000/docker.sock`), le briefing dit « Mode Docker :
  absent » et les projections restent fermées au groupe. **Le second amorçage identique** reprend le démon : ligne
  `rootless` `amorcé · installé · service utilisateur détecté`, mode `rootless`, projections ouvertes.
  Fréquence : **2 Sparks sur 3** (`kywguru`, `p2enjoy`) ; le troisième (`journeesdecouverte`) a été rootless dès le
  premier geste.
- Rejoint le constat du 2026-12-21 au banc (`ubuntu/24.04`, `docs/INCONSISTENCY_REPORT.md`, « Amorçage rootless rendu 200
  « installé », démon rootless inactif ») : ce n'est donc ni propre au banc, ni propre à une famille d'images.
- Contradiction avec la spécification : le §42.2 bis veut qu'un amorçage qui ne trouve pas `rootless` au second relevé
  échoue en `502 bootstrap_failed`, sans audit de succès.
- Contournement employé (et à dire tant que ce n'est pas corrigé) : rejouer **Amorcer ce Spark** une seconde fois, puis
  relire le mode (`GET …/bootstrap`, ligne `docker`, `mode: rootless`).
- À mesurer avant tout code : la cause de l'échec du premier geste (journal utilisateur de `spark-docker`,
  `dockerd-rootless-setuptool.sh check`, ordre `linger` / installation), et l'arbitrage déjà demandé au rapport
  d'incohérences (refuser en `502` comme le dit le §42.2 bis, ou faire converger l'amorçage en un seul geste).
