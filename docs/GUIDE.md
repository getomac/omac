# Using OMAC

[Back to the README](../README.md) · [Lire en français](GUIDE.fr.md)

The detailed guide to the cockpit, its views and its settings. Installing: [INSTALL.md](INSTALL.md); a server, Linux, security and workers: [SERVER.md](SERVER.md).

## Overview

Each agent works on its own task, in its own worktree. The cockpit, served by
`omac serve` in the browser, shows the tasks, PRs and issues of all your
projects by what they ask of you, and lets you decide and act from a single
window. One command per step of the loop brings back a task's whole context:
the worktree, the front on the chosen env, the project's back end, the agent
and the browser.

| Command | Step |
| --- | --- |
| `omac dashboard` | Open the cockpit: every task, PR and issue of every project, by what it asks of you |
| `omac inbox` | The next thing that waits on you, opened in Agents or To do |
| `omac issue` | The active project's GitHub issues in the cockpit's side panel: start one (linked branch, worktree, front, agent in plan mode on the issue) or write a new one |

A window manager can bind them to keys (`omac keys --bindings`,
[Beside a window manager](#beside-a-window-manager)).

The agents run in tmux, in the background, one per checkout; `gh` handles the
GitHub side. You talk to them from the cockpit (**h**, a chat over their own
transcript); tmux runs them, and their session stays there for what only a
terminal does. What runs behind a project or a worktree (tmux session, ports,
Docker services) is detailed in [docs/PROJECTS.md](PROJECTS.md) (in French).

## The cockpit

`omac dashboard` opens the cockpit, `omac serve`'s page, the same in the
browser and on the iPad (below): it starts `omac serve` if it is not running,
and brings an already open cockpit window to the front rather than opening
another. `omac inbox` opens it on what waits on you, `omac issue` on the backlog. The
design choices are in [docs/COCKPIT.md](COCKPIT.md) (in French).

### Tasks

A task is a worktree of any project. *Agents* files them by what they ask of
you: *Waiting on you* (an agent stopped on a question, then a ship or a merge to
decide), *At work* (agents, CI, a review by others), *Finished* (merged in the
last 24 hours, omac cleans them up, then those
it kept). Its panel also
filters them by machine and by project, and leads, only when there are some, to
those *Set aside* (*Resume* puts them back at work) and to the *Loops* (how far each
is, its steps), then to the *History*. On a phone these are at the foot of the
list. The task picked opens beside it, its page takes the whole screen; each
project's companion is on its project's home. The cockpit only reads what
OMAC Core writes (`omac state` prints it), so it updates as soon as an
agent changes state; it flags a frozen state (*stale*), and OMAC
restarts `omac watch`.

What waits on you is what waits on you alone: an agent that asks you a
question, a task with nothing left running for it (its agent stopped, its CI
finished), ready to merge or not, and a companion that stopped on an
answer you have not seen. Looking at a task takes it out at once, on every
screen; a question stays until you answer it.

*To do* is the feed of what waits on a gesture from you, and nothing else: an agent's question, permission or plan
(*Allow* / *Deny*, *Approve the plan*, or *Send back with the correction* the companion drafted), what an agent proposes to write outside omac (a mail to *Send*, Asana changes
to *Apply*, a Slack reply to *Publish*, each editable in place), an action to do by hand (*Done* / *I won't do it*), a
routine to *Create*, a meeting to prepare (*Work on it* opens the companion), an issue to *Start*, a PR your review is asked on. The most important
and urgent come first; filters keep Agents, Proposals, Calendar or Routines. Each card also has *Later* (in an hour,
tonight 6 pm, tomorrow 9 am, Monday 9 am, in a week or a date you pick: it leaves the feed and comes back then, with a
notification), *Dismiss*, and a thumbs up or down that teaches the triage. Its count is the only badge; the Dashboard links to it.

*To read* is the journal, read like a mail client: what the routines, the loops and the agents tell you,
nothing to decide, the list on the left (the unread in bold) and the message on the right (on a phone, full screen with
*← To read*), a search, an *Unread* filter, *Archive*, *Archive all* and *Reply to the companion*. A report that proposed
cards says « → This report created N cards in To do ». Its count is a quiet one, never a red badge. What is over lives in
the Agents' *History*, under *Finished*: one list filtered by tabs (finished tasks, cards handled before
today, what moved, the archived messages), with when, what, type and issue; the row picked opens beside it. The old addresses
of the Inbox, the Board and the Canvas open the right place. What an agent proposes to write outside omac (a ticket, a mail, an appointment, a call to the cockpit) is in *To do*: nothing runs until you *Accept* it, as is or after *Edit*; *Refuse* runs nothing, what an agent proposed in one turn is accepted at once, and the agent is told the result, a failure with its reason. The same card shows in the agent's chat. The History's *What moved* lists the main events of the tasks, latest first (a PR opened, a PR in conflict, a CI really red, a task stopped without delivering nor asking); a click opens the task. The project's companion is told the same events, so it never watches the PRs itself. When the incoming triage polls your mail, calendar and Asana, To read's *Triage* section has *To know*, what it kept for information, and *Ignored*, what it set aside, for the last seven days: each with its one-sentence summary, its last author, whether you were in To or Cc, who sorted it and a link to the source (never the message itself); the state of each source, an error included, heads the folder. One click corrects it: *Needed a decision* sends it to the next preparation, which makes it a proposal. A proposal the triage prepared names its source and links to it. *Settings › Credentials* holds the accounts omac reads itself for its routines: Google (Gmail and Calendar, by signing in), Slack and Asana (a token; the Slack token needs the `search:read` scope for the triage to get your mentions in channels and the replies of your threads, else the routine's Slack card says so); each line says whether it works, its last use and the service's exact error, with Test, Reconnect and Delete; secrets are encrypted on the server and never shown again. *Settings › Routines* launches an agent on a cron cadence (a morning digest, a weekly audit) that leaves its result there; a project's companion can also create one, or change it, when you ask it. A routine can also be a chain of three cards, read left to right: its sources (Gmail, Calendar, Asana, Slack, a webhook) → an agent (Haiku, Sonnet or Opus, a prompt, no tools by default) → an output of omac (To do and decisions, the inbox, or proposals). The sources are read without any model, and the agent only starts when something is new: a pass with nothing new costs no token. Each card shows its last pass (green, red with the error of the card at fault, or not reached) and opens its settings in a side panel; *Test the chain* runs it and shows what each card received and gave. A new routine starts from a model: *Triage*, *Slack watch*, an empty chain or an agent alone. The incoming triage runs as such a chain. A task's
agent (`omac inbox post --title … [--body-file …] [--important]`), a project's
companion (its `inbox_post` tool) or a routine leaves a finding or a result
there. What the companion or a task's agent wants you to look at beside its chat (a page, a document, a CSV table, an image) is an
*artifact* (their `artifact` tool, or a task's `omac report --view` pages and `--file` files): everything shows in the
*Artifacts* tab of the task's context, the companion's included, rendered in the tab whatever its format, with its
versions and a download; the same name again is a new version, the previous one kept. A card in the chat opens the
tab on the version it wrote, and ⤢, after the context's last tab, widens any tab over the whole task, the chat hidden, until Escape. Rows are flat, the unread ones with a blue dot and a bolder title, all
counted together in the navigation, every project included; wide, an item opened
reads beside the list, on a phone in its place with a way back. A message has its Markdown, its files and a link to its
task, and can be marked read, archived, answered (the answer goes to its
author like a message in the task's chat) or turned into a task you review
before it is created.
A project's agents also *propose lessons* there (`omac report --lesson "…"`, or the review after it sent work back): one
sentence each, never active until you accept, edit or refuse it. The accepted ones (*Project › Lessons*) are added to the
brief of every agent, the review and the QA of that project, within 8000 bytes, and never to another project.
Past that, the lessons accepted last come first; the others stay active, marked *Not given to the agents*. Near the limit, the
project's companion proposes on one card which to archive or merge, and you untick what you keep.
The *lessons-review* routine template proposes merging, archiving or moving the stable ones into `AGENTS.md`. An `--important` message also sends a phone
notification. Nothing in it ever lands in *Needs you*; a question is always
`omac report --status blocked`.

*Notify me* (the bell in the head of a task, or at the right of its panel's tabs; you tick one or several events, or a date) asks OMAC to tell you itself when something comes: its plan is
ready, it asks a question, its PR opens, is ready to merge or conflicts, it is done, blocked or failed; in the cockpit,
on the phone or on Slack, once. The bell stays lit while a watch is on; *Settings › Watches* lists them all, the
companion's too (it sets its own with its `watch` tool, to be woken with its instruction).

*My tasks*, in the left bar, brings together what you have to do in every project, and your Asana tasks once your account is
connected (*Settings › Accounts*). Write a task there and pick its project, hand one over, or tick it: an Asana task is then
closed in Asana too, and *Undo* opens it again. When an agent finished one, OMAC asks you whether to close it there.

Each project has a *Checklist*: what you have to do, a line each. Write « Call Paul on Friday » and OMAC
reminds you that day at 9:00, on a card of *To do*; or tell the companion, which writes the line in its answer, with
*Undo*. *Hand over* gives a line to the companion, which does it in the chat, or to an agent, which works apart and hands
in a document; *I'll do it* only marks it in progress. The line says who has it and what they do, asks you with *Answer*,
and goes to *Done* by itself once the work is really finished, its document at hand. An agent that stops or cannot do it
gives the line back, with the reason; *Take it back* stops it. In a project with a repository, its page appears with the first line; work on the code stays in the
backlog.

On a Mac, OMAC's notifications (`omac watch`, the commands) go through
`terminal-notifier`, and a click only brings the already open cockpit window
to the front, on the card. Without `terminal-notifier`,
macOS receives none (AppleScript's would open Script Editor on click):
`omac doctor` says so. If the cockpit and its jobs are enough for you,
Settings › You › Notifications › *On this computer* turns them all off
(`OMAC_OS_NOTIFICATIONS=0`), at once.

The phone rings separately, even on a VPS without a desktop: an agent that
waits on you or has finished, a job that ends or fails, a PR of yours with red
CI or ready to merge. On the iPhone (iOS 16.4+), the home-screen cockpit rings
itself through Web Push: Settings › You › Notifications › *In the
cockpit*, a tap on **Notifications** asks for permission once, then a tap on
the notification opens the card in the cockpit, with no other app. Its icon
carries a red number: what waits on you, one more per notification while the
app is closed, set right again when you open it. Otherwise
(the iPad, on Safari 15), *Notifications on the phone* draws a secret topic on
ntfy.sh and shows its QR code; subscribed in the ntfy app, a tap opens the
card in the cockpit. `OMAC_NOTIFY_WEBHOOK` sends the same as JSON (n8n…),
`omac notify --test` tries one. The *On the phone* boxes
(`OMAC_NOTIFY_EVENTS`) keep the events you want, for example only an agent
that has finished; *Only when I need to step in* (`OMAC_NOTIFY_HUMAN`) keeps
an agent or the loop waiting on you, a PR to merge, a failed cockpit job and a
setup to review, and hides the boxes. *Live activity of the agents*
(`OMAC_NOTIFY_LIVE`, Web Push only) keeps one notification per agent at work,
replaced quietly every two minutes with what it does and for how long, then by
its finished or waiting one, which rings. It is not an iOS Live Activity (a
web app cannot make one): on the iPhone it is an ordinary notification that
updates. What leaves the machine and how to host ntfy:
[docs/COCKPIT.md](COCKPIT.md#les-notifications-sur-le-téléphone) (in French).

Under a card's title, what its agent does: its report (`omac report`),
otherwise the first line of what it said since your last message. The
selected card adds *Open chat* and the tool it runs; when it waits on you, a
menu's choices become buttons. The agent's raw screen is never shown.

| Key | Action |
| --- | --- |
| **↑↓** / **←→** | Move / switch view |
| **⏎** | Open the card: its chat, the PR or the issue |
| **space** | Open or close the card |
| **o** | Open the PR |
| **d** | Show or hide the task's diff |
| **1–9** | Pick an option of the menu the agent shows |
| **f** | Answer in a field, or send the agent more work. In review, the text goes with the failing CI log, the comments or the conflict: an empty **f** is enough to say "fix it". A stopped agent is restarted first |
| **h** | The chat with the agent (below) |
| **x** | Interrupt the agent (esc) |
| **s** / **⇧S** | Ship |
| **m** | Merge (with confirmation for *Reviews*); the project's main checkout moves forward at once if it is clean, on the PR's base |
| **c** | Clean up a merged task: worktree, tmux session, agent, dev server, and any process left in the worktree (a server the agent started in the background) |
| **r** | Start the AI review of someone else's PR |
| **⌘R** | Reload now |

**?** lists them in the page; all of them are in
[docs/KEYBINDINGS.md](KEYBINDINGS.md).

### The chat (h)

**h** opens the conversation with the agent: its transcript (Claude Code) as bubbles, tool calls as discreet lines, a question waiting on you
with its choices as buttons, and a field that sends like **f** (⏎ sends, ⇧⏎
adds a line). `omac inbox` opens *Needs you* on the agent that has
waited the longest and moves on to the next one with each answer; ⌘] skips.
⌘1–⌘9 send a quick reply: the options the agent offers first, then yours
(`~/.local/state/omac/quick-replies` or `OMAC_QUICK_REPLIES` in `config.sh`,
one per line, or Settings › Agents and work › Chat and reports); none by default. They are
not shown while the agent works.

### Proof and the agent's report

A task shows its way to main at the top of its context, on one rail: its
issue, the agent's work list as short steps with their durations, what it just
did under the one it is on (files, tests with their verdict, commits), the
tests omac ran, the branch and where it stands, the PR with its CI, the review
and the merge. Only the steps that exist are there: no PR yet, no step for it;
omac's Delivery step shows while it delivers, waits on you or failed. Below,
*Captures and pages*: the screenshots, `--view` pages, files and HTML previews
it left, and a button for a headless Chrome capture of its front. On the running front, *Point* highlights an element of the page; you write what should change and send one or several to the agent with their selector, text and screen width. The agent reports when its task changes
state — done, to review, blocked on you — not on every answer (`omac report`,
asked by its prompt; omac delivers its work itself when it stops without reporting): its question or its summary shows under
the card's title, the answers it offers become the chat's first quick replies
(the prompt it expects you to send it, `--next`, comes before *Go ahead*,
whatever the agent). A password or a key it needs, it asks for with
`omac report --secret KEY`: the chat opens a masked box, the value goes into
the worktree's `.env` and the agent only receives "KEY set in .env". Shipping
takes the PR title and description it wrote.

### The backlog

Under the tasks, the backlog of all projects, to decide before starting:
*Next* (the issues pinned with **p**, in the order given by **⌥↑ / ⌥↓**),
*Assigned to me*, then the rest under *Backlog*, folded until a click or a
filter. **⏎** starts an issue like `omac issue`, **a** assigns it to you, **c** closes
it (*Completed* or *Not planned*), **n** or **⌘N** writes a new one in the
selected card's project. A pinned issue leaves *Next* once closed or started.

A **free session** (the home's *Send to › A free session*) starts an agent on your prompt alone, in a worktree of its
own, with no issue: its card says `Free`, and omac delivers nothing by itself; it only offers what the branch's git state
calls for, **Open the PR** or **Push**, on a click. Its menu also picks a **specialist** (none by default): a metier,
an agent described by a Markdown file (`metiers/<name>.md`, or one you wrote in *Settings › Metiers*), started on
its prompt, its model and its claude.ai connectors; `omac free ROOT "prompt" --metier tracking` from
the shell. How to write one: [FREE-SESSION.md](FREE-SESSION.md). *Settings › Metiers* shows the metiers, common to every
project, and edits one: its prompt, its description, its model and a switch per claude.ai connector of your Claude
account. The metier decides its agents' connectors: a task's agent gets those of the metier `code`. Saving omac's
metier writes your copy, for every project, outside omac's checkout; *Back to omac's* removes it. A project adds or
removes connectors for its own agents alone on its page (*Settings › Projects*, *Connectors by metier*): a client's
connector stays with its project. *Settings › Projects* lists the projects and opens one's page: its name, shown
everywhere and changed in its head (empty, its folder's; the folder is neither renamed nor moved), its companion, its
resources, its connectors by metier, then its code settings when it is a repo. **+ Metier** writes a new one from a few words ("SEO
copywriter for the product pages"): *Enrich* has an agent draft its prompt, its connectors (only the account's), its
skills (only those installed) and its routines when the words ask for some; you review it in the editor and nothing is
written before *Save*. *Redraft* gives the opened metier a new draft from an instruction ("shorter", "add Ahrefs").

The **Dashboard** shows at a glance what is going on and what happened, the tasks, as a control center: six numbers at the top (what waits on you and for how long, the agents at work against
the pool's room, what was delivered today, the alerts, the 5-hour quota and the week's pace, the day's cost), each a
click to its list; then **To settle**, what waits on you, the oldest first, one line each with its
button (Answer, See the plan, See the report, Open), and **Live**, one line per agent at work; on the right the
**Alerts** (a red CI, a conflict, a 5-hour window at 90 %; a machine off is not one), the Claude quotas, the machines and
*Next*'s issues. **+ Start** in its bar opens the start box for a task (where an issue sent to the Dashboard lands
too), or the Agents view's screen to start an agent. The companion's chat stays on the right, foldable.

By default (Settings › Agents and work › Models, *One companion per active project*; `omac config set OMAC_ORCHESTRATOR 0` turns them off), each project keeps an
**companion** from the moment omac knows it, before its first task, so it can
help set the project up: the agent of its main checkout, with the *companion* chip on its card. You talk to it like the
others (chat, answer, notifications when it waits on you) to know where the
project stands, or to have it restart an agent, start or reorder an issue of
*Next*, draft an issue. It does nothing by itself, but it is a full coding agent: ask it to
hotfix a small bug and it fixes, tests and commits on the main checkout (never
pushing), after `omac hotfix --check` says that checkout is safe. `omac watch` restarts it within the minute if it stops
(unless paused), without taking focus; it does not count in `OMAC_MAX_AGENTS`. Without a message or an event for
`OMAC_COMPANION_SLEEP_HOURS` (24; 0 never) it sleeps, shown with a moon (« asleep for 2 d »), unless a loop or a watch
that is to wake it keeps it; writing to it, a routine, the end of a loop or an anomaly to relay wakes
it on the same conversation. Likewise a task idle for a day sleeps (agent and front stopped, a message wakes it).
`OMAC_ORCHESTRATOR_AGENT` picks its agent, and `omac orchestrator` says where
each project stands. Its conversation grows through the day: **Fresh start**,
in its detail, gives it a new conversation (`/clear`, or a restart when it is busy or not a Claude in its terminal)
that takes over from its notebook and omac's state (`omac orchestrator --fresh`). It keeps that notebook as it
goes (in progress, decisions, promises, watches, next: `omac orchestrator --notes`), and gets it back with its
brief after a `/clear` or a compaction. With Claude Code, a small ring on its Fresh start fills up to where
Claude sums up the conversation by itself (about 367,000 tokens): nothing to do then, Fresh start is for changing subject.
`OMAC_ORCHESTRATOR_MODEL` (for instance `haiku` or `sonnet`; Settings › Agents and work › Models) runs it on that model,
at start and on resume; its brief sends diffs, anomalies, hotfixes and issue
splitting to an Opus subagent. Claude Code also takes two settings per role, empty by default:
the model of its sub-agents (`OMAC_CLAUDE_SUBAGENT_MODEL` for tasks, `OMAC_ORCHESTRATOR_SUBAGENT_MODEL`
for the companion, passed as `CLAUDE_CODE_SUBAGENT_MODEL`; an `Agent` call with an explicit model, like
the Opus escalations, keeps it) and its reasoning effort (`OMAC_CLAUDE_EFFORT`, `OMAC_ORCHESTRATOR_EFFORT`:
`low`, `medium`, `high`, `xhigh` or `max`, passed as `--effort`). Turn on one at a time and measure it
for two days with `omac usage --audit` (docs/COCKPIT.md). For a single project, or all but one:
Settings › the project › *Companion* (`on`, `off`, or like the global
setting) sets its `PROJECT_ORCHESTRATOR`.
**Pause**, on its card, quits it and keeps `omac watch` and `omac restore` from
starting it again, even after a restart; **Resume** brings it back on the same
conversation (`claude --resume`, no prompt sent), and Fresh start lifts the pause
and starts over on its notebook (`omac orchestrator --pause|--resume [PATH]`;
`omac orchestrator` shows `paused`).

**Supervisor.** With `OMAC_SUPERVISOR=on`, an agent's permission requests are answered by
rules instead of waiting on you: `supervise/rules.default` (read-only git, tests, `omac
report`) and your own in `supervise.local` (`omac supervise rules add allow Bash 'make lint*'`).
A deny rule (`sudo`, `rm -rf /`, `git push --force`…) refuses, however the command is
written (`env sudo`, `(sudo …)`, `git -C . push -f`, `rm -fr`); every command of a Bash chain
must be allowed for the chain to be, an `ask` rule takes an allow back (`gh pr create
--body-file`), and a substitution or redirection always asks you. The Supervisor's own settings
(`omac supervise rules`, `OMAC_SUPERVISOR`, `config.sh`, `supervise.local`)
and the keychain are denied to agents, `tests/run.sh` (with the `tests/run/*.sh` it loads) and `npm test` are allowed only while
unchanged, and on macOS path rules ignore case. A deny is kept only for what cannot be undone or
is dangerous; each rule says why on the line above it.
`omac supervise log` shows each decision, `suggest` the commands you were asked about three times
or more (`--apply` adds those that neither delete, publish nor run any code), `rules add allow|deny|ask`
writes a rule to `supervise.local`, and **Always allow commands like this** on an asked command in the
Journal adds its rule from the cockpit. `status|take|release|act` is what the companion calls.

**Loop.** `omac loop start 1 2 3 --parallel 2 [--merge] [--name NAME] [--profile auto|serial|dependent] [--review ai|off] [--qa on|off] [--agent AGENT] [--mode MODE] [--env ENV]` (from a project's
checkout or a worktree; without numbers, the project's *Next*) runs issues on
their own, driven by `omac watch`: each is started as from the cockpit (with the
agent, mode and environment chosen in the loop setup, else Start's defaults), and when
its agent reports done and its tests pass it goes to **review** (an
ephemeral reviewer gets one dossier, never the companion's long conversation,
on the Claude coder model (`OMAC_CLAUDE_CODER_MODEL`), and ends with `omac loop approve PATH` or `omac loop feedback PATH TEXT`; with
no Claude to run it, the card waits for you; `omac loop interventions [--days N]`
counts the interventions and their tokens by reason). Then origin's base is merged into the branch (a conflict goes back to
the agent, never resolved by the loop), the PR is shipped, and a red CI sends
its failing log to the agent, twice at most (a project without CI, `OMAC_CI=off` or
`PROJECT_CI=off`, skips the checks and merges on the rest; a repo with no workflow on pull requests waits for no check,
and a CI GitHub did not start, billing refused, does not count as red). Green is **ready**: merged at once
with `--merge`, else you get « #N ready to merge ». After the merge the main
checkout is pulled (`--ff-only`, never over changes), the project's checks run
(its `PROJECT_CHECKS`, `omac project set`, else the lines of `.omac-checks`;
the agents run only the test of their own change, and with `OMAC_NIGHT_TESTS`
omac's whole suite runs at night: red, a « Repair the tests » task heads the loop),
OMAC restarts its watch and serve when it is the project, the worktree is
cleaned and the next issue starts. A question, a permission prompt, a plan, a
conflict the agent could not resolve, CI red twice, a failed pull or checks are
**needs you**: the loop never answers an agent. `omac loop status`, `stop`
(nothing new starts), `clear` (a finished loop leaves the cockpit; the next
`start` does it by itself) and `retry N`; in the cockpit, *Loops* in the Agents' panel
(how far each is, its steps, a *Stop* that asks first, a *Clear* once it is finished)
and *Loop…* in the backlog (pick issues, Name, Chaining, Parallel, Merge when green, AI review).
`--profile serial` runs one development at a time: the next starts when the previous is ready to merge
(its PR stays followed; a PR that turns red or conflicting afterwards needs you). `--profile dependent`
starts the next only once the previous is merged, the main checkout pulled and the checks green, with a short
handoff built from its report and commit. `--review off` skips the AI reviewer; merging stays yours unless `--merge`. `--qa on` (default: the project's
*QA before shipping*) tests each reviewed task on its worktree before ship: a task QA finds not fixed goes back
to its agent once, then to you. The task's **QA** pill opens the last verdict (each criterion and its proof),
and **Run QA** tests a task outside the loop. The QA learns from you: the verdicts you overrule (a pass you send
back, a not fixed you approve) are handed to its next runs on the project as examples (the last 3), and
the loop's card shows how often it agrees with you over 30 days.

A **batch** takes several issues one by one in a single worktree: *Group…* in the backlog, then *One by one*
(or `omac batch ROOT N1 N2…`). Each issue gets a fresh session and its own commit, pushed after each one, and the
batch opens a single PR at the end. Its card shows *Batch 3/5* and *1 blocked*; in the task, the batch's list gives
each issue its state (to do, in progress, done, blocked, skipped), the commit of a done one (a tap opens its diff)
and its summary, what a to-do one waits for, and the question of a blocked one with its options. The to-do issues
reorder by their handle or Alt+↑/↓; *Answer*, *Retry*, *Skip* and *Add an issue* act on the items, *Stop after this
issue*, *Pause* and *Open the PR without the blocked* on the batch.

A repository the active `gh` account cannot read (the private repository of
another signed-in account, which `gh auth status` lists): Settings › the
project › *GitHub account* picks that account and sets its `PROJECT_GH_USER`.
All of omac's `gh` calls for that project (backlog,
issues, PRs, ship, merge, review, setup) and its agent's tmux session then
take that account's token (`GH_TOKEN`), without `gh auth switch`: the active
account does not change for the other projects. A session opened before the
setting gets it when reopened. `omac doctor` flags a project whose repository
is unreadable with its account and names the one that can read it;
Settings › Accounts and access › GitHub lists the signed-in accounts, *Make active* on each
non-active one runs `omac github switch ACCOUNT` (`gh auth switch`, then a GitHub
sync), *Add an account…* signs in another (it becomes the active one), and the
new-issue composer names the account that will create the issue.

Two Claude accounts (a company seat for client work, a personal one for your
own projects): a project can name its own Claude config folder,
its `PROJECT_CLAUDE_CONFIG_DIR` (`~/.claude-perso`)
(Settings › the project › *Claude account folder*). All its Claude agents (tasks,
reviews, the companion, and their resumes after a restart) then start with
`CLAUDE_CONFIG_DIR` set to it, and omac reads its transcripts and plans there. Sign
in once with `CLAUDE_CONFIG_DIR=~/.claude-perso claude`, then `/login`. Claude
Code keeps that sign-in in the macOS keychain under `Claude Code-credentials-<first
8 hex digits of the SHA-256 of the folder>` (`Claude Code-credentials` for the
default `~/.claude`), in `<folder>/.credentials.json` elsewhere. A Claude Code run
over SSH, where the keychain stays locked, renews the sign-in into that file: omac
reads the limits with whichever of the two lasts longer (`security unlock-keychain`
first lets it renew the keychain's). No silent fallback:
a folder that is missing or has no working sign-in (none, or one expired that cannot be
renewed) starts no agent, the pool never moves a task to it, and omac says why once per
account (a message in the inbox, `omac doctor`; Settings › Accounts shows *Signed in* or
*Signed out* with the command). `omac usage` shows one record per account
(`claude`, then `claude-<folder name>`), and the queue holds a project back only
when its own account reaches `OMAC_USAGE_STOP`. The folder is a Claude home of its own:
`CLAUDE.md`, `settings.json`, plugins, skills and memory (`projects/*/memory`) are not shared
with `~/.claude`, so link the ones you want to share (`omac skill --install` adds the omac skill
to each folder). Without the setting nothing changes.

**A pool of subscriptions.** `OMAC_AGENT_POOL` (Settings › Agents › Subscription pool, or `config.sh`)
lists the accounts in the order you want them used, one `agent:folder` per line (`claude:~/.claude-perso`,
`claude:~/.claude-pro`, `claude:`; empty folder: the default account; `!` in front:
switched off). A task that starts without an agent chosen by hand takes the first entry whose windows
are under `OMAC_USAGE_STOP`. When its own account runs out (its agent says it hit its limit, or its windows
reach `OMAC_USAGE_STOP` while it rests), `omac watch` moves it to the next available entry with its
conversation (`agent_switch`: same worktree, branch and PR; Claude to Claude resumes the same session in
the other account's folder): the card, the journal (source Pool) and a notification say from which
account to which and why. A task never moves back by itself; new tasks go back to a higher entry once its
window resets. With every entry out, the queue stops as before and says when the first one frees. A
project's `PROJECT_AGENT_POOL` replaces the list for it; a project with its own Claude account stays
on it, never moved to the global pool (its claude.ai connectors are that account's). Without a pool nothing changes.

The pool serves the **companions** too (#978): with `claude:~/.claude-perso` then
`claude:`, a project's companion starts a new conversation (first start, `omac orchestrator --fresh`) on the
first entry under `OMAC_USAGE_STOP`, so the personal account is used up before the professional one. When its
account runs out while it rests, `omac watch` starts it afresh on the next entry (on its notebook and omac's state; at its limit, its conversation
is copied and resumed on the other account). It never switches in the middle of
a conversation or back by itself: the pill, the journal (source Pool) and a notification name the account and the
reason; the next fresh start takes the first available entry again.

**Connect an account from the cockpit.** In Settings › Agents › Subscription pool, *Connect an account*
takes a name (`pro`, `perso`…): omac makes `~/.claude-NAME` (a name
already taken or not made of lowercase letters, digits, `-` and `_` is refused) and signs in to it in a
hidden tmux session, phone included. The card shows the link to open; sign in with the subscription,
paste the code it shows into the field, and omac types it into the sign-in. Once signed in the account joins the end of
the pool and its usage gauges appear. A wrong code, a sign-in left past 15 minutes
or *Cancel* closes the session and removes the empty folder: no pool entry is added. Each line of the pool
has *Reconnect* (an expired sign-in, same path); removing a line offers *Delete the folder* apart, after a
confirmation. The code you paste never goes through a log, a notification or `omac.db`.

**One folder for the accounts' settings.** Each Claude account has its own config folder, so a permission
granted in one did not reach the others. `omac pool share` (`--dry-run` lists what it would do) merges the
accounts' `settings.json` (the `permissions.allow`/`deny` united without duplicates; on a conflicting key the
default account's value wins and the conflict is printed), `CLAUDE.md`, and each skill, agent, command and
output style into `~/.claude-shared`, then replaces them with links to it. Shared: those items. Not shared:
`.credentials.json`, `.claude.json` (identity, trust, MCP servers: listed in the report, never moved),
`projects/`, `plugins/` (their paths are per account; `enabledPlugins` lives in the shared settings),
`skills/synced/` and the processes' state. Every replaced item is kept next to its link as `NAME.bak-DATE`
(skills in `skills.bak-DATE/`, outside the folder Claude reads): to go back, delete the link and move the
backup into place. Nothing changes without the command; a new account gets its links when it is connected,
`omac doctor` flags a shared item that is not a link, and Settings › Agents › Agents' permissions edits the
allow and deny rules for every account at once.

*Next* is the agents' queue: what starts when an agent frees up.
`omac config set OMAC_MAX_AGENTS 3` sets how many run at once (a task that
waits on you, at work or with a live agent; the main checkout does not
count). Under the limit, *Needs you* offers **Start #N**, the first issue of
*Next*; cleaning up a merged task offers the first of *Next* of its project
(of another project if its own is empty), in the Jobs panel or as a toast.
Nothing starts by itself: **Start #N** puts the issue in the Dashboard's box,
where every start is set. At the
limit, Start and the *Next* cards show `3/3 agents` in citron, without
blocking. Without `OMAC_MAX_AGENTS` (or at 0), no limit: only the cleanup
offers the next one. This limit is the server's; a worker has its own, on its
card in the Machines view. The loop does wait: it starts an issue only on a
machine under its limit and with memory to spare, and its card says "waits for
room on …" meanwhile.

The Backlog's filter (**/**; esc to go back) narrows its columns at once;
Agents, To read and the other views always show every project.
**@** (in the filter) offers the projects: ⏎ or tab makes
one a badge, ⌫ in an empty filter removes the last one. **@!** does the same
to hide a project: its badge is struck through and its issues disappear.

You stay in the cockpit: nothing it does opens a picker or a dialog (it asks
in its side panel and confirms in its own dialogs), and what it starts, sends
or ships runs behind it: the terminal does not come to the front, the browser
opens in the background. Only **o** (the browser) takes you elsewhere.

On macOS, starting `omac serve --start` or `omac watch` over SSH uses the
existing `tmux -L omac` server to keep access to the graphical session’s
keychain, including restarts after `omac update`. Without that server, the
start is refused: log in to the Mac and run `omac startup`, then retry.
`omac doctor` warns about a Core or watch still running in an SSH session.

### Starting an issue (omac issue)

`omac issue [path]` brings the cockpit to the front on the backlog; ↑↓ go
through the issues, **⏎** opens one on its *Start* section. **⏎** again
creates a branch linked to the issue on GitHub (`gh issue develop`, so the PR
will close it), from the chosen base (`development`, or the repository's
`git config omac.base`, preselected), its worktree, the front on the chosen
env, then starts the chosen agent on the issue and its comments, in the
chosen mode. The branch keeps its base
(`git config branch.<branch>.omacBase`): its PR opens against it, its commits
are counted against it, and its card shows `→ preprod` when it is not the
project's base. The modes:

- **Plan + code**: Claude's plan mode, on the models of ⌘, › Agents;
- **Plan**, **Code**, or a plain **Prompt**.

Plan + code plans only the task's open technical unknowns; **Code** is for a
task whose approach is already verified against the current code: the agent
checks its assumptions locally, then codes and tests, with no plan to approve,
and says which assumption fails if the code contradicts the issue. The task's
card shows the mode it started in. The companion may pick Code or Plan + code
in a launch you already allowed (your explicit choice wins; the project's
default is left alone).

Claude plans on one model and codes on another: in Plan + code it
runs Claude Code's `opusplan`, the plan on the **Plan model** of ⌘, › Agents
(`OMAC_CLAUDE_PLANNER_MODEL`, Opus 5.6 by default) and the code, once you
approve the plan, on **Plan + code's code model** (`OMAC_CLAUDE_CODER_MODEL`,
Sonnet 5.6); Plan starts on the first; Code, with no plan to lean on, on the
**Code model** (`OMAC_CLAUDE_CODE_MODEL`, Opus 5.6); Prompt on Claude's own. A
model chosen at the Start wins over these settings.
Each picker offers the current Claude models, *Claude's default* (no model
given) or any other name. The worktree remembers its mode, so a resume, after
a reboot too, plans and codes on the same models; a change applies to the next
start or resume.

Every Start has an **autopilot** switch followed by a bolt, off by default for every project and agent
(#1121, #1128): the autopilot is chosen for a task, or for a loop when you start it (the loop's tasks are then in autopilot),
never for a project. On, the bolt lit, the task goes on its own: with Claude in Plan + code, omac answers « Yes, and
use auto mode » on the plan's dialog as soon as it shows, found by its label, but only for a plan that ends
with `Open points: none`: a plan that lists open points (a choice to settle, a false assumption, an impact
elsewhere) or has no such section waits for Approve in Needs you, with its open points at the top of the plan
card. Off, the bolt dark, it is a normal task: its plan waits for the Approve button and you merge it. A plan nobody
approved or refused is approved after `OMAC_PLAN_WAIT_MINUTES` (60; 0 never), so a task does not wait all night: its
agent settles the open points itself. Each choice an agent makes without you (`omac report --decided`) comes back in
one inbox message per project at `OMAC_MORNING_RECAP` (07:00, the machine's time; empty never), grouped by task. A project's
companion puts nothing in autopilot by itself, only when you ask (`autopilot: true` on its `start` or `loop_start`);
an old `PROJECT_AUTOPILOT` line is ignored (`omac doctor` says so). A task in autopilot shows a bolt
on its card, and goes to the merge into its project's base branch on its own: the fresh-context review, the QA against the
acceptance criteria, the CI and the captures replace the human read of the code. A defect goes back
to the agent a bounded number of times (`OMAC_AUTOPILOT_REVIEW_TRIES`, 2 for the review), then
Needs you. Some changes never merge by themselves: a PR that does not target the project's base, a
diff on a sensitive path (`OMAC_AUTOPILOT_HOLD`, plus a `.omac-hold` file), a risk the review flags,
a PR without any CI check, and a task you wrote to yourself (it stops at "ready" with "you took over" until you merge it or press *Give autopilot back*). It merges, it never deploys. A question, a permission or a trust prompt always waits on you.
In place of a "ready to merge" to approve, each merge gets one notice ("#N merged into base") that opens its recap
(the Agents' *History*, filtered on *Finished*): what was merged and where, the agent's report, the tests, the QA verdict
criterion by criterion, the screenshots and how often it was sent back, written from the task's own artifacts (a
missing one is "not reported") and posted as a comment on the merged PR.
Every finished task, merged, closed or discarded, leaves a card in the Agents' **History** (its *Finished* filter), with its duration, its consumption and its archived conversation, without delaying the clean up; seen
cards are purged after 30 days.

**After the merge, a task cleans itself up**, wherever you merged it (a card, its page, GitHub, the loop): once its agent
is at rest and no message waits for it, the worktree, the agent and the front go, and its card stays in the History.
Nothing is ever lost: a worktree with uncommitted changes, commits made after the merge or an agent sent back to work
stays, and the task's page says why in one line, with **Clean up** and **Discard the changes**. A task on a machine that
is offline is cleaned up when it comes back.

Two more Start options: **Environment** (on every env; off by default: nothing comes up, the card's
"Start the front" brings the stack and the dev server up later; on, the agent still starts at once,
they come up in the background and a failure is a warning on the card, never a wait) and, for
Claude, **Effort** (`--effort`, preselected on `OMAC_CLAUDE_EFFORT`, kept for the task's resumes),
whose default is a select in ⌘, › Settings. In the Dashboard's task box, a project with an environment has a small
**environment switch** beside the autopilot's: on, the environment comes up in the background
while the agent starts at once; off, nothing is brought up. Its last state is kept per project.

**Claude in stream-json.** Each Claude agent, companions included, runs as
`claude -p` in stream-json behind a small Node bridge in its tmux pane: the
chat shows the answer word by word, a message is handed over as a line of JSON
and never typed into a terminal, and a permission, a question or a plan arrives
as a request the Needs you card and its choices answer. The chat picks the
model and the permission mode (no `/model`, no shift-tab). When the bridge's
Claude dies or asks you to sign in again, omac tells you why; an account signs
in again from the accounts panel. A Claude agent starts in auto mode
unless an issue starts it in plan mode or a resume keeps its conversation's mode
(`OMAC_CLAUDE_PERMISSION_MODE`: `auto`, `acceptEdits` or `default`). The bridge needs Node 24 and the
Claude Code `omac doctor` names: without them the agent does not start, and you are told why.

The preselected mode is the agent's default in the project: the one Settings ›
Projects › the project › Workflow sets (*Default mode*, for each agent that has
it), else the one `omac modes default AGENT MODE` sets when run in the project
(`omac modes default claude code`), else the first in the list. The same tab sets
the project's *Default environment* (`local` or a `dev:<env>` script, else the
last one chosen) and, with task workers on (`OMAC_WORKERS=on`), its *Default
machine*, this server or a paired worker, preselected in the Start's Machine
field. Without one, the field says *Automatic* followed by the machine OMAC
would pick: this server while it has room, else the worker with the most free
memory; the loop and the companion place their tasks the same way. An issue labelled `vps` (`OMAC_VPS_LABEL`) starts on this server whatever
it says, unless a machine is chosen at the Start. Another mode picked at start
only applies to that issue.

The modes live in `modes/`. `omac skill --install` (or Settings › System › Start › OMAC skill)
links `skills/omac` into Claude's skills folders, so a session started
outside OMAC knows `omac report`, `omac state` and the worktrees; `omac update`
refreshes it,
`omac doctor` says when it is, and `omac skill --uninstall` removes the link. An `in progress` issue
simply reopens its worktree, and the agent of a reopened worktree resumes its
conversation. **o** opens the issue in the browser, **c** closes it on GitHub,
**/** filters. It needs `gh` signed in; the prompt and the agents offered are
set in `config.sh`.

### New issue

**n** or **⌘N** opens the editor in the backlog: the project, a title, a
Markdown body with its *Preview*, and attached images or files (pasted,
dropped or through the button). Each project's draft stays in the page until
the issue exists, even if creating it fails; **Discard** clears it.

An existing issue opens in the same panel: its title and body are editable
(Write / Preview switch, **Save** writes them to GitHub), and its comments and
checks sit below. **Start #N** (**Resume** once started) does not start it
from there: like a *Next* row, it puts the issue as a badge in the Dashboard's
box, where its environment, agent, mode, model and effort are set, and Send
starts it. Every task is set and started from that box; the grey **+** round
left of Send attaches images or files there, uploaded to GitHub and inserted as
links in the text.

- **⌘⏎ Create**: the issue as written, then opened in the backlog. With
  **Launch now** ticked it becomes **Create and launch**: the issue is created,
  then put in the Dashboard's box to be set and started there.
- **Draft with AI** asks the agent (`OMAC_DRAFT_CMD`,
  `OMAC_NEW_ISSUE_PROMPT`) to read the code and write a title and a body from
  your idea. It is an `omac serve` job: it comes back even if you leave the
  page. **Use it** puts it in the editor; nothing is created before you review
  it.
- **Settings › Agents and work › Usage and budget › Prompts** lists every prompt OMAC sends to an agent (the
  start prompt, a review, the draft command, the `omac report` section, the
  companion's brief, the loop's messages…) with its
  placeholders: edit one, or reset it to its default. An edit stays on this
  machine (`prompts.local/`, ignored by git: `git status` stays clean and
  `omac update` keeps it) and applies to the next task, review, draft or audit
  started. The defaults are in `prompts/` and `modes/`; `omac prompts` does the
  same from the terminal. The ones OMAC reads back (the report section, the
  draft's `TITLE:`) are marked: keep what they ask for.

## Settings and projects (⌘,)

**⌘,** opens the cockpit's **Settings** (`omac dashboard --settings` too):
each project's settings; for OMAC, the language, the projects folder and the base branch,
the sessions, the apps, the notifications, starting at login
(`omac login`), `omac serve`; *Agents* (sign-ins, API keys, `agents.env`, GitHub sign-in) and
*Checks* (`omac doctor`). Every setting `config.sh.example` documents is
there, with its default shown while it is unset (Workflow holds the stack,
resources, usage, loop, QA, Supervisor and anomaly ones), except secrets,
commands run unattended and the installer's. Everything lands in `config.sh` through
`omac config`, so the CLI sees the same values. A line of `config.sh` that sets a
setting omac no longer reads is ignored, and `omac doctor` says so.

OMAC speaks English or French: Settings › You › *Profile and language* › *Language*
(`OMAC_LANG`), *Automatic* by default (the Mac's language, English when OMAC
does not have it); the first screen offers it too. The cockpit switches at once, without a reload, and so do the metiers
omac ships (not those you changed, nor the routines already created); the
notifications and the CLI's messages follow in the next
releases. What agents write, PRs and commits are never translated. Agents
always get their briefs, nudges and feedback in English; with a language other
than English, one line of the brief asks them to speak it with you, and
**Draft with AI** writes the issue in it. Adding a
language is one file, `i18n/<code>.tsv` ([CONTRIBUTING.md](../CONTRIBUTING.md)).

When OMAC is behind its repository, a dot lights on the **Machines** entry of
the navigation; this server's card there has **Update & restart**:
`omac update --restart`, then `omac watch` and `omac serve` restarted and the
page reloaded. A refused update (a local change in a tracked file) gives its
reason on that card, even after `omac serve` restarts, and **Back to
`<commit>`** runs `omac update --rollback`. With workers, **Update all** at the
top of the view updates this server, then sends every worker to its new
commit: one where an agent works once its last agent stops, one that is off at
its next contact, once no agent works there. A task never waits for the agents
of a worker that is behind: a busy one takes it with its own version and updates
afterwards, a free one updates first. Until the worker has answered, the
task's card says it waits for the worker, not that it started. A start that
fails later comes to your To do with its reason, and **Relaunch** asks for the
same start again.

Each project has its home page, opened from its name in the Agents view
(`/project/<name>` leads there); its Settings tab shows them all on one page,
section by section (`?tab=` names the section): name, folder, dev command, URL path,
compose stack (*Auto / On / Off*), and the base branch
(kept in the repository, `git config omac.base`). **Save** keeps them in omac,
with the settings the page does not show (`omac project show`); a repository under
`OMAC_DEV_DIR` (`~/Dev` by default) or a folder under `OMAC_PROJECTS_DIR` (`~/Projets` by default, its repos in
`dev/<role>`) left on its defaults needs no declaration.
The **+** beside *Projects* in the side navigation lists every project OMAC
knows and adds one: **New project** declares one by its name and slug (`~/Projets/<slug>`, created with its `dev/`, whose repos
become its repos, each named by its role), or one that lives elsewhere, any folder, with or without a
git repo (`omac project add PATH [NAME]` too); **Remove** deletes the
file. A folder without a repo gets its companion, free sessions, metiers, routines, inbox and
lessons, each session in its own `.omac/sessions/<name>/` subfolder with the project's folder at hand; issues,
PRs, worktrees, the loop and file snapshots need a repo and are not shown. A declared project's **Resources**
(its Project tab, `omac project resource` too) list what its agents work on beside its folder: other repos, an Asana
project, a client (its `google_<client>_read` and `hubspot_<client>_read` connectors), folders, links; the
companion, the sessions and the routines are told them with the tool of each; each kind has its card
and its picker, and a **Suggestions** banner offers the Asana project, the client and a readable name omac knows
(OMAP's links, the agency's connectors). A project's companion
becomes its **bot** with a metier (Agents in the Project tab, or `omac project set LABEL PROJECT_BOT_METIER chef-de-projet`): it gets the metier's
routines, reads on its own, hears each routine's report and proposes what it would write outside omac (a mail, an
event, an Asana task), which you accept, change or refuse. **Clone from GitHub** picks an account (yours or one of your
organizations, through `gh`) then one of its repositories, and clones it into
`OMAC_DEV_DIR`: it shows in the list at once, and arrives (see « A project's setup »).

The main checkout's `.env*` files, those every new worktree gets a copy of,
are edited in the project: **Edit** on one, change it (without curly quotes),
**Save** writes it in place, keeping its permissions. **New file** creates one
(`.env.local`, `apps/web/.env`…, mode 600). `.env*.example` files are not
listed: an example whose file does not exist yet shows under that file's
name, *not there yet*, with **From** followed by the example's name. Each
file says whether git ignores it, tracks it (it is then not copied), or
neither (a commit would carry it). **Set a secret…** writes a value without
showing it. Existing worktrees keep their copy. The content goes through stdin
and stdout of `omac dashboard --project-env-read|-write`, never through the
command line.

### A project's setup

A project describes the environment omac runs it in with a **`.omac.yml`** at
the root of its repository (docs/ENVIRONMENTS.md): its dev processes, each on
a port omac assigns and holds; its compose services, shared, copied per
worktree (a database) or started again per worktree; the untracked files a
worktree copies; its setup, seed, test and precheck commands. omac adapts to
the project: nothing in its code has to change. `omac env detect` drafts the
file from the project as it is (lockfiles, workspaces, scripts,
`devcontainer.json`, `docker compose config`); `omac env show` prints the file,
or what the project's settings run today; `omac env run` starts every process;
`omac env reset-db` copies a worktree's databases again. In **Project ›
Environment › .omac.yml**, a project without the file gets the draft to
complete and **Propose as a pull request** (branch `omac-env`, never your
checkout); once merged, **Validate this file**: omac runs the commands of a
`.omac.yml` only while it is the very file you validated, and a change since
(a pull, a branch) shows its diff and waits.

When a project is cloned or added, omac reads it as it is (`omac env detect`,
no model) and keeps what it finds with the project's settings, outside its
repository: the dev command and its page, the compose stack, the setup, test
and precheck commands, only where the project has no value yet (neither its
settings nor a `.omac` already in the repository, which omac reads and never
writes). Review them in the project's page. Nothing is written in the
repository: no branch, PR, issue nor `git config`, and no Start ever waits on a
setup. The project's companion starts at once: its first message, in its chat
without you writing, says what omac detected and offers to audit the project
for omac's worktrees. On your yes it audits it itself (the code, `omac env
detect`, `omac check`), says what it found in the chat, and writes an issue or
changes a setting only once you agree.

**Project › Share** exports the project's config as a file (its settings and
its base branch; your Claude folder and paired machine stay here) and imports
one a colleague gave you: each of its settings replaces the project's, the
others stay. In a terminal: `omac project export [PATH] > shop.json`, then
`omac project import shop.json [PATH]`.

### Running a GitHub workflow

A project whose repository has workflows with a `workflow_dispatch` trigger gets an
**Actions** entry: a button in its settings and, on the main checkout's card, in its
*More* menu, and in a companion's Context column, one line per workflow that opens
the form on it (nothing shows for a project without one). It opens a form: the workflow
by its `name:`, the branch (the project's base by default; the branch decides the
environment, e.g. preprod or production) and one field per input with its type
and default; a `required` input left empty blocks the button. A confirmation comes
before the launch, and on the repository's default branch (`main`) you must type the
branch name. The launch is `gh workflow run` under the project's GitHub account;
the run then shows in the jobs list (running, done or failed, duration, link to its
logs) and OMAC notifies you when it ends, on the phone too. Any error from `gh`
(rights, unknown workflow or ref) is shown as is.

### A companion on Slack

Each project's companion can have its own Slack bot (one Slack app per project: « Agence », « OMA suite »…): you write
to it in a direct message on Slack, as in its chat in the cockpit, and it answers there. Only you can write to it: a
message from anyone else is ignored (one line in omac's journal). omac connects out to Slack (Socket Mode): no public
address, the server stays behind Tailscale.

1. On [api.slack.com/apps](https://api.slack.com/apps), **Create New App › From a manifest**, pick the workspace and
   paste this manifest (change `name` and `display_name` to the project's):

```yaml
display_information:
  name: Agence
  description: The companion of the Agence project, in omac
features:
  bot_user:
    display_name: Agence
    always_online: true
  app_home:
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
oauth_config:
  scopes:
    bot:
      - im:history
      - im:read
      - im:write
      - chat:write
settings:
  event_subscriptions:
    bot_events:
      - message.im
  interactivity:
    is_enabled: true
  socket_mode_enabled: true
  org_deploy_enabled: false
  token_rotation_enabled: false
```

2. **Install to Workspace**, then copy **OAuth & Permissions › Bot User OAuth Token** (`xoxb-…`).
3. **Basic Information › App-Level Tokens › Generate Token and Scopes**, with the scope `connections:write`: copy the
   token (`xapp-…`).
4. In omac, **Settings › Credentials › Add › Companion's Slack bot**: a name, the project, the two tokens. Your Slack
   member id is optional when the vault already holds your own Slack token (`xoxp-`): the bot answers its member.
   Otherwise: Slack › your profile › ⋯ › *Copy member ID*. Saving tests it (`auth.test`, then Socket Mode) and the line
   says *Connected*, *Error* with Slack's exact message, or *Disconnected*.
5. In Slack, open the bot (Apps › its name) and write to it. The message reaches the companion as yours, with the Slack
   mark in its chat in the cockpit; the conversation stays one. The companion's answer of that turn comes back into the
   same conversation (in the thread when you wrote in one). The companion's context says *Reachable on Slack as …*.
6. Each card the companion proposes (a mail, an Asana change, a Slack message, an omac task…) also arrives there within
   a few seconds: its kind, why, fields, importance and due date, with **Accept**, **Modify** and **Refuse**. Modify opens
   a window of the fields you may change; a task card picks its mode (and its repo) in lists. Whatever you do, in Slack
   or in the cockpit, the message then shows the outcome (done with its link, refused, failed with its reason) and the
   companion is told as from the cockpit. An app made before this needs **Interactivity & Shortcuts › On** (no URL with
   Socket Mode), then *Reinstall* if Slack asks.

### A companion on Telegram

A project's companion (your personal assistant, say) may also have its Telegram bot: you write to it from Telegram on
your phone, without opening the cockpit, and it answers there. omac reads Telegram itself (no public address to open);
the bot answers the paired Telegram account alone, anyone else is ignored (a line in omac's journal).

1. In Telegram, open **@BotFather** and send `/newbot`.
2. Give it a name (« Assistant ») then a username ending in `bot` (`my_assistant_bot`): BotFather answers the bot's
   **token** (`123456789:AAH…`).
3. In omac, **Settings › Credentials › Add › Companion's Telegram bot**: a name, the project, the token. Saving tests it
   (`getMe`); the line says *Waiting for pairing* with a **code** and an *Open @…* link.
4. Tap the link (or open the bot and send `/start CODE`) then *Start*: the bot answers *Connected* and the line says
   *Connected* with your name. The companion's context says *Reachable on Telegram as @…*.

Your messages reach the companion as yours, with the Telegram mark in its cockpit chat; while it thinks, Telegram shows
« typing… », then its answer comes formatted. Each card it proposes comes with **Accept**, **Refuse** and **Later** (in an
hour, tonight, tomorrow: the card is put off in To do), and *Change in the cockpit* when the cockpit is reachable from the
phone; wherever you answer it, the message is updated. A companion's watch or reminder may choose Telegram too (with the
same rule: only a card disturbs). A photo, an image or a PDF (up to 20 MB, Telegram's limit for a bot) reaches the
companion as from the cockpit, with its caption; the photos of an album arrive together. Another type of file, a file
too heavy or a voice message is not passed on: the bot says why.

When the companion's threads run apart (`PROJECT_COMPANION_THREADS=fork`), a message goes on the last thread you wrote to
from Telegram; reply to a message (swipe it), yours or the bot's, to go on its thread, or start with `/nouveau` to open a
new one. On Slack too a message goes on the last thread that came from Slack; written in a Slack thread, it stays on that one's.

## Agents in the background

The agents run in **tmux** (OMAC's server, `tmux -L omac`), in the
background. Nothing is on screen: a checkout is a session (the ia window, the
agent, plus dev for the front when the project has one and docker for the
main checkout with Docker), and the cockpit shows its agent and answers it. Claude Code's hooks
tell the cockpit when the agent works, waits on you or has finished.
Claude Code gets them from omac's plugin (`plugins/claude/omac`): a question it asks
reaches the chat from the hook itself, options included, and a stop with work left
asks omac to deliver it (a stop is never refused).
Other agents count as active as long as their screen moves.

A visible interactive menu keeps a terminal agent in **Needs you**, even
when its screen has stopped moving or its last hook said it had finished.

New worktrees are created
under `~/.omac/worktrees/<project>/` (two projects whose folders share a name get
a short hash after it).

Settings › Accounts and access › Claude and Codex accounts shows how each agent is signed in, signs it in, keeps the
API keys in the keychain, and `agents.env` (Bedrock, Vertex, a gateway) for
the agents' sessions.

### Signing agents in without a terminal

From the phone, the iPad or a machine without a screen, everything happens in
Settings › Accounts and access › Claude and Codex accounts, **Token without a terminal**:

- **Claude (subscription)**: run `claude setup-token` once on any machine with
  a browser; it prints a token valid for about a year. Paste it into **Set…**
  on that row: omac keeps it like the API keys (keychain on the Mac,
  Secret Service on Linux, or `~/.local/state/omac/secrets`, mode 600, on a
  server without one) and gives it to the agents' sessions as
  `CLAUDE_CODE_OAUTH_TOKEN`. Claude's row then says "Subscription token". New
  agents start signed in.

An expired sign-in shows: when an agent's bridge says it must sign in again
("Please run /login", "OAuth token has expired"…), `omac watch` puts it on
hold, its card carries **Sign in expired**, a notification goes out, and its
**Sign in…** leads to Settings › Accounts and access › Claude and Codex accounts. Once signed in again, a message
from the chat restarts it.

## From the iPad (or any browser)

`omac serve` shares the cockpit over HTTP: a web app (PWA) that fits the
iPad's home screen, and also works from a phone or a Linux machine. It shows
the agents (what waits on you, what runs and what is done), what waits on a
gesture from you, the backlog and the **Journal** (what the
Supervisor and omac did without you, by day, filtered by source). You
read each agent's chat, answer it (field, quick replies, keys 1 2 3 ↑ ↓ ⏎
Esc), look at its screen and its diff, ship, merge, clean up, and start an
issue with `omac issue`'s choices. In a task's diff, a click or a tap on a line (shift-click
for several) comments on it; the comments wait on their lines, kept on this
browser, until **Send to the agent** gives them all to it in one chat message,
each with its `file:line` and the lines quoted.

Beyond 900 px, the backlog is a kanban: *Backlog*, *Assigned to me*, *Next*
and *In progress* (an issue that has its worktree), each column grouped by
project under its name (a click on that name filters the view on that
project); the open card slides over from the right, in a panel you resize
by dragging its left edge (kept in this browser, a double click resets it). A card dragged into
*Next* is pinned there, into *Assigned to me* it is assigned to you on GitHub
(and leaves *Next*), into *Backlog* it leaves both; *In progress* only fills
by starting the issue. On hovering a card (always on a touch screen),
**Close** closes it: *Completed* or *Not planned*.

Confirmations and choices (merge by merge, squash or rebase, clean up, close,
quit an agent…) go through a cockpit box, not the browser's: **⏎** takes the
highlighted choice, **1 2 3** a choice, **esc** cancels. Merge remembers the
last method picked in this browser. Narrower, it is a list.

On a phone (under 600 px), the cockpit holds like a chat app, one-handed: at
the top, the brand, the green dot and the icons (the jobs bell, the robot,
Refresh, the gear); the four views in a bar at the bottom, as icons, their
counts as badges. Pulled down from its top, a view refreshes like Refresh.
An open task takes the whole screen: the conversation, the field stuck to the
bottom above the keyboard with **Send** as a square under the thumb and the
quick replies as a strip above, the last message always in view. Its main
actions (**Ship**, **Push**, **Merge**, **Clean up**, **Next**) stay on one
line under its title; the others (Diff, Interrupt, Quit agent…) open
as a sheet from the bottom, through **⋯**. Each target is at least 44 px. The
iPad and the desktop do not change.

**Agents**, the main view (where a phone opens, and where a notification leads), lists every agent like a messaging app, by project: first
**Projects**, those where something waits on you (a question, a plan, in citron
under its project), then those where an agent works,
then the most recent: companions, tasks, free sessions and routines; last **Other projects**,
those where everything is paused or quiet for a day. A search and three tabs (All,
Wait on you, At work) narrow it; a tap opens the agent's conversation, the
list staying beside it on a wide screen; with nothing open, the pane offers **Start an agent**:
pick the project, one of its metiers (or write one, saved as a metier common
to every project), then say what it must do (a free session,
its report in the inbox). On a phone, a bar at the bottom holds Home, Projects, To do and the
menu, which has the rest.

**Logs**, when the task has a front, shows the last lines of its dev server (a
build error, a crash, a taken port), read again while they are open. A project's
main checkout starts no front by itself: its **Logs** › **Start the front**
starts it on demand.
**Restart front** stops it (`Ctrl-C`) and starts it again; with `dev:<env>`
scripts, one button per env restarts it on that env. A stopped or crashed
front puts **front stopped** on the card. From the command line:
`omac logs [PATH]`.

**Front**, when the task has a front, is a menu of the pages to test: `/` first,
then the pages its agent gave in its report (`--page`); choosing one opens it
in a new tab. **wp-admin** opens the WordPress admin of the project's stack,
only when it has one. From an iPad, a
`localhost` address does not open: both controls are disabled and say so.

With a keyboard (the Linux desktop, an iPad with a keyboard), the cockpit is
driven without the mouse: **↑↓** (or **j k**) change card,
**←→** view, **⏎** opens the card, **f** answers, **s** ships, **m** merges,
**c** cleans up, **⌘]** (Ctrl+] off the Mac) moves to the next agent waiting
on you, **⌘1–9** sends a quick reply; **?** lists them all. They come from
`keys/board.keys` (also in [docs/KEYBINDINGS.md](KEYBINDINGS.md)) and
none acts while you type in a field: **esc** leaves it.

The paperclip left of the chat's field (or a file pasted in the field) sends
a file to the agent, a screenshot as well as a log or a PDF, also to answer
its question: `omac serve` keeps it a week in `~/.local/state/omac/uploads/`
(readable by you alone). It shows as a chip above the field (its name, × to
take it out, red if the upload failed) and, when you send, its path is added
to the message, `Image: /path.png` or `File: /path.log`, which the agent reads. A text pasted
of 32 KB or more goes the same way, as a `.txt` file, rather than filling the
agent's context.

Before each of your messages, omac takes a snapshot of the task's files (a git ref of
its worktree, never pushed). Under a message of yours, **This turn** shows what the agent
changed after it, and **Go back before** puts the files back as they were before it, once
the agent is not working: commits and branch stay, the files as they are now are kept
first, and the field then holds a note for the agent. `OMAC_CHECKPOINTS=off` takes none.

**Hand over to another agent**, in the card's menu, gives the task to another agent
installed here in the same worktree:
the agent quits, and the other one starts told the first request, the latest exchanges
and command outcomes (20000 characters of them) and where the task
stands. It stays the worktree's agent from then on.

**Set aside**, in the card's menu, keeps a task as it is for later: its PR becomes a
draft, its agent quits, its worktree, branch and PR stay. It leaves *Needs you*, the loop,
the automatic CI and conflict fixes and the `OMAC_MAX_AGENTS` count, and waits in its own
*Set aside* stage until **Resume** makes the PR ready again and sends its agent what the PR
needs.

An agent can answer with a page rather than text: a chart, a table, a
diagram or a mockup it writes as a self-contained HTML file and gives to
`omac report --view`. The chat shows it above the report, in your theme's
colours, sandboxed: its scripts run apart from the cockpit and nothing is
loaded from the network. **Open big** shows it full screen.

An agent can also hand you a file to download (a CSV export, a PDF, a ZIP, an
image) with `omac report --file`. A PNG, JPEG, WebP or GIF image shows as a
thumbnail in the chat, under the agent's `omac report` call, and in an inbox
message that carries it: tap it to open the image viewer over the cockpit. Go to
the previous or next image with the arrows, ← and → or a swipe; close it with
**Close**, Escape, a tap beside the image, a swipe down or the back gesture. The
Captures tab shows its captures as thumbnails with their date and opens them in the same viewer. This works the same for a
task running on a worker: its captures and files reach the cockpit, the large
ones in pieces. On a phone, from the
home screen app, a file opens in a sheet of its own (**Done** brings you back)
instead of replacing the cockpit. A file is 25 MB at most, of a fixed list of types.

What you send stays at the bottom of the chat, and the agent's answer is written
under it, each word fading in, as the chat glides along. What the agent does shows
there too, a line per step (*I read Home.tsx*), folded in one line once it speaks
(*3 steps · 5 s*): click it to see them again.

While the agent works, what you send reaches it at its next step. The clock
beside the paperclip (or **⌥⏎**) holds the message instead until the agent
ends its turn: it shows *after this turn* in the chat, with **Cancel**, and
`omac serve` sends it once the agent is idle or done, one per turn, oldest
first; an agent that asks you a question keeps it held.

A tap on **OMAC**, top left, goes back to the Home and closes the open card.

When the agent has committed without pushing, the open card has a **Push N**
button (N commits not on GitHub yet) that pushes its branch, without opening a
PR. The panel at the right of the chat names its tabs. **Progress** says the step the agent is
on, its place (*Step 3 of 7*) and the others with their time, then the delivery (branch,
last commit, tests, PR, review, merge) and where the task runs (machine, model, account,
issue). It has one main button at its foot, the next
step of the work: **Commit**, **Push the branch**, **Create the PR** or
**Update the PR**, else **See PR #N**; **Open the front** is beside it while it runs, the other
actions in its ⋯ menu. **Diff** lists the files: a click opens one, a click on a line comments
it for the agent. **Browser** shows your page of the site, at a computer's or a phone's width, and says where the agent is: *Follow* shows its page live, a scroll or a click brings you back to yours. **Commands**
lists what the agent ran, a failure in red; a click shows its output.

On a wide screen (1100 px and more), where the Context column stands beside
the chat, the open task has no bar on top: its title and state are in the
Agents list, its actions in the **⋯** at the end of the Context's tabs (its
next step first, then everything the bar had, the front's pages, and
**Discard** and **Quit agent** apart), and its next step when it is not a
delivery one (**Clean up**, **Unpark**…) takes the place of the
button at the Context's foot. A PR ready to merge has its **Merge pull request**
button under *Delivery*, in the Progress tab, which plays the merge: the commits going to
the base come one by one, then *Merged N commits into main*
with the files merged.

When the agent stops with work left, omac delivers it itself:
what is left is committed, the project's tests run (the command saved in Settings, else what
the agent ran), the branch pushed and the PR opened or updated, assigned to
you; a failing hook, a refused push or a failed test makes the card say
*Not delivered* with the reason, which asks nothing and blocks nothing: you take over (a loop task's agent is told each new reason once, and the same refusal again changes nothing); its panel offers **Send back to the agent**
(the text, editable), **Retry the delivery** (once the cause is fixed by hand) and **Dismiss**, which, as for any
question, closes it without a word to the agent. `omac report` is
only for blocking, asking, a secret or a summary. A task whose branch is pushed is *In review* at once, and
GitHub is read again so the PR shows within seconds. Work not on GitHub waits on you; **Ship** and **Draft** stay as a
fallback among the card's secondary actions. **Merge** shows as soon as a PR is open,
asking first when its CI is running or red.

A tap on a card's project keeps only that project's cards, in every view
(Agents, Backlog, Journal) and in their counts; another project adds
its own. The chosen projects stay as badges under the tabs, **×** removes one.
The field beside them (**/** on the keyboard, **esc** clears it) keeps the
cards whose project, title, state or chips contain the typed letters, in
order. A tap on a section's title folds it (**show**) or unfolds it; Idle
starts folded, and the browser remembers what is folded, like the chosen
projects.

In a worktree of omac's repository, `omac serve --dev` serves that worktree's
web app on the port omac keeps for it (never another checkout's), beside the real `omac serve`, reading its
state without migrating its base, resuming its jobs or syncing GitHub a second time
([docs/ARCHITECTURE.md](ARCHITECTURE.md#dans-un-worktree)).

Shipping, merging, cleaning up, starting, starting a review (and the other
actions that take time) are **jobs**: the card says at once what it does
("shipping…") and its buttons wait, a toast says how it ended ("Merged #12",
or the reason in red). The bell in the top bar lists them: it rings, in blue,
with their count while they run, and that count turns red when one failed.
Its panel opens when a job starts, in this browser or another, and gives their
duration, the reason for a failure, **Retry**, **Dismiss** and
**Clear finished**. Jobs live in `omac serve`, not in the page: they survive
an iPad going to sleep or a reload, and every open browser sees the same list.
One job per card at a time. The CI of your tasks' PRs is there too: "CI on
#12 …" while it runs, then a toast when it passes or fails.

The robot head (the usage button) takes a colour: green when all is fine, citron
for attention, red when stuck. It takes the worse of the highest limit (citron
from 70 %, red from 90 %) and of the pace of Claude's weekly quota: the plan is
14 % a day, citron up to half a day ahead
of it, red beyond. Its tooltip gives the figures (share used, planned, gap, reset),
and the same line heads the usage panel. No colour without usage data.

The pulse icon beside the robot head gives the health of the machine omac runs on
(the VPS, or the Mac): the CPU omac uses against its quota when a systemd slice caps it
("4 cores for omac of 8"; the machine's load against all its cores beside it), or the load per core, memory used (`MemAvailable` on Linux), swap,
the free space of the disk of `$HOME` (and of `OMAC_HOME` or the worktrees when they sit
on another volume), uptime, host and OS, the agents running and Docker's containers.
The icon is green when the machine is healthy and turns amber at 70 % of a gauge, red at 90 %,
and amber under 10 GB of free disk or 2048 MB
of available memory, the same floors `omac doctor` warns at; its tooltip names the worst
measure. A measure the machine does not give shows a dash. `GET /api/health` serves it,
read at most every 30 s.

Every minute the Core also writes a sample of that consumption to `omac.db` (CPU user and system, 1 and 5 min load,
memory used without cache, swap, disk, and what was running: agents, Docker stacks, tests and builds), kept 90 days,
the samples of more than 7 days summed up by hour. Settings › System › Sizing shows the p95 and max of the CPU, memory and
swap over 7, 30 and 90 days, overall and by number of agents in parallel, and suggests a server size (vCPU, RAM) for
`OMAC_MAX_AGENTS` and for a higher value, with the rule: per number of agents the p95 of the 5 min load and of the
memory plus swap, a line through those points read at the wanted number, times 1.25, rounded up to a usual size.
`omac health --history [--json]` and `GET /api/health/history` give the same summaries.

The robot head beside the bell gives the usage of the agents' subscriptions:
the plan, each limit (5-hour session, week) with its gauge and the time until
it resets, the tokens of the last seven days and by model, one tab per agent.
It turns amber at 70 % of a limit, red at 90 %. `omac usage` reads one JSON
file per agent in `OMAC_USAGE_DIR` (`~/.local/state/omac/usage` by default).
omac writes Claude's itself: its limits come from Anthropic's usage API with
the sign-in Claude Code keeps (the Keychain on the Mac,
`~/.claude/.credentials.json` on Linux), its tokens from
the transcripts of `~/.claude/projects` of the last seven days (by day and by
model). Below, the tokens of the last seven days by project and by role (an
agent's worktree, or the companion's checkout), heaviest first.
`omac usage --audit [--days N] [--until YYYY-MM-DD] [--project NAME] [--json]`
breaks them down further, by role, model and token type, and by task with its
merged PR, its prompts and its blocked reports, and lists what it does not
count (`claude -p` calls). On Linux with Omarchy, they are those `omarchy-agent-usage-update`
writes (in `~/.local/state/omarchy/agents/usage`), and **Refresh** reruns it.
A Claude session past 5000000 tokens or
300 calls over the last hour opens a `token-burn`
anomaly. `omac watch`
reads the Mac's file again every 5 minutes, **Refresh** right away. The first
Keychain read may ask for access to `Claude Code-credentials`:
**Always Allow**, and macOS does not ask again. The token leaves the Keychain
only for the request's header: no file, no log. Without a Claude sign-in, the
panel says "Not signed in".
A task can ask to **wait for enough budget** (an option of Start, `omac loop start --wait-budget`):
before it starts, `omac watch` checks the quota of the account it will really use, how old
that reading is, the windows' resets, the other tasks on the account and the task's estimate
(`omac budget estimate`), with no model call. It holds the task, and says exactly why, when
the margin is not there, when the quota or the estimate is missing, old or too uncertain, and
tries again after a fresher reading or a reset. It never converts tokens to quota by a fixed
rate (only by what finished tasks measured), and never promises the task finishes.
When OMAC itself is behind, a dot shows on the **Machines** entry of the
navigation, and this server's card in that view says why: N commits of its
repository not fetched yet (`omac watch` runs a `git fetch` of `OMAC_HOME`
every `OMAC_UPDATE_CHECK` minutes, 15 by default, 0 for never), or the
checkout has already moved forward (a pull by hand or by the companion) but
`omac serve` still runs the code it started with. With nothing to fetch, its
**Restart** pulls, rebuilds the front even when nothing changed, and restarts
on demand. The card lists those commits; **Update & restart** (or **Restart**) runs
`omac update --restart`: the `--ff-only` pull, the usual rebuilds, then the
restart of `omac watch` and `omac serve` (their systemd services on Linux,
with `KillMode=process`: the restart only stops their own process, never the
agents' tmux server, started in a separate systemd scope). The page waits for
the new server and reloads by itself, service worker included; if it does not
come back within two minutes, it says to close and reopen the app. If the pull
fails (local changes, diverged branch), the card gives the error and nothing
restarts. The dot also lights when a worker runs another version of OMAC.

The Machines view is always in the navigation; without `OMAC_WORKERS` it only
has this server's card.

The Machines dot counts OMAC's own commits only. The agents' CLIs that are behind or
too old are on the robot button instead, with their number, and its Agents panel lists them: **Claude Code
2.1.289 → 2.1.302**, each with an **Update** button that runs the command
detected for that install (`brew upgrade --cask claude-code`, `claude update`,
`npm install -g …`; never one typed by the page). `omac watch` looks the
latest versions up once a day (`agents.json`, then `update.json`'s `agents`).
Agents already running keep their version until restarted. `omac doctor` shows
each agent's version, the latest and the update command; a Claude Code below
`OMAC_MIN_CLAUDE` (in `packages/agents/lib/agents.sh`: what OMAC depends on) fails it, and the
cockpit says it is too old. `omac agents` prints the same list. `install.sh`
installs Claude Code with its own installer (no sudo, it updates itself) and
falls back to the Homebrew cask.

On a wide screen as on a phone there is no header: the side navigation holds the
views (Home, Agents, To do, To read, Backlog, Machines, and
behind a *Show more* the Journal and Settings),
then the projects, each with its companion's face and state beside its name (a click opens
the companion, the gear shown on hover the project's page, a **+** adds one), the
logo at its top and, at its foot, the quota's round and the small icons: the search, the bell, ⋯ (the *System* panel:
the health, the agents' usage, the machines, the journal, the activity, and a refresh in its head) and the settings. The Backlog and Settings
each have a search field (⌘K goes there); in Settings it narrows the pages,
the OMAC tabs and their rows. The icons are JetBrainsMono Nerd Font glyphs,
thin and small.

**New issue** in the backlog or ⌘N on the keyboard
writes an issue: the
project, a title, a Markdown body with its preview. **Draft with AI** turns
the idea into a title and a body (`OMAC_DRAFT_CMD`, `claude` by default; the
title is its `TITLE:` line, or else its first line after a preamble or a code
block around it): it is a job, listed in **Jobs**, that comes back into the
composer as **AI draft ready**, even after a reload or an iPad going to sleep.
**Create** opens it on GitHub, then in the panel, ready to **Start**. Each
project's draft stays in the page until the issue exists, and a failing `gh`
says why.

**Attach** (or a pasted image, a file dropped on the body) attaches images and
files to the issue. GitHub's API cannot attach a file to an issue: OMAC
commits it on a separate branch of the repository, `omac-attachments`
(never merged), and inserts its Markdown link at the
cursor, an image as `![…](…)`. Whoever reads the repository reads its
attachments. At **Start**, OMAC downloads them and gives their paths to the
agent, which could not read them from a private repository's URL.

A task to ship (or idle, in review, ready to merge, or whose agent stopped)
has its **proof**: under the buttons, the chips of the last tests and lint the
agent ran (`tests ✓`, `lint ✗`, `stale` when it changed code since,
`untested` without tests) and what it says of its work (`omac report`).
**Proof** opens the section: those runs, the tests it declares, its PR title,
the lines of `omac check` and the front's screenshots, which a tap opens full
size. Opening it captures nothing: **Capture** takes the screenshots, as a
job, giving each page 30 s. Beside **Ship**, what is missing ("no
test run since the last edit"): a warning, not a block.

The gear at the top right (**Settings**, ⌘,) opens:

- **Projects**: each OMAC project and its settings (name, folder, dev command,
  URL path, Docker, base branch), kept by omac;
  **New project** declares one that lives elsewhere,
  **Remove** forgets its settings, **Clone from GitHub** clones an account's
  repository into `OMAC_DEV_DIR`, **Create on GitHub** creates a
  repository (account, name, private or public, and a brief), clones it into
  `OMAC_DEV_DIR`, opens issue #1 *Bootstrap <name>* from the brief and
  starts it at once with the choices its panel would offer: Agents follows
  the new agent. Both
  clone over HTTPS as `gh`'s active account, whatever SSH key the machine
  has; a Create whose repository is already on GitHub but not cloned (a
  failed clone) clones it and goes on.
  **Share** exports the project's config as a file and imports one. Its `.env*` files
  are read and written in place, permissions kept, or created from their
  `.example`.
- **Settings**: the settings of `config.sh` (projects folder, base branch,
  where the agents run, terminal, browser, merge method,
  `OMAC_SERVE_HOST`…), through `omac config set|unset`; an emptied field goes
  back to its default. *Login* starts OMAC at login (`omac login`). `omac watch` restarts by itself when
  `config.sh` changes: a new projects folder is taken without a terminal.
  `omac serve` must be restarted for a new address or a new port.
- **Agents**: how each one is signed in (otherwise the command to run on the
  machine: `omac provider login claude`; **Sign in…** for GitHub runs
  `omac github login` in the background, without a terminal: the page shows the
  one-time code and the `github.com/login/device` link, and the account appears
  once you approve it on GitHub), signing in without a
  terminal (Claude's subscription token: see above), those
  offered by `omac issue`, the API keys (kept by `omac provider key`, never sent back to
  the page), `agents.env` (the variables of the agents' sessions: Bedrock,
  `AWS_PROFILE`…).
- **Share to device**: one link per device, which opens the cockpit signed in
  on an iPhone or an iPad. You name the device, then **Pair**
  (`omac serve --share NAME`). Its link is shown only once, since it gives the
  whole cockpit: its QR code to scan with the camera (drawn by the
  page, nothing to install), **Copy link**, and
  the steps (Safari, then Share › Add to Home Screen, the device on
  Tailscale). **Devices** lists the devices with when they were last used.
  **Revoke** cuts one off: its link is refused from its next request, its
  streams close, it no longer rings, and the others keep theirs.
  **Revoke all** (`omac serve --new-token`) cuts them all off, without
  restarting `omac serve`: each one pairs again, and the browser that asks
  for it takes the new link of `default` at once.
- **Checks**: the output of `omac doctor`, by section (it warns under 10 % of
  disk left).
- **Disk**: the worktrees with no commit nor checkout for 14 days and no open PR, with what they weigh (`omac running --idle`).
  **Free the disk** deletes the `node_modules`, `vendor`, `.next`, `dist`,
  `build`, `.turbo` and `.cache` git ignores, and keeps the branch and the
  worktree; **Remove** removes the worktree. Each asks first, and **Remove**
  refuses a worktree with uncommitted or unpushed work. Worktrees share their
  project's Docker stack: no volume of their own to delete.
- **Appearance**: the colour theme (Indigo Citron, OMAC's own, dark or light, or Tokyo Night,
  Catppuccin, Gruvbox, Nord, Rosé Pine, Catppuccin Latte in light) and the
  font set (Hanken Grotesk with JetBrains Mono for data and code, Satoshi + JetBrains, Inter + JetBrains,
  Schibsted Grotesk + JetBrains, Atkinson Hyperlegible Next + Mono, IBM Plex Sans + IBM Plex Mono,
  Onest + Geist Mono, Martian + JetBrains,
  JetBrains alone, Space Grotesk + Inter, the system's). Kept in the browser: the iPad and the Mac each have their own.

```sh
omac start                      # opens the cockpit, or says what to open from another computer
omac serve --start --tailscale   # in the background, on the Mac's Tailscale address
omac serve --pair iPad           # a link for this device, and its QR code: shown once
omac serve --devices             # the devices, when added, when last used
omac serve --revoke iPad         # its link stops working; the others' do not
omac serve --new-token           # revokes every device
omac serve --qr iPhone           # pairs iPhone and opens its QR code in a window
omac serve --url                 # this Mac's address, with its token (the default device)
omac serve --stop
```

Open the address of `--pair` in Safari on the iPad, then
**Share › Add to Home Screen**: the app keeps its token. Without `--tailscale` (or `--host`,
`OMAC_SERVE_HOST`), the server only listens on `127.0.0.1`; never on every
address, since whoever reaches it types into the agents (see
[Security](SERVER.md#security)). With Tailscale, the address carries the machine's
MagicDNS name, over HTTPS (`https://<machine>.<tailnet>.ts.net:7685`, the
certificate of `tailscale cert`) when the tailnet has MagicDNS and HTTPS
certificates (Tailscale admin › DNS; `omac doctor` says what is missing);
otherwise over HTTP. Where the user cannot get a certificate (a shared VPS: `tailscale
cert` needs `--operator`, which would hand the agents the machine's Tailscale), an
admin runs `tailscale serve --bg --https=443|8443 http://<tailscale ip>:7685`: omac
detects that relay (a `http://` or `https://` target, by IP or MagicDNS name, whether
omac serve is on HTTP or HTTPS) or `OMAC_SERVE_PUBLIC_URL` and announces its address in
`omac serve --url`, the QR code and the notifications. Over HTTPS, the home-screen app also opens without a
network, in airplane mode: the last board it saw, marked "offline". It opens
on OMAC's dark screen and icon, without a white flash; an app added before
those launch images must be added again to take them. The tailnet's policy
must let the iPad reach the port, as for the monitoring
([docs/SERVER.md](SERVER.md#the-tailnets-policy)). An app added over
HTTP is sent to HTTPS; add it again from the new address so that it opens
offline. The web app runs on Safari 15 (iPadOS 15.8). `omac serve` starts
`omac watch` if it is not running, and needs Node 24 or newer: it runs OMAC
Core (`packages/*/core/`), which also reads GitHub, and shows the React front (built in `web/`),
built by `install.sh`, `omac update` or `omac serve` itself when it starts.
Design: [docs/COCKPIT.md](COCKPIT.md#les-notifications-sur-le-téléphone) (in French).

A task's front also opens from the iPad: with
`omac config set OMAC_FRONT_HOST tailscale`, its
**:3000 ↗** port on the card leads to `http://<MagicDNS name>:13000` (its port + 10000, so the front keeps 3000), served by
`tailscale serve` on the tailnet only. Without that setting, nothing changes:
the front stays on `localhost`.

## Beside a window manager

OMAC registers no keys of its own and runs beside any window manager. OMAC's
keys are listed once, in `keys/omac.keys`; `omac keys --bindings` prints them
(key, command, description), so that a window manager binds them to
`omac dashboard`, `omac inbox` and `omac issue`. When the cockpit is already
open, `omac inbox` and `omac issue` ask it for the view through `omac serve`:
every browser open on that server (the iPad included) then switches to it.
`omac login on` starts OMAC at login.

## The code

One engine decides: OMAC Core (`packages/*/core/`, Node 24) keeps the state omac decides on in
`omac.db`, runs the board's long verbs, the loop's decisions and the background work's
schedule, and serves the cockpit. The bash (`packages/*/lib/`) carries out the system primitives the
Core calls (`omac prim`: tmux, git worktrees, agents, hooks, macOS and Linux) and computes
the rows it hands to the Core.

| Path | Role |
| --- | --- |
| `bin/omac` | The command layer the keys call: loads the bricks' bash (`packages/*/lib/`) and the product's (`doctor.sh`, `update.sh`, `uninstall.sh`) and routes `omac <command>` |
| `packages/cockpit/lib/dashboard.sh` | `omac dashboard`: the cockpit's window on this machine, the shell side of the issue editor and of Settings |
| `packages/code/lib/state.sh` | The rows of the cockpit's state (`tasks.tsv`, `backlog.tsv`, `reviews.tsv`…), handed to OMAC Core, which keeps them in `omac.db` (`packages/base/core/put.ts`) |
| `packages/code/lib/board.sh` | The board's actions: answer, restart, ship, merge, clean up, backlog |
| `packages/agents/lib/sess.sh` | The agents' sessions, tmux in the background: list, read, keys, prompts, worktrees |
| `packages/base/lib/prefs.sh` | What Settings reads and writes: `omac config`, `omac login`, `omac github`, `omac prefs` |
| `packages/agents/lib/transcript.sh` | `omac transcript`: an agent's conversation, read from its Claude Code transcript, as JSON |
| `packages/base/lib/platform.sh` | What changes between macOS and Linux: notifications, browser, clipboard, terminal, secrets, services at startup |
| `packages/base/lib/phone.sh` | Notifications on the phone: ntfy, a webhook and Web Push (`packages/cockpit/core/webpush.ts`), `omac notify` |
| `packages/cockpit/lib/serve.sh`, `packages/*/core/`, `web/` | `omac serve`: OMAC Core (`packages/cockpit/core/server.ts`), the state's only source (`omac.db`), the board's verbs (`packages/code/core/flows.ts`), the loop's decisions (`packages/code/core/loop.ts`) and the scheduler (`packages/base/core/scheduler.ts`), and its React front for the iPad (`web/`, with the shared files of `packages/cockpit/serve/web/`) |
| `packages/code/lib/prim.sh` | `omac prim`: the system primitives the Core calls, one JSON line and a stable exit code each ([docs/PRIMITIVES.md](PRIMITIVES.md)) |
| `packages/code/lib/front.sh` | A task's front on the tailnet (`OMAC_FRONT_HOST`): one `tailscale serve` per port |
| `update.sh` | `omac update`: the pull, OMAC Core's packages, the front, the restart and the rollback |
| `packages/code/lib/folders.sh` | OMAC's folders (`~/.config/omac`, `~/.local/state/omac`), moved once from their old names |
| `uninstall.sh` | `omac uninstall`: OMAC off the machine, asking before the agents' sessions, the clone and the state |
| `keys/omac.keys` | OMAC's keys, for a window manager to bind (`omac keys --bindings`) |
| `tmux/omac.conf` | The config of OMAC's tmux server |
| `config.sh` | The machine's own choices (ignored by git): see `config.sh.example` |

