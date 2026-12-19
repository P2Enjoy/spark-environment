/**
 * Captures de l'écran liste des Sparks.
 *
 * @verifies docs/BACKLOG.md#SPK-18, #SPK-19, #SPK-20, #SPK-21, #SPK-22,
 *           #SPK-64, #SPK-70, #SPK-97, #SPK-130 ·
 *           docs/DAT.md §24, §25, §26, §27, §43.6, §18.7 · docs/DESIGN_SYSTEM.md §13 (les captures
 *           sont une preuve), §13.1 (validation attendue) · CLAUDE.md §16
 *
 * Les états sont produits depuis un faux `sparkd` local : la DoD demande de voir
 * l'état vide, le chargement, l'erreur et les données longues, et un serveur
 * réel ne les présente pas sur commande.
 */

import { chromium } from 'playwright';

// SPK-106 · docs/DAT.md §29.8 : UNE seule épreuve à la fois sur ce poste.
// Ce script n'appelle pas `monterPile()` — il vise une console déjà servie —
// mais il lance quand même un Chromium, et deux Chromium restent deux Chromium.
// Le verrou est pris ICI, à l'import, donc avant la moindre allocation.
import { prendreLeVerrou } from './verrou.mjs';

prendreLeVerrou();

import { createConsoleHost } from '../apps/webui/host/main.js';
import { ForgeUpdateManager } from '../apps/webui/host/forge-update.js';
import { TunnelManager } from '../apps/webui/host/tunnel.js';
import { SessionManager } from '../apps/webui/host/terminal.js';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';

const SORTIE = new URL('./captures/', import.meta.url).pathname;

const GIO = 1024 ** 3;
const COMMANDES = {
  running: ['delete', 'restart', 'stop'], stopped: ['delete', 'start'],
  pending: ['apply', 'delete'], error: ['delete', 'retry'], creating: [],
};
const SPARKS = [
  { name: 'crm-production', state: 'running', cpu_mode: 'shared', cpu_reservation: 0.5,
    memory_reservation_bytes: 2 * GIO, storage_bytes: 10 * GIO,
    ipv4_address: '10.77.0.16', image: 'images:debian/13' },
  { name: 'boutique', state: 'stopped', cpu_mode: 'shared', cpu_reservation: 1,
    memory_reservation_bytes: 4 * GIO, storage_bytes: 20 * GIO,
    ipv4_address: '10.77.0.17', image: 'images:debian/13' },
  { name: 'postgres-dedie', state: 'creating', cpu_mode: 'dedicated', cpu_cores: 2,
    memory_reservation_bytes: 8 * GIO, storage_bytes: 40 * GIO,
    ipv4_address: '10.77.0.18', image: 'images:debian/13' },
  { name: 'site-vitrine', state: 'error', cpu_mode: 'shared', cpu_reservation: 0.25,
    memory_reservation_bytes: GIO, storage_bytes: 5 * GIO,
    ipv4_address: '10.77.0.19', image: 'images:debian/13',
    last_error: "le noyau a refusé de démarrer la cellule : cgroup indisponible" },
  // SPK-34 : un Spark PROTÉGÉ. Sans lui, la capture de la liste ne montrerait
  // pas le badge, que le §35.4 veut visible partout où le Spark est listé.
  { name: 'analytics', state: 'pending', cpu_mode: 'capped', cpu_max: 0.25,
    memory_reservation_bytes: GIO / 2, storage_bytes: 5 * GIO,
    ipv4_address: '10.77.0.20', image: 'images:debian/13',
    protected: true, protected_at: '2026-08-19T10:00:00' },
].map((s, i) => ({ ...s, id: `S${i + 1}`,
                // SPK-43 · §37.2 : la CELLULE est le signal d'un Spark où l'on
                // peut entrer, et elle n'existe qu'après une application
                // réussie — pas dès l'écriture au registre, contrairement à
                // l'adresse. Un Spark « pending » n'en a donc pas.
                incus_name: s.state === 'pending' ? null : s.name,
                // Un Spark protégé n'accepte AUCUNE commande (§24.1) : c'est le
                // runtime qui le dit, et le factice doit dire la même chose.
                allowed_commands: s.protected ? [] : (COMMANDES[s.state] ?? []),
                transient: ['creating', 'starting', 'stopping', 'deleting'].includes(s.state),
                network_burst_bps: 100_000_000 }));
const LONGS = [
  { ...SPARKS[0],
    name: 'spark-au-nom-particulierement-long-pour-eprouver-la-mise-en-page',
    image: 'images:debian/13/cloud/variante-tres-longue-qui-ne-tient-pas-dans-la-cellule' },
  ...SPARKS.slice(1),
];

const USAGE = {
  'crm-production': { cpu: { used: 1.996, reservation: 0.5, over_limit: false },
    memory: { used_bytes: 174_764_032 }, disk: { used_bytes: 534_981_632 } },
  boutique: { cpu: null, memory: null, disk: null, state: 'stopped' },
  'postgres-dedie': { cpu: { used: null }, memory: { used_bytes: 90_000_000 },
    disk: { used_bytes: 210_000_000 } },
  'site-vitrine': { cpu: { used: null }, memory: null, disk: null },
};

function fauxSsh() { const e = new EventEmitter(); e.stderr = new EventEmitter(); e.kill = () => {}; return e; }

/** Un PTY minimal : il garde le contrat unifié de node-pty, sans faux stdio. */
function fauxPty(commande, args) {
  const e = new EventEmitter();
  e.commande = commande; e.args = args;
  e.write = () => {};
  e.resize = () => {};
  e.kill = () => {};
  e.onData = (ecouter) => { e.on('data', ecouter); return { dispose: () => e.off('data', ecouter) }; };
  e.onExit = (ecouter) => { e.on('exit', ecouter); return { dispose: () => e.off('exit', ecouter) }; };
  return e;
}

/* ------------------------------------------------ supervision (SPK-93, §52) */

const MIO = 1024 ** 2;

/** Une série de seaux, de la FORME que le §52.6 publie. */
function seaux(points, valeur) {
  const debut = Date.parse('2026-09-07T17:00:00Z');
  return Array.from({ length: points }, (_, i) => ({
    at: new Date(debut + i * 15000).toISOString(),
    samples: 1,
    states: ['running'],
    sparks: 4,
    ...valeur(i),
  }));
}

/** Un profil qui respire, pour que la mise à l'échelle ait quelque chose à faire. */
const respire = (base, amplitude) => (i) =>
  base * (1 + amplitude * Math.sin(i / 7) + (amplitude / 3) * Math.sin(i / 2.3));

const CADENCE = {
  enabled: true, interval_seconds: 15, retention_seconds: 604800,
  window: { name: '1h', seconds: 3600, points: 60, bucket_seconds: 60 },
  last_sample_at: '2026-09-07T17:14:45Z',
};

const ETEINT = {
  enabled: false, interval_seconds: 0, retention_seconds: 604800,
  window: { name: '1h', seconds: 3600, points: 60, bucket_seconds: 60 },
  last_sample_at: null,
};

function serieDe(etat, echelle = 1) {
  if (etat === 'vide' || etat === 'desactive') {
    return Array.from({ length: 60 }, (_, i) => ({
      at: new Date(Date.parse('2026-09-07T17:00:00Z') + i * 60000).toISOString(),
      samples: 0, states: [], sparks: 0,
      cpu: null, memory_bytes: null, disk_bytes: null, rx_bps: null, tx_bps: null,
    }));
  }
  const cpu = respire(0.31 * echelle, 0.42);
  const mem = respire(560 * MIO * echelle, 0.18);
  const rx = respire(2.2e6 * echelle, 0.5);
  const disque = respire(487 * MIO * echelle, 0.02);
  return seaux(60, (i) => ({
    cpu: Math.round(cpu(i) * 1e4) / 1e4,
    memory_bytes: Math.round(mem(i)),
    disk_bytes: Math.round(disque(i)),
    rx_bps: Math.round(rx(i)),
    tx_bps: Math.round(rx(i) / 3),
  }));
}

const QUOTAS = {
  cpu: 0.5, cpu_mode: 'shared', cpu_capped: false,
  memory_bytes: 2 * GIO, disk_bytes: 10 * GIO, net_bps: 100_000_000,
};

function metriquesForge(etat) {
  const socle = etat === 'desactive' ? ETEINT : CADENCE;
  return {
    ...socle,
    total: serieDe(etat, 3.4),
    limits: { cpu: 3, memory_bytes: 12 * GIO, disk_bytes: 193 * GIO, net_bps: 1e9 },
    spark_points: 60,
    sparks: SPARKS.map((s) => ({
      spark: s.name,
      state: s.state,
      limits: QUOTAS,
      series: s.state === 'running' ? serieDe(etat, 0.9) : serieDe('vide'),
    })),
  };
}

function metriquesSpark(nom, etat) {
  const declare = SPARKS.find((s) => s.name === nom);
  const arrete = declare && declare.state !== 'running';
  const socle = etat === 'desactive' ? ETEINT : CADENCE;
  return {
    ...socle,
    spark: nom,
    state: declare?.state ?? 'running',
    limits: QUOTAS,
    series: arrete
      // §52.3 : un Spark arrêté a bien une LIGNE par tic — sans mesure.
      ? serieDe('vide').map((p) => ({ ...p, samples: 1, states: [declare.state] }))
      : serieDe(etat),
  };
}

