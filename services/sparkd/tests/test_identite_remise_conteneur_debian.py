"""@verifies docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7 (la remise de l'identité
            par l'amorçage rootless), §17.6 (le compte qui présente
            l'identité), §42.2 quater (le dossier du compte reste à root) ·
            CLAUDE.md §15 (les composants critiques ne sont pas remplacés par des
            mocks)

Ce que cette preuve garde et que le dossier temporaire ne peut pas garder : **après
la remise, le compte `spark-docker` se sert réellement de la clé.** Dans un
conteneur Debian 13, avec un vrai compte, un vrai `chown`, un vrai `sshd` qui joue
le tiers (GitHub) et un vrai client `ssh` lancé SOUS CE COMPTE :

- une paire créée sous `/root` et déjà posée chez le tiers est illisible pour le
  compte, qui est refusé ;
- `identity.REMISE`, joué en root, la remet au compte : même empreinte, droits de
  `ssh`, dossier resté à root, copie de root intacte — et le tiers, dont la liste
  n'a pas bougé, l'accepte ;
- rejouée, la remise ne fait rien (code `RIEN`) et ne change pas la clé.

Le script joué est `identity.REMISE` tel quel. Comme
`test_identite_rootless_conteneur_debian.py`, ce n'est PAS une cellule Incus : ni
idmap, ni démon rootless, ni `incus exec`. Ignorée, avec sa raison, sans Docker ou
sans les paquets.
"""

from __future__ import annotations

import subprocess

import pytest

from sparkd import identity

from test_identite_rootless_conteneur_debian import IMAGE, _docker_disponible

SCENARIO = r"""
set -u
export DEBIAN_FRONTEND=noninteractive
if ! { apt-get update -qq && apt-get install -y -qq openssh-client openssh-server; } >/dev/null 2>&1; then
  echo "setup=IMPOSSIBLE"; exit 0
fi
set -e
cat > /remise.sh <<'FIN_DU_SCRIPT_DE_REMISE'
@@REMISE@@
FIN_DU_SCRIPT_DE_REMISE

useradd -m -s /bin/bash spark-docker
useradd -m -s /bin/bash deploy
mkdir -p /run/sshd /home/spark-docker/.ssh /home/deploy/.ssh
chmod 700 /home/deploy/.ssh; chown deploy:deploy /home/deploy/.ssh
# La seconde porte du §42.2 quater, telle que l'amorçage rootless la laisse.
echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILklM4dl9E+GCZog4f8+fV4q3fR0CvBnyFDMmDcrFbYT poste" \
  > /home/spark-docker/.ssh/authorized_keys
chown root:spark-docker /home/spark-docker/.ssh /home/spark-docker/.ssh/authorized_keys
chmod 750 /home/spark-docker/.ssh; chmod 640 /home/spark-docker/.ssh/authorized_keys
/usr/sbin/sshd -p 2222 -o ListenAddress=127.0.0.1
sleep 1

se_presenter() {
  runuser -u spark-docker -- ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new \
    -p 2222 deploy@127.0.0.1 id -un 2>/dev/null || echo REFUSE
}
fiche() { stat -c '%U:%G %a' "$1"; }

# --- A. l'identité créée AVANT l'amorçage : sous /root, posée chez le tiers ------
mkdir -p /root/.ssh; chmod 700 /root/.ssh
ssh-keygen -t ed25519 -N '' -C spark:crm -f /root/.ssh/id_ed25519 >/dev/null
cp /root/.ssh/id_ed25519.pub /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys; chmod 600 /home/deploy/.ssh/authorized_keys
echo "A_connexion=$(se_presenter)"
echo "A_empreinte=$(ssh-keygen -lf /root/.ssh/id_ed25519.pub | cut -d' ' -f2)"

# --- B. la remise, jouée en root par l'amorçage ----------------------------------
set +e
sh /remise.sh /home/spark-docker/.ssh spark-docker /root/.ssh >/tmp/b.pub
echo "B_code=$?"
set -e
echo "B_privee=$(fiche /home/spark-docker/.ssh/id_ed25519)"
echo "B_publique=$(fiche /home/spark-docker/.ssh/id_ed25519.pub)"
echo "B_dossier=$(fiche /home/spark-docker/.ssh)"
echo "B_root_inchangee=$(fiche /root/.ssh/id_ed25519)"
echo "B_empreinte=$(ssh-keygen -lf /home/spark-docker/.ssh/id_ed25519.pub | cut -d' ' -f2)"
echo "B_sortie_empreinte=$(ssh-keygen -lf /tmp/b.pub | cut -d' ' -f2)"
echo "B_connexion=$(se_presenter)"

# --- C. rejouée : rien ------------------------------------------------------------
set +e
sh /remise.sh /home/spark-docker/.ssh spark-docker /root/.ssh >/dev/null
echo "C_code=$?"
set -e
echo "C_empreinte=$(ssh-keygen -lf /home/spark-docker/.ssh/id_ed25519.pub | cut -d' ' -f2)"
echo "FIN=ok"
"""


@pytest.fixture(scope="module")
def conteneur():
    raison = _docker_disponible()
    if raison:
        pytest.skip(raison)
    fini = subprocess.run(
        ["docker", "run", "--rm", "-i", IMAGE, "sh", "-c",
         "cat > /scenario.sh && sh /scenario.sh"],
        input=SCENARIO.replace("@@REMISE@@", identity.REMISE),
        capture_output=True, text=True, timeout=300, check=False)
    mesures = dict(
        ligne.split("=", 1) for ligne in fini.stdout.splitlines() if "=" in ligne)
    if mesures.get("setup") == "IMPOSSIBLE":
        pytest.skip("les paquets openssh ne peuvent pas être installés dans le "
                    "conteneur d'épreuve (pas de réseau ?)")
    assert mesures.get("FIN") == "ok", (
        f"le scénario n'est pas allé au bout (code {fini.returncode}).\n"
        f"stdout :\n{fini.stdout}\nstderr :\n{fini.stderr[-2000:]}")
    return mesures


def test_A_avant_la_remise_le_compte_est_REFUSE_par_le_tiers(conteneur):
    assert conteneur["A_connexion"] == "REFUSE"


def test_B_apres_la_remise_le_tiers_ACCEPTE_le_compte_avec_la_meme_cle(conteneur):
    assert conteneur["B_code"] == "0"
    assert conteneur["B_connexion"] == "deploy", \
        "le tiers, dont la liste n'a PAS bougé, accepte le compte rootless"
    assert conteneur["B_empreinte"] == conteneur["A_empreinte"]
    assert conteneur["B_sortie_empreinte"] == conteneur["A_empreinte"], \
        "la sortie du script est la clé publique remise"


def test_B_les_droits_sont_ceux_de_ssh_et_le_dossier_reste_a_root(conteneur):
    assert conteneur["B_privee"] == "spark-docker:spark-docker 600"
    assert conteneur["B_publique"] == "spark-docker:spark-docker 644"
    assert conteneur["B_dossier"] == "root:spark-docker 750"
    assert conteneur["B_root_inchangee"] == "root:root 600"


def test_C_rejouee_la_remise_ne_fait_RIEN(conteneur):
    assert conteneur["C_code"] == str(identity.RIEN)
    assert conteneur["C_empreinte"] == conteneur["A_empreinte"]
