# Tests d'OMAC

Lancer les tests, la suite de nuit, écrire un test, et ce qui se vérifie à
la main.

## Lancer les tests

| Quoi | Commande |
| --- | --- |
| Une fixture, un dossier, un contrôle | `tests/run.sh loop/merge-ci-off`, `tests/run.sh loop qa`, `tests/run.sh locals` |
| Ce que touche la branche | `tests/run.sh --changed [REF]` |
| Toute la suite bash (celle de la nuit) | `tests/run.sh` (ou `--all`) |
| Réécrire les `.expected`, lister les durées | `tests/run.sh --update FILTRE`, `--times FILTRE` |
| Contrôles rapides avant livraison | `node tests/precheck.ts [BASE]` |
| Core | `cd core && npm ci && npm run check && npm test` (ou `node --test X.test.ts`) |
| Front | `cd web && npm ci && npm run check && npm test && npm run build` |
| Serveur HTTP et contrats | `python3 tests/serve_test.py [Classe[.test]]` |
| Service worker, navigateur QA, précheck, skill | `node --test tests/sw.test.mjs tests/qa-browser.test.mjs tests/precheck.test.mjs tests/skills.test.mjs` |
| Installeur, image Docker | `tests/install.sh`, `tests/docker.sh` |

Sur une machine où omac tourne, retire `OMAC_SERVE_STATE` et `OMAC_HOME` de
l'environnement avant les tests du Core : sinon ils touchent le vrai `omac.db`.

Un dossier `tests/fixtures/NOM/` est rejoué par `tests/run/NOM.sh`
(`run_NOM`) ; un contrôle sans dossier (`contracts`, `isolation`, `locals`,
`i18n`, `prompts`) y a aussi son fichier. Le langage des fixtures :
[tests/fixtures/README.md](../tests/fixtures/README.md).

## Ne lancer que ses tests

Pas de CI, et pas de suite pendant une tâche (#1496) : l'agent écrit le test de
son changement (ou un cas dans le test qui couvre déjà ce code), le voit
échouer sans le correctif puis passer avec, et ne lance que lui, ce fichier ou
cette fixture. Ni `tests/run.sh --changed`, ni un dossier entier, ni la suite :
`--changed` a coûté environ 5 h sur 3 jours de tâches, souvent 9 à 10 min par
passage (#1493). Ce qui casse le jour se voit à l'usage et se répare tout de
suite ; ce qui casse un autre test se voit la nuit.

`tests/run.sh` complet prend quelques minutes et imprime à la fin ses quinze
dossiers les plus lents ; `tests/run.sh --changed` (pour un humain) ne lance
que ce que touche la branche depuis `origin/main` (commité ou non, fichiers
nouveaux compris) :

- le dossier d'une fixture ou d'un `tests/run/NOM.sh` modifié ;
- les fixtures qui nomment une fonction que le diff d'un `packages/*/lib/*.sh` (ou de `doctor.sh`, `update.sh`, `uninstall.sh`) touche, ou
  une fonction qui l'appelle (le dossier entier quand c'est son runner qui la
  nomme ; une ligne hors fonction compte pour toutes celles du fichier), plus
  `locals` ;
- les fonctions du bash qui lancent un `packages/*/core/*.ts` modifié ;
- les contrôles `i18n` et `prompts` pour leurs dossiers.

Une modification de `tests/run.sh` relance tout. `--changed` ne suit ni les
imports d'un `packages/*/core/*.ts`, ni les appels au-delà d'un niveau, ni les textes de
`prompts/` et `i18n/` qu'un `.expected` contient : la suite de nuit les rattrape.

Hors CI (`GITHUB_ACTIONS` ou `CI=true` absents), la machine est partagée avec les agents :

- chaque `tests/run.sh` démarre tout de suite, sans attendre les autres ;
- en priorité basse : `nice -n 10` (`OMAC_TEST_NICE`), et `ionice -c 2 -n 7`
  quand il existe ;
- sur la moitié des cœurs (tous en CI), sauf `OMAC_TEST_JOBS`, `--update`
  compris.

## Contrôles rapides avant la livraison

Avant de pousser le travail d'une tâche, omac lance la commande
`PROJECT_PRECHECK` du projet ([PROJECTS.md](PROJECTS.md)) ; celle d'omac est
`node tests/precheck.ts [BASE]`, qu'un agent peut aussi lancer lui-même.

- Les contrôles sont choisis d'après le diff depuis `BASE`
  (`OMAC_PRECHECK_BASE`, sinon `origin/main`, `selectChecks`) : `bash -n`, le
  contrôle bash 3.2 et ShellCheck sur les fichiers shell touchés ; `npm run
  check` de `packages/code` (qui importe toutes les briques) ou de `web/` ; les
  `node:test` des fichiers touchés (`packages/B/core/X.ts` → `packages/B/core/X.test.ts`,
  `tests/*.test.mjs`). Aucune fixture : quelques secondes.
- Quel que soit le diff, `tests/scan.sh --names` cherche les vrais noms dans tout
  l'arbre ([Scan de l'arbre](#scan-de-larbre)).
- Du moins cher au plus cher, dans `OMAC_PRECHECK_MAX_SECONDS` (120 s) : un
  contrôle coupé par la limite ou dont l'outil manque (ShellCheck,
  `node_modules`) s'imprime `not checked: …`, ni réussi ni échoué.
