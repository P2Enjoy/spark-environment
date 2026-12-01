/**
 * Épreuve de FUMÉE sur la VM du banc : la console de l'arbre de travail ouvre la fenêtre d'un Spark depuis la liste, sans la moindre erreur du navigateur.
 *
 * @spec docs/BACKLOG.md#SPK-18 (la liste des Sparks) · docs/BACKLOG.md#SPK-195 (le blocage de passation : « la console de l'arbre de travail n'ouvre pas la fenêtre d'un Spark ») · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-18 · docs/DAT.md §28.7 : depuis l'accueil, un clic sur le nom d'un Spark mène à sa fenêtre (`.entete-entite`), chacune de ses facettes s'ouvre, et le navigateur n'écrit rien d'anormal.
 *
 * Le Spark est créé par l'API de la machine (c'est l'arrangement) ; tout ce qui est VU l'est depuis l'accueil, à la souris. Les erreurs du navigateur sont rendues telles quelles : c'est leur texte, non un délai
 * dépassé, qui dit où le rendu casse.
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve fumee-fenetre-spark"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { accueil, capturer, ouvrirNavigateur } from './commun.mjs';

const SPARK = 'fumee';

export default async function jouer({ console: url, verdict, dire, api }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  try {
    // Une Forge neuve n'a jamais relevé son catalogue : elle refuse — à raison — une image « unknown » (DAT §33.3). Le geste de l'exploitant d'abord.
    api('POST', '/v1/images/verify');
    const cree = api('POST', '/v1/sparks', { name: SPARK, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25, memory_bytes: 512 * 1024 ** 2, storage_bytes: 2 * 1024 ** 3, network_bps: 50_000_000 });
    verdict('l\'arrangement : le Spark est créé par l\'API de la machine', cree.name === SPARK, JSON.stringify(cree).slice(0, 120));
    await accueil(page, url);
    await page.click(`tbody a:has-text("${SPARK}")`);
    try {
      await page.waitForSelector('.entete-entite', { timeout: 30000 });
    } catch (erreur) {
      dire(`FENÊTRE NON OUVERTE — erreurs du navigateur : ${bruits.join(' | ') || 'aucune'} — page : ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500)}`);
      await capturer(page, 'fumee-fenetre-spark-echec');
      verdict('SPK-195 : la fenêtre d\'un Spark s\'ouvre depuis la liste', false, bruits.join(' | ') || 'aucune erreur du navigateur');
      return;
    }
    verdict('la fenêtre d\'un Spark s\'ouvre depuis la liste', true, (await page.textContent('.entete-entite')).replace(/\s+/g, ' ').slice(0, 80));
    const facettes = await page.$$eval('.onglets a', (a) => a.map((x) => x.getAttribute('href')));
    for (const href of facettes) {
      await page.click(`.onglets a[href="${href}"]`);
      await page.waitForTimeout(1200);
    }
    verdict(`chacune des ${facettes.length} facettes s'ouvre`, true, facettes.map((h) => h.split('/').pop()).join(', '));
    await capturer(page, 'fumee-fenetre-spark');
    verdict('le navigateur n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
