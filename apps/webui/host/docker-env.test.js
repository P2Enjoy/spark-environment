/**
 * @verifies docs/BACKLOG.md#SPK-211 (tranche B) · docs/DAT.md §43.7 bis.1
 *           (« lit ce fichier » : le `env_file:` de la définition, lu sans aucune
 *           valeur), §43.7 bis.3 (les trois conditions, les cinq états, la
 *           relecture au plus une fois par minute et par projet), §43.7 bis.5 (les
 *           clés `config` et `creations` du doublon)
 *
 * LE défaut que ces preuves gardent (constat du Spark `devis`, 2026-12-10) : un
 * secret changé, la cellule redémarrée, le MÊME conteneur relancé avec
 * l'ancienne valeur — et l'onglet Docker n'en disait rien. Le repère « À
 * recréer » doit le dire, et ne jamais dire « à jour » sans l'avoir vérifié.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import {
  A_RECREER, A_JOUR, SANS_LECTURE, HORS_COMPOSE, INDETERMINE, FICHIERS,
  CREATIONS, analyserCreations, commandeDefinitions, lecturesDe, instantMicro,
  etatEnv, creerCacheDefinitions, completerEnv, DUREE_DEFINITIONS,
} from './docker-env.js';
import { doublonPour, gesteDuDoublon } from './docker.js';
import { commandeRecreer } from './gestes-docker.js';

const SPARK = { name: 'devis', id: 'a1b2c3d4e5f6a7b8c9d0e1f2', ipv4_address: '10.77.0.21',
                incus_name: 'devis', state: 'running' };
const TUNNEL = { jumpArgs: () => ['-J', 'ubuntu@203.0.113.10:22'] };
const COMPOSE = { project: 'devis', service: 'api', workingDir: '/srv/devis',
                  configFiles: ['/srv/devis/compose.yml'], envFiles: [] };
const ETIQ = (service, projet = 'devis') => [projet, service, '/srv/devis',
  '/srv/devis/compose.yml', '', 'False'].join('\t');

/** Le constat de `devis` : conteneur créé à 01:31:38, secrets changés à 02:32:43. */
const CREE = '2026-12-10T01:31:38.412907551Z';
const LIVRAISON = {
  variables: { path: FICHIERS.variables, changed_at: null },
  secrets: { path: FICHIERS.secrets, changed_at: '2026-12-10T02:32:43.118000+00:00' },
};

function fauxSsh(reponses) {
  const vus = [];
  const spawnFn = (programme, args) => {
    const e = new EventEmitter();
    e.stdout = new EventEmitter();
    e.stderr = new EventEmitter();
    vus.push({ programme, args, commande: args[args.length - 1] });
    const r = typeof reponses === 'function'
      ? reponses(args[args.length - 1]) : (reponses[vus.length - 1] ?? { code: 0, sortie: '' });
    setImmediate(() => {
      if (r.sortie) e.stdout.emit('data', Buffer.from(r.sortie));
      if (r.erreurs) e.stderr.emit('data', Buffer.from(r.erreurs));
      e.emit('close', r.code);
    });
    return e;
  };
  return { spawnFn, vus };
}

const CONFIG_DEVIS = JSON.stringify({ name: 'devis', services: {
  api: { image: 'devis-api', env_file: [{ path: FICHIERS.variables }, { path: FICHIERS.secrets, required: true }] },
  worker: { image: 'devis-api', env_file: [{ path: FICHIERS.variables }] },
  base: { image: 'postgres:16', environment: { POSTGRES_DB: 'devis' } },
} });

// --- Les lectures, et ce qu'elles ne font PAS traverser ---------------------

test('la lecture des définitions emploie --no-env-resolution, et les mêmes étiquettes que Recréer', () => {
  const commande = commandeDefinitions(COMPOSE);
  assert.match(commande, /config --no-env-resolution --format json$/);
  // Mêmes -p, --project-directory et -f que la recréation (§37.7.5) : le même projet.
  const prefixe = commandeRecreer(COMPOSE).split(' up -d')[0];
  assert.ok(commande.startsWith(prefixe), `${commande}\n  ne commence pas par\n${prefixe}`);
});

