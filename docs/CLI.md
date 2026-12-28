# The omac CLI

Most of OMAC happens in the cockpit, in the browser. The `omac` command installs
and maintains it, opens it, and starts a few things faster from a terminal. Many
of its commands are not for you: agents and OMAC Core call them. This page
groups the commands by use, yours first.

The source of truth is `omac help` (`cmd_help` in `bin/omac`); a command's own
usage line (`omac loop --badflag`, `omac report --help`…) gives the rest of its
options. `PATH` is a worktree or checkout, `ROOT` a project's main checkout,
`LABEL` a project's name in Settings › Projects.

Examples marked *desktop* open a window on this machine (macOS, or Linux with a
display); on a headless server, `omac start` gives the address to open from your computer.

- [Install and maintain](#install-and-maintain)
- [Open the cockpit](#open-the-cockpit)
- [Projects and their environment](#projects-and-their-environment)
- [Start and steer tasks](#start-and-steer-tasks)
- [Server and machines](#server-and-machines)
- [For agents and OMAC Core](#for-agents-and-omac-core)
- [Environment variables](#environment-variables)

## Install and maintain

### `install.sh`

Installs OMAC, idempotent: run it again after a pull. From a clone,
`./install.sh`; from nowhere, the one-liner of [docs/INSTALL.md](INSTALL.md). It asks one question and ends on the
cockpit's address. Options: `--yes` (does not ask), `--no-browser` (without the address), `--branch NAME` (another branch than
`main`), `--worker URL TOKEN` (a worker of a VPS, see
[docs/WORKERS.md](WORKERS.md)), `--shared-vps` (a dedicated user on a shared
server, see [docs/SERVER.md](SERVER.md)).

### `omac doctor`

Checks the setup (clone and its branch, PATH, tools, services, accounts) and says how
to fix what is missing. The first thing to run when something looks wrong. GitHub (`gh`) is a step and a problem only
when a project's repo is on GitHub; otherwise it is listed under Optional.

```sh
omac doctor
```

### `omac update`, `omac update --restart`, `omac update --rollback`

Pulls OMAC, its Core's packages and its front. `--restart` then restarts
`omac watch` and `omac serve` (the cockpit's **Update & restart**);
`--rollback` goes back to the version before the last update, then restarts.

The clone follows `main`: `omac update` brings every merged commit.
`omac doctor` warns when it is on another branch (Install › Branch). Details in
[docs/INSTALL.md](INSTALL.md#updates).

### `omac uninstall [--yes]`

Removes OMAC from this machine. Asks before removing the clone and before
removing the state (`~/.local/state/omac`); `--yes` answers yes to each. Your
projects and their worktrees stay.

### `omac startup`, `omac login [on|off]`

`omac startup` launches `omac watch` and `omac serve` if they are not running, and says nothing
(what runs at login; to open the cockpit, [`omac start`](#open-the-cockpit)). With `omac login on` on Linux, it starts the systemd services. `omac login on|off` starts OMAC at login or not (a
LaunchAgent on a Mac, systemd user services on Linux); without an argument it
says whether it does.

### `omac config get|set|unset OMAC_KEY [VALUE] | list OMAC_KEY…`

Reads or changes `config.sh`, as Settings does.

```sh
omac config get OMAC_LANG
```

### `omac prefs`, `omac settings-app`

`omac prefs` prints everything Settings shows. `omac settings-app` opens
Settings in a window (*desktop*).

### `omac settings map [SEARCH]`

The map of Settings, built from the page's own catalog: for each setting found, its path « Settings › group ›
section › row » in the user's language, its one-line help, its `config.sh` key and the cockpit link that opens it,
scrolled to and lit. Without a search, the whole map. A project's settings link to their section of the project's page.
The companions read it through the MCP tool `settings_map`.

```sh
omac settings map voice
```

### `omac lang [--list]`

The language OMAC speaks (`OMAC_LANG`), or with `--list` the ones it has.

```sh
omac lang --list
```

### `omac github [status|login|login-show|login-cancel|switch ACCOUNT|identity|identity-set NAME EMAIL|targets|repos|issues ROOT|first-task ROOT FILE]`

The GitHub accounts `gh` is signed in with, the active one first; `login` signs
one in without a terminal (`gh auth login --web` in a hidden tmux session; a
second `login` while one waits keeps that one; the account active before stays
active), `login-show` prints its state
(`running` with the one-time `code` and the `url`, `done`, `failed` with why,
`cancelled`), `login-cancel` stops it; once signed in, git's access to github.com goes through `gh` when nothing answers
for it yet (`gh auth setup-git`). `switch` makes one active, `identity` says who signs the commits on this machine, or
proposes the account's name and its private address, `identity-set` keeps them in git's global configuration without
ever replacing what is set, `targets` lists the repos OMAC Core syncs
with the token of each, `repos` the repositories the active account reads, the last pushed first
(`owner/name`, description, last push), `issues` the open issues and PRs of the checkout ROOT as JSON, and `first-task`
Claude's choice among the issues written in FILE (the guided first start asks both).

```sh
omac github status
```

### `omac provider status|login|key|keys|env`

The agents' sign-in, API keys and environment.

### `omac pool connect AGENT NAME|connect-show|connect-code|connect-cancel|forget|share|manifest`

Use `omac pool connect claude NAME` or `omac pool connect codex NAME`. The cockpit
shows the sign-in link. For Codex, enter the displayed device code on the OpenAI
page. A successful sign-in adds `codex:~/.codex-NAME` to the pool. For the default
account run `codex login` and use `codex:`. Install a current `@openai/codex`
with `app-server`, `hooks/list` and session hook support on the cockpit host.
The account selector shows both providers. If the CLI is unavailable, select the provider for setup instructions and choose **Refresh** after fixing the server configuration.
OMAC stops startup if it cannot verify its hooks. If you set `OMAC_AGENTS` explicitly, include
`codex`. In a local or worker task, choose **Hand over to another agent** in the actions menu to hand
over the initial request and recent exchanges. Switching during a turn stops it.

For a worker, install the same OMAC revision and sign in to Codex on that machine.
Use `codex login` or `omac pool connect codex NAME`. A named account must be in
the worker's pool. Check `omac worker inventory` for `codexReady`. OpenAI credentials
stay on the worker. Automatic fallback for a new task requires an active Codex
entry in both pools and no explicit agent or model.

From the orchestrator MCP role, use `start` with `agent: "codex"` and optionally
`machine`, or `agent_switch` with `path` and `agent` on an existing task.
Set `interrupt: true` only to stop the current turn during the handoff.

For Claude accounts, `share [--dry-run]`
links the accounts' settings, `CLAUDE.md` and skills to `~/.claude-shared`.
`manifest` prints this machine's pool of Claude plugins and skills as JSON, the
one each worker aligns on ([docs/WORKERS.md](WORKERS.md) § 8).

### `omac agents [--update A]`

The agents' CLI versions, the latest one, and how each was installed;
`--update A` runs the command that updates agent A.

```sh
omac agents
```

### `omac modes [status|models|default [AGENT [MODE]]]`

How agents start on an issue: plan, plan + code, code, prompt. `status` and
`models` show the models of each mode; `default` the mode preselected per agent
in this project.

```sh
omac modes status
```

### `omac skill [--install|--uninstall]`

The omac skill in each agent that reads skills (Claude): its state, or link it
from OMAC / remove the link.

### `omac prompts [--write ID < text | --reset ID | --text ID]`

The prompts omac gives agents, and this machine's overrides (`prompts.local/`):
`--text` prints one, `--write` overrides it from stdin, `--reset` drops the
override.

## Open the cockpit

### `omac start [--no-open]`

Opens the cockpit: starts omac when it does not run, waits until it answers, then opens it in the browser. A fresh install
opens on the first steps, where Claude and GitHub are connected. Run again, it opens the cockpit again and restarts nothing.
On a machine without a screen, or over SSH, it gives what to open from your computer: the Tailscale address and its QR code
when `omac serve` is reached through Tailscale, else the whole `ssh -L` command, then the address. `--no-open` only says the
address (the end of `install.sh`). When omac does not start, it says why.

It does not start a task: that is done from the cockpit. `omac startup` is what the login runs, silently, and
`omac serve --start` starts the server alone, with its options.

```sh
omac start
```

### `omac serve [--start | --dev] [--tailscale] | --stop | --status | --url | --local`

The cockpit over HTTP, for the iPad and any browser. `--start` runs it in the
background, `--dev` as a worktree's preview (its own server and front, against the
installed omac's state), `--tailscale` on this
machine's Tailscale address; `--stop`, `--status`; `--url` prints this
machine's address with its token (keep it to yourself); `--local` opens it in
its own window. Security and relays: [docs/SERVER.md](SERVER.md).

```sh
omac serve --status
omac serve --url
```

### `omac serve --pair NAME | --qr NAME | --devices | --revoke NAME | --new-token`

One link per device: `--pair NAME` prints a new device's link, `--qr NAME` also
shows its QR code in a window (*desktop*), `--devices` lists them, `--revoke`
cuts one off, `--new-token` all of them at once.

```sh
omac serve --devices
```

### `omac serve --phone-status | --phone-address`

What *Your phone* in the first steps and in Settings › Accounts runs (#2096), `key<TAB>value` lines. `--phone-status`:
whether a phone can reach this omac (`state`: `ready` with its `url`, `absent`, `stopped`, `signed-out`, `consent`,
`address`) and the Tailscale `account` and `machine`. `--phone-address`: `tailscale serve` put in front of omac serve,
which stays on `127.0.0.1`, on the first free port of 443, 8443 and 10443; then the same lines, or `consent` with the
`page` to open, `denied` with the `command` an administrator runs, `failed` with the `reason`. An omac a phone can
already reach is left as it is. To take the address away: `tailscale serve --https=443 off`.

```sh
omac serve --phone-status
```

### `omac dashboard [--select CARD | --issues ROOT]`

Opens the cockpit (*desktop*): every task, PR and issue by stage.
`--select CARD` opens it on one card, `--issues ROOT` on a project's issues.

### `omac inbox`

Opens the cockpit on the agent that has waited on you longest (*desktop*); each
answer moves on to the next.

### `omac issue [path]`

The project's GitHub issues in the cockpit (*desktop*): start one, write a new
one.

### `omac keys [--list|--md]`, `omac keys --bindings`

Prints OMAC's keybindings (`--md` as [docs/KEYBINDINGS.md](KEYBINDINGS.md)).
`--bindings` prints the keys in force as key, command, description, for a
window manager to bind.

```sh
omac keys --list
```

### `omac notify --test | --phone-on | --phone-off | --apns-key KEY_ID TEAM_ID`

Notifications on the phone (ntfy) and a webhook: send a test, turn them on, off.
Without `OMAC_NOTIFY_NTFY` or `OMAC_NOTIFY_WEBHOOK`, `--test` says what to set.
`--apns-key` keeps the team's APNs key (the `.p8` on stdin, its lines flattened or not) that the Core sends the iOS
app's notifications with; Settings › Notifications › *APNs key* calls it.
`omac notify --phone EVENT TITLE MESSAGE [CARD]` sends to the phone, and `omac notify TITLE MESSAGE [CARD [EVENT]]` to
the OS, when the Core's rule lets EVENT disturb the user (`packages/base/core/disturb.ts`): by default only a card of
To do does (`point`, `proposal`, `later`); `OMAC_NOTIFY_CARDS_ONLY=0` brings back every event.

## Projects and their environment

### `omac project add PATH [LABEL]`

Declares a folder as a project, with or without a git repo.

### `omac project show [LABEL] | show --workspace ID | set LABEL KEY VALUE | unset LABEL KEY`

A project's settings, including the ones Settings › Projects does not show
([docs/PROJECTS.md](PROJECTS.md)); `--workspace ID` keeps the projects of one
workspace.

```sh
omac project show
```

### `omac workspace [list] | add NAME | set ID KEY VALUE | remove ID`

The workspaces ([docs/WORKSPACES.md](WORKSPACES.md)): each one's id, name and
phone, then the defaults its projects take when they set none of their own.
`set` changes `name`, `color` (0 to 14), `phone` (`on`|`off`) or a default
(`PROJECT_CLAUDE_CONFIG_DIR`, `PROJECT_AGENT_POOL`, `PROJECT_GH_USER`,
`PROJECT_WORKER`; an empty value unsets it). `remove` puts its projects back in
Travail. A project joins one with `omac project set LABEL PROJECT_WORKSPACE ID`.

```sh
omac workspace add Perso
omac workspace set perso PROJECT_CLAUDE_CONFIG_DIR ~/.claude-perso
omac project set blog PROJECT_WORKSPACE perso
```

### `omac project move OLD NEW [--repo ROLE]`

Moves a project (or one repo of it, `--repo`) and everything omac keeps of it:
tasks, worktrees, PRs. `omac project move NEW OLD` moves it back.

### `omac project resource list LABEL | add LABEL KIND REF [NAME [REPO]] | remove LABEL ID`

A project's resources (`repo`, `asana`, `client`, `files`, `url`, `gmail`: a Gmail
label, `slack`: a channel id), shown in Settings › Projects and told to its agents;
its companion adds them with its `project_resource` tool.

### `omac project connectors ROOT [--check NAME…] | --dir [DIR]`

The claude.ai connectors of the Claude account of the project at ROOT (or of the Claude folder DIR), as JSON: those it
has (`known`) and those waiting for a sign-in (`auth`), with the skills installed there (`skills`: the account's, its
plugins' as `plugin:skill`, and those of ROOT's `.claude/skills`). `--check NAME` asks Claude now (about ten seconds) and prints
`connected` or `absent`; it fails when Claude did not say. It also reads the kept list again, so that the agents get a
connector just added. With several names it asks once and prints one line each: the name, `connected`, `absent` or
`unknown`, then the name Claude gives it (Jira's connector is Atlassian's).

```sh
omac project connectors ~/Projets/mes-clients --check Gmail
omac project connectors ~/Projets/mes-clients --check Linear Atlassian Notion
```

### `omac project repo add PROJECT OWNER/REPO|URL [ROLE] | create PROJECT OWNER/NAME [ROLE] [private|public]`

Gives a project a code repo, in its folder's `dev/ROLE` (the repo's name by
default): `add` clones it from GitHub (`owner/repo`, an https or ssh URL, with
gh's account) or another git host; `create` creates it on GitHub first,
private by default with a README, then clones it. PROJECT is a label or a
folder; a folder only found is declared on the way. The repo becomes the
project's repo resource: its issues show in the Backlog and Start. Refused
when `dev/ROLE` is already there, or when the account cannot read the repo.

```sh
omac project repo add initech acme/hub
omac project repo create initech acme/initech-api api
```

### `omac project export [PATH]`, `omac project import FILE [PATH]`

A project's config as a file, to give a colleague: `export` prints its settings
and its base branch as JSON (your Claude folder and paired machine stay on
this installation); `import` applies such a file to the project at PATH (the
current folder by default), declaring it if it was only found. Nothing is
written in the repository but its `git config omac.base`.

### `omac env show [--tsv] [PATH]`, `omac env detect [--json] [PATH]`, `omac env run [PATH]`, `omac env reset-db [PATH]`

A project's environment ([docs/ENVIRONMENTS.md](ENVIRONMENTS.md)). `show`: where
it comes from on its first line (`# Source: …`; with `--tsv`, `source<TAB>omac|repo|settings`),
then the environment omac keeps for it, else its `.omac.yml` validated, else what its settings run today. `detect`: the
`.omac.yml` omac proposes from the project as it is, with what it could not
tell. `run`: every process of the `.omac.yml`, each on its own port (what the
dev window runs). `reset-db`: the worktree's databases copied again from the
main checkout's.

```sh
omac env show .
omac env detect .
```

### `omac check [--fix] [--wait S]`

Is this checkout's environment up as omac runs it (dependencies, front,
services, back)? Prints the URLs to test on; `--fix` restarts what is down.

### `omac deps [PATH] [--background]`

Installs a worktree's dependencies for its lockfile, once (omac does it when it
creates the worktree).

### `omac logs [PATH] [LINES]`

The last lines of a checkout's front, its dev server.

### `omac running --idle`, `omac running --free PATH | --remove PATH [--yes]`

`--idle` lists the worktrees untouched for 14 days with no PR, their size on
disk and what frees it. `--free` deletes a worktree's dependency and build
folders (keeps it); `--remove` removes it, never with uncommitted or unpushed
work. Both ask first.

```sh
omac running --idle
```

### `omac sessions [attach S]`

The agents' tmux sessions; `attach S` opens one.

```sh
omac sessions
```

### `omac shell logs [PATH]`

The commands run directly from the chat, their output and exit codes.

## Start and steer tasks

Tasks usually start from the cockpit; these do the same from a terminal.

### `omac free ROOT "prompt" [--agent A] [--env E]`

A free session: an agent on the prompt alone, in a worktree detached on the
base, with no delivery nor loop ([docs/FREE-SESSION.md](FREE-SESSION.md)).

### `omac batch ROOT N1 N2 … [--after N:M] [--machine NAME]`

A batch of issues in one worktree: one fresh session and one commit per issue,
one PR ([docs/BATCH.md](BATCH.md)). `--after N:M` makes issue N wait for M.

### `omac batch item ROOT PRIMARY N skip|retry|answer [VALUE]`

Skips, retries or answers item N of the batch of PRIMARY, without its agent's
session.

### `omac batch review PATH on|off`

Whether the loop reviews, QAs and merges a batch's PR (read when the PR opens).

### `omac ship path [draft]`

Pushes a worktree and opens its PR (`draft` for a draft PR).

### `omac loop [start … | status | stop | clear | approve PATH | feedback PATH TEXT | hold PATH REASON | takeover PATH | autopilot N | interventions [--days N] | retry N | requeue N]`

Issues run on their own from start to merge, driven by OMAC Core. `start [N…]`
queues issues (`--next`: the Next column; `--parallel K`, `--merge`,
`--autopilot`, `--profile`, `--review`, `--qa`); `status`, `stop`, `clear`;
the other verbs act on one task of the loop.

```sh
omac loop status
```

### `omac restore`

Brings back the tasks in flight before a reboot (agents resumed, fronts).
`omac watch` does it at start unless `OMAC_RESTORE=0`.

### `omac hotfix --check [PATH]`

Is the main checkout safe for a direct commit (on its branch, clean tree, no git
operation going on)?

### `omac shot URL [--wide] [--phone] [--out DIR] [--seconds N]`

The wide and phone captures of a page, by a Chrome used once and stopped with
its helpers.

## Server and machines

### `omac watch [--status|--stop|--once]`

Keeps the restart on new code and the tasks restored; says when OMAC Core
stops. Runs at login; `--status`, `--stop`, `--once` (reads the agents and
the PRs once).

```sh
omac watch --status
```

### `omac worker [run] | pair NAME | setup URL TOKEN | join URL TOKEN | install [on|off] | restart | inventory | pool [--status] | with-token COMMAND… | load | stats PATH [SESSION] | front PATH | env-files ROOT | test-account ROOT | sweep`

A machine of the tailnet that runs tasks for the VPS's Core
([docs/WORKERS.md](WORKERS.md)). On the VPS, `pair NAME` prints the command
for the new machine; on the machine, `setup URL TOKEN` joins and starts the
daemon (`join` only joins, `install` the service, `restart` it, `run` the
daemon in the foreground). `inventory` says what the machine has; `pool` aligns
its Claude plugins and skills on the Core's (also done by `setup` and each
`omac update`), `pool --status` says how the last alignment went; `sweep`
removes the test accounts of worktrees that are gone (the daemon runs it every
5 minutes); `env-files` and `test-account`, on the VPS, read what a worker's task
gets of its project; the other verbs are what the VPS asks a worker.

```sh
omac worker inventory
```

### `omac computer-use [status|stop]`

On a Mac with computer use on, a worker or the one omac is installed on (Settings › Agents › Computer use, [docs/WORKERS.md](WORKERS.md) § 10):
`stop` suspends every agent's access to the Mac's applications at once until Resume in the cockpit: the driver's
authorizations revoked, the Stop written on the Mac, its service unloaded and disabled, so that neither a crash nor a
restart of the Mac lifts it; `status` prints the driver, its permissions and its service as JSON.

```sh
omac computer-use stop
```

### `omac health --history [--json]`

The machine's consumption by number of agents (p95 and max over 7, 30 and 90
days) and the server size it suggests.

```sh
omac health --history
```

### `omac usage [--refresh|--audit [--days N] [--until YYYY-MM-DD] [--project NAME] [--json]]`

Each AI subscription's limits and tokens, as JSON; `--audit` says where
Claude's tokens of the week went, by project and role.

```sh
omac usage
```

### `omac budget show|estimate|wait|allow|history N [--project PATH]`

Waits for enough quota before task N starts: its estimate, the accounts'
windows, why it waits; `allow` lets it start anyway.

### `omac journal [--since EPOCH] [--project NAME] [--source S] [--origin O] [--trace KEY] [--json]`

What the Supervisor and omac did without you, newest first.

```sh
omac journal --since "$(( $(date +%s) - 3600 ))"
```

### `omac anomalies [--all]`, `omac anomalies link KIND KEY N|OWNER/REPO#N | ignore KIND KEY [--days D]`

What omac found wrong by itself (open ones, or all with `--all`). `link` notes
the issue that tracks an anomaly, `ignore` mutes it (7 days by default).

### `omac supervise [status|log|take|release|act|suggest [--apply]|rules|allow-like]`

The Supervisor (`OMAC_SUPERVISOR=on`): answers agents' permission requests by
rules ([docs/SUPERVISOR.md](SUPERVISOR.md)). `status`, `log` and `rules` are
for you; the other verbs are the contract the orchestrator reads and calls.

## For agents and OMAC Core

You do not type these: an agent, a hook, the cockpit or OMAC Core runs them.
One line each; `omac help` and the command's own usage give the syntax in full.

| Command | Who calls it, for what |
| --- | --- |
| `omac report [--status S] [--summary T] [--question T --option T…] …` | An agent when it stops: blocked on a question, a secret to ask for, where the work stands (`omac report --help`); `--browser`, with a question, asks the user to take over its browser (a code they receive); `--demo [NAME:]ID[,ID…]` shows the real component live in the chat; an address of this machine or the tailnet in `--summary` becomes the task's Front (else is marked not published by omac), and a project with no front declared gets « environment not declared: `omac env detect` » instead |
| `omac inbox post --title T` | An agent: a message for your inbox that blocks nothing (`--body-file`, `--file`, `--important`) |
| `omac lessons list [ROOT]` | The project's lessons, proposed by `omac report --lesson` and accepted in the cockpit |
| `omac files list \| get NAME` | An agent on a worker: a file of its project's `files/` folder, asked from the VPS |
| `omac metier draft ROOT IDEA_FILE` | The cockpit: a metier drafted by an agent from a few words, as JSON for the editor |
| `omac metier keep` | omac serve: once, the connectors and skills omac's metiers named before #2126 kept for an installation that has them ([FREE-SESSION.md](FREE-SESSION.md)) |
| `omac mcp --role ROLE [--task PATH] \| --config ROLE [--task PATH]` | The MCP server of an agent that steers omac (orchestrator, review, read, task, triage, specialist, routine), and its `--mcp-config` |
| `omac orchestrator [--status\|--ensure\|--fresh [PATH]\|--notes [SECTION [TEXT]]]` | Each active project's orchestrator agent (`OMAC_ORCHESTRATOR`): its state, a fresh conversation, its notebook |
| `omac transcript PATH \| --find PATH \| --read FILE KIND [ROOT]` | The cockpit: the conversation of a worktree's agent, as JSON |
| `omac routine run ID RUN` | OMAC Core: one routine, a read-only `claude -p` whose result goes to the inbox |
| `omac routine act ROOT CONNECTOR TOOLS PROMPT` | OMAC Core: a To do card accepted, done on one claude.ai connector |
| `omac routine read ROOT` | OMAC Core: Gmail and Google Calendar read through the project's Claude account, with three reading tools and no other; the calls as JSON on stdin, what the agent streams on stdout |
| `omac qa run PATH` | The loop: the QA agent on a task's worktree, ending with its verdict |
| `omac qa browser PATH` | The QA agent's headless browser (`--mcp-config` JSON) on the task's front |
| `omac qa verdict PATH JSON` | The QA agent: its verdict, validated and routed by the Core |
| `omac tick agents [PID]\|observe\|observed\|loop\|quotas\|updates\|maintenance\|health\|ports\|net [slow\|relay]` | OMAC Core's scheduler: one worker of the cockpit's pass |
| `omac state [--refresh\|--dir\|tasks\|backlog\|reviews\|done\|looks]` | The cockpit's state, as OMAC Core's scheduler writes it (`--dir` prints the state folder; `looks`: each task's look as every view reads it, whether it waits on you and on what, its lane, face, at rest, asleep, starting) |
| `omac prim NAME ARGS… \| --list` | OMAC Core: a system primitive, one JSON line ([docs/PRIMITIVES.md](PRIMITIVES.md)) |
| `omac reserve list \| take HOLDER VERB RESOURCE… \| release HOLDER` | The cockpit, the CLI and the loop: one owner at a time for a task, its PR and its worktree |
| `omac agent-hook EVENT` | The agents' hooks: their status for the cockpit |
| `omac goto <value>` | A notification click: jump to an agent or a PR |
| `omac project --browse PATH \| connectors ROOT \| connectors --dir [DIR]` | The board: open a checkout's front; the claude.ai connectors as JSON of a project's Claude account (the one its settings or its workspace declare), or of the Claude folder DIR (empty: the default account), a workspace's in Settings › Metiers |

## Environment variables

Most settings live in `config.sh` (Settings writes it, `omac config` too); every
one is described in [config.sh.example](../config.sh.example). The ones you are
most likely to want:

| Variable | What it does |
| --- | --- |
| `OMAC_DIR` | Where `install.sh` clones OMAC (`~/.local/share/omac`); read from the environment only |
| `OMAC_BRANCH` | The branch `install.sh` clones, `main` by default; environment only |
| `OMAC_HOME` | The configuration OMAC runs from, `~/.config/omac` (a link to the clone) |
| `OMAC_LANG` | `auto`, `en` or `fr` |
| `OMAC_PROJECTS_DIR`, `OMAC_DEV_DIR` | Where project folders and code repos are looked for |
| `OMAC_SERVE_HOST`, `OMAC_SERVE_PORT` | The address and port `omac serve` listens on (`127.0.0.1:7685`) |
| `OMAC_SERVE_PUBLIC_URL` | The https address of a relay in front of `omac serve` (`tailscale serve`), announced by `--url`, the QR code and notifications |
| `OMAC_SERVE_TAILSCALE_USERS` | Tailscale logins allowed besides the token, behind `tailscale serve` |
| `OMAC_MAX_AGENTS` | How many agents run at once on this server |
| `OMAC_SUPERVISOR` | `on`: the Supervisor answers permission requests by rules |
| `OMAC_WORKERS` | `on`: tasks may run on workers of the tailnet |
| `OMAC_NOTIFY_NTFY`, `OMAC_NOTIFY_WEBHOOK` | Where notifications go |
| `OMAC_UPDATE_CHECK` | How often, in minutes, `omac watch` looks for new OMAC commits (0: never) |
| `OMAC_RESTORE` | `0`: do not bring tasks back after a reboot |
