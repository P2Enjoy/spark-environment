"""@verifies docs/BACKLOG.md#SPK-216 · docs/DAT.md §42.15 (git, élément du relevé,
            ses familles, ce que voit un Spark déjà amorcé, ce que l'agent en
            lit), §42.1 (la table des éléments), §42.11 et §42.11 ter (les
            gabarits de pose, `xbps` et `apt-rpm`), §42.12 (aucune ligne sur une
            famille qui ne le reçoit pas), §42.14 (la capacité `git`), §42.7 (le
            compte rendu), §42.8 (le journal) · docs/manuel/M6-acces.md

Le constat qui fonde l'unité, le 2026-12-19 : sur `app-lumissoly`, `git` venait de
l'image Ubuntu, et l'amorçage ne le posait nulle part. Mesuré le même jour, aucune
image de conteneur des familles servies ne le porte : un Spark Debian 13 avait une
identité pour cloner (§17.5) et rien pour cloner.

Trois étages, comme pour SPK-213 : les fonctions du module (le relevé, le
jugement, la table, les scripts) ; l'API contre le doublon de pilote, dont les
preuves marquées « rouge » échouaient sur le code d'avant ; le texte que l'agent
lit. La pose au vrai gestionnaire de paquets se joue dans
`test_amorcage_git_conteneur_debian.py`.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sparkd import bootstrap, familles
from sparkd import briefing as briefing_service
from sparkd.app import create_app
from sparkd.config import load

GIO = 1024 ** 3

#: Le relevé d'une Debian 13 fraîche : rien d'installé, `git` compris.
DEBIAN = {"os_id": "debian", "os_suite": "trixie", "os_like": "",
          "os_suite_amont": "absent", "arch": "x86_64"}


def _brut(os_id: str, like: str = "", **reste) -> dict[str, str]:
    return {"os_id": os_id, "os_suite": "x", "os_like": like, **reste}


# --- Étage 1 : le module ------------------------------------------------------


def test_le_releve_interroge_git_et_rend_sa_ligne():
    assert "git --version" in bootstrap.RELEVE
    assert "git=%s" in bootstrap.RELEVE
    # §42.9.8 : la garde d'un pipeline vide, sans quoi l'absence se lit « présent ».
    assert '[ -n "$git" ] || git=absent' in bootstrap.RELEVE


def test_rouge_une_cellule_SANS_git_rend_une_ligne_git_ABSENTE():
    vus = bootstrap.juger({**DEBIAN, "git": "absent"})
    ligne = next((v for v in vus if v["key"] == "git"), None)
    assert ligne is not None, [v["key"] for v in vus]
    assert ligne["state"] == bootstrap.ABSENT
    assert ligne["label"] == bootstrap.LIBELLES["git"] == "git"
    assert "git" in bootstrap.manques(vus)


def test_un_git_qui_REPOND_est_present_et_sa_version_se_lit():
    vus = bootstrap.juger({**DEBIAN, "git": "git version 2.47.3"})
    ligne = next(v for v in vus if v["key"] == "git")
    assert ligne["state"] == bootstrap.PRESENT
    assert ligne["detail"] == "git version 2.47.3"
    assert "git" not in bootstrap.manques(vus)


def test_un_releve_MUET_sur_git_ne_le_dit_pas_present():
    """Une ligne absente du relevé n'est pas « présent » (§14.6)."""
    ligne = next(v for v in bootstrap.juger(dict(DEBIAN)) if v["key"] == "git")
    assert ligne["state"] == bootstrap.ABSENT


def test_l_ordre_git_apres_les_cles_avant_le_depot():
    assert familles.AVEC_DOCKER == ("sshd", "cles", "git", "depot", "docker", "compose")
    assert [v["key"] for v in bootstrap.juger(dict(DEBIAN))] == list(familles.AVEC_DOCKER)


@pytest.mark.parametrize("cle", ["apt", "dnf", "zypper", "pacman", "apk", "xbps", "apt-rpm"])
def test_toute_famille_qui_sait_le_poser_RECOIT_git(cle):
    famille = familles.FAMILLES[cle]
    assert familles.GIT in famille.elements
    assert familles.capacites(famille)["git"] is True


def test_emerge_ne_recoit_PAS_git_et_ne_rend_aucune_ligne():
    """§42.15 : pas d'arbre Portage, même cause que son `sshd` (§42.11 ter).
    Une ligne « absent » nommerait un manque qu'aucun geste ne comble (§42.12)."""
    emerge = familles.FAMILLES["emerge"]
    assert familles.GIT not in emerge.elements
    assert familles.capacites(emerge)["git"] is False
    vus = bootstrap.juger(_brut("gentoo", git="absent"))
    assert "git" not in [v["key"] for v in vus]


