# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/claudeblocked/.
#
#   claudeblocked/NAME.tsv   usage-warnings.tsv with two projects, `shop` on the default Claude account and
#                            `perso` on its own folder: usage_blocked, issue agent pick and state_queue for
#                            Claude, then usage_blocked without a project. A third project, `blog`, is on the default
#                            account too. pool-NAME.tsv: the same with the default account alone as the global pool
#                            (OMAC_AGENT_POOL), its record at 100 %. The queue counts the Core's pool calls: as many
#                            whatever the number of projects (#1655)
# shellcheck disable=SC1090,SC2016,SC2034

run_claudeblocked() {
  (
    local home project
    home=$(mktemp -d)
    HOME="$home"; XDG_STATE_HOME="$home/state"; OMAC_HOME="$home/omac"; export HOME XDG_STATE_HOME OMAC_HOME
    fixture_core "$OMAC_HOME"
    unset CLAUDE_CONFIG_DIR OMAC_USAGE_STOP OMAC_AGENT_POOL
    omac_text() { shift; printf '%s' "$*"; }
    mkdir -p "$home/dev/shop" "$home/dev/perso" "$home/dev/blog"
    fixture_project shop "$home/dev/shop"
    fixture_project perso "$home/dev/perso" "PROJECT_CLAUDE_CONFIG_DIR=$HOME/.claude-perso"
    fixture_project blog "$home/dev/blog"
    for project in shop perso blog; do git init -q "$home/dev/$project"; done
    mkdir -p "$(dirname "$(state_file usage-warnings.tsv)")"; cp "$1" "$(state_file usage-warnings.tsv)"
    case "${1##*/}" in pool-*)
      export OMAC_AGENT_POOL="claude:"
      mkdir -p "$(usage_dir)"
      printf '{"id":"claude","limits":[{"label":"Session","percent":1,"resetsAt":"2099-10-22T18:00:00Z"}]}\n' > "$(usage_dir)/claude.json" ;;
    esac
    claude_accounts | sed "s|$home|~|"
    project_agents() { printf 'claude\n'; }
    project_paths() { printf 'declared\t%s\n' "$home/dev/shop" "$home/dev/perso" "$home/dev/blog"; }
    printf 'project\troot\tmain\tstage\tagent\n' > "$(state_file tasks.tsv)"
    printf 'project\troot\tnumber\ttitle\tnext\nshop\t%s\t1\tfirst\t1\nperso\t%s\t2\tsecond\t1\nblog\t%s\t3\tthird\t1\n' "$home/dev/shop" "$home/dev/perso" "$home/dev/blog" > "$(state_file backlog.tsv)"
    fixture_seed
    for project in shop perso blog; do
      PROJECT_PATH="$home/dev/$project"
      project_agent_set claude
      project_issue_agent_set claude
      printf 'claude %s: %s\n' "$project" "$(usage_blocked "$PROJECT_PATH")"
      printf 'start %s: %s\n' "$project" "$(OMAC_BOARD=1 PROJECT_AGENT_TEMPLATE=plan-code project_agent_pick)"
    done
    eval "$(declare -f pool_call | sed '1s/pool_call/pool_call_counted/')"
    pool_call() { printf '%s\n' "$1" >> "$home/pool-calls"; pool_call_counted "$@"; }
    : > "$home/pool-calls"
    state_queue
    printf 'queue pool calls: %s\n' "$(wc -l < "$home/pool-calls" | tr -d ' ')"
    state_rows queue | awk -F'\t' 'NR > 1 { print "queue " $1 ": " $9 }'
    printf 'any: %s\n' "$(usage_blocked)"
    rm -rf "$home"
  ) 2>&1 | sed 's/[[:blank:]]*$//'
}
