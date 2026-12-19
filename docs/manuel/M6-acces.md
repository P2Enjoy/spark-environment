# M6 · Accéder à un Spark

![Le panneau des clés et le fragment de configuration SSH](images/m6-cles.png)

## Autoriser une clé

Le panneau **Clés autorisées** accorde à ce Spark une clé du registre commun, ou
enregistre une clé nouvelle qui sera accordée dans la foulée.

**Seules des clés publiques sont acceptées.** Une clé privée collée par erreur
est refusée par le registre — pas détectée plus tard, refusée à l'écriture.
L'empreinte affichée est celle qu'`ssh-keygen -lf` affiche, pour que vous
puissiez comparer sans traduire.

Révoquer ne demande pas de confirmation : le geste est réversible, la clé reste
au registre. Mais révoquer la **dernière** clé ferme le Spark à tout le monde, et
le panneau vous le dit avant le geste.

Retirer une clé du **registre commun** — donc de tous les Sparks à la fois — ne
se fait pas depuis cet écran.

## Cloner un dépôt privé : l'identité du Spark

![La section Identité du Spark : la clé publique, son empreinte, et le bouton de copie](images/m6-identite.png)

Le panneau **Identité du Spark**, sous les clés autorisées, sert au sens
**inverse** : il ne s'agit plus de qui entre dans votre Spark, mais de ce que
votre Spark **présente** quand il sort — à GitHub par exemple, pour cloner un
dépôt privé.

Ne confondez pas les deux. Une clé autorisée laisse quelqu'un entrer ; l'identité
authentifie la cellule auprès d'un tiers. Coller l'identité du Spark dans les
clés autorisées donnerait au dépôt distant un accès à votre Spark.

**Créer l'identité** fabrique une paire de clés **dans** le Spark. La clé privée
y naît et n'en sort jamais : ni la console, ni l'API, ni le journal ne la lisent.
Seule la partie publique s'affiche.

Ensuite :

1. **Copier la clé publique** la met dans votre presse-papier. Si votre
   navigateur refuse la copie — cela arrive hors connexion sécurisée —, le texte
   reste sélectionnable : prenez-le à la souris, l'écran vous le dit.
2. Sur GitHub, ouvrez le dépôt → *Settings* → *Deploy keys* → *Add deploy key*,
   et collez-la. Laissez **Allow write access** décoché si votre Spark n'a qu'à
   cloner.
3. Dans le Spark, `git clone git@github.com:…` fonctionne alors sans mot de
   passe.

Le commentaire de la clé porte le nom du Spark (`spark:mon-spark`) : dans une
liste de clés de déploiement, vous saurez laquelle retirer le jour venu.

### Poser la clé depuis la console : le dépôt GitHub du Spark

Sous l'identité, la carte **Dépôt GitHub** évite la copie à la main. Elle n'apparaît
que si l'identité existe, et il faut qu'un jeton GitHub soit posé sur **votre poste**
(voir plus bas). Sans jeton, la carte le dit et la copie manuelle ci-dessus reste le
chemin.

**Un Spark sert un seul dépôt.** C'est un choix de ce produit : l'identité d'un Spark est
une clé unique, et la clé de déploiement d'un dépôt est faite pour ce dépôt seul.

1. Saisissez le dépôt sous la forme `propriétaire/dépôt`, par exemple `p2enjoy/crm`.
2. **Vérifier** (ou *Entrée* dans le champ) relit ce que GitHub porte, avec l'heure du
   relevé. La clé est :
   - *non posée* ;
   - *posée · lecture seule* ;
   - *posée · écriture* ;
   - *périmée* : une clé porte le nom de ce Spark, mais ce n'est plus sa clé — vous
     avez remplacé l'identité depuis. Le bouton devient **Remplacer la clé périmée**.
3. **Poser la clé en lecture seule** la met chez GitHub : le Spark peut cloner. Pour
   qu'il puisse aussi pousser, cochez **Autoriser l'écriture** ; la console vous demande
   alors de confirmer.
4. **Retirer la clé…** la supprime du dépôt, après confirmation. Le Spark ne pourra plus
   cloner ce dépôt ; vous pouvez la reposer à tout moment.

Ce que la console fait, et ne fait pas :

- elle pose **la clé que le Spark présente**, lue dans la cellule — jamais un texte que vous
  fourniriez ;