def test_une_famille_INCONNUE_n_a_ni_ligne_ni_capacite_git():
    assert familles.capacites(None)["git"] is False
    assert "git" not in [v["key"] for v in bootstrap.juger(_brut("busybox"))]


def test_une_apt_SANS_dépôt_Docker_reçoit_git_quand_même():
    """Kali n'a pas de Docker (§42.9.2 bis) ; `git` ne dépend pas de Docker."""
    vus = bootstrap.juger(_brut("kali", "debian", os_suite="kali-rolling", git="absent"))
    cles = [v["key"] for v in vus]
    assert "git" in cles and "docker" not in cles


@pytest.mark.parametrize("os_id, like, attendu", [
    ("debian", "", "apt-get install -y -qq git"),
    ("ubuntu", "debian", "apt-get install -y -qq git"),
    ("almalinux", "rhel centos fedora", "dnf install -y -q git"),
    ("opensuse-tumbleweed", "opensuse suse", "zypper --non-interactive install -y git"),
    ("arch", "", "pacman -S --noconfirm --needed git"),
    ("alpine", "", "apk add --no-cache git"),
    ("void", "", "xbps-install -Sy git"),
    ("altlinux", "", "apt-get install -y -qq git"),
])
def test_le_script_de_pose_est_celui_de_la_famille_MESURE(os_id, like, attendu):
    commande = bootstrap.script_pour("git", _brut(os_id, like))
    assert commande is not None and commande[:2] == ["sh", "-c"]
    script = commande[-1]
    assert attendu in script
    assert script.index("set -e") < script.index(attendu)
    # La préparation mesurée de la famille précède la pose (§42.11).
    preparer = bootstrap.PREPARER[familles.de_identite(os_id, tuple(like.split())).paquets]
    if preparer:
        assert script.index(preparer) < script.index(attendu)


def test_git_n_est_pas_DANS_le_script_ssh():
    """§42.15 : `git` n'est pas un paquet glissé dans `paquets_ssh`, qui ne se pose
    que si `sshd` manque — un Spark déjà joignable ne l'aurait jamais reçu."""
    for famille in familles.FAMILLES.values():
        assert "git" not in famille.paquets_ssh


def test_emerge_n_a_pas_de_script_git():
    assert bootstrap.script_pour("git", _brut("gentoo")) is None


# --- Étage 2 : l'API ----------------------------------------------------------


def _client(tmp_path):
    client = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "r.db"),
                                         "SPARKD_DRIVER": "fake"})))
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    return client


