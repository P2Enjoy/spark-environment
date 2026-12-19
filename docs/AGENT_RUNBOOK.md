# Runbook de l'agent

Procédures exécutables par un agent, écrites **depuis une exécution réelle** du
2026-08-20 sur la Forge `spark-experiment` (`51.158.54.202`), et non de mémoire.

Chaque commande de ce document a été jouée. Ce qui n'a pas été éprouvé est dit
tel quel, à l'endroit où on le lit.

Vocabulaire : `docs/DESIGN_SYSTEM_APP.md` §2. Une **Forge** est la machine qui
porte `sparkd` ; un **Spark** est une cellule d'exécution de cette Forge.

---

## A. Déployer `sparkd` sur une nouvelle Forge

**Entrée** : un accès SSH root sans mot de passe — `ssh root@<hôte>` — ou un
compte à `sudo` sans mot de passe.

**Sortie** : `sparkd` actif, estampillé, et un préflight sans aucun échec ; chaque
avertissement est lu, et son remède appliqué ou consigné.

### A.1 Ce que la machine doit avoir AVANT

Ces trois points ne s'improvisent pas et bloquent tout le reste (`docs/DAT.md`
§3.1, §8, `docs/PROD_MIGRATIONS.md` §2.0) :

| Prérequis | Pourquoi | Vérification |
|---|---|---|
| **Incus ≥ 6.19**, dépôt amont Zabbly | avec 6.0.0 (dépôts Ubuntu) **aucun** conteneur Docker ne démarre dans un Spark | `incus version` |
| **pool de stockage à quotas** nommé `spark` | le quota disque du produit **est** le quota du jeu de données | `incus storage list` |
| **bridge privé** `sparkbr0` en `10.77.0.1/24` | l'adressage du registre en dépend | `incus network list` |

Ordre non négociable : **installer Incus à sa version cible avant de créer le
moindre Spark.** Une montée de version sous une instance en marche l'a déjà
laissée « RUNNING » mais injoignable, `stop --force` compris.

### A.2 Déploiement

Depuis le poste, **sans copier le dépôt** :

```bash
ssh <compte>@<forge> 'sudo apt-get update && sudo apt-get install -y --no-install-recommends git python3-venv && sudo python3 -m venv /opt/sparkd/venv'
ssh <compte>@<forge> 'sudo /opt/sparkd/venv/bin/pip install --upgrade "git+https://github.com/P2Enjoy/spark-environment.git@main#subdirectory=services/sparkd" && sudo /opt/sparkd/venv/bin/python -m sparkd.install'
```

En root direct, retirer `sudo`. La première ligne est nécessaire même sur une
Ubuntu neuve : Python peut y être présent sans `ensurepip`, donc sans `venv`.
La seconde ligne est **idempotente** : elle
réinstalle le paquet, ses dépendances et ses unités sans jamais effacer le
registre. `sparkd.install` part du paquet qui vient d'être posé — migrations SQL
et unités systemd incluses — et la version issue de ses métadonnées porte le
commit sans aucune variable à transmettre (`docs/DAT.md` §40.4).

### A.3 Vérifier, sans faire confiance au script

```bash
ssh <compte>@<forge> 'curl -s http://127.0.0.1:9876/healthz'
```

Attendu — le commit doit être **celui qu'on vient de déployer** :

```json
{"status":"ok","version":"0.post1.dev…+g163acf161628…","build":{"commit":"163acf161628", ...}}
```

`0.0.0+inconnue` signifie que l'estampille n'a pas été écrite : réinstaller.
Le préflight se rejoue seul, en lecture seule :

```bash
ssh <compte>@<forge> 'sudo /opt/sparkd/venv/bin/python -m sparkd.preflight'
```

Aucun contrôle ne doit être en échec — `ING-UNITE` et `ING-CONCORDE` compris : Caddy
porté par `caddy-api.service`, et servant la configuration du registre
(`docs/DAT.md` §51.5). `SEC-PORTS` doit ne rapporter que **22, 80,
443** en TCP, et **68** en UDP — le client DHCP de la Forge (`docs/DAT.md`
§31.6).

**Les analyses de sécurité** (`docs/DAT.md` §79). La Forge analyse ses propres
fichiers, et les disques de ses Sparks en service, selon deux minuteurs : une analyse
rapide chaque nuit (debsums, chkrootkit) et une complète chaque dimanche (plus ClamAV).
Les rapports sont des fichiers JSON en lecture pour `root`, sous
`/var/lib/spark-analyse/rapports/`. Pour lire les échéances et lancer une analyse à la
main :

```bash
ssh <compte>@<forge> "systemctl list-timers 'spark-analyse*'"
ssh <compte>@<forge> 'sudo systemctl start --no-block spark-analyse@rapide.service'
```

