# Les verbes du cockpit (#349, #546, #1382)

Ce document fige l'interface de `POST /api/act`. `VERBS` de `packages/base/core/actions.ts`
en déclare 71 : les 70 décrits ici, un par section, et `edit` (voir « Hors de
la liste testée »). La référence exécutable est `VERB_CASES` de
`tests/serve_test.py` (70 cas, un test boîte noire par verbe, sans importer le
serveur) ; `DECIDED` y rejoue les verbes décidés par le Core, primitive par
primitive. `test_docs_verbs_lists_every_verb_once` vérifie que chaque verbe de
`VERB_CASES` a ici sa section `` ### `verbe` `` et sa ligne « Signature ».
Les Réglages ont leurs propres verbes, 51 dans `SETTING_VERBS` (`packages/base/core/actions.ts`),
par `POST /api/settings` : ils ne sont pas décrits ici.

## Entrée, validation et réponses communes

`POST /api/act {"verb": "VERB", "args": ["ARG", …]}`, authentifié par bearer,
valide les arguments contre l'état (`boardValue`, `packages/base/core/actions.ts`), puis
l'exécute par le chemin que donne « Qui exécute chaque verbe (#1382) ». Un verbe qui
reste sur le bash lance exactement :

```text
omac dashboard --act board "VERB\tARG…"
```

Ici `\t` est un vrai caractère tabulation. Un `text` remplace chaque tabulation
par deux espaces (sauf pour `shell`) ; ses retours à la ligne restent permis.
Les signatures emploient `?` pour un argument facultatif ; omettre n'est pas
nécessairement équivalent à fournir `""`. Un champ vide reste un champ vide, à
sa place : `a\t\tb` a trois champs. Le shell les découpe par `board_fields`
(`packages/code/lib/board.sh`).