def _creer_spark(client, nom="crm", image="images:debian/13"):
    assert client.post("/v1/sparks", json={
        "name": nom, "image": image, "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    return nom


def _amorcer(client, nom, rootless=False):
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": rootless})
    assert reponse.status_code == 200, reponse.text
    return reponse.json()


def _ligne(corps, cle):
    return next((i for i in corps["items"] if i["key"] == cle), None)


def _commandes(client, nom) -> list[str]:
    return [c[-1] for c in client.app.state.incus.created[nom].get("commands", [])]


def test_API_rouge_le_premier_amorcage_POSE_git_et_le_dit(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    corps = _amorcer(client, nom)
    ligne = _ligne(corps, "git")
    assert ligne is not None, [i["key"] for i in corps["items"]]
    assert ligne["outcome"] == "installé"
    assert ligne["state"] == "present"
    assert ligne["detail"].startswith("git version ")
    # `cles` reste absent : la fixture n'accorde aucune clé (§42.10.4), ce qui
    # n'est pas l'objet de cette preuve. Tout le reste est en place.
    manquants = {i["key"] for i in corps["items"] if i["state"] != "present"}
    assert manquants <= {"cles"}, manquants


def test_API_le_releve_d_un_Spark_neuf_dit_git_ABSENT(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    corps = client.get(f"/v1/sparks/{nom}/bootstrap").json()
    ligne = _ligne(corps, "git")
    assert ligne is not None and ligne["state"] == "absent"
    assert corps["complete"] is False


def test_API_un_second_amorcage_laisse_git_INCHANGE(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    _amorcer(client, nom)
    corps = _amorcer(client, nom)
    assert _ligne(corps, "git")["outcome"] == "inchangé"


def test_API_un_Spark_amorce_AVANT_ne_recoit_QUE_git(tmp_path):
    """Le cas d'un Spark amorcé avant SPK-216, sur une image sans `git` : le
    rejouer pose `git` et rien d'autre — aucune commande Docker, donc ni le
    démon ni la pile du locataire ne redémarrent (§42.1, §42.15)."""
    client = _client(tmp_path)
    nom = _creer_spark(client)
    _amorcer(client, nom)
    fake = client.app.state.incus
    fake.created[nom]["runtime"].pop("git")
    fake._persist()
    avant = len(_commandes(client, nom))
    corps = _amorcer(client, nom)
    assert _ligne(corps, "git")["outcome"] == "installé"
    # `cles` est rejoué à chaque amorçage : la fixture n'accorde aucune clé
    # (§42.10.4). Il s'écrit par `push_file`, jamais par une pose de paquet.
    sorts = {i["key"]: i["outcome"] for i in corps["items"]
             if i["key"] not in ("git", "cles")}
    assert set(sorts.values()) <= {"inchangé"}, sorts
    joues = _commandes(client, nom)[avant:]
    poses = [c for c in joues if "install" in c or "apk add" in c]
    assert len(poses) == 1 and "git" in poses[0], poses
    # Le mot « docker » figure dans l'attente de résolution commune à toute pose
    # (`getent hosts download.docker.com`) : la preuve porte sur les PAQUETS.
    assert not any(p in c for c in poses
                   for p in ("docker-ce", "docker-compose-plugin", "rootless"))


def test_API_le_journal_porte_git_quand_il_est_pose(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    _amorcer(client, nom)
    import json
    entree = client.get("/v1/audit?action=spark.bootstrap&limit=5").json()["entries"][0]
    assert "git" in json.loads(entree["payload"])["items"]


def test_API_une_Alpine_recoit_git_sans_Docker(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client, "alpin", "images:alpine/3.21")
    corps = _amorcer(client, nom)
    cles = [i["key"] for i in corps["items"]]
    assert "git" in cles and "docker" not in cles
    assert _ligne(corps, "git")["outcome"] == "installé"


def test_API_le_catalogue_publie_la_capacite_git(tmp_path):
    client = _client(tmp_path)
    entrees = client.get("/v1/images").json()["images"]
    debian = next(i for i in entrees if i["reference"].startswith("images:debian/"))
    assert debian["capabilities"]["git"] is True


# --- Étage 3 : ce que l'agent lit ---------------------------------------------

_CELLULE = {
    "name": "crm", "ipv4_address": "10.77.0.17", "protected": False,
    "cpu_mode": "shared", "cpu_reservation": 0.5,
    "memory_reservation_bytes": GIO, "storage_bytes": 5 * GIO,
    "network_reservation_bps": 10_000_000, "docker_enabled": 1,
}


def _modele(os_id: str | None):
    releve = None if os_id is None else {
        "observed_at": "2026-12-19T10:02:27+00:00", "openssh_version": "1:9",
        "docker_version": "5:29", "compose_version": "2.40",
        "docker_mode": "enracine", "managed_items": ["git"], "os_id": os_id}
    return briefing_service.modele(
        _CELLULE, forge_public_address="", routes=[], ports=[],
        environment=[], bootstrap=releve, written_at="2026-12-19T10:02:27+00:00")


def _ligne_git(modele, rendu):
    texte = (briefing_service.markdown(modele) if rendu == "briefing"
             else briefing_service.dossier(modele))
    return next((l for l in texte.splitlines() if l.startswith("- git :")), None)


@pytest.mark.parametrize("rendu", ["briefing", "dossier"])
def test_l_agent_lit_que_git_est_PRESENT_apres_l_amorcage(rendu):
    ligne = _ligne_git(_modele("debian"), rendu)
    assert ligne is not None, "le texte ne nomme pas git"
    assert "paquets de la distribution" in ligne
    assert "git --version" in ligne
    # §5 : une définition, jamais un état recopié qui périme.
    assert "2.47" not in ligne


@pytest.mark.parametrize("rendu", ["briefing", "dossier"])
def test_l_agent_lit_que_git_n_est_PAS_garanti_avant_l_amorcage(rendu):
    ligne = _ligne_git(_modele(None), rendu)
    assert ligne is not None
    assert "si l'image le porte" in ligne


@pytest.mark.parametrize("rendu", ["briefing", "dossier"])
def test_l_agent_lit_qu_une_famille_sans_git_est_a_equiper_soi_meme(rendu):
    ligne = _ligne_git(_modele("gentoo"), rendu)
    assert ligne is not None
    assert "à installer soi-même" in ligne
    assert "paquets de la distribution" not in ligne
