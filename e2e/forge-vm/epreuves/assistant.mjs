/**
 * Ce que partagent les épreuves de l'assistant « Installer cette Forge » (SPK-68), jouées sur une machine NUE (`--nue`).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50 (l'assistant : diagnostic, plan, engagement, exécuteur) · docs/DESIGN_SYSTEM_APP.md SPK-DS-12 · CLAUDE.md §15 bis, §16
 *
 * Le parcours est celui d'un exploitant : l'accueil de la console, l'onglet Forge, le bouton « Diagnostiquer la Forge ». Rien n'est atteint par une adresse.
 * Le verrou des épreuves lourdes est tenu par le banc, qui importe l'épreuve (le reprendre ici est sans effet).
 */
import { prendreLeVerrou } from '../../verrou.mjs';

prendreLeVerrou();

/** Les gestes de l'assistant pour une page et une console données. */
export function assistant({ page, url, dire, jusqua }) {
  const panneau = () => page.locator('section:has(#titre-installation)').first();
  const texte = async () => (await panneau().innerText()).replace(/\s+/g, ' ').trim();
  return {
    texte,
    /** Depuis l'accueil, par un clic : l'onglet Forge, où le panneau est offert dès que SSH répond. */
    async ouvrir() {
      await page.setViewportSize({ width: 1440, height: 1200 });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('nav a[href="#/forge"]', { timeout: 60000 });
      await page.click('nav a[href="#/forge"]');
      await page.waitForSelector('[data-action="diagnostiquer-forge"]', { timeout: 120000 });
    },
    /** Le diagnostic (lecture seule), puis le plan composé depuis les valeurs de la machine. La VM a 6 Gio : le plafond ARC et la réserve mémoire sont ramenés à 1 Gio. */
    async composerLePlan() {
      await page.click('[data-action="diagnostiquer-forge"]');
      await page.waitForSelector('#formulaire-plan-forge', { timeout: 240000 });
      await page.fill('input[name=arcMaxGib]', '1');
      await page.fill('input[name=memoryReserveGib]', '1');
      await page.click('#formulaire-plan-forge button[type="submit"]');
      // L'issue du plan : le plan VÉRIFIÉ, ou le refus qui précède le formulaire. Attendre un `[role="alert"]` quelconque rendait le plan avant qu'il soit composé.
      await page.waitForSelector('#titre-plan-valide, div.refus + #formulaire-plan-forge', { timeout: 240000 });
    },
    /**
     * Attendre l'issue d'une tentative — prête, arrêtée sur un échec, interrompue — en disant où elle en est.
     * `differenteDe` : le compte rendu d'une tentative PRÉCÉDENTE, encore à l'écran quand on engage une reprise — l'issue d'avant n'est pas celle d'après.
     */
    async attendreLaFin(libelle, { differenteDe = null } = {}) {
      let dernier = '';
      await jusqua(libelle, async () => {
        const titre = await page.locator('#titre-execution-forge').first().innerText().catch(() => '');
        const rows = (await page.locator('.installation__execution ol').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (rows !== dernier) { dernier = rows; dire(`  progression : ${titre} — ${rows.slice(0, 260)}`); }
        if (differenteDe !== null && rows === differenteDe) return null;
        return /Forge prête|arrêtée sur un échec|interrompue/.test(titre) ? titre : null;
      }, { delai: 1500, pas: 2 });
      return page.locator('#titre-execution-forge').first().innerText();
    },
  };
}
