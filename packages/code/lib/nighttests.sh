# shellcheck shell=bash
# omac — the night's test suite (#1496): what the Core's night pass (packages/code/core/nightTests.ts) asks of the bash
# through the primitive night-tests. `start` runs omac's three suites (tests/night.sh: tests/run.sh --all, node --test, tests/serve_test.py) on origin's main in a copy of
# its own under the state (night-tests/checkout, never the checkout in service), detached, its output in
# night-tests/DATE.log and its exit code in night-tests/DATE.code once it ends. `report` opens the issue that repairs a red
# night, or rewrites the one still open, and puts it at the head of the project's loop. Sourced by bin/omac.

night_tests_dir() { printf '%s/night-tests' "$(state_dir)"; }

# night_tests_checkout ROOT COPY: COPY, a clone of ROOT's repo, on origin's main as GitHub has it (ROOT's main when origin
# cannot be read), clean, its node modules those of its lockfile.
night_tests_checkout() {
  local root="$1" copy="$2" origin
  origin=$(git -C "$root" remote get-url origin 2>/dev/null)
  if [ ! -d "$copy/.git" ]; then
    rm -rf "$copy"
    git clone -q --no-checkout "$root" "$copy" || return 1
  fi
  [ -z "$origin" ] || git -C "$copy" remote set-url origin "$origin"
  if ! git -C "$copy" fetch -q origin main 2>/dev/null; then
    git -C "$copy" fetch -q "$root" main || return 1
  fi
  git -C "$copy" checkout -q --force --detach FETCH_HEAD || return 1
  git -C "$copy" clean -q -fdx -e node_modules || return 1
  (cd "$copy" && npm ci --no-audit --no-fund --loglevel=error >/dev/null 2>&1) || return 1
}

# night_tests_start ROOT DATE: the copy of main made and the suite run, in the background: DATE.code is its exit code once it
# ends (125: the copy could not be made). Refused when that night already started (DATE.log).
night_tests_start() {
  local root="$1" date="$2" dir copy rc=0
  dir=$(night_tests_dir); copy="$dir/checkout"
  mkdir -p "$dir" 2>/dev/null || return 1
  [ ! -e "$dir/$date.log" ] || { echo "the night of $date already started"; return 2; }
  : > "$dir/$date.log" || return 1
  find "$dir" -maxdepth 1 -name '*.log' -mtime +14 -exec sh -c 'rm -f "$1" "${1%.log}.code"' _ {} \; 2>/dev/null
  (
    if night_tests_checkout "$root" "$copy" >> "$dir/$date.log" 2>&1; then
      git -C "$copy" log -1 --format='main at %h %s' >> "$dir/$date.log" 2>&1
      (cd "$copy" && tests/night.sh) >> "$dir/$date.log" 2>&1 || rc=$?
    else
      echo "night-tests: could not make the copy of main" >> "$dir/$date.log"; rc=125
    fi
    printf '%s\n' "$rc" > "$dir/$date.code"
  ) < /dev/null > /dev/null 2>&1 &
  return 0
}

# night_tests_report ROOT TITLE BODY_FILE [ISSUE]: ISSUE rewritten (title and body) while it is open on GitHub, else a new
# issue; then at the head of the loop of the declared project whose GitHub repository is ROOT's, ROOT's own when none is
# (ROOT, omac's install clone, is a checkout no project declares: a task started from its loop is never seen). Prints the issue's number and whether it is new (1 or 0).
night_tests_report() {
  local root="$1" title="$2" body="$3" issue="${4:-}" state="" number created=0 loop_root repo
  project_load "$root"
  if [ -n "$issue" ]; then
    state=$(cd "$root" && gh issue view "$issue" --json state --jq .state 2>/dev/null)
  fi
  if [ "${state:-}" = OPEN ]; then
    (cd "$root" && gh issue edit "$issue" --title "$title" --body-file "$body" >/dev/null 2>&1) || { echo "GitHub refused the edit of #$issue"; return 1; }
    number="$issue"
  else
    number=$(issue_create "$title" "$(cat "$body")" 2>&1) || { printf '%s\n' "$number" | head -n 1; return 1; }
    created=1
  fi
  repo=$(github_repo "$root")
  { [ -n "$repo" ] && loop_root=$(anomaly_repo_root "$repo"); } || loop_root="$root"
  loop_put_first "$loop_root" "$number" >/dev/null || { echo "#$number could not be put at the head of the loop"; return 1; }
  { watch_core_schedules || loop_tick; } >/dev/null 2>&1
  printf '%s %s\n' "$number" "$created"
}
