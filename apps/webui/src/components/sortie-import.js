/**
 * La grammaire d'une proposition de sorties (`firewall.?`), lue côté console.
 *
 * @spec docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7 (la huitième paire, la grammaire, l'étiquette,
 *       toutes les lignes validées par le serveur avant la première pose), §55.8 (la grammaire vit
 *       dans la console, le serveur reçoit des entrées structurées) · §55.3.3 (l'étiquette : la ligne
 *       `#` posée JUSTE au-dessus) · docs/DESIGN_SYSTEM.md §14.6 (une absence se nomme)
 *
 * **L'analyse vit ici, pas sur la Forge** — comme celle des sondes (`sante-import.js`). Le serveur ne
 * lit jamais le texte de la cellule : il reçoit des entrées structurées et les REVALIDE toutes
 * (`POST …/egress/validate`, puis l'acceptation). Cette copie ne vérifie que la FORME, pour nommer la
 * ligne fautive avant l'aller-retour ; ce qui dépend de la Forge — le réseau des Sparks, ses réseaux
 * privés, ce que le socle ouvre déjà — est un verdict du serveur.
 *
 * Une ligne : `<tcp|udp> <ports> [<destination>]` ou `icmp [<destination>]`.
 */

export const PROTOCOLES_SORTIE = ['tcp', 'udp', 'icmp'];

const PORT = /^\d{1,5}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/;

/** `587`, `8000-8100`, `25,465,587` : la forme seulement. Rend la raison d'un refus, ou `null`. */
function refusPorts(texte) {
  for (const morceau of texte.split(',')) {
    const bornes = morceau.split('-');
    if (!morceau || bornes.length > 2 || !bornes.every((b) => PORT.test(b))) {
      return `« ${morceau || texte} » n’est pas un port ni une plage début-fin.`;
    }
    const [debut, fin] = [Number(bornes[0]), Number(bornes[bornes.length - 1])];
    if ([debut, fin].some((p) => p < 1 || p > 65535)) return `Port hors bornes : de 1 à 65535.`;
    if (debut > fin) return `La plage ${morceau} est inversée.`;
  }
  return null;
}

/** Une adresse IPv4 ou un réseau, en FORME. Le serveur dit le reste (réseau des Sparks, réseaux privés). */
function refusDestination(texte) {
  if (texte.includes(':')) return 'Le réseau des Sparks n’a pas d’IPv6 : une destination IPv6 ne servirait à rien.';
  const trouve = IPV4.exec(texte);
  if (!trouve) return `« ${texte} » n’est pas une adresse IPv4 ni un réseau : un nom de domaine ne se filtre pas.`;
  if (trouve.slice(1, 5).some((o) => Number(o) > 255)) return `« ${texte} » n’est pas une adresse IPv4.`;
  if (trouve[5] !== undefined && Number(trouve[5]) > 32) return `« ${texte} » : un préfixe va de 0 à 32.`;
  return null;
}

/**
 * Lit UNE ligne de déclaration. Rend `{ entree }` ou `{ raison }`.
 *
 * Ne vérifie que la FORME : une destination dans le réseau des Sparks, ou une sortie que le socle ouvre
 * déjà, sont des verdicts du serveur, qui seul sait.
 */
export function lireLigne(ligne) {
  const mots = ligne.trim().split(/\s+/);
  const protocol = (mots[0] ?? '').toLowerCase();
  if (!PROTOCOLES_SORTIE.includes(protocol)) {
    return { raison: `« ${mots[0]} » : le protocole est tcp, udp ou icmp.` };
  }
  if (protocol === 'icmp') {
    if (mots.length > 2) return { raison: 'Format attendu : icmp [destination].' };
    const destination = mots[1] ?? null;
    if (destination && /^[\d,-]+$/.test(destination) && !destination.includes('.')) {
      return { raison: 'L’ICMP n’a pas de port.' };
    }
    const refus = destination ? refusDestination(destination) : null;
    return refus ? { raison: refus } : { entree: { protocol, ports: null, destination } };
  }
  if (mots.length < 2 || mots.length > 3) {
    return { raison: `Format attendu : ${protocol} ports [destination].` };
  }
  const [, ports, destination = null] = mots;
  const refus = refusPorts(ports) ?? (destination ? refusDestination(destination) : null);
  return refus ? { raison: refus } : { entree: { protocol, ports, destination } };
}

/** La sortie en une ligne, telle que la grammaire l'écrit : ce que la relecture montre. */
export const decrire = (entree) =>
  [entree.protocol, entree.ports, entree.destination].filter(Boolean).join(' ');

/**
 * Lit le CORPS d'un `firewall.?` (l'en-tête du produit est déjà retiré par la Forge).
 *
 * Rend `{ entrees, refus }` :
 *
 * - `entrees` : les lignes lisibles, dans l'ordre, chacune avec son numéro de ligne et l'étiquette
 *   d'auteur — un commentaire `#` posé JUSTE au-dessus, sans ligne vide (§55.3.3) — et `nom`, la sortie
 *   en une ligne, par lequel la relecture la retrouve ;
 * - `refus` : ce qui ne se lit pas, avec la raison, jamais en silence.
 *
 * Une sortie n'a pas de nom propre : deux lignes identiques ne se « supplantent » pas, elles se
 * redisent, et le serveur ne posera la seconde que si la première ne l'ouvre pas déjà.
 */
export function lireProposition(corps) {
  const entrees = [];
  const refus = [];
  let etiquette = null;
  String(corps ?? '').split(/\r?\n/).forEach((brut, index) => {
    const numero = index + 1;
    const ligne = brut.trim();
    if (ligne === '') { etiquette = null; return; }
    if (ligne.startsWith('#')) { etiquette = ligne.replace(/^#+\s*/, '') || null; return; }
    const lue = lireLigne(ligne);
    if (lue.raison) refus.push({ ligne: numero, texte: ligne, raison: lue.raison });
    else entrees.push({ ...lue.entree, ligne: numero, commentaire: etiquette, nom: decrire(lue.entree) });
    etiquette = null;
  });
  return { entrees, refus };
}

/** Ce que le serveur reçoit pour UNE ligne retenue : la sortie et son étiquette, sans le décor de lecture. */
export function definitionDe(entree) {
  const { protocol, ports, destination, commentaire } = entree;
  return { protocol, ports, destination, label: (commentaire ?? '').slice(0, 120) };
}