- Un chemin inconnu élargit à tous les contrôles. `tests/precheck.test.mjs`
  vérifie ce que choisit un diff.

## La suite de nuit

Chaque nuit, à `OMAC_NIGHT_TESTS` (HH:MM, l'heure de la machine ; vide :
jamais), la passe `night` du scheduler (`packages/code/core/nightTests.ts`)
lance une fois `tests/night.sh` sur le `main` d'origin — les trois suites :
`tests/run.sh --all`, `node --test` et `tests/serve_test.py`, ces deux-là sans
aucune variable `OMAC_*` de l'appelant —, dans une copie à
part sous l'état (`night-tests/checkout`, `npm ci` compris ; jamais le checkout
en service), en priorité basse ; sa sortie dans `night-tests/NUIT.log`, ses
durées dans `test-durations.tsv`, que la routine « Durée des tests » lit le
matin. Rouge (une des trois suites), omac ouvre une issue « Réparer les tests du JJ/MM » (ou réécrit
celle de la nuit rouge d'avant tant qu'elle est ouverte) avec chaque échec et
sa sortie, et la met en tête de la boucle du projet : cette tâche ne touche que
les tests et le code qu'un test prouve faux, et peut tailler une fixture trop
lente. Verte, rien. La carte de ce serveur, dans Machines, dit la dernière nuit
et le lien de sa tâche. Les décisions sont testées dans
`packages/code/core/nightTests.test.ts`, la primitive dans
`tests/fixtures/prim/night.env`.

`.github/workflows/` est vide (la branche `stable` et son workflow de release
sont retirés par #1387 : l'installation suit `main`). Une PR sans workflow est fusionnée sans attendre de check (`noCiWorkflow`,
`tests/fixtures/loop/merge-no-workflow.txt`). `.github/ci-full/` garde
l'ancienne CI (`bash32.yml`, `core.yml`, `scan.yml`, `serve.yml`,
`shell.yml`), qui ne tourne pas. gitleaks tourne avant chaque push
(`.githooks/pre-push`, `core.hooksPath` posé par `install.sh`).

## Écrire un test

Un test est court, déterministe et ne dépend que de lui : la suite entière
tourne chaque nuit.

