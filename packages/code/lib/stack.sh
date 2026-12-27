# shellcheck shell=bash
# omac — the main checkout's compose stack brought up in order (Docker, the stack, its database),
# and the Starts held until it is up (#676). Sourced by bin/omac.

# A task's agent does not start before its environment is up: the worktree exists at once, and
# stack_gate (issue_start_agent) brings, within 180 seconds each, the stack of the main
# checkout and the worktree's own services (.omac.yml) up (a Docker project on the local env), then its front. When that fails, the
# agent stays held in stack-held (kept in omac.db by state_put) with the reason, the cockpit
# shows it, and stack_tick (omac watch's maintenance pass) tries once more by itself, then starts
# the agent as soon as the environment answers. A second failure puts the task in Needs you, with
# three choices (stack_decide): try again, start the agent anyway (told the cause and the log),
# or cancel (the worktree goes). `omac check --fix` brings up the same steps (stack_up,
# envstack_up).

stack_wait_seconds() { printf '%s' "${STACK_WAIT_SECONDS:-180}"; }

stack_dir() { local d; d="$(project_state stack)"; mkdir -p "$d"; printf '%s' "$d"; }

stack_lock() { printf '%s/%s.lock' "$(stack_dir)" "$(state_slug "$1")"; }

stack_log() {
  local d; d="$(project_state dev-logs)"; mkdir -p "$d"
  printf '%s/stack-%s.log' "$d" "$(state_slug "$PROJECT_ROOT")"
}

# What the chat of a held agent shows (transcript kind `stack`, core/transcript.ts): a JSON line
# per step, per batch of log lines and per failure, in STACK_PROGRESS when one is kept.
stack_note() {   # step|log|fail TEXT
  [ -n "${STACK_PROGRESS:-}" ] || return 0
  jq -nc --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg type "$1" --arg text "$2" '{timestamp: $ts, type: $type, text: $text}' >> "$STACK_PROGRESS"
}

# The last lines ($2) of log $1 written after its first $3 bytes, as the chat shows them.
stack_note_tail() {
  local lines
  [ -s "$1" ] || return 0
  lines=$(tail -c +$((${3:-0} + 1)) "$1" | tail -n "${2:-8}")
  [ -n "$lines" ] && stack_note log "$lines"
  return 0
}

# STACK_DOCKER_SEEN (up or down): what a pass already learnt of Docker, asked once for all its checks (#1038).
stack_docker_up() {
  case "${STACK_DOCKER_SEEN:-}" in up) return 0 ;; down) return 1 ;; esac
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

stack_db_id() {
  docker ps -q --filter "label=com.docker.compose.project=$(project_stack_name)" --filter label=com.docker.compose.service=db 2>/dev/null | head -1
}

# Whether the database server in container $1 answers: ping through its own client, which
# MariaDB and MySQL images both have; an image without one is taken as answering.
stack_db_answers() {
  docker exec "$1" sh -c 'cli=$(command -v mariadb-admin || command -v mysqladmin) || exit 0
    "$cli" ping -uroot -p"${MARIADB_ROOT_PASSWORD:-$MYSQL_ROOT_PASSWORD}" --silent' >/dev/null 2>&1
}

STACK_NO_DOCKER_IN_CONTAINER="OMAC in Docker has no Docker daemon: a project with a Docker stack does not start here (#881), use OMAC on a machine with Docker"

# Whether the stack of the main checkout is up and its database answers, nothing started. When
# it is not, the reason on stdout and status 1.
stack_ready() {
  local running db health
  if in_container; then echo "$STACK_NO_DOCKER_IN_CONTAINER"; return 1; fi
  if ! command -v docker >/dev/null 2>&1; then echo "Docker is not installed: install Docker Desktop"; return 1; fi
  if ! docker info >/dev/null 2>&1; then echo "Docker is not running: open Docker Desktop"; return 1; fi
  running=$(cd "$PROJECT_ROOT" && docker compose ps --status running -q 2>/dev/null | grep -c .)
  if [ "${running:-0}" -eq 0 ]; then echo "the stack of $(short_path "$PROJECT_ROOT") is down"; return 1; fi
  db=$(stack_db_id)
  [ -n "$db" ] || return 0
  health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$db" 2>/dev/null)
  case "$health" in none|healthy) ;; *) echo "the database of $(short_path "$PROJECT_ROOT") is $health"; return 1 ;; esac
  stack_db_answers "$db" || { echo "the database of $(short_path "$PROJECT_ROOT") does not answer yet"; return 1; }
  return 0
}

