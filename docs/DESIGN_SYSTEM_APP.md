# Design System Extension : Spark Environment

Référence complémentaire à `docs/DESIGN_SYSTEM.md`, qui reste la référence
commune et globale. **Ce fichier est le jumeau local `DESIGN_SYSTEM_APP.md` : toute
référence, terminologie, architecture, mesure, preuve ou exception propre à Spark
Environment doit vivre ici et ne doit pas contaminer `DESIGN_SYSTEM.md`.**

Inversement, une règle devenue réellement transversale ne doit pas être dupliquée
ici : elle remonte dans `DESIGN_SYSTEM.md` sous une forme abstraite et réutilisable,
tandis que son exemple, sa preuve et sa décision propres à Spark Environment restent
ici.

## 1. Architecture spécifique

La console est une application **locale**, servie sur `127.0.0.1` par la Forge
console (`docs/DAT.md` §22). Elle administre un ou plusieurs serveurs à travers
des tunnels SSH.

Conséquence sur la navigation : le **serveur courant** est un contexte global,
pas une page. Il est choisi une fois et conditionne tout ce qui est affiché
ensuite. Une console qui laisserait oublier quel serveur on regarde ferait
prendre des décisions sur la mauvaise machine.

L'état du tunnel accompagne donc en permanence ce sélecteur : `connecting`,
`ready`, `broken`.

### Les degrés, appliqués à la console

`docs/DESIGN_SYSTEM.md` §5.4 donne la forme par défaut de chaque degré — une
orientation, pas une loi. Voici ce qu'ils désignent ici :

| Degré | Contenu de la console | Forme |
|---|---|---|
| 1 | **Sparks**, **Forge** | barre latérale, sélecteur de serveur et état du tunnel en tête |
| 2 | sous *Sparks* : *Tous*, un onglet par projet, *Projets* (SPK-DS-33) · sous *Forge* : *Pools*, *Images*, … | onglets |
| 3 | la fenêtre d'un Spark, ouverte depuis la liste : *Infos*, *Routes*, *Sortie*, *Clés*, *Instantanés*, *Journal*, *Docker*, *Terminal* | onglets de la fenêtre, sections à l'intérieur |
| — | modifier une section, ou lui insérer un élément | modale limitée à cette section |

La fenêtre d'un Spark porte donc **ses propres onglets**, sous ceux du second
degré. C'est le cas prévu par le §5.4 : deux rangées d'onglets pour deux sujets
distincts — ce que l'on regarde dans la console, puis quelle facette du Spark
ouvert. Ce qui serait fautif, ce sont deux rangées côte à côte pour le même sujet.

Les facettes reprennent les **panneaux** existants du détail (`docs/DAT.md` §26).
Ce ne sont toujours pas des écrans — une route publique n'existe pas sans son
Spark — mais les onglets de sa fenêtre, et non plus des blocs empilés dans une
page qui s'allonge.

L'onglet *Images* du second degré est la surface du catalogue d'images
(`docs/DAT.md` §33) : le catalogue décrit la Forge, pas un Spark.

Le sélecteur de serveur reste **au-dessus** du premier degré : il ne désigne pas
une destination mais le contexte de toutes les destinations.

**Ce tableau décrit l'écran, et non une cible** : `docs/BACKLOG.md#SPK-33` l'a
livré le 2026-08-19. La barre latérale, les onglets du second degré, les facettes
d'un Spark et la modale limitée à une section existent tous. Le §34 du
[DAT](DAT.md) en donne le détail, et le §26.2 la surface de saisie.

Ce qui prime sur le tableau, et qui ne se négocie pas à la livraison : ce qui
s'affiche et ce qui se saisit ne partagent pas la même surface, chaque surface a
un seul sujet, et une action sensible se confirme (`DESIGN_SYSTEM.md` §5.4,
§6.23).

Les exemples de navigation retirés du socle global restent donc explicitement ici :
`Sparks` → `Tous` → fenêtre du Spark → `Infos`, `Routes`, `Clés`,
`Instantanés`, `Journal`, `Docker`, `Terminal`. Une modale ouverte depuis la section
`Routes` ne modifie que les routes ; le même principe vaut pour chaque autre section.

## 2. Terminologie métier

| Terme | Sens, tel qu'affiché |
|---|---|
| Spark | cellule d'exécution contingentée, hébergeant une pile Docker Compose |
| Réservation | droit d'ordonnancement CPU **sous contention**, jamais un plafond |
| Burst | consommation au-delà de la réservation — normale, pas un dépassement |
| Plafond | seule limite réellement appliquée par le noyau |
| Instantané | retour arrière de la cellule entière, **pas** une sauvegarde |

## 3. Tokens calculés

`docs/DESIGN_SYSTEM.md` §14.1 exige que la conformité soit **calculée**, pas
déclarée. Mesures faites le 2026-08-19 :

| Token | `-soft` | plein sur soft | `-on-soft` retenu | on-soft sur soft |
|---|---|---|---|---|
| `brand` | `#e5e9f1` | **7,42** ✓ | `#23468c` | 7,42 |
| `success` | `#e5f1e7` | 3,71 ✗ | `#1f7b2d` | **4,60** ✓ |
| `accent` | `#faf9e9` | 1,53 ✗ | `#7a7429` | **4,54** ✓ |
| `danger` | `#fde8e8` | 3,19 ✗ | `#c63535` | **4,51** ✓ |

Autres couples vérifiés : `ink` sur surface 19,44 · `text-2` sur surface 7,56 ·
`text-3` sur surface 4,83 · `text-2` sur `hover` 6,87 · blanc sur `brand` 9,03.
Tous ≥ 4,5:1.

Les trois `*-on-soft` calculés confirment le constat du §14.1 : la couleur pleine
de `success`, `accent` et `danger` ne passe **pas** sur sa propre déclinaison
douce.

## 4. Règles de visualisation particulières

### SPK-DS-01 · L'état d'un Spark

Huit états (`docs/SCHEMA.md` §4). Correspondance unique, définie à un seul
endroit (`DESIGN_SYSTEM.md` §12.5) :

| État | Token | Nature |
|---|---|---|
| `running` | `success` | stable |
| `stopped` | `neutral` | stable |
| `pending` | `accent` | stable |
| `error` | `danger` | stable |
| `creating`, `starting`, `stopping`, `deleting` | `brand` | **transitoire** |

Un état transitoire porte en outre une indication de mouvement, distincte de la
couleur : le produit refuse par ailleurs toute commande dans ces états
(`docs/DAT.md` §14.1), et l'interface doit le faire comprendre sans que
l'utilisateur ait à essayer.

### SPK-DS-02 · Le burst n'est pas un dépassement

Mesuré : un Spark réservant `0,5 CPU` en consomme `1,996` sur une Forge au repos
(`docs/DAT.md` §20.3 bis). Une jauge affichant « 1,99 / 0,5 » en rouge
signalerait une violation là où il n'y a qu'un usage optimal.

Donc :

- la part **jusqu'à** la réservation utilise `brand` ;
- la part **au-delà** utilise `accent`, et se nomme « burst » ;
- `danger` n'est employé que si `over_limit` est vrai, ce qui n'arrive qu'en
  mode `capped`.

### SPK-DS-03 · Nommer l'absence de mesure

`docs/DESIGN_SYSTEM.md` §14.6 interdit de confondre zéro, calcul en cours et
mesure impossible. Le runtime rend déjà `null` plutôt que `0` quand il ne sait
pas (`docs/DAT.md` §20.1). L'interface suit :

| Situation | Texte |
|---|---|
| Spark arrêté | « Arrêté — aucune mesure d'exécution » |
| premier relevé | « Mesure en cours » |
| Spark en erreur | « Indisponible » |
| valeur réelle nulle | `0` |

Un blanc n'est jamais employé pour l'une de ces situations.
### SPK-DS-04 · Le terminal n'est ni une section ni une modale

Un terminal ne se range dans aucune des deux formes du §6.27 : il n'a pas de point
d'engagement, donc ce n'est pas une modale ; il n'affiche pas des paires
terme/valeur, donc ce n'est pas une section.

C'est une **surface d'interaction continue**, et elle est traitée comme une
destination : un onglet de la fenêtre du Spark, avec sa propre adresse.

Règles propres :

- l'état protégé du Spark (`docs/DAT.md` §35) et le chemin employé — SSH ou
  dépannage (§37.3) — restent affichés **pendant toute la session**, pas seulement
  à l'ouverture ;
- quitter l'onglet **ne termine plus** la session (SPK-75, `docs/DAT.md`
  §37.4.2 révisé) : elle survit à la navigation et au rechargement, et le
  widget du SPK-DS-16 la montre en permanence. L'écran ne promet donc plus
  une fin qui n'a pas lieu ; il dit où retrouver la session ;
- le terminal ne porte aucun bouton d'action Docker : les gestes appartiennent à
  l'onglet *Docker*, où ils sont nommés et confirmés (§6.23). Un bouton posé à
  côté d'un shell laisserait croire que les deux font la même chose de deux
  façons ;
- le mode lecteur d'écran est activable et son réglage persiste.

SPK-70 précise la surface sans en faire une exception à la navigation : la grille
xterm reçoit le focus et la frappe directement — ni champ miroir, ni bouton
« envoyer ». Elle garde la sélection, le copier-coller et les touches de contrôle
du terminal. Son mode lecteur d'écran expose la restitution textuelle interprétée
sans jamais montrer les séquences brutes.

Le registre des sessions n'occupe plus une colonne : il est devenu le widget
flottant du **SPK-DS-16**, décrit là-bas.

### SPK-DS-16 · L'inventaire est un widget flottant, jamais une colonne

@spec docs/BACKLOG.md#SPK-75 · docs/DAT.md §37.4.8

**Mesuré le 2026-09-02.** Le registre occupait une colonne permanente d'environ
355 px entre la navigation et le contenu. Elle portait une carte et beaucoup de
vide, et elle rétrécissait la grille du terminal — l'écran même qu'elle
accompagne. Un repère permanent ne doit pas coûter en largeur ce qu'il apporte en
mémoire.

**Forme.** Un widget **flottant, ancré en bas à droite**, au-dessus du contenu,
présent sur **toutes** les routes. Replié, c'est une pastille qui porte le nombre
de sessions vivantes. Dépliée, une liste bornée en hauteur qui défile dans son
propre conteneur, jamais la page. Il ne prend aucune largeur au contenu, à aucune
taille d'écran ; en vue étroite il reste la même pastille et sa liste s'ouvre
au-dessus du contenu.

**Contenu.** L'inventaire de la Forge courante, pas seulement les shells :
tous les Sparks en permanence, et les conteneurs d'un Spark **quand on le
déplie** (§37.4.8 — un Spark qu'on ne regarde pas n'est jamais interrogé). Une
entrée qui porte une session vivante le montre et y ramène ; une entrée sans
session en ouvre une.

**Token.** `--shadow-flottant` (`0 6px 24px rgb(0 0 0 / .16)`) : l'ombre de
carte du §4.3 ne détache pas une surface qui **recouvre** le contenu, et un
panneau qui paraît dans le flux alors qu'il le surplombe se lit mal.

**Règles.**

- l'état replié/déplié **survit au changement de page** : un repère qui se
  referme à chaque navigation cesse d'être un repère ;
- le widget ne masque jamais une action du contenu : la page réserve en bas la
  hauteur de la pastille repliée, qui est toujours là. **Déplié**, le panneau
  recouvre volontairement le contenu — c'est une surface qu'on vient d'ouvrir,
  et la pastille la referme ;
- il reste atteignable au clavier, et le repli rend le focus à la pastille ;
- il ne montre **aucun octet** de session (§37.5) : type, cible, chemin,
  ouverture, dernière activité. Rien d'autre ;
- « Fermer » demande confirmation et nomme la session visée — inchangé.

### SPK-DS-44 · Mémoire et Disque en anneau, et le total d'une Forge

Date : 2026-11-18 · `docs/DAT.md` §68 · `docs/DESIGN_SYSTEM.md` §1.5, §6.14, §9.4, §14.6.

La colonne CPU est une **barre** (SPK-DS-02) ; Mémoire et Disque sont des **anneaux**.
La différence de forme dit la différence de nature : le CPU a un burst, la mémoire est
un plafond strict, le disque un quota. L'anneau est un composant du produit, pas du
socle.

- Anneau SVG de **24 px** (l'échelle d'espacement), piste `--color-border`, remplissage
  `--color-brand`, **`--color-danger` à partir de 90 %** (`SEUIL_ALERTE_RESSOURCE`).
  Contraire de SPK-DS-02 sans le contredire : le CPU peut dépasser sa réservation sans
  défaut, la mémoire et le disque non — l'approche de la limite est un vrai signal.
- Il **accompagne** les chiffres, il ne les remplace pas ; il est `aria-hidden`, et la
  cellule porte, en `sr-only`, « 41 % de la limite » (pourcentage **tronqué**, pour ne
  jamais contredire l'alerte).
- Au-delà du seuil : chiffres en gras et texte `sr-only` « proche de la limite » — la
  couleur ne porte pas seule (§1.5).
- Alignement : l'anneau tient le bord **gauche** de la cellule et les chiffres le bord
  droit, pour que la colonne s'aligne d'une ligne à l'autre (une cellule alignée à
  droite faisait suivre l'anneau à la largeur du texte — observé en capture).
- Absence : pas d'anneau quand l'usage ou la limite manque ; la cellule garde son
  comportement du §14.6.
- **Bloc « Total de la Forge »** *(révisé deux fois le 2026-11-18 : d'un pied de tableau à un
  bloc séparé, puis d'une liste de valeurs à un **graphique**)* : une carte **au-dessus** du
  tableau, seulement dans l'onglet « Tous », sous un `h2`. **Le graphique est l'objet, pas une
  copie de l'écran Forge** : un **anneau** par ressource (Processeur, Mémoire, Disque), trois
  colonnes, empilées sous 1024 px. L'anneau est la capacité : l'**alloué** en arc `--color-text-3`, l'**utilisé** en arc
  `--color-brand` **par-dessus**, le **disponible** étant le reste de la piste
  (`--color-border`) ; la capacité est écrite au centre, nommée. La **légende** sous
  l'anneau donne, une fois, pastille + nom + valeur de chaque part : sans elle la couleur
  porterait seule l'information (§1.5). Alloué au-delà de 90 % de la capacité : l'arc
  et la pastille d'alloué en `--color-danger`, la ligne « Alloué » en gras, texte `sr-only`. Dimension : 128 px de côté, trait de 16 px — dimensions du composant, hors
  échelle d'espacement (même principe que les 288 px d'une colonne de board, design system
  §6.2). Pastille « surengagé ×N » comme l'écran Forge. Capacité absente : pas d'anneau, l'utilisé
  en chiffres et l'absence nommée. Pas de liste terme / valeur en plus de la légende.
- Responsive : l'anneau ne se masque jamais ; le tableau défile dans son conteneur
  (§8.1), le pied avec lui.

### SPK-DS-49 · Le domaine d'une route est un lien externe, et il le dit

Date : 2026-11-18 · `docs/DAT.md` §72 · `docs/DESIGN_SYSTEM.md` §1.5, §9.1, §9.2, §9.6, §10.

Le domaine d'une route, dans la section *Routes* d'un Spark, est un `a` qui s'ouvre dans un
**nouvel onglet** : `target="_blank"`, `rel="noopener noreferrer"`. Un lien qui quitte la page
**le dit**, sans que la couleur porte seule l'information (§1.5) :

- le domaine reste en police technique, couleur `--color-brand`, souligné au survol et au
  focus — comme `lien-spark` ;
- une **icône « lien externe »** (Lucide, trait 2 px, 14 px, `aria-hidden`) le suit ;
- un texte `sr-only` « (s'ouvre dans un nouvel onglet) » le complète ;
- sa cible interactive atteint `--size-target` (§4.4) par le rembourrage de la ligne, pas par
  un agrandissement de l'icône ;
- `:focus-visible` : anneau 2 px `--color-brand` (§9.5).

Un joker (`*.monapi.fr`) ou un nom qui n'est pas un nom d'hôte valide **reste du texte** : un
lien vers rien est une commande morte (§1.4).

### SPK-DS-50 · Le SLA des instantanés : une section, une modale, et une suppression qui se montre avant

Date : 2026-11-18 · `docs/DAT.md` §74 · `docs/DESIGN_SYSTEM.md` §1.3, §1.5, §6.9, §6.22, §6.23,
§6.27, §9.7, §14.6.

**La section.** Dans la facette Instantanés, **au-dessus** de la liste : un sujet de plus, donc
une carte de plus (§5.4), sous un `h2` « SLA des instantanés ». Elle porte, en paires terme /
valeur (§6.4) :

- l'**état** — pastille « Actif » (`success`) ou « Suspendu » (`neutral`) : une politique en
  pause n'est pas en panne ;
- la **fréquence**, en clair (« tous les jours à 02:00 UTC ») ; la chaîne crontab en police
  technique juste dessous ;
- la **prochaine prise**, en UTC puis dans le fuseau du navigateur, jamais l'un sans l'autre ;
- la **dernière prise** et son résultat : « OK », ou « Échec » en `danger-soft` avec la raison du
  serveur, tel quel (§1.3) ; un rattrapage se dit ;
- la **rétention** (« 14 jours · 20 instantanés au plus ») et ce que le SLA tient aujourd'hui :
  nombre et taille cumulée.

Sans politique : l'absence est **nommée** (« Aucun SLA : aucun instantané n'est pris
automatiquement »), avec la seule commande qui a un objet, **Programmer** (§6.13, §1.4).
Commandes d'une politique : **Modifier**, **Suspendre** / **Reprendre** (réparatrice, sans
confirmation, §6.24), **Retirer** (confirmation dans le flux, qui dit que les instantanés pris
**restent**).

**La modale** (§6.27), nommée comme la section :

- un `select` **« Fréquence courante »** dont la dernière option est « Personnalisée » ; choisir
  une fréquence **écrit la chaîne** dans le champ voisin, et modifier la chaîne à la main
  repositionne le menu sur la fréquence qui lui correspond, ou sur « Personnalisée » ;
- le champ de la **chaîne crontab**, en `technique`, avec sous lui, annoncé en `aria-live="polite"`,
  la **phrase lisible** et les **trois prochaines prises** (UTC) ; une chaîne invalide porte son
  erreur sous le champ, `role="alert"`, avec la raison du serveur (§6.9) ;
- **deux champs numériques**, « Conserver pendant … jours » et « Conserver au plus … instantanés ».
  Des saisies et non des curseurs : les bornes sont larges et la granularité est entière
  (§6.9 bis). Au moins un des deux, dit en aide ; si les deux, le premier atteint supprime ;
- une case **« Actif »**.

**La suppression se montre avant** (§6.23, CLAUDE.md §9) : tant que la modale est ouverte, l'aperçu
du serveur s'affiche, et quand l'enregistrement **supprimerait des instantanés existants**, un
bloc de confirmation **dans le flux** (§6.22) les **nomme** et dit « Cette suppression est
définitive ». Le bouton d'engagement prend alors la variante **destructive** et dit
« Enregistrer et supprimer N instantané(s) » ; sans suppression il reste primaire et dit
« Enregistrer ». Un refus du serveur s'affiche **dans la modale** et n'efface rien de la saisie.

**Dans la liste.** Chaque instantané d'origine SLA porte un badge « SLA » (`brand`, texte `*-on-soft`) :
la provenance se **lit**, elle ne se déduit pas d'un nom. Les instantanés manuels ne changent pas.

**Accessibilité.** Tout est au clavier ; le focus entre dans le menu à l'ouverture et revient à la
commande d'origine ; une prise, un échec ou une suppression qui change l'écran est annoncé
(`role="status"` / `role="alert"`). Aucune information ne repose sur la couleur seule (§1.5).

### SPK-DS-51 · La facette « Santé » : un état qui se lit en texte, et un échec qui ne crie pas

Date : 2026-11-18 · `docs/DAT.md` §75 · `docs/DESIGN_SYSTEM.md` §1.3, §1.5, §6.9, §6.13, §6.23, §6.27,
§9.7, §14.6.

**La liste.** Une sonde par ligne d'une liste administrable (§6.19), pas un tableau : ses attributs
qualifient la sonde sans former des colonnes comparables. Chaque ligne porte :

- le **nom** et le **type** (« HTTPS » ou « Script ») ;
- l'**état**, en pastille **et en texte** (§1.5), accordé avec « sonde » : « Saine » (`success`), « Instable »
  (`accent` : un retard, pas une panne), « En panne » (`danger`), « Arrêtée » (`neutral` : un Spark
  arrêté n'est pas malade), « Jamais relevée » (`neutral`, §14.6) ; une sonde suspendue le dit en texte ;
- pour une sonde instable, les **échecs sur la fenêtre** (« 3 échecs sur 20 ») ; pour une sonde en panne,
  « N échecs consécutifs · seuil S » — le compteur continue au-delà du seuil, on n'écrit donc jamais
  « 13 sur 1 » ;
- le **dernier relevé**, sa **latence**, et **depuis quand** l'état dure ;
- le **motif court** de la dernière erreur, tel que le serveur le donne ;
- une **frise** des derniers relevés : une suite de repères, **ronds pleins pour un succès, croix pour
  un échec** — la forme porte ce que la couleur dit déjà (§1.5), et la frise a un équivalent textuel
  (« 18 réussis sur les 20 derniers »).

**Une chaîne crontab ne se coupe jamais** (classe `.cadence`, `white-space: nowrap`) : sur deux lignes,
elle ne se lit plus. Un commentaire CSS ne doit contenir aucune chaîne crontab — sa séquence « étoile-barre »
le fermerait et annulerait la règle suivante (vu le 2026-11-18). La **proposition** de `health.?` est un
tableau relu ligne par ligne, avec une colonne « Vérification » (pastille « Valide » / « Refusée » et la
raison du serveur) ; « Ajouter » y reste présent mais inactif tant qu'une ligne retenue est refusée.

**Ce que la facette ne fait pas.** Aucune alerte sonore, aucun clignotement, aucune bannière rouge plein
cadre : la panne se lit, elle ne crie pas. Les alertes partent par le canal hors bande, pas par l'écran.

**L'absence nommée.** Sans sonde : « Aucune sonde : rien ne surveille ce Spark », avec la seule commande
qui a un objet, **Ajouter une sonde** (§6.13, §1.4). Sans canal d'alerte configuré, la facette le dit
**une fois**, sous le titre : « Aucun canal d'alerte n'est configuré : une panne ne se verra qu'ici », avec
le renvoi vers l'onglet Alertes de la Forge (§47.6).

**La modale** (§6.27), nommée comme la facette :

- **« Type »** : HTTPS ou Script ;
- **HTTPS** : un **`select` des routes du Spark** — jamais un champ libre : une adresse qui ne peut pas
  être autre chose qu'une route du Spark ne se saisit pas, elle se choisit (§1.4) — un **chemin**, le
  **statut attendu** ; un joker n'apparaît pas dans la liste ;
- **Script** : la **commande**, en `technique`, et le **code de sortie attendu** ; une ligne d'aide dit
  **sous quel compte** elle s'exécutera (« s'exécute dans la cellule, sous `root` / sous le compte de la
  pile »), jamais en le laissant à choisir ;
- **Cadence** : le **même couple menu + chaîne crontab** que le SLA (SPK-DS-50), avec la phrase lisible et
  les trois prochains relevés ; l'écart minimal (5 minutes) est dit dans l'aide ;
- **Seuil d'échecs** : un champ numérique, avec l'aide « nombre d'échecs consécutifs avant l'alerte » ;
- **« Tester »** : exécute la définition **une fois, sans rien enregistrer**, et affiche le résultat dans la
  modale (`role="status"`) — succès, ou échec avec son motif. Un test n'est pas un relevé : il ne touche
  ni l'état ni l'alerte, et la modale le dit.

**Les propositions** (`health.?`) : la bannière des autres facettes (SPK-DS-27) ; une ligne `script` se
montre **avec sa commande exacte** et le compte qui l'exécutera, jamais résumée.

**Retirer** une sonde demande une confirmation dans le flux (§6.22) qui dit que son historique disparaît.
**Suspendre** et **reprendre** sont réparateurs, sans confirmation (§6.24).

**Accessibilité.** Tout est au clavier ; un changement d'état affiché est annoncé en `role="status"` ;
l'état n'est jamais porté par la couleur seule.

### SPK-DS-52 · Deux canaux d'alerte : une carte par canal, un refus qui reste chez lui

Date : 2026-11-18 · `docs/DAT.md` §47.3.2, §47.3.2 bis, §47.6 · `docs/DESIGN_SYSTEM.md` §6.11, §6.13, §14.6.

**Une carte et un formulaire par canal.** L'onglet Alertes porte une carte d'introduction, puis **Webhook**,
puis **Courriel (SMTP)**. Chaque carte a **son état** (les mêmes quatre états, dits pour *ce* canal : « Le
canal courriel veille… »), **ses compteurs** (envoyées, en échec, abandonnées), **son formulaire**, **son
refus** et **son message de succès**. Un refus du courriel ne s'affiche jamais dans le formulaire du webhook :
deux témoins indépendants, rien de partagé à l'écran non plus.

