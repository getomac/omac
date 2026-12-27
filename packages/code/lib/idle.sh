# shellcheck shell=bash
# omac — What sleeps for being idle (#924): a task without activity for a day has
# its agent and its front stopped, its worktree, branch and PR kept; a project's main stack with no active task and no
# worktree using it for as long is stopped (docker compose stop, data kept). packages/code/core/asleep.ts decides and keeps the
# rows (domain asleep in omac.db, projected in the state file asleep); this file measures the activity and
# executes. Whatever hands work back to the agent wakes it first (idle_wake, from sess_agent_send): its conversation
# resumes (project_open), its front starts again, the project's stack comes back (stack_up). Sourced by bin/omac.

idle_task_seconds() { printf '%s' "86400"; }


idle_core() { core_node "$OMAC_HOME/packages/code/core/asleep.ts" "$(state_dir)" "$@"; }

# The epoch of the last wake of the task at $1, kept in a file: what wakes it is activity.
idle_woke_file() { stack_file "$1" woke; }

# The task at $1 is asleep, as a row of kind task (or stack) says it.
idle_asleep() {
  awk -F'\t' -v p="$1" -v k="${2:-task}" '$1 == p && $4 == k { found = 1 } END { exit !found }' <(state_rows asleep) 2>/dev/null
}

# The latest sign of life of the task at PATH, in epoch seconds (0 when there is none): the agent's last status
# ($2) and the last time you looked at it ($3, its session name), its conversation (the transcript's last write),
# its last commit or checkout, its last wake.
idle_activity() {
  local path="$1" since="${2:--}" session="${3:--}" best=0 value found file git
  case "$since" in ''|*[!0-9]*) ;; *) best=$since ;; esac
  if [ "$session" != - ]; then
    value=$(awk -F'\t' -v k="$session" '$1 == k { at = $2 } END { print at }' <(state_rows agent-seen) 2>/dev/null)
    case "$value" in ''|*[!0-9]*) ;; *) [ "$value" -gt "$best" ] && best=$value ;; esac
  fi
  found=$(transcript_find "$path" 2>/dev/null)
  file="${found#*$'\t'}"
  if [ -n "$found" ] && [ "${found%%$'\t'*}" != stack ] && [ -f "$file" ]; then
    value=$(file_mtime "$file")
    [ "${value:-0}" -gt "$best" ] && best=$value
  fi
  value=$(git -C "$path" log -1 --format=%ct 2>/dev/null)
  [ "${value:-0}" -gt "$best" ] && best=$value
  git=$(git -C "$path" rev-parse --absolute-git-dir 2>/dev/null)
  value=$(file_mtime "$git/logs/HEAD")
  [ "${value:-0}" -gt "$best" ] && best=$value
  value=$(cat "$(idle_woke_file "$path")" 2>/dev/null)
  case "$value" in ''|*[!0-9]*) ;; *) [ "$value" -gt "$best" ] && best=$value ;; esac
  printf '%s' "$best"
}

# A task whose agent runs again (started by hand, woken) is no longer asleep.
idle_forget_awake() {
  local path kind
  while IFS=$'\t' read -r path _ _ kind _; do
    [ "$kind" = task ] || continue
    if [ ! -d "$path" ] || [ -n "$(sess_agent_at "$path")" ]; then idle_core forget "$path"; fi
  done < <(state_rows asleep)
  return 0
}

# The loops' tasks not over, one worktree path per line, then the roots with such a task.
idle_looped_paths() {
  loop_rows | awk -F'\t' -v h="$LOOP_HEADER" '
    BEGIN { n = split(h, names, "\t"); for (i = 1; i <= n; i++) c[names[i]] = i }
    $c["step"] != "merged" && $c["step"] != "done" && $c["path"] != "-" { print $c["path"] }'
}

idle_looped_roots() {
  loop_rows | awk -F'\t' -v h="$LOOP_HEADER" '
    BEGIN { n = split(h, names, "\t"); for (i = 1; i <= n; i++) c[names[i]] = i }
    $c["step"] != "merged" && $c["step"] != "done" { print $c["root"] }'
}