async function demarrer({ sparks = SPARKS, lent = false, casse = false, tunnelRompu = false,
                          refusCreation = false, routeEnAttente = false,
                          // SPK-130 · §18.7 : les états du relevé qu'un pilote
                          // factice ne produit pas — Caddy y est toujours
                          // réconcilié. Posés ici pour qu'ils se VOIENT.
                          diagnosticDegrade = false,
                          // SPK-57 · §49.3 : le refus de RÉTRÉCISSEMENT. Il ne se
                          // provoque pas sur un faux sparkd, il se pose — et le
                          // corps posé est celui RELEVÉ sur le vrai runtime.
                          refusRetrecissement = false,
                          uneSeuleCle = false, refusRestauration = false,
                          hoteNonReleve = false, sansDetailMemoire = false, chaineRompue = false,
                          ancreEnAlerte = false, sansServeur = false,
                          // SPK-53 · §40.3 : l'empreinte que la Forge publie.
                          // Un VRAI commit du dépôt, pour que la comparaison
                          // porte sur une ascendance réelle et non simulée.
                          buildCommit = null,
                          // SPK-85 · §40.6 : le reçu de retour arrière. Il ne se
                          // fabrique pas — il est SEMÉ par le vrai `update()`,
                          // avec des doublons d'installation et de vérification.
                          // Le reste du chemin est celui de la production.
                          forgeUpdates = null,
                          // SPK-44 · §37.6 : le relevé Docker que la console
                          // rendra. Les états d'absence ne se provoquent pas sur
                          // un faux `sshd` — ils se posent.
                          dockerReleve = null,
                          // SPK-44, deuxième tranche : l'inspection et les
                          // journaux d'un conteneur ouvert.
                          dockerConteneur = null, dockerJournaux = null,
                          // SPK-45 : l'issue que le geste rend, et l'inspection
                          // RELUE après lui. Rendre deux fois la même ferait
                          // afficher « en marche » sous « arrêt réussi » — la
                          // contradiction même que le §37.7.2 existe pour
                          // éviter, et une capture qui la montre est fausse.
                          // SPK-93 · §52 : ce que les routes de supervision
                          // rendent. Les états VIDE, « historien désactivé » et
                          // « lecture en échec » ne se provoquent pas contre une
                          // Forge en marche : ils se posent.
                          metriques = 'pleines',
                          gesteRendu = null, dockerConteneurApres = null,
                          // SPK-45 tranche 2 : le sondage du shell (§37.4.7).
                          probeShell = null,
                          // SPK-40 · §36.10.9 : la console n'a PAS pu signer.
                          // On injecte le résultat de la signature plutôt que de
                          // vider un agent : l'écran à capturer est le même, et
                          // le reste du chemin est celui de la production.
                          signatureEchouee = false,
                          // SPK-62 · §47.6 : l'état du canal hors bande. Les
                          // trois situations que l'écran doit distinguer ne se
                          // provoquent pas sur un vrai canal, elles se posent.
                          notify = null,
                          terminaux = null, sondageSshd = null } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'spark-cap-'));
  const chemin = join(dossier, 'servers.json');
  // L'ANCRE vit dans ce dossier jetable, et c'est nécessaire à deux titres :
  // sans chemin explicite elle irait dans le `~/.config/spark` du poste, ce qui
  // ferait dépendre le verdict rendu par la capture de l'état de la machine qui
  // la produit — et y laisserait un fichier (SPK-38, docs/DAT.md §36.2).
  const cheminAncres = join(dossier, 'anchors.json');
  // SPK-41 : DEUX serveurs, sinon le sélecteur ne se voit pas — avec un seul,
  // le produit affiche le nom plutôt qu'un contrôle mort (§22.4.5). La forme du
  // fichier est la version 1 (§22.4.2), et le second est déclaré par ALIAS pour
  // que la capture montre les deux genres.
  await writeFile(chemin, JSON.stringify(sansServeur ? { version: 1, servers: [] } : {
    version: 1,
    current: 'validation',
    servers: [
      { name: 'validation', kind: 'ssh', host: '203.0.113.10', user: 'ubuntu',
        port: 22, remotePort: 9876 },
      { name: 'recette', kind: 'alias', sshHost: 'spark-recette', remotePort: 9876 },
    ],
  }));
  // Pour la capture de l'ALERTE : la console a déjà vu une histoire plus longue
  // que celle que la Forge annoncera. C'est exactement la troncature (§36.9.6).
  await writeFile(cheminAncres, JSON.stringify(ancreEnAlerte
    ? { validation: { head: 'a1b2c3', length: 128, seenAt: '2026-08-19T15:30:00' } }
    : {}));
  const tunnels = new TunnelManager({
    spawn: () => fauxSsh(),
    probe: async () => { if (tunnelRompu) throw new Error('connexion refusée'); },
    probeIntervalMs: 3_600_000, openTimeoutMs: 800,
  });
  const { server } = createConsoleHost({
    tunnels, inventoryPath: chemin, anchorPath: cheminAncres,
    ...(forgeUpdates ? { forgeUpdates } : {}),
    // SPK-43 · §37.3 : le terminal lance un vrai `ssh` et sonde un vrai port.
    // Les captures ont besoin des ÉCRANS, pas d'un réseau : on injecte donc le
    // gestionnaire de sessions et le sondage, comme le font les preuves de
    // routes. Tout le reste du chemin est celui de la production.
    ...(terminaux ? { terminals: terminaux } : {}),
    ...(sondageSshd ? { probeSshd: async () => sondageSshd } : {}),
    ...(probeShell ? { probeShell } : {}),
    ...(signatureEchouee
      ? { signIntention: async () => ({ motif: 'agent_muet', signed: 'e30=' }) }
      : {}),
    ...(dockerReleve ? { readDocker: async (spark) => ({ spark, ...dockerReleve }) } : {}),
    ...(dockerConteneur ? { readContainer: (() => {
      let lu = 0;
      return async () => (dockerConteneurApres && lu++ > 0
        ? dockerConteneurApres : dockerConteneur);
    })() } : {}),
    ...(dockerJournaux ? { readLogs: async () => dockerJournaux } : {}),
    ...(gesteRendu ? { actOnContainer: async (a) => ({ name: a.nom, geste: a.geste,
                                                       ...gesteRendu }) } : {}),
    fetch: async (url, options = {}) => {
      if (lent) await new Promise((r) => setTimeout(r, 4000));
      if (casse) return new Response(JSON.stringify({ detail: { message: 'sparkd a répondu 500 : registre illisible.' } }), { status: 500 });
      // SPK-22 : la carte des cœurs de la Forge.
      if (url.includes('/v1/forge/cores')) return new Response(JSON.stringify({
        physical_cores: 4,
        shared: { cores: [0, 1, 2], cpus: [0, 4, 1, 5, 2, 6], capacity: 6 },
        dedicated: [{ core_id: 3, cpus: [3, 7], spark_id: 'S3' }],
      }), { status: 200 });
      // SPK-93 · §52 : AVANT la branche générique `/v1/forge`, qui contient ce
      // chemin. Placée après, elle rendait la fiche des pools à la supervision,
      // qui affichait alors « Aucun relevé pour l'instant » sur un doublon
      // pourtant plein — et aucune capture de courbe n'a jamais pu être
      // produite. C'est la même précaution que `/v1/forge/cores` juste au-dessus.
      if (url.includes('/metrics')) {
        if (metriques === 'erreur') {
          return new Response(JSON.stringify({
            detail: { error: 'incus_failed', message: 'Le tunnel SSH est rompu.' },
          }), { status: 502 });
        }
        const spark = url.match(/sparks\/([^/]+)\/metrics/);
        return new Response(JSON.stringify(
          spark ? metriquesSpark(decodeURIComponent(spark[1]), metriques)
                : metriquesForge(metriques)), { status: 200 });
      }
      if (url.includes('/v1/forge')) {
        // §27.8 : une topologie jamais relevée n'est pas une panne.
        if (hoteNonReleve) return new Response(JSON.stringify({ detail: {
          error: 'forge_not_synced',
          message: 'La capacité de cette Forge n’a jamais été relevée.',
          remedy: 'POST /v1/forge/sync',
        } }), { status: 409 });
        const GIO = 1024 ** 3;
        return new Response(JSON.stringify({
          hostname: 'spark-experiment',
          // SPK-62 · §47.6. `undefined` quand rien n'est posé : une Forge qui ne
          // rend pas ce champ n'est pas une Forge sans canal (§14.5).
          ...(notify ? { notify } : {}),
          // SPK-53 · §40.2 : `null` vaut « non estampillée », et c'est une
          // réponse. La console ne doit pas la confondre avec « à jour ».
          build: buildCommit
            ? { commit: buildCommit, version: `0.0.0+${buildCommit.slice(0, 12)}`,
                dirty: false, committed_at: null, installed_at: null,
                installed_from: null }
            : { commit: null, version: '0.0.0+inconnue', dirty: false,
                committed_at: null, installed_at: null, installed_from: null },
          cpu: { cores_total: 4, threads_total: 8, cores_dedicated: 1 },
          memory: { total_bytes: 94 * GIO },
          reserves: {
            ...(sansDetailMemoire
              ? { memory_bytes: 18 * GIO, arc_bytes: 0, margin_bytes: 0, storage_bytes: 0 }
              : { memory_bytes: 18 * GIO, arc_bytes: 16 * GIO, margin_bytes: 2 * GIO,
                  storage_bytes: 0 }),
            // SPK-30 : la marge de métadonnées grossit l'alloué du disque ; la
            // capture doit montrer que l'écart est expliqué (docs/DAT.md §8.8.2).
            storage_metadata_margin_bytes: 64 * 1024 * 1024,
            storage_metadata_total_bytes: 4 * 64 * 1024 * 1024,
          },
          pools: {
            cpu: { capacity: 6, allocated: 2.5, available: 3.5, overcommit: 2 },
            memory: { capacity: 76 * GIO, allocated: 12 * GIO, available: 64 * GIO, overcommit: 1 },
            storage: { capacity: 193 * GIO, allocated: 40 * GIO, available: 153 * GIO, overcommit: 1 },
            network: { capacity: 1e9, allocated: 3e8, available: 7e8, overcommit: 1 },
          },
          addresses: { capacity: 200, used: 4, free: 196,
                       dhcp_dynamic_range: '10.77.0.240-10.77.0.254' },
          topology_synced_at: '2026-08-19T14:05:00',
          reservation_guarantee: 'floor_under_contention',
        }), { status: 200 });
      }
      // SPK-21 : la restauration d'un instantané ancien est refusée tant que des
      // instantanés plus récents existent (docs/DAT.md §19.1).
      if (url.includes('/restore')) {
        if (!refusRestauration) return new Response(JSON.stringify({ restored: true }), { status: 200 });
        return new Response(JSON.stringify({ detail: {
          error: 'blocked_by_newer_snapshots',
          message: 'Restaurer « avant-deploiement » détruirait des instantanés plus récents.',
          blocking: ['apres-migration', 'avant-mise-a-jour'],
          override: 'Renvoyer avec {"accept_losing_newer": true}.',
        } }), { status: 409 });
      }
      if (url.includes('/snapshots')) return new Response(JSON.stringify({ snapshots: [
        { incus_name: 'avant-deploiement', created_at: '2026-08-19T09:12:00', size_bytes: 0 },
        { incus_name: 'apres-migration', created_at: '2026-08-19T11:40:00', size_bytes: 1_395_864_371 },
        { incus_name: 'avant-mise-a-jour', created_at: '2026-08-19T14:05:00', size_bytes: 297_795_584 },
      ] }), { status: 200 });
      if (url.includes('/ssh-config')) return new Response(JSON.stringify({
        host: 'crm-production', hostname: '10.77.0.16',
        config: 'Host crm-production\n    HostName 10.77.0.16\n    User root\n    ProxyJump spark-host\n',
        keys: uneSeuleCle
          ? [{ label: 'poste-admin', fingerprint: 'SHA256:Vf2N7ryPnZPNBN+vs56E1vFAqq' }]
          : [{ label: 'poste-admin', fingerprint: 'SHA256:Vf2N7ryPnZPNBN+vs56E1vFAqq' },
             { label: 'portable-astreinte', fingerprint: 'SHA256:9kQ2mXbT4uLcR7wPzE1oYn' }],
      }), { status: 200 });
      // Registre commun des clés : ce qui peut être accordé sans en enregistrer.
      if (url.includes('/v1/ssh-keys')) return new Response(JSON.stringify({ keys: [
        { label: 'poste-admin', fingerprint: 'SHA256:Vf2N7ryPnZPNBN+vs56E1vFAqq' },
        { label: 'portable-astreinte', fingerprint: 'SHA256:9kQ2mXbT4uLcR7wPzE1oYn' },
        { label: 'ci-deploiement', fingerprint: 'SHA256:Dw8sT3vB6nMq0aZxKpL5hJ' },
      ] }), { status: 200 });
      // SPK-130 · §18.7 : AVANT `/v1/ingress`, qui l'attraperait sinon.
      if (url.includes('/v1/ingress/diagnostic')) return new Response(JSON.stringify({
        spark: 'crm-production', checked_at: '2026-09-30T10:42:07+00:00', probes: 'real',
        caddy_reachable: true, caddy_error: null,
        routes: diagnosticDegrade ? {
          'crm.example.com': {
            caddy: { state: 'absent', expected: '10.77.0.16:8080', found: null, status: null, reason: null },
            certificate: { state: 'expiring', issuer: "Let's Encrypt", not_after: '2026-10-09T08:00:00+00:00',
                           days_left: 9, reason: null } },
          'nouveau.example.com': {
            caddy: { state: 'other_target', expected: '10.77.0.16:9000', found: '10.77.0.16:8000',
                     status: null, reason: null },
            certificate: { state: 'missing', reason: 'TLSV1_ALERT_INTERNAL_ERROR' } },
        } : {
          'crm.example.com': {
            caddy: { state: 'served', expected: '10.77.0.16:8080', found: '10.77.0.16:8080', status: 302, reason: null },
            certificate: { state: 'valid', issuer: "Let's Encrypt", not_after: '2026-11-29T08:00:00+00:00',
                           days_left: 60, reason: null } },
        },
      }), { status: 200 });
      if (url.includes('/v1/ingress')) return new Response(JSON.stringify({ routes: [
        { domain: 'crm.example.com', target_port: 8080, tls: 1, spark_name: 'crm-production', applied_at: '2026-08-19T09:00:00' },
        ...(routeEnAttente ? [{ domain: 'preprod.example.com', target_port: 3000, tls: 0,
                                spark_name: 'crm-production', applied_at: null }] : []),
        ...(diagnosticDegrade ? [{ domain: 'nouveau.example.com', target_port: 9000, tls: 1,
                                   spark_name: 'crm-production', applied_at: '2026-09-30T10:40:00' }] : []),
      ] }), { status: 200 });
      // Catalogue d'images (§33.3) : les trois états, pour que la capture les
      // montre tous les trois plutôt qu'un seul.
      if (url.includes('/v1/images')) return new Response(JSON.stringify({ images: [
        { reference: 'images:debian/13', label: 'Debian 13 « trixie »', state: 'verified',
          verified_at: '2026-08-19T09:45:00', is_default: 1,
          detail: 'relevé sur 272 produits publiés' },
        { reference: 'images:ubuntu/24.04', label: 'Ubuntu 24.04 LTS', state: 'verified',
          verified_at: '2026-08-19T09:45:00', is_default: 0,
          detail: 'relevé sur 272 produits publiés' },
        { reference: 'images:debian/11', label: 'Debian 11 « bullseye »', state: 'missing',
          verified_at: '2026-08-19T09:45:00', is_default: 0,
          detail: 'le dépôt ne publie plus cet alias' },
        { reference: 'images:alpine/3.21', label: 'Alpine 3.21', state: 'unknown',
          verified_at: null, is_default: 0, detail: '' },
      ] }), { status: 200 });
      // SPK-54 · §42 : l'amorçage. Le relevé montre les TROIS états, dont le
      // `docker.io` de distribution — celui qui décide de l'unité (§41.2) —,
      // et l'amorçage rend le sort de chaque ligne.
      if (url.includes('/bootstrap')) {
        const pose = (key, label, state, detail, outcome) => ({
          key, label, state, detail,
          action: outcome && outcome !== 'inchangé' ? 'amorcé' : 'aucune',
          ...(outcome ? { outcome } : {}),
        });
        const amorce = options.method === 'POST';
        return new Response(JSON.stringify(amorce
          ? { spark: DETAIL, path: 'incus_exec', changed: true, complete: true, items: [
              pose('sshd', 'serveur SSH', 'present', 'active', 'inchangé'),
              pose('cles', 'clés d’accès', 'present', 'conformes au registre', 'installé'),
              // SPK-216 · §42.15 : le sixième élément.
              pose('git', 'git', 'present', 'git version 2.47.3', 'installé'),
              pose('depot', 'dépôt Docker amont', 'present', 'sources.list.d/docker.list', 'installé'),
              pose('docker', 'moteur Docker', 'present', 'Docker version 29.7.2', 'installé'),
              pose('compose', 'greffon Compose', 'present', 'Docker Compose version v2.40.0', 'installé'),
            ] }
          : { spark: DETAIL, reachable: true, complete: false, items: [
              pose('sshd', 'serveur SSH', 'present', 'active'),
              pose('cles', 'clés d’accès', 'absent', 'aucun fichier authorized_keys'),
              pose('git', 'git', 'absent', 'absent'),
              pose('depot', 'dépôt Docker amont', 'absent', 'absent'),
              pose('docker', 'moteur Docker', 'defect',
                   'Docker version 26.1.5 — paquet « docker.io » de la distribution. '
                   + 'Son profil AppArmor refuse socketpair() sous imbrication : les '
                   + 'conteneurs démarrent puis meurent.'),
              pose('compose', 'greffon Compose', 'absent', 'absent'),
            ] }), { status: 200 });
      }
      // SPK-39 : la vérification de la chaîne est un relevé explicite.
      if (url.includes('/v1/audit/verify')) return new Response(JSON.stringify(
        chaineRompue
          ? { checked: 42, head: 'a1b2c3', length: 128, intact: false,
              verified_at: '2026-08-19T15:30:00',
              break: { id: 42, reason: 'entry_hash', ts: '2026-08-19T11:20:00',
                       action: 'spark.delete' } }
          : ancreEnAlerte
            // Chaîne PARFAITEMENT valide, et plus courte : c'est ce que voit la
            // Forge après qu'on lui a coupé la fin de son journal.
            ? { checked: 96, head: 'z9y8x7', length: 96, intact: true,
                verified_at: '2026-08-19T15:30:00', break: null }
            : { checked: 128, head: 'a1b2c3', length: 128, intact: true,
                verified_at: '2026-08-19T15:30:00', break: null },
      ), { status: 200 });
      // SPK-40 · §36.10.9 : les TROIS situations de signature sur le même
      // écran. Une capture qui n'en montrerait qu'une ne dirait pas ce que la
      // colonne existe pour distinguer.
      if (url.includes('/v1/audit')) return new Response(JSON.stringify({ entries: [
        { ts: '2026-08-19T09:12:00', action: 'snapshot.create', result: 'ok', actor_class: 'human', actor: 'console/validation key=SHA256:AbCd12', target_id: 'S1', message: 'Instantané « avant-deploiement » pris.', signed: true },
        { ts: '2026-08-19T09:00:00', action: 'ingress.declare', result: 'ok', actor_class: 'human', actor: 'console/validation key=SHA256:AbCd12', target_id: 'S1', message: 'crm.example.com → port 8080.', signed: false },
        { ts: '2026-08-19T08:55:00', action: 'spark.settle', result: 'ok',
          actor_class: 'runtime', actor: 'sparkd',
          target_id: 'S1', message: '« starting » → « running ».', signed: false },
      ] }), { status: 200 });
      if (refusCreation) return new Response(JSON.stringify({ detail: {
        error: 'admission_refused',
        message: 'Capacité insuffisante — memory : 68719476736 octets demandés, 4294967296 disponibles (capacité 81854656512, alloué 77559689216) — il manque 64424509440 octets',
        shortfalls: [{ resource: 'memory', requested: 68719476736, available: 4294967296, missing: 64424509440 }],
      } }), { status: 409 });
      // SPK-34 : la protection, pour que la capture montre le badge, la section
      // et la confirmation de révocation qui NOMME (docs/DAT.md §35).
      if (url.includes('/protection')) return new Response(JSON.stringify({
        name: 'analytics', protected: true, protected_at: '2026-08-19T10:00:00',
      }), { status: 200 });
      // SPK-57 · §49.3 : sur la seule ÉCRITURE de quotas. La lecture du même
      // chemin doit continuer de répondre, sans quoi l'écran ne se peint pas.
      if (refusRetrecissement && options.method === 'PATCH') {
        return new Response(JSON.stringify({ detail: {
          error: 'shrink_refused',
          message: '« crm-production » occupe actuellement 534981632 octets de disque : '
            + 'descendre sa taille à 0 perdrait des données. Videz ce qui peut l’être '
            + 'dans la cellule, puis recommencez.',
          resource: 'storage', requested: 0, in_use: 534981632,
        } }), { status: 409 });
      }
      const detail = url.match(/\/v1\/sparks\/([^/?]+)(\?|$)/);
      if (detail) {
        const nom = decodeURIComponent(detail[1]);
        const s = sparks.find((x) => x.name === nom);
        return new Response(JSON.stringify(s ? { ...s, id: 'S1' } : { detail: { message: 'inconnu' } }),
                            { status: s ? 200 : 404 });
      }
      // SPK-64 · §43.6 : le catalogue de la Forge est distinct du jeu RÉSOLU
      // d'un Spark. Les deux formes seraient confondues par une seule réponse,
      // et la capture ne montrerait jamais qu'une entrée peut ne descendre nulle
      // part.
      // La route se reconnait a son CHEMIN, jamais a sa chaine de requete :
      // l'hote console relaie vers le tunnel en reconstruisant l'URL et ne
      // recopie PAS `server`, seul parametre de cette route (`relayer`, dans
      // `apps/webui/host/main.js`). Un test sur « /v1/env? » n'etait donc jamais
      // vrai, et l'ecran du catalogue recevait le jeu RESOLU d'un Spark —
      // `APP_NAME` et `DATABASE_URL` a la place d'`OBJECT_STORAGE_URL`, et
      // « Ne descend nulle part » sur toutes les lignes, y compris celles que la
      // fixture declare cochees. Mesure du 2026-09-08, capture 82.
      if (/\/v1\/env(?:\?|$)/.test(url)) {
        return new Response(JSON.stringify({ env: [
          { name: 'TZ', is_secret: false, value: 'Europe/Paris', fingerprint: null,
            selected_by: 2, updated_at: '2026-08-21T08:00:00' },
          { name: 'SMTP_HOST', is_secret: false, value: 'relais.interne.example', fingerprint: null,
            selected_by: 1, updated_at: '2026-08-21T08:05:00' },
          { name: 'SMTP_PASSWORD', is_secret: true, value: null,
            fingerprint: 'a41f0c9e2b77', selected_by: 1, updated_at: '2026-08-20T17:30:00' },
          { name: 'OBJECT_STORAGE_URL', is_secret: false, value: 'https://s3.example',
            fingerprint: null, selected_by: 0, updated_at: '2026-08-21T08:20:00' },
        ] }), { status: 200 });
      }
      // SPK-58 / SPK-64 · §43.9.4 : les trois origines et un secret. Une
      // capture qui n'en montrerait qu'une ne dirait pas ce que la colonne existe
      // pour distinguer.
      if (url.includes('/env')) {
        return new Response(JSON.stringify({ env: [
          { name: 'TZ', is_secret: false, value: 'Europe/Paris', fingerprint: null,
            scope: 'forge', origin: 'forge', updated_at: '2026-08-21T08:00:00' },
          { name: 'SMTP_HOST', is_secret: false, value: 'relais.crm.example',
            fingerprint: null, scope: 'spark', origin: 'overridden',
            updated_at: '2026-08-21T08:10:00' },
          { name: 'APP_NAME', is_secret: false, value: 'crm-production',
            fingerprint: null, scope: 'spark', origin: 'spark',
            updated_at: '2026-08-21T08:12:00' },
          { name: 'SMTP_PASSWORD', is_secret: true, value: null,
            fingerprint: 'a41f0c9e2b77', scope: 'forge', origin: 'forge',
            updated_at: '2026-08-20T17:30:00' },
          { name: 'DATABASE_URL', is_secret: true, value: null,
            fingerprint: '07acff4bc411', scope: 'spark', origin: 'spark',
            updated_at: '2026-08-21T08:15:00' },
        ] }), { status: 200 });
      }
      if (url.includes('/usage')) {
        const nom = decodeURIComponent(url.match(/sparks\/([^/]+)\/usage/)[1]);
        return new Response(JSON.stringify(USAGE[nom] ?? {}), { status: 200 });
      }
      return new Response(JSON.stringify({ sparks }), { status: 200 });
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  await fetch(`${base}/api/tunnels`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'validation' }) });
  return { base, server };
}

