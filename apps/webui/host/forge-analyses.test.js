/**
 * @verifies docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 (le type borné aux deux de
 *           l'analyseur, refusé en 422 ; le script fermé et son seul argument ;
 *           l'instance `-console` de l'unité ; l'issue lue sur le marqueur)
 *           · §79.4 (l'unité refuse toute autre instance : le script aussi)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AnalyseRefusee, LANCEMENT_SCRIPT, MOTIFS_LANCEMENT, TYPES_ANALYSE, lancerAnalyse,
         lireLancement, validerType } from './forge-analyses.js';

const SERVEUR = { name: 'spark-experiment', kind: 'ssh', host: '203.0.113.10', user: 'ubuntu', port: 22 };

test('seuls les deux types de l’analyseur passent, le reste est un 422', () => {
  assert.deepEqual(TYPES_ANALYSE, ['rapide', 'complete']);
  assert.equal(validerType('complete'), 'complete');
  for (const refuse of ['totale', '', 'rapide-console', 'complete; reboot', undefined, 1]) {
    assert.throws(() => validerType(refuse), (e) => e instanceof AnalyseRefusee && e.status === 422, String(refuse));
  }
});

test('le script fermé passe le VRAI analyseur sh et lance l’instance -console, sans bloquer', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'analyses-'));
  writeFileSync(join(dossier, 's.sh'), LANCEMENT_SCRIPT);
  execFileSync('sh', ['-n', join(dossier, 's.sh')]);
  assert.match(LANCEMENT_SCRIPT, /systemctl start --no-block "spark-analyse@\$1-console\.service"/);
  assert.doesNotMatch(LANCEMENT_SCRIPT, /reboot|shutdown|rm /);
});

test('joué par sh, le script refuse lui-même un type inconnu, sans rien lancer', () => {
  // Seule branche jouée pour de vrai : les autres appelleraient systemctl sur ce poste.
  const sortie = execFileSync('sh', ['-s', '--', 'totale; reboot'], { input: LANCEMENT_SCRIPT, encoding: 'utf8' });
  assert.equal(sortie.trim(), 'marqueur=refuse');
  assert.deepEqual(lireLancement(sortie), { lancee: false, motif: 'refuse', sortie: '' });
});

test('l’issue se lit sur le marqueur, et rien d’autre', () => {
  assert.deepEqual(lireLancement('marqueur=code:0\n'), { lancee: true, motif: null, sortie: '' });
  assert.equal(lireLancement('marqueur=sans_droit\n').motif, 'sans_droit');
  const refus = lireLancement('Failed to start spark-analyse@x.service: Unit not found.\nmarqueur=code:5\n');
  assert.equal(refus.lancee, false);
  assert.equal(refus.motif, 'systemd');
  assert.match(refus.sortie, /Unit not found/);
  // Une ligne qui IMITE le marqueur au milieu de la sortie ne compte pas.
  assert.equal(lireLancement('marqueur=code:0\nconnexion coupée\n', 255).motif, 'transport');
  for (const motif of ['sans_droit', 'refuse', 'systemd', 'transport']) assert.ok(MOTIFS_LANCEMENT[motif]);
});

test('OpenSSH reçoit la destination, sh -s -- et le seul type ; le script part sur stdin', async () => {
  let appel = null;
  let stdin = '';
  const spawnFn = (cmd, args) => {
    appel = [cmd, ...args];
    const enfant = new EventEmitter();
    enfant.stdout = new EventEmitter();
    enfant.stderr = new EventEmitter();
    enfant.stdin = { end: (texte) => {
      stdin = texte;
      setImmediate(() => { enfant.stdout.emit('data', 'marqueur=code:0\n'); enfant.emit('close', 0); });
    } };
    return enfant;
  };
  const issue = await lancerAnalyse(SERVEUR, 'complete', { spawnFn });
  assert.deepEqual(issue, { lancee: true, motif: null, sortie: '' });
  assert.deepEqual(appel.slice(-6), ['-p', '22', 'ubuntu@203.0.113.10', 'sh', '-s', '--', 'complete'].slice(-6));
  assert.equal(appel.at(-1), 'complete');
  assert.equal(stdin, LANCEMENT_SCRIPT);
});

test('un OpenSSH qui ne démarre pas, ou ne répond pas, est une issue et non une exception', async () => {
  const issue = await lancerAnalyse(SERVEUR, 'rapide', { spawnFn: () => { throw new Error('ENOENT'); } });
  assert.equal(issue.motif, 'transport');
  const muet = () => {
    const enfant = new EventEmitter();
    enfant.stdout = new EventEmitter(); enfant.stderr = new EventEmitter();
    enfant.stdin = { end: () => {} }; enfant.kill = () => {};
    return enfant;
  };
  const delai = await lancerAnalyse(SERVEUR, 'rapide', { spawnFn: muet, timeoutMs: 20 });
  assert.equal(delai.motif, 'transport');
  assert.match(delai.sortie, /une minute/);
});
