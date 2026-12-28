# omac

**Your companions organize. Your agents work. You decide.**

[Lire en français](README.fr.md)

omac moves your work forward with Claude, from a page in your browser. You hand
it code to write, mail to sort, projects to follow. Agents, which are Claude
sessions working on their own, each do their task, several at the same time.
You keep the decisions: they ask you their questions and show you the result,
and nothing is merged or sent without your agreement, except what you choose to
leave to them.

<p align="center">
  <img src="docs/images/desktop-agents.png" alt="omac on a computer: every agent of every project, by what it asks of you" width="100%">
</p>

## Install

You need a **Mac** (macOS 15 or later) or a **Linux** computer with `curl`, and
a **Claude account**. Open a terminal and paste:

```sh
curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
```

1. The installer shows what it will add and asks one question. Everything
   missing is installed for you, Claude Code included. On a Mac without
   Homebrew, the tool that installs the others, it offers that too: your Mac's
   password is then asked, and it takes several more minutes.
2. It ends on an address: that is your omac, open it in your browser.
3. The first steps connect Claude and ask what you want to hand over. If it is
   code, you choose your GitHub repositories and hand a first task to an agent
   right away.

Later, `omac start` opens it again. Installing and updating need no GitHub
account. The options, updating and uninstalling: [docs/INSTALL.md](docs/INSTALL.md).

## What you can do

### Hand over a task

A task starts from a GitHub issue, the note that describes what to change, or
from what you write. An agent takes it and proposes the result in a pull
request (PR), which you review before you merge it. Start as many as you want,
across all your projects.

### Decide and answer

omac sorts everything by what it asks of you: *Waiting on you*, *At work*,
*Finished*. Each agent has its conversation: you answer it, see what it
changed, comment on a line, hand the task to another one. A plan, a question or
a permission is decided with buttons.

### Have a companion for each project

The companion is the agent that helps you run a project: it knows its tasks and
relays their decisions to you. With a metier, a role you give it, it does more.
A project manager reads the Asana tasks, the mail and the calendar at set
times, and prepares what to write, for you to accept or not.

### Read what happened

*To read* holds what is told and asks nothing: reports, summaries, alerts and
the agents' messages. What waits on a gesture is in *To do*, what is over in
the Agents' *History*. Pages, documents, tables and images an agent wants you
to see are artifacts: they show beside its conversation, and each version is
kept.

### Keep it on your phone

<p align="center">
  <img src="docs/images/phone-chat.png" alt="On a phone: the conversation with an agent that asks a question" width="45%">
  <img src="docs/images/phone-settings-notifications.png" alt="On a phone: what rings it, through ntfy, a webhook or Web Push" width="45%">
</p>

omac installs as an app on an iPhone or iPad home screen, over Tailscale, a
private network between your devices. Each device has its own link, which you
can revoke. It rings when an agent waits on you or a PR is ready, through Web
Push, ntfy or a webhook.

## Go faster, go bigger

### Several tasks that do not get in each other's way

Each task has its worktree: a working copy of the project, apart, on its own
git branch. The project's front and back end run there for it alone, and one
click brings everything back.

### One after the other: loops, batches and autopilot

- A **loop** takes issues one by one and brings each from the code to the
  merge, with a review and a QA, which tries the result in a browser.
- A **batch** handles several issues together and opens one PR.
- The **autopilot** ships and merges a task by itself, if you turn it on, and
  stops on anything risky.

### A server and workers

omac also runs on a Linux server without a screen or a shared VPS, reached from
anywhere over Tailscale. Other machines (a Mac, a mini-PC) can join it as
workers: they run the tasks the server gives them. A task with no machine of
its own goes where there is room. [docs/SERVER.md](docs/SERVER.md)

### Keep an eye on it

The usage of each agent's subscription is shown live, and another of your
accounts takes over when one runs out. omac flags a stuck or misbehaving agent,
the Journal says what was done without you, and `omac doctor` checks the whole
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

## Where it comes from

omac is a personal tool first, built for my own work and shared because it can
serve others. It is built with omac: its agents write its code, from issues to
merged PRs, which is why most commits are co-authored by Claude. Issues, ideas
and pull requests are welcome ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Licence

Copyright (C) 2026 matalbodev. GNU AGPL-3.0 licence, that version only
([LICENSE](LICENSE)): whoever offers a modified omac over a network gives its
users the modified source. The fonts bundled with the cockpit
(`packages/cockpit/serve/web/fonts/`) keep their own licences, beside them: the SIL Open Font
License, and Apache 2.0 for the Material Design icons of `omac-icons.woff2`.