async function capturer(page, base, nom, { attendre = 'table', largeur = 1440, hauteur = 900 } = {}) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  if (attendre) await page.waitForSelector(attendre, { timeout: 8000 }).catch(() => {});
  // Attendre les DONNÉES, pas seulement la table : le squelette porte aussi
  // un <table>, et la capture saisissait le chargement au lieu du résultat.
  if (attendre === 'table') await page.waitForSelector('tbody a', { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: join(SORTIE, `${nom}.png`), fullPage: false });
  console.log(`  ${nom}.png`);
}

const navigateur = await chromium.launch();
const page = await navigateur.newPage();

// La console du navigateur doit rester VIERGE de tout message produit par
// L'APPLICATION. Un avertissement ignoré pendant des mois finit par masquer
// l'erreur qui comptait.
//
// Chromium journalise de lui-même « Failed to load resource » pour toute réponse
// non-2xx, et cette campagne provoque DÉLIBÉRÉMENT des 500, 502 et 409 pour
// capturer les états d'erreur et les refus. Ces lignes-là sont la trace du
// scénario, pas un défaut : elles sont comptées à part et affichées, jamais
// masquées.
const bruits = [];
const reseau = [];
const JOURNAL_RESEAU = /^Failed to load resource: the server responded with a status of \d{3}/;
page.on('console', (m) => {
  if (!['error', 'warning'].includes(m.type())) return;
  (JOURNAL_RESEAU.test(m.text()) ? reseau : bruits).push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => bruits.push(`[pageerror] ${e.message}`));

/**
 * Ferme un contexte comme le ferait l'utilisateur : la page part d'abord,
 * puis l'hôte s'arrête. Depuis SPK-70, le registre sonde les sessions vivantes ;
 * couper le serveur sous une page encore affichée fabriquait donc un
 * `ERR_CONNECTION_REFUSED` propre au harnais et masquait les vrais bruits.
 */
async function fermerContexte(contexte) {
  await page.goto('about:blank');
  await new Promise((resolve, reject) => contexte.server.close((erreur) => {
    if (erreur) reject(erreur);
    else resolve();
  }));
}

let ctx = await demarrer();
await capturer(page, ctx.base, '01-liste-chargee');
await capturer(page, ctx.base, '02-liste-mobile', { largeur: 390, hauteur: 844 });
// Navigation clavier : on tabule jusqu'au premier bouton de tri et on capture le focus.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(ctx.base); await page.waitForSelector('tbody a');
for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
await page.screenshot({ path: join(SORTIE, '03-focus-clavier.png') });
console.log('  03-focus-clavier.png');
// Tri déclenché au clavier.
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
await page.screenshot({ path: join(SORTIE, '04-tri-au-clavier.png') });
console.log('  04-tri-au-clavier.png');
await fermerContexte(ctx);

ctx = await demarrer({ sparks: [] });
await capturer(page, ctx.base, '05-etat-vide', { attendre: '.etat-vue' });
await fermerContexte(ctx);

ctx = await demarrer({ casse: true });
await capturer(page, ctx.base, '06-etat-erreur', { attendre: '.etat-vue--erreur' });
await fermerContexte(ctx);

ctx = await demarrer({ lent: true });
await capturer(page, ctx.base, '07-etat-chargement', { attendre: '.squelette' });
await fermerContexte(ctx);

ctx = await demarrer({ sparks: LONGS });
await capturer(page, ctx.base, '08-donnees-longues');
await fermerContexte(ctx);

ctx = await demarrer({ tunnelRompu: true });
await capturer(page, ctx.base, '09-tunnel-rompu', { attendre: '.bandeau-tunnel' });
await fermerContexte(ctx);

// --- Écran détail (SPK-19) ------------------------------------------------
ctx = await demarrer();
for (const [nom, cible] of [['10-detail-en-marche', 'crm-production'],
                            ['11-detail-transitoire', 'postgres-dedie'],
                            ['12-detail-en-erreur', 'site-vitrine']]) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ctx.base}/#/sparks/${cible}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.entete-entite', { timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: join(SORTIE, `${nom}.png`) });
  console.log(`  ${nom}.png`);
}
// Confirmation de suppression, ouverte au CLAVIER.
await page.goto(`${ctx.base}/#/sparks/crm-production`);
await page.waitForSelector('[data-commande="delete"]');
await page.focus('[data-commande="delete"]');
await page.keyboard.press('Enter');
await page.waitForSelector('.confirmation', { timeout: 4000 }).catch(() => {});
await page.screenshot({ path: join(SORTIE, '13-confirmation-suppression.png') });
console.log('  13-confirmation-suppression.png');
// SPK-63 : l'autre moitié de l'état — le nom frappé, l'engagement rendu.
await page.fill('[data-frappe="delete"]', 'crm-production');
await page.waitForFunction(
  () => !document.querySelector('[data-confirme]')?.disabled, { timeout: 4000 });
