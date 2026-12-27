# OMAC

**Orchestrated Multi-Agent Coding** : un cockpit dans le navigateur pour
piloter plusieurs agents de code en parallèle.

[Read in English](README.md)

OMAC est d'abord un outil personnel, construit pour mon propre travail au
quotidien et mis à disposition parce qu'il peut servir à d'autres développeurs.
Les contributions sont les bienvenues : issues, idées et pull requests
([CONTRIBUTING.md](CONTRIBUTING.md)).

OMAC est développé avec OMAC : ses propres agents écrivent son code, de
l'issue à la PR fusionnée, d'où la mention de Claude comme co-auteur sur la
plupart des commits.

<p align="center">
  <img src="docs/images/desktop-agents.png" alt="Le cockpit sur un bureau : chaque agent de chaque projet, selon ce qu'il attend de toi" width="100%">
</p>

## Installation

Il faut **macOS 15** avec **Homebrew**, ou **Linux** avec `curl` ;
l'installation apporte le reste (Claude Code aussi). Dans un terminal :

```sh
curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
```

Elle pose une question, installe, et finit sur l'adresse de ton cockpit, dont
les premiers pas connectent Claude et GitHub et ajoutent un projet. Plus tard,
`omac start` le rouvre. Ni l'installation ni les mises à jour d'OMAC ne
demandent de compte GitHub.
Les options de l'installation, la mise à jour et la désinstallation :
[docs/INSTALL.fr.md](docs/INSTALL.fr.md) ; un serveur, le téléphone et
Tailscale : [docs/SERVER.fr.md](docs/SERVER.fr.md).

## Ce que fait OMAC

### Des tâches en parallèle

Une tâche, c'est une issue GitHub, son propre worktree git et son propre
agent, avec le front et le back du projet qui tournent pour elle. Lances-en
autant que tu veux, sur tous tes projets ; chacune remet tout son contexte en
place d'un clic.

### Boucles, lots et pilote automatique

Une boucle fait passer des issues l'une après l'autre par le code, la revue, la
QA, la PR et la fusion ; un lot prend plusieurs issues dans un seul worktree et
ouvre une seule PR. Le pilote automatique livre et fusionne une tâche tout
seul, et s'arrête sur tout ce qui est risqué.

### Le cockpit

`omac serve` montre les tâches, PR et issues de chaque projet selon ce qu'elles
attendent de toi : *T'attendent*, *Au travail*, *Finis*, et le backlog
en kanban. Il dit où en est chaque boucle, et chaque projet a sa couleur et son compagnon, un agent qui t'aide à le
mener.

### Le chat avec les agents et le compagnon

Chaque agent a son chat, sur son propre transcript : tu lui réponds, tu vois
son diff, tu commentes une ligne et tu passes la tâche à un autre agent. Un
plan, une question ou une permission se décide par des boutons, et le compagnon
relaie les décisions des tâches de son projet.

### À lire, l'Historique et les artefacts

*À lire* garde ce qu'on te raconte sans rien te demander : les rapports des
routines, les bilans de boucle, les alertes et les messages des
agents ; ce qui attend un geste est dans *À traiter*, ce qui est fini dans
l'*Historique* d'Agents. Les pages,
documents, tableaux et images qu'un agent veut te montrer sont des artefacts
versionnés, affichés à côté de son chat. Doté d'un métier, le compagnon d'un
projet devient son bot : un chef de projet qui lit les tâches Asana, les mails et
l'agenda à ses routines et propose ce qu'il faudrait écrire, que tu acceptes.

### Sur le téléphone

<p align="center">
  <img src="docs/images/phone-chat.png" alt="Sur un téléphone : le chat avec un agent qui pose une question" width="45%">
  <img src="docs/images/phone-settings-notifications.png" alt="Sur un téléphone : ce qui le fait sonner, par ntfy, un webhook ou Web Push" width="45%">
</p>

Le cockpit s'installe comme une app sur l'écran d'accueil d'un iPhone ou d'un
iPad, par ton réseau Tailscale, chaque appareil avec son propre lien révocable.
Il sonne quand un agent t'attend ou qu'une PR est prête, par Web Push, ntfy ou
un webhook.

### Un serveur et des workers

OMAC tourne sur un serveur Linux sans bureau ou un VPS partagé, joignable de
partout sur le tailnet. D'autres machines (un Mac, un mini-PC) peuvent s'y
joindre comme workers qui font tourner les tâches que le serveur décide ; une
tâche sans machine imposée part là où il y a de la place.

### Le suivi

La consommation de l'abonnement de chaque agent s'affiche en direct, avec un
pool de comptes qui prend le relais quand l'un est épuisé. Les anomalies
signalent un agent bloqué ou qui dérape, le Journal dit ce qu'omac a fait sans
toi, et `omac doctor` vérifie toute la machine.

## Aller plus loin

- [docs/GUIDE.fr.md](docs/GUIDE.fr.md) : le cockpit en détail : tâches, chat, backlog, réglages et projets, l'iPad, les notifications, les touches
- [docs/INSTALL.fr.md](docs/INSTALL.fr.md) : les options de l'installation, la mise à jour, le dépannage
- [docs/SERVER.fr.md](docs/SERVER.fr.md) : la sécurité d'`omac serve`, Linux, un serveur sans bureau ou un VPS partagé, les workers, les redémarrages
- [docs/PROJECTS.md](docs/PROJECTS.md) : ce qui tourne derrière un projet ou un worktree
- [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md) : l'environnement d'un projet, `.omac.yml`
- [docs/WORKERS.md](docs/WORKERS.md) : les machines qui font tourner les tâches du serveur
- [docs/WORKSPACES.md](docs/WORKSPACES.md) : les workspaces, un Perso à côté du Travail avec son compte Claude, ses projets et sa machine
- [docs/CLI.md](docs/CLI.md) : les commandes `omac` par usage, les vôtres d'abord, et les variables d'environnement (en anglais)
- [docs/KEYBINDINGS.md](docs/KEYBINDINGS.md) : les touches
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (qui possède quoi, les flux principaux), [docs/COCKPIT.md](docs/COCKPIT.md), [docs/TESTING.md](docs/TESTING.md) : les docs de conception
- [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais) : comment travailler dans le code ; [AGENTS.md](AGENTS.md) pour les agents de code
- [SECURITY.md](SECURITY.md) (en anglais) : ce qu'expose `omac serve`, et comment signaler une vulnérabilité

## Licence

Copyright (C) 2026 matalbodev. Licence GNU AGPL-3.0, cette version seulement
([LICENSE](LICENSE)) : qui propose un omac modifié à travers un réseau en donne
le code modifié à ses utilisateurs. Les polices livrées avec le cockpit
(`packages/cockpit/serve/web/fonts/`) gardent leur propre licence, à côté d'elles : la SIL Open
Font License, et Apache 2.0 pour les icônes Material Design
d'`omac-icons.woff2`.
