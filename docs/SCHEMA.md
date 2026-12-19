# SCHEMA — Modèle de données du registre

Base : SQLite, fichier `/var/lib/sparkd/spark.db` sur le serveur, accessible par
le seul utilisateur système `sparkd`.

Le registre est la **source de vérité de l'allocation**. Incus et Caddy en sont
des projections, reconstructibles. L'inverse n'est jamais vrai : on ne déduit pas
une allocation en interrogeant Incus.

Toute évolution passe par une migration versionnée dans
`services/sparkd/src/sparkd/schema/`, appliquée dans l'ordre, jamais à la main.

**Identifiants.** Une clé primaire textuelle (`id`) est **24 caractères hexadécimaux aléatoires**
(`secrets.token_hex(12)`). Ils ne sont **pas triables par le temps** : aucun code ne le suppose, et ce qui doit
l'être (les générations de sauvegarde externe, §8 bis) porte son propre horodatage. *(Le schéma disait « ULID » ;
le code n'en a jamais produit — corrigé le 2026-11-25, voir `docs/JOURNAL.md`.)*

---

## 1. Vue d'ensemble

```
      host (1 ligne)
        │
        ├── cpu_core ─────── cpu_thread
        │
        └── spark ──┬── spark_cpu_pin
                    ├── ingress_route
                    ├── spark_bootstrap_observation
                    ├── spark_ssh_key ──── ssh_key
                    ├── snapshot
                    ├── backup
                    └── metric_sample

      audit_log        (transversal)
      schema_migration (technique)
```

## 2. `forge` (créée `host`)

Capacité physique et politique d'allocation du serveur. Une seule ligne,
contrainte par `CHECK (id = 1)`. Créée sous le nom `host` par la migration
`001`, **renommée `forge`** par la migration `007_forge` : c'est le nom que le
code emploie, et celui des sections qui suivent.

| Colonne | Type | Rôle |
|---|---|---|
| `id` | INTEGER PK | toujours `1` |
| `hostname` | TEXT | nom de la machine |
| `cpu_threads_total` | INTEGER | CPU logiques rapportés par `incus info --resources` |
| `cpu_cores_total` | INTEGER | cœurs physiques |
| `memory_total_bytes` | INTEGER | RAM physique |
| `storage_total_bytes` | INTEGER | capacité du pool de stockage Incus |
| `network_total_bps` | INTEGER | débit nominal du lien, en bit/s |
| `memory_reserve_bytes` | INTEGER | RAM soustraite du pool, réservée à la Forge |
| `storage_reserve_bytes` | INTEGER | idem pour le stockage |
| `overcommit_cpu` | REAL | facteur de surengagement CPU, défaut `1.0` |
| `overcommit_memory` | REAL | défaut `1.0` |
| `overcommit_network` | REAL | défaut `1.0` |
| `topology_synced_at` | TEXT | dernier relevé de topologie |

La capacité allouable n'est jamais la capacité physique : les réserves de la Forge
sont soustraites avant l'admission control.

## 3. `cpu_core` et `cpu_thread`

Topologie relevée sur la Forge, indispensable au mode `dedicated` (§7.5 du DAT).

`cpu_core` : `id`, `socket_id`, `numa_node`, `core_id`, `pool` ∈ {`shared`,
`dedicated`}, `spark_id` (NULL si partagé).

