#!/usr/bin/env bash
# omac — the parsers of agents' free text, replayed on real samples.
#
# Each file of tests/fixtures/<parser>/ (but its .expected) goes through its
# parser, and the result is compared with the .expected next to it.
#
# The runner of tests/fixtures/<parser>/ (run_<parser>) and what its fixtures hold
# are in tests/run/<parser>.sh; the whole-checkout checks (i18n, contracts,
# prims, locals, qa, prompts, isolation) are in tests/run/ too, as <name>_check.
#
# tests/run.sh [--update] [FILTER…]: --update writes the .expected instead,
# a FILTER keeps the fixtures whose path contains it (and the check it names).
# tests/run.sh --changed [REF]: only what this branch changed since REF selects
# (changed_filters), the way an agent checks its own change.
# tests/run.sh --all: the whole suite, as a run without filter (the night's run, #1496).
#
# Outside the CI, the machine is shared with the agents: each tests/run.sh starts at once,
# niced, on half the cores (default_test_jobs).

# shellcheck disable=SC1090,SC2016,SC2034
set -uo pipefail

# A SIGPIPE ignored by the caller (systemd's IgnoreSIGPIPE) is inherited and no
# trap resets it: writers into a closed pipe would print "Broken pipe".
if [ -z "${OMAC_TESTS_SIGPIPE:-}" ] && env --default-signal=PIPE true 2>/dev/null; then
  exec env --default-signal=PIPE OMAC_TESTS_SIGPIPE=1 "$BASH" "$0" "$@"
fi

# in_ci: on a CI runner (GitHub Actions sets GITHUB_ACTIONS, most CIs CI=true): every core, no nice.
in_ci() { [ -n "${GITHUB_ACTIONS:-}" ] || [ "${CI:-}" = true ]; }

if [ -z "${OMAC_TEST_NICED:-}" ] && ! in_ci; then
  OMAC_TEST_NICED=1; export OMAC_TEST_NICED
  set -- nice -n "${OMAC_TEST_NICE:-10}" "$BASH" "$0" "$@"
  ! command -v ionice >/dev/null 2>&1 || set -- ionice -c 2 -n 7 "$@"
  exec "$@"
fi

OMAC_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export OMAC_HOME
FIXTURES="$OMAC_HOME/tests/fixtures"
GITHUB_SYNC="$OMAC_HOME/packages/code/core/github.ts"
CHECKOUT_CORE="$OMAC_HOME/core"
CHECKOUT_PACKAGES="$OMAC_HOME/packages"
# A fixture's own OMAC_HOME gets the checkout's core/ and packages/: state_put runs its put.ts.
fixture_core() { mkdir -p "$1"; ln -sfn "$CHECKOUT_CORE" "$1/core"; ln -sfn "$CHECKOUT_PACKAGES" "$1/packages"; }
# fixture_seed: the domain files a fixture wrote by hand in its state dir (tasks.tsv, loop.tsv, stack-held…) put into its
# omac.db, then removed (tests/seed.ts): omac reads the state from omac.db alone (#1378).
fixture_seed() { node --disable-warning=ExperimentalWarning "$CHECKOUT_CORE/../tests/seed.ts" "$(state_dir)"; }
# fixture_files_as_state: for a runner whose fixtures write a domain by hand and only read it (tasks.tsv appended line by
# line, a stack-held row…), state_rows and state_has read that file when there is one, omac.db otherwise.
fixture_domain_file() {
  case "$1" in
    agent-since|agent-seen|pr-needs|ci-fixes|attention-told|stack-held|agent-starting|parked|asleep|checkouts|task-facts|remote-tasks|batches) state_file "$1" ;;
    *) state_file "$1.tsv" ;;
  esac
}
fixture_files_as_state() {
  eval "$(declare -f state_rows | sed '1s/^state_rows/fixture_db_rows/')"
  eval "$(declare -f state_has | sed '1s/^state_has/fixture_db_has/')"
  state_rows() { local file; file=$(fixture_domain_file "$1"); if [ -f "$file" ]; then cat "$file"; else fixture_db_rows "$1"; fi; }
  state_has() { [ -f "$(fixture_domain_file "$1")" ] || fixture_db_has "$1"; }
}
# fixture_project LABEL ROOT [KEY=VALUE…]: a declared project with these settings, as the Settings view saves one
# (packages/base/core/projectSettings.ts), in the fixture's state folder.
fixture_project() {
  local label="$1" root="$2" pair settings="{}"
  shift 2
  for pair in "$@"; do settings=$(jq -c --arg key "${pair%%=*}" --arg value "${pair#*=}" '. + {($key): $value}' <<< "$settings"); done
  jq -nc --arg label "$label" --arg root "$root" --argjson settings "$settings" '{label: $label, root: $root, settings: $settings}' \
    | core_node "$CHECKOUT_PACKAGES/base/core/projectSettings.ts" "$(dirname "$(project_settings_file)")" set >/dev/null
}
export CLAUDE_CONFIG_DIR=/home/user/.claude TZ=UTC LC_ALL=C.UTF-8
# The machine's ~/.gitconfig and /tmp never reach a fixture: a fixture's work
# dir is outside /tmp (which the Supervisor allows) and outside $HOME (#1847), its git sees only this file.
TESTS_TMP=$(mktemp -d /var/tmp/omac-tests.XXXXXX) || exit 1
trap 'rm -rf "$TESTS_TMP"' EXIT
printf '[user]\n\tname = omac tests\n\temail = tests@example.invalid\n[init]\n\tdefaultBranch = main\n' > "$TESTS_TMP/gitconfig"
export NODE_COMPILE_CACHE="$TESTS_TMP/node-compile-cache"
export TMPDIR="$TESTS_TMP" GIT_CONFIG_GLOBAL="$TESTS_TMP/gitconfig" GIT_CONFIG_NOSYSTEM=1
# What the caller's session exports (an orchestrator's PROJECT_AGENT_ORCHESTRATOR, OMAC_SERVE_*,
# OMAC_AGENT_NAME, DOCKER_HOST…) never reaches a fixture: only what this runner sets stays.
for inherited in $(compgen -e | grep -E '^(OMAC|PROJECT)_|^DOCKER_HOST$'); do
  case "$inherited" in OMAC_HOME|OMAC_TESTS_SIGPIPE|OMAC_TEST_*) ;; *) unset "$inherited" ;; esac
