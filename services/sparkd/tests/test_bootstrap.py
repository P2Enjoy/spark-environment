"""@verifies docs/BACKLOG.md#SPK-54 · docs/BACKLOG.md#SPK-76 ·
            docs/DAT.md §42.9 (la famille de la cellule décide) ·
            docs/DAT.md §41.2 (Docker vient du dépôt
            AMONT), §42.1 (détecter d'abord, n'installer que les manques),
            §42.5 (exec_capture, et le code de sortie qui n'est pas une erreur),
            §42.6 (ce que la détection exécute), §42.7 (le contrat d'API),
            §42.8 (ce que le journal reçoit), §42.2 bis (reprise rootless) ·
            §35 (un Spark protégé) · docs/BACKLOG.md#SPK-216 · docs/DAT.md §42.15
            (`git`, sixième élément, dans l'ordre et sur les familles qui le
            reçoivent)

Ce que ces preuves gardent, et c'est LE point de l'unité : la détection porte sur
l'**origine** du paquet Docker, pas sur sa présence. Un `docker.io` de
distribution est présent *et* inutilisable (§41.2) ; le déclarer bon rendrait
l'amorçage inutile là où il sert — un Spark où aucune pile ne tournera.

La seconde garde est le silence : un second amorçage ne doit RIEN faire. Un geste
qui réinstallerait « au cas où » redémarrerait le démon Docker du locataire, donc
sa production.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from sparkd import bootstrap, familles
from sparkd.app import create_app
from sparkd.config import load

GIO = 1024**3


def _client(tmp_path):
    client = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "b.db"),
                                         "SPARKD_DRIVER": "fake"})))
    # L'admission refuse tant que la capacité de la Forge n'est pas relevée : on
    # ignore ce qui existe, donc rien ne peut être admis (§7.7).
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    return client


def _creer(client, nom="helo", demarrer=True):
    reponse = client.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000})
    assert reponse.status_code == 201, reponse.text
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    if demarrer:
        assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    return nom


#: Une clé publique valide, pour rendre une cellule RÉELLEMENT complète.
#: SPK-82 · §42.10.4 : une cellule sans aucune clé accordée n'est pas complète,
#: elle est fermée à tout le monde. Les preuves d'idempotence montaient jusqu'ici
#: des cellules « complètes » que personne n'aurait pu atteindre.
CLE_PUBLIQUE = ("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILklM4dl9E+GCZog4f8+fV4q3f"
                "R0CvBnyFDMmDcrFbYT poste")


def _accorder_cle(client, nom, label="poste"):
    """Enregistre une clé au registre et l'accorde au Spark."""
    reponse = client.post("/v1/ssh-keys",
                          json={"label": label, "public_key": CLE_PUBLIQUE})
    assert reponse.status_code in (201, 409), reponse.text
    assert client.post(f"/v1/sparks/{nom}/ssh-keys/{label}").status_code == 200
    return label


def _poser_runtime(client, nom, **valeurs):
    """Pose l'état de RUNTIME de la cellule factice (§28.4, §42.5).

    Sans lui, la détection n'aurait rien à observer et l'amorçage ne serait
    éprouvable que sur une cellule vierge — c'est-à-dire jamais sur le cas qui
    compte, celle qui est déjà complète.
    """
    pilote = client.app.state.incus
    pilote.created[nom].setdefault("runtime", {}).update(valeurs)
    pilote._persist()


# --- LE POINT QUI DÉCIDE : l'origine, pas la présence (§41.2) ---------------


def test_un_docker_io_de_DISTRIBUTION_est_un_DEFAUT_et_pas_un_etat_acceptable(tmp_path):
    """Il est présent, et il est inutilisable : son profil AppArmor refuse
    `socketpair()` sous imbrication. Le déclarer bon ferait dire à l'amorçage
    qu'un Spark est prêt alors qu'aucune pile n'y tournera."""
    vus = bootstrap.juger({
        "os_id": "debian", "os_suite": "trixie",
        "sshd": "active", "cles": "absent",
        "docker": "Docker version 26.1.5", "origine": "docker.io",
        "compose": "absent"})
    docker = next(v for v in vus if v["key"] == "docker")
    assert docker["state"] == bootstrap.DEFECT
    assert docker["state"] != bootstrap.PRESENT
    assert "docker.io" in docker["detail"]
    assert "socketpair" in docker["detail"], "le détail dit POURQUOI"
    # …et il entre dans les manques : un défaut se corrige.
    assert "docker" in bootstrap.manques(vus)


def test_un_docker_ce_du_depot_AMONT_est_present(tmp_path):
    vus = bootstrap.juger({
        "os_id": "debian", "os_suite": "trixie",
        "sshd": "active", "cles": "absent",
        "depot_distro": "debian", "depot_suite": "trixie",
        "docker": "Docker version 29.7.2", "origine": "docker-ce",
        "docker_version": "5:29.7.2-1~debian.13~trixie",
        "compose": "Docker Compose version v2"})
    docker = next(v for v in vus if v["key"] == "docker")
    assert docker["state"] == bootstrap.PRESENT
    assert "29.7.2" in docker["detail"]


def test_les_trois_etats_existent_et_ne_se_reduisent_pas_a_un_booleen(tmp_path):
    """§42.7 : réduire à présent/absent rendrait le `docker.io` inexprimable."""
    assert len({bootstrap.PRESENT, bootstrap.ABSENT, bootstrap.DEFECT}) == 3


def test_l_installation_de_docker_RETIRE_d_abord_le_paquet_de_distribution(tmp_path):
    """Les laisser cohabiter ne réparerait rien : c'est le profil AppArmor du
    paquet de la distribution qui casse, et il resterait posé (§41.2)."""
    # SPK-98 : le brut NOMME la cellule. Sans lui, `script_pour` n'a pas de
    # famille et ne fabrique — délibérément — aucune commande : on ne pose pas
    # des paquets Debian sur une distribution qu'on n'a pas identifiée (§42.11).
    debian = {"os_id": "debian", "os_suite": "trixie"}
    commande = bootstrap.script_pour("docker", debian)
    script = commande[-1]
    assert "purge" in script and "docker.io" in script
    assert script.index("purge") < script.index("docker-ce")
    # Et il vient du dépôt amont, pas de la distribution.
    depot = bootstrap.script_pour("depot", debian)[-1]
    assert "download.docker.com" in depot
    # §42.9.2 ter : le dépôt pose `curl` LUI-MÊME. L'hériter de l'élément
    # « serveur SSH » le laissait absent sur toute image qui a déjà un `sshd` —
    # mesuré sur Kali, où l'amorçage rendait « Command not found ».
    assert "curl" in depot and depot.index("curl") < depot.index("docker.asc")


# --- La détection, et ce qu'elle n'affirme pas (§42.6, §14.6) ---------------


def test_les_cles_qui_DIFFERENT_du_registre_sont_un_defaut_pas_une_absence(tmp_path):
    vus = bootstrap.juger({"cles": "a" * 64}, cles_voulues="b" * 64)
    cles = next(v for v in vus if v["key"] == "cles")
    assert cles["state"] == bootstrap.DEFECT
    assert "cles" in bootstrap.manques(vus)


def test_sans_etat_voulu_la_conformite_des_cles_n_est_pas_PRETENDUE(tmp_path):
    """§14.6 : « inconnu » n'est pas « bon ». Le détail le dit."""
    vus = bootstrap.juger({"cles": "a" * 64}, cles_voulues=None)
    cles = next(v for v in vus if v["key"] == "cles")
    assert cles["state"] == bootstrap.PRESENT
    assert "non vérifiée" in cles["detail"]


def test_le_releve_n_expose_QU_UNE_empreinte_tronquee(tmp_path):
    """§21.2 : une clé publique entière ne traverse pas le journal."""
    assert "cut -c1-64" in bootstrap.RELEVE
    assert len(bootstrap.empreinte("ssh-ed25519 AAAA... responsable")) == 64


def test_le_releve_n_ECRIT_rien(tmp_path):
    """Il doit pouvoir être lancé sur la production du locataire sans effet."""
    for interdit in ("apt-get install", "systemctl enable", "rm ", "> /etc"):
        assert interdit not in bootstrap.RELEVE, interdit


def test_le_releve_rootless_exige_un_SERVICE_et_un_SOCKET_utilisable(tmp_path):
    """Un compte de service seul n'est pas un démon. Le cas réel avait bien
    `spark-docker`, mais `docker.service` était inactive et aucun client ne
    pouvait joindre le socket rootless (§42.2 bis)."""
    assert "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$uid/bus" in bootstrap.RELEVE
    assert "systemctl --user is-active docker.service" in bootstrap.RELEVE
    assert "DOCKER_HOST=unix:///run/user/$uid/docker.sock docker info" in bootstrap.RELEVE
    assert "id spark-docker >/dev/null 2>&1 && echo rootless" not in bootstrap.RELEVE


# --- Le contrat d'API (§42.7) -----------------------------------------------


def test_le_releve_est_une_LECTURE_et_n_amorce_pas(tmp_path):
    """§42.7 : on peut regarder sans agir. Faire de la détection l'effet de bord
    d'une écriture obligerait à amorcer pour savoir s'il y a lieu d'amorcer."""
    client = _client(tmp_path)
    nom = _creer(client)
    reponse = client.get(f"/v1/sparks/{nom}/bootstrap")
    assert reponse.status_code == 200, reponse.text
    corps = reponse.json()
    assert corps["complete"] is False
    assert [v["key"] for v in corps["items"]] == list(bootstrap.ELEMENTS)
    # AUCUNE entrée au journal : une lecture ne se journalise pas (§36.7).
    entrees = client.get("/v1/audit?action=spark.bootstrap").json()["entries"]
    assert entrees == []


