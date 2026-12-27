# Les workspaces : un « Perso » à côté du « Travail » (#1679)

Un workspace regroupe des projets sous un nom et une couleur, avec les **valeurs par défaut** que ses projets prennent
quand ils n'ont pas les leurs : le compte Claude (dossier de config ou pool), le compte GitHub, la machine. On passe de
l'un à l'autre en tête de la navigation du cockpit, et tout le cockpit ne montre alors que les projets du workspace
choisi. À l'installation, il n'y en a qu'un, **Travail** (`work`), qui contient tout : rien ne change tant qu'on n'en
ajoute pas.

## Le modèle

- Table `workspaces` (migration 107), écrite par `packages/base/core/workspaces.ts` seul : `id` (le slug du nom),
  `name`, `color` (une case de la palette des projets, 0 à 14), `position`, `settings` (JSON des valeurs par défaut),
  `phone` (1 ou 0). `work` ne se supprime pas (on le renomme).
- Un projet appartient au workspace que nomme son réglage `PROJECT_WORKSPACE` (un réglage de projet comme un autre :
  `project_settings`, son `project.yml`) ; sans ce réglage, ou s'il nomme un workspace supprimé depuis, il est dans
  `work`. Un dépôt d'un projet (#1526) est dans le workspace de son projet, sauf s'il en nomme un lui-même.
- Les valeurs par défaut possibles : `PROJECT_CLAUDE_CONFIG_DIR`, `PROJECT_AGENT_POOL`, `PROJECT_GH_USER`,
  `PROJECT_WORKER`. Toute autre clé est refusée.
- **Les réglages d'un projet priment toujours** : `effectiveSettings` empile le workspace, puis le dossier du projet
  (#1544), puis le projet lui-même ; la projection `project-settings.tsv` ajoute aux lignes d'un projet les valeurs du
  workspace qu'il n'a pas, et seulement celles-là. Le bash (`project_setting`, `project_load`, le pool) lit donc le
  compte Claude, le compte GitHub et la machine du workspace sans rien savoir des workspaces : une tâche, une relecture
  ou le compagnon d'un projet Perso tournent sur le compte Claude du Perso, et ses connecteurs claude.ai (Gmail,
  Agenda) sont ceux de ce compte.
- `PROJECT_WORKSPACE` n'est pas exporté avec la config d'un projet (`omac project export`) : il nomme un workspace de
  cette installation.

## Le cockpit

- **Le sélecteur** (`WorkspacePicker.tsx`) : en tête du rail, l'avatar du workspace affiché (sa couleur, son
  initiale), son nom dans la bulle ; sur le téléphone, une ligne du tiroir avec son nom. Le menu liste les workspaces
  avec ce qui t'attend dans chacun, puis « + Workspace » et « Réglages des workspaces ». Un point orange sur l'avatar dit
  que quelque chose t'attend dans un autre workspace.
- **Le filtrage** (`workspace.ts`, `data.ts`) : le cockpit garde l'état tel que le serveur le donne (`allDomains`) et
  montre celui du workspace choisi (`domains`) : chaque ligne qui nomme un projet (`root`) n'est gardée que si ce projet
  est dans le workspace ; ce qui n'en nomme aucun (les messages d'omac, la mise à jour) reste. Toutes les vues lisent
  `domains` : Dashboard, Agents, Backlog, Next, Projets, boîte, propositions. Avec un seul workspace, rien
  n'est filtré. Le choix est gardé par appareil (`localStorage`, `omac.workspace`) ; le titre de la page devient
  « OMAC · Perso ».
- **Ce qui se lit hors de l'état** (#1683) : une liste lue par `/api/…` qui nomme le projet de ses lignes (les routines,
  dans la vue Agents et Réglages › Routines) passe par `useInShownWorkspace`, le même filtre ; elle est vide tant que
  l'état n'est pas lu, pour qu'aucun projet d'un autre workspace ne s'affiche au chargement. Pendant ce temps, la vue
  Agents montre un squelette de ses vraies lignes (démo `/demo#agents-tower-loading`).
- **Un workspace neuf montre ses projets** : le rail et le filtre de projet de la vue Agents listent chaque projet déclaré
  du workspace, même sans agent au travail, et le choix du projet d'un agent (`launchProjects`) propose tous
  les projets déclarés du workspace, avec ou sans dépôt git.
- **Réglages › Workspaces** (`WorkspaceSettings.tsx`) : chaque workspace, son nom, sa couleur, ses valeurs par défaut,
  son téléphone et ses projets (en déplacer un ici) ; puis « Nouveau workspace », qui demande le dossier de config du
  compte Claude (un `CLAUDE_CONFIG_DIR=~/.claude-perso claude /login` à faire une fois, ou le connecter dans Réglages ›
  Agents). La page d'un projet a un champ *Workspace* ; *Nouveau projet* propose le workspace affiché.