**« Aucun canal » ne se dit que si aucun des deux n'est posé.** Un canal absent dit seulement « Ce canal n'est
pas configuré. » : l'afficher en alerte quand l'autre veille ferait croire que rien n'est surveillé.

**Le secret ne s'affiche jamais, et on le dit.** Le mot de passe du compte reste vide ; l'aide dit qu'un mot de
passe est enregistré et que laisser le champ vide le conserve (`placeholder="inchangé"`). Après un refus, la
saisie reste — serveur, port, mode, compte, adresses, case — **sauf les deux mots de passe**.

**Ce que l'écran affirme sans option pour l'infirmer** : « le certificat du serveur est toujours vérifié » et
« un mot de passe ne part jamais en clair ». Pas de case pour s'en dispenser (DAT §47.3.2 points 2 et 3).
Comme pour le webhook, **aucun bouton n'envoie de message d'épreuve** (§47.3.0 bis).

**Le détail par canal sur l'écran de la Forge.** Dès que **deux** canaux veillent, le bloc « Alerte hors bande »
liste une ligne par canal — `Webhook — veille · envoyées N · en échec M`, `Courriel (SMTP) — des alertes ne
sont pas parties · … · dernier motif : …` (classe `.detail-canaux`) — et l'agrégat préfixe le motif de son
canal. Un agrégat qui dirait « tout est parti » quand l'un des deux est muet mentirait (§14.6).

### SPK-DS-53 · Désigner l'image par défaut : un bouton par ligne vérifiée, empilé avec « Retirer »

Date : 2026-11-18 · `docs/DAT.md` §69 · `docs/DESIGN_SYSTEM.md` §1.3, §1.4, §6.24, §9.9, §14.9.

**La ligne par défaut porte la pastille « Par défaut »** (neutre, en texte : la couleur ne porte pas seule),
et **aucun bouton** pour le redevenir. **Toute autre ligne `verified`** porte **« Définir par défaut »**, nommé
pour le lecteur d'écran (« Définir Alpine 3.21 comme image par défaut »). **Les lignes `missing` et `unknown`
n'ont pas ce bouton** : ce n'est pas une commande morte (§1.4), c'est un geste dont l'objet n'existe pas — la
création ne les propose pas. « Retirer » reste sur toutes les lignes : le serveur refuse pour l'entrée par défaut
et **dit la sortie**.

**L'état et sa commande occupent le même emplacement : sous le nom de l'image.** La pastille sur la ligne par
défaut, le bouton sur toute autre ligne `verified`. Le bouton n'est **pas** dans la colonne des actions : à côté
de « Retirer » il élargissait le tableau jusqu'à rogner « Retirer » à 1280 et 1440 px — vu en capture, deux
dispositions essayées (côte à côte, puis empilés dans la cellule) avant de retenir celle-ci.

**Après le geste, l'écran montre l'état relu** (§1.3) : une phrase `role="status"` au-dessus du tableau —
« « images:almalinux/9 » est désormais l'image proposée par défaut à la création. » — qui **reçoit le focus**,
le bouton ayant disparu de la ligne. Un refus s'affiche mot pour mot, en alerte, au même endroit. Déjà par
défaut : « était déjà l'image proposée par défaut » — le serveur a répondu `changed: false`, rien n'a été écrit.

**La création suit.** L'écran de création **ne fige aucune image** : sa valeur initiale est vide, et l'image
présélectionnée vient de l'entrée par défaut du catalogue — une saisie déjà faite, encore proposée, est conservée.

### SPK-DS-05 · Deux origines de mesure ne partagent pas une jauge

Les mesures d'un Spark viennent du runtime et se comparent à ses quotas
(`docs/DAT.md` §20). Celles des conteneurs viennent de Docker, à l'intérieur de la
cellule, et se comparent à ce que la cellule voit d'elle-même (§37.6).

Elles ne sont jamais empilées dans le même graphique ni additionnées. Chaque
mesure est affichée avec **ce à quoi elle se rapporte**, écrit à côté d'elle. Même
principe que SPK-DS-02 : un chiffre sans son référentiel est un chiffre faux.


### SPK-DS-06 · Deux témoins de l'intégrité, jamais résumés en un

L'écran *Journal* de la Forge porte **deux** verdicts, et ils ne disent pas la
même chose : la **chaîne**, telle que le serveur la voit, et la **comparaison**
avec ce que la console avait vu (`docs/DAT.md` §36.1, §36.8.4).

Ils ne se combinent jamais en un seul indicateur. Le cas qui décide de la règle
est celui de la **troncature** : la chaîne restante est parfaitement valide et
s'affiche « intacte », alors que des entrées ont disparu de la fin. Un indicateur
unique dirait alors « tout va bien », et il aurait tort précisément là où le
dispositif entier a été construit pour ne pas se tromper.

Conséquences visuelles, non négociables :

- les deux verdicts occupent **deux lignes de définition distinctes**, avec leurs
  intitulés propres — jamais un badge de synthèse ;
- un verdict d'ancre en alerte — `shrunk`, `diverged` — est rendu dans la même
  enveloppe annoncée qu'une rupture de chaîne : `role="alert"`
  (`DESIGN_SYSTEM.md` §9.7). Deux signaux de même gravité dont un seul est
  annoncé, c'est celui qu'on tait qui sera manqué ;
- la différence de nature passe par la **structure** — un panneau bordé face à
  une ligne simple — et pas seulement par la couleur du badge
  (`DESIGN_SYSTEM.md` §14.8, §1.5) ;
- les trois verdicts sains — `first`, `extends`, `unchanged` — ne portent **pas**
  de région d'alerte : une alerte permanente n'alerte plus de rien ;
- l'écart est **chiffré** — combien la console avait retenu, combien le serveur
  annonce — et non simplement affirmé.

Preuve : `e2e/captures/44-journal-ancre-alerte.png` et
`e2e/captures/45-journal-ancre-mobile.png`, observées.

### SPK-DS-07 · Les quotas se règlent au curseur, les ports se saisissent

`DESIGN_SYSTEM.md` §6.9 bis donne la préférence et ses trois conditions. Voici où
elles tombent dans la console.

**Les quotas de l'écran de création** — réservation CPU, plafond CPU, cœurs,
mémoire, disque, débit — se règlent au curseur dès que la capacité de la Forge
est connue.

La borne haute d'un curseur de quota est la **capacité totale de la Forge**, et
jamais ce qui reste libre. Ce n'est pas un détail d'implémentation :

- borner sur le **disponible** ferait décider l'écran à la place de `sparkd`, ce
  que le `docs/DAT.md` §25.1 interdit — le disponible est une photographie qui se
  périme, et dans le sens favorable ;
- cela rendrait le **refus d'admission inatteignable depuis le parcours
  canonique** : on ne pourrait plus demander ce que la Forge ne peut pas donner,
  donc plus l'éprouver par l'écran ;
- la **capacité**, elle, ne bouge pas entre l'ouverture de l'écran et la
  soumission. C'est le raisonnement de la liste d'images du §33.5 : une contrainte
  stable se pose dans le contrôle, une contrainte périmable appartient au serveur.

Le panneau *Capacité restante* le dit en toutes lettres. Un curseur qui va
jusqu'à 76 Gio à côté d'un panneau annonçant 64 Gio libres se lirait autrement
comme une contradiction.

Une valeur de capacité ou de quota ambiguë est toujours qualifiée par son référentiel.
Lorsque l’interface exprime un facteur, elle affiche par exemple `8,0 CPU (facteur ×2)`
et non `8,0 CPU` seul. Les exemples CPU, Mio, Gio et ports restent documentés ici
parce qu’ils appartiennent au domaine de Spark Environment ; le socle global ne
conserve que la règle abstraite.

Lorsque la capacité n'a pas pu être relevée, les quotas se rendent en **saisie
numérique** : sans bornes, pas de curseur (§6.9 bis, condition 1).

**Le pas de chaque quota, et pourquoi la mémoire ne se règle pas au gibioctet.**

| Quota | Pas | Motif |
|---|---|---|
| réservation et plafond CPU | **0,25 CPU** | décision du responsable, 2026-09-02 |
| cœurs | 1 | un cœur physique ne se coupe pas |
| **mémoire** | **256 Mio** | décision du responsable, 2026-08-20 |
| disque | 1 Gio | le quota compte l'écrit après compression, au gibioctet |
| débit | 10 Mbit/s | la comptabilité du lien ne descend pas plus bas |

**0,25 CPU est la plus petite part que le produit partage**, et c'est une
décision de produit, non une limite de la machine. `sparkd` sait poser plus fin :
à l'échelle ×1000 du `docs/DAT.md` §7.2 bis, le plancher d'une réservation vaut
`11 − priorité` pour mille du pool partagé, soit environ 0,024 CPU sur un pool de
4 CPU à la priorité par défaut. Le pas de 0,05 CPU offrait donc quatre crans
intermédiaires entre deux parts vendables, dont aucun ne correspond à une part
que quiconque demande, et il posait la borne basse du curseur sur 0,05 CPU. Le
pas de 0,25 CPU place chaque cran sur une part réelle — 0,25, 0,50, 0,75, 1 CPU —
et fait tomber le curseur d'un pool de 4 CPU de 80 crans à 16.

Le plafond suit la même grille que la réservation : deux quotas de la même unité
sur le même écran ne peuvent pas avancer par crans différents (§6.9 bis).

Les parts que le seed emploie — 0,25 et 0,50 CPU — restent sur un cran, donc
atteignables au curseur. Une réservation déjà posée hors de cette grille se rend
en **saisie**, par la règle générale : l'écran n'arrondit jamais en silence ce
qu'il s'apprête à envoyer.

Le gibioctet était trop grossier pour la mémoire, et la mesure le dit : le seed
pose des Sparks à **512 Mio**, valeur qu'un pas de 1 Gio rend inatteignable. Sur
la pile de validation, dont le pool mémoire est de 5,4 Gio une fois les réserves
déduites, un curseur au gibioctet n'offrait que **cinq crans** — le contrôle avait
la forme d'un réglage fin et la granularité d'un menu à cinq entrées.

Deux conséquences, toutes deux assumées :

- la mémoire s'affiche avec un format **exact** (§6.9 bis) et non avec l'arrondi
  des mesures : « 512 Mio », « 1,25 Gio », « 76 Gio ». `formatBytes` rendrait
  « 1,3 Gio » pour 1,25 et « 10 Gio » pour 10,25 — trois crans sur quatre y
  seraient invisibles ;
- un pool mémoire dépassant **100,25 Gio** compte plus de 400 crans à ce pas, et
  la mémoire y **retombe en saisie** par la condition 2. La Forge de validation
  déclare 94 Gio de RAM et son pool reste bien en deçà une fois l'ARC et
  `SPARKD_MEMORY_RESERVE` déduits, donc le curseur y survit ; sur une machine plus
  grosse il cédera, et c'est la règle qui fonctionne.

**Le disque de la Forge de validation illustre la condition 3, et il vaut d'être
écrit** : ses deux disques de 6 To en RAID1 donnent un pool de plus de 5 000 Gio.
Au pas de 1 Gio le curseur compterait plus de cinq mille crans ; le pas de 20 Gio
qui les ramènerait sous 400 rendrait le quota courant de 10 Gio **inatteignable**.
Le disque s'y saisit donc, pendant que la mémoire et le débit restent des
curseurs. La règle fonctionne — ce n'est pas une exception qu'on lui concède.

**Les ports ne sont jamais des curseurs** : route publique, port cible, port de
`sparkd`, port local d'un tunnel. C'est le contre-exemple du §6.9 bis.

### SPK-DS-08 · Trois blocs d'issue, et le rouge n'en est qu'un

**Date** : 2026-08-20 · introduit par SPK-45.

La console rendait déjà deux blocs d'issue, et leur partage est une règle :

- `.refus` — **rouge**. Le serveur a refusé. C'est le seul cas rouge.
- `.avertissement` — **accent**. Un risque est annoncé, ou un fait est signalé
  qui n'est ni un refus ni un succès.

Un troisième manquait, et son absence se voyait : un geste **abouti** n'avait que
le jaune de l'avertissement pour se dire. « Le conteneur est arrêté » s'affichait
dans la couleur qui sert à prévenir d'un danger.

- `.succes` — **vert**. Le geste demandé a eu lieu, constaté et non supposé.

**Ce que cette troisième couleur interdit**, et c'est son intérêt : elle rend
visible qu'un état intermédiaire n'est PAS un succès. Un conteneur déjà arrêté,
un conteneur disparu, un geste qui n'est pas parti prennent l'accent — pas le
vert. Sans ce troisième bloc, on aurait été tenté de tout verdir dès que la
requête aboutissait, ce qui aurait fait lire « c'est fait » sur un geste qui n'a
rien fait.

Le vert ne s'écrit jamais sur ce que l'écran **suppose** : il s'écrit sur ce que
la Forge a rendu (`DESIGN_SYSTEM.md` §14.9).

**Complété le 2026-09-14, sur un cas qui a fait dévier la règle.** Le troisième
état du canal d'alerte (SPK-62) — configuré, mais dont le gabarit nomme un champ
qui n'existe pas — a été écrit avec une classe `erreur`, pour le peindre en
danger « parce qu'il demande un geste ». Cette classe n'existait dans aucune
feuille de style : le bloc s'affichait **sans aucun fond**, et c'est le §12.3 qui
l'a relevé.

La leçon n'est pas la classe manquante, c'est ce qui l'a fait écrire : **un
défaut grave n'est pas un refus.** Le rouge répond à un geste que le serveur a
refusé ; un défaut que le produit **constate** — un canal muet, une route qu'une
cellule ne peut pas servir, une configuration qui n'enverra rien — est un fait
signalé, donc l'accent, quelle que soit sa gravité. La gravité se dit par le
**texte**, par `role="alert"` et par la place du bloc, jamais en empruntant la
couleur d'un refus (`DESIGN_SYSTEM.md` §1.5).

Il n'y a donc toujours que **trois** blocs d'issue, et aucun quatrième n'est à
inventer.

### SPK-DS-09 · Une confirmation sensible n'a pas la couleur d'une confirmation destructive

**Date** : 2026-08-20 · introduit par SPK-45.

`.confirmation` est **rouge** depuis son origine. Cela convenait tant que la
console n'en portait qu'une, celle du dépannage en root — un geste dont l'effet
est grave par nature.

SPK-45 en apporte quatre d'un coup, et l'une seulement est destructive. Peindre
« redémarrer » de la couleur de « tuer » les rendrait indiscernables **au moment
où l'on est pressé**, c'est-à-dire au moment où l'on tue. La couleur cesserait
alors d'être une information et deviendrait un bruit de fond dont on apprend à ne
plus tenir compte.

- `.confirmation` — **rouge** : le geste détruit, sans attendre ni prévenir.
- `.confirmation.confirmation--sensible` — **accent** : le geste interrompt, mais
  laisse une chance de terminer proprement.

Le bouton d'engagement suit la même règle : `bouton--destructif` pour le premier
cas, un bouton ordinaire pour le second. Une confirmation accent avec un bouton
rouge donnerait deux signaux contradictoires dans le même bloc.

### SPK-DS-10 · Un avertissement dont la cause survit au geste vit dans la coquille

**Date** : 2026-08-21 · introduit par SPK-40.

Un message d'après-geste se place selon la DURÉE DE SA CAUSE, pas selon l'écran
d'où le geste est parti.

- **La cause est le geste** — un refus du serveur, une saisie invalide, un
  instantané créé : le message vit DANS l'écran, à côté de ce qui l'a produit.
  C'est le cas ordinaire, et SPK-DS-08 en fixe les trois blocs.
- **La cause survit au geste** — un agent SSH vidé, une clé non configurée, un
  service extérieur muet : le message vit dans la COQUILLE, sous le contexte du
  serveur auquel la cause appartient.

Le motif est mesuré sur le cas qui a introduit cette règle : l'échec de signature
(`docs/DAT.md` §36.10.9). Posé dans l'écran du geste, il disparaissait en
changeant de page — alors que l'agent restait vide et que le geste suivant
repartirait non signé lui aussi. L'exploitant croyait avoir réglé en naviguant ce
qu'il n'avait pas touché.

Deux obligations en découlent, et elles vont ensemble :

- l'avertissement **PERSISTE** tant que la cause persiste, y compris à travers un
  changement d'écran ;
- il **S'EFFACE DE LUI-MÊME** dès que la cause disparaît. Un avertissement qui
  survivrait à sa cause mentirait dans l'autre sens, et l'on désapprendrait à le
  lire — ce qui est pire que ne rien dire.

Il porte `role="status"` et non `role="alert"` : le geste a eu lieu, rien n'est
refusé. Et sa couleur suit le §25.1 — accent, jamais rouge.

### SPK-DS-11 · Le code local périmé est un avertissement de coquille

**Date** : 2026-08-21 · introduit par SPK-65.

Une console démarrée avant la tête du dépôt affiche une version qui n'est plus
celle que le responsable vient de lire. Le symptôme survit à toutes les
destinations : il est donc rendu sous le contexte de serveur, dans la coquille,
avec un badge **accent**, un texte explicite et `role="status"`.

Le message nomme le seul geste qui le corrige — redémarrer la console. L'absence
de dépôt, un dépôt qui a reculé, et une comparaison impossible restent des faits
nommés, jamais « à jour » par défaut.

**Révisé le 2026-09-24 (SPK-117, `docs/DAT.md` §62.4) : le message porte son
bouton.** La règle d'origine refusait tout bouton, parce qu'un processus ne se
relançait pas lui-même. Le lanceur du §62.1 lève cette limite, et le
`DESIGN_SYSTEM.md` §6.8 s'applique alors : un écart corrigeable porte sa sortie
sur place. Ce qui ne change pas : rien ne redémarre **sans** geste.

- **Redémarrer la console** est un bouton ordinaire, compact, sous le texte ; il
  n'existe que lorsque l'avertissement est affiché ;
- une console lancée sans le lanceur ne porte **pas** de bouton désactivé : le
  geste n'y existe pas (§1.4). Le texte dit qu'elle se redémarre à la main ;
- la confirmation vit **dans le bloc** (§6.22), `.confirmation--sensible` —
  accent et bouton ordinaire (SPK-DS-09) : le geste interrompt, il ne détruit
  rien. Elle nomme chaque session de terminal qui sera fermée, par son Spark et,
  le cas échéant, son conteneur ; sans session, elle le dit ;
- un refus de l'hôte s'écrit dans le bloc en `.refus` (SPK-DS-08), avec son
  message, et le bouton reste ;
- pendant le redémarrage, le bloc dit « Redémarrage de la console… » en
  `role="status"` ; il ne s'efface que lorsque le **nouveau** processus répond, et
  la page se recharge alors (§1.3). Sans réponse, il le dit en accent, en
  `role="alert"` — un défaut constaté, pas un refus (SPK-DS-08) ;
- dans la barre latérale étroite, les boutons passent à la ligne plutôt que de
  déborder (`DESIGN_SYSTEM.md` §8.1) ;
- le refus du préflight ne montre que la **tête** de l'erreur — fichier, ligne,
  code, message —, en `.refus__sortie` (SPK-DS-18) : la pile d'appels du
  chargeur ne parle que de Node.

Vu en capture le 2026-09-24 et corrigé : les phrases de la confirmation se
collaient — `.confirmation p { margin: 0 }` l'emportait sur l'espacement des
frères —, le refus déroulait trente lignes de pile, et une console hors dépôt
disait « avant 0 commit ». Preuves observées : `e2e/captures/spk117-confirmation`,
`-confirmation-mobile`, `-refus-code`, `-apres` ; manuel
`m3-console-a-redemarrer`, `m3-console-redemarrer-confirmation`.

### SPK-DS-12 · Installer est un parcours visible, jamais une barre qui promet

**Date** : 2026-08-22 · introduit par SPK-68.

L'installation d'une Forge est une suite de changements sur une machine qui peut
porter des données. Elle ne peut donc pas prendre la forme d'un bouton isolé ni
d'une progression décorative. La destination Forge rend un panneau dédié avec :

- le transport SSH et `sparkd` sur **deux lignes distinctes** ; « SSH établi »
  ne reçoit jamais le vert de « Forge prête » ;
- les phases nommées, dans leur ordre réel, et un statut textuel `à faire`, `en
  cours`, `terminée`, `avertissement`, `échec` ou `interrompue` ;
- quand la Forge doit d'abord recevoir l'exécuteur, une ligne **Paquet
  d'installation** précède ces phases et conserve son propre résultat — amorcé
  ou déjà conforme. La relecture suivante du plan ne l'écrase pas ;
- le relevé utile sous la phase qui l'a produit, sans sortie de terminal brute ni
  secret ;
- un plan avant l'engagement, puis une confirmation séparée pour tout disque ou
  fichier de pool qui sera créé.

Un disque exclu reste visible avec son motif ; le masquer ferait passer son
absence de proposition pour une incapacité de l'outil. La phase finale ne dit
jamais « prête » avant les réponses mesurées de `/healthz` et `/readyz`. Une
déconnexion conserve l'étape interrompue et offre **Reprendre le diagnostic**,
pas « Reprendre » comme si une écriture avait nécessairement continué.

**Un assistant qui relève doit conclure** (ajouté le 2026-09-02). Le panneau
rendait dix versions et zéro verdict : une Forge intégralement installée y
recevait exactement l'écran d'une machine nue. Il porte donc une liste de
**conformité constatée** — un contrôle par ligne, son libellé, et la valeur
mesurée qui le justifie. Trois règles, qui vont ensemble :

- le **vert** de « Forge prête » ne s'écrit que sur les deux codes HTTP mesurés
  de `/healthz` et `/readyz` (`DESIGN_SYSTEM.md` §14.9). La présence du paquet et
  une unité active donnent l'accent, jamais le vert ;
- un contrôle **non lisible** — la commande a été refusée, la valeur n'a pas été
  relevée — reste `à faire` avec son motif à côté. Il n'est pas conforme par
  défaut : un relevé partiel ne doit pas se lire comme un relevé rassurant ;
- quand un invariant est de nouveau constaté conforme, sa phase s'affiche
  `terminée` avant même l'engagement, et l'écran ne propose plus la disposition
  de rechange qui n'a plus de sujet — un pool conservé ne se voit pas offrir un
  pool fichier à côté.

**Un plan que l'hôte refuse ne reste pas à l'écran** (ajouté le 2026-11-29, mesuré sur
une machine nue). L'hôte refait le diagnostic au moment du geste ; quand il ne peut
plus composer le plan parce que la machine n'est plus celle du relevé — un support
devenu occupé, un `sudo` perdu —, l'écran **retire** le plan, sa case et sa frappe,
**refait le relevé** (lecture seule) et redit le refus au-dessus (« Le plan n'est plus
valable : la machine a changé depuis le relevé, qui vient d'être refait »), avec la
cause de l'hôte. Le refus rouge ne cohabite jamais avec le plan qu'il vient de refuser,
son bouton **Exécuter** encore actif et un relevé qui dit le contraire
(`DESIGN_SYSTEM.md` §6.11). Un refus qui ne dit rien de la machine — la frappe à
corriger, une installation déjà en cours, le paquet non publié, une panne de transport —
**laisse** le plan et ce qu'on a saisi.

Le formulaire du plan affiche les valeurs que **la Forge déclare**, pas les
défauts du contrat de déploiement, et le dit. Une valeur reproposée par défaut
sur une machine qui en déclare une autre ferait de l'écran l'auteur d'une
réécriture que personne n'a demandée.

Quand SSH est établi mais que `sparkd` ne répond pas, la carte des ressources ne
devient pas un refus rouge avec une sortie technique et **Réessayer** : aucune
ressource n'est encore lisible, et rejouer la même route ne constitue pas un
remède. Elle rend un état accent **Plan de contrôle sans réponse**, explique que
le transport reste disponible, puis désigne l'assistant présent juste dessous.

### SPK-DS-13 · Mettre à jour conserve l'avant et prouve l'après

**Date** : 2026-08-22 · introduit par SPK-69.

Une mise à jour de `sparkd` interrompt brièvement le plan de contrôle sans
détruire les Sparks. Sa confirmation emploie donc l'accent et un bouton
ordinaire, selon SPK-DS-09. Elle vit dans le bloc *Code déployé* : c'est là que
l'écart est constaté, et déplacer le geste dans une page générique ferait perdre
la build que l'on remplace.

Le bloc ne disparaît pas pendant l'opération. Il conserve la dernière build
connue, puis présente les phases `paquet`, `unités`, `daemon-reload`,
`redémarrage`, `healthz`, `readyz` et `build`. Une phase terminée n'est pas
verte par anticipation : seul l'ensemble des trois preuves distantes donne le
bloc `.succes` de SPK-DS-08. L'échec reste `.refus` et montre séparément l'issue
du retour arrière ; masquer l'ancien commit ferait perdre précisément le point
de reprise utile.

Le bouton de mise à jour n'existe que lorsque l'ascendance rend le sens sûr. Les
autres verdicts ne reçoivent pas un bouton désactivé : ils expliquent pourquoi
aucun geste n'est proposé. Après un succès, **Revenir à la build précédente**
est un geste sensible distinct, confirmé avec les deux empreintes. Il disparaît
dès que le reçu n'est plus cohérent avec la build réellement servie.

**Un retour arrière ANNONCE la date qu'il rétablit** (révisé le 2026-09-02,
SPK-91 · `docs/DAT.md` §40.7). La règle écrite la veille — avertir que le geste
allait casser la Forge — traitait le symptôme : un bouton qui régresse le binaire
et laisse le plan de contrôle arrêté n'est pas un retour arrière. Le geste
restaure désormais **le registre de `sparkd`** avec le code, depuis la sauvegarde
prise juste avant la mise à jour.

