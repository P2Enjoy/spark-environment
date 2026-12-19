/**
 * Un domaine tenu ailleurs : son mode, son ancre, la consigne du propriétaire, et son verdict.
 *
 * @spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.2 (le mode se DÉDUIT des zones du compte, jamais
 *       stocké), §82.3 (ce que le propriétaire pose : un CNAME, un ALIAS à l'apex ; le A direct
 *       refusé), §82.5 (les verdicts), §82.6 (l'ancre proposée), §82.7 (l'ancre hors zone, ou à
 *       l'apex d'une zone, refusée)
 *
 * Des fonctions pures : elles reçoivent ce que le fournisseur et le DNS public ont dit, et en
 * tirent un verdict. C'est ce qui les rend éprouvables sans réseau, et ce qui permet à la route
 * d'écriture de l'ancre de rejouer exactement les gardes que l'aperçu a montrées.
 */

import { DnsError, TTL, normaliser } from './dns.js';

const LIBELLE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

const nomDeZone = (z) => normaliser(typeof z === 'string' ? z : z?.zone);

/** La zone du compte la plus SPÉCIFIQUE qui contienne `nom`, ou `null` (§38.5). */
export function zoneDuCompte(nom, zones = []) {
  const d = normaliser(nom);
  return zones.map(nomDeZone)
    .filter((z) => z && (d === z || d.endsWith(`.${z}`)))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * Le mode d'un domaine (§82.2) : `gere` si une zone du compte le contient, `externe` sinon.
 *
 * Le troisième mode, « indéterminé », n'est pas ici : il vient d'un poste SANS fournisseur, et
 * c'est l'appelant qui le sait.
 */
export function classer(domaine, zones = []) {
  const zone = zoneDuCompte(domaine, zones);
  return zone ? { mode: 'gere', zone } : { mode: 'externe', zone: null };
}

/**
 * L'ancre que l'écran propose (§82.6) : le domaine sans son dernier niveau, dans la zone du compte
 * s'il n'y en a qu'une. Rien n'est deviné d'une convention — le libellé se corrige.
 */
export function ancreProposee(domaine, zones = []) {
  const d = normaliser(domaine);
  const coupe = d.lastIndexOf('.');
  const noms = zones.map(nomDeZone).filter(Boolean);
  return { zone: noms.length === 1 ? noms[0] : '', libelle: coupe > 0 ? d.slice(0, coupe) : d };
}

/**
 * Le nom complet de l'ancre, depuis la zone choisie et le libellé saisi — ou un refus nommé.
 *
 * Deux gardes protègent quelque chose de réel. Hors des zones du compte, le produit ne pourrait
 * pas écrire l'ancre. À l'APEX d'une zone, l'écriture remplacerait le `A` du domaine lui-même :
 * une ancre est toujours un sous-nom.
 */
export function composerAncre({ zone, libelle }, zones = []) {
  const z = normaliser(zone);
  if (!z) throw new DnsError("Choisir la zone du compte où poser l'ancre.");
  if (!zones.map(nomDeZone).includes(z)) {
    throw new DnsError(`« ${z} » n'est aucune zone du compte : l'ancre ne pourrait pas y être écrite.`);
  }
  const l = normaliser(libelle);
  if (!l) {
    throw new DnsError(`Une ancre à l'apex de « ${z} » remplacerait l'adresse de ce domaine lui-même : `
                       + 'saisir un libellé, par exemple « app.client ».');
  }
  if (l.includes('*')) throw new DnsError(`« ${l} » : une ancre est un nom exact, jamais un joker.`);
  if (!LIBELLE.test(l)) throw new DnsError(`Libellé « ${libelle} » invalide : des lettres, chiffres, tirets et points.`);
  return `${l}.${z}`;
}

/** Les trois avertissements qui accompagnent toute consigne (§82.3). */
export const AVERTISSEMENTS = [
  'Retirez tout A, AAAA ou CNAME déjà posé sur ce nom : ils entreraient en conflit avec celui-ci.',
  'Ne faites pas passer ce nom par un mandataire CDN (le mode « proxied » de certains fournisseurs) : '
    + 'le trafic doit arriver à la Forge tel quel, sans quoi le certificat ne s’émet pas.',
  'Si votre zone porte des enregistrements CAA, autorisez « letsencrypt.org » : c’est lui qui émet le certificat.',
];

/**
 * Ce que le propriétaire doit poser (§82.3). JAMAIS un `A` ou un `AAAA` : décision du responsable
 * — l'ancre existe pour que le propriétaire n'ait rien à changer quand la Forge change d'adresse.
 */
export function consigne({ domaine, ancre, apex }) {
  const d = normaliser(domaine);
  const a = normaliser(ancre);
  return {
    type: apex ? 'ALIAS' : 'CNAME',
    nom: `${d}.`,
    valeur: `${a}.`,
    ttl: TTL,
    ...(apex ? {
      note: 'À l’apex, un CNAME est interdit par la norme : posez un ALIAS (ou ANAME, ou l’aplatissement '
            + 'de CNAME de votre fournisseur) vers l’ancre. Si votre fournisseur ne le propose pas, servez '
            + `www.${d} et laissez votre fournisseur rediriger ${d} vers lui.`,
    } : {}),
    avertissements: AVERTISSEMENTS,
  };
}

/**
 * Le verdict d'une route externe (§82.5), une ligne du tableau par branche.
 *
 * `proprietaire` : ce que `releverProprietaire` a rendu. `ancreEtat` : ce que `etatDuNom` dit de
 * l'ancre chez le fournisseur (`ici`, `absent`, `ailleurs`, `hors-zone`). L'ordre des branches
 * suit le tableau : une route sans ancre est non conforme QUOI QUE porte le propriétaire.
 */
export function verdict({ domaine, ancre, proprietaire, ancreEtat, adresseForge }) {
  const a = ancre ? normaliser(ancre) : null;
  const p = proprietaire ?? { etat: 'illisible', raison: 'aucune lecture' };
  const base = { domain: normaliser(domaine), ancre: a, proprietaire: p };
  if (!a) return { ...base, etat: 'sans-ancre' };
  const leConsigne = consigne({ domaine, ancre: a, apex: Boolean(p.apex) });
  const notreCote = () => {
    if (ancreEtat?.etat === 'ici') return null;
    if (ancreEtat?.etat === 'ailleurs') return { etat: 'ancre-ailleurs', valeur: ancreEtat.data };
    return { etat: 'ancre-absente' };
  };
  switch (p.etat) {
    case 'illisible':
      return { ...base, etat: 'illisible', detail: p.raison };
    case 'absent':
    case 'inexistant':
      return { ...base, etat: 'en-attente', consigne: leConsigne };
    case 'cname': {
      if (normaliser(p.cible) !== a) return { ...base, etat: 'ailleurs', valeur: p.cible, consigne: leConsigne };
      const ecart = notreCote();
      return ecart ? { ...base, ...ecart } : { ...base, etat: 'conforme', via: 'cname' };
    }
    case 'adresse': {
      const versLaForge = (p.adresses ?? []).includes(adresseForge);
      if (!versLaForge) {
        return { ...base, etat: 'ailleurs', valeur: (p.adresses ?? []).join(', '), consigne: leConsigne };
      }
      if (!p.apex) return { ...base, etat: 'a-direct', consigne: leConsigne };
      const ecart = notreCote();
      return ecart ? { ...base, ...ecart } : {
        ...base, etat: 'conforme', via: 'alias',
        detail: 'Depuis l’extérieur, un ALIAS répond un A : l’écran ne peut pas distinguer un ALIAS '
                + 'd’un A direct vers la Forge.',
      };
    }
    default:
      return { ...base, etat: 'illisible', detail: `état inconnu « ${p.etat} »` };
  }
}
