"""@verifies docs/BACKLOG.md#SPK-26 · docs/DAT.md §31, §31.2 (mesurer, nommer,
           remédier), §31.3 (lecture seule), §31.4 · §3.1, §11, §16

Les relevés sont INJECTÉS : ces preuves n'ont besoin d'aucun serveur. Ceux du
`ss` viennent de la Forge cible, relevés le 2026-08-19 — c'est ce relevé qui a
montré que le contrôle de surface réseau était faux.

@verifies docs/BACKLOG.md#SPK-134 · docs/DAT.md §31.6 (SEC-PORTS relève aussi l'UDP)

@verifies docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3 (les trois contrôles des
          analyses de sécurité, en avertissement et jamais en échec)
"""

from __future__ import annotations

import json

import pytest

from sparkd import preflight
from sparkd.preflight import AVERTISSEMENT, ECHEC, INCONNU, OK, Hote, Verdict

GIO = 1024**3

#: Relevé RÉEL de `ss -lntH` sur la Forge cible. `dnsmasq` écoute sur le bridge
#: privé et `systemd-resolved` sur des adresses de boucle locale que la première
#: version du contrôle ne reconnaissait pas.
SS_HOTE_REEL = """\
LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*
LISTEN 0 2048 127.0.0.1:9876 0.0.0.0:*
LISTEN 0 4096 127.0.0.1:2019 0.0.0.0:*
LISTEN 0 4096 *:443 *:*
LISTEN 0 4096 *:80 *:*
LISTEN 0 32 10.77.0.1:53 0.0.0.0:*
LISTEN 0 4096 127.0.0.54:53 0.0.0.0:*
LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*
LISTEN 0 4096 [::]:22 [::]:*
"""

#: SPK-134 · §31.6 : relevé RÉEL de `ss -lnuH` sur la Forge, le 2026-09-30,
#: après OP-27. Le DHCP des Sparks écoute sur l'adresse JOKER mais LIÉ à
#: `sparkbr0` ; seul le client DHCP de la Forge est sur son adresse publique.
SSU_HOTE_REEL = """\
UNCONN 0 0 0.0.0.0%sparkbr0:67 0.0.0.0:*
UNCONN 0 0 10.77.0.1:53 0.0.0.0:*
UNCONN 0 0 127.0.0.1:323 0.0.0.0:*
UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:*
UNCONN 0 0 127.0.0.54:53 0.0.0.0:*
UNCONN 0 0 [::1]:323 [::]:*
UNCONN 0 0 51.158.54.202%eno1:68 0.0.0.0:*
"""
RELEVE_REEL = {"ss -lntH": SS_HOTE_REEL, "ss -lnuH": SSU_HOTE_REEL}


def hote(commandes: dict[str, str | None] = None, fichiers: dict[str, str] = None,
         binaires: set[str] = None, declarations=None, attendue=None) -> Hote:
    commandes = commandes or {}
    fichiers = fichiers or {}
    binaires = binaires if binaires is not None else {"caddy"}
    return Hote(
        executer=lambda c: commandes.get(" ".join(c)),
        lire=lambda p: fichiers.get(p),
        presence=lambda b: b in binaires,
        # SPK-36 : par défaut AUCUNE déclaration, donc aucun fantôme possible.
        # Les preuves qui visent ce contrôle fournissent leur propre relevé.
        declarations=declarations if declarations is not None else (lambda: []),
        # SPK-129 : par défaut, registre ILLISIBLE — jamais celui du poste.
        configuration_attendue=attendue if attendue is not None else (lambda: None),
    )


# --- la surface réseau, et le défaut qu'un relevé réel a révélé --------------


def test_le_bridge_prive_et_la_boucle_locale_ne_sont_PAS_exposes():
    """Le contrôle dénonçait le port 53 de dnsmasq, lié au bridge privé.

    Le côté privé du bridge est ce que les Sparks doivent joindre pour leur DNS.
    Le tenir pour exposé rendait un verdict rouge sur un serveur correct.
    """
    verdict = preflight.surface_reseau(hote(RELEVE_REEL))
    assert verdict.etat == OK, verdict.releve
    assert "22" in verdict.releve and "80" in verdict.releve and "443" in verdict.releve
    assert "53" not in verdict.releve
    assert "9876" not in verdict.releve, "sparkd est sur la boucle locale, pas exposé"


@pytest.mark.parametrize("adresse,portee", [
    ("127.0.0.1:9876", "locale"),
    ("127.0.0.53%lo:53", "locale"),
    ("127.0.0.54:53", "locale"),
    ("[::1]:9876", "locale"),
    ("10.77.0.1:53", "privee"),
    ("192.168.1.4:8080", "privee"),
    ("172.17.0.1:53", "privee"),
    ("172.32.0.1:53", "exposee"),
    ("0.0.0.0:22", "exposee"),
    ("*:443", "exposee"),
    ("[::]:22", "exposee"),
    ("51.158.54.202:9876", "exposee"),
    # SPK-134 · §31.6 : une écoute LIÉE à une interface privée n'est pas exposée.
    ("0.0.0.0%sparkbr0:67", "privee"),
    ("0.0.0.0%spn3:67", "privee"),
    ("51.158.54.202%eno1:68", "exposee"),
])
def test_la_portee_d_une_adresse_d_ecoute(adresse, portee):
    assert preflight._portee(adresse) == portee


def test_une_api_d_administration_joignable_du_reseau_est_un_echec():
    """docs/DAT.md §11 — c'est la propriété de sécurité du produit."""
    fautif = SS_HOTE_REEL.replace("127.0.0.1:9876", "0.0.0.0:9876")
    verdict = preflight.surface_reseau(hote({**RELEVE_REEL, "ss -lntH": fautif}))
    assert verdict.etat == ECHEC
    assert "9876" in verdict.releve
    assert verdict.remede


def test_SEC_PORTS_releve_aussi_l_UDP_et_admet_le_seul_client_DHCP():
    """@verifies docs/BACKLOG.md#SPK-134 · docs/DAT.md §31.6

    Le relevé réel du 2026-09-30 : vert, et il DIT les deux familles."""
    verdict = preflight.surface_reseau(hote(RELEVE_REEL))
    assert verdict.etat == OK
    assert "TCP : 22, 80, 443" in verdict.releve
    assert "UDP : 68" in verdict.releve


def test_SEC_PORTS_denonce_l_UDP_443_d_avant_OP_27():
    """@verifies docs/BACKLOG.md#SPK-134 · docs/DAT.md §31.6, §18.6

    Caddy écoutait UDP/443 sur toutes les adresses pour un HTTP/3 qu'il ne
    servait pas, et le contrôle se disait vert : il ne lisait que TCP."""
    avant = SSU_HOTE_REEL + "UNCONN 0 0 *:443 *:*\n"
    verdict = preflight.surface_reseau(hote({**RELEVE_REEL, "ss -lnuH": avant}))
    assert verdict.etat == ECHEC
    assert "443/udp" in verdict.releve
    assert "§31.6" in verdict.remede


def test_SEC_PORTS_sans_releve_UDP_ne_conclut_rien():
    """§31.2 : TCP mesuré sans UDP n'est pas une surface mesurée."""
    verdict = preflight.surface_reseau(hote({"ss -lntH": SS_HOTE_REEL}))
    assert verdict.etat == INCONNU and "udp" in verdict.releve


def test_sans_ss_le_verdict_est_INCONNU_et_non_un_echec():
    """§31.2 — ne pas avoir mesuré n'est pas avoir mesuré une valeur fautive."""
    verdict = preflight.surface_reseau(hote({}))
    assert verdict.etat == INCONNU
    assert not verdict.bloquant


# --- Incus (docs/DAT.md §3.1) ------------------------------------------------