def test_un_Spark_SANS_CELLULE_est_refuse_en_le_nommant(tmp_path):
    client = _client(tmp_path)
    client.post("/v1/sparks", json={
        "name": "neuf", "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000})
    for appel in (client.get, client.post):
        reponse = appel("/v1/sparks/neuf/bootstrap")
        assert reponse.status_code == 409, reponse.text
        assert reponse.json()["detail"]["error"] == "spark_not_reachable"


def test_une_cellule_A_L_ARRET_est_refusee_en_disant_pourquoi(tmp_path):
    """L'amorçage exécute des commandes DANS la cellule : elle doit tourner."""
    client = _client(tmp_path)
    nom = _creer(client, "arrete", demarrer=False)
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert reponse.status_code == 409
    assert reponse.json()["detail"]["error"] == "spark_not_running"
    assert "DANS la cellule" in reponse.json()["detail"]["message"]


def test_un_Spark_PROTEGE_refuse_l_amorcage(tmp_path):
    """§35 : l'amorçage installe des paquets et redémarre des services chez le
    locataire — exactement ce que la protection arrête. Elle se lève par son
    geste distinct, jamais au passage (DESIGN_SYSTEM.md §6.23)."""
    client = _client(tmp_path)
    nom = _creer(client)
    assert client.post(f"/v1/sparks/{nom}/protection",
                       json={"password": "mot-de-passe-long-et-valide"}
                       ).status_code == 200
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap")
    # 423, et non 409 : c'est le code que le §35.5 a fixé pour TOUTE écriture
    # visant un Spark protégé. Une seconde convention pour le même refus
    # obligerait la console à en connaître deux.
    assert reponse.status_code == 423, reponse.text
    assert reponse.json()["detail"]["error"] == "spark_protected"
    # Le relevé, lui, reste possible : lire ne modifie rien.
    assert client.get(f"/v1/sparks/{nom}/bootstrap").status_code == 200


# --- LE SILENCE : un second amorçage ne fait RIEN (§42.1) -------------------


def test_un_amorcage_sur_cellule_COMPLETE_ne_fait_rien_et_le_DIT(tmp_path):
    """C'est là qu'un geste bavard casserait la production du locataire : il
    redémarrerait le démon Docker pour rien."""
    client = _client(tmp_path)
    nom = _creer(client)
    # SPK-82 · §42.10.4 : une cellule COMPLÈTE a une clé. Sans elle, elle est
    # fermée à tout le monde, et la preuve montait un état qui n'existe pas.
    _accorder_cle(client, nom)
    _poser_runtime(client, nom, sshd="active", os_id="debian",
                   os_suite="trixie", depot_distro="debian",
                   depot_suite="trixie",
                   docker="Docker version 29.7.2", origine="docker-ce",
                   compose="Docker Compose version v2",
                   # SPK-216 · §42.15 : une cellule complète a aussi `git`.
                   git="git version 2.47.3",
                   # SPK-94 · §42.2 quater : une cellule que le produit a deja
                   # amorcee n'a plus le bandeau de sa distribution. Sans cette
                   # ligne, « complete » decrirait un etat que l'amorcage
                   # laisserait encore quelque chose a faire.
                   motd_distro="absent",
                   cles=bootstrap.empreinte(
                       client.app.state.incus.created[nom]["files"].get(
                           "/root/.ssh/authorized_keys", "")))
    pilote = client.app.state.incus
    avant = len(pilote.created[nom].get("commands", []))

    reponse = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert reponse.status_code == 200, reponse.text
    corps = reponse.json()
    assert corps["changed"] is False
    assert corps["complete"] is True
    assert all(ligne["outcome"] == "inchangé" for ligne in corps["items"])
    assert all(ligne["action"] == "aucune" for ligne in corps["items"])

    # UNE seule commande de plus : le relevé. Aucun script d'installation.
    apres = pilote.created[nom].get("commands", [])
    assert len(apres) - avant == 1, apres[avant:]
    assert "apt-get install" not in json.dumps(apres[avant:])


def test_un_amorcage_qui_ne_change_RIEN_est_quand_meme_journalise(tmp_path):
    """§42.8 : savoir que quelqu'un a demandé le geste et que rien n'était à
    faire est une information. Son absence ferait croire qu'il n'a pas été
    tenté."""
    client = _client(tmp_path)
    nom = _creer(client)
    # SPK-82 · §42.10.4 : une cellule COMPLÈTE a une clé. Sans elle, elle est
    # fermée à tout le monde, et la preuve montait un état qui n'existe pas.
    _accorder_cle(client, nom)
    _poser_runtime(client, nom, sshd="active", os_id="debian",
                   os_suite="trixie", depot_distro="debian",
                   depot_suite="trixie",
                   docker="Docker version 29.7.2", origine="docker-ce",
                   compose="Docker Compose version v2",
                   # SPK-216 · §42.15 : une cellule complète a aussi `git`.
                   git="git version 2.47.3",
                   # SPK-94 · §42.2 quater : une cellule que le produit a deja
                   # amorcee n'a plus le bandeau de sa distribution. Sans cette
                   # ligne, « complete » decrirait un etat que l'amorcage
                   # laisserait encore quelque chose a faire.
                   motd_distro="absent",
                   cles=bootstrap.empreinte(
                       client.app.state.incus.created[nom]["files"].get(
                           "/root/.ssh/authorized_keys", "")))
    client.post(f"/v1/sparks/{nom}/bootstrap")
    entrees = client.get("/v1/audit?action=spark.bootstrap").json()["entries"]
    assert len(entrees) == 1
    assert "rien à faire" in entrees[0]["message"]
    assert json.loads(entrees[0]["payload"])["changed"] is False


# --- L'amorçage AGIT, et rend le sort de chaque ligne -----------------------


def test_une_cellule_VIERGE_recoit_tout_ce_qui_manque_et_rien_de_plus(tmp_path):
    client = _client(tmp_path)
    nom = _creer(client)
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert reponse.status_code == 200, reponse.text
    corps = reponse.json()
    assert corps["changed"] is True
    assert corps["path"] == "incus_exec"

    lances = json.dumps(client.app.state.incus.created[nom]["commands"])
    assert "openssh-server" in lances
    assert "docker-ce" in lances
    assert "docker-compose-plugin" in lances
    assert "download.docker.com" in lances, "le dépôt AMONT, jamais celui de la distribution"


def test_le_compte_rendu_rend_le_sort_de_CHAQUE_ligne(tmp_path):
    """§42.7 : jamais un verdict global. Un « succès » unique laisserait croire
    que tout a été fait alors qu'on n'agit que sur les manques."""
    client = _client(tmp_path)
    nom = _creer(client)
    _poser_runtime(client, nom, sshd="active")
    corps = client.post(f"/v1/sparks/{nom}/bootstrap").json()
    par_cle = {ligne["key"]: ligne for ligne in corps["items"]}
    # SPK-94 · §42.2 quater : `motd` n'est pas un sixieme ELEMENT de la
    # detection — c'est une action de plus, rendue seulement quand elle a eu
    # lieu, exactement comme la ligne `rootless` du §42.2 bis. Les cinq elements
    # restent tous presents, et c'est ce que ce test garde.
    assert set(bootstrap.ELEMENTS) <= set(par_cle)
    assert set(par_cle) - set(bootstrap.ELEMENTS) == {"motd"}
    assert par_cle["sshd"]["outcome"] == "inchangé"
    assert par_cle["sshd"]["action"] == "aucune"
    assert par_cle["docker"]["action"] == "amorcé"


def test_le_journal_NOMME_ce_qui_a_ete_installe(tmp_path):
    """§42.8. Un « amorçage effectué » n'apprendrait rien."""
    client = _client(tmp_path)
    nom = _creer(client)
    _poser_runtime(client, nom, sshd="active")
    client.post(f"/v1/sparks/{nom}/bootstrap")
    entree = client.get("/v1/audit?action=spark.bootstrap").json()["entries"][0]
    assert "moteur Docker" in entree["message"]
    assert "serveur SSH" not in entree["message"], "il était déjà là"
    charge = json.loads(entree["payload"])
    assert charge["path"] == "incus_exec"
    assert charge["changed"] is True
    assert "sshd" not in charge["items"]


def test_l_action_du_journal_est_DISTINCTE_du_depannage(tmp_path):
    """§42.8 et §37.3 : les deux passent par `incus exec`. Les confondre
    empêcherait de compter les emprunts du chemin de dépannage."""
    client = _client(tmp_path)
    nom = _creer(client)
    client.post(f"/v1/sparks/{nom}/bootstrap")
    toutes = client.get("/v1/audit?limit=200").json()["entries"]
    assert any(e["action"] == "spark.bootstrap" for e in toutes)
    assert not any(e["action"] == "spark.rescue_exec" for e in toutes)


def test_le_journal_ne_porte_PAS_la_sortie_des_commandes(tmp_path):
    """§42.8 : elle contiendrait la version des paquets du locataire sans qu'on
    en ait besoin, et le §21.2 borne ce qui traverse le journal."""
    client = _client(tmp_path)
    nom = _creer(client)
    _poser_runtime(client, nom, docker="Docker version 26.1.5", origine="docker.io")
    client.post(f"/v1/sparks/{nom}/bootstrap")
    entree = client.get("/v1/audit?action=spark.bootstrap").json()["entries"][0]
    assert "26.1.5" not in json.dumps(entree)


# --- exec_capture : un code non nul n'est pas une panne (§42.5) -------------


def test_exec_capture_rend_un_TRIPLET_sans_lever(tmp_path):
    """`command -v sshd` qui rend 1 est une réponse — « absent » —, pas une
    panne. Les confondre ferait échouer l'amorçage sur ce qu'il est venu
    constater."""
    client = _client(tmp_path)
    nom = _creer(client)
    code, sortie, erreurs = client.app.state.incus.exec_capture(
        nom, ["bash", "-lc", "true"])
    assert isinstance(code, int)
    assert isinstance(sortie, str) and isinstance(erreurs, str)


def test_exec_capture_sur_une_instance_ABSENTE_leve(tmp_path):
    """Là, en revanche, c'est bien une panne : il n'y a rien où exécuter.

    RÉVISÉE le 2026-08-21 par SPK-67, et la nuance n'est pas cosmétique. Cette
    preuve attendait `IncusError`, c'est-à-dire « je n'ai pas pu demander ». Le
    §12.1.2 du DAT tranche que l'absence RAPPORTÉE porte son propre type sur les
    trois transports : ici Incus répond, et il répond que la cellule n'existe
    pas. C'est une absence, pas une ignorance (§33.3), et l'amorçage doit
    pouvoir les distinguer — la première se répare en reconstruisant la cellule,
    la seconde en réparant le pilote.

    L'ancienne attente n'est pas conservée à côté : elle décrivait une règle qui
    n'est plus celle du produit.
    """
    client = _client(tmp_path)
    from sparkd.incus import InstanceAbsente  # noqa: PLC0415

    with pytest.raises(InstanceAbsente):
        client.app.state.incus.exec_capture("inexistant", ["bash", "-lc", "true"])


# --- SPK-54 · LE MODE ROOTLESS, ET LE REFUS DE BASCULER (§42.2, §42.2 bis) ---


def test_le_defaut_est_ENRACINE_et_l_option_doit_etre_demandee(tmp_path):
    """§42.2 : « d'où le défaut : enraciné, avec le rootless offert à qui le
    demande. Annoncer l'inverse ferait échouer la promesse centrale du produit
    sur la moitié des piles. »"""
    client = _client(tmp_path)
    nom = _creer(client)
    corps = client.post(f"/v1/sparks/{nom}/bootstrap").json()
    assert corps["mode"] == bootstrap.ENRACINE
    lances = json.dumps(client.app.state.incus.created[nom]["commands"])
    assert "dockerd-rootless-setuptool" not in lances


def test_l_option_rootless_installe_ce_qu_il_faut_pour_qu_il_SURVIVE(tmp_path):
    """`enable-linger` n'est pas une précaution : sans lui le démon meurt à la fin
    de la session du compte, ce qui donnerait une cellule qui marche jusqu'au
    premier redémarrage — et cela ne se verrait qu'alors (§42.2 bis)."""
    client = _client(tmp_path)
    nom = _creer(client)
    corps = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True}).json()
    assert corps["mode"] == bootstrap.ROOTLESS
    lances = json.dumps(client.app.state.incus.created[nom]["commands"])
    assert "docker-ce-rootless-extras" in lances
    # Dépendance explicitement portée par le contrat de reprise Debian 13.
    assert "systemd-container" in lances
    assert "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$uid/bus" in lances
    assert "dockerd-rootless-setuptool" in lances
    assert "machinectl shell" not in lances
    assert "/proc/self/uid_map" in lances and "/proc/self/gid_map" in lances
    assert "subuid_count" in lances and "subgid_count" in lances
    assert "enable-linger" in lances
    # Deux démons sur la même cellule se disputeraient stockage et réseaux.
    assert "systemctl disable --now docker.service" in lances


