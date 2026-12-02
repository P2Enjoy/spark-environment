"""@verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.1 (le corps d'une règle du socle est celui d'une règle de Spark ; « déjà ouverte »
           n'écrit rien ; le compte des Sparks gouvernés), §78.16.2 (ouvrir est refusé tant qu'un Spark filtré est protégé, et SEULEMENT
           celui-là ; retirer n'est jamais refusé), §78.16.3 (l'audit porte le compte et les protégés ; seule l'ACL du socle est reposée) ·
           docs/SCHEMA.md §11 quater

Les preuves de la règle elle-même, sans HTTP, contre le vrai registre migré.
"""

from __future__ import annotations

import json
import sqlite3

import pytest

from sparkd import migrations, sortie
from sparkd.db import connect


@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "s.db")
    migrations.upgrade(connection)
    yield connection
    connection.close()


def spark(db, nom: str, *, filtre: bool = True, protege: bool = False) -> dict:
    """Un Spark au registre, posé comme les migrations le posent : l'identifiant, le nom, les deux états qui comptent ici."""
    db.execute(
        "INSERT INTO spark (id, name, image, cpu_mode, cpu_reservation, memory_reservation_bytes, network_reservation_bps, "
        "storage_bytes, created_at, updated_at, egress_filtered, protected_at, protection_hash, protection_salt, protection_params) "
        "VALUES (?, ?, 'images:debian/13', 'shared', 0.25, 1073741824, 100000000, 10737418240, '2026-12-02T00:00:00Z', "
        "'2026-12-02T00:00:00Z', ?, ?, ?, ?, ?)",
        (f"id-{nom}", nom, 1 if filtre else 0,
         *(("2026-12-02T00:00:00Z", "empreinte", "sel", "{}") if protege else (None, None, None, None))))
    return dict(db.execute("SELECT * FROM spark WHERE name = ?", (nom,)).fetchone())


def audit(db, action: str) -> list[sqlite3.Row]:
    return list(db.execute("SELECT * FROM audit_log WHERE action = ?", (action,)))


# --- ajouter au socle ------------------------------------------------------------------


def test_une_regle_du_socle_est_posee_avec_la_grammaire_d_une_regle_de_spark(db):
    rendu = sortie.ajouter_socle(db, {"protocol": "TCP", "ports": "587,25", "label": "Relais SMTP."})
    assert rendu["already_open"] is False
    regle = rendu["rule"]
    assert (regle["scope"], regle["protocol"], regle["ports"], regle["destination"], regle["origin"]) == (
        "forge", "tcp", "25,587", None, "console")
    assert regle in sortie.socle(db)
    assert db.execute("SELECT spark_id FROM egress_rule WHERE id = ?", (regle["id"],)).fetchone()[0] is None


def test_la_grammaire_refuse_dans_le_socle_ce_qu_elle_refuse_dans_un_spark(db):
    with pytest.raises(sortie.SortieError, match="réseau des Sparks"):
        sortie.ajouter_socle(db, {"protocol": "tcp", "ports": "80", "destination": "10.77.0.20"})
    with pytest.raises(sortie.SortieError, match="inconnu"):
        sortie.ajouter_socle(db, {"protocol": "gre"})
    assert len(sortie.socle(db)) == 4


def test_ce_que_le_socle_ouvre_deja_n_ecrit_rien(db):
    rendu = sortie.ajouter_socle(db, {"protocol": "tcp", "ports": "443"})
    assert rendu["already_open"] is True and rendu["rule"]["id"] == "socle-tcp-443"
    assert len(sortie.socle(db)) == 4
    assert audit(db, "egress.socle.add") == []


def test_une_destination_etroite_couverte_par_une_regle_large_n_ecrit_rien(db):
    rendu = sortie.ajouter_socle(db, {"protocol": "tcp", "ports": "443", "destination": "203.0.113.0/24"})
    assert rendu["already_open"] is True


def test_une_regle_large_s_ajoute_a_cote_d_une_etroite(db):
    sortie.ajouter_socle(db, {"protocol": "udp", "ports": "123", "destination": "203.0.113.10"})
    rendu = sortie.ajouter_socle(db, {"protocol": "udp", "ports": "123"})
    assert rendu["already_open"] is False
    assert len(sortie.socle(db)) == 6


