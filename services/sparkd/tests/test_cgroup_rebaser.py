"""@verifies docs/BACKLOG.md#SPK-166 · docs/DAT.md §32.1 (le Spark vit dans la tranche : `raw.lxc` nomme ses cgroups), §67.11 (la copie d'une récupération : un export emporte le `raw.lxc` de
           l'ORIGINAL, et la copie qui le garde vise les cgroups de l'original — `Failed to create monitor cgroup … File exists`, mesuré sur Incus 7.6 réel le 2026-11-29)
"""

from sparkd import cgroup


def test_les_deux_chemins_de_cgroup_prennent_le_nom_de_la_copie_et_le_plafond_reste():
    raw = cgroup.raw_lxc("crm", 25_000)
    neuf = cgroup.rebaser_raw_lxc(raw, "crm-recupere")
    assert neuf == cgroup.raw_lxc("crm-recupere", 25_000), "le résultat est exactement ce que la création aurait posé pour ce nom"
    assert "spark.slice/crm\n" not in neuf and "monitor-crm\n" not in neuf


def test_un_nom_deja_le_bon_ne_change_rien():
    raw = cgroup.raw_lxc("crm")
    assert cgroup.rebaser_raw_lxc(raw, "crm") == raw


def test_une_configuration_sans_chemin_de_cgroup_est_rendue_telle_quelle():
    assert cgroup.rebaser_raw_lxc("lxc.apparmor.profile = unconfined\n", "x") == "lxc.apparmor.profile = unconfined\n"
    assert cgroup.rebaser_raw_lxc("", "x") == ""


def test_les_autres_directives_de_raw_lxc_sont_conservees():
    raw = "lxc.apparmor.profile = unconfined\n" + cgroup.raw_lxc("crm")
    neuf = cgroup.rebaser_raw_lxc(raw, "copie")
    assert neuf.startswith("lxc.apparmor.profile = unconfined\n") and "spark.slice/copie\n" in neuf
