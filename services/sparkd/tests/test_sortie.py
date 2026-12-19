"""@verifies docs/BACKLOG.md#SPK-202 · docs/DAT.md §78.5 bis (la migration 033 filtre le parc) ·
           docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 (le modèle, le socle posé
           par la migration, l'unicité), §78.5 bis (un Spark existant reste NON
           filtré), §78.6 (le corps d'une ACL, fonction pure ; les clés de
           l'`eth0`), §78.7 (ce qui est refusé, et pourquoi ; « déjà ouverte ») ·
           docs/SCHEMA.md §11 quater

Les preuves de la règle elle-même, sans HTTP : la validation, la couverture,
le rendu de l'ACL, et ce que la migration fait d'un registre qui existait.
"""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

import pytest

from sparkd import migrations, sortie
from sparkd.db import connect
from sparkd.translate import Manifest, translate

GIO = 1024**3
SCHEMA = Path(migrations.__file__).parent / "schema"


@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "s.db")
    migrations.upgrade(connection)
    yield connection
    connection.close()


def regle(db, **champs):
    return sortie.normaliser(db, {"protocol": "tcp", "ports": "587", **champs})


# --- la validation --------------------------------------------------------------------


@pytest.mark.parametrize("ports, attendu", [
    ("587", "587"),
    ("587,25,465", "25,465,587"),
    ("8100-8200, 80", "80,8100-8200"),
    ("443,443", "443"),
    ("5000-5000", "5000"),
])
def test_les_ports_sont_normalises(db, ports, attendu):
    assert regle(db, ports=ports)["ports"] == attendu


@pytest.mark.parametrize("definition, motif", [
    ({"protocol": "sctp", "ports": "1"}, "Protocole « sctp » inconnu"),
    ({"protocol": "tcp", "ports": ""}, "au moins un port"),
    ({"protocol": "tcp", "ports": "0"}, "hors bornes"),
    ({"protocol": "udp", "ports": "70000"}, "hors bornes"),
    ({"protocol": "tcp", "ports": "9000-8000"}, "inversée"),
    ({"protocol": "tcp", "ports": "smtp"}, "n'est pas un port"),
    ({"protocol": "tcp", "ports": "1-2-3"}, "n'est pas un port"),
    ({"protocol": "icmp", "ports": "8"}, "L'ICMP n'a pas de port"),
    ({"protocol": "tcp", "ports": "1", "destination": "203.0.113"}, "n'est pas une adresse IPv4"),
    ({"protocol": "tcp", "ports": "1", "destination": "203.0.113.10/24"}, "vouliez-vous 203.0.113.0/24"),
    ({"protocol": "tcp", "ports": "1", "destination": "2001:db8::1"}, "pas d'IPv6"),
    ({"protocol": "tcp", "ports": "1", "destination": "2001:db8::1/64"}, "pas d'IPv6"),
    ({"protocol": "tcp", "ports": "80", "destination": "10.77.0.20"}, "réseau des Sparks"),
    ({"protocol": "tcp", "ports": "80", "destination": "10.0.0.0/8"}, "réseau des Sparks"),
    ({"protocol": "tcp", "ports": "80", "destination": "10.78.3.0/24"}, "réseaux privés"),
    ({"protocol": "tcp", "ports": "80", "label": "a\nb"}, "une ligne"),
    ({"protocol": "tcp", "ports": "80", "label": "x" * 121}, "120 caractères"),
])
def test_chaque_refus_dit_sa_raison(db, definition, motif):
    with pytest.raises(sortie.SortieError, match=motif):
        sortie.normaliser(db, definition)


def test_trop_de_ports_est_refuse(db):
    with pytest.raises(sortie.SortieError, match="Au plus 32"):
        regle(db, ports=",".join(str(p) for p in range(1, 34)))


def test_une_adresse_seule_devient_un_reseau_de_un(db):
    assert regle(db, destination="203.0.113.10")["destination"] == "203.0.113.10/32"


