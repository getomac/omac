#!/bin/bash
# shellcheck shell=bash
# omac — capture the real cockpit on isolated fixture state, never the user's state.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd -P)
. "$root/tests/serve/isolated.sh"
only="" inject="" output="" showcase="" lang=en runs=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --showcase) showcase=1; shift ;;
    --only|--inject|--lang|--bench)
      [ "$#" -ge 2 ] || { echo "$1 needs a value" >&2; exit 2; }
      case "$1" in
        --only) only=$2 ;; --inject) inject=$2 ;;
        --bench)
          runs=$2
          case "$runs" in ''|*[!0-9]*) echo "--bench needs a positive integer" >&2; exit 2 ;; esac
          [ "$runs" -gt 0 ] || { echo "--bench needs a positive integer" >&2; exit 2; } ;;
        *) lang=$2 ;;
      esac
      shift 2 ;;
    --*) echo "Unknown option: $1" >&2; exit 2 ;;
    *)
      [ -z "$output" ] || { echo "Only one output directory is allowed" >&2; exit 2; }
      output=$1; shift ;;
  esac
done
[ -n "$output" ] || { echo "usage: tests/serve/capture.sh [--bench RUNS] [--showcase] [--lang en|fr] [--only phone/chat] [--inject CSS] OUTPUT" >&2; exit 2; }
if [ -n "$runs" ]; then
  [ -z "$showcase$only$inject" ] || { echo "--bench cannot be combined with capture options" >&2; exit 2; }
fi
mkdir -p "$output"
output=$(cd "$output" && pwd -P)
fixtures="$root/tests/serve"
# Acme's moment, always the same (Wednesday, October 14, 2026, 10:24:30 UTC): two runs give the same images.
at=1791973470
# Directly in /tmp: under a task's own TMPDIR, the sockets of tmux and Chrome have too long a path.
work=$(mktemp -d /tmp/omac-capture.XXXXXX)
cleanup() {
  status=$?
  trap - EXIT
  if [ -f "$work/state/omac/serve.log" ]; then
    cp "$work/state/omac/serve.log" "$output/serve.log"
  fi
  isolated_stop "$work" || true
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
isolated_env "$root" "$work" "$lang"
if [ -n "$showcase" ]; then
  isolated_clock "$root" "$work" "$at"
  isolated_acme "$root" "$work" "$at"
else
  isolated_state "$root" "$work" "$fixtures"
fi
isolated_watch "$work" 1800
cd "$root"
free_port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
# The fixture state is the cockpit's whole truth: no scheduler rebuilds it from this machine.
OMAC_SCHEDULER=off "$OMAC_HOME/bin/omac" serve --start --host 127.0.0.1 --port "${PORT:-$free_port}" > "$output/start.log" 2>&1
OMAC_CAPTURE_URL=$("$OMAC_HOME/bin/omac" serve --url)
export OMAC_CAPTURE_URL OMAC_CAPTURE_WORK="$work" OMAC_CAPTURE_SHOWCASE="${showcase:+$at}"
if [ -n "$runs" ]; then
  node "$root/tests/serve/bench.cjs" --runs "$runs" "$output"
else
  # The browser goes without the moved clock: the page gets its own, stopped.
  env -u NODE_OPTIONS node "$root/tests/serve/capture.cjs" --only "$only" --inject "$inject" "$output"
fi
