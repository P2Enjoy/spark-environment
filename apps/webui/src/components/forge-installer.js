/**
 * Assistant de diagnostic d'une Forge distante.
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.1-§50.4 ·
 *       docs/DESIGN_SYSTEM_APP.md#SPK-DS-12
 * @spec docs/BACKLOG.md#SPK-176 · docs/DAT.md §70.6 · docs/DESIGN_SYSTEM.md
 *       §6.10, §6.23 · docs/DESIGN_SYSTEM_APP.md SPK-DS-47 — pour
 *       `caseMiseANiveauZfs` et le texte du plan qui la reprend
 */

const echapper = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const INSTALLER_VIDE = {
  status: 'idle', result: null, error: null, plan: null, planError: null,
  execution: null, confirmation: '', accepted: false,
  // SPK-68 · §50.4 : l'instant du DERNIER relevé réussi, posé par la console. Il sert à savoir si le journal d'une
  // installation échouée est plus ancien que ce que le relevé constate (voir `executionDepassee`).
  releveA: null,
  values: { poolName: 'spark', bridgeName: 'sparkbr0', cpuReserve: '0.5',
    memoryReserveGib: '2', arcMaxGib: '16' },
};

function bytes(value) {
  if (!Number.isFinite(value)) return 'inconnu';
  if (value < 1024) return `${value} o`;
  const units = ['Kio', 'Mio', 'Gio', 'Tio'];
  let number = value;
  let unit = 'o';
  for (const next of units) {
    number /= 1024;
    unit = next;
    if (number < 1024) break;
  }
  return `${number.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ${unit}`;
}

function badge(token, text) {
  return `<span class="badge badge--${token}"><span class="badge__point" aria-hidden="true"></span>${
    echapper(text)}</span>`;
}

function definition(term, value) {
  return `<div class="def"><dt>${echapper(term)}</dt><dd>${echapper(value ?? 'inconnu')}</dd></div>`;
}

function transport(result) {
  const report = result.report;
  const verdict = result.conformity;
  const active = report.services?.sparkd === 'active';
  const sparkdPresent = Boolean(report.runtimes?.sparkd) || active;
  // SPK-DS-12 : « SSH établi » ne prend jamais le vert de « Forge prête ». Le
  // vert de la seconde ligne s’écrit sur les deux codes MESURÉS, pas sur la
  // présence du paquet ni sur l’état de l’unité (DESIGN_SYSTEM.md §14.9).
  const api = verdict?.ready
    ? ['success', 'Forge prête — /healthz et /readyz mesurés']
    : active
      ? ['accent', 'installé, API à vérifier']
      : sparkdPresent
        ? ['accent', `installé, unité ${report.services?.sparkd ?? 'inconnue'}`]
        : ['accent', 'sans réponse ou non installé'];
  return `
<section class="installation__etat" aria-label="État constaté">
  <div>${badge('success', 'SSH établi')}<p>Le relevé SSH s’est terminé ; cela ne prouve pas encore l’API.</p></div>
  <div>${badge(...api)}<p>La Forge n’est jamais dite prête sur la seule base du transport.</p></div>
</section>`;
}

/**
 * Ce que le relevé PROUVE, contrôle par contrôle (docs/DAT.md §50.2 bis).
 *
 * Sans cette liste, une Forge intégralement installée recevait le même écran
 * qu’une machine nue : l’assistant relevait bien les versions, mais ne concluait
 * jamais. Le bilan vert n’est écrit que lorsque les dix contrôles le sont, dont
 * les deux codes mesurés — un contrôle non lisible reste un défaut, pas un
 * succès par défaut.
 */
