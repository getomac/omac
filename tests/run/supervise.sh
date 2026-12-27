# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/supervise/.
# shellcheck disable=SC1090,SC2016,SC2034

# NAME.txt: one TOOL<TAB>SUBJECT per line, each decided (supervise_decide) by the default rules;
# $OMAC_HOME in a subject is this checkout. Directives: `set VAR=VALUE`, `repo` (the cwd becomes
# a fresh repo with tests/run.sh, tests/run/loop.sh and package.json committed), `edit FILE`
# (changed in it, or added).
run_supervise_decide() {
  (
    local tool subject cwd="" repo=""
    unset CLAUDE_PROJECT_DIR
    supervise_rules_local() { echo /dev/null; }
    while IFS=$'\t' read -r tool subject; do
      case "$tool" in
        ''|'#'*) continue ;;
        set) export "${subject?}"; continue ;;
        repo) repo=$(mktemp -d); mkdir -p "$repo/tests/run"; echo 'echo ok' > "$repo/tests/run.sh"; echo 'true' > "$repo/tests/run/loop.sh"; echo '{}' > "$repo/package.json"
              git -C "$repo" init -q; git -C "$repo" add -A; git -C "$repo" -c user.name=t -c user.email=t@t commit -q -m base; cwd="$repo"; continue ;;
        edit) mkdir -p "$(dirname "$repo/$subject")"; echo changed >> "$repo/$subject"; continue ;;
      esac
      printf '%s\t%s\t%s\n' "$(supervise_decide "$tool" "${subject//\$OMAC_HOME/$OMAC_HOME}" "$cwd" | cut -f1)" "$tool" "$subject"
    done < "$1"
    [ -z "$repo" ] || rm -rf "$repo"
  )
}

# A worker (#1189): joined, its task at $WORK/agent-wt held at `1 /w/shop#1` with the VPS's settings, and the Core
# stubbed: CORE_ANSWER is its answer, CORE=down makes it unreachable. What the hook sent goes to $WORK/request.
supervise_worker_setup() {
  supervise_worktrees_setup
  worker_joined() { return 0; }
  project_kv_get() { [ "$1" = worker-lease ] && [ "$PROJECT_PATH" = "$WORK/agent-wt" ] && printf '1 /w/shop#1'; }
  worker_task_settings_load() { [ "$1" != "$WORK/agent-wt" ] || OMAC_SUPERVISOR=on; }
  supervise_core_ask() {
    printf '%s\n' "$1" | jq -c '.facts.home = "OMAC_HOME" | .facts.homeReal = "OMAC_HOME" | .facts.tmp = "TMP"' > "$WORK/request"
    [ "${CORE:-up}" = up ] || return 1
    printf '%s' "${CORE_ANSWER:-}"
  }
  after() { echo "request: $(cat "$WORK/request" 2>/dev/null || echo none)"; }
}

# $WORK/main, a repo, with its worktrees $WORK/agent-wt and $WORK/other-wt.
supervise_worktrees_setup() {
  git init -q "$WORK/main"
  git -C "$WORK/main" -c user.name=t -c user.email=t@t commit -q --allow-empty -m base
  git -C "$WORK/main" worktree add -q "$WORK/agent-wt" -b agent
  git -C "$WORK/main" worktree add -q "$WORK/other-wt" -b other
}

run_supervise() {
  (
    case "$(basename "$1")" in *.txt) run_supervise_decide "$1"; return ;; esac
    INPUT="" SUPERVISOR=on RULES_LOCAL=/dev/null
    unset CLAUDE_PROJECT_DIR
    WORK=$(cd "$(mktemp -d)" && pwd -P); export WORK
    XDG_STATE_HOME=$(mktemp -d); export XDG_STATE_HOME
    . "$1"
    [ "$(type -t setup)" = function ] && setup
    supervise_rules_local() { echo "$RULES_LOCAL"; }
    OMAC_SUPERVISOR="$SUPERVISOR"
    out=$(supervise_permission <<< "$INPUT")
    { echo "answer: ${out:-none}"
      echo "log: $(tail -n +2 "$(supervise_log_file)" 2>/dev/null | cut -f4- || true)"
      [ "$(type -t after)" != function ] || after
    } | sed -e "s|$WORK|WORK|g"
    rm -rf "$XDG_STATE_HOME" "$WORK"
  )
}