def test_incus_trop_ancien_est_bloquant_et_nomme_la_cause():
    verdict = preflight.incus_assez_recent(hote({"incus --version": "6.0.0"}))
    assert verdict.etat == ECHEC
    assert "6.0.0" in verdict.releve
    assert "CVE-2025-52881" in verdict.remede


def test_incus_conforme():
    verdict = preflight.incus_assez_recent(hote({"incus --version": "7.3"}))
    assert verdict.etat == OK and verdict.releve == "7.3"


def test_incus_absent_est_INCONNU_avec_son_remede():
    verdict = preflight.incus_assez_recent(hote({}))
    assert verdict.etat == INCONNU
    assert "Zabbly" in verdict.remede


# --- ARC (docs/DAT.md §16) ---------------------------------------------------


def test_arc_plafonne_correctement():
    verdict = preflight.arc_plafonne(
        hote(fichiers={"/sys/module/zfs/parameters/zfs_arc_max": str(16 * GIO)}))
    assert verdict.etat == OK and "16.0 Gio" in verdict.releve


def test_arc_a_zero_est_un_echec_car_zfs_prend_la_moitie_de_la_ram():
    verdict = preflight.arc_plafonne(
        hote(fichiers={"/sys/module/zfs/parameters/zfs_arc_max": "0"}))
    assert verdict.etat == ECHEC
    assert "moitié de la RAM" in verdict.releve


def test_arc_trop_haut_est_un_echec():
    verdict = preflight.arc_plafonne(
        hote(fichiers={"/sys/module/zfs/parameters/zfs_arc_max": str(48 * GIO)}))
    assert verdict.etat == ECHEC and "48.0 Gio" in verdict.releve


def test_arc_illisible_est_INCONNU():
    assert preflight.arc_plafonne(hote()).etat == INCONNU


# --- stockage ----------------------------------------------------------------


def test_un_pool_sur_fichier_AVERTIT_sans_declarer_la_Forge_en_panne():
    """RÉVISÉE le 2026-09-02 par SPK-28, arbitrage du responsable.

    La preuve précédente exigeait un verdict VERT : il y avait alors deux
    dispositions de rang égal. Il n'y en a plus qu'une, et le pool sur fichier
    est retiré du produit. Le verdict change donc de niveau — mais pas jusqu'à
    l'échec, et c'est le point : ce pool FONCTIONNE, c'est le même ZFS, et le
    produit ne casse pas ce qui tourne. Un rouge ferait croire à une panne là où
    il n'y a qu'une disposition sortie du périmètre.

    Ce que la preuve gardait déjà, et qui reste : le verdict nomme ce que cette
    disposition N'APPORTE PAS. Le taire laisserait croire qu'un pool ZFS protège
    toujours de la corruption silencieuse, alors qu'ici le miroir est géré en
    dessous et que « md » ne sait pas laquelle des deux copies est la bonne.
    """
    montre = "driver: zfs\nconfig:\n  source: /var/lib/incus/disks/spark.img\n"
    verdict = preflight.pool_de_stockage(hote({"incus storage show spark": montre}))
    assert verdict.etat == AVERTISSEMENT
    assert verdict.etat != ECHEC, "un pool qui fonctionne n'est pas une panne"
    assert "corruption silencieuse" in verdict.releve
    assert "NON couverte" in verdict.releve
    assert "retirée" in verdict.releve
    # Le remède ne presse pas : migrer suppose deux supports libres, que cette
    # machine n'a probablement pas — sinon elle ne serait pas sur fichier.
    assert "urgence" in verdict.remede


def test_un_pool_NATIF_est_le_seul_verdict_VERT():
    """§8.5 révisé : une seule disposition passe au vert, et elle est nommée."""
    montre = "driver: zfs\nconfig:\n  source: /dev/sda5\n"
    verdict = preflight.pool_de_stockage(hote({"incus storage show spark": montre}))
    assert verdict.etat == OK
    assert "miroir ZFS natif" in verdict.releve
    assert "NON couverte" not in verdict.releve


def test_un_pool_absent_est_bloquant():
    verdict = preflight.pool_de_stockage(hote({}))
    assert verdict.etat == ECHEC and "creer-pool.sh" in verdict.remede


def test_un_pool_qui_n_est_pas_zfs_est_bloquant():
    verdict = preflight.pool_de_stockage(hote({"incus storage show spark": "driver: dir\n"}))
    assert verdict.etat == ECHEC and "dir" in verdict.releve


def test_compression_desactivee_est_bloquante():
    verdict = preflight.compression_active(
        hote({"zfs get -H -o value compression spark": "off"}))
    assert verdict.etat == ECHEC and "compression=on" in verdict.remede


# --- réseau privé ------------------------------------------------------------


def test_plage_dhcp_non_restreinte_est_bloquante():
    """Sinon dnsmasq peut distribuer une adresse que le registre a promise."""
    verdict = preflight.plage_dhcp_disjointe(hote({}))
    assert verdict.etat == ECHEC and "ipv4.dhcp.ranges" in verdict.remede


def test_bridge_present():
    verdict = preflight.bridge_prive(
        hote({"incus network get sparkbr0 ipv4.address": "10.77.0.1/24"}))
    assert verdict.etat == OK


# --- sparkd doit SURVIVRE à un redémarrage (§31.4) ---------------------------


def test_sparkd_lance_a_la_main_est_un_echec_meme_s_il_est_actif():
    """Le cœur du §31.4.

    `is-active` seul déclarerait conforme un sparkd lancé depuis une session
    ssh. Il disparaîtrait au premier redémarrage, les Sparks continueraient de
    tourner sans que rien ne les administre, et la panne ne se découvrirait qu'à
    la première opération.
    """
    verdict = preflight.sparkd_survit_au_redemarrage(hote({
        "systemctl is-active sparkd": "active",
        "systemctl is-enabled sparkd": None,
    }))
    assert verdict.etat == ECHEC
    assert "install-serveur.sh" in verdict.remede


def test_sparkd_active_au_demarrage_et_en_marche():
    verdict = preflight.sparkd_survit_au_redemarrage(hote({
        "systemctl is-active sparkd": "active",
        "systemctl is-enabled sparkd": "enabled",
    }))
    assert verdict.etat == OK


def test_sparkd_active_au_demarrage_mais_arrete_est_un_echec():
    verdict = preflight.sparkd_survit_au_redemarrage(hote({
        "systemctl is-active sparkd": "inactive",
        "systemctl is-enabled sparkd": "enabled",
    }))
    assert verdict.etat == ECHEC and verdict.remede == "systemctl start sparkd"


# --- la série entière --------------------------------------------------------


