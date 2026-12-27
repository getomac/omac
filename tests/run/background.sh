# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/background/.
#
#   background/NAME.jsonl    a Claude Code transcript: transcript_background_pending
#                            (agents and commands launched in the background, not finished),
#                            now being a second after its last line; a name with `reported`
#                            has the agent's report written then too
# shellcheck disable=SC1090,SC2016,SC2034

run_background() {
  local now reported=0
  now=$(jq -r 'select(.timestamp) | .timestamp | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601' "$1" 2>/dev/null | sort -n | tail -n 1)
  now=$(( ${now:-0} + 1 ))
  case "$1" in *reported*) reported="$now" ;; esac
  echo "pending: $(transcript_background_pending "$1" 0 "$now" "$reported")"
}
