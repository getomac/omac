# shellcheck shell=bash
# omac — `omac restore`: the tasks in flight back after a reboot. Sourced by bin/omac.
#
# A reboot kills the `tmux -L omac`
# server and every agent and front in it. Each pass, omac watch records from
# tasks.tsv (packages/code/lib/state.sh) what was in flight, while the tmux server is up:
# restore.tsv, `path<TAB>agent<TAB>front<TAB>orchestrator` (1 or -). A task is
# in flight when its agent works, waits on you or finished unseen (stage toi),
# or its front runs; idle tasks and merged ones (cleanup) are not. A main
# checkout comes back when its agent was in flight or is its orchestrator.
#
# When omac watch starts with no tmux session at all (after a reboot or login),
# `omac restore` makes each of these sessions again as tmux_show would: the
# agent on its conversation (resume mode, no prompt sent), a worktree's front
# typed again (never the main checkout's, tmux_dev_auto). OMAC_RESTORE=0 turns it off; `omac restore` runs it by hand.

restore_file() { state_file restore.tsv; }

restore_on() { [ "${OMAC_RESTORE:-1}" != 0 ]; }

# The tmux server answers: what tasks.tsv says of the sessions is true.
restore_tmux_up() { command -v tmux >/dev/null 2>&1 && tmx list-sessions >/dev/null 2>&1; }

restore_tmux_empty() { [ -z "$(tmx list-sessions -F '#{session_name}' 2>/dev/null)" ]; }

# restore.tsv from tasks.tsv, read by column name. Left as it is while the
# tmux server is down: a server gone with the machine says nothing of the work.
restore_record() {
  restore_tmux_up || return 0
  awk -F'\t' -v OFS='\t' '
    NR == 1 { for (i = 1; i <= NF; i++) col[$i] = i; next }
    {
      stage = $col["stage"]
      if (stage == "idle" || stage == "cleanup") next
      st = $col["agent_status"]
      agent = $col["agent"] != "-" && (st == "working" || st == "blocked" || st == "done" || stage == "toi")
      front = $col["dev"] == "up"
      orchestrator = $col["orchestrator"] == "1"
      if (agent || front || orchestrator)
        print $col["path"], (agent || orchestrator ? 1 : "-"), (front ? 1 : "-"), (orchestrator ? 1 : "-")
    }' <(state_rows tasks) 2>/dev/null | state_write "$(restore_file)"
  return 0
}

# A session closed on purpose (sess_close) stays closed.
restore_forget() {
  local file; file=$(restore_file)
  [ -n "${1:-}" ] && [ -f "$file" ] || return 0
  awk -F'\t' -v p="$1" '$1 != p' "$file" | state_write "$file"
  return 0
}
OMAC_HOOKS_AGENT_CLOSE="${OMAC_HOOKS_AGENT_CLOSE:-} restore_forget"

# Checkout $1's session made again: its front when $3 = 1, its agent resumed
# when $2 = 1 (the orchestrator on its own conversation when $4 = 1). An
# orchestrator turned off or paused comes back with nothing but its front; a
# session restored for its front alone is marked so as not to read as agentless.
restore_task() {
  local path="$1" agent="$2" front="$3" orchestrator="$4" env dev="" s
  [ -d "$path" ] || return 1
  project_load "$path"
  tmux_find "$PROJECT_PATH" >/dev/null && return 1
  if [ "$orchestrator" = 1 ] && { orchestrator_paused || ! orchestrator_on; }; then
    [ "$front" = 1 ] || return 1
    agent=-
  fi
  env=$(project_env_get)
  if [ "$front" = 1 ]; then
    project_docker "$env"
    envstack_worktree "$env"
    dev=$(tmux_dev_auto "$(project_dev_cmd "$env")")
  fi
  s=$(tmux_session_new "$dev") || return 1
  if [ "$agent" != 1 ]; then
    tmx set-option -t "=$s:" @omac_front_only 1
    return 0
  fi
  [ "$front" = 1 ] || envstack_worktree "$env"
  if [ "$orchestrator" = 1 ]; then
    orchestrator_agent_env
    touch "$(state_file "orchestrator-$(state_slug "$PROJECT_ROOT").tried")"
  else
    PROJECT_AGENT=$(project_agent_get); PROJECT_AGENT_MODE=resume
  fi
  tmux_agent_start "$s"
}

# Every task of restore.tsv, once: the file is set aside first, the next pass
# of omac watch writes it again from the sessions now up.
restore_all() {
  local file list path agent front orchestrator count=0
  file=$(restore_file)
  [ -s "$file" ] || { echo "Nothing to restore"; return 0; }
  list=$(cat "$file"); mv -f "$file" "$file.done"
  while IFS=$'\t' read -r path agent front orchestrator; do
    [ -n "$path" ] || continue
    if ( restore_task "$path" "$agent" "$front" "$orchestrator" ); then
      count=$((count + 1)); echo "Restored $(short_path "$path")"
    fi
  done <<< "$list"
  [ "$count" -gt 0 ] && notify "OMAC" "OMAC restored $count task$([ "$count" -gt 1 ] && echo s)"
  return 0
}

# omac watch starting: the tasks back when no tmux session survived.
restore_at_start() {
  restore_on && restore_tmux_empty || return 0
  restore_all >/dev/null 2>&1
}

cmd_restore() {
  case "${1:-}" in
    -h|--help) echo "Usage: omac restore  the tasks in flight before a reboot back in tmux: agents on their conversations, fronts"; return 0 ;;
  esac
  omac_path
  restore_all
}
