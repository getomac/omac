# Projets et worktrees

Un projet est un dossier : un dossier sous `OMAC_PROJECTS_DIR` (`~/Projets/<slug>` par défaut, ses dépôts dans
`dev/<rôle>`), un dépôt git sous `OMAC_DEV_DIR` (`~/Dev`, lu le temps de la transition), ou tout dossier, avec ou
sans dépôt, déclaré dans la vue Projets (**⌘,**) ou par `omac project add PATH [NOM]`, avec ses réglages dans
`omac.db` (sans dépôt : « Un projet sans dépôt » ci-dessous). Une tâche tourne dans un worktree du projet, avec sa session
tmux, son front sur un port à lui et, si le dépôt le décrit, ses propres services Docker. Ce fichier dit ce
qui tourne derrière un projet ou un worktree et ce que règlent ses réglages ; l'environnement en détail est
dans [ENVIRONMENTS.md](ENVIRONMENTS.md).

## Sessions, front et pile

- **Session tmux** : chaque checkout a une session au nom stable (`shop` pour un projet, `shop-184` pour le
  worktree de l'issue #184, `shop-pr176` pour une relecture), créée au premier usage avec la fenêtre `ia`
  (l'agent), `dev` (le serveur de dev) quand un worktree a un front et, pour un checkout principal avec
  Docker, `docker` (lazydocker). Le cockpit les vise par ce nom.
- **Le checkout principal** (celui du compagnon) n'a pas de front à lui : ouvrir sa session ou
  `omac restore` ne lance pas son serveur de dev (`tmux_dev_auto`, `packages/agents/lib/sess.sh`). Sa pile, elle, monte,
  puisque les services des worktrees copient sa base. Son front démarre à la demande depuis sa carte (Logs ›
  Start the front, verbe `restart-front`).
- **La pile compose** d'un projet monte à côté des autres : ses conteneurs sont joints par des ports publiés
  sur `127.0.0.1`, et un port qu'une autre pile tient est déplacé vers un port de `OMAC_PORT_RANGE`
  (18000–18999 par défaut) plutôt que d'arrêter l'autre.
- **Un worktree** reçoit les `.env*` non suivis du checkout principal et lance son serveur de dev contre la
  pile du projet, sur un port de `OMAC_PORT_RANGE` gardé d'une exécution à l'autre : `PORT`, plus `--port`
  pour un script Vite, Next, Nuxt ou Astro ; les `localhost:<port du front principal>` et `PORT` des `.env`
  copiés le suivent (le port principal vient du script, du `PORT` du `.env` principal, sinon du défaut de
  l'outil : `worktree_front_main_port`). Un Vite épinglé par son propre `--port` le garde. Avec un
  `.omac.yml`, un port par process et, pour les services `per-worktree` / `data-copy`, des services à lui
  (`packages/code/lib/envstack.sh`), supprimés avec le worktree.
- **L'environnement d'une tâche monte en arrière-plan** (#1320) : l'agent démarre tout de suite, `omac check
  --wait` est sa seule attente. Docker est lancé s'il ne tourne pas (`open -a Docker` sous macOS), puis la
  pile principale, sa base, les services du worktree et le front. Un échec ne retient pas l'agent : la carte
  le montre en avertissement avec la cause, et une notification part. Sans place sur la machine
  (`stack_room`), rien ne monte et la carte démarre le front plus tard. `omac check --fix` refait les mêmes
  étapes et s'arrête à la première qui échoue.
- **Le choix d'env** : au démarrage d'un front, le cockpit demande contre quel env il tourne : `local`, ou un
  script `dev:<env>`, qui prend les données de cet env et laisse Docker de côté.

## Dépendances d'un worktree

L'installation (`omac deps`, `packages/code/lib/worktree.sh`) part dès que le worktree existe, pendant que l'agent lit son
issue : sous macOS, depuis un clone copy-on-write du `node_modules` du checkout principal quand le lockfile
est le même ; un tampon `node_modules/.omac-deps` note le lockfile installé. Le même lockfile
choisit le gestionnaire, pour installer comme pour démarrer (`project_package_manager`) ; avec plusieurs, l'ordre de
`WORKTREE_LOCKFILES`, pnpm en dernier : un `pnpm run` écrit le sien à côté de celui d'un autre (#2077). Un dépôt
sans `package.json` à la racine a une installation par dossier du premier niveau qui a son
`package.json` et son lockfile. Un `node_modules` absent, une installation ratée ou un lockfile changé
depuis donnent `deps` KO dans `omac check`, que `--fix` réinstalle ; la commande de dev l'attend
(`omac deps; …`).

## Les worktrees montrés

Seuls les worktrees créés par omac, sous `~/.omac/worktrees/<projet>/`, ont une carte (tâches, sessions
libres, lots). Une copie faite à la volée (la copie de relecture de la boucle, un `git worktree add` dans
`$TMPDIR`, un worktree fait à la main ailleurs) est ignorée, jamais nettoyée.

## Sous-agents et leurs worktrees

Les worktrees que créent les sous-agents de Claude Code (`isolation: worktree`, sous un
`.claude/worktrees/`) appartiennent à l'agent qui les a lancés et n'ont pas de carte. Nettoyer un worktree
retire ceux que son agent a laissés dessous si tous leurs commits sont dans sa branche, avec leur branche
`worktree-agent-*` ; un qui a des commits à lui ou des changements garde le worktree, et le cockpit dit
lequel. Sous le `.claude/worktrees/` du checkout principal, où peuvent être ceux d'un autre agent, un
worktree n'est retiré que propre et avec des commits au-delà de la base tous dans la branche. Un abandon
forcé (Discard) n'y touche pas.

## Comptes

- **Compte Claude** : `PROJECT_CLAUDE_CONFIG_DIR` (Réglages › le projet › *Claude account folder*) est le
  `CLAUDE_CONFIG_DIR` des agents du projet (tâches, relectures, compagnon, reprises) ; les transcripts et
  les plans s'y lisent, et `omac usage` a un relevé par compte. La file et la boucle vérifient les quotas de
  l'agent d'issue choisi pour le projet. Un dossier absent ou non connecté ne démarre aucun agent (jamais
  sur l'autre compte) : `omac doctor` dit comment se connecter (`CLAUDE_CONFIG_DIR=<dossier> claude` puis
  `/login`). Le dossier est un home Claude à part (`CLAUDE.md`, `settings.json`, plugins, skills, mémoire) :
  lie ce que tu veux partager (`omac skill --install` pose la skill d'omac dans chaque dossier).
- **Compte GitHub** : `PROJECT_GH_USER` (*GitHub account*) doit être un compte connecté à `gh`. Les appels
  `gh` du projet, les sessions de ses agents et les appels `git` d'omac vers le remote (fetch, pull, push,
  ls-remote, clone, remote update) tournent avec son jeton en `GH_TOKEN`, quel que soit le compte actif de
  `gh`.

## Modèles et reprise

Un worktree se souvient de la façon dont son agent a démarré : le rouvrir (reprise, après un redémarrage
aussi) relance l'agent de la même façon, en `--continue`. En Plan + code, Claude tourne en
`--model opusplan` avec `ANTHROPIC_DEFAULT_OPUS_MODEL` au planificateur et `ANTHROPIC_DEFAULT_SONNET_MODEL`
au codeur (`OMAC_CLAUDE_PLANNER_MODEL`, `OMAC_CLAUDE_CODER_MODEL`, ⌘, › Agents) ; en Plan, `--model` le
planificateur ; en Code, `OMAC_CLAUDE_CODE_MODEL`. Un modèle choisi au Start passe devant. Les modèles sont
relus à chaque démarrage ou reprise. Le compagnon, les relectures, les audits de setup et les brouillons IA
gardent le modèle de Claude.

## Notifications

`omac watch`, lancé à la connexion (`omac startup`), notifie quand un agent se met à t'attendre ou finit, et
quand une de tes PR échoue en CI, reçoit des demandes de changement, est en conflit ou est prête à merger.
Un clic sur la notification (terminal-notifier sur un Mac) y mène. Avec SketchyBar, il émet
`omac_needs_you COUNT=<n>` pour un élément de la barre de menus.

## Un projet sans dépôt (#1466)

Un client, un chantier, un espace « ops » : un dossier sans `.git`, déclaré par `omac project add PATH [NOM]` ou
la vue Projets. Sa racine reste un chemin (`project_root_of` la renvoie telle quelle), donc rien ne change dans
`omac.db` ; `project_has_repo ROOT` (`packages/base/lib/project.sh`) dit s'il a un dépôt, et la colonne `repo` de
`projects.tsv` et de la vue Projets le donne au cockpit.

- **Ce qui y marche** : le compagnon, dans le dossier du projet ; la session libre, un métier seul ; les routines, lancées dans le dossier ; la boîte, les artefacts, les leçons et la
  mémoire. Nouvel agent et la liste Agents le proposent (`launchProjects`,
  `packages/cockpit/web/src/data.ts`).
- **Une session a son sous-dossier** : `ROOT/.omac/sessions/<nom>/` (`project_session_dir`), son cwd et son
  identité. omac reconnaît un agent au dossier où il tourne, et le compagnon tient déjà la racine. Le dossier du
  projet est donné à l'agent (`--add-dir`, `project_claude_project_dir`) pour lire et écrire ses fichiers ;
  `project_root_of` rattache le sous-dossier et ce qu'il contient au projet. Ni `git` ni `gh` : pas de worktree,
  de branche, de base, de pile ni d'environnement (`local`). Retirer la session supprime son sous-dossier seul,
  refusé sans forcer tant qu'il contient des fichiers.
- **Ses tâches** (#1488) : `state_observe_facts` lit un projet sans dépôt sans git. Son compagnon est sa tâche
  `main` (branche `-`), chaque sous-dossier de `ROOT/.omac/sessions/` une tâche à son chemin, avec son agent et son
  état, sans PR, CI, ahead ni diff (`state_folder_sessions`, `packages/code/lib/state.sh`). Ils apparaissent ainsi
  dans la vue Agents, le Dashboard et les décisions, et un message tenu au compagnon (une routine) lui est remis à
  la fin de son tour. Un projet **avec** dépôt que git ne lit pas reste `incomplete` (#1010) : ses tâches restent.
- **Ce qui demande un dépôt** reste dans la brique `code` et ne le montre pas : issues, PR, boucle, lots, QA,
  environnements, Backlog GitHub (`state_gh_projects` ne prend que les dépôts GitHub, le composeur d'issues que
  les projets qu'ils listent). Ses réglages n'en gardent que les sections Projet et Leçons, sans branche de
  base ni compte GitHub.
- **Retour en arrière** : les photos des fichiers (`checkpoint.sh`) reposent sur git ; un dossier sans git n'en a pas
  (« No snapshot of the files before this message »). Le git qu'omac tient dans un dossier de projet (#1525) en
  garde l'historique ; ses photos y vont sous leurs refs, sans toucher à sa branche.

## Les ressources d'un projet (#1467)

Un projet a des **ressources** : ce sur quoi travaillent ses agents à côté de son dossier. Elles sont dans
`omac.db` (`project_resources`, migration `078.sql`), écrites par `packages/base/core/projectResources.ts` seul,
et rattachées à la racine du projet : elles le suivent quand il change de nom ou de dossier et partent avec lui.

| Type | Référence | Ce que le brief en dit |
| --- | --- | --- |
| `repo` | le chemin d'un checkout git | chacun tourne : la brique `code` y lance issues, PR, worktrees et boucle (#1526) ; celui de la racine, sinon le premier, est le **dépôt principal** (« Plusieurs dépôts dans un projet ») |
| `asana` | le gid du projet Asana | à lire avec les outils MCP d'Asana (la synchro et le tableau : brique `plan`, étape 5) |
| `client` | le nom du client | ses connecteurs MCP `google_<client>_read` (GA4, Search Console, Ads) et `hubspot_<client>_read`, `<client>` en minuscules, `_` pour ce qui n'est ni lettre ni chiffre |
| `files` | le chemin d'un dossier | le dossier à lire et écrire |
| `url` | une adresse http(s) | l'adresse |
| `gmail` | le nom du label Gmail des fils du client (`Clients/Acme`) | le tri entrant confie au compagnon du projet les mails classés sous ce label, quel que soit l'expéditeur (#1885, TRIAGE.md § 8 bis) |
| `slack` | l'id d'un canal Slack du client (`C0123ABCD`) | le tri entrant confie au compagnon du projet les fils de ce canal |

- **Le dépôt d'un projet** devient sa ressource `repo` : par la migration pour un projet déjà déclaré, à la
  déclaration (`saveProject`, `setProject`, `importProjects` → `addMainRepo`) pour un dossier qui a un `.git`.
  Un projet trouvé sous `OMAC_PROJECTS_DIR` et non déclaré n'a pas de ressource ; il faut le déclarer d'abord. Un
  dossier `~/Projets/<slug>` déclaré prend les dépôts de son `dev/` (`addMainRepo`, `devRepos`), chacun nommé par son
  rôle (`dev/<rôle>`).
- **Le projet d'un dépôt** (#1522) : `projectOf` (`projectResources.ts`) et `project_of` (`packages/base/lib/project.sh`)
  rendent le projet dont une ressource `repo` est ce checkout (lui-même d'abord s'il est son propre projet), sinon le
  checkout lui-même. Ce qu'une tâche écrit dans une table générique va sous ce projet : `task_events`, boîte,
  artefacts, propositions, leçons, choix, faits pour le compagnon, mémoire des agents. La brique `code`
  garde le chemin du dépôt (`repos`, `prs`, `issues`, `checks`, boucle, clé `root#n`).
- **Réglages › Projets**, onglet Projet (#1484) : une carte par type (Dépôts, le principal puis les autres ;
  Asana ; Client ; Messages du client ; Dossiers et liens), chacune avec son sélecteur plutôt qu'une référence
  tapée (verbes `project-resource-add`, `project-resource-remove` et `project-pickers` de `/api/settings`) :
  - **Asana** : une recherche en direct, au fil de la frappe, dans les espaces de travail du compte Asana connecté
    dans omac (Réglages › Comptes, celui du projet d'abord, sinon le commun ; `typeahead` d'Asana, verbe
    `project-asana-search`, #1915), les projets d'OMAP ajoutés avec leur client quand sa base est là ; sans compte,
    OMAP seul, sinon « aucun compte Asana connecté » avec le lien vers les comptes ; le gid tapé reste possible.
  - **Client** : les clients de l'agence et ceux que les autres projets ont déjà ; un client se tape toujours.
  - **Messages du client** : les labels du compte Gmail connecté (lecture seule, verbe `project-gmail-labels`), ceux
    nommés comme le projet ou son client en tête (« proposé ») ; une lecture refusée ou aucun compte le disent, et le
    label se tape à la main ; un canal Slack se tape par son id.
  `packages/conversation/core/projectLookups.ts` fait ces lectures ; le compagnon rattache une ressource par son
  outil `project_resource`, la même source que l'écran, jamais en éditant un fichier. En ligne de commande :
  `omac project resource list LABEL | add LABEL KIND REF [NOM [DÉPÔT]] | remove LABEL ID | set LABEL ID CLÉ [VALEUR]`.
- **Plusieurs dépôts dans un projet** (#1526) : chaque ressource `repo` tourne comme un dépôt à la racine.
  - **Le dépôt principal** est celui de la racine du projet, sinon le premier (position 0) : wp-motor, dossier de
    projet, a `dev/framework` pour principal et `dev/landing` pour autre dépôt. Son **rôle** est le nom de son dossier
    en slug (`roleOf`, `framework`, `landing`), suffixé `-2` s'il se répète.
  - **La projection** `project-settings.tsv` ajoute une ligne `@repo<TAB>racine<TAB>checkout<TAB>rôle<TAB>suffixe` par
    dépôt (`projectionText`), que le bash lit (`project_repos`, `project_repo_line`, `project_repo_role`) ; elle est
    réécrite à chaque écriture d'une ressource (CLI, verbes `project-resource-*`, `project.yml` relu).
  - **`project_paths`** liste chaque autre dépôt (genre `repo`, entre les déclarés et les trouvés) : synchro GitHub
    (`github_targets`), backlog, revues, tâches, worktrees et boucle le prennent comme tout checkout ; `projects.tsv` le
    note `repo`, sous le nom du dossier du projet, avec son rôle. Le compagnon reste celui de la racine du projet :
    aucun dans un dépôt (`PROJECT_ORCHESTRATOR=0`, `orchestrator_ensure` et `orchestrator_status` le sautent).
  - **`project_id`** : celui du projet pour le dépôt principal, `<id du projet>-<rôle>` pour un autre (`repoIdSuffix`) ;
    ses worktrees restent sous `~/.omac/worktrees/<id>/`, hors du dossier de projet. Un projet nommé comme un dépôt
    d'un autre ne prend pas de suffixe de hachage pour autant (#619 ne compte que les déclarés et les trouvés).
  - **`project_load`** d'un dépôt qui n'est pas lui-même un projet déclaré : le libellé et les réglages du projet,
    puis ceux du dépôt (`project_resources.settings`, migration 085, posés par `omac project resource set` ou la clé
    `settings` de sa ressource dans `project.yml` ; jamais sur le dépôt de la racine, dont les réglages sont ceux du
    projet) ; `PROJECT_OF`, la racine du projet ; `PROJECT_REPO_ROLE`, son rôle quand le projet a plusieurs dépôts ;
    `PROJECT_AGENT_LABEL` (`proj-landing`), qui nomme ses agents et sa liste Next (`next-<label>`) pour que deux dépôts
    ne les partagent pas.
  - **L'héritage des réglages** (#1544) : un dépôt d'un dossier de projet, déclaré ou non comme projet à lui (le
    premier projet déclaré, autre que lui, qui l'a pour ressource `repo`), lit chaque clé `PROJECT_*`/`OMAC_*` du
    dossier qu'il ne pose pas lui-même ; les siennes priment (déclarées, puis celles de sa ressource). Une fonction
    par côté : `effectiveSettings` (`projectSettings.ts`, lu par `projectSetting` et `projectConnectors`) et
    `project_settings_of` (bash, lu par `project_setting` et `project_settings_apply`). `PROJECT_METIER_CONNECTORS`
    hérite métier par métier : l'entrée du dossier pour chaque métier que le dépôt ne nomme pas, sans fusion des
    listes `add`/`remove`. Les écritures et Réglages › Projets restent sur les réglages propres du projet nommé
    (`declaredSetting`).
  - **Le tableau et le backlog** regroupent les issues de tous les dépôts sous le libellé du projet ; la colonne `role`
    du backlog (`project_repo_role`, `-` pour un projet d'un seul dépôt) met une puce du rôle en tête de chaque carte
    (`issueChips`). Les listes de lancement ne montrent pas un dépôt comme un projet à lui (`knownProjects`).
  - **Sans issue**, un rôle choisit le dépôt (`repoCheckout`) : `repo` de `POST /api/issue/create` (par défaut le
    dépôt principal, où l'issue est créée), et `omac free --repo RÔLE` (par
    défaut la racine du projet, le dossier pour un dossier de projet). Un changement sur deux dépôts fait deux tâches
    et deux PR ; pas de worktree sur plusieurs dépôts.
- **L'en-tête de la page** : la planète du projet, son nom modifiable sur place (son libellé), « dépôt principal »
  et son dossier (« dossier » sans dépôt), ses routines et l'état de son compagnon. Sous les ressources : Agents
  (le métier du compagnon, `PROJECT_BOT_METIER`, et son modèle, `OMAC_ORCHESTRATOR_MODEL` du projet, écrits par le
  verbe `project-setting`), Tâches de code avec un dépôt principal (machine, branche de base, mode de démarrage,
  QA), et Avancé replié (dossier, compte Claude, connecteurs, compte GitHub).
- **La liste des projets** (Réglages › Projets, la page `/project`, #1663) : un projet par ligne, jamais un dépôt.
  `projectGroups` (`packages/code/web/src/projectGroups.ts`) range sous un projet chaque ligne dont le dossier est dans
  le sien (`<projet>/dev/<rôle>`, même déclarée comme projet à elle) ou qu'il nomme comme ressource `repo` ; ses dépôts
  sont repliés sous sa ligne, leur nombre en badge, chacun avec le logo GitHub et son `owner/repo` (le remote `origin`,
  colonne `remote` de `project_conf_repo`, sans identifiants), son rôle et son dossier. Un dépôt qu'aucun projet ne
  range (`~/Dev/omac`) reste une ligne, marquée « dépôt ».
- **L'onglet Dépôts** de l'accueil du projet (#1663, #1757) : rôle, `owner/repo`, chemin, dépôt principal ; « Ses réglages »
  ouvre la page d'un dépôt déclaré à part. « Ajouter un dépôt » clone un dépôt GitHub (URL ou `owner/repo`, ou un des
  dépôts du compte `gh` choisi), en crée un sur GitHub puis le clone, ou nomme un dossier déjà là ; le rôle est le nom
  du dépôt jusqu'à ce qu'on le change. Le clonage est `omac project repo add|create` (`project_repo_add`,
  `packages/code/lib/projectconf.sh`) : dans `dev/<rôle>`, refusé quand ce dossier existe ou que le compte ne lit pas le
  dépôt, puis ressource `repo` du projet (déclaré au passage s'il n'était que trouvé), d'où ses issues dans le Backlog
  et Lancer. Tant qu'un projet n'a aucun dépôt, « La suite » propose d'en ajouter un, ses connecteurs et son compagnon
  (là, ou pas démarré avec « Le démarrer » : `omac orchestrator --fresh`).
- **Les actions longues sont des jobs** (#1663) : un nouveau projet, un clonage, une création sur GitHub, le démarrage
  du compagnon passent par `POST /api/settings/job` (`settingCommand`, `packages/base/core/actions.ts` ;
  `settingJobs.ts`) : dans la barre des jobs, leur résultat dit (« Projet Initech créé dans ~/Projets/initech »),
  leur échec sous le bouton. Un nouveau projet ouvre ensuite sa page.
- **Chaque action dit sur place ce qu'elle a fait** (#1663) : `useSaving` et `SaveMark`
  (`packages/cockpit/web/src/SaveMark.tsx`) font passer le contrôle par en cours, enregistré (une coche quelques
  secondes) ou l'erreur en clair, qui reste ; un champ modifié pas encore enregistré le dit. `projectFeedback.test.ts`
  liste les écritures de ces pages qui ne passent ni par là ni par un job.
- **« Enregistré » sur la valeur relue** (#1690) : `savingValue` (`SaveMark.tsx`, sur `confirmedWrite.ts`) écrit,
  relit la valeur côté serveur (`loadSettings` attend une lecture commencée après l'écriture, `freshLoad.ts`) et ne
  dit enregistré que si elle est celle choisie ; sinon « Pas enregistré : … » et le champ reprend la valeur réelle.
  Deux choix rapides d'un même champ ne se croisent pas : le dernier gagne. Le select du métier dit ce que le métier
  apporte (routines, préférences de tri : `brings` de `metiersOf`). Les listes lues ailleurs (connecteurs claude.ai,
  comptes, compétences) ont un bouton Rafraîchir avec l'heure de la dernière lecture (`RefreshList.tsx`).

### La migration : les suggestions (#1484)

Un projet reste son dossier (le checkout de son dépôt principal, tous ses réglages gardés) ; omac propose de quoi
le compléter, projet par projet, dans un bandeau en tête de l'onglet Projet (un « suggestions » citron le signale
dans la liste des projets). `packages/base/core/projectSuggestions.ts` les calcule (`suggestions`, pure) :

- **le projet Asana** : celui qu'OMAP lie à ce dossier (`omac_projects` de `~/.local/state/omap/omap.db`), sinon
  ceux qu'il lie au client (`project_clients`), sinon un projet Asana nommé comme le projet ;
- **le client** : celui du projet Asana dans OMAP, ou un client de l'agence nommé comme le projet (`mobile-v2` →
  `mobile`) ; un client de l'agence est le `<client>` d'un outil `…__google_<client>_read` ou
  `…__hubspot_<client>_read` que listent les transcripts récents des dossiers Claude (`~/.claude*/projects`),
  gardés dans `STATE/agency-clients.txt` , sinon celui que dit le projet Asana choisi
  (sans OMAP, #1915) : un client de l'agence qu'il nomme, sinon le début de son nom avant un tiret (« Acme – Site » →
  `acme`) ;
- **un nom affiché** lisible, celui du client (« Acme Mobile » plutôt que « mobile-v2 »).

La base d'OMAP est lue en lecture seule, et seulement si elle est là : absente, aucune suggestion par elle et
aucune erreur. Ajouter écrit la ressource (`projectResources.ts`) ou le nom (`project-save`) ; Tout ajouter les
prend toutes ; Ignorer garde leurs clés dans `PROJECT_SUGGESTIONS_IGNORED` du projet, et une suggestion nouvelle
apparaît encore. Rien ne bouge sur le disque : ni la racine, ni `omac.db` d'un autre projet, ni les réglages du dépôt.
- **Le brief des agents** : `project_resources_block ROOT` (`packages/base/lib/project.sh`) rend le prompt
  `project-resources` avec les lignes de `projectResources.ts brief ROOT`. Le compagnon a aussi, en tête, ses
  accès (#1915, prompt `agent-accesses`, lignes de `packages/conversation/core/accesses.ts`) : les comptes connectés
  dans omac pour le projet et ce que `propose` y fait, et le rappel que les connecteurs claude.ai arrivent en outils
  différés, à charger avant de conclure qu'un accès manque. Le compagnon l'a dans son brief
  (`orchestrator_brief`), une session (tâche, libre, métier) dans son prompt
  système, avec le chat concis s'il est actif, en un seul `--append-system-prompt` (`project_claude_concise`), une
  routine à la fin de son prompt. Rien n'est ajouté pour un projet dont le dépôt principal est la seule ressource
  (sqlite3 le voit sans lancer node), ni pour une ressource introuvable sur la machine (montrée « introuvable »).
- **Les connecteurs d'un métier restent** : ils disent quels connecteurs claude.ai un agent *reçoit* (sa
  configuration MCP, Réglages › Métiers), la ressource `client` dit lequel *utiliser* ; l'un ne remplace pas l'autre.

## Les réglages d'un projet (#1380)

- Un projet déclaré est un nom, le vrai chemin de son checkout principal et ses réglages `{PROJECT_X ou
  OMAC_X: valeur}`, dans `omac.db` (table `project_settings`). Seul `packages/base/core/projectSettings.ts` les écrit (la
  vue Projets par `omac dashboard --project-save|--project-remove`, `omac project set|unset`, un worker pour
  ses clés de machine) et les projette après chaque écriture dans `project-settings.tsv` du dossier d'état :
  une ligne `racine<TAB>nom` par projet, puis `racine<TAB>nom<TAB>CLÉ<TAB>valeur` par réglage, la valeur
  échappée (`\\ \t \n \r`). Le bash ne lit que ce fichier : `project_declared` (relu quand il change),
  `project_setting RACINE CLÉ`, `project_settings_apply` dans `project_load`. Aucun fichier n'est sourcé.
- `omac project show [NOM]` les liste (valeurs comme bash les lirait) ; un dossier NOM trouvé sous le dossier des
  projets ou de dev mais non déclaré s'affiche sans réglage, avec la commande qui le déclare (`omac project add`, #1400) ; `omac project set NOM CLÉ VALEUR` et
  `omac project unset NOM CLÉ` changent ceux que la vue ne montre pas. Une clé `OMAC_*` vaut pour ce projet
  seul : elle passe devant `config.sh` quand le projet est chargé.
- Ordre dans `project_load` : `.omac` du dépôt, puis `.omac.yml`, puis les réglages du projet, qui gagnent.
- La vue Projets (`packages/base/core/projects.ts`) liste les projets déclarés, puis ceux trouvés (#1527,
  `foundProjects`, `project_paths`) : chaque dossier sous `OMAC_PROJECTS_DIR` (`~/Projets`), avec ses dépôts de
  `dev/*` et leurs rôles (colonne `resources`), et chaque dépôt git sous lui ou sous `OMAC_DEV_DIR` (`~/Dev`, lu le
  temps de la transition ; quand les deux réglages nomment le même dossier, seuls ses dépôts git sont des projets).
  *New project* déclare un projet-dossier par son nom et son slug : sans dossier donné, `~/Projets/<slug>`, créé avec
  son `dev/`. Le compagnon d'un projet-dossier tourne à sa racine, d'où il voit `files/`, ses règles et `dev/*`.
  *Clone* et *Create on GitHub* clonent dans `OMAC_DEV_DIR`. Ce que ce que seuls git et le dépôt disent (`.omac`, `git config omac.base`, la base de
  repli, le fichier compose, les scripts `dev:<env>`) vient de `omac dashboard --project-repo CHEMIN…`, gardé
  dans `project_repos` et relu quand le dossier, `.omac`, `package.json` ou `.git/config` du projet change.
  Elle lit aussi, en lecture seule, les fichiers Markdown du checkout principal (`docs/` et le reste, suivis
  ou non ignorés).
- Un ancien `projects/<nom>.sh` est importé une fois par `project_settings_migrate` (à `omac update`, au
  démarrage de `omac serve`, `watch` et `worker`) sans écraser un nom ou un dossier déjà déclaré ; le
  dossier devient `projects.migrated-AAAA-MM-JJ/`, et un fichier qui avait d'autres lignes est signalé dans
  la sortie et la boîte de réception.

| Réglage | Ce qu'il fait (vide : le défaut) |
| --- | --- |
| `PROJECT_DEV` | La commande du front (par défaut le script `dev`, avec le gestionnaire du lockfile : `npm run dev`, `yarn run dev`, `bun run dev`, sinon `pnpm run dev`) ; chaque script `dev:<env>` du `package.json` devient un env |
| `PROJECT_URL_PATH` | Le chemin où le navigateur arrive (`/admin`) |
| `PROJECT_DOCKER` | `1` / `0` ; vide : automatique quand le dépôt a un fichier compose |
| `PROJECT_CHECKS` | Ce que la boucle lance après un merge, une commande par ligne (sinon `.omac-checks`) |
| `PROJECT_CI` | `off` : pas de CI, la boucle et le merge ne regardent pas les checks (`OMAC_CI`) |
| `PROJECT_ORCHESTRATOR` | `1` / `0` ; vide : comme `OMAC_ORCHESTRATOR` |
| `PROJECT_CONCISE_CHAT` | `on` / `off` : réponses courtes des agents (`OMAC_CONCISE_CHAT`) |
| `PROJECT_GH_USER` | Le compte GitHub de `gh` pour ce projet |
| `PROJECT_CLAUDE_CONFIG_DIR` | Le dossier du compte Claude de ses agents |
| `PROJECT_BOT_METIER` | Le métier du compagnon, qui en fait le bot du projet (« Bots » dans `docs/ARCHITECTURE.md`) |
| `PROJECT_AGENT_POOL` | Son propre pool d'abonnements, un `agent:dossier` par ligne (`OMAC_AGENT_POOL`) |
| `PROJECT_PR_QA`, `PROJECT_PR_QA_TEXT` | La procédure de QA demandée dans la PR, et son texte |
| `PROJECT_QA`, `PROJECT_QA_CONTRACT` | La QA de la boucle avant livraison ; le contrat d'acceptation |
| `PROJECT_START_ENV`, `PROJECT_START_MODE` | L'env et le mode d'une tâche dont le Start n'en nomme pas |
| `PROJECT_TEST`, `PROJECT_WORKTREE_SETUP`, `PROJECT_PRECHECK` | La commande de test, celle qui prépare un worktree, les contrôles rapides avant le push |
| `PROJECT_WORKER` | La machine où ses tâches démarrent quand leur Start n'en nomme pas |
| `PROJECT_WORKSPACE` | Son workspace (vide : Travail), dont il prend le compte Claude, le compte GitHub et la machine quand il n'a pas les siens ([WORKSPACES.md](WORKSPACES.md)) |

## Le `project.yml` d'un dossier de projet (#1523)

- Dans un dossier de projet sans dépôt à sa racine (`project_has_repo` faux : Agence, `~/Projets/<slug>`),
  `ROOT/project.yml` fait foi pour les réglages `PROJECT_*`/`OMAC_*` (dont `PROJECT_METIER_CONNECTORS`, écrit en
  YAML, et `PROJECT_BOT_METIER`), pour les ressources et pour le nom affiché (`name:`, #1547 ; le dossier garde son
  slug). Un projet dont la racine est un dépôt garde tout dans `omac.db`, nom compris, sans fichier écrit dans son
  dépôt.

  ```yaml
  name: La Boutique Éphémère
  settings:
    PROJECT_BOT_METIER: seo
    PROJECT_METIER_CONNECTORS: {seo: {add: [asana]}}
  resources:
    - {kind: repo, ref: /home/me/Dev/site-web}
    - {kind: asana, ref: "1203", label: Site, repo: /home/me/Dev/site-web}  # repo : la ressource d'un seul dépôt
  ```
- `packages/base/core/projectFile.ts` le lit et l'écrit pour les écrivains uniques (`projectSettings.ts`,
  `projectResources.ts`) : une écriture relit d'abord le fichier (une édition à la main n'est jamais perdue),
  change la base, réécrit le fichier (temporaire puis `rename`, bibliothèque `yaml` en mode Document : les
  commentaires restent) avant de valider la transaction. Un projet déclaré dans un dossier qui a déjà un
  `project.yml` prend ses valeurs, son nom compris ; un fichier absent est écrit depuis la base.
- `name:` relu met à jour `project_settings.label`. La base garde l'unicité : un nom qu'a déjà un autre projet rend
  le fichier invalide (l'ancien nom reste, et une écriture du cockpit le met de côté dans `project.yml.invalid`).
  Renommer depuis le cockpit (page du projet, Réglages › Projets) ou `omac project` écrit `name:` (commit « Rename
  X to Y » du git du dossier). Un fichier sans `name:` garde le nom de la base, qui y est écrit au premier passage.
- La base sert d'index : la passe `projects` du scheduler (au démarrage puis chaque minute, enregistrée par
  `packages/code/core/register.ts`) relit chaque fichier dont l'empreinte a changé (`project_files(root, path, sha,
  error)`, migration 083) et réécrit `project-settings.tsv`. Un fichier invalide garde ses dernières valeurs
  valides et le dit une fois dans la boîte ; une écriture du cockpit le remplace en gardant l'invalide à côté
  (`project.yml.invalid`).
- Une ressource peut appartenir à un seul dépôt du projet (`project_resources.repo`, un dépôt ressource du projet) :
  dite aux agents « for the repo `site-web` only », badge « pour site-web » dans la carte,
  `omac project resource add LABEL KIND REF [NOM [DÉPÔT]]`.

## Ce que garde encore un dossier de projet (#1524)

Toujours seulement dans un dossier de projet sans dépôt à sa racine ; un projet dont la racine est un dépôt garde
tout dans `omac.db` et `STATE`, comme avant, jusqu'à son `omac project move`.

- `routines/<nom>.md` : une routine par fichier, son nom celui du fichier ; un en-tête (`cron`, `agent`, `model`,
  `active`, `prompt_file`, `handler`, `script` : la commande lancée avant l'agent, sa sortie seule donnée à l'agent,
  #1721) entre deux `---`, le prompt dans le corps. Le fichier fait foi : le battement des routines
  (chaque minute, `syncAllRoutineFiles`) relit un fichier dont l'empreinte a changé (`routine_files`, migration 084),
  un fichier nouveau est une routine nouvelle, un fichier supprimé met sa routine en pause sans l'effacer (ses
  exécutions restent). Les exécutions et `next_at` restent en base. Le cockpit, l'outil MCP et `seedRoutines`
  écrivent le fichier ; une routine de la base sans fichier en reçoit un.
- `lessons.md` : les leçons acceptées, une ligne `- …` chacune. Une ligne ajoutée à la main est une leçon active,
  une ligne retirée l'archive ; les proposées, refusées et les compteurs restent en base, liés à la ligne par son
  texte (`packages/conversation/core/lessons.ts`, relu avant chaque brief et chaque décision).
- `notes.md` : le carnet du compagnon (`orchestrator_notes_file`), l'ancien `STATE/orchestrator-notes-*.md` déplacé
  une fois.
- `AGENTS.md` : ajouté au brief de tout agent du projet (compagnon, routines, spécialistes, tâches de ses dépôts)
  après ses ressources (`project_resources_block`, prompt `project-agents`, 20 000 octets au plus) : les worktrees
  sont hors du dossier, c'est le brief qui porte ses règles.
- `memory/` : la mémoire automatique des agents Claude du projet, de tous ses dépôts (`project_memory_dir` passe par
  `project_of`) ; l'ancienne mémoire de `STATE/memory/<slug>` y est fusionnée une fois, la marque reste dans `STATE`.

## La page d'accueil d'un projet (#1691)

La page d'accueil du projet (`ProjectHome.tsx`) prend toute la page, son panneau à côté sur grand écran
(`/agents?item=home:<libellé>`, #1696 ; `/project/<libellé>` y mène). Ses réglages sont dans son onglet Réglages (#1752,
#1757) : ses sections (Projet, Environnement, Workflow, QA, Fusionnées, Partage, Leçons ; Projet et Leçons pour un
dossier sans dépôt ; les docs se lisent dans l'explorateur de fichiers) dans la ligne d'outils de l'onglet, une à la
fois, la section ouverte dans l'adresse (`&tab=<section>`) ; l'ancienne adresse `/project/<libellé>?tab=…` mène à cette
section, et `&tab=decisions|checklist|artifacts|files|repos|routines` ouvre la page de ce nom ; `&thread=ID` ouvre un fil du compagnon (l'id de
son premier message), `&thread=new` en écrit un (#2010). Un clic sur un projet dans la vue Agents ou le lien « Page du projet » du Contexte d'un
compagnon y mène. C'est le seul endroit du compagnon (#1736) : tout ce qui ouvre sa tâche (sa ligne dans la vue Agents,
« Travailler dessus » d'À traiter, une notification, une adresse `?task=`) arrive ici (`companionHome`, `Detail.tsx`).

Sur grand écran, **son panneau** (#2010, `ProjectPanel.tsx`, `docs/mockups/cockpit-iso.html`) porte la navigation : son
nom, qui ouvre le sélecteur de projet (`ProjectPicker.tsx`, #2011), et son épingle ; « Nouvelle tâche » (l'écran « Lancer un agent », ce projet choisi) ; Décisions et son compte ; Fils
(« Nouveau fil », le + à côté du titre, ou la touche N, s'il a un compagnon), chacun avec ses tâches ; Hors fil ; Projet (À faire pour un projet sans dépôt ou qui a des lignes, Artefacts, Fichiers, Dépôts, Routines, Réglages, leurs
comptes). Il reste là quand on ouvre une page ou une tâche du projet, la ligne ouverte allumée (`panelOf`). La barre de la
page dit où l'on est (« OMA suite / Fils ») et, au bout, l'état du compagnon et Repartir à neuf, son anneau de contexte.
Un fil ouvert n'a pas d'autre barre que celle-là (#2033, `ThreadBar.tsx`) : le switch **Conversation / Tâches N**, l'état du
fil en une pastille (tout ce qu'il fait et ses agents dans l'infobulle), « Lire à voix haute » en icône, et un menu ⋯ : ses
messages et son heure d'ouverture, Repartir à neuf avec le contexte utilisé, Clôturer le fil quand il peut l'être. Au
téléphone, la même barre garde le retour vers la liste et ☰, le switch dessous sur toute la largeur.

- **Les fils** (`ThreadTree.tsx`, `threadTree.ts`) : une ligne chacun, l'icône de message à la couleur de son état (indigo au travail, citron s'il
  t'attend, un point de plus s'il fait les deux, grise au repos), son premier message, depuis quand il a bougé. Leur ordre est le
  tien (#2073) : un nouveau fil arrive en tête, et rien d'autre que toi n'en déplace un, ni un message, ni une question, ni un
  repos ; un fil clôturé puis rouvert reprend sa place. Glisser sa ligne (souris, stylet) montre par un trait où il va ; Échap ou
  lâcher ailleurs le laisse en place. Sans souris : « Monter » et « Descendre » dans le menu ⋯ du fil ouvert, aussi au
  téléphone, dont la liste suit le même ordre. Il est gardé par le Core, donc le même partout ; s'il ne peut pas l'être, la
  ligne revient et un message le dit. Huit fils, puis « N autres fils », sans jamais cacher l'ouvert, celui que tu viens de
  déplacer, un fil au travail, qui t'attend ou qui a une tâche en cours. Un clic sur le titre du fil ouvert, dans la barre de la page, le renomme (#2034) :
  80 caractères sur une ligne, vide pour reprendre le premier message. Ce nom le remplace partout (barre, panneau, liste du
  téléphone, « Hors fil », avis d'omac) et le compagnon n'en est pas prévenu ; une réponse continue de citer la première
  ligne. L'ancienne conversation principale, sans session à part, ne se renomme pas. « Clôturer » au survol ou au focus, les fils clôturés se déplient au bout.
- **Les tâches en cours** (#2029, `tasksByThread` de `threadTree.ts`) : chacune une seule fois, sous le fil qui l'a lancée
  (`Exchange.items` de `/api/launched`), même si un autre fil la consulte ou la surveille. Les autres vont dans **Hors fil** :
  lancées du Backlog, d'une boucle ou du shell, depuis un autre projet, sessions libres (celle d'une ligne de « À faire » confiée à un agent aussi), et celles d'un fil
  clôturé à la main, que l'infobulle nomme. Tant que les fils ne sont pas lus, un squelette et pas de « Hors fil » ; sans
  compagnon ou si la lecture échoue, toutes y sont. Fusionnée ou nettoyée, une tâche quitte le panneau et reste dans son fil.
- **Confier une tâche à un fil** (#2040, `TaskDrag.tsx`, `GiveMenu.tsx`, `docs/mockups/fil-pilote.html`) : sa ligne se glisse
  (souris, stylet) sur un fil, dont toute la zone est la cible, sur le titre « Fils » (un nouveau fil à son nom, ouvert aussitôt) ou
  dans « Hors fil » pour la détacher. Ce fil devient son pilote : la tâche passe sous lui et dans son onglet Tâches, les avis
  d'omac sur elle y vont, et son compagnon dit en deux lignes où elle en est et ce qu'il surveille. L'ancien fil n'a qu'une
  ligne ; l'agent de la tâche n'est pas prévenu. Un message offre « Voir » et « Annuler ». Échap ou lâcher ailleurs annule.
  Sans souris : le ⋯ de la ligne, « Confier à un fil… », aussi au téléphone (onglet Projet) et dans les actions de la page de
  la tâche. Rien de tout cela quand les fils ne sont pas à part (`one`).
- **Au centre**, le fil ouvert (`ThreadPanel`, sa propre zone de saisie) ; sans fil dans l'adresse, le dernier
  affiché ici, sinon le plus récent. Il ne change que sur ton geste (#2073, `shownThread` de `threadTree.ts`) : ni un fil plus
  récent, ni sa clôture ne le remplacent, un rechargement le retrouve, et un fil pas encore lu s'attend. S'il n'existe plus
  (un don annulé, un vieux lien), la page revient au choix par défaut. L'adresse porte l'id du fil ; un ancien lien, par un
  message du fil, s'ouvre encore. « Nouveau fil » montre la zone du compagnon : ton message y reste, avec son état, puis
  son fil, celui que le Core nomme en réponse à l'envoi, s'ouvre dès qu'il est lu (`openedThread`). Passer par une page, une tâche ou un autre projet garde le
  brouillon et la position de lecture ; l'accueil reste monté, hors de vue, et ses lectures périodiques attendent.
- **Ses tâches** (#2033, `ThreadTasks.tsx`) : le switch montre, à la place de la conversation, une carte par tâche que ce
  fil a lancée (`threadTasks` de `threadTree.ts`, sur `Exchange.items`) : celles qui t'attendent et les échecs, le travail
  en cours, puis les PR prêtes ; N est leur nombre. Une question, un plan, une permission ou une PR dont le compagnon a
  proposé la fusion est une ligne de décision, qui s'ouvre en grand (`DecisionList.tsx`, #2083) ; une PR prête sans sa carte
  montre « Voir la PR ». C'est la même décision qu'À traiter et la colonne de droite : prise à un endroit, elle
  quitte les autres. Au travail : l'étape, la commande, Lui écrire et Arrêter. « Terminées » est replié en bas. Sans tâche, pas
  de switch. Un fil s'ouvre sur sa conversation et le choix tient tant qu'il reste ouvert ; un message envoyé y ramène. La
  conversation reste montée dessous (`ThreadAside`) : le champ, son brouillon et la position de lecture ne bougent pas.
- **À droite**, une colonne de 300 à 440 px selon la place, sans les tâches (elles sont dans le panneau). Sous 900 px de
  page (une fenêtre de moins de 1236 px, panneau ouvert), elle s'efface : la page **Décisions** la montre entière.

Il n'y a plus de chat plein écran du compagnon ; ses cartes de décision restent hors du chat (`decisionsAside`). Les parties
de la colonne, l'une sous l'autre, dans cet ordre :

- **Décisions** : ce qui attend une décision dans le projet et ses dépôts, hors du chat, une ligne chacune (#2083,
  `DecisionList.tsx`, `deckCard.ts`, `cardWords.ts`) : son titre et depuis quand elle attend, ce qu'elle est (« PR prête #214 »,
  « À toi d’agir », « Question #45 ») et l'avis en quelques mots, son geste principal en bouton, deux autres en icônes
  (Renvoyer, Modifier, Plus tard jusqu'à demain matin, le fil de l'agent, le lien de son appli). Les points des tâches (plan,
  question, permission, compte rendu) en tête. Un clic, ou « Afficher en grand », ouvre la carte entière (`DecisionLarge.tsx`) :
  avis, changements, risque, relecture, tests, captures, étapes, choix de la question, texte à renvoyer, avec la décision
  d'avant et celle d'après. « Répondre » sur une question ouvre cette vue, il n'envoie rien. Ne pas fusionner (la PR reste
  ouverte) et Refuser le plan n'existent que là. Une carte répondue sort et libère sa place aussitôt ; ce qui tourne se dit à
  la place de « Tout traiter → », et elle revient avec la raison et Réessayer si l'action échoue. « Tout traiter → » ouvre
  À traiter ; « Rien à décider » quand il n'y en a aucune. Une décision remise à plus tard ou écartée dans À traiter n'y est
  pas (`offFeed`).
- **En cours** (sur téléphone ; sur grand écran, Tâches dans le panneau) : une ligne par tâche du projet et de ses dépôts, ce qui t'attend d'abord : point d'état, numéro, titre,
  son état à droite (« t'attend »), puis son chemin vers main en cinq segments (`taskFlow.ts`), son dépôt, sa durée ou sa
  PR. « Agents → » ouvre Agents, filtré sur ce projet.
- **Environnement** (#2059, `EnvironmentPart`) : pour chaque dépôt et chaque machine de ses tâches, si le site démarre
  vraiment pour un agent : « Environnement prêt » avec sa date et sa capture, ou ce qui manque et quoi faire, les pannes
  d'abord ([ENVIRONMENTS.md](ENVIRONMENTS.md) § 10). Relancer un essai est dans les réglages.
- **Alertes en cours** : les watches actifs du projet et de ses dépôts (`homeWatches`, `homeAlerts.ts`), les rappels
  datés d'abord (#1740) : deux lignes chacun, quand (« Rappel · demain 17:00 », « Quand #1740 est prête ») et dans
  combien de temps, puis quoi, sans ses parenthèses ; un clic montre le texte entier et qui l'a posé, × au survol le
  retire. « Toutes → » ouvre Réglages › Veilles.
- **Sorti récemment**, les quatre plus récents : les tâches fusionnées, les passages des routines (en
  rouge, en échec et pourquoi), les commits du dossier, les décisions prises. « Journal → » ouvre le journal.
- **Artefacts** (#1728) : les trois derniers du projet et de ses dépôts en vignettes (nom, version, auteur) ; un clic
  ouvre la page **Artefacts** sur lui, « Tous → » la page entière (filtre par nom et par type, le visualiseur
  `ArtifactsTab`). « Copier dans le dossier » écrit la version affichée dans `artefacts/NOM` du dossier
  (`POST /api/project/files/copy-artifact`, `copyIntoProject`, les gardes de l'explorateur, demande avant de remplacer) :
  une copie voulue, l'artefact reste dans omac.db.

Sous 900 px de fenêtre (un téléphone), l'accueil devient **Chat** : la liste des fils (`ThreadInbox`) en pleine hauteur, sa
zone de saisie en bas, qui suit le clavier (`viewport.ts`) ; les pages sont derrière ☰, dont **Projet**, la colonne qui défile, avec un badge qui
compte les décisions du projet qui t'attendent (`homeDecisions`). Le chat reste monté sous l'onglet Projet : en y
revenant, il est où on l'a laissé, sans rechargement.

Les autres pages (#1757, `ProjectTabs.tsx`, la maquette) n'ont pas de carte autour : leur nom est dans la barre, avec
l'action de la page à droite (Nouvelle routine, Ajouter un dépôt, Téléverser) ; une seule ligne d'outils reste en haut, puis
une ligne par élément à même le fond, des filets entre elles, leurs actions au bout, un seul état vide. L'adresse seule dit laquelle est ouverte (`homeTab.ts`, #2024) : ouvrir un fil, une tâche ou une
décision la ferme, le retour du navigateur la ramène. L'état local ne garde que l'onglet **Projet** du téléphone.

- **À faire** (#2108, `Checklist.tsx`) : ce que tu as à faire dans le projet, une ligne chacune, qui se
  confie au compagnon ou à un agent ([COCKPIT.md](COCKPIT.md#compagnon)). Toujours là sans dépôt ; avec un dépôt, dès qu'il y a une ligne
  (écrite depuis « Mes tâches » ou par le compagnon) ou une tâche d'Asana confiée en cours.
- **Artefacts** : les types avec leur compte (Tous, Pages, Documents…) et la recherche, puis les vignettes (le dessin du type ; version,
  auteur, âge) ; un clic ouvre le visualiseur `ArtifactsTab` en place, « Artefacts / son nom » ramène à la grille. Ce nom suit
  l'artefact choisi dans le visualiseur. Une maquette à une variante remplit la hauteur sous son en-tête ; à plusieurs,
  chacune a à peu près la hauteur visible et la page défile de l'une à l'autre (#2024).
- **Fichiers** : le fil d'Ariane et le filtre ; une ligne par entrée (chevron, type, nom,
  dernière modification, taille ou nombre de fichiers d'un dossier déjà lu), ⋯.
- **Dépôts** : une ligne par dépôt (nom et « principal », dossier, branche, tâches et PR) ; `.env` et Environnement
  s'ouvrent sous la ligne, ⋯ son URL de dev, ses workflows, ses réglages, le retirer ; « Ajouter un dépôt » ouvre
  le formulaire sous les outils. Les dépôts ne sont plus dans Réglages, qui n'en garde qu'une ligne « Gérer → ».
- **Routines** : une ligne par routine du projet et de ses dépôts : interrupteur, cadence (« tous les jours 07:00 »),
  prochaine exécution, point de la dernière (« ce matin », « échec lun. »), `routineMark` de `routines.ts`, sous le nom de leur colonne.
  ▶ la lance tout de suite : le point passe à « en cours » dès le clic, puis « à l'instant » quand elle a fini (la liste
  se relit toutes les 2 s tant qu'une tourne). Un clic sur la ligne l'ouvre comme une FAQ, la tête en place : sa
  description, Lancer maintenant, Dernière exécution (ouvre son résultat), Modifier (le formulaire dans la ligne).
- **Réglages** : des lignes libellé · valeur · action, les valeurs alignées ; un choix se lit comme sa valeur et un chevron.

L'explorateur de fichiers (`ProjectFiles.tsx`, routes `/api/project/files…` de `packages/code/core/routes.ts`, garde dans
`packages/code/core/projectFiles.ts`) part de la racine du dossier et lit un dossier à la fois, quand on l'ouvre
(`GET /api/project/files?dir=…`, `listFolder`, #1696 : ses enfants directs, dossiers d'abord, les 3 000 premiers avec leur
nombre total, dit dans la liste) ; un fil d'Ariane et « Remonter » mènent au dossier courant, mis en évidence, un clic sur
un dossier ouvert le replie, un filtre cherche par nom dans ce qui est chargé. Les fichiers en point (`.git`, `.omac`,
`.env*`) ne sont ni listés ni lus, les dossiers lourds (`node_modules`, `vendor`, `dist`, `build`, `target`…) ne sont pas listés, les dépôts sous `dev/` se lisent mais ne s'écrivent pas, et un chemin
qui sort du dossier (`..`, absolu, lien symbolique) est refusé. Seul un projet dossier s'écrit : créer, téléverser
(15 Mo par fichier, jamais par-dessus un fichier existant), éditer un texte (relu avant « Enregistré »), renommer,
déplacer, supprimer ; chaque écriture est un commit « Edited from the cockpit: … » du git du dossier, annulable par son
historique (primitive `folder-log` pour les derniers résultats).

## Le git d'un dossier de projet (#1525)

Toujours seulement dans un dossier de projet sans dépôt à sa racine. Ce dossier est un git, pour revenir en arrière sur
ses règles (réglages, routines, consignes, carnet, mémoire) ; il règle aussi le conflit entre une édition à la main et
une écriture du cockpit : la dernière gagne, la précédente reste dans l'historique.

- **Créé par omac** à la première écriture ou à la première passe (`folder_git_init`, `packages/base/lib/projectgit.sh`) :
  `git init`, la marque `.git/omac-folder` (`project_has_repo` et `hasRepo` restent faux : le dossier reste un projet
  sans dépôt, sans issues, PR, worktrees ni boucle ; un dossier qui a déjà son propre `.git` n'est pas touché) et un
  `.gitignore` : `.omac/` (les sous-dossiers des sessions), `dev/`, `.env*`, `memory/*.from-*`, `project.yml.invalid`
  et les fichiers temporaires des écritures atomiques. Un fichier de `files/` au-delà d'`OMAC_FOLDER_GIT_MAX_MB` (20 par
  défaut) est écrit dans `.git/info/exclude` avant chaque commit.
- **Un commit par écriture d'omac**, auteur `omac`, un message qui dit quoi (« Set PROJECT_TEST », « Add the repo … »,
  « Update the routine seo-weekly », « Companion notes: Decisions ») : chaque écrivain d'un fichier du dossier
  (`projectFile.ts`, `routines.ts`, `lessons.ts`, `memory.ts` du Core, `orchestrator_notes_set` en bash) appelle
  `folderWritten` (`packages/base/core/folderGit.ts`), qui passe par la primitive `folder-commit` (le Core ne lance
  jamais git), un dossier après l'autre. Les commits ne sont allumés que par le serveur, le serveur MCP et les
  commandes qui écrivent un dossier (`useFolderCommits`) : un test n'en fait aucun.
- **Une édition à la main** (et ce qu'un agent écrit, comme sa mémoire) est committée à la passe `projects` du
  scheduler, chaque minute, sous « Edited by hand: fichiers ».
- **Jamais de push** : omac n'ajoute aucun remote ; en mettre un reste le choix de l'utilisateur.
- **Les secrets de `memory/`** : chaque fichier de `memory/` à committer est relu d'abord par gitleaks (`gitleaks dir`)
  quand il est installé, sinon par `redact_secrets`. Un fichier où un secret est trouvé n'est pas commité et la boîte
  le dit une fois par version du fichier (crochet `OMAC_HOOKS_FOLDER_SECRET`, `inbox_folder_secret`) ; retiré, il est
  committé à la passe suivante. Les transcripts, les comptes du pool, les tokens et `STATE/secrets` ne sont jamais dans
  ce dossier, donc jamais dans ce git.

## Déplacer un projet (#1528)

La clé d'un projet, et de chacun de ses dépôts, est son chemin : environ 45 tables et tout le bash le nomment. Un
projet se déplace ou se renomme donc par un seul outil, réversible :

```
omac project move ~/Dev/shop ~/Projets/shop        # le dossier d'un projet (OLD : son chemin ou son libellé)
omac project move agence ~/Projets/agence/dev/www --repo site   # un dépôt d'un projet, par son rôle
omac project move ~/Projets/shop ~/Dev/shop        # remet tout comme avant
```

- **Refus** : un agent qui travaille dans le dossier ou dans un worktree de l'un de ses dépôts
  (`OMAC_HOOKS_PROJECT_BUSY`, `agents_working_in`) ; NEW qui existe déjà ; un dossier dans lui-même.
- **La base** : une copie de `omac.db` dans `STATE/backups/omac-move-<date>.db`, puis chaque valeur qui vaut OLD ou un
  chemin sous OLD (et chaque clé `OLD#numéro`) réécrite en une transaction : les tables génériques
  (`packages/base/core/projectMove.ts` : réglages, ressources, routines, boîte, leçons, artefacts,
  propositions, décisions, faits, choix, récaps, digests, objectifs, jobs) et les champs JSON des lignes d'état
  (tâches, boucle…) ; celles du code et des workers (`packages/code/core/repoMove.ts` : `repos`, `prs`, `issues`,
  `checks`, `ci_results`, `qa_*`, `env_validations`, `env_kept`, lots, événements, `task_leases`, `worker_orders`,
  `worker_events`). Les projections (`project-settings.tsv`, `env-validated.tsv`) sont réécrites. Un échec remet le
  dossier en place, rien n'est écrit.
- **Le journal n'est pas réécrit** : `transitions`, `task_commands`, `actions` (sa clé ne sert plus à l'idempotence,
  c'est `action_keys`, la clé que donne le client), les textes, et `companion_said`, dont chaque ligne est signée avec
  son chemin.
- **Les briques suivent** (`OMAC_HOOKS_PROJECT_MOVE OLD NEW`) : chaque dépôt déplacé (NEW et ceux de `NEW/dev/`) passe
  `git worktree repair` ; s'il a un fichier compose sans `name:` et que le nom de son dossier change,
  `COMPOSE_PROJECT_NAME=<l'ancien nom>` est ajouté à son `.env`, sans quoi ses volumes de dev deviendraient orphelins
  (au retour, la ligne qui redonne le nom par défaut est retirée). La mémoire partagée qu'omac garde dans son état est
  renommée (celle d'un dossier de projet, `memory/`, part avec lui) ; les transcripts de chaque dossier de config Claude
  (`<config>/projects/<slug>`) sont **copiés** sous le nouveau slug, jamais déplacés ni écrasés.
- **Le lien** : OLD devient un lien vers NEW pendant la transition (à retirer à la main). `move NEW OLD` sur ce lien le
  retire et remet tout comme avant.

## Le `.omac` du dépôt (#312)

Un `.omac` qu'un dépôt a déjà (laissé par l'audit de setup d'avant #1388) est lu, jamais écrit :

- des lignes `clé=valeur`, lues par `dotomac_settings` (`packages/code/lib/environment.sh`) et jamais sourcées. Clés
  connues seulement, valeurs validées : `base=<branche>`, `dev=<commande>`, `url_path=<chemin>`, `docker=0|1` ;
- ce sont des défauts : les réglages du projet et `git config omac.base` passent devant, et l'arrivée d'un projet ne
  remplit pas un réglage que le `.omac` donne déjà.

## L'arrivée d'un projet et le partage de sa config (#1388)

- Un projet cloné ou ajouté (`project_arrive`, `packages/code/lib/projectconf.sh`) : `omac env detect` seul, sans modèle ;
  ce qu'il trouve (`detectedSettings`, `packages/code/core/detect.ts` : `PROJECT_DEV`, `PROJECT_URL_PATH`,
  `PROJECT_DOCKER`, `PROJECT_WORKTREE_SETUP`, `PROJECT_TEST`, `PROJECT_PRECHECK`) va dans les réglages du projet qui n'ont
  pas de valeur, hors du dépôt (rien quand le dépôt a un `.omac.yml`). Rien n'est écrit dans le dépôt, aucun Start
  n'attend. Son compagnon démarre aussitôt (`orchestrator_arrival`), son premier message sur la note `orchestrator-arrival`.
  Un nouveau projet dont la vue Projets vient de créer le dossier (`~/Projets/<slug>`) arrive aussi (#1663).
- `omac project export [PATH]` imprime la config du projet en JSON (`exportConfig`, `packages/base/core/projectSettings.ts`,
  format `omac-project-config`, version 1, plus `base`, son `git config omac.base`), sans `PROJECT_CLAUDE_CONFIG_DIR` ni
  `PROJECT_WORKER`, propres à la machine ; `omac project import FICHIER [PATH]` l'applique (`importConfig`) : chaque
  réglage du fichier remplace celui du projet, les autres restent. Le cockpit : Projet › Share.

## Le `.omac.yml` du dépôt (#1209, docs/ENVIRONMENTS.md)

- Il décrit l'environnement du projet : process (un port chacun), services compose (`shared`, `data-copy`,
  `per-worktree`), fichiers copiés, commandes. Seul `packages/code/core/environment.ts` le lit ; le bash lit sa projection
  (`env_tsv`). Validé, il passe devant les réglages du projet, eux devant `.omac` ; un environnement **gardé par
  omac** (même schéma, sans fichier dans le dépôt) passe devant lui ([ENVIRONMENTS.md](ENVIRONMENTS.md) § 9.1).
- **Projet › Environnement › .omac.yml** (`ProjectEnvironment.tsx`, `GET /api/environment`) : sans fichier,
  le brouillon de la détection (`env-status`, `packages/code/core/detect.ts`), modifiable, et **Proposer en pull
  request** (`POST /api/environment/propose`, primitive `env-propose` : branche `omac-env` bâtie depuis la
  base, sans toucher au checkout) ou **Garder dans omac** (`POST /api/environment/keep`) ; avec un fichier, ses
  erreurs, les réglages hors du dépôt qui passent après lui une fois validé et **Valider ce fichier** (`POST /api/environment/validate`)
  ou **Garder dans omac** (son contenu copié ; le fichier peut ensuite quitter le dépôt). Un environnement gardé
  s'édite là, vérifié par le Core à l'enregistrement ; le compagnon peut le proposer par une carte `cockpit` sur
  cette route, jamais le poser seul.
- L'empreinte du fichier validé est gardée dans `omac.db` (`env_validations`, `packages/code/core/envtrust.ts`) et
  projetée dans `env-validated.tsv` : omac n'applique un `.omac.yml` (process, pile, commandes) que tant que
  son empreinte est celle-là ; modifié depuis, il montre son diff et les commandes changées, et attend. Un
  worker reçoit l'empreinte du VPS avec la tâche (`PROJECT_ENV_SHA`). L'environnement gardé par omac est dans
  `env_kept` (même module), projeté en `env-kept/SHA.yml` et en ligne `omac` de `env-validated.tsv` ; un worker
  en reçoit le texte (`PROJECT_ENV_KEPT`).

## Procédure de QA dans la PR

`PROJECT_PR_QA=1` (Projets › *Procédure de QA dans la PR*, éteint par défaut) demande à l'agent d'une tâche
une section *QA* dans la description de sa PR : l'environnement de la tâche, les URL à ouvrir (le front de
son worktree), des étapes numérotées et le résultat attendu de chacune. La consigne s'ajoute à son prompt
avec son environnement (`issue_worktree_context`, `issue_pr_qa`, `packages/code/lib/github.sh`), `{env}` et `{urls}`
remplis. Le texte par défaut est le prompt `pr-qa` (`prompts/pr-qa.md`) ; `PROJECT_PR_QA_TEXT` (une ligne)
le remplace, et « Rétablir la suggestion » l'efface. Les réglages que la page ne montre pas sont gardés à
l'enregistrement.

## Environnement et mode par défaut d'une tâche

Projets › le projet › *Workflow* règle comment démarre une tâche (issue, relecture, reprise d'une PR) quand
son démarrage ne nomme rien : le Start du cockpit les présélectionne, la boucle, l'outil MCP `start` du
compagnon et `omac` les prennent pour `-`. Un choix fait au Start l'emporte toujours.

- `PROJECT_START_ENV` (*Environnement par défaut*) : `local`, le nom d'un script `dev:<env>`
  (`project_start_env`, `packages/code/lib/project.sh`), ou `none` (*Aucun*) : le Start s'ouvre sur Aucun et une tâche
  démarrée sans env nommé garde la pile éteinte (`issue_start_choices_keep`, `packages/code/lib/github.sh`). Vide, ou un
  script qui n'existe plus : le dernier choisi.
- `PROJECT_START_MODE` (*Mode par défaut*) : `code`, `plan` ou `plan-code`, pour chaque agent qui a ce mode
  (`mode_get`, `packages/agents/lib/modes.sh`) ; il passe devant `omac modes default`. Vide, ou un agent sans ce mode : le
  défaut de l'agent.
- `PROJECT_WORKER` (*Machine par défaut*, visible avec `OMAC_WORKERS=on`) : la machine que le champ Machine
  du Start présélectionne, vide pour ce serveur ou le nom d'un worker appairé ([WORKERS.md](WORKERS.md) § 7).
- `PROJECT_TEST` (*Commande de test*) : la ou les commandes (une ligne, `&&` ou `;`) que le bouton Tester
  d'une tâche lance à la racine de son worktree, sous 540 secondes. Vide : la vue Projets propose celle que
  les fichiers du projet laissent deviner (scripts `test` ou `check` de `package.json`, `composer test`,
  `pytest`, `make test`, `cargo test`, `go test`), à confirmer ; omac ne lance jamais une commande qu'on ne
  lui a pas enregistrée.
- `PROJECT_PRECHECK` (pas dans la vue Projets : `omac project set`, ou `precheck` du `.omac.yml`) : les
  contrôles rapides qu'omac lance à la racine du worktree avant de pousser le travail d'une tâche, avec
  `OMAC_PRECHECK_BASE` (`origin/<base>`) et `OMAC_PRECHECK_MAX_SECONDS` (120) dans son environnement
  (`proof_precheck`, `packages/code/lib/proof.sh`). Un code non nul refuse la livraison (« Non livré » avec la fin de sa
  sortie) ; arrêtée par la limite, elle ne refuse rien et la livraison dit ce qui n'a pas été contrôlé. Pour
  omac lui-même : `node tests/precheck.ts`.
- `PROJECT_WORKTREE_SETUP` (*Commande d'initialisation du worktree*) : une commande shell (une ligne, `&&` ou
  `;`) lancée **une fois** à la racine de chaque worktree neuf, juste après l'installation des dépendances
  (`worktree_setup_run`, `packages/code/lib/worktree.sh`, dans le même `omac deps` d'arrière-plan : l'agent ne l'attend
  pas). Pour les fichiers que git ignore et que les hooks, les tests ou le build exigent : code généré,
  fichiers copiés du checkout principal, dont le chemin est dans `OMAC_MAIN_CHECKOUT`. Sa sortie va dans le
  journal de `omac deps`. Elle ne tourne pas à la reprise ni à un `feedback` : son issue (`ok` ou
  `failed CODE`) est gardée dans `deps/<worktree>.setup` de l'état. Un échec n'arrête pas l'agent ; il lève
  l'anomalie `worktree-setup`, poste un message important dans la boîte de réception et met `setup` KO dans
  `omac check` (supprimer ce fichier la relance). Un réglage ajouté après coup s'applique une fois aux
  worktrees existants au prochain `omac deps`. Exemple :

  ```sh
  PROJECT_WORKTREE_SETUP='pnpm --filter webapp exec tsr generate && cp "$OMAC_MAIN_CHECKOUT/apps/webapp/.env.local" apps/webapp/.env.local'
  ```
- **Les connecteurs claude.ai** viennent des métiers, communs à tous les projets (#1490, #1517). Les agents de
  tâche reçoivent ceux du métier `code` (Réglages › Métiers), plus ce que le projet ajoute, moins ce qu'il retire
  (`PROJECT_METIER_CONNECTORS`, carte « Connecteurs par métier » de la page du projet, Réglages › Projets : le
  connecteur d'un client ne va qu'aux agents de son projet), aucun par
  défaut, pour qu'un agent qui code n'ait ni l'envoi de mails ni l'écriture dans un CRM, ni des centaines de noms
  d'outils dans son contexte. Le compagnon sans métier les garde tous ; les serveurs MCP d'omac et le `.mcp.json`
  du dépôt ne changent pas. `omac usage --audit` montre le contexte de départ par rôle.
- **L'autopilote** se choisit par tâche (switch du Start, coupé par défaut) et par boucle
  (`omac loop start --autopilot`), jamais par projet (`PROJECT_AUTOPILOT` est ignoré, `omac doctor` le
  signale). Une tâche en autopilote (`startsInAutopilot`, `packages/code/core/plan.ts`) a son plan approuvé
  automatiquement et va seule au merge : sa ligne entre dans la boucle du projet (`loop_autopilot_enroll`,
  fin d'`issue_start`), `merge=auto`, revue à contexte neuf, QA si `PROJECT_QA`. **La branche cible est la
  base du projet** (`omac.base`, sinon la base du `.omac`, sinon `OMAC_BASE_BRANCH`) ; le formulaire affiche
  « Merge dans `<base>` ». Arrêts durs, jamais contournés (Needs you) : la PR ne vise pas la base actuelle
  (`need=base`) ; le diff touche un chemin de `OMAC_AUTOPILOT_HOLD` ou du `.omac-hold` du projet (un glob par
  ligne, à la racine du checkout principal ; `need=sensitive` ; `*secret*` et `*credentials*` épargnent les
  fichiers de code et `tests/`) ; la revue signale un risque (`hold`) ; la revue a renvoyé la tâche plus de
  `OMAC_AUTOPILOT_REVIEW_TRIES` fois (`need=review`) ; la PR n'a aucun check de CI dans un dépôt dont un
  workflow réagit à `pull_request` (`need=nochecks`). Une CI dont les jobs n'ont pas démarré (refus de
  facturation GitHub) ne compte pas comme rouge. La CI rouge, le conflit et le budget gardent leurs règles.
  L'autopilote merge dans la base, il ne déploie rien.

## QA avant livraison

`PROJECT_QA=1` (Projets › *QA avant livraison*, éteint par défaut) est le défaut de
`omac loop start --qa on|off` pour ce projet : une tâche de la boucle dont la relecture est passée est
testée sur l'environnement de son worktree (`omac qa run`) avant `ship`. Un verdict `back` la renvoie une
fois à son agent avec chaque critère KO et sa preuve ; un deuxième, un `unclear` ou un `ignore` la met dans
Needs you. Hors boucle, `omac qa run PATH` montre son verdict sans rien faire bouger.

Un front derrière une connexion : le compte de test du projet, un seul pour la QA et pour les agents, se saisit dans Projets › le
projet › *QA* › *Compte de test* : identifiant, mot de passe jamais réaffiché (`project-test-account`,
`packages/code/core/testAccount.ts`), les autres champs dans l'éditeur du fichier (`@qa` pour les verbes `project-env-read|write`, `qa_env_file` : `.env.qa-<slug>` du dossier
d'état, mode 600, hors du worktree) ; l'agent de la tâche n'écrit que les noms des clés dans la section QA
de la PR. Les autres dépôts du projet déclaré prennent le même compte (`test_account`). Sans ce fichier, les lignes `QA_TEST_*` du `.env.local` du worktree servent. Le run QA passe le
compte, dans un fichier 600 de l'état supprimé en fin de run, au `--secrets` du navigateur : l'agent QA tape
le nom, jamais la valeur, que le navigateur masque dans ses réponses.

L'agent Claude d'une tâche et une session libre le reçoivent aussi (#2060, `project_test_account`), à chaque démarrage et
reprise : une copie en mode 600, `.env.account-<worktree>`, au `--secrets` de leur `omac-browser`, et les noms des clés dans
leur prompt système (prompt `test-account`), avec la consigne : site local et préprod seulement. Le navigateur ne lit la
copie qu'à son lancement : un agent déjà en marche reçoit un changement à sa reprise. Elle part avec le worktree, ou à la
maintenance suivante (`test_account_sweep`) s'il a disparu sans omac. L'agent se connecte à chaque session : aucun cookie
n'est gardé. Une valeur courte (`admin`) est masquée partout où la page l'affiche.

## Contrat d'acceptation

`PROJECT_QA_CONTRACT=1` (Projets › *Contrat d'acceptation*, éteint par défaut) fait écrire à l'agent, avant
tout code, `acceptance.json` (dossier de preuve : `id`, `criterion`, `how`, `passes` à `false`) par
`omac report --status contract --criteria -`. Un QA court en lecture seule (`omac qa contract`) le confronte
à l'issue : `agree` le gèle ; un premier `amend` revient à l'agent (le QA peut ajouter des critères de
l'issue, jamais en retirer), un second part en Needs you. Gelé, le fichier est comparé à sa copie de
`omac.db` à chaque `omac report` et remis s'il a changé ; seul `omac qa verdict` passe `passes` à `true`,
d'après les `id` du verdict. Un rapport `done`/`needs_review` est refusé tant que le contrat n'est pas
agréé. Changer un contrat gelé : l'agent rapporte `blocked`, tu décides, puis `omac qa reopen PATH` le
rouvre. L'aller-retour se compte dans `omac interventions` (raison `qa-contract`).
