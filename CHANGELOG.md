# CHANGELOG

## [Non publié]

### Ajouté
- **SPK-216 — L'amorçage pose `git`.** Constat sur `app-lumissoly` (2026-12-19) : `git` y venait de l'image Ubuntu, et
  l'amorçage ne le posait nulle part ; mesuré le même jour, aucune image de conteneur des familles servies ne le porte —
  un Spark Debian 13 avait une identité pour cloner et rien pour cloner. `git` devient un élément du relevé, détecté par
  `git --version` et posé s'il manque, depuis les paquets de la distribution ; il suit les clés et précède le dépôt
  Docker, et figure au compte rendu ligne par ligne. Toutes les familles servies le reçoivent, sauf Gentoo (aucun arbre
  Portage dans l'image) ; Void et ALT gagnent un gabarit de pose. La capacité `git` entre dans la table du catalogue.
  Le briefing et le dossier de l'agent disent ce que l'amorçage garantit de `git`, sans recopier de version. Un Spark
  déjà amorcé dont l'image n'a pas `git` cesse d'être « complet » jusqu'à ce qu'on rejoue l'amorçage, qui ne pose alors
  que `git`. Manuel M6 et son illustration ; DAT §42.15 ; OP-72.
- **SPK-211 — Un conteneur qui n'a pas l'environnement actuel est marqué « À recréer », et se recrée dans le même flux.**
  Constat sur `devis` (2026-12-10) : un secret changé, la cellule redémarrée, le même conteneur relancé avec l'ancienne
  valeur et quarante minutes de `401` que rien ne signalait ; la seule sortie était *Recréer*, conteneur par conteneur,
  depuis l'inspection de chacun. Désormais `sparkd` retient l'empreinte HMAC du contenu de `/etc/spark/env` et de
  `/run/spark/secrets` à chaque dépôt et date leur **changement réel** (`env_delivery`, migration 035 — un fichier reposé
  à l'identique au démarrage ne date rien) ; la console lit le `env_file:` de chaque service par `compose config
  --no-env-resolution` (aucune valeur ne traverse) et marque « À recréer » tout conteneur créé avant le changement d'un
  fichier qu'il lit. Onglet Docker : le repère, *Recréer* sur la ligne, *Recréer les N* — une confirmation qui nomme
  chacun, puis les recréations une par une, chacune journalisée. Onglet Environnement : un avis après chaque écriture,
  avec *Recréer les N* ; à l'acceptation d'une proposition et à l'import d'un lot, une case « Recréer ensuite » **cochée
  par défaut** (décision du responsable) qui nomme les conteneurs. Spark protégé : les boutons restent visibles et
  refusent (`423`). Le briefing et le dossier disent à l'agent que `env_file:` décide du repère et que l'acceptation
  recrée d'office, sans garantie. Banc `node scripts/mesures-spk211.mjs` contre un vrai Docker. Aucune variable ; le
  doublon `SPARK_DOCKER_COMMAND` gagne les clés `config` et `creations`. DAT §43.7 bis ; SCHEMA §10 nonies ; manuel M8 ;
  SPK-DS-65 ; OP-71.
- **SPK-214 — Un domaine tenu par quelqu'un d'autre : la route porte son ancre DNS, et l'écran ne montre plus les noms
  internes comme des routes.** Constat sur `app-lumissoly` : `app.lumissoly.com` (zone du client, `CNAME`) et sa cible
  `app.lumissoly.customers.lelabs.tech` étaient deux routes, la seconde ne servant aucun trafic mais ajoutant une
  origine publique et un certificat, et impossible à retirer sans que l'inventaire offre de supprimer son `A`. Désormais
  l'**ancre** est un attribut de la route (`dns_anchor`, migration 034 ; une par route, jamais une route ni une origine) ;
  `match` la tient pour servie (l'inventaire dit « Ancre de … » et la suppression la refuse). « Ajouter une route »
  reconnaît un domaine hors du compte, lit ce qu'il porte **aux serveurs qui font autorité** (pas à un cache), propose
  l'ancre, montre ce qui sera écrit dans notre zone et l'enregistrement à transmettre au propriétaire — un `CNAME`, un
  `ALIAS` à l'apex, **jamais un `A` direct** (décision du responsable). Chaque route externe porte un verdict (« CNAME →
  ancre », « Ancre absente », « A direct — à remplacer par un CNAME », « En attente du propriétaire », « Sans ancre »…)
  et son geste (« Rattacher une ancre », « Reposer l'ancre »). L'ancre voyage dans la fiche de sauvegarde ; le briefing
  dit qu'elle n'est pas une adresse du service. Huitième doublon d'épreuve `SPARK_DNS_RESOLVER`. L'écran **propose**
  l'ancre sans l'exiger — aucune API ne peut tenir cette règle (DAT §82.2). DAT §82 ; manuel M7 ; runbook agent E ;
  SPK-DS-64 ; OP-70, qui porte aussi la conversion de Lumissoly.

### Corrigé
- **SPK-215 — Un agent ne savait pas qu'un Spark peut prendre des instantanés automatiques.** Sans SLA, la section « Instantanés » du
  briefing et du dossier se réduisait à « Aucun SLA : ce Spark n'est pas sauvegardé automatiquement », et un agent raisonnait sur
  d'autres systèmes (fréquence, conservation, emplacement, atomicité par volume). Elle dit désormais, **avec ou sans SLA** : qu'une prise
  capture toute la cellule en un seul instant (un Spark n'a qu'un disque), sans cohérence applicative ni mémoire ; qu'un SLA peut être
  programmé, ses bornes (crontab UTC, 15 minutes au moins, rétention par âge et/ou nombre, jamais le plus récent ni un manuel) ; que la
  personne le règle (console ou `PUT /v1/sparks/<nom>/sla`, aperçu d'abord) et que la cellule ne peut que le demander ; l'instantané
  manuel ; la restauration et `accept_losing_newer`. `briefing.json` gagne `snapshots.whole_cell` et `snapshots.limits`. Une preuve tient
  « un seul disque » contre la traduction d'un manifeste. Aucune migration, aucune variable. DAT §44.12 bis ; manuel M6 ; runbook agent H.
- **SPK-213 — Sur un Spark neuf, l'identité SSH créée avant l'amorçage rootless restait sous `/root`.** Le compte `spark-docker`, qui
  fait tourner la pile et clone, ne pouvait pas s'en servir, et la console disait « Aucune identité » alors que la clé était déjà la clé de
  déploiement du dépôt. Avant le premier amorçage, le mode n'est pas connu et la clé naît sous `/root` ; désormais **chaque amorçage
  rootless remet cette paire au compte** — même clé, même empreinte, rien à changer chez GitHub —, sans jamais en générer ni en remplacer
  une, et la copie de `root` reste. Le compte rendu porte une ligne « identité SSH du compte rootless » au sort **repris** (nouveau), le
  journal une ligne `spark.identity.create` (`by: bootstrap`). Avant l'amorçage, la section « Identité du Spark » nomme le compte non fixé
  (« root, jusqu'à l'amorçage ») ; `GET /v1/sparks/{name}/identity` rend `account_settled`. Le briefing et le dossier de l'agent disent où
  vit l'identité et sous quel compte cloner. Un Spark déjà dans cet état se répare en rejouant l'amorçage. Prouvé au vrai `sh`, dans un
  conteneur Debian 13 (le tiers refuse le compte avant, l'accepte après, même empreinte), par l'API et par un parcours E2E. Aucune
  migration, aucune variable. DAT §17.7 ; manuel M6 ; runbook agent D ; OP-68.
- **SPK-212 — « REMOTE HOST IDENTIFICATION HAS CHANGED » en entrant dans un Spark qui n'avait pas changé.** Toutes les Forges ont le
  même réseau privé, et OpenSSH retenait la clé d'hôte d'un Spark sous son adresse : `redaction-devis` (spark-experiment) et
  `magiline-dev-demo` (spark-010), tous deux en `10.77.0.17`, s'écrasaient dans le `known_hosts` du poste. Toute connexion vers un Spark
  composée par le produit nomme maintenant la clé par l'identifiant du registre, `-o HostKeyAlias=spark-<id>` : les commandes de la section
  Accès et du dossier, le fragment `ssh_config`, et les connexions de la console (sonde, terminal, terminal de conteneur, onglet Docker,
  gestes, sondage du shell). Sans identifiant valide, aucune connexion ne part (refus nommé, `409`). Une clé qui change **sous le même
  identifiant** reste refusée. Chaque Spark est réappris une fois après le déploiement. Prouvé contre un vrai `sshd` (le défaut reproduit
  par l'ancienne forme, levé par l'alias). Aucune migration, aucune variable. DAT §81 ; manuel M6 ; runbook agent C.1 ; OP-67.
- **Un plan refusé par l'hôte restait à l'écran à côté de son refus (assistant « Installer cette Forge », SPK-68).** L'hôte refait le diagnostic au moment du geste (§50.4) ; quand un support était devenu occupé entre le plan et l'exécution, il refusait bien — avant toute écriture, rien n'était installé, les données du support intactes — mais l'écran montrait le refus rouge AU-DESSUS du plan refusé, « Exécuter le plan vérifié » encore actif, la frappe `EFFACER …` en place et un relevé qui disait toujours « deux supports libres ». Un refus qui dit que la machine a changé (`not_eligible`, `unsafe_devices`, `sudo_required`, `diagnostic_required`, `memory_too_small`, `invalid_plan`, `zfs_upgrade_unavailable`) retire maintenant le plan, sa case et sa frappe, **refait le relevé** (lecture seule) et redit le refus ; les refus qui ne disent rien de la machine (la frappe à corriger, une installation en cours, le paquet non publié, une panne de transport) laissent le plan. Trouvé sur une machine nue (`spk68-garde-fous`) ; `forge-installer.test.js` (`refusInvalidantLePlan`, rouge d'abord) ; DESIGN_SYSTEM_APP SPK-DS-12.
- **Un Spark `shared-pinned` ne pouvait pas être appliqué.** À l'application, la découpe de ses cœurs reconfigure tous les Sparks du pool partagé — le nouveau compris, dont la cellule n'existe pas encore ; cette absence
  (une `InstanceAbsente`, distincte d'une panne) interrompait l'application par une erreur 500, cœurs déjà retirés au pool. Elle est maintenant passée comme les autres écarts, que la réconciliation reprend. Trouvé en écrivant
  la récupération (SPK-166), qui doit refuser ce mode ; `tests/test_epingle_application.py`.
- **Deux instantanés pris dans la même seconde pouvaient se lire à l'envers dans une sauvegarde.** La liste du manifeste et celle de la couverture étaient triées par `created_at, id` ; l'identifiant finit par un suffixe aléatoire.
  Le tri est maintenant l'ordre de création (`created_at, rowid`) — sans quoi « les instantanés plus récents qui restent sur le S3 » nommait le mauvais.
- **SPK-168 — « Restaurer en perdant ces instantanés » lève la garde par le VOLUME, plus par le périphérique `root`.** Incus 7.6 rejette `zfs.remove_snapshots` sur le périphérique `root` (`Invalid device option`, mesuré par SPK-160) : cette restauration
  échouait donc sur une Forge en 7.6, et le retour à un instantané choisi de la future récupération en dépend. `sparkd` pose maintenant l'option sur le volume de stockage (lecture-modification-écriture par l'API), restaure, puis la **retire** — même
  si la restauration échoue, et le dit s'il ne peut pas la reposer. Prouvé par la forme des requêtes **et sur un Incus 7.6 réel** (machine virtuelle d'épreuve : il ne reste que l'instantané choisi, l'option du volume est retirée) ; non établi sur Incus 7.4. OP-61.
- **Incus 7.6 refuse les clés de configuration inconnues : la restauration ne pose plus `volatile.spark.restoring`.** Ce marqueur « restauration en cours » n'était lu par personne et faisait échouer toute restauration avec perte sur un Incus réel ; il est retiré, la garde d'une récupération en cours est celle du registre (`backup_recovery`). Trouvé par l'épreuve de SPK-166 sur la machine virtuelle ; `tests/test_incus_restauration_volume.py` (un hôte de test qui refuse les clés inconnues).
- **Une copie récupérée (`<nom>-recupere`) ne démarrait pas : son `raw.lxc` portait les chemins de cgroup de l'original.** La récupération les réécrit sous le nom de la copie et garde les autres lignes (dont `cpu.max`) ; trouvé sur la machine virtuelle d'épreuve, prouvé là aussi (la copie démarre à côté de l'original en marche) ; `tests/test_cgroup_rebaser.py`.

### Ajouté
- **SPK-204 — Suricata et CrowdSec sont posés par l'amorce de la Forge, sans partage, et tenus à jour** (DAT §80.8, §80.13, §80.14). Les paquets (Ubuntu pour Suricata et `suricata-update`, le dépôt amont de CrowdSec — **suite générique `any`**, il n'en publie pas pour Ubuntu 26.04 —, sans leurs recommandations), la clé du dépôt **posée seulement après la vérification de son empreinte épinglée**, Suricata en IDS passif sur **l'interface de la route par défaut** (relevée : `eno1` n'est pas partout) avec ses règles ET Open posées avant son premier démarrage, l'agent CrowdSec, et le minuteur `spark-ids-maj.timer` (nocturne ; un rechargement seulement si quelque chose a changé). **Quatre faits du contrat étaient faux et ont été corrigés avant le code** — dont le plus grave : le paquet CrowdSec **enrôle la machine auprès du service central et active le partage des signaux dès l'installation**, contre l'arbitrage du responsable ; la réponse `debconf` `crowdsec/capi=false` est donnée avant l'installation, et une configuration locale coupe le partage en ceinture. **Le videur n'est pas activé** (sans liste blanche, la première fausse alerte `ssh` enfermerait l'exploitant dehors) : il arrive avec SPK-206. Quatre contrôles de préflight (`SEC-IDS-OUTILS`, `-SERVICES`, `-REGLES`, `-PARTAGE`), tous des avertissements. **Prouvé sur la machine du banc** (`spk204-ids`, 22 verdicts) ; la mémoire tenue est de **622 Mio**. L'unité reste `[~]` : l'empreinte de la clé n'est pas recoupée, Ubuntu 24.04 n'est pas mesuré, aucune Forge réelle.
- **SPK-196, côté serveur : le socle de sortie de la Forge se modifie** (DAT §78.16). `POST /v1/forge/egress` ouvre une sortie à **tous** les Sparks filtrés, `DELETE /v1/forge/egress/{id}` en referme une, `POST /v1/forge/egress/validate` valide sans écrire, et `GET /v1/forge/egress` dit en plus combien de Sparks le socle gouverne et lesquels sont protégés. **Ouvrir le socle est refusé en `423` (`egress_socle_protected`) tant qu'un Spark filtré est protégé** — la réponse nomme ces Sparks, et le refus est du serveur ; retirer une règle n'est jamais refusé (il réduit ce que les Sparks joignent) et le journal nomme les protégés. Seule l'ACL `spark-socle` est reposée, dans la transaction : un refus d'Incus rend `502` et le registre ne change pas. Le dossier de chaque Spark est rafraîchi, et dit que le socle se règle à la console. Le seed pose une sortie `udp 123` au socle.
- **SPK-196, côté console : l'onglet « Sortie » de la Forge** (DAT §78.16.4, DESIGN_SYSTEM_APP SPK-DS-63, manuel M16). Le socle s'y lit — combien de Sparks filtrés il gouverne, une ligne par règle —, s'y modifie (**Ajouter une sortie au socle**, modale limitée à la section, aperçu du serveur qui dit *pour qui* ; **Retirer**, confirmé dans le flux en nommant la règle, le nombre de Sparks qui la perdent et les protégés parmi eux) et se relit après chaque geste. Un Spark filtré ET protégé est **nommé d'avance**, sans désactiver « Ajouter » : le serveur décide, et son refus s'affiche dans la modale. La facette « Sortie » d'un Spark renvoie à cet onglet. **Mesuré sur Incus 7.7 réel** (`spk196-socle`, 28 verdicts) : une règle ajoutée au socle ouvre une destination à une cellule **en marche**, la retirer la referme, **sans redémarrage** (même processus). L'unité reste `[~]` : non éprouvée sur une Forge réelle.

### Corrigé (console)
- **Une destination était dite deux fois** dans la facette « Sortie » d'un Spark (`tcp 5432 203.0.113.10/32 vers 203.0.113.10/32`, ligne, aperçu et « déjà ouverte ») : « vers toute adresse » n'est dit que pour une règle sans destination. Vu sur les captures de SPK-196.
- **`etat-initial.test.js` ne tournait pas avec `npm test`** : le garde-fou contre une clé répétée dans l'état de la console (cause du blocage de SPK-195) n'était pas dans le script. Il y est.
- **`make forge-vm-campagne` : une commande rejoue toutes les épreuves de la machine** (SPK-138, DAT §51.6). 23 groupes, une machine fraîche et un seul groupe à la fois (le script attend la fin de la machine précédente, s'arrête avec le code 3 si le poste est occupé, ne force jamais le verrou) ; `--liste`, `--groupe <n>`, `--depuis <n>`, `--travail <dossier>` (arguments nommés, aucune variable d'environnement). Son premier essai a rendu deux épreuves périmées (`spk152-plafond` attendait le schéma 22 exactement ; `spk139-141-routes` cherchait le domaine d'une route dans un `span` alors que c'est un lien), corrigées. Outillage seulement : aucun code produit.
- **Le seed démontre la facette « Sortie »** (SPK-195, DAT §28.5) : `boutique` porte une proposition de sorties en attente avec ses trois cas — une ligne nouvelle, une déjà ouverte par le socle de la Forge, une refusée par le serveur —, à côté des deux sorties propres de `crm-production`. Aucun changement du produit.
- **La répétition du déploiement, jouée sur la machine** (`repetition-deploiement`) : la machine porte le `sparkd` de la baseline de production (`a003ac285`, schéma 22) et un locataire réel ; le geste « Mettre à jour sparkd » du bloc « Code déployé » le porte à HEAD en une trentaine de secondes (schéma 22 → 33, locataire intact, filtré sans geste, préflight sans bloquant), puis « Revenir à la build précédente » rétablit le registre sauvegardé. **SPK-210 éclairée** : la console de HEAD ouvre la fenêtre d'un Spark et en crée un face au `sparkd` de production — le symptôme était la collision d'état de SPK-195, pas la compatibilité. Le lot prêt à déployer est consigné au contrat de déploiement (`docs/PROD_MIGRATIONS.md` §2 ter).
- **SPK-195 — la facette « Sortie » de la fenêtre d'un Spark** (DAT §78.9, DESIGN_SYSTEM_APP SPK-DS-60, manuel M16) : l'état du filtre (« Filtrée — tout le reste est refusé »), les sorties propres du Spark (ajouter par une modale, retirer par une confirmation), le socle de la Forge en lecture seule, la bannière des propositions `firewall.?` et leur relecture ligne par ligne, une ligne refusée nommée et gardée dans la cellule. Vérifiée à l'écran sur Incus réel (`spk195-sortie`, 21 verdicts, 1440 et 390 px). **Corrigé avec elle** : l'état de la console portait deux clés `sortie` (le message de sortie d'une destruction, SPK-164, et l'état de la facette) — la seconde `null` écrasait la première en silence et `Object.assign(null, …)` empêchait d'ouvrir la fenêtre de n'importe quel Spark ; l'état de la facette s'appelle `sortieSpark`, et `etat-initial.test.js` refuse désormais toute clé répétée dans l'état initial. Une épreuve de fumée (`fumee-fenetre-spark`) ouvre la fenêtre d'un Spark et chacune de ses facettes sur la machine.
- **SPK-200 — mettre en quarantaine un fichier détecté par ClamAV, et le restaurer** (`docs/DAT.md` §79.8). Dans l'onglet « Sécurité », une détection de ClamAV porte **Mettre en quarantaine**, avec une confirmation qui nomme le fichier. Le fichier quitte son chemin et devient illisible, sans être supprimé. La Forge refuse un fichier qui a changé depuis l'analyse, ou dont la cellule est arrêtée. **Restaurer** le remet à l'identique (contenu, propriétaire, mode, date), et refuse d'écraser un chemin occupé ou de recréer un dossier disparu. Le travail est fait sur la Forge par `sparkd.quarantaine`, lancé par la console en SSH. Chaque geste entre au journal, demande puis issue.
- **SPK-201 — l'alerte d'une analyse de sécurité, à la transition seulement** (`docs/DAT.md` §79.9). Un fil de sparkd lit chaque nouveau rapport, l'inscrit au journal (`forge.scan_result`) et n'alerte hors bande qu'aux changements :
  - une détection absente du rapport précédent du même type (`forge.scan_detection`) ;
  - le retour au propre (`forge.scan_clean`) ;
  - l'entrée en échec (`forge.scan_failed`) ;
  - des signatures de plus de 3 jours, une fois par base (`forge.scan_stale`).

  Le message ne porte jamais un chemin de fichier. Après un redémarrage, le fil reprend au dernier rapport lu, sans réalerter. Le briefing d'un Spark dit que l'antivirus de la Forge lit son disque, en lecture seule.
- **SPK-199 — l'onglet « Sécurité » de la Forge** (`docs/DAT.md` §79.7). Il montre :
  - la dernière analyse, en mot et en pastille : rien à signaler, détection ou échec ;
  - l'âge des signatures de l'antivirus, et les prochaines échéances des deux minuteurs ;
  - le rapport ouvert : les détections d'abord, puis les faux positifs reconnus (repliés, avec leur preuve), puis le périmètre ;
  - l'historique des 30 rapports.

  **Analyse rapide** et **Analyse complète** lancent l'unité par SSH depuis la console (`POST /api/forge/analyses`). Une analyse qui tourne déjà est refusée en `409`. L'onglet suit l'analyse puis ouvre son rapport, sans geste. Chaque demande entre au journal (`forge.scan`, signée). Manuel M8 « Analyser la Forge ».
- **SPK-202 — le parc existant est filtré à la mise à jour.** La migration 033 marque tous les Sparks filtrés, et `sparkd`, au démarrage, attache le socle et l'ACL de chaque Spark à sa cellule (une entrée `egress.reconcile` par cellule rattrapée, un échec dit sans bloquer le démarrage). **Ce qu'un Spark existant joignait hors de TCP 22, 80, 443 et de l'ICMP est coupé au déploiement** : c'est accepté par le responsable, et l'agent rétablit ensuite chaque sortie depuis le contenu du Spark (SPK-203, `docs/DAT.md` §78.11). OP-63.
- **SPK-194 (côté serveur) — la huitième paire `/etc/spark/firewall` / `firewall.?` : l'agent propose une ouverture** (`docs/DAT.md` §78.7). Le fichier réel est régénéré depuis le registre (filtré ou non, le socle en commentaire, les règles du Spark) ; la proposition, posée vide, apprend sa grammaire (`tcp 587`, `tcp 5432 203.0.113.10`, `icmp`) et l'étiquette. L'acceptation passe par le chemin normal : toutes les lignes validées avant la première pose, l'ACL reposée dans la même transaction, « déjà ouverte » sans doublon, un refus qui ne vide pas la proposition. Le briefing et le dossier nomment les deux fichiers. La relecture dans la console arrive avec la facette « Sortie » (SPK-195).
- **SPK-198 (première tranche) — les analyses de sécurité de la Forge** (`docs/DAT.md` §79). L'installation de la Forge pose désormais `clamav`, `clamav-freshclam`, `chkrootkit` et `debsums` ; `python -m sparkd.install` pose et active deux minuteurs : une analyse **rapide** chaque nuit (debsums, chkrootkit) et une **complète** chaque dimanche (plus ClamAV sur la Forge et les disques des Sparks en service, lus depuis l'hôte). L'analyseur `python -m sparkd.analyse` tourne dans sa propre unité, en root, qui lit tout et n'écrit que ses rapports (`/var/lib/spark-analyse`, 30 gardés). Les faux positifs de chkrootkit propres à Ubuntu 26.04 (coreutils en Rust, `chronyd` « BPFDoor », la socket DHCP de `systemd-networkd`) sont reconnus **sur preuve**, jamais sur motif. sparkd lit les rapports sans rien écrire : `GET /v1/forge/analyses` (l'analyse en cours ou interrompue, les rapports, l'âge des signatures, les échéances) et `GET /v1/forge/analyses/{id}`. Le préflight gagne trois avertissements, jamais bloquants : `SEC-ANALYSE-OUTILS`, `SEC-ANALYSE-MINUTEURS` et `SEC-ANALYSE-SIGNATURES` (moins de 3 jours). Prouvé sur la machine du banc (`spk198-analyse`) : sur une Forge neuve, l'analyse rapide est propre ; le fichier de test EICAR posé dans un Spark est détecté par l'analyse complète, attribué à son Spark et laissé intact. L'onglet de la console, la quarantaine et l'alerte viennent ensuite (SPK-199 à SPK-201). OP-64.
- **SPK-193 — la sortie des Sparks bornée par une liste blanche, appliquée par les ACL d'Incus** (`docs/DAT.md` §78). Un socle de la Forge (TCP 22, 80, 443 et l'ICMP, posé par la migration 032) et les règles propres à chaque Spark ; tout le reste est **refusé en une seconde environ** (`reject`, mesuré). **Un Spark créé désormais naît filtré ; un Spark qui existait reste non filtré** jusqu'au geste « Filtrer la sortie » (`POST /v1/sparks/<nom>/egress/filter`) : le déploiement ne coupe rien. API : `GET /v1/forge/egress`, `GET|POST /v1/sparks/<nom>/egress`, `DELETE …/egress/<id>`, `POST …/egress/validate` ; chaque écriture journalisée, refusée sur un Spark protégé (`423`), et un refus d'Incus (`502`) laisse le registre inchangé. Le briefing et le dossier pour un agent gagnent une section « Sortie », et disent ce qui distingue un refus du produit (sur-le-champ) d'un blocage de l'hébergeur (la connexion expire) — §44.2 quinquies réécrit. Contrôle de préflight `NET-SORTIE`. Les règles voyagent dans la fiche de sauvegarde, et une récupération remet l'`eth0` importé au registre (§78.15). Mesures M1 à M5 sur Incus 7.7 réel (`spk193-mesures`), puis le produit lui-même sur la machine du banc (`spk193-produit` : un Spark créé par l'API naît filtré, refusé hors socle en une seconde, ouvert et refermé par l'API, `NET-SORTIE` vert, ACL retirée avec le Spark). La facette de la console (SPK-195) et la proposition par `firewall.?` (SPK-194) restent à livrer. OP-63.
- **SPK-182 : le rattrapage du SLA après un vrai arrêt de `sparkd`, prouvé** (`spk182-rattrapage`, Incus réel, 1 480 s sans ruse d'horloge) : deux occurrences manquées, un seul instantané pris au redémarrage, l'audit dit « 2 occurrence(s) échue(s) », la prochaine prise est strictement après maintenant. Aucun changement du produit.
- **SPK-138, phase 3, lot 1 — trois parcours instables de la pile factice migrent vers la machine** : `spk138-lot1-clavier` (la navigation aux trois degrés au clavier, `aria-current`, focus visible) et `spk138-lot1-alerte-gel` (une alerte hors bande reçue par un VRAI récepteur de webhook, sans payload ni mot de passe, rien pour un geste ordinaire ; la révocation d'une clé malgré le gel, par la confirmation qui nomme le Spark protégé). Les trois parcours correspondants sont retirés de la pile factice. Le parcours Docker (« un conteneur arrêté montre son code de sortie ») **ne migre pas** : limite du `known_hosts` (DAT §51.6), qui attend une décision. Aucun changement du produit.
- **SPK-138, phase 1 — `make runDev` monte la Forge RÉELLE d'une machine virtuelle** (`docs/DAT.md` §28.8, spécification écrite d'abord). Le banc gagne `--rapide` (la Forge du cloud-init prête, sans Spark témoin ni redémarrage de vérification, 141 s) ; `make runDev` le lance avec `--garder` : la console à part est branchée sur la Forge, jusqu'à `Ctrl-C` (machine, console et verrou démontés). Les disques vont dans `.dev/`. **Change ce que la commande fait** : plus de données de démonstration ni de S3 local jusqu'à la phase 2 (le seed). L'ancienne pile reste sous **`make runDevFactice`**, diagnostic seulement, destinée à disparaître à la phase 5 (écart avec le plan du 2026-10-06, qui la retirait dès la phase 1, dit et à valider).
- **SPK-134 joué avec de vrais sockets sur la machine virtuelle du banc** (`spk134-udp`) : une écoute UDP sur toutes les adresses rougit `SEC-PORTS` et nomme `5555/udp`, la même écoute liée au bridge privé ou à la boucle locale n'est pas dénoncée, la Forge redevient verte. Aucun changement du produit ; l'unité n'attend plus que OP-32.
- **SPK-68 — l'assistant « Installer cette Forge » joué pour de vrai sur une machine nue** (`make forge-vm ARGS="--nue --epreuve spk68-installation"`, nouveau mode `--nue` du banc : SSH et deux disques vierges, aucune Forge). Depuis l'accueil de la console : le diagnostic en lecture seule, le plan, la frappe exacte de `EFFACER /dev/vdb /dev/vdc` qui seule ouvre l'engagement, puis l'installation réelle — miroir natif, Incus, ZFS, bridge, Caddy, `sparkd` depuis `main` publié — jusqu'à « Forge prête », préflight vert ; un second diagnostic ne trouve rien à faire et le pool est inchangé. Jouées aussi : une machine **inéligible** (un seul support libre : refus nommé, rien d'écrit), les deux **refus** (`sudo` qui demande un mot de passe : aucun plan ; plus d'Internet : échec nommé dès la première phase, rien d'installé), l'adoption d'un zpool **vide** (aboutit) et **la reprise après une vraie panne** (port 9876 occupé : tentative nommée, reprise qui ne refait rien de conforme, même pool). **Défaut mesuré, consigné pour arbitrage** (`docs/INCONSISTENCY_REPORT.md`) : l'adoption d'un zpool qui **porte des données** échoue, Incus refusant une source non vide — proprement, mais le plan la promettait. Aucun changement du produit.
- **Quatre épreuves de plus sur la machine virtuelle du banc, `spk173-179-liste-routes`, `spk150-154-dossier-acces`, `spk136-notes-propositions` et `spk82-amorcage-joignable`** (`make forge-vm ARGS="--epreuve …"`, DAT §28.7 et §51.6). La première lit la liste des Sparks dans la console branchée sur un Incus réel — anneaux et total comparés à `/v1/forge`, une cellule réellement poussée à 95 % de sa mémoire, l'état « CPU mesuré », la capacité non relevée —, puis le domaine d'une route servie par le vrai Caddy, ouvert à la souris et au clavier. La seconde amorce **pour de vrai** une cellule en rootless (Docker installé depuis le dépôt amont), lit les deux commandes SSH avec le vrai rebond de l'inventaire, copie au clavier et relit le presse-papier, puis copie le dossier pour un agent et en relit la section 0. La troisième pose de vrais fichiers `.?` dans une vraie cellule, comme un agent, et lit à l'écran la note comparée, l'acceptation partielle des variables, la demande à saisir. La quatrième joue le cycle de SPK-82 avec la vraie clé du poste : la commande SSH affichée par la console aboutit, la révocation depuis l'onglet Clés la fait refuser, un nouvel amorçage rétablit l'accès. Aucun changement du produit ; SPK-82, SPK-136, SPK-173 et SPK-179 passent `[x]`, SPK-150 et SPK-154 n'attendent plus que leur déploiement (OP-36, OP-39). Le §28.7 du DAT ne dit plus que la vérification visuelle sur la machine virtuelle n'est « pas encore outillée ».
- **SPK-166 (livraison E) — le plan de contingence.** `docs/CONTINGENCE.md` §6 : perdre la Forge avec une sauvegarde externe — ce qu'il faut avoir avant (la clé gardée ailleurs, que rien ne contourne), ce que la sauvegarde porte et ne porte pas, le geste en sept temps (Forge neuve, même bucket et même préfixe, la clé de l'ancienne Forge gardée comme clé de lecture puis retirée), quand ça se passe mal. **Écrit et prouvé sur la pile de preuve ; jamais joué sur une Forge réelle, et le chapitre le dit.**
- **SPK-166 (livraison D) — la console récupère un Spark.** Trois portes, **une fenêtre** : le bouton *Récupérer* (ou *Récupérer une copie*) de chaque Spark qui a une sauvegarde complète, le message de sortie d'une destruction (*Récupérer ce Spark*, un clic) et le bandeau (*Voir les Sparks absents*) ouvrent une **modale** qui enchaîne **les onze contrôles**
  (lus sur le S3, rien d'écrit), **le déroulé** et **le rapport** ligne par ligne ; l'engagement n'est offert qu'à des contrôles qui passent **pour la saisie courante** (il se désactive à la frappe, sa raison dite), le serveur rejouant les contrôles de toute façon. Un instantané choisi dit **ce qu'il laisse sur le S3** avant le geste ; pour une **autre Forge**, la clé se retape dans un champ
  multiligne, la case *Garder comme clé de lecture* demande le mot de passe. La section **Clé de sauvegarde** liste les clés de lecture (identifiants, jamais la clé), les retire, en ajoute — `POST /v1/backup/read-keys`. Le seed de développement fait vivre **une seconde Forge réelle** (`--autre-forge`). Manuel M15 et M10, SPK-DS-59, OP-62. Le « témoin » du parcours canonique reste à prouver sur une Forge réelle.
- **SPK-166 (livraison C) — récupérer depuis la sauvegarde d'une AUTRE Forge du même bucket.** Migration 031. `forge_uid` + `spark_id` (+ `generation`) désignent la source ; le dossier est **retrouvé par liste** (aucune clé d'objet composée d'un texte non reconnu). Le contrôle
  **R2 — la clé** passe avant le manifeste : la clé de cette Forge, ou celle d'une autre — **saisie** (`read_key`) ou **gardée** — est comparée à `cles/<id>.verif`, rien d'autre n'est lu tant qu'elle ne passe pas (les contrôles sont maintenant R1 à R11). La clé saisie n'est **écrite nulle part** (le registre ne retient que
  son identifiant). La **garder comme clé de lecture** est une coche explicite qui exige le mot de passe de garde (`403` d'abord ; rien n'est gardé si la clé ne passe pas), chiffrée par le coffre, notifiée (`backup.read_key`) ; `GET`/`DELETE /v1/backup/read-keys`. Prouvé avec deux Forges réelles qui partagent un MinIO : la Forge neuve
  récupère `crm` avec la seule clé de l'autre. OP-62.
- **SPK-166 (livraison B) — la récupération rétablit l'extérieur du Spark.** Réseaux privés, routes, ports publiés (internet et liens privés) et protection, **dans l'ordre des dépendances et par les fonctions du geste ordinaire**
  (`attach`, `declare` puis une réconciliation de Caddy, `publish` puis une application des devices) ; **un conflit est nommé et jamais résolu** — « le domaine X est déjà routé vers le Spark Y », « le port N est déjà publié vers le Spark Y »,
  « le réseau Z n'existe pas sur cette Forge » (jamais créé) — et le contrôle **R10** de l'aperçu le dit avant le geste ; une route que Caddy refuse reste enregistrée, dite « non appliquée ». **L'instance importée est purgée de la
  configuration réseau de l'original** (proxys `pub-*`/`lnk-*`, interfaces `spn*`) puis ne porte que ce que le registre dit : sans cela, un port « en conflit » aurait été écouté quand même par la cellule importée. La protection est
  restituée telle quelle, en dernier (proposition non arbitrée, dite dans le rapport). Corrige un défaut de la livraison A : l'import gardait l'`ipv4.address` d'`eth0` de l'original (deux cellules sur la même adresse pour une copie).
- **SPK-166 (livraison A) — récupérer un Spark depuis la sauvegarde externe : le noyau.** Migration 030 ; `POST /v1/backup/recover/preview` rend **neuf contrôles sans rien écrire** (destination, manifeste, versions, instantané choisi et
  ce qu'il laisse sur le S3, nom, identité, admission par la fonction de la création, adresse) ; `POST /v1/backup/recover` les rejoue puis récupère en arrière-plan (`202`, `GET /v1/backup/recoveries/{id}`) : le registre d'abord,
  l'export **en flux** déchiffré et importé sans disque intermédiaire, **l'empreinte comparée au manifeste avant de déclarer quoi que ce soit**, l'**identité reprise** après une destruction (les instantanés retrouvent leurs
  coches) ou une **copie** `<nom>-recupere` (MAC d'`eth0` effacée, repart sans coche), le **retour à un instantané choisi**, la fiche rattachée ligne par ligne (clés SSH, environnement dont les secrets sont **rechiffrés avec le coffre
  de cette Forge**, sélections, notes, projets, sondes, SLA), le Spark rendu **arrêté**. Chaque étape défait ce qu'elle a fait ; le S3 n'est jamais écrit ; un redémarrage de `sparkd` en pleine récupération laisse le Spark en
  `error`. Journalisée et **notifiée** (`backup.recover`). Nommée au briefing et au runbook ; OP-62. **Change ce que la Forge peut faire** :
  un import de plusieurs Gio et un Spark créé depuis une archive. Éprouvé sur un Incus 7.6 réel (machine virtuelle d'épreuve) : l'import, le retour à un instantané, la copie qui démarre à côté de l'original ; voir « Corrigé » ci-dessous pour les deux défauts que cette épreuve a révélés.
- **SPK-165 (livraison D) — la fenêtre de gestion de la sauvegarde externe.** L'onglet **Forge → Sauvegarde** porte **cinq sections** — *État*, *Sparks sauvegardés*, *Travaux*, *Réglages*, *Clé* —, chacune avec ses états chargement / vide / erreur et sa dernière lecture datée gardée.
  *Sparks sauvegardés* relit le S3 à chaque ouverture : par Forge puis par Spark, présent ou absent d'ici, couverture, dernière sauvegarde, anciennes générations conservées et ce qu'elles portent seules, octets retenus, générations
  incomplètes avec leur cause, le résultat de la vérification en profondeur ; le **bandeau « N Sparks sauvegardés ne sont pas sur cette Forge »** ; **Vérifier**, **Vérifier en profondeur**, et la **purge** — confirmation dans le flux qui
  nomme ce qui disparaît, **frappe du nom** et **mot de passe** (jamais retenu ni rendu), refus du serveur dits dans la confirmation. *Travaux* : ce qui court, attend (**Réessayer maintenant**), les issues récentes. *Réglages* : le **plafond de
  débit** et sa modale. Le seed montre une ancienne génération conservée, une vérification en profondeur, le Spark détruit au bandeau. Manuel M15, SPK-DS-58. **SPK-165 est complète.**
- **SPK-165 (livraison C) — « Vérifier en profondeur », et les travaux.** Migration 029 ; `POST /v1/sparks/{nom}/backup/verify-deep` met en file un travail qui **télécharge l'export en flux, le déchiffre, recalcule le SHA-256 et le compare à celui du manifeste** —
  ce que « Vérifier » (le manifeste et la taille) ne voit pas : un bit changé dans un objet de même taille. Un travail à la fois, **jamais en même temps qu'une génération**, à la demande seulement ; cinq causes distinctes ; le résultat est gardé sur la génération.
  `GET /v1/backup/jobs` rend ce qui court, ce qui attend et les issues récentes. Nommée au briefing et au runbook ; OP-60. **Change ce que la Forge peut faire** : une lecture complète d'un export, sur demande.
- **SPK-165 (livraison B) — l'inventaire de la destination.** Migration 028 (le cache) ; `POST /v1/backup/inventory` relit le bucket **sans rien déchiffrer** et rend, par Forge puis par Spark puis par
  génération, les tailles et les dates réelles du S3, ce que les anciennes générations conservées portent seules et les octets retenus, et **le nombre de Sparks sauvegardés qui ne sont pas sur cette
  Forge** ; une génération sans manifeste est dite **incomplète** et jamais comptée ; `GET` rend la dernière lecture datée, et un S3 muet la rend avec l'erreur. La purge atteint aussi un export sans
  manifeste, en nommant sa génération. OP-59.
- **SPK-165 (livraison A) — le plafond de débit se règle, et la purge existe.** `PUT /v1/backup/target/settings` (gardé, 0 à 100 000 Mbit/s, `backup.settings` : ne notifie pas ; vaut dès la génération
  suivante, et ralentit réellement l'envoi). `POST /v1/backup/purge` : **la seule voie d'effacement d'une sauvegarde externe**, une génération ou toutes celles d'un Spark, avec **deux barrières
  appliquées par le serveur** — le mot de passe de garde (`403`) ET la frappe du nom du Spark (`422`) —, le **manifeste supprimé d'abord**, une Forge qui ne purge que ses propres générations, une
  génération en cours jamais purgée ; `backup.purge` journalisé et **notifié**. Nommée dans le briefing de l'agent et le runbook comme un geste du propriétaire ; OP-58. **Change ce que la Forge peut
  faire** : détruire des points de reprise sur le S3 (sur geste du propriétaire seulement).
- **SPK-164 (livraison C) — détruire un Spark lit la sauvegarde externe.** La confirmation de suppression **liste chaque instantané avec sa marque** et dit ce que la destruction perd ; s'il en
  manque, elle offre **« Prendre un dernier instantané et le sauvegarder »** — un geste à part (l'instantané, la sauvegarde du Spark entier, la progression dans la confirmation) qui **ne détruit
  rien** ; **détruire quand même reste possible**, quoi que dise la sauvegarde. Le message de sortie, en tête de la liste, **nomme la dernière sauvegarde** du Spark détruit (date, génération, taille,
  instantanés) ou dit qu'il n'en avait aucune, et dit que la console ne sait pas encore la récupérer. La frappe du nom survit à une repeinture (elle se perdait quand l'écran se relisait pendant qu'on
  tapait). Manuel M10, SPK-DS-57. **SPK-164 est complète.**
- **SPK-164 (livraison B) — l'onglet *Instantanés* dit la sauvegarde externe de chaque instantané.** À côté de chaque instantané, une marque **Sauvegarde externe** : *Sauvegardé* (vert),
  *Non sauvegardé* (rouge), *Sauvegarde en cours* (neutre), *Destination en panne* (rouge) — une icône ET un mot, jamais la couleur seule, **jamais de vert par anticipation**. Un
  clic déplie le détail dans le flux : ✓ la génération, la date, la taille, la clé et **Vérifier** (cinq lignes G1–G5, une cause par écart) ; ✗ la raison (planifié, échec avec sa cause,
  attente de place, destination désactivée…) et **Sauvegarder maintenant**, avec la phrase qui dit que le geste couvre le Spark entier ; en cours, l'étape et les octets envoyés
  (jamais un pourcentage). Une coche globale par Spark (*À jour* · *En retard* · *Jamais sauvegardé*). L'écran se relit tout seul tant qu'une sauvegarde court. Le seed montre ✓, ✗ planifié,
  ✗ échec (panne réellement injectée) et un Spark détruit récupérable. **Défaut corrigé** : « la dernière génération » d'un Spark se décidait à l'identifiant, trié à la seconde — deux
  générations de la même seconde se départageaient au hasard ; l'ordre est celui de la demande. Manuel M9, SPK-DS-57.
- **SPK-164 (livraison A) — la marque de chaque instantané, « Vérifier » une génération, la dernière sauvegarde d'un Spark détruit.** `GET /v1/sparks/{nom}/backup` rend, pour chaque
  instantané, sa **marque** (`sauvegarde` / `non_sauvegarde` / `en_cours` / `destination_en_panne`) et son détail — dérivée à chaque lecture, jamais stockée : **rien n'est vert avant que le
  manifeste existe** — ; les octets envoyés pendant l'envoi (jamais un pourcentage). `POST /v1/sparks/{nom}/backup/verify` relit le manifeste et la taille de l'objet (cinq lignes, une
  cause typée par écart, sans mot de passe, sans rien écrire). La réponse d'une destruction porte `last_backup`. L'onglet et la destruction suivent (B, C). Nommé dans le briefing de
  l'agent et le runbook ; OP-57.
- **SPK-163 (livraison B) — la destination dit sa panne, une fois, et son rétablissement, une fois.** `backup.degraded` et `backup.healed` sont émises **sur transition**, jamais
  à chaque tentative, avec **un rappel toutes les 24 h** tant que la panne dure ; elles entrent dans la liste fermée des alertes comme exception nommée du runtime
  (`notification.RUNTIME_NOTIFIABLES`). La destination bascule par la **sonde** (une ligne bloquante échoue) ou par **trois échecs d'envoi consécutifs, tous Sparks confondus** —
  l'échec d'un seul Spark ne bascule rien, ni un export qui échoue ni une attente d'espace. Une destination dégradée **continue de recevoir des générations** : c'est
  l'envoi qui aboutit qui la rétablit, sans attendre la sonde. Le message porte la cause et l'hôte du S3, jamais l'URL complète ni une clé. L'onglet dit « trois envois de suite
  ont échoué » quand c'est la cause. **Change ce que fait la Forge** : un propriétaire est désormais prévenu d'une panne de la destination (OP-56). Manuel M15, DAT §67.7 et §67.9.
- **SPK-163 (livraison A) — sauvegarder d'office, et réessayer.** Migration 027 (`backup_job`) et `sauvegarde_file.py` : **dès que la destination est saine, un
  instantané — manuel ou du SLA — déclenche, après 10 minutes de calme (qui repart à chaque instantané), une génération** ; la finalisation de la destination demande
  les Sparks à instantané non couvert ; « Sauvegarder maintenant » avance la demande ouverte au lieu de la doubler (une par Spark, tenu par la base). Une reprise
  à 5 min, 15 min, 1 h puis 6 h sur la MÊME génération ; `POST /v1/sparks/{nom}/backup/retry` n'attend pas le délai ; l'attente d'espace n'est pas un échec ; ce qui
  était en cours au redémarrage de `sparkd` repart. Au mieux : une erreur de la file ne fait jamais échouer la prise d'un instantané. **Change ce que fait la Forge**
  (OP-56).
- **SPK-162 (livraison B) — produire une génération : l'export d'un Spark, chiffré, envoyé par parts, validé par son manifeste.** `export_instance` /
  `import_instance` (protocole Incus, double, client réel — ce dernier prouvé par la forme de ses requêtes seulement) ; `sauvegarde_generation.py` : l'export
  lu en flux sans passer par le disque, chiffré, envoyé par parts, le manifeste écrit EN DERNIER, la règle de remplacement (manifeste supprimé d'abord), une
  génération à la fois, l'attente d'espace qui n'est pas un échec, les causes typées ; `POST/GET /v1/sparks/{nom}/backup` (la couverture : à jour · en retard ·
  jamais) ; un fil `Generateur`. Prouvé contre un vrai MinIO — lecture directe du bucket : aucun octet de clair, un envoi coupé ne laisse ni objet ni part ;
  un Spark protégé se sauvegarde sans rien changer. Nommée dans le briefing de l'agent et le runbook. **Rien ne part automatiquement** (SPK-163) ; OP-55.
- **SPK-162 (livraison A) — la fiche d'un Spark, le manifeste et la règle de remplacement.** `sauvegarde_fiche.py` : la fiche (ce que le registre sait
  du Spark et qu'on ne déduit pas de l'instance : ligne `spark`, clés SSH, routes, ports, réseaux privés, environnement dont les secrets sont déchiffrés
  pour être rechiffrés par le flux, sélections du catalogue, notes, projets, **sondes de santé et SLA**) avec sa **preuve de complétude** — une table
  rattachée à un Spark ni couverte ni exclue avec motif échoue —, le manifeste (écrit en dernier, déterministe), l'identifiant de génération triable, la
  règle de remplacement `⊆` (dont la restauration qui détruit un instantané : l'ancienne est conservée). Migration 026 : `backup_generation` sans clé
  étrangère vers `spark`, au plus une génération `en_cours` tenue par la base. Rien n'est encore exporté ni envoyé (livraison B) ; OP-55.
- **SPK-161 — MinIO dans la pile de développement, et la destination seedée.** `make runDev` / `make seed` démarrent un MinIO local (conteneur
  Docker, image épinglée, identifiants jetables, retiré à l'arrêt) ; le seed configure la destination de sauvegarde **par la même API que l'écran**,
  contre ce vrai S3 : la batterie V1–V12 est jouée, la clé est retapée, la destination est saine. Sans Docker la pile démarre et le dit ;
  `--sans-s3` et `--s3-port` sont des arguments nommés, aucune variable. Le seed rejoué aboutit au même état.
- **SPK-161 (livraison C) — l'onglet Sauvegarde de la Forge.** Forge → **Sauvegarde** : l'état vide, la modale « saisie → rapport → clé »
  (un refus du S3 reste dans la modale avec ce qu'on a tapé, hors secrets), la clé montrée une fois dans un champ multiligne à chasse fixe puis
  retapée, et trois sections — État, Destination, Clé de sauvegarde — avec leurs gestes gardés par mot de passe (vérifier maintenant, modifier,
  désactiver avec confirmation dans le flux, réactiver, afficher la clé). Le rapport des douze vérifications est une liste, lisible à 390 px.
  Parcours E2E contre un vrai MinIO, depuis l'accueil, au clavier, refus par requête directe compris ; captures observées ; chapitre de manuel
  M15 ; SPK-DS-56. **Aucune archive ne part encore** (SPK-162).
- **SPK-161 (livraison B2) — l'état de la destination S3, ses routes gardées et la sonde.** `cible_sauvegarde.py` et `GET/PUT /v1/backup/target`,
  `verify`, `disable`, `enable`, `key/confirm`, `key/reveal` : toute écriture exige un mot de passe propre (posé au premier usage), contrôlé en
  lecture avant le réseau ; une destination n'est enregistrée qu'après la batterie V1–V12 (sinon `422` avec le rapport, et le garde n'est pas
  armé) ; la clé de sauvegarde se génère, se montre une fois, se retape, se réaffiche avec le mot de passe ; secrets scellés par le coffre,
  aucun dans une réponse, le registre en clair ou le journal ; `backup.configure`, `backup.disable` et `backup.key_reveal` notifient. La sonde
  horaire est un fil à connexion propre (`saine ↔ dégradée` avec cause et « depuis quand », balayage des envois abandonnés). 46 preuves contre un
  vrai MinIO, dont les refus par requête directe ; le garde neutralisé les fait rougir. Contrat d'API régénéré. OP-54.
- **SPK-161 (livraison B1) — le chiffrement de la sauvegarde externe et la clé de sauvegarde.** `sauvegarde_chiffrement.py` : la construction
  STREAM du §67.4 (segments de 1 Mio, sous-clé HKDF par objet, nonce = numéro de segment + drapeau « dernier », donnée associée = l'en-tête),
  la clé de sauvegarde (32 octets, montrée en base32 par groupes de quatre avec quatre caractères de contrôle, relue malgré la casse et les
  espaces), son identifiant HMAC calculable de la seule clé, et le bloc de vérification. 46 preuves : chaque altération refusée (segment altéré,
  permuté, flux tronqué même à une frontière, prolongé, mauvaise clé, objet déplacé), un vecteur connu épinglant le format et un décodeur
  indépendant qui le relit d'après le texte. **Relecture par une autre personne due avant le `[x]` de SPK-162.** Rien ne l'appelle encore.
- **SPK-161 (livraison A) — le socle de la destination S3 de la sauvegarde externe.** Migration 025 : `forge.uid` (hexadécimal opaque, posé
  pour la Forge existante et pour toute ligne à venir, immuable), `backup_target` (une ligne, cinq états, secrets chiffrés à part de
  `env_entry`), suppression de l'ancienne table `backup`. Client S3 `boto3` (tranché au DAT §67.13) et **la batterie V1 à V12** typée
  (`destination_s3.py`) : une cause et un remède par ligne, le message du S3 replié et caviardé, `http` refusé hors des réseaux locaux, un
  envoi non annulable dit « orphelin ». Prouvée contre un vrai MinIO — un compte restreint par cause. Rien ne l'appelle encore (livraison B) ;
  OP-54.
- **SPK-119 — un compte par usage sur la Forge, et le préflight qui le garde.** Deux comptes, `spark-rebond` (le port 22 et rien d'autre)
  et `spark-secours` (la socket de `sparkd`, ni commande ni terminal) : `scripts/comptes-forge.sh` rend leur fragment `sshd` sans rien
  écrire ; le contrôle `SSH-COMPTES` du préflight relit ce que `sshd` en applique (`sshd -T -C user=…`), ÉCHEC si un compte existant a
  dérivé — y compris trop fermé —, vert en le disant tant qu'aucun n'existe. **Mesuré** sur Ubuntu 26.04 / OpenSSH 10.2p1
  (`scripts/mesures-spk119.sh`) : fermer le TCP du secours ou lui poser `PermitOpen none` lui ferme aussi sa socket ; il atteint donc tout.
  OP-10 (geste 4) ; DAT §46.8.
- **SPK-113 — `http://` d'une route TLS renvoie vers `https://`.** Mesuré le 2026-11-25 sur un Caddy 2.6.2 : le serveur unique sur `:80` et
  `:443` n'avait aucune redirection automatique, une route TLS était servie en clair. `build_config` pose maintenant, avant la route de proxy de
  chaque route `tls = 1`, une route `308` vers `https://` (même chemin, même requête) ; une route en clair, le `404` d'un domaine non routé et le
  défi ACME `HTTP-01` sont intacts (banc `scripts/mesures-spk113.sh`). Le diagnostic des routes ignore cette redirection en lisant la
  configuration vivante ; le briefing de l'agent dit le renvoi quand l'ingress le fait (`http_redirects_to_https`, calculé). **Change le
  comportement public de toutes les routes TLS de la Forge : à déployer sur instruction (OP-53).**
- **SPK-190 — les sondes standards : un bouton qui pose celles qui manquent.** Dans l'onglet **Santé** d'un Spark, **« Ajouter les sondes
  standards (N) »** pose, **par leur nom**, celles qui manquent parmi quatre : `disque` (occupation ≥ 90 %, toutes les 15 minutes),
  `memoire` (mémoire disponible sous 10 %), `cpu` (≥ 90 % du CPU utilisable, échantillon de 5 secondes) et `docker` (Docker muet, conteneur en
  boucle de redémarrage ou `unhealthy`). **Une sonde du même nom n'est jamais modifiée** (le réglage d'un propriétaire survit), le geste est
  **idempotent**, respecte la borne de 20 sondes, et `docker` n'est offerte que si Docker est activé (sinon **dite indisponible**, avec sa
  raison). **Les commandes exactes se lisent avant le clic**, sous un repli ; la phrase du résultat est **relue du serveur** et reçoit le focus ;
  un Spark **protégé** refuse côté serveur (423). `GET` dit ce qui serait ajouté sans rien écrire, `POST` pose par le chemin normal (journal,
  premier relevé échu, `/etc/spark/health` et briefing réécrits). Le briefing de l'agent dit que ces quatre sondes se posent d'un geste du
  propriétaire : inutile de les proposer. **Les quatre commandes ont été jouées dans de vraies cellules** (crm, magiline-mcp, sso-p2enjoy), avec
  témoins négatifs. Manuel M14. Aucune migration, **aucune variable d'environnement**. DAT §77 ; SPK-DS-56 ; OP-52.
