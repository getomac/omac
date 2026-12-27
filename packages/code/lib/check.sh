# shellcheck shell=bash
# omac check [PATH] [--wait SECONDS] [--fix] — is the environment of a checkout
# (the current directory's by default) up the way omac runs it? Sourced by bin/omac.
#
#   deps       a worktree's node_modules installed for its lockfile (omac deps)
#   front      its dev server (a package.json's or PROJECT_DEV), listening
#              from this directory, answering
#   tailnet    with OMAC_FRONT_HOST=tailscale: that front answering to the
#              MagicDNS name, on a port tailscale serve serves
#   env        a variable the compose needs that no .env sets
#   system     a binary, library or registry login the .omac.yml asks for
#   stack-NAME a per-worktree service of the .omac.yml, running and healthy
#   front-NAME each process of the .omac.yml on its own port
#   back       the main checkout's compose stack (env local only)
#
# A worktree's front is checked on the port omac keeps for it.
#
# --wait stops as soon as everything still down is something waiting cannot change (dependencies
# missing or out of date with no install running, a rival on the front's port, a blocked tailnet
# name, GraphQL not answering); with --fix it keeps waiting for what it started.
#
# --fix brings back what is down exactly as omac starts it (the same dev
# command, the same compose files), in the order
# it depends on: Docker (opened on macOS), the main stack, its database, the
# worktree's own services (.omac.yml), the dependencies, the front. A step that fails stops what
# depends on it and is tried once more; a second failure ends the run at once,
# with its cause, instead of waiting for what cannot come up. --wait polls until
# everything answers. Exit 0 when it all does. Agents run it before they
# conclude that anything is broken (issue_worktree_context).
#
# Output: --fix first says what it runs for each item down ("fix: front: running
# <command>, log <path>"; Docker, the worktree's services and the front write their output to a
# log); while waiting, one line per change ("front: OK after 12 s", "back:
# still KO (24 s / 120 s)"), never the same line twice; at the end the usual report
# and, for each item still KO, the path of its log and its last lines. Without
# --fix and with everything up, the output is the report alone.

# The HTTP status of $1 ($2: an extra header), 000 when nothing answers.
check_http() {
  local code
  code=$(curl -s -o /dev/null -m "${3:-6}" -w '%{http_code}' ${2:+-H "$2"} "$1" 2>/dev/null)
  printf '%s' "${code:-000}"
}

check_line() {   # STATE NAME DETAIL [FIX]
  CHECK_OUT+="$(printf '%-4s %-10s %s' "$1" "$2" "$3")"$'\n'
  [ -n "${4:-}" ] && CHECK_OUT+="$(printf '     %-10s → %s' "" "$4")"$'\n'
  [ "$1" = OK ] || [ "$1" = "--" ] || CHECK_FAIL+=" $2"
}

# The KO just reported for NAME is one that waiting cannot change: nothing running will fix it.
check_settled() { CHECK_SETTLED+=" $1"; }

# Everything down is settled: waiting longer would only run out the clock.
check_all_settled() {
  local name
  for name in $CHECK_FAIL; do
    case " $CHECK_SETTLED " in *" $name "*) ;; *) return 1 ;; esac
  done
}

# Fronts listening from inside the checkout: `port<TAB>pid<TAB>command`.
check_front_ports() {
  running_listeners | awk -F'\t' -v OFS='\t' -v p="$PROJECT_PATH" \
    '$4 == p || index($4, p "/") == 1 { print $2, $1, $3 }'
}

# Another process listening on the front's port $1 (pid $2 is the front):
# `address pid cwd`. A vite on [::1]:3000 beside a next on *:3000 starts without
# a conflict, and localhost, resolved to ::1 first, reaches the vite.
check_port_rival() {
  local address pid
  read -r address pid < <(lsof -nP -iTCP:"$1" -sTCP:LISTEN -Fpn 2>/dev/null \
    | awk -v front="$2" '/^p/ { pid = substr($0, 2) } /^n/ && pid != front { print substr($0, 2), pid; exit }')
  [ -n "$pid" ] || return 1
  printf '%s %s %s\n' "$address" "$pid" "$(lsof -a -d cwd -p "$pid" -Fn 2>/dev/null | sed -n 's/^n//p')"
}

