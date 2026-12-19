# M7 · Exposer un domaine

Le contrat est simple : **domaine → Spark → port**.

![Déclaration d'une route publique](images/m7-route.png)

## Déclarer une route

Le port demandé est celui sur lequel écoute votre pile **dans le Spark**, pas
celui de la Forge. C'est l'erreur la plus fréquente : on saisit `443` en croyant
décrire l'entrée.

Le TLS est confié à la gestion automatique du proxy. **L'émission d'un certificat
suppose que le domaine résolve déjà vers ce serveur.** Un domaine mal pointé
produit un échec d'émission côté proxy, pas une panne du plan de contrôle, et
l'interface ne présentera jamais un certificat comme « actif » : elle ne le sait
pas.

Pour faire résoudre le domaine, voir « Pointer le domaine » ci-dessous.

## Ouvrir une route

Dans la section *Routes* d'un Spark, le domaine de chaque route est un **lien** : un clic
l'ouvre dans un **nouvel onglet**, sans quitter la console. Une petite icône « lien externe »
le suit, et les lecteurs d'écran annoncent « (s'ouvre dans un nouvel onglet) ».

- L'adresse ouverte est celle que la route **sert** : `https://` quand elle porte le TLS,
  `http://` quand elle est servie **en clair** (pastille « sans TLS »). Forcer `https://` sur
  une route en clair ne mènerait qu'à une erreur de connexion.
- Sur une route **TLS**, `http://` n'est plus servi : la Forge **renvoie** vers `https://`
  (code `308`, même chemin, même requête). Le lien de la console vise déjà `https://`. Un
  outil qui ne suit pas les redirections doit viser `https://` directement. Tant que le
  certificat d'une route n'est pas émis, ce renvoi mène à une page qui échoue : la page de la
  route dit où en est l'émission.
- Une route **non appliquée** reste liée : sa pastille « non appliquée » dit déjà pourquoi la
  page ne répond pas encore.
- Un **joker** (`*.monapi.fr`) n'est pas un lien : il ne désigne aucune adresse en particulier,
  c'est un modèle. Les noms qu'un joker s'est fait soustraire, listés sous lui, restent du
  texte aussi.
- L'onglet ouvert n'a aucun accès à la console et ne reçoit pas son adresse.

## Un domaine et tous ses sous-domaines

Une route peut porter une **étoile** en tête : `*.monapi.fr`. Elle sert alors
tous les sous-domaines d'un seul niveau — `api.monapi.fr`, `client42.monapi.fr` —
sans qu'il faille les déclarer un par un.

L'étoile ne vaut **qu'en tête et que sur un niveau**. `*.*.monapi.fr`,
`api.*.monapi.fr` et `*.fr` sont refusés, et le refus vous dit laquelle de ces
trois formes vous avez employée.

### Sortir un sous-domaine du lot

C'est le geste de la montée en charge : quand `api.monapi.fr` devient assez
chargé pour mériter son propre Spark, vous le déclarez **en nom exact** sur ce
Spark. Il prend aussitôt le pas sur l'étoile, sans que vous ayez à toucher à
cette dernière. Tout le reste continue de passer par elle.

**Le plus précis gagne toujours.** C'est la règle du DNS et celle du proxy ;
le produit n'en invente pas d'autre.

### Vous saurez toujours qui prend le pas sur quoi

Dans les deux sens, et c'est voulu :

* **au moment où vous déclarez** un nom déjà servi par l'étoile d'un autre
  Spark, un bandeau vous dit lequel. La déclaration réussit — c'est un geste
  légitime —, mais vous venez de détourner une adresse qui partait ailleurs, et
  vous devez le savoir ;
* **en consultant les routes** du Spark qui porte l'étoile, chaque nom qui lui a
  été soustrait apparaît sous elle, avec le Spark qui le sert.

Ce second point est celui qui sert le plus au dépannage. Un sous-domaine qui ne
répond pas comme les autres se diagnostique depuis l'étoile elle-même — sans
cela, on cherche dans la configuration du Spark porteur, où il n'y a rien à
trouver.

> **Limite connue.** Un certificat pour une étoile exige une validation par
> enregistrement DNS, que le produit ne réalise pas encore. Les noms exacts, eux,
> se valident normalement.

## Pointer le domaine

Chaque route porte un bouton **DNS**. Il ouvre une fenêtre qui lit les zones de
votre compte chez le fournisseur, et pose l'enregistrement qui fait résoudre ce
domaine vers votre serveur.

Le domaine n'est pas saisissable : il vient de la route. Le rendre modifiable
laisserait pointer un nom que le serveur ne route pas, c'est-à-dire un nom qui
répondrait « page introuvable ».