# tasks.tsv's rows, one per line: path stage held ci agent dev main branch root since.
idle_task_rows() {
  awk -F'\t' -v OFS='\t' '
    NR == 1 { for (i = 1; i <= NF; i++) col[$i] = i; next }
    { print $col["path"], $col["stage"], $col["held"], $col["ci"], $col["agent"], $col["dev"], ($col["main"] == "1" ? 1 : 0), $col["branch"], $col["root"], $col["since"] }' <(state_rows tasks) 2>/dev/null
}

# What the status file of agent $1 said (status epoch session turn seq): the pass reads it with the rows, and the sleep
# reads it again just before it acts. Empty without an agent or a file.
idle_agent_mark() {
  [ -n "${1:-}" ] && [ "$1" != - ] || return 0
  cut -d' ' -f1-5 "$(sess_status_dir)/$1" 2>/dev/null
}

# The task at $1 asleep: marked first, so that nothing acts on it while its agent stops (like park), then its
# agent and its front. MARK is what the agent's status file said when the pass chose it, IDLE the seconds without
# activity it needed: the agent's status, session and sequence and the task's activity are checked again here, since the
# pass read them some time ago: an agent that has spoken since (a new turn, a new session, a status) is left awake (#1012, F32).
idle_task_sleep() {
  local path="$1" agent="$2" root="$3" branch="$4" activity="$5" mark="${6:-}" idle="${7:-0}" found fresh epoch session
  if [ "$agent" != - ]; then
    found=$(sess_agent_at "$path")
    case "${found#*$'\t'}" in working|blocked) journal_stale_event "$path" sleep-refused "agent ${found#*$'\t'}"; return 0 ;; esac
    if [ "$(idle_agent_mark "$agent")" != "$mark" ]; then journal_stale_event "$path" sleep-refused "agent spoke"; return 0; fi
    epoch=$(printf '%s' "$mark" | cut -d' ' -f2)
    fresh=$(idle_activity "$path" "${epoch:--}" "$agent")
    if [ "$idle" -gt 0 ] 2>/dev/null && [ $(( $(date +%s) - fresh )) -lt "$idle" ]; then journal_stale_event "$path" sleep-refused "activity"; return 0; fi
  fi
  idle_core put "$path" "$root" "$branch" task "$activity" || return 0
  [ "$agent" = - ] || prim_agent_stop "$agent" >/dev/null 2>&1
  if session=$(tmux_find "$path" 2>/dev/null); then front_stop_session "$session" >/dev/null 2>&1; fi
  return 0
}

# One pass: the tasks idle for a day put to sleep, then the main stacks left with nothing to serve.
idle_tick() {
  local idle now rows candidates activity path stage held ci agent dev main branch root since looped table due marks mark
  idle=$(idle_task_seconds)
  [ "$idle" -gt 0 ] 2>/dev/null || return 0
  now=$(date +%s)
  idle_forget_awake
  looped=$(idle_looped_paths)
  rows=$(idle_task_rows)
  candidates=""
  table=""
  marks=""
  while IFS=$'\t' read -r path stage held ci agent dev main branch root since; do
    [ -n "$path" ] && [ -d "$path" ] || continue
    [ "$main" = 1 ] && continue
    marks="$marks$path"$'\t'"$(idle_agent_mark "$agent")"$'\n'
    activity=$(idle_activity "$path" "$since" "$agent")
    table="$table$path"$'\t'"$root"$'\t'"$activity"$'\t'"$stage"$'\n'
    candidates="$candidates$path"$'\t'"$stage"$'\t'"$held"$'\t'"$ci"$'\t'"$agent"$'\t'"$dev"$'\t'"$main"$'\t'"$(printf '%s\n' "$looped" | grep -qxF "$path" && echo 1 || echo 0)"$'\t'"$activity"$'\n'
  done <<< "$rows"
  due=$(printf '%s' "$candidates" | idle_core tasks "$now" "$idle")
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    IFS=$'\t' read -r _ _ _ _ agent _ _ branch root _ < <(printf '%s\n' "$rows" | awk -F'\t' -v p="$path" '$1 == p { print; exit }')
    activity=$(printf '%s' "$table" | awk -F'\t' -v p="$path" '$1 == p { print $3; exit }')
    mark=$(printf '%s' "$marks" | awk -F'\t' -v p="$path" '$1 == p { print $2; exit }')
    idle_task_sleep "$path" "$agent" "$root" "$branch" "$activity" "$mark" "$idle"
  done <<< "$due"
  idle_stack_tick "$now" "$idle" "$table"
}