def test_toute_adresse_se_dit_par_l_absence(db):
    assert regle(db, destination="0.0.0.0/0")["destination"] is None
    assert regle(db, destination="  ")["destination"] is None


def test_l_icmp_sans_port_et_l_etiquette_gardee(db):
    assert sortie.normaliser(db, {"protocol": "ICMP", "label": "  diagnostic  "}) == {
        "protocol": "icmp", "ports": None, "destination": None, "label": "diagnostic"}


# --- la couverture : « déjà ouverte » ------------------------------------------------


def _r(protocol, ports=None, destination=None):
    return {"protocol": protocol, "ports": ports, "destination": destination}


@pytest.mark.parametrize("large, etroite, couverte", [
    (_r("tcp", "443"), _r("tcp", "443"), True),
    (_r("tcp", "443"), _r("tcp", "443", "203.0.113.0/24"), True),
    (_r("tcp", "443", "203.0.113.0/24"), _r("tcp", "443"), False),
    (_r("tcp", "443", "203.0.113.0/24"), _r("tcp", "443", "203.0.113.10/32"), True),
    (_r("tcp", "8000-8100"), _r("tcp", "8010,8020-8030"), True),
    (_r("tcp", "8000-8100"), _r("tcp", "8090-8110"), False),
    (_r("udp", "443"), _r("tcp", "443"), False),
    (_r("icmp"), _r("icmp", None, "198.51.100.0/24"), True),
])
def test_la_couverture(large, etroite, couverte):
    assert sortie.couvre(large, etroite) is couverte


# --- le rendu ----------------------------------------------------------------------


def test_le_corps_d_une_acl_est_une_fonction_pure_de_ses_regles(db):
    corps = sortie.corps_acl(sortie.socle(db), "socle")
    assert corps == sortie.corps_acl(sortie.socle(db), "socle")
    assert corps["ingress"] == []
    assert sorted((r["protocol"], r.get("destination_port")) for r in corps["egress"]) == [
        ("icmp4", None), ("tcp", "22"), ("tcp", "443"), ("tcp", "80")]
    assert all(r["action"] == "allow" and r["state"] == "enabled" for r in corps["egress"])
    bornee = sortie._regle_incus({"protocol": "udp", "ports": "51820", "destination": "203.0.113.0/24", "label": "vpn"})
    assert bornee == {"action": "allow", "state": "enabled", "protocol": "udp", "description": "vpn",
                      "destination_port": "51820", "destination": "203.0.113.0/24"}


def test_les_cles_de_l_eth0_attachent_le_socle_et_l_acl_du_spark():
    assert sortie.cles_eth0("abc") == {
        "security.acls": "spark-socle,spark-sortie-abc",
        "security.acls.default.egress.action": "reject",
        "security.acls.default.ingress.action": "allow"}


def _manifeste(**champs) -> Manifest:
    return Manifest(name="x", image="images:debian/13", cpu_mode="shared", memory_bytes=GIO,
                    network_burst_bps=10_000_000, storage_bytes=10 * GIO, cpu_reservation=0.5, **champs)


def test_translate_n_attache_les_acl_qu_a_un_spark_filtre():
    libre = translate(_manifeste(), [0, 1], 2.0).devices["eth0"]
    assert not any(k.startswith("security.acls") for k in libre)
    filtre = translate(_manifeste(egress_filtered_id="abc"), [0, 1], 2.0).devices["eth0"]
    assert filtre["security.acls"] == "spark-socle,spark-sortie-abc"
    assert filtre["security.acls.default.egress.action"] == "reject"
    # L'isolation de SPK-109 reste là : les deux tiennent ensemble (M5, mesuré).
    assert filtre["security.port_isolation"] == "true" and filtre["security.ipv4_filtering"] == "true"


# --- la migration ------------------------------------------------------------------


def test_le_socle_est_pose_par_la_migration(db):
    assert [sortie.decrire(r) for r in sortie.socle(db)] == ["icmp", "tcp 22", "tcp 443", "tcp 80"]
    assert {r["origin"] for r in sortie.socle(db)} == {"seed"}


