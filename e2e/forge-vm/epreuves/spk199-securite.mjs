/**
 * Épreuve sur la VM du banc : l'onglet « Sécurité » de la Forge, depuis l'accueil, au clavier et à la souris.
 *
 * @spec docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 · docs/DESIGN_SYSTEM_APP.md SPK-DS-61 · CLAUDE.md §10, §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 : une Forge jamais analysée le dit ; « Analyse rapide » au CLAVIER
 *       lance l'unité, l'onglet suit l'analyse puis montre « rien à signaler » ; le fichier EICAR posé dans une cellule,
 *       « Analyse complète » à la SOURIS : l'analyse en cours se dit, les deux gestes sont désactivés avec leur raison, une
 *       requête directe est refusée en 409 ; le rapport montre la détection, attribuée au Spark ; un ancien rapport s'ouvre
 *       au clavier ; chaque demande est au journal (`forge.scan`).
 * @verifies docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.6 : le rapport lu par l'écran est celui que l'analyseur a écrit.
 *
 * Ce qu'un LOCATAIRE fait — déposer un fichier dans sa cellule — passe par `incus exec` : le produit ne le propose pas.
 * Le fichier EICAR est la chaîne de test que tout antivirus reconnaît, gardée en base64.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk199-securite"
 *   À jouer sur une machine FRAÎCHE : l'épreuve suppose « une Forge jamais analysée », et rougit (quatre verdicts, mesuré le 2026-12-01) si elle suit `spk198-analyse` dans le même démarrage,
 *   qui laisse une analyse complète et l'EICAR détecté.
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { accueil, capturer, ouvrirNavigateur } from './commun.mjs';

const SPARK = 'temoin';
const EICAR_B64 = 'WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=';
const EICAR_CHEMIN = '/root/spk199-eicar.com';
const DERNIERE = '[data-securite-derniere]';

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const dans = (cmd) => ssh(`sudo incus exec ${SPARK} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`, { tolerer: true, delai: 120 });
  const derniere = async () => (await page.textContent(DERNIERE).catch(() => '')) ?? '';
  try {
    await jusqua('freshclam a téléchargé les signatures',
      () => ssh('sudo sh -c "test -s /var/lib/clamav/daily.cvd || test -s /var/lib/clamav/daily.cld"', { tolerer: true }).code === 0,
      { delai: 1200, pas: 15 });

    // --- 1. Depuis l'accueil : Forge, puis l'onglet Sécurité, à la souris ----------------------------------------------------
    await accueil(page, url);
    await page.click('nav a[href="#/forge"]');
    await page.click('.onglet[href="#/forge/securite"]');
    await page.waitForSelector('.onglet[href="#/forge/securite"][aria-current="page"]', { timeout: 20000 });
    await page.waitForSelector(DERNIERE, { timeout: 60000 });
    verdict('§79.7 : une Forge jamais analysée le dit, et offre les deux gestes',
      /jamais analysée/.test(await derniere()) && await page.locator('[data-action="analyser"]').count() === 2,
      (await derniere()).replace(/\s+/g, ' '));
    await capturer(page, 'spk199-jamais-analysee', { hauteur: 1200 });

    // --- 2. « Analyse rapide » au CLAVIER ----------------------------------------------------------------------------------
    await page.focus('[data-action="analyser"][data-type="rapide"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#securite-lancee', { timeout: 60000 });
    verdict('§79.7 : la console dit l’analyse lancée, et lui donne le focus',
      await page.evaluate(() => document.activeElement?.id === 'securite-lancee'), await page.textContent('#securite-lancee'));
    await page.waitForFunction((sel) => /rien à signaler|détection|échec/.test(document.querySelector(sel)?.textContent ?? ''),
      DERNIERE, { timeout: 600000 });
    verdict('§79.7 : l’onglet suit l’analyse et montre son rapport, sans geste : rien à signaler sur une Forge neuve',
      /rien à signaler/.test(await derniere()) && /lancée depuis la console/.test(await derniere()), (await derniere()).replace(/\s+/g, ' '));
    await capturer(page, 'spk199-rapide-propre', { hauteur: 1600 });

    // --- 3. Un locataire dépose EICAR ; « Analyse complète » à la SOURIS ---------------------------------------------------
    dans(`echo ${EICAR_B64} | base64 -d > ${EICAR_CHEMIN}`);
    await page.click('[data-action="analyser"][data-type="complete"]');
    await page.waitForSelector('.avertissement[aria-busy="true"]', { timeout: 120000 });
    const desactives = await page.locator('[data-action="analyser"][disabled]').count();
    verdict('§79.7, §9.9 : pendant l’analyse, les deux gestes sont PRÉSENTS, désactivés, et disent pourquoi',
      desactives === 2 && /attendez son rapport/.test(await page.textContent('#securite-indisponible')), `${desactives} désactivés`);
    await capturer(page, 'spk199-en-cours', { hauteur: 1400 });
    // CLAUDE.md §10 : la règle se prouve en contournant l'écran.
    const direct = await fetch(new URL('/api/forge/analyses', url), { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ server: 'forge-vm', type: 'rapide' }) });
    verdict('§79.7 : une requête DIRECTE pendant l’analyse est refusée en 409', direct.status === 409,
      `${direct.status} ${(await direct.text()).slice(0, 120)}`);

    // --- 4. Le rapport de l'analyse complète ---------------------------------------------------------------------------------
    await page.waitForFunction((sel) => /détection|échec/.test(document.querySelector(sel)?.textContent ?? ''),
      DERNIERE, { timeout: 5400000, polling: 5000 });
    const ligne = page.locator('#titre-detections ~ .tableau-enveloppe tbody tr').first();
    const texteLigne = ((await ligne.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ');
    verdict('§79.7 : la détection se lit d’abord, attribuée au Spark, avec son chemin dans la cellule et sa signature',
      /détection/.test(await derniere()) && texteLigne.includes(SPARK) && texteLigne.includes(EICAR_CHEMIN) && /Eicar/i.test(texteLigne),
      texteLigne);
    await page.click('#titre-constats ~ details summary');
    await capturer(page, 'spk199-detection', { hauteur: 2400 });
    await capturer(page, 'spk199-detection-mobile', { largeur: 390, hauteur: 2800 });
    verdict('à 390 px la page ne défile pas horizontalement',
      !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)), '390 px');
    await page.setViewportSize({ width: 1440, height: 1000 });

    // --- 5. Un ancien rapport s'ouvre au CLAVIER ----------------------------------------------------------------------------
    await page.focus('[data-action="ouvrir-rapport"]');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /analyse rapide/.test(document.querySelector('#titre-rapport')?.textContent ?? ''), undefined,
      { timeout: 30000 });
    verdict('§79.7 : un ancien rapport s’ouvre au clavier, et son titre reçoit le focus',
      await page.evaluate(() => document.activeElement?.id === 'titre-rapport'), await page.textContent('#titre-rapport'));

    // --- 6. Les effets côté serveur ----------------------------------------------------------------------------------------
    const journal = (api('GET', '/v1/audit')?.entries ?? []).filter((e) => e.action === 'forge.scan');
    const types = journal.map((e) => (typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload)?.scan_type).sort();
    verdict('§79.7 : chaque demande est au journal, `forge.scan`, avec son type', types.join(',') === 'complete,rapide',
      JSON.stringify(journal.map((e) => [e.result, e.payload, e.actor])));
    verdict('le fichier détecté n’a pas été touché', dans(`test -s ${EICAR_CHEMIN} && echo present`).sortie === 'present', 'présent');
    verdict('aucune erreur dans la console du navigateur', bruits.length === 0, bruits.join(' | ').slice(0, 300) || 'aucune');
    dire(`captures : spk199-jamais-analysee, -rapide-propre, -en-cours, -detection, -detection-mobile`);
  } finally {
    await navigateur.close();
  }
}