`cpu_thread` : `cpu_id` (identifiant logique tel qu'utilisé par `limits.cpu`),
`core_id` → `cpu_core.id`.

L'appartenance à un pool se décide **au niveau du cœur physique**, jamais du
thread : c'est ce qui garantit qu'un cœur dédié l'est réellement, frères SMT
compris.

## 4. `spark`

| Colonne | Type | Contrainte / valeurs |
|---|---|---|
| `id` | TEXT PK | 24 hexadécimaux aléatoires (voir « Identifiants ») |
| `name` | TEXT UNIQUE | `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$` |
| `state` | TEXT | `pending`, `creating`, `stopped`, `starting`, `running`, `stopping`, `error`, `deleting` |
| `runtime` | TEXT | `container` (implémenté), `vm` (réservé) |
| `image` | TEXT | ex. `images:debian/13` |
| `cpu_mode` | TEXT | `shared`, `capped`, `dedicated`, `shared-pinned`, `shared-capped` (migration 022, SPK-152) |
| `cpu_reservation` | REAL | en CPU ; requis si `shared`, `shared-pinned` ou `shared-capped` |
| `cpu_max` | REAL | en CPU ; requis si `capped` ou `shared-capped` — et, en `shared-capped`, **au moins** `cpu_reservation` (`CHECK`) |
| `cpu_cores` | INTEGER | cœurs physiques ; requis si `dedicated` ou `shared-pinned` |
| `cpu_priority` | INTEGER | 0–10, défaut 5 |
| `memory_reservation_bytes` | INTEGER | |
| `memory_enforce` | TEXT | `hard` \| `soft` |
| `memory_swap` | INTEGER | booléen |
| `network_reservation_bps` | INTEGER | comptabilité seule |
| `network_burst_bps` | INTEGER | seule valeur réellement appliquée au NIC |
| `storage_bytes` | INTEGER | quota du disque racine |
| `storage_io_priority` | INTEGER | 0–10, défaut 5 |
| `ipv4_address` | TEXT UNIQUE | adresse stable sur le bridge privé |
| `incus_name` | TEXT UNIQUE | nom de l'instance Incus |
| `docker_enabled` | INTEGER | **capacité**, pas préférence (SPK-98, DAT §42.13) : cette cellule peut-elle recevoir Docker ? Posé à la création depuis la famille de l'image, corrigé par le relevé quand la cellule contredit l'étiquette. Aucune route ne l'expose en écriture |
| `created_at`, `updated_at` | TEXT | ISO 8601 UTC |
| `last_error` | TEXT | dernière erreur de transition, NULL si aucune |
| `protected_at` | TEXT | date d'armement de la protection, NULL si désarmée — **c'est cette colonne qui fait foi** |
| `protection_hash` | TEXT | empreinte `scrypt` du mot de passe, en hexadécimal ; NULL si désarmée |
| `protection_salt` | TEXT | sel aléatoire **par Spark**, en hexadécimal ; NULL si désarmée |
| `protection_params` | TEXT | paramètres de coût `scrypt` en JSON (`n`, `r`, `p`, `dklen`) ; NULL si désarmée |

### 4.1 Les quatre colonnes de protection (`docs/DAT.md` §35, SPK-34)

Elles vont **toujours ensemble** : les quatre sont NULL, ou les quatre sont
renseignées. Un `CHECK` l'impose, parce qu'un état mi-armé serait indécidable —
une empreinte sans sel ne se vérifie pas, et un `protected_at` sans empreinte
verrouillerait un Spark que plus rien ne peut lever.

`protected_at` est la colonne qui **fait foi** : `sparkd` répond « protégé » sur
sa non-nullité, jamais sur la présence d'une empreinte.

Le mot de passe n'est **jamais** stocké en clair (§35.3). Le sel est tiré par
Spark : un sel commun rendrait deux Sparks au même mot de passe reconnaissables à
leur empreinte identique. Les paramètres de coût vivent **à côté** de l'empreinte
plutôt que dans le code, pour qu'ils puissent évoluer sans invalider l'existant —
une empreinte posée avec `n = 2^14` reste vérifiable le jour où le défaut passe à
`2^15`.

**Il n'y a aucune récupération par l'API** (§35.3). Un mot de passe perdu se lève
sur la Forge, avec `root`, par un `UPDATE` sur ces quatre colonnes. C'est cohérent
avec ce que la protection prétend être — un garde-fou, pas un chiffrement.

Aucune de ces colonnes n'est lisible par l'API : `GET /v1/sparks` publie un booléen
`protected` et la date d'armement, jamais l'empreinte, le sel ni les paramètres.

Migration `004_protection_spark`. Les quatre colonnes sont ajoutées NULL sur les
Sparks existants : **une protection n'est jamais armée rétroactivement**, sans quoi
la migration verrouillerait des Sparks dont personne ne connaîtrait le mot de
passe.

Cohérence des modes, appliquée par `CHECK` **et** revalidée en Python :

```
shared         → cpu_reservation NOT NULL, cpu_max NULL,     cpu_cores NULL
capped         → cpu_max NOT NULL,         cpu_reservation NULL, cpu_cores NULL
dedicated      → cpu_cores NOT NULL,       cpu_reservation NULL, cpu_max NULL
shared-pinned  → cpu_cores NOT NULL,       cpu_reservation NOT NULL
```

`state` est piloté par `sparkd` seul. La console ne l'écrit jamais : elle le lit.

## 5. `spark_cpu_pin`

Allocation effective des cœurs dédiés : `spark_id`, `core_id`, PK composite.
Un cœur ne peut appartenir qu'à un seul Spark, contrainte d'unicité sur `core_id`.

## 6. `ingress_route`

| Colonne | Type | Rôle |
|---|---|---|
| `id` | TEXT PK | 24 hexadécimaux aléatoires (voir « Identifiants ») |
| `domain` | TEXT UNIQUE | nom d'hôte public |
| `spark_id` | TEXT FK | Spark cible |
| `target_port` | INTEGER | port sur l'IP privée du Spark |
| `tls` | INTEGER | émission automatique du certificat |
| `enabled` | INTEGER | route active |
| `applied_at` | TEXT | dernière application réussie vers Caddy |
| `dns_anchor` | TEXT UNIQUE, NULL | **contrat SPK-214, migration 034 pas encore livrée** — l'ancre DNS d'une route sur un domaine tenu hors du compte : le nom, dans une zone du compte, qui reçoit le `CNAME` du propriétaire (`docs/DAT.md` §82.2). `NULL` : aucune ancre |

L'unicité du domaine est portée par la base, pas par l'interface. `applied_at`
rend visible toute dérive entre le registre et Caddy.

`dns_anchor` est unique entre les routes (une ancre par route, une route par
ancre) ; qu'une ancre ne soit le domaine d'aucune route, et qu'une route joker
n'en porte pas, est tenu par le service, qui nomme la route en conflit (§82.2).
Changer l'ancre ne remet pas `applied_at` à zéro : Caddy ne la porte pas (§82.7).
Le `down` de la 034 retire la colonne ; les enregistrements d'ancre posés dans les
zones restent, et l'inventaire les range alors parmi les noms qu'aucune route ne
sert.

## 6 bis. `published_port`

Introduite par la migration `008`. Contrat au `docs/DAT.md` §39.5.

| Colonne | Type | Rôle |
|---|---|---|
| `id` | TEXT PK | identifiant |
| `public_port` | INTEGER UNIQUE | port écouté par la Forge |
| `spark_id` | TEXT FK | Spark destinataire, `ON DELETE CASCADE` |
| `target_port` | INTEGER | port sur l'IP privée du Spark |
| `protocol` | TEXT | `tcp` ou `udp` |
| `note` | TEXT | à quoi il sert, écrit par l'exploitant |
| `applied_at` | TEXT | dernière application réussie vers le pilote |
| `created_at` | TEXT | horodatage |

| `scope` | TEXT | **SPK-111**, migration `019` : `internet`, ou l'identifiant du réseau privé — la clé d'unicité |
| `network_id` | TEXT FK | **SPK-111** : le réseau privé porteur, `ON DELETE RESTRICT` ; `NULL` sur Internet |

`public_port` n'est unique que **dans sa portée** — `UNIQUE (scope,
public_port)` remplace `UNIQUE (public_port)` depuis la migration `019`
(SPK-111, DAT §59.2) : sur Internet, un port public est une ressource de la
MACHINE, pas du Spark, et le premier qui le prend le prend ; dans un réseau
privé, il appartient à ce réseau, et le `5432` d'un réseau ne dispute rien au
`5432` d'un autre ni à celui d'Internet. L'unicité vient de la base et non de
l'interface, qui ne protégerait de rien face à deux requêtes simultanées.

**Deux colonnes pour la portée**, parce qu'une seule ne portait pas les deux
garanties : `scope` est la clé d'unicité — une valeur non nulle, même sur
Internet, sans quoi `UNIQUE` ne compterait pas les `NULL` —, `network_id` est
la clé étrangère, en `RESTRICT` : la base refuse de supprimer un réseau qui
porte un lien, quoi que le service ait vérifié. Un `CHECK` lie les deux :
`scope = 'internet'` sans réseau, ou `scope = network_id`. La migration
reconstruit la table (SQLite ne modifie pas un `UNIQUE` en place), recopie les
ports tels quels — sans portée explicite, un port vaut Internet — et son
`@down` retire les liens avant de rendre l'ancienne forme, ce que le contrat de
déploiement dit (OP-24).

La cascade sur `spark_id` suit celle d'`ingress_route` (§6) : un port qui
survivrait à son Spark serait un port ouvert vers rien.

`applied_at` joue le même rôle qu'au §6 — la dérive entre le registre et le
pilote se voit, au lieu de se déduire.

Les deux ports sont bornés à `1..65535` par une contrainte `CHECK`, et le
protocole à `tcp` ou `udp`.

## 6 ter. `private_network` et `private_network_member` : les réseaux privés (SPK-110)

Migration `018_reseaux_prives`. Contrat au `docs/DAT.md` §58.2.

```sql
CREATE TABLE private_network (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,      -- un nom DNS : ^[a-z][a-z0-9-]{0,30}$
    cidr        TEXT NOT NULL UNIQUE,      -- un /24 du pool, attribué par le registre
    note        TEXT NOT NULL DEFAULT '',
    applied_at  TEXT,                      -- le réseau Incus spn<n> existe
    created_at  TEXT NOT NULL
);

CREATE TABLE private_network_member (
    network_id       TEXT NOT NULL REFERENCES private_network(id) ON DELETE CASCADE,
    spark_id         TEXT NOT NULL REFERENCES spark(id) ON DELETE CASCADE,
    ipv4_address     TEXT NOT NULL,        -- .16 à .239 du réseau, attribuée par le registre
    applied_at       TEXT,                 -- le device NIC est posé sur la cellule
    cell_configured  INTEGER NOT NULL DEFAULT 0 CHECK (cell_configured IN (0, 1)),
    cell_note        TEXT NOT NULL DEFAULT '',
    created_at       TEXT NOT NULL,
    PRIMARY KEY (network_id, spark_id),
    UNIQUE (network_id, ipv4_address)
);