await page.screenshot({ path: join(SORTIE, '111-suppression-nom-frappe.png') });
console.log('  111-suppression-nom-frappe.png');
await page.click('[data-annule]');
// SPK-56 · §1.5 bis : les écrans allégés se vérifient AUX TROIS FORMATS. La
// tablette manquait, et c'est le palier où une note qui rétrécit se replie sans
// qu'on s'en aperçoive au bureau.
await page.setViewportSize({ width: 834, height: 1112 });
await page.goto(`${ctx.base}/#/sparks/crm-production`);
// Naviguer vers une URL IDENTIQUE ne recharge pas : sans cela, la confirmation
// de suppression ouverte par la capture précédente survivrait, et l'écran
// montrerait un état que le lecteur n'a pas demandé.
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.entete-entite');
await page.screenshot({ path: join(SORTIE, '107-detail-tablette.png') });
console.log('  107-detail-tablette.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${ctx.base}/#/sparks/crm-production`);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.entete-entite');
await page.screenshot({ path: join(SORTIE, '14-detail-mobile.png') });
console.log('  14-detail-mobile.png');
await fermerContexte(ctx);

// --- LE MANUEL, destination de premier degré (SPK-56, §1.5 bis) -----------
// Il n'avait aucune capture, alors qu'il est désormais l'endroit où les écrans
// renvoient : un renvoi qui mène à un écran cassé vaut un renvoi mort.
ctx = await demarrer();
for (const [nom, largeur, hauteur] of [['108-manuel', 1440, 1000],
                                       ['109-manuel-tablette', 834, 1112],
                                       ['110-manuel-mobile', 390, 844]]) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  await page.goto(`${ctx.base}/#/manuel/M5`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.manuel__chapitre h2', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, `${nom}.png`) });
  console.log(`  ${nom}.png`);
}
await fermerContexte(ctx);

// --- Écran de création (SPK-20) -------------------------------------------
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${ctx.base}/#/creer`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#formulaire-spark');
await page.screenshot({ path: join(SORTIE, '15-creation-vierge.png') });
console.log('  15-creation-vierge.png');

/**
 * Pousse un quota à sa borne haute, AU CLAVIER (SPK-59, §6.9 bis).
 *
 * On ne « remplit » pas un curseur : `page.fill` rend « Malformed value » sur un
 * `input[type=range]`. `Fin` est le geste natif qui va à la borne haute — la
 * capacité TOTALE de la Forge, donc au-delà de ce qui reste libre.
 */
async function auMaximum(selecteur) {
  const controle = page.locator(selecteur);
  const type = await controle.getAttribute('type');
  await controle.focus();
  if (type === 'range') await controle.press('End');
  else await controle.fill('999999');   // repli du §6.9 bis : resté une saisie
}

// Soumission vide : les erreurs de FORME, au clavier.
await page.click('button[type="submit"]');
await page.waitForSelector('.champ__erreur', { timeout: 4000 }).catch(() => {});
await page.screenshot({ path: join(SORTIE, '16-creation-forme-invalide.png') });
console.log('  16-creation-forme-invalide.png');

// Demande trop grande : avertissement, bouton TOUJOURS actif. Le curseur est
// poussé à la capacité TOTALE de la Forge, donc au-delà de ce qui reste libre —
// c'est là que l'avertissement doit apparaître, et il se rafraîchit désormais
// pendant le réglage (SPK-59).
await page.fill('#name', 'gros-spark');
await auMaximum('#memory_gib');
await page.waitForTimeout(150);
// Le formulaire est plus haut depuis les curseurs : sans cela l'avertissement,
// qui EST le sujet de cette capture, tombe sous la ligne de flottaison.
await page.setViewportSize({ width: 1440, height: 1100 });
await page.screenshot({ path: join(SORTIE, '17-creation-avertissement.png') });
console.log('  17-creation-avertissement.png');
await fermerContexte(ctx);

// Refus du serveur : la saisie survit.
ctx = await demarrer({ refusCreation: true });
await page.setViewportSize({ width: 1440, height: 1100 });
await page.goto(`${ctx.base}/#/creer`);
await page.waitForSelector('#formulaire-spark');
await page.fill('#name', 'gros-spark');
await auMaximum('#memory_gib');
await page.click('button[type="submit"]');
await page.waitForSelector('.refus', { timeout: 6000 }).catch(() => {});
await page.screenshot({ path: join(SORTIE, '18-creation-refus-serveur.png') });
console.log('  18-creation-refus-serveur.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '19-creation-mobile.png') });
console.log('  19-creation-mobile.png');
await fermerContexte(ctx);

// SPK-59 · §6.9 bis, condition 1 : sans capacité relevée, il n'y a pas de
// bornes, donc pas de curseur. Les quotas redeviennent des saisies, et le
// libellé reprend son unité — une saisie ne dit pas dans quoi taper.
ctx = await demarrer({ hoteNonReleve: true });
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(`${ctx.base}/#/creer`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#formulaire-spark');
await page.screenshot({ path: join(SORTIE, '19b-creation-sans-capacite.png') });
console.log('  19b-creation-sans-capacite.png');
await fermerContexte(ctx);

// --- Panneaux d'administration (SPK-21) -----------------------------------
// docs/DAT.md §26. Le parcours est celui de l'utilisateur : on ouvre le Spark,
// on clique sur le déclencheur, on saisit. Aucune URL directe vers un geste.
const DETAIL = 'crm-production';

// SPK-33 : la fenêtre répartit ses facettes en onglets (§6.27). Chaque capture
// montre donc la facette qu'elle illustre.
async function ouvrirDetail(base, { largeur = 1440, hauteur = 1200, facette = '',
                                    spark = DETAIL } = {}) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  // Par la LISTE, jamais par l'URL de la fiche (CLAUDE.md §16). Ce n'est pas
  // une politesse de parcours : la console tient l'inventaire des Sparks en
  // mémoire, et un atterrissage direct sur une fiche ne le remplit pas. Le
  // widget de sessions (SPK-75) affichait alors « Aucun Spark sur cette Forge »
  // — ce qui a tué ce script pendant des semaines, avant les captures de
  // supervision, qui ne se produisaient donc jamais.
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  // Un rechargement franc : sans lui, l'état des panneaux d'une capture
  // précédente survivrait dans la suivante.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 8000 });
  await page.click(`tbody a:has-text("${spark}")`);
  await page.waitForSelector('.onglet', { timeout: 8000 });
  if (facette) {
    await page.click(`.onglet[href$="/${facette}"]`);
    await page.waitForSelector(`.onglet[href$="/${facette}"][aria-current="page"]`,
                               { timeout: 8000 });
  }
}

ctx = await demarrer();
await ouvrirDetail(ctx.base, { facette: 'routes' });
await page.screenshot({ path: join(SORTIE, '20-panneaux-lecture.png') });
console.log('  20-panneaux-lecture.png');

// Formulaire de route ouvert AU CLAVIER, avec une saisie réelle.
await page.focus('[data-ouvre="route"]');
await page.keyboard.press('Enter');
await page.waitForSelector('#route-domaine');
await page.fill('#route-domaine', 'boutique.example.com');
await page.fill('#route-port', '3000');
await page.screenshot({ path: join(SORTIE, '21-route-formulaire.png') });
console.log('  21-route-formulaire.png');

// Confirmation de retrait d'une route, ouverte au clavier.
await ouvrirDetail(ctx.base, { facette: 'routes' });
await page.focus('[data-retire-route]');
await page.keyboard.press('Enter');
await page.waitForSelector('.confirmation', { timeout: 4000 });
await page.screenshot({ path: join(SORTIE, '22-route-retrait.png') });
console.log('  22-route-retrait.png');

// Panneau des clés, formulaire ouvert : registre + enregistrement d'une clé neuve.
await ouvrirDetail(ctx.base, { facette: 'cles' });
await page.click('[data-ouvre="key"]');
await page.waitForSelector('#cle-registre');
await page.screenshot({ path: join(SORTIE, '23-cles-formulaire.png') });
console.log('  23-cles-formulaire.png');

// Instantanés : prendre, puis confirmer une restauration.
await ouvrirDetail(ctx.base, { facette: 'instantanes' });
await page.click('[data-ouvre="snapshot"]');
await page.waitForSelector('#instantane-nom');
await page.fill('#instantane-nom', 'avant-bascule');
await page.screenshot({ path: join(SORTIE, '24-instantane-formulaire.png') });
console.log('  24-instantane-formulaire.png');

await ouvrirDetail(ctx.base, { facette: 'instantanes' });
await page.click('[data-restaure="avant-deploiement"]');
await page.waitForSelector('.confirmation', { timeout: 4000 });
await page.screenshot({ path: join(SORTIE, '25-instantane-restauration.png') });
console.log('  25-instantane-restauration.png');
await fermerContexte(ctx);

// LE CŒUR DE L'UNITÉ (§26.5) : le refus nomme les instantanés qui bloquent, et
// l'acceptation de leur perte n'apparaît qu'À CE MOMENT.
ctx = await demarrer({ refusRestauration: true });
await ouvrirDetail(ctx.base, { facette: 'instantanes' });
await page.click('[data-restaure="avant-deploiement"]');
await page.waitForSelector('[data-confirme-restauration]');
await page.click('[data-confirme-restauration]');
await page.waitForSelector('[data-accepte-perte]', { timeout: 6000 });
await page.screenshot({ path: join(SORTIE, '26-restauration-bloquee.png') });
console.log('  26-restauration-bloquee.png');
await fermerContexte(ctx);

// Une seule clé autorisée : la conséquence de la révocation est nommée.
// Et une route enregistrée mais non appliquée (§18.5).
ctx = await demarrer({ uneSeuleCle: true, routeEnAttente: true });
await ouvrirDetail(ctx.base, { facette: 'routes' });
await page.screenshot({ path: join(SORTIE, '27-derniere-cle-et-route-en-attente.png') });
console.log('  27-derniere-cle-et-route-en-attente.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${ctx.base}/#/sparks/${DETAIL}/routes`);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#titre-routes', { timeout: 15000 });
await page.screenshot({ path: join(SORTIE, '28-panneaux-mobile.png'), fullPage: true });
console.log('  28-panneaux-mobile.png');
await fermerContexte(ctx);

// SPK-130 · §18.7 : les états dégradés du relevé — Caddy ne porte plus la route
// (et Réappliquer est offert sur une route pourtant « appliquée »), Caddy vise
// une autre cible, un certificat proche de son échéance, un certificat absent.
ctx = await demarrer({ diagnosticDegrade: true });
await ouvrirDetail(ctx.base, { facette: 'routes' });
await page.waitForSelector('.badge.badge--danger', { timeout: 15000 });
await page.screenshot({ path: join(SORTIE, 'spk130-etats-degrades.png'), fullPage: true });
console.log('  spk130-etats-degrades.png');
await fermerContexte(ctx);

// --- Écran des pools de la Forge (SPK-22) -----------------------------------
// docs/DAT.md §27. On y va PAR LA NAVIGATION, comme un utilisateur.
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 1250 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '29-hote-pools.png') });
console.log('  29-hote-pools.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '30-hote-mobile.png'), fullPage: true });
console.log('  30-hote-mobile.png');
await fermerContexte(ctx);

// Base migrée mais pas encore relevée : la somme sans sa répartition inventée.
ctx = await demarrer({ sansDetailMemoire: true });
await page.setViewportSize({ width: 1440, height: 1250 });
await page.goto(`${ctx.base}/#/forge`, { waitUntil: 'domcontentloaded' });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#titre-memoire', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '31-hote-reserve-sans-detail.png') });
console.log('  31-hote-reserve-sans-detail.png');
await fermerContexte(ctx);

// §27.8 : topologie jamais relevée — un état nommé, avec son remède en bouton.
ctx = await demarrer({ hoteNonReleve: true });
await page.goto(`${ctx.base}/#/forge`, { waitUntil: 'domcontentloaded' });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-action="relever"]', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '32-hote-non-releve.png') });
console.log('  32-hote-non-releve.png');
await fermerContexte(ctx);

