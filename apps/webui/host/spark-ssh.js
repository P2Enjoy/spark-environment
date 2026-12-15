/**
 * La cible SSH d'un Spark : la seule façon dont la console nomme une cellule à
 * OpenSSH.
 *
 * @spec docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 point 3 (les connexions que
 *       la console lance), §81.3 (l'identifiant, pas l'adresse), §81.4 (hors
 *       motif, aucune connexion, et le refus est nommé), §81.5 (la vérification
 *       de la clé d'hôte n'est jamais désactivée)
 *
 * L'adresse privée n'identifie pas une cellule : toutes les Forges ont le même
 * réseau `10.77.0.0/24`, et le registre reprend les adresses libérées. Joindre
 * `root@10.77.0.17` fait retenir la clé d'hôte sous `10.77.0.17`, et deux
 * cellules de deux Forges s'y écrasent — mesuré le 2026-12-15 (§81.1).
 * `HostKeyAlias=spark-<id>` la fait retenir sous l'identifiant du registre.
 *
 * Le même alias que celui des commandes que sparkd compose
 * (`briefing.alias_cle_hote`) : une clé apprise par le terminal de la console
 * vaut pour la commande copiée depuis la section Accès, et inversement.
 */

/** Le motif d'un identifiant de Spark admis dans une ligne de commande (§81.4). */
export const ID_ALIAS_VALIDE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Le refus de composer une cible : jamais une connexion sans alias (§81.4). */
export class CibleSshError extends Error {}

/** Le nom sous lequel OpenSSH retient la clé d'hôte du Spark, ou `null`. */
export function aliasCleHote(id) {
  return typeof id === 'string' && ID_ALIAS_VALIDE.test(id) ? `spark-${id}` : null;
}

/**
 * Les derniers arguments de `ssh` vers un Spark : l'alias, puis `compte@adresse`.
 *
 * Lève `CibleSshError` si le Spark n'a pas d'identifiant valide : retomber sur
 * l'adresse seule ramènerait, en silence, le défaut que ce module corrige.
 */
export function cibleSsh(spark, compte) {
  const alias = aliasCleHote(spark?.id);
  if (!alias) {
    throw new CibleSshError(
      `Le Spark « ${spark?.name ?? '?'} » n’a pas d’identifiant de registre valide : `
      + 'aucune connexion SSH ne part, la clé d’hôte ne pourrait pas être retenue '
      + 'sous son nom (DAT §81.4).');
  }
  return ['-o', `HostKeyAlias=${alias}`, `${compte}@${spark.ipv4_address}`];
}
