# Transitions d'état — qui décide de quoi (#540)

Qui décide de chaque transition d'état, et qui écrit chaque table et chaque
fichier de l'état. La règle : l'état sur lequel omac décide est dans `omac.db`,
une seule copie ; le Core décide (verbes, boucle, cadence) ; le bash lit le
système (tmux, git, `gh`) et exécute les primitives (`docs/PRIMITIVES.md`).
Un fichier d'état n'est qu'un réglage, un cache, un verrou, un
journal ou l'état propre d'une primitive (§8). À tenir à jour quand une
transition ou un fichier d'état change.

## Lecture

Un déclencheur est un verbe de `/api/act` ([VERBS.md](VERBS.md)), un worker
du scheduler (§5) ou un fichier signal. Les fichiers sont nommés comme
`state_file NAME` (`omac state --dir`) ; `<slug>` est `state_slug ROOT`,
`<label>` le `PROJECT_LABEL`. `patch X` est l'événement SSE de `packages/base/core/bus.ts`
pour le domaine `X` (`DOMAINS`, `packages/base/core/state.ts`), `jobs` celui de
`Jobs.changed` ; une révision de domaine ne fait que monter, le client refuse
une révision inférieure à la sienne (`packages/cockpit/web/src/revisions.ts`, #1010).

## 1. Tâches et worktrees

### L'étape d'une tâche (`tasks`, colonne `stage`)

Le worker `observe` (§5) ouvre une collecte (`beginCollect`), lance
`omac tick observe` : le bash ne fait que lire tmux, git et les caches GitHub
dans un fichier de faits (`state_observe_facts`). Le Core en calcule l'étape,
l'attention et le tour de chaque tâche (`applyObserve`, `turnRead`,
`taskStage`, `taskAttention`, `packages/code/core/observe.ts`) et écrit `tasks`,
`task-facts`, `checkouts` et `queue`. `omac tick observed` fait la suite
(`front_sync`, `restore_record`, notifications). Événement : `patch tasks`.

Une lecture ne refait que ce qui a pu bouger (#1711) : les faits d'un projet
sont gardés (`observe-<slug>.key` et `.facts`) et relus seulement quand leur clé
change. Elle est prise avant la lecture, d'un seul `stat` : le `.git` du projet
(dossiers des refs, `worktrees`, `packed-refs`, `FETCH_HEAD`, `config`, que tout
fetch, push ou nouveau checkout réécrit), ses fichiers (`.omac`, `.omac.yml`,
`package.json`, compose), les caches d'état à son slug, les rapports de ses
checkouts et les réglages ; plus le `git status` de chaque checkout (relu à
chaque passage : `dirty` reste exact), ses agents et ses tâches distantes. Les
dossiers `.git/worktrees/<tâche>` n'y sont pas (#1733) : le `git` d'un agent y
réécrit son `index.lock` à chaque commande, et le commit ou la branche d'un
checkout sont déjà dans son `git status`. Quand la clé change, un checkout dont
le `git status`, les refs de sa base et de sa branche, le rapport et les pages
n'ont pas bougé redonne ses faits sans rien relancer (`observe-<slug>.wt/`, un
`.key` et un `.facts` par checkout). Au
plus 300 s entre deux lectures complètes. Une seule lecture à la fois
(`observe.lock`) : celle du scheduler, d'`omac report` ou d'`omac state
--refresh` ; prise ailleurs, la suivante ne lit rien et échoue, le scheduler
repasse à son battement suivant.

**Voie rapide (`packages/agents/core/lane.ts`).** Une question, une réponse, un rapport
n'attendent pas la collecte : le watcher de `agents/` du scheduler et
`proof_report` écrivent aussitôt la ligne de la tâche (`laneAgent`,
`laneReport`, par `patchRow`), en avançant le numéro de collecte : une
collecte commencée avant est refusée au lieu de réécrire l'ancienne ligne.

