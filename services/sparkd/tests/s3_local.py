"""Un vrai S3 local pour les preuves : MinIO éphémère, comptes restreints, TLS auto-signé.

@spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.13 (MinIO, le S3 de développement et de preuve),
      §67.6 (les comptes restreints dont chaque cause typée se prouve)

C'est le même MinIO, aux mêmes versions épinglées, que `e2e/s3/minio.mjs` (SPK-160). Il ne sert qu'aux
preuves : MinIO est sous AGPLv3 (CLAUDE.md §19), il n'est ni distribué ni installé avec le produit.
Les identifiants sont JETABLES et ne valent que sur la boucle locale de ce poste ; aucun secret réel.
Aucune variable d'environnement : les adresses sont rendues par les fixtures.
"""

from __future__ import annotations

import datetime as dt
import ipaddress
import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

IMAGE_MINIO = "quay.io/minio/minio:RELEASE.2025-04-22T22-12-26Z"
IMAGE_MC = "quay.io/minio/mc:RELEASE.2025-04-16T18-13-26Z"
ADMIN = ("spk161root", "spk161-jetable-pass")
BUCKET = "spk161"

LECTURE = ["s3:GetBucketLocation", "s3:ListBucket", "s3:GetObject"]
PARTS = ["s3:AbortMultipartUpload", "s3:ListMultipartUploadParts", "s3:ListBucketMultipartUploads"]
COMPTES = {
    "lecteur": LECTURE,
    "sanssuppr": [*LECTURE, "s3:PutObject", *PARTS],
    "sansliste": ["s3:GetBucketLocation", "s3:GetObject", "s3:PutObject", "s3:DeleteObject", *PARTS],
    "sanslecture": ["s3:GetBucketLocation", "s3:ListBucket", "s3:PutObject", "s3:DeleteObject", *PARTS],
    "sansparts": [*LECTURE, "s3:PutObject", "s3:DeleteObject"],
}
MOT_DE_PASSE = "compte-jetable-12345"


def docker_pret() -> bool:
    if not shutil.which("docker"):
        return False
    r = subprocess.run(["docker", "info"], capture_output=True, timeout=30)
    return r.returncode == 0


def image_presente(image: str) -> bool:
    return subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode == 0


def port_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@dataclass
class Minio:
    nom: str
    port: int
    tls: bool = False

    @property
    def url(self) -> str:
        return f"{'https' if self.tls else 'http'}://127.0.0.1:{self.port}"


def demarrer(nom: str, *, extra: list[str] | None = None, tls: bool = False) -> Minio:
    subprocess.run(["docker", "rm", "-f", nom], capture_output=True)
    port = port_libre()
    r = subprocess.run(
        ["docker", "run", "-d", "--rm", "--name", nom, "--memory", "768m", "-p", f"127.0.0.1:{port}:9000",
         "-e", f"MINIO_ROOT_USER={ADMIN[0]}", "-e", f"MINIO_ROOT_PASSWORD={ADMIN[1]}",
         *(extra or []), IMAGE_MINIO, "server", "/data"], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"{nom} : {r.stderr.strip()}")
    return Minio(nom, port, tls)


def vivant(minio: Minio, secondes: int = 40) -> bool:
    import ssl
    contexte = ssl._create_unverified_context() if minio.tls else None
    for _ in range(secondes):
        try:
            with urllib.request.urlopen(f"{minio.url}/minio/health/live", timeout=2, context=contexte) as r:
                if r.status == 200:
                    return True
        except Exception:  # noqa: BLE001 — il démarre : on réessaie
            pass
        time.sleep(1)
    return False


def mc(minio: Minio, script: str) -> str:
    entete = f"set -e\nmc alias set l http://127.0.0.1:{minio.port} {ADMIN[0]} {ADMIN[1]} >/dev/null\n"
    r = subprocess.run(["docker", "run", "--rm", "--network", "host", "--entrypoint", "/bin/sh", IMAGE_MC,
                        "-c", entete + script], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"mc a échoué : {r.stderr.strip()}")
    return r.stdout


def preparer_comptes(minio: Minio) -> None:
    """Un bucket, et un compte par droit retiré — chacun prouve UNE cause typée de la batterie."""
    lignes = [f"mc mb --ignore-existing l/{BUCKET} >/dev/null"]
    for nom, actions in COMPTES.items():
        politique = json.dumps({"Version": "2012-10-17", "Statement": [{
            "Effect": "Allow", "Action": actions,
            "Resource": [f"arn:aws:s3:::{BUCKET}", f"arn:aws:s3:::{BUCKET}/*"]}]})
        lignes += [
            f"printf '%s' '{politique}' > /tmp/{nom}.json",
            f"mc admin user add l {nom} {MOT_DE_PASSE} >/dev/null",
            f"mc admin policy create l {nom} /tmp/{nom}.json >/dev/null",
            f"mc admin policy attach l {nom} --user {nom} >/dev/null",
        ]
    mc(minio, "\n".join(lignes))


def retirer(*noms: str) -> None:
    for nom in noms:
        subprocess.run(["docker", "rm", "-f", nom], capture_output=True)


def certificat_auto_signe(dossier: Path) -> Path:
    """Un certificat valable pour 127.0.0.1, auto-signé : `dossier/public.crt` et `private.key`."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    cle = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    nom = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "127.0.0.1")])
    maintenant = dt.datetime.now(dt.timezone.utc)
    certificat = (x509.CertificateBuilder().subject_name(nom).issuer_name(nom).public_key(cle.public_key())
                  .serial_number(x509.random_serial_number())
                  .not_valid_before(maintenant - dt.timedelta(minutes=5))
                  .not_valid_after(maintenant + dt.timedelta(days=30))
                  .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]),
                                 critical=False)
                  .sign(cle, hashes.SHA256()))
    dossier.mkdir(parents=True, exist_ok=True)
    (dossier / "public.crt").write_bytes(certificat.public_bytes(serialization.Encoding.PEM))
    (dossier / "private.key").write_bytes(cle.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
        serialization.NoEncryption()))
    os.chmod(dossier / "public.crt", 0o644)
    os.chmod(dossier / "private.key", 0o644)   # MinIO tourne sous un autre utilisateur dans le conteneur
    return dossier
