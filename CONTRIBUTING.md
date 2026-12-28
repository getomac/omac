# Contributing

OMAC is a personal tool, shared in case it helps: issues, ideas and pull
requests are welcome, with no promise on how fast they get an answer.

- **A bug or an idea**: open an [issue](https://github.com/getomac/omac/issues/new/choose)
  with what you expected, what happened, the output of `omac doctor` and your
  platform (macOS or Linux). A security flaw goes through [SECURITY.md](SECURITY.md).
- **Where the work happens**: this repository gets one commit per version. The
  work itself, its issues and its history are in an internal repository, so a
  number like `#1234` in the code or the docs, or a mockup under `docs/mockups/`,
  points to nothing here.
- **A pull request** is read here, never merged here: a change taken goes into the
  internal repository and comes out with the next version, credited to you in its
  commit; the pull request is then closed with that version's number. Fork, one
  branch per change, run `./install.sh` from your clone, then write and run only
  the test of what you changed: one fixture (`tests/run.sh <folder>/<fixture>`) or
  one `node --test <file>.test.ts` in its package (`packages/*/`), `web/build.sh`
  for the front. The whole suite runs at night, not on the PR. Keep the PR short
  and say what it changes for the user.
- **Agents**: most commits here are written by coding agents
  ([README](README.md)); a PR written with an agent is welcome and reviewed
  like any other.
- **Licence**: contributions are published under the repository's
  [AGPL-3.0 licence](LICENSE).

The rest of this file is the technical guide.

## The code

OMAC is a web cockpit (React, served by `omac serve`) over a bash command
layer, `omac`. The
[README](README.md) describes the product; this file says how to work in the
code. [AGENTS.md](AGENTS.md) tells coding agents only what no check catches;
the detail of each subsystem is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
(in French), whose overview this file gives in English. A feature removed from
the repository leaves these docs too.

## Setting up

Clone the repository, then run `./install.sh` from the clone. It links the
clone to `~/.config/omac` (`OMAC_HOME`) and `bin/omac` to
`~/.local/bin/omac`: a change to the shell is live on your machine at once.

Never commit `config.sh`, `projects/` or `agents.env`: they
belong to the machine, and git ignores them.

## Bricks

omac is being cut into bricks, each a package of an npm monorepo (#1398), in
this order: base (`omac.db`, jobs, scheduler, primitives, settings), agents
(sessions, the stream-json bridge, the Supervisor, memory, accounts, usage),
conversation (transcripts, the companion and its MCP tools, relayed decisions,
inbox, artifacts, routines, lessons), workers (leases, orders, the daemon),
cockpit (the HTTP server and the React front, with an extension point for a
product's routes and views), code (worktrees, issues and PRs, the GitHub sync,
the loop, QA, delivery, batches, environments) and omac, the product that
assembles them (`bin/omac`, `install.sh`). A brick depends only on the ones
before it in this list: `code` depends on the others, never the reverse, and a
generic brick never names an issue, a PR or a worktree. A dependency that
would go up is cut by a registry in the lower brick that the higher one fills
at startup; in bash, by a hook (`OMAC_HOOKS_*`, a list of function names the
higher brick's file appends to, called by `hooks_run`, `hooks_all` or
`hooks_first`). [docs/BRICKS.md](docs/BRICKS.md) (in French) puts every file in
its brick, with the measured dependencies, the cycles and how each was cut; every
brick is out, `packages/code` last (#1415).

## Architecture

This is the English version of the overview of
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (in French). Each subsystem has its section in
`docs/ARCHITECTURE.md`: read only the section your change touches. The
cockpit's decisions are in [docs/COCKPIT.md](docs/COCKPIT.md), the design
system in [docs/DESIGN.md](docs/DESIGN.md), the contracts in
[docs/VERBS.md](docs/VERBS.md) (the cockpit's verbs) and
[docs/PRIMITIVES.md](docs/PRIMITIVES.md) (`omac prim`), the state and who
changes it in [docs/TRANSITIONS.md](docs/TRANSITIONS.md); all in French.
The `omac` commands, by use, are in [docs/CLI.md](docs/CLI.md): a command
added to `cmd_help` (`bin/omac`) gets its entry there too.

### The layers

- **The bash, `omac`** (`bin/omac`, `packages/*/lib/*.sh`) executes: tmux, git, worktrees,
  agents and their hooks, Docker, `gh` for writes to GitHub. It does not
  decide: the Core calls it through `omac prim NAME` (a primitive, one JSON
  line), through `omac dashboard --act board` (the verbs the Core does not
  decide itself yet) and through `omac tick` (collecting the pass's facts).
  `bin/omac` only routes to `cmd_*`: a new command is a `cmd_*` function in the
  right `packages/<brick>/lib/*.sh`, a line in the `case` of `bin/omac` and a line in `cmd_help`.
  It sources the bricks' bash (`packages/*/lib/*.sh`, in their order), then the product's, at the
  root: `doctor.sh`, `update.sh`, `uninstall.sh`.
- **The monorepo**: a root `package.json` with npm `workspaces` and one
  `package-lock.json`, installed with `npm ci` at the root. `packages/base`
  (`@omac/base`) is the core brick ([docs/BRICKS.md](docs/BRICKS.md)): its Core in
  `packages/base/core/`, imported by name (`@omac/base/state.ts`), its bash in
  `packages/base/lib/`, the migrations in `packages/base/migrations/`.
  `packages/agents` (`@omac/agents`) is the agents brick (sessions, stream-json
  bridge, Supervisor, memory, accounts, usage and budget), importing only the
  core. `packages/conversation` (`@omac/conversation`) is the conversation brick
  (transcripts, chat, trail, the companion and its MCP tools, decisions, inbox,
  artifacts, routines, lessons), importing only the core and agents.
  `packages/workers` (`@omac/workers`) is the workers brick (leases, orders, the
  `omac worker` daemon, the relay of a worker's facts), importing only the core
  and agents. `packages/cockpit` (`@omac/cockpit`) is the cockpit brick: the
  HTTP server (`omac serve`), its routes for the bricks above it, Web Push, the
  React front (`packages/cockpit/web/src`) and its static files
  (`packages/cockpit/serve/web`), importing nothing of omac's code.
  `packages/code` (`@omac/code`) is the code brick, omac's own: worktrees, issues
  and PRs, the GitHub sync, the loop, QA and the contract, delivery, batches, file
  snapshots, environments and stacks, the board's flows, and their views. It
  mounts its routes and what it starts on the cockpit's server (`mountRoutes`,
  `onServerStart`, `packages/code/core/routes.ts`, given by `OMAC_SERVER_MODULES`),
  registers its views on the front (`registerView`, `registerSettingsPanel`,
  `registerTopNotice` and the slots of `extend.tsx`, in
  `packages/code/web/src/omac.tsx`) and fills the other bricks' registries
  (`packages/code/core/register.ts`) and hooks. The page is one Vite build, the
  product's, `web/`, whose entry `web/src/main.tsx` imports both. The bash runs a
  Core script by its name (`core_node put.ts`), found in its brick. `core/` keeps
  only two forwards (`core/server.ts`, `core/routes.ts`) for an omac of before the
  code brick.
- **OMAC Core** (`packages/*/core/`, Node 24 or newer, TypeScript with no build step) is a
  single process started by `omac serve`: the HTTP server (`packages/cockpit/core/server.ts`
  listens, the routes are the [Hono](https://hono.dev) app of `packages/cockpit/core/api.ts`),
  the event bus, the jobs, the flows (the decided verbs), the scheduler (the
  pass), the loop, the GitHub sync, the settings. It owns the state and the
  decisions; it knows neither git nor the agents' rules. `omac mcp`
  (`packages/conversation/core/mcp.ts`) is a separate process, started by Claude Code for the
  agents that drive (the companion, the review).
- **`omac.db`** (SQLite, WAL, in the state folder `~/.local/state/omac`) is the
  only source of the state omac decides on; its schema is
  `packages/base/migrations/NNN.sql`. The bash never writes it itself: `state_put
  DOMAIN` (`packages/base/lib/state.sh`) goes through `core_node put.ts`. It is the one copy
  (#1378): the bash reads a domain with `state_rows DOMAIN` (`sqlite3`, read-only),
  no TSV file is written back from it.
- **The cockpit** (`packages/cockpit/web/`, `packages/code/web/`, built by `web/`, React) is the only interface. The Core serves it from
  `web/dist/`; it reads `/api/state`, then the `/api/events` stream, and acts
  through `POST /api/act`, `/api/settings` and the other routes of
  `packages/cockpit/core/api.ts`.
- **The agents**: Claude Code runs as `claude -p` stream-json behind the
  `packages/agents/lib/stream.ts` bridge, in its task's tmux session (#1377: there is no other
  mode). The bridge writes the agent's status, activity and requests to the
  state folder and takes the cockpit's messages from its inbox; Claude Code's
  hooks (the `--settings` file of `sess_claude_hooks`) call `omac agent-hook`
  and `omac supervise`.
- **Workers** (optional, `OMAC_WORKERS=on`): a machine of the tailnet runs a
  task's worktree and agent, the server decides
  ([docs/WORKERS.md](docs/WORKERS.md)).

### Who owns what

| Data or decision | Decided by | Only writer |
| --- | --- | --- |
| Tasks, backlog, reviews, queue, loop, and their `transitions` | Core | `packages/base/core/put.ts` for the rows the bash collects (`state_put`); `packages/code/core/observe.ts` for `tasks`, `task-facts`, `checkouts`, `queue`; `transition()` of `packages/base/core/store.ts` |
| Repositories, PRs, checks, issues read from GitHub | `packages/code/core/sync.ts` (cadence) | `packages/code/core/github.ts` |
| Merging a PR | `canMerge` (`packages/code/core/merge.ts`) | primitive `pr-merge` |
| Loop steps (`loop.tsv`) | `decide` (`packages/code/core/loop.ts`) | `packages/code/core/loopPass.ts`, through the store |
| Jobs, a flow's steps | `packages/base/core/jobs.ts`, `packages/code/core/flows.ts` | `packages/base/core/jobs.ts` (table `jobs`) |
| Delivering a task | verb `deliver` (`packages/code/core/flows.ts`, `packages/code/core/deliver.ts`) | primitive `deliver-record` |
| Machine settings (`config.sh`) | registry `packages/base/core/settings.ts` | `omac config` (`packages/base/lib/prefs.sh`) |
| A project's settings | `packages/base/core/projectSettings.ts` | `packages/base/core/projectSettings.ts` |
| Workers, leases, orders; a worker's facts | `packages/workers/core/workers.ts`; `packages/workers/core/relay.ts` | the same |
| Inbox, decisions, events, artifacts, lessons, routines, commands | their module of the Core (the file that writes the table) | the same module |
| Agents' permissions (`supervise.tsv`) | `packages/agents/lib/supervise.sh` | `packages/agents/lib/supervise.sh` |
| Worktrees, branches, tmux, the agents' files | bash | `packages/code/lib/`, `packages/agents/lib/` |

### The main flows

- **A cockpit action.** `POST /api/act {verb, args, key}` (`act`,
  `packages/cockpit/core/api.ts`) checks the arguments against the state (`boardValue`,
  `packages/base/core/actions.ts`); the same `key` acts only once. A read (`READ_VERBS`)
  answers at once. A job verb (`jobVerb`) becomes a job (`JOBS.start`): if it
  is in `FLOWS` (`packages/code/core/flows.ts`), the Core decides it step by step, each step a
  primitive (`prim()`, `packages/base/core/prim.ts` → `omac prim NAME`, `packages/code/lib/prim.sh`, or the
  order of the lease's worker); otherwise it runs `omac dashboard --act board`.
  The other short verbs go through the stream bridge (`reply`),
  `packages/agents/core/agentActs.ts` (`seen`, `stop`), `packages/code/core/coreActs.ts` (git reads,
  `edit`, `loop-*`: one primitive each) or the bash.
- **Starting a task.** The Dashboard's field sends `start`: the `start` flow
  picks the machine (`startMachine`); here, the `issue-start` primitive runs
  the whole `start` action (`prim_whole`): `issue_start` (`packages/code/lib/github.sh`)
  creates the branch and the worktree, writes the brief, then
  `issue_start_agent` and `tmux_agent_start` (`packages/agents/lib/sess.sh`) open the tmux
  session and start the agent behind `packages/agents/lib/stream.ts`. On a worker:
  `issue-branch` here, `task-start` there.
- **An agent's turn, up to the PR.** The bridge writes `agents/<s>` (status),
  `activity/<s>` and `stream/<s>/ask`; the scheduler sees the change and runs
  `agents` → `observe` → `loop` again. When the agent stops with work,
  `sess_stream_finished` (or the `Stop` hook) drops a request in `deliver/`
  (`proof_deliver_request`); the Core takes it (`startDeliveries`,
  `packages/code/core/routes.ts`) and runs the `deliver` flow: `deliver-prepare` (a pending
  question, guards, commit, fast checks), `ship` (push and PR), then
  `deliver-record`; then it asks for a GitHub sync.
- **The pass.** `packages/base/core/scheduler.ts` runs its workers (`agents`, `observe`,
  `loop`, `quotas`, `updates`, `maintenance`, `health`, `ports`, `net`,
  `relay`) on events and on a `croner` safety net. `omac tick observe` only
  collects facts; the Core computes the tasks from them (`packages/code/core/observe.ts`) and
  writes them. The `loop` worker runs `loopPass` in the Core's process:
  `decide` gives the operations, the pass writes `loop.tsv` and asks the bash,
  through the `loop-do` primitive, only for the actions it still does; it
  starts, merges, cleans up, pulls and sends work back to the agent itself, through
  the cockpit's flows.
- **The GitHub sync.** `packages/code/core/sync.ts` sends one GraphQL request per account for
  all its repositories (`omac github targets`), `packages/code/core/github.ts` stores the
  answer in `omac.db` and writes the TSV the bash reads; the `github.request`
  file (⌘R, the bash) or `GITHUB.request()` (a flow) runs it again at once.
- **What the cockpit sees.** `packages/base/core/bus.ts` reads the state every second and
  pushes to `/api/events` only the domains that changed (`patch`); the open
  chat has its own stream, `/api/chat`.

## Checks

| What | Command |
| --- | --- |
| Shell syntax | `for f in bin/omac packages/*/lib/*.sh doctor.sh update.sh uninstall.sh install.sh; do bash -n "$f"; done` |
| ShellCheck | `shellcheck -s bash --severity=error -e SC1087 bin/omac packages/*/lib/*.sh doctor.sh update.sh uninstall.sh install.sh && shellcheck -s bash packages/base/lib/prefs.sh` |
| Cockpit service worker and scripts | `node --check packages/cockpit/serve/web/sw.js tests/serve/capture.cjs tests/serve/bench.cjs`, then `node --test tests/sw.test.mjs` |
| OMAC Core | `npm ci` at the root, then `npm run check && npm test` in `packages/base` and in `core`, then `omac serve` |
| React front | `npm ci` at the root, then `cd web && npm run check && npm run build`, then `omac serve` |
| Cockpit captures (board, conversation, card, image viewer, start box, settings) | `tests/serve/capture.sh "$(mktemp -d)"`, only when one of these screens changes (needs playwright-core; see `docs/TESTING.md`) |
| Server authentication and contracts | `python3 tests/serve_test.py` |
| The test of your change | `node --test <file>.test.ts`, or `tests/run.sh <folder>/<fixture>` |
| The whole bash suite (the night's, not during a task) | `tests/run.sh` |
| The installer on a bare Mac and on Linux, and `--shared-vps` with stub system commands | `tests/install.sh` |
| Client names, paths, secrets (gitleaks before push) | `tests/scan.sh` (needs gitleaks; see `docs/TESTING.md`); the names alone, at every delivery: `tests/scan.sh --names` |
| Environment | `omac doctor` |
| Manual performance benchmark (never run at night) | `tests/bench.sh` (see « Le banc de mesure » in `docs/TESTING.md`) |

`tests/serve_test.py` covers HTTP authentication, the manifest, the `/api/state`
and SSE schemas, and every verb of `POST /api/act` as a black box against
`node packages/cockpit/core/server.ts` (see [docs/VERBS.md](docs/VERBS.md)). `tests/run.sh` runs
each real sample of `tests/fixtures/` (transcripts, agent turns, `gh` answers…)
through its parser and compares the result with the `.expected` beside it; the
runner of `tests/fixtures/NAME/` is `tests/run/NAME.sh`. The loop's decisions are
tested on `decide` (`packages/code/core/loop.test.ts`); `tests/fixtures/loop/` only
replays the wiring, one scenario per fixture, with git, gh and the agents stubbed.

There is no CI and no suite during a task (#1496). Write the test of your
change, watch it fail without the fix and pass with it, and run only that test
file or fixture: never `tests/run.sh --changed`, a whole folder or the suite.
Before it pushes, omac runs only the fast checks, `node tests/precheck.ts` for
omac itself (syntax, ShellCheck, types, real names, seconds), picked from the branch's
diff; a task's Test button runs the project's `test` setting on demand. The
whole suite runs once a night on the server (`OMAC_NIGHT_TESTS`, the scheduler's
`night` pass, `packages/code/core/nightTests.ts`), on origin's main in a copy of
its own; a red night opens a « Repair the tests of DD/MM » issue at the head of
the loop, a task that only repairs the tests and the code a test proves wrong.
The Machines view shows the last night.

A sensitive bug is fixed with one case, added to an existing fixture when
there is one; a bug in reading a screen or an answer, with its anonymized
sample (`tests/fixtures/anonymize.py`), whose `.expected` must fail without the
fix ([tests/fixtures/README.md](tests/fixtures/README.md)).

The night's suite and the manual test plan are described in
[docs/TESTING.md](docs/TESTING.md) (in French): "Ne lancer que ses tests",
"La suite de nuit", "Recette manuelle".

### Writing a test

The details and examples are under "Écrire un test" in `docs/TESTING.md`.

- Only test what is sensitive: what, if wrong, breaks something unseen or cannot
  be recovered. Sensitive: state and its transitions (`omac.db`, migrations,
  `put.ts`); decisions that act alone (loop, delivery, merge, scheduler,
  Supervisor); security (authentication, secrets, permissions, destructive git);
  parsers of external input (screens, transcripts, `gh` answers), on a real
  sample; public contracts (`omac supervise …`, primitives, routes). No
  dedicated test for the UI and its labels, prompt text, dressing and
  formatting, a case already covered, an obvious one-line fix. A sensitive bug
  is one case, added to an existing fixture rather than a new one; a pure Core
  decision is tested with `node:test`, not in bash.

- Use the repository's tools: `node:test` (Core, front), `unittest` and
  `unittest.mock` (`tests/serve_test.py`), a fixture and its `.expected`
  replayed by `tests/run.sh` (bash). An assertion goes in the file or fixture
  folder that already tests that code; a new file only for code that has none.
- Offline and isolated: no network (a replaced `fetch`, `gh`, `curl`,
  `docker`, `tmux`, `claude` stubbed on the `PATH` or as functions), no real
  `omac.db` or `~/.config/omac`, no `OMAC_*`/`PROJECT_*` variable from the
  caller. A bash test calls the brick's function rather than the whole `omac`.
- Files go in a `mktemp -d` under `$TMPDIR` (`fs.mkdtempSync(path.join(os.tmpdir(), …))`,
  `tempfile.mkdtemp()`), removed at the end (`trap`, `t.after`, `addCleanup`);
  a fixture already runs under the private `TMPDIR` that `tests/run.sh` removes
  (`tempDir()` of `packages/base/core/tempdir.ts` does it for Node), and `tests/run.sh` clears the
  caller's `OMAC_*`, `PROJECT_*` and `DOCKER_HOST` before any fixture.
- Never wait by guessing (`sleep`, `time.sleep`, `setTimeout` to let a
  process finish): wait for the event (the promise, `once`, a file that
  appears, bounded) or fake the clock (`node:test`'s `mock.timers`, `sleep`
  and `clock` redefined in the runner, as in `tests/run/stack.sh`); a stub that
  simulates a slow call waits at a gate the test opens (`wait_for` in bash,
  `self.hold`/`self.release` in `tests/serve_test.py`), not for a duration.
- A real anonymized sample stays the rule for a screen or answer parsing bug.
- Fast: a Node or Python test that starts no server stays under 100 ms, a
  fixture under 2 s, a fixture folder under 20 s (`OMAC_TEST_JOBS=2`).
  `tests/run.sh` times every job and prints what is over
  `OMAC_TEST_FIXTURE_BUDGET`/`OMAC_TEST_FOLDER_BUDGET` (never a failure);
  `--times` lists every duration; a known overrun goes in `tests/budget.allow`.

## Conventions

- Bash: each `packages/*/lib/*.sh` (and `doctor.sh`, `update.sh`, `uninstall.sh`) starts with `# shellcheck shell=bash`, then a
  `# omac — …` header that says what the file does.
- `.claude/settings.json` lets any agent of a worktree run the read and check
  commands (tests, ShellCheck, `git status`/`diff`/`log`, `grep`…) without
  asking. Add nothing there that writes, deletes, pushes or leaves the repo.
- Node (24 or newer) is a dependency of omac: `install.sh` installs it,
  `omac doctor` checks it. TypeScript is written in erasable syntax (no
  `enum`, no parameter properties, imports with `.ts`), with no build step.
- Don't reinvent the wheel (#554): the Core and the front take a proven library
  rather than home-made code for a protocol, security, concurrency or a state
  machine (HTTP, SSE, retries, a GitHub client, Web Push, validation). A
  run-time dependency goes in the `dependencies` of its brick's `package.json`
  (`packages/<brick>/package.json`; one lockfile
  committed, at the root): maintained, without a native module to compile when
  possible, usable without a build step, and justified in one line in the
  commit that adds it. `omac serve`, `install.sh` and `omac update` install
  it (`core_deps`, `packages/base/lib/core.sh`); run `npm audit --omit=dev` when
  you add one.
- The shell runs under macOS's `/bin/bash` 3.2: no `${x,,}`/`${x^^}`,
  `mapfile`, `declare -A`, `local -n` or `$BASHPID`, even in a Linux path.
  `node tests/precheck.ts` refuses them.
- In a function of `packages/*/lib/*.sh` (or `doctor.sh`, `update.sh`, `uninstall.sh`), every lowercase variable it assigns (`x=`,
  `read -r x`, `for x in`) is `local`: bash's scope is dynamic, so without
  `local` the function overwrites its callers' variable (#351 broke cleanup and
  feedback that way). Globals stay uppercase (`PROJECT_*`). `tests/run.sh
  locals` checks it; an intended output parameter goes in `tests/locals.allow`,
  with its reason.
- `OMAC_MIN_CLAUDE` (`packages/agents/lib/agents.sh`) is the oldest Claude Code OMAC works
  with: bump it when a change starts to depend on a newer one (a hook, the
  transcript format, a screen it reads). Below it, `omac doctor` fails and the
  cockpit says the CLI is too old.
- Explicit function and variable names, no inline comments.
- The code and the README are in English; the UI's labels are in `i18n/`
  (below); `README.fr.md` is the README's French translation, updated with
  it (likewise the guide's `docs/*.fr.md`); the design docs (`docs/*.md`) are in French, except the user guide
  (`docs/GUIDE.md`, `docs/INSTALL.md`, `docs/SERVER.md`), in English like the README.
- Every word OMAC says to the user comes from `i18n/en.tsv` (the reference)
  and `i18n/fr.tsv`: one `key<TAB>text` per line, `{name}` for a value, `\n`
  for a new line. To add a string, add its key to both files and use it:
  `t("key", {name})` (or `tn("key", n)` for `key.one`/`key.other`) in
  the front (`packages/*/web/src/`), `omac_text key
  name=value` in the shell. To add a language, add `i18n/<code>.tsv` with
  every key of `en.tsv`: `OMAC_LANG` and Settings offer it on their own
  (the welcome screen lists English and French), and translate the metiers in `metiers/<code>/`.
  `tests/run.sh i18n` fails on a key missing from a catalog, a placeholder
  that differs, or a key the code uses that `en.tsv` lacks; write keys
  literally (`t("stage." + id)` fails too). Agents' text, PRs, commits, logs
  and the docs are never translated. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#la-langue)
  (in French), "La langue".
- When a key or a behaviour changes, update the doc it touches: the guide
  (`docs/GUIDE.md`, `docs/INSTALL.md`, `docs/SERVER.md` and their `.fr.md`)
  for the app, both READMEs only when a feature appears or goes, `docs/COCKPIT.md` for the cockpit's decisions,
  `docs/PROJECTS.md` for projects and worktrees, and `docs/KEYBINDINGS.md`
  with `omac keys --md > docs/KEYBINDINGS.md`.

## Commits and pull requests

- One commit per verified change. Messages in English, without a prefix
  (`feat:`…): one line that describes the behaviour obtained, from the user's
  point of view ("Edit a project's .env files in the Projects view").
- Fork the repository, branch from `main`, and open a pull request against
  `main`: what changes for the user, and how you checked it.
- A security flaw goes to [SECURITY.md](SECURITY.md), not to an issue.