function conformite(verdict) {
  if (!verdict) return '';
  const lignes = verdict.checks.map((check) => `
    <li class="installation__controle">
      ${badge(check.ok ? 'success' : 'accent', check.ok ? 'conforme' : 'à faire')}
      <span>${echapper(check.label)}</span>
      <span class="technique">${echapper(check.detail ?? 'non relevé')}</span>
    </li>`).join('');
  const bilan = verdict.ready
    ? `<p class="succes">Les ${verdict.checks.length} contrôles sont verts : cette Forge est
       déjà installée et prête. L’assistant n’a rien à y écrire.</p>`
    : verdict.installed
      ? `<p class="avertissement" role="status">Le socle est en place, mais l’API n’a pas
         encore répondu : ${echapper(verdict.missing.join(', '))}. La Forge n’est donc pas
         dite prête.</p>`
      : `<p class="avertissement" role="status">${verdict.missing.length} contrôle(s) manquent
         encore : ${echapper(verdict.missing.join(', '))}. Le plan ci-dessous ne reprend que
         les phases correspondantes.</p>`;
  return `
<section class="carte bloc installation__conformite" aria-labelledby="titre-installation-conformite">
  <h3 id="titre-installation-conformite">Conformité constatée</h3>
  <ul class="installation__controles">${lignes}</ul>
  ${bilan}
</section>`;
}

/**
 * Les valeurs que la Forge DÉCLARE déjà, pour que le formulaire ne repropose pas
 * le contrat de déploiement à la place de la configuration réelle (§50.4).
 */
export function observedValues(report) {
  const config = report?.config;
  if (!config) return {};
  const values = {};
  if (config.poolName) values.poolName = String(config.poolName);
  if (config.bridgeName) values.bridgeName = String(config.bridgeName);
  for (const [cle, valeur] of [['cpuReserve', config.cpuReserve],
                               ['memoryReserveGib', config.memoryReserveGib],
                               ['arcMaxGib', config.arcMaxGib]]) {
    if (Number.isFinite(Number(valeur))) values[cle] = String(Number(valeur));
  }
  return values;
}

/**
 * Les refus de l'hôte qui disent que la machine n'est plus celle du relevé : le plan affiché est PÉRIMÉ.
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.4 (l'hôte refait le diagnostic au moment du geste : un support devenu occupé, un `sudo` perdu, une capacité
 *       changée sont refusés avant toute écriture) · docs/DESIGN_SYSTEM_APP.md SPK-DS-12 · docs/DESIGN_SYSTEM.md §6.11 (deux états contradictoires ne sont jamais affichés simultanément)
 *
 * Sans cela, l'écran montrait le refus rouge AU-DESSUS du plan qu'il venait de refuser, avec son bouton « Exécuter le plan vérifié » encore actif et un relevé qui disait
 * toujours « deux supports libres » (mesuré sur une machine nue, le 2026-11-29). Ce sont les codes de `ForgeInstallError` (host/forge-install.js) : la machine, ou les
 * valeurs relues sur elle, ne permettent plus de composer ce plan. Les autres refus — la frappe à corriger, une installation déjà en cours, le paquet non publié, une panne
 * de transport — ne disent rien de la machine : le plan reste, et avec lui ce qu'on a saisi.
 */
const REFUS_INVALIDANT_LE_PLAN = new Set([
  'not_eligible', 'unsafe_devices', 'sudo_required', 'diagnostic_required',
  'memory_too_small', 'invalid_plan', 'zfs_upgrade_unavailable',
]);

export function refusInvalidantLePlan(code) {
  return REFUS_INVALIDANT_LE_PLAN.has(code);
}

/**
 * Ce que le relevé trouve DÉJÀ, et le geste non destructif qui l'adopte (§50.3).
 *
 * Trois constats : le pool Incus est là ; le zpool est là mais Incus l'ignore ;
 * le zpool est seulement importable. Aucun des trois n'écrit sur une donnée —
 * ils déclarent. Le quatrième cas, `null`, est celui où il faut créer.
 */