ALTER TABLE forge ADD COLUMN private_pool_cidr TEXT NOT NULL DEFAULT '10.78.0.0/16';
```

- **Le registre attribue, Incus épingle** (§15.1 du DAT, transposé) : le
  sous-réseau sur le pool `forge.private_pool_cidr` découpé en `/24` — le premier
  laissé de côté, pour que `spn0` n'existe pas (DAT §58.2) —, l'adresse sur le
  réseau, de `.16` à `.239`. L'unicité du nom, du sous-réseau et de l'adresse est
  portée par la base : deux créations simultanées ne peuvent pas obtenir le même.
- **Le nom d'interface n'est pas stocké** : il dérive du sous-réseau — `spn<n>`
  pour `10.78.<n>.0/24` — et se recalcule. Deux colonnes qui pourraient se
  contredire seraient une de trop.
- **`applied_at`** dit que le pilote a fait ce que la ligne promet — le réseau
  Incus, le device —, comme sur les routes et les ports (DAT §18.5).
  **`cell_configured`** et **`cell_note`** disent ce que le geste a constaté
  DANS la cellule (DAT §58.6) : l'interface configurée par networkd, ou pas, et
  pourquoi. Ce n'est pas déduit, c'est constaté.
- **Cascade sur `spark_id`** : une adhésion ne survit pas à son Spark. **Cascade
  sur `network_id`** : jamais empruntée par le produit, qui refuse de supprimer
  un réseau habité (DAT §58.4) ; elle garde la base cohérente si quelqu'un passe
  à côté.
- **Retour arrière** (`@down`) : la colonne et les deux tables sont retirées.
  Les réseaux Incus `spn<n>` et les devices posés ne le sont pas par la
  migration — c'est le contrat de déploiement qui le dit
  (`docs/PROD_MIGRATIONS.md` OP-23).

## 7. `ssh_key` et `spark_ssh_key`

`ssh_key` : `id`, `label` unique, `public_key`, `fingerprint` unique, `created_at`.

**Seules des clés publiques sont stockées.** Aucune clé privée n'entre ni dans la
base, ni dans le dépôt, ni dans un journal.

`spark_ssh_key` : association `spark_id` × `ssh_key_id`, PK composite. Elle décrit
l'état *voulu* ; l'application effective dans le Spark est décrite au §17 du
`docs/DAT.md`.

## 8. `snapshot` et `backup`

`snapshot` : `id`, `spark_id`, `incus_name`, `created_at`, `size_bytes`,
`stateful`.

`backup` : `id`, `spark_id`, `path`, `created_at`, `size_bytes`, `checksum`.

Un snapshot vit dans le pool de stockage et ne protège pas de sa perte. Un backup
est une archive exportée, éventuellement hors machine. Les deux notions restent
distinctes dans le modèle comme dans l'interface.

**La table `backup` ci-dessus n'a jamais été écrite ni lue par le code, et sa clé
étrangère `ON DELETE CASCADE` la rend inutilisable pour ce qu'elle devait porter** : une
archive disparaîtrait avec son Spark, au moment précis où on en a besoin. Le contrat
de la sauvegarde externe la remplace (§8 bis, `docs/DAT.md` §67.5) ; la migration qui
le livre la supprime.

## 8 bis. La sauvegarde externe : `backup_target`, `backup_generation`, `backup_generation_snapshot`, `backup_job` (contrat, SPK-161 à SPK-163 — `forge.uid` et `backup_target` livrés par la migration 025, `backup_generation` et `backup_generation_snapshot` par la 026, `backup_job` par la 027, le cache de l'inventaire de `backup_target` par la 028, le résultat de la vérification en profondeur de `backup_generation` par la 029, `backup_recovery` par la 030, `backup_read_key` et les deux colonnes de source de `backup_recovery` par la 031)

Contrat écrit le 2026-11-10 avant le code. Les décisions et leurs motifs sont à
`docs/DAT.md` §67 ; cette section est la **seule source des colonnes**. Les numéros de
migration sont ceux libres à la livraison de chaque unité.

**`forge.uid`** (SPK-161) : `TEXT NOT NULL UNIQUE`, hexadécimal opaque posé par la
migration (`lower(hex(randomblob(16)))`) et jamais modifié. `forge.id` vaut toujours 1
et ne distingue pas deux Forges qui partagent un bucket (§67.3).

### `backup_target` (SPK-161) — une seule ligne

`CHECK (id = 1)`, ligne posée par la migration : « aucune destination » est un fait
(`state = 'non_configuree'`), pas une absence de ligne, comme `notify_channels` (§11).

| Colonne | Rôle |
|---|---|
| `state` | `non_configuree` · `a_finaliser` · `saine` · `degradee` · `desactivee` (`CHECK`) |
| `state_since`, `state_cause` | depuis quand ; la **cause typée** du `docs/DAT.md` §67.6 (`NULL` si saine) |
| `endpoint_url`, `region`, `bucket`, `prefix` | la destination ; `prefix` peut être vide |
| `addressing` | `auto` · `path` · `virtual` (`CHECK`) |
| `access_key_id` | l'identifiant d'accès, rendu masqué par l'API |
| `secret_key_enc` | la clé secrète, **chiffrée** (`environnement.chiffrer`, nom `backup:secret_access_key` en donnée associée). Jamais rendue, jamais journalisée |
| `backup_key_enc`, `backup_key_id` | la clé de sauvegarde, chiffrée de même (nom `backup:key`) ; l'identifiant est une empreinte HMAC tronquée (§43.9.3) |
| `backup_key_shown_at`, `backup_key_confirmed_at` | l'affichage unique et la preuve de garde (§67.4). Tant que `confirmed_at` est `NULL`, l'état est au plus `a_finaliser` |
| `bandwidth_limit_mbit` | plafond de débit de l'envoi, `0` = illimité |
| `last_check_at`, `next_check_at`, `last_ok_at` | la sonde (§67.6) |
| `last_check_report` | les verdicts V1 à V12, JSON **borné** (§21.4), messages du S3 caviardés |
| `last_reminder_at` | le dernier rappel d'état dégradé (§67.9) |
| `inventory`, `inventory_at` | **le cache de l'inventaire** (SPK-165, migration 028) : ce que le S3 portait à `inventory_at` — JSON par Forge, par Spark, par génération (noms, identifiants, tailles, dates : aucun secret) —, reconstruit à chaque lecture et jamais mis à jour par morceaux (`docs/DAT.md` §67.10). `NULL` : jamais lu |
| `guard_hash`, `guard_salt`, `guard_params`, `guard_set_at` | le mot de passe de garde — **même mécanisme que `notify_channels`** (§35.3), mot de passe propre. `NULL` tant que le premier usage ne l'a pas posé |
| `updated_at` | |

**Pas d'entrée dans `env_entry`** : une entrée de la Forge est à une coche de
l'environnement d'un Spark (`docs/DAT.md` §43.6).

### `backup_generation` (SPK-162) — aucune clé étrangère vers `spark`

| Colonne | Rôle |
|---|---|
| `id` | `TEXT` PK, triable par le temps : `g` + horodatage UTC compact + 6 hexadécimaux |
| `forge_uid`, `spark_id`, `spark_name` | à qui elle appartient. **Pas de `REFERENCES spark`** : elle survit à la destruction du Spark |
| `origin` | `locale` (écrite par cette Forge) · `distante` (lue sur le S3 : une autre Forge, ou la nôtre avant un sinistre) |
| `state` | `planifiee` · `en_cours` · `validee` · `echouee` · `supprimee` (`CHECK`) |
| `step` | `preparation` · `export` · `envoi` · `validation` ; `NULL` hors `en_cours` |
| `requested_at`, `started_at`, `committed_at` | `committed_at` = écriture du manifeste |
| `export_key`, `manifest_key` | les clés d'objets (§67.3) |
| `size_plain`, `size_encrypted`, `sha256` | taille de l'export en clair, chiffrée, empreinte de l'export **en clair** |
| `key_id` | la clé qui l'a chiffrée |
| `incus_version`, `zfs_version`, `spark_state` | relevés à l'export |
| `error_cause`, `error_message` | cause typée ; message borné et caviardé |
| `attempts`, `next_attempt_at` | la reprise (§67.7) |
| `deep_verified_at`, `deep_result` | **le résultat de la dernière vérification en profondeur** (SPK-165, migration 029) : quand, et un JSON borné (`ok`, `cause`, `message`, `bytes_read`, `sha256`, `size_plain`). Un fait de la GÉNÉRATION — elle survit au travail de la file, qui se termine. `NULL` : jamais vérifiée en profondeur |

Index : `(spark_id, state, id)` pour « la dernière génération validée d'un Spark ».
Une preuve garde l'invariant : **au plus une génération `en_cours` à la fois** sur la
Forge.

### `backup_recovery` (SPK-166, migration 030)

Une **récupération** : ce qu'on a demandé de rétablir depuis une sauvegarde externe, où elle en est, ce qu'elle a rapporté. **Aucune clé étrangère vers `spark`** : le Spark récupéré peut être détruit de nouveau
sans que l'histoire de sa récupération disparaisse (même raison que `backup_generation`, §67.5) — la preuve de complétude de la fiche la range donc parmi les exclusions motivées.

| Colonne | Sens |
|---|---|
| `id` | `r` + horodatage UTC compact + 6 hexadécimaux |
| `spark_id` | l'identité du Spark récupéré (`''` tant que la ligne `spark` n'est pas créée ; l'identité d'origine pour une reprise, une identité neuve pour une copie) |
| `source_spark_id` | l'identité du Spark **sauvegardé** dont on récupère une génération |
| `generation_id` | la génération lue |
| `spark_name` | le nom du Spark récupéré (celui d'origine, ou `<nom>-recupere`, ou celui qu'on a choisi) |
| `snapshot` | l'instantané choisi, ou `NULL` : l'état au moment de la sauvegarde |
| `state` | `en_cours`, `terminee`, `echouee` |
| `step` | `controles`, `registre`, `import`, `instantanes`, `fiche`, `termine` |
| `report` | JSON **borné** : les lignes de la fiche (rétabli, rapporté, non appliqué) et le plan. **Jamais un secret, jamais une clé** |
| `error_cause`, `error_message` | cause typée (`controles`, `reseau`, `dechiffrement`, `empreinte`, `destination`, `import`, `interne`, `redemarrage`) et message |
| `requested_by`, `requested_at`, `finished_at` | l'acteur qui l'a demandée, et les dates |
| `source_forge_uid`, `source_key_id` | (migration 031) la Forge dont l'archive a été lue — la nôtre ou une autre — et l'**identifiant** de la clé qui l'a ouverte. **Jamais la clé** |

Index : un index **unique partiel** sur `state = 'en_cours'` — au plus **une** récupération en cours sur la Forge, tenu par la base — et un index par Spark.

### `backup_read_key` (SPK-166, migration 031)

Une **clé de lecture** : la clé de sauvegarde d'une AUTRE Forge, gardée au coffre de celle-ci pour ouvrir ses archives sans la retaper. Gardée sur coche explicite et avec le mot de passe de garde — qui la détient lit tout ce que l'autre Forge a sauvegardé. Colonnes **propres**, jamais le catalogue
d'environnement (§67.4).

| Colonne | Sens |
|---|---|
| `id` | l'identifiant de la clé (douze hexadécimaux, une empreinte HMAC de la seule clé : il ne la retrouve pas, et c'est ce que `cles/<id>.verif` porte) |
| `key_enc` | la clé chiffrée par le coffre de la Forge (AES-256-GCM, `backup:read-key:<id>` en donnée associée : une ligne déplacée ne se déchiffre pas) |
| `created_at`, `created_by` | quand, et par qui |

### `backup_generation_snapshot` (SPK-162)

`generation_id` (`REFERENCES backup_generation ON DELETE CASCADE`), `snapshot_id` (l'`id`
de `snapshot` au moment de l'export), `name`, `created_at`, `size_bytes`, `stateful` ;
clé primaire `(generation_id, snapshot_id)`. **C'est elle qui donne la coche** : un
instantané est ✓ si son `id` figure ici pour la dernière génération `validee` de son
Spark. Aucune colonne `saved` n'est ajoutée à `snapshot`.

### `backup_job` (SPK-163) — la file persistante

`id` (`INTEGER` autoincrément), `kind` (`generation` · `verification_profonde` ·
`purge`), `spark_id`, `generation_id` (nullable), `state` (`en_attente` · `en_cours` ·
`termine` · `echoue`), `not_before`, `requested_by`, `requested_at`, `last_error`.
Un redémarrage de `sparkd` reprend les travaux `en_attente` et `en_cours`.

**Retour arrière** (à écrire avec chaque migration) : la destination, les générations et
la file sont des tables de registre ; les supprimer **ne touche pas au S3**. Les secrets
qu'elles portent partent avec elles : sans la clé de sauvegarde gardée par le
propriétaire, les archives du S3 deviennent illisibles (`docs/DAT.md` §67.4).

## 8 ter. `sla` et `snapshot.origin` : le SLA des instantanés (SPK-182, migration 023)

*Contrat écrit le 2026-11-18, avant le code ; livré par la migration
`023_sla_instantanes.sql`, dont le `down` supprime la politique et la colonne, jamais un
instantané.*

```sql
CREATE TABLE sla (
    spark_id         TEXT    PRIMARY KEY REFERENCES spark(id) ON DELETE CASCADE,
    enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    schedule         TEXT    NOT NULL,           -- crontab à cinq champs, lue en UTC
    retention_days   INTEGER CHECK (retention_days  IS NULL OR retention_days  BETWEEN 1 AND 3650),
    retention_count  INTEGER CHECK (retention_count IS NULL OR retention_count BETWEEN 1 AND 1000),
    next_run_at      TEXT,                       -- UTC, ISO 8601 ; NULL tant que suspendu
    last_run_at      TEXT,
    last_status      TEXT    CHECK (last_status IS NULL OR last_status IN ('ok', 'error', 'skipped')),
    last_error       TEXT,
    attempts         INTEGER NOT NULL DEFAULT 0, -- reprises de l'occurrence en cours
    created_at       TEXT    NOT NULL,
    updated_at       TEXT    NOT NULL,
    CHECK (retention_days IS NOT NULL OR retention_count IS NOT NULL)
);

