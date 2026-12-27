# shellcheck shell=bash
# omac — `omac doctor`: check everything omac depends on, and say how to fix
# what is missing. Sourced by bin/omac.
#
# Read-only. Exits 1 when at least one check fails; warnings are things that
# only some features need.

DOCTOR_FAILS=0

doctor_color() { [ -t 1 ] && printf '\033[%sm%s\033[0m' "$1" "$2" || printf '%s' "$2"; }
doctor_section() { printf '\n%s\n' "$(doctor_color 1 "$1")"; }
doctor_ok()   { printf '  %s %s%s\n' "$(doctor_color 32 ✓)" "$1" "${2:+ — $2}"; }
doctor_warn() { printf '  %s %s\n      %s\n' "$(doctor_color 33 !)" "$1" "$2"; }
doctor_fail() { printf '  %s %s\n      %s\n' "$(doctor_color 31 ✗)" "$1" "$2"; DOCTOR_FAILS=$((DOCTOR_FAILS + 1)); }

doctor_have() { command -v "$1" >/dev/null 2>&1; }

# What only some projects need, said apart at the end (Optional), never as a problem.
DOCTOR_OPTIONAL=""
doctor_optional() { DOCTOR_OPTIONAL="$DOCTOR_OPTIONAL$(printf '  - %s\n      %s\n' "$1" "$2")"$'\n'; }
doctor_optional_section() {
  [ -n "$DOCTOR_OPTIONAL" ] || return 0
  doctor_section "Optional (only some projects need it)"
  printf '%s' "$DOCTOR_OPTIONAL"
}

# Whether GitHub is needed here: a project's repo is on GitHub. A fresh install for mails and decisions (#1887: the guided
# first start's folder project) has none, and GitHub is only optional there.
doctor_github_needed() { [ -n "$(state_gh_projects 2>/dev/null | head -n 1)" ]; }

# What is left after the install: what this machine lacks, a line each, then what the cockpit does itself (Claude and GitHub
# connected, a first project), in the one line that opens it. Fails while a step is left.
doctor_first_steps() {
  local steps="" there="" reason n=0 step
  if [ -z "$(project_agents)" ]; then
    reason=$(agents_unready_reason)
    case "$reason" in "Claude is not signed in"*) there="connect Claude" ;; "No coding agent installed"*) steps="$reason"$'\n' there="connect Claude" ;; *) steps="$reason"$'\n' ;; esac
  fi
  if ! doctor_github_needed; then :
  elif ! doctor_have gh; then steps="${steps}GitHub's CLI is not installed: $(pkg_hint gh)"$'\n'; there="$there${there:+, }connect GitHub"
  elif ! gh auth status >/dev/null 2>&1; then there="$there${there:+, }connect GitHub"; fi
  [ -n "$(project_paths 2>/dev/null | head -n 1)" ] || there="$there${there:+, }add a first project"
  if [ -n "$there" ]; then steps="${steps}omac start, then in the cockpit: $there"$'\n'
  elif ! in_container && ! serve_running; then steps="${steps}The cockpit is not running: omac start"$'\n'; fi
  doctor_section "First steps"
  [ -n "$steps" ] || { doctor_ok "Nothing left: an agent signed in, the cockpit runs, a project is there"; return 0; }
  while IFS= read -r step; do
    [ -n "$step" ] || continue
    n=$((n + 1)); printf '  %s. %s\n' "$n" "$step"
  done <<< "$steps"
  return 1
}

doctor_service_session() {
  local service="$1" pid="$2"
  on_linux && return 0
  if ps eww -p "$pid" -o command= 2>/dev/null | grep -Eq '(^|[[:space:]])SSH_(CONNECTION|TTY)='; then
    doctor_warn "omac $service runs in an SSH session: the macOS keychain may be unavailable" \
      "omac $service --stop; omac $service$( [ "$service" = serve ] && printf ' --start' ) (requires omac startup in the Mac's graphical session)"
  fi
  return 0
}

doctor_install() {
  local repo old new upstream
  doctor_section "Install"
  repo=$(cd "$OMAC_HOME" 2>/dev/null && pwd -P)
  if [ -f "$repo/bin/omac" ] && [ -d "$repo/packages" ]; then
    doctor_ok "$(short_path "$OMAC_HOME")" "$(short_path "$repo")"
  else
    doctor_fail "$(short_path "$OMAC_HOME") is not the OMAC repo" "Run ./install.sh from your clone"
  fi
  upstream=$(git -C "$OMAC_HOME" rev-parse --abbrev-ref '@{upstream}' 2>/dev/null) || upstream=""
  case "${upstream#*/}" in
    main) doctor_ok "Branch: main" "omac update brings every commit of main" ;;
    "") in_container && doctor_ok "Updated by rebuilding the image" "git pull, then docker compose up -d --build" || doctor_warn "No branch: $(short_path "$OMAC_HOME") follows none, omac update cannot pull" "git -C $(short_path "$OMAC_HOME") switch main" ;;
    *) doctor_warn "Branch: ${upstream#*/}, not main" "git -C $(short_path "$OMAC_HOME") switch main, then omac update" ;;
  esac
  while IFS=$'\t' read -r old new; do
    doctor_fail "$(short_path "$old") was not moved: $(short_path "$new") already exists, and OMAC uses it" \
      "Keep what you need of $(short_path "$old") in $(short_path "$new"), then remove $(short_path "$old"): omac links it"
  done < <(folders_unmoved)
  if doctor_have omac; then
    doctor_ok "omac is on the PATH"
  else
    doctor_warn "omac is not on the PATH" "Add \$HOME/.local/bin to your PATH"
  fi
  if [ -f "$OMAC_HOME/config.sh" ]; then
    doctor_ok "config.sh"
    doctor_retired_settings "$OMAC_HOME/config.sh"
  else
    doctor_warn "No config.sh, every app is auto-detected" "cp $(short_path "$OMAC_HOME")/config.sh.example $(short_path "$OMAC_HOME")/config.sh"
  fi
}

