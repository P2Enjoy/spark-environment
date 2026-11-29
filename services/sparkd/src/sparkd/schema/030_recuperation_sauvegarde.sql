-- @spec docs/BACKLOG.md#SPK-166 · docs/SCHEMA.md §8 bis (`backup_recovery`) · docs/DAT.md §67.11 (la récupération : un travail en arrière-plan,
--       une seule à la fois, son rapport ligne par ligne ; une génération vit aussi longtemps que son archive, §67.5)
--
-- Une RÉCUPÉRATION : ce qu'on a demandé de rétablir depuis une sauvegarde externe, où elle en est, et ce qu'elle a rapporté. Aucune clé étrangère vers
-- `spark` : le Spark récupéré peut disparaître (détruit de nouveau) sans que l'histoire de sa récupération disparaisse avec lui — comme les générations.
-- Au plus UNE récupération en cours sur la Forge, tenu par la base (un index unique partiel), comme `backup_generation_une_en_cours` : un import tient le lien
-- et le disque, deux à la fois n'ajoutent rien. Une récupération `en_cours` que le démarrage de `sparkd` retrouve est celle d'un processus mort : elle passe
-- `echouee` (on la RELANCE, on ne la reprend pas à mi-chemin : un import ne se reprend pas).
--
-- Le rapport est un JSON BORNÉ (les lignes de la fiche, ce qui est rétabli, ce qui ne l'a pas été et pourquoi) : jamais un secret, jamais une clé.
-- Le retour arrière supprime la table : le S3 n'est pas touché (récupérer ne l'écrit jamais), les Sparks récupérés restent.

-- @up
CREATE TABLE backup_recovery (
    id               TEXT    PRIMARY KEY,
    spark_id         TEXT    NOT NULL,
    source_spark_id  TEXT    NOT NULL,
    generation_id    TEXT    NOT NULL,
    spark_name       TEXT    NOT NULL,
    snapshot         TEXT,
    state            TEXT    NOT NULL CHECK (state IN ('en_cours', 'terminee', 'echouee')),
    step             TEXT    CHECK (step IS NULL OR step IN ('controles', 'registre', 'import', 'instantanes', 'fiche', 'termine')),
    report           TEXT,
    error_cause      TEXT,
    error_message    TEXT,
    requested_by     TEXT,
    requested_at     TEXT    NOT NULL,
    finished_at      TEXT
);

CREATE UNIQUE INDEX backup_recovery_une_en_cours ON backup_recovery (state) WHERE state = 'en_cours';
CREATE INDEX backup_recovery_par_spark ON backup_recovery (source_spark_id, requested_at);

-- @down
DROP INDEX backup_recovery_par_spark;
DROP INDEX backup_recovery_une_en_cours;
DROP TABLE backup_recovery;