ALTER TABLE snapshot ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual'
    CHECK (origin IN ('manual', 'sla'));
```

- **Un SLA par Spark** (`spark_id` est la clé). Supprimer le Spark supprime sa politique
  (`ON DELETE CASCADE`) ; **retirer la politique ne supprime aucun instantané**.
- **Au moins une rétention** : le `CHECK` l'impose dans la base, pas seulement dans l'API. Un SLA
  sans rétention accumulerait des instantanés qui comptent dans le quota du Spark (DAT §19.4).
- **`snapshot.origin`** porte la **provenance**, pas le nom : la rétention ne supprime que
  `origin = 'sla'`. Les lignes existantes valent `manual`, et rien ne les réécrit.
- Aucun secret, aucune valeur métier en dur : les bornes de rétention sont celles du `CHECK`.

## 8 quater. `health_check` et `health_result` : la santé d'un Spark (SPK-184, migration 024)

*Contrat écrit le 2026-11-18, avant le code ; livré par la migration `024_sante.sql`, dont le
`down` supprime les deux tables, jamais un Spark ni un instantané.*

```sql
CREATE TABLE health_check (
    id                    TEXT    PRIMARY KEY,
    spark_id              TEXT    NOT NULL REFERENCES spark(id) ON DELETE CASCADE,
    name                  TEXT    NOT NULL,
    kind                  TEXT    NOT NULL CHECK (kind IN ('http', 'script')),
    target                TEXT    NOT NULL,           -- http : domaine + chemin ; script : la commande
    expected              INTEGER NOT NULL,           -- http : statut ; script : code de sortie
    schedule              TEXT    NOT NULL,           -- crontab à cinq champs, UTC, écart ≥ 5 min
    threshold             INTEGER NOT NULL CHECK (threshold BETWEEN 1 AND 20),
    enabled               INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    state                 TEXT    NOT NULL DEFAULT 'unknown' CHECK (state IN
                              ('unknown', 'healthy', 'unstable', 'down', 'stopped')),
    consecutive_failures  INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    state_since           TEXT,
    next_run_at           TEXT,                       -- UTC ; NULL tant que suspendu
    last_run_at           TEXT,
    last_latency_ms       INTEGER,
    last_detail           TEXT,                       -- motif court, jamais un corps de réponse
    created_at            TEXT    NOT NULL,
    updated_at            TEXT    NOT NULL,
    UNIQUE (spark_id, name)
);