# What uses the main stack of the project loaded (project_load) besides its tasks: its worktrees' own services running
# (their database, volume or Redis are the stack's), the front of its main checkout.
idle_stack_consumers() {
  local count=0 state path
  while IFS=$'\t' read -r state _ path _; do
    [ "$state" = running ] || continue
    [ "$(project_root_of "$path")" = "$PROJECT_ROOT" ] && count=$((count + 1))
  done < <(stack_worktree_containers | awk -F'\t' '!seen[$2]++')
  [ "$(tmux_dev_state "$(tmux_find "$PROJECT_ROOT" 2>/dev/null)" 2>/dev/null)" = up ] && count=$((count + 1))
  printf '%s' "$count"
}

# NOW IDLE TABLE (path root activity stage of each task): the stacks of the projects put to sleep when
# packages/code/core/asleep.ts says so; nothing without Docker.
idle_stack_tick() {
  local now="$1" idle="$2" table="$3" candidates="" root name running consumers busy activity logged looped
  stack_docker_up || return 0
  looped=$(idle_looped_roots)
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    name=$(cd "$root" && project_load "$root" >/dev/null 2>&1 && [ "${PROJECT_DOCKER:-}" = 1 ] && project_stack_name)
    [ -n "$name" ] || continue
    running=0
    docker ps -q --filter "label=com.docker.compose.project=$name" 2>/dev/null | grep -q . && running=1
    [ "$running" = 1 ] || continue
    idle_asleep "$root" stack && idle_core forget "$root"
    consumers=$( project_load "$root" >/dev/null 2>&1; idle_stack_consumers "$name")
    busy=0
    printf '%s\n' "$looped" | grep -qxF "$root" && busy=1
    awk -F'\t' -v r="$root" '$2 == r && ($4 == "toi" || $4 == "working") { found = 1 } END { exit !found }' <<< "$table" && busy=1
    activity=$(awk -F'\t' -v r="$root" '$2 == r && $3 > best { best = $3 } END { print best + 0 }' <<< "$table")
    logged=$(file_mtime "$(project_state dev-logs)/stack-$(state_slug "$root").log")
    [ "${logged:-0}" -gt "$activity" ] && activity=$logged
    candidates="$candidates$root"$'\t'"$running"$'\t'"$consumers"$'\t'"$busy"$'\t'"$activity"$'\n'
  done < <(project_paths)
  while IFS= read -r root; do
    [ -n "$root" ] || continue
    activity=$(printf '%s' "$candidates" | awk -F'\t' -v r="$root" '$1 == r { print $5; exit }')
    idle_stack_sleep "$root" "$activity"
  done < <(printf '%s' "$candidates" | idle_core stacks "$now" "$idle")
  return 0
}

idle_stack_sleep() {
  local root="$1" activity="$2" name
  idle_core put "$root" "$root" - stack "$activity" || return 0
  name=$( project_load "$root" >/dev/null 2>&1; project_stack_name)
  [ -n "$name" ] && (cd "$root" && docker compose -p "$name" stop >/dev/null 2>&1)
  return 0
}

# The project loaded (project_load) has its stack asleep.
idle_stack_asleep() { [ -n "${PROJECT_ROOT:-}" ] && idle_asleep "$PROJECT_ROOT" stack; }

# The stack of the project loaded back, before what needed it goes on.
idle_stack_wake() {
  idle_stack_asleep || return 0
  stack_up || return 1
  idle_core forget "$PROJECT_ROOT"
}

# The task at PATH, asleep, wakes: its row forgotten and the moment kept, so that it does not go back to sleep
# at once; its start watched (agent-starting, start-stalled past 300 s) as an agent's Start is.
idle_wake() {
  local path="$1"
  idle_asleep "$path" task || return 1
  date +%s > "$(idle_woke_file "$path")"
  idle_core forget "$path"
  agent_start_mark "$path"
}
OMAC_HOOKS_AGENT_ABSENT="${OMAC_HOOKS_AGENT_ABSENT:-} idle_wake"

# A sleeping task or stack forgotten with its worktree.
idle_forget() { idle_core forget "$1" >/dev/null 2>&1 || true; }
