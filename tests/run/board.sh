# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/board/.
#
#   board/NAME.txt           board_act VALUEs (\t for a tab) with an empty field in the
#                            middle: each field stays at its place (#379)
#   board/takeover.txt       takeover posted to the Core: the board's ROOT N ENV AGENT TEXT in the Core's ROOT N TEXT ENV AGENT
#   board/start-env-none.txt the same, for a project whose default env (PROJECT_START_ENV) is none
#   board/start-options-no-repo.txt start-options of a project folder without a git repo (Agence): it answers, rc 0,
#                            no base to choose, git failing as it does outside a repo
#   board/commands-*.jsonl   board_commands on a task a worker runs: the transcript the Core copied here,
#                            pinned by transcripts/<session>, with no worktree here; then a remote task
#                            without its copy, and a path nobody knows (the built-ins, never an error)
#   board/transcript-*.jsonl `omac transcript PATH` (the companion's transcript tool) on a task a worker runs: its relayed
#                            copy is found and read (#1722); a remote task without its copy reads nothing
# shellcheck disable=SC1090,SC2016,SC2034

# One VALUE per line, \t for a tab: board_act with an empty field in the
# middle, the project, GitHub and the starts stubbed to print what they get.
run_board() {
  case "$1" in *transcript-*.jsonl) run_board_transcript "$1"; return ;; *.jsonl) run_board_commands "$1"; return ;; esac
  (
    project_load() { :; }
    PROJECT_ROOT=/ PROJECT_DOCKER=1 PROJECT_START_ENV=""
    case "$1" in *start-env-none.txt) PROJECT_START_ENV=none ;; esac
    phone_backends() { :; }
    board_next_domain() { echo next-none; }
    issue_act() { echo "start $1 #$2 env=$OMAC_START_ENV agent=$OMAC_START_AGENT base=$OMAC_START_BASE mode=$OMAC_START_MODE auto=$OMAC_START_AUTO change=$OMAC_START_CHANGE stack=$OMAC_START_STACK effort=$OMAC_START_EFFORT model=$OMAC_START_MODEL"; }
    front_restart() { echo "restart-front path=$1 env=$2"; }
    loop_start() { echo "loop-start $*"; }
    project_envs() { echo local; }
    project_start_env() { echo local; }
    project_issue_agents() { echo claude; }
    project_issue_agent_get() { echo claude; }
    modes_of() { echo code; }
    mode_get() { echo code; }
    mode_hint() { echo hint; }
    project_auto_plan_default() { echo off; }
    project_auto_plan_hint() { echo hint; }
    project_stack_wait_default() { echo on; }
    project_stack_wait_hint() { echo hint; }
    project_claude_effort_default() { echo high; }
    project_claude_effort_hint() { echo hint; }
    modes_claude_models() { printf '%s\n' claude-opus-5-5 opus; }
    modes_model_label() { echo Opus; }
    omac_text() { echo "$1"; }
    project_base() { echo origin/main; }
    git() { :; }
    loop_retry() { echo "loop-retry root=$1 number=$2"; }
    board_in_core() { echo "core $1 ${2//$'\t'/|}"; }
    case "$1" in *no-repo.txt)
      PROJECT_ROOT=$(mktemp -d)
      git() { return 128; }
      metiers_node() { echo '{"metiers":[{"name":"chef-de-projet","description":"d","source":"omac"}]}'; } ;;
    esac
    while IFS= read -r line; do
      printf '> %s\n' "$line"
      board_act "$(printf '%b' "$line")"
      case "$1" in *no-repo.txt) echo "rc=$?" ;; esac
    done < "$1"
  )
}

run_board_commands() {
  (
    local home
    home=$(mktemp -d); export HOME="$home" XDG_STATE_HOME="$home/state"
    mkdir -p "$home/state/omac/transcripts" "$home/state/omac/remote/w1/transcripts"
    cp "$1" "$home/state/omac/remote/w1/transcripts/s1.jsonl"
    printf '%s\n' "$home/state/omac/remote/w1/transcripts/s1.jsonl" > "$home/state/omac/transcripts/s1"
    state_remote_tasks() { printf '/work/task\t/work/root\tb\t1\tw1\t1\tl\ts1\n/work/other\t/work/root\tc\t2\tw1\t1\tl\ts2\n'; }
    transcript_find() { echo "transcript_find called on $1"; }
    local path
    for path in /work/task /work/other /work/nobody; do
      echo "> commands $path"
      board_commands "$path"; echo "exit $?"
    done
    rm -rf "$home"
  )
}

run_board_transcript() {
  (
    local home
    home=$(mktemp -d); export HOME="$home" XDG_STATE_HOME="$home/state"
    mkdir -p "$home/state/omac/transcripts" "$home/state/omac/remote/w1/transcripts"
    cp "$1" "$home/state/omac/remote/w1/transcripts/s1.jsonl"
    printf '%s\n' "$home/state/omac/remote/w1/transcripts/s1.jsonl" > "$home/state/omac/transcripts/s1"
    state_remote_tasks() { printf '/work/task\t/work/root\tb\t1\tw1\t1\tl\ts1\n/work/other\t/work/root\tc\t2\tw1\t1\tl\ts2\n'; }
    echo "> transcript /work/task"
    cmd_transcript /work/task | jq -c '{source, relayed: (.file | endswith("/remote/w1/transcripts/s1.jsonl")), messages: [.messages[] | {role, text}]}'
    echo "> find /work/other"
    hooks_first OMAC_HOOKS_TRANSCRIPT /work/other; echo "exit $?"
    rm -rf "$home"
  )
}
