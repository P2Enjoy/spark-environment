#!/usr/bin/env bash
# La campagne de la MACHINE : les épreuves de `e2e/forge-vm/epreuves/`, groupées par démarrage, une machine fraîche par groupe, UN groupe à la fois.
#
# @spec docs/BACKLOG.md#SPK-138 · docs/DAT.md §28.8 (phase 3 : les parcours migrent vers les épreuves de la machine — qui ne valent que si une commande les rejoue) · §51.6 (le banc, ses épreuves)
#       · CLAUDE.md §15 bis (une seule épreuve lourde à la fois : le verrou est celui du banc, ce script ne lance jamais deux groupes ensemble)
#
# Pourquoi des GROUPES et non toutes les épreuves dans un seul démarrage : certaines laissent un état que d'autres supposent absent. `spk199-securite` suppose « une Forge jamais analysée » et rougit après
# `spk198-analyse` (mesuré le 2026-12-01) ; `spk195-sortie` et `repetition-deploiement` exigent un `sparkd` D'AVANT ; les épreuves `--nue` exigent une machine sans Forge. La composition de chaque groupe est celle
# de l'essai qui l'a prouvé vert, au premier plan, avec les mêmes arguments ; les groupes 2, 8, 9 et 14 ont en outre été joués PAR ce script le 2026-12-02 (verts, code de sortie 0) ; les groupes 22 (SPK-196) et 23 (SPK-204) ont été joués seuls, par la même commande du banc.
#
# Un réglage d'épreuve est un ARGUMENT NOMMÉ (CLAUDE.md §3), pas une variable d'environnement :
#   --liste             imprime les groupes et sort, sans rien lancer
#   --groupe <n>        ne joue que le groupe <n>
#   --depuis <n>        joue les groupes <n> et suivants (reprise après un rouge)
#   --travail <dossier> où la machine écrit ses disques (défaut : .dev, sur disque ; /tmp est un tmpfs, donc de la RAM)
#   -h, --help          cette aide
#
# Durée : une machine se monte en 2 à 4 minutes ; le total est de plusieurs heures (une analyse complète dure 21 minutes, le rattrapage du SLA 25).
set -euo pipefail

RACINE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TRAVAIL="$RACINE/.dev"
SEUL=""
DEPUIS=1
LISTE=0

usage() { sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed -e '$d' -e 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --liste) LISTE=1; shift ;;
    --groupe) [ $# -ge 2 ] || { echo "--groupe attend un numéro." >&2; exit 2; }; SEUL="$2"; shift 2 ;;
    --groupe=*) SEUL="${1#*=}"; shift ;;
    --depuis) [ $# -ge 2 ] || { echo "--depuis attend un numéro." >&2; exit 2; }; DEPUIS="$2"; shift 2 ;;
    --depuis=*) DEPUIS="${1#*=}"; shift ;;
    --travail) [ $# -ge 2 ] || { echo "--travail attend un dossier." >&2; exit 2; }; TRAVAIL="$2"; shift 2 ;;
    --travail=*) TRAVAIL="${1#*=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    # Un argument inconnu est REFUSÉ, jamais ignoré : un réglage mal orthographié doit se voir tout de suite (§53.4).
    *) echo "Argument inconnu : $1 (voir --help)" >&2; exit 2 ;;
  esac
done

# --- les groupes : « libellé | arguments du banc ». `@PROD@` et `@AVANT@` sont les roues d'avant, construites plus bas. -----------------------------------------------
GROUPES=(
  "le banc complet : la Forge du cloud-init redémarrée pour de vrai|"
  "quotas, réseau, mémoire, plafond, débit, routes, alertes|--epreuve spk135-debit,spk139-141-routes,spk140-alertes,spk142-reseau,spk146-memoire,spk152-plafond"
  "la liste, les routes, le dossier pour un agent, les commandes SSH|--epreuve spk173-179-liste-routes,spk150-154-dossier-acces"
  "les notes et les propositions .?|--epreuve spk136-notes-propositions"
  "le clavier, l'alerte hors bande, la révocation malgré le gel|--epreuve spk138-lot1-clavier,spk138-lot1-alerte-gel"
  "l'amorçage rend la cellule joignable|--epreuve spk82-amorcage-joignable"
  "les écoutes UDP au préflight|--epreuve spk134-udp"
  "la récupération depuis la sauvegarde externe|--epreuve spk166-recuperation"
  "la sortie des Sparks : le produit sur Incus réel|--epreuve spk193-produit"
  "la mise à jour d'une Forge qui portait un Spark, et la facette « Sortie »|--rapide --roue @AVANT@ --epreuve spk195-sortie"
  "l'analyse de sécurité complète (21 min)|--epreuve spk198-analyse"
  "l'onglet Sécurité et la quarantaine, sur une machine FRAÎCHE|--epreuve spk199-securite,spk200-quarantaine"
  "le rattrapage du SLA après un vrai arrêt de sparkd (25 min)|--epreuve spk182-rattrapage"
  "la fenêtre d'un Spark : la fumée|--rapide --epreuve fumee-fenetre-spark"
  "la répétition du déploiement : production → HEAD par la console, et le retour arrière|--rapide --roue @PROD@ --epreuve repetition-deploiement"
  "l'assistant « Installer cette Forge » : le miroir natif, un second diagnostic|--nue --epreuve spk68-installation"
  "l'assistant : une machine inéligible|--nue --epreuve spk68-ineligible"
  "l'assistant : l'adoption d'un zpool vide|--nue --epreuve spk68-adoption-vide"
  "l'assistant : la reprise après une vraie panne|--nue --epreuve spk68-reprise"
  "l'assistant : sudo interactif, plus d'Internet|--nue --epreuve spk68-refus"
  "l'assistant : une clé refusée, un support devenu occupé|--nue --epreuve spk68-garde-fous"
  "le socle de sortie de la Forge, modifié depuis son onglet sur une cellule en marche (M6)|--rapide --epreuve spk196-socle"
  "la détection d'intrusions : Suricata et CrowdSec posés par le cloud-init, sans partage ni videur actif (SPK-204)|--rapide --epreuve spk204-ids"
)
# Volontairement HORS campagne : `spk68-adoption` (ROUGE à dessein tant que l'arbitrage de docs/INCONSISTENCY_REPORT.md n'a pas eu lieu), et les MESURES (`mesure-*`, `mesures-*`, `spk160-export`, `spk193-mesures`, `spk204-mesures-*`, `spk217-mesures`) :
# elles ne prouvent rien du produit, elles le mesurent.

