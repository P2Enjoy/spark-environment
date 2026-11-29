# M15 · Sauvegarder les disques hors de la Forge

Un instantané (voir [M9](M9-instantanes.md)) vit **sur la même machine** que le Spark : il ne protège pas de la perte de la
Forge. La **sauvegarde externe** envoie des archives sur un **S3** — chez un fournisseur ou le vôtre —, chiffrées **avant**
l'envoi par la Forge : le fournisseur n'en lit rien.

> **Ce que cette section fait aujourd'hui, et ne fait pas encore.** L'onglet *Sauvegarde* règle et surveille **la destination** (l'adresse, les droits
> du compte, la clé qui chiffre les archives) et **gère les sauvegardes** : il liste ce que le S3 porte, les vérifie, les purge. **Dès que la destination
> est saine** (clé confirmée), la Forge sauvegarde **d'office** : un instantané — le vôtre, ou celui du SLA — déclenche, après 10 minutes sans nouvel
> instantané, un export chiffré du Spark ; chaque instantané dit s'il est sauvegardé ([M9](M9-instantanes.md)), et la confirmation de suppression d'un Spark
> le dit avant de détruire ([M10](M10-supprimer.md)). Une destination configurée mais **non finalisée** n'envoie rien. **Elle récupère aussi un Spark** depuis une sauvegarde — détruit, ou venu d'une
> autre Forge du même bucket — : voir « Récupérer un Spark » plus bas. **Ce qu'elle ne fait pas encore** : rétablir les modes CPU à cœurs attribués, et se prouver sur un S3 et une Forge réels.

## Ce qu'il vous faut

- un **bucket** S3 vide, et son **point d'accès** (une adresse `https://…`) ;
- un compte du fournisseur — un **identifiant d'accès** et une **clé secrète** — qui peut **lister, lire, écrire, supprimer**
  dans ce bucket et faire des **envois par parts** ;
- un endroit **hors de cette Forge** où garder une clé (un gestionnaire de mots de passe, par exemple).

## Ouvrir l'onglet

Dans la console : **Forge**, puis l'onglet **Sauvegarde**. Tant que rien n'est réglé, l'écran le dit et ne propose qu'une
commande.

![L'onglet Sauvegarde, sans destination](images/m15-sauvegarde-vide.jpg)

## Configurer la destination

*Configurer la destination* ouvre une fenêtre : le point d'accès, la région, le bucket, un préfixe facultatif (un dossier de
base, si le bucket sert à autre chose), l'adressage, l'identifiant d'accès et la clé secrète — puis le **mot de passe de la
sauvegarde**.

- **Le mot de passe se pose au premier usage** : celui que vous donnez la première fois sera exigé **à chaque geste** ensuite.
  Il n'est pas celui des alertes ([M11](M11-securite.md)), et il n'y a pas de session déverrouillée : une destination est un canal
  de sortie de tous les disques de la Forge, et qui la redirige vers un bucket qu'il contrôle récupère tout.
- **La Forge vérifie avant d'enregistrer.** Si une vérification échoue, **rien n'est gardé** — ni la destination, ni le mot de
  passe —, la raison s'affiche dans la fenêtre, et ce que vous avez tapé reste (sauf la clé secrète et les mots de passe, qui ne
  reviennent jamais dans la page).

![Une clé secrète fausse : la fenêtre dit quelle vérification échoue, et pourquoi](images/m15-sauvegarde-refus.jpg)

Chaque ligne du rapport porte son **résultat en toutes lettres**, sa **cause** (par exemple `signature`, `bucket_introuvable`,
`permission_ecriture`), ce qu'il faut faire, et — **replié** — le message du S3 tel qu'il l'a rendu. Les douze vérifications :

| | Vérification | Ce qu'elle établit |
|---|---|---|
| V1 | Adresse | l'URL est une adresse ; le bucket a un nom valide. `http` n'est admis que vers une adresse locale ou privée |
| V2 | Joignabilité | le point d'accès répond, en TLS valide pour `https` (un certificat qui expire dans moins de 14 jours avertit) |
| V3 | Horloge | l'écart avec l'horloge du S3 : avertit dès 5 minutes, échoue au-delà de 14 |
| V4 | Identité | l'identifiant et la clé secrète sont acceptés, **et la région est celle du bucket** |
| V5 – V9 | Liste, écriture, relecture, envoi par parts, suppression | chaque droit, éprouvé par une écriture de sonde qui est aussitôt supprimée |
| V10 | Versionnage et verrou | avertit si supprimer ne libérera pas l'espace |
| V11 | Exposition publique | avertit si le bucket est public |
| V12 | Ce qui ne se vérifie pas | l'espace libre et le quota du fournisseur : l'API S3 ne les donne pas |

