/**
 * Parcours E2E : un conteneur qui n'a pas l'environnement actuel est marqué
 * « À recréer », et se recrée dans le même flux — depuis l'onglet Docker, après
 * une écriture, à l'acceptation d'une proposition — sans aller les chercher un
 * par un.
 *
 * @verifies docs/BACKLOG.md#SPK-211 · docs/DAT.md §43.7 bis.3 (le repère, ses
 *           états), §43.7 bis.4 (« Recréer » sur la ligne, « Recréer les N », la
 *           confirmation qui nomme, l'avancement ; l'avis après une écriture ; la
 *           case cochée par défaut à l'acceptation, décochée à l'import ; le Spark
 *           protégé), §37.7.4 (chaque recréation journalisée), §37.7.3 (le refus
 *           du gel, par une requête directe) · docs/DESIGN_SYSTEM.md §6.8, §6.22,
 *           §6.23, §9.1, §9.9, §8.1 · docs/DESIGN_SYSTEM_APP.md SPK-DS-65 ·
 *           docs/manuel/M8-exploiter.md · CLAUDE.md §10, §16 (depuis l'accueil, à
 *           la souris et au clavier)
 *
 * Le défaut rejoué : sur la pile du seed, `crm-production` a reçu ses variables
 * et son secret APRÈS son démarrage, et le conteneur `helo-web-1` du doublon
 * Docker a été créé avant — il porte donc l'ancien environnement, comme le
 * conteneur de `devis` le 2026-12-10. Avant SPK-211, rien ne le disait, et la
 * seule sortie était « Recréer » dans l'inspection de chaque conteneur.
 *
 * Fichier À PART, avec sa propre pile : le doublon Docker y retient les
 * recréations (il date le nouveau conteneur), et l'ordre des gestes compte.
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
const SPARK = 'crm-production';
const WEB = 'helo-web-1';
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
  // §8.1 : la page ne défile jamais horizontalement, à aucune largeur.
  const deborde = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  assert.equal(deborde, false, `débordement horizontal sur ${nom} à ${largeur} px`);
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `${nom}.jpg`), type: 'jpeg', quality: 82, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1300 });
}

async function facette(libelle, suffixe) {
  await page.click(`.onglets .onglet:text-is("${libelle}")`);
  const href = suffixe ? `/${SPARK}/${suffixe}` : `/${SPARK}`;
  await page.waitForSelector(`.onglet[href$="${href}"][aria-current="page"]`, { timeout: 10000 });
}

async function recreations() {
  const { corps } = await pile.lireSparkd('/v1/audit?action=spark.container_recreate&limit=50');
  return (corps?.entries ?? []).filter((e) => String(e.payload ?? '').includes(WEB));
}

const ligneWeb = () => page.locator(`tr[data-conteneur-ligne="${WEB}"]`);

test('« À recréer », puis recréer dans le même flux, sans chercher les conteneurs un par un', async () => {
  // De l'accueil au Spark, à la souris.
  await page.goto(pile.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 20000 });
  await page.click(`tbody a:has-text("${SPARK}")`);
  await page.waitForSelector('.entete-entite', { timeout: 10000 });

  // --- 1. L'onglet Docker : le repère, et le geste sur la ligne -------------
  await facette('Docker', 'docker');
  await page.waitForSelector(`tr[data-conteneur-ligne="${WEB}"] .badge:text-is("À recréer")`,
                             { timeout: 20000 });
  const web = await ligneWeb().textContent();
  assert.match(web, /lit \/etc\/spark\/env et \/run\/spark\/secrets, changé le \d{2}\/\d{2} à \d{2}:\d{2}, après sa création/);
  assert.ok(await ligneWeb().locator('[data-recreation="un"]').isVisible(), 'Recréer, sur la ligne');
  for (const autre of ['helo-base-1', 'distroless-1']) {
    const texte = await page.textContent(`tr[data-conteneur-ligne="${autre}"]`);
    assert.doesNotMatch(texte, /À recréer|Recréer/, `${autre} ne lit pas l’environnement`);
  }
  const bandeau = await page.textContent('[data-recreation-bandeau="docker"]');
  assert.match(bandeau, /1 conteneur\(s\) n’ont pas encore l’environnement actuel\s*:\s*helo-web-1/);
  await capturer('spk211-docker-a-recreer');
  await capturer('spk211-docker-a-recreer-mobile', { largeur: 390, hauteur: 1400 });

  // « Recréer les 1 » : la confirmation NOMME, et le focus y entre (§6.22).
  const avant = (await recreations()).length;
  await page.click('[data-recreation="tous"]');
  await page.waitForSelector('[data-recreation-confirmation="docker"]', { timeout: 5000 });
  const confirmation = await page.textContent('[data-recreation-confirmation="docker"]');
  assert.match(confirmation, /Recréer « helo-web-1 » \?/);
  assert.match(confirmation, /d’après\s+\/srv\/helo\/compose\.yml/);
  assert.match(confirmation, /hors de ses volumes est\s+perdu/);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.recreationConfirme), 'docker');
  await capturer('spk211-docker-confirmation');

  // Annuler rend le focus au déclencheur ; puis on confirme AU CLAVIER.
  await page.click('[data-recreation-annule="docker"]');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.recreation), 'tous');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-recreation-confirme="docker"]:focus', { timeout: 5000 });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /1 recréé\(s\) sur 1\./.test(
    document.querySelector('[data-recreation-avancement="docker"]')?.textContent ?? ''), { timeout: 30000 });
  await capturer('spk211-docker-recree');
  // §1.3 : le repère tombe parce que l'inventaire RELU dit une création nouvelle.
  await page.waitForFunction((nom) => {
    const l = document.querySelector(`tr[data-conteneur-ligne="${nom}"]`);
    return l && !/À recréer/.test(l.textContent);
  }, WEB, { timeout: 20000 });
  assert.equal((await recreations()).length, avant + 1, 'une recréation, journalisée');
  await page.click('[data-recreation-fermer="docker"]');

  // --- 2. Une écriture : l'avis nomme qui n'a pas la valeur -----------------
  await facette('Environnement', 'environnement');
  await page.click('[data-ouvre-env="spark"]');
  await page.waitForSelector('dialog.modale[open] #env-nom-spark');
  await page.click('#env-nom-spark');
  await page.keyboard.type('JETON_API');
  await page.click('#env-valeur-spark');
  await page.keyboard.type('jeton-de-recette');
  await page.check('#env-secret-spark');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-recreation-carte="env"]', { timeout: 20000 });
  await page.waitForFunction(() => /n’ont pas encore cette valeur/.test(
    document.querySelector('[data-recreation-carte="env"]')?.textContent ?? ''), { timeout: 20000 });
  const avis = await page.textContent('[data-recreation-carte="env"]');
  assert.match(avis, /1 conteneur\(s\) n’ont pas encore cette valeur\s*:\s*helo-web-1/);
  assert.ok(await page.isVisible('[data-recreation="tous-env"]'));
  await capturer('spk211-env-avis');
  // Rien n'est parti tout seul : on enregistre souvent plusieurs valeurs d'affilée.
  assert.equal((await recreations()).length, avant + 1, 'une écriture seule ne recrée rien');

  // --- 3. L'acceptation d'une proposition : la case, cochée par défaut ------
  await page.click('[data-sugg-ouvrir="variables"]');
  await page.waitForSelector('[data-sugg-garder="variables"]', { timeout: 10000 });
  // La demande sans valeur (BILLING_API_KEY) est écartée : elle reste en attente.
  await page.uncheck('[data-sugg-garder="variables"][data-ligne="5"]');
  assert.equal(await page.isChecked('#recreer-variables'), true, 'la case naît cochée');
  const libelleCase = await page.textContent('label[for="recreer-variables"]');
  assert.match(libelleCase, /lisent\s+\/etc\/spark\/env\s*:\s*helo-web-1/);
  assert.equal((await page.textContent('[data-sugg-appliquer="variables"]')).trim(),
               'Ajouter les 2 retenue(s) et recréer');
  await page.locator('[data-proposition="variables"]').scrollIntoViewIfNeeded();
  await capturer('spk211-proposition-case');
  await capturer('spk211-proposition-case-mobile', { largeur: 390, hauteur: 2200 });

  await page.click('[data-sugg-appliquer="variables"]');
  await page.waitForFunction(() => /1 recréé\(s\) sur 1\./.test(
    document.querySelector('[data-recreation-avancement="env"]')?.textContent ?? ''), { timeout: 30000 });
  await capturer('spk211-proposition-recree');
  assert.equal((await recreations()).length, avant + 2, 'l’acceptation a recréé le conteneur nommé');
  const { corps: env } = await pile.lireSparkd(`/v1/sparks/${SPARK}/env`);
  assert.ok(env.env.some((e) => e.name === 'REDIS_URL'), 'la proposition est entrée au registre');
  await page.click('[data-recreation-fermer="env"]');

  // --- 4. L'import, case DÉCOCHÉE : rien n'est recréé, l'avis le propose ----
  await page.click('[data-ouvre="env-import"]');
  await page.waitForSelector('dialog.modale[open] #import-env-texte');
  await page.click('#import-env-texte');
  await page.keyboard.type('LOG_LEVEL=debug');
  await page.click('dialog.modale[open] [data-engage="env-import"]');
  await page.waitForSelector('dialog.modale[open] #recreer-import', { timeout: 10000 });
  assert.equal(await page.isChecked('#recreer-import'), true);
  assert.match(await page.textContent('dialog.modale[open] [data-engage="env-import"]'), /et recréer/);
  await page.uncheck('#recreer-import');
  assert.equal((await page.textContent('dialog.modale[open] [data-engage="env-import"]')).trim(),
               'Importer 1 entrée', 'le bouton ne promet plus la recréation');
  await capturer('spk211-import-decoche');
  await page.click('dialog.modale[open] [data-engage="env-import"]');
  await page.waitForFunction(() => /n’ont pas encore cette valeur/.test(
    document.querySelector('[data-recreation-carte="env"]')?.textContent ?? ''), { timeout: 20000 });
  assert.equal((await recreations()).length, avant + 2, 'décochée : rien n’a été recréé');

  // --- 5. Le Spark protégé : le repère reste, le geste refuse --------------
  await facette('Infos', '');
  await page.waitForSelector('#titre-protection', { timeout: 10000 });
  await page.click('[data-ouvre="protection"]');
  await page.waitForSelector('dialog.modale[open] #protection-mot');
  await page.fill('#protection-mot', 'protege-recette');
  await page.click('dialog.modale[open] [data-engage="protection"]');
  await page.waitForFunction(() => document.body.innerText.includes('Armée'), { timeout: 15000 });
  await facette('Docker', 'docker');
  await page.waitForSelector(`tr[data-conteneur-ligne="${WEB}"] .badge:text-is("À recréer")`,
                             { timeout: 20000 });
  assert.equal(await page.isDisabled('[data-recreation="tous"]'), true);
  assert.equal(await ligneWeb().locator('[data-recreation="un"]').isDisabled(), true);
  assert.match(await page.textContent('#gel-recreation-docker'), /Levez la protection sur l’onglet Infos/);
  await capturer('spk211-docker-protege');

  // CLAUDE.md §10 : le refus est celui du SERVEUR, pas du bouton — une requête
  // directe, qui contourne l'interface, est refusée en 423.
  const direct = await fetch(`${pile.base}/api/spark/container/action`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ server: 'local', spark: SPARK, name: WEB, action: 'recreate' }),
  });
  assert.equal(direct.status, 423);
  assert.equal((await direct.json()).refus, 'protege');
  // Le refus est journalisé comme tel, et aucune recréation de plus n'a abouti.
  const apres = await recreations();
  assert.equal(apres.filter((e) => e.result === 'ok').length, avant + 2);
  assert.ok(apres.some((e) => e.result === 'denied' && /protege/.test(String(e.payload))),
            'la requête directe refusée est au journal');

  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});
