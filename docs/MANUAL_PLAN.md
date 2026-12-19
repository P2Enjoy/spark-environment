# Plan du manuel utilisateur

Le manuel s'adresse au responsable d'un serveur Spark. Il doit être compréhensible
sans lire le code, et ne contenir ni secret, ni clé, ni adresse interne, ni détail
exploitable sur l'infrastructure réelle. Les noms de variables d'environnement
peuvent y figurer ; jamais leurs valeurs.

Chaque chapitre est cité par les commentaires `@spec` du code des fonctionnalités
visibles correspondantes. Les chapitres sont rédigés au fur et à mesure des unités
du backlog : un chapitre n'est écrit qu'à partir du comportement réellement
observé, jamais de mémoire, et ses captures sont refaites dès que le parcours ou
l'apparence change.

**Le manuel est écrit** : il vit sous [`docs/manuel/`](manuel/). Ce plan reste la
carte des chapitres et de leurs unités ; le contrat de fraîcheur — illustrations
produites, lien vérifié dans les deux sens — est au §30 du [DAT](DAT.md).

**Tous les chapitres sont rédigés (M1 à M15).** M2 l'a été avec SPK-26 ; il
délimite explicitement ce qui n'est pas encore outillé — la mise en place des
prérequis, et le repartitionnement du stockage qui attend un arbitrage (SPK-28).

---

## M1 · Comprendre un Spark

Ce qu'est un Spark et ce qu'il n'est pas. Pourquoi Docker vit *à l'intérieur* et
non autour. Ce qui reste de la responsabilité de l'exploitant : sa pile Compose.

Unités : SPK-01.

## M2 · Installer le serveur

Prérequis matériels, installation d'Incus, du pool de stockage, du bridge privé, de
Caddy et de `sparkd`. Vérifications d'installation.

Unités : SPK-28, SPK-03, SPK-26.

## M3 · Ouvrir la console

Lancement local, ajout d'un serveur à l'inventaire, ouverture du tunnel SSH, et ce
que l'on voit quand le tunnel tombe. Se repérer dans les niveaux de navigation ;
ranger les Sparks en projets — les onglets Tous, un par projet, Projets, et le
rangement depuis la fenêtre d'un Spark. Quand la console sert un code plus ancien
que le dépôt : l'avertissement, et la redémarrer depuis lui.

À venir avec le lot 7 (`docs/DAT.md` §64) : la console hébergée — s'y connecter
par le SSO du domaine, ce que voit un compte sans le rôle `admin` ou sans second
facteur, déposer sa clé SSH et la voir échoir, le terminal ouvert par la Forge ;
la console locale devenue l'outil d'installation et de secours.

Unités : SPK-16, SPK-116, SPK-65, SPK-117 ; à venir SPK-122, SPK-123, SPK-124,
SPK-125.

## M4 · Lire les pools de ressources

Capacité physique, réserve de la Forge, capacité allouable, surengagement. Pourquoi
« allouable » est toujours inférieur à « physique ».

Unités : SPK-05, SPK-22.

## M5 · Créer un Spark

Le formulaire, le choix de l'image dans le catalogue, l'aperçu d'admission, et la
lecture d'un refus. Les cinq modes CPU expliqués par leur usage, pas par leur
traduction technique :

- partagé — le défaut, pour presque tout ;
- partagé plafonné — une part garantie et une limite ; le plafond prend effet au
  démarrage (SPK-152) ;
- plafonné — quand on veut interdire le burst ;
- dédié — bases de données, compilation, inférence ;
- épinglé partagé — localité mémoire sans exclusivité.

Ce que « 0,5 CPU » signifie exactement, et ce que cela ne signifie pas.

Unités : SPK-20, SPK-05, SPK-06, SPK-32.

## M6 · Déployer sa pile Compose dans un Spark

Ajout d'une clé SSH, connexion par rebond, `docker compose up`. Le contrat
d'ingress : `domaine → spark → port`, et pourquoi il ne faut pas piloter le proxy
de la Forge depuis Compose. L'amorçage et ce qu'il pose selon l'image — `git`
compris, posé partout où la distribution sait l'installer, et ce que voit un
Spark amorcé avant (SPK-216).

