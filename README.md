# OMAC

**Orchestrated Multi-Agent Coding**: a cockpit in the browser to drive several
coding agents in parallel.

[Lire en français](README.fr.md)

OMAC started as a personal tool, built for my own daily work and shared in case
it helps other developers too. Contributions are welcome: issues, ideas and
pull requests ([CONTRIBUTING.md](CONTRIBUTING.md)).

OMAC is built with OMAC: its own agents write its code, from issues to merged
PRs, which is why most commits are co-authored by Claude.

<p align="center">
  <img src="docs/images/desktop-agents.png" alt="The cockpit on a desktop: every agent of every project, by what it asks of you" width="100%">
</p>

## Install

You need **macOS 15** with **Homebrew**, or **Linux** with `curl`; the
installer brings the rest (Claude Code too). In a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
```

It asks one question, installs, and ends on the address of your cockpit, whose
first steps connect Claude and GitHub and add a project. Later, `omac start`
opens it again. No GitHub account is needed to install or update OMAC itself.
The installer's options, updating and uninstalling: [docs/INSTALL.md](docs/INSTALL.md);
a server, the phone and Tailscale: [docs/SERVER.md](docs/SERVER.md).

## What OMAC does

### Tasks in parallel

A task is a GitHub issue, its own git worktree and its own agent, with the
project's front and back end running for it. Start as many as you want, across
all your projects; each one brings back its whole context in one click.

### Loops, batches and autopilot

A loop takes issues one after the other through code, review, QA, PR and merge;
a batch takes several issues in a single worktree and opens one PR. The
autopilot ships and merges a task by itself, and stops on anything risky.

### The cockpit

`omac serve` shows the tasks, PRs and issues of every project by what they ask
of you: *Waiting on you*, *At work*, *Finished*, and the backlog as a kanban.
It says how far each loop is, and each project
has its colour and its companion, an agent that helps you run it.

### Chat with the agents and the companion

Each agent has its chat, over its own transcript: you answer it, see its
diff, comment on a line and hand the task to another agent. A plan, a question
or a permission is decided with buttons, and the companion relays the
decisions of its project's tasks.

### To read, the History and artifacts

*To read* holds what is told and asks nothing: the routines' reports, the loop
summaries, the alerts and the agents' messages; what waits on a
gesture is in *To do*, what is over in the Agents' *History*. Pages, documents, tables and images
an agent wants you to see are versioned artifacts, shown beside its chat. Given a metier, a project's
companion becomes its bot: a project manager that reads the Asana tasks, mails
and calendar on its routines and proposes what to write, for you to accept.

### On the phone

<p align="center">
  <img src="docs/images/phone-chat.png" alt="On a phone: the chat with an agent that asks a question" width="45%">
  <img src="docs/images/phone-settings-notifications.png" alt="On a phone: what rings it, through ntfy, a webhook or Web Push" width="45%">
</p>

The cockpit installs on an iPhone or iPad home screen as an app, over your
Tailscale network, each device with its own revocable link. It rings when an
agent waits on you or a PR is ready, through Web Push, ntfy or a webhook.

### A server and workers

OMAC runs on a headless Linux server or a shared VPS, reached from anywhere on
the tailnet. Other machines (a Mac, a mini-PC) can join it as workers that run
the tasks the server decides; a task with no machine of its own goes where
there is room.

### Keeping watch

The usage of each agent's subscription is shown live, with a pool of accounts
that takes over when one runs out. Anomalies flag a stuck or misbehaving agent,
the Journal says what omac did without you, and `omac doctor` checks the whole
machine.

## Going further

- [docs/GUIDE.md](docs/GUIDE.md): the cockpit in detail: tasks, chat, backlog, settings and projects, the iPad, notifications, keys
- [docs/INSTALL.md](docs/INSTALL.md): the installer's options, updating, troubleshooting
- [docs/SERVER.md](docs/SERVER.md): security of `omac serve`, Linux, a headless server or shared VPS, workers, restarts
- [docs/PROJECTS.md](docs/PROJECTS.md): what runs behind a project or a worktree (in French)
- [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md): a project's environment, `.omac.yml` (in French)
- [docs/WORKERS.md](docs/WORKERS.md): machines that run tasks for the server (in French)
- [docs/WORKSPACES.md](docs/WORKSPACES.md): workspaces, a Perso beside Travail with its own Claude account, projects and machine (in French)
- [docs/CLI.md](docs/CLI.md): the `omac` commands by use, yours first, and the environment variables
- [docs/KEYBINDINGS.md](docs/KEYBINDINGS.md): the keys
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (who owns what, the main flows), [docs/COCKPIT.md](docs/COCKPIT.md), [docs/TESTING.md](docs/TESTING.md): the design docs (in French)
- [CONTRIBUTING.md](CONTRIBUTING.md): how to work in the code; [AGENTS.md](AGENTS.md) (in French) for coding agents
- [SECURITY.md](SECURITY.md): what `omac serve` exposes, and how to report a vulnerability

## Licence

Copyright (C) 2026 matalbodev. GNU AGPL-3.0 licence, that version only
([LICENSE](LICENSE)): whoever offers a modified omac over a network gives its
users the modified source. The fonts bundled with the cockpit
(`packages/cockpit/serve/web/fonts/`) keep their own licences, beside them: the SIL Open Font
License, and Apache 2.0 for the Material Design icons of `omac-icons.woff2`.