def test_chaque_controle_porte_un_code_stable_et_unique():
    """Le contrat de déploiement cite ces codes : ils ne doivent pas bouger."""
    verdicts = preflight.verifier(hote())
    codes = [v.code for v in verdicts]
    assert len(set(codes)) == len(codes), "deux contrôles partagent un code"
    # RÉVISÉE le 2026-08-21 : SPK-55 ajoute deux contrôles (`docs/DAT.md` §48.2),
    # puis SPK-36 en ajoute un — `REG-FANTOME` (`docs/CONTINGENCE.md` §4.4).
    # La liste est gardée EN ENTIER et non par inclusion, et c'est voulu : un
    # contrôle retiré par mégarde doit faire rougir cette preuve, sans quoi la
    # série pourrait maigrir sans que personne ne le voie.
    assert set(codes) == {
        "INC-VERSION", "STO-POOL", "STO-COMPRESSION", "MEM-ARC",
        "NET-BRIDGE", "NET-DHCP", "ING-CADDY", "SEC-PORTS", "RUN-SPARKD",
        "RUN-SLICE", "NET-REMONTEE", "SSH-X11", "REG-FANTOME",
        # SPK-84 · §50.7.2 : un dpkg incohérent empêche TOUTE installation,
        # donc l'amorce d'une Forge comme l'amorçage d'un Spark.
        "PKG-DPKG",
        # SPK-109 · §57.4 : chaque cellule isolée, et le verrou forward posé.
        "NET-ISOLATION",
        # SPK-193 · §78.11 : la sortie de chaque Spark, filtrée par ses ACL.
        "NET-SORTIE",
        # SPK-129 · §51.5 : ce qui fait reprendre l'ingress après un redémarrage.
        "ING-UNITE", "ING-CONCORDE",
        # SPK-169 · §70.1 : l'état du miroir, et non plus seulement son pilote.
        "STO-MIROIR", "SYS-RAID",
        # SPK-119 · §46.8 : la configuration effective des comptes de rebond et de secours.
        "SSH-COMPTES",
        # SPK-198 · §79.3 : les outils, les minuteurs et les signatures des analyses.
        "SEC-ANALYSE-OUTILS", "SEC-ANALYSE-MINUTEURS", "SEC-ANALYSE-SIGNATURES",
        # SPK-204 · §80.8 : les outils, les services, les règles et le partage de la détection d'intrusions.
        "SEC-IDS-OUTILS", "SEC-IDS-SERVICES", "SEC-IDS-REGLES", "SEC-IDS-PARTAGE",
    }


def test_tout_verdict_non_ok_porte_un_releve_lisible():
    """§31.2 — un verdict sans valeur relevée oblige à remesurer à la main."""
    for verdict in preflight.verifier(hote()):
        assert verdict.releve.strip(), f"{verdict.code} ne dit pas ce qu'il a relevé"


def test_le_rendu_texte_montre_le_remede_des_echecs_seulement():
    rendu = preflight.rendu_texte([
        Verdict("A", "va bien", OK, "3.2", "remède inutile"),
        Verdict("B", "va mal", ECHEC, "absent", "faire ceci"),
    ])
    assert "faire ceci" in rendu
    assert "remède inutile" not in rendu
    assert "1 bloquant(s)" in rendu


def test_la_verification_n_execute_aucune_commande_qui_ecrit():
    """§31.3 — lecture seule, sans exception.

    On enregistre tout ce qui est lancé et on vérifie qu'aucun verbe mutant n'y
    figure. C'est ce qui rend l'outil lançable sur un serveur en service.
    """
    lancees: list[list[str]] = []

    def espion(commande: list[str]) -> str | None:
        lancees.append(commande)
        return None

    preflight.verifier(Hote(executer=espion, lire=lambda p: None, presence=lambda b: True))
    interdits = {"set", "create", "delete", "rm", "start", "stop", "restart",
                 "enable", "disable", "apply", "install", "write"}
    for commande in lancees:
        assert not (set(commande) & interdits), f"commande mutante : {commande}"


# --- la tranche parente des Sparks (docs/DAT.md §32.4) ----------------------


def test_une_tranche_absente_est_bloquante():
    """Le piege : une tranche absente ne casse RIEN de visible.

    Les Sparks demarrent et tournent ; leur reservation cesse simplement d'etre
    absolue. Sans ce controle, la regression serait silencieuse.
    """
    verdict = preflight.tranche_des_sparks(hote())
    assert verdict.etat == ECHEC
    assert "sparkd.install" in verdict.remede


def test_une_tranche_sans_controleurs_delegues_est_bloquante():
    """Presente mais inerte : les limites ne s'appliqueraient pas a l'interieur."""
    verdict = preflight.tranche_des_sparks(hote(
        commandes={"systemctl is-enabled spark.slice": "enabled"},
        fichiers={"/sys/fs/cgroup/spark.slice/cgroup.subtree_control": "pids\n"}))
    assert verdict.etat == ECHEC
    # Le releve NOMME ce qui manque : « corriger » sans savoir quoi coute un
    # aller-retour sur une machine distante.
    assert "cpu" in verdict.releve and "memory" in verdict.releve
    assert preflight.UNITE_DELEGATION in verdict.remede


def test_une_tranche_non_activee_au_demarrage_est_bloquante():
    """Creee a la main, elle disparait au redemarrage (mesure du §32.4)."""
    verdict = preflight.tranche_des_sparks(hote(
        commandes={},
        fichiers={"/sys/fs/cgroup/spark.slice/cgroup.subtree_control":
                  "cpuset cpu io memory pids\n"}))
    assert verdict.etat == ECHEC
    assert "redemarrage" in verdict.releve or "redemarrage" in verdict.remede


def test_des_controleurs_que_RIEN_ne_maintiendra_sont_bloquants():
    """@verifies docs/BACKLOG.md#SPK-71 · docs/DAT.md §32.4 ter

    MESURE le 2026-09-01 : ecrits a la main, les controleurs disparaissent au
    premier `daemon-reload`. Vert sur le seul relevé du fichier serait vert a
    l'instant du controle et faux une minute plus tard — pire que rouge, parce
    qu'on ne chercherait plus la panne.
    """
    verdict = preflight.tranche_des_sparks(hote(
        commandes={"systemctl is-enabled spark.slice": "enabled"},
        fichiers={"/sys/fs/cgroup/spark.slice/cgroup.subtree_control":
                  "cpuset cpu io memory pids\n"}))
    assert verdict.etat == ECHEC, "sans l'unite deleguee, rien ne les maintient"
    assert preflight.UNITE_DELEGATION in verdict.releve
    assert "daemon-reload" in verdict.remede


def test_une_tranche_conforme():
    verdict = preflight.tranche_des_sparks(hote(
        commandes={"systemctl is-enabled spark.slice": "enabled",
                   f"systemctl is-enabled {preflight.UNITE_DELEGATION}": "enabled"},
        fichiers={"/sys/fs/cgroup/spark.slice/cgroup.subtree_control":
                  "cpuset cpu io memory pids\n"}))
    assert verdict.etat == OK, verdict.releve


# --- SPK-28 · La vérification LIT sa configuration (§8.5 bis) ---------------


def test_le_nom_du_pool_vient_de_la_CONFIGURATION_pas_d_un_defaut():
    """Vérifier une Forge dont le pool s'appelle « tank » doit parler d'elle.

    Avec un défaut de fonction, le verdict annonçait « pool « spark » absent »
    sur une installation parfaitement saine — un rouge qui ne dit rien du
    produit, exactement ce que le §31.2 interdit.
    """
    montre = "driver: zfs\nconfig:\n  source: /dev/sda5\n"
    verdict = preflight.pool_de_stockage(
        hote({"incus storage show tank": montre}),
        nom=preflight.reglages({"SPARKD_STORAGE_POOL": "tank"}).storage_pool)
    assert verdict.etat == OK
    assert "tank" in verdict.titre


def test_le_REMEDE_d_un_pool_ABSENT_designe_le_geste_qui_existe():
    """Il ne propose PLUS « size= » : ce serait créer un pool sur fichier, qui
    est retiré du produit depuis le 2026-09-02 (§8.5 révisé)."""
    verdict = preflight.pool_de_stockage(hote({}))
    assert verdict.etat == ECHEC
    assert "creer-pool.sh" in verdict.remede
    assert "SPARK_POOL_SOURCE" in verdict.remede
    assert "size=" not in verdict.remede


def test_le_jeu_de_donnees_SUIT_le_pool_par_defaut():
    """§8.5 bis : les désynchroniser en silence ferait vérifier la compression
    d'un jeu de données qui n'est pas celui du pool."""
    assert preflight.reglages({"SPARKD_STORAGE_POOL": "tank"}).storage_dataset == "tank"
    assert preflight.reglages({
        "SPARKD_STORAGE_POOL": "tank",
        "SPARKD_STORAGE_DATASET": "tank/sparks"}).storage_dataset == "tank/sparks"