def test_le_script_rootless_reserve_une_sous_plage_DANS_l_idmap_incus(tmp_path):
    """`useradd` choisit 100000:65536, hors d'une cellule Incus mappée
    0:65536. Le script doit donc mesurer l'idmap et n'écrire que la sous-plage
    déléguable au compte de service (§42.2 bis)."""
    script = bootstrap.script_rootless()[-1]
    assert "/proc/self/uid_map" in script and "/proc/self/gid_map" in script
    assert "subuid_count" in script and "subgid_count" in script
    assert "idmap Incus insuffisant" in script
    assert "sed -i '/^spark-docker:/d' /etc/subuid /etc/subgid" in script


def test_un_rootless_interrompu_est_repris_sans_basculer_un_docker_enracine(tmp_path):
    """La Forge réelle a trouvé ce cas : les paquets existent, le démon
    utilisateur non. Rejouer la seule préparation est sûr car le mode root ne
    tourne pas; rejouer tout Docker ne le serait pas (§42.2 bis)."""
    client = _client(tmp_path)
    nom = _creer(client)
    pilote = client.app.state.incus
    _poser_runtime(
        client, nom, sshd="active", depot="present",
        docker="Docker version 29.7.2", origine="docker-ce",
        compose="Docker Compose version v5.5.0",
        cles=bootstrap.empreinte(pilote.created[nom]["files"]["/root/.ssh/authorized_keys"]),
    )
    avant = len(pilote.created[nom].get("commands", []))

    response = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    assert response.status_code == 200, response.text
    corps = response.json()
    assert corps["changed"] is True
    reprise = next(item for item in corps["items"] if item["key"] == "rootless")
    assert reprise["outcome"] == "installé"
    assert reprise["mode"] == bootstrap.ROOTLESS
    lancees = pilote.created[nom]["commands"][avant:]
    assert any("systemd-container" in commande[-1] for commande in lancees)
    assert not any("systemctl enable --now docker" in commande[-1] for commande in lancees)
    audit = client.get("/v1/audit?action=spark.bootstrap").json()["entries"][0]
    assert "rootless" in json.loads(audit["payload"])["items"]


def test_un_code_non_nul_d_installation_refuse_le_succes_et_l_audit(tmp_path):
    """Le non-zéro est une réponse POUR LE RELEVÉ, pas pour apt (§42.5)."""
    client = _client(tmp_path)
    nom = _creer(client)
    pilote = client.app.state.incus
    original = pilote.exec_capture

    def echouer_installation(name, command):
        if "apt-get install" in command[-1]:
            return 42, "", ""
        return original(name, command)

    pilote.exec_capture = echouer_installation
    response = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert response.status_code == 502
    assert response.json()["detail"]["error"] == "bootstrap_failed"
    assert "code 42" in response.json()["detail"]["message"]
    assert client.get("/v1/audit?action=spark.bootstrap").json()["entries"] == []


def test_le_MODE_est_observe_et_rendu_par_le_releve(tmp_path):
    client = _client(tmp_path)
    nom = _creer(client)
    client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    releve = client.get(f"/v1/sparks/{nom}/bootstrap").json()
    docker = next(v for v in releve["items"] if v["key"] == "docker")
    assert docker["mode"] == bootstrap.ROOTLESS


def test_un_Docker_ABSENT_n_a_PAS_de_mode(tmp_path):
    """§42.2 bis : lui en attribuer un ferait croire à un choix là où rien ne
    tourne (§14.6 — « inconnu » n'est pas une valeur)."""
    vus = bootstrap.juger({"os_id": "debian", "os_suite": "trixie",
                           "docker": "absent", "origine": "absent",
                           "mode": "absent"})
    docker = next(v for v in vus if v["key"] == "docker")
    assert docker["mode"] is None


def test_un_docker_io_de_distribution_n_a_pas_de_mode_non_plus(tmp_path):
    """Il tourne, mais il est défectueux : lui reconnaître un mode reviendrait à
    le compter comme un choix valide."""
    vus = bootstrap.juger({"os_id": "debian", "os_suite": "trixie",
                           "docker": "Docker version 26.1.5",
                           "origine": "docker.io", "mode": "enracine"})
    docker = next(v for v in vus if v["key"] == "docker")
    assert docker["state"] == bootstrap.DEFECT
    assert docker["mode"] is None


def test_BASCULER_un_Docker_en_place_est_REFUSE_et_les_deux_modes_sont_nommes(tmp_path):
    """LE point du §42.2 bis. Basculer déplacerait le démon sous un autre compte,
    et avec lui les conteneurs, volumes et réseaux du locataire — sa production,
    sans qu'il l'ait demandé."""
    client = _client(tmp_path)
    nom = _creer(client)
    assert client.post(f"/v1/sparks/{nom}/bootstrap").json()["mode"] == "enracine"
    avant = len(client.app.state.incus.created[nom]["commands"])

    reponse = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    assert reponse.status_code == 409, reponse.text
    detail = reponse.json()["detail"]
    assert detail["error"] == "bootstrap_mode_conflict"
    assert detail["installed"] == "enracine"
    assert detail["requested"] == "rootless"
    assert "enraciné" in detail["message"] and "rootless" in detail["message"]
    # …et il dit ce que l'amorçage NE FERA PAS.
    assert "vider la cellule" in detail["message"]

    # RIEN n'a été exécuté : un refus ne touche pas la cellule.
    apres = client.app.state.incus.created[nom]["commands"]
    assert len(apres) - avant == 1, "seul le relevé, qui n'écrit rien"
    assert "dockerd-rootless-setuptool" not in json.dumps(apres[avant:])


def test_le_refus_de_bascule_joue_dans_les_DEUX_sens(tmp_path):
    client = _client(tmp_path)
    nom = _creer(client)
    client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert reponse.status_code == 409
    assert reponse.json()["detail"]["installed"] == "rootless"


def test_redemander_le_MEME_mode_reste_idempotent(tmp_path):
    """Le refus porte sur la BASCULE, pas sur le fait de redemander. Confondre
    les deux rendrait un second amorçage impossible."""
    client = _client(tmp_path)
    nom = _creer(client)
    # SPK-82 · §42.10.4 : une cellule COMPLÈTE a une clé. Sans elle, elle est
    # fermée à tout le monde, et la preuve montait un état qui n'existe pas.
    _accorder_cle(client, nom)
    client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    assert reponse.status_code == 200, reponse.text
    assert reponse.json()["changed"] is False


def test_le_journal_porte_le_MODE_meme_quand_rien_n_a_ete_fait(tmp_path):
    """§42.2 bis : c'est ce qu'on cherchera le jour où une pile ne démarre pas,
    et il ne se retrouve nulle part ailleurs."""
    client = _client(tmp_path)
    nom = _creer(client)
    # SPK-82 · §42.10.4 : une cellule COMPLÈTE a une clé. Sans elle, elle est
    # fermée à tout le monde, et la preuve montait un état qui n'existe pas.
    _accorder_cle(client, nom)
    client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    entrees = client.get("/v1/audit?action=spark.bootstrap").json()["entries"]
    assert len(entrees) == 2
    for entree in entrees:
        assert json.loads(entree["payload"])["mode"] == "rootless"
    assert any("rien à faire" in e["message"] and "rootless" in e["message"]
               for e in entrees)


