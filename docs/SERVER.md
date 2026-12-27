# OMAC on a server

[Back to the README](../README.md) · [Lire en français](SERVER.fr.md)

Security of `omac serve`, Linux, a headless server or a shared VPS, workers, and what comes back after a restart. Tailscale and the iPad web app: "From the iPad" in [GUIDE.md](GUIDE.md#from-the-ipad-or-any-browser).

## Security

`omac serve`'s token gives control of the machine, by design. Whoever has it
answers the agents, which run what they are asked; it also writes the
`config.sh` settings from Settings, including `OMAC_TERMINAL`
and `OMAC_DRAFT_CMD`, command lines OMAC runs. That is intended for one
person, on their machine and their tailnet: it is not an access to share.

- **Where it listens.** `omac serve` only listens on `127.0.0.1` or on the
  machine's Tailscale address (`--tailscale`, `OMAC_SERVE_HOST`), never on
  every address (`0.0.0.0`, `::`): the server refuses to start that way, and
  Settings refuses that setting. Only this Mac and the tailnet's devices reach
  it. Do not set `OMAC_SERVE_HOST` to an address on a local or public network,
  and do not expose its port through `tailscale funnel` or a router's port
  forwarding.
- **Behind `tailscale serve`, only locally.** `OMAC_SERVE_HOST=127.0.0.1`,
  `OMAC_SERVE_PUBLIC_URL=https://<machine>.<tailnet>.ts.net:8443` and, as an
  admin, `tailscale serve --bg --https=8443 http://127.0.0.1:7685`: no plain-HTTP
  door on the Tailscale address (`omac doctor` reports it). To also require the
  user's Tailscale identity, `OMAC_SERVE_TAILSCALE_USERS="me@example.com"` in
  `config.sh`: a request needs the token and that login (a `tagged-devices`
  machine has none: 401); `omac serve --url` here keeps the token
  alone. Pair it with a Tailscale policy that lets only members reach the
  machine, with a `tests` entry denying a tagged device ports 8443 and 7685
  (example in [SECURITY.md](../SECURITY.md)).
- **The link is the token.** Each device has its own. The addresses of
  `omac serve --pair`, of **Share to device** and of `omac serve --url`, and
  the QR codes, carry it (`#token=…`). Send them to no one, do not paste them
  in a ticket, a chat or a screenshot. The tokens are kept hashed in omac's
  state folder (`serve.devices`, readable by you alone), outside the
  repository. Only this Mac's, the `default` device
  (`--url`), is also kept as is (`serve.token`). The former single token
  became `default`: the update signed no one out.
- **A lost device or a leaked link:** `omac serve --revoke NAME` (or
  **Revoke** in Settings › OMAC › Server › Share to device, where each device shows when it
  was last used). Its link is refused from its next request, its open streams
  close and its notifications stop, without restarting `omac serve`; the
  other devices keep theirs. Not knowing which one, `omac serve --new-token`
  (**Revoke all**) revokes them all: each one pairs again.

A vulnerability to report: [SECURITY.md](../SECURITY.md).

## On Linux

With Omarchy, `omac dashboard` opens the cockpit in its app window
(`omarchy-launch-or-focus-webapp` on `omac serve --url`); run again, it brings
back the same window. Without Omarchy, OMAC takes what it finds: the cockpit
opens as a Chromium app window (`--app`, or Chrome, Brave, Edge, Vivaldi;
`OMAC_BROWSER` to pick one), otherwise in a browser tab; omac writes the usage
records itself. `omac doctor` says what is missing,
without failing anything.

### On a headless server

On a Linux server with no desktop (a VPS in the tailnet), `install.sh` installs
Node 24 (the official binary, checksum verified, in `~/.local`), turns on
`loginctl enable-linger` so `omac watch` and `omac serve` start at boot with no
one logged in, and sets `OMAC_SERVE_HOST` to the Tailscale address. Plan 4 to 8
vCPU and 16 GB for a few agents at a time with their builds and Docker, and at
least 10 GB of free disk (`omac doctor` warns below 10 GB of disk or 2 GB of
memory). The installer ends on what to open from your computer, and
`omac start` says it again: the Tailscale address and its QR code when the server is on your tailnet; else a command
to run on your computer, `ssh -L 7685:127.0.0.1:7685 you@server`, then the address to open while it stays connected
(port 7685 must be free on your computer: an omac that runs there holds it). Claude and GitHub are connected in the
cockpit, no terminal needed; to limit GitHub to some repositories, `gh auth login` with a fine-grained token
(contents, issues and pull requests). A server
has no Secret Service: keys typed in Settings go to `~/.local/state/omac/secrets`
(mode 600); API keys can also go in `agents.env`. Open no port to the Internet:
`omac serve` only listens on the Tailscale address. `omac doctor` has a "Server"
section that leaves red only what a person must do. Design:
[docs/ARCHITECTURE.md](ARCHITECTURE.md#omac-sur-un-vps) (in French).

On a VPS that already runs other services, one command by an admin sets up a
dedicated user, rootless Docker (the system's Docker is left alone), memory and
CPU ceilings, Chrome and Claude Code, and can be run again:
`git clone https://github.com/getomac/omac.git /tmp/omac && sudo /tmp/omac/install.sh --shared-vps [--user omac] [--memory 8G] [--cpus 4]`;
`--uninstall` undoes it. All that is left to type, as that user, is
`gh auth login` and `claude` then `/login`. The cockpit's HTTPS goes through
`tailscale serve`, run once by an admin (the command is in
[GUIDE.md](GUIDE.md#from-the-ipad-or-any-browser)); design and limits: "VPS
partagé" in [docs/ARCHITECTURE.md](ARCHITECTURE.md#vps-partagé).

### The tailnet's policy

The tailnet's policy (`grants`) decides who reaches port 7685; the token decides
who acts. A policy that allows everything also lets your clients' machines reach
it, stopped by the token alone. To keep omac between your own devices:

```jsonc
"grants": [
  // Each member reaches omac serve on their own devices
  { "src": ["autogroup:member"], "dst": ["autogroup:self"], "ip": ["tcp:7685"] },
  // An iPad tagged tag:kiosk: the machine running omac serve, by its alias in "hosts"
  // { "src": ["tag:kiosk"], "dst": ["omac"], "ip": ["tcp:7685"] },
]
```

On Linux, a firewall can block the port even when Tailscale allows it:
`sudo ufw allow in on tailscale0 to any port 7685 proto tcp`. A task's front
served on the tailnet (`OMAC_FRONT_HOST=tailscale`) is on its port + 10000,
under the same policy.

### OMAC in Docker

To try omac on a shared VPS without touching its services, omac and its agents
can live in a container (`compose.yaml`): capped memory, CPUs and processes, a
non-root user, nothing published on the host, no Docker socket. On the VPS, with
Docker and its Compose plugin, clone the repository and write a `.env` next to it:

```
TS_AUTHKEY=tskey-auth-…     # a reusable key from the Tailscale admin
TS_HOSTNAME=omac            # the container's MagicDNS name
OMAC_MEMORY=4g
OMAC_CPUS=2
```

Then `docker compose up -d --build` (the first start installs omac in the volume,
2 to 5 minutes: `docker compose logs -f omac`), sign in once with
`docker compose exec -u omac omac gh auth login` and
`docker compose exec -u omac omac claude` then `/login`, and open the address of
`docker compose exec -u omac omac omac serve --url`. Tailscale runs inside the
container: the host needs neither Tailscale nor an open port. The `omac-home`
volume keeps the config, the sign-ins and the worktrees across
`docker compose down` and a rebuild. Update with
`git pull && docker compose up -d --build`; `docker compose down --volumes` also
erases the data. Not supported there: projects with a Docker stack, the QA
browser, and `omac update` (the image carries the version).

### A machine that runs tasks for the VPS: a worker

A Mac or a Linux mini-PC of the tailnet can run tasks the VPS decides
(`OMAC_WORKERS=on` on the VPS, [docs/WORKERS.md](WORKERS.md)). On the VPS,
`omac worker pair NAME` prints the URL and the token; on the machine, one command
installs only what a worker needs (git, Node, tmux, jq, sqlite3, gh, Claude Code: no app,
cockpit, `omac serve` nor `omac watch`), joins the Core and starts the worker
with the session:
`curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash -s -- --worker URL TOKEN`
(`omac worker pair` prints it whole: a VPS that follows another repository adds `OMAC_REPO=owner/name`, since a worker
runs its Core's very commit)
(`omac worker setup URL TOKEN` on a machine that already has omac). Then
`gh auth login`. Claude needs no sign-in on the worker: a task runs on an
account of the VPS's pool, picked by the VPS, whose `claude setup-token` you
keep in **Settings › Accounts › Claude accounts for workers**; the VPS gives
it to the worker for that task alone, and warns a month before it expires.
A worker forces its mode: its
tasks' fronts are served on the tailnet and open from the cockpit, no browser
window and no notification on the machine; `omac doctor` and `omac update`
stay a worker's. The first Start of a project the worker does not have clones
it into its projects folder, with the VPS's settings of the project (dev
server, URL path, Docker, test command, worktree setup, fast checks); a secret
(`.env`, `agents.env`) never leaves the VPS, only the Claude token of the task.

### After a restart

The tasks in progress come back after a restart (`omac restore`, `packages/code/lib/restore.sh`): on
each pass, `omac watch` notes those whose agent works, waits for an answer or
finished without being read, and those whose front runs. When it starts with
no tmux session left (after a restart), it rebuilds their sessions as when
opening them: the agent resumed on its conversation, without a new prompt,
the front restarted, and each project's companion on its own; a
notification says "OMAC restored N tasks". An idle or merged task does not
come back, nor does a session closed by hand. `OMAC_RESTORE=0` turns it off;
`omac restore` runs it by hand.

