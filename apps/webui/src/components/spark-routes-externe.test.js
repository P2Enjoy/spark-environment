/**
 * @verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.5 (un badge par verdict, le détail en titre), §82.6
 *           (l'assistant de « Ajouter une route » : classement, ancre, aperçu, consigne), §82.7 (le champ
 *           « Ancre DNS » de « Modifier », le geste de la ligne), §82.9 (l'ancre n'est jamais un lien) ·
 *           docs/DESIGN_SYSTEM.md §6.8 (la pastille porte sa sortie), §6.27, §14.7 ·
 *           docs/DESIGN_SYSTEM_APP.md SPK-DS-64
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ADMIN_VIDE, renderEtatDns, renderRoutesPanel } from './spark-admin.js';

const SPARK = { name: 'client', state: 'running' };
const ANCRE = 'app.client.ancres.exemple.test';
const route = (domain, extra = {}) => ({
  domain, target_port: 3000, tls: 1, enabled: 1, applied_at: '2026-12-19T10:00:00+00:00',
  dns_anchor: null, ...extra });
const etats = (domaine, externe) => ({ etats: { [domaine]: { domain: domaine, etat: 'hors-zone', externe } } });
const ui = (extra = {}) => ({ ...ADMIN_VIDE, values: { ...ADMIN_VIDE.values }, ...extra });

const CONSIGNE = { type: 'CNAME', nom: 'app.client.test.', valeur: `${ANCRE}.`, ttl: 300,
                   avertissements: ['a', 'b', 'c'] };

// --- le badge (§82.5) ------------------------------------------------------------------

test('chaque verdict a son badge, sa couleur et son texte', () => {
  const cas = [
    [{ etat: 'conforme', via: 'cname' }, 'badge--success', 'CNAME → ancre'],
    [{ etat: 'conforme', via: 'alias', detail: 'indiscernable' }, 'badge--success', 'ALIAS → Forge'],
    [{ etat: 'ancre-absente' }, 'badge--danger', 'Ancre absente'],
    [{ etat: 'ancre-ailleurs', valeur: '198.51.100.7' }, 'badge--danger', 'Ancre → 198.51.100.7'],
    [{ etat: 'ailleurs', valeur: 'cible.tierce.test', proprietaire: { etat: 'cname' } }, 'badge--danger', 'CNAME → cible.tierce.test'],
    [{ etat: 'ailleurs', valeur: '198.51.100.9', proprietaire: { etat: 'adresse' } }, 'badge--danger', 'DNS → 198.51.100.9'],
    [{ etat: 'a-direct' }, 'badge--accent', 'A direct — à remplacer par un CNAME'],
    [{ etat: 'en-attente' }, 'badge--accent', 'En attente du propriétaire'],
    [{ etat: 'illisible', detail: 'délai dépassé' }, 'badge--neutral', 'Lecture impossible'],
    [{ etat: 'sans-ancre' }, 'badge--accent', 'Sans ancre'],
  ];
  for (const [externe, classe, texte] of cas) {
    const html = renderEtatDns(etats('app.client.test', externe), 'app.client.test');
    assert.ok(html.includes(classe), `${externe.etat} : ${classe}`);
    assert.ok(html.includes(texte), `${externe.etat} : « ${texte} »`);
    assert.ok(!html.includes('Zone hors du compte'), 'le badge d’avant ne survit pas');
  }
});

test('le détail va dans le titre du badge, pas dans son texte (§1.5 bis)', () => {
  const html = renderEtatDns(etats('app.client.test', { etat: 'illisible', detail: 'délai dépassé (3000 ms)' }),
                             'app.client.test');
  assert.match(html, /title="[^"]*délai dépassé \(3000 ms\)/);
});

test('un verdict inconnu retombe au neutre, jamais sur undefined (§14.7)', () => {
  const html = renderEtatDns(etats('app.client.test', { etat: 'nouveau' }), 'app.client.test');
  assert.ok(html.includes('badge--neutral') && html.includes('état inconnu'));
  assert.ok(!html.includes('undefined'));
});

// --- la ligne de la route ----------------------------------------------------------------

test('l’ancre se lit sur une ligne secondaire, en texte technique, JAMAIS en lien', () => {
  const html = renderRoutesPanel(SPARK, [route('app.client.test', { dns_anchor: ANCRE })],
    ui({ dnsRoutes: etats('app.client.test', { etat: 'conforme', via: 'cname' }) }));
  assert.ok(html.includes('Ancre DNS'));
  assert.ok(html.includes(ANCRE));
  assert.ok(!new RegExp(`<a[^>]*href="[^"]*${ANCRE.replaceAll('.', '\\.')}`).test(html), 'aucun lien vers l’ancre');
  assert.ok(html.includes('href="https://app.client.test'), 'le domaine public reste le lien');
});

test('une route externe porte le geste de son ancre à la place de « DNS », nommé par son effet', () => {
  const cas = [
    [{ etat: 'sans-ancre' }, 'Rattacher une ancre'],
    [{ etat: 'ancre-absente' }, 'Reposer l’ancre'],
    [{ etat: 'ancre-ailleurs', valeur: 'x' }, 'Reposer l’ancre'],
    [{ etat: 'conforme', via: 'cname' }, 'Ancre DNS'],
  ];
  for (const [externe, libelle] of cas) {
    const html = renderRoutesPanel(SPARK, [route('app.client.test', { dns_anchor: externe.etat === 'sans-ancre' ? null : ANCRE })],
      ui({ dnsRoutes: etats('app.client.test', externe) }));
    assert.ok(html.includes(`data-ancre-route="app.client.test">${libelle}</button>`), `${externe.etat} → ${libelle}`);
    assert.ok(!html.includes('data-dns-route="app.client.test"'), 'le DNS du propriétaire n’est pas le nôtre');
  }
});

test('une route gérée garde son bouton « DNS »', () => {
  const html = renderRoutesPanel(SPARK, [route('crm.exemple.test')],
    ui({ dnsRoutes: { etats: { 'crm.exemple.test': { domain: 'crm.exemple.test', etat: 'ici' } } } }));
  assert.ok(html.includes('data-dns-route="crm.exemple.test"'));
  assert.ok(!html.includes('data-ancre-route'));
});

test('la consigne du propriétaire se lit sous une route qui l’attend, pas sous une route conforme', () => {
  const attente = renderRoutesPanel(SPARK, [route('app.client.test', { dns_anchor: ANCRE })],
    ui({ dnsRoutes: etats('app.client.test', { etat: 'en-attente', consigne: CONSIGNE }) }));
  assert.ok(attente.includes('À poser chez le propriétaire'));
  assert.ok(attente.includes(`CNAME app.client.test. ${ANCRE}.`));
  assert.ok(attente.includes('data-copie-consigne="app.client.test"'));
  const conforme = renderRoutesPanel(SPARK, [route('app.client.test', { dns_anchor: ANCRE })],
    ui({ dnsRoutes: etats('app.client.test', { etat: 'conforme', via: 'cname' }) }));
  assert.ok(!conforme.includes('À poser chez le propriétaire'));
});

// --- l'assistant de « Ajouter une route » (§82.6) ------------------------------------------

const ouverte = (externe, values = {}) => ui({ open: 'route', values: { ...ADMIN_VIDE.values, domain: 'app.client.test', ...values }, externe });

test('un domaine géré n’ajoute rien à la modale', () => {
  const html = renderRoutesPanel(SPARK, [], ouverte({ ...ADMIN_VIDE.externe, domaine: 'crm.exemple.test',
                                                       releve: { mode: 'gere', zone: 'exemple.test' } }));
  assert.ok(!html.includes('id="ancre-zone"'));
});

test('sans fournisseur, la modale dit que l’ancre attendra, et la route reste déclarable', () => {
  const html = renderRoutesPanel(SPARK, [], ouverte({ ...ADMIN_VIDE.externe, domaine: 'app.client.test',
                                                       releve: { mode: 'indetermine', reason: 'Aucun jeton DNS' } }));
  assert.ok(html.includes('Aucun jeton DNS'));
  assert.ok(html.includes('Déclarer la route'));
  assert.ok(!html.includes('id="ancre-zone"'));
});

test('un domaine externe demande l’ancre : zone du compte, libellé avec la zone en suffixe', () => {
  const html = renderRoutesPanel(SPARK, [], ouverte({
    ...ADMIN_VIDE.externe, domaine: 'app.client.test',
    releve: { mode: 'externe', zones: ['exemple.test'],
              proprietaire: { etat: 'cname', cible: ANCRE, zone: 'client.test', serveurs: ['ns1.client.test'] },
              proposition: { zone: 'exemple.test', libelle: 'app.client' } } },
    { ancre_zone: 'exemple.test', ancre_libelle: 'app.client.ancres' }));
  assert.ok(html.includes('Tenu hors du compte'));
  assert.ok(html.includes('ns1.client.test'));
  assert.ok(html.includes(`CNAME → ${ANCRE}`), 'ce que le nom porte maintenant');
  assert.ok(html.includes('id="ancre-zone"') && html.includes('<option value="exemple.test" selected>'));
  assert.ok(html.includes('id="ancre-libelle"') && html.includes('value="app.client.ancres"'));
  assert.ok(html.includes('.exemple.test</span>'), 'la zone en suffixe');
});

test('l’aperçu dit ce qui sera écrit chez nous ET la consigne, jamais un A pour le propriétaire', () => {
  const html = renderRoutesPanel(SPARK, [], ouverte({
    ...ADMIN_VIDE.externe, domaine: 'app.client.test', apercuPour: 'exemple.test|app.client.ancres',
    releve: { mode: 'externe', zones: ['exemple.test'], proprietaire: { etat: 'inexistant' },
              proposition: { zone: 'exemple.test', libelle: 'app.client' } },
    apercu: { anchor: ANCRE, effet: 'pose', record: { type: 'A', name: 'app.client.ancres', data: '203.0.113.10' },
              consigne: CONSIGNE } },
    { ancre_zone: 'exemple.test', ancre_libelle: 'app.client.ancres' }));
  assert.ok(html.includes('Posera'));
  assert.ok(html.includes('A app.client.ancres → 203.0.113.10'));
  assert.ok(html.includes('À poser chez le propriétaire'));
  assert.ok(html.includes(`CNAME app.client.test. ${ANCRE}.`));
});

test('un aperçu refusé se dit dans la modale, sans effacer la saisie', () => {
  const html = renderRoutesPanel(SPARK, [], ouverte({
    ...ADMIN_VIDE.externe, domaine: 'app.client.test',
    releve: { mode: 'externe', zones: ['exemple.test'], proprietaire: { etat: 'absent' },
              proposition: { zone: 'exemple.test', libelle: '' } },
    apercuErreur: 'Une ancre à l’apex de « exemple.test » remplacerait…' },
    { ancre_zone: 'exemple.test', ancre_libelle: '' }));
  assert.ok(html.includes('remplacerait'));
  assert.ok(html.includes('id="ancre-libelle"'));
});

// --- le champ « Ancre DNS » de « Modifier » (§82.7) ------------------------------------------

test('« Modifier » une route externe porte les champs de l’ancre', () => {
  const html = renderRoutesPanel(SPARK, [route('app.client.test')], ui({
    editing: 'app.client.test',
    values: { ...ADMIN_VIDE.values, ancre_zone: 'exemple.test', ancre_libelle: 'app.client' },
    externe: { ...ADMIN_VIDE.externe, domaine: 'app.client.test',
               releve: { mode: 'externe', zones: ['exemple.test'], proprietaire: { etat: 'adresse', adresses: ['203.0.113.10'] },
                         proposition: { zone: 'exemple.test', libelle: 'app.client' } } } }));
  const edition = html.slice(html.indexOf('data-modale="route-edition"'));
  assert.ok(edition.includes('id="ancre-zone"'));
  assert.ok(edition.includes('id="ancre-libelle"'));
});

// --- le compte rendu (§82.6, point 4) -------------------------------------------------------

test('après la déclaration, le compte rendu dit le sort de l’ancre et la consigne à transmettre', () => {
  const ok = renderRoutesPanel(SPARK, [route('app.client.test', { dns_anchor: ANCRE })], ui({
    ancreEcrite: { domain: 'app.client.test', anchor: ANCRE, ecrite: true, consigne: CONSIGNE } }));
  assert.ok(ok.includes('role="status"'));
  assert.ok(ok.includes(`Ancre ${ANCRE} posée`));
  assert.ok(ok.includes(`CNAME app.client.test. ${ANCRE}.`));
  const ko = renderRoutesPanel(SPARK, [route('app.client.test', { dns_anchor: ANCRE })], ui({
    ancreEcrite: { domain: 'app.client.test', anchor: ANCRE, ecrite: false, erreur: 'fournisseur injoignable' } }));
  assert.ok(ko.includes('fournisseur injoignable'));
  assert.ok(ko.includes('Route déclarée'), 'la route d’abord : elle reste, et c’est dit');
});
