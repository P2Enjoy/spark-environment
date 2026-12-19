/**
 * Parcours E2E : l'amorçage pose `git`, et le compte rendu le dit sur sa ligne.
 *
 * @verifies docs/BACKLOG.md#SPK-216 · docs/DAT.md §42.15 (git, élément du relevé,
 *           posé s'il manque, rien d'autre au second passage), §42.1, §42.7 (le
 *           sort de chaque ligne), §42.8 (le journal) · docs/DESIGN_SYSTEM.md
 *           §1.5 (jamais la couleur seule), §14.6 · docs/manuel/M6-acces.md
 *           (« Relever d'abord ») · CLAUDE.md §16 (depuis l'accueil, à la souris
 *           et au clavier)
 *
 * Le constat rejoué : un Spark Debian 13 neuf n'a pas `git`. Le relevé le dit
 * absent, l'amorçage le pose, un second amorçage le laisse.
 *
 * Fichier À PART, avec sa propre pile : il lui faut « boutique » tel que le seed
 * le pose — arrêté, jamais amorcé —, l'état que la campagne de `parcours.test.mjs`
 * consomme pour SPK-167.
 */
// CLAUDE.md §15 bis : le verrou se prend à l'import, avant le Chromium.
import { prendreLeVerrou } from './verrou.mjs';

prendreLeVerrou();

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { monterPile } from './pile.mjs';

const CAPTURES = new URL('./captures/', import.meta.url).pathname;
const SPARK = 'boutique';
const LIGNE_GIT = '.ligne-amorcage:has(strong:text-is("git"))';
const JOURNAL_RESEAU = /^Failed to load resource: the server responded with a status of \d{3}/;

let pile;
let navigateur;
let page;
const bruits = [];

before(async () => {
  pile = await monterPile();
  navigateur = await chromium.launch();
  page = await navigateur.newPage({ viewport: { width: 1440, height: 1300 } });
  page.on('console', (m) => {
    if (!['error', 'warning'].includes(m.type())) return;
    if (JOURNAL_RESEAU.test(m.text())) return;
    bruits.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => bruits.push(`[pageerror] ${e.message}`));
});

after(async () => {
  await navigateur?.close();
  await pile?.demonter();
});

async function capturer(nom, { largeur = 1440, hauteur = 1300 } = {}) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  await page.waitForTimeout(300);
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `${nom}.jpg`), type: 'jpeg', quality: 82, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1300 });
}

async function ligneGit() {
  await page.waitForSelector(LIGNE_GIT, { timeout: 20000 });
  return (await page.textContent(LIGNE_GIT)).replace(/\s+/g, ' ').trim();
}

async function amorcerAuClavier(sortAttendu) {
  await page.click('[data-amorcage="amorcer"]');
  await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
  // §14.3 : le focus est déjà sur le point d'engagement.
  await page.keyboard.press('Enter');
  // Le compte rendu REMPLACE l'écran précédent — relevé ou compte rendu d'un
  // premier passage. On attend donc le sort voulu sur la ligne git, et non une
  // pastille quelconque, que l'écran d'avant porte déjà (§42.7).
  try {
    await page.waitForSelector(
      `${LIGNE_GIT} .badge:nth-of-type(2):text-is("${sortAttendu}")`, { timeout: 20000 });
  } catch (erreur) {
    const section = await page.$eval('#titre-amorcage', (h) => h.closest('section').innerText);
    throw new Error(`le compte rendu n'est pas arrivé : ${section}`, { cause: erreur });
  }
}

test('l’amorçage pose git sur un Spark qui ne l’a pas, et le laisse ensuite', async () => {
  // De l'accueil au Spark, à la souris, comme un exploitant.
  await page.goto(pile.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 20000 });
  await page.click(`tbody a:has-text("${SPARK}")`);
  await page.waitForSelector('.entete-entite', { timeout: 10000 });
  await page.click('[data-commande="start"]');
  await page.waitForFunction(
    () => document.body.innerText.includes('En marche'), { timeout: 20000 });
  await page.waitForSelector('#titre-amorcage', { timeout: 10000 });

  // 1. Relever d'abord, au clavier : la ligne git est là, et ABSENTE.
  await page.focus('[data-amorcage="relever"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.liste-amorcage', { timeout: 20000 });
  const absente = await ligneGit();
  assert.match(absente, /^absent git$/, `ligne lue : « ${absente} »`);
  const ordre = await page.$$eval('.ligne-amorcage strong', (s) => s.map((x) => x.textContent));
  assert.deepEqual(ordre.slice(0, 3), ['serveur SSH', "clés d'accès", 'git'],
    'git suit les clés et précède le dépôt Docker (§42.15)');
  await page.locator(LIGNE_GIT).scrollIntoViewIfNeeded();
  await capturer('spk216-releve-git-absent');

  // 2. Amorcer : la ligne dit « en place », « installé », et la version lue.
  await amorcerAuClavier('installé');
  const posee = await ligneGit();
  assert.match(posee, /^en place git installé git version 2\.\d+/, `ligne lue : « ${posee} »`);
  await page.locator(LIGNE_GIT).scrollIntoViewIfNeeded();
  await capturer('spk216-amorcage-git-installe');
  await capturer('spk216-amorcage-git-installe-mobile', { largeur: 390, hauteur: 844 });

  // 3. Un second amorçage : git reste, inchangé, et aucune pose ne le rejoue.
  const { corps: fiche } = await pile.lireSparkd(`/v1/sparks/${SPARK}`);
  const avant = (await pile.commandesCellule(fiche.incus_name)).length;
  await amorcerAuClavier('inchangé');
  const laissee = await ligneGit();
  assert.match(laissee, /^en place git inchangé/, `ligne lue : « ${laissee} »`);

  // EFFETS constatés sur `sparkd` (lecture seule).
  const commandes = await pile.commandesCellule(fiche.incus_name);
  const posesDeGit = commandes.filter((c) => /apt-get install -y -qq git$/m.test(c));
  assert.equal(posesDeGit.length, 1, 'git posé une fois, par le premier amorçage');
  assert.ok(!commandes.slice(avant).some((c) => /apt-get install -y -qq git$/m.test(c)),
    'le second amorçage ne repose pas git');
  const { corps: journal } = await pile.lireSparkd('/v1/audit?action=spark.bootstrap&limit=10');
  const items = journal.entries.map((e) => JSON.parse(e.payload).items);
  assert.equal(items.length, 2);
  assert.equal(items.filter((i) => i.includes('git')).length, 1,
    `git figure au journal du seul amorçage qui l'a posé : ${JSON.stringify(items)}`);

  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});