def test_la_compression_est_verifiee_sur_le_jeu_de_donnees_CONFIGURE():
    verdict = preflight.compression_active(
        hote({"zfs get -H -o value compression tank/sparks": "lz4"}),
        dataset=preflight.reglages({
            "SPARKD_STORAGE_POOL": "tank",
            "SPARKD_STORAGE_DATASET": "tank/sparks"}).storage_dataset)
    assert verdict.etat == OK and verdict.releve == "lz4"


# --- SPK-55 · durcir la Forge (docs/DAT.md §48) ------------------------------


def test_une_entree_de_bridge_qui_accepte_tout_est_un_ECHEC():
    """§48.1 : mesuré sur la Forge réelle, `10.77.0.1:22` répondait depuis un
    Spark. Le sens du produit est à SENS UNIQUE — aucun de ses chemins ne part
    d'un Spark vers sa Forge."""
    verdict = preflight.remontee_vers_la_forge(hote({
        "incus network get sparkbr0 ipv4.firewall": "true",
    }))
    assert verdict.etat == ECHEC
    assert "22" in verdict.releve


def test_le_remede_LAISSE_le_DNS_et_la_sortie():
    """§48.1, la moitié difficile : une règle qui fermerait tout rendrait chaque
    Spark muet — une panne, pas une protection. Le remède cite la table que
    l'installation pose, jamais une règle de session (§48.2 bis)."""
    verdict = preflight.remontee_vers_la_forge(hote({
        "incus network get sparkbr0 ipv4.firewall": "true",
    }))
    assert verdict.etat == ECHEC
    assert "dport { 53, 67 } accept" in verdict.remede, "le résolveur reste joignable"
    assert verdict.remede.index("dport { 53, 67 } accept") < verdict.remede.index("drop"), (
        "le DNS doit être ouvert AVANT la fermeture, sinon la règle qui tombe "
        "en premier ferme tout")
    assert "nft add rule" not in verdict.remede, "une règle de session disparaît au redémarrage"


def test_une_etiquette_seule_ne_vaut_plus_preuve():
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3

    L'étiquette disait « drop » et ne pouvait voir ni une ouverture trop large,
    ni une fermeture trop stricte. Sans les règles effectives, on ne SAIT pas :
    §31.2, pas mesuré n'est pas mesuré fautif."""
    for pose in ("drop", "reject", "DROP"):
        verdict = preflight.remontee_vers_la_forge(hote({
            "incus network get sparkbr0 user.spark.input_policy": pose,
        }))
        assert verdict.etat == INCONNU, pose
        assert not verdict.bloquant


def test_un_reseau_ILLISIBLE_ne_conclut_a_rien():
    """§31.2 : ne pas avoir mesuré n'est pas avoir mesuré une valeur fautive.
    Conclure ici ferait « corriger » une Forge correcte."""
    verdict = preflight.remontee_vers_la_forge(hote())
    assert verdict.etat == INCONNU
    assert not verdict.bloquant


#: Relevé RÉEL de `nft list table inet spark_filter` sur la Forge, le
#: 2026-09-17 à 13:35Z — la table posée par OP-11, AVANT SPK-108. C'est ce
#: relevé qui a montré que l'ingress était fermé aux cellules.
NFT_SPARK_FILTER_FORGE = """\
table inet spark_filter {
\tchain input {
\t\ttype filter hook input priority filter + 10; policy accept;
\t\tiifname "sparkbr0" ct state established,related accept
\t\tiifname "sparkbr0" udp dport { 53, 67 } accept
\t\tiifname "sparkbr0" tcp dport 53 accept
\t\tiifname "sparkbr0" ip protocol icmp accept
\t\tiifname "sparkbr0" ip6 nexthdr ipv6-icmp accept
\t\tiifname "sparkbr0" drop
\t}
}
"""
NFT_TABLES_FORGE = "table inet incus\ntable inet spark_filter\n"


def _hote_nft(table: str, tables: str = NFT_TABLES_FORGE):
    return hote({"nft list tables": tables, "nft list table inet spark_filter": table})


def test_la_table_d_OP_11_est_SIGNALEE_sans_bloquer():
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3

    Une Forge antérieure à SPK-108 est plus fermée, pas moins : un
    avertissement nommé, et le remède est la mise à jour (OP-21)."""
    verdict = preflight.remontee_vers_la_forge(_hote_nft(NFT_SPARK_FILTER_FORGE))
    assert verdict.etat == AVERTISSEMENT
    assert not verdict.bloquant
    assert "80" in verdict.releve and "443" in verdict.releve
    assert "OP-21" in verdict.remede


def test_la_table_de_SPK_108_est_OK_et_nomme_ce_qu_elle_accepte():
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3"""
    table = NFT_SPARK_FILTER_FORGE.replace("tcp dport 53 accept",
                                           "tcp dport { 53, 80, 443 } accept")
    verdict = preflight.remontee_vers_la_forge(_hote_nft(table))
    assert verdict.etat == OK
    assert "{53, 80, 443}" in verdict.releve and "{53, 67}" in verdict.releve


def test_le_22_accepte_est_un_ECHEC_qui_le_nomme():
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3 · §48.1

    Une ligne trop large rouvrirait la porte que SPK-55 a fermée ; c'est pour
    la voir que le contrôle lit les règles et non l'étiquette."""
    table = NFT_SPARK_FILTER_FORGE.replace("tcp dport 53 accept",
                                           "tcp dport { 22, 53, 80, 443 } accept")
    verdict = preflight.remontee_vers_la_forge(_hote_nft(table))
    assert verdict.etat == ECHEC
    assert "{22}" in verdict.releve


def test_sans_drop_final_c_est_un_ECHEC():
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3"""
    table = NFT_SPARK_FILTER_FORGE.replace('\t\tiifname "sparkbr0" drop\n', "")
    verdict = preflight.remontee_vers_la_forge(_hote_nft(table))
    assert verdict.etat == ECHEC
    assert "drop" in verdict.releve


def test_une_regle_apres_le_drop_ne_compte_pas():
    """Ce qui suit le drop ne s'applique jamais : le compter ferait passer pour
    ouvert un port que rien n'atteint."""
    table = NFT_SPARK_FILTER_FORGE.replace(
        "tcp dport 53 accept", "tcp dport { 53, 80, 443 } accept").replace(
        '\t\tiifname "sparkbr0" drop\n',
        '\t\tiifname "sparkbr0" drop\n\t\tiifname "sparkbr0" tcp dport 22 accept\n')
    verdict = preflight.remontee_vers_la_forge(_hote_nft(table))
    assert verdict.etat == OK


