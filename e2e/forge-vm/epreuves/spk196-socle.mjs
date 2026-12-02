/**
 * Épreuve sur la VM du banc : le socle de sortie de la Forge se modifie depuis l'onglet « Sortie », à la souris et au clavier,
 * sur Incus RÉEL — et la modification atteint une cellule EN MARCHE, sans la redémarrer (la mesure M6).
 *
 * @spec docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16 (le socle se modifie ; seule l'ACL `spark-socle` est reposée) · manuel M16 · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.3 (M6) : une règle ajoutée au socle OUVRE une destination à une cellule déjà en marche, retirée elle la REFUSE de
 *           nouveau, la cellule gardant le même processus ; `incus network acl show spark-socle` et `/etc/spark/firewall` suivent.
 * @verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.2 : un Spark filtré ET protégé retient l'ouverture du socle — le refus du SERVEUR, qui nomme le Spark, s'affiche dans la
 *           modale avec la saisie gardée — et ne retient pas un retrait, confirmé en nommant la protection, qui n'est pas levée.
 * @verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.4 · docs/DESIGN_SYSTEM_APP.md SPK-DS-63 : l'onglet se parcourt au clavier (la modale rend le focus à son déclencheur),
 *           les états sont écrits, et la liste tient à 390 px.
 *
 * L'arrangement — un Spark filtré, en marche — se fait par l'API de la VM, comme `spk195-sortie` ; tout ce qui est l'objet de l'unité se fait depuis l'accueil de la console, à la souris
 * et au clavier : l'onglet « Sortie » de la Forge s'atteint par la barre latérale, puis par ses onglets, et la protection d'un Spark s'arme dans sa fenêtre.
 * Les destinations hors socle sont des écouteurs du poste, joints par `10.0.2.2` (comme `spk195-sortie`).
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk196-socle"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { createServer as serveurTcp } from 'node:net';
import { attendreTexte, capturer, ouvrirNavigateur } from './commun.mjs';

const SPARK = 'epreuve-socle';
const POSTE = '10.0.2.2';
const PORT_A = 18601;
const PORT_B = 18602;
const MOT_PROTECTION = 'protection-du-banc';

function ecouter(port) {
  const tenues = new Set();
  const serveur = serveurTcp((s) => { tenues.add(s); s.on('close', () => tenues.delete(s)); s.on('error', () => {}); });
  return new Promise((ok, ko) => {
    serveur.once('error', ko);
    serveur.listen(port, '127.0.0.1', () => ok({
      fermer: () => new Promise((fin) => { for (const s of tenues) s.destroy(); serveur.close(() => fin()); }),
    }));
  });
}

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const sh = (commande, delai = 120) => ssh(commande, { tolerer: true, delai });
  /** Une connexion TCP ouverte PAR LA CELLULE vers un écouteur du poste : `ouverte`, `refusée` (le filtre), ou `expirée`. */
  const tcp = (port) => {
    const r = sh(`sudo incus exec ${SPARK} -- bash -c 'd=$(date +%s%N); `
      + `timeout 8 bash -c "exec 3<>/dev/tcp/${POSTE}/${port}" 2>/dev/null; c=$?; `
      + `echo "$c $(( ($(date +%s%N) - d) / 1000000 ))"'`, 60);
    const [code, ms] = r.sortie.trim().split(/\s+/).map(Number);
    const issue = code === 0 ? 'ouverte' : code === 124 ? 'expirée' : 'refusée';
    dire(`TCP ${SPARK} → ${POSTE}:${port} : ${issue} (code ${code}, ${ms} ms)`);
    return issue;
  };
  const pid = () => sh(`sudo incus info ${SPARK} | grep -i '^PID'`).sortie.trim();
  const ecouteurs = [await ecouter(PORT_A), await ecouter(PORT_B)];
  const { navigateur, page, bruits } = await ouvrirNavigateur();

  /** La Forge, atteinte PAR LA BARRE LATÉRALE, puis son onglet « Sortie » — jamais par l'adresse. */
  const ongletSortie = async () => {
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('.onglet[href="#/forge/sortie"]', { timeout: 30000 });
    await page.click('.onglet[href="#/forge/sortie"]');
    await page.waitForSelector('#titre-socle-forge', { timeout: 30000 });
    await page.waitForFunction(() => !/Lecture du socle/.test(document.querySelector('.principal')?.innerText ?? ''), undefined, { timeout: 30000 });
  };
  const texte = async () => (await page.innerText('.principal')).replace(/\s+/g, ' ');
  const lignes = () => page.$$eval('[data-socle-regle]', (l) => l.map((e) => e.querySelector('.technique')?.textContent.trim()));

  try {
    // --- l'ARRANGEMENT : un Spark filtré, en marche. Par l'API de la VM (comme `spk195-sortie`) : le Spark n'est pas l'objet de l'unité, l'onglet l'est ----------
    dire(`relevé du catalogue : ${JSON.stringify(api('POST', '/v1/images/verify')).slice(0, 120)}`);
    api('POST', '/v1/forge/sync');
    const cree = api('POST', '/v1/sparks', { name: SPARK, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25,
                                             memory_bytes: 1024 ** 3, storage_bytes: 4 * 1024 ** 3, network_bps: 50_000_000 });
    dire(`création : ${JSON.stringify(cree).slice(0, 120)}`);
    dire(`application : ${JSON.stringify(api('POST', `/v1/sparks/${SPARK}/apply`)).slice(0, 120)}`);
    dire(`démarrage : ${JSON.stringify(api('POST', `/v1/sparks/${SPARK}/start`)).slice(0, 120)}`);
    await jusqua(`« ${SPARK} » est en marche`, () => api('GET', `/v1/sparks/${SPARK}`).state === 'running', { delai: 120, pas: 3 });
    // Tout ce qui SUIT se fait depuis l'accueil de la console, à la souris et au clavier.
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('tbody a', { timeout: 60000 });
    dire(`Spark « ${SPARK} » créé, appliqué et démarré (arrangement) — l'accueil de la console le liste`);
    const processusAvant = pid();
    dire(`processus de la cellule : ${processusAvant}`);

    // --- l'onglet « Sortie » : le socle d'origine, ce qu'il gouverne, l'état avant tout geste -------------------------------------------------------------
    await ongletSortie();
    const avant = await lignes();
    verdict('SPK-196 : l\'onglet « Sortie » de la Forge se lit depuis la barre latérale ; le socle d\'origine porte ses quatre sorties',
      avant.length === 4 && ['tcp 22', 'tcp 80', 'tcp 443', 'icmp'].every((l) => avant.includes(l)), JSON.stringify(avant));
    const ecran = await texte();
    const gouvernes = Number((ecran.match(/Sparks filtrés (\d+)/) ?? [])[1]);
    verdict('SPK-196 : l\'écran dit ce que le socle gouverne (au moins le Spark de l\'épreuve, filtré) et aucun Spark protégé n\'est annoncé',
      gouvernes >= 1 && !/refusé tant que/.test(ecran), (ecran.match(/Sparks filtrés \d+/) ?? ['absent'])[0]);
    await capturer(page, 'spk196-vm-socle-avant', { hauteur: 1100 });
    verdict('SPK-196 · M6 : AVANT, la cellule en marche ne joint pas l\'écouteur du poste (hors socle)', tcp(PORT_A) === 'refusée', `${POSTE}:${PORT_A}`);

    // --- AJOUTER AU SOCLE, au clavier : la modale, l'aperçu du serveur, l'engagement ---------------------------------------------------------------------
    await page.locator('[data-ouvre="socle"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #socle-ports', { timeout: 10000 });
    verdict('SPK-196 : la modale a pour nom le titre de sa section et le focus entre dans le premier contrôle',
      (await page.textContent('dialog.modale[open] .modale__titre')) === 'Socle de sortie de la Forge'
      && await page.evaluate(() => document.activeElement?.id === 'socle-protocol'), 'Socle de sortie de la Forge');
    await page.keyboard.press('Tab');
    await page.keyboard.type(String(PORT_A));
    await page.keyboard.press('Tab');
    await page.keyboard.type(`${POSTE}/32`);
    await page.keyboard.press('Tab');
    await page.keyboard.type('Épreuve : un écouteur du poste.');
    await attendreTexte(page, '#socle-apercu', /Ouvrira/);
    const apercu = (await page.textContent('#socle-apercu')).replace(/\s+/g, ' ').trim();
    verdict('SPK-196 : l\'aperçu du serveur dit ce qui sera ouvert, et POUR QUI (tous les Sparks filtrés)',
      new RegExp(`tcp ${PORT_A}`).test(apercu) && /pour tous les Sparks filtrés/.test(apercu), apercu);
    await capturer(page, 'spk196-vm-socle-modale', { hauteur: 1100 });
    await page.click('dialog.modale[open] [data-engage="socle"]');
    await page.waitForSelector('dialog.modale[open]', { state: 'detached', timeout: 30000 });
    await page.waitForSelector('[data-socle-issue]', { timeout: 30000 });
    const issue = (await page.textContent('[data-socle-issue]')).trim();
    const apres = await lignes();
    verdict('SPK-196 : l\'issue est RELUE du serveur : la règle est dans la liste, le message la nomme, et il prend le focus',
      apres.length === 5 && apres.includes(`tcp ${PORT_A} ${POSTE}/32`) && /Sortie ouverte au socle/.test(issue)
      && await page.evaluate(() => document.activeElement?.hasAttribute('data-socle-issue')), issue);
    await capturer(page, 'spk196-vm-socle-ouvert', { hauteur: 1200 });

    // --- M6 : la cellule EN MARCHE, sans redémarrage ---------------------------------------------------------------------------------------------------------
    let ouverte = null;
    await jusqua('la cellule en marche joint l\'écouteur depuis l\'ajout au socle', () => { ouverte = tcp(PORT_A); return ouverte === 'ouverte'; }, { delai: 60, pas: 3 });
    verdict('SPK-196 · M6 : une règle ajoutée au socle OUVRE la destination à la cellule EN MARCHE (aucun redémarrage)', ouverte === 'ouverte', `${POSTE}:${PORT_A}`);
    verdict('SPK-196 · M6 : la cellule n\'a pas été redémarrée (même processus)', pid() === processusAvant, `${processusAvant} → ${pid()}`);
    const acl = sh('sudo incus network acl show spark-socle').sortie;
    verdict('SPK-196 · M6 : `incus network acl show spark-socle` montre la règle posée par la console', new RegExp(`destination_port: "?${PORT_A}"?`).test(acl) && acl.includes(`${POSTE}/32`),
      (acl.match(new RegExp(`.{0,40}${PORT_A}.{0,40}`)) ?? ['absente'])[0].replace(/\s+/g, ' '));
    const dossier = sh(`sudo incus exec ${SPARK} -- cat /etc/spark/firewall`).sortie;
    verdict('SPK-196 : le dossier de la cellule (`/etc/spark/firewall`) liste la nouvelle règle du socle — le texte suit le geste', dossier.includes(`tcp ${PORT_A} ${POSTE}/32`),
      (dossier.split('\n').find((l) => l.includes(String(PORT_A))) ?? 'absente'));

    // --- RETIRER, confirmé dans le flux : la règle est nommée, le compte aussi ---------------------------------------------------------------------------------
    await page.click(`[aria-label="Retirer du socle la sortie tcp ${PORT_A} ${POSTE}/32"]`);
    await page.waitForSelector('[data-socle-confirme-retrait]', { timeout: 10000 });
    const confirmation = (await page.textContent('.confirmation--sensible')).replace(/\s+/g, ' ').trim();
    verdict('SPK-196 : retirer se confirme DANS LE FLUX — la règle nommée, le nombre de Sparks filtrés, la possibilité de la rouvrir',
      confirmation.includes(`tcp ${PORT_A} ${POSTE}/32`) && confirmation.includes(`${gouvernes} Spark${gouvernes > 1 ? 's' : ''} filtré${gouvernes > 1 ? 's' : ''}`) && /Ajouter une sortie au socle/.test(confirmation), confirmation.slice(0, 200));
    verdict('SPK-196 : le focus est dans la confirmation (§6.22)', await page.evaluate(() => document.activeElement?.hasAttribute('data-socle-confirme-retrait')), 'bouton « Refermer la sortie au socle »');
    await capturer(page, 'spk196-vm-socle-confirmation', { hauteur: 1200 });
    await page.click('[data-socle-confirme-retrait]');
    await page.waitForSelector('[data-socle-issue]', { timeout: 30000 });
    verdict('SPK-196 : après le retrait, la liste est relue (quatre règles) et le message le dit', (await lignes()).length === 4 && /Sortie refermée au socle/.test(await page.textContent('[data-socle-issue]')), (await lignes()).join(' · '));
    let fermee = null;
    await jusqua('la cellule en marche ne joint plus l\'écouteur', () => { fermee = tcp(PORT_A); return fermee === 'refusée'; }, { delai: 60, pas: 3 });
    verdict('SPK-196 · M6 : une règle RETIRÉE du socle ferme de nouveau la destination à la cellule en marche, refusée sur-le-champ', fermee === 'refusée', `${POSTE}:${PORT_A}`);
    verdict('SPK-196 · M6 : toujours le même processus après l\'ajout ET le retrait', pid() === processusAvant, `${processusAvant} → ${pid()}`);

    // --- ANNULER une confirmation rend le focus à son déclencheur ------------------------------------------------------------------------------------------------
    await page.click('[aria-label="Retirer du socle la sortie tcp 80"]');
    await page.waitForSelector('[data-socle-annule-retrait]', { timeout: 10000 });
    await page.click('[data-socle-annule-retrait]');
    verdict('SPK-196 : annuler une confirmation laisse la règle et rend le focus au bouton « Retirer »',
      (await lignes()).length === 4 && await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Retirer du socle la sortie tcp 80'), 'tcp 80 intacte');

    // --- ÉCHAP ferme la modale sans rien écrire, et rend le focus au déclencheur ---------------------------------------------------------------------------------
    await page.locator('[data-ouvre="socle"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #socle-ports', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.modale[open]', { state: 'detached', timeout: 10000 });
    verdict('SPK-196 : « Échap » ferme la modale, n\'écrit rien et rend le focus à « Ajouter une sortie au socle »',
      (await lignes()).length === 4 && await page.evaluate(() => document.activeElement?.getAttribute('data-ouvre') === 'socle'), 'focus rendu');

    // --- UNE SORTIE à garder, pour le retrait sous protection -------------------------------------------------------------------------------------------------
    await page.click('[data-ouvre="socle"]');
    await page.waitForSelector('dialog.modale[open] #socle-ports', { timeout: 10000 });
    await page.fill('#socle-ports', String(PORT_B));
    await page.fill('#socle-destination', `${POSTE}/32`);
    await page.fill('#socle-label', 'Épreuve : la sortie qui survivra à la protection.');
    await attendreTexte(page, '#socle-apercu', /Ouvrira/);
    await page.click('dialog.modale[open] [data-engage="socle"]');
    await page.waitForSelector('[data-socle-issue]', { timeout: 30000 });
    dire(`sortie ajoutée au socle : tcp ${PORT_B}`);

    // --- un Spark PROTÉGÉ et filtré : l'écran le NOMME d'avance, le SERVEUR refuse l'ouverture ------------------------------------------------------------------
    await page.click('nav a[href="#/sparks"]');
    await page.waitForSelector('tbody a', { timeout: 30000 });
    await page.click(`tbody a:has-text("${SPARK}")`);
    await page.waitForSelector('.entete-entite', { timeout: 20000 });
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot', { timeout: 10000 });
    await page.fill('#protection-mot', MOT_PROTECTION);
    await page.click('dialog.modale[open] [data-engage="protection"]');
    await page.waitForSelector('dialog.modale[open]', { state: 'detached', timeout: 30000 });
    dire(`« ${SPARK} » est protégé`);
    await ongletSortie();
    const protege = await texte();
    verdict('SPK-196 : l\'écran NOMME d\'avance le Spark protégé et filtré, et dit que retirer reste possible',
      new RegExp(`refusé tant que ce Spark est protégé et filtré : « ${SPARK} »`).test(protege) && /Retirer une sortie reste possible/.test(protege), (protege.match(/Ouvrir une sortie au socle[^.]*\./) ?? ['absent'])[0]);
    verdict('SPK-196 : « Ajouter une sortie au socle » reste ACTIF — l\'écran prévient, le serveur décide (§14.9)',
      await page.locator('[data-ouvre="socle"]').isEnabled(), 'bouton non désactivé');
    await capturer(page, 'spk196-vm-socle-protege', { hauteur: 1200 });
    await page.click('[data-ouvre="socle"]');
    await page.waitForSelector('dialog.modale[open] #socle-ports', { timeout: 10000 });
    await page.fill('#socle-ports', '18603');
    await page.fill('#socle-label', 'Une sortie que le serveur refusera.');
    await attendreTexte(page, '#socle-apercu', /Ouvrira/);
    await page.click('dialog.modale[open] [data-engage="socle"]');
    await page.waitForSelector('dialog.modale[open] .refus[role="alert"]', { timeout: 30000 });
    const refus = (await page.textContent('dialog.modale[open] .refus')).replace(/\s+/g, ' ').trim();
    verdict('SPK-196 : le refus du SERVEUR s\'affiche DANS la modale, nomme le Spark protégé, et la saisie est gardée (§6.27)',
      refus.includes(`« ${SPARK} »`) && /protégé/.test(refus) && (await page.inputValue('#socle-ports')) === '18603', refus.slice(0, 200));
    await capturer(page, 'spk196-vm-socle-refus', { hauteur: 1200 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.modale[open]', { state: 'detached', timeout: 10000 });
    verdict('SPK-196 : le refus n\'a rien écrit (le socle porte toujours cinq règles)', (await lignes()).length === 5, (await lignes()).join(' · '));

    // --- RETIRER reste possible sur un Spark protégé : la confirmation le NOMME, la protection n'est pas levée ------------------------------------------------------
    await page.click(`[aria-label="Retirer du socle la sortie tcp ${PORT_B} ${POSTE}/32"]`);
    await page.waitForSelector('[data-socle-confirme-retrait]', { timeout: 10000 });
    const confirmationProtegee = (await page.textContent('.confirmation--sensible')).replace(/\s+/g, ' ').trim();
    verdict('SPK-196 : la confirmation du retrait NOMME le Spark protégé et dit que la protection reste en place',
      confirmationProtegee.includes(`« ${SPARK} »`) && /protection ne retient pas ce geste/.test(confirmationProtegee), confirmationProtegee.slice(0, 260));
    await capturer(page, 'spk196-vm-socle-retrait-protege', { hauteur: 1200 });
    await page.click('[data-socle-confirme-retrait]');
    await page.waitForSelector('[data-socle-issue]', { timeout: 30000 });
    verdict('SPK-196 : le retrait aboutit sur un Spark protégé (il réduit ce que le Spark joint)', (await lignes()).length === 4 && /Sortie refermée au socle/.test(await page.textContent('[data-socle-issue]')), (await lignes()).join(' · '));
    verdict('SPK-196 : la protection n\'a pas été levée au passage', /refusé tant que/.test(await texte()), 'l\'avertissement est toujours là');
    verdict('SPK-196 : la destination retirée est de nouveau refusée à la cellule', tcp(PORT_B) === 'refusée', `${POSTE}:${PORT_B}`);

    // --- 390 px : une règle est une carte, la page ne défile pas horizontalement --------------------------------------------------------------------------------
    await capturer(page, 'spk196-vm-socle-mobile', { largeur: 390, hauteur: 1700 });
    const debord = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    verdict('SPK-196 : à 390 px, la page ne défile pas horizontalement', debord <= 0, `débordement ${debord} px`);

    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
    await Promise.all(ecouteurs.map((e) => e.fermer()));
  }
}
