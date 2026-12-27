# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/proof/.
#
#   proof/NAME.txt   a transcript of tests/fixtures/transcript/ (its first line) and the reports after it: the proof
#                    summary after each tool result
#   proof/NAME.env   a script on a throwaway HOME, $home/bin first on the PATH (fake browsers)
# shellcheck disable=SC1090,SC2016,SC2034

run_proof() {
  case "$1" in *.env) run_proof_script "$1"; return ;; esac
  (
    local fixture home step
    read -r fixture < "$1"
    fixture="$FIXTURES/transcript/$fixture"
    home=$(mktemp -d)
    export XDG_STATE_HOME="$home/state"
    project_load() { PROJECT_PATH="$1"; }
    transcript_find() { printf 'claude\t%s\n' "$home/transcript.jsonl"; }
    tail -n +2 "$1" > "$(proof_dir "$home")/reports.jsonl"
    for step in $(jq -sr 'to_entries[] | select(.value.type == "user" and ((.value.message.content | type) == "array") and any(.value.message.content[]; .type? == "tool_result")) | .key + 1' "$fixture"); do
      head -n "$step" "$fixture" > "$home/transcript.jsonl"
      echo "after line $step:"
      board_proof_summary "$home" | jq 'del(.report)'
    done
    rm -rf "$home"
  )
}

run_proof_script() {
  (
    local home
    home=$(project_realpath "$(mktemp -d)")
    export HOME="$home" TMPDIR="$home/tmp" XDG_STATE_HOME="$home/state" OMAC_PLATFORM=Linux
    mkdir -p "$TMPDIR" "$home/bin"; PATH="$home/bin:$PATH"
    . "$1" 2>&1 | sed "s|$home|<home>|g"
    rm -rf "$home"
  )
}
