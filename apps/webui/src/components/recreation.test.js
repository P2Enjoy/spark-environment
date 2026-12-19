/**
 * @verifies docs/BACKLOG.md#SPK-211 (tranches C et D) · docs/DAT.md §43.7 bis.3
 *           (le repère), §43.7 bis.4 (la confirmation qui nomme chaque conteneur
 *           et son fichier de composition ; les recréations une par une ; un
 *           refus qui n'arrête pas les suivantes ; le Spark protégé) ·
 *           docs/DESIGN_SYSTEM.md §6.22, §6.23, §9.7, §9.9 ·
 *           docs/DESIGN_SYSTEM_APP.md SPK-DS-65
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  RECREATION_VIDE, aRecreer, lecteurs, dateChangement, motifRepere, preparer,
  recreerEnSerie, renderConfirmation, renderAvancement,
} from './recreation.js';

const ENV_RETARD = { state: 'a_recreer', reads: ['/etc/spark/env', '/run/spark/secrets'],
                     files: ['/run/spark/secrets'], changed_at: '2026-12-10T02:32:43.118000+00:00',
                     definition: { project: 'devis', service: 'api', configFiles: ['/srv/devis/compose.yml'] } };
const RELEVE = { state: 'ok', containers: [
  { name: 'devis-api-1', env: ENV_RETARD },
  { name: 'devis-worker-1', env: { state: 'a_jour', reads: ['/etc/spark/env'] } },
  { name: 'devis-base-1', env: { state: 'sans_lecture', reads: [] } },
  { name: 'sidecar', env: { state: 'hors_compose', reads: [] } },
] };

test('aRecreer ne retient que les conteneurs marqués', () => {
  assert.deepEqual(aRecreer(RELEVE).map((c) => c.name), ['devis-api-1']);
  assert.deepEqual(aRecreer(null), []);
});

test('lecteurs : qui lit ce fichier, à recréer ou non (la liste de la case)', () => {
  assert.deepEqual(lecteurs(RELEVE, '/etc/spark/env').map((c) => c.name), ['devis-api-1', 'devis-worker-1']);
  assert.deepEqual(lecteurs(RELEVE, '/run/spark/secrets').map((c) => c.name), ['devis-api-1']);
});

test('le motif du repère nomme le fichier et la date du changement', () => {
  const motif = motifRepere(ENV_RETARD);
  assert.match(motif, /^lit \/run\/spark\/secrets, changé le \d{2}\/12 à \d{2}:\d{2}, après sa création$/);
  assert.equal(dateChangement('hier'), null);
  assert.equal(motifRepere({ files: ['/etc/spark/env'] }), 'lit /etc/spark/env, après sa création');
});

test('la confirmation NOMME chaque conteneur, son fichier de composition, et dit la perte', () => {
  const html = renderConfirmation(preparer([RELEVE.containers[0],
    { name: 'devis-cron-1', env: { ...ENV_RETARD, files: ['/etc/spark/env'] } }]));
  assert.match(html, /Recréer ces 2 conteneurs \?/);
  assert.match(html, /devis-api-1<\/strong> — d’après\s*<span class="technique">\/srv\/devis\/compose\.yml/);
  assert.match(html, /devis-cron-1/);
  assert.match(html, /hors de ses volumes est\s+perdu/);
  assert.match(html, /class="bouton bouton--destructif"[^>]*data-recreation-confirme="docker"/);
  assert.match(html, /Recréer les 2 conteneurs/);
  assert.match(html, /data-recreation-annule="docker">Annuler/);
});

test('un seul conteneur : la confirmation le nomme au singulier', () => {
  const html = renderConfirmation(preparer([RELEVE.containers[0]]));
  assert.match(html, /Recréer « devis-api-1 » \?/);
  assert.match(html, /Recréer ce conteneur/);
});

test('sur un Spark protégé, l’engagement est présent, désactivé, et nomme la levée', () => {
  const html = renderConfirmation(preparer([RELEVE.containers[0]]), { protege: true });
  assert.match(html, /data-recreation-confirme="docker"\s+disabled aria-describedby="gel-recreation-docker"/);
  assert.match(html, /Levez la protection sur l’onglet Infos/);
});

test('rien à confirmer, ou déjà parti : pas de confirmation', () => {
  assert.equal(renderConfirmation(RECREATION_VIDE), '');
  assert.equal(renderConfirmation({ ...preparer([RELEVE.containers[0]]), enCours: true }), '');
});

test('les recréations partent UNE PAR UNE, et un refus n’arrête pas les suivantes', async () => {
  const vus = [];
  let enVol = 0;
  const etapes = [];
  const lignes = await recreerEnSerie(['a', 'b', 'c'], {
    poster: async (nom) => {
      enVol += 1;
      assert.equal(enVol, 1, 'jamais deux recréations à la fois');
      vus.push(nom);
      await new Promise((r) => setImmediate(r));
      enVol -= 1;
      if (nom === 'b') return { ok: false, corps: { state: 'echec', titre: 'Recréer : Compose a refusé', detail: 'No such image' } };
      return { ok: true, corps: { state: 'abouti' } };
    },
    surLigne: (l) => etapes.push(l.map((x) => x.statut).join(',')),
  });
  assert.deepEqual(vus, ['a', 'b', 'c']);
  assert.deepEqual(lignes.map((l) => l.statut), ['fait', 'refuse', 'fait']);
  assert.match(lignes[1].detail, /Compose a refusé — No such image/);
  assert.equal(etapes[0], 'attente,attente,attente');
  assert.ok(etapes.includes('fait,en-cours,attente'), 'l’avancement se voit ligne par ligne');
});

test('le refus du gel (423) est un refus, et une console muette se dit', async () => {
  const lignes = await recreerEnSerie(['a', 'b'], {
    poster: async (nom) => {
      if (nom === 'a') return { ok: false, corps: { state: 'echec', refus: 'protege', titre: 'Ce Spark est protégé' } };
      throw new Error('fetch failed');
    },
  });
  assert.deepEqual(lignes.map((l) => l.statut), ['refuse', 'refuse']);
  assert.match(lignes[0].detail, /protégé/);
  assert.match(lignes[1].detail, /La console n’a pas répondu : fetch failed/);
});

test('l’avancement s’annonce (role=status, aria-live) puis dit son bilan', () => {
  const enCours = renderAvancement({ ...RECREATION_VIDE, enCours: true,
    lignes: [{ name: 'a', statut: 'fait' }, { name: 'b', statut: 'en-cours' }] });
  assert.match(enCours, /role="status" aria-live="polite"/);
  assert.match(enCours, /Recréation 2 sur 2…/);
  assert.doesNotMatch(enCours, /Fermer ce compte rendu/, 'rien à fermer tant que ça tourne');
  const fini = renderAvancement({ ...RECREATION_VIDE, enCours: false,
    lignes: [{ name: 'a', statut: 'fait' }, { name: 'b', statut: 'refuse', detail: 'No such image' }] });
  assert.match(fini, /1 recréé\(s\), 1 refusé\(s\) sur 2\./);
  assert.match(fini, /class="refus"/);
  assert.match(fini, /badge--danger">refusé/);
  assert.match(fini, /Fermer ce compte rendu/);
});
