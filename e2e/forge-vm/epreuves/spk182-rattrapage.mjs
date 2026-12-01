/**
 * Épreuve sur la VM du banc : après un VRAI arrêt de `sparkd`, la politique SLA est rattrapée UNE SEULE fois — pas une prise par occurrence manquée (SPK-182, DAT §74.5 : « un arrêt de `sparkd`
 * n'arrête pas la politique : il la suspend le temps de la panne »). C'était le seul « non prouvé » de l'unité (« le comportement après un vrai arrêt de `sparkd` sur une Forge réelle »).
 *
 * @spec docs/BACKLOG.md#SPK-182 · docs/DAT.md §74.5 (la prise, le rattrapage unique, la ligne d'audit « rattrapage » qui dit combien d'occurrences ont été manquées), §74.3 (écart minimal : 15 minutes) · CLAUDE.md §15 bis
 * @verifies docs/BACKLOG.md#SPK-182 · docs/DAT.md §74.5 : `sparkd` arrêté pendant DEUX occurrences, redémarré — un seul instantané `SLA_…` est pris (réel, chez Incus), l'audit `sla.catchup` dit « 2 occurrence(s) échue(s) »,
 *           et la prochaine prise est strictement après maintenant.
 *
 * Sans aucune ruse d'horloge : la machine attend vraiment. Le SLA est `*\/15` (l'écart minimal du produit), `sparkd` est arrêté juste après sa programmation, et la machine attend que DEUX occurrences soient
 * échues — entre 15 et 30 minutes. L'épreuve dure donc jusqu'à une demi-heure de plus que le banc seul.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk182-rattrapage"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
const SPARK = 'temoin';

export default async function jouer({ verdict, dire, ssh, api, jusqua }) {
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai }).sortie;
  const instantanes = () => lire(`sudo incus snapshot list ${SPARK} -f csv -c n`).split('\n').map((l) => l.trim()).filter(Boolean);
  const slaPris = () => instantanes().filter((n) => n.startsWith('SLA_'));
  const maintenant = () => Number(lire('date -u +%s'));

  const programmee = api('PUT', `/v1/sparks/${SPARK}/sla`, { schedule: '*/15 * * * *', retention_count: 5, enabled: true });
  const echeance = (r) => r.next_run_at ?? r.sla?.next_run_at ?? r.policy?.next_run_at;
  const premiere = Date.parse(echeance(programmee) ?? echeance(api('GET', `/v1/sparks/${SPARK}/sla`)));
  verdict('l\'arrangement : un SLA `*/15` est programmé, sa prochaine prise est dans le futur', Number.isFinite(premiere) && premiere / 1000 > maintenant(), `prochaine prise ${new Date(premiere).toISOString()}`);

  // `sparkd` est arrêté pour de bon : le planificateur n'existe plus, rien ne prend d'instantané.
  const avant = slaPris();
  lire('sudo systemctl stop sparkd');
  verdict('l\'arrangement : `sparkd` est ARRÊTÉ (le service est inactif, l\'API ne répond plus)', lire('systemctl is-active sparkd') !== 'active' && !/ready/.test(lire('curl -s -m 3 http://127.0.0.1:9876/readyz; true')), lire('systemctl is-active sparkd'));
  const secondes = Math.round(premiere / 1000) + 15 * 60;
  const arret = maintenant();
  dire(`sparkd arrêté à ${new Date(arret * 1000).toISOString()} ; deux occurrences seront échues à ${new Date((secondes + 40) * 1000).toISOString()} (attente d'environ ${Math.round((secondes + 40 - arret) / 60)} min)`);
  await jusqua('deux occurrences du SLA sont échues, sparkd toujours arrêté', () => maintenant() >= secondes + 40, { delai: 3000, pas: 30 });
  verdict('pendant l\'arrêt, AUCUN instantané SLA n\'a été pris (rien ne tourne : la politique est suspendue)', JSON.stringify(slaPris()) === JSON.stringify(avant), `${slaPris().length} instantané(s) SLA, comme avant`);

  // Le redémarrage : une occurrence échue est rattrapée UNE seule fois.
  lire('sudo systemctl start sparkd');
  await jusqua('sparkd est de nouveau prêt', () => /ready/.test(lire('curl -s -m 3 http://127.0.0.1:9876/readyz; true')), { delai: 180, pas: 3 });
  await jusqua('le rattrapage a pris un instantané', () => slaPris().length > avant.length, { delai: 240, pas: 5 });
  // On laisse largement de quoi se tromper : plusieurs pas du planificateur (30 s), pour qu'une prise par occurrence manquée aurait eu le temps d'arriver.
  await new Promise((r) => setTimeout(r, 150_000));
  const apres = slaPris();
  verdict('SPK-182 : UN SEUL instantané SLA a été pris chez Incus pour DEUX occurrences manquées (pas une prise par occurrence)', apres.length === avant.length + 1, `${avant.length} → ${apres.length} : ${apres.join(', ')}`);
  const audit = (api('GET', '/v1/audit?action=sla.catchup').entries ?? []);
  dire(`audit sla.catchup : ${JSON.stringify(audit.map((e) => e.message)).slice(0, 400)}`);
  verdict('SPK-182 : la ligne d\'audit « Rattrapage » dit combien d\'occurrences étaient échues (2) et nomme l\'instantané pris', audit.length === 1 && /Rattrapage SLA/.test(audit[0].message) && /2 occurrence\(s\) échue\(s\)/.test(audit[0].message) && apres.some((n) => audit[0].message.includes(n)), audit[0]?.message ?? 'aucune ligne');
  const suite = Date.parse(echeance(api('GET', `/v1/sparks/${SPARK}/sla`)));
  verdict('SPK-182 : la prochaine prise est STRICTEMENT après maintenant (le planificateur est reparti sur le calendrier)', suite / 1000 > maintenant(), `${new Date(suite).toISOString()}`);
}
