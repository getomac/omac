# Security

OMAC drives coding agents on your machine. Its cockpit, `omac serve`, gives
whoever reaches it with a valid token control of that machine, by design:
they answer the agents, which run what they are asked, and they write the
settings of `config.sh`, some of which are command lines OMAC runs
(`OMAC_TERMINAL`, `OMAC_DRAFT_CMD`). OMAC is built for one
person, on their own machine and their own tailnet. This page says how it
stays that way, and how to report a flaw.

## Reporting a vulnerability

Report it privately, on GitHub: **Security › Report a vulnerability** on this
repository. Please do not open a public issue for it. Say what you did, what
you could reach, and which OMAC you run
(`git -C ~/.config/omac rev-parse --short HEAD`).

Only the last version is supported, the head of `main`: OMAC updates from it
(`omac update`), and a fix goes out as a new version.

## Threat model

Read this before adding a refusal, a wait or a confirmation, and before
touching secrets or access.

### What we protect

The machine and the accounts signed in on it; the secrets (`.env` files, keys,
the keychain, the credentials vault, the devices' tokens); the code and its git
history; the projects' data; and the user's word: an agent never answers in
their place.

### Against whom

| Threat | What stands in the way |
| --- | --- |
| A stranger who wants the cockpit | the tailnet, then a token per device ([below](#what-omac-serve-exposes)) |
| A leaked link, a lost device | each device is revoked on its own |
| Another device of the tailnet | a Tailscale policy and, optionally, the user's Tailscale identity |
| An honest agent's mistake, the everyday case | the worktree guard; with the Supervisor on, its refusals too. They lower the risk, they do not remove it ([what holds today](#what-holds-today)) |
| A text from outside (a mail, a message) that gives an agent orders | what reads the mails has read-only tools, named one by one, and so have the routines on Gmail and Google Calendar; what the triage prepares leaves only through a card the user accepts |
| An agent that sends or deletes a mail, or changes the calendar, through Claude's own connectors | Claude Code asks the user first, whatever the agent's mode ([what stays free](#what-we-accept)) |

### What we accept

- **Whoever holds a valid token controls the machine.** That is what the
  cockpit is for.
- **An agent has the rights of its system user.** One that really looks for a
  secret can reach it, the vault's key included: the rules stop a mistake, not
  a hostile agent.
- **The companion that carries out an accepted card could stray from it.** Its
  instructions hold it, not a check.
- **A mistake that can be undone.** It costs less than an agent stopped for
  nothing. Tidying a mailbox (labels, archive, drafts, out of the trash) asks
  nothing.
- **A tool a connector would add under a name of its own.** What asks is a list
  of names: `claude_google_ask_rules` in `packages/agents/lib/accounts.sh`.

### What deserves a block

Only what cannot be undone, or is dangerous. This is the test a refusal must
pass to exist, not a list of what every installation refuses.

- **Deserves a block**: a force push; a deletion or a write outside the
  worktree (temporary folders aside); a secret that leaks; a `sudo` really run;
  turning these rules off, or answering in the user's place.
- **Deserves to wait for the user, on autopilot**: a migration, a sensitive
  path (`OMAC_AUTOPILOT_HOLD`), a risk the review flags.
- **Everything else warns or passes**, a plain push included, to `main` too: a
  revert undoes it. In doubt between blocking and warning, warn.
- **A new guard names the irreversible loss it prevents.** Without one, it is
  not added.

### What holds today

The worktree guard always holds; the other refusals below need the Supervisor
(`OMAC_SUPERVISOR=on`), which is **off by default**. The full list of rules is
in [docs/SUPERVISOR.md](docs/SUPERVISOR.md) (in French).

- **Always**: a task's agent is refused a write in another checkout of its
  repository, through the edit tools or a Bash line that moves there (`cd`,
  `git -C`). The guard does not read every path of a command: a `cp` or a
  redirection to such a path is not refused.
- **With the Supervisor on**: a force push, `sudo`, and an `rm -rf` of an
  absolute path outside the temporary folders, of the home folder, or of the
  current folder or its parent.
- **Secrets, with the Supervisor on**: Claude Code's `Read`, `Grep` and `Glob` on
  `.env*`, `*.pem`, `*.key` and `.ssh/`, and the macOS keychain's passwords
  through `security`. A `cat .env` in the Bash of a task's agent is **not**
  refused; in the QA run's, it is.
- **A project's test account** (Projects › QA) is made for the agents, on the
  local site and the preprod. It is kept in mode 600 files outside the
  worktree, and never goes into a brief, a command's arguments, `omac.db` or a
  log; a worker asks for it by its task's lease. The browser types a value from
  its name and hides it in its answers. That is **not** a lock: the agent runs
  as the same user, so a `cat` in its Bash or a `browser_evaluate` on the page's
  field can read it, and nothing but the brief keeps it off production. Give a
  test account, never a real one.
- **What you type in an agent's browser** (the task's Browser tab, « Take over »)
  goes to the page and is written nowhere by omac: no log, no `omac.db`, no
  history. Once you give it back, omac takes it out of every text the browser
  answers or writes for the agent, and the fields you typed in show dots. It is
  **not** hidden when the site shows it again elsewhere on the page (a capture
  taken then has it) or transforms it (a hash, base64). The browser opens no
  port: it is reached by a socket only your user can open, and by the cockpit's
  own identity. Like the rest, that is no lock against an agent that runs as
  you.
- **Secrets, always**: the commit omac makes when it delivers refuses a `.env`
  file (`.env.example` and the like aside). A commit the agent makes itself
  does not go through that check.

## What `omac serve` exposes

- **Tailscale only, nothing on the internet.** `omac serve` listens on
  `127.0.0.1`, or on the machine's Tailscale address when asked
  (`--tailscale`, `OMAC_SERVE_HOST`; `127.0.0.1` behind `tailscale serve`, below). It never listens on every address
  (`0.0.0.0`, `::`): the server refuses to start that way, and Settings
  refuses the setting. Only this machine and the devices of your tailnet
  reach it. Do not point `OMAC_SERVE_HOST` at a local or public network's
  address, and do not expose its port through `tailscale funnel`, a reverse
  proxy or a router's port forwarding.
- **Behind `tailscale serve`, listen on 127.0.0.1 only.** With
  `OMAC_SERVE_HOST=127.0.0.1`, `OMAC_SERVE_PUBLIC_URL=https://<machine>.<tailnet>.ts.net:8443`
  and, as an admin, `tailscale serve --bg --https=8443 http://127.0.0.1:7685`, the
  tailnet reaches the cockpit only through the relay's HTTPS. Listening on the
  Tailscale address as well leaves a second door, in plain HTTP, that skips the
  relay: `omac doctor` reports it.
- **Optionally, the Tailscale identity as well.** `OMAC_SERVE_TAILSCALE_USERS="me@example.com"`
  (in `config.sh`, not a Setting): a request needs its token **and** the
  `Tailscale-User-Login` header `tailscale serve` adds for a user, one of that
  list; otherwise it gets a 401. A `tagged-devices` machine has no such header,
  so it is refused. The header only counts on 127.0.0.1, behind the relay: on
  the Tailscale address any device could send it, so `omac serve` refuses to
  start with the option on another address (or in a container).
  `omac serve --url` on the machine (loopback, no `X-Forwarded-For`, a local
  `Host`) keeps the token alone.
- **A Tailscale policy that backs it.** Let only members reach the machine, and
  no tagged device open a connection to it; the console refuses a policy that
  fails its tests:
  ```json
  "acls": [{ "action": "accept", "src": ["autogroup:member"], "dst": ["autogroup:self:*"] }],
  "tests": [{ "src": "tag:client-vps", "deny": ["<machine>:8443", "<machine>:7685"] }]
  ```
  Check it from a tagged server: `curl -sk -m 5 https://<machine>.<tailnet>.ts.net:8443/`
  must time out. If omac's machine is itself a tagged device (a server usually
  is), `autogroup:self` does not cover it and members lose the cockpit: name
  its tag as the destination instead (`"dst": ["tag:<omac-tag>:*"]`), keep the
  rules that machine needs towards the others, and test both directions.
- **Tailnet Lock, so Tailscale cannot add a device.** Tailscale never sees the
  traffic, but its coordination server hands out the tailnet's keys. With
  Tailnet Lock, a device joins only once signed by a key you hold:
  1. Pick 2 or 3 signing nodes with the CLI (Linux, macOS, Windows), e.g.
     omac's machine, your Mac and another server. On each, `tailscale lock
     status` prints `This node's tailnet-lock key: tlpub:…`. Remove the
     devices you no longer use first: the ones present when it starts are
     signed.
  2. From one of them: `tailscale lock init --gen-disablements 3 --confirm
     tlpub:<A> tlpub:<B> tlpub:<C>`. It prints the disablement secrets: store
     them offline with your recovery codes, never on the machines nor in a
     chat; anyone holding one can turn the lock off. Decline a disablement
     secret for Tailscale's support.
  3. `tailscale lock status`: enabled, your keys trusted, no device locked
     out. Then open the cockpit from each device.
  A new device waits until a signing node runs `tailscale lock sign
  nodekey:…` (the console shows it); a server joining with an auth key gets
  it pre-signed (`tailscale lock sign tskey-auth-…`). Lost signing node:
  `tailscale lock remove tlpub:…` from another. Last resort: `tailscale lock
  disable <secret>`. Losing every signing node and every secret leaves only
  recreating the tailnet: keep the nodes on different machines.
- **The account behind the tailnet.** Whoever controls the identity provider
  account you sign in to Tailscale with controls the tailnet: give it a passkey
  or a strong second factor.
- **A token per paired device.** Each device gets its own token when you pair
  it: `omac serve --pair NAME`, or Settings › Share to device. Its link and QR
  code are shown once. OMAC keeps only each token's SHA-256, in its state
  folder (`serve.devices`, readable by you alone), outside the repository.
  Only this machine's own token, the `default` device (`omac serve --url`), is also kept as is (`serve.token`, readable by you
  alone). Every request needs a token (`Authorization: Bearer`, or `?token=`
  for the event stream).
- **Revocable one by one.** `omac serve --revoke NAME`, or **Revoke** in
  Settings › Share to device, where each device shows when it was last used
  (`omac serve --devices`). Its next request is refused, its open streams
  close and its notifications stop, without restarting `omac serve`; the
  other devices keep theirs. Not sure which one leaked: `omac serve
  --new-token` (**Revoke all**) revokes them all, and each device pairs
  again.
- **The link is the token.** The addresses of `omac serve --pair`,
  `omac serve --url` and Share to device, and their QR codes, carry it
  (`#token=…`, a fragment the browser never sends to the server). Send them
  to no one; do not paste them in a ticket, a chat or a screenshot.
- **No other origin.** No CORS header lets another origin in. The cookie the
  home-screen app signs in with (`HttpOnly; SameSite=Strict`) is accepted by
  `GET /api/session` alone, never by a POST. Each action's arguments are
  checked against the cockpit's state: a path must be a known task, a root a
  known project; there is no free-form verb.

## Secrets

- **Agents' API keys and Claude's subscription token** live in the login
  keychain on macOS, the Secret Service on Linux (`omac provider key`), given
  through stdin, never sent back to the page.
- **A secret an agent needs** (`omac report --secret KEY`) is typed in a
  masked box of the cockpit, never in the chat: it is written to the
  worktree's `.env`, and the agent only reads "KEY set in .env".
- **Secrets travel** over Tailscale (WireGuard), and over HTTPS when the
  tailnet gives a certificate. `omac serve` passes them to `omac` on stdin
  only, never in argv or the environment, and never logs a request body.

## What leaves the machine

With an Asana key in the vault, omac reads the tasks assigned to you, and
closes or reopens one when you tick it in « My tasks », or when you accept a
card that says so. No agent's tool leads there: what an agent says of a task it
was handed stays in omac, which asks you.

Notifications on the phone carry the task's title, the event, the agent's
name and a link to the card; never the token, code or a command's output.
Through Web Push they are encrypted for the subscribed device (the push
service only sees their size), and add what the agent said. ntfy.sh sees what
it relays, and whoever knows the topic reads it: the topic is secret, and you
can host ntfy on your tailnet instead ([docs/COCKPIT.md](docs/COCKPIT.md#les-notifications-sur-le-téléphone), in French).

