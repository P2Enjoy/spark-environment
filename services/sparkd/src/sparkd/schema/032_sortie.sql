-- @spec docs/BACKLOG.md#SPK-193 · docs/SCHEMA.md §11 quater (`egress_rule`, `spark.egress_filtered`) · docs/DAT.md §78.5 (le modèle, le socle
--       posé par la migration, l'unicité), §78.5 bis (un Spark existant reste NON FILTRÉ : arbitrage 4 du §78.3)
--
-- Ce qui sort d'un Spark : une liste blanche. Le SOCLE de la Forge (`scope = 'forge'`, `spark_id` NULL) vaut pour tous ; les règles d'un Spark
-- (`scope = 'spark'`) s'y ajoutent. Tout le reste est refusé par l'ACL d'Incus — mais seulement pour un Spark FILTRÉ.
--
-- `egress_filtered` : ajoutée à 1 (un Spark créé après le déploiement naît filtré), puis posée à 0 sur toutes les lignes déjà là. Le déploiement ne
-- coupe ainsi la sortie d'aucun Spark existant : c'est le geste « Filtrer la sortie » de son propriétaire qui le fait.
--
-- L'unicité porte sur l'expression, parce que SQLite tient deux NULL pour distincts : sans COALESCE, `tcp 587` pour « toute adresse » se
-- poserait deux fois.
--
-- Le retour arrière supprime la table et la colonne. Les ACL déjà posées dans Incus restent : elles se retirent par le geste du §78.6
-- (docs/PROD_MIGRATIONS.md).

-- @up
CREATE TABLE egress_rule (
    id           TEXT PRIMARY KEY,
    scope        TEXT NOT NULL CHECK (scope IN ('forge', 'spark')),
    spark_id     TEXT REFERENCES spark(id) ON DELETE CASCADE,
    protocol     TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp', 'icmp')),
    ports        TEXT,
    destination  TEXT,
    label        TEXT NOT NULL DEFAULT '',
    origin       TEXT NOT NULL CHECK (origin IN ('console', 'suggestion', 'seed')),
    created_at   TEXT NOT NULL,
    CHECK ((scope = 'forge') = (spark_id IS NULL)),
    CHECK ((protocol = 'icmp') = (ports IS NULL))
);

CREATE UNIQUE INDEX egress_rule_unique ON egress_rule (
    scope, COALESCE(spark_id, ''), protocol, COALESCE(ports, ''), COALESCE(destination, '')
);
CREATE INDEX egress_rule_spark ON egress_rule (spark_id);

INSERT INTO egress_rule (id, scope, spark_id, protocol, ports, destination, label, origin, created_at) VALUES
    ('socle-tcp-22',  'forge', NULL, 'tcp',  '22',  NULL, 'SSH sortant : git, déploiements.', 'seed', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    ('socle-tcp-80',  'forge', NULL, 'tcp',  '80',  NULL, 'HTTP : dépôts de paquets en clair.', 'seed', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    ('socle-tcp-443', 'forge', NULL, 'tcp',  '443', NULL, 'HTTPS : API, registres, dépôts.', 'seed', strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    ('socle-icmp',    'forge', NULL, 'icmp', NULL,  NULL, 'ICMP : ping et traceroute, pour le diagnostic.', 'seed', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));

ALTER TABLE spark ADD COLUMN egress_filtered INTEGER NOT NULL DEFAULT 1;
UPDATE spark SET egress_filtered = 0;

-- @down
ALTER TABLE spark DROP COLUMN egress_filtered;
DROP INDEX egress_rule_spark;
DROP INDEX egress_rule_unique;
DROP TABLE egress_rule;
