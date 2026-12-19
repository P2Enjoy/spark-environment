/**
 * @verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.4 (le côté propriétaire se lit aux serveurs qui font
 *           autorité : la coupure de zone, l'apex, les cinq états), §82.11 (le doublon `SPARK_DNS_RESOLVER`)
 *
 * Contre un VRAI serveur DNS sur UDP (`e2e/dns-public-doublon.mjs`) : c'est le résolveur de Node qui
 * l'interroge, pas un simulacre de ses réponses.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { releverProprietaire } from './dns-public.js';
import {
  monterDoublonDnsPublic, ADRESSE_FORGE, SILENCIEUX, EN_PANNE,
} from '../../../e2e/dns-public-doublon.mjs';

let doublon;
before(async () => { doublon = await monterDoublonDnsPublic(); });
after(async () => { await doublon.fermer(); });

const lire = (nom, extra = {}) => releverProprietaire(nom, { serveurs: [doublon.serveur], delai: 400, ...extra });

test('un CNAME est lu, la zone et ses serveurs sont nommés, le nom n’est pas un apex', async () => {
  const r = await lire('App.Client.Test.');
  assert.equal(r.domain, 'app.client.test');
  assert.equal(r.etat, 'cname');
  assert.equal(r.cible, 'app.client.ancres.exemple.test');
  assert.equal(r.zone, 'client.test');
  assert.equal(r.apex, false);
  assert.deepEqual(r.serveurs, ['ns1.client.test']);
});

test('la coupure de zone ne se trompe pas de zone sur un nom en CNAME', async () => {
  // Une requête NS sur un nom en CNAME ne doit pas désigner la zone de la CIBLE.
  const r = await lire('portail.client.test');
  assert.equal(r.zone, 'client.test');
});

test('l’apex est reconnu, et son A est rendu tel quel', async () => {
  const r = await lire('client.test');
  assert.equal(r.apex, true);
  assert.equal(r.etat, 'adresse');
  assert.deepEqual(r.adresses, [ADRESSE_FORGE]);
});

test('un A hors apex est une adresse', async () => {
  const r = await lire('ancien.client.test');
  assert.equal(r.etat, 'adresse');
  assert.equal(r.apex, false);
  assert.deepEqual(r.adresses, [ADRESSE_FORGE]);
});

test('un nom qui existe sans A, AAAA ni CNAME est « absent »', async () => {
  assert.equal((await lire('muet.client.test')).etat, 'absent');
});

test('un nom qui n’existe pas est « inexistant »', async () => {
  const r = await lire('nouveau.client.test');
  assert.equal(r.etat, 'inexistant');
  assert.equal(r.zone, 'client.test', 'la zone est trouvée même pour un nom absent');
});

test('un serveur muet rend « illisible », avec sa raison, dans le délai', async () => {
  const debut = Date.now();
  const r = await lire(SILENCIEUX);
  assert.equal(r.etat, 'illisible');
  assert.match(r.raison, /délai/);
  assert.ok(Date.now() - debut < 5000, 'un nom ne retient pas l’écran');
});

test('un SERVFAIL rend « illisible », nommé', async () => {
  const r = await lire(EN_PANNE);
  assert.equal(r.etat, 'illisible');
  assert.match(r.raison, /SERVFAIL|échec/);
});

test('une zone qu’aucun serveur ne tient est « illisible », jamais « inexistant »', async () => {
  const r = await lire('www.ailleurs.invalid');
  assert.equal(r.etat, 'illisible');
});

test('un nom mal formé est refusé sans requête', async () => {
  const avant = doublon.recus.length;
  await assert.rejects(() => lire('pas un nom'), /invalide/);
  assert.equal(doublon.recus.length, avant);
});

test('avec le doublon, AUCUN autre serveur n’est interrogé : tout passe par lui', async () => {
  const avant = doublon.recus.length;
  await lire('app.client.test');
  const vus = doublon.recus.slice(avant);
  assert.ok(vus.some((q) => q.type === 'NS'), 'la coupure de zone');
  assert.ok(vus.some((q) => q.nom === 'ns1.client.test' && q.type === 'A'), 'l’adresse du serveur');
  assert.ok(vus.some((q) => q.nom === 'app.client.test' && q.type === 'CNAME'), 'la question elle-même');
});
