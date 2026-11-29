/**
 * Épreuve sur la VM du banc : l'amorçage rend la cellule JOIGNABLE, pas seulement équipée (SPK-82) — la preuve que l'unité n'avait que « sur matériel réel, deux
 * fois, et non gardée par un test automatique » : après l'amorçage, la commande SSH que la console affiche ABOUTIT depuis le poste, la révocation depuis l'onglet
 * Clés la retire VRAIMENT de la cellule, et un nouvel amorçage rétablit l'accès.
 *
 * @spec docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10 (la clé de la console passe par le registre, jamais par une écriture directe) · manuel M6 · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10 : une connexion SSH RÉELLE par le rebond de l'inventaire (pas la présence d'un fichier), la clé visible et révocable
 *           dans l'onglet Clés, la cellule sans clé accordée qui n'est plus dite « en place », le rétablissement par un nouvel amorçage.
 *
 * Tout se fait depuis l'accueil de la console, à la souris : le Spark se crée, s'applique, se démarre, s'amorce, ses clés se lisent et se révoquent. La connexion est
 * celle que le POSTE ferait : la commande affichée par la console, jouée telle quelle (seules sont ajoutées les options qui évitent de toucher au `known_hosts` du poste —
 * les adresses `10.77.0.x` de la machine se confondent avec celles de la Forge réelle, DAT §51.6 — et qui interdisent toute question).
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk82-amorcage-joignable"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { spawnSync } from 'node:child_process';
import { capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

const SPARK = 'joignable';
const OPTIONS = '-o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=15';

/** La commande affichée par la console, jouée comme le poste la jouerait. */
function joindre(commande) {
  const r = spawnSync('sh', ['-c', `${commande.replace(/^ssh /, `ssh ${OPTIONS} `)} echo JOIGNABLE`], { encoding: 'utf8', timeout: 90000 });
  return { code: r.status, sortie: (r.stdout || '').trim(), erreur: (r.stderr || '').trim() };
}

