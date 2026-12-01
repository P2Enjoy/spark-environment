"""Le veilleur des analyses de sécurité : chaque rapport au journal, une alerte aux seules transitions.

@spec docs/BACKLOG.md#SPK-201 · docs/DAT.md §79.9 (un fil de sparkd lit chaque
      nouveau rapport ; `forge.scan_result` pour chacun, acteur `analyse`,
      classe `runtime` ; `forge.scan_detection`, `forge.scan_clean`,
      `forge.scan_failed`, `forge.scan_stale` aux transitions seulement ; le
      message ne porte jamais un chemin de fichier) · §75.7 (le patron : une
      transition, pas un relevé) · §47.2, §47.4, §47.5 (la liste fermée, ce que
      l'envoi porte, un canal muet ne fait jamais échouer la lecture)

Ce fil n'a pas d'état à lui. Ce qui a déjà été lu se relit dans le JOURNAL : la
dernière ligne `forge.scan_result` nomme le dernier rapport traité, et la dernière
`forge.scan_stale` la date des signatures déjà signalées comme périmées. Un
redémarrage de sparkd reprend donc là où il s'était arrêté, sans table ni fichier
de plus — et sans réalerter.

L'analyseur n'a pas de réseau (§79.4) : c'est ici, dans sparkd, que l'alerte part,
par le seul chemin du journal (§47.1).
"""

from __future__ import annotations

import json
import sqlite3
import threading

from . import analyses, audit

ACTEUR = "analyse"

#: §79.9 : les quatre transitions qui notifient (`notification.RUNTIME_NOTIFIABLES`),
#: et la ligne qui n'alerte jamais.
RESULTAT = "forge.scan_result"
DETECTION = "forge.scan_detection"
RETABLI = "forge.scan_clean"
ECHEC = "forge.scan_failed"
PERIMEES = "forge.scan_stale"

#: Un rapport par minute au plus se lit : l'analyse la plus courte dure une minute.
PAS = 60.0

#: Les signatures nommées dans un message, au plus : le message est borné (§21.4).
SIGNATURES_NOMMEES = 5


def _derniere(connection: sqlite3.Connection, action: str) -> dict | None:
    ligne = connection.execute(
        "SELECT payload FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1", (action,)).fetchone()
    if ligne is None:
        return None
    try:
        payload = json.loads(ligne[0] or "{}")
    except ValueError:
        return {}
    return payload if isinstance(payload, dict) else {}


def _cle(constat: dict) -> tuple:
    """Une détection est « la même » d'un rapport à l'autre : outil, cible, chemin, signature (§79.9)."""
    return (constat.get("outil"), constat.get("cible"), constat.get("chemin"),
            constat.get("signature") or constat.get("motif"))


def _cibles(constats: list[dict]) -> list[str]:
    return sorted({str(c.get("cible") or "forge") for c in constats})


def _type(rapport: dict) -> str:
    return "complète" if rapport.get("type") == "complete" else "rapide"


def message_detection(rapport: dict, nouvelles: list[dict], total: int) -> str:
    """La Forge le dit par sa ligne ; le message : le type, le compte, les cibles, les signatures.

    **Jamais un chemin** (§79.9, §47.4) : un chemin dit ce que contient le disque
    d'un locataire, et l'alerte part hors de la Forge.
    """
    signatures = sorted({str(c.get("signature") or c.get("motif") or "") for c in nouvelles} - {""})
    nommees = ", ".join(signatures[:SIGNATURES_NOMMEES]) + (" …" if len(signatures) > SIGNATURES_NOMMEES else "")
    return (f"Analyse {_type(rapport)} : {len(nouvelles)} nouvelle(s) détection(s) sur {total}, "
            f"cibles {', '.join(_cibles(nouvelles))} ; {nommees}.")[:500]