done
unset inherited

# shell_sources: the shell files that define functions, in the order bin/omac sources them (the bricks' packages/*/lib/*.sh,
# the product's doctor.sh, update.sh, uninstall.sh), then bin/omac.
shell_sources() {
  local brick file
  for brick in base agents conversation workers cockpit code; do
    for file in "$OMAC_HOME/packages/$brick/lib/"*.sh; do [ ! -f "$file" ] || echo "$file"; done
  done
  for file in "$OMAC_HOME/doctor.sh" "$OMAC_HOME/update.sh" "$OMAC_HOME/uninstall.sh" "$OMAC_HOME/bin/omac"; do
    [ ! -f "$file" ] || echo "$file"
  done
}
for f in $(shell_sources); do [ "$f" = "$OMAC_HOME/bin/omac" ] || . "$f"; done
unset f
OMAC_LANG_RESOLVED=en OMAC_LANG_STAMP=$(file_mtime "$OMAC_HOME/config.sh" 2>/dev/null)
export OMAC_LANG_RESOLVED OMAC_LANG_STAMP

update=0 changed=0 times=0 all=0
while :; do
  case "${1:-}" in
    --update) update=1 ;;
    --changed) changed=1 ;;
    --all) all=1 ;;
    --times) times=1 ;;
    *) break ;;
  esac
  shift
done
filters="$*"
shard="${OMAC_TEST_SHARD:-1/1}"
shard_index=${shard%/*} shard_count=${shard#*/} fixture_number=0

for f in "$OMAC_HOME"/tests/run/*.sh; do . "$f"; done
unset f

# wait_for WHAT COMMAND…: polls COMMAND every 50 ms, for 10 s at most, and fails saying what it waited for
# (a fixture waits for a pane, a file or a port, never for a guessed delay).
wait_for() {
  local what="$1" tries=0
  shift
  until "$@"; do
    tries=$((tries + 1))
    [ "$tries" -le 200 ] || { echo "timed out waiting for $what" >&2; return 1; }
    command sleep 0.05
  done
}

# selected TEXT: TEXT holds one of the filters (any TEXT when there is none).
selected() {
  local one
  [ -n "$filters" ] || return 0
  for one in $filters; do case "$1" in *"$one"*) return 0 ;; esac; done
  return 1
}

# default_test_jobs CORES: the fixture jobs side by side, every core on a CI runner, half of them elsewhere.
default_test_jobs() {
  if in_ci; then echo "$1"; else echo $(( $1 / 2 > 0 ? $1 / 2 : 1 )); fi
}

# function_names FILE: the functions FILE defines (a `name() {` line at the start of a line).
function_names() { sed -nE 's/^([a-zA-Z_][a-zA-Z0-9_]*)\(\).*/\1/p' "$1"; }