def test_le_compte_rendu_de_l_amorcage_PORTE_le_mode(tmp_path):
    """Défaut trouvé par le parcours E2E, invisible aux tests d'unité existants :
    ils interrogeaient le RELEVÉ, qui portait bien le mode, alors que le compte
    rendu de l'amorçage reconstruit ses lignes champ par champ et l'oubliait.

    L'écran lit le compte rendu juste après le geste : sans le mode, il ne peut
    pas dire dans quel mode le Spark vient d'être amorcé — c'est-à-dire au moment
    précis où l'information compte le plus (§42.2 bis).
    """
    client = _client(tmp_path)
    nom = _creer(client)
    # SPK-82 · §42.10.4 : une cellule COMPLÈTE a une clé. Sans elle, elle est
    # fermée à tout le monde, et la preuve montait un état qui n'existe pas.
    _accorder_cle(client, nom)
    corps = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True}).json()
    docker = next(v for v in corps["items"] if v["key"] == "docker")
    assert docker["mode"] == bootstrap.ROOTLESS

    # …et le compte rendu d'un amorçage qui ne change RIEN le porte aussi.
    encore = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True}).json()
    assert encore["changed"] is False
    assert next(v for v in encore["items"]
                if v["key"] == "docker")["mode"] == bootstrap.ROOTLESS


# --- SPK-76 · La famille de la cellule décide (§42.9) -----------------------
#
# @verifies docs/BACKLOG.md#SPK-76 · docs/DAT.md §42.9.1 (le relevé n'exige plus
#           `bash`), §42.9.2 (le dépôt se construit), §42.9.3 (un dépôt présent
#           peut être faux), §42.9.4 (un `docker-ce` du mauvais dépôt),
#           §42.9.5 (le refus), §42.9.7 (l'échec qui dit sa cause)


def test_le_releve_n_exige_PAS_bash_puisqu_il_vient_le_diagnostiquer(tmp_path):
    """§42.9.1. C'est le défaut d'`alpine-demo` : `bash -lc` faisait refuser
    l'exécution par Incus — « Command not found » — avant que le produit n'ait pu
    NOMMER la distribution qu'il venait constater."""
    commande = bootstrap._shell("vrai")
    assert commande[0] == "sh", "une cellule sans bash doit pouvoir être RELEVÉE"
    assert "bash" not in commande[0]
    # Le motif d'origine de `bash -lc` reste honoré, mais explicitement.
    assert "/usr/sbin" in commande[-1], "sshd vit dans /usr/sbin"


def test_le_depot_amont_suit_la_DISTRIBUTION_de_la_cellule(tmp_path):
    """§42.9.2 : c'était `linux/debian` et `trixie`, constantes de module."""
    assert bootstrap.cible_apt({"os_id": "debian", "os_suite": "trixie"}) == (
        "debian", "trixie")
    assert bootstrap.cible_apt({"os_id": "debian", "os_suite": "bookworm"}) == (
        "debian", "bookworm")
    assert bootstrap.cible_apt({"os_id": "ubuntu", "os_suite": "noble"}) == (
        "ubuntu", "noble")
    script = bootstrap.script_pour("depot", {"os_id": "ubuntu", "os_suite": "noble"})[-1]
    assert "download.docker.com/linux/ubuntu noble stable" in script
    assert "linux/debian" not in script, "le défaut mesuré sur la cellule Ubuntu"


def test_une_derivee_est_servie_par_son_PARENT_quand_ID_LIKE_le_nomme(tmp_path):
    """§42.9.2 bis — et la suite se LIT, elle ne se recopie pas.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.9.2, §42.9.2 bis

    Ce test affirmait `("ubuntu", "virginia")` : le parent était juste, la suite
    était celle de la DÉRIVÉE. `download.docker.com/linux/ubuntu virginia`
    n'existe pas — et le défaut a été mesuré sur Kali le 2026-09-08 :
    *does not have a Release file*, après un `supported: true`.

    La suite amont est celle que la dérivée publie POUR CELA.
    """
    assert bootstrap.cible_apt({
        "os_id": "linuxmint", "os_suite": "wilma", "os_like": "ubuntu debian",
        "os_suite_amont": "noble",
    }) == ("ubuntu", "noble"), "la suite vient d'UBUNTU_CODENAME"


def test_une_derivee_SANS_suite_amont_perd_Docker_et_GARDE_le_reste(tmp_path):
    """§42.9.2 bis — le cas Kali, mesuré sur la Forge.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.9.2 bis, §42.11, §42.12

    Kali est une `apt` : elle reçoit `sshd`, ses clés, ses variables et son
    briefing. Elle ne publie ni `DEBIAN_CODENAME` ni `UBUNTU_CODENAME`, et sa
    propre suite n'existe pas chez Docker — elle n'aura donc pas Docker, et
    l'écran ne doit pas le lui proposer.
    """
    kali = {"os_id": "kali", "os_suite": "kali-rolling", "os_like": "debian"}
    assert bootstrap.servie(kali) is True
    assert bootstrap.identite(kali)["family"] == "apt"
    assert bootstrap.identite(kali)["capabilities"]["docker"] is False
    # SPK-216 · §42.15 : `git` ne dépend pas de Docker, Kali le reçoit.
    assert bootstrap.elements_de(kali) == ("sshd", "cles", "git")
    with pytest.raises(bootstrap.OSNonServi) as refus:
        bootstrap.cible_apt(kali)
    assert "kali-rolling" in str(refus.value), (
        "le refus NOMME la suite qui n'existe pas, sans quoi il est incompréhensible")


def test_sans_VERSION_CODENAME_on_REFUSE_au_lieu_de_deviner(tmp_path):
    """§42.9.2 : poser une suite fausse est le défaut qu'on corrige. Le dépôt
    répondrait, et l'échec n'arriverait qu'à l'installation."""
    with pytest.raises(bootstrap.OSNonServi):
        bootstrap.cible_apt({"os_id": "debian", "os_suite": ""})


def test_une_cellule_ALPINE_est_SERVIE_mais_SANS_Docker(tmp_path):
    """§42.11 — et ce test disait l'inverse jusqu'au 2026-09-08.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11, §42.12

    Il affirmait « Alpine n'est pas servie », ce que la campagne du catalogue a
    infirmé : le produit posait DÉJÀ variables, secrets et clés dans une cellule
    Alpine, et il ne lui manquait que le `sshd` qui aurait ouvert la porte que
    ces clés venaient de garnir. Trois commandes mesurées ont suffi.

    Ce qui reste vrai, et que le test continue de tenir : Alpine n'a **pas** de
    Docker — Docker n'y publie aucun dépôt amont, et le paquet de la
    distribution est ce que le §41.2 refuse.
    """
    brut = {"os_id": "alpine", "os_suite": "", "os_like": ""}
    assert bootstrap.servie(brut) is True, "une doctrine existe pour Alpine"
    assert bootstrap.identite(brut)["family"] == "apk"

    capacites = bootstrap.identite(brut)["capabilities"]
    assert capacites["ssh"] is True and capacites["env"] is True
    assert capacites["docker"] is False and capacites["compose"] is False

    # §42.12 : les éléments sont BORNÉS à la famille. Pas « docker: absent » —
    # pas de ligne docker du tout. SPK-216 : `git`, lui, s'y pose.
    assert bootstrap.elements_de(brut) == ("sshd", "cles", "git")
    with pytest.raises(bootstrap.OSNonServi) as refus:
        bootstrap.cible_apt(brut)
    assert "alpine" in str(refus.value), "le refus NOMME la distribution trouvée"
    assert not issubclass(bootstrap.OSNonServi, bootstrap.BootstrapFailed)


def test_le_releve_d_une_ALPINE_ne_porte_AUCUNE_ligne_Docker(tmp_path):
    """§42.12 — une absence se nomme une fois, pas cinq.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.12 ·
              docs/DESIGN_SYSTEM_APP.md SPK-DS-24

    Rendre `depot: absent`, `docker: absent`, `compose: absent` décrirait trois
    manques qu'aucun geste ne comblera. C'est le contraire du §14.5 du design
    system, et c'est ce qui ferait afficher à l'écran un sujet qui n'existe pas.
    """
    vus = bootstrap.juger({"os_id": "alpine", "os_suite": "", "os_like": "",
                           "sshd": "active", "cles": "abc",
                           "git": "git version 2.49.1"},
                          cles_voulues="abc", cles_accordees=1)
    # SPK-216 · §42.15 : `git` est servi sur Alpine ; Docker ne l'est toujours pas.
    assert [v["key"] for v in vus] == ["sshd", "cles", "git"]
    assert bootstrap.complet(vus) is True, (
        "une Alpine joignable est COMPLÈTE : c'est tout ce qu'on lui promet")


def test_une_famille_INCONNUE_reste_refusee(tmp_path):
    """§42.9.5 — on ne devine pas un gestionnaire de paquets.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.9.5, §42.11

    Le refus n'a pas disparu avec l'élargissement : il s'est déplacé. Busybox
    n'a ni `/etc/os-release`, ni gestionnaire de paquets — mesuré sur la Forge —,
    et rien n'y est posable.
    """
    brut = {"os_id": "", "os_suite": "", "os_like": ""}
    assert bootstrap.servie(brut) is False
    assert bootstrap.identite(brut)["family"] is None
    # Les CLÉS restent posables : elles passent par `incus file push`, sans
    # qu'aucun paquet ne soit installé. C'est le fait fondateur de l'unité, et il
    # vaut jusque sur une cellule dont on ignore tout.
    assert bootstrap.elements_de(brut) == ("cles",)
    assert bootstrap.script_pour("sshd", brut) is None, (
        "aucune commande ne part vers une cellule qu'on ne sait pas servir")


def test_les_capacites_d_une_famille_INCONNUE_gardent_l_environnement(tmp_path):
    """§42.12 — `env` vaut vrai PARTOUT, et c'est le fait fondateur de l'unité.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11, §42.12

    Variables, secrets et clés passent par `incus file push`, qui ne dépend
    d'aucune distribution. C'est précisément pour cela que refuser une famille
    en bloc privait la cellule de ce qu'on savait pourtant lui donner.
    """
    capacites = bootstrap.identite({"os_id": "plamo"})["capabilities"]
    assert capacites["env"] is True
    assert capacites["ssh"] is False and capacites["docker"] is False


def test_un_depot_qui_pointe_une_AUTRE_distribution_est_un_DEFAUT(tmp_path):
    """§42.9.3 — le cas mesuré : `linux/debian trixie` sur une Ubuntu `noble`.
    Le dépôt RÉPOND, donc rien ne s'en plaignait jusqu'à `apt-get install`."""
    vus = bootstrap.juger({
        "os_id": "ubuntu", "os_suite": "noble", "os_like": "debian",
        "depot_distro": "debian", "depot_suite": "trixie",
        "docker": "absent", "origine": "absent", "compose": "absent"})
    depot = next(v for v in vus if v["key"] == "depot")
    assert depot["state"] == bootstrap.DEFECT
    assert depot["state"] != bootstrap.PRESENT, "présent n'est pas juste"
    assert "debian" in depot["detail"] and "ubuntu" in depot["detail"]
    assert "depot" in bootstrap.manques(vus)


