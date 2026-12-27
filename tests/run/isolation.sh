# shellcheck shell=bash
# omac — tests/run.sh: the isolation check, run once on the whole checkout.
# shellcheck disable=SC1090,SC2016,SC2034

isolation_check() {
  local output fixture
  for fixture in claudeaccount journal/actions; do
    output=$(OMAC_TEST_SHARD=1/1 CLAUDE_CONFIG_DIR=/agent/.claude-perso OMAC_CLAUDE_DEFAULT_DIR=/agent/.claude OMAC_ORIGIN=watch "$OMAC_HOME/tests/run.sh" "$fixture") \
      || { printf '%s\n' "$output"; return 1; }
  done
  for fixture in claudeaccount streamcmd models orchestrator; do
    output=$(OMAC_TEST_SHARD=1/1 PROJECT_AGENT_ORCHESTRATOR=1 OMAC_AGENT_NAME=agent OMAC_SERVE_STATE=/nowhere DOCKER_HOST=unix:///nowhere "$OMAC_HOME/tests/run.sh" "$fixture") \
      || { printf '%s\n' "$output"; return 1; }
  done
}
