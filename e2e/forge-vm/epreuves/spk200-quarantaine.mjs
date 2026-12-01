/**
 * Épreuve sur la VM du banc : la quarantaine d'un fichier détecté, et sa restauration, depuis l'onglet « Sécurité ».
 *
 * @spec docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8 · docs/DESIGN_SYSTEM_APP.md SPK-DS-62 · CLAUDE.md §10, §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8 : le fichier EICAR détecté par `spk199-securite` est mis en
 *       quarantaine à la SOURIS puis confirmé au CLAVIER : il quitte la cellule ; il se restaure à l'identique (contenu,
 *       propriétaire, mode) ; un chemin occupé refuse la restauration sans rien écraser ; un fichier modifié depuis
 *       l'analyse n'est pas déplacé ; chaque geste est au journal, demande puis issue.
 *
 * Se joue APRÈS `spk199-securite`, dans le même passage du banc : elle reprend son rapport.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk199-securite,spk200-quarantaine"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { accueil, capturer, ouvrirNavigateur } from './commun.mjs';

const SPARK = 'temoin';
const CHEMIN = '/root/spk199-eicar.com';

export default async function jouer({ verdict, dire, ssh, api, console: url }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const dans = (cmd) => ssh(`sudo incus exec ${SPARK} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`, { tolerer: true, delai: 120 });
  const empreinte = () => dans(`stat -c "%u:%g %a" ${CHEMIN} 2>/dev/null; sha256sum ${CHEMIN} 2>/dev/null | cut -c1-64`).sortie;
  const issue = async () => (await page.textContent('#issue-quarantaine', { timeout: 120000 }).catch(() => '')) ?? '';
  const ouvrirSecurite = async () => {
    await accueil(page, url);
    await page.click('nav a[href="#/forge"]');
    await page.click('.onglet[href="#/forge/securite"]');
    await page.waitForSelector('[data-securite-derniere]', { timeout: 60000 });
    await page.waitForSelector('#titre-detections', { timeout: 60000 });
  };
  try {
    const avant = empreinte();
    await ouvrirSecurite();

    // --- 1. Mettre en quarantaine : le bouton à la souris, la confirmation au clavier ---------------------------------
    await page.click('[data-action="demander-quarantaine"]');
    await page.waitForSelector('[data-action="confirmer-quarantaine"]');
    verdict('§79.8 : la confirmation nomme le fichier et prend le focus',
      /spk199-eicar\.com/.test(await page.textContent('#titre-confirmation-quarantaine'))
        && await page.evaluate(() => document.activeElement?.dataset?.action === 'confirmer-quarantaine'), 'focus sur le geste');
    await capturer(page, 'spk200-confirmation', { hauteur: 1600 });
    await page.keyboard.press('Enter');
    await page.waitForSelector('#issue-quarantaine.succes', { timeout: 120000 });
    verdict('§79.8 : le fichier a quitté la cellule', dans(`test -e ${CHEMIN} || echo absent`).sortie === 'absent', await issue());
    verdict('§79.8 : l’écran le relit — « en quarantaine » sur la détection, et la section Quarantaine le liste',
      /en quarantaine/.test(await page.textContent('#titre-detections ~ .tableau-enveloppe'))
        && /spk199-eicar\.com/.test(await page.textContent('#titre-quarantaine ~ ul')), 'relu');
    await capturer(page, 'spk200-en-quarantaine', { hauteur: 2000 });
    await capturer(page, 'spk200-en-quarantaine-mobile', { largeur: 390, hauteur: 2600 });
    verdict('à 390 px la page ne défile pas horizontalement',
      !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)), '390 px');
    await page.setViewportSize({ width: 1440, height: 1000 });

    // --- 2. Un chemin occupé refuse la restauration, sans rien écraser ------------------------------------------------
    dans(`echo occupant > ${CHEMIN}`);
    await page.click('[data-action="demander-restauration"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#issue-quarantaine.refus', { timeout: 120000 });
    verdict('§79.8 : un chemin occupé refuse la restauration, et rien n’est écrasé',
      /occupe déjà/.test(await issue()) && dans(`cat ${CHEMIN}`).sortie === 'occupant', await issue());
    await capturer(page, 'spk200-restauration-refusee', { hauteur: 1800 });
    dans(`rm -f ${CHEMIN}`);

    // --- 3. Restaurer à l'identique -------------------------------------------------------------------------------
    await page.click('[data-action="demander-restauration"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#issue-quarantaine.succes', { timeout: 120000 });
    const apres = empreinte();
    verdict('§79.8 : restauré à l’identique — propriétaire, mode et contenu', apres === avant && apres.length > 64,
      `avant « ${avant.replace(/\s+/g, ' ')} » · après « ${apres.replace(/\s+/g, ' ')} »`);
    verdict('§79.8 : la section Quarantaine disparaît quand elle est vide', await page.locator('#titre-quarantaine').count() === 0, 'absente');

    // --- 4. Un fichier modifié depuis l'analyse ne se déplace pas ------------------------------------------------------
    dans(`echo modifie >> ${CHEMIN}`);
    await page.click('[data-action="demander-quarantaine"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#issue-quarantaine.refus', { timeout: 120000 });
    verdict('§79.8 : un fichier qui a changé depuis l’analyse n’est pas déplacé',
      /a changé/.test(await issue()) && dans(`test -e ${CHEMIN} && echo present`).sortie === 'present', await issue());

    // --- 5. Le journal ------------------------------------------------------------------------------------------------
    const lignes = (api('GET', '/v1/audit')?.entries ?? []).filter((e) => e.action.startsWith('forge.quarantine'));
    const vu = lignes.map((e) => `${e.action}:${e.result}`).sort();
    verdict('§79.8 : chaque geste est au journal, demande puis issue',
      vu.filter((l) => l === 'forge.quarantine:ok').length === 3 && vu.includes('forge.quarantine:error')
        && vu.includes('forge.quarantine_restore:error') && vu.filter((l) => l === 'forge.quarantine_restore:ok').length === 3,
      vu.join(', '));
    verdict('aucune erreur dans la console du navigateur', bruits.length === 0, bruits.join(' | ').slice(0, 300) || 'aucune');
    dire('captures : spk200-confirmation, -en-quarantaine, -en-quarantaine-mobile, -restauration-refusee');
  } finally {
    await navigateur.close();
  }
}
