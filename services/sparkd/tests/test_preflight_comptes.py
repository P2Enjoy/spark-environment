"""@verifies docs/BACKLOG.md#SPK-119 · docs/DAT.md §46.8 (un compte par usage : les noms, la
           configuration de chacun, le contrôle SSH-COMPTES et ses quatre issues), §46.7.2 (le secours
           ne peut pas porter de permitopen), §31.2 (ne pas mesurer n'est pas mesurer fautif)

Ce que ces preuves tiennent, sans `sshd` : le contrôle lit la configuration EFFECTIVE de chaque compte,
nomme chaque écart « attendu X, effectif Y », ne conclut pas sur un silence, et le fragment que produit
`scripts/comptes-forge.sh` dit exactement ce que le contrôle attend. Que `sshd` applique vraiment ce
fragment — par compte, sur Ubuntu 26.04 — est le banc `scripts/mesures-spk119.sh`.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import pytest

from sparkd import preflight
from sparkd.preflight import AVERTISSEMENT, ECHEC, INCONNU, OK, Hote

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "comptes-forge.sh"


def commande(compte: str) -> str:
    return f"sshd -T -C user={compte},host=localhost,addr=127.0.0.1"


def sshd_t(attendu: dict[str, str], **ecarts: str) -> str:
    """Ce que `sshd -T` rend pour un compte : la configuration générale, les mots du compte par-dessus."""
    general = {"port": "22", "permitrootlogin": "prohibit-password", "maxsessions": "10"}
    mots = {**general, **attendu, **ecarts}
    return "\n".join(f"{mot} {valeur}" for mot, valeur in mots.items()) + "\n"


def passwd(*comptes: str) -> str:
    base = "root:x:0:0:root:/root:/bin/bash\nubuntu:x:1000:1000::/home/ubuntu:/bin/bash\n"
    return base + "".join(f"{c}:x:99{i}:99{i}::/home/{c}:/usr/sbin/nologin\n" for i, c in enumerate(comptes))


def hote(comptes=(), sorties=None, passwd_lisible=True):
    commandes = {commande(c): sshd_t(a) for c, a in sorties.items()} if sorties else {}
    fichiers = {"/etc/passwd": passwd(*comptes)} if passwd_lisible else {}
    return Hote(executer=lambda c: commandes.get(" ".join(c)), lire=lambda p: fichiers.get(p),
                presence=lambda b: True, declarations=lambda: [], configuration_attendue=lambda: None)


REBOND, SECOURS = preflight.COMPTE_REBOND, preflight.COMPTE_SECOURS


def test_aucun_compte_n_est_pas_un_echec_tant_que_le_lot_7_n_est_pas_deploye():
    v = preflight.comptes_par_usage(hote())
    assert v.code == "SSH-COMPTES" and v.etat == OK
    assert "pas posé" in v.releve and REBOND in v.releve and SECOURS in v.releve


def test_deux_comptes_conformes_sont_ok_et_le_releve_les_nomme():
    v = preflight.comptes_par_usage(hote(
        (REBOND, SECOURS), {REBOND: preflight.ATTENDU_REBOND, SECOURS: preflight.ATTENDU_SECOURS}))
    assert v.etat == OK and REBOND in v.releve and SECOURS in v.releve


def test_un_seul_compte_present_n_est_verifie_que_pour_celui_la():
    v = preflight.comptes_par_usage(hote((REBOND,), {REBOND: preflight.ATTENDU_REBOND}))
    assert v.etat == OK
    assert f"{SECOURS} : absent" in v.releve


@pytest.mark.parametrize("mot,effectif", [
    ("allowstreamlocalforwarding", "yes"),   # la ceinture du §46.7.1 est tombée : Incus en root
    ("permitopen", "any"),                    # le filtrage des ports a disparu
    ("permittty", "yes"),
    ("forcecommand", "none"),
    ("allowtcpforwarding", "yes"),
])
def test_un_ecart_du_rebond_est_un_echec_qui_nomme_le_mot_l_attendu_et_l_effectif(mot, effectif):
    attendu = preflight.ATTENDU_REBOND
    assert attendu[mot] != effectif
    v = preflight.comptes_par_usage(hote((REBOND,), {REBOND: {**attendu, mot: effectif}}))
    assert v.etat == ECHEC and v.bloquant
    assert REBOND in v.releve
    assert f"{mot} : attendu {attendu[mot]}, effectif {effectif}" in v.releve
    assert "scripts/comptes-forge.sh" in v.remede


@pytest.mark.parametrize("mot,effectif", [
    ("permitopen", "none"),                   # ferme aussi la socket (mesuré, §46.8) : le secours serait inutile
    ("allowtcpforwarding", "no"),             # idem
    ("allowstreamlocalforwarding", "no"),
    ("permittty", "yes"),
])
def test_un_ecart_du_secours_est_un_echec_meme_quand_il_le_restreint_trop(mot, effectif):
    """Un secours trop fermé n'est pas plus sain : il ne joint plus `sparkd` le jour où il faut."""
    attendu = preflight.ATTENDU_SECOURS
    v = preflight.comptes_par_usage(hote((SECOURS,), {SECOURS: {**attendu, mot: effectif}}))
    assert v.etat == ECHEC and f"{mot} : attendu {attendu[mot]}, effectif {effectif}" in v.releve