CREATE TABLE health_result (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    check_id    TEXT    NOT NULL REFERENCES health_check(id) ON DELETE CASCADE,
    run_at      TEXT    NOT NULL,
    ok          INTEGER NOT NULL CHECK (ok IN (0, 1)),
    latency_ms  INTEGER,
    detail      TEXT
);
CREATE INDEX health_result_par_sonde ON health_result (check_id, id);
```

- **Un nom par Spark** ; supprimer le Spark supprime ses sondes et leur historique.
- **`health_result` est borné** : au plus 100 relevés par sonde, les plus anciens supprimés à
  l'écriture. Une table qui grossit sans borne finit par peser plus que ce qu'elle surveille.
- **Aucun corps de réponse, aucune sortie de script complète n'est stockée** : `detail` est un motif
  court (`HTTP 503`, `délai dépassé`, `code de sortie 2`).
- **L'état « suspendu »** n'est pas un état : c'est `enabled = 0`. Une sonde suspendue garde son
  dernier état connu, daté.

## 9. `audit_log`

`id`, `ts`, `actor`, `actor_class`, `action`, `target_type`, `target_id`,
`payload` (JSON), `result` ∈ {`ok`, `denied`, `error`}, `message`.

`payload` est filtré avant écriture : aucune clé privée, aucun secret, aucun
en-tête d'authentification. Un refus d'admission est journalisé au même titre
qu'un succès — c'est précisément la trace qui manque toujours quand on en a
besoin.

### 9.1 `actor_class` et le verrou d'écriture (SPK-37, `docs/DAT.md` §21.6)

`actor_class` ∈ {`human`, `runtime`}, `NOT NULL`, défaut `runtime`.

Le défaut est `runtime` **délibérément** : une écriture qui oublierait de se
déclarer sera classée comme un événement de la machine, jamais comme un geste
humain. Se tromper dans ce sens fait perdre une attribution ; se tromper dans
l'autre en **fabriquerait** une, ce qui est bien pire.

`actor` reste `TEXT NOT NULL`. Sa valeur par défaut applicative devient `inconnu`
et non plus `responsable` : affirmer une identité que rien n'établit est un
mensonge, l'ignorance n'en est pas un.

**`UPDATE` et `DELETE` sont refusés par deux déclencheurs** — `audit_log_immuable_update`
et `audit_log_immuable_delete` — et non par convention de code. `INSERT` reste
libre. Le verrou protège de l'erreur, pas de `root`, qui peut supprimer les
déclencheurs : ce qui protège de `root` est l'ancre tenue ailleurs (§36.3, SPK-38).

Migration `005_journal_acteur`. Les lignes existantes reçoivent `runtime`, pour la
même raison que ci-dessus : leur acteur réel n'est pas connu, et le supposer humain
inventerait une attribution.

### 9.2 `entry_hash` et `prev_hash` (SPK-38, `docs/DAT.md` §36.9)

Deux colonnes `TEXT`, en hexadécimal minuscule, `NOT NULL` sur toute ligne écrite
après la migration `006_journal_chaine`.

- `entry_hash` : `sha256` de la sérialisation canonique de la ligne, `prev_hash`
  compris.
- `prev_hash` : l'`entry_hash` de la ligne précédente ; `GENESE` sur la première.

`id` **n'entre pas** dans l'empreinte : il est attribué par la base et un
`ROLLBACK` en consomme sans écrire. La vérification ne contrôle donc jamais la
continuité des `id` — un trou est normal, et une alerte fausse est la meilleure
façon de faire ignorer les vraies.

**Les lignes antérieures à la migration ne sont PAS chaînées rétroactivement.**
Recalculer leurs empreintes produirait une chaîne que rien n'atteste : elle
prouverait seulement que la migration sait calculer un `sha256`. La migration pose
donc une ligne de **point de contrôle** qui scelle l'état à cet instant, et la
chaîne commence là. Ce que le journal ne peut pas prouver, il ne le prétend pas.

Le défaut des deux colonnes est la chaîne vide, ce qui rend les lignes anciennes
reconnaissables : la vérification les traverse sans les juger, et le dit.

## 10. `schema_migration`

`version` (PK), `applied_at`, `checksum`. Le démarrage de `sparkd` échoue si une
migration appliquée a un checksum différent de celle présente dans le dépôt.

## 10 bis. `audit_log` : la signature d'un geste (SPK-40)

Migration `009_journal_signature.sql`.

| Colonne | Type | Contenu |
|---|---|---|
| `signature` | TEXT | la signature SSHSIG, armure comprise, ou `NULL` |
| `signed_bytes` | TEXT | les octets exacts signés (`docs/DAT.md` §36.10.3), ou `NULL` |
| `signature_version` | TEXT | la version de la forme sérialisée, ou `NULL` |

Les trois vont **ensemble ou pas du tout**, et un déclencheur l'impose. Une
signature sans ses octets ne se vérifie pas ; des octets sans signature
n'attestent rien. Une ligne qui porterait l'un sans l'autre affirmerait une
preuve qu'elle n'a pas.

Elles **n'entrent pas** dans l'empreinte de la chaîne (§9.2) : le champ retenu y
est figé, et l'y ajouter invaliderait toutes les lignes existantes. Chaîne et
signature sont indépendantes par construction — l'une couvre l'ordre et
l'intégrité, l'autre l'intention.

Une ligne produite par le **runtime** porte `NULL` aux trois (`docs/DAT.md` §36.4).

## 10 ter. `env_entry` : l'environnement d'un Spark (SPK-58)

Migration `010_environnement.sql`. Contrat complet : `docs/DAT.md` §43.9.

| Colonne | Type | Contenu |
|---|---|---|
| `id` | TEXT | clé primaire |
| `scope` | TEXT | `forge` ou `spark` |
| `spark_id` | TEXT | le Spark visé, `NULL` **si et seulement si** `scope = 'forge'` |
| `name` | TEXT | le nom de la variable, grammaire du shell `[A-Za-z_][A-Za-z0-9_]*` |
| `is_secret` | INTEGER | `0` ou `1` — **déclaré**, jamais deviné (`docs/DAT.md` §43.3) |
| `value` | TEXT | la valeur en clair, ou `NULL` si l'entrée est secrète |
| `value_enc` | TEXT | le chiffré AES-256-GCM, ou `NULL` si l'entrée ne l'est pas |
| `fingerprint` | TEXT | HMAC-SHA-256 tronqué, ou `NULL` |
| `updated_at` | TEXT | horodatage du dernier changement |

**Une table pour les deux portées.** Les deux niveaux du §43.6 partagent les
mêmes colonnes et les mêmes règles ; deux tables imposeraient d'écrire deux fois
la validation, le chiffrement et la résolution, puis de les faire diverger.

**L'unicité tient en deux index PARTIELS**, et c'est une contrainte de SQLite,
pas un choix de style : un `UNIQUE (scope, spark_id, name)` ne protégerait rien
au niveau Forge, SQLite tenant deux `NULL` pour distincts.

**Un déclencheur impose la cohérence des trois colonnes de valeur** : une entrée
secrète porte un chiffré et une empreinte et **aucune** valeur en clair ; une
entrée ordinaire l'inverse. Une ligne secrète qui porterait sa valeur en clair
serait exactement la fuite que l'unité existe pour empêcher — la base la refuse
plutôt que de compter sur le code appelant, comme au §10 bis pour la signature.

**Retour arrière** : le `down` supprime la table, donc les valeurs. Les secrets
sont perdus, et c'est irréversible même en réappliquant la migration : le
chiffré part avec la ligne.

## 10 quater. `env_selection` : ce qui descend, et où (SPK-64)

Migration `011_env_selection.sql`. Contrat : `docs/DAT.md` §43.6 révisé.

| Colonne | Type | Contenu |
|---|---|---|
| `spark_id` | TEXT | le Spark qui reçoit, `ON DELETE CASCADE` |
| `entry_id` | TEXT | l'entrée **du catalogue** cochée, `ON DELETE CASCADE` |
| `selected_at` | TEXT | horodatage de la case cochée |

Clé primaire `(spark_id, entry_id)` : cocher deux fois n'a pas de sens, et la clé
suffit à l'interdire. Le geste est donc **idempotent par construction**, ce qui
importe quand deux consoles cochent en même temps — aucune ne doit rougir pour un
état qu'elles voulaient toutes les deux.

**Pourquoi cette table existe.** Avant elle, toute entrée de portée `forge`
descendait dans **tous** les Sparks. Comme la valeur redevient en clair dans la
cellule (§43.5.1), définir un secret une fois à la Forge le déposait en clair dans
trente cellules — y compris celles qui n'en avaient aucun usage. Mesuré sur la
Forge réelle le 2026-08-21 : `SMTP_PASSWORD`, posé au niveau Forge, est arrivé
dans `/run/spark/secrets` d'un Spark qui ne l'avait jamais demandé.

**On référence l'identifiant, jamais le nom.** Renommer une entrée du catalogue
garde donc les cases cochées, et la supprimer les retire toutes par cascade —
sans quoi une case survivrait à ce qu'elle désigne.

**Un déclencheur refuse de cocher une entrée de portée `spark`.** Une entrée
propre à un Spark est déjà chez lui : la cocher n'aurait aucun sens et laisserait
croire à un second mécanisme. La contrainte porte sur une autre table, donc elle
ne peut pas s'écrire en `CHECK`.

**La migration coche l'existant.** Avant elle, chaque Spark recevait tout le
catalogue ; ne rien cocher aurait retiré, au premier geste suivant, des variables
dont des piles en marche dépendent. Le comportement observable ne change donc
**pas** au moment de la migration — ce sont les ajouts **suivants** qui cessent de
descendre tout seuls. Une correction de sécurité qui casse la production est un
mauvais échange.

**Retour arrière** : le `down` supprime la table. Les cases sont perdues, et
l'environnement effectif de chaque Spark **redevient** le catalogue entier — le
comportement d'avant SPK-64, donc le défaut qu'elle corrige. Un retour arrière
sur cette migration se décide en connaissance de cause.

## 10 quinquies. `spark_bootstrap_observation` : ce que l'amorçage a constaté (SPK-60)

Migration `012_briefing.sql`. Contrat : `docs/DAT.md` §44.3, §44.4 et §44.8.

| Colonne | Type | Contenu |
|---|---|---|
| `spark_id` | TEXT PK | Spark observé, `ON DELETE CASCADE` |
| `observed_at` | TEXT | date du relevé d'amorçage qui a produit le rapport |
| `openssh_version` | TEXT nullable | version d'`openssh-server` alors observée |
| `docker_version` | TEXT nullable | version de `docker-ce` alors observée |
| `compose_version` | TEXT nullable | version du greffon Compose alors observée |
| `docker_mode` | TEXT nullable | `enracine` ou `rootless`, si Docker est utilisable |
| `docker_uid` | INTEGER nullable | UID du compte rootless, **relevé** dans la cellule |
| `docker_gid` | INTEGER nullable | GID de son groupe primaire, relevé de même |
| `managed_items` | TEXT JSON | composants effectivement installés ou réparés par `sparkd` |
| `os_id` | TEXT nullable | distribution que la cellule déclarait alors (`ID` d'`os-release`) |
| `os_suite` | TEXT nullable | suite déclarée (`VERSION_CODENAME`) |
| `arch` | TEXT nullable | architecture relevée (`uname -m`) |

Une ligne est remplacée après chaque amorçage, parce qu'un relevé daté doit dire
ce qu'il a vu à cette date. `managed_items` conserve l'historique minimal des
composants que le plan de contrôle a posés : un composant seulement trouvé déjà
présent n'est jamais réécrit rétrospectivement comme « installé par sparkd ».
Cette donnée est informative et non une autorisation; son contenu sera de toute
façon visible dans une cellule dont le locataire est `root`.

Les trois dernières colonnes viennent de la migration `013_briefing_systeme.sql`
(SPK-85, `docs/DAT.md` §44.9.2). Elles sont **nullables et le restent** : une
ligne écrite avant cette migration n'a jamais porté ces valeurs, et les
reconstituer depuis l'état courant de la cellule contredirait le motif même de
cette table — un relevé daté dit ce qu'il a vu à cette date. Elles se remplissent
au premier amorçage suivant.

L'architecture y figure parce qu'elle décide des images qu'une pile peut tirer, et
qu'elle n'est lisible que **depuis** la cellule : celui qui prépare le
déploiement ailleurs ne peut ni la lire ni la deviner (§44.9.2).

La cascade est nécessaire : un briefing sans Spark n'a aucun sens et ne doit pas
survivre à la libération de ses ressources.

`docker_uid` et `docker_gid` viennent de la migration `015_identite_rootless.sql`
(SPK-94, `docs/DAT.md` §42.2 ter). Elles ne sont écrites que lorsque `docker_mode`
vaut `rootless` : un compte présent sans démon utilisable ne donne pas plus
d'identité qu'il ne donne de mode (§42.2 bis), et les inventer ferait poser des
permissions au nom d'un compte qui ne sert pas.

Elles sont **relevées, jamais calculées**. `useradd` ne garantit aucun UID
particulier, et le §44.9.2 pose déjà que ce qui appartient à la cellule se lit
depuis la cellule. Les projections d'environnement et de briefing les relisent ici
pour poser `root:spark-docker`, plutôt que d'exécuter un `id` à chaque écriture.

## 10 sexies. `metric_sample` : l'historique d'usage (SPK-93)

Migration `014_metriques_historique.sql`. Contrat : `docs/DAT.md` §52, et §20 pour
la nature de chaque grandeur.

| Colonne | Type | Contenu |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | ordre d'écriture |
| `spark_id` | TEXT NOT NULL | Spark relevé, `ON DELETE CASCADE` |
| `sampled_at` | TEXT NOT NULL | horodatage UTC ISO-8601 du relevé |
| `state` | TEXT NOT NULL | état du Spark **au moment du relevé** |
| `window_seconds` | REAL nullable | fenêtre sur laquelle les taux sont calculés |
| `cpu_used` | REAL nullable | part de CPU consommée, en cœurs |
| `memory_bytes` | INTEGER nullable | mémoire résidente |
| `disk_bytes` | INTEGER nullable | occupation du disque racine, instantanés compris |
| `net_rx_bps` | INTEGER nullable | débit entrant sur `eth0`, en bits par seconde |
| `net_tx_bps` | INTEGER nullable | débit sortant sur `eth0`, en bits par seconde |

Deux index : `(spark_id, sampled_at)` sert les deux routes de lecture, `(sampled_at)`
sert la purge. Aucun des deux n'est optionnel à sept jours de rétention.

**Toutes les colonnes de mesure sont nullables, et c'est le cœur du contrat.**
`NULL` y signifie « non mesuré », jamais « zéro » (`docs/DAT.md` §20.1). Trois cas
l'écrivent, et le §52.3 les énumère : un Spark qui ne tourne pas n'a aucune
mesure ; un premier relevé n'a pas de fenêtre, donc ni CPU ni réseau, mais bien
une mémoire et un disque ; un compteur qui a reculé — la cellule a redémarré —
rend le taux indisponible sans invalider les grandeurs instantanées.

`state` est écrit à chaque ligne parce qu'une ligne sans mesure et une **absence**
de ligne ne disent pas la même chose (§52.4). La première est un fait sur le
Spark, la seconde un fait sur la Forge : personne ne relevait. Sans cette colonne
les deux seraient indiscernables, et un arrêt planifié se lirait comme une panne
du plan de contrôle.

Aucune écriture ne vient d'une route HTTP : la table n'est alimentée que par
l'historien, et vidée que par sa purge. Il n'existe pas de geste qui efface
sélectivement une période — un historique qu'on peut trouer ne prouve rien.

La cascade suit le §14.4 : la suppression d'un Spark rend ses ressources, et
emporte ses mesures. Conserver la consommation d'un Spark qui n'existe plus ne
répondrait à aucune question qu'on puisse encore poser.

## 10 septies. `spark_note` : les trois notes d'un Spark (SPK-104)

Migration `017_notes_spark.sql`. Contrat : `docs/DAT.md` §54, et §54.4 pour la
raison de sa forme.

| Colonne | Type | Contenu |
|---|---|---|
| `spark_id` | TEXT | le Spark visé, `ON DELETE CASCADE` |
| `note_id` | TEXT | `readme`, `contributors` ou `install` |
| `body` | TEXT | le texte, en clair, tel qu'il a été écrit |
| `revision` | INTEGER | avance de 1 à chaque écriture, quelle qu'en soit l'origine |
| `origin` | TEXT | `console` ou `suggestion` — d'où vient la révision courante |
| `updated_at` | TEXT | horodatage de cette écriture |

Clé primaire `(spark_id, note_id)` : une note par sujet et par Spark. Une ligne
n'existe qu'à partir de la première écriture — **une note jamais écrite n'a pas de
ligne**, et l'API rend alors un texte vide en révision `0`. C'est la distinction
du §14.6 du design system portée jusqu'au schéma : « personne n'a encore écrit »
n'est pas « quelqu'un a écrit une chaîne vide », et les deux se lisent
différemment à l'écran.

`origin` est **contrainte** à ces deux valeurs par un `CHECK`, comme `note_id` à
ses trois. Ce sont des états du produit, pas du texte libre : une troisième
origine apparue par erreur ferait afficher une provenance que l'écran ne sait pas
traduire.

**Il n'y a PAS d'empreinte de projection**, et c'est une décision révisée le jour
même de l'écriture de cette section (`docs/DAT.md` §54.4). La première rédaction
faisait des notes des fichiers **à double sens**, réconciliés contre la cellule,
ce qui exigeait de retenir l'empreinte du dernier texte posé. Le §55 a remplacé ce
mécanisme par un canal unique — le fichier `.?` — et les notes sont redevenues ce
que tout le reste est déjà : une **projection** du registre. Il n'y a donc plus
rien à comparer, et la colonne n'a jamais existé ailleurs que dans une
spécification corrigée avant son implémentation.

`revision` reste, et sert à la console : un enregistrement portant une révision
dépassée est refusé en `409` plutôt que d'écraser en silence ce qu'un autre
onglet, ou une suggestion acceptée entre-temps, venait d'écrire (§54.9).

**Le texte n'est pas chiffré**, contrairement à `env_entry.value_enc`. C'est
délibéré et cohérent : une note est faite pour être lue, copiée et collée vers un
tiers, et le §54.6 refuse précisément qu'une valeur de secret y entre. Chiffrer un
texte dont la raison d'être est d'être publié donnerait une garantie fausse.

**Retour arrière** : le `down` supprime la table, donc les notes.

La cascade suit le §14.4 : un Spark supprimé emporte ses notes, comme il emporte
son briefing et son environnement.

**Les suggestions du §55 n'ont AUCUNE table**, et n'en auront pas : le fichier
`.?` dans la cellule EST l'état de la proposition. Un registre qui en tiendrait
une copie aurait à la garder d'accord avec un fichier que le locataire réécrit
quand il veut — exactement la divergence que le §44.8 interdit ailleurs.

## 10 octies. `project` et `spark_project` : ranger les Sparks (SPK-116)

Migration `020_projets`. Un projet range ; il n'a aucun effet sur un Spark
(`docs/DAT.md` §61.1).

| Colonne de `project` | Type | Contrainte |
|---|---|---|
| `id` | TEXT | clé primaire, identifiant opaque |
| `name` | TEXT | `NOT NULL`, 1 à 40 caractères, `UNIQUE COLLATE NOCASE` — ne replie que l'ASCII ; le service compare aussi les noms repliés (`casefold`) |
| `created_at` | TEXT | ISO 8601 UTC |

| Colonne de `spark_project` | Type | Contrainte |
|---|---|---|
| `spark_id` | TEXT | `REFERENCES spark(id) ON DELETE CASCADE` |
| `project_id` | TEXT | `REFERENCES project(id) ON DELETE CASCADE` |
| | | clé primaire `(spark_id, project_id)` |

**Les deux `CASCADE` sont la règle du responsable** : supprimer un projet retire
ses adhésions et ne touche aucun Spark ; supprimer un Spark retire les siennes
et ne touche aucun projet.

Un index `spark_project_by_project` sert la lecture d'un projet et sa
suppression.

Retour arrière : le `@down` supprime les deux tables. Seul le rangement est
perdu ; aucun Spark n'en dépend.

## 10 nonies. `env_delivery` : quand le contenu déposé a changé (SPK-211)

Migration `035_env_delivery.sql`. Contrat : `docs/DAT.md` §43.7 bis.2.

| Colonne | Type | Contrainte |
|---|---|---|
| `spark_id` | TEXT | `REFERENCES spark(id) ON DELETE CASCADE` |
| `path` | TEXT | `NOT NULL`, `CHECK (path IN ('/etc/spark/env', '/run/spark/secrets'))` |
| `fingerprint` | TEXT | `NOT NULL` : HMAC-SHA-256 du contenu rendu, clé de la Forge (§43.9.3) |
| `changed_at` | TEXT | ISO 8601 UTC, **nul** tant qu'aucun changement n'a été constaté |
| `recorded_at` | TEXT | `NOT NULL`, ISO 8601 UTC du dernier dépôt réussi |
| | | clé primaire `(spark_id, path)` |

**Une ligne par Spark et par fichier**, réécrite à chaque dépôt réussi :
`fingerprint` et `recorded_at` toujours, `changed_at` seulement quand
l'empreinte diffère de la précédente. Le fichier de confort (§43.1) n'y figure
pas : aucun conteneur ne le lit par `env_file:`.

**`changed_at` nul n'est pas « jamais changé »** : c'est « pas de changement
constaté depuis que le registre retient l'empreinte ». La première ligne d'un
Spark — à sa création, ou au premier dépôt après la migration — naît donc nulle,
pour qu'une mise à jour du produit ne marque pas tous les conteneurs d'une Forge
« À recréer » sur une ignorance (§43.7 bis.2).

**L'empreinte ne quitte pas `sparkd`.** Elle est calculée avec la clé de la Forge
— un hachage nu d'un fichier de secrets court se retrouverait par force brute —
et l'API ne rend que `changed_at`.

**La migration ne crée aucune ligne** : le premier dépôt les crée, et le veilleur
des démarrages (§43.5.3) dépose dans chaque cellule en marche au démarrage de
`sparkd`.

Retour arrière : le `@down` supprime la table. Seul le repère « À recréer » est
perdu ; aucun fichier déposé ni aucune valeur n'en dépend. Remontée, la table
renaît vide, donc sans repère jusqu'au changement suivant.

## 11. Retour arrière

Chaque migration fournit son `down`. Lorsqu'un retour arrière est impossible sans
perte, la migration le documente explicitement dans son en-tête et le contrat de
déploiement `docs/PROD_MIGRATIONS.md` le signale.

## 11 bis. `forge` : les deux termes de la réserve mémoire

`memory_reserve_bytes` porte la **somme** de ce qui est soustrait à `MemTotal`.
La migration `002_part_arc` ajoute les deux termes séparément :

| Colonne | Sens |
|---|---|
| `memory_arc_bytes` | plafond de l'ARC ZFS relevé sur le module (`docs/DAT.md` §16.2) |
| `memory_margin_bytes` | marge d'exploitation configurée (`SPARKD_MEMORY_RESERVE`) |

Motif : la somme seule ne dit pas **laquelle des deux vannes tourner**. Un
exploitant qui lit « 76,2 Gio allouables » sur une machine de 94 Gio doit pouvoir
choisir entre abaisser `zfs_arc_max` et abaisser `SPARKD_MEMORY_RESERVE`.

Les deux colonnes valent `0` par défaut : une base existante conserve sa réserve
totale, et le prochain relevé de topologie renseigne le détail. Aucune donnée
n'est perdue et aucune valeur n'est devinée.

## 11 ter. `forge.network_source` : un débit mesuré, ou déclaré (SPK-135)

Migration `021_source_debit`. Une colonne :

| Colonne | Type | Sens |
|---|---|---|
| `network_source` | TEXT NOT NULL, défaut `measured`, `CHECK IN ('measured', 'declared')` | d'où vient `network_total_bps` : un port qui annonce son débit, ou `SPARKD_NETWORK_CAPACITY_MBIT` faute d'un tel port (`docs/DAT.md` §5.3 bis) |

Motif : une capacité que personne n'a mesurée ne doit pas se lire comme une
mesure. La colonne dit laquelle des deux l'écran affiche.

Une base existante reçoit `measured` : jusqu'ici, un débit n'entrait au registre
que mesuré — le relevé refusait sinon. Aucune valeur n'est devinée. Le `down`
retire la colonne ; il est sans perte tant qu'aucun relevé n'a retenu de débit
déclaré, et il ne perd que la **source** sinon, jamais le débit.

## 11 quater. `egress_rule` et `spark.egress_filtered` : ce qui sort d'un Spark (SPK-193)

Migration `032_sortie` (`docs/DAT.md` §78.5, §78.5 bis). Une liste blanche : le **socle** de la Forge et les règles
propres à chaque Spark. Ce qui n'y est pas est refusé par l'ACL d'Incus d'un Spark **filtré** (§78.6).

| Colonne | Type | Sens |
|---|---|---|
| `id` | TEXT PRIMARY KEY | stable ; le socle posé par la migration porte `socle-tcp-22`, `socle-tcp-80`, `socle-tcp-443`, `socle-icmp` |
| `scope` | TEXT NOT NULL, `CHECK IN ('forge', 'spark')` | `forge` : le socle, pour tous ; `spark` : une règle du Spark |
| `spark_id` | TEXT, `REFERENCES spark(id) ON DELETE CASCADE` | `NULL` si et seulement si `scope = 'forge'` (`CHECK`) |
| `protocol` | TEXT NOT NULL, `CHECK IN ('tcp', 'udp', 'icmp')` | |
| `ports` | TEXT | `587`, `8000-8100`, `25,465,587`, normalisé par le service ; `NULL` si et seulement si `icmp` (`CHECK`) |
| `destination` | TEXT | un CIDR IPv4 ; `NULL` = toute adresse |
| `label` | TEXT NOT NULL, défaut `''` | une ligne, 120 caractères au plus (borne du service) |
| `origin` | TEXT NOT NULL, `CHECK IN ('console', 'suggestion', 'seed')` | qui l'a posée |
| `created_at` | TEXT NOT NULL | |

**L'unicité** porte sur `(scope, COALESCE(spark_id, ''), protocol, COALESCE(ports, ''), COALESCE(destination, ''))` :
SQLite tient deux `NULL` pour distincts, et `tcp 587` vers « toute adresse » se serait posée deux fois. Le service va
plus loin : une règle qu'une autre couvre déjà n'est pas écrite (« déjà ouverte », §78.7).

**`spark.egress_filtered`** — INTEGER NOT NULL, défaut `1`. La migration 032 l'ajoute à `1`, puis pose `0` sur toutes
les lignes déjà là ; la migration **033** (`033_sortie_parc`, SPK-202) les passe toutes à `1` : **le parc existant est
filtré**, et `sparkd` attache les ACL au démarrage (§78.5 bis, arbitrage 4 du §78.3). Le retour arrière de la 033 ne
défait rien, et c'est voulu : il ne sait pas quels Sparks étaient non filtrés avant. Une récupération depuis une fiche
d'avant la sortie pose `0` (§78.15).

Les règles du Spark voyagent dans la fiche de sauvegarde (§67.2, `TABLES_DE_LA_FICHE`) ; le socle, non.

Le `down` supprime la table et la colonne. Les ACL déjà posées dans Incus restent : `docs/PROD_MIGRATIONS.md` OP-63 dit
comment les détacher.

## 12. Mécanique des migrations

Le §11 dit que chaque migration fournit son `down` ; le §10 dit que le démarrage
échoue sur un checksum divergent. Cette section fixe le reste, qui était
implicite et que le code ne peut pas inventer.

### 12.1 Fichiers

```
services/sparkd/src/sparkd/schema/NNN_intitule.sql
```

Les fichiers vivent **à l'intérieur du paquet**, et non à côté. Placés hors du
paquet, ils ne suivent pas l'installation : `sparkd` démarre alors sans aucune
migration, et chaque requête échoue ensuite sans que rien ne désigne la cause.
Un dossier de migrations absent est donc une erreur d'installation, signalée
comme telle au démarrage — jamais interprétée comme « aucune migration ».

`NNN` est la version, entière, sur trois chiffres, à partir de `001`. L'ordre
d'application est l'ordre numérique. Une version ne se réutilise ni ne se
renumérote : elle est citée par `schema_migration` dans les bases déjà migrées.

Un fichier porte les deux sens, séparés par des marqueurs sur une ligne :

```sql
-- @up
CREATE TABLE ...;