export function poolReutilise(report, poolName) {
  const cible = String(poolName ?? report?.config?.poolName ?? INSTALLER_VIDE.values.poolName);
  const incus = (report?.pools ?? []).some((line) => {
    const [name, driver] = String(line).split(',').map((value) => value.trim());
    return name === cible && driver === 'zfs';
  });
  if (incus) return { kind: 'reuse', zpool: cible };
  if ((report?.zpools ?? []).some((pool) => pool.name === cible)) {
    return { kind: 'adopt', zpool: cible, imported: true };
  }
  if ((report?.importableZpools ?? []).includes(cible)) {
    return { kind: 'adopt', zpool: cible, imported: false };
  }
  return null;
}

function storage(storage, reuse) {
  // Disques ENTIERS et partitions : sur un serveur partitionné à la commande,
  // le pool va sur une partition dédiée, pas sur le disque (docs/DAT.md §8.6).
  const supports = storage?.supports ?? [];
  // §5 de DESIGN_SYSTEM_APP : sous 768 px, nature et taille cèdent AVANT
  // l'identité et la décision. Elles ne disparaissent pas pour autant — elles
  // reviennent sous le nom du support, où le motif d'exclusion reste lisible.
  const rows = supports.length ? supports.map((support) => {
    const nature = support.type === 'part' ? 'partition' : 'disque';
    return `
    <tr><td class="technique">/dev/${echapper(support.name)}
        <span class="cellule-repli">${echapper(`${nature} · ${bytes(support.sizeBytes)}`)}</span></td>
      <td class="colonne-secondaire">${echapper(nature)}</td>
      <td class="colonne-secondaire">${echapper(bytes(support.sizeBytes))}</td>
      <td>${support.reasons?.length
        ? echapper(support.reasons.join(' · '))
        : 'support libre à confirmer'}</td></tr>`;
  }).join('')
    : '<tr><td colspan="4">Aucun périphérique bloc exploitable n’a été relevé.</td></tr>';
  // §50.3 : l’ordre est strict et n’a que deux branches. Un pool existant
  // s’adopte ; à défaut, deux supports libres sur deux disques distincts font le
  // miroir ; sinon la machine n’est pas une Forge, et le refus le dit — il n’y a
  // plus de disposition de repli vers laquelle basculer (§8.5 révisé).
  const mirror = reuse?.kind === 'reuse'
    ? `<p class="succes">Le pool existant est conservé : aucun de ces supports ne
       sera touché.</p>`
    : reuse?.kind === 'adopt'
      ? `<p class="succes">Le zpool « ${echapper(reuse.zpool)} » est déjà présent${
        reuse.imported ? '' : ' et sera d’abord importé'} : il sera déclaré à Incus,
        sans qu’aucune donnée ne soit touchée.</p>`
      : storage?.nativeMirror?.eligible
        ? `<p class="avertissement" role="status">Deux supports libres sont détectés, sur deux
           disques physiques distincts :
           <span class="technique">${echapper(storage.nativeMirror.devices.map((d) => `/dev/${d}`).join(', '))}</span>.
           Ils ne seront jamais effacés sans confirmation séparée.</p>`
        // Le motif du refus est nommé : « aucune paire sûre » ne disait pas si la
        // machine n’a rien de libre, un seul support, ou deux sur le même disque.
        : `<p class="refus" role="status"><strong>Cette machine n’est pas une Forge
           installable</strong> — ${echapper(
             storage?.nativeMirror?.refusal ?? 'relevé de stockage incomplet')}.
           Une Forge exige un pool ZFS existant, ou deux supports libres sur deux
           disques distincts. Le remède est en amont de cette console : commander
           la machine partitionnée, ou lui ajouter un disque.</p>`;
  return `
<section class="carte bloc installation__stockage" aria-labelledby="titre-installation-stockage">
  <h3 id="titre-installation-stockage">Stockage relevé</h3>
  <div class="tableau-defilant"><table><thead><tr><th scope="col">Support</th>
    <th scope="col" class="colonne-secondaire">Nature</th>
    <th scope="col" class="colonne-secondaire">Taille</th>
    <th scope="col">Décision</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
  ${mirror}
</section>`;
}