La zone la plus précise qui contienne le domaine est proposée d'avance. Si votre
compte porte à la fois `exemple.tech` et `staging.exemple.tech`, un domaine
`app.staging.exemple.tech` ira dans la seconde — écrit dans la première, il
serait invisible.

L'adresse demandée est celle du **serveur**, pas celle du Spark : un Spark vit
sur un réseau privé et n'a pas d'adresse publique. C'est le proxy qui répartit
ensuite par nom d'hôte.

Avant d'écrire, la fenêtre montre l'enregistrement exact qui partira, **et ce
qu'il va faire à ce qui est déjà en place** :

* « l'enregistrement sera posé » — rien n'occupe ce nom ;
* « il sera **remplacé** : *ancienne valeur* → *nouvelle valeur* » — la valeur
  remplacée est affichée, pas seulement annoncée ;
* « l'écrire ne changera rien » — la valeur en place est déjà la bonne.

Après, elle annonce ce qui a été **écrit** — jamais que le domaine est « prêt ».
La résolution demande le temps du délai d'expiration, et davantage si un
résolveur a déjà mis l'ancienne réponse en cache.

### Le domaine nu

`johndalia.com` sans sous-domaine est un cas ordinaire, et il fonctionne. La
fenêtre le signale — « il porte sur le domaine **nu** » — parce que le remplacer
déplace tout ce qui répond sur ce domaine, et pas seulement une de ses branches.

Vos serveurs de noms, votre messagerie et vos preuves de propriété ne sont **pas**
touchés : chaque écriture vise un nom *et un type* précis, et ceux-là sont d'un
autre type.

### Ce que ce bouton ne fera jamais

Il n'achète aucun domaine et n'en renouvelle aucun : une opération qui engage de
l'argent ne se déclenche pas depuis un écran d'administration. Il ne transfère
aucune zone et ne change aucun serveur de noms. Et il **ne supprime jamais** un
enregistrement qu'il n'a pas posé : votre zone porte de la messagerie et des
preuves de propriété, dont la disparition casserait des choses sans rapport avec
ce produit.

Deux écritures sont refusées, et le refus dit ce qu'il protège :

* un domaine qui n'est **pas dans** la zone choisie ;
* tout ce qui n'est pas une adresse IP.

### Si la liste des zones est vide

Une liste vide n'est jamais laissée sans explication : la fenêtre dit toujours
**laquelle** des trois situations vous concerne.

**Aucun jeton.** Le jeton du fournisseur vit sur le **poste** qui fait tourner la
console, dans un fichier `.env` qui n'entre jamais dans le dépôt — jamais sur le
serveur, où il serait lisible par qui y détient l'administration. Sans jeton, la
fenêtre le dit et n'offre aucune saisie : ce n'est pas une panne, c'est une
configuration absente.

**Le fournisseur a refusé.** Le jeton est là, mais il a été rejeté : le plus
souvent parce qu'il a **expiré**, parfois parce qu'il lui manque la permission
de lire les zones. La fenêtre affiche alors le message du fournisseur tel quel —
c'est lui qui dit lequel des deux cas s'applique. Le geste est de renouveler la
clé, ou de lui donner la permission, dans la console de votre fournisseur ; en
poser une seconde sur le poste ne servirait à rien.

**Le compte ne porte aucune zone.** La lecture a réussi et n'a rien trouvé : il
faut créer la zone chez le fournisseur avant de pouvoir y écrire.

## Corriger une route

Chaque route porte un bouton **Modifier**. Il change ce qui peut l'être : le
**port** du Spark et le certificat **TLS**.

Ce qui ne change pas : le **domaine** — c'est lui qui identifie la route — et le
**Spark**. Pour servir un autre nom, déclarez une route et retirez celle-ci ;
pour changer de Spark, faites de même, afin que le geste se voie dans le journal
des deux.

Après correction, la route redevient **« non appliquée »** le temps que le proxy
reprenne la configuration. Ce n'est pas une panne : c'est l'état réel, et l'écran
préfère le dire plutôt que d'annoncer un succès qu'il n'a pas constaté.

Le journal garde l'ancienne **et** la nouvelle valeur : sans les deux, on ne
saurait pas ce qui a été corrigé.

### Une route « sans TLS »

![Une route servie en clair : sa pastille « sans TLS » et, sur la même ligne, le bouton « Activer le TLS »](images/m7-route-sans-tls.png)

Une route déclarée sans certificat porte la pastille **sans TLS** : le proxy la
sert en `http://`, sans chiffrement. C'est parfois voulu — un domaine interne, un
essai, un frontal qui termine déjà le TLS —, et la pastille reste donc grise :
rien n'est en panne.