test('les valeurs des étiquettes sont citées pour le shell distant', () => {
  const commande = commandeDefinitions({ ...COMPOSE, workingDir: "/srv/l'appli; rm -rf /" });
  assert.ok(commande.includes("'/srv/l'\\''appli; rm -rf /'"));
});

test('la création se lit à la nanoseconde, par inspect et non par ps', () => {
  assert.match(CREATIONS, /\{\{\.Created\}\}/);
  assert.doesNotMatch(CREATIONS, /CreatedAt/);
  assert.match(CREATIONS, /xargs -r/, 'un Spark sans conteneur ne lance pas un inspect vide');
});

test('analyserCreations rend la création et la définition Compose de chaque conteneur', () => {
  const vu = analyserCreations(`/devis-api-1\t${CREE}\t${ETIQ('api')}\n`
    + '/sidecar\t2026-12-10T01:00:00Z\t\t\t\t\t\t\n\nligne-cassee\n');
  assert.deepEqual(vu.get('devis-api-1'), { created: CREE, compose: { ...COMPOSE } });
  assert.equal(vu.get('sidecar').compose, null, 'lancé par docker run');
  assert.equal(vu.has('ligne-cassee'), false, 'une ligne mal formée est ignorée');
});

test('lecturesDe lit les trois formes de env_file, et refuse ce qui n’est pas du Compose', () => {
  const vu = lecturesDe(JSON.stringify({ services: {
    a: { env_file: [{ path: '/etc/spark/env' }] },
    b: { env_file: '/run/spark/secrets' },
    c: { env_file: ['/etc/spark/env', '/srv/autre.env'] },
    d: { image: 'x' },
  } }));
  assert.deepEqual([...vu.get('a')], ['/etc/spark/env']);
  assert.deepEqual([...vu.get('b')], ['/run/spark/secrets']);
  assert.deepEqual([...vu.get('c')], ['/etc/spark/env', '/srv/autre.env']);
  assert.deepEqual([...vu.get('d')], []);
  assert.equal(lecturesDe('no such service'), null);
  assert.equal(lecturesDe('{"name":"x"}'), null);
});

test('instantMicro lit la nanoseconde de Docker et la microseconde de sparkd', () => {
  assert.equal(instantMicro('2026-12-10T02:32:43.118000+00:00') - instantMicro('2026-12-10T02:32:43Z'), 118000);
  assert.equal(instantMicro('2026-12-10T02:32:43.000000999Z'), instantMicro('2026-12-10T02:32:43Z'));
  assert.equal(instantMicro('2026-12-10T03:32:43+01:00'), instantMicro('2026-12-10T02:32:43Z'));
  assert.equal(instantMicro(null), null);
  assert.equal(instantMicro('hier'), null);
});

// --- Les cinq états (§43.7 bis.3) ------------------------------------------

const creation = (created = CREE, compose = COMPOSE) => ({ created, compose });

test('LE constat de devis : créé avant le changement des secrets qu’il lit → À recréer', () => {
  const vu = etatEnv({ creation: creation(), lus: new Set([FICHIERS.variables, FICHIERS.secrets]),
                       livraison: LIVRAISON });
  assert.equal(vu.state, A_RECREER);
  assert.deepEqual(vu.files, [FICHIERS.secrets], 'seul le fichier changé est en retard');
  assert.equal(vu.changed_at, LIVRAISON.secrets.changed_at);
  assert.deepEqual(vu.reads, [FICHIERS.variables, FICHIERS.secrets]);
});

test('créé APRÈS le changement → à jour, même dans la même seconde', () => {
  const vu = etatEnv({ creation: creation('2026-12-10T02:32:43.500000000Z'),
                       lus: new Set([FICHIERS.secrets]), livraison: LIVRAISON });
  assert.equal(vu.state, A_JOUR);
});