- **SPK-188 — les onglets « SLA » et « Santé » de la Forge : le tableau de bord de la surveillance.** Deux nouvelles
  destinations de la Forge (`#/forge/sla`, `#/forge/sante`), après la Supervision, qui regroupent ce que le SLA des
  instantanés et la santé ont posé sur **tous** les Sparks, et **mènent** au Spark sur le bon onglet (*Instantanés*,
  *Santé*) par un lien par ligne. **Lecture seule** : un seul bouton, *Relire* ; aucun geste, qui reste dans la fenêtre du
  Spark. Synthèse en états **exclusifs et additifs** (SLA : en échec / actifs / suspendus ; sondes : en panne / instables /
  jamais relevées / arrêtées / saines / suspendues), tableaux du plus préoccupant au plus sain, Sparks sans SLA ou sans
  sonde **nommés**. **La charge de la semaine** : un graphe du lundi au dimanche (UTC), une colonne d'un pixel par tranche
  de 15 minutes, des **prises d'instantanés prévues** — pour replanifier —, avec survol lu en `aria-live`, les cinq
  tranches les plus chargées en texte, et sans les SLA suspendus. Côté `sparkd`, `GET /v1/forge/sla` et
  `GET /v1/forge/health` agrègent le registre (aucune cellule touchée, aucune écriture, **ni la cible ni la commande d'une
  sonde** dans la réponse). Contrat OpenAPI et types régénérés. Manuel M8 et deux illustrations. Aucune migration,
  **aucune variable d'environnement**. DAT §76 ; SPK-DS-54 ; OP-49.
- **SPK-174 — désigner l'image proposée par défaut à la création.** `PUT /v1/images/{id}/default` désigne
  l'entrée par défaut, **atomiquement** (l'ancienne perd son drapeau, la nouvelle le gagne, une seule transaction),
  **idempotent** (`changed: false` sans rien écrire), réservé aux entrées **vérifiées** (le refus nomme l'état),
  journalisé `image.default`, sans confirmation ni alerte hors bande. Le catalogue porte la pastille « Par défaut »
  et un bouton **« Définir par défaut »** sur chaque ligne vérifiée, l'écran montre l'état relu ; **le refus du
  retrait de l'entrée par défaut dit sa sortie** (« Désignez-en une autre par défaut, puis retirez celle-ci »). La
  limite connue du §33.7 disparaît. **Corrigé avec elle** : l'écran de création figeait `images:debian/13` — le
  défaut du catalogue n'avait donc aucun effet sur la présélection. Manuel M5. Aucune migration, aucune variable
  d'environnement. DAT §69 ; SPK-DS-53.
- **SPK-62 — le second canal d'alerte hors bande : le courriel (SMTP), et la preuve que les deux sont indépendants.**
  Un **canal courriel** aux côtés du webhook, réglé depuis **Forge → Alertes** : serveur, port, chiffrement
  (**STARTTLS**, **TLS implicite**, ou **Aucun** pour un relais interne sans compte), compte facultatif et son mot
  de passe, adresse d'envoi, une à dix adresses de destination. **Le certificat est toujours vérifié**, sans réglage
  pour s'en dispenser ; STARTTLS **ne se replie jamais en clair** ; un compte avec « Aucun » est **refusé à
  l'enregistrement** (422) comme une adresse qui injecterait un en-tête. Le **mot de passe du compte est scellé**
  (AES-256-GCM, clé de la Forge) dans `smtp_password_secret` — qui porte désormais le chiffré, pas le nom d'une
  entrée du catalogue, qu'on aurait proposée aux Sparks — et **ne sort jamais** : ni de l'API, ni de l'écran, ni du
  journal. Le courriel est un texte brut qui porte les **dix champs du §47.4** (jamais le `payload`). **Chaque canal
  a sa file, son fil et ses compteurs** ; un `Ensemble` les alimente chacun dans son propre `try` : un serveur muet
  ne retarde ni le geste, ni l'autre canal. **Couper un canal le dit, par lui** — et par l'autre s'il veille :
  « le canal courriel est désactivé ; le webhook continue de veiller ». `GET /v1/forge` rend l'**agrégat** et le
  détail `channels` ; `GET /v1/notify/channels` gagne `live_smtp`. L'écran : une carte et un formulaire par canal,
  chacun avec son état, ses compteurs, son refus ; le détail par canal sur l'écran de la Forge. Un champ inconnu du
  `PUT /v1/notify/channels` est désormais **refusé** au lieu d'être ignoré. Manuel M11 et une illustration. Aucune
  migration, **aucune variable d'environnement**. DAT §47.3.2 à §47.3.2 ter, §47.6 ; SPK-DS-52 ; OP-48.
- **Corrigé, trouvé sur une vraie Forge (spark-010) — un chargement tardif effaçait la saisie.** Sur une vraie
  Forge, les lectures de l'écran Forge prennent plusieurs secondes ; leur réponse **repeignait la vue courante**,
  donc l'onglet Alertes si l'on y était passé entre-temps, et effaçait serveur, port, compte… tapés. Deux
  remèdes : un chargement tardif ne repeint plus un autre écran (`chargerHote`, `comparerBuild`), et les deux
  formulaires d'Alertes **retiennent leur saisie** à chaque frappe (jamais les mots de passe). Preuve : un parcours
  qui retarde la lecture de la Forge de 2,5 s, passe à l'onglet Alertes, tape, et constate que la saisie survit —
  rouge sans les deux remèdes, vert avec.
- **Campagne E2E rendue déterministe : 176 parcours sur 176 verts, et le rapport d'incohérences vidé.** Quatorze parcours des routes et du
  DNS avaient rougi à cause de SPK-179 (le domaine d'une route est un lien : l'aide `ligneRoute` exigeait un `<span>`) ; la légende du
  taux d'occupation et la zone « autre horaire » (SPK-189) en cassaient un de plus ; le parcours du **mode CPU** attendait un plafond
  que l'admission refusait à raison depuis le seed de SPK-152 ; **« les trois degrés s'atteignent au clavier »**, rouge intermittent
  depuis 2026-09-30, attendait `.onglets`, qui existe aussi dans la liste des Sparks. Aucun défaut du produit : des attentes
  vieillies, des courses, et des parcours qui supposaient un état (« orphelin », « boutique » arrêtée) que la campagne a déjà
  consommé. `spark.id` : le schéma disait « ULID », le code produit 24 hexadécimaux — le schéma est corrigé.
- **SPK-189 — l'aperçu du SLA dit le taux d'occupation de chaque prise, et recalcule un autre horaire.** Demandé par le
  responsable. Sous chacune des trois prochaines prises, une **barre** et sa phrase : combien d'**autres SLA** prennent dans la
  même tranche de 15 minutes **ce jour-là** (la sémantique du planificateur, jour de mois et de semaine compris), et lesquels —
  « 1 autre prise dans cette tranche (02:00–02:15 UTC) : orphelin · 100 % » ou « aucune autre prise ». Le taux est relatif à la
  tranche la plus chargée de la semaine des autres SLA ; le SLA du Spark qu'on édite n'y entre pas, un SLA suspendu non plus. Un
  bouton **« Calculer un autre horaire »** ouvre **Heure (UTC)** et **Minute** et **remplace la minute et l'heure** de la chaîne (jour,
  mois, jour de semaine gardés ; `*/15` devient quotidien) en relançant l'aperçu ; Entrée calcule sans soumettre ; une valeur hors
  bornes se refuse dans la modale. Rien n'est enregistré avant « Enregistrer ». `POST /v1/sparks/{name}/sla/preview` gagne `load`.
  Manuel M9, deux illustrations, runbook. DAT §74.14 ; SPK-DS-55.
- **SPK-187 — le briefing d'un Spark dit la surveillance et les instantanés, et la règle pour que cela dure.** Le SLA et la
  santé n'étaient pas dans ce qu'un agent lit, sauf la paire `health.?`. `BRIEFING.md` gagne **« Surveillance de ce Spark »** (les
  sondes en place, ce qu'un script a le droit de faire — compte de la pile, 60 s, code de sortie seul —, les limites, comment en
  proposer une) et **« Instantanés »** (la politique du SLA, les `SLA_…` gérés par la Forge, le quota disque) ; le dossier de
  déploiement, une section « 7 bis » ; `briefing.json`, les clés `health` et `snapshots`. **Des définitions et des limites, jamais un
  état** : l'état d'une sonde se commande (`cat /etc/spark/health`). Le compte des scripts vient du mode Docker **relevé**. Réécrit
  après chaque geste de sonde et de SLA. Rien du canal d'alerte. Runbook agent (section H), manuel M6. **Règle** : inscrite à
  `CLAUDE.md` §17 et au DAT §44.12 — toute fonction visible d'un agent met à jour ce qu'il lit, dans le même changement. DAT §44.12.
- **Corrigé, signalé par le responsable sur spark-experiment — le journal d'une installation échouée restait un encadré
  d'erreur sous un relevé qui ne voyait plus d'écart.** « Installation arrêtée sur un échec », en rouge, avec « Reprendre le
  diagnostic », restait affiché indéfiniment : le journal persiste, et l'écran le montrait comme un fait courant. Désormais, si
  l'exécution s'est arrêtée (échec ou interruption), que le relevé affiché constate la Forge **prête** (dix contrôles verts,
  `/healthz` et `/readyz` mesurés) et qu'il est **postérieur** à la dernière écriture du journal, l'écran dit « Dernière tentative
  d'installation » en neutre, explique que le journal est antérieur, et le garde **consultable, replié**. Sans date de relevé, ou si
  le relevé n'est pas prêt, ou s'il est plus ancien que l'échec : le rouge reste. Sept tests de composant (trois rouges avant) ;
  vu sur la vraie spark-experiment, depuis la console. DAT §50.4.
- **Corrigé, vu sur la Forge réelle spark-010 — un Spark rootless jouait ses sondes script sous `root`.** `docker_mode` vit
  dans l'observation d'amorçage, pas sur la ligne du Spark que lisait le runner : il valait toujours « absent », donc un Spark
  rootless était traité comme enraciné, sans accès à son socket Docker — `docker ps` y sortait en code 1. Les doublons passaient
  un dictionnaire où la clé avait été écrite à la main. Le mode est lu là où il vit ; deux tests le prouvent (rouge avant).
- **Corrigé, vu sur spark-010 — une sonde HTTPS sans route recevait un refus avant toute saisie.** Sur un Spark sans
  route TLS, la modale ouvrait sur « Aucun domaine dans l'adresse » : exact, mais prématuré. L'aperçu attend qu'il y ait une
  route à viser. Un parcours l'épingle (rouge sans le remède).
- **Corrigé — un parcours E2E laissait le webhook désactivé** : « l'onglet Alertes se règle » finissait par un envoi
  qui gardait la case décochée par le refus précédent, et le parcours suivant ne recevait plus aucune alerte.
- **SPK-186 — l'onglet « Santé » de la console.** Facette **Santé** de la fenêtre d'un Spark : par sonde, l'état
  (**Saine / Instable / En panne / Arrêtée**, en pastille **et** en texte), le dernier relevé, sa latence, depuis
  quand, « N échecs sur S » ou « N échecs consécutifs · seuil S », une **frise** des derniers résultats (rond
  plein / croix, avec son équivalent texte), la commande exacte d'un script ou l'adresse d'une sonde HTTPS.
  **Ajouter / Modifier** ouvre une modale : type, **route choisie** parmi celles du Spark servies en TLS (jamais
  saisie), chemin ou commande, attendu, menu de cadences qui écrit la chaîne crontab, seuil ; l'aperçu suit la
  frappe (phrase, prochains relevés, refus avec sa raison) et **« Tester »** exécute la sonde sans rien
  enregistrer ni alerter. Suspendre, reprendre, retirer avec confirmation dans le flux ; un Spark protégé refuse
  et le dit. Une **bannière de proposition** relit `health.?` ligne par ligne avec le **verdict du serveur** et
  la commande exacte d'un script ; « Ajouter » reste présent mais inactif tant qu'une ligne retenue est refusée,
  et ce qui n'est pas retenu reste dans la cellule. Sans canal d'alerte, la facette le dit. `POST
  …/health/validate` renvoie aussi la phrase et les prochains relevés. Manuel **M14** et trois illustrations.
  DAT §75.10 ; SPK-DS-51.
- **SPK-183 — le SLA des instantanés dans la console : la section et sa modale.** Dans l'onglet
  **Instantanés**, une section **« SLA des instantanés »** au-dessus de la liste dit l'état (actif ou
  suspendu, en pastille **et** en texte), la fréquence en clair et sa chaîne crontab, la prochaine prise
  **en UTC puis dans le fuseau du navigateur**, la dernière prise et son résultat (un échec avec la raison
  du serveur), la rétention, et ce que le SLA tient. **Programmer** / **Modifier** ouvre une modale : un
  **menu de fréquences courantes** qui écrit la chaîne (la chaîne seule est envoyée, et le menu se
  repositionne sur « Personnalisée » quand elle n'est aucune des sept), la chaîne crontab, la rétention par
  jours et/ou par nombre, « Actif ». Un **aperçu** suit la frappe : phrase lisible, trois prochaines prises,
  chaîne refusée avec sa raison — et, quand la rétention saisie **supprimerait** des instantanés, **il les
  nomme tous**, le bouton dit alors **« Enregistrer et supprimer N instantanés »** en variante destructive.
  Suspendre et reprendre sont réparateurs, retirer demande une confirmation dans le flux et dit que les
  instantanés restent. Chaque instantané d'origine SLA porte un badge « SLA ». Un Spark protégé refuse
  l'enregistrement, et le refus se dit dans la modale sans perdre la saisie. `renderModale` accepte un
  engagement `destructif`. Manuel M9, trois illustrations. DAT §74.10 ; SPK-DS-50.
- **SPK-185 — la paire `health` / `health.?` : un agent propose une sonde.** Septième paire du fichier `.?`
  (DAT §55) : `/etc/spark/health` est régénéré depuis le registre — il porte chaque sonde et son **état au
  dernier relevé**, jamais la sortie d'un script — et `/etc/spark/health.?` est le seul endroit où la
  cellule peut **proposer** une sonde, une ligne `<nom> <type> <cadence> <seuil> <attendu> <cible…>`. Son
  en-tête apprend la grammaire à l'agent, et dit qu'un script s'exécute dans la cellule et que
  **le propriétaire verra la commande exacte**. Une proposition **ne pose rien et ne retire rien** ;
  l'accepter valide **toutes** les lignes avant d'en poser une, par le chemin normal, et un refus du
  produit **ne vide pas** le fichier. `POST …/health/validate` valide sans exécuter ni écrire. La grammaire
  est lue par la console (`sante-import.js`). Une proposition de trois lignes (une page, un script, un
  domaine étranger refusable) au seed. L'écran est SPK-186 (ci-dessus). DAT §75.9.
- **SPK-184 — la santé d'un Spark dans `sparkd` : sondes HTTPS et scripts, états et alertes.** Un Spark
  peut porter jusqu'à vingt sondes. Une sonde **HTTPS** part de la Forge **par la boucle locale**
  (127.0.0.1:443, le nom en SNI) : elle ne peut viser qu'un **domaine non joker, servi en TLS, que le
  Spark déclare** — jamais une adresse choisie par un locataire — et vérifie le certificat comme un
  navigateur. Un **script** s'exécute **dans la cellule**, sous le compte de la pile (`root`, ou le compte
  rootless pour atteindre Docker), avec un délai de 60 s ; **sa sortie n'est jamais stockée ni envoyée**.
  Chaque sonde a sa **cadence en chaîne crontab** (5 minutes au plus serré) et son **seuil d'échecs**.
  États : sain, instable (sous le seuil, sans alerte), en panne, arrêté (un Spark arrêté n'est pas
  malade), jamais relevé. **L'alerte part à la transition, jamais au relevé** : `health.down` une fois
  au seuil, `health.up` une fois au rétablissement, par le canal hors bande — ajoutées à sa liste fermée,
  avec une exception nommée pour la classe `runtime`. Historique borné à 100 relevés ; un « test » exécute
  une définition sans rien écrire ; un Spark protégé refuse toute écriture, mais ses relevés continuent.
  Migration 024, cinq routes, cinq sondes au seed (sain, instable, en panne, arrêté). La paire `health.?`
  est SPK-185 et l'écran SPK-186 (ci-dessus). DAT §75 ; SCHEMA §8
  quater ; `docs/PROD_MIGRATIONS.md` OP-47.
