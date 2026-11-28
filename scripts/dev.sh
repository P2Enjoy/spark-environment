#!/usr/bin/env bash
# Pile de developpement : sparkd (pilote factice) + hote console + un S3 local.
#
# @spec docs/BACKLOG.md#SPK-23 · docs/DAT.md §28.1 (deux processus, aucun
#       service a orchestrer ; l'ecart tombe avec le S3 local), §28.2 (le serveur local)
# @spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.13 (le S3 de developpement est un
#       vrai S3 local : MinIO, image epinglee, identifiants jetables)
#
# sparkd et la console n'ont aucune dependance externe. Le S3 de la sauvegarde
# externe, lui, est un SERVICE REEL (§67.13) : un MinIO dans un conteneur Docker,
# sur la boucle locale. Sans Docker, la pile demarre quand meme — la sauvegarde
# externe reste a l'etat vide, et le script le DIT ; `--sans-s3` le demande.
set -euo pipefail

RACINE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# SPK-100 · docs/DAT.md §53.4 : le repertoire d'etat est un ARGUMENT NOMME, et
# non une variable d'environnement. Il se lit alors dans la commande qui l'a
# employe et dans `--help` ; une variable ne laisse aucune trace de son passage.
ETAT="$RACINE/.dev"
COMMANDE=up
S3_PORT=19000
AVEC_S3=1
# SPK-161 · §67.13 : l'image est EPINGLEE (la meme que les preuves, `e2e/s3/minio.mjs`). MinIO est sous AGPLv3 :
# il ne sert qu'au developpement et aux preuves, il n'est ni distribue ni installe avec le produit (CLAUDE.md §19).
IMAGE_S3=quay.io/minio/minio:RELEASE.2025-04-22T22-12-26Z
NOM_S3=spark-dev-s3

usage() {
  cat <<'AIDE'
dev.sh — pile de developpement : sparkd (pilote factice) + hote console.

  up                 Demarre les deux processus. Defaut.
  seed               Applique le seed et sort.
  --state <chemin>   Repertoire d'etat de la pile. Defaut : <depot>/.dev
  --s3-port <port>   Port local du S3 de developpement (MinIO). Defaut : 19000
  --sans-s3          Ne demarre pas le S3 local : la sauvegarde externe reste a l'etat vide.
  -h, --help         Affiche cette aide.

Le S3 local est un conteneur MinIO (Docker requis) aux identifiants JETABLES, qui ne
valent que sur la boucle locale (sparkd.seed.S3_DEV_*). Il est retire a l'arret.
AIDE
}

# Un argument inconnu est REFUSE, jamais ignore : un reglage mal orthographie
# doit se voir tout de suite, et non au moment ou l'on cherche pourquoi rien n'a
# change (§53.4).
while [ $# -gt 0 ]; do
  case "$1" in
    --state)
      [ $# -ge 2 ] || { echo "--state attend un chemin." >&2; exit 2; }
      ETAT="$2"; shift 2 ;;
    --state=*) ETAT="${1#*=}"; shift ;;
    --s3-port)
      [ $# -ge 2 ] || { echo "--s3-port attend un port." >&2; exit 2; }
      S3_PORT="$2"; shift 2 ;;
    --s3-port=*) S3_PORT="${1#*=}"; shift ;;
    --sans-s3) AVEC_S3=0; shift ;;
    -h|--help) usage; exit 0 ;;
    # Une OPTION mal orthographiee est refusee ici, avant tout effet : c'est le
    # cas que le §53.4 vise — un reglage ignore en silence.
    -*) echo "Option inconnue : $1" >&2; usage >&2; exit 2 ;;
    # La COMMANDE reste validee par le `case` du bas, qui la refuse avec la meme
    # aide. Elle y arrive apres la fusion de l'inventaire, comportement que la
    # preuve du SPK-41 emploie et qui n'a rien a voir avec un levier cache.
    *) COMMANDE="$1"; shift ;;
  esac
done

[ -n "$ETAT" ] || { echo "--state ne peut pas etre vide." >&2; exit 2; }
case "$S3_PORT" in ''|*[!0-9]*) echo "--s3-port doit etre un entier." >&2; exit 2 ;; esac
export SPARKD_DB="${SPARKD_DB:-$ETAT/spark.db}"
export SPARKD_DRIVER=fake
export SPARKD_BIND="${SPARKD_BIND:-127.0.0.1:9876}"
export SPARK_CONSOLE_PORT="${SPARK_CONSOLE_PORT:-5173}"
export SPARK_CONSOLE_STATE="${SPARK_CONSOLE_STATE:-$ETAT/servers.json}"
PY="$RACINE/services/sparkd/.venv/bin/python"

mkdir -p "$ETAT"

# --- le S3 local (SPK-161 · §67.13) ----------------------------------------------------------------------------
# Les identifiants viennent du seed : UNE source, jamais deux copies qui divergeraient.
S3_URL=""
S3_DEMARRE_ICI=0