- Domaine d'état `workspaces` : `{list, projects}`, la liste et le workspace de chaque dossier de projet ; verbes de
  réglage `workspace-save` (`[JSON]`) et `workspace-remove` (`[id]`) ; `project-setting` accepte `PROJECT_WORKSPACE`.

## Étanches : un compte, des métiers et des connecteurs par workspace (#1684)

**Un seul compte par workspace, partout.** Tout ce qu'omac lance pour un projet tourne sur le compte Claude de son
workspace (`PROJECT_CLAUDE_CONFIG_DIR` hérité), donc sur les connecteurs claude.ai de ce compte : le Gmail, l'Agenda et
le Drive perso en Perso, ceux du travail en Travail.

| Lancement | Comment il prend le compte |
| --- | --- |
| Compagnon, sessions libres, tâches (VPS), relecture de PR | `project_agent_args` met `CLAUDE_CONFIG_DIR` dans l'environnement de l'agent (`PROJECT_AGENT_ENV`) |
| Tâche sur un worker | le compte du worker, ou le jeton du VPS par `omac worker with-token` (`docs/WORKERS.md`) |
| Routines, tri, proposition acceptée (`omac routine act` : brouillon Gmail, événement, Asana, Slack) | `routine_command` : `claude_account_env "$(project_run_claude_dir ROOT)"` |
| Brouillon d'un métier (`omac metier draft`), brouillon d'une issue | la même chose depuis #1684 (avant : le compte du serveur) |
| QA, relecture IA de la boucle | `claude_account_env "$(project_claude_dir …)"` |
| Bots Slack | ne lancent pas `claude` eux-mêmes : le compagnon, puis `routine act` |

Un projet sur le compte par défaut (un projet de Travail sans dossier) ne garde jamais celui de l'appelant : un agent du
Perso (son `CLAUDE_CONFIG_DIR`, `OMAC_CLAUDE_DEFAULT_DIR` posé) qui fait exécuter une proposition d'un projet de Travail
la fait tourner sur le compte par défaut (`claude_account_env` sans dossier y revient). Test :
`tests/fixtures/workspace/accounts.env`.

**Connecteurs vus par compte.** Réglages › Métiers liste les connecteurs du compte du workspace affiché (`GET
/api/metiers?workspace=ID`, `omac project connectors --dir DIR`) et le nomme (« Connecteurs du compte claude-perso ») ;
la page d'un projet, ceux du compte de son projet ; un brouillon, ceux du projet qu'il lit.