def _registre_jusqua(tmp_path, derniere: str):
    dossier = tmp_path / f"jusqua-{derniere}"
    dossier.mkdir()
    for fichier in sorted(SCHEMA.glob("*.sql")):
        if fichier.name[:3] <= derniere:
            shutil.copy(fichier, dossier / fichier.name)
    return dossier


INSERTION = ("INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,memory_reservation_bytes,"
             "network_reservation_bps,storage_bytes,created_at,updated_at) VALUES "
             "(?,?,'images:debian/13','shared',0.5,?,10000000,?,'x','x')")


def test_la_032_pose_le_parc_non_filtre_et_la_033_le_filtre(tmp_path):
    """@verifies docs/BACKLOG.md#SPK-202 · docs/DAT.md §78.5 bis : la 033 filtre le parc existant (arbitrage 4).

    La 032 seule laisse un Spark qui existait non filtré ; la 033 le filtre. Un Spark neuf naît filtré."""
    connection = connect(tmp_path / "m.db")
    migrations.upgrade(connection, _registre_jusqua(tmp_path, "031"))
    connection.execute(INSERTION, ("S1", "ancien", GIO, GIO))
    migrations.upgrade(connection, _registre_jusqua(tmp_path, "032"))
    assert connection.execute("SELECT egress_filtered FROM spark WHERE id = 'S1'").fetchone()[0] == 0
    migrations.upgrade(connection)
    connection.execute(INSERTION, ("S2", "nouveau", GIO, GIO))
    assert dict(connection.execute("SELECT name, egress_filtered FROM spark").fetchall()) == {
        "ancien": 1, "nouveau": 1}


def test_le_retour_arriere_de_la_033_ne_defait_rien(tmp_path):
    """Il ne sait pas quels Sparks étaient non filtrés avant : les laisser filtrés est un état que la 032 admet."""
    connection = connect(tmp_path / "m.db")
    migrations.upgrade(connection)
    connection.execute(INSERTION, ("S1", "crm", GIO, GIO))
    # Les migrations postérieures se défont d'abord : c'est la 033 que l'on éprouve.
    while migrations.applied(connection) and max(migrations.applied(connection)) > 33:
        migrations.downgrade(connection)
    assert migrations.downgrade(connection) == [33]
    assert connection.execute("SELECT egress_filtered FROM spark").fetchone()[0] == 1


def test_les_bornes_et_l_unicite_sont_dans_la_base(db):
    db.execute("INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,memory_reservation_bytes,"
               "network_reservation_bps,storage_bytes,created_at,updated_at) VALUES "
               "('S1','crm','images:debian/13','shared',0.5,1,1,1,'x','x')")
    poser = ("INSERT INTO egress_rule (id, scope, spark_id, protocol, ports, destination, origin, created_at)"
             " VALUES (?, ?, ?, ?, ?, ?, 'console', 'x')")
    db.execute(poser, ("R1", "spark", "S1", "tcp", "587", None))
    with pytest.raises(sqlite3.IntegrityError, match="UNIQUE"):
        db.execute(poser, ("R2", "spark", "S1", "tcp", "587", None))
    for valeurs in [("R3", "spark", None, "tcp", "1", None),       # un Spark sans Spark
                    ("R4", "forge", "S1", "tcp", "1", None),       # un socle qui vise un Spark
                    ("R5", "spark", "S1", "icmp", "1", None),      # de l'ICMP avec un port
                    ("R6", "spark", "S1", "tcp", None, None),      # du TCP sans port
                    ("R7", "spark", "S1", "sctp", "1", None)]:
        with pytest.raises(sqlite3.IntegrityError, match="CHECK"):
            db.execute(poser, valeurs)
    db.execute("DELETE FROM spark WHERE id = 'S1'")
    assert db.execute("SELECT COUNT(*) FROM egress_rule WHERE scope = 'spark'").fetchone()[0] == 0