**On ne teste que ce qui est sensible (#1078).** Est sensible ce dont une
erreur casse quelque chose sans qu'on le voie, ou ne se rattrape pas :

- l'état et ses transitions (`omac.db`, migrations, `put.ts`, [TRANSITIONS.md](TRANSITIONS.md)) ;
- les décisions qui agissent seules (boucle, livraison, merge, scheduler, Supervisor) ;
- la sécurité (authentification du serveur, secrets, permissions, git destructif) ;
- les parseurs d'entrées externes (écrans, transcripts, réponses de `gh`), sur
  un échantillon réel ;
- les contrats publics (`omac supervise …`, primitives, routes).

Pas de test dédié pour l'UI et ses libellés (la démo suffit), le texte des
prompts, l'habillage, un cas déjà couvert, un correctif d'une ligne évident.
Un bug sensible = un cas, ajouté de préférence à une fixture existante. Une
décision pure du Core (`decide` de `packages/code/core/loop.ts`…) se teste en `node:test`,
sans bash. Une fixture qui ne teste rien de sensible se retire.

**Où.** Une assertion va dans le fichier qui teste déjà ce code
(`core/X.test.ts`, `web/src/X.test.ts`, la classe de `tests/serve_test.py` qui
couvre la route) ou dans le dossier `tests/fixtures/NOM/` de sa fonction. Un
fichier ou un dossier neuf, seulement pour un code sans test.

**Les outils du dépôt, pas d'autres.**

- Core et front : `node:test` et `node:assert/strict`. D'abord des fonctions
  pures appelées avec leurs données ; un module qui parle au monde le reçoit en
  paramètre (`packages/code/core/github.test.ts` remplace `fetch`, `tests/sw.test.mjs` passe
  son `setTimeout`). `mock.fn` et `mock.timers` plutôt qu'une bibliothèque.
- `tests/serve_test.py` : `unittest` et `unittest.mock`. Il lance un vrai
  `node packages/cockpit/core/server.ts` sur `127.0.0.1` avec un état jetable et un faux `omac`
  (`tests/serve/omac`) : c'est le seul test qui démarre un serveur, ses cas
  s'y ajoutent.
- Bash : une fixture (`tests/fixtures/NOM/cas.env`, `.txt`, `.jsonl`…) et son
  `.expected`, rejouée par `run_NOM`. Le runner source le bash et appelle la
  fonction visée, pas `omac` entier ; `gh`, `curl`, `docker`, `tmux`, `claude`
  sont des fonctions ou des scripts en tête du `PATH`. Pas de bats.
- Un échantillon réel passe par `tests/fixtures/anonymize.py` ; un échantillon
  inventé ne prouve rien. `tests/run.sh --update` refuse d'écrire tant que
  gitleaks signale un secret.

**Isolé et hors ligne.** Pas de réseau, sauf `127.0.0.1` vers un serveur que
le test lance. Ni `omac.db`, ni `~/.config/omac`, ni `~/.claude` réels :
`tests/run.sh` pose un `TMPDIR` et un `GIT_CONFIG_GLOBAL` jetables, refuse une
ligne écrite dans le vrai `sent.tsv`, et efface tous les `OMAC_*` et
`PROJECT_*` hérités et `DOCKER_HOST` (sauf `OMAC_HOME` et `OMAC_TEST_*`) ; un runner dont les
fonctions lisent `~` pose son `HOME`. Le contrôle `isolation` relance
`claudeaccount`, `journal/actions`, `streamcmd`, `models` et `orchestrator`
avec des variables d'appelant posées : le `.expected` ne doit pas changer.

**Fichiers temporaires.** Un `mktemp -d` sous `$TMPDIR`, jamais en dur dans
`/tmp`. En Node, `tempDir('omac-…')` de `packages/base/core/tempdir.ts` (ou
`fs.mkdtempSync` puis `fs.rmSync` dans `t.after`) ; contrôle :
`T=$(mktemp -d); TMPDIR=$T npm test --prefix packages/code; ls -A $T` ne rend rien
(hors `node-compile-cache`). En Python, `tempfile.mkdtemp()` et
`self.addCleanup(shutil.rmtree, dir)`. Une fixture écrit dans le `TMPDIR`
privé de `tests/run.sh`. Un processus lancé en arrière-plan est tué par le
test qui l'a lancé.

**Pas d'attente au jugé.** Un `sleep` pour « laisser le temps » rend le test
lent quand la machine va bien et faux quand elle est chargée. À la place :

- attendre l'événement : la promesse, `once(server, 'listening')`, la sortie
  d'un processus, un fichier qui apparaît (boucle bornée, avec un message qui
  dit ce qui manquait) ; en bash, `wait_for QUOI COMMANDE…` de `tests/run.sh`
  (un pane tmux, un fichier ou un port, borné à 10 s) ;