def test_ajouter_au_socle_est_journalise_avec_le_compte_des_sparks_gouvernes(db):
    spark(db, "a"), spark(db, "b"), spark(db, "libre", filtre=False)
    sortie.ajouter_socle(db, {"protocol": "udp", "ports": "123", "label": "Heure."})
    (ligne,) = audit(db, "egress.socle.add")
    charge = json.loads(ligne["payload"])
    assert (charge["protocol"], charge["ports"], charge["filtered_sparks"]) == ("udp", "123", 2)
    assert ligne["result"] == "ok"


# --- retirer du socle ------------------------------------------------------------------


def test_retirer_une_regle_du_socle_la_supprime_et_le_dit_au_journal(db):
    spark(db, "a"), spark(db, "garde", protege=True)
    retiree = sortie.retirer_socle(db, "socle-tcp-80")
    assert retiree["id"] == "socle-tcp-80"
    assert {r["id"] for r in sortie.socle(db)} == {"socle-tcp-22", "socle-tcp-443", "socle-icmp"}
    (ligne,) = audit(db, "egress.socle.remove")
    charge = json.loads(ligne["payload"])
    assert charge["filtered_sparks"] == 2 and charge["protected_sparks"] == ["garde"]


def test_retirer_le_socle_entier_est_permis_et_laisse_un_socle_vide(db):
    for identifiant in [r["id"] for r in sortie.socle(db)]:
        sortie.retirer_socle(db, identifiant)
    assert sortie.socle(db) == []


def test_une_regle_de_spark_ne_se_retire_pas_par_le_socle(db):
    s = spark(db, "a")
    pose = sortie.ajouter(db, s, {"protocol": "tcp", "ports": "587"})["rule"]
    with pytest.raises(sortie.RegleAbsente):
        sortie.retirer_socle(db, pose["id"])
    assert sortie.regles(db, s["id"]) == [pose]


def test_une_regle_inconnue_se_dit_absente(db):
    with pytest.raises(sortie.RegleAbsente, match="fantome"):
        sortie.retirer_socle(db, "fantome")


# --- ce que le socle gouverne ------------------------------------------------------------


def test_le_compte_distingue_filtres_non_filtres_et_protegés_filtres(db):
    spark(db, "a")
    spark(db, "garde", protege=True)
    spark(db, "libre", filtre=False)
    spark(db, "libre-protege", filtre=False, protege=True)
    assert sortie.sparks_du_socle(db) == {"filtered": 2, "unfiltered": 2, "protected_filtered": ["garde"]}


def test_un_socle_sans_aucun_spark_gouverne_zero(db):
    assert sortie.sparks_du_socle(db) == {"filtered": 0, "unfiltered": 0, "protected_filtered": []}


# --- le refus d'élargir ------------------------------------------------------------------


def test_ouvrir_est_refuse_tant_qu_un_spark_filtre_est_protege_et_le_nomme(db):
    spark(db, "garde", protege=True), spark(db, "autre-garde", protege=True), spark(db, "a")
    with pytest.raises(sortie.SocleProtege) as refus:
        sortie.ajouter_socle(db, {"protocol": "tcp", "ports": "587"})
    assert refus.value.code == "egress_socle_protected"
    assert refus.value.sparks == ["autre-garde", "garde"]
    assert "garde" in str(refus.value) and "autre-garde" in str(refus.value)
    assert len(sortie.socle(db)) == 4 and audit(db, "egress.socle.add") == []


def test_un_spark_protege_non_filtre_ne_retient_pas_le_socle(db):
    spark(db, "libre-protege", filtre=False, protege=True)
    assert sortie.ajouter_socle(db, {"protocol": "tcp", "ports": "587"})["already_open"] is False


def test_une_regle_deja_ouverte_n_elargit_rien_et_n_est_pas_refusee_meme_avec_un_spark_protege(db):
    spark(db, "garde", protege=True)
    assert sortie.ajouter_socle(db, {"protocol": "tcp", "ports": "443"})["already_open"] is True


# --- la pose ----------------------------------------------------------------------------


class Incus:
    def __init__(self) -> None:
        self.acls: dict[str, dict] = {}

    def put_network_acl(self, nom: str, corps: dict) -> None:
        self.acls[nom] = corps


def test_seule_l_acl_du_socle_est_reposee_et_en_entier(db):
    sortie.ajouter_socle(db, {"protocol": "udp", "ports": "123", "label": "Heure."})
    incus = Incus()
    sortie.poser_acl_socle(db, incus)
    assert list(incus.acls) == ["spark-socle"]
    ports = sorted(r.get("destination_port", "icmp") for r in incus.acls["spark-socle"]["egress"])
    assert ports == ["123", "22", "443", "80", "icmp"]
    assert incus.acls["spark-socle"]["ingress"] == []
