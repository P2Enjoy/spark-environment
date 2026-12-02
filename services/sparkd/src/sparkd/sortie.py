"""Ce qui sort d'un Spark : une liste blanche, appliquée par les ACL d'Incus.

@spec docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.4 (la règle), §78.5 (le modèle,
      le socle donnée du registre, l'unicité), §78.5 bis (l'état « sortie
      filtrée », et le geste qui le pose), §78.6 (les ACL d'Incus : le socle et
      une par Spark, régénérées en entier ; `reject` en sortie, `allow` en
      entrée ; MESURÉ le 2026-12-01, M1 à M5), §78.7 (ce qui est refusé, et
      pourquoi), §78.8 (la surface d'API), §78.15 (la récupération d'une
      archive : la cellule importée nomme l'ACL de l'ORIGINAL)
@spec docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16 (modifier le socle : `ajouter_socle`, `retirer_socle`, `sparks_du_socle`, `poser_acl_socle`,
      `SocleProtege` ; ouvrir est refusé tant qu'un Spark filtré est protégé, retirer ne l'est jamais, seule l'ACL du socle est reposée)
@spec docs/BACKLOG.md#SPK-202 · docs/DAT.md §78.5 bis, §78.11 (temps 1 : au démarrage, le filtre attaché à
      chaque cellule d'un Spark filtré qui ne le porte pas) — pour `reconcilier`

Deux ACL par Spark filtré, attachées à son `eth0` : `spark-socle`, la même pour
tous, et la sienne. Elles ne portent que des `allow` : Incus fait l'UNION des
deux, et ce qui n'y est pas tombe dans le défaut `reject` (arbitrage 2 du
§78.3). Un Spark NON filtré a ses ACL dans Incus, mais pas les clés qui les
attachent : sa sortie reste libre, comme avant le déploiement (arbitrage 4).

Ce module ne connaît ni HTTP ni la console. Il valide, il écrit au registre, il
rend les corps d'ACL, et il les pose par le pilote d'Incus qu'on lui passe.
"""

from __future__ import annotations

import ipaddress
import sqlite3
from datetime import datetime, timezone
from secrets import token_hex
from typing import Any

from . import audit
from . import reseaux
from .addressing import GATEWAY
from .incus import IncusError, InstanceAbsente

#: L'ACL du socle de la Forge, attachée à tout Spark filtré (§78.6).
ACL_SOCLE = "spark-socle"
#: Le préfixe de l'ACL d'un Spark. Elle porte l'IDENTIFIANT du Spark, pas son
#: nom : un nom de 63 caractères dépasserait la longueur d'un nom d'Incus, et
#: l'identifiant ne change pas. Le nom va dans la description, pour `incus
#: network acl list`.
PREFIXE_ACL = "spark-sortie-"
PROTOCOLES = ("tcp", "udp", "icmp")
ORIGINES = ("console", "suggestion", "seed")
#: Une ligne, comme l'étiquette d'une proposition (§55.3.3).
ETIQUETTE_MAX = 120
#: Au-delà, une règle n'est plus lisible d'un regard ; ce n'est pas une limite
#: d'Incus.
PORTS_MAX = 32
#: Le bridge des Sparks, `10.77.0.0/24` (§15.1) : le latéral ne se rouvre pas par
#: la sortie (§57, §78.4).
BRIDGE = ipaddress.IPv4Network(f"{GATEWAY}/24", strict=False)
#: Les clés de l'`eth0` d'un Spark FILTRÉ (§78.6). `reject` : un refus en une
#: seconde environ, mesuré (M1), plutôt qu'une connexion qui expire.
DEFAUT_SORTIE = "reject"
DEFAUT_ENTREE = "allow"


class SortieError(ValueError):
    """Un refus du produit. `code` est le code d'erreur rendu par l'API."""

    def __init__(self, message: str, code: str = "egress_refused") -> None:
        super().__init__(message)
        self.code = code


class RegleAbsente(SortieError):
    def __init__(self, message: str) -> None:
        super().__init__(message, code="not_found")