- simuler le temps : `mock.timers.enable()` et `tick(ms)` ; en bash, `sleep`
  et `clock` redéfinis dans le runner (`tests/run/stack.sh`,
  `tests/run/sleep.sh`) ;
- en Node, vider la file des promesses (`await new Promise(setImmediate)`).

Un stub lent attend une porte, pas une durée : dans `tests/serve_test.py`,
`self.answers(gate=self.hold("prim pull"))` bloque l'appel jusqu'à
`self.release("prim pull")` (`self.began(…)` dit qu'il a commencé). Un `sleep`
reste permis comme donnée (`STUB='sleep 20'` qu'un délai doit couper).

**Budget de temps.** Un test Node ou Python sans serveur ni processus reste
sous 100 ms ; une fixture sous 2 s, un dossier sous 20 s avec
`OMAC_TEST_JOBS=2` (`time OMAC_TEST_JOBS=2 tests/run.sh fixtures/NOM/`). En
fin de suite, `tests/run.sh` imprime sans échouer ce qui dépasse
(`OMAC_TEST_FIXTURE_BUDGET`, 2 ; `OMAC_TEST_FOLDER_BUDGET`, 20). Un
dépassement connu va dans `tests/budget.allow` (`NOM SECONDES raison
(issue)`) ; une fixture neuve trop lente se corrige plutôt.

## Contrats figés

Ces tests fixent les frontières entre le Core, le bash et le cockpit, sans
projet, session tmux, identifiant `gh` ni état de la machine.

- `tests/run.sh graphql` passe une réponse GraphQL de la synchro GitHub
  (`tests/fixtures/graphql/*.json`) dans `node packages/code/core/github.ts --export` et
  compare les caches écrits ; `tasks/pr-ci-red-core.txt` les fait lire à
  `state_tasks`.
- `tests/run.sh tasks` rejoue `tests/fixtures/tasks/*.txt` dans un `HOME` et
  des dossiers XDG jetables : git réel (origin bare, commits à dates fixes,
  worktrees), `gh` qui refuse tout et journalise ses appels, tmux simulé. Les
  colonnes de `state_tasks` sont transposées, chemins normalisés en `~`, SHA
  en `@branche`. `gh calls: none` est aussi une référence.
- `tests/run.sh contracts` exige les mêmes colonnes dans `TASK_COLUMNS`
  (`packages/code/core/observe.ts`), `$defs.task.required` de `tests/serve/api.schema.json`
  et les `tasks.tsv` des deux états fixture du cockpit (`tests/serve/state/`,
  `tests/serve/showcase/state/`).
- `tests/run.sh locals` refuse une variable en minuscules qu'une fonction du
  bash affecte sans `local` (#351) ; les exceptions voulues sont dans
  `tests/locals.allow`.
- `node --test packages/base/core/put.test.ts` vérifie que `packages/base/core/put.ts` rend chaque fichier
  d'état à l'octet près et garde ses transitions ;
  `tests/fixtures/state/put-through-core.txt` vérifie que, sans `put.ts`, rien
  n'est écrit.
- `tests/serve/api.schema.json` (draft 2020-12) décrit `/api/state`,
  `/api/jobs` et les événements SSE. Son validateur `tests/serve/schema.py` n'a
  aucune dépendance ; un mot-clé inconnu est une erreur.
- `python3 tests/serve_test.py ContractTest` vérifie l'état fixture et
  showcase contre le schéma, les événements SSE et chaque verbe de
  [VERBS.md](VERBS.md) (HTTP, sortie ou job, échec, refus) ;
  `tests/serve/omac` journalise l'argv et lit `answers.json`. Les données de
  `tests/serve/contract/` ne sont copiées que par `ContractTest`.
- La ligne `omac serve: listening on HOST:PORT` du serveur est un contrat
  (lue par `omac serve` et par les tests).

`tests/run.sh --update tasks` régénère les références : relire le diff avant
de les accepter, jamais pour masquer une régression.

## Tests ciblés

- **Scheduler.** `cd core && node --test scheduler.test.ts`, avec un faux
  `omac` et un état jetable : démarrage, rafales d'événements (une relance,
  pas de chevauchement), déclencheurs, cadence, erreur et délai d'un worker.
  `tests/run.sh watch/pass` rejoue le côté shell (`omac tick NOM`).
- **Le skill `omac`.** `node --test tests/skills.test.mjs` vérifie l'index de
  `skills/omac/`, ses pages, et que chaque `omac CMD --flag` cité figure dans
  le `--help` de `bin/omac CMD` (les commandes de `helpCommands`, avec un
  `HOME` temporaire et des stubs).
- **Navigateur du run QA.** Le run QA pilote `@playwright/mcp` (dépendance de
  `core/package.json`) sur le Chrome de `proof_chrome` ; `omac qa browser
  PATH` affiche sa config (`--headless --isolated`, `--output-dir` le dossier
  de preuves de la tâche). `QA_BROWSER_TOOLS` (`packages/code/lib/qa.sh`) exclut
  `browser_run_code_unsafe`. `node --test tests/qa-browser.test.mjs` pilote une
  page statique locale, sans réseau, et s'ignore sans Chrome ; `omac doctor`
  (« QA browser ») dit si Chrome et `@playwright/mcp` sont là.
  `bash tests/qa-curl-smoke.sh` passe le vrai `QA_READ_TOOLS` à `claude -p`
  et exige `curl -s http://localhost:PORT` accepté, un autre hôte refusé :
  **appels au modèle, hors CI**. La règle est `localhost:**` : avec `:*`,
  Claude refuse `localhost:5173`.

## Captures automatisées du cockpit

`tests/serve/capture.sh DIR` lance la vraie commande `omac serve --start` sur
l'état fixture `tests/serve/state/` (et `tests/serve/chat.claude.jsonl`), dans
un `HOME` isolé, et photographie les écrans clés sur téléphone (390×844) et en
largeur (1280×800) : `board`, `chat`, `card`, `thumbnail`, `viewer`, `start`,
`settings`, `inbox`, `project`, `chats`, `thread` et `artifact` (la liste :
`views` de `tests/serve/capture.cjs`). Il ne tourne pas en CI ; on ne le lance
que quand un de ces écrans change.

```bash
npm install --no-save --no-audit --no-fund --prefix /tmp/omac-pw playwright-core@1.64.1
export NODE_PATH=/tmp/omac-pw/node_modules
web/build.sh
tests/serve/capture.sh "$(mktemp -d)"
```

Il prend le Chrome installé ; `OMAC_CAPTURE_BROWSER=/chemin/vers/chrome` en
choisit un autre, `OMAC_CAPTURE_BROWSER=chromium` le headless shell de
Playwright (`playwright-core install chromium-headless-shell`).
`--only phone/chat` ne prend qu'une capture, `--lang fr` les prend en français.
`index.html` montre les PNG ; le code de sortie est 1 si une capture
n'aboutit pas, si la page a une erreur ou si elle déborde.

### La scène Acme : les captures du README et de la landing

`tests/serve/capture.sh --showcase DIR` remplit ce cockpit avec Acme, une entreprise fictive, et prend ses scènes en sombre
et en clair, en double densité : 1440×900 et, pour quatre d'entre elles, 390×844. À lancer sur la machine d'une tâche,
jamais sur le serveur du Core.

```bash
tests/serve/capture.sh --showcase /tmp/acme                       # tout, cinq à dix minutes  
tests/serve/capture.sh --showcase --only desktop/diff /tmp/acme   # une scène, dans les deux thèmes
cp /tmp/acme/readme/*.png docs/images/ && tests/scan.sh           # celles que le README montre
```

- **Le monde** est dans `tests/serve/showcase/` : `state/tasks.tsv` (les tâches), `world.ts` (conversations, question, plan,
  carte de fusion, fils), `repositories.ts` (le code et ses diffs). `fill.ts` l'écrit dans l'essai, `scenes.cjs` dit quoi
  ouvrir. `node --test tests/serve/showcase/world.test.ts` vérifie que tout se tient.
- **Aucun agent ne tourne** : le cockpit lit des fichiers, son `omac.db` et de vrais dépôts git. Le navigateur en direct est
  une fausse porte (`browser.ts`) qui envoie toujours la même page.
- **L'heure est figée** au mercredi 14 octobre 2026, 10:24:30 UTC : arrêtée dans la page, décalée pour le serveur
  (`clock.mjs`). La charge de la machine est masquée. Deux passages donnent les mêmes images.
- **Les images de l'Acme Shop** (`shots/`) sont des captures de `shop.html` : `?page=coupon` et `?page=expired` en 1100×640,
  `?page=product` en 1000×1117 et double densité.
- **`--lang fr`** met l'interface en français ; les conversations restent en anglais.

`tests/serve/trial.sh start --acme` ouvre le même cockpit, à l'heure réelle, pour s'y promener.

## Le cockpit d'essai

`tests/serve/trial.sh start` ouvre le vrai cockpit du checkout pour y essayer un changement avant de le livrer ; la
façon de s'en servir est dans le skill [`verify`](../.claude/skills/verify/SKILL.md). `down` et `up` coupent et relancent
son serveur, `run COMMANDE…` lance une commande dedans, `stop` arrête et supprime tout.

- **Le même isolement que les captures** (`tests/serve/isolated.sh`, sourcé par `capture.sh` et `trial.sh`) : `HOME`, état,
  tmux et port à lui ; `OMAC_HOME` fait de liens vers les fichiers suivis, sans `config.sh` ni `.git` ; un environnement
  réduit à quelques variables ; de faux `gh`, `systemctl`, `tailscale`, `ssh`… qui refusent ; un proxy fermé pour tout
  appel sortant.
- **Le faux `claude`** (`tests/serve/claude`) parle le stream-json du pont, joue les hooks de la session et écrit son
  transcript : une conversation passe par le vrai bash, tmux et `stream.ts`.
- **Les données** sont l'état fixture `tests/serve/state/`, ses projets et tâches devenus de vrais dépôts et worktrees git
  sans remote. Le scheduler est coupé (`OMAC_SCHEDULER=off`) : il recalculerait les tâches sans leurs étapes factices.
  `start --blank` part d'un omac vierge, sans projet, qui s'ouvre sur les Premiers pas : rien à perdre, le scheduler y tourne.
- **L'arrêt** ne touche que les processus qui portent `TRIAL_COCKPIT=<dossier>` dans leur environnement, puis supprime le
  dossier (`/tmp/omac-trial.…`). Un essai oublié s'arrête seul après deux heures.

`node --test tests/trial.test.mjs` vérifie qu'il répond, qu'il ne sort pas de la machine et qu'il ne laisse rien, même après
un démarrage raté.

## Scan de l'arbre

Aucun nom de client, chemin de machine, nom ou adresse Tailscale ni secret
dans les fichiers suivis par git. `tests/scan.sh` les cherche avec `git grep`,
dans les noms des fichiers aussi, puis passe les mêmes fichiers à gitleaks ; seul gitleaks tourne avant chaque
push (`.githooks/pre-push`). `tests/scan.sh --names` ne cherche que les noms, sans
gitleaks, fichiers non suivis compris : le précheck le lance à chaque livraison.

- Les vrais noms (clients, personnes, machines) ne sont jamais dans le dépôt : une
  expression régulière par ligne dans `.git/info/scan-names`, commun au checkout
  et à ses worktrees, à copier dans chaque clone. Un nom court se borne
  (`\bxyz\b`), sinon il se trouve dans du base64. Sans ce fichier, le scan le dit
  et vérifie le reste.
- Un chemin ou une adresse inventés (`<machine>.<tailnet>…`, `100.64.0.7`) passent si une expression de
  `tests/scan.allow` les décrit en entier ; chacun est comparé seul, un vrai sur la même ligne est vu. Un nom ne passe jamais.
- Un nom trouvé se remplace par un nom neutre (`acme`, `shop`) ; un
  échantillon de `tests/fixtures/` s'anonymise avec `anonymize.py`.
- `tests/scan.sh --publish DOSSIER` contrôle ce qui part dans le dépôt public : sans la liste des noms ou sans
  gitleaks, il refuse.
- gitleaks garde ses règles par défaut, avec les exceptions de
  `.gitleaks.toml`, justifiées une par une.

## Le banc de mesure

`tests/bench.sh` mesure à la main, en lecture seule, ce que coûte omac sur la
machine en service. Il ne tourne jamais en CI : seules sa syntaxe et
ShellCheck y passent. Une section par mesure (`--only`, toutes par défaut) :

- `watch` : durée, CPU et processus d'une passe (`bench_pass` : les vrais
  `watch_head`, `watch_loop`, `watch_updates`, `watch_quotas`, et
  `watch_maintenance`/`watch_health` tous les 20 tours), au total et par étape
  (`watch_step_*`) ;
- `github` : les passes rapide et lente de `state_net_pass` (durée, processus
  `gh`), puis `GITHUB.pass()` de `packages/code/core/sync.ts` (`core_s`, et `core_requests`,
  les vrais `fetch` vers api.github.com) ;
- `ci` : le délai entre la fin d'un check et sa visibilité dans `tasks.tsv`,
  observé passivement (`--ci-wait S`, 0 pour sauter) ;
- `front` : `tests/serve/capture.sh --bench N` sur l'état fixture (temps du
  tableau et du détail, rendus internes par `window.omacBench` de
  `packages/cockpit/web/src/bench.ts`, médiane) ;