Quatre règles, et la première est la seule qui compte pour l'exploitant :

- la confirmation **nomme la date** rétablie, et **énumère ce qui sera perdu** —
  Sparks déclarés, quotas, routes, ports, clés, environnement, journal d'audit.
  Une date sans conséquence ne décide rien, une conséquence sans date non plus ;
- elle **lève la confusion des deux « restaurer »** : ce geste rétablit `sparkd`,
  **pas** les instantanés d'un Spark (`docs/DAT.md` §19), qui appartiennent au
  locataire. Les cellules continuent de tourner, et l'écran le dit ;
- elle annonce que le **journal raccourcira** et que la supervision le signalera.
  L'alerte du SPK-DS-06 sera alors *exacte* : la prévenir évite de la lire comme
  une atteinte au journal ;
- **sans sauvegarde** — une mise à jour conduite par une console antérieure —,
  ce n'est pas le même geste, et on ne le maquille pas : l'écran dit qu'il ne
  rétablira que le code, et la comparaison des versions de schéma reprend son
  rôle d'avertissement (trois états, `DESIGN_SYSTEM.md` §14.6).

La mention paraît **deux fois** : sous le bouton, avant qu'on l'ouvre — c'est là
qu'on cherche comment revenir en arrière —, et en toutes lettres dans la
confirmation. Le geste **reste offert** : le §14.9 interdit de retirer une action
qui existe parce que l'écran croit savoir qu'elle finira mal.

Preuves observées : `e2e/captures/spk91-01-retablit-a-la-date.png`,
`spk91-02-sans-sauvegarde.png` et `spk91-03-mention.png`.

### SPK-DS-14 · Les valeurs dérivées d’une route ou d’une entrée restent lisibles sans paraître éditables

Les champs techniques dérivés d’une **route publique** ou de l’identité d’une entrée
suivent `DESIGN_SYSTEM.md` §6.9 : ils restent focusables et copiables lorsqu’ils
sont en lecture seule, mais leur apparence ne doit pas suggérer une saisie possible.

Le texte d’aide nomme l’origine réelle de la valeur. Exemples propres au produit :

- « Provient de la route publique » ;
- « Le nom identifie l’entrée ».

Ces formulations sont spécifiques à Spark Environment et restent donc dans
`DESIGN_SYSTEM_APP.md`, jamais dans le socle global.

### SPK-DS-15 · Une valeur technique d'un seul jeton se REPLIE, elle ne défile pas

@spec docs/BACKLOG.md#SPK-74 · docs/DAT.md §17.5

Le §8.2 du socle demande qu'un débordement horizontal défile dans son propre
conteneur et soit signalé. C'est la bonne règle pour un fragment `ssh_config` :
il a des lignes, on en lit une, on fait défiler pour la suite.

**Une clé publique SSH n'a pas de lignes.** C'est un seul jeton de plusieurs
centaines de caractères. Dans un conteneur qui défile, on en voit le début et
rien d'autre ; il faut faire défiler pour vérifier qu'on copie la bonne, et la
sélection à la souris devient un geste d'adresse.

**Règle** : une valeur technique constituée d'un jeton unique et long se replie
— `white-space: pre-wrap` et `overflow-wrap: anywhere` — au lieu de défiler.
Elle tient alors sous les yeux, se relit d'un coup d'œil et se sélectionne d'un
geste. Le §8.2 n'a plus rien à signaler puisqu'il n'y a plus de débordement.

Ce qui continue de défiler : ce qui a une structure de lignes, et dont le
repli casserait l'alignement — fragments de configuration, sorties de commande,
tableaux.

**Mesuré le 2026-09-01.** La première version affichait la clé dans le même
conteneur que le fragment `ssh_config`. La capture a montré la clé coupée net au
bord droit, en 1440 px comme en 390 px ; les preuves de composant, elles, étaient
vertes — elles cherchaient la classe dans la chaîne rendue, pas ce qu'elle peint.
C'est le cas du §12.3, et c'est la capture qui l'a trouvé.

### SPK-DS-17 · Un message venu d'un tiers se replie, comme une valeur technique

@spec docs/BACKLOG.md#SPK-47 · docs/DAT.md §38.1.1

Le §38.1.1 impose de rendre le message du fournisseur DNS **tel quel** : c'est
lui, et non un résumé de notre cru, qui distingue une clé expirée d'une
permission manquante. Ce message est souvent un corps JSON d'un seul tenant.

Un texte que NOUS écrivons a des espaces et se coupe tout seul. Un corps rendu
par un tiers n'en a pas la garantie, et le bloc de refus n'est pas plus large
qu'une modale.

**Règle** : tout bloc qui affiche un texte venu d'un tiers — `.refus`,
`.champ__erreur` — porte `overflow-wrap: anywhere`, pour la même raison que
SPK-DS-15 : mieux vaut replier que couper.

**Mesuré le 2026-09-02.** Au format 420 px, le refus `401 … "reason":"expired"`
sortait de la modale : le mot qui portait toute l'information — « expired » —
était précisément celui qu'on ne voyait pas.

### SPK-DS-18 · Une sortie de commande garde ses lignes, et se replie quand même

@spec docs/BACKLOG.md#SPK-76 · docs/DAT.md §42.9.7

Quand une pose d'amorçage échoue, le refus porte les dernières lignes que la
cellule a écrites sur sa sortie d'erreur. C'est généralement `apt` qui parle, et
c'est le seul texte qui dit **pourquoi**.

Ce texte relève des deux règles précédentes à la fois, et elles tirent en sens
inverse : SPK-DS-15 laisse défiler ce qui a une structure de lignes — une sortie
de commande est nommément citée —, tandis que SPK-DS-17 replie ce qui vient d'un
tiers.

**Règle** : les deux sont honorées ensemble. Le bloc conserve ses **retours à la
ligne** (`white-space: pre-wrap`, dans un `<pre>` en `--font-mono`) et replie les
lignes trop longues (`overflow-wrap: anywhere`) au lieu de défiler
horizontalement.

Le motif : ce qui compte dans une sortie d'`apt`, c'est **quelle ligne** porte
l'erreur — l'écraser en un pavé la noierait. Mais ses lignes sont de la prose
longue, pas des colonnes alignées : les replier ne casse aucun alignement, alors
qu'un défilement horizontal dans un bloc de refus étroit cacherait la fin de la
ligne, c'est-à-dire le message.

Un refus d'une seule ligne reste un `<p>` ordinaire : lui donner une chasse fixe
le ferait passer pour une sortie technique alors que c'est une phrase du produit.

### SPK-DS-19 · Un texte fait pour être collé se montre, se copie, et ne se cache pas

@spec docs/BACKLOG.md#SPK-85 · docs/DAT.md §44.9.5

Un écran produit parfois un texte dont la destination n'est **pas** l'écran : on
le copie pour le coller ailleurs — dans une conversation avec un modèle, dans un
ticket, dans un terminal.

`DESIGN_SYSTEM.md` §6.27 tranche la surface : « l'**affichage** d'une information
— si elle mérite d'être lue, elle mérite une section de la fenêtre ». Donc une
**section**, jamais une modale : il n'y a rien à saisir, donc aucun point
d'engagement à isoler, et le voile plus le piège de focus se paieraient pour
rien.

**Règles, et chacune répond à un défaut précis :**

- le texte est **visible et sélectionnable**, replié dans un `<details>` fermé par
  défaut. Fermé, parce qu'un pavé de cinquante lignes noierait la section qui le
  porte ; ouvrable, parce qu'on doit pouvoir vérifier ce qu'on colle **avant** de
  le coller — surtout quand la destination est un tiers ;
- il garde ses **lignes** et **replie** les longues, comme SPK-DS-18 : c'est du
  Markdown, sa structure de lignes porte le sens, et un défilement horizontal
  cacherait la fin de celles qui comptent ;
- « Copié » ne s'écrit qu'**après** l'accord du presse-papier
  (`DESIGN_SYSTEM.md` §1.3), et un refus renvoie **explicitement** à la sélection
  manuelle du bloc. `navigator.clipboard` n'existe pas hors contexte sûr et peut
  être refusée : sans ce repli nommé, le bouton serait une impasse le jour où il
  échoue ;
- la section **dit ce que le texte contient et ce qu'il ne contient pas** avant
  qu'on le copie. Un texte destiné à sortir du produit doit annoncer qu'aucun
  secret n'y figure, sans quoi c'est à l'utilisateur de le vérifier ligne à ligne ;
- l'état non relevé se **nomme** (§14.6) : « pas encore composé », « aucun relevé
  d'amorçage » et « le dossier n'a pas pu être lu » sont trois textes distincts,
  jamais un bloc vide.

### SPK-DS-22 · Le redémarrage de la Forge : un refus qui ne se clique pas

@spec docs/BACKLOG.md#SPK-87 · docs/DAT.md §51.1

Le panneau de redémarrage rend **deux** situations, et leur différence est le
sujet :

- **ce qui s'avertit** — des Sparks vont s'arrêter, un redémarrage n'est pas
  nécessaire. Bloc `.avertissement` (accent, SPK-DS-08). On engage quand même :
  c'est une conséquence, pas un empêchement ;
- **ce qui se refuse** — le noyau qui démarrera n'a pas de module ZFS. Bloc
  `.refus`, et **le bouton d'engagement n'est pas rendu du tout**.

**Règle** : ce second cas ne prend jamais la forme d'un avertissement. Un
avertissement se clique — c'est précisément sa fonction —, et celui-ci coûterait
le pool de stockage, donc tous les Sparks du locataire. Une conséquence qu'on
accepte et une condition qui manque ne se rendent pas de la même façon.

C'est le pendant du §9.9 : ailleurs, une action indisponible reste **présente et
désactivée** pour que sa raison se lise. Ici elle est **absente**, parce que
l'état n'est pas « indisponible pour l'instant » mais « ne doit pas avoir lieu ».
Le refus, lui, reste affiché et nomme le noyau en cause.

### SPK-DS-20 · La courbe : ce qu'elle trace, et ce qu'elle refuse de relier

@spec docs/BACKLOG.md#SPK-93 · docs/DAT.md §52.3, §52.4, §52.6, §52.8

Première surface graphique du produit. Elle est en **SVG écrit à la main**, sans
bibliothèque : quatre courbes ne justifient pas une dépendance (`DESIGN_SYSTEM.md`
§12.4, CLAUDE.md §19), et une bibliothèque de graphiques apporterait avec elle
ses propres couleurs, ses propres info-bulles et sa propre idée de l'absence de
donnée — c'est-à-dire trois décisions que ce document a déjà prises.

**Un trou reste un trou.** Un point sans mesure interrompt le tracé. La courbe ne
relie jamais les deux points qui l'encadrent : une droite entre eux affirmerait
une continuité que rien n'a mesurée, et c'est le §14.6 appliqué à une forme
graphique. Une série entièrement vide ne rend pas un graphique plat à zéro : elle
rend l'état vide du §6.13, avec son texte.

**Deux trous, deux textes**, et c'est la règle qui distingue cette surface d'un
graphe ordinaire (`docs/DAT.md` §52.4) :

| Ce que la série porte | Texte |
|---|---|
| un relevé, Spark non démarré | « Arrêté — aucune mesure d'exécution » |
| aucun relevé sur la période | « Aucun relevé sur cette période » |
| historien désactivé sur la Forge | « Supervision désactivée sur cette Forge » |

Le troisième n'est pas une panne (`DESIGN_SYSTEM.md` §14.5) : c'est une
configuration, et l'écran la nomme sans peindre en rouge.

**Couleurs.** Une ressource, un token, le même partout — écran de Forge et
facette d'un Spark :

| Courbe | Token |
|---|---|
| CPU | `brand` |
| mémoire | `success` |
| réseau | `accent` |
| disque | `neutral` foncé |

La **ligne de référence** — quota, plafond ou capacité de pool (`docs/DAT.md`
§52.8) — est tracée en tirets, dans le neutre de texte secondaire, et **nommée
dans la légende** avec sa valeur. Une courbe sans son référentiel est un chiffre
faux (SPK-DS-05), et un trait sans légende n'est pas un référentiel.

**La référence ne partage l'échelle que tant qu'elle ne l'écrase pas.**
MESURÉ le 2026-09-07 sur la pile de développement : un Spark consommant
`2 Mbit/s` sous un plafond de `100 Mbit/s`, et `489 Mio` sous un quota de
`10 Gio`. Mis à l'échelle de leur référence, **deux des quatre graphiques
devenaient un trait posé au sol** — la courbe ne montrait plus rien de ce qu'on
était venu y voir, sur un écran par ailleurs impeccable.

Au-delà d'un rapport de **4** entre la référence et la plus haute mesure,
l'échelle suit donc la **donnée**. La référence reste alors **nommée dans la
légende, avec sa valeur**, suivie de « hors du cadre ». On perd le trait, jamais
l'information — et l'écran dit lequel des deux manque, plutôt que de laisser
croire à une courbe plate.

Le SPK-DS-02 tient sur une courbe comme sur une jauge : la part au-delà de la
réservation est du **burst**, elle se distingue par un aplat `accent` sous la
courbe et jamais par du rouge. `danger` n'apparaît que lorsque `over_limit` est
vrai, ce qui n'existe qu'en mode `capped`.

**La courbe porte son échelle**, et deux étiquettes suffisent : le **sommet** et
le **zéro**, séparés par un trait médian sans chiffre.

SIGNALÉ le 2026-09-08 par le responsable, sur une Forge réelle : une courbe
montrait des pics francs, et chaque lecture affichait `0,00 CPU`. Sans
graduation, rien ne permettait de trancher entre « la mesure est nulle » et
« l'écriture l'a écrasée » — c'était la seconde (`DESIGN_SYSTEM.md` §14.6, règle
du formateur). Une courbe sans échelle ne montre qu'une **forme** ; elle ne dit
pas de combien.

Trois conséquences, chacune tirée de ce relevé :

- le **sommet est un palier** — 1, 2 ou 5 fois une puissance de dix — et non la
  mesure la plus haute majorée d'un pourcentage. Une échelle calée sur la mesure
  changeait à chaque rafraîchissement : la courbe entière se déformait toutes les
  quinze secondes sans qu'aucune consommation n'ait bougé ;
- la **médiane ne porte pas de chiffre**. Elle peut tomber de l'autre côté du
  seuil de précision de son sommet — « 0,01 » en haut et « 0,0050 » au milieu, sur
  le même axe. Le trait aide à lire la hauteur, il ne prétend pas à une valeur ;
- le **zéro s'écrit nu**, sans unité ni décimale. « 0,00 CPU » sous
  « 0,0020 CPU » juxtaposerait deux précisions sur un même axe.

La graduation est en **HTML**, jamais en SVG : le tracé est étiré en largeur
(`preserveAspectRatio="none"`), ce qui déformerait tout texte qu'il porterait.
Elle est masquée aux lecteurs d'écran — le tableau de données porte déjà chaque
point avec sa valeur.

**L'information ne repose jamais sur la seule couleur** (`DESIGN_SYSTEM.md`
§1.5). Chaque courbe porte son intitulé et sa valeur courante en toutes lettres
au-dessus de son tracé ; la légende nomme chaque trait. Un graphique lu en
niveaux de gris reste complet.

**Accessibilité** (`DESIGN_SYSTEM.md` §9.2, §9.7). Le SVG est décoratif au sens
ARIA : il porte `aria-hidden`, et la donnée est **aussi** rendue sous une forme
lisible par un lecteur d'écran — un tableau des seaux, masqué visuellement, avec
l'horodatage et la valeur de chaque point. Le graphique est atteignable au
clavier ; les flèches déplacent un curseur de seau en seau, et la lecture du
seau visé s'affiche sous le tracé, jamais dans une info-bulle flottante qu'un
clavier ne peut pas viser.

**Le pas de temps est écrit**, à côté de la fenêtre choisie : « 1 h — un point
toutes les 15 s ». Le §52.6 en donne la raison, et c'est la même qu'au §20.1 :
une valeur agrégée sans son pas n'est pas interprétable. Un seau formé d'un seul
relevé n'est pas présenté comme une moyenne.

**Densité.** Sur l'écran de Forge, les quatre ressources sont quatre graphiques
de même hauteur, empilés en grille de deux sous 1024 px et d'un seul sous 768 px.
La répartition par Spark est un **tableau** (`DESIGN_SYSTEM.md` §6.14), une ligne
par Spark, avec une micro-courbe par ressource : c'est une comparaison entre
objets, pas quatre nouveaux graphiques. Chaque ligne ramène à la fenêtre du Spark
et ne porte **aucun geste** — l'écran de Forge a pour sujet la Forge
(`docs/DAT.md` §52.11).

### SPK-DS-23 · Un lot collé s'analyse à l'écran avant d'être écrit

@spec docs/BACKLOG.md#SPK-97 · docs/DAT.md §43.10

Coller quarante lignes et cliquer « Importer » écrirait quarante valeurs qu'on
n'a pas relues. La modale d'import a donc **deux pas**, dans la même surface et
sous le même titre (`DESIGN_SYSTEM.md` §6.27 — une modale, une section) :

1. **coller** — une zone de texte, l'exemple du format, et l'interrupteur « tout
   déclarer secret » qui pré-coche les lignes du pas suivant. L'engagement
   s'appelle **Analyser** : il ne touche rien ;
2. **relire** — une ligne par variable lue, avec sa valeur, sa case *Secret*, et
   ce qui lui arrivera. L'engagement s'appelle **Importer N entrées**, et il
   porte le compte : c'est le seul endroit où l'on peut encore compter.

**L'analyse ne se fait pas à la frappe.** Le §14.3 vaut ici sans exception :
repeindre à chaque touche arracherait le focus au milieu d'un collage. Le pas
d'analyse est donc **demandé**, jamais déclenché tout seul, et l'on revient au
texte par un bouton **Corriger le texte** qui rend la saisie intacte.

**Trois choses se disent au pas de relecture, et aucune n'est décorative :**

- **ce qui sera remplacé.** Une entrée dont le nom existe déjà porte un badge
  `accent` « remplace la valeur actuelle ». C'est la seule conséquence
  destructive du geste, et elle doit se voir **avant** ;
- **ce qui a été refusé, avec son numéro de ligne.** Une ligne sans `=`, un nom
  hors grammaire, un guillemet non refermé : la ligne est rendue, numérotée,
  avec sa **raison**. Les jeter en silence donnerait un import « réussi » à qui
  a collé quarante lignes et en a écrit trente-sept ;
- **ce qui a été supplanté.** Le même nom deux fois, c'est la dernière ligne qui
  l'emporte — la règle du shell —, et la ligne perdante le **dit**. Appliquer la
  règle sans l'écrire ferait chercher longtemps pourquoi la valeur posée n'est
  pas celle qu'on lit dans son texte.

**Aucune case *Secret* n'est cochée par le produit.** Le `docs/DAT.md` §43.3
interdit la devinette par le nom, et une case pré-cochée « parce que le nom
contient `KEY` » serait cette devinette, avec l'autorité de l'écran en plus. Le
`docs/DAT.md` §43.10.2 dit pourquoi la valeur, elle, reste **lisible** à ce pas :
elle n'est pas encore écrite, elle vient du presse-papier, et elle est déjà sous
les yeux dans la zone de texte du pas précédent.

**La zone de texte** suit le §6.9 : libellé, contrôle, aide. Elle est en
`--font-mono`, ne se redimensionne qu'en hauteur (`resize: vertical`), et garde
au moins huit lignes visibles — une zone de deux lignes pour un `.env` de
quarante lignes ferait défiler pour relire ce qu'on vient de coller. C'est le
pendant en **entrée** de SPK-DS-19, qui traite le texte fait pour être copié en
**sortie** : le même respect des lignes, pour la raison inverse.

### SPK-DS-25 · L'environnement se lit en deux blocs, et se cherche par le nom

@spec docs/BACKLOG.md#SPK-103 · docs/DAT.md §43.11 · `DESIGN_SYSTEM.md` §14.8
(la nature se porte par la structure), §14.10 (une recherche ne compare que ce
que toute entrée porte), §14.4, §14.5, §14.6, §9.3

Une variable se lit pour sa **valeur**, un secret pour son **existence**
(`docs/DAT.md` §43.3). Un seul tableau pour les deux fait alterner deux questions
dans la colonne *Valeur* — et rend coûteuse celle qui compte avant d'ouvrir un
accès : « quels secrets cette cellule reçoit-elle ? ».

**Règles :**

- chaque section d'environnement porte **deux blocs** : *Variables*, puis
  *Secrets*. C'est le §14.8 appliqué — deux natures, deux structures, et pas
  seulement un badge de plus dans une colonne partagée ;
- **la portée reste le découpage de premier rang** (`docs/DAT.md` §43.6). La
  nature se découpe DANS un niveau, jamais à sa place : la facette d'un Spark
  porte donc quatre blocs — cochés au catalogue, puis propres au Spark, chaque
  fois variables puis secrets —, et le catalogue de la Forge en porte deux.
  Croiser les deux axes en un seul niveau mélangerait des lignes qu'on **décoche**
  et des lignes qu'on **retire** ;
- chaque bloc porte son **compte** dans son titre. C'est lui qui répond à la
  question de revue sans rien lire, et c'est la seule raison d'écrire un nombre
  ici ;
- la hiérarchie des titres ne saute pas (§9.3) : le titre de la carte, puis un
  cran en dessous pour chaque bloc. Sur la page de la Forge la carte porte un
  `h1` et ses blocs des `h2` ; sur la facette d'un Spark, la carte porte un `h2`
  et ses blocs des `h3` ;
- **un champ de recherche par vue**, jamais un par bloc. Il restreint tout ce que
  la vue affiche — les deux ou quatre blocs **et** la liste des cases à cocher du
  catalogue —, parce qu'on cherche un nom sans savoir d'avance dans lequel il
  vit ;
- la recherche porte sur le **nom**, et le champ le **dit**. La valeur d'un
  secret n'atteint jamais la console : la comparer laisserait l'écran répondre
  « aucun résultat » sur une entrée qui existe (§14.10) ;
- la frappe repeint la vue, et le champ retrouve son focus **et son curseur**
  par son identifiant (§14.3). Le champ EN A un pour cette raison — et sans le
  curseur, frapper « DATABASE » écrivait « ESABATAD » (MESURÉ le 2026-09-14) ;
- **trois vides se distinguent** (§14.5, §14.6) : la section sans aucune entrée
  dit l'absence de fond ; un bloc vide dit que **cette nature** manque — « aucun
  secret » n'est pas « aucune entrée » ; un bloc vidé par la recherche dit ce que
  **la frappe** exclut, en la citant ;
- **chaque bloc nomme SON vide, même quand tous sont vides.** Une frappe qui ne
  correspond à rien produit donc plusieurs phrases, une par bloc. C'est
  délibéré — arbitré le 2026-09-14 : chacune porte un sujet et un compte
  distincts (« 0 sur 1 » dans les secrets cochés n'est pas « 0 sur 2 » dans les
  variables propres), et elles disent **où** l'on a cherché. Un message unique en
  tête perdrait cette information et ajouterait un second mécanisme pour un état
  rare ;
- le champ **n'est pas rendu** quand la vue n'a rien à chercher (§14.4), et il
  **reste atteignable** quand la recherche ne laisse rien : il est le seul moyen
  de sortir de l'état vide qu'il a causé — c'est l'exception que le §14.4 nomme.


### SPK-DS-45 · La pose des signataires se lit sur la ligne du serveur

**Date** : 2026-11-18 · SPK-172 · `DAT.md` §70.3 · `DESIGN_SYSTEM.md` §1.3, §1.5,
§6.8, §6.14, §12.5, §14.5, §14.7

Le catalogue des serveurs porte une colonne **Signature**, entre *Tunnel* et
*Actions*. Elle dit ce que la console a fait de la clé de signature du serveur à la
connexion :

- **vert** seulement sur un état que la Forge a **confirmé** : la ligne y est, qu'elle
  vienne d'être posée, remplacée ou qu'elle y fût déjà (§1.3). Le libellé dit
  lequel ;
- **rouge** pour une pose impossible ou en échec, avec le motif en texte à la suite
  du badge. **Accent** pour une Forge dont `sparkd` est à mettre à jour : l'écart
  se corrige depuis l'écran *Forge*, ce n'est pas une panne ;
