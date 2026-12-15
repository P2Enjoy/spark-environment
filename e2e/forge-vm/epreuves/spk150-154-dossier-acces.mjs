/**
 * Épreuve sur la VM du banc : le dossier pour un agent impose la configuration par la cellule et les trois notes (SPK-150), et la section Accès donne une
 * commande SSH par porte, copiée au clavier (SPK-154) — sur une cellule RÉELLEMENT amorcée en rootless, avec la console qui saute par le vrai rebond de la VM.
 *
 * @spec docs/BACKLOG.md#SPK-150 · docs/DAT.md §44.11 (la section 0, la liste finale), §44.9 (le dossier) · manuel M8 · CLAUDE.md §15 bis, §16
 * @spec docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 (une commande par porte d'après le relevé d'amorçage, le rebond de l'inventaire) · docs/DESIGN_SYSTEM_APP.md SPK-DS-42 · manuel M6
 * @verifies docs/BACKLOG.md#SPK-150 · docs/DAT.md §44.11.2 : le texte que l'agent reçoit, composé d'après le relevé d'une cellule réelle (distribution, Docker,
 *           rootless), lu dans le presse-papier — jamais seulement affiché.
 * @verifies docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 : deux portes pour une cellule rootless (`root` et `spark-docker`) à l'adresse que le registre porte,
 *           la commande de `spark-docker` copiée au clavier et RELUE dans le presse-papier, avec le rebond que la console tient de son inventaire.
 * @verifies docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 : chaque commande nomme la clé d'hôte par l'identifiant du Spark.
 *
 * Tout se fait depuis l'accueil de la console, à la souris et au clavier : le Spark se crée, s'applique, se démarre, s'amorce — Docker est installé pour de vrai
 * dans la cellule, depuis le dépôt amont (réseau requis). L'arrangement n'emploie l'API de la VM que pour LIRE (l'adresse du Spark, le relevé).
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk150-154-dossier-acces"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { accueil, capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

const SPARK = 'amorce-banc';

export default async function jouer({ console: url, verdict, dire, api }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });

    // --- le Spark, créé et démarré par la console -------------------------------------------------------------------------------------------------------------
    await accueil(page, url);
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

    // --- AVANT l'amorçage : le dossier se donne quand même, et le dit ------------------------------------------------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.waitForSelector('.dossier [data-dossier-copie]', { timeout: 30000 });
    verdict('SPK-150 : un Spark jamais amorcé donne son dossier et le DIT', /jamais été amorcé/.test(await page.textContent('.dossier .avertissement')),
            (await page.textContent('.dossier .avertissement')).replace(/\s+/g, ' ').trim().slice(0, 140));

    // --- l'amorçage, par le geste de l'écran : Docker en rootless, installé pour de vrai -------------------------------------------------------------------------
    await page.waitForSelector('#titre-amorcage', { timeout: 30000 });
    await page.click('[data-amorcage="amorcer"]');
    await page.waitForSelector('[data-amorcage="engager"]', { timeout: 30000 });
    await page.check('#amorcage-rootless');
    await page.click('[data-amorcage="engager"]');
    dire('amorçage engagé — Docker rootless s\'installe dans la cellule');
    await page.waitForSelector('.liste-amorcage', { timeout: 1_200_000 });
    const rapport = (await page.textContent('.liste-amorcage')).replace(/\s+/g, ' ').trim();
    verdict('l\'amorçage en rootless aboutit dans une cellule réelle', !/échec|erreur/i.test(rapport) && /rootless/i.test(rapport), rapport.slice(0, 220));

    // --- SPK-154 : la section Accès, après un retour depuis l'accueil (le dossier est composé au chargement) ------------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.waitForSelector('.connexion-ssh [data-ssh-copie]', { timeout: 60000 });
    const spark = api('GET', `/v1/sparks/${SPARK}`);
    const lignes = await page.$$eval('.commande-ssh__ligne', (l) => l.map((e) => e.textContent.trim()));
    dire(`commandes : ${JSON.stringify(lignes)}`);
    verdict('SPK-154 : une cellule rootless offre DEUX commandes, `root` et `spark-docker`, à l\'adresse du registre',
      lignes.length === 2 && lignes[0].endsWith(`root@${spark.ipv4_address}`) && lignes[1].endsWith(`spark-docker@${spark.ipv4_address}`),
      `${lignes.length} ligne(s) — adresse du registre ${spark.ipv4_address}`);
    verdict('SPK-154 : la console tenue sur un poste saute par le rebond de son inventaire (`-J <rebond>`) dans chaque commande',
      lignes.length > 0 && lignes.every((l) => /^ssh .*-J \S+ /.test(l)), lignes[0] ?? '');
    // SPK-212 · DAT §81.2 : la cellule de la machine porte l'adresse d'une cellule de production ; la clé d'hôte doit être
    // retenue sous l'identifiant du registre, jamais sous l'adresse.
    verdict('SPK-212 : chaque commande nomme la clé d\'hôte par l\'identifiant (`-o HostKeyAlias=spark-<id>`)',
      lignes.length > 0 && lignes.every((l) => l.includes(`-o HostKeyAlias=spark-${spark.id} `)), lignes[0] ?? '');
    const portes = await page.textContent('.commandes-ssh');
    verdict('SPK-154 : chaque porte dit ce qu\'elle fait', /administrer la cellule/.test(portes) && /faire tourner la pile/.test(portes), portes.replace(/\s+/g, ' ').slice(0, 160));
    await capturer(page, 'spk154-vm-acces-rootless', { hauteur: 1300 });

    // AU CLAVIER : sélectionner la commande de spark-docker, Tab mène à SON bouton, Entrée copie ; le presse-papier est RELU.
    await page.click('.commande-ssh__ligne >> nth=1');
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await page.keyboard.press('Enter');
    await page.waitForSelector('.commande-ssh .succes', { timeout: 10000 });
    const presse = await page.evaluate(() => navigator.clipboard.readText());
    verdict('SPK-154 : Tab mène au bouton de la bonne porte, Entrée copie, le presse-papier RELU vaut la commande affichée',
      focus === 'Copier la commande SSH de spark-docker' && presse === lignes[1] && await page.locator('.commande-ssh .succes').count() === 1
      && await page.evaluate(() => document.activeElement?.dataset?.sshCopie) === 'spark-docker', `${focus} — « ${presse} »`);
    await capturer(page, 'spk154-vm-acces-copiee', { hauteur: 1300 });
    await capturer(page, 'spk154-vm-acces-mobile', { largeur: 390, hauteur: 844 });

    // --- SPK-150 : le dossier copié, relu dans le presse-papier -------------------------------------------------------------------------------------------------
    await page.click('.dossier .repli > summary');
    await page.click('.dossier [data-dossier-copie]');
    await page.waitForSelector('.dossier .succes', { timeout: 10000 });
    const copie = await page.evaluate(() => navigator.clipboard.readText());
    const zero = copie.indexOf('## 0. Ce que ce déploiement doit respecter');
    verdict('SPK-150 : la section 0 précède l\'entrée dans la cellule, et la phrase « il énonce des faits » est retirée',
      zero > 0 && zero < copie.indexOf('## 1. Entrer dans la cellule') && !copie.includes('Il énonce des faits'), `section 0 à ${zero}`);
    verdict('SPK-150 : les voies interdites sont nommées (.env, ENV du Dockerfile, redéclaration sous environment)',
      /un fichier `\.env` créé, copié ou poussé dans la cellule/.test(copie) && /une ligne `ENV` ou `ARG` du `Dockerfile`/.test(copie)
      && /un nom injecté redéclaré sous `environment:`/.test(copie), 'trois voies lues');
    verdict('SPK-150 : la commande qui écrit une note depuis le poste est prête à coller, avec l\'adresse du Spark',
      copie.includes(`root@${spark.ipv4_address} "cat > '/etc/spark/notes/README.md.?'" <<'EOF'`), `adresse ${spark.ipv4_address}`);
    verdict('SPK-150 : le compte rendu porte cinq rubriques, et le texte se termine sur la liste à cocher',
      /Règle 3 — Votre compte rendu final porte cinq rubriques/.test(copie) && copie.slice(copie.lastIndexOf('\n## ')).startsWith("\n## 10. Avant de dire que c'est fini"),
      copie.slice(-120).replace(/\s+/g, ' '));
    verdict('SPK-150 : le relevé d\'une cellule réelle est dans le texte (distribution, Docker rootless)',
      /Distribution : ubuntu/.test(copie) && /rootless/i.test(copie), (copie.match(/Distribution : [^\n]+/) ?? ['—'])[0]);
    verdict('SPK-150 : aucune valeur de secret, aucune clé privée dans le dossier copié', !/BEGIN (OPENSSH|RSA|EC) PRIVATE KEY/.test(copie), 'rien de tel');
    await capturer(page, 'spk150-vm-dossier', { hauteur: 1300 });
    await capturer(page, 'spk150-vm-dossier-mobile', { largeur: 390, hauteur: 844 });

    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