function resultView(result, reuse) {
  const report = result.report;
  return `
  ${transport(result)}
  <section class="installation__releve" aria-labelledby="titre-installation-releve">
    <h3 id="titre-installation-releve">Relevé initial</h3>
    <dl class="definitions">
      ${definition('Système', report.system?.os)}
      ${definition('Architecture', report.system?.architecture)}
      ${definition('Droit d’administration', report.access?.sudo)}
      ${definition('Incus', report.runtimes?.incus)}
      ${definition('Caddy', report.runtimes?.caddy)}
      ${definition('Unité sparkd', report.services?.sparkd)}
      ${definition('Espace disponible sur /', bytes(report.system?.rootAvailableBytes))}
      ${definition('Pool déclaré par la Forge', report.config?.poolName ?? 'aucun sparkd.env lisible')}
      ${definition('Bridge déclaré par la Forge', report.config?.bridgeName ?? 'aucun sparkd.env lisible')}
      ${definition('Plafond ARC déclaré', Number.isFinite(report.config?.arcMaxGib)
        ? `${report.config.arcMaxGib.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} Gio`
        : 'non relevé')}
    </dl>
    <p class="note">Les trois dernières valeurs viennent de la Forge elle-même,
    et le plan les reprend telles quelles : le contrat de déploiement ne sert de
    défaut que là où la machine ne déclare encore rien.</p>
  </section>
  ${conformite(result.conformity)}
  ${storage(result.storage, reuse)}
  <p class="note">Ce relevé est strictement en lecture seule. Il ne lance pas
  l’installation, ne crée pas de pool et ne change aucun service.</p>`;
}

/**
 * La mise à niveau ZFS : une case DÉCOCHÉE, seulement quand le relevé montre des
 * fonctionnalités à activer sur le zpool que le plan garde ou adopte (§70.6).
 *
 * Elle est irréversible et le dit, avec la liste ; elle n'efface rien, donc ne
 * demande pas la frappe d'« EFFACER » — la case est le choix explicite.
 */
export function caseMiseANiveauZfs(report, decision, coche = false) {
  if (!decision || !['reuse', 'adopt'].includes(decision.kind)) return '';
  const releve = (report?.zfsUpgradable ?? []).find((pool) => pool.pool === decision.zpool);
  if (!releve) return '';
  return `<div class="champ">
      <label class="case" for="installation-zfs-upgrade">
        <input type="checkbox" id="installation-zfs-upgrade" name="zfsUpgrade"
          aria-describedby="installation-zfs-upgrade-aide"${coche ? ' checked' : ''}>
        Activer les fonctionnalités ZFS disponibles (<span class="technique">zpool upgrade</span>)
      </label>
      <p class="champ__aide" id="installation-zfs-upgrade-aide"><strong>Irréversible :</strong>
        le pool « ${echapper(releve.pool)} » ne s’importera plus avec un ZFS plus ancien.
        ${releve.features.length} fonctionnalité${releve.features.length > 1 ? 's' : ''} :
        <span class="technique">${releve.features.map(echapper).join(', ')}</span>.
        Aucune donnée n’est touchée.</p>
    </div>`;
}