# functions_at_lines FILE: reads line numbers (stdin) and prints the functions of FILE that hold them. A comment
# or a blank line outside any function names none; any other line outside a function (top-level code) names `*`:
# every function of the file.
functions_at_lines() {
  awk -v wanted="$(tr '\n' ' ')" '
    BEGIN { count = split(wanted, list, " "); for (i = 1; i <= count; i++) want[list[i]] = 1 }
    /^[a-zA-Z_][a-zA-Z0-9_]*\(\)/ { current = $0; sub(/\(\).*/, "", current) }
    {
      if (NR in want) {
        if (current != "") found[current] = 1
        else if ($0 !~ /^[[:space:]]*(#|$)/) found["*"] = 1
      }
      if ($0 ~ /^}/) current = ""
    }
    END { for (name in found) print name }' "$1"
}

# changed_functions FILE BASE: the functions of FILE that the diff since BASE touches (every function for a file
# BASE does not have, or for a line outside the functions).
changed_functions() {
  local file="$1" base="$2" lines names
  if ! git -C "$OMAC_HOME" cat-file -e "$base:$file" 2>/dev/null; then function_names "$OMAC_HOME/$file"; return; fi
  lines=$(git -C "$OMAC_HOME" diff -U0 "$base" -- "$file" | awk '
    /^@@/ { split($3, added, ","); start = substr(added[1], 2) + 0; length_ = (added[2] == "" ? 1 : added[2] + 0)
            if (length_ == 0) { print (start > 0 ? start : 1) } else for (i = 0; i < length_; i++) print start + i }')
  [ -n "$lines" ] || return 0
  names=$(printf '%s\n' "$lines" | functions_at_lines "$OMAC_HOME/$file")
  case "$names" in
    *'*'*) function_names "$OMAC_HOME/$file" ;;
    *) printf '%s\n' "$names" | sed '/^$/d' ;;
  esac
}

# functions_naming FILE WORDS FIXED: the functions of FILE whose body names one of the lines of WORDS: as a word
# (a function it calls), or with FIXED=1 as a text (a core/NAME.ts it runs).
functions_naming() {
  awk -v words_file="$2" -v fixed="$3" '
    BEGIN { while ((getline word < words_file) > 0) if (word != "") { words[word] = 1 } }
    function flush() { if (current != "" && hit) print current; hit = 0 }
    /^[a-zA-Z_][a-zA-Z0-9_]*\(\)/ { flush(); current = $0; sub(/\(\).*/, "", current) }
    current != "" {
      if (fixed) { for (word in words) if (index($0, word)) hit = 1 }
      else { line = $0; gsub(/[^A-Za-z0-9_]+/, " ", line); count = split(line, tokens, " "); for (i = 1; i <= count; i++) if (tokens[i] in words && tokens[i] != current) hit = 1 }
    }
    /^}/ { flush(); current = "" }' "$1"
}



# changed_runner tests/run/NAME.sh: the filters of a runner, its folder and its check; none for a runner the branch removed.
changed_runner() {
  local name
  [ -f "$1" ] || return 0
  name=$(basename "$1" .sh)
  [ ! -d "$FIXTURES/$name" ] || echo "fixtures/$name/"
  sed -nE 's/^([a-z0-9]+)_check\(\).*/\1/p' "$1"
}