- `volume` : taille de `/api/state` et débit de `/api/events` du serveur en
  service (`--events-for S`) ;
- `anomaly` : `anomaly_agent_errors` sur 20 transcripts synthétiques de 5 Mo.

```bash
npm install --no-save --no-audit --no-fund --prefix /tmp/omac-pw playwright-core@1.64.1
export NODE_PATH=/tmp/omac-pw/node_modules
tests/bench.sh --out /tmp/omac-bench.tsv
tests/bench.sh --only watch,github --tours 20 --gh-runs 3
```

La sortie est un TSV `metric<TAB>value<TAB>unit<TAB>detail` (aussi dans `--out FILE`), la
progression sur stderr. Une mesure impossible (pas de `gh`, serveur arrêté,
aucun check fini) vaut `-` avec sa raison. Il faut Perl (`Time::HiRes`),
Python 3 et awk ; le front demande Node, `playwright-core` et un Chrome
(`OMAC_CAPTURE_BROWSER`, `PORT`, 7799 par défaut).

**Isolation et mode sec.** Le code mesuré est le bash du checkout ; les
réglages et projets viennent d'`OMAC_HOME`. Pour `watch` et `github`, l'état
est copié dans un `mktemp -d` (sans `dev-logs` ni `attachments`) et
`XDG_STATE_HOME` y pointe ; les actions qui agissent (orchestrateur, boucle,
feedback, reprise de setup, téléphone, `state_net`) sont remplacées par des
fonctions vides. Un shim, lié sous le nom de chaque exécutable du `PATH`,
compte les exec et refuse ce qui écrit (git, `gh` et `curl` hors lecture,
tmux hors lecture, notifications, `open`, alimentation) : un seul refus arrête
le banc avec la commande refusée. La garde se complète, elle ne se retire pas.
Seules traces dans l'état réel : l'usage HTTP du jeton par `volume`, et le
beat `cockpit.<port>.beat`, dont la date est rétablie à la fin.