function planForm(installer) {
  const result = installer.result;
  const values = { ...INSTALLER_VIDE.values, ...(installer.values ?? {}) };
  // Il n'y a plus de disposition à CHOISIR : le relevé la détermine (§8.5
  // révisé). L'écran annonce donc ce qui sera fait, il ne pose plus une
  // question dont une seule réponse était acceptable.
  const decision = poolReutilise(result.report, values.poolName);
  const native = result.storage?.nativeMirror?.eligible;
  const storageChoice = decision?.kind === 'reuse'
    ? `<p class="succes">Le pool ZFS « ${echapper(values.poolName)} » sera conservé.</p>`
    : decision?.kind === 'adopt'
      ? `<p class="succes">Le zpool « ${echapper(decision.zpool)} » sera${
        decision.imported ? '' : ' importé puis'} déclaré à Incus. Aucune donnée n’est touchée.</p>`
      : native
        ? `<p class="avertissement" role="status">Le miroir sera créé sur ${echapper(
            result.storage.nativeMirror.devices.map((d) => `/dev/${d}`).join(' et '))}.
           Leur contenu sera perdu, et une confirmation séparée le nommera.</p>`
        : `<p class="refus" role="status">Aucun plan de stockage n’est possible ici —
           ${echapper(result.storage?.nativeMirror?.refusal ?? 'relevé de stockage incomplet')}.</p>`;
  return `${installer.planError ? `<div class="refus" role="status">${
    echapper(installer.planError)}</div>` : ''}<form id="formulaire-plan-forge" class="formulaire-panneau installation__plan">
    <h3>Plan d’installation</h3>
    <p class="note">${result.report?.config
      ? 'Les valeurs ci-dessous sont celles que la Forge déclare aujourd’hui ; les modifier, c’est demander leur réécriture.'
      : 'Cette Forge ne déclare encore aucune configuration : les valeurs ci-dessous viennent du contrat de déploiement.'}
      Elles restent modifiables avant l’engagement.</p>
    <div class="installation__dimensions">
      <label>Pool <input class="controle" name="poolName" value="${echapper(values.poolName)}" required></label>
      <label>Bridge <input class="controle" name="bridgeName" value="${echapper(values.bridgeName)}" required></label>
      <label>Réserve CPU <input class="controle" name="cpuReserve" type="number" min="0" step="0.1"
        value="${echapper(values.cpuReserve)}" required></label>
      <label>Réserve mémoire (Gio) <input class="controle" name="memoryReserveGib" type="number" min="0" step="0.1"
        value="${echapper(values.memoryReserveGib)}" required></label>
      <label>Plafond ARC (Gio) <input class="controle" name="arcMaxGib" type="number" min="0" step="0.1"
        value="${echapper(values.arcMaxGib)}" required></label>
    </div>
    ${storageChoice}
    ${caseMiseANiveauZfs(result.report, decision?.kind === 'reuse'
      ? { ...decision, zpool: values.poolName } : decision,
      values.zfsUpgrade === true || values.zfsUpgrade === 'true')}
    <button type="submit" class="bouton"${installer.status === 'planning' ? ' disabled' : ''}>${
      installer.status === 'planning' ? 'Nouveau relevé…' : 'Vérifier et composer le plan'}</button>
  </form>`;
}

/** La création du miroir est la seule écriture destructive du parcours (§8.5). */
function expectedConfirmation(plan) {
  if (plan?.storage?.kind === 'native') return `EFFACER ${plan.storage.devices.join(' ')}`;
  return '';
}

function planView(plan, installer) {
  if (!plan) return '';
  const storageText = plan.storage.kind === 'reuse'
    ? `conserver le pool « ${plan.storage.poolName} »`
    : plan.storage.kind === 'adopt'
      ? `adopter le zpool « ${plan.storage.zpool} » déjà présent${
        plan.storage.imported ? '' : ', après l’avoir importé'} — aucune donnée n’est touchée`
      : `créer le miroir sur ${plan.storage.devices.join(' et ')}`;
  // SPK-176 · §70.6 : le plan relu redit le choix, et son irréversibilité.
  const miseANiveau = plan.storage.zfsUpgrade
    ? ', puis activer les fonctionnalités ZFS disponibles — irréversible' : '';
  const expected = expectedConfirmation(plan);
  const confirmation = expected ? `
    <label for="confirmation-stockage-forge">Confirmation séparée du stockage
      <span class="note">Recopiez exactement <span class="technique">${echapper(expected)}</span>.</span>
      <input id="confirmation-stockage-forge" class="controle technique"
        value="${echapper(installer.confirmation)}" autocomplete="off" spellcheck="false">
    </label>` : '<p class="note">Le pool existant est conservé : aucune confirmation destructive n’est demandée.</p>';
  const confirmed = installer.accepted && (!expected || installer.confirmation === expected);
  return `<section class="progression" aria-labelledby="titre-plan-valide">
    <h3 id="titre-plan-valide">Plan vérifié sur un nouveau relevé</h3>
    <p><strong>Stockage :</strong> ${echapper(storageText + miseANiveau)}.</p>
    <ol>${plan.phases.map((phase) => `<li><strong>${echapper(phase.label)}</strong> — ${
      phase.status === 'done' ? 'terminée' : 'à faire'}</li>`).join('')}</ol>
    <div class="confirmation confirmation--sensible" role="group" aria-labelledby="titre-confirmation-plan">
      <p id="titre-confirmation-plan"><strong>Confirmer l’engagement du plan</strong></p>
      <p class="confirmation__consequence">Cette confirmation autorise seulement les écritures
        non destructives énumérées ci-dessus. Le plan sera reconstruit après un dernier diagnostic.</p>
      <label><input type="checkbox" data-installation-accepted${installer.accepted ? ' checked' : ''}>
        J’ai relu la destination, les réserves et chaque phase du plan.</label>
      ${confirmation}
      <div class="confirmation__actions">
        <button type="button" class="bouton" data-action="executer-installation-forge"${
          confirmed ? '' : ' disabled'}>Exécuter le plan vérifié</button>
      </div>
    </div>
  </section>`;
}

