/**
 * @verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.12 (les routes `/api/dns/externe/*` et `etat-routes`
 *           étendu), §82.7 (l'ancre n'est écrite que si une ROUTE la déclare, relue chez `sparkd` ; hors zone et
 *           pour un domaine géré, refusée), §82.8 (l'inventaire tient l'ancre pour servie, et refuse de la
 *           supprimer), §82.11 (le doublon `SPARK_DNS_RESOLVER`, armé par `SPARK_EPREUVE=1` et lui seul)
 *
 * Par l'API de l'hôte, jamais par l'écran : les gardes vivent derrière elle. Le côté propriétaire est lu par
 * le VRAI résolveur contre un vrai serveur UDP ; le fournisseur et `sparkd` sont des doublons HTTP.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';

import { createConsoleHost } from './main.js';
import { TunnelManager } from './tunnel.js';
import { lireEpreuve } from './epreuve.js';
import { monterDoublonDnsPublic } from '../../../e2e/dns-public-doublon.mjs';

const FORGE_IP = '203.0.113.10';
const SERVEUR = { name: 'prod', host: FORGE_IP, user: 'ubuntu', port: 22, remotePort: 9876 };
const JETON = { SCW_SECRET_KEY: 'jeton-de-test', SCW_DEFAULT_ORGANIZATION_ID: 'org' };
const ANCRE = 'app.client.ancres.exemple.test';

let dnsPublic;
// Fermés ici, et non seulement en fin de test : une assertion qui échoue laisserait sinon le
// serveur ouvert, et le fichier ne rendrait jamais son verdict.
const ouverts = [];
before(async () => { dnsPublic = await monterDoublonDnsPublic(); });
after(async () => {
  for (const s of ouverts) if (s.listening) s.close();
  await dnsPublic.fermer();
});

function fauxSsh() {
  const e = new EventEmitter();
  e.stderr = new EventEmitter();
  e.kill = () => {};
  return e;
}

/** Le fournisseur (zone `exemple.test`) et `sparkd` (`/v1/ingress`, `/v1/ingress/match`). */
function amont({ records = [], routes = [], ecrits = [] } = {}) {
  return async (url, options = {}) => {
    const cible = String(url);
    if (cible.endsWith('/v1/ingress/match')) {
      const { domains } = JSON.parse(options.body);
      const matches = {};
      for (const d of domains) {
        const ancre = routes.find((r) => r.dns_anchor === d && r.enabled !== 0);
        const route = routes.find((r) => r.domain === d);
        matches[d] = ancre ? { domain: ancre.domain, spark_name: ancre.spark_name, via: 'ancre' }
          : route ? { domain: route.domain, spark_name: route.spark_name, via: 'route' } : null;
      }
      return new Response(JSON.stringify({ matches }), { status: 200 });
    }
    if (cible.endsWith('/v1/ingress')) {
      return new Response(JSON.stringify({ routes }), { status: 200 });
    }
    if (cible.includes('/dns-zones?')) {
      return new Response(JSON.stringify({ dns_zones: [
        { domain: 'exemple.test', subdomain: '', status: 'active', ns: ['a'] }] }), { status: 200 });
    }
    if (cible.includes('/records')) {
      if (options.method === 'PATCH') {
        ecrits.push(JSON.parse(options.body));
        return new Response('{}', { status: 200 });
      }
      return new Response(JSON.stringify({ records }), { status: 200 });
    }
    return new Response('{"ok":true}', { status: 200 });
  };
}