Si le bucket est absent, un compte restreint ne peut pas distinguer « absent » de « accès refusé » : le message le dit au lieu
d'inventer une cause.

## La clé de sauvegarde

Quand la destination passe, la fenêtre montre **la clé de sauvegarde** — quatorze groupes de quatre caractères.

![La clé de sauvegarde, montrée une seule fois](images/m15-sauvegarde-cle.jpg)

- **Elle chiffre toutes les archives.** Perdre la Forge **et** cette clé, c'est perdre toutes les archives : ni vous ni le
  fournisseur ne pourrez les lire. Copiez-la **ailleurs que sur cette Forge**.
- **Elle n'est montrée qu'une fois ici.** *Afficher la clé* la montre de nouveau, avec le mot de passe ; ce geste est
  **journalisé et notifié** hors bande ([M11](M11-securite.md)).
- **Retapez-la, ou recollez-la**, pour prouver que vous l'avez gardée : majuscules, espaces, tirets et retours à la ligne
  n'importent pas, et une faute de frappe est attrapée par ses quatre derniers caractères. Tant que vous ne l'avez pas fait,
  la destination est **à finaliser** et aucune sauvegarde ne partira. Fermer la fenêtre sans confirmer ne perd rien :
  *Confirmer la clé* reste offert dans la page.

## Lire l'état