- elle ne touche **que** la clé de ce Spark. Les autres clés du dépôt ne sont ni affichées
  ni modifiées ;
- elle ne change pas l'accès d'une clé déjà posée : pour passer de la lecture à l'écriture,
  retirez-la puis posez-la de nouveau ;
- chaque pose, remplacement ou retrait entre au **journal** du Spark (dépôt, empreinte,
  accès), jamais le jeton ni la clé.

Quand GitHub refuse, l'écran dit pourquoi : jeton refusé ou expiré, permission
« Administration » manquante, dépôt introuvable **ou** jeton sans accès à ce dépôt
(GitHub ne distingue pas les deux), clé déjà posée ailleurs.

**Le jeton.** Sur GitHub, créez un jeton d'accès personnel *fine-grained*, limité aux
dépôts de vos Sparks, avec la permission de dépôt **Administration** en lecture et
écriture — la seule qui ouvre la gestion des clés de déploiement. C'est un pouvoir large
sur ces dépôts : ne le partagez pas, révoquez-le s'il fuit. Posez-le dans le fichier
`.env` de la console, sur votre poste, sous le nom `SPARK_GITHUB_DEPLOY_TOKEN`. Il ne va
jamais sur la Forge.

**Pour quel compte la clé est-elle faite ?** La ligne **Dans la cellule** du panneau
vous le dit.

- Sur un Spark **enraciné**, la clé est celle de `root` : `/root/.ssh/id_ed25519`.
- Sur un Spark amorcé en **rootless**, la clé est celle du compte `spark-docker`,
  celui qui fait tourner votre pile et qui clone vos dépôts :
  `/home/spark-docker/.ssh/id_ed25519`. Une clé gardée sous `/root` lui serait
  illisible, et le clone échouerait alors même que GitHub connaît la clé.

Dans ce second cas, le compte **lit** sa clé mais ne peut ni la supprimer ni la
remplacer : seul le bouton de la console le fait.

**Avant le premier amorçage, le compte n'est pas encore fixé.** C'est l'amorçage qui
décide du mode — enraciné, ou rootless si vous cochez la case —, et la console ne peut
pas le savoir d'avance. Vous pouvez quand même créer l'identité tout de suite, et la
poser chez GitHub pendant que la cellule s'installe : la clé naît sous `/root`, et le
panneau l'indique par une ligne **Compte** qui vaut *root, jusqu'à l'amorçage* (c'est
l'état que montre l'illustration en tête de cette section).

Si vous amorcez ensuite en **rootless**, l'amorçage **remet cette clé au compte
`spark-docker`**, sans la changer : même clé, même empreinte, rien à modifier chez
GitHub. Le compte rendu de l'amorçage le dit par une ligne *identité SSH du compte
rootless*, marquée **repris**, avec l'empreinte. L'exemplaire de `root` reste en place.
Si vous amorcez en enraciné, la clé reste celle de `root`, qui est alors le bon compte.

L'amorçage ne fabrique jamais de clé, et ne remplace jamais celle que le compte
`spark-docker` porte déjà — par exemple après un **Remplacer…**.

**Un Spark rootless amorcé avant cette correction, dont l'identité est restée sous
`/root`**, affiche *Aucune identité* : le compte `spark-docker`, lui, n'en a pas.
Cliquez **Amorcer ce Spark** (en rootless) : rien n'est réinstallé, et la clé est
remise au compte. **Créer l'identité** donne le même résultat. Dans les deux cas, c'est
la même clé, la même empreinte, et vous n'avez rien à modifier chez GitHub.

**Un Spark arrêté ne montre pas son identité.** L'écran dit alors *illisible*, et
non *aucune identité* — ce n'est pas la même chose, et le geste attendu est de
démarrer le Spark, pas d'en créer une seconde.

**Remplacer une identité est irréversible.** L'ancienne clé cesse aussitôt d'être
valide : tout dépôt où vous l'aviez posée refusera ce Spark jusqu'à ce que vous y
ajoutiez la nouvelle. Sur un Spark rootless, l'exemplaire de `root` reste valide chez le
tiers tant que vous ne l'y avez pas retiré : pensez à le retirer aussi. C'est pourquoi l'écran vous demande de frapper le nom du
Spark avant d'engager le geste. Créer une identité qui n'existe pas encore, en
revanche, ne casse rien et ne demande rien.

## Amorcer le Spark, une fois

