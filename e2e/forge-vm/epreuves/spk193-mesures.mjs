/**
 * Mesure sur la VM du banc : les ACL réseau d'Incus bornent-elles la sortie d'une
 * cellule sans rien casser de ce qui entre ?
 *
 * @verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.6 (les mesures M1 à M5,
 *           préalables à tout code d'application ; vertes le 2026-12-01 sur
 *           Incus 7.7)
 *
 * Ce n'est pas une épreuve du PRODUIT : c'est une mesure des primitives d'Incus,
 * sur une cellule jetable câblée comme le produit câble un Spark — `sparkbr0`,
 * adresse épinglée, `security.port_isolation` et `security.ipv4_filtering`
 * (`translate.CLES_ISOLATION`) —, hors du registre. Les cibles « hors socle »
 * sont des écouteurs TCP du poste, que la machine joint par `10.0.2.2` : une
 * cible déterministe, qui ne dépend d'aucun service d'Internet.
 */
// Aucun navigateur ici : la mesure passe par SSH, dans le processus du banc qui
// tient déjà le verrou des épreuves lourdes.
import { createServer } from 'node:net';

const C = 'mesure-sortie';
const VOISIN = 'mesure-voisin';
const ADRESSE = '10.77.0.201';
const ADRESSE_VOISIN = '10.77.0.203';
const USURPEE = '10.77.0.202';
const POSTE = '10.0.2.2';
const PORTS_POSTE = [18587, 18588, 18589];

/** Des écouteurs du poste, qui acceptent et gardent la connexion ouverte. */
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