class SocleProtege(SortieError):
    """Ouvrir le socle est refusé tant qu'un Spark FILTRÉ est protégé (§78.16.2).

    Le socle est un accès accordé à chaque Spark filtré : l'ouvrir élargit ce que
    le Spark protégé peut joindre, et « ajouter un accès à un objet protégé se
    refuse » (`DESIGN_SYSTEM.md` §6.23). `sparks` nomme ceux qui retiennent.
    """

    def __init__(self, sparks: list[str]) -> None:
        noms = ", ".join(f"« {nom} »" for nom in sparks)
        sujet = (f"Le Spark {noms} est protégé et filtré" if len(sparks) == 1
                 else f"Les Sparks {noms} sont protégés et filtrés")
        super().__init__(
            f"{sujet} : le socle lui est appliqué, et l'ouvrir élargirait ce qu'il peut joindre. Levez sa protection, "
            "ouvrez la sortie, puis réarmez — ou ouvrez-la pour les seuls Sparks voulus, par une règle de Spark.",
            code="egress_socle_protected")
        self.sparks = sparks


def _maintenant() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def nom_acl(spark_id: str) -> str:
    return f"{PREFIXE_ACL}{spark_id}"


def cles_eth0(spark_id: str) -> dict[str, str]:
    """Les trois clés qui attachent les ACL à l'`eth0` d'un Spark filtré."""
    return {
        "security.acls": f"{ACL_SOCLE},{nom_acl(spark_id)}",
        "security.acls.default.egress.action": DEFAUT_SORTIE,
        "security.acls.default.ingress.action": DEFAUT_ENTREE,
    }


# --- la validation ---------------------------------------------------------------


def _ports(texte: str) -> str:
    """`587`, `8000-8100`, `25,465,587` → la forme normalisée, triée, sans doublon."""
    morceaux = [m.strip() for m in texte.split(",") if m.strip()]
    if not morceaux:
        raise SortieError("Il faut au moins un port pour tcp ou udp.")
    if len(morceaux) > PORTS_MAX:
        raise SortieError(f"Au plus {PORTS_MAX} ports ou plages par règle.")
    vus: list[tuple[int, int]] = []
    for morceau in morceaux:
        bornes = morceau.split("-")
        if len(bornes) > 2 or not all(b.strip().isdigit() for b in bornes):
            raise SortieError(f"« {morceau} » n'est pas un port ni une plage début-fin.")
        debut, fin = int(bornes[0]), int(bornes[-1])
        for port in (debut, fin):
            if not 1 <= port <= 65535:
                raise SortieError(f"Le port {port} est hors bornes : de 1 à 65535.")
        if debut > fin:
            raise SortieError(f"La plage {morceau} est inversée : {fin}-{debut} ?")
        vus.append((debut, fin))
    return ",".join(str(d) if d == f else f"{d}-{f}" for d, f in sorted(set(vus)))


def _destination(texte: str | None) -> str | None:
    """Un CIDR IPv4, ou `None` pour « toute adresse ». `0.0.0.0/0` se lit `None`."""
    if texte is None or not str(texte).strip():
        return None
    brut = str(texte).strip()
    try:
        reseau = ipaddress.ip_network(brut, strict=True)
    except ValueError:
        try:
            large = ipaddress.ip_network(brut, strict=False)
        except ValueError as erreur:
            raise SortieError(f"« {brut} » n'est pas une adresse IPv4 ni un CIDR.") from erreur
        if large.version != 4:
            raise SortieError("Le réseau des Sparks n'a pas d'IPv6 : une destination IPv6 ne servirait à rien (§78.12).") from None
        raise SortieError(f"« {brut} » n'est pas une adresse de réseau : vouliez-vous {large} ?") from None
    if reseau.version != 4:
        raise SortieError("Le réseau des Sparks n'a pas d'IPv6 : une destination IPv6 ne servirait à rien (§78.12).")
    if reseau.prefixlen == 0:
        return None
    return str(reseau)


