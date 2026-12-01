# M11 · Sécurité et limites

## Surface d'exposition

Trois ports seulement sont ouverts sur l'extérieur : `22`, `80` et `443`.

**Aucune API d'administration n'est joignable depuis le réseau.** Le runtime
n'écoute que sur la boucle locale du serveur, et il *refuse de démarrer* sur une
adresse routable — ce n'est pas un réglage laissé à votre vigilance, c'est une
condition de démarrage. Seul un porteur de clé SSH valide l'atteint, par tunnel.

Un Spark n'expose pas son port 22 : l'accès passe par rebond sur la Forge.

### La console n'obéit qu'à sa propre page

La console tourne sur votre poste et n'écoute que sur `127.0.0.1` : rien du
réseau ne l'atteint. Mais votre **navigateur**, lui, l'atteint — et toutes les
pages qu'il a ouvertes avec. Une page piégée, visitée dans un autre onglet,
pourrait donc lui envoyer des ordres, ou chercher à la lire.

La console refuse tout ce qui ne vient pas de sa propre page :

- une requête adressée sous **un autre nom** que `127.0.0.1` ou `localhost` est
  refusée, lecture comprise. C'est la parade au *DNS rebinding*, où un site fait
  résoudre son propre nom vers votre poste pour se faire passer pour la console ;
- un **geste** — tout ce qui modifie quelque chose — venu d'une autre origine
  est refusé ;
- un geste qui n'annonce pas un corps JSON est refusé : un formulaire caché ou
  une requête « simple » d'un autre site ne passent pas.

Vous ne voyez rien de tout cela en utilisant la console : sa page remplit ces
trois conditions d'elle-même. Ouvrez-la par `http://127.0.0.1:<port>` ou
`http://localhost:<port>` ; sous un autre nom, elle ne répond pas.

Ce que cela ne couvre pas : un **programme** qui tourne sur votre poste. Il peut
joindre la console comme il peut lire votre clé SSH — la frontière est le poste
lui-même.

## Ce qui est cloisonné

Les Sparks sont **non privilégiés**, avec des plages d'identifiants disjointes :
deux Sparks ne partagent aucun UID sur la Forge. Le quota disque, le plafond réseau
et les limites mémoire ont été vérifiés par la mesure sur matériel réel.

Seules des clés **publiques** sont stockées. Le journal d'audit retient le
libellé et l'empreinte d'une clé, jamais son corps.

**Chaque Spark est isolé du réseau des autres.** Deux Sparks ne se parlent pas,
même quand l'un connaît l'adresse privée de l'autre, et aucun ne peut se
présenter sous l'adresse d'un voisin. Un Spark créé avant cette règle ne l'est
pas encore : la Forge le nomme dans sa section *Isolation du réseau*, et le
geste *Les isoler maintenant* rattrape toutes ces cellules d'un coup (voir
[M8](M8-exploiter.md)).
Le dossier de chaque Spark, section *Réseau*, dit où il en est. Les services
d'un autre Spark se joignent par leur **nom public**, à travers l'ingress.

**Ce qu'un Spark atteint de sa propre Forge.** Deux choses, et deux seulement :
le résolveur DNS, et l'ingress — les ports 80 et 443, ceux que le proxy sert. Un
Spark joint donc par leur **nom public** les services que sa Forge héberge, y
compris de serveur à serveur : un SSO, une API, un webhook. Il les joint
exactement comme un visiteur d'Internet — même certificat, même refus sur un
domaine non routé. Rien d'autre ne répond : ni le port 22 de la Forge, ni son API
d'administration, ni les ports publiés (voir [M7](M7-domaine.md)) d'un autre
Spark.

