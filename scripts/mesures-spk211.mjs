#!/usr/bin/env node
/**
 * Banc SPK-211 : le repère « À recréer » contre un VRAI Docker, avec les
 * commandes que le CODE compose — la lecture des créations, la lecture des
 * définitions, la recréation. Aucune copie à la main : si le code change, c'est
 * le code qui est mesuré.
 *
 * @verifies docs/BACKLOG.md#SPK-211 (tranche B) · docs/DAT.md §43.7 bis.1 (la
 *           lecture des définitions ne rend aucune valeur), §43.7 bis.3 (les
 *           trois conditions et les états), §37.7.5 (la recréation fait relire)
 *
 * Ce que le banc établit, et qui ne se prouve pas sans Docker :
 *   1. `compose config --no-env-resolution`, tel que la console le lance, nomme
 *      les fichiers lus par `env_file:` et ne rend AUCUNE valeur — le secret posé
 *      n'apparaît pas dans sa sortie ;
 *   2. la lecture des créations rend, pour chaque conteneur, une création à la
 *      nanoseconde et sa définition Compose ;
 *   3. un changement daté APRÈS la création marque « À recréer » le service qui
 *      lit le fichier, et pas le voisin qui ne le lit pas ;
 *   4. un redémarrage (`docker restart`) ne lève pas le repère, et le conteneur
 *      porte toujours l'ancienne valeur — le constat de `devis` ;
 *   5. la recréation que la console lance lève le repère au relevé suivant, et la
 *      nouvelle valeur est lue.
 *
 * Les chemins des deux fichiers viennent de `env_delivery`, comme en production
 * (`sparkd` les dit) ; ici, deux fichiers d'un dossier jetable, parce qu'on
 * n'écrit pas `/etc/spark` sur le poste. Conteneurs `alpine` jetables, projet au
 * nom unique, retirés en sortant. Ni navigateur, ni pile : ce n'est pas une
 * épreuve lourde (CLAUDE.md §15 bis) et il ne prend pas le verrou, comme le banc
 * de SPK-132.
 *
 *   node scripts/mesures-spk211.mjs        # code 0 si tout est vert, 1 sinon
 *
 * Prérequis : Docker et son greffon Compose, l'image `alpine:latest` en local.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  A_RECREER, A_JOUR, SANS_LECTURE, CREATIONS, analyserCreations, commandeDefinitions,
  lecturesDe, etatEnv,
} from '../apps/webui/host/docker-env.js';
import { commandeRecreer } from '../apps/webui/host/gestes-docker.js';

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('node scripts/mesures-spk211.mjs — banc SPK-211 (voir l’en-tête du fichier).');
  process.exit(0);
}
if (process.argv.length > 2) {
  console.error('Aucun argument attendu (voir --help).');
  process.exit(2);
}

const sh = (commande) => {
  const r = spawnSync('sh', ['-c', commande], { encoding: 'utf8' });
  return { code: r.status, sortie: r.stdout ?? '', erreurs: r.stderr ?? '' };
};
const doit = (commande) => {
  const r = sh(commande);
  if (r.code !== 0) throw new Error(`« ${commande} » a échoué (${r.code}) : ${r.erreurs}`);
  return r.sortie;
};

const projet = `spk211banc${process.pid}`;
const dossier = mkdtempSync(join(tmpdir(), 'spk211-'));
const variables = join(dossier, 'env');
const secrets = join(dossier, 'secrets');
const SECRET = 'sk_live_spk211_ne_doit_pas_traverser';

let echecs = 0;
const constat = (vrai, texte) => {
  console.log(`${vrai ? '✔' : '✖'} ${texte}`);
  if (!vrai) echecs += 1;
};
const valeur = (nom) => doit(`docker exec ${nom} sh -c 'echo $JETON'`).trim();
const instant = () => new Date().toISOString().replace('Z', '000+00:00');

/** Le relevé tel que la console le calcule, pour les conteneurs du banc. */
function releve(livraison) {
  const creations = analyserCreations(doit(CREATIONS));
  const etats = {};
  for (const [nom, creation] of creations) {
    if (!nom.startsWith(projet)) continue;
    const services = lecturesDe(doit(commandeDefinitions(creation.compose)));
    etats[nom] = etatEnv({ creation, lus: services.get(creation.compose.service), livraison });
  }
  return etats;
}