# The front on the tailnet (OMAC_FRONT_HOST=tailscale): its dev server answering to the MagicDNS name, then each hop
# from the address the cockpit shows down to the dev server (front_hops), the first one that does not answer named.
check_front_tailnet() {
  local port="$1" name tailnet_port scheme code hops
  name=$(front_name) || return 0
  read -r tailnet_port scheme < <(front_served | awk -v port="$port" '$1 == port { print $2, $3; exit }')
  code=$(check_http "http://localhost:$port/" "Host: $name" 15)
  if [ "$code" = 403 ]; then
    check_line KO tailnet "${scheme:-http}://$name:${tailnet_port:-$port} → 403: the dev server blocks the tailnet name" \
      "restart the front from omac (it exports __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS with TURBO_ENV_MODE=loose), or allow $name in its config"
    check_settled tailnet
    return
  fi
  if hops=$(front_hops "$port"); then
    check_line OK tailnet "${hops#ok }"
    return
  fi
  case "$hops" in
    dev:*) check_line KO tailnet "$hops" "the front's window (omac logs), or restart it from the cockpit" ;;
    relay:*) check_line KO tailnet "$hops" "omac serve --status on the VPS; omac worker status on a worker" ;;
    tailscale:*) check_line KO tailnet "$hops" "omac serves it again within a minute; else $(front_fix)" ;;
    *) check_line KO tailnet "$hops" "tailscale serve status says where http://$name:$((port + FRONT_TAILNET_OFFSET)) leads" ;;
  esac
}

# The front's addresses to test on: the one the cockpit shows first (front_url), then localhost, which this machine
# always reaches, when they differ.
check_front_urls() {
  local port="$1" shown
  shown=$(front_url "$port")
  CHECK_FRONT_URL="$shown"
  CHECK_URLS="http://localhost:$port"$'\n'"$CHECK_URLS"
  [ "$shown" = "http://localhost:$port" ] || CHECK_URLS="$shown"$'\n'"$CHECK_URLS"
}

# What the environment needs on this machine (docs/ENVIRONMENTS.md § 6.8), a line each: the variables compose says are not
# set (with the .env that should carry them), the binaries, libraries and registry logins of the .omac.yml `system`, and
# each per-worktree service of the worktree's own stack, running and healthy.
check_environment() {
  local docker_up="$1" variable bin lib registry project service id health tsv
  if [ "$PROJECT_DOCKER" = 1 ] && [ -n "$docker_up" ]; then
    while IFS= read -r variable; do
      [ -n "$variable" ] || continue
      check_line KO env "$variable is not set for the compose of $(short_path "$PROJECT_PATH")" "add $variable= to $(short_path "$PROJECT_ROOT/.env") (a worktree copies it)"
      check_settled env
    done < <(cd "$PROJECT_PATH" && compose_files_env "" docker compose config -q 2>&1 \
      | sed -nE 's/.*The \\?"([A-Za-z_][A-Za-z0-9_]*)\\?" variable is not set.*/\1/p' | sort -u)
  fi
  tsv=$(env_tsv "$PROJECT_ROOT")
  while IFS=$'\t' read -r _ bin; do
    command -v "$bin" >/dev/null 2>&1 && continue
    check_line KO system "$bin is not installed on this machine" "install $bin (the .omac.yml system.bins)"; check_settled system
  done < <(awk -F'\t' '$1 == "system" && $2 == "bin" { print $1 "\t" $3 }' <<< "$tsv")
  while IFS=$'\t' read -r _ lib; do
    on_linux || continue
    ldconfig -p 2>/dev/null | grep -qF "$lib" && continue
    check_line KO system "$lib is missing on this machine" "install the package that has $lib (the .omac.yml system.libs)"; check_settled system
  done < <(awk -F'\t' '$1 == "system" && $2 == "lib" { print $1 "\t" $3 }' <<< "$tsv")
  while IFS=$'\t' read -r _ registry; do
    check_registry_login "$registry" && continue
    check_line KO system "no docker login for $registry" "docker login $registry"; check_settled system
  done < <(awk -F'\t' '$1 == "system" && $2 == "login" { print $1 "\t" $3 }' <<< "$tsv")
  [ -n "$docker_up" ] && envstack_wanted || return 0
  project=$(envstack_project)
  while IFS= read -r service; do
    [ -n "$service" ] || continue
    id=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service" | head -1)
    if [ -z "$id" ]; then
      check_line KO "stack-$service" "$service of $project is not running (log $(short_path "$(envstack_log)"))" "omac check --fix"
      continue
    fi
    health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null)
    case "$health" in
      unhealthy) check_line KO "stack-$service" "$service of $project runs but its healthcheck fails" "docker logs $id" ;;
      starting) check_line KO "stack-$service" "$service of $project is starting (healthcheck)" "wait: omac check --wait 180" ;;
      none|"") check_line OK "stack-$service" "$service of $project runs" ;;
      *) check_line OK "stack-$service" "$service of $project runs ($health)" ;;
    esac
  done < <(awk -F'\t' '$1 == "service" && $3 == "mode" && $4 == "per-worktree" { print $2 }' <<< "$tsv")
}

