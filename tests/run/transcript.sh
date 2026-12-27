# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/transcript/.
#
#   transcript/NAME.KIND.jsonl  an agent's transcript (claude):
#                            the lines packages/conversation/core/transcript.ts keeps (claude),
#                            then transcript_parse, its paths under /work/project
# shellcheck disable=SC1090,SC2016,SC2034

run_transcript() {
  local name kind
  name="$(basename "$1" .jsonl)"; kind="${name##*.}"
  [ "$kind" != claude ] || node "$OMAC_HOME/packages/conversation/core/transcript.ts" --lines "$1"
  transcript_parse "$1" "$kind" /work/project | jq 'del(.file)'
}