- **SPK-182 — le SLA des instantanés dans `sparkd` : prise automatique et rétention.** Un Spark
  peut porter une politique : une fréquence en **chaîne crontab à cinq champs** (UTC, écart minimal
  de 15 minutes, analyseur écrit dans le dépôt), une **rétention par âge et/ou par nombre**
  (au moins une, dans l'API et dans la base), un état actif ou suspendu. Un planificateur, sur son
  propre fil, prend les instantanés échus — nommés `SLA_AAAAMMJJ-HHMMSS` — rattrape **une seule**
  occurrence après une panne, reprend trois fois après un échec, et applique la rétention. **La
  suppression automatique ne détruit que ce qui est à elle** : seuls les instantanés d'origine SLA,
  jamais le plus récent, rien tant que la politique est suspendue ; enregistrer une rétention qui
  supprimerait des instantanés existants **refuse sans confirmation** et les nomme (aperçu
  `POST …/sla/preview`). Chaque instantané porte désormais sa provenance (`manual` ou `sla`) ; le
  nom `SLA_…` est réservé au planificateur. Retirer la politique ne supprime aucun instantané ;
  un Spark protégé refuse toute écriture du SLA. Cinq routes, migration 023, trois SLA au seed
  (actif, suspendu, en échec). **L'écran est SPK-183, non livré** : la politique se règle par l'API.
  DAT §74 ; SCHEMA §8 ter ; `docs/PROD_MIGRATIONS.md` OP-46.
- **SPK-181 — les mises à jour du système s'appliquent depuis l'onglet Forge → Mises à
  jour.**
  - **Le choix** : une case par paquet, décochée. *Tout sélectionner* et *Sécurité
    seulement* cochent à votre place.
  - **La confirmation** nomme chaque paquet et ses versions, et dit que la Forge n'est
    jamais redémarrée.
  - **L'exécution** passe par la console, en SSH, comme la mise à jour de sparkd :
    `sudo -n apt-get install --only-upgrade`, seulement sur des paquets en attente,
    une application à la fois. sparkd, durci, n'écrit pas le système ; la première
    version, qui le lui confiait, échouait sur une vraie Forge.
  - **La trace** : deux lignes `system.upgrade` au journal, la demande signée puis
    l'issue. L'onglet suit l'application et relit la liste à la fin.

  DAT §73, SPK-DS-46, manuel M8, OP-45. Aucune migration. Un septième doublon
  d'épreuve, `SPARK_UPGRADE_COMMAND`, lu sous `SPARK_EPREUVE=1` seulement.

### Corrigé
- **Deux courses de la campagne E2E.** « un Spark ARRÊTÉ nomme l'arrêt » attendait un relevé quelconque de l'historien (un relevé « déclaré »
  suffisait, l'écran disait « Pas encore appliqué ») : il attend un relevé à l'état `stopped`. « une page d'un autre site » comparait aussi
  `lastHealthyAt` et `staleSeconds`, qui bougent à chaque tic : ils sont écartés, des serveurs comme des tunnels (le premier correctif ne nettoyait que les serveurs). Campagne 176 sur 176.
- **Preuve du manuel : les illustrations JPEG comptent.** `e2e/manuel.test.mjs` ne lisait que les `.png` et déclarait « absentes » trois images citées par le manuel (`m8-forge-sla.jpg`, `m8-forge-sante.jpg`, `m14-sondes-standard.jpg`), rouge depuis SPK-188. Il lit désormais `.png` et `.jpg`, dans les deux sens (image citée absente, image produite orpheline) ; 7 preuves sur 7.
- **SPK-190 — un script de santé joué sous `root` sur un Spark rootless non relevé.** Un Spark dont le Docker rootless n'a jamais été *relevé*
  par le produit (aucune observation d'amorçage) tombait dans « jamais amorcé vaut enraciné » : `docker ps` partait sous `root`, sans accès au
  socket, et sortait en code 1 — une panne permanente qui n'en était pas une. **Mesuré le 2026-11-19 sur `magiline-mcp` (spark-010).** Sans
  observation et avec Docker activé, la cellule est désormais interrogée (`id -u spark-docker`) ; une observation qui dit le mode fait foi.
  DAT §75.5. OP-52.
- **SPK-180 — changer de serveur depuis un Spark mène à la liste des Sparks.** La
  console gardait l'adresse de la fenêtre d'un Spark de l'ancienne Forge
  (`#/sparks/gram/routes` sur `spark-010`). Une adresse qui nomme un Spark ou un projet
  devient désormais `#/sparks`. Les sections de la Forge sont gardées et relues pour le
  nouveau serveur. DAT §22.4.5.
- **SPK-176 — une mise à niveau ZFS réussie n'est plus déclarée en échec.** Sur la Forge
  de test, `zpool upgrade` a activé 11 fonctionnalités sur 12. L'installation s'est
  pourtant arrêtée en « le zpool a encore des fonctionnalités à activer » : la
  vérification comptait `dynamic_gang_header(*)`, que `zpool upgrade` n'active jamais.
  L'exécuteur lit désormais la liste comme le diagnostic et l'onglet *Mises à jour*,
  sans les `(*)`. DAT §70.6.

## [Publié]

### Déployé en production, 2026-11-18

- **Opérations** (`docs/PROD_MIGRATIONS.md` OP-43), sur instruction du responsable, par
  le bloc *Code déployé* de la console :
  - la Forge de test passe de la build `765241507` à `a003ac285`, sauvegardes du registre
    `spark-20261118-122303.db` et `spark-20261118-122557.db` ;
  - `spark-010` passe à `bcaa43e33` ;
  - la console d'exploitation du poste est relancée par son propre geste.
- **Vérifié après** : préflight de la Forge de test à 19 contrôles, 0 bloquant et 2
  signalés (`STO-MIROIR`, `SYS-RAID` : le disque `sdb` à remplacer), `/readyz` prêt.
  Colonne *Signature* « clé reconnue par la Forge » sur les deux Forges, onglet
  *Mises à jour* lu sur chacune.
- **SPK-172, corrigé au déploiement** : la pose des signataires repart après une mise à
  jour de sparkd réussie depuis la console. Elle avait été tentée avant, et la colonne
  restait sur « sparkd à mettre à jour » (DAT §70.3).
- Aucune migration de schéma.

### Sécurité
- **SPK-157 — CVE-2026-98432 : aucun paquet TCP IPv4 porteur d'options n'atteint
  la Forge ni ses Sparks.** Le pare-feu que `sparkd` pose
  (`/etc/sparkd/firewall.nft`) rejette, dans deux tables `spark_ipopts`, tout
  paquet TCP IPv4 dont l'en-tête porte des options : à l'entrée de la pile IP
  (priorité `raw`) et sur le bridge des Sparks. L'amorce cloud-init pose les mêmes
  tables avant son premier `apt`. Les Sparks partageant le noyau de la Forge, c'est
  là, et là seulement, que la faille se traite ; le noyau corrigé d'Ubuntu reste à
  poser dès sa publication (`docs/PROD_MIGRATIONS.md` OP-41). Le filtre a été posé
  à la main sur la Forge le 2026-10-30 (OP-41 étape 1).

### Ajouté
- **SPK-179 — le domaine d'une route est un lien, ouvert dans un nouvel onglet.** Dans la
  section *Routes* d'un Spark, le domaine de chaque route s'ouvre en `https://` (ou `http://`
  pour une route sans TLS) dans un nouvel onglet, avec `noopener noreferrer`, une icône
  « lien externe » et un texte pour lecteurs d'écran qui annonce le nouvel onglet. Un joker
  (`*.monapi.fr`) et toute valeur qui n'est pas un nom d'hôte valide restent du texte. Aucun
  changement d'API, de schéma ni de variable d'environnement. DAT §72 ; design system
  SPK-DS-49 ; manuel M7.
- **`.env.example` : jeton GitHub classic documenté, `SCW_DEFAULT_PROJECT_ID` ajoutée, décompte des doublons corrigé.**
  Le commentaire de `SPARK_GITHUB_DEPLOY_TOKEN` décrit les deux sortes de jeton — *fine-grained*
  (un seul propriétaire) et *classic* au seul scope `repo` pour mêler dépôts personnels et
  d'organisation. `SCW_DEFAULT_PROJECT_ID`, lue par `host/dns.js`, manquait à l'exemple et au
  README : ajoutée aux deux. L'exemple disait « six » doublons d'épreuve pour sept. La garde des
  variables (`test_variables_documentees.py`) lit désormais aussi les noms en `SCW_` : retirée de
  l'exemple, `SCW_DEFAULT_PROJECT_ID` la fait rougir.
- **SPK-178 — la console pose la clé d'un Spark en *deploy key* sur son dépôt GitHub.**
  Sur la facette *Clés*, sous l'identité du Spark, une carte **Dépôt GitHub** : saisir
  `propriétaire/dépôt`, *Vérifier* (état daté : non posée, posée en lecture seule, posée
  en écriture, périmée), *Poser* (lecture seule par défaut ; l'écriture est une case
  décochée puis une confirmation), *Retirer* (confirmé). **Un Spark, un dépôt**, décision
  du responsable. Le jeton `SPARK_GITHUB_DEPLOY_TOKEN` vit dans le `.env` du poste, jamais
  sur la Forge. La clé posée est celle que la cellule présente, relue chez `sparkd` : ce
  que la requête porte n'est pas lu. Les clés d'un autre usage ne sont ni listées ni
  touchées. Le geste est journalisé (`spark.deploykey_add`, `_replace`, `_remove`), sans
  jeton ni corps de clé ; `sparkd` admet ces trois actions et trois clés de charge à valeurs
  bornées. Sixième doublon d'épreuve, `SPARK_GITHUB_BASE_URL`, sous `SPARK_EPREUVE=1`. La
  garde des variables lit désormais aussi `env.SPARK_…`. DAT §71, SPK-DS-48, manuel M6,
  OP-44. **Non éprouvé sur le vrai GitHub** : le refus d'une même clé sur deux dépôts est
  une hypothèse que le doublon encode, à mesurer avec le jeton du responsable. Aucune
  migration.
- **SPK-176 — l'installation de la Forge propose la mise à niveau ZFS, sans l'imposer.**
  Le diagnostic lit `zpool upgrade`, qui ne fait que lister. Quand le pool gardé ou
  adopté a des fonctionnalités à activer, le formulaire du plan porte une case
  **décochée**. Elle dit son irréversibilité et la liste des fonctionnalités ; celles
  marquées `(*)` sont écartées. Le plan ne porte `storage.zfsUpgrade` que si la case est
  cochée et que le relevé le justifie, sinon il refuse. `forge_install` relit le pool
  avant de lancer `zpool upgrade`, puis vérifie qu'il n'y a plus rien à activer.
  L'amorce et la montée de version ne le lancent jamais. DAT §70.6, SPK-DS-47,
  manuel M2, OP-43. Aucune migration, aucune variable d'environnement.
- **SPK-171 — un onglet Forge → Mises à jour.** Il montre, en lecture seule :
  - la version d'Ubuntu et le noyau ;
  - les mises à jour en attente, celles de sécurité en tête, avec la date de la liste
    des paquets ;
  - un redémarrage requis et les paquets qui le demandent ;
  - une nouvelle version d'Ubuntu disponible ;
  - les pools ZFS qui ont des fonctionnalités à activer.

  La lecture passe par la nouvelle route `GET /v1/forge/systeme`, qui ne lance ni
  `apt update` ni aucune mise à niveau. Sous pilote factice, un relevé de démonstration
  s'affiche avec ce nom. *Relire* refait la lecture. Appliquer depuis la console n'est
  pas prévu : l'écran donne la commande et renvoie au manuel. DAT §70.5, SPK-DS-46,
  manuel M8, OP-43. Aucune migration, aucune variable d'environnement.
- **SPK-172 — la console pose elle-même sa clé de signature sur la Forge.** Aucune étape
  du produit n'écrivait `allowed_signers`, et sur une Forge neuve le premier geste signé
  (l'ajout d'une image au catalogue) était refusé. Désormais :
  - à la première ouverture du tunnel vers un serveur qui déclare une *clé de
    signature*, la console pose par SSH la ligne `console/<serveur>`, via
    `python -m sparkd.signataires poser` ;
  - elle remplace cette ligne si la clé a changé, et garde les autres ;
  - `SPARKD_ALLOWED_SIGNERS` vaut par défaut `/etc/sparkd/allowed_signers`, ce qui
    évite un redémarrage de sparkd ;
  - l'écran *Serveurs* gagne une colonne *Signature*, qui dit le résultat ;
  - un échec ne bloque aucun geste.

  DAT §70.3, SPK-DS-45, manuel M12, `docs/PROD_MIGRATIONS.md` OP-43. Aucune
  migration ; le défaut d'une variable existante change.
- **SPK-173 — la liste des Sparks montre Mémoire et Disque en anneau, et un bloc
  « Total de la Forge ».** À gauche des chiffres de chaque cellule Mémoire et Disque, un
  anneau dit la part de la limite occupée ; il passe au rouge à partir de 90 % (constante
  `SEUIL_ALERTE_RESSOURCE`, ni variable d'environnement ni réglage), avec les chiffres en
  gras et un texte pour lecteurs d'écran — la couleur ne porte pas seule. Pas de mesure ou
  pas de limite : pas d'anneau. Dans l'onglet « Tous » seulement, un bloc **au-dessus du
  tableau** montre, en **graphique** (un anneau par ressource : processeur, mémoire, disque),
  la capacité de la Forge découpée en **alloué**, **utilisé** (par-dessus) et **disponible**,
  avec une légende ; alloué et disponible sont lus de `/v1/forge`, comme l'écran Forge,
  l'utilisé est la somme des mesures. Il dit quand cette somme est partielle, exclut du CPU
  les Sparks à cœurs dédiés et nomme la capacité qu'il n'a pas pu lire. Au-delà de 90 %
  alloué, l'arc passe au rouge.
  La liste lit désormais `/v1/forge`. DAT §68 ; design system SPK-DS-44 ; manuel M8.
  Aucune migration, aucune route, aucune variable d'environnement.
- **SPK-158 — une commande produit le schéma de partitionnement et le cloud-init
  complets d'une Forge, prêts à coller dans la console de l'hébergeur.**
  `scripts/preparer-forge.py partitionnement --defaut defaut.json` et
  `… cloud-init --defaut defaut.json` lisent le schéma de partitionnement **par
  défaut de l'offre** (la console l'affiche) et lui appliquent une règle :
  tout est conservé, `root` est bornée (200 Gio par défaut, `--racine-gio`), une
  partition `data` prend le reste de chaque disque, ses deux supports restent nus
  et le schéma **déclare à l'hébergeur le pool miroir `spark`** en `ashift=12` —
  exactement le schéma avec lequel la Forge `spark-experiment` a été installée,
  qu'une preuve exige de reproduire octet pour octet (section `zfs` ;
  `--sans-zfs` donne le repli sans pool déclaré, où l'amorce crée le pool) ; un schéma sans deux disques, déjà dérivé ou qui déclare un pool est
  refusé avec ses mots, en code `2`, sans rien sur la sortie standard. Le
  cloud-init embarque `spark-amorce.sh` et `creer-pool.sh` **octet pour octet** et
  lance l'amorce avec `--pool-source`, `--arc-gib` et `--net-mbit` ;
  `--compresser` les embarque en `gz+b64` (11,5 Ko au lieu de 19 Ko : la limite
  du champ chez l'hébergeur n'est pas documentée). Le README ne porte plus ni
  JSON ni YAML ; `deploy/cloud-init/user-data.yaml`, dont le marqueur collé tel
  quel posait une amorce **vide** sans la moindre erreur, est supprimé. Preuves
  sur le schéma par défaut réel relevé le 2026-11-10, relu avec PyYAML
  (dépendance de test). Aucune migration, aucune variable d'environnement. DAT
  §66 ; README ; `scripts/README.md`.
- **Pour chaque offre Scaleway connue, le JSON de partition de la Forge est versionné,
  prêt à coller, et le cloud-init se produit par son nom** (SPK-158).
  `deploy/cloud-init/offres/forge/<offre>.partitionnement.json` est produit par
  `preparer-forge.py offres` à partir des schémas **originaux** de l'hébergeur,
  `EM-L101X-SATA.json` (relevé le 2026-11-10) et `EM-B311X-SATA.json` (2026-11-16),
  copiés tels qu'affichés par la console ; **une preuve échoue s'il n'est plus ce que
  la commande produit** (`offres --verifier`). Le cloud-init, lui, **n'est jamais
  versionné** : il embarque l'amorce, qui évolue, et une copie serait en retard sur
  elle ; `preparer-forge.py cloud-init --offre EM-B311X-SATA` l'écrit à la demande,
  depuis l'amorce courante. Le JSON déclare le pool ZFS à l'hébergeur ; son acceptation
  par la console et l'installateur n'est pas vérifiée, `--sans-zfs` donne le repli.
  L'amorce garde son défaut d'ARC (16 Gio) : la RAM de chaque offre n'est pas relevée.
- **Le cloud-init est léger par défaut : Scaleway a refusé le `user-data` de 19 431 octets**
  (« HTTP error 400: Invalid argument: UserData: greater than max », 2026-11-16 ; sa limite
  n'est pas documentée). `preparer-forge.py cloud-init` n'embarque plus les scripts : le
  `user-data` (**≈ 1 Ko**) les **télécharge** depuis GitHub **au commit épinglé** (sha complet),
  **vérifie leur sha256** — un fichier dont l'empreinte est mauvaise n'est jamais posé ni
  exécuté — puis lance l'amorce. La commande **refuse** quand le cloud-init ne marcherait
  pas : un script local qui diffère du commit, un commit non poussé. `--embarquer` garde le
  mode autonome, désormais **sans les lignes de commentaire des scripts** (suggestion du
  responsable : 19,7 Ko → ≈ 11 Ko, ≈ 6,6 Ko avec `--compresser`) ; `--ref` choisit le
  commit. Le banc de redémarrage utilise `--embarquer` (il remplace `sparkd` par une roue
  locale dans le texte de l'amorce). Non vérifié : l'acceptation par l'hébergeur, et le
  téléchargement depuis une machine livrée. DAT §66.9.
- **Le cloud-init léger est entièrement ASCII** : la console de l'hébergeur l'a jugé
  « invalide » alors que `cloud-init schema` l'acceptait ; son seul octet hors ASCII était un
  « § » en commentaire. Une preuve l'impose désormais (SPK-158). Les deux ne diffèrent que par la clé `"zfs": null`, que la
  commande conserve. Ils servent de référence aux preuves de la règle, et une
  preuve dérive chaque fichier du dossier : une offre ajoutée dont le défaut sort
  de la règle est refusée avant qu'on commande la machine. Aucune capacité de
  disque n'y est notée : le schéma ne la contient pas. DAT §66.7 ;
  `deploy/cloud-init/offres/README.md`.
- **SPK-156 — une route dit pourquoi son certificat ne vient pas.** La
  configuration posée sur Caddy déclare un journal d'émission
  (`/var/log/caddy/emission-tls.log`, enregistreurs `tls.obtain`, `tls.renew`,
  `http.acme_client`) ; le diagnostic des routes le relit et rend, par route TLS
  servie, `issuance` : depuis quand l'émission échoue, la dernière tentative et
  la suivante, l'adresse que l'autorité a jointe, la limite de débit et l'erreur
  de chaque émetteur, telle quelle — et `issuance_journal` une fois. La facette
  Routes l'affiche sous la ligne, en accent, daté, sans geste ; un journal
  illisible se dit sur la ligne du relevé. Né de l'incident du 2026-10-11 sur
  `gram.lelabs.tech`. Aucune migration, aucune variable. DAT §18.9 ; SPK-DS-43 ;
  manuel M7 (« Quand le certificat ne vient pas ») ; OP-40.
- **SPK-154 — les commandes SSH d'un Spark, prêtes à copier.** La section
  *Accès* de la facette *Infos* porte un bloc « Se connecter en SSH » : une
  ligne par porte — `root` toujours, `spark-docker` sur un Spark amorcé en
  rootless —, la commande complète avec le rebond de la console
  (`ssh -J compte@forge:port root@10.77.0.x`) et un bouton **Copier** qui ne dit
  « copiée » qu'après l'accord du presse-papier. Un Spark à une seule porte dit
  pourquoi, avec les mots du terminal. Les commandes viennent de sparkd :
  `GET /v1/sparks/{name}/briefing` rend `ssh_commands`, par le même calcul que
  la section 1 du dossier pour un agent (`entrees_ssh`) ; aucune requête de
  plus. Aucune migration, aucune variable. DAT §44.9.8 ; SPK-DS-42 ; manuel M6 ;
  OP-39.
- **SPK-152 — le mode CPU « partagé plafonné » : une réservation ET un
  plafond.** La réservation est garantie sous contention et seule comptée par
  l'admission ; le plafond borne le burst, se pose par `raw.lxc` et prend effet
  au démarrage de la cellule. La fiche annonce un plafond qui n'est pas encore
  en vigueur — ou qu'Incus a effacé — et offre « Redémarrer pour l'appliquer ».
  L'usage relit le `cpu.max` réel (`ceiling`, `ceiling_in_force`,
  `ceiling_status`). Refus nommés en `422 quota_incoherent`, affichés à la
  création comme dans la modale. Migration **022**, qui reconstruit `spark`
  clés étrangères suspendues — le moteur sait le faire sur demande. DAT §7.2
  quater, §7.7, §49.8 ; SCHEMA §4, §12.3 bis ; SPK-DS-41 ; manuels M5, M8.
  Vérifié sur VM ; **sur la Forge avec OP-38.**
- **SPK-151 — l'onglet Alertes montre le message tel qu'il partirait.** Le DAT
  le promettait, l'écran ne le faisait pas. Sous le gabarit, « Voir le message »
  rend, par la Forge et par le même chemin que l'envoi réel, le message sur un
  événement d'exemple — la levée d'une protection —, sans rien enregistrer ni
  envoyer ; un champ inconnu et un message qui n'est pas du JSON y sont signalés.
  Le mot de passe déjà tapé reste en place. `POST /v1/notify/preview` ; DAT
  §47.3.1 ; SPK-DS-40 ; manuel M11. Vérifié sur VM ; **sur la Forge avec
  OP-37.**
- **SPK-150 — le dossier pour un agent impose la configuration par la cellule
  et les trois notes.** Signalé par le responsable : la plupart des agents qui
  déployaient à partir du texte pour le LLM poussaient un `.env` ou écrivaient
  les variables dans l'`ENV` du `Dockerfile`, et presque aucun n'écrivait
  `README.md.?`, `CONTRIBUTORS.md.?` ni `INSTALL.md.?`. Le texte se disait « des
  faits » seulement, et se lisait comme du contexte. Il s'ouvre désormais sur une
  **section 0** à l'impératif : la configuration vient de `/etc/spark/env` et
  `/run/spark/secrets` seuls, cinq voies interdites (`.env`, `ENV`/`ARG` de
  configuration, valeur ou redéclaration sous `environment:`, `--env-file`
  ailleurs) ; les trois notes font partie du travail rendu, avec la commande
  qui écrit un `.?` depuis le poste ; un compte rendu en cinq rubriques, qui
  porte le bloc `.env` et le texte des notes quand l'agent n'a pas d'accès. Il
  se termine par « Avant de dire que c'est fini », en cases à cocher. Mesuré sur
  Compose 5.5.1 : un nom injecté redéclaré sous `environment:` arrive **vide**
  dans le conteneur — un piège de plus, au modèle JSON et à côté du contrat
  `env_file:`. `BRIEFING.md` ouvre sur les mêmes règles, par la même fonction.
  L'annonce de la section *Dossier pour un agent* les nomme. Aucune variable,
  aucune migration. DAT §44.11, §44.5, §44.6, §44.9.3, §44.9.7 et §54.7
  révisés ; manuel M8 ; OP-36.
- **SPK-137 — la console se vérifie sur une Forge de machine virtuelle à
  installation fraîche.** `make forge-vm ARGS="--garder"` garde la machine du
  banc et lance une console à part, branchée sur elle seule, jusqu'à `Ctrl-C` ;
  `ARGS="--epreuve <a,b>"` joue des épreuves navigateur contre cette console —
  souris et clavier, tout créé par la console —, puis démonte. La machine reçoit
  les clés du poste et une clé d'hôte fixe de banc ; le `known_hosts` du poste
  apprend une fois `[127.0.0.1]:2222`. Trois épreuves : SPK-135, SPK-139 et
  SPK-141, SPK-140. Limite : pas de terminal de cellule — les cellules de la VM
  ont les adresses de celles de la Forge réelle. DAT §51.6 ; README.
- **SPK-132 — recréer un conteneur de pile Compose, pour qu'il relise son
  environnement.** Né d'une panne réelle : une application disait son envoi de
  courriel « non configuré » alors que ses variables SMTP venaient d'être
  posées. Mesuré (Docker 29.8.1, Compose v5.5.1) : une variable d'`env_file` est
  figée à la **création** du conteneur ; *Redémarrer*, `compose restart` et un
  redémarrage de la machine gardent l'ancienne valeur. L'onglet Docker offre
  donc un cinquième geste, **Recréer**, sur un conteneur créé par Compose,
  arrêté ou non : l'hôte console relit ses étiquettes (projet, répertoire,
  fichiers, fichier de substitution) et lance
  `docker compose … up -d --force-recreate --no-deps --no-build --pull never
  -t 10 <service>` — ce service seul, rien de construit ni de téléchargé.
  Destructif (ce qui a été écrit hors des volumes est perdu), confirmé en
  nommant le fichier de composition, gelé comme les autres gestes, journalisé en
  `spark.container_recreate`. Un conteneur lancé par `docker run` n'offre pas le
  geste, et l'inspection dit pourquoi ; elle nomme la pile et son fichier. Un
  refus de Compose est rendu par sa dernière ligne, tel quel. Banc
  `node scripts/mesures-spk132.mjs` contre un vrai Docker, avec les commandes
  composées par le code. Aucune variable, aucune migration. DAT §37.7.5, §37.7
  et §37.7.4 révisés ; SPK-DS-35 ; manuels M8 et M6 ; OP-31.

### Modifié
- **SPK-158 — le cloud-init compressé est prouvé, et l'unité est fermée.**
  `scripts/mesures-spk158-compresser.sh` fait décoder par le vrai cloud-init d'Ubuntu
  26.04, dans un conteneur, les deux sorties `--embarquer` : en clair, et compressée
  (`--compresser`). Les scripts déposés sont identiques octet pour octet. L'acceptation
  par l'hébergeur était établie le matin même. DAT §66.5.
- **SPK-158 — qui crée le pool se décide par offre.** Sur l'offre EM-B311X-SATA (Ubuntu
  24.04), l'installateur de l'hébergeur se fige quand le schéma déclare le pool, et
  s'installe quand il ne le déclare pas (2026-11-18). La commande porte donc, pour chaque
  offre versionnée, qui crée le pool : `hebergeur` ou `amorce`. Le JSON de partition
  versionné d'EM-B311X-SATA ne déclare plus le pool, et l'amorce le crée au premier
  démarrage. Une offre versionnée sans cette donnée est refusée. `--sans-zfs` force
  toujours la création par l'amorce.
- **SPK-159 — l'amorce cloud-init prend des arguments nommés, et crée le pool sur
  demande explicite.** `--pool-source`, `--arc-gib`, `--net-mbit` et `--help`
  remplacent `ARC_GIB` et `NET_MBIT`, qu'il fallait éditer dans le texte, serveur
  par serveur ; un argument inconnu ou invalide est refusé **avant toute
  écriture**, saut de ligne compris. Au premier démarrage, l'amorce s'arrêtait à
  `zpool import -f spark` : le schéma ne livre aucun pool (`"zfs": null`). Elle
  appelle désormais `creer-pool.sh` — qui refuse un support non vide — **si, et
  seulement si**, `--pool-source` est donné et qu'aucun pool ne peut être
  importé. Le rejeu manuel (`sudo /opt/spark-amorce.sh`) ne le donne pas : il ne
  crée toujours rien. Le plafond de l'ARC garde 16 Gio par défaut. Le banc
  `make forge-vm` monte sa Forge avec le cloud-init que produit la commande, et
  laisse l'amorce créer le pool : il le créait lui-même avant, « comme
  l'hébergeur le livre ». Aucune migration, aucune variable. DAT §66.2, §66.4.
- **SPK-153 — la recette « Site web » ne pose le `www` que si on le demande.**
  Elle posait toujours le `www` du nom choisi, y compris sous un sous-domaine
  (`www.evoliz-mcp`), avec sa route. Une case *Poser aussi le « www »*, sous le
  champ du nom, est désormais **décochée** à l'ouverture : décochée, un
  enregistrement et une route ; cochée, les deux noms, comme avant. Cocher ou
  décocher relit l'aperçu. Côté API, `params.www` vaut `true` ou `false` —
  absent, il vaut `false`, donc **un appel qui ne le porte pas ne pose plus le
  `www`** — et toute autre valeur est refusée en `422`. Rien n'est retiré : un
  `www` déjà posé reste. DAT §38.6.4 ; SPK-DS-39 ; manuel M7. Aucune variable,
  aucune migration, rien sur `sparkd` : la console est à relancer (OP-35).

### Corrigé
- **SPK-177 — l'installation ne dit plus « Caddy actif : à faire » sur une Forge saine.**
  Le diagnostic lisait `caddy.service`, masqué depuis SPK-129. Il relève désormais
  `caddy-api.service` et `caddy.service`. Le contrôle n'est conforme que sur le premier,
  et son détail nomme les deux. Constaté puis vérifié sur `spark-010`. DAT §70.8.
- **SPK-175 — une Forge survit à la montée de version majeure d'Ubuntu.** Après la montée
  de 24.04 à 26.04, sparkd ne démarrait plus : son environnement Python restait lié à 3.12.
  L'amorce compare désormais la version de cet environnement à celle de `python3`. Si
  elles diffèrent, elle met l'environnement de côté (`/opt/sparkd/venv.avant-<version>`),
  le reconstruit et le dit. Sur `spark-010`, la panne a été reproduite puis réparée par le
  seul rejeu, avec une recette à 19 contrôles. La procédure de montée est au runbook,
  §A.5 : `core.efi` orphelin, chargeur BIOS sur les deux disques, rejeu de l'amorce, et
  `zpool upgrade` laissé à l'installation. DAT §70.4.
- **SPK-170 — l'amorce n'importe plus en silence un pool qui n'est pas sain.**
  L'installateur de l'hébergeur n'efface pas les partitions. Le 2026-11-18, l'amorce
  avait importé le pool dégradé d'une installation ratée et l'avait confié à Incus.
  - Elle lit désormais l'état du pool importable (`zpool import`, qui ne fait que
    lister). S'il n'est pas `ONLINE`, elle s'arrête sans rien effacer, nomme l'état et
    les membres en cause, et donne les deux issues.
  - Un pool importable sain reste adopté, et elle le dit.
  - `forge_install` applique la même règle quand la console adopte un pool.

  DAT §70.2, README. Aucune migration, aucune variable d'environnement.
- **SPK-169 — le préflight lit l'état du miroir, et plus seulement son pilote.** Deux
  contrôles de plus, et la série passe de 17 à 19.
  - `STO-MIROIR` lit `zpool status` : un miroir dégradé est **signalé**, avec le support
    en cause et ses compteurs d'erreurs ; un pool hors service est **bloquant**.
  - `SYS-RAID` lit `/proc/mdstat` : un RAID du système qui a perdu un membre est signalé.

  Le 2026-11-18, `spark-experiment` tournait sur un seul disque et le préflight rendait
  pourtant 17 sur 17. Ses relevés réels deviennent les jeux d'essai, et la nouvelle série
  rend 19 sur 19 sur `spark-010`. DAT §70.1, manuel M2, `docs/PROD_MIGRATIONS.md`.
  Aucune migration, aucune variable d'environnement.
- **SPK-158 — le schéma pour la Forge s'écartait du schéma éprouvé de
  `spark-experiment`.** Il écrivait le libellé `zfs` au lieu de `data` sur la
  partition du pool, et un pool sans `options: ["ashift=12"]` ni
  `filesystemOptions: []`. Les installations faites avec lui se figeaient dans
  l'installateur de l'hébergeur après la synchronisation RAID (cause non prouvée).
  La commande reproduit désormais ce schéma octet pour octet, versionné sous
  `deploy/cloud-init/offres/reference/`. Elle accepte aussi le défaut de cette offre
  (`root` à taille fixe, `"pools": []`), qu'elle refusait. Les JSON de partition des
  deux offres sont régénérés.
- **`creer-pool.sh` passe à Incus la source du miroir dans la forme que sa
  documentation décrit.** Il écrivait `source=mirror /dev/a /dev/b` ; Incus
  documente `source=mirror=/dev/a,/dev/b` (type de vdev, `=`, périphériques
  séparés par des virgules). Les preuves assertaient la forme fautive contre un
  `incus` doublé : elles ne pouvaient pas la contredire. **Éprouvé sur un Incus
  réel** : le banc de redémarrage crée le pool par l'amorce et relève `mirror-0`
  sur les deux disques (2026-11-10). Seul le pilote `zfs` est touché. DAT §66.1
  point 6 (SPK-159).
- **SPK-155 — l'émetteur de certificats est déclaré : Let's Encrypt, et lui
  seul.** Sans déclaration, Caddy 2.6.2 se repliait sur ZeroSSL, qui refuse
  chaque tentative depuis que son API ne délivre plus d'identifiants sans compte
  (`caddy_legacy_user_removed`, constaté sur la Forge le 2026-10-11) : quand
  Let's Encrypt refusait, il n'y avait aucune issue. Les certificats déjà émis
  restent servis (même clé de stockage). Mesuré sur Caddy 2.6.2 :
  `scripts/mesures-spk155.sh`. DAT §18.3 ; OP-40.
- **Les illustrations du manuel montrent l'interface courante.** Une quinzaine
  dataient d'avant SPK-130, SPK-142, SPK-148, SPK-150 et SPK-152 : elles
  montraient encore le curseur « Débit » unique, l'ancien texte d'« Installer
  cette Forge », le parc sans `api-plafonnee`, les routes sans leur diagnostic.
  `make manuel` les reproduit toutes. `m5-formulaire` coupait le bouton de
  création, et `m5-refus` ne montrait **aucun refus** — le message vivait sous
  le cadre de 900 px : le harnais cadre désormais le formulaire entier et amène
  le refus dans l'image. Manuel, aucun changement de comportement.
- **Une recette DNS déclarait les routes d'un nom et écrivait le DNS d'un autre**
  (SPK-149). Signalé sur `evoliz-mcp.<zone>` : les routes du domaine NU étaient
  déclarées, le DNS du sous-domaine écrit. Le tiret n'y était pour rien. L'aperçu
  se relit à la perte du focus, donc au clic sur « Écrire la recette », et
  l'écriture prenait les routes de l'aperçu encore affiché — celui d'avant la
  saisie. Désormais rien ne part tant que l'aperçu n'a pas été lu pour la saisie
  courante : la fenêtre dit « Rien n'a été écrit », relit l'aperçu, et rend le
  focus au bouton. Les rôles des lignes disent « ce sous-domaine » au lieu de
  « le domaine nu » quand le nom n'est pas l'apex. DAT §38.6.6 ; SPK-DS-38 ;
  manuel M7. Aucune variable, aucune migration, rien à redéployer sur une Forge :
  la correction vit dans la console, qu'il faut redémarrer.
- **Un sous-domaine à plusieurs niveaux est accepté par les recettes DNS**
  (SPK-149). `mcp.evoliz` dans la zone choisie était refusé comme ambigu ; il
  compose désormais `mcp.evoliz.<zone>`, chaque niveau validé comme un nom
  d'hôte avant tout appel. DAT §38.6.6.
- **« La pile lira la nouvelle valeur à son prochain démarrage » était faux**
  (SPK-132). L'onglet Environnement, le DAT §43.7 et §44.9.7, les manuels M8 et
  M6 et le dossier pour un agent le disaient, et le §43.7 renvoyait au geste
  *Redémarrer*, qui ne fait pas relire les fichiers. Ils disent désormais qu'un
  conteneur lit ses fichiers à sa création, et nomment *Recréer* et
  `docker compose up -d`.
- **SPK-131 — une note proposée se relit en deux colonnes, comme une revue de
  code.** Demandé par le responsable : « un côte à côte comme GitHub, avec les
  différences, avant d'accepter ». Sur l'onglet Notes, une version de README,
  CONTRIBUTORS ou INSTALL proposée depuis la cellule n'est plus un texte brut
  replié : elle est comparée au texte actuel — à gauche le texte et sa révision,
  à droite ce que l'acceptation écrira —, avec le compte (« 2 lignes retirées,
  3 ajoutées, 17 identiques »), les numéros de ligne, « − » et « + », la ligne
  réécrite face à celle qu'elle remplace et le mot changé en `del` / `ins`. Les
  lignes identiques au-delà de trois de contexte se replient derrière un bouton
  qui les compte et reste en place (« Masquer ») ; un pli déplié survit à la
  repeinture. Une colonne sous 768 px. Quatre états nommés : note jamais écrite,
  version identique, version vide, textes trop différents (alignement de Myers
  borné à mille différences). `GET /v1/sparks/{nom}/suggestions` rend, pour les
  notes, `replacement` — le texte sans l'en-tête qu'un agent recopie avec
  README.md, que l'acceptation retirait déjà ; une Forge qui ne le rend pas est
  dite à l'écran. Seed : une proposition de README qui modifie la note écrite
  de `crm-production`. Aucune variable, aucune migration, aucune route. DAT
  §55.8, §55.9.3 ; design system §6.29 (règle générique) et SPK-DS-27 ; manuel
  M8 ; OP-30.
- **SPK-130 — la page des routes diagnostique en direct : DNS, Caddy,
  certificat.** Demandé par le responsable : « si la console ne fait pas du
  vrai diagnostic, on est mal ». À chaque ouverture de l'onglet Routes, et sur
  **Revérifier**, `sparkd` relève pour chaque route la configuration **vivante**
  de Caddy (la route y est-elle, vers la bonne cible ?), une vraie requête sur
  la boucle locale (le statut rendu : « Caddy ici · 302 », ou « pile muette
  (502) »), et une vraie poignée de main TLS vérifiée comme un navigateur
  (« TLS valide · 60 j », « expire dans 9 j », « invalide » avec sa raison,
  « absent »). Les badges suivent le badge DNS ; une ligne date le relevé, dit
  qu'il est en cours, ou pourquoi il n'a pas pu se faire. **Réappliquer** est
  offert dès que Caddy ne porte pas la route, même datée « appliquée » — le cas
  du 2026-09-14. `GET /v1/ingress/diagnostic?spark=<nom>`, lecture seule, rien au
  journal ; la sonde se nomme `sparkd-diagnostic`. Avec le pilote factice, des
  doubles déclarés par le seed (`<registre>.sondes.json`), et l'écran le dit.
  `FakeCaddy` en échec refuse désormais aussi la lecture de sa configuration.
  DAT §18.7 ; design system SPK-DS-34 et une règle générique (un état relevé se
  date) ; manuel M7. **Relu sur la Forge de validation le 2026-09-30 (OP-29).**
- **SPK-118 — la console n'obéit qu'à sa propre page.** Mesuré avant : une page
  d'un autre site, ouverte dans le même navigateur, faisait ajouter un serveur
  à l'inventaire et relayer à `sparkd` — signée — la suppression d'un Spark non
  protégé ; sous *DNS rebinding*, elle lisait l'inventaire. Trois gardes, posées
  une fois avant toute route (`host/garde.js`) : l'en-tête `Host` doit être
  `127.0.0.1` ou `localhost` sur le port de la console (`403 hote_refuse`),
  lectures et fichiers compris ; un geste d'une autre origine est refusé
  (`403 origine_refusee`) ; un geste sans `content-type: application/json` est
  refusé (`415 json_requis`). La page déclare désormais ce type sur tous ses
  gestes, y compris sans corps ; `sparkd` ne voit aucune différence. Aucune
  variable. DAT §63, §62.2 révisé ; manuel M11.
