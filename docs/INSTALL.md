# Installing OMAC

[Back to the README](../README.md) · [Lire en français](INSTALL.fr.md)

## Install

You need:

- **macOS 15** (Sequoia) or later, with an administrator account if Homebrew is not there yet. Or **Linux** with `curl`.
  The installer brings the rest ([Homebrew](#homebrew-on-a-mac) on a Mac, `sudo` on Linux).
- **A Claude account**: the installer brings Claude Code, the cockpit connects it.

In a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
```

The installer clones over HTTPS, without `gh` nor a GitHub account.
`OMAC_REPO=owner/name bash` (or `OMAC_GIT_URL`) after the `|` installs another repository; a private one
takes `gh auth login`, then `gh auth setup-git`, first. A clone keeps the repository it came from:
`omac update`, and the installer run again, follow it.

It asks one question, which says what it will install and whether `sudo` serves, then shows a bar that moves by
real steps: the tools, Node, Claude Code, the packages, the cockpit, the service. It ends on the **address of your
cockpit**, once it answers. Its first steps connect Claude and GitHub, ask who signs your commits when git does not know
it, and launch a first task. On a server without a screen, it gives what to open from your computer
([On a headless server](SERVER.md#on-a-headless-server)).

Later, `omac start` opens the cockpit again (in a terminal opened before the install, `~/.local/bin/omac start`).

The detail is in `~/.local/state/omac-install.log`. When a step fails, the installer says which one, why, and the end of
that log; run it again once it is fixed, what is done is not done twice. Without a terminal, or with `NO_COLOR` or a
narrow one, it writes plain lines.

`omac doctor` checks the machine at any time. Its first section, **First steps**, says what is left; what only some
projects need (Docker, lazygit, lazydocker, a Chrome for the QA browser) is listed apart, under **Optional**.

The installer clones OMAC's `main` branch into `~/.local/share/omac`
(`OMAC_DIR` to change it; [Updates](#updates)), or runs from a clone (`./install.sh`). On a Mac, Homebrew
brings each missing tool: `git`, `jq`, `tmux`, `curl`, `gh`, `node` (24 or newer, for OMAC Core),
`terminal-notifier`, and Claude Code when its own installer cannot. It links `omac`
into `~/.local/bin` (added to the `PATH` in `~/.zshrc` if it is not there), and
starts `omac watch` and `omac serve` at login. Run again over an install whose start at login you turned off, it
leaves it off. The cockpit is in the browser (below): nothing to build or sign.

Its options go after `bash -s --` (`curl -fsSL … | bash -s -- --yes`):

| Option | Effect |
| --- | --- |
| `--yes` | Do not ask: install every missing tool (the Mac's password is still asked when Homebrew is missing) |
| `--branch NAME` | Clone another branch than `main` (also `OMAC_BRANCH=NAME`) |
| `--no-browser` | Neither wait for the cockpit nor give its address: the Mac app ([apps/mac](../apps/mac/README.md)) opens it in its own window |

<a id="homebrew-on-a-mac"></a>
**Homebrew, on a Mac.** When it is missing, the question says so and the installer brings it, with the official one of
[brew.sh](https://brew.sh). It also brings Apple's command line tools, `git` among them: allow several minutes. Your Mac's
password is asked right after your yes, by `sudo`; omac neither reads nor keeps it, and the permission is given back as soon
as Homebrew is there. A Homebrew already installed but not on the `PATH` is found (`/opt/homebrew`, `/usr/local`) and added to
`~/.zprofile`. Refused, nothing is installed and the commands to run are shown. The installer stops, and says what to do, when
your account is not an administrator, the password is refused or Homebrew fails. Without a terminal no password can be asked:
install Homebrew first.

**On Linux**, the same `install.sh` installs the CLI, `omac watch` and
`omac serve`: the cockpit as an app window (and on the iPad). It installs the missing tools (git, curl, tmux,
jq, sqlite3, perl, lsof, libatomic, and gh and qrencode when it can) with apt, dnf, pacman or zypper, through
`sudo` when it is not root, after your yes (or `--yes`); refused or failed, it stops on the exact command to run.
Node 24, pnpm and Claude Code go to `~/.local`, without sudo;
it runs `omac watch` and `omac serve` as systemd user services
(`omac login on`) ([On Linux](SERVER.md#on-linux)).

**On a Mac**, nothing to build, sign or download from a release.
The cockpit is `omac serve`'s, in the browser, as on Linux:
`omac start` opens it as a Chrome app window (no
tabs or address bar; a tab in another browser), and `omac login on` starts
`omac watch` and `omac serve` at login. To keep it in the Dock as an app:
**File › Add to Dock** in Safari (macOS 14 or later), or the install icon at
the end of the address bar in Chrome. Once `omac start` has opened it, the Dock app opens signed in, straight on the board.
OMAC registers no global keys: a window manager can bind them
([Beside a window manager](GUIDE.md#beside-a-window-manager)).

Tailscale is not needed: locally, `omac serve` listens on `127.0.0.1` and the
Mac's browser opens it there. Tailscale only serves to open the cockpit from
another device, an iPad or a phone (`omac serve --tailscale`,
[Tailscale](ARCHITECTURE.md#tailscale)).
OMAC offers no public relay instead: it would put `omac serve`, which drives
the agents, on the Internet behind its token alone
([why Tailscale and not a public relay](ARCHITECTURE.md#pourquoi-tailscale-et-pas-un-relais-public)).

On first launch, OMAC opens its settings on the checks (`omac doctor`).
`omac update` fetches the changes;
`omac update --restart` then restarts `omac watch` and `omac serve`. OMAC Core's
packages and the cockpit's front are installed and built beside the ones in
use: when npm or the build fails, nothing is restarted and the server keeps
running, and `omac update --rollback` goes back to the version before the last
update. The first
`omac` of a version that renames them moves OMAC's folders once to
`~/.config/omac` and `~/.local/state/omac`, and leaves the old name as a link
for what already runs (`packages/code/lib/folders.sh`).

`omac uninstall` takes OMAC off the machine: it stops `omac serve`
and `omac watch`, removes the login item (or the systemd units), the
`~/.local/bin/omac` and `~/.config/omac` links. It
asks first: before stopping the agents' tmux sessions, which it lists, before
removing the clone, and before removing the state, `~/.local/state/omac` (the
serve tokens, push subscriptions, history, and the API keys saved in
Settings). `--yes` answers yes to each. A clone that is one of your projects
stays, as do the projects, their worktrees and a `config.sh` linked from
elsewhere; it ends with what is left (the `PATH` line in `~/.zshrc`).

### Updates

The clone follows `main`, and `omac update` (or **Update & restart** in the
cockpit's Machines view) brings every merged commit. `omac doctor` says which
branch it follows (Install › Branch). A clone on another branch: `git -C ~/.config/omac switch main`, then
`omac update` (the installer, run again, switches a clone whose branch is gone
from GitHub itself).

The QA run's browser (`omac qa browser PATH` prints its `--mcp-config`) is
[`@playwright/mcp`](https://github.com/microsoft/playwright-mcp), a dependency of
OMAC Core: headless, profile kept in memory (none of your cookies or
passwords), the Chrome that `omac doctor` reports, requests limited to the
task's front origin, screenshots saved in the task's proof folder. It can
click, fill and submit forms; it cannot run scripts in the page. The origin
filter does not follow a redirect the front itself sends elsewhere.

`omac qa run PATH` starts the QA agent on a task's worktree: one ephemeral,
read-only `claude -p` (its model is `OMAC_QA_MODEL`
in `config.sh`) that reads the issue and its comments, checks each acceptance
criterion on the task's front with the browser above, and ends with its
verdict. If the front does not answer, no agent starts and the run is
recorded as `ignore` with the reason; the Supervisor refuses it any write,
commit, push or GitHub change. `OMAC_QA_DRY_RUN=1` marks the verdict as shown,
never acted on.

The QA run's `claude -p` runs in `--permission-mode dontAsk`: only its listed tools run,
no free Bash, `browser_evaluate` only for same-origin `fetch` calls on the local front, and it is denied any read of a `.env*` file (Read,
Grep, Glob, and the Bash commands that read a file); its log `qa-run.jsonl` is mode 600.

A front behind a login: put the project's test account in Projects ›
the project › *QA* › *Test account* (its login and password, kept in omac's state folder, mode 600,
never in the worktree). The task's agent only lists the names of the keys in the PR's
*QA* section. Without that file, the `QA_TEST_*` lines of the worktree's `.env.local`
(or `.env`) are still used. For the run only, the account goes to a mode 600 file in
omac's state folder, handed to the browser's `--secrets`, and removed when the run ends
(timeout or crash included). A login the QA could not pass ends as `unclear` with the
keys it needs (`needs_account`): the task's QA view and the loop's card say which keys to
put in the test account and open it; **Run QA again** reads the new file. The QA agent is told the names, never the values: it types
a name in `browser_type` / `browser_fill_form`, the browser puts the value in and
replaces it by `<secret>NAME</secret>` in every answer. Not masked: screenshots (a
password field shows dots) and a value the page shows encoded. This is no sandbox: the
project's `.env*` files stay in the worktree for its dev server, and only the
permissions and the deny rules keep the QA agent from them.

The browser of a task's Claude and of a free session gets the same account, on this
machine and on a worker, from its next start or resume: they too only know the names.

## Troubleshooting

When something does not work, run `omac doctor`: it checks the cockpit's
front, the apps, tmux, `gh`, the agents, Docker and the tools OMAC
depends on, and says how to fix each problem it finds.

`omac dashboard --select CARD` opens the cockpit on a card
(a worktree path, `review|<root>|<n>` or `issue|<root>|<n>`); `--issues` on
the backlog, `--inbox` on *Needs you*, `--settings` on the
Settings. The page is `omac serve`'s, its actions
are `omac dashboard --act board …` (`packages/code/lib/board.sh`).

