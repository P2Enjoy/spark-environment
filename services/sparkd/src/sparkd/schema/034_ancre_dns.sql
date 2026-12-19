-- @spec docs/BACKLOG.md#SPK-214 · docs/SCHEMA.md §6 (`dns_anchor`) · docs/DAT.md §82.2 (l'ancre portée par la route, une
--       par route et une route par ancre), §82.7 (changer l'ancre ne remet pas `applied_at` à zéro)
--
-- L'ancre DNS d'une route sur un domaine tenu hors du compte : le nom, dans une zone du compte, qui reçoit le CNAME du
-- propriétaire. Ce n'est pas une route : Caddy ne la sert pas. NULL = aucune ancre, ce qui est le cas de toutes les
-- routes déjà là ; la conversion d'une route existante est un geste de l'exploitant (§82.10), pas de la migration.
--
-- L'unicité est un index : SQLite n'ajoute pas de contrainte UNIQUE par ALTER TABLE. Deux NULL restent distincts, et
-- c'est voulu. Le reste des bornes (pas de joker, pas le domaine d'une route) est tenu par le service, qui nomme la route
-- en conflit.
--
-- Le retour arrière retire la colonne. Les enregistrements d'ancre posés dans les zones restent ; l'inventaire les range
-- alors parmi les noms qu'aucune route ne sert (§38.8).

-- @up
ALTER TABLE ingress_route ADD COLUMN dns_anchor TEXT;
CREATE UNIQUE INDEX idx_ingress_anchor ON ingress_route(dns_anchor);

-- @down
DROP INDEX idx_ingress_anchor;
ALTER TABLE ingress_route DROP COLUMN dns_anchor;