Si ce n'est pas voulu, le bouton **Activer le TLS**, sur la même ligne, corrige la
route en un clic : même domaine, même port, et un certificat demandé au proxy.
C'est la correction que fait *Modifier* en cochant *Certificat TLS automatique*,
sans passer par la fenêtre. Elle ne demande pas de confirmation — elle ne détruit
rien, et *Modifier* la défait —, et la route repasse **« non appliquée »** le
temps que le proxy reprenne la configuration.

L'écran ne vous dira pas que le certificat est émis : il ne le sait pas.
L'émission suppose que le domaine résolve déjà vers la Forge (voir « Pointer le
domaine »).

Sur un Spark protégé, le geste est refusé comme toute correction, et la raison
s'affiche sous la liste des routes.

Le cas le plus courant d'une route sans TLS non voulue est une **proposition
acceptée** depuis le Spark : voir [M8](M8-exploiter.md), « Ce qu'un agent peut
vous proposer depuis le Spark ».

## Un domaine déjà pris

Deux Sparks ne peuvent pas revendiquer le même nom. Le refus vient de la base de
données, pas d'un contrôle de l'interface — qui ne protégerait de rien si deux
consoles agissaient en même temps.

## « Non appliquée », et ce que « Réappliquer » fait

Deux choses distinctes décrivent une route. Le **registre** de la Forge dit ce
que vous avez déclaré : ce domaine, vers ce Spark, sur ce port. Le **proxy** —
Caddy, qui reçoit tout le trafic web de la Forge — dit ce qui est réellement
servi. **Appliquer**, c'est reconstruire toute la configuration du proxy depuis
le registre et la lui donner d'un coup. La Forge le fait d'elle-même à chaque
route déclarée, corrigée ou retirée, et à chaque démarrage.

Une route peut être enregistrée sans être servie : c'est ce qui arrive si le
proxy était injoignable au moment de la déclaration. L'interface l'affiche en
jaune, « non appliquée », avec un bouton **Réappliquer**, qui refait
l'application. Il ne détruit rien et ne demande donc aucune confirmation. Le
jaune est délibéré : rien n'est cassé, un état est simplement en retard.

**Réappliquer apparaît aussi quand le proxy ne porte pas la route** — même si
elle est datée « appliquée » : la date dit qu'une application a réussi un jour,
pas que le proxy la sert encore. C'est ce que dit le badge Caddy, ci-dessous.

## Ce que la page vérifie à chaque visite

En ouvrant l'onglet **Routes**, la console relève trois choses pour chaque
route, **à l'instant**, et le dit sous le titre : « Caddy et certificats relevés
à 10:42:07 ». Rien n'est un souvenir : c'est une lecture, qui ne modifie rien.
**Revérifier** la refait sans quitter la page.

| Badge | Qui le relève | Ce qu'il vous dit |
|---|---|---|
| **DNS** | la console, chez votre fournisseur DNS | si le nom pointe vers cette Forge |
| **Caddy** | la Forge, dans la configuration **vivante** du proxy, puis par une vraie requête | si le proxy sert la route, et ce que votre pile a répondu |
| **TLS** | la Forge, par une vraie connexion chiffrée, vérifiée comme le ferait un navigateur | si le certificat est reconnu, et jusqu'à quand |

Chaque badge regarde **une** couche. Quand un site ne répond pas, le premier
badge rouge désigne l'endroit où chercher :

- **Caddy : route absente**, ou **Caddy → une autre adresse** — le proxy ne sert
  pas ce que vous avez déclaré. Appuyez sur **Réappliquer**, à côté ;
- **Caddy ici · pile muette (502)** — le proxy fait bien suivre, mais rien ne
  répond dans le Spark sur le port de la route. Le défaut est dans la pile, pas
  dans la Forge : est-elle démarrée ? écoute-t-elle sur ce port ?
- **Caddy injoignable** — le proxy lui-même ne répond pas ; c'est une affaire
  d'exploitation de la Forge ;
- **TLS absent** — aucun certificat n'a été émis pour ce nom ; le plus souvent,
  le DNS ne pointe pas encore ici. Regardez le badge DNS, et ce que la ligne dit
  dessous (« Quand le certificat ne vient pas ») ;
- **TLS invalide** — un certificat est présenté, mais un navigateur le refuserait
  ; le survol donne la raison exacte, par exemple un certificat de repli émis
  par le proxy lui-même quand l'émission publique a échoué ;
- **TLS expire dans 9 j** — le renouvellement automatique aurait dû avoir lieu ;
  vérifiez que le nom pointe toujours vers la Forge.

Une route **sans TLS** garde sa pastille « sans TLS », sans badge de
certificat. Un **joker** (`*.exemple.fr`) n'est ni interrogé ni présenté : il ne
désigne aucun nom précis.

