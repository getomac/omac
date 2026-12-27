# shellcheck shell=bash
# omac — `omac health --history [--json]`: the machine's consumption history (#1033) and the server size it
# suggests, read from omac.db by packages/base/core/healthHistory.ts. Sourced by bin/omac.

cmd_health() {
  local json="" history=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --history) history=1 ;;
      --json) json=--json ;;
      *) echo "Usage: omac health --history [--json]" >&2; return 1 ;;
    esac
    shift
  done
  [ "$history" = 1 ] || { echo "Usage: omac health --history [--json]" >&2; return 1; }
  core_node healthHistory.ts "$(state_dir)" summary ${json:+"$json"} "${OMAC_MAX_AGENTS:-0}"
}
