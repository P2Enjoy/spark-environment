/**
 * Épreuve sur la VM du banc : un geste sensible envoie une alerte hors bande, un geste ordinaire non ; et une clé se révoque malgré le gel, par la confirmation qui NOMME
 * — deux parcours que la pile factice faisait rougir en campagne, absorbés par SPK-138 et rejoués ici contre la machine (DAT §28.8, phase 3, lot 1).
 *
 * @spec docs/BACKLOG.md#SPK-138 · docs/DAT.md §28.8 (phase 3) · §47 (l'alerte hors bande : liste fermée, jamais le payload), §35.2 (le gel) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-138 · docs/DAT.md §47.2, §47.4 : la levée d'une protection part vers un VRAI récepteur de webhook, nomme l'objet et l'acteur, sans payload ni mot de passe ; démarrer et arrêter n'envoient rien.
 * @verifies docs/BACKLOG.md#SPK-138 · docs/DAT.md §35.2 : révoquer une clé accordée à un Spark protégé est refusé en NOMMANT le Spark, la clé reste, et la confirmation la retire sans lever aucune protection.
 *
 * Le récepteur de webhook est un petit serveur du poste (`127.0.0.1`), que la machine atteint par la passerelle de son réseau (`10.0.2.2`). Tout le reste se fait par la console, depuis l'accueil.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk138-lot1-alerte-gel"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { createServer } from 'node:http';
import { capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

const SPARK = 'temoin';
const MOT_GARDE = 'garde-du-banc';
const MOT_PROTECTION = 'protection-du-banc';
const CLE = 'ci-banc';

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const recus = [];
  const serveur = createServer((req, res) => {
    let corps = '';
    req.on('data', (c) => { corps += c; });
    req.on('end', () => { try { recus.push(JSON.parse(corps)); } catch { recus.push({ brut: corps }); } res.end('ok'); });
  });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  const port = serveur.address().port;
  const protection = async (mot) => {
    await page.click('[data-ouvre="protection"]');
    await page.waitForSelector('dialog.modale[open] #protection-mot');
    await page.fill('#protection-mot', mot);
    await page.click('dialog.modale[open] [data-engage="protection"]');
  };
  const etat = (texte) => page.waitForFunction((t) => document.body.innerText.includes(t), texte, { timeout: 60000 });
  try {
    // --- le canal hors bande, configuré par la console ---------------------------------------------------------------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.click('nav a[href="#/forge"]');
    await page.click('.onglet[href="#/forge/alertes"]');
    await page.waitForSelector('#formulaire-alertes', { timeout: 30000 });
    await page.fill('#alerte-url', `http://10.0.2.2:${port}/alerte`);
    await page.check('#alerte-actif');
    await page.fill('#alerte-mot', MOT_GARDE);
    await page.click('#formulaire-alertes button[type="submit"]');
    await page.waitForSelector('#formulaire-alertes .succes[role="status"]', { timeout: 30000 });
    dire(`canal posé : http://10.0.2.2:${port}/alerte`);

    // --- un geste ORDINAIRE : démarrer et arrêter ne construisent rien de sensible — aucune alerte ---------------------------------------------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.click('[data-commande="stop"]');
    await page.waitForSelector('[data-commande="start"]', { timeout: 120000 });
    await page.click('[data-commande="start"]');
    await page.waitForSelector('[data-commande="stop"]', { timeout: 120000 });
    await page.waitForTimeout(8000);
    verdict('SPK-138 : arrêter puis démarrer un Spark n\'envoie AUCUNE alerte (un geste qui construit ne se signale pas)', recus.length === 0, `${recus.length} alerte(s) reçue(s)`);

    // --- un geste SENSIBLE : lever une protection ---------------------------------------------------------------------------------------------------------------
    await protection(MOT_PROTECTION);
    await etat('Armée');
    recus.length = 0;
    await protection(MOT_PROTECTION);
    await etat('Désarmée');
    await jusqua('l\'alerte est arrivée au récepteur', () => recus.length >= 1, { delai: 90, pas: 2 });
    const vu = recus[0];
    dire(`alerte reçue : ${JSON.stringify(vu).slice(0, 400)}`);
    verdict('SPK-138 : la levée de protection part vers un VRAI récepteur, avec l\'action, le résultat, la classe d\'acteur et la version du contrat',
      vu.action === 'spark.unprotect' && vu.result === 'ok' && vu.actor_class === 'human' && vu.version === 'spark-notify-v1' && vu.target_type === 'spark', `${vu.action} · ${vu.result} · ${vu.actor_class} · ${vu.version}`);
    verdict('SPK-138 : elle NOMME l\'objet et l\'acteur (« une protection a été levée » seul serait inexploitable)', new RegExp(SPARK).test(vu.message ?? '') && Boolean(vu.actor) && Boolean(vu.target_id), `acteur ${vu.actor} — « ${vu.message} »`);
    verdict('SPK-138 : le payload n\'est PAS dans l\'alerte, et le mot de passe de protection ne sort pas par le canal', !('payload' in vu) && !JSON.stringify(vu).includes(MOT_PROTECTION), 'ni payload, ni mot de passe');
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('#titre-notify', { timeout: 30000 });
    const dit = await page.innerText('#titre-notify ~ *');
    verdict('SPK-138 : l\'écran de la Forge le DIT : « Toutes les alertes sont parties »', /Toutes les alertes sont parties/.test(dit), dit.replace(/\s+/g, ' ').slice(0, 120));
    await capturer(page, 'spk138-vm-alerte-hors-bande');

    // --- révoquer une clé MALGRÉ LE GEL, par la confirmation qui NOMME ---------------------------------------------------------------------------------------------------
    const publique = ssh(`rm -f /tmp/cle-banc /tmp/cle-banc.pub; ssh-keygen -q -t ed25519 -N '' -C ${CLE} -f /tmp/cle-banc && cat /tmp/cle-banc.pub`).sortie;
    api('POST', '/v1/ssh-keys', { label: CLE, public_key: publique });
    api('POST', `/v1/sparks/${SPARK}/ssh-keys/${CLE}`);
    verdict('l\'arrangement : la clé « ci-banc » est au registre et accordée au Spark', JSON.stringify(api('GET', `/v1/sparks/${SPARK}/ssh-config`)).includes(CLE), 'accordée');
    await ouvrirSpark(page, url, SPARK);
    await protection(MOT_PROTECTION);
    await etat('Armée');
    await page.click('.onglet[href$="/cles"]');
    await page.waitForSelector('#titre-cles', { timeout: 30000 });
    await page.click(`[data-revoque="${CLE}"]`);
    await page.waitForSelector('[data-accepte-protege]', { timeout: 30000 });
    const refus = await page.textContent('.refus');
    dire(`refus : ${refus.replace(/\s+/g, ' ').slice(0, 300)}`);
    await capturer(page, 'spk138-vm-revocation-gelee');
    verdict('SPK-138 : la révocation d\'une clé accordée à un Spark PROTÉGÉ est refusée en NOMMANT le Spark, et dit qu\'aucune protection ne sera levée', new RegExp(SPARK).test(refus) && /Aucune protection ne sera levée/.test(refus), refus.replace(/\s+/g, ' ').slice(0, 160));
    verdict('SPK-138 : le premier appel n\'a RIEN retiré — la clé est toujours accordée', JSON.stringify(api('GET', `/v1/sparks/${SPARK}/ssh-config`)).includes(CLE), 'toujours là');
    await page.click(`[data-accepte-protege="${CLE}"]`);
    await page.waitForFunction(() => !document.querySelector('[data-accepte-protege]'), undefined, { timeout: 30000 });
    verdict('SPK-138 : confirmée, la révocation aboutit — la clé est réellement retirée côté serveur', !JSON.stringify(api('GET', `/v1/sparks/${SPARK}/ssh-config`)).includes(CLE), 'retirée');
    verdict('SPK-138 : et AUCUNE protection n\'a été levée au passage', api('GET', `/v1/sparks/${SPARK}/protection`).protected === true, 'toujours armée');
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    serveur.close();
    await navigateur.close();
  }
}