def test_un_docker_ce_venu_du_MAUVAIS_depot_est_un_defaut(tmp_path):
    """§42.9.4 : les paquets amont portent leur origine dans leur version."""
    vus = bootstrap.juger({
        "os_id": "ubuntu", "os_suite": "noble", "os_like": "debian",
        "depot_distro": "ubuntu", "depot_suite": "noble",
        "docker": "Docker version 29.7.2", "origine": "docker-ce",
        "docker_version": "5:29.7.2-1~debian.13~trixie", "compose": "absent"})
    docker = next(v for v in vus if v["key"] == "docker")
    assert docker["state"] == bootstrap.DEFECT
    assert "trixie" in docker["detail"]
    # …et on ne lui attribue AUCUN mode : il ne tourne pas utilement (§42.2 bis).
    assert docker["mode"] is None


def test_un_paquet_SANS_marque_d_origine_n_est_pas_declare_defectueux(tmp_path):
    """§33.3 appliqué ici : ne pas savoir n'est pas savoir que c'est faux. Un
    paquet reconstruit localement ne doit pas être purgé sur un doute."""
    assert bootstrap.origine_paquet("5:29.7.2-1") is None
    vus = bootstrap.juger({
        "os_id": "debian", "os_suite": "trixie",
        "depot_distro": "debian", "depot_suite": "trixie",
        "docker": "Docker version 29.7.2", "origine": "docker-ce",
        "docker_version": "5:29.7.2-1", "compose": "absent"})
    assert next(v for v in vus if v["key"] == "docker")["state"] == bootstrap.PRESENT


def test_un_script_de_pose_S_ARRETE_au_premier_echec(tmp_path):
    """§42.9.7 : sans `set -e`, le code rendu était celui de la DERNIÈRE ligne.
    D'où un Docker installé « malgré l'erreur » — et, symétriquement, des poses
    ratées rendues réussies dès que la dernière ligne passait."""
    debian = {"os_id": "debian", "os_suite": "trixie"}
    for cle in ("sshd", "compose", "depot", "docker"):
        script = bootstrap.script_pour(cle, debian)[-1]
        assert "set -e" in script, f"« {cle} » poursuit après un échec"
    # SPK-98 : la règle vaut pour TOUTES les familles, pas seulement celle qui
    # l'a fait découvrir.
    for cle_famille in ("apk", "dnf", "zypper", "pacman"):
        script = bootstrap.script_ssh(familles.FAMILLES[cle_famille])
        assert "set -e" in script, f"« {cle_famille} » poursuit après un échec"


def test_l_echec_d_une_pose_porte_sa_CAUSE_et_pas_seulement_un_code(tmp_path):
    """§42.9.7 : `code, _, _ = exec_capture(...)` jetait le stderr. Un code de
    sortie sans cause n'est pas un diagnostic (CLAUDE.md §18)."""
    message = bootstrap.echec("docker", 100, "Lecture des listes...\n"
                              "E: Impossible de trouver le paquet docker-ce\n")
    assert "code 100" in message
    assert "Impossible de trouver le paquet docker-ce" in message
    # Sans sortie, on le DIT au lieu de laisser croire qu'on n'a pas regardé.
    assert "rien écrit" in bootstrap.echec("docker", 1, "")


def test_le_releve_REPOND_sur_une_cellule_qu_on_ne_saurait_pas_amorcer(tmp_path):
    """§42.9.5 : on peut regarder sans agir, et cela vaut a fortiori ici — c'est
    là qu'il faut pouvoir lire ce que la cellule EST."""
    client = _client(tmp_path)
    nom = _creer(client, "busybox-demo")
    client.app.state.incus.created[nom]["alias"] = "busybox/1.38.0"
    client.app.state.incus._persist()

    releve = client.get(f"/v1/sparks/{nom}/bootstrap")
    assert releve.status_code == 200, releve.text
    assert releve.json()["supported"] is False
    assert releve.json()["os"]["family"] is None
    # §42.12 : la SEULE ligne posable. Pas cinq « absent » dont quatre
    # qu'aucun geste ne comblera.
    assert [v["key"] for v in releve.json()["items"]] == ["cles"]


def test_une_cellule_non_servie_est_REFUSEE_sans_qu_une_seule_pose_ne_parte(tmp_path):
    """§42.9.5. Le point de la preuve : elle COMPTE les exécutions. Un refus qui
    aurait déjà installé la moitié de quelque chose ne serait pas un refus."""
    client = _client(tmp_path)
    nom = _creer(client, "busybox-demo")
    pilote = client.app.state.incus
    pilote.created[nom]["alias"] = "busybox/1.38.0"
    pilote._persist()
    assert client.get(f"/v1/sparks/{nom}/bootstrap").status_code == 200
    avant = len(pilote.created[nom].get("commands", []))

    refus = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert refus.status_code == 409, refus.text
    detail = refus.json()["detail"]
    assert detail["error"] == "bootstrap_unsupported_os"
    assert detail["os"]["family"] is None

    # Une seule commande de plus : le relevé. Aucune pose.
    apres = pilote.created[nom]["commands"][avant:]
    assert len(apres) == 1, f"{len(apres)} commandes, dont des poses : {apres}"
    assert "apt-get install" not in " ".join(apres[0])


def test_un_amorcage_sur_UBUNTU_pose_le_depot_d_ubuntu(tmp_path):
    """La cellule du responsable. Elle recevait `linux/debian trixie`, dont les
    paquets sont ensuite refusés par `apt` sur `noble`."""
    client = _client(tmp_path)
    nom = _creer(client, "ubuntu-demo")
    # SPK-82 · §42.10.4 : une cellule COMPLÈTE a une clé. Sans elle, elle est
    # fermée à tout le monde, et la preuve montait un état qui n'existe pas.
    _accorder_cle(client, nom)
    pilote = client.app.state.incus
    pilote.created[nom]["alias"] = "ubuntu/24.04"
    pilote._persist()

    amorce = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert amorce.status_code == 200, amorce.text
    assert amorce.json()["os"]["id"] == "ubuntu"
    assert amorce.json()["complete"] is True

    poses = " ".join(" ".join(c) for c in pilote.created[nom]["commands"])
    assert "download.docker.com/linux/ubuntu noble stable" in poses
    assert "linux/debian trixie" not in poses

    # Et le second amorçage ne fait toujours RIEN (§42.1).
    assert client.post(f"/v1/sparks/{nom}/bootstrap").json()["changed"] is False


# --- SPK-76 · §42.9.8 · MESURÉ sur la Forge de test le 2026-09-02 ----------
#
# @verifies docs/BACKLOG.md#SPK-76 · docs/DAT.md §42.9.8


def test_un_paquet_docker_ce_dont_le_MOTEUR_ne_repond_pas_est_un_defaut(tmp_path):
    """L'état réel de la cellule `ubuntu-demo` : `dpkg` connaît `docker-ce`,
    `docker --version` ne rend rien. C'est ce que laisse une installation
    interrompue — celle que le dépôt faux du §42.9.3 provoque.

    Le déclarer présent est le PIRE des cas : l'amorçage répare le dépôt puis
    SAUTE le moteur, et laisse la cellule inutilisable en la disant complète."""
    vus = bootstrap.juger({
        "os_id": "ubuntu", "os_suite": "noble", "os_like": "debian",
        "depot_distro": "debian", "depot_suite": "trixie",
        "docker": "", "origine": "docker-ce", "docker_version": "",
        "compose": ""})
    docker = next(v for v in vus if v["key"] == "docker")
    assert docker["state"] == bootstrap.DEFECT
    assert docker["state"] != bootstrap.PRESENT, "le paquet n'est pas le moteur"
    assert "ne répond pas" in docker["detail"]
    # …et il entre dans les manques : c'est tout l'intérêt de le voir.
    assert "docker" in bootstrap.manques(vus)


def test_une_sortie_VIDE_n_est_jamais_lue_comme_une_presence(tmp_path):
    """§42.9.8 : `docker --version | head -1 || echo absent` n'écrit JAMAIS
    « absent » — le `||` porte sur le pipeline, et `head` réussit sur une entrée
    vide. Un binaire absent rendait donc la chaîne vide, lue comme présente."""
    vus = bootstrap.juger({"os_id": "debian", "os_suite": "trixie",
                           "cles": "", "compose": "", "origine": ""})
    etats = {v["key"]: v["state"] for v in vus}
    assert etats["compose"] == bootstrap.ABSENT
    assert etats["cles"] == bootstrap.ABSENT
    assert etats["docker"] == bootstrap.ABSENT


def test_le_releve_GARDE_chaque_ligne_construite_par_un_pipeline(tmp_path):
    """La correction est dans le script, pas seulement dans le jugement : une
    ligne vide ne doit pas sortir de la cellule."""
    for cle in ("cles", "docker", "compose"):
        assert f'[ -n "${cle}" ] || {cle}=absent' in bootstrap.RELEVE, (
            f"« {cle} » peut encore rendre une chaîne vide")


def test_la_raison_d_un_defaut_est_une_CLE_pas_une_tournure(tmp_path):
    """§42.9.9 : la reprise dure — purger `docker-ce` — se décidait en cherchant
    « autre distribution » dans le message AFFICHÉ. Reformuler une phrase
    changeait donc silencieusement ce que l'amorçage installe."""
    def raison(brut):
        return next(v for v in bootstrap.juger(brut) if v["key"] == "docker")["reason"]

    commun = {"os_id": "ubuntu", "os_suite": "noble", "os_like": "debian"}
    assert raison({**commun, "origine": "docker-ce", "docker": "",
                   "docker_version": ""}) == bootstrap.MOTEUR_MUET
    assert raison({**commun, "origine": "docker-ce", "docker": "Docker version 29",
                   "docker_version": "5:29~debian.13~trixie"}) == bootstrap.DEPOT_ETRANGER
    assert raison({**commun, "origine": "docker.io", "docker": "Docker version 26"
                   }) == bootstrap.PAQUET_DISTRIBUTION
    # Un moteur sain n'a pas de raison : on ne prête pas un défaut à ce qui va bien.
    assert raison({**commun, "origine": "docker-ce", "docker": "Docker version 29",
                   "docker_version": "5:29~ubuntu.24.04~noble"}) is None
    # Les deux reprises dures sont celles qui exigent de RETIRER le paquet.
    assert set(bootstrap.REPRISES_DURES) == {bootstrap.DEPOT_ETRANGER,
                                             bootstrap.MOTEUR_MUET}