**Limites.** Pas un bac à sable système : un exécutable appelé par chemin
absolu échappe au shim (relire les actions neutralisées quand la passe
change). Le nombre de processus vient de l'écart des PID : il suppose des PID
séquentiels et une machine calme ; `watch_procs_bash` est une estimation. Le
délai de CI a environ 2 s d'incertitude. Comparer sur la même machine et
répéter avant de conclure à un gain.

## Recette manuelle

Ce qu'aucun test automatique ne couvre, à vérifier à la main quand on touche
l'installation, le service ou le cockpit sur un appareil réel. Note ce qui
diffère, avec la sortie d'`omac doctor`.

**Installation sur une machine vierge** (un compte macOS de test, ou un
`HOME` isolé avec `TMUX_TMPDIR`, `OMAC_SERVE_PORT` et `TMUX` à soi, et de faux
`launchctl`, `security` et `open` en tête du `PATH`) :

- [ ] `install.sh` clone dans `~/.local/share/omac`, pose sa seule question même
      reçu par un pipe, finit sur l'adresse du cockpit ; `omac doctor` sans ✗.
- [ ] Sur une machine vierge (un conteneur `debian:trixie-slim` ou `ubuntu:24.04`, un utilisateur avec `sudo`,
      `curl` seul installé), la commande du README installe tout ; la commande `ssh -L` et l'adresse
      données à la fin ouvrent les Premiers pas depuis un autre ordinateur ; `omac doctor` ne laisse en « First steps »
      que la ligne d'`omac start`. Un dépôt privé : `OMAC_GIT_URL` vers un
      clone accessible.
