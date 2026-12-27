# shellcheck shell=bash
# omac — A project's compose stack, and the browser on its dev server. Sourced by bin/omac.

# ── Docker ──────────────────────────────────────────────────────────────────
#
# The same on any Docker: a service is reached on a port published on
# 127.0.0.1, http://127.0.0.1:<port> for the browser and Node alike, never by
# a name a Docker app gives it. A port OMAC picks for a service (a worktree's
# own service, a stack's port another stack holds) comes from OMAC_PORT_RANGE and
# is kept in $(project_state ports)/<stack>.<service>.<target> so it does not
# move between runs, until the stack is cleaned up.

docker_port_dir() { project_state ports; }

# Every host port a running container publishes: `compose-project port`.
docker_published() {
  local name ports
  docker ps --format '{{.Label "com.docker.compose.project"}}|{{.Ports}}' 2>/dev/null \
    | while IFS='|' read -r name ports; do
      grep -oE ':[0-9]+->' <<< "$ports" | tr -dc '0-9\n' | sed "s/^/${name:--} /"
    done | sort -u
}

# Whether something listens on loopback port $1, on 127.0.0.1 or on ::1: a dev server on ::1 alone (Vite on macOS,
# where localhost is ::1 first) holds its port as much as one on 127.0.0.1.
docker_port_listening() { (: < "/dev/tcp/127.0.0.1/$1") 2>/dev/null || (: < "/dev/tcp/::1/$1") 2>/dev/null; }

# Whether host port $1 is held by anything but port $4 of service $3 in stack
# $2: by another port OMAC keeps, another stack's container, or any listener on
# loopback. DOCKER_PUBLISHED (docker_published) is read once by the
# caller.
docker_port_taken() {
  local port="$1" stack="$2" key="$2.$3.$4" f
  for f in "$(docker_port_dir)"/*.*.*; do
    [ -f "$f" ] && [ "${f##*/}" != "$key" ] && [ "$(cat "$f")" = "$port" ] && return 0
  done
  grep -qE "^[^ ]+ $port\$" <<< "$DOCKER_PUBLISHED" || { docker_port_listening "$port"; return; }
  ! grep -qxF "$stack $port" <<< "$DOCKER_PUBLISHED"
}

