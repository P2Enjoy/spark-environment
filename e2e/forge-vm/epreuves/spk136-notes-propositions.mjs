/**
 * Épreuve sur la VM du banc : les écrans des notes et des propositions — ceux que SPK-136 laissait à voir dans la console branchée sur une machine à
 * installation fraîche — avec de VRAIS fichiers `.?` posés dans une VRAIE cellule, comme un agent les écrit.
 *
 * @spec docs/BACKLOG.md#SPK-136 · docs/DAT.md §28.7 (l'écran se vérifie sur la machine), §54 (les trois notes), §55 (le fichier `.?`) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-136 · docs/DESIGN_SYSTEM.md §13 : les classes que les composants écrivent peignent quelque chose, dans les deux écrans qui restaient.
 * @verifies docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.10 : la note qui s'écrit depuis la console arrive dans la cellule, sous l'en-tête du produit.
 * @verifies docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.5, §55.9, §55.9.3 : une proposition de note lue COMPARÉE au texte qu'elle remplacerait, acceptée, puis le fichier de la cellule vidé.
 * @verifies docs/BACKLOG.md#SPK-107 · docs/DAT.md §55.3.3 : une ligne de variable laissée vide est une DEMANDE — le geste refuse tant qu'elle n'est pas saisie.
 * @verifies docs/BACKLOG.md#SPK-114 · docs/DAT.md §55.5 : une ligne écartée n'est pas refusée — elle reste dans le fichier de la cellule.
 *
 * Le parcours est celui d'un exploitant : l'accueil de la console, le Spark, l'onglet. Ce que l'AGENT fait — écrire dans `.?` — passe par `incus exec` sur la VM,
 * seul geste que le produit ne propose pas (il n'écrit que sur décision humaine). Ce qui est CONSTATÉ l'est dans la cellule et au registre, jamais supposé depuis l'écran.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk136-notes-propositions"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

const SPARK = 'temoin';
const NOTE = '/etc/spark/notes/README.md';
const NOTE_PROPOSEE = '/etc/spark/notes/README.md.?';
const VARIABLES_PROPOSEES = '/etc/spark/env.?';
const TEXTE = 'Cellule de recette du banc.\n\nElle sert à vérifier les écrans, rien d’autre.';
const VALEUR_DEMANDEE = 'cle-de-facturation-de-recette';

export default async function jouer({ console: url, verdict, ssh, api, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const dans = (cmd) => ssh(`sudo incus exec ${SPARK} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`, { tolerer: true, delai: 120 });
  const lire = (chemin) => dans(`cat '${chemin}'`).sortie;
  // Ce qu'un agent fait : écrire un `.?` — le texte passe en base64 pour ne dépendre d'aucun guillemet.
  const deposer = (chemin, texte) => dans(`echo ${Buffer.from(texte).toString('base64')} | base64 -d > '${chemin}'`);
  const onglet = async (nom) => {
    await ouvrirSpark(page, url, SPARK);
    await page.click(`.onglets a:has-text("${nom}")`);
  };
  try {
    await jusqua('la cellule répond à Incus', () => dans('true').code === 0, { delai: 120, pas: 3 });

    // --- 1. Les trois notes, vides : l'état qui doit appeler à écrire ---------------------------------------------------------------------------------------
    await onglet('Notes');
    await page.waitForSelector('[data-note-carte]', { timeout: 30000 });
    await page.waitForFunction(() => !document.body.innerText.includes('Lecture des notes'), undefined, { timeout: 30000 });
    verdict('SPK-104 : les trois notes se présentent, chacune avec son chemin dans la cellule', await page.locator('[data-note-carte]').count() === 3
      && (await page.textContent('body')).includes('/etc/spark/notes/README.md'), `${await page.locator('[data-note-carte]').count()} cartes`);
    await capturer(page, 'spk136-vm-notes-vides', { hauteur: 1600 });

    // --- 2. Écrire la note, touche à touche, depuis la console : elle ARRIVE dans la cellule ------------------------------------------------------------------
    const zone = page.locator('[data-note-saisie="readme"]');
    await zone.click();
    await page.keyboard.type(TEXTE);
    verdict('la frappe arrive dans l\'ordre (un champ reconstruit à chaque touche écrirait à l\'envers)', (await zone.inputValue()) === TEXTE, (await zone.inputValue()).slice(0, 80));
    await page.click('[data-note-enregistrer="readme"]');
    await page.waitForSelector('[data-note-carte="readme"] .succes', { timeout: 30000 });
    const ecrite = lire(NOTE);
    verdict('SPK-104 : la note enregistrée est dans la CELLULE, sous l\'en-tête du produit', ecrite.includes('Cellule de recette du banc.') && ecrite.length > TEXTE.length,
      ecrite.replace(/\s+/g, ' ').slice(0, 160));

    // --- 3. L'agent PROPOSE une version : il relit le README.md posé dans la cellule, en-tête compris, et en change trois endroits --------------------------------
    const proposee = ecrite.replace('rien d’autre', 'rien d’autre, et surtout pas la production') + '\n- Astreinte : canal #astreinte.\n';
    deposer(NOTE_PROPOSEE, proposee);
    await onglet('Notes');
    await page.waitForSelector('[data-proposition="readme"] .comparaison__deux', { timeout: 30000 });
    await page.locator('[data-proposition="readme"]').scrollIntoViewIfNeeded();
    verdict('SPK-105 : la proposition se lit COMPARÉE au texte qu\'elle remplacerait (deux colonnes, sans rien déplier)',
      await page.locator('[data-proposition="readme"] .comparaison__deux').count() === 1
      && /remplacerait ce texte en entier/.test(await page.textContent('[data-proposition="readme"]')), 'deux colonnes visibles');
    await capturer(page, 'spk136-vm-notes-proposition', { hauteur: 1600 });
    await capturer(page, 'spk136-vm-notes-proposition-mobile', { largeur: 390, hauteur: 1800 });
    verdict('à 390 px la proposition ne déborde pas de la page', !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)), '390 px');
    await page.setViewportSize({ width: 1440, height: 1600 });
    await page.click('[data-note-accepter="readme"]');
    await page.waitForFunction(() => !document.querySelector('[data-proposition="readme"]'), undefined, { timeout: 30000 });
    const apres = lire(NOTE);
    const registre = JSON.stringify(api('GET', `/v1/sparks/${SPARK}/notes`));
    verdict('SPK-105 : accepter écrit la version proposée dans la note (cellule et registre)', apres.includes('surtout pas la production') && registre.includes('canal #astreinte'),
      `cellule : ${apres.includes('surtout pas la production')} — registre : ${registre.includes('canal #astreinte')}`);
    verdict('SPK-105 : accepter VIDE le fichier `.?` de la cellule — son auteur apprend qu\'une décision a été prise', !lire(NOTE_PROPOSEE).includes('canal #astreinte'),
      lire(NOTE_PROPOSEE).replace(/\s+/g, ' ').slice(0, 100));

    // --- 4. Des variables PROPOSÉES, dont une DEMANDE : l'acceptation est partielle ---------------------------------------------------------------------------
    const entete = lire(VARIABLES_PROPOSEES);
    deposer(VARIABLES_PROPOSEES, `${entete}\nREDIS_URL=redis://cache:6379\nSESSION_TTL=3600\n\n# Clé d’API du fournisseur de facturation : je ne peux pas la créer.\nBILLING_API_KEY=\n`);
    await onglet('Environnement');
    await page.waitForSelector('[data-sugg-ouvrir="variables"]', { timeout: 30000 });
    await capturer(page, 'spk136-vm-proposition-banniere', { hauteur: 1500 });
    await page.click('[data-sugg-ouvrir="variables"]');
    await page.waitForSelector('[data-sugg-garder="variables"]', { timeout: 15000 });
    await page.locator('[data-proposition]').scrollIntoViewIfNeeded();
    await capturer(page, 'spk136-vm-proposition-relecture', { hauteur: 1500 });

    await page.uncheck('[data-sugg-garder="variables"][data-ligne="2"]');
    const libelle = await page.textContent('[data-sugg-appliquer="variables"]');
    verdict('SPK-105 : le bouton compte ce qui est retenu', /2 retenue/.test(libelle), libelle.trim());
    verdict('SPK-107 : la valeur DEMANDÉE est vide — le geste est refusé et l\'écran dit ce qu\'il attend',
      await page.isDisabled('[data-sugg-appliquer="variables"]') && (await page.textContent('[data-sugg-attente="variables"]')).includes('BILLING_API_KEY'),
      (await page.textContent('[data-sugg-attente="variables"]')).replace(/\s+/g, ' ').trim());
    await page.locator('[data-proposition]').scrollIntoViewIfNeeded();
    await capturer(page, 'spk136-vm-demande-a-saisir', { hauteur: 1500 });
    await capturer(page, 'spk136-vm-demande-mobile', { largeur: 390, hauteur: 1800 });
    verdict('à 390 px la demande ne déborde pas de la page', !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)), '390 px');
    await page.setViewportSize({ width: 1440, height: 1500 });

    await page.click('[data-sugg-valeur="variables"][data-ligne="5"]');
    await page.keyboard.type(VALEUR_DEMANDEE);
    await page.waitForFunction(() => !document.querySelector('[data-sugg-appliquer="variables"]').disabled, undefined, { timeout: 15000 });
    await page.click('[data-sugg-appliquer="variables"]');
    await page.waitForFunction(() => !document.querySelector('[data-sugg-appliquer]') && /Proposition appliquée/.test(document.body.innerText), undefined, { timeout: 30000 });
    await capturer(page, 'spk136-vm-proposition-appliquee', { hauteur: 1500 });

    const env = api('GET', `/v1/sparks/${SPARK}/env`).env ?? [];
    verdict('SPK-105 : la ligne retenue est au registre', env.some((e) => e.name === 'REDIS_URL' && e.value === 'redis://cache:6379'), `${env.length} variable(s)`);
    verdict('SPK-107 : la demande est entrée avec la valeur SAISIE', env.find((e) => e.name === 'BILLING_API_KEY')?.value === VALEUR_DEMANDEE, 'valeur saisie lue au registre');
    verdict('SPK-114 : la ligne ÉCARTÉE n\'est pas au registre', !env.some((e) => e.name === 'SESSION_TTL'), 'absente');
    // L'écartée n'est pas refusée : elle reste dans le fichier de la cellule, en attente.
    const restant = lire(VARIABLES_PROPOSEES);
    verdict('SPK-114 : la ligne écartée reste dans le fichier de la cellule (écarter n\'est pas refuser)', restant.includes('SESSION_TTL=3600') && !restant.includes('REDIS_URL='),
      restant.replace(/\s+/g, ' ').slice(-120));
    // Le registre écrit, la cellule suit (DAT §43.2) : le fichier RÉEL est régénéré en entier, et les valeurs y sont CITÉES pour `env_file:` de Compose (§43.9.7).
    await jusqua('le fichier réel de la cellule porte la variable acceptée', () => lire('/etc/spark/env').includes('REDIS_URL='), { delai: 60, pas: 3 });
    const reel = lire('/etc/spark/env');
    verdict('le produit a reposé `/etc/spark/env` dans la cellule : la variable retenue et la demande saisie y sont, citées ; l\'écartée n\'y est pas',
      reel.includes('REDIS_URL="redis://cache:6379"') && reel.includes(`BILLING_API_KEY="${VALEUR_DEMANDEE}"`) && !reel.includes('SESSION_TTL='),
      reel.replace(/\s+/g, ' ').slice(-200));

    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
