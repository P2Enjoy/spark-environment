-- @spec docs/BACKLOG.md#SPK-165 · docs/SCHEMA.md §8 bis (`backup_target.inventory`) · docs/DAT.md §67.10 (l'inventaire se lit sur le S3,
--       se met en cache au registre, se rafraîchit à chaque ouverture et dit la date de sa dernière lecture)
--
-- Le CACHE de l'inventaire de la destination : ce que le S3 portait à `inventory_at`. Une section qui ne peut pas lire le S3 le dit et garde
-- sa dernière lecture DATÉE (§67.10) — il faut donc la garder quelque part. Un JSON dans la ligne unique de `backup_target` : une lecture de
-- tout le bucket, pas une table à interroger ; il est RECONSTRUIT à chaque lecture, jamais mis à jour par morceaux. Il ne porte aucun secret
-- (des noms, des identifiants, des tailles, des dates) : le S3 ne livre que cela sans clé.
--
-- Le retour arrière retire les deux colonnes : le S3 n'est pas touché, l'inventaire se relit.

-- @up
ALTER TABLE backup_target ADD COLUMN inventory    TEXT;
ALTER TABLE backup_target ADD COLUMN inventory_at TEXT;

-- @down
ALTER TABLE backup_target DROP COLUMN inventory_at;
ALTER TABLE backup_target DROP COLUMN inventory;
