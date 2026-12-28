# Workers de tâches : le VPS décide, les tâches tournent ailleurs

Avec `OMAC_WORKERS=on`, une tâche (son worktree, son agent, son environnement) peut tourner sur une autre
machine du tailnet, un **worker** (un Mac, un mini-PC Linux), pendant que le VPS garde le Core, `omac.db`,
la boucle, le compagnon, les routines et le cockpit. Le worker appelle le Core, jamais l'inverse : il
rapporte des faits, le Core décide et écrit l'état. Sans worker appairé, rien de ce document ne s'applique.

## 1. Résumé et vocabulaire

| Terme | Sens |
|---|---|
| Worker | Une machine du tailnet où tourne le démon `omac worker`, appairé au Core. Le VPS est le worker implicite `local`. |
| Tâche distante | Une tâche dont le worktree et l'agent sont sur un worker autre que `local`. |
| Placement | Le choix par omac de la machine d'une tâche à qui rien n'en impose une (#1204, § 7) : ce serveur tant qu'il a de la place, sinon le worker qui en a le plus. |
| Bail (*lease*) | Le droit, détenu par un seul worker, de faire tourner une tâche (`root#number`). Il vit toute la vie de la tâche. |
| Époque | Un entier qui augmente chaque fois que la tâche change de worker. Un ordre ou un événement d'une époque périmée est refusé. |
| Heartbeat | Le signe de vie du worker : chacune de ses requêtes au Core renouvelle ses baux. |

Le worker n'ouvre aucun port vers le Core ; git (la branche poussée) est la seule synchro du code. Rien
dans le protocole n'est propre au Mac.

## 2. Ce qui suppose la machine de l'agent

Le chemin local suppose que le Core et le bash partagent une machine : processus enfants (`omac()`,
`prim()`) et fichiers du dossier d'état. Pour une tâche distante, chaque mécanisme est **relayé** (le
worker l'envoie en événement, le Core l'écrit, § 3.5), **routé** (un ordre exécuté sur le worker, § 3.2),
**décidé par le Core**, ou **indisponible** (dit par la carte, § 9).