# A `docker login` is kept for registry $1 in the Docker config: an auth or a credential helper for it, or a store for all.
check_registry_login() {
  local config="${DOCKER_CONFIG:-$HOME/.docker}/config.json"
  [ -f "$config" ] || return 1
  jq -e --arg r "$1" '(.auths // {} | has($r)) or (.credHelpers // {} | has($r)) or ((.credsStore // "") != "")' "$config" >/dev/null 2>&1
}

# Where the last omac check of PATH is kept, for the worker's daemon to relay it (packages/workers/core/worker.ts checkName).
check_snapshot_file() { printf '%s/%s.txt' "$(project_state check)" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '_')"; }

check_run() {
  local env="$1" ports port pid cmd code url kept ok="" f n rival_address rival_pid rival_cwd rival_fix docker_up
  CHECK_OUT=""; CHECK_FAIL=""; CHECK_URLS=""; CHECK_SETTLED=""; CHECK_FRONT_URL=""
  docker_up=""
  if [ "$env" = local ] && [ "$PROJECT_DOCKER" = 1 ]; then
    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then docker_up=1
    else check_line KO docker "not running" "install or start Docker, then omac check --fix"; fi
  fi

  # Back: the main checkout's stack, which a worktree shares.
  if [ "$env" = local ] && [ "$PROJECT_DOCKER" = 1 ] && [ -n "$docker_up" ]; then
    n=$(cd "$PROJECT_ROOT" && docker compose ps --status running -q 2>/dev/null | grep -c .)
    if [ "${n:-0}" -gt 0 ]; then check_line OK back "$n container(s) running in $(short_path "$PROJECT_ROOT"), the main checkout's compose, shared: a worktree never runs docker compose on it"
    else check_line KO back "the stack of $(short_path "$PROJECT_ROOT") is down" "omac check --fix (docker compose up -d in the main checkout, its ports moved where another stack holds them)"; fi
  elif [ "$env" != local ]; then
    check_line -- back "env $env: the front talks to the remote $env back"
  fi

  [ "$env" != local ] || check_environment "$docker_up"

  # A worktree's dependencies, installed for its lockfile.
  if [ -n "$PROJECT_WORKTREE" ]; then
    case "$(worktree_deps_state "$PROJECT_PATH")" in
      ok) check_line OK deps "node_modules installed for the lockfile" ;;
      installing) check_line KO deps "$(worktree_deps_cmds "$PROJECT_PATH") still running (log $(short_path "$(worktree_deps_file "$PROJECT_PATH" log)"))" "wait: omac check --wait 180" ;;
      missing) check_line KO deps "no node_modules" "omac check --fix (runs $(worktree_deps_cmds "$PROJECT_PATH"))"; check_settled deps ;;
      stale) check_line KO deps "node_modules not installed for the current lockfile" "omac check --fix (runs $(worktree_deps_cmds "$PROJECT_PATH"))"; check_settled deps ;;
      setup) check_line KO deps "the setup command (PROJECT_WORKTREE_SETUP) has not run yet" "wait: omac check --wait 180" ;;
    esac
    case "$(worktree_setup_state "$PROJECT_PATH")" in
      ok) check_line OK setup "PROJECT_WORKTREE_SETUP ran in this worktree" ;;
      failed) check_line KO setup "PROJECT_WORKTREE_SETUP failed (log $(short_path "$(worktree_deps_file "$PROJECT_PATH" log)")): fix what it needs by hand, it does not run again"; check_settled setup ;;
    esac
  fi

  # Front: a dev server started from this directory, answering over HTTP,
  # whether a package.json or the project's own PROJECT_DEV starts it.
  if [ "$env" = local ] && [ -n "$(env_ported_processes)" ]; then
    check_processes
  elif [ -f "$PROJECT_PATH/package.json" ] || [ -n "$(project_dev_cmd "$env")" ]; then
    ports=$(check_front_ports)
    kept=$(worktree_front_port)
    while IFS=$'\t' read -r port pid cmd; do
      [ -n "$port" ] || continue
      if read -r rival_address rival_pid rival_cwd < <(check_port_rival "$port" "$pid"); then
        rival_fix="stop the one that should not run"
        case "$rival_address" in "[::1]:"*) rival_fix+="; until then http://127.0.0.1:$port reaches this front" ;; esac
        check_line KO front "localhost:$port may reach $rival_address instead (pid $rival_pid in $(short_path "$rival_cwd")), not this front ($cmd, pid $pid)" "$rival_fix"
        check_settled front
        ok=1; break
      fi
      code=$(check_http "http://localhost:$port/" "" 15)
      case "$code" in 000|400|426) continue ;; esac
      url="http://localhost:$port"
      if [ -n "$kept" ] && [ "$port" != "$kept" ]; then
        check_line OK front "$url → $code ($cmd, pid $pid), not on this worktree's port $kept: its dev script ignores PORT and --port"
        check_front_urls "$port"
        ok=1; break
      fi
      if [ "${code:0:1}" = 5 ]; then
        check_line KO front "$url → $code ($cmd, pid $pid): it runs but errors" "read its output (the dev window of its tmux session, or the log omac check --fix wrote)"
      else
        check_line OK front "$url → $code ($cmd, pid $pid), port $port, link $(front_url "$port")$PROJECT_URL_PATH, run with: $(project_dev_cmd "$env")"
        front_on && check_front_tailnet "$port"
      fi
      check_front_urls "$port"
      ok=1; break
    done <<< "$ports"
    [ -n "$ok" ] || check_line KO front "no dev server answers from $(short_path "$PROJECT_PATH")" \
      "omac check --fix (runs, from this directory: $(project_dev_cmd "$env"))"
  fi
}

