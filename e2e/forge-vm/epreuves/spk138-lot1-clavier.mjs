/**
 * Épreuve sur la VM du banc : les trois degrés de navigation s'atteignent au clavier, et annoncent où l'on est — le parcours que la pile factice faisait rougir « une fois sur deux
 * campagnes » (rapport d'incohérences du 2026-09-30), absorbé par SPK-138 et rejoué ici contre la machine (DAT §28.8, phase 3, lot 1).
 *
 * @spec docs/BACKLOG.md#SPK-138 · docs/DAT.md §28.8 (phase 3 : les parcours migrent par lots) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-138 · docs/DAT.md §28.8 : le parcours « les trois degrés s'atteignent au clavier, et annoncent où l'on est », contre une Forge réelle.
 * @verifies docs/DESIGN_SYSTEM.md §22 (accessibilité clavier : focus visible, destination courante annoncée par `aria-current`)
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk138-lot1-clavier"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { accueil, capturer, ouvrirNavigateur } from './commun.mjs';

export default async function jouer({ console: url, verdict }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const focus = () => page.evaluate(() => document.activeElement?.getAttribute('href'));
  const jusquA = async (cible) => {
    let atteint = null;
    for (let i = 0; i < 25 && atteint !== cible; i += 1) {
      await page.keyboard.press('Tab');
      atteint = await focus();
    }
    return atteint;
  };
  try {
    await accueil(page, url);

    // Degré 1 — la barre latérale : la destination courante est annoncée.
    const destination = await page.evaluate(() => document.querySelector('.laterale a[aria-current="page"]')?.getAttribute('href'));
    verdict('degré 1 : la destination courante (« Sparks ») est annoncée par aria-current', destination === '#/sparks', String(destination));

    // Degré 2 — l'onglet de la Forge, atteint par le clavier.
    const forge = await jusquA('#/forge');
    verdict('degré 2 : la destination « Forge » est atteignable à la touche Tab', forge === '#/forge', String(forge));
    await page.keyboard.press('Enter');
    // `.onglets` existe AUSSI dans la liste des Sparks (les onglets de projets) : c'est l'onglet de la Forge qu'on attend, sinon les Tab suivants parcourraient encore la liste.
    await page.waitForSelector('.onglet[href="#/forge/images"]', { timeout: 30000 });

    // Degré 3 — un onglet de la Forge, atteint par le clavier.
    const images = await jusquA('#/forge/images');
    verdict('degré 3 : l\'onglet « Images » est atteignable à la touche Tab', images === '#/forge/images', String(images));
    await page.keyboard.press('Enter');
    await page.waitForSelector('#titre-catalogue', { timeout: 30000 });
    const onglet = await page.evaluate(() => document.querySelector('.onglet[aria-current="page"]')?.getAttribute('href'));
    const laterale = await page.evaluate(() => document.querySelector('.laterale a[aria-current="page"]')?.getAttribute('href'));
    verdict('deux degrés, deux indications, sans conflit : l\'onglet courant est « Images », la destination reste « Forge »', onglet === '#/forge/images' && laterale === '#/forge', `${onglet} · ${laterale}`);
    // Le focus se VOIT : l'élément actif a un contour (DESIGN_SYSTEM §22), ce que le seul `href` ne dit pas.
    await page.keyboard.press('Shift+Tab');
    const contour = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return `${s.outlineStyle} ${s.outlineWidth} ${s.boxShadow !== 'none' ? 'ombre' : ''}`.trim(); });
    verdict('le focus clavier est VISIBLE (un contour ou une ombre sur l\'élément actif)', !/^none 0px\s*$/.test(contour), contour);
    await capturer(page, 'spk138-vm-clavier-degres');
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