# changed_filters [REF]: the filters of what this branch changed since it left REF
# (origin/main, else main), uncommitted and untracked files included. A fixture or a
# tests/run/NAME.sh selects its folder; a packages/*/lib/*.sh, the product's doctor.sh, update.sh, uninstall.sh or bin/omac, the functions its diff touches (and the
# functions that call them), then the runner that names one (its folder) or else the fixtures that do
# (each one), and the locals check; a packages/*/core/*.ts, the same for the functions that run it; i18n/, prompts/
# their check; tests/run.sh, everything.
changed_filters() {
  local ref="${1:-}" base names file domain core_files found
  [ -n "$ref" ] || { ref=origin/main; git -C "$OMAC_HOME" rev-parse -q --verify "$ref" >/dev/null || ref=main; }
  base=$(git -C "$OMAC_HOME" merge-base HEAD "$ref") || return 1
  names=$(mktemp) core_files=$(mktemp)
  { git -C "$OMAC_HOME" diff --name-only "$base" --; git -C "$OMAC_HOME" ls-files --others --exclude-standard; } | sort -u \
    | while IFS= read -r file; do
        case "$file" in
          tests/run.sh) echo all ;;
          tests/fixtures/*/*) domain=${file#tests/fixtures/}; echo "fixtures/${domain%%/*}/" ;;
          tests/run/*.sh) changed_runner "$OMAC_HOME/$file" ;;
          packages/*/lib/*.sh|doctor.sh|update.sh|uninstall.sh|bin/omac) echo locals; changed_functions "$file" "$base" >> "$names" ;;
          packages/*/core/*.ts) echo "${file##*/}" >> "$core_files" ;;
          i18n/*) echo i18n ;;
          prompts/*) echo prompts ;;
          supervise/*) echo fixtures/supervise/ ;;
        esac
      done
  if [ -s "$core_files" ]; then
    for file in $(shell_sources); do functions_naming "$file" "$core_files" 1 >> "$names"; done
  fi
  if [ -s "$names" ]; then
    found=$(mktemp)
    for file in $(shell_sources); do functions_naming "$file" "$names" 0 >> "$found"; done
    cat "$found" >> "$names"
    rm -f "$found"
    grep -rlwF -f "$names" "$OMAC_HOME/tests/run" "$FIXTURES" | while IFS= read -r file; do
      case "$file" in
        *.expected) ;;
        "$FIXTURES"/*/*) echo "fixtures/${file#"$FIXTURES"/}" ;;
        "$FIXTURES"/*) ;;
        *) changed_runner "$file" ;;
      esac
    done
  fi
  rm -f "$names" "$core_files"
}

if [ "$changed" = 1 ]; then
  filters=$(changed_filters "$filters" | sort -u | tr '\n' ' ')
  case " $filters " in
    *" all "*) filters="" ;;
    "  ") echo "tests/run.sh --changed: no fixture or check covers the changed files"; exit 0 ;;
  esac
  echo "tests/run.sh --changed: ${filters:-everything}"
fi


fixtures_refuse_leaks() {
  local gitleaks_tree fixture
  command -v gitleaks >/dev/null || { echo "gitleaks is not installed: brew install gitleaks (--update refuses samples it has not checked)"; return 1; }
  gitleaks_tree=$(mktemp -d)
  while IFS= read -r fixture; do
    selected "$fixture" || continue
    mkdir -p "$gitleaks_tree/$(dirname "${fixture#"$OMAC_HOME"/}")"
    cp "$fixture" "$gitleaks_tree/${fixture#"$OMAC_HOME"/}"
  done < <(find "$FIXTURES" -type f ! -name '*.expected' ! -name 'README*' ! -name anonymize.py)
  if ! gitleaks dir "$gitleaks_tree" --config "$OMAC_HOME/.gitleaks.toml" --no-banner --redact; then
    rm -rf "$gitleaks_tree"
    echo "gitleaks flags the samples above: run tests/fixtures/anonymize.py on them, nothing was written"
    return 1
  fi
  rm -rf "$gitleaks_tree"
}

real_sent_file="${XDG_STATE_HOME:-$HOME/.local/state}/omac/sent.tsv"
fixture_sent_lines() { awk -F'\t' 'NF >= 6 && ($2 == "one" || $2 == "two" || $2 == "agent" || $2 == "shop-12")' "$real_sent_file" 2>/dev/null | wc -l | tr -d ' '; }
fixture_sent_before=$(fixture_sent_lines)

passed=0 failed=0 written=0
if [ "$update" = 1 ]; then fixtures_refuse_leaks || exit 1; fi
run_repo_check() {
  if "$1_check"; then echo "ok   $1"; else echo "FAIL $1"; fi
}
check_fixture() {
  local fixture="$1" parser expected actual
  parser="$(basename "$(dirname "$fixture")")"
  expected="${fixture%.*}.expected"
  case "$parser" in brief|budget|claudeblocked|claudeaccount|transcript|proof|find|idle|send|models|turn|report|usage|base|github|move|worktree|loop|state|orchestrator|target|tmuxrun|hotfix|front|check|stack|deps|anomaly|commands|pr|agents|repo|tasks|stream|streamcmd|graphql|board|background|hook|locals|supervise|journal|phone|sess|interventions|feedback|credentials|prim|watch|deliver|gituser|sleep|qa|resume|secret|relay|poolconnect|scope|memory|stackname|workerevents|processes|ports|dbclone|envcheck|envproof|envsource|foldergit|projectmove|workspace|githublogin|phonelink|workerpool|doctor|computeruse|start) ;; *) echo "?    ${fixture#"$FIXTURES"/}: no parser for $parser/"; return 0 ;; esac
  actual="$("run_$parser" "$fixture" 2>&1)"
  if [ "$update" = 1 ]; then
    printf '%s\n' "$actual" > "$expected"
    echo "wrote ${expected#"$FIXTURES"/}"
  elif [ ! -f "$expected" ]; then
    echo "FAIL ${fixture#"$FIXTURES"/}: no ${expected#"$FIXTURES"/} (tests/run.sh --update writes it)"
  elif diff -u --label expected --label actual "$expected" <(printf '%s\n' "$actual"); then
    echo "ok   ${fixture#"$FIXTURES"/}"
  else
    echo "FAIL ${fixture#"$FIXTURES"/}"
  fi
}

# Each job writes to its own file, numbered in the order the results are printed.
# The jobs start longest first: the whole-repo checks, then loop/ and watch/ (the
# slowest fixtures), so none of them starts last while the other cores sit idle.
fixture_jobs=${OMAC_TEST_JOBS:-$(default_test_jobs "$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)")}
results=$(mktemp -d)
durations=$(mktemp -d)
index=0 queue_first="" queue_rest=""
if [ "$update" = 0 ] && [ "$shard_index" = 1 ]; then
  for check in i18n contracts prims locals qa prompts isolation; do
    selected "$check" || continue
    index=$((index + 1))
    queue_first="$queue_first$(printf '%05d' "$index") check $check
"
  done
fi
while IFS= read -r fixture; do
  selected "$fixture" || continue
  fixture_number=$((fixture_number + 1))
  [ $((fixture_number % shard_count + 1)) = "$shard_index" ] || continue
  index=$((index + 1))
  entry="$(printf '%05d' "$index") fixture $fixture
"
  case "${fixture#"$FIXTURES"/}" in
    loop/*|watch/*) queue_first="$queue_first$entry" ;;
    *) queue_rest="$queue_rest$entry" ;;
  esac
done < <(find "$FIXTURES" -type f ! -name '*.expected' ! -name 'README*' ! -name anonymize.py | sort)
# now_seconds: the time in seconds with decimals (perl is on macOS and Linux; bash 3.2 has no EPOCHREALTIME).
now_seconds() { perl -MTime::HiRes=time -e 'printf "%.3f", time' 2>/dev/null || date +%s; }

# run_timed_job SLOT KIND TARGET: runs the check or the fixture and notes how long it took in
# $durations/SLOT as "SECONDS<TAB>NAME" (a check is "check:NAME", a fixture its path under tests/fixtures/).
run_timed_job() {
  local slot="$1" kind="$2" target="$3" began name
  began=$(now_seconds)
  case "$kind" in
    check) run_repo_check "$target"; name="check:$target" ;;
    *) check_fixture "$target"; name="${target#"$FIXTURES"/}" ;;
  esac
  printf '%s\t%s\n' "$(awk -v began="$began" -v ended="$(now_seconds)" 'BEGIN { printf "%.1f", ended - began }')" "$name" > "$durations/$slot"
}

# report_durations: the slow folders and fixtures (over OMAC_TEST_FOLDER_BUDGET and OMAC_TEST_FIXTURE_BUDGET
# seconds, unless tests/budget.allow tolerates up to a longer time), or with --times every duration,
# longest first. A folder's time is its fixtures' sum over the jobs that ran them side by side. It only
# informs: a slow run is never a failure, the time depends on the machine.
report_durations() {
  local all
  all=$(cat "$durations"/* 2>/dev/null)
  [ -n "$all" ] || return 0
  printf '%s\n' "$all" | awk -F'\t' -v jobs="$fixture_jobs" -v fixture_budget="${OMAC_TEST_FIXTURE_BUDGET:-2}" \
    -v folder_budget="${OMAC_TEST_FOLDER_BUDGET:-20}" -v times="$times" -v allow_file="$OMAC_HOME/tests/budget.allow" '
    BEGIN {
      while ((getline line < allow_file) > 0) {
        if (line ~ /^[[:space:]]*(#|$)/) continue
        split(line, field, /[[:space:]]+/)
        tolerated[field[1]] = field[2] + 0
      }
    }
    {
      seconds[NR] = $1 + 0; name[NR] = $2
      if ($2 ~ /^check:/) next
      folder = $2; sub(/\/.*/, "", folder)
      folder_total[folder "/"] += $1
    }
    END {
      for (i = 1; i <= NR; i++) {
        limit = (name[i] ~ /^check:/) ? folder_budget : fixture_budget
        folder = name[i]; sub(/\/.*/, "", folder)
        if ((folder "/*") in tolerated && name[i] !~ /^check:/) limit = tolerated[folder "/*"]
        if (name[i] in tolerated) limit = tolerated[name[i]]
        if (times) printf "%8.1f s  %s\n", seconds[i], (name[i] ~ /^check:/ ? name[i] : "fixtures/" name[i]) | "sort -rn"
        else if (seconds[i] > limit) printf "slow %s%s: %.0f s > %s s\n", (name[i] ~ /^check:/ ? "" : "fixtures/"), name[i], seconds[i], limit | "sort"
      }
      for (folder in folder_total) {
        total = folder_total[folder] / (jobs > 0 ? jobs : 1)
        limit = (folder in tolerated) ? tolerated[folder] : folder_budget
        if (times) printf "%8.1f s  fixtures/%s (%d jobs)\n", total, folder, jobs | "sort -rn"
        else if (total > limit) printf "slow fixtures/%s: %.0f s > %s s\n", folder, total, limit | "sort"
        if (!times) printf "%8.1f s  fixtures/%s (%d jobs)\n", total, folder, jobs | "sort -rn | head -n 15 | sed \"1i slowest folders:\""
      }
    }'
}

