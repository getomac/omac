# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/budget/.
#
#   budget/NAME.txt          « Wait for enough budget » (packages/agents/lib/budget.sh), no network, no model: a script
#                            of shell lines run on a sandbox (the clock is NOW=1760000000, the project
#                            `$ROOT`, its issue 1 `first`, 2 `second`), with usage ID SESSION% WEEKLY%
#                            AGE_SECONDS [RESET_EPOCH], issue N TITLE, running N AGENT, tick,
#                            shown: what each line prints
# shellcheck disable=SC1090,SC2016,SC2034

run_budget() {
  (
    local home line
    home=$(project_realpath "$(mktemp -d)")
    HOME="$home"; XDG_STATE_HOME="$home/state"; OMAC_USAGE_DIR="$home/usage"; OMAC_LANG=en
    OMAC_CLAUDE_DEFAULT_DIR="$home/claude"; unset CLAUDE_CONFIG_DIR
    export HOME XDG_STATE_HOME OMAC_USAGE_DIR OMAC_LANG OMAC_CLAUDE_DEFAULT_DIR
    local ROOT="$home/proj" NOW=1760000000 AGENT=claude
    mkdir -p "$ROOT" "$OMAC_USAGE_DIR" "$home/claude/projects/p"
    fixture_files_as_state
    printf 'root\tissue\tmain\tagent\tpath\n' > "$(state_file tasks.tsv)"
    : > "$home/worktrees"
    printf '1\tfirst\n2\tsecond\n3\tthird\n' > "$(issue_cache "$ROOT")"
    date() { if [ "${1:-}" = +%s ]; then echo "$NOW"; else command date "$@"; fi; }
    notify() { echo "  notify: $2"; }
    project_load() { :; }
    project_claude_dir() { :; }
    budget_agent() { printf '%s' "$AGENT"; }
    mode_get() { echo plan-code; }
    budget_models() { echo test-model; }
    issue_worktree() { awk -v n="$1" '$1 == n { print $2; exit }' "$home/worktrees"; }
    board_issue() {
      local root number env agent base mode chrome auto budget change
      board_fields "$2" root number env agent base mode chrome auto budget change
      echo "  start #$number"
      OMAC_START_ENV="$env" OMAC_START_AGENT="$agent" OMAC_START_BASE="$base" OMAC_START_MODE="$mode" OMAC_START_AUTO="$auto" \
        budget_gate "$root" "$number" "${agent:-$AGENT}" "${mode:-plan-code}" || return 0
      printf '%s %s\n' "$number" "$root/wt-$number" >> "$home/worktrees"
      echo "  started #$number"
      [ "${SHOW_OPTIONS:-}" != 1 ] || printf 'env=%s agent=%s base=%s mode=%s chrome=%s auto=%s\n' "$env" "$agent" "$base" "$mode" "$chrome" "$auto" >> "$home/started-options"
    }
    usage() {
      local reset="" age="${4:-0}"
      [ -z "${5:-}" ] || reset=$(jq -rn --argjson r "$5" '$r | todate')
      jq -nc --arg id "$1" --argjson s "$2" --argjson w "$3" --argjson fetched $(( (NOW - age) * 1000 )) --arg reset "$reset" \
        '{id: $id, name: $id, ready: true, limitsFetchedAt: $fetched, limitsStale: false, limits: [
          {label: "Session (5-hour)", percent: ($s / 100), resetsAt: $reset}, {label: "Weekly (7-day)", percent: ($w / 100), resetsAt: "2025-10-16T00:00:00Z"}]}' > "$OMAC_USAGE_DIR/$1.json"
    }
    issue() { awk -F'\t' -v n="$1" -v title="$2" -v OFS='\t' '$1 == n { $2 = title } { print }' "$(issue_cache "$ROOT")" | state_write "$(issue_cache "$ROOT")"; }
    running() { printf '%s\t%s\t0\t%s\t%s\n' "$ROOT" "$1" "$2" "$home/wt-$1" >> "$(state_file tasks.tsv)"; }
    stopped() { printf 'root\tissue\tmain\tagent\tpath\n' > "$(state_file tasks.tsv)"; }
    tick() { budget_tick; }
    shown() { budget_eval "$ROOT" "$1" "${2:-$AGENT}" "${3:-plan-code}" | jq -c '{state, vars, retryAt, margins: [.windows[] | {kind, percent, reserved, margin}]}'; }
    budget() { cmd_budget "$1" "$2" "${@:3}" --project "$ROOT"; }
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      printf '> %s\n' "$line"
      eval "$line"
    done < "$1"
    rm -rf "$home"
  ) 2>&1 | sed 's/[[:blank:]]*$//'
}
