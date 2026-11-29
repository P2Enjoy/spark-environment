-- @spec docs/BACKLOG.md#SPK-166 · docs/SCHEMA.md §8 bis (`backup_read_key`, `backup_recovery.source_*`) · docs/DAT.md §67.11 (livraison C : une autre Forge du même bucket,
--       la clé de lecture gardée sur coche explicite) · §67.4 (la clé de sauvegarde, ses colonnes PROPRES — jamais le catalogue d'environnement)
--
-- Une CLÉ DE LECTURE : la clé de sauvegarde d'une AUTRE Forge, gardée au coffre de celle-ci pour ouvrir ses archives sans la retaper. Elle n'est gardée que sur coche
-- explicite ET avec le mot de passe de garde (appliqué par le serveur) : qui la détient lit tout ce que l'autre Forge a sauvegardé. Chiffrée par les MÊMES primitives que la
-- clé de sauvegarde (`environnement.chiffrer`, AES-256-GCM, la clé de la Forge, un nom en donnée associée), dans des colonnes propres : elle n'est jamais à une coche d'une cellule.
-- `id` est l'identifiant de la clé (une empreinte HMAC de la seule clé, §67.4, douze hexadécimaux) : il ne permet pas de la retrouver et il est ce que `cles/<id>.verif` porte.
--
-- Une récupération retient d'où elle vient — la Forge (`source_forge_uid`) et l'IDENTIFIANT de la clé qui a ouvert l'archive (`source_key_id`) — jamais la clé.
-- Le retour arrière supprime la table et les deux colonnes : les Sparks récupérés restent, le S3 n'est pas touché.

-- @up
CREATE TABLE backup_read_key (
    id          TEXT PRIMARY KEY,
    key_enc     TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    created_by  TEXT
);

ALTER TABLE backup_recovery ADD COLUMN source_forge_uid TEXT;
ALTER TABLE backup_recovery ADD COLUMN source_key_id TEXT;

-- @down
ALTER TABLE backup_recovery DROP COLUMN source_key_id;
ALTER TABLE backup_recovery DROP COLUMN source_forge_uid;
DROP TABLE backup_read_key;