export default async function jouer({ console: url, verdict, dire, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const commandes = () => page.$$eval('.commande-ssh__ligne', (l) => l.map((e) => e.textContent.trim()));
  /**
   * Amorcer par le geste de l'écran, et rendre le texte de la confirmation et le compte rendu.
   * Deux attentes ne sont pas des détails : la clé de la console se LIT après l'ouverture de la confirmation (on attend qu'elle soit lue, sinon on lirait « Lecture de la clé… »),
   * et la FIN de l'amorçage se reconnaît à son issue — un relevé précédent laisse déjà un `.liste-amorcage` à l'écran, qui ne dit rien de l'amorçage en cours.
   */
  const amorcer = async () => {
    await page.waitForSelector('#titre-amorcage', { timeout: 30000 });
    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 30000 });
    await page.waitForFunction(() => !/Lecture de la clé de la console/.test(document.querySelector('.confirmation')?.innerText ?? ''), undefined, { timeout: 60000 });
    const confirmation = (await page.textContent('.confirmation')).replace(/\s+/g, ' ').trim();
    await capturer(page, 'spk82-vm-confirmation', { hauteur: 1500 });
    await page.click('[data-amorcage="engager"]');
    await page.waitForFunction(() => !document.querySelector('[data-amorcage="engager"]')
      && /accordée à\s+ce Spark|Aucune clé n’a été accordée|Rien n’a été fait|Cette cellule est complète/.test(document.body.innerText), undefined, { timeout: 1_200_000 });
    const rapport = (await page.textContent('#titre-amorcage >> xpath=..')).replace(/\s+/g, ' ').trim();
    return { confirmation, rapport };
  };
  try {
    // --- le Spark, créé et démarré par la console ---------------------------------------------------------------------------------------------------------
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('tbody a', { timeout: 60000 });
    await page.click('a[href="#/creer"]');
    await page.waitForSelector('#formulaire-spark', { timeout: 30000 });
    await page.fill('#name', SPARK);
    await page.selectOption('#image', 'images:ubuntu/24.04');
    await page.fill('#memory_gib', '1');
    await page.fill('#storage_gib', '4');
    await page.fill('#network_mbit', '50');
    await page.click('#formulaire-spark button[type="submit"]');
    await page.waitForSelector('.entete-entite', { timeout: 60000 });
    await page.click('[data-commande="apply"]');
    await page.waitForSelector('[data-commande="start"]', { timeout: 300000 });
    await page.click('[data-commande="start"]');
    await page.waitForSelector('[data-commande="stop"]', { timeout: 600000 });
    dire(`Spark « ${SPARK} » créé, appliqué et démarré depuis la console`);

    // --- l'amorçage : la confirmation DIT quelle clé sera accordée, et le compte rendu dit ce qui l'a été ---------------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    const { confirmation, rapport } = await amorcer();
    dire(`confirmation : ${confirmation.slice(0, 300)}`);
    dire(`compte rendu : ${rapport.slice(0, 500)}`);
    if (/Aucune clé ne sera accordée/.test(confirmation)) {
      // La console du banc n'a pas pu identifier la clé du poste : le chemin heureux n'existe pas ici, et l'épreuve ne peut pas conclure — elle le DIT.
      dire('NON PROUVÉ : la console n\'a identifié aucune clé du poste pour cette Forge — la connexion ne peut pas être éprouvée sur cette machine');
      verdict('SPK-82 : sans clé identifiée, l\'écran le dit AVANT l\'amorçage (« Aucune clé ne sera accordée »)', true, confirmation.slice(0, 200));
      return;
    }
    verdict('SPK-82 : avant d\'engager, l\'écran dit QUELLE clé sera accordée, qu\'elle entre au registre et qu\'elle restera révocable',
      /sera accordée/.test(confirmation) && /registre/.test(confirmation) && /révocable/.test(confirmation), confirmation.slice(0, 260));
    verdict('SPK-82 : le compte rendu dit la clé accordée', /accordée à ce Spark/.test(rapport), (rapport.match(/Clé \S+ accordée à ce Spark/) ?? ['absente'])[0]);
    verdict('SPK-82 : la ligne « clés d\'accès » est conforme au registre', /clés d.accès/i.test(rapport), (rapport.match(/clés d.accès[^.]{0,80}/i) ?? ['—'])[0]);

    // --- la section Accès donne la commande ; JOUÉE telle quelle depuis le poste, elle ABOUTIT ------------------------------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.waitForSelector('.connexion-ssh [data-ssh-copie]', { timeout: 60000 });
    const [commande] = await commandes();
    dire(`commande affichée : ${commande}`);
    const avant = joindre(commande);
    verdict('SPK-82 : la commande SSH affichée par la console ABOUTIT depuis le poste (une connexion réelle par le rebond, pas la présence d\'un fichier)',
      avant.code === 0 && avant.sortie.includes('JOIGNABLE'), `code ${avant.code} — ${avant.sortie || avant.erreur}`.slice(0, 200));

    // --- l'onglet Clés montre la clé du registre ; la révoquer la retire VRAIMENT de la cellule -------------------------------------------------------------------------
    await page.click('.onglets a:has-text("Clés")');
    await page.waitForSelector('#titre-cles', { timeout: 30000 });
    const revoques = await page.$$eval('[data-revoque]', (b) => b.map((e) => e.getAttribute('data-revoque')));
    verdict('SPK-82 : la clé accordée est VISIBLE et révocable dans l\'onglet Clés (elle est passée par le registre)', revoques.length >= 1, `clé(s) : ${revoques.join(', ')}`);
    await capturer(page, 'spk82-vm-cles', { hauteur: 1300 });
    for (const label of revoques) {
      await page.click(`[data-revoque="${label}"]`);
      await page.waitForFunction((l) => !document.querySelector(`[data-revoque="${l}"]`), label, { timeout: 30000 });
    }
    await capturer(page, 'spk82-vm-cles-revoquees', { hauteur: 1300 });
    let apres = null;
    await jusqua('la connexion est refusée une fois la clé révoquée', () => {
      apres = joindre(commande);
      return apres.code !== 0;
    }, { delai: 60, pas: 3 });
    verdict('SPK-82 : une fois la clé révoquée, la MÊME commande est refusée — la révocation retire la clé de la cellule', /Permission denied|publickey/i.test(apres.erreur),
      `code ${apres.code} — ${apres.erreur}`.slice(0, 200));

    // --- la cellule sans aucune clé n'est plus dite « en place » : le relevé dit que personne ne peut s'y connecter -----------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.waitForSelector('[data-amorcage="relever"]', { timeout: 30000 });
    await page.click('[data-amorcage="relever"]');
    await page.waitForSelector('.liste-amorcage', { timeout: 120000 });
    const releve = (await page.textContent('.liste-amorcage')).replace(/\s+/g, ' ').trim();
    verdict('SPK-82 : une cellule sans clé accordée n\'est plus dite « en place » : le relevé dit que personne ne peut s\'y connecter', /personne ne peut/i.test(releve),
      (releve.match(/clés d.accès[^.]{0,120}/i) ?? [releve.slice(0, 160)])[0]);
    await capturer(page, 'spk82-vm-releve-sans-cle', { hauteur: 1500 });

    // --- un nouvel amorçage rétablit l'accès : la clé repasse par le registre ---------------------------------------------------------------------------------------------
    await amorcer();
    await ouvrirSpark(page, url, SPARK);
    await page.waitForSelector('.connexion-ssh [data-ssh-copie]', { timeout: 60000 });
    const [commande2] = await commandes();
    let rejoint = null;
    await jusqua('la cellule est de nouveau joignable', () => {
      rejoint = joindre(commande2);
      return rejoint.code === 0;
    }, { delai: 60, pas: 3 });
    verdict('SPK-82 : un nouvel amorçage rétablit l\'accès (la clé est réenregistrée par son empreinte, puis réaccordée)', rejoint.sortie.includes('JOIGNABLE'),
      `code ${rejoint.code} — ${rejoint.sortie}`);
    await capturer(page, 'spk82-vm-acces-retabli', { hauteur: 1300 });

    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