// --- Catalogue d'images (SPK-32) et sa modale (SPK-33) --------------------
// docs/DAT.md §33, §34.1. On y va PAR LA NAVIGATION : accueil, Forge, onglet
// Images. Aucune URL directe — c'est le parcours d'un utilisateur (CLAUDE.md §16).
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.click('.onglet[href="#/forge/images"]');
await page.waitForSelector('#titre-catalogue', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '33-hote-images.png') });
console.log('  33-hote-images.png');

// §6.27 : la commande de la section ouvre une modale dont le sujet est cette
// section. Ouverte AU CLAVIER, avec une saisie réelle.
await page.focus('[data-ouvre="image"]');
await page.keyboard.press('Enter');
await page.waitForSelector('dialog.modale[open] #image-reference', { timeout: 4000 });
await page.fill('#image-reference', 'images:debian/12');
await page.fill('#image-label', 'Debian 12 « bookworm »');
await page.screenshot({ path: join(SORTIE, '34-images-modale.png') });
console.log('  34-images-modale.png');

// Sous 768 px la modale occupe l'écran entier, sans changer de contrat.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(150);
await page.screenshot({ path: join(SORTIE, '35-images-modale-mobile.png') });
console.log('  35-images-modale-mobile.png');
await fermerContexte(ctx);

// --- Le catalogue des serveurs (SPK-41) ------------------------------------
// docs/DAT.md §22.4.7 bis. On y va PAR LA NAVIGATION, comme un exploitant.
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/serveurs"]');
await page.waitForSelector('#titre-serveurs', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '120-serveurs.png') });
console.log('  120-serveurs.png');

// La modale d'ajout, ouverte AU CLAVIER, sur le genre « alias » qui est celui
// que le §22.4 bis vient d'introduire.
await page.focus('[data-ouvre="serveur"]');
await page.keyboard.press('Enter');
await page.waitForSelector('dialog.modale[open] #serveur-nom', { timeout: 4000 });
await page.fill('#serveur-nom', 'bastion');
await page.selectOption('#serveur-genre', 'alias');
await page.waitForSelector('#serveur-alias', { timeout: 4000 });
await page.fill('#serveur-alias', 'spark-bastion');
await page.screenshot({ path: join(SORTIE, '121-serveurs-ajout.png') });
console.log('  121-serveurs-ajout.png');
// La MODIFICATION d'une entrée existante : le nom y est en lecture seule.
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('dialog.modale[open]'),
                           { timeout: 4000 });
await page.click('[data-modifie-serveur="recette"]');
await page.waitForSelector('dialog.modale[open] #serveur-nom', { timeout: 4000 });
await page.screenshot({ path: join(SORTIE, '122-serveurs-modifier.png') });
console.log('  122-serveurs-modifier.png');
await fermerContexte(ctx);

// L'état « aucun serveur enregistré », que la DoD nomme.
ctx = await demarrer({ sansServeur: true });
await page.setViewportSize({ width: 1440, height: 700 });
await page.goto(`${ctx.base}/#/serveurs`, { waitUntil: 'domcontentloaded' });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#titre-serveurs', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '46-serveurs-aucun.png') });
console.log('  46-serveurs-aucun.png');
await fermerContexte(ctx);

// --- L'onglet de supervision du journal (SPK-39) --------------------------
// docs/DAT.md §36.8. On y va PAR LA NAVIGATION : accueil, Forge, onglet Journal.
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.click('.onglet[href="#/forge/journal"]');
await page.waitForSelector('#titre-journal-forge', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '40-journal-supervision.png') });
console.log('  40-journal-supervision.png');

// Le relevé, déclenché AU CLAVIER depuis le bouton.
await page.focus('[data-action="verifier-chaine"]');
await page.keyboard.press('Enter');
await page.waitForFunction(
  () => document.body.innerText.includes('Chaîne intacte'), { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '41-journal-integrite.png') });
console.log('  41-journal-integrite.png');

await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '42-journal-mobile.png'), fullPage: true });
console.log('  42-journal-mobile.png');
await fermerContexte(ctx);

// La CHAÎNE ROMPUE : l'écran doit désigner la ligne exacte et dire ce qui s'est
// passé. C'est l'état pour lequel tout ce dispositif existe.
ctx = await demarrer({ chaineRompue: true });
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${ctx.base}/#/forge/journal`, { waitUntil: 'domcontentloaded' });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#titre-integrite', { timeout: 8000 });
await page.click('[data-action="verifier-chaine"]');
await page.waitForFunction(
  () => document.body.innerText.includes('Chaîne rompue'), { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '43-journal-chaine-rompue.png') });
console.log('  43-journal-chaine-rompue.png');
await fermerContexte(ctx);

// L'ANCRE QUI ALERTE (SPK-38, docs/DAT.md §36.1, §36.9.6). C'est le cas le plus
// important du dispositif : la chaîne est INTACTE, et pourtant il manque des
// entrées. Un écran qui résumerait les deux en un seul indicateur dirait « tout
// va bien » alors que le journal a été amputé.
ctx = await demarrer({ ancreEnAlerte: true });
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.click('.onglet[href="#/forge/journal"]');
await page.waitForSelector('#titre-journal-forge', { timeout: 8000 });
await page.focus('[data-action="verifier-chaine"]');
await page.keyboard.press('Enter');
await page.waitForFunction(
  () => document.body.innerText.includes('Le journal a raccourci'), { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '44-journal-ancre-alerte.png') });
console.log('  44-journal-ancre-alerte.png');

// L'alerte introduit un PANNEAU là où il n'y avait que deux paragraphes : c'est
// exactement le genre de changement qui déborde au mobile (§8.1, §13.1).
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '45-journal-ancre-mobile.png'), fullPage: true });
console.log('  45-journal-ancre-mobile.png');
await fermerContexte(ctx);

