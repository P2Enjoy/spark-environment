/**
 * Pile jetable pour les parcours E2E.
 *
 * @spec docs/BACKLOG.md#SPK-24, docs/BACKLOG.md#SPK-70 ·
 *       docs/DAT.md §29.2 (le harnais monte sa propre
 *       pile), §28 (la pile de développement et le seed)
 *
 * Le harnais démarre `sparkd` et l'hôte console lui-même, sur des ports libres,
 * avec un registre jetable seedé. S'appuyer sur une pile déjà lancée ferait
 * dépendre le verdict de son état : un Spark ajouté à la main rendrait la suite
 * verte alors qu'elle ne devrait pas l'être.
 */

import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { cp, mkdtemp, writeFile, readFile, rm, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { prendreLeVerrou, rendreLeVerrou } from './verrou.mjs';
import { monterDoublonDnsPublic } from './dns-public-doublon.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const PYTHON = join(RACINE, 'services', 'sparkd', '.venv', 'bin', 'python');

/** Demande un port libre au système. */
function portLibre() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function attendre(url, { tentatives = 60, delaiMs = 250, quoi }) {
  for (let i = 0; i < tentatives; i += 1) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* pas encore là */ }
    await new Promise((r) => setTimeout(r, delaiMs));
  }
  throw new Error(`${quoi} n'a pas répondu sur ${url} après ${tentatives * delaiMs} ms.`);
}