def test_un_moteur_MUET_fait_purger_docker_ce_avant_de_le_reposer(tmp_path):
    """C'est l'état réel de `ubuntu-demo` : le paquet est là, dépaqueté et
    inutilisable. Le reposer sans le retirer laisserait `apt` conclure qu'il n'a
    rien à faire si la version en place est la plus haute."""
    script = bootstrap.script_docker(purger_ce=True)
    assert "purge" in script
    assert script.index("docker-ce docker-ce-cli") < script.index("apt-get install")
    # …et sans reprise dure, on ne retire QUE le paquet de distribution (§41.2).
    ordinaire = bootstrap.script_docker(purger_ce=False)
    assert "docker.io" in ordinaire
    assert "purge -y -qq docker-ce" not in ordinaire


# --- SPK-82 · joignable, et pas seulement équipée (§42.10) -----------------
#
# @verifies docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10.4


def test_aucune_cle_accordee_n_est_PAS_un_element_en_place(tmp_path):
    """§42.10.4, relevé sur la Forge : le registre ne portait aucune clé, le
    fichier de la cellule était donc vide, et les deux vides CORRESPONDAIENT.
    L'écran concluait « joignable en SSH » sur un Spark que nul n'atteint."""
    vide = bootstrap.empreinte("")
    vus = bootstrap.juger({"os_id": "debian", "os_suite": "trixie",
                           "cles": vide},
                          cles_voulues=vide, cles_accordees=0)
    cles = next(v for v in vus if v["key"] == "cles")
    assert cles["state"] == bootstrap.ABSENT
    assert cles["state"] != bootstrap.PRESENT, "deux vides ne font pas un accès"
    assert "personne ne peut s’y connecter" in cles["detail"].replace("'", "’")
    assert "cles" in bootstrap.manques(vus)


def test_une_cle_accordee_et_conforme_reste_en_place(tmp_path):
    """La règle ne doit pas rendre toute cellule incomplète : c'est le NOMBRE
    de clés accordées qui décide, pas la correspondance seule."""
    vus = bootstrap.juger({"os_id": "debian", "os_suite": "trixie",
                           "cles": "a" * 64},
                          cles_voulues="a" * 64, cles_accordees=1)
    cles = next(v for v in vus if v["key"] == "cles")
    assert cles["state"] == bootstrap.PRESENT
    assert "conformes au registre" in cles["detail"]


def test_sans_information_sur_le_registre_on_ne_conclut_PAS_a_l_absence(tmp_path):
    """§14.6 : ne pas savoir combien de clés sont accordées n'autorise pas à
    dire qu'il n'y en a aucune. `None` n'est pas `0`."""
    vus = bootstrap.juger({"os_id": "debian", "os_suite": "trixie",
                           "cles": "a" * 64}, cles_voulues=None,
                          cles_accordees=None)
    cles = next(v for v in vus if v["key"] == "cles")
    assert cles["state"] == bootstrap.PRESENT
    assert "non vérifiée" in cles["detail"]


def test_une_cellule_SANS_cle_n_est_pas_declaree_complete(tmp_path):
    """Le bout du sujet : l'amorçage promet « joignable en SSH ». Il ne doit pas
    le conclure d'une cellule fermée à tout le monde."""
    client = _client(tmp_path)
    nom = _creer(client)
    _poser_runtime(client, nom, sshd="active", os_id="debian",
                   os_suite="trixie", depot_distro="debian",
                   depot_suite="trixie",
                   docker="Docker version 29.7.2", origine="docker-ce",
                   docker_version="5:29.7.2-1~debian.13~trixie",
                   compose="Docker Compose version v2")
    releve = client.get(f"/v1/sparks/{nom}/bootstrap")
    assert releve.status_code == 200, releve.text
    assert releve.json()["complete"] is False, "une cellule fermée n'est pas complète"
    cles = next(i for i in releve.json()["items"] if i["key"] == "cles")
    assert cles["state"] == bootstrap.ABSENT


# --- SPK-98 · les branches par famille, et ce que l'écran doit en tirer -------
#
# @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11 (l'amorçage sert par
#           élément), §42.12 (le contrat d'API), §42.13 (ce que le registre
#           retient), §42.14 (le catalogue publie une table) ·
#           docs/DESIGN_SYSTEM_APP.md SPK-DS-24


def test_chaque_famille_pose_les_commandes_QU_ON_A_MESUREES(tmp_path):
    """§42.11 — une doctrine s'écrit après la mesure, pas avant.

    Le nom du paquet et celui du service ne se transposent pas d'une famille à
    l'autre : `openssh-server` n'existe pas sous zypper — mesuré, le premier
    essai a rendu 104 — et le service s'appelle `ssh` sur Debian, `sshd`
    ailleurs. Confondre le second laisse un `enable` sans effet et une porte
    fermée, ce qui ne se voit qu'à la première connexion.
    """
    attendu = {
        "apt": ("apt-get install -y -qq openssh-server ca-certificates curl",
                "systemctl enable --now ssh"),
        "apk": ("apk add --no-cache openssh", "rc-service sshd start"),
        "dnf": ("dnf install -y -q openssh-server", "systemctl enable --now sshd"),
        "zypper": ("zypper --non-interactive install -y openssh",
                   "systemctl enable --now sshd"),
        "pacman": ("pacman -S --noconfirm --needed openssh",
                   "systemctl enable --now sshd"),
    }
    for cle, (pose, activation) in attendu.items():
        script = bootstrap.script_ssh(familles.FAMILLES[cle])
        assert pose in script, f"« {cle} » ne pose pas ce qui a été mesuré"
        assert activation in script, f"« {cle} » n'active pas le bon service"


def test_OpenRC_inscrit_ET_demarre_le_service(tmp_path):
    """§42.11 — n'en faire qu'une donnerait une cellule joignable jusqu'au
    premier redémarrage, ce qui ne se verrait qu'alors."""
    script = bootstrap.script_ssh(familles.FAMILLES["apk"])
    assert "rc-update add sshd default" in script
    assert "rc-service sshd start" in script
    assert script.index("rc-update") < script.index("rc-service"), (
        "inscrire avant d'allumer : l'ordre est celui de la mesure")


def test_le_depot_RPM_est_un_fichier_ECRIT_et_laisse_dnf_resoudre_sa_version(tmp_path):
    """§42.11 — `dnf config-manager` a changé de forme entre dnf 4 et dnf 5.

    Almalinux 9 et Fedora 43 figurent l'une et l'autre au catalogue : écrire le
    fichier donne le MÊME dépôt sur les deux. Et `$releasever` n'est pas
    interpolé — une cellule ne fige pas sa propre version dans un fichier de
    dépôt.
    """
    alma = {"os_id": "almalinux", "os_like": "rhel centos fedora"}
    script = bootstrap.script_pour("depot", alma)[-1]
    assert "/etc/yum.repos.d/docker-ce.repo" in script
    assert "download.docker.com/linux/centos" in script, (
        "la préférence suit la MESURE, pas l'ordre d'ID_LIKE")
    assert "$releasever" in script, "c'est dnf qui résout sa version"
    assert "config-manager" not in script


def test_une_famille_SANS_Docker_ne_recoit_aucune_commande_Docker(tmp_path):
    """§42.12 — l'écran ne peut retirer Docker que si le serveur ne l'invente
    pas. La preuve porte sur les deux bouts : ni élément, ni script."""
    for brut in ({"os_id": "alpine"},
                 {"os_id": "arch"},
                 {"os_id": "opensuse-tumbleweed", "os_like": "opensuse suse"},
                 {"os_id": "kali", "os_suite": "kali-rolling", "os_like": "debian"}):
        assert bootstrap.docker_servi(brut) is False, brut
        for cle in ("depot", "docker", "compose"):
            assert cle not in bootstrap.elements_de(brut), (f"{brut} → {cle}")


def test_une_ALPINE_amorcee_est_COMPLETE_et_le_registre_le_retient(tmp_path):
    """§42.11, §42.12, §42.13 — le parcours entier, sur le doublon.

    C'est la preuve d'API de l'unité : une Alpine s'amorce, ne reçoit aucune
    ligne Docker, se déclare complète, et le registre en garde la trace pour que
    l'écran sache quoi montrer sans avoir à relever.
    """
    client = _client(tmp_path)
    nom = _creer(client, "alpine-servie")
    pilote = client.app.state.incus
    pilote.created[nom]["alias"] = "alpine/3.22"
    pilote._persist()
    # §42.10.4 : sans clé accordée, la cellule reste fermée à tout le monde et
    # n'est donc PAS complète. La preuve porte sur une Alpine qu'on peut
    # réellement atteindre — c'est tout l'objet de l'unité.
    _accorder_cle(client, nom)

    amorce = client.post(f"/v1/sparks/{nom}/bootstrap")
    assert amorce.status_code == 200, amorce.text
    corps = amorce.json()
    assert corps["supported"] is True
    assert corps["os"]["family"] == "apk"
    assert corps["docker_enabled"] is False
    # Ni dépôt, ni moteur, ni Compose. `motd` n'est pas un élément de la
    # détection : c'est l'action de plus du §42.2 quater, rendue parce qu'elle a
    # eu lieu.
    assert [v["key"] for v in corps["items"]] == ["sshd", "cles", "git", "motd"]
    assert corps["complete"] is True, "joignable, c'est tout ce qu'on lui promet"

    # §42.13 : le registre retient le fait, lisible sans relever à nouveau.
    fiche = client.get(f"/v1/sparks/{nom}").json()
    assert fiche["docker_enabled"] == 0

    # Et aucune commande d'INSTALLATION Docker n'est partie vers la cellule. Le
    # marqueur porte sur ce qui installe, jamais sur ce qui interroge : le relevé
    # lui-même nomme `docker-ce`, puisqu'il vient constater son absence.
    passees = " ".join(" ".join(c) for c in pilote.created[nom]["commands"])
    assert "apk add --no-cache openssh" in passees, "la porte, elle, a été posée"
    for pose in ("install -y -qq docker-ce", "install -y -q docker-ce",
                 "> /etc/apt/sources.list.d/docker.list",
                 "cat > /etc/yum.repos.d/docker-ce.repo"):
        assert pose not in passees, f"une pose Docker est partie : {pose}"