- **SPK-117 — la console se redémarre depuis son avertissement.** « Console à
  redémarrer » porte désormais un bouton **Redémarrer la console** : une
  confirmation dans le flux, en accent, qui nomme chaque session de terminal
  qui sera fermée ; puis la page attend qu'une **autre** instance réponde, et se
  recharge avec le code courant. Un lanceur (`apps/webui/host/lanceur.js`)
  démarre l'hôte et le relance quand il l'annonce — jamais sur une panne ;
  `make runProd`, `make runDev` et `pnpm dev` passent par lui, et le pid ne
  change pas (`sparkui` continue de désigner la console). Route
  `POST /api/console/relance` : corps JSON exigé (`415` sinon, pour qu'aucune
  page tierce n'arrête la console) ; refus `409` pendant une mise à jour ou une
  installation de Forge, sur une session née depuis la confirmation, sur un
  redémarrage déjà en cours, et quand le nouveau code **ne se charge pas** —
  un préflight l'importe à part, et la console courante continue de servir.
  `GET /api/console/build` porte `relaunchable` et `instance`. L'avertissement
  est relu quand l'onglet redevient visible. Aucune variable d'environnement.
  DAT §62, §40.5 révisé ; SPK-DS-11 révisé ; manuel M3.
- **SPK-116 — des projets pour ranger les Sparks.** Un projet est une
  étiquette : il range, et ne fait rien au Spark. Migration `020_projets` —
  `project`, `spark_project`, deux `CASCADE` (SCHEMA §10 octies) ; nom de 1 à
  40 caractères, unique sans égard à la casse, `casefold` compris. API
  `/v1/projects` (lister, créer, renommer, supprimer — la suppression rend les
  Sparks désaffectés) et `PUT /v1/sparks/{nom}/projects` ; `GET /v1/sparks` et
  la lecture d'un Spark portent ses projets ; journal `project.*` et
  `spark.projects.set` ; la protection ne s'y applique pas. Console : sous
  *Sparks*, les onglets *Tous*, un par projet, puis *Projets* ; l'onglet d'un
  projet est la liste de *Tous* restreinte ; les projets en pastilles neutres ;
  créer et renommer en modale, supprimer confirmé dans le flux en nommant les
  Sparks désaffectés et intacts ; ranger depuis la fenêtre du Spark, section
  *Projets* de l'onglet *Infos* (SPK-DS-33). Adresses en `~`
  (`#/sparks/~projets`) : `#/sparks/projets`, écrit d'abord, masquait un Spark
  nommé « projets ». Toute rangée d'onglets amène désormais l'onglet courant
  dans sa partie visible à l'arrivée (`DESIGN_SYSTEM.md` §8.1). Seed : trois
  projets, dont un Spark dans deux et un projet vide. Preuves sparkd et de
  composant, un parcours E2E, neuf captures ; manuel M3 et trois
  illustrations. **Déployé sur la Forge** le 2026-09-23 (OP-26, migration
  `020` appliquée après sauvegarde du registre) et relu par la console.
- **SPK-115 — un onglet *Propositions* de la Forge : ce qui attend dans tous
  les Sparks, et un lien vers l'onglet où cela se décide.** `GET
  /v1/suggestions`, en lecture seule — il ne pose aucun `.?` —, rend pour chaque
  Spark ayant une cellule la nature de ce qui attend et un nombre de lignes,
  jamais une valeur ni un nom ; une cellule illisible est rendue `cell_read:
  false` et l'écran la nomme ; un Spark sans cellule n'y figure pas. L'onglet est
  un index (SPK-DS-32) : une ligne par proposition, le Spark et la nature en
  liens vers *Environnement*, *Routes* ou *Notes*, aucun geste de décision ;
  lecture à l'ouverture et au bouton *Relire les cellules*, l'heure de la
  lecture écrite à côté. Preuves sparkd et de composant, un parcours E2E qui
  suit le lien jusqu'à la facette et vérifie que rien n'a été consommé, deux
  captures ; manuel M8 et une illustration. **Déployé sur la Forge** le
  2026-09-23 (OP-25) : les trois cellules y sont lues depuis l'onglet.
- **SPK-111 — liens privés : un port d'un Spark publié dans un réseau privé.**
  Un lien est un port publié dont la portée n'est pas Internet — un objet de
  moins. Migration `019_portee_port_publie` : `published_port.scope` et
  `network_id`, `UNIQUE (scope, public_port)` à la place de l'unicité sur la
  machine, `RESTRICT` sur le réseau porteur (SCHEMA §6 bis). Un device
  `proxy` `lnk-<interface>-<port>` en `nat=true`, qui écoute sur la passerelle
  du réseau et conserve l'adresse du membre — mesuré avant d'écrire une
  ligne : sans `ct status dnat accept` en `forward` le lien est arrêté par le
  drop de SPK-110, avec elle seul le port lié passe, le service exposé lit
  l'adresse du membre, `udp` fait pareil. `POST /v1/ports` gagne `scope` ;
  `/v1/networks/{name}/links` liste, publie, retire ; `/v1/sparks/{name}/networks`
  dit ce qu'un Spark expose et ce qu'il peut joindre, avec `adresse:port`.
  Refus nommés — port pris dans cette portée, réservés de la Forge plus `53`
  et `67`, réseau inconnu, protégé —, journal avec la portée, un réseau
  porteur ne se supprime pas. Console : la portée dans la modale *Publier un
  port*, les lignes disent leur portée et l'adresse, la clé d'un geste porte
  la portée, la section *Réseau* liste l'exposé et le consommable, le
  catalogue compte les liens (SPK-DS-30 complété) ; manuel M13 complété, M7
  renvoie. Seed : le Postgres de `postgres-dedie` publié dans `backoffice`,
  et un second port du même Spark sur Internet. Preuves sparkd et de
  composant, un parcours E2E, sept captures. **Déployé sur la Forge** le
  2026-09-18 (OP-24) et prouvé par la console sur les cellules d'essai : un
  port d'`essai-a`, hors du réseau, publié dans `essai` depuis l'onglet
  Routes, joint par `essai-b` en `10.78.1.1:8080` et par rien d'autre —
  ni un autre port, ni l'`eth0`, ni le sshd de la Forge —, et `essai-a` a lu
  l'adresse du membre. Le lot 6 est clos. Sur remarque du responsable, les
  textes de la modale *Publier un port* suivent la portée : pour un réseau,
  « Port sur le réseau « x » », l'adresse de la Forge sur ce réseau, plus
  d'avertissement sur le certificat, les réservés du réseau ; la modale se
  repeint au changement de portée sans perdre la saisie.
- **SPK-110 — réseaux privés : un commutateur de la Forge auquel on attache des
  Sparks.** Migration `018_reseaux_prives` — `private_network`,
  `private_network_member`, `forge.private_pool_cidr` (SCHEMA §6 ter) ; le
  registre attribue le sous-réseau sur le pool `10.78.0.0/16` en `/24` — le
  premier laissé de côté — et l'adresse de chaque membre ; un réseau géré
  d'Incus `spn<n>` par réseau, sans NAT, avec son résolveur et `dns.domain` ; un
  device NIC par adhésion, posé à chaud, et dans la cellule un drop-in networkd
  qui prend l'adresse épinglée sans passerelle ni route — sur une famille sans
  networkd, l'adhésion le dit. `spark_filter` couvre `spn*` : rien n'y entre ni
  n'en sort, et `NET-ISOLATION` l'exige. API `/v1/networks`, ses membres,
  `/v1/sparks/{name}/networks` ; refus nommés — nom pris, pool épuisé, Spark
  protégé, réseau habité — et journal `network.*`, refus de suppression compris.
  Console : catalogue *Réseaux privés* sur la Forge (créer, supprimer),
  adhésions dans la section *Réseau* du dossier (attacher, détacher) —
  SPK-DS-30 ; manuel M13 *Relier des Sparks entre eux*. Seed : `backoffice`
  avec `crm-production` et `postgres-dedie`. Preuves sparkd et de composant,
  un parcours E2E, douze captures. **Déployé sur la Forge** le 2026-09-18
  (OP-23) et prouvé par la console sur les cellules d'essai : `essai-b.essai`
  joint par son nom depuis le terminal d'`essai-a`, la cellule attachée arrêtée
  revient configurée, ni la Forge ni Internet ne répondent par `spn1`, et un
  membre détaché n'est plus joint. En chemin : `/etc/os-release` est un lien
  et Incus rend sa cible — le geste lit les deux emplacements, le doublon fait
  pareil.
- **SPK-109 — chaque Spark est isolé du réseau des autres.** Mesuré le matin :
  bridge partagé, ports `isolated off`, aucune anti-usurpation. L'`eth0` de
  tout Spark porte désormais `security.port_isolation` et
  `security.ipv4_filtering`, rendues par `translate` ; `spark_filter` gagne une
  chaîne `forward` qui ferme le détour par la passerelle — les trois mesures
  du soir, sur deux cellules d'essai créées par le produit, ont dit oui à
  chaud. L'état se **lit dans Incus** (`GET /v1/forge/isolation`,
  `GET /v1/sparks/{name}/isolation`) ; le geste *Isoler le parc*
  (`POST /v1/forge/isolation`) pose les clés sur ce qui ne les porte pas, compte
  à part ce qui les portait, refuse le protégé et nomme la cellule absente —
  une entrée d'audit par Spark touché. Le préflight gagne `NET-ISOLATION`, qui
  lit les clés effectives. La Forge porte une section *Isolation du réseau*,
  le dossier une section *Réseau* (SPK-DS-29) ; le seed laisse « boutique »
  non encore isolée pour que le geste ait quelque chose à montrer. Sur remarque
  du responsable, la section dit que ce n'est pas un choix : « cellules créées
  avant la règle », « Les isoler maintenant », et rien quand il n'en reste
  aucune. **Déployé sur la Forge** : mise à jour le 2026-09-17, rattrapage joué
  le 2026-09-18 sur feu vert, par la console — trois cellules isolées, quatre
  ports `isolated on`, préflight 15 verts ; depuis le terminal de
  `redaction-devis`, le SSO voisin est injoignable par son adresse privée et
  reste joint par son nom public (OP-22).
- **SPK-106 complété — le harnais est plafonné, et le verrou refuse une épave
  dont la pile survit.** Une campagne SEULE a mis le poste à genoux trois fois
  (27 Go) : un `assert.equal(await page.$(…), null)` fautif faisait inspecter à
  Node le graphe entier du client Playwright. `make e2e`, `e2e-un`, `captures`
  et `gestes` tournent dans un scope systemd borné à 8 Go ; `e2e/verrou.mjs`
  inscrit la session du porteur et refuse tant qu'un de ses processus vit ;
  `CLAUDE.md` §15 bis écrit la règle, `docs/DAT.md` §29.8 bis la cause.
- **SPK-108 — un Spark joint les services publics de sa propre Forge.** Un
  Spark déployé ne joignait pas le SSO que sa Forge sert : l'adresse publique
  est celle de la Forge, et le `drop` d'`input` de SPK-55 tombait sur le paquet.
  La table `inet spark_filter` accepte désormais `80` et `443` depuis le bridge,
  avant le `drop` — sans DNAT ni masquage, l'adresse de la cellule reste
  lisible par Caddy ; le `22`, le `9876`, le `2019` et les ports publiés restent
  fermés. Le rendu vit dans un module `pare_feu`, fonction pure comparée à un
  témoin ; la pose **compare le fichier rendu** au fichier en place et ne
  recharge que s'il a changé — ce qui corrige un défaut latent : gardée par
  l'étiquette `user.spark.input_policy`, la pose n'aurait **jamais** porté une
  règle nouvelle sur une Forge déjà durcie. La mise à jour du paquet
  (`sparkd.install`) pose désormais le pare-feu comme les unités : c'est par elle
  qu'une Forge existante reçoit la règle (OP-21). `NET-REMONTEE` lit les règles
  effectives et nomme les ports acceptés ; une table antérieure est signalée,
  un `22` accepté est un échec, une étiquette seule ne vaut plus `ok`. Le
  fichier rendu a été validé en `nft -c` sur la Forge, sans rien appliquer.
  **Déployé sur la Forge le 2026-09-17** par la mise à jour du paquet (OP-21) :
  la cellule qui ne joignait pas le SSO reçoit désormais sa réponse, le 22 reste
  fermé, et le préflight le lit. Prouvé par le parcours canonique — la console,
  le Spark, son terminal, la commande au clavier — avec
  `e2e/forge-reelle/spk108-ingress.mjs` et ses captures `spk108-*`.
- **Lot 6 — Réseau entre Sparks : quatre unités ouvertes et spécifiées avant le
  code** (SPK-108 à SPK-111, `docs/DAT.md` §56 à §59, OP-21 et OP-22), après
  seize arbitrages du responsable le 2026-09-17 et un relevé en lecture seule de
  la Forge. Le relevé **confirme la cause** du SSO injoignable — l'adresse
  publique est celle de la Forge, et le paquet tombe sur le `drop` d'`input` de
  SPK-55 ; le hairpin proposé n'aurait rien réparé — et l'absence de tout
  cloisonnement réseau entre cellules : ports `isolated off`, aucune clé
  `security.*`, `br_netfilter` absent, zéro flux latéral à l'instant du relevé.
  Retenu : `80` et `443` seuls ouverts aux cellules par une règle statique ;
  l'isolation par isolation de port, anti-usurpation et verrou `forward` ; les
  réseaux privés comme réseaux gérés d'Incus sans NAT, sur `10.78.0.0/16` ; le
  lien privé comme **port publié dont la portée n'est pas Internet**, en
  `nat=true`, l'adresse du membre conservée. L'écriture des contrats a trouvé un
  défaut latent — la pose de `spark_filter` gardée par une étiquette, qui aurait
  privé toute Forge déjà durcie d'une règle nouvelle — corrigé au §56.3 par la
  comparaison du fichier rendu. Rien n'est implémenté.
- **La direction « chaque Spark isolé du réseau des autres, réseaux privés et
  liens privés » est consignée hors backlog** (`docs/EXPLORATION_RESEAU_PRIVE.md`,
  décision du responsable du 2026-09-17, sans identifiant attribué, rien
  d'implémenté). Le document sépare ce qui est **mesuré** — bridge partagé,
  aucune ACL, aucune anti-usurpation, la remontée vers la Forge fermée par
  `spark_filter` — de ce qui est **lu** dans la référence d'Incus
  (`security.port_isolation`, `security.ipv4_filtering`) et de ce qui ne l'est
  pas : `br_netfilter`, l'application à chaud, les flux Spark ↔ Spark existants.
  Il propose un modèle à trois objets et une seule notion de portée — **un lien
  privé est un port publié dont la portée n'est pas Internet** —, trois voies
  d'isolation, six mesures dues et sept questions à arbitrer. Il ferme la
  question 2 de `docs/EXPLORATION_EGRESS.md` et en corrige une phrase : le
  latéral n'est pas « autorisé par `fwd.sparkbr0` », il est commuté en couche 2.
  Deux **limites connues** entrent au README et au §11 du DAT : le réseau entre
  Sparks est ouvert, et un Spark ne joint pas les domaines que sa propre Forge
  sert — le cas d'un SSO rapporté le 2026-09-17, analysé au journal, dont la
  cause probable est le `drop` d'`input` du §48 et non un hairpin manquant.
- **SPK-107 — une proposition peut DEMANDER une valeur, et dire à quoi elle
  sert.** Un agent qui installe une pile sait qu'il lui faut `SMTP_PASSWORD`, et
  c'est précisément la valeur qu'il ne peut pas connaître : il lui restait à
  inventer un remplissage — accepté sans être regardé, et la pile casse au
  démarrage suivant — ou à se taire. Dans un fichier `.?` d'environnement, une
  valeur laissée **vide** est désormais une **demande** : l'écran de relecture
  ouvre un champ à cette ligne et **refuse d'importer** tant qu'elle est vide, en
  nommant ce qu'il attend. Décocher *Retenir* reste la façon de dire non ; aucun
  geste nouveau. Un lot **collé**, lui, garde `A=` pour une valeur vide : ce qui
  sépare les deux n'est pas la syntaxe mais qui a écrit la ligne.
- **SPK-107 — et une étiquette d'une ligne pour expliquer ce qu'on demande.** Une
  ligne `#` posée **juste au-dessus** d'une déclaration est portée par elle —
  une seule ligne, 120 caractères, coupure visible — et se lit sous le nom de la
  variable, rattachée au champ pour les lecteurs d'écran. Elle n'entre jamais au
  registre : elle explique la demande, elle ne fait pas partie de la valeur. La
  grammaire étant écrite une seule fois, elle s'affiche **aussi** à la relecture
  d'un lot collé à la main. Le dossier pour un LLM et l'en-tête des deux
  fichiers `.?` disent les deux gestes, exemple à l'appui.
- **SPK-61 — un refus de la garde SSH sort désormais de la machine.** Une clé
  restreinte qui tente un shell est ou bien une erreur, ou bien quelqu'un qui
  essaie la clé qu'il vient de voler ; le signal restait dans le syslog local.
  La garde **déclare** à la porte étroite du journal, et `sparkd` alerte.
  `forge.shell_refused` est le seul refus que la liste fermée notifie. La phrase
  ne recopie pas la commande refusée — l'alerte part vers un salon, et l'y
  recopier ferait écrire l'attaquant chez le responsable. Éprouvé de bout en bout
  sur la Forge. **Inerte tant qu'OP-10 n'est pas joué.**

### Corrigé
- **SPK-146 — la création refuse le mode mémoire « souple ».** Mesuré sur la VM
  du banc : `memory_enforce=soft` pose `memory.high`, et une cellule qui le
  dépasse est freinée jusqu'au blocage — pas le débordement que le mot promet.
  La création le refuse désormais en le disant (`422`) ; le plafond strict reste
  le seul mode, par défaut. Les Sparks existants gardent leur valeur. DAT §7.6.
- **SPK-148 — le panneau « Installer cette Forge » dit la vérité sur une Forge
  en service.** Il y disait « peut accepter SSH sans encore porter `sparkd` »,
  accents graves compris. Il garde son diagnostic de conformité, et dit
  « Forge en service » quand `sparkd` répond ; la phrase d'une machine nue ne
  vient que quand il ne répond pas. DAT §50.1 bis ; manuel M2.
- **SPK-144 — la fenêtre « Ressources » n'envoie que ce qu'on a changé.** Elle
  pré-remplissait la mémoire arrondie au gibioctet, puis renvoyait tous les
  réglages : un Spark de 512 Mio dont on ne changeait que le réseau en
  ressortait à 1 Gio. Les valeurs sont désormais exactes, et seuls les réglages
  modifiés partent. DAT §49.2 bis ; manuel M8.
- **SPK-147 — l'aide du gabarit d'alerte nomme les dix champs.** L'onglet
  Alertes et le manuel M11 n'en nommaient que huit ; la Forge en accepte dix,
  `version` et `actor_class` compris. DAT §47.3.1, dont un paragraphe périmé
  — « ce n'est pas encore le registre » — est remplacé.
- **SPK-142 — la réservation et le plafond réseau se règlent séparément.**
  Monter le débit d'un Spark finissait en `500` : la modale « Plafond réseau »
  écrivait la réservation, jamais le plafond, et la contrainte
  `plafond ≥ réservation` du registre levait une erreur que rien ne rattrapait —
  la console disait « Le serveur a refusé ces quotas. ». Et rien n'atteignait la
  carte. À la création comme dans la modale, deux champs : « Réservation
  réseau », comptée dans la capacité de la Forge, et « Plafond réseau », posé
  sur `eth0` et appliqué à chaud. La Forge refuse en clair un plafond sous la
  réservation, au-delà de son débit, ou non entier ; la console dit le code
  reçu quand une réponse n'a pas de raison. DAT §49.7 ; SPK-DS-37 ; manuels M5
  et M8. Vérifié sur VM ; **sur la Forge avec OP-33.**
- **SPK-141 — une route ne sort du registre qu'une fois Caddy confirmé.**
  Retirer une route l'effaçait du registre avant d'appliquer : Caddy
  injoignable, la réponse était un `502`, la route avait disparu du registre et
  Caddy pouvait la servir encore. `sparkd` pose désormais la configuration sans
  elle, relit ce que Caddy sert, et ne l'efface qu'ensuite ; sinon `502`, la
  route reste, et la tentative entre au journal en échec. DAT §18.8 ; manuel M7.
  Vérifié sur VM, Caddy arrêté puis relancé (SPK-137) ; **sur la Forge avec
  OP-33.**
- **SPK-139 — le refus de « Retirer la route » et de « Réappliquer » s'affiche
  sous la route.** Ces deux gestes rangeaient leur refus dans la modale
  « Routes publiques », fermée à ce moment : un Spark protégé ou un Caddy
  injoignable faisaient échouer le geste sans un mot. Le refus se lit désormais
  dans la ligne de la route, tel que la Forge le donne, et le focus revient au
  bouton de la ligne. SPK-DS-36 ; manuel M7. Vérifié dans la console branchée
  sur une VM à installation fraîche (SPK-137).
- **SPK-140 — un gabarit d'alerte refusé garde ce qu'on a tapé.** Onglet
  Alertes de la Forge : au refus, le formulaire repartait du registre et la
  saisie disparaissait. Il garde désormais le gabarit, l'adresse tapée et la
  case « Le canal veille » ; le mot de passe n'est pas réécrit dans la page.
  DAT §47.3.0 bis ; manuel M11. Vérifié dans la console branchée sur une VM à
  installation fraîche (SPK-137).
- **SPK-133 — le fichier des secrets est reposé à chaque démarrage de la
  cellule, quelle qu'en soit la cause.** Signalé par le responsable :
  « le fichier de secrets ne se recrée pas si on redémarre le Spark ».
  `/run/spark/secrets` vit dans un tmpfs et disparaît à l'arrêt ; *Redémarrer*
  relançait la cellule sans rien reposer, et aucun démarrage hors du produit —
  `reboot` dans la cellule, redémarrage de la Forge — ne le reposait jamais.
  *Démarrer* et *Redémarrer* passent désormais par un seul chemin « après
  démarrage » ; un veilleur des démarrages, dans `sparkd`, relève toutes les
  15 s le PID d'init de chaque cellule en marche et repose l'environnement quand
  il change — tout, au démarrage de `sparkd`. Un démarrage hors du produit entre
  au journal comme ligne automatique `spark.cell_started`. Le doublon Incus vide
  son `/run` à l'arrêt, change de PID à chaque démarrage, et n'égare plus
  d'écriture simultanée (rapport d'incohérences du 2026-09-23 résolu). Validé
  sur machine virtuelle à installation fraîche (`make forge-vm`, étendu) :
  rouge avec la roue d'avant sur les trois causes, vert avec la nouvelle, et la
  ligne du journal après un `reboot` dans la cellule. Aucune variable, aucune
  migration. DAT §43.5.3 ; manuels M8 et M6. **Sur la Forge avec OP-32.**
- **SPK-135 — une Forge dont la carte n'annonce pas son débit s'installe, avec
  un débit déclaré.** Une carte `virtio` n'annonce aucun débit : le relevé de
  topologie refusait une capacité nulle, et l'amorce d'une Forge sur machine
  virtuelle échouait. Le réglage `SPARKD_NETWORK_CAPACITY_MBIT` (Mbit/s,
  facultatif) déclare le débit du lien ; le relevé retient le débit mesuré dès
  qu'une carte en annonce un, sinon le déclaré, sinon refuse en nommant le
  réglage. La source est gardée au registre (`forge.network_source`, migration
  021), rendue par `/v1/forge` sous `network.source`, et l'onglet Forge dit
  « déclarée » sous le pool Réseau. L'exécuteur accepte `networkCapacityMbit`,
  l'amorce du cloud-init `NET_MBIT`. Validé sur machine virtuelle à carte
  `virtio` (`make forge-vm ARGS="--carte virtio"`). DAT §5.3 bis ; SCHEMA
  §11 ter ; README ; `sparkd.env.example` ; manuels M2 et M4. **Sur la Forge
  avec OP-32.**
- **SPK-134 — le préflight relève aussi les écoutes UDP.** `SEC-PORTS` ne lisait
  que TCP : l'écoute UDP/443 de Caddy, exposée, n'avait jamais paru. Il lit
  désormais les deux familles ; en UDP, seul le client DHCP (`68`) est admis
  public ; une écoute liée à `sparkbr0` ou à un `spn*` n'est pas exposée ; le
  relevé dit « TCP : 22, 80, 443 · UDP : 68 », et un intrus se nomme « 443/udp ».
  DAT §31.6 ; manuel M2 ; runbook. **Sur la Forge avec OP-32.**
- **SPK-136 — toute classe qu'écrit un composant peint quelque chose.** La
  preuve des classes de la console était rouge depuis SPK-104 : quatre classes
  écrites sans règle de style. Le message d'échec des alertes prend la forme
  d'un refus (`.refus`) ; `proposition` et `note-carte`, qui ne peignaient rien
  et ne servaient que de crochets à des scripts, sont retirées — les scripts
  visent `[data-proposition]` et `[data-note-carte]`. Console 1 560 sur 1 560.
- **SPK-129 — une Forge reprend seule après un redémarrage total.** Constaté le
  2026-09-30 dans les journaux de la Forge : au redémarrage du 2026-09-14, Caddy
  est reparti de `/etc/caddy/Caddyfile` et a écrasé sa sauvegarde ; aucune route
  n'a été servie pendant deux heures, et l'écran les disait « appliquées ».
  L'exécuteur — donc le cloud-init de toute Forge neuve — activait
  `caddy.service`. Désormais : Caddy porté par `caddy-api.service` (`--resume`),
  `caddy.service` masqué, `Restart=on-failure` en complément d'unité ; une
  seule fonction (`caddy_unite`) aligne l'unité, appelée par l'exécuteur et par
  `sparkd.install`, pour qu'une mise à jour ordinaire répare une Forge
  existante ; `sparkd.service` ordonné après Caddy ; `sparkd` réconcilie
  l'ingress à son démarrage, et démarre même si Caddy ne répond pas. Deux
  contrôles de préflight : `ING-UNITE` et `ING-CONCORDE` (17 contrôles). Un banc
  de redémarrage réel, `make forge-vm` : une Forge montée par le cloud-init du
  dépôt dans une VM, un Spark et une route par l'API, redémarrage, tout
  revérifié sans geste — rouge sur l'ancienne build, vert sur la nouvelle.
  « Non appliquée » devient un état transitoire : le seed le produit toujours,
  et le démarrage suivant l'applique. DAT §51.5, §18.1, §18.5 ; manuels M2 et
  M4 ; runbook ; OP-27 revue. **Joué sur la Forge de validation le 2026-09-30
  (OP-28) : préflight 17 sur 17.**
- **SPK-128 — l'ingress ne sert pas HTTP/3, et cesse de l'annoncer.** Signalé
  par l'exploitant du SSO du domaine, mesuré le 2026-09-30 : la configuration de
  l'ingress ne fixait pas `protocols`, et Caddy 2.6.2 activait HTTP/3 par
  défaut — écoute UDP/443 et `alt-svc: h3=":443"; ma=2592000` sur chaque
  réponse, alors que la poignée de main QUIC n'aboutit pas ; chaque navigateur
  mémorisait l'annonce trente jours et payait le repli. La configuration déclare
  désormais `protocols: ["h1", "h2"]` et commence par une route commune qui pose
  `Alt-Svc: clear` sur chaque réponse, refus `404` compris — émise tant que
  HTTP/3 n'est pas servi, sans date de retrait. La pile ne pouvait pas corriger
  seule : `reverse_proxy` retire son `Alt-Svc`. Le briefing et le dossier le
  disent désormais — l'en-tête posé, HTTP/3 absent, l'`Alt-Svc` retiré —, lus
  dans la configuration ; « aucun en-tête de sécurité » reste vrai et reste dit.
  Banc rejouable `scripts/mesures-spk128.sh` (Caddy 2.6.2, configuration
  produite par le code, passage à chaud, WebSocket qui la traverse — `101` et
  écho). DAT §18.2, §18.6, §44.2 quater ;
  manuel M8. **Joué sur la Forge de validation le 2026-09-30 (OP-27).**
- **OP-10 gagne un second réglage serveur, et une crainte est levée.** MESURÉ le
  2026-09-26 sur un banc Ubuntu 26.04 / OpenSSH 10.2p1 (`docs/DAT.md` §46.7) :
  ce qui refuse à la clé restreinte une redirection vers une socket UNIX — donc
  vers `/var/lib/incus/unix.socket`, Incus en `root` — est le `permitopen` de sa
  ligne, et rien d'autre. `restrict,port-forwarding` seul, lui, atteint Incus :
  c'est le second visage du faux ami du §46.1. La ligne produite par
  `scripts/cle-restreinte.sh` ferme donc déjà ce canal ; OP-10, suspendue le
  matin sur la crainte inverse, reprend son cours et ajoute
  `AllowStreamLocalForwarding no` au `sshd_config`, qui ferme le même canal sans
  dépendre d'aucune virgule.
- **SPK-65 — une console hors dépôt ne dit plus « démarrée avant 0 commit ».**
  Sans Git, ce sont les fichiers servis qui changent, et l'avertissement le dit.
- **SPK-112 — une route sans TLS le dit et se corrige d'un geste, et la cellule
  ne la propose plus en clair par méprise.** Constaté par le responsable sur la
  Forge : une route acceptée depuis une proposition portait « sans TLS », sans
  rien pour le résoudre ; la cellule avait écrit `clair` en lisant « servez en
  CLAIR » sous la grammaire `[tls|clair]`. Les textes remis à la cellule —
  en-tête de `routes.?`, `/etc/spark/routes`, briefing et dossier — disent de la
  pile qu'elle sert « en HTTP simple » et expliquent que le dernier mot d'une
  route règle son côté public ; la grammaire ne change pas. Console : la
  relecture d'une proposition de routes porte une case *TLS* par ligne,
  pré-cochée d'après la proposition, une mention « proposée sans TLS » et un
  avertissement qui les compte ; une route sans TLS porte un bouton *Activer le
  TLS*, la correction du §18.3 ter, port inchangé, sans confirmation, dont le
  refus se lit dans la section. Seed : une route en clair et une proposition de
  routes avec une ligne `clair` sur `ubuntu-24`. Preuves sparkd et de
  composant, deux parcours E2E, sept captures ; manuel M7 et M8 et deux
  illustrations ; design system §6.8 et SPK-DS-31. **Déployé sur la Forge** le
  2026-09-23 (OP-25) ; la lecture dans une cellule d'essai n'a pas été rejouée.
- **SPK-114 — écarter une ligne proposée ne la refuse pas : elle reste en
  attente.** Décision du responsable : une valeur demandée qu'on n'a pas sous la
  main ne doit pas disparaître de la cellule. Une acceptation ne retire plus du
  `.?` que les lignes acceptées, avec leur étiquette ; ce qui n'est pas retenu
  et les lignes illisibles y restent ; « Tout refuser » vide toujours. La
  console envoie les numéros des lignes à conserver (`conserver`), `sparkd` les
  valide avant d'appliquer, réécrit l'en-tête et ces lignes, et journalise leur
  nombre sans leur contenu. L'écran le dit sous les boutons et dans le compte
  rendu. Seed : une demande `MAPS_TOKEN=` sur `ubuntu-24`. Preuves sparkd et de
  composant, un parcours E2E et un parcours adapté ; manuel M8. **Déployé
  sur la Forge** le 2026-09-23 (OP-25) ; la lecture dans une cellule d'essai
  n'a pas été rejouée.
- **SPK-16 — la console ne se reconnectait plus à une Forge tombée.** Rapporté
  sur une console ouverte depuis plus de 24 h : le tunnel tombe dans la nuit, le
  bouton *Reconnecter* ne relance rien, et il faut arrêter l'interface et la
  relancer. Le gestionnaire rendait le tunnel existant **sans regarder son
  état** ; recharger la page ne servait à rien, l'ouverture au démarrage passant
  par la même porte. Un transport tombé est désormais relancé par le geste, et un
  transport qui tient — `ssh` établi devant un `sparkd` muet — n'est pas coupé
  pour rien. La tentative précédente est **abandonnée** avant la suivante : un
  `ssh` figé vit toujours, sa sonde survivait à chaque essai, et son dernier râle
  rompait la connexion qui venait de s'établir.
- **SPK-16 — et un en-tête qui affichait « Tunnel ouvert » sur une Forge
  coupée.** Ce qu'un refus dit du tunnel n'était adopté que par trois écrans sur
  la douzaine, et celui de la Forge n'en faisait pas partie : le badge mentait,
  donc la commande *Reconnecter* n'apparaissait jamais. Il l'est maintenant par
  le client d'API, pour tous. Une reconnexion réussie **relit la vue courante**,
  faute de quoi le vert de l'en-tête surmonte le rouge de la tentative
  précédente.
- **SPK-62 — une coupure de la surveillance hors bande qui ne s'annonçait pas.**
  Le §47.3.3 exige qu'une désactivation soit annoncée **par le canal qu'elle
  coupe**, parce que « la coupure serait le seul geste dont personne
  n'entendrait parler ». La garde ne regardait que le canal du **registre** : sur
  une Forge qui veille encore par `SPARKD_NOTIFY_URL`, la première écriture
  depuis l'onglet débranchait ce repli **sans un mot** — `live` passait de
  `environnement`/actif à `registre`/muet sur un simple enregistrement de
  gabarit. La coupure se mesure désormais sur le canal **vivant**, quel que soit
  l'endroit où son adresse est rangée.
- **SPK-62 — et une coupure qui s'annonçait à tort.** Trouvé par la preuve
  écrite pour le défaut ci-dessus : l'avis partait **avant** l'écriture, donc un
  mot de passe refusé faisait annoncer un arrêt qui n'avait pas lieu — le canal
  criait sa propre mort puis restait en vie. Il part maintenant après l'écriture
  et avant la reconfiguration, dans l'intervalle où l'écriture est acquise et où
  le canal sert encore. Reprendre la configuration au registre n'est toujours
  **pas** une coupure et ne notifie rien.
- **SPK-40 — aucune signature ne pouvait se vérifier en exploitation.** Trouvé en
  faisant signer un agent SSH réel pour la première fois. L'identité déclarée par
  la console est `console/<serveur> key=SHA256:…` ; la Forge la passait telle
  quelle à `ssh-keygen -Y verify -I`, qui en fait un *principal* — et un principal
  ne peut pas contenir d'espace. Dès que la console connaissait son empreinte,
  c'est-à-dire toujours, la Forge refusait. Le harnais ne le voyait pas : son
  doublon signe pour un serveur dont le tunnel n'a pas d'empreinte. Ce qui est
  signé garde désormais l'identité complète ; ce qui nomme le signataire est
  réduit au serveur.
- **La garde des variables d'environnement était verte pour la mauvaise raison.**
  Elle balayait le dépôt à la recherche de `process.env.X` et de ses cousines,
  mais les **doublons d'épreuve** ne se lisent pas ainsi : ils passent par
  `epreuve.commande('X')`, une grammaire qu'elle ignorait. Aucun des cinq n'était
  donc vu, et les quatre premiers n'étaient documentés que par vigilance. Le
  cinquième, ajouté le même jour, a traversé sans un mot — exactement ce que la
  règle du `CLAUDE.md` §3 dit de ne pas laisser arriver. La garde connaît
  désormais cette grammaire : elle voit 33 variables au lieu de 28.

### Ajouté
- **SPK-106 — un verrou EXCLUSIF : une seule épreuve à la fois sur le poste.**
  Chaque harnais monte `sparkd`, la console et un Chromium ; quatre campagnes
  lancées coup sur coup ont épuisé la mémoire d'un poste, fait tuer un processus
  par le noyau, et emporté au passage la restauration de fichier que ce
  processus devait faire en sortant. Le verrou est pris **dans `monterPile()`**,
  avant la première allocation — pas dans le `Makefile`, qu'on peut ne pas
  emprunter — et à l'import pour les cinq scripts qui visent une console déjà
  servie. Il **refuse immédiatement** au lieu d'attendre, en nommant le PID, la
  commande et l'âge de l'épreuve qui tient. Un verrou dont le porteur a été tué
  se reprend tout seul, en le disant ; un verrou **illisible** est refusé, jamais
  repris. **Aucun réglage ne le lève** — ni variable d'environnement, ni
  argument.
- **SPK-105 — les propositions s'ouvrent là où le geste se conclut.** Une
  bannière apparaît en tête de l'onglet **Environnement** pour les variables et
  les secrets, de l'onglet **Routes** pour les routes, et dans l'onglet
  **Notes** pour les trois textes — jamais dans un écran à part. *Relire ligne
  par ligne* ouvre le **même tableau qu'un lot collé** : une ligne, sa valeur,
  une case *Retenir*, une case *Secret*. Ce qui vient de `secrets.?` arrive
  pré-coché — le chemin le déclare — mais **c'est le propriétaire qui coche**.
  Décocher ce qu'on ne veut pas suffit : le bouton compte ce qui reste, et une
  acceptation partielle **vide quand même** le fichier, parce que ce qui n'a pas
  été retenu a été refusé, pas ajourné. Une ligne illisible est nommée avec son
  numéro sans faire perdre les autres, et **la proposition n'est pas consommée**
  : son auteur peut la corriger. La grammaire des routes —
  `<domaine> <port écouté ici> [tls|clair]` — est écrite **une seule fois**, à
  côté de celle des `.env`.
- **SPK-104 — un onglet *Notes* dans la fenêtre d'un Spark.** Trois textes
  libres, l'un sous l'autre, avec ce que chacun est censé porter et le chemin
  auquel il vit dans la cellule. **Le produit ne les vérifie pas : il les
  transporte**, et l'écran le dit avant de les montrer — sans quoi une note
  périmée porterait l'autorité d'une mesure. Trois états ne se confondent pas :
  « personne n'a encore écrit », « écrite depuis la console » et « écrite depuis
  une proposition acceptée ». Si quelqu'un a écrit entre-temps, l'enregistrement
  est **refusé** au lieu d'écraser : la saisie reste, et le texte qui vous a
  devancé s'affiche à côté. Une version **proposée depuis la cellule** se lit
  dans le même écran, au-dessus du texte qu'elle remplacerait — la lire ne la
  consomme pas, la trancher vide le fichier de la cellule.
- **SPK-104/105 — le briefing et le texte pour un LLM disent les deux
  nouveautés.** Le `BRIEFING.md` posé dans la cellule **nomme** les trois notes
  et donne la commande qui les lit ; le texte copié par *Copier pour un LLM* les
  porte **en entier**, parce que celui qui le lit n'est pas encore entré et ne
  peut ouvrir aucun de ces fichiers. Les deux décrivent le canal `.?` : les six
  paires, leur grammaire, et ce qui arrive à une proposition — elle attend, elle
  reste si on la consulte, elle redevient vide quand une décision a été prise, et
  le fichier réel d'à côté dit laquelle. Une **consigne d'accès unique** est
  écrite une seule fois, au même endroit que les commandes d'entrée : ce que le
  plan de contrôle pose, il le réécrit ; tout ce qui vient de la cellule passe
  par un `.?`. Le texte **ne nomme aucun écran** — il dit ce qui arrive à la
  proposition, pas où elle se lit. `/etc/spark/routes` est **créé** : la cellule
  ne pouvait lire les routes qui la visent qu'en analysant une présentation.
- **SPK-105 — le fichier `.?`, seul canal par lequel la cellule propose.** À côté
  de chaque fichier que le plan de contrôle pose dans une cellule —
  `/etc/spark/env`, `/run/spark/secrets`, le **nouveau** `/etc/spark/routes` et
  les trois notes — vit un voisin de même nom suffixé `.?`, posé vide, où un
  agent dépose ce qu'il **souhaite** voir posé. Le produit gagne ainsi **une
  règle sans exception** : tout fichier réel est régénéré depuis le registre, et
  rien ne remonte autrement que par un `.?`. **Rien ne s'applique tout seul** —
  une proposition est une demande sans effet tant que le propriétaire ne l'ouvre
  pas, et il n'existera aucun mode automatique. **Consulter ne consomme pas** :
  accepter ou refuser vide le fichier, et ce vidage est le signal par lequel
  l'agent apprend qu'une décision a été prise — le fichier réel d'à côté dit
  laquelle, sans aucun accusé de réception à tenir à jour. **Un refus du produit,
  lui, ne consomme pas** : un texte portant un secret, un nom hors grammaire, un
  domaine déjà pris laissent la proposition intacte, et son auteur peut
  corriger. L'application passe par les **chemins existants** — import de lot,
  déclaration ou correction de route, écriture de note —, donc les contrôles du
  §18.4 et du §43.9 gardent le dernier mot. En rootless, **`root` comme
  `spark-docker`** peuvent proposer ; ni l'un ni l'autre ne décide. *Service,
  API et textes pour les agents livrés ; les écrans de la console et les
  parcours restent à venir.*
- **SPK-104 — trois notes de Spark : README, CONTRIBUTORS, INSTALL.** Le §44.7
  disait depuis toujours que le briefing « ne décrit pas l'application du
  locataire » : ces trois textes comblent ce trou sans le combler de faits
  inventés — le produit ne connaît pas l'application, il **transporte** ce que
  ceux qui la connaissent ont écrit. Chacun a son destinataire : ce qu'**est** ce
  Spark, comment il est **configuré**, comment s'y **interfacer**. Ils sont posés
  dans la cellule sous `/etc/spark/notes/`, avec un en-tête qui dit ce qu'on
  attend là et rappelle que les éditer à la main n'a aucun effet durable. Un
  texte portant la valeur d'un secret connu du Spark est **refusé**, en nommant
  la variable et jamais la valeur ; un enregistrement portant une révision
  dépassée est refusé au lieu d'écraser, et rend le texte courant. *Registre,
  service, API et textes pour les agents livrés ; les écrans de la console et
  les parcours restent à venir.*
- **SPK-103 — les variables et les secrets se lisent en deux blocs, et se
  cherchent.** Une variable se lit pour sa **valeur**, un secret pour son
  **existence** : un seul tableau faisait alterner deux questions dans la colonne
  « Valeur », et rendait coûteuse celle qu'on pose avant d'ouvrir un accès —
  « quels secrets cette cellule reçoit-elle ? ». Chaque section porte désormais
  ses deux blocs, avec leur **compte**. La portée reste le découpage de premier
  rang : la nature se découpe DANS un niveau, jamais à sa place. Un champ de
  recherche par vue restreint tout ce qu'elle affiche, **cases du catalogue
  comprises** ; il porte sur le **nom**, et le dit — comparer les valeurs ferait
  d'un secret une ligne qu'aucune frappe ne trouve, et l'écran répondrait
  « aucun résultat » sur une entrée qui existe. Trois vides se distinguent :
  la section sans entrée, la nature qui manque, et ce que la frappe exclut.
- **SPK-102 — le brief dit ce que « TLS » implique, et le CALCULE.** Chaque route
  annonce son **origine publique** — `https://…` ou `http://…` — et le dossier
  dit que c'est elle que l'application doit connaître, faute de quoi elle émet
  des URL en `http://` derrière un terminateur TLS. Ce que l'ingress transmet
  (`X-Forwarded-For`, `-Host`, `-Proto`, `Host` conservé) et ce qu'il n'ajoute
  pas (ni HSTS, ni CSP, ni redirection, ni limitation de débit) sont **lus dans
  la configuration réellement posée**, jamais récités : le jour où l'ingress
  gagnera un handler, le texte le dira de lui-même. Les en-têtes sont **mesurés
  sur la Forge réelle**, Caddy 2.6.2.