# The settings omac no longer has (#1377, #1381, #1383, #1391, and OMAC_SERVER, OMAC_WEB, OMAC_GITHUB_SYNC before): their default is fixed
# in the code, a config.sh that still sets one is ignored, and said here.
DOCTOR_RETIRED_SETTINGS="OMAC_ANOMALY_AFTER OMAC_ANOMALY_MAX_DAY OMAC_ATTACH_BRANCH OMAC_BACKGROUND_WAIT
OMAC_BUDGET_CALIBRATION_MIN OMAC_BUDGET_MARGIN OMAC_BUDGET_MAX_AGE OMAC_BUDGET_MAX_UNCERTAINTY OMAC_CHECKPOINTS_KEEP
OMAC_CLAUDE_STREAM OMAC_CLAUDE_SUGGESTIONS OMAC_COMMAND_OUTPUT_MAX OMAC_DB_CLONE_MAX_MB OMAC_DEPS_WAIT OMAC_GITHUB_SYNC
OMAC_HANDOFF_CHARS OMAC_HEALTH_BAD OMAC_HEALTH_DISK_GB OMAC_HEALTH_MEMORY_MB OMAC_HEALTH_WARN OMAC_IDLE_DAYS
OMAC_LESSONS_MAX_BYTES OMAC_LOGS_LINES OMAC_LOG_LINES OMAC_LOOP_SETTLE OMAC_LOOP_STALL OMAC_NOTIFY_LIVE_EVERY
OMAC_ORCHESTRATOR_DECISIONS OMAC_ORCHESTRATOR_DECISIONS_DELAY OMAC_ORCHESTRATOR_EVENTS OMAC_ORCHESTRATOR_FRESH
OMAC_ORCHESTRATOR_HANDOFF_TOKENS OMAC_ORCHESTRATOR_IDLE OMAC_POOL_CONNECT_TIMEOUT OMAC_PRECHECK_MAX_SECONDS
OMAC_PROPOSALS_STALE_DAYS OMAC_PROPOSALS_WAIT_HOURS OMAC_QA_CALIBRATION OMAC_QA_CONTRACT_TIMEOUT OMAC_QA_MAX_CHARS
OMAC_QA_MAX_RUNNING OMAC_QA_TIMEOUT OMAC_RECAP_KEEP_DAYS OMAC_REPORT_DELIVER OMAC_REPORT_FILE_MAX
OMAC_REPORT_FILE_TYPES OMAC_REPORT_VIEW_MAX OMAC_RESERVE_TTL OMAC_RESUME_AFTER OMAC_RESUME_CHECK OMAC_ROUTINE_TIMEOUT
OMAC_SERVER OMAC_STACK_MARGIN_MB OMAC_STACK_MEMORY_LONG OMAC_STACK_PRESSURE OMAC_STACK_PSI
OMAC_STACK_WAIT OMAC_STACK_WAIT_START OMAC_START_WAIT OMAC_SUPERVISOR_LLM OMAC_SUPERVISOR_LLM_CMD OMAC_TASK_IDLE
OMAC_TEST_TIMEOUT OMAC_TOKEN_BURN_CALLS OMAC_TOKEN_BURN_HOUR OMAC_UPDATE_WAIT OMAC_WEB OMAC_WEEKLY_DAILY_SHARE
OMAC_WORKER_LOST OMAC_WORKER_SILENT OMAC_WP_IDLE OMAC_WP_MEMORY OMAC_WP_SHARED OMAC_WP_SWEEP_GRACE
OMAC_ASANA_BACKLOG OMAC_ASANA_DOING OMAC_ASANA_DONE"

doctor_retired_settings() {
  local key
  for key in $DOCTOR_RETIRED_SETTINGS; do
    grep -qE "^[[:space:]]*(export[[:space:]]+)?$key=" "$1" || continue
    doctor_warn "config.sh sets $key: no longer a setting, it is ignored" "omac config unset $key"
  done
}

# An app named in config.sh has to exist; an auto-detected one always does.
doctor_app() {
  local what="$1" var="$2" app="$3"
  if [ -z "$app" ]; then
    doctor_warn "No $what found" "Install one, or set $var in config.sh"
  elif have_app "$app"; then
    doctor_ok "$what: $app"
  elif [ -n "${!var:-}" ]; then
    doctor_fail "$what: $app is not installed" "Install it, or change $var in config.sh"
  else
    doctor_ok "$what: $app"
  fi
}

doctor_apps() {
  local dir="$HOME/Library/Application Support/Google/Chrome"
  doctor_section "Apps"
  doctor_app Terminal OMAC_TERMINAL "$(terminal_app)"
  doctor_app Browser OMAC_BROWSER "$(browser_app)"
  if [ -n "${OMAC_BROWSER_PROFILE:-}" ]; then
    if [ -d "$dir/$OMAC_BROWSER_PROFILE" ]; then
      doctor_ok "Chrome profile: $OMAC_BROWSER_PROFILE"
    else
      doctor_fail "No Chrome profile folder \"$OMAC_BROWSER_PROFILE\"" \
        "Set OMAC_BROWSER_PROFILE to a folder name in $(short_path "$dir") (Default, Profile 1…)"
    fi
  fi
}

