# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/target/.
# shellcheck disable=SC1090,SC2016,SC2034

# AGENTS (sess_agents' lines), WORKTREES and MARKED (the sessions started as
# an orchestrator): what orchestrator_target takes for /work/project.
run_target() {
  (
    AGENTS="" WORKTREES="" MARKED="" TRANSCRIPTS=""
    . "$1"
    local name first
    XDG_STATE_HOME=$(mktemp -d); export XDG_STATE_HOME
    project_worktrees() { printf '%s\n' "$WORKTREES"; }
    tmx() {
      case "$1" in
        show-options) case " $MARKED " in *" $(sed 's/^=//; s/:$//' <<< "$4") "*) echo 1 ;; esac ;;
        set-option) MARKED="$MARKED $(sed 's/^=//; s/:$//' <<< "$3")"; echo "marked $(sed 's/^=//; s/:$//' <<< "$3")" >&2 ;;
      esac
    }
    while IFS='|' read -r name first; do
      [ -n "$name" ] || continue
      jq -cn --arg text "$first" '{type: "user", message: {role: "user", content: $text}}' > "$XDG_STATE_HOME/$name.jsonl"
      printf '%s\n' "$XDG_STATE_HOME/$name.jsonl" | state_write "$(sess_transcript_file "$name")"
    done <<< "$TRANSCRIPTS"
    orchestrator_target /work/project "$AGENTS" 2>&1 || echo "no orchestrator"
    rm -rf "$XDG_STATE_HOME"
  )
}