- **sans badge**, en note, les deux absences qui ne sont pas des états de la
  Forge : « gestes non signés » (aucune clé déclarée) et « en attente de
  connexion » (le tunnel n'a pas encore été prêt) (§14.5) ;
- un état inconnu reçu de l'hôte devient « état inconnu », neutre (§14.7).

La correspondance entre jeton et libellé vit dans `tokens.js`
(`SIGNATAIRES_ETATS`), à côté de celle du tunnel (§12.5). Le manuel M12 donne le
sens de chaque état ; l'écran ne porte que son nom (§1.5 bis).

### SPK-DS-46 · L'onglet « Mises à jour » : un relevé daté, des valeurs nommées, des paquets qu'on choisit

**Date** : 2026-11-18 · SPK-171 · `DAT.md` §70.5, §70.6 · `DESIGN_SYSTEM.md` §1.5 bis,
§5.4, §6.4, §6.8, §6.13, §6.14, §14.5, §14.6

L'onglet *Mises à jour* suit *Supervision* dans les sections de la Forge. Il est en
**lecture seule** : son seul bouton, *Relire*, refait la lecture et rend le focus
(§14.3). Il n'existe aucun bouton « Mettre à jour ».

- **Le relevé se date** : « Relevé le … », sous l'en-tête, comme la fraîcheur de la
  supervision. Pendant une relecture, l'écran repasse par l'état de chargement :
  l'ancien relevé n'est pas montré comme actuel (§6.13).
- **Quatre cartes** : *Système* (paires terme / valeur), *Paquets* (résumé en badge,
  puis table native), *Pools ZFS*, chacune avec son titre. Le résumé des paquets est
  `danger` quand des mises à jour de sécurité attendent, `accent` sinon, `success`
  avec « à jour » ; une ligne de sécurité porte le badge « sécurité », une ligne
  courante le mot « courante » en note.
- **Chaque absence est nommée** : « non relevée », « Date de la liste des paquets
  inconnue », « part de sécurité non relevée », « seul le nombre est connu » (§14.5,
  §14.6).
- **Le relevé de démonstration se voit** : badge accent « relevé de démonstration »,
  à côté de la date.
- **L'écran nomme, le manuel explique** : la commande `sudo apt upgrade` est donnée,
  mais pourquoi et quand appliquer vit au manuel M8, par un renvoi (§1.5 bis). Les
  pools à mettre à niveau renvoient à l'onglet *Pools*, où l'installation le propose
  (SPK-DS-47).

Preuves observées le 2026-11-18 : `e2e/captures/spk171-mises-a-jour`, `-mobile`.

**Révisé le 2026-11-18 (SPK-181, `DAT.md` §73).** L'onglet n'est plus en lecture seule.
Le responsable l'a jugé inutile sans geste. Ce qui change :

- **Une case par paquet**, en première colonne : composant `.case`, décochée, avec
  le nom accessible « Sélectionner <paquet> » (§6.10).
- **Les raccourcis** *Tout sélectionner* et *Sécurité seulement* (ce dernier rendu
  seulement s'il existe un paquet de sécurité) sont des boutons compacts, au-dessus
  de la table.
- **Le bouton primaire** « Appliquer les mises à jour sélectionnées (N) » n'est rendu
  qu'avec une sélection (§14.4).
- **La confirmation** est dans le flux, en `confirmation--sensible` (accent, pas
  rouge : le geste ne détruit rien, §6.23). Elle nomme chaque paquet et ses deux
  versions, et dit en gras que la Forge n'est **jamais** redémarrée. Le focus y entre
  sur *Appliquer*, et *Annuler* le rend au bouton qui l'a ouverte (§14.3).
- **Pendant l'application**, l'état est annoncé (`role="status"`, `aria-busy`) et les
  cases et raccourcis sont désactivés.
- **L'issue** est en vert (*Mises à jour appliquées*) ou en rouge (*Application en
  échec*, avec son code). La sortie d'`apt-get` est repliée dans un `details`
  (SPK-DS-18). Le focus va au titre *Paquets*, et le relevé est relu avant que l'issue
  s'affiche.

Preuves observées : `e2e/captures/spk181-confirmation`, `-mobile`, `spk181-appliquee`.


### SPK-DS-47 · La mise à niveau ZFS : une case décochée, irréversible et dite

**Date** : 2026-11-18 · SPK-176 · `DAT.md` §70.6 · `DESIGN_SYSTEM.md` §1.2, §6.9,
§6.10, §6.23 · SPK-DS-12, SPK-DS-39

Dans le formulaire du plan d'installation, sous la décision de stockage, une case
`.case` (case de 24 px, ligne de 40 px, le libellé étend la cible) :

- elle n'est rendue **que** si le diagnostic montre des fonctionnalités à activer
  sur le zpool que le plan garde ou adopte. Sinon il n'y a rien à proposer (§14.4) ;
- elle est **décochée à l'ouverture**, comme toute option qui ajoute une écriture
  (SPK-DS-39) ;
- son aide, liée par `aria-describedby`, commence par « **Irréversible :** », puis
  nomme le pool, le nombre et la liste des fonctionnalités, et finit par « Aucune
  donnée n'est touchée ». Les fonctionnalités `(*)`, que `zpool upgrade` n'active
  pas, n'y figurent pas : on ne promet pas ce que le geste ne fait pas ;
- le geste est sensible (difficilement réversible, §6.23), mais non destructif. La
  confirmation du plan, qui le redit (« — irréversible »), en tient lieu. La frappe
  d'« EFFACER » reste réservée à la création du miroir.

Preuves observées : `e2e/captures/spk176-installation-zfs`, `-coche`, `-mobile`.

## 5. Responsive spécifique

Le tableau des Sparks défile dans son propre conteneur sous 1024 px
(`DESIGN_SYSTEM.md` §8.1). La page ne défile jamais horizontalement.

Sous 768 px, les colonnes secondaires — adresse, image — sont retirées avant les
colonnes d'identité et d'état, conformément à l'ordre de sacrifice du §5.3.

**Une colonne sacrifiée n'est pas une donnée perdue** (2026-09-02). Le tableau
des supports de stockage porte quatre colonnes : support, nature, taille et
motif d'exclusion. Sous 768 px, nature et taille cèdent — ce sont les
secondaires —, mais elles reparaissent en `.cellule-repli` sous le nom du
support, en typographie compacte. Ce qui gagne la place ainsi libérée est le
**motif**, qui s'enroule au lieu de partir derrière un défilement horizontal :
c'est lui qui explique pourquoi un support n'est pas proposé, et un motif qu'il
faut aller chercher se lit comme une incapacité de l'outil.

## 6. Écarts au design system commun

### SPK-DS-21 · Un sélecteur de compte n'apparaît que s'il y a un compte à choisir

@spec docs/BACKLOG.md#SPK-95 · docs/DAT.md §37.4.9, §42.2 quater

Le terminal d'un Spark **amorcé en rootless** offre deux portes — `root` pour
administrer, `spark-docker` pour faire tourner la pile. Partout ailleurs il n'en
offre qu'une.

**Règles :**

- le sélecteur est **absent** quand un seul compte est offert. C'est le §14.4
  appliqué : un contrôle sans objet ne se désactive pas ici, il ne se rend pas —
  un menu à une seule entrée n'est pas un choix, c'est un obstacle de plus avant
  d'ouvrir un terminal ;
- `root` est **présélectionné** dans tous les cas. C'est la porte administrative,
  et c'est la seule qui répare une cellule dont le reste est cassé ;
- chaque option dit **ce à quoi elle sert**, pas seulement son nom. « root —
  administrer la cellule » et « spark-docker — faire tourner la pile » ;
  « root ou spark-docker » seul ne renseigne personne ;
- ce libellé reste **court**, et l'explication vit **sous** le contrôle, liée par
  `aria-describedby`. Ce n'est pas une préférence : un `select` tire sa largeur
  intrinsèque de son option la plus longue, et une option d'une centaine de
  caractères débordait de sa carte à 390 px — MESURÉ le 2026-09-07, capture
  `spk95-terminal-selecteur-mobile.jpg`. C'est le §8.2 déjà appliqué aux modales,
  qu'il fallait porter au flux ;
- l'explication décrit la porte **choisie**, et suit le choix. Laisser celle de
  l'option précédente décrirait un compte qu'on vient de quitter ;
- le compte choisi reste **visible pendant la session**, dans l'en-tête du
  terminal. Deux fenêtres ouvertes sur le même Spark par deux portes différentes
  sont indiscernables autrement, et l'une peut tout casser quand l'autre ne le
  peut pas ;
- l'indisponibilité de la seconde porte se **nomme** (§14.5) : « ce Spark est
  amorcé en mode enraciné » n'est pas la même chose que « son mode n'a jamais été
  relevé », et les deux se disent au lieu de laisser un sélecteur muet.

### SPK-DS-24 · Une destination qui ne mène nulle part ne se rend pas

@spec docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.11, §42.12, §42.13

Un Spark dont la famille n'a pas de Docker — une Alpine aujourd'hui — n'affiche
**rien** de Docker. Pas un onglet grisé, pas une facette vide qui expliquerait
son propre vide : rien.

**Le SPK-DS-21 traite le cas d'un contrôle sans objet ; celui-ci traite le cas
d'une destination entière.** La différence justifie une règle à part. Un bouton
grisé se voit et s'oublie. Un onglet est une **adresse** : il se recharge, il se
met en favori, il se partage, et il promet un sujet. Le laisser en place sur un
Spark qui n'aura jamais de Docker fait promettre au produit ce qu'il vient de
refuser d'installer.

**Règles :**

- l'onglet *Docker* est **absent** de la barre de facettes quand le Spark n'a pas
  la capacité. Il n'est ni désactivé, ni rendu puis masqué en CSS : il n'est pas
  construit ;
- son **adresse** ne mène nulle part non plus. Ouvrir `#/sparks/x/docker` sur un
  tel Spark rend la facette par défaut, comme une facette inconnue — sans quoi un
  favori pris sur un autre Spark ouvrirait un écran que la barre ne propose plus.
  Le §6.13 s'applique : l'écran ne prétend pas savoir ce qui n'existe pas ;
- le relevé d'amorçage n'affiche **aucune ligne** Docker — ni dépôt, ni moteur,
  ni Compose. Elles diraient « absent » d'une chose qu'aucun geste ne posera, et
  le §14.5 veut qu'une absence soit nommée une fois, pour ce qu'elle est ;
- l'option **rootless** disparaît avec elle. C'est un mode d'installation de
  Docker : l'offrir sans Docker est une case qui ne peut rien changer ;
- ce qui reste est **entier**. Routes, clés, instantanés, mesures, environnement,
  terminal, journal : rien de ce qui ne dépend pas de Docker ne se retire. Le
  produit sert des cellules, et une cellule sans Docker reste une cellule ;
- la raison se **dit une fois**, dans le panneau d'amorçage, et pas à chaque
  endroit où Docker aurait pu se trouver. « Cette image n'est pas servie par le
  dépôt Docker amont » est une information ; la répéter sur cinq écrans est du
  bruit ;
- le verdict de complétude change de phrase avec la capacité. « Joignable en SSH
  et capable de faire tourner une pile Compose » est **faux** sur une cellule
  sans Docker ; elle est complète pour ce qu'elle est, et la phrase le dit ;
- la règle vaut **jusque dans la cellule**, et c'est là qu'on l'a oubliée. Trois
  endroits promettaient encore Docker, trouvés à l'écran le 2026-09-08 en
  ouvrant un terminal sur une Alpine réelle :
  - le panneau du terminal disait « le mode Docker de ce Spark n'a jamais été
    relevé, amorcez-le pour savoir s'il offre un second compte ». Il n'en offrira
    **jamais** : la seconde porte EST le compte du démon rootless. La porte
    unique se dit alors **définitive**, sans renvoyer à un geste ;
  - le panneau d'accueil de la cellule annonçait « lisez BRIEFING.md : quotas
    réels, **contexte Docker**, … » à qui entre. Trois lignes plus bas, l'agent
    ouvrait le fichier pour y chercher ce qu'on venait de lui promettre ;
  - le briefing répondait « Docker n'a pas été relevé comme utilisable », ce qui
    envoie amorcer une cellule qui n'aura jamais de Docker.

  **Un écran de la console n'est pas le seul endroit où le produit parle.** Le
  MOTD et le briefing sont des surfaces au même titre, lues par des agents qui
  n'ouvriront jamais la console, et la règle s'y applique entière.

### SPK-DS-26 · Un texte que le produit ne vérifie pas le DIT, et se distingue d'un fait

**Date** : 2026-09-14 · SPK-104, SPK-105 · `DAT.md` §54.3, §54.10, §55.9

La console n'affichait jusqu'ici que des **faits** : quotas relevés, routes
posées, versions observées. Un exploitant peut leur faire confiance sans y
penser, et c'est ce qui rend le §14.9 tenable — le backend fait autorité.

Les notes du §54 sont les premiers textes que le produit **transporte sans les
vérifier**. Affichées comme tout le reste, elles seraient lues comme le reste, et
une note périmée porterait l'autorité d'une mesure.

**La règle** : toute surface qui rend un texte dont le produit n'est pas l'auteur
dit, **avant de le montrer**, d'où il vient et ce qu'il vaut. Ici, en tête de
facette : « Trois textes libres, écrits par ceux qui connaissent l'application.
Le produit ne les vérifie pas : il les transporte. »

Trois conséquences, appliquées à la facette *Notes* :

- **le titre d'une carte est le NOM DU FICHIER**, pas une étiquette inventée par
  l'écran. Vu à l'écran le 2026-09-14 : « README **README.md** » répétait le même
  mot deux fois et passait sur deux lignes à 390 px. Le nom du fichier suffit, et
  il a l'avantage d'être ce qu'on retrouvera dans la cellule — le chemin complet
  est donné juste dessous, pour qu'on puisse aller l'y lire ;
- **l'origine d'une révision se dit**, et « écrite depuis la console » n'est pas
  « écrite depuis une proposition acceptée ». Ce sont deux auteurs, et le §14.7
  veut qu'une donnée dont on connaît la provenance la porte ;
- **« personne n'a encore écrit » n'est pas un champ vide** (§14.6). Le premier
  appelle à écrire ; le second est un texte que quelqu'un a délibérément vidé.

### SPK-DS-27 · Une proposition se lit À CÔTÉ de ce qu'elle remplacerait

**Date** : 2026-09-14 · SPK-105 · `DAT.md` §55.5, §55.9 — révisé le 2026-09-30
(SPK-131, §55.9.3)

Le canal `.?` du §55 fait arriver à l'écran des textes venus de la **cellule**,
que le propriétaire accepte ou refuse. Pour une note, la proposition est un
**remplacement intégral** : l'accepter sans voir ce qu'on remplace serait décider
à l'aveugle.

**La règle** : une proposition ne prend jamais la place de l'objet qu'elle vise.
Les deux sont à l'écran en même temps, et les boutons qui tranchent sont **dans**
le bloc de la proposition, pas dans la barre d'actions de la carte.

**Pour une note, ce bloc est une comparaison en deux colonnes** — révisé le
2026-09-30 (SPK-131, `DAT.md` §55.9.3, règle générique `DESIGN_SYSTEM.md`
§6.29). Il montrait jusque-là la version proposée en entier, repliée au-dessus du
champ qui porte le texte courant : pour trouver ce qui change, il fallait relire
les deux et faire la différence de tête. Le responsable a demandé « un côte à
côte comme GitHub, avec les différences, avant d'accepter ». Ce que la facette
*Notes* en fait :

- *Texte actuel · révision N* à gauche, *Version proposée* à droite, numérotés ;
  les boutons *Accepter cette version* et *Refuser* **sous** la comparaison ;
- le compte en tête — « 3 lignes retirées, 5 ajoutées, 31 identiques » ;
- « − » sur fond `danger-soft`, « + » sur fond `success-soft`, les mots changés
  en `<del>` et `<ins>` au texte `*-on-soft` ; les numéros de ligne en
  `--color-text-2`, parce que `--color-text-3` ne tient pas l'AA sur les fonds
  doux — calculé le 2026-09-30 : 4,12 sur `danger-soft`, 4,16 sur
  `success-soft`, contre 6,44 et 6,50 pour `--color-text-2` ;
- trois lignes de contexte, puis « Afficher N lignes identiques (lignes a à b) » ;
- une seule colonne sous 768 px ;
- la colonne de droite est le `replacement` que rend `sparkd`, jamais le `.?`
  brut : un agent qui recopie `README.md` y laisse l'en-tête du produit, que
  l'acceptation retire. Une Forge qui ne le rend pas encore est **dite** au-dessus
  de la comparaison ;
- les en-têtes de colonne en texte d'interface, et un **retrait suspendu** qui
  aligne la suite d'une ligne repliée sur son texte — deux défauts vus en
  capture le 2026-09-30 : les en-têtes héritaient de la chasse fixe de la table,
  et « relance des devis expirés » repartait sous le « − ».

Preuves observées le 2026-09-30 : `e2e/captures/spk131-note-comparee`,
`-depliee` (le repli déplié, le focus resté sur « Masquer »), `-mobile` (une
colonne à 390 px), et `spk104-notes-proposition`.

Trois choses que l'écran dit, parce qu'elles décident du geste :

- **lire ne consomme pas.** « Tant que vous n'avez pas tranché, elle reste en
  place — la lire ne l'efface pas. » Sans cette phrase, on hésite à ouvrir la
  relecture de peur de valider quelque chose ;
- **trancher retire du fichier de la cellule ce qui a été tranché**, et c'est
  ainsi que son auteur apprend qu'une décision a été prise. Le propriétaire doit
  le savoir : son geste a un effet de l'autre côté, sur quelqu'un qu'il ne voit
  pas. **Ce qu'il n'a pas retenu y reste, en attente** — révisé le 2026-09-23
  (SPK-114) : écarter une ligne dont on n'a pas la valeur n'est pas la refuser,
  et l'écran le dit sous les boutons ;
- **un refus du produit, lui, ne vide rien.** Une garde qui refuse — une valeur
  de secret dans une note — laisse la proposition intacte, et le compte rendu le
  dit, faute de quoi on croirait la proposition perdue.

Ce qu'on a ouvert survit à la repeinture, comme le repli du dossier (§14.3) :
accepter la note d'à côté ne replie pas les lignes identiques qu'on venait de
déplier, et ne referme pas la relecture ligne par ligne d'une variable.

**Pour ce qui a des entrées — variables, secrets, routes —, la relecture est
celle du lot collé** (SPK-DS-23) : une ligne, sa valeur, une case *Retenir*, et
pour l'environnement une case *Secret*. Le geste est le même qu'à l'import ;
seule l'origine du texte change, et l'écran le dit. En inventer un second
obligerait à apprendre deux fois la même chose.

**Et le compte rendu SURVIT à ce qu'il décrit.** Vu à l'écran le 2026-09-14 :
une fois la proposition appliquée, son bloc disparaissait — et la confirmation
avec lui. L'exploitant venait d'agir et n'avait plus rien sous les yeux, ce que
le §1.3 et le §6.11 refusent. Le bloc reste donc, réduit à son titre et à son
compte rendu, jusqu'à la peinture suivante.

Une preuve de rendu le tient, et le parcours qui le photographie attend
**l'écran relu ET le message encore présent** : attendre le seul message aurait
attrapé l'état transitoire d'avant la relecture, et laissé passer le défaut.

### SPK-DS-28 · Une demande se saisit sur place, et porte son étiquette

**Date** : 2026-09-16 · SPK-107 · `DAT.md` §55.3.3, §55.9.1

Une proposition venue de la cellule peut arriver **incomplète exprès** : son
auteur nomme la variable dont sa pile a besoin et laisse la valeur vide, parce
qu'il ne peut pas la connaître. L'écran d'acceptation doit alors faire deux
choses que la relecture d'un lot collé n'avait pas à faire.

**La ligne se complète là où elle se lit.** Le champ de saisie prend la place de
la valeur, dans la cellule du tableau, et non dans une modale ou un second écran.
Renvoyer ailleurs pour taper une valeur ferait perdre ce qui donne son sens au
geste : le nom, l'étiquette et la case *Secret* de la même ligne.

**Le bouton est désactivé tant qu'une ligne retenue attend sa valeur** (§9.9), et
la raison est écrite à côté, avec le compte. Un bouton actif qui refuse après
coup fait payer un aller-retour pour un fait connu avant le clic. Décocher
*Retenir* lève la retenue : la sortie est celle qui existe déjà, on n'en ajoute
pas une seconde — et la ligne **reste dans la cellule**, en attente de sa valeur
(SPK-114).

**L'étiquette est une ligne, et elle tient dans la cellule.** Le commentaire que
l'auteur a posé au-dessus de sa déclaration s'affiche sous le nom, coupé à 120
caractères, la coupure visible. Il est rattaché au champ par `aria-describedby` :
au clavier, on entend ce qu'il faut taper **en entrant dans le champ**. Une ligne
sans commentaire n'affiche rien — une étiquette vide ferait une colonne de blancs
sur un écran déjà dense.

**Ce qui est tapé survit au repli et ne repeint rien.** La frappe met à jour
l'état et le bouton, jamais le tableau (§14.3) ; replier la proposition pour
aller chercher la valeur dans l'onglet d'à côté ne l'efface pas. Retaper un
secret est le moment où l'on se trompe.

**La valeur tapée se lit en clair**, même sur une ligne déclarée secrète. C'est
la règle de SPK-DS-23 : ce qui est interdit est de **rendre** une valeur que le
registre détient ; celle-ci sort du clavier de qui la lit, et la masquer
empêcherait de vérifier sa frappe sans rien protéger.

**Trois choses vues à l'écran le 2026-09-16, et corrigées avant de clore :**

- **l'étiquette héritait de la graisse de l'en-tête de ligne** et se lisait comme
  un second nom, aussi fort que la variable elle-même. Elle est du texte
  secondaire : `font-weight: 400`, à la couleur des notes ;
- **la phrase de la ligne demandée devait rester vraie une fois le champ
  rempli.** Elle ne se repeint pas sous les doigts (§14.3), donc « à saisir » se
  démentait dès la première touche. Elle dit ce qui ne change pas : *valeur
  demandée : son auteur ne la connaît pas* ;
- **le tableau annonce son défilement** (§14.2). Il le signalait par une ombre,
  ce qui suffisait tant qu'il ne portait que du texte. Ce qui sort de l'écran
  peut désormais être un **champ que le geste attend**, et une ombre ne se lit
  pas comme « il reste quelque chose à remplir par là ».

### SPK-DS-29 · L'isolation du parc : un état lu, un geste confirmé, jamais de vert par anticipation

**Date** : 2026-09-17 · SPK-109 · `DAT.md` §57.3

La section *Isolation du réseau* de la Forge et la section *Réseau* du dossier
d'un Spark rendent un état que la console **lit dans Incus** et n'invente
jamais (`DESIGN_SYSTEM.md` §1.2, §14.9).

**Règles :**

- **le geste n'est pas un choix, et la section le dit** — reformulé le
  2026-09-17 sur remarque du responsable : « Isoler le parc » se lisait comme
  une option à choisir. Chaque Spark **naît** isolé ; la section s'appelle
  toujours *Isolation du réseau*, mais elle parle de « cellules créées avant la
  règle », et le geste s'appelle *Les isoler maintenant* : un rattrapage, une
  fois, pas un réglage ;
- **trois états, trois textes** (§14.6) : « isolé », « non encore isolé —
  cellule créée avant la règle », et « non relevée — <raison> ». Un relevé
  impossible n'est jamais rendu comme un Spark non isolé : c'est le cas où
  l'écran pourrait faire poser un geste sur une lecture qui n'a pas eu lieu ;
- **les cellules créées avant la règle sont nommées et liées**, pas comptées
  (§6.4, §14.5). Un Spark protégé porte la mention « (protégé) » à côté de son
  nom : c'est lui qui refusera, et l'exploitant doit le savoir avant de cliquer ;
- **quand il n'en reste aucune, il n'y a aucun geste** (§14.4) : la ligne dit
  « aucune — toutes les cellules sont isolées », et le bouton n'est pas rendu ;
- **le geste se confirme dans le flux**, en accent, avec un bouton ordinaire
  (SPK-DS-09) : il interrompt le trafic entre voisins, il ne détruit rien. La
  confirmation compte ce qu'elle touche et annonce le refus du protégé ;
- **l'issue suit SPK-DS-08** : vert seulement si tout ce qui devait être isolé
  l'a été ; dès qu'un Spark est refusé ou en échec, l'accent, et chaque cas
  nommé — « isolé : … · déjà isolés : n · refusés, protégés : … · en échec :
  … ». Ce qui l'était déjà n'est pas présenté comme isolé par ce geste ;
- **l'écran relit l'état après le geste** (§1.3) : les compteurs et la liste
  viennent d'une nouvelle lecture, jamais de ce que l'écran croit avoir fait.

Preuves observées : `e2e/captures/spk109-isolation-avant.jpg`, `-avant-mobile`,
`-confirmation`, `-apres`, `spk109-dossier-reseau.jpg`. Sur mobile, le widget
*Sparks & conteneurs* recouvre une ligne du pool mémoire — trait de SPK-DS-16,
antérieur, sans effet sur cette section.

### SPK-DS-30 · Les réseaux privés : un catalogue sur la Forge, des adhésions au dossier, et rien qui ne se nomme

**Date** : 2026-09-18 · SPK-110 · `DAT.md` §58.4, §58.5, §58.6

Deux surfaces, un seul objet. La section *Réseaux privés* de l'écran Forge est
le **catalogue** — l'objet y naît et y meurt ; la section *Réseau* du dossier
d'un Spark (facette *Infos*, sous l'isolation de SPK-DS-29) porte ses
**adhésions** — c'est là qu'on attache et qu'on détache, parce que c'est le
Spark qui reçoit l'interface.