const STATUS = {
  pending: ['neutral', 'à faire'], running: ['accent', 'en cours'],
  done: ['success', 'terminée'], warning: ['accent', 'avertissement'],
  failed: ['danger', 'échec'], interrupted: ['accent', 'interrompue'],
};

function measured(event) {
  const result = event?.result;
  if (!result || typeof result !== 'object') return '';
  const changed = result.changed === false ? 'aucun écart appliqué'
    : result.changed === true ? 'écarts appliqués' : null;
  const parts = [];
  if (changed) parts.push(changed);
  if (event.phase === 'dependencies' && result.incus) parts.push(`Incus ${result.incus}`);
  if (event.phase === 'storage') {
    if (result.pool) parts.push(`pool ${result.pool}`);
    if (Number.isFinite(result.arcMaxBytes)) parts.push(`ARC ${bytes(result.arcMaxBytes)}`);
  }
  if (event.phase === 'foundation' && result.bridge) parts.push(`bridge ${result.bridge}`);
  if (event.phase === 'control' && result.version) parts.push(`sparkd ${result.version}`);
  if (event.phase === 'verification') {
    if (Number.isFinite(result.preflight?.checks)) {
      parts.push(`préflight ${result.preflight.checks} contrôle(s), ${
        result.preflight.blocking?.length ?? 0} bloquant(s)`);
    }
    if (result.healthz?.status) parts.push(`/healthz ${result.healthz.status}`);
    if (result.readyz?.status) parts.push(`/readyz ${result.readyz.status}`);
    if (result.packageVersion) parts.push(`paquet ${result.packageVersion}`);
  }
  return parts.length ? `<p class="installation__mesure">${echapper(parts.join(' · '))}</p>` : '';
}

/** `2026-11-18T12:05:00.000Z` → `2026-11-18 12:05 UTC` : la même écriture qu'ailleurs dans la console. */
function horodatage(iso) {
  const instant = Date.parse(iso);
  return Number.isFinite(instant) ? `${new Date(instant).toISOString().slice(0, 16).replace('T', ' ')} UTC` : null;
}

/**
 * Le journal d'une installation arrêtée est-il DÉPASSÉ par le relevé affiché ? (SPK-68 · §50.4)
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.4 · docs/DESIGN_SYSTEM.md §1.5, §14.6
 *
 * Oui seulement si TOUT tient : l'exécution s'est arrêtée (échec ou interruption — jamais en cours, jamais
 * réussie), le relevé constate la Forge **prête** (les contrôles, `/healthz` et `/readyz` mesurés compris), et ce relevé
 * est **postérieur** à la dernière écriture du journal. Sans date de relevé on ne conclut rien : le rouge reste.
 * Vu le 2026-11-19 sur spark-experiment : « Installation arrêtée sur un échec » restait en rouge, avec « Reprendre le
 * diagnostic », sous un relevé qui disait la Forge installée et prête.
 */