**Métiers par workspace.** Un métier est commun (ceux d'omac, `STATE/metiers/*.md`) ou propre à un workspace
(`STATE/metiers/<workspace>/<nom>.md`). Réglages › Métiers montre les communs (« Commun ») et ceux du workspace affiché
(sa pastille) ; « + Métier » écrit dans le workspace affiché quand il y en a plusieurs (avec un seul, le métier reste
commun : il le sera pour un workspace ajouté plus tard), « Enrichir » fait écrire l'agent sur le compte et le code du
premier projet de ce workspace (sans projet : à la main seulement). Un projet ne prend qu'un métier commun ou de son
workspace : un `PROJECT_BOT_METIER` d'un autre workspace est un métier inconnu, dit comme tel au compagnon.

**Connecteurs par workspace.** Une couche entre le métier et le projet : métier → workspace → projet. Le workspace
ajoute ou retire des connecteurs à un métier pour tous ses projets (Perso retire HubSpot et Ahrefs), réglé dans
Réglages › Workspaces (section « Connecteurs des métiers », colonne `connectors` de la table, migration 108,
`setWorkspaceConnectors`) ; le projet a le dernier mot depuis sa page. Ce n'est pas une valeur par défaut des réglages
(`settings`) : elle n'est pas projetée dans `project-settings.tsv`, `metiers.ts` la lit dans `omac.db`.

**Ce qui reste partagé**, faute d'être rangé par compte Claude :

- **Le coffre de credentials** (table `credentials`, Réglages › Credentials) : les comptes qu'omac garde lui-même pour
  ses sources de tri et ses écritures (OAuth Google d'omac pour Gmail et l'Agenda en lecture, jetons Slack et Asana,
  bots Slack des compagnons). Un credential est commun ou d'un projet (`root`), pas d'un workspace : un credential
  **commun** sert aux projets des deux workspaces. Pour l'étanchéité, rattache au projet ceux du Perso.
- **Les secrets** (`omac secret`, `.env` des projets) et le jeton GitHub d'omac quand le workspace n'en nomme pas.
- **La mémoire des agents et les fichiers** : voir la limite ci-dessous.

**La suite** : un credential rattaché à un workspace (commun à ses projets, invisible des autres), et une alerte quand
un credential commun sert un projet d'un autre workspace que celui où il a été connecté.

## Les notifications

- Avec plusieurs workspaces, une notification du téléphone commence par le nom du workspace du projet qu'elle nomme
  (« Perso · blog #3 ») ; une alerte de veille envoyée sur Slack aussi. Le bash lit `workspaces.tsv` (`id<TAB>nom<TAB>
  téléphone`), écrit avec la projection (`phone_workspace` dans `packages/base/lib/phone.sh`).
- Un workspace dont le téléphone est coupé n'envoie rien au téléphone ; tout reste dans le cockpit. Une notification
  qui ne nomme aucun projet (usage, inbox d'omac) part comme avant.

## La ligne de commande

- `omac workspace [list]` : chaque workspace (`id<TAB>nom<TAB>phone on|off`) et ses valeurs par défaut.
- `omac workspace add NOM`, `omac workspace set ID name|color|phone|PROJECT_CLÉ VALEUR` (vide : la retire),
  `omac workspace remove ID` (ses projets reviennent dans Travail).
- `omac project show --workspace ID` : les projets du workspace ; `omac project set NOM PROJECT_WORKSPACE ID` y met un
  projet. Les autres commandes ne changent pas : un compagnon reste celui de son projet.

## La limite

Les workspaces séparent **l'affichage, les comptes, les métiers et les quotas**, pas les données : tous les agents tournent sous le
même utilisateur Unix, et un agent d'un workspace peut techniquement lire les fichiers d'un autre (ses dépôts, son
dossier de projet, sa mémoire). Pour une vraie isolation, il faut une installation séparée (un autre utilisateur, une
autre machine).

## Une machine par workspace

**Première étape (faite)** : la machine est une valeur par défaut du workspace (`PROJECT_WORKER` hérité). Mettre le VPS
perso appairé comme worker (`omac worker pair NOM`, vue Machines) dans le Perso fait tourner toutes ses tâches dessus.
La page du workspace nomme la machine ; son état, sa version et sa place restent dans la vue Machines.

**Ce que coûte chaque workspace (#1689)** : la vue Machines porte, à côté de la carte de ce serveur, la carte *Ressources
par workspace* : la mémoire du serveur en une barre découpée par workspace (sa couleur), le reste du serveur en gris et
le libre en fond ; puis, pour chaque workspace, ses sessions sur ce serveur et leur mémoire (la mémoire résidente de
chaque arbre de processus des panneaux tmux, `omac prim session-memory`, ramenée à la mémoire utilisée quand les pages
partagées la font dépasser), ses tâches par machine, son compte Claude et ce qu'il reste de sa fenêtre, ses compagnons
en veille. La page du workspace montre la même barre et sa seule ligne.

**Étape suivante, évaluée, pas faite** : faire tourner aussi le compagnon et les routines du workspace sur sa machine.

- *Ce qui l'empêche aujourd'hui* : le compagnon est une session longue du VPS (`orchestrator`), qui lit et écrit le
  dossier du projet (`notes.md`, `memory/`, `files/`, `routines/`), tient le serveur MCP d'omac en local et reçoit ses
  messages par `held_messages` ; les routines sont lancées par le scheduler du Core sur la même machine. Le worker ne
  reçoit que le dépôt (git) et, à la demande, des fichiers de `files/` (`omac worker env-files`). La table « Ce qui
  suppose la machine de l'agent » de [WORKERS.md](WORKERS.md) dit déjà « pas de compagnon sur un worker ».
- *Faisable* : oui, sur le modèle d'une tâche distante. L'état reste dans le Core ; le compagnon devient un agent
  distant à bail (§ 4 de WORKERS.md), ses outils MCP passent par le relais (`omac worker with-token`) comme ceux d'une
  tâche, ses messages par l'inbox du worker (`agent-send`) ; une routine devient un ordre `routine-run` routé (§ 3.2)
  dont la sortie est relayée.
- *Ce que ça coûte* : le dossier du projet doit vivre sur le worker (sinon rien n'est séparé) : il faut en faire la
  source de vérité là-bas et relayer au Core ce qu'il lit aujourd'hui en direct (`project.yml`, routines, leçons, carnet,
  git du dossier, #1523-#1525). C'est le gros du travail, avec la reprise d'un compagnon dont la machine tombe.
- *Découpage proposé* : 1) les routines d'un workspace lancées sur sa machine (un ordre routé, sortie relayée : le plus
  simple, sans session longue) ; 2) le compagnon en agent distant, son dossier de projet encore lu par le Core ; 3) le
  dossier de projet déplacé sur le worker et relayé, ce qui donne enfin la séparation des fichiers.