if [ "$LISTE" = 1 ]; then
  i=1
  for g in "${GROUPES[@]}"; do printf '%2d  %s\n      %s\n' "$i" "${g%%|*}" "${g#*|}"; i=$((i + 1)); done
  exit 0
fi

mkdir -p "$TRAVAIL"
ROUES="$TRAVAIL/roues"

# La roue d'AVANT, construite depuis le commit, comme un déploiement installerait celui de HEAD : `git archive <commit> services/sparkd`, version imposée à l'outil de construction.
construire_roue() {  # $1 = nom du dossier, $2 = commit
  local dossier="$ROUES/$1"
  if ! ls "$dossier"/out/*.whl >/dev/null 2>&1; then
    rm -rf "$dossier"; mkdir -p "$dossier/src" "$dossier/out"
    git -C "$RACINE" archive "$2" services/sparkd | tar -x -C "$dossier/src"
    SETUPTOOLS_SCM_PRETEND_VERSION="0.post1.dev0+g$2" "$RACINE/services/sparkd/.venv/bin/python" -m pip wheel -q --no-deps -w "$dossier/out" "$dossier/src/services/sparkd" >&2
  fi
  ls "$dossier"/out/*.whl | head -1
}

# Une épreuve lourde tourne-t-elle déjà ? Se lit avec des crochets : sans eux, la commande se compterait elle-même.
occupe() { pgrep -f '[q]emu-system|[c]hrome-headless|[n]ode --test' >/dev/null; }

total=${#GROUPES[@]}
rouges=()
i=0
for g in "${GROUPES[@]}"; do
  i=$((i + 1))
  [ -z "$SEUL" ] || [ "$SEUL" = "$i" ] || continue
  [ "$i" -ge "$DEPUIS" ] || continue
  libelle="${g%%|*}"; args="${g#*|}"
  # La machine du groupe précédent met quelques secondes à mourir (mesuré : `qemu` encore là quand le script reprend la main) : on attend jusqu'à une minute avant de conclure que quelqu'un d'AUTRE tient le poste.
  for _ in $(seq 1 30); do occupe || break; sleep 2; done
  if occupe; then
    echo "Une épreuve lourde tourne déjà sur ce poste (plus d'une minute) : le groupe $i n'est pas lancé. Cherchez qui la tient (CLAUDE.md §15 bis) ; ce script ne force rien." >&2
    exit 3
  fi
  case "$args" in *@PROD@*) args="${args//@PROD@/$(construire_roue prod a003ac285)}" ;; esac
  case "$args" in *@AVANT@*) args="${args//@AVANT@/$(construire_roue avant 099528b)}" ;; esac
  echo "=== groupe $i/$total — $libelle"
  echo "    make forge-vm ARGS=\"--travail $TRAVAIL $args\""
  if make -C "$RACINE" forge-vm ARGS="--travail $TRAVAIL $args"; then
    echo "--- groupe $i : VERT"
  else
    echo "--- groupe $i : ROUGE" >&2
    rouges+=("$i")
  fi
done

echo
if [ ${#rouges[@]} -eq 0 ]; then echo "Campagne de la machine : tous les groupes joués sont VERTS."; exit 0; fi
echo "Campagne de la machine : groupe(s) ROUGE(S) : ${rouges[*]} — relancer avec --groupe <n> pour un seul." >&2
exit 1