**Règles :**

- **une ligne par réseau, et ses membres sur une ligne pleine largeur en
  dessous** (§6.19, §14.8) : l'identité — nom, sous-réseau, interface, note —,
  le geste à droite, puis « membres : a, b » liés à leurs dossiers, ou « aucun
  membre ». Deux natures, deux lignes ; pas un badge ;
- **le pool se compte** — « n attribués sur 255 (10.78.0.0/16) » —, comme les
  adresses privées ; l'épuisement est un refus nommé au moment du geste, pas un
  compteur rouge ;
- **créer passe par une modale** (§6.27) : nom et note ; l'aide sous le nom
  montre `<spark>.<nom>` et suit la frappe sur place (§14.3) — c'est le contrat
  que le nom engage. Le refus — nom pris, pool épuisé — se lit dans la modale,
  près du bouton ;
- **supprimer est destructif et se confirme dans le flux** (§6.22, §6.23), en
  nommant le réseau et le sous-réseau rendu au pool. Le refus d'un réseau habité
  se lit dans la section, et **nomme les membres** — ce que l'exploitant doit
  détacher d'abord ;
- **au dossier, une adhésion dit tout ce que la cellule a reçu** : réseau,
  interface `spn<n>`, adresse, et le nom `<spark>.<réseau>` ; un badge « non
  appliquée » tant que le pilote n'a pas posé ; et quand le produit n'a pas pu
  configurer l'interface dans la cellule, un avertissement sous la ligne, avec
  la raison et le geste qui reste (§14.5) ; une adhésion configurée **avec une
  précision** — « cellule arrêtée : configuration posée, prise au démarrage » —
  la porte sur une ligne de précision sous la ligne, pas en avertissement :
  rien n'y reste à faire ;
- **attacher passe par une modale à un seul choix** : les réseaux dont le Spark
  n'est pas membre ; s'il n'en reste aucun, la modale explique, renvoie à la
  Forge, et se ferme — sans bouton d'engagement (§6.27) ;
- **détacher se confirme dans le flux, sans bouton destructif** (SPK-DS-09) :
  cela interrompt, cela ne détruit pas — la confirmation dit que l'interface
  disparaît et que rien n'est détruit ;
- **un Spark protégé garde ses gestes visibles et indisponibles** (§9.9), avec
  la phrase « levez la protection d'abord » ;
- **l'écran relit après chaque geste** (§1.3) : le catalogue et les adhésions
  viennent d'une nouvelle lecture, jamais de ce que l'écran croit avoir fait.

**Complété le 2026-09-18 pour les liens privés (SPK-111, `DAT.md` §59.4)** —
un lien est un port publié dont la portée n'est pas Internet, et l'écran le
traite comme tel, sans objet nouveau :

- **la portée est un champ de la modale *Publier un port*** (§6.27), en tête :
  *Internet* par défaut, ou un réseau privé, dont l'option dit l'adresse que
  ses membres emploieront — `10.78.1.1:<port>` — avant même que le port soit
  saisi ;
- **les textes de la modale suivent la portée** — corrigé le 2026-09-18 sur
  remarque du responsable : un lien privé n'est pas un port de la Forge sur
  Internet. Pour un réseau, le champ s'appelle « Port sur le réseau « x » »,
  son aide donne l'adresse de la Forge sur ce réseau et dit que le port n'est
  unique que là ; l'avertissement sur le certificat du proxy laisse place à
  « Rien n'est publié sur Internet » ; les réservés sont ceux du réseau, `53`
  et `67` en plus de ceux de la Forge. La modale se repeint au changement de
  portée : la saisie vit dans l'état et y survit, le focus revient au
  sélecteur (§14.3, §25.2) ;
- **la ligne d'un lien dit sa portée et son adresse** : « 5432/tcp dans
  « backoffice » → port 5432 du Spark · ses membres le joignent en
  10.78.1.1:5432 » ; celle d'un port d'Internet reste « de la Forge » ;
- **la clé d'un geste porte la portée** — `internet:2525`, `backoffice:5432` —
  parce qu'un port n'est unique que dans sa portée ; la confirmation nomme le
  réseau (« Retirer le port 5432 de « backoffice » ? ») et dit qui cesse de
  joindre — les membres, pas l'extérieur ;
- **la section *Réseau* du dossier liste les liens en deux listes** (§6.19) :
  ce que le Spark *expose, à ses membres seulement*, et ce qu'il *peut
  joindre*, chaque ligne avec `adresse:port` — la seule chose qu'un membre ait
  à connaître — et un lien vers le dossier de l'exposant ; l'absence est
  nommée (§14.5) ;
- **le catalogue de la Forge compte les liens** d'un réseau — « · 1 lien
  privé » — et le refus de supprimer un réseau porteur les nomme, port et
  Spark, avec les membres.