def test_le_registre_est_CORRIGE_quand_la_cellule_contredit_l_image(tmp_path):
    """§42.13 — le relevé fait foi, jamais l'étiquette.

    Une image nommée `debian/13` dont la cellule se déclare Alpine existe : un
    alias mal nommé, une variante inattendue, un contenu remplacé. Le registre
    doit suivre ce que la cellule dit, sans quoi l'écran offrirait un Docker que
    l'amorçage refuse.
    """
    client = _client(tmp_path)
    nom = _creer(client, "etiquette-menteuse")
    assert client.get(f"/v1/sparks/{nom}").json()["docker_enabled"] == 1

    pilote = client.app.state.incus
    pilote.created[nom]["alias"] = "alpine/3.21"
    pilote._persist()

    releve = client.get(f"/v1/sparks/{nom}/bootstrap")
    assert releve.status_code == 200, releve.text
    assert releve.json()["docker_enabled"] is False
    assert client.get(f"/v1/sparks/{nom}").json()["docker_enabled"] == 0


def test_une_cellule_DEBIAN_garde_exactement_ce_que_la_campagne_a_valide(tmp_path):
    """Le garde-fou de l'unité : les quatre images `apt` ne changent PAS.

    Elles ont été éprouvées de bout en bout sur la Forge réelle le 2026-09-08 —
    dépôt amont juste, Docker 29.8.0, Compose v5.5.1, `nginx:alpine` qui démarre.
    Élargir aux autres familles ne doit rien leur retirer.
    """
    client = _client(tmp_path)
    nom = _creer(client, "debian-temoin")
    _accorder_cle(client, nom)
    corps = client.post(f"/v1/sparks/{nom}/bootstrap").json()
    # SPK-216 · §42.15 : `git` s'insère après les clés ; les cinq éléments
    # validés par la campagne gardent leur ordre relatif.
    assert [v["key"] for v in corps["items"]][:6] == [
        "sshd", "cles", "git", "depot", "docker", "compose"]
    assert corps["docker_enabled"] is True
    assert corps["complete"] is True


def test_la_capacite_Docker_se_decide_par_DISTRIBUTION_pas_par_famille(tmp_path):
    """§42.14 — trois fois le même piège, et il ne se voit qu'en balayant.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11, §42.14

    Kali et Devuan sont des `apt` dont la suite n'existe pas chez Docker ; Oracle
    et Amazon Linux sont des `dnf` qui se déclarent `fedora` en portant un
    `$releasever` de RHEL. Répondre par famille leur annonçait un Docker
    qu'aucun geste ne poserait — ce que la capture du catalogue a montré.

    Mint est le contre-exemple qui rend la règle utile : c'est une dérivée, et
    elle publie `UBUNTU_CODENAME`, donc elle L'A.
    """
    from sparkd import images

    attendu = {
        "debian/13": True, "ubuntu/24.04": True, "mint/wilma": True,
        "kali/current": False, "devuan/daedalus": False,
        "almalinux/9": True, "rockylinux/9": True, "centos/9-Stream": True,
        "fedora/43": True,
        "oracle/9": False, "amazonlinux/2023": False, "openeuler/24.03": False,
        "alpine/3.22": False, "archlinux/current": False,
        "opensuse/tumbleweed": False, "busybox/1.38.0": False,
    }
    for alias, docker in attendu.items():
        vue = images.capacites_de_alias(alias)
        assert vue["docker"] is docker, f"{alias} : Docker annoncé {vue['docker']}"
        # Compose suit Docker : un greffon sans moteur ne veut rien dire.
        assert vue["compose"] is docker, alias


def test_MINT_est_une_derivee_MALGRE_son_depot_connu(tmp_path):
    """§42.9.2 bis — le piège du correctif lui-même.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.9.2 bis

    Inscrire `linuxmint` au dictionnaire des dépôts pourrait la faire passer pour
    sa propre référence, et lui faire reprendre `VERSION_CODENAME` — « wilma »,
    qui n'existe pas chez Docker. C'est la famille qui décide ce qui est natif,
    pas la présence au dictionnaire.
    """
    assert bootstrap.cible_apt({
        "os_id": "linuxmint", "os_suite": "wilma", "os_like": "ubuntu debian",
        "os_suite_amont": "noble"}) == ("ubuntu", "noble")
    # Et sans le champ amont, on refuse — même pour une distribution connue.
    with pytest.raises(bootstrap.OSNonServi):
        bootstrap.cible_apt({"os_id": "linuxmint", "os_suite": "wilma",
                             "os_like": "ubuntu debian"})


def test_ARCH_rafraichit_son_TROUSSEAU_avant_d_installer(tmp_path):
    """§42.11 — mesuré deux fois, et les deux fois comptent.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11

    Le premier essai de la campagne a réussi sans cette ligne ; le second, joué
    par le produit quelques minutes plus tard, a échoué : *signature from … is
    unknown trust*. Une image Arch embarque des clés plus vieilles que les
    paquets qu'elle va chercher, et `pacman` refuse alors TOUT.

    Une doctrine qui dépend de la date à laquelle on l'essaie n'en est pas une.
    """
    script = bootstrap.script_ssh(familles.FAMILLES["pacman"])
    # Les trois temps, dans l'ordre. `archlinux-keyring` seul ne suffit pas :
    # ce paquet ne peut pas se vérifier lui-même sur un trousseau vide.
    for etape in ("pacman-key --init", "pacman-key --populate archlinux",
                  "pacman -Sy --noconfirm archlinux-keyring"):
        assert etape in script, f"« {etape} » manque"
    assert script.index("--init") < script.index("--populate") \
        < script.index("-Sy --noconfirm archlinux-keyring") \
        < script.index("--needed openssh"), "l'ordre n'est pas négociable"


def test_preparer_ne_se_rejoue_pas_a_chaque_paquet(tmp_path):
    """§42.1 — un amorçage ne doit pas refaire ce qu'il vient de faire.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11

    Fondre la préparation dans la commande d'installation ferait rafraîchir
    l'index à chaque paquet posé — quatre fois sur une cellule `apt` complète.
    """
    debian = {"os_id": "debian", "os_suite": "trixie"}
    depot = bootstrap.script_pour("depot", debian)[-1]
    assert depot.count("apt-get update") == 2, (
        "une fois pour poser curl, une fois après avoir ajouté le dépôt Docker")
    arch = bootstrap.script_ssh(familles.FAMILLES["pacman"])
    assert arch.count("archlinux-keyring") == 1


# --- SPK-98 · les trois familles qui ACTIVENT sans installer (§42.11 ter) ----
#
# @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11 ter (mesuré le
#           2026-09-14 sur la Forge de test, cellule par cellule), §42.5 (un code
#           non nul sur une pose est un échec), §41.2 (pas de paquet de
#           distribution à la place du dépôt amont)


def test_les_TROIS_familles_mesurees_le_14_entrent_dans_la_table():
    """Void, Gentoo et Alt étaient « candidates » depuis la campagne du 8.

    Elles ne sont plus des candidates : chacune a eu sa cellule, et l'activation
    y a été vérifiée sur son RÉSULTAT — `sshd` qui écoute réellement sur le port
    22 —, pas sur un code de retour (§42.5).
    """
    for cle, os_id, services in (("xbps", "void", "runit"),
                                 # systemd : le catalogue sert
                                 # `images:gentoo/systemd`, mesurée le 14.
                                 ("emerge", "gentoo", "systemd"),
                                 ("apt-rpm", "altlinux", "systemd")):
        famille = familles.FAMILLES[cle]
        assert os_id in famille.os_ids, f"« {cle} » ne sert pas {os_id}"
        assert famille.services == services
        assert familles.de_identite(os_id) is famille, (
            "une cellule qui déclare cet ID doit tomber sur cette doctrine")


def test_une_famille_dont_l_image_porte_sshd_n_INSTALLE_RIEN():
    """Le point du §42.11 ter, et il n'est pas une économie.

    Sur Void, `xbps-install -Sy openssh` rend un code NON NUL quand le paquet est
    déjà là — « ERROR: Package `openssh' already installed. » Le §42.5 en ferait
    un échec d'amorçage, donc cette commande casserait toute cellule Void
    normale. Sur Gentoo, l'arbre Portage est ABSENT de l'image : `emerge` ne peut
    rien poser sans une synchronisation complète. Sur Alt elle marche, mais coûte
    1 min 31 mesurées pour ne rien faire.
    """
    for cle in ("xbps", "emerge", "apt-rpm"):
        famille = familles.FAMILLES[cle]
        assert famille.paquets_ssh == (), (
            f"« {cle} » ne doit poser AUCUN paquet : son image porte sshd")
        script = bootstrap.script_ssh(famille)
        for verbe in ("xbps-install", "emerge ", "apt-get install",
                      "dnf install", "zypper", "pacman -S", "apk add"):
            assert verbe not in script, (
                f"« {cle} » ne doit exécuter aucune installation, or : {verbe}")


def test_chaque_nouvelle_famille_active_CE_QU_ON_A_MESURE():
    """L'activation est la seule chose que ces familles reçoivent : si elle
    n'est pas exactement celle de la cellule, elles ne reçoivent rien.

    Sur Void, l'activation compte DEUX gestes et non un : poser le lien, puis
    attendre que `runsvdir` le prenne. Mesuré le 2026-09-14, ce délai est de
    cinq secondes — sans l'attente, le relevé du §42.6 déclare `sshd` absent sur
    une cellule qui va écouter, et l'élément est dit échoué à tort.
    """
    attendu = {
        "xbps": ("ln -sf /etc/sv/sshd /etc/runit/runsvdir/default/sshd",
                 "sv -w 30 start sshd"),
        "emerge": ("systemctl enable --now sshd",),
        "apt-rpm": ("systemctl enable --now sshd",),
    }
    for cle, gestes in attendu.items():
        script = bootstrap.script_ssh(familles.FAMILLES[cle])
        for geste in gestes:
            assert geste in script, (
                f"« {cle} » n'active pas ce qui a été mesuré : {geste}")