**Un Spark neuf n'a pas forcément de serveur SSH, et jamais de moteur Docker.**
Vos clés y sont bien écrites, mais rien n'écoute nécessairement : la connexion
décrite plus bas ne peut pas aboutir tant que ce premier geste n'a pas eu lieu.

La section **Amorçage**, sur la fiche du Spark, s'en charge.

### Sur quelles images il fonctionne, et ce qu'il y pose

L'amorçage lit la distribution **dans** votre cellule, et pose ce qu'elle sait
recevoir. Toutes n'en reçoivent pas autant, et **le catalogue d'images vous le
dit pour chaque entrée**, dans la colonne *Ce que l'amorçage y pose* :

| Ce que vous choisissez | Ce que le Spark reçoit |
|---|---|
| Debian, Ubuntu, Linux Mint | serveur SSH, vos clés, `git`, **Docker et Compose** |
| Fedora, CentOS, AlmaLinux, Rocky | serveur SSH, vos clés, `git`, **Docker et Compose** |
| Alpine, Arch, openSUSE, Kali, Devuan, Void, ALT | serveur SSH, vos clés et `git` — **pas de Docker** |
| Gentoo | serveur SSH et vos clés — ni `git` ni Docker |
| Busybox, NixOS, Slackware, OpenWrt… | rien : la cellule tourne, à vous de l'équiper |

**`git` fait partie de l'amorçage.** C'est l'outil qui clone vos dépôts avec
l'identité du Spark (voir plus bas). Les images de distribution ne le portent
généralement pas : l'amorçage le pose depuis les paquets de la distribution, s'il
manque, et laisse en place celui qui est déjà là. Seule exception : Gentoo, dont
l'image n'a pas d'arbre de paquets — vous l'y installerez vous-même.

**Pourquoi certaines n'ont pas Docker.** Docker ne publie de dépôt officiel que
pour une partie des distributions. Le paquet livré par la distribution
elle-même, lui, ne fonctionne pas dans un Spark : son profil de sécurité est
trop ancien, et vos conteneurs démarreraient pour mourir aussitôt. Le produit
préfère donc vous le dire que vous poser quelque chose qui ne marchera pas.

**Un Spark sans Docker reste un Spark entier.** Il est joignable en SSH, il
reçoit ses variables, ses secrets et son briefing, il a son terminal, ses
routes, ses instantanés et ses mesures. Sa fenêtre n'affiche simplement pas
d'onglet *Docker* — il n'y aurait rien à y regarder.

L'écran de création vous le dit **avant** de créer le Spark, au moment où le
choix ne coûte encore rien.

![L'amorçage relève ce qui manque avant d'agir](images/m6-amorcage.png)

### Relever d'abord

Le bouton **Relever l'état** regarde ce qui est déjà là. Il n'installe rien, et
il ne part pas tout seul : il exécute une commande **dans** votre Spark, et la
console ne s'y invite pas à chaque coup d'œil. Tant que vous ne l'avez pas
demandé, l'écran dit qu'il ne sait pas — il n'affiche pas « tout va bien » par
défaut.

Six éléments, chacun avec son état :

| Élément | Ce que c'est |
|---|---|
| serveur SSH | ce qui vous laissera entrer |
| clés d'accès | celles que vous avez autorisées |
| git | ce qui clone vos dépôts ; la ligne donne sa version |
| dépôt Docker amont | d'où vient le moteur, et pour quelle distribution |
| moteur Docker | ce qui fait tourner votre pile |
| greffon Compose | `docker compose` |

Sur une image sans Docker, les trois lignes Docker n'apparaissent pas ; sur
Gentoo, la ligne *git* non plus. Une ligne qui n'apparaît pas est quelque chose
que l'amorçage ne pose pas sur cette image, pas un manque à combler.

**Un Spark amorcé avant que `git` n'en fasse partie** affiche une ligne *git*
« absent » si son image ne le portait pas. Relancez l'amorçage : il ne pose que
`git`, et ne touche ni au moteur Docker ni à votre pile.

**Aucune clé accordée n'est jamais « en place ».** Un Spark sans clé autorisée
est fermé à tout le monde : la ligne dit *absent*, et le dit en toutes lettres.
Un fichier vide qui correspond à un registre vide reste un Spark que personne
n'atteint.

Trois états, et le troisième mérite une explication : **« à corriger »**. Il ne
veut pas dire « absent ». Il veut dire présent *et* inutilisable.