![Une destination saine : l'état, les vérifications, la destination, la clé](images/m15-sauvegarde-saine.jpg)

Cinq états, jamais confondus — chacun porte son libellé, la couleur ne le dit pas seule :

| État | Ce que cela veut dire |
|---|---|
| **Non configurée** | aucune destination : les disques ne quittent pas la Forge |
| **À finaliser** | la destination est vérifiée, mais la clé n'est pas confirmée : aucune sauvegarde ne part |
| **Saine** | vérifiée, clé confirmée |
| **Dégradée** | une vérification a échoué, ou trois envois de suite : la **cause**, ce qu'il faut faire et **depuis quand** s'affichent |
| **Désactivée** | les réglages sont gardés, plus aucune sauvegarde ni vérification |

La Forge **revérifie toute seule, toutes les heures** (sans l'envoi d'une part de 5 Mio). Une destination qui se dégrade le dit
ici, avec sa cause ; elle ne le dit **hors de cette console** que si un canal d'alerte veille — l'onglet le signale quand il n'y en
a aucun. Un avertissement reste affiché **tant que sa cause dure** : « Transport non chiffré » (un `http` vers une adresse locale),
« La clé n'est pas confirmée ».

### Quand la destination tombe en panne

![Une destination dégradée : la cause, depuis quand, ce qu'il faut faire](images/m15-sauvegarde-degradee.jpg)

Une destination devient **dégradée** de deux façons : la vérification horaire (ou « Vérifier maintenant ») constate qu'une ligne bloquante
échoue — la ligne et sa cause s'affichent, par exemple *V2 Joignabilité — connexion* quand le S3 est arrêté —, ou **trois envois de suite**
échouent, tous Sparks confondus. Un seul envoi raté, d'un seul Spark, ne change rien à l'état de la destination : il est repris
(5 minutes, 15 minutes, 1 heure, puis toutes les 6 heures).

- **Vous êtes prévenu une fois, pas à chaque tentative** : un message quand la destination tombe, un message quand elle se rétablit,
  et, tant que la panne dure, **un rappel toutes les 24 heures** — par les canaux d'alerte ([M11](M11-securite.md)). Le message nomme
  la cause et l'hôte du S3 ; il ne porte ni l'adresse complète ni la clé. Sans canal d'alerte, l'onglet vous le dit : personne n'est
  prévenu hors de cette console.
- **Une destination dégradée continue d'essayer d'envoyer** : dès qu'un envoi aboutit, elle se rétablit sans attendre la vérification
  suivante. Si c'est la vérification qui l'avait dégradée, c'est la vérification qui la rétablit — « Vérifier maintenant » n'a pas à
  attendre l'heure.
- Pendant la panne, **une sauvegarde peut ne pas être à jour** : ne comptez pas dessus avant le rétablissement.

## La fenêtre de gestion

Une fois la destination en place, l'onglet **Sauvegarde** porte **cinq sections**, dans cet ordre : *État*, *Sparks sauvegardés*, *Travaux*, *Réglages*,
*Clé de sauvegarde*. Chacune se charge, se vide et tombe en erreur **seule** : une section qui ne peut pas lire le S3 le dit, et garde sa **dernière lecture, datée**.

![La fenêtre de gestion : l'état, les Sparks sauvegardés, les travaux, les réglages, la clé](images/m15-fenetre.jpg)

### Sparks sauvegardés

L'onglet relit le S3 **à chaque ouverture** (le bouton « Relire le S3 » le refait) et dit **quand** : *Lu sur le S3 le …*. Il liste, **par Forge puis par Spark** :

- **présent ici** ou **absent d'ici** (un Spark détruit, ou venu d'une autre Forge qui partage le bucket) ;
- pour un Spark d'ici, sa **couverture** : *à jour*, *en retard (N instantanés)* ou *jamais sauvegardé* ;
- la **dernière sauvegarde** (date, taille), le nombre de **générations**, et les **octets retenus** par des instantanés qui n'existent plus ici ;
- au dépliant : **chaque génération**, avec les **anciennes générations conservées** — celles qui portent seules un instantané que la dernière n'a plus — et ce qu'elles
  portent seules. Une génération **sans manifeste** est dite *incomplète* et n'est jamais comptée : sans lui, elle n'existe pas.

Un **bandeau** — *« N Sparks sauvegardés ne sont pas sur cette Forge »* — compte ceux qui n'ont plus de Spark ici. Leurs sauvegardes **restent sur la destination** : *Voir les Sparks absents* amène au premier
*Récupérer*. Les Sparks d'**une autre Forge** se lisent et se **récupèrent** (avec la clé de cette Forge-là), ils ne se modifient pas depuis celle-ci : **une Forge ne purge que ses propres sauvegardes**.

Les gestes d'un Spark qui a une sauvegarde **complète** :

- **Récupérer** (ou **Récupérer une copie** s'il est déjà là) — voir « Récupérer un Spark » ci-dessous. Un Spark qui n'a **aucune sauvegarde complète** n'offre pas ce geste : il n'y a rien à récupérer.

Les gestes d'un Spark d'ici :

- **Vérifier** — relit le manifeste et la taille de l'objet : cinq lignes, G1 à G5 (une lecture, sans mot de passe).
- **Vérifier en profondeur** — **télécharge l'export entier**, le déchiffre et recalcule son empreinte. Coûteux (le lien est tenu, le fournisseur peut facturer la sortie de données) : il part
  à la demande, **un à la fois, jamais en même temps qu'une sauvegarde**, et se suit dans *Travaux*. C'est lui qui voit ce que « Vérifier » ne voit pas : **un octet changé dans un objet de même taille**.
  Son résultat — conforme ou écart, avec sa cause — s'affiche sur la génération, daté.
- **Purger** — voir ci-dessous.

### Purger

La purge est **la seule façon d'effacer une sauvegarde externe**, et elle ne se rattrape pas : il n'y a pas de corbeille.

![La confirmation de purge nomme ce qui disparaît](images/m15-purge.jpg)

« Purger… » (tout le Spark) ou « Purger » (une génération) ouvre une **confirmation dans la page**, qui nomme **ce qui disparaît** : le nombre de générations, et les **instantanés qui ne seront plus
sauvegardés nulle part**. Elle exige **deux choses, que la Forge vérifie elle-même** — pas seulement l'écran : **frapper le nom du Spark**, exactement (la casse et les espaces comptent), **et** le mot de
passe de la sauvegarde. Un refus s'affiche dans la confirmation, mot pour mot ; la frappe reste, le mot de passe se retape. Le **manifeste est supprimé en premier**, puis l'export. La purge est
**journalisée et notifiée**. Elle ne redemande **aucune** sauvegarde : c'est vous qui l'avez voulue. Une sauvegarde en cours n'est jamais purgée.

### Travaux

*En cours* : ce qui court, avec son étape et les octets déjà envoyés ou lus — **jamais un pourcentage**. *En attente* : ce qui est prévu, à quelle heure, après combien d'essais et avec quelle
dernière cause ; **Réessayer maintenant** n'attend pas le délai de reprise. *Issues récentes* : les sauvegardes réussies ou échouées (cause, message, prochaine tentative) et les vérifications en profondeur.
La section se relit toute seule tant qu'un travail court.

### Réglages

La destination (sans la clé secrète, qui ne s'affiche jamais) et le **plafond de débit** : un nombre de Mbit/s au-delà duquel l'envoi ne va pas (0 : illimité). Il vaut dès la sauvegarde suivante ;
régler un plafond est journalisé, mais **ne notifie personne** : il ne change ni vers où partent les disques ni leur sécurité.

## Récupérer un Spark

Trois portes mènent à **la même fenêtre** : le bouton **Récupérer** d'un Spark dans *Sparks sauvegardés* ; le **message qui s'affiche après la destruction** d'un Spark (*Récupérer ce Spark*, un clic) ; le **bandeau** (*Voir les Sparks absents*).

![La fenêtre de récupération : le choix, puis les onze contrôles](images/m15-recuperation-controles.jpg)

La fenêtre enchaîne **trois étapes** sans en ouvrir une autre :

1. **Choix et contrôles.** Pour un Spark de cette Forge, les contrôles se jouent **à l'ouverture** : **ils lisent le S3 et ne l'écrivent jamais**, pas même au journal. Onze lignes, chacune avec son verdict en toutes lettres : la destination, **la clé**, le manifeste, les versions,
   l'instantané choisi, le nom, l'identité, **l'admission** (les ressources de la fiche doivent tenir dans ce qui reste : un Spark trop gros est refusé, jamais écourté), l'adresse, l'espace de travail, et **ce que la fiche rétablira à l'extérieur** — routes, ports, réseaux — avec **chaque conflit nommé**
   (« le domaine … est déjà routé vers le Spark … »). Vous choisissez **l'état au moment de la sauvegarde** ou **un instantané** : la copie est alors ramenée à lui, et la fenêtre dit **ce qu'il laisse sur le S3** (les plus récents n'y sont pas) avant le geste. Le nom proposé est celui de la sauvegarde s'il est libre, sinon
   « nom-recupere » ; vous pouvez le changer. **Changer la saisie périme les contrôles** : le bouton *Récupérer* se désactive et dit pourquoi, jusqu'à *Relancer les contrôles*. Un contrôle qui échoue le garde désactivé : **c'est le serveur qui refuse**, l'écran n'est qu'une aide.
2. **Déroulé.** La récupération court en arrière-plan — un import se compte en Gio. Les étapes se disent en toutes lettres (contrôles, registre, import, instantanés, fiche) ; **aucun pourcentage n'est annoncé** : le disque est importé d'un flux dont la taille n'est pas connue d'avance. **Fermer la fenêtre ne l'arrête pas** ; le Spark apparaît dans la liste quand elle est finie.
3. **Rapport.** Ligne par ligne : ce qui est **rétabli** (clés SSH, environnement dont les secrets sont **rechiffrés avec le coffre de cette Forge**, notes, projets, sondes, SLA, réseaux privés, routes, ports, protection), ce qui est **en conflit** (nommé, jamais écrasé : un autre Spark garde son domaine ou son port, un réseau absent n'est jamais créé)
   et ce qui n'a pas pu être appliqué (une route que Caddy refuse reste enregistrée, « non appliquée »). **Le Spark est rendu arrêté** : le démarrer est un geste ordinaire, une fois le rapport lu. Il reprend **son identité d'origine** quand elle est libre — ses sauvegardes redeviennent son historique, ses instantanés retrouvent leurs coches —,
   sinon c'est une **copie** (identité neuve, sans coche, adresse d'`eth0` du registre). Si la récupération échoue, la cause est dite telle quelle, le Spark à moitié récupéré **reste en erreur** (supprimez-le, puis relancez) et le S3 n'a pas été modifié.

![Le rapport de la récupération](images/m15-recuperation-rapport.jpg)

**Une récupération ne modifie jamais le S3**, et ne se lance pas pendant une sauvegarde ou une vérification en profondeur (le lien et le disque sont tenus). Elle est **journalisée et notifiée** (elle rend les clés SSH de la fiche).

### Depuis une autre Forge : la clé

Une sauvegarde faite par **une autre Forge** du même bucket — le cas d'une Forge perdue, remplacée par une neuve — ne s'ouvre qu'avec **la clé de sauvegarde de cette Forge-là**, celle que vous avez gardée **ailleurs** (§ « La clé de sauvegarde »). La fenêtre la demande dans un champ à chasse fixe, sur plusieurs lignes pour qu'on puisse la relire entière.

![Récupérer depuis une autre Forge : la clé, la case « Garder comme clé de lecture », les contrôles](images/m15-recuperation-autre-forge.jpg)

- **La clé est vérifiée avant toute lecture** : la Forge la compare à ce que le bucket porte, et refuse **sans rien télécharger d'autre** une clé mal formée, une clé qui n'est celle d'aucune archive du bucket, ou une clé (la vôtre, par exemple) qui n'ouvre pas ce manifeste. Le message **ne cite jamais ce que vous avez tapé**.
- **La clé saisie n'est écrite nulle part** : ni au registre, ni au journal, ni dans le rapport. Elle vit le temps du geste.
- **La garder** (*Garder comme clé de lecture*) est une **coche explicite** qui demande **le mot de passe de la sauvegarde** : chiffrée avec le coffre de la Forge, elle ouvre ensuite les archives de l'autre Forge **sans être retapée**. Cette coche est **journalisée et notifiée** : qui détient cette clé lit tout ce que l'autre Forge a sauvegardé. Rien n'est gardé si la clé ne passe pas les contrôles.
  Les clés gardées se lisent dans la section *Clé de sauvegarde* — **par leur identifiant, jamais la clé** — avec **Retirer** (confirmation dans la page, mot de passe) et **Ajouter une clé de lecture** (sans récupérer).

![Les clés de lecture, dans la section Clé de sauvegarde](images/m15-cles-de-lecture.jpg)

**Ce que la récupération ne rétablit pas, et ce qu'elle ne prouve pas.** Les Sparks en mode CPU à **cœurs attribués** (`dedicated`, `shared-pinned`) sont refusés. L'état applicatif est celui d'un arrêt brutal. Un Spark récupéré depuis une autre Forge est **non sauvegardé** dans cette Forge jusqu'à sa première sauvegarde ici. **Elle n'a pas été éprouvée sur un Incus réel** : le retrait de la MAC d'une copie,
l'import d'un export de plusieurs Gio et le retour au bout du compte d'un fichier écrit avant l'instantané restent à prouver sur la Forge.

## Les gestes

Chacun demande le mot de passe de la sauvegarde.

- **Vérifier maintenant** — rejoue les douze vérifications, **y compris l'envoi d'une part de 5 Mio** (une écriture de sonde,
  supprimée aussitôt).
- **Modifier la destination** — repasse par la vérification. La clé est **conservée**, ainsi que sa confirmation : changer de
  bucket ne redemande pas de prouver la garder. Les archives **ne se déplacent pas** : elles restent à l'ancienne destination.
  Laisser la clé secrète vide conserve celle qui est enregistrée ; l'identifiant d'accès, lui, ne s'affiche que masqué : il se
  ressaisit.
- **Désactiver** — une confirmation dans la page nomme la conséquence, puis le mot de passe. Journalisé et **notifié**.
- **Réactiver** — la destination est **revérifiée** avant d'être rétablie.
- **Garder / Ajouter / Retirer une clé de lecture** — le mot de passe est demandé (voir « Depuis une autre Forge : la clé »).

Récupérer, lui, **n'en demande pas** : il n'écrit jamais sur le S3 et ne montre aucune clé ; seule la coche *Garder comme clé de lecture* en exige un.

## Ce qui est garanti, et ce qui ne l'est pas

- Ni la clé secrète du S3 ni la clé de sauvegarde ne sont lisibles en clair sur la Forge, dans une réponse ou dans le journal.
- **Les noms de Spark, les dates et les tailles apparaîtront en clair dans les noms d'objets** du S3 : seul le contenu est chiffré.
- Un bucket **sans versionnage ni verrou d'objet** laisse la Forge supprimer des archives : qui la compromettrait pourrait les
  effacer. La vérification V10 le signale ; le remède est chez le fournisseur.
- La Forge **ne sait pas combien d'espace il reste** chez le fournisseur : elle le saura le jour où une écriture sera refusée.
- Cette section **n'a pas encore été éprouvée contre le S3 d'un fournisseur réel** : le protocole l'a été contre un S3 local, pas
  le comportement propre à un fournisseur (région imposée, limites de taille). Une configuration qui échoue chez le vôtre
  vaut d'être signalée.