`thread` (facultatif, #2001) : l'identifiant du fil du compagnon où un texte (`feedback` du chat, `reply`) est écrit ;
absent, le Core le rattache par sa citation. Sans effet quand les fils ne tournent pas à part.

`key` (facultatif, #543) : 8 à 64 lettres, chiffres, `-` ou `_`, sinon
`400 key: 8 to 64 letters, digits, - or _`. La même clé renvoie la réponse de
la première fois (le même job pour un verbe long) sans relancer `omac` : une
seconde demande pendant que la première tourne l'attend, une plus tardive reçoit
la réponse gardée 24 h (`action_keys` dans `omac.db`). Un refus (400) ou une
carte occupée (409) ne sont pas gardés ; une lecture ne l'est jamais. Le front
en tire une par action et ne la renvoie qu'une fois, quand le réseau a perdu la
réponse (`sendAction`, `packages/cockpit/web/src/api.ts`). Chaque action a aussi un identifiant
passé à `omac` et aux primitives dans `OMAC_ACTION_ID` (#541).

Un événement SSE `patch` part après l'écriture de ce qu'il annonce (transaction
de `syncTable`, `packages/base/core/store.ts`), et un job est écrit en base avant l'événement
`jobs`. Juste après un `patch`, `/api/state` montre donc au moins cet état.

### Types des arguments

- `TARGET` : une valeur `agent` ou `pane` non vide de `tasks`.
- `PATH` : un `path` de `tasks`, main compris.
- `WORKTREE` : un `path` de `tasks` dont `main != "1"`.
- `ROOT` : un `root` des tables `tasks`, `backlog`, `reviews`, `queue`, `loop`,
  `usage-warnings`, `github` ou `projects`.
- `UPDATE` : un `update.agents[].name` (CLI dont une mise à jour est proposée).
- `NUMBER` : des chiffres ASCII ; l'existence du numéro n'est pas contrôlée.
- `NUMBERS` : `-`, ou 1 à 50 nombres séparés par une espace.
- `AFTER` : vide, `-`, ou des paires `N:M` séparées par une espace.
- `EPOCH` : 1 à 12 chiffres. `SHA` : 7 à 40 caractères hexadécimaux.
  `POOLID` : l'id d'un compte du pool.
- `NAME` : `-`, ou 1 à 40 caractères après trim, sans tabulation, CR ou LF ;
  un nom vide ou blanc est refusé.
- `KEYS` : au moins un mot ; chaque mot a 1 à 12 caractères `[A-Za-z0-9-]`.
- `TEXT` : 20 000 caractères au plus. `PROMPT` : non vide, 20 000 caractères,
  passé en base64 au flow (comme le `TEXT` de `shell`).
- `FILE` (`edit` seul) : un fichier sous un dossier `omac-mcp-*` du `TMPDIR`.
- Les autres mots (`ENV`, `AGENT`, `BASE`, `MODE`, `NOTE`, `KEEP`, `MODEL`,
  `MACHINE`, `HEAD`…) : 0 à 200 caractères, sans tabulation, CR ou LF. Leur
  existence n'est pas validée par HTTP.
- Choix exacts (`CHOICES`) : `METHOD = ""|merge|rebase|squash`,
  `COLUMN = mine|next|rest`, `KIND = issue|pr`, `FORCE = ""|force`,
  `CAPTURE = ""|capture`, `REASON = ""|completed|not planned`,
  `DIRECTION = -1|1`, `DECISION = cancel|fix|show|start`,
  `CHOICE = cancel|retry|show|start`, `MOVE = abandon|resume|wait`,
  `CHROME = ""|-|headless|off|on`, `AUTO = ""|-|off|on`,
  `BUDGET = ""|-|allow|off|wait` (`allow` refusé pour `loop-start`),
  `CHANGE = ""|-`, `STACK = ""|-|bg|off|on`, `EFFORT = ""|-|default|` les
  efforts de Claude, `PARALLEL = -|1…8`, `MERGE = 0|1`,
  `PROFILE = ""|-|auto|dependent|serial`, `REVIEW = ""|-|ai|off`,
  `OP` = les opérations d'un élément de lot (`ITEM_OPS`, `packages/code/core/batches.ts`).

Les valeurs JSON `null` deviennent `""`, les autres valeurs sont converties en
chaînes avant la validation. Les arguments sont positionnels.

### Sortie immédiate ou job

La sortie immédiate est HTTP 200 `{"ok": code == 0, "output": "…"}`. Le texte
combine stdout et stderr et est trimé. Un échec de commande reste HTTP 200.

Un job (`JOB_VERBS`, `packages/base/core/jobs.ts`) répond HTTP 200 `{"ok": true, "job": {...}}`.
Son état est `running`, puis `done` ou `failed`, avec `started`, `finished`,
`output` (les 20 000 derniers caractères) et `reason`. À l'échec, `reason` est
la dernière ligne non vide de la sortie, ou `Failed: check omac doctor.` sans
sortie. Le délai ordinaire est 600 s (`omac did not answer in 600 s`).
`/api/jobs` et l'événement SSE `jobs` exposent le cycle ; ils n'exposent jamais
args, value, idea, argv ou process. `retry` revalide les arguments contre l'état
courant.

Pour les métadonnées ci-dessous :

- `H` est l'intitulé de la carte : `#ISSUE TITLE` pour une tâche avec issue,
  sinon son titre, sa branche ou le basename du chemin. `R` est `#ISSUE`, sinon H.
- Une carte issue/PR a `H = #NUMBER TITLE` (ou `#NUMBER` sans titre), `R = #NUMBER`
  et `key = ROOT#NUMBER`. Pour merge/review le titre vient d'abord de reviews,
  puis tasks ; pour les issues, de backlog puis tasks.
- Un job de tâche a `key = PATH`. Les trois champs donnés dans chaque section
  sont `title ; short ; said`. Le `kind` est toujours `action`, le `verb` reste
  celui de la requête, y compris pour la capture.

### Erreurs communes exactes

HTTP 400 `{"ok": false, "output": MESSAGE}` :

- `unknown action: X` ;
- `VERB takes A B C?` (les types en minuscules, tels que la signature) : mauvais
  nombre d'arguments ou args qui n'est pas une liste ;
- `no such KIND: V` : target/path/worktree/root/update inconnu ;
- `KIND: one of …` : choix hors liste, valeurs triées et séparées par `, `,
  y compris la valeur vide en tête quand elle est permise ;
- `not a number: V` ; `numbers: issue numbers separated by spaces` ;
- `name: 40 characters at most, on one line` ;
- `keys: words like enter, esc, up, 1` ;
- `text too long` ; `KIND: one line`.

Une carte occupée par un job action renvoie HTTP 409
`H: already SHORT`. Une tentative d'annuler autre chose qu'une capture donne
`TITLE: only a capture can be canceled`, une capture terminée
`TITLE: already over`, un identifiant inconnu `no such job`.
Les erreurs propres aux commandes restent leurs sorties (et non des 400).
`OMAC_BOARD=1` empêche les pickers ; les actions qui démarrent ou envoient du
travail gardent le focus via `OMAC_STAY=1`. Aucun dialogue n'est à implémenter
par le client après le POST.

## Qui exécute chaque verbe (#1382)

`act` (`packages/cockpit/core/api.ts`) choisit le chemin. Le bash (`board_act`, `packages/code/lib/board.sh`)
ne garde que ce que seul lui sait faire : tmux, git, le pont stream d'un agent,
`gh` pour une écriture, la boucle (`loop.lock`).

| Chemin | Verbes |
| --- | --- |
| Core, une primitive (`packages/code/core/coreActs.ts`) | `diff`, `previews`, `activity`, `commit-proposal`, `checkpoints`, `turn-diff`, `turn-files`, `commit-diff` (primitive `git-read`), `edit` (`issue-edit` puis `backlog-sync`), `loop-start`, `loop-stop`, `loop-clear`, `loop-approve`, `loop-retry`, `loop-autopilot` (`loop-control`, d'un seul tenant comme `prim_whole`) |
| Core seul (`packages/agents/core/agentActs.ts`) | `seen` (écrit `agent-seen`), `stop` (primitive `agent-stop`, ici ou sur le worker), `ask` (lit le menu du pont stream ou du hook), `keys` et `plan` (l'inbox du pont stream qui tourne ici, sinon la primitive `agent-answer`, ici ou sur le worker), `reply` (l'inbox du pont stream, sinon la primitive `agent-send` ; pour l'agent d'un worker, le `feedback` de sa tâche) |
| Core, flow de primitives (`FLOWS`, `packages/code/core/flows.ts`) | `push`, `commit`, `test`, `deliver`, `batch-advance`, `dismiss`, `merge`, `clean`, `discard`, `park`, `unpark`, `close`, `assign`, `unassign`, `sync`, `pin`, `move`, `place`, `shell`, `feedback`, `checkpoint-restore`, `agent-switch`, `review`, `free-start`, `group-start`, `batch-start`, `batch-item`, `worker-lost` |
| Core, flow dont la primitive lance sa fonction bash d'un seul tenant, sans `board_act` (`prim_whole`, `packages/code/lib/prim.sh`) | `ship`, `draft`, `start`, `takeover`, `restart-front`, `orchestrator-fresh`, `orchestrator-pause`, `orchestrator-resume`, `stack-hold` (sauf `show`), `agent-update` |
| bash (`board_act`), lecture immédiate (`READ_VERBS`, `packages/base/core/readVerbs.ts`, que le serveur et la page lisent) | `logs` (ordre `front-logs` du worker pour une tâche distante), `front-urls`, `front-hops`, `proof-summary`, `commands`, `details`, `start-options`, `pool-options` |
| bash (`board_act`), action immédiate | `wake`, `qa`, `proof` sans capture, `stack-hold … show` |
| bash (`board_act`), job | `pool-switch`, `proof … capture` (le seul job annulable) |

Les appelants : le cockpit, le compagnon par ses outils MCP (`packages/conversation/core/mcp.ts`, le
même `boardValue`) et le terminal. `unassign` et `sync` ne viennent que du
compagnon et du terminal ; `batch-advance`, du Core à l'arrêt de l'agent.
`omac dashboard --act board "VERB\t…"` dans un terminal poste au Core les verbes
qu'il exécute (`board_in_core` : `POST /api/act`, puis le job suivi jusqu'à sa
fin) et dit qu'`omac serve` ne tourne pas sans lui ; de même
`stack-hold` sauf `show`, que `board_act` garde, et `takeover`, dont `board_takeover_args` remet la forme du terminal (ROOT N ENV AGENT TEXT) dans l'ordre du Core (ROOT N TEXT ENV AGENT) : le `start` du compagnon (outil MCP) passe ainsi par le flow du Core, comme celui du cockpit. Restent sur le bash, par
leurs propres chemins : `board_clean` et `board_feedback` (la boucle,
`omac watch`), `board_stop` (l'orchestrateur), `board_issue start|edit|sync`.

## Agent

### `ask`
Signature : `ask TARGET`

TARGET connu. Exécuté par le Core (`agentAsk`, `packages/agents/core/agentActs.ts`), sans `board_act` :
ce que l'agent demande, lu dans `stream/TARGET/ask` (son pont stream, ou relayé de son worker), sinon dans
`agents/TARGET.ask` quand son hook y a écrit une question, en TSV (`context`,
`question`, `choice KEY LABEL KEYS`), vide sans question. Réponse : sortie immédiate. Erreurs communes target et arité.

### `seen`
Signature : `seen TARGET`

TARGET connu. Exécuté par le Core (`agentSeen`, `packages/agents/core/agentActs.ts`), sans `board_act` :
la ligne `TARGET<TAB>EPOCH` d'`agent-seen` dans `omac.db`, sa projection réécrite.
Marque l'agent comme regardé ; un agent done cesse d'attendre l'utilisateur.
Réponse : sortie immédiate. Erreurs communes target et arité.

### `stop`
Signature : `stop TARGET`

TARGET connu. Exécuté par le Core (`agentStop`, `packages/agents/core/agentActs.ts`) : la primitive
`agent-stop TARGET`, ici ou sur le worker de la tâche, puis la notification `Quit TARGET`.
Termine le groupe au premier plan (TERM puis KILL après 3 s), garde shell,
conversation et front. Réponse : sortie immédiate. Erreurs commande :
`TARGET is gone`, `Could not read what runs in TARGET's pane`,
`No agent runs in TARGET's pane` ; erreurs communes target/arité.

### `keys`
Signature : `keys TARGET KEYS`

TARGET et KEYS validés. Exécuté par le Core (`agentAnswer`, `packages/agents/core/agentActs.ts`) :
les touches nommées (un choix de sa question, esc) écrites dans l'inbox du pont stream de l'agent quand il tourne ici,
sinon la primitive `agent-answer TARGET key KEYS` (ici, ou l'ordre du worker de la tâche). Réponse : sortie immédiate.
Erreur commande : la raison de la primitive (`TARGET is gone`…) ; erreurs communes target/keys/arité.

### `plan`
Signature : `plan TARGET KEYS TEXT`

TARGET, KEYS (une touche du choix du plan) et TEXT validés. Exécuté par le Core (`agentAnswer`) : le pont stream
qui tourne ici, sinon la primitive `agent-answer TARGET plan KEY TEXT` (ici ou sur le worker). Valide ce choix de la
question du plan en renvoyant à Claude TEXT, le plan tel que l'utilisateur l'a laissé (#1057).
Réponse : `plan sent`. Erreur commande : la raison de la primitive ; erreurs communes target/keys/text/arité.

### `reply`
Signature : `reply TARGET TEXT`

TARGET et TEXT validés. Exécuté par le Core (`agentReply`, `packages/agents/core/agentActs.ts`) : le texte comme un message dans
l'inbox du pont stream de l'agent quand il tourne ici, sinon la primitive `agent-send TARGET TEXT` ; l'agent d'une tâche
d'un worker le reçoit comme le `feedback` de sa tâche. `answered` quand il attendait une réponse, sinon `queued` ou
`sent`. Un TEXT qui commence par `!` est une commande du shell de la tâche (job `shell`). Réponse : sortie immédiate.
Erreur commande : la raison de la primitive (`TARGET is gone`…) ; erreurs communes target/text/arité.

## Worktree

### `shell`
Signature : `shell PATH TEXT`

PATH est une tâche connue ; TEXT est la commande Bash sans son `!` initial,
non vide et limitée à 20 000 caractères. Le Core conserve les tabulations et
les retours à la ligne (encodage base64 dans les arguments internes du job).
Le flow appelle `omac prim shell-run PATH ID TEXT`, une seule fois, dans un
shell dédié à la tâche, sans agent ni Supervisor. Son répertoire et ses
variables persistent entre commandes ; stdin est fermé, les sorties standard
et d'erreur sont réunies dans le log. Un second job sur la carte occupée est refusé.

Job : `Running a shell command in HEADING`, `running…`, puis
`Shell command finished in REF`. Un code de commande non nul fait échouer le
job, sans nouvelle tentative. La commande et sa sortie restent visibles dans
le chat, y compris sans transcript d'agent ; `omac shell logs PATH` les lit
avec le code de sortie et le chemin du log complet. Le prochain message
normal envoyé à l'agent lui indique cette commande de lecture, sans le réveiller
pour la seule exécution d'un shell. Les anciens appels HTTP `feedback` et
`reply` dont le texte commence par `!` empruntent aussi ce trajet.

### `feedback`
Signature : `feedback PATH TEXT?`

PATH connu, TEXT facultatif. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `feedback-text PATH [TEXT]`, puis `agent-prompt PATH TEXTE`. Dans le terminal : `omac dashboard --act board "feedback\tPATH[\tTEXT]"`.
Renvoie le travail à l'agent, le démarre si nécessaire ; ajoute ce que sa PR
réclame (CI, review, conflit) ; sans texte ni besoin de PR, refus (« Nothing to send »).
Job : `Sending to the agent of H ; sending… ; Sent to the agent of R`, key PATH ; listé seulement s'il échoue quand le message vient d'un chat.
Erreurs communes path/text/arité/occupation ; les refus du démarrage dans reason.

### `ship`
Signature : `ship WORKTREE`

WORKTREE connu non main. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `ship WORKTREE`. Dans le terminal : `omac dashboard --act board "ship\tWORKTREE"`.
Pousse et ouvre la PR, via `project_act ship`. Job :
`Shipping H ; shipping… ; Shipped R`, key WORKTREE.
Erreurs communes worktree/arité/occupation ; les refus de ship (proof, git,
GitHub) deviennent reason.

### `push`
Signature : `push PATH`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `push PATH`. Dans le terminal : `omac dashboard --act board "push\tPATH"`.
`git push -q -u origin BRANCH`. Job : `Pushing H ; pushing… ; Pushed R`, key PATH.
Erreur commande : `PATH is not on a branch`, ou sortie git ; erreurs communes
path/arité/occupation.

### `commit`
Signature : `commit PATH TEXT`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `commit PATH TEXT`. Dans le terminal : `omac dashboard --act board "commit\tPATH\tTEXT"`.
Committe ce qui reste dans le worktree avec TEXT comme message, avec les gardes du rapport de l'agent
(`proof_commit_all` : identité git, aucun `.env*` indexé, hook `pre-commit`). Job :
`Committing H ; committing… ; Committed R`, key PATH, en file avec `push` et `ship` (#1041).
Erreur commande : la raison de la primitive (`not committed: …`) ; erreurs communes path/arité/occupation.

### `deliver`
Signature : `deliver PATH EPOCH?`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`, `packages/code/core/deliver.ts`), primitives : `deliver-prepare PATH EPOCH`, `test-run PATH ID`, `ship PATH`, `deliver-record PATH JSON`, `agent-prompt`. Dans le terminal : pas de commande, le Core la lance quand un agent s'arrête avec du travail (#1048).
La livraison à l'arrêt : la question en attente de l'agent mise sur la carte (rien n'est livré), sinon les gardes de l'ancien rapport (contrat d'acceptation,
liste de travail inachevée, commit : identité, `.env*`, hook), le commit de ce qui reste (message : `--commit`, le résumé du rapport, le dernier message de l'agent),
les tests (la commande de test du projet lancée par omac sur le commit si aucun run d'omac n'existe pour lui, sinon les faits du transcript), puis `ship`.
Le résultat est écrit (`delivery.json`, un rapport d'omac `needs_review` quand l'agent n'en a pas fait). Un refus n'est pas une erreur du job : la carte dit
« Non livré : raison », sans question ni *Needs you* (#1182), et l'agent d'une tâche de la boucle reçoit chaque raison nouvelle une fois ; le même refus à l'arrêt suivant ne change rien. EPOCH : le dernier message envoyé à l'agent (un rapport plus ancien n'est pas
de ce tour). Job : `Delivering H ; delivering… ; Delivered R`, key PATH, en file avec `commit`, `push` et `ship`.

### `batch-advance`
Signature : `batch-advance PATH EPOCH?`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`, `advanceBatch`), primitives : `deliver-prepare PATH EPOCH`, `push PATH`, `deliver-record PATH JSON`, `batch-brief ROOT PATH N`, `agent-fresh PATH FICHIER`, `ship PATH`. Pas de commande : le Core le lance à la place de `deliver` quand l'agent d'un worktree dont un élément de lot est `doing` s'arrête (#1251, `docs/BATCH.md`) ; `deliver` sur un tel worktree fait de même.
La préparation est celle de `deliver` (le message du commit suffixé ` (#N)`, le contrat d'acceptation non demandé). Prête : `push`, l'élément passe `done` (`head`, le résumé du rapport), puis le premier élément prenable passe `doing` (`base` = ce HEAD) et démarre dans une session neuve sur son propre brief ; sans élément prenable et le lot prêt (tout `done` ou `skipped`), `ship` ouvre la seule PR du lot, un `Closes` par élément fait. Un élément est bloqué (#1252, `docs/BATCH.md`) sur une question pendante ou un rapport `blocked` (la question de l'agent), au deuxième refus de suite (le premier est renvoyé à l'agent) ou sur un arrêt sans changement ni rapport (la question d'omac, options Retry / Skip) : `batch-wip save PATH N` met son travail de côté, puis le lot continue avec l'élément prenable suivant (`batch-wip restore PATH N` avant son brief), sinon attend ; sur un worker, le lot attend la réponse. Un rapport sans changement laisse l'élément `doing`. Job : `Moving on the batch of H ; moving on… ; Moved on the batch of R`, key PATH, en file avec `deliver`, `commit`, `push` et `ship`.

### `batch-item`
Signature : `batch-item ROOT NUMBER NUMBER OP TEXT?`

ROOT connu ; le premier NUMBER, un élément du lot (son numéro principal), le second, l'élément visé ; OP ∈ `add|answer|move|retry|ship-blocked|skip|stop` ; TEXT : la réponse (`answer`), le rang parmi les éléments `todo` (`move`) ou le numéro de l'issue ajoutée (`add`). Décidé par le Core (`packages/code/core/flows.ts`, `changeItem`), primitives : `agent-stop`, `batch-wip`, `batch-brief`, `agent-fresh`, `ship`. Pas de commande : les gestes de la carte du lot (#1252, `docs/BATCH.md`), sans session vivante.
Refusé avant tout job (`itemRefusal`, `packages/code/core/batches.ts`) : un lot inconnu, un élément hors du lot, un OP que l'état de l'élément ne permet pas (`move` d'un élément qui n'est pas `todo`, `answer` d'un élément qui n'est pas `blocked`…), une réponse vide. `answer` garde la réponse dans `issue_groups.answer` (le brief suivant de l'élément la donne) et remet l'élément en `todo` ; `retry` remet un élément `blocked` ou `skipped` en `todo`, ou reprend un lot arrêté ; `skip` le saute ; `move` le replace ; `add` ajoute une issue en dernier (mêmes refus que `batch-start`) ; `stop` arrête l'agent, met le travail de l'élément `doing` de côté et le remet en `todo` ; `ship-blocked` saute les éléments bloqués et ceux qui les attendent, puis `ship`. Après `answer`, `retry` ou `skip`, si aucun élément n'est `doing`, l'élément prenable suivant démarre dans une session neuve, ou la PR s'ouvre si le lot est prêt.
Job : `Changing the batch of #N T ; changing… ; Changed the batch of #N`, key `ROOT#N`.

### `dismiss`
Signature : `dismiss PATH`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitive : `report-dismiss PATH`. Dans le terminal : pas de commande, le bouton Ignorer du panneau d'une question ou d'un « Non livré » (#1093).
Ferme la question du rapport (`report.json` `blocked` : celle de l'agent, ou le « Non livré : raison » d'omac, sa `reason` ; une tâche d'un worker sans son checkout ici) sans rien dire à l'agent : le rapport est réécrit
`dismissed` par omac, sans question, son résumé et `undelivered` gardés. La tâche quitte *Needs you* sur tous les appareils, « Non livré » reste sur la carte ;
un nouveau rapport de l'agent repose sa question, Réessayer la livraison relance `deliver`. Rien qui attende : `Nothing waits on you`. Job :
`Setting aside the question of H ; setting aside… ; Set aside the question of R`, key PATH.

### `test`
Signature : `test PATH`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `test-run PATH ID`. Dans le terminal : pas de commande, le bouton Tester du contexte de la tâche.
Lance la commande de test du projet (`PROJECT_TEST`, Réglages › Projets › Workflow) à la racine du worktree, sous 540 secondes.
Le run est un fait de la tâche (`test_runs` : commande, code, durée, commit testé), lu par `GET /api/tests?path=`. Job :
`Testing H ; testing… ; Tested R`, key PATH, en file avec `push` et `commit`. Une commande qui échoue ou dépasse son délai fait échouer le job
(`Tests failed with exit code N`, `Tests timed out after Ns`) ; sans commande enregistrée, la raison de la primitive.

### `draft`
Signature : `draft WORKTREE`

WORKTREE connu non main. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `ship WORKTREE draft`. Dans le terminal : `omac dashboard --act board "draft\tWORKTREE"`.
Comme ship mais ouvre une PR draft (`project_act alt ship`). Job :
`Shipping a draft of H ; shipping draft… ; Shipped a draft of R`, key WORKTREE.
Erreurs communes worktree/arité/occupation ; refus de ship dans reason.

### `diff`
Signature : `diff PATH`

PATH connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read diff PATH`. Dans le terminal : `omac dashboard --act board "diff\tPATH"`.
Affiche les changements contre la base. Réponse : sortie immédiate.
Erreurs communes path/arité ; erreurs git dans output.

### `commit-proposal`
Signature : `commit-proposal PATH`

PATH connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read commit-proposal PATH`. Dans le terminal : `omac dashboard --act board "commit-proposal\tPATH"`.
Ce dont la page tire le message proposé du bouton Committer : une ligne JSON `{files, stat, last}` (`git status --short`,
dernière ligne de `git diff HEAD --stat`, dernière réponse de l'agent dans son transcript). Aucun appel de modèle.
Réponse : sortie immédiate.

### `previews`
Signature : `previews PATH`

PATH connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read previews PATH`. Dans le terminal : `omac dashboard --act board "previews\tPATH"`.
Liste, un chemin par ligne, les `.html`/`.htm` suivis que la branche ajoute ou modifie contre sa base (commités ou non). Lecture seule ; la route `GET /api/previews` du Core la complète avec les pages `--view` du dernier rapport. Réponse : sortie immédiate.
Erreurs communes path/arité ; sortie vide sans base.

### `activity`
Signature : `activity PATH`

PATH connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read activity PATH`. Dans le terminal : `omac dashboard --act board "activity\tPATH"`.
Les faits git de ce que l'agent a fait (#1047), des lignes séparées par des tabulations : `commit sha epoch sujet` (la branche contre sa base, 50 au plus), `file +lignes −lignes chemin` (les fichiers changés contre la base, commités ou non), `preview chemin` (les `.html`/`.htm` ajoutés ou changés) et `dirty XY chemin` (ce qui n'est pas commité). Lecture seule, rien n'est lancé ; la route `GET /api/activity` du Core la complète avec le transcript et les runs du bouton Tester (`packages/conversation/core/activity.ts`). Réponse : sortie immédiate ; rien sans base.

### `checkpoints`
Signature : `checkpoints PATH`

PATH connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read checkpoints PATH`. Dans le terminal : `omac dashboard --act board "checkpoints\tPATH"`.
Les dates (epoch) des photos des fichiers du checkout, prises avant chacun de tes
messages (`packages/code/lib/checkpoint.sh`), une par ligne. Réponse : sortie immédiate.
Erreurs communes path/arité.

### `turn-diff`
Signature : `turn-diff PATH EPOCH`

PATH connu, EPOCH en secondes. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read turn-diff PATH EPOCH`. Dans le terminal : `omac dashboard --act board "turn-diff\tPATH\tEPOCH"`.
Ce qu'a changé le tour du message envoyé à EPOCH : de sa photo à celle du message
suivant, ou aux fichiers d'à présent pour le dernier. Réponse : sortie immédiate.
Erreurs communes path/epoch/arité ; « No snapshot… » sans photo à quelques secondes près.

### `turn-files`
Signature : `turn-files PATH EPOCH`

PATH connu, EPOCH en secondes. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read turn-files PATH EPOCH`. Dans le terminal : `omac dashboard --act board "turn-files\tPATH\tEPOCH"`.
Les fichiers qu'a changés ce même tour, un par ligne : AJOUTÉES, RETIRÉES et le chemin,
séparés par des tabulations (`git diff --numstat`, `-` et `-` pour un binaire). La carte
« Fichiers modifiés » de la conversation les lit. Réponse : sortie immédiate. Mêmes erreurs
que `turn-diff`.

### `commit-diff`
Signature : `commit-diff PATH SHA`

PATH connu, SHA un sha de commit en hexadécimal (7 à 40 caractères). Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `git-read commit-diff PATH SHA`. Dans le terminal : `omac dashboard --act board "commit-diff\tPATH\tSHA"`.
Le message puis le diff du commit SHA du worktree (`git show`, 1500 lignes au plus) : la carte d'un lot ouvre ainsi le
commit d'un élément fait. Lecture seule. Réponse : sortie immédiate. Erreurs communes path/sha/arité ; « No commit… »
quand le worktree ne l'a pas.

### `checkpoint-restore`
Signature : `checkpoint-restore PATH EPOCH`

PATH connu, EPOCH en secondes. Décidé par le Core (`packages/code/core/flows.ts`), primitive : `checkpoint-restore PATH EPOCH`. Dans le terminal : `omac dashboard --act board "checkpoint-restore\tPATH\tEPOCH"`.
Remet les fichiers du checkout comme avant ce message, après une photo de ceux
d'à présent (pour revenir en arrière de la même façon) ; commits, branche et index
restent. Job : `Restoring the files of H ; restoring… ; Restored the files of R`, key PATH.
Erreurs communes path/epoch/arité/occupation ; agent au travail ou photo absente dans reason.

### `agent-switch`
Signature : `agent-switch PATH AGENT INTERRUPT?`

PATH connu, AGENT sur une ligne ; INTERRUPT (`interrupt`) passe la main même si l'agent est au travail. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `handoff-text PATH AGENT`, puis `agent-switch PATH AGENT TEXTE`. Dans le terminal : `omac dashboard --act board "agent-switch\tPATH\tAGENT"`.
Passe la tâche à un autre agent dans la même session et le même worktree : l'agent
quitte, AGENT devient celui du checkout et démarre avec la conversation jusque-là
(`packages/agents/core/handoff.ts`), où en est la tâche et le rapport demandé. Job :
`Handing over H ; handing over… ; Handed over R`, key PATH.
Erreurs communes path/arité/occupation ; agent au travail sans INTERRUPT, absent, déjà en place ou orchestrateur dans reason.

### `pool-options`
Signature : `pool-options PATH`

PATH connu. Commande : `omac dashboard --act board "pool-options\tPATH"`.
Les comptes du pool du projet de PATH, en JSON : `orchestrator`, `working`, `current` et
`entries` (`id`, `agent`, `current`, `state` : `ok`, `off`, `signed-out` ou `window` avec
son `label` et son `percent` à `OMAC_USAGE_STOP`). Pour un orchestrateur, seules les
entrées de son agent. Sans pool, `entries` est vide. Réponse : sortie immédiate.

### `pool-switch`
Signature : `pool-switch PATH POOLID`

PATH connu, POOLID : l'id d'un compte (`claude-perso`). Commande : `omac dashboard --act board "pool-switch\tPATH\tPOOLID"`.
Passe l'agent de PATH sur ce compte du pool, conversation gardée (`pool_switch`, raison
« manuel » dans `pool.tsv`, notification) ; l'orchestrateur du checkout principal repart
par un *Fresh start* sur ce compte. Job : `Changing the account of H ; changing account… ;
Changed the account of R`, key PATH.
Erreurs communes path/poolid/arité/occupation ; compte hors du pool, compte actuel, agent au travail,
absent ou orchestrateur en redémarrage dans reason.

### `logs`
Signature : `logs PATH`

PATH connu. Commande : `omac dashboard --act board "logs\tPATH"`.
Lit les dernières lignes du pane dev. Réponse : sortie immédiate.
Sans front : `No tmux session for PATH: no front running.` ou
`TITLE has no front in its session.` (sortie, code 0) ; erreurs communes path/arité.

### `front-urls`
Signature : `front-urls PATH`

PATH connu. Commande : `omac dashboard --act board "front-urls\tPATH"`.
Les deux adresses du front, `local<TAB>montrée` : `http://localhost:PORT` puis celle que le cockpit montre
(`front_url`, celle du tailnet, en https quand le tailnet a ses certificats, une fois le port relayé). Rien quand le
port n'est pas connu. Lu par `GET /api/front`, qui les sonde toutes les deux pendant le démarrage (onglet
Environnement). Réponse : sortie immédiate ; erreurs communes path/arité.

### `front-hops`
Signature : `front-hops PATH`

PATH connu. Commande : `omac dashboard --act board "front-hops\tPATH"`.
Le premier maillon rouge entre le cockpit et le front de PATH sur cette machine (`front_hops` : serveur de dev,
relais, `tailscale serve`, adresse du tailnet), `HOP: raison` (code 1), ou `ok URL`. Lu par `GET /api/front` quand
l'adresse montrée ne répond pas (#1808), pour que l'onglet Navigateur dise pourquoi. Réponse : sortie immédiate ;
erreurs communes path/arité.

### `wake`
Signature : `wake PATH`

PATH connu. Commande : `omac dashboard --act board "wake\tPATH"`.
Relance en arrière-plan les services propres du worktree quand ils sont arrêtés (#758) et
répond tout de suite : `waking` (la relance tourne, la carte porte `held=waking`),
`up` (rien à faire). Le menu Front l'envoie à son ouverture. Sortie immédiate ;
erreurs communes path/arité.

### `restart-front`
Signature : `restart-front PATH ENV?`

PATH connu ; ENV mot, non validé contre les scripts par HTTP. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `front-restart PATH [ENV]`. Dans le terminal :
`omac dashboard --act board "restart-front\tPATH[\tENV]"`.
Arrête le front par Ctrl-C puis ressaisit sa commande, mémorise ENV quand donné ; avec `OMAC_FRONT_HOST=tailscale`,
relaie aussitôt son port sur le tailnet (`front_expose`) sans attendre le passage du tableau.
Job : `Restarting the front of H ; restarting front… ; Restarted the front of R`,
key PATH. Un ENV non vide ajoute exactement ` on ENV` à said.
Erreurs commande : `No tmux session for PATH: open its task first`,
`TITLE has no dev:ENV script`, `TITLE has no front` ; erreurs communes path/env/arité/occupation.

### `proof`
Signature : `proof PATH CAPTURE?`

PATH connu ; CAPTURE vide ou `capture`. Commande :
`omac dashboard --act board "proof\tPATH[\tCAPTURE]"`.
Sans capture : sortie immédiate, le rapport check et les captures existantes.
Avec `capture` : capture les pages du front, job
`Capturing the front of H ; capturing… ; Captured the front of R`, key PATH.
C'est le seul job annulable ; son groupe de processus (Chrome inclus) est arrêté,
`state=failed`, `canceled=true`, `reason=canceled`. Le verb public reste `proof`.
Erreurs communes path/capture/arité/occupation ; échec du navigateur dans reason.

### `proof-summary`
Signature : `proof-summary PATH`

PATH connu. Commande : `omac dashboard --act board "proof-summary\tPATH"`.
Résumé JSON des tests/lint, du rapport agent (`report`), des rapports précédents (`reports`, les 50 derniers de `reports.jsonl`, sans le dernier ni leur `pr`) et de ce que Ship attend.
Réponse : sortie immédiate. Erreurs communes path/arité ; erreurs proof dans output.

### `commands`
Signature : `commands PATH`

PATH connu. Commande : `omac dashboard --act board "commands\tPATH"`.
Liste les slash commands et skills de son agent en TSV NAME DESCRIPTION ; pour une tâche sur un worker, d’après la copie de son transcript ici ; au moins les commandes intégrées.
Réponse : sortie immédiate. Erreurs communes path/arité.

### `stack-hold`
Signature : `stack-hold WORKTREE CHOICE`

WORKTREE connu non main ; CHOICE show/retry/start/cancel. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `stack-decide PATH CHOIX` (sauf `show`). Dans le terminal :
`omac dashboard --act board "stack-hold\tWORKTREE\tCHOICE"`.
Un agent retenu parce que l'environnement de son worktree (Docker, stack principale, base) n'est pas monté (`packages/code/lib/stack.sh`), deux tentatives ayant échoué.
`show` affiche la cause et la fin du log : **sortie immédiate, pas un job**.
`retry` relance la remise en route (l'agent part dès qu'elle aboutit) ; `start` lance l'agent malgré tout, la cause et la fin du log dans son prompt ; `cancel` retire le worktree et sa branche neuve sans fermer l'issue. Pour ces trois décisions, job :
`Answering the environment of H ; answering… ; Answered the environment of R`, key WORKTREE.
Erreur commande : `No agent held for its environment in PATH` ; erreurs communes worktree/choice/arité/occupation.


### `worker-lost`
Signature : `worker-lost WORKTREE MOVE MACHINE?`

WORKTREE connu non main, une tâche d'un worker (`remote-tasks`) ; MOVE wait/resume/abandon ; MACHINE (pour `resume`) : `vps`
ou vide pour cette machine, sinon le nom d'un worker appairé. Décidé par le Core (`packages/code/core/flows.ts`, #1157, `docs/WORKERS.md`) : la réponse de l'utilisateur à une tâche dont le bail est `lost`, jamais une décision d'omac. `wait` passe le bail en
`waited` (plus de *Needs you*, la tâche repart au prochain heartbeat du worker) ; `abandon` clôt le bail à l'époque
suivante (la branche poussée et la PR restent) ; `resume` : primitive `resume-brief ROOT N BRANCH PATH`, puis le bail passe
à l'époque suivante sur MACHINE, puis `task-start TASK REPO BRANCH claude COMPTE BRIEF` (routée vers le worker, ou ici pour
le VPS). Dans les trois cas, l'ancien worker reçoit à son retour l'ordre d'arrêter l'agent de la tâche et ses événements
sont refusés. Job : `Answering the lost machine of H ; answering… ; Answered the lost machine of R`, key WORKTREE.
Erreurs : `workers are not enabled (OMAC_WORKERS)`, `no worker runs PATH`, `the worker of TASK is STATE: only a lost task
moves`, `TASK already belongs to MACHINE`, `the worker MACHINE has never connected`.
### `clean`
Signature : `clean WORKTREE FORCE?`

WORKTREE connu non main ; FORCE vide ou force. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `worktree-remove PATH [force]`, puis `pr-for-branch` et `issue-close`. Dans le terminal :
`omac dashboard --act board "clean\tWORKTREE[\tFORCE]"`.
Retire worktree et session ; force jette les changements. Ferme l'issue encore
ouverte comme completed si sa PR est merged ; une PR fermée non fusionnée la
laisse ouverte. Job : `Cleaning up H ; cleaning up… ; Cleaned up R`, key WORKTREE,
avec `root` du task dans le job public. Refus du retrait dans reason ; GitHub
refusant la fermeture de l'issue est seulement signalé, le nettoyage reste réussi. Une tâche mergée le reçoit
d'omac lui-même (#2046, `packages/code/core/mergedCleanPass.ts`), sans FORCE, sans job ni notification ; une tâche
d'un worker laisse son bilan au Core.
Erreurs communes worktree/force/arité/occupation.

### `discard`
Signature : `discard WORKTREE NOTE? KEEP?`

WORKTREE connu non main ; NOTE mot sur une ligne. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `pr-for-branch`, `pr-close`, `worktree-remove … force`, `branch-delete`, puis `issue-close … not-planned`. Dans le terminal :
`omac dashboard --act board "discard\tWORKTREE[\tNOTE]"`.
Ferme la PR ouverte et l'issue comme not planned (avec `keep` : l'issue reste ouverte et le compte est retiré des assignés, `issue-assign … remove` puis `backlog-sync`, pour qu'elle revienne dans le Backlog), retire session, changements,
worktree et branche locale/distante. Vérifie d'abord que ce n'est ni main ni
la base ; une PR déjà merged est retirée comme par clean, son issue laissée telle que le merge l'a fermée. Job :
`Discarding H ; discarding… ; Discarded R`, key WORKTREE.
Refus métier dans reason : `No checkout at PATH`,
`Could not ask GitHub about BRANCH's PR`, `GitHub refused to close PR #N`,
ou raison du retrait ; un retrait partiel décrit ce qui a été gardé.
Erreurs communes worktree/note/arité/occupation.

### `park`
Signature : `park WORKTREE`

WORKTREE connu non main. Décidé par le Core (`packages/code/core/flows.ts`, #911), primitives : `pr-for-branch`, `pr-ready … off` si une PR est ouverte, `agent-stop` si un agent tourne, `next … drop` si son issue est dans Next. Pas de chemin terminal.
Met la tâche de côté telle quelle : elle est notée dans `omac.db` (domaine `parked`, `packages/code/core/parked.ts`) avant tout le reste, puis sa PR ouverte passe en brouillon, son agent s'arrête et son issue sort de Next. Worktree, branche et PR restent. Job :
`Setting aside H ; setting aside… ; Set aside R`, key WORKTREE. Sortie « Set aside TITRE » ; une PR que GitHub garde prête fait échouer le job après le reste (`Set aside TITRE but PR #N stayed ready for review (…)`).
Erreurs communes worktree/arité/occupation.

### `unpark`
Signature : `unpark WORKTREE`

WORKTREE connu non main. Décidé par le Core (`packages/code/core/flows.ts`, #911), primitives : `pr-ready … on` si `park` a mis la PR en brouillon, puis `feedback-text` et `agent-prompt` une seule fois, comme `feedback`. Pas de chemin terminal.
Reprend une tâche mise de côté : PR de nouveau prête, la marque retirée d'`omac.db`, son agent relancé avec ce que la PR demande. Job :
`Taking back H ; taking back… ; Took back R`, key WORKTREE. Sortie « Took TITRE back: sent to its agent ». Refus métier : `TITRE is not set aside`.
Erreurs communes worktree/arité/occupation.

## Orchestrateur

**Décalage connu non corrigé** : le shell documente ROOT, mais HTTP valide PATH.
Un ROOT sans ligne task n'est donc pas accepté par ces trois verbes.

### `orchestrator-fresh`
Signature : `orchestrator-fresh PATH`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `orchestrator PATH fresh`. Dans le terminal : `omac dashboard --act board "orchestrator-fresh\tPATH"`.
Une nouvelle conversation (`/clear`, ou un redémarrage sur le carnet et l'état d'omac). Job :
`Starting afresh the orchestrator of H ; fresh start… ; Started afresh the orchestrator of R`, key PATH.
Erreurs communes path/arité/occupation ; refus orchestrateur dans reason.

### `orchestrator-pause`
Signature : `orchestrator-pause PATH`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `orchestrator PATH pause`. Dans le terminal : `omac dashboard --act board "orchestrator-pause\tPATH"`.
Quitte l'orchestrateur et empêche son redémarrage automatique. Job :
`Pausing the orchestrator of H ; pausing… ; Paused the orchestrator of R`, key PATH.
Erreurs communes path/arité/occupation ; refus orchestrateur dans reason.

### `orchestrator-resume`
Signature : `orchestrator-resume PATH`

PATH connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `orchestrator PATH resume`. Dans le terminal : `omac dashboard --act board "orchestrator-resume\tPATH"`.
Reprend la même conversation de l'orchestrateur en pause. Job :
`Resuming the orchestrator of H ; resuming… ; Resumed the orchestrator of R`, key PATH.
Erreurs communes path/arité/occupation ; refus orchestrateur dans reason.

## PR

### `merge`
Signature : `merge ROOT NUMBER METHOD? HEAD?`

ROOT connu, NUMBER numérique, METHOD merge/rebase/squash, sans elle `OMAC_MERGE_METHOD` (#615). Décidé par le Core (`packages/code/core/flows.ts`), primitives : `pr-merge ROOT N [MÉTHODE] [SHA]`, puis `pull ROOT`. HEAD est le commit validé (`--match-head-commit`) : la fusion est refusée si la PR a bougé ; GitHub qui ne fait que mettre la fusion en file la laisse « demandée ». Dans le terminal :
`omac dashboard --act board "merge\tROOT\tNUMBER\tMETHOD"`.
Demande la fusion GitHub (`review_act merge`). Job :
`Merging H ; merging… ; Merged R`, key ROOT#NUMBER.
Erreurs communes root/number/method/arité/occupation ; refus GitHub dans reason.

### `review`
Signature : `review ROOT NUMBER`

ROOT connu, NUMBER numérique. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `review-open ROOT N`. Dans le terminal : `omac dashboard --act board "review\tROOT\tNUMBER"`.
Démarre la review IA (`review_act review`). Job :
`Starting the review of H ; starting review… ; Review started for R`, key ROOT#NUMBER.
Erreurs communes root/number/arité/occupation ; refus GitHub/agent dans reason.

### `takeover`
Signature : `takeover ROOT NUMBER TEXT? ENV? AGENT?`

ROOT connu, NUMBER numérique, TEXT libre (tabulations remplacées, 20000 caractères), ENV et AGENT
choisis dans le panneau de la PR (`start-options`) ; absents : le dernier choix du projet, sans boîte.
Décidé par le Core (`packages/code/core/flows.ts`), primitives : `takeover ROOT N [CHANGE [ENV [AGENT]]]`. Dans le terminal : `omac dashboard --act board "takeover\tROOT\tNUMBER\tENV\tAGENT\tTEXT"`.
Reprend la PR ouverte d'un autre dev (`takeover_act`) : worktree sur sa branche
(une PR de fork aussi : `OWNER/BRANCHE`, push vers le fork si les modifications
des mainteneurs sont ouvertes), agent sur `prompts/takeover.md` avec TEXT. Un
worktree déjà sur la PR est rouvert et TEXT envoyé à son agent. Une branche
locale qui a divergé de la PR : refus avec le message, rien n'est créé. Job :
`Taking over H ; taking over… ; Took over R`, key ROOT#NUMBER.

### `details`
Signature : `details ROOT KIND NUMBER`

ROOT connu, KIND pr/issue, NUMBER numérique. Commande :
`omac dashboard --act board "details\tROOT\tKIND\tNUMBER"`.
Lit le panneau de carte JSON : corps, checks, commits, derniers commentaires.
Réponse : sortie immédiate. Erreurs communes root/kind/number/arité ; refus GitHub dans output.

## Backlog

### `start-options`
Signature : `start-options ROOT NUMBER?`

ROOT connu, NUMBER numérique ou absent (une issue pas encore créée : ni worktree ni branche locale). Commande : `omac dashboard --act board "start-options\tROOT\tNUMBER"`.
Options du panneau en TSV : env/agent/base/mode:AGENT/auto NAME HINT SELECTED,
puis branch/local/worktree. Réponse : sortie immédiate.
Erreurs communes root/number/arité ; refus projet/GitHub dans output.

### `group-start`
Signature : `group-start ROOT NUMBERS ENV? AGENT? BASE? MODE? CHROME? AUTO? BUDGET? CHANGE? STACK? EFFORT? MODEL?`

ROOT connu ; NUMBERS contient de 2 à 50 numéros distincts d’issues ouvertes
et disponibles de ce seul projet, séparés par des espaces. Les autres champs
sont ceux de Start. Le Core réserve tous les membres dans `issue_groups` en
une transaction, puis appelle une seule fois `issue-start ROOT PREMIER [CHAMP…]`.
Un groupe concurrent, une tâche ou une boucle déjà engagée est refusé avant le
démarrage. Les jobs Start et Grouper qui se recouvrent sont occupés ensemble.
Job : `Grouping #N, #M ; grouping… ; Grouped #N, #M`, key `ROOT#PREMIER`.
Le lancement de l’agent n’est pas rejoué après interruption du serveur.
L’agent reçoit toutes les issues dans un seul worktree et la PR ferme chaque
membre. Les attentes de stack gardent le groupe en base.

### `batch-start`
Signature : `batch-start ROOT NUMBERS AFTER? ENV? AGENT? BASE? BUDGET? STACK? EFFORT? MODEL? MACHINE?`

ROOT connu ; NUMBERS : de 2 à 50 numéros distincts d'issues ouvertes et disponibles, dans l'ordre du lot. AFTER : `-` ou des paires `N:M` séparées par des espaces (N attend que M soit fait), les deux dans le lot. Les autres champs sont ceux de Start ; le mode est toujours `code`. MACHINE suit la règle de Start (la machine nommée, `vps` compris, sinon `PROJECT_WORKER` du projet avec `OMAC_WORKERS`) : sur un worker, le Core fait `issue-branch` du premier élément avec `OMAC_BATCH_ITEM`, prend le bail `ROOT#PREMIER` pour tout le lot et envoie `task-start` (docs/WORKERS.md). Commande : `omac batch ROOT N1 N2 … [--after N:M] [--machine NAME]`.
Le Core réserve les éléments dans `issue_groups` avec `kind=batch` (chacun `todo`, ses `after`), passe le premier élément prenable à `doing`, puis appelle une seule fois `issue-start ROOT PREMIER ENV AGENT BASE code - - BUDGET - STACK EFFORT MODEL` avec `OMAC_BATCH_ITEM=N` : le brief ne porte que l'issue N et la progression du lot (`prompts/batch-item.md`). Un lancement qui échoue libère la réservation. La suite est `batch-advance`, à chaque arrêt de l'agent.
Job : `Starting the batch #N, #M ; starting… ; Started the batch #N, #M`, key `ROOT#PREMIER`. Le lancement de l'agent n'est pas rejoué après interruption du serveur.

### `free-start`
Signature : `free-start ROOT PROMPT AGENT? ENV? METIER? MODEL? MACHINE?`

ROOT connu, PROMPT non vide (20000 caractères, sur plusieurs lignes, transmis en base64 au flow et rendu
tel quel à la primitive), AGENT et ENV absents ou `-` : le choix du projet, sans boîte ; METIER absent ou `-` :
aucun, sinon le nom d'un métier du registre (`packages/code/core/metiers.ts`), refusé par la primitive s'il est inconnu ; MODEL absent
ou `-` : celui du métier, sinon celui du projet, et le modèle d'un métier passe devant lui. MACHINE (#1904) absent, `-`
ou `vps` : ici, même pour un projet à worker ; `auto` : là où omac placerait un Start (`pickMachine`), ici si un worker
choisi par omac refuse avant tout bail ; le nom d'un worker : la session y part par le bail `ROOT#free-<slug>-<4 hex>`
(primitive `free-brief` ici, ordre `task-start` sans branche au worker, docs/FREE-SESSION.md). Décidé par le Core (`packages/code/core/flows.ts`), primitive :
`free-start ROOT PROMPT [AGENT [ENV [METIER [MODEL]]]]`. Dans le terminal : `omac free ROOT "prompt" [--agent A] [--env E] [--metier M]`.
Une session libre (`docs/FREE-SESSION.md`) : worktree détaché sur `origin/<base>`, `start-mode=free`,
agent lancé sur un brief qui n'est que PROMPT (précédé du prompt du métier s'il y en a un), environnement monté derrière sans le retenir. Ni budget,
ni boucle, ni issue. Job : `Starting a free session in P ; starting… ; Started a free session in P`
(P le projet), key `ROOT#free-<8 hex du prompt>`. Erreurs : root inconnu, `prompt: empty`, arité,
occupation ; un refus de l'agent ou du worktree dans reason.

### `start`
Signature : `start ROOT NUMBER ENV? AGENT? BASE? MODE? CHROME? AUTO? BUDGET? CHANGE? STACK? EFFORT? MODEL? MACHINE?`

ROOT connu, NUMBER numérique ; mots ENV/AGENT/BASE/MODE, choix CHROME/AUTO (CHROME, validé mais ignoré, ne garde que sa position) ; BUDGET `wait` (attendre un budget suffisant), `off` (démarrer sans attendre, et lâcher un Start retenu) ou `-`/vide (ne rien changer) ; CHANGE `-` ou vide ; STACK `on`/`off` (attendre la stack) et EFFORT `low`…`max`/`default` (l'effort de Claude), `-` ou vide : les réglages (#938) ; MODEL un modèle de Claude pour la tâche (`claude-opus-5-5`…), à la place du planificateur et du codeur de son mode, gardé pour le worktree ; `default`, `-` ou vide : ceux du mode ; MACHINE (#1155, `OMAC_WORKERS=on`) `vps`, `-` ou vide : cette machine, ou le nom d'un worker appairé qui fait tourner la tâche (branche créée ici, worktree et agent chez lui).
Décidé par le Core (`packages/code/core/flows.ts`) : la primitive `omac prim issue-start ROOT NUMBER …` (les mêmes champs, sans MACHINE ; un worker : `issue-branch` puis `task-start`). Dans le terminal :
`omac dashboard --act board "start\tROOT\tNUMBER[\tENV[\tAGENT[\tBASE[\tMODE[\tCHROME[\tAUTO[\tBUDGET]]]]]]]"`.
Démarre l'issue avec les choix donnés, sans dialogue. Job ordinaire :
`Starting H ; starting… ; Started R`, key ROOT#NUMBER.
Avec BUDGET=`wait`, le contrôle du budget (`packages/agents/lib/budget.sh`) passe avant la création du worktree : retenu, le Start
n'échoue pas, sa sortie dit `Held #N: <raison>` et `omac watch` le relance seul quand le contrôle passe.
Erreurs communes root/number/mots/chrome/auto/budget/arité/occupation ; refus démarrage dans reason.

### `close`
Signature : `close ROOT NUMBER REASON?`

ROOT connu, NUMBER numérique ; REASON vide/completed/not planned. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `issue-close ROOT N not-planned`, `backlog-sync`. Dans le terminal :
`omac dashboard --act board "close\tROOT\tNUMBER[\tREASON]"`.
Ferme l'issue avec cette raison. Job : `Closing H ; closing… ; Closed R`, key ROOT#NUMBER.
Erreurs communes root/number/reason/arité/occupation ; refus GitHub dans reason.

### `assign`
Signature : `assign ROOT NUMBER`

ROOT connu, NUMBER numérique. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `issue-assign ROOT N add`, `backlog-sync`. Dans le terminal : `omac dashboard --act board "assign\tROOT\tNUMBER"`.
Assigne l'issue à l'utilisateur. Job : `Assigning you H ; assigning… ; Assigned you R`, key ROOT#NUMBER.
Erreurs communes root/number/arité/occupation ; refus GitHub dans reason.

### `unassign`
Signature : `unassign ROOT NUMBER`

ROOT connu, NUMBER numérique. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `issue-assign ROOT N remove`, `backlog-sync`. Dans le terminal : `omac dashboard --act board "unassign\tROOT\tNUMBER"`.
Retire l'utilisateur des assignés. Job : `Taking you off H ; unassigning… ; Took you off R`, key ROOT#NUMBER.
Erreurs communes root/number/arité/occupation ; refus GitHub dans reason.

### `place`
Signature : `place ROOT NUMBER COLUMN`

ROOT connu, NUMBER numérique, COLUMN next/mine/rest. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `next … add|drop`, `issue-assign`, `backlog-sync`. Dans le terminal :
`omac dashboard --act board "place\tROOT\tNUMBER\tCOLUMN"`.
Déplace la carte : Next ; hors Next et assignée à l'utilisateur ; hors des deux.
Job : `Moving H ; moving… ; Moved R`, key ROOT#NUMBER.
Erreurs communes root/number/column/arité/occupation ; refus GitHub dans reason.

### `pin`
Signature : `pin ROOT NUMBER`

ROOT connu, NUMBER numérique. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `next ROOT N toggle`. Dans le terminal : `omac dashboard --act board "pin\tROOT\tNUMBER"`.
Bascule dans/hors de Next (cache next-PROJECT.tsv).
Job : `Pinning H ; pinning… ; Next updated for R`, key ROOT#NUMBER.
Erreurs communes root/number/arité/occupation ; échecs de commande dans reason.

### `move`
Signature : `move ROOT NUMBER DIRECTION`

ROOT connu, NUMBER numérique, DIRECTION -1/1. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `next ROOT N swap DIR`. Dans le terminal :
`omac dashboard --act board "move\tROOT\tNUMBER\tDIRECTION"`.
Monte/descend l'issue dans Next. Job : `Moving H ; moving… ; Moved R`, key ROOT#NUMBER.
Erreurs communes root/number/direction/arité/occupation ; échecs de commande dans reason.

### `sync`
Signature : `sync ROOT`

ROOT connu. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `backlog-sync ROOT`. Dans le terminal : `omac dashboard --act board "sync\tROOT"`.
Recharge les issues puis le backlog. Job : `Syncing PROJECT ; syncing… ; Synced PROJECT`,
key ROOT. PROJECT vient des tables, sinon du basename de ROOT.
Erreurs communes root/arité/occupation ; refus réseau dans reason.

## Boucle

Ces verbes sont des **sorties immédiates**, même si le travail qu'ils
pilotent continue ensuite. Ils ne sont pas des jobs HTTP action.

### `loop-start`
Signature : `loop-start ROOT NUMBERS PARALLEL MERGE NAME? PROFILE? REVIEW? BUDGET? AGENT? MODE? ENV? AUTOPILOT?`

ROOT connu ; NUMBERS liste ou `-` (Next), PARALLEL - ou 1…8,
MERGE 0/1 ; NAME trimé, non vide ou `-` (voir lacune ci-dessus) ;
PROFILE `auto`, `serial`, `dependent` (vide ou `-` : auto) ; REVIEW `ai` ou `off` (vide ou `-` : ai) ;
BUDGET `wait` (chaque issue attend un budget suffisant, `omac loop start --wait-budget`) ou `-` (comme avant) ;
AGENT, MODE, ENV : ce avec quoi chaque issue démarre (`--agent`, `--mode`, `--env`), `-` : ce que Start présélectionne ;
un agent ou un environnement que le projet n'a pas est refusé.
Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `loop-control loop-start ROOT NUMBERS …` (les champs dans l'ordre de la signature). Dans le terminal : `omac dashboard --act board "loop-start\tROOT\tNUMBERS\tPARALLEL\tMERGE[\tNAME[\tPROFILE[\tREVIEW[\tBUDGET[\tAGENT[\tMODE[\tENV[\tAUTOPILOT]]]]]]]]"`. AUTOPILOT vaut `1` pour une boucle en autopilote (lignes `merge=auto`, #1128), sinon le `merge` demandé reste.
Démarre la boucle avec K issues à la fois, fusion automatique si MERGE=1.
Réponse : sortie immédiate. Erreurs communes root/numbers/parallel/merge/name/arité ; refus boucle dans output.

### `loop-stop`
Signature : `loop-stop ROOT`

ROOT connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `loop-control loop-stop ROOT`. Dans le terminal : `omac dashboard --act board "loop-stop\tROOT"`.
N'en démarre plus de nouvelles. Réponse : sortie immédiate.
Erreurs communes root/arité ; refus boucle dans output.

### `loop-clear`
Signature : `loop-clear ROOT`

ROOT connu. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `loop-control loop-clear ROOT`. Dans le terminal : `omac dashboard --act board "loop-clear\tROOT"`.
Retire la carte d'une boucle finie. Réponse : sortie immédiate.
Erreurs communes root/arité ; refus boucle dans output.

### `loop-approve`
Signature : `loop-approve WORKTREE`

WORKTREE connu non main. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `loop-control loop-approve WORKTREE`. Dans le terminal : `omac dashboard --act board "loop-approve\tWORKTREE"`.
Review/question/rapport approuvé : autorise l'étape ship.
Réponse : sortie immédiate. Erreurs communes worktree/arité ; refus boucle dans output.

### `loop-retry`
Signature : `loop-retry ROOT NUMBER`

ROOT connu, NUMBER numérique. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `loop-control loop-retry ROOT NUMBER`. Dans le terminal : `omac dashboard --act board "loop-retry\tROOT\tNUMBER"`.
Relance l'étape qui attendait l'utilisateur. Réponse : sortie immédiate.
Erreurs communes root/number/arité ; refus boucle dans output.

### `loop-autopilot`
Signature : `loop-autopilot ROOT NUMBER`

ROOT connu, NUMBER numérique. Exécuté par le Core (`coreAct`, `packages/code/core/coreActs.ts`), primitive : `loop-control loop-autopilot ROOT NUMBER`. Dans le terminal : `omac dashboard --act board "loop-autopilot\tROOT\tNUMBER"`.
Rend l'autopilote à une tâche que l'utilisateur avait reprise (note `took-over`, #1068) : la boucle merge de nouveau.
Réponse : sortie immédiate. Erreurs communes root/number/arité ; refus boucle dans output.

### `qa`
Signature : `qa WORKTREE`

WORKTREE connu non main. Commande : `omac dashboard --act board "qa\tWORKTREE"` (`board_qa`, `packages/code/lib/board.sh`).
Lance `omac qa run WORKTREE` détaché (#798), hors de la boucle : son verdict arrive dans `qa_verdicts`, le cockpit
le montre (`qa` de `/api/state`) et rien ne bouge, sauf si la tâche est à l'étape `qa` de la boucle : elle suit ce run
au lieu d'en lancer un second, et son verdict la fait avancer. Réponse : sortie immédiate. Erreurs communes worktree/arité ;
`A QA run is already running on …` quand un run tourne déjà sur ce worktree.

## CLI d'agent

### `agent-update`
Signature : `agent-update UPDATE`

UPDATE connu dans update.agents. Décidé par le Core (`packages/code/core/flows.ts`), primitives : `agent-update NAME`. Dans le terminal : `omac dashboard --act board "agent-update\tUPDATE"`.
Exécute la commande détectée pour son installation (brew/npm/autre).
Job : `Updating LABEL ; updating… ; Updated LABEL`, key `agent:UPDATE`.
LABEL est celui de update.agents, sinon UPDATE. Une CLI non en attente n'est
pas acceptée ici, mais peut toujours être choisie par start.
Erreurs communes update/arité/occupation ; échec de mise à jour dans reason.

## Hors de la liste testée

`edit ROOT NUMBER TITLE FILE` est dans `VERBS` mais n'a pas de cas
`VERB_CASES` : seul l'outil MCP `issue_edit` du compagnon l'envoie (`packages/conversation/core/mcp.ts`),
FILE étant le corps qu'il a écrit sous `omac-mcp-*` ; le cockpit passe par
`POST /api/issue/edit` (`issueEdit`, `packages/base/core/actions.ts`). Les deux sont exécutés par le Core
(`coreAct`, `packages/code/core/coreActs.ts`) : la primitive `issue-edit ROOT NUMBER TITLE FILE`, puis
`backlog-sync ROOT`. `issue ROOT N` et `url|URL` existent dans `board_act` mais pas dans
`VERBS` : `/api/act` répond `unknown action: …`.