- **SPK-102 — un port sortant fermé est attribué à l'hébergeur.** Le plan de
  contrôle ne pose qu'un filtre d'**entrée** vers la Forge ; il ne filtre aucune
  sortie. Le briefing le dit, pour que la question parte au bon endroit au lieu
  de faire chercher un réglage produit qui n'existe pas.
- **SPK-62 — un onglet « Alertes » sous la Forge, qui rend le canal visible et
  réglable.** Il montre ce qui ne se lit nulle part ailleurs : d'où vient ce qui
  veille — une Forge peut encore tourner sur la variable d'environnement —, et
  lequel des **quatre** états le canal occupe, jamais confondus : aucun canal,
  configuré mais désactivé, actif et sain, actif mais en échec. L'adresse du
  canal ne s'y affiche pas, même à son propriétaire : seul son hôte, assez pour
  le reconnaître et pas assez pour s'en servir. **Aucun bouton « essayer »** —
  un canal qu'on peut faire parler sur commande apprend à son destinataire que
  certains messages ne comptent pas.
- **SPK-62 — la configuration du canal d'alerte quitte les variables
  d'environnement pour le REGISTRE.** Une variable se règle par un redémarrage du
  service et ne se voit nulle part : un canal qu'on ne peut ni voir ni éprouver
  depuis l'écran est un canal dont on ne sait pas s'il veille — ce qui s'est
  exactement produit le 2026-09-14. Le registre **l'emporte** sur
  l'environnement, qui devient un repli pour les Forges non encore reprises, et
  l'écran dit d'où vient ce qui veille. Toute modification exige un **mot de
  passe**, fixé au premier usage, par le même mécanisme que la protection d'un
  Spark. **Désactiver un canal envoie l'alerte PAR ce canal**, pendant qu'il
  fonctionne encore : sans cela, la coupure serait le seul geste dont personne
  n'entendrait parler. Le gabarit est refusé **à l'enregistrement**, jamais à
  l'envoi. L'URL ne sort jamais de l'API, même en lecture — seul son hôte.
- **SPK-82 — la ligne d'octroi d'une clé NOMME le Spark.** `sshkey.grant` est
  l'une des neuf actions qui partent en alerte hors bande ; « Clé « console »
  accordée » sans dire OÙ est une alerte inexploitable. Même défaut que celui
  corrigé sur `spark.delete`, resté ici.
- **SPK-101 — le dossier dit par quel chemin on vous atteint.** Mesuré sur un
  agent réel : faute de savoir qu'une route est déjà un chemin complet, il avait
  inventé une procédure — publier un port haut et faire re-router l'ingress
  dessus — pour un besoin qui n'existe pas. Le dossier et le briefing disent
  désormais que **la Forge termine le TLS**, que la pile sert **en clair** sur le
  port visé, qu'une route **ne demande aucun port publié**, et qu'un port publié
  ne sert qu'à ce qui n'annonce aucun nom d'hôte — SMTP, Postgres, Redis.
- **SPK-101 — une route qu'un Spark rootless ne peut pas servir est NOMMÉE.** Le
  texte demandait « écoutez sur 443 » à une cellule où un port sous 1024 ne
  s'ouvre pas, sans que rien ne rapproche les deux phrases. Le modèle porte
  désormais le fait, les deux présentations le rendent, et le remède est nommé :
  changer le **port cible** de la route. Vaut aussi pour un port publié dont la
  cible est privilégiée.
- **SPK-101 — trois faits d'exploitation qu'un agent devait supposer** : le
  réseau sortant fonctionne et `docker pull` aboutit ; le plan de contrôle ne
  démarre jamais la pile, mais le démon repart au redémarrage, donc `restart:`
  est honoré ; un seul disque porte le système, les images et les volumes.
- **SPK-54 / SPK-60 — une pile déployée depuis le SEUL dossier, sur la Forge
  réelle.** Le dossier obtenu par *Copier pour un LLM* donne deux portes et une
  lecture sans shell ; les trois ont été employées telles quelles depuis le poste,
  et `docker compose up -d` a démarré une pile dont l'image vient d'un registre
  public. C'était la dernière preuve des deux unités.
- **SPK-73 — l'amorce d'une Forge est rejouable, mesuré sur la Forge réelle.** Un
  second passage complet se termine `CODE=0` ; les quatre premières phases rendent
  `changed: false`, et la table `spark` du registre est identique à l'empreinte
  près — six Sparks, mêmes états, mêmes quotas, aucun arrêté. Écart corrigé au
  passage : le script du dépôt et celui de la Forge avaient divergé, le second
  datant d'avant SPK-84.
- **SPK-55 — le durcissement du bridge est posé par l'installation, et prouvé dans
  les quatre sens.** Un Spark ne joint ni le `sshd` ni `sparkd` de sa Forge, garde
  son DNS et sa sortie HTTPS, et la Forge continue de joindre le port 22 de ses
  Sparks. OP-02, OP-11 et OP-12 portent désormais la mention qu'une installation
  neuve n'en a plus besoin.
- **SPK-69 — le quatrième verdict non sûr de la mise à jour distante a été
  observé sur une Forge réelle.** *Build non estampillée* ne peut pas se produire
  par une installation normale, la version du paquet portant toujours son commit.
  La Forge de test a donc été rendue temporairement non estampillée, sur
  autorisation explicite : l'écran a rendu l'alerte et **aucun bouton de mise à
  jour**, puis la réinstallation ordinaire l'a restaurée. Les quatre verdicts non
  sûrs sont désormais vus sur matériel réel.
- **SPK-71 — la délégation des contrôleurs de `spark.slice` survit à un
  redémarrage, prouvé sur la Forge réelle.** Au retour, la tranche porte
  exactement `cpuset cpu io memory pids` — ce que `Delegate=` de l'unité déclare,
  et non ce que l'installation avait écrit une fois. C'est la démonstration que la
  délégation vient de l'unité. Préflight 14/14 au retour.
- **SPK-17 — une garde du contrat d'API avant chaque `git push`.** `make hooks`
  installe `.githooks/pre-push`, qui refuse un push dont le contrat committé ne
  décrit plus le code, affiche le diff et nomme la commande de correction.
  Éprouvée sur une dérive réelle. `.github/workflows/` est supprimé : ce workflow
  n'a jamais tourné, et un workflow qui ne tourne pas se lit comme une garantie.
  La limite est écrite aux limites connues du README — cette garde ne protège que
  les postes qui l'ont posée.

### Corrigé
- **SPK-103 — une saisie se retournait caractère par caractère.** Une vue qui se
  repeint à chaque frappe reconstruit son champ ; lui rendre le focus replaçait
  le curseur à l'offset 0, et frapper « DATABASE » écrivait « ESABATAD ».
  MESURÉ au clavier sur la recherche d'environnement, invisible à toute preuve
  qui pose la valeur d'un coup. La restauration rend désormais aussi la
  **sélection**. Le défaut vivait déjà dans la recherche du dépôt d'images, qui
  en profite.
- **SPK-103 — la colonne des noms du catalogue d'environnement était ferrée à
  droite.** Un `th scope="row"` hérite du centrage du navigateur ; le projet a une
  classe pour cela et ce tableau ne la portait pas. Deux blocs côte à côte l'ont
  rendu criant (`DESIGN_SYSTEM.md` §6.14).
- **SPK-93 — un parcours de supervision échouait sur un refus déguisé en
  lenteur.** « Un Spark ARRÊTÉ nomme l'arrêt » créait sa cellule avec la
  réservation CPU par défaut : il dépendait donc du pool laissé par les parcours
  précédents, et son échec se présentait comme un délai dépassé alors que le
  serveur avait **refusé la création** faute de processeur. La cellule demande
  désormais le minimum — posé au clavier sur le curseur —, et l'attente accepte
  l'écran du Spark **ou** le refus, qui se lit alors tel quel.
- **SPK-62 — le troisième état du canal d'alerte s'affichait sans aucun fond.** Le
  bloc « Le canal est configuré mais n'envoie rien » portait une classe `erreur`
  qui n'existait dans aucune feuille de style : le message le plus grave de cet
  écran était le seul rendu nu. Il prend l'**accent**, comme SPK-DS-08 l'exige —
  le rouge répond à un geste que le serveur a refusé, et ici le serveur n'a rien
  refusé : il constate une faute de configuration. Sa gravité se dit par le texte
  et par `role="alert"`, jamais par la seule couleur.
- **SPK-96 — un Spark amorcé en rootless ne pouvait télécharger aucune image.**
  Le compte rendu promettait pourtant une cellule « capable de faire tourner une
  pile Compose ». Cause mesurée : les profils AppArmor `rootlesskit` et
  `slirp4netns`, livrés par la distribution, refusent à la pile rootless la
  création de tout socket réseau. Le message d'erreur parlait de résolution de
  nom — un leurre que `mymachines`, ajouté par `systemd-container` que
  l'amorçage installe lui-même, rendait encore plus trompeur. L'amorçage ouvre
  désormais les deux profils par leur fichier d'extension, avec la plus petite
  règle qui fonctionne (`network inet,` et `network inet6,`, jamais `network,`
  qui accorderait en plus les paquets bruts). Le mode enraciné ne reçoit rien,
  rien n'est refait si c'est déjà en place, et ni le `resolv.conf` ni le
  `nsswitch.conf` de la cellule ne sont touchés — les deux avaient été
  soupçonnés, les deux ont été disculpés par la mesure.
- **SPK-62 — le corps de l'alerte hors bande n'était accepté par aucun service
  réel.** Mesuré sur un webhook Discord : `HTTP 400 — Cannot send an empty
  message`. Discord veut `{"content": …}`, Slack `{"text": …}` ; notre JSON
  structuré ne porte ni l'un ni l'autre, et le faux serveur local acceptait tout.
  Le **gabarit** du §47.3.1 est posé : `SPARKD_NOTIFY_TEMPLATE` met le corps à la
  forme du service visé. Un gabarit ne peut nommer que les champs publiés, les
  valeurs sont échappées pour le contexte JSON, et un nom inconnu **n'arme pas**
  le canal — le défaut se voit avant l'incident, pas pendant. L'écran de la Forge
  distingue désormais un troisième état, *configuré mais n'envoie rien*, de
  *aucun canal* et de *en échec*.
- **SPK-98 — la doctrine Gentoo disait `openrc`, et l'image servie est systemd.**
  La mesure du 8 portait sur `images:gentoo/openrc` ; le catalogue offre
  `images:gentoo/systemd`, où `rc-service` n'existe pas. L'amorçage aurait posé
  `rc-update` sur une cellule systemd. La table suit l'image réellement servie.
  Les deux variantes amont déclarent le même `ID=gentoo` : la table ne peut donc
  en servir qu'une, et la variante `openrc` n'est pas servie.
- **SPK-98 — sur runit, l'activation ne rendait pas compte de son résultat.**
  Poser le lien dans le répertoire du niveau d'exécution ne démarre rien :
  `runsvdir` le balaie périodiquement et ne lance le service qu'au passage
  suivant — 5 secondes mesurées. L'amorçage rendait la main aussitôt et déclarait
  le serveur SSH **échoué** sur une cellule qui allait écouter. L'activation
  attend désormais que le service tourne.

### Ajouté
- **La piste de règles de sortie par Spark est consignée hors backlog**
  (`docs/EXPLORATION_EGRESS.md`, étudiée le 2026-09-14 à la demande du
  responsable). Le sujet est laissé **exploratoire et non planifié**, sans
  identifiant attribué, et le document sépare ce qui est **mesuré en lecture
  seule** sur la Forge — le NAT est en `postrouting` alors que le filtrage est en
  `forward`, donc l'adresse source est encore celle de la cellule au moment du
  filtrage ; `fwd.sparkbr0` accepte tout ce qui entre par le bridge sans
  condition de source ; Incus 7.4 porte `network_bridge_acl` et aucune ACL
  n'existe — de ce qui ne l'est pas : qu'un `drop` posé en `forward` à
  `filter + 10` survive à l'`accept` **explicite** d'Incus, ce que le §48 n'a
  prouvé que côté `input` où Incus ne pose qu'une `policy accept`. Il garde le
  point dur : **aucune cellule ne porte `security.ipv4_filtering`**, et comme le
  modèle repose sur `ip saddr`, un filtrage par Spark serait décoratif tant que
  l'usurpation d'adresse n'est pas fermée. Il garde aussi ce qui ne s'applique
  pas de force : `dockerd` masquant ses conteneurs derrière l'`eth0` de la
  cellule, « bloquer les apps sans limiter le propriétaire » n'existe pas au
  niveau du paquet — la frontière tenable est *dans la cellule contre hors de la
  cellule*. Quatre questions restent ouvertes et attendent l'arbitrage. Le
  document ne figure ni au DAT, ni au SCHEMA, ni au backlog, et aucun code n'y
  renvoie.
- **SPK-100 — aucune option cachée : un réglage dit où, par qui et comment.** Un
  inventaire des lectures d'environnement du dépôt a trouvé huit leviers que rien
  ne documentait, dont **cinq que personne ne posait nulle part**. Le §53 du DAT
  pose la règle : un réglage se pose depuis un écran, par un argument de script,
  ou par une variable documentée au README — et un doublon d'épreuve ne s'active
  jamais tout seul.
- **SPK-100 — les quatre commandes doublées ne sont plus lues sans interrupteur.**
  `SPARK_TERMINAL_COMMAND`, `SPARK_DOCKER_COMMAND`, `SPARK_REBOOT_COMMAND` et
  `SPARK_SIGN_COMMAND` exigent `SPARK_EPREUVE=1`. Posées sans lui, elles sont
  ignorées **et nommées** sur la sortie d'erreur au démarrage. Actives, la console
  porte un avertissement permanent dans sa barre latérale, qui **nomme les
  commandes remplacées**, sur tous les écrans.
- **SPK-100 — deux fichiers d'exemple commentés, et une preuve qui les tient.**
  `.env.example` et `services/sparkd/sparkd.env.example` nomment **toutes** les
  variables du dépôt, chacune avec son rôle, son format et ce qui arrive en son
  absence. Un balayage du dépôt échoue désormais si une variable lue par le code
  manque à l'un de ces fichiers, au README, ou d'un commentaire. Il a trouvé
  `SPARKD_NOTIFY_TEMPLATE` dès sa première exécution.
- **SPK-100 — `--prefix` et `--state`.** `scripts/install-serveur.sh` et
  `scripts/dev.sh` prennent des arguments nommés, avec `--help` et refus d'une
  option inconnue, à la place de `SPARKD_PREFIX` et `SPARK_DEV_STATE`.
- **SPK-100 — `SPARKD_NETWORK_BRIDGE` entre dans les tables.** Elle n'était pas
  une option cachée — l'écran d'installation de la Forge l'écrit — mais aucune
  documentation ne la nommait.
- **SPK-99 — le dossier pour un agent dit quoi lire en arrivant.** Le panneau
  d'accueil d'une cellule porte l'instruction d'ouvrir
  `/etc/spark/BRIEFING.md`, mais il ne s'affiche qu'à l'ouverture d'un shell de
  connexion : un agent qui entre par `ssh hôte 'commande'` ne le voit jamais. Le
  texte copié par **Copier pour un LLM** nomme désormais le fichier et donne la
  ligne qui le lit sans shell, composée avec le même rebond validé que les
  commandes d'entrée.
- **SPK-99 — le dossier dit par où une variable entre, et donne la forme du bloc
  à rendre.** Écrire `/etc/spark/env` ou `/run/spark/secrets` depuis la cellule
  ne sert à rien : le plan de contrôle les régénère en entier à chaque écriture,
  et le second vit dans un tmpfs reposé à chaque démarrage. Le dossier demande à
  l'agent de rendre au propriétaire un bloc au format `.env`, à coller dans
  *Environnement → Importer un lot*, et rappelle que le secret se **déclare** à
  l'import — le produit ne le devine pas d'après le nom.
- **SPK-98 — la campagne du catalogue : les 24 familles du dépôt amont, une par
  une, sur la Forge réelle.** Chaque famille publiée par
  `images.linuxcontainers.org` a reçu son entrée au catalogue, son Spark, sa
  cellule démarrée, sa sonde, puis son retrait avec l'image mise en cache. Les
  quatre images `apt` du catalogue s'amorcent intégralement en ~35 s — `sshd`,
  clés, dépôt amont juste, Docker 29.8.0, Compose v5.5.1, et une pile
  `nginx:alpine` qui démarre sous AppArmor et seccomp actifs. Relevé complet,
  doctrines mesurées et défauts trouvés : `docs/JOURNAL.md` du 2026-09-08,
  contrat au `docs/DAT.md` §42.11.
- **SPK-98 — l'amorçage sert par élément, et non plus par tout ou rien.** Cinq
  familles mesurées vivent dans une table de données : `apt`, `apk`, `dnf`,
  `zypper`, `pacman`. Chacune déclare son paquet SSH, sa préparation, sa commande
  d'activation et l'existence ou non d'un dépôt Docker amont. **Alpine, Arch et
  openSUSE deviennent joignables en SSH** avec les clés du registre ; **la
  famille RHEL obtient Docker**, mesuré sur Almalinux 9 avec un `nginx:alpine`
  qui démarre sous AppArmor et seccomp actifs.
- **SPK-98 — le catalogue d'images dit avec quoi chaque famille est compatible.**
  Une colonne « Ce que l'amorçage y pose » annonce la famille et ce qu'elle
  reçoit, avec la raison quand Docker manque. La capacité se décide par
  distribution : Kali, Devuan, Oracle et Amazon Linux n'ont pas de dépôt amont, et
  le produit le dit au lieu de le promettre.
- **SPK-98 — un Spark sans Docker ne montre nulle part Docker.** Ni onglet, ni
  facette — son adresse retombe sur la facette par défaut —, ni ligne de relevé,
  ni option rootless, ni « contexte Docker » dans le panneau d'accueil de la
  cellule ou dans son briefing. Le reste est entier (`SPK-DS-24`).

### Retiré
- **SPK-100 — trois surcharges d'environnement lues, jamais écrites** :
  `SPARK_SSH_CONFIG`, `SPARK_CONSOLE_ANCHORS` et `SPARK_FORGE_INSTALL_STATE`. Ni
  écran, ni fichier, ni script, ni test ne les posait ; les tests déplacent déjà
  ces chemins par paramètre. Le chemin par défaut et le paramètre restent.

### Corrigé
- **SPK-98 — la suite d'une dérivée était recopiée au lieu d'être lue.** Kali
  posait `linux/debian kali-rolling`, un dépôt qui répond sans avoir de
  `Release` : le produit répondait pourtant `supported: true` et échouait à
  `apt-get update`. La suite amont se lit dans `DEBIAN_CODENAME` /
  `UBUNTU_CODENAME`, et à défaut on refuse le **dépôt** — lui seul, la cellule
  gardant SSH, clés, variables et briefing.
- **SPK-98 — `curl` n'était installé qu'en passant**, par l'élément « serveur
  SSH ». Sur une image qui porte déjà un `sshd` actif, l'amorçage rendait
  « Command not found », un refus qui ne nommait ni la commande, ni l'élément, ni
  la cause. Chaque élément installe désormais ce dont il a besoin.
- **SPK-98 — le catalogue contredisait le relevé.** Il lisait le préfixe de
  l'alias et ne connaissait que `debian` et `ubuntu` ; le relevé lit `ID_LIKE`
  dans la cellule. Mint, Kali et Devuan étaient annoncées « non prises en
  charge » alors que l'amorçage les acceptait. Les deux consultent la même table.
- **SPK-98 — le trousseau d'une image Arch n'est pas initialisé**, et
  `archlinux-keyring` ne peut pas se vérifier lui-même. `pacman-key --init` puis
  `--populate` précèdent toute pose.

- **La piste d'un GPU dans un Spark est consignée hors backlog**
  (`docs/EXPLORATION_GPU.md`, étudiée le 2026-09-08 à la demande du responsable).
  Le sujet est laissé **exploratoire et non planifié**, sans identifiant attribué,
  et le document sépare explicitement ce qui est vérifié — les cinq `gputype`
  d'Incus, l'absence de champ MIG dans son API de ressources, la forme du relevé
  `nvidia-smi` faite sur le poste — de ce qui ne l'est pas : **la Forge n'a aucun
  relevé PCI**, et l'empilement des injections NVIDIA n'a pas été essayé. Il
  garde le point dur, qui n'est pas technique : un GPU **ne se contingente pas**.
  Un device `physical` n'est pas exclusif pour un conteneur, la mémoire vidéo n'a
  aucun cgroup, un pool d'une carte est une affectation et non un pool, et le
  nœud de périphérique élargit la surface de noyau partagée du §11 — d'où la
  décision consignée : si le sujet revenait, une carte appartiendrait à un seul
  Spark et s'écrirait comme une **affectation**, jamais comme un quota, sous
  peine de rendre faux le mot « contingenté » du README. MIG, seule vraie
  partition, est hors d'atteinte sur le châssis du §8.1 et n'est de toute façon
  **pas observable par l'API Incus** : le servir demanderait une sonde exécutée
  sur la Forge, donc un second chemin d'accès que le §5.1 n'ouvre pas. Le
  document ne figure ni au DAT, ni au SCHEMA, ni au backlog, et aucun code n'y
  renvoie. Il conserve aussi une piste qui ne dépend pas du GPU : `inventory.py`
  jette en silence tout ce qu'il ne modélise pas, et ce que la Forge porte sans
  que le produit le gère mériterait d'être **nommé**, comme le §27.8 l'a déjà
  tranché pour une topologie non relevée.
- **Coller un `.env` : importer variables et secrets en un geste** (SPK-97,
  `docs/DAT.md` §43.10, `DESIGN_SYSTEM_APP.md` SPK-DS-23, manuel M8) : l'écran ne
  savait poser qu'**une entrée à la fois**, quand le `.env` d'une pile de
  locataire en porte vingt à quarante. Vingt ouvertures de modale ne sont pas une
  lenteur, c'est une raison de ne pas se servir de l'écran — et ce que fait alors
  l'exploitant est prévisible : il écrit le fichier à la main dans la cellule, où
  la réécriture depuis l'état voulu (§43.2) l'effacera **sans prévenir**, puisque
  le produit régénère ces fichiers en entier. L'import n'est donc pas un confort
  de saisie : c'est ce qui garde le registre vrai. Le bouton **Importer un lot**,
  au catalogue de la Forge comme sur la facette d'un Spark, ouvre une zone où l'on
  colle le texte tel quel ; l'analyse est **demandée**, jamais déclenchée à la
  frappe, et le pas de relecture dit ce qui sera **remplacé**, ce qui est
  **refusé** avec son numéro de ligne, et ce qui est **supplanté** par une ligne
  plus bas — la dernière l'emportant, comme dans un shell. L'analyseur est
  l'**inverse exact** de l'encodage du §43.9.7 : une valeur relevée dans
  `/etc/spark/env` et recollée redonne la même valeur, `$`, guillemets, blancs de
  bord et sauts de ligne compris ; les littéraux sont épinglés des deux côtés,
  Forge et console. Trois choses ne sont jamais devinées : un `#` n'ouvre un
  commentaire qu'en **début** de ligne — `p@ss#word` garde sa moitié droite —,
  rien n'est substitué, et une valeur **multiligne** est refusée plutôt que
  tronquée en silence, parce qu'une clé privée coupée ne se voit qu'au démarrage
  de la pile. **Aucune case « Secret » n'est cochée par le produit** : le §43.3 a
  mesuré que la détection par le nom échoue précisément là où elle importe
  (`DATABASE_URL`), et coller quarante lignes aggrave le fait au lieu de le
  changer. Côté Forge, `POST /v1/env/import` et `POST /v1/sparks/{nom}/env/import`
  écrivent le lot dans une **transaction unique** — un import à moitié posé ferait
  démarrer une pile à moitié configurée, ce qui ne se voit pas —, valident **tous**
  les noms avant la première écriture, ne posent qu'**une** question de protection
  (§43.9.5 bis) et ne réécrivent qu'**une fois** les fichiers de chaque cellule.
  Un lot importé au catalogue **ne descend nulle part** de lui-même : le §43.6
  révisé reste entier. L'import n'enlève rien, ne compare rien à un fichier de
  référence, et n'a **pas d'inverse** : un export porterait la valeur des secrets.
- **Redémarrer la Forge depuis la console, et le refus qui compte plus que le
  bouton** (SPK-87, `docs/DAT.md` §51, `DESIGN_SYSTEM_APP.md` SPK-DS-19,
  manuel M4) : après une mise à jour de noyau, la Forge continue de tourner sur
  l'ancien tant qu'elle n'a pas redémarré — mesuré le 2026-09-02, `7.0.0-15` en
  marche pour `7.0.0-30` installé —, et le seul recours était `ssh` à la main.
  Le panneau **Redémarrage** relève d'abord ce que le geste coûterait : le noyau
  qui démarrera, combien de Sparks en marche vont s'arrêter et lesquels — les
  protégés étant nommés, car la protection garde les écritures qui visent un
  Spark, pas l'arrêt de la machine qui les héberge —, et si un redémarrage est
  seulement *nécessaire*, pour ne pas le proposer comme une routine. Le point de
  l'unité n'est pas le bouton mais ce qu'il **refuse** : un redémarrage vers un
  noyau dépourvu de module ZFS laisse le pool indisponible et **tous** les Sparks
  à terre, ce qui ne se voit qu'après. Dans ce cas le geste n'est pas désactivé,
  il est **absent** — l'offrir inviterait à insister sur ce qui ne doit pas avoir
  lieu — et aucune commande n'est envoyée. La confirmation passe par la frappe du
  nom de la Forge, et l'écran annonce d'avance qu'il va perdre le contact plutôt
  que d'afficher des données antérieures comme actuelles. **Le redémarrage réel
  d'une Forge en service n'est pas couvert** : il arrête les Sparks de son
  locataire et demande une instruction explicite.
- **Le compte rootless peut enfin lire ce qu'on pose pour lui, et le panneau
  d'accueil n'est plus enterré** (SPK-94, `docs/DAT.md` §42.2 ter, §44.10,
  `docs/SCHEMA.md` §10 quinquies, manuel M6) : sur un Spark amorcé en rootless,
  Compose tourne sous `spark-docker` et lit `env_file:` **côté client**, alors
  que `/etc/spark` était `0700 root` et ses fichiers `0600 root:root`. Les deux
  lignes `env_file:` que le briefing présente comme obligatoires échouaient donc
  en rootless, quand la même pile fonctionnait en enraciné — un environnement
  posé consciencieusement pour un compte qui ne pouvait pas l'ouvrir. Le relevé
  d'amorçage rend désormais le **UID et le GID** du compte, observés dans la
  cellule et jamais inventés, et seulement quand le démon est réellement
  utilisable ; la migration `015` les garde à côté du mode ; les fichiers
  d'environnement et le briefing deviennent `root:spark-docker 0640` (dossiers
  `0750`) en rootless — le fichier de confort `/etc/profile.d/spark-env.sh` avec
  eux, le dossier système `/etc/profile.d` sans lui —, et restent `0600 root` en
  enraciné. L'ouverture passe par une commande et non par l'écriture de fichier :
  l'API d'Incus crée un dossier, elle ne le modifie pas, si bien qu'un
  `/etc/spark` déjà posé aurait gardé ses droits quel que soit l'en-tête envoyé. Le groupe `docker` a
  été **écarté** au profit du groupe primaire du compte : le premier est l'ACL du
  démon enraciné, donc équivalent-root, et l'employer ici aurait repris d'une
  main les privilèges que le mode rootless retire. Un amorçage rootless réussi
  **reprojette** ces fichiers en sortant, puisqu'il vient de créer le compte dont
  ils dépendent. Enfin, le bandeau « Welcome to Ubuntu… » — qui vient des scripts
  `/etc/update-motd.d/` exécutés **avant** `/etc/motd` — est désactivé par
  l'amorçage : les trois lignes qui renvoient au briefing arrivaient sous une
  dizaine de lignes de documentation de la distribution, ce qui explique qu'un
  agent qui atterrit ne comprenne pas qu'il doit le lire. Le motd devient
  impératif au lieu de descriptif. La ligne rendue au compte rendu nomme le
  **panneau du produit** et non le bandeau retiré : les cinq éléments emploient
  `present` pour « c'est bon », et l'inverse aurait produit la seule ligne où
  « absent » est le succès — l'écran aurait affiché « absent » à côté
  d'« installé ».
- **Une seconde porte sur les Sparks rootless** (SPK-95, `docs/DAT.md` §37.4.9,
  §42.2 quater, `DESIGN_SYSTEM_APP.md` SPK-DS-21, manuel M6) : entrer en
  `spark-docker` **au lieu** de root a été refusé — le briefing est `0600 root`,
  le dépannage donne un shell root, et un amorçage à moitié raté est justement le
  moment où il faut root. Mais un agent dont le travail est de faire tourner la
  pile n'a rien à faire en root. Les clés sont donc écrites sur les **deux**
  comptes quand le relevé dit `rootless`, chacun avec son propriétaire ; le
  terminal intégré **propose** le compte, root présélectionné, et le sélecteur
  disparaît là où il n'y a rien à choisir ; le sondage `sshd` sonde le compte
  qu'on va employer au lieu de `root@` en dur, sans quoi il concluait « répond »
  depuis la clé de root avant d'échouer sur l'autre ; le relevé d'amorçage juge
  les **deux** portes, une seconde porte vide ou périmée étant un défaut et non un
  « clés conformes » ; et l'audit du terminal nomme le compte, sans quoi le
  journal ne distinguerait plus une session administrative d'une session
  applicative — à l'ouverture comme à la fermeture, mais pas sur le chemin de
  dépannage, dont le message nomme déjà l'exécution en root. Le manuel M6 donne
  désormais `ssh spark-docker@…` comme voie simple, la voie longue en `runuser`
  restant valable pour une session déjà ouverte en root.
- **Le dépôt d'images se lit en direct, et le catalogue se coche** (SPK-92,
  `docs/DAT.md` §33.6, §33.7, §33.3 corrigé, `DESIGN_SYSTEM.md` §6.28, manuel
  M5) : la liste des images déployables était **quatre références écrites en
  dur**, devant un dépôt qui en publie 296. Pour en ajouter une cinquième, il
  fallait taper sa référence de mémoire — la forme la plus faible du geste
  explicite, puisqu'elle accepte `images:debian/31`, écrit une ligne morte, et
  n'apprend l'erreur qu'au relevé suivant. **Forge → Images** porte désormais
  *Ajouter depuis le dépôt* : la fenêtre interroge le dépôt à cet instant, rend
  ses 229 alias en **59 lignes** groupées famille → version, variantes en second
  niveau, et l'on coche. Cocher ne peut produire qu'une référence publiée : la
  faute de frappe disparaît par construction. L'entrée naît **vérifiée**, mais
  l'état vient de la reconfirmation que `sparkd` fait lui-même — croire le
  navigateur serait le succès simulé que le produit refuse partout ailleurs —,
  et l'ajout se fait en **lot**, parce que la preuve est commune. Le double pas
  « ajouter puis relever » disparaît : l'image est choisissable aussitôt.
  La **saisie libre demeure**, en repli d'un dépôt muet et comme seule voie vers
  un alias plus récent que la lecture ; elle naît toujours non relevée. Chaque
  ligne du catalogue porte enfin son **retrait**, confirmé dans le flux et refusé
  dans deux cas : l'entrée par défaut, et une image qu'un Spark emploie — le
  refus **nomme** alors les Sparks. Le groupement a demandé trois mesures
  successives, car les données réelles portent quatre doublons qu'un jeu d'essai
  naïf ne reproduit pas : la variante par défaut redit sa base, le nom de code
  redit le numéro, une variante peut être composée, et une variante peut pendre
  sous une autre. Propriété tenue et vérifiée sur le dépôt réel : **229 alias
  publiés, 229 atteignables** — aucun ne disparaît, les doublons deviennent des
  synonymes cherchables. Aucune migration : le registre portait déjà tout.
- **Une mesure non nulle ne s'écrit plus « zéro », et chaque courbe porte son
  échelle** (SPK-93, `DESIGN_SYSTEM.md` §14.6, `DESIGN_SYSTEM_APP.md`
  SPK-DS-20) : signalé par le responsable sur une Forge réelle — une courbe
  montrait des pics francs, et le curseur posé **sur un pic** lisait
  `0,00 CPU`. La mesure existait ; `formatCpu` l'écrasait à deux décimales, et
  `formatBps` arrondissait `180 bit/s` à `0 kbit/s`. Une cellule presque au
  repos consomme quelques **millièmes** de CPU : deux décimales y affirment un
  zéro que personne n'a mesuré. Les formateurs gagnent désormais des décimales
  ou descendent d'unité plutôt que d'arrondir vers un chiffre qui dit autre
  chose ; la précision fixe reste la règle partout où elle ne ment pas.

  Faute d'échelle, rien ne permettait de trancher entre « la mesure est nulle »
  et « l'écriture l'a écrasée ». Chaque courbe porte maintenant sa graduation —
  sommet et zéro, séparés d'un trait médian —, et le **sommet est un palier** :
  calée sur la mesure la plus haute, l'échelle changeait à chaque
  rafraîchissement et la courbe se déformait toutes les quinze secondes sans
  qu'aucune consommation n'ait bougé.

  Deux causes trouvées en cherchant celle-là. Le **doublon** modélisait huit
  Sparks tous chargés, quand un parc réel est majoritairement au repos : la
  cellule presque inactive — celle qui met l'écriture à l'épreuve — n'était
  atteignable par **aucun parcours**. Et un Spark en **cœurs dédiés** n'avait
  aucune référence CPU : le registre interdit `cpu_reservation` dans ce mode, et
  le produit ne lisait qu'elle ; sa courbe flottait sans rien à quoi se
  comparer.
- **Supervision continue : la Forge relève l'usage en continu, et le trace**
  (SPK-93, `docs/DAT.md` §52, `docs/SCHEMA.md` §10 sexies,
  `DESIGN_SYSTEM_APP.md` SPK-DS-20) : le produit rendait l'usage d'un Spark **à
  l'instant où on le demande**, et rien d'autre — une console fermée ne mesurait
  rien. Un **historien** vit désormais dans `sparkd` : un relevé de tous les
  Sparks toutes les 15 secondes, conservé 7 jours, purgé au même tic. Deux
  écrans le rendent : **Forge → Supervision** — la somme des Sparks, plus une
  ligne par Spark — et la facette **Mesures** d'un Spark, comparée à **ses**
  quotas. Quatre ressources, cinq périodes de 15 minutes à 7 jours, la période
  retenue dans l'adresse.

  Ce que l'unité tranche, et qui ne se voit pas à l'écran : l'historien ne
  partage pas le traqueur de taux de `/usage` — deux consommateurs d'un même
  compteur calculeraient chacun leur taux sur la fenêtre de l'autre, et les
  deux seraient faux sans que rien ne le signale ; une ligne est écrite même
  pour un Spark **arrêté**, sans quoi « il ne tournait pas » et « personne n'a
  relevé » feraient le même trou ; un seau sans mesure rend `null`, jamais `0`,
  et **la courbe ne relie pas** les deux points qui l'encadrent.

  Trois défauts que **seule la vérification visuelle** a montrés, et qu'aucune
  preuve de rendu ne pouvait attraper : le tableau de données masqué pour les
  lecteurs d'écran ne masquait **rien** — `height` n'est qu'un minimum sur une
  `<table>`, et la page atteignait **10 556 px** de haut ; la ligne de référence
  mise à l'échelle **écrasait la courbe au ras du sol** dès qu'elle la dépassait
  d'un facteur 4 — deux des quatre graphiques ne montraient plus rien ; et
  l'état vide nommait sa situation **deux fois** par carte. Un quatrième est
  venu de l'E2E : changer de période allumait le nouveau libellé **au-dessus des
  données de l'ancienne**.

  Le pilote factice fait désormais **avancer** ses compteurs, depuis une origine
  fixe : ils étaient constants, ce qui rendait inéprouvables le
  ré-échantillonnage, la distinction du burst et la mise à l'échelle d'un axe.
  Son disque **dérive** au lieu de croître sans fin — mesuré : une croissance
  monotone portait l'occupation à `93 Gio` sous un quota de `10 Gio`.

  **Non vérifié sur une Forge réelle** : le coût des écritures sous charge et le
  temps de réponse des deux routes sur une base pleine à sept jours restent un
  calcul (§52.12), pas une mesure.
- **Spécification de la supervision continue** (SPK-93, `docs/DAT.md` §52,
  `docs/SCHEMA.md` §10 sexies, `DESIGN_SYSTEM_APP.md` SPK-DS-20) : le produit
  rendait l'usage d'un Spark **à l'instant où on le demande** et rien d'autre —
  aucune table, aucun relevé de fond, aucune courbe. Le contrat d'un **historien
  persisté dans la Forge** est écrit et committé avant tout code : un tic toutes
  les 15 secondes, sept jours conservés, une ligne par Spark et par tic, purge
  comprise. Ce qu'il tranche et qui n'était pas dans la demande : l'historien ne
  partage pas le traqueur de taux de `/usage` — deux consommateurs d'un même
  compteur calculeraient chacun leur taux sur la fenêtre de l'autre, et les deux
  seraient faux ; une ligne est écrite même pour un Spark **arrêté**, sans quoi
  « ce Spark ne tournait pas » et « personne ne relevait » feraient le même trou
  dans la même courbe ; un seau sans mesure rend `null`, jamais `0`, et la courbe
  ne relie pas les deux points qui l'encadrent. Aucun code n'est encore livré :
  les écrans de supervision n'existent pas.
- **Le retour arrière de `sparkd` rétablit AUSSI le registre, et annonce sa date**
  (SPK-91, `docs/DAT.md` §40.7) : « Revenir à la build précédente » ne régressait
  que le binaire. Quand la mise à jour avait migré le registre, l'ancienne build
  **refusait de le servir** — mesuré — et le geste laissait le plan de contrôle
  arrêté : un bouton qui casse l'outil au lieu de le rétablir. Chaque mise à jour
  **sauvegarde désormais le registre avant de muter**, et s'arrête si elle ne le
  peut pas — on ne mute pas ce qu'on ne sait pas rendre. Le retour arrière arrête
  `sparkd`, restaure cette sauvegarde, puis réinstalle la build précédente, dans
  cet ordre. La confirmation **nomme la date rétablie** et énumère ce qui sera
  perdu : Sparks déclarés, quotas, routes, ports, clés, environnement, journal
  d'audit. Elle dit aussi ce qui n'est **pas** concerné — les cellules continuent
  de tourner, et les instantanés d'un Spark ne sont pas touchés. Sans sauvegarde
  — une mise à jour conduite par une console antérieure —, l'écran ne maquille
  rien : il annonce qu'il ne rétablira que le code. La sauvegarde est prise par
  la build **en place**, celle qu'on remplace : la recette n'emploie donc que ce
  que les versions antérieures offrent déjà, et lit le chemin du fichier à sa
  forme. La première écriture réclamait un drapeau que seule la build cible
  connaissait — aucune Forge n'aurait pu franchir cette version (mesuré le
  2026-09-07, corrigé le même jour).