// --- L'ONGLET DOCKER (SPK-44, §37.6) --------------------------------------
// L'inventaire, et surtout les DEUX absences qui se confondent à l'œil : Docker
// qui manque, et Docker dont le moteur ne répond pas.
{
  const inventaire = [
    { id: 'abc', name: 'crm-web-1', state: 'running', status: 'Up 3 hours',
      image: 'nginx:alpine', ports: '0.0.0.0:8080->80/tcp, :::8080->80/tcp',
      cpu: '0.03%', memory: '12.3MiB / 2GiB', memoryPercent: '0.60%' },
    { id: 'def', name: 'crm-base-1', state: 'running', status: 'Up 3 hours',
      image: 'postgres:16', ports: '',
      cpu: '1.42%', memory: '184.6MiB / 2GiB', memoryPercent: '9.01%' },
    { id: 'ghi', name: 'crm-migration-1', state: 'exited',
      status: 'Exited (0) 2 hours ago', image: 'crm/migrations:1.4', ports: '' },
  ];
  const etats = [
    ['93-docker-inventaire', { state: 'ok', containers: inventaire }],
    ['94-docker-absent', { state: 'docker_absent', containers: [],
      titre: 'Docker n’est pas installé dans ce Spark',
      detail: 'L’image de base n’en embarque pas. L’amorçage, sur l’onglet Infos, '
        + 'le pose et rend la cellule capable de faire tourner une pile Compose.' }],
    ['95-docker-moteur-muet', { state: 'moteur_muet', containers: [],
      titre: 'Docker est installé, mais son moteur ne répond pas',
      detail: 'La commande existe et le démon ne répond pas. Ce n’est pas une '
        + 'installation qui manque : c’est un service à redémarrer dans le Spark.' }],
    ['96-docker-sans-conteneur', { state: 'sans_conteneur', containers: [],
      titre: 'Aucun conteneur',
      detail: 'Docker tourne dans ce Spark, et rien n’y est lancé. '
        + 'C’est un état normal — une cellule fraîchement amorcée, ou une pile arrêtée.' }],
  ];
  for (const [nom, releve] of etats) {
    ctx = await demarrer({ dockerReleve: releve });
    await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 800 });
    await page.waitForSelector('#titre-docker', { timeout: 8000 });
    await page.waitForFunction(
      () => !document.body.innerText.includes('Lecture de ce qui tourne'),
      { timeout: 8000 });
    await page.screenshot({ path: join(SORTIE, `${nom}.png`) });
    console.log(`  ${nom}.png`);
    await fermerContexte(ctx);
  }

  // --- Le conteneur OUVERT (§37.6 ter) --------------------------------------
  //
  // Trois écrans, parce qu'ils appellent trois gestes différents : un conteneur
  // qui tourne et qu'on inspecte, un conteneur ARRÊTÉ dont on cherche pourquoi,
  // et un conteneur DISPARU pendant qu'on le regardait.
  const ligne = (i) => ({
    at: `2026-08-20T18:5${i % 6}:${String(i % 60).padStart(2, '0')}.284913001Z`,
    text: i % 7 === 0
      ? `10.77.0.1 - - [20/Aug/2026:18:52:${String(i % 60).padStart(2, '0')} +0000] `
        + `"GET /api/clients?page=${i} HTTP/1.1" 200 4213 "-" "Mozilla/5.0"`
      : `[info] requête ${i} servie en ${8 + (i % 40)} ms`,
  });
  const ouverts = [
    ['98-docker-conteneur',
     { name: 'crm-web-1', state: 'running', exitCode: null, image: 'nginx:alpine',
       startedAt: '2026-08-20T15:41:07.118Z', finishedAt: null, restarts: 0,
       networks: [{ name: 'crm_default', address: '172.18.0.3' },
                  { name: 'crm_public', address: '172.19.0.2' }],
       mounts: [{ type: 'bind', source: '/srv/crm/nginx.conf',
                  destination: '/etc/nginx/conf.d/default.conf', mode: 'ro' },
                { type: 'volume', source: 'crm_static',
                  destination: '/usr/share/nginx/html', mode: 'rw' }] },
     { lines: Array.from({ length: 200 }, (_, i) => ligne(i + 1)),
       truncated: true, tail: 200 }],
    ['99-docker-conteneur-arrete',
     { name: 'crm-migration-1', state: 'exited', exitCode: 137,
       image: 'crm/migrations:1.4', startedAt: '2026-08-20T16:02:11.004Z',
       finishedAt: '2026-08-20T16:09:48.771Z', restarts: 2,
       networks: [], mounts: [] },
     { lines: [{ at: '2026-08-20T16:09:47.220Z', text: 'appliquant 0031_ajout_index…' },
               { at: '2026-08-20T16:09:48.766Z',
                 text: 'Killed — la migration a dépassé la mémoire allouée' }],
       truncated: false, tail: 200 }],
    ['100-docker-conteneur-disparu',
     { state: 'conteneur_inconnu', titre: 'Ce conteneur a disparu',
       detail: 'Il n’existe plus sur ce Spark. Le locataire a pu le supprimer '
         + 'depuis le dernier relevé — c’est un état normal, pas une panne.' },
     { state: 'conteneur_inconnu', lines: [], truncated: false, tail: 200 }],
  ];
  for (const [nom, conteneur, journaux] of ouverts) {
    ctx = await demarrer({ dockerReleve: { state: 'ok', containers: inventaire },
                           dockerConteneur: conteneur, dockerJournaux: journaux });
    await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 1000 });
    await page.waitForSelector('tbody tr', { timeout: 8000 });
    await page.click(`button[data-conteneur="${conteneur.name ?? 'crm-web-1'}"]`);
    await page.waitForSelector('#titre-conteneur', { timeout: 8000 });
    await page.waitForFunction(
      () => !document.body.innerText.includes('Inspection en cours'),
      { timeout: 8000 });
    await page.screenshot({ path: join(SORTIE, `${nom}.png`) });
    console.log(`  ${nom}.png`);
    await fermerContexte(ctx);
  }

  // --- SPK-45 · LES GESTES SUR UN CONTENEUR (§37.7) -------------------------
  //
  // Trois écrans qui décident : la confirmation d'un geste DESTRUCTIF, le
  // succès constaté, et le refus sous gel — celui qui doit apprendre comment
  // avancer plutôt que seulement interdire.
  ctx = await demarrer({ dockerReleve: { state: 'ok', containers: inventaire },
                         dockerConteneur: ouverts[0][1], dockerJournaux: ouverts[0][2] });
  await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 1000 });
  await page.waitForSelector('tbody tr', { timeout: 8000 });
  await page.click('button[data-conteneur="crm-web-1"]');
  await page.waitForSelector('button[data-geste="kill"]', { timeout: 8000 });
  await page.click('button[data-geste="kill"]');
  await page.waitForSelector('.confirmation', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '102-geste-confirmation-tuer.png') });
  console.log('  102-geste-confirmation-tuer.png');
  await fermerContexte(ctx);

  // Le succès : vert, et il est le SEUL à l'être (SPK-DS-08).
  ctx = await demarrer({
    dockerReleve: { state: 'ok', containers: inventaire },
    dockerConteneur: ouverts[0][1], dockerJournaux: ouverts[0][2],
    gesteRendu: { state: 'abouti', titre: 'Arrêter : c’est fait',
                  detail: 'Le geste a abouti sur « crm-web-1 ».' },
    // Ce que la relecture rend VRAIMENT après un arrêt réussi (§37.7.2).
    dockerConteneurApres: { ...ouverts[0][1], state: 'exited', exitCode: 0,
                            finishedAt: '2026-08-20T21:44:02.310Z' } });
  await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 1000 });
  await page.waitForSelector('tbody tr', { timeout: 8000 });
  await page.click('button[data-conteneur="crm-web-1"]');
  await page.waitForSelector('button[data-geste="stop"]', { timeout: 8000 });
  await page.click('button[data-geste="stop"]');
  await page.click('[data-geste-confirme="stop"]');
  await page.waitForSelector('.succes', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '103-geste-abouti.png') });
  console.log('  103-geste-abouti.png');
  await fermerContexte(ctx);

  // Le gel : les gestes PRÉSENTS, désactivés et expliqués, la lecture entière.
  ctx = await demarrer({ sparks: SPARKS.map((s) => s.name === DETAIL
                           ? { ...s, protected: true,
                               protected_at: '2026-08-19T10:00:00',
                               allowed_commands: [] }
                           : s),
                         dockerReleve: { state: 'ok', containers: inventaire },
                         dockerConteneur: ouverts[0][1], dockerJournaux: ouverts[0][2] });
  await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 1000 });
  await page.waitForSelector('tbody tr', { timeout: 8000 });
  await page.click('button[data-conteneur="crm-web-1"]');
  await page.waitForSelector('button[data-geste="stop"]', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '104-geste-gele.png') });
  console.log('  104-geste-gele.png');
  await fermerContexte(ctx);

  // --- LE TERMINAL DANS UN CONTENEUR (SPK-45 tranche 2, §37.4.7) ------------
  // Deux écrans, atteints par le VRAI parcours — on ouvre le conteneur puis on
  // clique. La bannière doit NOMMER le conteneur : sans elle on croit piloter le
  // Spark, et une commande tapée là n'a pas les mêmes effets.
  {
    const terminaux = new SessionManager({ ptySpawn: fauxPty });
    ctx = await demarrer({
      terminaux,
      dockerReleve: { state: 'ok', containers: inventaire },
      dockerConteneur: ouverts[0][1], dockerJournaux: ouverts[0][2],
      probeShell: async () => ({ state: 'shell_trouve', shell: '/bin/bash' }) });
    await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 900 });
    await page.waitForSelector('tbody tr', { timeout: 8000 });
    await page.click('button[data-conteneur="crm-web-1"]');
    await page.waitForSelector('[data-docker="terminal"]', { timeout: 8000 });
    await page.click('[data-docker="terminal"]');
    await page.waitForSelector('.bandeau-terminal .badge--accent', { timeout: 15000 });
    await page.screenshot({ path: join(SORTIE, '105-terminal-conteneur.png') });
    console.log('  105-terminal-conteneur.png');
    await fermerContexte(ctx);
  }

  // Le conteneur SANS SHELL : le refus le plus important de cette tranche. Une
  // image « distroless » n'en embarque aucun, et c'est un choix de sécurité du
  // locataire — pas une panne, donc pas de rouge.
  {
    ctx = await demarrer({
      terminaux: new SessionManager({ ptySpawn: fauxPty }),
      dockerReleve: { state: 'ok', containers: inventaire },
      dockerConteneur: ouverts[0][1], dockerJournaux: ouverts[0][2],
      probeShell: async () => ({
        state: 'sans_shell', shell: null,
        titre: 'Ce conteneur n’a pas de shell',
        detail: 'Son image n’en embarque aucun — ni « bash », ni « sh ». C’est le '
          + 'cas des images « distroless », et c’est un choix de sécurité délibéré, '
          + 'pas une panne. Il n’y a rien où entrer.' }) });
    await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 900 });
    await page.waitForSelector('tbody tr', { timeout: 8000 });
    await page.click('button[data-conteneur="crm-web-1"]');
    await page.waitForSelector('[data-docker="terminal"]', { timeout: 8000 });
    await page.click('[data-docker="terminal"]');
    await page.waitForSelector('.avertissement', { timeout: 8000 });
    await page.screenshot({ path: join(SORTIE, '106-terminal-conteneur-sans-shell.png') });
    console.log('  106-terminal-conteneur-sans-shell.png');
    await fermerContexte(ctx);
  }

  // Un conteneur ouvert sur 390 px : les journaux ne doivent pas faire déborder
  // la PAGE, ils défilent dans leur propre bloc (§8.1).
  ctx = await demarrer({ dockerReleve: { state: 'ok', containers: inventaire },
                         dockerConteneur: ouverts[0][1], dockerJournaux: ouverts[0][2] });
  await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 1000 });
  await page.waitForSelector('tbody tr', { timeout: 8000 });
  await page.click('button[data-conteneur="crm-web-1"]');
  await page.waitForSelector('pre.terminal', { timeout: 8000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(SORTIE, '101-docker-conteneur-mobile.png') });
  console.log('  101-docker-conteneur-mobile.png');
  await fermerContexte(ctx);

  // Le format étroit : cinq colonnes ne tiennent pas sur 390 px, le tableau doit
  // défiler dans SON conteneur et la page ne doit pas déborder (§8.1).
  ctx = await demarrer({ dockerReleve: { state: 'ok', containers: inventaire } });
  await ouvrirDetail(ctx.base, { facette: 'docker', hauteur: 800 });
  await page.waitForSelector('tbody tr', { timeout: 8000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(SORTIE, '97-docker-mobile.png'), fullPage: true });
  console.log('  97-docker-mobile.png');
  await fermerContexte(ctx);
}

// --- LE CODE DÉPLOYÉ (SPK-53, §40.3) --------------------------------------
// Les deux états qui décident : une Forge EN RETARD, qui appelle un geste, et
// une build NON ESTAMPILLÉE, qui ne se confond pas avec « à jour ».
{
  const tete = execFileSync('git', ['rev-parse', 'HEAD'],
                            { cwd: join(SORTIE, '..', '..'), encoding: 'utf8' }).trim();
  const ancien = execFileSync('git', ['rev-parse', 'HEAD~4'],
                              { cwd: join(SORTIE, '..', '..'), encoding: 'utf8' }).trim();

  ctx = await demarrer({ buildCommit: ancien });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a');
  await page.click('nav a[href="#/forge"]');
  await page.waitForFunction(
    () => document.body.innerText.includes('commits d’écart'), { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '90-forge-build-en-retard.png'), fullPage: true });
  console.log('  90-forge-build-en-retard.png');
  await fermerContexte(ctx);

  // À JOUR : la seule situation où la console affirme que tout va bien.
  ctx = await demarrer({ buildCommit: tete });
  await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a');
  await page.click('nav a[href="#/forge"]');
  await page.waitForFunction(
    () => document.body.innerText.includes('À jour'), { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '91-forge-build-a-jour.png'), fullPage: true });
  console.log('  91-forge-build-a-jour.png');
  await fermerContexte(ctx);

  // SPK-91 · §40.7 : CE QU'UN RETOUR ARRIÈRE RAMÈNE, ET À QUELLE DATE.
  //
  // Le geste rétablit le code ET le registre de `sparkd`, depuis la sauvegarde
  // prise juste avant la mise à jour. Les deux situations se capturent : celle
  // qui a une sauvegarde — le cas normal — et celle d'une mise à jour conduite
  // par une console qui n'en prenait pas.
  const SAUVEGARDE = '/var/lib/sparkd/sauvegardes/spark-20260902-181500.db';
  for (const [nom, sauvegarde, attendu] of [
    ['spk91-01-retablit-a-la-date', SAUVEGARDE, 'Tout sera rétabli tel qu'],
    ['spk91-02-sans-sauvegarde', null, 'Aucune sauvegarde du registre'],
  ]) {
    const misesAJour = new ForgeUpdateManager({
      install: async () => ({ stages: { backup: 'done', package: 'done' },
                              backup: sauvegarde }),
      verify: async (_port, commit) => ({ ok: true, expectedCommit: commit,
                                          readyz: { schemaVersion: 13 } }),
      probeSchema: async () => 12,
    });
    // Le reçu passe par le VRAI chemin : c'est lui qui décide de l'offre.
    await misesAJour.update({ server: { name: 'validation', kind: 'ssh',
                                        host: '203.0.113.10', user: 'ubuntu', port: 22 },
                              localPort: 1, before: ancien, target: tete });
    ctx = await demarrer({ buildCommit: tete, forgeUpdates: misesAJour });
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('tbody a');
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('[data-action="demander-rollback"]', { timeout: 8000 });
    if (sauvegarde) {
      // AVANT d'ouvrir la confirmation : c'est là qu'on cherche comment revenir
      // en arrière, et ce que cela ramènera décide du geste.
      await page.screenshot({ path: join(SORTIE, 'spk91-03-mention.png'),
                              fullPage: true });
      console.log('  spk91-03-mention.png');
    }
    await page.click('[data-action="demander-rollback"]');
    await page.waitForFunction(
      (texte) => document.body.innerText.includes(texte), attendu, { timeout: 8000 });
    await page.screenshot({ path: join(SORTIE, `${nom}.png`), fullPage: true });
    console.log(`  ${nom}.png`);
    await fermerContexte(ctx);
  }

  // NON ESTAMPILLÉE : « inconnue » est une réponse, pas « à jour » (§40.2).
  ctx = await demarrer();
  await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a');
  await page.click('nav a[href="#/forge"]');
  await page.waitForFunction(
    () => document.body.innerText.includes('non estampillée'), { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '92-forge-build-inconnue.png'), fullPage: true });
  console.log('  92-forge-build-inconnue.png');
  await fermerContexte(ctx);
}