export function executionDepassee(execution, result, releveA) {
  if (!['failed', 'interrupted'].includes(execution?.status)) return false;
  if (result?.conformity?.ready !== true) return false;
  const releve = Date.parse(releveA);
  const ecrit = Date.parse(execution.updatedAt ?? execution.startedAt);
  return Number.isFinite(releve) && Number.isFinite(ecrit) && releve > ecrit;
}

function executionView(execution, { depassee = false, releveA = null } = {}) {
  if (!execution) return '';
  const byPhase = new Map();
  for (const event of execution.events ?? []) byPhase.set(event.phase, event);
  const bootstrap = [...(execution.events ?? [])].reverse().find((event) =>
    String(event.message ?? '').toLocaleLowerCase('fr').includes("paquet d’installation"));
  const phases = execution.plan?.phases ?? [];
  const status = STATUS[execution.status] ?? ['neutral', execution.status ?? 'inconnu'];
  const title = execution.status === 'done' ? 'Forge prête — recette finale mesurée'
    : execution.status === 'running' ? 'Installation réelle en cours'
      : execution.status === 'interrupted' ? 'Installation interrompue'
        : execution.status === 'failed' ? 'Installation arrêtée sur un échec'
          : 'Journal d’installation';
  const bootstrapRow = bootstrap ? (() => {
    const token = STATUS[bootstrap.status] ?? STATUS.pending;
    return `<li class="installation__phase installation__phase--${echapper(bootstrap.status)}">
      <div><strong>Paquet d’installation</strong>${badge(...token)}</div>
      <p>${echapper(bootstrap.message)}</p>${measured(bootstrap)}
    </li>`;
  })() : '';
  const rows = bootstrapRow + phases.map((phase) => {
    const event = byPhase.get(phase.id);
    const phaseStatus = event?.status ?? 'pending';
    const token = STATUS[phaseStatus] ?? STATUS.pending;
    return `<li class="installation__phase installation__phase--${echapper(phaseStatus)}">
      <div><strong>${echapper(phase.label)}</strong>${badge(...token)}</div>
      ${event ? `<p>${echapper(event.message)}</p>${measured(event)}`
        : '<p class="note">Cette phase n’a pas encore produit de mesure.</p>'}
    </li>`;
  }).join('');
  if (depassee) {
    // Un échec ANTÉRIEUR n'est pas une erreur courante : ni rouge, ni « Reprendre ». Il reste consultable, replié —
    // un journal est une trace, on ne l'efface pas (§50.4).
    const quand = horodatage(execution.updatedAt ?? execution.startedAt);
    const relevé = horodatage(releveA);
    return `<section class="installation__execution installation__execution--depassee"
        aria-labelledby="titre-execution-forge">
      <h3 id="titre-execution-forge">Dernière tentative d’installation</h3>
      <p class="note">Elle s’est arrêtée sur ${execution.status === 'interrupted' ? 'une interruption' : 'un échec'}${
        quand ? ` le ${echapper(quand)}` : ''}. Le relevé${relevé ? ` du ${echapper(relevé)}` : ''} ne trouve plus aucun écart : ce journal est <strong>antérieur</strong>, il n’est plus une erreur courante.</p>
      <details class="installation__journal">
        <summary>Voir le journal de cette tentative</summary>
        <ol>${rows}</ol>
        ${execution.error ? `<p class="note">${echapper(execution.error)}</p>` : ''}
      </details>
    </section>`;
  }
  const error = execution.error
    ? `<div class="${execution.status === 'failed' ? 'refus' : 'avertissement'}" role="status">${
      echapper(execution.error)}</div>` : '';
  const resume = ['failed', 'interrupted'].includes(execution.status)
    ? '<button type="button" class="bouton" data-action="diagnostiquer-forge">Reprendre le diagnostic</button>'
    : '';
  return `<section class="progression installation__execution" aria-labelledby="titre-execution-forge"
      ${execution.status === 'running' ? 'aria-live="polite"' : ''}>
    <div class="installation__execution-entete"><h3 id="titre-execution-forge">${echapper(title)}</h3>
      ${badge(...status)}</div>
    <ol>${rows}</ol>
    ${error}${resume}
  </section>`;
}

