/**
 * @verifies docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 (« Analyser maintenant » :
 *           `422` type hors liste, `409` une analyse tourne, `202` lancée ; la
 *           demande déclarée au journal avant le lancement, signée ; un lancement
 *           refusé par la Forge est dit et déclaré) · CLAUDE.md §10 (une règle se
 *           prouve par la requête directe, sans écran)
 *
 * Ces preuves frappent la route de l'HÔTE. Le lancement par SSH est remplacé par
 * un double qui note ce qu'on lui demande : ce qui est prouvé ici, c'est la garde
 * et le journal, pas OpenSSH (éprouvé dans forge-analyses.test.js et sur le banc).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createConsoleHost } from './main.js';
import { save } from './inventory.js';

const SERVEUR = { name: 'forge-vm', kind: 'ssh', host: '127.0.0.1', user: 'ubuntu', port: 2222 };

async function pile({ enCours = null, issue = { lancee: true, motif: null, sortie: '' } } = {}) {
  const journal = [];
  const lancements = [];
  const faux = { name: 'forge-vm', localPort: 9876, actorHeader: 'console/forge-vm', server: SERVEUR };
  const dossier = await mkdtemp(join(tmpdir(), 'spark-analyses-'));
  await save([SERVEUR, { name: 'local', kind: 'local' }], join(dossier, 'servers.json'));
  const { server } = createConsoleHost({
    tunnels: { require: () => faux, get: () => faux, list: () => [faux], close() {}, closeAll() {} },
    inventoryPath: join(dossier, 'servers.json'),
    anchorPath: join(dossier, 'anchors.json'),
    env: {},
    signIntention: async () => { throw new Error('aucun agent SSH dans un harnais'); },
    launchScan: async (serveur, type) => { lancements.push({ serveur: serveur.name, type }); return issue; },
    fetch: async (url, options = {}) => {
      const u = String(url);
      if (u.includes('/v1/audit')) {
        journal.push(JSON.parse(options.body));
        return new Response('{"recorded":"forge.scan"}', { status: 201 });
      }
      if (u.includes('/v1/forge/analyses')) {
        return new Response(JSON.stringify({ en_cours: enCours, rapports: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const fermer = () => { server.closeAllConnections?.(); server.close(); };
  const envoyer = (corps) => fetch(`http://127.0.0.1:${server.address().port}/api/forge/analyses`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  return { envoyer, fermer, journal, lancements };
}

test('202 : la demande est déclarée AVANT le lancement, puis l’instance -console est lancée', async () => {
  const p = await pile();
  const r = await p.envoyer({ server: 'forge-vm', type: 'complete' });
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { server: 'forge-vm', type: 'complete' });
  assert.deepEqual(p.lancements, [{ serveur: 'forge-vm', type: 'complete' }]);
  assert.equal(p.journal.length, 1);
  assert.equal(p.journal[0].action, 'forge.scan');
  assert.equal(p.journal[0].result, 'ok');
  assert.deepEqual(p.journal[0].payload, { scan_type: 'complete' });
  p.fermer();
});

test('422 : un type hors liste ne lance rien et ne s’inscrit pas', async () => {
  const p = await pile();
  for (const type of ['totale', 'complete; reboot', undefined]) {
    const r = await p.envoyer({ server: 'forge-vm', type });
    assert.equal(r.status, 422, String(type));
  }
  assert.equal(p.lancements.length, 0);
  assert.equal(p.journal.length, 0);
  p.fermer();
});

test('409 : une analyse qui tourne, lue à l’instant dans sparkd, refuse le geste', async () => {
  const p = await pile({ enCours: { type: 'complete', etat: 'en_cours', phase: 'clamav' } });
  const r = await p.envoyer({ server: 'forge-vm', type: 'rapide' });
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /tourne déjà/);
  assert.equal(p.lancements.length, 0);
  assert.equal(p.journal.length, 0);
  p.fermer();
});

test('une analyse INTERROMPUE ne bloque pas : seule une analyse en cours refuse', async () => {
  const p = await pile({ enCours: { type: 'complete', etat: 'interrompue' } });
  assert.equal((await p.envoyer({ server: 'forge-vm', type: 'rapide' })).status, 202);
  p.fermer();
});

test('502 : un lancement refusé par la Forge est dit, et l’échec déclaré', async () => {
  const p = await pile({ issue: { lancee: false, motif: 'systemd', sortie: 'Unit not found.' } });
  const r = await p.envoyer({ server: 'forge-vm', type: 'rapide' });
  assert.equal(r.status, 502);
  const corps = await r.json();
  assert.equal(corps.motif, 'systemd');
  assert.match(corps.message, /systemd a refusé/);
  assert.deepEqual(p.journal.map((l) => l.result), ['ok', 'error']);
  p.fermer();
});

test('404 un serveur inconnu, 422 une Forge locale : rien n’est lancé', async () => {
  const p = await pile();
  assert.equal((await p.envoyer({ server: 'inconnu', type: 'rapide' })).status, 404);
  assert.equal((await p.envoyer({ server: 'local', type: 'rapide' })).status, 422);
  assert.equal(p.lancements.length, 0);
  p.fermer();
});

// --- SPK-200 · §79.8 : la quarantaine, par requête directe ------------------------------------------------

const RAPPORT = { id: '20261201T182200Z-complete', detections: [
  { id: 'd1', outil: 'clamav', cible: 'spark:temoin', chemin: '/root/eicar.com', signature: 'Eicar', quarantaine: null },
  { id: 'd2', outil: 'chkrootkit', cible: 'forge', chemin: '/usr/bin/x', quarantaine: null },
  { id: 'd3', outil: 'clamav', cible: 'forge', chemin: '/tmp/y', quarantaine: { id: 'q' } }] };

async function pileQuarantaine(issue = { status: 200, corps: { ok: true, fiche: { id: 'f' } } }) {
  const journal = [];
  const appels = [];
  const faux = { name: 'forge-vm', localPort: 9876, actorHeader: 'console/forge-vm', server: SERVEUR };
  const dossier = await mkdtemp(join(tmpdir(), 'spark-quarantaine-'));
  await save([SERVEUR], join(dossier, 'servers.json'));
  const { server } = createConsoleHost({
    tunnels: { require: () => faux, get: () => faux, list: () => [faux], close() {}, closeAll() {} },
    inventoryPath: join(dossier, 'servers.json'), anchorPath: join(dossier, 'anchors.json'), env: {},
    signIntention: async () => { throw new Error('aucun agent'); },
    runQuarantine: async (_s, args) => { appels.push(args); return issue; },
    fetch: async (url, options = {}) => {
      const u = String(url);
      if (u.includes('/v1/audit')) { journal.push(JSON.parse(options.body)); return new Response('{}', { status: 201 }); }
      if (u.endsWith(`/v1/forge/analyses/${RAPPORT.id}`)) return new Response(JSON.stringify(RAPPORT), { status: 200 });
      if (u.includes('/v1/forge/analyses/')) return new Response('{}', { status: 404 });
      if (u.endsWith('/v1/forge/analyses')) {
        return new Response(JSON.stringify({ quarantaine: [{ id: `${RAPPORT.id}-d1`, cible: 'spark:temoin',
          chemin: '/root/eicar.com' }] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const envoyer = (chemin, corps) => fetch(`${base}${chemin}`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ server: 'forge-vm', ...corps }) });
  return { envoyer, journal, appels, fermer: () => { server.closeAllConnections?.(); server.close(); } };
}

test('SPK-200 : mettre en quarantaine — la demande puis l’issue au journal, le chemin dans `path`', async () => {
  const p = await pileQuarantaine();
  const r = await p.envoyer('/api/forge/analyses/quarantaine', { rapport: RAPPORT.id, detection: 'd1' });
  assert.equal(r.status, 200);
  assert.deepEqual(p.appels, [['mettre', RAPPORT.id, 'd1']]);
  assert.deepEqual(p.journal.map((l) => [l.action, l.result]), [['forge.quarantine', 'ok'], ['forge.quarantine', 'ok']]);
  assert.equal(p.journal[0].payload.path, 'spark:temoin /root/eicar.com');
  p.fermer();
});

test('SPK-200 : hors ClamAV, déjà en quarantaine, détection inconnue — refusé sans rien lancer', async () => {
  const p = await pileQuarantaine();
  assert.equal((await p.envoyer('/api/forge/analyses/quarantaine', { rapport: RAPPORT.id, detection: 'd2' })).status, 409);
  assert.equal((await p.envoyer('/api/forge/analyses/quarantaine', { rapport: RAPPORT.id, detection: 'd3' })).status, 409);
  assert.equal((await p.envoyer('/api/forge/analyses/quarantaine', { rapport: RAPPORT.id, detection: 'd9' })).status, 404);
  assert.equal((await p.envoyer('/api/forge/analyses/quarantaine', { rapport: '../x', detection: 'd1' })).status, 404);
  assert.equal(p.appels.length, 0);
  assert.equal(p.journal.length, 0);
  p.fermer();
});

test('SPK-200 : un refus du module (fichier changé, chemin occupé) est rendu tel quel, en 409, et l’échec déclaré', async () => {
  const p = await pileQuarantaine({ status: 409, corps: { ok: false, motif: 'occupe', message: 'Un fichier occupe déjà ce chemin.' } });
  const r = await p.envoyer('/api/forge/analyses/restauration', { quarantaine: `${RAPPORT.id}-d1` });
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /occupe déjà/);
  assert.deepEqual(p.journal.map((l) => [l.action, l.result]),
                   [['forge.quarantine_restore', 'ok'], ['forge.quarantine_restore', 'error']]);
  assert.equal((await p.envoyer('/api/forge/analyses/restauration', { quarantaine: `${RAPPORT.id}-d7` })).status, 404);
  p.fermer();
});
