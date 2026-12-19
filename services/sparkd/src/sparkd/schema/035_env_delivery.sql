-- @spec docs/BACKLOG.md#SPK-211 · docs/SCHEMA.md §10 nonies (`env_delivery`) · docs/DAT.md §43.7 bis.2 (l'empreinte du
--       contenu déposé, et l'instant où il a changé)
--
-- Une ligne par Spark et par fichier lu par `env_file:` : l'empreinte HMAC du dernier contenu déposé, et l'instant où ce
-- contenu a réellement changé. C'est ce qui permet de marquer « À recréer » un conteneur créé avant ce changement, sans
-- jamais confondre un fichier reposé à l'identique (le tmpfs au démarrage, §43.5.3) avec un changement.
--
-- `changed_at` est NUL tant qu'aucun changement n'a été constaté : la première ligne d'un Spark naît nulle, pour qu'une
-- mise à jour du produit ne marque pas toute une Forge sur une ignorance. La migration ne crée aucune ligne ; le premier
-- dépôt les crée.
--
-- Le retour arrière supprime la table : seul le repère est perdu, aucun fichier déposé ni aucune valeur n'en dépend.

-- @up
CREATE TABLE env_delivery (
    spark_id    TEXT NOT NULL REFERENCES spark(id) ON DELETE CASCADE,
    path        TEXT NOT NULL CHECK (path IN ('/etc/spark/env', '/run/spark/secrets')),
    fingerprint TEXT NOT NULL,
    changed_at  TEXT,
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (spark_id, path)
);

-- @down
DROP TABLE env_delivery;