/**
 * Ce que le panneau dit avant tout diagnostic, selon ce qu'on sait de `sparkd`.
 *
 * @spec docs/BACKLOG.md#SPK-148 · docs/DAT.md §50.1 bis
 *
 * Une Forge EN SERVICE recevait la phrase d'une machine nue — « sans encore
 * porter `sparkd` », accents graves compris. Le panneau reste, parce qu'il est
 * le chemin de la conformité constatée (manuel M2) ; sa phrase dit ce qui est su.
 */
function phraseDeDepart(sparkd) {
  if (sparkd === true) {
    return '<p>Forge en service : le diagnostic relit sa conformité, sans rien écrire.</p>';
  }
  if (sparkd === false) {
    return `<p>Cette destination peut accepter SSH sans encore porter <code>sparkd</code>.
           Le diagnostic distingue ces deux faits avant toute décision de stockage.</p>`;
  }
  return '';
}

/** Panneau présent même si /healthz est absent : c'est son cas d'usage.
 *  `sparkd` : `true` s'il répond derrière le tunnel, `false` s'il ne répond
 *  pas, `null` tant qu'on ne le sait pas (SPK-148, §50.1 bis). */
export function renderForgeInstaller(installer = INSTALLER_VIDE, { sparkd = null } = {}) {
  // `null` est la valeur qu'une vue parente emploie tant que son état n'est pas
  // initialisé : elle signifie le même « pas encore lancé » que `undefined`.
  installer = installer ?? INSTALLER_VIDE;
  const executionRunning = installer.execution?.status === 'running';
  const running = ['running', 'planning'].includes(installer.status) || executionRunning;
  const diagnostic = installer.status === 'running'
    ? '<p role="status" aria-busy="true">Diagnostic SSH en cours…</p>'
    : installer.status === 'error'
      ? `<div class="avertissement" role="status"><p><strong>Diagnostic impossible.</strong>
         ${echapper(installer.error ?? 'Cause inconnue.')}</p><p>La Forge n’a reçu aucune
         commande d’installation.</p></div>`
      : ['ready', 'planning', 'planned'].includes(installer.status) && installer.result
        ? resultView(installer.result,
                     poolReutilise(installer.result.report,
                                   (installer.values ?? INSTALLER_VIDE.values).poolName))
          + (executionRunning ? '' : planForm(installer))
          + planView(installer.plan, installer)
        : phraseDeDepart(sparkd);
  // Le titre ne change pas : c'est le point d'entrée, conforme ou non. La note,
  // elle, dit ce que le dernier relevé a constaté — annoncer « préparation » à
  // qui vient de voir dix contrôles verts ferait douter du verdict.
  const intention = installer.result?.conformity?.ready
    ? 'Le dernier relevé a trouvé cette Forge installée et prête ; l’assistant n’a rien à y écrire.'
    : 'Assistant de préparation — aucune écriture distante sans un plan confirmé.';
  return `
<section class="carte bloc installation" aria-labelledby="titre-installation">
  <div class="installation__entete"><div><h2 id="titre-installation">Installer cette Forge</h2>
    <p class="note">${echapper(intention)}</p></div>
    <button type="button" class="bouton bouton--compact" data-action="diagnostiquer-forge"
      ${running ? 'disabled' : ''}>${running ? 'Diagnostic…' : 'Diagnostiquer la Forge'}</button>
  </div>
  ${diagnostic}
  ${executionView(installer.execution, {
    depassee: executionDepassee(installer.execution, installer.result, installer.releveA),
    releveA: installer.releveA })}
</section>`;
}