- **Une recette de site web pose AUSSI sa route** (SPK-88, `docs/DAT.md`
  §38.6.4 bis) : elle ne l'avait jamais fait — le §38.6.1 la définissait comme un
  jeu d'enregistrements. C'était trop étroit : la recette se lance depuis les
  **routes** d'un Spark, écrit une adresse qui désigne la Forge, et sans route la
  Forge répond une erreur pour ce nom. `site-web` gagne donc un paramètre
  **port** et déclare les routes du domaine et de son `www`. **La route part
  avant le DNS** : l'ordre choisit le mode de panne — un DNS posé sans route
  laisse un nom qui pointe vers une Forge qui ne le sert pas, quand une route
  sans DNS ne se voit pas. Une route déjà là vers le même Spark n'est pas un
  refus mais un état atteint ; vers un autre Spark, le refus le **nomme**.
- **Le port d'une route se corrige, sans la refaire** (SPK-89, `docs/DAT.md`
  §18.3 ter) : une route n'avait que deux gestes, la déclarer et la retirer.
  Corriger un port supposait de retirer puis redéclarer — donc de couper le
  service entre les deux, et de perdre l'identifiant de la route, sa place au
  journal et la trace de ce qu'elle avait dépassé. Un port n'est pas une
  identité : ce qui identifie une route est son **domaine**. Le port et le TLS
  se corrigent depuis la facette « Routes » ; le domaine et le Spark, non — les
  changer n'est pas une correction. Le journal porte l'**ancienne** et la
  nouvelle valeur, et la route redevient « non appliquée » le temps que le proxy
  reprenne la configuration.
- **Après une affectation, l'écran ouvre les routes du Spark** (SPK-83 révisé,
  `docs/DAT.md` §38.8.5 bis) : la route vient d'être posée, et sa place est dans
  la facette qui la porte — avec ses voisines, son état d'application et son état
  DNS. Rester sur l'inventaire obligeait à aller la vérifier ailleurs.
- **Un Spark donne son dossier de déploiement, à coller à un agent** (SPK-85,
  `docs/DAT.md` §44.9) : la fenêtre d'un Spark porte une section *Dossier pour un
  agent* et un bouton qui en copie le texte. Il décrit la cellule telle que le
  plan de contrôle la connaît — quotas et leur sémantique, distribution, suite et
  architecture relevées, versions d'`openssh-server`, `docker-ce` et du greffon
  Compose, mode Docker et socket, routes d'ingress avec le port qu'elles visent,
  ports publiés, noms des variables et des secrets, chemins d'injection et pièges
  connus. Il porte la **commande SSH complète, rebond compris** — `ssh -J
  <forge> root@<adresse privée>` —, composée par le runtime à partir de la cible
  que la console tient de son inventaire : le plan de contrôle ne la connaît pas,
  et une cible qui n'est pas un `[compte@]hôte[:port]` ne produit aucune commande
  plutôt qu'une ligne piégée. **Aucune valeur de secret n'y figure**, et le
  texte le dit avant qu'on le copie. C'est le briefing du SPK-60, servi à l'autre
  bout du câble : le fichier de la cellule est en `0600`, donc illisible au moment
  précis où l'on prépare le déploiement.
- **Une entrée DNS trouvée s'affecte à un Spark, depuis l'inventaire** (SPK-83,
  `docs/DAT.md` §38.8.5 bis) : une entrée qu'aucune route ne sert est le plus
  souvent un **geste laissé à moitié** — le DNS est posé, la route ne l'est pas.
  N'offrir que le retrait, c'était offrir la destruction là où l'exploitant
  voulait terminer son geste. Chaque entrée sans route porte désormais **deux**
  issues, sans hiérarchie : l'affecter à un Spark, ou la retirer. **Affecter
  n'écrit rien dans la zone** — l'enregistrement pointe déjà vers la Forge — et
  l'écran le dit. La déclaration passe par la même route que l'écran d'un Spark ;
  un domaine déjà routé, un Spark protégé ou un domaine hors bornes sont refusés
  par le serveur, et c'est ce refus réel qui s'affiche.
- **La Forge dit ce qui pointe vers elle, et laisse nettoyer ce qui s'est perdu**
  (SPK-77, `docs/DAT.md` §38.8) : une section `Forge → DNS` relève dans les zones
  du compte les seuls enregistrements `A`/`AAAA` dont la valeur est **exactement**
  l'adresse publique de la Forge, et rapproche chaque nom des routes déclarées.
  Deux verdicts : *servi*, avec le Spark et la route nommés ; ou *aucune route ne
  le sert* — jamais « inutile », parce que le produit ignore si le nom est servi
  autrement sur la Forge. Ces derniers peuvent être désignés puis retirés ; la
  confirmation **énumère** ce qui va partir, et la Forge revérifie les conditions
  au moment du retrait. Tout le reste des zones — messagerie, vérifications,
  services tiers — reste hors périmètre et n'est jamais touché.
- **Une écriture DNS se vérifie, et l'état DNS d'une route se voit** (SPK-78,
  `docs/DAT.md` §38.9) : le compte rendu d'une recette porte une action
  « Vérifier dans le DNS » qui **relit la zone** et rend, ligne par ligne,
  *conforme*, *différent* — en nommant la valeur trouvée — ou *absent*. La
  facette « Routes » d'un Spark affiche pour chaque route l'état relevé chez le
  fournisseur : *DNS ici*, *DNS → autre adresse*, *aucun enregistrement*, ou
  *zone hors du compte*. Le produit ne persiste toujours aucun compte rendu : un
  souvenir vieillirait sans le dire, alors qu'une relecture, non.
- **L'adresse publique d'une Forge peut être déclarée** (`publicAddress`,
  `docs/DAT.md` §22.4.1) : elle ne se déduit pas toujours du transport — un alias
  SSH la cache dans le `ssh_config`, une Forge locale est atteinte par une boucle
  locale. Ce champ facultatif lève cette limite ; une boucle locale y est refusée.
- **La piste d'un serveur MCP sur un Spark est consignée hors backlog**
  (`docs/EXPLORATION_MCP.md`, arbitrage du responsable du 2026-09-02). Le sujet a
  été étudié puis laissé **exploratoire et non planifié** : le document garde le
  besoin, les décisions prises — un démon distinct et non un module de `sparkd`,
  aucune écriture accordée par défaut, le DNS laissé aux mains d'un humain, le
  refus de restaurer sans point de retour — et les raisons de chacune, pour que la
  réflexion ne soit pas à refaire. Il ne figure ni au DAT, ni au SCHEMA, ni au
  backlog, et aucun code n'y renvoie. Il conserve aussi une piste qui ne dépend
  pas de MCP : authentifier les routes de `sparkd` par une signature SSHSIG
  vérifiée contre `allowed_signers`, et le risque de verrouillage qu'elle porte.
### Modifié
- **Le produit s'autorise UNE suppression DNS, et une seule** (`docs/DAT.md`
  §38.2 révisé, §38.8.3) : la règle « ne supprime jamais un enregistrement qu'il
  n'a pas posé » était inapplicable — le produit ne tient aucun registre de ses
  écritures, et un `A` posé par lui est en tout point identique à un `A` posé à
  la main. Elle est remplacée par quatre conditions, dont trois sont
  **reconstatées par le serveur** avant chaque retrait : le type, la valeur, et
  l'absence de route qui serve le nom.
- **Une Forge exige deux disques : le pool sur fichier est retiré** (SPK-28,
  SPK-68, `docs/DAT.md` §8.5 révisé, arbitrage du responsable du 2026-09-02). Il
  n'y a plus qu'une disposition de stockage : un miroir ZFS natif sur deux
  supports portés par deux disques physiques distincts, ou un pool ZFS existant
  qu'on réutilise. La disposition sur fichier n'apportait pas la protection
  contre la corruption silencieuse — le miroir y restait géré par `md`, qui
  ignore laquelle des deux copies est la bonne —, n'a jamais été exécutée sur une
  Forge réelle, et portait la plus grande part de la surface d'installation :
  taille, réserve, revalidation d'espace, confirmation recopiée, deux codes de
  refus propres. La présenter à côté du miroir natif laissait croire à deux
  moyens d'obtenir la même chose.
- **Conséquence assumée du point précédent, écrite comme règle d'éligibilité** :
  une machine à disque unique entièrement alloué à `/`, ou n'offrant qu'un seul
  support libre, n'est pas une Forge installable. Le diagnostic le nomme et
  désigne le geste qui le lève — commander la machine partitionnée, ou lui
  ajouter un disque — au lieu de basculer vers un repli. `SPARK_POOL_SOURCE`
  devient obligatoire dans `scripts/creer-pool.sh`. Une Forge déjà installée sur
  fichier continue de fonctionner ; le préflight la relève en avertissement et
  l'assistant n'en reproduira pas.
- **Le zpool est reconnu même quand Incus l'ignore** (SPK-68, `docs/DAT.md`
  §50.3) : mesuré le 2026-09-02, le pool Incus et le zpool sont deux objets
  distincts, le premier ne portant qu'un `zfs.pool_name` qui référence le
  second. Une machine dont l'OS a été réinstallé en conservant ses disques de
  données a donc son pool intact et invisible pour la console, qui proposait
  d'écrire sur des supports portant déjà le pool. Le relevé lit désormais les
  zpools importés et importables ; trois constats, trois gestes non destructifs :
  réutiliser, déclarer le pool Incus sur un zpool importé, ou importer le zpool
  puis le déclarer.
- **Les curseurs CPU avancent par quarts de CPU** (`docs/DESIGN_SYSTEM_APP.md`
  SPK-DS-07) : la réservation et le plafond se règlent désormais par pas de
  **0,25 CPU**, avec 0,25 CPU pour borne basse, au lieu de 0,05 CPU. Décision du
  responsable : 0,25 CPU est la plus petite part que le produit partage, et les
  quatre crans intermédiaires ne correspondaient à aucune part demandée. Sur un
  pool de 4 CPU, le curseur passe de 80 crans à 16. Ce n'est pas une limite de la
  machine — `sparkd` sait poser plus fin (`docs/DAT.md` §7.2 bis) — mais une
  grille de produit. Les parts du seed, 0,25 et 0,50 CPU, restent atteignables au
  curseur ; une valeur déjà posée hors grille continue de se rendre en saisie.

### Modifié
- **Le dossier de déploiement d'un Spark porte enfin sa distribution et son
  architecture sur la Forge de test** (SPK-85, OP-15) : la migration `013`
  n'était pas déployée, et le dossier disait « système non relevé » pour tous les
  Sparks. La Forge exécute désormais la version de schéma 015 ; relu sur elle, le
  dossier de son Spark en service porte « Distribution : ubuntu resolute » et
  « Architecture : x86_64 ».

### Corrigé
- **La capture du catalogue d'environnement montrait le jeu résolu d'un Spark**
  (SPK-64, `docs/DAT.md` §43.6, trouvé et corrigé le 2026-09-08) : le faux
  `sparkd` du harnais de captures choisissait sa réponse sur `url.includes(
  '/v1/env?')`, condition jamais vraie — l'hôte console reconstruit l'URL avant
  de relayer et ne recopie pas `server`, seul paramètre de cette route. L'écran
  *Catalogue d'environnement* était donc illustré par des entrées de Spark, sans
  celle que la fixture déclare « ne descend nulle part » à dessein, et toutes ses
  lignes portaient cet état. La route se reconnaît désormais à son **chemin**.
  Les deux illustrations concernées montrent maintenant ce qu'elles existent pour
  prouver : les trois états de portée d'une entrée, et les cases du catalogue
  avec leur état réel sur un Spark.
- **Le terminal ouvert en `spark-docker` expliquait sa mort avec la clé de
  root** (SPK-95, `docs/DAT.md` §37.4.9) : sur un Spark rootless dont la seconde
  porte est absente, la session s'ouvrait, mourait aussitôt, et l'écran
  répondait « Le serveur SSH de ce Spark répond … Rouvrir devrait marcher ».
  Mesuré le 2026-09-08 sur la Forge de test : ce verdict était exact — pour
  root. Le §37.4.9 exigeait déjà que la sonde emprunte la porte employée, et la
  sonde acceptait déjà un compte ; c'est la route de diagnostic qui ne le lui
  passait pas et l'écran qui ne l'envoyait pas. Le compte voyage désormais dans
  la question **et** dans la réponse, et la mesure porte sur la porte de la
  session qui vient de mourir. Un verdict pris sur une autre porte est pire que
  l'absence de verdict : il envoie chercher ailleurs.
- **Un refus de clé sur la seconde porte renvoyait vers un onglet qui ne peut
  rien** (SPK-95, `docs/DAT.md` §37.4.9, §42.2 ter) : l'écran proposait de
  réaccorder la clé depuis l'onglet Clés. Or la porte `spark-docker` est posée
  par l'**amorçage** : sur un Spark amorcé avant qu'elle n'existe, le relevé ne
  porte ni uid ni gid, la pose des clés ne l'écrit donc pas, et aucun ajout de
  clé ne la crée. Le message nomme maintenant l'amorçage, rappelle que root
  reste joignable, et laisse au refus sur root son propre geste — les deux
  mesures rendent le même motif, seule la porte les distingue.
- **Un poste sans agent SSH recevait l'échec générique au lieu de la phrase
  utile** (SPK-40, `docs/DAT.md` §36.10.9, §14.7) : la console traduit l'échec
  d'`ssh-keygen` pour ne pas remonter un jeton technique à l'écran, et sa table
  ne connaissait qu'une des deux tournures qu'OpenSSH emploie pour le même cas —
  ni agent, ni fichier privé. Mesuré le 2026-08-21 : « Load key "…" : No such
  file or directory ». Mesuré le 2026-09-08 sur une version plus récente : « No
  private key found for public key "…" ». La seconde n'étant pas reconnue,
  l'exploitant lisait un échec sans cause au lieu de « aucun agent ne détient
  cette clé » — la seule phrase qui dise quoi faire. La reconnaissance reste une
  **liste de tournures mesurées**, jamais une heuristique : un motif inconnu
  demeure un échec générique, sans quoi on rangerait dans « agent muet » des
  pannes qui n'ont rien à voir.
- **`make manuel` détruisait cinq illustrations qu'il ne savait plus produire**
  (`docs/DAT.md` §30.1, arbitré le 2026-09-08) : le harnais vidait le dossier des
  images puis en reproduisait 25 sur les 30 que le manuel cite. Lancer la cible
  cassait donc le manuel, et personne ne pouvait plus s'en servir. Deux des cinq
  sont **récupérées** — l'identité d'un Spark et le widget d'inventaire, tous
  deux atteignables depuis la pile de développement. Les trois autres montrent
  une mise à jour distante réussie, que la pile ne peut atteindre sans doubler
  d'un coup l'exécuteur SSH, la vérification qui suit et la sonde de schéma : le
  harnais les **nomme** et les **épargne** au lieu de les effacer. `make manuel`
  rend 27 illustrations, code 0, et le manuel reste complet.
- **Le doublon Incus annonçait un disque de 10 Gio pour toute cellule** (SPK-57,
  `docs/DAT.md` §12.1.3, §49.3 — arbitré le 2026-09-08) : il rendait une taille
  constante et une occupation tirée du seul nom, de 300 à 1200 Mio. La taille
  contredisait donc le manifeste que le produit venait de poser, et surtout le
  refus de rétrécissement du §49.3 était devenu **inatteignable depuis l'écran** —
  le curseur descend à 1 Gio, et aucune cellule en marche du seed n'occupait
  autant. Le produit n'était pas en cause : sur une Forge réelle une cellule
  occupe plusieurs gibioctets. C'est sa démonstrabilité qui était perdue, et un
  refus qu'on ne peut plus provoquer cesse d'être éprouvé. Le doublon retient
  désormais les `devices` que le produit lui passe, rend la taille du device
  `root`, et en occupe une **part stable** de 12 à 45 %. Une grande cellule
  occupe plus qu'une petite, et jamais plus qu'elle n'a.
- **Deux parcours E2E dépendaient de l'état laissé par un autre, et un
  troisième lisait un écran en transit** (`docs/DAT.md` §29, §29.2) : le
  parcours du Spark arrêté ouvrait `orphelin`, qu'un parcours antérieur
  **supprime** — la dépendance avait été déplacée de `boutique`, que celui du
  rootless démarre, sans être levée. Il crée désormais sa propre cellule, attend
  un tic réel de l'historien plutôt qu'un délai, et la supprime en sortant. Les
  deux autres attendaient un signal **déjà vrai** — la disparition d'un bloc de
  journaux, la présence d'une ligne de route — puis vérifiaient l'écran avant que
  la réponse ne soit arrivée : ils gagnaient la course joués seuls et la
  perdaient en campagne. Ils attendent maintenant l'issue.
- **Deux modales proposaient d'engager une écriture qu'aucune saisie ne pouvait
  composer** (`docs/DESIGN_SYSTEM.md` §6.27, arbitré le 2026-09-08 · §6.13) :
  dans « Pointer le domaine », lorsqu'aucun jeton DNS n'est posé, que le
  fournisseur a refusé ou que le compte ne porte aucune zone, la modale
  n'affichait plus aucun champ — mais son bouton « Poser l'enregistrement »
  restait présent et actionnable. L'appuyer envoyait une requête sans zone ni
  adresse, que le serveur refusait ; ce refus n'apprenait rien, puisqu'il redisait
  ce que l'écran affichait déjà. Même chose pour « Écrire la recette » sans zone,
  où la modale garde pourtant ses champs : le critère n'est pas « le corps est-il
  vide ? » mais **« une écriture est-elle composable ? »**. Le composant partagé
  accepte désormais `engagement: null` — le point d'engagement n'est alors pas
  rendu du tout, et le bouton restant dit « Fermer », puisqu'il n'y a rien à
  annuler. Ce n'est pas le §9.9, qui garde visible et désactivée une action *qui
  existe* : ici l'action n'a pas d'objet. Défaut présent depuis SPK-47.
- **Un parcours de refus de quota ne pouvait plus s'exécuter** (SPK-59,
  `docs/DAT.md` §6.9 bis) : « un quota REFUSÉ reste dans la modale » remplissait
  `#quota-memory` avec `page.fill`, qui rend « Malformed value » sur un
  `input[type=range]` — ce que la mémoire est devenue quand les quotas sont
  passés au curseur. La borne haute se prend désormais au clavier, comme
  ailleurs dans le harnais. Trouvé en jouant la campagne complète, ce que rien
  ne faisait plus ; les deux autres parcours qu'elle a révélés rouges demandent
  un arbitrage et sont consignés au rapport d'incohérences.
- **Une preuve d'admission dépendait de la RAM du développeur** (SPK-05, SPK-57,
  `docs/DAT.md` §49.1) : `test_agrandir_est_ADMIS…` comparait deux chemins sur
  des chiffres écrits en dur — 6 Gio pris, 7 Gio refusés à la création puis
  admis au redimensionnement. Or la mémoire du relevé ne vient pas du doublon
  Incus mais de `/proc/meminfo` de la machine qui exécute les tests, et c'est
  délibéré : le total d'Incus est la RAM physique, pas ce que le noyau peut
  allouer. La preuve passait donc sur le poste où elle a été écrite et tombait
  ailleurs — mesuré sur une machine plus grande, où la création « refusée »
  était admise. Les chiffres sont désormais **dérivés de la Forge** et la mise
  en scène est vérifiée avant d'être éprouvée. La suite serveur repasse à
  1222 preuves, zéro échec.
- **`make captures` n'allait plus jusqu'au bout** (SPK-93, CLAUDE.md §16) :
  l'outil qui produit les captures d'interface mourait en chemin, et depuis
  assez longtemps pour que les vues de supervision n'aient jamais existé.
  Quatre défauts en file, chacun masquant le suivant. Le harnais ouvrait une
  fiche de Spark **par son URL** au lieu de passer par la liste — ce que le §16
  interdit, et ce qui laissait la console sans inventaire en mémoire, donc le
  widget de sessions vide et le script bloqué. Il remplissait un `input[type=range]`
  avec `page.fill`, qui rend « Malformed value » depuis que les quotas sont des
  curseurs. Sa branche d'interception `/metrics` était **masquée** par
  `/v1/forge`, testée avant elle et que le chemin contient : la supervision
  recevait la fiche des pools et affichait un écran vide sur un doublon pourtant
  plein. Enfin **treize numéros de capture étaient employés deux fois**, si bien
  que le bloc exécuté en dernier écrasait l'autre en silence. Le script rend
  désormais 109 captures, console vierge.
- **La phase de sauvegarde n'apparaissait pas dans les phases d'une mise à jour**
  (SPK-91, `docs/DAT.md` §40.7.1) : la recette émet son jalon `backup` avant
  toute mutation, et un échec de sauvegarde sort sans rien installer — mais
  l'écran commençait sa liste au **Paquet**. Une sauvegarde en échec affichait
  donc sept phases « à faire », exactes et muettes sur celle qui avait cédé ; le
  message disait bien la cause, mais l'exploitant lit d'abord la liste. La
  sauvegarde ouvre désormais la liste, comme dans la recette, et c'est elle qui
  s'annonce « en cours » au démarrage plutôt que le paquet, qui n'a pas encore
  commencé. Trouvé en observant l'écran de la **première mise à jour distante
  réelle**, jouée le même jour sur la Forge de test.
- **Le compte rendu d'une recette annonçait « 0 en échec » au-dessus d'une route
  refusée** (SPK-88, `docs/DAT.md` §38.6.4 ter, `DESIGN_SYSTEM.md` §1.3) : le
  total du titre ne comptait que les enregistrements DNS. Une recette dont une
  route est refusée — parce qu'un autre Spark tient déjà le domaine — et dont les
  deux enregistrements passent affichait donc « 2 écrit(s), 0 en échec » juste
  au-dessus d'une ligne rouge « refusée ». Le bloc était bien présenté en
  avertissement, mais son titre démentait la liste qu'il surmonte, et c'est le
  titre qu'on lit. Le total compte désormais les **deux familles**, routes
  comprises. Trouvé en observant la capture du parcours de refus partiel, lui-même
  écrit ce jour : la DoD l'exigeait depuis l'ouverture de l'unité, et il manquait.
- **La seconde porte ne s'ouvrait jamais : `sshd` ne pouvait pas lire la clé
  qu'on posait pour lui** (SPK-95, `docs/DAT.md` §42.2 quater, contrat de
  déploiement OP-18) — trouvé par la **mesure** sur la Forge de test, sur une
  cellule Ubuntu 24.04 réellement amorcée en rootless. Entrer en `spark-docker`
  rendait « Permission denied (publickey) », sans autre explication côté client ;
  le journal de `sshd` dans la cellule nommait la cause : *Could not open user
  'spark-docker' authorized keys … : Permission denied*. Ce n'était pas
  `StrictModes`, que la spécification incriminait d'avance, mais le défaut du
  §42.2 ter sur un chemin qu'il ne couvrait pas — `push_file` force
  `uid 0, gid 0`, donc `/home/spark-docker/.ssh` arrivait `0700 root:root` et son
  `authorized_keys` `0600 root:root`, alors que `sshd` lit ce fichier **après**
  avoir pris les droits du compte visé. La porte n'était donc ouverte à personne
  depuis qu'elle existe, et aucune preuve ne pouvait le voir : le doublon
  n'exécute pas de `sshd`. Les deux chemins passent désormais
  `root:spark-docker 0750/0640` — root **garde la propriété**, sans quoi le
  compte de service pourrait se réécrire ses propres accès et ne serait plus un
  compte à moindre privilège. L'ouverture vit dans `_apply_keys`, au plus près de
  l'écriture, et non au seul amorçage : le §17.1 régénère ce fichier en entier à
  chaque ajout et à chaque retrait de clé, si bien qu'ouvrir ailleurs aurait donné
  une porte qui se referme au premier changement, sans geste apparent. L'amorçage
  la rejoue en sortant, une fois l'identité du compte connue. **Un Spark rootless
  déjà amorcé garde sa porte fermée jusqu'à un nouvel amorçage**, geste sans
  interruption de service que l'OP-18 décrit.
- **Supprimer un Spark en marche fonctionne enfin, et un refus d'Incus se lit**
  (SPK-90, `docs/DAT.md` §5.3, §5.4) : signalé sur la Forge de démonstration, la
  suppression rendait « Client error '400 Bad Request' » suivi d'un lien vers
  MDN. Incus disait en réalité **« Instance is running »** : le pilote envoyait
  un `DELETE` sans arrêter la cellule — donc supprimer un Spark démarré échouait
  toujours, ce qui est le cas ordinaire — et ses trois transports formataient
  l'exception HTTP au lieu de lire la cause écrite dans le corps de la réponse.
  La suppression arrête désormais la cellule d'abord, et **tout** refus d'Incus
  arrive avec les mots d'Incus. Un `404` reste une absence rapportée, pas une
  panne.
- **Une suppression ratée ne bloque plus le Spark dans « error »** (SPK-90,
  `docs/DAT.md` §5.5) : après l'échec, reprendre le Spark rendait
  `POST /1.0/instances : Instance « … » already exists` — le produit tentait de
  **recréer** la cellule qu'il venait d'échouer à supprimer. La règle existait
  pourtant, écrite dans le code : « une opération transitoire qui échoue mène à
  `error`, **sauf la suppression** ». Elle n'avait jamais été implémentée, et
  depuis `error` la table des transitions fait de « reprendre » une création. Le
  Spark revient désormais à l'état que la machine **montre**, relu chez Incus,
  d'où la suppression se relance ; quand cette lecture échoue à son tour, on
  retombe sur `error`, faute d'avoir observé quoi que ce soit.
- **Les trois blocs d'une recette peignent enfin quelque chose** (SPK-88,
  `docs/DAT.md` §38.6.4 ter, `docs/DESIGN_SYSTEM.md` §12.3) : la classe
  `recette-lignes` que l'aperçu, le compte rendu et le relevé employaient
  **n'existait dans aucune feuille de style** — elle figurait dans les manquantes
  connues de la preuve de style, et les lignes s'affichaient à l'état brut. Les
  trois blocs disent la même liste à trois moments ; ils partagent désormais un
  seul gabarit : ce qui est visé, ce qui y va, le rôle, et l'état — seul ce
  dernier change d'un bloc à l'autre. L'exemption est retirée de la preuve.
- **L'écran des pools n'accuse plus le transport SSH d'une panne qui n'est pas la
  sienne** (SPK-68, SPK-16, `docs/DAT.md` §22.3) : sur la Forge réelle, il
  annonçait *« Le transport SSH ne répond pas »* à côté d'un en-tête affichant
  *« Tunnel ouvert »*, sur un tunnel qui l'était. Trois défauts se cumulaient.
  Une requête qui n'aboutissait pas **à travers** le tunnel — le cas du tunnel
  figé — tombait dans le filet générique de l'hôte console, qui rendait un `500`
  anonyme, sans dire de quel tunnel il parlait ; elle rend désormais un
  `502 forge_unreachable` qui porte le motif et l'état du tunnel, resondé à
  l'instant. La console recopiait ensuite ce silence — `null` — **par-dessus**
  l'état connu du tunnel, alors qu'un refus de `sparkd` ne dit rien de lui : seule
  une erreur qui parle du tunnel le remplace maintenant, et l'en-tête est repeint
  avec. Enfin, un tunnel dont on ne savait rien était rendu comme un transport
  muet : il est dit pour ce qu'il est — aucun tunnel, une ouverture en cours, un
  tunnel fermé — et le transport n'est mis en cause que lorsqu'il l'est.
- **Le motif rapporté par `ssh` n'est plus recouvert par la sonde** (SPK-16,
  `docs/DAT.md` §22.3) : la sonde `/healthz` échoue toutes les cinq secondes sur
  une Forge injoignable, et son `fetch failed` écrasait
  *« connect to host … : Connection refused »* — la seule phrase qui disait
  **pourquoi**. Le motif d'OpenSSH prime désormais sur celui de l'outil, et
  survit à chaque sonde suivante ; une réouverture repart d'une page blanche.
  Mesuré contre un hôte réel qui refuse la connexion.
- **Le registre flottant ne vole plus le focus du clavier** (SPK-75,
  `docs/DESIGN_SYSTEM.md` §14.3) : le widget est reconstruit toutes les trois
  secondes, et le focus qui s'y trouvait tombait alors sur `<body>` — un
  exploitant qui tabulait dedans en était éjecté sans rien avoir fait, et la
  tabulation repartait du début de la page. Le contrôle est désormais retrouvé
  par son **identité déclarée**, jamais par sa position : la liste change entre
  deux relevés, et un index désignerait un autre bouton. Trouvé en éprouvant la
  navigation au clavier, pas par relecture.
- **Un terminal survit à la navigation, et l'inventaire devient un widget
  flottant** (SPK-75, `docs/DAT.md` §37.4.2 révisé et §37.4.8) : changer de
  page, recharger ou fermer l'onglet du navigateur ne tue plus le shell — on le
  retrouve. Le travail n'est plus perdu parce qu'on est allé regarder les routes
  d'un Spark. Ce qui ferme une session devient la fermeture explicite,
  l'inactivité, la fin du shell distant et l'arrêt de la console. Le registre,
  qui occupait une colonne permanente de 355 px rétrécissant la grille du
  terminal, devient un **widget flottant en bas à droite** présent sur toutes
  les routes : il liste tous les Sparks en permanence, les conteneurs d'un Spark
  quand on le déplie, dit lesquels portent un shell, et ne prend aucune largeur
  au contenu. Le risque que l'ancienne règle évitait — un shell root oublié — est
  désormais couvert par ce widget, qui le garde sous les yeux.
- **Un sélecteur de zones vide dit enfin pourquoi il est vide** (SPK-47, SPK-50,
  `docs/DAT.md` §38.1.1) : quand le fournisseur DNS refusait la lecture des
  zones — cas mesuré le 2026-09-02 avec une clé Scaleway **expirée**, qui rend
  `401 {"reason":"expired"}` —, la modale « Appliquer une recette DNS »
  n'affichait qu'un sélecteur vide et muet. La console lisait la réponse comme
  une absence de zones, parce que le corps d'un refus (`{error, message}`) ne
  porte pas de champ `configured` ; et la raison, logée dans l'état de l'aperçu,
  était de toute façon effacée au premier changement de recette. Trois états
  sont désormais distingués et dits séparément : **aucun jeton**, **jeton
  refusé** et **compte sans zone**. Le panneau « Pointer le domaine » cesse en
  outre de conseiller de poser un jeton lorsqu'il y en a un que le fournisseur
  a rejeté.
- **L'amorçage sert enfin l'image que la cellule fait tourner** (SPK-76,
  `docs/DAT.md` §42.9) : le geste avait été écrit en regardant `images:debian/13`
  et rien ne vérifiait que la cellule était celle-là — or le catalogue en propose
  quatre. Une cellule **Alpine** échouait sur `Command not found`, l'amorçage
  exigeant `bash` avant même de pouvoir relever quoi que ce soit ; une cellule
  **Ubuntu 24.04** recevait le dépôt Docker `linux/debian` suite `trixie`, qui
  répond — d'où un `apt-get update` réussi — et dont les paquets sont ensuite
  refusés par `apt`. Le relevé lit désormais `/etc/os-release`, s'exécute en
  `sh -c` sans exiger `bash`, et le dépôt amont se construit depuis la
  distribution et la suite relevées. Un `docker.list` qui nomme une autre
  distribution que la cellule, et un `docker-ce` installé depuis un autre dépôt,
  sont rendus **« à corriger »** au lieu de « présent ». Une famille non servie —
  Alpine — est **refusée** en nommant sa distribution, au lieu de laisser fuiter
  un refus d'Incus.
- **Un amorçage qui échoue dit enfin pourquoi, et s'arrête** (SPK-76,
  `docs/DAT.md` §42.9.7) : les scripts de pose n'avaient pas de `set -e`. Une
  installation ratée n'interrompait rien et le code rendu était celui de la
  dernière ligne du script — d'où un Docker installé « malgré l'erreur », et,
  symétriquement, des installations ratées rendues **réussies** dès que la
  dernière ligne passait. La sortie d'erreur, jusqu'ici jetée, accompagne
  désormais le code dans le refus ; elle ne traverse pas le journal d'audit, qui
  n'a pas à porter les paquets du locataire.
- **Deux preuves de l'installateur étaient rouges depuis leur écriture** (SPK-68) :
  `bootstrapSshArgs(...).slice(-5)` comparait cinq éléments à quatre, et la
  preuve du journal émettait `close` sur l'amorceur avant que le gestionnaire ne
  s'y abonne — un événement à un coup, perdu, si bien que l'installateur n'était
  jamais lancé. Les temporisations fixes qui masquaient cette course sont
  remplacées par une attente de condition.
- **L'amorçage rend la cellule joignable, et plus seulement équipée** (SPK-82,
  `docs/DAT.md` §42.10) : il accorde désormais au Spark la clé que la console
  emploie pour joindre la Forge — celle qu'OpenSSH y présente, identifiée par son
  empreinte, jamais une autre du poste. La confirmation la nomme **avant** le
  geste, et la clé passe par le **registre**, où elle reste visible et
  révocable : posée directement dans la cellule, elle aurait fonctionné puis
  disparu au premier changement de clés, `authorized_keys` y étant réécrit en
  entier depuis le registre. Quand la console n'emploie aucune clé — serveur
  local, agent muet —, l'écran le dit et prévient que la connexion n'aboutira pas.
- **Un Spark sans aucune clé accordée n'est plus dit « en place »** (SPK-82,
  `docs/DAT.md` §42.10.4) : la ligne comparait une empreinte à une autre, et deux
  vides correspondent. Relevé sur une Forge dont le registre ne portait aucune
  clé, l'amorçage affichait « clés d'accès — en place, conformes au registre »
  puis concluait « cette cellule est joignable en SSH », sur un Spark que
  personne ne pouvait atteindre.
- **Un paquet Docker installé mais muet n'est plus dit « en place »** (SPK-76,
  `docs/DAT.md` §42.9.8, mesuré sur la Forge de test) : le relevé construisait
  trois de ses lignes par un pipeline terminé par `|| echo absent`, qui ne se
  déclenche jamais — le `||` porte sur le pipeline, et `head` réussit sur une
  entrée vide. Un binaire absent rendait donc une chaîne **vide**, que le
  jugement lisait comme une présence. Sur une cellule dont l'installation avait
  été interrompue, `docker` et `greffon Compose` s'affichaient « en place » sans
  aucun détail, et l'amorçage **sautait** le moteur en le croyant posé. Un
  `docker-ce` dont `docker --version` ne répond rien est désormais rendu
  **« à corriger »**.
- **L'amorçage ne se contredit plus, et ne tait plus le mode Docker** (SPK-76,
  `docs/DAT.md` §42.2 bis, §42.9.7) : signalé sur la Forge, l'écran affichait
  « La reprise rootless a échoué (code 1). » et, juste en dessous, « Cette
  cellule est complète » — le verdict venait du relevé précédent, que l'échec
  n'invalidait pas. Un échec efface désormais le verdict : ce qu'on savait avant
  le geste n'est plus su. Et un moteur Docker présent dont **aucun démon** n'est
  actif affiche « mode indéterminé » au lieu de ne rien afficher, là où il était
  « impossible de savoir s'il est en rootless ou pas ».
- **Le widget flottant ne rend plus une action incliquable** (SPK-75,
  `docs/DESIGN_SYSTEM_APP.md`) : la réserve que la page devait laisser à la
  pastille repliée était écrite avant les raccourcis `padding:` de `.principal`,
  qui l'effaçaient — elle ne s'appliquait donc nulle part. Mesuré en 390 px :
  16 px réservés pour un widget qui en occupe 54, et le dernier bouton d'une
  fiche restait sous la pastille, impossible à cliquer à la souris.
- **Le pool natif se pose enfin là où le partitionnement l'attend** (SPK-68,
  `docs/DAT.md` §50.3, §8.6) : la proposition ne considérait que des **disques
  entiers** et écartait tout disque portant une partition. Sur un serveur dédié
  partitionné à la commande — dont le schéma réserve précisément `sda5` et
  `sdb5` au pool — le miroir natif n'était donc jamais proposable, et le pool
  fichier restait le seul chemin. Un candidat est désormais un disque entier
  libre **ou une partition libre**, y compris sur le disque qui porte le
  système. La paire doit tenir sur deux disques physiques distincts : deux
  partitions du même disque ne font pas un miroir. Les partitions système GPT
  (amorçage BIOS, EFI) sont nommées et écartées au lieu de passer pour libres,
  et les deux disques d'un miroir logiciel portent bien tous deux « la racine ».
- **Le chemin natif était inatteignable depuis l'écran** (SPK-68) : le
  formulaire n'envoyait aucun périphérique et le plan refusait donc
  systématiquement le miroir. Il reprend maintenant la paire que le diagnostic
  vient de déclarer libre — celle que le choix nomme —, l'engagement continuant
  d'exiger la frappe de `EFFACER /dev/… /dev/…`.
- **Le refus du miroir dit sa cause** (SPK-68) : « aucune paire sûre » ne
  distinguait pas *aucun support libre*, *un seul support libre* et *tous sur le
  même disque physique* — trois situations qui appellent trois gestes
  différents.
- **L'assistant d'installation voit enfin la Forge telle qu'elle est** (SPK-68,
  `docs/DAT.md` §50.2 bis, §50.4) : le relevé interrogeait `incus` sous
  l'identité SSH ordinaire, à qui la socket du démon est refusée. La commande
  rendait son mode d'emploi, le pool ZFS existant devenait invisible, et
  l'assistant proposait de **créer un pool fichier sur une Forge qui portait déjà
  son miroir**. Le droit d'administration déjà constaté pour `sudo` sert
  désormais aux lectures qui l'exigent, et une sortie sans la forme attendue est
  écartée au décodage au lieu de devenir une donnée.
- **Le plan reprend la configuration déclarée par la Forge, plus les défauts du
  contrat** (SPK-68, `docs/DAT.md` §50.4) : cinq clés nommées de
  `/etc/sparkd/sparkd.env` et le plafond ARC sont relevés. Une Forge installée
  sur `tank`/`br1` ne se voit plus reproposer `spark`/`sparkbr0`, et les ports
  réservés supplémentaires ne sont plus retirés en silence. Le fichier n'est
  jamais lu en entier : `SPARKD_NOTIFY_URL` et les autres valeurs sensibles ne
  remontent pas.
