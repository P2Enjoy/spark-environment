-- @spec docs/BACKLOG.md#SPK-202 · docs/SCHEMA.md §11 quater (`spark.egress_filtered`) · docs/DAT.md §78.5 bis (le parc existant
--       est filtré lui aussi), §78.11 (temps 1) · §78.3, arbitrage 4
--
-- Le parc existant est filtré au déploiement. La migration 032 avait posé `egress_filtered = 0` sur les Sparks déjà là ; le
-- responsable a précisé le 2026-12-01 que la coupure est acceptée, et que l'agent rétablit ensuite ce que chaque Spark
-- emploie. Cette migration marque donc tous les Sparks filtrés ; c'est `sparkd`, au démarrage, qui attache leurs ACL à
-- leur `eth0` (SPK-202) — une migration ne parle pas à Incus.
--
-- La 032 ne se réécrit pas : un registre qui l'a déjà appliquée refuserait son empreinte au démarrage.
--
-- Le retour arrière ne défait RIEN, et c'est voulu : il ne sait pas quels Sparks étaient non filtrés avant (la 032 les
-- posait tous à 0, mais un geste « Filtrer la sortie » a pu passer depuis). Les laisser filtrés est un état que la 032
-- admet ; « remettre à 0 » couperait au registre un filtre que les cellules portent encore.

-- @up
UPDATE spark SET egress_filtered = 1;

-- @down
SELECT 1;
