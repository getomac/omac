# Le produit : pour qui, et ce qui tranche

À lire quand deux solutions se valent techniquement : ajouter ou retirer, demander ou décider, prévenir ou bloquer,
notifier ou se taire. Ce que fait omac est dans le [README](../README.md) ; comment le cockpit le montre, dans
[COCKPIT.md](COCKPIT.md) ; son dessin, dans [DESIGN.md](DESIGN.md) ; la sécurité, dans [SECURITY.md](../SECURITY.md).

## Pour qui

Une personne qui pilote plusieurs agents à la fois, sur sa machine ou son serveur, depuis son ordinateur ou son
téléphone. D'abord un développeur ; aussi un chef de projet, pour ses clients et ses projets, et n'importe qui pour son
quotidien (papiers, école, voyages). Personne n'a besoin d'être technique : les Premiers pas demandent ce qu'on confie à
omac et s'y adaptent (#1887, #2100). La réponse change l'ordre et les mots, jamais ce qu'omac sait faire.

## Ce qu'il doit faire très bien

1. **Mener des tâches en parallèle**, de l'issue à la fusion, sans surveiller chaque agent.
2. **Montrer ce qui t'attend**, prêt à décider en un geste.
3. **Garder le contexte** : la conversation, le diff et le bilan d'une tâche se retrouvent au même endroit.
4. **Marcher aussi bien au téléphone qu'à l'ordinateur.**

## Ce qu'il n'est pas

- **Un service à plusieurs** : ni comptes d'utilisateurs, ni serveur d'équipe. Une installation sert une personne.
- **Un service sur internet** : on l'atteint par son tailnet
  ([pourquoi](ARCHITECTURE.md#pourquoi-tailscale-et-pas-un-relais-public)).
- **Un outil de gestion de projet** : Asana est une connexion parmi d'autres, et omac n'en prend pas la forme (#1470). La
  liste « À faire » d'un projet (#2108) et « Mes tâches » (#2109) restent volontairement simples : trois états, chaque ligne se
  confie ; ni sous-tâches, ni priorités, ni attribution à plusieurs. D'une tâche d'Asana, on ne fait que la confier et la clôturer.
- **Un produit taillé pour un client** : un besoin propre à un client reste hors du cœur (#1381).

## Les principes qui tranchent

1. **L'agent propose, l'utilisateur décide.** Un mail, un rendez-vous, un ticket : rien ne s'écrit hors d'omac sans une
   carte acceptée (#1469). Seule exception, le geste de l'utilisateur lui-même sur sa propre tâche : cocher une tâche
   d'Asana la ferme là-bas, le clic vaut accord (#2109) ; un agent, lui, passe toujours par la carte.
2. **Rien ne démarre sans un choix de l'utilisateur** ([COCKPIT.md](COCKPIT.md#principes)). Une fois la chose demandée,
   omac va au bout, suites comprises, sans redemander.
3. **On ne dérange que pour une carte de « À traiter ».** Le reste se lit quand on veut, sans sonner (#1900).
4. **Prévenir plutôt que bloquer.** Ce qui mérite un blocage : [la règle](../SECURITY.md#what-deserves-a-block).
5. **Retirer plutôt qu'ajouter.** Une vue, un réglage ou un mode qui en double un autre part, sans option pour le
   remettre ; ce qu'il était seul à permettre garde une place ailleurs (#1376, #1383, #1838).
6. **Une règle, un seul endroit.** Le Core décide, les vues lisent ([COCKPIT.md](COCKPIT.md#principes), #1708).
7. **Rien n'est perdu ni tu.** Un échec dit sa vraie raison et quoi faire (#1949, #1958). Un travail non commité ou des
   données de l'utilisateur ne s'effacent que sur sa décision.
8. **Générique d'abord.** On préfère ce qui marche quels que soient l'outil, le client ou le dépôt : un projet n'est pas
   forcément un dépôt (#1471).
9. **Simple à l'usage.** Un défaut qui convient vaut mieux qu'une question ou un réglage de plus (#1383), et un geste
   courant se fait sans terminal (#1723, #1878).

Quand deux principes se contredisent, celui qui évite une perte irréversible l'emporte.
