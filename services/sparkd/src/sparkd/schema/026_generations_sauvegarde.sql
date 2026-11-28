-- @spec docs/BACKLOG.md#SPK-162 · docs/SCHEMA.md §8 bis (`backup_generation`, `backup_generation_snapshot`) ·
--       docs/DAT.md §67.2 (la règle de remplacement), §67.3 (l'identifiant d'une génération), §67.5 (aucune
--       clé étrangère vers `spark` ; au plus une génération en cours)
--
-- Une GÉNÉRATION est un export complet d'un Spark, avec son manifeste (§67.2). Elle vit AUSSI LONGTEMPS QUE
-- SON ARCHIVE, pas que son Spark : l'ancienne table `backup` avait `ON DELETE CASCADE`, et une archive
-- disparaissait donc avec le Spark qu'elle devait sauver. Ici aucune clé étrangère vers `spark` — c'est ce
-- qui permet de récupérer un Spark détruit (§67.11).
--
-- « Au plus une génération `en_cours` sur toute la Forge » (§67.7 : un export lit un disque mécanique et tient
-- le lien partagé) est tenu PAR LA BASE, par un index unique partiel, pas par la seule vigilance du fil.
--
-- Le retour arrière supprime les deux tables : ce sont des tables de registre, le S3 n'est PAS touché. Les
-- archives restent lisibles avec la clé de sauvegarde ; l'inventaire se relit sur le S3 (§67.10).

-- @up
CREATE TABLE backup_generation (
    id                TEXT    PRIMARY KEY,
    forge_uid         TEXT    NOT NULL,
    spark_id          TEXT    NOT NULL,
    spark_name        TEXT    NOT NULL,
    origin            TEXT    NOT NULL DEFAULT 'locale' CHECK (origin IN ('locale', 'distante')),
    state             TEXT    NOT NULL CHECK (state IN ('planifiee', 'en_cours', 'validee', 'echouee', 'supprimee')),
    step              TEXT    CHECK (step IS NULL OR step IN ('preparation', 'export', 'envoi', 'validation')),
    requested_at      TEXT    NOT NULL,
    started_at        TEXT,
    committed_at      TEXT,
    export_key        TEXT,
    manifest_key      TEXT,
    size_plain        INTEGER CHECK (size_plain IS NULL OR size_plain >= 0),
    size_encrypted    INTEGER CHECK (size_encrypted IS NULL OR size_encrypted >= 0),
    sha256            TEXT,
    key_id            TEXT,
    incus_version     TEXT,
    zfs_version       TEXT,
    spark_state       TEXT,
    error_cause       TEXT,
    error_message     TEXT,
    attempts          INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at   TEXT
);

-- « La dernière génération validée d'un Spark » : le plus grand identifiant (triable par le temps).
CREATE INDEX backup_generation_par_spark ON backup_generation (spark_id, state, id);

-- Au plus UNE génération en cours sur la Forge : la base le refuse, pas seulement le code.
CREATE UNIQUE INDEX backup_generation_une_en_cours ON backup_generation (state) WHERE state = 'en_cours';

CREATE TABLE backup_generation_snapshot (
    generation_id  TEXT    NOT NULL REFERENCES backup_generation(id) ON DELETE CASCADE,
    snapshot_id    TEXT    NOT NULL,
    name           TEXT    NOT NULL,
    created_at     TEXT    NOT NULL,
    size_bytes     INTEGER CHECK (size_bytes IS NULL OR size_bytes >= 0),
    stateful       INTEGER NOT NULL DEFAULT 0 CHECK (stateful IN (0, 1)),
    PRIMARY KEY (generation_id, snapshot_id)
);

-- @down
DROP TABLE backup_generation_snapshot;
DROP INDEX backup_generation_une_en_cours;
DROP INDEX backup_generation_par_spark;
DROP TABLE backup_generation;