def test_tous_les_ecarts_sont_nommes_pas_seulement_le_premier():
    v = preflight.comptes_par_usage(hote((REBOND,), {REBOND: {
        **preflight.ATTENDU_REBOND, "permittty": "yes", "allowagentforwarding": "yes"}}))
    assert "permittty" in v.releve and "allowagentforwarding" in v.releve


def test_un_compte_qui_derive_et_un_conforme_donnent_un_echec_qui_ne_nomme_que_le_premier():
    v = preflight.comptes_par_usage(hote((REBOND, SECOURS), {
        REBOND: {**preflight.ATTENDU_REBOND, "permittty": "yes"}, SECOURS: preflight.ATTENDU_SECOURS}))
    assert v.etat == ECHEC and f"{REBOND} : permittty" in v.releve and f"{SECOURS} : permit" not in v.releve


def test_sshd_muet_est_inconnu_pas_echec():
    """§31.2 : « pas pu mesurer » n'est pas « mesuré fautif » — un sshd -T sans droits ne fait pas échouer."""
    v = preflight.comptes_par_usage(hote((REBOND,), {}))
    assert v.etat == INCONNU and "sshd -T" in v.releve


def test_passwd_illisible_est_inconnu_pas_ok():
    v = preflight.comptes_par_usage(hote(passwd_lisible=False))
    assert v.etat == INCONNU and "/etc/passwd" in v.releve


def test_le_nom_d_un_compte_n_est_pas_reconnu_par_prefixe():
    """`spark-rebond-2` n'est pas `spark-rebond` : un compte voisin ne déclenche pas le contrôle."""
    v = preflight.comptes_par_usage(hote((REBOND + "-2",)))
    assert v.etat == OK and "pas posé" in v.releve


def test_le_controle_est_dans_la_serie_et_le_remede_ne_modifie_rien_lui_meme():
    assert preflight.comptes_par_usage in preflight.CONTROLES


# --- le fragment que produit le script dit ce que le contrôle attend -----------------------------


def produire(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["sh", str(SCRIPT), *args], capture_output=True, text=True, timeout=10)


def blocs(fragment: str) -> dict[str, dict[str, str]]:
    """`Match User <compte>` → {mot en minuscules: valeur}, depuis le texte du fragment."""
    rendu, courant = {}, None
    for ligne in fragment.splitlines():
        ligne = ligne.strip()
        if not ligne or ligne.startswith("#"):
            continue
        mots = ligne.split(None, 1)
        if mots[0].lower() == "match":
            courant = rendu.setdefault(mots[1].split()[1], {})
        elif courant is not None:
            courant[mots[0].lower()] = mots[1].strip()
    return rendu


def test_les_noms_par_defaut_du_script_sont_ceux_du_controle():
    fragment = produire().stdout
    assert set(blocs(fragment)) == {REBOND, SECOURS}


def test_le_fragment_dit_exactement_ce_que_le_controle_attend():
    """Deux descriptions du même compte finiraient par diverger : celle-ci les confronte."""
    b = blocs(produire().stdout)
    assert b[REBOND] == preflight.ATTENDU_REBOND
    # Le secours N'écrit PAS de `permitopen` : sshd -T rend alors `any`, que le contrôle attend.
    assert "permitopen" not in b[SECOURS], "un permitopen ferme la socket du secours (§46.7.2)"
    assert {**b[SECOURS], "permitopen": "any"} == preflight.ATTENDU_SECOURS


def test_le_script_ne_rend_que_du_texte_et_n_ecrit_nulle_part(tmp_path):
    avant = sorted(p.name for p in tmp_path.iterdir())
    r = subprocess.run(["sh", str(SCRIPT)], capture_output=True, text=True, cwd=tmp_path, timeout=10)
    assert r.returncode == 0 and sorted(p.name for p in tmp_path.iterdir()) == avant


def test_des_noms_choisis_par_arguments_nommes_se_retrouvent_dans_le_fragment():
    r = produire("--rebond", "rebond-demo", "--secours", "secours-demo")
    assert r.returncode == 0 and set(blocs(r.stdout)) == {"rebond-demo", "secours-demo"}


@pytest.mark.parametrize("args", [
    ["--rebond", "Root Admin"], ["--rebond", ""], ["--secours", "a;b"], ["--rebond", "x", "--secours", "x"],
    ["--rebond", "-nom"], ["--rebond", "a" * 40],
])
def test_un_nom_qui_n_est_pas_un_compte_ou_deux_comptes_identiques_sont_refuses(args):
    r = produire(*args)
    assert r.returncode == 1 and r.stdout == "", "rien n'est rendu : un fragment faux serait posé tel quel"
    assert r.stderr.strip()


def test_un_argument_inconnu_est_une_erreur_d_usage_et_l_aide_ne_l_est_pas():
    assert produire("--inconnu").returncode == 2
    aide = produire("--help")
    assert aide.returncode == 0 and "--rebond" in aide.stdout + aide.stderr


def test_le_fragment_rend_le_scope_au_fichier_suivant():
    """Un Match s'arrête à la fin de son fichier (mesuré) : le fragment ne finit pas sur un réglage global."""
    fragment = produire().stdout
    assert not re.search(r"(?mi)^\s*Match\s+All\b", fragment)
    assert fragment.rstrip().splitlines()[-1].startswith(("    ", "\t")), "le dernier mot appartient à un Match"
