/**
 * Le côté PROPRIÉTAIRE d'un domaine tenu hors du compte, lu dans le DNS public.
 *
 * @spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.4 (la coupure de zone, les serveurs qui font
 *       autorité, et eux seuls ; les cinq états ; l'`ALIAS` invisible de l'extérieur), §82.11 (le
 *       doublon `SPARK_DNS_RESOLVER` remplace TOUS les serveurs que cette lecture interroge) ·
 *       §38.9.2 révisé (l'exception du côté propriétaire)
 *
 * Le fournisseur du compte ne sait rien de la zone du propriétaire : la seule source est le DNS
 * public. Mais un résolveur sert son cache — 2940 s mesurées sur `app.lumissoly.com` le
 * 2026-12-19 —, et l'écran dirait ce qui était posé il y a une heure. La question est donc posée
 * aux serveurs qui font AUTORITÉ pour la zone.
 *
 * Ce module ne lit jamais notre côté (l'ancre) : il se lit chez le fournisseur (§38.9.1).
 */

import { Resolver } from 'node:dns/promises';

import { DnsError, normaliser } from './dns.js';

/** Le délai d'une requête : un nom ne retient pas l'écran des autres (§82.4). */
export const DELAI_MS = 3000;

const NOM = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** « Rien de ce type ici » et « ce nom n'existe pas » ne sont pas des pannes. */
const VIDE = new Set(['ENODATA']);
const INEXISTANT = new Set(['ENOTFOUND']);

/** La raison d'une lecture impossible, dite pour l'écran (§82.4 : `illisible`). */
function raisonDe(erreur, delai) {
  switch (erreur?.code) {
    case 'ETIMEOUT':
      return `délai dépassé (${delai} ms) : le serveur interrogé n'a pas répondu`;
    case 'ESERVFAIL':
      return 'le serveur a répondu SERVFAIL (échec de résolution chez lui)';
    case 'EREFUSED':
      return 'le serveur a refusé de répondre pour ce nom';
    case 'ECONNREFUSED':
      return 'serveur injoignable (connexion refusée)';
    default:
      return `lecture impossible (${erreur?.code ?? erreur?.message ?? 'erreur inconnue'})`;
  }
}

class Illisible extends Error {}

/** Une requête, dont « vide » rend `[]` et « inexistant » rend `null`. */
async function interroger(resolveur, methode, nom, delai) {
  try {
    return await resolveur[methode](nom);
  } catch (erreur) {
    if (VIDE.has(erreur?.code)) return [];
    if (INEXISTANT.has(erreur?.code)) return null;
    throw new Illisible(raisonDe(erreur, delai));
  }
}

/**
 * Ce que porte `domaine` chez ceux qui font autorité pour sa zone.
 *
 * `serveurs` : le doublon d'épreuve (§82.11), `['<ip>:<port>']`. Posé, il remplace TOUS les
 * serveurs : ceux du poste pour la coupure de zone, et ceux de la zone pour la question. Absent,
 * le cas normal, les résolveurs du poste trouvent la zone et ses serveurs, puis ces seuls serveurs
 * sont interrogés.
 *
 * Rend `{domain, zone, apex, serveurs, etat, cible?, adresses?, raison?}`, `etat` parmi `cname`,
 * `adresse`, `absent`, `inexistant`, `illisible`. Ne lève que pour un nom mal formé, avant toute
 * requête.
 */
export async function releverProprietaire(domaine, {
  serveurs = null, delai = DELAI_MS, fabrique = (options) => new Resolver(options),
} = {}) {
  const d = normaliser(domaine);
  if (!NOM.test(d)) {
    throw new DnsError(`Domaine « ${domaine} » invalide : attendu un nom d'hôte complet.`);
  }
  const base = fabrique({ timeout: delai, tries: 1 });
  if (serveurs?.length) base.setServers(serveurs);
  const rendu = { domain: d, zone: null, apex: false, serveurs: [] };

  try {
    // 1. La coupure de zone. Un nom qui porte un CNAME n'est pas un apex (RFC 1034 §3.6.2) : on
    //    part de son parent. Sans cette garde, une requête NS sur le nom peut rendre les serveurs
    //    de la zone de la CIBLE, et l'on interrogerait la mauvaise zone.
    const alias = await interroger(base, 'resolveCname', d, delai);
    const labels = d.split('.');
    let hotes = [];
    for (let i = alias?.length ? 1 : 0; i <= labels.length - 2; i += 1) {
      const candidate = labels.slice(i).join('.');
      const ns = await interroger(base, 'resolveNs', candidate, delai);
      if (ns?.length) {
        rendu.zone = candidate;
        hotes = ns.map(normaliser).sort();
        break;
      }
    }
    if (!rendu.zone) {
      return { ...rendu, etat: 'illisible',
               raison: 'aucun serveur ne fait autorité pour ce nom : sa zone est introuvable' };
    }
    rendu.apex = rendu.zone === d;
    rendu.serveurs = hotes;

    // 2. Les adresses de ces serveurs. Avec le doublon, elles sont lues — c'est la même chaîne —,
    //    mais c'est le doublon qui répond à la question.
    const adresses = [];
    for (const hote of hotes) {
      adresses.push(...((await interroger(base, 'resolve4', hote, delai)) ?? []));
    }
    const autorite = serveurs?.length ? serveurs : adresses;
    if (!autorite.length) {
      return { ...rendu, etat: 'illisible',
               raison: `les serveurs de la zone « ${rendu.zone} » n'ont pas d'adresse lisible` };
    }

    // 3. La question, à eux seuls.
    const auth = fabrique({ timeout: delai, tries: 1 });
    auth.setServers(autorite);
    const cname = await interroger(auth, 'resolveCname', d, delai);
    if (cname === null) return { ...rendu, etat: 'inexistant' };
    if (cname.length) return { ...rendu, etat: 'cname', cible: normaliser(cname[0]) };
    const v4 = await interroger(auth, 'resolve4', d, delai);
    const v6 = await interroger(auth, 'resolve6', d, delai);
    if (v4 === null && v6 === null) return { ...rendu, etat: 'inexistant' };
    const toutes = [...(v4 ?? []), ...(v6 ?? [])];
    return toutes.length ? { ...rendu, etat: 'adresse', adresses: toutes }
                         : { ...rendu, etat: 'absent' };
  } catch (erreur) {
    if (!(erreur instanceof Illisible)) throw erreur;
    return { ...rendu, etat: 'illisible', raison: erreur.message };
  }
}