Unités : SPK-11, SPK-12, SPK-216.

## M7 · Exposer un domaine

Déclaration d'une route, émission du certificat, vérification, retrait. Que se
passe-t-il lorsqu'un domaine est déjà pris. Une route servie **sans TLS** : ce
que dit sa pastille, et le bouton qui l'active. Une recette DNS : ce qu'elle
pose, et le `www` qu'elle ne pose que si on coche la case. Un certificat qui ne
vient pas : ce que la ligne dit des tentatives du proxy — l'adresse que
l'autorité a jointe, la limite de débit —, et pourquoi *Réappliquer* n'y peut
rien. Un domaine tenu par quelqu'un d'autre : l'ancre dans votre zone, le
`CNAME` du client, les états de la ligne, et la conversion d'un ancien montage
(SPK-214).

Unités : SPK-12, SPK-112, SPK-153, SPK-156.

## M8 · Exploiter au quotidien

Démarrer, arrêter, redimensionner. Lire les métriques d'usage face aux quotas.
Suivre la consommation **dans le temps** : les courbes de la Forge et celles
d'un Spark, comment lire un point, et ce qu'un trou veut dire — le Spark ne
tournait pas, ou personne ne relevait. Comprendre un Spark en erreur. Protéger
un Spark contre la modification accidentelle, et lever cette protection — en
disant clairement ce dont elle protège, et ce dont elle ne protège pas.

Passer des variables et des secrets à la pile du locataire : le catalogue de la
Forge, ce que chaque Spark en coche, et l'**import d'un `.env` collé** — le pas
de relecture qui dit ce qui sera remplacé et ce qui est refusé avant d'écrire.
Une route **proposée** depuis le Spark : ce que règle son dernier mot, et la
case TLS qui se coche avant d'accepter. Une ligne proposée qu'on écarte n'est
pas refusée : elle reste en attente. Une **note** proposée se relit comparée au
texte qu'elle remplacerait, en deux colonnes, avant de l'accepter. Une variable
posée n'arrive dans un conteneur que lorsqu'il est **recréé** — pas redémarré — :
le repère **À recréer** de l'onglet Docker, *Recréer* sur la ligne et *Recréer
les N*, l'avis qui suit une écriture, et la case *Recréer ensuite*, cochée
d'office à l'acceptation d'une proposition et à l'import d'un lot. L'onglet
**Propositions** de la Forge, qui liste ce qui attend dans tous les Sparks et
mène à l'onglet où cela se décide. Le **dossier pour un agent** : les trois
règles qu'il lui impose — la configuration par la cellule seule, les trois
notes, un compte rendu en cinq rubriques —, le piège d'un nom redéclaré sous
`environment:`, et ce que l'agent rend, qu'il puisse entrer dans le Spark ou
non.

Unités : SPK-09, SPK-14, SPK-34, SPK-58, SPK-64, SPK-93, SPK-97, SPK-112,
SPK-114, SPK-115, SPK-131, SPK-132, SPK-150, SPK-211.

## M9 · Sauvegarder et restaurer

La différence entre un instantané et une sauvegarde, et pourquoi elle compte le
jour où le pool de stockage est perdu. Procédure de restauration complète. La marque
« Sauvegarde externe » de chaque instantané : ses quatre états, ce que fait « Sauvegarder
maintenant » (le Spark entier, pas l'instantané seul) et ce que « Vérifier » relit.

Unités : SPK-13, SPK-164.

## M10 · Supprimer un Spark

Ce qui est libéré, ce qui ne l'est pas, ce qui est irréversible.

Quand une sauvegarde externe est en place : la confirmation liste chaque instantané avec sa marque, offre « Prendre un dernier instantané et le
sauvegarder » (un geste à part, qui ne détruit rien), laisse détruire quand même, et le message de sortie nomme la dernière sauvegarde.

Unités : SPK-09, SPK-164.

## M11 · Sécurité et limites

Surface d'exposition réelle. Pourquoi aucune API d'administration n'est joignable
depuis le réseau. Pourquoi la console locale n'obéit qu'à sa propre page, et
pas aux autres onglets du navigateur. Ce qu'un *system container* ne protège
pas, et quand il faudra un mode `vm`. La réservation réseau, qui est une
comptabilité et non une garantie.

À venir avec le lot 7 : qui peut administrer une Forge — `admin` et un second
facteur, vérifiés par la Forge elle-même —, le secours et son alerte, le drapeau
*infrastructure*, et ce qu'une clé déposée ouvre (le rebond, rien d'autre).

