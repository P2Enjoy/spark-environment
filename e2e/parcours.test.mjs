/**
 * Parcours E2E contre la pile réelle.
 *
 * @verifies docs/BACKLOG.md#SPK-24, docs/BACKLOG.md#SPK-70,
 *           docs/BACKLOG.md#SPK-97 (l'import d'un lot collé, docs/DAT.md §43.10),
 *           docs/BACKLOG.md#SPK-103 (deux blocs et la recherche, §43.11),
 *           docs/BACKLOG.md#SPK-161 (l'onglet « Sauvegarde externe » : l'état vide, la modale
 *           saisie → rapport → clé, la clé retapée, les gestes gardés par un mot de passe, contre un
 *           vrai MinIO, docs/DAT.md §67.6, §67.4, §67.10 ; SPK-DS-56),
 *           docs/BACKLOG.md#SPK-113 (le dossier dit que `http://` d'une route TLS est
 *           renvoyé vers `https://` en 308, calculé depuis la configuration, §18.3),
 *           docs/BACKLOG.md#SPK-128 (le dossier dit l'en-tête que l'ingress
 *           pose et le HTTP/3 qu'il ne sert pas, §18.6, §44.2 quater),
 *           docs/BACKLOG.md#SPK-130 (la facette Routes relève Caddy et le
 *           certificat à chaque visite, §18.7),
 *           docs/BACKLOG.md#SPK-131 (une note proposée se relit en deux
 *           colonnes, §55.9.3),
 *           docs/BACKLOG.md#SPK-149 (une recette écrit ce que son aperçu a
 *           montré ; un sous-domaine à plusieurs niveaux, §38.6.6),
 *           docs/BACKLOG.md#SPK-153 (le « www » de la recette site web est
 *           une case décochée par défaut, §38.6.4 ; SPK-DS-39),
 *           docs/BACKLOG.md#SPK-154 (les commandes SSH d'un Spark, prêtes à
           copier dans la section Accès, §44.9.8 ; SPK-DS-42),
           docs/BACKLOG.md#SPK-156 (un certificat qui ne vient pas dit
           pourquoi, sous sa route, §18.9 ; SPK-DS-43),
           docs/BACKLOG.md#SPK-132 (recréer un conteneur de pile Compose,
 *           §37.7.5 ; l'onglet Environnement nomme ce geste, §43.7) ·
 *           docs/BACKLOG.md#SPK-173 (la liste montre Mémoire et Disque en
 *           anneau, et un bloc « Total de la Forge » (utilisé, alloué,
 *           disponible, capacité) dans l'onglet « Tous » seulement,
 *           docs/DAT.md §68 ; SPK-DS-44) ·
 *           docs/BACKLOG.md#SPK-179 (le domaine d'une route est un lien ouvert
 *           dans un nouvel onglet, docs/DAT.md §72 ; SPK-DS-49) ·
 *           docs/BACKLOG.md#SPK-183 (le SLA des instantanés : la section de l'onglet
 *           Instantanés et sa modale, docs/DAT.md §74.10 ; SPK-DS-50),
 *           docs/BACKLOG.md#SPK-186 (l'onglet Santé : les sondes d'un Spark, leur
 *           état, leur proposition `health.?`, docs/DAT.md §75.10 ; SPK-DS-51),
 *           docs/DAT.md §29 (éprouver le produit par où
 *           il s'utilise), §29.2 (le harnais monte sa pile), §29.3 (aucune URL
 *           profonde, aucun appel d'API pour agir), §29.4 (les quatre refus),
 *           §29.5 (un échec dit pourquoi), §29.6 (la console fait partie du
 *           verdict) · CLAUDE.md §15, §16
 *
 * Ce harnais est le seul qui traverse la pile RÉELLE et qui AFFIRME. Les tests
 * de composants prouvent un rendu ; `e2e/gestes.test.mjs` prouve qu'un clic part
 * avec le bon corps contre un faux `sparkd` ; `e2e/reel.mjs` produit des
 * captures à observer. Aucun ne prouve que le produit s'utilise de bout en bout.
 *
 * Règle du §29.3, tenue partout ici : on se DÉPLACE et on AGIT à la souris et au
 * clavier, jamais par une URL profonde ni un appel d'API. On LIT `sparkd` pour
 * constater un effet — ce que `CLAUDE.md` §15 exige — jamais pour y arriver.
 */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { monterPile } from './pile.mjs';
import { ADMIN as ADMIN_MINIO, IMAGE_MINIO, docker, jouerMc, minioVivant, retirerConteneurs } from './s3/minio.mjs';
import { monterSmtpDoublon } from './smtp-doublon.mjs';
import { monterDoublonDns } from './dns-doublon.mjs';
import { monterCanalNotify } from './notify-doublon.mjs';
// Le motif du SERVEUR, employé tel quel : une seconde heuristique écrite
// ici dériverait de celle qui est réellement appliquée (§22.4).
import { SECRET_HINT } from '../apps/webui/host/inventory.js';
// SPK-173 : la MÊME écriture des octets que l'écran, pour comparer les capacités
// de la Forge sans recopier une seconde mise en forme.
import { formatBytes } from '../apps/webui/src/components/tokens.js';

const ECHECS = new URL('./captures/echecs/', import.meta.url).pathname;
const CAPTURES = new URL('./captures/', import.meta.url).pathname;

let pile;
let dns;
let canal;
let smtp;
let navigateur;
let page;
/** Messages écrits par l'APPLICATION. Le journal réseau de Chromium est à part. */
let bruits = [];
let reseau = [];

const JOURNAL_RESEAU = /^Failed to load resource: the server responded with a status of \d{3}/;

before(async () => {
  await mkdir(ECHECS, { recursive: true });
  // SPK-47 · §38 : le fournisseur DNS est un DOUBLON local. Aucun parcours
  // automatique ne doit atteindre un compte réel, et la pile impose de toute
  // façon son propre fichier d'environnement (docs/DAT.md §28.1).
  dns = await monterDoublonDns();
  // SPK-62 · §47.3 : la pile des parcours a un canal hors bande, comme une Forge
  // configurée. Les autres parcours y envoient donc leurs gestes sensibles — et
  // c'est voulu : si le canal cassait un geste, TOUTE la série le dirait.
  canal = await monterCanalNotify();
  // SPK-62 · §47.3.2 : un destinataire SMTP jetable — un VRAI serveur sur une socket.
  smtp = await monterSmtpDoublon();
  pile = await monterPile({ dns, notify: canal.baseUrl });
  // SPK-118 · §63.1 : un nom piégé qui résout vers la boucle locale, comme sous
  // DNS rebinding. Il ne concerne que ce nom : les autres parcours ne le voient
  // jamais.
  navigateur = await chromium.launch({
    args: ['--host-resolver-rules=MAP site-piege.test 127.0.0.1'] });
  page = await navigateur.newPage();
  page.on('console', (m) => {
    if (!['error', 'warning'].includes(m.type())) return;
    (JOURNAL_RESEAU.test(m.text()) ? reseau : bruits).push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => bruits.push(`[pageerror] ${e.message}`));
});

after(async () => {
  await navigateur?.close();
  await pile?.demonter();
  await dns?.demonter();
  await canal?.demonter();
  await smtp?.demonter();
});

beforeEach(async () => {
  bruits = [];
  // SPK-44 : le doublon Docker garde un témoin entre deux parcours. Le laisser
  // condamnerait tous les parcours suivants à ne plus lire de journaux, et leur
  // échec ne dirait pas pourquoi.
  await pile?.oublierLecturesDocker?.();
});

/**
 * Enveloppe un parcours pour qu'un échec DISE pourquoi (§29.5).
 *
 * Un `expect` rouge sur une page qu'on ne voit pas oblige à rejouer à la main.
 */
/** Une capture à OBSERVER (CLAUDE.md §16), depuis l'application réellement
 *  exécutée. JPEG : ces images se regardent, elles ne se comparent pas au pixel. */
async function capturer(nom, { largeur = 1440, hauteur = 1000 } = {}) {
  const avant = page.viewportSize();
  await page.setViewportSize({ width: largeur, height: hauteur });
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `${nom}.jpg`), type: 'jpeg',
                          quality: 82, fullPage: true });
  if (avant) await page.setViewportSize(avant);
}

/**
 * Une capture de la MODALE ouverte : la modale défile dans son propre conteneur, et une capture de page entière la place selon le défilement et la hauteur de la fenêtre — vu
 * le 2026-11-29, elle pouvait ne pas figurer dans la bande de la capture. La fenêtre est agrandie pour que la modale montre tout son contenu, puis la modale est
 * photographiée elle-même : ce qu'on observe est ce que la personne lit dans la modale.
 */
async function capturerModale(nom, { largeur = 1440, hauteur = 2400 } = {}) {
  const avant = page.viewportSize();
  await page.setViewportSize({ width: largeur, height: hauteur });
  await mkdir(CAPTURES, { recursive: true });
  await page.locator('dialog#sauvegarde').screenshot({ path: join(CAPTURES, `${nom}.jpg`), type: 'jpeg', quality: 82 });
  if (avant) await page.setViewportSize(avant);
}

async function parcours(nom, corps) {
  try {
    await corps();
  } catch (erreur) {
    const base = join(ECHECS, nom.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
    await page.screenshot({ path: `${base}.png`, fullPage: true }).catch(() => {});
    const texte = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
    await writeFile(`${base}.txt`,
      `URL : ${page.url()}\n\n--- écran ---\n${texte}\n\n--- console ---\n${bruits.join('\n')}\n`,
    ).catch(() => {});
    erreur.message += `\n  Diagnostic : ${base}.png et ${base}.txt`;
    throw erreur;
  }
  assert.deepEqual(bruits, [], `« ${nom} » a écrit dans la console du navigateur (§29.6)`);
}

/** Repart de l'accueil, comme un exploitant qui ouvre la console. */
async function accueil() {
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.goto(pile.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 20000 });
}

/** Ouvre un Spark PAR SON LIEN dans la liste, puis une de ses facettes.
 *
 *  SPK-33 a réparti la fenêtre en facettes (DESIGN_SYSTEM.md §6.27) : on y va
 *  en cliquant l'onglet, comme un exploitant. Seul le CHEMIN change ; ce que ces
 *  parcours vérifient est inchangé. */
async function ouvrir(nom, facette = '') {
  await accueil();
  await page.click(`tbody a:has-text("${nom}")`);
  await page.waitForSelector('.entete-entite', { timeout: 10000 });
  if (facette) {
    await page.click(`.onglet[href$="/${facette}"]`);
    await page.waitForSelector(`.onglet[href$="/${facette}"][aria-current="page"]`,
                               { timeout: 10000 });
  }
  // SPK-130 · §18.7 : la facette Routes relève Caddy et les certificats APRÈS
  // sa première peinture, et se repeint au résultat. Une ligne visée avant se
  // détache sous le geste — mesuré le 2026-09-30 sur « Activer le TLS ». On
  // rend la main quand le relevé est DATÉ, ou dit impossible : c'est l'état
  // qu'un exploitant voit se poser.
  if (facette === 'routes') {
    await page.waitForFunction(() => {
      const section = document.querySelector('section[aria-labelledby="titre-routes"]');
      if (!section) return false;
      if (!section.querySelector(':scope > ul.liste-administrable > li')) return true;
      return /relevés à|non vérifiés/.test(section.textContent);
    }, null, { timeout: 20000 });
  }
}

/** Déplie le widget d'inventaire (SPK-75), par sa pastille. */
async function ouvrirWidget(cible = page) {
  const pastille = cible.locator('[data-widget="basculer"]');
  if ((await pastille.getAttribute('aria-expanded')) !== 'true') await pastille.click();
  await cible.waitForSelector('.widget-inv__contenu', { timeout: 10000 });
}

/** Replie le widget. Déplié il RECOUVRE le contenu, comme toute surface qu'on
 *  vient d'ouvrir : on la referme avant d'agir dessous, comme un exploitant. */
async function replierWidget(cible = page) {
  const pastille = cible.locator('[data-widget="basculer"]');
  if ((await pastille.getAttribute('aria-expanded')) === 'true') await pastille.click();
  await cible.waitForFunction(
    () => !document.querySelector('.widget-inv__contenu'), null, { timeout: 10000 });
}

/**
 * L'aperçu de la saisie COURANTE est arrivé (SPK-149, docs/DAT.md §38.6.6).
 *
 * Le bloc porte `aria-busy` pendant sa relecture. Attendre une simple ligne ne
 * suffit pas : celle de l'aperçu PRÉCÉDENT est déjà là, et l'écriture refuse —
 * à bon droit — de partir sur lui.
 */
async function apercuDeLaSaisie() {
  await page.waitForSelector('#recette-apercu .recette-bloc:not([aria-busy])',
                             { timeout: 15000 });
}

// --- LE PARCOURS NOMINAL ----------------------------------------------------

test('la console affiche les Sparks seedés, avec leurs états réels', async () => {
  // REVISE par SPK-52 : le compte était FIGÉ à cinq. Le seed porte désormais
  // « orphelin » (§14.5), et le nombre a rougi sans rien dire du produit — il
  // rougira encore à la prochaine fixture.
  //
  // Ce que la preuve établit est INCHANGÉ, et mieux dit : l'écran montre ce que
  // le REGISTRE contient, ni plus ni moins. Le compte se lit donc sur `sparkd`
  // au lieu d'être recopié ici, et les fixtures nommées restent exigées une à
  // une — c'est leur PRÉSENCE qui compte, pas leur nombre.
  await parcours('liste', async () => {
    await accueil();
    const lignes = await page.$$eval('tbody tr', (tr) => tr.map((l) => l.innerText));
    const { corps } = await pile.lireSparkd('/v1/sparks');
    assert.equal(lignes.length, corps.sparks.length,
      'l’écran doit montrer exactement ce que le registre contient');
    const texte = lignes.join('\n');
    for (const attendu of ['crm-production', 'boutique', 'postgres-dedie',
                           'analytics', 'site-vitrine', 'orphelin']) {
      assert.ok(texte.includes(attendu), `« ${attendu} » absent de la liste`);
    }
    // Les états viennent du registre, pas d'un rendu figé.
    assert.ok(texte.includes('En marche'));
    assert.ok(texte.includes('Arrêté'));
    assert.ok(texte.includes('En erreur'));
    assert.ok(texte.includes('En attente'));
  });
});

test('la liste montre Mémoire et Disque en anneau, et le total de la Forge dans « Tous » seulement', async () => {
  // SPK-173 · docs/DAT.md §68 · docs/DESIGN_SYSTEM_APP.md SPK-DS-44.
  // Le parcours d'un exploitant : il ouvre la console, lit la liste, passe dans
  // l'onglet d'un projet, revient à « Tous ». Rien n'est atteint par une URL.
  await parcours('liste-anneaux-totaux', async () => {
    await accueil();

    // --- les anneaux accompagnent les chiffres, ils ne les remplacent pas ----
    const lignes = await page.$$eval('tbody tr', (tr) => tr.map((l) => ({
      mesures: [...l.querySelectorAll('td.aligne-droite')].map((c) => ({
        chiffres: c.querySelector('.technique')?.textContent ?? null,
        anneau: Boolean(c.querySelector('svg.anneau')),
        alerte: c.querySelector('.mesure')?.classList.contains('mesure--alerte') ?? false,
        dit: c.querySelector('.sr-only')?.textContent ?? '',
      })),
    })));
    const avecAnneau = lignes.flatMap((l) => l.mesures).filter((m) => m.anneau);
    assert.ok(avecAnneau.length > 0, 'aucun anneau : le seed porte des Sparks mesurés');
    for (const m of avecAnneau) {
      assert.match(m.chiffres, / \/ /, 'un anneau accompagne « usage / limite », jamais seul');
      // La couleur ne porte pas seule : l'alerte et le texte dit aux lecteurs
      // d'écran s'accordent (§1.5), et le pourcentage est celui du seuil.
      const pct = Number(m.dit.match(/(\d+) % de la limite/)?.[1]);
      assert.ok(Number.isInteger(pct), `pourcentage dit : « ${m.dit} »`);
      assert.equal(m.alerte, pct >= 90, `alerte incohérente avec ${pct} % : « ${m.dit} »`);
      assert.equal(/proche de la limite/.test(m.dit), m.alerte);
    }
    // Une cellule sans mesure reste VIDE : pas d'anneau, pas de zéro (§14.6).
    for (const l of lignes) {
      for (const m of l.mesures) if (m.chiffres === null) assert.equal(m.anneau, false);
    }

    // --- le bloc « Total de la Forge » : séparé, et lu de /v1/forge ----------
    const bloc = await page.textContent('section[aria-labelledby="titre-total-forge"]');
    assert.match(bloc, /Total de la Forge/);
    assert.equal(await page.locator('tfoot').count(), 0, 'le total n’est plus un pied de tableau');
    // Il précède le tableau : plus visible que la dernière ligne.
    const avant = await page.evaluate(() => {
      const b = document.querySelector('section[aria-labelledby="titre-total-forge"]');
      const t = document.querySelector('table');
      return Boolean(b.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    assert.ok(avant, 'le bloc se lit AVANT le tableau');
    // Un GRAPHIQUE, pas une copie de l'écran Forge : trois anneaux, une légende, et
    // aucune liste de définitions recopiée.
    assert.equal(await page.locator('.total-forge svg').count(), 3, 'un anneau par ressource');
    assert.equal(await page.locator('.total-forge dl').count(), 0, 'pas de liste terme / valeur');
    const { corps: forge } = await pile.lireSparkd('/v1/forge');
    for (const [ressource, nom] of [['memory', 'Mémoire'], ['storage', 'Disque']]) {
      const colonne = page.locator('.total-ressource', { hasText: nom });
      const pool = forge.pools[ressource];
      assert.equal((await colonne.locator('.total-anneau__centre strong').textContent()).trim(),
        formatBytes(pool.capacity), `${nom} : la capacité au centre est celle de la Forge`);
      const legende = await colonne.locator('.total-legende').textContent();
      assert.ok(legende.includes(formatBytes(pool.allocated)), `${nom} : alloué ${formatBytes(pool.allocated)}`);
      assert.ok(legende.includes(formatBytes(pool.available)), `${nom} : disponible ${formatBytes(pool.available)}`);
    }
    // Les parts se réconcilient : alloué + disponible = capacité.
    for (const r of ['cpu', 'memory', 'storage']) {
      assert.equal(forge.pools[r].allocated + forge.pools[r].available, forge.pools[r].capacity, r);
    }
    for (const terme of ['Utilisé', 'Alloué', 'Disponible']) {
      assert.equal(await page.locator('.total-legende__nom', { hasText: terme }).count(), 3, terme);
    }
    // Le CPU se mesure sur une FENÊTRE (DAT §20.1) : au premier relevé, l'utilisé le
    // dit au lieu d'afficher zéro (§14.6).
    const cpu = await page.locator('.total-ressource', { hasText: 'Processeur' }).textContent();
    assert.match(cpu, /Mesure en cours|CPU/);
    // La ligne d'un Spark n'est pas celle d'un total : le compte du registre ne bouge.
    assert.equal(await page.locator('tbody tr').count(), lignes.length);

    await capturer('spk173-liste-anneaux-totaux');
    await capturer('spk173-liste-anneaux-totaux-mobile', { largeur: 390, hauteur: 1100 });

    // --- l'onglet d'un projet : la même liste, SANS ligne de totaux ----------
    await page.click('nav[aria-label="Sections des Sparks"] a:has-text("Client Martin")');
    await page.waitForSelector(
      'nav[aria-label="Sections des Sparks"] a[aria-current="page"]:has-text("Client Martin")',
      { timeout: 10000 });
    await page.waitForSelector('tbody a', { timeout: 10000 });
    assert.equal(await page.locator('section[aria-labelledby="titre-total-forge"]').count(), 0,
      'des totaux de la Forge entière se liraient comme la part du projet');
    assert.ok(await page.locator('svg.anneau').count() > 0, 'les anneaux restent dans un projet');
    await capturer('spk173-onglet-projet-sans-total', { hauteur: 700 });

    // --- retour à « Tous » : la ligne revient -------------------------------
    await page.click('nav[aria-label="Sections des Sparks"] a:has-text("Tous")');
    await page.waitForSelector('section[aria-labelledby="titre-total-forge"]', { timeout: 10000 });
  });
});

test('le domaine d\u2019une route est un lien qui s\u2019ouvre dans un nouvel onglet', async () => {
  // SPK-179 · docs/DAT.md §72 · docs/DESIGN_SYSTEM_APP.md SPK-DS-49.
  // Le parcours d'un exploitant : liste → Spark → section Routes → clic sur le domaine.
  await parcours('route-lien-externe', async () => {
    // Aucun vrai domaine n'est contacté : les noms du seed sont répondus ici.
    await page.context().route(/\.example\.com\//, (r) => r.fulfill({
      status: 200, contentType: 'text/html', body: '<title>route servie</title>' }));
    try {
      await ouvrir('crm-production', 'routes');
      const lien = page.locator('a.lien-externe[href="https://crm.example.com/"]');
      assert.equal(await lien.count(), 1, 'le domaine d’une route avec TLS est un lien https');
      assert.equal(await lien.getAttribute('target'), '_blank');
      assert.equal(await lien.getAttribute('rel'), 'noopener noreferrer');
      assert.match(await lien.locator('.sr-only').textContent(), /s’ouvre dans un nouvel onglet/);
      assert.equal(await lien.locator('svg[aria-hidden="true"]').count(), 1, 'icône décorative');
      await capturer('spk179-routes-liens', { hauteur: 800 });
      await capturer('spk179-routes-liens-mobile', { largeur: 390, hauteur: 1100 });

      // --- la souris : un nouvel onglet s'ouvre, la console reste où elle est ---
      const urlConsole = page.url();
      const [onglet] = await Promise.all([page.context().waitForEvent('page'), lien.click()]);
      await onglet.waitForLoadState('domcontentloaded');
      assert.equal(onglet.url(), 'https://crm.example.com/');
      assert.equal(await onglet.evaluate(() => window.opener), null,
        'noopener : l’onglet ouvert n’a pas la main sur la console');
      await onglet.close();
      assert.equal(page.url(), urlConsole, 'la console n’a pas quitté sa page');
      await page.waitForSelector('.entete-entite', { timeout: 10000 });

      // --- le clavier : le même lien s'atteint et s'active sans souris ----------
      await lien.focus();
      const [onglet2] = await Promise.all([page.context().waitForEvent('page'),
                                           page.keyboard.press('Enter')]);
      await onglet2.waitForLoadState('domcontentloaded');
      assert.equal(onglet2.url(), 'https://crm.example.com/');
      await onglet2.close();

      // --- un JOKER n'est pas un lien (boutique porte *.boutique.example.com) ----
      await ouvrir('boutique', 'routes');
      const joker = await page.locator('section[aria-labelledby="titre-routes"] li')
        .filter({ hasText: '*.boutique.example.com' }).first();
      assert.equal(await joker.locator('a').count(), 0, 'un joker ne désigne aucune adresse');
      assert.ok((await joker.textContent()).includes('*.boutique.example.com'));
      await capturer('spk179-routes-joker', { hauteur: 700 });

      // --- une route SANS TLS ouvre http, pas https -----------------------------
      await ouvrir('ubuntu-24', 'routes');
      const clair = page.locator('a.lien-externe[href="http://intranet.example.com/"]');
      assert.equal(await clair.count(), 1, 'le schéma est celui de la route');
      await capturer('spk179-routes-sans-tls', { hauteur: 700 });
    } finally {
      await page.context().unroute(/\.example\.com\//);
    }
  });
});

test('un Spark en erreur dit pourquoi, et propose de reprendre', async () => {
  await parcours('detail-erreur', async () => {
    await ouvrir('site-vitrine');
    const entete = await page.textContent('.entete-entite');
    assert.match(entete, /Dernière erreur/);
    // Depuis SPK-32, une image absente du catalogue est refusée À LA CRÉATION :
    // le Spark en erreur du seed vient donc d'une panne du pilote, pas d'une
    // référence impossible. Le message reste la cause RÉELLE.
    assert.match(entete, /cgroup indisponible/, 'la cause réelle, pas un message générique');
    assert.ok(await page.$('[data-commande="retry"]'), '« Reprendre » doit être offert');
  });
});

test("l'écran de la Forge s'atteint par la navigation et montre la vraie capacité", async () => {
  await parcours('hote', async () => {
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });

    // La capacité affichée doit être celle que sparkd calcule (§29.3 : on LIT
    // pour constater, on n'a pas navigué par l'API).
    const { corps } = await pile.lireSparkd('/v1/forge');
    const attendu = corps.pools.cpu.available;
    const texte = await page.textContent('#titre-pools ~ .pools, .pools');
    assert.ok(texte.includes('Disponible'), 'les trois grandeurs du §27.2');

    // Un cœur dédié existe dans le seed : la carte doit le nommer.
    const carte = await page.textContent('#titre-coeurs ~ .coeurs, .coeurs');
    assert.match(carte, /dédié à postgres-dedie/,
      'le NOM du Spark, pas son identifiant interne');
    assert.ok(attendu < corps.pools.cpu.capacity, 'le seed a bien alloué du CPU');
  });
});

// --- SPK-41 · LE CATALOGUE DES SERVEURS (§22.4 ter) -------------------------

test('ajouter un serveur, voir l’épreuve, basculer, reconnecter, retirer', async () => {
  await parcours('catalogue-serveurs', async () => {
    // PAR LA NAVIGATION : accueil, puis la destination « Serveurs ».
    await accueil();
    await page.click('nav a[href="#/serveurs"]');
    await page.waitForSelector('#titre-serveurs', { timeout: 10000 });
    const initial = await page.$$eval('tbody tr', (l) => l.length);

    // AJOUTER, au clavier, un second serveur pointant sur la MÊME pile : c'est
    // le seul serveur réellement joignable ici, et l'épreuve doit donc réussir.
    await page.focus('[data-ouvre="serveur"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #serveur-nom');
    await page.fill('#serveur-nom', 'second');
    await page.selectOption('#serveur-genre', 'local');
    await page.waitForSelector('#serveur-port-local');
    await page.fill('#serveur-port-local', String(pile.portSparkd));

    // L'ÉPREUVE : elle informe, et son verdict s'affiche dans la modale.
    await page.click('[data-action="eprouver"]');
    await page.waitForSelector('.epreuve', { timeout: 15000 });
    assert.match(await page.textContent('.epreuve'), /Joignable/,
      'la pile répond réellement à travers le tunnel');
    // La saisie SURVIT à l'épreuve (§25.2).
    assert.equal(await page.inputValue('#serveur-nom'), 'second');

    await page.click('dialog.modale[open] [data-engage="serveur"]');
    await page.waitForFunction(
      (avant) => document.querySelectorAll('tbody tr').length > avant,
      initial, { timeout: 15000 });

    // …et l'inventaire du POSTE l'a réellement enregistré.
    let inventaire = await (await fetch(`${pile.base}/api/servers`)).json();
    assert.ok(inventaire.servers.some((s) => s.name === 'second'));

    // BASCULER : le choix est retenu côté console.
    await page.click('[data-bascule="second"]');
    await page.waitForFunction(
      () => document.querySelector('.ligne--courante')?.textContent.includes('second'),
      { timeout: 15000 });
    inventaire = await (await fetch(`${pile.base}/api/servers`)).json();
    assert.equal(inventaire.current, 'second', 'le serveur courant est PERSISTÉ');

    // RETIRER : la confirmation nomme le serveur, et le retrait ferme son tunnel.
    await page.click('[data-retire-serveur="second"]');
    await page.waitForSelector('[data-confirme-serveur="second"]', { timeout: 10000 });
    assert.match(await page.textContent('.confirmation'), /Retirer « second »/);
    await page.click('[data-confirme-serveur="second"]');
    await page.waitForFunction(
      (avant) => document.querySelectorAll('tbody tr').length === avant,
      initial, { timeout: 15000 });

    inventaire = await (await fetch(`${pile.base}/api/servers`)).json();
    assert.ok(!inventaire.servers.some((s) => s.name === 'second'),
      'l’entrée est réellement effacée du poste');
    assert.notEqual(inventaire.current, 'second',
      'retirer le courant ne laisse pas la console sans contexte');

    // Ce parcours REND l'état qu'il a trouvé : les parcours partagent la pile,
    // et laisser un autre serveur courant ferait lire les suivants sur une
    // console qui ne regarde plus la même machine.
    await page.click('nav a[href="#/sparks"]');
    await page.waitForSelector('tbody a', { timeout: 15000 });
  });
});

// --- SPK-16 · LA RECONNEXION APRÈS UNE VRAIE PANNE (§22.4.6, §22.4.6 bis) ---

test('une Forge tombée puis revenue se rejoint DEPUIS L’ÉCRAN', async () => {
  await parcours('tunnel-reconnexion', async () => {
    // @verifies docs/BACKLOG.md#SPK-16, docs/BACKLOG.md#SPK-41 ·
    //           docs/DAT.md §22.4.6 (la reconnexion est un geste), §22.4.6 bis
    //           (rouvrir, c'est abandonner le transport précédent) · CLAUDE.md §16
    //
    // DÉFAUT RAPPORTÉ PAR LE RESPONSABLE le 2026-09-16 : une console ouverte
    // depuis plus de 24 h ne se reconnectait plus, et la seule issue était de
    // l'arrêter et de la relancer. La DoD de SPK-41 exigeait ce parcours —
    // « rompre le tunnel et le rouvrir depuis l'écran » — et il manquait : le
    // parcours du catalogue en portait le mot dans son titre, pas dans son corps.
    //
    // Ce parcours COUPE la vraie Forge. Rien n'est simulé côté console : elle
    // découvre la panne comme un exploitant la découvre, en s'en servant.
    await accueil();

    // 1. La Forge tombe pendant que la console reste ouverte.
    await pile.couperSparkd();

    // 2. On s'en sert — et c'est le geste ordinaire qui révèle la panne.
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('[data-action="reconnecter"]', { timeout: 30000 });
    assert.match(await page.textContent('.entete__contexte'), /Tunnel rompu/,
      'le badge dit la panne, et la commande de reconnexion apparaît');
    await capturer('spk16-tunnel-rompu');
    // 390 px : la commande de reconnexion doit rester atteignable là aussi.
    await capturer('spk16-tunnel-rompu-mobile', { largeur: 390, hauteur: 900 });

    // 3. Le geste ne MENT pas : Forge à terre, il rend « rompu ». Un bouton qui
    //    annoncerait un succès parce qu'on l'a cliqué serait pire qu'aucun.
    await page.click('[data-action="reconnecter"]');
    await page.waitForFunction(
      () => document.querySelector('.entete__contexte')?.textContent.includes('Tunnel rompu'),
      { timeout: 30000 });

    // 4. La Forge revient. LE MÊME BOUTON doit suffire : c'est tout le défaut.
    await pile.remonterSparkd();
    await page.click('[data-action="reconnecter"]');
    await page.waitForFunction(
      () => document.querySelector('.entete__contexte')?.textContent.includes('Tunnel ouvert'),
      { timeout: 30000 });

    // 5. …et l'ÉCRAN se relit tout seul. Un badge vert au-dessus du refus rouge
    //    de la tentative précédente ferait lire « la reconnexion n'a rien
    //    changé » : c'est le refus périmé qu'on verrait, pas l'état courant.
    await page.waitForSelector('#titre-pools', { timeout: 30000 });
    assert.doesNotMatch(await page.textContent('main'),
      /n’ont pas pu être lues|n'ont pas pu être lues/,
      'le refus de la Forge tombée ne survit pas à sa reconnexion');
    await capturer('spk16-tunnel-rejoint');

    // 6. Le tunnel PORTE à nouveau, et la Forge remontée est bien celle qu'on
    //    interroge. On rend enfin l'écran où les parcours se prennent (§29.2).
    const { status } = await pile.lireSparkd('/v1/forge');
    assert.equal(status, 200, 'la Forge remontée répond à nouveau');
    await page.click('nav a[href="#/sparks"]');
    await page.waitForSelector('tbody a', { timeout: 20000 });
  });
});

test('modifier un serveur existant : la modale s’ouvre PRÉ-REMPLIE', async () => {
  await parcours('catalogue-modifier', async () => {
    await accueil();
    await page.click('nav a[href="#/serveurs"]');
    await page.waitForSelector('#titre-serveurs', { timeout: 10000 });

    // Le serveur de la pile est déclaré « local » : on le modifie sans changer
    // ce qu'il désigne, et on constate que la modale sait ce qu'il est.
    const nom = await page.textContent('tbody tr:first-child td:first-child');
    const attendu = nom.replace(/\s*courant\s*/, '').trim();
    await page.click(`[data-modifie-serveur="${attendu}"]`);
    await page.waitForSelector('dialog.modale[open] #serveur-nom', { timeout: 10000 });

    assert.equal(await page.inputValue('#serveur-nom'), attendu,
      'la modale est pré-remplie depuis l’entrée réelle');
    // §22.4.7 ter : le nom ne se modifie pas — le changer créerait un doublon.
    assert.equal(await page.getAttribute('#serveur-nom', 'readonly'), '');
    assert.match(await page.textContent('dialog.modale[open]'),
                 /renommer, c’est retirer puis redéclarer/);
    // Le bouton NOMME le serveur : la modale a été ouverte depuis une ligne
    // parmi d’autres.
    assert.match(await page.textContent('[data-engage="serveur"]'),
                 new RegExp(`Enregistrer « ${attendu} »`));

    // Le focus entre dans le premier champ MODIFIABLE, pas dans le nom.
    assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'serveur-nom',
      'la saisie ne commence pas là où elle est impossible');

    // On enregistre sans rien changer : l'entrée reste UNE, pas deux.
    await page.click('dialog.modale[open] [data-engage="serveur"]');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 15000 });
    const { servers } = await (await fetch(`${pile.base}/api/servers`)).json();
    assert.equal(servers.filter((s) => s.name === attendu).length, 1,
      'remplacer par le nom ne duplique pas l’entrée');
  });
});

test('un SECRET saisi dans le formulaire est refusé, et la saisie survit', async () => {
  await parcours('catalogue-secret', async () => {
    await accueil();
    await page.click('nav a[href="#/serveurs"]');
    await page.waitForSelector('#titre-serveurs', { timeout: 10000 });

    // Le formulaire n'offre aucun champ de secret — c'est le premier rempart.
    await page.click('[data-ouvre="serveur"]');
    await page.waitForSelector('dialog.modale[open] #serveur-nom');
    const champs = await page.$$eval('dialog.modale[open] input, dialog.modale[open] select',
      (l) => l.map((c) => c.name));
    // RÉVISÉE le 2026-08-21, et il faut dire pourquoi. Ce contrôle cherchait
    // « key » dans le nom des champs. SPK-40 en ajoute un — `signingKey`, un
    // chemin vers une clé PUBLIQUE (§36.10.8) —, et l'heuristique le prenait
    // pour un secret. C'est l'heuristique qui était trop large, pas le champ qui
    // est fautif : le motif employé est désormais CELUI DU SERVEUR
    // (`SECRET_HINT`, `apps/webui/host/inventory.js`), et non une seconde règle
    // écrite à côté qui dériverait de la première.
    assert.ok(!champs.some((n) => SECRET_HINT.test(n)),
      'aucun champ de secret n’est même proposé');

    // …et le champ ajouté ne devient pas une porte : y COLLER une clé privée est
    // refusé, comme n'importe quel autre secret. C'est ce qui rend la révision
    // ci-dessus honnête — on n'a pas retiré un rempart, on l'a déplacé sur ce
    // que le serveur applique réellement.
    const collee = await fetch(`${pile.base}/api/servers`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'fuite', kind: 'local', port: 9876,
                             signingKey: '-----BEGIN OPENSSH PRIVATE KEY-----' }),
    });
    assert.equal(collee.status, 422);
    assert.match((await collee.json()).message, /ressemble à un secret/);

    // Et le SERVEUR refuse, quoi qu'on lui envoie : c'est le rempart qui compte
    // (§22.4). Vérifié ici sans passer par l'interface, qui n'offre pas le champ.
    const refus = await fetch(`${pile.base}/api/servers`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'fuite', kind: 'local', port: 9876, passphrase: 'x' }),
    });
    assert.equal(refus.status, 422);
    assert.match((await refus.json()).message, /ressemble à un secret/);
  });
});

// --- SPK-39 · L'ONGLET DE SUPERVISION (§36.8) -------------------------------

test('l’onglet Journal s’atteint par la navigation, se filtre, et se vérifie', async () => {
  await parcours('journal-supervision', async () => {
    // PAR LA NAVIGATION : accueil, Forge, onglet Journal (§36.8.1).
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/journal"]');
    await page.waitForSelector('#titre-journal-forge', { timeout: 10000 });

    const toutes = await page.$$eval('tbody tr', (l) => l.length);
    assert.ok(toutes > 0, 'le seed a écrit au journal');

    // FILTRER : par origine, puisque le seed produit les deux classes.
    await page.selectOption('#filtre-actor_class', 'runtime');
    await page.click('[data-filtres="journal"] button[type="submit"]');
    // On attend le tableau RECHARGÉ, pas un simple changement de nombre :
    // l'état de chargement rend zéro ligne, ce qui satisfaisait cette attente
    // avant même que la réponse n'arrive. Mesuré — le test lisait alors un
    // tableau vide et concluait qu'aucun événement du serveur n'existait.
    await page.waitForFunction(() => {
      const lignes = [...document.querySelectorAll('tbody tr')];
      return lignes.length > 0
        && lignes.every((l) => l.children[3]?.textContent.trim() === 'automatique');
    }, { timeout: 10000 });
    const auteurs = await page.$$eval('tbody tr td:nth-child(4)',
      (l) => l.map((c) => c.textContent.trim()));
    assert.ok(auteurs.length > 0, 'des événements du serveur existent');
    assert.ok(auteurs.every((a) => a === 'automatique'),
      'le filtre retient les événements du serveur, et eux seuls');

    // Le filtre est RÉELLEMENT appliqué côté serveur, pas dans la page.
    const { corps } = await pile.lireSparkd('/v1/audit?actor_class=runtime&limit=200');
    assert.ok(corps.entries.every((e) => e.actor_class === 'runtime'));

    // « Tout afficher » n'apparaît QUE lorsqu'un filtre est posé (§1.4).
    await page.click('[data-action="filtres-vides"]');
    await page.waitForFunction(
      (avant) => document.querySelectorAll('tbody tr').length === avant,
      toutes, { timeout: 10000 });
    // Ici l'attente porte sur l'ÉGALITÉ : l'état de chargement ne peut pas la
    // satisfaire, puisqu'il rend zéro ligne.
    assert.equal(await page.$('[data-action="filtres-vides"]'), null,
      'un « Tout afficher » alors que tout est affiché est un bouton mort');

    // VÉRIFIER la chaîne : un relevé EXPLICITE, déclenché au clavier.
    assert.match(await page.textContent('#titre-integrite ~ .definitions'),
      /n’a pas encore été vérifiée/,
      'avant le relevé, l’écran ne prétend pas que la chaîne est intacte');
    await page.focus('[data-action="verifier-chaine"]');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => document.body.innerText.includes('Chaîne intacte'), { timeout: 15000 });

    // La chaîne ET l'ancre, jamais résumées en un seul indicateur (§36.8.4).
    const integrite = await page.textContent('#titre-integrite ~ .definitions');
    assert.match(integrite, /Chaîne intacte/);
    assert.match(integrite, /Première comparaison|prolonge|Rien de nouveau/,
      'le verdict de l’ancre est rendu à part');

    // …et le runtime a réellement vérifié (§29.3 : on lit pour constater).
    const { corps: etat } = await pile.lireSparkd('/v1/audit/verify');
    assert.equal(etat.intact, true);
    assert.ok(etat.checked > 0);
    // La vérification est elle-même journalisée (§36.7).
    const { corps: apres } = await pile.lireSparkd('/v1/audit?action=audit.verify&limit=10');
    assert.ok(apres.entries.length > 0, 'le relevé laisse sa trace');
  });
});

// --- SPK-57 · REDIMENSIONNER UN SPARK (§49) --------------------------------

test('redimensionner un Spark depuis l’écran, sans le détruire', async () => {
  await parcours('quotas-redimensionner', async () => {
    // Le geste que le produit ne savait pas faire : jusqu'ici, changer un quota
    // imposait de supprimer et recréer — on perdait la cellule, ses images
    // Docker et ses volumes.
    //
    // Le parcours rétrécit le DISQUE d'un Spark ARRÊTÉ, et les deux termes sont
    // MESURÉS, pas choisis au hasard :
    //
    // - agrandir est légitimement refusé ici : il ne reste que ~1,36 Gio libres
    //   sur la pile du harnais ;
    // - rétrécir la MÉMOIRE d'un Spark EN MARCHE est refusé aussi, et c'est le
    //   produit qui a raison : le §49.3 interdit de descendre sous ce que la
    //   cellule emploie, sous peine de livrer ses processus à l'OOM killer.
    //
    // Un Spark arrêté n'occupe pas de mémoire — c'est la dissymétrie du §49.3 —
    // et rendre du disque ne peut jamais manquer de place (§49.1). Rétrécir de
    // 1 Gio reste très au-dessus de ce que la cellule occupe, donc le refus de
    // rétrécissement ne se déclenche pas : il est éprouvé par le parcours
    // « le disque OCCUPÉ refuse d'être rétréci », plus bas. Le geste est en
    // outre réversible, donc le parcours ne laisse aucune trace aux
    // suivants (§29.2).
    await ouvrir('boutique');
    await page.waitForSelector('#titre-ressources', { timeout: 10000 });

    const avant = await pile.lireSparkd('/v1/sparks/boutique');
    const cible = avant.corps.storage_bytes - 1024 ** 3;

    // AU CLAVIER, depuis la commande de la section (§6.27).
    await page.focus('[data-ouvre="quotas"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #quota-storage', { timeout: 10000 });

    // La modale s'ouvre PRÉ-REMPLIE : faire ressaisir de mémoire ce qui est déjà
    // à l'écran invite à se tromper d'ordre de grandeur.
    assert.equal(await page.inputValue('#quota-storage'),
                 String(Math.round(avant.corps.storage_bytes / 1024 ** 3)));

    // §49.4, RÉVISÉ le 2026-08-21 : la prise à chaud a été MESURÉE sur la Forge
    // de validation — la cellule voit le nouveau disque sans redémarrer. L'écran
    // ne promet donc plus un redémarrage qui n'a pas lieu.
    assert.match(await page.innerText('dialog.modale[open]'), /pris en compte immédiatement/);

    await page.fill('#quota-storage', String(Math.round(cible / 1024 ** 3)));
    await page.click('dialog.modale[open] [data-engage="quotas"]');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 15000 });

    // Effet BACKEND (§29.3 : on lit pour constater, jamais pour agir).
    const apres = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(apres.corps.storage_bytes, cible);
    // Et le Spark existe TOUJOURS : c'est tout l'intérêt du geste.
    assert.equal(apres.corps.name, 'boutique');

    // On remet la pile dans l'état du seed.
    await page.focus('[data-ouvre="quotas"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #quota-storage', { timeout: 10000 });
    await page.fill('#quota-storage',
                    String(Math.round(avant.corps.storage_bytes / 1024 ** 3)));
    await page.click('dialog.modale[open] [data-engage="quotas"]');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 15000 });
    const rendu = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(rendu.corps.storage_bytes, avant.corps.storage_bytes);
  });
});

test('changer le MODE CPU depuis l’écran, au clavier', async () => {
  await parcours('quotas-mode-cpu', async () => {
    // §49.2 : le mode CPU est un champ redimensionnable. Le geste se fait sur un
    // Spark ARRÊTÉ — donc sans mémoire relevée, ce qui écarte le refus du
    // §49.3 —, et il est réversible : le parcours rend la pile à l'état du
    // seed (§29.2).
    await ouvrir('boutique');
    await page.waitForSelector('#titre-ressources', { timeout: 10000 });

    const avant = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(avant.corps.cpu_mode, 'shared', 'le seed le pose partagé');

    await page.focus('[data-ouvre="quotas"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #quota-cpu_mode', { timeout: 10000 });

    // §49.4 : le mode annonce son redémarrage AVANT qu'on agisse.
    assert.match(await page.innerText('dialog.modale[open]'), /pris en compte immédiatement/);
    // Le mode courant est PRÉ-SÉLECTIONNÉ.
    assert.equal(await page.inputValue('#quota-cpu_mode'), 'shared');
    // …et le champ qui lui correspond est là, les autres non (§1.4).
    assert.ok(await page.$('#quota-cpu_reservation'));
    assert.equal(await page.$('#quota-cpu_max'), null);
    // Amendement du responsable, 2026-09-02 (docs/DESIGN_SYSTEM_APP.md
    // SPK-DS-07) : la grille du CPU est le QUART de CPU, borne basse comprise.
    // La réservation du seed (un quart ou une demi-unité, un multiple du cran) tombe sur un cran : le réglage
    // reste un curseur.
    assert.deepEqual(
      await page.locator('#quota-cpu_reservation')
        .evaluate((el) => ({ type: el.type, min: el.min, step: el.step })),
      { type: 'range', min: '0.25', step: '0.25' });

    // Basculer en « plafonné » CHANGE les champs offerts.
    await page.selectOption('#quota-cpu_mode', 'capped');
    await page.waitForSelector('dialog.modale[open] #quota-cpu_max', { timeout: 10000 });
    assert.equal(await page.$('#quota-cpu_reservation'), null);

    // Le plafond demandé vaut la réservation que le Spark TENAIT déjà : un plafond occupe sa valeur sur la Forge, et la
    // Forge du seed n'a presque plus de CPU libre. Demander « 1 CPU » comme avant le seed de SPK-152 était refusé à
    // raison par l'admission (« 1 demandé, 0,75 disponible ») — le refus était correct, c'est l'attente qui avait vieilli
    // (entrée du rapport d'incohérences du 2026-10-11, élucidée le 2026-11-25).
    const plafond = String(avant.corps.cpu_reservation);
    await page.fill('#quota-cpu_max', plafond);
    await page.click('dialog.modale[open] [data-engage="quotas"]');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 15000 });

    // Effet BACKEND (§29.3 : on lit pour constater).
    const apres = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(apres.corps.cpu_mode, 'capped');
    assert.equal(apres.corps.cpu_max, avant.corps.cpu_reservation);
    // §49.2 : les réglages de l'ANCIEN mode ne survivent pas — une réservation
    // sur un Spark plafonné serait une valeur que rien n'emploie.
    assert.equal(apres.corps.cpu_reservation, null);

    // On rend la pile à l'état du seed.
    await page.focus('[data-ouvre="quotas"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #quota-cpu_mode', { timeout: 10000 });
    await page.selectOption('#quota-cpu_mode', 'shared');
    await page.waitForSelector('dialog.modale[open] #quota-cpu_reservation', { timeout: 10000 });
    await page.fill('#quota-cpu_reservation', String(avant.corps.cpu_reservation));
    await page.click('dialog.modale[open] [data-engage="quotas"]');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 15000 });
    const rendu = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(rendu.corps.cpu_mode, 'shared');
    assert.equal(rendu.corps.cpu_reservation, avant.corps.cpu_reservation);
  });
});

test('un quota REFUSÉ reste dans la modale, sans effacer la saisie', async () => {
  await parcours('quotas-refus', async () => {
    // §6.27 : une modale qui se refermerait sur un refus ferait perdre le
    // travail ET cacherait la raison.
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-ressources', { timeout: 10000 });
    await page.click('[data-ouvre="quotas"]');
    await page.waitForSelector('dialog.modale[open] #quota-memory', { timeout: 10000 });

    // SPK-59 · §6.9 bis : la mémoire est un CURSEUR depuis cette unité, et
    // `page.fill` y rend « Malformed value ». « Fin » est le geste natif qui va
    // à la borne haute — la capacité TOTALE de la Forge, donc au-delà de ce qui
    // reste libre dès qu'un Spark existe. C'est ce qui provoque le refus.
    await auMaximum('#quota-memory');
    const demande = await page.inputValue('#quota-memory');
    await page.click('dialog.modale[open] [data-engage="quotas"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 15000 });

    const refus = await page.textContent('dialog.modale[open] .refus');
    assert.match(refus, /Capacité insuffisante/);
    assert.match(refus, /mémoire|memory/, 'la ressource manquante est NOMMÉE');
    // La saisie survit (§25.2) : on corrige, on ne recommence pas.
    assert.equal(await page.inputValue('#quota-memory'), demande);

    // Rien n'a bougé côté Forge : un refus ne laisse aucune trace.
    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production');
    assert.notEqual(corps.memory_reservation_bytes, 900000 * 1024 ** 3);

    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 10000 });
  });
});

test('le disque OCCUPÉ refuse d’être rétréci, et le dit autrement', async () => {
  await parcours('quotas-disque-occupe', async () => {
    // §49.3 : les DEUX refus arrivent par le même code HTTP et la même modale.
    // Ce parcours prouve qu'ils ne DISENT pas la même chose — l'admission
    // envoie libérer de la place sur la Forge, celui-ci envoie vider la cellule.
    // Les confondre ferait chercher au mauvais endroit.
    //
    // La valeur saisie est ZÉRO, et ce n'est pas une provocation : la cellule du
    // harnais occupe moins d'un gibioctet, et le champ se saisit au gibioctet.
    // Sur une Forge réelle, une cellule occupe plusieurs gibioctets et le refus
    // tombe à des valeurs ordinaires.
    await ouvrir('boutique');
    await page.waitForSelector('#titre-ressources', { timeout: 10000 });

    const avant = await pile.lireSparkd('/v1/sparks/boutique');

    await page.focus('[data-ouvre="quotas"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #quota-storage', { timeout: 10000 });

    // SPK-59 · §6.9 bis : curseur, donc « Origine » et non `page.fill`, qui rend
    // « Malformed value » sur un `input[type=range]`. La borne basse est la plus
    // petite taille offerte — sous l'occupation de la cellule, ce que ce refus
    // existe pour montrer.
    await page.focus('#quota-storage');
    await page.keyboard.press('Home');
    await page.click('dialog.modale[open] [data-engage="quotas"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 15000 });

    const refus = await page.textContent('dialog.modale[open] .refus');
    // Le message porte l'occupation MESURÉE, et dit quoi faire : vider la
    // cellule. Pas « capacité insuffisante », qui enverrait ailleurs.
    assert.match(refus, /occupe actuellement/);
    assert.match(refus, /octets de disque/);
    assert.doesNotMatch(refus, /Capacité insuffisante/);

    // Rien n'a bougé côté Forge : le disque du Spark est intact.
    const apres = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(apres.corps.storage_bytes, avant.corps.storage_bytes);

    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 10000 });
  });
});

// --- SPK-58 / SPK-64 · L'ENVIRONNEMENT D'UN SPARK (§43) -------------------

test('l’environnement se lit avec l’ORIGINE de chaque valeur', async () => {
  await parcours('env-origines', async () => {
    // §43.9.4 : c'est l'information la plus difficile à reconstituer. Sans elle,
    // on lit une valeur sans pouvoir dire pourquoi elle est celle-là — et on va
    // la chercher au mauvais endroit.
    //
    // Le seed pose les trois origines sur « crm-production » (§28.5).
    await ouvrir('crm-production', 'environnement');
    await page.waitForSelector('#titre-env-forge', { timeout: 10000 });

    const ecran = await page.innerText('body');
    assert.match(ecran, /Cochée au catalogue/);
    assert.match(ecran, /Masque une entrée cochée/);
    assert.match(ecran, /Propre à ce Spark/);

    // La surcharge porte bien la valeur DU SPARK, pas celle de la Forge.
    const ligne = await page.innerText(
      'tr:has(th:text-is("SMTP_HOST"))');
    assert.match(ligne, /relais\.crm\.example/);
    assert.doesNotMatch(ligne, /relais\.interne\.example/);
  });
});

test('la valeur d’un SECRET ne s’affiche NULLE PART à l’écran', async () => {
  await parcours('env-secret', async () => {
    // La Definition of Done de l'unité, éprouvée depuis le parcours canonique :
    // on CHERCHE la valeur seedée dans tout le texte rendu, pas seulement là où
    // on s'attend à ne pas la trouver.
    await ouvrir('crm-production', 'environnement');
    await page.waitForSelector('#titre-env-forge', { timeout: 10000 });

    const ecran = await page.innerText('body');
    assert.doesNotMatch(ecran, /mot-de-passe-de-demonstration/);
    assert.doesNotMatch(ecran, /postgres:\/\//);
    // Le NOM et une empreinte, eux, sont là : c'est ce qui permet de comparer
    // deux Sparks sans rien révéler (§43.3).
    assert.match(ecran, /SMTP_PASSWORD/);
    assert.match(ecran, /DATABASE_URL/);
  });
});

test('poser une variable AU CLAVIER, et la retirer', async () => {
  await parcours('env-poser', async () => {
    // Le geste complet depuis le parcours canonique, et il est RÉVERSIBLE : le
    // parcours rend la pile à l'état du seed (§29.2).
    await ouvrir('boutique', 'environnement');
    await page.waitForSelector('#titre-env-spark', { timeout: 10000 });

    await page.focus('[data-ouvre-env="spark"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #env-nom-spark', { timeout: 10000 });

    // §43.7, révisé par SPK-132 : l'écran annonce AVANT le geste qu'un
    // conteneur lit ces fichiers à sa création, et nomme le geste qui les fait
    // relire. « Ne redémarre rien » laissait croire qu'un redémarrage suffisait.
    const modale = await page.innerText('dialog.modale[open]');
    assert.match(modale, /lit ces fichiers à sa création/);
    // SPK-211 · §43.7 bis.4 : le geste n'est plus à chercher dans l'onglet
    // Docker — l'écran nommera les conteneurs à recréer et offrira de le faire.
    assert.match(modale, /cet écran nomme les conteneurs à recréer et offre de les recréer/);

    await page.fill('#env-nom-spark', 'PARCOURS_E2E');
    await page.fill('#env-valeur-spark', 'valeur-du-parcours');
    await page.click('dialog.modale[open] [data-engage="env-spark"]');
    // La modale se ferme, PUIS l'écran est relu (§1.3). On attend la ligne, pas
    // la fermeture : une première version assertait entre les deux, pendant
    // « Chargement du Spark… », et lisait un écran qui n'était pas encore là.
    await page.waitForFunction(
      () => document.body.innerText.includes('PARCOURS_E2E'), { timeout: 15000 });

    // Effet BACKEND (§29.3 : on lit pour constater, jamais pour agir).
    const apres = await pile.lireSparkd('/v1/sparks/boutique/env');
    const posee = apres.corps.env.find((e) => e.name === 'PARCOURS_E2E');
    assert.equal(posee?.value, 'valeur-du-parcours');
    assert.equal(posee?.origin, 'spark', 'elle est PROPRE au Spark, pas cochée au catalogue');

    // On rend la pile à l'état du seed.
    await page.click('[data-env-retire="PARCOURS_E2E"]');
    await page.waitForFunction(
      () => !document.body.innerText.includes('PARCOURS_E2E'), { timeout: 15000 });
    const rendu = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(rendu.corps.env.find((e) => e.name === 'PARCOURS_E2E'), undefined);
  });
});

test('un nom REFUSÉ reste dans la modale, et « Échap » la ferme', async () => {
  await parcours('env-refus', async () => {
    // §6.27 : une modale qui se refermerait sur un refus ferait perdre le
    // travail ET cacherait la raison. Et « Échap » DOIT la fermer — ce parcours
    // a trouvé le défaut inverse : `onFermer` oubliait l'état de la facette,
    // donc la repeinte rouvrait aussitôt la modale que `close()` venait de
    // fermer, et « Échap » paraissait sans effet.
    await ouvrir('boutique', 'environnement');
    await page.waitForSelector('#titre-env-spark', { timeout: 10000 });
    await page.click('[data-ouvre-env="spark"]');
    await page.waitForSelector('dialog.modale[open] #env-nom-spark', { timeout: 10000 });

    await page.fill('#env-nom-spark', 'AVEC-TIRET');
    await page.fill('#env-valeur-spark', 'x');
    await page.click('dialog.modale[open] [data-engage="env-spark"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 15000 });

    const refus = await page.textContent('dialog.modale[open] .refus');
    // Le refus NOMME ce qui ne va pas, et dit la règle plutôt que « invalide ».
    assert.match(refus, /AVEC-TIRET/);
    assert.match(refus, /souligné/);
    // La saisie survit : on corrige, on ne recommence pas.
    assert.equal(await page.inputValue('#env-nom-spark'), 'AVEC-TIRET');

    // Rien n'a bougé côté Forge : un refus ne laisse aucune trace.
    const { corps } = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(corps.env.find((e) => e.name === 'AVEC-TIRET'), undefined);

    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 10000 });
  });
});

test('le catalogue ne descend qu’après une case cochée, puis le décochage le retire', async () => {
  await parcours('env-selection', async () => {
    // Le catalogue s'atteint par la navigation de la Forge, jamais par une URL
    // profonde ou un appel d'API. Ajouter ici n'est PAS distribuer : c'est la
    // propriété de sécurité de SPK-64 que le parcours va constater.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/environnement"]');
    await page.waitForSelector('#titre-catalogue-forge', { timeout: 10000 });

    await page.focus('[data-ouvre="catalogue-env"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #catalogue-env-nom', { timeout: 10000 });
    await page.fill('#catalogue-env-nom', 'PARCOURS_SELECTION');
    await page.fill('#catalogue-env-valeur', 'choisi-explicitement');
    await page.click('dialog.modale[open] [data-engage="catalogue-env"]');
    // Une entrée nouvelle n'a encore aucun destinataire : même si la Forge
    // contient un Spark protégé, elle s'ajoute sans confirmation ni effet.
    await page.waitForFunction(
      () => document.querySelector('[data-retire-catalogue="PARCOURS_SELECTION"]'),
      { timeout: 15000 });
    assert.match(await page.innerText('body'), /Ne descend nulle part/);

    await ouvrir('boutique', 'environnement');
    const caseSelection = '[data-descend="PARCOURS_SELECTION"]';
    await page.waitForSelector(caseSelection, { timeout: 15000 });
    assert.equal(await page.isChecked(caseSelection), false,
      'une entrée nouvelle ne change aucun Spark tant qu’elle n’est pas cochée');
    let etatBackend = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(etatBackend.corps.env.some((e) => e.name === 'PARCOURS_SELECTION'), false);

    await page.click(caseSelection);
    await page.waitForFunction(
      () => document.body.innerText.includes('Cochée au catalogue'), { timeout: 15000 });
    etatBackend = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(etatBackend.corps.env.find((e) => e.name === 'PARCOURS_SELECTION')?.origin,
      'forge', 'la Forge confirme ce que la case a sélectionné');

    await page.click(caseSelection);
    await page.waitForFunction(
      () => !document.body.innerText.includes('PARCOURS_SELECTION'), { timeout: 15000 });
    etatBackend = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(etatBackend.corps.env.some((e) => e.name === 'PARCOURS_SELECTION'), false,
      'décocher retire réellement la valeur du jeu résolu');

    // On retire ensuite l'entrée du catalogue par son propre écran : la pile
    // retrouve exactement le seed pour les parcours suivants.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/environnement"]');
    await page.waitForSelector('[data-retire-catalogue="PARCOURS_SELECTION"]', { timeout: 10000 });
    await page.click('[data-retire-catalogue="PARCOURS_SELECTION"]');
    await page.waitForFunction(
      () => !document.body.innerText.includes('PARCOURS_SELECTION'), { timeout: 15000 });
  });
});

// --- SPK-103 · DEUX BLOCS, ET LA RECHERCHE (§43.11) -------------------------

test('l’environnement se lit en blocs, et la frappe restreint la facette entière', async () => {
  await parcours('env-blocs-recherche', async () => {
    // Le seed pose une variable ET un secret aux deux niveaux sur ce Spark : les
    // quatre blocs sont peuplés, ce qui est exactement ce que l'unité sépare.
    await ouvrir('crm-production', 'environnement');
    await page.waitForSelector('#titre-env-forge-secrets', { timeout: 10000 });

    for (const bloc of ['titre-env-forge-variables', 'titre-env-forge-secrets',
                        'titre-env-spark-variables', 'titre-env-spark-secrets']) {
      assert.equal(await page.locator(`#${bloc}`).count(), 1, `bloc ${bloc} absent`);
    }
    // La nature RANGE : le secret du catalogue n'est pas dans les variables.
    const varForge = await page.innerText(
      'section.sous-bloc:has(#titre-env-forge-variables)');
    assert.match(varForge, /TZ/);
    assert.doesNotMatch(varForge, /SMTP_PASSWORD/);

    await capturer('spk103-blocs-spark');
    await capturer('spk103-blocs-spark-mobile', { largeur: 390, hauteur: 900 });

    // §43.3 : rien de la valeur, ni avant la frappe ni après.
    const avant = await page.innerText('body');
    assert.doesNotMatch(avant, /mot-de-passe-de-demonstration/);
    assert.doesNotMatch(avant, /postgres:\/\//);

    // La frappe, AU CLAVIER, caractère par caractère : c'est ce qui prouve que
    // la repeinture ne vole pas le focus ni ne retourne la saisie (§14.3).
    let appels = 0;
    const compteur = (requete) => { if (requete.url().includes('/api/')) appels += 1; };
    page.on('request', compteur);
    await page.focus('#env-recherche');
    await page.keyboard.type('DATABASE');
    await page.waitForFunction(
      () => !document.body.innerText.includes('APP_NAME'), { timeout: 10000 });
    page.off('request', compteur);

    assert.equal(await page.inputValue('#env-recherche'), 'DATABASE',
      'la repeinture à chaque touche a perdu ou retourné la saisie');
    // §43.11 : ce n'est pas une requête au serveur. L'écran tient déjà tout ce
    // qu'il affiche, et un secret n'est jamais relu pour l'occasion.
    assert.equal(appels, 0, 'la frappe a provoqué un appel au serveur');

    await capturer('spk103-recherche-spark');
    const filtre = await page.innerText('body');
    assert.match(filtre, /DATABASE_URL/);
    assert.doesNotMatch(filtre, /APP_NAME/);
    assert.doesNotMatch(filtre, /postgres:\/\//);
    // Un bloc vidé par la frappe la CITE, et ne dit pas « aucune entrée ».
    assert.match(filtre, /Aucune variable ne porte « DATABASE »/);
    assert.match(filtre, /Aucun secret ne porte « DATABASE »/);
    // Les cases du catalogue sont restreintes elles aussi.
    assert.equal(await page.locator('[data-descend="TZ"]').count(), 0);

    // La recherche ne SÉLECTIONNE rien : ce qui sort de l'écran descend toujours.
    const resolu = await pile.lireSparkd('/v1/sparks/crm-production/env');
    assert.equal(resolu.corps.env.some((e) => e.name === 'APP_NAME'), true,
      'une entrée masquée par la recherche a cessé de descendre');

    // Une frappe qui ne laisse rien : le champ SURVIT, sans quoi on ne pourrait
    // plus en sortir (§14.4, exception).
    await page.fill('#env-recherche', 'INTROUVABLE');
    await page.waitForFunction(
      () => document.body.innerText.includes('INTROUVABLE »'), { timeout: 10000 });
    assert.equal(await page.locator('#env-recherche').count(), 1);
    await capturer('spk103-recherche-sans-resultat');
    const vide = await page.innerText('body');
    assert.match(vide, /Aucune entrée du catalogue ne porte « INTROUVABLE »/);
    assert.doesNotMatch(vide, /catalogue de la Forge est vide/);

    // Vider le champ rend la facette entière.
    await page.fill('#env-recherche', '');
    await page.waitForFunction(
      () => document.body.innerText.includes('APP_NAME'), { timeout: 10000 });
    assert.equal(await page.locator('[data-descend="TZ"]').count(), 1);
  });
});

test('le catalogue de la Forge se lit en deux blocs, et se cherche', async () => {
  await parcours('env-blocs-forge', async () => {
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/environnement"]');
    await page.waitForSelector('#titre-catalogue-secrets', { timeout: 10000 });

    await capturer('spk103-catalogue-blocs');
    await capturer('spk103-catalogue-blocs-mobile', { largeur: 390, hauteur: 900 });
    const variables = await page.innerText(
      'section.sous-bloc:has(#titre-catalogue-variables)');
    assert.match(variables, /OBJECT_STORAGE_URL/);
    assert.doesNotMatch(variables, /SMTP_PASSWORD/);
    const secrets = await page.innerText(
      'section.sous-bloc:has(#titre-catalogue-secrets)');
    assert.match(secrets, /SMTP_PASSWORD/);
    assert.doesNotMatch(secrets, /mot-de-passe-de-demonstration/);

    // La recherche porte sur le NOM : chercher la VALEUR d'une variable ne
    // trouve rien, et c'est le seul critère qui vaille pour les deux natures.
    await page.focus('#catalogue-env-recherche');
    await page.keyboard.type('s3.interne');
    await page.waitForFunction(
      () => document.body.innerText.includes('s3.interne »'), { timeout: 10000 });
    const parValeur = await page.innerText('body');
    assert.match(parValeur, /Aucune variable du catalogue ne porte « s3.interne »/);
    assert.match(parValeur, /Aucun secret du catalogue ne porte « s3.interne »/);

    await page.fill('#catalogue-env-recherche', 'PASSWORD');
    await page.waitForFunction(
      () => !document.body.innerText.includes('OBJECT_STORAGE_URL'), { timeout: 10000 });
    const parNom = await page.innerText('body');
    assert.match(parNom, /SMTP_PASSWORD/);
    assert.doesNotMatch(parNom, /mot-de-passe-de-demonstration/);

    // Le catalogue est rendu entier pour les parcours suivants.
    await page.fill('#catalogue-env-recherche', '');
    await page.waitForFunction(
      () => document.body.innerText.includes('OBJECT_STORAGE_URL'), { timeout: 10000 });
  });
});

// --- SPK-97 · COLLER UN LOT (§43.10) ---------------------------------------

test('coller un .env dans un Spark : analyser, déclarer un secret, importer', async () => {
  await parcours('env-import-spark', async () => {
    // Le geste complet depuis le parcours canonique, et il est RÉVERSIBLE : le
    // parcours rend la pile à l'état du seed (§29.2). Le texte collé porte
    // exprès une ligne fautive : ce que l'unité doit prouver n'est pas qu'un
    // texte propre passe, c'est qu'un texte réel dit ce qu'il jette.
    await ouvrir('boutique', 'environnement');
    await page.waitForSelector('#titre-env-spark', { timeout: 10000 });

    await page.focus('[data-ouvre="env-import"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #import-env-texte', { timeout: 10000 });
    // §43.10 : le premier pas n'écrit rien, et il le dit avant qu'on colle.
    assert.match(await page.innerText('dialog.modale[open]'), /Rien n’est écrit à cette étape/);

    await page.fill('#import-env-texte', [
      '# collé depuis le .env du locataire',
      'IMPORT_HOTE=mail.exemple.fr',
      'export IMPORT_PORT=587',
      'IMPORT_JETON="sk_ne_doit_pas_sortir"',
      'IMPORT-FAUTIF=1',
    ].join('\n'));
    await page.click('dialog.modale[open] [data-engage="env-import"]');

    // Le pas de relecture : trois lignes lues, une refusée AVEC son numéro.
    await page.waitForSelector('[data-import-secret="IMPORT_HOTE"]', { timeout: 10000 });
    const relecture = await page.innerText('dialog.modale[open]');
    assert.match(relecture, /Importer 3 entrées/);
    assert.match(relecture, /ligne 5/, 'la ligne refusée est nommée par son numéro');
    assert.match(relecture, /IMPORT-FAUTIF/);
    assert.match(relecture, /nouvelle entrée/);
    // §43.10.2 : rien n'est coché par le produit. La déclaration est un geste.
    assert.equal(await page.isChecked('[data-import-secret="IMPORT_JETON"]'), false);
    await capturer('spk97-import-relecture');

    await page.check('[data-import-secret="IMPORT_JETON"]');
    await page.click('dialog.modale[open] [data-engage="env-import"]');
    // On attend la LIGNE du tableau, pas un texte : le pas de relecture porte
    // déjà les mêmes noms, et attendre le texte revenait à ne rien attendre —
    // la lecture de `sparkd` partait avant que l'écriture ait abouti.
    await page.waitForSelector('[data-env-retire="IMPORT_HOTE"]', { timeout: 15000 });

    // Effet BACKEND (§29.3 : on lit pour constater, jamais pour agir).
    const apres = await pile.lireSparkd('/v1/sparks/boutique/env');
    const par = Object.fromEntries(apres.corps.env.map((e) => [e.name, e]));
    assert.equal(par.IMPORT_HOTE?.value, 'mail.exemple.fr');
    assert.equal(par.IMPORT_PORT?.value, '587', '« export » est toléré');
    assert.equal(par.IMPORT_HOTE?.origin, 'spark');
    assert.equal(par['IMPORT-FAUTIF'], undefined, 'la ligne refusée n’a rien écrit');
    // §43.3 : la valeur déclarée secrète ne revient par aucune route.
    assert.equal(par.IMPORT_JETON?.is_secret, true);
    assert.equal(par.IMPORT_JETON?.value, null);
    assert.ok(par.IMPORT_JETON?.fingerprint, 'l’empreinte la rend comparable');
    assert.doesNotMatch(JSON.stringify(apres.corps), /sk_ne_doit_pas_sortir/,
      'la route ne rend la valeur d’un secret nulle part dans son corps');
    assert.doesNotMatch(await page.innerText('body'), /sk_ne_doit_pas_sortir/,
      'un secret importé ne s’affiche pas davantage qu’un secret saisi');
    await capturer('spk97-import-pose');

    // On rend la pile à l'état du seed, par l'écran.
    for (const nom of ['IMPORT_HOTE', 'IMPORT_PORT', 'IMPORT_JETON']) {
      await page.click(`[data-env-retire="${nom}"]`);
      await page.waitForFunction(
        (n) => !document.body.innerText.includes(n), nom, { timeout: 15000 });
    }
    const rendu = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(rendu.corps.env.some((e) => e.name.startsWith('IMPORT_')), false);
  });
});

test('un lot importé au CATALOGUE ne descend dans aucun Spark', async () => {
  await parcours('env-import-forge', async () => {
    // §43.6 révisé : c'est la propriété de sécurité de SPK-64, et un import en
    // lot est exactement le geste qui la mettrait en défaut — quarante entrées
    // qui descendraient d'un coup dans toutes les cellules.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/environnement"]');
    await page.waitForSelector('#titre-catalogue-forge', { timeout: 10000 });

    await page.click('[data-ouvre="env-import"]');
    await page.waitForSelector('dialog.modale[open] #import-env-texte', { timeout: 10000 });
    await page.fill('#import-env-texte', 'LOT_UN=alpha\nLOT_DEUX=beta');
    await page.click('dialog.modale[open] [data-engage="env-import"]');
    await page.waitForSelector('[data-import-secret="LOT_UN"]', { timeout: 10000 });
    await page.click('dialog.modale[open] [data-engage="env-import"]');

    await page.waitForSelector('[data-retire-catalogue="LOT_UN"]', { timeout: 15000 });
    const catalogue = await page.innerText('body');
    assert.match(catalogue, /LOT_DEUX/);
    // §14.6 : « ne descend nulle part » est un état à part, et il se lit.
    assert.match(catalogue, /Ne descend nulle part/);
    await capturer('spk97-import-catalogue');

    const chez = await pile.lireSparkd('/v1/sparks/boutique/env');
    assert.equal(chez.corps.env.some((e) => e.name.startsWith('LOT_')), false,
      'un lot au catalogue ne change AUCUNE cellule tant qu’il n’est pas coché');

    for (const nom of ['LOT_UN', 'LOT_DEUX']) {
      await page.click(`[data-retire-catalogue="${nom}"]`);
      await page.waitForFunction(
        (n) => !document.body.innerText.includes(n), nom, { timeout: 15000 });
    }
  });
});

// --- SPK-115 · LES PROPOSITIONS DE TOUTE LA FORGE (docs/DAT.md §60) ---------
//
// Avant SPK-112 et SPK-114, qui tranchent les propositions d'« ubuntu-24 » : cet
// index doit les voir encore en attente.

test('la Forge liste les propositions en attente, et un clic mène à l’onglet du Spark', async () => {
  await parcours('spk115-propositions-forge', async () => {
    // @verifies docs/BACKLOG.md#SPK-115 · docs/DAT.md §60.1 (un index, sans
    //           valeur, qui mène à la facette), §60.2, §60.3 ·
    //           docs/DESIGN_SYSTEM_APP.md SPK-DS-32
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('.onglet[href="#/forge/propositions"]', { timeout: 15000 });
    await page.click('.onglet[href="#/forge/propositions"]');
    await page.waitForSelector('[data-proposition-lien="ubuntu-24:routes"]', { timeout: 20000 });

    const texte = await page.innerText('section[aria-labelledby="titre-propositions-forge"]');
    // Le seed : « crm-production » (INSTALL, variables), « ubuntu-24 » (routes,
    // variables). Leur nombre de lignes, jamais leurs valeurs (§60.1).
    for (const lien of ['crm-production:install', 'crm-production:variables',
                        'ubuntu-24:routes', 'ubuntu-24:variables']) {
      assert.ok(await page.$(`[data-proposition-lien="${lien}"]`), `ligne absente : ${lien}`);
    }
    assert.doesNotMatch(texte, /docs\.example\.com|MAPS_TOKEN|redis:\/\//,
      'une valeur proposée a traversé la vue d’ensemble');
    assert.match(texte, /Lu à \d\d:\d\d/);
    await capturer('spk115-propositions-forge', { hauteur: 900 });
    await capturer('spk115-propositions-forge-mobile', { largeur: 390, hauteur: 1200 });

    // Relire ne perd pas le focus du bouton (§14.3).
    await page.click('[data-propositions-relire]');
    await page.waitForFunction(
      () => document.activeElement?.hasAttribute('data-propositions-relire'),
      null, { timeout: 15000 });

    // Un clic, et l'on est sur la facette où la proposition se tranche.
    await page.click('[data-proposition-lien="ubuntu-24:routes"]');
    await page.waitForSelector('.onglet[href$="/routes"][aria-current="page"]', { timeout: 10000 });
    assert.match(page.url(), /#\/sparks\/ubuntu-24\/routes$/);
    await page.waitForSelector('[data-sugg-ouvrir="routes"]', { timeout: 20000 });

    // La vue d'ensemble n'a rien écrit : la proposition attend toujours.
    const { corps } = await pile.lireSparkd('/v1/sparks/ubuntu-24/suggestions');
    assert.equal(corps.suggestions.find((x) => x.kind === 'routes').present, true);
  });
});

// --- SPK-116 · DES PROJETS POUR RANGER LES SPARKS (docs/DAT.md §61) --------

test('un projet se crée, range deux Sparks depuis leur fenêtre, a son onglet, et sa suppression les laisse intacts', async () => {
  await parcours('spk116-projets', async () => {
    // @verifies docs/BACKLOG.md#SPK-116 · docs/DAT.md §61.1 (supprimer
    //           désaffecte sans toucher aux Sparks), §61.3, §61.4 (Tous, un
    //           onglet par projet, Projets ; ranger depuis la fenêtre) ·
    //           docs/DESIGN_SYSTEM_APP.md SPK-DS-33
    await accueil();
    // La rangée du seed : Tous, les projets par ordre alphabétique, Projets.
    const rangee = await page.$$eval('nav[aria-label="Sections des Sparks"] a',
                                     (l) => l.map((a) => a.textContent.trim()));
    assert.deepEqual(rangee, ['Tous', 'Archives', 'Client Martin', 'Données', 'Projets']);
    // Un Spark, plusieurs projets : deux pastilles sur la même ligne.
    const pastilles = await page.$$eval('tr:has(a[href="#/sparks/postgres-dedie"]) .pastilles-projets .badge',
                                        (l) => l.map((b) => b.textContent.trim()));
    assert.deepEqual(pastilles, ['Client Martin', 'Données']);
    await capturer('spk116-liste-tous', { hauteur: 900 });

    // --- créer, depuis l'onglet Projets --------------------------------------
    await page.click('nav[aria-label="Sections des Sparks"] a:has-text("Projets")');
    await page.waitForSelector('#titre-projets', { timeout: 10000 });
    await page.click('[data-ouvre="projet-creation"]');
    await page.waitForSelector('dialog.modale[open] #projet-nom', { timeout: 5000 });
    // Un nom pris, à la casse près : le refus se lit DANS la modale.
    await page.keyboard.type('client martin');
    await page.click('[data-engage="projet-creation"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    assert.match(await page.innerText('dialog.modale[open] .refus'), /existe déjà/);
    await capturer('spk116-creation-refusee', { hauteur: 900 });
    await page.fill('#projet-nom', 'Essai E2E');
    await page.click('[data-engage="projet-creation"]');
    await page.waitForSelector('.succes:has-text("Essai E2E")', { timeout: 10000 });
    assert.ok(await page.$('nav[aria-label="Sections des Sparks"] a:has-text("Essai E2E")'),
      'le nouveau projet a son onglet');

    // --- ranger deux Sparks, depuis leur fenêtre -----------------------------
    for (const spark of ['boutique', 'site-vitrine']) {
      await ouvrir(spark);
      await page.waitForSelector('#titre-projets-spark', { timeout: 10000 });
      await page.click('[data-ouvre="projets"]');
      await page.waitForSelector('dialog.modale[open] .cases', { timeout: 5000 });
      if (spark === 'boutique') await capturer('spk116-ranger-modale', { hauteur: 900 });
      await page.check('dialog.modale[open] label.case:has-text("Essai E2E") input');
      await page.click('[data-engage="projets"]');
      await page.waitForSelector('#titre-projets-spark ~ p .badge:has-text("Essai E2E")',
                                 { timeout: 10000 });
    }
    await capturer('spk116-section-infos', { hauteur: 1100 });

    // --- l'onglet du projet : la liste de Tous, restreinte -------------------
    await page.click('nav a[href="#/sparks"]');
    await page.waitForSelector('tbody a', { timeout: 15000 });
    await page.click('nav[aria-label="Sections des Sparks"] a:has-text("Essai E2E")');
    await page.waitForSelector('nav[aria-label="Sections des Sparks"] a[aria-current="page"]:has-text("Essai E2E")',
                               { timeout: 10000 });
    await page.waitForSelector('tbody a', { timeout: 15000 });
    const lignes = await page.$$eval('tbody a.lien-spark', (l) => l.map((a) => a.textContent.trim()));
    assert.deepEqual(lignes.sort(), ['boutique', 'site-vitrine']);
    await capturer('spk116-onglet-projet', { hauteur: 700 });
    await capturer('spk116-onglet-projet-mobile', { largeur: 390, hauteur: 1100 });

    // --- renommer, puis supprimer : les Sparks restent tels quels ------------
    const avant = (await pile.lireSparkd('/v1/sparks')).corps.sparks
      .filter((s) => ['boutique', 'site-vitrine'].includes(s.name))
      .map(({ projects, ...reste }) => reste);
    await page.click('nav[aria-label="Sections des Sparks"] a:has-text("Projets")');
    await page.waitForSelector('#titre-projets', { timeout: 10000 });
    const id = (await pile.lireSparkd('/v1/projects')).corps.projects
      .find((p) => p.name === 'Essai E2E').id;
    await page.click(`[data-renomme-projet="${id}"]`);
    await page.waitForSelector('dialog.modale[open] #projet-nom', { timeout: 5000 });
    await page.fill('#projet-nom', 'Essai renommé');
    await page.keyboard.press('Enter');
    await page.waitForSelector('nav[aria-label="Sections des Sparks"] a:has-text("Essai renommé")',
                               { timeout: 10000 });
    // §6.27 : le focus revient au déclencheur du renommage.
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.renommeProjet), id);

    await page.click(`[data-supprime-projet="${id}"]`);
    await page.waitForSelector('.confirmation [data-confirme-suppression-projet]', { timeout: 5000 });
    const confirmation = await page.innerText('.confirmation');
    assert.match(confirmation, /boutique/);
    assert.match(confirmation, /site-vitrine/);
    assert.match(confirmation, /ne sont pas modifiés/);
    await capturer('spk116-suppression-confirmation', { hauteur: 900 });
    await page.click('[data-confirme-suppression-projet]');
    await page.waitForSelector('.succes:has-text("désaffectés")', { timeout: 10000 });
    assert.match(await page.innerText('.succes'), /boutique, site-vitrine/);
    assert.equal(await page.$('nav[aria-label="Sections des Sparks"] a:has-text("Essai renommé")'), null,
      'l’onglet du projet supprimé a disparu');
    await capturer('spk116-suppression-faite', { hauteur: 900 });
    // À 390 px, un rechargement de la page où l'on est : l'onglet courant, le
    // dernier de la rangée, doit être amené dans la partie visible.
    await page.setViewportSize({ width: 390, height: 1200 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-renomme-projet]', { timeout: 15000 });
    const visible = await page.evaluate(() => {
      const rangee = document.querySelector('nav[aria-label="Sections des Sparks"]');
      const courant = rangee.querySelector('[aria-current="page"]').getBoundingClientRect();
      const cadre = rangee.getBoundingClientRect();
      return courant.left >= cadre.left - 1 && courant.right <= cadre.right + 1;
    });
    assert.ok(visible, 'l’onglet courant est dans la partie visible de la rangée');
    await capturer('spk116-gestion-mobile', { largeur: 390, hauteur: 1200 });
    await page.setViewportSize({ width: 1440, height: 1300 });

    const apres = (await pile.lireSparkd('/v1/sparks')).corps.sparks
      .filter((s) => ['boutique', 'site-vitrine'].includes(s.name));
    assert.deepEqual(apres.map(({ projects, ...reste }) => reste), avant,
      'supprimer un projet ne touche aucun Spark (§61.1)');
    assert.ok(apres.every((s) => s.projects.length === 0), 'les deux Sparks sont désaffectés');
    const { corps: journal } = await pile.lireSparkd('/v1/audit?action=project.delete');
    assert.deepEqual(JSON.parse(journal.entries[0].payload).unassigned, ['boutique', 'site-vitrine']);
  });
});

// --- SPK-112 · UNE ROUTE SANS TLS (docs/DAT.md §18.3 quater, §55.9.2) -------
//
// Placés AVANT l'alerte hors bande, et ce n'est pas un hasard : le refus se
// démontre sur « analytics », que le seed protège, et le parcours d'alerte lève
// cette protection — qu'il peut laisser levée s'il s'interrompt
// (docs/JOURNAL.md ; le rapport d’incohérences a été vidé le 2026-11-25).

test('une route proposée EN CLAIR se passe en TLS avant d’être acceptée', async () => {
  await parcours('spk112-proposition-tls', async () => {
    // @verifies docs/BACKLOG.md#SPK-112 · docs/DAT.md §55.9.2 (la case TLS,
    //           pré-cochée d'après la proposition ; la mention et
    //           l'avertissement disent la demande) · docs/DESIGN_SYSTEM_APP.md
    //           SPK-DS-31
    //
    // Le seed a déposé dans « ubuntu-24 » la méprise réelle du 2026-09-23 : une
    // ligne `clair` pour un site public, à côté d'une ligne sans dernier mot.
    await ouvrir('ubuntu-24', 'routes');
    await page.waitForSelector('[data-sugg-ouvrir="routes"]', { timeout: 20000 });
    await page.click('[data-sugg-ouvrir="routes"]');
    await page.waitForSelector('[data-sugg-tls="routes"]', { timeout: 10000 });

    const bloc = '[data-proposition="routes"]';
    // Le bloc porte DEUX avertissements : la bannière qui compte la proposition,
    // puis celui qui compte les routes sans TLS. On lit le second.
    assert.match(await page.innerText(`${bloc} .avertissement:has-text("sans TLS") strong`),
      /1 route\(s\)\s+proposée\(s\) sans TLS/);
    assert.match(await page.innerText(bloc), /docs\.example\.com\. Acceptée/);
    assert.match(await page.innerText('#sugg-tls-note-routes-1'),
      /proposée sans TLS : http:\/\/, sans\s+certificat/);
    // Pré-cochée d'après la proposition : `clair` décochée, le défaut cochée.
    assert.equal(await page.isChecked('[data-sugg-tls="routes"][data-ligne="1"]'), false);
    assert.equal(await page.isChecked('[data-sugg-tls="routes"][data-ligne="2"]'), true);
    await capturer('spk112-proposition-sans-tls', { hauteur: 1100 });
    await capturer('spk112-proposition-sans-tls-mobile', { largeur: 390, hauteur: 1400 });
    const deborde = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(deborde, false, 'la page défile horizontalement à 390 px');

    // Au CLAVIER : on atteint la case par la tabulation depuis la case
    // « Retenir » de la même ligne, et l'Espace la coche.
    await page.focus('[data-sugg-garder="routes"][data-ligne="1"]');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.suggTls), 'routes',
      'la case TLS doit suivre « Retenir » dans l’ordre de tabulation');
    await page.keyboard.press('Space');
    assert.equal(await page.isChecked('[data-sugg-tls="routes"][data-ligne="1"]'), true);
    // Rien ne se repeint : la mention dit ce que la proposition DEMANDE.
    assert.match(await page.innerText('#sugg-tls-note-routes-1'), /proposée sans TLS/);

    await page.click('[data-sugg-appliquer="routes"]');
    await page.waitForFunction(
      () => !document.querySelector('[data-sugg-appliquer]')
            && /Proposition appliquée/.test(document.body.innerText),
      { timeout: 20000 });
    await capturer('spk112-proposition-acceptee', { hauteur: 1100 });

    // EFFET au registre : la case telle qu'elle était cochée, pas le fichier.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    const docs = corps.routes.find((r) => r.domain === 'docs.example.com');
    const statut = corps.routes.find((r) => r.domain === 'statut.example.com');
    assert.equal(docs?.spark_name, 'ubuntu-24');
    assert.equal(Boolean(docs.tls), true, 'la ligne cochée TLS est entrée en clair');
    assert.equal(Boolean(statut?.tls), true);
    // Et la ligne ne porte plus la pastille : l'écran relu le dit.
    assert.doesNotMatch(await page.innerText(ligneRoute('docs.example.com')), /sans TLS/);
    const { corps: apres } = await pile.lireSparkd('/v1/sparks/ubuntu-24/suggestions');
    assert.equal(apres.suggestions.find((x) => x.kind === 'routes').present, false,
      'le fichier `.?` doit être vidé');
  });
});

test('une route sans TLS porte « Activer le TLS », et un Spark protégé le refuse', async () => {
  await parcours('spk112-activer-tls', async () => {
    // @verifies docs/BACKLOG.md#SPK-112 · docs/DAT.md §18.3 quater (la sortie
    //           de la pastille ; la correction du §18.3 ter, port inchangé ;
    //           le refus d'un Spark protégé) · docs/DESIGN_SYSTEM.md §6.8,
    //           §6.24, §14.3 · docs/DESIGN_SYSTEM_APP.md SPK-DS-31
    const { corps: avant } = await pile.lireSparkd('/v1/ingress');
    const ancienne = avant.routes.find((r) => r.domain === 'intranet.example.com');
    assert.equal(Boolean(ancienne?.tls), false, 'le seed doit porter une route en clair');

    await ouvrir('ubuntu-24', 'routes');
    const ligne = ligneRoute('intranet.example.com');
    await page.waitForSelector(`${ligne} [data-active-tls]`, { timeout: 10000 });
    // La ligne porte aussi l'état DNS relevé, dans un autre badge.
    assert.match(await page.innerText(`${ligne} .badge:has-text("sans TLS")`), /sans TLS/);
    // Le défilement est cosmétique : la ligne peut être repeinte (relevé de Caddy) pendant l'attente de stabilité de
    // `scrollIntoViewIfNeeded`, qui jetait « Element is not attached » — rouge en campagne, vert seul (2026-11-25).
    await page.locator(ligne).evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {});
    await capturer('spk112-route-sans-tls', { hauteur: 1000 });
    await capturer('spk112-route-sans-tls-mobile', { largeur: 390, hauteur: 1200 });

    // Le geste, sans confirmation (§6.24) : réparateur, sans paramètre.
    await page.click(`${ligne} [data-active-tls]`);
    await page.waitForFunction(() => {
      const li = document.querySelector('[data-modifie-route="intranet.example.com"]')
        ?.closest('li');
      return li && !li.querySelector('[data-active-tls]') && !/sans TLS/.test(li.innerText);
    }, null, { timeout: 15000 });

    // EFFET : la MÊME route, même port, TLS activé — la correction du §18.3 ter.
    const { corps: apres } = await pile.lireSparkd('/v1/ingress');
    const corrigee = apres.routes.find((r) => r.domain === 'intranet.example.com');
    assert.equal(Boolean(corrigee.tls), true);
    assert.equal(corrigee.id, ancienne.id, 'la route garde son identité');
    assert.equal(corrigee.target_port, 8080, 'le port n’a pas bougé');
    // Le journal porte l'avant et l'après, comme toute correction.
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=20');
    const entree = journal.entries.find((e) => e.action === 'ingress.update'
      && JSON.parse(e.payload ?? '{}').domain === 'intranet.example.com');
    assert.ok(entree, 'aucune entrée ingress.update au journal');
    const charge = JSON.parse(entree.payload);
    assert.equal(charge.tls_avant, false);
    assert.equal(charge.tls, true);
    // §14.3 : le bouton a disparu avec la pastille ; le focus est allé au geste
    // qui le défait, pas sur la page.
    // Le focus est posé une fois la route RELUE, après la repeinture qui a fait
    // disparaître le bouton : on attend cette condition, pas un délai.
    await page.waitForFunction(
      () => document.activeElement?.dataset.modifieRoute === 'intranet.example.com',
      null, { timeout: 5000 });
    await capturer('spk112-tls-active', { hauteur: 1000 });

    // Un Spark PROTÉGÉ refuse, et le refus se lit DANS la section (§35).
    assert.equal((await pile.lireSparkd('/v1/sparks/analytics/protection'))
      .corps.protected, true, 'le seed protège « analytics »');
    await ouvrir('analytics', 'routes');
    const refusee = ligneRoute('analytics.example.com');
    await page.waitForSelector(`${refusee} [data-active-tls]`, { timeout: 10000 });
    await page.click(`${refusee} [data-active-tls]`);
    await page.waitForSelector('section[aria-labelledby="titre-routes"] .refus[role="alert"]',
      { timeout: 10000 });
    assert.match(await page.innerText('section[aria-labelledby="titre-routes"] .refus'),
      /protég/);
    const { corps: fin } = await pile.lireSparkd('/v1/ingress');
    assert.equal(Boolean(fin.routes.find((r) => r.domain === 'analytics.example.com').tls),
      false, 'un refus n’a rien écrit');
    await capturer('spk112-tls-refuse', { hauteur: 1000 });
  });
});

// --- SPK-62 · L'ALERTE HORS BANDE (§47) ------------------------------------

test('l’onglet Alertes se règle, et le REFUS vient du serveur', async () => {
  await parcours('alertes-onglet', async () => {
    // @verifies docs/DAT.md §47.3 (la configuration au registre), §47.3.0 bis
    //           (l'onglet), §47.3.1 (le gabarit refusé à l'enregistrement),
    //           §47.3.3 (le mot de passe à chaque écriture) · §1.5 bis
    //
    // Cette pile démarre avec `SPARKD_NOTIFY_URL` posée : l'onglet doit donc
    // DIRE que ce qui veille vient de l'environnement, et non de lui. C'est le
    // cas qui a coûté le plus cher — régler un écran sans effet et sans le
    // savoir.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.click('.onglets a[href="#/forge/alertes"]');
    await page.waitForSelector('#formulaire-alertes', { timeout: 20000 });

    assert.ok(await page.$('[data-source="environnement"]'),
      'une Forge qui tourne encore sur la variable doit le DIRE');

    // 1. Le premier usage POSE le mot de passe : l'écran l'annonce avant.
    assert.match(await page.textContent('#formulaire-alertes'),
                 /Aucun mot de passe n’est encore fixé/);

    // 2. Un gabarit FAUTIF est refusé à l'ENREGISTREMENT, pas à l'envoi.
    await page.fill('#alerte-mot', 'le-garde');
    await page.fill('#alerte-gabarit', '{"content":"{payload}"}');
    await page.click('#formulaire-alertes button[type="submit"]');
    await page.waitForFunction(
      () => /ne publie pas/.test(document.body.innerText), { timeout: 15000 });
    assert.match(await page.textContent('#formulaire-alertes'), /payload/,
      'le refus NOMME le champ fautif');
    assert.ok(await page.$('#formulaire-alertes'),
      'la saisie reste : un refus n’efface pas ce qu’on vient d’écrire (§1.5 bis)');
    // SPK-136 · DESIGN_SYSTEM.md §12.3 : le refus a la forme d'un refus — il
    // était écrit dans une classe que la feuille de style ne peignait pas.
    assert.ok(await page.$('.refus[role="alert"]'), 'le refus se PEINT comme un refus');
    await capturer('spk136-alertes-refus', { hauteur: 900 });

    // 3. Un gabarit valide passe, et le canal bascule au REGISTRE.
    await page.fill('#alerte-gabarit', '{"content":"{forge} {action} {target_id}"}');
    await page.fill('#alerte-url', canal.baseUrl);
    await page.check('#alerte-actif');
    await page.fill('#alerte-mot', 'le-garde');
    await page.click('#formulaire-alertes button[type="submit"]');
    await page.waitForFunction(
      () => /Configuration enregistrée/.test(document.body.innerText), { timeout: 15000 });
    assert.equal(await page.$('[data-source="environnement"]'), null,
      'une fois posé au registre, l’avertissement DISPARAÎT');

    // 4. Le mot de passe est exigé à CHAQUE écriture — pas de session ouverte.
    await page.fill('#alerte-mot', '');
    await page.uncheck('#alerte-actif');
    await page.click('#formulaire-alertes button[type="submit"]');
    // Le message EXACT du refus. `/refusé/i` trouvait l'aide statique du
    // formulaire (« Un champ inconnu est refusé ici ») et rendait la main AVANT
    // la réponse ; celle-ci repeignait ensuite le formulaire par-dessus la saisie
    // du geste suivant. Mis au jour le 2026-09-24 par SPK-118, qui a déplacé
    // les temps de quelques millisecondes.
    await page.waitForFunction(
      () => /Mot de passe refusé/.test(document.body.innerText), { timeout: 15000 });
    const { corps } = await pile.lireSparkd('/v1/notify/channels');
    assert.equal(corps.webhook.enabled, true,
      'un refus laisse la configuration EXACTEMENT où elle était');

    // 5. L'adresse ne s'affiche NULLE PART, et son hôte suffit à la reconnaître.
    const vu = await page.textContent('#formulaire-alertes');
    assert.ok(!vu.includes(canal.baseUrl),
      'qui détient l’adresse peut écrire à votre place : elle ne se montre pas');
    assert.match(await page.textContent('body'), /127\.0\.0\.1:/,
      'son hôte, lui, se lit — assez pour reconnaître le canal');

    // ON REMET CE QU'ON A TROUVÉ (§29.2). Ce parcours a posé un gabarit au
    // registre ; le suivant éprouve le corps par défaut du §47.4 et ne le
    // reconnaîtrait plus. Un parcours qui laisse une trace rend le verdict des
    // suivants dépendant de l'ordre — le défaut corrigé trois fois déjà.
    // Le refus de l'étape 4 a gardé la case DÉCOCHÉE (SPK-140) : sans la recocher, ce parcours
    // laissait le canal désactivé, et le suivant ne recevait plus aucune alerte.
    await page.fill('#alerte-gabarit', '');
    await page.check('#alerte-actif');
    await page.fill('#alerte-mot', 'le-garde');
    await page.click('#formulaire-alertes button[type="submit"]');
    await page.waitForFunction(
      () => /Configuration enregistrée/.test(document.body.innerText), { timeout: 15000 });
  });
});


// --- SPK-62 · §47.3.2 : le canal COURRIEL, de bout en bout ------------------------------------

test('le canal courriel : réglé depuis l’onglet, un geste réel produit un courriel, le couper le dit', async () => {
  await parcours('alertes-courriel', async () => {
    // @verifies docs/BACKLOG.md#SPK-62 · docs/DAT.md §47.3.2 (le canal SMTP), §47.3.2 bis (deux
    //           témoins indépendants), §47.3.2 ter (couper un canal le dit, par lui), §47.3.3 (le
    //           mot de passe à chaque écriture) · docs/DESIGN_SYSTEM_APP.md SPK-DS-52
    //
    // Le destinataire est un VRAI serveur SMTP (`smtp-doublon.mjs`) ; l'autre canal est le webhook
    // de la pile. On les règle TOUS DEUX par l'écran, pour connaître l'état de départ.
    smtp.oublier();
    canal.oublier();
    await accueil();
    // --- une lecture LENTE de la Forge ne doit pas effacer ce qu'on tape dans l'onglet Alertes ----------
    // Sur une vraie Forge, le chargement de l'écran Forge prend plusieurs secondes ; il arrivait par-dessus
    // l'onglet Alertes et repeignait le formulaire (vu le 2026-11-18 sur spark-010). On retarde donc la
    // lecture, on passe à l'onglet Alertes, on tape, et on laisse la réponse tardive arriver.
    await page.route(/\/api\/v1\/forge\?server/, async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.click('nav a[href="#/forge"]');
    await page.click('.onglets a[href="#/forge/alertes"]');
    await page.waitForSelector('#formulaire-smtp', { timeout: 20000 });
    await page.fill('#smtp-hote', 'tape-avant-la-reponse.exemple.fr');
    await page.waitForTimeout(3500);
    assert.equal(await page.inputValue('#smtp-hote'), 'tape-avant-la-reponse.exemple.fr',
      'une réponse tardive d\'un autre écran n\'efface pas la saisie');
    await page.unroute(/\/api\/v1\/forge\?server/);

    // --- le webhook d'abord : l'état de départ est CONNU (même adresse que la pile) --------------
    await page.fill('#alerte-url', canal.baseUrl);
    await page.check('#alerte-actif');
    await page.fill('#alerte-mot', 'le-garde');
    await page.click('#formulaire-alertes button[type="submit"]');
    await page.waitForFunction(
      () => /Configuration enregistrée/.test(document.querySelector('#formulaire-alertes')?.innerText ?? ''),
      null, { timeout: 15000 });

    // --- le courriel, AU CLAVIER : on tape, on passe au champ suivant par Tab -------------------------
    await page.fill('#smtp-hote', '');
    await page.focus('#smtp-hote');
    await page.keyboard.type('127.0.0.1');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'smtp-port', 'Tab mène au port');
    await page.keyboard.type(String(smtp.port));
    await page.selectOption('#smtp-tls', 'none');
    await page.fill('#smtp-de', 'forge@exemple.fr');
    await page.fill('#smtp-a', 'admin@exemple.fr, astreinte@exemple.fr');

    // 1. Un compte avec « Aucun » chiffrement : le serveur REFUSE, mot pour mot, dans SON formulaire.
    await page.fill('#smtp-compte', 'alerte');
    await page.fill('#smtp-secret', 'un-mot-de-passe');
    await page.check('#smtp-actif');
    await page.fill('#smtp-mot', 'le-garde');
    await page.click('#formulaire-smtp button[type="submit"]');
    await page.waitForSelector('#formulaire-smtp .refus[role="alert"]', { timeout: 15000 });
    assert.match(await page.textContent('#formulaire-smtp .refus'), /Un mot de passe ne part pas en clair/);
    assert.equal(await page.inputValue('#smtp-hote'), '127.0.0.1', 'un refus garde la saisie');
    assert.equal(await page.inputValue('#smtp-secret'), '', 'le mot de passe du compte n’est jamais réécrit');
    assert.equal(await page.inputValue('#smtp-mot'), '', 'ni celui du garde');
    assert.equal(await page.locator('#formulaire-alertes .refus').count(), 0,
      'le refus du courriel ne s’affiche pas dans le formulaire du webhook');
    await capturer('spk62-smtp-refus', { hauteur: 1500 });
    assert.equal((await pile.lireSparkd('/v1/notify/channels')).corps.smtp.enabled, false,
      'un refus laisse la configuration où elle était');

    // 2. Sans compte, c'est valide. La soumission se fait AU CLAVIER : Entrée dans le champ du garde.
    await page.fill('#smtp-compte', '');
    await page.fill('#smtp-mot', 'le-garde');
    await page.focus('#smtp-mot');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => /canal courriel enregistrée/.test(document.querySelector('#formulaire-smtp')?.innerText ?? ''),
      null, { timeout: 15000 });
    assert.equal(await page.getAttribute('#formulaire-smtp [data-etat-canal]', 'data-etat-canal'), 'actif');
    const vu = (await pile.lireSparkd('/v1/notify/channels')).corps;
    assert.equal(vu.smtp.enabled, true);
    assert.equal(vu.smtp.password_set, false, 'vider le compte n’a rien gardé');
    assert.equal(vu.live_smtp.configured, true);
    await capturer('spk62-smtp-actif', { hauteur: 1500 });
    await capturer('spk62-smtp-actif-mobile', { largeur: 390, hauteur: 2600 });

    // --- un geste RÉEL : lever la protection d'« analytics » ------------------------------------------
    smtp.oublier();
    canal.oublier();
    await ouvrir('analytics');
    await page.waitForSelector('#titre-protection', { timeout: 10000 });
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', MOT_DE_PASSE);
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(() => document.body.innerText.includes('Désarmée'), { timeout: 15000 });

    const courriels = await smtp.attendre(1);
    assert.equal(courriels.length, 1, 'un courriel pour la levée de protection');
    const courriel = courriels[0];
    assert.equal(courriel.de, 'forge@exemple.fr');
    assert.deepEqual(courriel.a.sort(), ['admin@exemple.fr', 'astreinte@exemple.fr']);
    assert.match(courriel.brut, /Subject: .*spark\.unprotect/);
    const texte = smtp.texte(courriel);
    assert.match(texte, /action : spark\.unprotect/);
    assert.match(texte, /actor : console\/local/);
    assert.match(texte, /target_type : spark/);
    assert.match(texte, /message : Protection levée sur « analytics »/, 'le message NOMME l’objet');
    assert.ok(!courriel.brut.includes(MOT_DE_PASSE) && !texte.includes(MOT_DE_PASSE),
      'le mot de passe de protection ne sort PAS par le courriel (§47.4)');
    assert.ok(!/payload/i.test(courriel.brut), 'le payload n’est pas envoyé');
    // L'AUTRE témoin a reçu le même geste, de son côté.
    const recusWebhook = await canal.attendre(1);
    assert.ok(recusWebhook.some((r) => r.action === 'spark.unprotect'), 'le webhook a reçu le même geste');

    // L'écran de la Forge nomme les DEUX canaux : un agrégat qui dirait « tout est parti » mentirait.
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-notify', { timeout: 10000 });
    await page.waitForFunction(
      () => /Courriel \(SMTP\)/.test(document.querySelector('#titre-notify')?.closest('section')?.innerText ?? ''),
      null, { timeout: 15000 });
    const detail = await page.innerText('#titre-notify ~ ul');
    assert.match(detail, /Webhook — veille/);
    assert.match(detail, /Courriel \(SMTP\) — veille · envoyées 1/);
    await page.evaluate(() => document.querySelector('#titre-notify')?.closest('section')?.scrollIntoView({ block: 'start' }));
    await capturer('spk62-smtp-forge-detail', { hauteur: 700 });

    // On REMET la protection (§29.2).
    await ouvrir('analytics');
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', MOT_DE_PASSE);
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(() => document.body.innerText.includes('Armée'), { timeout: 15000 });

    // --- couper le courriel LE DIT, par lui — et l'autre canal sait qu'il reste seul ------------------
    smtp.oublier();
    canal.oublier();
    await page.click('nav a[href="#/forge"]');
    await page.click('.onglets a[href="#/forge/alertes"]');
    await page.waitForSelector('#formulaire-smtp', { timeout: 20000 });
    await page.uncheck('#smtp-actif');
    await page.fill('#smtp-mot', 'le-garde');
    await page.click('#formulaire-smtp button[type="submit"]');
    await page.waitForFunction(
      () => /canal courriel enregistrée/.test(document.querySelector('#formulaire-smtp')?.innerText ?? ''),
      null, { timeout: 15000 });
    const avis = await smtp.attendre(1);
    assert.equal(avis.length, 1, 'le canal qu’on coupe dit qu’il se tait, PAR LUI');
    assert.match(smtp.texte(avis[0]), /canal courriel \(SMTP\) est DÉSACTIVÉ/);
    const avisWebhook = await canal.attendre(1);
    assert.ok(avisWebhook.some((r) => /continue de veiller/.test(r.message ?? '')),
      'le webhook apprend qu’il reste seul');
    assert.equal(await page.getAttribute('#formulaire-smtp [data-etat-canal]', 'data-etat-canal'), 'desactive');
    await capturer('spk62-smtp-desactive', { hauteur: 1500 });

    // --- le refus du garde, par la requête DIRECTE (CLAUDE.md §10) : rien ne change ------------------
    const direct = await pile.ecrireSparkd('/v1/notify/channels', { password: 'FAUX', smtp_enabled: 1 }, 'PUT');
    assert.equal(direct.status, 403);
    assert.equal((await pile.lireSparkd('/v1/notify/channels')).corps.smtp.enabled, false);
  });
});

// --- SPK-40 · LA CHAÎNE DE SIGNATURE, DE BOUT EN BOUT (§36.10.9) -----------

test('un geste signé traverse la chaîne : la console signe, la Forge vérifie, le journal le porte', async () => {
  await parcours('signature-chaine', async () => {
    // Ce que ce parcours ajoute aux preuves unitaires : la JONCTION. Les deux
    // moitiés étaient prouvées séparément — la console produit une signature,
    // la Forge sait en vérifier une —, mais rien ne montrait qu'elles se
    // parlent. Ici la clé est réelle, `ssh-keygen` est réel des deux côtés, et
    // le geste part d'un clic.
    await ouvrir('crm-production');
    await page.click('[data-commande="stop"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="start"]') !== null,
      { timeout: 15000 });

    // Ce que la FORGE a retenu (§29.3 : on lit pour constater, jamais pour agir).
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.stop&limit=10');
    const geste = corps.entries[0];
    assert.ok(geste, 'l’arrêt a laissé une trace');
    assert.equal(geste.actor, 'console/local',
      'la signature a été vérifiée contre l’identité que le journal inscrit');
    assert.equal(geste.signed, true,
      'la Forge a VÉRIFIÉ cette signature : sans quoi elle aurait refusé en 422');

    // …et l'exploitant le lit à l'écran, par la navigation (§36.10.9).
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/journal"]');
    await page.waitForSelector('#titre-journal-forge', { timeout: 10000 });

    const colonnes = await page.$$eval('thead th', (l) => l.map((c) => c.textContent.trim()));
    assert.ok(colonnes.includes('Signature'),
      'la colonne existe : une cellule sans en-tête laisserait deviner');

    const lignes = await page.$$eval('tbody tr', (l) => l.map((r) => ({
      action: r.children[2]?.textContent.trim(),
      auteur: r.children[3]?.textContent.trim(),
      signature: r.children[4]?.textContent.trim(),
    })));

    const arret = lignes.find((r) => r.action === 'spark.stop');
    assert.ok(arret, 'l’arrêt figure au journal');
    assert.equal(arret.signature, 'signée');

    // Les TROIS situations du §36.10.9 se lisent sur le même écran, et ne se
    // confondent pas — c'est là tout l'intérêt de les nommer.
    const automatique = lignes.find((r) => r.auteur === 'automatique');
    assert.ok(automatique, 'le seed produit des événements du runtime');
    assert.equal(automatique.signature, 'sans objet',
      'personne n’a demandé cet événement : il n’y a rien à signer');

    const nue = lignes.find((r) => r.auteur !== 'automatique' && r.signature === 'non signée');
    assert.ok(nue, 'le seed produit des gestes arrivés sans signature');

    // La page ne prétend plus que rien n’est signé : c’était vrai avant SPK-40.
    const texte = await page.innerText('body');
    assert.ok(!texte.includes('Aucune entrée n’est signée'));

    // On remet la pile dans l'état du seed.
    await ouvrir('crm-production');
    await page.click('[data-commande="start"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="stop"]') !== null,
      { timeout: 15000 });
  });
});

test('un geste que la console n’a PAS pu signer part quand même, et l’écran le DIT', async () => {
  await parcours('signature-echec', async () => {
    // §36.10.1 : refuser d'agir faute de signature ferait de ce mécanisme un
    // contrôle d'accès. §36.10.8 : l'échec est dit, jamais tu. Les deux se
    // vérifient d'un seul geste.
    await accueil();
    assert.equal(await page.$('.entete__signature .avertissement'), null,
      'rien n’est dit tant que rien n’a échoué');

    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });
    await page.click('[data-action="relever"]');

    await page.waitForSelector('.entete__signature .avertissement', { timeout: 15000 });
    const dit = await page.innerText('.entete__signature .avertissement');
    assert.match(dit, /Geste non signé/);
    assert.match(dit, /a bien eu lieu/, 'le geste a eu lieu : ne pas le refaire');
    assert.match(dit, /ssh-add/, 'l’avertissement dit quoi FAIRE');
    // §14.7 : le message d'OpenSSH nomme un fichier qu'on n'a pas demandé, et
    // le jeton technique n'atteint pas l'écran.
    assert.ok(!/No such file/.test(dit));
    assert.ok(!/agent_muet/.test(dit));

    // §25.1 : le rouge est réservé au REFUS du serveur. Ici la Forge a accepté.
    const classes = await page.getAttribute('.entete__signature .avertissement', 'class');
    assert.ok(!classes.includes('refus'));
    assert.ok(!classes.includes('danger'));
    // §9.7 : le changement est annoncé, sans être une erreur.
    assert.equal(await page.getAttribute('.entete__signature .avertissement', 'role'),
                 'status');

    // Le relevé a bien EU LIEU malgré l'absence de signature.
    const { corps } = await pile.lireSparkd('/v1/audit?action=host.sync&limit=5');
    assert.ok(corps.entries.length > 0, 'le geste est passé, non signé');

    // …et l'avertissement s'EFFACE de lui-même dès qu'un geste repart signé :
    // un avertissement qui survivrait à sa cause mentirait dans l'autre sens.
    await page.click('nav a[href="#/sparks"]');
    await page.waitForSelector('tbody a', { timeout: 10000 });
    await page.click('tbody a:has-text("crm-production")');
    await page.waitForSelector('.entete-entite', { timeout: 10000 });
    assert.ok(await page.$('.entete__signature .avertissement'),
      'changer d’écran n’efface pas la cause, donc n’efface pas l’avertissement');

    await page.click('[data-commande="stop"]');
    await page.waitForFunction(
      () => document.querySelector('.entete__signature .avertissement') === null,
      { timeout: 15000 });

    await page.click('[data-commande="start"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="stop"]') !== null,
      { timeout: 15000 });
  });
});

// --- SPK-37 · QUI A AGI (§21.6, §36.4) --------------------------------------

test('le journal distingue un geste de la console d’un événement du serveur', async () => {
  await parcours('journal-acteur', async () => {
    // Un geste RÉEL depuis l'écran, qui produit les deux classes d'un coup : la
    // demande est humaine, la conclusion appartient à la machine.
    await ouvrir('crm-production', 'instantanes');
    await page.focus('[data-ouvre="snapshot"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #instantane-nom');
    await page.fill('#instantane-nom', 'trace-acteur');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]'), { timeout: 10000 });

    // Ce que le RUNTIME a écrit (§29.3 : on lit pour constater).
    const { corps } = await pile.lireSparkd('/v1/audit?limit=200');
    const geste = corps.entries.find(
      (e) => e.action === 'snapshot.create' && e.message.includes('trace-acteur'));
    assert.ok(geste, 'le geste a bien laissé une trace');
    assert.equal(geste.actor_class, 'human', 'prendre un instantané est un geste HUMAIN');
    assert.match(geste.actor, /^console\//,
      'l’identité déclarée par la console remplace « responsable »');
    assert.notEqual(geste.actor, 'responsable');
    assert.ok(corps.entries.some((e) => e.actor_class === 'runtime'),
      'le runtime écrit aussi, et se déclare comme tel');

    // Et l'ÉCRAN ne confond pas les deux classes : le journal du Spark porte
    // l'auteur de chaque ligne, sans jamais parler de signature.
    await page.click('.onglet[href$="/journal"]');
    await page.waitForSelector('#titre-journal', { timeout: 10000 });
    const journal = await page.textContent('#titre-journal ~ .liste-evenements');
    assert.match(journal, /automatique/, 'un événement du serveur se dit tel quel');
    assert.ok(!/signé/.test(journal), 'rien ne doit laisser croire à une signature');

    // Ce parcours REND l'état qu'il a trouvé : la pile est partagée, et un
    // instantané plus récent changerait la fixture du refus de restauration.
    await page.click('.onglet[href$="/instantanes"]');
    await page.waitForSelector('[data-supprime-instantane="trace-acteur"]', { timeout: 10000 });
    await page.click('[data-supprime-instantane="trace-acteur"]');
    await page.click('[data-confirme-suppression="trace-acteur"]');
    await page.waitForFunction(
      () => !document.querySelector('[data-supprime-instantane="trace-acteur"]'),
      { timeout: 10000 });
  });
});

// --- SPK-34 · LES SPARKS PROTÉGÉS (§35) -------------------------------------

/** Le mot de passe du seed. Ce n'est PAS un secret : la protection est un
 *  garde-fou, pas un contrôle d'accès (§35.1), et le manuel M8 le publie. */
const MOT_DE_PASSE = 'protege-moi';

test('armer, échouer à modifier, lever, modifier, réarmer — au clavier', async () => {
  await parcours('protection', async () => {
    // « boutique » est libre dans le seed : on l'arme nous-mêmes, depuis l'écran.
    await ouvrir('boutique');
    await page.waitForSelector('#titre-protection', { timeout: 10000 });

    // AVANT : la barre propose des commandes.
    assert.ok(await page.$('[data-commande]'), 'un Spark libre porte ses commandes');

    // ARMER, au clavier depuis le déclencheur de la section.
    await page.focus('[data-ouvre="protection"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', MOT_DE_PASSE);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => document.body.innerText.includes('Armée'), { timeout: 10000 });

    // ÉCHOUER À MODIFIER : plus aucune commande n'est offerte, et la cause est
    // NOMMÉE — c'est la protection, pas l'état (§24.1).
    assert.equal(await page.$('[data-commande]'), null,
      'un Spark protégé n’offre aucune commande');
    assert.match(await page.textContent('.entete-entite'), /protégé/);

    // …et une écriture encore ATTEIGNABLE à l'écran est refusée par le SERVEUR.
    // C'est le sens du §35.1 : la protection est appliquée côté runtime, pas
    // par l'interface. Le refus arrive DANS la modale, sans effacer la saisie.
    await page.click('.onglet[href$="/routes"]');
    await page.waitForSelector('[data-ouvre="route"]', { timeout: 10000 });
    await page.click('[data-ouvre="route"]');
    await page.waitForSelector('dialog.modale[open] #route-domaine');
    await page.fill('#route-domaine', 'refuse.example.test');
    await page.fill('#route-port', '8080');
    await page.click('dialog.modale[open] [data-engage="route"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    assert.match(await page.textContent('dialog.modale[open] .refus'), /protégé/);
    assert.equal(await page.inputValue('#route-domaine'), 'refuse.example.test',
      'un refus n’efface pas la saisie (§25.2)');
    await page.keyboard.press('Escape');

    // La route n'a REELLEMENT pas été créée côté serveur.
    const routes = await pile.lireSparkd('/v1/ingress');
    assert.ok(!JSON.stringify(routes.corps).includes('refuse.example.test'));
    await page.click('.onglet[href$="/sparks/boutique"], .onglet:text-is("Infos")');
    await page.waitForSelector('#titre-protection', { timeout: 10000 });

    // Le badge suit le Spark JUSQUE DANS LA LISTE (§35.4).
    await page.click('a[href="#/sparks"]');
    await page.waitForSelector('tbody a');
    const ligne = await page.textContent('tbody tr:has(a:text-is("boutique"))');
    assert.match(ligne, /protégé/, 'l’état est visible partout où le Spark est listé');

    // LEVER, puis MODIFIER.
    await ouvrir('boutique');
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', MOT_DE_PASSE);
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Désarmée'), { timeout: 10000 });
    assert.ok(await page.$('[data-commande]'), 'les commandes reviennent');

    // RÉARMER avec un AUTRE mot de passe : le produit ne retient pas l'ancien.
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', 'un-autre-secret');
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Armée'), { timeout: 10000 });

    // L'ancien mot de passe ne lève plus rien, et l'échec se lit dans la modale.
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', MOT_DE_PASSE);
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    await page.keyboard.press('Escape');
    assert.equal((await pile.lireSparkd('/v1/sparks/boutique/protection'))
                 .corps.protected, true, 'un échec ne désarme rien');

    // Ce parcours REND l'état qu'il a trouvé. Les parcours partagent une pile ;
    // laisser « boutique » armé ferait échouer ceux qui le pilotent ensuite —
    // mesuré, et c'est la bonne défaillance : la protection mord vraiment.
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', 'un-autre-secret');
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Désarmée'), { timeout: 10000 });
  });
});

// --- SPK-74 · l'identité que le Spark PRÉSENTE (docs/DAT.md §17.5) ----------

test('l’identité se crée d’un bouton, et sa clé publique se copie au presse-papier', async () => {
  await parcours('identite-creation', async () => {
    // §29.3 : on y va à la souris, jamais par une URL profonde.
    await ouvrir('crm-production', 'cles');
    await page.waitForSelector('#titre-cles', { timeout: 10000 });

    // D'ABORD absente, et l'écran le dit sans le confondre avec « illisible ».
    await page.waitForSelector('[data-identite-creer]', { timeout: 20000 });
    const avant = await page.textContent('section.identite');
    assert.match(avant, /Aucune identité/);
    assert.ok(!/illisible/.test(avant), '« absente » n’est pas « illisible » (§14.6)');

    await page.click('[data-identite-creer]');
    await page.waitForSelector('.bloc-cle', { timeout: 20000 });

    const cle = (await page.textContent('.bloc-cle')).trim();
    assert.match(cle, /^ssh-ed25519 /, 'la clé publique est affichée en entier');
    // SPK-167 · §17.6 : un Spark qui n'est PAS rootless garde `root`. Le
    // correctif ne doit rien changer pour lui.
    assert.equal(
      (await page.textContent('section.identite .def:has(dt:text-is("Dans la cellule")) dd')).trim(),
      '/root/.ssh/id_ed25519', 'hors rootless, l’identité reste celle de root');
    assert.ok(!/PRIVATE KEY/i.test(await page.content()),
      'la clé privée n’atteint JAMAIS l’écran (§17.2)');

    // L'EFFET est constaté sur `sparkd`, jamais supposé depuis l'écran.
    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production/identity');
    assert.equal(corps.state, 'presente');
    assert.equal(corps.public_key, cle, 'l’écran montre ce que la CELLULE porte');
    assert.match(corps.comment, /^spark:crm-production$/);

    // La copie au presse-papier, par le bouton, et vérifiée dans le presse-papier.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('[data-identite-copie]');
    await page.waitForFunction(
      () => document.body.innerText.includes('copiée dans le presse-papier'),
      { timeout: 10000 });
    const colle = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(colle, cle, 'c’est bien la clé publique qui est dans le presse-papier');
  });
});

test('remplacer une identité exige la FRAPPE DU NOM, et change réellement la clé', async () => {
  await parcours('identite-remplacement', async () => {
    await ouvrir('crm-production', 'cles');
    await page.waitForSelector('.bloc-cle', { timeout: 20000 });
    const avant = (await page.textContent('.bloc-cle')).trim();

    await page.click('[data-identite-remplacer]');
    await page.waitForSelector('[data-frappe-identite]', { timeout: 10000 });

    // §9.9 : le bouton est PRÉSENT et désactivé, pas absent — et l'écran dit ce
    // qui casse avant le geste.
    assert.equal(await page.isDisabled('[data-identite-remplace]'), true);
    const consequence = await page.textContent('.confirmation__consequence');
    assert.match(consequence, /cesse d’être valide/);

    // Un nom approchant ne suffit pas : la comparaison est EXACTE.
    await page.fill('[data-frappe-identite]', 'crm-production ');
    assert.equal(await page.isDisabled('[data-identite-remplace]'), true);

    await page.fill('[data-frappe-identite]', 'crm-production');
    await page.waitForFunction(
      () => !document.querySelector('[data-identite-remplace]').disabled,
      { timeout: 10000 });
    await page.click('[data-identite-remplace]');

    await page.waitForFunction(
      (ancienne) => {
        const bloc = document.querySelector('.bloc-cle');
        return bloc && bloc.textContent.trim() !== ancienne;
      }, avant, { timeout: 20000 });

    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production/identity');
    assert.notEqual(corps.public_key, avant, 'la cellule porte une NOUVELLE clé');
    assert.equal(corps.public_key, (await page.textContent('.bloc-cle')).trim());
  });
});

test('un Spark ARRÊTÉ dit son identité illisible, et n’offre pas d’en créer une', async () => {
  await parcours('identite-spark-arrete', async () => {
    // « boutique » est arrêté par le seed. §14.6 : « illisible » n'est pas
    // « aucune » — le geste attendu est de démarrer, pas de créer une seconde
    // identité, ce qui invaliderait la clé déjà posée chez le tiers.
    await ouvrir('boutique', 'cles');
    await page.waitForSelector('#titre-cles', { timeout: 10000 });
    await page.waitForFunction(
      () => document.body.innerText.includes('illisible'), { timeout: 20000 });

    const section = await page.textContent('section.identite');
    assert.ok(!/Aucune identité/.test(section),
      '« illisible » ne doit jamais se lire « aucune » (§14.6)');
    assert.equal(await page.locator('[data-identite-creer]').count(), 0,
      'un Spark arrêté ne propose pas de créer une identité');
  });
});

// --- SPK-30 · LA MARGE DE MÉTADONNÉES (§8.8) --------------------------------

test("l’écart entre les tailles vendues et l’alloué du disque est EXPLIQUÉ", async () => {
  await parcours('marge-metadonnees', async () => {
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });

    // Ce que l'exploitant lit à l'écran, sans avoir à ouvrir le code.
    const pools = await page.textContent('#titre-pools ~ .pools, .pools');
    assert.match(pools, /de métadonnées par Spark/,
      'l’écart doit être nommé là où il se constate');
    assert.match(pools, /SPARKD_STORAGE_METADATA_MARGIN/,
      '§27.3 : chaque terme nomme la vanne qui le commande');

    // …ET l'effet backend est réel (CLAUDE.md §15) : l'alloué publié vaut la
    // somme des tailles VENDUES plus une marge par Spark. Le registre, lui, ne
    // stocke que la taille vendue (§8.8.2 règle 1).
    const { corps } = await pile.lireSparkd('/v1/forge');
    const { corps: liste } = await pile.lireSparkd('/v1/sparks');
    const vendu = liste.sparks.reduce((total, s) => total + s.storage_bytes, 0);
    const marge = corps.reserves.storage_metadata_margin_bytes;
    assert.ok(marge > 0, 'le défaut du produit pose une marge');
    assert.equal(corps.reserves.storage_metadata_total_bytes,
                 marge * liste.sparks.length);
    assert.equal(corps.pools.storage.allocated,
                 vendu + marge * liste.sparks.length);
  });
});

// --- LES QUATRE REFUS DU PRODUIT (§29.4) ------------------------------------

test('REFUS 1 · capacité insuffisante, et le bouton n’est jamais désactivé avant', async () => {
  await parcours('refus-capacite', async () => {
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });

    await page.fill('#name', 'demande-enorme');
    // SPK-59 : la mémoire se règle au curseur. On le pousse à sa borne haute au
    // clavier — la capacité TOTALE de la Forge —, ce qui dépasse forcément le
    // disponible dès qu'un Spark existe. Un curseur borné sur le disponible
    // rendrait ce refus inatteignable, et cette preuve sans objet.
    await auMaximum('#memory_gib');
    const demande = Number(await page.inputValue('#memory_gib'));
    const { corps: forge } = await pile.lireSparkd('/v1/forge');
    assert.ok(demande * 1024 ** 3 > forge.pools.memory.available,
      'le curseur doit laisser demander plus que ce qui reste libre');
    // §25.1 : l'estimation locale ne désactive JAMAIS la soumission.
    assert.equal(await page.isDisabled('button[type="submit"]'), false,
      'le refus doit venir du serveur, pas d’un contrôle local');

    await page.click('button[type="submit"]');
    await page.waitForSelector('.refus', { timeout: 10000 });
    const refus = await page.textContent('.refus');
    assert.match(refus, /Le serveur a refusé/);
    assert.match(refus, /mémoire/, 'la ressource manquante est nommée en français');
    assert.match(refus, /Gio/, 'la quantité est formatée, pas rendue en octets bruts');

    // La saisie survit (§25.2).
    assert.equal(await page.inputValue('#name'), 'demande-enorme');

    // Effet backend : le Spark refusé n'existe PAS.
    const { status } = await pile.lireSparkd('/v1/sparks/demande-enorme');
    assert.equal(status, 404, 'un refus ne doit laisser aucune ligne derrière lui');
  });
});

test('REFUS 2 · une commande impossible dans l’état n’est pas offerte', async () => {
  await parcours('refus-commande', async () => {
    // `boutique` est arrêté : « Arrêter » ne doit pas exister — §24.1, une
    // commande absente n'est pas rendue désactivée, elle n'est pas rendue.
    await ouvrir('boutique');
    assert.ok(await page.$('[data-commande="start"]'), '« Démarrer » attendu');
    assert.equal(await page.$('[data-commande="stop"]'), null,
      'un bouton mort vaut moins que pas de bouton (§1.4 du design system)');

    // Le runtime publie cette liste : l'écran ne la déduit pas.
    const { corps } = await pile.lireSparkd('/v1/sparks/boutique');
    assert.ok(corps.allowed_commands.includes('start'));
    assert.ok(!corps.allowed_commands.includes('stop'));
  });
});

test('REFUS 3 · restaurer un instantané ancien est refusé, et nomme ce qui bloque', async () => {
  await parcours('refus-restauration', async () => {
    await ouvrir('crm-production', 'instantanes');
    await page.waitForSelector('#titre-instantanes');

    // Avant toute tentative, aucun moyen d'accepter la perte n'existe (§26.5).
    assert.equal(await page.$('[data-accepte-perte]'), null);

    // L'état d'AVANT le refus, lu tel qu'il est : depuis SPK-182 le seed porte aussi cinq instantanés `SLA_…`, et attendre
    // « seulement les deux manuels » rendait ce parcours rouge sans que le refus ait rien supprimé.
    const avantRefus = (await pile.lireSparkd('/v1/sparks/crm-production/snapshots')).corps.snapshots.map((s) => s.incus_name);
    assert.ok(avantRefus.includes('avant-deploiement') && avantRefus.includes('apres-migration'));
    await page.click('[data-restaure="avant-deploiement"]');
    await page.waitForSelector('[data-confirme-restauration]');
    await page.click('[data-confirme-restauration]');
    await page.waitForSelector('[data-accepte-perte]', { timeout: 10000 });

    const refus = await page.textContent('.refus');
    assert.match(refus, /apres-migration/, 'l’instantané bloquant est nommé');
    assert.match(refus, /avant-deploiement/, 'la cible de la restauration est nommée');

    // Effet backend : rien n'a été détruit puisque le refus tient.
    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production/snapshots');
    assert.deepEqual(corps.snapshots.map((s) => s.incus_name), avantRefus,
                     'un refus ne doit rien avoir supprimé');
  });
});

test('REFUS 4 · un domaine déjà pris est refusé par la base, pas par l’interface', async () => {
  await parcours('refus-domaine', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');
    await page.click('[data-ouvre="route"]');
    await page.waitForSelector('#route-domaine');

    // `crm.example.com` appartient déjà au CRM, dans le seed.
    await page.fill('#route-domaine', 'crm.example.com');
    await page.fill('#route-port', '8080');
    // L'interface ne s'y oppose PAS : elle laisse partir la demande (§26.3).
    assert.equal(await page.isDisabled('button[type="submit"]'), false);
    await page.click('button[type="submit"]');

    await page.waitForSelector('.refus', { timeout: 10000 });
    const refus = await page.textContent('.refus');
    assert.ok(refus.length > 0, 'le refus du serveur doit être montré');

    // Effet backend : la route appartient toujours au CRM.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    const route = corps.routes.find((r) => r.domain === 'crm.example.com');
    assert.equal(route.spark_name, 'crm-production',
      'un refus ne doit pas avoir déplacé la route');
  });
});

// --- UN GESTE QUI RÉUSSIT, DE BOUT EN BOUT ----------------------------------

test('prendre un instantané au clavier le crée réellement côté sparkd', async () => {
  await parcours('instantane', async () => {
    await ouvrir('postgres-dedie', 'instantanes');
    await page.waitForSelector('#titre-instantanes');

    const avant = (await pile.lireSparkd('/v1/sparks/postgres-dedie/snapshots'))
      .corps.snapshots.length;

    // Au CLAVIER : on met le focus sur le déclencheur et on active par Entrée.
    await page.focus('[data-ouvre="snapshot"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#instantane-nom');
    await page.fill('#instantane-nom', 'avant-bascule');
    await page.keyboard.press('Enter');

    // La saisie aboutie referme la modale (§6.27). La condition portait sur
    // `.formulaire-panneau`, la classe du formulaire dans le flux : plus aucun
    // composant ne l'émet depuis que la modale est livrée, donc elle était vraie
    // d'avance et ne prouvait plus rien.
    await page.waitForFunction(
      () => !document.querySelector('dialog.modale[open]')
            && document.querySelector('#titre-instantanes'),
      { timeout: 10000 });

    // Visible à l'écran…
    assert.match(await page.textContent('#titre-instantanes ~ .liste-administrable, .liste-administrable'),
                 /avant-bascule/);
    // …ET réellement créé côté serveur (CLAUDE.md §15).
    const { corps } = await pile.lireSparkd('/v1/sparks/postgres-dedie/snapshots');
    assert.equal(corps.snapshots.length, avant + 1);
    assert.ok(corps.snapshots.some((s) => s.incus_name === 'avant-bascule'));
  });
});

test('arrêter un Spark le fait réellement passer à l’arrêt', async () => {
  await parcours('arreter', async () => {
    await ouvrir('crm-production');
    await page.click('[data-commande="stop"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="start"]') !== null,
      { timeout: 15000 });

    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production');
    assert.equal(corps.state, 'stopped');
    assert.ok(corps.allowed_commands.includes('start'));

    // On remet la pile dans l'état du seed : les parcours suivants ne doivent
    // pas dépendre de l'ordre d'exécution de celui-ci.
    await page.click('[data-commande="start"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="stop"]') !== null,
      { timeout: 15000 });
  });
});

// --- ACCESSIBILITÉ DU PARCOURS ----------------------------------------------

test('toute la navigation principale est atteignable au clavier', async () => {
  await parcours('clavier', async () => {
    await accueil();
    let atteint = null;
    for (let i = 0; i < 15 && atteint !== '#/forge'; i += 1) {
      await page.keyboard.press('Tab');
      atteint = await page.evaluate(() => document.activeElement?.getAttribute('href'));
    }
    assert.equal(atteint, '#/forge', 'le lien « Forge » doit être atteignable au clavier');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#titre-pools', { timeout: 10000 });

    const courant = await page.evaluate(() =>
      document.querySelector('nav a[aria-current="page"]')?.getAttribute('href'));
    assert.equal(courant, '#/forge', 'l’indicateur de page courante suit la route');
  });
});

test('le classement sépare le journal réseau des messages applicatifs (§29.6)', () => {
  // Ces parcours provoquent DÉLIBÉRÉMENT des 409 et des 422 : Chromium les
  // journalise de lui-même. Les compter comme des messages applicatifs rendrait
  // le contrôle du §29.6 inutilisable ; les masquer le rendrait mensonger.
  //
  // Une première version affirmait `reseau.length > 0`. C'était un mauvais test :
  // il éprouvait ce que Chromium choisit de journaliser, pas ce que ce harnais
  // fait. Ce qui m'appartient, c'est le CLASSEMENT — et il se vérifie sans
  // dépendre du navigateur.
  const reseauType = 'Failed to load resource: the server responded with a status of 409 (Conflict)';
  const applicatif = "Uncaught TypeError: impossible de lire « name »";
  assert.ok(JOURNAL_RESEAU.test(reseauType), 'une ligne réseau doit être reconnue');
  assert.ok(!JOURNAL_RESEAU.test(applicatif), 'un message applicatif ne doit JAMAIS être écarté');

  // Et ce qui a réellement été observé est affiché, jamais masqué. Les lignes
  // stockées portent leur préfixe de type — la regex, elle, s'applique au texte
  // nu au moment du classement.
  for (const ligne of reseau) assert.ok(ligne.includes('Failed to load resource'), ligne);
  console.log(`  journal réseau observé : ${reseau.length} ligne(s)`);
  for (const ligne of [...new Set(reseau)]) console.log(`    ${ligne}`);
});

// --- LE CATALOGUE D'IMAGES (SPK-32, docs/DAT.md §33, §34.1) -----------------

test("l'image se choisit dans une LISTE : plus aucune saisie libre", async () => {
  await parcours('image-liste', async () => {
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });

    // La DoD l'exige depuis le parcours canonique, pas depuis un test de rendu.
    assert.equal(await page.$('input#image'), null,
      'une saisie libre pouvait produire une référence inexistante');
    assert.ok(await page.$('select#image'));

    const options = await page.$$eval('#image option', (o) => o.map((x) => x.value));
    assert.ok(options.length > 0);
    // Chaque option vient du catalogue, et le catalogue les dit vérifiées.
    const { corps } = await pile.lireSparkd('/v1/images');
    assert.deepEqual([...options].sort(), [...corps.selectable].sort());
  });
});

test('le catalogue a son écran, atteint par les onglets de la Forge', async () => {
  await parcours('catalogue', async () => {
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('.onglets', { timeout: 10000 });
    await page.click('.onglet[href="#/forge/images"]');
    await page.waitForSelector('#titre-catalogue', { timeout: 10000 });

    const texte = await page.textContent('body');
    assert.match(texte, /Dernier relevé le/, 'la date du relevé est affichée');
    assert.match(texte, /Vérifiée/);

    // L'onglet courant se signale — on doit pouvoir recharger ici (§34.1).
    const courant = await page.evaluate(() =>
      document.querySelector('.onglet[aria-current="page"]')?.getAttribute('href'));
    assert.equal(courant, '#/forge/images');
  });
});

test('ajouter une image la crée NON RELEVÉE, puis le relevé tranche', async () => {
  await parcours('image-ajout', async () => {
    await page.goto(`${pile.base}/#/forge/images`, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#titre-catalogue', { timeout: 15000 });

    await page.click('[data-ouvre="image"]');
    // §6.27 : la saisie se fait dans une modale, et le focus y entre tout seul.
    await page.waitForSelector('dialog.modale[open] #image-reference');
    await page.fill('#image-reference', 'images:debian/31');
    await page.fill('#image-label', 'Version qui n’existe pas');
    await page.click('dialog.modale[open] [data-engage="image"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Non relevée'), { timeout: 15000 });

    // §33.2 : l'état vient du relevé, jamais d'une déclaration.
    const { corps } = await pile.lireSparkd('/v1/images');
    const ajoutee = corps.images.find((i) => i.reference === 'images:debian/31');
    assert.equal(ajoutee.state, 'unknown');
    assert.equal(ajoutee.verified_at, null);
    assert.ok(!corps.selectable.includes('images:debian/31'),
      'une entrée non relevée n’est pas proposable à la création');
  });
});

// --- LE DÉPÔT LU EN DIRECT, ET COCHÉ (SPK-92, docs/DAT.md §33.6, §33.7) ----

/** Va au catalogue d'images comme un exploitant : par la navigation (§29.3). */
async function allerAuCatalogue() {
  await accueil();
  await page.click('nav a[href="#/forge"]');
  await page.waitForSelector('.onglets', { timeout: 10000 });
  await page.click('.onglet[href="#/forge/images"]');
  await page.waitForSelector('#titre-catalogue', { timeout: 10000 });
}

test('cocher une image du dépôt l’ajoute DÉJÀ VÉRIFIÉE, et elle devient choisissable',
     async () => {
  await parcours('depot-cocher', async () => {
    await allerAuCatalogue();

    // L'image n'est pas encore au catalogue : c'est ce que le parcours va changer.
    const avant = await pile.lireSparkd('/v1/images');
    assert.ok(!avant.corps.images.some((i) => i.reference === 'images:debian/11'),
      'le point de départ : le catalogue ne la tient pas');

    await page.click('[data-ouvre="depot"]');
    await page.waitForSelector('dialog.modale[open] #depot-filtre', { timeout: 15000 });

    // §9.9 : l'engagement est PRÉSENT et désactivé, avec sa raison lisible.
    const engagement = page.locator('dialog.modale[open] [data-engage="depot"]');
    assert.equal(await engagement.isDisabled(), true,
      'rien n’est coché : l’action existe mais reste indisponible');
    assert.match(await page.innerText('dialog.modale[open]'), /Cochez au moins une image/);

    // On cherche par le NOM DE CODE, que l'alias ne porte pas.
    await page.fill('#depot-filtre', 'bullseye');
    const caseDebian11 = 'dialog.modale[open] [data-coche="images:debian/11"]';
    await page.waitForSelector(caseDebian11, { timeout: 10000 });

    await page.check(caseDebian11);
    assert.equal(await engagement.isDisabled(), false);
    assert.match(await engagement.innerText(), /Ajouter au catalogue/);

    await engagement.click();
    // On attend la LIGNE DU TABLEAU, pas le texte de la page : l'alias figure
    // déjà dans la case cochée, et attendre le texte serait satisfait par la
    // modale encore ouverte — un test vert sans rien avoir posé.
    await page.waitForSelector('tbody tr:has-text("images:debian/11")', { timeout: 15000 });

    // §33.6 : elle naît VÉRIFIÉE, parce que le serveur a reconfirmé lui-même.
    const { corps } = await pile.lireSparkd('/v1/images');
    const posee = corps.images.find((i) => i.reference === 'images:debian/11');
    assert.equal(posee.state, 'verified', 'cocher n’est pas déclarer : le serveur a relu');
    assert.ok(posee.verified_at, 'et la date est celle de SA lecture');
    assert.ok(corps.selectable.includes('images:debian/11'));

    // Elle est utilisable AUSSITÔT : plus de « ajouter puis relever ».
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });
    const options = await page.$$eval('#image option', (o) => o.map((x) => x.value));
    assert.ok(options.includes('images:debian/11'),
      'l’écran de création la propose sans qu’un relevé ait été demandé');
  });
});

test('retirer une image EMPLOYÉE est refusé, et le refus nomme le Spark', async () => {
  await parcours('depot-retrait-refus', async () => {
    await allerAuCatalogue();

    // `ubuntu-24` du seed tourne sur cette image (§33.7).
    await page.click('tr:has-text("images:ubuntu/24.04") [data-retire]');
    await page.waitForSelector('.confirmation--sensible', { timeout: 10000 });
    // SPK-DS-09 : le geste est sensible, pas destructeur — accent, pas rouge.
    assert.match(await page.innerText('.confirmation--sensible'),
                 /Retirer .* du catalogue \?/);

    await page.click('[data-confirme-retrait]');
    await page.waitForSelector('.confirmation--sensible .refus', { timeout: 15000 });
    assert.match(await page.innerText('.confirmation--sensible .refus'), /ubuntu-24/,
      'le refus NOMME le Spark, il ne le compte pas');

    // Et rien n'a bougé : le refus vient du serveur, pas de l'écran.
    const { corps } = await pile.lireSparkd('/v1/images');
    assert.ok(corps.images.some((i) => i.reference === 'images:ubuntu/24.04'));
  });
});

test('l’entrée par défaut n’est pas retirable, et l’écran dit pourquoi', async () => {
  await parcours('depot-retrait-defaut', async () => {
    await allerAuCatalogue();
    // `images:debian/13` est l'entrée par défaut ET la plus employée du seed.
    // Le refus rendu est le STRUCTUREL : nommer d'abord les Sparks laisserait
    // croire qu'en les supprimant on débloquerait le retrait (§33.7).
    await page.click('tr:has-text("images:debian/13") [data-retire]');
    await page.click('[data-confirme-retrait]');
    await page.waitForSelector('.confirmation--sensible .refus', { timeout: 15000 });
    const refus = await page.innerText('.confirmation--sensible .refus');
    assert.match(refus, /par défaut/);
    assert.ok(!/employée par/.test(refus),
      'un seul refus à la fois : celui qu’on ne peut pas lever');
  });
});

test('retirer une image libre aboutit, et la retire de la création', async () => {
  await parcours('depot-retrait', async () => {
    await allerAuCatalogue();
    // Celle que le parcours « depot-cocher » a posée : la pile retrouve son seed.
    // On CONSTATE d'abord qu'elle est là, sans quoi le parcours passerait au
    // vert en ne retirant rien.
    const avant = await pile.lireSparkd('/v1/images');
    assert.ok(avant.corps.images.some((i) => i.reference === 'images:debian/11'),
      'le parcours précédent l’a bien posée');
    await page.click('tr:has-text("images:debian/11") [data-retire]');
    await page.waitForSelector('.confirmation--sensible', { timeout: 10000 });
    await page.click('[data-confirme-retrait]');
    await page.waitForFunction(
      () => !document.body.innerText.includes('images:debian/11'), { timeout: 15000 });

    const { corps } = await pile.lireSparkd('/v1/images');
    assert.ok(!corps.images.some((i) => i.reference === 'images:debian/11'));
    assert.ok(!corps.selectable.includes('images:debian/11'));
  });
});

// --- SPK-174 · DÉSIGNER L'IMAGE PAR DÉFAUT (docs/DAT.md §69) ---------------------------------

test('désigner une autre image par défaut : la présélection suit, et l’ancienne cesse d’être protégée', async () => {
  await parcours('image-defaut', async () => {
    // @verifies docs/BACKLOG.md#SPK-174 · docs/DAT.md §69 (le geste, l'écran, le refus qui dit sa sortie),
    //           §33.5 (la présélection à la création) · docs/DESIGN_SYSTEM_APP.md SPK-DS-53
    await allerAuCatalogue();
    const depart = (await pile.lireSparkd('/v1/images')).corps.images;
    const origine = depart.find((i) => i.is_default);
    const cible = depart.find((i) => i.state === 'verified' && !i.is_default);
    assert.ok(origine && origine.state === 'verified', 'le point de départ : le défaut est vérifié');
    assert.ok(cible, 'le seed offre une autre entrée vérifiée à désigner');

    // Une entrée qui n'est pas vérifiée n'a pas le bouton : son objet n'existe pas (§69.3).
    for (const autre of depart.filter((i) => i.state !== 'verified')) {
      assert.equal(await page.locator(`tr:has-text("${autre.reference}") [data-defaut]`).count(), 0, autre.reference);
    }
    assert.equal(await page.locator(`tr:has-text("${origine.reference}") [data-defaut]`).count(), 0,
      'la ligne par défaut n’a pas de bouton pour le redevenir');
    await capturer('spk174-defaut-avant', { hauteur: 900 });

    // --- AU CLAVIER : le bouton se focalise, Entrée désigne ------------------------------------------
    await page.locator(`tr:has-text("${cible.reference}") [data-defaut]`).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-defaut-info]', { timeout: 15000 });
    assert.match(await page.textContent('[data-defaut-info]'), new RegExp(`${cible.reference}.*désormais`));
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-defaut-info')), true,
      'le focus va à la phrase qui confirme — le bouton a disparu de la ligne');
    // L'écran montre l'état RELU : la pastille a changé de ligne.
    assert.match(await page.textContent(`tr:has-text("${cible.reference}")`), /Par défaut/);
    assert.doesNotMatch(await page.textContent(`tr:has-text("${origine.reference}")`), /Par défaut/);
    assert.equal(await page.locator(`tr:has-text("${origine.reference}") [data-defaut]`).count(), 1,
      'l’ancienne entrée peut maintenant être redésignée');
    const apres = (await pile.lireSparkd('/v1/images')).corps.images;
    assert.deepEqual(apres.filter((i) => i.is_default).map((i) => i.reference), [cible.reference],
      'une et une seule entrée par défaut, côté serveur');
    await capturer('spk174-defaut-apres', { hauteur: 900 });
    await capturer('spk174-defaut-apres-mobile', { largeur: 390, hauteur: 1800 });

    // --- la présélection de la création suit (§33.5) ----------------------------------------------------
    // Une session NEUVE : une saisie déjà faite dans l'écran de création survit à la navigation, et
    // l'emporterait sur la présélection — qui ne joue que pour une entrée encore jamais choisie.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });
    assert.equal(await page.inputValue('#image'), cible.reference, 'la création présélectionne la nouvelle entrée');

    // --- le refus du retrait DIT sa sortie, et l'ancien défaut n'est plus refusé pour cette raison ----------
    await allerAuCatalogue();
    await page.click(`tr:has-text("${origine.reference}") [data-retire]`);
    await page.click('[data-confirme-retrait]');
    await page.waitForFunction(
      () => document.querySelector('.confirmation--sensible .refus, tr.ligne-retrait') === null
        || document.querySelector('.confirmation--sensible .refus'), { timeout: 15000 }).catch(() => {});
    const refus = await page.locator('.confirmation--sensible .refus').count()
      ? await page.innerText('.confirmation--sensible .refus') : '';
    assert.doesNotMatch(refus, /proposée par défaut/, 'le premier refus ne s’applique plus à l’ancienne entrée');
    if (refus) assert.match(refus, /employée par/, 'reste le second refus, qui nomme les Sparks');
    await page.click('[data-annule-retrait]').catch(() => {});

    // --- la règle est celle du SERVEUR : une requête directe est refusée (CLAUDE.md §10) -------------------
    const inconnue = await pile.ecrireSparkd('/v1/images/00000000000000000000000000000000/default', null, 'PUT');
    assert.equal(inconnue.status, 422);
    const nonVerifiee = depart.find((i) => i.state !== 'verified');
    if (nonVerifiee) {
      const direct = await pile.ecrireSparkd(`/v1/images/${nonVerifiee.id}/default`, null, 'PUT');
      assert.equal(direct.status, 422);
      assert.match(direct.corps.detail.message, new RegExp(nonVerifiee.state));
    }
    assert.deepEqual((await pile.lireSparkd('/v1/images')).corps.images.filter((i) => i.is_default)
      .map((i) => i.reference), [cible.reference], 'les refus ne changent rien');

    // --- ON REMET la pile dans l'état du seed (§29.2) -------------------------------------------------------
    await allerAuCatalogue();
    await page.click(`tr:has-text("${origine.reference}") [data-defaut]`);
    await page.waitForSelector('[data-defaut-info]', { timeout: 15000 });
    assert.deepEqual((await pile.lireSparkd('/v1/images')).corps.images.filter((i) => i.is_default)
      .map((i) => i.reference), [origine.reference], 'la pile est rendue dans l’état du seed');
  });
});

// --- LE CONTRAT CLAVIER DES TROIS DEGRÉS (SPK-33, §5.4, §9.1) --------------

test('une facette d’un Spark est une DESTINATION rechargeable', async () => {
  await parcours('facette-rechargeable', async () => {
    await ouvrir('crm-production', 'instantanes');
    const url = page.url();
    assert.match(url, /#\/sparks\/crm-production\/instantanes$/);

    // §5.4 : le critère est l'URL. Recharger doit ramener la même facette.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#titre-instantanes', { timeout: 15000 });
    assert.equal(
      await page.evaluate(() =>
        document.querySelector('.onglet[aria-current="page"]')?.getAttribute('href')),
      '#/sparks/crm-production/instantanes');
    // Un seul sujet par surface : les routes ne sont pas là.
    assert.equal(await page.$('#titre-routes'), null);
  });
});

// --- LE CONTRAT DE LA MODALE (SPK-33, DESIGN_SYSTEM.md §6.27) --------------

test('la modale tient son contrat : focus entrant, Échap, focus rendu', async () => {
  await parcours('modale-contrat', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');

    // Le déclencheur reste visible : c'est lui qui recevra le focus.
    await page.focus('[data-ouvre="route"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open]', { timeout: 10000 });

    // Le nom accessible est le TITRE DE LA SECTION : c'est ce qui borne la portée.
    assert.equal(
      await page.evaluate(() => {
        const d = document.querySelector('dialog.modale');
        return document.getElementById(d.getAttribute('aria-labelledby'))?.textContent.trim();
      }),
      'Routes publiques');

    // Le focus entre dans le PREMIER contrôle : ouvrir, c'est commencer à saisir.
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'route-domaine');

    // L'arrière-plan est inerte : on ne peut pas atteindre ce qui est derrière.
    assert.equal(
      await page.evaluate(() => {
        const derriere = document.querySelector('[data-ouvre="route"]');
        derriere?.focus();
        return document.activeElement === derriere;
      }),
      false, 'le focus ne sort pas de la modale');

    // Échap ferme, et la fermeture ÉQUIVAUT À UNE ANNULATION.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog.modale[open]'),
                               { timeout: 10000 });
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('data-ouvre')),
      'route', 'le focus revient au déclencheur');
  });
});

test('un refus s’affiche DANS la modale et n’efface pas la saisie', async () => {
  await parcours('modale-refus', async () => {
    await ouvrir('boutique', 'routes');
    await page.click('[data-ouvre="route"]');
    await page.waitForSelector('dialog.modale[open]');

    // `crm.example.com` appartient déjà au CRM dans le seed : la base refuse.
    await page.fill('#route-domaine', 'crm.example.com');
    await page.fill('#route-port', '8080');
    await page.click('[data-engage="route"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });

    // La modale ne se referme pas : elle perdrait le travail et cacherait la raison.
    assert.ok(await page.$('dialog.modale[open]'));
    assert.equal(await page.inputValue('#route-domaine'), 'crm.example.com');
    assert.equal(await page.inputValue('#route-port'), '8080');
  });
});

// --- POINTER LE DOMAINE (SPK-47, docs/DAT.md §38) --------------------------

/**
 * Désigne la LIGNE d'une route par son domaine EXACT.
 *
 * `has-text` cherche un sous-texte : « exemple.test » désignait aussi
 * « boutique.exemple.test », et le parcours de l'apex cliquait sur la mauvaise
 * ligne — il passait seul et rougissait dans la campagne. Mesuré.
 */
// SPK-179 : le domaine d'une route est un LIEN (`<a class="technique">`, avec une mention lue seulement par le lecteur d'écran) —
// ou un `<span>` quand rien ne s'ouvre. Le texte d'un lien porte donc cette mention : on la tolère, au lieu d'exiger l'égalité
// stricte, que SPK-179 avait cassée pour tous les parcours des routes (vu en campagne le 2026-11-25).
// Les caractères spéciaux passent par une CLASSE (`[.]`), jamais par une barre oblique inverse : l'analyseur de sélecteurs de
// Playwright traite lui-même les barres obliques dans ses chaînes, et une regex écrite avec `\\.` n'y arrive pas intacte.
const echapperRegExp = (t) => String(t).replace(/[.*+?(){}|[\]\\\/$]/g, '[$&]');
const ligneRoute = (domaine) =>
  `li:has(.technique:text-matches("^${echapperRegExp(domaine)}( [(]s’ouvre dans un nouvel onglet[)])?$"))`;

/** Déclare une route publique DEPUIS l'écran, comme un exploitant (§29.3). */
/**
 * Pousse un quota à sa borne haute, AU CLAVIER, comme un utilisateur.
 *
 * @verifies docs/BACKLOG.md#SPK-59 · docs/DESIGN_SYSTEM.md §6.9 bis
 *
 * On ne « remplit » pas un curseur : `page.fill` rend « Malformed value » sur un
 * `input[type=range]`. `Fin` est le geste natif qui va à la borne haute, et
 * l'employer prouve au passage que le curseur est utilisable sans souris (§9.1).
 *
 * La borne haute étant la capacité TOTALE de la Forge et non le disponible, ce
 * geste demande plus que ce qui reste libre dès qu'un seul Spark existe. C'est
 * ce qui garde le refus d'admission atteignable depuis l'écran.
 */
async function auMaximum(selecteur) {
  const controle = page.locator(selecteur);
  const type = await controle.getAttribute('type');
  await controle.focus();
  if (type === 'range') {
    await controle.press('End');
    return;
  }
  // Repli du §6.9 bis : sans bornes exploitables, le champ est resté une saisie.
  await controle.fill('999999');
}

async function declarerRoute(spark, domaine, port = '8080') {
  await ouvrir(spark, 'routes');
  await page.waitForSelector('#titre-routes');
  await page.click('[data-ouvre="route"]');
  await page.waitForSelector('dialog.modale[open] #route-domaine');
  await page.fill('#route-domaine', domaine);
  await page.fill('#route-port', port);
  await page.click('[data-engage="route"]');
  await page.waitForSelector(ligneRoute(domaine), { timeout: 10000 });
}

test('pointer le DNS d’une route écrit l’enregistrement, et RIEN d’autre', async () => {
  await parcours('dns-pointer', async () => {
    await declarerRoute('boutique', 'boutique.exemple.test');

    // Le geste part de la LIGNE de la route : c'est elle qui porte le domaine.
    await page.click(`${ligneRoute('boutique.exemple.test')} [data-dns-route]`);
    await page.waitForSelector('dialog.modale[open] #dns-zone', { timeout: 10000 });

    // Le domaine n'est pas saisissable : il vient de la route.
    assert.equal(await page.inputValue('#dns-domaine'), 'boutique.exemple.test');
    assert.equal(await page.getAttribute('#dns-domaine', 'readonly'), '');
    // La zone la plus spécifique qui le contienne est PRÉ-CHOISIE.
    assert.equal(await page.inputValue('#dns-zone'), 'exemple.test');

    await page.fill('#dns-adresse', '198.51.100.7');
    // L'écran montre ce qui SERA écrit avant de l'écrire.
    const apercu = await page.textContent('dialog.modale[open] .note');
    assert.ok(apercu.includes('boutique'), 'le nom relatif à la zone');
    assert.ok(apercu.includes('198.51.100.7'));

    // Un exploitant LIT ce que l'écriture va faire avant d'engager. Le parcours
    // attend la même chose — et c'est aussi ce qui prouve que la lecture aboutit.
    await page.waitForSelector('#dns-effet p', { timeout: 10000 });
    assert.match(await page.textContent('#dns-effet'), /Rien n’occupe ce nom/);

    await page.click('[data-engage="dns"]');
    // `#dns-ecrit` et non `.avertissement` : depuis §38.5.2, la modale porte elle
    // aussi un avertissement — « sera remplacé ». Attendre la classe seule ferait
    // prendre un projet d'écriture pour une écriture faite. Mesuré.
    await page.waitForSelector('#dns-ecrit', { timeout: 10000 });
    const annonce = await page.textContent('#dns-ecrit');
    assert.ok(annonce.includes('A boutique.exemple.test'));
    assert.ok(annonce.includes('198.51.100.7'));
    assert.ok(/écrit chez le fournisseur/.test(annonce));
    // §38.4 : ce qui est ÉCRIT, jamais un domaine « prêt ».
    assert.ok(/propagation|jusqu/i.test(annonce), 'la propagation doit être dite');
    assert.ok(!/prêt|résout désormais/i.test(annonce));

    // EFFET, constaté chez le fournisseur : l'enregistrement est là…
    const zone = dns.enregistrements();
    const pose = zone.find((r) => r.name === 'boutique' && r.type === 'A');
    assert.ok(pose, 'l’enregistrement doit exister chez le fournisseur');
    assert.equal(pose.data, '198.51.100.7');
    assert.equal(pose.ttl, 300);

    // … et les VOISINS n'ont pas bougé. C'est la règle du §38.2, et c'est ce
    // qu'une écriture trop large casserait pour de bon dans une zone réelle.
    assert.ok(zone.some((r) => r.type === 'MX' && r.data === '10 mail.exemple.test.'),
      'la messagerie de la zone ne doit pas être touchée');
    assert.ok(zone.some((r) => r.name === '_verification' && r.type === 'TXT'),
      'la preuve de propriété ne doit pas être touchée');
    assert.ok(zone.some((r) => r.name === 'www' && r.data === '198.51.100.1'),
      'un A voisin ne doit pas être emporté');

    // Ce que le produit a DEMANDÉ : jamais de création de zone.
    const dernier = dns.recus().at(-1);
    assert.equal(dernier.disallow_new_zone_creation, true);
    assert.equal(dernier.changes.length, 1, 'un seul changement, pas un lot');
  });
});

test('pointer l’APEX écrit le domaine NU, sans toucher ses NS ni son MX', async () => {
  // REVISE le 2026-08-20 (§38.5.1). Ce parcours exigeait un REFUS sur l'apex. Le
  // refus interdisait un site sur le domaine nu — `johndalia.com` —, cas
  // ordinaire et nommé par le responsable ; et son motif ne tenait pas, puisque
  // l'écriture vise un nom ET un type exacts.
  //
  // Ce que le parcours établit est plus fort qu'avant : non seulement l'apex
  // s'écrit, mais les enregistrements d'AUTRE TYPE qui y vivent survivent — ce
  // qui EST la garantie que le refus prétendait apporter.
  await parcours('dns-apex', async () => {
    await declarerRoute('boutique', 'exemple.test', '8081');

    await page.click(`${ligneRoute('exemple.test')} [data-dns-route]`);
    await page.waitForSelector('dialog.modale[open] #dns-adresse', { timeout: 10000 });
    // Aucune zone ne CONTIENT l'apex : il se choisit donc à la main.
    await page.selectOption('#dns-zone', 'exemple.test');
    await page.fill('#dns-adresse', '198.51.100.7');
    await page.waitForSelector('#dns-effet p', { timeout: 10000 });
    // L'écran DIT que le geste porte sur le domaine nu (§38.5.1).
    assert.match(await page.textContent('#dns-effet'), /domaine nu/);

    await page.click('[data-engage="dns"]');
    await page.waitForSelector('#dns-ecrit', { timeout: 10000 });
    const annonce = await page.textContent('#dns-ecrit');
    assert.ok(annonce.includes('exemple.test'));

    const zone = dns.enregistrements();
    const apex = zone.find((r) => r.name === '' && r.type === 'A');
    assert.ok(apex, 'l’apex doit porter un A');
    assert.equal(apex.data, '198.51.100.7');

    // LA garantie : le MX de l'apex, qui est d'un AUTRE type, n'a pas bougé.
    assert.ok(zone.some((r) => r.name === '' && r.type === 'MX'
                               && r.data === '10 mail.exemple.test.'),
      'la messagerie de l’apex ne doit pas être emportée');
    assert.ok(zone.some((r) => r.name === '_verification' && r.type === 'TXT'));
  });
});

test('l’écran MONTRE ce qu’il va remplacer avant de le remplacer', async () => {
  // §38.5.2 : c'est ce qui remplace le refus d'écrire à l'apex — on ne retire
  // pas le pouvoir, on montre ce qu'il va faire.
  await parcours('dns-remplace', async () => {
    await declarerRoute('boutique', 'www.exemple.test', '8082');
    await page.click(`${ligneRoute('www.exemple.test')} [data-dns-route]`);
    await page.waitForSelector('dialog.modale[open] #dns-adresse', { timeout: 10000 });

    // `www` porte déjà 198.51.100.1 dans le doublon.
    await page.fill('#dns-adresse', '198.51.100.9');
    await page.dispatchEvent('#dns-adresse', 'change');
    // L'avertissement de l'adresse SAISIE, pas n'importe lequel : celui de
    // l'adresse pré-remplie est déjà là quand la seconde lecture part, et un
    // poste chargé le faisait lire — rouge une fois sur la campagne complète du
    // 2026-09-30. Le produit, lui, écarte bien la réponse périmée.
    await page.waitForFunction(
      () => document.querySelector('#dns-effet .avertissement')?.textContent
        .includes('198.51.100.9'),
      null, { timeout: 10000 });
    const effet = await page.textContent('#dns-effet');

    // Le focus ne doit PAS avoir bougé : la lecture remplace un bloc, elle ne
    // reconstruit pas le formulaire sous les doigts.
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'dns-adresse');
    assert.ok(effet.includes('198.51.100.1'), 'la valeur REMPLACÉE doit être lisible');
    assert.ok(effet.includes('198.51.100.9'));
    assert.ok(/remplac/.test(effet));
  });
});

// --- LE JOKER ET LA SURCHARGE (SPK-48, docs/DAT.md §18.3 bis) --------------

test('le joker seedé montre le nom qui lui est SOUSTRAIT, et qui le sert', async () => {
  await parcours('joker-surcharge', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');

    const joker = ligneRoute('*.boutique.example.com');
    await page.waitForSelector(joker, { timeout: 10000 });

    // C'est CE que l'unité apporte : depuis le joker, on voit ce qui part
    // ailleurs. Sans cela on chercherait dans la configuration du Spark
    // porteur, où il n'y a rien à trouver.
    const surcharge = await page.textContent(`${joker} .surcharges`);
    assert.ok(surcharge.includes('vip.boutique.example.com'));
    assert.ok(surcharge.includes('crm-production'));

    // EFFET côté sparkd : c'est bien le nom EXACT qui est rencontré en premier
    // par le proxy — la préséance ne se voit pas à l'écran, elle se lit dans la
    // configuration produite.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    const joker_ = corps.routes.find((r) => r.domain === '*.boutique.example.com');
    assert.deepEqual(joker_.superseded_by,
      [{ domain: 'vip.boutique.example.com', spark_name: 'crm-production' }]);
  });
});

test('déclarer un nom avalé par un joker RÉUSSIT, et nomme le Spark dépassé', async () => {
  await parcours('joker-prise-de-pas', async () => {
    await ouvrir('crm-production', 'routes');
    await page.waitForSelector('#titre-routes');
    await page.click('[data-ouvre="route"]');
    await page.waitForSelector('dialog.modale[open] #route-domaine');

    // `*.boutique.example.com` appartient au Spark « boutique » dans le seed.
    await page.fill('#route-domaine', 'promo.boutique.example.com');
    await page.fill('#route-port', '8080');
    // L'interface ne s'y oppose PAS : c'est une déclaration légitime, celle par
    // laquelle on sort un sous-domaine du joker pour lui donner son Spark.
    assert.equal(await page.isDisabled('[data-engage="route"]'), false);
    await page.click('[data-engage="route"]');

    await page.waitForSelector('#prise-de-pas', { timeout: 10000 });
    const avis = await page.textContent('#prise-de-pas');
    assert.ok(avis.includes('*.boutique.example.com'));
    assert.ok(avis.includes('boutique'), 'le Spark dépassé doit être NOMMÉ');

    // Ce n'est pas un refus : la route existe réellement.
    assert.ok(await page.$(ligneRoute('promo.boutique.example.com')));
    const { corps } = await pile.lireSparkd('/v1/ingress');
    const posee = corps.routes.find((r) => r.domain === 'promo.boutique.example.com');
    assert.equal(posee.spark_name, 'crm-production');
  });
});

test('un joker mal placé est refusé en NOMMANT la borne', async () => {
  await parcours('joker-borne', async () => {
    await ouvrir('crm-production', 'routes');
    await page.click('[data-ouvre="route"]');
    await page.waitForSelector('dialog.modale[open] #route-domaine');
    await page.fill('#route-domaine', 'api.*.monapi.fr');
    await page.fill('#route-port', '8080');
    await page.click('[data-engage="route"]');

    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    const refus = await page.textContent('dialog.modale[open] .refus');
    assert.ok(/joker/.test(refus), 'le refus doit nommer la borne, pas dire « invalide »');
    assert.ok(refus.includes('*.monapi.fr'), 'il doit montrer la forme acceptée');
  });
});

// --- LES PORTS PUBLIÉS (SPK-49, docs/DAT.md §39) ---------------------------

const lignePort = (p) => `li:has(span.technique:text-is("${p}"))`;

test('le port publié du seed se lit, avec ce à quoi il sert', async () => {
  await parcours('port-seede', async () => {
    await ouvrir('crm-production', 'routes');
    await page.waitForSelector('#titre-ports');
    const ligne = await page.textContent(lignePort('2525/tcp'));
    assert.ok(ligne.includes('port 25 du Spark'));
    assert.ok(ligne.includes('SMTP entrant'), 'la raison d’être doit être lisible');

    // EFFET côté sparkd : le device est réellement posé sur l'instance.
    const { corps } = await pile.lireSparkd('/v1/ports');
    const publie = corps.ports.find((p) => p.public_port === 2525);
    assert.equal(publie.spark_name, 'crm-production');
    assert.ok(publie.applied_at, 'un Spark appliqué voit son port appliqué');
  });
});

test('publier un port RÉSERVÉ est refusé en nommant ce qui le tient', async () => {
  await parcours('port-reserve', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-ports');
    await page.click('[data-ouvre="port"]');
    await page.waitForSelector('dialog.modale[open] #port-public');

    // La mise en garde du §39.3 est là AVANT toute saisie.
    const modale = await page.textContent('dialog.modale[open]');
    assert.ok(modale.includes('certificat automatique'));
    assert.ok(modale.includes('route publique'));

    await page.fill('#port-public', '443');
    await page.fill('#port-cible', '8080');
    // L'interface ne s'y oppose PAS : le refus est une RÈGLE, pas un grisage.
    assert.equal(await page.isDisabled('[data-engage="port"]'), false);
    await page.click('[data-engage="port"]');

    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    const refus = await page.textContent('dialog.modale[open] .refus');
    assert.ok(refus.includes('proxy'), 'le refus doit NOMMER ce qui tient le port');
    assert.ok(refus.includes('pas attribuable'));
  });
});

test('publier un port DÉJÀ PRIS est refusé en nommant le Spark qui le détient', async () => {
  await parcours('port-conflit', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-ports');
    await page.click('[data-ouvre="port"]');
    await page.waitForSelector('dialog.modale[open] #port-public');
    await page.fill('#port-public', '2525');       // détenu par crm-production
    await page.fill('#port-cible', '25');
    await page.click('[data-engage="port"]');

    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    const refus = await page.textContent('dialog.modale[open] .refus');
    assert.ok(refus.includes('crm-production'), 'le Spark détenteur doit être NOMMÉ');

    // Effet backend : le port appartient toujours au même Spark.
    const { corps } = await pile.lireSparkd('/v1/ports');
    assert.equal(corps.ports.find((p) => p.public_port === 2525).spark_name,
                 'crm-production');
  });
});

test('publier puis retirer un port ouvre puis REFERME réellement', async () => {
  await parcours('port-cycle', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-ports');
    await page.click('[data-ouvre="port"]');
    await page.waitForSelector('dialog.modale[open] #port-public');
    await page.fill('#port-public', '5433');
    await page.fill('#port-cible', '5432');
    await page.fill('#port-note', 'Postgres depuis le poste');
    await page.click('[data-engage="port"]');
    await page.waitForSelector(lignePort('5433/tcp'), { timeout: 10000 });

    const { corps: apres } = await pile.lireSparkd('/v1/ports');
    assert.ok(apres.ports.some((p) => p.public_port === 5433));

    // Le retrait CONFIRME, puis referme.
    await page.click(`${lignePort('5433/tcp')} [data-retire-port]`);
    await page.waitForSelector('.confirmation [data-confirme-port]');
    await page.click('[data-confirme-port]');
    await page.waitForSelector(lignePort('5433/tcp'), { state: 'detached', timeout: 10000 });

    const { corps: fini } = await pile.lireSparkd('/v1/ports');
    assert.ok(!fini.ports.some((p) => p.public_port === 5433),
      'le port doit avoir disparu du registre');
  });
});

// --- LES RECETTES DNS (SPK-50, docs/DAT.md §38.6) --------------------------

test('appliquer une recette écrit TOUTES ses lignes, et rend le sort de chacune', async () => {
  await parcours('recette-site-web', async () => {
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');
    await page.click('[data-ouvre="recette"]');
    await page.waitForSelector('dialog.modale[open] #recette-id', { timeout: 15000 });

    await page.selectOption('#recette-id', 'site-web');
    await page.selectOption('#recette-zone', 'exemple.test');
    await page.fill('[data-param="domain"]', 'exemple.test');
    // SPK-153 : le « www » se demande — la case est décochée à l'ouverture.
    await page.check('[data-param="www"]');
    await page.fill('[data-param="address"]', '198.51.100.7');
    await page.dispatchEvent('[data-param="address"]', 'change');

    // L'écran présente la recette ENTIÈRE avant d'écrire (§38.6.3) — celle de
    // CETTE saisie (§38.6.6).
    await apercuDeLaSaisie();
    const apercu = await page.textContent('#recette-apercu');
    assert.ok(apercu.includes('@ A'), 'le domaine nu se note « @ »');
    assert.ok(apercu.includes('www A'));
    assert.ok(apercu.includes('198.51.100.7'));

    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });
    const bilan = await page.textContent('#recette-resultat');
    assert.ok(bilan.includes('2 écrit(s)'));
    assert.ok(!bilan.includes('en échec'));

    // EFFET, constaté chez le fournisseur : les deux lignes sont là…
    const zone = dns.enregistrements();
    assert.ok(zone.some((r) => r.name === '' && r.type === 'A' && r.data === '198.51.100.7'));
    assert.ok(zone.some((r) => r.name === 'www' && r.type === 'A' && r.data === '198.51.100.7'));
    // … et le MX de l'apex, qui est d'un AUTRE type, n'a pas bougé.
    assert.ok(zone.some((r) => r.name === '' && r.type === 'MX'),
      'la messagerie de l’apex ne doit pas être emportée');
  });
});

test('la recette du relais RÉCLAME sa clé et se dit incomplète sans elle', async () => {
  await parcours('recette-relais', async () => {
    await ouvrir('boutique', 'routes');
    await page.click('[data-ouvre="recette"]');
    await page.waitForSelector('dialog.modale[open] #recette-id', { timeout: 15000 });

    await page.selectOption('#recette-id', 'relais-transactionnel');
    // L'avertissement est lisible AVANT d'appliquer.
    const modale = await page.textContent('dialog.modale[open]');
    assert.ok(/ÉMET et NE REÇOIT PAS/.test(modale));
    assert.ok(modale.includes('PTR'), 'les actions humaines restantes sont dites');

    await page.selectOption('#recette-zone', 'exemple.test');
    await page.fill('[data-param="domain"]', 'noreply.exemple.test');
    await page.fill('[data-param="selector"]', 'projet-1');
    await page.dispatchEvent('[data-param="selector"]', 'change');

    await page.waitForSelector('#recette-apercu .recette-lignes', { timeout: 15000 });
    const apercu = await page.textContent('#recette-apercu');
    assert.ok(apercu.includes('SANS SIGNATURE'),
      'sans la clé, l’écran doit dire ce que l’absence entraîne');

    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });
    assert.ok((await page.textContent('#recette-resultat')).includes('3 écrit(s)'));

    // Le MX du sous-domaine pointe bien vers un puits, et le SPF est posé.
    const zone = dns.enregistrements();
    assert.ok(zone.some((r) => r.name === 'noreply' && r.type === 'MX'
                               && r.data.includes('blackhole')));
    assert.ok(zone.some((r) => r.name === 'noreply' && r.type === 'TXT'
                               && r.data.includes('_spf.tem.scaleway.com')));
    assert.ok(zone.some((r) => r.name === '_dmarc.noreply' && r.type === 'TXT'));
  });
});

test('un fournisseur qui REFUSE ne laisse pas un sélecteur vide et muet', async () => {
  // Défaut mesuré le 2026-09-02 (§38.1.1) : la clé du poste avait expiré, le
  // fournisseur répondait `401 {"reason":"expired"}` — et la modale des
  // recettes montrait un sélecteur de zones vide, sans un mot. L'exploitant
  // voyait une liste vide et une clé en place, sans savoir laquelle accuser.
  dns.refuserZones({ message: 'authentication is denied',
                     method: 'api_key', reason: 'expired',
                     type: 'denied_authentication' });
  try {
    await parcours('recette-zones-refusees', async () => {
      await ouvrir('boutique', 'routes');
      await page.waitForSelector('#titre-routes');
      await page.click('[data-ouvre="recette"]');
      await page.waitForSelector('dialog.modale[open] #recette-zone', { timeout: 15000 });

      // Le sélecteur ne porte que son invite : il n'y a rien à choisir…
      const options = await page.$$eval('#recette-zone option', (o) => o.map((e) => e.value));
      assert.deepEqual(options, [''], 'aucune zone ne doit être proposée');

      // … et il DIT pourquoi, avec le message du fournisseur tel quel.
      // PAS l'élément seul : pendant la lecture des zones, il porte déjà cet
      // identifiant, avec `aria-busy` et « Lecture des zones du compte… ». Un
      // fournisseur lent faisait lire ce texte-là — rouge une fois sur la
      // campagne complète du 2026-09-30, vert trois fois sur trois seul.
      await page.waitForSelector('#recette-zones-vides:not([aria-busy])', { timeout: 10000 });
      const raison = await page.textContent('#recette-zones-vides');
      assert.match(raison, /401/, 'le refus du fournisseur doit être nommé');
      assert.match(raison, /expired/, 'sa raison doit être rendue TELLE QUELLE');
      assert.ok(!/aucune zone DNS/i.test(raison),
        'un refus n’est pas un compte sans zone');
      assert.equal(await page.getAttribute('#recette-zone', 'aria-describedby'),
        'recette-zones-vides', 'le champ doit décrire son propre vide');

      // La raison SURVIT au geste qui remettait l'aperçu à zéro : c'est là que
      // le message disparaissait, et que le sélecteur redevenait muet.
      await page.selectOption('#recette-id', 'site-web');
      // Repère DÉTERMINISTE de la repeinture : les paramètres de la recette
      // choisie apparaissent. Attendre un délai ne prouverait rien.
      await page.waitForSelector('[data-param="address"]', { timeout: 10000 });
      assert.match(await page.textContent('#recette-zones-vides'), /expired/);
    });
  } finally {
    dns.refuserZones(null);
  }
});

test('le widget qui se rafraîchit NE VOLE PAS le focus du clavier', async () => {
  await parcours('widget-focus-clavier', async () => {
    // MESURÉ le 2026-09-02 : le registre est reconstruit toutes les trois
    // secondes. Le focus qui s'y trouvait tombait sur `<body>`, et la tabulation
    // repartait du début de la page — un exploitant au clavier était éjecté sans
    // rien avoir fait (DESIGN_SYSTEM.md §14.3).
    await accueil();
    await page.focus('[data-widget="basculer"]');
    assert.equal(
      await page.evaluate(() => document.activeElement?.dataset?.widget), 'basculer');

    // Deux cadences complètes : le rafraîchissement a forcément eu lieu.
    await page.waitForFunction(
      () => document.activeElement?.dataset?.widget !== 'basculer', null,
      { timeout: 7000 })
      .then(() => { throw new Error('le focus a quitté la pastille tout seul'); },
            () => {});
    assert.equal(
      await page.evaluate(() => document.activeElement?.dataset?.widget), 'basculer',
      'le focus doit survivre à la reconstruction du widget');
  });
});

// --- SPK-78 · UNE ÉCRITURE DNS SE VÉRIFIE (docs/DAT.md §38.9) --------------

test('le compte rendu d’une recette se VÉRIFIE, et voit l’écart quand il y en a un', async () => {
  await parcours('recette-verification', async () => {
    dns.poser([{ name: '', type: 'MX', data: '10 mail.exemple.test.', ttl: 3600 }]);
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');
    await page.click('[data-ouvre="recette"]');
    await page.waitForSelector('dialog.modale[open] #recette-id', { timeout: 15000 });

    await page.selectOption('#recette-id', 'site-web');
    await page.selectOption('#recette-zone', 'exemple.test');
    await page.fill('[data-param="domain"]', 'exemple.test');
    // SPK-153 : le « www » est demandé — c'est lui que la relecture verra absent.
    await page.check('[data-param="www"]');
    await page.fill('[data-param="address"]', '203.0.113.10');
    await page.dispatchEvent('[data-param="address"]', 'change');
    await apercuDeLaSaisie();
    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });

    // §38.9.1 : le compte rendu dit ce qui a été écrit UNE FOIS. La vérification
    // relit la zone, et dit ce qui est en place MAINTENANT.
    await page.click('[data-verifier-recette]');
    await page.waitForSelector('#recette-verification .note-transitoire', { timeout: 15000 });
    const conforme = await page.textContent('#recette-verification');
    assert.match(conforme, /chaque ligne est en place/);
    assert.match(conforme, /TTL/, '§38.9.2 : conforme ne veut pas dire résolu');

    // On déplace la valeur chez le fournisseur : la relecture doit le VOIR, et
    // nommer ce qu'elle trouve. C'est ce qu'un compte rendu persisté ne saurait
    // pas faire.
    dns.poser([{ name: '', type: 'MX', data: '10 mail.exemple.test.', ttl: 3600 },
               { name: '', type: 'A', data: '198.51.100.77' }]);
    await page.click('[data-verifier-recette]');
    await page.waitForSelector('#recette-verification .avertissement', { timeout: 15000 });
    const ecart = await page.textContent('#recette-verification');
    assert.match(ecart, /des écarts subsistent/);
    assert.match(ecart, /198\.51\.100\.77/, 'la valeur TROUVÉE est nommée');
    assert.match(ecart, /absent/, 'le « www » retiré chez le fournisseur est vu absent');
  });
});

test('la facette Routes MONTRE l’état DNS de chaque route', async () => {
  await parcours('routes-etat-dns', async () => {
    dns.poser([
      { name: 'ici', type: 'A', data: '203.0.113.10' },
      { name: 'ailleurs', type: 'A', data: '198.51.100.9' },
    ]);
    await declarerRoute('boutique', 'ici.exemple.test', '8091');
    await declarerRoute('boutique', 'ailleurs.exemple.test', '8092');
    await declarerRoute('boutique', 'sans-dns.exemple.test', '8093');

    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');
    // Le relevé part APRÈS la peinture : on attend le premier badge.
    await page.waitForSelector('li:has-text("ici.exemple.test") .badge', { timeout: 20000 });

    assert.match(await page.textContent('li:has-text("ici.exemple.test")'), /DNS ici/);
    const ailleurs = await page.textContent('li:has-text("ailleurs.exemple.test")');
    assert.match(ailleurs, /198\.51\.100\.9/,
      'une route qui pointe ailleurs doit dire OÙ');
    assert.match(await page.textContent('li:has-text("sans-dns.exemple.test")'),
      /Aucun enregistrement/);
  });
});

// --- SPK-130 · LE DIAGNOSTIC EN DIRECT DES ROUTES (docs/DAT.md §18.7) -------

const sectionRoutes = 'section[aria-labelledby="titre-routes"]';

test('la facette Routes RELÈVE Caddy et le certificat de chaque route, et le redit sur demande', async () => {
  await parcours('routes-diagnostic', async () => {
    await ouvrir('crm-production', 'routes');
    await page.waitForSelector('#titre-routes');
    // Le relevé part APRÈS la peinture : on attend la ligne qui le DATE.
    await page.waitForFunction(
      (s) => /relevés à/.test(document.querySelector(s)?.textContent ?? ''),
      sectionRoutes, { timeout: 20000 });

    const crm = await page.textContent(ligneRoute('crm.example.com'));
    assert.match(crm, /Caddy ici · 200/, 'Caddy porte la route, et la pile a répondu');
    assert.match(crm, /TLS valide · \d+ j/);
    assert.match(await page.textContent(ligneRoute('vip.boutique.example.com')),
      /TLS invalide/, 'le certificat que présente la Forge pour ce nom n’est pas reconnu');
    // Des doubles se DISENT doubles : ce ne sont pas des relevés réels.
    assert.match(await page.textContent(sectionRoutes), /Sondes factices/);
    // Une route servie, et « appliquée » : rien à réparer, pas de Réappliquer.
    assert.equal(await page.locator(`${ligneRoute('crm.example.com')} [data-reapplique]`).count(), 0);
    await capturer('spk130-routes-diagnostic', { hauteur: 1000 });
    await capturer('spk130-routes-diagnostic-mobile', { largeur: 390, hauteur: 900 });

    // « Revérifier » relève À NOUVEAU — la requête part, par le geste de l'écran.
    const [requete] = await Promise.all([
      page.waitForRequest((r) => r.url().includes('/v1/ingress/diagnostic'), { timeout: 10000 }),
      page.click(`${sectionRoutes} [data-reverifie-routes]`),
    ]);
    assert.match(requete.url(), /spark=crm-production/);
    await page.waitForFunction(
      (s) => /relevés à/.test(document.querySelector(s)?.textContent ?? ''),
      sectionRoutes, { timeout: 20000 });
  });
});

test('un certificat qui ne vient pas dit pourquoi, sous sa route, et renvoie au manuel au clavier', async () => {
  await parcours('routes-emission-echec', async () => {
    // Le seed déclare l'émission en échec de `vip.boutique.example.com`, portée
    // par `crm-production` : l'autorité a joint une autre adresse, puis limité
    // le nom (docs/DAT.md §18.9.3).
    await ouvrir('crm-production', 'routes');
    const vip = ligneRoute('vip.boutique.example.com');
    await page.waitForSelector(`${vip} > .emission`, { timeout: 20000 });
    const bloc = await page.textContent(`${vip} > .emission`);
    assert.match(bloc, /Émission du certificat en échec depuis \d\d:\d\d:\d\d — dernière tentative à \d\d:\d\d:\d\d, prochaine vers \d\d:\d\d:\d\d\./);
    assert.match(bloc, /L’autorité a joint 203\.0\.113\.99 \(dernière validation refusée à \d\d:\d\d:\d\d\)/);
    assert.match(bloc, /Let's Encrypt a limité ce nom jusqu’à \d\d:\d\d:\d\d \(limite de débit\)/);
    assert.match(bloc, /Let's Encrypt : HTTP 429 urn:ietf:params:acme:error:rateLimited/);
    // Un défaut constaté : l'accent, jamais le rouge d'un refus (SPK-DS-08).
    assert.equal(await page.locator(`${vip} > .emission.avertissement`).count(), 1);
    // Aucun geste dans le bloc : aucun ne lève une limite (SPK-DS-43).
    assert.equal(await page.locator(`${vip} > .emission button`).count(), 0);
    // Une route saine n'en porte pas.
    assert.equal(await page.locator(`${ligneRoute('crm.example.com')} > .emission`).count(), 0);
    await page.locator(`${vip} > .emission`).evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {}) /* cosmétique : la ligne peut être repeinte pendant l'attente de stabilité */;
    await capturer('spk156-emission-echec', { hauteur: 1000 });
    await capturer('spk156-emission-echec-mobile', { largeur: 390, hauteur: 1000 });
    await page.setViewportSize({ width: 1440, height: 1300 });

    // Au CLAVIER : depuis le dernier geste de la ligne, la tabulation suivante
    // atteint le renvoi au manuel, et Entrée l'ouvre.
    await page.locator(`${vip} [data-retire-route]`).focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent),
      'Manuel M7 — Quand le certificat ne vient pas');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => /Quand le certificat ne vient pas/.test(document.querySelector('main')?.textContent ?? ''),
      null, { timeout: 20000 });
    assert.match(page.url(), /#\/manuel\/M7/);
  });
});

test('une pile muette se voit sur sa route, et un joker n’est pas sondé', async () => {
  await parcours('routes-diagnostic-pile-muette', async () => {
    // `analytics` est « pending » : aucune cellule n'écoute, Caddy rend 502.
    await ouvrir('analytics', 'routes');
    await page.waitForSelector(`${ligneRoute('analytics.example.com')} .badge--danger`,
                               { timeout: 20000 });
    assert.match(await page.textContent(ligneRoute('analytics.example.com')),
      /Caddy ici · pile muette \(502\)/);
    await capturer('spk130-pile-muette', { hauteur: 900 });

    await ouvrir('boutique', 'routes');
    await page.waitForFunction(
      (s) => /relevés à/.test(document.querySelector(s)?.textContent ?? ''),
      sectionRoutes, { timeout: 20000 });
    assert.match(await page.textContent(ligneRoute('*.boutique.example.com')),
      /TLS : joker non sondé/);
  });
});

// --- SPK-77 · L'INVENTAIRE DNS DE LA FORGE (docs/DAT.md §38.8) -------------

const ZONE_INVENTAIRE = [
  // Servi : une route de cette Forge porte ce nom.
  { name: 'servi', type: 'A', data: '203.0.113.10' },
  // Perdu : la Forge reçoit ce trafic et n'a rien à en faire.
  { name: 'perdu', type: 'A', data: '203.0.113.10' },
  // Hors périmètre : une AUTRE machine, et un type que le produit ne retire pas.
  { name: 'nas', type: 'A', data: '198.51.100.9' },
  { name: '', type: 'MX', data: '10 mail.exemple.test.', ttl: 3600 },
];

test('l’inventaire DNS sépare ce qui est servi de ce qui s’est perdu, et nettoie', async () => {
  await parcours('dns-inventaire', async () => {
    // Le parcours part d'un état de zone DÉTERMINISTE : les parcours d'écriture
    // qui précèdent ont laissé la zone dans un état qui leur appartient.
    dns.poser(ZONE_INVENTAIRE);
    await declarerRoute('boutique', 'servi.exemple.test', '8090');

    // Depuis l'accueil, par la Forge et son onglet — le chemin d'un exploitant.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('.onglet[href="#/forge/dns"]', { timeout: 15000 });
    await page.click('.onglet[href="#/forge/dns"]');
    await page.waitForSelector('#titre-dns', { timeout: 15000 });
    await page.waitForSelector('table tbody tr', { timeout: 15000 });

    // Le PÉRIMÈTRE : ni le `A` d'une autre machine, ni le `MX`.
    const tableau = await page.textContent('table');
    assert.ok(tableau.includes('servi.exemple.test'));
    assert.ok(tableau.includes('perdu.exemple.test'));
    assert.ok(!tableau.includes('nas.exemple.test'),
      'un A qui pointe ailleurs n’est pas dans le périmètre');
    assert.ok(!/\bMX\b/.test(tableau), 'un autre type n’est pas dans le périmètre');

    // Les DEUX VERDICTS, et le Spark nommé.
    const ligneServie = 'tr:has-text("servi.exemple.test")';
    assert.match(await page.textContent(ligneServie), /Servi/);
    assert.match(await page.textContent(ligneServie), /boutique/);
    const lignePerdue = 'tr:has-text("perdu.exemple.test")';
    assert.match(await page.textContent(lignePerdue), /Aucune route ne le sert/);

    // Une entrée SERVIE n'est pas désignable : le serveur la refuserait.
    assert.equal(await page.locator(`${ligneServie} input[type=checkbox]`).count(), 0);

    // On désigne la perdue, et la confirmation l'ÉNUMÈRE.
    await page.click(`${lignePerdue} input[type=checkbox]`);
    await page.click('[data-dns-nettoyer]');
    await page.waitForSelector('dialog.modale[open]', { timeout: 10000 });
    const confirmation = await page.textContent('dialog.modale[open]');
    assert.ok(confirmation.includes('perdu.exemple.test'));
    assert.ok(confirmation.includes('203.0.113.10'),
      'la valeur est montrée : c’est ce qui rend le geste relisable');

    // LE POINT QUI DÉCIDE (§38.8.3) : la condition est RECONSTATÉE au moment du
    // retrait. On fait changer l'enregistrement sous les doigts — exactement la
    // course que la règle protège — et le serveur refuse.
    dns.poser([...ZONE_INVENTAIRE.filter((r) => r.name !== 'perdu'),
               { name: 'perdu', type: 'A', data: '198.51.100.42' }]);
    await page.click('[data-engage="dns-nettoyage"]');
    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 15000 });
    assert.match(await page.textContent('dialog.modale[open] .refus'),
      /ne désigne pas cette Forge/);
    assert.ok(dns.enregistrements().some((r) => r.name === 'perdu'),
      'un refus ne doit RIEN retirer');

    // Remis dans l'état affiché, le retrait passe.
    dns.poser(ZONE_INVENTAIRE);
    await page.click('[data-engage="dns-nettoyage"]');
    await page.waitForSelector('#dns-resultat', { timeout: 20000 });
    const bilan = await page.textContent('#dns-resultat');
    assert.match(bilan, /1 retirée\(s\)/);
    assert.ok(!bilan.includes('refusée'), 'rien ne devait être refusé cette fois');
    assert.match(bilan, /TTL/, 'on ne promet jamais que le nom ne répond plus');

    // EFFET, constaté chez le fournisseur.
    const zone = dns.enregistrements();
    assert.ok(!zone.some((r) => r.name === 'perdu'), 'l’entrée perdue doit avoir disparu');
    assert.ok(zone.some((r) => r.name === 'servi'), 'la route servie ne bouge pas');
    assert.ok(zone.some((r) => r.type === 'MX'),
      'la messagerie n’est jamais emportée par un nettoyage d’ingress');
    assert.ok(zone.some((r) => r.name === 'nas'),
      'un A qui pointe ailleurs n’est jamais retiré');
  });
});

// --- SPK-88 · UNE RECETTE POSE AUSSI SA ROUTE (docs/DAT.md §38.6.4 bis) ----

test('une recette de site web pose sa ROUTE avant son enregistrement', async () => {
  await parcours('recette-avec-route', async () => {
    dns.poser([{ name: '', type: 'MX', data: '10 mail.exemple.test.', ttl: 3600 }]);
    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');
    await page.click('[data-ouvre="recette"]');
    await page.waitForSelector('dialog.modale[open] #recette-id', { timeout: 15000 });

    await page.selectOption('#recette-id', 'site-web');
    await page.selectOption('#recette-zone', 'staging.exemple.test');
    await page.fill('[data-param="domain"]', '');
    await page.check('[data-param="www"]'); // SPK-153 : deux routes demandées
    await page.fill('[data-param="address"]', '203.0.113.10');
    // §26.3 : le port ne se devine d'aucun enregistrement DNS.
    await page.fill('[data-param="port"]', '9300');
    await page.dispatchEvent('[data-param="port"]', 'change');

    // L'aperçu montre les ROUTES avant les enregistrements — l'ordre affiché est
    // l'ordre réel (§38.6.4 bis).
    //
    // On attend l'aperçu QUI PORTE LE PORT SAISI, et non la simple présence
    // d'une ligne de route : celle-ci est déjà là, tracée avant la saisie, et
    // s'y arrêter fait lire l'aperçu PRÉCÉDENT. Mesuré le 2026-09-08 — le
    // parcours passait, puis a rougi quand la campagne a changé de rythme, ce
    // qui est la signature d'une attente posée sur un signal déjà vrai (§29).
    await page.waitForFunction(
      () => document.querySelector('#recette-apercu')?.textContent.includes('port 9300'),
      null, { timeout: 15000 });
    const apercu = await page.textContent('#recette-apercu');
    assert.ok(apercu.includes('route staging.exemple.test'));
    assert.ok(apercu.includes('port 9300'));
    assert.ok(apercu.includes('à déclarer'));
    assert.ok(apercu.indexOf('route staging.exemple.test') < apercu.indexOf('@ A'),
      'la route se lit AVANT l’enregistrement');
    await capturer('spk88-recette-apercu', { hauteur: 1200 });

    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });
    const bilan = await page.textContent('#recette-resultat');
    assert.ok(bilan.includes('déclarée'), 'le sort de la ROUTE est rendu');
    assert.ok(bilan.includes('écrit'), 'celui de l’enregistrement aussi');
    await capturer('spk88-recette-compte-rendu', { hauteur: 1200 });

    // EFFET sur la Forge : les deux routes existent, sur le port demandé.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    for (const nom of ['staging.exemple.test', 'www.staging.exemple.test']) {
      const posee = corps.routes.find((r) => r.domain === nom);
      assert.ok(posee, `la route ${nom} doit exister`);
      assert.equal(posee.spark_name, 'boutique');
      assert.equal(posee.target_port, 9300);
    }
    // EFFET chez le fournisseur : les deux enregistrements aussi.
    const zone = dns.enregistrements('staging.exemple.test');
    assert.ok(zone.some((r) => r.name === '' && r.type === 'A'));
    assert.ok(zone.some((r) => r.name === 'www' && r.type === 'A'));
  });
});

test('une route déjà tenue par un AUTRE Spark est refusée, sans bloquer le reste', async () => {
  // §38.6.4 ter : la recette pose DEUX routes. Si l'une est déjà servie par un
  // autre Spark, la refuser tout entière punirait l'exploitant pour une moitié
  // de geste — et taire le refus lui ferait croire que le nom est à lui. Le
  // compte rendu NOMME donc le Spark qui la tient, et le reste passe.
  await parcours('recette-route-prise', async () => {
    // « crm-production » prend le nom nu ; « boutique » demandera la recette.
    await declarerRoute('crm-production', 'prise.exemple.test', '8080');

    await ouvrir('boutique', 'routes');
    await page.waitForSelector('#titre-routes');
    await page.click('[data-ouvre="recette"]');
    await page.waitForSelector('dialog.modale[open] #recette-id', { timeout: 15000 });
    await page.selectOption('#recette-id', 'site-web');
    await page.selectOption('#recette-zone', 'exemple.test');
    await page.fill('[data-param="domain"]', 'prise');
    // SPK-153 : la seconde route — celle qui passe — est le « www », demandé.
    await page.check('[data-param="www"]');
    await page.fill('[data-param="address"]', '203.0.113.10');
    await page.fill('[data-param="port"]', '9400');
    await page.dispatchEvent('[data-param="port"]', 'change');

    // SPK-149 : une ligne de route était DÉJÀ là — celle de l'aperçu composé
    // avant la saisie. S'y arrêter faisait cliquer sur l'aperçu précédent.
    await apercuDeLaSaisie();
    assert.ok((await page.textContent('#recette-apercu')).includes('route prise.exemple.test'));
    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });

    const bilan = await page.textContent('#recette-resultat');
    assert.match(bilan, /refusée/, 'le refus se lit');
    assert.match(bilan, /crm-production/,
      'le refus NOMME le Spark qui tient déjà le nom (§38.6.4 ter)');
    assert.match(bilan, /déclarée|déjà en place/,
      'la seconde route passe : un refus partiel n’annule pas le reste');
    await capturer('spk88-recette-refus-partiel', { hauteur: 1200 });

    // EFFET : le nom pris n'a PAS changé de Spark, et le `www` est bien à
    // « boutique ». C'est là que se verrait un refus mal borné.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    const prise = corps.routes.find((r) => r.domain === 'prise.exemple.test');
    assert.equal(prise.spark_name, 'crm-production', 'la route n’a pas été volée');
    assert.equal(prise.target_port, 8080, 'ni son port réécrit');
    const www = corps.routes.find((r) => r.domain === 'www.prise.exemple.test');
    assert.ok(www, 'la route qui n’était prise par personne doit être posée');
    assert.equal(www.spark_name, 'boutique');
  });
});

// --- SPK-149 · CE QUI EST ÉCRIT EST CE QUE L'APERÇU A MONTRÉ (DAT §38.6.6) -----

/** Ouvre la recette « site-web » sur « exemple.test », l'adresse tapée puis Tab :
 *  l'aperçu se compose sur un libellé vide, donc sur le domaine nu. C'est l'état
 *  exact d'où le défaut du 2026-10-06 partait. */
async function recetteSiteWebAuClavier() {
  await ouvrir('boutique', 'routes');
  await page.click('[data-ouvre="recette"]');
  await page.waitForSelector('dialog.modale[open] #recette-id', { timeout: 15000 });
  await page.selectOption('#recette-id', 'site-web');
  await page.selectOption('#recette-zone', 'exemple.test');
  await page.click('[data-param="address"]');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('203.0.113.10');
  await page.keyboard.press('Tab');
  await apercuDeLaSaisie();
}

/** Qui tient quel nom : la projection qui compte, sans les dates d'application. */
const tenues = (routes, noms) => Object.fromEntries(
  routes.filter((r) => noms.includes(r.domain)).map((r) => [r.domain, r.spark_name]));

test('un sous-domaine tapé puis écrit AUSSITÔT : rien ne part sur l’aperçu d’avant', async () => {
  // Le défaut signalé : « evoliz-mcp » déclarait les routes du domaine NU et
  // écrivait le DNS du sous-domaine. `change` part au clic, et l'écriture
  // prenait les routes de l'aperçu encore affiché — celui d'un libellé vide.
  await parcours('spk149-apercu-perime', async () => {
    await recetteSiteWebAuClavier();
    assert.ok((await page.textContent('#recette-apercu')).includes('route exemple.test'),
      'l’aperçu de départ vise le domaine nu : c’est lui qui était écrit à tort');
    const NU = ['exemple.test', 'www.exemple.test'];
    const { corps: avant } = await pile.lireSparkd('/v1/ingress');
    const zoneAvant = dns.enregistrements('exemple.test');

    // Le sous-domaine au clavier, et le clic SANS attendre : comme un exploitant.
    await page.click('[data-param="domain"]');
    await page.keyboard.type('evoliz-mcp');
    await page.click('[data-engage="recette"]');

    await page.waitForSelector('dialog.modale[open] .refus', { timeout: 10000 });
    assert.match(await page.textContent('dialog.modale[open] .refus'),
                 /Rien n'a été écrit : l'aperçu ne montrait pas encore votre dernière/);
    const { corps: apresClic } = await pile.lireSparkd('/v1/ingress');
    assert.deepEqual(apresClic.routes.map((r) => r.domain).sort(),
                     avant.routes.map((r) => r.domain).sort(), 'aucune route déclarée');
    assert.deepEqual(dns.enregistrements('exemple.test'), zoneAvant,
                     'aucun enregistrement écrit');

    // L'aperçu se relit sur la saisie, et le focus attend sur le bouton.
    await page.waitForFunction(() => document.querySelector('#recette-apercu')
      ?.textContent.includes('route evoliz-mcp.exemple.test'), null, { timeout: 15000 });
    await apercuDeLaSaisie();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-engage')),
                 'recette', 'le geste à refaire a le focus');
    assert.equal(await page.inputValue('[data-param="domain"]'), 'evoliz-mcp',
                 'la saisie survit au refus');
    await capturer('spk149-apercu-relu', { hauteur: 1300 });
    await capturer('spk149-apercu-relu-mobile', { largeur: 390, hauteur: 1300 });

    // Relu et vérifié : Entrée sur le bouton.
    await page.keyboard.press('Enter');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });
    const bilan = await page.textContent('#recette-resultat');
    assert.ok(bilan.includes('route evoliz-mcp.exemple.test'));
    assert.ok(!bilan.includes('www.evoliz-mcp'), 'sans la case, aucun « www » (SPK-153)');
    assert.ok(!bilan.includes('route exemple.test'), 'le domaine nu n’est pas visé');
    await capturer('spk149-compte-rendu', { hauteur: 1300 });

    // EFFETS : les routes et le DNS visent le MÊME nom ; le domaine nu n'a pas bougé.
    const { corps: apres } = await pile.lireSparkd('/v1/ingress');
    const r = apres.routes.find((x) => x.domain === 'evoliz-mcp.exemple.test');
    assert.ok(r, 'la route evoliz-mcp.exemple.test doit exister');
    assert.equal(r.spark_name, 'boutique');
    assert.deepEqual(tenues(apres.routes, NU), tenues(avant.routes, NU),
                     'aucune route du domaine nu n’a été déclarée ni changée');
    const zone = dns.enregistrements('exemple.test');
    assert.ok(zone.some((r) => r.name === 'evoliz-mcp' && r.type === 'A'));
  });
});

test('un sous-domaine à DEUX niveaux s’écrit dans la zone ; un niveau vide est refusé', async () => {
  await parcours('spk149-deux-niveaux', async () => {
    await recetteSiteWebAuClavier();

    // Un niveau vide : refusé à l'aperçu, en nommant la règle.
    await page.click('[data-param="domain"]');
    await page.keyboard.type('mcp..evoliz');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('#recette-apercu .refus')
      ?.textContent.includes('1 à 63 lettres, chiffres ou tirets'), null, { timeout: 15000 });
    await capturer('spk149-niveau-vide', { hauteur: 1300 });

    // Corrigé : deux niveaux, la zone en suffixe.
    await page.click('[data-param="domain"]');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('mcp.evoliz');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('#recette-apercu')
      ?.textContent.includes('route mcp.evoliz.exemple.test'), null, { timeout: 15000 });
    await apercuDeLaSaisie();
    const apercu = await page.textContent('#recette-apercu');
    assert.ok(!apercu.includes('www.mcp.evoliz'), 'sans la case, aucun « www » (SPK-153)');
    assert.ok(apercu.includes('mcp.evoliz A'), 'le nom relatif garde ses deux niveaux');
    await capturer('spk149-deux-niveaux-apercu', { hauteur: 1300 });

    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });
    await capturer('spk149-deux-niveaux-compte-rendu', { hauteur: 1300 });

    const { corps } = await pile.lireSparkd('/v1/ingress');
    const r = corps.routes.find((x) => x.domain === 'mcp.evoliz.exemple.test');
    assert.ok(r, 'la route mcp.evoliz.exemple.test doit exister');
    assert.equal(r.spark_name, 'boutique');
    const zone = dns.enregistrements('exemple.test');
    assert.ok(zone.some((r) => r.name === 'mcp.evoliz' && r.type === 'A'));
  });
});

// --- SPK-153 · LE « www » EST UNE OPTION, DÉCOCHÉE PAR DÉFAUT (DAT §38.6.4) ---

test('la case « www » est décochée ; cochée au clavier, l’aperçu le suit ; décochée, un seul nom est écrit', async () => {
  // Demandé le 2026-10-06 : la recette posait d'office le `www` du nom choisi,
  // sous un sous-domaine aussi, avec sa route. Décochée, elle ne pose que le
  // nom qu'on a tapé.
  await parcours('spk153-www-optionnel', async () => {
    await recetteSiteWebAuClavier();
    await page.click('[data-param="domain"]');
    await page.keyboard.type('vitrine');
    // Tab quitte le nom — l'aperçu se relit — et entre dans la case qui le suit.
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.param), 'www',
                 'la case suit le champ du nom dans l’ordre de tabulation');
    assert.equal(await page.isChecked('[data-param="www"]'), false, 'décochée à l’ouverture');
    // DESIGN_SYSTEM.md §6.10, MESURÉ (§13.3) : case de 24 px, ligne de 40 px au
    // moins, et un seul écart de 8 px — la marge des cases de modale ne s'ajoute
    // pas au `gap` du composant.
    const mesure = await page.evaluate(() => {
      const c = document.querySelector('[data-param="www"]').getBoundingClientRect();
      const ligne = document.querySelector('label.case[for="recette-p-www"]');
      const texte = ligne.querySelector('span').getBoundingClientRect();
      return { cote: c.width, haut: c.height, ligne: ligne.getBoundingClientRect().height,
               ecart: Math.round(texte.left - c.right) };
    });
    assert.deepEqual([mesure.cote, mesure.haut], [24, 24], 'la case mesure 24 px');
    assert.ok(mesure.ligne >= 40, `la ligne atteint la cible de 40 px (${mesure.ligne})`);
    assert.equal(mesure.ecart, 8, 'un seul écart entre la case et son libellé');
    await page.waitForFunction(() => document.querySelector('#recette-apercu')
      ?.textContent.includes('route vitrine.exemple.test'), null, { timeout: 15000 });
    await apercuDeLaSaisie();
    assert.ok(!(await page.textContent('#recette-apercu')).includes('www.vitrine'),
              'sans la case, l’aperçu ne montre aucun « www »');
    await capturer('spk153-sans-www', { hauteur: 1300 });
    await capturer('spk153-sans-www-mobile', { largeur: 390, hauteur: 1400 });

    // Espace coche : l'aperçu ajoute l'enregistrement ET la route du « www ».
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('#recette-apercu')
      ?.textContent.includes('route www.vitrine.exemple.test'), null, { timeout: 15000 });
    await apercuDeLaSaisie();
    assert.ok((await page.textContent('#recette-apercu')).includes('www.vitrine A'));
    assert.equal(await page.isChecked('[data-param="www"]'), true);
    await capturer('spk153-avec-www', { hauteur: 1300 });
    await capturer('spk153-avec-www-mobile', { largeur: 390, hauteur: 1400 });

    // Espace décoche : l'aperçu les retire, et c'est cet état qui est écrit.
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !document.querySelector('#recette-apercu')
      ?.textContent.includes('www.vitrine'), null, { timeout: 15000 });
    await apercuDeLaSaisie();
    await page.click('[data-engage="recette"]');
    await page.waitForSelector('#recette-resultat', { timeout: 20000 });
    const bilan = await page.textContent('#recette-resultat');
    assert.ok(bilan.includes('route vitrine.exemple.test'));
    assert.ok(!bilan.includes('www.vitrine'), 'le compte rendu ne porte aucun « www »');
    await capturer('spk153-compte-rendu', { hauteur: 1300 });

    // EFFETS : une route et un enregistrement, pour le seul nom tapé.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    assert.equal(corps.routes.find((r) => r.domain === 'vitrine.exemple.test')?.spark_name,
                 'boutique');
    assert.ok(!corps.routes.some((r) => r.domain === 'www.vitrine.exemple.test'),
              'aucune route « www » déclarée');
    const zone = dns.enregistrements('exemple.test');
    assert.ok(zone.some((r) => r.name === 'vitrine' && r.type === 'A'));
    assert.ok(!zone.some((r) => r.name === 'www.vitrine'), 'aucun « www » chez le fournisseur');
  });
});

// --- SPK-89 · CORRIGER LA CIBLE D'UNE ROUTE (docs/DAT.md §18.3 ter) --------

test('le port d’une route se CORRIGE, sans que la route change d’identité', async () => {
  await parcours('route-corriger-port', async () => {
    await declarerRoute('boutique', 'a-corriger.exemple.test', '8080');
    const { corps: avant } = await pile.lireSparkd('/v1/ingress');
    const ancienne = avant.routes.find((r) => r.domain === 'a-corriger.exemple.test');
    assert.equal(ancienne.target_port, 8080);

    await ouvrir('boutique', 'routes');
    await page.click(`${ligneRoute('a-corriger.exemple.test')} [data-modifie-route]`);
    await page.waitForSelector('dialog.modale[open] #edit-port', { timeout: 10000 });
    // Le domaine est montré et NON saisissable : il identifie la route.
    assert.equal(await page.inputValue('#edit-domaine'), 'a-corriger.exemple.test');
    assert.equal(await page.getAttribute('#edit-domaine', 'readonly'), '');
    // Les valeurs viennent de la route AFFICHÉE, pas de champs vides.
    assert.equal(await page.inputValue('#edit-port'), '8080');
    await capturer('spk89-route-modale-modifier');
    await capturer('spk89-route-modale-modifier-mobile', { largeur: 390, hauteur: 844 });

    await page.fill('#edit-port', '9500');
    await page.click('[data-engage="route-edition"]');
    await page.waitForFunction(
      () => !document.querySelector('#route-edition[open]'), null, { timeout: 15000 });

    // EFFET : la route est LA MÊME, sur un autre port.
    const { corps: apres } = await pile.lireSparkd('/v1/ingress');
    const corrigee = apres.routes.find((r) => r.domain === 'a-corriger.exemple.test');
    assert.equal(corrigee.target_port, 9500);
    assert.equal(corrigee.id, ancienne.id, 'la route garde son identité');
    assert.equal(corrigee.spark_name, 'boutique');
    // §18.5 : l'écart reste visible — la route corrigée repasse « non
    // appliquée » jusqu'à la réconciliation, et l'écran ne le cache pas.
    // La capture attend la ligne CORRIGÉE à l'écran : prise aussitôt, elle ne
    // montrait que le squelette de chargement de la repeinture.
    await page.waitForSelector(`${ligneRoute('a-corriger.exemple.test')}:has-text("port 9500")`,
                               { timeout: 15000 });
    await capturer('spk89-route-corrigee', { hauteur: 1200 });
  });
});

// --- SPK-83 · AFFECTER UNE ENTRÉE TROUVÉE (docs/DAT.md §38.8.5 bis) --------

test('une entrée trouvée s’AFFECTE à un Spark, sans rien écrire dans la zone', async () => {
  await parcours('dns-affecter', async () => {
    dns.poser([
      { name: 'a-terminer', type: 'A', data: '203.0.113.10' },
      { name: '', type: 'MX', data: '10 mail.exemple.test.', ttl: 3600 },
    ]);
    const avant = dns.recus().length;

    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('.onglet[href="#/forge/dns"]', { timeout: 15000 });
    await page.click('.onglet[href="#/forge/dns"]');
    await page.waitForSelector('table tbody tr', { timeout: 15000 });

    const ligne = 'tr:has-text("a-terminer.exemple.test")';
    assert.match(await page.textContent(ligne), /Aucune route ne le sert/);

    await page.click(`${ligne} [data-dns-affecter]`);
    await page.waitForSelector('dialog.modale[open] #affect-spark', { timeout: 10000 });
    // Le geste DIT qu'il ne touche pas la zone.
    assert.match(await page.textContent('dialog.modale[open]'),
      /Rien ne sera écrit dans la zone/);
    assert.equal(await page.inputValue('#affect-domaine'), 'a-terminer.exemple.test');

    await page.selectOption('#affect-spark', 'boutique');
    await page.fill('#affect-port', '9100');
    await page.click('[data-engage="dns-affectation"]');

    // §38.8.5 bis : l'écran ouvre les ROUTES du Spark. La route vient d'être
    // posée, et sa place est dans la facette qui la porte.
    await page.waitForSelector('#titre-routes', { timeout: 20000 });
    assert.match(page.url(), /#\/sparks\/boutique\/routes$/);
    await page.waitForSelector('li:has-text("a-terminer.exemple.test")', { timeout: 15000 });
    // Et son état DNS y est relevé (§38.9.1) : ce nom pointe bien ici.
    await page.waitForSelector('li:has-text("a-terminer.exemple.test") .badge--success',
                               { timeout: 20000 });
    assert.match(await page.textContent('li:has-text("a-terminer.exemple.test")'),
                 /DNS ici/);

    // EFFET, constaté chez le fournisseur : la zone n'a pas bougé d'un octet.
    assert.equal(dns.recus().length, avant,
      'affecter ne doit envoyer AUCUNE écriture au fournisseur DNS');
    assert.ok(dns.enregistrements().some((r) => r.name === 'a-terminer'));
    assert.ok(dns.enregistrements().some((r) => r.type === 'MX'));

    // EFFET, constaté sur la Forge : la route existe vraiment.
    const { corps } = await pile.lireSparkd('/v1/ingress');
    const posee = corps.routes.find((r) => r.domain === 'a-terminer.exemple.test');
    assert.ok(posee, 'la route doit exister dans le registre');
    assert.equal(posee.spark_name, 'boutique');
    assert.equal(posee.target_port, 9100);
  });
});

test('affecter un domaine DÉJÀ routé est refusé DANS la modale', async () => {
  await parcours('dns-affecter-refus', async () => {
    dns.poser([{ name: 'deja-pris', type: 'A', data: '203.0.113.10' }]);
    // La route existe déjà, déclarée depuis le parcours canonique.
    await declarerRoute('boutique', 'deja-pris.exemple.test', '8095');

    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('.onglet[href="#/forge/dns"]', { timeout: 15000 });
    await page.click('.onglet[href="#/forge/dns"]');
    await page.waitForSelector('table tbody tr', { timeout: 15000 });

    // Servie, donc aucune issue : il n'y a rien à terminer.
    const ligne = 'tr:has-text("deja-pris.exemple.test")';
    assert.match(await page.textContent(ligne), /Servi/);
    assert.equal(await page.locator(`${ligne} [data-dns-affecter]`).count(), 0,
      'une entrée servie n’offre pas d’affectation');
  });
});

// --- SPK-67 · LE CONTRAT D'ÉCHEC DU PILOTE (docs/DAT.md §12.1.4) -----------

test('un geste ORDINAIRE sur une cellule disparue est refusé DANS la modale', async () => {
  await parcours('cellule-absente-instantane', async () => {
    // Ce parcours passe AVANT celui de SPK-36 : « orphelin » y est encore
    // « arrêté », et c'est l'état qui décide. L'écran n'offre alors que
    // « Démarrer » et « Supprimer » — pas « Reprendre », qui n'apparaît qu'en
    // panne. Un refus qui nommerait « Reprendre » enverrait donc chercher un
    // bouton absent (DESIGN_SYSTEM.md §1.5 bis).
    await ouvrir('orphelin', 'instantanes');
    await page.click('button:has-text("Prendre un instantané")');
    await page.waitForSelector('dialog[open] input', { timeout: 10000 });
    await page.keyboard.type('avant-mise-a-jour');
    await page.click('button:has-text("Prendre l\u2019instantané")');

    // §6.27 : le refus s'affiche DANS la modale, près du bouton d'engagement.
    // Une modale qui se refermerait ferait perdre la saisie ET cacherait la
    // raison — les deux à la fois.
    await page.waitForFunction(
      () => /a disparu/.test(document.querySelector('dialog[open]')?.innerText ?? ''),
      null, { timeout: 15000 });

    const modale = await page.textContent('dialog[open]');
    assert.match(modale, /orphelin/, 'le refus NOMME le Spark');
    assert.match(modale, /reconstruite/, 'et dit ce qu\'on peut faire');
    assert.doesNotMatch(modale, /« Reprendre »/,
      'il ne nomme pas un bouton que cet écran n\'offre pas');

    const saisie = await page.inputValue('dialog[open] input');
    assert.equal(saisie, 'avant-mise-a-jour', '§6.27 : la saisie SURVIT au refus');

    // §1.3 : aucun succès simulé. L'instantané n'existe ni à l'écran ni côté
    // sparkd — et c'est le second qui fait foi.
    await page.click('button:has-text("Annuler")');
    const { corps } = await pile.lireSparkd('/v1/sparks/orphelin/snapshots');
    assert.deepEqual(corps.snapshots ?? [], [],
      'un geste refusé ne laisse RIEN derrière lui');

    // La borne du §12.1.4 : cette route n'a posé aucun état transitoire, donc
    // elle refuse sans rien écrire. Lire ou tenter un geste ordinaire ne met
    // pas le Spark en panne — seul le cycle de vie le fait, et le parcours
    // suivant le montre.
    const { corps: fiche } = await pile.lireSparkd('/v1/sparks/orphelin');
    assert.equal(fiche.state, 'stopped', 'l\'état n\'a pas bougé');
    assert.equal(fiche.last_error, null, 'et rien n\'est écrit sur sa fiche');
  });
});

// --- SPK-36 · PERTE DE LA CELLULE (docs/DAT.md §14.6, CONTINGENCE §4.5) ---

test('démarrer un Spark dont la cellule a disparu le laisse MANŒUVRABLE', async () => {
  await parcours('cellule-perdue', async () => {
    // Mesuré sur la Forge de validation le 2026-08-21, et atteignable ICI en un
    // seul clic sur un Spark seedé : ce geste rendait 500, et laissait le Spark
    // en « starting », `allowed_commands` VIDE, `last_error` nul. Un état
    // transitoire dont on ne sort plus, sans commande et sans raison — l'écran
    // montrait un démarrage qui n'aboutirait jamais (DESIGN_SYSTEM.md §1.3),
    // aucune commande alors que deux existaient (§9.9), et une absence que rien
    // ne nommait (§14.5).
    //
    // `orphelin` est seedé comme la reproduction fidèle de l'évènement du
    // 2026-08-19 : sa ligne est écrite par le vrai chemin, son instance est
    // retirée du pilote. C'est le fantôme du §4.1, tel quel.
    await ouvrir('orphelin');
    assert.ok(await page.$('[data-commande="start"]'),
      '§1.4 : la commande EXISTE, c\'est le serveur qui refusera — pas l\'écran');

    await page.click('[data-commande="start"]');
    // On attend l'état RÉEL relu par la console, pas un message fugace :
    // `lancer()` relit la fiche plutôt que d'afficher le refus, et c'est la
    // fiche qui doit porter la raison.
    await page.waitForFunction(
      () => document.querySelector('[data-commande="retry"]') !== null,
      null, { timeout: 20000 });

    const entete = await page.textContent('.entete-entite');
    assert.match(entete, /Dernière erreur/, '§14.5 : l\'absence est NOMMÉE');
    assert.match(entete, /cellule/i, 'la raison dit ce qui a disparu');
    assert.match(entete, /orphelin/, 'et de quel Spark il s\'agit');
    assert.doesNotMatch(entete, /\/1\.0\//,
      '§20 : aucun chemin de l\'API interne d\'Incus sous les yeux de l\'exploitant');

    // Les DEUX remèdes annoncés par le contrôle REG-FANTOME sont offerts, et
    // c'est tout l'objet du correctif : l'ancien comportement n'en offrait
    // aucun.
    assert.ok(await page.$('[data-commande="retry"]'), '« Reprendre » doit être offert');
    assert.ok(await page.$('[data-commande="delete"]'), '« Supprimer » doit rester offert');

    // EFFET côté sparkd : la panne est nommée et l'état n'est plus transitoire.
    const { corps } = await pile.lireSparkd('/v1/sparks/orphelin');
    assert.equal(corps.state, 'error', 'surtout pas un état transitoire sans issue');
    assert.equal(corps.transient, false);
    assert.ok(corps.last_error, 'la raison est PERSISTÉE, pas seulement affichée');
    assert.deepEqual(corps.allowed_commands.sort(), ['delete', 'retry']);

    // On ne clique PAS « Reprendre » : la reconstruction recréerait la cellule,
    // et le parcours suivant a besoin de ce Spark SANS instance pour éprouver
    // SPK-52. Les deux parcours racontent ensemble le §4.5 — ici le refus qui
    // laisse manœuvrable, là l'autre remède qui aboutit. La reconstruction
    // elle-même est éprouvée en unité, et elle a été JOUÉE sur la Forge.
  });
});

// --- SUPPRESSION D'UN SPARK SANS INSTANCE (SPK-52, docs/DAT.md §14.5) ------

test('supprimer un Spark dont l’instance a disparu RÉUSSIT depuis la console', async () => {
  await parcours('suppression-orphelin', async () => {
    // Mesuré le 2026-08-19 : ce geste rendait 502, la ligne restait au registre
    // et pesait dans l'admission. Le seul recours était d'ouvrir la base.
    const { corps: avant } = await pile.lireSparkd('/v1/forge');
    const placeAvant = avant.pools.memory.allocated;

    await ouvrir('orphelin');
    await page.waitForSelector('.entete-entite');
    await page.click('[data-commande="delete"]');
    await page.waitForSelector('[data-confirme]', { timeout: 10000 });

    // RÉVISÉ le 2026-08-20 par SPK-63 (§6.23) : la suppression exige désormais
    // qu'on FRAPPE le nom. Le parcours cliquait directement — ce qui prouvait la
    // suppression, mais ne pouvait plus aboutir. On frappe donc, comme un
    // exploitant, et le clavier fait foi.
    await page.fill('[data-frappe="delete"]', 'orphelin');
    await page.click('[data-confirme]');

    // On revient à la liste, et le Spark n'y est plus.
    await page.waitForSelector('tbody a', { timeout: 20000 });
    await page.waitForFunction(
      () => ![...document.querySelectorAll('tbody a')].some((a) => a.textContent.trim() === 'orphelin'),
      null, { timeout: 20000 });

    // EFFET côté sparkd : la ligne est partie ET la place est rendue (§14.4).
    const { status } = await pile.lireSparkd('/v1/sparks/orphelin');
    assert.equal(status, 404);
    const { corps: apres } = await pile.lireSparkd('/v1/forge');
    assert.ok(apres.pools.memory.allocated < placeAvant,
      'la mémoire du Spark disparu doit retourner au pool');

    // L'ÉCART reste lisible : le journal le dit en toutes lettres (§14.5).
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=200');
    const marquee = journal.entries.find((e) => e.action === 'spark.delete'
      && /ABSENTE/.test(e.message ?? ''));
    assert.ok(marquee, 'la suppression d’une instance absente ne se lit pas comme une autre');
    assert.ok(marquee.message.includes('admission'));
  });
});

// --- SPK-90 · SUPPRIMER UN SPARK EN MARCHE (docs/DAT.md §5.3, §5.4) --------
//
// @verifies docs/BACKLOG.md#SPK-90 · docs/DAT.md §5.3 (le corps d'Incus fait
//           autorité), §5.4 (l'arrêt fait partie de la suppression), §14.4 (ce
//           qui est rendu l'est entièrement) · manuel M10

test('supprimer un Spark EN MARCHE aboutit, sans l’arrêter d’abord soi-même', async () => {
  // Mesuré le 2026-09-02 sur la Forge : le geste rendait « Client error '400
  // Bad Request' » et un lien vers MDN, parce que le pilote envoyait un `DELETE`
  // sans arrêter la cellule. C'est le cas ORDINAIRE — un Spark qu'on supprime
  // tourne presque toujours —, et il n'était couvert par aucun parcours.
  //
  // Le Spark est créé PAR L'ÉCRAN et détruit dans le même parcours : le §29.2
  // veut la pile rendue à l'état du seed, et supprimer un Spark seedé priverait
  // les parcours suivants de ce qu'ils éprouvent.
  await parcours('suppression-en-marche', async () => {
    const { corps: avant } = await pile.lireSparkd('/v1/forge');
    const placeAvant = avant.pools.memory.allocated;

    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });
    await page.fill('#name', 'ephemere');
    await page.click('button[type="submit"]');
    await page.waitForSelector('.entete-entite', { timeout: 20000 });

    // Appliquer puis démarrer : on veut une cellule qui TOURNE, sans quoi la
    // preuve retomberait sur le cas déjà couvert du Spark arrêté.
    await page.click('[data-commande="apply"]');
    await page.waitForSelector('[data-commande="start"]', { timeout: 30000 });
    await page.click('[data-commande="start"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="stop"]') !== null,
      null, { timeout: 30000 });
    const { corps: enMarche } = await pile.lireSparkd('/v1/sparks/ephemere');
    assert.equal(enMarche.state, 'running', 'le parcours doit partir d’un Spark qui TOURNE');

    // Le geste : on ne l'arrête PAS. L'arrêt appartient à la suppression (§5.4).
    await page.click('[data-commande="delete"]');
    await page.waitForSelector('[data-frappe="delete"]', { timeout: 10000 });
    await page.fill('[data-frappe="delete"]', 'ephemere');
    await page.click('[data-confirme]');

    await page.waitForSelector('tbody a', { timeout: 30000 });
    await page.waitForFunction(
      () => ![...document.querySelectorAll('tbody a')]
        .some((a) => a.textContent.trim() === 'ephemere'),
      null, { timeout: 30000 });

    // EFFET côté sparkd : la ligne est partie, et la place est intégralement
    // rendue (§14.4) — pas seulement l'écran qui l'oublie.
    const { status } = await pile.lireSparkd('/v1/sparks/ephemere');
    assert.equal(status, 404);
    const { corps: apres } = await pile.lireSparkd('/v1/forge');
    assert.equal(apres.pools.memory.allocated, placeAvant,
      'la mémoire du Spark supprimé doit revenir exactement au pool');

    // Le journal porte le passage par « deleting » : c'est là qu'on lira, le
    // jour où une suppression échoue, si elle a seulement été tentée.
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=200');
    const siennes = journal.entries.filter((e) => (e.message ?? '').includes('ephemere'));
    assert.ok(siennes.some((e) => e.action === 'spark.delete' && e.result === 'ok'),
      'la suppression aboutie doit se lire au journal');
  });
});

// --- SPK-63 · FRAPPER LE NOM (§6.23) ---------------------------------------

test('sans la frappe du nom, la suppression ne s’engage PAS', async () => {
  await parcours('suppression-frappe', async () => {
    // §6.23 : une confirmation ordinaire prouve qu'on a VU l'écran ; frapper le
    // nom prouve qu'on a lu LEQUEL. C'est la seule différence qui compte quand
    // on a sélectionné le mauvais Spark.
    await ouvrir('boutique');
    await page.waitForSelector('.entete-entite');
    await page.click('[data-commande="delete"]');
    await page.waitForSelector('[data-frappe="delete"]', { timeout: 10000 });

    // §6.22 et §14.3 : le focus entre dans le CHAMP, pas sur un bouton inerte.
    const focalise = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-frappe'));
    assert.equal(focalise, 'delete');

    // §9.9 : le bouton est PRÉSENT et désactivé — le faire disparaître ferait
    // croire que le produit ne sait pas supprimer.
    const engage = () => page.$eval('[data-confirme]', (b) => b.disabled);
    assert.equal(await engage(), true, 'rien de frappé : rien n’est engageable');

    // Un nom APPROCHANT n'engage pas. La casse ne suffit pas non plus : deux
    // Sparks qui ne diffèrent que par elle existent.
    for (const approche of ['bouti', 'BOUTIQUE', 'boutique ']) {
      await page.fill('[data-frappe="delete"]', approche);
      assert.equal(await engage(), true, approche);
    }

    // Et rien n'a été tenté : ce n'est pas une erreur, donc pas de rouge.
    assert.equal(await page.$$eval('.refus', (l) => l.length), 0);

    // Le nom EXACT engage.
    await page.fill('[data-frappe="delete"]', 'boutique');
    assert.equal(await engage(), false);

    // On ANNULE : le Spark doit être intact, et c'est `sparkd` qui le dit.
    await page.click('[data-annule]');
    await page.waitForFunction(
      () => !document.querySelector('[data-frappe="delete"]'), { timeout: 10000 });
    const { status } = await pile.lireSparkd('/v1/sparks/boutique');
    assert.equal(status, 200, 'une confirmation annulée n’a rien supprimé');

    // Rouvrir REPART à vide : garder la frappe précédente rendrait la suivante
    // engageable sans avoir rien lu.
    await page.click('[data-commande="delete"]');
    await page.waitForSelector('[data-frappe="delete"]', { timeout: 10000 });
    assert.equal(await page.$eval('[data-frappe="delete"]', (c) => c.value), '');
    assert.equal(await engage(), true);
    await page.click('[data-annule]');
  });
});

// --- LE TERMINAL (SPK-43, docs/DAT.md §37.4) -------------------------------

test('entrer dans le terminal ANSI, écrire, coller, répondre à DSR, redimensionner et quitter', async () => {
  // LE parcours de la DoD. Le transport est doublé (§37.4.2 bis) : un relai
  // brut renvoie les octets, donc la boucle complète — vraie grille xterm,
  // touches, collage, flux, réponse terminal et sortie — est celle de la
  // production, seule la commande lancée change.
  await parcours('terminal', async () => {
    await ouvrir('crm-production', 'terminal');
    await page.waitForSelector('#titre-terminal');

    // Il n'y a pas de champ parallèle : ce serait lui qui volerait les touches
    // de contrôle, la sélection et le collage à l'émulateur.
    assert.equal(await page.$('#terminal-entree'), null);

    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });
    const grille = page.locator('.terminal--emulateur .xterm-helper-textarea');
    await grille.waitFor({ state: 'attached', timeout: 20000 });

    // Une commande, au CLAVIER, et sa réponse : elle traverse la vraie grille.
    await grille.pressSequentially('bonjour depuis le parcours');
    await grille.press('Enter');
    await page.waitForFunction(
      () => document.querySelector('.xterm-rows')?.innerText.includes('bonjour depuis le parcours'),
      null, { timeout: 20000 });

    // Un collage est lui aussi livré à xterm, pas à un champ caché.
    const coller = (texte) => grille.evaluate((element, valeur) => {
      const pressePapier = new DataTransfer();
      pressePapier.setData('text/plain', valeur);
      element.dispatchEvent(new ClipboardEvent('paste', {
        bubbles: true, cancelable: true, clipboardData: pressePapier,
      }));
    }, texte);
    await coller('collage direct');
    await page.waitForFunction(
      () => document.querySelector('.xterm-rows')?.innerText.includes('collage direct'),
      null, { timeout: 20000 });

    // Une touche de contrôle part par le même flux ; le vrai terminal répond à
    // CSI 6n. Le relai réémet la demande et xterm produit alors son rapport CPR.
    const entreeDeTerminal = (requete) => {
      if (!requete.url().includes('/api/terminal/entree')) return null;
      try { return JSON.parse(requete.postData() ?? '').data; } catch { return null; }
    };
    const controle = page.waitForRequest((requete) => entreeDeTerminal(requete) === '\f',
                                          { timeout: 10000 });
    await grille.press('Control+L');
    await controle;
    const dsr = page.waitForRequest((requete) => /^\x1b\[\d+;\d+R$/.test(
      entreeDeTerminal(requete) ?? ''), { timeout: 10000 });
    await coller('\u001b[6n');
    await dsr;
    assert.equal(await page.locator('#terminal-sortie').evaluate(
      (element) => element.innerText.includes('\u001b[')), false,
    'une séquence ANSI reste interprétée, jamais rendue comme texte brut');

    // xterm publie sa géométrie au PTY. Le corps ne contient aucun `stty` : le
    // programme distant déjà ouvert recevra son SIGWINCH réel.
    const taille = page.waitForRequest((requete) =>
      requete.url().includes('/api/terminal/taille'), { timeout: 10000 });
    await page.setViewportSize({ width: 1200, height: 1000 });
    const requeteTaille = await taille;
    const dimensions = JSON.parse(requeteTaille.postData());
    assert.ok(dimensions.rows > 0 && dimensions.cols > 0);
    assert.ok(!requeteTaille.postData().includes('stty'));

    // EFFET côté sparkd : le journal porte l'OUVERTURE, et rien de ce qui a été
    // tapé (§37.5).
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=200');
    const ouverture = journal.entries.find((e) => e.action === 'spark.terminal_open');
    assert.ok(ouverture, 'l’ouverture doit être au journal');
    assert.ok(!JSON.stringify(journal.entries).includes('bonjour depuis le parcours'),
      'AUCUNE frappe ne doit atteindre le journal');

    // Quitter : la session se ferme et le distant meurt.
    await page.click('[data-terminal="fermer"]');
    await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 20000 });

    const { corps: apres } = await pile.lireSparkd('/v1/audit?limit=200');
    const fermeture = apres.entries.find((e) => e.action === 'spark.terminal_close');
    assert.ok(fermeture, 'la fermeture doit être au journal, avec sa durée');
    assert.match(fermeture.message, /après \d+ s/);
  });
});

test('changer de page NE TUE PLUS la session, et le widget la montre', async () => {
  // SPK-75 · §37.4.2 RÉVISÉ. C'est LE reproche qui a ouvert l'unité : le
  // travail était perdu au moindre changement de page. Regarder le journal
  // pendant qu'une commande tourne ne doit plus tuer la commande.
  await parcours('terminal-survit-a-la-navigation', async () => {
    await ouvrir('boutique', 'terminal');
    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

    // On CHANGE d'onglet, sans rien fermer.
    await page.click('.onglet[href$="/journal"]');
    await page.waitForSelector('.onglet[href$="/journal"][aria-current="page"]',
                               { timeout: 10000 });

    // La session vit toujours, côté HÔTE — constaté, pas supposé.
    await page.waitForFunction(async () => {
      const r = await fetch('/api/terminal/sessions');
      return (await r.json()).sessions.length === 1;
    }, null, { timeout: 10000 });

    // …et le widget la montre, sur une route qui n'est pas celle du terminal.
    await ouvrirWidget();
    const ligne = page.locator('.widget-inv__ligne').filter({ hasText: 'boutique' }).first();
    await ligne.waitFor({ timeout: 10000 });
    assert.match(await ligne.textContent(), /shell ouvert/);

    // On y REVIENT par le widget, et on retrouve sa grille.
    await ligne.locator('[data-widget-spark="boutique"]').click();
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

    await replierWidget();
    await page.locator('[data-terminal="fermer"]').click();
    await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 15000 });
  });
});

test('la session se RETROUVE après un rechargement de la page', async () => {
  // SPK-75 · §37.4.8 : faire survivre un shell sans savoir le retrouver ne
  // ferait que le cacher. Le rechargement est le cas qui le prouve.
  await parcours('terminal-reprise-apres-rechargement', async () => {
    await ouvrir('boutique', 'terminal');
    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.entete-entite', { timeout: 20000 });

    // La grille est REPRISE, pas rouverte : une seule session côté hôte.
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });
    const listees = await page.evaluate(async () =>
      (await (await fetch('/api/terminal/sessions')).json()).sessions);
    assert.equal(listees.length, 1, 'aucune seconde session n’a été ouverte');

    await replierWidget();
    await page.locator('[data-terminal="fermer"]').click();
    await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 15000 });
  });
});

test('passer au terminal d’un autre Spark NE TUE PLUS le premier', async () => {
  await parcours('terminal-changement-spark', async () => {
    await ouvrir('boutique', 'terminal');
    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

    // Les deux destinations finissent par `/terminal` : la fenêtre suit bien le
    // second Spark, mais le shell du premier CONTINUE (SPK-75).
    await page.evaluate(() => { location.hash = '#/sparks/crm-production/terminal'; });
    await page.waitForFunction(
      () => document.querySelector('.entete-entite')?.textContent.includes('crm-production'),
      null, { timeout: 20000 });
    await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 20000 });

    const listees = await page.evaluate(async () =>
      (await (await fetch('/api/terminal/sessions')).json()).sessions);
    assert.equal(listees.length, 1, 'le shell de « boutique » vit encore');
    assert.equal(listees[0].spark, 'boutique');

    // Le widget le montre, alors qu'on regarde un AUTRE Spark.
    await ouvrirWidget();
    const ligne = page.locator('.widget-inv__ligne').filter({ hasText: 'boutique' }).first();
    assert.match(await ligne.textContent(), /shell ouvert/);

    await ligne.locator('[data-session-close]').click();
    await ligne.locator('[data-session-close-confirm]').click();
    await page.waitForFunction(async () =>
      (await (await fetch('/api/terminal/sessions')).json()).sessions.length === 0,
      null, { timeout: 15000 });
  });
});

test('déplier un Spark relève SES conteneurs, et n’interroge aucun autre', async () => {
  // SPK-75 · §37.4.8 : le §37.6 tient — un Spark qu'on ne regarde pas n'est
  // jamais interrogé. Interroger Docker en boucle sur chaque Spark ferait
  // tourner une commande en continu chez chaque locataire.
  await parcours('widget-conteneurs', async () => {
    await accueil();
    await ouvrirWidget();

    // §F.4 du runbook : ce parcours déplie « postgres-dedie » et NON
    // « crm-production », qui est le Spark des parcours Docker. Déplier lance un
    // relevé sur la même route qu'eux ; les tenir sur deux Sparks distincts
    // garde les deux familles indépendantes, quoi qu'elles gagnent plus tard.
    const cible = page.locator('.widget-inv__ligne').filter({ hasText: 'postgres-dedie' }).first();
    await cible.waitFor({ timeout: 10000 });
    assert.equal(await page.locator('[data-widget-conteneur]').count(), 0,
      'aucun conteneur n’est listé tant que rien n’est déplié');

    await page.locator('[data-widget-deplier="postgres-dedie"]').click();
    await page.waitForSelector('[data-widget-conteneur="postgres-dedie"]', { timeout: 20000 });

    // Le Spark voisin n'a rien demandé.
    assert.equal(await page.locator('[data-widget-conteneur="crm-production"]').count(), 0);

    // Replier arrête le relevé.
    await page.locator('[data-widget-deplier="postgres-dedie"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-widget-conteneur]').length === 0,
      null, { timeout: 10000 });
  });
});

test('le registre retrouve deux sessions, en reprend une et ferme explicitement la bonne', async () => {
  await parcours('registre-sessions', async () => {
    // Première fenêtre : un shell de Spark, ouvert par l'interface.
    await ouvrir('crm-production', 'terminal');
    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

    // Seconde fenêtre : le shell du conteneur. Les deux doivent rester vivants
    // et être décrits par le même registre local, sans jamais lire leur sortie.
    const autre = await navigateur.newPage();
    autre.on('console', (m) => {
      if (['error', 'warning'].includes(m.type()) && !JOURNAL_RESEAU.test(m.text())) {
        bruits.push(`[registre/${m.type()}] ${m.text()}`);
      }
    });
    autre.on('pageerror', (e) => bruits.push(`[registre/pageerror] ${e.message}`));
    try {
      await autre.setViewportSize({ width: 1440, height: 1000 });
      await autre.goto(pile.base, { waitUntil: 'domcontentloaded' });
      await autre.waitForSelector('tbody a', { timeout: 20000 });
      await autre.click('tbody a:has-text("crm-production")');
      await autre.waitForSelector('.entete-entite', { timeout: 10000 });
      await autre.click('.onglet[href$="/docker"]');
      await autre.waitForSelector('tbody tr', { timeout: 15000 });
      await autre.click('button[data-conteneur="helo-web-1"]');
      await autre.waitForSelector('button[data-docker="terminal"]', { timeout: 10000 });
      await autre.click('button[data-docker="terminal"]');
      await autre.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

      await ouvrirWidget();
      // Le widget déplie le Spark pour montrer le conteneur qui porte le shell.
      await page.locator('[data-widget-deplier="crm-production"]').click();
      await page.waitForSelector('[data-widget-conteneur="crm-production"]', { timeout: 20000 });
      await page.waitForFunction(
        () => document.querySelectorAll('[data-vivante="oui"]').length === 2,
        null, { timeout: 15000 });

      const inventaire = await page.textContent('.widget-inv');
      assert.match(inventaire, /crm-production/);
      assert.match(inventaire, /helo-web-1/);
      assert.ok(!/bonjour depuis le parcours|collage direct/.test(inventaire),
        'le widget ne réutilise jamais la sortie de terminal (§37.5)');

      // La fermeture est confirmée et vise la ligne Spark, pas le conteneur.
      const ligneSpark = page.locator('.widget-inv__ligne')
        .filter({ has: page.locator('[data-widget-spark="crm-production"]') });
      await ligneSpark.locator('[data-session-close]').click();
      await ligneSpark.locator('[data-session-close-confirm]').click();
      await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 15000 });
      await page.waitForFunction(
        () => document.querySelectorAll('[data-vivante="oui"]').length === 1,
        null, { timeout: 15000 });
      assert.ok(await autre.$('[data-terminal="fermer"]'),
        'fermer une ligne ne tue pas le terminal du conteneur voisin');

      // La ligne restante se sélectionne : la première grille reprend la vraie
      // session conteneur sans produire de troisième shell.
      // Trois conteneurs sont listés : on vise CELUI qui porte le shell.
      await page.locator('[data-widget-conteneur="crm-production"][data-conteneur="helo-web-1"]')
        .click();
      await page.waitForSelector('[data-terminal="fermer"]', { timeout: 15000 });
      assert.match(await page.textContent('.bandeau-terminal'), /Conteneur/);
    } finally {
      await autre.locator('[data-terminal="fermer"]').click().catch(() => {});
      await autre.close();
      // La sélection a pu recevoir la fin de l'autre vue ; quitter la première
      // ne doit laisser aucune session du parcours suivant.
      await page.locator('[data-terminal="fermer"]').click().catch(() => {});
    }
  });
});

test('un Spark sans CELLULE nomme ce qui manque', async () => {
  // §37.2 : l'écran ne rend ni onglet vide, ni erreur technique. « analytics »
  // est déclaré mais jamais appliqué : il porte DÉJÀ une adresse — elle est
  // attribuée à l'écriture au registre — et pourtant rien ne tourne.
  await parcours('terminal-sans-cellule', async () => {
    await ouvrir('analytics', 'terminal');
    await page.waitForSelector('#titre-terminal');
    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('.refus', { timeout: 20000 });
    assert.match(await page.textContent('.refus'), /pas encore de cellule/);
    assert.ok((await page.textContent('.principal')).includes('doit être'));
  });
});

// --- SPK-54 · AMORCER UN SPARK (§41, §42) -----------------------------------

test('l’amorçage RELÈVE avant d’agir, et ne relève pas de lui-même', async () => {
  await parcours('amorcage-releve', async () => {
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-amorcage');

    // §14.6 : « pas encore relevé » n'est ni « rien à faire », ni « tout va
    // bien ». Le relevé entre dans la cellule du locataire : il se demande.
    const avant = await page.textContent('#titre-amorcage ~ .absence');
    assert.match(avant, /n’a pas encore été relevé/);

    await page.focus('[data-amorcage="relever"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.liste-amorcage', { timeout: 15000 });

    const lignes = await page.$$eval('.ligne-amorcage', (l) => l.map((x) => x.textContent));
    // SPK-216 · §42.15 : `git` est le sixième élément du relevé.
    assert.equal(lignes.length, 6, 'les six éléments du §42.1');
    const ecran = await page.textContent('.principal');
    assert.ok(!/present|defect|sshd=/.test(ecran),
      'aucun jeton technique brut n’atteint l’écran (§14.7)');

    // Une LECTURE : rien au journal (§36.7).
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.bootstrap&limit=10');
    assert.equal(corps.entries.length, 0, 'relever n’est pas amorcer');
  });
});

test('amorcer NOMME le pouvoir employé, puis rend le sort de chaque ligne', async () => {
  await parcours('amorcage-geste', async () => {
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-amorcage');

    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });

    // §6.23 et §42.3 : la confirmation dit ce qui va se passer.
    const confirmation = await page.textContent('.confirmation');
    assert.match(confirmation, /en root dans la\s+cellule/);
    assert.match(confirmation, /sans passer par SSH/);
    assert.match(confirmation, /crm-production/);
    assert.match(confirmation, /Seuls les éléments manquants sont installés/);

    // AU CLAVIER : le focus est déjà sur le point d'engagement (§14.3).
    await page.keyboard.press('Enter');
    await page.waitForSelector('.liste-amorcage', { timeout: 20000 });

    const lignes = await page.$$eval('.ligne-amorcage', (l) => l.map((x) => x.textContent));
    // SPK-94 · §42.2 quater : les éléments de la détection — six depuis
    // SPK-216 (§42.15, `git`) —, plus le PANNEAU d'accueil : une action de plus,
    // rendue seulement quand elle a eu lieu, comme la ligne `rootless` du §42.2 bis.
    assert.equal(lignes.length, 7);
    assert.ok(lignes.some((l) => /panneau d’accueil|panneau d'accueil/.test(l)),
      'le bandeau de la distribution a été tu, et le compte rendu le dit');
    assert.ok(lignes.some((l) => /installé/.test(l)), 'ce qui manquait est posé');
    await capturer('spk94-amorcage-compte-rendu', { hauteur: 1300 });

    // EFFET côté sparkd : le journal porte l'action DISTINCTE, et elle nomme.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.bootstrap&limit=10');
    assert.equal(corps.entries.length, 1);
    assert.match(corps.entries[0].message, /Amorçage de « crm-production »/);
    assert.equal(JSON.parse(corps.entries[0].payload).path, 'incus_exec');
    // …et elle ne s'est pas comptée comme un dépannage (§37.3).
    const { corps: depannages } = await pile.lireSparkd(
      '/v1/audit?action=spark.rescue_exec&limit=10');
    assert.equal(depannages.entries.length, 0);
  });
});

test('un SECOND amorçage ne fait rien, et le dit', async () => {
  await parcours('amorcage-idempotent', async () => {
    // C'est LE point de la DoD : un geste bavard redémarrerait le moteur Docker
    // du locataire, donc sa production, pour rien.
    await ouvrir('postgres-dedie');
    await page.waitForSelector('#titre-amorcage');

    for (const _ of [1, 2]) {
      await page.click('[data-amorcage="amorcer"]');
      await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
      await page.click('[data-amorcage="engager"]');
      await page.waitForSelector('.liste-amorcage', { timeout: 20000 });
    }

    await page.waitForFunction(
      () => document.body.innerText.includes('Rien n’a été fait'), { timeout: 10000 });
    const ecran = await page.textContent('.principal');
    assert.match(ecran, /tout était déjà en place/);

    // Les DEUX amorçages sont au journal : savoir que le geste a été demandé et
    // que rien n'était à faire est une information (§42.8).
    // Le journal est celui de la FORGE : un parcours précédent y a déjà écrit
    // pour un autre Spark. On ne retient que celui-ci.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.bootstrap&limit=50');
    const siennes = corps.entries.filter((e) => e.message.includes('postgres-dedie'));
    assert.equal(siennes.length, 2, 'les DEUX amorçages sont inscrits');
    assert.ok(siennes.some((e) => /rien à faire/.test(e.message)));
  });
});

test('un Spark PROTÉGÉ refuse l’amorçage, et le refus est LISIBLE', async () => {
  await parcours('amorcage-protege', async () => {
    // §35 : l'amorçage installe des paquets et redémarre des services. La
    // protection se lève par son geste distinct, jamais au passage (§6.23).
    await ouvrir('analytics');
    await page.waitForSelector('.entete-entite');
    // « analytics » est protégé ET sans cellule dans le seed : l'écran nomme
    // d'abord ce qui manque, avant même la protection.
    assert.match(await page.textContent('#titre-amorcage ~ .absence'),
                 /n’a pas encore de cellule/);
    assert.equal(await page.$('[data-amorcage="amorcer"]'), null,
      'une commande qui sera refusée à coup sûr n’est pas offerte (§1.4)');
  });
});

// --- SPK-76 · LA FAMILLE DE LA CELLULE (§42.9) ------------------------------
//
// @verifies docs/BACKLOG.md#SPK-76 · docs/DAT.md §42.9.5, §42.9.6

test('une cellule que l’amorçage ne sert pas est REFUSÉE, et le refus la nomme', async () => {
  await parcours('amorcage-non-servi', async () => {
    // Le cas réel du responsable : une cellule non servie rendait le refus brut
    // d'Incus, « Command not found », qui ne désigne pas sa cause. Depuis
    // l'accueil, à la souris — c'est le parcours canonique qui doit le dire.
    //
    // SPK-98 : le sujet a CHANGÉ, et c'est le point. Ce parcours montait une
    // Alpine, que l'amorçage sert désormais. La cellule vraiment non servie est
    // une Busybox : ni `/etc/os-release`, ni gestionnaire de paquets — mesuré
    // sur la Forge le 2026-09-08.
    await ouvrir('busybox-demo');
    await page.waitForSelector('#titre-amorcage');

    await page.click('[data-amorcage="relever"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('ne sait pas servir'), { timeout: 15000 });

    const ecran = await page.textContent('.principal');
    assert.match(ecran, /ne sait pas servir/, 'le refus se lit');
    assert.ok(!/Command not found/.test(ecran),
      'le refus d’Incus ne fuit plus jusqu’à l’écran');

    // §1.4 : le geste n'est pas offert, puisqu'il sera refusé à coup sûr.
    assert.equal(await page.$('[data-amorcage="amorcer"]'), null);
  });
});

test('SPK-98 · un Spark SANS Docker s’amorce, et sa fenêtre n’en montre nulle part',
  async () => {
    await parcours('spk98-sans-docker', async () => {
      // @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11, §42.12, §42.13 ·
      //           docs/DESIGN_SYSTEM_APP.md SPK-DS-24
      //
      // Le parcours que l'unité réclamait : retirer Docker ne doit RIEN retirer
      // d'autre. On amorce une Alpine — que le produit refusait en bloc avant le
      // 2026-09-08 — et l'on vérifie les deux moitiés d'un coup : ce qu'elle
      // reçoit, et ce que l'écran cesse de promettre.
      await ouvrir('alpine-demo');
      await page.waitForSelector('#titre-amorcage');

      // L'onglet n'est pas construit. Ni désactivé, ni masqué : absent.
      const onglets = await page.$$eval('.onglet', (a) => a.map((x) => x.textContent));
      assert.ok(!onglets.includes('Docker'), `onglets rendus : ${onglets.join(', ')}`);
      // …et rien de ce qui ne dépend pas de Docker n'a disparu avec lui.
      for (const facette of ['Infos', 'Routes', 'Clés', 'Instantanés', 'Mesures',
                             'Environnement', 'Terminal', 'Journal']) {
        assert.ok(onglets.includes(facette), `« ${facette} » a disparu`);
      }

      // La raison est DITE, une fois, là où on la cherche.
      const section = await page.$eval('#titre-amorcage',
                                       (h) => h.closest('section').innerText);
      assert.match(section, /ne reçoit pas Docker/);

      // L'amorçage sert la cellule pour ce qu'elle est.
      await page.click('[data-amorcage="amorcer"]');
      await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
      // §42.2 : l'option rootless est un mode d'installation de Docker. Sans
      // Docker, la case ne peut rien changer — elle n'est pas offerte.
      assert.equal(await page.$('[data-amorcage="rootless"]'), null);
      await page.click('[data-amorcage="engager"]');
      await page.waitForSelector('.liste-amorcage', { timeout: 20000 });

      const lignes = await page.$$eval('.ligne-amorcage', (l) => l.map((x) => x.textContent));
      // SPK-216 · §42.15 : Alpine reçoit `git` ; Docker, toujours pas.
      assert.equal(lignes.length, 4,
                   `attendu sshd, clés, git et panneau — reçu : ${lignes.join(' | ')}`);
      assert.ok(!lignes.some((l) => /dépôt Docker|moteur Docker|greffon Compose/.test(l)),
                'une ligne décrit un manque qu’aucun geste ne comblera');

      // Le verdict ne promet pas ce que la cellule ne peut pas. On le lit DANS
      // la section d'amorçage : « pile Compose » figure ailleurs sur l'écran —
      // le dossier pour un agent décrit ce qu'un Spark peut porter en général —
      // et chercher la chaîne partout confondrait deux propos.
      const verdict = await page.$eval('#titre-amorcage',
                                       (h) => h.closest('section').innerText);
      assert.match(verdict, /joignable en SSH, avec ses clés/);
      assert.ok(!/pile Compose/.test(verdict));

      // Effet BACKEND (§29.3 : on lit pour constater).
      const fiche = await pile.lireSparkd('/v1/sparks/alpine-demo');
      assert.equal(fiche.corps.docker_enabled, 0);

      // L'ADRESSE de la facette retirée ne mène nulle part non plus : un favori
      // pris sur un autre Spark retombe sur la facette par défaut.
      await page.evaluate(() => { window.location.hash = '#/sparks/alpine-demo/docker'; });
      await page.waitForFunction(
        () => document.body.innerText.includes('Ressources'), { timeout: 10000 });
      assert.equal(await page.$('[data-docker]'), null,
                   'la facette Docker a été rendue par son adresse');
    });
  });

test('un amorçage sur UBUNTU pose le dépôt d’Ubuntu, pas celui de Debian', async () => {
  await parcours('amorcage-ubuntu', async () => {
    // La seconde cellule du responsable. Elle recevait `linux/debian trixie` :
    // le dépôt RÉPOND, donc rien ne prévenait avant qu'`apt` ne refuse ses
    // paquets sur `noble`.
    await ouvrir('ubuntu-24');
    await page.waitForSelector('#titre-amorcage');

    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
    await page.click('[data-amorcage="engager"]');
    await page.waitForSelector('.liste-amorcage', { timeout: 20000 });

    const lignes = await page.$$eval('.ligne-amorcage', (l) => l.map((x) => x.textContent));
    const depot = lignes.find((l) => l.includes('dépôt Docker amont'));
    assert.match(depot, /ubuntu noble/, 'le dépôt suit la distribution de la cellule');
    assert.ok(!/debian trixie/.test(depot));

    const ecran = await page.textContent('.principal');
    assert.match(ecran, /Cette cellule est complète/);
  });
});

test('le relevé d’un Spark ne DÉBORDE pas sur la fiche du suivant', async () => {
  await parcours('amorcage-pas-de-debordement', async () => {
    // §42.6 : un relevé porte sur UNE cellule. L'état n'était jamais remis à
    // zéro entre deux fiches — même défaut que celui que le §37.6 corrige pour
    // Docker. Trouvé en produisant les captures, pas par une preuve de rendu :
    // celles-ci peignent une fiche à la fois et ne peuvent pas le voir.
    await ouvrir('busybox-demo');
    await page.waitForSelector('#titre-amorcage');
    await page.click('[data-amorcage="relever"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('ne sait pas servir'), { timeout: 15000 });

    // On NAVIGUE dans l'application, sans recharger : `ouvrir()` repasse par
    // l'accueil et remettrait l'état à zéro tout seul — le défaut ne se
    // reproduirait pas, et la preuve serait verte sans rien garder.
    await page.click('nav a[href="#/sparks"]');
    await page.waitForSelector('tbody a:has-text("ubuntu-24")', { timeout: 10000 });
    await page.click('tbody a:has-text("ubuntu-24")');
    await page.waitForSelector('#titre-amorcage');
    const section = await page.$eval(
      '#titre-amorcage', (h) => h.closest('section').innerText);
    assert.ok(!/ne sait pas servir/.test(section),
      'la fiche d’ubuntu-24 hérite du refus de busybox-demo');
    assert.ok(await page.$('[data-amorcage="amorcer"]'),
      'un Spark amorçable doit garder son geste');
  });
});

test('en 390 px, le widget flottant ne rend AUCUNE action incliquable', async () => {
  await parcours('widget-ne-recouvre-pas', async () => {
    // SPK-75 · DESIGN_SYSTEM_APP.md : « le widget ne masque jamais une action du
    // contenu ». La réserve existait mais était ÉCRASÉE par les raccourcis
    // `padding:` qui la suivaient — elle ne s'appliquait donc nulle part.
    //
    // Trouvé en produisant les captures de SPK-76 : Playwright ne POUVAIT PAS
    // cliquer « Relever l'état », le widget interceptant le pointeur. Mesuré
    // alors : réserve effective 16 px pour un widget qui en occupe 54.
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      // Un Spark du seed de base : la preuve ne doit dépendre d'aucun ajout.
      await ouvrir('crm-production');
      await page.waitForSelector('[data-amorcage="relever"]', { timeout: 10000 });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

      // On éprouve l'INVARIANT, pas une géométrie de circonstance : selon la
      // hauteur de la fiche, le dernier bouton tombe ou non sous le widget, et
      // une preuve qui en dépendrait serait verte un jour sur deux.
      //
      // La règle est : la réserve du contenu couvre ce que la pastille occupe.
      const vu = await page.evaluate(() => {
        const principal = document.querySelector('.principal');
        const widget = document.querySelector('.widget-inv');
        const reserve = parseFloat(getComputedStyle(principal).paddingBottom);
        const occupe = window.innerHeight - widget.getBoundingClientRect().top;
        return { reserve, occupe };
      });
      assert.ok(vu.reserve >= vu.occupe,
        `la page réserve ${vu.reserve} px pour un widget qui en occupe `
        + `${vu.occupe} : le contenu passe dessous et devient incliquable`);

      // …et le clic passe VRAIMENT, pas seulement la géométrie.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.click('[data-amorcage="relever"]', { timeout: 5000 });
    } finally {
      await page.setViewportSize({ width: 1440, height: 1300 });
    }
  });
});

// --- SPK-87 · REDEMARRER LA FORGE (§51) ------------------------------------
//
// @verifies docs/BACKLOG.md#SPK-87 · docs/DAT.md §51.1 (ce que le geste refuse),
//           §51.2 (le relevé) · docs/DESIGN_SYSTEM_APP.md SPK-DS-22

test('un noyau sans module ZFS fait DISPARAÎTRE le geste de redémarrage', async () => {
  await parcours('redemarrage-refuse', async () => {
    // §51.1 : un redémarrage vers un noyau sans ZFS laisse le pool
    // indisponible, donc TOUS les Sparks à terre — et cela ne se voit qu'après.
    // Ce n'est pas un avertissement qu'on clique : le geste n'est pas offert.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-redemarrage', { timeout: 20000 });

    await page.click('[data-redemarrage="relever"]');
    await page.waitForFunction(
      () => /Noyau après redémarrage/.test(document.body.innerText),
      null, { timeout: 30000 });

    const section = await page.$eval('#titre-redemarrage',
                                     (h) => h.closest('section').innerText);
    assert.match(section, /7\.0\.0-31-generic/, 'le noyau visé est nommé');
    assert.match(section, /module ZFS/, 'et la raison du refus aussi');

    // SPK-DS-22 : le geste est ABSENT, pas désactivé.
    assert.equal(await page.$('[data-redemarrage="demander"]'), null,
      'offrir le geste inviterait à insister sur ce qui ne doit pas avoir lieu');
    assert.equal(await page.$('[data-redemarrage="engager"]'), null);
    // Et c'est un refus, pas un avertissement qu'on passe outre.
    assert.ok(await page.$('#titre-redemarrage ~ .refus, .refus'));
  });
});

test('l’écran de création DIT quelles images l’amorçage sait servir', async () => {
  await parcours('creation-images-amorcables', async () => {
    // §42.9.6 : le §33 proposait une image que le §42 ne savait pas équiper, et
    // rien ne le disait avant l'échec. C'est ce silence qui a produit la cellule
    // du responsable.
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });

    const options = await page.$$eval('#image option', (o) => o.map((x) => x.textContent));

    // SPK-98 · §42.14 : trois mentions pour trois cas réels, et les confondre
    // décourageait de choisir une image parfaitement servie. Alpine reçoit SSH
    // et ses clés ; Busybox ne reçoit rien ; Debian reçoit tout.
    const alpine = options.find((o) => o.includes('alpine'));
    assert.match(alpine, /SSH seul, sans Docker/);
    const busybox = options.find((o) => o.includes('busybox'));
    assert.match(busybox, /amorçage non pris en charge/);
    const debian = options.find((o) => o.includes('debian/13'));
    assert.ok(!/\(/.test(debian), 'une image qui reçoit tout ne porte aucune mention');

    // L'aide dit les deux causes, distinctement.
    const aide = await page.$eval('#image-aide', (p) => p.textContent);
    assert.match(aide, /ne reçoivent pas Docker/);
    assert.match(aide, /pas amorçables du tout/);

    // …et toutes restent CHOISISSABLES : le produit sert des cellules, pas
    // seulement des cellules amorçables (§25 — montrer sans décider).
    assert.equal(await page.$eval('#image', (s) => s.disabled), false);
  });
});

test('cocher le rootless amorce dans ce mode, et le journal le PORTE', async () => {
  await parcours('amorcage-rootless', async () => {
    // §42.2 : l'option est offerte, jamais imposée. On la coche depuis la
    // confirmation, là où le geste s'engage.
    //
    // Sur « boutique », et PAS sur un Spark qu'un parcours antérieur a déjà
    // amorcé : le §42.2 bis refuse de basculer un Docker en place, donc y
    // demander le rootless rendrait 409 et ce parcours n'éprouverait rien.
    // Mesuré — il passait seul et échouait dans la campagne, ce qui est la
    // signature d'un parcours qui dépend de l'état laissé par un autre.
    //
    // « boutique » est à l'arrêt dans le seed : on le démarre depuis l'écran,
    // comme un exploitant, puisque l'amorçage exige une cellule qui tourne.
    await ouvrir('boutique');
    await page.click('[data-commande="start"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('En marche'), { timeout: 20000 });
    await page.waitForSelector('#titre-amorcage');
    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });

    // L'option ÉNONCE ses trois coûts au lieu de les vendre (§42.2).
    const confirmation = await page.textContent('.confirmation');
    assert.match(confirmation, /ports sous 1024/);
    assert.match(confirmation, /ne fonctionnent pas telles quelles/);
    assert.match(confirmation, /déjà<\/strong>|déjà/, 'la seconde couche est dite');
    assert.ok(!/plus sûr|recommandé|conseillé/i.test(confirmation),
      'aucun argument de vente ne se glisse à côté de la case');

    // Décochée par défaut : le défaut du produit est ENRACINÉ.
    assert.equal(await page.isChecked('#amorcage-rootless'), false);

    await page.check('#amorcage-rootless');
    await page.click('[data-amorcage="engager"]');
    await page.waitForSelector('.liste-amorcage', { timeout: 20000 });

    // Le mode est rendu à l'écran, en français, sur la ligne du moteur.
    const ecran = await page.textContent('#titre-amorcage ~ .liste-amorcage');
    assert.match(ecran, /rootless/);
    assert.ok(!/enracine\b/.test(ecran), 'aucun jeton brut (§14.7)');

    // §42.2 bis : le journal porte le MODE. C'est ce qu'on cherchera le jour où
    // une pile ne démarre pas, et il ne se retrouve nulle part ailleurs.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.bootstrap&limit=20');
    const sienne = corps.entries.filter((e) => e.message.includes('boutique'));
    assert.ok(sienne.length > 0);
    assert.equal(JSON.parse(sienne[0].payload).mode, 'rootless');
    assert.match(sienne[0].message, /en rootless/);
  });
});

// --- SPK-82 · l'amorçage ACCORDE la clé de la console (§42.10) ---------------
//
// @verifies docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10, §42.10.1 (la clé passe
//           par le REGISTRE), §42.10.2, §53.3 bis (le cinquième doublon) ·
//           CLAUDE.md §15 (un chemin déterministe plutôt qu'une simulation)
//
// Ce chemin était prouvé DEUX FOIS sur matériel réel et gardé par aucun test :
// le serveur `local` de cette pile n'emploie aucune clé SSH, donc la console
// disait « je n'accorderai rien » — ce qui est juste — et le chemin heureux
// n'existait pas ici. Le doublon du §53.3 bis fournit une vraie clé publique ;
// tout le reste du chemin est celui de l'exploitation.

test('amorcer ACCORDE la clé de la console, et elle apparaît au panneau Clés', async () => {
  await parcours('amorcage-octroi-cle', async () => {
    // AUTONOME, et c'est délibéré : ce parcours crée sa propre cellule au lieu
    // d'emprunter celle d'un autre. Le §42.2 bis refuse un second amorçage, donc
    // réutiliser un Spark déjà amorcé ailleurs ferait dépendre cette preuve de
    // l'ordre de la campagne — le défaut que le 2026-09-08 avait déjà corrigé
    // sur trois parcours.
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });
    await page.fill('#name', 'octroi-e2e');
    await page.click('button[type="submit"]');
    await page.waitForSelector('.entete-entite', { timeout: 20000 });

    // Appliquer, puis démarrer : l'amorçage exige une cellule qui tourne.
    await page.click('[data-commande="apply"]');
    await page.waitForSelector('[data-commande="start"]', { timeout: 30000 });
    await page.click('[data-commande="start"]');
    await page.waitForFunction(
      () => document.querySelector('[data-commande="stop"]') !== null,
      null, { timeout: 30000 });

    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
    // La confirmation ANNONCE l'octroi avant de le faire : accorder un accès
    // sans le dire serait le contraire du §42.10.
    assert.match(await page.textContent('.confirmation'), /clé/i);
    await page.click('[data-amorcage="engager"]');
    await page.waitForSelector('.liste-amorcage', { timeout: 30000 });

    // Par le REGISTRE (§42.10.1) : la clé n'est jamais écrite dans la cellule à
    // la main, elle est ACCORDÉE — et un octroi laisse une ligne au journal, qui
    // est la seule trace que le §36 reconnaisse.
    const { corps: journal } = await pile.lireSparkd('/v1/audit?action=sshkey.grant&limit=20');
    const sienne = (journal.entries ?? []).filter((e) => e.message.includes('octroi-e2e'));
    assert.ok(sienne.length > 0,
      'l’octroi doit avoir laissé une ligne « sshkey.grant » nommant le Spark');

    // Et elle se VOIT, avec son empreinte et non son corps.
    await ouvrir('octroi-e2e', 'cles');
    await page.waitForFunction(
      () => /SHA256:/.test(document.body.innerText), { timeout: 20000 });
    const vu = await page.textContent('body');
    assert.match(vu, /console/);
    assert.ok(!/ssh-ed25519 AAAA/.test(vu),
      'le panneau montre l’empreinte, jamais le corps de la clé');

    // ON REND LA PLACE (§29.2). Ce parcours crée sa cellule ; la laisser
    // retirerait de la capacité aux parcours qui éprouvent un REFUS pour
    // capacité insuffisante, et leur verdict dépendrait alors de l'ordre.
    await ouvrir('octroi-e2e');
    await page.click('[data-commande="delete"]');
    await page.waitForSelector('#suppression-nom', { timeout: 10000 });
    await page.fill('#suppression-nom', 'octroi-e2e');
    await page.click('[data-confirme="delete"]');
    await page.waitForFunction(
      () => !document.body.innerText.includes('octroi-e2e'), { timeout: 30000 });
  });
});

// --- SPK-96 · rendre un réseau à la pile rootless (§42.4.1) ------------------
//
// @verifies docs/BACKLOG.md#SPK-96 · docs/DAT.md §42.4.1, §42.1, §41.2 ·
//           CLAUDE.md §16 (mesuré sur la Forge réelle le 2026-09-14 : sans ce
//           geste, `docker pull` rend « socket: permission denied »)

test('amorcer en rootless REND UN RÉSEAU à la pile, et le journal le NOMME', async () => {
  await parcours('amorcage-rootless-reseau', async () => {
    // Le geste vient d'avoir lieu sur « boutique », que le parcours précédent a
    // amorcée en rootless. On ne le rejoue pas : on LIT ce que le journal en a
    // gardé, parce que c'est là qu'on le cherchera le jour où une pile ne
    // démarre pas.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.bootstrap&limit=20');
    const sienne = corps.entries.filter((e) => e.message.includes('boutique'));
    assert.ok(sienne.length > 0, 'l’amorçage rootless doit avoir laissé une ligne');

    // Le libellé est en FRANÇAIS et nomme ce qui a été rendu, pas le fichier
    // qu'on a écrit : « réseau de la pile rootless » se lit, « apparmor » non.
    assert.match(sienne[0].message, /réseau de la pile rootless/,
      'le compte rendu doit nommer le geste : sans lui, le démon ne peut ' +
      'tirer aucune image et l’écran promet pourtant une pile Compose');
    assert.ok(!/apparmor/i.test(sienne[0].message),
      'aucun jeton technique dans une phrase destinée à être lue (§14.7)');

    const items = JSON.parse(sienne[0].payload).items ?? [];
    assert.ok(items.includes('confinement'), JSON.stringify(items));
  });
});

// L'IDEMPOTENCE de ce geste n'est pas éprouvée ici, et ce n'est pas un oubli :
// le §42.2 bis refuse de réamorcer une cellule déjà rootless sans la case, que
// l'écran n'offre plus une fois le mode en place — le parcours suivant en fait
// justement sa preuve. Elle l'est ailleurs, deux fois : par
// `test_une_cellule_DEJA_ouverte_ne_recharge_rien_et_ne_REDEMARRE_pas`, qui
// garde l'ordre des instructions du script, et sur la Forge RÉELLE le
// 2026-09-14, où un second amorçage de `rootless-96` a rendu « Rien n'a été
// fait : tout était déjà en place ».

test('redemander l’autre mode est REFUSÉ, et le refus nomme les deux', async () => {
  await parcours('amorcage-bascule-refusee', async () => {
    // LE point du §42.2 bis. Basculer déplacerait le moteur sous un autre compte,
    // et avec lui les conteneurs, volumes et réseaux du locataire.
    //
    // Sur « boutique », que le parcours précédent vient d'amorcer en ROOTLESS :
    // on éprouve donc le refus dans le sens qui compte le plus — redemander
    // l'enraciné sur une cellule rootless, ce qui est le défaut du produit et
    // donc le clic le plus facile à faire par mégarde.
    await ouvrir('boutique');
    await page.waitForSelector('#titre-amorcage');
    await page.click('[data-amorcage="relever"]');
    await page.waitForSelector('.liste-amorcage', { timeout: 20000 });

    // Le mode est en place : l'option n'est PLUS offerte (§1.4). L'écran ne le
    // suppose pas — il le tient du relevé que le serveur vient de rendre.
    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
    assert.equal(await page.$('#amorcage-rootless'), null,
      'offrir un geste que le serveur refusera à coup sûr est une commande morte');
    assert.match(await page.textContent('.confirmation'),
                 /fait déjà tourner un Docker/);
    await page.click('[data-amorcage="annuler"]');

    // …et le REFUS existe bel et bien au serveur, qui est l'autorité (§10 de
    // CLAUDE.md) : l'écran n'est qu'une aide, la requête reste formable.
    const { status, corps } = await pile.ecrireSparkd(
      '/v1/sparks/boutique/bootstrap', {});
    assert.equal(status, 409, JSON.stringify(corps));
    assert.equal(corps.detail.error, 'bootstrap_mode_conflict');
    assert.equal(corps.detail.installed, 'rootless');
    assert.equal(corps.detail.requested, 'enracine');
    assert.match(corps.detail.message, /enraciné/);
    assert.match(corps.detail.message, /rootless/);
    assert.match(corps.detail.message, /vider la cellule/);
  });
});

// --- SPK-94 / SPK-95 · LA SECONDE PORTE (§42.2 ter, §42.2 quater, §37.4.9) --

test('un Spark rootless ouvre ses fichiers au compte qui lance la pile', async () => {
  // SPK-94 · §42.2 ter. LE défaut de l'unité : Compose lit `env_file:` CÔTÉ
  // CLIENT, donc sous `spark-docker`, alors que les fichiers étaient posés
  // `0600 root` dans un `/etc/spark` en `0700`. La pile ne démarrait pas.
  //
  // « boutique » est rootless depuis le parcours précédent. On pose une variable
  // DEPUIS L'ÉCRAN, puis on constate l'effet dans la cellule.
  await parcours('rootless-fichiers-ouverts', async () => {
    await ouvrir('boutique', 'environnement');
    await page.waitForSelector('#titre-env-spark', { timeout: 10000 });
    await page.click('[data-ouvre-env="spark"]');
    await page.waitForSelector('dialog.modale[open] #env-nom-spark', { timeout: 10000 });
    await page.fill('#env-nom-spark', 'SMTP_HOST_ROOTLESS');
    await page.fill('#env-valeur-spark', 'smtp.exemple.test');
    await page.click('dialog.modale[open] [data-engage="env-spark"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('SMTP_HOST_ROOTLESS'), { timeout: 15000 });

    // EFFET dans la cellule : les droits sont posés au groupe du compte, et le
    // dossier porte son bit `x` — sans lui, les fichiers sont inatteignables.
    // Le nom de la cellule appartient au registre : le deviner ferait passer
    // l'absence de commandes pour une absence de droits.
    const { corps: fiche } = await pile.lireSparkd('/v1/sparks/boutique');
    const commandes = await pile.commandesCellule(fiche.incus_name);
    const ouverture = commandes.filter((c) => c.includes('chgrp'));
    assert.ok(ouverture.length > 0, 'aucun droit posé au compte rootless');
    const tout = ouverture.join('\n');
    assert.match(tout, /chgrp \d+ \/etc\/spark\/env/);
    assert.match(tout, /chgrp \d+ \/run\/spark\/secrets/);
    assert.match(tout, /chmod 0750 \/etc\/spark/);

    // Le parcours rend la pile à l'état du seed (§29.2) : la variable posée ici
    // ne doit pas décider de ce qu'un parcours suivant lira.
    await page.click('[data-env-retire="SMTP_HOST_ROOTLESS"]');
    await page.waitForFunction(
      () => !document.body.innerText.includes('SMTP_HOST_ROOTLESS'), { timeout: 15000 });
  });
});

test('sur un Spark rootless, le terminal OFFRE la seconde porte et l’emprunte', async () => {
  // SPK-95 · §42.2 quater, §37.4.9, SPK-DS-21. Root reste le défaut ; la
  // seconde porte s'AJOUTE, et le journal doit dire par laquelle on est entré.
  await parcours('terminal-seconde-porte', async () => {
    await ouvrir('boutique', 'terminal');
    await page.waitForSelector('[data-terminal="compte"]', { timeout: 15000 });

    const valeurs = await page.$$eval('[data-terminal="compte"] option',
      (l) => l.map((o) => o.value));
    assert.deepEqual(valeurs, ['root', 'spark-docker']);
    // SPK-DS-21 : root présélectionné, et chaque option DIT à quoi elle sert.
    assert.equal(await page.$eval('[data-terminal="compte"]', (s) => s.value), 'root');
    const libelles = await page.textContent('[data-terminal="compte"]');
    assert.match(libelles, /administrer la cellule/);
    assert.match(libelles, /faire tourner la pile/);
    // §8.2 : le détail vit SOUS le contrôle, pas dans l'option — sinon le
    // select tire sa largeur de la plus longue et déborde de sa carte.
    assert.match(await page.textContent('#terminal-compte-detail'),
      /installer des paquets/);
    await capturer('spk95-terminal-selecteur');
    await capturer('spk95-terminal-selecteur-mobile', { largeur: 390, hauteur: 844 });

    await page.selectOption('[data-terminal="compte"]', 'spark-docker');
    await page.click('[data-terminal="ouvrir"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });
    // La bannière tient la porte pendant TOUTE la session : deux fenêtres sur le
    // même Spark par deux comptes sont indiscernables autrement.
    assert.match(await page.textContent('.bandeau-terminal'), /spark-docker/);
    await capturer('spk95-terminal-ouvert-seconde-porte');

    // EFFET côté sparkd : le journal NOMME le compte.
    const { corps } = await pile.lireSparkd(
      '/v1/audit?action=spark.terminal_open&limit=50');
    const sienne = corps.entries.find((e) => e.message.includes('boutique')
      && e.message.includes('spark-docker'));
    assert.ok(sienne, 'le journal doit nommer la porte employée');
    assert.equal(JSON.parse(sienne.payload).path, 'ssh');

    await page.click('[data-terminal="fermer"]');
    await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 20000 });
  });
});

// --- SPK-167 · l'identité d'un Spark ROOTLESS appartient au compte rootless ---
//
// @verifies docs/BACKLOG.md#SPK-167 · docs/DAT.md §17.6 (pour QUEL compte le
//           Spark présente son identité), §17.5, §42.2 bis, §42.2 quater ·
//           docs/manuel/M6-acces.md (Identité du Spark) · docs/DESIGN_SYSTEM.md
//           §14.6 (zéro, en cours, indisponible) · CLAUDE.md §16
//
// Le défaut : l'identité était posée sous `/root/.ssh`, que le compte
// `spark-docker` — celui qui clone et qui construit — ne peut pas lire. La
// console l'affichait pourtant, et l'exploitant la collait chez GitHub.

test('sur un Spark rootless, l’identité est créée POUR LE COMPTE qui clone', async () => {
  await parcours('identite-rootless', async () => {
    // « boutique » est rootless depuis « cocher le rootless » (comme pour les
    // parcours voisins). L'écran n'affiche pas le mode des Sparks : on LIT le
    // journal pour constater la précondition, et on dit laquelle manque.
    const { corps: amorcages } = await pile.lireSparkd(
      '/v1/audit?action=spark.bootstrap&limit=50');
    const rootless = amorcages.entries.some((e) => e.message.includes('boutique')
      && JSON.parse(e.payload).mode === 'rootless');
    assert.ok(rootless, '« boutique » doit avoir été amorcée en rootless par le ' +
      'parcours « cocher le rootless amorce dans ce mode » : rejouer la série');

    // §29.3 : on y va à la souris, depuis l'accueil.
    await ouvrir('boutique', 'cles');
    await page.waitForSelector('#titre-cles', { timeout: 10000 });
    await page.waitForSelector('[data-identite-creer]', { timeout: 20000 });
    const avant = await page.textContent('section.identite');
    assert.match(avant, /Aucune identité/);
    assert.ok(!/illisible/.test(avant), '« absente » n’est pas « illisible » (§14.6)');
    await capturer('spk167-identite-rootless-absente');

    // Au CLAVIER, cette fois : le bouton reçoit le focus, Entrée engage le geste.
    await page.focus('[data-identite-creer]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.bloc-cle', { timeout: 20000 });

    const cle = (await page.textContent('.bloc-cle')).trim();
    assert.match(cle, /^ssh-ed25519 /);
    assert.match(cle, /spark:boutique$/, 'le commentaire nomme le Spark');
    assert.ok(!/PRIVATE KEY/i.test(await page.content()),
      'la clé privée n’atteint JAMAIS l’écran (§17.2)');

    // Ce que l'exploitant LIT : où la clé vit, et pour qui.
    const chemin = (await page.textContent(
      'section.identite .def:has(dt:text-is("Dans la cellule")) dd')).trim();
    assert.equal(chemin, '/home/spark-docker/.ssh/id_ed25519',
      'la clé est chez le compte qui clone, pas sous /root');
    await capturer('spk167-identite-rootless');
    await capturer('spk167-identite-rootless-mobile', { largeur: 390, hauteur: 844 });

    // EFFET constaté sur `sparkd` : le relevé rend ce que la cellule porte.
    const { corps } = await pile.lireSparkd('/v1/sparks/boutique/identity');
    assert.equal(corps.state, 'presente');
    assert.equal(corps.path, '/home/spark-docker/.ssh/id_ed25519');
    assert.equal(corps.public_key, cle, 'l’écran montre ce que la CELLULE porte');

    // EFFET dans la cellule : la commande passée vise le foyer du compte et
    // NOMME le compte. Sans cela, rien ne prouverait le propriétaire des fichiers.
    const { corps: fiche } = await pile.lireSparkd('/v1/sparks/boutique');
    const commandes = await pile.commandesCellule(fiche.incus_name);
    const creation = commandes.filter((c) => c.includes('ssh-keygen -t ed25519'));
    assert.equal(creation.length, 1, JSON.stringify(creation));
    assert.match(creation[0],
      / sh \/home\/spark-docker\/\.ssh spark-docker \/root\/\.ssh spark:boutique non$/,
      'dossier du compte · compte · paire de root à reprendre · commentaire · sans remplacement');

    // Le journal dit POUR QUEL compte (c'est ce qu'on cherchera le jour où un
    // clone échoue alors que la console montre une clé), sans corps de clé.
    const { corps: journal } = await pile.lireSparkd(
      '/v1/audit?action=spark.identity.create&limit=20');
    const sienne = journal.entries.find((e) => e.message.includes('boutique'));
    assert.ok(sienne, 'le geste doit laisser une ligne au journal');
    assert.equal(JSON.parse(sienne.payload).path, '/home/spark-docker/.ssh/id_ed25519');
    assert.equal(JSON.parse(sienne.payload).adopted, false);
    assert.ok(!sienne.payload.includes(cle.split(' ')[1]),
      '§21.2 : jamais le corps d’une clé au journal');
  });
});

test('sur un Spark ENRACINÉ, il n’y a rien à choisir, et l’écran le dit', async () => {
  // §14.4 appliqué en ABSENCE : un menu à une seule entrée n'est pas un choix.
  // Mais l'absence se NOMME (§14.5), sinon on cherche un sélecteur inexistant.
  await parcours('terminal-porte-unique', async () => {
    await ouvrir('crm-production', 'terminal');
    await page.waitForSelector('#titre-terminal');
    await page.waitForFunction(
      () => document.body.innerText.includes('enraciné'), { timeout: 15000 });
    assert.equal(await page.$('[data-terminal="compte"]'), null,
      'aucun sélecteur là où il n’y a rien à choisir');
    await capturer('spk95-terminal-porte-unique');
  });
});

// --- SPK-154 · LES COMMANDES SSH, PRÊTES À COPIER (docs/DAT.md §44.9.8) ------

/**
 * @verifies docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 (une commande par
 *           porte, d'après le relevé d'amorçage) · docs/DESIGN_SYSTEM_APP.md
 *           SPK-DS-42 (la commande se montre, son bouton nomme le compte,
 *           « copiée » sous la ligne copiée seulement), SPK-DS-21 (l'absence de
 *           seconde porte se nomme) · CLAUDE.md §15, §16 ·
 *           docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 (chaque commande affichée
 *           et copiée porte l'alias de clé d'hôte de l'identifiant)
 *
 * Le presse-papier est RELU : c'est ce qu'on colle dans un shell qui est le
 * produit ici. Ce parcours suit les deux précédents — « boutique » y a été
 * amorcé en rootless, « crm-production » en enraciné.
 */
test('la section Accès donne une commande SSH par porte, et la copie au clavier',
     async () => {
  await parcours('acces-commandes-ssh', async () => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'],
                                          { origin: pile.base });
    // §29.3 : depuis l'accueil, en cliquant. La facette Infos est celle d'arrivée.
    await ouvrir('boutique');
    await page.waitForSelector('.connexion-ssh [data-ssh-copie]', { timeout: 15000 });
    const { corps: boutique } = await pile.lireSparkd('/v1/sparks/boutique');
    // La pile d'épreuve sert la console SUR la Forge : la commande est directe.
    // SPK-212 · §81.2 : la clé d'hôte est nommée par l'identifiant du registre.
    const aliasBoutique = `-o HostKeyAlias=spark-${boutique.id}`;
    assert.deepEqual(
      await page.$$eval('.commande-ssh__ligne', (l) => l.map((e) => e.textContent.trim())),
      [`ssh ${aliasBoutique} root@${boutique.ipv4_address}`,
       `ssh ${aliasBoutique} spark-docker@${boutique.ipv4_address}`]);
    const portes = await page.textContent('.commandes-ssh');
    assert.match(portes, /administrer la cellule/);
    assert.match(portes, /faire tourner la pile/);
    await capturer('spk154-acces-rootless', { hauteur: 1300 });

    // AU CLAVIER : on sélectionne la commande de spark-docker, puis Tab mène à
    // SON bouton, et Entrée copie.
    await page.click('.commande-ssh__ligne >> nth=1');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
                 'Copier la commande SSH de spark-docker');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.commande-ssh .succes', { timeout: 10000 });
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
                 `ssh ${aliasBoutique} spark-docker@${boutique.ipv4_address}`);
    // SPK-DS-42 : « copiée » sous la ligne copiée, et nulle part ailleurs.
    assert.equal(await page.locator('.commande-ssh .succes').count(), 1);
    assert.match(await page.textContent('.commande-ssh:has(.succes)'), /spark-docker/);
    // §14.3 : la repeinture rend le focus au bouton qui a copié.
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.sshCopie),
                 'spark-docker');
    await capturer('spk154-acces-copiee', { hauteur: 1300 });
    await capturer('spk154-acces-mobile', { largeur: 390, hauteur: 844 });

    // ENRACINÉ : une seule porte, et l'écran dit pourquoi — avec les mots du
    // terminal (SPK-DS-21).
    await ouvrir('crm-production');
    await page.waitForSelector('.connexion-ssh [data-ssh-copie]', { timeout: 15000 });
    const { corps: crm } = await pile.lireSparkd('/v1/sparks/crm-production');
    assert.deepEqual(
      await page.$$eval('.commande-ssh__ligne', (l) => l.map((e) => e.textContent.trim())),
      [`ssh -o HostKeyAlias=spark-${crm.id} root@${crm.ipv4_address}`]);
    assert.match(await page.textContent('.connexion-ssh'),
                 /amorcé en mode enraciné : Docker\s+appartient à « root »/);
    await capturer('spk154-acces-enracine', { hauteur: 1300 });
  });
});

// --- SPK-43, tranche 4 · LE DÉPANNAGE (§37.3) -------------------------------

test('un distant qui MEURT fait dire à l’écran ce qui manque, et propose la suite', async () => {
  await parcours('terminal-sshd-muet', async () => {
    // « site-vitrine » : distant qui meurt aussitôt (doublon du §37.4.2 bis),
    // et Spark en erreur dans le seed. C'est le cas du §37.2 — une cellule qui
    // tourne, mais rien qui réponde.
    await ouvrir('site-vitrine', 'terminal');
    await page.waitForSelector('#titre-terminal');
    await page.click('[data-terminal="ouvrir"]');

    // Le shell meurt de lui-même. L'écran ne doit pas s'en tenir là.
    await page.waitForFunction(
      () => document.body.innerText.includes('Le shell distant'), { timeout: 20000 });

    // §6.13 : la mesure EN COURS se voit, elle ne se confond pas avec son
    // résultat — puis le verdict la remplace.
    await page.waitForFunction(
      () => document.body.innerText.includes('Ce Spark est en erreur')
         || document.body.innerText.includes('Aucun serveur SSH ne répond'),
      { timeout: 20000 });

    const ecran = await page.textContent('.principal');
    assert.ok(!/sshd_muet|spark_en_erreur|ssh_disponible/.test(ecran),
      'aucun jeton technique brut n’atteint l’écran (§14.7)');
    assert.ok(await page.$('[role="alert"]'),
      'une panne qui ouvre un pouvoir d’exception est annoncée (§9.7)');

    // …et la commande qui y répond est là, juste à côté.
    assert.ok(await page.$('[data-terminal="depanner"]'));

    // Le diagnostic est une LECTURE : rien n'a été ouvert, rien n'a été
    // journalisé de plus que la session qui vient de mourir (§36.7).
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.rescue_exec&limit=10');
    assert.equal(corps.entries.length, 0, 'diagnostiquer n’ouvre aucun dépannage');
  });
});

test('demander le dépannage montre ce qu’il va employer, et on peut renoncer', async () => {
  await parcours('terminal-depannage-confirmation', async () => {
    // « site-vitrine » est en ERREUR dans le seed : c'est le cas que le §37.3
    // ouvre. On y va comme un exploitant, depuis la liste.
    await ouvrir('site-vitrine', 'terminal');
    await page.waitForSelector('#titre-terminal');

    // La commande EXISTE et n'est pas désactivée : l'écran ne présume pas du
    // verdict, c'est le serveur qui mesure (§14.9).
    const bouton = await page.$('[data-terminal="depanner"]');
    assert.ok(bouton, 'la commande de dépannage est offerte');
    assert.equal(await bouton.getAttribute('disabled'), null);

    await page.click('[data-terminal="depanner"]');
    await page.waitForSelector('[data-terminal="depanner-confirme"]', { timeout: 10000 });

    // §37.3 : la confirmation NOMME le pouvoir employé. Pas « confirmer ».
    const texte = await page.textContent('.confirmation');
    assert.match(texte, /exécuter un shell root dans la cellule/i);
    assert.match(texte, /site-vitrine/, 'elle nomme l’objet visé');
    assert.match(texte, /action\s+distincte/, 'et dit que l’emprunt se compte');

    // Renoncer ne doit RIEN avoir ouvert.
    await page.click('[data-terminal="depanner-annule"]');
    await page.waitForSelector('[data-terminal="depanner"]', { timeout: 10000 });
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.rescue_exec&limit=10');
    assert.equal(corps.entries.length, 0, 'une annulation n’ouvre aucun dépannage');
  });
});

test('confirmer le dépannage ouvre la session, et le journal la compte À PART', async () => {
  await parcours('terminal-depannage-ouvert', async () => {
    await ouvrir('site-vitrine', 'terminal');
    await page.waitForSelector('#titre-terminal');
    await page.click('[data-terminal="depanner"]');
    await page.waitForSelector('[data-terminal="depanner-confirme"]', { timeout: 10000 });
    // AU CLAVIER : le focus est déjà sur le point d'engagement (§14.3).
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 15000 });

    // §37.3, quatrième condition : la bannière NOMME le chemin, et elle tient.
    const bandeau = await page.textContent('.bandeau-terminal');
    assert.match(bandeau, /exécution en root dans la cellule, depuis le plan de contrôle/);
    assert.match(bandeau, /ce Spark est en erreur/, 'elle dit aussi pourquoi');
    assert.ok(!/sshd_muet|spark_en_erreur/.test(bandeau), 'aucun jeton brut à l’écran');
    assert.ok(await page.$('.badge--danger'), 'et la couleur suit le libellé');

    // §37.3, troisième condition : l'action est DISTINCTE, donc dénombrable.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.rescue_exec&limit=10');
    assert.equal(corps.entries.length, 1, 'le dépannage se compte tout seul');
    assert.match(corps.entries[0].message,
      /exécution en root dans la cellule, depuis le plan de contrôle/);
    const charge = JSON.parse(corps.entries[0].payload);
    assert.equal(charge.path, 'rescue');
    assert.equal(charge.reason, 'spark_en_erreur');

    // …et elle ne s'est pas comptée comme une session SSH.
    const { corps: normales } = await pile.lireSparkd(
      '/v1/audit?action=spark.terminal_open&limit=50');
    assert.ok(normales.entries.every((e) => JSON.parse(e.payload).path !== 'rescue'));

    // La bannière survit à la fin du shell distant : c'est le moment où l'on
    // oublie par quel chemin on est entré.
    await page.click('[data-terminal="fermer"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Session fermée'), { timeout: 10000 });
  });
});

// --- SPK-44 · L'ONGLET DOCKER, EN LECTURE (§37.6) ---------------------------

test('l’onglet Docker liste ce qui tourne, et son seul geste est la sortie du repère « À recréer »', async () => {
  await parcours('docker-inventaire', async () => {
    // Depuis la liste, comme un exploitant. « crm-production » est en marche et
    // porte une cellule : c'est le cas nominal.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('#titre-docker', { timeout: 15000 });
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });

    // RÉVISÉE le 2026-08-20 par SPK-45 tranche 2, pour la raison DÉJÀ rencontrée
    // en tête de ce fichier : le compte était FIGÉ à deux. Le doublon porte
    // désormais un conteneur sans shell, et le nombre a rougi sans rien dire du
    // produit — il rougirait encore à la prochaine fixture.
    //
    // Ce que la preuve établit est inchangé, et mieux dit : `docker ps -a`
    // liste ce qui tourne ET ce qui est arrêté. C'est le point du §37.6 bis —
    // une pile qui ne répond plus a justement des conteneurs arrêtés.
    const lignes = await page.$$eval('tbody tr', (l) => l.map((x) => x.textContent));
    assert.ok(lignes.some((l) => /helo-web-1/.test(l)), 'celui qui tourne');
    assert.ok(lignes.some((l) => /helo-base-1/.test(l)), 'et celui qui est arrêté');

    // §14.7 : l'état est en français, jamais le jeton de Docker.
    const ecran = await page.textContent('#titre-docker ~ .table-defilante');
    assert.match(ecran, /en marche/);
    assert.match(ecran, /arrêté/);
    assert.ok(!/>running<|>exited</.test(await page.innerHTML('tbody')));

    // SPK-DS-05 : l'écran écrit d'où viennent ces mesures.
    const section = await page.textContent('.principal');
    assert.match(section, /depuis l’intérieur/);
    assert.match(section, /jamais\s+aux quotas du Spark/);

    // §1.4 : l'unité est en LECTURE. Le seul bouton offert DEMANDE une lecture
    // — le §37.6 ter exige qu'inspection et journaux soient demandés — et aucun
    // n'agit sur le conteneur : démarrer, arrêter, supprimer sont SPK-45.
    const libelles = await page.$$eval('#titre-docker ~ * button',
                                       (l) => l.map((b) => b.textContent.trim()));
    assert.ok(libelles.length > 0, 'la lecture doit pouvoir être demandée');
    for (const libelle of libelles) {
      assert.ok(!/démarrer|arrêter|redémarrer|supprimer|relancer/i.test(libelle),
                `geste interdit offert : ${libelle}`);
    }
    // RÉVISÉE le 2026-12-19 par SPK-211 (décision du responsable, DAT §43.7 bis.4) :
    // la liste porte UN geste, et seulement sur un conteneur marqué « À recréer » —
    // la sortie de son repère (DESIGN_SYSTEM.md §6.8) —, plus « Recréer les N ».
    // Le seed date un changement d'environnement de « crm-production » après la
    // création de « helo-web-1 » : c'est lui, et lui seul, qui le porte.
    const destructifs = await page.$$eval('.bouton--destructif',
      (l) => l.map((b) => [b.dataset.recreation ?? '', b.dataset.conteneur ?? '']));
    assert.deepEqual(destructifs.sort(), [['tous', ''], ['un', 'helo-web-1']]);

    // §36.7 : une lecture ne se journalise pas. Le relevé passe toutes les cinq
    // secondes ; le journaliser le remplirait de bruit.
    const { corps } = await pile.lireSparkd('/v1/audit?limit=200');
    assert.ok(!JSON.stringify(corps.entries).includes('docker_read'));
  });
});

test('quitter l’onglet ARRÊTE la collecte', async () => {
  await parcours('docker-collecte-arretee', async () => {
    // §37.6 : une console qui interroge en permanence un Spark qu'on ne regarde
    // plus consomme le quota du locataire pour rien.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });

    // On compte les relevés qui partent, en écoutant les requêtes du navigateur.
    let releves = 0;
    const compter = (requete) => {
      if (requete.url().includes('/api/spark/docker')) releves += 1;
    };
    page.on('request', compter);

    // On quitte l'onglet, puis on laisse passer DEUX cadences.
    await page.click('.onglet[href$="/journal"]');
    await page.waitForSelector('.onglet[href$="/journal"][aria-current="page"]',
                               { timeout: 10000 });
    await page.waitForFunction(
      () => new Promise((r) => setTimeout(() => r(true), 11000)), { timeout: 15000 });

    page.off('request', compter);
    assert.equal(releves, 0,
      `la collecte a continué après le départ : ${releves} relevé(s)`);
  });
});

test('ouvrir un conteneur montre son identité, ses réseaux et ses journaux', async () => {
  await parcours('docker-conteneur-ouvert', async () => {
    // §29.3 : on ouvre le conteneur EN CLIQUANT dessus, jamais par une URL.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
    await page.click('button[data-conteneur="helo-web-1"]');

    await page.waitForSelector('#titre-conteneur', { timeout: 15000 });
    assert.equal(await page.textContent('#titre-conteneur'), 'helo-web-1');

    // §5.4 : une surface, un sujet. La liste a cédé la place.
    assert.equal(await page.$$eval('tbody tr', (l) => l.length), 0);

    await page.waitForSelector('pre.terminal', { timeout: 15000 });
    const ecran = await page.textContent('.principal');

    // L'identité, dite en français (§14.7), et sans code de sortie : ce
    // conteneur TOURNE, en afficher un ferait lire qu'il s'est terminé (§14.6).
    assert.match(ecran, /en marche/);
    assert.ok(!/Code de sortie/.test(ecran), 'un conteneur en marche n’en a pas');
    assert.match(ecran, /nginx:alpine/);

    // Ses réseaux et ses volumes, lus sur le Spark.
    assert.match(ecran, /helo_default/);
    assert.match(ecran, /172\.18\.0\.2/);
    assert.match(ecran, /\/var\/lib\/postgresql\/data/);

    // Les journaux, BORNÉS, et la troncature ANNONCÉE : le doublon en écrit
    // deux cents pile, soit la borne du §37.6 ter.
    const lignes = (await page.textContent('pre.terminal')).trim().split('\n');
    assert.equal(lignes.length, 200, 'la borne est tenue');
    assert.match(ecran, /200 dernières lignes/);

    // Les horodatages sont ceux du LOCATAIRE, rendus tels quels.
    assert.match(lignes[0], /^2026-08-20T18:52:\d\d\.000000000Z ligne 1$/);

    // §37.6 ter : l'exploitant doit savoir qu'il lit un texte non relu.
    assert.match(ecran, /vient du\s+locataire/);
    assert.match(ecran, /ni caviardé/);

    // §36.7 : ces lectures ne se journalisent pas non plus.
    const { corps } = await pile.lireSparkd('/v1/audit?limit=200');
    const journal = JSON.stringify(corps.entries);
    assert.ok(!/container_read|logs_read/.test(journal));
  });
});

test('un conteneur ARRÊTÉ montre son code de sortie, et son silence se distingue', async () => {
  await parcours('docker-conteneur-arrete', async () => {
    // Le cas qu'on vient chercher quand une pile ne répond plus : pourquoi
    // s'est-elle arrêtée, et qu'a-t-elle écrit avant.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
    await page.click('button[data-conteneur="helo-base-1"]');
    await page.waitForSelector('#titre-conteneur', { timeout: 15000 });
    // On attend le CONTENU, pas un élément qui existe déjà pendant le chargement (`.absence` y figure) : sous charge, la lecture
    // se faisait avant l'inspection et ne trouvait pas « Code de sortie » — rouge une fois en campagne, vert trois fois seul.
    await page.waitForFunction(() => /Code de sortie/.test(document.querySelector('.principal')?.textContent ?? ''),
      null, { timeout: 15000 });
    await page.waitForSelector('.absence, pre.terminal', { timeout: 15000 });

    const ecran = await page.textContent('.principal');
    assert.match(ecran, /Code de sortie/);
    assert.match(ecran, /137/);
    assert.match(ecran, /arrêté/);

    // §14.6 : « n'a rien écrit » et « a disparu » sont deux faits différents.
    // Ce conteneur existe et se tait ; l'écran le dit, sans alerter.
    assert.match(ecran, /n’a rien écrit/);
    assert.ok(!/a disparu/.test(ecran));
    assert.equal(await page.$$eval('[role="alert"]', (l) => l.length), 0);
  });
});

test('ouvrir un conteneur SUSPEND le relevé de la liste', async () => {
  await parcours('docker-releve-suspendu', async () => {
    // §37.6 : la liste a cédé la place ; continuer à la relever consommerait le
    // quota du locataire pour un écran que personne ne regarde.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
    await page.click('button[data-conteneur="helo-web-1"]');
    await page.waitForSelector('pre.terminal', { timeout: 15000 });

    let releves = 0;
    const compter = (requete) => {
      if (requete.url().includes('/api/spark/docker')) releves += 1;
    };
    page.on('request', compter);
    await page.waitForFunction(
      () => new Promise((r) => setTimeout(() => r(true), 11000)), { timeout: 15000 });
    page.off('request', compter);
    assert.equal(releves, 0, `la liste a continué d’être relevée : ${releves}`);

    // Et refermer la REPREND : sans cela, la liste resterait figée pour de bon.
    await page.click('button[data-docker="fermer"]');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
  });
});

test('un conteneur DISPARU pendant qu’on le regarde est dit, sans crier à la panne', async () => {
  await parcours('docker-conteneur-disparu', async () => {
    // §37.6 ter : le locataire a le droit de supprimer son conteneur pendant
    // qu'on le lit. Le doublon rend 1 à la DEUXIÈME lecture, comme le vrai
    // Docker — c'est la course, et elle s'éprouve au clavier par « Relire ».
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
    await page.click('button[data-conteneur="helo-web-1"]');
    await page.waitForSelector('pre.terminal', { timeout: 15000 });

    await page.click('button[data-docker="relire"]');
    // On attend l'ISSUE, pas la disparition du terminal. Celle-ci survient dès
    // que la relecture COMMENCE : entre elle et la réponse du doublon, l'écran
    // ne porte ni journaux ni verdict, et une preuve qui s'y arrête juge un
    // état transitoire. Mesuré le 2026-09-08 — ce parcours gagnait la course
    // joué seul et la perdait en campagne, ce qui est la signature exacte d'une
    // attente posée sur le mauvais signal (§29).
    await page.waitForSelector('.avertissement', { timeout: 15000 });
    assert.equal(await page.$('pre.terminal'), null,
      'les journaux d’un conteneur disparu ne restent pas à l’écran');

    const ecran = await page.textContent('.principal');
    // Le fait est DIT, et il n'est pas présenté comme un défaut de la console.
    assert.ok(!/rien écrit/.test(ecran), 'un absent n’a pas « rien écrit »');
    // §25.1 : le rouge est réservé au refus du serveur. Une course perdue est un
    // avertissement — la dire en rouge contredirait à l'œil le texte qui la dit.
    assert.equal(await page.$$eval('.refus', (l) => l.length), 0);
    // Et le retour à la liste reste offert : on n'est pas coincé sur un absent.
    await page.click('button[data-docker="fermer"]');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
  });
});

test('sur 390 px, les journaux défilent dans LEUR bloc et la page ne déborde pas', async () => {
  await parcours('docker-conteneur-etroit', async () => {
    // §8.1 : la page ne défile jamais horizontalement. Un journal contient des
    // lignes très longues — une requête HTTP complète en fait couramment cent
    // cinquante colonnes — et c'est LUI qui doit défiler, pas l'écran.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
    await page.click('button[data-conteneur="helo-web-1"]');
    await page.waitForSelector('pre.terminal', { timeout: 15000 });

    const avant = await page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    const mesure = await page.evaluate(() => {
      const large = document.documentElement.clientWidth;
      const pre = document.querySelector('pre.terminal');
      const fiche = document.querySelector('.fiche-conteneur');
      const deborde = (n) => n
        ? Math.round(n.getBoundingClientRect().right - large) : null;
      return { journal: deborde(pre), fiche: deborde(fiche),
               // Le journal DOIT défiler chez lui : sans quoi il n'y aurait rien
               // à faire des lignes longues, sinon les tronquer.
               defile: pre ? pre.scrollWidth > pre.clientWidth : false };
    });
    await page.setViewportSize(avant);
    assert.ok(mesure.journal <= 1, `le journal déborde de ${mesure.journal} px`);
    assert.ok(mesure.fiche <= 1, `la fiche déborde de ${mesure.fiche} px`);
    // La barre d'onglets, elle, déborde — c'est INC-07, antérieur à cette unité
    // et consigné au registre. On ne le corrige pas ici, et on ne le masque pas
    // non plus : cette preuve mesure ce que l'unité AJOUTE.
  });
});

test('revenir sur l’onglet repart de la LISTE, jamais d’un journal figé', async () => {
  await parcours('docker-retour-liste', async () => {
    // Retrouver un texte qu'on n'a pas demandé le ferait lire comme courant.
    await ouvrir('crm-production', 'docker');
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
    await page.click('button[data-conteneur="helo-web-1"]');
    await page.waitForSelector('pre.terminal', { timeout: 15000 });

    await page.click('.onglet[href$="/journal"]');
    await page.waitForSelector('.onglet[href$="/journal"][aria-current="page"]',
                               { timeout: 10000 });
    await page.click('.onglet[href$="/docker"]');
    await page.waitForSelector('#titre-docker', { timeout: 15000 });
    assert.equal(await page.$$eval('pre.terminal', (l) => l.length), 0);
    await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
  });
});

// --- SPK-45 · LES GESTES SUR UN CONTENEUR (§37.7) --------------------------

/** Ouvre un conteneur de « crm-production » depuis la liste, à la souris. */
async function ouvrirConteneur(nom, spark = 'crm-production') {
  await ouvrir(spark, 'docker');
  await page.waitForSelector('.table-defilante table tbody tr', { timeout: 15000 });
  await page.click(`button[data-conteneur="${nom}"]`);
  await page.waitForSelector('#titre-conteneur', { timeout: 15000 });
  await page.waitForFunction(
    () => !document.body.innerText.includes('Inspection en cours'), { timeout: 15000 });
}

test('arrêter un conteneur : la confirmation NOMME l’effet, et le journal le retient',
     async () => {
  await parcours('geste-arreter', async () => {
    await ouvrirConteneur('helo-web-1');

    // §29.3 : on demande le geste EN CLIQUANT, jamais par un appel d'API.
    await page.click('button[data-geste="stop"]');
    await page.waitForSelector('.confirmation', { timeout: 10000 });

    // §6.23 : l'effet est décrit, jamais un « êtes-vous sûr ».
    const confirmation = await page.textContent('.confirmation');
    assert.match(confirmation, /helo-web-1/);
    assert.match(confirmation, /La production servie par « helo-web-1 » s’interrompt/);
    assert.ok(!/êtes-vous sûr/i.test(confirmation));
    assert.match(confirmation, /inscrit au journal/);

    // §6.22 : le focus ENTRE dans la confirmation.
    const focalise = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-geste-confirme'));
    assert.equal(focalise, 'stop', 'le focus entre dans la confirmation');

    await page.click('[data-geste-confirme="stop"]');
    await page.waitForSelector('.succes', { timeout: 15000 });
    const issue = await page.textContent('.succes');
    assert.match(issue, /c’est fait/);
    assert.match(issue, /helo-web-1/);

    // CLAUDE.md §15 : on LIT `sparkd` pour constater l'effet, jamais pour agir.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.container_stop');
    const inscrit = corps.entries[0];
    assert.ok(inscrit, 'le geste doit être au journal');
    assert.equal(inscrit.result, 'ok');
    // Le nom est humain et peut changer ; le journal cible l'identifiant
    // immuable que sparkd a réellement attribué au Spark (§36.9, §37.7.4).
    const { corps: sparkCible } = await pile.lireSparkd('/v1/sparks/crm-production');
    assert.notEqual(sparkCible.id, sparkCible.name);
    assert.equal(inscrit.target_id, sparkCible.id);
    assert.equal(JSON.parse(inscrit.payload).container, 'helo-web-1');
  });
});

test('annuler une confirmation ne fait RIEN, et rend le focus au déclencheur', async () => {
  await parcours('geste-annule', async () => {
    // Une confirmation dont l'annulation agirait quand même serait pire que pas
    // de confirmation du tout.
    const { corps: avant } = await pile.lireSparkd('/v1/audit?action=spark.container_kill');
    await ouvrirConteneur('helo-web-1');
    await page.click('button[data-geste="kill"]');
    await page.waitForSelector('.confirmation', { timeout: 10000 });
    await page.click('[data-geste-annule]');
    await page.waitForFunction(
      () => !document.querySelector('.confirmation'), { timeout: 10000 });

    // §6.22 : l'annulation rend le focus au déclencheur.
    const focalise = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-geste'));
    assert.equal(focalise, 'kill');

    const { corps: apres } = await pile.lireSparkd('/v1/audit?action=spark.container_kill');
    assert.equal(apres.entries.length, avant.entries.length,
      'annuler n’a rien inscrit, donc rien fait');
  });
});

test('tuer un conteneur DÉJÀ ARRÊTÉ le dit, sans crier à la panne', async () => {
  await parcours('geste-deja-arrete', async () => {
    // MESURÉ (§37.7.1) : le seul geste non idempotent. L'état voulu est
    // pourtant déjà celui-là — ce n'est pas un échec du produit.
    await ouvrirConteneur('helo-base-1');
    await page.click('button[data-geste="start"]');
    await page.waitForSelector('.confirmation', { timeout: 10000 });
    await page.click('[data-geste-confirme="start"]');
    await page.waitForSelector('.succes', { timeout: 15000 });

    // « helo-base-1 » est arrêté dans l'inventaire : le doublon fait échouer son
    // « kill » avec « is not running », comme le vrai Docker.
    await ouvrirConteneur('helo-base-1');
    const rendu = await page.content();
    if (rendu.includes('data-geste="kill"')) {
      await page.click('button[data-geste="kill"]');
      await page.click('[data-geste-confirme="kill"]');
      await page.waitForSelector('.avertissement', { timeout: 15000 });
      const issue = await page.textContent('.avertissement');
      assert.match(issue, /ne tournait pas/);
      assert.ok(!/panne/i.test(issue));
      // §25.1 : ce n'est pas un refus, donc pas de rouge.
      assert.equal(await page.$$eval('.refus', (l) => l.length), 0);
    }
  });
});

test('un Spark GELÉ refuse le geste et LAISSE la lecture (§37.7)', async () => {
  await parcours('geste-gel', async () => {
    // La DoD de SPK-45. On arme la protection DEPUIS L'ÉCRAN, comme un
    // exploitant, puis on la rend — les parcours partagent une pile.
    //
    // « postgres-dedie » et non « boutique » : il faut un Spark EN MARCHE, sinon
    // l'onglet Docker n'a pas d'inventaire et l'on éprouverait l'arrêt du Spark
    // au lieu du gel. Mesuré — « boutique » est arrêté dans le seed.
    await ouvrir('postgres-dedie');
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot',
                               { timeout: 10000 });
    await page.fill('#protection-mot', 'gel-des-gestes');
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Armée'), { timeout: 10000 });

    try {
      await ouvrirConteneur('helo-web-1', 'postgres-dedie');

      // Les gestes sont PRÉSENTS, désactivés et expliqués (§1.4, §37.7.3).
      const boutons = await page.$$eval('button[data-geste]',
        (l) => l.map((b) => ({ cle: b.dataset.geste, gele: b.disabled })));
      assert.ok(boutons.length >= 3, 'les gestes restent visibles');
      assert.ok(boutons.every((b) => b.gele), 'et tous sont désactivés');

      const ecran = await page.textContent('.principal');
      assert.match(ecran, /Levez la protection/);
      assert.match(ecran, /Infos/);

      // …et la LECTURE reste entière : c'est l'arbitrage du §37.7.
      assert.ok(await page.$('pre.terminal'), 'les journaux restent lisibles');
      assert.match(ecran, /Réseaux/);
      const relire = await page.$eval('[data-docker="relire"]', (b) => b.disabled);
      assert.equal(relire, false, 'relire est une lecture, pas un geste');
    } finally {
      // Ce parcours REND l'état qu'il a trouvé : laisser ce Spark armé ferait
      // échouer ceux qui le pilotent ensuite — et c'est la bonne défaillance,
      // la protection mord vraiment.
      await ouvrir('postgres-dedie');
      await page.click('[data-ouvre="protection"]');
      await page.waitForSelector('dialog.modale[open] #protection-mot',
                                 { timeout: 10000 });
      await page.fill('#protection-mot', 'gel-des-gestes');
      await page.click('dialog.modale[open] [data-engage="protection"]');
      await page.waitForFunction(
        () => document.body.innerText.includes('Désarmée'), { timeout: 10000 });
    }
  });
});

// --- SPK-132 · RECRÉER UN CONTENEUR DE PILE COMPOSE (§37.7.5) --------------

test('recréer un conteneur de pile : la confirmation nomme le fichier, le clavier engage, le journal retient', async () => {
  await parcours('spk132-recreer', async () => {
    // @verifies docs/BACKLOG.md#SPK-132 · docs/DAT.md §37.7.5 (ce qui est
    //           offert, la confirmation, les états), §37.7.4 (la cinquième
    //           action) · docs/DESIGN_SYSTEM_APP.md SPK-DS-35
    //
    // Le doublon rend pour « helo-web-1 » les étiquettes d'une pile Compose,
    // aucune pour « distroless-1 », et fait échouer Compose sur « helo-base-1 »
    // comme sur une image absente.
    await ouvrirConteneur('helo-web-1');
    const fiche = await page.innerText('.fiche-conteneur');
    assert.match(fiche, /Pile Compose\s+helo · service web/);
    assert.match(fiche, /Fichier de composition\s+\/srv\/helo\/compose\.yml/);
    assert.doesNotMatch(fiche, /Créé hors Compose/);

    await page.click('button[data-geste="recreate"]');
    await page.waitForSelector('.confirmation', { timeout: 10000 });
    const confirmation = await page.innerText('.confirmation');
    assert.match(confirmation, /Recréer « helo-web-1 » \?/);
    assert.match(confirmation, /supprimé puis recréé d’après \/srv\/helo\/compose\.yml, tel qu’il est aujourd’hui/);
    assert.match(confirmation, /relit \/etc\/spark\/env et \/run\/spark\/secrets/);
    assert.match(confirmation, /hors de ses volumes est perdu/);
    // SPK-DS-35 : destructif — la confirmation rouge, pas l'accent du « sensible ».
    assert.equal(await page.$eval('.confirmation',
      (b) => b.classList.contains('confirmation--sensible')), false);
    assert.equal(await page.evaluate(
      () => document.activeElement?.getAttribute('data-geste-confirme')), 'recreate',
    'le focus entre dans la confirmation');
    await capturer('spk132-recreer-confirmation', { hauteur: 1000 });

    // Au CLAVIER : le focus est sur le bouton d'engagement.
    await page.keyboard.press('Enter');
    await page.waitForSelector('.succes', { timeout: 15000 });
    const issue = await page.innerText('.succes');
    assert.match(issue, /Recréer : c’est fait/);
    assert.match(issue, /d’après \/srv\/helo\/compose\.yml : il a relu ses deux fichiers/);
    await page.waitForFunction(
      () => !document.body.innerText.includes('Inspection en cours'), null, { timeout: 15000 });
    await capturer('spk132-recreer-fait', { hauteur: 1000 });

    // CLAUDE.md §15 : on LIT le journal pour constater, jamais pour agir.
    const { corps } = await pile.lireSparkd('/v1/audit?action=spark.container_recreate');
    const inscrit = corps.entries.find((e) => JSON.parse(e.payload).container === 'helo-web-1');
    assert.ok(inscrit, 'la recréation doit être au journal, sous SA propre action');
    assert.equal(inscrit.result, 'ok');

    // Hors Compose : le geste n'existe pas, et l'inspection dit pourquoi.
    await ouvrirConteneur('distroless-1');
    assert.equal(await page.$('button[data-geste="recreate"]'), null);
    assert.match(await page.innerText('.fiche-conteneur'),
      /Créé hors Compose : il ne se recrée pas depuis la console/);

    // Un refus de Compose se rend tel quel — sa dernière ligne —, en rouge, et
    // s'inscrit comme refusé.
    await ouvrirConteneur('helo-base-1');
    await page.click('button[data-geste="recreate"]');
    await page.waitForSelector('.confirmation', { timeout: 10000 });
    assert.match(await page.innerText('.confirmation'), /puis il est démarré/);
    await page.click('[data-geste-confirme="recreate"]');
    await page.waitForSelector('.fiche-conteneur .refus', { timeout: 15000 });
    const refus = await page.innerText('.fiche-conteneur .refus');
    assert.match(refus, /Recréer : Compose a refusé/);
    assert.match(refus, /No such image: postgres:16/);
    const { corps: refuses } = await pile.lireSparkd('/v1/audit?action=spark.container_recreate');
    const refuse = refuses.entries.find((e) => JSON.parse(e.payload).container === 'helo-base-1');
    assert.equal(refuse?.result, 'denied');
    await capturer('spk132-recreer-refus', { hauteur: 1000 });

    // 390 px : la confirmation tient, sans défilement de page.
    await ouvrirConteneur('helo-web-1');
    await page.setViewportSize({ width: 390, height: 1400 });
    await page.click('button[data-geste="recreate"]');
    await page.waitForSelector('.confirmation', { timeout: 10000 });
    assert.equal(await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
    false, 'la page défile horizontalement à 390 px');
    await page.locator('.confirmation').evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {}) /* cosmétique : la ligne peut être repeinte pendant l'attente de stabilité */;
    await capturer('spk132-recreer-mobile', { largeur: 390, hauteur: 1400 });
    await page.click('[data-geste-annule]');
    await page.setViewportSize({ width: 1440, height: 1300 });
  });
});

// --- SPK-45 tranche 2 · LE TERMINAL DANS UN CONTENEUR (§37.4.7) ------------

test('entrer dans un conteneur : la bannière le NOMME, le journal le distingue',
     async () => {
  await parcours('terminal-conteneur', async () => {
    // §29.3 : on y entre EN CLIQUANT depuis la fiche du conteneur.
    await ouvrirConteneur('helo-web-1');
    await page.click('button[data-docker="terminal"]');

    // La session vit sur l'onglet Terminal (SPK-DS-04), pas sous Docker.
    await page.waitForSelector('.onglet[href$="/terminal"][aria-current="page"]',
                               { timeout: 15000 });
    // Le bandeau existe aussi pendant l'ouverture ; la commande « Fermer »
    // prouve que la réponse du serveur a bien apporté le chemin conteneur.
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 15000 });

    const bandeau = await page.textContent('.bandeau-terminal');
    // §9.8 : la couleur seule ne distingue pas — le libellé le dit en toutes
    // lettres, et le conteneur est NOMMÉ. Deux conteneurs d'une même pile se
    // ressemblent, et taper la mauvaise commande dans le mauvais est l'erreur
    // que cette ligne existe pour empêcher.
    assert.match(bandeau, /Conteneur/);
    assert.match(bandeau, /pas dans le Spark/);
    assert.match(bandeau, /helo-web-1/);
    assert.match(bandeau, /\/bin\/bash/, 'le shell SONDÉ, pas un shell supposé');

    // CLAUDE.md §15 : on LIT `sparkd` pour constater l'effet.
    const { corps } = await pile.lireSparkd(
      '/v1/audit?action=spark.container_terminal_open');
    const inscrit = corps.entries[0];
    assert.ok(inscrit, 'l’ouverture doit porter l’action du CONTENEUR');
    // Même cible stable que les gestes : le conteneur est dans la charge,
    // le Spark est référencé par son identifiant, jamais par son nom mutable.
    const { corps: sparkCible } = await pile.lireSparkd('/v1/sparks/crm-production');
    assert.notEqual(sparkCible.id, sparkCible.name);
    assert.equal(inscrit.target_id, sparkCible.id);
    assert.equal(JSON.parse(inscrit.payload).container, 'helo-web-1');

    // Et elle ne se confond pas avec un terminal de Spark.
    const spark = await pile.lireSparkd('/v1/audit?action=spark.terminal_open');
    assert.ok(!JSON.stringify(spark.corps.entries).includes('helo-web-1'));
  });
});

test('fermer la session d’un conteneur, et le journal porte sa DURÉE', async () => {
  await parcours('terminal-conteneur-ferme', async () => {
    await ouvrirConteneur('helo-web-1');
    await page.click('button[data-docker="terminal"]');
    await page.waitForSelector('[data-terminal="fermer"]', { timeout: 15000 });

    // SPK-75 : quitter l'onglet ne ferme plus rien. C'est la fermeture
    // EXPLICITE qui termine la session — et c'est elle qui doit porter la durée
    // au journal, puisque c'est désormais le seul geste d'arrêt de l'opérateur.
    await page.locator('[data-terminal="fermer"]').click();
    await page.waitForSelector('[data-terminal="ouvrir"]', { timeout: 15000 });

    const { corps } = await pile.lireSparkd(
      '/v1/audit?action=spark.container_terminal_close');
    const ferme = corps.entries[0];
    assert.ok(ferme, 'la fermeture porte l’action du conteneur');
    const charge = JSON.parse(ferme.payload);
    assert.equal(charge.container, 'helo-web-1');
    assert.equal(typeof charge.duration_seconds, 'number');
    assert.equal(charge.reason, 'sortie');
  });
});

test('un conteneur SANS SHELL le dit, et n’ouvre pas de fenêtre noire', async () => {
  await parcours('terminal-conteneur-sans-shell', async () => {
    // §37.4.7 : une image « distroless » n'embarque aucun shell, et c'est un
    // choix de sécurité du locataire — pas une panne.
    const { corps: avant } = await pile.lireSparkd(
      '/v1/audit?action=spark.container_terminal_open');
    await ouvrirConteneur('distroless-1');
    await page.click('button[data-docker="terminal"]');
    await page.waitForSelector('.onglet[href$="/terminal"][aria-current="page"]',
                               { timeout: 15000 });
    await page.waitForFunction(
      () => document.body.innerText.includes('pas de shell'), { timeout: 15000 });

    const ecran = await page.textContent('.principal');
    assert.match(ecran, /pas de shell/);
    assert.match(ecran, /distroless/);
    assert.match(ecran, /pas une panne/);
    // Aucune SESSION n'est ouverte : la commande d'ouverture est toujours là,
    // et rien n'a été inscrit au journal.
    //
    // On ne mesure PAS l'absence de bannière : elle s'affiche même sans session
    // — c'est INC-10, antérieur à cette unité et laissé inchangé.
    assert.ok(await page.$('[data-terminal="ouvrir"]'),
              'le terminal du Spark reste offert : ce refus n’est pas une impasse');
    // …et rien n'est inscrit au journal : il ne s'est rien passé.
    const { corps: apres } = await pile.lireSparkd(
      '/v1/audit?action=spark.container_terminal_open');
    assert.equal(apres.entries.length, avant.entries.length);
  });
});

test('un conteneur ARRÊTÉ n’offre pas d’y entrer', async () => {
  await parcours('terminal-conteneur-arrete', async () => {
    // §1.4 : une commande qui ne peut pas aboutir n'a rien à faire à l'écran.
    await ouvrirConteneur('helo-base-1');
    assert.equal(await page.$$eval('[data-docker="terminal"]', (l) => l.length), 0);
    // …alors que la lecture, elle, reste offerte.
    assert.ok(await page.$('[data-docker="relire"]'));
  });
});

test('un Spark GELÉ laisse entrer dans un conteneur (§37.7)', async () => {
  await parcours('terminal-conteneur-gel', async () => {
    // La seconde moitié de la DoD : le gel refuse les GESTES, laisse la lecture
    // ET laisse le terminal. Le bloquer pousserait à désarmer pour regarder,
    // donc à oublier de réarmer (§35.4).
    await ouvrir('postgres-dedie');
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot',
                               { timeout: 10000 });
    await page.fill('#protection-mot', 'gel-du-terminal');
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForFunction(
      () => document.body.innerText.includes('Armée'), { timeout: 10000 });

    try {
      await ouvrirConteneur('helo-web-1', 'postgres-dedie');
      // Le bouton est là, ACTIF, malgré le gel.
      const bouton = await page.$eval('[data-docker="terminal"]', (b) => b.disabled);
      assert.equal(bouton, false, 'le terminal reste offert sous gel');

      await page.click('button[data-docker="terminal"]');
      await page.waitForSelector('[data-terminal="fermer"]', { timeout: 15000 });
      const bandeau = await page.textContent('.bandeau-terminal');
      assert.match(bandeau, /helo-web-1/);
      // …et la bannière rappelle que ce Spark est protégé (§35.4).
      assert.match(bandeau, /protégé/);
    } finally {
      await ouvrir('postgres-dedie');
      await page.click('[data-ouvre="protection"]');
      await page.waitForSelector('dialog.modale[open] #protection-mot',
                                 { timeout: 10000 });
      await page.fill('#protection-mot', 'gel-du-terminal');
      await page.click('dialog.modale[open] [data-engage="protection"]');
      await page.waitForFunction(
        () => document.body.innerText.includes('Désarmée'), { timeout: 10000 });
    }
  });
});

// --- SPK-38 · L'ANCRE VOIT CE QUE LA CHAÎNE NE PEUT PAS VOIR ----------------
//
// CE BLOC EST LE DERNIER DU FICHIER, ET IL DOIT LE RESTER. Le parcours ci-dessous
// coupe la fin du journal DANS LA BASE de la pile — c'est l'attaque même qu'il
// éprouve, et elle n'est pas annulable. Tout parcours écrit après lui lirait un
// journal amputé et une ancre en alerte, sans que rien ne le lui dise.

/** Ouvre l'onglet Journal PAR LA NAVIGATION, comme un exploitant (§36.8.1). */
async function ouvrirJournalDeLaForge() {
  await accueil();
  await page.click('nav a[href="#/forge"]');
  await page.waitForSelector('#titre-pools', { timeout: 10000 });
  await page.click('.onglet[href="#/forge/journal"]');
  await page.waitForSelector('#titre-journal-forge', { timeout: 10000 });
}

const DD_ANCRE = '#titre-integrite ~ .definitions .def:nth-child(2) dd';
const DD_CHAINE = '#titre-integrite ~ .definitions .def:nth-child(1) dd';

/**
 * Déclenche le relevé AU CLAVIER et attend le REPEINT, pas un texte.
 *
 * Attendre un libellé particulier ferait passer le test pour une autre raison
 * que celle qu'il éprouve ; attendre que le bloc « ait quelque chose » est pire
 * encore — MESURÉ : au deuxième relevé la condition était déjà vraie avant même
 * que la requête ne parte, et le parcours relisait le verdict PRÉCÉDENT.
 *
 * On marque donc le noeud courant, et on attend qu'il ait été remplacé ET que le
 * bouton soit ressorti de son état occupé. Les deux ensemble : `verifierChaine`
 * repeint DEUX fois, et le premier repeint efface déjà la marque alors que
 * l'ancre porte encore la valeur d'avant.
 */
async function releverAuClavier() {
  await page.$eval(DD_ANCRE, (dd) => { dd.dataset.avant = 'oui'; });
  await page.focus('[data-action="verifier-chaine"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction((selecteur) => {
    const dd = document.querySelector(selecteur);
    const bouton = document.querySelector('[data-action="verifier-chaine"]');
    return !!dd && dd.dataset.avant !== 'oui' && !!bouton && !bouton.disabled;
  }, DD_ANCRE, { timeout: 15000 });
  return page.textContent(DD_ANCRE);
}

test('l’ancre SIGNALE une histoire qui ne prolonge pas la précédente', async () => {
  await parcours('journal-ancre-troncature', async () => {
    // 1. La console pose sa référence, depuis l'écran et au clavier.
    await ouvrirJournalDeLaForge();
    const pose = await releverAuClavier();
    assert.match(pose, /Première comparaison|L’histoire se prolonge|Rien de nouveau/,
      'avant l’attaque, l’ancre ne doit rien avoir à signaler');
    assert.ok(!pose.includes('raccourci') && !pose.includes('remplacé'),
      `l’ancre alerte AVANT toute altération : ${pose}`);

    // 2. Combien d'entrées la Forge porte-t-elle ? On LIT pour constater
    //    (§29.3) : la troncature doit être assez profonde pour que la longueur
    //    recule réellement sous celle que la console vient de retenir.
    const { corps: liste } = await pile.lireSparkd('/v1/audit?limit=100000');
    const chainees = liste.entries.filter((e) => e.entry_hash).length;
    assert.ok(chainees > 10,
      `le seed doit écrire assez d’entrées pour que la coupe soit franche (${chainees})`);

    // 3. L'ATTAQUE, hors du produit. On coupe la FIN du journal en base : le
    //    préfixe qui reste est une chaîne parfaitement valide, et c'est tout le
    //    problème (§36.1). Aucun geste de l'interface ne peut faire cela.
    //
    //    Le verrou de SPK-37 refuse ce `DELETE` — MESURÉ, et c'est le produit
    //    qui fonctionne. Il faut donc lever le déclencheur d'abord, puis le
    //    remettre : c'est exactement le pouvoir que l'ancre suppose à
    //    l'adversaire (§36.1 — qui peut écrire dans le fichier peut aussi
    //    recalculer la chaîne, donc a fortiori désarmer une garde locale).
    //    Le remettre en place n'est pas une politesse : sans lui, la suite du
    //    parcours n'éprouverait plus la Forge que le produit livre.
    await pile.alterer(
      'DROP TRIGGER audit_log_immuable_delete;\n'
      + 'DELETE FROM audit_log WHERE id > '
      + '(SELECT id FROM audit_log ORDER BY id LIMIT 1 OFFSET 2);\n'
      + 'CREATE TRIGGER audit_log_immuable_delete\n'
      + 'BEFORE DELETE ON audit_log\n'
      + 'BEGIN\n'
      + "    SELECT RAISE(ABORT, 'audit_log est en ecriture seule : DELETE refuse');\n"
      + 'END;');

    // Le verrou est bien REVENU : la suite de ce parcours doit s'exécuter contre
    // la Forge que le produit livre, pas contre une Forge désarmée.
    await assert.rejects(
      () => pile.alterer('DELETE FROM audit_log WHERE id = '
        + '(SELECT id FROM audit_log ORDER BY id LIMIT 1);'),
      /DELETE refuse/, 'le déclencheur d’immuabilité doit avoir été rétabli');

    // 4. Le même geste, au même endroit, par le même chemin.
    const verdict = await releverAuClavier();

    // La chaîne, elle, ne voit RIEN : elle est intacte, et elle le dit.
    const chaine = await page.textContent(DD_CHAINE);
    assert.match(chaine, /Chaîne intacte/,
      'une chaîne coupée à la fin reste valide — c’est précisément le point');

    // L'ancre, elle, le voit.
    assert.match(verdict, /Le journal a raccourci/);

    // Le verdict CHIFFRE l'écart au lieu de l'affirmer, et c'est le recul lui-même
    // qui est la preuve. On ne fige pas les deux nombres : le relevé s'inscrit au
    // journal avant de lire la tête, donc la Forge en annonce une de plus que ce
    // qui reste. Ce qui doit être vrai, c'est le RECUL.
    const [, retenu, annonce] = verdict.match(
      /avait retenu (\d+) entrée\(s\)[\s\S]*?annonce (\d+)/) ?? [];
    assert.ok(retenu && annonce, `l’écart n’est pas chiffré à l’écran : ${verdict}`);
    assert.ok(Number(retenu) > 10,
      `la console doit avoir retenu une histoire consistante : ${retenu}`);
    assert.ok(Number(annonce) < Number(retenu),
      `la longueur doit avoir RECULÉ : ${annonce} n’est pas inférieur à ${retenu}`);

    // …et il est ANNONCÉ, comme l'est une rupture de chaîne (DESIGN_SYSTEM.md
    // §9.7, §14.8) : la structure porte la nature, pas la seule couleur.
    const forme = await page.$eval(DD_ANCRE, (dd) => ({
      alerte: !!dd.querySelector('[role="alert"]'),
      danger: !!dd.querySelector('.badge--danger'),
    }));
    assert.equal(forme.alerte, true, 'l’alerte d’ancre est une région annoncée');
    assert.equal(forme.danger, true);

    // 5. Le point que le §36.9.6 tranche : l'ancre n'est PAS écrasée par une
    //    alerte. Un second relevé alerte encore — sinon le signal s'effacerait
    //    avec la preuve, et tout paraîtrait normal au relevé suivant.
    const encore = await releverAuClavier();
    assert.match(encore, /Le journal a raccourci/,
      'un relevé de plus ne doit pas absoudre la Forge');
  });
});

// --- LE DOSSIER DE DÉPLOIEMENT (SPK-85, docs/DAT.md §44.9) -------------------

/**
 * @verifies docs/BACKLOG.md#SPK-85 · docs/DAT.md §44.9 (le dossier), §44.9.2
 *           (ce qu'il porte de plus), §44.9.3 (aucune valeur de secret),
 *           §44.9.5 (une section, pas une modale) · CLAUDE.md §15, §16 ·
 *           docs/BACKLOG.md#SPK-150 · docs/DAT.md §44.11.2 (les trois règles en
 *           tête, la commande qui écrit un `.?`, la liste finale) ·
 *           docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 (la commande d'entrée et le
 *           fragment portent l'alias de clé d'hôte)
 *
 * Le presse-papier est RELU. Vérifier que le bouton affiche « copié » ne
 * prouverait que le rendu — or c'est ce qui est collé ailleurs qui est le
 * produit ici.
 */
test('copier le dossier d’un Spark, et relire ce que le presse-papier a reçu',
     async () => {
  await parcours('dossier-copie', async () => {
    // Le presse-papier n'est pas accessible sans permission accordée, et
    // l'accorder est le geste que le navigateur ferait à la demande d'un humain.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'],
                                          { origin: pile.base });
    // §29.3 : depuis l'accueil, en cliquant. Aucune URL profonde.
    //
    // On AMORCE d'abord, par le geste de l'écran. Le seed ne le fait pas — il
    // rendrait inéprouvables les parcours de SPK-54 et SPK-76, qui exigent une
    // cellule que rien n'a amorcée — et sans relevé le dossier ne porterait ni
    // distribution, ni architecture, ni version de Docker, c'est-à-dire pas ce
    // que ce parcours vient constater.
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-amorcage', { timeout: 10000 });
    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
    await page.click('[data-amorcage="engager"]');
    await page.waitForSelector('.liste-amorcage', { timeout: 20000 });
    // Le dossier est composé au CHARGEMENT de l'écran : on y revient, comme le
    // ferait un exploitant qui vient d'amorcer.
    await ouvrir('crm-production');
    await page.waitForSelector('.dossier [data-dossier-copie]', { timeout: 10000 });

    // Le texte est lisible AVANT d'être collé (SPK-DS-22) : on le déplie comme
    // le ferait quelqu'un qui vérifie ce qu'il envoie à un tiers.
    await page.click('.dossier .repli > summary');
    const affiche = await page.textContent('.dossier__texte');
    assert.match(affiche, /Dossier de déploiement/);

    await page.click('.dossier [data-dossier-copie]');
    await page.waitForSelector('.dossier .succes', { timeout: 10000 });

    const copie = await page.evaluate(() => navigator.clipboard.readText());
    // 1. Ce qu'un agent ne peut trouver nulle part ailleurs : par où l'on entre.
    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production');
    // SPK-212 · §81.2 : la commande et le fragment nomment la clé d'hôte par
    // l'identifiant du registre.
    const entree = `ssh -o HostKeyAlias=spark-${corps.id} root@${corps.ipv4_address}`;
    assert.ok(copie.includes(entree),
      `le dossier doit porter la commande d’entrée : ${copie.slice(0, 400)}`);
    assert.match(copie, /ProxyJump spark-host/);
    assert.ok(copie.includes(`HostKeyAlias spark-${corps.id}`),
      'le fragment ssh_config doit porter l’alias de clé d’hôte');

    // 2. Le contrat que la pile doit respecter.
    assert.match(copie, /env_file:/);
    assert.ok(copie.includes('- /etc/spark/env'));
    assert.ok(copie.includes('- /run/spark/secrets'));

    // 3. Les NOMS des variables et des secrets seedés, jamais leurs valeurs.
    assert.match(copie, /`DATABASE_URL`/);
    assert.match(copie, /`SMTP_PASSWORD`/);
    assert.ok(!copie.includes('postgres://demo:demo@db.interne.example/crm'),
      'une valeur de secret a été copiée — c’est exactement ce que le §44.9.3 interdit');
    assert.ok(!copie.includes('mot-de-passe-de-demonstration'),
      'une valeur de secret du catalogue a été copiée');

    // 4. Le système relevé et le port que la route attend déjà.
    assert.match(copie, /Distribution : debian trixie/);
    assert.match(copie, /- Architecture : /);
    assert.match(copie, /la pile doit écouter sur \*\*8080\*\*/);

    // 5. SPK-99 · §44.9.2 point 4 : ce qu'un agent qui entre en UNE LIGNE ne
    //    verrait jamais. `ssh hôte 'commande'` n'ouvre aucun shell, donc aucun
    //    `motd` — et c'est le `motd` qui dit d'ouvrir le briefing.
    assert.ok(copie.includes(`${entree} 'cat /etc/spark/BRIEFING.md'`),
      `le dossier doit donner la ligne qui lit le briefing sans shell : ${copie.slice(0, 400)}`);

    // 6. SPK-99 · §44.9.7 : la seule voie par laquelle une variable entre, et la
    //    forme que la console accepte. Écrire les fichiers depuis la cellule est
    //    perdu à la prochaine application (§43.2).
    assert.match(copie, /Seul le propriétaire du Spark peut poser une variable/);
    assert.match(copie, /Importer un lot/);
    assert.ok(copie.includes('```dotenv'),
      'le dossier doit porter le bloc que l’agent rend au propriétaire');

    // 7. SPK-101 · §44.2 bis : le chemin par lequel on atteint la pile. Sans ces
    //    phrases, un agent réel a conclu qu'il devait faire publier un port et
    //    demander que l'ingress y soit routé — pour un besoin qui n'existe pas.
    assert.match(copie, /termine le TLS/);
    assert.match(copie, /en clair/);
    assert.match(copie, /ne demande aucun port publié/);
    // Et le cas où un port publié sert vraiment, pour ne pas remplacer une
    // erreur par une autre.
    assert.match(copie, /SMTP/);

    // 8. SPK-101 · §44.2 bis : les trois faits d'exploitation que l'agent avait
    //    supposés — tirage d'image, ce qui relance la pile, où vivent les données.
    assert.match(copie, /docker pull` aboutit/);
    assert.match(copie, /restart:/);
    assert.match(copie, /Un seul disque/);

    // 9. SPK-102 · §44.2 quater : ce que `(TLS, active)` IMPLIQUE. Le fait était
    //    déjà là ; sa conséquence — l'origine publique — ne l'était pas, et un
    //    agent réel a dû la reconstruire seul.
    assert.match(copie, /https:\/\/crm\.example\.com/);
    assert.match(copie, /votre application doit connaître/);
    // Ce que l'ingress applique, ÉNUMÉRÉ par lui et non récité par le texte.
    assert.match(copie, /X-Forwarded-Proto/);
    // L'apostrophe est DROITE : ce texte est rendu par le runtime, pas par
    // l'écran — même remarque qu'au parcours du Spark jamais amorcé.
    assert.match(copie, /n'ajoute aucun en-tête de sécurité/);
    assert.match(copie, /reverse_proxy/);
    // SPK-128 · §18.6 : l'en-tête que l'ingress pose, le protocole qu'il ne sert
    // pas, et l'`Alt-Svc` qu'il retire à la pile — l'exploitant du SSO a dû
    // découvrir seul que le sien n'atteignait jamais le visiteur.
    assert.match(copie, /pas en HTTP\/3/);
    assert.match(copie, /l'ingress pose `Alt-Svc: clear`/);
    assert.match(copie, /\*\*retire\*\* de vos réponses `Alt-Svc`/);
    // SPK-113 · §18.3 : `http://` d'une route TLS est renvoyé vers `https://` en 308 — un fait
    // CALCULÉ depuis la configuration que l'ingress pose (le seed porte des routes TLS), et la
    // nuance qui garde la phrase d'avant vraie : aucun NOM n'est redirigé vers un autre.
    assert.match(copie, /renvoie `http:\/\/` vers `https:\/\/` en `308`/);
    assert.match(copie, /ne redirige aucun \*\*nom\*\* vers un autre/);

    // 10. SPK-102 · §44.2 quinquies, révisé par SPK-193 (§78.10) : la nuance qui
    //     désigne l'interlocuteur — refusé sur-le-champ, c'est le filtre de sortie ;
    //     une connexion qui expire, c'est l'hébergeur. Et la section « Sortie ».
    assert.doesNotMatch(copie, /ne filtre AUCUN port sortant/);
    assert.match(copie, /Connection refused/);
    assert.match(copie, /fermée par l’hébergeur|fermée par l'hébergeur/);
    assert.match(copie, /La sortie de ce Spark est FILTRÉE/);

    // 11. SPK-150 · §44.11.2 : ce que le déploiement DOIT respecter et rendre,
    //     en tête, avant même l'entrée. Les agents lisaient un texte « de
    //     faits » comme du contexte : ils poussaient un `.env`, écrivaient
    //     l'`ENV` du `Dockerfile`, et n'écrivaient aucune des trois notes.
    const zero = copie.indexOf('## 0. Ce que ce déploiement doit respecter');
    assert.ok(zero > 0 && zero < copie.indexOf('## 1. Entrer dans la cellule'),
      `la section 0 doit précéder l’entrée : ${copie.slice(0, 600)}`);
    assert.ok(!copie.includes('Il énonce des faits'),
      'la phrase qui annonçait un texte de faits seulement doit être retirée');
    assert.match(copie, /un fichier `\.env` créé, copié ou poussé dans la cellule/);
    assert.match(copie, /une ligne `ENV` ou `ARG` du `Dockerfile`/);
    assert.match(copie, /un nom injecté redéclaré sous `environment:`/);
    // La commande qui écrit une note, prête à coller — servie SUR la Forge, la
    // console n'a aucun rebond à sauter.
    assert.ok(copie.includes(
      `${entree} "cat > '/etc/spark/notes/README.md.?'" <<'EOF'`),
      'la règle 2 doit donner la commande qui écrit une note depuis le poste');
    // Le seed a écrit README et CONTRIBUTORS, et laissé INSTALL vide.
    assert.match(copie, /`README\.md\.\?` — .*\(déjà écrite, recopiée en section 2\)/);
    assert.match(copie, /`INSTALL\.md\.\?` — .*\(\*\*vide\*\*\)/);
    assert.match(copie, /Règle 3 — Votre compte rendu final porte cinq rubriques/);
    // Et le texte se TERMINE sur la liste à cocher.
    assert.ok(copie.slice(copie.lastIndexOf('\n## '))
      .startsWith("\n## 10. Avant de dire que c'est fini"),
      `la dernière section doit être la liste finale : ${copie.slice(-600)}`);
  });
});

test('un Spark jamais amorcé donne quand même son dossier, et le DIT', async () => {
  await parcours('dossier-jamais-amorce', async () => {
    // « site-vitrine » et non « boutique ». Le premier écrit ici l'était, et il
    // passait SEUL en échouant dans la campagne : le parcours du rootless amorce
    // « boutique » plus haut, si bien que le dossier y portait un relevé. C'est
    // la signature d'un parcours qui dépend de l'état laissé par un autre, et le
    // §29 la proscrit — même remarque que celle écrite au-dessus du rootless.
    //
    // « site-vitrine » a une cellule — son `apply` a réussi —, aucun amorçage ne
    // le vise, et le seed ne lui accorde AUCUNE clé. Il porte donc les deux
    // absences que ce parcours doit montrer.
    await ouvrir('site-vitrine');
    await page.waitForSelector('.dossier [data-dossier-copie]', { timeout: 10000 });
    const avertissement = await page.textContent('.dossier .avertissement');
    assert.match(avertissement, /jamais été amorcé/);

    await page.click('.dossier .repli > summary');
    const texte = await page.textContent('.dossier__texte');
    assert.match(texte, /Amorçage jamais relevé/);
    // Ni distribution inventée, ni Docker déclaré présent.
    assert.match(texte, /Non relevé/);
    // §44.9.2 : l'absence de clé DÉCIDE si la connexion aboutira. Le taire
    // ferait chercher une panne de réseau là où il n'y a qu'un accès manquant.
    // L'apostrophe est DROITE : ce texte est rendu par le runtime, pas par
    // l'écran, et le briefing du §44 emploie la même depuis SPK-60.
    assert.match(texte, /Aucune clé n'est autorisée sur ce Spark/);
  });
});

/* ------------------------------------------------ supervision continue (SPK-93) */

/** Va sur « Forge → Supervision » en CLIQUANT, comme un exploitant (§29.3). */
async function ouvrirSupervision() {
  await accueil();
  await page.click('a.destination[href="#/forge"]');
  await page.waitForSelector('.onglet[href="#/forge"]', { timeout: 10000 });
  await page.click('.onglet[href="#/forge/supervision"]');
  await page.waitForSelector('.onglet[href="#/forge/supervision"][aria-current="page"]',
                             { timeout: 10000 });
  await page.waitForSelector('.graphique', { timeout: 15000 });
}

test('la Forge trace ses quatre ressources, avec leur référence et leur pas', async () => {
  await parcours('supervision-forge', async () => {
    await ouvrirSupervision();

    // Les quatre ressources demandées, chacune avec sa courbe.
    for (const titre of ['Processeur', 'Mémoire', 'Réseau entrant', 'Disque']) {
      assert.ok(await page.locator(`.graphique__titre:has-text("${titre}")`).count(),
                `« ${titre} » manque à l’écran de supervision`);
    }
    assert.ok(await page.locator('.graphique__trace').count() > 0,
              'aucune courbe n’est tracée alors que le seed a produit un historique');

    // §52.6 : le pas de seau est ÉCRIT. Une valeur agrégée sans son pas n'est
    // pas interprétable.
    const entete = await page.textContent('.principal');
    assert.match(entete, /un point toutes les \d+ s/);
    assert.match(entete, /Dernier relevé/);

    // §52.8 : chaque courbe porte sa ligne de référence, NOMMÉE avec sa valeur.
    assert.match(entete, /Pool allouable : [\d ,]+ CPU/);

    // §52.7 : la somme dit combien de Sparks elle somme. Deux formes, selon
    // que ce nombre bouge ou non sur la periode — et c'est justement quand il
    // bouge que la phrase compte, puisqu'elle explique alors une marche que
    // rien n'a produite dans la machine.
    assert.match(entete,
      /(Somme de \d+ Spark|Le nombre de Sparks mesurés varie sur la période)/);

    // §52.11 : l'écran de Forge a pour sujet la Forge — aucun geste sur un
    // Spark n'y est offert, la répartition y RAMÈNE.
    const repartition = page.locator('section:has(#titre-repartition)');
    assert.equal(await repartition.locator('button').count(), 0,
                 'l’écran de Forge ne porte aucun geste sur un Spark (§52.11)');
    assert.ok(await repartition.locator('a[href$="/mesures"]').count() > 0);
  });
});

test('changer de fenêtre change le pas, et l’adresse le retient', async () => {
  await parcours('supervision-fenetre', async () => {
    await ouvrirSupervision();
    await page.click('.fenetre:has-text("24 h")');
    // On attend la NOUVELLE réponse, pas seulement le nouveau libellé : c'est
    // la distinction que ce parcours a fait apparaître le 2026-09-07 — l'onglet
    // « 24 h » s'allumait au-dessus du pas de la fenêtre précédente.
    await page.waitForFunction(
      () => document.querySelector('.principal')?.innerText.includes('24h — un point'),
      null, { timeout: 15000 });

    const texte = await page.textContent('.principal');
    assert.match(texte, /24h — un point toutes les \d+ min/);
    // §52.11 : la fenêtre est une DESTINATION. Un rechargement doit rendre la
    // même période, sans quoi ce serait un réglage volatil.
    assert.ok(page.url().includes('fenetre=24h'), `adresse : ${page.url()}`);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.fenetre--courante:has-text("24 h")', { timeout: 15000 });
  });
});

test('la répartition ramène à la fenêtre du Spark, où ses courbes sont les SIENNES',
     async () => {
  await parcours('supervision-vers-spark', async () => {
    await ouvrirSupervision();
    await page.click('section:has(#titre-repartition) a[href$="/mesures"]:has-text("crm-production")');
    await page.waitForSelector('.onglet[href$="/mesures"][aria-current="page"]',
                               { timeout: 15000 });
    await page.waitForSelector('.graphique__trace', { timeout: 15000 });

    const texte = await page.textContent('.principal');
    assert.match(texte, /Mesures — crm-production/);
    // §20.3 : le réseau se compare au PLAFOND, jamais à la réservation.
    assert.match(texte, /Plafond : [\d ,]+ Mbit\/s/);
    // SPK-DS-02 : la réservation, et le burst nommé comme normal.
    assert.match(texte, /Réservation : [\d,]+ CPU/);
    assert.match(texte, /c’est le produit qui fonctionne/);

    // Les mesures sont bien celles de CE Spark : le plafond publié est celui du
    // registre, pas celui d'un autre.
    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production');
    const attendu = Math.round(corps.network_burst_bps / 1e6);
    assert.ok(texte.includes(`Plafond : ${attendu} Mbit/s`),
              `le plafond affiché doit être celui du registre (${attendu} Mbit/s)`);
  });
});

test('un Spark ARRÊTÉ nomme l’arrêt, et ne trace pas une ligne à zéro', async () => {
  await parcours('supervision-spark-arrete', async () => {
    // §52.4 · SPK-DS-03 : « arrêté » et « personne n'a relevé » font le même
    // trou à l'écran, et ne disent pas du tout la même chose. Zéro dirait qu'il
    // ne consommait rien — une mesure que personne n'a faite.
    //
    // Ce parcours CRÉE sa cellule et ne la démarre pas, au lieu d'emprunter un
    // Spark du seed. Les deux tentatives précédentes ont échoué pour la même
    // raison, et c'est ce qui a décidé l'arbitrage du 2026-09-08 : « boutique »
    // est DÉMARRÉ par le parcours du rootless, et « orphelin » est SUPPRIMÉ par
    // celui de la cellule disparue. Aucun Spark du seed n'est à la fois arrêté
    // et intouché ; déplacer la dépendance d'un voisin à l'autre ne fait que
    // changer lequel casse (§29.2).
    //
    // Une cellule appliquée mais jamais démarrée porte des relevés d'état SANS
    // mesure d'exécution : c'est exactement le trou que cette preuve regarde.
    await accueil();
    await page.click('.titre-vue .bouton--primaire');
    await page.waitForSelector('#formulaire-spark', { timeout: 10000 });
    await page.fill('#name', 'en-veille');

    // Ce Spark ne sera JAMAIS démarré : il n'a besoin d'aucun processeur, et
    // demander la réservation par défaut le faisait dépendre de ce que les
    // parcours précédents avaient laissé au pool. Il a échoué ainsi dans la
    // campagne du 2026-09-14 — « le serveur a refusé cette création :
    // processeur, il manque 0,25 CPU » — alors qu'il passait seul. Le §29.2
    // proscrit exactement cette dépendance à l'état laissé par un voisin.
    //
    // Au CLAVIER, sur le curseur : `Home` le met à son minimum. C'est un geste
    // d'utilisateur, pas une valeur posée par script (CLAUDE.md §16).
    await page.focus('#cpu_reservation');
    await page.keyboard.press('Home');

    await page.click('button[type="submit"]');
    // On attend l'écran du Spark OU le refus du serveur : sans cette seconde
    // branche, un refus se présentait comme un délai dépassé sur `.entete-entite`
    // et l'on cherchait une lenteur là où il y avait une capacité manquante.
    await page.waitForSelector('.entete-entite, #formulaire-spark .refus',
                               { timeout: 20000 });
    const refus = await page.locator('#formulaire-spark .refus').count()
      ? (await page.textContent('#formulaire-spark .refus')).trim()
      : null;
    assert.equal(refus, null, `la création a été refusée : ${refus}`);

    // Le geste clavier a-t-il VRAIMENT porté ? Sans ce contrôle, la preuve
    // passerait pour la mauvaise raison le jour où le curseur cesserait de
    // répondre à `Home`, et la dépendance au pool reviendrait en silence.
    const { corps: cree } = await pile.lireSparkd('/v1/sparks/en-veille');
    assert.equal(cree.cpu_reservation, 0.25,
      'le curseur devait être au minimum : ce Spark ne démarre jamais');

    await page.click('[data-commande="apply"]');
    await page.waitForSelector('[data-commande="start"]', { timeout: 30000 });

    // L'historien relève à sa cadence : sans au moins un tic, l'écran dirait
    // « aucun relevé pour l'instant », qui est l'AUTRE trou — celui dont cette
    // preuve doit justement le distinguer. On CONSTATE le tic chez sparkd
    // (§29.3), on ne le devine pas à un délai fixe.
    //
    // Un tic « déclaré » ne suffit pas : l'historien peut relever la cellule avant
    // qu'elle soit appliquée, et l'écran dit alors « Pas encore appliqué » — le texte
    // d'un autre état, pas celui de cette preuve. Rouge en campagne le 2026-11-28
    // (175 sur 176), vert seul : seule la cadence de l'historien décidait de l'ordre.
    // On attend donc un relevé à l'état « arrêté », celui que l'écran doit nommer.
    const attendu = Date.now() + 60000;
    for (;;) {
      const { corps } = await pile.lireSparkd('/v1/sparks/en-veille/metrics?window=15m');
      if ((corps?.series ?? []).some((p) => p.samples > 0 && (p.states || []).includes('stopped'))) break;
      assert.ok(Date.now() < attendu,
        'l’historien n’a relevé « en-veille » à l’état arrêté dans aucun seau en 60 s');
      await new Promise((r) => setTimeout(r, 2000));
    }

    await page.click('.onglet[href$="/mesures"]');
    await page.waitForSelector('.graphique', { timeout: 15000 });

    const texte = await page.textContent('.principal');
    assert.match(texte, /Arrêté — aucune mesure d’exécution/);
    assert.equal(await page.locator('.graphique__trace').count(), 0,
                 'un Spark arrêté ne doit porter AUCUNE courbe');
    // §14.6 : et surtout pas un zéro, qui serait une mesure affirmée.
    assert.doesNotMatch(texte, /0,00 CPU/);

    // §29.2 : la pile est rendue à l'état du seed. Le Spark de ce parcours
    // n'appartient à personne d'autre, et le laisser fausserait le compte des
    // Sparks que lisent les écrans de supervision suivants.
    await ouvrir('en-veille');
    await page.click('[data-commande="delete"]');
    await page.waitForSelector('[data-frappe="delete"]', { timeout: 10000 });
    await page.fill('[data-frappe="delete"]', 'en-veille');
    await page.click('[data-confirme]');
    await page.waitForFunction(
      () => ![...document.querySelectorAll('tbody a')]
        .some((a) => a.textContent.trim() === 'en-veille'),
      null, { timeout: 30000 });
  });
});

test('la lecture d’un seau se fait AUSSI au clavier, sur les quatre courbes', async () => {
  await parcours('supervision-clavier', async () => {
    // §9.1 · SPK-DS-20 : une info-bulle flottante ne se vise pas au clavier.
    await ouvrirSupervision();
    await page.locator('.graphique__cadre').first().focus();
    await page.keyboard.press('ArrowLeft');
    // Un `<line>` SVG n'a pas de boîte : Playwright ne le dit jamais « visible »,
    // et `waitForSelector` y expire alors qu'il en trouve quatre.
    await page.waitForFunction(
      () => document.querySelectorAll('.graphique__curseur').length > 0,
      null, { timeout: 10000 });

    // Le curseur est PARTAGÉ : on compare quatre grandeurs au même instant.
    const curseurs = await page.locator('.graphique__curseur').count();
    const cadres = await page.locator('.graphique__cadre').count();
    assert.equal(curseurs, cadres,
                 'le curseur de lecture doit valoir pour les quatre courbes');

    // §9.2 : la donnée est rendue AUSSI sous une forme qu'un lecteur d'écran
    // parcourt, et le SVG reste décoratif.
    assert.ok(await page.locator('.graphique__donnees table').count() > 0);
    assert.equal(await page.locator('.graphique__svg[aria-hidden="true"]').count(), cadres);
  });
});

test('la Forge REFUSE une fenêtre qu’elle n’offre pas, et le refus la nomme', async () => {
  await parcours('supervision-fenetre-refusee', async () => {
    // §52.6 : la borne est appliquée au SERVEUR, pas seulement à l'écran. On la
    // lit directement — c'est un contrôle de bord, que l'interface ne propose
    // pas et ne doit pas proposer (CLAUDE.md §10).
    const refus = await pile.lireSparkd('/v1/forge/metrics?window=1an');
    assert.equal(refus.status, 422);
    assert.equal(refus.corps.detail.error, 'fenetre_invalide');
    assert.ok(refus.corps.detail.windows.includes('7d'),
              'le refus doit énumérer ce qu’il accepte');
  });
});

/* ------------------------------------- aucune option cachée (SPK-100, §53) */

/**
 * @verifies docs/BACKLOG.md#SPK-100 · docs/DAT.md §53.3 (l'interrupteur se voit
 *           à l'écran, et nomme les commandes remplacées), §53.1 ·
 *           docs/DESIGN_SYSTEM.md §9.7 (`role="status"`) · CLAUDE.md §15, §16
 *
 * Cette pile EST doublée : le harnais pose `SPARK_EPREUVE=1`. Le bandeau doit
 * donc y être visible — et c'est la seule façon de prouver qu'il l'est, puisque
 * la console d'exploitation, elle, ne doit rien afficher.
 */
test('la pile d’épreuve le DIT à l’écran, et nomme les commandes remplacées',
     async () => {
  await parcours('epreuve-bandeau', async () => {
    await accueil();
    const bandeau = page.locator('.entete__epreuve .avertissement');
    await bandeau.waitFor({ timeout: 10000 });
    const texte = await bandeau.textContent();
    assert.match(texte, /commandes remplacées/);
    // Les quatre doublons que le harnais pose réellement. « Mode épreuve » seul
    // ferait deviner lesquels, et c'est précisément le défaut corrigé.
    for (const attendu of [/terminal/i, /docker/i, /redémarrage/i, /signature/i]) {
      assert.match(texte, attendu, `le bandeau doit nommer ${attendu}`);
    }
    // §9.7 : annoncé aux lecteurs d'écran, comme ses deux voisins.
    assert.equal(await page.locator('.entete__epreuve [role="status"]').count(), 1);

    // Il appartient à la COQUILLE : changer d'écran ne l'efface pas. Un bandeau
    // posé dans une page disparaîtrait en naviguant, c'est-à-dire tout de suite.
    await page.click('.laterale a[href="#/forge"]');
    await page.waitForSelector('#titre-forge, .carte.bloc', { timeout: 10000 });
    assert.equal(await page.locator('.entete__epreuve .avertissement').count(), 1);

    // Et l'hôte le dit AUSSI par sa route, sans valeur de commande.
    const vu = await page.evaluate(async () =>
      (await fetch('/api/console/epreuve')).json());
    assert.equal(vu.active, true);
    // L'invariant est que le bandeau nomme TOUT ce que l'hôte remplace, et non
    // qu'il en compte un nombre fixe : un cinquième doublon posé le même jour a
    // rendu ce test rouge alors que le produit était juste. Compter est une
    // mesure de l'instant ; nommer est le contrat du §53.3.
    assert.ok(vu.doublons.length >= 4, 'les quatre doublons du harnais au moins');
    for (const { remplace } of vu.doublons) {
      const sans = remplace.replace(/`/g, '');
      assert.ok(texte.includes(sans),
        `le bandeau doit nommer « ${sans} » : ${texte}`);
    }
  });
});

// --- SPK-104 / SPK-105 · LES NOTES ET LE CANAL `.?` (§54, §55) --------------

test('une note écrite à l’écran arrive DANS la cellule', async () => {
  await parcours('note-ecrite-depuis-la-console', async () => {
    // @verifies docs/DAT.md §54.4 (le registre écrit, la cellule reçoit),
    //           §54.9, §54.10 · docs/BACKLOG.md#SPK-104
    //
    // Les deux bouts du trajet : on tape dans la console, et le fichier posé
    // dans la cellule porte le texte. Vérifier le seul écran ne prouverait que
    // la moitié qui n'intéresse pas l'agent.
    await ouvrir('boutique', 'notes');
    await page.waitForFunction(
      () => !document.body.innerText.includes('Lecture des notes'),
      { timeout: 20000 });

    // §14.6 : « personne n'a encore écrit » n'est pas un champ vide.
    assert.match(await page.textContent('body'), /Personne n’a encore écrit/);

    // On tape TOUCHE À TOUCHE : `fill()` pose la valeur d'un coup et ne
    // prouverait pas qu'on peut saisir dans ce champ (§14.3).
    const zone = page.locator('[data-note-saisie="readme"]');
    await zone.click();
    await page.keyboard.type('La boutique. ');
    await page.keyboard.type('Vitrine publique, sans données personnelles.');
    assert.match(await zone.inputValue(), /^La boutique\. Vitrine/,
      'la frappe est arrivée dans le désordre');

    await page.click('[data-note-enregistrer="readme"]');
    await page.waitForFunction(
      () => /Note enregistrée/.test(document.body.innerText), { timeout: 20000 });

    // L'autre bout : le fichier de la cellule, lu chez sparkd.
    const { corps } = await pile.lireSparkd('/v1/sparks/boutique/notes');
    const readme = corps.notes.find((n) => n.id === 'readme');
    assert.equal(readme.origin, 'console');
    assert.match(readme.body, /Vitrine publique/);
    // L'autre moitié du trajet, celle qui intéresse l'agent : le FICHIER posé
    // dans la cellule. Aucune route ne le sert — on le constate au doublon.
    const fichiers = await pile.fichiersCellule('boutique');
    assert.match(fichiers['/etc/spark/notes/README.md'] ?? '',
      /Vitrine publique/, 'la note n’est pas arrivée dans la cellule');
    // §54.7 : l'en-tête dit que l'éditer sur place n'a aucun effet durable.
    assert.match(fichiers['/etc/spark/notes/README.md'],
      /aucun effet durable/);
  });
});

test('une proposition déposée dans la cellule s’accepte EN PARTIE', async () => {
  await parcours('proposition-acceptee-en-partie', async () => {
    // @verifies docs/DAT.md §55.5 (consulter ne consomme pas, accepter vide),
    //           §55.8, §55.9 · docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.3.3
    //           (le vide est une DEMANDE), §55.9.1 (le champ, le bouton
    //           désactivé) · docs/BACKLOG.md#SPK-107
    //
    // Le seed a déposé trois variables souhaitées dans `/etc/spark/env.?`, dont
    // une DEMANDE — une valeur que son auteur ne pouvait pas connaître. Le
    // parcours les relit, en écarte une, saisit celle qu'on lui demande,
    // applique — et vérifie les TROIS effets : ce qui entre au registre, ce qui
    // n'y entre pas, et ce qui reste chez son auteur. Depuis SPK-114 (§55.5),
    // la ligne écartée RESTE dans le fichier, en attente : écarter n'est pas
    // refuser.
    await ouvrir('crm-production', 'environnement');
    await page.waitForSelector('[data-sugg-ouvrir="variables"]', { timeout: 20000 });

    // §55.5 : la lire ne la consomme pas. On l'ouvre, on la referme, elle est
    // toujours là — c'est ce qui permet à sa disparition de servir de signal.
    await page.click('[data-sugg-ouvrir="variables"]');
    await page.waitForSelector('[data-sugg-garder="variables"]', { timeout: 10000 });
    await page.click('[data-sugg-ouvrir="variables"]');
    await page.waitForSelector('[data-sugg-ouvrir="variables"]', { timeout: 10000 });
    const avant = await pile.lireSparkd('/v1/sparks/crm-production/suggestions');
    assert.equal(
      avant.corps.suggestions.find((s) => s.kind === 'variables').present, true,
      'consulter une proposition l’a consommée : le §55.5 est violé');

    await page.click('[data-sugg-ouvrir="variables"]');
    await page.waitForSelector('[data-sugg-garder="variables"]', { timeout: 10000 });
    await page.uncheck('[data-sugg-garder="variables"][data-ligne="2"]');
    assert.match(await page.textContent('[data-sugg-appliquer="variables"]'),
      /2 retenue/);

    // SPK-107 · §55.3.3 : la troisième ligne est une DEMANDE. Le geste REFUSE
    // tant qu'elle est vide et NOMME ce qu'il attend (§9.9) ; l'étiquette de
    // l'auteur dit à quoi elle sert — sans elle, le vide serait une énigme.
    assert.equal(await page.isDisabled('[data-sugg-appliquer="variables"]'), true,
      'le geste est offert alors qu’une valeur demandée est vide');
    assert.match(await page.textContent('[data-sugg-attente="variables"]'),
      /BILLING_API_KEY/);
    assert.match(await page.textContent('[data-proposition="variables"]'),
      /Clé d’API du fournisseur de facturation/);

    // Écarter la ligne suffirait à lever la retenue ; on la SAISIT, touche à
    // touche, parce que c'est le geste que l'unité existe pour rendre possible.
    // `fill()` poserait la valeur d'un coup et ne prouverait pas qu'on peut
    // écrire dans ce champ — ni que la frappe ne repeint pas le tableau (§14.3).
    await page.click('[data-sugg-valeur="variables"][data-ligne="5"]');
    await page.keyboard.type('cle-de-facturation-de-recette');
    assert.equal(
      await page.inputValue('[data-sugg-valeur="variables"][data-ligne="5"]'),
      'cle-de-facturation-de-recette', 'la frappe est arrivée dans le désordre');
    await page.waitForFunction(
      () => !document.querySelector('[data-sugg-appliquer="variables"]').disabled,
      { timeout: 10000 });

    await page.click('[data-sugg-appliquer="variables"]');
    await page.waitForFunction(
      () => !document.querySelector('[data-sugg-appliquer]')
            && /Proposition appliquée/.test(document.body.innerText),
      { timeout: 20000 });

    const texte = await page.textContent('body');
    assert.match(texte, /REDIS_URL/, 'la ligne retenue doit être posée');
    assert.match(texte, /1 ligne\(s\) reste\(nt\) en attente dans la cellule/);
    const { corps: registre } = await pile.lireSparkd('/v1/sparks/crm-production/env');
    assert.equal(registre.env.some((e) => e.name === 'SESSION_TTL'), false,
      'la ligne écartée est entrée au registre');

    // La demande est entrée avec la valeur SAISIE, et l'étiquette de son auteur
    // n'est entrée NULLE PART : elle expliquait la demande, elle ne fait pas
    // partie de la valeur (§55.3.3).
    const { corps: env } = await pile.lireSparkd('/v1/sparks/crm-production/env');
    const facturation = env.env.find((e) => e.name === 'BILLING_API_KEY');
    assert.equal(facturation?.value, 'cle-de-facturation-de-recette',
      'la valeur saisie à l’écran n’est pas celle qui est entrée au registre');
    assert.equal(env.env.some((e) => /fournisseur/.test(e.name)), false,
      'l’étiquette est entrée au registre comme si elle était une variable');

    const apres = await pile.lireSparkd('/v1/sparks/crm-production/suggestions');
    const par = Object.fromEntries(
      apres.corps.suggestions.map((s) => [s.kind, s]));
    // SPK-114 · §55.5 : ce qui a été accepté est sorti du `.?`, ce qui a été
    // écarté y reste, en attente.
    assert.equal(par.variables.body, 'SESSION_TTL=3600',
      'le `.?` devait ne plus porter que la ligne écartée');
    assert.equal(par.install.present, true,
      'une décision ne consomme que la proposition qu’elle vise');
  });
});

test('une demande ÉCARTÉE reste en attente, et seul « Tout refuser » la retire', async () => {
  await parcours('spk114-ecarter-n-est-pas-refuser', async () => {
    // @verifies docs/BACKLOG.md#SPK-114 · docs/DAT.md §55.5 (écarter n'est pas
    //           refuser), §55.5.1, §55.8 (`conserver`), §55.9 ·
    //           docs/DESIGN_SYSTEM_APP.md SPK-DS-27, SPK-DS-28
    //
    // Le cas du responsable : une valeur demandée qu'il n'a pas sous la main.
    // Il l'écarte, accepte le reste ; la demande doit l'attendre.
    await ouvrir('ubuntu-24', 'environnement');
    await page.waitForSelector('[data-sugg-ouvrir="variables"]', { timeout: 20000 });
    await page.click('[data-sugg-ouvrir="variables"]');
    await page.waitForSelector('[data-sugg-garder="variables"]', { timeout: 10000 });
    assert.match(await page.innerText('[data-proposition="variables"]'),
      /ce que vous ne retenez pas y reste, en attente/);
    // La demande (ligne 4) bloque le geste tant qu'elle est retenue et vide.
    assert.equal(await page.isDisabled('[data-sugg-appliquer="variables"]'), true);
    await page.uncheck('[data-sugg-garder="variables"][data-ligne="4"]');
    await page.waitForFunction(
      () => !document.querySelector('[data-sugg-appliquer="variables"]').disabled,
      null, { timeout: 10000 });
    await capturer('spk114-demande-ecartee', { hauteur: 1000 });

    await page.click('[data-sugg-appliquer="variables"]');
    // L'écran RELU ET le message (SPK-DS-27) : le compte « 1 variable » n'existe
    // qu'une fois la cellule relue. Lire `sparkd` avant croiserait la relecture
    // de la console (docs/JOURNAL.md, doublon Incus ; ancien rapport d’incohérences, vidé le 2026-11-25).
    await page.waitForFunction(
      () => /Proposition appliquée en partie/.test(document.body.innerText)
            && /1 variable\(s\) proposée\(s\)/.test(document.body.innerText),
      null, { timeout: 20000 });
    assert.match(await page.innerText('[data-proposition="variables"]'),
      /1 ligne\(s\) reste\(nt\) en attente dans la cellule/);
    await capturer('spk114-reste-en-attente', { hauteur: 1000 });

    // EFFETS : APP_ENV est au registre ; MAPS_TOKEN n'y est pas, et attend
    // TOUJOURS dans la cellule, avec l'étiquette de son auteur.
    const { corps: env } = await pile.lireSparkd('/v1/sparks/ubuntu-24/env');
    assert.equal(env.env.find((e) => e.name === 'APP_ENV')?.value, 'production');
    assert.equal(env.env.some((e) => e.name === 'MAPS_TOKEN'), false);
    let { corps: vues } = await pile.lireSparkd('/v1/sparks/ubuntu-24/suggestions');
    assert.equal(vues.suggestions.find((x) => x.kind === 'variables').body,
      '# Jeton du service de cartes, à demander au fournisseur.\nMAPS_TOKEN=');

    // On revient plus tard : la demande est là, seule, et on la REFUSE.
    await ouvrir('ubuntu-24', 'environnement');
    await page.waitForSelector('[data-sugg-ouvrir="variables"]', { timeout: 20000 });
    assert.match(await page.innerText('[data-proposition="variables"]'),
      /1 variable\(s\) proposée\(s\)/);
    await page.click('[data-sugg-ouvrir="variables"]');
    await page.waitForSelector('[data-sugg-refuser="variables"]', { timeout: 10000 });
    await page.click('[data-sugg-refuser="variables"]');
    // Relue : la proposition vidée n'a plus de bloc, seul son compte rendu reste.
    await page.waitForFunction(
      () => /Proposition refusée/.test(document.body.innerText)
            && !document.querySelector('[data-sugg-ouvrir="variables"]'),
      null, { timeout: 20000 });
    ({ corps: vues } = await pile.lireSparkd('/v1/sparks/ubuntu-24/suggestions'));
    assert.equal(vues.suggestions.find((x) => x.kind === 'variables').present, false,
      '« Tout refuser » devait vider le `.?`');
    const { corps: apres } = await pile.lireSparkd('/v1/sparks/ubuntu-24/env');
    assert.equal(apres.env.some((e) => e.name === 'MAPS_TOKEN'), false);
  });
});

// --- SPK-131 · UNE NOTE PROPOSÉE SE RELIT EN DEUX COLONNES (§55.9.3) ---------

test('une note proposée se relit en deux colonnes, se déplie au clavier, puis s’accepte', async () => {
  await parcours('spk131-note-comparee', async () => {
    // @verifies docs/BACKLOG.md#SPK-131 · docs/DAT.md §55.9.3 (ce qui est
    //           comparé, les deux colonnes, les replis, une colonne sous
    //           768 px, les gestes après la comparaison), §55.8
    //           (`replacement`) · docs/DESIGN_SYSTEM.md §6.29, §14.3 ·
    //           docs/DESIGN_SYSTEM_APP.md SPK-DS-27
    //
    // Le seed a déposé dans la cellule de « crm-production » une copie de son
    // README.md, EN-TÊTE DU PRODUIT COMPRIS, dont trois endroits changent — le
    // geste d'un agent (§54.7). L'écran doit montrer ce que l'acceptation
    // écrira : ni plus — l'en-tête —, ni moins.
    await ouvrir('crm-production', 'notes');
    await page.waitForFunction(
      () => !document.body.innerText.includes('Lecture des notes'),
      null, { timeout: 20000 });
    const carte = 'section[data-note-carte]:has([data-note-saisie="readme"])';
    const deux = `${carte} .comparaison__deux`;
    await page.waitForSelector(deux, { timeout: 20000 });

    // Le compte, et les deux colonnes titrées.
    assert.equal(await page.innerText(`${carte} .comparaison__compte`),
      '2 lignes retirées, 3 ajoutées, 17 identiques');
    const entetes = await page.$$eval(`${deux} thead th`, (ths) => ths.map((th) => th.innerText));
    assert.deepEqual(entetes, ['Texte actuel · révision 1', 'Version proposée']);
    // L'en-tête recopié par l'agent n'est NULLE PART : l'acceptation le retire.
    assert.doesNotMatch(await page.innerText(carte), /spark:note|POSÉ PAR LE PLAN DE CONTRÔLE/);
    assert.doesNotMatch(await page.innerText(carte), /Lire la version proposée/);

    // La ligne changée fait face à celle qui la remplace, le mot changé marqué.
    const dels = await page.$$eval(`${deux} del`, (els) => els.map((e) => e.textContent));
    const inss = await page.$$eval(`${deux} ins`, (els) => els.map((e) => e.textContent));
    assert.ok(dels.includes('2'), `mots retirés : ${dels}`);
    assert.ok(inss.includes('3'), `mots ajoutés : ${inss}`);
    // La ligne ajoutée se dit « ajoutée » à la synthèse, pas seulement en vert.
    // (Le texte pour la synthèse est positionné hors flux : `innerText` le suit
    // d'un retour à la ligne.)
    assert.match(await page.innerText(deux), /ajoutée :\s+- Le portail client lit l.état des commandes\./);
    await capturer('spk131-note-comparee', { hauteur: 1200 });

    // Les quatre premières lignes, identiques, sont repliées ; le bouton les
    // compte et les situe. On le CLIQUE…
    const pli = `${deux} [data-comparaison-pli="0"]`;
    assert.equal(await page.innerText(pli), 'Afficher 4 lignes identiques (lignes 1 à 4)');
    assert.equal(await page.isVisible(`${deux} td:has-text("# CRM de production")`), false);
    await page.click(pli);
    await page.waitForSelector(`${deux} td:has-text("# CRM de production")`, { timeout: 5000 });
    assert.equal(await page.innerText(pli), 'Masquer 4 lignes identiques (lignes 1 à 4)');
    assert.equal(await page.getAttribute(pli, 'aria-expanded'), 'true');
    // … il RESTE en place et garde le focus (§14.3) : le clavier le replie.
    assert.equal(await page.evaluate(
      () => document.activeElement?.dataset?.comparaisonPli), '0');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false',
      pli, { timeout: 5000 });
    assert.equal(await page.isVisible(`${deux} td:has-text("# CRM de production")`), false);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${deux} td:has-text("# CRM de production")`, { timeout: 5000 });
    await capturer('spk131-note-comparee-depliee', { hauteur: 1200 });

    // Trancher la note d'À CÔTÉ repeint la facette : ce qu'on relisait reste
    // déplié (SPK-DS-27).
    await page.click('[data-note-refuser="install"]');
    await page.waitForFunction(
      () => /Proposition refusée/.test(document.body.innerText)
            && !document.querySelector('[data-note-accepter="install"]'),
      null, { timeout: 20000 });
    assert.equal(await page.getAttribute(pli, 'aria-expanded'), 'true');
    assert.equal(await page.isVisible(`${deux} td:has-text("# CRM de production")`), true);

    // Sous 768 px, la MÊME comparaison en une colonne, sans défilement de page.
    await page.setViewportSize({ width: 390, height: 1400 });
    assert.equal(await page.isVisible(`${carte} .comparaison__une`), true);
    assert.equal(await page.isVisible(deux), false);
    assert.equal(await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
      false, 'la page défile horizontalement à 390 px');
    await page.locator(`${carte} .comparaison__une`).evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {}) /* cosmétique : la ligne peut être repeinte pendant l'attente de stabilité */;
    await capturer('spk131-note-comparee-mobile', { largeur: 390, hauteur: 1400 });
    await page.setViewportSize({ width: 1440, height: 1300 });

    // Ce que la colonne de droite montrait est ce que `sparkd` écrira.
    const { corps: vues } = await pile.lireSparkd('/v1/sparks/crm-production/suggestions');
    const attendu = vues.suggestions.find((s) => s.kind === 'readme').replacement;

    await page.click('[data-note-accepter="readme"]');
    // L'écran RELU et le message (SPK-DS-27) avant de lire `sparkd` : la
    // relecture de la console et la nôtre se croiseraient dans le doublon.
    await page.waitForFunction(
      () => /Version acceptée/.test(document.body.innerText)
            && !document.querySelector('[data-note-accepter="readme"]'),
      null, { timeout: 20000 });
    assert.match(await page.innerText(carte), /écrite depuis une proposition acceptée/);

    const { corps } = await pile.lireSparkd('/v1/sparks/crm-production/notes');
    const readme = corps.notes.find((n) => n.id === 'readme');
    assert.equal(readme.body, attendu);
    assert.equal(readme.origin, 'suggestion');
    assert.match(readme.body, /chaque nuit à 3 h\./);
    assert.doesNotMatch(readme.body, /spark:note/);
    // Dans la cellule : la note reprojetée, sous UN seul en-tête, et le `.?` vidé.
    const fichiers = await pile.fichiersCellule('crm-production');
    const reel = fichiers['/etc/spark/notes/README.md'] ?? '';
    assert.match(reel, /chaque nuit à 3 h\./);
    assert.equal(reel.split('<!-- spark:note').length - 1, 1);
    const apres = await pile.lireSparkd('/v1/sparks/crm-production/suggestions');
    assert.equal(apres.corps.suggestions.find((s) => s.kind === 'readme').present, false);
  });
});

test('isoler le parc : le Spark d’avant est nommé, le geste se confirme, et son dossier le dit', async () => {
  await parcours('isolation-du-parc', async () => {
    // @verifies docs/BACKLOG.md#SPK-109 · docs/DAT.md §57.3 (l'état se lit dans
    //           Incus ; « Isoler le parc » est un geste explicite et confirmé ;
    //           une entrée d'audit par Spark) · §57.7 · docs/DESIGN_SYSTEM_APP.md
    //           SPK-DS-29 · docs/PROD_MIGRATIONS.md OP-22
    //
    // Le seed laisse « boutique » seule non isolée : une cellule créée avant
    // la règle, comme tout le parc d'une Forge à migrer.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-isolation', { timeout: 20000 });
    await page.waitForFunction(
      () => /Créées avant la règle/.test(document.body.innerText), null, { timeout: 20000 });
    const section = () => page.$eval('#titre-isolation', (h) => h.closest('section').innerText);
    assert.match(await section(), /boutique/, 'la cellule d’avant est NOMMÉE');
    await capturer('spk109-isolation-avant');
    await capturer('spk109-isolation-avant-mobile', { largeur: 390, hauteur: 844 });

    // Le geste se confirme dans le flux, sans détruire : un bouton ordinaire.
    // Le parc n'est pas le même seul ou dans la campagne : un parcours antérieur
    // supprime « orphelin » (SPK-36), d'autres créent ou détruisent des Sparks
    // (§29.2). On LIT donc l'état que l'écran a lu, et on en tire ce que le
    // geste doit rendre — jamais des nombres figés.
    const { corps: parc } = await pile.lireSparkd('/v1/forge/isolation');
    const enAttente = parc.sparks.filter((s) => s.isolated === false).map((s) => s.name);
    const absentes = parc.sparks.filter((s) => s.isolated === null).map((s) => s.name);
    const deja = parc.sparks.filter((s) => s.isolated === true).length;
    assert.deepEqual(enAttente, ['boutique'], 'le seed laisse « boutique » seule non isolée');

    await page.click('[data-isolation="demander"]');
    await page.waitForSelector('[data-isolation="engager"]', { timeout: 10000 });
    assert.match(await section(), /Rattraper 1 cellule créée avant la règle \?/);
    assert.equal(await page.$eval('[data-isolation="engager"]',
      (b) => b.classList.contains('bouton--destructif')), false);
    await capturer('spk109-isolation-confirmation');

    await page.click('[data-isolation="engager"]');
    // Deux formes d'issue (SPK-DS-08) : le vert quand tout a abouti, l'accent
    // « Le rattrapage a été joué — … » dès qu'un Spark est en échec ou refusé.
    await page.waitForFunction(
      () => /Le rattrapage a été joué|cellules? isolées? :/.test(
        document.querySelector('#titre-isolation')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    // Le seed porte AUSSI « orphelin », dont la cellule a disparu (§14.5) : tant
    // qu'il est là, le geste le nomme en échec, sans que boutique en pâtisse —
    // et sans vert, parce que tout n'a pas abouti (SPK-DS-08). Les autres
    // l'étaient déjà et ne sont pas présentés comme isolés par ce geste.
    const issue = await section();
    assert.match(issue, /isolée : boutique/);
    assert.ok(new RegExp(`déjà isolées : ${deja}|${deja} l’étaient déjà`).test(issue),
      `les ${deja} déjà isolées sont comptées à part`);
    for (const nom of absentes) assert.match(issue, new RegExp(`en échec : .*${nom}`));
    // Les blocs d'issue sont cherchés DANS la section, et rendus en booléens.
    // JAMAIS `assert.equal(await page.$(…), null)` : si l'assertion échoue,
    // Node inspecte l'ElementHandle — le graphe entier du client Playwright, à
    // profondeur 1000 — et le processus monte à plusieurs dizaines de Go.
    // MESURÉ le 2026-09-17 : trois OOM du poste avant de le comprendre
    // (docs/DAT.md §29.8 bis).
    const blocs = await page.$eval('#titre-isolation', (h) => {
      const s = h.closest('section');
      return { avertissement: Boolean(s.querySelector('.avertissement')),
               succes: Boolean(s.querySelector('.succes')) };
    });
    assert.equal(blocs.avertissement, absentes.length > 0, 'un échec nommé est un fait signalé : l’accent');
    assert.equal(blocs.succes, absentes.length === 0, 'le vert seulement si tout a abouti (SPK-DS-08)');
    // L'écran RELIT l'état : plus rien à isoler, donc plus de geste (§14.4).
    assert.match(issue, /Créées avant la règle\s+aucune — toutes les cellules sont isolées/);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-isolation="demander"]'))), false);
    await capturer('spk109-isolation-apres');

    // EFFET côté sparkd : une entrée d'audit `spark.isolate` par Spark touché
    // — `ok` pour boutique, `error` pour chaque cellule absente —, et le
    // doublon porte les deux clés là où le vrai Incus les garde.
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=50');
    const isoles = journal.entries.filter((e) => e.action === 'spark.isolate');
    assert.ok(isoles.some((e) => e.result === 'ok'), 'boutique isolée : une entrée `ok`');
    assert.equal(isoles.filter((e) => e.result === 'error').length, absentes.length,
      'une entrée `error` par cellule absente, nommée');
    assert.equal(isoles.length, 1 + absentes.length, 'les déjà isolés n’entrent PAS au journal');
    const { corps: etat } = await pile.lireSparkd('/v1/sparks/boutique/isolation');
    assert.equal(etat.isolated, true);

    // Le dossier du Spark le dit, comme il dit toute dérive.
    await ouvrir('boutique');
    await page.waitForSelector('#titre-reseau', { timeout: 10000 });
    assert.match(await page.$eval('#titre-reseau', (h) => h.closest('section').innerText),
                 /Isolé du réseau des autres Sparks/);
    await capturer('spk109-dossier-reseau');
  });
});

test('relier des Sparks : un réseau privé se crée, s’habite, se quitte, et ne se supprime pas habité', async () => {
  await parcours('reseaux-prives', async () => {
    // @verifies docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.4 (créer, attacher,
    //           détacher, supprimer refusé tant qu'il reste un membre — nommé),
    //           §58.5 (le catalogue côté Forge, la facette Réseau du dossier),
    //           §58.6 (l'adhésion dit ce que la cellule a reçu) ·
    //           docs/DESIGN_SYSTEM_APP.md SPK-DS-30 · docs/PROD_MIGRATIONS.md OP-23
    //
    // Le seed porte « backoffice », habité par crm-production et postgres-dedie.
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-reseaux-prives', { timeout: 20000 });
    await page.waitForFunction(
      () => /backoffice/.test(document.querySelector('#titre-reseaux-prives')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    const catalogue = () => page.$eval('#titre-reseaux-prives', (h) => h.closest('section').innerText);
    let texte = await catalogue();
    // Le pool laisse son premier /24 de côté (§58.2) : 255 sous-réseaux, spn1 en tête.
    assert.match(texte, /backoffice · 10\.78\.1\.0\/24 · spn1/);
    assert.match(texte, /membres : crm-production, postgres-dedie/);
    assert.match(texte, /1 attribués sur 255 \(10\.78\.0\.0\/16\)/);
    await capturer('spk110-catalogue');
    await capturer('spk110-catalogue-mobile', { largeur: 390, hauteur: 844 });

    // Créer : la modale recueille nom et note, l'aide montre le domaine des membres.
    await page.click('[data-ouvre-reseau]');
    await page.waitForSelector('[data-modale="reseau-creation"] input[name="name"]', { timeout: 10000 });
    await page.fill('[data-modale="reseau-creation"] input[name="name"]', 'labo');
    await page.fill('[data-modale="reseau-creation"] input[name="note"]', 'les essais');
    assert.equal(await page.$eval('#reseau-nom-aide .technique', (e) => e.textContent), '<spark>.labo');
    await capturer('spk110-creation');
    await page.click('[data-modale="reseau-creation"] [data-engage="reseau-creation"]');
    // L'aide de la modale dit déjà « <spark>.labo » : on attend la LIGNE du
    // catalogue, pas le mot.
    await page.waitForFunction(
      () => /labo · 10\.78\.2\.0\/24 · spn2/.test(document.querySelector('#titre-reseaux-prives')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    texte = await catalogue();
    assert.match(texte, /labo · 10\.78\.2\.0\/24 · spn2/, 'le sous-réseau suivant du pool, et son interface');
    assert.match(texte, /les essais/);
    assert.match(texte, /2 attribués sur 255/);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-modale="reseau-creation"]')?.closest('dialog')?.open)),
                 false, 'la modale s’est refermée');

    // Créer en doublon : le refus se lit DANS la modale, et rien n'est créé.
    await page.click('[data-ouvre-reseau]');
    await page.waitForSelector('[data-modale="reseau-creation"] input[name="name"]', { timeout: 10000 });
    await page.fill('[data-modale="reseau-creation"] input[name="name"]', 'labo');
    await page.click('[data-modale="reseau-creation"] [data-engage="reseau-creation"]');
    await page.waitForFunction(
      () => /existe déjà/.test(document.querySelector('[data-modale="reseau-creation"]')?.innerText ?? ''),
      null, { timeout: 20000 });
    await capturer('spk110-creation-refusee');
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-modale="reseau-creation"]')?.closest('dialog')?.open, null, { timeout: 10000 });

    // Supprimer un réseau habité : confirmé, puis REFUSÉ en nommant ses membres.
    await page.click('[data-supprime-reseau="backoffice"]');
    await page.waitForSelector('[data-confirme-suppression-reseau="backoffice"]', { timeout: 10000 });
    assert.match(await catalogue(), /Supprimer le réseau « backoffice » \?/);
    await capturer('spk110-suppression-confirmation');
    await page.click('[data-confirme-suppression-reseau="backoffice"]');
    await page.waitForFunction(
      () => Boolean(document.querySelector('#titre-reseaux-prives')?.closest('section')?.querySelector('.refus')),
      null, { timeout: 20000 });
    const refus = await page.$eval('#titre-reseaux-prives', (h) => h.closest('section').querySelector('.refus').innerText);
    assert.match(refus, /crm-production/, 'le refus NOMME les membres');
    assert.match(refus, /postgres-dedie/);
    assert.match(await catalogue(), /backoffice · 10\.78\.1\.0\/24/, 'rien n’a été supprimé');
    await capturer('spk110-suppression-refusee');

    // Attacher « boutique » à « labo », depuis son dossier.
    await ouvrir('boutique');
    await page.waitForSelector('#titre-reseaux-prives', { timeout: 10000 });
    const dossier = () => page.$eval('#titre-reseau', (h) => h.closest('section').innerText);
    assert.match(await dossier(), /membre d’aucun réseau privé/);
    await page.click('[data-ouvre="reseau"]');
    await page.waitForSelector('[data-modale="reseau"] select[name="reseau"]', { timeout: 10000 });
    const options = await page.$$eval('[data-modale="reseau"] select[name="reseau"] option', (o) => o.map((x) => x.value));
    assert.deepEqual(options, ['backoffice', 'labo'], 'boutique n’est membre d’aucun : les deux s’offrent');
    await page.selectOption('[data-modale="reseau"] select[name="reseau"]', 'labo');
    await capturer('spk110-attacher');
    await page.click('[data-modale="reseau"] [data-engage="reseau"]');
    await page.waitForFunction(
      () => /labo · spn2 · 10\.78\.2\.16/.test(document.querySelector('#titre-reseau')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    texte = await dossier();
    assert.match(texte, /<spark>\.labo/, 'le nom par lequel les membres se joignent');
    assert.ok(!/non appliquée/.test(texte), 'la cellule existe : l’adhésion est posée tout de suite');
    assert.ok(!/Configurez/.test(texte), 'debian/13 a networkd : la cellule est configurée par le produit');
    await capturer('spk110-dossier-membre');
    await capturer('spk110-dossier-membre-mobile', { largeur: 390, hauteur: 844 });

    // EFFET côté sparkd : l'adhésion est posée et la cellule configurée ; le
    // doublon d'Incus porte le device NIC sur le bon réseau, avec l'adresse.
    const { corps: adhesions } = await pile.lireSparkd('/v1/sparks/boutique/networks');
    assert.equal(adhesions.memberships.length, 1);
    assert.equal(adhesions.memberships[0].network, 'labo');
    assert.equal(adhesions.memberships[0].ipv4_address, '10.78.2.16');
    assert.ok(adhesions.memberships[0].applied_at, 'posée');
    assert.equal(adhesions.memberships[0].cell_configured, true);
    const { corps: reseau } = await pile.lireSparkd('/v1/networks/labo');
    assert.deepEqual(reseau.members.map((m) => m.spark), ['boutique']);
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=50');
    assert.ok(journal.entries.some((e) => e.action === 'network.create' && e.result === 'ok'));
    assert.ok(journal.entries.some((e) => e.action === 'network.attach' && e.result === 'ok'));
    assert.ok(journal.entries.some((e) => e.action === 'network.delete' && e.result === 'denied'),
              'la suppression refusée est journalisée comme un refus');

    // Le catalogue de la Forge nomme le nouveau membre, lié à son dossier.
    await page.click('nav a[href="#/forge"]');
    await page.waitForFunction(
      () => /membres : boutique/.test(document.querySelector('#titre-reseaux-prives')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    await capturer('spk110-catalogue-habite');

    // Détacher : confirmé dans le flux, sans bouton destructif, et le dossier le relit.
    await ouvrir('boutique');
    await page.waitForSelector('[data-detache-reseau="labo"]', { timeout: 10000 });
    await page.click('[data-detache-reseau="labo"]');
    await page.waitForSelector('[data-confirme-detachement="labo"]', { timeout: 10000 });
    assert.match(await dossier(), /Détacher « boutique » de « labo » \?/);
    assert.equal(await page.$eval('[data-confirme-detachement="labo"]',
      (b) => b.classList.contains('bouton--destructif')), false, 'détacher interrompt, il ne détruit pas');
    await capturer('spk110-detacher-confirmation');
    await page.click('[data-confirme-detachement="labo"]');
    await page.waitForFunction(
      () => /membre d’aucun réseau privé/.test(document.querySelector('#titre-reseau')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    const { corps: apres } = await pile.lireSparkd('/v1/sparks/boutique/networks');
    assert.equal(apres.memberships.length, 0);

    // Un réseau vide se supprime, et son sous-réseau revient au pool.
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('[data-supprime-reseau="labo"]', { timeout: 20000 });
    await page.click('[data-supprime-reseau="labo"]');
    await page.waitForSelector('[data-confirme-suppression-reseau="labo"]', { timeout: 10000 });
    await page.click('[data-confirme-suppression-reseau="labo"]');
    await page.waitForFunction(
      () => /1 attribués sur 255/.test(document.querySelector('#titre-reseaux-prives')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    texte = await catalogue();
    assert.ok(!/labo/.test(texte), 'le réseau n’est plus au catalogue');
    assert.match(texte, /backoffice/);
    await capturer('spk110-catalogue-apres');
  });
});

test('relier un port : un lien privé se publie dans un réseau, se lit des deux côtés avec son adresse, et se retire', async () => {
  await parcours('liens-prives', async () => {
    // @verifies docs/BACKLOG.md#SPK-111 · docs/DAT.md §59.1 (un port publié
    //           dont la portée n'est pas Internet), §59.3 (le device proxy
    //           nat=true sur la passerelle), §59.4 (les gestes, l'exposé et le
    //           consommable), §59.6 · docs/DESIGN_SYSTEM_APP.md SPK-DS-30 ·
    //           docs/PROD_MIGRATIONS.md OP-24
    //
    // Le seed publie le Postgres de « postgres-dedie » DANS « backoffice »
    // (5432) et un second port du même Spark sur Internet (15432) ;
    // « crm-production » est membre du réseau, « boutique » ne l'est pas.

    // 1. Le membre lit ce qu'il peut joindre, avec l'adresse.
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-liens-prives', { timeout: 10000 });
    const reseau = () => page.$eval('#titre-reseau', (h) => h.closest('section').innerText);
    let texte = await reseau();
    assert.match(texte, /Ce Spark peut joindre :/);
    assert.match(texte, /postgres-dedie · 5432\/tcp — en 10\.78\.1\.1:5432, par « backoffice »/);
    await capturer('spk111-membre-consommable');

    // 2. L'exposant lit ce qu'il expose ; ses ports disent leur portée.
    await ouvrir('postgres-dedie');
    await page.waitForSelector('#titre-liens-prives', { timeout: 10000 });
    texte = await reseau();
    assert.match(texte, /Ce Spark expose, à ses membres seulement :/);
    assert.match(texte, /5432\/tcp dans « backoffice » → port 5432 du Spark, joignable en 10\.78\.1\.1:5432/);
    await page.click('.onglet[href$="/routes"]');
    await page.waitForSelector('#titre-ports', { timeout: 10000 });
    const ports = () => page.$eval('#titre-ports', (h) => h.closest('section').innerText);
    texte = await ports();
    assert.match(texte, /5432\/tcp dans « backoffice » → port 5432 du Spark/);
    assert.match(texte, /ses membres le joignent en 10\.78\.1\.1:5432/);
    assert.match(texte, /15432\/tcp de la Forge → port 5432 du Spark/);
    await capturer('spk111-ports-portees');

    // 3. Publier un port de « boutique » — hors du réseau — dans « backoffice ».
    await ouvrir('boutique', 'routes');
    await page.click('[data-ouvre="port"]');
    await page.waitForSelector('[data-modale="port"] select[name="scope"]', { timeout: 10000 });
    const options = await page.$$eval('[data-modale="port"] select[name="scope"] option',
                                      (o) => o.map((x) => x.textContent));
    assert.match(options.join(' | '), /Internet — le port de la Forge/);
    assert.match(options.join(' | '), /Réseau privé « backoffice » — ses membres joignent 10\.78\.1\.1:<port>/);
    // La saisie D'ABORD, la portée ensuite : les textes de la modale suivent
    // la portée par une repeinture, et la saisie doit y survivre (§14.3).
    assert.match(await page.textContent('[data-modale="port"]'), /Port de la Forge/);
    assert.match(await page.textContent('[data-modale="port"]'), /certificat automatique/);
    await page.fill('[data-modale="port"] input[name="public_port"]', '8080');
    await page.fill('[data-modale="port"] input[name="target_port"]', '80');
    await page.fill('[data-modale="port"] input[name="port_note"]', 'la boutique, pour le CRM');
    // On ARRIVE au sélecteur avant de choisir, comme le clic ou la tabulation d'un
    // exploitant : `selectOption` change la valeur sans déplacer le focus. Ce
    // parcours passait jusqu'ici par accident — la repeinture rendait le focus
    // au premier contrôle de la modale, qui se trouve être ce sélecteur ; depuis
    // SPK-214 (§14.3), elle le rend au contrôle où l'on était réellement.
    await page.focus('[data-modale="port"] select[name="scope"]');
    await page.selectOption('[data-modale="port"] select[name="scope"]', 'backoffice');
    await page.waitForFunction(
      () => /Port sur le réseau « backoffice »/.test(document.querySelector('[data-modale="port"]')?.innerText ?? ''),
      null, { timeout: 10000 });
    const modale = await page.textContent('[data-modale="port"]');
    assert.ok(!/certificat automatique/.test(modale), 'le certificat du proxy ne concerne pas un lien');
    assert.match(modale, /Rien n’est publié sur Internet/);
    assert.match(modale, /10\.78\.1\.1:<port>/);
    assert.match(modale, /53 \(le résolveur du réseau\)/);
    assert.equal(await page.inputValue('[data-modale="port"] input[name="public_port"]'), '8080', 'la saisie survit');
    assert.equal(await page.inputValue('[data-modale="port"] input[name="port_note"]'), 'la boutique, pour le CRM');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'port-portee', 'le focus reste au sélecteur (§14.3)');
    await capturer('spk111-publier-lien');
    await page.click('[data-modale="port"] [data-engage="port"]');
    await page.waitForFunction(
      () => /8080\/tcp dans « backoffice »/.test(document.querySelector('#titre-ports')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    texte = await ports();
    assert.match(texte, /8080\/tcp dans « backoffice » → port 80 du Spark/);
    assert.match(texte, /ses membres le joignent en 10\.78\.1\.1:8080/);
    await capturer('spk111-lien-publie');
    await capturer('spk111-lien-publie-mobile', { largeur: 390, hauteur: 844 });

    // EFFET côté sparkd et côté doublon : la table, et le device — nat=true,
    // sur la passerelle du réseau, vers l'eth0 de boutique.
    const { corps: liens } = await pile.lireSparkd('/v1/networks/backoffice/links');
    assert.deepEqual(liens.links.map((l) => [l.spark_name, l.public_port, l.address]),
                     [['postgres-dedie', 5432, '10.78.1.1:5432'], ['boutique', 8080, '10.78.1.1:8080']]);
    const devices = await pile.devicesCellule('boutique');
    assert.equal(devices['lnk-spn1-8080']?.nat, 'true');
    assert.equal(devices['lnk-spn1-8080']?.listen, 'tcp:10.78.1.1:8080');
    assert.match(devices['lnk-spn1-8080']?.connect ?? '', /^tcp:10\.77\.0\.\d+:80$/);
    assert.ok(devices.eth0, 'l’eth0 n’est pas touchée');
    const { corps: journal } = await pile.lireSparkd('/v1/audit?limit=20');
    const publie = journal.entries.find((e) => e.action === 'port.publish');
    assert.match(publie.message, /dans le réseau « backoffice »/);

    // 4. Le membre le voit désormais aussi ; la Forge compte deux liens, et
    //    refuse de supprimer le réseau en nommant membres ET liens.
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-liens-prives', { timeout: 10000 });
    assert.match(await reseau(), /boutique · 8080\/tcp — en 10\.78\.1\.1:8080, par « backoffice »/);
    await accueil();
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-reseaux-prives', { timeout: 20000 });
    await page.waitForFunction(
      () => /2 liens privés/.test(document.querySelector('#titre-reseaux-prives')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    await page.click('[data-supprime-reseau="backoffice"]');
    await page.waitForSelector('[data-confirme-suppression-reseau="backoffice"]', { timeout: 10000 });
    await page.click('[data-confirme-suppression-reseau="backoffice"]');
    await page.waitForFunction(
      () => Boolean(document.querySelector('#titre-reseaux-prives')?.closest('section')?.querySelector('.refus')),
      null, { timeout: 20000 });
    const refus = await page.$eval('#titre-reseaux-prives', (h) => h.closest('section').querySelector('.refus').innerText);
    assert.match(refus, /crm-production/);
    assert.match(refus, /5432\/tcp de « postgres-dedie »/);
    assert.match(refus, /8080\/tcp de « boutique »/);
    await capturer('spk111-suppression-refusee-liens');

    // 5. Retirer le lien : la confirmation nomme le réseau ; le device
    //    disparaît ; le membre ne le voit plus.
    await ouvrir('boutique', 'routes');
    await page.click('[data-retire-port="backoffice:8080"]');
    await page.waitForSelector('[data-confirme-port="backoffice:8080"]', { timeout: 10000 });
    texte = await ports();
    assert.match(texte, /Retirer le port 8080 de « backoffice » \?/);
    assert.match(texte, /Les membres du réseau cesseront de le joindre/);
    await capturer('spk111-retrait-confirmation');
    await page.click('[data-confirme-port="backoffice:8080"]');
    await page.waitForFunction(
      () => !/8080\/tcp/.test(document.querySelector('#titre-ports')?.closest('section')?.innerText ?? ''),
      null, { timeout: 20000 });
    const apres = await pile.devicesCellule('boutique');
    assert.equal(Object.hasOwn(apres, 'lnk-spn1-8080'), false, 'le device est retiré : le lien est refermé');
    const { corps: restants } = await pile.lireSparkd('/v1/networks/backoffice/links');
    assert.equal(restants.links.length, 1);
    await ouvrir('crm-production');
    await page.waitForSelector('#titre-liens-prives', { timeout: 10000 });
    assert.ok(!/boutique · 8080/.test(await reseau()), 'le membre ne voit plus le lien retiré');
  });
});

test('une console périmée se redémarre depuis son avertissement, refuse un code cassé, et revient à jour', async () => {
  // @verifies docs/BACKLOG.md#SPK-117 · docs/DAT.md §62.1 (le lanceur garde le
  //           processus), §62.2 (la confirmation nomme les sessions), §62.3 (un
  //           code qui ne se charge pas est refusé), §62.4 (relu à la
  //           visibilité, attente d'une autre instance) ·
  //           docs/DESIGN_SYSTEM_APP.md SPK-DS-11 · docs/DESIGN_SYSTEM.md §6.22
  //
  // C'est le reproche du responsable, rejoué : le code change sous une console
  // ouverte, et on la relance SANS quitter le navigateur. Tout se fait à la
  // souris et au clavier ; `sparkd` et l'hôte ne sont LUS que pour constater.
  const copie = await pile.monterConsoleRelancable();
  const lireBuild = async () => (await fetch(`${copie.base}/api/console/build`)).json();
  try {
    await parcours('relancer-la-console', async () => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(copie.base, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('tbody a', { timeout: 20000 });
      assert.equal((await page.locator('.entete__console').innerHTML()).trim(), '',
                   'une console à jour ne dit rien');
      const avant = await lireBuild();
      assert.equal(avant.relaunchable, true, 'démarrée par son lanceur');

      // Une session de terminal, ouverte comme l'exploitant l'ouvre.
      await page.click('tbody a:has-text("boutique")');
      await page.waitForSelector('.entete-entite', { timeout: 10000 });
      await page.click('.onglet[href$="/terminal"]');
      await page.click('[data-terminal="ouvrir"]');
      await page.waitForSelector('[data-terminal="fermer"]', { timeout: 20000 });

      // Un commit CASSÉ arrive pendant que l'exploitant est dans son éditeur.
      await copie.casserLeCode();
      // §62.4 : l'onglet redevient visible, l'avertissement est là sans recharger.
      //
      // MESURÉ le 2026-09-24 : Chromium sans tête tient TOUTE page pour
      // « visible » et n'émet jamais `visibilitychange`, même quand un autre
      // onglet passe devant. Le retour sur l'onglet ne se produit donc pas ici ;
      // on émet l'événement que le navigateur émettrait, et tout ce qui suit —
      // l'écouteur, la relecture de l'hôte, la repeinture — est le vrai chemin.
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      const avertissement = page.locator('.entete__console .avertissement');
      await avertissement.waitFor({ timeout: 10000 });
      assert.match(await avertissement.textContent(), /Console à redémarrer/);

      // Ouvrir : le focus ENTRE dans la confirmation, qui nomme la session.
      await page.click('[data-relance="ouvrir"]');
      const bloc = page.locator('[data-relance="bloc"]');
      await bloc.waitFor({ timeout: 10000 });
      assert.match(await bloc.textContent(), /Cette session de terminal sera fermée/);
      assert.match(await bloc.textContent(), /boutique/);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.relance),
                   'engager');
      await capturer('spk117-confirmation');
      await capturer('spk117-confirmation-mobile', { largeur: 390, hauteur: 900 });

      // `Échap` referme, et rend le focus au déclencheur (§6.22).
      await page.keyboard.press('Escape');
      await bloc.waitFor({ state: 'detached', timeout: 5000 });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.relance),
                   'ouvrir');

      // Au clavier : le code cassé est REFUSÉ, et la console sert toujours.
      await page.keyboard.press('Enter');
      await bloc.waitFor({ timeout: 10000 });
      await page.keyboard.press('Enter');
      const refus = page.locator('.entete__console .refus');
      await refus.waitFor({ timeout: 30000 });
      assert.match(await refus.textContent(), /ne se charge pas/);
      assert.match(await refus.textContent(), /SyntaxError/);
      assert.equal((await lireBuild()).instance, avant.instance, 'la même console sert');
      await capturer('spk117-refus-code');

      // Le correctif arrive ; on relance, cette fois pour de bon.
      await copie.reparerLeCode();
      await page.click('[data-relance="ouvrir"]');
      await bloc.waitFor({ timeout: 10000 });
      const recharge = page.waitForEvent('load', { timeout: 40000 });
      await page.click('[data-relance="engager"]');
      // §1.3 : l'avertissement ne tombe pas sur la foi du 202 — il dit qu'on
      // attend, et la page n'attend jamais moins d'un demi-seconde avant de relire.
      await page.locator('.entete__console', { hasText: 'Redémarrage de la console…' })
        .waitFor({ timeout: 30000 });
      await recharge;
      // La page se recharge LÀ OÙ l'on était : la fenêtre du Spark.
      await page.waitForSelector('.entete-entite', { timeout: 20000 });

      // Constaté : une AUTRE console, à jour, portée par le MÊME lanceur.
      const apres = await lireBuild();
      assert.notEqual(apres.instance, avant.instance);
      assert.equal(apres.verdict, 'a_jour');
      assert.equal((await page.locator('.entete__console').innerHTML()).trim(), '');
      assert.ok(copie.vivant(), 'le lanceur — le pid de sparkui — n’a pas changé');
      assert.match(copie.sortie.join(''), /console relancée/);
      // §37.4.2 : aucun shell ne survit à l'hôte console.
      const { sessions } = await (await fetch(`${copie.base}/api/terminal/sessions`)).json();
      assert.equal(sessions.length, 0);
      await capturer('spk117-apres');
    });
  } finally {
    await copie.demonter();
  }
});

test('une page d’un autre site ne fait rien faire à la console, et un nom piégé n’en lit rien', async () => {
  // @verifies docs/BACKLOG.md#SPK-118 · docs/DAT.md §63.1 (les deux voies,
  //           rejouées par un vrai navigateur), §63.2 (hôte, origine, corps JSON)
  //
  // L'exploitant a la console ouverte, et visite un site. Ce site est ici une
  // page servie par un AUTRE port de la boucle locale : pour le navigateur,
  // c'est une autre origine, exactement comme un site d'Internet — et, étant
  // local lui aussi, aucune protection du réseau privé ne s'interpose.
  const portConsole = new URL(pile.base).port;
  const cible = `http://127.0.0.1:${portConsole}`;
  const piege = createServer((q, r) => {
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    r.end(`<!doctype html><title>jeu gratuit</title>
      <form id="f" method="post" enctype="text/plain" action="${cible}/api/servers">
        <input name='{"name":"intrus","kind":"ssh","host":"attaquant.example","user":"root","x":"' value='"}'>
      </form>
      <script>
        fetch('${cible}/api/v1/sparks/boutique/delete?server=local',
              { method: 'POST', mode: 'no-cors' })
          .finally(() => { document.title = 'tente'; });
      </script>`);
  });
  await new Promise((ok) => piege.listen(0, '127.0.0.1', ok));
  // L'inventaire, SANS le battement de cœur : `lastHealthyAt` et `staleSeconds` changent à chaque
  // tic de la console, qu'on l'attaque ou non. Les comparer faisait rougir la campagne du
  // 2026-11-28 (175 sur 176, vert seul) sur une différence de cinq secondes — la preuve porte sur
  // ce qu'une page tierce aurait pu AJOUTER, RETIRER ou CHANGER, pas sur l'horloge.
  // Récursif : ces deux champs vivent aussi dans `tunnels`, et le premier correctif ne les y
  // retirait pas (rouge de nouveau le même jour, `staleSeconds: 1` contre `0`).
  const sansHorloge = (valeur) => {
    if (Array.isArray(valeur)) return valeur.map(sansHorloge);
    if (valeur && typeof valeur === 'object') {
      return Object.fromEntries(Object.entries(valeur)
        .filter(([cle]) => cle !== 'lastHealthyAt' && cle !== 'staleSeconds')
        .map(([cle, v]) => [cle, sansHorloge(v)]));
    }
    return valeur;
  };
  const lireServeurs = async () => sansHorloge(await (await fetch(`${pile.base}/api/servers`)).json());
  try {
    await parcours('attaque-depuis-un-autre-site', async () => {
      const avant = await lireServeurs();

      // 1. Le site tiers tente de SUPPRIMER un Spark non protégé.
      await page.goto(`http://127.0.0.1:${piege.address().port}/`);
      await page.waitForFunction(() => document.title === 'tente', null, { timeout: 10000 });
      // 2. Puis soumet un formulaire caché qui AJOUTERAIT un serveur.
      await Promise.all([page.waitForLoadState('domcontentloaded'),
                         page.evaluate(() => document.getElementById('f').submit())]);
      assert.match(await page.textContent('body'), /origine_refusee/);

      // Constaté : rien n'a changé, ni sur la Forge, ni dans l'inventaire.
      const { status } = await pile.lireSparkd('/v1/sparks/boutique');
      assert.equal(status, 200, 'le Spark visé existe toujours');
      assert.deepEqual(await lireServeurs(), avant, 'l’inventaire est intact');

      // 3. DNS rebinding : le nom piégé résout vers la console. Le navigateur
      // la croit de même origine — elle refuse de lui répondre.
      const reponse = await page.goto(`http://site-piege.test:${portConsole}/`);
      assert.equal(reponse.status(), 403);
      assert.match(await page.textContent('body'), /hote_refuse/);
      const lue = await page.evaluate(async () => {
        const r = await fetch('/api/servers');
        return { status: r.status, texte: await r.text() };
      });
      assert.equal(lue.status, 403);
      assert.doesNotMatch(lue.texte, /"servers"/, 'aucune donnée ne sort');

      // Et la console elle-même, ouverte par l'exploitant, marche toujours.
      await accueil();
      assert.ok(await page.locator('tbody a:has-text("boutique")').count());
    });
  } finally {
    piege.close();
  }
});


test('le SLA des instantanés se programme depuis l\u2019onglet Instantanés : fréquence courante, aperçu des suppressions, refus', async () => {
  // SPK-183 · docs/DAT.md §74.10 · docs/DESIGN_SYSTEM_APP.md SPK-DS-50.
  // Le parcours d'un exploitant : liste → Spark → Instantanés → SLA. Rien n'est atteint par une URL.
  await parcours('sla-instantanes', async () => {
    await ouvrir('crm-production', 'instantanes');
    const section = page.locator('section[aria-labelledby="titre-sla"]');

    // --- la section lit ce que le seed a posé, par le vrai planificateur --------------------
    await section.waitFor({ timeout: 10000 });
    assert.match(await section.textContent(), /Actif/);
    assert.match(await section.textContent(), /Tous les jours à 02:00 UTC/);
    assert.match(await section.textContent(), /7 jours · 5 instantanés au plus/);
    assert.match(await section.textContent(), /5 instantanés/);
    // La provenance se LIT : cinq badges « SLA », et les deux instantanés manuels n'en ont pas.
    assert.equal(await page.locator('.liste-administrable .badge:has-text("SLA")').count(), 5);
    assert.equal(await page.locator('.liste-administrable li:has-text("avant-deploiement") .badge:has-text("SLA")').count(), 0);
    await capturer('spk183-sla-actif', { hauteur: 1000 });
    await capturer('spk183-sla-actif-mobile', { largeur: 390, hauteur: 1300 });

    // --- au CLAVIER : Entrée sur « Modifier » ouvre la modale, Échap la ferme et rend le focus ---
    await page.locator('[data-ouvre="sla"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog#sla[open]', { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sla-preset',
      'le focus entre dans le premier contrôle modifiable');
    await page.waitForSelector('#sla-phrase', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog#sla', { state: 'detached', timeout: 10000 });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-ouvre')), 'sla',
      'le focus revient au déclencheur');

    // --- à la souris : le menu ÉCRIT la chaîne, et l'aperçu suit ---------------------------------
    await page.click('[data-ouvre="sla"]');
    await page.waitForSelector('#sla-phrase', { timeout: 10000 });
    await page.selectOption('#sla-preset', '0 */6 * * *');
    assert.equal(await page.inputValue('#sla-schedule'), '0 */6 * * *');
    await page.waitForFunction(() => /Toutes les 6 heures/.test(document.querySelector('#sla-phrase')?.textContent ?? ''),
      null, { timeout: 10000 });

    // Écrire une chaîne à la main repositionne le menu ; une fréquence trop serrée est refusée
    // AVEC sa raison, et l'engagement reste présent mais désactivé (§9.9).
    await page.fill('#sla-schedule', '*/5 * * * *');
    // On attend le REFUS lui-même, pas un mot : « 15 minutes » figure aussi dans la légende du taux d'occupation (SPK-189),
    // déjà à l'écran avant le refus — l'attente passait trop tôt et comptait zéro alerte.
    await page.waitForSelector('#sla-apercu [role="alert"]', { timeout: 10000 });
    assert.match(await page.textContent('#sla-apercu [role="alert"]'), /15 minutes/);
    assert.equal(await page.inputValue('#sla-preset'), '', 'chaîne inconnue du menu : « Personnalisée »');
    assert.equal(await page.locator('#sla-apercu [role="alert"]').count(), 1);
    assert.equal(await page.locator('[data-engage="sla"]').isDisabled(), true);
    await capturer('spk183-sla-chaine-refusee', { hauteur: 1000 });

    // Une chaîne qui correspond à une fréquence courante repositionne le menu sur elle.
    await page.fill('#sla-schedule', '0 3 * * 0');
    await page.waitForFunction(() => /dimanche/.test(document.querySelector('#sla-phrase')?.textContent ?? ''),
      null, { timeout: 10000 });
    assert.equal(await page.inputValue('#sla-preset'), '0 3 * * 0');
    await page.selectOption('#sla-preset', '0 2 * * *');

    // --- la suppression se montre AVANT : cinq instantanés tenus, deux conservés -------------------
    await page.fill('#sla-count', '2');
    await page.waitForFunction(() => /supprimerait 3\s+instantanés/.test(document.querySelector('#sla-apercu')?.textContent ?? ''),
      null, { timeout: 10000 });
    const bloc = await page.textContent('#sla-apercu');
    assert.equal((bloc.match(/SLA_\d{8}-\d{6}/g) ?? []).length, 3, 'les trois instantanés sont NOMMÉS');
    assert.match(bloc, /Cette suppression est définitive/);
    const engagement = page.locator('[data-engage="sla"]');
    assert.match(await engagement.textContent(), /Enregistrer et supprimer 3 instantanés/);
    assert.match(await engagement.getAttribute('class'), /bouton--destructif/);
    assert.equal(await engagement.isDisabled(), false);
    // L'aperçu n'a RIEN supprimé.
    const avant = await pile.lireSparkd('/v1/sparks/crm-production/snapshots');
    assert.equal(avant.corps.snapshots.filter((x) => x.origin === 'sla').length, 5);
    await capturer('spk183-sla-apercu-suppression', { hauteur: 1100 });
    await capturer('spk183-sla-apercu-suppression-mobile', { largeur: 390, hauteur: 1500 });

    // --- enregistrer : la suppression a lieu, et ce qui a été montré est ce qui est supprimé -------
    await engagement.click();
    await page.waitForSelector('dialog#sla', { state: 'detached', timeout: 15000 });
    await page.waitForFunction(() => /7 jours · 2 instantanés au plus/.test(document.querySelector('section[aria-labelledby="titre-sla"]')?.textContent ?? ''),
      null, { timeout: 15000 });
    const apres = await pile.lireSparkd('/v1/sparks/crm-production/snapshots');
    const slaRestes = apres.corps.snapshots.filter((x) => x.origin === 'sla').map((x) => x.incus_name);
    assert.equal(slaRestes.length, 2, 'la rétention a supprimé trois instantanés');
    assert.deepEqual(slaRestes, avant.corps.snapshots.filter((x) => x.origin === 'sla').slice(-2).map((x) => x.incus_name),
      'les deux plus récents restent');
    assert.deepEqual(apres.corps.snapshots.filter((x) => x.origin === 'manual').map((x) => x.incus_name),
      ['avant-deploiement', 'apres-migration'], 'un instantané manuel n’est jamais supprimé par le SLA');
    assert.equal(await page.locator('.liste-administrable .badge:has-text("SLA")').count(), 2);
    await capturer('spk183-sla-apres-retention', { hauteur: 1000 });

    // --- suspendre, reprendre : des gestes réparateurs, sans confirmation ---------------------------
    await page.click('[data-sla-bascule="suspend"]');
    await page.waitForFunction(() => /Suspendu : aucune prise prévue/.test(document.querySelector('section[aria-labelledby="titre-sla"]')?.textContent ?? ''),
      null, { timeout: 15000 });
    assert.equal((await pile.lireSparkd('/v1/sparks/crm-production/sla')).corps.enabled, false);
    await capturer('spk183-sla-suspendu', { hauteur: 900 });
    await page.click('[data-sla-bascule="resume"]');
    await page.waitForFunction(() => /Actif/.test(document.querySelector('section[aria-labelledby="titre-sla"] dd')?.textContent ?? ''),
      null, { timeout: 15000 });

    // --- retirer demande une confirmation DANS LE FLUX, et les instantanés restent -----------------
    await page.click('[data-sla-retrait]');
    await page.waitForSelector('[data-sla-confirme-retrait]', { timeout: 10000 });
    assert.match(await section.textContent(), /Les 2 instantanés déjà pris restent/);
    await page.click('[data-sla-annule-retrait]');
    assert.equal(await page.locator('[data-sla-confirme-retrait]').count(), 0);
    assert.equal((await pile.lireSparkd('/v1/sparks/crm-production/sla')).corps.configured, true,
      'annuler ne retire rien');

    // --- le refus d'un Spark PROTÉGÉ se dit DANS la modale, et la saisie reste ---------------------
    await ouvrir('analytics', 'instantanes');
    await page.waitForSelector('section[aria-labelledby="titre-sla"]', { timeout: 10000 });
    assert.match(await page.textContent('section[aria-labelledby="titre-sla"]'), /Aucun SLA/);
    await page.click('[data-ouvre="sla"]');
    await page.waitForSelector('#sla-phrase', { timeout: 10000 });
    await page.fill('#sla-days', '3');
    await page.waitForFunction(() => /Tous les jours/.test(document.querySelector('#sla-phrase')?.textContent ?? ''),
      null, { timeout: 10000 });
    await page.click('[data-engage="sla"]');
    await page.waitForSelector('dialog#sla .refus[role="alert"]:not(#sla-autre-refus)', { timeout: 10000 });
    assert.match(await page.textContent('dialog#sla .refus:not(#sla-autre-refus)'), /protégé|protection/i);
    assert.equal(await page.inputValue('#sla-days'), '3', 'la saisie n’est pas perdue');
    assert.equal((await pile.lireSparkd('/v1/sparks/analytics/sla')).corps.configured, false);
    await capturer('spk183-sla-refus-protege', { hauteur: 1000 });
  });
});

test('l’aperçu du SLA dit le taux d’occupation de chaque prise, et recalcule un autre horaire', async () => {
  await parcours('sla-charge-apercu', async () => {
    // @verifies docs/BACKLOG.md#SPK-189 · docs/DAT.md §74.14 · docs/DESIGN_SYSTEM_APP.md SPK-DS-55
    //
    // « crm-production » porte un SLA actif à `0 2 * * *` (seed) ; « ubuntu-24 » est suspendu et ne charge rien. On programme
    // « boutique », qui n'en a pas : sa modale propose `0 2 * * *`, donc chaque prise du survol tombe dans la tranche
    // 02:00–02:15 — celle de « crm-production ». Le journal ne dépend PAS de « orphelin » (SLA horaire du seed) : un parcours
    // antérieur de la campagne le supprime, et ce journal rougissait alors sans que le produit y soit pour rien.
    const crm = (await pile.lireSparkd('/v1/sparks/crm-production/sla')).corps;
    assert.equal(crm.schedule, '0 2 * * *', 'le préalable : le seed porte l’horaire attendu');
    assert.equal((await pile.lireSparkd('/v1/sparks/boutique/sla')).corps.configured, false, 'boutique n’a pas de SLA');
    await ouvrir('boutique', 'instantanes');
    await page.waitForSelector('section[aria-labelledby="titre-sla"]', { timeout: 10000 });
    await page.click('[data-ouvre="sla"]');
    await page.waitForSelector('#sla-phrase', { timeout: 10000 });

    // --- le taux de CHAQUE prise : une barre, et sa phrase qui nomme celui avec qui elle coïncide -----------------
    const lignes = page.locator('#sla-apercu .liste-charge li');
    await lignes.first().waitFor({ timeout: 10000 });
    assert.equal(await lignes.count(), 3, 'une ligne par prise du survol');
    assert.equal(await page.locator('#sla-apercu .charge').count(), 3, 'une barre par prise');
    for (let i = 0; i < 3; i += 1) {
      assert.match(await lignes.nth(i).textContent(), /autres? prises? dans cette tranche \(02:00–02:15 UTC\) : .*crm-production.* · 100 %/);
      assert.equal(await lignes.nth(i).locator('.charge').getAttribute('aria-label'), 'Taux d’occupation : 100 %');
    }
    assert.match(await page.textContent('#sla-apercu'), /sans celle-ci/, 'la légende dit ce que le taux compte');
    // La barre est PLEINE : on lit sa largeur rendue, pas seulement l'attribut.
    const largeurs = await page.$$eval('#sla-apercu .charge', (e) => e.map((b) =>
      Math.round(b.querySelector('.charge__barre').getBoundingClientRect().width / b.getBoundingClientRect().width * 100)));
    assert.deepEqual(largeurs, [100, 100, 100]);
    await capturer('spk189-sla-charge-collision', { hauteur: 1200 });
    await capturer('spk189-sla-charge-collision-mobile', { largeur: 390, hauteur: 1700 });

    // --- « Calculer un autre horaire », AU CLAVIER : Entrée ouvre, les champs partent de la chaîne actuelle ---------
    const ouvrir_ = page.locator('[data-sla-autre]');
    assert.equal(await ouvrir_.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#sla-autre-champs').isHidden(), true, 'replié tant qu’on ne le demande pas');
    await ouvrir_.focus();
    await page.keyboard.press('Enter');
    assert.equal(await ouvrir_.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sla-heure', 'le focus entre dans la zone');
    assert.equal(await page.inputValue('#sla-heure'), '2');
    assert.equal(await page.inputValue('#sla-minute'), '0');

    // Une minute à 30 : Entrée CALCULE — et ne soumet pas la modale, qui enregistrerait.
    await page.fill('#sla-minute', '30');
    await page.focus('#sla-minute');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /aucune autre prise dans cette tranche \(02:30–02:45 UTC\)/.test(
      document.querySelector('#sla-apercu')?.textContent ?? ''), null, { timeout: 10000 });
    assert.equal(await page.inputValue('#sla-schedule'), '30 2 * * *', 'la chaîne est réécrite, minute et heure seulement');
    assert.equal(await page.locator('dialog#sla[open]').count(), 1, 'la modale est restée ouverte');
    assert.equal(await page.locator('#sla-apercu .charge').count(), 3);
    const apres = await page.$$eval('#sla-apercu .charge__barre', (e) => e.map((b) => Math.round(b.getBoundingClientRect().width)));
    assert.deepEqual(apres, [0, 0, 0], 'plus aucune collision : les barres sont vides');
    for (let i = 0; i < 3; i += 1) assert.match(await lignes.nth(i).textContent(), /aucune autre prise dans cette tranche/);
    await capturer('spk189-sla-charge-libre', { hauteur: 1200 });
    // RIEN n'est enregistré : la politique de la Forge est celle d'avant.
    assert.equal((await pile.lireSparkd('/v1/sparks/boutique/sla')).corps.configured, false,
      'calculer n’enregistre rien');

    // --- à la SOURIS : une autre heure, une autre minute ; les autres champs de la chaîne sont gardés -------------------
    await page.fill('#sla-schedule', '0 3 * * 0');
    await page.waitForFunction(() => /dimanche/.test(document.querySelector('#sla-phrase')?.textContent ?? ''), null, { timeout: 10000 });
    await page.fill('#sla-heure', '5');
    await page.fill('#sla-minute', '45');
    await page.click('[data-sla-calculer]');
    await page.waitForFunction(() => document.querySelector('#sla-schedule')?.value === '45 5 * * 0', null, { timeout: 10000 });
    await page.waitForFunction(() => /dimanche/.test(document.querySelector('#sla-phrase')?.textContent ?? ''), null, { timeout: 10000 });
    assert.equal(await page.inputValue('#sla-preset'), '', 'chaîne inconnue du menu : « Personnalisée »');

    // --- une fréquence plus fine qu'un jour devient quotidienne ---------------------------------------------------
    await page.fill('#sla-schedule', '*/15 * * * *');
    await page.waitForFunction(() => /15 minutes/.test(document.querySelector('#sla-phrase')?.textContent ?? ''), null, { timeout: 10000 });
    await page.fill('#sla-heure', '2');
    await page.fill('#sla-minute', '0');
    await page.click('[data-sla-calculer]');
    await page.waitForFunction(() => document.querySelector('#sla-schedule')?.value === '0 2 * * *', null, { timeout: 10000 });

    // --- une valeur hors bornes se refuse ICI, avec sa raison, sans appel au serveur -------------------------------
    const avantRefus = await page.inputValue('#sla-schedule');
    await page.fill('#sla-heure', '24');
    await page.click('[data-sla-calculer]');
    assert.match(await page.textContent('#sla-autre-refus'), /L’heure est un entier de 0 à 23/);
    assert.equal(await page.locator('#sla-autre-refus[role="alert"]').isVisible(), true);
    assert.equal(await page.inputValue('#sla-schedule'), avantRefus, 'un refus ne change pas la chaîne');
    await page.fill('#sla-heure', '2');
    await page.fill('#sla-minute', '60');
    await page.click('[data-sla-calculer]');
    assert.match(await page.textContent('#sla-autre-refus'), /La minute est un entier de 0 à 59/);
    await capturer('spk189-sla-charge-refus-bornes', { hauteur: 1200 });

    // Échap ferme sans rien enregistrer ; le déclencheur reprend le focus.
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog#sla', { state: 'detached', timeout: 10000 });
    assert.equal((await pile.lireSparkd('/v1/sparks/boutique/sla')).corps.configured, false);
    assert.equal((await pile.lireSparkd('/v1/sparks/crm-production/sla')).corps.schedule, '0 2 * * *');
  });
});



test('l\u2019onglet Santé montre les sondes d\u2019un Spark, relit leur proposition ligne par ligne, et règle une sonde par une modale', async () => {
  // SPK-186 · docs/DAT.md §75.10 · docs/DESIGN_SYSTEM_APP.md SPK-DS-51.
  // Le parcours d'un exploitant : liste → Spark → Santé. Rien n'est atteint par une URL.
  await parcours('sante', async () => {
    await ouvrir('crm-production', 'sante');
    const facette = page.locator('section[aria-labelledby="titre-sante"]');
    await facette.waitFor({ timeout: 10000 });

    // --- l'état du seed, produit par le vrai fil : sain, instable, en panne ------------------------
    const ligne = (nom) => page.locator(`[data-sante-sonde="${nom}"]`);
    assert.match(await ligne('api').textContent(), /Saine/);
    assert.match(await ligne('donnees').textContent(), /Saine/);
    assert.match(await ligne('vitrine').textContent(), /Instable/);
    assert.match(await ligne('vitrine').textContent(), /\d+ échecs? sur 20/);
    assert.match(await ligne('sauvegarde').textContent(), /En panne/);
    assert.match(await ligne('sauvegarde').textContent(), /\d+ échecs? consécutifs? · seuil 1/);
    assert.match(await ligne('sauvegarde').textContent(), /code de sortie 2/);
    // La frise : un équivalent textuel, et des formes distinctes pour le succès et l'échec.
    assert.match(await ligne('api').locator('svg.frise').getAttribute('aria-label'), /\d+ relevés? réussis? sur les \d+ derniers/);
    assert.ok(await ligne('vitrine').locator('path.frise__echec').count() >= 2);
    assert.ok(await ligne('api').locator('circle.frise__ok').count() >= 10);
    // La pile des parcours a un canal hors bande (SPK-62) : la facette ne dit donc RIEN de son
    // absence, et ne dit pas non plus qu'elle n'a pas pu le lire. Le cas « aucun canal » est prouvé
    // au rendu (`sante-view.test.js`) : cette pile ne peut pas le produire.
    assert.equal(await page.locator('text=Aucun canal d’alerte n’est configuré').count(), 0);
    assert.equal(await page.locator('text=Le canal d’alerte n’a pas pu être lu').count(), 0);
    // Un script montre sa commande exacte ; une sonde HTTPS son adresse.
    assert.match(await ligne('sauvegarde').textContent(), /Commande exécutée dans la cellule : exit 2/);
    assert.match(await ligne('api').textContent(), /https:\/\/crm\.example\.com\/healthz/);
    await capturer('spk186-sante-liste', { hauteur: 1300 });
    await capturer('spk186-sante-liste-mobile', { largeur: 390, hauteur: 1800 });

    // --- la proposition de la cellule : relue ligne par ligne, avec le verdict du serveur -------------
    const proposition = page.locator('[data-proposition="health"]');
    await proposition.waitFor({ timeout: 10000 });
    assert.match(await proposition.textContent(), /3 sonde\(s\) proposée\(s\)/);
    // Une proposition ne pose RIEN : aucune des trois n'existe encore.
    const avant = (await pile.lireSparkd('/v1/sparks/crm-production/health')).corps.checks.map((c) => c.name);
    for (const n of ['accueil', 'base', 'interne']) assert.ok(!avant.includes(n), `${n} ne doit pas exister avant l'acceptation`);
    await proposition.locator('[data-sugg-ouvrir="health"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-proposition="health"] .badge--danger').length > 0, null, { timeout: 15000 });
    // La commande d'un script est montrée EXACTEMENT, avec le compte qui l'exécutera.
    assert.equal((await proposition.locator('pre[aria-label="Commande exacte"]').textContent()).trim(),
      'docker compose -f /srv/crm/compose.yml exec -T db pg_isready');
    assert.match(await proposition.textContent(), /s’exécutera dans la cellule, sous le compte de la pile/);
    assert.match(await proposition.textContent(), /1 ligne\(s\) script/);
    // Le serveur refuse la ligne dont le domaine n'est pas une route du Spark — et le DIT.
    assert.match(await proposition.textContent(), /« crm\.interne\.example » n.est pas une route de ce Spark/);
    const ajouter = proposition.locator('[data-sugg-appliquer="health"]');
    assert.equal(await ajouter.isDisabled(), true, '« Ajouter » est présent mais désactivé tant qu\u2019une ligne retenue est refusée');
    assert.match(await proposition.textContent(), /1 ligne\(s\) refusée\(s\) par le produit :\s+interne/);
    // Une chaîne crontab ne se coupe jamais sur deux lignes (vu en capture : « */10 * * * » puis « * »).
    assert.equal(await proposition.locator('.cadence').first().evaluate((e) => getComputedStyle(e).whiteSpace), 'nowrap');
    await capturer('spk186-sante-proposition', { hauteur: 1500 });
    await capturer('spk186-sante-proposition-mobile', { largeur: 390, hauteur: 2400 });

    // Décocher la ligne refusée libère « Ajouter » ; elle reste dans la cellule.
    await proposition.locator('tr:has-text("interne") [data-sugg-garder="health"]').uncheck();
    await page.waitForFunction(() => !document.querySelector('[data-sugg-appliquer="health"]')?.disabled, null, { timeout: 10000 });
    assert.match(await ajouter.textContent(), /Ajouter les 2 retenue\(s\)/);
    await ajouter.click();
    await page.waitForFunction(() => document.querySelector('[data-sante-sonde="accueil"]') && document.querySelector('[data-sante-sonde="base"]'),
      null, { timeout: 15000 });
    const apres = (await pile.lireSparkd('/v1/sparks/crm-production/health')).corps.checks.map((c) => c.name);
    assert.ok(apres.includes('accueil') && apres.includes('base'), 'les deux lignes retenues sont posées');
    assert.ok(!apres.includes('interne'), 'la ligne écartée n\u2019est pas posée');
    // Ce qui n'a pas été retenu RESTE dans la cellule, en attente : la proposition revient avec elle seule.
    await page.waitForFunction(
      () => /1 sonde\(s\) proposée\(s\)/.test(document.querySelector('[data-proposition="health"]')?.textContent ?? ''),
      null, { timeout: 15000 });
    assert.match(await page.locator('[data-proposition="health"]').textContent(), /appliquée en partie/);

    // --- au CLAVIER : Entrée sur « Ajouter une sonde », Échap ferme et rend le focus ------------------
    await page.locator('[data-ouvre="sante"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog#sante[open]', { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sante-name');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog#sante', { state: 'detached', timeout: 10000 });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-ouvre')), 'sante');

    // --- une sonde SCRIPT : essayer n'écrit rien ---------------------------------------------------------
    await page.click('[data-ouvre="sante"]');
    await page.waitForSelector('#sante-phrase', { timeout: 10000 });
    await page.fill('#sante-name', 'essai-e2e');
    await page.selectOption('#sante-kind', 'script');
    assert.equal(await page.locator('[data-sante-groupe="script"]').isVisible(), true);
    assert.equal(await page.locator('[data-sante-groupe="http"]').isHidden(), true);
    assert.match(await page.textContent('label[for="sante-expected"]'), /Code de sortie attendu/);
    assert.match(await page.textContent('#sante-commande-aide'), /sous le compte de la pile/);
    await page.fill('#sante-commande', 'true');
    await page.waitForFunction(() => /Toutes les 5 minutes/.test(document.querySelector('#sante-phrase')?.textContent ?? ''), null, { timeout: 10000 });
    await page.click('[data-sante-tester]');
    await page.waitForFunction(() => /L’essai a réussi/.test(document.querySelector('#sante-test')?.textContent ?? ''), null, { timeout: 15000 });
    assert.match(await page.textContent('#sante-test'), /Rien n’a été enregistré/);
    await page.fill('#sante-commande', 'exit 3');
    await page.waitForFunction(() => document.querySelector('#sante-test')?.textContent === '' || !/réussi/.test(document.querySelector('#sante-test')?.textContent ?? ''), null, { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector('[data-sante-tester]')?.disabled, null, { timeout: 10000 });
    await page.click('[data-sante-tester]');
    await page.waitForFunction(() => /L’essai a échoué/.test(document.querySelector('#sante-test')?.textContent ?? ''), null, { timeout: 15000 });
    assert.match(await page.textContent('#sante-test'), /code de sortie 3/);
    assert.match(await page.textContent('#sante-test'), /aucune alerte n’est partie/);
    await capturer('spk186-sante-modale-essai', { hauteur: 1500 });
    const surLeServeur = (await pile.lireSparkd('/v1/sparks/crm-production/health')).corps.checks.map((c) => c.name);
    assert.ok(!surLeServeur.includes('essai-e2e'), 'un essai n\u2019enregistre rien');

    // --- une cadence trop serrée est refusée avec sa raison, l'engagement reste présent mais désactivé ---
    await page.fill('#sante-schedule', '*/2 * * * *');
    // On attend l'ALERTE elle-même : « 5 minutes » figurait déjà dans la phrase précédente.
    await page.waitForSelector('#sante-apercu [role="alert"]', { timeout: 10000 });
    assert.match(await page.textContent('#sante-apercu'), /5 minutes/);
    assert.equal(await page.locator('#sante-apercu [role="alert"]').count(), 1);
    assert.equal(await page.locator('[data-engage="sante"]').isDisabled(), true);
    assert.equal(await page.inputValue('#sante-preset'), '', 'chaîne inconnue du menu : « Personnalisée »');
    await page.selectOption('#sante-preset', '*/15 * * * *');
    assert.equal(await page.inputValue('#sante-schedule'), '*/15 * * * *');
    await page.waitForFunction(() => /15 minutes/.test(document.querySelector('#sante-phrase')?.textContent ?? ''), null, { timeout: 10000 });
    await page.fill('#sante-commande', 'true');
    await page.waitForFunction(() => document.querySelector('#sante-phrase') && !document.querySelector('#sante-apercu [role="alert"]'), null, { timeout: 10000 });

    // --- enregistrer : la sonde est posée, et la liste la montre ---------------------------------------------
    await page.waitForFunction(() => !document.querySelector('[data-engage="sante"]')?.disabled, null, { timeout: 10000 });
    await page.click('[data-engage="sante"]');
    await page.waitForSelector('dialog#sante', { state: 'detached', timeout: 15000 });
    await page.waitForSelector('[data-sante-sonde="essai-e2e"]', { timeout: 15000 });
    const posee = (await pile.lireSparkd('/v1/sparks/crm-production/health')).corps.checks.find((c) => c.name === 'essai-e2e');
    assert.equal(posee.schedule, '*/15 * * * *');
    assert.equal(posee.kind, 'script');

    // --- une sonde HTTPS se CHOISIT parmi les routes du Spark : TLS, jamais un joker ---------------------
    await page.click('[data-ouvre="sante"]');
    await page.waitForSelector('#sante-phrase', { timeout: 10000 });
    const options = await page.locator('#sante-route option').evaluateAll((o) => o.map((x) => x.value));
    // Les routes TLS sans joker de CE Spark, lues dans le registre : d'autres parcours ont laissé des routes derrière eux
    // (`prise.exemple.test`, `promo.boutique.example.com`) — attendre une liste figée rendait celui-ci rouge en campagne.
    const idCrm = (await pile.lireSparkd('/v1/sparks/crm-production')).corps.id;
    const attendues = (await pile.lireSparkd('/v1/ingress')).corps.routes
      .filter((r) => r.spark_id === idCrm && r.tls && !String(r.domain).includes('*')).map((r) => r.domain).sort();
    assert.ok(attendues.includes('crm.example.com') && attendues.includes('vip.boutique.example.com'));
    assert.deepEqual(options.sort(), attendues);
    assert.ok(options.every((d) => !d.includes('*')), 'jamais un joker');
    assert.equal(await page.locator('#sante-route').evaluate((e) => e.tagName), 'SELECT', 'une adresse se choisit, elle ne se saisit pas');
    await capturer('spk186-sante-modale-http', { hauteur: 1500 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog#sante', { state: 'detached', timeout: 10000 });

    // --- suspendre, reprendre : réparateurs ; retirer demande une confirmation DANS le flux ---------------
    await page.click('[data-sante-bascule="suspend"][data-sonde="essai-e2e"]');
    await page.waitForFunction(() => /Suspendue/.test(document.querySelector('[data-sante-sonde="essai-e2e"]')?.textContent ?? ''), null, { timeout: 15000 });
    assert.equal((await pile.lireSparkd('/v1/sparks/crm-production/health')).corps.checks.find((c) => c.name === 'essai-e2e').enabled, false);
    await page.click('[data-sante-bascule="resume"][data-sonde="essai-e2e"]');
    await page.waitForFunction(() => !/Suspendue/.test(document.querySelector('[data-sante-sonde="essai-e2e"]')?.textContent ?? ''), null, { timeout: 15000 });
    await page.click('[data-sante-retrait="essai-e2e"]');
    await page.waitForSelector('[data-sante-confirme-retrait="essai-e2e"]', { timeout: 10000 });
    assert.match(await ligne('essai-e2e').textContent(), /Son historique disparaît avec elle/);
    await page.click('[data-sante-annule-retrait]');
    assert.equal(await page.locator('[data-sante-confirme-retrait]').count(), 0);
    await page.click('[data-sante-retrait="essai-e2e"]');
    await page.click('[data-sante-confirme-retrait="essai-e2e"]');
    await page.waitForFunction(() => !document.querySelector('[data-sante-sonde="essai-e2e"]'), null, { timeout: 15000 });
    assert.ok(!(await pile.lireSparkd('/v1/sparks/crm-production/health')).corps.checks.some((c) => c.name === 'essai-e2e'));

    // --- un Spark ARRÊTÉ n'est pas malade ----------------------------------------------------------------------
    await ouvrir('boutique', 'sante');
    await page.waitForSelector('[data-sante-sonde="stock"]', { timeout: 10000 });
    // « Arrêtée » n'est lue que si le Spark L'EST encore : un parcours antérieur de la campagne démarre « boutique » (c'est ce
    // que disent les commentaires de la pile), et la sonde a alors relevé « Saine » depuis. Le Spark arrêté est éprouvé seul
    // et par `test_health.py` ; en campagne on constate l'état que le registre affirme.
    // La sonde est relevée en continu par le VRAI planificateur de la pile : son état évolue pendant la campagne. L'écran doit
    // dire ce que le registre dit — lu juste avant ET juste après, pour qu'un relevé tombé entre les deux ne rende rien rouge.
    const mots = { healthy: 'Saine', unstable: 'Instable', down: 'En panne', stopped: 'Arrêtée', unknown: 'Jamais relevée' };
    const etatSonde = async () => mots[(await pile.lireSparkd('/v1/sparks/boutique/health')).corps.checks
      .find((c) => c.name === 'stock').state];
    const avantLecture = await etatSonde();
    const lu = await page.locator('[data-sante-sonde="stock"]').textContent();
    const apresLecture = await etatSonde();
    assert.ok(lu.includes(avantLecture) || lu.includes(apresLecture),
      `l'écran dit « ${avantLecture} » ou « ${apresLecture} » : ${lu.replace(/\s+/g, ' ')}`);
    await capturer('spk186-sante-arrete', { hauteur: 900 });

    // --- le refus d'un Spark PROTÉGÉ se dit DANS la modale, la saisie reste ------------------------------------
    await ouvrir('analytics', 'sante');
    await page.waitForSelector('section[aria-labelledby="titre-sante"]', { timeout: 10000 });
    assert.match(await page.textContent('section[aria-labelledby="titre-sante"]'), /Aucune sonde : rien ne surveille ce Spark/);
    await page.click('[data-ouvre="sante"]');
    await page.waitForSelector('dialog#sante[open]', { timeout: 10000 });
    // « analytics » n'a qu'une route en clair : rien à sonder en HTTPS, et la modale le DIT.
    assert.match(await page.textContent('dialog#sante'), /n’a aucune route servie en TLS/);
    // Et elle ne montre PAS en plus un refus du serveur avant toute saisie (vu sur spark-010 : « Aucun domaine
    // dans l'adresse »). On laisse l'aperçu patienter le temps de l'attente de saisie (250 ms) et de la réponse.
    await page.waitForTimeout(800);
    assert.equal(await page.locator('#sante-apercu [role="alert"]').count(), 0,
      'une sonde HTTPS sans route ne reçoit pas de refus avant d\u2019être complète');
    await page.fill('#sante-name', 'prive');
    await page.selectOption('#sante-kind', 'script');
    await page.fill('#sante-commande', 'true');
    await page.waitForFunction(() => !document.querySelector('[data-engage="sante"]')?.disabled, null, { timeout: 10000 });
    await page.click('[data-sante-tester]');
    await page.waitForFunction(() => /protégé|protection/i.test(document.querySelector('#sante-test')?.textContent ?? ''), null, { timeout: 15000 });
    await page.click('[data-engage="sante"]');
    await page.waitForSelector('dialog#sante .refus[role="alert"]', { timeout: 10000 });
    assert.match(await page.textContent('dialog#sante .refus'), /protégé|protection/i);
    assert.equal(await page.inputValue('#sante-commande'), 'true', 'la saisie n\u2019est pas perdue');
    assert.equal((await pile.lireSparkd('/v1/sparks/analytics/health')).corps.checks.length, 0);
    await capturer('spk186-sante-refus-protege', { hauteur: 1500 });
  });
});

// SPK-188 · docs/DAT.md §76 · docs/DESIGN_SYSTEM_APP.md SPK-DS-54.
// @verifies docs/BACKLOG.md#SPK-188 · docs/DAT.md §76.2 (aucun geste, un seul bouton : relire), §76.3 (la
//           synthèse = l'API), §76.3 bis (la charge de la semaine : 672 colonnes d'un pixel, survol lu),
//           §76.4 (un lien par ligne vers la bonne facette du bon Spark) · CLAUDE.md §16 (depuis l'accueil, à
//           la souris et au clavier ; jamais par une adresse saisie)
test('les onglets SLA et Santé de la Forge montrent tout ce qui surveille les Sparks, et mènent à la bonne facette', async () => {
  await parcours('surveillance-forge', async () => {
    await accueil();
    await page.click('nav a[href="#/forge"]');
    const onglet = page.locator('.onglet[href="#/forge/sla"]');
    await onglet.waitFor();
    assert.equal(await onglet.innerText(), 'SLA');
    assert.equal(await page.locator('.onglet[href="#/forge/sante"]').innerText(), 'Santé');

    // --- SLA : la synthèse et le tableau sont ceux de l'API, du plus préoccupant au plus sain ------------
    await onglet.click();
    await page.waitForSelector('#titre-sla-forge');
    await page.waitForSelector('[data-sla-ligne]');
    const sla = (await pile.lireSparkd('/v1/forge/sla')).corps;
    assert.equal(sla.summary.configured, sla.summary.active + sla.summary.failing + sla.summary.suspended);
    // « orphelin », le SLA en échec du seed, est SUPPRIMÉ par un parcours antérieur de la campagne (suppression-orphelin) :
    // seuls l'actif et le suspendu restent garantis ici. Le seed lui-même est éprouvé par `test_seed.py`.
    assert.ok(sla.summary.suspended >= 1 && sla.summary.active >= 1, 'le seed montre un SLA suspendu et un actif');
    const lignes = await page.locator('[data-sla-ligne]').evaluateAll((l) => l.map((e) => e.dataset.slaLigne));
    assert.deepEqual(lignes, sla.sparks.map((s) => s.spark), 'l\u2019ordre de l\u2019écran est celui de l\u2019API');
    if (sla.summary.failing >= 1) assert.equal(sla.sparks[0].state, 'failing', 'le plus préoccupant vient en tête');
    const synthese = await page.locator('.synthese').innerText();
    assert.match(synthese, new RegExp(`SLA programmés\\s*${sla.summary.configured}`));
    assert.match(synthese, new RegExp(`En échec\\s*${sla.summary.failing}`));
    assert.equal(await page.locator('.synthese__item dt .badge').count(), 3, 'trois états : la pastille EST le terme');
    assert.equal(await page.locator('.onglet[aria-current="page"]').innerText(), 'SLA');
    assert.equal(await page.locator('.principal button:not([data-surveillance-relire])').count(), 0,
      'un seul bouton sur l\u2019index : Relire — aucun geste');

    // --- la charge de la semaine : 672 colonnes d'UN pixel, et un survol qui se lit -----------------------
    const graphe = page.locator('svg[data-charge-semaine]');
    await graphe.waitFor();
    const cadre = await graphe.boundingBox();
    assert.equal(cadre.width, 672, 'une colonne par tranche, un pixel par colonne : le graphe ne s\u2019étire pas');
    assert.match(await graphe.getAttribute('aria-label'), new RegExp(`pic de ${sla.week.peak} prises?`));
    const chargee = sla.week.busiest[0];
    await page.mouse.move(cadre.x + chargee.index + 0.5, cadre.y + 30);
    const lecture = page.locator('[data-charge-lecture]');
    await page.waitForFunction(() => /UTC · \d+ prises?/.test(document.querySelector('[data-charge-lecture]')?.textContent ?? ''));
    const lu = await lecture.innerText();
    assert.match(lu, /^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \d\d:\d\d – \d\d:\d\d UTC/);
    assert.ok(chargee.sparks.every((nom) => lu.includes(nom)), `le survol nomme ${chargee.sparks.join(', ')} : « ${lu} »`);
    // Une tranche vide se dit, et quitter le graphe rend l'invite.
    const vide = sla.week.slots.findIndex((n) => n === 0);
    await page.mouse.move(cadre.x + vide + 0.5, cadre.y + 30);
    await page.waitForFunction(() => /aucune prise/.test(document.querySelector('[data-charge-lecture]')?.textContent ?? ''));
    await page.mouse.move(cadre.x + cadre.width + 40, cadre.y + 200);
    await page.waitForFunction(() => /Survolez le graphe/.test(document.querySelector('[data-charge-lecture]')?.textContent ?? ''));
    // L'équivalent textuel : les tranches les plus chargées, nommées.
    const liste = await page.locator('.graphe-defilant ~ ol.liste-simple').innerText();
    assert.ok(sla.week.busiest[0].sparks.every((nom) => liste.includes(nom)));
    await capturer('spk188-sla-forge', { hauteur: 1500 });
    await capturer('spk188-sla-forge-mobile', { largeur: 390, hauteur: 2600 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true,
      'la page ne défile pas horizontalement à 390 px : le graphe défile dans son conteneur');
    await page.setViewportSize({ width: 1440, height: 1300 });

    // --- le lien d'une ligne, au CLAVIER : il ouvre le Spark sur sa facette Instantanés ----------------------
    const premier = sla.sparks[0].spark;
    await page.focus(`[data-lien-sla="${premier}"]`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.onglet[href$="/instantanes"][aria-current="page"]', { timeout: 10000 });
    assert.match(page.url(), new RegExp(`#/sparks/${premier}/instantanes$`));
    await page.waitForSelector('section[aria-labelledby="titre-sla"]');
    assert.equal(await page.locator('.entete-entite h1').innerText(), premier);
    // Retour : l'index est relu et retrouve sa place.
    await page.goBack();
    await page.waitForSelector('#titre-sla-forge');
    await page.waitForSelector('[data-sla-ligne]');

    // --- Relire, au clavier : le focus revient au bouton, et rien n'est journalisé ---------------------------
    const avant = await pile.lireSparkd('/v1/audit');
    await page.focus('[data-surveillance-relire="sla"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-sla-ligne]');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.surveillanceRelire), 'sla');
    assert.match(await page.locator('.relecture .note').innerText(), /Lu à \d\d:\d\d/);
    assert.deepEqual((await pile.lireSparkd('/v1/audit')).corps, avant.corps, 'une lecture ne journalise rien');

    // --- Santé : mêmes règles, un lien par sonde vers l'onglet Santé du Spark, à la SOURIS --------------------
    await page.click('.onglet[href="#/forge/sante"]');
    await page.waitForSelector('#titre-sante-forge');
    await page.waitForSelector('[data-sante-ligne]');
    // Les états changent pendant qu'on lit (le planificateur relève en continu) : on relit l'API ET l'écran ensemble jusqu'à ce
    // qu'ils s'accordent, au lieu de comparer une photo de l'écran à une photo de l'API prises à deux instants.
    let sante;
    let sondes;
    for (let essai = 0; essai < 8; essai += 1) {
      sante = (await pile.lireSparkd('/v1/forge/health')).corps;
      sondes = await page.locator('[data-sante-ligne]').evaluateAll((l) => l.map((e) => e.dataset.santeLigne));
      const attendu = sante.sparks.flatMap((s) => s.checks.map((c) => `${s.spark}:${c.name}`));
      if (JSON.stringify(sondes) === JSON.stringify(attendu)) break;
      await page.click('[data-surveillance-relire]');
      await page.waitForTimeout(800);
    }
    assert.equal(sante.summary.checks,
      sante.summary.down + sante.summary.unstable + sante.summary.unknown
      + sante.summary.stopped + sante.summary.healthy + sante.summary.suspended);
    assert.ok(sante.summary.down >= 1 && sante.summary.unstable >= 1 && sante.summary.healthy >= 1,
      'le seed montre une sonde en panne, une instable et une saine');
    assert.deepEqual(sondes, sante.sparks.flatMap((s) => s.checks.map((c) => `${s.spark}:${c.name}`)));
    assert.equal(sante.sparks[0].worst, 'down', 'le pire état vient en tête');
    const premiereLigne = page.locator('[data-sante-ligne]').first();
    assert.match(await premiereLigne.innerText(), /En panne/);
    assert.ok(await premiereLigne.locator('svg.frise').count() >= 1, 'la frise et son équivalent textuel');
    assert.equal(await page.locator('.principal button:not([data-surveillance-relire])').count(), 0);
    assert.doesNotMatch(await page.locator('.principal').innerText(), /exit 2|https:\/\//,
      'ni la commande d\u2019un script ni l\u2019adresse d\u2019une sonde ne sortent de l\u2019index');
    await capturer('spk188-sante-forge', { hauteur: 1500 });
    await capturer('spk188-sante-forge-mobile', { largeur: 390, hauteur: 2600 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.setViewportSize({ width: 1440, height: 1300 });

    const cle = sondes[0];
    const [spark, sonde] = cle.split(':');
    await page.click(`[data-lien-sante="${cle}"]`);
    await page.waitForSelector('.onglet[href$="/sante"][aria-current="page"]', { timeout: 10000 });
    assert.match(page.url(), new RegExp(`#/sparks/${spark}/sante$`));
    await page.waitForSelector(`[data-sante-sonde="${sonde}"]`);
    assert.match(await page.locator(`[data-sante-sonde="${sonde}"]`).innerText(), /En panne/);
  });
});

// SPK-190 · docs/DAT.md §77 · docs/DESIGN_SYSTEM_APP.md SPK-DS-56.
// @verifies docs/BACKLOG.md#SPK-190 · docs/DAT.md §77.3 (celles qui manquent, par leur nom, sans jamais modifier une
//           existante), §77.4 (GET dit, POST pose ; un Spark protégé refuse), §77.5 (le bouton nomme son effet, les
//           commandes exactes se lisent avant le clic, la phrase est relue du serveur) · CLAUDE.md §16 (depuis
//           l'accueil, à la souris et au clavier) · §10 (le refus d'un Spark protégé, par requête directe ET à l'écran)
test('« Ajouter les sondes standards » pose celles qui manquent par leur nom, dit d’avance ce qu’elle pose, et ne touche pas une existante', async () => {
  await parcours('sondes-standard', async () => {
    // Un propriétaire a DÉJÀ réglé « disque » à sa façon : le bouton ne doit pas y toucher.
    const perso = await pile.ecrireSparkd('/v1/sparks/site-vitrine/health/disque', {
      kind: 'script', target: 'test "$(df --output=pcent / | tail -1 | tr -dc 0-9)" -lt 95', expected: 0,
      schedule: '*/30 * * * *', threshold: 7 }, 'PUT');
    assert.equal(perso.status, 200);

    await ouvrir('site-vitrine', 'sante');
    const facette = page.locator('section[aria-labelledby="titre-sante"]');
    await facette.waitFor({ timeout: 10000 });
    const bouton = page.locator('[data-sante-standard]');
    // Le compte NOMME l'effet : trois manquent (disque est déjà là), et c'est écrit avant le clic.
    assert.equal((await bouton.innerText()).trim(), 'Ajouter les sondes standards (3)');
    assert.equal(await page.locator('.principal [data-ouvre="sante"]').count(), 1, 'à côté d’« Ajouter une sonde »');

    // Les commandes EXACTES se lisent avant le clic, au clavier : le repli est un `details` natif.
    await page.focus('details.repli summary');
    await page.keyboard.press('Enter');
    const repli = page.locator('details.repli');
    assert.equal(await repli.evaluate((d) => d.open), true);
    const texte = await repli.innerText();
    assert.match(texte, /memoire/); assert.match(texte, /cpu/); assert.match(texte, /docker/);
    assert.doesNotMatch(texte, /disque/, 'disque est déjà posée : elle n’est pas proposée');
    assert.match(texte, /MemAvailable/); assert.match(texte, /usage_usec/);
    assert.match(texte, /docker ps -q >\/dev\/null && test -z "\$\(docker ps -q --filter status=restarting\)"/);
    await capturer('spk190-sante-standard-avant', { hauteur: 1500 });
    await capturer('spk190-sante-standard-avant-mobile', { largeur: 390, hauteur: 2600 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true,
      'les commandes se replient, la page ne défile pas horizontalement à 390 px');
    await page.setViewportSize({ width: 1440, height: 1300 });

    // GET n'a rien écrit : seule « disque » existe.
    assert.deepEqual((await pile.lireSparkd('/v1/sparks/site-vitrine/health')).corps.checks.map((c) => c.name), ['disque']);

    // Le geste, au CLAVIER.
    await page.focus('[data-sante-standard]');
    await page.keyboard.press('Enter');
    const phrase = page.locator('[data-sante-standard-resultat]');
    await phrase.waitFor({ timeout: 10000 });
    assert.match(await phrase.innerText(), /3 sondes standards ajoutées : memoire, cpu, docker\. Déjà posées, laissées telles quelles : disque\./);
    // La phrase est relue du serveur ; le bouton a disparu, le focus est passé à la phrase (§14.3).
    assert.equal(await page.locator('[data-sante-standard]').count(), 0);
    // Le focus passe à la phrase APRÈS la relecture du serveur : on l'attend, on ne le suppose pas (vu rouge en campagne).
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-sante-standard-resultat'), null, { timeout: 10000 });
    assert.match(await facette.innerText(), /Les sondes standards sont toutes posées\./);
    for (const nom of ['disque', 'memoire', 'cpu', 'docker']) {
      assert.equal(await page.locator(`[data-sante-sonde="${nom}"]`).count(), 1, nom);
    }
    // « disque » n'a pas été touchée.
    const serveur = (await pile.lireSparkd('/v1/sparks/site-vitrine/health')).corps.checks;
    const disque = serveur.find((c) => c.name === 'disque');
    assert.equal(disque.threshold, 7); assert.equal(disque.schedule, '*/30 * * * *');
    assert.equal(serveur.length, 4);
    await capturer('spk190-sante-standard-apres', { hauteur: 1700 });

    // Idempotent par l'API : un second geste n'ajoute rien.
    const encore = await pile.ecrireSparkd('/v1/sparks/site-vitrine/health/standard');
    assert.equal(encore.status, 200);
    assert.deepEqual(encore.corps.added, []);
    assert.equal(encore.corps.checks.length, 4);

    // Un Spark SANS Docker : la sonde docker est DITE indisponible, avec sa raison, et le compte le reflète.
    await ouvrir('busybox-demo', 'sante');
    await page.locator('section[aria-labelledby="titre-sante"]').waitFor({ timeout: 10000 });
    assert.equal((await page.locator('[data-sante-standard]').innerText()).trim(), 'Ajouter les sondes standards (3)');
    assert.match(await page.locator('.principal').innerText(), /docker\s*:\s*Docker n['’]est pas activé sur ce Spark\./);
    await capturer('spk190-sante-standard-sans-docker', { hauteur: 1500 });
  });
});

test('un Spark protégé refuse les sondes standards : par requête directe ET à l’écran, sans rien poser', async () => {
  await parcours('sondes-standard-protege', async () => {
    const protegerReponse = await pile.ecrireSparkd('/v1/sparks/postgres-dedie/protection', { password: 'secret-e2e' });
    assert.equal(protegerReponse.status, 200);
    // La requête DIRECTE, avec le vrai état de protection : refusée côté serveur.
    const direct = await pile.ecrireSparkd('/v1/sparks/postgres-dedie/health/standard');
    assert.equal(direct.status, 423);
    assert.equal(direct.corps.detail.error, 'spark_protected');
    assert.equal((await pile.lireSparkd('/v1/sparks/postgres-dedie/health')).corps.checks.length, 0);

    // À l'écran, parcours canonique : le bouton existe (la fonction existe, §14.9), le serveur refuse, le motif se lit.
    await ouvrir('postgres-dedie', 'sante');
    await page.locator('[data-sante-standard]').waitFor({ timeout: 10000 });
    await page.click('[data-sante-standard]');
    await page.waitForSelector('.principal [role="alert"]', { timeout: 10000 });
    assert.match(await page.locator('.principal [role="alert"]').first().innerText(), /protég|protection/i);
    assert.equal((await pile.lireSparkd('/v1/sparks/postgres-dedie/health')).corps.checks.length, 0, 'rien n’a été posé');
    await capturer('spk190-sante-standard-refus', { hauteur: 1500 });
  });
});

/** Un port libre sur la boucle locale : demandé au système, jamais deviné. */
async function portLibre() {
  const serveur = createServer();
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  const { port } = serveur.address();
  await new Promise((ok) => serveur.close(ok));
  return port;
}

/** Lit (sans rien écrire) que chaque Spark à instantanés est couvert par une génération validée : la finalisation les a demandées (§67.7). */
async function attendreSauvegardesAJour() {
  const limite = Date.now() + 90_000;
  for (;;) {
    const noms = (await pile.lireSparkd('/v1/sparks')).corps.sparks.map((s) => s.name);
    let enRetard = 0;
    for (const nom of noms) {
      const c = (await pile.lireSparkd(`/v1/sparks/${encodeURIComponent(nom)}/backup`)).corps?.coverage;
      if (c && c.snapshots.length > 0 && c.late_snapshots > 0) enRetard += 1;
    }
    if (enRetard === 0) return;
    assert.ok(Date.now() < limite, `${enRetard} Spark(s) ne sont pas encore couverts : la finalisation ne les a pas sauvegardés`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Sparks → crm-production → Instantanés, PAR LES LIENS, jusqu'à ce que la coche globale du Spark soit lue. */
async function ouvrirInstantanesDeCrm() {
  await page.click('nav a[href="#/sparks"]');
  await page.waitForSelector('tbody a', { timeout: 20000 });
  await page.click('tbody a:has-text("crm-production")');
  await page.waitForSelector('.entete-entite', { timeout: 10000 });
  await page.click('.onglet[href$="/instantanes"]');
  await page.waitForSelector('.onglet[href$="/instantanes"][aria-current="page"]', { timeout: 10000 });
  await page.waitForSelector('[data-sauvegarde-globale]', { timeout: 20000 });
}

/** Prend un instantané par la modale de l'onglet — le geste de l'exploitant. */
async function prendreUnInstantane(nom) {
  await page.click('[data-ouvre="snapshot"]');
  await page.waitForSelector('#instantane-nom', { timeout: 10000 });
  await page.fill('#instantane-nom', nom);
  await page.click('dialog.modale[open] [data-engage="snapshot"]');
  await page.waitForSelector('dialog.modale[open]', { state: 'detached', timeout: 20000 });
}

test('la sauvegarde externe : de l’état vide à une destination finalisée, contre un vrai S3, depuis l’accueil', async () => {
  // @verifies docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (la récupération : les trois portes — le message de sortie d'une destruction, le bandeau, le bouton de chaque
  //           Spark —, une modale qui enchaîne contrôles, déroulé, rapport ; un instantané choisi et ce qu'il laisse sur le S3 ; une AUTRE Forge, sa clé retapée, refusée avant
  //           de lire quoi que ce soit, gardée sur coche avec le mot de passe ; le S3 intact ; les refus par requête directe), §67.10 (la section Clé : les clés de lecture) ·
  //           docs/DESIGN_SYSTEM_APP.md SPK-DS-59 · CLAUDE.md §10, §16
  // @verifies docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (les cinq sections ; le bandeau « N Sparks sauvegardés ne sont pas sur cette Forge » ; le plafond de débit ;
  //           « Vérifier » et « Vérifier en profondeur » ; la purge : la confirmation nomme ce qui disparaît, la frappe du nom, le mot de passe, les refus par requête
  //           directe) · docs/DESIGN_SYSTEM_APP.md SPK-DS-58 · CLAUDE.md §10
  // @verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (la marque de chaque instantané : en panne, planifié, en cours — un S3 réellement gelé —,
  //           sauvegardé ; « Vérifier » et son écart ; le geste n'est pas par instantané ; le focus revient à la marque) ·
  //           docs/DESIGN_SYSTEM_APP.md SPK-DS-57 · docs/DESIGN_SYSTEM.md §1.5 (la couleur ne porte pas seule), §14.3
  //           · §67.8 (détruire : la confirmation liste chaque instantané avec sa marque ; « Prendre un dernier instantané et le sauvegarder » est
  //           un geste séparé, qui ne détruit rien ; détruire quand même reste possible ; le message de sortie nomme la dernière sauvegarde)
  // @verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.9 (la destination dégradée se dit, avec sa cause et depuis quand ; le S3 coupé puis relancé)
  // @verifies docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (configurer, vérifier, le mot de passe de garde à chaque
  //           geste), §67.4 (la clé montrée une fois, retapée, réaffichée), §67.10 (l'état vide et la modale
  //           « saisie → rapport → clé ») · docs/DESIGN_SYSTEM_APP.md SPK-DS-56 · CLAUDE.md §10, §16
  //
  // Un vrai MinIO sur la boucle locale (docs/DAT.md §67.13) : ce que la batterie V1–V12 dit d'un refus est ce que
  // le S3 en dit. Ses identifiants sont JETABLES et ne valent que sur ce poste.
  const nom = 'spk161-e2e-minio';
  const port = await portLibre();
  const url = `http://127.0.0.1:${port}`;
  retirerConteneurs(nom);
  // SANS `--rm` : ce parcours COUPE puis RELANCE le S3 (étape 11 ter) — un conteneur retiré à l'arrêt ne reviendrait pas.
  const lance = docker('run', '-d', '--name', nom, '--memory', '768m', '-p', `127.0.0.1:${port}:9000`,
    '-e', `MINIO_ROOT_USER=${ADMIN_MINIO.utilisateur}`, '-e', `MINIO_ROOT_PASSWORD=${ADMIN_MINIO.motDePasse}`,
    IMAGE_MINIO, 'server', '/data');
  assert.equal(lance.status, 0, `MinIO n'a pas démarré : ${lance.stderr}`);
  try {
    assert.ok(minioVivant(port), 'MinIO doit démarrer');
    jouerMc(port, 'mc mb --ignore-existing l/archives-e2e >/dev/null');

    await parcours('sauvegarde-externe', async () => {
      const MOT = 'mot-de-garde-e2e';
      const cleSecrete = ADMIN_MINIO.motDePasse;
      const modale = page.locator('dialog#sauvegarde');
      const engager = page.locator('dialog#sauvegarde button[data-engage="sauvegarde"]');
      const focusId = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.dataset?.sauvegardeOuvre || '');

      // --- 1. Depuis l'accueil : la Forge, son onglet, l'état VIDE qui nomme ce qui manque ---
      await accueil();
      await page.click('nav a[href="#/forge"]');
      await page.click('.onglets a[href="#/forge/sauvegarde"]');
      // La commande n'existe qu'une fois la vue CHARGÉE : le titre, lui, est déjà là pendant le chargement.
      await page.waitForSelector('[data-sauvegarde-ouvre="configurer"]', { timeout: 20000 });
      assert.match(await page.textContent('body'), /Aucune destination de sauvegarde n’est configurée/);
      assert.equal(await page.locator('[data-sauvegarde-ouvre="verifier"], [data-sauvegarde-desactiver]').count(), 0,
        'sans destination, rien d’autre que de la configurer');
      await capturer('spk161-sauvegarde-vide', { hauteur: 700 });

      // --- 2. La modale : focus entrant dans le premier champ, un seul point d'engagement ---
      await page.click('[data-sauvegarde-ouvre="configurer"]');
      await modale.waitFor({ timeout: 10000 });
      assert.equal(await focusId(), 'sauv-url', 'le focus entre dans le premier champ modifiable (§6.27)');
      assert.match(await page.locator('dialog#sauvegarde h2').innerText(), /Destination de la sauvegarde externe/);

      // --- 3. Une clé secrète fausse : le S3 refuse, la modale DIT pourquoi, la saisie reste, rien n'est gardé ---
      await page.fill('#sauv-url', url);
      await page.fill('#sauv-region', 'us-east-1');
      await page.fill('#sauv-bucket', 'archives-e2e');
      await page.selectOption('#sauv-adressage', 'path');
      await page.fill('#sauv-acces', ADMIN_MINIO.utilisateur);
      await page.fill('#sauv-secret', 'mauvaise-cle-secrete');
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .refus[role="alert"]', { timeout: 30000 });
      const refus = await page.locator('dialog#sauvegarde').innerText();
      assert.match(refus, /ne passe pas la vérification \(signature\)/);
      assert.match(refus, /V4/);
      assert.match(refus, /La clé secrète ne correspond pas/);
      assert.equal(await page.inputValue('#sauv-bucket'), 'archives-e2e', 'un refus n’efface pas la saisie (§6.27)');
      assert.equal(await page.inputValue('#sauv-secret'), '', 'la clé secrète tapée ne revient jamais dans la page');
      assert.equal(await page.inputValue('#sauv-mot'), '', 'le mot de passe non plus');
      assert.ok(!(await page.content()).includes('mauvaise-cle-secrete'));
      await capturer('spk161-sauvegarde-refus', { hauteur: 1300 });
      // Rien n'a été enregistré, et le garde n'est pas armé par une configuration refusée.
      const refusee = (await pile.lireSparkd('/v1/backup/target')).corps;
      assert.equal(refusee.state, 'non_configuree');
      assert.equal(refusee.guard_set, false);

      // --- 4. La bonne clé secrète : le rapport passe, la CLÉ se montre — une fois, en lecture seule ---
      await page.fill('#sauv-secret', cleSecrete);
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await page.waitForSelector('#sauv-cle', { timeout: 60000 });
      const cle = await page.inputValue('#sauv-cle');
      assert.match(cle, /^([A-Z2-7]{4}-){13}[A-Z2-7]{4}$/, 'quatorze groupes de quatre caractères');
      assert.equal(await page.locator('#sauv-cle').getAttribute('readonly'), '', 'la clé affichée se copie, elle ne se modifie pas');
      assert.match(await page.locator('dialog#sauvegarde').innerText(), /qu’une fois ici/);
      assert.ok(!(await page.content()).includes(cleSecrete), 'la clé secrète du S3 n’est nulle part dans la page');
      await capturer('spk161-sauvegarde-cle', { hauteur: 1000 });
      const apres = (await pile.lireSparkd('/v1/backup/target')).corps;
      assert.equal(apres.state, 'a_finaliser', 'tant que la clé n’est pas retapée, aucune sauvegarde ne part');
      assert.equal(apres.guard_set, true);
      assert.ok(!JSON.stringify(apres).includes(cle.replaceAll('-', '')), 'l’API ne rend jamais la clé en lecture');

      // --- 5. Une autre clé, retapée : refusée, la modale reste, la saisie aussi, sans citer ce qui a été tapé ---
      const autre = cle.slice(0, -1) + (cle.endsWith('A') ? 'B' : 'A');
      await page.fill('#sauv-retape', autre);
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .refus[role="alert"]', { timeout: 15000 });
      assert.ok(!(await page.locator('dialog#sauvegarde .refus').innerText()).includes(autre));
      assert.equal(await page.inputValue('#sauv-retape'), autre, 'la saisie reste');

      // --- 6. La bonne clé, retapée en minuscules et sans tirets : la destination est finalisée ---
      await page.fill('#sauv-retape', cle.toLowerCase().replaceAll('-', ' '));
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 15000 });
      await page.waitForSelector('text=Saine', { timeout: 15000 });
      const saine = (await pile.lireSparkd('/v1/backup/target')).corps;
      assert.equal(saine.state, 'saine');
      assert.equal(saine.key.confirmed, true);
      assert.match(await page.locator('.principal, body').first().innerText(), /Confirmée/);
      await capturer('spk161-sauvegarde-saine', { hauteur: 1500 });
      await capturer('spk161-sauvegarde-saine-mobile', { largeur: 390, hauteur: 1800 });
      // §8.1 : la page ne défile jamais horizontalement, à 390 px non plus — le détail d'une vérification
      // (ce qui compte) ne sort pas de l'écran derrière un défilement que rien ne signale.
      await page.setViewportSize({ width: 390, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'aucun débordement horizontal à 390 px');
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('.rapport-liste p')]
        .every((p) => p.getBoundingClientRect().right <= window.innerWidth + 1)),
      'le détail de chaque vérification reste dans l’écran');
      await page.setViewportSize({ width: 1440, height: 1300 });

      // --- 6 bis. « Modifier la destination » : réglages préremplis, clé secrète laissée vide, clé et confirmation gardées ---
      await page.click('[data-sauvegarde-ouvre="configurer"]');
      await modale.waitFor({ timeout: 10000 });
      assert.equal(await page.inputValue('#sauv-bucket'), 'archives-e2e', 'les réglages sont préremplis');
      assert.equal(await page.getAttribute('#sauv-secret', 'placeholder'), 'inchangée');
      assert.equal(await page.inputValue('#sauv-acces'), '', 'l’identifiant ne s’affiche que masqué : il se ressaisit');
      await page.fill('#sauv-prefixe', 'forge-e2e');
      await page.fill('#sauv-acces', ADMIN_MINIO.utilisateur);
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 60000 });
      await page.waitForSelector('text=forge-e2e', { timeout: 15000 });
      const modifiee = (await pile.lireSparkd('/v1/backup/target')).corps;
      assert.equal(modifiee.state, 'saine', 'la clé et sa confirmation sont conservées : pas de nouvelle clé à retaper');
      assert.equal(modifiee.prefix, 'forge-e2e');
      assert.equal(modifiee.key.confirmed, true);

      // --- 7. « Afficher la clé » : Échap ferme et le focus REVIENT à sa commande ---
      await page.click('[data-sauvegarde-ouvre="reveler"]');
      await modale.waitFor({ timeout: 10000 });
      await page.keyboard.press('Escape');
      await modale.waitFor({ state: 'detached', timeout: 10000 });
      assert.equal(await focusId(), 'reveler', 'le focus revient à la commande qui a ouvert la modale (§6.27, §14.3)');

      // --- 8. Un mauvais mot de passe ne montre rien ; le bon montre LA MÊME clé, et il n'y a plus rien à engager ---
      await page.click('[data-sauvegarde-ouvre="reveler"]');
      await page.fill('#sauv-mot', 'mauvais-mot-de-passe');
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .refus[role="alert"]', { timeout: 15000 });
      assert.match(await page.locator('dialog#sauvegarde .refus').innerText(), /Mot de passe refusé/);
      assert.equal(await page.locator('#sauv-cle').count(), 0, 'un refus ne montre rien');
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await page.waitForSelector('#sauv-cle', { timeout: 15000 });
      assert.equal(await page.inputValue('#sauv-cle'), cle, 'la clé réaffichée est celle de la génération');
      assert.equal(await engager.count(), 0, 'la clé est affichée : il ne reste que « Fermer »');
      await page.click('dialog#sauvegarde [data-annule-modale]');
      await modale.waitFor({ state: 'detached', timeout: 10000 });

      // --- 9. « Vérifier maintenant », AU CLAVIER : focus, Entrée, saisie, Entrée ---
      const avantVerif = (await pile.lireSparkd('/v1/backup/target')).corps.last_check_at;
      await page.locator('[data-sauvegarde-ouvre="verifier"]').focus();
      await page.keyboard.press('Enter');
      await modale.waitFor({ timeout: 10000 });
      assert.equal(await focusId(), 'sauv-mot', 'le premier champ modifiable reçoit le focus');
      await page.keyboard.type(MOT);
      await page.keyboard.press('Enter');
      await modale.waitFor({ state: 'detached', timeout: 60000 });
      const apresVerif = (await pile.lireSparkd('/v1/backup/target')).corps;
      assert.ok(apresVerif.last_check_at >= avantVerif && apresVerif.report.verdicts.length === 12,
        'la batterie entière a été rejouée, et l’écran montre l’état RELU');
      assert.match(await page.locator('.rapport-liste').first().innerText(), /V8[\s\S]*Envoi par parts/);

      // --- 10. Refus par REQUÊTE DIRECTE (CLAUDE.md §10) : aucune écriture sans le mot de passe ---
      for (const [chemin, corps, methode] of [
        ['/v1/backup/target/disable', {}, 'POST'], ['/v1/backup/target/key/reveal', {}, 'POST'],
        ['/v1/backup/target/verify', { password: 'mauvais' }, 'POST'],
        ['/v1/backup/target', { endpoint_url: url, region: 'us-east-1', bucket: 'archives-e2e',
          access_key_id: ADMIN_MINIO.utilisateur, secret_access_key: cleSecrete }, 'PUT']]) {
        const r = await pile.ecrireSparkd(chemin, corps, methode);
        assert.equal(r.status, 403, `${methode} ${chemin} sans le bon mot de passe`);
        assert.equal(r.corps.detail.error, 'backup_password');
      }
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.state, 'saine', 'aucun refus n’a rien changé');

      // --- 11. Désactiver : une confirmation DANS LE FLUX, puis le geste gardé ; réactiver revérifie ---
      await page.click('[data-sauvegarde-desactiver]');
      await page.waitForSelector('[role="group"][aria-label="Confirmer la désactivation"]', { timeout: 10000 });
      assert.match(await page.locator('[role="group"][aria-label="Confirmer la désactivation"]').innerText(), /Plus aucune génération ne partira/);
      assert.equal(await modale.count(), 0, 'une confirmation n’est pas une seconde surface (§6.22)');
      await page.click('[data-sauvegarde-ouvre="desactiver"]');
      await modale.waitFor({ timeout: 10000 });
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 15000 });
      await page.waitForSelector('text=Désactivée', { timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.state, 'desactivee');
      assert.equal(await page.locator('[data-sauvegarde-ouvre="verifier"]').count(), 0, 'plus de vérification : la sonde est coupée');
      await capturer('spk161-sauvegarde-desactivee', { hauteur: 1300 });
      await page.click('[data-sauvegarde-ouvre="reactiver"]');
      await modale.waitFor({ timeout: 10000 });
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 60000 });
      await page.waitForSelector('text=Saine', { timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.state, 'saine', 'revérifiée avant d’être déclarée saine');

      // --- 11 ter. Le S3 est COUPÉ : la destination se dit dégradée — sa cause, depuis quand —, puis se rétablit ---
      // Les générations que la finalisation a demandées (§67.7) sont produites AVANT la coupure : on le constate (lecture seule),
      // sans quoi la panne tomberait sur une génération en route et le parcours dépendrait de la course.
      await attendreSauvegardesAJour();
      docker('stop', nom);
      await page.click('[data-sauvegarde-ouvre="verifier"]');
      await modale.waitFor({ timeout: 10000 });
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 90000 });
      await page.waitForSelector('text=Dégradée', { timeout: 15000 });
      const degradee = await page.locator('body').innerText();
      assert.match(degradee, /La destination ne répond plus comme attendu/);
      assert.match(degradee, /Depuis 2026-/);
      assert.match(degradee, /V2\s+Joignabilité\s+Échec\s+connexion/, 'la cause TYPÉE de la panne se lit dans le rapport');
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.state, 'degradee');
      assert.ok(await page.locator('.avertissement[role="status"]').count() >= 1, 'un avertissement de coquille, jamais role=alert');
      await capturer('spk163-sauvegarde-degradee', { hauteur: 1500 });

      // --- 11 quater. SPK-164 · docs/DAT.md §67.8 : pendant la panne, les instantanés d'un Spark DISENT leur sauvegarde ---
      // Depuis la liste, comme un exploitant : Sparks → crm-production → Instantanés. Aucune adresse n'est tapée.
      await ouvrirInstantanesDeCrm();
      assert.match(await page.locator('[data-sauvegarde-globale]').innerText(), /Sauvegarde externe[\s\S]*À jour/,
        'tout ce qui existait avant la panne est couvert : la coche globale le dit');
      assert.match(await page.locator('[data-sauvegarde-globale]').innerText(), /Destination dégradée : connexion/);
      // Une marque par instantané : ceux que le registre porte à cet instant (les parcours précédents en ont supprimé).
      const nbMarques = await page.locator('[data-sauvegarde-marque]').count();
      const attendus = (await pile.lireSparkd('/v1/sparks/crm-production/snapshots')).corps.snapshots.length;
      assert.ok(attendus >= 1 && nbMarques === attendus, `une marque par instantané (${attendus} au registre), pas ${nbMarques}`);
      assert.equal(await page.locator('.marque-sauvegarde--success').count(), nbMarques, 'tous sauvegardés avant la panne');
      assert.ok((await page.locator('.marque-sauvegarde--success').first().innerText()).includes('Sauvegardé'),
        'la marque dit son état en TEXTE, pas par la seule couleur (§1.5)');
      // Un instantané pris PENDANT la panne : la destination dégradée l'accepte, et la croix dit pourquoi elle n'est pas verte.
      await prendreUnInstantane('pendant-la-panne');
      const panne = page.locator('[data-sauvegarde-marque="pendant-la-panne"]');
      await panne.waitFor({ timeout: 20000 });
      assert.match(await panne.innerText(), /Destination en panne/);
      assert.ok(await panne.evaluate((el) => el.classList.contains('marque-sauvegarde--danger')));
      assert.equal(await panne.getAttribute('aria-expanded'), 'false');
      await panne.click();
      const detailPanne = page.locator('.sauvegarde-detail');
      await detailPanne.waitFor({ timeout: 10000 });
      assert.match(await detailPanne.innerText(), /Destination dégradée : connexion/);
      assert.equal(await panne.getAttribute('aria-expanded'), 'true');
      await capturer('spk164-instantane-destination-en-panne', { hauteur: 1300 });
      // Le lien du détail MÈNE à la destination : c'est par lui que le parcours retourne sur la Forge pour la rétablir.
      await page.click('.sauvegarde-detail a[href="#/forge/sauvegarde"]');
      await page.waitForSelector('[data-sauvegarde-ouvre="verifier"]', { timeout: 20000 });

      docker('start', nom);
      assert.ok(minioVivant(port, 60), 'MinIO doit revenir');
      await page.click('[data-sauvegarde-ouvre="verifier"]');
      await modale.waitFor({ timeout: 10000 });
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 60000 });
      await page.waitForSelector('text=Saine', { timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.state, 'saine', 'rétablie : l\'écran montre l\'état RELU');
      assert.equal(await page.locator('text=La destination ne répond plus comme attendu').count(), 0, 'l\'avertissement s\'efface avec sa cause');

      // --- 11 quinquies. La destination est rétablie : l'instantané pris pendant la panne attend sa sauvegarde, puis l'obtient ---
      await ouvrirInstantanesDeCrm();
      const attente = page.locator('[data-sauvegarde-marque="pendant-la-panne"]');
      await attente.waitFor({ timeout: 20000 });
      assert.match(await attente.innerText(), /Non sauvegardé/, 'rétablie : la croix n\'est plus « destination en panne »');
      assert.match(await page.locator('[data-sauvegarde-globale]').innerText(), /En retard : 1 instantané non sauvegardé/);
      // Au clavier : Entrée ouvre le détail, « Fermer » le ferme et le focus REVIENT à la marque (§14.3).
      await attente.focus();
      await page.keyboard.press('Enter');
      await page.locator('.sauvegarde-detail').waitFor({ timeout: 10000 });
      assert.match(await page.locator('.sauvegarde-detail').innerText(), /Planifié\.[\s\S]*La sauvegarde part vers/);
      assert.match(await page.locator('.sauvegarde-detail').innerText(), /Spark entier[\s\S]*pas celui-ci seul/,
        'le geste n\'est pas par instantané, et l\'écran le dit');
      await capturer('spk164-instantane-planifie', { hauteur: 1300 });
      await page.locator('[data-sauvegarde-ferme]').focus();
      await page.keyboard.press('Enter');
      await page.locator('.sauvegarde-detail').waitFor({ state: 'detached', timeout: 10000 });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.sauvegardeMarque), 'pendant-la-panne',
        'le focus revient à la marque qui a ouvert le détail');

      // « Sauvegarder maintenant » alors que le S3 est GELÉ (`docker pause`) : la génération part, et la marque dit « en cours » —
      // un état RÉEL (le fil attend le S3, que son délai de lecture borne à 30 s), pas un état simulé.
      docker('pause', nom);
      try {
        await attente.click();
        await page.click('[data-sauvegarde-maintenant]');
        await page.waitForSelector('.sauvegarde-detail__issue--success', { timeout: 10000 });
        assert.match(await page.locator('.sauvegarde-detail__issue').innerText(), /Sauvegarde demandée/);
        await page.waitForFunction(() => /Sauvegarde en cours/.test(
          document.querySelector('[data-sauvegarde-marque="pendant-la-panne"]')?.textContent ?? ''), null, { timeout: 25000 });
        const enCours = page.locator('[data-sauvegarde-marque="pendant-la-panne"]');
        assert.ok(await enCours.evaluate((el) => el.classList.contains('marque-sauvegarde--neutral')), 'ni verte ni rouge : un état en train de se faire');
        if (await page.locator('.sauvegarde-detail').count() === 0) await enCours.click();
        await page.locator('.sauvegarde-detail').waitFor({ timeout: 10000 });
        assert.match(await page.locator('.sauvegarde-detail').innerText(), /Sauvegarde en cours — étape : /);
        assert.doesNotMatch(await page.locator('.sauvegarde-detail').innerText(), /%/, 'jamais un pourcentage');
        assert.equal((await pile.lireSparkd('/v1/sparks/crm-production/backup')).corps.coverage.current.state, 'en_cours',
          'le service dit la même chose que l\'écran');
        await capturer('spk164-instantane-en-cours', { hauteur: 1300 });
      } finally {
        docker('unpause', nom);
      }
      assert.ok(minioVivant(port, 60), 'MinIO doit reprendre');
      // La génération aboutit : la marque devient verte QUAND le service le dit — l'écran se relit tout seul, sans rechargement.
      await page.waitForFunction(() => /Sauvegardé/.test(
        document.querySelector('[data-sauvegarde-marque="pendant-la-panne"]')?.textContent ?? ''), null, { timeout: 60000 });
      assert.match(await page.locator('[data-sauvegarde-globale]').innerText(), /À jour/);
      assert.equal((await pile.lireSparkd('/v1/sparks/crm-production/backup')).corps.coverage.status, 'a_jour');

      // ✓ : le détail dit la génération, la date, la taille, la clé ; « Vérifier » relit le manifeste et la taille de l'objet.
      const coche = page.locator('[data-sauvegarde-marque="pendant-la-panne"]');
      if ((await coche.getAttribute('aria-expanded')) !== 'true') await coche.click();
      await page.locator('.sauvegarde-detail').waitFor({ timeout: 10000 });
      const detailOk = await page.locator('.sauvegarde-detail').innerText();
      assert.match(detailOk, /Sauvegardé le 2026-/);
      assert.match(detailOk, /Génération\s+g\d{8}T\d{6}Z-[0-9a-f]{6}/);
      assert.match(detailOk, /Taille chiffrée/);
      assert.match(detailOk, /Clé de sauvegarde\s+[0-9a-f]{12}/);
      assert.match(detailOk, /l’instantané reste un instantané/, 'le §19.5 : l\'archive n\'est pas l\'instantané');
      await page.click('[data-sauvegarde-verifie]');
      await page.waitForSelector('.sauvegarde-detail__verification', { timeout: 30000 });
      const verifie = await page.locator('.sauvegarde-detail__verification').innerText();
      assert.match(verifie, /Conforme/);
      for (const g of ['G1', 'G2', 'G3', 'G4', 'G5']) assert.match(verifie, new RegExp(g));
      await capturer('spk164-instantane-verifie', { hauteur: 1500 });
      await capturer('spk164-instantane-verifie-mobile', { largeur: 390, hauteur: 2200 });

      // Un OBJET DISPARU du S3 (on l'efface par le S3, sans passer par le produit) : « Vérifier » le DIT, avec sa cause.
      jouerMc(port, "mc find l/archives-e2e --name 'export.enc' --path '*crm-production*' --exec 'mc rm {}' >/dev/null");
      await page.click('[data-sauvegarde-verifie]');
      await page.waitForFunction(() => /Écart constaté/.test(
        document.querySelector('.sauvegarde-detail__verification')?.textContent ?? ''), null, { timeout: 30000 });
      const ecart = await page.locator('.sauvegarde-detail__verification').innerText();
      assert.match(ecart, /G4[\s\S]*Export[\s\S]*Échec[\s\S]*export_absent/);
      assert.match(ecart, /À faire :[\s\S]*Sauvegarder maintenant/);
      await capturer('spk164-instantane-ecart', { hauteur: 1500 });
      // Aucune marque n'a changé de couleur sur une simple vérification : la coche se relit à la génération, pas à l'humeur.
      assert.equal(await page.locator('[data-sauvegarde-marque="pendant-la-panne"]').innerText().then((t) => /Sauvegardé/.test(t)), true);

      // --- 11 sexies. SPK-164 C · docs/DAT.md §67.8 : détruire un Spark LIT la sauvegarde externe de chaque instantané ---
      // Deux Sparks du seed, détruits à l'écran depuis la liste (`alpine-demo` : un instantané non sauvegardé ; `busybox-demo` : aucun).
      // La pile est dimensionnée serrée — aucune capacité pour en créer un — et ce parcours est le DERNIER de la campagne : rien ne les
      // attend après lui. Prendre l'instantané, lire la confirmation, sauvegarder, taper le nom, détruire : tout se fait à l'écran.
      const ouvrirSpark = async (n, facette) => {
        await page.click('nav a[href="#/sparks"]');
        await page.waitForSelector('tbody a', { timeout: 20000 });
        await page.click(`tbody a:has-text("${n}")`);
        await page.waitForSelector('.entete-entite', { timeout: 10000 });
        if (facette) {
          await page.click(`.onglet[href$="/${facette}"]`);
          await page.waitForSelector(`.onglet[href$="/${facette}"][aria-current="page"]`, { timeout: 10000 });
        }
      };

      // (a) Un Spark dont l'instantané n'est PAS sauvegardé : la confirmation le dit, et offre un geste SÉPARÉ.
      await ouvrirSpark('alpine-demo', 'instantanes');
      await page.waitForSelector('[data-sauvegarde-globale]', { timeout: 20000 });
      await prendreUnInstantane('avant-depart');
      await page.waitForSelector('[data-sauvegarde-marque="avant-depart"]', { timeout: 20000 });
      // DONNÉES LONGUES (§16) : un nom d'instantané de 62 caractères ne fait déborder ni la ligne, ni son détail, ni la liste de la confirmation.
      const nomLong = 'avant-la-grande-migration-de-la-base-de-donnees-du-crm-2026-11';
      assert.equal(nomLong.length, 62);
      await prendreUnInstantane(nomLong);
      await page.waitForSelector(`[data-sauvegarde-marque="${nomLong}"]`, { timeout: 20000 });
      await page.locator(`[data-sauvegarde-marque="${nomLong}"]`).click();
      await page.locator('.sauvegarde-detail').waitFor({ timeout: 10000 });
      await capturer('spk164-instantane-nom-long-mobile', { largeur: 390, hauteur: 1700 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
        'aucun défilement horizontal de la page (§8.1), même avec un nom long');
      await page.locator('[data-sauvegarde-ferme]').click();
      await page.click('.entete-entite [data-commande="delete"]');
      await page.waitForSelector('[data-sauvegarde-avant-suppression] ul li', { timeout: 20000 });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.frappe), 'delete',
        'le focus entre dans le CHAMP de la confirmation (§6.22), pas dans la sauvegarde');
      const manque = await page.locator('[data-sauvegarde-avant-suppression]').innerText();
      assert.match(manque, /avant-depart\s+Non sauvegardé/);
      assert.ok(manque.includes(nomLong), 'le nom long est lu en entier dans la confirmation');
      assert.match(manque, /2 instantanés ne sont pas sauvegardés hors de la Forge :\s*détruire ce Spark les perd/);
      assert.match(manque, /Un geste à part : il ne détruit rien/);
      assert.ok(await page.locator('[data-confirme="delete"]').isDisabled(), 'le geste destructif attend le nom, quoi que dise la sauvegarde');
      await capturer('spk164-suppression-manque', { hauteur: 1100 });
      await capturer('spk164-suppression-manque-mobile', { largeur: 390, hauteur: 1900 });

      // Le geste séparé : un instantané, puis la sauvegarde, avec sa progression DANS la confirmation. Rien n'est détruit.
      // Au CLAVIER : le geste séparé s'active par Entrée.
      await page.locator('[data-sauvegarde-dernier]').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.sauvegarde-avant-suppression__issue--ok', { timeout: 90000 });
      assert.match(await page.locator('.sauvegarde-avant-suppression__issue').innerText(), /est sauvegardé hors de la Forge\. La suppression reste à engager : rien n’a été détruit\./);
      const toutSauvegarde = await page.locator('[data-sauvegarde-avant-suppression]').innerText();
      assert.match(toutSauvegarde, /Tous ses instantanés sont sauvegardés hors de la Forge/);
      assert.equal(await page.locator('[data-sauvegarde-avant-suppression] .marque-sauvegarde--success').count(), 3, 'les trois instantanés sont ✓');
      assert.equal(await page.locator('[data-sauvegarde-dernier]').count(), 0, 'plus rien à offrir');
      assert.equal((await pile.lireSparkd('/v1/sparks/alpine-demo')).status, 200, 'le Spark existe toujours : le geste n\'a rien détruit');
      assert.equal(await page.locator('.liste-administrable [data-sauvegarde-marque]').count(), 3,
        'la liste des instantanés, sous la confirmation, montre aussi celui qui vient d\'être pris — avec sa marque');
      await capturer('spk164-suppression-sauvegarde', { hauteur: 1100 });
      const derniere = (await pile.lireSparkd('/v1/sparks/alpine-demo/backup')).corps.coverage.last_generation;
      assert.match(derniere, /^g\d{8}T\d{6}Z-[0-9a-f]{6}$/);
      const idAlpine = (await pile.lireSparkd('/v1/sparks/alpine-demo')).corps.id;       // SPK-166 : l'identité d'origine, que la récupération doit reprendre

      // Détruire : le nom, au clavier, puis le geste du §6.23. Le message de sortie NOMME la dernière sauvegarde.
      await page.keyboard.type('alpine-demo');
      assert.ok(await page.locator('[data-confirme="delete"]').isEnabled());
      await page.click('[data-confirme="delete"]');
      await page.waitForSelector('[data-sortie-suppression]', { timeout: 30000 });
      const sortie = await page.locator('[data-sortie-suppression]').innerText();
      assert.match(sortie, /« alpine-demo » a été supprimé\./);
      assert.ok(sortie.includes(derniere), 'la génération nommée est celle de la dernière sauvegarde');
      assert.match(sortie, /reste sur le S3/);
      assert.match(sortie, /avant-depart/);
      assert.doesNotMatch(sortie, /ne sait pas encore/, 'SPK-166 : le geste existe, le message n\'attend plus rien');
      assert.match(sortie, /Récupérer ce Spark/);
      assert.equal((await pile.lireSparkd('/v1/sparks/alpine-demo')).status, 404, 'le Spark est bien détruit');
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.state, 'saine');
      await capturer('spk164-sortie-suppression', { hauteur: 900 });
      await capturer('spk164-sortie-suppression-mobile', { largeur: 390, hauteur: 1400 });

      // --- 11 sexies bis. SPK-166 · docs/DAT.md §67.11 : la DEUXIÈME porte — « Récupérer ce Spark », depuis le message de sortie, au clavier ---
      // Le S3 est relu avant et après : récupérer LIT, il n'écrit jamais. Le Spark détruit revient avec son identité, arrêté, ramené à l'instantané choisi.
      const objetsAvant = jouerMc(port, "mc find l/archives-e2e --name '*'").trim().split('\n').sort().join('\n');
      await page.locator('[data-sortie-recuperer]').focus();
      await page.keyboard.press('Enter');
      await modale.waitFor({ timeout: 30000 });
      assert.match(await page.locator('dialog#sauvegarde h2').innerText(), /Récupérer « alpine-demo »/);
      assert.match(page.url(), /#\/forge\/sauvegarde$/, 'un clic a mené à l\'onglet Sauvegarde, la modale déjà ouverte sur ce Spark');
      await page.waitForSelector('#recuperation-apercu .rapport-liste li', { timeout: 30000 });
      assert.equal(await page.locator('#recuperation-apercu .rapport-liste > li').count(), 11, 'onze contrôles, en liste');
      const controles = await page.locator('#recuperation-apercu').innerText();
      assert.match(controles, /Les contrôles passent/);
      assert.match(controles, /au coffre/);
      assert.match(controles, /reprend son identité d['’]origine/);
      assert.match(controles, /rien ne s['’]oppose|ne porte ni réseau privé/);
      assert.ok(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').isEnabled(), 'des contrôles qui passent offrent l\'engagement');
      await capturerModale('spk166-recuperation-controles', { hauteur: 1500 });
      await capturerModale('spk166-recuperation-controles-mobile', { largeur: 390, hauteur: 2600 });
      // Un instantané NOMMÉ : les contrôles se rejouent, et DISENT ce que le choix laisse sur le S3 AVANT le geste.
      await page.check('input[name="snapshot"][value="avant-depart"]');
      await page.waitForFunction((n) => document.querySelector('#recuperation-apercu')?.textContent?.includes(n), nomLong, { timeout: 30000 });
      assert.match(await page.locator('#recuperation-apercu').innerText(), new RegExp(`ne seront PAS dans la copie[\\s\\S]*ils restent sur le S3`));
      assert.ok(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').isEnabled());
      // Retaper le nom PROPOSÉ n'est pas un changement. Un AUTRE nom périme l'aperçu : l'engagement est désactivé, sa raison dite, jusqu'à ce qu'on relance les contrôles.
      await page.fill('#recup-nom', 'alpine-demo');
      assert.ok(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').isEnabled(), 'le nom proposé, retapé : la saisie n\'a pas changé pour le service');
      await page.fill('#recup-nom', 'alpine-copie');
      assert.ok(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').isDisabled(), 'une saisie changée depuis les contrôles : l\'engagement n\'est pas offert');
      assert.match(await page.locator('#sauvegarde-indication').innerText(), /saisie a changé/);
      await page.click('[data-recuperation-controler]');
      await page.waitForFunction(() => /Le Spark sera « alpine-copie »/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 30000 });
      assert.ok(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').isEnabled());
      await page.fill('#recup-nom', 'alpine-demo');                 // revenir au nom du Spark : c'est la proposition, donc « rien de tapé »
      await page.click('[data-recuperation-controler]');
      await page.waitForFunction(() => /Le Spark sera « alpine-demo »/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 30000 });
      assert.ok(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').isEnabled());

      // L'engagement : le déroulé (observé tel que le service le rend, la réponse retardée côté navigateur pour le voir), puis le rapport.
      await page.route('**/api/v1/backup/recoveries/**', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
      await page.click('dialog#sauvegarde [data-engage="sauvegarde"]');
      await page.waitForSelector('.recuperation-etapes', { timeout: 15000 });
      assert.equal(await page.locator('dialog#sauvegarde [data-engage="sauvegarde"]').count(), 0, 'rien à engager pendant le déroulé : « Fermer » seul');
      assert.match(await page.locator('dialog#sauvegarde').innerText(), /Fermer cette fenêtre ne l’arrête pas/);
      await capturerModale('spk166-recuperation-deroule', { hauteur: 1300 });
      await page.waitForSelector('dialog#sauvegarde .succes[role="status"]', { timeout: 60000 });
      await page.unroute('**/api/v1/backup/recoveries/**');
      const rapport = await page.locator('dialog#sauvegarde').innerText();
      assert.match(rapport, /« alpine-demo » est récupéré\./);
      assert.match(rapport, /arrêté/);
      for (const f of ['F1', 'F2', 'F3', 'F4', 'F5', 'F11', 'F12', 'F13', 'F14']) assert.match(rapport, new RegExp(f), `la ligne ${f} du rapport`);
      assert.match(rapport, /Fait|OK/);
      await capturerModale('spk166-recuperation-rapport', { hauteur: 1700 });
      await capturerModale('spk166-recuperation-rapport-mobile', { largeur: 390, hauteur: 3200 });
      // Ce que le service dit ensuite : le Spark est de retour, ARRÊTÉ, avec son identité ; le S3 n'a pas bougé d'un octet.
      const revenu = (await pile.lireSparkd('/v1/sparks/alpine-demo')).corps;
      assert.equal(revenu.state, 'stopped');
      assert.equal(revenu.id, idAlpine, 'l\'identité d\'origine est reprise');
      const instantanes = (await pile.lireSparkd('/v1/sparks/alpine-demo/snapshots')).corps;
      const noms = (instantanes.snapshots ?? instantanes).map((s) => s.incus_name ?? s.name);
      assert.ok(noms.includes('avant-depart') && !noms.includes(nomLong), 'ramené à l\'instantané choisi : le plus récent n\'est pas dans la copie');
      assert.equal(jouerMc(port, "mc find l/archives-e2e --name '*'").trim().split('\n').sort().join('\n'), objetsAvant, 'récupérer ne modifie jamais le S3');
      // Fermer rend le focus au déclencheur ; le lien « Ouvrir le Spark » mène à sa fenêtre, où les coches sont revenues.
      await page.locator('dialog#sauvegarde a:has-text("Ouvrir le Spark")').click();
      await page.waitForSelector('.entete-entite', { timeout: 15000 });
      assert.match(await page.locator('.entete-entite').innerText(), /alpine-demo/);
      await page.click('.onglet[href$="/instantanes"]');
      await page.waitForSelector('[data-sauvegarde-marque="avant-depart"]', { timeout: 20000 });
      assert.match(await page.locator('[data-sauvegarde-marque="avant-depart"]').innerText(), /Sauvegardé/, 'la génération existante redevient son historique : la coche revient');
      assert.equal(await page.locator(`[data-sauvegarde-marque="${nomLong}"]`).count(), 0);
      await capturer('spk166-spark-recupere', { hauteur: 1100 });
      // Pour la suite du parcours (la fenêtre de gestion lit un Spark détruit), il est détruit de nouveau, depuis sa confirmation.
      await page.click('.entete-entite [data-commande="delete"]');
      await page.waitForSelector('[data-frappe="delete"]', { timeout: 20000 });
      await page.keyboard.type('alpine-demo');
      await page.click('[data-confirme="delete"]');
      await page.waitForSelector('[data-sortie-suppression]', { timeout: 30000 });
      assert.equal((await pile.lireSparkd('/v1/sparks/alpine-demo')).status, 404);
      // « Fermer » au clavier ; naviguer ailleurs ferme aussi le message.
      await page.locator('[data-sortie-ferme]').focus();
      await page.keyboard.press('Enter');
      await page.locator('[data-sortie-suppression]').waitFor({ state: 'detached', timeout: 10000 });

      // (b) Détruire QUAND MÊME, sans sauvegarde : permis, en connaissance de cause ; le message de sortie le dit.
      await ouvrirSpark('busybox-demo');
      await page.click('.entete-entite [data-commande="delete"]');
      await page.waitForSelector('[data-sauvegarde-avant-suppression]', { timeout: 20000 });
      assert.match(await page.locator('[data-sauvegarde-avant-suppression]').innerText(), /Ce Spark n’a aucun instantané :\s*rien de lui n’est sauvegardé hors de la Forge/);
      assert.ok(await page.locator('[data-sauvegarde-dernier]').count() === 1, 'prendre un dernier instantané reste offert, sans être imposé');
      await page.keyboard.type('busybox-demo');
      await page.click('[data-confirme="delete"]');
      await page.waitForSelector('[data-sortie-suppression]', { timeout: 30000 });
      assert.match(await page.locator('[data-sortie-suppression]').innerText(), /n’avait aucune sauvegarde externe/);
      assert.equal((await pile.lireSparkd('/v1/sparks/busybox-demo')).status, 404);
      await capturer('spk164-sortie-sans-sauvegarde', { hauteur: 900 });
      // Naviguer ailleurs ferme le message : il ne survit pas à la liste où l'on a atterri.
      await page.click('nav a[href="#/forge"]');
      await page.click('nav a[href="#/sparks"]');
      await page.waitForSelector('tbody a', { timeout: 20000 });
      assert.equal(await page.locator('[data-sortie-suppression]').count(), 0);

      // --- 11 septies. SPK-165 · docs/DAT.md §67.10 : la fenêtre de gestion — l'inventaire du S3, les réglages, les vérifications, la purge ---
      // `alpine-demo` vient d'être détruit (11 sexies) : sa sauvegarde reste sur le S3, et c'est ce que le bandeau doit compter.
      await page.click('nav a[href="#/forge"]');
      await page.click('.onglets a[href="#/forge/sauvegarde"]');
      await page.waitForSelector('#titre-sauvegarde-sparks', { timeout: 20000 });
      await page.waitForSelector('[data-sauvegarde-spark] .technique', { timeout: 30000 });
      assert.deepEqual(await page.locator('.principal h2').allInnerTexts(),
        ['État', 'Sparks sauvegardés', 'Travaux', 'Réglages', 'Clé de sauvegarde'], 'cinq sections, dans l\'ordre de la spécification');
      const sparks = await page.locator('#titre-sauvegarde-sparks').locator('xpath=..').innerText();
      assert.match(sparks, /1 Spark sauvegardé n’est pas sur cette Forge\./, 'le bandeau compte alpine-demo, détruit mais sauvegardé');
      assert.doesNotMatch(sparks, /ne sait pas encore/, 'SPK-166 : le bandeau offre, il ne promet plus rien');
      // La TROISIÈME porte : « Voir les Sparks absents » amène le focus au « Récupérer » du premier Spark absent.
      await page.locator('[data-gestion-vers-absents]').focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.gestionRecuperer ?? ''), idAlpine, 'le focus va au premier « Récupérer » d\'un Spark absent');
      assert.match(sparks, /Lu sur le S3 le 2026-/);
      const bloc = (n) => page.locator(`[data-sauvegarde-spark]:has(strong:text-is("${n}"))`);
      assert.match(await bloc('alpine-demo').innerText(), /Absent d’ici/);
      assert.match(await bloc('crm-production').innerText(), /Présent ici[\s\S]*(À jour|En retard)/);
      // Son export a été effacé du S3 (11 quinquies) : l'inventaire le lit, dit POURQUOI la génération est incomplète, et contredit le registre en texte.
      assert.match(await bloc('crm-production').innerText(), /Aucune sauvegarde complète/);
      assert.match(await bloc('crm-production').innerText(), /Le registre de la Forge tient une sauvegarde pour valide, mais le S3 n’en porte aucune complète/);
      await bloc('crm-production').locator('summary').click();
      assert.match(await bloc('crm-production').innerText(), /Incomplète : export disparu du S3/);
      await bloc('crm-production').locator('summary').click();
      assert.equal(await bloc('alpine-demo').locator('[data-gestion-verifier]').count(), 0, 'un Spark détruit ne se vérifie pas par son nom');
      assert.equal(await page.locator('[data-sauvegarde-spark]:has(strong:text-is("busybox-demo"))').count(), 0, 'détruit sans sauvegarde : rien sur le S3');
      await capturer('spk165-fenetre-sauvegarde', { hauteur: 2200 });
      await capturer('spk165-fenetre-sauvegarde-mobile', { largeur: 390, hauteur: 5200 });

      // Le plafond de débit : une modale, le mot de passe, la valeur relue du service.
      assert.match(await page.locator('#titre-sauvegarde-reglages').locator('xpath=..').innerText(), /Plafond de débit\s+Illimité/);
      await page.click('[data-sauvegarde-ouvre="plafond"]');
      await modale.waitFor({ timeout: 10000 });
      assert.equal(await focusId(), 'sauv-plafond', 'le focus entre dans le premier champ');
      await page.fill('#sauv-plafond', '40');
      await page.fill('#sauv-mot', 'pas-le-bon');
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .refus[role="alert"]', { timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.bandwidth_limit_mbit, 0, 'refusé : rien n\'est réglé');
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 15000 });
      await page.waitForFunction(() => /40 Mbit\/s/.test(document.querySelector('#titre-sauvegarde-reglages')?.parentElement?.textContent ?? ''), null, { timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.bandwidth_limit_mbit, 40);

      // « Vérifier » (le manifeste et la taille) : cinq lignes, en texte. L'export de crm-production a été EFFACÉ du S3 à l'étape 11 quinquies : la
      // vérification le dit ici aussi, avec sa cause — puis une nouvelle sauvegarde le répare, et la vérification redevient conforme.
      await bloc('crm-production').locator('[data-gestion-verifier]').click();
      await page.waitForSelector('[data-sauvegarde-spark] .sauvegarde-spark__verif', { timeout: 30000 });
      const ecartIci = await bloc('crm-production').locator('.sauvegarde-spark__verif').innerText();
      assert.match(ecartIci, /Écart constaté/);
      assert.match(ecartIci, /G4[\s\S]*Export[\s\S]*Échec[\s\S]*export_absent/);
      await capturer('spk165-verification-ecart', { hauteur: 2400 });
      const ancienne = (await pile.lireSparkd('/v1/sparks/crm-production/backup')).corps.coverage.last_generation;
      assert.equal((await pile.ecrireSparkd('/v1/sparks/crm-production/backup')).status, 202);       // « Sauvegarder maintenant » (arrangement : la réparation)
      for (let i = 0; i < 90; i += 1) {
        const c = (await pile.lireSparkd('/v1/sparks/crm-production/backup')).corps.coverage;
        if (c.last_generation !== ancienne && !c.current) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      await page.click('[data-gestion-inventaire]');
      await bloc('crm-production').locator('[data-gestion-verifier]').click();
      await page.waitForFunction(() => /Conforme/.test(document.querySelector('[data-sauvegarde-spark] .sauvegarde-spark__verif')?.textContent ?? ''), null, { timeout: 30000 });
      const verif = await bloc('crm-production').locator('.sauvegarde-spark__verif').innerText();
      for (const g of ['G1', 'G2', 'G3', 'G4', 'G5']) assert.match(verif, new RegExp(g));

      // « Vérifier en profondeur » : un travail de la file, suivi dans « Travaux », puis son résultat sur la génération.
      await bloc('crm-production').locator('[data-gestion-profonde]').click();
      await page.waitForFunction(() => /Vérification en profondeur demandée/.test(document.querySelector('[data-sauvegarde-spark]')?.parentElement?.textContent ?? ''), null, { timeout: 15000 });
      await page.waitForFunction(() => /Vérification en profondeur de « crm-production »[\s\S]*Réussie/.test(
        document.querySelector('#titre-sauvegarde-travaux')?.parentElement?.textContent ?? ''), null, { timeout: 60000 });
      await page.click('[data-gestion-inventaire]');
      await page.waitForFunction(() => /Vérifiée en profondeur : conforme/.test(document.querySelector('[data-sauvegarde-spark]')?.parentElement?.textContent ?? ''), null, { timeout: 30000 });
      await bloc('crm-production').locator('summary').click();
      assert.match(await bloc('crm-production').innerText(), /Vérifiée en profondeur le 2026-/);
      await capturer('spk165-verifications', { hauteur: 2400 });

      // Les refus du serveur, PAR REQUÊTE DIRECTE (CLAUDE.md §10) : ni mot de passe, ni nom — et le bucket reste intact.
      const avantPurge = jouerMc(port, "mc find l/archives-e2e --name 'export.enc' --path '*crm-production*'").trim();
      assert.ok(avantPurge.length > 0, 'crm-production est sauvegardé');
      const idCrm = (await pile.lireSparkd('/v1/sparks/crm-production')).corps.id;
      const sansMot = await pile.ecrireSparkd('/v1/backup/purge', { spark_id: idCrm, confirm_name: 'crm-production' });
      assert.equal(sansMot.status, 403);
      const mauvaisNom = await pile.ecrireSparkd('/v1/backup/purge', { password: MOT, spark_id: idCrm, confirm_name: 'crm' });
      assert.equal(mauvaisNom.status, 422);
      assert.equal(mauvaisNom.corps.detail.error, 'backup_purge_name');
      assert.equal(jouerMc(port, "mc find l/archives-e2e --name 'export.enc' --path '*crm-production*'").trim(), avantPurge, 'rien n\'a été supprimé');

      // La PURGE, à l'écran : la confirmation nomme ce qui disparaît, le nom se frappe, le mot de passe se donne, le refus reste dans le flux.
      await bloc('alpine-demo').locator('[data-gestion-purger]:not([data-generation])').click();
      await page.waitForSelector('[data-frappe-purge]', { timeout: 10000 });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.frappePurge !== undefined), true, 'le focus entre dans le champ du nom (§6.22)');
      const conf = await page.locator('.confirmation[aria-label^="Confirmer la purge"]').innerText();
      assert.match(conf, /Purger TOUTES les sauvegardes de « alpine-demo » \?/);
      assert.match(conf, /Détruit définitivement 1 génération sur le S3 — le manifeste, puis l’export/);
      assert.match(conf, /Ces instantanés ne seront plus sauvegardés nulle part :[\s\S]*avant-depart/);
      assert.match(conf, /journalisée et notifiée/);
      assert.ok(await page.locator('[data-gestion-purge-confirme]').isDisabled());
      await capturer('spk165-purge-confirmation', { hauteur: 2400 });
      await page.keyboard.type('alpine');                                     // un nom INCOMPLET : toujours désactivé
      assert.ok(await page.locator('[data-gestion-purge-confirme]').isDisabled());
      await page.keyboard.type('-demo');
      assert.ok(await page.locator('[data-gestion-purge-confirme]').isEnabled());
      await page.fill('[data-mot-purge]', 'pas-le-bon');
      await page.click('[data-gestion-purge-confirme]');
      await page.waitForSelector('.confirmation[aria-label^="Confirmer la purge"] .refus[role="alert"]', { timeout: 15000 });
      assert.match(await page.locator('.confirmation[aria-label^="Confirmer la purge"] .refus').innerText(), /Mot de passe refusé/);
      assert.equal(await page.inputValue('[data-frappe-purge]'), 'alpine-demo', 'la frappe reste');
      assert.equal(await page.inputValue('[data-mot-purge]'), '', 'le mot de passe ne revient jamais dans la page');
      assert.ok(jouerMc(port, "mc find l/archives-e2e --name 'export.enc' --path '*alpine-demo*'").trim().length > 0, 'refusée : rien n\'est supprimé');
      await page.fill('[data-mot-purge]', MOT);
      await page.click('[data-gestion-purge-confirme]');
      await page.waitForFunction(() => /Purge faite : 1 génération de « alpine-demo » supprimée du S3\./.test(document.body.innerText), null, { timeout: 30000 });
      await page.waitForFunction(() => !/Sparks? sauvegardés? ne sont? pas sur cette Forge|Spark sauvegardé n’est pas sur cette Forge/.test(document.body.innerText), null, { timeout: 30000 });
      assert.equal(jouerMc(port, "mc find l/archives-e2e --name '*' --path '*alpine-demo*'").trim(), '', 'plus rien au S3 sous alpine-demo');
      assert.equal(await page.locator('[data-sauvegarde-spark]:has(strong:text-is("alpine-demo"))').count(), 0);
      assert.match(await page.locator('.sauvegarde-issue[role="status"]').innerText(), /Purge faite : 1 génération de « alpine-demo » supprimée du S3\./,
        'l\'issue reste lisible APRÈS la relecture, en haut de la section : le bloc du Spark purgé n\'existe plus');
      const journalPurge = (await pile.lireSparkd('/v1/audit?action=backup.purge&limit=5')).corps;
      assert.ok((journalPurge.entries ?? journalPurge).some((l) => l.action === 'backup.purge' && l.result === 'ok'), 'la purge est au journal');
      await capturer('spk165-apres-purge', { hauteur: 2200 });

      // Le plafond est rendu à l'état du seed (§29.2).
      await page.click('[data-sauvegarde-ouvre="plafond"]');
      await modale.waitFor({ timeout: 10000 });
      await page.fill('#sauv-plafond', '0');
      await page.fill('#sauv-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/target')).corps.bandwidth_limit_mbit, 0);

      // --- 11 octies. SPK-166 · docs/DAT.md §67.11, §67.10 : une AUTRE Forge du même S3 — sa clé retapée, refusée avant tout, gardée sur coche avec le mot de passe ---
      // Une SECONDE Forge réelle (son registre, son coffre, SA clé) sauvegarde `heritage` dans le même S3 : rien n'est écrit à la main dans le bucket.
      const voisine = pile.faireVivreUneAutreForge({ url, bucket: 'archives-e2e', acces: ADMIN_MINIO.utilisateur, secret: ADMIN_MINIO.motDePasse, prefixe: 'forge-e2e' });   // le préfixe de la destination de ce parcours
      assert.equal(voisine.spark, 'heritage');
      assert.match(voisine.cle, /^([A-Z2-7]{4}-){13}[A-Z2-7]{4}$/);
      assert.match(jouerMc(port, `mc find l/archives-e2e --name 'manifeste.enc' --path '*${voisine.forge_uid}*'`), /heritage/, 'la seconde Forge a réellement écrit son manifeste dans le même S3');
      await page.click('[data-gestion-inventaire]');
      await page.waitForSelector('[data-sauvegarde-spark]:has(strong:text-is("heritage"))', { timeout: 30000 });
      const sectionSparks = await page.locator('#titre-sauvegarde-sparks').locator('xpath=..').innerText();
      assert.match(sectionSparks, /Une autre Forge : forge-voisine/);
      assert.match(sectionSparks, /1 Spark sauvegardé n’est pas sur cette Forge\./);
      await capturer('spk166-autre-forge', { hauteur: 2400 });
      // Les refus du serveur, PAR REQUÊTE DIRECTE (CLAUDE.md §10) : garder une clé de lecture sans le mot de passe de garde, par l'une ou l'autre route.
      assert.equal((await pile.ecrireSparkd('/v1/backup/read-keys', { key: voisine.cle })).status, 403);
      assert.equal((await pile.ecrireSparkd('/v1/backup/recover', { spark_id: voisine.spark_id, forge_uid: voisine.forge_uid, read_key: voisine.cle, keep_read_key: true })).status, 403);
      assert.equal((await pile.ecrireSparkd('/v1/backup/read-keys', { key: voisine.cle, password: 'pas-le-bon' })).status, 403);
      assert.deepEqual((await pile.lireSparkd('/v1/backup/read-keys')).corps.keys, [], 'rien n\'est gardé sans le mot de passe');
      assert.equal((await pile.lireSparkd('/v1/sparks/heritage')).status, 404, 'rien n\'a été récupéré non plus');

      await page.locator('[data-sauvegarde-spark]:has(strong:text-is("heritage")) [data-gestion-recuperer]').click();
      await modale.waitFor({ timeout: 10000 });
      assert.equal(await focusId(), 'recup-cle', 'le focus entre dans la clé : le premier champ modifiable (§6.27)');
      assert.match(await page.locator('dialog#sauvegarde').innerText(), /AUTRE Forge[\s\S]*forge-voisine/);
      assert.equal(await page.locator('#recuperation-apercu .rapport-liste').count(), 0, 'rien n\'est lu avant que la clé soit donnée');
      assert.ok(await engager.isDisabled(), 'des contrôles non joués : l\'engagement est présent et désactivé, sa raison dite');
      // Sans clé : refusé, et dit.
      await page.click('[data-recuperation-controler]');
      await page.waitForFunction(() => /n['’]est pas connue/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 30000 });
      assert.ok(await engager.isDisabled());
      // Une clé mal formée : refusée sans citer ce qui a été tapé.
      await page.fill('#recup-cle', 'ceci n’est pas une clé');
      await page.click('[data-recuperation-controler]');
      await page.waitForFunction(() => /56 caractères/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 30000 });
      assert.ok(!(await page.locator('#recuperation-apercu').innerText()).includes('ceci n’est pas'));
      // La clé de CETTE Forge : elle a un `.verif` dans le bucket, mais n'ouvre pas ce manifeste — dit à la ligne du manifeste, rien n'est téléchargé.
      await page.fill('#recup-cle', cle);
      await page.click('[data-recuperation-controler]');
      await page.waitForFunction(() => /ne s['’]ouvre avec aucune clé connue/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 30000 });
      assert.equal((await pile.lireSparkd('/v1/sparks/heritage')).status, 404);
      await capturerModale('spk166-autre-forge-refus-cle', { hauteur: 1700 });
      // La bonne clé, gardée comme clé de lecture : la case fait apparaître le mot de passe, le focus reste sur la case.
      await page.fill('#recup-cle', voisine.cle);
      await page.check('#recup-garder');
      await page.waitForSelector('#recup-mot', { timeout: 10000 });
      assert.equal(await focusId(), 'recup-garder', 'cocher la case ne déplace pas le focus (§14.3)');
      assert.equal(await page.inputValue('#recup-cle'), voisine.cle, 'la saisie survit à la repeinture');
      await page.click('[data-recuperation-controler]');
      await page.waitForFunction(() => /Les contrôles passent/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 30000 });
      assert.ok(!(await page.locator('#recuperation-apercu').innerText()).includes(voisine.cle.replaceAll('-', '')), 'la clé ne se lit que dans son champ');
      await capturerModale('spk166-autre-forge-controles', { hauteur: 2000 });
      await capturerModale('spk166-autre-forge-controles-mobile', { largeur: 390, hauteur: 3400 });
      // Un mauvais mot de passe : refusé DANS la modale, la saisie reste, le mot de passe ne revient jamais ; rien n'est gardé, rien n'est récupéré.
      await page.fill('#recup-mot', 'pas-le-bon');
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .refus[role="alert"]', { timeout: 30000 });
      assert.match(await page.locator('dialog#sauvegarde .refus').innerText(), /Mot de passe refusé/);
      assert.equal(await page.inputValue('#recup-mot'), '', 'le mot de passe ne revient jamais dans la page');
      assert.equal(await page.inputValue('#recup-cle'), voisine.cle, 'un refus n\'efface pas la saisie');
      assert.equal(await focusId(), 'recup-mot', 'le focus revient au mot de passe');
      assert.deepEqual((await pile.lireSparkd('/v1/backup/read-keys')).corps.keys, []);
      assert.equal((await pile.lireSparkd('/v1/sparks/heritage')).status, 404);
      await page.fill('#recup-mot', MOT);
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .succes[role="status"]', { timeout: 90000 });
      assert.match(await page.locator('dialog#sauvegarde').innerText(), /« heritage » est récupéré\./);
      assert.ok(!(await page.content()).includes(voisine.cle.replaceAll('-', '')) || (await page.content()).split(voisine.cle.replaceAll('-', '')).length === 1,
        'la clé n\'est plus nulle part dans la page une fois la récupération engagée');
      await capturerModale('spk166-autre-forge-rapport', { hauteur: 1900 });
      const heritage = (await pile.lireSparkd('/v1/sparks/heritage')).corps;
      assert.equal(heritage.state, 'stopped');
      assert.equal(heritage.id, voisine.spark_id, 'l\'identité de l\'autre Forge est reprise : le registre de cette Forge ne la portait pas');
      const gardees = (await pile.lireSparkd('/v1/backup/read-keys')).corps.keys;
      assert.equal(gardees.length, 1, 'la clé est gardée comme clé de lecture, sur coche explicite');
      assert.ok(!JSON.stringify(gardees).includes(voisine.cle.replaceAll('-', '')), 'l\'API ne rend jamais la clé');
      // Fermer : le focus revient au déclencheur ; la section Clé montre la clé gardée par son identifiant.
      await page.click('dialog#sauvegarde [data-annule-modale="sauvegarde"]');
      await modale.waitFor({ state: 'detached', timeout: 10000 });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.gestionRecuperer ?? ''), voisine.spark_id, 'le focus revient au bouton qui a ouvert la modale');
      await page.waitForFunction((id) => document.querySelector('#titre-cles-de-lecture')?.parentElement?.textContent?.includes(id), gardees[0].id, { timeout: 20000 });
      await capturer('spk166-cles-de-lecture', { hauteur: 2600 });
      // Retirer la clé : la confirmation DANS LE FLUX, le mot de passe, un refus qui reste dans le flux.
      await page.click(`[data-cle-retirer="${gardees[0].id}"]`);
      assert.equal(await focusId(), 'retrait-mot', 'le focus entre dans la confirmation (§6.22)');
      await page.fill('#retrait-mot', 'pas-le-bon');
      await page.click('[data-cle-retrait-confirme]');
      await page.waitForSelector('.confirmation[aria-label^="Confirmer le retrait"] .refus[role="alert"]', { timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/read-keys')).corps.keys.length, 1, 'refusé : la clé reste gardée');
      assert.equal(await page.inputValue('#retrait-mot'), '');
      assert.equal((await pile.ecrireSparkd(`/v1/backup/read-keys/${gardees[0].id}`, {}, 'DELETE')).status, 403, 'par requête directe aussi : sans mot de passe, refusé');
      await page.fill('#retrait-mot', MOT);
      await page.click('[data-cle-retrait-confirme]');
      await page.waitForFunction(() => /Aucune clé de lecture n’est gardée/.test(document.querySelector('#titre-cles-de-lecture')?.parentElement?.textContent ?? ''), null, { timeout: 20000 });
      assert.deepEqual((await pile.lireSparkd('/v1/backup/read-keys')).corps.keys, []);
      // L'ajouter SANS récupérer (section Clé) : une clé fausse est refusée dans la modale ; la bonne, avec le mot de passe, est gardée.
      await page.click('[data-sauvegarde-ouvre="cle-lecture"]');
      await modale.waitFor({ timeout: 10000 });
      assert.equal(await focusId(), 'cle-lecture-cle');
      assert.match(await page.locator('dialog#sauvegarde h2').innerText(), /Ajouter une clé de lecture/);
      await page.fill('#cle-lecture-cle', 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
      await page.fill('#cle-lecture-mot', MOT);
      await engager.click();
      await page.waitForSelector('dialog#sauvegarde .refus[role="alert"]', { timeout: 15000 });
      assert.deepEqual((await pile.lireSparkd('/v1/backup/read-keys')).corps.keys, [], 'une clé qui n\'ouvre aucune archive du bucket n\'est pas gardée');
      await page.fill('#cle-lecture-cle', voisine.cle);
      await page.fill('#cle-lecture-mot', MOT);
      await engager.click();
      await modale.waitFor({ state: 'detached', timeout: 15000 });
      assert.equal((await pile.lireSparkd('/v1/backup/read-keys')).corps.keys.length, 1);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.sauvegardeOuvre ?? ''), 'cle-lecture', 'le focus revient à la commande qui a ouvert la modale');

      // --- 12. Le journal dit les gestes, sans clé ni secret ni mot de passe ---
      const journal = (await pile.lireSparkd('/v1/audit?limit=200')).corps;
      const lignes = journal.entries ?? journal;
      const actions = new Set(lignes.map((l) => l.action));
      for (const attendue of ['backup.configure', 'backup.key_confirm', 'backup.key_reveal', 'backup.verify', 'backup.disable', 'backup.enable',
        'backup.degraded', 'backup.healed', 'backup.recover', 'backup.recovered', 'backup.read_key', 'backup.read_key_remove']) {
        assert.ok(actions.has(attendue), `le journal garde ${attendue}`);
      }
      const brut = JSON.stringify(lignes);
      for (const interdit of [cle, cle.replaceAll('-', ''), cleSecrete, MOT, voisine.cle, voisine.cle.replaceAll('-', '')]) {
        assert.ok(!brut.includes(interdit), 'aucun secret dans le journal');
      }

      // La pile est rendue désactivée : la sonde ne cherche pas un MinIO qui va disparaître.
      const fin = await pile.ecrireSparkd('/v1/backup/target/disable', { password: MOT });
      assert.equal(fin.status, 200);
    });
  } finally {
    retirerConteneurs(nom);
  }
});

/**
 * @verifies docs/BACKLOG.md#SPK-215 · docs/DAT.md §44.12 bis (la section « Instantanés » du dossier dit, avec ou
 *           sans SLA, ce qu'une prise capture, qu'un SLA peut être programmé, qui le règle, l'instantané manuel et
 *           la restauration) · docs/MANUAL_PLAN.md M6 · CLAUDE.md §15, §16, §17 (le texte rendu nomme la fonction)
 *
 * Le défaut (2026-12-19) : un agent qui lisait le dossier d'un Spark sans SLA ne savait pas qu'un Spark PEUT prendre
 * des instantanés automatiques. On lit le dossier comme l'exploitant qui va le coller : depuis l'accueil, déplié,
 * défilé jusqu'à la section. « api-plafonnee » n'a pas de SLA au seed, et aucun autre parcours n'y touche ; le SLA
 * posé ici est retiré à la fin, par l'écran.
 */
test('le dossier d’un Spark sans SLA dit qu’un SLA peut être programmé, et le dit encore une fois posé', async () => {
  await parcours('spk215-dossier-instantanes', async () => {
    const nom = 'api-plafonnee';
    assert.equal((await pile.lireSparkd(`/v1/sparks/${nom}/sla`)).corps.configured, false, 'le préalable : aucun SLA');

    const lireInstantanes = async () => {
      await page.waitForSelector('.dossier .repli > summary', { timeout: 10000 });
      if (!(await page.locator('.dossier .repli').evaluate((d) => d.open))) await page.click('.dossier .repli > summary');
      const texte = await page.textContent('.dossier__texte');
      const debut = texte.indexOf('### Instantanés');
      assert.ok(debut >= 0, 'le dossier porte la section « Instantanés »');
      return texte.slice(debut, texte.indexOf('\n## ', debut));
    };
    // Ce qu'on photographie est ce que la personne lit : la boîte du dossier défile, on l'amène sur la section.
    const capturerSection = async (nomCapture) => {
      await page.evaluate(() => {
        const pre = document.querySelector('.dossier__texte');
        const marcheur = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
        for (let n = marcheur.nextNode(); n; n = marcheur.nextNode()) {
          const i = n.data.indexOf('### Instantanés');
          if (i < 0) continue;
          const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 15);
          pre.scrollTop += r.getBoundingClientRect().top - pre.getBoundingClientRect().top - 8;
          pre.scrollIntoView({ block: 'start' });
          window.scrollBy(0, -16);
          return;
        }
      });
      await mkdir(CAPTURES, { recursive: true });
      await page.screenshot({ path: join(CAPTURES, `${nomCapture}.jpg`), type: 'jpeg', quality: 82 });
    };
    const DEFINITIONS = [/en un seul instant/, /un seul disque/, /pas un point de cohérence applicatif/,
      /Un SLA peut être programmé/, /15 minutes/, /jamais un instantané manuel/, /revient à \*\*la personne\*\*/,
      /PUT \/v1\/sparks\/<nom>\/sla/, /pas de fichier pour le\s+proposer/, /instantané manuel/, /accept_losing_newer/];

    // --- 1. sans SLA : l'absence est nommée, et ce qu'on peut en faire est dit ----------------------------------
    await ouvrir(nom);
    const avant = await lireInstantanes();
    assert.match(avant, /Aucun SLA : rien ne prend d'instantané automatique de ce Spark\./);
    for (const d of DEFINITIONS) assert.match(avant, d, `sans SLA, le dossier dit ${d}`);
    assert.doesNotMatch(avant, /n'est pas sauvegardé automatiquement/, 'l’ancienne impasse a disparu');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await capturerSection('spk215-dossier-sans-sla');

    // --- 2. la personne programme le SLA, au clavier --------------------------------------------------------------
    await page.click(`.onglet[href$="/instantanes"]`);
    await page.waitForSelector('section[aria-labelledby="titre-sla"] [data-ouvre="sla"]', { timeout: 10000 });
    await page.focus('section[aria-labelledby="titre-sla"] [data-ouvre="sla"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#sla-phrase', { timeout: 10000 });
    await page.waitForFunction(() => /Tous les jours/.test(document.querySelector('#sla-phrase')?.textContent ?? ''),
      null, { timeout: 10000 });
    await page.focus('[data-engage="sla"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog#sla', { state: 'detached', timeout: 15000 });
    assert.equal((await pile.lireSparkd(`/v1/sparks/${nom}/sla`)).corps.configured, true, 'le SLA est posé');

    // --- 3. le dossier dit la politique en clair, et garde les définitions ----------------------------------------
    await ouvrir(nom);
    const apres = await lireInstantanes();
    assert.match(apres, /Un SLA prend des instantanés automatiques : Tous les jours à 02:00.*, conservés 7 jours\./);
    assert.doesNotMatch(apres, /Aucun SLA/);
    for (const d of DEFINITIONS) assert.match(apres, d, `avec SLA, le dossier dit encore ${d}`);
    await capturerSection('spk215-dossier-avec-sla');
    await page.setViewportSize({ width: 390, height: 900 });
    await capturerSection('spk215-dossier-avec-sla-mobile');
    await page.setViewportSize({ width: 1440, height: 1000 });

    // --- 4. on rend le Spark comme on l'a trouvé, par l'écran -----------------------------------------------------
    await ouvrir(nom, 'instantanes');
    await page.click('[data-sla-retrait]');
    await page.click('[data-sla-confirme-retrait]');
    await page.waitForFunction(() => /Aucun SLA/.test(document.querySelector('section[aria-labelledby="titre-sla"]')?.textContent ?? ''),
      null, { timeout: 15000 });
    assert.equal((await pile.lireSparkd(`/v1/sparks/${nom}/sla`)).corps.configured, false, 'le SLA est retiré');
  });
});
