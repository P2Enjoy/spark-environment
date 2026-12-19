/**
 * @verifies docs/BACKLOG.md#SPK-211 (tranche D) · docs/DAT.md §43.7 bis.4 (l'avis
 *           après une écriture ; la case « Recréer ensuite », COCHÉE par défaut,
 *           qui nomme les conteneurs, à l'acceptation et à l'import ; absente et
 *           dite quand rien ne lit le fichier ou que l'inventaire est illisible ;
 *           le bouton dit ce qu'il fera ; la recréation ne touche que ceux que la
 *           case a nommés) · docs/DESIGN_SYSTEM.md §6.10, §14.4, §14.5, §14.6 ·
 *           docs/DESIGN_SYSTEM_APP.md SPK-DS-65
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ENV_DOCKER_VIDE, FICHIER_SECRETS, FICHIER_VARIABLES, RECREATION_ENV_VIDE, enRetardPour,
  fichierDe, nommesParLaCase, renderCaseRecreer, renderRecreationEnv,
} from './recreation.js';
import { PROPOSITIONS_VIDE, libelleAjout, renderPropositions } from './spark-suggestions.js';
import { IMPORT_VIDE, libelleImport, renderImportEnv } from './env-import.js';

const retard = (fichier) => ({ state: 'a_recreer', reads: [FICHIER_VARIABLES, FICHIER_SECRETS],
  files: [fichier], changed_at: '2026-12-19T10:04:00.000000+00:00',
  definition: { project: 'devis', service: 'api', configFiles: ['/srv/devis/compose.yml'] } });
const pret = (...containers) => ({ status: 'pret', erreur: null, releve: { state: 'ok', containers } });
const API = { name: 'devis-api-1', env: retard(FICHIER_SECRETS) };
const WORKER = { name: 'devis-worker-1', env: { state: 'a_jour', reads: [FICHIER_VARIABLES] } };
const BASE = { name: 'devis-base-1', env: { state: 'sans_lecture', reads: [] } };

test('la case naît COCHÉE et nomme les conteneurs qui lisent le fichier', () => {
  const html = renderCaseRecreer({ id: 'recreer-secrets', fichiers: [FICHIER_SECRETS],
                                   envDocker: pret(API, WORKER, BASE) });
  assert.match(html, /type="checkbox" id="recreer-secrets" data-recreer-ensuite="recreer-secrets"\s+checked/);
  assert.match(html, /lisent <span class="technique">\/run\/spark\/secrets<\/span> :\s*devis-api-1<\/label>/);
  assert.doesNotMatch(html, /devis-worker-1|devis-base-1/, 'seuls ceux qui lisent CE fichier');
  assert.match(html, /hors de ses volumes est perdu/);
});

test('décochée, elle le reste ; sur un Spark protégé, elle est désactivée et dit la levée', () => {
  assert.doesNotMatch(renderCaseRecreer({ id: 'x', fichiers: [FICHIER_SECRETS],
    envDocker: pret(API), coche: false }), /checked/);
  const gele = renderCaseRecreer({ id: 'x', fichiers: [FICHIER_SECRETS], envDocker: pret(API), gele: true });
  assert.match(gele, /checked disabled/);
  assert.match(gele, /levez la protection sur l’onglet Infos/);
});

test('personne ne lit le fichier, ou l’inventaire est illisible : pas de case, une ligne qui le dit', () => {
  const personne = renderCaseRecreer({ id: 'x', fichiers: [FICHIER_SECRETS], envDocker: pret(BASE) });
  assert.doesNotMatch(personne, /checkbox/);
  assert.match(personne, /Aucun conteneur de ce Spark\s+ne lit <span class="technique">\/run\/spark\/secrets/);
  const illisible = renderCaseRecreer({ id: 'x', fichiers: [FICHIER_SECRETS],
    envDocker: { status: 'erreur', releve: null, erreur: 'Aucun serveur SSH ne répond' } });
  assert.doesNotMatch(illisible, /checkbox/);
  assert.match(illisible, /n’a pas pu être lue \(Aucun serveur SSH ne répond\)/);
  assert.match(illisible, /Rien ne sera recréé/);
  const arrete = renderCaseRecreer({ id: 'x', fichiers: [FICHIER_SECRETS],
    envDocker: { status: 'pret', releve: { state: 'injoignable', titre: 'Ce Spark est arrêté', containers: [] } } });
  assert.match(arrete, /Ce Spark est arrêté\./);
  assert.equal(renderCaseRecreer({ id: 'x', fichiers: [FICHIER_SECRETS], envDocker: null }), '');
});

test('la recréation qui suit ne touche que ceux que la case a NOMMÉS, et pour ce fichier', () => {
  const nommes = nommesParLaCase(pret(API, WORKER), [FICHIER_SECRETS]);
  assert.deepEqual(nommes, ['devis-api-1']);
  const apres = pret(API, { name: 'devis-cron-1', env: retard(FICHIER_SECRETS) },
                     { name: 'devis-web-1', env: retard(FICHIER_VARIABLES) });
  assert.deepEqual(enRetardPour(apres.releve, [FICHIER_SECRETS], nommes).map((c) => c.name), ['devis-api-1'],
    'un conteneur apparu entre-temps, ou en retard pour un autre fichier, n’est pas recréé');
  assert.deepEqual(nommesParLaCase({ status: 'erreur' }, [FICHIER_SECRETS]), []);
});

test('le bouton d’ajout dit qu’il recréera, et seulement si la case agit', () => {
  const secretsSeuls = { name: 'devis-api-1', env: { ...retard(FICHIER_SECRETS), reads: [FICHIER_SECRETS] } };
  const ui = { ...PROPOSITIONS_VIDE, envDocker: pret(secretsSeuls) };
  assert.equal(libelleAjout('secrets', 2, ui), 'Ajouter les 2 retenue(s) et recréer');
  assert.equal(libelleAjout('secrets', 2, { ...ui, recreer: { secrets: false } }), 'Ajouter les 2 retenue(s)');
  assert.equal(libelleAjout('secrets', 2, { ...ui, gele: true }), 'Ajouter les 2 retenue(s)');
  assert.equal(libelleAjout('variables', 1, ui), 'Ajouter les 1 retenue(s)', 'personne ne lit les variables');
  assert.equal(libelleAjout('routes', 1, ui), 'Ajouter les 1 retenue(s)');
});

test('la relecture d’une proposition de secrets porte la case sous le bouton', () => {
  const ui = { ...PROPOSITIONS_VIDE, status: 'pret', ouvert: 'secrets', envDocker: pret(API),
    items: [{ kind: 'secrets', present: true, path: '/run/spark/secrets.?', sha256: 'ab',
              body: 'SMTP_PASSWORD=x\n' }] };
  const html = renderPropositions(ui, ['variables', 'secrets']);
  assert.match(html, /data-recreer-ensuite="recreer-secrets"\s+checked/);
  assert.match(html, /Ajouter les 1 retenue\(s\) et recréer/);
});

test('l’import dans un Spark porte la case, pas celui du catalogue de la Forge', () => {
  const ui = { ...IMPORT_VIDE, open: 'spark', pas: 'relire',
               lignes: [{ nom: 'A', valeur: '1', secret: false, ligne: 1 }] };
  const modale = (o) => `<engage>${o.engagement}</engage>${o.corps}`;
  const spark = renderImportEnv({ portee: 'spark', ui, renderModale: modale, envDocker: pret(API, WORKER) });
  assert.match(spark, /data-recreer-ensuite="recreer-import"\s+checked/);
  assert.match(spark, /devis-api-1, devis-worker-1/);
  assert.match(spark, /<engage>Importer 1 entrée et recréer<\/engage>/);
  const forge = renderImportEnv({ portee: 'forge', ui, renderModale: modale, envDocker: pret(API) });
  assert.doesNotMatch(forge, /recreer-import|et recréer/);
  assert.equal(libelleImport({ ...ui, recreer: false }, { envDocker: pret(API) }), 'Importer 1 entrée');
});

test('l’avis après une écriture nomme ceux qui n’ont pas la valeur, et offre « Recréer les N »', () => {
  const avis = { ...RECREATION_ENV_VIDE, avis: { fichiers: [FICHIER_SECRETS] } };
  const html = renderRecreationEnv(avis, pret(API, WORKER));
  assert.match(html, /<h2 id="titre-recreation-env-carte">Conteneurs à recréer<\/h2>/);
  assert.match(html, /1 conteneur\(s\) n’ont pas encore cette valeur<\/strong> :\s*devis-api-1/);
  assert.match(html, /data-recreation="tous-env"[\s\S]*Recréer les 1<\/button>/);
});

test('l’avis dit aussi quand rien n’est à recréer, et quand on ne sait pas', () => {
  const avis = (f) => ({ ...RECREATION_ENV_VIDE, avis: { fichiers: [f] } });
  assert.match(renderRecreationEnv(avis(FICHIER_VARIABLES), pret(WORKER)),
    /ont déjà la valeur actuelle/);
  assert.match(renderRecreationEnv(avis(FICHIER_SECRETS), pret(BASE)),
    /Aucun conteneur de ce Spark ne lit\s+<span class="technique">\/run\/spark\/secrets/);
  assert.match(renderRecreationEnv(avis(FICHIER_SECRETS), { status: 'erreur', erreur: 'ssh' }),
    /n’a pas pu être lue \(ssh\)[\s\S]*L’onglet Docker dira/);
  assert.equal(renderRecreationEnv(RECREATION_ENV_VIDE, ENV_DOCKER_VIDE), '', 'sans écriture, pas de carte');
});

test('sur un Spark protégé, « Recréer les N » de l’avis est désactivé et nomme la levée', () => {
  const html = renderRecreationEnv({ ...RECREATION_ENV_VIDE, avis: { fichiers: [FICHIER_SECRETS] } },
                                   pret(API), { protege: true });
  assert.match(html, /data-recreation="tous-env"\s+disabled aria-describedby="gel-recreation-env"/);
  assert.match(html, /id="gel-recreation-env"/);
});

test('fichierDe : un secret va dans le fichier volatil', () => {
  assert.equal(fichierDe(true), '/run/spark/secrets');
  assert.equal(fichierDe(false), '/etc/spark/env');
});