Unités : SPK-15, SPK-108, SPK-118 ; §10, §56 et §63 du DAT ; à venir SPK-119,
SPK-120, SPK-121, SPK-122, §64.

## M12 · Annexes

Journal d'audit, variables d'environnement, messages d'erreur courants et leur
diagnostic.

## M13 · Relier des Sparks entre eux

Ce qu'est un réseau privé — un commutateur interne à la Forge — et ce qu'il
n'est pas. Créer un réseau depuis l'écran Forge, attacher un Spark depuis son
dossier, se joindre par nom `<spark>.<réseau>`, servir sur le réseau depuis un
Compose, détacher, supprimer un réseau vide. Publier un port dans un réseau
privé — le lien privé —, ce que les membres joignent et ce qu'ils ne joignent
pas. Les familles sans networkd, où la cellule reste à configurer. Ce que le
journal garde.

Unités : SPK-110, SPK-111 ; §58 et §59 du DAT.

## M14 · Surveiller la santé d'un Spark

Ce qu'est une sonde — HTTPS sur une route du Spark, ou script dans la cellule — et
ce qu'elle ne garde pas. Lire la liste : états saine, instable, en panne, arrêtée,
seuil d'échecs par sonde, frise des derniers relevés. Quand une alerte part (au
passage d'un état, pas à chaque relevé) et ce que dit l'onglet sans canal. Ajouter
une sonde, la cadence et son menu, « Tester » qui n'écrit rien. Suspendre, reprendre,
retirer ; le Spark protégé. Proposer des sondes depuis la cellule par `health.?`,
relues ligne par ligne avec le verdict du produit. Ce qui est garanti et ce qui ne
l'est pas.

Unités : SPK-184, SPK-185, SPK-186 ; §75 du DAT.

## M15 · Sauvegarder les disques hors de la Forge

Pourquoi un instantané ne suffit pas, et ce qu'ajoute une destination S3 : des archives chiffrées avant l'envoi. Ce qu'il faut
avoir (bucket, compte, un endroit pour la clé). Ouvrir l'onglet, configurer, lire un refus ligne par ligne. La clé : montrée une
fois, retapée, réaffichée avec le mot de passe. Les cinq états, la sonde horaire, ce qu'une destination dégradée dit — et quand le propriétaire est prévenu (une fois à la panne, une fois au rétablissement, un rappel toutes les 24 h). Les gestes
gardés. La fenêtre de gestion : les cinq sections, l'inventaire du S3 et son bandeau, « Vérifier » et « Vérifier en profondeur », la purge et ses deux
barrières (le nom frappé, le mot de passe), les travaux, le plafond de débit. Ce qui est garanti, et ce qui ne l'est pas — dont l'honnêteté sur ce que la
section ne fait pas encore (rétablir les modes CPU à cœurs attribués ; se prouver sur un S3 et une Forge réels). Récupérer un Spark : les trois portes (le bouton de chaque Spark, le message de sortie d'une destruction, le bandeau), la fenêtre en trois étapes
(onze contrôles qui n'écrivent rien, déroulé, rapport), un instantané choisi et ce qu'il laisse sur le S3, une AUTRE Forge et sa clé (vérifiée avant toute lecture, jamais écrite), la clé de lecture gardée sur coche avec le mot de passe, les clés de lecture de la section Clé.

Unités : SPK-161, SPK-163, SPK-165, SPK-166 ; §67 du DAT.
