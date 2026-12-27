# Les briques d'omac

omac se découpe en briques réutilisables, chacune un futur paquet d'un monorepo
npm (#1398), pour qu'un autre produit (omab, des bots bâtis sur les agents, la
conversation, les routines et le cockpit) en prenne une partie sans ce qui est
propre au code. Ce fichier est la carte : chaque fichier rangé dans une brique,
les dépendances qui remontaient l'ordre et comment chacune s'est coupée. Chaque brique sort dans sa propre issue
(#1410 à #1416, dans l'ordre du § 1), qui déplace son Core, son bash et son
front, coupe les cycles de son côté et corrige cette carte ; le § 7 dit celles
qui sont sorties. Le cœur l'est (#1410) : `packages/base` ; agents aussi (#1411) :
`packages/agents` ; conversation (#1412) : `packages/conversation` ; workers (#1413) : `packages/workers` ; cockpit (#1414) : `packages/cockpit` ; et code (#1415) : `packages/code`, la dernière, avec le produit à la racine ; `examples/bot` en est la preuve (#1416, § 5). `core/`, `lib/` et `web/src/` d'avant n'existent plus, sauf deux renvois de `core/` (§ 4). Un fichier neuf se range ici dans la brique de son sujet.

## 1. Les briques et leur ordre

Une brique ne dépend que des briques au-dessus d'elle dans cette liste, jamais
de celles en dessous :

| Brique | Paquet | Ce qu'elle porte |
| --- | --- | --- |
| cœur | `packages/base` | `omac.db` (`db`, migrations, `store`, `put`, sauvegardes), le bus et les mémos, les réglages et les projets déclarés, les jobs, le scheduler et ses statistiques, les primitives (`omac prim`), le catalogue des verbes, la santé de la machine, le journal et les anomalies ; côté bash, la plateforme, les préférences, les prompts, `state_put`, les notifications |
| agents | `packages/agents` | les sessions (tmux, pont stream-json), le Supervisor, la mémoire, les comptes Claude et le pool, l'usage et le budget, les commandes lancées, les messages retenus, la passation à un autre agent |
| conversation | `packages/conversation` | la lecture des transcripts, le chat, la trace et l'activité d'un agent, le compagnon et ses outils MCP, les décisions relayées, la boîte de réception, les artefacts, les routines, les leçons |
| workers | `packages/workers` | les baux, les ordres, le démon `omac worker`, le relais des faits d'un worker |
| cockpit | `packages/cockpit` | le serveur HTTP (`server.ts`, les routes des briques ci-dessus), le front React (composants, design system, store, routeur, vues des agents, de la conversation et des machines), Web Push, `omac serve` ; un point d'extension pour les routes et les vues d'un produit |
| code | `packages/code` | ce qui est propre à omac : worktrees, issues et PR, synchro GitHub, la boucle, QA et contrat, livraison, lots, photos des fichiers, environnements et piles, flows du tableau, et leurs vues |
| omac | la racine | le produit qui assemble le tout : `bin/omac`, `install.sh`, `omac doctor`, `omac update`, `omac uninstall`, le routage des commandes |

`code` dépend de cœur, agents, conversation, workers et cockpit (il y branche
ses routes et ses vues) ; aucune brique générique ne nomme une issue, une PR ou
un worktree. Un bot (omab, `examples/bot`) prend cœur, agents, conversation et
cockpit, et workers s'il fait tourner ses agents ailleurs.

Le cockpit est au-dessus d'agents, conversation et workers, et non à côté :
leurs routes et leurs vues sont dans son paquet (`packages/cockpit/core/api.ts`,
`packages/cockpit/web/src/`), parce qu'elles reposent sur ses composants
(`Button`, `Pill`, `api`, `store`, `i18n`) ; seul `code` passe par le point
d'extension. Les vues restent à plat dans `packages/cockpit/web/src/` (#1414) : des sous-dossiers
`agents/`, `conversation/` et `machines/` déplaceraient chaque import relatif, et
`conversation/` est déjà le module isolé du chat. `packages/conversation/core/conversation/` et
`packages/cockpit/web/src/conversation/` restent les modules isolés qu'ils sont déjà
(`packages/conversation/core/conversation/isolation.test.ts`).

## 2. Les dépendances

Les imports relatifs du Core (`core/*.ts`, hors tests) et du front (`web/src`,
hors tests et démos), et pour le bash les fonctions d'un `lib/*.sh` appelées
depuis un autre. Une flèche vers le haut de l'ordre est un cycle à couper
(§ 3) ; les flèches vers le bas sont permises.

### Core (TypeScript)

Le cœur n'importe plus rien hors de `packages/base` (#1410) : ses imports vers
le haut (`actions`→`batches`, `claudeShared`, `coreActs`, `issueGroups`, `look`,
`tokens` ; `jobs`→`flows`, `reserve`, `workflows` ; `prim`→`workers` ;
`projects`→`testCommand` ; `scheduler`→`decisions`, `events`, `held`, `lane`,
`loopPass`, `observe` ; `state`→`batches`, `events`, `inbox`, `proposals`) sont
devenus ses registres (§ 3), remplis par `packages/code/core/register.ts`.

Plus rien vers le haut. Le cockpit n'importe que le cœur, agents, conversation et workers (#1414) :
ses routes de code (`calibration`, `digest`, `environment`, `envtrust`, `frontProbe`,
`frontRelay`, `overlap`, `preview`, `proposals`, `recap`, `testCommand`, `testRuns`,
`workflows`, `verbs`, `coreActs`) et ses démarrages (`batches`, `deliver`, `frontRelay`,
`parked`, `passes`, `sync`) passent par `mountRoutes` et `onServerStart` (§ 3), remplis par
`packages/code/core/routes.ts`.

Agents n'importe que le cœur (#1411) : `tokens`→`inbox` est devenu une fonction
`notify` passée à l'assemblage (§ 3), et la règle du plan que lit le pont
stream-json (`plan.ts`, code) un module que le produit lui donne
(`OMAC_PLAN_RULE`, `--plan-rule`).

Conversation n'importe que le cœur et agents (#1412) : `decisions`→`batches` est
devenu un registre de sources de points (`registerPointSource`, rempli par
`batchPoints` de `packages/code/core/batches.ts`), et `mcp`→`batches`, `summary`, `coreActs`
un registre d'outils (`registerTool`) : les outils d'omac (tâches, issues,
boucle, lots, rapport, carnet, relecture) sont dans `packages/code/core/mcpTools.ts`, que le
serveur importe par `OMAC_MCP_TOOLS`.

Workers n'importe que le cœur et agents (#1413) : `worker`→`frontRelay` est
devenu un registre de services de tâche du démon (`registerTaskService`), que
remplit `packages/code/core/workerServices.ts`, importé par `OMAC_WORKER_SERVICES`.

Vers le bas, permis : agents → cœur ; conversation → cœur, agents
(`chat`→`shell`, `decisions`→`bashTree`, `mcp`→`held`) ; workers → cœur,
agents (`relay`→`commands`, `lane`, `memory`) ; cockpit → tout sauf code ;
code → cœur, agents, conversation, workers.

### Front (`web/src`)

Le front du cockpit (`packages/cockpit/web/src/`) n'importe plus rien de code (#1414). Les liens
qu'il avait se sont coupés ainsi :

| Lien | Coupe |
| --- | --- |
| `App`→`Backlog`, `Dashboard`, `Detail`, `List`, `Projects`, `Workflows`, `Filter`, `compose`, `githubFailing` | ses listes sont des vues enregistrées (`registerView`), le panneau de détail, le dialogue des workflows, les actions du Backlog, la rangée du téléphone, les cartes qu'une adresse ouvre et les lectures GitHub en échec des emplacements (`extend`) |
| `Settings`→`Projects` | `registerSettingsPanel` (nouveau projet, clone, création) |
| `Top`→`jobNotices` | `registerTopNotice` (la liste vue, chaque changement, ce qu'un job fini propose) |
| `Chat`→`Contract` | l'emplacement `contract` |
| `Mailbox`→`Recap`, `TaskEvents` | plus de cycle (#1560) : À lire ne montre que les messages ; les tâches finies et ce qui a bougé sont dans l'Historique d'Agents, une page de la brique code (`History.tsx`) |
| `Messages`→`compose`, `issueLinks` | les emplacements `messageBody` et `messageTask` |
| `Items`, `List` | scindés : la section, la tête d'un élément, `useWide`, `Chip` et `PlainCard` au cockpit (`Items.tsx`, `List.tsx`) ; à code, la PR ou l'issue ouverte (`ItemDetails.tsx`) |
| `SideNav`, `waitingOpen`→`optimistic` (`look`) ; `chatSend`→`optimistic` | `look`, `settle` et `closesByLook` au cockpit (`seen.ts`) ; `chatSend` et `actions` (les verbes d'une tâche) rangés à code |
| `SideNav`→`compose` (les projets) | `knownProjects` au cockpit (`data.ts`) |
| `waiting`→`taskState` ; `inbox`→`dashboard` ; `Chat`→`delivered` ; `model`→`delivery` | `taskState`, `dashboard` (les groupes des tâches) et `delivered` (les messages en attente) n'importent que le cockpit : rangés au cockpit ; `pendingPush` et `freeProposals` dans `model.ts` |
| `ds/demos`→ les démos de code, `AgentTrail.demo`→`TaskContext`, `Artifacts.demo`→`ContextTabs` | les démos de code chargées avec la page du design system (`demos`, `packages/code/web/src/omacDemos.ts`), chacune à sa place ; ces deux démos, qui dessinent le contexte d'une tâche, rangées à code |

Les autres liens (code → cockpit, conversation, agents ; conversation et
agents → cockpit) vont dans le bon sens.

### Bash (`lib/`)

Le bash est le plus mêlé, parce que `bin/omac` source tout `lib/*.sh` et
qu'une fonction appelle n'importe quelle autre. Les nœuds qui tirent tout vers
le haut :

| Fichier | Ce qui le relie | Coupe |
| --- | --- | --- |
| `project.sh` | appelé par toutes les briques (`project_load`, `project_realpath`, `project_state`, `short_path`, `project_root_of`) ; mêle l'identité d'un projet, les comptes Claude et les agents, les worktrees et les envs | scindé : l'identité, les chemins et les réglages (`project_id`, `project_realpath`, `project_state`, `project_root_of`, `project_declared`, `project_setting`, `project_settings_*`, `project_paths`, `project_labels`) sont au cœur (`packages/base/lib/project.sh`, #1410), avec `project_kv_get`/`project_kv_set` (#1411) ; les comptes et agents (`claude_*`, `project_agent_*`, `project_claude_*` sauf `project_claude_mcp`) sont à agents (`packages/agents/lib/accounts.sh`, #1411), qui charge un projet par le crochet `OMAC_HOOKS_PROJECT_LOAD` ; restent `project_load`, `project_claude_mcp`, l'autopilote, `project_base`, `project_worktrees`, `project_envs`, `project_dev_cmd` pour code |
| `serve.sh` | `core_node` (lancer un script du Core), appelé de partout | `core_node` et `core_deps` sont au cœur (`packages/base/lib/core.sh`, #1410) ; `core_node NOM.ts` trouve le script dans sa brique ; le reste (`omac serve`, Tailscale, appairage) reste au cockpit |
| `prim.sh` | `cmd_prim` route vers `prim_*` de toutes les briques (`loop`, `sess`, `github`…) | le routeur et `prim_done`/`prim_fail`/`prim_refuse` sont au cœur (`packages/base/lib/prim.sh`, #1410) ; chaque brique ajoute ses primitives à `PRIM_NAMES` (et `PRIM_IDEMPOTENT`) dans le fichier qui les définit, et le routeur trouve la fonction par son nom (`prim_${NOM//-/_}`) ; les `prim_*` de `packages/code/lib/prim.sh` iront chacun dans la brique de ce qu'il exécute |
| `state.sh` | `state_put`, `state_file`, `state_collect_begin` (cœur) mêlés à `state_tasks`, `state_backlog`, `state_queue`, `state_reviews`, `state_next_*`, `state_remote_*` (code) et `state_streams`, `state_agent_sessions` (agents) | `state_file`, `state_dir`, `state_write`, `state_put`, `state_rows`, `state_has` sont au cœur (`packages/base/lib/state.sh`, #1410) ; le reste se scinde entre agents et code ; la passe de `omac watch` appellera les lecteurs que chaque brique déclare (§ 3, registres) |
| `sess.sh` | les sessions (agents) appellent `loop`, `proof`, `orchestrator`, `stack`, `envstack`, `front`, `checkpoint`, `idle` | fait (#1411) : les worktrees (`sess_worktree_create*`, `packages/code/lib/worktree.sh`), le front d'une tâche (`front_*`, `cmd_logs`, `packages/code/lib/front.sh`), `sess_free` et les agents en démarrage (`agent_start_*`, `packages/code/lib/starting.sh`, qui suivent un Start d'issue) sont à code ; la fenêtre dev d'une session (`tmux_dev_*`) reste aux sessions ; les appels sortants sont des crochets (§ 3) |
| `supervise.sh` | des appels à `loop.sh` (les règles qui suivent la boucle) | fait (#1411) : `omac supervise take\|release\|act` passent par `OMAC_HOOKS_SUPERVISE_LOOP` (`loop_supervise`, `packages/code/lib/loop.sh`) ; sur un worker, les réglages de la tâche et la réponse du Core par `OMAC_HOOKS_TASK_SETTINGS` et `OMAC_HOOKS_SUPERVISE_ASK` (`packages/code/lib/worker.sh`) |
| `github.sh` | `git` et `gh` (des enveloppes par compte) appelés de partout, plus les issues, PR et revues | tout à code ; les appels du cœur (`state.sh`, `prefs.sh`, `anomaly.sh`, `projectconf.sh`) sont des parties de code qui y déménagent |
| `board.sh` | les actions du tableau (nettoyer, livrer, relancer), qui appellent `github` et `loop` | à code, sauf `board_act` et `board_fields` (le transport des verbes), au cockpit |
| `watch.sh`, `anomaly.sh`, `doctor.sh` | une passe ou un contrôle par sujet, tous les sujets dans un fichier | une fonction par brique (`watch_<brique>`, `anomaly_<brique>`, `doctor_<brique>`), que le produit appelle dans l'ordre ; le registre des anomalies (`anomaly_raise`, `anomaly_clear`, `anomaly_settle`) et `redact` sont au cœur (`packages/base/lib/anomaly.sh`, #1410), les règles restent dans `packages/code/lib/anomaly.sh` |
| `worker.sh` | le démon et l'appairage (workers) mêlés au checkout d'une tâche (`front`, `github`, `worktree`) | fait (#1413) : l'appairage, la connexion, le service et `omac worker run` sont à workers (`packages/workers/lib/worker.sh`) ; le jeton d'appairage vient du serveur par `OMAC_HOOKS_WORKER_PAIR` (`serve_pair_worker`, `lib/serve.sh`), l'inventaire reçoit le login `gh` et la charge par `OMAC_HOOKS_WORKER_INVENTORY`, et les sous-commandes de code (`load`, `stats`, `front`, `env-files`) sont des `worker_cmd_*` que `cmd_worker` trouve par leur nom ; la préparation d'une tâche (`issue-branch`, `resume-brief`, `task-start`, les réglages venus du VPS) reste dans `packages/code/lib/worker.sh` (code) ; l'ordre `update` va à `update.sh` et `doctor_worker` à `doctor.sh` |
| `routine.sh`, `inbox.sh`, `lessons.sh` | `github`, `qa`, `proof` pour le compte GitHub d'un projet ou le dossier de preuve | fait (#1412) : un projet (et son compte GitHub) se charge par `agent_project_load`, le crochet d'agents ; la vérification d'un fichier joint est `attached_file_check` (`inbox.sh`), que `proof_file_check` reprend ; les réglages d'un run supervisé (`supervised_hooks`) sont passés à agents (`supervise.sh`) ; le jeton du cockpit qu'`omac mcp` passe vient du crochet `OMAC_HOOKS_MCP_ENV` (`serve_mcp_env`, `lib/serve.sh`) |

## 3. Comment chaque cycle se coupe

Un seul moyen, partout : **un registre dans la brique basse, rempli par la
brique haute au démarrage**. Le produit (`omac`, ou un bot) importe les
briques qu'il veut ; chacune enregistre ce qu'elle apporte. Aucun import ne
remonte.

Les six premiers sont posés dans le cœur (#1410) et remplis par
`packages/code/core/register.ts`, que chaque point d'entrée de code importe (`routes.ts`,
`mcpTools.ts`, `loopPass.ts` lancé seul) ; les briques sorties depuis y ont repris leur part.

| Cycle | Registre | Qui l'emplit |
| --- | --- | --- |
| `state.ts` → `batches`, `events`, `inbox`, `proposals` | posé : `registerDomain(nom, { stamp, read })` ajoute un domaine à `DOMAINS` ; `TABLES` (tâches, backlog, revues, file, boucle, GitHub) reste au cœur jusqu'à la sortie de code | conversation (`inbox`), code (`batches`, `events`, `dismissals`, les tables TSV des tâches) |
| `actions.ts` → `batches`, `issueGroups`, `claudeShared`, `tokens`, `look` | posé : `registerVerbs(verbes, choix, contrôle)` (le catalogue, `CHOICES` et ce qu'un verbe vérifie une fois ses valeurs passées), `registerSettingVerb(verbes, fn)` et `registerSettingsPart(fn)` pour les Réglages ; `actions.ts` ne garde que la validation et le transport. Le catalogue d'omac, l'écriture des issues, le look, les permissions Claude et les jetons des comptes sont dans `packages/code/core/verbs.ts` | chaque brique déclare ses verbes ; `CHOICES` suit |
| `jobs.ts` → `flows`, `reserve`, `workflows` | posé : `registerJobKind({ handles, run, unsafeStep, follows, after, resume })`, `setReservations({ take, release, resourcesOf })` autour d'un job, et `JOBS.startFollowed` pour un job qu'une brique suit (un workflow, `startWorkflowJob` de `packages/code/core/workflows.ts`) | code (`flows`, `reserve`, `workflows`) |
| `scheduler.ts` → `held`, `lane`, `decisions`, `events`, `loopPass`, `observe` | posé : le scheduler garde ses workers génériques ; `registerPass(worker, { run, facts, agentFile })` ; `passDecisions` et `passEvents` sont sortis dans `packages/code/core/passes.ts`, que le serveur branche sur le bus | agents (`held`, `lane`), conversation (`decisions`), code (`observe`, `loopPass`, `events`) |
| `prim.ts` → `workers` | fait (#1410, #1413) : `setRemoteRunner(fn)` : une primitive d'`ORDERS` part au worker que la fonction désigne | workers |
| `projects.ts` → `testCommand` | posé : `registerProjectField(nom, propose)` : la vue Projets demande ses champs proposés aux briques | code |
| `tokens.ts` → `inbox` | posé (#1411) : `warnExpiring(jetons, maintenant, notify)` ; `notify(titre, texte)` dit une fois par titre | conversation, à l'assemblage : `inboxNotify` de `inbox.ts` (`core_node inbox.ts STATE tokens-warn`, `pool_tokens_warn` de `packages/conversation/lib/inbox.sh`) |
| `decisions.ts` → `batches` | posé (#1412) : `registerPointSource(fn)` ; une source rend ses points (`Point[]`), chacun répondu par son `answer` ; le point « rapport » d'une tâche dont une source tient le chemin est le sien. Les points des tâches restent lus de leurs lignes (`kindOf`) | code : `batchPoints` (`packages/code/core/batches.ts`), les éléments bloqués d'un lot, répondus par `batch-item` |
| `mcp.ts` → `batches`, `summary`, `coreActs` | posé (#1412) : `registerTool(nom, rôles, outil)` ; un nom peut avoir un outil propre à un rôle (le `feedback` de la relecture) ; `ROLES` (les rôles et leurs outils, dans l'ordre d'enregistrement) reste dans conversation ; `loadTools` importe les modules d'`OMAC_MCP_TOOLS` avant de servir (`mcpServe.ts`, la commande) | code : `packages/code/core/mcpTools.ts` (tâches, résumé, backlog, file, boucle, démarrer, épingler, déplacer, renvoyer, issues, lots, rapport, lien d'anomalie, carnet, relecture), donné par `packages/code/lib/project.sh` |
| `worker.ts` → `frontRelay` | fait (#1413) : le démon accepte des services de tâche (`registerTaskService(service)`, `{ sync(ports), close() }`), chargés au démarrage des modules d'`OMAC_WORKER_SERVICES` ; code y met le relais du front (`packages/code/core/workerServices.ts`) | code (le relais du front d'une tâche) |
| `api.ts`, `server.ts` → code | fait (#1414) : `mountRoutes((app, ctx) => …)` (`packages/cockpit/core/api.ts`) ajoute les routes d'un produit avant la page et ce qu'aucune route ne prend (le `notFound` de Hono, toujours en dernier) ; `ctx` donne `route`, `send`, `queryOf`, `checked`, `act`, `readBody`, et `openRead` (une lecture sans jeton : l'aperçu), `rawBody` (un POST qui lit son corps : la pièce jointe d'une issue), `page` (une vue servie par `index.html`) ; `onServerStart(fn)` est appelé une fois le serveur à l'écoute, avant le bus ; `registerActRunner` (les verbes que le Core lance, `coreAct`), `setDigest` (le résumé ajouté au message du compagnon) et `onUserWrites` (la reprise en main d'une tâche) ; ses propres routes (état, jobs, agents, conversation, workers, santé, réglages) restent chez lui | code : `packages/code/core/routes.ts` (les routes de `calibration`, `digest`, `environment`, `envtrust`, `frontProbe`, `frontRelay`, `overlap`, `preview`, `proposals`, `recap`, `testCommand`, `testRuns`, `workflows`, des issues ; les démarrages de `batches`, `deliver`, `parked`, `passes`, `sync`, `frontRelay`), que `omac serve` importe avant le serveur (`OMAC_SERVER_MODULES`, `node --import`) |
| front : `App`, `SideNav`, `Top`, `Settings`, `model` → vues de code | fait (#1414) : `registerView(vue, { list })`, `registerSettingsPanel(sorte, panneau)`, `registerTopNotice({ first, changed, offer })` (`packages/cockpit/web/src/extend.tsx`) ; `Items` et `List` scindés (§ 2) | code : `packages/code/web/src/omac.tsx`, importé par `web/src/main.tsx` avant `startCockpit()` |
| front : `Chat`, `Mailbox`, `waiting`, `chatSend`, `Messages` → code | fait (#1414) : les emplacements d'`extend` (`EXTENSION`, rempli par `extend({ … })`) : `detail`, `dialogs`, `viewActions`, `phoneRow`, `effects`, `openCard`, `linkProblems`, `contract` (la carte du contrat dans le chat), `messageBody`, `messageTask`, `mailSources` et `mailFolders` (les onglets de la boîte), `demos` ; `waiting` lit `taskState`, rangé au cockpit | code |
| bash : appels sortants de `sess.sh`, `supervise.sh`, `worker.sh`, `routine.sh` | des listes de noms de fonctions à appeler (`OMAC_HOOKS_AGENT_STOP="… proof_deliver_request"`), remplies par le fichier de la brique haute quand `bin/omac` le source ; bash 3.2, pas de tableau associatif. Posé pour agents (#1411) : `hooks_run`, `hooks_all` et `hooks_first` (`packages/base/lib/core.sh`), et les crochets ci-dessous | code |
| bash : `prim.sh`, `watch.sh`, `anomaly.sh`, `doctor.sh` | la fonction cherchée par son nom, présente ou non (`type prim_x`, `doctor_<brique>`) | chaque brique |

Les crochets bash d'agents (#1411), chacun rempli par le fichier de code qui
définit sa fonction :

| Crochet | Appelé par | Rempli par |
| --- | --- | --- |
| `OMAC_HOOKS_PROJECT_LOAD` | `agent_project_load` (charger un projet) | `project_load` |
| `OMAC_HOOKS_AGENT_ARGS` | `project_agent_args` | `project_claude_mcp` |
| `OMAC_HOOKS_AGENT_BEFORE` (appelé avec l'agent) | `tmux_agent_start`, avant de composer sa commande | `project_test_account` (le compte de test posé pour son navigateur) |
| `OMAC_HOOKS_AUTO_PLAN` | `tmux_agent_start` (plan approuvé à l'arrivée) | `tmux_agent_auto_plan` |
| `OMAC_PLAN_RULE` (un module, pas une liste) | `sess_plan_approvable`, le pont (`--plan-rule`) | `packages/code/core/plan.ts` |
| `OMAC_HOOKS_PLAN_AUTOPILOT` | `sess_plan_autopilot` | `loop_plan_autopilot` |
| `OMAC_HOOKS_SEND_BEFORE`, `OMAC_HOOKS_AGENT_ABSENT`, `OMAC_HOOKS_AGENT_OPEN`, `OMAC_HOOKS_AGENT_GOTO` | `sess_agent_send` | `stack_send_wake` ; `idle_wake`, `orchestrator_wake` ; `project_reopen` ; `project_agent_goto` |
| `OMAC_HOOKS_SESSION_NEW` | `tmux_session_new` | `tmux_docker_window` |
| `OMAC_HOOKS_AGENT_CLOSE` | `sess_close` | `restore_forget` |
| `OMAC_HOOKS_AGENT_STOP` | `sess_deliver_ask` | `proof_deliver_request` |
| `OMAC_HOOKS_AGENT_PROMPT`, `OMAC_HOOKS_AGENT_SESSION` | `cmd_agent_hook` | `checkpoint_agent` ; `orchestrator_session_context` |
| `OMAC_HOOKS_SWITCH_TEXT` | `agent_switch_text` | `agent_switch_task_text` |
| `OMAC_HOOKS_TRANSCRIPT` | `transcript_find` | `stack_transcript` |
| `OMAC_HOOKS_TASK_TEXT`, `OMAC_HOOKS_TASK_STARTED`, `OMAC_HOOKS_TASK_START` | `budget_title_hash`, `budget_held_replay` | `issue_task_text`, `issue_task_started`, `issue_task_start` |
| `OMAC_HOOKS_POOL_MAIN_OUT`, `OMAC_HOOKS_POOL_MAIN_SWITCH` | `pool_watch`, `pool_switch_manual` (l'agent du checkout principal) | `pool_watch_orchestrator`, `orchestrator_pool_switch` |
| `OMAC_HOOKS_SUPERVISE_LOOP`, `OMAC_HOOKS_TASK_SETTINGS`, `OMAC_HOOKS_SUPERVISE_ASK` | `omac supervise`, `supervise_worker_answer` | `loop_supervise`, `worker_task_settings_load`, `supervise_core_ask` |

Ceux de conversation (#1412) :

| Crochet | Appelé par | Rempli par |
| --- | --- | --- |
| `OMAC_HOOKS_PROJECT_LOAD` (celui d'agents, par `agent_project_load`) | `cmd_inbox_post`, `cmd_lessons`, `routine_run` | `project_load` |
| `OMAC_HOOKS_MCP_ENV` | `mcp_serve` | `serve_mcp_env` (`lib/serve.sh`, le jeton du cockpit) |
| `OMAC_HOOKS_ROUTINE_RAN` (appelé avec PROJET NOM ENTRÉE SORTIE) | `routine_run` (ce qu'a coûté une routine) | `intervention_routine` (`packages/code/lib/interventions.sh`, #1416) |

Ceux du cockpit (#1414) :

| Crochet | Appelé par | Rempli par |
| --- | --- | --- |
| `OMAC_HOOKS_BOARD_ACT` (appelé avec VERBE RESTE VALEUR) | `board_act` (`packages/cockpit/lib/board.sh`, `omac dashboard --act board`) | `board_verb` (`packages/code/lib/board.sh`, les verbes d'omac) |
| `OMAC_SERVER_MODULES` (des modules, chemins depuis le checkout, pas une liste de fonctions) | `serve_pick_server` (`node --import` de chacun avant `packages/cockpit/core/server.ts`) | `packages/code/core/routes.ts` (`packages/code/lib/project.sh`) |

Ceux de workers (#1413) :

| Crochet | Appelé par | Rempli par |
| --- | --- | --- |
| `OMAC_HOOKS_WORKER_PAIR` | `worker_pair` (`omac worker pair`) | `serve_pair_worker` (`lib/serve.sh`, un appareil de rôle worker) |
| `OMAC_HOOKS_WORKER_INVENTORY` (chacun un objet JSON ajouté) | `worker_inventory` | `worker_inventory_code` (le login `gh`, la charge de `worker_load`) |
| `worker_cmd_NOM` (une fonction trouvée par son nom, pas une liste ; `WORKER_USAGE` pour l'aide) | `cmd_worker` | `worker_cmd_load`, `worker_cmd_stats`, `worker_cmd_front`, `worker_cmd_env_files`, `worker_cmd_test_account`, `worker_cmd_sweep` |
| `OMAC_WORKER_SERVICES` (des modules, pas une liste de fonctions) | le démon (`loadTaskServices`) | `packages/code/core/workerServices.ts` |
| `OMAC_MCP_TOOLS` (des modules, pas une liste de fonctions) | `mcp_serve`, `loadTools` (`mcp.ts`, appelé par `mcpServe.ts`) | `packages/code/core/mcpTools.ts` (`packages/code/lib/project.sh`) |

Les tables d'`omac.db` ne bougent pas : une brique possède ses migrations
(`packages/<brique>/migrations/NNN.sql`), et les numéros restent ceux
de `core/migrations/`, une seule suite pour toute la base, pour qu'une `omac.db` en
service ne voie aucune différence.

## 4. Le monorepo

- Un `package.json` à la racine avec `"workspaces": ["packages/*", "examples/*", "web"]`
  et un seul `package-lock.json` (#1410) ; `web/` est l'espace de travail du build du front
  du produit (`omac-web`), `core/` n'en est plus un depuis la sortie de code (#1415) : il ne
  garde que deux renvois pour un omac d'avant, `core/server.ts` (ce que lançait un `omac serve`
  d'avant le cockpit) et `core/routes.ts` (l'`OMAC_SERVER_MODULES` d'un omac installé d'avant code,
  qui lance l'aperçu d'un checkout neuf), et `core_deps` efface le `core/node_modules` qu'il
  avait. `npm ci` se lance à la racine : `install.sh`, `omac serve`, `omac update`, `omac doctor`,
  l'installation d'un worker et la CI (`--workspace @omac/code`, `--workspace omac-web`).
- Un paquet garde la forme de l'ancien `core/` : du TypeScript effaçable, sans build,
  ses tests à côté (`node --test`), `npm run check` et `npm test` par paquet.
  Les imports entre paquets passent par le nom (`@omac/base`) et le champ
  `exports` du paquet, jamais par `../../`.
- Le bash d'une brique va dans `packages/<brique>/lib/*.sh` ; `bin/omac` source
  `packages/*/lib/*.sh` dans l'ordre des briques, puis le bash du produit, à la racine
  (`doctor.sh`, `update.sh`, `uninstall.sh`). Le bash lance un script du Core par son nom
  (`core_node put.ts`), trouvé dans sa brique.
- Le front reste un seul build Vite, celui du produit (`web/` : `index.html`, `vite.config.ts`,
  `build.sh`, `dist/`, et `web/src/main.tsx`, l'entrée, son seul fichier source) : il importe le front
  du cockpit et celui de code par leur nom (`@omac/cockpit/web/cockpit.tsx`,
  `@omac/code/web/omac.tsx`, l'export `./web/*` de chaque paquet), et `omac.tsx` y enregistre les
  vues de code avant `startCockpit()` (#1414, #1415). Les fichiers statiques
  (`app.css`, icônes, polices, `sw.js`) sont dans `packages/cockpit/serve/web/`.
- Rien ne change pour l'utilisateur : même `install.sh`, mêmes commandes, même
  `omac.db`, même cockpit ; `omac update` passe sur le VPS et sur un worker.

## 5. La preuve

`examples/bot` démarre un agent, sa conversation, une routine et le cockpit
avec cœur, agents, conversation et cockpit, **sans** `code` : s'il a besoin de
`code`, la frontière est fausse et la carte se corrige (#1416).

- `examples/bot/bin/bot` est son `OMAC_SERVE_BIN` : il ne source que le bash de cœur, agents,
  conversation et cockpit, puis le sien (`examples/bot/lib/bot.sh`), qui remplit
  `OMAC_HOOKS_PROJECT_LOAD` (son projet est un dossier, sans git ni worktree) ; il route `agent`,
  `routine` et `transcript`.
- `examples/bot/bot.ts` (`node examples/bot/bot.ts DOSSIER "PROMPT" [PORT]`) déclare le dossier comme
  projet (`setProject`), y garde une routine (`saveRoutine`), lance le serveur du cockpit sans
  `OMAC_SERVER_MODULES` sur un état à lui (`BOT_STATE`), puis un agent (`claude -p`) sur le dossier :
  sa conversation est une ligne de `tasks` dont le transcript est épinglé, servie par `/api/transcript`,
  et le résultat de la routine arrive dans la boîte (`/api/inbox`).
- `examples/bot/bot.test.ts` le lance hors ligne (`claude` en stub, la routine par `OMAC_ROUTINE_CMD`),
  dans l'étape « Core tests » de la CI (`--workspace @omac/example-bot`). Le journal de la routine ne doit
  dire aucune `command not found` : c'est ainsi qu'il a trouvé `intervention_add` (code) appelée par
  `routine_run`, coupée par `OMAC_HOOKS_ROUTINE_RAN` (§ 3).
- Workers vient avec le cockpit, qui l'importe (§ 1) ; le bot ne l'active pas (`OMAC_WORKERS`).
- La page servie reste le build du produit (`web/dist`, `WEB_BUILD` de `state.ts`), avec les vues de
  code : un bot qui veut sa propre page fera son build Vite, sur `@omac/cockpit/web/cockpit.tsx` seul,
  et rendra `WEB_BUILD` réglable. Hors du squelette.

## 6. La carte, fichier par fichier

Un test (`x.test.ts`, `x.test.tsx`), une démo (`X.demo.tsx`) ou une feuille de
style (`X.css`) suit son fichier. `core/migrations/` se partage selon les
tables (§ 3), `packages/code/core/fixtures/detect/` suit `detect.ts`, `serve/web/fonts/` va
au cockpit. Un fichier marqué « à scinder » au § 2 apparaît sous la brique qui
en garde le plus.

Dans le front, les fichiers rangés sous agents, conversation et workers vont
dans le paquet du cockpit (§ 1), dans le sous-dossier de leur brique.

### cœur (`packages/base`)

Sorti (#1410) :

- `packages/base/core/` : `actions.ts`, `backup.ts`, `bus.ts`, `db.ts`, `health.ts`, `healthDeps.ts`, `healthHistory.ts`, `healthRoute.ts`, `healthSampler.ts`, `jobs.ts`, `main.ts`, `memo.ts`, `prim.ts`, `projectColors.ts`, `projectIcons.ts`, `projectMove.ts`, `projectSettings.ts`, `projects.ts`, `put.ts`, `scheduler.ts`, `schedulerStats.ts`, `settings.ts`, `state.ts`, `store.ts`, `tempdir.ts`, `tickInput.ts`, `timings.ts`, `trace.ts`, `workspaces.ts`
- `packages/base/migrations/` : toutes les migrations, une seule suite pour toute la base ; chaque brique y reprendra les siennes en sortant
- `packages/base/lib/` : `anomaly.sh` (le registre et `redact`), `core.sh` (avec `core_node` et `core_deps`), `health.sh` et `keys.sh` (venus avec #1415), `journal.sh`, `phone.sh`, `platform.sh`, `prefs.sh`, `prim.sh` (le routeur), `project.sh` (l'identité et les réglages des projets), `prompts.sh`, `state.sh` (`state_put`, `state_rows`, le dossier d'état)

Rangés au cœur mais restés dans `lib/` (hors de #1410, qui nommait les fichiers à sortir) : `health.sh` et `keys.sh` sont venus dans `packages/base/lib/` avec la sortie de code (#1415) ; `folders.sh`, `interventions.sh` et `projectconf.sh`, qui appellent code, sont partis avec lui.

### agents (`packages/agents`)

Sorti (#1411) :

- `packages/agents/core/` : `agentActs.ts`, `bashTree.ts`, `budget.ts`, `claudeShared.ts`, `commands.ts`, `handoff.ts`, `held.ts`, `lane.ts`, `memory.ts`, `pool.ts`, `shell.ts`, `streamBridge.ts`, `streamedTail.ts`, `tokens.ts`, `usage.ts` ; `lane.test.ts` et `shell-session.test.ts` restent dans `core/`, qui assemble (ils lisent `decisions`, `observe` et les primitives de code)
- `packages/agents/lib/` : `stream.ts` (le pont), `accounts.sh` (les agents et comptes Claude tirés de `project.sh`), `agents.sh`, `browser.sh`, `budget.sh`, `commands.sh`, `memory.sh`, `modes.sh`, `pool.sh`, `sess.sh`, `shell.sh`, `stream.sh`, `supervise.sh`, `transcript.sh`, `usage.sh`

Restent à couper : `transcript_parse` lance `transcript.ts` (conversation) par
son nom (`core_node`, qui le trouve dans `packages/conversation/core/`) ; `budget.sh` ne connaît d'une tâche
que `ROOT NUMBER`, et `project_issue_agent_*` gardent le nom de leur clé.

- `packages/cockpit/web/src/` (dans le paquet du cockpit, #1414) : `AccountConnect.tsx`, `AgentTrail.tsx`, `BotAvatar.tsx`, `Budget.tsx`, `Constellation.tsx`, `PaceBar.tsx`, `PoolEditor.tsx`, `QuotaCard.tsx`, `Subagents.tsx`, `accountConnect.ts`, `claudeAccounts.ts`, `constellation.ts`, `contextFill.ts`, `quota.ts`, `subagents.ts`, `trail.ts`, `worklists.ts`

### conversation (`packages/conversation`)

Sorti (#1412) :

- `packages/conversation/core/` : `activity.ts`, `agentProposals.ts`, `artifacts.ts`, `chat.ts`, `cockpitActions.ts`, `decisions.ts`, `facts.ts`, `inbox.ts`, `lessons.ts`, `mcp.ts` (le serveur, `ROLES`, `registerTool` et les outils de la conversation), `mcpServe.ts` (la commande `omac mcp`, qui importe `OMAC_MCP_TOOLS` avant de servir), `proofPatterns.json`, `routineRunner.ts`, `routines.ts`, `subagents.ts`, `trail.ts`, `transcript.ts`, et `conversation/` tel quel (`delta.ts`, `index.ts`, `openPoints.ts`, `planSteps.ts`, `secrets.ts`, `transcript.ts`, ses fixtures `fixtures/plans/`) ; `mcp.test.ts` reste dans `core/`, qui assemble (il essaie les outils d'omac), et le cas des lots de `decisions.test.ts` est passé à `packages/code/core/batches.test.ts`
- `packages/conversation/lib/` : `inbox.sh` (avec `attached_file_check`), `lessons.sh`, `mcp.sh`, `routine.sh`
- `packages/conversation/prompts/` : `lessons.md`, `routine.md`, `routine-script.md`, `routines/` (le registre des prompts, `packages/base/lib/prompts.sh`, y pointe)
- `packages/cockpit/web/src/` (dans le paquet du cockpit, #1414) : `Artifacts.tsx`, `AskMenu.tsx`, `AttachedFiles.tsx`, `Chat.tsx`, `FreeAnswer.tsx`, `ImageViewer.tsx`, `Lessons.tsx`, `Mailbox.tsx`, `Messages.tsx`, `PlanReview.tsx`, `ProposalCard.tsx`, `Routines.tsx`, `TurnFiles.tsx`, `answeredSince.ts`, `artifactText.ts`, `attachedFiles.ts`, `attaching.ts`, `attachmentLink.ts`, `chatSend.ts`, `choiceKeys.ts`, `delivered.ts` (rangé là par #1414 : les messages en attente du chat), `conversation/AgentSteps.tsx`, `conversation/Chevron.tsx`, `conversation/Composer.tsx`, `conversation/Markdown.tsx`, `conversation/README.md`, `conversation/Scroller.tsx`, `conversation/ToolRun.tsx`, `conversation/View.tsx`, `conversation/chatFilter.ts`, `conversation/chatLayout.ts`, `conversation/clipboard.ts`, `conversation/delta.ts`, `conversation/entries.ts`, `conversation/fold.ts`, `conversation/index.ts`, `conversation/issueRefs.ts`, `conversation/markdownText.ts`, `conversation/sendKey.ts`, `conversation/slash.ts`, `conversation/stick.ts`, `conversation/streaming.ts`, `conversation/text.ts`, `conversation/toolCard.ts`, `conversation/turns.ts`, `conversation/types.ts`, `draftList.ts`, `freeAnswer.ts`, `inbox.ts`, `lessons.ts`, `lostPending.ts`, `mailbox.ts`, `orchestrators.ts`, `planBrief.sample.md`, `planBrief.ts`, `planReview.ts`, `reportImages.ts`, `routines.ts`, `turnFiles.ts`, `turns.ts`, `waiting.ts`, `waitingOpen.ts`, `within.ts`

### workers (`packages/workers`)

Sorti (#1413) :

- `packages/workers/core/` : `relay.ts`, `worker.ts`, `workerEnv.ts`, `workerFiles.ts` (#1529), `workers.ts`, `computerUse.ts` (#1890) ; `relay.test.ts` et `worker.test.ts` restent dans `core/`, qui assemble (ils lisent le chat et les essais de code, et le transcript de conversation)
- `packages/workers/lib/` : `worker.sh` (l'appairage, la connexion, le service launchd ou systemd, le jeton d'une tâche, `omac worker run`), `files.sh` (`omac files list|get`, #1529), `computeruse.sh` (computer use sur un Mac, worker ou celui d'omac, #1890, #2038 : ordres `computer-use-*`, LaunchAgent de Cua Driver, `omac computer-use`) ; `packages/workers/prompts/project-files.md`, `computer-use.md` ; ce qu'il faut à une tâche sur le worker reste dans `packages/code/lib/worker.sh` (code)
- `packages/cockpit/web/src/` (dans le paquet du cockpit, #1414) : `Machines.tsx`

### cockpit (`packages/cockpit`)

Sorti (#1414) :

- `packages/cockpit/core/` : `api.ts` (les routes du cockpit et des briques au-dessus, `mountRoutes`, `onServerStart`, `registerActRunner`, `setDigest`, `onUserWrites`), `devFront.ts`, `look.ts`, `server.ts`, `webpush.ts` ; `api.test.ts` reste dans `core/`, qui assemble (il essaie les routes d'omac et son résumé)
- `packages/cockpit/lib/` : `board.sh` (le transport des verbes : `board_fields`, `board_act`), `dashboard.sh`, `serve.sh`
- `packages/cockpit/web/src/` : `App.tsx`, `Ask.tsx`, `AutopilotMark.tsx`, `Button.tsx`, `Changelog.tsx`, `CheckRow.tsx`, `ChoiceList.tsx`, `ErrorBoundary.tsx`, `Health.tsx`, `Items.tsx` (la section, la tête d'un élément, `useWide`), `Journal.tsx`, `List.tsx` (`Chip`, `Fact`, `PlainCard`), `Loader.tsx`, `MoreMenu.tsx`, `PaneBar.tsx`, `PanelGrip.tsx`, `PickMenu.tsx`, `Pill.tsx`, `Preview.tsx`, `Secret.tsx`, `Segmented.tsx`, `Settings.tsx`, `SettingsMore.tsx`, `SettingsPanels.tsx`, `SettingsParts.tsx`, `SettingsPrompts.tsx`, `SideNav.tsx`, `Swipe.tsx`, `Top.tsx`, `address.ts`, `api.ts`, `bench.ts`, `cockpit.tsx` (`startCockpit`, l'ancien `main.tsx`), `dashboard.ts` et `taskState.ts` (rangés là : l'état et les groupes des tâches que montrent la navigation et les onglets), `data.ts`, `demo.ts`, `ds/DesignSystem.tsx`, `ds/demos.ts`, `ds/sample.ts`, `extend.tsx` (le point d'extension), `hooks.ts`, `i18n.ts`, `icons.tsx`, `jobText.ts`, `live.ts`, `look.ts`, `model.ts`, `moments.ts`, `navSwipe.ts`, `pageView.ts`, `panelWidth.ts`, `panels.ts`, `query.ts`, `revisions.ts`, `route.ts`, `router.tsx`, `seen.ts`, `settings.ts`, `settingsTables.ts`, `shell.ts`, `store.ts`, `swipeBack.ts`, `types.ts`, `ui.ts`, `viewport.ts`, et les vues d'agents, de conversation et de workers (ci-dessus)
- `packages/cockpit/serve/web/` : `app.css`, `fonts/`, `icon-256.png`, `icon.png`, `launch/`, `splash.png`, `sw.js`

Restent à couper : `model.ts`, `types.ts`, `ui.ts` et `route.ts` connaissent encore les champs d'une tâche,
les noms des vues de code (des chaînes, pas des imports) et `App.tsx` leurs onglets (montrés seulement quand la
vue est enregistrée). `serve.sh` lance `omac watch` par le crochet `OMAC_HOOKS_SERVE_START` (`watch_ensure`, #1415).

### code (`packages/code`)

Sorti (#1415) :

- `packages/code/core/` : `asleep.ts`, `batches.ts`, `calibration.ts`, `contract.ts`, `coreActs.ts`, `deliver.ts`, `detect.ts`, `digest.ts`, `environment.ts`, `envProof.ts` et `envProofRun.ts` (l'environnement prouvé, #2059), `installFailure.ts`, `pageLook.ts`, `sharedData.ts`, `unseenPage.ts`, `envstack.ts`, `envtrust.ts`, `events.ts`, `flows.ts`, `frontProbe.ts`, `frontRelay.ts`, `github.ts`, `issueGroups.ts`, `loop.ts`, `loopPass.ts`, `mcpTools.ts` (ses outils MCP), `merge.ts`, `nightTests.ts` (la suite de tests de nuit), `observe.ts`, `overlap.ts`, `parked.ts`, `passes.ts`, `plan.ts`, `preview.ts`, `proposals.ts`, `qa.ts`, `recap.ts`, `register.ts` (les registres des autres briques), `repoMove.ts` (ses tables quand un projet ou un dépôt se déplace), `reserve.ts`, `routes.ts` (ses routes et démarrages sur le serveur du cockpit), `summary.ts`, `sync.ts`, `testCommand.ts`, `testRuns.ts`, `verbs.ts` (le catalogue des verbes d'omac), `workerServices.ts`, `workflows.ts`, `fixtures/` ; et les tests qui essaient omac entier, restés dans l'ancien `core/` qui assemblait : `api.test.ts`, `lane.test.ts`, `mcp.test.ts`, `prim.test.ts`, `relay.test.ts`, `shell-session.test.ts`, `worker.test.ts`
- `packages/code/lib/` : `anomaly.sh` (les règles), `batch.sh`, `board.sh`, `bot.sh` (le compagnon doté d'un métier) (les verbes d'omac), `check.sh`, `checkpoint.sh`, `docker.sh`, `environment.sh`, `envproof.sh`, `envstack.sh`, `free.sh`, `front.sh`, `github.sh`, `hotfix.sh`, `idle.sh`, `loop.sh`, `metier.sh` (un métier écrit par un agent en quelques mots), `nighttests.sh` (la suite de nuit), `orchestrator.sh`, `prim.sh` (les primitives de code), `project.sh` (`project_load` et le reste de code), `proof.sh`, `qa.sh`, `reserve.sh`, `restore.sh`, `running.sh`, `setup.sh`, `stack.sh`, `starting.sh`, `state.sh` (les lignes des tâches), `watch.sh`, `worker.sh` (ce qu'il faut à une tâche sur le worker), `worktree.sh` ; et trois que la carte rangeait au cœur mais qui appellent code (`git`, l'enveloppe par compte de `github.sh` ; `orchestrator_marked`) ou nomment ses tâches : `folders.sh`, `interventions.sh`, `projectconf.sh`
- `packages/code/web/src/` : `AgentTrail.demo.tsx` et `Artifacts.demo.tsx` (ils dessinent le contexte d'une tâche), `Backlog.tsx`, `BatchList.tsx`, `Compose.tsx`, `ContextTabs.tsx`, `Contract.tsx`, `Dashboard.tsx` (les voies du tableau), `Delivery.tsx`, `Detail.tsx`, `DiffView.tsx`, `Filter.tsx`, `ItemDetails.tsx`, `Loop.tsx`, `DashboardPage.tsx` et `FleetDashboard.tsx` (le Dashboard), `NightTests.tsx` (la dernière nuit sur la carte Machines), `Panels.tsx`, `Pick.tsx`, `ProjectEnvironment.tsx`, `Projects.tsx`, `Proposals.tsx`, `Recap.tsx`, `Reviews.tsx`, `StartForm.tsx`, `TaskContext.tsx`, `History.tsx` (l'Historique du Tableau), `TaskNotes.tsx`, `Workflows.tsx`, `actions.ts`, `batch.ts`, `chatSend.ts`, `compose.ts`, `composeRoot.ts`, `delivery.ts`, `diffComments.ts`, `diffView.ts`, `frontState.ts`, `githubFailing.ts`, `history.ts`, `homeIssue.ts`, `inOrder.ts`, `issueGroup.ts`, `issueLinks.tsx`, `jobNotices.ts`, `moves.ts`, `omac.tsx` (les vues enregistrées sur le cockpit), `omacDemos.ts`, `optimistic.ts`, `pickMessage.ts`, `proposals.ts`, `qa.ts`, `recaps.ts`, `startEnv.ts`, `startOptions.ts`, `startOutcome.ts`, `workflowForm.ts`
- `packages/code/serve/relay/` : `listener.js`, `picker.js`

Restent à scinder dans code (hors du déplacement) : `flows.ts`, `github.sh`, `watch.sh`, `Dashboard.tsx`, `Detail.tsx`.

### omac (le produit, la racine du dépôt)

Sorti (#1415) :

- `bin/omac` (le routage, et l'ordre dans lequel il source le bash des briques), `install.sh`, `doctor.sh` (`omac doctor`, à scinder en `doctor_<brique>`), `update.sh` (`omac update`, la mise à jour d'un worker), `uninstall.sh`
- l'assemblage : `web/` (le build du front, son entrée `web/src/main.tsx` : les vues de code enregistrées, puis le cockpit), et pour le serveur, `OMAC_SERVER_MODULES` (`packages/code/lib/project.sh`) que `omac serve` importe avant le serveur du cockpit
- `core/server.ts` et `core/routes.ts` : les renvois pour un omac d'avant (§ 4)

## 7. Les briques sorties

| Brique | Issue | Paquet | Core (hors tests) | Tests du Core | Bash | Migrations |
| --- | --- | --- | --- | --- | --- | --- |
| cœur | #1410 | `packages/base` (`@omac/base`) | 26 fichiers, 4 667 lignes | 18 fichiers, 1 709 lignes | 10 fichiers, 1 974 lignes | 73 fichiers, 893 lignes |
| agents | #1411 | `packages/agents` (`@omac/agents`) | 16 fichiers, 3 258 lignes (avec `lib/stream.ts`) | 12 fichiers, 903 lignes | 13 fichiers, 4 974 lignes | aucune (restent au cœur) |
| conversation | #1412 | `packages/conversation` (`@omac/conversation`) | 21 fichiers, 3 710 lignes | 12 fichiers, 1 443 lignes | 4 fichiers, 266 lignes (et 5 prompts, 36 lignes) | aucune (restent au cœur) |
| workers | #1413 | `packages/workers` (`@omac/workers`) | 4 fichiers, 1 790 lignes | 2 fichiers, 642 lignes | 1 fichier, 267 lignes | aucune (restent au cœur) |
| cockpit | #1414 | `packages/cockpit` (`@omac/cockpit`) | 5 fichiers, 1 990 lignes ; front : 153 fichiers, 14 602 lignes (et 33 démos, 30 feuilles de style, `serve/web/`) | 2 fichiers, 99 lignes ; front : 52 fichiers, 2 127 lignes | 3 fichiers, 787 lignes | aucune (restent au cœur) |
| code | #1415 | `packages/code` (`@omac/code`) | 40 fichiers, 9 012 lignes ; front : 56 fichiers, 9 868 lignes (et 18 démos, 13 feuilles de style, `serve/relay/`, 152 lignes) | 42 fichiers, 6 513 lignes ; front : 19 fichiers, 1 036 lignes | 32 fichiers, 13 371 lignes | aucune (restent au cœur) |
| exemple `bot` | #1416 | `examples/bot` (`@omac/example-bot`) | 1 fichier, 86 lignes (`bot.ts`) | 1 fichier, 89 lignes | 2 fichiers, 67 lignes (`bin/bot`, `lib/bot.sh`) | aucune |
| omac (le produit) | #1415 | la racine | `web/` : 3 fichiers, 54 lignes (`main.tsx`, `vite.config.ts`, `build.sh`) ; `core/` : 2 renvois, 8 lignes | aucun | `bin/omac`, `install.sh`, `doctor.sh`, `update.sh`, `uninstall.sh` : 5 fichiers, 2 288 lignes | aucune |

Le paquet cœur n'importe que Node, `croner` et `p-queue` ; `packages/code/core/register.ts`
(remplir ses registres), `packages/code/core/verbs.ts` (le catalogue des verbes d'omac) et
`packages/code/core/passes.ts` (les passes du compagnon) sont ce que sa sortie a ajouté à
`core/` (345 lignes).

Le paquet agents n'importe que `@omac/base` et `unbash` ; sa sortie a ajouté à
`core/` `inboxNotify` (`inbox.ts`, passé depuis à conversation) et `held`/`autopilot` (`packages/code/core/plan.ts`),
au cœur `hooks_run`, `hooks_all`, `hooks_first`, `project_kv_*`, `worker_joined`, `update_state_file`,
`proof_dir`, `qa_timed` et `serve_node_ready`, et à code `packages/code/lib/starting.sh` et les
fonctions qui remplissent ses crochets.

Le paquet conversation n'importe que `@omac/base`, `@omac/agents`,
`@modelcontextprotocol/sdk`, `zod`, `croner` et `p-queue` ; sa sortie a ajouté à
`core/` `packages/code/core/mcpTools.ts` (les outils MCP d'omac, 247 lignes, tirés de `mcp.ts`)
et `batchPoints` (`packages/code/core/batches.ts`), à agents `supervised_hooks`, au cockpit
`serve_mcp_env`, et à code `OMAC_MCP_TOOLS` (`packages/code/lib/project.sh`).

Le paquet workers n'importe que `@omac/base` et `@omac/agents` ; sa sortie a
ajouté à `core/` `packages/code/core/workerServices.ts` (le relais du front d'une tâche
enregistré sur le démon, 8 lignes), au cockpit `serve_pair_worker`, et à code
`OMAC_WORKER_SERVICES`, `worker_inventory_code` et les `worker_cmd_*`
(`packages/code/lib/worker.sh`), `prim_update` (`update.sh`) et `doctor_worker`
(`doctor.sh`).

Le paquet cockpit n'importe que `@omac/base`, `@omac/agents`, `@omac/conversation`, `@omac/workers`, `hono`,
`@hono/node-server`, `zod`, `web-push`, et pour son front React, TanStack Query et Router, `diff` et
`use-sync-external-store` ; sa sortie a ajouté au cockpit `extend.tsx` (le point d'extension du front, 108 lignes),
`seen.ts` et `knownProjects` (`data.ts`), tirés des fichiers de code, à `core/` `packages/code/core/routes.ts` (les
routes et démarrages d'omac, 356 lignes, tirés d'`api.ts` et `server.ts`) et `core/server.ts` (5 lignes), à
`web/src/` `main.tsx`, `omac.tsx` (les vues d'omac enregistrées, 146 lignes) et `omacDemos.ts`, et à code
`board_verb` (`OMAC_HOOKS_BOARD_ACT`) et `OMAC_SERVER_MODULES` (`packages/code/lib/project.sh`). `Items.tsx` et `List.tsx` se
sont scindés (§ 2). Le build Vite reste un : celui de `web/`.

Le paquet code n'importe que `@omac/base`, `@omac/agents`, `@omac/conversation`, `@omac/workers`,
`@omac/cockpit`, et pour lui-même Octokit, `@modelcontextprotocol/sdk`, `xstate`, `yaml`, `zod`, `p-retry`,
`http-proxy-3`, `@medv/finder` et `html-to-image` (le relais du front d'une tâche), `@playwright/mcp` (le navigateur
de la QA), React, TanStack Query et `diff` ; il remplit tous les registres et crochets posés par les étapes 1 à 5
(§ 3). Sa sortie a ajouté au cockpit le crochet `OMAC_HOOKS_SERVE_START` (`watch_ensure`, `packages/code/lib/watch.sh` :
`omac serve` lance `omac watch` sans le nommer), au cœur `health.sh` et `keys.sh`, et à la racine `core/server.ts` et
`core/routes.ts` (les renvois, § 4). Le produit à la racine n'est plus que `bin/omac`, `install.sh`, `doctor.sh`,
`update.sh`, `uninstall.sh` et le build du front, `web/` (son entrée `web/src/main.tsx`).

L'exemple `bot` (#1416, § 5) n'importe que `@omac/base` et `@omac/conversation`, et lance le serveur de
`@omac/cockpit` ; sa sortie a ajouté à conversation le crochet `OMAC_HOOKS_ROUTINE_RAN`, et à code
`intervention_routine`.

Le bash des briques génériques appelle encore des fonctions de code hors du chemin du bot (une commande qu'il ne
route pas) : au cœur, `cmd_startup` (`watch_running`), `prefs.sh` (`gh_accounts`, `gh_switch`, `github_targets`),
`journal.sh` (`intervention_orchestrator_sent`, `anomaly_relays_file`) et `phone.sh` (`watch_title`) ; au cockpit,
`dashboard.sh` (`project_load`, `project_rows`, `project_conf_*`, `issue_*`, `setup_*`, `state_projects`,
`board_core_act`). Chacun se coupera par un crochet quand un produit sans code en aura besoin.

Restent à couper pour qu'aucune brique générique ne nomme une issue, une PR ou un worktree (hors du déplacement de
#1415) : au cœur, `TABLES` de `state.ts` (les tâches, le backlog, les revues, la file, la boucle), `cmd_startup`
(`prefs.sh`, qui lance `omac watch`) ; à agents, `budget.sh` (`ROOT NUMBER`) et `project_issue_agent_*` ; au
cockpit, `model.ts`, `types.ts`, `ui.ts` et `route.ts` (les champs d'une tâche et les noms des vues de code) ; et
les commentaires et libellés qui les nomment dans chacune.