- **Le diagnostic conclut, au lieu de seulement relever** (SPK-68,
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-12) : dix contrôles mesurés — dont les codes
  HTTP de `/healthz` et `/readyz` — disent si la Forge est installée, et si elle
  est prête. Une phase de nouveau constatée conforme s'affiche `terminée` avant
  l'engagement. Une Forge intégralement installée ne reçoit plus exactement le
  même écran qu'une machine nue. « Forge prête » n'est écrit que sur les deux
  codes mesurés ; un contrôle non lisible reste un défaut, pas un succès par
  défaut.
- **La tranche des Sparks délègue à nouveau ses contrôleurs** (SPK-71,
  `docs/DAT.md` §32.4 ter) : le paquet pose `spark-delegation.service`, une unité
  `Slice=spark.slice` déléguée qui n'existe que pour son cgroup. systemd n'active
  un contrôleur dans le `subtree_control` d'une tranche que si une unité sous
  elle le réclame — et les Sparks n'en sont pas, Incus les place par
  `lxc.cgroup.dir.container`. La tranche se retrouvait donc sans `cpu`, `cpuset`
  ni `memory` délégués : les limites d'Incus ne s'appliquaient plus *dans* la
  tranche et la réservation redevenait proportionnelle en silence. Le préflight
  `RUN-SLICE` rougissait et faisait échouer `cloud-init`. Il exige désormais les
  contrôleurs **et** l'unité qui les maintient. Les trois `…Accounting=` sont
  retirés de la tranche : `CPUAccounting=` n'existe plus sur systemd 259, et
  aucun n'a jamais délégué quoi que ce soit à la tranche.
- **Le préflight lit la configuration SSH effective** (SPK-72, `docs/DAT.md`
  §48.2) : `SSH-X11` interroge `sshd -T` au lieu du seul
  `/etc/ssh/sshd_config`, et retombe sur le fichier quand `sshd` n'est pas
  invocable. Le contrôle ignorait le fragment `sshd_config.d/90-spark.conf` que
  l'installateur écrit lui-même, et ne pouvait donc jamais passer au vert sur une
  Forge correctement installée.
- **La documentation décrit la Forge réinstallée** : Ubuntu 26.04.1, noyau 7.0,
  systemd 259, Incus 7.4, ZFS 2.4.1, et surtout la **disposition A** — miroir ZFS
  natif sur `sda5`+`sdb5` — au lieu de la disposition sur fichier. La « contrainte
  structurante » d'absence de périphérique bloc libre est levée et énoncée comme
  telle, au lieu d'être laissée à côté de la nouvelle réalité.

### Ajouté
- **Le Spark présente une identité SSH, et la console en donne la clé publique**
  (SPK-74, `docs/DAT.md` §17.5) : sur la facette « Clés », une section crée d'un
  bouton une paire de clés **dans la cellule**, affiche la clé publique et son
  empreinte en monospace, et la copie au presse-papier — pour la poser en
  *deploy key* sur le dépôt GitHub à cloner. C'est le sens inverse des clés de
  SPK-11 : celles-là laissent entrer, celle-ci laisse sortir. La clé privée
  naît dans le Spark et n'en sort jamais ; aucune copie n'entre au registre, la
  cellule étant la seule source. Un Spark arrêté rend « illisible » et non
  « aucune identité », et remplacer une identité existante exige la frappe du
  nom, parce que la clé déjà posée chez le tiers cesse alors d'être valide.
- **L'amorce d'une Forge entre au dépôt** (SPK-73) : `deploy/cloud-init/` porte
  le script `spark-amorce.sh` et son gabarit `user-data.yaml`, jusqu'ici présents
  seulement sur la machine, donc ni versionnés ni relisibles. Le `README.md`
  documente le rejeu — `sudo /opt/spark-amorce.sh`, pas `cloud-init` — et ce
  qu'il préserve : le pool est adopté, le registre n'est jamais touché, les
  migrations sont additives, donc les Sparks existants survivent.
- **Schéma de partitionnement du README conforme à l'API Elastic Metal**
  (SPK-28) : `disks` et `raids` deviennent des listes et non des objets indexés
  par périphérique, les libellés inexistants `bios` et `pool` cèdent la place à
  `legacy` et `data`, et `size: 0` cède la place à des tailles qui totalisent la
  capacité réelle des disques. Le pool reste délibérément non déclaré à
  l'hébergeur : le créer à l'installation ferait refuser les périphériques par
  `scripts/creer-pool.sh`. Les preuves tiennent désormais la forme et les
  énumérations de l'API, au lieu de la forme qu'elles supposaient.

### Ajouté
- **Amorçage fermé d'une Forge vierge** (cinquième tranche de SPK-68) : avant
  l'exécuteur, la console pose au besoin l'environnement Python et le paquet
  `sparkd` exactement épinglé sur la build qu'elle a chargée, à condition que
  celle-ci soit `main` publiée. Le navigateur ne fournit ni URL, ni branche, ni
  commande ; le script shell et le plan JSON passent par deux connexions SSH
  distinctes, et un paquet déjà conforme n'est pas réinstallé. La progression
  conserve l'amorçage sur sa propre ligne au lieu de l'écraser par la relecture
  suivante du plan.
- **Orchestration hôte de l'installation distante** (quatrième tranche de
  SPK-68) : la console reconstruit le plan sur un dernier diagnostic, exige la
  confirmation du plan et celle du stockage, lance uniquement l'exécuteur
  versionné, refuse deux installations concurrentes et persiste son journal hors
  inventaire. La vue rend les phases et mesures distantes, restaure le compte
  rendu après redémarrage et relit la Forge avant toute reprise.
- **Exécuteur versionné d'installation de Forge** (troisième tranche de SPK-68,
  `docs/DAT.md` §50.4-§50.6) : le paquet consomme exclusivement le plan fermé de
  la console, répète le diagnostic et les confirmations sur la machine, puis
  applique chaque écart jusqu'à la recette `préflight`, `healthz`, `readyz` et
  synchronisation de topologie. Le pool existant n'est jamais recréé et un
  second passage conforme ne réécrit ni stockage, ni réseau, ni unités.
- **Mise à jour distante et retour arrière mesuré de `sparkd`** (SPK-69,
  `docs/DAT.md` §40.6) : pour une Forge dont le commit est un ancêtre sûr de
  `origin/main`, la console installe le paquet épinglé, repose les unités,
  observe `daemon-reload` et le redémarrage, puis exige `healthz`, `readyz=ready`
  et la build attendue. Le navigateur ne fournit aucune commande ni version ;
  un échec après mutation tente la build précédente, et le retour volontaire
  reste borné au reçu du geste. Les deux chemins sont journalisés.
- **Terminal interactif et registre de sessions** (SPK-70, `docs/DAT.md` §37.4) :
  xterm interprète désormais ANSI/ECMA-48, reçoit directement clavier, collage
  et touches de contrôle, répond à DSR et propage la taille au vrai PTY. Le
  registre local retrouve les shells Spark, conteneur et dépannage sur toutes
  les Forges sans conserver aucun octet saisi ou affiché ; il ferme le processus
  distant après confirmation et devient un tiroir sur écran étroit.
- **Diagnostic d’installation distante de Forge** (première tranche de SPK-68,
  `DAT.md` §50) : la console distingue désormais « SSH établi » de l’API
  `sparkd`, même quand `/healthz` ne répond pas. Son script fermé relève en
  lecture seule le système, les runtimes, les services et les supports ; un
  disque racine, monté ou signé est affiché mais jamais proposé au miroir. Aucun
  pool, service ou paquet ne peut être créé depuis cette première tranche.
- **Le briefing d'un Spark** (SPK-60, `docs/DAT.md` §44) : l'amorçage relève
  `openssh-server`, Docker et Compose avec leur date, puis le plan de contrôle
  produit `/etc/spark/BRIEFING.md` et son même modèle JSON. Un agent le lit par
  `ssh spark 'cat …'`, donc sans dépendre d'un shell interactif. Les noms des
  variables sont présents, jamais leurs valeurs secrètes ; routes, ports,
  quotas et protection le réécrivent depuis l'état voulu.
- La version de `sparkd` est **dérivée du dépôt** : elle porte le commit et croît
  à chaque commit, ce qui rend `pip install -U` effectif et supprime la variable
  d'estampille qu'on pouvait oublier.
- `env_selection` (migration `011`) et ses deux routes : le catalogue de la Forge
  ne descend plus que dans les Sparks qui l'ont **coché**.
- Unité SPK-66 : `sparkd` s'installe comme un **paquet**, pas comme une copie du
  dépôt. Le paquet existe déjà à moitié ; c'est la copie qui est en trop. Effet
  qui justifie l'unité à lui seul : l'estampille de build cesse d'être passée à la
  main, donc plus personne ne peut l'oublier.
- Unité SPK-65 : la console dit quand elle sert du code périmé. Trois symptômes
  rapportés en deux jours — manuel vide, build inconnue, onglet Docker en 404 —
  avaient la même cause : un processus plus ancien que le dépôt.
- `make runProd` : la **console d'exploitation seule** — inventaire du poste,
  tunnels vers de vraies Forges, aucun `sparkd` local. La cible manquait, alors
  que `CLAUDE.md` §3 la demande ; `make runDev` monte un `sparkd` **factice**, et
  rien ne disait comment lancer la console pour de vrai.
- Unité SPK-64 : l'héritage de l'environnement devient une **sélection**. La Forge
  tient un catalogue, chaque Spark coche ce qui descend chez lui — correction d'un
  défaut de sécurité de SPK-58, relevé par le responsable.
- SPK-64 : la console rend maintenant ce modèle utilisable. L'onglet
  **Environnement** de la Forge décrit le catalogue et combien de Sparks reçoivent
  chaque entrée ; la facette du Spark coche, décoche et nomme les valeurs qu'elle
  reçoit. Une entrée nouvelle ne descend nulle part avant un geste explicite. Les
  valeurs propres restent distinctes et disent quand elles masquent une entrée
  cochée. Un geste de Forge qui toucherait un Spark protégé le nomme et demande
  confirmation, sans lever de protection.
- **L'environnement d'un Spark : le magasin** (SPK-58, `docs/DAT.md` §43.9) —
  première tranche. Le registre sait porter des variables d'environnement à deux
  niveaux, la Forge et le Spark, la seconde surchargeant la première **nom par
  nom**. Une entrée peut être **déclarée secrète** : sa valeur est alors chiffrée
  au repos, n'est plus jamais rendue par l'API, n'entre jamais au journal, et
  l'écran n'en montrera que le nom, une empreinte et la date. La clé de
  chiffrement vit sur la Forge, est créée si elle manque et n'est jamais
  remplacée.
- **L'environnement d'un Spark : les fichiers** (SPK-58, `docs/DAT.md` §43.9.7) —
  deuxième tranche. Les fichiers `/etc/spark/env` et `/run/spark/secrets` sont
  désormais **posés dans la cellule** à la création, à chaque démarrage et après
  une restauration d'instantané. Le locataire les attache à ses services par un
  `env_file:` à deux entrées. Les valeurs sont écrites de façon à **traverser
  Compose intactes** — mesuré : sans cela, un mot de passe contenant `$` serait
  tronqué en silence, et une apostrophe viderait tout l'environnement de la pile.
- **L'environnement d'un Spark : les gestes** (SPK-58, `docs/DAT.md` §43.9.5) —
  troisième tranche. Six routes posent, lisent et retirent une variable, au
  niveau de la **Forge** ou d'un **Spark**, et l'écriture repose aussitôt les
  fichiers dans la cellule. La lecture d'un Spark dit **d'où vient chaque
  valeur** — cochée au catalogue, propre, ou masquant une entrée cochée. Un Spark protégé
  refuse l'écriture qui le vise ; un geste de Forge qui toucherait des Sparks
  protégés les **nomme** d'abord et n'aboutit qu'au second appel. Les données de
  démonstration couvrent les trois origines et deux secrets.
- **L'environnement d'un Spark : l'écran** (SPK-58, `docs/DESIGN_SYSTEM.md` §6.27)
  — quatrième tranche. La fenêtre d'un Spark porte un onglet **Environnement**
  qui rend les variables propres et leur origine, sans jamais afficher une valeur
  secrète : seuls son nom, une empreinte et sa date. Poser une variable se fait
  depuis la section, et l'écran annonce que **rien ne redémarre** — la pile du
  locataire lira la nouvelle valeur à son prochain démarrage. SPK-64 a depuis
  séparé le catalogue Forge de la sélection explicite par Spark. Le manuel M6
  explique au locataire comment attacher les fichiers à ses services, et le
  manuel M8 explique à l'exploitant ce qu'une déclaration de secret engage.

- **La réservation CPU est désormais annoncée pour ce qu'elle est** (SPK-29) :
  un **plancher**, garanti quand la Forge et ses Sparks travaillent tous, et
  dépassé le reste du temps. L'écran des pools et le manuel M4 le disent, avec le
  chiffre de la mesure. Le produit annonçait jusqu'ici « non garantie sous
  contention » — vrai, mais trop modeste.

### Corrigé
- **Un SSH établi sans `sparkd` n'émet plus deux faux incidents réseau dans le
  navigateur** (SPK-68) : l'ouverture du transport rend un succès avec ses deux
  états distincts, puis la page réserve les routes d'administration à un plan de
  contrôle prêt. Le diagnostic d'installation reste accessible sans appeler
  `/v1/forge` par anticipation. L'en-tête dit alors **SSH établi · sparkd sans
  réponse**, sans proposer une reconnexion qui ne redémarrerait pas le service ;
  la carte des ressources désigne l'assistant, sans refus rouge, sortie
  `fetch failed` ni bouton **Réessayer** sans effet.
- **Deux régressions d'exploitation introduites dans les douze dernières
  heures** : passer directement du terminal d'un Spark à celui d'un autre ferme
  désormais le premier shell, et le sélecteur de contexte Docker produit de
  nouveau une commande `sh` valide. L'amorçage ne peut donc plus annoncer un
  Docker présent pendant que l'onglet échoue avant même de lancer le client.
- **Les procédures d'exploitation emploient maintenant le Python du paquet**
  (SPK-55 / SPK-66) : préflight, sauvegarde et restauration passent par
  `/opt/sparkd/venv/bin/python`, comme le service systemd. Le Python système ne
  contient volontairement pas `sparkd`; le message après restauration annonce
  donc l'exécutable qui vient réellement d'effectuer le geste.
- **Le contexte Docker rootless est maintenant cohérent entre la console et le
  briefing** (SPK-54 / SPK-60) : chaque commande de lecture ou d'action emploie
  le socket de `spark-docker` uniquement lorsqu'il répond; un échec n'est jamais
  rejoué sur Docker root. Le briefing, M6 et le runbook indiquent le compte et
  le gabarit de socket nécessaires à une pile rootless.
- **Un changement de clé d'hôte SSH est nommé sans être contourné** (SPK-43) :
  l'onglet Docker et le diagnostic de terminal distinguent cette empreinte
  changée d'un Spark injoignable. Aucune commande ne part, et la console
  n'accepte ni n'efface automatiquement `known_hosts`.
- **La reprise Docker rootless constate maintenant un démon réellement
  utilisable** (SPK-54) : le compte de service seul ne suffit pas. Le script
  porte aussi explicitement `systemd-container` dans sa préparation Debian 13,
  rejoint son bus D-Bus avec `runuser`, vérifie le service et son socket, et
  réserve ses sous-plages `subuid`/`subgid` dans l'idmap réel de la cellule
  Incus. Il reprend seulement ce démon quand aucun Docker enraciné ne tourne et
  refuse tout résultat incomplet au lieu de journaliser un succès fictif.
- **« La cellule a disparu » se dit maintenant partout** (SPK-67). Selon l'écran
  d'où l'on agissait, le produit savait ou ne savait pas distinguer une cellule
  disparue d'un Incus injoignable : la suppression le savait, la lecture non.
  Neuf écrans supplémentaires — usage, instantanés, amorçage, clés — nomment
  désormais la perte avec la même phrase et les mêmes issues, au lieu de rendre
  une erreur interne. Le pilote factice du développement rend enfin les mêmes
  réponses que le vrai — ni moins, ni plus —, ce qui empêche une preuve d'être
  verte sur une forme qui ne tourne jamais en production.
- **Un Spark dont la cellule a disparu reste manœuvrable** (SPK-36). Demander son
  démarrage rendait une erreur interne et le laissait **stablement** en cours de
  démarrage, sans aucune commande offerte et sans dire pourquoi : depuis la
  console, il n'était plus possible ni de le reconstruire ni de le supprimer. Le
  chemin de reprise existait pourtant déjà — c'était une porte fermée devant un
  escalier construit. Le Spark passe désormais en panne, l'écran nomme la perte,
  et les deux issues sont offertes : « Reprendre » reconstruit la cellule,
  « Supprimer » rend sa place au pool. Mesuré sur la Forge de validation, puis
  éprouvé depuis la console.
- **Le préflight voit une ligne de registre qui déclare une cellule absente**
  (SPK-36, contrôle `REG-FANTOME`). La Forge de validation en portait une depuis
  deux jours sans que rien ne le signale : trois fois trop de processeur compté,
  et un poids de tranche quatre fois trop élevé, pendant que le préflight
  annonçait « 0 bloquant ». Le contrôle nomme les Sparks concernés **et ce qu'ils
  coûtent**.
- **Le journal nomme enfin la clé qui a agi** (SPK-37). L'empreinte de la clé
  SSH n'atteignait **jamais** le journal : la console demandait à OpenSSH un
  niveau de diagnostic qui n'émet pas la ligne nommant la clé acceptée. Chaque
  geste était donc attribué au seul serveur, sans que rien ne le signale — la
  valeur de repli est légitime, et ne se distinguait pas d'un repli mérité.
  Mesuré et corrigé contre un vrai serveur SSH.
- **Un tunnel qui s'ouvre bien n'affiche plus de diagnostic** (SPK-37). Le
  message de succès d'OpenSSH était rangé parmi les erreurs et rendu à l'écran.
- **La modale d'environnement se ferme désormais par « Échap »** (SPK-58). Elle
  se rouvrait dans le même tour : la fermeture s'exécutait, puis la repeinte la
  rappelait aussitôt. La touche paraissait sans effet.
- **Un redimensionnement de disque prend désormais réellement effet** (SPK-57).
  La taille était écrite au registre et annoncée comme appliquée, alors qu'elle
  n'était **jamais posée** sur la cellule : elle vit dans le device racine, et
  non dans la configuration de l'instance. Trouvé sur la Forge de validation.
- **Le disque et le mode CPU n'annoncent plus de redémarrage** (SPK-57) : la
  prise à chaud a été mesurée sur matériel réel, les deux prennent effet
  immédiatement. L'écran promettait moins que ce que le produit tient.
- **La réservation CPU tient de nouveau ses promesses** (SPK-29). Le poids de la
  tranche parente était écrit dans le fichier cgroup, et **systemd l'écrasait**
  à la première reconciliation : la réservation retombait à presque rien, sans
  qu'aucun contrôle ne le signale. Le poids se pose désormais par systemd, qui
  le réaffirme. Mesuré sur matériel réel, avant et après reconciliation.
- **Un Spark dont le disque est plein peut de nouveau être agrandi** (SPK-30).
  Le produit écrivait la configuration de la cellule avant sa taille de disque ;
  or, disque plein, écrire la configuration échoue. L'agrandissement — le seul
  geste qui débloque la situation — était donc refusé précisément quand il
  devenait urgent. Mesuré et corrigé sur matériel réel.
- **Redimensionner un Spark met à jour l'allocation** (SPK-57) : changer le mode
  CPU ne rendait pas ses cœurs dédiés au pool commun et ne recalculait pas le
  poids de la tranche. Un simple redimensionnement pouvait donc rompre la
  réservation de tous les Sparks.
- **Redimensionner un Spark existant** (SPK-57, `docs/DAT.md` §49) :
  `PATCH /v1/sparks/{name}` ajuste mémoire, CPU, réseau et disque **sans
  détruire la cellule**. Trois refus distincts : Spark protégé (`423`), pas de
  place sur la Forge (`409 admission_refused`), et « ce que vous voulez retirer
  est utilisé dans la cellule » (`409 shrink_refused`). Les nouvelles limites
  sont **posées sur la cellule** après le registre, et la réponse dit laquelle
  des trois situations on est : quota en vigueur, quota **promis** mais que le
  noyau a refusé, ou rien à poser faute de cellule. La section *Ressources* d'un
  Spark porte désormais sa commande **Modifier les quotas**, et le champ du
  disque annonce qu'il **exige un redémarrage** avant qu'on agisse. La modale
  s'ouvre **pré-remplie** des valeurs du Spark, et un refus y reste affiché sans
  effacer la saisie. Le manuel M8 porte le geste et ses deux familles de refus.
  Le **mode CPU** se change aussi : les champs qui suivent dépendent de lui, et
  les réglages de l'ancien mode ne survivent pas. Réduire le **disque** sous ce
  que la cellule contient est désormais refusé pour de bon : l'occupation est
  relevée sur la cellule — instantanés compris — même lorsque le Spark est
  arrêté. La mémoire, elle, n'est comptée que sur un Spark en marche.
- **L'admission sait compter un redimensionnement** (SPK-57, `docs/DAT.md` §49.1) :
  `pools(..., sauf=<id>)` et `admit(..., sauf=<id>)` rendent au pool le Spark
  visé avant d'évaluer sa nouvelle demande. Un agrandissement tenable n'est plus
  refusé, et **rétrécir ne peut jamais manquer de place**. Le refus porte les
  chiffres saisis, jamais un delta. *La route de redimensionnement elle-même
  n'est pas encore livrée.*
- **Deux contrôles de durcissement au préflight** (SPK-55, `docs/DAT.md` §48) :
  `NET-REMONTEE` échoue si un Spark peut atteindre le `sshd` de sa Forge — mesuré
  ouvert sur la Forge réelle —, et `SSH-X11` signale un `X11Forwarding` inutile.
  Le remède ouvre le DNS **avant** de fermer le reste : un Spark garde son
  résolveur et sa sortie internet. Nouvel état de verdict `avertissement`, **non
  bloquant**, compté à part. Marche à suivre : `docs/PROD_MIGRATIONS.md` OP-11 et
  OP-12.
- **Alerte hors bande sur les gestes sensibles** (SPK-62, `docs/DAT.md` §47) :
  neuf actions — suppression d'un Spark, levée de protection, restauration ou
  suppression d'un instantané, don ou retrait d'un accès, retrait d'un port ou
  d'un nom public, ouverture d'un shell root de dépannage — envoient un message
  JSON à l'URL de `SPARKD_NOTIFY_URL`. **Un canal injoignable n'empêche jamais un
  geste** ; l'échec se lit sur l'écran de la Forge. Sans URL, la fonction est
  désactivée et l'écran dit que rien n'est surveillé. Le `payload` n'est jamais
  envoyé.
- **La clé d'accès du responsable peut être restreinte** (SPK-61, `docs/DAT.md`
  §46) : elle garde le tunnel, le rebond vers un Spark et le dépannage, et perd
  le shell interactif, la lecture des fichiers de la Forge et l'accès à ses
  autres services. `scripts/garde-ssh.sh` est la garde posée en `command=` ;
  `scripts/cle-restreinte.sh` **produit** la ligne `authorized_keys` au lieu de
  la faire recopier. Marche à suivre : `docs/PROD_MIGRATIONS.md` OP-10.
  **Mesuré** : `restrict` seul ne ferme pas l'exécution de commande — une clé
  restreinte sans `command=` lit encore tout le registre.
- **Le journal dit, ligne à ligne, ce que la Forge a vérifié de la signature**
  (SPK-40, `docs/DAT.md` §36.10.9) : « signée » sur les gestes dont la Forge a
  vérifié la signature à la réception, « non signée » sur ceux arrivés sans elle
  — un état normal, pas un défaut —, « sans objet » sur les lignes du runtime,
  que personne n'a demandées. La mention générale « Aucune entrée n'est signée »
  a disparu : elle était vraie avant SPK-40 et fausse après.
- **Un geste que la console n'a pas pu signer le DIT à l'écran**, dans la barre
  latérale, sous le contexte du serveur. L'avertissement dit que le geste a bien
  eu lieu, nomme ce qui manque, dit quoi faire — « ssh-add » —, et **s'efface de
  lui-même** dès qu'un geste repart signé. En accent, jamais en rouge : la Forge
  a accepté le geste.
- **La clé de signature se déclare depuis l'écran *Serveurs***, champ *Clé de
  signature*, pour tous les genres de serveur. Elle nomme une clé **publique** ;
  laissée vide, les gestes partent non signés.
- Le contrat de déploiement porte **OP-09**, l'opération de la migration `009`
  du journal, avec son retour arrière et le réglage de `SPARKD_ALLOWED_SIGNERS`.
- **La console signe les gestes qu'elle relaie** (SPK-40 deuxième tranche,
  `docs/DAT.md` §36.10.8), par l'agent SSH du responsable — la clé privée n'est
  jamais lue. Le champ `signingKey` de l'inventaire désigne la clé **publique**.
  Ne pas pouvoir signer **ne retient jamais le geste** : il part, non signé.
- **Le journal conserve la signature d'un geste** (SPK-40 première tranche,
  `docs/DAT.md` §36.10) : `sparkd` accepte une signature SSHSIG, la vérifie et
  l'inscrit. Une requête **non signée passe** — ce n'est pas un contrôle
  d'accès —, une signature invalide est refusée. `SPARKD_ALLOWED_SIGNERS` désigne
  les clés **publiques** autorisées ; absent, la vérification se désactive.
- La vérification du journal **se rejoue hors ligne**, sur une sauvegarde : c'est
  là qu'elle attrape l'adversaire qui a root.
- **Sauvegarder et restaurer le registre** (SPK-36, `python3 -m sparkd.sauvegarde`)
  : sans arrêter le service, avec vérification de ce qui vient d'être écrit —
  structure SQLite et chaîne du journal. La restauration refuse si `sparkd`
  tourne, refuse un fichier qui ne se vérifie pas, et déplace le registre
  remplacé au lieu de l'écraser.
- **`docs/CONTINGENCE.md`** : les plans d'urgence. La première fiche est écrite,
  les neuf autres scénarios sont listés avec ce qui manque à chacun.
- **Supprimer un Spark exige de frapper son nom** (SPK-63,
  `docs/DESIGN_SYSTEM.md` §6.23) : le bouton reste visible et désactivé tant que
  le nom exact n'est pas saisi, et l'écran dit pourquoi. La comparaison ne
  pardonne ni la casse ni un espace en trop. Aucun autre geste ne le demande.
- **Le modèle de menace des actions sensibles est écrit** (SPK-35,
  `docs/DAT.md` §45) : cinq menaces hiérarchisées, ce que le produit ne prétend
  pas traiter, et chaque piste retenue ou écartée avec son motif. Trois unités
  en sortent : SPK-61, SPK-62, SPK-63.
- **Le pool de stockage se crée par un geste paramétré** (SPK-28,
  `scripts/creer-pool.sh`) : nom, pilote, source et taille viennent tous de
  l'environnement. Il refuse de recréer un pool en place, refuse un miroir à un
  seul périphérique, et refuse d'écrire sur un périphérique non vide — en
  montrant ce qu'il y a trouvé.
- **Le README porte le schéma de partitionnement** à fournir à la création d'un
  serveur, pour obtenir d'emblée une paire de partitions libres.
- `SPARKD_STORAGE_DATASET` : le jeu de données dont la compression est vérifiée,
  qui suit le pool par défaut.
- **Les écrans renvoient au manuel au lieu de recopier son raisonnement**
  (SPK-56, `docs/DESIGN_SYSTEM.md` §1.5 bis) : les sections *Ressources*,
  *Protection*, *Amorçage*, *Clés* et le catalogue d'images gardent leurs valeurs,
  leurs qualificatifs et un renvoi ; l'explication vit désormais au seul endroit
  où elle peut rester juste.
- Manuel M5 : nouveau passage *Ce catalogue n'est pas un registre d'images*.
- Sur écran étroit, le manuel ouvre le **chapitre demandé** et non son sommaire.
- **Entrer dans un conteneur** (SPK-45 deuxième tranche, `docs/DAT.md` §37.4.7) :
  un conteneur qui tourne porte un bouton *Ouvrir un terminal*, et la session
  s'ouvre dans un shell **du conteneur**. La bannière le nomme, avec son shell —
  deux conteneurs d'une même pile se ressemblent.
- La console **cherche le shell avant d'ouvrir** : `bash` s'il est là, sinon
  `sh`. Une image sans shell, un conteneur arrêté ou disparu sont **nommés** et
  n'ouvrent rien, au lieu d'une fenêtre noire dont il faut deviner pourquoi elle
  est vide.
- Chaque ouverture et chaque fermeture entrent au journal sous une action propre
  au conteneur, avec sa durée. Rien du contenu ne traverse.
- **Un Spark protégé laisse entrer dans ses conteneurs** — c'est l'issue de
  secours qui évite d'avoir à désarmer la protection pour diagnostiquer.
- Manuel M8 : chapitre *Entrer dans un conteneur*, illustré depuis la pile réelle.
- **Agir sur un conteneur** (SPK-45 première tranche, `docs/DAT.md` §37.7.1 à
  §37.7.4) : démarrer, redémarrer, arrêter, tuer. Les gestes vivent sur le
  conteneur **ouvert**, jamais sur la liste — agir depuis une ligne de tableau,
  c'est agir sans avoir regardé. Seuls les gestes qui ont un sens sont offerts :
  un conteneur arrêté ne propose que *Démarrer*, un conteneur disparu ne propose
  rien.
- Chaque geste se confirme en **nommant le conteneur et l'effet**, jamais par un
  « êtes-vous sûr ». *Tuer* est le seul destructif, et le seul en rouge.
- Chaque geste est **inscrit au journal** du Spark, sous une action qui lui est
  propre — « combien de conteneurs a-t-on tués ce mois-ci » se répond par un
  filtre. Un geste **refusé** y figure comme refusé. La lecture, elle, n'est
  toujours pas journalisée.
- Après le geste, l'écran **relit** le conteneur et affiche ce que la Forge rend,
  jamais l'état supposé atteint.
- **Un Spark protégé refuse les gestes et laisse la lecture** : les boutons
  restent visibles, désactivés, et l'écran dit comment lever la protection. Le
  terminal reste ouvert — le garde-fou vise le geste distrait, pas le geste
  urgent.
- `docs/DESIGN_SYSTEM_APP.md` SPK-DS-08 : un troisième bloc d'issue, vert. Sans
  lui, un succès s'écrivait dans la couleur qui sert à prévenir d'un danger.
- `docs/DESIGN_SYSTEM_APP.md` SPK-DS-09 : une confirmation sensible n'a pas la
  couleur d'une confirmation destructive.
- Manuel M8 : chapitre *Agir sur un conteneur*, illustré depuis la pile réelle.
- **Ouvrir un conteneur depuis l'onglet Docker** (SPK-44 deuxième tranche,
  `docs/DAT.md` §37.6 ter) : son état, son code de sortie, son image, ses réseaux,
  ses volumes et ses deux cents dernières lignes de journal. Ces lectures sont
  **demandées**, jamais collectées d'office — les relever pour dix conteneurs
  toutes les cinq secondes coûterait dix fois l'inventaire au quota du locataire,
  pour un texte que personne ne lit dix fois à la fois. Ouvrir un conteneur
  suspend le relevé de la liste ; refermer le reprend.
- Le code de sortie ne s'affiche que pour un conteneur **arrêté** : en rendre `0`
  pour un conteneur en marche ferait lire qu'il s'est terminé sans erreur.
- Les horodatages des journaux sont ceux du locataire, rendus **tels quels** : les
  retraduire dans le fuseau du poste décalerait l'écran de ce qu'il lit chez lui.
- L'écran avertit que les journaux n'ont été **ni relus ni caviardés** et peuvent
  contenir un secret que le locataire y a écrit.
- Un conteneur supprimé pendant qu'on le regarde est dit **disparu**, en
  avertissement et non en refus : c'est une course normale, pas une panne.
- Manuel M8 : chapitre *Ouvrir un conteneur*, illustré depuis la pile réelle.
- `docs/AGENT_RUNBOOK.md` §C.4 : une sortie vide de `docker` a trois causes, que
  seul le **code de sortie** sépare — `127` s'amorce, `1` se redémarre, `0` ne
  demande rien. Les confondre envoie réinstaller ce qui est déjà là.
- `docs/AGENT_RUNBOOK.md` §F.4 : « vert seul, rouge en campagne » a **deux** causes
  qui se ressemblent — la contention, et un état partagé entre parcours. La
  question qui les sépare : le rouge est-il le même à chaque fois ?
- `docs/AGENT_RUNBOOK.md` §F : éprouver sans faire tomber la machine — la
  vérification ciblée qui monte **une** pile au lieu de cinquante, quand la
  campagne complète reste due, et la règle d'une seule pile de développement à la
  fois. Avec le chiffre qui la rend non négociable : la VM dispose de 7,5 Gio.
- `docs/DAT.md` : nouveau §44, le briefing d'un Spark — ce qu'un agent doit savoir
  en entrant, et pourquoi c'est un fichier et non un message d'accueil.
- Unité SPK-60.
- `docs/DAT.md` §43.5 : la clé de chiffrement vit sur la Forge — arbitrage rendu.
  §43.5.1 dit qui déchiffre et où la valeur redevient lisible ; §43.5.2 sépare les
  secrets des variables, en tmpfs, pour qu'aucun instantané ne les capture.
- **Amorcer un Spark depuis la console** (SPK-54, `docs/DAT.md` §41, §42) : la
  fiche d'un Spark porte une section *Amorçage* qui relève ce qui manque —
  serveur SSH, clés, dépôt Docker amont, moteur, greffon Compose — et n'installe
  que cela. Le relevé se demande, il ne part pas tout seul : il exécute une
  commande dans la cellule du locataire.
- Un `docker.io` de distribution est signalé **« à corriger »** et non
  « présent » : il s'installe, il démarre, et les conteneurs meurent
  (`socketpair() failed`). L'amorçage le purge et pose `docker-ce`.
- Un second amorçage ne fait **rien** et le dit. Un Spark protégé le refuse.
- `exec_capture` au pilote Incus : exécuter et LIRE le code de sortie et les deux
  flux, là où `exec_command` ne rendait rien.
- `docs/manuel/M6-acces.md` : le chapitre de l'amorçage et son illustration.

- `docs/DAT.md` §43.0 : les six mesures qui tranchent l'injection d'environnement
  — un conteneur n'hérite pas de l'environnement ambiant, `env_file:` est la seule
  voie qui porte un jeu entier, et `/etc/profile.d` échoue pour ce que systemd
  démarre. §43.0 bis : comment font les autres produits.
- `docs/DESIGN_SYSTEM.md` : nouveau **§6.9 bis**, curseur ou saisie numérique.
  Le curseur est préféré pour une valeur numérique, sans devenir obligatoire : il
  cède dès que les bornes sont inconnues ou instables, que la plage dépasse ce
  qu'un pointeur peut viser, ou que le pas détruirait la granularité que la valeur
  signifie. Un numéro de port reste une saisie, et c'est le contre-exemple qui
  fixe la règle.
- `docs/DESIGN_SYSTEM_APP.md` : **SPK-DS-07**, son application à la console — les
  quotas au curseur, borné sur la **capacité totale** de la Forge et jamais sur ce
  qui reste libre, les ports à la saisie.
- Unité SPK-59 : les quotas de l'écran de création se règlent au curseur.
- `docs/DAT.md` : nouveau §43, l'environnement d'un Spark — où la valeur atterrit,
  pourquoi `environment.*` d'Incus n'est pas le mécanisme, et pourquoi un secret
  se déclare au lieu de se deviner.
- Unité SPK-58 : variables d'environnement et secrets, bloquée par un arbitrage
  sur l'emplacement de la clé de chiffrement.
- `apps/webui/modules.test.js` : tout module de la console doit se CHARGER. Une
  erreur de syntaxe passait la relecture et cassait au chargement, sans qu'aucune
  suite ne rougisse — puisque rien ne se charge, rien ne s'exécute.
- Unité SPK-57 : redimensionner un Spark existant. Le produit crée et supprime,
  il ne sait pas ajuster — relevé sur la Forge réelle, aucune route ne modifie
  les quotas.
- **L'écran du terminal dit pourquoi le chemin normal n'a pas abouti** (SPK-43,
  `docs/DAT.md` §37.2) : quand le shell distant se termine tout seul, la console
  mesure le serveur SSH du Spark et nomme ce qu'elle trouve — aucun serveur,
  serveur qui refuse la clé, ou serveur qui répond. Chaque cas dit le geste qui y
  répond. Une vérification impossible est dite comme telle, pas laissée en blanc.

- **Terminal de dépannage** (SPK-43, `docs/DAT.md` §37.3) : quand un Spark est en
  erreur ou que rien ne répond sur son port 22, la console demande à la Forge
  d'exécuter un shell root dans la cellule. Confirmation qui nomme le pouvoir
  employé, action d'audit distincte `spark.rescue_exec`, bannière visible toute
  la session. Le serveur décide, pas l'écran.
- Distinction entre « le `sshd` ne répond pas » et « le `sshd` refuse la clé » :
  le second renvoie à l'onglet *Clés*, il n'ouvre pas le dépannage.
- `apps/webui/src/styles/classes.test.js` : le contrôle que le §12.3 du design
  system exige — toute classe littérale d'un composant existe dans le CSS.
