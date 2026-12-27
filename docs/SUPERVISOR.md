# Supervisor

Le Supervisor (`packages/agents/lib/supervise.sh`, `OMAC_SUPERVISOR=on`) répond aux demandes de permission des agents
Claude et Codex par des règles (`supervise/rules.default`, puis le `supervise.local` de la machine) et une lecture
de chaque ligne Bash en arbre ; ce qui mérite un refus est dit dans [SECURITY.md](../SECURITY.md#what-deserves-a-block).
La garde des tâches, elle,
tient même Supervisor éteint. Chaque décision s'écrit dans `supervise.tsv` (`omac supervise log`) ;
`omac supervise status|log|take|release|act` est un contrat : on y ajoute des valeurs, on n'en renomme
aucune.

Pour Codex, le pont déclare `PreToolUse` et `PermissionRequest` pour les outils
signalés par le CLI, ainsi que `UserPromptSubmit` pour le checkpoint. Il limite la
confiance aux commandes OMAC de cette session et vérifie leur activation via
`hooks/list` avant le premier envoi. Un échec interrompt le démarrage.
Le sandbox et les demandes de permission propres à Codex restent actifs.

## Ce qu'il bloque (#1384)

Le Supervisor refuse, selon [cette règle](../SECURITY.md#what-deserves-a-block) :
`sudo`, un `rm -rf` hors des dossiers de travail (`/`, `~`, `$HOME`, `.`, `..` ;
les dossiers temporaires restent permis, #1317), un force push, les secrets du
trousseau, la lecture d'un `.env` ou d'une clé privée par `Read`, `Grep` ou `Glob` (un
`cat .env` dans le Bash d'une tâche passe ; celui du QA est refusé), l'appairage d'un appareil
au cockpit (`omac serve --pair`, `--new-token`), la table des mots de
l'utilisateur que `relay_decision` prend pour preuve (`companion_said`) et la clé
qui les signe (`decisions.key`), et ce qui le couperait lui-même
(ses règles, `OMAC_SUPERVISOR`, `config.sh`). Chaque règle de
`supervise/rules.default` dit sa raison sur la ligne au-dessus d'elle. Ses
`allow` ne bloquent rien : ils évitent une question, et Claude Code autorise
lui-même les commandes en lecture seule (`git status`, `ls`…). Le QA tourne en
`dontAsk` avec ses seuls outils de lecture ; ses règles l'empêchent seulement de
lire un `.env`, puisque son verdict est publié. Lire l'adresse ou le jeton du
cockpit est permis : le compagnon appelle l'API locale à la demande de
l'utilisateur. Il n'y a pas de juge par modèle de langage (`docs/LEGACY.md`).

## La garde des tâches (#1262)

Toujours active, Supervisor éteint compris : `supervise_task_guard`, appelée par
`supervise_permission` sur chaque `PreToolUse` avant de regarder
`OMAC_SUPERVISOR`, avertit l'agent d'une tâche quand il fait ce qu'omac fait pour lui
(la commande passe, #1321) et ne refuse que l'écriture hors de son worktree, par le
`PreToolUse` de Claude sur `Bash|Edit|MultiEdit|Write|NotebookEdit|mcp__.*` (#1302).

Elle vise l'agent lancé dans un worktree lié d'un projet (racine :
`CLAUDE_PROJECT_DIR`, sinon le `cwd` du payload). Le QA (`OMAC_QA=1`) et le
compagnon, sur le checkout principal, n'y sont pas soumis.

La liste est dans `supervise/task-guard` (format proche de `rules.default` :
règle, outil, motif, raison), pas dans `supervise.local` : ce n'est pas un
réglage. Un motif s'applique à chaque commande d'une ligne Bash telle que les
`deny` la voient (`supervise_deny_segments` : `VAR=`, `env`, `git -C`,
guillemets, `rm -r -f` en `-rf`, commandes imbriquées).

| Règle (`supervise.tsv`) | Effet | Commande visée | Raison donnée à l'agent |
| --- | --- | --- | --- |
| `task-compose` | avertit | `docker compose…`, `docker-compose…` | le back est celui du checkout principal : `omac check` |
| `outside-worktree` | refuse | une écriture dans un autre checkout du dépôt, par les outils d'édition ou une ligne Bash qui s'y déplace (`cd`, `git -C`) ; un `cp` ou une redirection vers son chemin passe (`supervise_worktree_guard`, #737) | rester dans son worktree |

La garde ne règle ni le push ni la PR (#1321) : l'agent d'une tâche ou d'une
session libre peut pousser sa branche et ouvrir sa PR lui-même ; la livraison
d'omac le fait de toute façon à l'arrêt. Seul le force push est refusé, par les
règles du Supervisor ; le push sur `main` est permis.

`outside-worktree` laisse passer une ligne Bash qui ne fait que lire dans le
checkout principal ou un autre worktree (`supervise_reads_only` : `cd`, `ls`,
`cat`, `grep`, `find` sans `-delete` ni `-exec`, les lectures de `git`,
`docker ps|logs|inspect`…, sans redirection vers un fichier) ; une ligne qui y
nomme un `.env` ou un secret, ou qui y écrit, reste refusée.

Un avertissement laisse la commande passer et donne `<règle>: <raison>` à
l'agent (`additionalContext` du `PreToolUse`) ;
il s'écrit dans `supervise.tsv` (`omac supervise log`) avec l'action `warn`, la
règle dans la colonne `rule`. Un refus répond `deny` avec `<règle>: <raison>`,
journalisé `deny`. Sur un worker, la garde décide sur place ; avec le
Supervisor allumé, la demande part quand même au Core (seul le Core écrit
`supervise.tsv`), dont la réponse prime sur l'avertissement.

## Analyse des commandes Bash et niveaux de risque (#1112)

Une commande `Bash` est lue en arbre : `packages/agents/core/bashTree.ts` la parse avec `unbash`
(TypeScript pur, sans module natif) et rend les commandes qu'elle exécute
vraiment, plus un niveau de risque. `packages/agents/lib/supervise.sh` (`supervise_tree`)
l'appelle une fois par décision ; les règles s'apparient en globs sur ces
commandes. La garde de tâche (`supervise/task-guard`) lit le même arbre. Sans
`node` ou sans le paquet, un découpage textuel (`supervise_deny_segments`) sert de repli,
sans le corps des heredocs (`supervise_heredoc_free`, #1317) sauf celui envoyé à un shell,
`eval` ou `source` ; une ligne avec un heredoc n'y est jamais approuvée seule.

- **Ce qui est une commande** : chaque commande simple de l'arbre, dans un pipe, une chaîne,
  un sous-shell, un groupe, un `if`/`for`/`while`/`case`, le corps d'une fonction, un `$(…)`,
  des backticks, un `<(…)`, un heredoc non quoté. Le code passé à `bash|sh|zsh|dash|ksh -c`,
  `eval` (arguments littéraux), `xargs`, `find -exec|-execdir|-ok|-okdir`, ou envoyé à un shell
  par heredoc ou here-string, est relu de la même façon (5 niveaux au plus). Le texte d'un
  heredoc ou d'un argument (`gh issue create --body-file - <<'EOF'`, `cat > f`) n'en est jamais une.
- **Ce que les règles voient** : chaque commande normalisée (`VAR=`, `env`,
  `command`, `exec`, `nohup`, `time`, `builtin`, options globales de git, `rm -rf`) et suivie de
  ses redirections, plus, au premier niveau, la commande telle qu'écrite. Un `deny` en voit
  toutes ; un `allow` ne s'applique qu'aux commandes du premier niveau.
- **Niveaux** : `low` (rien de dynamique : les règles décident) ; `medium` (jamais approuvé seul, journal `ask unsafe`) : substitution, `${…}`,
  redirection vers un fichier (hors `/dev/null` et `2>&1`), ligne que le parseur ne sait pas
  lire (même imbriquée), `eval`/`bash -c` d'un argument non littéral, nom de commande issu d'une
  expansion, structure composée au premier niveau, shell lisant son entrée ; `high` (journal
  `ask high-risk`) : du code qui vient d'ailleurs dans un interpréteur (`curl … | sh`,
  `| python`, `bash <(…)`, `source <(…)`, `eval "$(…)"`, `bash -c "$(…)"`). Un deny l'emporte
  sur tout niveau ; ni `medium` ni `high` n'est approuvé par une règle.
- **`medium` dans le worktree d'une tâche** (#1319) : à la demande de permission de l'agent
  d'une tâche (pas la QA), une ligne `medium` dont chaque redirection écrit dans son worktree,
  un dossier temporaire ou `/dev/null` est approuvée sans demander à l'utilisateur (journal
  `allow unsafe-in-worktree`). Une redirection hors du worktree, avec une expansion, un `~`, un
  glob ou un `..`, et toute ligne `high`, sont toujours demandées.
- **Haut risque** : le `PreToolUse` de Claude répond `ask`, l'utilisateur décide même en mode
  auto ou avec une règle `allow`.
- **Nettoyage des dossiers temporaires** (#1317) : un `rm` dont chaque chemin est *dans*
  `/tmp/`, `/private/tmp/`, `$TMPDIR/`, `~/.cache/` (`$HOME/.cache/`) ou le `TMPDIR` de la tâche
  (`supervise_rm_temp`) échappe aux règles `rm -rf /*`, `rm -rf ~*` et `rm -rf $HOME*`, et est
  approuvé (règle `rm-temp`) quand toute la ligne l'est. Le dossier lui-même, un chemin avec `.`
  ou `..`, un glob, une autre expansion, le `TMPDIR` d'un autre agent, ou `$TMPDIR`/`$HOME` quand
  la ligne les nomme autrement restent refusés. Dans l'arbre, `$TMPDIR`/`$HOME` en tête d'un
  argument de `rm` ne rendent pas la ligne `medium`.
- **Un script lancé par son chemin** (`tests/run.sh`, `bash x.sh`) reste jugé par les règles
  (et `supervise_runs_edited`) : seul du code qu'on ne peut pas lire est au moins `medium`.

## Sur un worker (#1189)

Pour une tâche qu'un worker fait tourner, le hook du worker ne décide pas : il
envoie la demande au Core du VPS (`POST /api/worker/supervise`) avec les faits
que seule sa machine peut lire (garde-fou de worktree, fichier suivi par git,
scripts de test ou `package.json` modifiés). Le Core décide avec les réglages
et les règles du VPS (`rules.default` et son `supervise.local`), et écrit seul
`supervise.tsv` ; le `supervise.local` du worker n'est pas lu.
Sans réponse à temps, rien n'est autorisé : le garde-fou et les `deny` de
`rules.default` refusent sur place, le reste est demandé. Détails :
`docs/WORKERS.md` § 6.