# Each process of the .omac.yml on its own port (docs/ENVIRONMENTS.md § 5): listening there from this checkout and
# answering, nothing else holding its port, and no process of the checkout on a port none of them has (one that slid to
# the next free port instead of failing).
check_processes() {
  local listeners name port pid ready code url_path primary log rival_address rival_pid rival_cwd assigned=" " cmd
  listeners=$(check_front_ports)
  primary=$(env_main_process)
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    log=$(env_log_file "$name")
    port=$(env_process_port "$name") || { check_line KO "front-$name" "$name has no port yet" "omac check --fix"; continue; }
    assigned+="$port "
    pid=$(awk -F'\t' -v p="$port" '$1 == p { print $2; exit }' <<< "$listeners")
    if [ -z "$pid" ]; then
      if read -r rival_address rival_pid rival_cwd < <(check_port_rival "$port" ""); then
        check_line KO "front-$name" "port $port of $name is held by pid $rival_pid in $(short_path "$rival_cwd") ($rival_address)" "stop it, then omac check --fix"
        check_settled "front-$name"
      else
        check_line KO "front-$name" "$name does not listen on its port $port (log $(short_path "$log"))" "omac check --fix"
      fi
      continue
    fi
    ready=$(env_process_field "$name" ready)
    code=$(check_http "http://localhost:$port${ready:-/}" "" 15)
    case "$code" in
      000|400|426) check_line KO "front-$name" "$name listens on $port but http://localhost:$port${ready:-/} does not answer (log $(short_path "$log"))" "wait, or read its log" ;;
      5*) check_line KO "front-$name" "http://localhost:$port${ready:-/} → $code: $name runs but errors" "read its log: $(short_path "$log")" ;;
      *) check_line OK "front-$name" "http://localhost:$port${ready:-/} → $code ($name, pid $pid)"
         url_path=$(env_process_field "$name" url_path)
         if [ "$name" = "$primary" ]; then check_front_urls "$port"; front_on && check_front_tailnet "$port"
         elif [ -n "$url_path" ]; then CHECK_URLS+="http://localhost:$port"$'\n'
         fi ;;
    esac
  done < <(env_ported_processes)
  while IFS=$'\t' read -r port pid cmd; do
    [ -n "$port" ] || continue
    case "$assigned" in *" $port "*) continue ;; esac
    check_line KO front-port "$cmd (pid $pid) listens on $port, the port of no process: it slid off its own" \
      "give it its port argument in .omac.yml (Vite: --strictPort), then omac check --fix"
  done <<< "$listeners"
}