// --- L'AMORÇAGE (SPK-54, §41, §42) ----------------------------------------
// Les trois états qui décident : pas encore relevé, un docker.io À CORRIGER, et
// la confirmation qui nomme le pouvoir employé.
ctx = await demarrer();
await ouvrirDetail(ctx.base, { hauteur: 1300 });
await page.screenshot({ path: join(SORTIE, '85-amorcage-non-releve.png'), fullPage: true });
console.log('  85-amorcage-non-releve.png');
await page.click('[data-amorcage="amorcer"]');
await page.waitForSelector('[data-amorcage="engager"]', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '86-amorcage-confirmation.png'), fullPage: true });
console.log('  86-amorcage-confirmation.png');

// SPK-54 · §42.2 : l'option rootless ÉNONCE ses trois coûts au lieu de les
// vendre. C'est ce qui doit se voir : une case seule, ou accompagnée d'un
// « plus sûr », ferait cocher sans savoir ce qu'on accepte.
await page.check('#amorcage-rootless');
await page.screenshot({ path: join(SORTIE, '89-amorcage-rootless.png'), fullPage: true });
console.log('  89-amorcage-rootless.png');
await page.uncheck('#amorcage-rootless');

// Le compte rendu ligne à ligne, et son format étroit : cinq lignes portant
// chacune un état, un nom et un détail ne tiennent pas sur 390 px (§8.1).
await page.click('[data-amorcage="engager"]');
await page.waitForSelector('.liste-amorcage', { timeout: 8000 });
await page.setViewportSize({ width: 1440, height: 1300 });
await page.screenshot({ path: join(SORTIE, '87-amorcage-compte-rendu.png'), fullPage: true });
console.log('  87-amorcage-compte-rendu.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '88-amorcage-mobile.png'), fullPage: true });
console.log('  88-amorcage-mobile.png');
await fermerContexte(ctx);

// --- Le TERMINAL DE DÉPANNAGE (SPK-43, §37.3) -----------------------------
// Les quatre conditions du §37.3 se voient ou ne se voient pas : la
// confirmation qui nomme le pouvoir employé, et la bannière qui tient.
{
  const enfants = [];
  const terminaux = new SessionManager({
    ptySpawn: (commande, args) => {
      const e = fauxPty(commande, args); enfants.push(e); return e;
    },
  });
  ctx = await demarrer({ terminaux, sondageSshd: { repond: false, motif: 'sshd_muet' } });
  await ouvrirDetail(ctx.base, { facette: 'terminal', hauteur: 900 });
  await page.screenshot({ path: join(SORTIE, '78-terminal-ferme.png') });
  console.log('  78-terminal-ferme.png');

  // La CONFIRMATION. C'est elle qui doit nommer le pouvoir employé.
  await page.click('[data-terminal="depanner"]');
  await page.waitForSelector('[data-terminal="depanner-confirme"]', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '79-terminal-depannage-confirmation.png') });
  console.log('  79-terminal-depannage-confirmation.png');

  // La BANNIÈRE, une fois la session ouverte.
  await page.click('[data-terminal="depanner-confirme"]');
  await page.waitForSelector('[data-terminal="fermer"]', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '80-terminal-depannage-banniere.png') });
  console.log('  80-terminal-depannage-banniere.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(SORTIE, '81-terminal-depannage-mobile.png'),
                          fullPage: true });
  console.log('  81-terminal-depannage-mobile.png');
  await fermerContexte(ctx);
}

// --- LA GRILLE ET LE REGISTRE DE SESSIONS (SPK-70, §37.4) -----------------
// Ces deux vues prouvent ensemble le terminal interprété, le registre sans
// contenu et son tiroir mobile. Le PTY factice n'est qu'un transport : la grille
// xterm, le flux SSE et le registre sont ceux de l'application.
{
  const enfants = [];
  const terminaux = new SessionManager({
    ptySpawn: (commande, args) => {
      const e = fauxPty(commande, args); enfants.push(e); return e;
    },
  });
  ctx = await demarrer({ terminaux, sondageSshd: { repond: true, motif: null } });
  await ouvrirDetail(ctx.base, { facette: 'terminal', hauteur: 900 });
  await page.click('[data-terminal="ouvrir"]');
  await page.waitForSelector('.terminal--emulateur .xterm-rows', { timeout: 8000 });
  enfants[0].emit('data', '\x1b[1;32mTerminal ANSI prêt\x1b[0m\r\n');
  await page.waitForFunction(
    () => document.querySelector('.xterm-rows')?.innerText.includes('Terminal ANSI prêt'),
    { timeout: 8000 });
  // SPK-75 : l'inventaire est un widget flottant, déplié par sa pastille. On
  // n'appuie que s'il est REPLIÉ : déplié, le même geste le referme, et
  // l'attente de la ligne expire alors sur un widget qu'on vient de fermer
  // soi-même. C'est ce qui tuait ce script avant les captures de supervision,
  // qui n'ont donc jamais été produites. Le harnais des parcours se garde de la
  // même façon (`ouvrirWidget`).
  const pastille = page.locator('[data-widget="basculer"]');
  if ((await pastille.getAttribute('aria-expanded')) !== 'true') await pastille.click();
  await page.waitForSelector('.widget-inv__ligne', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '123-terminal-xterm-registre.png') });
  console.log('  123-terminal-xterm-registre.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector('.widget-inv__contenu', { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '108-terminal-xterm-registre-mobile.png'),
                          fullPage: true });
  console.log('  108-terminal-xterm-registre-mobile.png');
  await fermerContexte(ctx);
}

// Le SSHD MUET (§37.2) : l'écran doit NOMMER ce qui manque, et proposer la
// suite. C'est le cas pour lequel le chemin de dépannage existe.
{
  const enfants = [];
  const terminaux = new SessionManager({
    ptySpawn: () => { const e = fauxPty(); enfants.push(e); return e; },
  });
  ctx = await demarrer({ terminaux, sondageSshd: { repond: false, motif: 'sshd_muet' } });
  await ouvrirDetail(ctx.base, { facette: 'terminal', hauteur: 900 });
  await page.click('[data-terminal="ouvrir"]');
  await page.waitForSelector('[data-terminal="fermer"]', { timeout: 8000 });
  // Le distant meurt de lui-même, comme le fait `ssh` face à un port fermé.
  enfants[0].emit('exit', 255);
  await page.waitForFunction(
    () => document.body.innerText.includes('Aucun serveur SSH ne répond'),
    { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '125-terminal-sshd-muet.png') });
  console.log('  125-terminal-sshd-muet.png');
  await fermerContexte(ctx);
}

// La clé REFUSÉE : la panne ressemble à la précédente et n'appelle pas le même
// geste. L'écran doit renvoyer aux clés, pas au dépannage (§37.3.1).
{
  const enfants = [];
  const terminaux = new SessionManager({
    ptySpawn: () => { const e = fauxPty(); enfants.push(e); return e; },
  });
  ctx = await demarrer({ terminaux, sondageSshd: { repond: true, motif: 'cle_refusee' } });
  await ouvrirDetail(ctx.base, { facette: 'terminal', hauteur: 900 });
  await page.click('[data-terminal="ouvrir"]');
  await page.waitForSelector('[data-terminal="fermer"]', { timeout: 8000 });
  enfants[0].emit('exit', 255);
  await page.waitForFunction(
    () => document.body.innerText.includes('il refuse la clé'), { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '126-terminal-cle-refusee.png') });
  console.log('  126-terminal-cle-refusee.png');
  await fermerContexte(ctx);
}

// Le REFUS du dépannage : le chemin normal reste offert, l'écran ne se ferme pas.
{
  const terminaux = new SessionManager({ ptySpawn: fauxPty });
  ctx = await demarrer({ terminaux, sondageSshd: { repond: true, motif: null } });
  await ouvrirDetail(ctx.base, { facette: 'terminal', hauteur: 900 });
  await page.click('[data-terminal="depanner"]');
  await page.waitForSelector('[data-terminal="depanner-confirme"]', { timeout: 8000 });
  await page.click('[data-terminal="depanner-confirme"]');
  await page.waitForFunction(
    () => document.body.innerText.includes('Dépannage refusé'), { timeout: 8000 });
  await page.screenshot({ path: join(SORTIE, '124-terminal-depannage-refuse.png') });
  console.log('  124-terminal-depannage-refuse.png');
  await fermerContexte(ctx);
}

// --- Le journal et son auteur (SPK-37) ------------------------------------
// docs/DAT.md §21.6, §36.4. La facette Journal doit montrer que les deux classes
// ne se confondent pas.
ctx = await demarrer();
await ouvrirDetail(ctx.base, { facette: 'journal', hauteur: 700 });
await page.screenshot({ path: join(SORTIE, '39-journal-auteur.png') });
console.log('  39-journal-auteur.png');
await fermerContexte(ctx);

// --- Les Sparks protégés (SPK-34) -----------------------------------------
// docs/DAT.md §35. On ouvre le Spark PAR SON LIEN dans la liste, comme un
// exploitant, et on ouvre sa modale au clavier.
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.screenshot({ path: join(SORTIE, '36-liste-protege.png') });
console.log('  36-liste-protege.png');

await page.click('tbody a:has-text("analytics")');
await page.waitForSelector('#titre-protection', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '37-fenetre-protegee.png') });
console.log('  37-fenetre-protegee.png');

await page.focus('[data-ouvre="protection"]');
await page.keyboard.press('Enter');
await page.waitForSelector('dialog.modale[open] #protection-mot', { timeout: 4000 });
await page.screenshot({ path: join(SORTIE, '38-protection-modale.png') });
console.log('  38-protection-modale.png');
await fermerContexte(ctx);

// --- SPK-40 · CE QUE L'ÉCRAN DIT DE LA SIGNATURE (§36.10.9) ---------------
// Deux écrans, et ils répondent à deux questions différentes : ce que la Forge a
// VÉRIFIÉ ligne à ligne, et ce que la console n'a PAS PU faire.
ctx = await demarrer();
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.click('.onglet[href="#/forge/journal"]');
await page.waitForSelector('#titre-journal-forge', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '47-journal-signature.png') });
console.log('  47-journal-signature.png');
await fermerContexte(ctx);

// L'ÉCHEC DIT. Le geste a eu lieu — la Forge l'a accepté —, seule la trace
// manque : accent, jamais rouge (§25.1). Il vit dans la barre latérale parce que
// sa cause survit au geste (SPK-DS-10).
ctx = await demarrer({ signatureEchouee: true });
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('tbody a');
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.click('[data-action="relever"]');
await page.waitForSelector('.entete__signature .avertissement', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '48-signature-echec.png') });
console.log('  48-signature-echec.png');