test('un service qui ne lit PAS le fichier changé n’est pas marqué', () => {
  const vu = etatEnv({ creation: creation(), lus: new Set([FICHIERS.variables]), livraison: LIVRAISON });
  assert.equal(vu.state, A_JOUR, 'il lit les variables, qui n’ont pas changé');
  assert.equal(etatEnv({ creation: creation(), lus: new Set(['/srv/autre.env']),
                         livraison: LIVRAISON }).state, SANS_LECTURE);
});

test('aucun changement constaté (changed_at nul) → à jour, jamais à recréer', () => {
  const vu = etatEnv({ creation: creation(), lus: new Set([FICHIERS.secrets]), livraison: {
    variables: { path: FICHIERS.variables, changed_at: null },
    secrets: { path: FICHIERS.secrets, changed_at: null } } });
  assert.equal(vu.state, A_JOUR);
});

test('hors Compose : rien à relire, rien à offrir', () => {
  assert.equal(etatEnv({ creation: creation(CREE, null), lus: null, livraison: LIVRAISON }).state,
               HORS_COMPOSE);
});

test('ne pas avoir vérifié n’est JAMAIS « à jour » : définition illisible, runtime ancien, date absente', () => {
  const sans = etatEnv({ creation: creation(), lus: null, livraison: LIVRAISON });
  assert.equal(sans.state, INDETERMINE);
  assert.ok(sans.reason);
  const ancien = etatEnv({ creation: creation(), lus: new Set([FICHIERS.secrets]), livraison: undefined });
  assert.equal(ancien.state, INDETERMINE);
  assert.match(ancien.reason, /mettez-le à jour/);
  assert.equal(etatEnv({ creation: creation('?'), lus: new Set([FICHIERS.secrets]),
                         livraison: LIVRAISON }).state, INDETERMINE);
});

// --- Le doublon (§43.7 bis.5) ----------------------------------------------

test('le doublon distingue la lecture des définitions de la recréation, et les créations de l’inspection', () => {
  assert.equal(gesteDuDoublon(commandeDefinitions(COMPOSE)), 'config');
  assert.equal(gesteDuDoublon(commandeRecreer(COMPOSE)), 'compose');
  assert.equal(gesteDuDoublon(CREATIONS), 'creations');
  assert.equal(gesteDuDoublon("docker inspect 'x' --format '{{.Name}}'"), 'inspect');
  assert.equal(gesteDuDoublon('docker ps -a --no-trunc'), 'ps');
  const table = JSON.stringify({ config: 'C', creations: 'K', compose: 'R', '*': 'D' });
  assert.equal(doublonPour(table, commandeDefinitions(COMPOSE)), 'C');
  assert.equal(doublonPour(table, CREATIONS), 'K');
});

// --- Le relevé complété, par le vrai chemin SSH ------------------------------

const RELEVE = { spark: 'devis', state: 'ok', containers: [
  { id: '1', name: 'devis-api-1' }, { id: '2', name: 'devis-worker-1' },
  { id: '3', name: 'devis-base-1' }, { id: '4', name: 'sidecar' }] };

const CREATIONS_DEVIS = [`/devis-api-1\t${CREE}\t${ETIQ('api')}`,
  `/devis-worker-1\t2026-12-10T02:40:00.000000000Z\t${ETIQ('worker')}`,
  `/devis-base-1\t${CREE}\t${ETIQ('base')}`,
  '/sidecar\t2026-12-10T01:00:00Z\t\t\t\t\t\t'].join('\n') + '\n';

