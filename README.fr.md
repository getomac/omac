# omac

**Tes compagnons organisent. Tes agents travaillent. Tu décides.**

[Read in English](README.md)

omac fait avancer ton travail avec Claude, depuis une page de ton navigateur.
Tu lui confies du code à écrire, des mails à trier, des projets à suivre. Des
agents, c'est-à-dire des sessions de Claude qui travaillent seules, font
chacun leur tâche, à plusieurs en même temps. Tu gardes les décisions : ils te
posent leurs questions, te montrent le résultat, et rien n'est fusionné ni
envoyé sans ton accord, sauf ce que tu choisis de leur laisser.

<p align="center">
  <img src="docs/images/desktop-agents.png" alt="omac sur un ordinateur : chaque agent de chaque projet, selon ce qu'il attend de toi" width="100%">
</p>

## Installation

Il te faut un **Mac** (macOS 15 ou plus récent) ou un ordinateur sous
**Linux** avec `curl`, et un **compte Claude**. Ouvre un terminal et colle :

```sh
curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
```

1. L'installation te montre ce qu'elle va ajouter et pose une seule question.
   Tout ce qui manque est installé pour toi, Claude Code compris. Sur un Mac
   sans Homebrew, l'outil qui installe les autres, elle le propose aussi : le
   mot de passe du Mac est alors demandé, et il faut compter plusieurs minutes
   de plus.
2. Elle finit sur une adresse : c'est ton omac, ouvre-la dans ton navigateur.
3. Les premiers pas connectent Claude et te demandent ce que tu veux confier.
   Si c'est du code, tu choisis tes dépôts GitHub et tu confies aussitôt une
   première tâche à un agent.

Plus tard, `omac start` le rouvre. L'installation et les mises à jour ne
demandent pas de compte GitHub. Les options, la mise à jour et la
désinstallation : [docs/INSTALL.fr.md](docs/INSTALL.fr.md).

## Ce que tu peux faire

### Confier une tâche

Une tâche part d'une issue GitHub, la fiche qui décrit ce qu'il faut changer,
ou de ce que tu écris. Un agent s'en charge et propose le résultat dans une
pull request (PR), que tu relis avant de la fusionner. Lances-en autant que tu
veux, sur tous tes projets.

### Décider et répondre

omac range tout selon ce que ça attend de toi : *T'attendent*, *Au travail*,
*Finis*. Chaque agent a sa conversation : tu lui réponds, tu vois ce qu'il a
changé, tu commentes une ligne, tu passes la tâche à un autre. Un plan, une
question ou une permission se décide par des boutons.

### Avoir un compagnon par projet

Le compagnon est l'agent qui t'aide à mener un projet : il connaît ses tâches
et te relaie leurs décisions. Avec un métier, il en fait plus. Un chef de
projet lit les tâches Asana, les mails et l'agenda à heures fixes, et prépare
ce qu'il faudrait écrire, que tu acceptes ou non.

### Lire ce qui s'est passé

*À lire* garde ce qu'on te raconte sans rien te demander : rapports, bilans,
alertes et messages des agents. Ce qui attend un geste est dans *À traiter*,
ce qui est fini dans l'*Historique* d'Agents. Les pages, documents, tableaux et
images qu'un agent veut te montrer sont des artefacts : ils s'affichent à côté
de sa conversation, et chaque version est gardée.

### Le garder sur ton téléphone

<p align="center">
  <img src="docs/images/phone-chat.png" alt="Sur un téléphone : la conversation avec un agent qui pose une question" width="45%">
  <img src="docs/images/phone-settings-notifications.png" alt="Sur un téléphone : ce qui le fait sonner, par ntfy, un webhook ou Web Push" width="45%">
</p>

omac s'installe comme une app sur l'écran d'accueil d'un iPhone ou d'un iPad,
par Tailscale, un réseau privé entre tes appareils. Chaque appareil a son
propre lien, que tu peux révoquer. Il sonne quand un agent t'attend ou qu'une
PR est prête, par Web Push, ntfy ou un webhook.

## Aller plus vite, plus grand

### Plusieurs tâches sans qu'elles se gênent

Chaque tâche a son worktree : une copie de travail du projet, à part, avec sa
propre branche git. Le front et le back du projet y tournent pour elle seule,
et un clic remet tout en place.

### Enchaîner : boucles, lots et pilote automatique

- Une **boucle** prend des issues l'une après l'autre et mène chacune du code
  à la fusion, avec une relecture et une QA, l'essai du résultat dans un
  navigateur.
- Un **lot** traite plusieurs issues ensemble et ouvre une seule PR.
- Le **pilote automatique** livre et fusionne une tâche tout seul, si tu
  l'actives, et s'arrête sur tout ce qui est risqué.

### Un serveur et des workers

omac tourne aussi sur un serveur Linux sans écran ou un VPS partagé, joignable
de partout par Tailscale. D'autres machines (un Mac, un mini-PC) peuvent s'y
joindre comme workers : elles font tourner les tâches que le serveur leur
donne. Une tâche sans machine imposée part là où il y a de la place.
[docs/SERVER.fr.md](docs/SERVER.fr.md)

### Garder un œil

La consommation de l'abonnement de chaque agent s'affiche en direct, et un
autre de tes comptes prend le relais quand l'un est épuisé. omac signale un
agent bloqué ou qui dérape, le Journal dit ce qui s'est fait sans toi, et
`omac doctor` vérifie toute la machine.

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

## D'où il vient

omac est d'abord un outil personnel, construit pour mon propre travail et
partagé parce qu'il peut servir à d'autres. Il est développé avec omac : ses
agents écrivent son code, de l'issue à la PR fusionnée, d'où la mention de
Claude comme co-auteur sur la plupart des commits. Les issues, les idées et les
pull requests sont les bienvenues ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Licence

Copyright (C) 2026 matalbodev. Licence GNU AGPL-3.0, cette version seulement
([LICENSE](LICENSE)) : qui propose un omac modifié à travers un réseau en donne
le code modifié à ses utilisateurs. Les polices livrées avec le cockpit
(`packages/cockpit/serve/web/fonts/`) gardent leur propre licence, à côté d'elles : la SIL Open
Font License, et Apache 2.0 pour les icônes Material Design
d'`omac-icons.woff2`.
