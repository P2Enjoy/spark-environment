# Rapport d'incohérences

Ce fichier n'existe que tant qu'une incohérence relevée n'est pas résolue ; il
est supprimé du dépôt quand il devient vide (CLAUDE.md §5).

## 2026-11-29 · Adopter un zpool qui PORTE des données : l'assistant le promet, Incus le refuse

**Constaté** sur la machine virtuelle du banc, en jouant l'assistant « Installer cette Forge »
(SPK-68) contre une machine nue (`make forge-vm ARGS="--nue --epreuve spk68-adoption"`) : un zpool
`spark` en miroir sur les deux disques, avec un dataset `spark/donnees` qui porte un fichier, puis
exporté — ce que laisse une réinstallation de l'OS. Le diagnostic le reconnaît, le plan annonce
« adopter le zpool « spark » déjà présent, après l'avoir importé — aucune donnée n'est touchée »,
l'engagement s'ouvre sans confirmation destructive, et l'exécution **s'arrête sur un échec** à la
phase « Adopter le pool ZFS » : `incus a refusé l'opération — Error: Provided ZFS pool (or dataset)
isn't empty, run "sudo zfs list -r spark" to see existing entries`.

**Cause** : `forge_install.phase_storage` (branche `adopt`) et `deploy/cloud-init/spark-amorce.sh`
déclarent le pool par `incus storage create <pool> zfs source=<zpool>`. Incus exige que la source
soit **vide**, et un zpool qui a servi à une Forge ne l'est pas (`containers/`, `images/`, `custom/`…).
**Mesuré aussi, dans la même machine** : le même geste sur un zpool **vide**, exporté, **aboutit** —
Forge prête, même identifiant de zpool, pool déclaré à Incus, préflight vert
(`make forge-vm ARGS="--nue --epreuve spk68-adoption-vide"`). Le défaut ne touche donc que le cas
que la branche `adopt` vise : un zpool **avec** données.

**Comportement inchangé.** L'échec est sûr : rien n'est effacé, l'erreur est nommée, la tentative
est « arrêtée sur un échec » et le zpool est resté importé et intact. Ce que l'assistant **promet**
(« aucune donnée n'est touchée », « adopter ») n'est en revanche pas tenu : la branche n'avait été
prouvée que par des tests sur des doublons (SPK-68, « prouvé que par les tests »).

**Pourquoi je ne corrige pas seul.** Le remède change ce que le produit fait d'un zpool existant, et
deux voies s'excluent :

1. **`incus admin recover`** — la voie qu'Incus documente pour retrouver un pool et ses instances
   après une réinstallation ; elle garde les données ET rattache les instances à Incus. Elle est
   interactive (un questionnaire sur l'entrée standard), et elle ne rend pas la ligne du registre de
   `sparkd` : les Sparks existent chez Incus, pas dans le registre — une réconciliation d'une autre
   ampleur (§50, §14).
2. **Déclarer le pool sur un dataset enfant vide** (`source=<zpool>/incus`) — non destructif, simple,
   mais **n'adopte rien** : les anciennes données restent là, inutilisées. Ce serait renommer la
   branche en « utiliser la place libre d'un zpool existant ».

**Mesuré le 2026-12-02 sur Incus 7.7 réel** (`mesure-adoption-zpool`, une réinstallation fidèle : Incus et `sparkd` arrêtés, l'ancienne base d'Incus mise de côté, **redémarrage de la machine** — sans lui la cellule survit à `incusd` et retient l'interface du pont —, le zpool `spark` réimporté avec ses datasets, Incus sur une base vierge) :

| Geste | Réponse d'Incus | Résultat |
|---|---|---|
| **M1** `incus storage create spark zfs source=spark` (ce que fait le produit) | `Provided ZFS pool (or dataset) isn't empty, run "sudo zfs list -r spark"` | refusé — **confirmé sur un zpool structuré par Incus**, pas seulement sur un dataset de test |
| **M2** `incus storage create neuf zfs source=spark/neuf` (dataset enfant vide) | `Storage pool neuf created` | accepté, les datasets d'avant intacts, **la cellule n'est pas revenue** : cela n'adopte rien |
| **M3** `incus admin recover` (réponses données sur l'entrée standard : pool `spark`, pilote `zfs`, source `spark`, aucun autre pool, on scanne, on récupère) | `Container "ancien" on pool "spark" in project "default" (includes 0 snapshots)` … `Starting recovery...` | **réussi** : `incus list` montre la cellule (arrêtée), le pool `spark` est **déclaré** (`zfs`, `CREATED`), la cellule démarre, son fichier témoin est **intact** |

**Ce que M3 demande, et que les mesures ont établi** : (a) **le réseau que la cellule référence doit exister AVANT** — sinon `recover` répond « You are currently missing: Network "sparkbr0" in project "default" » et boucle sur « hit ENTER » —, donc dans l'assistant le socle réseau (bridge) doit précéder la déclaration du pool quand on adopte un zpool structuré ; (b) la récupération se pilote **sans terminal** (l'entrée standard suffit) ; (c) **le registre de `sparkd` n'en est pas rétabli** : la cellule revient chez Incus, la ligne `spark` n'existe pas — c'est la sauvegarde externe (SPK-166) ou une adoption de cellule orpheline, deux sujets séparés, **non mesurés ici** ; (d) non mesurés : une cellule avec instantanés, un zpool importable mais non importé (« exporté »), les profils et les projets autres que `default`.

**Recommandation, sur ces faits** : la voie 1 (`incus admin recover`) est viable et **non destructive** — c'est la seule qui rende les cellules ; la voie 2 n'adopte rien. Si vous la retenez : le socle réseau avant le pool dans l'ordre des phases, un test sur un zpool structuré (et plus seulement vide) dans le diagnostic, et le registre dit à l'écran comme restant à reconstruire.

**Arbitrage demandé** : laquelle des deux — ou le retrait de la branche `adopt`, auquel cas un zpool
qui porte des données serait refusé avec un message nommé plutôt que planifié puis échoué (le
diagnostic sait déjà le voir : `zpool list`, `zfs list`). Le plan ne devrait en tout cas pas offrir
une adoption que l'exécution ne peut pas tenir.

**Preuve** : l'épreuve `spk68-adoption` rougit à la phase « Adopter le pool ZFS » ; elle reste
**rouge** tant que l'arbitrage n'a pas eu lieu (une épreuve de banc, pas la campagne).