-- @down
DROP TABLE ...;
```

`-- @up` est obligatoire. `-- @down` l'est aussi ; lorsqu'un retour arrière est
impossible sans perte, la section existe quand même et contient uniquement :

```sql
-- @down
-- IRREVERSIBLE: <raison>
```

Le moteur refuse alors le retour arrière au lieu de l'exécuter à moitié, et
`docs/PROD_MIGRATIONS.md` le signale.

### 12.2 Checksum

`sha256` du contenu intégral du fichier, en hexadécimal. Il couvre les deux
sections : modifier un `down` déjà appliqué est une dérive au même titre que
modifier un `up`.

### 12.3 Application

Une migration s'applique dans **une seule transaction**, qui contient à la fois
ses instructions et l'insertion de sa ligne dans `schema_migration`. Une
migration interrompue ne laisse donc jamais un schéma à moitié migré sans trace :
soit la transaction passe entière, soit rien.

### 12.3 bis Reconstruire une table parente : les clés étrangères suspendues (SPK-152)

SQLite ne modifie pas une contrainte `CHECK` existante : il faut **reconstruire**
la table. `spark` est parente d'une quinzaine de tables en `ON DELETE CASCADE` ;
avec les clés étrangères actives, `DROP TABLE spark` vide d'abord la table, et la
cascade emporte les notes, les routes, les ports, l'historique de chaque Spark.

La procédure est celle que SQLite documente pour les changements de schéma
qu'`ALTER TABLE` ne sait pas faire (« Making Other Kinds Of Table Schema
Changes ») :

1. `PRAGMA foreign_keys = OFF` — **hors transaction** : à l'intérieur, la
   directive est sans effet ;
2. dans la transaction de la migration : créer la nouvelle table, y copier les
   lignes, supprimer l'ancienne, renommer la nouvelle, recréer index et
   déclencheurs ;
3. `PRAGMA foreign_key_check` **avant** la validation : une seule ligne rendue
   annule la migration entière ;
4. valider, puis `PRAGMA foreign_keys = ON` — même en cas d'échec.

Une migration le demande par une ligne de sa section `@up` :

```sql
-- @cles-etrangeres: suspendues
```

Le moteur ne suspend rien sans elle, et la ligne fait partie du checksum (§12.2).
Le sens `@down` suit la même règle quand il reconstruit.

Éprouvé le 2026-10-06 sur une copie du registre migré jusqu'à 021 (SQLite
3.46.1) : les lignes filles restent, la cascade fonctionne de nouveau après
coup, `foreign_key_check` ne rend rien.

### 12.4 Vérification au démarrage

Avant de servir, `sparkd` compare les migrations enregistrées aux fichiers du
dépôt et **refuse de démarrer** si :

- une migration enregistrée n'a plus de fichier — la base a été migrée par un
  autre code que celui-ci ;
- un checksum diverge — le fichier a été modifié après application ;
- une migration non appliquée précède une migration appliquée — un trou dans la
  séquence signale des historiques divergents fusionnés.

Ces trois refus disent la même chose : le schéma réel n'est plus celui que le
code croit. Continuer produirait des erreurs plus loin, plus difficiles à
rattacher à leur cause.

### 12.5 Pragmas de connexion

Toute connexion pose, dans cet ordre :

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
```