**Ce qu'un Spark atteint d'Internet.** Un Spark **filtré** ne sort que par le socle
de la Forge (TCP 22, 80, 443 et l'ICMP) et par les sorties qu'on lui a ouvertes ;
tout le reste est refusé sur-le-champ. Tous les Sparks le sont, y compris ceux qui
existaient à la mise à jour de la Forge (voir [M16](M16-sortie.md)).

## Ce qui n'est pas garanti

- **Un *system container* partage le noyau de la Forge.** Pour des charges hostiles
  ou réellement multi-locataires, la réponse prévue est un mode machine
  virtuelle, pas un durcissement du mode conteneur.
- **Qui atteint la Forge atteint le réseau privé.** Le rebond SSH simplifie
  l'accès ; il ne cloisonne pas la Forge des Sparks.
- **Une clé restreinte reste une clé.** Volée, elle donne encore tous les gestes
  du produit ; elle ne donne plus la Forge elle-même (voir ci-dessous).
- **La réservation CPU n'est pas absolue** aujourd'hui : elle n'est
  proportionnelle qu'entre Sparks (voir [M4](M4-pools.md)).
- **La réservation réseau est une comptabilité**, pas une garantie de bande
  passante : seul le plafond est appliqué par le noyau.
- **Un instantané n'est pas une sauvegarde** (voir [M9](M9-instantanes.md)).

## Votre clé d'accès peut être restreinte

Par défaut, la clé SSH qui vous donne accès à la Forge y ouvre aussi un **shell**.
Or qui a un shell sur la Forge a le registre : aucun contrôle placé devant
l'interface ne protège de cela.

Le produit fournit de quoi refermer cette porte **sans rien vous retirer**. Une
fois posée, votre clé garde exactement trois usages :

- la console ouvre son tunnel vers le serveur ;
- vous ouvrez un terminal dans un Spark ;
- vous ouvrez le dépannage d'un Spark dont le SSH ne répond plus.

Et elle perd les autres : plus de session interactive sur la Forge, plus de
lecture de ses fichiers, plus d'accès à un autre service qu'elle héberge.

**Ce que cela ne fait pas** : cela ne rend pas votre clé inoffensive si on vous la
vole. Une clé restreinte volée donne toujours les gestes — arrêter, supprimer,
lever une protection. Ce qu'elle change est ailleurs : un accès total et
silencieux devient un accès aux gestes, et **tous les gestes sont journalisés**
(voir [M12](M12-annexes.md)).

La marche à suivre s'adresse à qui administre la Forge : elle est dans le
`README.md` du produit, section *Restreindre la clé d'accès du responsable*.
Gardez une seconde session ouverte pendant l'opération.

**Vérifié le 2026-09-26** : la clé restreinte ne joint pas non plus les
**sockets** de la Forge — celle d'Incus en particulier, qui donnerait tout. La
mesure a aussi montré qu'une restriction écrite *à peu près* ne protège de rien :
c'est pourquoi la marche à suivre fait **produire** la ligne par un script au lieu
de la recopier.

## Être prévenu quand quelque chose de grave arrive

La Forge peut envoyer une **alerte hors bande** — vers Slack, Discord, `ntfy`, un
script à vous, ou par **courriel** — chaque fois qu'un geste sensible aboutit (ou
qu'une sonde de santé [M14](M14-sante.md) tombe en panne ou revient) :

- un Spark est supprimé ;
- une **protection est levée** ;
- un instantané est supprimé ou restauré ;
- un accès SSH est donné ou retiré ;
- un port publié ou un nom public est retiré ;
- un shell de **dépannage** est ouvert en root dans un Spark.

Trois choses à comprendre, et elles décident de ce que cette alerte vaut :

- **elle ne prévient pas, elle détecte.** Le geste a déjà eu lieu quand le
  message part. C'est précisément ce qui la rend utile : elle sert encore quand
  tout le reste a échoué ;
- **un canal injoignable n'empêche jamais un geste.** Si votre destinataire est
  en panne, vos gestes continuent d'aboutir. L'écran *Forge* vous dit combien
  d'alertes ne sont pas parties ;
- **sans canal configuré, rien n'est surveillé**, et l'écran *Forge* le dit en
  toutes lettres plutôt que d'afficher des compteurs à zéro qui ressembleraient à
  « tout va bien ».

Le message nomme le geste, qui l'a demandé et sur quoi il a porté. Il ne contient
**jamais** de secret : les valeurs d'un geste — corps de clé, mots de passe — ne
sont pas envoyées du tout.

Cela se règle depuis la console : **Forge → Alertes**. L'écran y montre ce que
vous ne pouvez lire nulle part ailleurs — d'où vient ce qui veille, et lequel des
quatre états le canal occupe : aucun canal, configuré mais désactivé, actif et
sain, actif mais en échec. Les confondre ferait lire « tout va bien » sur une
Forge que personne ne surveille.

**Toute modification demande un mot de passe**, fixé au premier usage. Il est
exigé à chaque fois : il n'y a pas de session déverrouillée. Le motif tient en
une phrase — qui peut couper le témoin en silence peut agir sans témoin, et
c'est le premier geste qu'on tenterait. **Désactiver un canal envoie d'ailleurs
une dernière alerte par ce canal**, pendant qu'il fonctionne encore.

### Les deux canaux : webhook et courriel

Vous pouvez en activer **un seul, ou les deux**. Ils sont **indépendants** : chacun
a sa propre file, ses propres compteurs, et l'échec de l'un — un serveur de courrier
qui ne répond plus, un salon supprimé — **n'empêche pas l'autre de partir**.
L'écran *Forge* nomme chacun quand les deux veillent.

![Les deux canaux d'alerte](images/m11-courriel.png)

Le canal **courriel** demande un serveur SMTP, un port, un chiffrement, un compte
(facultatif), une adresse d'envoi et une à dix adresses de destination, séparées par
des virgules :

- **STARTTLS** (port 587 d'ordinaire) ou **TLS implicite** (port 465) : le **certificat
  du serveur est toujours vérifié**, sans réglage pour s'en dispenser. Avec STARTTLS,
  un serveur qui ne propose pas le chiffrement fait **échouer** l'envoi : il ne se
  replie jamais en clair ;
- **Aucun** chiffrement n'existe que pour un relais interne **sans compte** : un mot
  de passe ne part jamais en clair, la Forge refuse d'enregistrer un compte avec ce mode ;
- le **mot de passe du compte** est chiffré avec la clé de la Forge. Il ne s'affiche
  jamais, ni à vous ni dans le journal ; laisser le champ vide le conserve, et vider
  le compte l'efface ;
- le courriel est un **texte brut** : il porte les dix champs de l'alerte, jamais le
  détail du geste. Le sujet est `[forge] action — cible` ;
- **aucun réessai** : un serveur qui ne répond pas perd ce message, et le compteur
  « en échec » de ce canal le dit.

**Couper un canal le dit, par lui.** Désactiver le courriel envoie un dernier message
par le courriel, et un autre par le webhook s'il veille — « le canal courriel est
désactivé ; le webhook continue de veiller ». Désactiver les deux dit que plus rien ne
veille. Tout cela se passe avant que le canal ne se taise.

**L'adresse du canal ne s'affiche jamais**, pas même à vous : qui la détient peut
écrire à votre place. L'écran en montre l'hôte — assez pour reconnaître le canal,
pas assez pour s'en servir. Laisser le champ vide conserve celle qui est posée.

**Il n'y a pas de bouton « essayer ».** Une alerte hors bande sert à détecter, et
un canal qu'on peut faire parler sur commande apprend à son destinataire que
certains messages ne comptent pas. Pour l'éprouver, faites un vrai geste
réversible — lever puis réarmer la protection d'un Spark.

La variable `SPARKD_NOTIFY_URL` existe encore, mais elle n'est plus le chemin
normal : elle sert de repli aux Forges dont la configuration n'a pas été reprise,
et **le registre l'emporte** dès qu'un canal est posé depuis l'écran. L'onglet le
dit lorsque c'est le cas.

**La plupart des services veulent le message à leur propre forme.** Discord
attend `{"content": …}`, Slack `{"text": …}` ; un message envoyé autrement est
refusé par le service, et l'écran de la Forge le signale. La variable
`SPARKD_NOTIFY_TEMPLATE` donne la forme voulue, en remplaçant `{champ}` par la
valeur de l'alerte :

    SPARKD_NOTIFY_TEMPLATE='{"content":"**{forge}** — {action} sur {target_id} par {actor}"}'

Un gabarit ne peut nommer que les dix champs de l'alerte — `version`, `ts`,
`forge`, `action`, `actor`, `actor_class` (une personne, ou le serveur
lui-même), `target_type`, `target_id`, `result`, `message`. **S'il en nomme un
autre, le canal n'envoie rien du tout et l'écran vous le dit** : mieux vaut
l'apprendre tout de suite qu'au moment où une alerte aurait dû partir. Aucune
valeur de secret n'est accessible à un gabarit ; les champs qui les portent ne
lui sont pas offerts.

**Un refus ne vous fait rien retaper.** Si la Forge refuse ce que vous venez
d'enregistrer — un gabarit qui nomme un champ inconnu, un mot de passe erroné —,
la raison s'affiche sous le formulaire, et le gabarit, l'adresse et la case « Le
canal veille » gardent ce que vous aviez tapé : corrigez, puis enregistrez de
nouveau. Seul le mot de passe est à redonner, comme à chaque modification.

**Voir le message avant de l'enregistrer.** Sous le gabarit, **Voir le message**
montre ce que la Forge enverrait, sur un événement d'exemple — la levée de la
protection d'un Spark —, avec le gabarit tel que vous l'avez tapé. Rien n'est
enregistré, rien n'est envoyé. Un champ inconnu y est signalé avant que vous
n'enregistriez ; un message qui n'est pas un document JSON aussi, parce que la
plupart des services le refuseraient. Le mot de passe déjà tapé reste en place.

## Toute règle d'accès est appliquée côté serveur

Un bouton masqué ou un champ désactivé n'est qu'une aide visuelle. Les refus que
vous voyez — capacité insuffisante, commande impossible, domaine déjà pris,
restauration bloquée — sont tous prononcés par le serveur, et le resteraient si
l'interface disparaissait.