def test_RUNIT_est_un_troisieme_gestionnaire_que_le_releve_INTERROGE():
    """Void n'a ni `systemctl` ni `rc-service` : elle a `sv`.

    Le relevé les interrogeait tous les deux et concluait `absent` — y compris
    sur une cellule dont `sshd` ÉCOUTE sur le port 22, ce que la mesure a montré.
    Un relevé qui déclare absent ce qui est actif ferait rejouer indéfiniment une
    activation déjà faite.
    """
    assert "sv status sshd" in bootstrap.RELEVE, (
        "le relevé doit interroger runit, sans quoi Void est toujours « absent »")
    assert bootstrap.RELEVE.index("systemctl is-active") \
        < bootstrap.RELEVE.index("sv status sshd"), (
            "systemd reste interrogé en premier : c'est le cas courant")


def test_aucune_des_trois_ne_recoit_Docker():
    """Fait sur le dépôt amont, pas prudence : `download.docker.com/linux/` ne
    publie ni Void, ni Gentoo, ni ALT. Le §41.2 interdit d'y substituer le
    paquet de la distribution."""
    for cle in ("xbps", "emerge", "apt-rpm"):
        famille = familles.FAMILLES[cle]
        # SPK-216 · §42.15 : Void et ALT reçoivent `git` ; Gentoo, sans arbre
        # Portage, ne reçoit que SSH.
        assert famille.elements == (familles.SSH_SEUL if cle == "emerge"
                                    else familles.SANS_DOCKER)
        assert famille.depot_docker == {}
        for element in ("depot", "docker", "compose"):
            assert element not in famille.elements


def test_openSUSE_reste_sans_Docker_par_CONSTAT(tmp_path):
    """§42.11 quater — mesuré le 2026-09-14, et la raison a changé de nature.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11 quater, §42.9.2 bis

    Docker publie bien `linux/sles`, mais son `15/` ne contient que `s390x/` et
    `source/` : il n'y a aucun `x86_64`, et le chemin que son propre
    `docker-ce.repo` annonce rend 404 sur cette architecture. Suivre ce fichier
    aveuglément aurait posé un dépôt qui ne sert rien — le défaut du §42.9.2 bis
    une quatrième fois.

    La preuve porte sur ce que la TABLE conclut, pas sur le réseau : le dépôt
    amont d'un tiers ne s'interroge pas depuis une preuve d'unité (§12).
    """
    zypper = familles.FAMILLES["zypper"]
    assert zypper.elements == familles.SANS_DOCKER
    assert zypper.depot_docker == {}, (
        "aucune distribution SUSE ne doit annoncer un dépôt x86_64 qui n'existe pas")
    for os_id in ("opensuse", "opensuse-leap", "sles"):
        famille = familles.de_identite(os_id)
        assert famille is zypper
        assert "docker" not in famille.elements


def test_les_trois_derivees_RHEL_restent_sans_Docker_par_CONSTAT(tmp_path):
    """§42.11 quinquies — mesuré le 2026-09-14, une cellule chacune.

    @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11 quinquies, §42.9.2 bis

    Les trois échouent, et pas de la même façon : Amazon Linux (`$releasever`
    2023) et openEuler (24.03) n'existent pas chez Docker ; Oracle Linux 9 EST
    servie par `linux/centos` — `docker-ce…el9` est trouvé — mais
    `container-selinux` n'est fourni par aucun dépôt que son image déclare.

    Ce que cette preuve garde est le SILENCE de la table : aucune des trois ne
    doit annoncer un dépôt, et leur `ID_LIKE=fedora` ne doit pas suffire à leur
    en donner un.
    """
    dnf = familles.FAMILLES["dnf"]
    for os_id in ("ol", "amzn", "openeuler"):
        famille = familles.de_identite(os_id, parents=("fedora",))
        assert famille is dnf, f"« {os_id} » doit rester servie par dnf pour SSH"
        # Le dépôt se décide sur l'ID, pas sur la famille : aucune des trois n'y est.
        assert os_id not in dnf.depot_docker, (
            f"« {os_id} » annoncerait un dépôt que la mesure a trouvé inopérant")
    # Et `fedora` ne doit pas les servir par parenté — c'est le piège du
    # §42.9.2 bis, celui par lequel elles se déclarent.
    assert "fedora" not in dnf.depot_docker_parents, (
        "un ID_LIKE=fedora ne vaut pas autorisation : Oracle et Amazon s'en réclament")


# --- SPK-96 · rendre un réseau à la pile rootless (§42.4.1) ------------------
#
# @verifies docs/BACKLOG.md#SPK-96 · docs/DAT.md §42.4.1 (le diagnostic corrigé
#           et la règle la plus étroite), §42.4 (l'amorçage n'est pas un
#           gestionnaire de configuration), §42.1 (rejoué, il ne refait rien),
#           §41.2 (présent et inutilisable), §42.5 (un code non nul est un échec)


def test_l_amorcage_n_ECRIT_PAS_le_resolv_conf_ni_le_nsswitch():
    """Les deux ont été soupçonnés le 2026-09-14, les deux ont été DISCULPÉS.

    La supposition tenue depuis le 2026-09-07 était que le stub `127.0.0.53`
    n'écoute pas dans l'espace du démon rootless. Mesuré sur la Forge : faux. Une
    fois les profils AppArmor ouverts, la cellule remise EXACTEMENT dans l'état
    que la distribution livre — lien vers `stub-resolv.conf`, `mymachines` en
    place — tire ses images sans difficulté.

    Cette preuve existe pour que le remède ne soit pas réécrit de bonne foi la
    prochaine fois que quelqu'un relira le symptôme.
    """
    for source in (bootstrap.RELEVE, bootstrap.SCRIPT_ROOTLESS,
                   bootstrap.SCRIPT_APPARMOR):
        assert "resolv.conf" not in source
        assert "nsswitch" not in source


def test_le_releve_RAPPORTE_le_confinement_sans_conclure():
    assert "confinement_rootless=%s" in bootstrap.RELEVE
    for profil in bootstrap.PROFILS_ROOTLESS:
        assert profil in bootstrap.RELEVE


def test_le_confinement_s_ouvre_QUAND_le_releve_le_reclame():
    """Trois conditions, et chacune écarte un cas où agir serait une faute."""
    ferme = {"mode": "rootless", "confinement_rootless": "ferme"}
    assert bootstrap.confinement_a_ouvrir(ferme) is True
    # Déjà ouvert : §42.1, on ne recharge rien et on ne redémarre pas le démon.
    assert bootstrap.confinement_a_ouvrir({**ferme, "confinement_rootless": "ouvert"}) is False
    # La distribution ne livre pas ces profils : rien à ouvrir. Y écrire
    # créerait des fichiers que rien ne lit.
    assert bootstrap.confinement_a_ouvrir({**ferme, "confinement_rootless": "absent"}) is False
    # L'enraciné n'est pas confiné par ces profils et n'a pas ce défaut.
    assert bootstrap.confinement_a_ouvrir({**ferme, "mode": "enracine"}) is False
    assert bootstrap.confinement_a_ouvrir({}) is False


def test_les_DEUX_profils_sont_ouverts_et_pas_seulement_le_premier():
    """Mesuré : ouvrir `rootlesskit` seul fait passer le tirage, mais un
    conteneur qui sort échoue encore — et le journal du noyau accuse alors
    `slirp4netns`. La pile en traverse deux."""
    assert bootstrap.PROFILS_ROOTLESS == ("rootlesskit", "slirp4netns")
    for profil in bootstrap.PROFILS_ROOTLESS:
        assert profil in bootstrap.SCRIPT_APPARMOR


def test_la_regle_est_la_PLUS_PETITE_qui_fonctionne():
    """`network,` marchait aussi, et accordait en plus `AF_PACKET` — la capture
    et la forge de paquets bruts, dont la pile rootless n'a aucun besoin."""
    assert bootstrap.REGLE_RESEAU == "network inet,\nnetwork inet6,"
    assert "network," not in bootstrap.SCRIPT_APPARMOR.replace("network inet,", "")
    for interdit in ("network packet", "network raw", "capability"):
        assert interdit not in bootstrap.SCRIPT_APPARMOR


def test_on_ecrit_dans_le_fichier_d_EXTENSION_et_jamais_dans_le_profil_livre():
    """Une mise à jour de la distribution remplace le profil livré ; elle ne
    touche pas à `local/<profil>`, que le profil inclut lui-même."""
    assert "/etc/apparmor.d/local/$profil" in bootstrap.SCRIPT_APPARMOR
    assert '> "/etc/apparmor.d/$profil"' not in bootstrap.SCRIPT_APPARMOR


def test_une_cellule_DEJA_ouverte_ne_recharge_rien_et_ne_REDEMARRE_pas():
    """§42.1. Un redémarrage gratuit couperait les piles du locataire."""
    script = bootstrap.SCRIPT_APPARMOR
    assert "grep -qs '^network inet,' \"/etc/apparmor.d/local/$profil\" && continue" in script
    debut = script.index('if [ "$ouvert" = 1 ]; then')
    assert "systemctl --user restart docker" in script[debut:]
    assert "systemctl --user restart docker" not in script[:debut]


def test_un_apparmor_parser_qui_REFUSE_fait_echouer_l_amorcage():
    """§42.5 : un profil écrit mais non chargé ne protège ni ne libère rien.
    Le taire donnerait « amorcé » sur une cellule toujours privée de réseau."""
    assert "apparmor_parser a refuse" in bootstrap.SCRIPT_APPARMOR
    assert "exit 1" in bootstrap.SCRIPT_APPARMOR


def test_le_geste_est_NOMME_dans_le_compte_rendu():
    assert bootstrap.LIBELLES["confinement"] == "réseau de la pile rootless"
    assert "confinement" not in bootstrap.ELEMENTS