# The ports the fronts of this machine take besides their own (packages/code/lib/front.sh): their relay's
# (port + FRONT_RELAY_OFFSET) and their tailnet address's (port + FRONT_TAILNET_OFFSET), for every port omac keeps and
# every front a task shows (the main checkout's too).
docker_ports_derived() {
  { cat "$(docker_port_dir)"/*.*.* 2>/dev/null
    state_rows tasks 2>/dev/null | awk -F'\t' 'NR == 1 { for (i = 1; i <= NF; i++) if ($i == "port") c = i; next } c && $c ~ /^[0-9]+$/ { print $c }'
  } | awk -v t="$FRONT_TAILNET_OFFSET" -v r="$FRONT_RELAY_OFFSET" '/^[0-9]+$/ { print $1 + t; print $1 + r }' | sort -un
}

# A port new to the range is neither the relay nor the tailnet port of another front (DOCKER_DERIVED, read once by the
# caller), and its own relay port is free: else its relay would not listen, or Vite, which tries the wildcard addresses,
# would refuse it (#413), and the tailnet would get a 502 where the front runs.
docker_port_fresh() {
  local relay
  relay=$(($1 + FRONT_RELAY_OFFSET))
  [ "$relay" -le 65535 ] && ! grep -qx "$1" <<< "$DOCKER_DERIVED" && ! docker_port_listening "$relay"
}

# The port OMAC keeps for port $3 of service $2 in stack $1: the one kept
# already while nothing else holds it, else $4 when free, else the first free
# one in OMAC_PORT_RANGE. One claim at a time on this machine (the ports folder's lock, waited for DOCKER_CLAIM_WAIT
# seconds): two Starts at once never take the same port.
docker_port_claim() {
  local stack="$1" service="$2" target="$3" want="${4:-}" file port="" range low high n lock rc=0
  file="$(docker_port_dir)/$stack.$service.$target"
  mkdir -p "${file%/*}"
  lock="${file%/*}/.claim.lock"
  lock_take "$lock" "${DOCKER_CLAIM_WAIT:-30}" 120 || { echo "omac: the ports are being claimed by another process ($(lock_holder "$lock"))" >&2; return 1; }
  DOCKER_PUBLISHED=$(docker_published)
  port=$(cat "$file" 2>/dev/null)
  if [ -z "$port" ] || docker_port_taken "$port" "$stack" "$service" "$target"; then
    port=""
    DOCKER_DERIVED=$(docker_ports_derived)
    [ -n "$want" ] && ! docker_port_taken "$want" "$stack" "$service" "$target" && port="$want"
    if [ -z "$port" ]; then
      range="${OMAC_PORT_RANGE:-18000-18999}"; low="${range%-*}"; high="${range#*-}"
      for ((n = low; n <= high; n++)); do
        docker_port_taken "$n" "$stack" "$service" "$target" || ! docker_port_fresh "$n" || { port=$n; break; }
      done
    fi
  fi
  if [ -n "$port" ]; then printf '%s\n' "$port" > "$file"; printf '%s' "$port"; else rc=1; fi
  lock_drop "$lock"
  return "$rc"
}

# The port OMAC keeps for port $3 of service $2 in stack $1, if any.
docker_port_kept() { cat "$(docker_port_dir)/$1.$2.$3" 2>/dev/null; }

# Cleaning up stack $1: the ports OMAC kept for it are free again.
docker_ports_release() { rm -f "$(docker_port_dir)/$1".*; }

# Where port $3 (80 by default) of service $2 in stack $1 is reached:
# http://127.0.0.1:<port>, the port OMAC keeps for it, else the one its running
# container publishes.
docker_service_url() {
  local stack="$1" service="$2" target="${3:-80}" port id
  port=$(docker_port_kept "$stack" "$service" "$target")
  if [ -z "$port" ]; then
    id=$(docker ps -q --filter "label=com.docker.compose.project=$stack" --filter "label=com.docker.compose.service=$service" 2>/dev/null | head -1)
    [ -n "$id" ] && port=$(docker port "$id" "$target/tcp" 2>/dev/null | sed -nE 's/.*:([0-9]+)$/\1/p' | head -1)
  fi
  [ -n "$port" ] || return 1
  printf 'http://127.0.0.1:%s' "$port"
}

# Run "$@" with COMPOSE_FILE set to the compose files of the current directory
# (COMPOSE_FILE from the environment or ./.env, else compose's defaults), plus
# $1 when it is a file: an override of OMAC's.
compose_files_env() {
  local extra="$1" list="${COMPOSE_FILE:-}" files="" f; shift
  [ -n "$list" ] || list=$(sed -nE 's/^COMPOSE_FILE=["'"'"']?([^"'"'"']*)["'"'"']?$/\1/p' .env 2>/dev/null | tail -1)
  if [ -n "$list" ]; then
    for f in ${list//:/ }; do [ -f "$f" ] && files="$files:$f"; done
  else
    for f in compose.yaml compose.yml docker-compose.yml docker-compose.yaml; do
      [ -f "$f" ] && { files=":$f"; break; }
    done
    for f in compose.override.yaml compose.override.yml docker-compose.override.yml docker-compose.override.yaml; do
      [ -f "$f" ] && { files="$files:$f"; break; }
    done
  fi
  [ -n "$extra" ] && [ -f "$extra" ] && files="$files:$extra"
  COMPOSE_FILE="${files#:}" "$@"
}

# The main stack's compose project name. docker compose config is a heavy process: its answer is kept in
# stack-name-SLUG with the COMPOSE_PROJECT_NAME and COMPOSE_FILE it was given, until one of those, the main
# checkout's folder, a compose file or its .env changes (#1038).
project_stack_name() {
  local cache key line name="" file entry
  cache=$(project_state "stack-name-$(state_slug "$PROJECT_ROOT")")
  key="${COMPOSE_PROJECT_NAME:-}|${COMPOSE_FILE:-}"
  if [ -f "$cache" ] && IFS= read -r line < "$cache" && [ "${line%$'\t'*}" = "$key" ]; then
    name="${line##*$'\t'}"
    for file in "$PROJECT_ROOT" "$PROJECT_ROOT"/compose*.y*ml "$PROJECT_ROOT"/docker-compose*.y*ml "$PROJECT_ROOT"/.env; do
      [ -e "$file" ] && [ ! "$cache" -nt "$file" ] && name=""
    done
    while IFS= read -r -d : entry; do
      case "$entry" in '') continue ;; /*) file="$entry" ;; *) file="$PROJECT_ROOT/$entry" ;; esac
      [ -e "$file" ] && [ ! "$cache" -nt "$file" ] && name=""
    done <<< "${COMPOSE_FILE:-}:"
  fi
  if [ -z "$name" ]; then
    name=$( (cd "$PROJECT_ROOT" && docker compose config --format json 2>/dev/null) | jq -r '.name // empty')
    [ -z "$name" ] || printf '%s\t%s\n' "$key" "$name" > "$cache"
  fi
  [ -z "$name" ] || printf '%s\n' "$name"
}

# The override moving the main stack's ports.
project_docker_ports_file() { printf '%s/%s.yml' "$(docker_port_dir)" "$(project_stack_name)"; }

# Each host port the main stack publishes that something else holds (another
# project's stack above all) moves to a port OMAC keeps for it, so stacks run
# side by side and none is stopped; a port published on every address goes to
# 127.0.0.1 only (docs/ENVIRONMENTS.md § 8.2: a "3306:3306" of the project is
# not open to the Internet on a VPS). Written as an override of the stack's
# ports, used whenever OMAC runs it; no override when nothing changes.
project_docker_ports() {
  local json stack file service target published host_ip protocol port current="" entries="" moved="" out=""
  json=$(cd "$PROJECT_ROOT" && docker compose config --format json 2>/dev/null) || return 1
  stack=$(jq -r '.name' <<< "$json")
  file="$(docker_port_dir)/$stack.yml"
  mkdir -p "${file%/*}"
  DOCKER_PUBLISHED=$(docker_published)
  while IFS='|' read -r service target published host_ip protocol; do
    if [ "$service" != "$current" ]; then
      [ -n "$moved" ] && out+="  $current:"$'\n'"    ports: !override"$'\n'"$entries"
      current="$service"; entries=""; moved=""
    fi
    [ -z "$service" ] && break
    port="$published"
    case "$published" in
      ""|*-*) ;;
      *) if [ -n "$(docker_port_kept "$stack" "$service" "$target")" ] || docker_port_taken "$published" "$stack" "$service" "$target"; then
           port=$(docker_port_claim "$stack" "$service" "$target") || port="$published"
           [ "$port" != "$published" ] && moved=1
         fi ;;
    esac
    [ -n "$host_ip" ] || { host_ip=127.0.0.1; moved=1; }
    entries+="      - target: $target"$'\n'"        protocol: $protocol"$'\n'
    [ -n "$port" ] && entries+="        published: \"$port\""$'\n'
    entries+="        host_ip: $host_ip"$'\n'
  done < <(jq -r '.services | to_entries[] | .key as $s | (.value.ports // [])[]
             | [$s, .target, (.published // ""), (.host_ip // ""), (.protocol // "tcp")] | map(tostring) | join("|")' <<< "$json"; echo '||||')
  if [ -n "$out" ]; then
    printf '# Written by omac: the ports of %s, on 127.0.0.1 and moved where another stack holds them.\nservices:\n%s' "$stack" "$out" > "$file"
  else
    rm -f "$file"
  fi
}

# This project's stack up from the main checkout, its ports moved where they
# would collide. "$@" runs instead of docker compose directly (nohup).
project_docker_up() {
  project_docker_ports
  (cd "$PROJECT_ROOT" && compose_files_env "$(project_docker_ports_file)" "$@" docker compose up -d)
}

# Local env only: this project's stack up in the background (stack_up, packages/code/lib/stack.sh: Docker
# opened when it is not running), from the main checkout — never from a worktree, which shares it
# and adds only its own services (envstack_worktree, packages/code/lib/envstack.sh). A remote env needs no Docker,
# so none is touched.
project_docker() {
  [ "$1" = local ] && [ "$PROJECT_DOCKER" = 1 ] || return 0
  command -v docker >/dev/null 2>&1 || { notify "OMAC" "Docker is not installed"; return 0; }
  ( stack_background_up false stack_up ) </dev/null >/dev/null 2>&1 &
}

# The docker window of a new session on a main checkout with a stack (tmux_session_new, OMAC_HOOKS_SESSION_NEW): lazydocker.
tmux_docker_window() {
  [ "$PROJECT_DOCKER" = 1 ] && [ -z "$PROJECT_WORKTREE" ] || return 0
  tmx new-window -d -t "=$1:" -n docker -c "$PROJECT_PATH"
  command -v lazydocker >/dev/null 2>&1 && tmux_run "$1:docker.0" lazydocker
  return 0
}
OMAC_HOOKS_SESSION_NEW="${OMAC_HOOKS_SESSION_NEW:-} tmux_docker_window"

# ── Browser ─────────────────────────────────────────────────────────────────

# The dev server's port wherever it landed (3000, or 3001 when 3000 was
# taken): the lowest TCP port listened on by a process started from the
# checkout's dev pane ($1, its shell's pid). Without it, by any process
# running from inside the checkout, which an agent or its MCP servers can be.
project_port() {
  local root="${1:-}" pid port cwd tree=""
  [ -n "$root" ] && tree=$(ps -Ao pid=,ppid= | awk -v root="$root" '
    { parent[$1] = $2 }
    END { for (p in parent) { c = p; while (c != "" && c > 1) { if (c == root) { print p; break } c = parent[c] } } }')
  lsof -nP -iTCP -sTCP:LISTEN -Fpn 2>/dev/null | awk '
    /^p/ { pid = substr($0, 2) }
    /^n/ { n = split($0, a, ":"); if (a[n] < 49152) print pid, a[n] }
  ' | sort -u -k2,2n -k1,1n | while read -r pid port; do
    if [ -n "$root" ]; then
      grep -qx "$pid" <<< "$tree" && { printf '%s' "$port"; return 0; }
      continue
    fi
    cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | awk '/^n/ { print substr($0, 2); exit }')
    case "$cwd/" in "$PROJECT_PATH"/*) printf '%s' "$port"; return 0 ;; esac
  done
}

# The shell of the checkout's dev pane, in its tmux session's dev window.
project_dev_shell() {
  local s
  s=$(tmux_find "$PROJECT_PATH") || return 1
  tmx display-message -p -t "=$s:dev.0" '#{pane_pid}' 2>/dev/null
}

url_answers() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$1" 2>/dev/null)" != 000 ]; }

# The main stack's WordPress admin, when it has one.
project_admin_url() {
  local url
  [ "$PROJECT_DOCKER" = 1 ] && command -v docker >/dev/null 2>&1 || return 0
  url=$(docker_service_url "$(project_stack_name)" wordpress) || return 0
  printf '%s/wp-admin' "$url"
}

# Detached from opening the checkout: wait for the dev server, then show it — the existing tab
# when there is one, a new tab in the work profile otherwise. Generous wait: a
# fresh worktree installs its dependencies first. The dev pane is looked for
# while it is being laid out; after 20 s without it, any process of the
# checkout will do. The WordPress admin opens too, once it answers. Started
# from the cockpit or in the background (OMAC_STAY): no browser at all.
project_browse() {
  local port="" i url browser admin shell=""
  omac_stay && return 0
  for ((i = 0; i < 240; i++)); do
    [ -z "$shell" ] && [ $((i % 4)) -eq 0 ] && shell=$(project_dev_shell)
    if [ -n "$shell" ] || [ "$i" -ge 40 ]; then
      port=$(project_port "$shell"); [ -n "$port" ] && break
    fi
    sleep 0.5
  done
  [ -z "$port" ] && { notify "OMAC" "No dev server detected for $PROJECT_TITLE"; return 0; }
  url="http://localhost:$port$PROJECT_URL_PATH"
  browser="$(browser_app)"
  browser_focus_tab "http://localhost:$port" && return 0

  admin="$(project_admin_url)"
  if [ -n "$admin" ]; then
    for ((i = 0; i < 30; i++)); do url_answers "$admin" && break; sleep 2; done
    url_answers "$admin" || admin=""
  fi
  if on_linux; then
    linux_open_url "$url" ${admin:+"$admin"}
  elif is_chromium "$browser" && [ -n "${OMAC_BROWSER_PROFILE:-}" ]; then
    open -na "$browser" --args --profile-directory="$OMAC_BROWSER_PROFILE" "$url" ${admin:+"$admin"}
  else
    open -a "$browser" "$url" ${admin:+"$admin"}
  fi
}