try {
  writeFileSync(join(dossier, 'compose.yml'), [
    'services:',
    '  app:',
    '    image: alpine:latest',
    '    command: ["sleep", "600"]',
    `    env_file: ["${variables}", "${secrets}"]`,
    '  voisin:',
    '    image: alpine:latest',
    '    command: ["sleep", "600"]',
    '',
  ].join('\n'));
  writeFileSync(variables, 'LOG=info\n');
  writeFileSync(secrets, `JETON="${SECRET}"\n`);
  doit(`cd '${dossier}' && docker compose -p ${projet} up -d --quiet-pull 2>&1`);
  const app = `${projet}-app-1`;
  const voisin = `${projet}-voisin-1`;
  const livraison = (changeSecrets) => ({
    variables: { path: variables, changed_at: null },
    secrets: { path: secrets, changed_at: changeSecrets } });

  // 1. La lecture des définitions : les chemins, pas les valeurs.
  const compose = analyserCreations(doit(CREATIONS)).get(app)?.compose;
  const sortie = doit(commandeDefinitions(compose));
  constat(!sortie.includes(SECRET) && !sortie.includes('LOG=info'),
    '1. la lecture des définitions ne rend aucune valeur');
  constat([...lecturesDe(sortie).get('app')].join(',') === `${variables},${secrets}`,
    '1. elle nomme les deux fichiers lus par « app »');

  // 2. Les créations, à la nanoseconde.
  const creation = analyserCreations(doit(CREATIONS)).get(app)?.created ?? '';
  constat(/\.\d{9}Z$/.test(creation), `2. création à la nanoseconde : ${creation}`);

  // 3. Le fichier des secrets change après la création.
  writeFileSync(secrets, 'JETON="nouveau"\n');
  const change = instant();
  let etats = releve(livraison(change));
  constat(etats[app]?.state === A_RECREER, `3. « app » est à recréer (${etats[app]?.state})`);
  constat(etats[voisin]?.state === SANS_LECTURE, `3. le voisin ne lit rien (${etats[voisin]?.state})`);

  // 4. Redémarrer ne lève pas le repère, et l'ancienne valeur reste.
  doit(`docker restart -t 1 ${app}`);
  etats = releve(livraison(change));
  constat(etats[app]?.state === A_RECREER && valeur(app) === SECRET,
    '4. après « docker restart », toujours à recréer, ancienne valeur');

  // 5. La recréation de la console lève le repère.
  const recree = sh(commandeRecreer(compose));
  constat(recree.code === 0, `5. la recréation aboutit (code ${recree.code})`);
  etats = releve(livraison(change));
  constat(etats[app]?.state === A_JOUR && valeur(app) === 'nouveau',
    `5. après « Recréer » : à jour, nouvelle valeur (${etats[app]?.state})`);
} catch (erreur) {
  console.error(`✖ le banc s’est interrompu : ${erreur.message}`);
  echecs += 1;
} finally {
  sh(`docker ps -aq --filter label=com.docker.compose.project=${projet} | xargs -r docker rm -f >/dev/null 2>&1`);
  rmSync(dossier, { recursive: true, force: true });
  const restes = sh(`docker ps -aq --filter name=${projet}`).sortie.trim();
  constat(!restes, 'conteneurs du banc retirés');
}

console.log(echecs ? `\n${echecs} constat(s) en échec.` : '\nBanc SPK-211 : vert.');
process.exit(echecs ? 1 : 0);