- `docs/manuel/M8-exploiter.md` : le chapitre du dépannage, avec son illustration.
- `docs/INCONSISTENCY_REPORT.md` : INC-06 (quatre classes CSS manquantes) et
  INC-07 (les onglets d'un Spark débordent la page sous 390 px).

- Le **manuel est joignable depuis la console** : servi depuis `docs/manuel/`,
  sa source unique, et rendu dans une destination de premier degré. Les renvois
  des écrans y mènent réellement.
- `docs/DESIGN_SYSTEM.md` §1.5 bis : l'écran nomme, le manuel explique. Le test
  écrit : si la phrase reste vraie quand toutes les valeurs de l'écran changent,
  elle appartient au manuel.
- Unité SPK-56.
- Parcours E2E de l'**ancre du journal** (SPK-38), le dernier point de sa DoD :
  depuis l'accueil et au clavier, la console pose sa référence, on coupe la fin
  du journal en base, et le relevé suivant rend « le journal a raccourci » alors
  que la chaîne s'affiche **intacte**. Un relevé de plus alerte encore.
- `docs/DESIGN_SYSTEM_APP.md` : règle **SPK-DS-06**, deux témoins de l'intégrité
  jamais résumés en un — et une alerte d'ancre annoncée comme une rupture.
- Captures `44-journal-ancre-alerte.png`, `45-journal-ancre-mobile.png` et
  illustration `docs/manuel/images/m12-ancre-alerte.png`, produites depuis
  l'application exécutée.
- `docs/manuel/M12-annexes.md` : ce qu'il faut faire quand l'ancre alerte, et
  pourquoi relancer le relevé ne l'efface pas.
- `docs/AGENT_RUNBOOK.md` : les procédures exécutables par un agent — déployer
  `sparkd` sur une Forge, créer un Spark, s'y connecter, y déployer une pile,
  l'exposer par DNS puis ingress. Écrites depuis une exécution réelle, pas de
  mémoire.
- `docs/DAT.md` : nouveau §41, ce que l'image d'un Spark ne donne pas — ni `sshd`,
  et un Docker de distribution inutilisable sous imbrication ; nouveau §42, le
  geste « Amorcer ce Spark », en détection.
- Unités SPK-54 (amorçage d'un Spark) et SPK-55 (durcissement de la Forge, sur
  l'audit du 2026-08-20).
- `sparkd` porte l'empreinte de la build installée : `build.json` écrit à
  l'installation, publié par `/healthz` et `/v1/forge`, sous la forme
  `0.0.0+<commit>` — et `0.0.0+inconnue` quand la build n'est pas estampillée.
- `docs/DAT.md` : nouveau §40, la build installée se nomme, et les cinq situations
  que la console doit distinguer plutôt que de conclure.
- Unité SPK-53.

- Socle documentaire du projet : `docs/DAT.md`, `docs/SCHEMA.md`,
  `docs/BACKLOG.md`, `docs/JOURNAL.md`, `docs/MANUAL_PLAN.md`,
  `docs/PROD_MIGRATIONS.md`.
- `docs/ORIGIN_CONVERSATION.md` : transcription intégrale de la conversation
  fondatrice, extraite de la charge utile de la page de partage.
- `README.md` décrivant réellement le projet.
- Relevé de topologie de l'hôte cible : Dell R320, 4 cœurs / 8 threads, frèrage SMT
  `(0,4) (1,5) (2,6) (3,7)`, 94 Gio, 2 × 6 To mécaniques en RAID1, lien 1 Gbit/s.
- `CLAUDE.md` : règle « la documentation suit la réalité » — toute mention devenue
  fausse est retirée dans le même changement, et non annotée ; ajoutée aussi à la
  Definition of Done.
- Unité SPK-28 : décision et exécution du repartitionnement du stockage.
- Unité SPK-32 : catalogue d'images vérifié, et choix par liste à la création
  plutôt que par champ libre.
- Unité SPK-33 : refonte de la navigation de la console selon les degrés du
  design system.
- Unité SPK-34 : Sparks protégés — un interrupteur par Spark, armé et levé par mot
  de passe, dont le **runtime** fait respecter le refus, API comprise. La
  révocation d'une clé SSH échappe au refus : elle nomme les Sparks protégés
  touchés et se confirme, elle ne se bloque pas.
- `docs/DAT.md` : nouveau §35, les Sparks protégés — portée du refus, mot de
  passe et son empreinte, ce que la protection n'est pas.
- `docs/DAT.md` : nouveau §37, les outils d'administration dans le Spark —
  terminal, onglet Docker, gestes sur un conteneur, et pourquoi la frontière du
  §11 tient : c'est la console qui parle au Spark, pas `sparkd`.
- Unités SPK-43 (terminal dans un Spark), SPK-44 (onglet Docker en lecture) et
  SPK-45 (gestes sur un conteneur et terminal dans un conteneur).
- `docs/DESIGN_SYSTEM_APP.md` : SPK-DS-04, le terminal n'est ni une section ni une
  modale mais une destination ; SPK-DS-05, deux origines de mesure ne partagent
  pas une jauge.
- `docs/DAT.md` : nouveau §22.4 bis, ce que le catalogue des serveurs délègue à
  OpenSSH — alias `ssh` accepté, découverte proposée jamais imposée, vérification
  de la clé d'hôte jamais désactivée.
- Unités SPK-41 (catalogue des serveurs tenu depuis la console : ajout, retrait,
  sélecteur, reconnexion, épreuve avant enregistrement) et SPK-42 (nommer la
  machine qui porte `sparkd`, arbitrage en attente).
- `docs/DAT.md` : nouveau §36, intégrité du journal d'audit — ce qu'une chaîne de
  hachage prouve et contre qui, l'ancre tenue par la console, où la signature doit
  être produite, les pièges d'implémentation, et ce qui n'est pas retenu.
- Unités SPK-37 à SPK-40 : acteur réel et verrou d'écriture du journal ; chaîne
  d'intégrité et ancre côté console ; onglet de supervision sous Hôte ; signature
  des gestes par la clé du responsable, subordonnée à l'arbitrage de SPK-35.
- Lot 5 « Sécurité et continuité » et deux unités d'instruction : SPK-35, instruire
  la sécurisation des actions sensibles — modèle de menace d'abord, puis TOTP,
  signature par la clé SSH, WebAuthn, ré-authentification limitée, et la question
  de la récupération d'un facteur perdu ; SPK-36, instruire les plans de
  contingence et les gestes d'urgence, avec un exercice réel exigé avant clôture.
- `docs/DESIGN_SYSTEM.md` : nouveau §5.4, les trois degrés de navigation — barre
  latérale au premier, onglets au second, fenêtre et modale au troisième ; nouveau
  §6.27, fenêtre d'options et modale de section, avec son contrat d'interaction.
- `docs/DAT.md` : nouveau §33, le catalogue d'images ; nouveau §34,
  l'architecture de navigation de la console.

### Corrigé
- La fermeture d'une session de terminal inscrivait toujours `path: "ssh"` au
  journal, quel que soit le chemin réellement emprunté. C'était faux dès le
  dépannage.
- **Troncature silencieuse des relevés Docker** : la lecture se résolvait sur
  `exit`, qui précède le drainage de `stdout`. Sur deux cents lignes de journal,
  l'écran en affichait cent soixante-quatorze et les montages revenaient vides,
  sans rien signaler. Elle attend désormais `close`.
- L'écran d'un conteneur affichait le nom **cliqué** plutôt que celui rendu par la
  Forge, plaçait le retour à la liste sous deux cents lignes de journal, peignait
  en rouge un conteneur disparu sous un texte disant « pas une panne », et restait
  muet quand seuls les journaux le trouvaient disparu.
- Une session dont le distant mourait **avant** l'ouverture du flux laissait
  l'écran sur « session ouverte » indéfiniment. C'est la course exacte d'un
  `sshd` muet, où `ssh` sort en quelques millisecondes.

### Modifié
- La barre de facettes défile dans son conteneur **et signale son débordement**.
  INC-07 et INC-16 — le même défaut consigné deux fois à un jour d'écart — sont
  retirés du rapport d'incohérences.
- `README.md` : la section « Statut » annonçait encore un **plan de contrôle non
  commencé** et SPK-29 comme dette ouverte, alors qu'il tourne sur une Forge
  réelle et que la réservation est arbitrée. Réécrite avec ce que la mesure
  établit, et avec ce qui manque encore. Deux limites connues devenues fausses
  sont retirées : l'émission TLS, prouvée le 2026-08-20, et le champ « image »
  libre, remplacé par le catalogue de SPK-32.
- `make runProd` écoute sur **5175**, et non plus sur le port de `runDev` : les
  deux consoles servent deux mondes différents — un `sparkd` factice d'un côté,
  de vraies Forges de l'autre — et devaient pouvoir tourner ensemble. Un port
  partagé obligeait à en arrêter une pour voir l'autre.
- `docs/CloudWorker.md` §2.1 ter : `pkill -f vite` remplacé par un geste qui ne
  vise **que ce qui tient le port 4173**. Mesuré : `-f` fait correspondre la ligne
  de commande entière, donc la commande tuait tout processus mentionnant ce mot —
  y compris le shell d'une session voisine qui ne servait rien.
- **La pile de développement n'efface plus les serveurs saisis.** `scripts/dev.sh`
  réécrivait l'inventaire en entier à chaque démarrage : les deux serveurs de la
  pile revenaient, et tout ce qui avait été ajouté depuis la console disparaissait.
  Ils sont désormais **fusionnés** — le port du serveur local suit `SPARKD_BIND`,
  le reste est conservé, ancres comprises.
- `docs/DAT.md` §43.6 révisé : l'héritage automatique déposait un secret **en
  clair** dans toutes les cellules, y compris celles qui n'en ont aucun usage.
  La doctrine du général vers le particulier vaut pour ce qu'on **lit**, pas pour
  ce qu'on **distribue dans des cellules isolées**.
- **La réservation CPU est un plancher, et le produit le dit enfin.** Arbitrage du
  responsable : `H = 300` reste posé, donc `r/C` est garanti sous contention
  totale et dépassé sinon. Le runtime publie `floor_under_contention` et l'écran
  annonce « garantie sous contention totale, dépassée sinon » — plus vrai que le
  « non garantie » précédent, qui était exact mais trop modeste.
- `docs/DAT.md` §47.3 réécrit : **deux canaux de notification** réglés depuis un
  onglet de la Forge — webhook avec gabarit, SMTP avec destination —, activables
  séparément, et toute modification protégée par un mot de passe fixé au premier
  usage. La configuration quitte les variables d'environnement pour le registre.
- **Le pool sur fichier n'est plus « provisoire »** : le DAT §8.5 énonce **deux
  dispositions**, chacune avec ce qu'elle apporte et ce qu'elle ne protège pas.
  Sous la disposition sur fichier, la protection contre la corruption silencieuse
  est absente, pas dégradée. OP-01 est close.
- La vérification du stockage lit le nom du pool et du jeu de données dans la
  configuration : sur une Forge configurée autrement, elle annonçait un pool
  absent qui existait.
- **SPK-49 close** : une connexion entrante atteint réellement un Spark. Port
  publié, frappé depuis Internet en `200`, refus nommés, et retrait qui referme
  le port — mesuré sur la Forge réelle.
- `docs/AGENT_RUNBOOK.md` §F : motif corrigé. Une campagne monte **une** pile, pas
  cinquante ; ce qui tue la machine est le nombre de campagnes simultanées, pas
  leur contenu. Arbitrage du responsable ajouté : ciblé en multi-session, complet
  en session seule.
- **Les quotas de l'écran de création se règlent au curseur** (SPK-59,
  `docs/DESIGN_SYSTEM.md` §6.9 bis) : réservation CPU, plafond CPU, cœurs,
  mémoire, disque et débit. Chaque curseur porte sa valeur formatée, ses deux
  bornes, et `aria-valuetext` — sans quoi la synthèse annoncerait « 16 » là où
  l'écran montre « 16 Gio ». Sa borne haute est la **capacité totale** de la
  Forge et jamais le disponible : demander plus que ce qui reste libre doit
  rester possible, c'est le serveur qui tranche. Sans capacité relevée, ou quand
  la plage ne se parcourt pas sans perdre la granularité métier — le pool disque
  de la Forge de validation dépasse 5 000 Gio —, le champ redevient une saisie
  numérique.
- **La mémoire se règle par pas de 256 Mio**, non de 1 Gio (SPK-59,
  `docs/DESIGN_SYSTEM_APP.md` SPK-DS-07). Le gibioctet rendait inatteignables les
  512 Mio que le seed emploie, et n'offrait que cinq crans sur le pool de la pile
  de validation. Le quota mémoire s'affiche en conséquence avec un format
  **exact** — « 512 Mio », « 1,25 Gio » — et non avec l'arrondi réservé aux
  mesures : un curseur qui affiche « 10 Gio » pour 10,25 ment sur ce qu'il envoie.
- `docs/DESIGN_SYSTEM.md` §6.9 bis : la valeur affichée par un curseur doit être
  **exacte sur sa grille**. Si aucun format ne sait rendre le pas, c'est le pas
  qui est mauvais.
- L'avertissement de capacité de l'écran de création se rafraîchit désormais
  **pendant** le réglage. Il ne bougeait jamais : seul un changement de mode CPU
  provoquait un repeint, si bien qu'on pouvait demander 64 Gio devant un panneau
  en annonçant 64 de libres sans qu'un mot bouge. Le formulaire n'est pas
  repeint pour autant, ce qui arracherait la poignée en cours de glissement.
- Le script de test de la console n'exécutait ni `modules.test.js` ni
  `src/styles/classes.test.js` : deux garde-fous écrits et jamais joués.
- Recettes DNS : le champ ne demande plus que le libellé, la zone s'affiche en
  suffixe, vide vaut le domaine lui-même, et l'adresse publique de la Forge est
  pré-remplie depuis le serveur courant.
- Écran de la Forge et écran du journal : les paragraphes explicatifs sont
  retirés. Restent la valeur, son unité, le réglage qui la commande — et la
  mesure vive de l'ARC, relevée à chaque requête. Le manuel M4 et M12 portaient
  déjà ces explications : l'écran les dupliquait.
- Une alerte d'ancre — journal raccourci ou remplacé — est désormais rendue dans
  la même enveloppe `role="alert"` qu'une rupture de chaîne. Elle était portée par
  la seule couleur du badge, donc muette pour une synthèse vocale.
- Le harnais de captures impose un chemin d'ancre jetable : il écrivait dans le
  `~/.config/spark` du poste, et le verdict de la capture dépendait de la machine
  qui la produisait.
- **SPK-12 close** : l'émission TLS est prouvée sur un domaine réel.
  `https://helo.spark.lelabs.tech/` rend `200` depuis l'extérieur, certificat
  Let's Encrypt valide et chaîne vérifiée, et un domaine non routé rend `404`.

- `README.md` : remplacement du contenu hérité d'`ollama.cpp`, sans rapport avec
  ce dépôt.
- `docs/CloudWorker.md` : retrait de toutes les références à un autre produit — nom
  du dépôt, chemin de seed, scripts de vérification et scripts npm spécifiques,
  nombre de services, version de Node. Le document redevient générique et renvoie
  aux commandes que le dépôt documente lui-même.
- `docs/DAT.md` : nouveau §8 « Hôte cible et stockage » ; le choix du pool de
  stockage est motivé par le quota, le clonage et le retour arrière de cellule, et
  non par la sauvegarde. Sections suivantes renumérotées.
- `docs/BACKLOG.md` : SPK-02 passe à `[~]`, SPK-03 dépend désormais de SPK-28,
  SPK-13 réduit aux instantanés locaux.
- `docs/JOURNAL.md`, `docs/PROD_MIGRATIONS.md` : mise en cohérence avec le relevé
  réel de l'hôte.

### Retiré

- Les trois incohérences relevées sont résolues — référence à un autre dépôt dans
  `docs/CloudWorker.md`, README hérité d'un autre produit, et injection des clés
  SSH tranchée en faveur de `cloud-init.user-data`. Le rapport d'incohérences
  devenu vide n'est pas conservé dans le dépôt.
- Mentions de blocage de l'accès au serveur cible : l'accès est obtenu.

### Ajouté — code

- Unité SPK-47 : **le DNS entre dans le périmètre du produit.** La console lit
  les zones du compte chez le fournisseur et pose l'enregistrement `A`/`AAAA`
  d'une route d'ingress, depuis un bouton porté par la route elle-même. Elle
  annonce ce qui est **écrit** et le délai de propagation, jamais un domaine
  « prêt ».

  Le jeton vit dans un `.env` du poste, ignoré par Git : jamais sur la Forge,
  jamais dans `servers.json`. Son absence désactive la fonction et l'écran le
  dit — ce n'est pas une panne. Le produit ne supprime aucun enregistrement,
  ne transfère aucune zone et n'achète aucun domaine ; il refuse d'écrire à
  l'apex, hors de la zone choisie, ou autre chose qu'une adresse.

  Le harnais E2E impose son propre fichier d'environnement et un doublon local
  du fournisseur, pour qu'aucun parcours automatique n'atteigne un compte réel.

- Unité SPK-42, **close** : le renommage de la machine en « Forge » est achevé.
  Les trois fichiers de la console renommés, et 211 occurrences au sens de la
  machine traduites dans la documentation, le code du runtime, les harnais et le
  README. Le sens réseau — nom d'hôte, clé d'hôte, « Hôte, utilisateur et port »
  — et l'« hôte console » ne bougent pas.

- Unité SPK-43, en cours : **un terminal dans un Spark, depuis la console.**
  C'est votre poste qui s'y connecte avec votre clé ; le serveur qui gère les
  Sparks n'est pas sur ce chemin. Quitter l'onglet termine la session, et une
  inactivité prolongée la ferme après un avertissement.

  Le journal retient l'ouverture et la fermeture avec leur durée, et **rien de ce
  qui est tapé** — le caviardage ne saurait pas nettoyer un flux interactif, et
  enregistrer les frappes créerait un dépôt de secrets en clair.

  Nouvelle route `POST /v1/audit`, étroite : liste blanche d'actions, acteur pris
  de l'en-tête, charge bornée.

- Unité SPK-46 : **la console traduit les états que le serveur rapporte.** Le
  journal affichait « starting » → « running » à quelques centimètres d'un badge
  qui disait « En marche ». Le journal reste technique — il sert au diagnostic —
  et c'est l'affichage qui traduit, dans la facette *Journal* d'un Spark comme
  dans l'onglet de supervision. Le message d'erreur de tunnel suit.

  Elle ne devine pas : un nom de serveur cité entre guillemets n'est pas un état
  et n'est pas déformé, et un message inconnu traverse mot pour mot.

- Unité SPK-52 : **supprimer un Spark dont la cellule a déjà disparu réussit.**
  Auparavant la ligne restait indéfiniment au registre, occupait de la place dans
  les pools, et le seul recours était d'ouvrir la base à la main.

  Trois bornes empêchent ce succès d'être un mensonge : le journal porte la
  mention « absente » et dit ce que la ligne coûtait ; un serveur qui ne répond
  pas reste une panne et la ligne reste ; un Spark protégé refuse d'abord.

- Unité SPK-50 : **les recettes DNS** — un jeu d'enregistrements posé ensemble,
  parce qu'un `MX` sans SPF fait recevoir du courrier qu'on ne peut pas renvoyer.
  La garde s'élargit à `MX`, `TXT`, `SRV` et `CNAME`, chacun avec la forme que
  sa donnée doit avoir.

  Deux recettes : *site web sur le domaine nu*, et *émission par le relais
  transactionnel*, composée d'après ce qui a été mesuré sur une zone réelle. La
  seconde réclame une clé DKIM que le produit n'invente jamais ; sans elle la
  recette est posée et annoncée incomplète.

  L'écran présente la recette entière avant d'écrire, puis rend le sort de chaque
  ligne — jamais un verdict global. Ce qui est passé n'est pas défait.

- Unité SPK-49 : **publier un port de la Forge vers un Spark**, pour ce qui ne
  parle pas HTTP — messagerie, base de données, Redis, SSH. Un port public est
  unique sur la machine : le refus nomme le Spark qui le détient, ou le service
  qui tient un port réservé. La fenêtre annonce d'abord ce qu'un port publié fait
  perdre — le certificat automatique — et vers quoi se rabattre.

  Migration `008_ports_publies`, opération OP-08 du contrat de déploiement.
  Nouvelle variable facultative `SPARKD_RESERVED_PORTS`.

- Unité SPK-48 : **une route peut porter une étoile** — `*.monapi.fr` sert tous
  les sous-domaines d'un niveau. Un nom exact déclaré sur un autre Spark prend
  le pas sur elle, ce qui est le geste de la montée en charge : sortir un
  sous-domaine du lot pour lui donner son propre Spark, sans toucher à l'étoile.

  Défaut corrigé : les routes étaient données au proxy dans l'ordre
  alphabétique, où l'étoile précède les lettres. L'étoile gagnait donc sur le nom
  exact, à l'inverse de la règle. Elles sont désormais ordonnées par spécificité.

  La surcharge se voit dans les deux sens — un bandeau au moment de la
  déclaration, et sous chaque route étoile la liste des noms qui lui sont
  soustraits avec le Spark qui les sert.

- SPK-47, révisé sur arbitrage : la console n'est plus bornée à un espace de
  noms — elle gère **toutes** les zones du compte. La borne existe encore comme
  option de poste, mais elle vit dans un fichier d'environnement réservé aux
  vérifications autonomes de l'agent, que la console ne lit jamais.

  Le refus d'écrire à l'**apex** est levé : un site sur le domaine nu est un cas
  ordinaire, et l'écriture visant un nom *et un type* exacts, les `NS`, le `MX` et
  les `TXT` de la zone ne sont pas concernés. En remplacement, l'écran **montre ce
  qui est déjà là** avant de l'écraser — posera, remplacera *telle valeur*, ou
  aucun changement.

- Règle de design system §6.9 : un champ en lecture seule se **voit** — fond
  distinct, curseur inerte, et un texte d'aide qui dit d'où vient la valeur.


- Espace de travail du monorepo : `apps/webui`, `services/sparkd`,
  `packages/contract`, `deploy`, `scripts`, avec un `Makefile` d'entrée.
- `services/sparkd` : configuration validée depuis l'environnement, garde
  refusant toute adresse d'écoute routable, sondes `/healthz` et `/readyz`
  distinctes. 19 tests unitaires.

- Registre SQLite : migration socle des douze tables, moteur de migrations avec
  checksum, retour arrière et refus d'une base dérivée. `sparkd` migre le
  registre avant d'ouvrir son port.

- Admission control : comptabilité des pools, invariant
  `Σ réservations ≤ capacité × surengagement`, refus motivé nommant toutes les
  ressources fautives. Pas encore joignable depuis un parcours réel.

- Inventaire de l'hôte : client de l'API Incus sur socket Unix, `POST
  /v1/host/sync` et `GET /v1/host`. Relevé tracé dans le journal d'audit.

- Traducteur du manifeste Spark vers la configuration Incus : quatre modes CPU,
  mémoire, réseau, stockage, nesting et idmap isolé. Refuse plutôt qu'approxime
  lorsqu'une valeur ne peut pas être rendue fidèlement.

- Cycle de vie complet d'un Spark : création avec admission control, application
  dans Incus, démarrage, arrêt, redémarrage, suppression, et réconciliation des
  états transitoires au démarrage de `sparkd`.

- Adressage du réseau privé : attribution déterministe par le registre,
  épinglage dans Incus, plage DHCP dynamique disjointe.

- Réserve de l'hôte : le plafond de l'ARC ZFS et une marge d'exploitation
  réglable sont soustraits du pool mémoire, qui passe de 98,0 à 76,2 Gio
  réellement allouables sur l'hôte de validation.

- Découpe dynamique du pool de cœurs : un Spark dédié retire des cœurs physiques
  entiers, et les Sparks partagés voient leur cpuset **et leur poids** recalculés
  à chaud, sans redémarrage.

- Clés SSH : enregistrement, octroi, révocation, et provisionnement automatique
  d'`openssh-server` au démarrage d'un Spark. Accès par rebond sur l'hôte.

- Ingress Caddy : déclaration de routes `domaine → spark → port`, réconciliation
  par régénération complète depuis le registre, refus des domaines non routés.

- Instantanés de cellule : prise, liste, restauration et suppression. Restaurer
  un instantané ancien est refusé tant que des plus récents existent.

- Métriques d'usage par Spark : CPU et réseau en taux avec leur fenêtre de
  mesure, mémoire et disque instantanés, chacun comparé à ce qui est réellement
  appliqué. Le burst est distingué du dépassement.

- Journal d'audit : point de passage unique, caviardage des valeurs sensibles,
  payload borné, et consultation par `GET /v1/audit`.

- Hôte console : inventaire des serveurs, ouverture et supervision de tunnels
  SSH, relais vers `sparkd`. Une panne de tunnel remonte avec son motif.

- Contrat d'API : OpenAPI committé et déterministe, types TypeScript dérivés,
  détection de dérive par `make contract-check`, et une CI qui rejoue la campagne.

- Écran liste des Sparks : tableau natif trié, badges d'état, jauge distinguant
  le burst du dépassement, et traitement explicite des états vide, chargement,
  erreur et données longues.
- `docs/DESIGN_SYSTEM_APP.md` : extension du design system pour la console.

- Écran détail d'un Spark : identité, ressources, accès, instantanés et journal,
  avec les seules commandes que le runtime déclare possibles et une confirmation
  de suppression intégrée au flux.
- `sparkd` publie `allowed_commands` et `transient` avec chaque Spark.

- Écran de création d'un Spark : capacité restante affichée, avertissement local
  distinct du refus serveur, saisie conservée en cas de refus.
- Trois panneaux d'administration agissants sur l'écran détail : déclarer et
  retirer une route publique, la réappliquer quand Caddy est en retard ;
  accorder, enregistrer et révoquer une clé SSH ; prendre, supprimer et restaurer
  un instantané. La restauration bloquée par des instantanés plus récents les
  nomme et n'offre l'acceptation de leur perte qu'après ce refus.
- Écran des ressources de l'hôte : les quatre pools avec capacité, alloué et
  disponible, la soustraction qui donne la mémoire allouable énoncée terme à
  terme, la carte des cœurs, le pool d'adresses et le relevé de topologie.
- Pile de développement autonome : `make runDev` démarre `sparkd` avec le pilote
  factice et l'hôte console ; `make seed` recrée le registre et le peuple en
  appelant les routes HTTP de `sparkd`, jamais du SQL direct.
- L'inventaire de la console accepte un serveur de genre `local`, joint
  directement sur la boucle locale, sans tunnel SSH.
- Le pilote factice persiste ses instances et accepte une injection de faute à
  usage unique, ce qui permet d'atteindre l'état `error` par le vrai chemin.
- Navigation à trois degrés : barre latérale (Sparks, Hôte), onglets de section,
  et fenêtre d'un Spark découpée en facettes — Aperçu, Routes, Clés, Instantanés,
  Journal. Chaque onglet a son adresse et survit au rechargement.
- La page ne défile plus horizontalement à 1024 et 768 px.
- Écran du catalogue d'images : onglet Images sous Hôte, avec la date du dernier
  relevé, les trois états et ce que le relevé a constaté. Ajout et relevé s'y
  font.
- Catalogue d'images vérifié : une référence inexistante est refusée **à la
  création** et non plus à l'application, et l'image se choisit dans une liste.
  Migration `003_catalogue_images` ; routes `GET/POST /v1/images` et
  `POST /v1/images/verify`.
- Les Sparks vivent désormais dans une tranche cgroup parente `spark.slice` dont
  le poids suit ce qui a été alloué, au lieu d'être arbitrés contre les tranches
  de l'hôte. Nouveau réglage `SPARKD_CPU_RESERVE` ; nouveau contrôle `RUN-SLICE`.
- La consommation instantanée de l'ARC ZFS est publiée par `GET /v1/host` et
  affichée face à son plafond sur l'écran de l'hôte.
- `python3 -m sparkd.preflight` : neuf contrôles d'état du serveur, en lecture
  seule, employés avant et après l'installation.
- `scripts/install-serveur.sh` et `deploy/sparkd.service` : `sparkd` devient un
  service systemd activé au démarrage.
- `GET /readyz` **sonde** désormais ses dépendances et nomme la cause d'une panne,
  au lieu de rendre une réponse figée.
- Chapitre M2 du manuel : installer le serveur.
- Manuel utilisateur sous `docs/manuel/` : dix chapitres écrits à partir du
  comportement observé sur la pile réelle. Les illustrations sont produites par
  `make manuel` et le lien manuel-image est vérifié dans les deux sens.
- Parcours E2E contre la pile réelle (`make e2e`, dans `make test`) : le harnais
  monte sa propre pile seedée, se déplace à la souris et au clavier, et couvre
  les quatre refus du produit.
- La console **ouvre** le tunnel du serveur courant à son démarrage. Elle se
  contentait de lire son état, laissant une console fraîche inutilisable.
- Vocabulaire du tunnel unifié : le badge et le bandeau rendaient le même état
  avec deux mots différents.
- `make gestes` : parcours navigateur assertifs, intégrés à `make test`.
- `make captures` échoue si l'application écrit dans la console du navigateur.
- **La machine qui porte `sparkd` est une « Forge »** (SPK-42) : table `forge`,
  routes `/v1/forge`, destination `#/forge` et libellés de la console. Le mot au
  sens réseau — `hostname`, l'hôte d'un serveur SSH — ne change pas, et « hôte
  console » non plus. Migration `007_forge`, sans alias sur l'ancien chemin.
- **Écran du catalogue des serveurs** (SPK-41) : destination « Serveurs » au
  premier degré — ajouter, **modifier**, basculer, retirer depuis la console, avec
  l'épreuve affichée dans la modale et les `Host` du `ssh_config` proposés. Une
  console sans serveur y mène désormais, au lieu d'afficher une erreur globale.
  En modification, le nom est verrouillé : le changer créerait un doublon.
- **Catalogue des serveurs** (SPK-41, socle) : genre `alias` qui délègue la
  connexion à OpenSSH, version du fichier, serveur courant persisté avec son
  sélecteur, retrait qui ferme le tunnel, proposition des `Host` du `ssh_config`,
  épreuve `/healthz` puis `/readyz` à travers un tunnel temporaire, et commande
  de reconnexion sur un tunnel rompu.
- **Onglet de supervision du journal** (SPK-39) : `Hôte → Journal`, qui couvre
  tous les Sparks. Cinq filtres, dont l'action par préfixe ; un filtre inconnu est
  refusé plutôt qu'ignoré. L'écran rend l'état de la chaîne **et** la comparaison
  avec ce que la console avait vu, jamais résumés en un seul indicateur, et dit
  qu'aucune entrée n'est signée. La vérification est un relevé explicite.
- **Chaîne d'intégrité du journal et ancre** (SPK-38) : chaque entrée porte
  l'empreinte de la précédente, sur une sérialisation canonique figée.
  `GET /v1/audit/verify` désigne la première rupture et distingue une ligne
  récrite d'une ligne retirée. La console retient la dernière tête vue par
  serveur et signale les deux attaques que la chaîne seule ne voit pas : journal
  raccourci, journal remplacé. Le journal ne se purge pas. Migration
  `006_journal_chaine`.
- **Un acteur réel dans le journal** (SPK-37) : la constante « responsable »
  disparaît du dépôt. L'hôte console déclare qui agit — serveur, et empreinte de
  la clé SSH quand elle est connue —, `sparkd` porte cette déclaration, et chaque
  entrée dit sa classe : geste humain ou événement du runtime. L'écran l'affiche
  et dit « déclaré », jamais « signé » : l'identité attribue, elle ne prouve pas.
  `UPDATE` et `DELETE` sur `audit_log` sont refusés **par la base**. Migration
  `005_journal_acteur`.
- **Sparks protégés** (SPK-34) : un interrupteur par Spark, armé et levé par mot
  de passe, dont le **runtime** fait respecter le refus — `423 spark_protected`
  sur les commandes, les routes, l'octroi d'une clé et les instantanés. Empreinte
  `scrypt` à sel par Spark, jamais le mot de passe en clair, jamais journalisé.
  L'état est visible partout où le Spark est listé. **Révoquer une clé n'est
  jamais refusé** : la confirmation nomme les Sparks protégés touchés, et aucune
  protection n'est levée. Migration `004_protection_spark`.
- **Marge de métadonnées au-dessus de la taille vendue** (`SPARKD_STORAGE_METADATA_MARGIN`,
  64 MiB par défaut) : le quota posé sur un Spark n'est plus exactement ce qui lui
  a été vendu. Sans elle, un Spark qui remplit son disque empêchait Incus d'écrire
  ses métadonnées et devenait irréconfigurable — pas même agrandissable pour le
  débloquer. La marge est comptée au pool, à l'admission comme dans l'alloué, et
  reste invisible du locataire. `GET /v1/host` publie la marge unitaire et son
  coût total ; la carte du disque énonce l'écart et nomme la vanne.
- Navigation à trois degrés : barre latérale, onglets de second degré, et fenêtre
  d'un Spark répartie en facettes — Infos, Routes, Clés, Instantanés, Journal.
  Chaque onglet est un lien avec sa propre adresse, jamais un `tablist`.
- Composant de **modale limitée à une section** : focus entrant dans le premier
  champ, focus retenu, `Échap` qui vaut annulation, focus rendu au déclencheur,
  arrière-plan inerte, une seule à la fois, plein écran sous 768 px. Les quatre
  saisies de la console y passent — route, clé, instantané, image du catalogue.
- Captures du catalogue d'images et de sa saisie, atteintes par la navigation, à
  1440 et 390 px. Illustration du catalogue dans le manuel, et chapitre M3
  complété de ce qu'une saisie garantit au clavier.

### Modifié

- `.gitignore` : remplacement du gabarit C++ hérité, qui ignorait `Makefile`.
- `docs/SCHEMA.md` §7 : l'injection des clés ne passe plus par cloud-init.
- `docs/DAT.md` §5.2 : la mémoire totale vient de `/proc/meminfo`, non d'Incus.
- `docs/SCHEMA.md` : nouveau §12, mécanique des migrations.
- `docs/DAT.md` : nouveau §7.7, ce que l'admission control compte et contre quoi ;
  nouveaux §5.1 à §5.3, accès à Incus et relevé de l'inventaire ; nouveau
  §7.2 ter, rendu exact des valeurs CPU ; nouveau §14, cycle de vie d'un Spark ;
  nouveau §15, adressage du réseau privé ; nouveau §16, la réserve de l'hôte ;
  nouveaux §7.4 bis et §7.4 ter, redistribution lors d'une découpe ; nouveau
  §17, accès SSH aux Sparks ; nouveau §18, réconciliation de l'ingress ; nouveau §19, instantanés et
  restauration ; nouveau §20, métriques d'usage ;
  nouveau §21, journal d'audit ; nouveau §22, l'hôte local de la console ;
  nouveau §23, le contrat d'API partagé ; nouveau §24, l'écran détail ;
  nouveau §25, l'écran de création ; nouveau §26, les trois surfaces
  d'administration d'un Spark ; nouveau §27, l'écran des pools ; nouveau §28, la
  pile de développement et le contrat du seed ; nouveau §29, les parcours E2E ;
  nouveau §30, le manuel et sa fraîcheur ; nouveau §31, l'installation du
  serveur et sa vérification ; nouveau §32, rendre la réservation CPU absolue ;
  nouveau §22.6, qui ouvre le tunnel de la console et quand.
- `docs/SCHEMA.md` : nouveau §11 bis, les deux termes de la réserve mémoire.
- Migration `002_part_arc` : `host` porte désormais `memory_arc_bytes` et
  `memory_margin_bytes`, jusqu'ici confondus dans `memory_reserve_bytes`.
  Opération OP-03 du contrat de déploiement.
- `docs/SCHEMA.md` §12.1 : les migrations vivent dans le paquet.
- `docs/DESIGN_SYSTEM.md` §5 : la barre latérale devient la forme par défaut du
  premier degré ; un autre patron reste possible mais devient un écart documenté.
  §9.1 gagne le contrat clavier des onglets et des modales.
- `docs/DESIGN_SYSTEM.md` §5.4 : la hiérarchie est énoncée comme une **orientation**
  et non comme une loi — une fenêtre ouverte depuis une liste peut porter ses
  propres onglets. Ce qui ne se négocie pas est nommé à part : afficher et saisir
  ne partagent pas la même surface, une surface a un seul sujet, une action
  sensible se confirme. §6.27 : une fenêtre porte **plusieurs** sections, et la
  modale sert aussi bien à insérer qu'à modifier, toujours limitée à sa section.
  §6.23 devient « actions sensibles et actions destructives », traite le cas d'un
  objet protégé, et pose la règle absolue : une protection ne bloque jamais un
  geste qui **réduit** un risque — révoquer un accès, retirer une clé, couper une
  publication. Elle nomme alors les objets protégés touchés et demande
  confirmation, au lieu de refuser.
- `docs/DESIGN_SYSTEM_APP.md` §1 : les trois degrés appliqués à la console. Le
  tableau décrit l'écran depuis la livraison de SPK-33, et non plus une cible.
- `docs/DAT.md` §26.2 : réécrit, la saisie est recueillie par une modale limitée à
  la section. Il conserve l'argument de coût qui avait fait choisir le formulaire
  dans le flux, pour qu'on ne le refasse pas. §33.2 dit que le catalogue suit la
  même règle. §25.3 renvoie au catalogue d'images pour le contrôle de forme de la
  référence.
- `README.md` : le champ « image » libre entre dans les limites connues.

### Vérifié sur matériel réel

- Une pile Docker Compose réelle tourne dans un Spark non privilégié, à plages
  UID/GID disjointes, sous AppArmor actif et sans contournement, et répond en
  `HTTP 200` à l'hôte sur son IP privée. C'est la faisabilité du produit lui-même.
- Quota disque, plafond réseau `htb`, limites mémoire, cloisonnement des UID/GID,
  reconfiguration du cpuset à chaud sans redémarrage, topologie SMT.
- Incus **≥ 6.19** devient une contrainte de déploiement : la version des dépôts
  Ubuntu (6.0.0) ne permet de démarrer aucun conteneur Docker dans un Spark.

### Déployé en production, 2026-11-10

### Corrigé
- **SPK-167 — l'identité SSH d'un Spark rootless est posée pour le compte qui clone.**
  Sur un Spark amorcé en rootless, « Créer l'identité » posait la paire sous
  `/root/.ssh/id_ed25519` : la console l'affichait, l'exploitant la collait chez
  GitHub, et `spark-docker` — le compte qui lance la pile et clone — ne pouvait pas
  la lire (`Permission denied`), donc le clone échouait. Elle est désormais posée dans
  `/home/spark-docker/.ssh/` (clé privée `0600`, propriété du compte ; dossier inchangé
  `root:spark-docker 0750`, donc le compte lit sa clé sans pouvoir la supprimer ni
  réécrire ses accès). Le mode est celui du dernier relevé d'amorçage. Un Spark
  enraciné est inchangé. **Une paire déjà posée sous `/root` d'un Spark rootless est
  reprise par le compte au premier « Créer l'identité »** — même clé, même empreinte :
  la clé de déploiement déjà posée chez le tiers reste valide ; la copie de `root` n'est
  ni déplacée ni supprimée. Le journal retient `adopted` et le chemin, jamais un corps
  de clé. **Déployé sur `spark-experiment` le 2026-11-10 (OP-42) et éprouvé dessus avec un Spark jetable** : sous
  `spark-docker`, dans le terminal de la console, la clé est lue et un `git clone` par SSH aboutit avec la
  clé reprise, puis avec une clé remplacée. Autres preuves : le vrai shell et `ssh-keygen`, et un conteneur Debian 13 (Docker, pas une cellule
  Incus) où le compte `spark-docker` s'authentifie auprès d'un vrai `sshd` avec la clé
  reprise (alors que sous `/root` il ne la lit pas). Aucune migration, aucune variable
  d'environnement, aucun changement d'écran. DAT §17.6 ; manuel M6 ; OP-42.