Le cas concret est celui du paquet `docker.io` fourni par Debian. Il s'installe,
il démarre, `docker --version` répond — et **vos conteneurs meurent au
démarrage**, avec une erreur qui ne dit pas pourquoi (`socketpair() failed`). Son
profil de sécurité est trop ancien pour fonctionner dans un Spark. L'amorçage le
remplace par le moteur du dépôt officiel de Docker, qui fonctionne sans rien
désactiver.

C'est pour ce cas que l'écran distingue trois états et non deux : un Spark où
Docker est « présent » peut être un Spark où rien ne tournera.

**« À corriger » couvre un second cas, celui du dépôt qui ne correspond pas.** Un
Spark peut porter un dépôt Docker parfaitement joignable, mais qui nomme une
autre distribution que la sienne — une Ubuntu servie par le dépôt Debian, par
exemple. Rien ne s'en plaint tant qu'on ne demande pas de paquet : c'est à
l'installation que tout s'arrête. La ligne *dépôt Docker amont*, et le cas
échéant la ligne *moteur Docker*, passent alors en « à corriger », et l'amorçage
réécrit le dépôt puis repose le moteur depuis le bon.

Vos images et vos volumes Docker ne sont **pas** touchés par cette réparation :
seul le moteur est remplacé, et il redémarre.

**Troisième cas : le paquet est là, le moteur ne répond pas.** Une installation
interrompue laisse le paquet posé sans qu'il soit utilisable — c'est ce qui
arrive après un échec dû à un dépôt qui ne correspondait pas. La ligne dit alors
« à corriger » et l'explique. Elle ne dira jamais « en place » sans rien
d'autre : une ligne qui se dit présente sans pouvoir se décrire n'est pas une
ligne présente.

### Puis amorcer

### La clé de la console est accordée au passage

L'amorçage n'équipe pas seulement la cellule : il vous en **ouvre l'accès**.

La clé que votre console emploie pour joindre la Forge — celle qu'OpenSSH y
présente, pas une autre — est accordée à ce Spark. La confirmation vous dit
laquelle, sous son nom, **avant** que vous n'engagiez le geste.

Elle entre au **registre**, comme n'importe quelle clé autorisée : vous la
retrouvez dans l'onglet *Clés*, et vous pouvez l'y révoquer. Ce n'est pas un
détail d'implémentation. Une clé posée directement dans la cellule aurait
fonctionné, puis **disparu** au premier changement de clés — le fichier y est
réécrit en entier depuis le registre à chaque fois.

**Si la console n'emploie aucune clé** — un serveur local n'en a pas besoin, un
agent SSH muet n'en déclare aucune —, l'écran le dit et n'en accorde aucune. Le
Spark sera équipé, mais vous ne pourrez pas vous y connecter tant que vous
n'aurez pas autorisé une clé depuis l'onglet *Clés*.

**Amorcer ce Spark** demande une confirmation, et elle dit ce qui va se passer :
la console exécute des commandes **en root dans la cellule**, sans passer par
SSH — puisque c'est justement ce qui n'existe pas encore. C'est le seul geste du
produit qui emprunte ce chemin en dehors du dépannage, et il est inscrit au
journal sous une entrée qui lui est propre.

**Seuls les manques sont installés.** Ce qui est déjà en place n'est pas touché,
et ce n'est pas une optimisation : réinstaller « au cas où » redémarrerait le
moteur Docker du Spark, donc ce qu'il fait tourner. Vous pouvez donc relancer
l'amorçage sans risque — s'il n'y a rien à faire, il ne fait rien et vous le dit.

Le compte rendu donne le sort de **chaque** ligne : inchangé, installé, ou
échoué. Jamais un « succès » global, qui laisserait croire que tout a été fait
alors qu'on n'a agi que sur une partie.

**Une installation qui échoue s'arrête là, et dit pourquoi.** Elle ne poursuit
pas les lignes suivantes, et le message ne se réduit pas à un code : il porte les
dernières lignes de l'erreur, telles que la cellule les a écrites. C'est
généralement `apt` qui parle, et c'est lui qu'il faut lire.

**Après un échec, l'écran ne conclut plus rien.** Le verdict « cette cellule est
complète » disparaît, même s'il était vrai avant le geste : ce qu'on savait
n'est plus su. Relevez à nouveau pour retrouver l'état réel.

