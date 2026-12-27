# shellcheck shell=bash
# omac — `omac worker`, the workers brick: a machine of the tailnet that runs tasks for the Core (#1155, docs/WORKERS.md).
# On the VPS, `omac worker pair NAME` makes the worker's token (it opens /api/worker/* and nothing else, and
# `omac serve --revoke NAME` takes it back). On the machine, `omac worker join URL TOKEN` keeps them, `omac worker
# install` starts the daemon with the session (launchd, systemd), `omac worker setup URL TOKEN` does both (install.sh --worker)
# and `omac worker` runs it: it calls the Core, opens no port. What a task needs on the machine (its checkout, front,
# GitHub branch and settings) is the product's: its subcommands are worker_cmd_* functions, its inventory
# OMAC_HOOKS_WORKER_INVENTORY, the daemon's services OMAC_WORKER_SERVICES (packages/code/lib/worker.sh).

WORKER_PROTOCOL=3
# On a worker, the MCP tools of a task's agent act on the Core (#1891, packages/workers/core/mcpRelay.ts).
OMAC_MCP_TOOLS="${OMAC_MCP_TOOLS:-} $OMAC_HOME/packages/workers/core/mcpRelay.ts"

# The subcommands of `omac worker` the product adds (worker_cmd_*), for its usage line.
WORKER_USAGE="${WORKER_USAGE:-}"

# worker_pair NAME: the token of a worker, shown this once, with the command that joins the machine. The token is the
# server's, a device of role worker: OMAC_HOOKS_WORKER_PAIR NAME gives `URL#token=TOKEN` (serve_pair_worker, packages/cockpit/lib/serve.sh).
worker_pair() {
  local out url token repo from=""
  [ "${1:-}" != local ] || { echo "omac worker pair: local is this machine's name (the VPS), give the worker another one" >&2; return 1; }
  out=$(hooks_first OMAC_HOOKS_WORKER_PAIR "${1:-}") || return 1
  url="${out%%#*}"
  token="${out##*#token=}"
  printf 'omac worker join %s %s\n' "$url" "$token"
  # A worker runs its Core's very commit: it clones the same repository, by the public installer.
  repo=$(omac_repo)
  [ "$repo" = "$OMAC_PUBLIC_REPO" ] || from="OMAC_REPO=$repo "
  printf 'Shown this once. On the machine: run that command, then omac worker install; or both at once, omac worker setup %s %s.\nOn a machine without omac: curl -fsSL https://raw.githubusercontent.com/%s/main/install.sh | %sbash -s -- --worker %s %s\n' \
    "$url" "$token" "$OMAC_PUBLIC_REPO" "$from" "$url" "$token" >&2
}

# worker_join URL TOKEN: what the daemon reads (a file only the user reads).
worker_join() {
  local url="${1:-}" token="${2:-}" file
  case "$url" in https://*|http://127.0.0.1*|http://localhost*) ;; *) echo "omac worker join: the URL of the Core, in https (omac worker pair prints it)" >&2; return 1 ;; esac
  case "$token" in ''|*[!0-9a-f]*) echo "omac worker join: the token omac worker pair printed" >&2; return 1 ;; esac
  file=$(worker_conf_file)
  ( umask 077; printf 'OMAC_WORKER_URL=%s\nOMAC_WORKER_TOKEN=%s\n' "${url%/}" "$token" > "$file.new" ) && mv "$file.new" "$file"
  echo "joined $url"
}

# The omac this machine runs, {commit, date}: its last commit and when it was made (#1182), as the Core reads its own.
worker_omac_version() {
  local commit date
  IFS=$'\t' read -r commit date <<< "$(git -C "$OMAC_HOME" log -1 --format='%H%x09%cI' 2>/dev/null)"
  jq -nc --arg commit "$commit" --arg date "$date" '{commit: $commit, date: $date} | with_entries(select(.value != ""))'
}

