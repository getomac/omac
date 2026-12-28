# Échantillons des parseurs

`tests/run.sh` passe chaque fichier d'ici dans son parseur et compare le
résultat au `.expected` voisin. Le dossier dit le parseur, et le runner de
`tests/fixtures/NOM/` (`run_NOM`) est dans `tests/run/NOM.sh` : un dossier de
plus, c'est un fichier `tests/run/NOM.sh` et son nom dans le `case` de
`check_fixture` (`tests/run.sh`).


| Dossier | Échantillon | Parseur |
| --- | --- | --- |
| `transcript/` | `NOM.KIND.jsonl`, un transcript claude | les lignes que garde `packages/conversation/core/transcript.ts` (claude), puis `transcript_parse`, chemins sous `/work/project` |
| `proof/` | `NOM.txt`, nom d’une fixture `transcript/` Claude | `board_proof_summary` après chaque sortie d’outil, état et projet isolés |
| `draft/` | un brouillon d'issue écrit par l'IA | `issue_draft_tidy` |
| `models/` | `NOM.env` : `OMAC_CLAUDE_PLANNER_MODEL`, `OMAC_CLAUDE_CODER_MODEL`, `OMAC_CLAUDE_CODE_MODEL` (non définis si le fichier les omet) et `KEPT` (le mode gardé pour le worktree) | `project_agent_args` de Claude par mode d'issue, sans mode (une review) et en reprise (arguments et environnement), puis `mode_hint` |
| `find/` | `NOM.env` : `FILES` (`DATE-touch fichier` sous un HOME jetable), `SESSIONS` (`NOM CHEMIN`, les sessions tmux d'OMAC), `HOOKS` (`NOM ÉVÉNEMENT FICHIER`, un `omac agent-hook` qui reçoit ce `transcript_path`), `ASK` (les chemins demandés, `/work/project` par défaut) | les épingles écrites, puis `transcript_find` par chemin |
| `send/` | `NOM.env` : `STATUS` (`idle`, `done`, `working`, `blocked`, `none` : pas d'agent), `TEXT`, envoyé par `sess_agent_send` comme le `feedback` du chat | ce qui arrive à l'agent, ce que le chat apprend (`sent`, `queued`, `starting` ou la raison du refus) et le code de sortie |
| `stream/` | `NOM.jsonl`, une session `claude -p` en stream-json (un événement par ligne ; une ligne `{"inbox": …}` est ce que le cockpit envoie au pont ; `auto-plan` dans le nom approuve les plans) | `packages/agents/lib/stream.ts replay` : le statut, la ligne vive, la demande (`ask`), le journal et ce qui part vers Claude |
| `streamcmd/` | `NOM.env` : `MODE` (`resume`, `prompt`), `SETTINGS` (le dernier `mode<TAB>modèle` du pont), `AUTO`, `PROMPT` | `stream_cmd` : la commande du pane tmux ; une reprise garde `--permission-mode` et `--model` |
| `foldergit/` | `NOM.env` : `STEP` (`commits` : le git d'un dossier de projet créé à la première écriture, un commit par écriture d'omac, l'édition à la main committée à la passe, `.env`, `dev/`, `.omac/` et un gros fichier de `files/` jamais commités, aucun remote ; `secret` : un fichier de `memory/` avec un secret gardé hors du git et dit une fois ; `repo` : un projet dont la racine est un dépôt n'a aucun commit) | `folder_git_commit`, `project_has_repo` dans un HOME jetable |
| `memory/` | `NOM.env` : `STEP` (`settings` : l'`autoMemoryDirectory` donné à chaque agent Claude par compte, projet, worktree et lancement ; `merge` : la fusion unique des mémoires des comptes puis `doctor_claude_memory` ; `google` : chaque outil Gmail et Agenda, demandé ou libre, et donné ou non à une routine ; `read` : ce que `omac routine read` donne à `claude -p`) | `sess_claude_hooks`, `project_memory_ready`, `memory_merge`, `doctor_claude_memory` dans un HOME jetable avec `~/.claude` et `~/.claude-perso` |
| `usage/` | `NOM.json`, une réponse de l'API d'usage d'Anthropic ; `NOM.jsonl`, des lignes de transcripts Claude Code | `usage_claude_limits` ; `usage_claude_tokens` le 2026-10-19 à midi |
| `brief/` | `NOM.env` : `BRIEF` (`OMAC_TASK_BRIEF`), `STACK`, `ENV`, `AGENT`, `MODE`, `TESTS`, `CONTRACT`, `WEB` | le brief d'une tâche assemblé comme `issue_start_agent` (prompt, environnement, mode, `proof_report_ask`), sa taille hors issue et les règles récitées que le brief court laisse au skill (#1263) |
| `base/` | `NOM.env` : `ORIGIN` (les branches d'origin), `DEFAULT` (`omac.base`) et `KEPT` (la base gardée au Start) | `project_base` du projet, puis de sa branche `219-issue` |
| `github/` | `NOM.env` : `ACTION` (`create`, `clone`), `PROTOCOL` (le protocole git de gh : `ssh` porte la clé d'un autre compte), `EXISTS` (le dépôt est déjà sur GitHub), `UNREACHABLE` (le clone échoue même en HTTPS) | `project_conf_create` ou `project_conf_clone` avec un `gh` simulé : ce qu'il affiche, puis les appels à `gh` ; `NOM.json` : la sortie de `gh pr list --json number,statusCheckRollup`, lue par le jq de `PR_ROLLUP_JQ` : `number`, `ci`, `checks` (`faits/total`) |
| `move/` | `NOM.env` : `CONFIG` (`link`, `dir`), `STATE` (`dir`, `recreated`), `NEW_STATE` (`empty`, `full`), `LOGIN` (`launchd`, `systemd`), `STEP` (`link-back`) | `folders_move_once` deux fois (ou `folders_link_back`) dans un HOME jetable : l'arbre, ses liens, le contenu des fichiers |
| `worktree/` | `NOM.env` : `SUBAGENTS` (`picked`, `merged`, `unique`, `dirty` : les worktrees de sous-agents qu'a laissés l'agent d'un worktree OMAC), `ROOT` (`picked`, `fresh`, `unique` : ceux du checkout principal, partis de sa base), `FORCE`, `STRAYS` (une copie de relecture sous STATE et une sous `$TMPDIR`, jamais au board) | `project_worktrees` (le board), puis `project_subagents_drop` dans un dépôt jetable : ce qui reste |
| `tasks/` | `NOM.txt`, instructions worktree/commit/agent/stream/PR/cache dans un HOME jetable | `state_tasks "$(sess_agents \| sess_signin_mark)"`, vrai git, gh exécutable sans réseau, tmux simulé : les 46 colonnes transposées et les appels gh |
| `turn/` | un tour d'agent : son statut, quand le tour a commencé, son `report.json`, sa tâche (`clé: valeur`) | `state_turn_replay` (`packages/code/core/observe.ts --turn`) : ce que `tasks.tsv` en dit (`report`, `source`, `asks`, `stage`) |
| `loop/` | `NOM.txt`, un script rejoué sur `omac loop` : `start ARGS`, `task N k=v…` (ce que le cockpit dit du worktree), `world K=V`, `time +S`, `tick`, `approve N`, `retry N`, `race A \| B`, `rows`, `pin N`, `place N next`, `next`, `backlog` | `packages/code/lib/loop.sh` dans un dossier d'état jetable, git, gh et les agents simulés : ses actions et son état après chaque `tick` |
| `state/` | `NOM.txt` : `json KEY JSON`, `file NOM CONTENU` (échappements printf), `age NOM MIN`, `worktree BRANCHE`, `proof BRANCHE`, `hold LOCK`, `release LOCK`, `run FONCTION ARGS…`, `show NOM`, `ls [DOSSIER]`, `calls` | les fonctions d'état dans un HOME, un OMAC_HOME et un dépôt jetables ; gh applique le vrai `--jq` aux JSON simulés (`pr-open`, `pr-closed`, `pr-merged`, `issue-open`) et note ses appels. `ROOT`, `WORK` et `SLUG` désignent le dépôt, le dossier des worktrees et le slug du dépôt |
| `orchestrator/` | `NOM.env` : `PAUSED` (1 : le projet est en pause), `SESSION` (la session que `--resume` reprend) | si `orchestrator_ensure` démarre l'orchestrateur, et la commande `claude` de sa reprise |
| `phone/` | `NOM.env` : des affectations d'`OMAC_NOTIFY_CARDS_ONLY`, d'`OMAC_NOTIFY_EVENTS` et d'`OMAC_NOTIFY_HUMAN`, puis `show TITRE` | les événements que la règle du Core (`phone_event_wanted`, `disturb.ts`) laisse déranger |
| `anomaly/` | `NOM.env`, un script rejoué sur `packages/code/lib/anomaly.sh` (`at`, `show`) ; `NOM.jsonl`, un transcript Claude Code | `NOM.jsonl` : `anomaly_agent_errors` sur deux copies, rejoué (le décalage), puis une copie qui grandit |
| `qa/` | `NOM.json`, un verdict QA ; `run-NOM.env` : `STUB` (le faux agent), `CONTRACT` (un contrat agréé d'avance) ; `contract-NOM.txt`, un script rejoué sur le contrat d'acceptation (#810) : `gate on`, `qa JSON\|none` (la réponse du QA du contrat), `report JSON`, `done`, `blocked`, `reopen`, `edit`, `verdict JSON`, `show` | `omac qa verdict` ; `qa_run` avec un faux agent ; `omac report --status contract` avec un faux QA (`OMAC_QA_CMD`) : état du contrat, `acceptance.json`, rapport et refus |
| `secret/` | `NOM.env` : `SERVICE` (`up` : un Secret Service répond à `secret-tool` ; `none` : `secret-tool` échoue, aucun Secret Service sur le bus ; `missing` : pas de `secret-tool`), puis `secret_scenario` | `secret_set`, `secret_get`, `secret_delete` et `doctor_secrets` sous Linux dans un HOME jetable : le fichier `secrets` (contenu, mode 600), le trousseau simulé, et aucune valeur dans l'argv d'une commande externe |
| `report/` | `NOM.json`, un `report.json` avec un titre et un corps de PR | deux `omac report` sans `--pr-body` dans un dépôt jetable, puis le titre et le corps que lit `omac ship` (`proof_report_get`) |
| `workerevents/` | `NOM.json` : le dossier d'état d'un worker pour une tâche (`watched`, `files` : nom et contenu, `@STATE@` le dossier), anonymisé d'un vrai | les événements que le démon du worker en envoie dans son premier lot (`nextBatch`, `packages/workers/core/worker.ts`), sans leur heure ; `packages/code/core/relay.test.ts` rejoue le même échantillon dans le Core (#1190) |
| `ports/` | `NOM.txt` : `LISTENING` (les ports en écoute sur la boucle locale, 127.0.0.1 ou ::1), `TASK_PORTS` (les fronts du tableau, celui du checkout principal compris), `PUBLISHED`, puis `claim PILE SERVICE CIBLE [VOULU]`, `nested PILE` (une autre réservation faite pendant la suivante, entre son choix et son écriture), `race N`, `kept` | `docker_port_claim` dans un dossier d'état jetable, `OMAC_PORT_RANGE` 18000-18009 : le port de chaque réservation, jamais celui du relais ou de l'adresse tailnet d'un autre front, jamais deux fois le même |

Les courses de `loop/` retardent le premier écrivain (`state_write`) de 0,3 s,
attendent son marqueur puis lancent le second. Le statut après `tick` est omis
dans une course : `rows` et `next` observent le résultat une fois les deux
écrivains terminés, sans dépendre de l'ordre d'affichage. Les `.expected` de
`state/` et des courses de #348 sont écrits à la main, à vérifier au premier
rejeu.

## Scripts `tasks/`

Une instruction par ligne, `#` pour un commentaire ; WHERE est `main` ou une
branche créée par `worktree BRANCH`, ou un worktree détaché frère du dépôt dans
le dossier des projets créé par `sibling NOM` (#841). Les chemins et les SHA sont normalisés
dans les `.expected`, mais les valeurs et l'ordre des colonnes sont gardés.

```text
me alice
project PROJECT_ORCHESTRATOR=1
envs staging,prod
worktree 12-feature
commit 12-feature 2
remove 12-feature base
base 12-feature stable
dirty 12-feature
push 12-feature
gone 12-feature
issue 12 Issue title
pr 12-feature number=90 ci=pending review=approved mergeable=mergeable draft=false author=alice checks=2/5 head=12-feature
merged 12-feature
closed 12-feature
agent helper 12-feature working claude
screen helper claude-permission.txt
since helper working 120 100
seen helper 200
report 12-feature {"at":130,"status":"done","question":"Ship?"}
pages 12-feature /a,/b
port 12-feature 3000
dev 12-feature up
env 12-feature staging
admin 12-feature http://localhost:8080/wp-admin
paused
fresh
```

Les instructions sont indépendantes, cet exemple inventorie la syntaxe, ce
n'est pas un scénario cohérent. `commit` ajoute N commits, chacun écrit dans
f1…fN ; `remove` retire un fichier et committe ; `base` garde une autre base
(dont la ref distante pointe initialement sur main). `head=stale` prend HEAD~1.
`screen` prend un fichier de `screen/`. `dev` accepte down. `paused` et `fresh` concernent l'orchestrateur du checkout main.
Le dossier de projets du checkout réel n'est jamais consulté. Les appels gh
sont refusés et figés dans la référence : normalement `gh calls: none`.

## Ajouter un échantillon

1. Capture l'écran ou la réponse qui a cassé : un écran par
   `tmux -L omac capture-pane -p -t "=SESSION:ia.0" > screen/NOM.txt`, un
   transcript en ne gardant que les lignes utiles.
2. Anonymise-le : `tests/fixtures/anonymize.py FICHIER…` remplace, en place,
   les identifiants de session, de message et de requête (UUID, `toolu_…`,
   `msg_…`, `req_…`), les signatures, les dossiers personnels
   (`/home/user`), les e-mails et les noms de `.git/info/scan-names`, la même
   valeur toujours par le même remplaçant dans un fichier ; relis son diff,
   le texte libre peut tenir d'autres noms (`/work/project` et les noms de
   clients restent à ta charge). Garde le reste tel quel, espaces insécables
   compris : Claude Code en met un après le `❯` de sa boîte de saisie.
3. `tests/run.sh --update NOM` écrit le `.expected`, mais refuse tout si
   `gitleaks` signale un des échantillons (ou s'il n'est pas installé) :
   repasse alors `anonymize.py`. Relis le `.expected` : il fige ce que
   le parseur fait aujourd'hui, bug compris.
4. Corrige le parseur et le `.expected`, puis vérifie que `tests/run.sh`
   échoue sans le correctif.

## D'où viennent ceux-ci

Les tours (`turn/`) sont écrits à la main d'après de vrais `report.json` et
`agent-since` : une ligne `clé: valeur` par champ (`agent`, `turn`, `since`,
`seen`, `report` sur une ligne ou `none`, puis ceux de la tâche : `main`, `pr`,
`mine`, `ci`, `review`, `mergeable`, `ahead`, `dirty`…), `#` pour un
commentaire. `claude-done-without-report` donne
« stopped without a report » (#188).

Les écrans ont été capturés le 2026-10-19 sur Claude Code 2.1.289, dans un dépôt vide, ou sur une tâche d'omac en cours
(`claude-done-input-box`). Les transcripts sont de vraies sessions, réduites
aux champs que lit `transcript_parse`. Les brouillons reprennent de vrais
brouillons, raccourcis et anonymisés.

- `transcript/filtered-lines.claude.jsonl` : une session Claude Code
  2.1.310 refaite dans l'ordre des clés qu'il écrit, contenus raccourcis :
  `showsInChat` (`packages/conversation/core/transcript.ts`) en retire l'attachment de contexte, la réflexion
  seule, le résultat d'outil réussi et la capture d'écran, et garde l'échec,
  le message en file d'attente, le résumé de compaction et la réponse qui
  suit une réflexion dans la même ligne.
- `transcript/omac-messages.claude.jsonl` : ce qu'omac envoie de lui-même,
  écrit à la main dans le format de Claude Code d'après les textes de
  `proof_report_ask`, `pr_feedback_text` et `packages/code/lib/loop.sh` : le prompt d'une
  issue, ton texte suivi d'un retour de CI, un bilan manquant, un conflit en
  file d'attente, une passation d'orchestrateur ; seule la relance du rapport
  reste masquée.
- `usage/claude-team-5x.json` : la réponse brute de l'API d'usage pour un
  siège Team 5x, le 2026-10-19 (aucune donnée personnelle).
  `usage/claude-transcripts.jsonl` : de vraies lignes réduites aux champs lus,
  dont un message streamé en deux lignes (seule la plus grande sortie compte),
  un `<synthetic>` à zéro, une ligne hors des sept jours et une ligne coupée.
- Contrats #349 : `tasks/pr-ci-red` garde une CI rouge avec un head ancien,
  sans corriger le classement actuel. L'API `loop-start` refuse le nom vide
  avant son fallback `-` ; les verbes orchestrator valident un path de task,
  alors que `board.sh` documente ROOT. Voir [VERBS.md](../../docs/VERBS.md).
- Les `.expected` figent aussi des lacunes connues, à corriger avec leur
  échantillon.