**Comptez plusieurs minutes.** L'amorçage télécharge et installe de vrais
paquets ; l'écran reste occupé pendant tout ce temps, sans détailler son
avancement. Ne relancez pas le geste : le compte rendu arrive à la fin, et il
dira ce qui a été fait.

### Le mode rootless, si vous le voulez

La confirmation propose une case : **installer Docker en mode rootless**. Elle est
décochée, et c'est un choix, pas un oubli.

En rootless, le moteur Docker tourne sous un compte non privilégié *à l'intérieur*
de votre Spark. Trois choses changent, et il vaut mieux les savoir avant :

- **les ports sous 1024 deviennent impossibles à publier dans la cellule.** Si
  votre pile écoute sur 80 ou 443 à l'intérieur, elle ne démarrera pas telle
  quelle ;
- **certaines piles Compose existantes ne fonctionnent pas sans retouche.** Or
  reprendre une pile sans la réécrire est précisément ce que ce produit vous
  promet ;
- **votre Spark est déjà une cellule non privilégiée** sur la Forge. Le rootless
  est une seconde couche, pas la première : vous n'êtes pas sans protection si
  vous ne le cochez pas.

C'est pourquoi le défaut est le mode ordinaire. Le rootless est offert à qui le
demande en connaissance de cause, pas recommandé par défaut.

### Ce que l'amorçage ouvre pour vous en rootless

Le compte rendu d'un amorçage rootless porte une ligne de plus : **« réseau de la
pile rootless »**. Voici ce qu'elle recouvre, parce que c'est un geste qui touche
à la configuration de votre cellule et que vous devez pouvoir le défaire.

Les distributions récentes livrent deux profils de sécurité — `rootlesskit` et
`slirp4netns` — qui, **tels quels, interdisent au moteur Docker non privilégié de
créer le moindre socket réseau**. Concrètement : aucune image ne peut être
téléchargée, et le message d'erreur parle de résolution de nom, ce qui envoie
chercher au mauvais endroit.

L'amorçage ajoute donc deux lignes, dans le fichier d'extension que chaque profil
prévoit lui-même — `/etc/apparmor.d/local/rootlesskit` et
`/etc/apparmor.d/local/slirp4netns` :

    network inet,
    network inet6,

C'est la plus petite règle qui fonctionne : elle autorise les connexions IP, et
**rien d'autre** — pas la capture de paquets bruts, par exemple. Elle n'accorde
à votre pile rien que vous ne puissiez déjà faire depuis le compte `root` de
votre Spark, et elle ne touche ni au mode enraciné, ni à la manière dont votre
cellule résout les noms.

Pour la retirer : supprimez les deux fichiers et rechargez les profils. Sachez
seulement que votre moteur rootless cessera alors de pouvoir télécharger des
images. Un amorçage rejoué les repose ; s'ils sont déjà en place, il ne touche à
rien et ne redémarre pas votre moteur.

### Ce choix ne se reprend pas

**Un amorçage ne bascule jamais un Docker déjà installé d'un mode à l'autre**, et
il refuse si vous le lui demandez.

Ce n'est pas une limitation qu'on lèvera : basculer déplacerait le moteur sous un
autre compte, et avec lui vos conteneurs, vos volumes et vos réseaux. Autrement
dit ce qui tourne, sans que vous l'ayez demandé. Le refus vous dit quel mode est
en place et lequel vous avez demandé.

Le choix se fait donc **au premier amorçage**, tant que rien ne tourne — et
l'écran ne vous propose la case qu'à ce moment-là. Ensuite, la ligne *moteur
Docker* vous rappelle dans quel mode votre Spark tourne.

**Si elle affiche « mode indéterminé »**, c'est que le moteur est bien installé
mais qu'**aucun démon ne tourne** — ni enraciné, ni rootless. Ce n'est pas la
même chose qu'un mode absent : l'écran ne le devine pas, il vous dit qu'il ne
l'a pas trouvé. Démarrez le démon, puis relevez à nouveau. C'est l'état typique
d'un amorçage rootless interrompu avant que son service utilisateur n'ait
démarré.

Si un premier amorçage rootless a été interrompu avant que son démon utilisateur
ne démarre, redemander **le même mode rootless** le reprend. Ce n'est pas une
bascule : aucun démon root ne tourne alors, et rien de votre pile n'est déplacé.
Un démon enraciné réellement actif, lui, reste refusé comme ci-dessus.

