#!/bin/sh
# @spec docs/BACKLOG.md#SPK-119 · docs/DAT.md §46.8 (un compte par usage : les noms, la
#       configuration de chacun, ce que la mesure du 2026-11-28 impose au secours), §46.7.2,
#       §46.7.1 (la ceinture serveur) · docs/PROD_MIGRATIONS.md OP-10 (l'opération qui le pose)
#
# Produit le fragment `sshd_config` des deux comptes par usage de la Forge : un compte de REBOND
# (rejoint les cellules sur le seul port 22, rien d'autre) et un compte de SECOURS (joint la socket
# de `sparkd`, sans commande ni terminal).
#
# Pourquoi un script plutôt qu'un fragment à recopier : la configuration d'un compte est un
# ensemble de mots dont UN seul oublié ouvre une porte en silence — et le secours, lui, casse en
# silence quand on le ferme trop : MESURÉ (§46.8), `AllowTcpForwarding no` comme `PermitOpen none`
# lui retirent aussi sa socket. Le script produit les deux comptes d'un même geste, et le contrôle
# `SSH-COMPTES` du préflight relit ce que `sshd` en applique VRAIMENT.
#
# Le script n'ÉCRIT nulle part, ne crée aucun compte et ne touche à aucune machine : il rend le
# fragment sur la sortie standard. Le poser et créer les comptes est un geste humain
# (`CLAUDE.md` §9), et le contrat de déploiement (OP-10) dit comment.

set -eu

usage() {
  cat >&2 <<'AIDE'
Usage : comptes-forge.sh [--rebond <compte>] [--secours <compte>]

  --rebond <compte>   le compte de rebond      (défaut spark-rebond)
  --secours <compte>  le compte de secours     (défaut spark-secours)
  --help              cette aide

Rend sur la sortie standard le fragment à poser dans
/etc/ssh/sshd_config.d/91-spark-comptes.conf de la Forge — après le 90-spark.conf de
l'installation. N'écrit rien nulle part et ne crée aucun compte.

Les deux comptes sont deux usages, donc deux comptes (docs/DAT.md §46.8) :
  rebond   PermitOpen *:22 ; ni socket, ni commande, ni terminal.
  secours  joint la socket de sparkd : AllowTcpForwarding ET AllowStreamLocalForwarding en
           « local », sans PermitOpen. Il atteint donc tout ce que la Forge écoute : c'est le
           compte de l'installateur (§45.5), et cela se dit.
AIDE
}

rebond=spark-rebond
secours=spark-secours

while [ $# -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --rebond|--secours)
      [ $# -ge 2 ] || { echo "$1 attend un nom de compte." >&2; usage; exit 2; }
      if [ "$1" = "--rebond" ]; then rebond=$2; else secours=$2; fi
      shift 2 ;;
    *) echo "Argument inconnu : $1" >&2; usage; exit 2 ;;
  esac
done

# Un nom de compte, tel qu'`useradd` l'accepte : il entre tel quel dans un « Match User », et un nom
# qui porte un espace, un point-virgule ou un saut de ligne y écrirait une autre directive.
valider() {
  nom=$2
  case "$nom" in
    ''|[!a-z_]*|*[!a-z0-9_-]*)
      echo "« $nom » n'est pas un nom de compte valide ($1) : minuscules, chiffres, « _ » et « - », sans commencer par un chiffre ou un tiret." >&2
      exit 1 ;;
  esac
  [ "${#nom}" -le 32 ] || { echo "« $nom » dépasse 32 caractères ($1)." >&2; exit 1; }
}
valider rebond "$rebond"
valider secours "$secours"
[ "$rebond" != "$secours" ] || {
  echo "Le rebond et le secours sont deux usages : il leur faut deux comptes, pas « $rebond » deux fois." >&2
  exit 1
}

cat <<FRAGMENT
# Les comptes par usage de la Forge — docs/DAT.md §46.8 (SPK-119).
# Produit par scripts/comptes-forge.sh ; à poser dans /etc/ssh/sshd_config.d/91-spark-comptes.conf.
# Un « Match » s'arrête à la fin de ce fichier : rien ci-dessous ne devient général.

# Le REBOND : atteint les cellules sur le port 22 et rien d'autre. Ni socket UNIX (c'est ce qui
# ferme l'accès à Incus en root, §46.7.1), ni commande, ni terminal.
Match User $rebond
    AuthenticationMethods publickey
    PermitOpen *:22
    AllowTcpForwarding local
    AllowStreamLocalForwarding no
    PermitTTY no
    X11Forwarding no
    AllowAgentForwarding no
    PermitTunnel no
    ForceCommand /usr/sbin/nologin

# Le SECOURS : joint /run/sparkd/secours.sock. AUCUN PermitOpen, et le TCP reste « local » : fermer
# l'un ou l'autre lui ferme aussi sa socket (mesuré, §46.8). Il atteint donc tout ce que la Forge
# écoute — c'est le compte de l'installateur (§45.5). Sa restriction est ailleurs : ni commande, ni
# terminal, et la socket de secours n'accepte que le groupe de secours (§64.4).
Match User $secours
    AuthenticationMethods publickey
    AllowTcpForwarding local
    AllowStreamLocalForwarding local
    PermitTTY no
    X11Forwarding no
    AllowAgentForwarding no
    PermitTunnel no
    ForceCommand /usr/sbin/nologin
FRAGMENT
