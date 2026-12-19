/**
 * Quels conteneurs n'ont pas encore l'environnement actuel : le repère
 * « À recréer ».
 *
 * @spec docs/BACKLOG.md#SPK-211 (tranche B) · docs/DAT.md §43.7 bis.1 (« lit ce
 *       fichier » : le `env_file:` de sa définition, lu par `compose config
 *       --no-env-resolution`, qui ne rend aucune valeur), §43.7 bis.2 (`changed_at`
 *       vient de `sparkd`), §43.7 bis.3 (les trois conditions, les cinq états, la
 *       relecture au plus une fois par minute et par projet) · §37.7.5 (les
 *       étiquettes de Compose, relues comme pour recréer)
 *
 * Deux lectures de plus que l'inventaire, et elles ne peuvent pas le faire
 * échouer : si l'une rate, le repère est INDÉTERMINÉ, jamais « à jour ». Ne pas
 * avoir vérifié n'est pas avoir vérifié.
 *
 * Aucune VALEUR ne traverse le tunnel : la création des conteneurs et leurs
 * étiquettes d'un côté, les CHEMINS lus par `env_file:` de l'autre. C'est la
 * raison de `--no-env-resolution` — sans lui, Compose lit les fichiers et rend
 * les secrets en clair (mesuré, §43.7 bis.1).
 */

import { ETIQUETTES_COMPOSE, composeDe, lancer, quoter } from './docker.js';

export const A_RECREER = 'a_recreer';
export const A_JOUR = 'a_jour';
export const SANS_LECTURE = 'sans_lecture';
export const HORS_COMPOSE = 'hors_compose';
export const INDETERMINE = 'indetermine';

/** Les deux fichiers qu'un service lit par `env_file:` (§43.5.2). */
export const FICHIERS = { variables: '/etc/spark/env', secrets: '/run/spark/secrets' };

/** §43.7 bis.3 : une définition change avec un fichier de composition, pas toutes les cinq secondes. */
export const DUREE_DEFINITIONS = 60_000;

/**
 * La création et les étiquettes de TOUS les conteneurs, en une commande.
 *
 * `.Created` de `inspect`, à la nanoseconde, et non `CreatedAt` de `ps`, à la
 * seconde : une recréation lancée juste après l'écriture crée son conteneur dans
 * la même seconde. `xargs -r` : un Spark sans conteneur ne lance pas un
 * `inspect` sans argument, qui échouerait.
 */
export const CREATIONS = 'docker container ls -aq --no-trunc | xargs -r docker container inspect --format '
  + "'{{.Name}}\t{{.Created}}"
  + ETIQUETTES_COMPOSE.map((e) => `\t{{index .Config.Labels "${e}"}}`).join('')
  + "'";

/** Découpe la sortie de `CREATIONS` : nom → `{ created, compose }`. */
export function analyserCreations(sortie) {
  const par = new Map();
  for (const brute of String(sortie ?? '').split('\n')) {
    const ligne = brute.trimEnd();
    if (!ligne.trim()) continue;
    const [nom, creation, ...etiquettes] = ligne.split('\t');
    const name = String(nom ?? '').replace(/^\//, '');
    if (!name || !creation) continue;
    par.set(name, { created: creation, compose: composeDe(etiquettes) });
  }
  return par;
}

/**
 * La lecture des définitions d'UN projet, sans aucune valeur (§43.7 bis.1).
 *
 * Les mêmes options que la recréation (§37.7.5) — le même projet, lu depuis le
 * même répertoire, avec le même fichier de substitution —, chaque valeur citée :
 * ce sont des données du locataire, et elles traversent un `ssh`.
 */
export function commandeDefinitions(compose) {
  return ['docker compose', `-p ${quoter(compose.project)}`,
    `--project-directory ${quoter(compose.workingDir)}`,
    ...compose.configFiles.map((f) => `-f ${quoter(f)}`),
    ...(compose.envFiles ?? []).map((f) => `--env-file ${quoter(f)}`),
    'config --no-env-resolution --format json'].join(' ');
}

/**
 * Service → ensemble des chemins nommés par son `env_file:`, ou `null`.
 *
 * Compose rend une liste d'objets `{path, required}` (mesuré, v5.8.1) ; une
 * chaîne ou une liste de chaînes est acceptée aussi, pour ne pas dépendre d'une
 * version. Une sortie qui n'est pas du JSON de Compose rend `null` : on ne devine
 * pas une définition.
 */
export function lecturesDe(sortie) {
  let doc;
  try { doc = JSON.parse(String(sortie ?? '')); } catch { return null; }
  if (!doc || typeof doc !== 'object' || typeof doc.services !== 'object' || !doc.services) {
    return null;
  }
  const par = new Map();
  for (const [service, def] of Object.entries(doc.services)) {
    const brut = def?.env_file;
    const liste = brut == null ? [] : (Array.isArray(brut) ? brut : [brut]);
    const chemins = new Set();
    for (const element of liste) {
      const chemin = typeof element === 'string' ? element : element?.path;
      if (typeof chemin === 'string' && chemin) chemins.add(chemin);
    }
    par.set(service, chemins);
  }
  return par;
}

/**
 * Un instant ISO 8601 en microsecondes depuis l'époque, ou `null`.
 *
 * `Date.parse` s'arrête à la milliseconde, et Docker rend la nanoseconde : on lit
 * la fraction soi-même. Une microseconde depuis l'époque tient exactement dans un
 * nombre flottant (moins de 2^53).
 */
export function instantMicro(iso) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/
    .exec(String(iso ?? '').trim());
  if (!m) return null;
  const secondes = Date.parse(`${m[1]}${m[3] === 'Z' ? 'Z' : m[3]}`);
  if (Number.isNaN(secondes)) return null;
  const fraction = Number((m[2] ?? '').padEnd(6, '0').slice(0, 6));
  return secondes * 1000 + fraction;
}

