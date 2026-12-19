/**
 * @verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.2 (le mode se déduit des zones du compte), §82.3 (la
 *           consigne du propriétaire : CNAME, ALIAS à l'apex, jamais de A), §82.5 (chaque ligne du tableau des
 *           verdicts), §82.6 (l'ancre proposée), §82.7 (une ancre hors zone, ou à l'apex d'une zone, refusée)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classer, ancreProposee, composerAncre, consigne, verdict,
} from './dns-externe.js';

const ZONES = [{ zone: 'exemple.tech' }, { zone: 'staging.exemple.tech' }];
const FORGE = '203.0.113.10';
const ANCRE = 'app.client.ancres.exemple.tech';

// --- le classement (§82.2) ----------------------------------------------------------

test('un domaine d’une zone du compte est géré, par sa zone la plus spécifique', () => {
  assert.deepEqual(classer('api.staging.exemple.tech', ZONES), { mode: 'gere', zone: 'staging.exemple.tech' });
  assert.deepEqual(classer('exemple.tech', ZONES), { mode: 'gere', zone: 'exemple.tech' });
});

test('un domaine qu’aucune zone du compte ne contient est externe', () => {
  assert.deepEqual(classer('app.client.com', ZONES), { mode: 'externe', zone: null });
  // Un suffixe de texte n'est pas une zone : « autreexemple.tech » n'est pas sous « exemple.tech ».
  assert.equal(classer('autreexemple.tech', ZONES).mode, 'externe');
});

// --- l'ancre proposée, puis composée (§82.6, §82.7) ---------------------------------

test('l’ancre proposée est le domaine sans son dernier niveau, la zone pré-choisie s’il n’y en a qu’une', () => {
  assert.deepEqual(ancreProposee('app.lumissoly.com', [{ zone: 'lelabs.tech' }]),
                   { zone: 'lelabs.tech', libelle: 'app.lumissoly' });
  assert.deepEqual(ancreProposee('app.lumissoly.com', ZONES), { zone: '', libelle: 'app.lumissoly' });
});

test('composer l’ancre rend le nom complet, minuscule, sans point final', () => {
  assert.equal(composerAncre({ zone: 'lelabs.tech', libelle: ' App.Lumissoly.Customers. ' }, ZONES.concat({ zone: 'lelabs.tech' })),
               'app.lumissoly.customers.lelabs.tech');
});

test('une ancre hors des zones du compte est refusée', () => {
  assert.throws(() => composerAncre({ zone: 'ailleurs.tech', libelle: 'app' }, ZONES), /aucune zone du compte/);
});

test('une ancre à l’apex d’une zone est refusée : elle remplacerait l’adresse du domaine lui-même', () => {
  assert.throws(() => composerAncre({ zone: 'exemple.tech', libelle: '' }, ZONES), /apex/);
});

test('une ancre sans zone choisie, ou mal formée, est refusée en le disant', () => {
  assert.throws(() => composerAncre({ zone: '', libelle: 'app' }, ZONES), /zone/);
  assert.throws(() => composerAncre({ zone: 'exemple.tech', libelle: 'a b' }, ZONES), /invalide/);
  assert.throws(() => composerAncre({ zone: 'exemple.tech', libelle: '*.x' }, ZONES), /joker/);
});

// --- la consigne (§82.3) ---------------------------------------------------------------

test('hors apex, la consigne est un CNAME vers l’ancre, avec ses points finaux', () => {
  const c = consigne({ domaine: 'app.client.com', ancre: ANCRE, apex: false });
  assert.equal(c.type, 'CNAME');
  assert.equal(c.nom, 'app.client.com.');
  assert.equal(c.valeur, `${ANCRE}.`);
  assert.equal(c.ttl, 300);
  assert.equal(c.avertissements.length, 3);
  assert.ok(c.avertissements.some((a) => /CAA/.test(a)));
  assert.ok(c.avertissements.some((a) => /mandataire|proxied/.test(a)));
});

test('à l’apex, la consigne est un ALIAS, et dit ce qu’il faut faire sans lui', () => {
  const c = consigne({ domaine: 'client.com', ancre: ANCRE, apex: true });
  assert.equal(c.type, 'ALIAS');
  assert.match(c.note, /www\.client\.com/);
});

test('la consigne n’est JAMAIS un A ou un AAAA (décision du responsable)', () => {
  for (const apex of [true, false]) {
    const c = consigne({ domaine: 'client.com', ancre: ANCRE, apex });
    assert.ok(!['A', 'AAAA'].includes(c.type));
    assert.ok(!JSON.stringify(c).includes(FORGE), 'l’adresse de la Forge n’entre pas dans la consigne');
  }
});

// --- les verdicts (§82.5), une preuve par ligne du tableau --------------------------

const ICI = { etat: 'ici', data: FORGE };
const v = (proprietaire, { ancre = ANCRE, ancreEtat = ICI } = {}) =>
  verdict({ domaine: 'app.client.com', ancre, proprietaire, ancreEtat, adresseForge: FORGE });

test('CNAME vers l’ancre, ancre vers la Forge : conforme', () => {
  assert.equal(v({ etat: 'cname', cible: ANCRE, apex: false }).etat, 'conforme');
});

test('apex en A vers la Forge, ancre vers la Forge : conforme, l’indiscernable dit', () => {
  const r = v({ etat: 'adresse', adresses: [FORGE], apex: true });
  assert.equal(r.etat, 'conforme');
  assert.equal(r.via, 'alias');
  assert.match(r.detail, /indiscernable|ne peut pas distinguer/);
});

test('CNAME vers l’ancre, ancre absente ou hors zone : ancre-absente', () => {
  assert.equal(v({ etat: 'cname', cible: ANCRE }, { ancreEtat: { etat: 'absent' } }).etat, 'ancre-absente');
  assert.equal(v({ etat: 'cname', cible: ANCRE }, { ancreEtat: { etat: 'hors-zone' } }).etat, 'ancre-absente');
});

test('CNAME vers l’ancre, ancre qui pointe ailleurs : ancre-ailleurs, valeur nommée', () => {
  const r = v({ etat: 'cname', cible: ANCRE }, { ancreEtat: { etat: 'ailleurs', data: '198.51.100.7' } });
  assert.equal(r.etat, 'ancre-ailleurs');
  assert.equal(r.valeur, '198.51.100.7');
});

test('CNAME vers une autre cible : ailleurs, la cible nommée', () => {
  const r = v({ etat: 'cname', cible: 'cible.tierce.test' });
  assert.equal(r.etat, 'ailleurs');
  assert.equal(r.valeur, 'cible.tierce.test');
});

test('hors apex, un A vers la Forge : a-direct (marche, refusé)', () => {
  assert.equal(v({ etat: 'adresse', adresses: [FORGE], apex: false }).etat, 'a-direct');
});

test('une adresse qui n’est pas la Forge : ailleurs, nommée', () => {
  const r = v({ etat: 'adresse', adresses: ['198.51.100.9'], apex: false });
  assert.equal(r.etat, 'ailleurs');
  assert.equal(r.valeur, '198.51.100.9');
});

test('absent ou inexistant : en attente du propriétaire, la consigne rappelée', () => {
  for (const etat of ['absent', 'inexistant']) {
    const r = v({ etat, apex: false });
    assert.equal(r.etat, 'en-attente');
    assert.equal(r.consigne.type, 'CNAME');
  }
});

test('illisible : la raison voyage', () => {
  const r = v({ etat: 'illisible', raison: 'délai dépassé' });
  assert.equal(r.etat, 'illisible');
  assert.equal(r.detail, 'délai dépassé');
});

test('une route sans ancre : sans-ancre, quoi que porte le propriétaire', () => {
  assert.equal(v({ etat: 'adresse', adresses: [FORGE] }, { ancre: null, ancreEtat: null }).etat, 'sans-ancre');
  assert.equal(v({ etat: 'cname', cible: ANCRE }, { ancre: null, ancreEtat: null }).etat, 'sans-ancre');
});