def test_sans_table_spark_filter_l_entree_accepte_tout():
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3 · §48.1"""
    verdict = preflight.remontee_vers_la_forge(_hote_nft("", tables="table inet incus\n"))
    assert verdict.etat == ECHEC
    assert "spark_filter" in verdict.releve and "22" in verdict.releve
    assert "spark-firewall.service" in verdict.remede


def test_le_DNS_ferme_est_un_ECHEC_meme_avec_l_ingress_ouvert():
    """§48.1, la moitié difficile : fermer le résolveur rend chaque Spark muet."""
    table = NFT_SPARK_FILTER_FORGE.replace("tcp dport 53 accept",
                                           "tcp dport { 80, 443 } accept")
    verdict = preflight.remontee_vers_la_forge(_hote_nft(table))
    assert verdict.etat == ECHEC
    assert "muet" in verdict.releve


#: Relevé RÉEL de `sshd -T` sur la Forge, le 2026-09-01. C'est ce relevé qui a
#: montré que le contrôle SSH-X11 mentait : le fichier principal porte encore
#: `X11Forwarding yes`, et `sshd` applique pourtant `no`.
SSHD_T_FORGE = "permitrootlogin no\nx11forwarding no\nx11displayoffset 10\n"


def test_X11_ouvert_est_SIGNALE_sans_bloquer():
    """§48.2 : ce n'est pas une faille ouverte, c'est une surface qui ne sert à
    rien. Un préflight qui échoue pour un détail apprend à passer outre ses
    échecs."""
    verdict = preflight.x11_sans_usage(
        hote(commandes={"sshd -T": "x11forwarding yes\npermitrootlogin no\n"}))
    assert verdict.etat == preflight.AVERTISSEMENT
    assert not verdict.bloquant, "un avertissement ne refuse pas une installation"
    assert "X11Forwarding no" in verdict.remede


def test_la_configuration_EFFECTIVE_fait_foi_contre_le_fichier():
    """@verifies docs/BACKLOG.md#SPK-72 · docs/DAT.md §48.2

    LE CAS RÉEL DE LA FORGE, relevé le 2026-09-01. `phase_foundation` écrit sa
    règle dans `/etc/ssh/sshd_config.d/90-spark.conf` ; le fichier principal
    garde le `X11Forwarding yes` de la distribution. L'ancien contrôle lisait ce
    seul fichier et ne pouvait donc JAMAIS passer au vert sur une Forge
    correctement installée.
    """
    verdict = preflight.x11_sans_usage(hote(
        commandes={"sshd -T": SSHD_T_FORGE},
        fichiers={"/etc/ssh/sshd_config": "X11Forwarding yes\n"}))
    assert verdict.etat == OK, verdict.releve
    assert "sshd -T" in verdict.releve, "le relevé doit nommer la source qui a parlé"


def test_X11_ferme_ou_absent_est_OK():
    # Absent du relevé : le défaut d'OpenSSH est « yes », mais le produit ne
    # conclut que sur ce qu'il LIT — deviner ferait signaler des Forges saines.
    for contenu in ("X11Forwarding no\n", "PermitRootLogin no\n"):
        verdict = preflight.x11_sans_usage(hote(fichiers={"/etc/ssh/sshd_config": contenu}))
        assert verdict.etat == OK, contenu


def test_le_fichier_sert_de_REPLI_quand_sshd_ne_repond_pas():
    """@verifies docs/BACKLOG.md#SPK-72

    Un hôte sans `sshd` invocable — ou un préflight lancé sans les droits — ne
    doit pas perdre le contrôle : il retombe sur le fichier, et le DIT.
    """
    verdict = preflight.x11_sans_usage(
        hote(fichiers={"/etc/ssh/sshd_config": "X11Forwarding yes\n"}))
    assert verdict.etat == preflight.AVERTISSEMENT
    assert "repli" in verdict.releve, "le relevé doit avouer qu'il n'a pas lu l'effectif"


def test_la_DERNIERE_valeur_lue_fait_foi_EN_REPLI():
    # `sshd` retient la PREMIÈRE ; le repli retient la dernière, ce qui est plus
    # SÉVÈRE et donc plus sûr : il signale un fichier ambigu au lieu de le
    # déclarer sain. Écrit ici pour que l'écart soit vu, pas découvert.
    verdict = preflight.x11_sans_usage(
        hote(fichiers={"/etc/ssh/sshd_config": "X11Forwarding no\nX11Forwarding yes\n"}))
    assert verdict.etat == preflight.AVERTISSEMENT


def test_aucune_source_lisible_ne_conclut_a_rien():
    verdict = preflight.x11_sans_usage(hote())
    assert verdict.etat == INCONNU
    assert not verdict.bloquant


def test_un_avertissement_est_COMPTE_a_part_dans_le_rendu():
    """§14.6 appliqué au texte : « signalé » n'est ni « bloquant » ni « non
    mesuré », et les confondre ferait chercher une panne ou l'ignorer."""
    texte = preflight.rendu_texte([
        preflight.Verdict("SSH-X11", "t", preflight.AVERTISSEMENT, "r", "m"),
    ])
    assert "1 signalé(s)" in texte
    assert "0 bloquant(s)" in texte


# --- l'entrée fantôme au registre (SPK-36, docs/CONTINGENCE.md §4) -----------

def _declare(nom, cellule, cpu=1.0, memoire=2147483648):
    return {"name": nom, "incus_name": cellule, "state": "error",
            "cpu_reservation": cpu, "memory_reservation_bytes": memoire}


def test_une_cellule_declaree_mais_ABSENTE_est_signalee_avec_son_cout():
    """@verifies docs/BACKLOG.md#SPK-36 · docs/CONTINGENCE.md §4.2, §4.4

    MESURÉ sur la Forge de validation : une ligne fantôme y consommait 1,0 CPU
    et 2 Gio, et faisait passer le poids de `spark.slice` de **43 à 180** —
    quatre fois trop. La Forge est restée ainsi deux jours en rendant
    « 0 bloquant » : l'écart joue en faveur des Sparks vivants, donc personne ne
    s'en plaint, donc personne ne le voit.

    Le chiffre fait partie du signal : sans lui, on ne sait pas s'il faut agir
    aujourd'hui ou la semaine prochaine.
    """
    v = preflight.registre_sans_fantome(hote(
        commandes={"incus list --format csv -c n": "helo\n"},
        declarations=lambda: [_declare("helo", "helo", 0.5, 1),
                              _declare("mesure-cpu", "mesure-cpu", 1.0, 2147483648)]))
    assert v.code == "REG-FANTOME"
    assert v.etat == preflight.ECHEC
    assert "mesure-cpu" in v.releve
    assert "helo" not in v.releve, "un Spark dont la cellule VIT n'est pas un fantôme"
    assert "1 CPU" in v.releve and "2147483648" in v.releve, "le coût est CHIFFRÉ"
    assert v.remede, "le contrôle dit quoi faire"


def test_un_Spark_SANS_cellule_declaree_n_est_PAS_un_fantome():
    """§4.4 : un Spark « pending », jamais appliqué, n'a jamais prétendu avoir de
    cellule. Le confondre avec un fantôme ferait crier au défaut sur le
    déroulement NORMAL d'une création — et le contrôle deviendrait du bruit."""
    # Le lecteur du registre ne rend que les lignes portant `incus_name` : un
    # Spark sans cellule n'arrive donc jamais jusqu'ici. La preuve garde ce
    # contrat côté contrôle.
    v = preflight.registre_sans_fantome(hote(
        commandes={"incus list --format csv -c n": ""},
        declarations=lambda: []))
    assert v.etat == preflight.OK


def test_un_registre_ILLISIBLE_rend_non_mesure_et_non_fautif():
    """§31.2 : « pas mesuré » n'est pas « mesuré fautif ». Conclure sur une
    absence de réponse ferait signaler comme fantômes tous les Sparks d'une
    Forge dont on n'a simplement pas pu lire l'état — et l'exploitant
    supprimerait des Sparks bien vivants."""
    v = preflight.registre_sans_fantome(hote(
        commandes={"incus list --format csv -c n": "helo\n"},
        declarations=lambda: None))
    assert v.etat == preflight.INCONNU
    assert "illisible" in v.releve


def test_INCUS_injoignable_rend_non_mesure_aussi():
    """Même raison, symétrique : sans la liste des cellules vivantes, toute
    déclaration paraîtrait fantôme."""
    v = preflight.registre_sans_fantome(hote(
        commandes={},
        declarations=lambda: [_declare("helo", "helo")]))
    assert v.etat == preflight.INCONNU
    assert "injoignable" in v.releve


# --- SPK-84 · un dpkg incoherent est une panne du produit (§50.7.2) --------
#
# @verifies docs/BACKLOG.md#SPK-84 · docs/DAT.md §50.7.2, §31.2 (« pas mesuré »
#           n'est pas « mesuré sain »), §31.3 (un contrôle ne répare rien)