# record_durations: this run's durations appended to the machine's test-durations.tsv in omac's state (epoch, host,
# seconds, name, jobs), the last 14 days kept, for the routine that watches the tests' time. Not in the CI.
record_durations() {
  local file="${XDG_STATE_HOME:-$HOME/.local/state}/omac/test-durations.tsv" at host
  [ -z "${CI:-}" ] && [ -d "$(dirname "$file")" ] || return 0
  at=$(date +%s); host=$(hostname -s 2>/dev/null || echo -)
  {
    awk -F'\t' -v cutoff=$((at - 14 * 86400)) '$1 >= cutoff' "$file" 2>/dev/null
    cat "$durations"/* 2>/dev/null | awk -F'\t' -v at="$at" -v host="$host" -v jobs="$fixture_jobs" 'NF == 2 { print at "\t" host "\t" $1 "\t" $2 "\t" jobs }'
  } > "$file.$$" && mv "$file.$$" "$file"
}

while read -r slot kind target; do
  [ -n "$slot" ] || continue
  while [ "$(jobs -rp | wc -l)" -ge "$fixture_jobs" ]; do sleep 0.1; done
  run_timed_job "$slot" "$kind" "$target" < /dev/null > "$results/$slot" 2>&1 &
done <<QUEUE
$queue_first$queue_rest
QUEUE
wait
all_results=$(cat "$results"/* 2>/dev/null)
read_results=$(find "$results" -type f 2>/dev/null | wc -l | tr -d ' ')
rm -rf "$results"
[ -z "$all_results" ] || printf '%s\n' "$all_results"
[ "$update" = 1 ] || { report_durations; record_durations; }
rm -rf "$durations"
# Fixtures run but no result read back: the results folder went away under the tests (a CI
# runner that emptied its temporary folder, #584), never a silent "0 passed, 0 failed".
if [ "$index" -gt 0 ] && [ "$read_results" -lt "$index" ]; then
  echo "FAIL results: $index fixtures run, $read_results results read back (was $results removed while they ran?)"
  failed=$((failed + 1))
fi
passed=$((passed + $(printf '%s\n' "$all_results" | grep -c '^ok   ')))
failed=$((failed + $(printf '%s\n' "$all_results" | grep -cE '^(FAIL|\?   )')))
written=$(printf '%s\n' "$all_results" | grep -c '^wrote ')

if [ "$update" = 0 ] && [ "$(fixture_sent_lines)" -gt "$fixture_sent_before" ]; then
  echo "FAIL sent.tsv: the tests wrote into the real $real_sent_file"; failed=$((failed + 1))
fi

if [ "$update" = 1 ]; then echo "$written .expected written: read their diff before committing"; exit 0; fi
echo "$passed passed, $failed failed"
[ "$failed" = 0 ] && [ "$passed" -gt 0 ] || exit 1
