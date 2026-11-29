# M15 · Sauvegarder les disques hors de la Forge

Un instantané (voir [M9](M9-instantanes.md)) vit **sur la même machine** que le Spark : il ne protège pas de la perte de la
Forge. La **sauvegarde externe** envoie des archives sur un **S3** — chez un fournisseur ou le vôtre —, chiffrées **avant**
l'envoi par la Forge : le fournisseur n'en lit rien.

> **Ce que cette section fait aujourd'hui, et ne fait pas encore.** L'onglet *Sauvegarde* règle et surveille **la destination** (l'adresse, les droits
> du compte, la clé qui chiffre les archives) et **gère les sauvegardes** : il liste ce que le S3 porte, les vérifie, les purge. **Dès que la destination
> est saine** (clé confirmée), la Forge sauvegarde **d'office** : un instantané — le vôtre, ou celui du SLA — déclenche, après 10 minutes sans nouvel
> instantané, un export chiffré du Spark ; chaque instantané dit s'il est sauvegardé ([M9](M9-instantanes.md)), et la confirmation de suppression d'un Spark
> le dit avant de détruire ([M10](M10-supprimer.md)). Une destination configurée mais **non finalisée** n'envoie rien. **Ce que la console ne sait pas encore faire :
> récupérer un Spark** depuis une sauvegarde — elle les conserve, les compte et les vérifie, elle ne les restaure pas.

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

Un **bandeau** — *« N Sparks sauvegardés ne sont pas sur cette Forge »* — compte ceux qui n'ont plus de Spark ici. Leurs sauvegardes **restent sur la destination** ; la console ne sait
**pas encore les récupérer**. Les Sparks d'**une autre Forge** se lisent, ils ne se modifient pas depuis celle-ci : **une Forge ne purge que ses propres sauvegardes**.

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

## Ce qui est garanti, et ce qui ne l'est pas

- Ni la clé secrète du S3 ni la clé de sauvegarde ne sont lisibles en clair sur la Forge, dans une réponse ou dans le journal.
- **Les noms de Spark, les dates et les tailles apparaîtront en clair dans les noms d'objets** du S3 : seul le contenu est chiffré.
- Un bucket **sans versionnage ni verrou d'objet** laisse la Forge supprimer des archives : qui la compromettrait pourrait les
  effacer. La vérification V10 le signale ; le remède est chez le fournisseur.
- La Forge **ne sait pas combien d'espace il reste** chez le fournisseur : elle le saura le jour où une écriture sera refusée.
- Cette section **n'a pas encore été éprouvée contre le S3 d'un fournisseur réel** : le protocole l'a été contre un S3 local, pas
  le comportement propre à un fournisseur (région imposée, limites de taille). Une configuration qui échoue chez le vôtre
  vaut d'être signalée.