def normaliser(connection: sqlite3.Connection, definition: dict[str, Any]) -> dict[str, Any]:
    """Valide une règle et la rend sous sa forme canonique, ou lève `SortieError`.

    Aucune écriture : c'est ce que `validate` rend, et ce que `ajouter` pose.
    """
    protocole = str(definition.get("protocol") or "").strip().lower()
    if protocole not in PROTOCOLES:
        raise SortieError(f"Protocole « {protocole or '(vide)'} » inconnu : tcp, udp ou icmp.")
    ports_bruts = definition.get("ports")
    if protocole == "icmp":
        if ports_bruts not in (None, ""):
            raise SortieError("L'ICMP n'a pas de port.")
        ports = None
    else:
        ports = _ports(str(ports_bruts or ""))
    destination = _destination(definition.get("destination"))
    if destination is not None:
        reseau = ipaddress.IPv4Network(destination)
        if reseau.overlaps(BRIDGE):
            raise SortieError(
                f"{destination} touche le réseau des Sparks ({BRIDGE}) : un Spark n'en joint pas un autre par la "
                "sortie. Le lien entre Sparks se fait par un réseau privé.")
        prive = reseaux.pool(connection)
        if reseau.overlaps(prive):
            raise SortieError(
                f"{destination} touche les réseaux privés de la Forge ({prive}) : ils se règlent par leurs membres, "
                "pas par la sortie.")
    etiquette = str(definition.get("label") or "").strip()
    if "\n" in etiquette or "\r" in etiquette:
        raise SortieError("L'étiquette tient sur une ligne.")
    if len(etiquette) > ETIQUETTE_MAX:
        raise SortieError(f"L'étiquette dépasse {ETIQUETTE_MAX} caractères.")
    return {"protocol": protocole, "ports": ports, "destination": destination, "label": etiquette}


# --- la couverture ---------------------------------------------------------------


def _plages(ports: str | None) -> list[tuple[int, int]]:
    if ports is None:
        return []
    return [(int(m.split("-")[0]), int(m.split("-")[-1])) for m in ports.split(",")]


def couvre(large: dict[str, Any], etroite: dict[str, Any]) -> bool:
    """`large` laisse-t-elle déjà passer TOUT ce que `etroite` laisserait passer ?"""
    if large["protocol"] != etroite["protocol"]:
        return False
    if large["destination"] is not None:
        if etroite["destination"] is None:
            return False
        if not ipaddress.IPv4Network(etroite["destination"]).subnet_of(ipaddress.IPv4Network(large["destination"])):
            return False
    if large["protocol"] == "icmp":
        return True
    plages = _plages(large["ports"])
    return all(any(d >= a and f <= b for a, b in plages) for d, f in _plages(etroite["ports"]))


# --- le registre -----------------------------------------------------------------


def _ligne(row: sqlite3.Row) -> dict[str, Any]:
    return {"id": row["id"], "scope": row["scope"], "protocol": row["protocol"], "ports": row["ports"],
            "destination": row["destination"], "label": row["label"], "origin": row["origin"],
            "created_at": row["created_at"]}


_ORDRE = "ORDER BY protocol, ports, destination, created_at"


