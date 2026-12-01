/**
 * Épreuve sur la VM du banc : les analyses de sécurité d'une Forge montée par le cloud-init, jouées pour de vrai.
 *
 * @spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3 (les outils posés par l'amorce, les signatures tenues à jour),
 *       §79.4 (l'unité, ses minuteurs, le verrou), §79.5 (la liste fermée sur une Ubuntu 26.04 neuve), §79.6 (le
 *       rapport et sa lecture par sparkd) · CLAUDE.md §8 (une détection vient d'un vrai fichier, vu par le vrai ClamAV),
 *       §15 bis
 * @verifies docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3 à §79.6 : sur une Forge neuve, les quatre outils sont installés
 *       par l'amorce, les deux minuteurs actifs, les signatures téléchargées, les trois contrôles du préflight verts ;
 *       une analyse rapide n'a rien à signaler ; le fichier de test EICAR posé dans une cellule est détecté par l'analyse
 *       complète, attribué à son Spark, décrit par son empreinte ; une analyse demandée pendant une autre est sautée,
 *       puis nommée par le rapport suivant.
 *
 * Ce qu'un LOCATAIRE fait — déposer un fichier dans sa cellule — passe par `incus exec` sur la VM : le produit ne le
 * propose pas. Le fichier EICAR n'est pas un logiciel malveillant : c'est la chaîne de test que tout antivirus
 * reconnaît. Il est gardé ici en base64, pour que l'antivirus du poste ne prenne pas cette source pour une menace.
 * Aucun navigateur : SPK-198 n'a pas d'écran, l'onglet est SPK-199.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk198-analyse"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { createHash } from 'node:crypto';

const SPARK = 'temoin';
const EICAR_B64 = 'WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=';
const EICAR_CHEMIN = '/root/spk198-eicar.com';
const OUTILS = ['clamscan', 'freshclam', 'chkrootkit', 'debsums'];
const MINUTEURS = ['spark-analyse-rapide.timer', 'spark-analyse-complete.timer'];
const PYTHON = '/opt/sparkd/venv/bin/python';

export default async function jouer({ verdict, dire, ssh, api, jusqua }) {
  const dans = (cmd) => ssh(`sudo incus exec ${SPARK} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`, { tolerer: true, delai: 120 });
  const releve = () => api('GET', '/v1/forge/analyses');

  // --- 1. Ce que l'amorce a posé -------------------------------------------------------------------------------------------
  const presents = OUTILS.filter((o) => ssh(`command -v ${o}`, { tolerer: true }).code === 0);
  verdict('§79.3 : l\'amorce a installé les quatre outils d\'analyse', presents.length === OUTILS.length, presents.join(', '));
  const actifs = MINUTEURS.filter((m) => ssh(`systemctl is-active ${m}`, { tolerer: true }).sortie === 'active');
  verdict('§79.4 : les deux minuteurs sont actifs', actifs.length === 2, actifs.join(', ') || 'aucun');
  verdict('§79.3 : clamav-freshclam tient les signatures à jour',
    ssh('systemctl is-active clamav-freshclam', { tolerer: true }).sortie === 'active', ssh('systemctl is-active clamav-freshclam', { tolerer: true }).sortie);
  await jusqua('freshclam a téléchargé les signatures',
    () => ssh('sudo sh -c "test -s /var/lib/clamav/daily.cvd || test -s /var/lib/clamav/daily.cld"', { tolerer: true }).code === 0,
    { delai: 1200, pas: 15 });
  const preflight = JSON.parse(ssh(`sudo ${PYTHON} -c "import json; from sparkd import preflight as p; `
    + `print(json.dumps({v.code: v.etat for v in p.verifier() if v.code.startswith('SEC-ANALYSE')}))"`, { delai: 300 }).sortie || '{}');
  verdict('§79.3 : les trois contrôles SEC-ANALYSE du préflight sont verts', Object.keys(preflight).length === 3
    && Object.values(preflight).every((e) => e === 'ok'), JSON.stringify(preflight));
  const avant = releve();
  verdict('§79.6 : une Forge neuve n\'a jamais été analysée, et sparkd le dit', avant.dernier === null && avant.signatures?.perimees === false
    && avant.minuteurs?.every((m) => m.actif && m.prochaine), JSON.stringify({ dernier: avant.dernier, signatures: avant.signatures?.signatures,
      prochaines: avant.minuteurs?.map((m) => m.prochaine) }));

  // --- 2. L'analyse rapide : la liste fermée sur une Ubuntu 26.04 neuve ----------------------------------------------------
  const debutRapide = Date.now();
  const rapide = ssh('sudo systemctl start spark-analyse@rapide-console.service', { tolerer: true, delai: 1800 });
  const dernierRapide = releve().dernier;
  dire(`analyse rapide : ${((Date.now() - debutRapide) / 1000).toFixed(0)} s, code ${rapide.code}`);
  const rapportRapide = dernierRapide ? api('GET', `/v1/forge/analyses/${dernierRapide.id}`) : {};
  verdict('§79.4 : le geste de la console produit un rapport rapide, déclenché par la console', dernierRapide?.type === 'rapide'
    && dernierRapide?.declenchement === 'console', JSON.stringify(dernierRapide));
  verdict('§79.5 : une Forge neuve n\'a rien à signaler (chaque constat de chkrootkit reconnu sur preuve)',
    rapportRapide.statut === 'propre', JSON.stringify({ statut: rapportRapide.statut, detections: rapportRapide.detections,
      reconnus: rapportRapide.reconnus?.map((r) => r.preuve), erreurs: rapportRapide.erreurs }).slice(0, 1500));

  // --- 3. Un locataire dépose le fichier de test EICAR dans sa cellule ------------------------------------------------------
  const eicar = Buffer.from(EICAR_B64, 'base64');
  const empreinte = createHash('sha256').update(eicar).digest('hex');
  dans(`echo ${EICAR_B64} | base64 -d > ${EICAR_CHEMIN}`);
  verdict('le fichier EICAR est dans la cellule', dans(`sha256sum ${EICAR_CHEMIN}`).sortie.startsWith(empreinte), dans(`ls -l ${EICAR_CHEMIN}`).sortie);

  // --- 4. L'analyse complète, et une rapide demandée pendant qu'elle tourne -------------------------------------------------
  const debutComplete = Date.now();
  ssh('sudo systemctl start --no-block spark-analyse@complete-console.service');
  await jusqua('l\'analyse complète est en cours', () => releve().en_cours?.etat === 'en_cours', { delai: 120, pas: 2 });
  const sautee = ssh('sudo systemctl start spark-analyse@rapide-console.service', { tolerer: true, delai: 300 });
  verdict('§79.4 : une analyse demandée pendant une autre est sautée (le verrou)', sautee.code !== 0
    && /sautée/.test(ssh('sudo journalctl -u spark-analyse@rapide-console.service -n 5 --no-pager', { tolerer: true }).sortie),
    `code ${sautee.code}`);
  const fin = await jusqua('l\'analyse complète est terminée', () => {
    const vu = releve();
    return vu.en_cours === null && vu.dernier?.type === 'complete' ? vu : null;
  }, { delai: 5400, pas: 30 });
  dire(`analyse complète : ${((Date.now() - debutComplete) / 60000).toFixed(1)} min`);
  const complet = api('GET', `/v1/forge/analyses/${fin.dernier.id}`);
  const detection = (complet.detections || []).find((d) => d.outil === 'clamav');
  verdict('§79.5 : l\'analyse complète DÉTECTE le fichier EICAR, attribué à son Spark, chemin relatif à la cellule',
    complet.statut === 'detection' && detection?.cible === `spark:${SPARK}` && detection?.chemin === EICAR_CHEMIN
      && /eicar/i.test(detection?.signature || ''), JSON.stringify(detection));
  verdict('§79.6 : la détection porte l\'empreinte du fichier vu (ce que la quarantaine vérifiera)',
    detection?.fichier?.sha256 === empreinte && detection?.quarantaine === null, JSON.stringify(detection?.fichier));
  verdict('§79.4 : le périmètre nomme la cellule analysée', (complet.perimetre?.sparks_analyses || []).includes(SPARK),
    JSON.stringify(complet.perimetre));
  verdict('§79.4 : l\'analyse sautée est nommée par le rapport suivant',
    (complet.sautees || []).some((s) => s.type === 'rapide' && s.declenchement === 'console'), JSON.stringify(complet.sautees));
  verdict('§79.3 : ClamAV dit la version et la date de ses signatures', Number.isInteger(complet.outils?.clamav?.signatures)
    && Boolean(complet.outils?.clamav?.signatures_date) && complet.outils?.clamav?.bilan?.fichiers > 0, JSON.stringify(complet.outils?.clamav));
  verdict('§79.5 : seule la détection EICAR est une détection', complet.nombres?.detections === 1,
    JSON.stringify(complet.detections?.map((d) => `${d.outil} ${d.cible} ${d.chemin} ${d.signature || d.motif}`)));
  verdict('l\'analyseur n\'a touché aucun fichier analysé : EICAR est toujours là, intact',
    dans(`sha256sum ${EICAR_CHEMIN}`).sortie.startsWith(empreinte), dans(`sha256sum ${EICAR_CHEMIN}`).sortie);
}