function lancer(commande, args, env, journal) {
  const enfant = spawn(commande, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const garder = (bloc) => { journal.push(String(bloc)); };
  enfant.stdout.on('data', garder);
  enfant.stderr.on('data', garder);
  return enfant;
}

/**
 * Monte une pile complète et rend de quoi la piloter et la démonter.
 *
 * Le seed est appliqué AVANT le démarrage de `sparkd` : le pilote factice tient
 * son état dans un fichier voisin du registre (docs/DAT.md §28.4), et peupler
 * après coup laisserait le processif servir un registre qu'il n'a pas relu.
 */
export async function monterPile({ dns = null, notify = null, github = null, dnsPublic = null } = {}) {
  // SPK-106 · docs/DAT.md §29.8 : UNE seule pile lourde à la fois sur ce poste.
  //
  // Le verrou est pris ICI, avant la première allocation, parce que c'est le
  // seul passage que TOUS les harnais traversent — ceux d'aujourd'hui et ceux
  // qu'on écrira. Dans le `Makefile`, il ne protégerait que les cibles qu'on
  // pense à emprunter, et un `node e2e/…` direct monte la même pile.
  //
  // Il LÈVE plutôt qu'il n'attend : deux campagnes lancées en parallèle sont
  // une erreur de conduite, pas une file d'attente. Le refus nomme qui tient.
  prendreLeVerrou();
  // SPK-214 · §82.11 : dès qu'un fournisseur DNS est doublé, une route sur un
  // domaine hors de ses zones se lit dans le DNS PUBLIC. Le doublon est donc
  // monté avec lui, même si le parcours ne le demande pas : sans lui, la pile
  // interrogerait les vrais serveurs du monde (§28.1).
  const dnsPublicMonte = dns && !dnsPublic ? await monterDoublonDnsPublic() : null;
  dnsPublic ??= dnsPublicMonte;
  const dossier = await mkdtemp(join(tmpdir(), 'spark-e2e-'));
  const registre = join(dossier, 'spark.db');
  const inventaire = join(dossier, 'servers.json');
  const portSparkd = await portLibre();
  const portConsole = await portLibre();
  const journal = [];

  // SPK-40 · docs/DAT.md §36.10.9 : une VRAIE paire de clés, dans le dossier
  // jetable. Les deux moitiés de la signature sont prouvées séparément par leurs
  // preuves unitaires ; ce qui manquait est la JONCTION — la console qui signe,
  // la Forge qui vérifie, la ligne qui le porte. Un doublon des deux côtés ne
  // prouverait que la fidélité des doublons.
  //
  // L'identité est `console/local`, celle-là même que l'hôte console déclare
  // dans `x-spark-actor` (§36.10.8) : la Forge vérifierait sinon une signature
  // contre une identité que le journal n'inscrit pas.
  const cle = join(dossier, 'signature');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'e2e', '-f', cle]);
  // SPK-82 · §53.3 bis : la clé que la console est censée employer pour joindre
  // la Forge. Le serveur `local` n'en emploie AUCUNE — il n'y a pas de SSH —, et
  // le §42.10.3 répond donc « je n'accorderai rien », ce qui est juste et rend
  // l'octroi inéprouvable. Une VRAIE clé, produite par `ssh-keygen` : son
  // empreinte est calculée comme en exploitation, et la preuve mesure le
  // produit au lieu du doublon.
  const cleConsole = join(dossier, 'console-poste');
  execFileSync('ssh-keygen',
    ['-q', '-t', 'ed25519', '-N', '', '-C', 'poste-e2e', '-f', cleConsole]);
  const signataires = join(dossier, 'allowed_signers');
  await writeFile(signataires,
    `console/local namespaces="spark-audit" ${await readFile(`${cle}.pub`, 'utf8')}`);

  const envSparkd = {
    SPARKD_DB: registre,
    SPARKD_DRIVER: 'fake',
    SPARKD_BIND: `127.0.0.1:${portSparkd}`,
    SPARKD_ALLOWED_SIGNERS: signataires,
    // SPK-62 · §47.3 : le canal hors bande. Absent, la fonction se DÉSACTIVE et
    // ce n'est pas une panne — c'est l'état par défaut des autres parcours, et
    // c'est aussi ce que le produit fait sans réglage.
    ...(notify ? { SPARKD_NOTIFY_URL: notify } : {}),
    PYTHONPATH: join(RACINE, 'services', 'sparkd', 'src'),
  };

  // 1. Le seed, par la commande du dépôt, sur ce registre jetable.
  await new Promise((resolve, reject) => {
    const seed = lancer(PYTHON, ['-m', 'sparkd.seed'], envSparkd, journal);
    seed.on('exit', (code) => (code === 0
      ? resolve()
      : reject(new Error(`seed sorti en ${code} :\n${journal.join('')}`))));
  });

  // 2. `sparkd`, sur son port libre.
  //
  // `let` et non `const` : la Forge se COUPE et se remonte au cours d'un
  // parcours (§22.4.6 bis), sur le même port, et le démontage doit tuer celle
  // qui tourne alors — pas celle qui a démarré ici.
  let sparkd = lancer(PYTHON, ['-m', 'sparkd'], envSparkd, journal);
  await attendre(`http://127.0.0.1:${portSparkd}/healthz`, { quoi: 'sparkd' });

  // 3. L'inventaire de la console pointe sur CE sparkd (docs/DAT.md §28.2).
  await writeFile(inventaire, JSON.stringify([
    // `signingKey` désigne une clé PUBLIQUE (§36.10.8) : aucun secret n'entre
    // dans l'inventaire, et c'est vrai ici comme en production.
    // SPK-77 · §38.8.5 : l'adresse par laquelle le MONDE atteint cette Forge est
    // DÉCLARÉE. Le transport de la pile est une boucle locale — comme celui
    // d'un alias `ssh` en exploitation —, et sans cette déclaration l'inventaire
    // DNS n'aurait rien à rapprocher.
    { name: 'local', kind: 'local', host: '127.0.0.1', port: portSparkd,
      publicAddress: '203.0.113.10', signingKey: `${cle}.pub` },
  ]));

  // 4. L'hôte console.
  //
  // `SPARK_ENV_FILE` pointe sur un fichier du dossier JETABLE, et il est posé
  // même quand aucun DNS n'est demandé : sans lui, la Forge lirait le `.env` du
  // poste et un parcours automatique parlerait au VRAI fournisseur, donc à des
  // zones en exploitation (SPK-47, docs/DAT.md §38.1).
  const envConsole = join(dossier, '.env');
  // SPK-178 · §71.6 : le jeton GitHub d'un parcours est celui du DOUBLON, jamais
  // un vrai. Sans doublon demandé, aucun jeton n'est posé : la fonction est
  // désactivée, ce qui est précisément l'état « sans jeton » à éprouver.
  await writeFile(envConsole, [
    ...(dns
      ? [`SCW_SECRET_KEY=jeton-de-doublon`,
         `SCW_DEFAULT_ORGANIZATION_ID=organisation-de-doublon`,
         `SPARK_DNS_BASE_URL=${dns.baseUrl}`,
         ...(dns.motif ? [`SPARK_DNS_ALLOW_PATTERN=${dns.motif}`] : [])]
      : []),
    ...(github ? [`SPARK_GITHUB_DEPLOY_TOKEN=${github.jeton}`] : []),
  ].join('\n'));

  // L'environnement de l'hôte console, nommé pour que la console relançable de
  // SPK-117 reçoive EXACTEMENT les mêmes doublons, sur un autre port.
  const envHoteConsole = {
    SPARK_CONSOLE_PORT: String(portConsole),
    SPARK_CONSOLE_STATE: inventaire,
    SPARK_ENV_FILE: envConsole,
    // SPK-100 · §53.3 : l'interrupteur SANS lequel les cinq doublons
    // ci-dessous sont inertes. Le poser ici, et nulle part ailleurs, est ce qui
    // fait qu'un `SPARK_DOCKER_COMMAND` exporté dans un shell d'exploitation ne
    // remplace plus rien. La console affiche un bandeau tant qu'il est actif :
    // les captures de ce harnais le portent, et c'est exact.
    SPARK_EPREUVE: '1',
    // SPK-43 · §37.4.2 bis : le doublon du transport. La pile n'a pas de `sshd`
    // dans ses Sparks — son pilote est factice —, et sans lui aucun parcours ne
    // pourrait éprouver le flux, la saisie et la fermeture qui tue.
    //
    // « site-vitrine » porte le cas du §37.2 : son chemin NORMAL meurt aussitôt
    // — c'est ce que produit un `sshd` muet — tandis que son DÉPANNAGE
    // fonctionne, puisqu'il passe par la Forge et non par le `sshd`. C'est la
    // situation réelle, et c'est toute la raison d'être du §37.3.
    // SPK-44 · §37.4.2 bis : le doublon du relevé Docker. La pile n'a pas de
    // `sshd` dans ses Sparks — son pilote est factice —, donc sans lui aucun
    // parcours ne pourrait lire un inventaire. Il remplace la COMMANDE lancée,
    // pas le mécanisme : le découpage, le classement et l'écran sont ceux de la
    // production.
    //
    // « printf » plutôt qu'un fichier : la sortie est celle qu'un vrai
    // `docker ps --format` produirait, tabulée, avec un conteneur en marche et
    // un arrêté — le second étant justement ce qu'on vient chercher.
    // Le doublon répond PAR GESTE (§37.6 ter) : inspecter et lire les journaux
    // ne rendent pas la même chose, et « parti » échoue en 1 comme le vrai
    // Docker le fait pour un conteneur supprimé entre deux relevés.
    // Le doublon répond PAR GESTE (§37.6 ter) : inspecter et lire les journaux
    // ne rendent pas la même chose. La vraie commande arrive en « $0 », ce qui
    // permet de distinguer un conteneur présent, un conteneur muet et un
    // conteneur DISPARU — qui échoue en 1, comme le vrai Docker.
    // Le doublon répond PAR GESTE (§37.6 ter) : inspecter et lire les journaux
    // ne rendent pas la même chose. La vraie commande arrive en « $0 », ce qui
    // permet de distinguer un conteneur présent, un conteneur MUET et un
    // conteneur DISPARU — qui échoue en 1, comme le vrai Docker.
    //
    // `%b` et non `%s` : les tabulations sont écrites dans les arguments, et
    // `%s` les rendrait littéralement — les lignes ne se découperaient plus.
    SPARK_DOCKER_COMMAND: JSON.stringify({
      ps: "printf '%b\\n'"
        + " 'abc123\\thelo-web-1\\trunning\\tUp 2 minutes\\tnginx:alpine\\t0.0.0.0:8080->80/tcp'"
        + " 'def456\\thelo-base-1\\texited\\tExited (0)\\tpostgres:16\\t'"
        // SPK-45 tranche 2 : un conteneur SANS shell, pour éprouver au clavier
        // le refus du §37.4.7. Une image « distroless » n'en embarque aucun.
        + " 'ghi789\\tdistroless-1\\trunning\\tUp 5 minutes\\tgcr.io/distroless/static\\t'",
      stats: "printf '%b\\n' 'helo-web-1\\t0.03%\\t12.3MiB / 2GiB\\t0.60%'",
      // L'ordre compte : les listes se reconnaissent à leur gabarit, le
      // conteneur à son nom, et le nom seul viendrait avant le gabarit.
      inspect: 'case "$0" in'
        + " *parti*) echo 'Error: No such object: parti' >&2; exit 1 ;;"
        + " *NetworkSettings*) printf '%b\\n' 'helo_default\\t172.18.0.2' ;;"
        + " *Mounts*) printf '%b\\n'"
        + " 'volume\\thelo_data\\t/var/lib/postgresql/data\\trw' ;;"
        + " *distroless-1*) printf '%b\\n' '/distroless-1\\trunning\\t0"
        + "\\t2026-08-20T18:52:01Z\\t\\t0\\tgcr.io/distroless/static' ;;"
        // SPK-132 · §37.7.5 : les étiquettes de Compose, au bout de la ligne.
        // « helo-web-1 » et « helo-base-1 » viennent d'une pile ; « distroless-1 »
        // a été lancé par `docker run` et n'en porte aucune.
        + " *helo-base-1*) printf '%b\\n' '/helo-base-1\\texited\\t137"
        + "\\t2026-08-20T18:52:01Z\\t2026-08-20T18:52:18Z\\t2\\tpostgres:16"
        + "\\thelo\\tbase\\t/srv/helo\\t/srv/helo/compose.yml\\t\\tFalse' ;;"
        + " *) printf '%b\\n' '/helo-web-1\\trunning\\t0"
        + "\\t2026-08-20T18:52:01Z\\t\\t0\\tnginx:alpine"
        + "\\thelo\\tweb\\t/srv/helo\\t/srv/helo/compose.yml\\t\\tFalse' ;;"
        + ' esac',
      // SPK-45, tranche 2 · §37.4.7 : le SONDAGE du shell. « helo-web-1 » porte
      // bash, « helo-base-1 » n'a que sh, « distroless-1 » n'a aucun shell et
      // rend 127 sur sa SORTIE STANDARD — comme le vrai Docker, et c'est ce que
      // le parcours doit éprouver.
      exec: 'case "$0" in'
        + " *parti*) echo 'Error response from daemon: No such container: parti' >&2;"
        + ' exit 1 ;;'
        + " *distroless*) printf '%b\\n' 'OCI runtime exec failed: exec failed:"
        + " unable to start container process: exec: \"sh\": executable file not"
        + " found in $PATH'; exit 127 ;;"
        + " *helo-base-1*) printf '%b\\n' '/bin/sh' ;;"
        + " *) printf '%b\\n' '/bin/bash' ;;"
        + ' esac',
      // SPK-45 · §37.7.1 : les quatre gestes, avec les codes MESURÉS sur un vrai
      // Docker. « helo-base-1 » est arrêté, donc le tuer rend 1 avec « is not
      // running » — le seul geste non idempotent. « parti » a disparu.
      start: "case \"$0\" in"
        + " *parti*) echo 'Error response from daemon: No such container: parti' >&2;"
        + ' exit 1 ;;'
        + " *) printf '%b\\n' \"${0##* }\" ;;"
        + ' esac',
      stop: "case \"$0\" in"
        + " *parti*) echo 'Error response from daemon: No such container: parti' >&2;"
        + ' exit 1 ;;'
        + " *) printf '%b\\n' \"${0##* }\" ;;"
        + ' esac',
      restart: "case \"$0\" in"
        + " *parti*) echo 'Error response from daemon: No such container: parti' >&2;"
        + ' exit 1 ;;'
        + " *) printf '%b\\n' \"${0##* }\" ;;"
        + ' esac',
      // SPK-132 · §37.7.5 : la recréation. Compose écrit sa progression sur la
      // sortie d'erreur, et son erreur EN DERNIER — mesuré. Le service « base »
      // échoue comme Compose le fait sur une image absente avec `--pull never`.
      compose: "case \"$0\" in"
        + " *base*) printf '%b\\n' ' Container helo-base-1 Recreate'"
        + " 'Error response from daemon: No such image: postgres:16' >&2; exit 1 ;;"
        // SPK-211 · §43.7 bis.3 : une recréation réussie DATE le nouveau
        // conteneur — le dernier mot de la commande est le service, cité. La
        // lecture des créations rend ensuite cette date, et le repère tombe.
        + ` *) s=$(printf %s "\${0##* }" | tr -d "'");`
        + ` date -u +%Y-%m-%dT%H:%M:%S.%NZ > ${JSON.stringify(join(dossier, 'recree-'))}"$s";`
        + " printf '%b\\n' ' Container recree Recreate' ' Container recree Started' >&2 ;;"
        + ' esac',
      // SPK-211 · §43.7 bis.3 : la création de chaque conteneur, à la
      // nanoseconde, et ses étiquettes Compose. « helo-web-1 » a été créé avant
      // toute écriture d'environnement de la campagne, sauf s'il a été recréé
      // depuis ; « distroless-1 » n'a pas d'étiquettes (`docker run`).
      creations: `w=${JSON.stringify(join(dossier, 'recree-web'))};`
        + ` b=${JSON.stringify(join(dossier, 'recree-base'))};`
        + " cw=2026-08-20T18:51:30.000000000Z; [ -f \"$w\" ] && cw=$(cat \"$w\");"
        + " cb=2026-08-20T18:51:30.000000000Z; [ -f \"$b\" ] && cb=$(cat \"$b\");"
        + " printf '%b\\n'"
        + " \"/helo-web-1\\t$cw\\thelo\\tweb\\t/srv/helo\\t/srv/helo/compose.yml\\t\\tFalse\""
        + " \"/helo-base-1\\t$cb\\thelo\\tbase\\t/srv/helo\\t/srv/helo/compose.yml\\t\\tFalse\""
        + " '/distroless-1\\t2026-08-20T18:51:30.000000000Z\\t\\t\\t\\t\\t\\t'",
      // SPK-211 · §43.7 bis.1 : la lecture des définitions, sans aucune valeur.
      // « web » lit les deux fichiers du Spark, « base » n'en lit aucun.
      config: "printf '%s\\n' '"
        + JSON.stringify({ name: 'helo', services: {
          web: { image: 'nginx:alpine', env_file: [{ path: '/etc/spark/env' },
                                                   { path: '/run/spark/secrets' }] },
          base: { image: 'postgres:16' } } })
        + "'",
      kill: "case \"$0\" in"
        + " *parti*) echo 'Error response from daemon: cannot kill container:"
        + " parti: No such container' >&2; exit 1 ;;"
        + " *helo-base-1*) echo 'Error response from daemon: cannot kill"
        + " container: helo-base-1: container helo-base-1 is not running' >&2;"
        + ' exit 1 ;;'
        + " *) printf '%b\\n' \"${0##* }\" ;;"
        + ' esac',
      // Deux cents lignes PILE pour « helo-web-1 » : la borne du §37.6 ter est
      // atteinte, donc l'écran doit annoncer une troncature. « helo-base-1 »
      // n'écrit rien, ce qui n'est pas la même chose qu'un conteneur disparu.
      //
      // La DEUXIÈME lecture de « helo-web-1 » échoue en 1. C'est la course du
      // §37.6 ter, et c'est le seul moyen de l'éprouver au clavier : le
      // locataire a supprimé son conteneur pendant qu'on le regardait, et
      // « Relire les journaux » tombe alors sur un conteneur disparu. Un témoin
      // dans le dossier de la pile la rend déterministe et reproductible.
      logs: 'case "$0" in'
        + " *parti*) echo 'Error: No such container: parti' >&2; exit 1 ;;"
        + ' *helo-web-1*)'
        + ` if [ -f ${JSON.stringify(join(dossier, 'logs-vus'))} ]; then`
        + " echo 'Error: No such container: helo-web-1' >&2; exit 1; fi;"
        + ` touch ${JSON.stringify(join(dossier, 'logs-vus'))};`
        + " i=1; while [ $i -le 200 ]; do"
        + " printf '2026-08-20T18:52:%02d.000000000Z ligne %d\\n'"
        + ' "$((i % 60))" "$i"; i=$((i + 1)); done ;;'
        + ' *helo-base-1*) : ;;'
        + ' *) : ;;'
        + ' esac',
    }),
    // SPK-40 · §36.10.9 : le doublon de SIGNATURE répond PAR GESTE, comme celui
    // de Docker au §37.6 ter. Il ÉCHOUE sur le relevé de topologie — pour que
    // l'avertissement du §36.10.8 se voie réellement à l'écran — et délègue tout
    // le reste au VRAI `ssh-keygen -Y sign`. Une seule pile porte ainsi la
    // chaîne signée ET l'échec dit.
    //
    // Le message imité est celui d'OpenSSH, MESURÉ : « Load key … : No such file
    // or directory ». C'est lui que `classer()` doit reconnaître pour rendre
    // « agent muet » plutôt qu'un échec sans nom.
    //
    // `SSH_AUTH_SOCK` est VIDÉ : un agent du poste qui exécute la série ne doit
    // pas décider du verdict. La clé privée est voisine de la publique, et c'est
    // le cas du poste sans agent que le §36.10.8 admet.
    SPARK_SIGN_COMMAND:
      'case "$(cat "$0")" in'
      + ' *\'"path":"/v1/forge/sync"\'*)'
      + ` echo 'Load key "${cle}.pub": No such file or directory' >&2; exit 255 ;;`
      + ' *) SSH_AUTH_SOCK=; export SSH_AUTH_SOCK;'
      + ` exec ssh-keygen -Y sign -f ${JSON.stringify(`${cle}.pub`)}`
      + ' -n spark-audit "$0" ;;'
      + ' esac',
    // SPK-82 · §53.3 bis : le cinquième doublon, un CHEMIN de fichier et jamais
    // une clé en ligne.
    SPARK_CONSOLE_IDENTITY: `${cleConsole}.pub`,
    SPARK_TERMINAL_COMMAND: JSON.stringify({
      // Le relai brut est nécessaire pour éprouver CSI/DSR : `cat` laisse le
      // pilote canonique transformer ESC en `^[` avant de le réémettre.
      '*': 'node e2e/terminal-doublon.mjs',
      'site-vitrine': { ssh: 'false', rescue: 'cat' },
    }),
    // SPK-87 · §51.1 : la pile de preuves n'a pas de Forge a redemarrer, et le
    // REFUS est justement ce qu'il faut eprouver. Le doublon rend un noyau cible
    // SANS module ZFS : c'est l'etat qui doit faire disparaitre le geste.
    SPARK_REBOOT_COMMAND:
      "cat >/dev/null; printf 'courant=7.0.0-15-generic\\ncible=7.0.0-31-generic"
      + "\\nzfs=absent\\nrequis=oui\\n'",
    // Le `.env` du poste ne doit pas se réintroduire par l'environnement hérité.
    SCW_SECRET_KEY: '', SCW_DEFAULT_ORGANIZATION_ID: '', SPARK_DNS_ALLOW_PATTERN: '',
    SPARK_DNS_BASE_URL: '',
    // SPK-178 · §71.6 : le sixième doublon. Vide sans parcours GitHub : le
    // jeton du poste ne doit pas non plus se réintroduire par l'héritage.
    SPARK_GITHUB_DEPLOY_TOKEN: '',
    SPARK_GITHUB_BASE_URL: github ? github.baseUrl : '',
    // SPK-214 · §82.11 : le huitième doublon, les serveurs du DNS PUBLIC. Vide sans
    // le parcours qui en a besoin — une valeur héritée du poste ne doit pas s'y
    // réintroduire. Sans fournisseur DNS, aucune lecture publique ne part.
    SPARK_DNS_RESOLVER: dnsPublic ? dnsPublic.serveur : '',
    // SPK-181 · §73.2 : le septième doublon. La pile n'a pas de SSH ; il rend
    // une sortie d'apt et l'issue 0, et nomme les paquets reçus en arguments.
    SPARK_UPGRADE_COMMAND:
      "cat >/dev/null; for p in \"$@\"; do printf 'Setting up %s (doublon) ...\\n' \"$p\"; done;"
      + " printf 'marqueur=code:0\\n'",
  };
  const consoleHost = lancer('node', [join(RACINE, 'apps', 'webui', 'host', 'main.js')],
                             envHoteConsole, journal);
  await attendre(`http://127.0.0.1:${portConsole}/api/servers`, { quoi: "l'hôte console" });
  const consolesRelancables = [];

  const base = `http://127.0.0.1:${portConsole}`;

  return {
    base,
    portSparkd,
    /** Lecture directe de `sparkd`, pour CONSTATER un effet (docs/DAT.md §29.3).
     *  Jamais pour atteindre un écran ni pour accomplir un geste. */
    /**
     * SPK-166 · docs/DAT.md §67.11 (livraison D) : une SECONDE Forge réelle — son registre, son coffre, sa clé de sauvegarde, son Incus de doublon — qui sauvegarde dans le MÊME
     * S3 : de quoi montrer « Une autre Forge » et récupérer avec la clé qu'on retape. Un processus à part (`python -m sparkd.seed --autre-forge`), comme le seed de la pile : il
     * rend en JSON ce qu'il faut pour la lire, jamais le secret d'accès au S3. Rien n'est écrit à la main dans le bucket.
     */
    faireVivreUneAutreForge({ url, bucket, acces, secret, prefixe = '' }) {
      const sortie = execFileSync(PYTHON, ['-m', 'sparkd.seed', '--autre-forge', url, '--bucket', bucket, '--acces', acces, '--secret', secret,
        '--prefixe', prefixe, '--dossier', join(dossier, 'autre-forge')],
      { env: { ...process.env, PYTHONPATH: join(RACINE, 'services', 'sparkd', 'src') }, encoding: 'utf8' });
      return JSON.parse(sortie.trim().split('\n').pop());
    },
    async lireSparkd(chemin) {
      const r = await fetch(`http://127.0.0.1:${portSparkd}${chemin}`);
      return { status: r.status, corps: await r.json().catch(() => null) };
    },
    /**
     * Les commandes que le produit a RÉELLEMENT passées dans une cellule.
     *
     * SPK-94 · docs/DAT.md §42.2 ter, §28.4 : le doublon Incus persiste son
     * état à côté du registre, et il y garde ce qui lui a été demandé. C'est la
     * seule façon de CONSTATER un effet qui ne se voit pas à l'écran — la pose
     * de droits dans la cellule n'a pas de rendu, et le §15 de `CLAUDE.md`
     * exige quand même de la prouver.
     *
     * Lecture seule, comme `lireSparkd` : on constate, on n'agit pas (§29.3).
     */
    async commandesCellule(nom) {
      const brut = await readFile(`${registre}.incus.json`, 'utf8').catch(() => '{}');
      const etat = JSON.parse(brut);
      return (etat[nom]?.commands ?? []).map((c) => c.join(' '));
    },
    /**
     * Les fichiers que le produit a RÉELLEMENT posés dans une cellule.
     *
     * SPK-104 · docs/DAT.md §54.4 : une note écrite à l'écran doit ARRIVER dans
     * la cellule, et c'est la moitié du trajet qui intéresse l'agent. Elle n'a
     * aucun rendu — aucune route ne sert les fichiers d'une cellule —, et le
     * §15 de `CLAUDE.md` exige quand même de la prouver.
     *
     * Lecture seule, comme `commandesCellule` juste au-dessus : on constate.
     */
    async fichiersCellule(nom) {
      const brut = await readFile(`${registre}.incus.json`, 'utf8').catch(() => '{}');
      return JSON.parse(brut)[nom]?.files ?? {};
    },
    /**
     * Les devices que le doublon porte pour une cellule — ceux que le produit
     * a posés.
     *
     * SPK-111 · docs/DAT.md §59.3 : un lien privé est un device proxy en
     * nat=true, qu'aucune route ne rend ; le §15 de `CLAUDE.md` exige quand
     * même de prouver qu'il est posé, puis retiré.
     *
     * Lecture seule, comme `fichiersCellule` : on constate.
     */
    async devicesCellule(nom) {
      const brut = await readFile(`${registre}.incus.json`, 'utf8').catch(() => '{}');
      return JSON.parse(brut)[nom]?.devices ?? {};
    },
    /**
     * Écrit sur `sparkd` en CONTOURNANT l'interface (`CLAUDE.md` §10).
     *
     * À ne pas confondre avec `lireSparkd`, qui constate un effet. Ici on agit,
     * ce que le §29.3 interdit pour ATTEINDRE un écran ou accomplir un geste.
     * L'unique usage admis est celui que le `CLAUDE.md` §10 exige : « toute
     * règle d'accès doit être vérifiée par une requête directe qui contourne
     * l'interface ». Masquer un bouton n'est qu'une aide ; la requête, elle,
     * reste formable à la main, et c'est cela qu'on éprouve.
     */
    async ecrireSparkd(chemin, corps = null, methode = 'POST') {
      const r = await fetch(`http://127.0.0.1:${portSparkd}${chemin}`, {
        method: methode,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(corps ?? {}),
      });
      return { status: r.status, corps: await r.json().catch(() => null) };
    },
    /**
     * Rend au doublon Docker sa mémoire vierge (SPK-44, §37.6 ter).
     *
     * Le témoin qui fait échouer la DEUXIÈME lecture des journaux vit aussi
     * longtemps que la pile. Sans remise à zéro, le premier parcours qui ouvre
     * « helo-web-1 » condamnerait tous les suivants à ne plus jamais lire de
     * journaux — et leur échec ne dirait pas pourquoi.
     */
    async oublierLecturesDocker() {
      await rm(join(dossier, 'logs-vus'), { force: true });
    },
    /**
     * Altère le registre HORS DU PRODUIT (SPK-38, docs/DAT.md §36.1).
     *
     * Aucun geste de l'interface ne peut couper la fin du journal : c'est
     * précisément le propos de l'ancre. Prouver qu'elle voit la troncature
     * exige donc d'écrire dans la base par un autre chemin que l'application,
     * comme le ferait qui aurait pris la main sur la Forge. Ce levier n'existe
     * que pour cela, et il n'atteint que le registre JETABLE de la pile.
     */
    async alterer(sql) {
      await new Promise((resolve, reject) => {
        const script = lancer(PYTHON, ['-c',
          'import sqlite3,sys\n'
          + 'c=sqlite3.connect(sys.argv[1])\n'
          + 'c.executescript(sys.argv[2])\n'
          + 'c.commit()\n'
          + 'c.close()\n',
          registre, sql], {}, journal);
        script.on('exit', (code) => (code === 0
          ? resolve()
          : reject(new Error(`altération sortie en ${code} :\n${journal.join('')}`))));
      });
    },
    /**
     * COUPE la Forge, pour de vrai (SPK-16, docs/DAT.md §22.4.6, §22.4.6 bis).
     *
     * La panne que le responsable a rapportée est une nuit de sommeil : la
     * console reste ouverte, la Forge devient injoignable, et il faut ensuite
     * se reconnecter. Aucun geste de l'interface ne peut produire cela — c'est
     * la machine d'en face qui tombe —, et `CLAUDE.md` §15 demande alors un
     * chemin déterministe plutôt qu'une simulation. Celui-ci ARRÊTE le vrai
     * processus ; la console ne sait rien de cet arrêt, elle le découvre.
     *
     * On attend la SORTIE : tuer sans attendre laisserait le port répondre
     * encore, et le parcours mesurerait alors sa propre impatience.
     */
    async couperSparkd() {
      if (sparkd.exitCode === null) {
        const fini = new Promise((r) => sparkd.once('exit', r));
        sparkd.kill('SIGTERM');
        await fini;
      }
      for (let i = 0; i < 40; i += 1) {
        try { await fetch(`http://127.0.0.1:${portSparkd}/healthz`); }
        catch { return; }
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`sparkd répond encore sur ${portSparkd} après son arrêt.`);
    },
    /** Remonte la Forge sur le MÊME port : c'est la même machine qui revient. */
    async remonterSparkd() {
      sparkd = lancer(PYTHON, ['-m', 'sparkd'], envSparkd, journal);
      await attendre(`http://127.0.0.1:${portSparkd}/healthz`, { quoi: 'sparkd remonté' });
    },
    /**
     * Une SECONDE console, démarrée par son lanceur et HORS DÉPÔT.
     *
     * @spec docs/BACKLOG.md#SPK-117 · docs/DAT.md §62.1 (le lanceur), §62.3 (le
     *       préflight), §40.5 (hors dépôt, la date des fichiers servis)
     *
     * Le redémarrage ne s'offre que sur une console périmée, et rendre périmée
     * la console du dépôt exigerait un commit. Hors dépôt, le produit compare
     * la date de ses fichiers servis (§40.5) : c'est un chemin RÉEL — celui
     * d'une console installée sans Git —, et avancer la date d'un fichier est
     * exactement ce qu'une mise à jour de ces fichiers produit. Rien n'est
     * simulé : ni le lanceur, ni le préflight, ni le redémarrage.
     *
     * Même `sparkd`, même inventaire, mêmes doublons ; seul le port change. Le
     * répertoire de travail reste celui du harnais, pour que les doublons
     * relatifs (`node e2e/terminal-doublon.mjs`) se résolvent comme ailleurs.
     */
    async monterConsoleRelancable() {
      const copie = join(dossier, 'copie', 'apps', 'webui');
      const source = join(RACINE, 'apps', 'webui');
      await cp(source, copie, { recursive: true,
        filter: (chemin) => !chemin.startsWith(join(source, 'node_modules')) });
      await symlink(join(source, 'node_modules'), join(copie, 'node_modules'));
      const port = await portLibre();
      const sortie = [];
      let moduleSain = null;
      const lanceur = lancer('node', [join(copie, 'host', 'lanceur.js')],
                             { ...envHoteConsole, SPARK_CONSOLE_PORT: String(port) }, sortie);
      consolesRelancables.push(lanceur);
      await attendre(`http://127.0.0.1:${port}/api/servers`, { quoi: 'la console relançable' });
      return {
        base: `http://127.0.0.1:${port}`,
        /** Ce que le lanceur et ses consoles successives ont écrit. */
        sortie,
        pid: lanceur.pid,
        /** Le code servi change sous la console : un fichier plus récent. */
        async avancerLeCode() {
          const quand = new Date(Date.now() + 60_000);
          await utimes(join(copie, 'src', 'app.js'), quand, quand);
        },
        /**
         * Un commit qui casse un module de l'hôte : le préflight doit le voir
         * et refuser (§62.3). L'écriture date aussi le fichier, donc la
         * console devient périmée par le même geste — comme dans la réalité.
         */
        async casserLeCode() {
          const module = join(copie, 'host', 'dns.js');
          moduleSain ??= await readFile(module, 'utf8');
          await writeFile(module, `${moduleSain}\nexport const casse = ;\n`);
        },
        async reparerLeCode() {
          if (moduleSain !== null) await writeFile(join(copie, 'host', 'dns.js'), moduleSain);
        },
        vivant: () => lanceur.exitCode === null && lanceur.signalCode === null,
        async demonter() {
          if (lanceur.exitCode !== null || lanceur.signalCode !== null) return;
          const fini = new Promise((r) => lanceur.once('exit', r));
          lanceur.kill('SIGTERM');
          await fini;
        },
      };
    },
    journal,
    async demonter() {
      sparkd.kill('SIGTERM');
      consoleHost.kill('SIGTERM');
      for (const lanceur of consolesRelancables) lanceur.kill('SIGTERM');
      await dnsPublicMonte?.fermer();
      await new Promise((r) => setTimeout(r, 150));
      await rm(dossier, { recursive: true, force: true });
      // Rendu DÈS le démontage, et pas seulement à la sortie du processus : un
      // script qui monte deux piles l'une après l'autre est légitime, et
      // attendre la fin du processus le bloquerait sur lui-même.
      rendreLeVerrou();
    },
  };
}