async function hote({ env = JETON, epreuve, ...options } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'spark-'));
  const tunnels = new TunnelManager({ spawn: () => fauxSsh(), probe: async () => ({}),
                                      probeIntervalMs: 3_600_000 });
  const { server } = createConsoleHost({
    tunnels, inventoryPath: join(dossier, 'servers.json'), anchorPath: join(dossier, 'anchors.json'),
    env, consoleBuild: { kind: 'files', mtime: 0 }, compareConsole: () => ({ verdict: 'a_jour' }),
    epreuve: epreuve ?? lireEpreuve({ SPARK_EPREUVE: '1', SPARK_DNS_RESOLVER: dnsPublic.serveur },
                                    { journal: () => {} }),
    ...options,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  ouverts.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const poster = (chemin, corps) => fetch(`${base}${chemin}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  await poster('/api/servers', SERVEUR);
  await poster('/api/tunnels', { name: 'prod' });
  return { base, server, poster };
}

// --- le classement --------------------------------------------------------------------

test('releve : un domaine externe dit sa zone, son état public et l’ancre proposée', async () => {
  const { server, poster } = await hote({ fetch: amont() });
  const r = await poster('/api/dns/externe/releve', { domain: 'app.client.test' });
  assert.equal(r.status, 200);
  const corps = await r.json();
  assert.equal(corps.mode, 'externe');
  assert.equal(corps.proprietaire.etat, 'cname');
  assert.equal(corps.proprietaire.zone, 'client.test');
  assert.deepEqual(corps.zones, ['exemple.test']);
  assert.deepEqual(corps.proposition, { zone: 'exemple.test', libelle: 'app.client' });
  server.close();
});

test('releve : un domaine d’une zone du compte est géré, sans aucune lecture publique', async () => {
  const { server, poster } = await hote({ fetch: amont() });
  const avant = dnsPublic.recus.length;
  const corps = await (await poster('/api/dns/externe/releve', { domain: 'crm.exemple.test' })).json();
  assert.deepEqual(corps, { mode: 'gere', zone: 'exemple.test' });
  assert.equal(dnsPublic.recus.length, avant, 'un domaine géré ne se lit pas publiquement');
  server.close();
});

test('releve : sans jeton, rien n’est affirmé — « indéterminé », avec la raison', async () => {
  const { server, poster } = await hote({ env: {}, fetch: amont() });
  const corps = await (await poster('/api/dns/externe/releve', { domain: 'app.client.test' })).json();
  assert.equal(corps.mode, 'indetermine');
  assert.match(corps.reason, /Aucun jeton DNS/);
  server.close();
});

// --- l'aperçu -------------------------------------------------------------------------

test('apercu : l’effet sur NOTRE zone et la consigne du propriétaire, sans rien écrire', async () => {
  const ecrits = [];
  const { server, poster } = await hote({ fetch: amont({ ecrits }) });
  const r = await poster('/api/dns/externe/apercu',
                         { domain: 'app.client.test', zone: 'exemple.test', label: 'app.client.ancres' });
  assert.equal(r.status, 200);
  const corps = await r.json();
  assert.equal(corps.anchor, ANCRE);
  assert.equal(corps.effet, 'pose');
  assert.deepEqual([corps.record.type, corps.record.name, corps.record.data], ['A', 'app.client.ancres', FORGE_IP]);
  assert.deepEqual([corps.consigne.type, corps.consigne.valeur], ['CNAME', `${ANCRE}.`]);
  assert.equal(ecrits.length, 0, 'un aperçu n’écrit rien');
  server.close();
});

test('apercu : un domaine géré, une ancre hors zone ou à l’apex sont refusés en 422', async () => {
  const { server, poster } = await hote({ fetch: amont() });
  const gere = await poster('/api/dns/externe/apercu', { domain: 'crm.exemple.test', zone: 'exemple.test', label: 'x' });
  assert.equal(gere.status, 422);
  assert.equal((await gere.json()).error, 'domain_managed');
  const horsZone = await poster('/api/dns/externe/apercu', { domain: 'app.client.test', zone: 'autre.tech', label: 'x' });
  assert.equal(horsZone.status, 422);
  assert.match((await horsZone.json()).message, /aucune zone du compte/);
  const apex = await poster('/api/dns/externe/apercu', { domain: 'app.client.test', zone: 'exemple.test', label: '' });
  assert.equal(apex.status, 422);
  assert.match((await apex.json()).message, /apex/);
  server.close();
});

// --- l'écriture de l'ancre ---------------------------------------------------------------

test('ancre : écrit l’ancre QUE LA ROUTE DÉCLARE, relue chez sparkd', async () => {
  const ecrits = [];
  const routes = [{ domain: 'app.client.test', dns_anchor: ANCRE, spark_name: 'client', enabled: 1 }];
  const { server, poster } = await hote({ fetch: amont({ routes, ecrits }) });
  const r = await poster('/api/dns/externe/ancre', { domain: 'app.client.test', anchor: 'pirate.exemple.test' });
  assert.equal(r.status, 200);
  const corps = await r.json();
  assert.equal(corps.anchor, ANCRE, 'l’ancre de la requête n’est pas crue');
  assert.equal(ecrits.length, 1);
  const pose = ecrits[0].changes[0].set;
  assert.equal(pose.id_fields.name, 'app.client.ancres');
  assert.equal(pose.records[0].data, FORGE_IP);
  assert.equal(corps.consigne.type, 'CNAME');
  server.close();
});

test('ancre : sans route, sans ancre déclarée, ou pour un domaine géré, rien n’est écrit', async () => {
  const ecrits = [];
  const routes = [
    { domain: 'nue.client.test', dns_anchor: null, spark_name: 'client' },
    { domain: 'crm.exemple.test', dns_anchor: 'crm.ancres.exemple.test', spark_name: 'client' },
    { domain: 'loin.client.test', dns_anchor: 'loin.autre.tech', spark_name: 'client' },
  ];
  const { server, poster } = await hote({ fetch: amont({ routes, ecrits }) });
  const cas = [
    ['inconnue.client.test', 404, 'unknown_route'],
    ['nue.client.test', 409, 'no_anchor'],
    ['crm.exemple.test', 422, 'domain_managed'],
    ['loin.client.test', 422, 'anchor_outside'],
  ];
  for (const [domain, status, error] of cas) {
    const r = await poster('/api/dns/externe/ancre', { domain });
    assert.equal(r.status, status, domain);
    assert.equal((await r.json()).error, error, domain);
  }
  assert.equal(ecrits.length, 0);
  server.close();
});

// --- l'état des routes (§82.5) -----------------------------------------------------------

test('etat-routes : une route externe porte son verdict, une gérée garde le sien', async () => {
  const { server, poster } = await hote({ fetch: amont({ records: [
    { id: '1', name: 'app.client.ancres', type: 'A', data: FORGE_IP, ttl: 300 },
    { id: '2', name: 'crm', type: 'A', data: FORGE_IP, ttl: 300 },
  ] }) });
  const r = await poster('/api/dns/etat-routes', { routes: [
    { domain: 'crm.exemple.test' },
    { domain: 'app.client.test', dns_anchor: ANCRE },
    { domain: 'ancien.client.test', dns_anchor: null },
    { domain: 'nouveau.client.test', dns_anchor: 'nouveau.client.ancres.exemple.test' },
  ] });
  assert.equal(r.status, 200);
  const { states } = await r.json();
  assert.equal(states[0].etat, 'ici');
  assert.equal(states[0].externe, undefined);
  assert.deepEqual(states.slice(1).map((s) => s.externe.etat), ['conforme', 'sans-ancre', 'en-attente']);
  server.close();
});

test('etat-routes : l’ancienne forme `domains` reste lue', async () => {
  const { server, poster } = await hote({ fetch: amont() });
  const { states } = await (await poster('/api/dns/etat-routes', { domains: ['ancien.client.test'] })).json();
  assert.equal(states[0].externe.etat, 'sans-ancre');
  server.close();
});

// --- l'inventaire (§82.8) ----------------------------------------------------------------

test('l’inventaire tient l’ancre pour servie, et la suppression la refuse', async () => {
  const routes = [{ domain: 'app.client.test', dns_anchor: ANCRE, spark_name: 'client', enabled: 1 }];
  const records = [{ id: '1', name: 'app.client.ancres', type: 'A', data: FORGE_IP, ttl: 300 }];
  const { base, server } = await hote({ fetch: amont({ routes, records }) });
  const { entries } = await (await fetch(`${base}/api/dns/inventaire`)).json();
  assert.equal(entries[0].served, true);
  assert.equal(entries[0].via, 'ancre');
  assert.equal(entries[0].route, 'app.client.test');
  const refus = await fetch(`${base}/api/dns/record`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ zone: 'exemple.test', name: 'app.client.ancres', type: 'A' }) });
  assert.equal(refus.status, 409);
  assert.match((await refus.json()).message, /app\.client\.test/);
  server.close();
});

// --- le doublon (§82.11) -----------------------------------------------------------------

test('hors SPARK_EPREUVE=1, le doublon est ignoré : la lecture ne passe pas par lui', async () => {
  const epreuve = lireEpreuve({ SPARK_DNS_RESOLVER: dnsPublic.serveur }, { journal: () => {} });
  assert.equal(epreuve.commande('SPARK_DNS_RESOLVER'), null);
  assert.deepEqual(epreuve.doublons, []);
});