# stack_wait_ready DEADLINE [LOG]: polls stack_ready until the SECONDS deadline.
stack_wait_ready() {
  local deadline="$1" log="${2:-}" reason beat=$SECONDS
  while :; do
    reason=$(stack_ready) && return 0
    [ "$SECONDS" -lt "$deadline" ] || break
    if [ $((SECONDS - beat)) -ge 10 ]; then beat=$SECONDS; stack_note step "Waiting: $reason"; fi
    sleep 2
  done
  STACK_WHY="$reason${log:+: see $(short_path "$log")}"
  return 1
}

stack_up_locked() {
  local log="$1" deadline="$2" beat=$SECONDS from=0
  [ -f "$log" ] && from=$(wc -c < "$log")
  if ! stack_docker_up; then
    in_container && { STACK_WHY="$STACK_NO_DOCKER_IN_CONTAINER"; return 1; }
    command -v docker >/dev/null 2>&1 || { STACK_WHY="Docker is not installed: install Docker Desktop"; return 1; }
    if on_linux; then STACK_WHY="Docker is not running: start the docker service"; return 1; fi
    stack_note step "Docker is not running: opening Docker Desktop"
    open -a Docker >> "$log" 2>&1 || { STACK_WHY="Docker is not running and did not open: open Docker Desktop"; return 1; }
    until stack_docker_up; do
      [ "$SECONDS" -lt "$deadline" ] || { STACK_WHY="Docker is not running: it did not start in time, open Docker Desktop"; return 1; }
      if [ $((SECONDS - beat)) -ge 10 ]; then beat=$SECONDS; stack_note step "Waiting for Docker to start"; fi
      sleep 2
    done
    stack_note step "Docker answers"
  fi
  stack_ready >/dev/null && { stack_note step "The stack of $(short_path "$PROJECT_ROOT") is up"; return 0; }
  stack_note step "Starting the stack of $(short_path "$PROJECT_ROOT"): docker compose up -d"
  project_docker_up >> "$log" 2>&1 \
    || { STACK_WHY="docker compose up failed for $(short_path "$PROJECT_ROOT"): see $(short_path "$log")"; stack_note_tail "$log" 12 "$from"; return 1; }
  stack_note_tail "$log" 8 "$from"
  stack_wait_ready "$deadline" "$log" || return 1
  stack_note step "The stack of $(short_path "$PROJECT_ROOT") is up, its database answers"
}

# The stack of the project loaded (project_load) up, in order, within 180 seconds:
# Docker running (opened on macOS), the stack of the main checkout, its database answering. One
# bring-up at a time per project: a second caller waits for the first one's result. On failure,
# status 1 and the reason in STACK_WHY.
stack_up() {
  local lock log deadline rc=0
  STACK_WHY=""
  lock=$(stack_lock "$PROJECT_ROOT")
  log=$(stack_log)
  deadline=$((SECONDS + $(stack_wait_seconds)))
  if lock_take "$lock" 0 600; then
    stack_up_locked "$log" "$deadline" || rc=$?
    lock_drop "$lock"
  else
    stack_wait_ready "$deadline" "$log" || rc=$?
  fi
  [ "$rc" != 0 ] || idle_forget "$PROJECT_ROOT"
  return "$rc"
}


stack_environment_ready() { stack_ready >/dev/null && envstack_ready; }

# Everything the loaded worktree needs from Docker, in order: Docker, the stack, its database,
# then the worktree's own services.
stack_environment_up() { stack_up && envstack_up && stack_down_clear "$PROJECT_PATH"; }

# The environment brought up in the background behind a started agent (#1320): CHECK, else UP. When it fails, the cause stays
# in the worktree's .down file, a warning on its card (stack_down_list) and a notification, never a hold: the agent works on.
stack_background_up() {
  local check="$1" up="$2" file
  if "$check" || "$up"; then stack_down_clear "$PROJECT_PATH"; return 0; fi
  file=$(stack_file "$PROJECT_PATH" down)
  printf '%s\n%s\n' "$PROJECT_PATH" "${STACK_WHY//$'\t'/ }" > "$file"
  notify "OMAC" "$PROJECT_TITLE: $STACK_WHY" "" blocked
  return 1
}

stack_down_clear() { rm -f "$(stack_file "$1" down)"; }