export default async function jouer({ ssh, dire, verdict }) {
  const sh = (commande, delai = 300) => ssh(commande, { tolerer: true, delai });
  const ecrire = (titre, r) => dire(`${titre} → code ${r.code}${r.sortie ? ` : ${r.sortie.slice(0, 900)}` : ''}`);
  const poser = (titre, commande) => { const r = sh(`${commande} 2>&1`); ecrire(titre, r); return r; };
  /** Une connexion TCP depuis une cellule : ouverte, refusée vite, ou expirée. */
  const tcp = (cellule, hote, port) => {
    const r = sh(`sudo incus exec ${cellule} -- bash -c 'd=$(date +%s%N); `
      + `timeout 8 bash -c "exec 3<>/dev/tcp/${hote}/${port}" 2>/dev/null; c=$?; `
      + `echo "$c $(( ($(date +%s%N) - d) / 1000000 ))"'`, 60);
    const [code, ms] = r.sortie.trim().split(/\s+/).map(Number);
    const issue = code === 0 ? 'ouverte' : code === 124 ? 'expirée' : 'refusée';
    dire(`TCP ${cellule} → ${hote}:${port} : ${issue} (code ${code}, ${ms} ms)`);
    return { issue, ms };
  };
  const ping = (cellule, hote) => {
    const r = sh(`sudo incus exec ${cellule} -- ping -c1 -W3 ${hote} 2>&1`, 30);
    dire(`ICMP ${cellule} → ${hote} : code ${r.code}`);
    return r.code === 0;
  };
  const resoudre = (cellule, nom) => {
    const r = sh(`sudo incus exec ${cellule} -- getent hosts ${nom}`, 30);
    dire(`DNS ${cellule} ${nom} : code ${r.code} ${r.sortie.trim().slice(0, 80)}`);
    return r.code === 0 && r.sortie.trim() !== '';
  };
  const lancer = (nom, adresse) => {
    poser(`création ${nom}`, `sudo incus init images:ubuntu/24.04 ${nom} -s spark --no-profiles`);
    // `-s spark` pose déjà la racine, même sans profil : MESURÉ le 2026-12-01.
    poser(`eth0 ${nom}`, `sudo incus config device add ${nom} eth0 nic network=sparkbr0 name=eth0 `
      + `ipv4.address=${adresse} security.port_isolation=true security.ipv4_filtering=true`);
    const r = poser(`démarrage ${nom}`, `sudo incus start ${nom}`);
    if (r.code !== 0) throw new Error(`la cellule ${nom} ne démarre pas`);
    sh(`for i in $(seq 1 60); do sudo incus exec ${nom} -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 2; done`, 200);
  };
  /** Un écouteur HTTP dans une cellule, sur un port. */
  const servir = (cellule, port) => sh(`sudo incus exec ${cellule} -- bash -c `
    + `'nohup python3 -m http.server ${port} >/dev/null 2>&1 & sleep 1'`, 30);

  const ecouteurs = [];
  try {
    for (const port of PORTS_POSTE) ecouteurs.push(await ecouter(port));
    dire(`écouteurs du poste : ${PORTS_POSTE.join(', ')} (joints par ${POSTE})`);
    ecrire('version d’Incus', sh(`sudo incus version 2>&1`));
    ecrire('ACL existantes', sh(`sudo incus network acl list -f csv 2>&1`));
    ecrire('pilote de pare-feu', sh(`sudo incus query /1.0 2>&1 | grep -o '"firewall": *"[a-z]*"'`));

    lancer(C, ADRESSE);
    lancer(VOISIN, ADRESSE_VOISIN);
    servir(C, 8080);
    servir(VOISIN, 80);

    // --- avant : tout sort ---------------------------------------------------------
    const avant = tcp(C, POSTE, 18587);
    verdict('AVANT : la sortie n’est pas filtrée (tcp/18587 ouverte)', avant.issue === 'ouverte', avant.issue);

    // --- les ACL --------------------------------------------------------------------
    poser('ACL socle', `sudo incus network acl create spark-socle`);
    poser('socle tcp', `sudo incus network acl rule add spark-socle egress action=allow protocol=tcp destination_port=22,80,443 description=socle`);
    poser('socle icmp', `sudo incus network acl rule add spark-socle egress action=allow protocol=icmp4 description=socle`);
    poser('ACL du Spark', `sudo incus network acl create spark-${C}`);
    const attache = poser('attache à eth0', `sudo incus config device set ${C} eth0 `
      + `security.acls=spark-socle,spark-${C} security.acls.default.egress.action=reject `
      + `security.acls.default.ingress.action=allow`);
    verdict('les ACL s’attachent à un eth0 isolé (port_isolation + ipv4_filtering)', attache.code === 0, attache.sortie.slice(0, 300));
    ecrire('eth0 après attache', sh(`sudo incus config device show ${C} 2>&1`));
    ecrire('nft : chaînes ACL', sh(`sudo nft list ruleset 2>&1 | grep -n -i 'acl' | head -40`));

    // --- M1 -------------------------------------------------------------------------
    const s443 = tcp(C, 'deb.debian.org', 443);
    const s22 = tcp(C, 'github.com', 22);
    const s80 = tcp(C, 'deb.debian.org', 80);
    verdict('M1 : le socle laisse sortir 443, 22 et 80',
      [s443, s22, s80].every((x) => x.issue === 'ouverte'), `${s443.issue}, ${s22.issue}, ${s80.issue}`);
    verdict('M1 : l’ICMP du socle sort', ping(C, '1.1.1.1'));
    const hors = tcp(C, POSTE, 18587);
    verdict('M1 : hors socle, tcp/18587 est REFUSÉE vite (reject, < 2 s)',
      hors.issue === 'refusée' && hors.ms < 2000, `${hors.issue} en ${hors.ms} ms`);
    poser('règle du Spark tcp 18587', `sudo incus network acl rule add spark-${C} egress action=allow protocol=tcp destination_port=18587 description=mesure`);
    const ouverte = tcp(C, POSTE, 18587);
    verdict('M1 : une règle du Spark l’ouvre (union du socle et du Spark)', ouverte.issue === 'ouverte', ouverte.issue);
    poser('règle bornée à une destination', `sudo incus network acl rule add spark-${C} egress action=allow protocol=tcp destination_port=18588 destination=${POSTE}/32 description=mesure`);
    const bornee = tcp(C, POSTE, 18588);
    const ailleurs = tcp(C, '1.1.1.1', 18588);
    verdict('M1 : une règle bornée à une destination ouvre CETTE destination seulement',
      bornee.issue === 'ouverte' && ailleurs.issue !== 'ouverte', `${bornee.issue} / ${ailleurs.issue}`);
    poser('retrait de la règle 18587', `sudo incus network acl rule remove spark-${C} egress action=allow protocol=tcp destination_port=18587 description=mesure`);
    const refermee = tcp(C, POSTE, 18587);
    verdict('M1 : la retirer la referme', refermee.issue !== 'ouverte', refermee.issue);
    // La forme que le produit emploiera : l'ACL réécrite EN ENTIER (§39.4).
    const json = JSON.stringify({ description: 'mesure', egress: [
      { action: 'allow', protocol: 'tcp', destination_port: '18589', state: 'enabled', description: 'remplacée' }], ingress: [] });
    poser('ACL réécrite en entier (PUT)', `sudo incus query -X PUT -d '${json}' /1.0/network-acls/spark-${C}`);
    const p89 = tcp(C, POSTE, 18589);
    const p88 = tcp(C, POSTE, 18588);
    verdict('M1 : réécrire l’ACL en entier ouvre la nouvelle règle et retire l’ancienne',
      p89.issue === 'ouverte' && p88.issue !== 'ouverte', `18589 ${p89.issue}, 18588 ${p88.issue}`);

    // --- M2 -------------------------------------------------------------------------
    verdict('M2 : le DNS de la Forge résout toujours', resoudre(C, 'deb.debian.org'));
    poser('redémarrage (nouveau bail)', `sudo incus restart ${C}`);
    sh(`sleep 8`, 30);
    const adresse = sh(`sudo incus list ${C} -c 4 -f csv`).sortie.trim();
    verdict('M2 : après redémarrage, la cellule reprend son adresse (DHCP)', adresse.startsWith(ADRESSE), adresse);
    servir(C, 8080);

    // --- M3 -------------------------------------------------------------------------
    const direct = sh(`curl -s -o /dev/null -w '%{http_code}' --max-time 8 http://${ADRESSE}:8080/`, 30).sortie.trim();
    verdict('M3 : la Forge joint un port de la cellule (le chemin de Caddy pour une route)', direct === '200', direct);
    poser('port publié', `sudo incus config device add ${C} pub-18080 proxy listen=tcp:0.0.0.0:18080 connect=tcp:${ADRESSE}:8080`);
    const publie = sh(`curl -s -o /dev/null -w '%{http_code}' --max-time 8 http://127.0.0.1:18080/`, 30).sortie.trim();
    verdict('M3 : un port publié (device proxy) répond', publie === '200', publie);
    poser('port publié nat=true', `sudo incus config device add ${C} pub-18081 proxy nat=true listen=tcp:10.77.0.1:18081 connect=tcp:${ADRESSE}:8080`);
    const nat = sh(`curl -s -o /dev/null -w '%{http_code}' --max-time 8 http://10.77.0.1:18081/`, 30).sortie.trim();
    verdict('M3 : un port publié en nat=true répond', nat === '200', nat);

    // --- M4 -------------------------------------------------------------------------
    // Une adresse et un port déjà ouverts (18589, l'ACL réécrite) : un nom à
    // résoudre échouerait par le DNS, et la mesure dirait vrai pour une autre raison.
    const legitime = tcp(C, POSTE, 18589);
    verdict('M4 : avant l’usurpation, 18589 sort', legitime.issue === 'ouverte', legitime.issue);
    sh(`sudo incus exec ${C} -- bash -c 'ip addr flush dev eth0; ip addr add ${USURPEE}/24 dev eth0; ip route add default via 10.77.0.1'`, 30);
    const usurpee = tcp(C, POSTE, 18589);
    verdict('M4 : sous une adresse usurpée, la cellule ne sort plus', usurpee.issue !== 'ouverte', usurpee.issue);
    poser('remise en état', `sudo incus restart ${C}`);
    sh(`sleep 8`, 30);

    // --- M5 -------------------------------------------------------------------------
    const ssh22 = tcp(C, '10.77.0.1', 22);
    verdict('M5 : le 22 de la Forge reste fermé à la cellule (spark_filter)', ssh22.issue !== 'ouverte', ssh22.issue);
    const lateral = tcp(C, ADRESSE_VOISIN, 80);
    verdict('M5 : le voisin reste injoignable, même sur un port du socle (isolation)', lateral.issue !== 'ouverte', lateral.issue);

    // --- SPK-197 : la source du relevé, RELEVÉE seulement -------------------------------
    // MESURÉ le 2026-12-01 sur Ubuntu 26.04 : ni l'outil `conntrack` ni
    // `/proc/net/nf_conntrack` n'existent. Le relevé a sa propre mesure (SPK-197) ;
    // celle-ci ne fait que redire ce que la machine offre.
    ecrire('outil conntrack', sh(`command -v conntrack || echo absent`));
    ecrire('/proc/net/nf_conntrack', sh(`sudo test -r /proc/net/nf_conntrack && echo présent || echo absent`));
  } finally {
    for (const nom of [C, VOISIN]) sh(`sudo incus delete -f ${nom} 2>&1`, 120);
    for (const acl of ['spark-socle', `spark-${C}`]) sh(`sudo incus network acl delete ${acl} 2>&1`, 60);
    for (const e of ecouteurs) await e.fermer();
  }
}