| # | Mécanisme | Pour une tâche distante |
|---|---|---|
| H1 | Hooks des agents (`cmd_agent_hook`, `sess_claude_hooks`) | identiques sur le worker, dans son `STATE` ; relayés en faits `turn`, `session`, `prompt`, `activity` et déclaration `question` |
| H2 | Hooks qui lisent tmux et l'état (`sess_deliver_ask`, `sess_plan_answer`) | mêmes options tmux sur le worker ; pas de compagnon sur un worker |
| H3 | Pont stream (`packages/agents/lib/stream.ts`, `stream/<s>/…`) | sortie relayée (faits `settings`, `process`, déclarations `question`, `plan`, `permission`, `suggestion`) ; entrée par l'inbox du worker (`agent-send`, `agent-answer`) |
| H4 | Transcripts (`transcript_find`, `pinnedTranscript`) | relayé par lignes entières (fait `transcript`), écrit sous `STATE/remote/<worker>/transcripts/` |
| H5 | `omac report` (`proof_report_write`) | écrit dans le `STATE` du worker sans `packages/agents/core/lane.ts` ; relayé en déclarations `report` et `attachment` |
| H6 | Demande de livraison (`deliver/*.request`) | déclaration `deliver`, réécrite par le Core dans son `STATE/deliver` |
| H7 | Livraison (verbe `deliver`) | `deliver-prepare` et `push` sur le worker ; la PR ouverte par le VPS depuis la branche poussée (`pr-open`, `shipRemote`) |
| H8 | Bouton Tester (`prim_test_run`) | ordre `test-run` ; sortie relayée en fait `test` |
| H9 | Statut des agents (`tmux_agents`) | vient des événements du worker |
| H10 | Entrée de l'agent | l'inbox stream du worker |
| H11 | Clé de la tâche (`path`) | le chemin **sur le worker**, avec la colonne `worker` ; aucune lecture `git -C` du Core sur ce chemin (§ 3.4) |
| H12 | Naissance d'une ligne de tâche | le domaine `remote-tasks` (§ 3.4) |
| H13 | Purge des preuves (`state_purge_proof`) | épargne les dossiers des tâches de `remote-tasks` |
| H14 | Front et relais (`packages/code/core/frontRelay.ts`, `front_expose`) | le front tourne sur le worker ; son démon tient le relais, ouvert tant que la tâche est la sienne une fois son port connu (même front arrêté : il rend une page qui se recharge seule), et `omac worker front` sert ce relais sur le tailnet (§ 6), toujours lui, confronté à `tailscale serve status` à chaque passe ; l'adresse, l'état de la fenêtre dev, le port et la raison d'une adresse absente (le premier maillon qui ne répond pas, `front_hops`) remontent dans `remote-tasks` (`front`, `dev`, `port`, `unpublished`) ; ordres `front-restart` et `front-logs` |
| H15 | Pile Docker et services du worktree | montés par le worker avec son Docker (OrbStack sur le Mac), sur la base de **sa** pile principale ; `.env` du projet reçus du VPS (§ 5) ; une pile qui ne démarre pas remonte en faits `stack`, `stack-progress` ; le dernier `omac check` en fait `check` ([ENVIRONMENTS.md](ENVIRONMENTS.md) § 9.2) |
| H16 | Checkpoints (`checkpoint_agent`) | pris sur le worker, mais ni diff par tour ni retour en arrière |
| H17 | Journal des commandes (`command_journal_record`) | écrit en JSONL sur le worker (`worker_joined`), relayé en fait `command` vers `recordCommand` |
| H18 | TMPDIR par session (`agent_tmpdir`) | tel quel sur le worker |
| H19 | Secrets et réglages (`sess_env_args`, `project_load`) | secrets du worker (`agents.env`, trousseau) ; réglages qui décident la tâche envoyés par le VPS (§ 5) |
| H20 | Mémoire automatique (`project_memory_dir`) | celle du projet sur le VPS (`memory/` du dossier de projet), servie au Start, écrite par le Core (§ 5) |
| H27 | Dossier de projet (`~/Projets/<slug>` : `AGENTS.md`, ressources, `files/`) | reste sur le VPS : ses règles et ressources dans le brief calculé sur le VPS, un fichier de `files/` à la demande (`omac files get`, § 5) |
| H21 | Supervisor (`supervise_permission`) | décidé par le Core (§ 6) |
| H22 | Comptes de l'agent (`pool_pick`) | le pool du VPS choisit le compte, le worker reçoit son `setup-token` (§ 5) ; `gh` est celui du worker |
| H23 | Démarrage (`issue_start`) | le VPS fait la partie GitHub (`issue-branch`), le worker la partie machine (`task-start`) ; un `task-start` refusé, tout de suite ou plus tard, efface la branche créée si aucun commit n'y est (§ 5) |
| H24 | Reprise (`resume_text`) | depuis la branche poussée et le dernier `report.json` relayé (`resume-brief`, § 4) |
| H25 | Conversation passée à un autre agent (`agent_switch`) | indisponible |
| H26 | Boucle (`decide`) | démarre sur le `PROJECT_WORKER` du projet par le Core (§ 7) ; **Fait** (#1203) : ne démarre que sur une machine sous sa limite d'agents et pas pleine (§ 7) |

## 3. Frontière Core ↔ worker

### 3.1 Transport : le worker appelle `omac serve`

Le worker est un démon Node (`omac worker run`, `packages/workers/core/worker.ts`, brique workers ; ce qu'il garde à côté des tâches, le relais de leurs fronts, est un service que code lui donne : `registerTaskService`, `packages/code/core/workerServices.ts` par `OMAC_WORKER_SERVICES`), lancé par launchd sur macOS et systemd
sous Linux. Il parle à `omac serve` en HTTPS sur le tailnet (`OMAC_SERVE_PUBLIC_URL`, derrière
`tailscale serve`). Les routes sont dans `packages/cockpit/core/api.ts` :

| Route | Rôle |
|---|---|
| `POST /api/worker/poll` | Long-poll : les ordres en attente pour ce worker, ou rien. Chaque appel est un heartbeat et porte l'inventaire du worker (§ 5). |
| `POST /api/worker/result` | Le résultat d'un ordre (`{order, epoch, code, out}`, au format de `parsePrim`). |
| `POST /api/worker/events` | Un lot de faits et de déclarations d'une tâche (§ 3.5). |
| `POST /api/worker/token` | Le `setup-token` du compte de la tâche (§ 5). |
| `POST /api/worker/memory` | La mémoire automatique du projet (§ 5). |
| `POST /api/worker/env` | Les `.env` du projet (§ 5), par le bail d'une tâche (`{task, epoch}`) ou par l'ordre `env-prove` que ce worker exécute pour ce projet, tant qu'il n'a pas répondu (`{order, root}`, `machineOrder`). |
| `POST /api/worker/test-account` | Le compte de test du projet (§ 5). |
| `POST /api/worker/files` | La liste des fichiers de `files/` du dossier de projet, ou l'un d'eux (§ 5). |
| `POST /api/worker/lessons` | Les leçons proposées sur le worker avant que ses rapports ne les portent (#1906), envoyées une fois au démarrage du démon ; le Core rattache chacune à sa tâche par le bail (son worktree, sinon son issue et sa branche, sinon son issue et le dossier du dépôt), la propose et répond les id pris, gardés dans `worker-lessons.json`. |
| `POST /api/worker/upload` | Une pièce jointe du chat (`STATE/uploads`) nommée dans un message pour la tâche (§ 5). |
| `POST /api/worker/input` | Le stdin d'un ordre en attente (`{task, epoch, order}`) : la valeur d'`env-set`, donnée une fois (§ 5). |
| `POST /api/worker/supervise` | Une demande de permission de l'agent (§ 6). |
| `POST /api/worker/mcp` | Un appel d'outil MCP de l'agent de la tâche (artefact, carte, note au compagnon), exécuté sur le Core (#1891). |

Les routes qui portent une tâche (`token`, `memory`, `env`, `test-account`, `files`, `supervise`, `events`, `mcp`) sont refusées à un autre
worker que celui du bail, à une époque périmée et à un bail ni `waiting` ni `live`.

Les outils MCP de l'agent d'une tâche (rôle `task` : `artifact`, `propose`, `proposal_report`, `note_orchestrator`)
tournent sur la machine de l'agent, dont l'état ne tient pas la tâche. Sur une machine jointe, pour un worktree qui a
un bail (`worker-lease`), le serveur MCP les envoie au Core (`packages/workers/core/mcpRelay.ts`, enregistré par
`registerToolRelay`) : le Core vérifie le bail et exécute l'outil pour le worktree **du bail**, jamais pour un chemin
donné par l'agent. Le contenu ou le fichier d'un artefact part par morceaux de `FILE_MAX_BYTES` (comme les pièces
jointes du relais, `addPiece`, 20 Mo au plus) et n'est publié qu'entier ; un envoi interrompu ne publie rien et ses
morceaux sont effacés au bout d'un jour. Core injoignable : l'outil répond que rien n'a été fait et qu'il faut le
rappeler ; sans réponse dans les 120 s, qu'il faut vérifier avant de le rappeler. Sur le Core et pour une session
libre, rien ne change.

Authentification : un **jeton de worker**, appairé comme un appareil (`omac worker pair`, haché dans
`serve.devices`) mais d'une autre portée : il n'ouvre que `/api/worker/*`, et un jeton d'appareil n'ouvre
pas `/api/worker/*`. Avec `OMAC_SERVE_TAILSCALE_USERS`, un appareil tagué n'a pas de
`Tailscale-User-Login` : les routes `/api/worker/*` acceptent le jeton seul (`identityAllowed`).

Pourquoi le worker appelle plutôt qu'un SSH du Core : aucun port entrant sur le Mac, l'authentification
du cockpit réutilisée, et un Mac en veille n'est qu'un heartbeat absent.

### 3.2 Ce que le worker exécute

Une **liste fermée**, `ORDERS` (`packages/workers/core/workers.ts`), tenue des deux côtés : le Core n'envoie qu'elle, le
worker refuse le reste (code 2). `prim()` (`packages/base/core/prim.ts`) route une primitive de cette liste vers le
worker du bail de la tâche au lieu de lancer `omac prim` en local. Le reste (`pr-*`, `issue-*`,
`branch-delete`, `backlog-sync`, `deliver-gate`, `loop-*`, l'ouverture de la PR) tourne sur le VPS.

| Ordre | Sur le worker |
|---|---|
| `task-start` | `TASK REPO BRANCH AGENT ACCOUNT PROMPT [MODE EFFORT MODEL ENV STACK SETTINGS PROJECT ROLE]` : clone le dépôt absent (`project_conf_clone`, avec le compte GitHub du projet reçu dans `SETTINGS`, sinon le compte `gh` actif du worker ; en `~/Projets/PROJECT/dev/ROLE` quand le VPS les donne, § 5) ou le met à jour, crée le worktree sur la branche déjà créée par le VPS (ou retrouve celui qui existe) ; pour une tâche `ROOT#free-<nom>` sans BRANCH (session libre, #1904), un worktree `<nom>` détaché sur la base, dans le flow `free`, lance l'agent en stream dans le mode, l'effort et le modèle du Start, monte l'environnement. `ACCOUNT` est l'id du compte, jamais son jeton ; `SETTINGS` le JSON des réglages du VPS (§ 5) |
| `agent-switch` | le worker reprend la demande et les échanges récents sur place, dans la même session. Une interruption exige le choix explicite `interrupt` |
| `agent-send` | dépôt d'un message dans l'inbox stream ; l'ordre porte aussi le worktree : un agent parti y est relancé sur ce message, comme une tâche locale (`agent-prompt`, #1964) |
| `agent-answer` | `SESSION key\|plan TOUCHES [PLAN]` : la réponse de *Needs you* (verbes `keys`, `plan` : `agentAnswer`, `packages/agents/core/agentActs.ts`, routés par `prim`) |
| `agent-stop` | arrêt de l'agent (aussi le verbe `stop` du cockpit) ; répondu avec le code 0, il met fin au statut de l'agent sur le Core, même quand il n'y avait plus rien à arrêter (§ 3.4) |
| `commit` | `prim_commit` |
| `deliver-prepare` | `PATH ASKED [GATE REFUSAL ITEM]` : commit et contrôles rapides, sans PR ; `GATE` et `REFUSAL` viennent de `deliver-gate` sur le VPS (§ 5) ; `ITEM`, l'élément d'un lot (§ 7) |
| `push` | push de la branche |
| `worktree-remove` | nettoyage ; réussi, il libère le bail, et le Core garde le bilan |
| `test-run` | le bouton Tester (`PROJECT_TEST` reçu du VPS) |
| `front-restart` | la pile et le serveur de dev du worktree |
| `front-logs` | `PATH [LINES]` : la fin du journal du front (`remoteLogs`). Une lecture (`READ_ORDERS`) : sa ligne de `worker_orders` est effacée une fois répondue, et le worker ne garde pas sa réponse |
| `env-set` | `PATH FILE KEY` : une variable cachée de la tâche (bouton « Définir KEY… » d'un `omac report --secret`, `secret` de `packages/base/core/actions.ts`) posée dans le `.env` du worktree sur le worker (`project_conf_env_set`, mêmes contrôles qu'en local ; jamais `.env.production*` ni `.env.prod*`). La valeur n'est pas un argument : le worker la demande par `POST /api/worker/input` et la donne en stdin (§ 5) |
| `pool-align` | **Aligner** de la vue Machines (`askPoolAlign`, `POST /api/workers/pool-align`) : un ordre sans tâche, accepté même quand des agents travaillent, pas doublé tant qu'il attend. Le worker aligne son pool de plugins et skills sur celui du Core (§ 8, `omac worker pool`) et répond son état (`pool.json`), envoyé avec l'inventaire au poll suivant |
| `env-prove` | `ROOT REPO BASE SETTINGS [PROJECT ROLE]` : un vrai démarrage de l'environnement du projet dans une copie jetable ([ENVIRONMENTS.md](ENVIRONMENTS.md) § 10). Un ordre sans tâche (`askMachine`), 20 minutes au plus. Sa réponse porte une capture : ni le worker ni `worker_orders` ne la gardent, elle va à la brique qui a envoyé l'ordre (`registerOrderAnswer`), même si le Core a redémarré entre-temps |
| `update` | **Mettre à jour** de la vue Machines (`askUpdate`, `POST /api/workers/update`) : un ordre sans tâche, refusé tant qu'un agent du worker travaille ou qu'une tâche y démarre (`busyOn`). Il porte le commit du VPS (`omacVersion`) : le worker fait `omac update` jusqu'à ce commit exactement (`OMAC_UPDATE_COMMIT`, `update_pull_locked`, refusé avec la raison s'il n'est pas sur origin ou que des changements locaux gênent), répond `{commit, date}` puis relance son démon (`omac worker restart` : `systemctl --user --no-block restart`, ou `launchctl kickstart -k`). Une mise à jour déjà en file, ou déjà faite vers ce commit, n'est pas doublée |
| `computer-use-install` | **Installer** de Réglages › Agents › Computer use (§ 10) : un ordre sans tâche, refusé hors macOS (code 2). Cua Driver par son installeur, en version épinglée (`OMAC_CUA_DRIVER_VERSION`), sans connexion aux autres agents (`CUA_DRIVER_NO_CONNECT=1`), télémétrie coupée ; l'identifiant `com.trycua.driver`, `codesign --verify --deep --strict` et Gatekeeper (`spctl --assess`) doivent passer, sinon l'app est refusée : jamais lancée ni donnée à un agent |
| `computer-use-apply` | `resume|renew MANIFESTE POLITIQUE` (en base64) ou `0` : pose le manifeste et relance le service par le LaunchAgent `com.trycua.cua-driver` en mode `bounded` (§ 10). `resume` (**Activer**, **Reprendre**) lève un Arrêt ; `renew` (la liste changée, le renouvellement) jamais : sous un Arrêt, il ne fait que poser les fichiers. `0` (**Désactiver**) décharge le service et désactive son LaunchAgent, gardé `bounded` |
| `computer-use-stop` | **Arrêter** : `cua-driver revoke --all`, la marque `stopped` écrite dans `STATE/computer-use/`, le service déchargé et désactivé même si le revoke échoue ; tout le Mac jusqu'à **Reprendre** |
| `computer-use-grant` | **Ouvrir sur le Mac** : le guide des autorisations macOS s'ouvre sur l'écran du Mac |
| `computer-use-apps` | une lecture (`READ_ORDERS`) : les applications installées du Mac et leurs icônes, pour choisir celles qu'on autorise |

Un ordre est idempotent par son identifiant (`OMAC_ACTION_ID`, posé par `step()` de `packages/code/core/flows.ts`) :
renvoyé après une coupure, le worker rend le résultat gardé. Un ordre qui a échoué sur ce worker à cette
époque est renvoyé en nouvelle tentative (`<id>#2`, `<id>#3`…, `enqueue`) quand l'étape le relance ; un
ordre réussi n'est jamais rejoué.

### 3.3 Ce que le worker renvoie

Le démon surveille, dans son `STATE` et pour ses seules tâches, les fichiers que les hooks, le pont stream,
`omac report` et le journal des commandes écrivent (`sourcesOf`, `packages/workers/core/worker.ts`). Deux boucles
séparées : le relais des faits (toutes les 2 s) n'attend jamais la lecture du git et du front (`omac worker stats`
et `front`, toutes les 15 s, les tâches lues ensemble, `look`), qui tient aussi les relais des fronts : un git lent
ou un Tailscale qui ne répond pas ne retarde ni une question, ni un tour, ni un transcript. Il n'envoie aucun
fichier : chacun devient un **fait** ou une **déclaration** (§ 3.5). Le Core vérifie le lot contre le bail
(`acceptBatch`, `packages/workers/core/workers.ts`), le garde dans `worker_events` (`packages/workers/core/relay.ts`, seul écrivain) et écrit
l'état de la tâche là où il le lit pour une tâche locale ; les décisions du Supervisor ne sont pas
relayées (§ 6).

Le transcript et le journal des commandes partent par lignes entières, au plus `BATCH_MAX_BYTES` (250 Ko)
par lot (`wholeLines`). Une ligne qui ne tient pas dans le lot part seule dans le suivant ; une ligne plus
grande qu'un lot est sautée et, dans le transcript, remplacée par
`{"type":"omitted","uuid","timestamp","omitted":{"type","bytes"}}`, que le chat montre comme omise. Le
relais ne bloque donc jamais sur une ligne. La copie du Core étant plus courte, le démon garde sa taille
(`kept`, dans `worker-relay.json`) et l'envoie comme offset. `BATCH_MAX_BYTES` compte tout ce que le lot porte, une fois
échappé en JSON ; seule une ligne envoyée seule peut le dépasser. Un lot refusé (400) est écrit dans le journal du Core
(`journalctl --user -u omac-serve`), avec la tâche (en-tête `x-omac-task`) et la taille.

Chaque passage (`relayRound`) envoie au plus un lot par tâche. Une pièce jointe de plus de 150 Ko part un morceau par
passage, les passages s'enchaînant sans attente tant qu'il reste un morceau : elle ne retient ni les autres tâches, ni les
nouvelles de la sienne. Si elle change après un premier envoi ou entre deux morceaux, elle ne repart qu'après 30 s sans
écriture (`SETTLED_MS`), et le rapport ne l'attend pas. Les journaux de console que le navigateur de l'agent écrit
dans le dossier de preuves (`console-<date>.log`) restent sur le worker ; joints par `omac report --file`, ils partent
comme toute pièce jointe.

### 3.4 La tâche distante dans l'état du Core

Le domaine `remote-tasks` (`packages/base/core/store.ts`) a une ligne par tâche distante : `path` sur le worker, `root`
du projet sur le VPS, `branch`, `issue`, `worker`, `epoch`, `lease`, `session`, les colonnes git du dernier
heartbeat (`ahead`, `added`, `removed`, `dirty`, `unpushed`, `upstream`, `head`), et `front`, `dev`,
`stack`, `port`, `unpublished`, `title`, et `since`, l'heure où le worker a répondu au dernier `task-start` de l'époque
(`waiting` tant qu'il n'a pas répondu, #1971), tant qu'aucun tour de l'agent n'a été entendu (`-` ensuite). Tant
qu'aucun statut relayé n'est arrivé, une tâche de bail `waiting` ou `live` « démarre » (`held=starting`), jamais
« T'attend » ; passé 300 s depuis `since` (jamais en `waiting`), elle est `start-stalled`, comme une tâche locale (#1935). Un démarrage en cours n'est ni une fin de tâche ni un arrêt (`undelivered`, `packages/code/core/settled.ts`,
#1944) ; `start-stalled` en est un. Seul `packages/workers/core/workers.ts` l'écrit (`projectRemoteTasks`). Les faits que lit
le bash (`state_remote_tasks`, `packages/code/lib/state.sh`) le fusionnent aux tâches locales : la ligne d'une tâche
distante prend ses colonnes git du worker, jamais d'un `git -C`. La colonne `worker` de `tasks` est vide
pour le VPS. Un bail libéré n'est plus dans `remote-tasks`. Les transitions : `docs/TRANSITIONS.md`.

**La fin de l'agent** (#1964). La colonne `agent` dit son processus : `up` ou `gone`, lu par le worker toutes les 15 s avec le
git (`tmux_agent_state`, `omac worker stats PATH SESSION`) dans la session de la tâche, jamais dans une plus ancienne restée
sur le même worktree (#1972), ou `died`, que le Core seul décide. Dès que le worker répond à un
`agent-stop` (code 0) ou ne voit plus le processus, le Core retire son statut, son activité et sa question (`agentOff`,
`packages/workers/core/relay.ts`) : la tâche n'est plus `working`, elle ne retient plus ni la mise à jour du worker
(`busyTasks`) ni les messages en file. Parti au milieu de son tour (`working` ou `blocked`) sans qu'un ordre l'arrête ou le
remplace, l'agent est `died` (`agentEnded`) : la tâche passe en *Needs you* (`held=agent-gone`) avec **Relancer**, sa fin est un
échec (`failed`), et un message en file ou envoyé le relance. Un ordre qui démarre l'agent (`agent-send`, `agent-switch`,
`task-start`) remet `up` ; un agent revu vivant renvoie son statut (`nextBatch`).

### 3.5 Événements : le worker rapporte, le Core décide (#1158)

Un worker n'écrit jamais d'état : il rapporte, le Core seul décide et écrit. Tout ce qui circule tombe dans
**une seule** de trois catégories :

| Catégorie | Exemples | Qui l'écrit |
|---|---|---|
| **Fait observé** | tour de l'agent, commande exécutée, test, fichier de mémoire, état de la pile | le worker le rapporte, horodaté, avec son époque ; jamais interprété sur le worker |
| **Déclaration de l'agent** | plan, question, permission, rapport, demande de livraison | le worker la relaie telle quelle ; elle ne change aucun état par elle-même |
| **Décision du Core** | statut, rapport, livraison, reprise | le Core seul, avec la référence des événements sur lesquels elle repose |

Les événements arrivent par `POST /api/worker/events`, dans un lot (`EventBatch`, `packages/workers/core/relay.ts` :
`task`, `epoch`, `seq`, liste `events`). Chaque événement porte l'enveloppe :

```json
{ "id": "<seq du lot>.<rang>", "at": 1763460000.123, "kind": "fact|declaration", "type": "…", "source": "…", "data": {} }
```

`id` est unique pour une tâche et une époque ; `at` est l'heure de la machine qui observe. Un lot d'une
époque périmée est refusé (`stale`), un lot déjà reçu ignoré (`duplicate`). Un événement d'un autre
`type`, ou qui ne concerne pas la tâche du bail, est refusé seul (`refused` : `event <id>`). `worker_events`
garde chaque événement accepté (30 jours et la dernière époque) sans son volume (la taille seule d'un
transcript, d'une pièce, d'une sortie). `PROTOCOL` (`packages/workers/core/workers.ts`) vaut 3.

**Faits** (`<s>` est la session du bail ; `null` dit que le fichier du worker a disparu) :

| `type` | `data` | Écrit par le Core |
|---|---|---|
| `turn` | `{ state, at, session, turn, seq, by }` (`working`, `blocked`, `done`, `idle`), `state: null` sans | `STATE/agents/<s>`, puis décision `status` (`laneAgent`) |
| `session` | `{ session }` annoncée au `SessionStart` | `STATE/agents/<s>.session`, puis décision `status` |
| `prompt` | `{ at }`, l'heure du dernier message de l'utilisateur | `STATE/agents/<s>.prompt` |
| `activity` | `{ kind, tool, detail, since, … }`, `kind: null` sans | `STATE/activity/<s>` |
| `settings` | `{ mode, model }` du pont stream | `STATE/stream/<s>/settings` |
| `process` | `{ state: "stopped", reason }` quand le pont a lâché Claude, `{ state: "running" }` ensuite | `STATE/stream/<s>/fallen` |
| `transcript` | `{ offset, text }`, des lignes entières à l'offset de la copie du Core (§ 3.3) | `STATE/remote/<worker>/transcripts/<s>.jsonl`, épinglé par `STATE/transcripts/<s>` |
| `command` | `{ command, exit, started, ended, failed, output }`, coupés et masqués sur le worker | `recordCommand` (`packages/agents/core/commands.ts`), sous le chemin du bail |
| `test` | `{ id, output }`, le run du bouton Tester | `STATE/tests/<id>/output` si ce run est celui de la tâche ; code et durée viennent de la réponse de `test-run` |
| `file` | `{ name, base64 }` ou `{ name, gone: true }`, un fichier de la mémoire de la tâche (150 Ko au plus, `name` relatif de segments simples) | la mémoire du projet sur le VPS (`applyMemoryFact`, `packages/agents/core/memory.ts`), § 5 |
| `stack` | `{ state, reason, tries }` du `stack-held` du worktree, `state: null` une fois levé | colonne `stack` de `remote-tasks`, d'où `held` `stack-failed:RAISON` de la carte |
| `stack-progress` | `{ text }`, les étapes et la fin des logs d'une pile en échec, `null` à la fin | `STATE/remote/<worker>/stack/<preuve>.progress`, lu par `stack_progress_of` |
| `check` | `{ text }`, le dernier `omac check` du worktree, `null` sans | `STATE/remote/<worker>/check/<preuve>.txt`, montré par `omac check PATH` sur le VPS |

**Déclarations** (`tool` dit par quel canal l'agent l'a dite) :

| `type` | `data` | Écrit par le Core |
|---|---|---|
| `question`, `plan`, `permission` | `{ channel: "hook\|stream", context, question, choices: [{ key, label, value }] }`, `question: null` une fois répondu | `STATE/agents/<s>.ask` (puis décision `status`) ou `STATE/stream/<s>/ask` |
| `suggestion` | `{ text, at }`, le prochain message prévu par Claude | `STATE/stream/<s>/suggestion` |
| `report` | `{ report }`, le `report.json` entier | `report.json`, une ligne de `reports.jsonl` (si l'heure ou le statut change), `pages` du dossier de preuve du bail ; chaque phrase de `lessons` (`omac report --lesson`) proposée en leçon au checkout du bail (`proposeReportLessons`, #1906) ; puis décision `report` (`laneReport`) |
| `attachment` | `{ name, base64 }` ou `{ name, gone: true }` ; au-delà de 150 Ko, en morceaux `{ name, base64, offset, size }` | le fichier du dossier de preuve (ni `report.json`, ni `reports.jsonl`, ni `pages`) ; les morceaux s'assemblent dans `.<name>.part`, renommé au dernier ; un morceau après un trou est refusé |
| `deliver` | `{ path, asked }`, la demande de livraison à l'arrêt | `STATE/deliver/<crc32 du chemin>.request`, si `path` est celui du bail |

Une déclaration n'est jamais une transition : un plan déclaré ne fait passer la tâche en plan que par une
décision du Core.

**Décisions** : jamais reçues d'un worker (un lot qui en contient est refusé, 400). Après un lot,
`packages/agents/core/lane.ts` corrige la ligne de la tâche (statut, *Needs you*, colonne, question du rapport), et la
décision est gardée dans `worker_events` (`kind` `decision`, `type` `status` ou `report`, `id`
`<seq>.status` ou `<seq>.report`) avec sa `basis`, les `id` des événements qui la fondent.

Ajouter un événement : son `type`, sa catégorie et son `data` dans ces tables, son cas dans
`packages/code/core/relay.test.ts`.

## 4. Bail, heartbeat, worker injoignable

La table `task_leases` (`task`, `worker`, `epoch`, `renewed_at`, `state`, `agent`, `account`, `path`, `session`…)
est écrite par `packages/workers/core/workers.ts` seul. États : `waiting`, `live`, `silent`, `lost`, `waited`, `moved`,
`abandoned`, `released`.

```
            heartbeat                      > 60 s
  live  ──────────────►  live   ───────────────────────────────►  silent
   ▲                                                                │
   │ heartbeat                                > 600 s               │
   └──────────── silent ◄─────────────────────  (10 min)            ▼
                                                                  lost ──► Needs you
```

- `waiting` : le Start est fait, le worker n'a pas encore pris la tâche (hors ligne : `held=worker-offline`,
  la tâche part au premier heartbeat, jamais ailleurs). La carte, l'avis et le job disent « en attente du worker », jamais
  « démarrée » (`startWaits`, #2119) ; un `task-start` qui échoue plus tard est réglé par `settleStarts` (§ 5).
  Un démarrage encore en attente s'annule (#1964, `cancelStart`) : par l'utilisateur, dans le panneau de sa machine
  (`POST /api/workers/cancel-start {task}`, les `starts` de `GET /api/workers`), ou par le Core quand l'issue de la tâche
  (et celles de son lot) n'est plus parmi les issues ouvertes, lues en entier après la demande (`ageLeases`). Le bail est
  libéré, l'ordre clos, la branche reste. Un worker qui l'avait déjà commencé reçoit l'arrêt de l'agent en réponse.
- `live` : le worker renouvelle son bail à chaque poll.
- `silent` (`DEFAULT_SILENT_SECONDS`, 60 s) : la carte le dit, rien d'autre ne change ; la veille du Mac
  passe par là.
- `lost` (`DEFAULT_LOST_SECONDS`, 600 s) : la tâche passe en *Needs you* (`held=worker-lost`, verbe
  `worker-lost`) avec trois choix : **attendre** (le bail passe `waited`, plus de *Needs you*, le worker
  la ranime au retour), **reprendre sur…** un autre worker ou le VPS (`moveLease`), **abandonner** (la
  branche poussée et la PR restent).
- PR fusionnée (#2046) : le bail d'un worker qui se tait reste `silent`, jamais `lost`, sans rien te demander. La page de la
  tâche le dit, et omac la nettoie au retour du worker.
- `released` : le `worktree-remove` de son nettoyage a réussi sur le worker ; ou sa PR est fermée sans fusion et son worker se
  tait (`ageLeases`), sauf si un `worktree-remove` de son époque attend encore ; ou sa PR est fusionnée et son worker n'est
  plus appairé. Ses
  ordres en attente sont clos (`superseded`, code 2), et elle quitte `remote-tasks`.
- **Jamais de relance automatique ailleurs.** La boucle (`decide`, `packages/code/core/loop.ts`) ne démarre, ne relance
  ni ne livre une tâche dont le bail n'est pas `live`.

**Reprise contrôlée** (décision de l'utilisateur, `answerLostWorker`, `packages/code/core/flows.ts`) : le Core incrémente
`epoch`, attribue le bail au nouveau worker, qui crée un worktree neuf depuis la **branche poussée** et
lance l'agent sur le texte de reprise (`resume-brief`, `resume_text` nourri du dernier `report.json`
relayé). Ce qui n'était pas poussé est perdu ; la carte le dit avant de confirmer. Une reprise sur le VPS
laisse un bail `local` qui garde l'époque.

**Verrou par époque** : chaque ordre et chaque événement porte l'époque. Un worker qui revient avec une
époque périmée voit ses événements refusés et reçoit l'ordre d'arrêter l'agent de cette tâche, sans rien
effacer. Deux agents ne peuvent donc jamais écrire pour la même issue.

## 5. Comptes et identifiants par worker

- **Codex** utilise un compte connecté sur le worker (`codex login` ou
  `omac pool connect codex NOM`). Le worker publie sa disponibilité (`codexReady`)
  et celle de son pool (`codexPool`). Les identifiants OpenAI restent sur la machine.
  Si aucun agent ni modèle n’est imposé et que le VPS n’a aucun compte Claude
  utilisable, une nouvelle tâche peut passer à Codex quand les deux pools le prévoient.
  Un choix explicite de Claude est conservé. Le bail conserve l’agent pour la suite
  du lot et les reprises. Pour revenir à Claude, le VPS choisit un compte et
  autorise son jeton pendant le démarrage. Un transfert refusé garde le bail initial.
  Le serveur MCP du rôle tâche reste local au worker. Le pilotage distant passe
  par le rôle orchestrateur du VPS et les ordres du Core.
- **Le compte Claude d'une tâche vient du VPS** (#1188). Le VPS garde un `claude setup-token` par compte de
  son pool, saisi masqué dans Réglages › Comptes (`/api/secret` `pool-token` → `omac pool token-set ID`,
  sur stdin) et rangé par `secret_set` (`CLAUDE_ACCOUNT_TOKEN_<id>`, trousseau, `secret-tool` ou
  `STATE/secrets` en 600 ; jamais `agents.env`, `config.sh` ni `omac.db`) avec le jour de sa saisie.
- **Choix** : `issue-branch` (Start) et `resume-brief` (reprise) rendent l'id que `pool_worker_pick`
  obtient de `workerPick` (`packages/agents/core/tokens.ts`) : le `pick` du pool du projet (`packages/agents/core/pool.ts`, seuil
  `OMAC_USAGE_STOP` sur l'usage relevé par le VPS) parmi les comptes actifs qui ont un jeton non expiré ;
  le compte du projet quand il n'a pas de pool. Sans compte, le Start est refusé avant toute branche, la
  reprise avant de déplacer le bail, avec la raison de chaque compte. Le Core garde l'id sur le bail
  (`leaseAccount`) et le passe en `ACCOUNT` de `task-start`.
- **Transmission** : le jeton n'est **jamais** un argument d'ordre (gardés dans `worker_orders.args`,
  `worker-orders.json`, visibles par `ps`). `task-start` note le bail sur le worker (`worker-lease`,
  `ÉPOQUE TÂCHE`) et `project_task_account_apply` vide `PROJECT_CLAUDE_CONFIG_DIR`. À chaque lancement de
  l'agent (Start, reprise, changement d'agent), `omac worker with-token` demande le jeton
  (`POST /api/worker/token`, `tokenAccount`) et le pose dans l'environnement du seul processus de l'agent
  avant `exec`. Il retire `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CONFIG_DIR` et
  `CLAUDE_CODE_USE_BEDROCK|VERTEX|FOUNDRY`, qui passeraient devant ; un `apiKeyHelper` des réglages Claude
  du worker n'est pas retiré, il n'en faut pas.
- **Limites du jeton** : un `setup-token` ne fait que des requêtes de modèle (ni Remote Control ni
  connecteurs claude.ai ; les MCP locaux marchent). omac lui compte un an depuis sa saisie, prévient un mois
  avant par la boîte de réception (`warnExpiring`) et sort du choix un jeton expiré. Un jeton révoqué avant
  n'est pas détecté : l'agent échoue à sa première requête. Un compte qui n'a qu'un jeton n'a pas d'usage
  relevé, il n'est donc jamais au-delà du seuil.
- **Inventaire** (porté par le heartbeat) : le login `gh` ; les versions de `claude` et de `codex` ; la charge
  (`omac worker load` : sessions, agents, mémoire disponible et totale, le verdict `full` de
  `stack_machine_full` et sa raison, la tranche des agents et, quand des agents y tournent, leur pression mémoire et
  le poids de chaque session, `pressure`, que le Core juge comme la sienne : #1870), relue toutes les `LOAD_SECONDS` (30 s) avec son âge ; la version
  d'omac (`omac: {commit, date}`, `worker_omac_version`) ; la santé (`health: {cpu, memory, disk, level}`,
  `readHealth` de `packages/base/core/health.ts`). Le Core garde la dernière valeur dans `omac.db` pour le cockpit. Un
  Start sur un worker d'un autre commit que le VPS (`behind`) n'est pas refusé (#1474, #1999). Une seule règle
  dit s'il attend, `startHeld`, lue par le poll (`sendOrders`), par la réponse au Start (`route`) et par l'envoi de
  la mise à jour (`updateForStarts`) :
  - *worker libre* : le bail est pris (`waiting`), `task-start` reste en file, l'ordre `update` vers le commit du VPS
    part au poll, puis le `task-start` au premier poll sur le nouveau commit. Le Start dit « Waiting for mac: it
    updates omac first (abc → def), then 60-x starts » ; la boucle l'attend comme un worker hors ligne (`startWaits`) ;
  - *worker occupé* : le `task-start` part tout de suite, la tâche tourne avec l'omac du worker, et la mise à jour
    est notée (`workers.update_wanted`) : `followWantedUpdate` l'envoie dès qu'il est libre ;
  - *mise à jour demandée ou en cours* (ordre `update` en attente, ou réussi il y a moins de 60 s) : le `task-start`
    attend, même si la mise à jour vient de l'utilisateur ;
  - *mise à jour échouée ou sans effet* : le `task-start` part. Le Core n'envoie de lui-même qu'une mise à jour par
    commit ; l'utilisateur la relance (**Mettre à jour**).

  Un worker est occupé (`busyOn`) quand un agent y travaille ou qu'une tâche y démarre : un `task-start` donné
  (`worker_orders.sent_at`, gardé en base : le Core redémarre après une fusion) sans réponse, ou répondu depuis moins
  de 300 s sans qu'un tour de l'agent ait été entendu. Aucune mise à jour ne part donc pendant un démarrage. Une
  reprise suit la même règle. Un worker qui ne dit pas sa version, ou d'un autre protocole, est refusé avant toute
  branche ni bail (`versionRefusal`).
- **Un serveur absent un moment** (#2119) : ce que le worker demande au serveur pour un démarrage (jeton, mémoire, `.env`,
  compte de test, fichiers, pièces jointes) passe par `askServer` (`packages/workers/core/worker.ts`). Un 502, 503 ou 504,
  une connexion refusée ou une réponse coupée est redemandé après 1, 2, 4, 8 puis 15 s, pendant 120 s : le temps d'un
  redémarrage du serveur. Tout autre refus est définitif. Seule la requête est refaite, jamais l'ordre : aucun démarrage
  n'a lieu deux fois.
- **Un démarrage qui échoue après coup** (#2119) : chaque `task-start` est noté dans `worker_starts` avant de partir
  (`startThere`, `packages/code/core/flows.ts`), et oublié quand le job a sa réponse. Répondu alors qu'aucun job n'attend
  (mise à jour d'abord, worker hors ligne, serveur redémarré, délai passé), il est réglé par `settleStarts`
  (`packages/code/core/startSettle.ts`), à la réponse puis à chaque passe des événements. Un échec supprime la branche faite
  pour lui (`branch-delete … empty`), libère le lot jamais commencé, et devient une fin de tâche « échec » de cause `start`,
  dont le chemin est la tâche (`ROOT#N`) : « Relancer » refait la même demande. Une ligne de la boucle passe plutôt en
  `needs start`, l'élément suivant d'un lot devient bloqué : un seul avis. La carte qui l'avait lancé dit ce qu'il en est
  (`waitsOver`). Un démarrage annulé ne laisse aucune fin.
- **Mémoire automatique** (#1191) : celle du VPS. À chaque `task-start`, le worker la demande
  (`POST /api/worker/memory`, `worker_memory_fetch`) : les fichiers de `project_memory_dir` de la racine du
  bail. Il les pose dans `STATE/worker-memory/<worktree>/` (`worker_task_memory_dir`), que
  `sess_claude_hooks` donne en `autoMemoryDirectory` ; aucun `~/.claude*` du worker n'est lu. Chaque fichier
  que l'agent y écrit ou supprime remonte en fait `file`, que le Core applique selon les règles de
  `memory_merge` : remplacé ou supprimé seulement s'il est encore la version que la tâche avait reçue, sinon
  gardé sous `x.from-<worker>.md` et signalé dans `MEMORY.md`, jamais remplacé. La mémoire est un
  instantané du Start. Sans réponse du VPS, le Start échoue.
- **Les `.env` du projet** (#1208) : à chaque `task-start`, avant la pile, le worker demande les `.env*`
  non suivis du checkout du VPS (`POST /api/worker/env`, `worker_env_fetch` ; listés par
  `omac worker env-files ROOT`, lus par `envFiles` de `packages/workers/core/workerEnv.ts` : 50 fichiers de 64 Ko au plus,
  ni lien ni chemin hors du checkout, jamais `.env.production*` ni `.env.prod*`). Ils arrivent **dans la
  réponse seule** et sont posés dans le clone du projet puis dans le worktree (`layEnv` : jamais sur un
  fichier existant, jamais à travers un lien, mode 600). Ceux du clone restent sur le worker et ne sont
  jamais mis à jour. Ni argument d'ordre, ni ligne de commande, ni `omac.db`, ni journal. Sans réponse du
  VPS, le Start échoue.
- **Le compte de test du projet** (#2060) : à chaque lancement de l'agent Claude, reprise comprise, le worker le demande
  (`POST /api/worker/test-account`, `worker_test_account_fetch`, 10 s au plus ; lu par `omac worker test-account ROOT`)
  et le pose dans `STATE/.env.account-<worktree>` (mode 600), donné au `--secrets` d'`omac-browser`. Il arrive **dans la
  réponse seule** : ni argument, ni ordre, ni `omac.db`, ni journal. « Aucun compte » (une réponse vide) retire la copie
  précédente, et les lignes `QA_TEST_*` du `.env` et du `.env.local` du worktree servent, comme sur le VPS. Un VPS
  injoignable, en erreur ou trop ancien n'est pas « aucun compte » : la copie précédente est gardée, et l'agent démarre.
  Le fichier part avec le worktree ; si celui-ci a disparu sans omac, `omac worker sweep` l'efface, lancé par le démon à son
  démarrage puis toutes les 300 s (la maintenance d'`omac serve` ne tourne pas sur un worker).
- **Une variable cachée posée pendant la tâche** (#1804) : l'ordre `env-set PATH FILE KEY` ne porte que le nom.
  Le Core garde la valeur en mémoire sous l'id de l'ordre (`takeInput`, jamais dans `worker_orders`) ; le worker
  la demande par `POST /api/worker/input` (bail à son epoch, ordre en attente, une seule fois) et la passe en stdin
  à `omac prim env-set`. Ni argument d'ordre, ni ligne de commande, ni `omac.db`, ni journal. Un Core relancé entre
  les deux l'a perdue : l'ordre échoue, l'utilisateur la redonne. Worker hors ligne : refusé tout de suite
  (« the worker X is offline: try again when it is back »).
- **Le navigateur de l'agent** (#2071) : le démon (`packages/code/core/browserLink.ts`, un `TaskService`) relie au Core le
  navigateur de chaque tâche qui en a un ouvert. Il tient ouverte une réponse de `POST /api/worker/browser/link` (bail et
  époque), par où descendent les demandes et les gestes de l'utilisateur, et envoie l'état et l'image par
  `POST /api/worker/browser/up`, une à la fois ; aucune image sans spectateur. Ni ordre, ni `omac.db`, ni journal : ce que
  l'utilisateur tape ne fait que passer. La dernière page et l'historique montent quand ils changent, écrits par le Core. Liaison
  coupée, l'écran le dit et la main revient à l'agent au bout de 2 min.
- **Le dossier de projet** (#1529) : un worker ne connaît que le dépôt GitHub de la tâche ; rien du dossier de
  projet n'est synchronisé. `issue-branch` et `resume-brief` écrivent dans le brief, sur le VPS, ce qu'une tâche
  d'ici reçoit dans son prompt système : les ressources du projet et son `AGENTS.md` (`project_resources_block`),
  puis, quand `files/` a des fichiers, comment en demander un (`files_brief_block`, prompt `project-files`).
  L'agent demande **un fichier à la fois** : `omac files list` (noms et tailles) ou `omac files get NOM`
  (`packages/workers/lib/files.sh`), qui passe par `POST /api/worker/files` avec le bail de la tâche
  (`worker-lease`) ; le Core lit le fichier dans `files/` du projet du checkout du bail
  (`packages/workers/core/workerFiles.ts` : nom relatif, ni `..`, ni fichier caché, ni lien hors de `files/`,
  20 Mo au plus) et le worker le pose dans `STATE/worker-files/<worktree>/NOM` (mode 600), dont il donne le
  chemin. Sur le VPS, `omac files get` donne le chemin du fichier lui-même. Ils rendent aussi `project` et
  `role` quand le dépôt est un `dev/<rôle>` d'un dossier de projet (`worker_project_place`) : le Core les passe
  à `task-start` (`startTail`), qui clone le dépôt absent en `~/Projets/<project>/dev/<role>`, comme sur le VPS
  (`worker_place_root`). Rien ne dépend de ce rangement : un clone déjà présent ailleurs est gardé. Les
  routines restent sur le VPS.
- **Les pièces jointes du chat** (#1664) : une image ou un fichier joint dans le chat est enregistré sur le VPS
  (`STATE/uploads`, `POST /api/upload`) et le message porte une ligne `Image: CHEMIN` ou `File: CHEMIN`. Avant
  de taper un message d'un ordre `agent-send`, `agent-answer` ou `task-start` (feedback, réponse, plan, prompt de
  départ, message en file livré plus tard : tous passent par eux), le worker demande chaque fichier de ces lignes
  qui pointe dans un dossier `uploads/` par `POST /api/worker/upload` avec le bail de l'ordre, à son epoch ; le
  Core le lit dans son `STATE/uploads` par son **nom seul** (`readUpload`, `workerFiles.ts` : ni `/`, ni fichier
  caché, ni lien hors du dossier, 20 Mo au plus), le worker le pose dans son `STATE/uploads/NOM` (mode 600) et
  réécrit la ligne vers ce chemin (`carryUploads`, `packages/workers/core/worker.ts`). Un fichier non transmis
  remplace sa ligne par le prompt `upload-lost` (le genre et la raison) et la réponse de l'ordre le porte
  (`uploadsLost`) : le job du feedback ou du Start l'ajoute à ses lignes (« Not passed on to the worker: … »).
  Les pièces jointes d'une issue ne passent pas par `uploads/` (`/api/issue/attach`) : elles ne sont pas concernées.
- **Réglages d'une tâche** (#1187) : un worker n'a aucun réglage à lui qui change une décision.
  `issue-branch` et `resume-brief` rendent `settings` (`worker_project_settings`, `packages/code/lib/worker.sh`) : les
  `PROJECT_*` de `WORKER_VPS_PROJECT_KEYS` posés pour le projet sur le VPS et les `OMAC_*` de
  `WORKER_VPS_OMAC_KEYS` (vides compris) ; `PROJECT_ENV_SHA` (l'empreinte de l'environnement validé) et
  `PROJECT_ENV_KEPT` (le texte de l'environnement gardé par omac, #1809) sont calculés, pas des réglages. Le worker
  ignore une clé hors de ces listes (celle d'un Core plus récent, #1999 : jamais écrite), et refuse une valeur de plus de 4000 caractères (60 000 pour `PROJECT_ENV_KEPT`), un `PROJECT_URL_PATH` ou un `PROJECT_DOCKER` hors de leur forme, puis écrit l'objet pour
  **cette tâche seule** (`worker_task_settings_write`, sous `STATE/worker-tasks/` ; l'environnement gardé à côté, en
  `.yml`, nommé par `PROJECT_ENV_FILE`, jamais dans le clone). Sur un worker,
  `project_load` ne prend des réglages du projet que les clés de machine (`WORKER_MACHINE_PROJECT_KEYS` :
  `PROJECT_PATH`, `PROJECT_GH_USER`, `PROJECT_CLAUDE_CONFIG_DIR`), puis ce fichier. Une tâche garde les
  réglages de son Start. Les secrets (`agents.env`, trousseau) ne partent jamais du VPS : un secret manquant
  se demande par `omac report --secret` et s'écrit sur le worker.
- **Compte GitHub d'une tâche** (#1821) : `settings` porte `PROJECT_GH_USER` tel que le VPS le lit (projet, puis
  workspace). Le worker refuse le démarrage s'il n'est pas connecté à ce compte (« omac-worker is not signed in to the
  GitHub account X: Machines › omac-worker › GitHub »), clone avec son jeton et le garde dans ses propres réglages du
  projet (clé de machine) : fetch, push et PR passent par lui, dans la tâche comme hors d'elle.
- **Portes de la livraison décidées par le Core** : pour une tâche à bail distant, le verbe `deliver` lance
  d'abord `deliver-gate` **sur le VPS** (`proof_core_gate` : `OMAC_REPORT_GATE` du VPS, puis le contrat
  d'acceptation dans l'`omac.db` du Core si `PROJECT_QA_CONTRACT` le demande). Sa réponse part avec
  `deliver-prepare` ; le worker ne vérifie que la liste de travail de son transcript. Limite : un contrat ne
  se convient pas depuis un worker (`omac report --status contract` y écrit dans l'`omac.db` du worker),
  donc une tâche d'un projet à contrat y reste refusée.

### Réglages lus sur le chemin d'une tâche de worker

| Réglage | Lu par | Source |
|---|---|---|
| `PROJECT_DEV`, `PROJECT_URL_PATH`, `PROJECT_DOCKER`, `PROJECT_ENV_SHA`, `PROJECT_ENV_KEPT` | front, pile, environnement gardé ou `.omac.yml` validé | VPS |
| `PROJECT_TEST`, `PROJECT_PRECHECK`, `PROJECT_CHECKS`, `PROJECT_WORKTREE_SETUP` | `test-run`, `deliver-prepare`, `worktree_prepare` | VPS |
| `PROJECT_QA`, `PROJECT_QA_CONTRACT`, `PROJECT_PR_QA`, `PROJECT_PR_QA_TEXT` | porte du contrat (`deliver-gate`), brief | VPS |
| `PROJECT_START_MODE`, `PROJECT_START_ENV`, `PROJECT_CONCISE_CHAT`, `PROJECT_TASK_CONNECTORS` (les connecteurs du métier `code` lus sur le VPS) | `task-start` | VPS |
| `OMAC_REPORT_GATE` | `deliver-gate` | VPS |
| `OMAC_CLAUDE_*_MODEL`, `OMAC_CLAUDE_EFFORT`, `OMAC_CLAUDE_PERMISSION_MODE`, `OMAC_CONCISE_CHAT` | lancement de Claude | VPS |
| `OMAC_SUPERVISOR`, `OMAC_CHECKPOINTS`, `OMAC_BASE_BRANCH` | hooks | VPS |
| `PROJECT_PATH`, `PROJECT_GH_USER`, `PROJECT_CLAUDE_CONFIG_DIR` | `project_load` | machine |
| `OMAC_PORT_RANGE`, `OMAC_PROJECTS_DIR`, `OMAC_MAX_STACKS`, `OMAC_STACK_MEMORY` | ports, Docker, chemins | machine |
| `OMAC_FRONT_HOST`, `OMAC_STAY` | imposés par `worker_mode_force` | machine (forcés) |

## 6. Sécurité

- **Le worker n'exécute que la liste fermée du § 3.2**, avec des arguments validés ; aucun ordre « lance
  cette commande ». Mais le VPS lui envoie les commandes du projet (serveur de dev, test, setup des
  worktrees, contrôles rapides, `PROJECT_CHECKS`) avec `task-start` : qui tient le Core tient ces
  commandes, comme il tient déjà le brief que l'agent exécute.
- **Authentifié des deux côtés** : jeton de worker de portée `/api/worker/*`, révocable
  (`omac serve --revoke`) ; le worker ne parle qu'à l'URL du Core de son appairage, en HTTPS.
- **Tailnet seulement** : une ACL Tailscale où le tag des workers n'atteint que `tailscale serve` du VPS.
  Vers le worker, seuls les fronts de ses tâches : son démon tient devant chaque front le relais
  (`packages/code/core/frontRelay.ts`, sur 127.0.0.1) et `omac worker front` le sert par `tailscale serve` sur son
  port + 10000 (`front_expose`). L'ACL n'ouvre ces ports qu'aux appareils de l'utilisateur et au VPS. Sous
  Linux, l'utilisateur du worker n'est pas opérateur de Tailscale : `install.sh --worker` pose l'aide de
  l'admin et sa règle sudoers quand il tourne en root, sinon donne la commande
  (`install.sh --front-helper --user NOM`) ; un refus est gardé (`front_error_file`) et `omac doctor` le
  montre. Cette même commande d'admin pose aussi ce que le worker ne peut pas installer seul : un Chrome qui
  démarre (ses bibliothèques système avec, pour le navigateur des agents et les captures) et Docker avec
  l'utilisateur dans le groupe `docker` (les piles des projets) ; `install.sh --worker` dit ce qui manque.
- **Mode worker imposé** : sur une machine appairée (`worker_joined`, son `worker.env`), `bin/omac` force
  `OMAC_FRONT_HOST=tailscale` et `OMAC_STAY` (aucune fenêtre ouverte sur la machine), et les notifications
  sont celles du cockpit.
- **Sur le Mac** : `omac worker install` pose un LaunchAgent dans la session de qui le lance ; le worker
  tourne sous le compte de l'utilisateur, dont OrbStack sert les piles. Un utilisateur macOS dédié serait
  plus étanche (trousseau, navigateur, fichiers) mais demande son propre Docker.
- **Supervisor sur le worker** (#1189, résumé dans [SUPERVISOR.md](SUPERVISOR.md#sur-un-worker-1189)) : le
  hook ne décide pas, il demande. `supervise_worker_answer` retrouve le bail (`worker-lease`) et
  `OMAC_SUPERVISOR` du VPS (`worker_task_settings_load`), puis envoie au Core l'outil, le sujet, le `cwd` et
  les faits que seule la machine peut lire (`supervise_worker_facts` : garde-fou de worktree, fichier suivi
  par git, `tests/run.sh` ou `package.json` modifiés, dossier d'omac et TMPDIR des agents, disque
  insensible à la casse, agent de QA). Le Core (`supervise` de `packages/workers/core/workers.ts`) décide par la primitive
  `supervise-decide` avec ses réglages et ses règles (`rules.default` et le `supervise.local` du VPS), écrit
  seul `supervise.tsv`, et rend la sortie du hook telle quelle. Le `supervise.local` du worker n'est jamais
  lu.
  - **Sans réseau** : le garde-fou de worktree et les `deny` de `rules.default` sont évalués d'abord sur le
    worker et refusent même sans le Core. Une demande sans réponse **n'autorise jamais** :
    `PermissionRequest` laisse Claude Code demander, `PreToolUse` ne fait que ce qui ne dépend d'aucune
    règle.
  - **Délais** : 35 s pour `PermissionRequest`, 10 s pour `PreToolUse` ; le Core arrête la primitive 3 s
    avant.
  - **Le jeton et les faits** : l'agent peut lire `worker.env` et appeler la route lui-même ; il n'y gagne
    rien, le Core décide avec ses règles. Les faits sont lus par le hook, sur la machine de l'agent : un
    agent qui réécrirait `.git` pourrait les fausser, comme sans worker.
- **Le jeton Claude** (§ 5) n'est jamais dans un ordre, `omac.db`, un journal ni un fichier du worker ; il
  n'atteint que l'environnement du processus de l'agent et de ce qu'il lance. Qui tient un jeton de worker
  et une tâche `live` peut l'obtenir tant que le bail dure ; révoquer le worker ou déplacer la tâche le
  coupe. Un jeton fuité se révoque côté Claude et se remplace dans les Réglages.
- **Pas de PR par le worker** : la PR est ouverte par le VPS ; la protection de branche GitHub reste le
  dernier garde-fou.

## 7. Choix du worker

- **La règle** (`startMachine`, `packages/code/core/flows.ts`) : une machine nommée au Start (`vps` compris) l'emporte
  toujours ; sinon une issue au label `vps` (`OMAC_VPS_LABEL`, lu dans la table `issues`, donc après la
  synchro) démarre sur le VPS ; sinon `PROJECT_WORKER` du projet avec `OMAC_WORKERS` ; sinon omac la place
  (ci-dessous), et sans `OMAC_WORKERS` ni worker appairé, le VPS. Elle vaut pour le Start du cockpit (champ
  *Machine*, présélectionné sur `PROJECT_WORKER`, sinon sur *Automatique*), l'outil MCP `start` du compagnon et
  la boucle.
- **Une machine nommée dans le chat du compagnon** (#1746) : `@` dans sa zone de saisie liste ce serveur et les
  workers appairés (en ligne ou non, « Par défaut » pour celle du projet) ; la machine choisie devient une puce
  `@nom` dans le texte. Le serveur la lit (`mentionedMachine`, `packages/workers/core/workers.ts`, la dernière
  nommée) et ajoute au message une ligne `[omac] The user chose the machine "X"…` (`withDigest`). Le compagnon passe
  alors `machine` à l'outil `start` ou au champ `machine` d'une carte `task` ; un nom inconnu est refusé
  (`knownMachine`), une machine hors ligne acceptée (la carte le dit). Sans mention, la règle ci-dessus. Dans le chat d'une tâche, la puce machine près de la saisie ouvre, en lecture seule, sa
  machine, son état et la version d'omac qu'elle fait tourner.
- **Le placement** (#1204, `pickMachine`, `packages/workers/core/workers.ts`, fonction pure) : parmi les machines
  qui ont de la place (§ 9 : en ligne, sur le commit du VPS, pas pleines en mémoire) et sous leur limite d'agents,
  **le VPS tant qu'il en a** (tout y est disponible : écran, diff par tour, conversation passée à un autre agent) ;
  sinon le worker qui a le plus de mémoire libre, puis le moins d'agents, puis par nom. Aucune machine : le VPS, et la
  boucle attend `machine:local`. Le choix et sa raison (« mac: 18 GB free, 1/4 agents ») sont dits dans le
  journal du démarrage ; la carte dit la machine de la tâche, qui n'en change plus (le bail tient toute sa vie, § 4).
  Le Start lit les places à l'instant (`placeNow`, la tâche elle-même exclue) ; la boucle place chaque ligne sur
  les places de sa passe (`decideAll`, `roomsWithPlaces`), un démarrage comptant pour la ligne suivante, et passe
  la machine au flow (`OMAC_START_PLACED`) pour qu'elle parte là où elle a été comptée. Un worker choisi par omac
  qui refuse le Start avant tout bail (aucun compte du pool avec setup-token, version inconnue) : la tâche démarre
  sur le VPS, la raison dite. Un worker choisi qui tombe hors ligne avant l'ordre `task-start` : la tâche
  l'attend (`held=worker-offline`). L'environnement du projet (pile Docker, WordPress) ne restreint pas le
  placement. `GET /api/workers` donne `placement`, la machine que choisirait omac maintenant, que le Start affiche
  (« Automatique · mac »). Le label `vps` sert aux tâches qui changent le cockpit d'omac : son front
  (`omac serve --dev`) lit l'état de la machine où il tourne ; la carte le dit (« Sur le VPS : label vps »).
- **Boucle** : la passe du Core (`startRow`, `packages/code/core/loopPass.ts`) démarre une ligne par le flow `start`,
  comme un Start du cockpit : la même règle choisit la machine. Un worker hors ligne n'est jamais un échec
  de start : la ligne l'attend (`startWaits`) ; un refus, même tardif (#2119), met la ligne en `needs start` avec sa raison. Le
  contexte de la boucle (`OMAC_START_HANDOFF`, `OMAC_BUDGET_LOOP`) ne va pas au worker.
- **Session libre** (#1904) : le champ `machine` de `free-start` est vide par défaut, et la session tourne alors sur
  ce serveur. Une session libre sur un worker prend le bail `ROOT#free-<slug>-<4 hex>`, sans branche, et reçoit son
  brief de `free-brief` ([FREE-SESSION.md](FREE-SESSION.md)). Un projet dossier sans dépôt y part aussi (#1917) :
  rien n'est cloné, la session a son dossier sous `~/Projets/<dossier>/.omac/sessions/` du worker.
- **La liste des machines** (#1904, `launchChoices`, `packages/workers/core/workers.ts`) : `GET /api/workers` donne
  `choices`, ce serveur puis chaque worker, avec son état (`ready`, `offline`, `stale` : un omac qui ne dit pas sa version ou d'un autre protocole, `never`)
  et sa raison. C'est la seule source du Start, de « Lancer un agent », de la carte `task` du compagnon et de `@`.
  Le Start garde la présélection que donnent les lignes `machine` de `start-options`. Une machine qui n'est pas
  prête reste grisée dans la liste, avec sa raison, et ne peut pas être choisie ; le Core, lui, accepte toujours un
  nom donné (un Start attend le worker hors ligne, ou libre et en retard sa mise à jour). Un lancement groupé (`group-start`) n'a pas de
  machine : le champ y est grisé avec la raison.
- **Lot de tâches** (`batch-start`, [BATCH.md](BATCH.md) § 7) : un champ `machine`, même règle. Tout le
  lot tourne sous **un seul bail** `root#<numéro principal>`, pris par le Start du premier élément et gardé
  jusqu'à la PR ; un worktree tenu par un bail reste « en usage » même absent du VPS (`leasedTask`). À
  chaque arrêt de l'agent, `batch-advance` décide `deliver-gate` sur le VPS, envoie
  `deliver-prepare PATH ASKED GATE REFUSAL N` (le worker n'a pas le lot : `N` donne le suffixe ` (#N)` et
  dispense du contrat) et `push`, fait le brief de l'élément suivant sur le VPS (`batch-brief`), puis
  `agent-stop` et `task-start` sur la même tâche et la même branche. Aucun ordre nouveau. `task-start`
  retrouve le worktree sans le recréer ; son `worktree_prepare` ne réinstalle (en arrière-plan) que si un
  lockfile a changé. La PR s'ouvre sur le VPS (`shipRemote`). Les choix d'effort, de modèle,
  d'environnement et de pile du Start valent pour le premier élément ; les suivants prennent ceux du projet.
- **Limite d'agents par machine** (#1203) : `OMAC_MAX_AGENTS` pour le VPS, `workers.max_agents` pour un worker
  (sa carte Machines, `POST /api/workers/limit`, `setWorkerLimit`) ; vide ou 0, pas de limite. Une machine compte
  ses tâches comme la file (hors checkout principal et tâche garée : à toi, au travail ou un agent vivant), les
  lignes de boucle démarrées dont la tâche n'est pas encore vue, et pour un worker au moins ses baux. Routines et
  compagnons n'y comptent pas. La passe de la boucle (`placesAndRooms`, `packages/code/core/machinePlaces.ts`) donne
  la place de chaque machine à `decide` : une ligne `queued` dont la machine est à sa limite ou pleine (règle
  mémoire, § 9) attend `machine:NOM` et part quand la place revient, sans délai ni autre machine ; un démarrage
  dans la passe prend sa place pour les lignes suivantes, de tous les projets. Une machine dont la place est
  inconnue (hors ligne) ne retient rien ici : `startWaits` s'en charge. Le Start du cockpit et l'outil `start`
  disent la place (`3/3`, « Pleine ») et lancent quand même.
- Réglages : `OMAC_WORKERS` (éteint = fonction absente), `OMAC_VPS_LABEL` (`config.sh.example`,
  `packages/base/core/settings.ts`) ; `PROJECT_WORKER` par projet.

## 8. Compatibilité

- **Sans worker appairé, rien ne change** : `prim()` ne consulte de bail que si `OMAC_WORKERS` est posé,
  `remote-tasks` est vide, la colonne `worker` aussi.
- **Mac** : le démon est en Node ; le bash qu'il appelle tourne sous le `/bin/bash` 3.2 de macOS.
- **Linux** : un service utilisateur systemd. `omac worker install` active le lingering
  (`loginctl enable-linger`) quand polkit le permet, sinon le signale, et `omac doctor` le vérifie. Sans
  session systemd (installé depuis `su -` ou `sudo -u`), il ne lance pas `systemctl` et dit quoi faire.
- **Installation** : `install.sh --worker URL TOKEN` (ou `omac worker setup`) installe et appaire en une
  commande, sans cockpit ni `omac watch`.
- **Plugins et skills** (#1813) : le worker aligne son pool Claude sur celui du Core, à `omac worker setup`, à chaque
  `omac update` (avant le redémarrage du démon, donc aussi à **Mettre à jour** et **Tout mettre à jour**) et à
  **Aligner** de la vue Machines (ordre `pool-align`) ; à la main : `omac worker pool`.
  - *La source* : le pool du Core, lu sur place à chaque demande (`omac pool manifest`,
    `packages/agents/core/claudePool.ts`, `POST /api/worker/pool`) : les plugins de portée `user` de son compte par
    défaut et leur marketplace, les skills de ce compte et de `~/.claude-shared/skills`. Une skill qui vit dans un clone
    git (acme-skill-hub) est un **dépôt** (son origine et son commit), la skill `omac` est celle de l'install du worker,
    toute autre est un **dossier**, envoyé entier (`POST /api/worker/pool-skill`, 20 Mo au plus). Rien n'est recopié
    dans une liste : installer un plugin ou une skill sur le Core suffit.
  - *Sur le worker*, pour `~/.claude` (où tournent les agents des tâches) et chaque autre dossier de compte présent :
    `claude plugin marketplace add` puis `claude plugin install … --scope user` pour un plugin manquant ; un dépôt cloné
    dans `~/.local/share/<dépôt>` (`gh repo clone` pour GitHub, avec le `gh` du worker : un dépôt privé exige son accès)
    et tiré seulement quand son commit diffère de celui du Core ; un dossier posé dans `STATE/pool-skills/<nom>` quand
    son empreinte diffère ; puis un lien par skill, dans `~/.claude-shared/skills` et chaque compte quand la machine
    partage ses comptes (`omac pool share`), sinon dans chaque `<compte>/skills`. Un worker à jour ne lance rien.
  - *Rien n'est retiré* : une entrée du même nom qui n'est pas un de ces liens (une skill posée à la main) est gardée
    et dite « gardée telle quelle » ; une skill retirée du Core reste sur le worker ; un dépôt d'une autre origine à
    la même place est un échec. Un échec n'arrête ni le reste ni l'installation ou la mise à jour : chaque élément en
    échec garde sa raison.
  - *Ce qui est dit* : `STATE/pool.json` (`omac worker pool --status`) part avec l'inventaire (`pool`) ; la vue
    Machines le montre (§ 9) et la carte d'une tâche sur ce worker dit « pool incomplet sur <machine> ».
  - Linux et macOS (bash 3.2) de la même façon.
- **Versions** : le Core refuse un worker d'une autre version de protocole (`PROTOCOL`), en gardant
  l'inventaire du heartbeat refusé pour que la vue Machines dise pourquoi. Au même protocole, un worker
  de quelques commits en retard reçoit des tâches (§ 5) : il se met à jour avant quand il est libre, sinon dès
  qu'il l'est ; **Mettre à jour** l'y amène aussi (§ 3.2). Le Core et un worker plus ancien doivent donc se
  comprendre : un argument de plus à la fin d'un ordre est ignoré, une clé de réglage inconnue aussi
  (`worker_project_settings_valid`, `worker_task_settings_write` n'écrit que les siennes), un mode ou un effort
  inconnu est refusé avec sa raison. Un changement qu'un ancien worker lirait mal monte `PROTOCOL`. Les tâches
  qui tournent déjà ne sont pas coupées : l'écart est dit sur leur carte et sur la carte Machines. Le commit
  du VPS doit être sur origin. Un worker trop ancien pour l'ordre `update` se met à jour une fois à la main
  (`omac update` puis `omac worker install`).

## 9. Ce que le cockpit montre des machines, et ce qu'il ne montre pas encore pour une tâche distante

La vue **Machines** (`packages/cockpit/web/src/Machines.tsx`, `GET /api/workers`, #1772) est un tableau des machines (ce
serveur, les workers en ligne, ceux hors ligne) et la machine choisie dans un panneau ; avec `OMAC_WORKERS` éteint, la seule
ligne du serveur. Chaque ligne dit ses agents et sa limite, CPU, mémoire et disque, la version d'omac (« en retard » quand
elle diffère du VPS), son état et son dernier contact ; le panneau dit l'OS et l'hôte (que le worker envoie avec sa santé),
l'écart de version, ses agents, sa limite, son espace, son compte `gh`, la version de Claude, sa mémoire et sa mise à jour
(**Mettre à jour**, ordre `update` ; pour ce serveur **Redémarrer** et **Revenir à** `<commit>` : `omac update --rollback`).
Le bloc **Plugins et skills** d'un worker (#1813, § 8) dit son pool : aligné sur le serveur, ce qui manque, ou l'échec
avec chaque élément en échec et sa raison, les skills gardées telles quelles, et **Aligner** (ordre `pool-align`) ;
au-dessus de ses agents quand il manque quelque chose, sa ligne du tableau portant alors « pool incomplet ». Un omac
d'avant #1813 ne dit pas son pool : ni bloc ni bouton.
Sous ses agents, les **démarrages en attente** de son retour ou de sa mise à jour (#1964, § 4), chacun avec **Annuler**.
Il dit aussi la **tranche des agents** (#1790, `omac-agents.slice`) : leur mémoire ensemble sur son maximum, le seuil où
ils ralentissent, leur CPU (en % d'un cœur, entre deux lectures) et son poids, ou pourquoi ils ne sont pas bornés ; celle
d'un worker vient de sa charge (`slice` de `worker_load`).

**Tout mettre à jour** met à jour et redémarre le VPS (`POST /api/update` avec `workers: true`) et note pour
chaque worker qu'il doit suivre (`workers.update_wanted`, `wantUpdateAll`). Le Core redémarré change ce
souhait en ordre `update` vers son nouveau commit au poll suivant du worker (`followWantedUpdate`), quand
aucun agent n'y travaille. Un point sur l'entrée Machines de la navigation dit qu'OMAC a des commits à
récupérer, doit redémarrer, a échoué sa mise à jour, ou qu'une machine en ligne tourne sur une autre version.

Une machine sans heartbeat récent est seulement **« Hors ligne »**, grisée (#1816) : ni bandeau ni point dans la
navigation avant `DEFAULT_OFFLINE_WARN_SECONDS` (96 h, `offlineWarn` de `here` dans `GET /api/workers`) sans signe de
vie ; après, le bandeau et le point disent « {machine} hors ligne depuis {durée} ». Les baux de ses tâches suivent leur
propre cycle (§ 4, `lost` à 600 s, *Needs you*) : c'est la tâche qui porte l'alerte, pas la machine.

**La place** (`rooms` de `GET /api/workers`, `machineRooms`, fonction pure) : « De la place », « Pleine »
ou « Pas de place », avec la raison, la mémoire et le nombre d'agents. La règle « machine pleine » est une
seule, en bash (`stack_machine_full`, `packages/code/lib/stack.sh`), celle qui retient une pile (`stack_room`) : sous
Linux, la PSI `some avg10` à 10 % ou plus, ou la marge sous `memory.max` du cgroup ou `MemAvailable` sous
1024 Mo (`stack_margin_threshold_mb`) ; sous macOS, la pression mémoire à 2 ou plus. La charge CPU n'entre pas dans la
règle. Ce serveur se mesure par `packages/base/core/health.ts` (qui lit `omac worker load`), un worker par son dernier
heartbeat. Pas de place pour un worker jamais vu, hors ligne, d'une autre version, sans charge ou dont la
charge a plus de `LOAD_FRESH_SECONDS` (120 s). Ses agents sont ceux de ses baux `waiting`, `live`,
`silent`, `lost`, `waited`. Chaque carte dit aussi sa limite d'agents (`n/m agents`), réglable sur celle d'un
worker (§ 7) ; la boucle n'y démarre une tâche que sous elle (#1203). Le placement (§ 7) choisit sur elle la machine d'une tâche à qui rien n'en impose une (#1204).

Une tâche distante a : statut et colonne, chat, questions et *Needs you* (réponses comprises), rapport,
branche, PR, CI renvoyée à son agent, relecture et merge, environnement (pile, front ouvert depuis le
cockpit, logs), le bouton **Tester**, le journal des commandes et la mémoire du projet. Une pile ou un
serveur de dev qui ne démarre pas s'affiche comme pour une tâche locale (`stack-failed:RAISON`, un
avertissement, la fin du log dans le chat), sans *Try again* ni *Start anyway* : la correction se fait sur
le worker. Elle n'a pas :

- le **diff par tour** et le retour en arrière (H16) ;
- la **conversation passée à un autre agent** (H25) ;

La carte d'une tâche distante le dit plutôt que d'afficher des sections vides.

## 10. Computer use sur un Mac (#1890)

Un agent qui tourne sur un Mac (macOS 14 ou plus), worker ou celui où omac est installé (#2038), peut utiliser, en arrière-plan et sans prendre la souris, les
applications que l'utilisateur autorise, par Cua Driver (MIT, trycua/cua). Désactivé par défaut, par Mac.

- **État** : la table `computer_use` (migration 119), écrite par `packages/workers/core/computerUse.ts` seul : activé,
  la liste des applications (`bundleId`, nom, icône), l'heure et l'auteur d'un arrêt du Mac ; et la table
  `computer_use_session_events` (migration 122, même écrivain) : les Stop et Reprendre d'une session (#1918), par tâche
  (l'id du bail), en ajout seul ; une session est arrêtée tant que son dernier événement est un `stop`.
- **Le Mac d'omac, « Ce Mac »** (#2038) : quand le Core tourne sur un Mac, ce Mac est dans la page de lui-même, sans
  appairage ni `OMAC_WORKERS`, sous le nom `local` (`HERE`) dans l'état et les routes. Il passe par les mêmes fonctions
  que les workers ; trois choses seulement diffèrent :
  - ses ordres vont dans la même file, vidée sur place par `computerUseHere.ts` (`omac prim`), au lieu d'un poll. Ceux du
    service passent un par un, pour qu'une activation en cours ne lève jamais l'Arrêt pressé après elle ; l'installation et
    la liste des applications tournent à part. Un ordre laissé par un redémarrage repart ;
  - ce que dit son pilote est la table `computer_use_here` (migration 135, une ligne), pas une ligne de `workers` : relu au
    démarrage, après chaque ordre, quand la page est ouverte (10 s au moins entre deux lectures) et toutes les 5 min tant
    qu'il est activé et non arrêté, juste avant `renew`. Toujours derrière la réponse, jamais dans une requête ;
  - une tâche n'y a pas de bail : son identifiant, pour le Stop d'une session, est le chemin réel de son dossier (`taskOn`,
    `computer_use_gate`).
- **Les étapes jusqu'à « Prêt »** : pour ce Mac, la carte montre la prochaine chose à faire (`nextStep` : installer,
  autoriser dans macOS, choisir les applications, activer). Pour tout Mac, elle dit un ordre en cours (`doing`) et le
  dernier qui a échoué, avec sa raison et **Réessayer** (`failed`, `lastOutcome`).
- **Un seul omac par Mac** : le service `com.trycua.cua-driver` est unique par utilisateur macOS. Si ce Mac est déjà le
  worker d'un autre omac, ou si son LaunchAgent suit le manifeste d'un autre omac (`held: omac`) ou n'est pas d'omac
  (`held: program`), l'état est `elsewhere` : la page dit où le régler, aucun ordre ne part, rien n'est renouvelé ni donné à
  un agent. Le Mac le revérifie avant chaque ordre de son propre Core (`cu_refused_held`).
- **Autorisations macOS** : elles vont à CuaDriver.app, jamais à l'app omac ni au terminal qui la lance. D'après les
  sources de la 0.76.7 (`cli.rs`, `responsibility.rs`), `permissions grant` et `permissions status` ouvrent l'app par
  LaunchServices et écartent une réponse qui serait celle de l'app appelante ; le service lancé par launchd répond de
  lui-même.
- **Réglage** : Réglages › Agents › Computer use (`ComputerUse.tsx`, `GET /api/computer-use`,
  `POST /api/workers/computer-use {worker, action, apps?}`, `POST /api/workers/computer-use/apps`). Les états : pas
  installé, autorisation manquante, désactivé, prêt, en cours, arrêté, erreur, utilisé ailleurs. Les applications déconseillées
  (mots de passe, terminaux, Réglages Système, banques) demandent une confirmation.
- **Manifeste** : la liste devient un manifeste `bounded` v3 (`manifestOf`) : ces applications seules, pas de capture de
  l'écran entier, `expires_after` et `idle_timeout` de 24 h (le maximum du pilote, obligatoires en mode `bounded` ; l'inactivité arrête tout le service, pas une session) ; et une règle (`policyOf`) qui limite chaque geste à
  l'arrière-plan. Le worker les écrit en 600 dans `STATE/computer-use/` et lance le service par le LaunchAgent
  `com.trycua.cua-driver` (le label que `cua-driver mcp` relance), télémétrie coupée. omac ne pose jamais
  `CUA_DRIVER_ALLOW_BRIEF_FOREGROUND` : une action qui demande le premier plan est refusée et l'agent te le demande.
- **Renouvellement** : pour que computer use reste utilisable sans geste de l'utilisateur, le Core relance le service sur
  le même manifeste à un poll du worker (`renew`, `renewDue`) 20 h après le dernier démarrage (`applied_at`), ou dès que
  l'inventaire le dit `expired`. Jamais après un Arrêt, pressé dans le cockpit (`stopped_at`) ou sur le Mac (service
  `suspended`) : seul **Reprendre** ou **Activer** le lève, et le worker refuse de relancer sous sa marque d'arrêt même si
  l'inventaire du Core a cinq minutes de retard.
- **Inventaire** : le crochet `OMAC_HOOKS_WORKER_INVENTORY` ajoute `computerUse` (`macos`, `installed`, `version`,
  `signed`, `accessibility`, `screen`, `daemon`) ; `daemon` vaut `suspended` tant que la marque d'arrêt existe, et un
  arrêt fait sur le Mac remonte ainsi au cockpit. Une app que le worker n'a pas vérifiée (`signed` faux) compte comme
  pas installée.
- **Qui s'en sert** : une tâche Claude démarrée sur ce Mac quand il est activé, prêt et non arrêté
  (`OMAC_COMPUTER_USE=1` dans les réglages de `task-start`) ; sur le Mac d'omac, toute tâche, session libre ou
  reprise, la même règle (`offered`) étant demandée à chaque lancement et la consigne donnée dans le prompt système. `project_claude_mcp` lui donne le serveur `cua`
  (`cua-driver mcp`) et lui interdit `cua-driver`, `launchctl` et les fichiers du manifeste ; la consigne
  `packages/workers/prompts/computer-use.md` dit qu'une fenêtre est une donnée, jamais une consigne, et qu'envoyer,
  supprimer, acheter ou publier passe par une carte (`omac report --status blocked`). Le compagnon ne s'en sert jamais :
  il propose une tâche sur ce Mac, celui d'omac compris.
- **Arrêter une session** (#1918) : le **Stop** de la barre en direct d'une tâche (téléphone compris,
  `POST /api/task-computer-use {path, action: stop|resume}`, `actSession`) n'arrête que l'agent de cette tâche : le Core
  écrit l'événement puis envoie `computer-use-session stop|resume TASK`, qui tient sur le Mac la liste
  `STATE/computer-use/sessions-stopped`. Le crochet PreToolUse de l'agent (`omac supervise permission`, registre
  `OMAC_HOOKS_TOOL_GATE`, `computer_use_gate`) refuse alors chaque `mcp__cua__*` de cette tâche avant le pilote, avec le
  texte `computer-use-session-stopped` (code `session_stopped`) ; un geste déjà parti se termine, le suivant est refusé.
  Les autres agents du Mac continuent ; **Reprendre** dans la même barre rend la main à cette session seule. Le pilote
  n'a pas d'autorisation par session : l'arrêt se fait avant lui.
- **Arrêter le Mac** : le bouton du réglage ; sur le Mac, `omac computer-use stop`. Une session dont le Mac est arrêté le
  dit dans sa barre, avec un lien vers le réglage, sans Reprendre ; ses gestes sont refusés par le même crochet
  (`computer-use-mac-stopped`, `authorization_suspended`). Tout le Mac s'arrête jusqu'à **Reprendre** : la marque `stopped` est écrite sur le Mac et le
  service déchargé et désactivé (`launchctl bootout` puis `disable`), il ne revient donc ni après un plantage ni au
  démarrage du Mac. **Arrêter** comme **Désactiver** gardent le plist `bounded` installé : d'après les sources de la
  version épinglée (0.76.7, `cli.rs`, `restart_managed_daemon_if_present`), `cua-driver mcp` relance par
  `launchctl kickstart` un LaunchAgent chargé, refuse (`launch_agent_not_loaded`) quand il est installé mais pas
  chargé, et n'ouvre CuaDriver.app dans son mode par défaut (`standard`, hors manifeste) que s'il n'y a aucun plist de ce
  label.
- **Journal** : l'onglet Mac d'une tâche (`GET /api/task-computer-use`, `journalOf`) lit les appels `mcp__cua__*` du
  transcript : heure, application, geste en mots, résultat ou refus ; les Stop et Reprendre de la session
  (`computer_use_session_events`) s'y intercalent à leur heure. Le texte tapé n'y figure jamais, seulement sa
  longueur ; une touche seule (un caractère, avec ou sans Maj) se lit « une touche », pour qu'un mot de passe tapé touche
  par touche ne s'y lise pas ; Entrée, Tab et les raccourcis restent. La route répond tout de suite, sans lire de
  transcript, pour une tâche qui ne tourne pas sur un Mac où computer use a été réglé (`configured`), et la page arrête
  alors de la demander ; sur un tel Mac, le transcript n'est relu que s'il a changé (taille et date).

