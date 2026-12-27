#!/usr/bin/env bash
# omac — the night's suite (#1496, #1847): the three suites one after the other, on this checkout, without CI:
# tests/run.sh --all, node --test (every *.test.ts and *.test.mjs of the checkout) and tests/serve_test.py. The night's
# primitive (packages/code/lib/nighttests.sh) runs it; packages/code/core/nightTests.ts reads each failure from its output.
#
# tests/night.sh: exits 0 when the three are green, 1 otherwise. No OMAC_* of the caller reaches node --test nor
# serve_test.py (an OMAC_SERVE_STATE or OMAC_HOME would point them at the omac.db in service); tests/run.sh keeps
# OMAC_TEST_JOBS and clears the rest itself.

cd "$(dirname "$0")/.." || exit 1
status=0

echo "== tests/run.sh --all"
tests/run.sh --all || status=1

# without_omac_env COMMAND…: COMMAND run with none of the caller's OMAC_* in its environment.
without_omac_env() {
  local name unset_args=()
  for name in $(compgen -e | grep '^OMAC_'); do unset_args+=(-u "$name"); done
  env "${unset_args[@]}" "$@"
}

echo "== node --test"
without_omac_env node --test --test-reporter=spec 2>&1 || status=1

echo "== python3 tests/serve_test.py"
without_omac_env python3 tests/serve_test.py 2>&1 || status=1

exit "$status"