# What the Core needs of the machine to say why a task waits: the CLIs' versions and the omac it runs, with what the
# product adds (OMAC_HOOKS_WORKER_INVENTORY, each a JSON object: omac's gh login and the machine's load, packages/code/lib/worker.sh)
# and its pool's last alignment (#1813, pool.json, null before the first).
# No account: the VPS picks a task's account in its own pool and gives the worker its token (#1188), so a CLI installed is
# declared without a login of its own (#1200).
worker_inventory() {
  local agent lines="" version
  local ready=false pooled=false
  for agent in claude codex; do
    command -v "$agent" >/dev/null 2>&1 || continue
    version=$(agents_version_parse "$("$agent" --version 2>/dev/null </dev/null)")
    if [ "$agent" = codex ] && codex_task_account "$PWD" >/dev/null; then
      ready=true
      pool_entries "$PWD" | jq -e 'any(.[]; .active and .agent == "codex")' >/dev/null && pooled=true
    fi
    lines="${lines}version"$'\t'"$agent"$'\t'"$version"$'\n'
  done
  { jq -nc --argjson ready "$ready" --argjson pooled "$pooled" --arg lines "$lines" --argjson protocol "$WORKER_PROTOCOL" --argjson omac "$(worker_omac_version)" --argjson pool "$(worker_pool_status)" '
      ($lines | split("\n") | map(select(. != "") | split("\t"))) as $rows
      | {protocol: $protocol, omac: $omac, pool: $pool, codexReady: $ready, codexPool: $pooled,
         versions: ([$rows[] | select(.[0] == "version") | {key: .[1], value: (.[2] // "")}] | from_entries)}'
    hooks_run OMAC_HOOKS_WORKER_INVENTORY; } | jq -sc 'add'
}

worker_launchd_service() { printf 'gui/%s/dev.omac.worker' "$(id -u)"; }

# worker_launchd_wait loaded|gone: true once launchd has the worker's service loaded (or no longer has it), polled every
# 0.2 s for 10 s at most.
worker_launchd_wait() {
  local tries=0 loaded
  while [ "$tries" -lt 50 ]; do
    loaded=gone
    launchctl print "$(worker_launchd_service)" >/dev/null 2>&1 && loaded=loaded
    [ "$loaded" = "$1" ] && return 0
    sleep 0.2
    tries=$((tries + 1))
  done
  return 1
}

# worker_launchd_load PLIST: the worker's LaunchAgent loaded again. A bootstrap right after a bootout fails while launchd
# still tears the old one down ("Bootstrap failed: 5: Input/output error"): the old one is waited gone, the bootstrap tried
# three times, and the service seen loaded. The reason on stderr and false when it is not.
worker_launchd_load() {
  local service tries=0 why=""
  service=$(worker_launchd_service)
  launchctl bootout "$service" >/dev/null 2>&1
  worker_launchd_wait gone || { echo "omac worker: launchd still has $service after its bootout" >&2; return 1; }
  until why=$(launchctl bootstrap "gui/$(id -u)" "$1" 2>&1); do
    tries=$((tries + 1))
    [ "$tries" -lt 3 ] || { echo "omac worker: the worker's service did not load: $why" >&2; return 1; }
    sleep 1
  done
  worker_launchd_wait loaded || { echo "omac worker: $service is not loaded after its bootstrap" >&2; return 1; }
}

# worker_user_bus: true when systemctl --user reaches this user's systemd. su and sudo open no session (no XDG_RUNTIME_DIR):
# once linger runs the user's systemd anyway, its bus is found under /run/user.
worker_user_bus() {
  local runtime
  runtime="/run/user/$(id -u)"
  if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -S "$runtime/bus" ]; then export XDG_RUNTIME_DIR="$runtime"; fi
  systemctl --user show-environment >/dev/null 2>&1
}

worker_user() { printf '%s' "${USER:-$(id -un)}"; }

# worker_linger: true when the user's systemd runs without a session (linger), turned on here when polkit lets the user do it
# without root; then its bus is waited for 5 s at most.
worker_linger() {
  local tries=0
  linux_lingering && return 0
  loginctl enable-linger "$(worker_user)" >/dev/null 2>&1 || return 1
  while ! worker_user_bus && [ "$tries" -lt 20 ]; do
    sleep 0.25
    tries=$((tries + 1))
  done
  return 0
}

worker_no_bus_hint() {
  local user
  user=$(worker_user)
  printf 'omac worker: no systemd session for %s (su and sudo open none), so the worker cannot start with it.\n' "$user" >&2
  printf '  Log in as %s directly (ssh %s@this-machine), have root run loginctl enable-linger %s, then: omac worker install\n' "$user" "$user" "$user" >&2
}

worker_install() {
  local dir plist lingering=yes
  case "${1:-on}" in
    on)
      [ -s "$(worker_conf_file)" ] || { echo "omac worker install: omac worker join URL TOKEN first" >&2; return 1; }
      if on_linux; then
        command -v systemctl >/dev/null 2>&1 || { echo "No systemd: run omac worker from your session's autostart" >&2; return 1; }
        worker_linger || lingering=""
        worker_user_bus || { worker_no_bus_hint; return 1; }
        dir=$(linux_unit_dir); mkdir -p "$dir"
        linux_unit "OMAC worker: runs tasks for the Core" "worker" > "$dir/omac-worker.service"
        systemctl --user daemon-reload
        systemctl --user enable --now omac-worker.service >/dev/null 2>&1 || { echo "omac worker: the service did not start: systemctl --user status omac-worker" >&2; return 1; }
        [ -n "$lingering" ] || echo "omac worker: linger is off, so the worker stops when you log out: have root run loginctl enable-linger $(worker_user)" >&2
      else
        plist="$HOME/Library/LaunchAgents/dev.omac.worker.plist"
        mkdir -p "$(dirname "$plist")"
        cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.omac.worker</string>
  <key>ProgramArguments</key>
  <array><string>$OMAC_HOME/bin/omac</string><string>worker</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>OMAC_HOME</key><string>$OMAC_HOME</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict>
</plist>
PLIST
        worker_launchd_load "$plist" || return 1
      fi
      echo on ;;
    off)
      if on_linux; then
        systemctl --user disable --now omac-worker.service >/dev/null 2>&1
        rm -f "$(linux_unit_dir)/omac-worker.service"
        systemctl --user daemon-reload 2>/dev/null
      else
        launchctl bootout "gui/$(id -u)/dev.omac.worker" >/dev/null 2>&1
        rm -f "$HOME/Library/LaunchAgents/dev.omac.worker.plist"
      fi
      echo off ;;
    *) echo "usage: omac worker install [on|off]" >&2; return 1 ;;
  esac
}

# worker_setup URL TOKEN: this machine made a worker in one go (#1178, install.sh --worker): joined, its pool of Claude
# plugins and skills aligned on the Core's (#1813, said, never in the way), then its daemon started with the session. Nothing else of OMAC is started: no omac serve, no omac watch.
worker_setup() {
  worker_join "${1:-}" "${2:-}" || return 1
  worker_pool_align
  worker_install on
}

# The worker's daemon run again on the version omac update pulled; its agents run on in tmux (KillMode=process,
# AbandonProcessGroup). Not under the order update (OMAC_UPDATE_NO_RESTART): the daemon restarts once it answered it.
# On Linux the restart is queued, not waited (#1210): run by the daemon it restarts, a blocking systemctl sits in the unit's
# cgroup and waits on the stop that waits on it, a minute until its caller's timeout kills it. On macOS a service launchd no
# longer has is loaded again rather than kickstarted; kickstart -k does not wait on the daemon's children (AbandonProcessGroup).
worker_restart() {
  [ -z "${OMAC_UPDATE_NO_RESTART:-}" ] || { echo "omac worker restarts once it answered"; return 0; }
  if on_linux; then systemctl --user --no-block restart omac-worker.service 2>/dev/null
  elif launchctl print "$(worker_launchd_service)" >/dev/null 2>&1; then
    launchctl kickstart -k "$(worker_launchd_service)" >/dev/null 2>&1 && worker_launchd_wait loaded
  else worker_launchd_load "$HOME/Library/LaunchAgents/dev.omac.worker.plist"; fi \
    && echo "omac worker restarts now" || { echo "omac: the worker did not restart: omac worker install" >&2; return 1; }
}

# The variables that would pass before CLAUDE_CODE_OAUTH_TOKEN in Claude Code's order of precedence, or take it to another
# account or provider: emptied for an agent that runs on the VPS's token (#1188).
WORKER_TOKEN_UNSET="ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CONFIG_DIR CLAUDE_CODE_USE_BEDROCK CLAUDE_CODE_USE_VERTEX CLAUDE_CODE_USE_FOUNDRY"

# worker_token TASK EPOCH: the setup-token the VPS gives this worker for its lease of TASK at EPOCH, on stdout (packages/workers/core/worker.ts).
worker_token() {
  OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts token "$1" "$2"
}

# worker_memory_fetch TASK EPOCH DIR: the project's memory on the VPS for the lease of TASK at EPOCH, laid in DIR.
worker_memory_fetch() {
  OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts memory "$1" "$2" "$3"
}

# worker_env_fetch TASK EPOCH DIR…: the .env files of the task's project on the VPS for the lease of TASK at EPOCH (#1208), laid
# in each DIR before its environment comes up (the project's clone, whose main stack reads them and where they stay, then the
# worktree), never over a file it has; the files laid on stdout.
worker_env_fetch() {
  OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts env "$@"
}

# worker_env_fetch_order ORDER ROOT DIR…: the same for an order of no task this worker is running, of the project whose
# checkout on the VPS is ROOT (#2059): given while the order waits for its answer, to this worker alone.
worker_env_fetch_order() {
  OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts env-order "$@"
}

# worker_test_account_fetch LEASE: the test account of the project of the task of LEASE (`EPOCH TASK`, PROJECT_WORKER_LEASE)
# on the VPS (#2060), its lines on stdout, none when the project has none; fails when the VPS gave no answer.
worker_test_account_fetch() {
  [ -n "$1" ] || return 1
  OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts test-account "${1#* }" "${1%% *}"
}

# with-token COMMAND…: COMMAND (the task's Claude, its stream bridge) run with the setup-token of the account the VPS picked
# for the task, asked anew at each start of the agent for the lease OMAC_WORKER_LEASE (`EPOCH TASK`, project_task_account_apply)
# and refused once that lease is no longer this worker's. The token reaches COMMAND's environment only: never an argument,
# never a file; the variables that would win over it are unset, and no account folder is given.
worker_with_token() {
  local lease="${OMAC_WORKER_LEASE:-}" token var
  [ -n "$lease" ] || { echo "omac worker with-token: no lease (OMAC_WORKER_LEASE)" >&2; return 1; }
  token=$(worker_token "${lease#* }" "${lease%% *}") && [ -n "$token" ] || return 1
  for var in $WORKER_TOKEN_UNSET; do unset "$var"; done
  unset OMAC_WORKER_LEASE
  export CLAUDE_CODE_OAUTH_TOKEN="$token"
  exec "$@"
}

worker_run() {
  serve_node_ready || { echo "omac worker: Node 24 or later is needed (omac doctor)" >&2; return 1; }
  [ -s "$(worker_conf_file)" ] || { echo "omac worker: omac worker join URL TOKEN first" >&2; return 1; }
  omac_path
  project_settings_migrate
  export OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_WORKER_CONF OMAC_WORKER_STATE OMAC_WORKER_SERVICES="${OMAC_WORKER_SERVICES:-}"
  OMAC_WORKER_CONF=$(worker_conf_file)
  OMAC_WORKER_STATE=$(dirname "$OMAC_WORKER_CONF")
  exec node --disable-warning=ExperimentalWarning "$OMAC_HOME/packages/workers/core/worker.ts"
}

cmd_worker() {
  local sub="${1:-run}"
  case "$sub" in
    pair) shift; worker_pair "$@" ;;
    join) shift; worker_join "$@" ;;
    setup) shift; worker_setup "$@" ;;
    inventory) worker_inventory ;;
    pool) shift; worker_pool_command "$@" ;;
    install) shift; worker_install "$@" ;;
    restart) worker_restart ;;
    run) worker_run ;;
    with-token) shift; worker_with_token "$@" ;;
    *)
      if [ -n "$sub" ] && declare -F "worker_cmd_${sub//-/_}" >/dev/null; then shift; "worker_cmd_${sub//-/_}" "$@"; return; fi
      echo "usage: omac worker [pair NAME | setup URL TOKEN | join URL TOKEN | install [on|off] | restart | inventory | pool [--status] | with-token COMMAND…$WORKER_USAGE]" >&2; return 1 ;;
  esac
}

# supervise_core_ask REQUEST: REQUEST (JSON, its `seconds` the time the Core has to answer) sent to the Core with this
# worker's token (packages/workers/core/worker.ts), the hook's answer on stdout; fails when none came in time.
supervise_core_ask() {
  OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts supervise "$1"
}
OMAC_HOOKS_SUPERVISE_ASK="${OMAC_HOOKS_SUPERVISE_ASK:-} supervise_core_ask"
