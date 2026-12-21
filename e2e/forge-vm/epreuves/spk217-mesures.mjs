/**
 * Mesure sur la VM du banc : l'attribut immuable, posé DEPUIS LA FORGE, verrouille-t-il les
 * projections d'une cellule contre son propre root, sans rien retirer à la lecture de la pile ?
 *
 * @verifies docs/BACKLOG.md#SPK-217 · docs/DAT.md §83.3 (les mesures V1 à V10, préalables à
 *           tout code du verrou ; vertes le 2026-12-21 sur Incus 7.8, ZFS 2.4.1)
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve spk217-mesures"
 *
 * Ce n'est pas une épreuve du PRODUIT : c'est une mesure des primitives du noyau, de ZFS et
 * d'Incus, sur deux Spark jetables créés et amorcés PAR L'API — l'un enraciné, l'autre
 * rootless —, pour que les fichiers mesurés soient exactement ceux que sparkd pose. Le verrou
 * est posé à la main, par `chattr`, dans un bac à sable systemd qui reproduit celui de
 * `sparkd.service` (ProtectSystem=strict, ReadWritePaths=/var/lib/sparkd…) : la mesure dit
 * donc aussi si sparkd, TEL QU'IL EST LANCÉ, peut le poser.
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucun
 * navigateur. Aucune variable d'environnement.
 */

const ENRACINE = 'mesure-verrou';
const ROOTLESS = 'mesure-verrou-rl';
/** Le mode que le relevé retient après l'amorçage, par Spark. */
const modes = {};

