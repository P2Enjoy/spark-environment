# M16 · Maîtriser ce qui sort d'un Spark

Un Spark joint Internet par la Forge. L'onglet **Sortie** de sa fenêtre dit **ce
qu'il a le droit de joindre**, et c'est là qu'on l'ouvre ou qu'on le referme.

Ce qui **entre** dans un Spark n'est pas réglé ici : rien n'y entre sans être passé
par une route (voir [M7](M7-domaine.md)), un port publié ou un lien privé (voir
[M13](M13-reseaux-prives.md)). Ce chapitre ne parle que de ce qui **sort**.

## Une liste blanche

La sortie d'un Spark **filtré** ne passe que par deux listes :

- le **socle de la Forge**, le même pour tous les Sparks : TCP 22 (SSH, git), 80
  (HTTP), 443 (HTTPS) et l'ICMP (ping, traceroute) ;
- les **sorties de ce Spark**, que vous ajoutez une par une : le relais SMTP de votre
  fournisseur de messagerie sur `tcp 587`, une base de données gérée sur `tcp 5432`
  vers une seule adresse, un tunnel sur `udp 51820`…

**Tout le reste est refusé**, et refusé sur-le-champ : l'application qui tente la
connexion reçoit un refus en une seconde environ (`Connection refused`). Elle ne
reste pas suspendue.

Ne sont **pas** concernés : le DNS de la Forge, les réponses aux visiteurs qui
arrivent par une route ou un port publié, et le trafic entre les membres d'un
réseau privé.

## Lire l'onglet

L'onglet porte trois sections.

**Sortie** dit l'état du Spark, en pastille et en texte :

| État | Ce que cela veut dire |
|---|---|
| **Filtrée** | seul ce qui est listé sort ; tout le reste est refusé |
| **Non filtrée** | tout sort : aucun filtre n'est posé (un Spark récupéré d'une sauvegarde d'avant le filtre) |