### Ce que l'amorçage ne fait pas

Il n'installe pas votre application, ne pose pas vos variables, ne gère pas vos
versions. Il rend le Spark joignable et capable de faire tourner une pile
Compose, et s'arrête là.

Un Spark **protégé** refuse l'amorçage : il installe des paquets et redémarre des
services, ce que la protection est là pour arrêter. Levez-la d'abord.

## Se connecter

Un Spark **n'expose jamais son port 22**. L'accès se fait par rebond sur la Forge,
dont le `sshd` est la seule porte du système.

### La commande toute prête

Dans l'onglet **Infos** du Spark, la section **Accès** porte un bloc *Se
connecter en SSH* : une ligne par compte où vous pouvez entrer, avec la commande
complète et un bouton **Copier**. Collez-la dans un terminal, elle fonctionne
telle quelle :

```
ssh -o HostKeyAlias=spark-5f3a9c0e1b2d4f6a8c0e1b2d -J exploitation@ma-forge.exemple:2222 root@10.77.0.16
```

![La section Accès : la commande de root, copiée, et la raison pour laquelle ce Spark n'a qu'une porte](images/m6-connexion.png)

- **Le rebond est celui de la console.** `-J` désigne le compte, l'hôte et le
  port par lesquels votre console joint cette Forge — ceux de l'inventaire
  *Serveurs*. Une console servie sur la Forge elle-même n'a rien à sauter : la
  commande est alors un simple `ssh -o HostKeyAlias=spark-… root@10.77.0.x`.
- **`HostKeyAlias` nomme le Spark, pas son adresse.** Toutes les Forges ont le
  même réseau privé, et une adresse libérée est reprise par le Spark suivant :
  sans cette option, votre `~/.ssh/known_hosts` retiendrait la clé du Spark sous
  `10.77.0.x`, et le Spark d'une autre Forge à la même adresse serait refusé
  pour « REMOTE HOST IDENTIFICATION HAS CHANGED ». L'alias est l'identifiant du
  Spark : il ne change jamais, et il n'appartient qu'à lui. Si ce message
  apparaît malgré tout avec l'alias, c'est **ce** Spark qui présente une autre
  clé : vérifiez-le avant d'aller plus loin.
- **Les comptes suivent l'amorçage.** `root` est toujours là : c'est la porte
  d'administration. `spark-docker` n'apparaît que sur un Spark **amorcé en
  rootless** — c'est le compte qui fait tourner la pile (voir *Déployer votre
  pile*, plus bas). Sur un Spark enraciné, jamais amorcé ou sans Docker, le bloc
  le dit sous la commande de root.
- **« copiée »** n'apparaît que si le navigateur a accepté la copie. S'il la
  refuse, sélectionnez la commande à la souris : elle reste affichée.
- **Il faut une clé autorisée** dans l'onglet **Clés** : la commande vous dit
  où frapper, pas qui vous êtes.
- Si la console ne sait pas par où rejoindre la Forge, le bloc le dit au lieu
  d'afficher une commande qui échouerait ; le fragment ci-dessous reste alors
  la voie.

Ces commandes sont les mêmes, au caractère près, que celles du *Dossier pour un
agent* (M8).

### Le fragment `ssh_config`

Pour un alias durable, l'onglet **Clés** donne le fragment à coller dans votre
`~/.ssh/config` :

```sshconfig
Host mon-spark
    HostName 10.77.0.x
    HostKeyAlias spark-…
    User root
    ProxyJump spark-host
```

Ce fragment est produit par le serveur à partir du registre. Ne le retapez pas :
vous créeriez une seconde vérité sur l'adresse.

### Après la mise à jour qui a introduit l'alias

À la première connexion après cette mise à jour, OpenSSH ne connaît pas encore
l'alias : il vous demande, une fois par Spark, d'accepter sa clé (la console,
elle, l'accepte d'elle-même, comme pour un Spark neuf). Les anciennes lignes
retenues sous `10.77.0.x` ne servent plus. La console n'y touche jamais ; vous
pouvez les retirer vous-même, adresse par adresse :

```bash
ssh-keygen -R 10.77.0.16
```

Le serveur SSH du Spark n'accepte que l'authentification par clé. Le mot de passe
est désactivé, y compris pour `root` : un Spark n'a pas de mot de passe à
deviner.