export default async function jouer({ ssh, dire, verdict, api, jusqua }) {
  const sh = (commande, delai = 300) => ssh(`${commande} 2>&1`, { tolerer: true, delai });
  const echapper = (cmd) => cmd.replace(/'/g, "'\\''");
  /** Une commande dans la cellule, en root ; sa sortie et son code, toujours. */
  const dans = (s, cmd, delai = 300) => {
    const r = ssh(`sudo incus exec ${s} -- sh -c '${echapper(cmd)}' 2>&1; echo "@code=$?"`, { tolerer: true, delai });
    const m = r.sortie.match(/@code=(\d+)\s*$/);
    return { code: m ? Number(m[1]) : -1, sortie: r.sortie.replace(/@code=\d+\s*$/, '').trim() };
  };
  /** La même, sous le compte de la seconde porte, avec SON démon Docker. */
  const enDocker = (s, cmd, delai = 300) => dans(s,
    `U=$(id -u spark-docker); runuser -u spark-docker -- env HOME=/opt/mesure XDG_RUNTIME_DIR=/run/user/$U `
    + `DOCKER_HOST=unix:///run/user/$U/docker.sock sh -c '${echapper(cmd)}'`, delai);
  /** `chattr` lancé comme sparkd est lancé : même bac à sable systemd, même compte. */
  const bac = (cmd) => sh(`sudo systemd-run --wait --pipe --quiet -p ProtectSystem=strict -p ProtectHome=yes `
    + `-p PrivateTmp=yes -p NoNewPrivileges=yes -p ReadWritePaths=/var/lib/sparkd `
    + `-p RestrictAddressFamilies='AF_UNIX AF_INET AF_INET6' ${cmd}`);
  const pid = (s) => Number(sh(`sudo incus query /1.0/instances/${s}/state | python3 -c 'import json,sys;print(json.load(sys.stdin)["pid"])'`).sortie.trim());
  const racine = (s) => `/proc/${pid(s)}/root`;
  const noter = (titre, r) => dire(`${titre} → code ${r.code}${r.sortie ? ` : ${r.sortie.slice(0, 700)}` : ''}`);

  /** Ce qu'il y a à verrouiller : les fichiers réels et leurs dossiers, jamais un `.?`. */
  const cibles = (s) => {
    const r = dans(s, `for d in /etc/spark /etc/spark/notes /run/spark; do [ -d "$d" ] && echo "$d"; `
      + `for f in "$d"/*; do [ -f "$f" ] && case "$f" in *.\\?) ;; *) echo "$f";; esac; done; done`);
    return r.sortie.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/'));
  };
  const verrouiller = (s, signe) => {
    const r = racine(s);
    const liste = cibles(s);
    const res = bac(`/usr/bin/chattr ${signe}i ${liste.map((c) => `'${r}${c}'`).join(' ')}`);
    noter(`chattr ${signe}i (${liste.length} cibles) sur ${s}`, res);
    return { res, liste };
  };
  const lsattr = (s) => dans(s, `lsattr -d /etc/spark /etc/spark/notes /run/spark 2>&1; lsattr /etc/spark /etc/spark/notes /run/spark 2>&1`).sortie;

  const creer = async (s, rootless) => {
    const cree = api('POST', '/v1/sparks', { name: s, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25,
      memory_bytes: 1024 * 1024 ** 2, storage_bytes: 6 * 1024 ** 3, network_bps: 100_000_000 });
    if (!cree.id) throw new Error(`création refusée : ${JSON.stringify(cree).slice(0, 300)}`);
    api('POST', `/v1/sparks/${s}/apply`);
    api('POST', `/v1/sparks/${s}/start`);
    await jusqua(`${s} tourne`, () => api('GET', `/v1/sparks/${s}`).state === 'running' && dans(s, 'true').code === 0, { delai: 600, pas: 5 });
    const amorce = api('POST', `/v1/sparks/${s}/bootstrap`, rootless ? { rootless: true } : {});
    dire(`amorçage ${s} : mode ${amorce.mode}, changed ${amorce.changed} ; `
      + JSON.stringify((amorce.items ?? []).filter((i) => ['docker', 'rootless'].includes(i.key))).slice(0, 1500));
    const v = api('PUT', `/v1/sparks/${s}/env/MESURE_VAR`, { value: 'valeur-a', secret: false });
    const w = api('PUT', `/v1/sparks/${s}/env/MESURE_SECRET`, { value: 'secret-a', secret: true });
    dire(`variables posées par l'API : ${JSON.stringify(v).slice(0, 160)} | ${JSON.stringify(w).slice(0, 160)}`);
    api('PUT', `/v1/sparks/${s}/notes/readme`, { body: 'Cellule de mesure du verrou.', revision: 0 });
    api('GET', `/v1/sparks/${s}/briefing`);
    // Diagnostic : ce que le relevé retient, et ce que la cellule porte vraiment.
    const releve = api('GET', `/v1/sparks/${s}/bootstrap`);
    const item = (releve.items ?? []).find((i) => i.key === 'docker');
    dire(`relevé ${s} : docker ${JSON.stringify(item ?? releve).slice(0, 500)}`);
    modes[s] = item?.mode ?? null;
    noter(`droits ${s} après amorçage et dépôt`, dans(s, 'ls -lan /etc/spark /run/spark; id spark-docker 2>&1'));
    if (rootless) {
      noter(`démon rootless ${s}`, dans(s, `U=$(id -u spark-docker); ls -la /run/user/$U/ 2>&1 | head; `
        + `runuser -u spark-docker -- env XDG_RUNTIME_DIR=/run/user/$U DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$U/bus `
        + `systemctl --user is-active docker 2>&1; getent passwd spark-docker`));
    }
  };

  /** Les gestes d'un agent qui écrit dans la projection ; chacun DOIT échouer. */
  const ECRITURES = [
    ['ajout (>>) à /etc/spark/env', `printf 'X=1\\n' >> /etc/spark/env`],
    ['écrasement (>) de /etc/spark/env', `printf 'X=1\\n' > /etc/spark/env`],
    ['sed -i sur /etc/spark/env', `sed -i 's/valeur/autre/' /etc/spark/env`],
    ['rm de /etc/spark/env', `rm -f /etc/spark/env`],
    ['mv de /etc/spark/env', `mv /etc/spark/env /etc/spark/env.bak`],
    ['mv du dossier /etc/spark', `mv /etc/spark /etc/spark.old`],
    ['création dans /etc/spark', `touch /etc/spark/nouveau`],
    ['chattr -i par root de la cellule', `chattr -i /etc/spark/env`],
    ['ajout (>>) à /run/spark/secrets', `printf 'X=1\\n' >> /run/spark/secrets`],
    ['mv du dossier /run/spark', `mv /run/spark /run/spark.old`],
    ['écriture de BRIEFING.md', `printf 'x' >> /etc/spark/BRIEFING.md`],
    ['écriture de la note README.md', `printf 'x' >> /etc/spark/notes/README.md`],
  ];

  const COMPOSE = `services:
  lit:
    image: alpine:latest
    env_file: [/etc/spark/env, /run/spark/secrets]
    volumes: ["/run/spark/secrets:/s:ro", "/etc/spark:/e"]
    command: ["sleep", "3600"]
`;

  const mesurer = async (s, rootless) => {
    const docker = rootless ? (cmd, d) => enDocker(s, cmd, d) : (cmd, d) => dans(s, cmd, d);
    const qui = rootless ? 'spark-docker (rootless)' : 'root (enraciné)';
    noter(`${s} : contenu de /etc/spark`, dans(s, 'ls -la /etc/spark /etc/spark/notes /run/spark'));

    // --- V6 : comment Incus écrit (inode remplacé ou réécrit sur place) ---------------------
    const i0 = dans(s, 'stat -c %i /etc/spark/env').sortie;
    api('PUT', `/v1/sparks/${s}/env/MESURE_VAR`, { value: 'valeur-b', secret: false });
    const i1 = dans(s, 'stat -c %i /etc/spark/env').sortie;
    dire(`V6 ${s} : inode de /etc/spark/env avant ${i0}, après une écriture du produit ${i1}`);
    verdict(`V6 ${s} : une écriture d'Incus garde l'inode (réécriture sur place)`, i0 === i1, `${i0} → ${i1}`);

    // --- la pile démarre AVANT le verrou, pour voir aussi ce qu'un conteneur vivant lit ensuite --
    dans(s, `mkdir -p /opt/mesure && chown -R ${rootless ? 'spark-docker' : 'root'} /opt/mesure`);
    dans(s, `cat > /opt/mesure/compose.yaml <<'EOF'\n${COMPOSE}EOF\nchmod 0644 /opt/mesure/compose.yaml`);
    const up0 = docker('cd /opt/mesure && docker compose up -d 2>&1 | tail -3', 900);
    noter(`compose up avant verrou (${qui})`, up0);

    // Le relevé ne dit pas `rootless` (démon inactif) : sparkd n'a donc rien ouvert au groupe. On
    // pose À LA MAIN les droits du §55.6, pour mesurer le verrou face au compte et non le démon.
    const simule = rootless && modes[s] !== 'rootless';
    if (simule) {
      dire(`ÉCART HORS PÉRIMÈTRE ${s} : le relevé dit ${modes[s]} après un amorçage rootless rendu 200 ; droits du §55.6 posés à la main`);
      noter('ouverture §55.6 à la main', dans(s, `G=$(id -g spark-docker); chgrp $G /etc/spark /etc/spark/notes /run/spark /etc/spark/* /etc/spark/notes/* /run/spark/*; `
        + `chmod 0750 /etc/spark /etc/spark/notes /run/spark; for f in /etc/spark/* /etc/spark/notes/* /run/spark/*; do [ -f "$f" ] || continue; `
        + `case "$f" in *.\\?) chmod 0660 "$f";; *) chmod 0640 "$f";; esac; done; ls -la /etc/spark /run/spark`));
    }

    // --- V1, V2, V3 : le verrou se pose depuis la Forge, dans le bac à sable de sparkd ---------
    const { res, liste } = verrouiller(s, '+');
    const attrs = lsattr(s);
    dire(`lsattr ${s} : ${attrs.replace(/\n/g, ' | ').slice(0, 900)}`);
    verdict(`V1 ${s} : chattr +i depuis la Forge, dans le bac à sable de sparkd, réussit (ZFS et tmpfs)`, res.code === 0, res.sortie.slice(0, 200));
    const marque = (chemin) => new RegExp(`^\\S*i\\S*\\s+${chemin.replace(/[.?*]/g, '\\$&')}$`, 'm').test(attrs);
    verdict(`V2 ${s} : /etc/spark/env (ZFS) porte l'attribut`, marque('/etc/spark/env'), '');
    verdict(`V2 ${s} : /run/spark/secrets (tmpfs) porte l'attribut`, marque('/run/spark/secrets'), '');
    verdict(`V2 ${s} : aucun .? n'est verrouillé`, !/^\S*i\S*\s+\S+\.\?$/m.test(attrs), liste.join(' '));

    // --- V3 : root de la cellule ne peut ni écrire, ni déplacer, ni lever ------------------------
    for (const [titre, cmd] of ECRITURES) {
      const r = dans(s, cmd);
      verdict(`V3 ${s} : refusé à root — ${titre}`, r.code !== 0, r.sortie.slice(0, 160));
    }
    const lu = dans(s, 'cat /etc/spark/env');
    verdict(`V3 ${s} : root lit toujours /etc/spark/env`, lu.code === 0 && /MESURE_VAR="?valeur-b/.test(lu.sortie), lu.sortie.slice(0, 160));
    const propose = dans(s, `printf 'MESURE_PROPOSEE=1\\n' >> '/etc/spark/env.?' && tail -1 '/etc/spark/env.?'`);
    verdict(`V3 ${s} : root écrit toujours /etc/spark/env.?`, propose.code === 0 && /MESURE_PROPOSEE=1/.test(propose.sortie), propose.sortie.slice(0, 160));
    const proposeS = dans(s, `printf 'MESURE_S=\\n' >> '/run/spark/secrets.?'`);
    verdict(`V3 ${s} : root écrit toujours /run/spark/secrets.?`, proposeS.code === 0, proposeS.sortie.slice(0, 160));
    const proposeN = dans(s, `printf 'texte proposé' > '/etc/spark/notes/README.md.?'`);
    verdict(`V3 ${s} : root écrit toujours /etc/spark/notes/README.md.?`, proposeN.code === 0, proposeN.sortie.slice(0, 160));
    if (rootless) {
      const rl = enDocker(s, `printf 'X=1\\n' >> '/etc/spark/env.?' && echo ok`);
      verdict(`V3 ${s} : spark-docker écrit toujours /etc/spark/env.?`, rl.code === 0 && /ok/.test(rl.sortie), rl.sortie.slice(0, 160));
      const lit = enDocker(s, `cat /etc/spark/env /run/spark/secrets`);
      verdict(`V3 ${s} : spark-docker lit toujours les deux fichiers verrouillés`, lit.code === 0 && /MESURE_VAR=/.test(lit.sortie) && /MESURE_SECRET=/.test(lit.sortie), lit.sortie.slice(0, 200));
      const ecrit = enDocker(s, `printf 'X=1\\n' >> /etc/spark/env`);
      verdict(`V3 ${s} : spark-docker ne peut pas écrire /etc/spark/env`, ecrit.code !== 0, ecrit.sortie.slice(0, 160));
      const cfg = enDocker(s, `cd /opt/mesure && docker compose config 2>&1 | grep -E "MESURE_(VAR|SECRET)"`);
      verdict(`V5 ${s} : sous verrou, le client compose de spark-docker lit les deux env_file (compose config, sans démon)`,
        /MESURE_VAR: valeur-b/.test(cfg.sortie) && /MESURE_SECRET: secret-a/.test(cfg.sortie), cfg.sortie.slice(0, 200));
    }

    if (simule) dire(`V4/V5 ${s} : conteneurs NON mesurés — le démon rootless est inactif (écart hors périmètre ci-dessus)`);
    else {
    // --- V4 : un conteneur Docker de la cellule, même --privileged, ne lève rien ----------------
    const parMontage = docker(`cd /opt/mesure && docker run --rm -v /etc/spark:/e alpine:latest sh -c "echo X=1 >> /e/env"`, 600);
    verdict(`V4 ${s} : un conteneur (${qui}) ne peut pas écrire /etc/spark/env monté`, parMontage.code !== 0, parMontage.sortie.slice(-200));
    const privilegie = docker(`cd /opt/mesure && docker run --rm --privileged -v /etc/spark:/e busybox:latest chattr -i /e/env`, 600);
    // busybox `chattr` rend 0 même refusé (MESURÉ) : le verdict lit son message ET l'attribut après.
    const toujours = /^\S*i\S*\s+\/etc\/spark\/env$/m.test(lsattr(s));
    verdict(`V4 ${s} : un conteneur --privileged (${qui}) ne peut pas lever l'attribut`,
      /Operation not permitted/.test(privilegie.sortie) && toujours, `${privilegie.sortie.slice(-160)} ; attribut toujours là : ${toujours}`);

    // --- V5 : la pile lit toujours ---------------------------------------------------------------
    const recree = docker('cd /opt/mesure && docker compose up -d --force-recreate 2>&1 | tail -3', 900);
    noter(`compose up --force-recreate SOUS verrou (${qui})`, recree);
    const vu = docker(`cd /opt/mesure && docker compose exec -T lit sh -c 'echo "var=$MESURE_VAR sec=$MESURE_SECRET"; cat /s; echo; cat /e/env'`);
    verdict(`V5 ${s} : sous verrou, compose (${qui}) crée le conteneur et lui donne les deux env_file`,
      recree.code === 0 && /var=valeur-b sec=secret-a/.test(vu.sortie), vu.sortie.slice(0, 300));
    verdict(`V5 ${s} : le conteneur lit les deux fichiers montés`, /MESURE_SECRET="?secret-a/.test(vu.sortie) && /MESURE_VAR="?valeur-b/.test(vu.sortie), '');
    const ecritMonte = docker(`cd /opt/mesure && docker compose exec -T lit sh -c 'echo X=1 >> /e/env'`);
    verdict(`V5 ${s} : le conteneur ne peut pas écrire le fichier monté (sans :ro)`, ecritMonte.code !== 0, ecritMonte.sortie.slice(0, 160));
    }

    // --- V7 : le produit, lui, est refusé tant qu'il ne lève pas l'attribut ----------------------
    const refus = api('PUT', `/v1/sparks/${s}/env/MESURE_VAR`, { value: 'valeur-c', secret: false });
    const apresRefus = dans(s, 'grep MESURE_VAR /etc/spark/env').sortie;
    dire(`V7 ${s} : PUT sous verrou → ${JSON.stringify(refus).slice(0, 400)} ; fichier : ${apresRefus}`);
    verdict(`V7 ${s} : l'écriture d'Incus échoue sur un fichier verrouillé (sparkd DOIT lever puis reposer)`, /valeur-b/.test(apresRefus), apresRefus);
    const noteRefus = api('PUT', `/v1/sparks/${s}/notes/readme`, { body: 'Seconde rédaction.', revision: 1 });
    dire(`V7 ${s} : note sous verrou → ${JSON.stringify(noteRefus).slice(0, 300)}`);

    // --- V8 : lever, écrire, reposer — la séquence que sparkd suivra ----------------------------
    verrouiller(s, '-');
    const ok = api('PUT', `/v1/sparks/${s}/env/MESURE_VAR`, { value: 'valeur-d', secret: false });
    const i2 = dans(s, 'stat -c %i /etc/spark/env').sortie;
    verrouiller(s, '+');
    const apres = dans(s, 'grep MESURE_VAR /etc/spark/env').sortie;
    verdict(`V8 ${s} : lever → écrire → reposer pose la nouvelle valeur`, /valeur-d/.test(apres), `${JSON.stringify(ok).slice(0, 120)} ; ${apres}`);
    verdict(`V8 ${s} : l'inode ne change pas, le verrou se repose sur le même fichier`, i2 === i1, `${i1} → ${i2}`);
    if (!simule) {
      const vivant = docker(`cd /opt/mesure && docker compose exec -T lit sh -c 'grep MESURE_VAR /e/env'`);
      verdict(`V8 ${s} : un conteneur vivant qui monte /etc/spark voit la nouvelle valeur`, /valeur-d/.test(vivant.sortie), vivant.sortie.slice(0, 160));
    }
    const encore = dans(s, `printf 'X=1\\n' >> /etc/spark/env`);
    verdict(`V8 ${s} : reposé, le verrou refuse de nouveau root`, encore.code !== 0, encore.sortie.slice(0, 160));

    // --- V9 : la limite — un montage par-dessus, geste délibéré ----------------------------------
    const pardessus = dans(s, `printf 'MESURE_VAR=detournee\\n' > /root/faux && mount --bind /root/faux /etc/spark/env && grep MESURE_VAR /etc/spark/env; umount /etc/spark/env`);
    dire(`V9 ${s} : montage par-dessus → code ${pardessus.code} : ${pardessus.sortie.slice(0, 200)}`);
    verdict(`V9 ${s} (limite consignée, non un refus attendu) : root peut-il monter un fichier par-dessus ?`, true,
      /detournee/.test(pardessus.sortie) ? 'OUI — le verrou ne couvre pas un contournement délibéré' : 'non');

    docker('cd /opt/mesure && docker compose down -t 1 2>&1 | tail -1', 300);
  };

  /** V10 : le cycle de vie avec des fichiers verrouillés. */
  const cycle = async (s) => {
    const inst = api('POST', `/v1/sparks/${s}/snapshots`, { name: 'verrou' });
    dire(`V10 ${s} instantané : ${JSON.stringify(inst).slice(0, 200)}`);
    const stop = api('POST', `/v1/sparks/${s}/stop`);
    await jusqua(`${s} arrêté`, () => api('GET', `/v1/sparks/${s}`).state === 'stopped', { delai: 300, pas: 3 });
    dire(`V10 ${s} arrêt : ${JSON.stringify(stop).slice(0, 200)}`);
    const horsMarche = sh(`sudo lsattr /var/lib/incus/storage-pools/spark/containers/${s}/rootfs/etc/spark/env; `
      + `sudo zfs get -H -o value mounted spark/containers/${s}`);
    dire(`V10 ${s} : arrêté, depuis la Forge → ${horsMarche.sortie.slice(0, 300)}`);
    const pousse = api('PUT', `/v1/sparks/${s}/env/MESURE_VAR`, { value: 'valeur-arret', secret: false });
    dire(`V10 ${s} : PUT sur Spark ARRÊTÉ et verrouillé → ${JSON.stringify(pousse).slice(0, 300)}`);
    const start = api('POST', `/v1/sparks/${s}/start`);
    await jusqua(`${s} redémarré`, () => { const e = api('GET', `/v1/sparks/${s}`).state; return e === 'running' || e === 'error'; }, { delai: 300, pas: 3 });
    const etat = api('GET', `/v1/sparks/${s}`);
    dire(`V10 ${s} : démarrage → ${JSON.stringify(start).slice(0, 300)} ; état ${etat.state}`);
    const attrs = lsattr(s);
    dire(`V10 ${s} : lsattr après redémarrage : ${attrs.replace(/\n/g, ' | ').slice(0, 900)}`);
    verdict(`V10 ${s} : le verrou de /etc/spark/env survit à l'arrêt (ZFS)`, /^\S*i\S*\s+\/etc\/spark\/env$/m.test(attrs), '');
    verdict(`V10 ${s} : le démarrage aboutit malgré le verrou`, etat.state === 'running', etat.state);
    await jusqua(`${s} : /run/spark/secrets reposé après le démarrage`, () => dans(s, 'test -f /run/spark/secrets').code === 0, { delai: 120, pas: 3 }).catch(() => null);
    const secrets = dans(s, 'grep -c MESURE_SECRET /run/spark/secrets; lsattr -d /run/spark; lsattr /run/spark/secrets; grep MESURE_VAR /etc/spark/env');
    dire(`V10 ${s} : après redémarrage (secrets reposés ? verrou du tmpfs ? env livré sous verrou ?) : ${secrets.sortie.replace(/\n/g, ' | ')}`);
    const restaure = api('POST', `/v1/sparks/${s}/snapshots/verrou/restore`);
    dire(`V10 ${s} : restauration sous verrou → ${JSON.stringify(restaure).slice(0, 400)}`);
    await jusqua(`${s} stable après restauration`, () => ['running', 'stopped', 'error'].includes(api('GET', `/v1/sparks/${s}`).state), { delai: 300, pas: 3 });
    dire(`V10 ${s} : état après restauration ${api('GET', `/v1/sparks/${s}`).state} ; env : ${dans(s, 'grep MESURE_VAR /etc/spark/env').sortie}`);
    const suppr = api('POST', `/v1/sparks/${s}/delete`);
    await jusqua(`${s} supprimé`, () => !sh(`sudo incus list -c n -f csv`).sortie.split('\n').includes(s), { delai: 300, pas: 3 }).catch(() => null);
    const reste = sh(`sudo incus list -c n -f csv`).sortie.split('\n').includes(s);
    verdict(`V10 ${s} : supprimer la cellule aboutit avec des fichiers verrouillés`, !reste, `${JSON.stringify(suppr).slice(0, 200)}`);
  };

  noter('noyau de la Forge', sh('uname -r'));
  noter('Incus', sh('sudo incus version'));
  noter('pilote du pool', sh(`sudo incus storage show spark | grep -E '^driver|source'`));
  noter('ZFS', sh('zfs version | head -1'));
  noter('chattr', sh('command -v chattr lsattr'));
  api('POST', '/v1/images/verify');

  try {
    await creer(ENRACINE, false);
    await mesurer(ENRACINE, false);
    await creer(ROOTLESS, true);
    await mesurer(ROOTLESS, true);
    await cycle(ENRACINE);
  } finally {
    for (const s of [ENRACINE, ROOTLESS]) {
      if (sh(`sudo incus list -c n -f csv`).sortie.split('\n').includes(s)) {
        try { verrouiller(s, '-'); } catch { /* cellule arrêtée : la suppression le dira */ }
        api('POST', `/v1/sparks/${s}/stop`);
        api('POST', `/v1/sparks/${s}/delete`);
      }
    }
  }
}