/**
 * Le repère d'un conteneur (§43.7 bis.3).
 *
 * `lus` : les chemins que sa définition nomme, ou `null` si la définition n'a
 * pas pu être lue. `livraison` : ce que `sparkd` rend (`env_delivery`), ou
 * `undefined` d'un runtime qui ne date pas encore ses dépôts.
 */
export function etatEnv({ creation, lus, livraison }) {
  if (!creation?.compose) return { state: HORS_COMPOSE, reads: [] };
  if (lus == null) {
    return { state: INDETERMINE, reads: [],
             reason: 'La définition de ce service n’a pas pu être lue.' };
  }
  // Les chemins sont ceux que `sparkd` dit avoir déposés : la console n'en
  // garde pas une seconde copie qui pourrait diverger. `FICHIERS` ne sert que
  // face à un runtime qui ne les dit pas encore.
  const chemins = livraison
    ? Object.values(livraison).map((l) => l?.path).filter(Boolean)
    : Object.values(FICHIERS);
  const reads = chemins.filter((chemin) => lus.has(chemin));
  if (!reads.length) return { state: SANS_LECTURE, reads };
  if (!livraison) {
    return { state: INDETERMINE, reads,
             reason: 'Le runtime de cette Forge ne date pas encore ses dépôts '
               + 'd’environnement : mettez-le à jour.' };
  }
  const cree = instantMicro(creation.created);
  if (cree == null) {
    return { state: INDETERMINE, reads,
             reason: 'Docker n’a pas rendu la date de création de ce conteneur.' };
  }
  const enRetard = [];
  let plusRecent = null;
  for (const chemin of reads) {
    const change = Object.values(livraison).find((l) => l?.path === chemin)?.changed_at ?? null;
    const instant = instantMicro(change);
    if (instant != null && cree < instant) {
      enRetard.push(chemin);
      if (!plusRecent || instant > instantMicro(plusRecent)) plusRecent = change;
    }
  }
  // La définition est rendue avec le repère : la confirmation de « Recréer les
  // N » nomme le fichier de composition de chacun (§43.7 bis.4), sans ouvrir
  // l'inspection de chaque conteneur.
  const definition = { project: creation.compose.project, service: creation.compose.service,
                       configFiles: creation.compose.configFiles };
  return enRetard.length
    ? { state: A_RECREER, reads, files: enRetard, changed_at: plusRecent, definition }
    : { state: A_JOUR, reads, definition };
}

/** La clé d'un projet : ce qui, changé, change sa définition. */
function cleProjet(spark, compose) {
  return JSON.stringify([spark, compose.project, compose.workingDir,
                         compose.configFiles, compose.envFiles ?? []]);
}

/**
 * Les définitions relues au plus une fois par `duree` et par projet (§43.7 bis.3).
 *
 * Une lecture RATÉE n'est pas retenue : le passage suivant retente, au lieu de
 * laisser le repère indéterminé pendant une minute pour une panne passagère.
 */
export function creerCacheDefinitions({ duree = DUREE_DEFINITIONS, maintenant = Date.now } = {}) {
  const memo = new Map();
  return {
    lire(cle) {
      const vu = memo.get(cle);
      if (!vu) return undefined;
      if (maintenant() - vu.quand >= duree) { memo.delete(cle); return undefined; }
      return vu.valeur;
    },
    retenir(cle, valeur) { memo.set(cle, { quand: maintenant(), valeur }); },
  };
}

/**
 * Ajoute à un relevé de l'inventaire le champ `env` de chaque conteneur.
 *
 * Le relevé est rendu TEL QUEL quand il n'a pas de conteneur : il n'y a rien à
 * dater. Une panne de la lecture des créations rend chaque conteneur
 * indéterminé ; elle ne fait jamais échouer l'inventaire.
 */
export async function completerEnv(releve, { tunnel, spark, livraison, definitions,
                                             spawn, doublon = null } = {}) {
  if (releve?.state !== 'ok' || !releve.containers?.length) return releve;
  const executer = (commande) => lancer(tunnel, spark, commande, spawn, doublon);

  const lu = await executer(CREATIONS);
  if (lu.code !== 0) {
    const env = { state: INDETERMINE, reads: [],
                  reason: 'La console n’a pas pu lire la création des conteneurs.' };
    return { ...releve, containers: releve.containers.map((c) => ({ ...c, env })) };
  }
  const creations = analyserCreations(lu.sortie);

  // Une lecture par PROJET, pas par conteneur : tous les services d'une pile
  // sortent de la même commande.
  const projets = new Map();
  for (const creation of creations.values()) {
    if (creation.compose) projets.set(cleProjet(spark?.name, creation.compose), creation.compose);
  }
  const lectures = new Map();
  for (const [cle, compose] of projets) {
    let valeur = definitions?.lire(cle);
    if (valeur === undefined) {
      const vu = await executer(commandeDefinitions(compose));
      valeur = vu.code === 0 ? lecturesDe(vu.sortie) : null;
      if (valeur) definitions?.retenir(cle, valeur);
    }
    lectures.set(cle, valeur);
  }

  return {
    ...releve,
    containers: releve.containers.map((c) => {
      const creation = creations.get(c.name);
      if (!creation) {
        return { ...c, env: { state: INDETERMINE, reads: [],
                              reason: 'Ce conteneur est apparu après le relevé de leur création.' } };
      }
      const services = creation.compose
        ? lectures.get(cleProjet(spark?.name, creation.compose)) : null;
      const lus = services ? (services.get(creation.compose.service) ?? new Set()) : null;
      return { ...c, env: etatEnv({ creation, lus, livraison }) };
    }),
  };
}