- [ ] Le démarrage à l'ouverture de session : `omac login` dit `on` (macOS :
      `~/Library/LaunchAgents/dev.omac.startup.plist` ; Linux : services
      systemd `omac-watch` et `omac-serve`).
- [ ] Un VPS sans bureau : `omac doctor` (« Server (no desktop) ») ; après
      un reboot, le cockpit répond sur le nom MagicDNS.
- [ ] `omac uninstall` : sans `--yes`, il demande pour chaque session, le
      clone et l'état ; avec `--yes`, plus rien sous `~/.config/omac`,
      `~/.local/bin/omac`, `~/.local/share/omac`, `~/.local/state/omac`, ni
      session `tmux -L omac`. Un clone qui est un projet reste.

**Redémarrage** (`omac restore`) :

- [ ] Deux tâches qui travaillent (`restore.tsv`) reviennent après un
      redémarrage, session, conversation et front, sans nouveau prompt ; une
      tâche inactive ou mergée non ; avec `OMAC_RESTORE=0`, aucune.

**Le cockpit sur un appareil** (iPad sous iPadOS 15.8, iPhone, Safari du Mac,
par Tailscale : [SERVER.md](SERVER.md)) :

- [ ] Safari 15 ouvre la page sans écran blanc ; rien ne déborde, le champ de
      réponse ne zoome pas la page.
- [ ] Ajoutée à l'écran d'accueil ou au Dock, l'app s'ouvre connectée ;
      `omac serve --new-token` redemande un lien ; `omac serve --pair NOM`
      connecte ; un appareil révoqué revient au login en quelques secondes.
- [ ] Mise en veille pendant un **Ship** : au réveil, **Jobs** montre le
      résultat ; hors ligne (HTTPS), le dernier tableau est marqué **offline**.
- [ ] Notifications : `omac notify --test` sonne sur le téléphone abonné ; le
      tap ouvre le chat de l'agent, sans `token=` dans le lien.
- [ ] Sur le Mac : `omac dashboard` dix fois de suite laisse une seule
      fenêtre ; aucune action du cockpit n'ouvre de fenêtre ni d'onglet.