doctor_projects() {
  local dir dev label path n
  doctor_section "Projects"
  dir="$(projects_dir)"
  dev="$(projects_dev_dir)"
  if [ -d "$dir" ] || [ -d "$dev" ]; then
    n=$(project_paths | grep -c .)
    doctor_ok "$n project(s)" "$(short_path "$dir"), $(short_path "$dev") and the declared ones (Settings › Projects)"
  else
    doctor_warn "$(short_path "$dir") does not exist" "Create it, or set OMAC_PROJECTS_DIR in config.sh"
  fi
  project_declared
  while IFS=$'\t' read -r label path; do
    [ -n "$label" ] && [ ! -d "$path" ] || continue
    doctor_fail "$label: its folder $(short_path "$path") does not exist" "Change its folder in Settings › Projects, or remove it"
  done <<< "$PROJECT_DECLARED"
  ! ls "$OMAC_HOME"/projects/*.sh >/dev/null 2>&1 \
    || doctor_warn "$(short_path "$OMAC_HOME/projects") still holds project files: omac reads them no more" "omac update takes them into its settings"
}

doctor_sessions() {
  doctor_section "Agent sessions"
  if doctor_have tmux; then
    doctor_ok "tmux in the background" "$(tmux -V 2>/dev/null); the cockpit shows the agents, t opens one in the terminal"
  else
    doctor_fail "tmux is not installed, the agents need it" "$(pkg_hint tmux)"
  fi
}

# Each GitHub project's repo, read with its account (PROJECT_GH_USER, else
# gh's active one); when that fails, the signed-in account that can.
doctor_github_repos() {
  local root label user as slug token other reader
  while IFS=$'\t' read -r root label; do
    slug=$(git -C "$root" remote get-url origin 2>/dev/null | sed -nE 's#^.*github\.com[:/]([^/]+/[^/]+)$#\1#p'); slug="${slug%.git}"
    [ -n "$slug" ] || continue
    user=$(project_gh_user "$root"); as="${user:-$(github_account)}"
    token=$(env -u GH_TOKEN -u OMAC_GH_USER gh auth token --hostname github.com --user "$as" 2>/dev/null)
    if [ -z "$token" ]; then
      doctor_fail "$label: PROJECT_GH_USER=$user, an account gh is not signed in with" "gh auth login, or another account in its settings (GitHub account)"
      continue
    fi
    GH_TOKEN="$token" command gh api "repos/$slug" --silent >/dev/null 2>&1 && continue
    reader=""
    while IFS= read -r other; do
      [ "$other" = "$as" ] && continue
      token=$(env -u GH_TOKEN -u OMAC_GH_USER gh auth token --hostname github.com --user "$other" 2>/dev/null) || continue
      GH_TOKEN="$token" command gh api "repos/$slug" --silent >/dev/null 2>&1 && { reader="$other"; break; }
    done < <(gh_accounts)
    if [ -n "$reader" ]; then
      doctor_warn "$label: $slug not found as $as: set PROJECT_GH_USER" "$reader can read it: omac project set $label PROJECT_GH_USER $reader, or its settings › GitHub account"
    else
      doctor_warn "$label: $slug not found as $as, nor as any account gh is signed in with" "gh auth login with an account that can read it, then pick it in the project's settings (GitHub account)"
    fi
  done < <(state_gh_projects)
}

# git's author identity in each GitHub project's repo, or globally without one: without it omac report
# cannot commit a task's work (#893).
doctor_git_identity() {
  local root label missing="" projects=0
  while IFS=$'\t' read -r root label; do
    projects=$((projects + 1))
    proof_git_identity_known "$root" || missing="$missing${missing:+, }$label"
  done < <(state_gh_projects)
  if [ "$projects" = 0 ] && ! proof_git_identity_known "$HOME"; then missing="global"; fi
  [ -n "$missing" ] || return 0
  doctor_warn "git has no author identity ($missing): omac report cannot commit a task's work" \
    "git config --global user.name \"Your Name\" && git config --global user.email you@example.com"
}

doctor_github() {
  local agents
  doctor_section "GitHub and agents"
  if doctor_have gh && gh auth status >/dev/null 2>&1; then
    doctor_ok "gh is logged in" "$(gh_accounts | awk '{ s = s (NR > 1 ? ", " : "") $0 (NR == 1 ? " (active)" : "") } END { print s }')"
    doctor_github_repos
  elif ! doctor_github_needed; then
    if doctor_have gh; then doctor_optional "GitHub is not connected: only for a project whose code is on GitHub (its issues, PRs and tasks)" "in the cockpit's Settings › GitHub, or gh auth login"
    else doctor_optional "GitHub (gh) is not installed: only for a project whose code is on GitHub (its issues, PRs and tasks)" "$(pkg_hint gh)"; fi
  elif ! doctor_have gh; then
    doctor_fail "gh is not installed" "$(pkg_hint gh) && gh auth login"
  else
    doctor_fail "gh is not logged in" "gh auth login"
  fi
  agents=$(project_agents | tr '\n' ' ')
  if [ -n "$agents" ]; then
    doctor_ok "Agents: ${agents% }"
  else
    doctor_fail "No coding agent ready (${OMAC_AGENTS:-claude codex})" "$(agents_unready_reason)"
  fi
  doctor_git_identity
  doctor_agent_versions
  doctor_claude_stream
  doctor_claude_accounts
  doctor_claude_shared
  doctor_claude_memory
}

# Each Claude account a project names (PROJECT_CLAUDE_CONFIG_DIR) must be a
# folder with a signed-in account: an agent never starts on another one.
doctor_claude_accounts() {
  local id dir reason
  while IFS=$'\t' read -r id dir; do
    [ -n "$dir" ] || continue
    if reason=$(claude_account_ready "$dir"); then doctor_ok "$id is signed in" "$(short_path "$dir")"
    else doctor_fail "$id: $reason" "CLAUDE_CONFIG_DIR=$dir claude, then /login"; fi
  done < <(claude_accounts)
}

# With ~/.claude-shared, each signed-in account's shared item is a link to it (#994): an own copy or a broken link
# means a setting made in another account does not reach this one.
doctor_claude_shared() {
  local account item reason found=0
  [ -d "$(claude_shared_dir)" ] || return 0
  while IFS=$'\t' read -r account item reason; do
    [ -n "$account" ] || continue
    found=1
    doctor_warn "$(short_path "$account")/$item is not shared ($reason)" "omac pool share --dry-run, then omac pool share"
  done < <(pool_share_check)
  [ "$found" = 1 ] || doctor_ok "Claude accounts share $(short_path "$(claude_shared_dir)")"
}

# A project's Claude agents share one auto memory (#1129): a memory still only in an account's folder, or kept under
# two versions by the merge, is reported.
doctor_claude_memory() {
  local kind path dirs dir marker name src sources=() unmerged copies found=0
  dirs=$(claude_config_dirs)
  while IFS=$'\t' read -r kind path; do
    [ -n "$path" ] || continue
    dir=$(project_memory_dir "$path"); marker=$(project_memory_marker "$dir"); name=$(basename "$path")
    sources=()
    while IFS= read -r src; do [ -n "$src" ] && sources+=("$src"); done < <(project_memory_sources "$path" "$dirs")
    unmerged=$(memory_unmerged "$dir" ${sources[@]+"${sources[@]}"} | grep -c .)
    if [ "$unmerged" -gt 0 ] && [ -f "$marker" ]; then
      found=1
      doctor_warn "$name: $unmerged memory item(s) written to a Claude account's folder since the merge, not in $(short_path "$dir")" \
        "rm $(short_path "$marker"): the project's next Claude agent merges them in (a memory removed since comes back)"
    elif [ "$unmerged" -gt 0 ]; then
      found=1
      doctor_warn "$name: its memory is split across ${#sources[@]} Claude account folder(s)" \
        "Merged into $(short_path "$dir") when the project's next Claude agent starts"
    fi
    copies=0
    [ -f "$marker" ] && copies=$(cut -f2 "$marker" | while IFS= read -r src; do [ -n "$src" ] && [ -e "$dir/$src" ] && echo x; done | grep -c .)
    if [ "$copies" -gt 0 ]; then
      found=1
      doctor_warn "$name: $copies memory file(s) kept under two versions by the merge" \
        "Reconcile the *.from-* files listed in $(short_path "$dir")/MEMORY.md"
    fi
  done < <(project_paths)
  [ "$found" = 1 ] || doctor_ok "Each project's Claude agents share one memory" "$(short_path "$(project_state memory)")"
}

# Each installed agent's version, the latest published and the command that
# updates it; behind: a warning, below OMAC's minimum: a failure.
doctor_agent_versions() {
  local entry name label current latest method command min hint
  while IFS= read -r entry; do
    [ -n "$entry" ] || continue
    IFS=$'\t' read -r name label current latest method command min < <(printf '%s\n' "$entry" \
      | jq -r '[.name, .label, .current, .latest, .method, .command, .min] | @tsv')
    hint="${command:-update it the way you installed it ($(agents_method_label "$method"))}"
    if [ -z "$current" ]; then
      doctor_warn "$label: its version is not readable" "run $name --version"
    elif [ -n "$min" ] && [ "$(agents_version_cmp "$current" "$min")" = -1 ]; then
      doctor_fail "$label $current is too old for OMAC (minimum $min)" "$hint"
    elif [ -n "$latest" ] && [ "$(agents_version_cmp "$current" "$latest")" = -1 ]; then
      doctor_warn "$label $current: $latest is out" "$hint"
    elif [ -n "$latest" ]; then
      doctor_ok "$label $current is the latest" "$(agents_method_label "$method")"
    else
      doctor_ok "$label $current" "latest unknown, $(agents_method_label "$method"); update: $hint"
    fi
  done < <(agents_probe_all | jq -c '.[]')
}

# The stream-json bridge every Claude agent runs behind: Node 24, and a Claude Code that speaks
# its protocol (OMAC_MIN_CLAUDE); without them no agent starts.
doctor_claude_stream() {
  local current
  serve_node_ready || { doctor_fail "Claude's agents need Node 24 or newer for their stream-json bridge" "$(pkg_hint node)"; return 0; }
  current=$(agents_version_parse "$(claude --version 2>/dev/null)")
  if [ -z "$current" ]; then doctor_warn "Claude Code's version is not readable" "run claude --version"
  elif [ "$(agents_version_cmp "$current" "$OMAC_MIN_CLAUDE")" = -1 ]; then
    doctor_fail "Claude Code $current is too old for the stream-json bridge (minimum $OMAC_MIN_CLAUDE): no agent starts" "claude update"
  else doctor_ok "Claude runs in stream-json (Claude Code $current, node $(node -v))"
  fi
}

doctor_docker() {
  local context engine kept
  if ! in_container && ! doctor_have docker; then
    doctor_optional "Docker (projects with a compose stack)" "Install Docker (any engine: https://docs.docker.com/get-started/get-docker/)"
    return
  fi
  doctor_section "Docker"
  if in_container; then
    doctor_ok "OMAC runs in a container, with no Docker daemon" "projects with a Docker stack do not start here (#881); the others do"
    return
  fi
  if docker info >/dev/null 2>&1; then
    context=$(docker context show 2>/dev/null)
    engine=$(docker version --format '{{.Server.Platform.Name}}' 2>/dev/null)
    doctor_ok "Docker answers" "context ${context:-default}${engine:+, $engine}"
    doctor_docker_rootless
  else
    doctor_warn "Docker is not running" "$(on_linux && echo "sudo systemctl start docker" || echo "Start Docker")"
  fi
  kept=$(find "$(docker_port_dir)" -name '*.*.*' -type f 2>/dev/null | grep -c .)
  doctor_ok "Services on 127.0.0.1" "ports ${OMAC_PORT_RANGE:-18000-18999} (OMAC_PORT_RANGE), $kept kept"
}

doctor_slice_dir() { printf '%s/user.slice/user-%s.slice' "${DOCTOR_CGROUP_ROOT:-/sys/fs/cgroup}" "$(id -u)"; }

doctor_docker_is_rootless() { docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; }

# Shared VPS (#881): a rootless daemon runs in the user's own cgroup, so the
# ceiling is the user's slice, and a container's mem_limit only works where
# cgroup v2 delegates memory and cpu to the user manager.
doctor_docker_rootless() {
  local uid slice limit quota unit controller without_docker_host="" undelegated=""
  on_linux || return 0
  if ! doctor_docker_is_rootless; then
    doctor_ok "Docker is the system daemon, not rootless" "on a shared VPS: dedicated user and rootless Docker, docs/ARCHITECTURE.md « VPS partagé »"
    return 0
  fi
  uid=$(id -u)
  slice=$(doctor_slice_dir)
  doctor_ok "Docker is rootless" "${DOCKER_HOST:-default socket}"
  for unit in omac-watch omac-serve; do
    case " $(systemctl --user show "$unit" -p Environment --value 2>/dev/null) " in
      *" DOCKER_HOST="*) ;;
      *) without_docker_host="$without_docker_host $unit" ;;
    esac
  done
  if [ -z "$without_docker_host" ]; then
    doctor_ok "DOCKER_HOST is in the environment of omac-watch and omac-serve"
  else
    doctor_fail "DOCKER_HOST is not in the environment of:$without_docker_host" \
      "export DOCKER_HOST=unix://\$XDG_RUNTIME_DIR/docker.sock; omac login on; systemctl --user restart omac-watch omac-serve"
  fi
  limit=$(cat "$slice/memory.max" 2>/dev/null)
  quota=$(cut -d' ' -f1 "$slice/cpu.max" 2>/dev/null)
  case "$limit" in
    ''|max) doctor_warn "user-$uid.slice has no MemoryMax: the stacks can eat the VPS's memory" "sudo systemctl set-property user-$uid.slice MemoryMax=8G" ;;
    *) doctor_ok "user-$uid.slice MemoryMax is $((limit / 1048576)) MB" ;;
  esac
  case "$quota" in
    ''|max) doctor_warn "user-$uid.slice has no CPUQuota: the stacks can take every processor" "sudo systemctl set-property user-$uid.slice CPUQuota=200%" ;;
    *) doctor_ok "user-$uid.slice has a CPUQuota" "cpu.max $(cat "$slice/cpu.max")" ;;
  esac
  for controller in memory cpu; do
    grep -qw "$controller" "$slice/user@$uid.service/cgroup.controllers" 2>/dev/null || undelegated="$undelegated $controller"
  done
  if [ -z "$undelegated" ]; then
    doctor_ok "cgroup v2 delegates memory and cpu to the user: containers get their mem_limit"
  else
    doctor_fail "cgroup v2 does not delegate to the user:$undelegated, so mem_limit is ignored" \
      "sudo mkdir -p /etc/systemd/system/user@.service.d && printf '[Service]\nDelegate=cpu memory pids\n' | sudo tee /etc/systemd/system/user@.service.d/delegate.conf && sudo systemctl daemon-reload, then log in again"
  fi
}

doctor_tools() {
  local tool
  doctor_section "Tools"
  if doctor_have lsof; then
    doctor_ok lsof
  else
    doctor_fail "lsof is missing, omac cannot find the dev server's port" "$(on_linux && pkg_hint lsof || echo "It ships with macOS: check your PATH")"
  fi
  if doctor_have pnpm; then doctor_ok pnpm; else doctor_warn "pnpm is not installed" "$(pkg_hint pnpm)"; fi
  for tool in lazygit lazydocker; do
    if doctor_have "$tool"; then doctor_ok "$tool"; else doctor_optional "$tool (a task's $([ "$tool" = lazygit ] && echo git || echo Docker) in a terminal)" "$(pkg_hint "$tool")"; fi
  done
}

doctor_qa_browser() {
  local chrome
  doctor_section "QA browser"
  if chrome=$(proof_chrome); then
    doctor_ok "Chrome found" "$chrome"
  else
    if in_container; then doctor_warn "No browser in the image: the QA browser does not run in the container" "add chromium to the Dockerfile's apt-get install, then docker compose up -d --build"
    else doctor_optional "A Chrome-family browser (the QA browser and the agents' screenshots)" "$(on_linux && pkg_hint chromium || echo "Install Google Chrome")"; fi
  fi
  if [ -f "$(qa_browser_cli)" ]; then
    doctor_ok "@playwright/mcp installed"
  else
    doctor_warn "@playwright/mcp is missing, the QA run cannot drive a browser" "cd $OMAC_HOME && npm ci"
  fi
}

# What each of the Core scheduler's workers costs since it started: runs, skips, CPU and processes (packages/base/core/schedulerStats.ts).
doctor_scheduler_cost() {
  local table
  table=$(core_node schedulerStats.ts "$(state_dir)" 2>/dev/null) || return 0
  [ -n "$table" ] || return 0
  printf '      scheduler workers (per run, since the Core started it):\n'
  if command -v column >/dev/null 2>&1; then column -t -s "$(printf '\t')" <<< "$table" | sed 's/^/      /'
  else sed 's/^/      /' <<< "$table"; fi
}

# The state is live while the Core's scheduler beats and its last pass is no older than the scheduler lets it get at rest
# (stateMaxAge, packages/base/core/schedulerStats.ts); a server just started has that long to make its first one.
doctor_state_live() {
  local limit seen started
  watch_core_schedules || return 1
  limit=$(core_node schedulerStats.ts --state-max-age 2>/dev/null)
  seen=$(file_mtime "$(state_file watch.beat)") || seen=0
  started=$(file_mtime "$(serve_pidfile)") || started=0
  [ "$started" -le "$seen" ] || seen="$started"
  [ $(( $(date +%s) - seen )) -le "${limit:-0}" ]
}

doctor_watch() {
  doctor_section "Notifications"
  if watch_running; then
    doctor_ok "omac watch is running" "agents and PRs that need you are notified"
    doctor_service_session watch "$(cat "$(watch_pidfile)")"
    if doctor_state_live; then
      doctor_ok "cockpit state is live" "$(state_dir)/omac.db"
      doctor_scheduler_cost
    elif serve_runs_as_preview; then
      doctor_warn "cockpit state is stale: omac serve runs in preview mode (OMAC_SERVE_DEV=1), without scheduler, usage or sync" "omac serve --stop; omac serve --start"
    else
      doctor_warn "cockpit state is stale" "OMAC Core's scheduler is not running or is stuck: omac serve --stop; omac serve --start"
    fi
  else
    doctor_warn "omac watch is not running" \
      "$(on_linux && echo "omac login on (a systemd service); now: omac watch &" || echo "omac login on (omac startup at login); now: omac watch &")"
  fi
  on_linux && return
  if doctor_have terminal-notifier; then
    doctor_ok terminal-notifier "every notification of OMAC"
  else
    doctor_warn "terminal-notifier is not installed: macOS gets no notification from OMAC" "brew install terminal-notifier"
  fi
}

# Linux: the CLI, omac watch and omac serve.
doctor_linux() {
  local tool service browser
  doctor_section "Linux"
  for tool in git jq perl sqlite3; do
    if doctor_have "$tool"; then doctor_ok "$tool"; else doctor_fail "$tool is missing, omac needs it" "$(pkg_hint "$tool")"; fi
  done
  if in_container; then
    doctor_ok "omac watch and omac serve are run by the container's s6" "docker compose ps; docker compose logs omac"
  elif [ "$(cmd_login status 2>/dev/null)" = on ]; then
    doctor_ok "omac watch and omac serve start with your session" "systemctl --user status omac-watch omac-serve"
  else
    doctor_warn "omac watch and omac serve do not start with your session" "omac login on   (systemd user services)"
  fi
  service=$(tmux_server_service)
  if [ -n "$service" ]; then
    if grep -q '^KillMode=process' "$(linux_unit_dir)/$service" 2>/dev/null; then
      doctor_warn "The agents' tmux server runs in $service's cgroup" "KillMode=process keeps it on restart; it leaves the cgroup at its next start"
    else
      doctor_warn "The agents' tmux server runs in $service's cgroup: restarting $service kills every agent" "omac update   (adds KillMode=process to the units)"
    fi
  fi
  if [ -n "$(usage_collector)" ]; then doctor_ok "omarchy-agent-usage-update records the agents' usage" "omac usage"
  else doctor_ok "omac records the agents' usage itself" "omac usage --refresh"; fi
  doctor_secrets
  if ! linux_desktop; then
    doctor_ok "No desktop session" "notifications and windows are skipped; the cockpit is omac serve's"
    doctor_server
    return
  fi
  doctor_have xdg-open && doctor_ok "xdg-open opens the browser" || doctor_warn "xdg-open is missing, URLs do not open" "$(pkg_hint xdg-open xdg-utils)"
  doctor_have notify-send && doctor_ok "notify-send" || doctor_warn "notify-send is missing, no notifications" "$(pkg_hint notify-send libnotify-bin)"
  if [ -n "$(linux_terminal)" ]; then doctor_ok "Terminal: $(linux_terminal)" "OMAC_TERMINAL to change it"
  else doctor_warn "No terminal found to open an agent in" "OMAC_TERMINAL=\"ghostty\" in config.sh"; fi
  if doctor_have omarchy-launch-or-focus-webapp && doctor_have hyprctl; then doctor_ok "The cockpit opens as an Omarchy web app" "omarchy-launch-or-focus-webapp"
  elif browser=$(linux_chromium); then doctor_ok "The cockpit opens as an app window" "$browser --app"
  else doctor_warn "No Chromium browser: the cockpit opens in a browser tab" "$(pkg_hint chromium)"; fi
}

# Where the keys typed in Settings go on Linux: the Secret Service, or without
# one (a server) omac's own file, which only its owner may read.
doctor_secrets() {
  local file mode
  if secret_service_up; then
    doctor_ok "Secrets go to the Secret Service" "secret-tool, service omac"
    return
  fi
  file=$(secret_file)
  mode=$(stat -c '%a' "$file" 2>/dev/null || stat -f '%Lp' "$file" 2>/dev/null)
  if [ -n "$mode" ] && [ "$mode" != 600 ]; then
    doctor_warn "No Secret Service: secrets in $(short_path "$file"), readable beyond you (mode $mode)" "chmod 600 $(short_path "$file")"
  else
    doctor_ok "No Secret Service: secrets in $(short_path "$file") (chmod 600)" "or API keys in $(short_path "$OMAC_HOME")/agents.env (ANTHROPIC_API_KEY=…)"
  fi
}

doctor_server_free_disk_gb() { df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }'; }

doctor_server_free_memory_mb() {
  local limit used available slice_free
  if in_container; then
    limit=$(cat /sys/fs/cgroup/memory.max 2>/dev/null)
    used=$(cat /sys/fs/cgroup/memory.current 2>/dev/null)
    case "$limit$used" in ''|*[!0-9]*) ;; *) echo $(( (limit - used) / 1048576 )); return ;; esac
  fi
  available=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null)
  limit=$(cat "$(doctor_slice_dir)/memory.max" 2>/dev/null)
  used=$(cat "$(doctor_slice_dir)/memory.current" 2>/dev/null)
  case "$limit$used" in
    ''|*[!0-9]*) ;;
    *) slice_free=$(( (limit - used) / 1048576 ))
       if [ -z "$available" ] || [ "$slice_free" -lt "$available" ]; then available=$slice_free; fi ;;
  esac
  echo "$available"
}

# What a server has to have, with no desktop and no one logged in: services
# that outlive the session, Tailscale to reach it, the agents signed in from a
# phone, and room to work. docs/ARCHITECTURE.md, « OMAC sur un VPS ».
doctor_server() {
  local user="${USER:-$(id -un)}" agent label how disk memory host
  doctor_section "Server (no desktop)"
  if in_container; then
    :
  elif ! doctor_have loginctl; then
    doctor_warn "No systemd here: nothing starts omac watch and omac serve at boot" "after each boot: omac serve --start; omac watch &"
  elif linux_lingering; then
    doctor_ok "Linger is on" "omac watch and omac serve start at boot, with no one logged in"
  else
    doctor_fail "Linger is off: the services stop when the last session closes, and do not start at boot" "loginctl enable-linger $user"
  fi
  if [ "${OMAC_TAILSCALE:-on}" = off ] && in_container; then
    doctor_ok "Tailscale is off (OMAC_TAILSCALE=off)" "the cockpit answers inside the container only"
  elif ! serve_tailscale_bin >/dev/null; then
    doctor_warn "Tailscale is not installed: only this machine reaches the cockpit (ssh -L 7685:127.0.0.1:7685 from yours)" "https://tailscale.com/download/linux, then sudo tailscale up --ssh"
  elif ! serve_tailscale_ip >/dev/null 2>&1; then
    if in_container; then doctor_fail "Tailscale is not connected: the phone cannot reach OMAC" "TS_AUTHKEY=… in the .env beside compose.yaml (a reusable key from the Tailscale admin), then docker compose up -d"
    else doctor_fail "Tailscale is not connected" "sudo tailscale up --ssh"; fi
  else
    doctor_ok "Tailscale is up" "$(serve_tailscale_name "$(serve_tailscale_ip)" 2>/dev/null || serve_tailscale_ip)"
    host="${OMAC_SERVE_HOST:-127.0.0.1}"
    case "$host" in
      100.*) ;;
      127.*) [ -n "$(serve_public_base "$host" "${OMAC_SERVE_PORT:-7685}")" ] || in_container || doctor_warn "omac serve listens on $host, with no tailscale serve relay in front of it: the phone cannot reach it" "$(serve_relay_hint "${OMAC_SERVE_PORT:-7685}"), and OMAC_SERVE_PUBLIC_URL if omac cannot see the relay" ;;
      *) in_container || doctor_warn "omac serve listens on $host, not on the Tailscale address" "omac config set OMAC_SERVE_HOST \"\$(tailscale ip -4)\", then systemctl --user restart omac-serve" ;;
    esac
  fi
  for agent in claude; do
    doctor_have "$agent" || continue
    label=$(provider_state "$agent")
    if [ -n "$label" ]; then
      doctor_ok "$agent is signed in" "$label"
    else
      case "$agent" in
        claude) how="claude, then /login (or claude setup-token, and the token in agents.env)"
          in_container && how="docker compose exec -u omac omac claude, then /login (it stays in the volume)" ;;
      esac
      doctor_warn "$agent is not signed in: only you can, once" "from the phone, ssh here through Tailscale SSH (Termius, Blink), or from the host: $how"
    fi
  done
  disk=$(doctor_server_free_disk_gb)
  if [ -n "$disk" ] && [ "$disk" -lt "10" ]; then
    doctor_warn "${disk} GB left on the disk: worktrees, builds and Docker images fill it" "docker system prune, or a bigger disk"
  elif [ -n "$disk" ]; then
    doctor_ok "${disk} GB left on the disk"
  fi
  memory=$(doctor_server_free_memory_mb)
  if [ -n "$memory" ] && [ "$memory" -lt "2048" ]; then
    doctor_warn "${memory} MB of memory available: agents and builds will be killed" "a bigger VPS (16 GB for a few agents), or fewer agents at once"
  elif [ -n "$memory" ]; then
    doctor_ok "$((memory / 1024)) GB of memory available"
  fi
  doctor_stack_memory_gate
}

doctor_stack_memory_gate() {
  local dir psi margin
  dir=$(stack_cgroup_dir)
  psi=$(stack_psi_avg10 "$dir")
  [ -z "$dir" ] || margin=$(stack_cgroup_margin_mb "$dir")
  if [ -z "$psi" ] && [ -z "$margin" ]; then
    doctor_warn "No readable PSI nor cgroup v2 memory limit: Docker stacks are held on MemAvailable alone (margin $(stack_margin_threshold_mb) MB)" "needs /proc/pressure/memory (kernel 4.20+, psi=1) or a MemoryMax on the user slice"
    return 0
  fi
  doctor_ok "Docker stacks are held for memory" "PSI ${psi:-n/a}% (threshold $(stack_psi_threshold)%), cgroup margin ${margin:-n/a} MB (threshold $(stack_margin_threshold_mb) MB)"
}

# omac serve runs OMAC Core (packages/cockpit/core/server.ts) on Node 24 or newer and shows the React
# front it builds into web/dist.
doctor_serve_runtime() {
  if ! serve_node_ready; then
    doctor_fail "Node 24 or newer is missing: omac serve runs on it" "$(pkg_hint node)"
    return 1
  fi
  if [ -f "$OMAC_HOME/package-lock.json" ] && ! cmp -s "$OMAC_HOME/package-lock.json" "$OMAC_HOME/node_modules/.omac-lock"; then
    doctor_warn "OMAC Core's packages are not those of package-lock.json: omac serve installs them when it starts" "cd $OMAC_HOME && npm ci"
  fi
  if [ -f "$OMAC_HOME/web/dist/index.html" ]; then
    doctor_ok "omac serve runs OMAC Core (node $(node -v)) and the React front"
  else
    doctor_warn "The cockpit's front is not built: omac serve builds it when it starts" "$OMAC_HOME/web/build.sh"
  fi
}

# OMAC Core reads GitHub (packages/code/core/sync.ts): github.beat says when it last did.
doctor_github_sync() {
  serve_running || return 0
  if state_github_fresh; then
    doctor_ok "OMAC Core reads GitHub (one query per account)"
  else
    doctor_warn "OMAC Core has not read GitHub for 10 minutes: the cockpit's PRs and CI are stale" "omac serve --stop && omac serve --start"
  fi
}

doctor_serve() {
  doctor_section "iPad and browser (omac serve)"
  doctor_serve_runtime || return
  doctor_github_sync
  if serve_running; then
    doctor_ok "omac serve is running" "$(cut -d'#' -f1 "$(serve_url_file)"); omac serve --url for the address with its token"
    doctor_service_session serve "$(cat "$(serve_pidfile)")"
  else
    doctor_ok "omac serve is not running" "omac serve --start --tailscale to drive the agents from an iPad"
  fi
  doctor_serve_https
}

# omac.db's copies (packages/base/core/backup.ts, #1390): the last daily one, its date and size, and the quick_check of omac serve's
# start; a failed one says how to start again from the last copy. Nothing is restored by itself.
doctor_backups() {
  local state backups last size check_at check_word check_lines copy
  state=$(state_dir)
  backups="$state/backups"
  [ -f "$state/omac.db" ] || return 0
  doctor_section "omac.db copies"
  last=$(find "$backups" -maxdepth 1 -name 'omac-????-??-??.db' 2>/dev/null | sort | tail -1)
  if [ -n "$last" ]; then
    size=$(du -h "$last" 2>/dev/null | cut -f1)
    copy=$(basename "$last" .db)
    doctor_ok "Last daily copy: ${copy#omac-} ($size)" "$(short_path "$backups"), the last 7 kept"
  else
    doctor_warn "No daily copy of omac.db yet" "omac serve takes one a minute after it starts, then each day in $(short_path "$backups")"
  fi
  [ -f "$backups/quick-check" ] || return 0
  IFS=$'\t' read -r check_at check_word < "$backups/quick-check"
  if [ "$check_word" = ok ]; then
    doctor_ok "omac.db passed its quick_check" "at omac serve's start, $check_at"
    return 0
  fi
  check_lines=$(sed -n '2,4p' "$backups/quick-check" | tr '\n' ' ')
  copy=${last:-$(find "$state" -maxdepth 1 -name 'omac.db.before-*' 2>/dev/null | sort | tail -1)}
  if [ -n "$copy" ]; then
    doctor_warn "omac.db failed its quick_check at omac serve's start ($check_at): $check_lines" \
      "to start again from the last copy: omac serve --stop; mv $(short_path "$state")/omac.db $(short_path "$state")/omac.db.damaged; rm -f $(short_path "$state")/omac.db-wal $(short_path "$state")/omac.db-shm; cp $(short_path "$copy") $(short_path "$state")/omac.db; omac serve --start"
  else
    doctor_warn "omac.db failed its quick_check at omac serve's start ($check_at): $check_lines" "no copy to start again from yet: sqlite3 $(short_path "$state")/omac.db .recover"
  fi
}

# HTTPS on the tailnet (the service worker needs it): what keeps serve.tls
# from a certificate, else what the tailnet lacks for one.
doctor_serve_https() {
  local why
  serve_tailscale_bin >/dev/null || return 0
  if serve_running; then
    local listen_host listen_port listen_scheme public relay_target door
    read -r listen_host listen_port listen_scheme < "$(serve_listen_file)" 2>/dev/null
    relay_target=$(serve_relay_entry "$listen_host" "$listen_port" | cut -f2)
    case "$relay_target:${listen_scheme:-http}" in
      https*:http) doctor_warn "The relay talks HTTPS to omac serve, which is on plain HTTP: $relay_target" "$(serve_relay_hint "$listen_port") (omac serve answers plain HTTP from it, HTTPS or not)"; return ;;
      https://[0-9]*) doctor_warn "The relay's target is an IP address: the certificate is the MagicDNS name's, TLS fails: $relay_target" "$(serve_relay_hint "$listen_port") (or target https://<MagicDNS name>:$listen_port)"; return ;;
    esac
    door=$(serve_double_door "$listen_host" "$listen_port")
    if [ -n "$door" ]; then
      doctor_warn "Double door: omac serve listens on $listen_host:$listen_port while tailscale serve relays to it ($door): every tailnet device reaches that port in plain HTTP, past the relay" "omac config set OMAC_SERVE_HOST 127.0.0.1; omac config set OMAC_SERVE_PUBLIC_URL https://<machine>.<tailnet>.ts.net:8443; $(serve_relay_hint "$listen_port" | sed "s#http://[^ ]*#http://127.0.0.1:$listen_port#"); then restart omac serve"
    fi
    public=$(serve_public_base "$listen_host" "$listen_port")
    case "$public" in
      https://*) doctor_ok "HTTPS through a relay: $public" "tailscale serve (or OMAC_SERVE_PUBLIC_URL) hands it to omac serve; omac serve --url gives its address"; return ;;
    esac
  fi
  why=$(cat "$(serve_tls_file)" 2>/dev/null)
  [ -n "$why" ] || why=$(serve_tls_missing)
  case "$why" in
    "") if serve_running && [ -n "$(phone_link)" ] && [ "$(cut -c1-5 "$(serve_url_file)")" = "http:" ]; then
        doctor_warn "omac serve is on HTTP though the tailnet gives HTTPS" "omac serve --stop; omac serve --start --tailscale (or restart the omac-serve service)"
        return
      fi
      doctor_ok "HTTPS on the tailnet" "omac serve --tailscale serves https://<MagicDNS name>, opened offline from the home screen" ;;
    *MagicDNS*|*certificates*) doctor_warn "No HTTPS on the tailnet: $why, the cockpit stays on HTTP and does not open offline" "Tailscale admin › DNS: enable MagicDNS and HTTPS Certificates, then restart omac serve" ;;
    "Tailscale is not connected") doctor_warn "No HTTPS on the tailnet: Tailscale is not connected" "tailscale up" ;;
    tailscale\ cert\ failed*) doctor_warn "No HTTPS on the tailnet: $why" "never --operator (the agents would own the machine's Tailscale): $(serve_relay_hint "${OMAC_SERVE_PORT:-7685}"); port 443 taken: 8443; omac then announces the relay's address" ;;
    *) doctor_warn "No HTTPS on the tailnet: $why" "then restart omac serve" ;;
  esac
}

# The phone's backends (lib/phone.sh): set, failing, and whether a tap reaches
# the cockpit. Nothing is sent: omac notify --test does.
doctor_phone() {
  local backend failing
  doctor_section "Notifications on the phone"
  if [ -z "$(phone_backends)" ]; then
    doctor_ok "None" "Settings › Notifications › Notifications on the phone, or omac notify --phone-on"
    return
  fi
  doctor_have curl && doctor_have jq || doctor_fail "curl and jq are needed to send them" "$(pkg_hint jq)"
  [ "$(phone_webpush_devices)" -gt 0 ] && { doctor_have openssl || doctor_fail "openssl is needed to send Web Push" "$(pkg_hint openssl)"; }
  for backend in $(phone_backends); do
    failing=$(head -n 1 "$(phone_failing_file "$backend")" 2>/dev/null)
    if [ -n "$failing" ]; then
      doctor_warn "$backend does not answer since $(phone_failing_since "$backend"): $failing" "omac notify --test; the log: $(short_path "$(phone_log)")"
    elif [ "$backend" = ntfy ]; then doctor_ok "ntfy" "${OMAC_NOTIFY_NTFY%/*}/…; omac notify --test to send one"
    elif [ "$backend" = webpush ]; then doctor_ok "Web Push: $(phone_webpush_devices) device(s) subscribed from the cockpit" "omac notify --test to send one"
    else doctor_ok "Webhook" "omac notify --test to send one"; fi
  done
  [ -n "${OMAC_NOTIFY_NTFY:-}${OMAC_NOTIFY_WEBHOOK:-}" ] || return 0
  [ -n "$(phone_link)" ] && doctor_ok "A tap opens the card in the cockpit" "$(phone_link)" \
    || doctor_warn "A tap opens nothing: omac serve does not listen where a phone reaches it" "omac serve --start --tailscale"
}

doctor_disk() {
  local free
  doctor_section "Disk"
  free=$(df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 && $3 + $4 > 0 { printf "%d", $4 * 100 / ($3 + $4) }')
  [ -n "$free" ] || return 0
  if [ "$free" -lt 10 ]; then
    doctor_warn "Only $free% of the disk is left" "omac running --idle lists the worktrees that sleep and what frees their disk"
  else
    doctor_ok "$free% of the disk is left"
  fi
  doctor_tmp_strays
}

# What omac's user left in /tmp for more than two days: told, never removed (the agents now write in their own TMPDIR).
doctor_tmp_strays() {
  local strays count kb biggest
  strays=$(agent_tmp_strays /tmp 2)
  [ -n "$strays" ] || { doctor_ok "Nothing of yours older than two days in /tmp"; return 0; }
  count=$(printf '%s\n' "$strays" | wc -l | tr -d ' ')
  kb=$(printf '%s\n' "$strays" | awk -F'\t' '{ total += $1 } END { printf "%d", total }')
  biggest=$(printf '%s\n' "$strays" | head -n 3 | awk -F'\t' '{ printf "%s%s (%d MB)", (NR > 1 ? ", " : ""), $2, $1 / 1024 }')
  doctor_warn "$count entries of yours older than two days in /tmp, $((kb / 1024)) MB" "the biggest: $biggest; omac never removes them, check and delete them yourself"
}

cmd_doctor() {
  omac_path
  if [ "${1:-}" = --first-steps ]; then doctor_first_steps; return; fi
  if worker_joined; then
    doctor_install; doctor_worker; doctor_projects; doctor_sessions; doctor_disk; doctor_github; doctor_docker; doctor_tools; doctor_front
  else
    doctor_first_steps || true
    doctor_install
    if on_linux; then doctor_linux; else doctor_apps; fi
    doctor_projects; doctor_sessions; doctor_disk; doctor_github; doctor_docker
    doctor_tools; doctor_qa_browser; doctor_watch; doctor_serve; doctor_backups; doctor_front; doctor_phone
  fi
  doctor_optional_section
  echo
  [ "$DOCTOR_FAILS" -gt 0 ] && { echo "$DOCTOR_FAILS problem(s) to fix."; return 1; }
  echo "All good."
}

# omac doctor on a worker (#1178): what its daemon and its tasks need, nothing of a cockpit (omac serve, omac watch, the app).
doctor_worker() {
  local url running=""
  doctor_section "Worker"
  url=$(sed -n 's/^OMAC_WORKER_URL=//p' "$(worker_conf_file)" 2>/dev/null)
  doctor_ok "Joined to the Core" "$url"
  if serve_node_ready; then doctor_ok "Node 24 or later" "$(node --version 2>/dev/null)"
  else doctor_fail "Node 24 or later is needed by the worker's daemon" "$(pkg_hint node)"; fi
  if stream_ready; then doctor_ok "Claude's stream mode" "claude $(claude --version 2>/dev/null | awk '{ print $1; exit }')"
  else doctor_fail "Claude $OMAC_MIN_CLAUDE or later is needed: a worker runs Claude in stream mode" "claude update, or curl -fsSL https://claude.ai/install.sh | bash"; fi
  if on_linux; then
    if linux_lingering; then doctor_ok "Linger is on" "the worker runs with no one logged in, and starts at boot"
    else doctor_fail "Linger is off: the worker stops when you log out, and does not start at boot" "as root: loginctl enable-linger $(worker_user)"; fi
    if ! worker_user_bus; then
      doctor_fail "No systemd session for $(worker_user) (su and sudo open none)" "log in as $(worker_user) directly over SSH, then omac worker install"
      return 0
    fi
    systemctl --user is-active --quiet omac-worker.service 2>/dev/null && running=1
  else launchctl print "gui/$(id -u)/dev.omac.worker" >/dev/null 2>&1 && running=1; fi
  if [ -n "$running" ]; then doctor_ok "The worker runs with the session"
  else doctor_fail "The worker does not run" "omac worker install"; fi
}
