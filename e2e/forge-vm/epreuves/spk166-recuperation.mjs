/**
 * SPK-166 : récupérer un Spark depuis la sauvegarde externe, SUR UN INCUS RÉEL — le parcours canonique du §67.15, avec son témoin.
 *
 * @spec docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (la récupération ; quatre faits d'Incus 7.6 : la MAC conservée par l'import, le retour à un instantané
 *       par la voie du volume), §67.15 (la preuve : détruire le Spark depuis sa confirmation, ouvrir la récupération depuis le message, récupérer l'instantané
 *       choisi, lire le rapport, constater que le témoin écrit AVANT l'instantané est là et que celui écrit APRÈS n'y est plus) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11, §67.15 : ce que le double d'Incus ne pouvait pas prouver — un export REEL importé par un Incus réel, le témoin,
 *           la copie à côté de l'original qui DÉMARRE (le remède de la MAC), le S3 intact.
 * @verifies docs/BACKLOG.md#SPK-168 · docs/DAT.md §19.1, §67.11 : « Restaurer en perdant ces instantanés » par la voie du volume, sur le vrai `sparkd` de la VM.
 *
 * Le `sparkd` est celui de la VM, son pilote est le VRAI client Incus ; le S3 est un vrai MinIO sur le poste, joint par l'adresse de la passerelle de la machine.
 * L'arrangement (créer le Spark, poser le témoin, régler la destination) passe par l'API de la VM ; la destruction et la récupération se jouent dans la console,
 * depuis l'accueil, à la souris et au clavier. Ce qui est CONSTATÉ l'est chez Incus (`incus exec`, `incus list`), jamais supposé depuis l'écran.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk166-recuperation"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement : le banc lui passe ses outils.
 */
