/**
 * Doublon local du DNS PUBLIC, pour lire le côté propriétaire d'un domaine tenu ailleurs.
 *
 * @spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.11 (le huitième doublon, `SPARK_DNS_RESOLVER`),
 *       §82.4 (la coupure de zone, les serveurs qui font autorité, les cinq états), §28.1 (le produit
 *       tient sans réseau sortant)
 *
 * Un vrai serveur DNS sur UDP, qui fait autorité pour une zone de client d'essai. C'est le VRAI
 * résolveur de Node qui l'interroge : la preuve va jusqu'au paquet, comme `dns-doublon.mjs` va
 * jusqu'au corps de la requête HTTP du fournisseur.
 *
 * Il répond comme un serveur qui fait autorité, et pas plus : un `CNAME` n'est pas suivi hors de
 * la zone ; un nom qui existe sans le type demandé rend une réponse VIDE (NODATA) ; un nom absent
 * rend `NXDOMAIN`. Deux noms éprouvent les pannes : l'un ne répond jamais (le délai), l'autre rend
 * `SERVFAIL`.
 *
 * Ce qu'il ne prouve PAS : la conduite des serveurs réels. Elle a été mesurée à la main sur
 * `lumissoly.com` le 2026-12-19 (docs/JOURNAL.md).
 */

import { createSocket } from 'node:dgram';

const TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, AAAA: 28 };
const NOMS_TYPES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));

/** Zone du client d'essai, et adresse de la Forge de la pile (e2e/pile.mjs). */
export const ZONE_CLIENT = 'client.test';
export const ADRESSE_FORGE = '203.0.113.10';

/**
 * Le monde d'essai. `portail` et `app` pointent vers une ancre de `exemple.test`, la zone du
 * doublon du fournisseur ; `ancien` porte un `A` direct (refusé par le §82.3, mais il marche) ;
 * l'apex porte un `A` vers la Forge (un `ALIAS` aplati ressemble à cela) ; `nouveau` n'existe pas.
 */
export function mondeParDefaut(adresse = ADRESSE_FORGE) {
  return [
    { name: ZONE_CLIENT, type: 'NS', data: `ns1.${ZONE_CLIENT}` },
    { name: ZONE_CLIENT, type: 'SOA', data: `ns1.${ZONE_CLIENT}` },
    { name: ZONE_CLIENT, type: 'A', data: adresse },
    { name: `ns1.${ZONE_CLIENT}`, type: 'A', data: '127.0.0.1' },
    { name: `portail.${ZONE_CLIENT}`, type: 'CNAME', data: 'portail.client.ancres.exemple.test' },
    { name: `app.${ZONE_CLIENT}`, type: 'CNAME', data: 'app.client.ancres.exemple.test' },
    { name: `ancien.${ZONE_CLIENT}`, type: 'A', data: adresse },
    { name: `ailleurs.${ZONE_CLIENT}`, type: 'CNAME', data: 'cible.tierce.test' },
    { name: `muet.${ZONE_CLIENT}`, type: 'TXT', data: 'rien' },
  ];
}

/** Les noms qui éprouvent les pannes, et ce qu'ils provoquent. */
export const SILENCIEUX = `lent.${ZONE_CLIENT}`;
export const EN_PANNE = `panne.${ZONE_CLIENT}`;

const norme = (nom) => String(nom).toLowerCase().replace(/\.$/, '');

function lireNom(paquet, debut) {
  const labels = [];
  let i = debut;
  while (paquet[i] !== 0) {
    const n = paquet[i];
    labels.push(paquet.subarray(i + 1, i + 1 + n).toString('ascii'));
    i += n + 1;
  }
  return { nom: labels.join('.'), fin: i + 1 };
}

function ecrireNom(nom) {
  const parts = norme(nom).split('.').filter(Boolean);
  return Buffer.concat([
    ...parts.map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p, 'ascii')])),
    Buffer.from([0]),
  ]);
}