def traiter(connection: sqlite3.Connection, rapport: dict, precedent: dict | None) -> list[str]:
    """Inscrit la ligne d'un rapport et ses transitions ; rend les actions inscrites."""
    inscrites = []

    def inscrire(action: str, message: str, payload: dict) -> None:
        audit.record(connection, ACTEUR, action, "ok", message[:500], target_type="forge",
                     target_id=rapport.get("id"), payload=payload, actor_class=audit.RUNTIME)
        inscrites.append(action)

    detections = rapport.get("detections") or []
    total = int((rapport.get("nombres") or {}).get("detections", len(detections)))
    base = {"report": rapport.get("id"), "scan_type": rapport.get("type")}
    inscrire(RESULTAT, f"Analyse {_type(rapport)} : {rapport.get('statut')}, {total} détection(s).",
             {**base, "status": rapport.get("statut"), "detections": total})

    avant = {_cle(c) for c in (precedent or {}).get("detections") or []}
    nouvelles = [c for c in detections if _cle(c) not in avant]
    if nouvelles:
        inscrire(DETECTION, message_detection(rapport, nouvelles, total),
                 {**base, "detections": total})
    elif not detections and avant:
        inscrire(RETABLI, f"Analyse {_type(rapport)} : plus aucune détection.", base)
    if rapport.get("statut") == "echec" and (precedent or {}).get("statut") != "echec":
        erreurs = "; ".join(str(e) for e in rapport.get("erreurs") or [])
        inscrire(ECHEC, f"Analyse {_type(rapport)} en échec : {erreurs or 'cause non dite'}.", base)
    return inscrites


def un_pas(connection: sqlite3.Connection, lecteur: analyses.Lecteur) -> list[str]:
    """Lit les rapports pas encore traités, du plus ancien au plus récent ; puis les signatures."""
    inscrites: list[str] = []
    resumes = list(reversed(analyses.liste(lecteur)))           # du plus ancien au plus récent
    dernier_traite = (_derniere(connection, RESULTAT) or {}).get("report")
    for rang, resume in enumerate(resumes):
        if dernier_traite and str(resume["id"]) <= str(dernier_traite):
            continue
        rapport = analyses.rapport(lecteur, str(resume["id"]))
        if rapport is None:
            continue
        # Le précédent du même type, parmi ceux que la Forge garde encore.
        precedent = next((analyses.rapport(lecteur, str(r["id"])) for r in reversed(resumes[:rang])
                          if r.get("type") == resume.get("type")), None)
        inscrites += traiter(connection, rapport, precedent)

    signatures = analyses.etat_signatures(lecteur)
    if signatures.get("installe") and signatures.get("perimees"):
        deja = _derniere(connection, PERIMEES)
        if deja is None or deja.get("mise_a_jour") != signatures.get("mise_a_jour"):
            age = signatures.get("age_jours")
            audit.record(connection, ACTEUR, PERIMEES, "ok",
                         ("Signatures de l'antivirus : aucune base." if age is None else
                          f"Signatures de l'antivirus mises à jour il y a {age} jours, au-delà de "
                          f"{signatures.get('seuil_jours')}."),
                         target_type="forge", payload={"mise_a_jour": signatures.get("mise_a_jour")},
                         actor_class=audit.RUNTIME)
            inscrites.append(PERIMEES)
    return inscrites


class VeilleurAnalyses(threading.Thread):
    """Le fil `sparkd-analyses`, sur le patron des sondes (§75.8) : sa connexion, une panne comptée et reprise."""

    def __init__(self, *, ouvrir, lecteur=None, pas: float = PAS):
        super().__init__(name="sparkd-analyses", daemon=True)
        self._ouvrir = ouvrir
        self._lecteur = lecteur or analyses.Lecteur()
        self.pas = pas
        self._arret = threading.Event()
        self.erreurs = 0
        self.dernier: list[str] | None = None

    def arreter(self) -> None:
        self._arret.set()

    def un_pas(self) -> list[str] | None:
        """Ne lève jamais : un registre indisponible ou un rapport illisible se reprend au pas suivant."""
        connection = None
        try:
            connection = self._ouvrir()
            with connection:
                self.dernier = un_pas(connection, self._lecteur)
            return self.dernier
        except Exception:  # noqa: BLE001 — le fil survit, l'erreur est comptée
            self.erreurs += 1
            return None
        finally:
            if connection is not None:
                connection.close()

    def run(self) -> None:
        while not self._arret.is_set():
            self.un_pas()
            self._arret.wait(self.pas)