def _dpkg(sortie):
    return Hote(executer=lambda args: sortie, lire=lambda chemin: None)


def test_un_paquet_en_defaut_BLOQUE_car_plus_aucune_installation_n_aboutit():
    """Mesuré le 2026-09-02 : `grub-pc` en `iF` sur un `/boot` en RAID. Ni
    l'amorce d'une Forge ni l'amorçage d'un Spark ne peuvent plus installer, et
    le message désignait à chaque fois le paquet demandé, jamais le bloquant."""
    verdict = preflight.paquets_coherents(
        _dpkg("ii  bash\niF  grub-pc\niU  grub2\n"))
    assert verdict.etat == ECHEC
    assert verdict.bloquant
    assert "grub-pc" in verdict.releve and "grub2" in verdict.releve
    # Le remède RENVOIE au runbook : la commande dépend de ce qui est cassé, et
    # un contrôle ne répare rien (§31.3).
    assert "C.5" in verdict.remede
    assert "dpkg --configure -a" in verdict.remede


def test_les_paquets_RETIRES_ne_font_pas_crier_au_loup():
    """`rc` est l'état normal d'un paquet désinstallé dont la configuration
    reste. Toute Forge en porte : les signaler rendrait le contrôle inutile."""
    verdict = preflight.paquets_coherents(
        _dpkg("ii  bash\nrc  cryptsetup\nrc  dracut\nrc  tiny-initramfs\n"))
    assert verdict.etat == OK
    assert "aucun paquet en défaut" in verdict.releve


def test_un_dpkg_ILLISIBLE_est_inconnu_et_jamais_sain():
    """§31.2 : conclure « sain » d'une absence de réponse ferait déclarer prête
    une Forge sur laquelle rien ne s'installera."""
    verdict = preflight.paquets_coherents(_dpkg(None))
    assert verdict.etat == INCONNU
    assert verdict.etat != OK
    assert not verdict.bloquant


def test_la_liste_des_paquets_casses_est_BORNEE():
    """Un relevé qui déborde l'écran ne se lit pas. On en montre six, et on dit
    combien restent — taire le reste ferait croire à un défaut plus petit."""
    sortie = "".join(f"iF  paquet-{n}\n" for n in range(10))
    verdict = preflight.paquets_coherents(_dpkg(sortie))
    assert verdict.etat == ECHEC
    assert "(+4)" in verdict.releve


def test_le_controle_figure_dans_la_serie():
    """Un contrôle qui n'est pas dans CONTROLES ne s'exécute jamais."""
    assert preflight.paquets_coherents in preflight.CONTROLES


# --- NET-ISOLATION (SPK-109) --------------------------------------------------

NFT_AVEC_FORWARD = NFT_SPARK_FILTER_FORGE.replace("tcp dport 53 accept",
                                                  "tcp dport { 53, 80, 443 } accept") + """\
table inet spark_filter {
\tchain forward {
\t\ttype filter hook forward priority filter + 10; policy accept;
\t\tct state established,related accept
\t\tiifname "sparkbr0" oifname "sparkbr0" drop
\t\tiifname "spn*" drop
\t\toifname "spn*" drop
\t}
}
"""


def _hote_isolation(cellules: dict[str, dict[str, str]], table: str | None = NFT_AVEC_FORWARD):
    commandes = {"incus list --format csv -c n": "\n".join(cellules) + "\n"}
    for nom, cles in cellules.items():
        for cle, valeur in cles.items():
            commandes[f"incus config device get {nom} eth0 {cle}"] = valeur
    if table is not None:
        commandes["nft list table inet spark_filter"] = table
    return hote(commandes)


ISOLEE = {"security.port_isolation": "true", "security.ipv4_filtering": "true"}


def test_un_parc_isole_avec_son_verrou_est_OK():
    """@verifies docs/BACKLOG.md#SPK-109 · docs/DAT.md §57.4"""
    verdict = preflight.isolation_des_sparks(_hote_isolation({"a": ISOLEE, "b": ISOLEE}))
    assert verdict.etat == OK
    assert "2 cellule(s)" in verdict.releve


def test_une_cellule_non_isolee_est_SIGNALEE_et_nommee():
    """§57.3 : une Forge à moitié migrée se lit comme telle — un avertissement,
    pas un échec, et le remède est le geste du produit (OP-22)."""
    verdict = preflight.isolation_des_sparks(_hote_isolation({
        "a": ISOLEE, "b": {"security.port_isolation": "true", "security.ipv4_filtering": ""}}))
    assert verdict.etat == AVERTISSEMENT
    assert not verdict.bloquant
    assert "b" in verdict.releve and "a" not in verdict.releve.split(":")[-1].replace("b", "")
    assert "OP-22" in verdict.remede


def test_le_verrou_forward_absent_est_SIGNALE_meme_si_les_cellules_sont_isolees():
    verdict = preflight.isolation_des_sparks(
        _hote_isolation({"a": ISOLEE}, table=NFT_SPARK_FILTER_FORGE))
    assert verdict.etat == AVERTISSEMENT
    assert "forward" in verdict.releve


def test_les_verrous_des_reseaux_prives_manquants_sont_SIGNALES():
    """@verifies docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.3 : une table de
    SPK-109 sans les lignes spn* laisse un réseau privé mener quelque part."""
    sans_prive = NFT_AVEC_FORWARD.replace('\t\tiifname "spn*" drop\n\t\toifname "spn*" drop\n', "")
    verdict = preflight.isolation_des_sparks(_hote_isolation({"a": ISOLEE}, table=sans_prive))
    assert verdict.etat == AVERTISSEMENT
    assert "forward" in verdict.releve


def test_incus_injoignable_ne_conclut_a_rien_sur_l_isolation():
    verdict = preflight.isolation_des_sparks(hote())
    assert verdict.etat == INCONNU


def test_nft_illisible_rend_INCONNU_avec_le_compte_des_cellules():
    verdict = preflight.isolation_des_sparks(_hote_isolation({"a": ISOLEE}, table=None))
    assert verdict.etat == INCONNU
    assert "1 cellule(s) isolée(s) sur 1" in verdict.releve


# --- SPK-193 · §78.11 : la sortie de chaque Spark ---------------------------------
#
# @verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 bis (un Spark non filtré est
#           SIGNALÉ et nommé, jamais bloquant), §78.6 (le socle et le défaut
#           `reject` lus sur l'`eth0`), §78.11 · docs/PROD_MIGRATIONS.md#OP-63

FILTREE = {"security.acls": "spark-socle,spark-sortie-abc", "security.acls.default.egress.action": "reject"}


def _hote_sortie(cellules: dict[str, dict[str, str]], socle: str | None = "name: spark-socle"):
    commandes = {"incus list --format csv -c n": "\n".join(cellules) + "\n"}
    for nom, cles in cellules.items():
        for cle, valeur in cles.items():
            commandes[f"incus config device get {nom} eth0 {cle}"] = valeur
    if socle is not None:
        commandes["incus network acl show spark-socle"] = socle
    return hote(commandes)


def test_NET_SORTIE_un_parc_filtre_est_OK():
    verdict = preflight.sortie_des_sparks(_hote_sortie({"a": FILTREE, "b": FILTREE}))
    assert verdict.etat == OK and "2 cellule(s)" in verdict.releve


def test_NET_SORTIE_un_spark_non_filtre_est_SIGNALE_et_nomme_sans_bloquer():
    """§78.5 bis : la Forge n'est pas moins sûre qu'hier ; le remède est le geste du produit, après le relevé."""
    verdict = preflight.sortie_des_sparks(_hote_sortie({"a": FILTREE, "ancien": {}}, socle="name: spark-socle"))
    assert verdict.etat == AVERTISSEMENT and not verdict.bloquant
    assert verdict.releve.endswith("sortie libre : ancien")
    assert "Filtrer la sortie" in verdict.remede and "OP-63" in verdict.remede