import { ADMIN, demarrerMinio, jouerMc, minioVivant, retirerConteneurs } from '../../s3/minio.mjs';
import { accueil, capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

// Pas « temoin » : c'est le Spark que le banc de redémarrage crée lui-même (SPK-129) — la première passe de cette épreuve l'a découvert en s'y heurtant.
const SPARK = 'recup-banc';
const COPIE = 'recup-banc-recupere';
const MOT = 'garde-du-banc';
const PORT_MINIO = 19166;
const MINIO_VM = 'spk166-minio-vm';
const BUCKET = 'spk166vm';
const GIO = 1024 ** 3;

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const incus = (cmd, delai = 120) => ssh(`sudo incus ${cmd}`, { tolerer: true, delai });
  const dans = (nom, cmd) => incus(`exec ${nom} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`);
  const fichiers = (nom) => dans(nom, 'ls /root').sortie.split(/\s+/).filter((x) => x.startsWith('temoin-'));
  const objets = () => jouerMc(PORT_MINIO, `mc find l/${BUCKET} --name '*'`).trim().split('\n').sort().join('\n');
  const modale = page.locator('dialog#sauvegarde');
  try {
    // --- 0. un vrai S3 sur le poste, joint par la passerelle de la machine -------------------------------------------------------------------------------
    demarrerMinio({ nom: MINIO_VM, port: PORT_MINIO });
    if (!minioVivant(PORT_MINIO)) throw new Error('MinIO ne répond pas');
    jouerMc(PORT_MINIO, `mc mb --ignore-existing l/${BUCKET} >/dev/null`);

    // --- 1. l'arrangement : un Spark qui TOURNE, un témoin avant l'instantané, l'instantané, un témoin après ------------------------------------------------
    const cree = api('POST', '/v1/sparks', { name: SPARK, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25,
                                             memory_bytes: GIO / 2, storage_bytes: 3 * GIO, network_bps: 50_000_000 });
    dire(`création : ${JSON.stringify(cree).slice(0, 160)}`);
    api('POST', `/v1/sparks/${SPARK}/apply`);
    api('POST', `/v1/sparks/${SPARK}/start`);
    await jusqua('le Spark tourne', () => api('GET', `/v1/sparks/${SPARK}`).state === 'running', { delai: 600, pas: 5 });
    const idOrigine = api('GET', `/v1/sparks/${SPARK}`).id;
    await jusqua('la cellule répond à Incus', () => dans(SPARK, 'true').code === 0, { delai: 180, pas: 3 });
    dans(SPARK, 'echo avant > /root/temoin-avant && sync');
    const snap = api('POST', `/v1/sparks/${SPARK}/snapshots`, { name: 'etat-sain' });
    dire(`instantané : ${JSON.stringify(snap).slice(0, 120)}`);
    dans(SPARK, 'echo apres > /root/temoin-apres && sync');
    verdict('le témoin « avant » et le témoin « après » existent dans la cellule d\'origine',
      JSON.stringify(fichiers(SPARK).sort()) === JSON.stringify(['temoin-apres', 'temoin-avant']), fichiers(SPARK).join(' '));

    // --- 2. la destination et UNE génération, produites par le vrai fil de la Forge ---------------------------------------------------------------------------
    const dest = api('PUT', '/v1/backup/target', { password: MOT, endpoint_url: `http://10.0.2.2:${PORT_MINIO}`, region: 'us-east-1', bucket: BUCKET,
                                                  addressing: 'path', access_key_id: ADMIN.utilisateur, secret_access_key: ADMIN.motDePasse });
    if (!dest.cle) throw new Error(`la destination n'est pas posée : ${JSON.stringify(dest).slice(0, 300)}`);
    const confirme = api('POST', '/v1/backup/target/key/confirm', { password: MOT, key: dest.cle });
    verdict('la destination est saine (la batterie V1–V12 contre un vrai MinIO, depuis la VM)', confirme.state === 'saine', `état : ${confirme.state}`);
    api('POST', `/v1/sparks/${SPARK}/backup`);
    const couverture = await jusqua('une génération validée', () => {
      const c = api('GET', `/v1/sparks/${SPARK}/backup`).coverage;
      return c?.last_generation && !c.current && (c.snapshots ?? []).every((s) => s.mark === 'sauvegarde') ? c : null;
    }, { delai: 1200, pas: 10 });
    dire(`génération : ${couverture.last_generation}`);
    const avantS3 = objets();
    verdict('une VRAIE génération existe au S3 (export et manifeste)', /export\.enc/.test(avantS3) && /manifeste\.enc/.test(avantS3), avantS3.split('\n').length + ' objets');

    // --- 3. DÉTRUIRE depuis la confirmation, puis ouvrir la récupération depuis le message de sortie (console, souris et clavier) -----------------------------------
    await ouvrirSpark(page, url, SPARK);
    await page.click('.entete-entite [data-commande="delete"]');
    await page.waitForSelector('[data-frappe="delete"]', { timeout: 30000 });
    await page.keyboard.type(SPARK);
    await page.click('[data-confirme="delete"]');
    await page.waitForSelector('[data-sortie-suppression]', { timeout: 120000 });
    verdict('le Spark est détruit : plus d\'instance Incus, plus de ligne au registre',
      !incus(`list -f csv -c n`).sortie.split('\n').includes(SPARK) && api('GET', `/v1/sparks/${SPARK}`).detail?.error === 'not_found',
      incus('list -f csv -c n').sortie.replace(/\n/g, ' '));
    await capturer(page, 'spk166-vm-sortie-suppression', { hauteur: 900 });
    await page.locator('[data-sortie-recuperer]').focus();
    await page.keyboard.press('Enter');
    await modale.waitFor({ timeout: 60000 });
    await page.waitForSelector('#recuperation-apercu .rapport-liste li', { timeout: 120000 });
    const controles = await page.locator('#recuperation-apercu').innerText();
    verdict('les contrôles passent sur un Incus réel (versions, admission, nom, adresse)', /Les contrôles passent/.test(controles), controles.replace(/\s+/g, ' ').slice(0, 400));
    await capturer(page, 'spk166-vm-controles', { hauteur: 1500 });

    // --- 4. l'instantané CHOISI, puis la récupération : un export réel importé par un Incus réel -------------------------------------------------------------------
    await page.check('input[name="snapshot"][value="etat-sain"]');
    await page.waitForFunction(() => /ramenée à « etat-sain »/.test(document.querySelector('#recuperation-apercu')?.textContent ?? ''), null, { timeout: 120000 });
    await page.click('dialog#sauvegarde [data-engage="sauvegarde"]');
    await page.waitForSelector('dialog#sauvegarde .succes[role="status"], dialog#sauvegarde .refus[role="alert"]', { timeout: 1500000 });
    const rapport = await page.locator('dialog#sauvegarde').innerText();
    await capturer(page, 'spk166-vm-rapport', { hauteur: 1800 });
    verdict('la récupération aboutit sur un Incus réel (le rapport dit « récupéré », rien d\'échoué)', new RegExp(`« ${SPARK} » est récupéré`).test(rapport) && !/La récupération a échoué/.test(rapport),
      rapport.replace(/\s+/g, ' ').slice(0, 700));

    // --- 5. ce que Incus dit ensuite : le Spark est de retour, ARRÊTÉ, son identité reprise, ses instantanés, son S3 intact --------------------------------------------
    const revenu = api('GET', `/v1/sparks/${SPARK}`);
    verdict('le Spark est de retour, ARRÊTÉ, avec son identité d\'origine', revenu.state === 'stopped' && revenu.id === idOrigine, `état ${revenu.state}, identité reprise : ${revenu.id === idOrigine}`);
    const instantanes = incus(`snapshot list ${SPARK} -f csv -c n`).sortie.split('\n').filter(Boolean);
    verdict('l\'instance Incus porte l\'instantané choisi (et aucun plus récent)', JSON.stringify(instantanes) === JSON.stringify(['etat-sain']), instantanes.join(' ') || 'aucun');
    verdict('le S3 n\'a pas bougé d\'un octet (récupérer LIT)', objets() === avantS3, `${objets().split('\n').length} objets avant et après`);
    verdict('la garde ZFS du volume est RETIRÉE après le retour à l\'instantané (SPK-168)',
      !/true/.test(incus(`storage volume get spark container/${SPARK} zfs.remove_snapshots`).sortie), incus(`storage volume get spark container/${SPARK} zfs.remove_snapshots`).sortie.trim() || 'absente');

    // --- 6. LE TÉMOIN : démarré, le Spark récupéré a le fichier d'avant l'instantané, et n'a plus celui d'après -----------------------------------------------------
    api('POST', `/v1/sparks/${SPARK}/start`);
    await jusqua('le Spark récupéré démarre', () => api('GET', `/v1/sparks/${SPARK}`).state === 'running', { delai: 300, pas: 5 });
    await jusqua('la cellule répond', () => dans(SPARK, 'true').code === 0, { delai: 180, pas: 3 });
    const temoins = fichiers(SPARK).sort();
    verdict('LE TÉMOIN : celui d\'avant l\'instantané est là, celui d\'après n\'y est plus', JSON.stringify(temoins) === JSON.stringify(['temoin-avant']),
      `fichiers : ${temoins.join(' ') || 'aucun'} ; contenu de « avant » : ${dans(SPARK, 'cat /root/temoin-avant').sortie.trim()}`);

    // --- 7. la COPIE à côté de l'original : le remède de la MAC (Incus 7.6 refuse deux NIC de même MAC) --------------------------------------------------------------
    const demande = api('POST', '/v1/backup/recover', { spark_id: idOrigine });
    if (!demande.id) throw new Error(`la copie n'est pas demandée : ${JSON.stringify(demande).slice(0, 400)}`);
    const copieLue = await jusqua('la copie est finie', () => {
      const r = api('GET', `/v1/backup/recoveries/${demande.id}`);
      return r.state && r.state !== 'en_cours' ? r : null;
    }, { delai: 1500, pas: 10 });
    verdict('la copie est récupérée sous « recup-banc-recupere » (identité neuve)', copieLue.state === 'terminee' && copieLue.spark === COPIE,
      `état ${copieLue.state}, nom ${copieLue.spark}, ${copieLue.error_message ?? ''}`);
    const macOriginal = incus(`config get ${SPARK} volatile.eth0.hwaddr`).sortie.trim();
    const macCopie = incus(`config get ${COPIE} volatile.eth0.hwaddr`).sortie.trim();
    dire(`MAC original [${macOriginal}] ; MAC copie avant démarrage [${macCopie}]`);
    api('POST', `/v1/sparks/${COPIE}/start`);
    const copieTourne = await jusqua('la copie démarre', () => api('GET', `/v1/sparks/${COPIE}`).state === 'running', { delai: 300, pas: 5 }).catch(() => false);
    verdict('LA COPIE DÉMARRE À CÔTÉ DE L\'ORIGINAL EN MARCHE (le remède de la MAC, jamais éprouvé avant)', Boolean(copieTourne),
      `état Incus : ${incus(`list ${COPIE} -f csv -c s`).sortie.trim()} ; MAC de la copie après : [${incus(`config get ${COPIE} volatile.eth0.hwaddr`).sortie.trim()}] ; ${api('GET', `/v1/sparks/${COPIE}`).last_error ?? ''}`);
    if (!copieTourne) {
      // Le diagnostic reste dans le journal du banc : pourquoi Incus n'a pas démarré la copie, et ce qui la distingue de l'original.
      dire(`DIAGNOSTIC journal de démarrage de la copie :\n${incus(`info ${COPIE} --show-log`).sortie.split('\n').slice(-40).join('\n')}`);
      dire(`DIAGNOSTIC configuration, original puis copie (écart) :\n${ssh(`diff <(sudo incus config show ${SPARK} --expanded) <(sudo incus config show ${COPIE} --expanded) | head -40`, { tolerer: true, delai: 60 }).sortie}`);
    }
    if (copieTourne) {
      await jusqua('la copie répond', () => dans(COPIE, 'true').code === 0, { delai: 180, pas: 3 });
      verdict('la copie porte l\'état au moment de la sauvegarde : les DEUX témoins',
        JSON.stringify(fichiers(COPIE).sort()) === JSON.stringify(['temoin-apres', 'temoin-avant']), fichiers(COPIE).join(' '));
    }
    verdict('le S3 est toujours intact après la copie', objets() === avantS3, 'objets relus');
    dire(`console du navigateur : ${bruits.length} message(s)`);
  } catch (erreur) {
    verdict('l\'épreuve SPK-166 est allée au bout', false, erreur.message);
  } finally {
    await navigateur.close().catch(() => {});
    retirerConteneurs(MINIO_VM);
  }
}