La vérification envoie à votre pile une requête `GET /` par route et par visite,
signée `sparkd-diagnostic` dans son `User-Agent` : c'est elle que vous verrez
passer dans vos journaux.

## Quand le certificat ne vient pas

![Une route dont le certificat ne vient pas : sous ses badges, depuis quand l'émission échoue, l'adresse que l'autorité a jointe, la limite de débit et l'erreur de Let's Encrypt](images/m7-emission-echec.png)

Le proxy demande le certificat d'une route à **Let's Encrypt**, et à lui seul.
Pour le délivrer, Let's Encrypt vérifie que le nom mène bien à cette Forge : il
le résout **avec ses propres résolveurs**, puis vient chercher une preuve sur
l'adresse qu'il a trouvée. Quand cela échoue, la ligne de la route le dit, sous
ses badges, avec ce que le proxy a lui-même écrit de ses tentatives :

- **depuis quand** l'émission échoue, la **dernière tentative**, et la
  **prochaine** quand le proxy l'a annoncée. Le proxy réessaie seul : vous n'avez
  rien à relancer ;
- **l'adresse que l'autorité a jointe**. Si ce n'est pas celle de la Forge, le
  nom pointait encore ailleurs pour Let's Encrypt au moment de sa vérification —
  même si votre fournisseur DNS porte déjà la bonne adresse : un ancien
  enregistrement reste en cache le temps de son TTL. Comparez avec le badge DNS ;
- **la limite de débit** et son échéance. Après cinq vérifications manquées en
  une heure, Let's Encrypt refuse le nom jusqu'à l'heure dite. Le proxy le sait,
  et réessaie après ;
- **l'erreur de Let's Encrypt**, telle quelle : c'est elle qui fait foi.

**Ce qu'il faut faire** : corriger le DNS s'il pointe ailleurs, puis attendre.
**Réappliquer** n'y peut rien — la route est déjà servie, et le proxy suit son
propre calendrier de tentatives. Dès qu'une tentative réussit, le bloc
disparaît et le badge passe à **TLS valide**.

Le bloc n'apparaît que lorsque la tentative la plus récente a échoué : un échec
suivi d'un succès est une affaire close. Il disparaît aussi pendant un relevé.
Si la Forge ne peut pas lire le journal où le proxy écrit ses tentatives, la
ligne du relevé le dit une fois — « Journal d'émission de Caddy illisible » — et
aucune route ne porte de bloc : cela ne veut pas dire qu'aucune émission
n'échoue.

## Retirer

Le domaine cesse de répondre immédiatement. C'est réversible — il suffit de le
redéclarer — mais la confirmation nomme le domaine, parce que la coupure est
instantanée.

## Quand la Forge refuse Retirer ou Réappliquer

La raison s'affiche **sous la route** où vous avez cliqué, telle que la Forge la
donne. Deux refus se rencontrent :

- **le Spark est protégé** — retirer une de ses routes change ce qu'il sert ;
  levez d'abord la protection (M8) ;
- **le proxy est injoignable** — la Forge n'a pas pu donner la configuration à
  Caddy. Le badge **Caddy injoignable** le dit aussi ; c'est une affaire
  d'exploitation de la Forge, et *Réappliquer* réussira quand Caddy répondra.

**Une route n'est retirée que lorsque Caddy a confirmé ne plus la servir.** La
Forge pose d'abord la configuration sans elle, relit ce que le proxy sert, et
seulement alors l'efface de son registre. Si le proxy ne répond pas, ou la sert
encore, la route **reste** — à l'écran comme au registre — avec la raison sous
elle : recommencez quand Caddy répond.

## Appliquer une recette DNS

Certains usages ne tiennent pas en un enregistrement. Un site demande son
adresse et sa route, et souvent aussi son `www` ; une messagerie demande quatre
ou cinq enregistrements, et **l'absence d'un seul suffit à faire classer tout le
courrier en indésirable**.

Le bouton **Appliquer une recette DNS** pose ces jeux d'un geste.

### Le nom : dans la zone que vous avez choisie

Choisissez d'abord la **zone** ; le champ **Sous-domaine** ne porte ensuite que
le début du nom, et la zone s'affiche à côté de lui. Laissé vide, c'est le
domaine lui-même. `boutique` vise `boutique.<zone>`, et un point sépare
plusieurs niveaux : `mcp.api` vise `mcp.api.<zone>`. Si vous tapez le nom
complet par habitude, zone comprise, il est pris tel quel.

Chaque niveau du nom porte de 1 à 63 lettres, chiffres ou tirets, sans tiret au
début ni à la fin. Un nom mal formé — deux points de suite, un niveau vide, un
caractère accentué — est refusé dans l'aperçu, avant que rien ne parte, avec la
règle en toutes lettres.

### Le `www` : seulement si vous le demandez

Sous le champ du nom, la case **Poser aussi le « www »** est **décochée** quand
la fenêtre s'ouvre. Décochée, la recette ne pose que le nom que vous avez tapé :
un enregistrement et une route. Cochée, elle pose aussi `www.` suivi de ce nom,
avec sa propre route : `boutique` donne alors `boutique.<zone>` et
`www.boutique.<zone>`.

Le `www` ajoute un nom de plus. Sur le domaine lui-même, on le veut souvent,
parce que des visiteurs le tapent par habitude. Sous un sous-domaine
(`www.mcp.<zone>`), presque personne ne le tape. Et une route occupe son nom :
aucun autre de vos Sparks ne peut ensuite le servir. La recette ne le pose donc
que si vous cochez la case.

Cocher ou décocher la case met l'aperçu à jour tout de suite : les lignes du
`www` y apparaissent ou en disparaissent. Au clavier, **Tab** depuis le champ du
nom amène sur la case, et **Espace** la coche ou la décoche.

Décocher la case ne supprime rien. Un `www` posé lors d'une application
précédente reste dans votre zone et dans vos routes. Pour vous en défaire,
retirez sa route (« Retirer », plus haut) ; son enregistrement apparaît alors
dans « Nettoyer ce qui s'est perdu », plus bas, qui peut l'effacer.

### Ce que la fenêtre vous montre avant d'écrire

La recette **entière**, ligne par ligne, avec pour chacune ce qu'elle fait et ce
qu'elle deviendra : *sera posé*, *remplacera telle valeur*, ou *déjà à cette
valeur*. Rien n'est écrit tant que vous n'avez pas engagé.

**Ce qui est écrit est ce que l'aperçu montre.** L'aperçu suit votre saisie
quand vous quittez un champ. Si vous cliquez **Écrire la recette** juste après
avoir tapé, avant qu'il ait suivi, la fenêtre écrit *« Rien n'a été écrit »*,
relit l'aperçu, et laisse le curseur sur le bouton : vérifiez les lignes, puis
écrivez. Sans cette règle, une recette pouvait déclarer les routes du nom
qu'affichait l'ancien aperçu — le domaine nu — et écrire le DNS du nom que vous
veniez de taper.

Elle vous montre aussi **ce que la recette ne peut pas faire** — les choses qui
ne vivent pas dans la zone et qu'aucun enregistrement ne réglera.

### Les deux recettes disponibles

**Site web sur le domaine nu** — fait répondre le nom choisi sur cette Forge :
le domaine lui-même ou un sous-domaine, et son `www` si vous cochez la case. Un
enregistrement, ou deux avec le `www` ; aucune valeur à aller chercher ailleurs.

**Émission par le relais transactionnel** — fait émettre un sous-domaine par le
relais de votre fournisseur. **Attention** : ce sous-domaine *émet* et *ne reçoit
pas* — son `MX` pointe vers un puits. Ne l'appliquez pas sur un domaine censé
recevoir du courrier.

Cette recette réclame une **clé DKIM**, que le produit **n'invente jamais** :
elle est produite par votre fournisseur, et une clé inventée produirait une
signature invalide — exactement l'effet qu'on cherche à éviter. Laissée vide, la
recette est posée quand même, et la fenêtre vous dit alors qu'elle est
**incomplète** : les messages partiront sans signature.

### La recette pose aussi vos routes

Une recette de **site web** ne se contente pas d'écrire le DNS : elle déclare
aussi les **routes** qui font répondre ces noms sur votre Spark. C'est pour cela
qu'elle vous demande un **port** — celui sur lequel votre pile écoute *dans* le
Spark. Aucun enregistrement DNS ne le dit, et sans route la Forge répondrait une
erreur pour un nom qui pointe pourtant vers elle.

L'aperçu montre les routes **avant** les enregistrements, parce que c'est l'ordre
réel : la route part d'abord. Si le DNS échouait ensuite, vous auriez une route
que rien ne désigne — invisible et sans conséquence. Dans l'autre sens, vous
auriez un nom qui mène à une Forge qui ne le sert pas.

Chaque route porte son état, comme chaque enregistrement : *à déclarer*, *déjà en
place* si elle existe déjà vers ce Spark — ce n'est pas une erreur, c'est un état
déjà atteint —, ou *tenue par* un autre Spark, qui la garde.

La recette de **relais transactionnel** ne déclare aucune route : elle ne sert
aucun trafic web.

### Après : ce qui est passé, et ce qui ne l'est pas

Une recette écrit ses enregistrements **un par un**, et votre fournisseur peut en
refuser un au milieu. La fenêtre ne vous annonce donc ni succès ni échec global :
elle rend **la liste**, chaque ligne avec son sort, et le motif de chaque refus.

**Ce qui est passé n'est pas défait.** Le produit ne connaît pas la valeur
d'avant — il ne l'a pas retenue. La seule suppression qu'il s'autorise est celle
décrite plus bas, « Nettoyer ce qui s'est perdu », et elle ne touche que des
adresses qui pointent vers votre Forge sans qu'aucune route ne les serve. Vous
voyez l'état réel, et vous décidez.

### Vérifier ce qui est réellement en place

Le compte rendu vous dit ce qui a été **écrit**, à cet instant-là. Il disparaît
quand vous rechargez la page, et c'est normal : ce n'est pas lui la vérité.

Le bouton **« Vérifier dans le DNS »**, sous le compte rendu, relit la zone chez
votre fournisseur et vous rend, ligne par ligne :

* **conforme** — la zone porte bien cette valeur ;
* **différent** — elle porte autre chose, et la valeur trouvée vous est donnée ;
* **absent** — l'enregistrement n'y est plus.

Vous pouvez le demander autant de fois que vous voulez, aujourd'hui ou dans un
mois. Attention : *conforme* veut dire que **votre fournisseur** porte la bonne
valeur. Cela ne veut pas dire que le monde entier la voit déjà — un résolveur
sert encore l'ancienne réponse pendant la durée du TTL.

## L'état DNS de vos routes

Dans l'onglet **Routes** d'un Spark, chaque route porte l'état relevé chez votre
fournisseur :

* **DNS ici** — un enregistrement pointe vers cette Forge ;
* **DNS → une autre adresse** — ce nom part ailleurs, et l'adresse vous est
  donnée. Le trafic n'arrivera pas sur cette Forge ;
* **Aucun enregistrement** — la zone existe chez vous, mais ce nom n'y est pas ;

Une route dont le domaine n'est dans **aucune** de vos zones porte à la place
l'un des états de la section suivante.

## Un domaine tenu par quelqu'un d'autre

Votre client garde son domaine chez son propre fournisseur : vous ne pouvez pas y
écrire. La route se sert alors par une **ancre** : un nom dans **une de vos
zones**, qui désigne la Forge, et vers lequel le client pointe son domaine par un
`CNAME`.

```
app.client.com.                    CNAME  app.client.ancres.votre-zone.tech.   (chez le client)
app.client.ancres.votre-zone.tech. A      <adresse de la Forge>                 (chez vous)
```

**L'ancre n'est pas une adresse du service.** Les visiteurs arrivent sous
`app.client.com`, et c'est sous ce nom que la Forge sert la route et obtient le
certificat. L'ancre n'a ni certificat ni route à elle : ne la donnez à personne
comme adresse, et ne la déclarez pas comme route — un nom est soit servi, soit
ancre.

**Pourquoi un `CNAME` et jamais une adresse.** Si le client pointait son domaine
directement sur l'adresse de la Forge, il faudrait lui demander de la changer le
jour où la Forge en change, ou si la route part vers une autre Forge. Avec
l'ancre, c'est **votre** enregistrement que vous corrigez, et le client n'a rien
à faire. Le produit ne vous proposera donc jamais de faire poser une adresse.

![L'assistant de « Ajouter une route » sur un domaine tenu ailleurs : ce que le nom porte aujourd'hui, l'ancre à poser dans votre zone, et l'enregistrement à transmettre au propriétaire](images/m7-domaine-externe.jpg)

### Déclarer la route

Dans **Ajouter une route**, saisissez le domaine puis passez au champ suivant.
La fenêtre reconnaît un domaine hors de vos zones et vous montre :

1. **où il est tenu** — sa zone et ses serveurs — et **ce qu'il porte
   aujourd'hui**, lu directement chez ces serveurs, sans cache ;
2. **l'ancre** : choisissez la zone de votre compte, et corrigez si besoin le
   libellé proposé ;
3. **ce qui sera écrit** dans votre zone — « Posera », « Remplacera … par … » ou
   « Aucun changement » —, et **l'enregistrement à transmettre au client**, prêt
   à copier, avec trois précautions : retirer tout ce qui occupe déjà ce nom, ne
   pas le faire passer par un mandataire CDN, autoriser `letsencrypt.org` si sa
   zone porte des `CAA`.

**Déclarer la route** pose la route d'abord, l'ancre ensuite, et vous rend
l'enregistrement à transmettre. Si vous ne choisissez pas de zone, la route est
déclarée **sans ancre**, et sa ligne le dira.

**Le domaine nu du client.** Un `CNAME` y est interdit par la norme : le client
pose un `ALIAS` (ou `ANAME`, ou l'« aplatissement » de son fournisseur) vers
l'ancre. Si son fournisseur ne le propose pas, servez `www.` et laissez-le
rediriger le domaine nu vers lui.

### Ce que dit la ligne de la route

| Badge | Ce que cela veut dire | Ce que vous faites |
|---|---|---|
| **CNAME → ancre** | le domaine pointe vers son ancre, qui désigne la Forge | rien |
| **ALIAS → Forge** | domaine nu : il répond l'adresse de la Forge. Vu de l'extérieur, un `ALIAS` et une adresse posée à la main se ressemblent exactement | rien, si le client a posé un `ALIAS` |
| **Ancre absente** / **Ancre → …** | **votre** côté : l'ancre manque dans votre zone, ou désigne autre chose | **Reposer l'ancre**, sur la ligne |
| **CNAME → …** / **DNS → …** | le domaine part ailleurs : le trafic n'arrivera pas ici | transmettre l'enregistrement au client |
| **A direct — à remplacer par un CNAME** | ça marche, mais cela cassera au premier changement d'adresse | transmettre l'enregistrement au client |
| **En attente du propriétaire** | le client n'a encore rien posé | transmettre l'enregistrement, affiché sous la route |
| **Lecture impossible** | les serveurs du client n'ont pas répondu ; la raison est dans l'info-bulle | **Revérifier** plus tard |
| **Sans ancre** | la route n'a pas d'ancre | **Rattacher une ancre**, sur la ligne |

Les états se relisent à chaque visite, et sur **Revérifier**. Comme partout, un
état conforme ne garantit pas que tous les résolveurs du monde ont oublié
l'ancienne réponse.

### Rattacher, changer ou reposer une ancre

**Rattacher une ancre**, **Reposer l'ancre** et **Ancre DNS** ouvrent la fenêtre
**Modifier** de la route, au champ de l'ancre. Corriger la route repose
l'enregistrement de l'ancre. Changer l'ancre ne fait pas repasser la route par
« non appliquée » : le proxy ne la connaît pas.

### Convertir un ancien montage

Avant ce mode, une ancre se déclarait parfois comme une **seconde route**. Pour
convertir :

1. vérifiez que personne n'emploie l'adresse de l'ancre directement — une
   adresse de retour d'authentification, la configuration de l'application ;
2. **retirez** la route de l'ancre : le trafic du domaine du client n'en dépend
   pas ;
3. **Rattacher une ancre** sur la route du client, avec ce même nom ;
4. **Revérifier** : « CNAME → ancre ».

Déclarer l'ancre tant que sa route existe est refusé, et le refus nomme la route.

## Nettoyer ce qui s'est perdu

Un nom qui pointe vers votre Forge n'est pas une donnée inerte : la Forge reçoit
son trafic. Si plus aucune route ne le sert, elle répond une erreur — ou, pire,
le joker d'un autre Spark le sert par accident.

La section **Forge → DNS** vous montre, pour la Forge courante, **tout ce qui
pointe vers elle**, avec pour chaque nom :

* **Servi** — une route le sert, et le Spark est nommé ;
* **Ancre de** — ce nom est l'ancre d'une route sur un domaine tenu ailleurs ; la
  route et son Spark sont nommés. Il ne se retire pas tant que la route existe ;
* **Aucune route ne le sert** — la Forge reçoit ce trafic sans savoir qu'en
  faire.

Le second n'est pas un verdict d'inutilité : le produit sait seulement qu'aucune
de vos routes ne sert ce nom. Si vous le servez autrement sur la machine, lui
seul le sait.

### Affecter, plutôt que retirer

Une entrée que personne ne sert est le plus souvent un **geste laissé à moitié** :
le nom a été posé dans le DNS, la route ne l'a jamais été — ou elle a été retirée
sans son enregistrement.

Chaque entrée sans route porte donc deux boutons, et l'un ne vaut pas mieux que
l'autre : **Affecter**, ou la cocher pour la retirer.

**Affecter** ouvre une fenêtre qui vous demande le Spark, le **port interne** sur
lequel sa pile écoute, et si vous voulez un certificat TLS. Le domaine, lui, vient
de l'enregistrement : il n'est pas modifiable.

**Cette fenêtre n'écrit rien dans votre zone.** L'enregistrement pointe déjà vers
la Forge : il n'y a rien à y changer. Elle déclare une route, exactement comme le
bouton « Ajouter une route » de l'onglet Routes d'un Spark.

Tous vos Sparks vous sont proposés, y compris les protégés — signalés comme tels.
Si vous en choisissez un qui refuse, c'est son refus réel qui s'affiche, dans la
fenêtre, sans effacer votre saisie. De même si le domaine est déjà routé
ailleurs : le premier qui l'a pris le garde.

Après coup, l'écran vous emmène dans l'onglet **Routes** du Spark : la route vient
d'être posée, et c'est là qu'elle vit — avec ses voisines, son état d'application
et son état DNS. Si votre déclaration prend le pas sur un joker, la page vous
**nomme** la route dépassée et le Spark qu'elle servait.

### Ce que cette page ne montre pas

Uniquement les enregistrements **A** et **AAAA** dont la valeur est *exactement*
l'adresse publique de votre Forge. Votre messagerie, vos vérifications de
propriété, vos services tiers, et les adresses de vos autres machines ne sont ni
listés ni touchés. Ce n'est pas un gestionnaire de DNS.

### Retirer

Cochez les entrées que personne ne sert, puis **Retirer les entrées désignées**.
La fenêtre **énumère** ce qui va partir, nom et valeur — pas un compte. Retirer
le **domaine nu** vous est signalé à part : c'est le domaine entier qui cesse de
pointer ici.

Au moment du retrait, la Forge revérifie les trois conditions : que c'est bien un
`A` ou un `AAAA`, que la valeur est bien son adresse, et qu'aucune route ne sert
ce nom. Si l'une d'elles a changé depuis l'affichage — vous venez de déclarer la
route, par exemple — le retrait est **refusé** et vous dit pourquoi.

Le nettoyage se fait entrée par entrée. Si l'une passe et l'autre est refusée,
vous voyez le sort de chacune : une suppression DNS ne se défait pas.

### Si la Forge n'a pas d'adresse publique

La page ne relève rien et le dit. Le produit déduit l'adresse de la façon dont
vous atteignez la Forge, et un alias SSH ou une Forge locale n'en donnent aucune.
Déclarez-la dans **Serveurs**, champ *Adresse publique*.

## Publier un port — pour ce qui ne parle pas HTTP

Tout ce qui précède route par **nom** : vos applications partagent les ports 80 et
443, et le proxy lit dans la requête le nom demandé. C'est ce qui permet à des
dizaines de Sparks de partager une seule adresse, avec un certificat automatique
par nom.

Cela suppose que le client **annonce** le nom. C'est le cas de HTTP et de HTTPS —
et donc, c'est moins évident, des WebSockets, qui commencent par une requête HTTP
avant de changer de protocole. Une API, un Ollama, un serveur de développement,
un Keycloak, un MinIO : **aucun n'a besoin d'un port publié**.

Un serveur de messagerie, lui, reçoit une connexion sur le port 25 sans qu'aucun
nom ne soit prononcé. Une base de données, un Redis, un SSH sont dans le même
cas. Le seul élément qui désigne alors le Spark destinataire est **le port sur
lequel la connexion est arrivée**.

C'est à cela que sert la section **Ports publiés**, sous les routes. Un port
peut aussi n'être publié que **dans un réseau privé**, pour ses membres — c'est
un *lien privé*, décrit au chapitre [M13](M13-reseaux-prives.md).

### Ce qu'un port publié vous coûte

**Le certificat automatique.** Le proxy obtient et renouvelle les certificats
parce qu'il comprend le protocole ; un port transporté tel quel ne lui passe pas
devant. L'application dans le Spark doit donc faire **son propre TLS** — une base
de données, un MinIO ou un serveur de messagerie savent le faire, mais il faut le
savoir.

Publier un port pour une application qui parle HTTP est presque toujours une
erreur : vous perdez le certificat sans rien gagner. La fenêtre vous le dit ;
elle ne vous l'interdit pas.

### Un port appartient à la machine, pas au Spark

C'est la différence avec un nom. Vous pouvez donner autant de noms que vous voulez
à autant de Sparks que vous voulez. Un port, lui, est **unique sur la Forge** : le
premier qui le prend le prend, et le refus vous nomme le Spark qui le détient.

Certains ports ne sont jamais attribuables — ceux qu'occupe le système de la
Forge. La fenêtre les énumère avec la raison de chacun, pour que vous ne
cherchiez pas à libérer un port qui sert à quelque chose.

### Retirer referme

Le port cesse d'être joignable immédiatement. Le retrait se confirme, parce que
la coupure est instantanée — mais rien n'est détruit dans le Spark, et vous
pouvez republier.

> **Limite connue.** Le fait qu'une connexion entrante atteigne réellement le
> Spark n'a pas encore été constaté sur une Forge réelle : cela demande une
> machine avec Incus et une adresse publique. Ce que le produit garantit
> aujourd'hui est que la règle est posée et retirée correctement.