## Lire le briefing, y compris depuis un agent

Le message qui apparaît à l'ouverture d'un shell ne suffit pas à un agent :
`ssh mon-spark 'commande'` ne l'affiche pas. Lisez donc le briefing explicitement,
sans shell interactif :

```bash
ssh mon-spark 'cat /etc/spark/BRIEFING.md'
```

Le même contenu structuré est disponible dans `/etc/spark/briefing.json`. Il
nomme les quotas qui font foi, les routes et ports déjà déclarés, les **noms**
des variables reçues, leurs deux fichiers et les pièges connus. Il ne recopie
jamais de valeur secrète : elles restent dans les fichiers d'environnement
décrits plus haut.

Il dit aussi **ce qui surveille la cellule** : la section « Surveillance de ce Spark » liste les sondes de
santé posées (voir [M14](M14-sante.md)) — nom, type, cible, cadence, seuil — et ce qu'une sonde a le droit de faire
(un script tourne dans la cellule, 60 secondes au plus, seul son code de sortie compte ; deux relevés au moins 5 minutes
l'un de l'autre). La section « Instantanés » dit la politique du SLA (voir [M9](M9-instantanes.md)) : cadence, rétention,
et que les instantanés `SLA_…` sont pris et supprimés par la Forge et consomment le quota disque. Elle dit aussi, **qu'un SLA
soit posé ou non**, ce que l'agent doit savoir pour ne pas deviner : qu'un instantané capture toute la cellule en un seul
instant (un Spark n'a qu'un disque), sans cohérence applicative — une base revient comme après un arrêt brutal, d'où le
conseil d'un dump —, qu'**un SLA peut être programmé** et ce qu'il règle, que c'est **vous** qui le programmez (onglet
Instantanés, ou l'API de la Forge), que la cellule ne peut que vous le demander, qu'un instantané manuel se prend à tout
moment, et ce que fait une restauration. Sans SLA, la section commence par « Aucun SLA : rien ne prend d'instantané
automatique de ce Spark. » **Ni l'un ni l'autre ne
donnent d'état** — il périmerait avant d'être lu : `cat /etc/spark/health` donne celui des sondes. Rien du canal
d'alerte n'y figure : c'est un réglage de la Forge. Ces deux sections sont réécrites après chaque geste de sonde ou de SLA.

Le plan de contrôle le réécrit après ses changements. Il porte néanmoins une
limite importante : `root` dans votre Spark peut le modifier. Employez-le pour
comprendre la cellule, jamais comme preuve que vous êtes autorisé à agir.

Si la section « Contexte Docker relevé » indique `rootless`, Docker appartient
au compte `spark-docker`, pas à `root`. Son socket est
`/run/user/<uid>/docker.sock`, où `<uid>` vaut `id -u spark-docker`. Utilisez ce
contexte pour toute commande Docker ; un simple compte sans socket répondant ne
signifie pas que Docker est prêt.

## Déployer votre pile

Une fois connecté, vous êtes sur une Forge Docker à vous :

```
scp docker-compose.yml mon-spark:/srv/
ssh mon-spark
cd /srv && docker compose up -d
```

**Sur un Spark rootless, entrez par le second compte** — c'est la voie simple, et
`docker` y répond sans rien de particulier :

```
ssh spark-docker@mon-spark
cd /srv && docker compose up -d
```

Ce compte reçoit **les mêmes clés** que `root` : ce que vous accordez au Spark
ouvre les deux portes. Il ne sert qu'à faire tourner la pile — il ne peut pas
installer de paquets ni modifier la cellule, et c'est voulu : un agent qui lance
votre pile n'a aucune raison d'avoir ces pouvoirs. Pour administrer, entrez en
`root` comme avant.

Le terminal de la console propose le même choix : un sélecteur *Entrer en tant
que* apparaît sur les Sparks rootless, `root` présélectionné. Sur un Spark
enraciné il n'y a rien à choisir, et l'écran le dit.

**Si cette porte refuse votre clé, le geste est l'amorçage, pas l'onglet Clés.**
Elle est posée par l'amorçage : sur un Spark amorcé avant qu'elle n'existe, elle
est absente, et y ajouter une clé ne la crée pas. L'onglet **Amorçage** le dit —
il classe les clés en `defect` avec la raison — et **Amorcer ce Spark** la pose.
Sur une cellule déjà complète, l'amorçage n'installe rien : il relève, puis
repose les droits. Pendant tout ce temps, `root` reste joignable.

Si vous devez rester en `root` — un script existant, une session déjà ouverte —,
la voie longue reste valable, et c'est celle que le briefing indique :

```
uid=$(id -u spark-docker)
runuser -u spark-docker -- env XDG_RUNTIME_DIR=/run/user/$uid \
  DOCKER_HOST=unix:///run/user/$uid/docker.sock docker compose up -d
```

Rien à réécrire. Docker vit à l'intérieur du Spark et vous appartient.

**Vos deux fichiers d'environnement sont lisibles par `spark-docker`.** C'est
nécessaire et ce n'était pas le cas avant : Compose lit `env_file:` sous le compte
qui lance la pile, et non sous `root`. Sur un Spark rootless, `/etc/spark/env` et
`/run/spark/secrets` appartiennent donc au groupe de ce compte, en lecture seule.
Si vous voyez encore un « permission denied » sur l'un des deux, redemandez
l'amorçage depuis la console : le geste ne réinstalle rien sur une cellule déjà
complète, il repose seulement ces droits.

**En revanche, vos propres fichiers restent les vôtres.** Une pile déposée dans
`/srv` par `root` n'est pas lisible par `spark-docker`, et `docker compose`
échouera à ouvrir votre `docker-compose.yml` ou ce qu'il monte — avec un
« permission denied » qui ne nomme pas la cause. Déposez-la sous un chemin que ce
compte peut lire, ou donnez-lui le groupe. Le plan de contrôle ne touche pas à vos
fichiers : ce serait décider à votre place de qui les lit.

**Ne pilotez pas le proxy de la Forge depuis Compose.** L'exposition d'un domaine
se déclare dans la console (voir [M7](M7-domaine.md)) : c'est le registre qui
connaît l'adresse de votre Spark, et deux mécanismes écrivant la même
configuration finissent par diverger.

### Recevoir vos variables d'environnement

La console peut déposer des variables dans votre Spark — une adresse de relais
SMTP, un point d'entrée S3, un jeton d'API. Elles arrivent dans **deux fichiers**,
à des chemins stables :

```
/etc/spark/env        vos variables ordinaires
/run/spark/secrets    vos valeurs déclarées SECRÈTES
```

Pour que votre pile les reçoive, **attachez les deux** à vos services :

```yaml
services:
  app:
    env_file:
      - /etc/spark/env
      - /run/spark/secrets
```

**Écrit une fois, et c'est tout** : une valeur que vous avez sélectionnée arrive
sans que vous retouchiez votre fichier de composition. La console ne distribue
jamais une entrée de Forge automatiquement : elle tient un catalogue, puis chaque
Spark choisit ce qu'il reçoit. Depuis l'onglet *Environnement* du Spark, cochez
l'entrée voulue ; la décocher la retire de ses fichiers. Ajouter plus tard une
entrée au catalogue ne change donc aucune de vos piles par surprise.

Trois choses valent d'être sues :

- **un conteneur lit ces fichiers à sa création**, et un redémarrage ne les
  relit pas. Pour qu'il prenne une nouvelle valeur, recréez-le :
  `docker compose up -d` dans la cellule, ou *Recréer* dans l'onglet Docker de
  la console (voir M8) ;
- **le second fichier est volatil.** Il vit en mémoire et disparaît à l'arrêt du
  Spark ; la console le repose à chaque démarrage, quelle qu'en soit la cause —
  y compris un `reboot` que vous tapez dans la cellule, après lequel il revient
  dans les quinze secondes (voir M8). C'est ce qui empêche un ancien instantané
  de ressusciter un secret que vous avez remplacé ;
- **une valeur peut contenir n'importe quoi** — espaces, guillemets, `$`,
  apostrophes. La console les écrit de façon à ce que Compose les rende intactes.

> Un Spark démarré **hors de la console** — un `incus start` à la main sur la
> Forge — n'aura pas ses secrets tant que la console ne l'a pas rattrapé.

> **Mesuré sur matériel réel**, pas sur la pile de développement : une pile
> Compose complète tourne dans un Spark non privilégié, sous AppArmor actif et
> sans contournement. La pile de développement, elle, ne lance aucun conteneur —
> elle sert à apprendre l'interface. Voir le §13 du [DAT](../DAT.md).
