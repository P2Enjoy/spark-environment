# M10 · Supprimer un Spark

![La confirmation de suppression](images/m10-suppression.png)

## Ce qui est détruit

La cellule, son disque et **tous ses instantanés**. Les routes publiques qui
pointaient vers elle cessent d'être servies.

## Ce qui est libéré

Le processeur, la mémoire, le disque et le débit qu'elle réservait retournent aux
pools de la Forge — et son adresse privée redevient attribuable.

La ressource n'est rendue qu'**à la disparition effective** du Spark : un Spark
arrêté continue de consommer ses quotas. C'est voulu : ce qui lui est promis doit
rester disponible quand il redémarrera.

## Ce qui n'est pas concerné

Vos sauvegardes applicatives, si elles sont ailleurs. C'est précisément la raison
pour laquelle un instantané n'en est pas une (voir [M9](M9-instantanes.md)).

## Quand une sauvegarde externe est en place

Si une destination de sauvegarde externe est finalisée ([M15](M15-sauvegarde-externe.md)), la confirmation
**liste chaque instantané du Spark avec sa marque** — *Sauvegardé* ou *Non sauvegardé*, en toutes lettres — et dit ce que la
suppression perd. Elle ne se contente pas d'avertir :

![La confirmation : un instantané n'est pas sauvegardé hors de la Forge](images/m10-suppression-manque.jpg)

- **S'il en manque**, elle offre **« Prendre un dernier instantané et le sauvegarder »**. C'est un **geste à part** : il prend un
  instantané, demande la sauvegarde du Spark entier, et montre sa progression dans la confirmation — l'étape, puis les octets envoyés.
  **Il ne détruit rien** : la suppression reste à engager ensuite, avec le nom frappé. Il n'est jamais déclenché pour vous, et il n'y a
  pas de suppression différée.

  ![Après le geste : tous les instantanés sont sauvegardés, rien n'a été détruit](images/m10-suppression-sauvegarde.jpg)

- **Si tout est sauvegardé**, rien n'est ajouté au geste destructif.
- **Détruire quand même reste possible**, en connaissance de cause : la confirmation ne bloque jamais la suppression, ni si la
  sauvegarde échoue, ni si l'état de la sauvegarde n'a pas pu être lu (l'écran le dit).

**Après la destruction**, le message qui s'affiche en tête de la liste des Sparks **nomme la dernière sauvegarde** du Spark détruit :
sa date, sa génération, sa taille chiffrée et les instantanés qu'elle porte. Elle reste sur la destination — la suppression d'un Spark
ne l'efface pas. Le message offre **Récupérer ce Spark** : un clic mène à l'onglet *Sauvegarde*, la fenêtre de récupération ouverte sur ce Spark
([M15](M15-sauvegarde-externe.md)). Un Spark qui n'avait aucune sauvegarde externe le dit aussi (« aucune sauvegarde externe »), et n'offre rien à récupérer.

![Le message de sortie nomme la dernière sauvegarde du Spark détruit](images/m10-sortie-suppression.jpg)

## Irréversible

Il n'y a pas de corbeille. La confirmation nomme le Spark et énonce la
conséquence avant que le bouton destructif ne soit atteignable.

### Vous devez frapper le nom

![Le nom frappé, la suppression engageable](images/m10-suppression-nom-frappe.png)

Le bouton *Supprimer définitivement* reste **désactivé** tant que vous n'avez pas
frappé le nom exact du Spark dans le champ. Il ne disparaît pas : il est là, et
l'écran vous dit pourquoi il ne part pas.

Le nom est comparé **exactement** : ni la casse, ni un espace en trop ne passent.
Ce n'est pas une chicanerie — deux Sparks dont les noms ne diffèrent que par la
casse peuvent coexister, et les accepter l'un pour l'autre annulerait tout
l'intérêt du geste.

Ce que cela protège : le mauvais Spark sélectionné, la ligne cliquée trop vite.
Une confirmation ordinaire prouve que vous avez **vu** l'écran ; frapper le nom
prouve que vous avez lu **lequel**. C'est la seule différence qui compte le jour
où vous vous êtes trompé de fenêtre.

Ce que cela ne protège pas : rien sur l'identité de qui agit. Si quelqu'un
d'autre est à votre console, il frappera le nom aussi bien que vous.

Aucun autre geste du produit ne le demande, et c'est délibéré : une frappe
demandée plusieurs fois par jour deviendrait un réflexe, et un réflexe ne lit
plus.

## Un Spark en marche s'arrête tout seul

Vous n'avez pas à arrêter un Spark avant de le supprimer : la console s'en
charge. L'arrêt fait partie du geste — on détruit la cellule, l'arrêter n'y
ajoute aucune perte — et il est **forcé**, pour qu'une cellule qui refuse de
s'arrêter proprement ne bloque pas une suppression que vous avez déjà confirmée.

Un Spark déjà arrêté se supprime de la même façon, sans rien de particulier.

## Quand la cellule a déjà disparu

Il arrive qu'une cellule soit supprimée **en dehors du produit** — par une
commande passée à la main sur le serveur, par exemple. La ligne, elle, reste au
registre : elle continue d'occuper de la mémoire et du disque dans les pools,
pour quelque chose qui n'existe plus.

**La suppression réussit quand même.** La ligne part, la place revient, les
routes et les clés suivent. Vous n'avez rien de particulier à faire : le geste
est le même.

Le **journal**, lui, ne présente pas cette suppression comme une autre. Il porte
la mention que la cellule était déjà **absente**, et dit ce que la ligne coûtait.
C'est délibéré : le geste réussit, mais l'écart entre le registre et la machine
mérite d'être vu — il signale que quelque chose s'est passé hors du produit.

### Ce qui reste une panne

Si le serveur ne **répond pas**, la suppression échoue et la ligne reste. Ce
n'est pas la même chose : ne pas pouvoir poser la question n'est pas savoir que
la cellule a disparu. Effacer la ligne dans ce cas risquerait de laisser tourner
une cellule que plus rien ne compte.

### Un Spark protégé refuse d'abord

La protection s'applique avant tout le reste. Une cellule absente n'est pas une
raison de passer outre : levez la protection, puis supprimez.
