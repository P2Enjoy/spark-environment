/**
 * Épreuve sur la VM du banc : la sortie d'un Spark, par le PRODUIT, sur Incus réel.
 *
 * @verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 bis (un Spark créé par le
 *           produit naît filtré), §78.6 (le socle et l'ACL du Spark sur son
 *           `eth0`, `reject` hors liste), §78.8 (une règle posée par l'API ouvre,
 *           la retirer referme ; l'ACL suit le Spark), §78.11 (NET-SORTIE)
 *
 * Les mesures M1 à M5 (`spk193-mesures`) ont éprouvé les primitives d'Incus sur
 * une cellule jetable. Celle-ci éprouve le CODE de `sparkd` : le Spark est créé,
 * démarré, ouvert et refermé par son API, et l'effet est relevé dans la cellule.
 * La cible hors socle est un écouteur du poste, joint par `10.0.2.2`.
 */
// Aucun navigateur : la facette de la console est SPK-195. La mesure passe par
// SSH et par l'API de sparkd, dans le processus du banc qui tient le verrou.
import { createServer } from 'node:net';

const SPARK = 'epreuve-sortie';
const POSTE = '10.0.2.2';
const PORT = 18587;

function ecouter(port) {
  const tenues = new Set();
  const serveur = createServer((s) => { tenues.add(s); s.on('close', () => tenues.delete(s)); s.on('error', () => {}); });
  return new Promise((ok, ko) => {
    serveur.once('error', ko);
    serveur.listen(port, '127.0.0.1', () => ok({
      fermer: () => new Promise((fin) => { for (const s of tenues) s.destroy(); serveur.close(() => fin()); }),
    }));
  });
}

export default async function jouer({ ssh, api, dire, verdict, jusqua }) {
  const sh = (commande, delai = 120) => ssh(commande, { tolerer: true, delai });
  const tcp = (hote, port) => {
    const r = sh(`sudo incus exec ${SPARK} -- bash -c 'd=$(date +%s%N); `
      + `timeout 8 bash -c "exec 3<>/dev/tcp/${hote}/${port}" 2>/dev/null; c=$?; `
      + `echo "$c $(( ($(date +%s%N) - d) / 1000000 ))"'`, 60);
    const [code, ms] = r.sortie.trim().split(/\s+/).map(Number);
    const issue = code === 0 ? 'ouverte' : code === 124 ? 'expirée' : 'refusée';
    dire(`TCP ${SPARK} → ${hote}:${port} : ${issue} (code ${code}, ${ms} ms)`);
    return { issue, ms };
  };
  const ecouteur = await ecouter(PORT);
  try {
    // --- le Spark, par l'API ----------------------------------------------------------
    api('POST', '/v1/forge/sync');
    // Le catalogue d'images se RELÈVE avant d'être employé (§33.3) : sans ce geste, la
    // création est refusée (`image_refused`, vu au premier passage de cette épreuve).
    dire(`relevé du catalogue : ${JSON.stringify(api('POST', '/v1/images/verify')).slice(0, 200)}`);
    const cree = api('POST', '/v1/sparks', {
      name: SPARK, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25,
      memory_bytes: 512 * 1024 ** 2, storage_bytes: 2 * 1024 ** 3, network_bps: 10_000_000 });
    dire(`création : ${JSON.stringify(cree).slice(0, 200)}`);
    if (!cree.id) throw new Error(`création refusée : ${JSON.stringify(cree).slice(0, 300)}`);
    dire(`application : ${JSON.stringify(api('POST', `/v1/sparks/${SPARK}/apply`)).slice(0, 200)}`);
    dire(`démarrage : ${JSON.stringify(api('POST', `/v1/sparks/${SPARK}/start`)).slice(0, 200)}`);
    await jusqua('la cellule résout un nom', () => sh(
      `sudo incus exec ${SPARK} -- getent hosts deb.debian.org`, 30).code === 0, { delai: 300, pas: 3 });

    const etat = api('GET', `/v1/sparks/${SPARK}/egress`);
    verdict('un Spark créé par le produit NAÎT filtré, et sa cellule le porte',
      etat.filtered === true && etat.cell_filtered === true, JSON.stringify(etat).slice(0, 300));
    const eth0 = sh(`sudo incus config device get ${SPARK} eth0 security.acls`).sortie.trim();
    verdict('l’eth0 nomme le socle et l’ACL du Spark',
      /^spark-socle,spark-sortie-[0-9a-f]{24}$/.test(eth0), eth0);
    const acls = sh(`sudo incus network acl list -f csv`).sortie;
    dire(`ACL d’Incus : ${acls.replace(/\n/g, ' | ')}`);

    // --- le socle, puis le refus ------------------------------------------------------
    const s443 = tcp('deb.debian.org', 443);
    verdict('le socle laisse sortir 443', s443.issue === 'ouverte', s443.issue);
    const avant = tcp(POSTE, PORT);
    verdict(`hors socle, tcp/${PORT} est refusée sur-le-champ (< 2 s)`,
      avant.issue === 'refusée' && avant.ms < 2000, `${avant.issue} en ${avant.ms} ms`);

    // --- une règle de l'API l'ouvre, la retirer la referme -------------------------------
    const pose = api('POST', `/v1/sparks/${SPARK}/egress`, { protocol: 'tcp', ports: String(PORT), label: 'épreuve' });
    verdict('POST /egress pose la règle', pose.rule?.ports === String(PORT) && pose.already_open === false,
      JSON.stringify(pose).slice(0, 200));
    const ouverte = tcp(POSTE, PORT);
    verdict('la règle posée par l’API ouvre la sortie', ouverte.issue === 'ouverte', ouverte.issue);
    const retrait = api('DELETE', `/v1/sparks/${SPARK}/egress/${pose.rule?.id}`);
    verdict('DELETE /egress retire la règle', retrait.removed?.id === pose.rule?.id, JSON.stringify(retrait).slice(0, 200));
    const refermee = tcp(POSTE, PORT);
    verdict('la retirer referme la sortie', refermee.issue === 'refusée', refermee.issue);

    // --- le préflight ---------------------------------------------------------------------
    const pre = sh(`sudo /opt/sparkd/venv/bin/python -m sparkd.preflight 2>&1 | grep -i 'NET-SORTIE' || true`, 300).sortie;
    dire(`préflight : ${pre}`);
    verdict('NET-SORTIE est relevé par le préflight de la Forge', /NET-SORTIE/.test(pre), pre.slice(0, 300));

    // --- la suppression retire l'ACL du Spark ----------------------------------------------
    const nomAcl = eth0.split(',')[1];
    api('POST', `/v1/sparks/${SPARK}/delete`);
    const apres = sh(`sudo incus network acl list -f csv`).sortie;
    verdict('supprimer le Spark retire son ACL et garde le socle',
      !apres.includes(nomAcl) && apres.includes('spark-socle'), apres.replace(/\n/g, ' | '));
  } finally {
    sh(`sudo incus delete -f ${SPARK} 2>&1`, 120);
    await ecouteur.fermer();
  }
}