# The worktrees whose environment did not come up behind their agent, path<TAB>stack-failed:REASON, for tasks.tsv: a warning.
stack_down_list() {
  local file path reason
  for file in "$(stack_dir)"/*.down; do
    [ -s "$file" ] || continue
    { IFS= read -r path; IFS= read -r reason; } < "$file"
    [ -d "$path" ] && printf '%s\tstack-failed:%s\n' "$path" "$reason"
  done
  return 0
}

# Whether the worktree's front answers over HTTP from one of its ports, as omac check finds it.
stack_front_ready() {
  local port code
  [ -n "$(project_dev_cmd "$1")" ] || return 0
  while IFS=$'\t' read -r port _; do
    [ -n "$port" ] || continue
    code=$(check_http "http://localhost:$port/" "" 15)
    case "$code" in 000|400|426) ;; *) return 0 ;; esac
  done < <(check_front_ports)
  return 1
}

# The worktree's front started in the dev window of its session (opened without its agent, which
# tmux_show starts in it) and answering within 180 seconds. On failure, status 1, the
# reason in STACK_WHY and the end of its output in the progress.
stack_front_up() {
  local env="$1" dev session port deadline beat now
  worktree_front_claim
  dev=$(project_dev_cmd "$env")
  [ -n "$dev" ] || return 0
  port=$(worktree_front_port)
  if session=$(tmux_find "$PROJECT_PATH"); then tmux_dev_revive "$session" "$dev"
  else session=$(tmux_session_new "$dev") || { STACK_WHY="could not open the session of $PROJECT_TITLE in tmux"; return 1; }
  fi
  stack_note step "Starting the front${port:+ on port $port}: $dev"
  beat=$SECONDS
  deadline=$((beat + $(stack_wait_seconds)))
  until stack_front_ready "$env"; do
    now=$SECONDS
    if [ "$now" -ge "$deadline" ]; then
      STACK_WHY="the front did not answer within $(stack_wait_seconds) s${port:+ on port $port}: see the dev window of its session"
      stack_note log "$(front_logs "$PROJECT_PATH" 12)"
      return 1
    fi
    if [ $((now - beat)) -ge 10 ]; then beat=$now; stack_note step "Waiting for the front to answer"; fi
    sleep 2
  done
  stack_note step "The front answers"
}

stack_docker_wanted() { [ "$1" = local ] && [ "$PROJECT_DOCKER" = 1 ]; }

# What the agent of a task on env $1 waits for: the Docker environment on a local Docker project,
# then the worktree's front, whatever its env.
stack_task_ready() { { ! stack_docker_wanted "$1" || stack_environment_ready; } && stack_front_ready "$1"; }
stack_task_up() { { ! stack_docker_wanted "$1" || stack_environment_up; } && stack_front_up "$1"; }

# ── Held agents ─────────────────────────────────────────────────────────────

# One line per held agent in stack-held: path root number title branch env agent mode chrome auto
# change handoff state reason since tries (a `-` for an empty field). State: starting (a bring-up
# runs for it), resuming (its agent is being started, the line stays
# until it is typed), held (the last one failed, another comes by itself) or failed (two bring-ups failed, or its
# agent did not start: it waits on you). Its findings (limits), change and progress (what its chat shows) are files in stack/.
stack_held_rows() { state_rows stack-held; }
stack_held_row() { stack_held_rows | awk -F'\t' -v p="$1" '$1 == p { print; exit }'; }
stack_held_field() { stack_held_row "$1" | awk -F'\t' -v n="$2" '{ print $n }'; }

stack_held_edit() {
  local lock rows rc=0
  lock="$(state_file stack-held.lock)"
  lock_take "$lock" 10 || { echo "Held agents are busy, try again" >&2; return 1; }
  if rows=$("$@" < <(stack_held_rows)); then
    printf '%s\n' "$rows" | grep -v '^$' | state_put stack-held
  else rc=$?; fi
  lock_drop "$lock"
  return "$rc"
}
stack_held_put_row() { awk -F'\t' -v p="$1" '$1 != p'; printf '%s\n' "$2"; }
stack_held_drop_row() { awk -F'\t' -v p="$1" '$1 != p'; }
stack_held_state_row() { awk -F'\t' -v OFS='\t' -v p="$1" -v s="$2" -v r="$3" -v t="$4" -v n="$5" '$1 == p { $13 = s; $14 = r; $15 = t; $16 = n } { print }'; }

stack_file() { printf '%s/%s.%s' "$(stack_dir)" "$(state_slug "$1")" "$2"; }

# stack_hold PATH NUMBER TITLE BRANCH ENV AGENT MODE LIMITS CHROME AUTO STATE REASON TRIES: the
# fields of issue_start_agent kept to replay it, with the state, the reason the cockpit shows and
# the number of failed bring-ups.
stack_hold() {
  local path="$1" number="$2" title="$3" branch="$4" env="$5" agent="$6" mode="$7" limits="$8" chrome="$9" auto="${10}" state="${11}" reason="${12//$'\t'/ }" tries="${13}" change="${OMAC_START_CHANGE:-}" root
  root=$(project_root_of "$path")
  if [ -n "$limits" ]; then printf '%s\n' "$limits" > "$(stack_file "$path" limits)"; else rm -f "$(stack_file "$path" limits)"; fi
  if [ -n "$change" ] && [ -f "$change" ]; then cp "$change" "$(stack_file "$path" change)"; change=$(stack_file "$path" change); else rm -f "$(stack_file "$path" change)"; change=""; fi
  stack_held_edit stack_held_put_row "$path" "$(printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s' "$path" "$root" "$number" "${title//$'\t'/ }" "$branch" \
    "${env:--}" "${agent:--}" "${mode:--}" "${chrome:--}" "${auto:--}" "${change:--}" "${OMAC_START_HANDOFF:--}" "$state" "$reason" "$(date +%s)" "$tries")"
}

stack_unhold() {
  [ -n "$(stack_held_row "$1")" ] || return 0
  stack_held_edit stack_held_drop_row "$1"
  rm -f "$(stack_file "$1" limits)" "$(stack_file "$1" change)" "$(stack_file "$1" progress)"
  return 0
}

# The progress file of the held agent of PATH, when it has one: what its chat shows. For a task a worker runs, the one it
# relayed while its Start is held there (packages/workers/core/relay.ts remoteStackProgress, #1208).
stack_progress_of() {
  local row worker file
  [ -n "$(stack_held_row "$1")" ] && [ -s "$(stack_file "$1" progress)" ] && { printf '%s' "$(stack_file "$1" progress)"; return 0; }
  row=$(state_remote_row "$1") || return 1
  IFS=$'\t' read -r _ _ _ _ worker _ <<< "$row"
  case "$(printf '%s' "$row" | cut -f18)" in stack:*|stack-failed:*) ;; *) return 1 ;; esac
  file="$(dirname "$(state_file x)")/remote/$worker/stack/$(basename "$(proof_dir_path "$1")").progress"
  [ -s "$file" ] && printf '%s' "$file"
}

# A held agent's progress in place of its transcript (transcript_find, OMAC_HOOKS_TRANSCRIPT): `stack<TAB>file`.
stack_transcript() {
  local progress
  progress=$(stack_progress_of "$1") || return 1
  printf 'stack\t%s\n' "$progress"
}
OMAC_HOOKS_TRANSCRIPT="${OMAC_HOOKS_TRANSCRIPT:-} stack_transcript"

# The held agents, path<TAB>stack:reason (stack-failed: when waiting on you), for tasks.tsv.
stack_held_list() {
  stack_held_rows | awk -F'\t' '{ print $1 "\t" ($13 == "failed" ? "stack-failed:" : "stack:") $14 }'
  return 0
}

stack_pressure_threshold() { printf '%s' "${STACK_PRESSURE:-2}"; }

stack_memory_pressure() { sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null; }

# Linux: the first cgroup from the one of omac watch up to the root that has a memory.max.
stack_cgroup_dir() {
  local root="${OMAC_CGROUP_ROOT:-/sys/fs/cgroup}" relative dir
  relative=$(awk -F: '$1 == "0" { print $3 }' "${OMAC_SELF_CGROUP:-/proc/self/cgroup}" 2>/dev/null)
  dir="$root$relative"
  while [ "$dir" != "$root" ] && [ -n "$dir" ]; do
    [ -r "$dir/memory.max" ] && [ "$(cat "$dir/memory.max")" != max ] && { printf '%s' "$dir"; return 0; }
    dir=${dir%/*}
  done
  [ -r "$root/memory.max" ] && [ "$(cat "$root/memory.max")" != max ] && printf '%s' "$root"
  return 0
}

stack_psi_threshold() { printf '%s' "${STACK_PSI:-10}"; }
stack_margin_threshold_mb() { printf '%s' "${STACK_MARGIN_MB:-1024}"; }

# The memory.pressure of the cgroup (else the host's): the share of the last 10 s some task waited for memory.
stack_psi_avg10() {
  local dir="$1" file="${OMAC_PSI_FILE:-/proc/pressure/memory}"
  [ -z "$dir" ] || [ ! -r "$dir/memory.pressure" ] || file="$dir/memory.pressure"
  awk '$1 == "some" { for (i = 2; i <= NF; i++) if ($i ~ /^avg10=/) { sub("avg10=", "", $i); print $i } }' "$file" 2>/dev/null
}

stack_cgroup_margin_mb() {
  local limit used
  limit=$(cat "$1/memory.max" 2>/dev/null); used=$(cat "$1/memory.current" 2>/dev/null)
  case "$limit$used" in ''|*[!0-9]*) return 0 ;; esac
  echo $(( (limit - used) / 1048576 ))
}

stack_meminfo_file() { printf '%s' "${OMAC_MEMINFO_FILE:-/proc/meminfo}"; }

# The memory of the machine in MB, available<TAB>total: MemAvailable and MemTotal under Linux, the free, inactive and
# speculative pages of vm_stat and hw.memsize under macOS. A field that cannot be read is empty.
stack_machine_memory_mb() {
  if on_linux; then
    awk '/^MemAvailable:/ { available = int($2 / 1024) } /^MemTotal:/ { total = int($2 / 1024) } END { printf "%s\t%s", available, total }' "$(stack_meminfo_file)" 2>/dev/null
    return 0
  fi
  printf '%s\t%s' \
    "$(vm_stat 2>/dev/null | awk '/page size of/ { size = $8 } /^Pages (free|inactive|speculative):/ { sub(/\./, "", $NF); pages += $NF } END { if (size) printf "%d", pages * size / 1048576 }')" \
    "$(sysctl -n hw.memsize 2>/dev/null | awk '$1 ~ /^[0-9]+$/ { printf "%d", $1 / 1048576 }')"
}

# Linux: sets MACHINE_FULL_WHY and succeeds when PSI, the cgroup's margin or MemAvailable says memory is short (#883, #1202).
stack_linux_memory_short() {
  local dir psi margin available
  dir=$(stack_cgroup_dir)
  psi=$(stack_psi_avg10 "$dir")
  if [ -n "$psi" ] && awk -v v="$psi" -v t="$(stack_psi_threshold)" 'BEGIN { exit !(v >= t) }'; then
    MACHINE_FULL_WHY="memory pressure is $psi% (threshold $(stack_psi_threshold)%)"
    return 0
  fi
  if [ -n "$dir" ]; then
    margin=$(stack_cgroup_margin_mb "$dir")
    if [ -n "$margin" ] && [ "$margin" -lt "$(stack_margin_threshold_mb)" ]; then
      MACHINE_FULL_WHY="only $margin MB left under the memory limit of the cgroup (margin $(stack_margin_threshold_mb) MB)"
      return 0
    fi
  fi
  available=$(awk '/^MemAvailable:/ { printf "%d", $2 / 1024 }' "$(stack_meminfo_file)" 2>/dev/null)
  if [ -n "$available" ] && [ "$available" -lt "$(stack_margin_threshold_mb)" ] 2>/dev/null; then
    MACHINE_FULL_WHY="only $available MB of memory available (margin $(stack_margin_threshold_mb) MB)"
    return 0
  fi
  return 1
}

# Whether the machine is full (#1202), the same rule for a stack here and for the Core deciding where a task goes: under
# Linux stack_linux_memory_short, under macOS a memory pressure at 2 or more. When it is, it succeeds
# and MACHINE_FULL_WHY says why.
stack_machine_full() {
  local level
  MACHINE_FULL_WHY=""
  if on_linux; then
    stack_linux_memory_short
    return
  fi
  level=$(stack_memory_pressure)
  if [ "$level" -ge "$(stack_pressure_threshold)" ] 2>/dev/null; then
    MACHINE_FULL_WHY="macOS is under memory pressure (level $level)"
    return 0
  fi
  return 1
}

stack_worktree_running_others() { stack_worktree_containers | awk -F'\t' -v p="$1" '$1 == "running" && $3 != p { print $2 }' | sort -u | wc -l | tr -d ' '; }

# Whether the environment of PATH may come up now: the machine is not full (stack_machine_full) and fewer than OMAC_MAX_STACKS (empty: no limit) other worktree
# stacks running. When it may not, STACK_WAIT_REASON (memory|max) and STACK_WHY say why.
stack_room() {
  local running
  if stack_machine_full; then
    STACK_WAIT_REASON=memory
    STACK_WHY="$MACHINE_FULL_WHY: it starts once memory frees up"
    return 1
  fi
  if [ "${OMAC_MAX_STACKS:-0}" -gt 0 ] 2>/dev/null; then
    running=$(stack_worktree_running_others "$1")
    if [ "$running" -ge "$OMAC_MAX_STACKS" ]; then
      STACK_WAIT_REASON=max
      STACK_WHY="$running worktree stacks already run (OMAC_MAX_STACKS=$OMAC_MAX_STACKS): it starts once one stops"
      return 1
    fi
  fi
  return 0
}

# stack_gate: the arguments of issue_start_agent (the worktree's project loaded). The agent always starts at once (#1320):
# project_launch brings the environment up in the background and `omac check --wait` is the only wait, the agent's own. Without
# room for it, nothing comes up (off), as a Start that does not wait, and the card starts the front later.
stack_gate() {
  local path="$1" number="$2" env="$5"
  [ "${OMAC_STACK_SKIP:-}" != 1 ] || return 0
  [ "$(project_stack_wait_get)" = bg ] || return 0
  if stack_docker_wanted "$env" && ! stack_task_ready "$env" && ! stack_room "$path"; then
    project_stack_wait_set off
    echo "Not brought up for #$number (no room: $STACK_WAIT_REASON): the card starts the front later"
  fi
  return 0
}

# The held agent of PATH started: its fields back into issue_start_agent, which checks the
# environment again (OMAC_STACK_SKIP=1: it does not, the cause is in its prompt instead). Its
# line stays in stack-held (resuming) until the agent is typed, so its session is never without
# one; an agent that does not start puts it back as failed, with the cause.
stack_resume() {
  local path="$1" row number title branch env agent mode chrome auto change handoff limits tries errors rc cause now_state
  row=$(stack_held_row "$path")
  [ -n "$row" ] || return 1
  IFS=$'\t' read -r _ _ number title branch env agent mode chrome auto change handoff _ _ _ tries <<< "$row"
  limits=$(cat "$(stack_file "$path" limits)" 2>/dev/null)
  stack_held_edit stack_held_state_row "$path" resuming "the agent starts" "$(date +%s)" "${tries:-1}" || return 1
  [ "$env" = - ] && env=""; [ "$agent" = - ] && agent=""; [ "$mode" = - ] && mode=""
  case "$chrome" in on|off) ;; *) chrome="" ;; esac
  case "$auto" in on|off) ;; *) auto="" ;; esac
  [ "$change" = - ] && change=""; [ "$handoff" = - ] && handoff=""
  errors=$(mktemp)
  rc=0
  OMAC_START_CHANGE="$change" OMAC_START_HANDOFF="$handoff" issue_start_agent "$path" "$number" "$title" "$branch" "$env" "$agent" "$mode" "$limits" "$chrome" "$auto" 2> "$errors" || rc=$?
  cat "$errors" >&2
  if [ "$rc" != 0 ]; then
    cause=$(grep -v '^[[:space:]]*$' "$errors" | tail -n 1)
    rm -f "$errors"
    cause="the agent did not start: ${cause:-issue_start_agent failed}"
    stack_held_edit stack_held_state_row "$path" failed "${cause//$'\t'/ }" "$(date +%s)" "${tries:-1}"
    user_card "omac-need@stack|$path" "${PROJECT_ROOT:-}" "$(omac_text card.stack.why "project=$PROJECT_LABEL" "number=$number")" \
      "$(omac_text card.stack.action)" "$PROJECT_LABEL #$number" "$cause"
    return "$rc"
  fi
  rm -f "$errors"
  now_state=$(stack_held_field "$path" 13)
  [ "$now_state" = resuming ] && stack_unhold "$path"
  return 0
}

# The held agent of PATH is waiting on you: said once, with the cause and the three choices.
stack_failed_notice() {
  local path="$1" number reason
  number=$(stack_held_field "$path" 3); reason=$(stack_held_field "$path" 14)
  user_card "omac-need@stack|$path" "${PROJECT_ROOT:-}" "$(omac_text card.stack.why "project=$PROJECT_LABEL" "number=$number")" \
    "$(omac_text card.stack.action)" "$PROJECT_LABEL #$number" "$reason"
}

# The environment of the held agent of PATH brought up in the background; once up, its agent
# starts. A failure is the new reason: held for another try, or failed (waiting on you) from the
# second one.
stack_kick() {
  local path="$1" tries env
  tries=$(stack_held_field "$path" 16); env=$(stack_held_field "$path" 6)
  rm -f "$(stack_file "$path" bringup.pid)"
  stack_held_edit stack_held_state_row "$path" starting "the environment is coming up" "$(date +%s)" "${tries:-1}" || return 0
  (
    stack_bringup_record "$path"
    project_load "$path" >/dev/null 2>&1
    STACK_PROGRESS=$(stack_file "$path" progress)
    stack_note step "Trying again to bring the environment up"
    if stack_task_up "$env" >/dev/null 2>&1; then
      stack_note step "The environment is up: the agent starts"
      OMAC_BOARD=1 OMAC_STAY=1 OMAC_STACK_SKIP=1 stack_resume "$path"
    else
      stack_note fail "$STACK_WHY"
      tries=$(( ${tries:-1} + 1 ))
      if [ "$tries" -ge 2 ]; then
        stack_held_edit stack_held_state_row "$path" failed "${STACK_WHY//$'\t'/ }" "$(date +%s)" "$tries"
        stack_failed_notice "$path"
      else
        stack_held_edit stack_held_state_row "$path" held "${STACK_WHY//$'\t'/ }" "$(date +%s)" "$tries"
      fi
    fi
  ) </dev/null >/dev/null 2>&1 &
}

# The pid of the shell that runs the bring-up (bash 3.2 has no BASHPID).
stack_bringup_record() { sh -c 'echo $PPID' > "$(stack_file "$1" bringup.pid)"; }

# A bring-up with no pid file (from before it was recorded) counts as alive, the age rule decides.
stack_bringup_alive() {
  local pidfile; pidfile=$(stack_file "$1" bringup.pid)
  [ -f "$pidfile" ] || return 0
  pid_is "$pidfile" '*'
}

# omac watch's pass: each held agent starts once its environment answers; one that does not gets
# one more bring-up by itself, one whose bring-up never ended (omac stopped meanwhile) too.
# A failed one waits for your choice, and still starts if the environment comes back meanwhile.
stack_tick() {
  local path env state reason since now
  now=$(date +%s)
  while IFS=$'\t' read -r path _ _ _ _ env _ _ _ _ _ _ state reason since _; do
    [ -n "$path" ] || continue
    if [ ! -d "$path" ] || stack_agent_running "$path"; then stack_unhold "$path"; continue; fi
    [ "$state" = failed ] && [ "${reason#the agent did not start}" != "$reason" ] && continue
    [ "$state" = resuming ] && [ $((now - since)) -lt 300 ] && continue
    [ "$state" = starting ] && stack_bringup_alive "$path" && [ $((now - since)) -lt $(( $(stack_wait_seconds) * 3 + 600 )) ] && continue
    if (project_load "$path" >/dev/null 2>&1; stack_task_ready "$env"); then
      ( OMAC_BOARD=1 OMAC_STACK_SKIP='' stack_resume "$path" ) </dev/null >/dev/null 2>&1 &
    elif [ "$state" != failed ]; then
      (project_load "$path" >/dev/null 2>&1; ! stack_docker_wanted "$env" || stack_room "$path") || continue
      stack_kick "$path"
    fi
  done < <(stack_held_rows)
  return 0
}

# ── A worktree's own services out of work (#758) ────────────────────────────

# A worktree's own services (packages/code/lib/envstack.sh) are stopped (compose stop: pause would keep their memory) once its task
# is neither working nor waiting on you for 1800 seconds, counted from
# the later of its agent's last status and its stack's last start (the mtime of its log).
# Whatever hands work back to the agent or needs the site wakes it first (stack_wake).
stack_idle_seconds() { printf '%s' "${STACK_IDLE_SECONDS:-1800}"; }

# omac's worktree service containers, state<TAB>compose project<TAB>worktree<TAB>compose files:
# the ones whose compose override is in env/ (envstack_dir), not the main checkout's nor another tool's.
stack_worktree_containers() {
  stack_docker_up || return 0
  docker ps -a --filter label=com.docker.compose.project.config_files \
    --format '{{.State}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Label "com.docker.compose.project.config_files"}}' 2>/dev/null \
    | awk -F'\t' -v dir="$(project_state env)/" 'index($4, dir)'
}

stack_worktree_stopped() {
  stack_worktree_containers | awk -F'\t' -v p="$1" '$3 == p && $1 != "running" { found = 1 } END { exit !found }'
}

# The `since` of the task at PATH when it is at rest (neither working nor on you, nothing held but its sleep, #924).
stack_task_rest_since() {
  awk -F'\t' -v p="$1" '
    NR == 1 { for (i = 1; i <= NF; i++) col[$i] = i; next }
    $col["path"] == p {
      held = $col["held"]
      if ($col["stage"] != "working" && $col["stage"] != "toi" && (held == "-" || held == "" || held ~ /^asleep:/)) print ($col["since"] ~ /^[0-9]+$/ ? $col["since"] : 0)
      exit
    }' <(state_rows tasks) 2>/dev/null
}

stack_idle_tick() {
  local idle now state project path rested started
  idle=$(stack_idle_seconds)
  [ "$idle" -gt 0 ] 2>/dev/null || return 0
  now=$(date +%s)
  while IFS=$'\t' read -r state project path _; do
    [ "$state" = running ] && [ -d "$path" ] || continue
    rested=$(stack_task_rest_since "$path")
    [ -n "$rested" ] || continue
    started=$(file_mtime "$(project_state env)/$project.log" || echo 0)
    [ "$started" -gt "$rested" ] && rested="$started"
    if [ $((now - rested)) -ge "$idle" ]; then docker compose -p "$project" stop >/dev/null 2>&1; fi
  done < <(stack_worktree_containers | awk -F'\t' '$1 == "running" && !seen[$2]++')
  return 0
}

# The loaded worktree's own services running, started again (Docker, stack, databases, containers)
# when they do not: a second caller waits for the first one's result.
stack_wake() {
  local path="$1" lock deadline rc=0
  [ "$(project_stack_wait_get)" != off ] || return 0
  envstack_wanted || return 0
  envstack_ready && return 0
  lock=$(stack_file "$path" waking)
  if lock_take "$lock" 0 600; then
    printf '%s' "$path" > "$lock/path"
    stack_environment_up || rc=$?
    lock_drop "$lock"
  else
    deadline=$((SECONDS + $(stack_wait_seconds)))
    until envstack_ready; do
      [ "$SECONDS" -lt "$deadline" ] || return 1
      sleep 2
    done
  fi
  return "$rc"
}

# A text for the agent of a checkout whose stack stopped or sleeps (sess_agent_send, OMAC_HOOKS_SEND_BEFORE): the stack
# woken, then the text sent again, in the background. Fails when it took the text over.
stack_send_wake() {
  local path="$1" text="$2" mode="$3" stay="$4"
  [ -z "${OMAC_WAKE_DONE:-}" ] || return 0
  (project_load "$path" >/dev/null 2>&1; stack_worktree_stopped "$path" || idle_stack_asleep) || return 0
  ( OMAC_WAKE_DONE=1; project_load "$path" >/dev/null 2>&1; idle_stack_wake; stack_wake "$path"; sess_agent_send "$path" "$text" "$mode" "$stay" ) >/dev/null 2>&1 &
  [ -z "$stay" ] || echo starting
  return 1
}
OMAC_HOOKS_SEND_BEFORE="${OMAC_HOOKS_SEND_BEFORE:-} stack_send_wake"

# The worktrees whose own services are coming back, path<TAB>waking, for tasks.tsv.
stack_waking_list() {
  local lock
  for lock in "$(stack_dir)"/*.waking; do
    [ -s "$lock/path" ] && lock_holder "$lock" >/dev/null && printf '%s\twaking\n' "$(cat "$lock/path")"
  done
  return 0
}

# The note the agent started anyway is given: the cause and the end of the progress.
stack_note_for_agent() {
  local path="$1" log=""
  [ -s "$(stack_file "$path" progress)" ] && log=$(jq -r '.text' "$(stack_file "$path" progress)" 2>/dev/null | tail -n 30)
  prompt_render stack-down "reason=$(stack_held_field "$path" 14)" "log=$log"
}

# A held Start cancelled: its worktree gone, its fresh branch too (on GitHub as long as nothing
# was pushed to it), the issue left open in the backlog.
start_cancel() {
  local path="$1" root="$2" branch="$3" base
  base=$(project_base "$root" "$branch"); base="${base#origin/}"
  project_worktree_drop "$path" 1 none >/dev/null || { echo "Could not remove $(short_path "$path")"; return 1; }
  if [ -n "$branch" ] && [ "$branch" != "$base" ]; then
    if git -C "$root" ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1 \
       && [ "$(git -C "$root" rev-list --count "origin/$base..origin/$branch" 2>/dev/null)" = 0 ]; then
      git -C "$root" push -q origin --delete "$branch" >/dev/null 2>&1
    fi
    git -C "$root" branch -D "$branch" >/dev/null 2>&1
  fi
  echo "Start cancelled: the issue stays in the backlog"
}

# stack-hold PATH show|retry|start|cancel: your choice on an agent held for its environment.
stack_decide() {
  local path="$1" choice="$2" row root branch note
  row=$(stack_held_row "$path")
  if [ -z "$row" ] && [ "$choice" = retry ] && [ -s "$(stack_file "$path" down)" ]; then
    project_load "$path"
    ( stack_background_up stack_environment_ready stack_environment_up ) </dev/null >/dev/null 2>&1 &
    echo "Trying again: the environment is coming up"
    return 0
  fi
  [ -n "$row" ] || { echo "No agent held for its environment in $(short_path "$path")"; return 1; }
  case "$choice" in
    show) printf '%s\n' "$(stack_held_field "$path" 14)"; jq -r '.text' "$(stack_file "$path" progress)" 2>/dev/null | tail -n 30 ;;
    retry)
      stack_held_edit stack_held_state_row "$path" held "$(stack_held_field "$path" 14)" "$(date +%s)" 1 || return 1
      stack_kick "$path"
      echo "Trying again: the environment is coming up" ;;
    start)
      note=$(stack_note_for_agent "$path")
      OMAC_STACK_SKIP=1 OMAC_STACK_NOTE="$note" stack_resume "$path" ;;
    cancel)
      IFS=$'\t' read -r _ root _ _ branch _ <<< "$row"
      start_cancel "$path" "$root" "$branch" || return 1
      stack_unhold "$path" ;;
    *) echo "stack-hold: show, retry, start or cancel"; return 1 ;;
  esac
}