`foreign_keys` mérite d'être appelé par son nom : **SQLite ne l'active pas par
défaut**, et le fait par connexion, pas par base. Un modèle aussi riche en clés
étrangères que celui-ci les verrait silencieusement ignorées — un `spark_id`
pointant vers rien s'insérerait sans un mot. C'est la valeur par défaut la plus
coûteuse de SQLite, et la seule ligne de cette liste qui change la correction et
non la performance.


## 11. `notify_channels` — la configuration des canaux d'alerte (SPK-62, §47.3)

**Une seule ligne**, contrainte par `CHECK (id = 1)`. Le §47.3 décide **deux
canaux** — un webhook et un SMTP, activables séparément —, pas N canaux du même
genre. Une table de lignes libres inviterait à en poser trois, et il faudrait
alors décider ce que « l'échec de l'un n'empêche pas l'autre » veut dire à trois.
La contrainte rend cette question impossible à poser par accident.

La ligne est **posée par la migration elle-même**, de sorte que l'écran lise
toujours un état et jamais une absence de ligne : « aucun canal » se dit par
`enabled = 0`, ce qui est un fait ; une table vide serait une question sans
réponse (§14.6).

| Colonne | Ce qu'elle porte |
|---|---|
| `guard_hash`, `guard_salt`, `guard_params`, `guard_set_at` | le mot de passe du §47.3.3, **même mécanisme que la protection d'un Spark** (§35.3) — `scrypt`, sel propre, empreinte seule. `NULL` tant qu'aucun n'a été fixé : le premier usage le pose |
| `webhook_enabled` / `webhook_url` / `webhook_template` | `enabled` est distinct de « configuré » : on garde une URL en la désactivant, sans avoir à la retaper |
| `smtp_*` | serveur, port, TLS, compte, expéditeur, destinataire |
| `smtp_password_secret` | le mot de passe SMTP **scellé** (AES-256-GCM, clé de la Forge, donnée associée `notify.smtp.password`, §47.3.2 point 4) — le chiffré, jamais la valeur en clair, et **pas** le nom d'une entrée du catalogue (une entrée de portée Forge serait proposée aux Sparks). Aucune migration : la colonne existe depuis 016 |

**L'URL du webhook ne sort jamais de l'API**, même en lecture : elle EST un
secret — qui la détient écrit dans le salon. `GET /v1/notify/channels` rend son
**hôte**, de quoi reconnaître le canal sans pouvoir s'en servir.
