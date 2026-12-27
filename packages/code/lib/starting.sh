# shellcheck shell=bash
# omac — The agents being started (agent-starting): a task's agent asked to start and not yet heard from, its start
# stalled or never briefed, played again. Sourced by bin/omac.

# agent-starting: `path<TAB>since` of each task whose agent was asked to start (issue_start,
# issue_start_agent) and has not written a status since: the window where tasks.tsv says
# held=starting instead of idle. Past 300 seconds it says start-stalled:CAUSE.
agent_start_rows() { state_rows agent-starting; }

agent_start_edit() {
  local lock rows rc=0
  lock="$(state_file agent-starting.lock)"
  lock_take "$lock" 10 || return 1
  if rows=$("$@" < <(agent_start_rows)); then
    printf '%s\n' "$rows" | grep -v '^$' | state_put agent-starting
  else rc=$?; fi
  lock_drop "$lock"
  return "$rc"
}
agent_start_put_row() { awk -F'\t' -v p="$1" '$1 != p'; printf '%s\n' "$2"; }

# agent_start_mark PATH [NUMBER TITLE BRANCH ENV AGENT MODE CHROME AUTO]: the Start's fields kept
# with the mark ("-" for an empty one), to replay it when the agent never got its brief.
agent_start_mark() {
  local path="$1" field row
  row="$path"$'\t'"$(date +%s)"
  shift
  for field in "$@"; do field="${field//$'\t'/ }"; row="$row"$'\t'"${field:--}"; done
  agent_start_edit agent_start_put_row "$path" "$row"
  return 0
}

agent_start_session_status_epoch() {
  local session status epoch=0
  session=$(tmux_find "$1") || return 1
  [ -f "$(sess_status_dir)/$session" ] && read -r status epoch _ < "$(sess_status_dir)/$session"
  printf '%s' "${epoch:-0}"
}

agent_start_began() {
  local epoch
  epoch=$(agent_start_session_status_epoch "$1") || return 1
  [ "$epoch" -ge "$2" ] 2>/dev/null
}

# The agent typed into the checkout $1's session is gone: its pane is back to a shell
# $AGENT_START_EXIT_GRACE seconds after it was typed, with no status written.
AGENT_START_EXIT_GRACE=10
agent_start_exited() {
  local session typed
  session=$(tmux_find "$1") || return 1
  typed=$(tmx show-options -qv -t "=$session:" @omac_agent_typed 2>/dev/null)
  [ -n "$typed" ] && [ $(($2 - typed)) -ge "$AGENT_START_EXIT_GRACE" ] || return 1
  tmux_is_shell "$(tmx display-message -p -t "=$session:ia.0" '#{pane_current_command}' 2>/dev/null)"
}

# The last line of the start command's error output, when it exited with a failure
# (the loop's pass keeps start.exit and start.err of a Start that failed, packages/code/core/loopPass.ts).
agent_start_failure() {
  local root number exitfile errorfile code last
  root=$(project_root_of "$1") && [ -n "$root" ] || return 1
  number=$(agent_start_row "$1" | cut -f3)
  case "$number" in ''|*[!0-9]*) return 1 ;; esac
  exitfile=$(loop_checks_file "$root" "$number" start.exit)
  errorfile=$(loop_checks_file "$root" "$number" start.err)
  code=$(cat "$exitfile" 2>/dev/null)
  case "$code" in ''|0|*[!0-9]*) return 1 ;; esac
  last=$(grep -v '^[[:space:]]*$' "$errorfile" 2>/dev/null | tail -n 1)
  printf 'its start command failed (exit %s)%s' "$code" "${last:+: $last}"
}

agent_start_cause() {
  agent_start_failure "$1" && return 0
  if tmux_find "$1" >/dev/null; then echo "its agent never reported a status: open its session"
  else echo "no session was opened for it"
  fi
}

# The row of agent-starting for PATH: path, since, number, title, branch, env, agent, mode, chrome, auto.
agent_start_row() { agent_start_rows | awk -F'\t' -v p="$1" '$1 == p { row = $0 } END { if (row != "") print row }'; }

# The agent of PATH was asked to start and never got its brief: no status since, no conversation
# (not even the first message), and its Start not held (setup, stack) for later.
agent_start_unbriefed() {
  local row since number found
  row=$(agent_start_row "$1")
  [ -n "$row" ] || return 1
  IFS=$'\t' read -r _ since number _ <<< "$row"
  case "$number" in ''|*[!0-9]*) return 1 ;; esac
  agent_start_began "$1" "$since" && return 1
  [ -z "$(stack_held_row "$1")" ] || return 1
  found=$(transcript_find "$1")
  [ -z "$found" ] || [ "${found%%$'\t'*}" = stack ]
}

# The Start of PATH played again, with its original number, title, env, agent and mode: the brief
# written and sent once more (issue_start_agent), after the agent left in its session, idle and
# without a task, is stopped.
agent_start_replay() {
  local path="$1" row number title branch env agent mode chrome auto session i
  row=$(agent_start_row "$path")
  IFS=$'\t' read -r _ _ number title branch env agent mode chrome auto <<< "$row"
  [ "$env" = - ] && env=""; [ "$agent" = - ] && agent=""; [ "$mode" = - ] && mode=""
  case "$chrome" in on|off|headless) ;; *) chrome="" ;; esac
  case "$auto" in on|off) ;; *) auto="" ;; esac
  [ -n "$env" ] || env="${OMAC_START_ENV:-$(project_env_get)}"
  [ -n "$agent" ] || agent="${OMAC_START_AGENT:-$(project_agent_get)}"
  [ -n "$mode" ] || mode="${OMAC_START_MODE:-$(mode_get "$agent")}"
  if session=$(tmux_find "$path"); then
    prim_agent_stop "$session" >/dev/null 2>&1
    for i in 1 2 3 4 5 6 7 8 9 10; do orchestrator_tmux_free "$session" && break; sleep 0.5; done
  fi
  issue_start_agent "$path" "$number" "$title" "$branch" "$env" "$agent" "$mode" "" "$chrome" "$auto"
}

# The agents being started, path<TAB>starting or start-stalled:CAUSE, for tasks.tsv; started once
# the agent wrote a status, which the agents read by state_tasks may not show yet.
agent_start_list() {
  local path since now rest
  now=$(date +%s)
  while IFS=$'\t' read -r path since rest; do
    [ -n "$path" ] || continue
    if agent_start_began "$path" "$since"; then printf '%s\tstarted\n' "$path"; continue; fi
    if agent_start_exited "$path" "$now"; then printf '%s\tstart-stalled:its agent exited as it started: open its session\n' "$path"
    elif [ $((now - since)) -ge 300 ]; then printf '%s\tstart-stalled:%s\n' "$path" "$(agent_start_cause "$path")"
    else printf '%s\tstarting\n' "$path"
    fi
  done < <(agent_start_rows)
  return 0
}

agent_start_settled_row() {
  local path since rest
  while IFS=$'\t' read -r path since rest; do
    [ -n "$path" ] && [ -d "$path" ] && ! agent_start_began "$path" "$since" && printf '%s\t%s%s\n' "$path" "$since" "${rest:+$'\t'$rest}"
  done
  return 0
}

agent_start_settle() {
  [ -n "$(agent_start_rows)" ] || return 0
  agent_start_edit agent_start_settled_row
}
