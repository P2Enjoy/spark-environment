# scripts — bootstrap, seed, preuves

@spec docs/BACKLOG.md#SPK-01 · docs/DAT.md §12 · CLAUDE.md §14

Les commandes reproductibles du depot. Le `Makefile` de la racine est leur point
d'entree : une procedure importante ne doit jamais rester dans le seul
historique d'un terminal.


## Les scripts, et ce qu'ils font

| Script | Rôle |
|---|---|
| `dev.sh` | pile de développement : `up`, `seed` |
| `contract.py` | contrat d'API : génération et contrôle |
| `creer-pool.sh` | création du pool de stockage de la Forge (SPK-28) ; le cloud-init de `preparer-forge.py` le dépose à côté de l'amorce, qui l'appelle au premier démarrage (SPK-159) |
| `preparer-forge.py` | **produit** le schéma de partitionnement pour la Forge, pool ZFS déclaré (`partitionnement`), et le cloud-init complet (`cloud-init`), depuis le schéma par défaut de l'offre — sur la sortie standard, prêts à coller dans la console ; `--offre <NOM>` désigne une offre connue de `deploy/cloud-init/offres/` ; `offres` (ré)écrit le JSON de partition de chacune dans `forge/` (`--verifier` : échoue s'il est périmé) — le cloud-init, qui dépend de l'amorce, n'est jamais versionné ; il est léger par défaut (scripts téléchargés au commit épinglé, sha256 vérifié), `--embarquer` pour l'embarquer (SPK-158, `docs/DAT.md` §66) |
| `mesures-spk158-compresser.sh` | prouve, avec le vrai cloud-init d'Ubuntu 26.04 dans un conteneur jetable, que le user-data `--compresser` dépose les mêmes scripts que le user-data en clair (SPK-158, `docs/DAT.md` §66.5) ; `--image` choisit l'image |
| `campagne-machine.sh` | **rejoue les épreuves de la machine** (`e2e/forge-vm/epreuves/`) en 22 groupes, une machine fraîche et un seul groupe à la fois ; `make forge-vm-campagne`, `--liste` pour les voir (SPK-138, `docs/DAT.md` §51.6). Des heures. Réglages en arguments nommés : `--groupe`, `--depuis`, `--travail` |
| `install-serveur.sh` | installation de la Forge |
| `cle-restreinte.sh` | **produit** la ligne `authorized_keys` de la clé du responsable (SPK-61, `docs/DAT.md` §46) — n'écrit nulle part |
| `garde-ssh.sh` | la garde posée en `command=` sur cette clé. Elle tourne **sur la Forge**, pas ici, et n'accepte que le dépannage du §37.3 |
| `mesures-spk128.sh` | banc de l'ingress (SPK-128) : pose la configuration **produite par `build_config`** sur Caddy 2.6.2 en conteneurs jetables, et vérifie qu'elle ne sert ni n'annonce HTTP/3 et pose `Alt-Svc: clear` — y compris à chaud depuis la forme d'avant —, et qu'un WebSocket la traverse. `--help` ; aucun argument |

`garde-ssh.sh` et `cle-restreinte.sh` vont ensemble, et avec un réglage serveur —
`AllowTcpForwarding local` — sans lequel la console tombe en panne au lieu d'être
protégée. La marche à suivre est dans `docs/PROD_MIGRATIONS.md`, OP-10.

**Le réglage serveur en compte deux depuis le 2026-09-26** :
`AllowStreamLocalForwarding no` s'ajoute à `AllowTcpForwarding local`. MESURÉ
(`docs/DAT.md` §46.7) : ce qui refuse une redirection vers la socket d'Incus est
le `permitopen` de la ligne, et rien d'autre — une ligne qui le perdrait ouvrirait
Incus en `root`. Le réglage serveur ferme le même canal sans dépendre d'aucune
virgule.
