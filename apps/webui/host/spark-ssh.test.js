/**
 * @verifies docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 point 3 (chaque connexion
 *           que la console lance vers un Spark porte `HostKeyAlias=spark-<id>`),
 *           §81.3 (deux cellules de même adresse, deux noms de clé), §81.4 (un
 *           identifiant hors motif : aucun `ssh` ne part, le refus est nommé)
 *
 * Ce que ces preuves gardent : la console joignait `root@10.77.0.17`, et OpenSSH
 * retenait la clé d'hôte sous cette adresse, que la cellule d'une autre Forge
 * porte aussi (§81.1). Elles passent par les VRAIES fonctions qui lancent `ssh` —
 * la sonde, la session, le terminal de conteneur, l'onglet Docker, les gestes, le
 * sondage du shell —, avec un `spawn` doublé qui ne fait que regarder.
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { aliasCleHote, cibleSsh, CibleSshError } from './spark-ssh.js';
import { CHEMIN_CONTENEUR, CHEMIN_DEPANNAGE, Session, sonderSshd } from './terminal.js';
import { relever } from './docker.js';
import { agir } from './gestes-docker.js';
import { sonderShell } from './shell-conteneur.js';

const ID = '5f3a9c0e1b2d4f6a8c0e1b2d';
const AUTRE = '0a1b2c3d4e5f60718293a4b5';
const SPARK = { name: 'redaction-devis', id: ID, ipv4_address: '10.77.0.17',
                incus_name: 'redaction-devis', state: 'running' };
const TUNNEL = { jumpArgs: () => ['-J', 'ubuntu@203.0.113.10:22'],
                 forgeArgs: () => ['ubuntu@203.0.113.10'] };

/** Un `spawn` doublé : il retient les arguments et rend le code demandé. */
function fauxSpawn({ code = 0, sortie = '' } = {}) {
  const vus = [];
  const spawnFn = (programme, args) => {
    vus.push({ programme, args });
    const e = new EventEmitter();
    e.stdout = new EventEmitter();
    e.stderr = new EventEmitter();
    e.kill = () => {};
    setImmediate(() => {
      if (sortie) e.stdout.emit('data', Buffer.from(sortie));
      e.emit('exit', code);
      e.emit('close', code);
    });
    return e;
  };
  return { spawnFn, vus };
}

/** La cible attendue : l'alias, PUIS le compte et l'adresse. */
function cibleAttendue(args, compte = 'root', id = ID) {
  const i = args.indexOf(`${compte}@10.77.0.17`);
  assert.ok(i > 1, `la cible ${compte}@10.77.0.17 manque : ${args.join(' ')}`);
  assert.deepEqual(args.slice(i - 2, i + 1),
    ['-o', `HostKeyAlias=spark-${id}`, `${compte}@10.77.0.17`]);
}

// --- L'alias ----------------------------------------------------------------

test('l’alias est celui de l’identifiant, le même que sparkd compose', () => {
  assert.equal(aliasCleHote(ID), `spark-${ID}`);
});

test('un identifiant hors motif ne donne AUCUN alias (§81.4)', () => {
  for (const piege of [undefined, null, '', 'A1B2', 'a b', 'a;rm -rf /', '$(id)',
                       '-oProxyCommand=x', '-abc', 'a'.repeat(65), 42]) {
    assert.equal(aliasCleHote(piege), null, String(piege));
  }
});

test('même adresse, deux identifiants : deux noms de clé (§81.1)', () => {
  const a = cibleSsh(SPARK, 'root');
  const b = cibleSsh({ ...SPARK, id: AUTRE }, 'root');
  assert.equal(a.at(-1), b.at(-1), 'la même adresse');
  assert.notEqual(a[1], b[1], 'deux alias');
});

test('sans identifiant valide, cibleSsh REFUSE, en nommant le Spark', () => {
  for (const spark of [{ ...SPARK, id: undefined }, { ...SPARK, id: 'a b' }]) {
    assert.throws(() => cibleSsh(spark, 'root'),
      (e) => e instanceof CibleSshError && /redaction-devis/.test(e.message)
             && /§81\.4/.test(e.message));
  }
});

// --- Chaque connexion de la console -----------------------------------------

test('la sonde du sshd porte l’alias, pour le compte demandé', async () => {
  const { spawnFn, vus } = fauxSpawn();
  await sonderSshd({ tunnel: TUNNEL, spark: SPARK, spawn: spawnFn, compte: 'spark-docker' });
  cibleAttendue(vus[0].args, 'spark-docker');
});

test('la session du terminal porte l’alias', () => {
  const session = new Session({ tunnel: TUNNEL, spark: SPARK, compte: 'spark-docker' });
  cibleAttendue(session.argv().arguments_, 'spark-docker');
});

test('le terminal d’un conteneur porte l’alias', () => {
  const session = new Session({ tunnel: TUNNEL, spark: SPARK, chemin: CHEMIN_CONTENEUR,
                                conteneur: 'devis-web-1', shell: '/bin/sh' });
  cibleAttendue(session.argv().arguments_.slice(0, -1));
});

test('le dépannage vise la FORGE, sans alias de Spark (§81.2)', () => {
  const session = new Session({ tunnel: TUNNEL, spark: SPARK, chemin: CHEMIN_DEPANNAGE,
                                motifDepannage: 'sshd_muet' });
  assert.ok(!session.argv().arguments_.some((a) => String(a).startsWith('HostKeyAlias')));
});

test('l’onglet Docker porte l’alias', async () => {
  const { spawnFn, vus } = fauxSpawn({ code: 0, sortie: '' });
  await relever({ tunnel: TUNNEL, spark: SPARK, spawn: spawnFn });
  assert.ok(vus.length >= 1);
  for (const vu of vus) cibleAttendue(vu.args);
});

test('un geste Docker porte l’alias', async () => {
  const { spawnFn, vus } = fauxSpawn({ code: 0, sortie: 'devis-web-1\n' });
  await agir({ tunnel: TUNNEL, spark: SPARK, nom: 'devis-web-1', geste: 'stop',
               spawn: spawnFn });
  cibleAttendue(vus[0].args);
});

test('le sondage du shell d’un conteneur porte l’alias', async () => {
  const { spawnFn, vus } = fauxSpawn({ code: 0, sortie: '/bin/sh\n' });
  await sonderShell({ tunnel: TUNNEL, spark: SPARK, nom: 'devis-web-1', spawn: spawnFn });
  cibleAttendue(vus[0].args);
});

test('un Spark sans identifiant : AUCUN ssh ne part, d’aucun chemin (§81.4)', async () => {
  const sansId = { ...SPARK, id: undefined };
  const { spawnFn, vus } = fauxSpawn();
  await assert.rejects(sonderSshd({ tunnel: TUNNEL, spark: sansId, spawn: spawnFn }), CibleSshError);
  await assert.rejects(relever({ tunnel: TUNNEL, spark: sansId, spawn: spawnFn }), CibleSshError);
  await assert.rejects(agir({ tunnel: TUNNEL, spark: sansId, nom: 'w', geste: 'stop',
                              spawn: spawnFn }), CibleSshError);
  await assert.rejects(sonderShell({ tunnel: TUNNEL, spark: sansId, nom: 'w', spawn: spawnFn }),
    CibleSshError);
  assert.throws(() => new Session({ tunnel: TUNNEL, spark: sansId }).argv(), CibleSshError);
  assert.equal(vus.length, 0);
});