def test_NET_SORTIE_un_defaut_qui_n_est_pas_reject_ne_filtre_rien():
    verdict = preflight.sortie_des_sparks(_hote_sortie({
        "a": {**FILTREE, "security.acls.default.egress.action": "allow"}}))
    assert verdict.etat == AVERTISSEMENT and "sortie libre : a" in verdict.releve


def test_NET_SORTIE_une_forge_d_avant_la_sortie_est_signalee_pas_en_echec():
    verdict = preflight.sortie_des_sparks(_hote_sortie({"a": {}, "b": {}}, socle=None))
    assert verdict.etat == AVERTISSEMENT and "0 cellule(s) filtrée(s) sur 2" in verdict.releve


def test_NET_SORTIE_des_cellules_qui_nomment_un_socle_absent_sont_en_ECHEC():
    verdict = preflight.sortie_des_sparks(_hote_sortie({"a": FILTREE}, socle=None))
    assert verdict.etat == ECHEC and "absente" in verdict.releve


def test_NET_SORTIE_incus_injoignable_ne_conclut_a_rien():
    assert preflight.sortie_des_sparks(hote()).etat == INCONNU


def test_NET_SORTIE_est_dans_la_liste_des_controles():
    assert preflight.sortie_des_sparks in preflight.CONTROLES


# --- SPK-129 · §51.5 : ce qui fait reprendre l'ingress -------------------------

def _unites(fichier, api, actif):
    base = "systemctl show -p {} --value {}"
    return {base.format("UnitFileState", "caddy.service"): fichier,
            base.format("UnitFileState", "caddy-api.service"): api,
            base.format("ActiveState", "caddy-api.service"): actif}


def test_ING_UNITE_denonce_la_forge_du_14_septembre():
    """@verifies docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5 (décision 4)

    `ING-CADDY` était vert ce jour-là : l'API répondait. Ce qui manquait, c'est
    l'unité qui fait repartir Caddy de sa configuration."""
    verdict = preflight.caddy_porte_par_son_api(hote(_unites("enabled", "disabled", "inactive")))
    assert verdict.etat == ECHEC
    assert "caddy.service : enabled" in verdict.releve
    assert "runbook A.2" in verdict.remede


def test_ING_UNITE_vert_sur_une_forge_alignee():
    verdict = preflight.caddy_porte_par_son_api(hote(_unites("masked", "enabled", "active")))
    assert verdict.etat == OK, verdict.releve


def test_ING_UNITE_ne_conclut_rien_sans_systemd_lisible():
    assert preflight.caddy_porte_par_son_api(hote()).etat == preflight.INCONNU


CONFIG = {"apps": {"http": {"servers": {"spark": {
    "listen": [":80", ":443"], "protocols": ["h1", "h2"],
    "routes": [{"match": [{"host": ["crm.example.com"]}], "handle": []}]}}}}}
CURL = "curl -s --max-time 5 http://127.0.0.1:2019/config/"


def test_ING_CONCORDE_vert_quand_caddy_sert_le_registre():
    """@verifies docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5, §18.5"""
    verdict = preflight.caddy_sert_le_registre(
        hote({CURL: json.dumps(CONFIG)}, attendue=lambda: CONFIG))
    assert verdict.etat == OK and "1 domaine" in verdict.releve


def test_ING_CONCORDE_nomme_les_routes_perdues_apres_un_redemarrage():
    """Le 2026-09-14 : Caddy servait le `Caddyfile`, aucune route du registre."""
    caddyfile = {"apps": {"http": {"servers": {"srv0": {"listen": [":80"], "routes": []}}}}}
    verdict = preflight.caddy_sert_le_registre(
        hote({CURL: json.dumps(caddyfile)}, attendue=lambda: CONFIG))
    assert verdict.etat == ECHEC
    assert "absents de Caddy : crm.example.com" in verdict.releve
    assert "reconcile" in verdict.remede


def test_ING_CONCORDE_voit_une_forme_perimee_aux_memes_domaines():
    """Une build nouvelle qui n'a pas encore réconcilié : mêmes noms, autre forme."""
    perimee = json.loads(json.dumps(CONFIG))
    del perimee["apps"]["http"]["servers"]["spark"]["protocols"]
    verdict = preflight.caddy_sert_le_registre(
        hote({CURL: json.dumps(perimee)}, attendue=lambda: CONFIG))
    assert verdict.etat == ECHEC and "forme différente" in verdict.releve


def test_ING_CONCORDE_ne_conclut_rien_sans_registre_ou_sans_caddy():
    assert preflight.caddy_sert_le_registre(hote()).etat == preflight.INCONNU
    assert preflight.caddy_sert_le_registre(
        hote(attendue=lambda: CONFIG)).etat == preflight.INCONNU


# --- l'état du miroir (SPK-169) ---------------------------------------------
#
# @verifies docs/BACKLOG.md#SPK-169 · docs/DAT.md §70.1 (STO-MIROIR, SYS-RAID :
#           un miroir dégradé est signalé, un pool hors service est un échec) ·
#           §8.5 (la promesse du miroir) · §31.2 (inconnu n'est pas fautif)

#: Relevé RÉEL de `sudo zpool status spark` sur `spark-010`, le 2026-11-18, après
#: la montée en 26.04 : sain, et ZFS signale des fonctionnalités à activer.
ZPOOL_SAIN_REEL = """\
  pool: spark
 state: ONLINE
status: Some supported and requested features are not enabled on the pool.
\tThe pool can still be used, but some features are unavailable.
action: Enable all features using 'zpool upgrade'. Once this is done,
\tthe pool may no longer be accessible by software that does not support
\tthe features. See zpool-features(7) for details.
config:

\tNAME        STATE     READ WRITE CKSUM
\tspark       ONLINE       0     0     0
\t  mirror-0  ONLINE       0     0     0
\t    sda5    ONLINE       0     0     0
\t    sdb5    ONLINE       0     0     0

errors: No known data errors"""

#: Relevé RÉEL de `sudo zpool status spark` sur `spark-experiment`, le 2026-11-18 :
#: `sdb5` FAULTED, 6 erreurs de lecture et 283 d'écriture. C'est ce pool que le
#: préflight disait vert, 17 sur 17.
ZPOOL_DEGRADE = """\
  pool: spark
 state: DEGRADED
status: One or more devices are faulted in response to persistent errors.
\tSufficient replicas exist for the pool to continue functioning in a
\tdegraded state.
action: Replace the faulted device, or use 'zpool clear' to mark the device
\trepaired.
  scan: scrub repaired 0B in 00:01:22 with 0 errors on Sun Oct 11 00:25:24 2026
config:

\tNAME        STATE     READ WRITE CKSUM
\tspark       DEGRADED     0     0     0
\t  mirror-0  DEGRADED     0     0     0
\t    sda5    ONLINE       0     0     0
\t    sdb5    FAULTED      6   283     0  too many errors

errors: No known data errors"""

ZPOOL_SANS_REDONDANCE = """\
  pool: spark
 state: ONLINE
config:

\tNAME        STATE     READ WRITE CKSUM
\tspark       ONLINE       0     0     0
\t  sda5      ONLINE       0     0     0
\tcache
\t  sdc1      ONLINE       0     0     0

errors: No known data errors"""

ZPOOL_SUSPENDU = ZPOOL_DEGRADE.replace(" state: DEGRADED", " state: SUSPENDED")

INCUS_SPARK = "driver: zfs\nconfig:\n  source: spark\n  zfs.pool_name: spark\n"


def _hote_miroir(statut: str | None, incus: str | None = INCUS_SPARK) -> Hote:
    return hote({"incus storage show spark": incus, "zpool status spark": statut})


