# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/hook/.
# shellcheck disable=SC1090,SC2016,SC2034

# EVENT (omac agent-hook's) and
# BACKGROUND (1: its background agents still run): the status the hook writes.
run_hook() {
  (
    case "$(basename "$1")" in claude-*.env) run_claude_hook "$1"; return ;; esac
    EVENT=done BACKGROUND=0
    . "$1"
    XDG_STATE_HOME=$(mktemp -d); export XDG_STATE_HOME
    tmx() { :; }
    sess_waits_on_background() { [ "$BACKGROUND" = 1 ]; }
    OMAC_AGENT_NAME=omac-project cmd_agent_hook "$EVENT" < /dev/null
    echo "status: $(cut -d' ' -f1 "$(sess_status_dir)/omac-project")"
    rm -rf "$XDG_STATE_HOME"
  )
}

# A script of Claude's hooks as its payloads come (hook/claude-*.env): `hook EVENT JSON [MODE]`
# runs omac agent-hook (MODE: its `stream`) with that payload on stdin and prints what it answers,
# @REPO@ and @HOME@ replaced; the agent's transcript is the payload's (transcript_path); `ask` and
# `status` show the agent's files; `prompted` and `reported EPOCH` set the turn and the report;
# `looped STEP [MERGE]` puts the repo in the loop at that step (its merge, - by default).
run_claude_hook() {
  (
    local home repo
    home=$(project_realpath "$(mktemp -d)"); export HOME="$home" XDG_STATE_HOME="$home/state" OMAC_AGENT_NAME=omac-project
    repo="$home/project"; git init -q "$repo"
    tmx() { :; }
    hook() { local out; out=$(printf '%s' "$2" | sed -e "s|@REPO@|$repo|g" -e "s|@HOME@|$home|g" | cmd_agent_hook "$1" ${3:+"$3"}); echo "$1${3:+ $3} -> ${out:-(nothing)}"; }
    ask() { cat "$(sess_ask_file omac-project)" 2>/dev/null || echo "(no ask)"; }
    status() { echo "status: $(cut -d' ' -f1 "$(sess_status_dir)/omac-project" 2>/dev/null)"; }
    statusfile() { echo "status file: $(cut -d' ' -f1,3- "$(sess_status_dir)/omac-project" 2>/dev/null)"; }
    prompted() { echo "$1" | state_write "$(sess_status_dir)/omac-project.prompt"; }
    looped() {
      printf '%s\n' "$LOOP_HEADER" | awk -F'\t' -v repo="$repo" -v step="$1" -v merge="${2:-}" '
        { print; for (i = 1; i <= NF; i++) { v = $i == "step" ? step : $i == "path" ? repo : $i == "number" ? "7" : $i == "merge" && merge != "" ? merge : "-"; row = row (i > 1 ? "\t" : "") v } print row }' | state_put loop
    }
    reported() { project_load "$(project_realpath "$repo")"; printf '{"at": %s, "status": "done"}\n' "$1" > "$(proof_dir "$PROJECT_PATH")/report.json"; }
    . "$1" 2>&1 | sed "s|$home|~|g"
    rm -rf "$home"
  )
}
