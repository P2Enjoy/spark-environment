#!/usr/bin/env bash
# Banc SPK-113 : « une route TLS ne se sert plus en clair ». La configuration est
# PRODUITE par `build_config`, posée sur un vrai Caddy à la version de la Forge, et
# on regarde ce que Caddy répond. Aucune copie à la main : si le code change, c'est
# le code qui est mesuré.
#
# @verifies docs/BACKLOG.md#SPK-113 · docs/DAT.md §18.2 (une route TLS est précédée
#           de sa redirection), §18.3 (la mesure du 2026-11-25 et la décision)
#
# Ce que le banc établit, et qui ne se prouve pas sans Caddy :
#   1. la forme d'AVANT (la configuration produite, redirection retirée) sert
#      `http://` d'une route TLS en clair : l'amont est atteint, rien ne renvoie ;
#   2. la forme produite renvoie `http://` vers `https://`, en `308`, chemin et
#      requête conservés ;
#   3. une route `tls = 0` reste servie en clair, et un domaine non routé garde
#      son `404` ;
#   4. la configuration relue (`GET /config/`) égale celle posée (le contrôle
#      ING-CONCORDE du préflight en dépend) ;
#   5. un défi ACME `HTTP-01` PASSE, la redirection en place : contre une autorité
#      ACME locale (un second Caddy, `acme_server`), avec le défi `TLS-ALPN`
#      désactivé pour que seul `HTTP-01` puisse réussir — sans quoi l'essai ne
#      prouverait rien (mesuré : sinon l'émission passe par `TLS-ALPN`).
#
# Seule la politique d'émission est changée au point 5 (l'autorité locale remplace
# Let's Encrypt, qui ne peut pas joindre un conteneur) : le serveur HTTP, ses routes
# et la redirection sont ceux du code.
#
# Trois conteneurs jetables sur un réseau jetable, retirés en sortant. Ni navigateur,
# ni `sparkd`, ni console : ce n'est pas une épreuve lourde au sens de CLAUDE.md
# §15 bis, et il ne prend pas le verrou de `e2e/verrou.mjs`.
#
#   scripts/mesures-spk113.sh           # code 0 si tout est vert, 1 sinon
#
# Prérequis : Docker, et le venv de `sparkd` (`make sparkd-install`).
set -euo pipefail

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi
if [[ $# -gt 0 ]]; then
  echo "Aucun argument attendu (voir --help)." >&2
  exit 2
fi

RACINE="$(cd "$(dirname "$0")/.." && pwd)"
PY="$RACINE/services/sparkd/.venv/bin/python"
# La version de la Forge : docs/PROD_MIGRATIONS.md §1, ligne « Caddy ».
CADDY=caddy:2.6.2
TLS_DOMAINE=tls.essai.test
CLAIR_DOMAINE=clair.essai.test
TRAVAIL="$(mktemp -d)"
RESEAU=spk113-reseau
PORT=18113

retirer_le_banc() {
  docker rm -f spk113-avant spk113-apres spk113-ca spk113-client >/dev/null 2>&1 || true
  docker network rm "$RESEAU" >/dev/null 2>&1 || true
}
trap 'retirer_le_banc; rm -rf "$TRAVAIL"' EXIT
retirer_le_banc

[[ -x "$PY" ]] || { echo "venv de sparkd absent : make sparkd-install" >&2; exit 2; }
command -v docker >/dev/null || { echo "Docker absent" >&2; exit 2; }

# --- les configurations, depuis le code --------------------------------------
"$PY" - "$TRAVAIL" "$TLS_DOMAINE" "$CLAIR_DOMAINE" <<'EOF'
import copy, json, sys, tempfile
from pathlib import Path
from sparkd import ingress, migrations
from sparkd.db import connect

travail, tls, clair = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
connexion = connect(Path(tempfile.mkdtemp()) / "banc.db")
migrations.upgrade(connexion)
connexion.execute(
    "INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,"
    "memory_reservation_bytes,network_reservation_bps,storage_bytes,"
    "ipv4_address,created_at,updated_at) VALUES ('S1','banc','images:debian/13',"
    "'shared',0.5,1,1,1,'10.77.0.16','x','x')")
ingress.declare(connexion, "S1", tls, 8080)
ingress.declare(connexion, "S1", clair, 8080, tls=False)

# La forme produite, TELLE QUELLE : c'est elle qui est posée et relue.
produite = ingress.build_config(connexion)
# La forme d'AVANT SPK-113 : la même, sans les routes de redirection.
serveur = lambda c: c["apps"]["http"]["servers"][ingress.SERVER_NAME]
avant = copy.deepcopy(produite)
serveur(avant)["routes"] = [r for r in serveur(avant)["routes"] if not ingress.est_redirection(r)]
n = sum(1 for r in serveur(produite)["routes"] if ingress.est_redirection(r))
assert n == 1, f"une seule route TLS déclarée, donc une redirection : {n}"
(travail / "produite.json").write_text(json.dumps(produite))
(travail / "avant.json").write_text(json.dumps(avant))

# Point 5 : seule la politique d'émission change — l'autorité locale, HTTP-01 seul.
locale = copy.deepcopy(produite)
locale["apps"]["tls"]["automation"]["policies"] = [{"issuers": [{
    "module": "acme", "ca": "https://ca.test/acme/local/directory",
    "email": "banc@essai.test", "trusted_roots_pem_files": ["/tmp/root.crt"],
    "challenges": {"tls-alpn": {"disabled": True}},
}]}]
(travail / "locale.json").write_text(json.dumps(locale))
EOF

docker pull -q "$CADDY" >/dev/null
echec=0
ok() { echo "  ok    $1"; }
ko() { echo "  ÉCHEC $1"; echec=1; }

poser() {  # poser <conteneur> <fichier> : POST /load, depuis l'intérieur
  docker cp "$TRAVAIL/$2" "$1:/tmp/config.json"
  docker exec "$1" wget -qO- --header "Content-Type: application/json" \
    --post-file /tmp/config.json http://127.0.0.1:2019/load
}
reponse() {  # reponse <port> <hôte> <chemin> : ligne de statut et en-tête Location
  curl -s -o /dev/null -D - -m 5 -H "Host: $2" "http://127.0.0.1:$1$3" \
    | tr -d '\r' | grep -E '^(HTTP|Location)' | tr '\n' ' '
}

docker run -d --name spk113-avant -p "127.0.0.1:$PORT:80" "$CADDY" caddy run >/dev/null
docker run -d --name spk113-apres -p "127.0.0.1:$((PORT + 1)):80" "$CADDY" caddy run >/dev/null
sleep 2

echo "1. la forme d'avant sert une route TLS en clair"
poser spk113-avant avant.json >/dev/null
r="$(reponse "$PORT" "$TLS_DOMAINE" /chemin?x=1)"
echo "   $r"
# Un `502` : l'amont (10.77.0.16) est atteint — ou tenté — et rien ne renvoie.
[[ "$r" == HTTP/1.1\ 502* && "$r" != *Location* ]] \
  && ok "http:// atteint l'amont, sans renvoi (le constat du 2026-09-23)" \
  || ko "la forme d'avant ne sert pas en clair : $r"

echo "2. la forme produite renvoie http:// vers https://"
if poser spk113-apres produite.json >/dev/null; then ok "POST /load accepte la configuration"; else ko "POST /load refusé"; fi
r="$(reponse "$((PORT + 1))" "$TLS_DOMAINE" '/chemin?x=1')"
echo "   $r"
[[ "$r" == "HTTP/1.1 308 Permanent Redirect Location: https://$TLS_DOMAINE/chemin?x=1 " ]] \
  && ok "308 vers https://, chemin et requête conservés" \
  || ko "redirection inattendue : $r"

echo "3. une route en clair le reste, un domaine non routé garde son 404"
r="$(reponse "$((PORT + 1))" "$CLAIR_DOMAINE" /)"
[[ "$r" == HTTP/1.1\ 502* && "$r" != *Location* ]] \
  && ok "la route tls = 0 est servie en clair, sans renvoi" || ko "route en clair : $r"
r="$(reponse "$((PORT + 1))" inconnu.essai.test /)"
[[ "$r" == HTTP/1.1\ 404* ]] && ok "un domaine non routé : 404" || ko "domaine non routé : $r"

echo "4. la configuration relue égale celle posée"
docker exec spk113-apres wget -qO- http://127.0.0.1:2019/config/ > "$TRAVAIL/relue.json"
if "$PY" -c "import json,sys; a=json.load(open(sys.argv[1])); b=json.load(open(sys.argv[2])); sys.exit(0 if a==b else 1)" \
    "$TRAVAIL/produite.json" "$TRAVAIL/relue.json"; then
  ok "GET /config/ rend la configuration posée, à l'identique"
else
  ko "GET /config/ diffère de la configuration posée"
fi

echo "5. un défi ACME HTTP-01 passe, la redirection en place"
docker network create "$RESEAU" >/dev/null
cat > "$TRAVAIL/Caddyfile" <<'EOT'
{
	pki {
		ca local {
			name banc
		}
	}
}
ca.test {
	tls internal
	acme_server
}
EOT
docker run -d --name spk113-ca --network "$RESEAU" --network-alias ca.test \
  -v "$TRAVAIL/Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY" caddy run --config /etc/caddy/Caddyfile >/dev/null
sleep 4
docker exec spk113-ca cat /data/caddy/pki/authorities/local/root.crt > "$TRAVAIL/root.crt"
docker run -d --name spk113-client --network "$RESEAU" --network-alias "$TLS_DOMAINE" "$CADDY" caddy run >/dev/null
sleep 2
docker cp "$TRAVAIL/root.crt" spk113-client:/tmp/root.crt
poser spk113-client locale.json >/dev/null
for _ in $(seq 1 30); do
  docker logs spk113-client 2>&1 | grep -q 'certificate obtained successfully' && break
  sleep 1
done
journal="$(docker logs spk113-client 2>&1)"
grep -q '"challenge_type":"http-01"' <<<"$journal" \
  && ok "le défi tenté est HTTP-01" || ko "le défi tenté n'est pas HTTP-01"
grep -q '"msg":"served key authentication".*"challenge":"http-01"' <<<"$journal" \
  && ok "Caddy a répondu au défi HTTP-01 sur le port 80" || ko "Caddy n'a pas répondu au défi"
grep -q "certificate obtained successfully" <<<"$journal" \
  && ok "le certificat est obtenu, redirection en place" || ko "aucun certificat obtenu"
r="$(docker run --rm --network "$RESEAU" curlimages/curl:8.5.0 -s -o /dev/null -D - -m 5 "http://$TLS_DOMAINE/x" \
  | tr -d '\r' | grep -E '^(HTTP|Location)' | tr '\n' ' ')"
[[ "$r" == "HTTP/1.1 308 Permanent Redirect Location: https://$TLS_DOMAINE/x " ]] \
  && ok "et la même route renvoie toujours vers https://" || ko "redirection perdue après émission : $r"

if [[ $echec -eq 0 ]]; then echo "VERT"; else echo "ROUGE"; fi
exit $echec