Le préflight le vérifie par trois avertissements, jamais bloquants :
`SEC-ANALYSE-OUTILS` (les outils, posés par le rejeu de l'amorce),
`SEC-ANALYSE-MINUTEURS` et `SEC-ANALYSE-SIGNATURES` (moins de 3 jours). Un rapport se
lit aussi sans `root`, par sparkd :
`curl -s http://127.0.0.1:9876/v1/forge/analyses` (le relevé) puis
`…/v1/forge/analyses/<id>` (le rapport complet).

Un constat de chkrootkit marqué « reconnu » a été **prouvé** faux positif par la
Forge elle-même (paquet propriétaire conforme) : ne pas le réanalyser à la main. Une
« détection » se lit avec son motif, et **aucun fichier n'est touché d'office** : la
quarantaine est un geste de l'exploitant (§79.8), qu'un agent ne fait pas sans
instruction explicite (§G).

### A.4 Inscrire la Forge au catalogue du poste

Le catalogue vit dans `~/.config/spark/servers.json` et ne contient **aucun
secret** (`docs/DAT.md` §22.4). Deux formes :

```json
{"name":"demo","kind":"ssh","host":"51.158.54.202","user":"ubuntu","remotePort":9876}
{"name":"demo","kind":"alias","sshHost":"ma-forge","remotePort":9876}
```

La seconde délègue à `~/.ssh/config` — rebond, clé dédiée, algorithmes imposés
(§22.4 bis). Depuis la console : `POST /api/servers`, ou l'écran des serveurs.

---

### A.5 Monter de version majeure d'Ubuntu (24.04 → 26.04)

<!-- @spec docs/BACKLOG.md#SPK-175 · docs/DAT.md §70.4 -->

Jouée sur `spark-010` le 2026-11-18 (journal du jour). La montée ne touche ni au pool
ni aux Sparks ; deux pièges l'ont arrêtée, et ils sont tous les deux traités ici.

1. **Avant** `do-release-upgrade` : sur une machine qui démarre en BIOS, sans
   `/sys/firmware/efi`, un `core.efi` laissé par l'image de l'hébergeur fait échouer
   `grub-efi-amd64-signed`. On le déplace, on ne l'efface pas :

   ```bash
   [ -d /sys/firmware/efi ] || { [ -e /boot/grub/x86_64-efi/core.efi ] && \
     sudo mkdir -p /root/grub-efi-orphelin && \
     sudo mv /boot/grub/x86_64-efi/core.efi /root/grub-efi-orphelin/; }
   ```

2. `sudo do-release-upgrade`, puis le redémarrage qu'il demande. Avant ce
   redémarrage, vérifier que le chargeur BIOS est réinstallé sur **les deux** disques
   (`sudo grub-install --target=i386-pc /dev/disk/by-id/<disque>` pour chacun, puis
   `sudo update-grub`).
3. Au retour, rejouer l'amorce **sans** `--pool-source` : `sudo /opt/spark-amorce.sh`.
   Elle reconstruit l'environnement de sparkd s'il est lié à l'ancien Python et le dit
   (l'ancien reste sous `/opt/sparkd/venv.avant-<version>`). Elle réécrit aussi le dépôt
   Incus pour la nouvelle version.
4. Relire le préflight : aucun échec.
5. **Ne pas lancer `zpool upgrade`.** Il est irréversible : après lui, le pool ne
   s'importe plus avec un ZFS plus ancien. Il est proposé, décoché, dans l'installation
   de la Forge (`docs/DAT.md` §70.6).

## B. Créer un Spark sur une Forge existante

`sparkd` n'écoute que sur `127.0.0.1` et **refuse** de démarrer sur une adresse
routable. Tout passe donc par un tunnel :

```bash
ssh -N -L 19876:127.0.0.1:9876 <compte>@<forge> &
```

### B.1 L'image vient du catalogue, pas de la mémoire

```bash
curl -s -X POST http://127.0.0.1:19876/v1/images/verify   # relevé daté
curl -s http://127.0.0.1:19876/v1/images                  # états
```

Une référence absente du catalogue est refusée **avant** écriture au registre
(`docs/DAT.md` §33.2). Sur une Forge fraîche, les images sont `unknown` tant que
le relevé n'a pas été fait : c'est voulu, pas une panne.

L'image **proposée par défaut** à la création se désigne, elle aussi (`docs/DAT.md` §69) :

```bash
curl -s -X PUT http://127.0.0.1:19876/v1/images/<id>/default   # une seule à la fois ; seule une entrée `verified`
```

Réponse `{"changed": true|false, "image": …}` : déjà par défaut, rien n'est écrit. Le retrait de l'entrée par
défaut est refusé tant qu'elle l'est — désigner-en une autre d'abord.

### B.2 Créer, appliquer, démarrer

Trois gestes distincts, et c'est délibéré : le registre s'écrit **avant** Incus
(§14.2).

```bash
curl -s -X POST http://127.0.0.1:19876/v1/sparks \
  -H 'content-type: application/json' -d '{
    "name":"demo-app","image":"images:debian/13","cpu_mode":"shared",
    "cpu_reservation":0.5,"memory_bytes":2147483648,
    "network_bps":100000000,"storage_bytes":10737418240}'

curl -s -X POST http://127.0.0.1:19876/v1/sparks/demo-app/apply
curl -s -X POST http://127.0.0.1:19876/v1/sparks/demo-app/start
```

`0.5 CPU`, `100 Mbit/s`, `10 Gio` s'écrivent respectivement `cpu_reservation`,
`network_bps` en bits par seconde, `storage_bytes` en octets. Un refus
d'admission rend `409` et **chiffre ce qui manque**, ressource par ressource.

### B.3 Donner les clés

```bash
curl -s -X POST http://127.0.0.1:19876/v1/ssh-keys \
  -H 'content-type: application/json' \
  -d '{"label":"responsable","public_key":"ssh-ed25519 AAAA…"}'
curl -s -X POST http://127.0.0.1:19876/v1/sparks/demo-app/ssh-keys/responsable
```

Seules des clés **publiques** entrent au registre. `authorized_keys` est réécrit
en entier à chaque changement, jamais complété (§17.1).

---

## C. Se connecter à un Spark en marche

### C.1 Le chemin normal

```bash
curl -s http://127.0.0.1:19876/v1/sparks/demo-app/ssh-config
ssh -o HostKeyAlias=spark-<id> -J <compte>@<forge> root@10.77.0.x
```

Le Spark n'a **aucun port SSH public** : on passe par rebond sur la Forge.

`HostKeyAlias=spark-<id>` est obligatoire (DAT §81) : `<id>` est l'identifiant du
Spark au registre (`GET /v1/sparks/<nom>`, champ `id`). Sans lui, la clé d'hôte est
retenue sous l'adresse, que les Sparks des autres Forges partagent, et l'un d'eux
est refusé pour « clé changée ». La section 1 du dossier de déploiement donne la
commande complète : copiez-la plutôt que de la recomposer.

### C.1 bis Le briefing atteint aussi une commande non interactive

Le message d'accueil SSH est volontairement court et **ne s'affiche pas** dans
`ssh spark 'commande'`. C'est précisément le chemin d'un agent. Lire donc le
fichier stable avant tout déploiement :

```bash
ssh -o HostKeyAlias=spark-<id> -J <compte>@<forge> root@10.77.0.x 'cat /etc/spark/BRIEFING.md'
```

`/etc/spark/briefing.json` porte les mêmes faits pour un lecteur structuré. Ils
décrivent les quotas, les routes et ports connus, les noms des variables et les
fichiers `/etc/spark/env` et `/run/spark/secrets`; aucune valeur de secret n'y
est présente. Le fichier vient du plan de contrôle mais `root` dans la cellule
peut le modifier : il éclaire un déploiement, il ne prouve jamais une permission.

Le briefing porte aussi le **contexte Docker relevé**. Si son mode est
`rootless`, le démon n'écoute pas `/var/run/docker.sock` : il faut employer le
compte et le socket qu'il nomme. Le placeholder `<uid>` est celui que rend
`id -u spark-docker`; un compte présent sans socket répondant n'est pas une
installation Docker utilisable.

### C.2 Ce que l'image donne, et ce qu'elle ne donne pas

**Corrigé le 2026-09-08 par la campagne du catalogue.** Ce paragraphe affirmait
qu'`images:debian/13` n'embarque pas de `sshd`. Ce n'est plus vrai : les images
Debian et Ubuntu d'aujourd'hui en portent un, et le relevé du produit le montre
« active, inchangé ». Ce qui reste vrai — et qui était le vrai sujet — c'est que
`sparkd` écrit `authorized_keys` **sans** que rien n'écoute forcément : sur
Alpine, Arch, openSUSE et les familles RPM, `sshd` est bel et bien absent.

Les 24 familles publiées par le dépôt amont ont chacune eu sa cellule ce jour-là.
Ce que l'amorçage sait en faire est au `docs/DAT.md` §42.11, et le catalogue
d'images l'annonce désormais **entrée par entrée**, dans la colonne « Ce que
l'amorçage y pose ».

L'amorçage se demande par le produit — depuis la console, ou par l'API :

```bash
curl -s -X POST http://127.0.0.1:19876/v1/sparks/demo-app/bootstrap -d '{}'
```

Il détecte d'abord et ne pose que les manques. Le chemin manuel ci-dessous reste
celui du **dépannage** (§37.3) :

```bash
ssh <compte>@<forge> 'sudo incus exec demo-app -- bash -lc "
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq && apt-get install -y -qq openssh-server ca-certificates curl
  systemctl enable --now ssh"'
```

C'est le chemin de **dépannage** du §37.3, employé ici pour l'amorçage. Ensuite,
tout passe par SSH.

### C.3 Installer le runtime Docker — **depuis le dépôt amont, jamais celui de la distribution**

**Mesuré le 2026-08-20, et c'est un blocage total, pas une préférence.** Avec
`docker.io` 26.1.5 de Debian 13, `nginx` démarre puis meurt :

```
[alert] socketpair() failed while spawning "worker process" (13: Permission denied)
```

Le noyau dit exactement pourquoi :

```
apparmor="DENIED" operation="create" class="net" profile="docker-default"
  family="unix" sock_type="stream" requested="create" denied="create"
```

Le profil `docker-default` que génère cette version **précède la médiation des
sockets unix d'AppArmor 4**. `seccomp=unconfined` n'y change rien ;
`apparmor=unconfined` « répare » en désactivant une protection pour **tous** les
conteneurs du locataire — ce n'est pas une solution, c'est un renoncement.

Docker CE **29.7.2** du dépôt amont fonctionne sans aucun contournement :

```bash
ssh -o HostKeyAlias=spark-<id> -J <compte>@<forge> root@10.77.0.x 'set -e
  export DEBIAN_FRONTEND=noninteractive
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian trixie stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin
  dpkg --configure -a
  systemctl enable --now docker'
```

C'est la même leçon que pour Incus (`SPK-31`) : sur ce terrain, le paquet de la
distribution est trop ancien pour l'imbrication.

Vérifier, sans se contenter du code de retour :

```bash
docker --version && docker compose version
docker info --format '{{.Driver}} · cgroup {{.CgroupVersion}} · {{.SecurityOptions}}'
```

Attendu : `overlay2 · cgroup 2 · [name=apparmor name=seccomp,profile=builtin name=cgroupns]`.
AppArmor et seccomp doivent rester **actifs**.

Note d'exploitation : sur un Spark à 2 Gio, `dpkg` a échoué une fois en
« Broken pipe » sur le dépaquetage de `docker-buildx-plugin`.
`dpkg --configure -a` a suffi, et `dpkg --audit` doit finir vide.

### C.4 Une sortie vide de `docker` a trois causes : lire le CODE DE SORTIE

Mesuré le 2026-08-20. `docker ps` rend une sortie **vide dans deux cas sur
trois**, et ces deux-là n'appellent pas le même geste :

| Code | Ce que ça veut dire | Ce qu'il faut faire |
|---|---|---|
| `127` | `docker` introuvable — la cellule n'est pas amorcée | **amorcer** |
| `1` | la commande existe, le démon ne répond pas | **redémarrer le démon** |
| `0`, zéro ligne | tout va bien, rien ne tourne | **ne rien faire** |

Les deux premiers se ressemblent à l'œil — « Docker ne marche pas ». Les
confondre envoie **réinstaller ce qui est déjà là**, ce qui redémarre le démon du
locataire et interrompt sa production pour rien.

C'est la règle du §14.6 du design system — ne pas confondre zéro, en cours et
indisponible — appliquée non plus à l'affichage mais à la **détection**. Une
absence a des causes ; les fondre coûte un geste faux.

Le contrat complet, côté produit, est au §37.6 bis du [DAT](DAT.md).

---

### C.5 `apt` refuse tout : `grub-pc` ne sait pas installer sur un `/boot` en RAID

**Mesuré sur la Forge `spark-experiment` le 2026-09-02.** `apt full-upgrade`
refusait, en laissant `grub-pc` en `iF` et `grub2` en `iU` — donc `dpkg`
incohérent, donc **toute** installation bloquée, y compris celles de l'amorçage.

L'erreur :

```
Installing for i386-pc platform.
mdadm: /dev/md does not appear to be an md device
grub-install: error: ioctl RAID_VERSION error: Inappropriate ioctl for device.
```

**La cause est dans le postinst du paquet**, pas dans la machine :

```sh
elif get_cloud_style_installation "grub-pc"; then
  basedev=$(grub-probe -t device /boot/ | sed -Ee 's/[0-9]+$//' -e 's/([0-9])p$/\1/')
  grub-install --target=i386-pc "$basedev"
```

`grub-probe` rend `/dev/md0` ; le `sed` retire les chiffres finaux pour passer
d'une partition à son disque, et produit **`/dev/md`**, qui n'existe pas. Ce
chemin « cloud style » suppose un `/boot` sur une partition ordinaire. Un serveur
dédié dont le `/boot` est un RAID1 le prend en défaut à chaque fois.

**Le correctif**, sur une machine BIOS + GPT + RAID1 — vérifier les trois avant
d'agir, `[ -d /sys/firmware/efi ]` pour le premier :

```sh
A=/dev/disk/by-id/ata-…   # premier disque du RAID
B=/dev/disk/by-id/ata-…   # second
printf 'grub-pc grub-pc/install_devices multiselect %s, %s\n' "$A" "$B" \
  | sudo debconf-set-selections
echo "SET grub-pc/cloud_style_installation false" | sudo debconf-communicate
sudo DEBIAN_FRONTEND=noninteractive dpkg --configure -a
```

Nommer les **deux** disques n'est pas une précaution : c'est ce qui fait que la
machine démarre encore quand l'un des deux lâche, ce pour quoi le RAID1 est là.
Vérifier ensuite que l'amorce est bien sur les deux :

```sh
for d in /dev/sda /dev/sdb; do sudo dd if=$d bs=512 count=1 2>/dev/null | grep -qa GRUB \
  && echo "$d ok"; done
```

**Avant de redémarrer une Forge**, s'assurer que le module ZFS existe pour le
noyau visé — `modinfo -k <version> zfs`. Un noyau sans ZFS laisse le pool des
Sparks indisponible au démarrage, et cela ne se voit qu'après le redémarrage.

## D. Déployer une application dans un Spark

Structure attendue côté dépôt applicatif : des fichiers Compose par
environnement (`compose.yaml`, surcharges `dev`/`prod`).

```bash
rsync -az --exclude '.git' --exclude 'node_modules' \
  -e "ssh -o HostKeyAlias=spark-<id> -J <compte>@<forge>" ../mon-app/ root@10.77.0.x:/srv/mon-app/
ssh -o HostKeyAlias=spark-<id> -J <compte>@<forge> root@10.77.0.x \
  'cd /srv/mon-app && docker compose -f compose.yaml up -d'
```

Le port publié dans le Spark (`8080` ci-dessous) reste **privé** : rien ne
l'atteint depuis Internet tant qu'une route d'ingress ne le désigne pas.

**Cloner un dépôt privé depuis la cellule** passe par l'**identité SSH du Spark**, sa
clé de déploiement (DAT §17.5 à §17.7). Elle appartient au compte qui fait tourner la
pile : `/home/spark-docker/.ssh/id_ed25519` sur un Spark rootless — clonez **sous
`spark-docker`** —, `/root/.ssh/id_ed25519` sur un Spark enraciné. Le briefing et le
dossier le disent pour le Spark visé. Une identité créée avant le premier amorçage naît
sous `/root` ; l'amorçage rootless la **remet** au compte, même clé. Si le compte n'en a
pas alors que `root` en a une (Spark amorcé avant ce correctif), ne copiez rien à la
main : proposez à la personne de rejouer **Amorcer ce Spark** ou **Créer l'identité**
depuis la console. Créer ou remplacer une identité est son geste, pas le vôtre.

**`git` vient de l'amorçage** (DAT §42.15) : il le pose depuis les paquets de la
distribution s'il manque, sur toute famille servie sauf Gentoo. Si `git --version` ne
répond pas sur un Spark amorcé, il l'a été avant que `git` n'en fasse partie : proposez
à la personne de rejouer **Amorcer ce Spark** — il ne pose alors que `git`, sans toucher
à Docker.

---

## E. Exposer publiquement : DNS puis ingress

**L'ordre compte.** Le certificat ne peut pas être émis avant que le nom
résolve.

```bash
# 1. DNS — depuis la console (le jeton vit sur le POSTE, jamais sur la Forge)
#    Écran DNS, ou POST /api/dns/record : <nom> → adresse publique de la Forge

# 2. Route d'ingress
curl -s -X POST http://127.0.0.1:19876/v1/ingress \
  -H 'content-type: application/json' \
  -d '{"spark":"demo-app","domain":"app.exemple.tld","port":8080,"tls":true}'
```

Vérifier **depuis l'extérieur**, pas depuis la Forge :

```bash
curl -sS -o /dev/null -w '%{http_code} verify=%{ssl_verify_result}\n' https://app.exemple.tld/
echo | openssl s_client -connect app.exemple.tld:443 -servername app.exemple.tld 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
```

Attendu : `200 verify=0`, émetteur Let's Encrypt. Un domaine **non routé** doit
rendre `404` — pas `200` avec un corps vide.

Sur une route TLS, `http://` doit **renvoyer vers `https://`** en `308`, chemin et requête
conservés ; une route `tls = 0` reste servie en clair. Un appelant qui ne suit pas les
redirections doit viser `https://` (`curl -L` suit le renvoi) :

```bash
curl -sS -o /dev/null -w '%{http_code} -> %{redirect_url}\n' http://app.exemple.tld/chemin?x=1
# attendu sur une route TLS : 308 -> https://app.exemple.tld/chemin?x=1
```

**Un domaine tenu par un tiers** (`docs/DAT.md` §82). Quand la zone du domaine n'est pas dans le compte DNS, la route
porte une **ancre** : un nom d'une zone du compte, dont le `A` désigne la Forge, et vers lequel le propriétaire pointe son
domaine par un `CNAME` (un `ALIAS` à l'apex). L'ancre **n'est pas une route** et **n'est pas une adresse du service** :
ne la déclarez jamais comme route (c'est refusé, `409`), ne la citez jamais comme origine, adresse de retour ou URL. Ne
proposez jamais au propriétaire un `A` direct vers la Forge : le produit le refuse. La console pose l'ancre
(`POST /v1/ingress` avec `dns_anchor`, puis `POST /api/dns/externe/ancre`) et donne l'enregistrement à transmettre ;
`GET /v1/ingress` rend `dns_anchor` sur chaque route.

---

## F. Éprouver sans faire tomber la machine

**Chiffre qui rend cette section non négociable : la VM de développement dispose
de 7,5 Gio**, et non de la mémoire de la machine hôte. Relevé le 2026-08-20,
`MemTotal: 7714436 kB`.

Une campagne monte **une** pile complète — un `sparkd` Python, un hôte console
Node, un Chromium — et la démonte à la fin. Mesuré : `e2e/parcours.test.mjs`
appelle `monterPile()` **une seule fois**, dans son `before`, pour ses 52 tests,
et son `after` la démonte. `--test-concurrency=1` est posé dans la cible : rien
n'est concurrent **à l'intérieur** d'une campagne.

**Ce qui tue la machine, c'est donc leur nombre, pas leur contenu.** Trois
sessions qui lancent chacune leur campagne font trois piles et trois Chromium
simultanés ; `make captures` et `make manuel` en ajoutent chacun un. Sur 7,5 Gio
c'est confortable **seul**, et intenable à plusieurs. Constaté quatre fois le
2026-08-20, dont deux terminaisons en **code 137** — un `SIGKILL`, signature du
tueur de mémoire — et un redémarrage de l'hôte.

*Rédaction corrigée le 2026-08-20 : la première version affirmait cinquante piles
par campagne. C'était faux, mesuré par une session voisine, et une règle fondée
sur un motif inexact se contourne dès qu'on découvre l'inexactitude.*

### F.1 Éprouver UN parcours

```bash
node --test --test-concurrency=1 \
  --test-name-pattern="<nom exact du test>" e2e/parcours.test.mjs
```

Mesuré sur le parcours `REFUS 1` : **vert en 2,489 s**, contre plusieurs minutes
pour la campagne entière — qui monte la même pile unique, mais joue les 52
parcours.

C'est l'outil de la vérification ciblée — celle qu'on fait vingt fois par heure
en corrigeant un défaut.

### F.2 Ce que la campagne complète reste, et quand la lancer

Elle **garde sa place dans la Definition of Done** : elle est la preuve de
non-régression de l'**ensemble**, et rien d'autre ne la remplace. Ce qu'elle
n'est pas, c'est l'outil d'une vérification ciblée.

**Arbitrage du responsable, 2026-08-20 :** les vérifications ciblées sont
autorisées en **multi-session** ; la campagne complète se lance **par lots et en
session seule**. Avant de lancer `make e2e`, `make captures` ou `make manuel` sur
un hôte partagé, **annoncer et attendre** que les autres sessions aient confirmé
qu'elles ne lancent rien. Deux campagnes simultanées produisent en outre des rouges
**erratiques** : des délais réglés pour une machine au repos sont dépassés sous
charge, et le rouge se déplace d'un test à l'autre. Un défaut de la mesure coûte
plus cher qu'un défaut du produit, parce qu'on le cherche dans le produit.

Ne jamais lancer une campagne **en arrière-plan** : quand la machine tombe, on ne
sait plus ce qui tournait.

### F.4 Vert seul, rouge en campagne : deux causes qui se ressemblent

Le symptôme est identique et les causes n'ont rien à voir. Les confondre fait
chercher au mauvais endroit, parfois longtemps.

| Cause | Signe qui la distingue | Ce qu'il faut faire |
|---|---|---|
| **contention** de la machine | le rouge **se déplace** d'un parcours à l'autre selon la charge ; rejoué seul, il redevient vert | relancer seul, et suivre le §F.2 |
| **état partagé** entre parcours | le rouge est **toujours le même**, et le parcours suppose un état qu'un parcours antérieur a déjà consommé — un Spark vierge devenu amorcé, par exemple | corriger le parcours, pas la machine |

Constaté le 2026-08-20 par une session voisine : deux parcours supposaient un
Spark vierge et tournaient sur un Spark déjà amorcé par un parcours précédent.
Rien à voir avec la mémoire.

Le réflexe « c'est la contention » est confortable parce qu'il n'accuse pas le
code. Le distinguer coûte une seule question : **le rouge est-il le même à chaque
fois ?** S'il l'est, ce n'est pas la charge.

### F.3 Une seule pile de développement à la fois

Même famille de fuite, moins visible donc plus facile à oublier : une pile lancée
pour une vérification visuelle et jamais arrêtée continue de consommer. Deux
piles oubliées ont participé aux chutes du 2026-08-20.

```bash
# ce qui écoute encore, avant d'en lancer une de plus
ss -ltn | grep -E ':5173|:9876'
```

Une pile se lance pour une vérification et **s'arrête quand elle est finie**. Sur
un hôte partagé, la console du responsable est la seule qui a vocation à rester
ouverte.

---

## G. Ce qu'un agent ne fait pas sans instruction explicite

- écrire un enregistrement DNS hors du motif autorisé sur le poste
  (`SPARK_DNS_ALLOW_PATTERN`) ;
- toucher aux données d'une Forge en exploitation ;
- désactiver la vérification de la clé d'hôte SSH ;
- employer `apparmor=unconfined` ou `--privileged` pour « faire passer » une
  pile : c'est troquer une protection contre un symptôme ;
- configurer, désactiver ou rediriger la **destination de la sauvegarde externe**, ou **réafficher sa clé**
  (`/v1/backup/target`, `docs/DAT.md` §67.6) : ce sont des gestes du **propriétaire**, gardés par un mot de passe que l'agent n'a
  pas — une destination est un canal de sortie de tous les disques de la Forge, et sa clé ouvre toutes les archives. L'agent peut
  **lire** l'état (`GET /v1/backup/target`, sans secret) et le dire ; il ne tente pas de contourner le mot de passe.

---

## H. Surveiller un Spark et ses instantanés

<!-- @spec docs/BACKLOG.md#SPK-187 · docs/DAT.md §44.12, §74, §75 · docs/BACKLOG.md#SPK-215 · docs/DAT.md §44.12 bis -->

Ce que la **cellule** en lit est dit dans son briefing (`/etc/spark/BRIEFING.md`, « Surveillance de ce Spark » et
« Instantanés »). Ce paragraphe dit comment **opérer** ces fonctions depuis le poste, par le tunnel (§B).

La section « Instantanés » dit à la cellule, **avec ou sans SLA** (`docs/DAT.md` §44.12 bis) : qu'une prise capture toute la
cellule en un seul instant (un seul disque, sans cohérence applicative), qu'un SLA peut être programmé, ses bornes, et que la
cellule **n'a pas de fichier pour le proposer** — elle le demande à la personne. Quand cette demande vous parvient par la
personne, c'est le geste ci-dessous, **aperçu d'abord**. `briefing.json` porte `snapshots.whole_cell` et
`snapshots.limits` (`min_gap_minutes`, `timezone`).

**Les sondes de santé** (`docs/DAT.md` §75) — HTTPS sur une route TLS du Spark, ou un script exécuté dans la cellule :

```bash
curl -s  http://127.0.0.1:19876/v1/sparks/<spark>/health                       # définitions, états, derniers relevés
curl -s -X POST http://127.0.0.1:19876/v1/sparks/<spark>/health/validate \
     -H 'content-type: application/json' \
     -d '{"kind":"script","target":"pg_isready","expected":0,"schedule":"*/5 * * * *","threshold":3}'  # n'écrit RIEN
curl -s -X POST http://127.0.0.1:19876/v1/sparks/<spark>/health/test -H 'content-type: application/json' -d '{…}'  # exécute une fois, n'écrit rien
curl -s -X PUT  http://127.0.0.1:19876/v1/sparks/<spark>/health/<nom> -H 'content-type: application/json' -d '{…}'   # pose
curl -s -X POST http://127.0.0.1:19876/v1/sparks/<spark>/health/<nom>/suspend    # ou /resume
curl -s -X DELETE http://127.0.0.1:19876/v1/sparks/<spark>/health/<nom>
```

Un script **n'a pas de choix de compte** : `root` sur un Spark enraciné, `spark-docker` sur un Spark rootless, d'après le mode relevé
à l'amorçage. Il tourne 60 s au plus et **seul son code de sortie compte**. Un Spark **protégé** refuse toute écriture, `test` compris,
mais ses relevés continuent. L'agent **dans** la cellule ne pose rien : il **propose** par `/etc/spark/health.?` (§55).

**Le SLA des instantanés** (`docs/DAT.md` §74) :

```bash
curl -s -X POST http://127.0.0.1:19876/v1/sparks/<spark>/sla/preview -H 'content-type: application/json' -d '{…}'  # ce que la politique supprimerait, et `load` : où tombent ses trois prochaines prises face aux autres SLA
curl -s -X PUT  http://127.0.0.1:19876/v1/sparks/<spark>/sla -H 'content-type: application/json' \
     -d '{"schedule":"0 3 * * *","retention_days":7,"retention_count":3,"enabled":true}'
curl -s -X POST http://127.0.0.1:19876/v1/sparks/<spark>/sla/suspend     # gèle la prise ET la suppression ; /resume
curl -s -X DELETE http://127.0.0.1:19876/v1/sparks/<spark>/sla           # aucun instantané n'est supprimé
```

La cadence est en **UTC**, écart minimal 15 minutes. Une rétention qui supprimerait des instantanés est **refusée** (409) tant que
`"accept_deletion": true` n'est pas posé : lire d'abord l'aperçu, qui les nomme. Seuls les instantanés `SLA_…` sont supprimés par le
planificateur, jamais un instantané manuel, et le plus récent est toujours gardé.

**Après chaque geste de sonde ou de SLA, le briefing de la cellule est réécrit** : relire `/etc/spark/BRIEFING.md` dans la cellule
pour constater que la projection a suivi.

**La sauvegarde externe** (`docs/DAT.md` §67) : quand le propriétaire a réglé une destination S3 et qu'elle est **saine**,
`POST /v1/sparks/<nom>/backup` demande un export chiffré du Spark (réponse `202`, la génération est produite en fond, une à la fois ; **la Forge en fait aussi d'elle-même
10 minutes après un instantané**, et réessaie après un échec — `POST …/backup/retry` n'attend pas le délai) et
`GET /v1/sparks/<nom>/backup` dit s'il est **à jour**, **en retard** (de N instantanés) ou **jamais sauvegardé**. `POST /v1/sparks/<nom>/backup/verify` **relit** la dernière sauvegarde (manifeste et taille de l'objet : cinq lignes, `ok`, une cause par écart) sans rien écrire ni demander de
mot de passe ; `POST /v1/sparks/<nom>/backup/verify-deep` la relit **en entier** (télécharge, déchiffre, recalcule l'empreinte : un travail de la file, **coûteux** — le lien est tenu, le fournisseur peut facturer la sortie —, à demander une fois, jamais en boucle ; `GET /v1/backup/jobs` dit où il en est) ; la réponse d'une **destruction** porte `last_backup` (la dernière sauvegarde du Spark détruit, ou `null`) : dites-la à la personne. **Demandez-la avant un
geste qui détruit.** Un Spark protégé se sauvegarde aussi : l'export lit, il ne modifie rien. Sans destination utilisable (non configurée, clé non confirmée,
désactivée), la demande est refusée `409` ; une destination **en panne** accepte encore la demande, car c'est l'envoi qui aboutit qui la rétablit. **Une demande qui échoue est
reprise par la Forge** (5 min, 15 min, 1 h, puis toutes les 6 h) et **le propriétaire est prévenu d'une panne par ses canaux d'alerte** — une fois à la panne, une fois au
rétablissement, un rappel toutes les 24 h : ne relancez pas en boucle. La destination, sa clé, son plafond de débit et la **purge** d'une sauvegarde (`/v1/backup/purge`, qui détruit des points de reprise) sont au propriétaire (section G) : **un agent n'y touche pas**.
**Récupérer** un Spark détruit (ou en faire une copie) depuis sa sauvegarde est aussi son geste : `POST /v1/backup/recover/preview` `{spark_id, generation?, snapshot?, name?, forge_uid?, read_key?}` rend les **contrôles** (R1 à R11 : destination, clé, manifeste, versions, instantané choisi et ce qu'il laisse sur le S3, nom, identité, admission, adresse, espace, réseau et exposition) **sans rien écrire — pas même au journal** ; `POST /v1/backup/recover` rejoue les mêmes contrôles puis agit (`202`, un travail en fond que `GET /v1/backup/recoveries/<id>` suit, rapport ligne par ligne). Il rend le Spark **arrêté** (le démarrer est un geste ordinaire), n'écrit **jamais** au S3, ne se lance pas pendant une sauvegarde, et **rétablit les clés SSH de la fiche** : il est journalisé et **notifié** (`backup.recover`). Proposez-le à la personne ; ne le lancez pas de vous-même. Elle rétablit aussi réseaux privés, routes, ports publiés et protection, **jamais en écrasant** : un domaine déjà routé, un port déjà publié ou un réseau absent est **nommé et non rétabli** (le contrôle R10 le dit avant le geste), et le réseau absent n'est jamais créé ; une route que Caddy refuse reste enregistrée « non appliquée ». Les modes CPU à cœurs attribués (`dedicated`, `shared-pinned`) sont refusés. **Récupérer depuis la sauvegarde d'une AUTRE Forge** (`forge_uid`) exige la clé de sauvegarde de cette Forge, que la personne seule détient (gardée ailleurs) : ne la demandez pas dans une conversation, ne la gardez pas — la garder comme **clé de lecture** exige le mot de passe de garde, c'est son geste (`GET`/`POST`/`DELETE /v1/backup/read-keys` : lister, ajouter, retirer — au propriétaire, **un agent n'y touche pas**). La clé saisie n'est jamais écrite par la Forge.

**Les canaux d'alerte** (webhook, courriel) sont un réglage de la **Forge**, pas d'un Spark : `PUT /v1/notify/channels`, qui exige
le mot de passe des canaux (`docs/DAT.md` §47.3.3). Ils ne figurent volontairement pas dans le briefing d'un Spark.