// Sous 1024 px la barre latérale devient une rangée : l'avertissement doit y
// prendre sa propre ligne au lieu de comprimer la navigation (§8.1).
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '49-signature-echec-mobile.png'), fullPage: true });
console.log('  49-signature-echec-mobile.png');
await fermerContexte(ctx);

// --- SPK-62 · L'ALERTE HORS BANDE (§47.6) ---------------------------------
// Les deux situations qui ne se confondent pas : « rien n'est surveillé » et
// « des alertes ne sont pas parties ». La seconde est en ACCENT et non en rouge —
// la Forge n'a rien refusé, les gestes ont abouti (§25.1).
ctx = await demarrer({ notify: { configured: false, sent: 0, failed: 0, dropped: 0 } });
await page.setViewportSize({ width: 1440, height: 1100 });
await page.goto(`${ctx.base}/#/forge`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#titre-notify', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '50-notify-sans-canal.png'), fullPage: true });
console.log('  50-notify-sans-canal.png');
await fermerContexte(ctx);

ctx = await demarrer({ notify: { configured: true, sent: 14, failed: 3, dropped: 1,
                                 last_error: 'connexion refusée',
                                 last_error_at: '2026-08-21T00:12:08+00:00' } });
await page.goto(`${ctx.base}/#/forge`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#titre-notify', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '51-notify-en-echec.png'), fullPage: true });
console.log('  51-notify-en-echec.png');
await fermerContexte(ctx);

// --- SPK-57 · REDIMENSIONNER UN SPARK (§49) -------------------------------
// La section Ressources porte SA commande, et la modale s'ouvre PRÉ-REMPLIE.
// Le champ du disque annonce son redémarrage AVANT qu'on agisse (§49.4).
ctx = await demarrer();
await ouvrirDetail(ctx.base, { hauteur: 1000 });
await page.waitForSelector('#titre-ressources', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '52-quotas-commande.png') });
console.log('  52-quotas-commande.png');

await page.click('[data-ouvre="quotas"]');
await page.waitForSelector('dialog.modale[open] #quota-memory', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '53-quotas-modale.png') });
console.log('  53-quotas-modale.png');

// Sous 768 px, la modale occupe l'écran entier SANS changer de contrat (§6.27).
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '54-quotas-mobile.png'), fullPage: true });
console.log('  54-quotas-mobile.png');

// Le refus de RÉTRÉCISSEMENT, qui ne dit pas la même chose qu'un refus
// d'admission (§49.3) : il annonce l'occupation mesurée de la cellule et
// renvoie l'exploitant DANS son Spark, pas sur la Forge. Un refus ne laisse
// aucune trace, donc cette capture ne modifie rien.
await fermerContexte(ctx);

ctx = await demarrer({ refusRetrecissement: true });
await ouvrirDetail(ctx.base, { hauteur: 1000 });
await page.waitForSelector('#titre-ressources', { timeout: 8000 });
await page.click('[data-ouvre="quotas"]');
await page.waitForSelector('dialog.modale[open] #quota-storage', { timeout: 8000 });
// SPK-59 · §6.9 bis : le disque se règle au CURSEUR depuis cette unité, et
// `page.fill` rend « Malformed value » sur un `input[type=range]`. « Origine »
// est le geste natif qui va à la borne basse — donc sous ce que la cellule
// occupe, ce que ce refus existe pour montrer. Le harnais des parcours emploie
// le geste symétrique (`auMaximum`), et cette capture est restée en arrière.
await page.focus('#quota-storage');
await page.keyboard.press('Home');
await page.click('dialog.modale[open] [data-engage="quotas"]');
await page.waitForSelector('dialog.modale[open] .refus', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '55-quotas-refus-disque.png') });
console.log('  55-quotas-refus-disque.png');
await fermerContexte(ctx);

// SPK-58 · §43 : la facette Environnement, ses deux sections et ses secrets
// masqués. Puis la modale, qui annonce que rien ne redémarre (§43.7).
ctx = await demarrer();
await ouvrirDetail(ctx.base, { facette: 'environnement', hauteur: 1100 });
await page.waitForSelector('#titre-env-forge', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '56-environnement.png'), fullPage: true });
console.log('  56-environnement.png');

await page.click('[data-ouvre-env="spark"]');
await page.waitForSelector('dialog.modale[open] #env-nom-spark', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '57-environnement-modale.png') });
console.log('  57-environnement-modale.png');

// SPK-64 · §43.6 : l'autre moitié visible du parcours. Le catalogue appartient
// à la Forge ; on y va par la navigation réelle, puis on constate l'entrée qui
// ne descend dans aucun Spark. Une capture du seul détail ne montrerait pas où
// elle se définit ni que ce geste ne distribue rien.
await page.keyboard.press('Escape');
await page.goto(ctx.base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('nav a[href="#/forge"]', { timeout: 8000 });
await page.click('nav a[href="#/forge"]');
await page.waitForSelector('#titre-pools', { timeout: 8000 });
await page.click('.onglet[href="#/forge/environnement"]');
await page.waitForSelector('#titre-catalogue-forge', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '82-environnement-catalogue-forge.png'), fullPage: true });
console.log('  82-environnement-catalogue-forge.png');

// SPK-97 · §43.10, SPK-DS-23 : la modale d'import, à ses DEUX pas. Le second est
// celui qui compte — c'est le seul endroit où l'on voit ce qui sera remplacé, ce
// qui est refusé et ce qui est supplanté, avant que rien ne soit écrit.
await page.click('[data-ouvre="env-import"]');
await page.waitForSelector('dialog.modale[open] #import-env-texte', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '127-import-coller.png') });
console.log('  127-import-coller.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '128-import-coller-mobile.png') });
console.log('  128-import-coller-mobile.png');
await page.setViewportSize({ width: 1440, height: 1100 });

// Un texte RÉEL : une entrée qui remplace, une qui est neuve, un secret à
// déclarer, une ligne fautive et un doublon. Un texte propre ne montrerait rien
// de ce que le pas de relecture existe pour dire.
await page.fill('#import-env-texte', [
  '# collé depuis le .env du locataire',
  'SMTP_HOST=relais.neuf.example',
  'export SMTP_USER=postier',
  'SMTP_PASSWORD="mot de passe à déclarer"',
  'SMTP-PORT=587',
  'SMTP_USER=postier-corrige',
].join('\n'));
await page.click('dialog.modale[open] [data-engage="env-import"]');
await page.waitForSelector('[data-import-secret="SMTP_HOST"]', { timeout: 8000 });
await page.check('[data-import-secret="SMTP_PASSWORD"]');
await page.screenshot({ path: join(SORTIE, '129-import-relecture.png') });
console.log('  129-import-relecture.png');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '130-import-relecture-mobile.png'), fullPage: true });
console.log('  130-import-relecture-mobile.png');
await page.setViewportSize({ width: 1440, height: 1100 });

// §9.9 : un texte sans aucune ligne exploitable. L'action RESTE visible et
// désactivée, avec sa raison — la faire disparaître ferait croire que le produit
// ne sait pas importer.
await page.click('dialog.modale[open] [data-import-retour]');
await page.waitForSelector('dialog.modale[open] #import-env-texte', { timeout: 8000 });
await page.fill('#import-env-texte', 'du texte qui ne définit rien\nVAR2)value2');
await page.click('dialog.modale[open] [data-engage="env-import"]');
await page.waitForSelector('dialog.modale[open] .absence', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '131-import-sans-ligne.png') });
console.log('  131-import-sans-ligne.png');
await fermerContexte(ctx);

/* ---------------------------------------- supervision continue (SPK-93, §52) */

/** Va sur « Forge → Supervision » en cliquant, comme un exploitant. */
async function ouvrirSupervision(base, { largeur = 1440, hauteur = 1400,
                                         attendre = '.graphique' } = {}) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  // On attend la LISTE avant de quitter l'accueil : la supervision lit
  // l'inventaire que la console tient en mémoire, et partir trop tôt lui fait
  // afficher « Aucun Spark sur cette Forge : il n'y a rien à mesurer » —
  // c'est-à-dire un écran vide au lieu des courbes que ces captures illustrent.
  await page.waitForSelector('tbody a', { timeout: 8000 });
  await page.waitForSelector('nav a[href="#/forge"]', { timeout: 8000 });
  await page.click('nav a[href="#/forge"]');
  await page.waitForSelector('.onglet[href="#/forge/supervision"]', { timeout: 8000 });
  await page.click('.onglet[href="#/forge/supervision"]');
  await page.waitForSelector(attendre, { timeout: 8000 });
}

ctx = await demarrer();
await ouvrirSupervision(ctx.base);
await page.screenshot({ path: join(SORTIE, '112-supervision-forge.png'), fullPage: true });
console.log('  112-supervision-forge.png');

// La lecture d'un seau, au CLAVIER (§9.1) : le repère vaut pour les quatre.
await page.locator('.graphique__cadre').first().focus();
for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowLeft');
await page.screenshot({ path: join(SORTIE, '113-supervision-curseur.png'), fullPage: true });
console.log('  113-supervision-curseur.png');

// La facette d'un Spark, avec ses propres quotas. On y arrive par la
// répartition, qui RAMÈNE à la fenêtre du Spark (§52.11).
await page.click('section:has(#titre-repartition) a[href$="/mesures"]');
await page.waitForSelector('.graphique__trace', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '114-supervision-spark.png'), fullPage: true });
console.log('  114-supervision-spark.png');

// Un Spark ARRÊTÉ : une ligne par tic, sans mesure (§52.3, SPK-DS-03).
await ouvrirDetail(ctx.base, { facette: 'mesures' });
await page.click('.lien-spark');
await page.waitForSelector('tbody a', { timeout: 8000 });
await page.click('tbody a:has-text("boutique")');
await page.waitForSelector('.onglet[href$="/mesures"]', { timeout: 8000 });
await page.click('.onglet[href$="/mesures"]');
await page.waitForSelector('.graphique--vide', { timeout: 8000 });
await page.screenshot({ path: join(SORTIE, '115-supervision-arrete.png'), fullPage: true });
console.log('  115-supervision-arrete.png');

// Format étroit : les quatre courbes s'empilent (§8.1).
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(SORTIE, '116-supervision-mobile.png'), fullPage: true });
console.log('  116-supervision-mobile.png');
await fermerContexte(ctx);

// AUCUN relevé sur la période : le trou se NOMME, il ne se peint pas à zéro.
ctx = await demarrer({ metriques: 'vide' });
await ouvrirSupervision(ctx.base, { hauteur: 1000 });
await page.screenshot({ path: join(SORTIE, '117-supervision-sans-releve.png'), fullPage: true });
console.log('  117-supervision-sans-releve.png');
await fermerContexte(ctx);

// Historien DÉSACTIVÉ : une configuration, pas une panne (§14.5, §52.2).
ctx = await demarrer({ metriques: 'desactive' });
await ouvrirSupervision(ctx.base, { hauteur: 1000 });
await page.screenshot({ path: join(SORTIE, '118-supervision-desactivee.png'), fullPage: true });
console.log('  118-supervision-desactivee.png');
await fermerContexte(ctx);

// La LECTURE échoue : les Sparks, eux, tournent toujours (§6.13).
ctx = await demarrer({ metriques: 'erreur' });
await ouvrirSupervision(ctx.base, { hauteur: 900, attendre: '[role="alert"]' });
await page.screenshot({ path: join(SORTIE, '119-supervision-erreur.png'), fullPage: true });
console.log('  119-supervision-erreur.png');
await fermerContexte(ctx);

await navigateur.close();
console.log('\n  captures dans e2e/captures/');
if (reseau.length) {
  console.log(`  journal réseau de Chromium, attendu (états d’erreur et refus provoqués) :`);
  for (const r of [...new Set(reseau)]) console.log(`    ${r}`);
}
if (bruits.length) {
  console.error(`\n  CONSOLE NON VIERGE — ${bruits.length} message(s) de l’application :`);
  for (const b of [...new Set(bruits)]) console.error(`    ${b}`);
  process.exit(1);
}
console.log('  console vierge de tout message applicatif');
process.exit(0);