function rdata(type, data) {
  if (type === 'A') return Buffer.from(String(data).split('.').map(Number));
  if (type === 'AAAA') {
    const moities = String(data).split('::');
    const tete = moities[0] ? moities[0].split(':') : [];
    const queue = moities[1] ? moities[1].split(':') : [];
    const mots = [...tete, ...Array(8 - tete.length - queue.length).fill('0'), ...queue];
    const b = Buffer.alloc(16);
    mots.forEach((m, k) => b.writeUInt16BE(parseInt(m || '0', 16), k * 2));
    return b;
  }
  if (type === 'CNAME' || type === 'NS') return ecrireNom(data);
  if (type === 'SOA') {
    const fixes = Buffer.alloc(20);
    [1, 3600, 600, 86400, 300].forEach((v, k) => fixes.writeUInt32BE(v, k * 4));
    return Buffer.concat([ecrireNom(data), ecrireNom(`hostmaster.${ZONE_CLIENT}`), fixes]);
  }
  return Buffer.from(String(data));
}

function enregistrement(nom, type, data, ttl = 300) {
  const corps = rdata(type, data);
  const entete = Buffer.alloc(10);
  entete.writeUInt16BE(TYPES[type] ?? 16, 0);
  entete.writeUInt16BE(1, 2);
  entete.writeUInt32BE(ttl, 4);
  entete.writeUInt16BE(corps.length, 8);
  return Buffer.concat([ecrireNom(nom), entete, corps]);
}

/** Ce qu'un serveur qui fait autorité répond à `(nom, type)`. */
export function repondre(monde, nom, type) {
  const n = norme(nom);
  const ici = monde.filter((r) => norme(r.name) === n);
  const dansLaZone = n === ZONE_CLIENT || n.endsWith(`.${ZONE_CLIENT}`);
  if (!dansLaZone) return { rcode: 5, answers: [] };              // REFUSED : pas notre zone
  const exacts = ici.filter((r) => r.type === type);
  if (exacts.length) return { rcode: 0, answers: exacts };
  const alias = ici.find((r) => r.type === 'CNAME');
  if (alias) return { rcode: 0, answers: [alias] };               // le CNAME, non suivi
  if (ici.length) return { rcode: 0, answers: [] };               // NODATA
  return { rcode: 3, answers: [] };                               // NXDOMAIN
}

export async function monterDoublonDnsPublic({ monde = mondeParDefaut() } = {}) {
  const recus = [];
  const socket = createSocket('udp4');
  socket.on('message', (paquet, distant) => {
    const id = paquet.readUInt16BE(0);
    const { nom, fin } = lireNom(paquet, 12);
    const type = NOMS_TYPES[paquet.readUInt16BE(fin)] ?? String(paquet.readUInt16BE(fin));
    recus.push({ nom: norme(nom), type });
    if (norme(nom) === SILENCIEUX) return;                         // le délai : aucune réponse
    const question = paquet.subarray(12, fin + 4);
    const { rcode, answers } = norme(nom) === EN_PANNE
      ? { rcode: 2, answers: [] } : repondre(monde, nom, type);
    const entete = Buffer.alloc(12);
    entete.writeUInt16BE(id, 0);
    // QR=1, AA=1, RD recopié ; le code de réponse dans les quatre bits de poids faible.
    entete.writeUInt16BE(0x8400 | (paquet.readUInt16BE(2) & 0x0100) | rcode, 2);
    entete.writeUInt16BE(1, 4);
    entete.writeUInt16BE(answers.length, 6);
    const corps = Buffer.concat([entete, question,
      ...answers.map((r) => enregistrement(r.name, r.type, r.data, r.ttl))]);
    socket.send(corps, distant.port, distant.address);
  });
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  return {
    serveur: `127.0.0.1:${port}`,
    recus,
    /** Change le monde en cours de parcours (le propriétaire pose son CNAME). */
    poser(entree) { monde.push(entree); },
    retirer(nom) {
      for (let i = monde.length - 1; i >= 0; i -= 1) if (norme(monde[i].name) === norme(nom)) monde.splice(i, 1);
    },
    fermer: () => new Promise((resolve) => socket.close(resolve)),
  };
}