def socle(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    return [_ligne(r) for r in connection.execute(
        f"SELECT * FROM egress_rule WHERE scope = 'forge' {_ORDRE}")]


def regles(connection: sqlite3.Connection, spark_id: str) -> list[dict[str, Any]]:
    return [_ligne(r) for r in connection.execute(
        f"SELECT * FROM egress_rule WHERE scope = 'spark' AND spark_id = ? {_ORDRE}", (spark_id,))]


def filtre(spark: dict[str, Any]) -> bool:
    return bool(spark.get("egress_filtered"))


def etat(connection: sqlite3.Connection, spark: dict[str, Any]) -> dict[str, Any]:
    """Ce que `GET /v1/sparks/{name}/egress` rend : l'état, le socle, les règles."""
    return {"spark": spark["name"], "filtered": filtre(spark), "default": DEFAUT_SORTIE,
            "socle": socle(connection), "rules": regles(connection, spark["id"])}


def sparks_du_socle(connection: sqlite3.Connection) -> dict[str, Any]:
    """Ce que le socle gouverne (§78.16.1) : les Sparks FILTRÉS, les non filtrés (qu'il ne concerne pas : aucune
    ACL ne leur est attachée, §78.5 bis), et les noms des protégés parmi les filtrés."""
    lignes = connection.execute("SELECT name, egress_filtered, protected_at FROM spark ORDER BY name").fetchall()
    filtres = [ligne for ligne in lignes if ligne["egress_filtered"]]
    return {"filtered": len(filtres), "unfiltered": len(lignes) - len(filtres),
            "protected_filtered": [ligne["name"] for ligne in filtres if ligne["protected_at"] is not None]}


def ouverte_par(connection: sqlite3.Connection, spark_id: str, regle: dict[str, Any]) -> dict[str, Any] | None:
    """La règle du socle ou du Spark qui ouvre déjà ce que `regle` demande, s'il y en a une."""
    for existante in socle(connection) + regles(connection, spark_id):
        if couvre(existante, regle):
            return existante
    return None


def ajouter(connection: sqlite3.Connection, spark: dict[str, Any], definition: dict[str, Any],
            origine: str = "console") -> dict[str, Any]:
    """Pose une règle du Spark. Rend `{"rule", "already_open"}`.

    Une règle que le socle ou une règle du Spark ouvre DÉJÀ n'en crée pas une
    seconde : elle est dite « déjà ouverte » (§78.7), et rien n'est écrit.
    """
    if origine not in ORIGINES:
        raise SortieError(f"Origine « {origine} » inconnue.")
    regle = normaliser(connection, definition)
    deja = ouverte_par(connection, spark["id"], regle)
    if deja is not None:
        return {"rule": deja, "already_open": True}
    identifiant = token_hex(8)
    connection.execute(
        "INSERT INTO egress_rule (id, scope, spark_id, protocol, ports, destination, label, origin, created_at) "
        "VALUES (?, 'spark', ?, ?, ?, ?, ?, ?, ?)",
        (identifiant, spark["id"], regle["protocol"], regle["ports"], regle["destination"],
         regle["label"], origine, _maintenant()))
    pose = _ligne(connection.execute("SELECT * FROM egress_rule WHERE id = ?", (identifiant,)).fetchone())
    audit.record(connection, None, "egress.rule.add", "ok", f"Sortie ouverte : {decrire(pose)}",
                 target_type="spark", target_id=spark["id"], payload={**regle, "origin": origine})
    return {"rule": pose, "already_open": False}


def ajouter_socle(connection: sqlite3.Connection, definition: dict[str, Any]) -> dict[str, Any]:
    """Pose une règle du SOCLE (§78.16). Rend `{"rule", "already_open"}`, ou lève `SortieError`.

    Même grammaire qu'une règle de Spark. Une règle que le socle ouvre DÉJÀ n'écrit rien et n'est
    pas refusée, même avec un Spark protégé : elle n'élargit rien. Sinon, le socle étant un accès
    accordé à chaque Spark filtré, un Spark filtré ET protégé retient l'écriture (`SocleProtege`).
    """
    regle = normaliser(connection, definition)
    for existante in socle(connection):
        if couvre(existante, regle):
            return {"rule": existante, "already_open": True}
    gouvernes = sparks_du_socle(connection)
    if gouvernes["protected_filtered"]:
        raise SocleProtege(gouvernes["protected_filtered"])
    identifiant = token_hex(8)
    connection.execute(
        "INSERT INTO egress_rule (id, scope, spark_id, protocol, ports, destination, label, origin, created_at) "
        "VALUES (?, 'forge', NULL, ?, ?, ?, ?, 'console', ?)",
        (identifiant, regle["protocol"], regle["ports"], regle["destination"], regle["label"], _maintenant()))
    pose = _ligne(connection.execute("SELECT * FROM egress_rule WHERE id = ?", (identifiant,)).fetchone())
    audit.record(connection, None, "egress.socle.add", "ok",
                 f"Sortie ouverte au socle de la Forge : {decrire(pose)} ({gouvernes['filtered']} Spark(s) filtré(s)).",
                 target_type="forge", target_id="egress",
                 payload={**regle, "filtered_sparks": gouvernes["filtered"]})
    return {"rule": pose, "already_open": False}


def retirer_socle(connection: sqlite3.Connection, regle_id: str) -> dict[str, Any]:
    """Retire une règle du SOCLE (§78.16.2). Jamais refusé pour un Spark protégé : le geste RÉDUIT ce que
    chaque Spark filtré peut joindre. Le journal nomme les protégés, l'écran les confirme."""
    row = connection.execute("SELECT * FROM egress_rule WHERE id = ? AND scope = 'forge'", (regle_id,)).fetchone()
    if row is None:
        raise RegleAbsente(f"Aucune règle « {regle_id} » au socle de la Forge.")
    regle = _ligne(row)
    connection.execute("DELETE FROM egress_rule WHERE id = ?", (regle_id,))
    gouvernes = sparks_du_socle(connection)
    audit.record(connection, None, "egress.socle.remove", "ok",
                 f"Sortie refermée au socle de la Forge : {decrire(regle)} ({gouvernes['filtered']} Spark(s) filtré(s)).",
                 target_type="forge", target_id="egress",
                 payload={**regle, "filtered_sparks": gouvernes["filtered"],
                          "protected_sparks": gouvernes["protected_filtered"]})
    return regle


def retirer(connection: sqlite3.Connection, spark: dict[str, Any], regle_id: str) -> dict[str, Any]:
    row = connection.execute(
        "SELECT * FROM egress_rule WHERE id = ? AND scope = 'spark' AND spark_id = ?",
        (regle_id, spark["id"])).fetchone()
    if row is None:
        raise RegleAbsente(f"Aucune règle « {regle_id} » sur le Spark « {spark['name']} ».")
    regle = _ligne(row)
    connection.execute("DELETE FROM egress_rule WHERE id = ?", (regle_id,))
    # §78.8 : ouvert sur un Spark protégé (le geste réduit l'exposition) — le journal le dit.
    audit.record(connection, None, "egress.rule.remove", "ok", f"Sortie refermée : {decrire(regle)}",
                 target_type="spark", target_id=spark["id"],
                 payload={**regle, "protected": bool(spark.get("protected"))})
    return regle


def marquer_filtre(connection: sqlite3.Connection, spark: dict[str, Any]) -> None:
    connection.execute("UPDATE spark SET egress_filtered = 1 WHERE id = ?", (spark["id"],))
    audit.record(connection, None, "egress.filter", "ok",
                 "Sortie filtrée : tout ce que le socle et les règles du Spark n'ouvrent pas est refusé.",
                 target_type="spark", target_id=spark["id"],
                 payload={"protected": bool(spark.get("protected"))})


def decrire(regle: dict[str, Any]) -> str:
    """Une règle en une ligne, dans la grammaire de `firewall.?` (§78.7)."""
    morceaux = [regle["protocol"]]
    if regle["ports"]:
        morceaux.append(regle["ports"])
    if regle["destination"]:
        morceaux.append(regle["destination"])
    return " ".join(morceaux)


# --- le rendu et la pose ---------------------------------------------------------


def _regle_incus(regle: dict[str, Any]) -> dict[str, str]:
    corps = {"action": "allow", "state": "enabled",
             "protocol": "icmp4" if regle["protocol"] == "icmp" else regle["protocol"],
             "description": regle["label"]}
    if regle["ports"]:
        corps["destination_port"] = regle["ports"]
    if regle["destination"]:
        corps["destination"] = regle["destination"]
    return corps


def corps_acl(regles_: list[dict[str, Any]], description: str) -> dict[str, Any]:
    """Le corps ENTIER d'une ACL : fonction pure de ses règles. Aucune règle d'entrée (arbitrage 3)."""
    return {"description": description, "egress": [_regle_incus(r) for r in regles_], "ingress": []}


def poser_acl_socle(connection: sqlite3.Connection, incus) -> None:
    """Repose, en entier, la SEULE ACL du socle (§78.16.3) : Incus propage à chaque interface qui la nomme. Lève `IncusError`."""
    incus.put_network_acl(ACL_SOCLE, corps_acl(socle(connection), "Spark : le socle de sortie de la Forge"))


def poser_acl(connection: sqlite3.Connection, incus, spark: dict[str, Any]) -> None:
    """Pose, en entier, l'ACL du socle et celle du Spark. Lève `IncusError`.

    Les deux existent pour TOUT Spark, filtré ou non : un Spark naît avec elles,
    et filtrer n'a plus qu'à les attacher. C'est aussi ce qui permet de créer
    l'instance avec ses clés `security.acls` : Incus refuse une ACL inconnue.
    """
    poser_acl_socle(connection, incus)
    incus.put_network_acl(nom_acl(spark["id"]),
                          corps_acl(regles(connection, spark["id"]), f"Spark « {spark['name']} » : ses sorties"))


def appliquer(connection: sqlite3.Connection, incus, spark: dict[str, Any]) -> dict[str, Any]:
    """Repose les ACL, et attache ce qu'il faut à l'`eth0` d'un Spark FILTRÉ qui a une cellule.

    Rend `{"applied": True}` ou `{"applied": False, "reason"}`. Le registre a
    déjà changé : un échec d'Incus est DIT, jamais masqué (§78.8), et le geste
    suivant le repose en entier.
    """
    try:
        poser_acl(connection, incus, spark)
        if filtre(spark) and spark.get("incus_name"):
            incus.update_device_config(spark["incus_name"], "eth0", cles_eth0(spark["id"]))
    except (IncusError, InstanceAbsente) as erreur:
        return {"applied": False, "reason": str(erreur)}
    return {"applied": True}


def retirer_acl(incus, spark_id: str) -> None:
    """Après la suppression de la cellule : l'ACL du Spark n'a plus d'emploi.

    Une ACL déjà absente vaut retrait acquis. Toute autre panne LÈVE : c'est à
    l'appelant de la dire.
    """
    try:
        incus.delete_network_acl(nom_acl(spark_id))
    except InstanceAbsente:
        return


def etat_cellule(instance: dict[str, Any] | None, spark: dict[str, Any]) -> bool | None:
    """L'`eth0` porte-t-il les clés d'un Spark filtré ? `None` sans cellule lisible."""
    if not instance:
        return None
    devices = instance.get("devices") or instance.get("expanded_devices") or {}
    nic = devices.get("eth0") or {}
    return all(str(nic.get(k, "")) == v for k, v in cles_eth0(spark["id"]).items())


# --- la récupération d'une archive (§78.15) -------------------------------------------

#: Les clés `security.acls*` de l'`eth0` : ce qu'une cellule importée doit perdre si son Spark n'est pas filtré.
CLES_ACL = tuple(cles_eth0("x"))


def preparer_import(connection: sqlite3.Connection, incus, ancien_id: str, nouvel_id: str,
                    regles_fiche: list[dict[str, Any]]) -> str | None:
    """AVANT l'import : l'`eth0` exporté d'un Spark filtré nomme `spark-socle` et l'ACL de l'ORIGINAL.

    Le socle est reposé. L'ACL de l'original l'est aussi, avec les règles de la
    fiche, quand rien ne la garantit présente : une reprise sous la même
    identité, ou un original qui n'est plus au registre (détruit, ou d'une autre
    Forge). Rend le nom d'une ACL PROVISOIRE à retirer après l'import, ou `None`.
    Lève `IncusError`.
    """
    incus.put_network_acl(ACL_SOCLE, corps_acl(socle(connection), "Spark : le socle de sortie de la Forge"))
    present = connection.execute("SELECT 1 FROM spark WHERE id = ?", (ancien_id,)).fetchone()
    if ancien_id != nouvel_id and present:
        return None
    incus.put_network_acl(nom_acl(ancien_id), corps_acl(
        [{"label": "", "destination": None, "ports": None, **r} for r in regles_fiche],
        "Spark : l'ACL d'une archive, le temps d'une récupération"))
    return None if ancien_id == nouvel_id else nom_acl(ancien_id)


def apres_import(connection: sqlite3.Connection, incus, spark: dict[str, Any], provisoire: str | None) -> str:
    """APRÈS la fiche : l'`eth0` porte ce que le REGISTRE dit, plus ce que l'original portait.

    Filtré : les clés du NOUVEAU Spark. Non filtré : aucune clé d'ACL. L'ACL
    provisoire est ensuite retirée. Rend une phrase pour le rapport ; lève
    `IncusError` si l'`eth0` n'a pas pu être remis.
    """
    poser_acl(connection, incus, spark)
    if filtre(spark):
        incus.update_device_config(spark["incus_name"], "eth0", cles_eth0(spark["id"]))
        phrase = "sortie filtrée : le socle et les règles du Spark, le reste refusé"
    else:
        incus.unset_device_keys(spark["incus_name"], "eth0", list(CLES_ACL))
        phrase = "sortie non filtrée, comme l'original"
    if provisoire:
        try:
            incus.delete_network_acl(provisoire)
        except InstanceAbsente:
            pass
        except IncusError as erreur:
            return f"{phrase} ; l'ACL provisoire {provisoire} n'a pas pu être retirée ({erreur}) : elle n'est attachée à rien"
    return phrase


# --- la réconciliation au démarrage (SPK-202) --------------------------------------------------------


def reconcilier(connection: sqlite3.Connection, incus) -> dict[str, Any]:
    """Au démarrage : chaque Spark filtré porte son filtre (§78.5 bis, §78.11, temps 1).

    Pour chaque Spark qui a une cellule : le socle et son ACL sont reposés (ce qui ne coûte rien et crée ce
    qui manque), puis, si le Spark est filtré et que son `eth0` ne porte pas les trois clés, elles y sont
    attachées. Une entrée d'audit `egress.reconcile` par Spark rattrapé ; un échec d'Incus est journalisé avec
    sa raison (`error`) et n'arrête ni le démarrage ni les autres Sparks. Une cellule déjà à jour n'est ni
    touchée ni journalisée. Incus injoignable : rien n'est conclu.
    """
    try:
        instances = {i.get("name"): i for i in incus.instances()}
    except IncusError as erreur:
        return {"readable": False, "error": str(erreur), "attached": [], "failed": []}
    attaches: list[str] = []
    echecs: list[dict[str, str]] = []
    lignes = connection.execute("SELECT * FROM spark WHERE incus_name IS NOT NULL ORDER BY name").fetchall()
    for spark in (dict(r) for r in lignes):
        instance = instances.get(spark["incus_name"])
        if instance is None:
            continue
        try:
            poser_acl(connection, incus, spark)
            if not filtre(spark) or etat_cellule(instance, spark):
                continue
            incus.update_device_config(spark["incus_name"], "eth0", cles_eth0(spark["id"]))
        except (IncusError, InstanceAbsente) as erreur:
            echecs.append({"spark": spark["name"], "error": str(erreur)})
            audit.record(connection, None, "egress.reconcile", "error",
                         f"Le filtre de sortie n'a pas pu être attaché au Spark « {spark['name']} » : {erreur}",
                         target_type="spark", target_id=spark["id"], actor_class="runtime")
            continue
        attaches.append(spark["name"])
        audit.record(connection, None, "egress.reconcile", "ok",
                     f"Filtre de sortie attaché à la cellule du Spark « {spark['name']} » : le socle et ses sorties, "
                     "le reste refusé.", target_type="spark", target_id=spark["id"], actor_class="runtime")
    return {"readable": True, "attached": attaches, "failed": echecs}