check_report() {
  local file
  file=$(check_snapshot_file "$PROJECT_PATH")
  mkdir -p "$(dirname "$file")"
  {
    printf 'omac check — %s, env %s\n' "$PROJECT_TITLE" "$1"
    printf '%s' "$CHECK_OUT"
    if [ -n "$CHECK_URLS" ]; then printf 'Test on:\n'; printf '%s' "$CHECK_URLS" | sed 's/^/  /'; fi
    [ -z "$CHECK_FAIL" ] && echo "All up." || echo "Down:$CHECK_FAIL"
  } | tee "$file"
}

# The last omac check a worker relayed for its task at PATH (packages/workers/core/relay.ts remoteCheck), when PATH is one.
check_remote_report() {
  local row worker file
  row=$(state_remote_row "$1") || return 1
  IFS=$'\t' read -r _ _ _ _ worker _ <<< "$row"
  file="$(dirname "$(state_file x)")/remote/$worker/check/$(basename "$(proof_dir_path "$1")").txt"
  [ -s "$file" ] || { echo "omac check: $worker runs $(short_path "$1") and has not relayed a check yet"; return 1; }
  echo "(relayed by $worker)"
  cat "$file"
}

check_log_add() {   # NAME PATH
  case "$CHECK_LOGS" in *"$1"$'\t'"$2"$'\n'*) return 0 ;; esac
  CHECK_LOGS+="$1"$'\t'"$2"$'\n'
}

check_stuck() {   # STEP WHY
  CHECK_STUCK+=" $1"
  CHECK_WHY+="$1: $2"$'\n'
}

check_front_alive() { [ -n "${CHECK_FRONT_PID:-}" ] && kill -0 "$CHECK_FRONT_PID" 2>/dev/null; }

# What is down, brought back in the order it depends on (back, the worktree's services, deps, front), as
# project_launch starts it, each step said first. A step that fails stops what depends on it and
# is left in CHECK_STUCK with its reason in CHECK_WHY.
check_fix() {   # ENV [STEPS]
  local env="$1" steps="${2:-stack services deps front}" step log
  CHECK_STUCK=""; CHECK_WHY=""
  for step in $steps; do
    case "$step" in
      stack)
        case "$CHECK_FAIL" in *docker*|*back*) ;; *) continue ;; esac
        log=$(stack_log)
        echo "fix: back: Docker, then docker compose up -d in $(short_path "$PROJECT_ROOT"), then its database, log $(short_path "$log")"
        check_log_add docker "$log"; check_log_add back "$log"
        if ! stack_up; then
          echo "fix: back: $STACK_WHY"
          check_stuck back "$STACK_WHY"
        fi ;;
      services)
        case "$CHECK_FAIL" in *stack-*) ;; *) continue ;; esac
        case "$CHECK_STUCK" in *back*) echo "fix: services: not started, the back is down"; continue ;; esac
        envstack_wanted || continue
        echo "fix: services: ports, .env files, database copies and containers of $(envstack_project), log $(short_path "$(envstack_log)")"
        check_log_add services "$(envstack_log)"
        if ! envstack_up; then
          echo "fix: services: $STACK_WHY"
          check_stuck services "$STACK_WHY"
        fi ;;
      deps)
        case "$CHECK_FAIL" in *deps*) ;; *) continue ;; esac
        if worktree_deps_busy "$PROJECT_PATH"; then echo "fix: deps: already installing"
        else
          echo "fix: deps: $(worktree_deps_cmds "$PROJECT_PATH") in the background"
          "$OMAC_HOME/bin/omac" deps "$PROJECT_PATH" --background
        fi ;;
      front)
        case "$CHECK_FAIL" in *front*) ;; *) continue ;; esac
        case "$CHECK_STUCK" in *back*|*services*) echo "fix: front: not started, its back is not up"; continue ;; esac
        [ -n "$(check_front_ports)" ] && { echo "fix: front: running but failing, left alone"; continue; }
        [ -n "$(project_dev_cmd "$env")" ] || continue
        worktree_front_claim
        log="$(project_state dev-logs)"; mkdir -p "$log"
        log="$log/$(printf '%s' "$PROJECT_TITLE" | tr -c 'A-Za-z0-9._-' '-').log"
        echo "fix: front: running $(project_dev_cmd "$env"), log $(short_path "$log")"
        CHECK_FRONT_PID=$(cd "$PROJECT_PATH" && { nohup bash -c "$(project_dev_cmd "$env")" > "$log" 2>&1 & echo $!; })
        CHECK_LOG="$log"
        check_log_add front "$log" ;;
    esac
  done
}

