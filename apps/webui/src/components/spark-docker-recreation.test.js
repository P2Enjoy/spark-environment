/**
 * @verifies docs/BACKLOG.md#SPK-211 (tranche C) · docs/DAT.md §43.7 bis.3 (le
 *           repère « À recréer » ; un état non vérifié se dit, l'état ordinaire
 *           ne fait pas de bruit), §43.7 bis.4 (« Recréer » sur la ligne,
 *           « Recréer les N », Spark protégé) · docs/DESIGN_SYSTEM.md §6.8 (la
 *           pastille porte sa sortie), §9.9 · docs/DESIGN_SYSTEM_APP.md SPK-DS-65
 *
 * Rouge sur le code d'avant : la liste ne portait aucun repère, et le seul geste
 * de recréation vivait dans l'inspection de chaque conteneur — un par un.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DOCKER_VIDE, renderDocker } from './spark-docker.js';
import { preparer } from './recreation.js';

const SPARK = { name: 'devis', state: 'running' };
const RETARD = { state: 'a_recreer', reads: ['/run/spark/secrets'], files: ['/run/spark/secrets'],
                 changed_at: '2026-12-10T02:32:43.118000+00:00',
                 definition: { project: 'devis', service: 'api', configFiles: ['/srv/devis/compose.yml'] } };
const ligne = (name, env) => ({ id: name, name, state: 'running', status: 'Up', image: 'x', ports: '', env });
const releve = (...containers) => ({ ...DOCKER_VIDE, status: 'pret', releve: { state: 'ok', containers } });

test('un conteneur à recréer porte le repère, le fichier, et son geste SUR SA LIGNE', () => {
  const html = renderDocker(SPARK, releve(ligne('devis-api-1', RETARD), ligne('devis-worker-1', { state: 'a_jour', reads: [] })));
  const api = html.split('data-conteneur-ligne="devis-api-1"')[1].split('</tr>')[0];
  assert.match(api, /badge badge--accent">À recréer/);
  assert.match(api, /lit \/run\/spark\/secrets, changé le/);
  assert.match(api, /data-recreation="un" data-conteneur="devis-api-1"[\s\S]*Recréer<\/button>/);
  assert.match(api, /aria-label="Recréer devis-api-1"/);
  const worker = html.split('data-conteneur-ligne="devis-worker-1"')[1].split('</tr>')[0];
  assert.doesNotMatch(worker, /À recréer|data-recreation=/, 'l’état ordinaire ne fait pas de bruit');
});

test('« Recréer les N » au-dessus de la liste, qui les nomme', () => {
  const html = renderDocker(SPARK, releve(ligne('a-1', RETARD), ligne('b-1', RETARD), ligne('c-1', { state: 'a_jour' })));
  assert.match(html, /2 conteneur\(s\) n’ont pas encore l’environnement actuel<\/strong> :\s*a-1, b-1/);
  assert.match(html, /data-recreation="tous"[\s\S]*Recréer les 2<\/button>/);
});

test('rien à recréer : ni bandeau ni bouton', () => {
  const html = renderDocker(SPARK, releve(ligne('a-1', { state: 'a_jour' }), ligne('b-1', { state: 'hors_compose' })));
  assert.doesNotMatch(html, /data-recreation|n’ont pas encore/);
});

test('un état non vérifié se DIT, une seule fois pour sa raison', () => {
  const env = { state: 'indetermine', reads: [], reason: 'Le runtime de cette Forge ne date pas encore ses dépôts d’environnement : mettez-le à jour.' };
  const html = renderDocker(SPARK, releve(ligne('a-1', env), ligne('b-1', env)));
  assert.equal(html.match(/environnement non vérifié<\/span>/g).length, 2);
  assert.equal(html.match(/mettez-le à jour/g).length, 1, 'la raison est dite une fois');
  assert.doesNotMatch(html, /data-recreation/);
});

test('sur un Spark protégé, les deux boutons restent visibles, désactivés, avec la levée', () => {
  const html = renderDocker({ ...SPARK, protected: true }, releve(ligne('a-1', RETARD)));
  assert.match(html, /data-recreation="tous"\s+disabled aria-describedby="gel-recreation-docker"/);
  assert.match(html, /data-recreation="un" data-conteneur="a-1"[\s\S]*?disabled aria-describedby="gel-recreation-docker"/);
  assert.match(html, /id="gel-recreation-docker"[\s\S]*Levez la protection/);
  assert.match(html, /À recréer/, 'le repère reste affiché');
});

test('la confirmation prend la place du bandeau (§6.22)', () => {
  const etat = { ...releve(ligne('a-1', RETARD)), recreation: preparer([ligne('a-1', RETARD)]) };
  const html = renderDocker(SPARK, etat);
  assert.match(html, /Recréer « a-1 » \?/);
  assert.doesNotMatch(html, /data-recreation-bandeau/);
});
