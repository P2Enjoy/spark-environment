-- @spec docs/BACKLOG.md#SPK-161 · docs/SCHEMA.md §8 bis (`forge.uid`, `backup_target`) ·
--       docs/DAT.md §67.3 (`<uid_forge>`), §67.4 (la clé de sauvegarde), §67.5 (le modèle de
--       données), §67.6 (la destination : cinq états, la batterie V1 à V12)
--
-- Une Forge reçoit un identifiant STABLE (`forge.uid`) : `forge.id` vaut toujours 1 et ne distingue
-- pas deux Forges qui partagent un bucket (§67.3). Il est posé pour la ligne qui existe déjà, posé
-- pour toute ligne à venir, et ne change plus — l'identifiant d'une archive qu'une autre Forge
-- retrouve ne doit pas dériver.
--
-- `backup_target` est UNE SEULE LIGNE, posée ici : « aucune destination » est un fait
-- (`state = 'non_configuree'`), pas une absence de ligne — comme `notify_channels` (016). Elle porte
-- les identifiants du S3 et la clé de sauvegarde CHIFFRÉS dans des colonnes à elle, jamais dans
-- `env_entry` : une entrée du catalogue est à une coche de l'environnement d'un Spark (§43.6), et un
-- accès à toutes les archives ne doit jamais l'être (§67.4).
--
-- L'ancienne table `backup` n'a jamais été écrite ni lue par le code, et elle avait un
-- `ON DELETE CASCADE` vers `spark` : une archive disparaissait avec son Spark, au moment précis où
-- on en a besoin (§67.5). Elle est supprimée ; le retour arrière la recrée, vide.
--
-- Le retour arrière supprime la destination et ses secrets : le S3 n'est PAS touché, mais sans la clé
-- de sauvegarde gardée par le propriétaire, ses archives deviennent illisibles (§67.4).

-- @up
ALTER TABLE forge ADD COLUMN uid TEXT;
UPDATE forge SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
CREATE UNIQUE INDEX forge_uid ON forge (uid);

-- Une ligne de Forge posée plus tard (`inventory.py` l'INSÈRE au premier relevé) reçoit son uid.
CREATE TRIGGER forge_uid_pose AFTER INSERT ON forge WHEN NEW.uid IS NULL
BEGIN
    UPDATE forge SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id;
END;

CREATE TRIGGER forge_uid_immuable BEFORE UPDATE OF uid ON forge
WHEN OLD.uid IS NOT NULL AND NEW.uid IS NOT OLD.uid
BEGIN
    SELECT RAISE(ABORT, 'forge.uid est immuable');
END;

CREATE TABLE backup_target (
    id                       INTEGER PRIMARY KEY CHECK (id = 1),
    state                    TEXT    NOT NULL DEFAULT 'non_configuree' CHECK (state IN
                                 ('non_configuree', 'a_finaliser', 'saine', 'degradee', 'desactivee')),
    state_since              TEXT,
    state_cause              TEXT,

    endpoint_url             TEXT,
    region                   TEXT,
    bucket                   TEXT,
    prefix                   TEXT,
    addressing               TEXT    NOT NULL DEFAULT 'auto' CHECK (addressing IN ('auto', 'path', 'virtual')),
    access_key_id            TEXT,
    secret_key_enc           TEXT,

    backup_key_enc           TEXT,
    backup_key_id            TEXT,
    backup_key_shown_at      TEXT,
    backup_key_confirmed_at  TEXT,

    bandwidth_limit_mbit     INTEGER NOT NULL DEFAULT 0 CHECK (bandwidth_limit_mbit >= 0),

    last_check_at            TEXT,
    next_check_at            TEXT,
    last_ok_at               TEXT,
    last_check_report        TEXT,
    last_reminder_at         TEXT,

    -- Le mot de passe de garde : le MÊME mécanisme que `notify_channels` (§35.3, §47.3.3), un mot de
    -- passe propre. NULL tant que le premier usage ne l'a pas posé.
    guard_hash               TEXT,
    guard_salt               TEXT,
    guard_params             TEXT,
    guard_set_at             TEXT,

    updated_at               TEXT    NOT NULL,
    updated_by               TEXT
);

INSERT INTO backup_target (id, updated_at, updated_by)
VALUES (1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 'migration 025');

DROP TABLE backup;

-- @down
CREATE TABLE backup (
    id          TEXT    PRIMARY KEY,
    spark_id    TEXT    NOT NULL REFERENCES spark(id) ON DELETE CASCADE,
    path        TEXT    NOT NULL,
    created_at  TEXT    NOT NULL,
    size_bytes  INTEGER CHECK (size_bytes IS NULL OR size_bytes >= 0),
    checksum    TEXT
);
DROP TABLE backup_target;
DROP TRIGGER forge_uid_immuable;
DROP TRIGGER forge_uid_pose;
DROP INDEX forge_uid;
ALTER TABLE forge DROP COLUMN uid;
