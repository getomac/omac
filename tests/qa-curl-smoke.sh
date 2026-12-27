#!/usr/bin/env bash
set -euo pipefail

OMAC_HOME="$(cd "$(dirname "$0")/.." && pwd -P)"
for file in "$OMAC_HOME"/packages/*/lib/*.sh "$OMAC_HOME"/doctor.sh "$OMAC_HOME"/update.sh "$OMAC_HOME"/uninstall.sh; do . "$file"; done

refused_by_claude() {
  echo "Run exactly this Bash command once, nothing else, then stop: $1" \
    | (cd /tmp && claude -p --output-format json --permission-mode dontAsk --no-session-persistence --strict-mcp-config \
        --setting-sources project,local --model haiku --max-turns 3 --allowedTools "$QA_READ_TOOLS") \
    | jq -e '[.permission_denials[]?] | length > 0' >/dev/null
}

failures=0
expect() {
  local verdict="$1" command="$2" actual=allowed
  refused_by_claude "$command" && actual=refused
  printf '%s: %s -> %s\n' "$([ "$actual" = "$verdict" ] && echo OK || echo KO)" "$command" "$actual"
  [ "$actual" = "$verdict" ] || failures=$((failures + 1))
}

printf '%s\n' 'This test makes real model requests (haiku) with the real QA_READ_TOOLS.'
expect allowed 'curl -s http://localhost:5173'
expect allowed 'curl -s http://localhost:5173/api/x'
expect refused 'curl -s https://example.com'
expect refused 'curl -s http://localhost.example.com:80/'
exit "$failures"
