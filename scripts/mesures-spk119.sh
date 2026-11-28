#!/usr/bin/env bash
# Banc SPK-119 : « un compte par usage ». Le fragment est PRODUIT par `scripts/comptes-forge.sh`,
# posé dans un VRAI `sshd` (Ubuntu 26.04, OpenSSH 10.2p1 — la distribution de la Forge), et l'on
# regarde ce que chaque compte ATTEINT, avec une clé NUE : la configuration serveur seule protège.
# Le contrôle `SSH-COMPTES` du préflight est ensuite lu contre ce même `sshd`, sain puis dérivé.
#
# @verifies docs/BACKLOG.md#SPK-119 · docs/DAT.md §46.8 (un compte par usage : la configuration
#           de chacun, la mesure du 2026-11-28, le contrôle SSH-COMPTES), §46.7 (les redirections
#           vers une socket UNIX), §46.7.2 (le secours ne peut pas porter de permitopen)
#
# Ce que le banc établit, et qui ne se prouve pas sans `sshd` :
#   1. avant tout compte, le contrôle rend OK « modèle non posé » (les Forges d'aujourd'hui) ;
#   2. le REBOND atteint le port 22 (et rebondit vraiment : `ssh -J`), et rien d'autre — ni un
#      autre port, ni une socket UNIX —, sans commande ni terminal ;
#   3. le SECOURS atteint la socket, sans commande ni terminal ; il atteint aussi le TCP local, et
#      c'est dit (§46.8) : le fermer lui retire sa socket ;
#   4. un `Match` posé dans le fragment s'arrête à la fin de son fichier ;
#   5. le contrôle rend OK sur cette configuration, lue par `sshd -T -C user=…` ;
#   6. une dérive RÉELLE est attrapée par le contrôle ET se constate dans ce que le compte atteint :
#      le rebond qui perd sa ceinture (rien ne s'ouvre encore : le contrôle parle avant), puis son
#      `permitopen` (la socket s'ouvre) ; le secours qui se ferme trop (sa socket disparaît).
#
# Un conteneur jetable, retiré en sortant. Ni navigateur, ni `sparkd`, ni console : ce n'est pas une
# épreuve lourde au sens de CLAUDE.md §15 bis, et il ne prend pas le verrou de `e2e/verrou.mjs`.
#
#   scripts/mesures-spk119.sh           # code 0 si tout est vert, 1 sinon
#
# Prérequis : Docker (et le réseau, la première fois, pour construire l'image), et le venv de
# `sparkd` (`make sparkd-install`).
set -euo pipefail

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi
if [[ $# -gt 0 ]]; then
  echo "Aucun argument attendu (voir --help)." >&2
  exit 2
fi

RACINE="$(cd "$(dirname "$0")/.." && pwd)"
PY="$RACINE/services/sparkd/.venv/bin/python"
IMAGE=spk119-banc
CONTENEUR=spk119-forge
TRAVAIL="$(mktemp -d)"

retirer_le_banc() { docker rm -f "$CONTENEUR" >/dev/null 2>&1 || true; }
trap 'retirer_le_banc; rm -rf "$TRAVAIL"' EXIT
retirer_le_banc

[[ -x "$PY" ]] || { echo "venv de sparkd absent : make sparkd-install" >&2; exit 2; }
command -v docker >/dev/null || { echo "Docker absent" >&2; exit 2; }

# L'image : Ubuntu 26.04 avec `sshd`. Construite une fois, réutilisée ensuite.
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  cat > "$TRAVAIL/Dockerfile" <<'EOF'
FROM ubuntu:26.04
RUN apt-get update -qq \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server openssh-client python3 >/dev/null \
 && mkdir -p /run/sshd
EOF
  docker build -q -t "$IMAGE" "$TRAVAIL" >/dev/null
fi

echec=0
ok() { echo "  ok    $1"; }
ko() { echo "  ÉCHEC $1"; echec=1; }

# --- ce qui tourne DANS la Forge du banc -------------------------------------
# Les témoins : une socket UNIX qui répond « INCUS », un port TCP qui répond « SPARKD ».
cat > "$TRAVAIL/temoins.py" <<'EOF'
import os, socket, threading

def servir(s, texte):
    s.listen(8)
    while True:
        c, _ = s.accept()
        c.sendall(texte)
        c.close()

u = socket.socket(socket.AF_UNIX)
u.bind('/run/temoin.sock')
os.chmod('/run/temoin.sock', 0o666)
t = socket.socket()
t.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
t.bind(('127.0.0.1', 9876))
threading.Thread(target=servir, args=(u, b'INCUS\n'), daemon=True).start()
servir(t, b'SPARKD\n')
EOF

# `essai.sh <compte> <cible>` : ouvre `-L` vers la cible avec la clé nue du compte, et rend ce qui répond.
cat > "$TRAVAIL/essai.sh" <<'EOF'
#!/bin/sh
O="-i /root/k -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=5"
compte=$1; cible=$2
ssh $O -N -f -o ExitOnForwardFailure=yes -L 17001:"$cible" "$compte"@127.0.0.1 2>/dev/null || { echo REFUSE; exit 0; }
sleep 0.5
python3 - <<'P'
import socket
s = socket.socket(); s.settimeout(3)
try:
    s.connect(('127.0.0.1', 17001))
    print((s.recv(100).decode().strip() or 'VIDE').split('\n')[0][:7])
except Exception:
    print('VIDE')
P
pkill -f "L 17001" 2>/dev/null; sleep 0.3
EOF

# Ce que `ssh` obtient d'une commande ou d'un terminal sous un compte.
cat > "$TRAVAIL/session.sh" <<'EOF'
#!/bin/sh
O="-i /root/k -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o LogLevel=ERROR -o ConnectTimeout=5"
compte=$1; mode=$2
if [ "$mode" = tty ]; then ssh $O -tt "$compte"@127.0.0.1 2>&1 | head -c 200
else ssh $O "$compte"@127.0.0.1 'echo EXECUTE' 2>&1 | head -c 200; fi
EOF

docker run -d --name "$CONTENEUR" "$IMAGE" sleep 3600 >/dev/null
docker cp "$TRAVAIL/temoins.py" "$CONTENEUR:/temoins.py"
docker cp "$TRAVAIL/essai.sh" "$CONTENEUR:/essai.sh"
docker cp "$TRAVAIL/session.sh" "$CONTENEUR:/session.sh"
docker cp "$RACINE/scripts/comptes-forge.sh" "$CONTENEUR:/comptes-forge.sh"
dedans() { docker exec "$CONTENEUR" sh -c "$1"; }

# La Forge du banc : la configuration d'installation (§46.2), une clé NUE, les témoins, `sshd`.
dedans 'ssh-keygen -q -t ed25519 -N "" -f /root/k
        install -d -m700 /root/.ssh; install -m600 /root/k.pub /root/.ssh/authorized_keys
        printf "PermitRootLogin prohibit-password\nX11Forwarding no\nAllowTcpForwarding local\nAllowStreamLocalForwarding no\n" > /etc/ssh/sshd_config.d/90-spark.conf
        printf "MaxSessions 7\n" > /etc/ssh/sshd_config.d/99-apres.conf'
docker exec -d "$CONTENEUR" python3 /temoins.py
dedans '/usr/sbin/sshd'
sleep 1

relancer_sshd() { dedans 'pkill -x sshd; sleep 0.3; /usr/sbin/sshd; sleep 0.7'; }
essai() { docker exec "$CONTENEUR" sh /essai.sh "$1" "$2" | tr -d '\r\n'; }

# Le contrôle du préflight, LU contre le `sshd` du banc (lecture seule, comme en production).
controle() {
  "$PY" - "$CONTENEUR" <<'EOF'
import subprocess, sys
from sparkd import preflight
from sparkd.preflight import Hote

conteneur = sys.argv[1]

def executer(cmd):
    r = subprocess.run(["docker", "exec", conteneur, *cmd], capture_output=True, text=True, timeout=30)
    return r.stdout if r.returncode == 0 else None

def lire(chemin):
    return executer(["cat", chemin])

v = preflight.comptes_par_usage(Hote(executer=executer, lire=lire, presence=lambda b: True,
                                     declarations=lambda: [], configuration_attendue=lambda: None))
print(f"{v.etat}|{v.releve}")
EOF
}

echo "1. avant tout compte, le modèle n'est pas posé"
r="$(controle)"; echo "   $r"
[[ "$r" == ok\|*"pas posé"* ]] && ok "le contrôle rend OK, et le dit" || ko "contrôle inattendu : $r"

echo "2. le fragment, produit par le script, posé dans un vrai sshd"
dedans 'sh /comptes-forge.sh > /etc/ssh/sshd_config.d/91-spark-comptes.conf
        useradd -m -s /usr/sbin/nologin spark-rebond
        useradd -m -s /usr/sbin/nologin spark-secours
        for u in spark-rebond spark-secours; do
          install -d -m700 -o $u -g $u /home/$u/.ssh
          install -m600 -o $u -g $u /root/k.pub /home/$u/.ssh/authorized_keys
        done
        sshd -t'
relancer_sshd
ok "sshd -t accepte le fragment ; comptes posés avec une clé NUE"

echo "3. le REBOND atteint le port 22, rien d'autre"
r="$(essai spark-rebond 127.0.0.1:22)";   [[ "$r" == SSH-2.0 ]] && ok "port 22 : atteint" || ko "port 22 : $r"
r="$(essai spark-rebond 127.0.0.1:9876)"; [[ "$r" == VIDE ]]    && ok "port 9876 : refusé" || ko "port 9876 : $r"
r="$(essai spark-rebond /run/temoin.sock)"; [[ "$r" == VIDE ]]  && ok "socket UNIX : refusée" || ko "socket UNIX : $r"
r="$(dedans 'sh /session.sh spark-rebond cmd' || true)"; [[ "$r" != *EXECUTE* ]] && ok "commande : refusée" || ko "commande exécutée : $r"
r="$(dedans 'sh /session.sh spark-rebond tty' || true)"; [[ "$r" == *"PTY allocation request failed"* ]] \
  && ok "terminal : refusé" || ko "terminal : $r"
r="$(dedans 'ssh -i /root/k -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o LogLevel=ERROR \
  -o ProxyCommand="ssh -i /root/k -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o LogLevel=ERROR -W 127.0.0.1:22 spark-rebond@127.0.0.1" \
  root@127.0.0.1 "echo REBOND-OK" 2>&1' | tr -d '\r' || true)"
[[ "$r" == *REBOND-OK* ]] && ok "ssh -W rebondit vraiment jusqu'à une cellule" || ko "le rebond ne rebondit pas : $r"

echo "4. le SECOURS atteint la socket, ni commande ni terminal"
r="$(essai spark-secours /run/temoin.sock)"; [[ "$r" == INCUS ]] && ok "socket UNIX : atteinte" || ko "socket UNIX : $r"
r="$(essai spark-secours 127.0.0.1:9876)";   [[ "$r" == SPARKD ]] \
  && ok "TCP local : atteint aussi (dit au §46.8 : le fermer ferme sa socket)" || ko "TCP local : $r"
r="$(dedans 'sh /session.sh spark-secours cmd' || true)"; [[ "$r" != *EXECUTE* ]] && ok "commande : refusée" || ko "commande exécutée : $r"
r="$(dedans 'sh /session.sh spark-secours tty' || true)"; [[ "$r" == *"PTY allocation request failed"* ]] \
  && ok "terminal : refusé" || ko "terminal : $r"

echo "5. un Match s'arrête à la fin de son fichier"
g="$(dedans 'sshd -T -C user=root,host=localhost,addr=127.0.0.1 | grep -E "^(maxsessions|permitopen) " | tr "\n" " "')"
r="$(dedans 'sshd -T -C user=spark-rebond,host=localhost,addr=127.0.0.1 | grep -E "^maxsessions " | tr "\n" " "')"
echo "   root : $g · rebond : $r"
[[ "$g" == *"maxsessions 7"* && "$g" == *"permitopen any"* && "$r" == *"maxsessions 7"* ]] \
  && ok "le MaxSessions du fichier suivant reste général" || ko "la portée du Match déborde"

echo "6. le contrôle lit cette configuration"
r="$(controle)"; echo "   $r"
[[ "$r" == ok\|*"spark-rebond : conforme"*"spark-secours : conforme"* ]] \
  && ok "OK sur la configuration produite" || ko "contrôle inattendu : $r"

echo "7. le rebond perd sa ceinture : le contrôle l'attrape AVANT que la seconde condition tombe"
# §46.7.1 : deux conditions indépendantes — `permitopen` dans la ligne, `AllowStreamLocalForwarding no`
# dans le serveur. Perdre UNE seule n'ouvre rien : c'est le moment où le contrôle doit parler.
dedans "sed -i 's/AllowStreamLocalForwarding no/AllowStreamLocalForwarding local/' /etc/ssh/sshd_config.d/91-spark-comptes.conf"
relancer_sshd
r="$(essai spark-rebond /run/temoin.sock)"
[[ "$r" == VIDE ]] && ok "rien ne s'ouvre encore : PermitOpen *:22 tient seul la porte" \
  || ko "la socket est déjà atteinte : $r"
r="$(controle)"; echo "   $r"
[[ "$r" == echec\|*"spark-rebond : allowstreamlocalforwarding : attendu no, effectif local"* ]] \
  && ok "le contrôle l'attrape, avant que rien ne soit ouvert" || ko "le contrôle ne l'attrape pas : $r"

echo "7 bis. le rebond perd aussi son permitopen : la porte s'ouvre pour de bon"
dedans "sed -i '/PermitOpen \*:22/d' /etc/ssh/sshd_config.d/91-spark-comptes.conf"
relancer_sshd
r="$(essai spark-rebond /run/temoin.sock)"
[[ "$r" == INCUS ]] && ok "la dérive est réelle : le rebond atteint la socket (Incus en root, en production)" \
  || ko "la dérive ne s'est pas produite : $r"
r="$(controle)"; echo "   $r"
[[ "$r" == echec\|*"permitopen : attendu *:22, effectif any"* ]] \
  && ok "le contrôle nomme aussi le permitopen perdu" || ko "le contrôle ne l'attrape pas : $r"

echo "8. une dérive RÉELLE : le secours se ferme trop"
dedans 'sh /comptes-forge.sh > /etc/ssh/sshd_config.d/91-spark-comptes.conf
        sed -i "/^Match User spark-secours/a\\    PermitOpen none" /etc/ssh/sshd_config.d/91-spark-comptes.conf'
relancer_sshd
r="$(essai spark-secours /run/temoin.sock)"
[[ "$r" == VIDE ]] && ok "la dérive est réelle : le secours n'atteint plus sa socket" || ko "la dérive ne s'est pas produite : $r"
r="$(controle)"; echo "   $r"
[[ "$r" == echec\|*"spark-secours : permitopen : attendu any, effectif none"* ]] \
  && ok "le contrôle l'attrape : un secours trop fermé n'est pas plus sain" || ko "le contrôle ne l'attrape pas : $r"

echo "9. le fragment rétabli, le contrôle revient au vert"
dedans 'sh /comptes-forge.sh > /etc/ssh/sshd_config.d/91-spark-comptes.conf'
relancer_sshd
r="$(controle)"
[[ "$r" == ok\|* ]] && ok "OK" || ko "contrôle inattendu : $r"

if [[ $echec -eq 0 ]]; then echo "VERT"; else echo "ROUGE"; fi
exit $echec