test('le relevé complété marque le conteneur périmé, et lui seul', async () => {
  const { spawnFn, vus } = fauxSsh((commande) => (/container inspect/.test(commande)
    ? { code: 0, sortie: CREATIONS_DEVIS } : { code: 0, sortie: CONFIG_DEVIS }));
  const vu = await completerEnv(RELEVE, { tunnel: TUNNEL, spark: SPARK, livraison: LIVRAISON,
                                          definitions: creerCacheDefinitions(), spawn: spawnFn });
  const etat = Object.fromEntries(vu.containers.map((c) => [c.name, c.env.state]));
  assert.deepEqual(etat, { 'devis-api-1': A_RECREER, 'devis-worker-1': A_JOUR,
                           'devis-base-1': SANS_LECTURE, sidecar: HORS_COMPOSE });
  assert.equal(vus.length, 2, 'une lecture des créations, une seule lecture pour tout le projet');
  assert.equal(vus[0].programme, 'ssh', 'le chemin normal du §37.2');
  assert.ok(vus.every((v) => !/config --format|config$/.test(v.commande)),
            'jamais la forme de config qui rend les valeurs');
});

test('les définitions ne sont relues qu’une fois par minute et par projet', async () => {
  let horloge = 0;
  const definitions = creerCacheDefinitions({ maintenant: () => horloge });
  const { spawnFn, vus } = fauxSsh((commande) => (/container inspect/.test(commande)
    ? { code: 0, sortie: CREATIONS_DEVIS } : { code: 0, sortie: CONFIG_DEVIS }));
  const passage = () => completerEnv(RELEVE, { tunnel: TUNNEL, spark: SPARK, livraison: LIVRAISON,
                                               definitions, spawn: spawnFn });
  await passage();
  horloge = 5_000;
  await passage();
  assert.equal(vus.filter((v) => /config --no-env-resolution/.test(v.commande)).length, 1, 'cinq secondes plus tard : en mémoire');
  horloge = DUREE_DEFINITIONS;
  await passage();
  assert.equal(vus.filter((v) => /config --no-env-resolution/.test(v.commande)).length, 2, 'une minute plus tard : relue');
});

test('une lecture de définition RATÉE n’est pas retenue, et rend indéterminé', async () => {
  const definitions = creerCacheDefinitions({ maintenant: () => 0 });
  let rate = true;
  const { spawnFn, vus } = fauxSsh((commande) => {
    if (/container inspect/.test(commande)) return { code: 0, sortie: CREATIONS_DEVIS };
    return rate ? { code: 15, erreurs: 'unknown flag: --no-env-resolution' } : { code: 0, sortie: CONFIG_DEVIS };
  });
  const passage = () => completerEnv(RELEVE, { tunnel: TUNNEL, spark: SPARK, livraison: LIVRAISON,
                                               definitions, spawn: spawnFn });
  const premier = await passage();
  assert.equal(premier.containers.find((c) => c.name === 'devis-api-1').env.state, INDETERMINE);
  rate = false;
  const second = await passage();
  assert.equal(second.containers.find((c) => c.name === 'devis-api-1').env.state, A_RECREER);
  assert.equal(vus.filter((v) => /config --no-env-resolution/.test(v.commande)).length, 2, 'le passage suivant a retenté');
});

test('une panne de la lecture des créations ne fait pas échouer l’inventaire', async () => {
  const { spawnFn } = fauxSsh([{ code: 1, erreurs: 'Cannot connect to the Docker daemon' }]);
  const vu = await completerEnv(RELEVE, { tunnel: TUNNEL, spark: SPARK, livraison: LIVRAISON,
                                          definitions: creerCacheDefinitions(), spawn: spawnFn });
  assert.equal(vu.state, 'ok');
  assert.equal(vu.containers.length, 4);
  assert.ok(vu.containers.every((c) => c.env.state === INDETERMINE));
});

test('un relevé sans conteneur, ou en échec, est rendu tel quel, sans aucune commande', async () => {
  const { spawnFn, vus } = fauxSsh([]);
  const vide = { spark: 'devis', state: 'sans_conteneur', containers: [] };
  assert.equal(await completerEnv(vide, { tunnel: TUNNEL, spark: SPARK, spawn: spawnFn }), vide);
  assert.equal(vus.length, 0);
});