demarrer_s3() {
  [ "$AVEC_S3" = 1 ] || { echo "S3 local : desactive (--sans-s3) — la sauvegarde externe reste a l'etat vide."; return 0; }
  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
    echo "S3 local : Docker est indisponible — la sauvegarde externe reste a l'etat vide (--sans-s3 pour ne plus l'afficher)." >&2
    return 0
  fi
  local acces secret
  acces="$("$PY" -c 'from sparkd import seed; print(seed.S3_DEV_ACCES)')"
  secret="$("$PY" -c 'from sparkd import seed; print(seed.S3_DEV_SECRET)')"
  if ! docker ps --format '{{.Names}}' | grep -qx "$NOM_S3"; then
    docker rm -f "$NOM_S3" >/dev/null 2>&1 || true
    docker run -d --rm --name "$NOM_S3" --memory 768m -p "127.0.0.1:$S3_PORT:9000" \
      -e "MINIO_ROOT_USER=$acces" -e "MINIO_ROOT_PASSWORD=$secret" \
      "$IMAGE_S3" server /data >/dev/null || { echo "S3 local : le conteneur n'a pas pu demarrer." >&2; return 0; }
    S3_DEMARRE_ICI=1
  fi
  local essai=0
  until curl -fsS -m 2 "http://127.0.0.1:$S3_PORT/minio/health/live" >/dev/null 2>&1; do
    essai=$((essai + 1))
    [ "$essai" -lt 40 ] || { echo "S3 local : MinIO ne repond pas sur le port $S3_PORT." >&2; return 0; }
    sleep 1
  done
  S3_URL="http://127.0.0.1:$S3_PORT"
  # Un MinIO neuf n'a pas de bucket ; le registre, lui, peut garder sa destination d'un jour a l'autre.
  "$PY" -m sparkd.seed --preparer-bucket "$S3_URL"
}

arreter_s3() {
  if [ "$S3_DEMARRE_ICI" = 1 ]; then
    docker rm -f "$NOM_S3" >/dev/null 2>&1 || true
    echo "S3 local retire."
  fi
}

# L'inventaire de la console pointe sur le sparkd local (§28.2). Il est ecrit a
# chaque demarrage : c'est un fichier de developpement, pas une preference.
#
# SPK-41 : forme COURANTE du fichier (§22.4.2), et DEUX serveurs.
#
# Un seul serveur ne montrerait ni le selecteur — le produit affiche alors le
# nom plutot qu'un controle mort — ni un tunnel ferme. Le second est declare par
# ALIAS, le genre que le §22.4 bis introduit, et il est deliberement injoignable :
# le catalogue doit montrer un serveur qu'on n'atteint pas, sinon l'ecran ne
# presenterait jamais que le cas heureux (CLAUDE.md §8).
PORT="${SPARKD_BIND##*:}"

# CORRECTION du 2026-08-21 : ce fichier etait REECRIT a chaque demarrage, donc
# tout serveur ajoute depuis la console disparaissait au redemarrage suivant. Le
# responsable devait les ressaisir a chaque fois.
#
# Les deux serveurs de developpement restent garantis — sans eux la pile ne
# montre ni le selecteur ni un tunnel ferme —, mais ils sont FUSIONNES dans
# l'inventaire existant au lieu de l'ecraser. Un fichier de developpement peut
# etre recree ; ce qu'un humain y a saisi, non.
python3 - "$SPARK_CONSOLE_STATE" "$PORT" <<'FUSION'
import json, sys
from pathlib import Path

chemin, port = Path(sys.argv[1]), int(sys.argv[2])
attendus = [
    {"name": "local", "kind": "local", "host": "127.0.0.1", "port": port},
    {"name": "recette", "kind": "alias", "sshHost": "spark-recette",
     "remotePort": 9876},
]

etat = {"version": 1, "current": "local", "servers": [], "anchors": {}}
try:
    lu = json.loads(chemin.read_text(encoding="utf-8"))
    if isinstance(lu, dict) and isinstance(lu.get("servers"), list):
        etat = lu
except (OSError, ValueError):
    pass   # fichier absent ou illisible : on repart du modele

# Les entrees du responsable sont conservees telles quelles ; seules celles que
# la pile garantit sont remises a jour — le port de `local` change avec
# SPARKD_BIND.
noms = {s.get("name") for s in attendus}
etat["servers"] = attendus + [s for s in etat["servers"] if s.get("name") not in noms]
if not any(s.get("name") == etat.get("current") for s in etat["servers"]):
    etat["current"] = "local"
etat.setdefault("anchors", {})
etat.setdefault("version", 1)
chemin.write_text(json.dumps(etat, ensure_ascii=False, indent=2) + "\n",
                  encoding="utf-8")
FUSION

case "$COMMANDE" in
  seed)
    demarrer_s3
    trap arreter_s3 EXIT
    "$PY" -m sparkd.seed ${S3_URL:+--s3-url "$S3_URL"}
    ;;
  up)
    demarrer_s3
    if [ ! -f "$SPARKD_DB" ]; then
      echo "Registre absent : application du seed."
      "$PY" -m sparkd.seed ${S3_URL:+--s3-url "$S3_URL"}
    fi
    "$PY" -m sparkd &
    SPARKD_PID=$!
    trap 'kill $SPARKD_PID 2>/dev/null || true; arreter_s3' EXIT INT TERM
    echo "sparkd    http://127.0.0.1:$PORT  (pilote factice, registre $SPARKD_DB)"
    [ -z "$S3_URL" ] || echo "s3 local  $S3_URL  (MinIO, bucket spark-dev, identifiants jetables)"
    echo "console   http://127.0.0.1:$SPARK_CONSOLE_PORT"
    # SPK-117 · docs/DAT.md §62.1 : le lanceur, pour que la console se
    # redémarre depuis son avertissement.
    cd "$RACINE/apps/webui" && node host/lanceur.js
    ;;
  *)
    usage >&2; exit 2 ;;
esac
