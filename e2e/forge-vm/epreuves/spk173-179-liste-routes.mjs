/**
 * Épreuve sur la VM du banc : la liste des Sparks montre Mémoire et Disque en anneau et le total face à la Forge (SPK-173), et le domaine d'une route
 * est un lien qui s'ouvre dans un nouvel onglet (SPK-179) — sur une Forge d'installation fraîche, avec un Incus réel qui MESURE les cellules.
 *
 * @spec docs/BACKLOG.md#SPK-173 · docs/DAT.md §68 · docs/DESIGN_SYSTEM_APP.md SPK-DS-44 · CLAUDE.md §15 bis, §16
 * @spec docs/BACKLOG.md#SPK-179 · docs/DAT.md §72 · docs/DESIGN_SYSTEM_APP.md SPK-DS-49
 * @verifies docs/BACKLOG.md#SPK-173 · docs/DAT.md §68 : ce que la pile factice ne pouvait pas prouver — des mesures qui viennent de la cellule réelle, une
 *           capacité lue de la Forge réelle (`/v1/forge`), le seuil de 90 % franchi par une vraie cellule (de la mémoire réellement consommée).
 * @verifies docs/BACKLOG.md#SPK-179 · docs/DAT.md §72 : le lien d'une route que Caddy sert VRAIMENT, ouvert à la souris puis au clavier dans un nouvel onglet.
 *
 * Le parcours est celui d'un exploitant : l'accueil de la console, la liste, un Spark, sa section Routes. Rien n'est atteint par une adresse. L'arrangement
 * (une cellule qui consomme de la mémoire, un Spark arrêté) passe par l'API de la VM et par `incus exec` ; ce qui est VU l'est à l'écran, et comparé à
 * l'API de la Forge — jamais supposé. Un Spark `temoin` et sa route `temoin.banc.test` (sans TLS) sont créés par le banc lui-même (SPK-129).
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk173-179-liste-routes"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { formatBytes } from '../../../apps/webui/src/components/tokens.js';
import { accueil, capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

const SPARK = 'temoin';
const DOMAINE = 'temoin.banc.test';
const JOKER = '*.joker.banc.test';
const MIO = 1024 ** 2;

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const incus = (cmd, delai = 120) => ssh(`sudo incus ${cmd}`, { tolerer: true, delai });
  const dans = (cmd) => incus(`exec ${SPARK} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`);
  // Les cellules mesurées de la ligne d'un Spark : { chiffres, anneau, alerte, dit } pour Mémoire puis Disque.
  const mesures = (nom) => page.$$eval('tbody tr', (lignes, n) => {
    const l = lignes.find((tr) => tr.querySelector('a')?.textContent.trim() === n);
    return l ? [...l.querySelectorAll('td.aligne-droite')].map((c) => ({
      chiffres: c.querySelector('.technique')?.textContent ?? null,
      anneau: Boolean(c.querySelector('svg.anneau')),
      alerte: c.querySelector('.mesure')?.classList.contains('mesure--alerte') ?? false,
      dit: c.querySelector('.sr-only')?.textContent ?? '',
    })) : null;
  }, nom);
  try {
    // --- SPK-173 : la liste, depuis l'accueil ---------------------------------------------------------------------------------------------------------------
    await jusqua('le Spark est en marche', () => api('GET', `/v1/sparks/${SPARK}`).state === 'running', { delai: 120, pas: 3 });
    await jusqua('une mesure est faite', async () => {
      await accueil(page, url);
      return (await mesures(SPARK))?.some((m) => m.anneau);
    }, { delai: 180, pas: 10 });
    const lignes = await mesures(SPARK);
    const avecAnneau = lignes.filter((m) => m.anneau);
    verdict('SPK-173 : une cellule réelle mesurée montre un anneau accompagné de « usage / limite »',
      avecAnneau.length > 0 && avecAnneau.every((m) => / \/ /.test(m.chiffres)), lignes.map((m) => `${m.chiffres} (${m.dit.trim()})`).join(' · '));

    const bloc = await page.textContent('section[aria-labelledby="titre-total-forge"]');
    verdict('SPK-173 : le bloc « Total de la Forge » est un graphique (trois anneaux, pas de liste recopiée), avant le tableau',
      /Total de la Forge/.test(bloc) && await page.locator('.total-forge svg').count() === 3 && await page.locator('.total-forge dl').count() === 0
      && await page.locator('tfoot').count() === 0
      && await page.evaluate(() => Boolean(document.querySelector('section[aria-labelledby="titre-total-forge"]')
        .compareDocumentPosition(document.querySelector('table')) & Node.DOCUMENT_POSITION_FOLLOWING)),
      `${await page.locator('.total-forge svg').count()} anneaux`);

    // La capacité, l'alloué et le disponible viennent de la Forge RÉELLE : l'écran les dit à l'octet près.
    const forge = api('GET', '/v1/forge');
    const ecarts = [];
    for (const [ressource, nom] of [['memory', 'Mémoire'], ['storage', 'Disque']]) {
      const colonne = page.locator('.total-ressource', { hasText: nom });
      const pool = forge.pools[ressource];
      const centre = (await colonne.locator('.total-anneau__centre strong').textContent()).trim();
      const legende = await colonne.locator('.total-legende').textContent();
      if (centre !== formatBytes(pool.capacity)) ecarts.push(`${nom} capacité écran ${centre} ≠ Forge ${formatBytes(pool.capacity)}`);
      if (!legende.includes(formatBytes(pool.allocated))) ecarts.push(`${nom} alloué ${formatBytes(pool.allocated)} absent de « ${legende.trim()} »`);
      if (!legende.includes(formatBytes(pool.available))) ecarts.push(`${nom} disponible ${formatBytes(pool.available)} absent de « ${legende.trim()} »`);
    }
    for (const r of ['cpu', 'memory', 'storage']) {
      if (forge.pools[r].allocated + forge.pools[r].available !== forge.pools[r].capacity) ecarts.push(`${r} : alloué + disponible ≠ capacité`);
    }
    verdict('SPK-173 : capacité, alloué et disponible de l\'écran sont ceux de /v1/forge (Mémoire et Disque), et se réconcilient', ecarts.length === 0,
      ecarts.join(' ; ') || `mémoire ${formatBytes(forge.pools.memory.capacity)}, disque ${formatBytes(forge.pools.storage.capacity)}`);
    dire(`bloc CPU : ${(await page.locator('.total-ressource', { hasText: 'Processeur' }).textContent()).replace(/\s+/g, ' ').trim()}`);
    await capturer(page, 'spk173-vm-liste');
    await capturer(page, 'spk173-vm-liste-mobile', { largeur: 390, hauteur: 1100 });

    // --- une VRAIE cellule au-delà de 90 % de sa limite mémoire ---------------------------------------------------------------------------------------------
    // De la mémoire réellement consommée (un tmpfs rempli dans la cellule), pas une valeur forgée : la limite de la cellule est 512 Mio, 430 Mio de plus la poussent à ~95 %.
    const monte = dans('mkdir -p /mnt/m && mount -t tmpfs -o size=440m tmpfs /mnt/m && dd if=/dev/zero of=/mnt/m/plein bs=1M count=430 2>&1 | tail -1');
    if (monte.code !== 0) {
      dire(`NON PROUVÉ : le tmpfs n'a pas pu être monté dans la cellule (${monte.sortie.slice(0, 160)}) — le seuil de 90 % n'est pas joué`);
    } else {
      let vu = null;
      try {
        await jusqua('l\'écran dit la cellule proche de sa limite', async () => {
          await accueil(page, url);
          vu = await mesures(SPARK);
          return vu?.[0]?.alerte;
        }, { delai: 180, pas: 10 });
      } catch { /* le verdict ci-dessous le dit */ }
      const m = vu?.[0];
      const pct = Number(m?.dit.match(/(\d+) % de la limite/)?.[1]);
      verdict('SPK-173 : la cellule réelle au-delà de 90 % passe en alerte, et le texte dit aux lecteurs d\'écran s\'accorde à la couleur',
        Boolean(m?.alerte) && pct >= 90 && /proche de la limite/.test(m.dit), `${m?.chiffres} — « ${m?.dit.trim()} »`);
      await capturer(page, 'spk173-vm-seuil');
      // Le CPU se mesure sur une FENÊTRE : la liste a eu le temps d'en avoir une, l'« utilisé » du bloc est un chiffre et non « Mesure en cours » (DAT §20.1, §14.6).
      const cpuUtilise = (await page.locator('.total-ressource', { hasText: 'Processeur' }).locator('.total-legende li', { hasText: 'Utilisé' }).textContent())
        .replace(/\s+/g, ' ').trim();
      verdict('SPK-173 : le bloc CPU lit un utilisé MESURÉ sur la cellule réelle (un chiffre, pas « Mesure en cours »)', /\d+,\d+ CPU/.test(cpuUtilise), cpuUtilise);
      dans('umount /mnt/m; rm -rf /mnt/m');
    }

    // --- la capacité NON RELEVÉE : l'écran dit ce qui manque et n'affiche que l'utilisé ---------------------------------------------------------------------------
    // Une Forge saine rend toujours sa capacité : l'état ne se produit pas ici. La réponse de `/v1/forge` est donc REFUSÉE à la page (une panne simulée, dite telle),
    // et c'est le RENDU de l'absence qui est éprouvé, sur la vraie console et la vraie feuille de style.
    await page.route(/\/api\/v1\/forge\?/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"relevé de la capacité impossible"}' }));
    await accueil(page, url);
    const absence = await page.textContent('section[aria-labelledby="titre-total-forge"]');
    verdict('SPK-173 : sans capacité relevée (panne SIMULÉE de /v1/forge), le bloc le dit et n\'invente ni capacité ni disponible',
      /Capacité de la Forge non relevée : seul l’utilisé est affiché/.test(absence) && !/Disponible/.test(absence), absence.replace(/\s+/g, ' ').trim().slice(0, 160));
    await capturer(page, 'spk173-vm-capacite-absente');
    await page.unroute(/\/api\/v1\/forge\?/);

    // --- un Spark ARRÊTÉ : ses cellules restent vides (pas de zéro, pas d'anneau) -----------------------------------------------------------------------------
    api('POST', `/v1/sparks/${SPARK}/stop`);
    await jusqua('le Spark est arrêté', () => api('GET', `/v1/sparks/${SPARK}`).state === 'stopped', { delai: 120, pas: 3 });
    await accueil(page, url);
    const arrete = await mesures(SPARK);
    verdict('SPK-173 : un Spark arrêté a des cellules vides — ni anneau, ni zéro inventé', arrete.every((m) => !m.anneau && m.chiffres === null),
      arrete.map((m) => `${m.chiffres ?? 'vide'}`).join(' · '));
    await capturer(page, 'spk173-vm-arrete');
    api('POST', `/v1/sparks/${SPARK}/start`);
    await jusqua('le Spark est de retour', () => api('GET', `/v1/sparks/${SPARK}`).state === 'running', { delai: 180, pas: 3 });

    // --- l'onglet d'un projet n'a pas de totaux : le banc n'en a pas, le test de composant et le parcours le prouvent ; ici on garde ce qui exige la Forge. ---------

    // --- SPK-179 : le domaine d'une route est un lien -------------------------------------------------------------------------------------------------------
    // Aucun vrai domaine n'est contacté : le nom du banc est répondu ici, c'est l'ouverture d'un onglet qui est éprouvée, pas un réseau.
    await page.context().route(/banc\.test/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>route servie</title>' }));
    await ouvrirSpark(page, url, SPARK, 'routes');
    const lien = page.locator(`a.lien-externe[href="http://${DOMAINE}/"]`);
    verdict('SPK-179 : le domaine d\'une route sans TLS, servie par le vrai Caddy, est un lien http:// dans un nouvel onglet',
      await lien.count() === 1 && await lien.getAttribute('target') === '_blank' && await lien.getAttribute('rel') === 'noopener noreferrer'
      && /s’ouvre dans un nouvel onglet/.test(await lien.locator('.sr-only').textContent()) && await lien.locator('svg[aria-hidden="true"]').count() === 1,
      `href ${await lien.first().getAttribute('href')}`);
    await capturer(page, 'spk179-vm-routes');
    await capturer(page, 'spk179-vm-routes-mobile', { largeur: 390, hauteur: 1100 });

    const urlConsole = page.url();
    const [parSouris] = await Promise.all([page.context().waitForEvent('page'), lien.click()]);
    await parSouris.waitForLoadState('domcontentloaded');
    verdict('SPK-179 : le clic à la souris ouvre un nouvel onglet sans quitter la console, sans window.opener',
      parSouris.url() === `http://${DOMAINE}/` && page.url() === urlConsole && await parSouris.evaluate(() => window.opener === null),
      `onglet ${parSouris.url()}`);
    await parSouris.close();
    await lien.focus();
    const [auClavier] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Enter')]);
    await auClavier.waitForLoadState('domcontentloaded');
    verdict('SPK-179 : Entrée au clavier ouvre aussi un nouvel onglet', auClavier.url() === `http://${DOMAINE}/` && page.url() === urlConsole, `onglet ${auClavier.url()}`);
    await auClavier.close();

    // Un joker ne désigne aucune adresse : il reste du texte. Il se déclare depuis la console, comme un exploitant.
    await page.click('[data-ouvre="route"]');
    await page.waitForSelector('dialog.modale[open] #route-domaine');
    await page.fill('#route-domaine', JOKER);
    await page.fill('#route-port', '8080');
    await page.uncheck('#route-tls');
    await page.click('dialog.modale[open] [data-engage="route"]');
    try {
      await page.waitForSelector(`li:has(span.technique:text-is("${JOKER}"))`, { timeout: 60000 });
      const joker = page.locator(`li:has(span.technique:text-is("${JOKER}"))`);
      verdict('SPK-179 : un joker reste du texte (aucun lien)', await joker.locator('a').count() === 0, `« ${(await joker.textContent()).replace(/\s+/g, ' ').trim().slice(0, 100)} »`);
      await capturer(page, 'spk179-vm-routes-joker');
    } catch {
      dire(`NON PROUVÉ : la Forge n'a pas accepté la route joker sans TLS (${(await page.locator('dialog.modale[open]').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200)}) — le joker en texte n'est pas joué ici`);
    }

    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
