# Les primitives système (#545)

Le Core décide ; le bash exécute. Une primitive est une commande courte,
`omac prim NOM ARGS…` (`packages/code/lib/prim.sh`, et `packages/code/lib/worker.sh` pour `issue-branch` et
`task-start`), qui touche le système (git, `gh`, tmux, Docker) et ne décide de
rien d'autre : ce qui vient ensuite est au Core. Le Core la lance par `prim()`
(`packages/base/core/prim.ts`), qui vérifie sa réponse. Il y en a 58 (`PRIM_NAMES` de
`packages/code/lib/prim.sh`, `PRIMITIVES` de `packages/base/core/prim.ts`), dont 24 idempotentes.
`omac prim` est le routeur du cœur (`packages/base/lib/prim.sh`) : il trouve
la fonction `prim_NOM` par son nom, parmi les noms que chaque brique ajoute à
`PRIM_NAMES` en étant sourcée.

## Le contrat

- **Sortie** : une ligne JSON sur stdout, la dernière s'il y en a d'autres.
  `{"ok":true,"result":{…}}` quand elle a fait ce qu'on lui demandait,
  `{"ok":false,"error":"…"}` sinon (une ligne, la raison la plus utile :
  la première ligne de `gh`, sans son « X »).
- **Code de sortie** :

  | Code | `outcome` (Core) | Sens | Le Core |
  | --- | --- | --- | --- |
  | 0 | `done` | fait (ou déjà fait : `already` dans le résultat) | passe à la suite |
  | 1 | `failed` | essayé, a échoué (réseau, refus de GitHub…) | peut réessayer une primitive idempotente |
  | 2 | `refused` | argument faux, ou un état qui l'interdit | ne réessaie jamais |
  | 3 | `busy` | un verrou tenu ailleurs | réessaie plus tard |

  Toute autre combinaison (pas de JSON, `ok` qui contredit le code, 124 d'un
  délai dépassé, 127 d'`omac` introuvable) est `broken` côté Core : jamais
  prise pour un succès.
- **Idempotente** : demandée deux fois, elle donne le même état et un succès
  (`already: true` quand il n'y avait plus rien à faire) ; le Core peut la
  rejouer après un redémarrage. `omac prim --list` dit lesquelles le sont ;
  `packages/base/core/prim.test.ts` vérifie que le Core a la même liste.
- **Sur un worker** : `prim()` envoie d'abord à `route()` (`packages/workers/core/workers.ts`)
  une primitive de la liste fermée `ORDERS` (`task-start`, `agent-send`,
  `agent-answer`, `agent-stop`, `commit`, `deliver-prepare`, `push`,
  `worktree-remove`, `test-run`, `front-restart`, `update`, `front-logs`, `env-set`, `pool-align`) dont
  la tâche est sous le bail d'un worker : elle devient un ordre, exécuté là-bas.
  Les autres tournent toujours ici. Voir [WORKERS.md](WORKERS.md).

## Les primitives

| Nom | Arguments | Résultat | Idempotente | Refus (2) |
| --- | --- | --- | --- | --- |
| `checkpoint-restore` | `PATH EPOCH` | `{files, saved, snapshot}` : les fichiers remis comme avant le message envoyé à EPOCH (`packages/code/lib/checkpoint.sh`), combien ont bougé, la photo d'avant prise d'abord (`saved`) et celle remise (`snapshot`) ; commits, branche et index restent | **non** : chaque appel prend une photo de plus | pas de checkout, EPOCH faux, agent au travail, pas de photo à quelques secondes près |
| `handoff-text` | `PATH AGENT` | `{text}` : ce qu'AGENT recevrait en reprenant la tâche (`agent_switch_text` : la conversation par `packages/agents/core/handoff.ts`, où en est la tâche, le rapport demandé) | oui (lecture) | pas de checkout, agent inconnu, pas de conversation |
| `worker-account` | `ROOT` | `{account}` identifiant Claude pour un transfert sur worker | oui | aucun compte disponible |
| `agent-switch` | `PATH AGENT TEXTE [interrupt COMPTE]` | `{agent}` : l'agent quitte, AGENT devient celui du checkout et démarre avec TEXTE dans la même session | **non** : demandée deux fois, la seconde trouve AGENT en place | pas de checkout, texte vide, AGENT absent ou déjà en place, agent au travail, orchestrateur, pas de session |
| `agent-fresh` | `PATH PROMPT_FILE` | `{session, prompt}` : l'agent du checkout arrêté (`prim_agent_stop`), puis relancé dans sa session sur PROMPT_FILE seul, une conversation neuve (`agent_fresh`, `packages/code/lib/batch.sh` : la séquence d'`agent_switch`, sans son refus du même agent) | **non** : chaque appel lance un agent | pas de checkout, pas de fichier de prompt ; échoue (1) sans session tmux |
| `companion-fork` | `ROOT FIL [SESSION]` | `{tmux}` : le fork du fil FIL du compagnon de ROOT lancé dans une session à lui (#1801, `orchestrator_fork_start`, `packages/code/lib/orchestrator.sh`) : un fork de la conversation du compagnon (`--fork-session`) sans SESSION, sinon sa propre conversation SESSION reprise après un repos ; briefé et outillé comme le compagnon, jamais marqué comme lui ; son chemin omac est `ROOT/.omac/threads/FIL` | **non** : elle lance un agent (sa session déjà en route : celle-là) | pas de checkout, fil ou session invalide ; échoue (1) sans compagnon, sans Claude ou sans conversation à forker |
| `project-arrive` | `ROOT [first-start]` | `{root}` : le projet tout juste déclaré à ROOT arrive (`project_arrive`, `packages/code/lib/projectconf.sh`) : l'état des projets relu, son environnement détecté, son compagnon lancé sur sa note d'arrivée (avec `first-start`, le projet du premier démarrage guidé : sa présentation à l'utilisateur, #1887) ; appelée par le premier démarrage guidé (`packages/code/core/firstStartRoutes.ts`) | **non** : elle lance un agent (déjà en route : rien) | ROOT pas absolu ou pas un dossier, arrivée inconnue |
| `batch-brief` | `ROOT PATH N [BRANCH]` | `{file}` : le brief de l'élément N du lot de PATH, seul, dans un fichier de prompt à lui (`batch_brief` : l'issue N, la progression du lot, l'environnement, le mode `code`, le rapport). Avec `BRANCH`, PATH est le worktree d'un worker (#1256) : le brief est fait depuis ROOT sur le VPS (`batch_brief_remote`), `{file, prompt, repo, settings}` pour `task-start` | **non** : réécrit le fichier | numéro faux, pas de checkout ; échoue (1) si PATH n'est pas un worktree de ROOT |
| `batch-enroll` | `ROOT PATH N` | `{enrolled}` : la PR du lot de PATH vient de s'ouvrir ; avec le kv `batch-review` de PATH à `on` (`omac batch review PATH on`), le numéro principal N est inscrit dans la boucle (`loop_batch_enroll`, `packages/code/lib/loop.sh` : une ligne `queued`, `need=review`, merge par toi, sans toucher les autres lignes du projet), puis la boucle est prévenue ; `{enrolled: false}` sans le kv ; `{already}` quand N a déjà une ligne en cours | **oui** | numéro faux, pas de checkout ; échoue (1) si la boucle ne prend pas N |
| `batch-wip` | `save\|restore PATH N` | `save` : `{commit, ref}`, le travail de l'élément N (suivi ou non, jamais ce que git ignore) dans `refs/omac/batch/N`, jamais dans la pile de stash partagée, puis `reset --hard` et `clean -fd` sans `-x` ; `{already}` sur un arbre propre. `restore` : `{conflicts}`, le travail remis sans commit (`cherry-pick --no-commit`, puis `reset`), la ref supprimée s'il n'y a pas de conflit, gardée sinon avec les marqueurs dans les fichiers ; `{already}` sans travail mis de côté | **non** | opération ou numéro faux, pas de checkout, `restore` sur un arbre modifié |
| `shell-run` | `PATH ID TEXT` | `{code}` (code de sortie Bash, 0–255) | **non** : une soumission ne part qu’une fois | chemin absent, ID invalide ou déjà soumis, commande vide ; occupée (3) si le shell est verrouillé |
| `push` | `PATH` | `{branch}` ; un refus sans raison de GitHub, une 5xx ou une erreur réseau est retenté deux fois (`ship_push_retrying`) | oui | pas de checkout, pas sur une branche |
| `pr-merge` | `ROOT N [merge\|squash\|rebase] [SHA]` | `{number, method, merged: true}`, `{number, method, merged: false, requested: true}` (file de fusion ou auto-merge : pas fait) ou `{number, already}` | oui : une PR déjà mergée est faite | numéro ou méthode faux, pas de checkout, `head moved` (le head n'est plus SHA), `not mergeable: RAISON` (`canMerge`, `packages/code/core/merge.ts` ; `mergeable_unknown` seulement après une dizaine de secondes de relectures) |
| `pull` | `ROOT` | `{pulled: true}` ou `{pulled: false, why}` | oui (`--ff-only`, seulement sur la branche de base, sans changement non commité) | pas de checkout ; occupé (3) si un autre pull tient `omac-pull.lock` |
| `worktree-remove` | `PATH [force]` | `{}` ou `{already}` | oui : un worktree parti est fait, même si un autre nettoyage (celui de la boucle) l'a retiré pendant celui-ci | changements non commités sans `force`, le checkout principal |
| `issue-close` | `ROOT N completed\|not-planned [COMMENTAIRE]` | `{number}` ou `{number, already}` | oui : une issue fermée est faite | numéro ou motif faux |
| `issue-edit` | `ROOT N TITRE FICHIER` | `{number}` : le titre et le corps (FICHIER, Markdown) de l'issue réécrits (`gh issue edit`) ; le Core demande ensuite `backlog-sync` (verbe `edit`, `packages/code/core/coreActs.ts`) | oui : le même titre et le même corps donnent la même issue | numéro faux, pas de checkout, titre vide ou pas de fichier ; échec : GitHub refuse |
| `agent-send` | `CIBLE TEXTE [CHEMIN]` | `{}` : avec CHEMIN, son checkout, un agent parti y est relancé sur TEXTE comme par `agent-prompt` (#1964) ; TEXTE collé dans le pane, ou déposé comme prompt dans l'inbox stream d'une session stream (l'agent d'un worker, #1156) | **non** : envoyé deux fois, l'agent le lit deux fois | agent parti, texte vide |
| `agent-answer` | `CIBLE key\|plan TOUCHES [PLAN]` | `{}` : la réponse de l'utilisateur à ce que l'agent demande, comme les verbes `keys` et `plan` du cockpit (`sess_keys`, `sess_plan`) ; l'ordre par lequel l'agent d'un worker reçoit une réponse de *Needs you* (#1158) | **non** : pressées deux fois, les touches arrivent deux fois | agent parti, ni `key` ni `plan`, touche vide ou pas un mot de touche ; échec : l'agent n'a pas pris les touches |
| `agent-stop` | `CIBLE` (une session tmux, ou son chemin omac exact) | `{}` ou `{already, why: gone\|no agent}` ; la session d'un fil à part du compagnon (`…/.omac/threads/ID`) est fermée avec son fork, celle d'une tâche reste | oui | — |
| `workflow-run` | `ROOT WORKFLOW REF [CLÉ=VALEUR…]` | `{run, url}` quand gh imprime l'URL du run lancé, `{}` sinon : `gh workflow run WORKFLOW --ref REF -f CLÉ=VALEUR` avec le compte du projet (`PROJECT_GH_USER`) | **non** : chaque appel lance un run | pas de checkout, WORKFLOW pas un nom de fichier, REF vide, argument pas `CLÉ=VALEUR` |
| `commit` | `PATH MESSAGE` | `{sha, message}` ; `{already: true}` quand il ne reste rien à committer : `proof_commit_all` (`packages/code/lib/proof.sh`, les mêmes gardes que le rapport de l'agent) — identité git connue, `git add -A`, aucun `.env*` indexé (sinon `git reset`), hook `pre-commit` qui passe | **non** : chaque appel committe ce qui a changé depuis | pas de checkout, message vide, sans identité git, `.env` indexé (« holds secrets »), hook ou `git add` en échec : la raison est l'erreur |
| `test-run` | `PATH ID` | `{code, sha, command, seconds, timedOut}` : la commande `PROJECT_TEST` du projet lancée à la racine du worktree sous 540 secondes (`124` quand le délai l'a tuée), sans réseau ni secret ajoutés ; sa sortie est dans `tests/ID/output` du dossier d'état. Une commande qui échoue est un résultat, pas une erreur | **non** : chaque appel lance un run | pas de checkout, ID invalide ou déjà utilisé, aucune commande enregistrée (omac ne lance jamais celle qu'on ne lui a pas donnée) ; échec : dossier de sortie impossible à créer |
| `deliver-prepare` | `PATH EPOCH [GATE REFUSAL ITEM]` | `{outcome: blocked\|nothing\|refused\|ready, …}` (`nothing` avec `why` : `working`, `blocked` et la question du rapport, `off`, `empty`) : la question de l'agent, les gardes de la livraison à l'arrêt et le commit de ce qui reste (`proof_deliver_prepare`) ; un refus est un résultat. Pour une tâche d'un worker, `GATE` (`on`\|`off`) et `REFUSAL` sont ceux de `deliver-gate` : le worker ne lit ni son contrat ni son `OMAC_REPORT_GATE`, il ne vérifie que la liste de travail (#1187). `ITEM` : l'élément du lot que la tâche fait, que le worker ne peut pas lire (#1256) : commit suffixé ` (#ITEM)`, pas de contrat | **non** : elle committe | pas de checkout |
| `deliver-gate` | `ROOT NUMBER PATH` | `{gate: on\|off, refusal}` : les portes de la livraison d'une tâche qu'un worker fait tourner sous `PATH`, décidées sur le VPS avec ses réglages et son état (`proof_core_gate`, #1187) : `off` quand `OMAC_REPORT_GATE` est éteint ; `refusal` quand le projet demande un contrat d'acceptation (`PROJECT_QA_CONTRACT`) que le Core n'a pas vu convenu. Jamais routée vers le worker | oui : ne fait que lire | pas de checkout, pas un numéro, pas de chemin |
| `supervise-decide` | `EVENT TOOL CWD SUBJECT FACTS` | `{answer}` : la demande de permission de l'agent d'une tâche qu'un worker fait tourner, décidée sur le VPS avec ses réglages, ses règles (`supervise.local` du VPS compris) et son juge, `FACTS` (JSON de `supervise_worker_facts`) tenant lieu de ce que seul le worker peut lire ; la décision est écrite dans `supervise.tsv`. `answer` est la sortie du hook, vide quand Claude Code demande comme d'habitude (#1189). Jamais routée vers le worker | **non** : elle écrit la décision | pas d'outil ou de sujet, des faits sans `home` ni `tmp` |
| `deliver-record` | `PATH JSON` | `{resend, text, refusals}` : ce que la livraison a donné écrit (`delivery.json`, le rapport d'omac, « Non livré » sur la carte) ; un refus est un rapport `dismissed` avec `reason`, sans question (#1182), et le même refus, encore sur la carte, ne compte qu'un refus de plus de suite (`refusals`, remis à 0 par une livraison et par `batch-brief`) ; `resend` dit de renvoyer `text` à l'agent d'une tâche de la boucle, une fois par raison. Pour une tâche d'un worker (`remote-tasks`), PATH est son chemin sur le worker et la tête livrée celle d'origin (`git ls-remote`) | **non** : un refus compté deux fois | pas de checkout (ni ligne `remote-tasks`), JSON illisible |
| `pr-open` | `PATH [draft]` | `{url, opened}` : la PR d'une tâche d'un worker (`remote-tasks`, #1156) ouverte ici depuis la branche qu'il a poussée (`gh pr create --head`, assignée comme `ship`, titre et corps de `ship_pr_text`, en brouillon avec `draft`) ; une PR ouverte de la branche est gardée (`opened: false`) | **non** : une PR fermée entre-temps est rouverte | pas une tâche d'un worker ; échec : branche absente d'origin, `gh` en échec |
| `resume-brief` | `ROOT NUMBER BRANCH PATH` | `{repo, prompt, settings, account, accountRefusal, project, role}` : le brief d'une tâche reprise depuis sa branche poussée après la perte de son worker (#1157) : le brief de l'issue, la section `resume` (le travail sur origin, le dernier `report.json` relayé sous `PATH`, son worktree sur la machine quittée), la section du rapport, les réglages du VPS qui décident la tâche (`worker_project_settings`, #1178, #1187), le compte du pool du VPS pour un worker ou pourquoi il n'y en a pas (`pool_worker_pick`, #1188) ; ce que `task-start` attend | **non** : réécrit le brief | pas un numéro, pas la branche de l'issue ; échec : branche absente d'origin, issue sans titre |
| `issue-branch` | `ROOT N [AGENT BASE MODE REPLI]` | `{branch, repo, title, prompt, mode, fresh, settings, account, agent, project, role}` : la moitié GitHub d'un Start sur un worker (`packages/code/lib/worker.sh`) : la branche de l'issue (gardée si elle existe et n'est pas mergée, sinon créée et liée, `fresh`), l'issue assignée, le brief écrit avec le contrat de MODE, le compte du pool choisi (`pool_worker_pick`) ; pas de worktree | **non** : crée la branche | pas un numéro, pas de checkout, AGENT autre que `claude` ou `codex`, mode inconnu, aucun compte du pool ; échec : issue sans titre, `gh issue develop` en échec |
| `free-brief` | `ROOT PROMPT [AGENT MÉTIER MODÈLE]` | `{name, title, prompt, repo, agent, account, model, settings, project, role}` : la moitié VPS d'une session libre sur un worker (#1904, `packages/code/lib/worker.sh`) : son nom `free-<slug>-<4 hex>`, son titre (la première ligne du prompt), son brief (le prompt, ou celui du métier puis le prompt, suivi des ressources, consignes et fichiers du projet, `worker_project_rules`), le modèle du métier sinon MODÈLE, le compte du pool (`pool_worker_pick`) ; ni branche ni worktree. Un dossier sans dépôt (#1917) donne `repo` vide et le nom de son dossier en `project`, sans `role` | **non** : un nom neuf à chaque appel | pas de checkout, prompt vide, agent autre que `claude` ou `codex`, métier inconnu, aucun compte du pool |
| `task-start` | `TÂCHE REPO BRANCHE AGENT COMPTE PROMPT [MODE EFFORT MODÈLE ENV STACK SETTINGS PROJET RÔLE]` | `{path, session, branch}` : la moitié machine d'un Start, sur le worker (`packages/code/lib/worker.sh`) : le worktree de la branche (pour une TÂCHE `ROOT#free-<nom>` sans BRANCHE, une session libre, #1904 : le worktree `<nom>` détaché sur la base, flow `free` ; avec un REPO vide et un PROJET sans RÔLE, une session libre d'un dossier sans dépôt, #1917 : rien n'est cloné, le dossier `~/Projets/PROJET/.omac/sessions/<nom>` du worker, env `local` sans pile), Claude lancé avec le compte donné ou Codex avec un compte du worker, l'environnement monté, la mémoire et les `.env` du projet du VPS ; le projet cloné s'il n'existe pas sur la machine, en `~/Projets/PROJET/dev/RÔLE` quand ils sont donnés (#1529), avec le compte GitHub `PROJECT_GH_USER` des réglages (#1821) | **non** : lance un agent | tâche, dépôt, branche, agent, mode, effort, modèle, stack, env, compte ou réglages mal formés, brief vide, compte GitHub du projet absent de `gh` sur le worker ; échec : branche absente d'origin, pas de session sous 30 s ; la raison est l'erreur du lancement ou de git, secrets masqués (#1949) |
| `update` | `[COMMIT]` | `{commit, date}` : l'omac du worker mis à jour (`omac update`) jusqu'à COMMIT exactement, celui du VPS (#1186) sans relancer son démon (`OMAC_UPDATE_NO_RESTART`), qui se relance une fois l'ordre `update` répondu (#1182, `docs/WORKERS.md`) | **non** : tire ce qui est arrivé depuis | pas un worker, COMMIT qui n'est pas un hash ; échec : la raison d'`omac update` (pull, COMMIT absent d'origin, changements locaux, dépendances) |
| `computer-use-facts` | — | `{computerUse}` : ce que dit Cua Driver sur le Mac où tourne omac (macOS, installé, signé, les deux autorisations, le service) et `held` quand un autre omac ou un autre programme en tient le service (#2038, `packages/workers/lib/computeruse.sh`, `docs/WORKERS.md` § 10). Une lecture ; refusée hors d'un Mac |
| `pool-align` | — | l'état du pool du worker (`pool.json` : `{state, missing, failed, kept}`) une fois aligné sur celui du Core (#1813, `packages/workers/lib/pool.sh`, `docs/WORKERS.md` § 8) | **oui** : un worker aligné ne fait rien | pas un worker |
| `front-logs` | `PATH [LINES]` | `{text}` : les dernières lignes du front du worktree (`front_logs`, 400 par défaut), ou ce qu'elle dit quand il n'y en a pas ; l'ordre par lequel le cockpit lit le front d'une tâche d'un worker (#1182) | oui (lecture) | pas de checkout, LINES pas un nombre |
| `env-set` | `PATH FILE KEY`, la valeur sur stdin | `{said}` : KEY posée dans le `.env` FILE du worktree PATH (`project_conf_env_set` : ligne remplacée ou ajoutée, fichier créé) ; l'ordre par lequel la demande de secret du cockpit atteint une tâche d'un worker (#1804), la valeur jamais en argument | **non** : écrit le fichier | nom de variable, fichier suivi ou non ignoré par git, `..`, fichier de production (`.env.prod*`), pas de valeur, pas de dossier |
| `session-memory` | — | `{panes, procs, slice}` : chaque panneau tmux d'omac (`chemin\|pid`, une ligne chacun) et la table des processus (`pid ppid rss_ko`, `ps -A`), que le Core somme par session (`packages/agents/core/sessionMemory.ts`) pour la vue Machines (#1689) ; `slice`, la tranche des agents (`systemctl show omac-agents.slice`, ou `off<TAB>raison`, #1790, `agentsSlice.ts`) | oui (lecture) | — |
| `report-dismiss` | `PATH` | `{dismissed: true}` ou `{already: true}` : le rapport `blocked` (question de l'agent) ou le « Non livré » d'omac (sa `reason`) réécrit `dismissed` par omac, sans question ni raison, résumé et `undelivered` gardés (`proof_report_dismiss`) ; rien n'est dit à l'agent ; une tâche d'un worker (`remote-tasks`) sans son checkout ici | oui : rien qui attende est fait | pas de checkout (ni ligne `remote-tasks`) ; échec : rapport impossible à écrire |
| `git-read` | `TYPE CHEMIN [ARG]` | `{text}` : ce que le cockpit lit d'un worktree (verbes `diff`, `previews`, `activity`, `commit-proposal`, `checkpoints`, `turn-diff EPOCH`, `turn-files EPOCH`, `commit-diff SHA`, `packages/code/core/coreActs.ts`), le texte que le verbe affichait (`worktree_diff`… de `packages/code/lib/worktree.sh`, `checkpoint_*` de `packages/code/lib/checkpoint.sh`) | oui (lecture) | type inconnu, chemin vide, argument manquant ; échec : ce que la lecture dit (pas de photo, pas de tel commit) |
| `env-probe` | `ROOT` | `{root, files, manifests, compose, composeFiles, composeSource, composeWarnings, envFiles, envPorts}` : ce que lit la détection de l'environnement (`packages/code/core/detect.ts`, `docs/ENVIRONMENTS.md`) : les fichiers suivis (quatre niveaux au plus), les manifestes, le compose de `docker compose config --no-interpolate` (`composeSource: docker`), ou ses fichiers YAML sans Docker (`yaml`), les variables manquantes qu'il signale, les `.env` non suivis et, de leurs valeurs, les seuls ports | oui (lecture) | pas de checkout ; échec : pas un dépôt git |
| `env-status` | `ROOT` | `{root, file, sha, errors, conflicts, draft}` : le `.omac.yml` du projet pour la vue Projets (son texte et son empreinte, ses erreurs, les réglages hors dépôt qui le contredisent) ; sans fichier, `draft`, le brouillon de la détection (`env-probe` puis `packages/code/core/detect.ts`) | oui (lecture) | pas de checkout ; échec : pas un dépôt git |
| `env-prove-brief` | `ROOT` | `{key, repo, base, settings, project, role, shared}` : ce qu'un essai de l'environnement (`env-prove`) doit savoir du dépôt, lu sur le Core ; `key`, l'empreinte de son environnement (ses réglages, les lockfiles de sa base, le nom, la taille et la date de ses `.env`, jamais leur contenu) ; `shared`, la base partagée où `setup` peut écrire (`GENRE:NOM`, vide sinon) | oui (lecture) | pas de checkout, pas de dépôt |
| `env-prove` | `ROOT REPO BASE [SETTINGS PROJECT ROLE]` | `{ok, reason, registry, status, package, name, http, page, seconds, commit, shot, shotWhy}` : un vrai démarrage de `BASE` dans une copie jetable (`STATE/env-proof/`), dépendances, services, front et page ouverte, puis tout arrêté et supprimé ([ENVIRONMENTS.md](ENVIRONMENTS.md) § 10) ; `shot`, la capture en base64, ou `shotWhy`, pourquoi il n'y en a pas (la page reste prête) ; `{held: "full"}` si la machine manque de mémoire. Aucune ligne de journal | **non** : chaque appel refait un essai | base, réglages ou place invalides ; occupé : un essai est en cours |
| `env-propose` | `ROOT FICHIER` | `{number, url, opened}` : FICHIER comme `.omac.yml` sur la branche `omac-env` partie de la base, poussée, sa PR ouverte une fois (une PR ouverte est mise à jour par le push) ; `{already}` quand la base l'a déjà ; omac n'écrit jamais le checkout principal | **non** : chaque appel pousse | pas de checkout, pas de fichier, `.omac.yml` invalide ; échec : pas d'`origin/<base>`, push ou `gh` en échec |
| `changelog` | `ROOT [DÉCALAGE LIMITE]` | `{commits: [{hash, time, subject, pr}], more}` : l'historique de ROOT sans les merges, du plus récent au plus ancien (`pr` : la PR d'où vient le commit, ou `null`) | oui (lecture) | pas de checkout, décalage ou limite pas des nombres |
| `pr-for-branch` | `ROOT BRANCHE` | `{open, merged, remote}` (numéros ou `null`, et si origin a la branche) | oui (lecture) | pas de checkout, pas de branche |
| `pr-close` | `ROOT N [COMMENTAIRE]` | `{number}` ou `{number, already}` | oui : une PR fermée ou mergée est faite | numéro faux |
| `pr-ready` | `ROOT N on\|off` | `{number}` ou `{number, already}` | oui : une PR déjà prête (`on`) ou déjà brouillon (`off`), ou qui n'est plus ouverte, est faite | numéro ou mode faux, pas de checkout |
| `branch-delete` | `ROOT BRANCHE [remote\|empty]` : `empty`, celle d'origin seule, si aucun commit n'est que sur elle et que personne n'y a poussé entre-temps | `{branch}`, `kept` quand elle reste | oui : une branche partie est faite | la branche de base, pas de checkout |
| `issue-assign` | `ROOT N add\|remove` | `{number}` | oui | numéro faux, ni `add` ni `remove` |
| `backlog-sync` | `ROOT` | `{}` (issues relues sur GitHub, le backlog reconstruit par `state_backlog`) | oui | pas de checkout |
| `feedback-text` | `PATH [NOTE]` | `{text}` : ce que `feedback` taperait (la note, ce qu'attend la PR, le rapport redemandé ; une commande `!` ou `/` telle quelle) | oui (lecture) | pas de checkout |
| `agent-prompt` | `PATH TEXTE` | `{}` (l'agent démarré s'il ne tourne pas) | **non** | pas de checkout, texte vide |
| `review-open` | `ROOT N` | `{number}` (le worktree de la PR ouvert ou créé, avec un agent) | **non** | numéro faux, pas de checkout |
| `takeover` | `ROOT N [CONSIGNE [ENV [AGENT]]]` | `{said}` (`takeover_act` d'un seul tenant, comme `issue-start` ; ENV et AGENT vides ou `-` : le dernier choix du projet) | **non** | numéro faux, pas de checkout |
| `ship` | `PATH [draft]` | `{said}` : ce qu'a imprimé l'action du board (`ship`, `draft`) | **non** : elle commente la PR | pas de checkout, second argument faux |
| `issue-start` | `ROOT N [CHAMP…]` | `{said}` (`start` et les champs du dialogue Start, tels que le board les passe) | **non** | numéro faux, pas de checkout |
| `free-start` | `ROOT PROMPT [AGENT [ENV]]` | `{path, said}` : une session libre (`free_start`, `packages/code/lib/free.sh`) : worktree détaché sur `origin/<base>`, `start-mode=free`, l'agent lancé sur un fichier qui est PROMPT tel quel ; AGENT et ENV vides ou `-` : le choix du projet | **non** : elle lance un agent | prompt vide, pas de checkout ; agent ou env inconnu : échec |
| `front-restart` | `PATH [ENV]` | `{said}` (`restart-front`) | **non** : chaque essai sonne le téléphone | pas de checkout |
| `orchestrator` | `PATH fresh\|pause\|resume` | `{said}` (`orchestrator-*`) | **non** | pas de checkout, action fausse |
| `stack-decide` | `PATH DÉCISION` | `{said}` (`stack-hold`) | **non** | pas de checkout, décision vide |
| `agent-update` | `NOM` | `{said}` (`agent-update`) | **non** : idem | nom vide |
| `next` | `ROOT N add\|drop\|toggle\|swap [-1\|1]` | `{next}` (N est-il dans Next) | **non** pour `toggle` et `swap` | issue fermée ou inconnue (pour l'ajouter), direction fausse ; occupé (3) si la liste est verrouillée |
| `loop-do` | `ACTION ARGS…` | `{rc}` : une action de la boucle que la passe du Core (`packages/code/core/loopPass.ts`, #1379) demande encore au bash (`blocked`, `review`, `qa`, `qa_lost`, `merged`, `restart`, `needs`, `pr-comment ROOT PR FILE` ; le reste est fait par le Core), son code de sortie dans `rc` (la suite est au Core), ce qu'elle dit sur stderr ; `projects ROOT…` rend `{projects: [{root, issues, ci, base, checks, hold, omac}], reviewTries, qaDryRun}`, `pr-target ROOT PR [PATH BASE]` `{target, files}`, `pr-merged ROOT PATH PR` `{branch, commit, stat}` | non | action inconnue, arguments manquants |
| `loop-control` | `VERBE ARGS…` | `{said}` : un contrôle de la boucle du cockpit (`loop-start`, `loop-stop`, `loop-clear`, `loop-approve`, `loop-retry`, `loop-autopilot` : `loop_control`, `packages/code/lib/loop.sh`), lancé d'un seul tenant (`prim_whole`), ce qu'il a imprimé | **non** : `loop-start` met en file, `loop-retry` relance l'étape | verbe inconnu, pas d'argument ; échec : la dernière ligne du contrôle (refus de la boucle) |
| `loop-requeue` | `ROOT N` | `{already}` : la ligne de l'issue N repasse `queued` à sa place (#1285), son agent arrêté et son worktree enlevé s'il n'a ni commit ni modification ; `already` quand elle l'était déjà | oui | numéro faux, pas de checkout, ligne absente ou `done`, PR ouverte, tâche sur un worker, worktree avec des commits ou des modifications (la raison le dit) ; occupé (3) si `loop.lock` est tenu |
| `night-tests` | `start ROOT DATE` \| `report ROOT TITRE FICHIER [ISSUE]` | `start` : `{}`, les trois suites (`tests/night.sh` : `tests/run.sh --all`, `node --test`, `tests/serve_test.py`) lancée en arrière-plan sur le `main` d'origin dans une copie à part (`night-tests/checkout` de l'état), sa sortie dans `night-tests/DATE.log`, son code dans `DATE.code` (#1496) ; `report` : `{number, created}`, l'issue de réparation (ISSUE réécrite tant qu'elle est ouverte, une neuve sinon) mise en tête de la boucle du projet (`loop_put_first`) | **non** : `report` sans ISSUE ouvre une issue à chaque appel | action inconnue, pas de checkout, date fausse, nuit déjà lancée, titre ou corps manquant ; échec : la copie ou GitHub |
| `folder-commit` | `ROOT MESSAGE [CHEMIN…]` | `{commit, already}` : ce qui a changé dans le dossier de projet ROOT (seulement CHEMIN…, relatifs à ROOT, quand ils sont donnés) commité par l'auteur `omac` avec MESSAGE, « Edited by hand: … » s'il est vide (#1525, `packages/base/lib/projectgit.sh`) ; son git créé d'abord avec son `.gitignore` ; un fichier de `memory/` où un secret est trouvé n'est pas commité et la boîte le dit une fois ; rien pour un projet dont la racine est un dépôt | oui : `already` quand rien n'a changé | ROOT pas absolu ; occupé (3) si un autre commit tient le dossier ; échec : `git commit` |

## Qui les appelle

Les flows du Core (`packages/code/core/flows.ts`) enchaînent les primitives des verbes du
cockpit : la table « Qui exécute chaque verbe (#1382) » de [VERBS.md](VERBS.md) dit
lesquelles. `ship`, `issue-start`, `takeover`, `front-restart`, `orchestrator`,
`stack-decide` et `agent-update` lancent leur fonction d'un
seul tenant, sans `board_act` (`prim_whole`, avec ses notifications, son appel au
téléphone et son `github.request`), sa sortie dans un fichier pour qu'un agent
ou un serveur laissé tourner ne tienne pas le tube, et rendent ce qu'elle a
imprimé dans `said`. Les verbes de `packages/code/core/coreActs.ts` appellent leur primitive seule, sans flow : `git-read`
(lectures d'un worktree), `issue-edit` puis `backlog-sync`, `loop-control`. La passe de la boucle (`packages/code/core/loopPass.ts`) appelle
`loop-do` ; la passe de la nuit (`packages/code/core/nightTests.ts`), `night-tests` ; chaque écrivain d'un dossier de projet et la passe `projects` (`packages/base/core/folderGit.ts`), `folder-commit` ; le démarrage et la reprise d'une tâche sur un worker,
`issue-branch`, `resume-brief` puis `task-start`.

## En ajouter une

Une fonction `prim_NOM` (tirets en `_`) dans `packages/code/lib/prim.sh` qui rend son code et
remplit `PRIM_RESULT` (un objet JSON) ou `PRIM_ERROR`, sans rien imprimer ; son
nom dans `PRIM_NAMES` (et `PRIM_IDEMPOTENT` si elle l'est), dans `PRIMITIVES`
(et `IDEMPOTENT`) de `packages/base/core/prim.ts`, une ligne ici, et ses cas dans
`tests/fixtures/prim/` (un vrai dépôt avec un origin nu, `gh` et tmux simulés :
`run_prim` de `tests/run.sh`) : un cas au moins pour chaque code de sortie que
son code peut rendre (un `prim_fail`, un `prim_refuse` ou un `return N` dans son
corps ou dans un `prim_*` qu'elle appelle), ce que `tests/run.sh prims` vérifie.
Une primitive qu'un worker doit exécuter va aussi dans `ORDERS`
(`packages/workers/core/workers.ts`).

## Shell direct du chat (#816)

`shell-run` utilise une session tmux `shell-<hash du chemin>` dédiée, avec
Bash sans agent. Chaque commande est sourcée depuis un fichier privé : le
répertoire courant et les variables persistent entre soumissions. La sortie
est lisible pendant l'exécution ; le code est écrit à la fin, y compris pour
`exit`. Une session perdue sans code reçoit 255. Le nettoyage du worktree
arrête aussi cette session. Les commandes interactives n'ont pas d'entrée
standard.

Le flow est non rejouable : perdre le transport ou redémarrer le Core ne
renvoie jamais la commande ; le Core relit le résultat s'il arrive, sinon
signale une interruption quand le processus a disparu.

## Démarrage groupé et lot de tâches

`group-start` (#815) réserve tous les numéros dans `issue_groups`
(`packages/code/core/issueGroups.ts`), puis lance `issue-start` une seule fois pour le
premier ; la primitive attache le groupe au worktree avant la pile.

`batch-start` (#1251) réserve les issues avec `kind=batch`, passe le premier
élément prenable à `doing` et lance `issue-start` du numéro principal en mode
`code`, avec `OMAC_BATCH_ITEM=N`. `batch-advance` enchaîne `deliver-prepare`,
`push`, puis `batch-brief` et `agent-fresh` du suivant, ou `ship` puis
`batch-enroll` quand le lot est prêt ; un élément bloqué passe par
`batch-wip save`/`restore`. Le détail, et ce qui change sur un worker :
[BATCH.md](BATCH.md).