| Étape | Condition (dans l'ordre) |
| --- | --- |
| `toi` / `working` / `main` | checkout principal : agent bloqué ou question ouverte ; agent au travail ; sinon. Un orchestrateur arrêté dont tu n'as pas vu la réponse est `toi` (`answerStage`) |
| (retenue) | `heldStage` : `parked` (`working` si un agent y travaille) ; `toi` pour `held=setup`, `worker-lost`, `agent-gone` (l'agent d'un worker mort dans son tour, #1964), `start-stalled:CAUSE` ; `working` pour `starting`/`started` (`toi` si l'agent bloque) et `stack:RAISON` (`toi` s'il attend) |
| `cleanup` | pas de PR ouverte et branche fusionnée ou fermée pour ce commit, sauf agent bloqué ou au travail, ou question posée **après** la fusion : une fusion confirmée clôt sa génération (`resumedAfter`, #1010) |
| `toi` | l'agent attend : bloqué, question du rapport (fermée par ta réponse, un nouveau rapport ou Ignorer), fini sans PR ni commit poussé |
| `working` | agent `working` |
| `toi` | ma PR en conflit, CI rouge (sauf projet sans CI) ou changements demandés |
| `merge` | PR que `canMerge` (`packages/code/core/merge.ts`) accepte, et dont le head est celui du worktree |
| `review` | PR ouverte, sinon ; ou commits poussés en entier, la PR pas encore lue |
| `toi` | commits non poussés ou changements non commités |
| `idle` | sinon |

`asleep` n'est pas une étape : `held=asleep:SINCE` garde l'étape et éteint
l'attention. `loopHeldStage` met `review` une tâche que la boucle prend en
charge (`attention_actor=loop`).

### Attention (*Needs you*)

`tasks` porte `attention` (la raison : `setup`, `plan`, `permission`,
`question`, `report`, `blocked`, `finished`, `ci`, `conflict`, `changes`,
`review`, `merge`, `idle`, `toi`), `attention_actor` (`you`, `loop`, `-`) et
`attention_ack` (`answer` : seule ta réponse la ferme ; `look` : un coup
d'œil suffit). Règle déterministe (#1060, `taskAttention`) : un départ retenu,
une question, un agent bloqué t'attendent jusqu'à ta réponse ; une tâche où
plus rien ne tourne, jusqu'à ce que tu la regardes depuis le début de son tour
(`agent-seen`). Une ligne de boucle engagée passe l'acteur à `loop`
(`loopActor`). `taskState` (`packages/cockpit/web/src/taskState.ts`) et `watch_needs_you_count`
comptent pareil ; `watch_attention_notify` notifie chaque passage à `you`
(`attention-told`). Le type d'attente (#1357) vient du hook, jamais du texte :
ligne `wait<TAB>KIND` de `agents/<nom>.ask` (ou `stream/<nom>/ask`).

### Le cycle d'un worktree

| Transition | Déclencheur | Décideur | Effet |
| --- | --- | --- | --- |
| Créé pour une issue | `start`, boucle (flow `start` lancé par `packages/code/core/loopPass.ts`) | flow `start` → `issue-start` → `issue_start` (`packages/code/lib/github.sh`) ; sur un worker `issue-branch` puis `task-start` | worktree, branche liée (`gh issue develop`), issue assignée, agent lancé ou Start retenu (`stack-held`, budget) ; marque `agent-starting` |
| Créé pour une revue, repris d'un autre | `review`, `takeover` | flows → `review-open`, `takeover` | worktree sur la branche de la PR, agent sur son prompt |
| Session libre | `free-start` | `free_start` (`packages/code/lib/free.sh`) | worktree détaché, kv `start-mode=free` : ni livraison ni boucle ([FREE-SESSION.md](FREE-SESSION.md)) |
| Vu | `seen` | `agentSeen` (`packages/agents/core/agentActs.ts`) | `agent-seen` ; sort de *Needs you* sauf une attente `answer` |
| Agent arrêté | `stop` | `agentStop` → `agent-stop` | processus de l'agent tué ; session, conversation et front gardés |
| Mis de côté / repris | `park` / `unpark` | flows, `packages/code/core/parked.ts` | `parked` écrit d'abord ; PR en brouillon, agent arrêté, issue hors de Next ; `unpark` défait et relance l'agent. `decide` attend (`wait=parked`) |
| En veille / réveillé | worker `maintenance` (`idle_tick`) ; un message, `wake` | `packages/code/core/asleep.ts` ; `idle_wake` | après un jour inactif : agent et front arrêtés, `asleep` ; réveil sur la même conversation |
| Retiré | `clean`, boucle (flow `clean`) | flow `clean` → `worktree-remove` → `project_worktree_drop` | worktree, `proof/`, `agents/`, `transcripts/`, `TMPDIR` de l'agent ; suite : issue fermée si la PR est mergée |
| Abandonné | `discard` | flow `discard` | PR fermée, worktree, branches ; suite : issue fermée `not planned` (ou gardée, `keep`) |
| Reprise ailleurs | `worker-lost` | flow `worker-lost` (§11) | bail attendu, déplacé ou abandonné |

Les services d'un worktree sont arrêtés par `stack_idle_tick` (1800 s ni
`working` ni `toi`), relancés par `stack_wake`, balayés par `envstack_sweep`.

## 2. PR et livraison

| Transition | Déclencheur | Décideur | Effet |
| --- | --- | --- | --- |
| Livraison à l'arrêt | arrêt de l'agent (hook `Stop`, `finished` du pont stream) : fichier `deliver/*.request` ; la boucle | `startDeliveries`, flow `deliver` (`packages/code/core/deliver.ts`), `deliver-prepare`, `deliver-record` | question en attente mise sur la carte, ou gardes (contrat, liste de travail), commit du reste, tests, `ship` ; `delivery.json` et `report.json` d'omac ; un refus est « Non livré : raison », sans *Needs you* (#1182) |
| Question ignorée | `dismiss` | flow `dismiss`, `report-dismiss` | rapport réécrit `dismissed`, rien dit à l'agent |
| PR ouverte | `ship`, `draft`, livraison | `prim_whole` → `ship` (`packages/code/lib/github.sh`) | push, PR créée ou éditée ; `github.request` |
| Commit, push, tests | `commit`, `push`, `test` | flows → `commit` (`proof_commit_all`), `push`, `test-run` | `test_runs` lu par `GET /api/tests` |
| PR mergée | `merge`, boucle (flow `merge`) | flow `merge` → `pr-merge` (`canMerge` relu, `--match-head-commit`) | `settleMerged` l'écrit aussitôt ; suite : `pull` du checkout principal |
| Besoin d'une PR | worker `net` | `watch_prs`, `pr_needs` | `pr-needs` ; conflit et CI rouge renvoyés à l'agent (`watch_auto_fix_ci`, 2 fois au plus, compteur `ci-fixes`) ; jamais pour une session libre ni une tâche `parked` |
| Idem, tâche d'un worker | changement de `tasks` | `sendRemoteFixes` (`packages/cockpit/core/api.ts`), `remoteFixes` (`packages/workers/core/workers.ts`) | job `feedback`, même compte |
| CI suivie | `patch tasks` avec `ci=pending` | `Jobs.followCi` | job `ci`, fini quand le head change ou la CI finit |

## 3. Les actions du cockpit

Le chemin : `POST /api/act` (`act`, `packages/cockpit/core/api.ts`) → `boardValue` valide →
`jobVerb` (`JOB_VERBS`, `packages/base/core/jobs.ts`) dit si c'est un job → `JOBS.start`
(job `running`, événement `jobs`) ou réponse directe → le Core
(`packages/agents/core/agentActs.ts`, `packages/code/core/coreActs.ts`, un flow de `packages/code/core/flows.ts`) ou `omac dashboard --act
board VALUE` (`board_act`, `packages/code/lib/board.sh`). Qui exécute quel verbe : « Qui
exécute chaque verbe (#1382) » dans [VERBS.md](VERBS.md).

- **Un job par carte** : une seconde action est refusée (409), sauf une action
  de `QUEUED_VERBS` qui attend la précédente (`jobs.after`, #1041). 600 s au
  plus (`JOB_TIMEOUT`). Les autres jobs : `draft` (`/api/issue/draft`),
  `update` (`/api/update`), `workflow`, `ci` (`followCi`). Un job `action`, `draft`, `update` ou `workflow` en cours
  meurt avec le serveur, sauf une étape rejouable.
- **Résultat principal et suites** (#547) : le job finit sur son résultat
  principal ; ses suites (`follow`) partent après, sont écrites dans `follows`
  avant de tourner, rejouées au démarrage (`resumeFollows`, 3 essais,
  idempotentes) ; une suite qui échoue le dit par une notification, jamais par
  le job. Le cockpit garde `shipping`, `merging`, `cleaning`, `discarding`
  (`MOVES`, `packages/cockpit/web/src/ui.ts`) jusqu'à ce que `moveEnded` (`packages/code/web/src/moves.ts`)
  voie l'étape attendue, l'échec du job ou 10 min.
- **Flows** : une étape non rejouable (`replayable: false`) n'est jamais
  relancée après un redémarrage (`flows-unsafe`, qu'`omac update` attend vide) ;
  une deadline globale borne les essais ; un délai dépassé tue le groupe de
  processus ; une mutation distante (`pr-merge`, `pr-close`, `issue-close`)
  est relue sur GitHub avant d'être réessayée.
- **Réservations** (`packages/code/core/reserve.ts`) : `task:`, `pr:`, `wt:`, `card:`, prises
  tout ou rien par `Jobs.start`, la CLI et la boucle, libérées après les suites.
- **Journal** : `omac journal --source action` mesure chaque action ;
  `omac journal --trace CLÉ` (`packages/base/core/trace.ts`) suit une tâche, une PR, une
  session ou une action sur `transitions`.

### Messages gardés jusqu'à la fin du tour

`POST /api/held` range une ligne `held_messages` (`packages/agents/core/held.ts`) : `queued` →
`sending` (un job `feedback` l'a) → `delivered` (son reçu) ou `failed` (3
essais au plus, `HELD_ATTEMPTS` ; un envoi coupé par un arrêt du Core n'est
jamais renvoyé). À chaque `patch tasks` et sur `held.request`, `sendHeld`
(`packages/cockpit/core/api.ts`) prend la plus ancienne d'un worktree dont l'agent est au repos
sans question (`heldDue`). `POST /api/held/cancel` la retire tant qu'aucun job
ne la tape.

Un avis discret (`quiet`, #1613 : une carte faite sans l'agent, mail, Asana ou
Slack fait par omac ou par l'utilisateur, action manuelle faite, sans champ
changé ni réponse) n'ouvre jamais de tour : `heldDue` et la file de la page
l'ignorent ; il part, groupé en une ligne `[omac] Since your last turn…`, avec
le prochain texte envoyé à l'agent (`withDigest` : message de l'utilisateur,
rapport de routine, autre message gardé) et passe `queued` → `delivered` quand
ce texte est parti (`heldQuietJoined`).

Le shell direct du chat (`shell_runs`, #816) et les photos des fichiers avant
chaque message (`packages/code/lib/checkpoint.sh`) : [PRIMITIVES.md](PRIMITIVES.md)
(`shell-run`, `checkpoint-restore`). Aucune décision ne lit ces photos.

## 4. La boucle

La passe est celle du Core (`packages/code/core/loopPass.ts`, #1379) : le worker `loop` la
lance dans son processus après `observe` (sans scheduler, `loop_tick` lance
`node packages/code/core/loopPass.ts`), sous `loop.lock` (le verrou des commandes
`omac loop`, repris après 900 s). `decideAll` (`packages/code/core/loop.ts`) décide d'abord
les lignes ni `done` ni `queued`, puis les `queued` (un créneau libéré sert
aussitôt), chacune par `decide`, fonction pure de `loop`, `tasks`, des issues,
de `github` et du dernier verdict de `qa_verdicts`. Une décision est une liste
d'opérations (`go`, `needs`, `update`, `say`, `forget`, `notify`, `phone`,
`refresh_prs`, `drop_review_pid`) et d'appels (`call`) aux actions, chacun suivi
des opérations de son code de sortie : `start`, `merge`, `clean`, `feedback` et
`review_send` sont les flows du cockpit et `pull` sa primitive ; `deliver`,
`gate`, `handoff`, `recap`, `checks`, `tests_ok`, `qa_why`, `review_lost`,
`is_omac`, les notifications et le résumé sont faits par le Core lui-même
(`CORE_ACTIONS`, `packages/code/core/loopPass.ts`), qui demande à la primitive `loop-do` ce que
disent git, GitHub et les réglages du projet (`projects`, `pr-target`,
`pr-merged`). Restent au bash, par `loop-do` : `blocked`, `review`, `qa`,
`qa_lost`, `merged`, `restart`, `pr-comment` et `needs` (son texte est aussi
celui de `omac loop status` et du Supervisor).
Une action qui ne répond pas selon le contrat arrête sa ligne pour la passe.
Les actions longues sont détachées : review et QA par le bash, avec leur pid ;
start, pull, nettoyage, recap et checks plus longs que 5 s continuent dans le
Core (la ligne attend, `2` ; un nettoyage aussi tant que l'agent, un message ou le worker le retient, et un worktree gardé rend `0`), la fin du recap et des checks gardée dans un
fichier pour la passe suivante quand le processus qui les a lancés est parti. La colonne `wait` dit ce qu'attend une ligne
immobile (`ci`, `github`, `agent`, `review`, `qa`, `slot`, `you`…) ; `machine:NOM` (#1203) : la machine où
la ligne démarrerait (`local` pour le VPS) est à sa limite d'agents ou pleine en mémoire, la ligne `queued`
reste en file et part à la première passe où la place revient (`machinePlaces`, `packages/code/core/machinePlaces.ts`) ;
une ligne sans machine imposée est placée par omac (#1204) et n'attend `machine:local` que si aucune machine n'a de place. Une reprise
ne merge pas deux fois (`pr-merge` répond `already`) et ne renvoie pas un
message noté (`say` passe avant l'action). Règles rejouées par
`tests/fixtures/loop/`.

**Entrées.** `loop-start` (`loop_enqueue`) ajoute des lignes `queued` avec le
`merge` demandé (`auto` en autopilote). Un Start avec `auto=on` inscrit sa
tâche `working`, `merge=auto` (`loop_autopilot_enroll`). La PR d'un lot avec
`batch-review` à `on` inscrit son numéro principal `queued`, `need=review`
(`batch-enroll`).

| De | Condition | Vers | Action |
| --- | --- | --- | --- |
| `queued` | arrêtée, quota (`usage_blocked`) ou budget | `queued` (`wait`) | — |
| `queued` | la tâche existe déjà | `shipped`, `merged` ou `working` (adoptée) | — |
| `queued` | sous `parallel` (1 en `serial`/`dependent`) | `working` (sinon `needs/start`) | le flow `start` du Core (`startRow`, `packages/code/core/loopPass.ts`, avec `handoff.md` en `dependent`), sur la machine que choisit `startMachine` |
| `working`, `fixing` | pas de tâche après 600 s ; `held=setup` ; agent bloqué ; question ; pas de tour fini après 300 s | `needs/start`, `/setup`, `/prompt`, `/question`, `/stalled` | — |
| `working`, `fixing` | rapport `done`/`needs_review` : rien de commité · tests rouges · sinon | `needs/nocommit` · `needs/tests` · `review` (ou `ship` après `fixing/ship`) | — |
| `working`, `fixing` | rapport `blocked` | `needs/question` | — |
| `working`, `fixing` | sans rapport | livraison demandée (projet GitHub, sinon `needs/report`) ; rien à livrer : `needs/report` 45 s après la fin du tour | `askDelivery` (`packages/code/core/deliver.ts`), la demande que le serveur fait job `deliver` |
| `review` | `review=off`, ou `omac loop approve` | `qa` si `qa=on`, sinon `ship` | — |
| `review` | revue pas lancée · pid mort | `review` · relancée une fois, puis suite | `loop_do_review` (détaché) ; le relecteur finit par `omac loop approve\|feedback\|hold` |
| `review` | `hold` · renvoi en autopilote (moins de `OMAC_AUTOPILOT_REVIEW_TRIES`) · au-delà | `needs/hold` · `fixing/review` · `needs/review` | `review_send` (flow `feedback`) |
| `qa` | run pas lancé · mort | `qa` · relancé une fois, puis `needs/qa` | `loop_do_qa` (`omac qa run` détaché ; un run du cockpit en cours est suivi) |
| `qa` | verdict d'un autre head | `qa` relancée | `qa_runs` lie run, head et empreinte (#1009) |
| `qa` | `pass` du head courant (ou `OMAC_QA_DRY_RUN`) · `back` la première fois · sinon | `ship` · `fixing/qa` · `needs/qa` | flow `feedback` · pourquoi gardé par la passe (`qa_why`, `packages/code/core/loopPass.ts`) |
| `ship` | rien de commité · PR et rien à pousser · moins de 45 s · sinon | `needs/nocommit` · `shipped` · `ship` · `fixing/ship` puis `needs/ship` | `refresh_prs` ; flow `feedback` (prompt `loop-push`) |
| `shipped`, `ready` | agent `working` ou commits non poussés (45 s) | `fixing/ship` | — |
| `shipped` | CI rouge (sauf sans CI, ou jamais lancée : `not_required`, #1318) : 2 essais · puis | `fixing/ship` · `needs/ci` (`needs/regressed` si déjà sortie) | flow `feedback` |
| `shipped` | conflit | `fixing/ship`, puis `needs/conflict` | prompt `loop-conflict` |
| `shipped` | `canMerge` accepte (head attendu, CI verte ou non requise, ni brouillon ni revue bloquante, pas de conflit, lecture de moins de 300 s) | `ready` | — |
| `shipped` | aucun check depuis 120 s, ou CI `unknown`, dans un dépôt qui en lance | `needs/nochecks`, `needs/ci_unknown` | — |
| `shipped` | brouillon ou revue demandée · donnée périmée | `shipped` (`wait=you` · `github`) | `refresh_prs` |
| `ready` | un critère de `canMerge` a changé | `shipped` | — |
| `ready` | `merge=0` | `ready`, notifié | notification, Web Push |
| `ready` | `merge=1` | `merged` si relue `MERGED` ; fusion seulement demandée (code 6) : `wait=merging` ; head bougé (code 7) : `shipped` ; sinon `needs/merge` | flow `merge` |
| `ready` | `merge=auto` | barrière, puis comme `merge=1` ; `needs/base`, `needs/sensitive` (`OMAC_AUTOPILOT_HOLD`, `.omac-hold`) | barrière de la passe (`gate`, `packages/code/core/loopPass.ts`) |
| `ready` | `merge=auto` et note `took-over` (tu as écrit à l'agent, #1068) | `needs/takeover` | — ; `loop-autopilot` rend la main |
| toute | tâche absente, PR connue | `merged` seulement si `prs` dit cette PR `merged` ; `needs/unmerged` si fermée ; sinon `wait=github` | `refresh_prs` |
| `shipped`, `ready`, `needs` | tâche en `cleanup` | `merged` | — |
| `merged` | — | `merged` | recap en autopilote, primitive `pull` (sinon `needs/pull`), handoff en `dependent`, checks du projet (`packages/code/core/loopPass.ts`, 30 min au plus chacun : au-delà, arrêtés avec tout ce qu'ils ont lancé et « timed out » dans leur journal), puis flow `clean` → `done` (sinon `needs/checks`, `needs/clean`) ; redémarrage (`loop-do restart`) si c'est omac |
| `needs/ci`, `/hold`, `/review` | le head n'est plus celui de l'arrêt (`back = head:<sha>`) | `shipped` ou `review` | — |
| `needs` | issue fermée hors de la boucle, liste des issues relue après | `done` (ou `needs/closed` s'il reste du travail non livré ; un `needs/clean` dont le worktree est encore là y reste, #1429) | — |
| `needs` | agent de nouveau `working` | l'étape de `back` | — |
| `needs/X` | `omac loop retry N` (ou `loop-start N`) | l'étape qui reprend X | `loop_retry_locked` |
| sans PR | `omac loop requeue N`, primitive `loop-requeue` | `queued`, agent arrêté, worktree enlevé (refus s'il a du travail) | `loop_requeue_locked` |
| (toutes) | toutes `done` ou `needs` | — | résumé de la passe (`summary`, `packages/code/core/loopPass.ts`) : notification et message dans la boîte |

Les commandes, sous `loop.lock` (`loop_locked`) : `loop_start`, `loop_stop`
(`stopped=1`), `loop_clear`, `loop_approve`, `loop_retry`,
`loop_give_autopilot` ; `loop_feedback` hors verrou.

## 5. La passe du scheduler

`Scheduler` (`packages/base/core/scheduler.ts`, lancé par `omac serve`, coupé par
`OMAC_SCHEDULER=off`) découpe la passe en workers, un propriétaire chacun, lancés
sur un événement et sur un filet (`scheduler_tasks.every_seconds`), jamais deux
fois à la fois. `agents`/`observe` et `loop` ont chacun leur file. Un worker dont
l'entrée (`INPUTS`, `packages/base/core/tickInput.ts`) n'a pas bougé saute le filet. `omac
tick NOM` (`cmd_tick`, `packages/code/lib/watch.sh`) lance sa partie bash.

| Worker | Déclencheur | Filet | Fait | Écrit |
| --- | --- | --- | --- | --- |
| `agents` | démarrage ; un fichier de `agents/` change | 3 s | `watch_head` : `anomaly_beat_check`, agents lus (tmux et workers), `watch_agents` | `agent-since`, `agents.snapshot` |
| `observe` | fin d'`agents` ; une branche bouge (`branchesMoved`) | 3 s, repos de 15 s | §1 | `tasks`, `task-facts`, `checkouts`, `queue` ; puis `front_sync`, `restore_record`, `watch_attention_notify`, `needs-you.count`, `watch.beat` |
| `loop` | fin d'`observe` | 3 s | §4 | `loop` |
| `ports` | — | 300 s | `state_ports --fetch`, `state_projects` | `listeners.tsv`, `projects.tsv` |
| `net` | — | 300 s, `slow` une fois sur cinq | `state_net` (§6) | `backlog`, `reviews`, `pr-needs`, `ci-fixes` |
| `relay` | `github.synced` | 5 s si plus récent que `github.seen` | `state_net relay` | idem, `github.seen` |
| `updates` | — | 300 s | `update_tick`, `agents_tick` | `update.json` |
| `quotas` | — | 300 s | `usage_tick`, `usage_watch`, `pool_watch` | `usage/`, `usage-warnings.tsv` |
| `maintenance` | — | 300 s | `orchestrator_ensure`, `state_admins`, `budget_tick`, `stack_tick`, `stack_idle_tick`, `idle_tick`, `envstack_sweep`, `agent_start_settle`, `test_account_sweep`, `agent_browser_sweep`, purges | `stack-held`, `agent-starting`, `asleep`, `budget/`, `admins.tsv` |
| `health` | — | 300 s | `anomaly_tick_detached` | `anomalies`, `anomaly-relays.tsv` |

Chaque worker tient sa ligne de `scheduler_tasks` (124 = délai dépassé) et
`scheduler/<worker>.log` ; un délai dépassé tue son groupe de processus,
s'inscrit dans `scheduler-timeouts.tsv` (heure, worker, délai, niveau de pression
mémoire, charge, détail : le niveau de macOS, ou sous Linux celui que donnent PSI et le
swap pendant le run, #1511) et ouvre l'anomalie `worker-timeout`, jamais relayée au
niveau 4 (machine saturée). `observe` écrit dans son journal une ligne avant chaque
lecture (`observe: +Ns étape`), que l'anomalie cite comme dernière étape.
`scheduler.beat` est touché toutes les 3 s ; `omac watch` n'est qu'une façade
qui dit quand il manque (`watch_core_schedules`). Chaque changement de `tasks`
lance aussi `passDecisions` et `passEvents` (§10).

## 6. La synchro GitHub

`GithubSync` (`packages/code/core/sync.ts`) lit GitHub en GraphQL, **compte par compte**
(chacun ses horloges, sa passe, sa publication). Tout de suite sur
`github.request` ; une seule PR sur `request({ root, number })` (la suite d'un
merge) ; une passe courte toutes les 30 s des seules PR dont la CI tourne ou
dont l'état est inconnu ; une passe complète toutes les 2 min. Le `rateLimit`
arrête les passes courtes sous 25 % du quota et tout sous deux passes
complètes (#763). Les écritures restent sur `gh`.

| Étape | Décideur | Écrit |
| --- | --- | --- |
| Cibles | `omac github targets` (`github_targets`) | — |
| Requête | `askAccount`, `buildQuery` (`packages/code/core/github.ts`) | — |
| Rangement | `storeRepo`, `storeWaiting` | `repos`, `prs` (par dépôt et numéro), `checks`, `ci_results` (résultat final d'une tentative, jamais réécrit), `issues` |
| Fusion confirmée | `settleMerged` (après `pr-merge`) | `prs.state = merged`, avant le `pull` |
| Caches | `exportRepo` | `prs-state-<slug>.tsv` (toutes les PR du dépôt, une génération), `prs-full-`, `prs-`, `reviews-`, `issues-`, `base-ci-<slug>.tsv`, `issue-versions-<slug>.tsv` ; `prs-merged-`, `prs-closed-<slug>.txt` (unions) |
| État | `exportStatus` ; `syncAttempt`, `syncResult` | `github.tsv` ; `sync_resources` (tentative, succès et erreur séparés : une panne ne rajeunit rien) |
| Fin | `GithubSync.publish` | `github.synced` si un fichier a changé |

Côté bash, `state_net` reconstruit ce qui dépend des caches : `watch_prs`,
`state_backlog`, `state_reviews` (en `slow`, aussi `state_purge`), projet par
projet (`state_relay`, #1733). Les entrées de tous les projets sont lues d'un
coup (un `stat` du `.git` et des réglages, un `cksum` des caches, que la synchro
touche même inchangés, une lecture des listes Next, des groupes et de
`ci-fixes`) ; un projet dont rien n'a bougé redonne ses lignes de la passe
d'avant (`relay-<slug>.key` et `.out`) sans rien relancer, sauf si `pr-needs` a
perdu un de ses besoins : il est alors relu, et le nouveau est dit.
`issue_list --fresh` (primitive `backlog-sync`) et `review_list --fresh`
réécrivent aussi des caches : la dernière écriture gagne.

## 7. Dépendances implicites d'ordre

| Chaîne | Conséquence |
| --- | --- |
| `github.request` → (≤ 1 s) passe du Core → `github.synced` → (≤ 5 s) `relay` → `github.seen` | une carte change d'étape quelques secondes après `ship`, `merge`, `clean` |
| `relay` ne touche `github.seen` qu'avec `net.lock` | pendant une passe lente, le relais attend la suivante |
| `observe` lit les caches du début de sa passe ; `net` tourne à part | `tasks` peut avoir une passe de retard sur `backlog` et `reviews` |
| `loop` après `observe` | la boucle décide sur les tâches de cette passe ; ses actions n'apparaissent qu'à la suivante |
| `loop.refresh` | au plus une relecture de GitHub demandée par la boucle toutes les 30 s |
| `loop.lock` (900 s) | la passe saute la boucle si une commande la tient ; une commande attend 30 s |
| `observe.lock` (300 s) | une lecture des faits quand une autre tourne ne lit rien et échoue ; le scheduler repasse 3 s plus tard |
| clé de `observe-<slug>.key` | un changement qu'elle ne voit pas (un fichier hors de sa liste) attend au plus 300 s |
| `prs-merged`/`prs-closed` ne connaissent que des noms | lus seulement sans `prs-state-<slug>.tsv` |
| `followCi` suit `patch tasks` | le job `ci` naît une passe après le cache |

## 8. Les fichiers du dossier d'état

**Une seule copie.** Un domaine (`CANONICAL`, `HEADLESS` de `packages/base/core/store.ts`) a
ses lignes dans `omac.db` (`state_rows`), seule copie (#1378) : aucun fichier
n'en est réécrit, le bash le lit par `state_rows DOMAIN` (`sqlite3` en lecture
seule). Le bash donne ses lignes par `state_put DOMAIN` (→ `node packages/base/core/put.ts`),
le Core par son seul écrivain. Une collecte prend une séquence au départ
(`beginCollect`, `OMAC_COLLECT_SEQ` ; hors du scheduler, sans séquence) : une
plus ancienne qu'une déjà appliquée est refusée dans la transaction (`applyRows`,
#1010), pour qu'une collecte lente n'écrase pas ce que la voie rapide (`patchRow`)
a écrit entre-temps. La révision (`state_puts.rev`) est le tampon de fraîcheur du
cockpit et des empreintes du scheduler. Une collecte qui n'a pas pu lire un projet
ne supprime pas ses tâches (`stale: 1`). `omac serve` supprime au démarrage les
anciens fichiers projetés (`removeProjections`). `github.request` est le seul
signal du bash vers le Core.

| Domaine | Écrivain | Lecteurs |
| --- | --- | --- |
| `tasks`, `queue`, `task-facts`, `checkouts` | `packages/code/core/observe.ts` | Core, `omac state`, la boucle, `packages/code/core/digest.ts` |
| `backlog`, `reviews` | `state_backlog`, `state_reviews` → `state_put` | Core, `omac state` |
| `loop` | `packages/code/core/loopPass.ts` ; commandes `loop_*` → `state_put` | Core, `omac loop status` |
| `next-<label>` | `state_next_edit` (primitive `next`) | `state_backlog`, `loop_next_numbers` |
| `agent-since`, `agent-seen` | `watch_agents` ; `agentSeen` | observe |
| `attention-told`, `pr-needs`, `ci-fixes` | `watch_attention_notify` ; `watch_prs`, `sendRemoteFixes` | les mêmes |
| `stack-held`, `agent-starting` | `packages/code/lib/stack.sh`, `agent_start_*` (`packages/code/lib/starting.sh`) | observe (`held`) |
| `parked`, `asleep` | `packages/code/core/parked.ts`, `packages/code/core/asleep.ts` | observe, `decide` |
| `remote-tasks` | `packages/workers/core/workers.ts` (`projectRemoteTasks`) | observe, livraison, `pr-open` |
| `batches` | `packages/code/core/batches.ts` (`projectBatches`) | observe |
| `anomalies` | `anomaly_raise`, `anomaly_clear` | `omac anomalies` |
| `project-settings.tsv` | `packages/base/core/projectSettings.ts` | `project_declared`, `project_setting` (`packages/code/lib/project.sh`) |

| Classe | Fichiers |
| --- | --- |
| Contrat externe (lu hors du bash) | `projects.tsv`, `usage-warnings.tsv`, `update.json`, `github.tsv`, `watch.beat`, `proof/<dir>/` (`report.json`, `reports.jsonl`, `delivery.json`, captures), `agents/<nom>` (statut `status epoch session turn seq source`, `.ask`, `.prompt`, `.session`), `activity/`, `transcripts/`, `stream/<nom>/`, `claude-hooks-*.json`, `serve.*`, `quick-replies`, `cockpit.view`, `supervise.tsv`, `jobs-running` |
| Réglage | kv de `project_kv_set` (`project-env`, `project-agent`, `issue-agent`, `issue-mode-*`, `start-mode`, `free-title`, `metier`, `agent-connectors`, `claude-effort`, `stack-wait`…), `.env.qa-<slug>`, `env-validated.tsv` (copie d'`env_validations`) |
| Primitive | `shell/<id>/`, `loop-checks-*`, `qa-<slug>.pid`, `recaps/`, `orchestrator-*` (kv, documents, carnet `orchestrator-notes-<slug>.md`, le slug du chemin du projet et non de son nom depuis #1521, renommés une fois au démarrage du serveur par `packages/code/core/projectKeys.ts`), `restore.tsv`, `agent-errors-*`, `token-burn-*`, `prompts/`, `drafts/`, `attachments/`, `uploads/`, `~/.omac/tmp/<projet>/…` (le `TMPDIR` d'un agent), `update-before`, `pool-connect.ID`, `budget/` |
| Cache | `prs-*`, `issues-*`, `reviews-*`, `base-ci-*`, `issue-versions-*`, `worktree-git-<slug>.tsv`, `observe-<slug>.key`, `observe-<slug>.facts`, `listeners.tsv`, `admins.tsv`, `agents.snapshot`, `agents.json`, `usage/`, `front-*`, `ports/`, `env/`, `env-repo/`, `memory/<slug>/`, `claude-connectors-*`, horodatages (`*.fetched`, `usage.*`, `loop.refresh`) |
| Verrou, signal | `*.lock`, `omac.moving`, `watch.pid`, `serve.pid`, `github.request`, `github.synced`, `github.seen`, `github.beat`, `held.request`, `scheduler.beat`, `watch.gap`, `flows-unsafe`, `deliver/*.request` |
| Journal | `notify.log`, `sent.tsv`, `interventions.tsv`, `anomaly-relays.tsv`, `actions.tsv`, `action-follows.tsv`, `stale-events.tsv`, `pool.tsv`, `budget-history.tsv`, `scheduler/`, `scheduler-timeouts.tsv`, `serve.log`, `deps/` |
| Core seul | `omac.db`, `webpush.*`, `decisions.key`, `artifacts/` |

`state_purge` efface les caches d'un projet disparu, les temporaires
abandonnés et les `proof/` orphelins.

## 9. Les tables d'`omac.db`

Le schéma est dans `packages/base/migrations/NNN.sql`. Une table a un seul écrivain ;
un module « seul écrivain » est le seul à l'ouvrir en écriture.

| Tables | Seul écrivain | Ce qu'elles gardent |
| --- | --- | --- |
| `state_rows`, `state_puts`, `transitions` | `packages/base/core/store.ts` (par `packages/base/core/put.ts`, `syncTable`, `transition`) | les domaines du §8, leurs révisions et séquences, chaque changement d'un champ suivi (`TRACKED`) avec `source`, `task`, `session`, `pr`, l'action… |
| `jobs` | `packages/base/core/jobs.ts` | les jobs du cockpit |
| `follows` | `packages/code/core/flows.ts` | les suites d'un flow |
| `actions`, `action_keys` | `packages/base/core/timings.ts` | les actions mesurées (30 jours), les réponses des clés d'idempotence (24 h) |
| `reservations` | `packages/code/core/reserve.ts` | §3 |
| `held_messages` | `packages/agents/core/held.ts` | §3 |
| `shell_runs` | `packages/agents/core/shell.ts` | le shell direct du chat |
| `test_runs` | `packages/code/core/testRuns.ts` | le bouton Tester |
| `repos`, `prs`, `checks`, `ci_results`, `issues`, `sync_resources` | `packages/code/core/github.ts` | §6 |
| `scheduler_tasks` | `packages/base/core/scheduler.ts` | §5 |
| `issue_groups` | `packages/code/core/issueGroups.ts` (réservation), `packages/code/core/batches.ts` (état d'un élément de lot) | §12 |
| `qa_runs`, `qa_verdicts` | `packages/code/core/qa.ts` | un run QA (head, empreinte), son verdict |
| `qa_contracts` | `packages/code/core/contract.ts` | le contrat d'acceptation d'un worktree (`written`, `agreed`, `blocked`) |
| `qa_outcomes` | `packages/code/core/calibration.ts` | ce qui a été fait d'un verdict |
| `recaps` | `packages/code/core/recap.ts` | le bilan d'une tâche mergée en autopilote |
| `orchestrator_digests` | `packages/code/core/digest.ts` | §10 |
| `agent_facts` | `packages/conversation/core/facts.ts` | §10 |
| `companion_said`, `user_decisions`, `decision_points`, `decision_asked` | `packages/conversation/core/decisions.ts` | §10 |
| `task_events` | `packages/code/core/events.ts` | §10 |
| `watches` | `packages/code/core/watches.ts` | §10 |
| `checklist_lines`, `checklist_sessions` | `packages/code/core/checklist.ts` | les lignes « À faire » d'un projet (`todo`, `running`, `done`), les sessions à qui elles ont été confiées (#2108) ; le lien d'une tâche d'Asana confiée (`source`, `outside_id`, `closed_at` : fermée aussi là-bas, #2109) |
| `night_tests` | `packages/code/core/nightTests.ts` | la passe `night` du scheduler : une ligne par nuit lancée, son code, l'issue de réparation d'une nuit rouge (#1496) |
| `agent_proposals` | `packages/conversation/core/agentProposals.ts` | §10 |
| `inbox_messages` | `packages/conversation/core/inbox.ts` (`packages/conversation/core/lessons.ts` y lie la carte d'une leçon) | la boîte de réception (`read_at`, `archived_at`) |
| `feed_marks` | `packages/conversation/core/feed.ts` | les marques du fil À traiter (#1540) : `snoozed_until` (Plus tard, remis à zéro par la passe `feed` à l'heure dite, `woken_at`), `dismissed_at` (Écarter), `vote` (pouces) |
| `artifacts`, `artifact_versions` | `packages/conversation/core/artifacts.ts` | les artefacts versionnés, octets sous `artifacts/` |
| `lessons` | `packages/conversation/core/lessons.ts` | §13 ; dans un dossier de projet, `lessons.md` dit lesquelles sont actives (#1524) |
| `lesson_tidies` | `packages/conversation/core/lessonsProposal.ts` | la dernière demande de ménage des leçons de chaque projet (#2086) |
| `routines`, `routine_runs`, `routine_files` | `packages/conversation/core/routines.ts` | §13 ; dans un dossier de projet, `routines/<nom>.md` fait foi, `routines.file` le nomme, `routine_files` garde son empreinte (#1524, [PROJECTS.md](PROJECTS.md)) |
| `task_commands` | `packages/agents/core/commands.ts` | les commandes Bash d'un agent, masquées (500 par tâche, 30 jours) |
| `workers`, `task_leases`, `worker_orders` | `packages/workers/core/workers.ts` | §11 |
| `worker_starts` | `packages/code/core/workerStarts.ts` | §11 |
| `worker_events` | `packages/workers/core/relay.ts` | §11 |
| `project_settings` | `packages/base/core/projectSettings.ts` | les réglages d'un projet ([PROJECTS.md](PROJECTS.md)) |
| `project_resources` | `packages/base/core/projectResources.ts` | les ressources d'un projet : dépôts, Asana, client, fichiers, `repo` le dépôt d'une ressource ([PROJECTS.md](PROJECTS.md)) ; suivent `project_settings` par déclencheurs |
| `project_files` | `packages/base/core/projectFile.ts` | l'empreinte du `project.yml` d'un dossier de projet lu ou écrit en dernier, et pourquoi il a été refusé ([PROJECTS.md](PROJECTS.md)) ; suit `project_settings` par déclencheur |
| `project_meta`, `project_repos` | `packages/base/core/projects.ts` | ce que seul git dit de chaque dépôt (la vue Projets) |
| `project_colors` | `packages/base/core/projectColors.ts` | la case de palette de chaque projet et son icône (#2011, un nom de `projectIcons.ts`), rangées sous son chemin (#1521) |
| `workspaces` | `packages/base/core/workspaces.ts` | les workspaces : nom, couleur, icône, valeurs par défaut de leurs projets, téléphone ([WORKSPACES.md](WORKSPACES.md), #1679) |
| `env_validations` | `packages/code/core/envtrust.ts` | le `.omac.yml` validé ([ENVIRONMENTS.md](ENVIRONMENTS.md)) |
| `health_samples`, `health_hours` | `packages/base/core/healthHistory.ts` | la consommation par minute, résumée par heure |
| `usage_agents`, `usage_status` | `packages/agents/core/usage.ts` | l'usage des agents |
| `look` | `packages/base/core/actions.ts` | l'apparence du cockpit |
| `proposal_dismissals` | `packages/code/core/proposals.ts` | les propositions écartées |
| `objectives`, `objective_decisions`, `objective_evidence`, `harness_experiments`, `harness_tasks` | aucun | vides, restes de fonctions retirées (`docs/LEGACY.md`) |

## 10. Ce que l'orchestrateur et le compagnon apprennent

**Le digest** (`packages/code/core/digest.ts`, #939) : ton texte suivant à l'orchestrateur
porte `[omac] Since your last message, without you: …`, tiré de `transitions`
seules : chaque tâche dite en clair (`stateSaid`), puis checkout, version en
service, issues, Next, boucle, anomalies ; les tâches qui changent un même
fichier (`packages/code/core/overlap.ts`) ; les faits d'agents pas encore dits
(`agent_facts`, écrits par l'outil MCP `note_orchestrator`, 3 par tour).

**Les décisions relayées** (`packages/conversation/core/decisions.ts`, [COCKPIT.md](COCKPIT.md#le-compagnon-point-de-validation-unique)) :
`companion_said` garde tes textes au compagnon, signés (HMAC, `decisions.key`) ;
`relay_decision` n'en croit que les signés et écrit `user_decisions` (`decided_by = 'companion'`) ;
un clic sur la carte d'un point dans le chat du compagnon (`decideOnCard`, `POST /api/decisions/answer`, #1513)
l'écrit sans citation (`decided_by = 'user'`). `decision_asked.opinion` garde l'avis du compagnon (`decision_opinion`), `decision_asked.feedback` sa correction d'un plan.
`decision_points` note chaque point qui t'attend (`passDecisions`) : 60 s après
le premier non dit, un message au compagnon (`held_messages`, `told_at`).

`task_events` (`passEvents`) : PR ouverte, conflit, CI rouge, arrêt sans
livrer ; même délai, un message au compagnon, sans ceux qu'une veille couvre (marqués dits). `watches`
(#1638, `passEvents`) : une veille `active` passe une fois à `fired` (`fired_at`, `path`, `fired_text`) quand son
événement tient sur l'état des tâches, ou à `removed` à la main ; close depuis une semaine, effacée.
`agent_proposals` (#1469, le `POST`
du compagnon de #1421 compris) : une proposition reste `pending` jusqu'à ta
réponse, qui la passe une fois à `refused`, ou à `accepted` (`modified` si tu as
changé ses champs) puis `done`/`failed` une fois exécutée. Une exécution coupée par un arrêt
d'omac est réglée au démarrage suivant (`settleInterrupted`, #1988) : `done` ou `failed` sur preuve,
exécutée si elle ne l'a sûrement pas été, sinon `failed` avec `undecided` dans `progress`, que tu réessaies ou écartes. Une proposition du tri entrant
(#1505) porte son élément (`item_id`) : une nouvelle sur le même élément passe celle qui attend
encore à `replaced`, sans rien exécuter. Un élément de `triage_items` est `new` au sondage (et
de nouveau quand son dernier message change), puis `prepared` (réglé ou proposé par la
préparation, ou laissé par un run réussi) ou `failed` (run en échec, repris au run suivant).
Un signal de `triage_signals` (#1509, écrit au sondage) naît `proposed` (série de refus ou de
reclassements, sa leçon proposée aussitôt) ou `brief` (série de modifications d'un champ, montrée à
la préparation), qui passe `briefed` au run réussi suivant de la préparation ; il ne change plus ensuite.

## 11. Workers de tâches

Le détail : [WORKERS.md](WORKERS.md). `packages/workers/core/workers.ts` est le seul écrivain de
`workers`, `task_leases` et `worker_orders` ; `packages/workers/core/relay.ts`, de
`worker_events`.

| `task_leases.state` | Vers | Quand |
| --- | --- | --- |
| `waiting` | `live` | `task-start` réussi (`complete`) ; un échec libère le bail et, si aucun job n'attendait la réponse, devient une fin de tâche (`worker_starts`, #2119) |
| `waiting` | `released` | démarrage annulé (`cancelStart`) : par l'utilisateur, ou l'issue fermée depuis la demande (`ageLeases`) |
| `live` | `silent` → `lost` | 60 s puis 600 s sans heartbeat (`ageLeases`, tic de 10 s) |
| `silent`, `lost`, `waited` | `live` | un heartbeat |
| `lost`, `waited` | `waited`, `moved`, `abandoned`, `waiting` ailleurs | le verbe `worker-lost` seul (`waitLease`, `moveLease` : époque + 1, ordres en attente clos, `agent-stop` envoyé à l'ancien worker) |
| tout bail | `released` | `worktree-remove` réussi, ou PR de la branche fermée une fois le bail silencieux |

Une ligne distante au bail `silent`, `lost` ou `waited` a `held=worker-<état>` ;
`decide` n'agit sur aucune. `worker_orders.state` : `pending` → `done` (refusé
si le worker, l'état ou l'époque diffèrent ; un échec est renvoyé sous
`<id>#2`…) ; `sent_at` dit quand un `task-start` a été donné à son worker
(`sendOrders`, #1999) : jusqu'à sa réponse, aucune mise à jour n'y part. Un lot d'événements (`acceptBatch`) d'un autre worker, d'une autre
époque ou déjà vu est refusé ; le Core en écrit les fichiers de la tâche aux
formats d'une tâche locale, et la mémoire du projet (`applyMemoryFact`).

## 12. Groupes et lots d'issues

`issue_groups` : une ligne par membre (`root`, `number`), le premier numéro,
la branche et le worktree communs ; `reserveGroup` (`packages/code/core/issueGroups.ts`)
réserve tous les membres en une transaction, refuse un recouvrement.

Un lot est un groupe `kind='batch'` ([BATCH.md](BATCH.md)). `packages/code/core/batches.ts`
seul écrit ses colonnes (`state`, `after`, `base`, `head`, `summary`,
`question`, `answer`, `at`) par `transition`, puis le domaine `batches`.

| De | Événement | Vers |
| --- | --- | --- |
| — | `batch-start` réserve ; `batch-item add` | `todo` |
| `todo` | `nextItem` : premier par `position` dont les `after` sont `done` | `doing` (`base` = HEAD) |
| `doing` | arrêt de l'agent, commit et push réussis (`batch-advance`) | `done` (`head`, `summary`) |
| `doing` | question ou rapport `blocked` ; deuxième refus de suite ; arrêt sans changement | `blocked` (`question`, travail mis de côté par `batch-wip save`) |
| `doing` | `batch-item stop` | `todo` |
| `blocked` | `batch-item answer` | `todo` (`answer` gardé) |
| `blocked` (le dernier, aucun `doing`) | arrêt de l'agent à qui tu as répondu dans sa session | `doing` (`resume`, flow `deliver`) |
| `blocked`, `skipped` | `batch-item retry` | `todo` |
| `todo`, `blocked` | `batch-item skip`, `ship-blocked` | `skipped` |
| `todo` | `batch-item move` | `todo` (nouvelle `position`) |

`done` est terminal ; un seul élément est `doing`. L'état du lot se déduit
(`batchState`) : `shipped` avec une PR, `running`, `ready` (tout `done` ou
`skipped`), sinon `waiting`. Un élément `blocked` met la tâche du lot en `toi`.

## 13. Leçons et routines

`lessons.state` (`packages/conversation/core/lessons.ts`) : `proposed` (`proposeLesson`, avec sa
carte dans la boîte) → `active` (`acceptLesson` ; refusée sur un motif de
secret, jamais pour la place, #2086) ou `refused` (gardée contre une
nouvelle proposition) ; `active` ↔ `archived`, à la main ou par la carte de ménage
(`lessonsProposal.ts`). Seules les `active` entrent dans les briefs (`injectLessons`), les
dernières acceptées d'abord, dans la limite de 8000 octets.

`routine_runs.status` (`packages/conversation/core/routines.ts`) : `running` (`startRun`, l'échéance
avance) → `ok` ou `error` (`finishRun`, message dans la boîte, ou `said` quand son handler n'en laisse pas ; `lostRuns` au
redémarrage) ; `running` → `waiting` quand le budget retient (`holdRun`,
`omac routine run` sort en 75) → `running` au battement suivant. Une routine en
pause (`active = 0`) n'est jamais échue. Une chaîne (#1582, `packages/conversation/core/chain.ts`) n'ouvre un run
(`running`) que si sa passe trouve des éléments neufs ; sinon seul
`routines.last_pass` est écrit. Ses `source_items` passés (`routine_runs.items`)
reçoivent `taken_at` quand le run finit `ok`, sortie comprise.
