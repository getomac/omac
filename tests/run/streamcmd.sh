# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/streamcmd/.
#
#   streamcmd/NAME.env       MODE (resume|prompt), SETTINGS (the bridge's last
#                            `mode<TAB>model`), AUTO, PROMPT: the command stream_cmd
#                            gives the tmux pane, a resume keeping that mode and model
# shellcheck disable=SC1090,SC2016,SC2034

run_streamcmd() {
  (
    AGENT=claude MODE=resume SETTINGS="" SESSION=task-1 AUTO="" PROMPT="" TRANSCRIPT=""
    . "$1"
    XDG_STATE_HOME=$(mktemp -d); export XDG_STATE_HOME OMAC_HOME=/omac OMAC_PLAN_RULE=/omac/packages/code/core/plan.ts
    printf '%s' "$TRANSCRIPT" > "$XDG_STATE_HOME/transcript.jsonl"
    project_memory_ready() { printf /memory; }
    transcript_find() { [ -n "$TRANSCRIPT" ] && printf 'claude\t%s\n' "$XDG_STATE_HOME/transcript.jsonl"; return 0; }
    PROJECT_PATH=/work/project PROJECT_TITLE=project
    if [ -n "$SETTINGS" ]; then
      mkdir -p "$(stream_dir "$SESSION")"
      printf '%s' "$SETTINGS" > "$(stream_dir "$SESSION")/settings"
    fi
    stream_cmd "$SESSION" "$MODE" "$PROMPT" "$AUTO" "${AGENT:-claude}" | sed "s|$XDG_STATE_HOME|@STATE@|g"
    echo
    rm -rf "$XDG_STATE_HOME"
  )
}