**Sorties de ce Spark** liste ce que vous avez ouvert pour lui : la sortie telle
qu'elle s'écrit (`tcp 5432 203.0.113.10/32`), sa destination (« vers toute
adresse » quand elle n'en a pas), l'étiquette qui dit à quoi elle sert, et d'où elle
vient — posée depuis la console, ou proposée depuis la cellule.

**Socle de la Forge** rappelle ce qui est ouvert pour tous. Il se lit ici, il ne
se modifie pas d'ici.

## Ouvrir une sortie

**Ajouter une sortie** ouvre une fenêtre à quatre champs :

- **Protocole** : TCP, UDP ou ICMP ;
- **Ports** : un port (`587`), une plage (`8000-8100`) ou une liste (`25,465,587`) ;
  l'ICMP n'en a pas ;
- **Destination** : une adresse IPv4 (`203.0.113.10`) ou un réseau
  (`203.0.113.0/24`). **Vide, la sortie vaut pour toute adresse** ;
- **Étiquette** : à quoi sert la sortie, en une ligne. Vous la relirez dans six mois.

Pendant la saisie, la fenêtre dit ce que la Forge en pense : ce qui sera ouvert, ou
pourquoi c'est refusé, ou que c'est **déjà ouvert** — par le socle, ou par une
sortie du Spark. Dans ce dernier cas, il n'y a rien à ajouter, et **Ouvrir cette
sortie** reste grisé.

Ce qui est refusé, et pourquoi :

- **un nom de domaine** (`github.com`) : la Forge ne filtre que des adresses, et
  celles d'un grand service changent sans prévenir ;
- **une adresse IPv6** : le réseau des Sparks n'en a pas ;
- **le réseau des Sparks, ou un réseau privé** : un Spark ne joint pas un autre
  Spark par la sortie. Pour les relier, voir [M13](M13-reseaux-prives.md).

## Modifier le socle de la Forge

Le socle est le même pour tous les Sparks, et il se règle **à un seul endroit** : l'onglet **Sortie** de l'écran **Forge** (le lien
« Sortie de la Forge », sous le socle de la facette d'un Spark, y mène). Il dit combien de Sparks filtrés le socle gouverne.

- **Ajouter une sortie au socle** ouvre une modale : un protocole, des ports, une destination facultative, une étiquette. Le
  serveur valide pendant la frappe et dit **pour qui** : « Ouvrira `tcp 587`…, pour tous les Sparks filtrés ». **Une sortie ajoutée
  au socle s'ouvre pour tous les Sparks filtrés**, y compris ceux qui n'en ont pas besoin : pour un seul Spark, ouvrez-la dans
  son onglet **Sortie**.
- **Retirer** une sortie du socle se confirme : la confirmation nomme la règle et compte les Sparks filtrés qui la perdent. Ce
  qu'ils joignaient par elle est refusé sur-le-champ, **sauf s'ils l'ouvrent eux-mêmes**.
- Les changements **atteignent les cellules en marche, sans redémarrage**, et le dossier de chaque Spark les dit.
- **Tant qu'un Spark filtré est protégé, ouvrir une sortie au socle est refusé** : le socle lui est appliqué, l'ouvrir élargirait
  ce qu'il peut joindre. L'écran nomme ce Spark d'avance, et le serveur refuse. Retirer reste possible. Pour élargir le socle :
  lever la protection, ouvrir, réarmer — ou ouvrir la sortie pour les seuls Sparks voulus.
- Le socle **peut être vidé** : tout est alors refusé, hors ce que chaque Spark ouvre lui-même. Il n'y a pas de bouton « rétablir le
  socle d'origine » ; les quatre sorties d'origine (`tcp 22`, `80`, `443`, `icmp`) se rajoutent par le formulaire.

## Refermer une sortie

**Retirer**, sur la ligne d'une sortie, demande une confirmation : si le Spark est
filtré, ce qu'il joignait par elle sera refusé sur-le-champ. Une sortie refermée se
rouvre par **Ajouter une sortie**.

## Un Spark qui n'est pas filtré

Tous les Sparks sont filtrés : ceux qui existaient l'ont été à la mise à jour de la
Forge, et ceux qu'on crée ensuite naissent filtrés. Ce qu'un Spark existant joignait
en dehors du socle a donc été coupé à la mise à jour ; les sorties dont sa pile a
besoin lui ont été rouvertes ensuite, d'après ce qu'elle contient — elles portent
l'origine « proposée depuis la cellule » et une étiquette qui dit d'où elles viennent.
Relisez-les : refermez ce qui ne sert pas, ajoutez ce qui manque.

Un Spark **récupéré d'une sauvegarde d'avant le filtre** revient, lui, **non
filtré** : il sortait librement quand on l'a sauvegardé. L'onglet le dit, et le
bouton **Filtrer la sortie**, à côté de la pastille, le filtre :

1. ouvrez d'abord ce que sa pile joint et que le socle ne couvre pas ;
2. cliquez **Filtrer la sortie** ;
3. la confirmation compte ce qui passera — le socle et les sorties du Spark — et
   rappelle que tout le reste cessera de marcher. **Filtrer maintenant** l'applique.

Le geste ne se défait pas : une sortie qui manque **s'ouvre**, on ne lève pas le
filtre pour autant.

## Les propositions de la cellule

Celui qui travaille dans le Spark — vous, un collègue, un agent — ne peut pas
ouvrir une sortie lui-même. Il peut la **proposer** :

- `/etc/spark/firewall` dit, à jour, ce qui est ouvert pour ce Spark ;
- `/etc/spark/firewall.?` reçoit une demande, une sortie par ligne, avec juste
  au-dessus une ligne `#` qui dit à quoi elle sert :

```
# Relais SMTP du fournisseur de messagerie.
tcp 587
```

La proposition apparaît en tête de l'onglet **Sortie**. Chaque ligne s'y relit avec
son étiquette, sa destination et le verdict de la Forge ; une ligne refusée se
décoche, et reste dans la cellule pour que son auteur la corrige. **Rien ne s'ouvre
avant que vous l'ayez acceptée.**

## Un Spark protégé

La protection d'un Spark empêche d'**ouvrir** une sortie : cela élargirait ce qu'il
peut joindre. Elle empêche aussi d'ouvrir une sortie **au socle de la Forge** tant que ce
Spark est filtré, puisque le socle lui est appliqué. Elle n'empêche **pas** de refermer
une sortie (la sienne, ou celle du socle) ni de filtrer le Spark : ces gestes réduisent
son exposition, et une protection ne retient jamais un geste qui réduit un risque. La
confirmation le dit, et la protection reste en place.

## « Ma connexion ne passe pas »

Deux causes possibles, et la façon dont elle échoue les distingue :

| Ce qu'on voit | La cause | Que faire |
|---|---|---|
| refus **sur-le-champ** (`Connection refused`) | le filtre de sortie de ce Spark | ouvrir la sortie dans l'onglet **Sortie** |
| la connexion **attend, puis expire** | l'hébergeur de la Forge (les ports 25, 465 et 587 sont souvent fermés chez lui) | le demander à l'hébergeur, ou employer le port de repli qu'il publie |

## Ce que le filtre ne garantit pas

- **Le DNS reste un canal de sortie** : le résolveur de la Forge répond à tout Spark.
- **Ouvrir 443 ouvre tout ce qui passe par 443.** Un port ouvert n'est pas un usage
  borné.
- **Pas de filtrage par nom de domaine.** Il demanderait un proxy sortant sur la
  Forge, qui n'existe pas.
- **Le filtre ne protège pas de qui est `root` sur la Forge.**