Preuves observées : `e2e/captures/spk110-catalogue.jpg`, `-catalogue-mobile`,
`-creation`, `-creation-refusee`, `-suppression-confirmation`,
`-suppression-refusee`, `-attacher`, `-dossier-membre`,
`-dossier-membre-mobile`, `-detacher-confirmation`, `-catalogue-habite`,
`-catalogue-apres` ; sur la Forge réelle, `spk110-forge-catalogue-avant`,
`-forge-reseau-cree`, `-dossier-essai-membre`, `-dossier-essai-arretee-membre`
(la ligne de précision d'une cellule attachée arrêtée),
`-terminal-nom-joint`, `-forge-catalogue-apres`. Pour les liens :
`spk111-membre-consommable`, `-ports-portees`, `-publier-lien`, `-lien-publie`,
`-lien-publie-mobile`, `-suppression-refusee-liens`, `-retrait-confirmation` ;
sur la Forge réelle, `spk111-forge-publier-lien`, `-forge-lien-publie`,
`-terminal-membre-joint`, `-terminal-exposee-source`.

### SPK-DS-31 · Une route sans TLS porte « Activer le TLS », et une proposition en clair se signale

**Date** : 2026-09-23 · SPK-112 · `DAT.md` §18.3 quater, §55.9.2 ·
`DESIGN_SYSTEM.md` §6.8 (une pastille d'écart porte sa sortie)

Vu par le responsable le 2026-09-23 : une route acceptée depuis une proposition
affichait « sans TLS », et rien à côté. Le remède existait derrière *Modifier*,
une modale et une case plus loin ; personne ne pouvait le déduire de la pastille.
La règle générique est remontée au socle (§6.8) ; voici son application.

**Sur la ligne d'une route `tls = 0`** : la pastille « sans TLS », **neutre**, et
dans le groupe d'actions un bouton compact **« Activer le TLS »**, avant *DNS*.

- neutre, parce qu'une route en clair peut être voulue — un domaine interne, un
  essai, un frontal qui termine déjà le TLS. Ce n'est ni un retard (accent,
  « non appliquée ») ni une panne ;
- sans confirmation (`DESIGN_SYSTEM.md` §6.24) : il ne détruit rien, n'a aucun
  paramètre, et *Modifier* le défait ;
- il ne promet pas de certificat : la ligne relue passe par « non appliquée »,
  puis appliquée, sans jamais dire qu'un certificat est émis (`DAT.md` §18.3) ;
- son refus — un Spark protégé — s'affiche dans la section, comme celui de
  *Retirer*.

**Dans la relecture d'une proposition de routes**, la colonne *TLS* devient une
**case par ligne**, pré-cochée d'après la proposition, comme la case *Secret*
(SPK-DS-27) : le fichier propose, le propriétaire a le dernier mot. Une ligne
proposée sans TLS porte sous sa case la mention **« proposée sans TLS »**, et le
bloc un avertissement accent qui les compte et dit ce qu'elles publieraient :
`http://`, sans certificat. Mention et avertissement décrivent la **demande**, pas
la case : rien ne se repeint au clic (§14.3), et une phrase qui suivrait la case
se démentirait sous les doigts (SPK-DS-28).

Preuves observées le 2026-09-23 : `e2e/captures/spk112-proposition-sans-tls`,
`-proposition-sans-tls-mobile` (à 390 px la colonne TLS sort du tableau, qui
annonce son défilement ; l'avertissement nomme le domaine), `-proposition-acceptee`,
`-route-sans-tls`, `-route-sans-tls-mobile`, `-tls-active`, `-tls-refuse` ;
pour SPK-114, `spk114-demande-ecartee` et `spk114-reste-en-attente`.

### SPK-DS-32 · Les propositions de toute la Forge : un index, pas un second écran de décision

**Date** : 2026-09-23 · SPK-115 · `DAT.md` §60

L'onglet *Propositions* de la Forge est une **table** (§6.14) : Spark, nature, ce
qui attend. La nature est un **lien** vers la facette où la proposition se
tranche (§5.2) ; aucun bouton *Ajouter* ni *Refuser* n'y figure — le geste se
conclut là où vit l'objet (SPK-DS-27). Aucune valeur n'y est rendue. Une cellule
non consultée est une ligne nommée, pas une absence. L'heure de la lecture est
écrite près du bouton *Relire les cellules*, **centrée sur lui** (`.relecture`).

Vu en capture le 2026-09-23 et corrigé : la première version laissait ses liens
au bleu du navigateur — la console n'a pas de couleur de lien globale, un lien de
tableau porte `.lien-spark` (`DESIGN_SYSTEM.md` §2.1) — et l'heure, alignée en
haut, se lisait comme une note détachée du bouton. Preuves observées :
`e2e/captures/spk115-propositions-forge.jpg`, `-mobile` (à 390 px la colonne
*En attente* part derrière le défilement annoncé).

### SPK-DS-33 · Les projets : des onglets qui filtrent, une gestion à part, un rangement depuis le Spark

**Date** : 2026-09-23 · SPK-116 · `DAT.md` §61.4

- **Second degré de *Sparks*** : *Tous*, puis un onglet par projet, puis
  *Projets*. Des liens, pas un `tablist` (§5.2) ; au-delà de la largeur, la
  rangée défile et le dit (§8.1) ;
- **l'onglet d'un projet est la liste de *Tous*, filtrée** — même tableau, mêmes
  colonnes : une vue qui changerait de forme ferait croire à un autre objet ;
- **les projets d'un Spark sont des pastilles neutres** dans la liste : une
  catégorie, pas un état (§6.8) ;
- **gérer** : *Créer* et *Renommer* en modale (§6.27), *Supprimer* confirmé dans
  le flux (§6.22) — bouton destructif, puisque le projet disparaît —, la
  confirmation nommant les Sparks désaffectés et disant qu'ils ne sont pas
  modifiés ;
- **ranger** : section *Projets* de la facette *Infos*, modale à cases (§6.10) ;
  aucune case si aucun projet n'existe — la modale le dit et renvoie à
  l'onglet *Projets* (§6.27, « une modale qui ne recueille rien ») ;
- **un Spark protégé garde *Modifier* actif** : ranger n'atteint pas le Spark
  (`DAT.md` §61.1). C'est l'exception assumée au « levez la protection
  d'abord » des autres sections, et le manuel la dit ;
- **l'onglet courant est amené dans la partie visible** de la rangée à
  l'arrivée (`DESIGN_SYSTEM.md` §8.1) : *Projets* est le dernier onglet, et un
  projet ouvert par un lien peut être loin à droite ;
- **les adresses portent un `~`** — `#/sparks/~projets`, `#/sparks/~projet/<id>` —,
  qu'aucun nom de Spark ne peut contenir.

Vu en capture le 2026-09-23 et corrigé : à 390 px, la page *Projets* rechargée
laissait son onglet hors champ ; les cases cochées prenaient le bleu du
navigateur, et portent désormais `accent-color: var(--color-brand)`. Accepté tel quel : dans la liste *Tous*, un Spark
protégé et rangé dans deux projets porte trois pastilles empilées sous son nom —
la colonne du nom est bornée (`.cellule-nom`), et élargir la colonne ferait
replier toutes les autres. Preuves observées : `e2e/captures/spk116-liste-tous`,
`-creation-refusee`, `-ranger-modale`, `-section-infos`, `-onglet-projet`,
`-onglet-projet-mobile`, `-suppression-confirmation`, `-suppression-faite`,
`-gestion-mobile`.

### SPK-DS-34 · Caddy et le certificat, relevés à chaque visite de la facette Routes

**Date** : 2026-09-30 · SPK-130 · `DAT.md` §18.7 · `DESIGN_SYSTEM.md` §6.8,
§6.13, §14.6, §14.7

Demandé par le responsable : à côté de « DNS ici », « Caddy ici » et « SSL ici »,
vérifiés en direct. Le 2026-09-14 en est la raison : une route affichée
« appliquée » que Caddy ne portait plus.

**Sur la ligne d'une route**, après le badge DNS, dans cet ordre — la couche
réseau, puis le proxy, puis le certificat :

| Badge | Texte | Couleur |
|---|---|---|
| Caddy servie | « Caddy ici · 302 » — le statut **relevé** | `success` |
| pile muette | « Caddy ici · pile muette (502) » | `danger` |
| route absente | « Caddy : route absente » | `danger` |
| autre cible | « Caddy → 10.77.0.16:8000 » — la cible **trouvée** | `danger` |
| non servie | « Caddy : non servie » (route désactivée, Spark sans adresse) | `neutral` |
| Caddy injoignable | « Caddy injoignable » | `danger` |
| sans réponse | « Caddy : sans réponse » | `danger` |
| certificat valide | « TLS valide · 60 j » | `success` |
| échéance proche | « TLS expire dans 9 j » | `accent` |
| invalide, absent, injoignable | « TLS invalide », « TLS absent », « TLS injoignable » | `danger` |
| joker | « TLS : joker non sondé » | `neutral` |

- une route sans TLS n'a **pas** de badge de certificat : sa pastille « sans
  TLS » (SPK-DS-31) le dit déjà ;
- le détail — émetteur et échéance, cible attendue, raison de la vérification
  **telle quelle** — va dans le titre du badge, pas dans son texte (§1.5 bis) ;
- un état que le contrat ne connaît pas retombe au neutre, « état inconnu »,
  jamais sur `undefined` (§14.7).

**La ligne du relevé**, sous le titre de la section, en `role="status"` : « Caddy
et certificats relevés à 10:42:07. », ou « Relevé de Caddy et des certificats… »
pendant qu'il se fait, ou « Caddy et certificats non vérifiés : <raison> » s'il
n'a pas pu se faire. Dans les deux derniers cas, **aucun badge** ne s'affiche :
pas l'ancien relevé comme s'il était actuel, et pas un badge par ligne pour
redire la même impossibilité (§14.6). Avec le pilote factice, la ligne ajoute :
« Sondes factices du pilote de développement : ce ne sont pas des relevés
réels. »

**« Revérifier »**, dans les actions de la section, relit DNS, Caddy et
certificats sans quitter la page ; il n'apparaît que s'il y a des routes à
relever (§14.4).

**« Réappliquer » suit le relevé** : offert quand la route n'est pas appliquée,
**et** quand Caddy ne la porte pas, ou pas vers la bonne cible — même sur une
route datée « appliquée ». C'est la pastille qui porte sa sortie (§6.8) ; le
badge « non appliquée », lui, ne s'affiche que si la date manque, parce que la
date reste exacte.

Preuves observées le 2026-09-30 : `e2e/captures/spk130-routes-diagnostic`,
`-mobile` (à 390 px, les badges se replient sous le domaine), `spk130-pile-muette` ;
et, produite par `make captures` sans être versionnée, `spk130-etats-degrades`
(route absente avec Réappliquer, autre cible, échéance proche, certificat absent).

### SPK-DS-37 · Le réseau d'un Spark : deux champs, la réservation et le plafond

**Date** : 2026-10-01 · SPK-142 · `DAT.md` §49.7, §7.6 · `DESIGN_SYSTEM.md`
§6.9 bis (curseur ou saisie), §1.5 bis, §6.27, §14.6

À la **création** et dans la modale **« Ressources »**, deux champs, dans cet
ordre :

| Champ | Ce qu'il porte | Bornes |
|---|---|---|
| « Réservation réseau » | `network_reservation_bps` (création : `network_bps`) | du minimum (10 Mbit/s) à ce que la Forge a de libre |
| « Plafond réseau » | `network_burst_bps` | du minimum à la capacité réseau de la Forge |

- l'aide de chacun tient en une ligne, et nomme ce qu'il fait — « comptée dans
  la capacité de la Forge, posée nulle part » ; « posé sur la carte du Spark » ;
  le pourquoi est au manuel (§1.5 bis) ;
- à la création, le plafond **suit** la réservation tant qu'on ne l'a pas
  touché, et cesse de la suivre dès qu'on le règle : la valeur par défaut reste
  celle d'aujourd'hui, un plafond égal à la réservation ;
- un plafond sous la réservation est **refusé par la Forge**, et le refus
  s'affiche dans la modale, près du bouton d'engagement, sans effacer la saisie
  (§6.27) ; l'écran ne le prononce pas à sa place ;
- la fiche du Spark (*Infos → Ressources*) montre **les deux**, avec ces mêmes
  libellés.

### SPK-DS-38 · Une recette ne s'écrit que sur l'aperçu de la saisie courante

**Date** : 2026-10-06 · SPK-149 · `DAT.md` §38.6.6 · `DESIGN_SYSTEM.md` §6.27,
§7.1, §9.7, §14.3 · SPK-DS-08

L'aperçu de la modale « Appliquer une recette DNS » se relit au `change` d'un
champ, donc au clic sur « Écrire la recette ». Quand le clic arrive avant
l'aperçu de la saisie courante :

- **rien n'est écrit**, et la modale le dit dans son bloc `.refus`, près du
  bouton d'engagement, `role="alert"` : « Rien n'a été écrit : l'aperçu ne
  montrait pas encore votre dernière saisie. Vérifiez-le, puis écrivez la
  recette. » C'est le rouge du SPK-DS-08 : un geste a été tenté et n'a pas eu
  lieu — le même canal que les autres refus de cette garde (« Choisissez une
  zone. ») ;
- l'aperçu se relit **sur place** ; la saisie reste dans ses champs (§7.1) ;
- le focus revient au **bouton d'engagement**, et non au premier champ comme
  à l'ouverture (§6.27) : c'est le geste à refaire une fois l'aperçu relu, au
  clavier comme à la souris (§14.3).

Le rôle d'une ligne dit ce qu'elle vise : « Ce sous-domaine répond sur cette
Forge » à côté d'un sous-domaine, « Le domaine lui-même » à l'apex seulement.
Vu en capture : « Le domaine nu est servi par ce Spark » s'affichait à côté de
`route evoliz-mcp.exemple.test`.

Preuves observées le 2026-10-06 (pile jetable, diagnostic au sens du `DAT.md`
§28.7) : `e2e/captures/spk149-apercu-relu`, `-apercu-relu-mobile`,
`-compte-rendu`, `-niveau-vide`, `-deux-niveaux-apercu`,
`-deux-niveaux-compte-rendu`.

### SPK-DS-48 · Le dépôt GitHub d'un Spark : un état relevé, une pastille qui porte sa sortie

**Date** : 2026-11-18 · SPK-178 · `DAT.md` §71.3, §71.4 · `DESIGN_SYSTEM.md` §1.3, §1.4,
§1.5, §6.8, §6.9, §6.10, §6.13, §6.22, §6.23, §9.7, §9.9, §14.3 · SPK-DS-09, SPK-DS-39

Sous « Identité du Spark », sur la facette *Clés*, une carte **Dépôt GitHub**.

- **Elle n'existe que si l'identité est présente.** Sans clé il n'y a rien à poser, et la
  carte d'identité guide déjà vers sa création ou vers le démarrage du Spark.
- **Sans jeton**, elle dit pourquoi, nomme `SPARK_GITHUB_DEPLOY_TOKEN` en monospace
  droit (l'italique de `.absence` déformait le nom), et ne rend **aucun formulaire** :
  une commande qui échouerait à coup sûr serait une commande morte (§1.4).
- **Le formulaire** : un champ « Dépôt (propriétaire/dépôt) » (aide : « Un Spark sert un
  seul dépôt. »), puis une case **« Autoriser l'écriture » décochée** (SPK-DS-39), son
  aide liée par `aria-describedby`. Le champ est un `<form>` : *Entrée* vérifie. La
  frappe ne repeint pas (§14.3).
- **L'état relevé se date** : « Relevé à HH:MM:SS » à côté du dépôt. Pendant une relecture
  l'ancien état disparaît au profit de « Lecture chez GitHub… » (§6.13) ; après un geste,
  l'écran montre l'état **relu**, jamais celui que la réponse annonçait (§1.3).
- **Quatre états, chacun avec son mot** (§1.5) : *non posée* (`neutral`), *posée · lecture
  seule* (`success`), *posée · écriture* (`accent`, l'écriture mérite l'attention sans être
  une panne), *périmée* (`danger`). La pastille *périmée* porte sa sortie sur la même
  ligne : le bouton primaire devient « Remplacer la clé périmée » (§6.8).
- **Les commandes suivent l'état** : « Poser la clé en lecture seule » (primaire) tant que
  la clé n'est pas posée, « Retirer la clé… » (secondaire) quand elle l'est. Pendant un
  geste elles restent présentes et **désactivées**, avec leur libellé en cours (§9.9).
- **Retirer se confirme, sans frappe du nom** (§6.23 : réversible). Bloc `.confirmation`
  **accent** (`confirmation--sensible`) et bouton ordinaire (SPK-DS-09), qui nomme le Spark
  et le dépôt et dit « Ce Spark ne pourra plus cloner ce dépôt. La clé peut être reposée à
  tout moment. » Le focus **entre** dans le bloc, *Annuler* le rend au déclencheur
  (§6.22). **Poser en écriture** suit la même forme, et dit « Le Spark pourra pousser sur
  ce dépôt ».
- **Le succès du geste précédent ne se lit pas sous la question suivante** : ouvrir une
  confirmation efface le message (défaut observé en capture le 2026-11-18).
- **Un geste refusé** se lit en alerte rouge, avec ce qu'il faut réparer : jeton refusé,
  permission « Administration » manquante, dépôt introuvable *ou* sans accès (GitHub ne
  distingue pas), clé déjà posée ailleurs. Un journal que la Forge n'a pas pu tenir est
  dit en avertissement : le geste, lui, est fait.
- **Responsive** : la ligne d'état passe à la suivante plutôt que de déborder ; le nom du
  dépôt se replie (SPK-DS-15). Aucun défilement horizontal à 390 px.

Preuves observées le 2026-11-18 : `e2e/captures/spk178-non-posee`, `-posee`,
`-posee-mobile`, `-retirer-confirmation`, `-ecriture-confirmation`, `-perimee`,
`-refus-un-seul-depot`, `-sans-jeton`.

### SPK-DS-39 · Une option de recette est une case, décochée tant qu'on ne la demande pas

**Date** : 2026-10-06 · SPK-153 · `DAT.md` §38.6.4 · `DESIGN_SYSTEM.md` §1.2,
§6.9, §6.10 · SPK-DS-38

Un paramètre de recette qui **ajoute des lignes** à ce qui sera écrit — le `www`
de `site-web` — est une case à cocher, rendue par le composant `.case` (§6.10 :
case de 24 px, ligne de 40 px, le libellé étend la cible) :

- elle suit le champ dont elle prolonge le sens — la case `www` vient sous le
  champ du nom —, avec son libellé et une aide d'une ligne (§6.9) ;
- elle est **décochée à l'ouverture**. Le produit ne coche pas à la place de
  l'exploitant une option qui écrirait un nom de plus (§1.2) ;
- cocher ou décocher relit l'aperçu aussitôt, à la barre d'espace comme à la
  souris. L'aperçu ajoute ou retire les lignes, et la garde du SPK-DS-38 vaut
  pour cette saisie comme pour les autres.

Dans une modale, la marge que reçoivent les cases d'un `label` de champ ne
s'applique pas à une `.case` : elle s'ajouterait à l'écart du composant et le
doublerait. Mesuré au parcours : case de 24 px, ligne de 40 px au moins, un seul
écart de 8 px.

Preuves observées le 2026-10-06 (pile jetable) : `e2e/captures/spk153-sans-www`,
`-sans-www-mobile`, `-avec-www`, `-avec-www-mobile`, `-compte-rendu`.

### SPK-DS-40 · L'aperçu du message d'alerte, sous son gabarit

**Date** : 2026-10-06 · SPK-151 · `DAT.md` §47.3.1 · `DESIGN_SYSTEM.md` §6.13,
§9.7, §14.3, §14.6

Sous le champ « Gabarit du message » de l'onglet Alertes, un bouton secondaire
**« Voir le message »**, puis la zone de l'aperçu :

| Ce que la Forge rend | Ce que la zone montre |
|---|---|
| le message | « Sur un événement d'exemple — la levée d'une protection : » puis le message, dans un bloc à chasse fixe (`fragment technique bloc-cle`), lignes repliées |
| un champ inconnu | `.avertissement` : « Champ inconnu : `x`. Ce gabarit serait refusé à l'enregistrement. » — pas un refus : rien n'a été tenté |
| un message qui n'est pas du JSON | le message, et `.avertissement` : « Ce message n'est pas un document JSON : la plupart des services le refuseront. » |
| un échec de la requête | `.refus` avec la raison |
| la lecture en cours | « Calcul du message… », `aria-busy` |

- la zone est une région `role="status"` : le message s'annonce sans voler le
  focus, qui reste sur le bouton ;
- elle se met à jour **seule**, sans repeindre le formulaire : un repeint
  effacerait le mot de passe tapé, qui n'est jamais réécrit dans la page
  (SPK-140) ;
- l'aperçu porte sur le gabarit **tapé**, pas sur celui enregistré.

### SPK-DS-41 · Le mode « Partagé plafonné » : deux champs, et un plafond qui attend le démarrage

**Date** : 2026-10-06 · SPK-152 · `DAT.md` §7.2 quater, §49.8 ·
`DESIGN_SYSTEM.md` §1.3, §1.4, §1.5 bis, §6.8 (une pastille porte sa sortie),
§6.27, §9.7, §14.3, §14.6 · SPK-DS-37

**Saisie** — à la création et dans la modale « Ressources » :

- le sélecteur de mode CPU propose « Partagé plafonné — réservation et
  plafond », après « Partagé » — un libellé plus long était coupé dans le
  sélecteur de la création (vu en capture le 2026-10-06) ;
- ce mode montre **deux** champs, dans cet ordre : « Réservation CPU » puis
  « Plafond CPU ». L'aide de chacun tient en une ligne : « garantie sous
  contention, comptée dans la capacité » ; « jamais dépassé — prend effet au
  démarrage » ; le pourquoi est au manuel (§1.5 bis) ;
- un plafond sous la réservation, ou au-delà des cœurs partagés, est **refusé
  par la Forge** (`422 quota_incoherent`) : le refus s'affiche dans la modale,
  près du bouton d'engagement, sans effacer la saisie (§6.27), comme au
  SPK-DS-37. L'écran ne le prononce pas à sa place.

**Lecture** — *Infos → Ressources* :

- la ligne CPU dit les deux valeurs : « 0,50 CPU réservés · plafond 1,50 CPU »
  — le format de toutes les valeurs CPU de la fiche ;
- quand l'usage relu dit `pending` (§49.8), une ligne s'ajoute sous les lignes
  CPU, avant la mémoire — placée après le réseau, elle se lisait avec la note
  qui le concerne (vu en capture le 2026-10-06) :
  une pastille **neutre** « en attente du démarrage » — l'état est voulu par
  qui vient de régler le plafond (§6.8) —, puis « Plafond de 1,50 CPU : prendra
  effet au prochain démarrage. En vigueur : aucun plafond. » (ou « En vigueur :
  1,00 CPU » ; « Le plafond sera retiré au prochain démarrage. » quand le mode
  n'en porte plus), en `role="status"`, puis le bouton compact **« Redémarrer
  pour l'appliquer »** sur la même ligne ;
- ce bouton est le geste « Redémarrer » de la barre de commandes, et il n'existe
  que là où celui-ci existe : un Spark protégé ou en transition n'en porte pas,
  et la barre de commandes dit déjà pourquoi (§1.4) ;
- pendant le redémarrage, la fenêtre se recharge comme pour le geste de la
  barre de commandes ; l'annonce ne disparaît que sur l'usage **relu**
  `applied` (§1.3). Le focus va alors au titre de la section Ressources
  (§14.3) ;
- cellule en marche dont le cgroup n'a pas pu être relu, et qui porte un
  plafond : « Plafond en vigueur : non relevé » (§14.6) — ni « appliqué », ni
  « en attente ». Cellule arrêtée : rien de plus, le plafond s'appliquera à son
  démarrage.

### SPK-DS-42 · Une commande d'une ligne se montre en entier, avec son bouton à côté

**Date** : 2026-10-11 · SPK-154 · `DAT.md` §44.9.8 · `DESIGN_SYSTEM.md` §1.3,
§1.5 bis, §3.1, §6.27, §9.7, §14.5 · SPK-DS-15, SPK-DS-19, SPK-DS-21, SPK-DS-24

Le bloc **« Se connecter en SSH »** de la section *Accès* rend une commande par
porte du Spark. C'est un texte fait pour être collé, comme le dossier du
SPK-DS-19, mais **d'une ligne** : la règle du repli ne lui convient pas, et
celle-ci la précise.

- **la commande est visible, pas repliée.** Le `<details>` du SPK-DS-19 évite
  qu'un pavé noie sa section ; une ligne ne noie rien, et la cacher ferait cliquer
  pour lire ce qu'on est venu chercher ;
- **une porte, une ligne de liste** (§6.19) : le compte en gras, son rôle court
  à côté — « root — administrer la cellule » —, puis la commande en
  `fragment technique` à chasse fixe (§3.1), puis le bouton. Le détail long du
  rôle n'est **pas** rendu : le manuel M6 l'explique (§1.5 bis) ;
- **la commande se replie, elle ne défile pas** (SPK-DS-15) : `pre-wrap` et
  `overflow-wrap: anywhere`. La colonne secondaire est étroite, et un défilement
  cacherait l'adresse — la fin de la ligne, donc ce qui change d'un Spark à
  l'autre ;
- **un bouton par commande**, secondaire et compact, libellé « Copier », dont le
  **nom accessible nomme le compte** : « Copier la commande SSH de root ». Deux
  boutons « Copier » indiscernables à la synthèse vocale ne disent pas lequel
  part ;
- **« copiée » sous la ligne copiée seulement**, en `.succes` `role="status"`,
  après l'accord du presse-papier (§1.3) ; le refus, en `.avertissement`, renvoie
  à la sélection de **cette** commande. Copier l'autre ligne déplace le message :
  deux « copiée » à l'écran mentiraient sur l'une des deux ;
- **l'absence de la seconde porte se nomme une fois**, sous la liste, avec les
  textes du terminal (SPK-DS-21, SPK-DS-24) — et c'est **la même fonction** qui
  les rend aux deux endroits : deux écrans qui disent la même absence la disent
  avec les mêmes mots ;
- **sans commande composable**, une phrase dit pourquoi et renvoie à l'onglet
  *Clés* ; aucune ligne vide, aucun bouton qui copierait rien (§1.4) ;
- un lien vers **M6 — Se connecter** clôt le bloc : la clé à accorder, le rebond
  et le choix de la porte s'y expliquent, pas ici.

Vu en capture le 2026-10-11 et corrigé : la ligne du renvoi disait « ouvre ces
portes » sous un Spark qui n'en a qu'une. Preuves observées :
`e2e/captures/spk154-acces-rootless`, `-copiee`, `-mobile` (390 px),
`-enracine` ; manuel `m6-connexion`. Une commande de rebond réelle
(`ssh -J compte@forge:2222 spark-docker@…`, 58 caractères) se replie sur trois
lignes à 390 px et deux à 1440 px, bouton en place, sans défilement de page.

**L'identifiant du Spark dans la commande (SPK-212, 2026-12-15).** Chaque commande
porte `-o HostKeyAlias=spark-<id>` (`DAT.md` §81) : l'identifiant de registre
atteint donc l'écran. Ce n'est pas l'écart que le §3.1 interdit — un identifiant
interne **affiché pour lui-même** — : il fait partie du code à copier, sans lequel la
commande retiendrait la clé d'hôte sous une adresse partagée. Il n'est ni isolé, ni
libellé, ni expliqué à l'écran ; le manuel M6 l'explique (§1.5 bis). La commande
s'allonge d'environ 45 caractères : observée en capture le 2026-12-15
(`spk154-acces-rootless`, `-copiee`, `-mobile`, `-enracine` ; manuel `m6-connexion`),
elle se replie sur deux ou trois lignes à 1440 px comme à 390 px, sans défilement,
bouton en place, « copiée » sous la seule ligne copiée.

### SPK-DS-43 · Une émission en échec se lit sous sa route, avec ses dates

**Date** : 2026-10-11 · SPK-156 · `DAT.md` §18.9 · `DESIGN_SYSTEM.md` §1.5 bis,
§3.1, §6.13 (un état relevé se date), §14.6 · SPK-DS-08, SPK-DS-17, SPK-DS-34

Le badge « TLS absent » (SPK-DS-34) dit qu'aucun certificat n'est servi. Quand
Caddy a échoué à l'émettre, la ligne de la route porte en plus, **sous** ses
badges et ses boutons, un bloc `.avertissement` (accent) : c'est un défaut que le
produit **constate**, pas un geste refusé (SPK-DS-08) — jamais le rouge.

Le bloc dit, dans cet ordre, une ligne par fait, et rien qui ne soit relu :

1. « Émission du certificat en échec depuis 15:19:14 — dernière tentative à
   15:22:59, prochaine vers 15:24:59. » La prochaine n'est écrite que si Caddy
   l'a annoncée. Une date d'un autre jour porte son jour ;
2. « L'autorité a joint 163.172.156.76 (dernière validation refusée à
   15:20:48). » — l'adresse en chasse fixe (§3.1), une seule fois même si deux
   validations l'ont jointe, datée par la plus récente : elle peut venir d'une
   tentative antérieure à la dernière ; rien si l'erreur ne commence pas par une
   adresse ;
3. « Let's Encrypt a limité ce nom jusqu'à 15:31:41 (limite de débit). » quand
   l'erreur la plus récente porte une limite — au passé composé, vrai avant
   comme après l'échéance ;
4. l'erreur de chaque émetteur, **telle quelle**, en `fragment technique`,
   repliée (`overflow-wrap: anywhere`, SPK-DS-17) — c'est un texte de tiers, et
   un JSON d'un seul tenant ;
5. un renvoi à **M7 — Quand le certificat ne vient pas**. Le pourquoi et le
   geste à faire vivent là (§1.5 bis) : la même phrase à l'écran mentirait dès
   que la cause changerait.

- aucun bouton dans le bloc : aucun geste de la console ne lève une validation
  manquée ni une limite de débit, et *Réappliquer* ne s'y ajoute pas (§1.4) ;
- un bloc **daté** : sans « dernière tentative à … », un échec d'hier se lirait
  comme l'état d'aujourd'hui (§6.13) ;
- pendant un relevé ou quand il a échoué, le bloc ne s'affiche pas, comme les
  badges (SPK-DS-34) ;
- un journal d'émission **illisible** se dit une fois, sur la ligne du relevé :
  « Journal d'émission de Caddy illisible : <raison>. » (§14.6) — jamais un bloc
  par route, et jamais le silence qui se lirait « aucun échec ».

**Date** : 2026-10-01 · SPK-139 · `DESIGN_SYSTEM.md` §7.1 (la raison du refus
près de l'action concernée), §9.7, §6.22, §14.3

Constaté le 2026-09-23, arbitré le 2026-10-01 : dans la section Routes, un refus
de **« Retirer la route »** ou de **« Réappliquer »** était rangé sous la modale
« Routes publiques », fermée à ce moment — le geste échouait sans un mot.

- le refus se rend **dans la ligne de la route** où le geste a été fait, sous
  ses badges et ses boutons, en bloc `.refus` avec `role="alert"`, le message du
  serveur **tel quel** ;
- *Réappliquer* refait l'application de toutes les routes, mais son refus se
  lit sous la ligne où l'on a cliqué : c'est là que l'on regarde ;
- après le refus, le focus revient au bouton de la ligne qui a lancé le geste
  — « Retirer » quand la confirmation s'est refermée, « Réappliquer » sinon ;
- la modale « Routes publiques » garde son propre refus, celui de la
  déclaration : les deux ne se partagent plus un panneau ;
- aucune ligne ne porte le refus d'une autre.

### SPK-DS-35 · « Recréer » : un cinquième geste, destructif, et seulement là où il a un sens

**Date** : 2026-09-30 · SPK-132 · `DAT.md` §37.7.5 · `DESIGN_SYSTEM.md` §6.23,
§14.4, §14.5 · SPK-DS-09

Le conteneur ouvert dans l'onglet Docker porte un cinquième geste, *Recréer*.
Trois règles, chacune tirée d'une règle déjà écrite :

- **il est destructif** (SPK-DS-09) : il supprime le conteneur avant de le
  refaire, et ce qui avait été écrit hors des volumes est perdu. Son bouton, sa
  confirmation et son bouton d'engagement sont rouges, comme ceux de *Tuer*. La
  confirmation nomme le conteneur, le fichier de composition d'après lequel il
  est refait, la relecture des deux fichiers d'environnement et la perte ;
- **il n'est rendu que sur un conteneur créé par Compose** (§14.4) : sur un
  conteneur lancé par `docker run`, il n'aurait aucune définition d'où le
  refaire. Ce n'est pas un bouton désactivé (§9.9 vaut pour un geste qui existe
  et qui attend) : il n'existe pas pour ce conteneur. L'inspection dit en une
  ligne pourquoi, pour qu'on ne le cherche pas (§14.5) ;
- **il est offert que le conteneur tourne ou non**, contrairement à *Redémarrer* :
  recréer un conteneur arrêté le recrée et le démarre, et la confirmation le dit.

Sous gel, il est présent et désactivé avec les quatre autres (§37.7.3).

Preuves observées le 2026-09-30 : `e2e/captures/spk132-recreer-confirmation`
(la confirmation rouge qui nomme le fichier), `-fait`, `-refus` (Compose rendu
tel quel), `-mobile` (les quatre gestes tiennent sur une ligne à 390 px), et
l'illustration `docs/manuel/images/m8-docker-recreer.png`.

### SPK-DS-54 · Les onglets « SLA » et « Santé » de la Forge : des chiffres qui se lisent d'abord, des liens qui mènent au geste

Date : 2026-11-19 · `docs/DAT.md` §76 · `docs/DESIGN_SYSTEM.md` §1.5, §5.2, §6.13, §6.14, §8.1, §9.3, §14.5, §14.6 ·
SPK-DS-32 (le patron de l'index), SPK-DS-50, SPK-DS-51.

**Deux destinations de la Forge, des liens dans la barre d'onglets** (§5.2) : « SLA » puis « Santé », après « Supervision ».
Chacune est une carte `h2` qui porte, dans l'ordre : une phrase qui dit ce qui est lu ; la **synthèse** ; le **tableau** ;
les **Sparks sans** ; la **date de lecture** et « Relire ».

**La synthèse** est une liste de paires terme / valeur (`dl`, §6.4), pas une rangée de tuiles décoratives : un **chiffre** en
police technique à tabulaires, et son **terme** en toutes lettres. Quand le compte porte un état, **la pastille EST le terme** —
le mot et la couleur ensemble (§1.5), sans répéter le libellé à côté d'elle (défaut vu à la capture du 2026-11-19 : « En échec »
écrit deux fois). La taille cumulée des instantanés s'écrit **à côté** du chiffre. Ordre : d'abord ce qui est préoccupant. Un chiffre à **zéro reste affiché** : « 0 en panne » est
une information, pas un bruit (§14.6) ; en revanche la synthèse d'un parc **sans SLA ni sonde** ne montre pas une rangée de
zéros — elle dit l'absence (§14.5).

- **SLA** : « SLA programmés », puis « En échec » (`danger`), « Actifs » (`success`), « Suspendus » (`neutral`), puis « Instantanés
  tenus » avec leur taille cumulée — « taille inconnue » et non « 0 o » quand une taille manque (§14.6).
- **Santé** : « Sondes », « Sparks surveillés », puis « En panne » (`danger`), « Instables » (`accent`), « Jamais relevées »
  (`neutral`), « Arrêtées » (`neutral`), « Saines » (`success`), « Suspendues » (`neutral`) — les **mêmes pastilles et mots**
  que la facette d'un Spark (SPK-DS-51, `ETATS_SANTE`), jamais une seconde table de correspondance.

**Le graphe de la charge de la semaine** (onglet SLA seulement, entre la synthèse et le tableau ; DAT §76.3 bis). Un `h3`
« Charge de la semaine » et une phrase qui dit **ce qui est compté** : « Prises d'instantanés prévues par tranche de 15
minutes, du lundi au dimanche, en UTC. » Puis un SVG, `role="img"`, au `viewBox` fixe de **672 × 64** :

- **672 colonnes d'un pixel**, une par tranche, du lundi 00:00 au dimanche 23:45, de la hauteur de leur charge rapportée au pic
  de la semaine (une tranche à zéro ne dessine rien) ; une seule série, une seule couleur — `--color-brand` — donc **pas de légende**
  (le titre nomme la série), et pas de couleur qui porte une information que le texte ne dit pas (§1.5) ;
- **le pixel reste un pixel** : le SVG s'étire en largeur par CSS, et les colonnes sont tracées en `shape-rendering: crispEdges`
  pour qu'une tranche chargée ne s'efface pas à l'agrandissement. Sous 768 px le graphe **défile dans son propre conteneur**
  (§8.1, indice « Le graphe défile horizontalement. ») plutôt que de comprimer 672 colonnes en moins de 400 pixels ;
- **sept graduations**, une par jour, aux minuits, étiquetées « Lun » … « Dim » ; l'axe vertical n'a que son **pic**, écrit
  (« Pic : 3 prises ») ; la grille reste recessive (§2.4, `--color-border`) ;
- **un survol** : le pointeur sur le graphe lit la tranche dessous — « Mardi 02:00 – 02:15 UTC · 2 prises · alpha, bravo » —
  dans une ligne `aria-live="polite"` sous le graphe, jamais dans une info-bulle qui disparaîtrait au clavier. Quitter le graphe
  rend la phrase d'invite ;
- **l'équivalent textuel est toujours là** : une liste ordonnée des **cinq tranches les plus chargées** (jour, horaire UTC,
  nombre de prises, Sparks nommés). Le SVG porte un `aria-label` qui résume (« 14 tranches chargées sur 672, pic de 3 prises »)
  et renvoie à cette liste ;
- **états** (§6.13, §14.6) : sans aucun SLA qui prend, l'absence est dite — « Aucune prise n'est planifiée cette semaine » — et
  le graphe n'est **pas tracé** (672 colonnes vides ne sont pas une information) ; pendant une relecture, l'ancien graphe n'est pas
  conservé ; une lecture qui échoue ne trace rien.

**Le tableau** est un vrai `table` (§6.14) dans `.tableau-defilant`, qui défile dans son propre conteneur et le dit (§8.1). Une
ligne par SLA ; **une ligne par sonde** pour la santé, le Spark répété en première colonne `th scope="row"`. **Ordre :
le plus préoccupant en tête.** Colonnes — SLA : Spark · État · Fréquence · Dernière prise · Prochaine prise · Rétention · Tenus ;
Santé : Spark · Sonde · État · Dernier relevé · Échecs · Frise. La frise est celle du SPK-DS-51 (ronds pleins et croix, avec son
équivalent textuel). Un motif d'échec se lit sous l'état, tel que le serveur le donne (§1.3).

**Deux liens par ligne, et seulement eux** (§6.14, « seul l'élément concerné est un lien ») : le **nom du Spark** mène à sa
fenêtre, et un **second lien dont le texte nomme la facette** — « Ouvrir les instantanés de {nom} », « Ouvrir la santé de
{nom} » — mène à `#/sparks/{nom}/instantanes` ou `#/sparks/{nom}/sante`. La ligne entière n'est pas cliquable : deux
destinations, donc aucune ligne-lien. Le nom accessible du second lien porte le nom du Spark (§10.2, plusieurs éléments).
La cible interactive atteint `--size-target`.

**Aucun bouton de geste** : ni « Programmer », ni « Suspendre », ni « Ajouter une sonde » — le geste vit dans la fenêtre du
Spark (DAT §76.2). Les Sparks sans SLA / sans sonde sont **nommés**, chacun un lien vers la facette où l'on en pose un.

**États** (§6.13) : *chargement* — « Lecture… » en `role="status"` `aria-busy`, et l'ancien contenu **n'est pas conservé** ;
*erreur* — le motif dans un bloc `role="alert"` (jamais « aucun SLA ») ; *vide* — « Aucun SLA n'est programmé sur cette Forge »
/ « Aucune sonde ne surveille cette Forge », avec les Sparks nommés dessous ; *partiel* — pas de cas : la lecture est celle du
registre, entière ou refusée.

**La date** : « Lu à HH:MM », en police technique. **« Relire »** : bouton `bouton`, désactivé pendant la lecture, le focus
lui est rendu s'il venait de lui (§14.3). Aucune actualisation en tâche de fond.

**Responsive.** Sous 768 px, la synthèse passe en une colonne et le tableau défile dans son conteneur avec son indice
« Le tableau défile horizontalement. » ; aucune information n'est masquée sans autre accès.

**Accessibilité.** Tout se fait au clavier : onglets (liens), liens de ligne, « Relire ». Les titres ne sautent pas de niveau
(§9.3). Une relecture annonce le résultat en `role="status"`. Aucun état ne repose sur la couleur seule.

### SPK-DS-55 · L'aperçu du SLA : le taux d'occupation de chaque prise, et un horaire qui se recalcule

Date : 2026-11-19 · `docs/DAT.md` §74.14 · `docs/DESIGN_SYSTEM.md` §1.5, §6.27, §14.3, §14.6.

**Sous chaque prise du survol, une barre.** Une jauge fine (`.charge`, `role="img"`, un équivalent texte en `aria-label`) dont la
largeur est le **taux d'occupation** de la tranche de 15 minutes, et **à côté, la phrase** : « aucune autre prise dans cette
tranche (00:00–00:15 UTC) » ou « 2 autres prises dans cette tranche : crm-production, gram · 100 % ». Le nombre et les noms sont le
texte : **la couleur ne porte jamais seule** (§1.5). La barre est en **bleu primaire** (`--color-brand`), jamais en rouge — une
collision est un fait, pas un refus du serveur (SPK-DS-08) —, sur un fond neutre.

**Une légende, une fois**, sous la liste : « Taux d'occupation : la part de la tranche de 15 minutes la plus chargée de la semaine
que remplissent les prises des autres Spark (sans celle-ci). » — ce que 100 % veut dire, et ne veut pas dire (pas « saturé »).

**« Calculer un autre horaire ».** Un bouton **ordinaire** (`.bouton`) sous l'aperçu, qui ouvre **dans le flux** de la modale deux
champs numériques, **Heure (UTC)** et **Minute**, et le bouton **Calculer** (§6.27 : pas de modale dans la modale). La zone se met à
jour **sur place** : ni repeinture de la modale, ni perte du focus (§14.3). Le bouton d'ouverture garde `aria-expanded`. Une valeur
hors bornes affiche son refus **sous les champs**, en `role="alert"`, sans appel au serveur. Une phrase dit ce que fait le geste :
« remplace la minute et l'heure ; une fréquence plus fine qu'un jour devient quotidienne ».

**États.** Calcul en cours : « Calcul de l'aperçu… » (déjà là) ; aucun autre SLA sur la Forge : chaque prise dit « aucune autre
prise », la légende reste (le zéro est un vrai zéro, §14.6) ; erreur du serveur : le refus de l'aperçu, inchangé.

### SPK-DS-56 · Les sondes standards : un bouton qui dit d'avance ce qu'il pose

Date : 2026-11-19 · `docs/DAT.md` §77 · `docs/DESIGN_SYSTEM.md` §1.3, §1.4, §6.22, §6.24, §9.7, §14.3, §14.4 · SPK-DS-51.

**Le bouton.** Dans la section « Santé » d'un Spark, **dans le même groupe que « Ajouter une sonde »** : **« Ajouter les sondes
standards (N) »**, secondaire, où N est ce que le serveur **ajouterait** (`to_add`). Il **nomme son effet** par son compte ; il ne dit pas
« Ajouter par défaut ». Il **n'existe que s'il y a quelque chose à ajouter** (§14.4) : à zéro il disparaît, et la section écrit « Les
sondes standards sont toutes posées. » (une absence utile se nomme, §14.5).

**Ce qu'il pose se lit AVANT le clic.** Sous le groupe, un repli `details` (« Ce que les sondes standards vont poser ») liste **chaque**
sonde à ajouter : son nom en police technique, sa phrase (« Occupation du disque : en échec à 90 % ou plus »), sa cadence et son seuil
en clair, et **sa commande exacte** en `.technique`, **jamais résumée** — le propriétaire autorise l'exécution répétée (DAT §75.5). Les
sondes **indisponibles** (« `docker` : Docker n'est pas activé sur ce Spark ») sont dites sous la liste, avec leur raison.

**Pas de confirmation** : le geste est réversible, et son contenu est montré d'avance (§6.22, §6.24).

**Après le geste.** Une phrase `role="status"` au-dessus de la liste, **relue du serveur** (§1.3) : « 4 sondes standards ajoutées : disque,
memoire, cpu, docker. » ; avec des sondes déjà présentes : « 2 ajoutées : cpu, docker. Déjà posées, laissées telles quelles : disque,
memoire. ». Comme le bouton disparaît, **le focus passe à cette phrase** (§14.3). Un refus du serveur (Spark protégé) s'affiche en alerte
au même endroit, mot pour mot.

**Accessibilité.** Tout se fait au clavier ; le repli est un `details` natif ; l'état n'est jamais porté par la couleur seule.

### SPK-DS-56 · La sauvegarde externe : un état vide qui offre, une modale qui enchaîne saisie → rapport → clé, un rapport en liste

**Date** : 2026-11-28 · **Règles communes appliquées** : §1.3 (pas de succès simulé), §1.5 (la couleur ne porte pas seule), §6.13
(états d'une vue), §6.22 et §6.23 (confirmation dans le flux), §6.27 (modale limitée à une section), §8.1 (aucun contenu essentiel
masqué), §14.6 (mesure indisponible) · `docs/DAT.md` §67.10 · `docs/manuel/M15-sauvegarde-externe.md`

**Où.** Forge, onglet **Sauvegarde** (le titre de la page reste « Sauvegarde externe » : comme *Alertes* / « Alerte hors bande », l'onglet
est court pour que la dernière entrée de la barre ne sorte pas de l'écran à 1440 px — MESURÉ sur la première capture, où *Journal*
était rogné). Sans destination, **une seule commande** : « Configurer la destination ». Configurée, trois sections titrées — **État**,
**Destination**, **Clé de sauvegarde** — chacune avec ses commandes ; la fenêtre de gestion complète (Sparks sauvegardés, Travaux,
récupération) est celle de SPK-165.

**Le rapport de vérification est une LISTE, pas un tableau.** Un tableau à trois colonnes (contrôle, résultat, détail) rejetait le
détail — la seule colonne qui explique — hors de l'écran à 390 px, derrière un défilement que rien ne signalait. Chaque vérification est
un élément de liste : code, titre, verdict en toutes lettres, cause typée, puis le message, « À faire », et le message du S3
**replié** (`details`). **Dans la modale**, où douze lignes noieraient celle qui explique le refus, on ne garde que les échecs et les
avertissements, et l'on **compte** le reste (« 10 autres vérifications : OK, non vérifiables ou non exécutées »).

**La modale enchaîne trois étapes dans la même surface** (§6.27 : une modale n'en ouvre pas une autre) : la **saisie**, le **rapport**
(un refus du serveur reste DANS la modale, la saisie aussi, la clé secrète et les mots de passe jamais), puis la **clé**. La clé est
affichée dans un **champ multiligne en lecture seule**, en **chasse fixe** : un champ d'une ligne la rognait (la quatorzième partie
manquait alors qu'on doit la copier entière), et une valeur comparée caractère par caractère est en police à chasse fixe (§3.1). Le champ
dit d'où vient la valeur (§6.9), et la modale dit qu'elle n'est montrée qu'**une fois**.

**Le mot de passe est demandé à chaque geste, jamais retenu** — sauf, en mémoire de la page, le temps de l'étape « clé » qui suit
immédiatement une configuration. « Afficher la clé » est en deux temps : le mot de passe, puis la clé et **« Fermer »** seul (il n'y a plus
rien à engager, §6.27).

**La désactivation se confirme dans le flux** (un bloc sous la commande, qui nomme la conséquence), puis ouvre le geste gardé. Réactiver
et vérifier n'ont pas de confirmation : l'un revérifie avant de rétablir, l'autre ne détruit rien (§6.24).

**Les avertissements durent tant que leur cause dure** (SPK-DS-10) : accent, `role="status"`, jamais rouge — *À finaliser*, *Transport non
chiffré*, *Aucun canal d'alerte n'est actif* (qui n'est dit que si la lecture des canaux a réussi : non lue, l'écran ne prétend ni
l'un ni l'autre, SPK-DS-26 ; et le critère est ce qui **veille** réellement, pas ce qui est enregistré). Une destination **dégradée** dit
sa cause, son remède et depuis quand — jamais une pastille rouge seule.

**Accessibilité.** Tout se fait au clavier (le parcours E2E ouvre, saisit et valide « Vérifier maintenant » sans souris) ; le focus entre
dans le premier champ modifiable et revient à la commande qui a ouvert la modale, retrouvée par son type ; les états portent leur
libellé ; aucun débordement horizontal à 390 px (assertion de mesure dans le parcours).

### SPK-DS-57 · La marque « Sauvegarde externe » d'un instantané : une icône et un mot, quatre états, un détail dans le flux

**Date** : 2026-11-28 · **Règles communes appliquées** : §1.2 (l'écran n'est pas l'autorité), §1.3 (pas de succès simulé), §1.5 (la couleur
ne porte pas seule), §6.8 (pastilles), §6.13 (chargement, erreur), §6.22 (le détail vit dans le flux), §8.1, §10 (Lucide) · SPK-DS-29
(jamais de vert par anticipation), SPK-DS-26 (un texte que le produit ne vérifie pas le dit) · `docs/DAT.md` §67.8 ·
`docs/manuel/M9-instantanes.md`

**Où.** Dans la ligne de chaque instantané de l'onglet *Instantanés* d'un Spark, entre la date et le groupe d'actions : un **bouton**
(`bouton bouton--compact`) qui porte une **icône Lucide** (coche, croix, cercle en rotation ; trait de 2 px, 14 px, `aria-hidden`) ET un
**libellé** (*Sauvegardé*, *Non sauvegardé*, *Sauvegarde en cours*, *Destination en panne*). La teinte renforce, elle ne porte jamais :
vert `success-soft` pour le seul *Sauvegardé*, rouge `danger-soft` pour les deux croix, neutre pour *en cours* — **jamais de vert par
anticipation**. L'état déplié se voit par un **contour** (`aria-expanded="true"`), pas par une couleur de plus. Le nom accessible dit de
quoi il s'agit (« Sauvegarde externe de l'instantané avant : sauvegardé ») et contient le libellé visible.

**L'écran ne calcule aucune marque.** Elle vient du service (`GET /v1/sparks/{nom}/backup`) : une marque verte exige un manifeste, que seul
le service peut constater. Rien ne s'affiche tant que la destination n'est pas finalisée ; chargement et erreur se **disent** (l'erreur
ajoute que les instantanés ne disent rien de leur sauvegarde plutôt que de laisser croire qu'il n'y en a pas).

**Le détail se déplie dans le flux**, sous la ligne, pleine largeur, sur le fond neutre des lignes survolées (§6.22 : ni voile ni piège de
focus). *Sauvegardé* : génération, date, taille chiffrée, clé, puis **Vérifier** ; *Non sauvegardé* : la raison en clair (planifié, échec avec
sa cause typée et le message du serveur tel quel, attente de place, pris pendant une sauvegarde, destination désactivée, aucune demande),
puis **Sauvegarder maintenant** et la phrase qui dit que ce geste couvre **le Spark entier**, pas l'instantané seul ; *en cours* : l'étape et,
si connus, les octets envoyés — **jamais un pourcentage**, et l'écran dit pourquoi ; *destination en panne* : la cause, depuis quand, le lien
vers l'état de la destination. Un geste dit son issue **à côté de lui** (`role="status"` pour un succès, `role="alert"` pour un refus), et
l'écran **relit** ensuite le service : aucune marque n'est changée par optimisme.

**« Vérifier »** rend le rapport en **liste** (SPK-DS-56) — G1 à G5, verdict en toutes lettres, cause, « À faire ». Quand il constate un écart,
la marque **reste verte** (le registre tient la sauvegarde pour valide) et le détail le **dit** : un vert qui contredirait le rapport sans
explication serait un faux (§1.3).

**La coche globale** vient sous le titre de la section : *À jour* (succès), *En retard : N instantanés non sauvegardés* ou *Jamais
sauvegardé* (accent — un risque, pas une panne), *Rien à sauvegarder : aucun instantané* (neutre : un Spark sans instantané n'est pas « à
jour »). Une destination dégradée ou désactivée se dit juste dessous, avec le lien.

**Accessibilité.** Tout se fait au clavier (le parcours E2E ouvre une marque par Entrée, ferme le détail par Entrée sur *Fermer*, et le focus
**revient à la marque**). La progression se lit en `aria-live="polite"`. L'icône tournante de *en cours* ne tourne que si l'utilisateur n'a pas
demandé moins de mouvement (`prefers-reduced-motion`). À 390 px les marques passent à la ligne avec leur actions, sans défilement horizontal.

**La destruction lit les marques (livraison C).** Dans la confirmation de suppression (§6.22, §6.23, rouge doux), sous la conséquence, un bloc
**Sauvegarde externe** : la perte dite en une phrase (« N instantanés ne sont pas sauvegardés hors de la Forge : détruire ce Spark les perd »),
la liste des instantanés avec leur marque **en lecture seule** — la même icône et le même mot que dans l'onglet, sur fond clair pour rester
lisibles dans le bloc rouge —, puis, s'il en manque, **Prendre un dernier instantané et le sauvegarder**, un bouton ordinaire (il ne détruit
rien) suivi de « Un geste à part : il ne détruit rien, et la suppression reste à engager ensuite ». Sa progression se dit **à côté du geste**
(`role="status"` `aria-live="polite"`, puis `role="alert"` en cas d'échec), le bouton est désactivé pendant le geste et revient après un échec.
**Le geste destructif ne change pas** : le nom frappé, un bouton désactivé tant qu'il ne correspond pas — engageable quoi que dise la
sauvegarde (chargement, erreur de lecture, échec : la suppression n'est jamais bloquée). La frappe survit à une repeinture, et le focus, à la fin
du geste, va au champ du nom (succès) ou au geste (échec) sans voler un focus déjà posé. Rien n'est rendu tant que la destination n'est pas finalisée.

**Le message de sortie** (en tête de la liste des Sparks, carte, `role="status"`, bouton **Fermer**) dit « « nom » a été supprimé », puis **nomme la
dernière sauvegarde** du Spark détruit — date, génération, taille chiffrée, instantanés — ou « aucune sauvegarde externe » quand la destination existe,
puis **offre de la récupérer** (*Récupérer ce Spark*, SPK-DS-59 ; rien quand il n'y a rien à récupérer : jamais une commande morte, §1.4). Il ne survit pas à la navigation.

**Écarts constatés à la capture et corrigés** : les liens du détail héritaient du bleu du navigateur (désormais la teinte de marque), l'état
déplié ne se voyait que par la présence du bloc ; dans la confirmation, `.confirmation p { margin: 0 }` écrasait l'espacement des frères
(une grille avec `gap` à la place) ; la liste des instantanés de la page ne montrait pas l'instantané qui venait d'être pris par le geste
(relue avec l'état) ; le focus tombait sur `<body>` quand le bouton désactivé disparaissait.

Preuves observées : `e2e/captures/spk164-instantane-destination-en-panne.jpg`, `-planifie`, `-en-cours`, `-verifie`, `-verifie-mobile`, `-ecart`, `-nom-long-mobile`, `spk164-suppression-manque` (et `-mobile`), `-sauvegarde`, `spk164-sortie-suppression` (et `-mobile`), `-sortie-sans-sauvegarde`.

### SPK-DS-58 · La fenêtre de gestion de la sauvegarde externe : cinq sections qui se disent seules, une liste de blocs, une purge dans le flux

**Date** : 2026-11-29 · **Règles communes appliquées** : §1.2 (l'écran n'est pas l'autorité), §1.3 (pas de succès simulé), §1.5 (la couleur ne porte pas seule), §6.13 (états d'une vue),
§6.19 (liste administrable), §6.22 et §6.23 (confirmation dans le flux, frappe du nom), §6.27 (une fenêtre, des sections, une modale par commande de section), §8.1 (aucun contenu essentiel masqué),
§14.3 (le focus ne se perd pas) · SPK-DS-10 (l'avertissement dure tant que sa cause dure), SPK-DS-17 (le message du S3, replié), SPK-DS-26 (un texte que le produit ne vérifie pas le dit), SPK-DS-56,
SPK-DS-57 · `docs/DAT.md` §67.10 · `docs/manuel/M15-sauvegarde-externe.md`

**Les cinq sections**, des cartes titrées (`h2`) sur la page de l'onglet, dans l'ordre de la spécification : *État*, *Sparks sauvegardés*, *Travaux*, *Réglages* (l'ancienne *Destination*, qui gagne le **plafond de
débit**), *Clé de sauvegarde*. **Chacune se charge, se vide et tombe en erreur SEULE** (§6.13) : les deux qui lisent le S3 se chargent après la peinture, l'une qui échoue n'efface pas l'autre, et **une
erreur de relecture garde la dernière lecture datée** et la montre sous l'alerte — jamais une section vide à la place d'une lecture qu'on avait.

**Sparks sauvegardés : une LISTE de blocs, pas un tableau.** Un tableau (Spark, présence, couverture, dernière génération, générations, retenus, gestes) rejetait hors de l'écran, à 390 px, le détail — la
seule colonne qui explique. Chaque Forge est un `h3` (« Cette Forge : … », « Une autre Forge : … », son identifiant en police technique) ; chaque Spark un bloc séparé par un filet : son nom, **présent ici** (neutre) ou
**absent d'ici** (accent — un fait à connaître, pas une panne), sa **couverture en texte** (*À jour* en succès, *En retard : N instantanés* et *Jamais sauvegardé* en accent), ses paires terme / valeur (dernière
sauvegarde, générations, octets retenus), puis ses générations dans un `details` (replié par défaut, son état retenu à travers une repeinture) : la **dernière**, l'**ancienne conservée** avec « Porte seule : … — retient … »,
l'**incomplète** « sans manifeste » (danger, jamais comptée), le résultat d'une vérification en profondeur (conforme en succès, écart en danger, daté). **Le bandeau** « N Sparks sauvegardés ne sont pas sur cette Forge »
est un avertissement d'accent (`role="status"`, SPK-DS-10) qui **offre de les voir** (*Voir les Sparks absents* : le focus va au premier *Récupérer*, SPK-DS-59) — il ne promet plus rien, il offre. Les Sparks d'**une autre Forge** se lisent sans geste, et
l'écran dit pourquoi (« une Forge ne purge que ses propres sauvegardes »).

**La purge se confirme DANS LE FLUX, sous le Spark visé** (§6.22 : ni voile ni piège de focus) : un bloc `confirmation` qui **nomme ce qui disparaît** — le nombre de générations, « le manifeste, puis l'export », « il n'y a pas
de corbeille », et **les instantanés qui ne seront plus sauvegardés nulle part** (ceux qu'aucune génération restante ne porte ; ou « rien ne devient introuvable ») —, dit qu'**aucune autre sauvegarde n'est redemandée**,
puis **la frappe du nom** (§6.23 : irréversible, objet confondable, nom court — le bouton reste désactivé, présent, et l'aide dit pourquoi, annoncée en `role="status"`) **et le mot de passe** de la sauvegarde. **L'écran n'est
qu'une aide** : le serveur refuse l'un et l'autre (`403`, `422`). Un refus reste DANS la confirmation, mot pour mot, en `role="alert"` ; la **frappe survit** à une repeinture, **le mot de passe n'est jamais retenu ni
rendu** (le champ revient vide). Pendant une confirmation de purge, **aucune relecture silencieuse ne repeint** la page : elle effacerait le mot de passe en cours de frappe. Le focus entre dans le champ du nom, et
revient au geste à l'annulation.

**Travaux** : trois listes sous `h3` — *En cours* (étape et octets **envoyés** ou **lus**, `aria-live="polite"`, **jamais un pourcentage**), *En attente* (heure, essais, dernière cause en clair ET typée, **« Réessayer maintenant »**
pour une sauvegarde seulement — une vérification se redemande, elle ne se réessaie pas), *Issues récentes* (réussie ou échec en pastille ET en texte, cause, message du serveur tel quel, prochaine tentative). Un geste dit son issue
à côté de lui. La section se relit toute seule (3 s tant qu'un travail court ou est dû dans la minute, 15 s sinon) et ne repeint que si quelque chose a changé.

**Réglages** : « Plafond de débit » dit *Illimité — l'envoi prend tout le lien qu'il trouve* ou *N Mbit/s — tenu dans l'envoi, dès la génération suivante* ; « Modifier le plafond de débit » ouvre une **modale limitée à cette
section** (§6.27 : le premier champ reçoit le focus, le mot de passe est demandé, le refus reste dans la modale), qui dit ce que le réglage ne fait pas : **ne notifie personne**.

**Accessibilité.** Tout se fait au clavier ; les boutons de génération portent un nom accessible qui nomme la génération et le Spark ; l'état des vérifications et des travaux est annoncé poliment ; l'icône n'est jamais seule.
**Responsive** : les blocs passent à la ligne, sans défilement horizontal de la page (les identifiants de génération se coupent, `overflow-wrap: anywhere`).

Preuves observées : `e2e/captures/spk165-fenetre-sauvegarde.jpg` (et `-mobile`), `spk165-verifications.jpg`, `spk165-purge-confirmation.jpg`, `spk165-apres-purge.jpg`.

### SPK-DS-59 · La récupération : une modale limitée à la section, trois étapes dans la même surface, trois portes, un engagement qui se désactive à la frappe

**Date** : 2026-11-29 · **Règles communes appliquées** : §1.2 (l'écran n'est pas l'autorité : le serveur rejoue les onze contrôles), §1.3 (pas de succès simulé), §1.4 (pas de commande morte), §1.5 (la couleur ne porte pas seule), §6.9 (champs), §6.13 (états d'une vue), §6.22
(confirmation dans le flux), §6.27 (une modale limitée à une section, qui n'en ouvre pas une autre), §9.7, §9.9 (une action indisponible dans un état connu reste visible et dit pourquoi), §14.3 (le focus ne se perd pas), §3.1 (chasse fixe) · SPK-DS-08, SPK-DS-10, SPK-DS-17, SPK-DS-26, SPK-DS-56,
SPK-DS-58 · `docs/DAT.md` §67.11 · `docs/manuel/M15-sauvegarde-externe.md`

**Trois portes, UNE fenêtre.** « Récupérer » est une commande de la section *Sparks sauvegardés*, donc une **modale limitée à cette section**, dont le sujet tient en une phrase : récupérer UN Spark. (1) Le bouton de chaque Spark qui a une sauvegarde **complète** (*Récupérer*, ou *Récupérer une copie* s'il est
déjà là : le bouton dit ce qui se passe ; aucun bouton sans sauvegarde complète). (2) Le **message de sortie d'une destruction** : *Récupérer ce Spark*, un clic, mène à l'onglet *Sauvegarde* avec la modale déjà ouverte sur ce Spark — elle s'ouvre quand l'inventaire est lu, et un Spark que le S3 ne rend pas n'ouvre
**rien** : l'écran le dit. (3) Le **bandeau**, qui offre *Voir les Sparks absents* (le focus va au premier *Récupérer* d'un Spark absent, la cible est amenée dans la fenêtre).

**Trois étapes dans la même surface** (le titre, « Récupérer « nom », est le nom accessible) : **choix et contrôles → déroulé → rapport**. *Choix et contrôles* : une phrase qui dit que récupérer **lit** et **n'écrit jamais**, une phrase d'identité (reprise / copie / autre Forge, avec le nom d'hôte et l'identifiant), pour une
**autre Forge** la **clé** — un **champ multiligne à chasse fixe**, jamais une ligne (SPK-DS-56 : une ligne rognait la fin de la clé collée ; vu à la capture) — et la case **Garder comme clé de lecture**, dont le **mot de passe** n'apparaît que cochée ; le choix (*l'état au moment de la sauvegarde* ou un instantané : la liste vient de l'aperçu,
**rien n'est deviné**) ; le nom (la proposition du **premier** aperçu, retapée elle ne périme rien) ; *Contrôler*, puis **les onze contrôles en LISTE** (SPK-DS-56 : jamais un tableau), verdict en toutes lettres, remède, et le chapeau « Les contrôles passent » / « Un contrôle échoue ». *Déroulé* : les étapes en liste ordonnée, chacune
**Fait / En cours / À venir** en texte, annoncées poliment, **jamais un pourcentage** ; avant la première relecture, « Demande envoyée » et aucune étape prétendue ; « Fermer » seul (§6.27 : rien à engager), et la fenêtre dit que **fermer ne l'arrête pas**. *Rapport* : un bloc succès (`.succes`, `role="status"`) qui dit **récupéré et arrêté**
avec *Ouvrir le Spark*, ou un refus (`role="alert"`) avec la cause typée et le message du service **tels quels**, ce que devient le Spark à moitié récupéré (**en erreur : le supprimer, puis relancer**) ou « rien n'a été écrit », puis les lignes de la fiche.

**L'engagement est PRÉSENT et désactivé dans un état connu** (§9.9) : contrôles non joués, en cours, en erreur de lecture, **périmés** (la saisie a changé depuis), ou en échec — avec sa raison écrite à côté, annoncée (`aria-describedby`). **Il se désactive À LA FRAPPE, sur place, sans repeindre** (repeindre arracherait le champ en cours d'usage) : la zone des contrôles dit alors
« périmés ». Entrée dans un champ dont les contrôles sont périmés **les rejoue** au lieu d'engager. Choisir un instantané les rejoue aussi (ils disent ce qu'il laisse sur le S3). L'écran n'est qu'une aide : le serveur refuse ce que l'aperçu refuse, et un refus du serveur reste **dans la modale**, mot pour mot, la saisie aussi.

**Les secrets.** La clé saisie ne se rend **que dans son champ** — jamais dans un message, un aperçu ou une indication — et n'est plus retenue dès l'engagement ; le **mot de passe** est lu du champ à l'engagement, **jamais retenu ni rendu** (le champ revient vide, le focus y revient après un refus). **Cocher la case ne déplace pas le focus.**
La fermeture (Échap, « Fermer ») rend le focus au bouton qui l'a ouverte, ou au titre de la section quand la porte était le message de sortie ; elle relit l'inventaire, les travaux et les clés de lecture : l'écran montre ce que le service dit.

**La section *Clé* gagne les clés de lecture** : une liste d'**identifiants** (jamais la clé), qui les a gardées, quand ; *Retirer* confirme **dans le flux** (`.confirmation--sensible` : réduire un accès interrompt sans détruire, SPK-DS-09 ; mot de passe ; refus du serveur dans le bloc, champ vidé) ; *Ajouter une clé de lecture* est une modale (la clé en champ multiligne, le mot de passe, le refus
reste dans la modale). Chargement, erreur et vide se disent, seuls, et une erreur garde la dernière lecture.

**Écarts constatés à la capture et corrigés** : la clé saisie dans un champ d'une ligne était **rognée** (désormais multiligne) ; la raison d'un engagement indisponible (`#sauvegarde-indication`) était collée au bord de la modale (le cadre porte maintenant son rembourrage) ; une capture de page entière ne montrait pas la modale (elle est photographiée elle-même) ; le rapport affichait du balisage de code
(`eth0`) dans une phrase destinée à l'écran ; la section Clé ne relisait pas les clés après une récupération qui en avait gardé une.

**Accessibilité.** Tout se fait au clavier (le parcours E2E ouvre la modale du message de sortie par Entrée) ; chaque bouton nomme le Spark ; le déroulé est annoncé poliment ; l'icône n'est jamais seule. **Responsive** : à 390 px la modale occupe l'écran, sans défilement horizontal de la page (les identifiants se coupent).

Preuves observées : `e2e/captures/spk166-recuperation-controles.jpg` (et `-mobile`), `-deroule`, `-rapport` (et `-mobile`), `spk166-spark-recupere`, `spk166-autre-forge` (et `-refus-cle`, `-controles`, `-controles-mobile`, `-rapport`), `spk166-cles-de-lecture`.

### SPK-DS-60 · La facette « Sortie » : un état qui porte son geste, deux listes, et une modale qui ne s'engage que sur une écriture

**Date** : 2026-12-01 · SPK-195, SPK-194 · `docs/DAT.md` §78.5 bis, §78.7, §78.8, §78.9 · `docs/manuel/M16-sortie.md` ·
**Règles communes appliquées** : §1.3 (l'état relu, jamais espéré), §1.5, §5.4 (une facette de la fenêtre du Spark), §6.8
(la pastille d'un écart porte sa sortie), §6.13, §6.19 (liste plate), §6.22, §6.23 (une protection ne retient pas un geste
qui réduit un risque), §6.27 (modale limitée à la section ; pas d'engagement actif sans écriture composable), §14.6, §14.7

**La place.** Un onglet **Sortie** de la fenêtre d'un Spark, juste après *Routes* : ce qui sort, à côté de ce qui
entre. Il porte trois sections, chacune nommable en une phrase : *Sortie* (l'état), *Sorties de ce Spark* (ce qu'on lui
a ouvert), *Socle de la Forge* (ce qui est ouvert pour tous, en lecture). La proposition de `firewall.?` vient en tête,
comme sur les autres facettes (SPK-DS-27).

**L'état, en pastille ET en texte.** « Filtrée » (`success`), suivi de la phrase qui dit la règle : « Seul ce qui est
listé ci-dessous sort. **Tout le reste est refusé.** » « Non filtrée » (`neutral` : ce n'est ni une panne ni un retard ;
depuis SPK-202, seul un Spark récupéré d'une archive d'avant la règle l'est), suivi de « Tout sort : aucun filtre n'est
posé sur ce Spark. » et, **sur la même
ligne**, le bouton compact **Filtrer la sortie** (§6.8). Un registre qui dit « filtrée » sur une cellule qui ne l'est pas
(une archive récupérée, `DAT.md` §78.15) est **dit**, en accent : « La cellule ne porte pas le filtre ». Illisible, la
facette ne dit ni l'un ni l'autre, et n'offre aucun geste.

**Filtrer, et refermer une sortie, se confirment dans le flux**, en `.confirmation--sensible` avec un bouton ordinaire
(SPK-DS-09) : ces gestes interrompent ce que la pile joignait, ils ne détruisent rien. La confirmation du filtre
**compte** ce qui passera — « le socle de la Forge (4 sorties) et la sortie de ce Spark » — et dit que ce qui n'est pas
listé cessera de marcher. Sur un Spark **protégé**, les deux confirmations nomment la protection : elle ne retient pas
un geste qui réduit l'exposition, et elle reste en place (`DESIGN_SYSTEM.md` §6.23). *Ouvrir* une sortie, lui, est
refusé par le serveur sur un Spark protégé, et le refus s'affiche dans la modale.

**Une sortie se lit dans la grammaire de la cellule** — `tcp 5432 203.0.113.10/32`, en `technique` —, suivie de
« vers toute adresse » **quand elle n'a pas de destination** (une destination n'est jamais redite : la ligne la porte
déjà, la répéter était du bruit, vu sur les captures de SPK-196 le 2026-12-02), de son **étiquette** (le pourquoi), et de
son origine (« proposée depuis la cellule » ou « posée depuis la console »). C'est ce que l'agent écrit dans `firewall.?` et
lit dans `/etc/spark/firewall` : une seule forme pour les deux côtés.

**La modale** (*Sorties de ce Spark*, engagement **Ouvrir cette sortie**) a quatre champs : protocole (menu), ports (masqués
pour l'ICMP, sur place, sans repeindre : §14.3), destination (aide : « Vide : toute adresse. Un nom de domaine ne se
filtre pas. »), étiquette. La validation du serveur s'affiche pendant la frappe : ce qui sera ouvert, le refus nommé, ou
**« Déjà ouverte par le socle de la Forge : tcp 443 »**. Dans ce dernier cas, aucune écriture n'est composable : le
bouton d'engagement est **désactivé**, et la zone dit pourquoi (§6.27).

**La proposition `firewall.?`** se relit en tableau : *Retenir*, *Sortie* (avec l'étiquette de l'auteur dessous),
*Destination*, *Vérification* (le verdict du serveur, pastille et raison, comme les sondes : SPK-DS-51). Une ligne
refusée bloque « Ajouter » jusqu'à ce qu'on la décoche ; décochée, elle reste dans la cellule.

**Les absences nommées.** « Aucune sortie propre à ce Spark : seul le socle de la Forge s'applique. » ; « La sortie n'a
pas pu être lue : rien ne dit ce que ce Spark peut joindre. » ; un socle vide se dit aussi.

**Accessibilité.** Tout au clavier ; chaque *Retirer* nomme la sortie (« Retirer la sortie tcp 587 ») ; l'issue d'un
geste, relue du serveur, prend le focus en `role="status"` ; le refus d'un geste est un `role="alert"` en tête de la
facette ; le focus revient au déclencheur quand une confirmation s'annule.

### SPK-DS-61 · L'onglet « Sécurité » : un état relu, deux gestes qui attendent leur tour, un rapport qui s'ouvre

**Date** : 2026-12-01 · SPK-199 · `docs/DAT.md` §79.7 · `docs/manuel/M8-exploiter.md` ·
**Règles communes appliquées** : §1.3 (l'état relu, jamais espéré), §1.5, §1.5 bis, §5.4 (une destination de la
Forge), §6.4, §6.13 (états de vue ; un relevé se date), §6.14, §9.3, §9.7, §9.9 (un geste indisponible dans un état
connu reste visible et dit pourquoi), §14.3, §14.5, §14.6, §14.7 · SPK-DS-08, SPK-DS-15, SPK-DS-46 (le patron)

**La place.** Un onglet **Sécurité** de la Forge, juste après *Mises à jour* : lui aussi décrit le système de la
machine. Une carte **Analyses** (l'état et les gestes), puis **le rapport ouvert**, puis **l'Historique**.

**L'état se lit en paires terme / valeur** (§6.4) : *Dernière analyse* (pastille ET mot : « rien à signaler »
`success`, « détection » `danger`, « analyse en échec » `accent` ; un statut inconnu retombe au neutre, §14.7 ; avec
la date, la durée, et « lancée depuis la console » le cas échéant), *Signatures de l'antivirus* (la base et son âge,
« périmées » en `accent` au-delà de 3 jours), *Prochaines analyses* (une échéance par minuteur, « minuteur inactif » ou
« minuteur absent » en `accent`). Jamais analysée : « jamais analysée » (`neutral`) et « aucun rapport sur cette
Forge » (§14.5).

**Une analyse en cours est un fait, pas un refus** (SPK-DS-08) : un bloc `.avertissement` en `role="status"` et
`aria-busy`, daté, qui nomme l'étape. Une analyse **interrompue** (l'unité tuée) se dit aussi, sans retenir les gestes.

**Les deux gestes** — *Analyse rapide*, *Analyse complète* — sont des boutons ordinaires : ils ne détruisent rien,
donc pas de confirmation (§6.24). Pendant une analyse, ils restent **présents et désactivés** (§9.9), liés par
`aria-describedby` à la phrase « Une analyse tourne : attendez son rapport. » — l'écran le sait par la lecture de
sparkd ; le serveur refuse de toute façon (`409`). L'issue suit SPK-DS-08 : « lancée » en `.succes` `role="status"`,
qui **reçoit le focus** ; un refus en `.refus` `role="alert"`, avec la sortie de la Forge en `refus__sortie`
(SPK-DS-18), et le focus rendu au bouton. L'onglet relit toutes les 5 s tant qu'une analyse tourne, et ouvre le
nouveau rapport à sa fin, sans geste.

**Le rapport ouvert est UNE carte** (un sujet : ce rapport), titrée « Rapport de l'analyse … du … » (`h2`, qui
reçoit le focus quand on en ouvre un), et découpée en trois parties `h3` séparées par un filet
(`.rapport__partie`) : **Détections** d'abord — une table (outil, cible, chemin, signature ou motif), le chemin
relatif à la cellule et **replié** (`.cellule-repliee`, SPK-DS-15 : un chemin est un jeton long), « Aucun fichier
n'a été touché » ; puis **Constats reconnus et informations**, repliés (`details`), chaque reconnu avec sa preuve ;
puis le **Périmètre** — les Sparks lus (liens vers leur fenêtre), ceux qui ne l'ont pas été avec leur motif, et les
analyses sautées. Aucune colonne « Quarantaine » tant que le geste n'existe pas (§1.4, SPK-200).

**L'historique** est une table des 30 rapports ; la ligne ouverte porte `aria-current="true"` et le mot « ouvert » ;
les autres un bouton compact **Ouvrir**, dont le nom accessible nomme le rapport (§10.2).

**Accessibilité.** Tout au clavier ; les états portent leur mot ; les tables défilent dans leur conteneur et le disent
(§8.1). **Responsive** : à 390 px, aucun défilement horizontal de la page.

**Écarts vus en capture le 2026-12-01 (machine du banc, `spk199-securite`) et corrigés** :

- « Les 1 derniers rapports » est devenu « Le seul rapport gardé par la Forge » ;
- un âge de signatures sous un jour se dit en heures (« moins d'une heure », « 5 h »), et non « 0,02 jour » ;
- « Analyse lancée : son avancement s'affiche ici » restait affiché sous le rapport arrivé : le compte rendu
  s'efface quand le rapport de l'analyse arrive ;
- les faux positifs reconnus se collaient l'un à l'autre : une liste `.constats`, la preuve sous sa ligne, un filet
  entre deux ;
- à 390 px, le chemin se coupait caractère par caractère : `.cellule-repliee` reçoit une largeur minimale de
  24 caractères (le tableau défile, et le dit) ;
- à 390 px, une date de l'historique tenait sur trois lignes : `.cellule-date` ne se coupe pas.

### SPK-DS-62 · La quarantaine : un geste par détection, une confirmation sensible, une section qui restaure

**Date** : 2026-12-01 · SPK-200 · `docs/DAT.md` §79.8 · `docs/manuel/M8-exploiter.md` ·
**Règles communes appliquées** : §1.3 (l'état relu), §1.4 (pas de commande morte), §6.22, §6.23, §9.7, §10.2,
§14.3, §14.4 · SPK-DS-08, SPK-DS-09, SPK-DS-61

- **Une colonne « Quarantaine »** dans la table des détections. Une détection de ClamAV porte le bouton compact
  **Mettre en quarantaine**, dont le nom accessible nomme le fichier. Une détection d'un autre outil dit
  « sans objet » : déplacer un fichier de paquet ou un processus n'a pas de sens (§1.4). Une détection déjà en
  quarantaine porte la pastille « en quarantaine » (`neutral`).
- **La confirmation** vient **dans le flux**, sous la table (§6.22). Elle est en `confirmation--sensible` avec un
  bouton ordinaire (SPK-DS-09) : le geste interrompt ce qui se servait du fichier, il ne détruit rien. Elle nomme le
  fichier, la cible et la signature, dit qu'un service peut cesser de fonctionner, et dit que la restauration existe.
  Le focus y entre ; *Annuler* le rend au bouton de la ligne (§14.3). Pas de frappe du nom : le geste est réversible
  (§6.23).
- **La section Quarantaine** n'existe que s'il y a un fichier (§14.4). Chaque fichier porte son chemin (replié,
  SPK-DS-15), sa cible, sa signature, sa date, et **Restaurer**, avec la même forme de confirmation, qui dit que rien
  n'est écrasé.
- **L'issue** d'un geste vient sous la carte *Analyses* : `.succes` (`role="status"`) ou `.refus` (`role="alert"`), le
  message de la Forge tel quel. Elle **reçoit le focus**, puisque le bouton a disparu. L'écran relit le relevé et le
  rapport avant de l'afficher (§1.3).

### SPK-DS-63 · L'onglet « Sortie » de la Forge : le socle, ce qu'il gouverne, un retrait qui se confirme, un ajout que le serveur peut refuser

**Date** : 2026-12-02 · SPK-196 · `docs/DAT.md` §78.16 · `docs/manuel/M16-sortie.md` ·
**Règles communes appliquées** : §1.3 (l'état relu, jamais espéré), §1.5, §1.5 bis (l'écran nomme, le manuel explique),
§5.2 (l'onglet est une destination : un lien dans un `nav`), §6.4 (paires terme / valeur), §6.13 (le relevé se date), §6.19
(liste plate), §6.22 (confirmation dans le flux), §6.23 (une protection ne retient pas un geste qui réduit un risque ; ajouter
un accès à un objet protégé se refuse), §6.27 (modale limitée à la section), §9.7, §14.5, §14.6, §14.9 (le serveur fait autorité)

**La place.** Un onglet **Sortie** de l'écran Forge, juste après *Sécurité* : le socle décrit la Forge, pas un Spark. Une
section, nommable en une phrase — *Socle de sortie de la Forge* — dont la modale porte le même titre (§6.27). La facette *Sortie* d'un
Spark garde son bloc « Socle de la Forge » **en lecture seule** et renvoie ici par un lien : le geste d'écriture n'a qu'un endroit.

**Ce que le socle gouverne.** Deux paires terme / valeur — *Sparks filtrés*, *Sparks non filtrés* — lues au serveur. Elles suivent
leur terme (`definitions`) : sur une carte pleine largeur, `definitions--serrees` rejetterait la valeur à l'autre bout de la
carte (vu en capture). Les non filtrés sont comptés pour dire qu'ils ne sont **pas concernés**.

**L'avertissement d'avance, jamais un bouton grisé.** Quand un Spark **filtré ET protégé** existe, un bloc `avertissement` le
**nomme** : « Ouvrir une sortie au socle est refusé tant que ce Spark est protégé et filtré : « … ». Retirer une sortie reste
possible. » **« Ajouter une sortie au socle » reste actif** : l'écran ne connaît pas la règle de façon fiable, le serveur la tient
(§14.9). Le refus réel (`423`) s'affiche **dans la modale**, nomme les Sparks et garde la saisie (§6.27).

**Retirer se confirme dans le flux**, en `.confirmation--sensible` avec un bouton ordinaire (SPK-DS-09) : elle **nomme** la règle,
**compte** les Sparks filtrés qu'elle cesse d'ouvrir (« 3 Sparks filtrés »), dit que ce qu'ils joignaient par elle sera refusé
sur-le-champ, et — quand il y en a — **nomme les Sparks protégés** parmi eux en disant que la protection ne retient pas ce geste
et reste en place. L'issue est RELUE du serveur : la liste et les compteurs viennent d'une nouvelle lecture, et le message d'issue
prend le focus (`role="status"`).

**Les règles** se lisent comme celles d'un Spark (SPK-DS-60) : la grammaire de la cellule en `technique`, « vers toute adresse »
quand elle n'a pas de destination, l'étiquette, l'origine (« d'origine » pour celles de la migration, « posée depuis la
console »). Chaque *Retirer* nomme sa règle (« Retirer du socle la sortie tcp 22 »).

**La modale** (*Socle de sortie de la Forge*, engagement **Ajouter au socle**) réutilise les quatre champs de la facette
(`renderChampsRegle`, un seul composant) et sa zone d'aperçu, qui dit en plus **pour qui** : « …, pour tous les Sparks
filtrés. » Une règle déjà ouverte par le socle ne compose aucune écriture : l'engagement est désactivé (§6.27).

**Les absences nommées.** « Aucune sortie au socle : tout ce qui n'est pas ouvert par le Spark lui-même est refusé. » ; « Le socle
n'a pas pu être lu : rien ne dit ce que les Sparks filtrés peuvent joindre. » avec **Relire le socle** (§14.6).

**Responsive.** À 390 px, une règle est une carte pleine largeur, jamais une table ; la page ne défile pas horizontalement
(mesuré : 0 px). **Écart connu** : avec treize onglets, *Sauvegarde* et *Journal* sortent de l'écran à 1440 px ; la barre des
onglets défile et signale son débordement (§8.2), mais l'onglet courant n'est ramené en vue qu'à l'arrivée (§8.1), pas après un geste.

**Accessibilité.** Tout au clavier : la modale s'ouvre à `Entrée`, `Échap` la ferme et rend le focus à « Ajouter une sortie au
socle » ; annuler une confirmation rend le focus au *Retirer* de la règle ; le refus d'un retrait est un `role="alert"` en tête de
la section.

**Preuves observées** : `e2e/captures/spk196-vm-socle-avant.jpg`, `-modale`, `-ouvert`, `-confirmation`, `-protege`, `-refus`,
`-retrait-protege`, `-mobile`.

### SPK-DS-64 · Un domaine tenu ailleurs : un verdict qui porte sa sortie, une ancre qui n'est jamais un lien, une consigne à recopier

**Date** : 2026-12-19 · SPK-214 · `DAT.md` §82.5 à §82.9 · `DESIGN_SYSTEM.md` §1.5 bis, §3.1, §6.8, §6.13, §6.27,
§9.7, §14.7 · SPK-DS-15, SPK-DS-34, SPK-DS-38, SPK-DS-42, SPK-DS-49

**Sur la ligne d'une route externe**, le badge DNS est remplacé par le **verdict** du §82.5, à la même place : couche
réseau, puis proxy, puis certificat (SPK-DS-34). Le texte nomme l'état, le titre porte le détail (§1.5 bis) ; un verdict
inconnu retombe au neutre « état inconnu » (§14.7).

| Verdict | Texte | Couleur |
|---|---|---|
| conforme, `CNAME` | « CNAME → ancre » | `success` |
| conforme, apex | « ALIAS → Forge » — le titre dit qu'un `ALIAS` et un `A` sont indiscernables de l'extérieur | `success` |
| notre côté manque | « Ancre absente », « Ancre → <valeur> » | `danger` |
| le domaine part ailleurs | « CNAME → <cible> », « DNS → <valeur> » | `danger` |
| `A` direct | « A direct — à remplacer par un CNAME » : marche, mais refusé par le produit | `accent` |
| rien de posé | « En attente du propriétaire » | `accent` |
| lecture impossible | « Lecture impossible » | `neutral` |
| route sans ancre | « Sans ancre » | `accent` |

- **La pastille porte sa sortie** (§6.8) : le bouton « DNS » d'une route externe devient le geste de son **ancre**,
  nommé par son effet — « Rattacher une ancre », « Reposer l'ancre », « Ancre DNS ». Le DNS du propriétaire n'est pas
  le nôtre : aucun bouton n'offre d'y écrire.
- **L'ancre est une ligne secondaire**, « Ancre DNS : <nom> », en texte technique compact, **jamais un lien** (contre-
  exemple du SPK-DS-49) : c'est un fait de diagnostic, pas une adresse à ouvrir.
- **La consigne du propriétaire** — un enregistrement d'une ligne — se rend sous la route qui l'attend (en attente,
  `A` direct, ailleurs), et dans le compte rendu de la pose : visible, repliée et non défilante (SPK-DS-15), un bouton
  « Copier » dont le nom accessible nomme le domaine, « copié » sous cette ligne seulement, après l'accord du
  presse-papier (SPK-DS-42). Ses trois précautions suivent en liste.
- **Dans la modale** « Routes publiques » et dans « Corriger la cible de la route », un `fieldset` « Tenu hors du
  compte » : la zone et les serveurs du propriétaire, ce que le nom porte, la zone de l'ancre (sélecteur), son libellé
  avec la zone en suffixe, puis l'aperçu en `role="status"`. L'aperçu se relit au `change` ; un engagement sur un aperçu
  périmé n'écrit rien et le dit près du bouton (SPK-DS-38). Sans zone choisie, une phrase dit que la route sera « sans
  ancre » — l'écran propose l'ancre, il ne l'exige pas (`DAT.md` §82.2). Un lien vers **M7** remplace l'explication.
- **Le suffixe de zone garde sa largeur** : le contrôle prend une base nulle et le reste de la ligne. Vu en capture le
  2026-12-19 : avec la base de 100 % du contrôle, « .exemple.test » se lisait « .exemple.te » à 1440 px. Le correctif
  vaut aussi pour la modale des recettes, qui emploie le même composant.
- **Le classement et l'aperçu repeignent le seul bloc « Tenu hors du compte », sur place, après que le focus a fini
  de se déplacer** (`DESIGN_SYSTEM.md` §14.3). Vu en E2E, trois défauts successifs : repeindre pendant le `change` du
  domaine rendait le focus au domaine, et le port tapé ensuite s'y versait (« 8080boutique.exemple.test » dans la
  campagne) ; une repeinture d'arrière-plan rendait le focus au premier contrôle de la modale ; puis le curseur d'un
  champ numérique revenait au début (« 30 », repeinture, « 00 » → « 0030 »). Les deux derniers valent pour toute
  modale de la console : `peindre()` rend désormais le focus au contrôle de la modale où l'on saisissait, et le curseur
  d'un champ numérique en fin de valeur.
- **L'inventaire de la Forge** dit « Ancre de <route> → <Spark> » en `success`, sans case de désignation ; un nom de
  domaine long s'y replie dans sa cellule (SPK-DS-15) — vu en capture : une ancre débordait sur la colonne « Type ».

Preuves observées le 2026-12-19 : `e2e/captures/spk214-routes-externes`, `-mobile`, `spk214-assistant`, `-mobile`,
`spk214-compte-rendu`, `spk214-rattacher`, `spk214-a-direct`, `-mobile`, `spk214-inventaire` ; manuel `m7-domaine-externe`.

### SPK-DS-65 · « À recréer » : un repère qui porte sa sortie, un geste pour tous, une case cochée qui nomme

**Date** : 2026-12-19 · SPK-211 · `DAT.md` §43.7 bis.3, §43.7 bis.4 · `DESIGN_SYSTEM.md` §1.3, §6.8, §6.10, §6.22,
§6.23, §9.7, §9.9, §14.4, §14.6 · SPK-DS-35 (« Recréer », destructif)

Un composant partagé, `recreation.js`, porte la confirmation, l'avancement et la case : l'onglet Docker et l'onglet
Environnement montrent le MÊME geste, et deux copies de sa confirmation finiraient par ne plus dire la même chose.

- **Le repère** : une pastille **`accent`** « À recréer » dans la cellule *État*, suivie du motif en texte — « lit
  /run/spark/secrets, changé le 19/12 à 10:04, après sa création ». Accent et non `danger` : le conteneur tourne, il lui
  manque une valeur ; c'est un écart à corriger, pas une panne. L'état ordinaire (à jour, sans lecture, hors Compose) ne
  fait **aucun bruit** ; un état non vérifié se dit « environnement non vérifié », et sa raison **une fois** au-dessus de
  la liste (§14.6), jamais répétée par ligne.
- **La sortie sur la ligne** (§6.8) : *Recréer*, compact et rouge (SPK-DS-35), à côté d'*Inspecter*, sur la seule ligne
  marquée. Son nom accessible nomme le conteneur (« Recréer helo-web-1 »).
- **Le geste pour tous** : au-dessus de la liste, un bloc `avertissement` qui compte et nomme les conteneurs, puis
  *Recréer les N*. La confirmation **prend sa place** (§6.22), rouge, et nomme chaque conteneur avec son fichier de
  composition ; la perte est dite une fois. Le focus entre sur l'engagement, l'annulation le rend au déclencheur.
- **L'avancement** : une liste par conteneur, une pastille par statut — `neutral` « en attente », `brand` « en cours »,
  `success` « recréé », `danger` « refusé » avec ce que Compose a dit —, en `role="status"` `aria-live="polite"`, puis un
  bilan compté (« 1 recréé(s), 1 refusé(s) sur 2. ») et *Fermer ce compte rendu*. Le repère tombe à la **relecture** de
  l'inventaire, jamais sur la foi du geste (§1.3).
- **La case « Recréer ensuite »** (§6.10), sous le bouton qui écrit — acceptation d'une proposition de variables ou de
  secrets, second pas de l'import dans un Spark : **cochée par défaut** (décision du responsable), elle nomme le fichier
  et les conteneurs qui le lisent ; une aide dit la perte. Le bouton dit ce qu'il fera : « Ajouter les 2 retenue(s) et
  recréer », « Importer 1 entrée et recréer » — et perd « et recréer » dès qu'on décoche. Quand aucun conteneur ne lit
  le fichier, ou que l'inventaire est illisible, la case **n'est pas rendue** (§14.4) et une note dit pourquoi : une case
  cochée qui ne ferait rien mentirait.
- **L'avis après une écriture** : une carte « Conteneurs à recréer » en tête de l'onglet Environnement — qui n'a pas la
  valeur, et *Recréer les N* ; ou « déjà la valeur actuelle », « aucun conteneur ne lit ce fichier », « la liste n'a pas
  pu être lue ». Elle porte aussi la confirmation et l'avancement, à la même place.
- **Spark protégé** : tous les boutons restent **visibles et désactivés** (§9.9), décrits par une note qui nomme la levée
  (« Levez la protection sur l'onglet Infos ») ; la case est désactivée avec la même raison ; le repère reste affiché.

Preuves observées le 2026-12-19 : `e2e/captures/spk211-docker-a-recreer`, `-mobile`, `spk211-docker-confirmation`,
`spk211-docker-recree`, `spk211-docker-protege`, `spk211-env-avis`, `spk211-proposition-case`, `-mobile`,
`spk211-proposition-recree`, `spk211-import-decoche` ; aucun débordement horizontal à 390 px (mesuré par le parcours).

### SPK-DS-E01 · Pas de Tailwind

**Date** : 2026-08-19
**Règle concernée** : `DESIGN_SYSTEM.md` §12.2
**Écart** : la console utilise du CSS avec variables, sans Tailwind.
**Justification** : le §12.2 ne rend Tailwind obligatoire nulle part ; il décrit
ce qu'il faut faire *lorsqu'une application l'utilise*. Introduire Tailwind pour
ensuite en réinitialiser les espaces de noms ajouterait une chaîne de
construction et un risque de classe non générée (§12.3) sans bénéfice à cette
échelle. Les tokens sont déclarés une seule fois sur `:root` (§12.1), ce qui est
l'exigence de fond.
**Décision** : à revoir si la console grossit au point que le CSS manuel devienne
coûteux.

### SPK-DS-E02 · Textes français en clair, sans système d'i18n

**Date** : 2026-08-19
**Règle concernée** : `DESIGN_SYSTEM.md` §11
**Écart** : les textes visibles sont écrits en français dans les composants.
**Justification** : le §11 conditionne l'usage de clés à la présence d'un système
d'internationalisation — il n'y en a pas, et le produit s'adresse aujourd'hui à
un seul responsable francophone. Introduire des clés sans catalogue ni seconde
langue ajouterait une indirection que rien n'exploite.
**Décision** : les textes restent regroupés par composant, pour qu'une extraction
ultérieure reste mécanique. À rouvrir dès qu'une seconde langue est demandée.