def test_STO_MIROIR_un_miroir_sain_est_VERT_et_nomme_ses_membres():
    verdict = preflight.miroir_du_pool(_hote_miroir(ZPOOL_SAIN_REEL))
    assert verdict.code == "STO-MIROIR"
    assert verdict.etat == OK, verdict
    assert "mirror-0" in verdict.releve
    assert "sda5" in verdict.releve and "sdb5" in verdict.releve


def test_STO_MIROIR_un_miroir_DEGRADE_est_SIGNALE_avec_le_membre_en_cause():
    """Le défaut du 2026-11-18 : ce pool rendait un préflight à 17 sur 17."""
    verdict = preflight.miroir_du_pool(_hote_miroir(ZPOOL_DEGRADE))
    assert verdict.etat == AVERTISSEMENT, verdict
    assert not verdict.bloquant, "la Forge dégradée sert : sa reprise reste possible"
    assert "DEGRADED" in verdict.releve
    assert "sdb5 FAULTED" in verdict.releve
    assert "6" in verdict.releve and "283" in verdict.releve
    # Le remède nomme le geste ET le risque.
    assert "zpool replace" in verdict.remede
    assert "prochaine panne" in verdict.remede


def test_STO_MIROIR_un_pool_sans_redondance_est_SIGNALE():
    verdict = preflight.miroir_du_pool(_hote_miroir(ZPOOL_SANS_REDONDANCE))
    assert verdict.etat == AVERTISSEMENT
    assert "aucune redondance" in verdict.releve and "sda5" in verdict.releve
    # Le cache n'est pas un vdev de données : il ne doit pas être nommé comme tel.
    assert "sdc1" not in verdict.releve


def test_STO_MIROIR_un_pool_HORS_SERVICE_est_un_echec():
    verdict = preflight.miroir_du_pool(_hote_miroir(ZPOOL_SUSPENDU))
    assert verdict.etat == ECHEC and "SUSPENDED" in verdict.releve


def test_STO_MIROIR_illisible_est_INCONNU_pas_fautif():
    assert preflight.miroir_du_pool(_hote_miroir(None)).etat == INCONNU


def test_STO_MIROIR_lit_le_zpool_que_le_pool_Incus_designe():
    """Le pool Incus et le zpool sont deux objets (§50.3) : un pool « spark »
    adopté depuis un zpool « tank » se lit dans « tank »."""
    incus = "driver: zfs\nconfig:\n  source: tank\n  zfs.pool_name: tank\n"
    vu = hote({"incus storage show spark": incus, "zpool status tank": ZPOOL_SAIN_REEL})
    assert preflight.miroir_du_pool(vu).etat == OK


MDSTAT_SAIN_REEL = """\
Personalities : [raid0] [raid1] [raid4] [raid5] [raid6] [raid10] [linear] 
md1 : active raid1 sdb4[1] sda4[0]
      209583104 blocks super 1.2 [2/2] [UU]
      bitmap: 1/2 pages [4KB], 65536KB chunk

md0 : active raid1 sdb3[1] sda3[0]
      523264 blocks super 1.2 [2/2] [UU]
      
unused devices: <none>"""

#: Relevé RÉEL de `/proc/mdstat` sur `spark-experiment`, le 2026-11-18 : `sdb3` et
#: `sdb4` sortis de `md0` et `md1`.
MDSTAT_DEGRADE = """\
Personalities : [raid0] [raid1] [raid4] [raid5] [raid6] [raid10] [linear] 
md0 : active raid1 sdb3[1](F) sda3[0]
      523264 blocks super 1.2 [2/1] [U_]
      
md1 : active raid1 sdb4[1](F) sda4[0]
      209583104 blocks super 1.2 [2/1] [U_]
      bitmap: 2/2 pages [8KB], 65536KB chunk

unused devices: <none>"""


def test_SYS_RAID_deux_md_sains_sont_VERTS():
    verdict = preflight.raid_logiciel(hote(fichiers={"/proc/mdstat": MDSTAT_SAIN_REEL}))
    assert verdict.code == "SYS-RAID" and verdict.etat == OK
    assert "md0" in verdict.releve and "md1" in verdict.releve


def test_SYS_RAID_un_md_degrade_est_SIGNALE_avec_ses_membres_sortis():
    verdict = preflight.raid_logiciel(hote(fichiers={"/proc/mdstat": MDSTAT_DEGRADE}))
    assert verdict.etat == AVERTISSEMENT, verdict
    assert "md1 [2/1]" in verdict.releve and "sdb4 sorti" in verdict.releve
    assert "md0 [2/1]" in verdict.releve and "sdb3 sorti" in verdict.releve
    assert "mdadm" in verdict.remede


def test_SYS_RAID_sans_RAID_logiciel_n_est_pas_une_faute():
    """Un VPS n'a pas de RAID logiciel : ce n'est pas une Forge en panne."""
    for fichiers in ({}, {"/proc/mdstat": "Personalities : \nunused devices: <none>"}):
        verdict = preflight.raid_logiciel(hote(fichiers=fichiers))
        assert verdict.etat == OK and "aucun RAID logiciel" in verdict.releve


# --- SPK-198 · §79.3 : les analyses de sécurité -----------------------------

MINUTEURS_ACTIFS = ("Id=spark-analyse-rapide.timer\nActiveState=active\n\n"
                    "Id=spark-analyse-complete.timer\nActiveState=active")
MINUTEURS_CMD = ("systemctl show spark-analyse-rapide.timer spark-analyse-complete.timer "
                 "-p Id -p ActiveState")
OUTILS = {"clamscan", "freshclam", "chkrootkit", "debsums"}


def test_les_outils_d_analyse_absents_sont_nommes_sans_bloquer():
    assert preflight.outils_d_analyse(hote(binaires=OUTILS)).etat == OK
    verdict = preflight.outils_d_analyse(hote(binaires={"debsums"}))
    assert verdict.etat == AVERTISSEMENT and not verdict.bloquant
    assert verdict.releve == "absents : clamscan, freshclam, chkrootkit"
    assert "spark-amorce.sh" in verdict.remede and "OP-64" in verdict.remede


def test_un_minuteur_inactif_est_nomme():
    assert preflight.minuteurs_d_analyse(
        hote({MINUTEURS_CMD: MINUTEURS_ACTIFS})).etat == OK
    verdict = preflight.minuteurs_d_analyse(
        hote({MINUTEURS_CMD: MINUTEURS_ACTIFS.replace("active\n\n", "inactive\n\n")}))
    assert verdict.etat == AVERTISSEMENT
    assert verdict.releve == "inactifs : spark-analyse-rapide.timer"
    assert preflight.minuteurs_d_analyse(hote()).etat == INCONNU


def test_des_signatures_de_plus_de_trois_jours_sont_signalees():
    maintenant = 1_796_600_000
    fraiche = {"stat -c %Y /var/lib/clamav/daily.cvd": str(maintenant - 86400)}
    assert preflight.signatures_d_analyse(hote(fraiche, binaires=OUTILS),
                                          maintenant).etat == OK
    vieille = {"stat -c %Y /var/lib/clamav/daily.cld": str(maintenant - 4 * 86400)}
    verdict = preflight.signatures_d_analyse(hote(vieille, binaires=OUTILS), maintenant)
    assert verdict.etat == AVERTISSEMENT and "4.0 jour(s)" in verdict.releve
    assert "clamav-freshclam" in verdict.remede
    assert preflight.signatures_d_analyse(hote(binaires=OUTILS), maintenant).etat == AVERTISSEMENT
    # Sans ClamAV, rien à mesurer : SEC-ANALYSE-OUTILS le dit déjà.
    assert preflight.signatures_d_analyse(hote(vieille), maintenant).etat == INCONNU
