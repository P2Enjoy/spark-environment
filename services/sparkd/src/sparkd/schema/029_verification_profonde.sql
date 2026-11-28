-- @spec docs/BACKLOG.md#SPK-165 · docs/SCHEMA.md §8 bis (`backup_generation.deep_verified_at`, `deep_result`) · docs/DAT.md §67.10 (« Vérifier en
--       profondeur » : télécharge, déchiffre, recalcule le SHA-256 ; coûteux, à la demande, il ne restaure rien)
--
-- Le RÉSULTAT de la dernière vérification en profondeur d'une génération : quand, et ce qu'elle a constaté (JSON borné : `ok`, `cause`, `message`,
-- `bytes_read`, `sha256`). Sur la génération, pas sur le travail : le travail est une ligne de la file (`backup_job`), qui se termine ; ce que la
-- vérification a établi est un FAIT de la génération, qui survit au travail comme la génération survit à son Spark.
--
-- Le retour arrière retire les deux colonnes : le S3 n'est pas touché, la vérification se redemande.

-- @up
ALTER TABLE backup_generation ADD COLUMN deep_verified_at TEXT;
ALTER TABLE backup_generation ADD COLUMN deep_result      TEXT;

-- @down
ALTER TABLE backup_generation DROP COLUMN deep_result;
ALTER TABLE backup_generation DROP COLUMN deep_verified_at;
