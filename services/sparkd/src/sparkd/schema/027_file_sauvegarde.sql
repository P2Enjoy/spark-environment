-- @spec docs/BACKLOG.md#SPK-163 · docs/SCHEMA.md §8 bis (`backup_job`) · docs/DAT.md §67.7 (sauvegarder d'office, ressayer :
--       la file est au registre, un redémarrage de `sparkd` reprend)
--
-- La FILE PERSISTANTE des travaux de la sauvegarde externe. Un travail `generation` référence la génération qu'il produit
-- (`backup_generation`, SPK-162) ; `verification_profonde` et `purge` (SPK-165) la partageront. Le calme de 10 minutes après un
-- instantané et le délai d'une reprise s'écrivent ici — `not_before` —, et non dans la mémoire d'un fil : un redémarrage les retrouve.
--
-- Aucune clé étrangère vers `spark` : un travail peut survivre à son Spark (et alors échouer, `instance_absente`, au lieu de
-- disparaître en silence). Au plus UN travail de génération ouvert par Spark, tenu par la base : plusieurs instantanés voisins
-- partagent un export (§67.7), ils ne font pas plusieurs files.
--
-- Le retour arrière supprime la file : les générations déjà produites, et le S3, ne sont pas touchés.

-- @up
CREATE TABLE backup_job (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    kind           TEXT    NOT NULL CHECK (kind IN ('generation', 'verification_profonde', 'purge')),
    spark_id       TEXT,
    generation_id  TEXT,
    state          TEXT    NOT NULL DEFAULT 'en_attente' CHECK (state IN ('en_attente', 'en_cours', 'termine', 'echoue')),
    not_before     TEXT    NOT NULL,
    requested_by   TEXT,
    requested_at   TEXT    NOT NULL,
    last_error     TEXT
);

CREATE INDEX backup_job_a_servir ON backup_job (state, not_before, requested_at, id);

-- Une seule demande de génération ouverte par Spark.
CREATE UNIQUE INDEX backup_job_une_generation_ouverte ON backup_job (spark_id)
    WHERE kind = 'generation' AND state IN ('en_attente', 'en_cours');

-- @down
DROP INDEX backup_job_une_generation_ouverte;
DROP INDEX backup_job_a_servir;
DROP TABLE backup_job;
