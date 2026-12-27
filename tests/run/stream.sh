# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/stream/.
#
#   stream/NAME.jsonl        a stream-json session of `claude -p` (events, and
#                            {"inbox": …} lines for what the cockpit sends the
#                            bridge, {"clock": MS} for its ticks, {"background": N} for
#                            the work it left running in the background; `auto-plan`
#                            in the name approves plans):
#                            what packages/agents/lib/stream.ts writes (status, live line, ask,
#                            journal) and sends Claude
# shellcheck disable=SC1090,SC2016,SC2034

run_stream() { node "$OMAC_HOME/packages/agents/lib/stream.ts" replay "$1" "$OMAC_HOME/packages/code/core/plan.ts"; }