# One line per change of what is down while waiting, never the same line twice.
check_progress() {   # PREVIOUS_FAIL STARTED WAIT
  local name changed="" elapsed=$(( SECONDS - $2 ))
  for name in $1; do
    case " $CHECK_FAIL " in *" $name "*) ;; *) echo "$name: OK after $elapsed s"; changed=1 ;; esac
  done
  [ -n "$changed" ] || return 0
  for name in $CHECK_FAIL; do echo "$name: still KO ($elapsed s / $3 s)"; done
}

# For each item still down: its log and the end of it.
check_failure_logs() {
  local name log
  [ -n "$PROJECT_WORKTREE" ] && case "$CHECK_FAIL" in *deps*) check_log_add deps "$(worktree_deps_file "$PROJECT_PATH" log)" ;; esac
  while IFS=$'\t' read -r name log; do
    [ -n "$name" ] || continue
    case " $CHECK_FAIL " in *" $name "*) ;; *) continue ;; esac
    if [ -s "$log" ]; then printf '\n%s log: %s\n' "$name" "$(short_path "$log")"; tail -n 8 "$log" | sed 's/^/  | /'
    else printf '\n%s log: %s (empty or missing)\n' "$name" "$(short_path "$log")"; fi
  done <<< "$CHECK_LOGS"
}

cmd_check() {
  omac_path
  local path="" wait=0 fix="" env deadline started previous_fail front_retried=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --wait) wait="${2:-120}"; shift ;;
      --fix) fix=1 ;;
      -h|--help) sed -n "2,36p" "$OMAC_HOME/packages/code/lib/check.sh" | sed 's/^# \{0,1\}//'; return 0 ;;
      *) path="$1" ;;
    esac
    shift
  done
  if [ -n "$path" ] && [ ! -d "$path" ] && state_remote_row "$path" >/dev/null; then check_remote_report "$path"; return; fi
  path=$(git -C "${path:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || { echo "omac check: not in a git checkout"; return 2; }
  project_load "$(project_realpath "$path")"
  env=$(project_env_get)
  CHECK_LOG="" CHECK_LOGS="" CHECK_STUCK="" CHECK_WHY="" CHECK_FRONT_PID=""
  check_run "$env"
  if [ -n "$fix" ] && [ -n "$CHECK_FAIL" ]; then
    check_fix "$env"
    if [ -n "$CHECK_STUCK" ]; then
      echo "fix:${CHECK_STUCK} failed, trying once more"
      check_run "$env"
      check_fix "$env"
      check_run "$env"
    fi
    [ "$wait" -gt 0 ] || wait=120
  fi
  started=$SECONDS deadline=$((SECONDS + wait))
  while [ -n "$CHECK_FAIL" ] && [ -z "$CHECK_STUCK" ] && [ "$SECONDS" -lt "$deadline" ] && { [ -n "$fix" ] || ! check_all_settled; }; do
    previous_fail="$CHECK_FAIL"
    sleep 3; check_run "$env"
    check_progress "$previous_fail" "$started" "$wait"
    [ -n "$fix" ] && [ -n "$CHECK_FRONT_PID" ] && case "$CHECK_FAIL" in *front*) check_front_alive || {
      if [ -z "$front_retried" ]; then
        front_retried=1
        echo "fix: front: exited before answering, starting it once more"
        check_fix "$env" front
      else
        check_stuck front "exited before answering, twice"
      fi
    } ;; esac
  done
  check_report "$env"
  [ -n "$CHECK_WHY" ] && printf 'Not fixed:\n%s' "$(printf '%s' "$CHECK_WHY" | sed 's/^/  /')" && echo
  [ -n "$CHECK_FAIL" ] && check_failure_logs
  [ -n "$CHECK_LOG" ] && printf 'Front started in the background, log: %s\n' "$(short_path "$CHECK_LOG")"
  [ -z "$CHECK_FAIL" ]
}
