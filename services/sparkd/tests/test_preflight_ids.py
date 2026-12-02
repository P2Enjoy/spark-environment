"""@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (le préflight : les outils posés, les deux services actifs, des règles de moins de 3 jours),
           §80.13 (M5), §80.14 (décisions 4 et 6 : le videur n'est pas contrôlé ici, une Forge déjà enrôlée est DITE) · CLAUDE.md §11

Les quatre contrôles de la détection d'intrusions, avec des relevés injectés (le même `hote` que `test_preflight.py`).
"""

from __future__ import annotations

from test_preflight import hote

from sparkd import ids, preflight
from sparkd.preflight import AVERTISSEMENT, INCONNU, OK

TOUS = set(ids.BINAIRES)
SERVICES_CMD = "systemctl show suricata.service crowdsec.service -p Id -p ActiveState"
ACTIFS = "Id=suricata.service\nActiveState=active\n\nId=crowdsec.service\nActiveState=active\n"
CREDENTIALS = "/etc/crowdsec/online_api_credentials.yaml"
LOCALE = "/etc/crowdsec/config.yaml.local"
REGLES = "/" + ids.REGLES


# --- les outils -------------------------------------------------------------------------------------------------------------------


def test_les_outils_de_detection_absents_sont_nommes_sans_bloquer():
    assert preflight.outils_ids(hote(binaires=TOUS)).etat == OK
    verdict = preflight.outils_ids(hote(binaires={"suricata"}))
    assert verdict.etat == AVERTISSEMENT and not verdict.bloquant
    assert verdict.releve == "absents : suricata-update, cscli, crowdsec-firewall-bouncer"
    assert "spark-amorce.sh" in verdict.remede and "OP-66" in verdict.remede


# --- les services -----------------------------------------------------------------------------------------------------------------


def test_les_deux_services_actifs_sont_ok_et_un_inactif_est_nomme():
    assert preflight.services_ids(hote({SERVICES_CMD: ACTIFS}, binaires=TOUS)).etat == OK
    verdict = preflight.services_ids(hote({SERVICES_CMD: ACTIFS.replace("Id=suricata.service\nActiveState=active", "Id=suricata.service\nActiveState=failed")},
                                          binaires=TOUS))
    assert verdict.etat == AVERTISSEMENT and verdict.releve == "inactifs : suricata (failed)"
    assert "journalctl -u suricata" in verdict.remede


def test_le_videur_n_est_pas_controle_par_ce_lot():
    """§80.14, décision 4 : il n'est ni activé ni exigé avant la liste blanche (SPK-206)."""
    for verdict in preflight.verifier(hote({SERVICES_CMD: ACTIFS}, binaires=TOUS)):
        assert "videur" not in verdict.titre.lower() or verdict.code == "SEC-IDS-OUTILS"


def test_des_services_non_installes_ne_sont_pas_mesures():
    assert preflight.services_ids(hote({SERVICES_CMD: ACTIFS}, binaires=set())).etat == INCONNU
    assert preflight.services_ids(hote(binaires=TOUS)).etat == INCONNU, "systemctl illisible"


# --- les règles -------------------------------------------------------------------------------------------------------------------


def test_des_regles_de_plus_de_trois_jours_sont_signalees():
    maintenant = 1_796_600_000
    assert preflight.regles_ids(hote({f"stat -c %Y {REGLES}": str(maintenant - 86400)}, binaires=TOUS), maintenant).etat == OK
    verdict = preflight.regles_ids(hote({f"stat -c %Y {REGLES}": str(maintenant - 4 * 86400)}, binaires=TOUS), maintenant)
    assert verdict.etat == AVERTISSEMENT and "4.0 jour(s)" in verdict.releve
    assert "spark-ids-maj" in verdict.remede
    # Aucun fichier de règles : Suricata ne démarre pas (M2).
    assert preflight.regles_ids(hote(binaires=TOUS), maintenant).etat == AVERTISSEMENT
    assert preflight.regles_ids(hote(binaires=set()), maintenant).etat == INCONNU


# --- le partage : aucun contact avec le service central sans opt-in ---------------------------------------------------------------


def test_une_forge_non_enrolee_ne_contacte_pas_le_service_central():
    verdict = preflight.partage_ids(hote(fichiers={CREDENTIALS: ""}, binaires=TOUS))
    assert verdict.etat == OK and "non enrôlée" in verdict.releve
    assert preflight.partage_ids(hote(fichiers={CREDENTIALS: "  \n"}, binaires=TOUS)).etat == OK


def test_une_forge_deja_enrolee_est_dite_et_le_partage_actif_est_nomme():
    """§80.14, décision 6 : le produit ne désenrôle pas ; il dit."""
    identifiants = "url: https://api.crowdsec.net/\nlogin: x\npassword: y\n"
    coupe = preflight.partage_ids(hote(fichiers={CREDENTIALS: identifiants, LOCALE: ids.CONFIG_LOCALE_CROWDSEC}, binaires=TOUS))
    assert coupe.etat == AVERTISSEMENT and "enrôlée" in coupe.releve and "partage coupé" in coupe.releve
    ouvert = preflight.partage_ids(hote(fichiers={CREDENTIALS: identifiants}, binaires=TOUS))
    assert ouvert.etat == AVERTISSEMENT and "PARTAGE ACTIF" in ouvert.releve
    assert "config.yaml.local" in ouvert.remede
    # Jamais une valeur d'identifiant dans un relevé : ni login, ni mot de passe.
    for verdict in (coupe, ouvert):
        assert "login" not in verdict.releve and "password" not in verdict.releve and "api.crowdsec.net" not in verdict.releve


def test_le_partage_non_mesure_est_dit_sans_conclure():
    assert preflight.partage_ids(hote(binaires=TOUS)).etat == INCONNU, "identifiants illisibles"
    assert preflight.partage_ids(hote(fichiers={CREDENTIALS: ""}, binaires=set())).etat == INCONNU, "CrowdSec absent"


def test_les_quatre_controles_sont_dans_la_serie_et_aucun_ne_bloque_une_forge_sans_detection():
    codes = {v.code for v in preflight.verifier(hote())}
    assert {"SEC-IDS-OUTILS", "SEC-IDS-SERVICES", "SEC-IDS-REGLES", "SEC-IDS-PARTAGE"} <= codes
    assert not [v for v in preflight.verifier(hote()) if v.code.startswith("SEC-IDS") and v.bloquant]
