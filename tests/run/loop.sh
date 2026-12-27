# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/loop/.
#
#   loop/NAME.txt            a script played on omac loop (packages/code/lib/loop.sh) in a
#                            throwaway state dir, git, gh and the agents
#                            stubbed: start ARGS, task N k=v… (what the
#                            cockpit says of its worktree; ahead defaults to 1,
#                            dirty and upstream to 0), world K=V (
#                            ORCH, PULL_RC, PULL_WHY (+ for a space), CHECKS_RC, MERGE_RC, GITHUB: 0 when omac cannot deliver, not a GitHub project), time +S,
#                            tick, github AGE (GitHub was last read AGE s ago), pr N open|merged|closed (what the
#                            snapshot says of PR N), tests N [pass] (its
#                            report says tests failed, or passed; notes prints each row's notified column), untask N, close N (GitHub
#                            was read after N left the open issues), approve N, retry N, requeue N (START_RC in world: the start's
#                            exit code, WORKED: why its worktree may not go, + for a space), begin N (an issue
#                            started outside loop start: loop_autopilot_enroll; batch N, a batch's PR opened with batch-review on: loop_batch_enroll; begin N on|off, the Start's switch, off when absent; merges prints each row's merge column), say N (the user wrote to its
#                            agent) and autopilot N (given back), feedback N TEXT and hold N TEXT
#                            (the reviewer's calls), world BASE=… PR_BASE=… DIFF=a,b, qa N ROUTE (a QA
#                            verdict stored now, QA_RC and QA_LOST in world; LOOP_TEST_FULL=1: this server is full, #1203; OMAC_WORKERS=on LOOP_TEST_WORKER=mac: a worker with room, #1204); issue 4 is only known
#                            to gh (not in the backlog); prints the loop's
#                            actions and its status after each tick
#                            (the recap of an autopilot merge runs for real, its Core and gh stubbed)
#                            pool ENTRY;ENTRY (the subscription pool, OMAC_AGENT_POOL) and window ID PERCENT
#                            (an account's usage record, one session window) feed the pool's choice
#                            race A | B delays A's state_put while B runs;
#                            time +S moves the clock on, time =S sets it (a script of several scenarios starts each at 1000)
#                            row N k=v… (the loop's row of N set as loop_update does, its path N's worktree: a script starts
#                            at the step it tests), rows, pin N, place N next, next, backlog inspect
#                            brief N (issue_start_agent on N's worktree, its blocks stubbed: the start prompt written),
#                            concurrent loop and Next edits.
#                            repos ROLE… (#1526): proj becomes the main repo of the project folder acme (label proj), each
#                            ROLE another repo of it (acme/dev/ROLE, issues 1 and 2 of its own); in ROLE|main: the lines
#                            after it act on that repo; ids: each repo's project_id; issues: the backlog, repo by repo.
# shellcheck disable=SC1090,SC2016,SC2034

run_loop() {
  (
    local home line cmd rest key value n file
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME
    mkdir -p "$home/tasks"
    mkdir -p "$home/proj"
    local root="$home/proj" NOW=1000 ORCH="" QA_RC=0 QA_LOST=0 PULL_RC=0 PULL_WHY="" CHECKS_RC=0 MERGE_RC=0 CLEAN_RC=0 GITHUB=1 github_repo=""
    local loop_test_root="$root" available="" loop_core_on="" core_db=""
    # One node for the fixture's whole Core (tests/loop-core.ts): its state_put, its loop's ticks and the rows written below.
    mkfifo "$home/core-requests" "$home/core-answers"
    LOOP_CORE_TEMPLATE="$TESTS_TMP/loop-omac.db" OMAC_SERVE_BIN="$home/loop-omac" OMAC_SERVE_STATE="$(state_dir)" OMAC_SERVE_TOKEN_FILE="$home/token" \
      node --disable-warning=ExperimentalWarning "$CHECKOUT_PACKAGES/../tests/loop-core.ts" "$home/core-requests" "$home/core-answers" &
    exec 7> "$home/core-requests" 8< "$home/core-answers"
    loop_core_on=1 core_db=$(state_file omac.db)
    # loop_core OP OUT ARG…: a request to that node; what it prints goes to OUT, to stdout for -. While it runs, the
    # actions of a pass are served here (run_loop_call). A command raced in the background (RACING) has a node of its own.
    loop_core() {
      local op="$1" out="$2" answer="" field request printed=""; shift 2
      [ "$out" != - ] || { out="$home/core-out"; printed=1; : > "$out"; }
      if [ -n "${RACING:-}" ] || [ -z "${loop_core_on:-}" ]; then
        OMAC_SERVE_BIN="$home/loop-omac" OMAC_SERVE_STATE="$(state_dir)" OMAC_SERVE_TOKEN_FILE="$home/token" \
          core_node_original "$CHECKOUT_PACKAGES/../tests/loop-core.ts" --once "$op" "$out" "$@"; answer=$?
      else
        request="$op"$'\t'"$out"
        for field in "$@"; do request="$request"$'\t'"$field"; done
        printf '%s\n' "$request" >&7
        while read -r answer <&8; do
          case "$answer" in "call "*) run_loop_call "${answer#call }" ;; *) break ;; esac
        done
      fi
      [ -z "$printed" ] || cat "$out"
      return "${answer:-1}"
    }
    # run_loop_call CALL: an omac command of the pass (loop-omac) run in a subshell of this shell, as that script would
    # in a bash of its own: its arguments, environment, directory and stdin from the files CALL.*, its output and exit code left beside them.
    run_loop_call() {
      local call="$1"
      (
        set +eu; set +o pipefail
        loop_core_on=""
        while IFS= read -r -d '' pair; do
          name=${pair%%=*}
          case "$name" in ''|*[!A-Za-z0-9_]*) continue ;; esac
          [ -n "${!name+x}" ] || export "$pair"
        done < "$call.env"
        export LOOP_SERVED=1
        set --
        while IFS= read -r -d '' pair; do set -- "$@" "$pair"; done < "$call.args"
        IFS= read -r pair < "$call.cwd"; cd "$pair" || exit 1
        case "$1" in
          notify) shift; if [ "$1" = --phone ]; then shift; phone_notify "$@"; else notify "$@"; fi >> "$home/said" ;;
          prompts) shift; cmd_prompts "$@" ;;
          *) [ "$1" = prim ] && shift; cmd_prim "$@" 2>> "$home/said" ;;
        esac
      ) < "$call.in" > "$call.out" 2> "$call.err"
      echo "$?" > "$call.done"
    }
    eval "$(declare -f core_node | sed '1s/core_node/core_node_original/')"
    core_node() {
      local rc rest
      if [ "$1" != put.ts ] || [ -z "${loop_core_on:-}" ] || [ -n "${RACING:-}" ]; then core_node_original "$@"; return; fi
      IFS= read -r -d '' rest || true; printf '%s' "$rest" > "$home/put-input"
      loop_core put "$home/put-error" "$2" "$3" "$home/put-input"; rc=$?
      [ "$rc" = 0 ] || { cat "$home/put-error" >&2; rm -f "$home/put-error"; }
      return "$rc"
    }
    PROJECT_ROOT=$root PROJECT_LABEL=proj
    loop_now() { echo "$NOW"; }
    watch_core_schedules() { return 0; }
    printf '1\tfirst\n2\tsecond\n3\tthird\n' > "$(issue_cache "$root")"
    issue_list() {
      if [ "${1:-}" = --fresh ]; then printf '1\tfirst\n2\tsecond\n3\tthird\n4\tfourth\n' > "$(issue_cache "$loop_test_root")"; fi
      cat "$(issue_cache "$loop_test_root")"
    }
    state_gh_projects() { local one; for one in ${loop_test_roots:-$loop_test_root}; do printf '%s\tproj\n' "$one"; done; }
    gh_login() { echo tester; }
    gh() {
      case "$*" in
        'issue view 4 --json state'*) echo OPEN ;;
        'issue view 5 --json state'*) echo CLOSED ;;
        'issue view 4 --json title'*) echo fourth ;;
        'pr comment'*) cat >/dev/null ;;
        *) return 1 ;;
      esac
    }
    eval "$(declare -f state_put | sed '1s/state_put/state_put_original/')"
    state_put() {
      local input rc
      if [ -n "${SLOW_WRITE:-}" ] && [ "$1" = "${SLOW_DOMAIN:-}" ]; then
        input=$(mktemp "$home/put.XXXXXX") || return 1
        cat > "$input"
        touch "$home/writing"; wait_for "the other command to run or wait" test -e "$home/released"
        state_put_original "$@" < "$input"; rc=$?
        rm -f "$input"
        return "$rc"
      fi
      state_put_original "$@"
    }
    notify() { echo "  notify: $1 | $2"; }
    phone_notify() { [ "$1" = blocked ] && echo "  phone: $2 | $3 | ${4//$home/<home>}"; return 0; }
    user_card() { echo "  card: $3 | $4 | $5"; }
    # The start is the Core's (packages/code/core/loopPass.ts): its start flow reaches issue-start with the row's choices.
    prim_issue_start() {
      local choices=""
      [ "$3$4$6" = --- ] || choices=" env=$3 agent=$4 mode=$6"
      [ "${START_RC:-0}" = 0 ] || { echo "  start #$2 refused" >&2; prim_refuse "refused"; return; }
      [ "$1" = "$home/proj" ] || choices="$choices in $(basename "$1")"
      echo "  start #$2${OMAC_START_HANDOFF:+ with handoff}$choices" >&2; prim_done '{}'
    }
    loop_requeue_unworked() { [ -z "${WORKED:-}" ] || { echo "${WORKED//+/ }"; return 1; }; }
    project_worktree_drop() { rm -rf "$1"; }
    loop_do_merged() { [ "${UNMERGED:-0}" != 1 ]; }
    loop_do_feedback() { echo "  feedback $(basename "$1"): $(printf '%s' "$2" | head -c 50)"; }
    # The merge, the pull, the clean up and the work sent back are the Core's (packages/code/core/loopPass.ts): its flows reach these primitives.
    prim_feedback_text() { prim_done "$(jq -nc --arg t "${2:-}" '{text: $t}')"; }
    prim_agent_prompt() { echo "  feedback $(basename "$1"): $(printf '%s' "${2#\[omac\] }" | head -c 50)" >&2; prim_done '{}'; }
    # The delivery is the Core's (packages/code/core/loopPass.ts): the request it leaves for the server, for a project whose repo omac.db has.
    run_loop_github() {
      [ "$GITHUB" != "$github_repo" ] || return 0
      github_repo=$GITHUB
      loop_core repos - "$core_db" "$root" "$GITHUB"
    }
    # The loop's summary, posted by the Core in the inbox: printed, then archived away.
    run_loop_inbox() { loop_core inbox "$home/said" "$core_db"; }
    run_loop_delivered() {
      local request
      for request in "$(state_dir)"/deliver/*.request; do
        [ -f "$request" ] || continue
        echo "  deliver $(basename "$(cut -f1 "$request")")"; rm -f "$request"
      done
    }
    prim_pr_merge() {
      echo "  merge PR #$2" >&2
      case "$MERGE_RC" in
        0) prim_done "{\"number\":$2,\"merged\":true}" ;; 6) prim_done "{\"number\":$2,\"merged\":false,\"requested\":true}" ;;
        7) prim_refuse "head moved: PR #$2 changed since it was validated" ;; *) prim_refuse "not mergeable: blocked" ;;
      esac
    }
    prim_pull() {
      echo "  pull" >&2
      case "$PULL_RC" in
        0) prim_done '{"pulled":true}' ;; 3) prim_fail "$(printf '%s' "${PULL_WHY//+/ }" | sed 's/^git pull: //')" "git pull failed" ;;
        *) prim_done "$(jq -nc --arg why "${PULL_WHY//+/ }" '{pulled: false, why: $why}')" ;;
      esac
    }
    # The checks are the Core's (packages/code/core/loopPass.ts): it runs what the project declares.
    loop_checks() { printf '%s\n' "printf '  checks\\n' >> $(printf %q "$home/said"); exit $CHECKS_RC"; }
    prim_worktree_remove() { echo "  clean $(basename "$1")" >&2; [ "$CLEAN_RC" = 0 ] && prim_done '{}' || prim_refuse "it has uncommitted changes"; }
    update_restart() { echo "  restart watch and serve"; }
    loop_do_diffstat() { echo "1 file changed"; }
    loop_do_review() { [ -n "$ORCH" ] || return 1; [ "$ORCH" != restarting ] || return 2; echo "  review dossier: review $3"; }
    sess_agent_send() { echo "  sent to $(basename "$1"): $(printf '%s' "$2" | head -1)"; }
    orchestrator_wake_asleep() { echo "  woke the orchestrator of $(basename "$1")"; }
    loop_do_qa() { echo "  qa run #$2"; [ "$QA_RC" != 1 ] || echo "the front did not answer" > "$(loop_qa_why_file "$1" "$2")"; return "$QA_RC"; }
    loop_do_qa_lost() { [ "$QA_LOST" = 1 ]; }
    loop_is_omac() { [ "${OMAC_PROJECT:-}" = "$1" ]; }
    loop_qa_default() { echo "${QA:-off}"; }
    loop_project_base() { echo "${BASE:-main}"; }
    loop_pr_base() { echo "${PR_BASE:-main}"; }
    loop_diff_files() { printf '%s\n' "${DIFF:-src/app.ts}" | tr ',' '\n'; }
    # The pass is the Core's (packages/code/core/loopPass.ts): its actions reach this shell's stubs through an omac (loop-omac)
    # that hands them to this shell (run_loop_call: no bash to start, no 1 MB of functions to read again), or, for a pass
    # raced in the background, sources what the shell held at its tick (run_loop_env); what they say is printed in the
    # order they said it.
    {
      printf '#!/bin/bash\n'
      printf 'if [ -n "${LOOP_CALLS:-}" ] && [ -z "${LOOP_SERVED:-}" ]; then\n'
      printf '  call=%q/call.$$.$RANDOM\n' "$home"
      printf '  printf "%%s\\0" "$@" > "$call.args"; env -0 > "$call.env"; printf "%%s\\n" "$PWD" > "$call.cwd"; cat > "$call.in"; mkfifo "$call.done"\n'
      printf '  printf "call %%s\\n" "$call" > "$LOOP_CALLS"\n'
      printf '  read -r rc < "$call.done"; [ ! -s "$call.out" ] || cat "$call.out"; [ ! -s "$call.err" ] || cat "$call.err" >&2; exit "${rc:-1}"\n'
      printf 'fi\n'
      printf '[ -z "${LOOP_SERVED:-}" ] || { echo "loop-omac: an omac run by an action of the pass, which tests/run/loop.sh does not serve" >&2; exit 1; }\n'
      printf '. %q 2>/dev/null\n' "$home/loop-env.sh"
      printf 'if [ -n "${SLOW_WRITE:-}" ]; then : > %q; wait_for "the other command to run or wait" test -e %q; fi\n' "$home/writing" "$home/released"
      printf 'case "$1" in\n'
      printf '  notify) shift; if [ "$1" = --phone ]; then shift; phone_notify "$@"; else notify "$@"; fi >> %q ;;\n' "$home/said"
      printf '  prompts) shift; cmd_prompts "$@" ;;\n'
      printf '  *) [ "$1" = prim ] && shift; cmd_prim "$@" 2>> %q ;;\n' "$home/said"
      printf 'esac\n'
    } > "$home/loop-omac"
    chmod +x "$home/loop-omac"
    # run_loop_env: this shell's variables and functions, for an omac of the pass run in a bash of its own (loop-omac): the
    # actions of a command raced in the background, or an omac an action itself runs.
    run_loop_env() {
      local name fixed
      fixed=" $(readonly -p | sed -n 's/^declare -[a-zA-Z]* \([A-Za-z_][A-Za-z0-9_]*\).*/\1/p' | tr '\n' ' ') "
      { for name in $(compgen -v); do
          case "$name" in BASH*|FUNCNAME|GROUPS|PIPESTATUS|DIRSTACK|SHELLOPTS|SHLVL|RANDOM|SRANDOM|SECONDS|LINENO|HISTCMD|EPOCHSECONDS|EPOCHREALTIME|COLUMNS|LINES|IFS|OPTIND|OPTARG|OPTERR|PWD|OLDPWD|_|name|fixed|loop_core_on) continue ;; esac
          case "$fixed" in *" $name "*) continue ;; esac
          declare -p "$name" 2>/dev/null
        done
        declare -f; } > "$home/loop-env.sh"
    }
    loop_tick() {
      [ -z "${RACING:-}" ] || run_loop_env
      : > "$home/said"
      if [ -n "${RACING:-}" ]; then env -0; else LOOP_CALLS="$home/core-answers" env -0; fi > "$home/pass-env"
      loop_core pass "$home/said" "$NOW" "$home/pass-env"
      run_loop_inbox
      run_loop_delivered >> "$home/said"
      cat "$home/said"
    }
    run_loop_tasks() {
      local files=()
      for file in "$home"/tasks/*; do [ -f "$file" ] && files[${#files[@]}]=$file; done
      { printf 'root\tissue\tmain\tstage\tagent_status\tsince\treport\tasks\theld\tpr\tci\tmergeable\tupstream\thead\tpr_head\tahead\tdirty\treview\tdraft\tpath\torchestrator\n'
        [ ${#files[@]} = 0 ] || awk -F= -v root="$root" -v home="$home" '
          function row(   i) {
            printf "%s\t%s\t%s", root, n, ("main" in v) ? v["main"] : "0"
            for (i = 1; i <= 16; i++) printf "\t%s", (k[i] in v) ? v[k[i]] : (k[i] in d ? d[k[i]] : "-")
            printf "\t%s/w/%s-issue\t%s\n", home, n, ("orchestrator" in v) ? v["orchestrator"] : "0"
          }
          BEGIN { split("stage agent_status since report asks held pr ci mergeable upstream head pr_head ahead dirty review draft", k, " ")
                  d["stage"] = "working"; d["agent_status"] = "working"; d["since"] = "0"; d["upstream"] = "0"; d["head"] = "abc"; d["pr_head"] = "abc"; d["ahead"] = "1"; d["dirty"] = "0" }
          FNR == 1 { if (n != "") row(); split("", v); n = FILENAME; sub(/.*\//, "", n) }
          { v[$1] = substr($0, length($1) + 2) }
          END { if (n != "") row() }' "${files[@]}"
      } | state_put tasks
    }
    qa_head() { local found; found=$(awk -F= '$1 == "head" { print $2 }' "$home/tasks/$1" 2>/dev/null | tail -1); echo "${found:-abc}"; }
    run_loop_line() {
      local line="$1" cmd rest first second pid tries slow_file
      cmd="${line%% *}"; rest="${line#"$cmd"}"; rest="${rest# }"
      case "$cmd" in
        race)
          first="${rest%% | *}"; second="${rest#* | }"
          rm -f "$home/writing" "$home/released"
          case "$first" in backlog) slow_file=$(board_next_domain) ;; *) slow_file=loop ;; esac
          (SLOW_WRITE=1 SLOW_DOMAIN="$slow_file" RACING=1; run_loop_line "$first") > "$home/race-output" 2>&1 &
          pid=$!; tries=0
          while [ ! -f "$home/writing" ] && kill -0 "$pid" 2>/dev/null && [ "$tries" -lt 100 ]; do sleep 0.05; tries=$((tries + 1)); done
          [ -f "$home/writing" ] || echo "race: first writer never reached state_write"
          sleep() { : > "$home/released"; command sleep 0.05; }
          run_loop_line "$second"
          unset -f sleep
          : > "$home/released"
          wait "$pid"
          cat "$home/race-output" ;;
        merges) loop_rows | awk -F'\t' '{ print "#" $3 " merge=" $12 }' ;;
        rows) loop_rows | awk -F'\t' '{ print "#" $3 " " $5 " stopped=" $13 }' ;;
        notes) loop_rows | awk -F'\t' '{ print "#" $3 " " $5 " notified=" $14 }' ;;
        waits) loop_rows | awk -F'\t' '{ print "#" $3 " " $5 " since=" $10 " wait=" $19 }' ;;
        pin) cmd_prim next "$root" "$rest" toggle; echo "rc $?" ;;
        place) cmd_prim next "$root" "${rest%% *}" add; echo "rc $?" ;;
        next) state_rows "$(board_next_domain)" | awk 'NF' ;;
        backlog) state_backlog ;;
        start) mkdir -p "$home"/w/{1,2,3,4}-issue
               # shellcheck disable=SC2086
               loop_start $rest ;;
        task) n="${rest%% *}"; touch "$home/tasks/$n"
              # shellcheck disable=SC2162
              read -a pairs <<< "${rest#"$n"}"
              for pair in "${pairs[@]}"; do key="${pair%%=*}"; grep -v "^$key=" "$home/tasks/$n" > "$home/tasks/$n.tmp"; mv "$home/tasks/$n.tmp" "$home/tasks/$n"; echo "$pair" >> "$home/tasks/$n"; done ;;
        row) n="${rest%% *}"; set -- path "$home/w/$n-issue"; mkdir -p "$home/w/$n-issue"
             # shellcheck disable=SC2162
             read -a pairs <<< "${rest#"$n"}"
             for pair in "${pairs[@]}"; do set -- "$@" "${pair%%=*}" "${pair#*=}"; done
             loop_update "$root" "$n" "$@" ;;
        untask) rm -f "$home/tasks/$rest" ;;
        github) printf 'project\troot\trepo\tuser\tupdated\terror\tissues_at\nproj\t%s\to/r\tu\t%s\t\t%s\n' "$root" "$((NOW - rest))" "$((NOW - rest))" > "$(state_file github.tsv)" ;;
        pr) loop_core pr - "$core_db" "$root" "${rest%% *}" "${rest#* }" ;;
        close) grep -v "^$rest"$'\t' "$(issue_cache "$root")" > "$home/issues.tmp"; mv "$home/issues.tmp" "$(issue_cache "$root")"
               printf 'project\troot\trepo\tuser\tupdated\terror\tissues_at\nproj\t%s\to/r\tu\t%s\t\t%s\n' "$root" "$NOW" "$NOW" > "$(state_file github.tsv)" ;;
        world) for pair in $rest; do key="${pair%%=*}"; value="${pair#*=}"; printf -v "$key" '%s' "$value"; done
               export OMAC_PROJECT OMAC_QA_DRY_RUN LOOP_TEST_FULL LOOP_TEST_WORKER OMAC_WORKERS ;;
        available) project_agents() { printf '%s\n' "$available"; }; available="$rest" ;;
        usage) printf 'id\tname\tlabel\tpercent\tresets\trunning\n%s\tQuota\tSession\t100\t-\t0\n' "$rest" > "$(state_file usage-warnings.tsv)" ;;
        pool) OMAC_AGENT_POOL="${rest//;/$'\n'}"; export OMAC_AGENT_POOL
              claude_account_ready() { return 0; }; claude_signed_in() { return 0; }
              project_agents() { printf 'claude\n'; } ;;
        window) OMAC_USAGE_DIR="$home/usage"; export OMAC_USAGE_DIR; mkdir -p "$OMAC_USAGE_DIR"
                jq -nc --arg id "${rest%% *}" --argjson percent "${rest#* }" '{id: $id, limits: [{label: "Session (5-hour)", percent: ($percent / 100), resetsAt: "2099-01-01T00:00:00Z"}]}' > "$OMAC_USAGE_DIR/${rest%% *}.json" ;;
        agent) PROJECT_PATH="$root"; project_issue_agent_set "$rest"
               project_agents() { printf 'claude\n'; } ;;
        time) case "$rest" in =*) NOW=${rest#=} ;; *) NOW=$((NOW + ${rest#+})) ;; esac ;;
        tests) value=false; [ "${rest#* }" = pass ] && value=true
               printf '{"tests":{"ok":%s}}' "$value" > "$(proof_dir "$home/w/${rest%% *}-issue")/report.json" ;;
        tick) run_loop_tasks; run_loop_github; loop_tick
              [ -n "${RACING:-}" ] || loop_status "$root" | while IFS= read -r line; do printf '= %s\n' "$line"; done ;;
        contract) n="${rest%% *}"
            printf 'stage\troot\tpath\tissue\nworking\t%s\t%s\t%s\n' "$root" "$home/w/$n-issue" "$n" | core_node put.ts tasks "$(state_dir)"
            printf '[{"id":"c1","criterion":"the form saves","how":"submit it"},{"id":"c2","criterion":"the list shows it","how":"curl the list"}]' \
              | core_node "$OMAC_HOME/packages/code/core/contract.ts" "$(state_dir)" "$home/w/$n-issue" write "$home/acceptance-$n.json"
            printf '{"answer":"agree","missing":[],"wrong":[],"summary":"ok"}' \
              | core_node "$OMAC_HOME/packages/code/core/contract.ts" "$(state_dir)" "$home/w/$n-issue" answer | head -1 | sed 's/^/  contract: /' ;;
        qa) n="${rest%% *}"
            if [ "${rest#* }" = pass ] && [ -f "$home/acceptance-$n.json" ]; then
              cmd_qa verdict "$home/w/$n-issue" - <<< "{\"number\":$n,\"verdict\":\"fixed\",\"confidence\":\"high\",\"criteria\":[{\"id\":\"c1\",\"criterion\":\"the form saves\",\"status\":\"ok\",\"proof\":\"saved\"},{\"id\":\"c2\",\"criterion\":\"the list shows it\",\"status\":\"ok\",\"proof\":\"listed\"}],\"proofs\":[],\"question\":\"\",\"summary\":\"pass\"}" | sed 's/^/  verdict: /'
              loop_core qa-head - "$core_db" "$home/w/$n-issue" "$(qa_head "$n")"
              echo "  contract passes: $(jq -c 'map(.passes)' "$home/acceptance-$n.json")"
              return 0
            fi
            loop_core qa - "$core_db" "$home/w/$n-issue" "$n" "${rest#* }" "$NOW" "$(qa_head "$n")" ;;
        approve) loop_approve "$home/w/$rest-issue" ;;
        begin) set -- $rest; mkdir -p "$home/w/$1-issue"; loop_autopilot_enroll "$root" "$1" "started by hand" "$home/w/$1-issue" "${2:-}" ;;
        batch) mkdir -p "$home/w/$rest-issue"; loop_batch_enroll "$root" "$rest" "batch" "$home/w/$rest-issue"; echo "rc $?" ;;
        feedback) loop_feedback "$home/w/${rest%% *}-issue" "${rest#* }" ;;
        hold) loop_hold "$home/w/${rest%% *}-issue" "${rest#* }" ;;
        say) loop_takeover "$home/w/$rest-issue" ;;
        autopilot) loop_give_autopilot "$root" "$rest" ;;
        retry) loop_retry "$root" "$rest" ;;
        requeue) loop_requeue "$root" "$rest"; echo "rc $?"; [ -d "$home/w/$rest-issue" ] || echo "  no worktree" ;;
        legacy) state_rows loop | cut -f1-16 | state_put loop ;;
        repos) loop_test_roots="$home/proj"
               { printf '%s\tproj\n@repo\t%s\t%s\tproj\t\n' "$home/acme" "$home/acme" "$home/proj"
                 for value in $rest; do
                   mkdir -p "$home/acme/dev/$value"; loop_test_roots="$loop_test_roots $home/acme/dev/$value"
                   printf '1\tfirst of %s\n2\tsecond of %s\n' "$value" "$value" > "$(issue_cache "$home/acme/dev/$value")"
                   printf '@repo\t%s\t%s\t%s\t-%s\n' "$home/acme" "$home/acme/dev/$value" "$value" "$value"
                 done; } > "$(project_settings_file)"
               mkdir -p "$home/acme" ;;
        in) if [ "$rest" = main ]; then root="$home/proj"; else root="$home/acme/dev/$rest"; fi
            loop_test_root="$root"; project_load "$root" >/dev/null 2>&1 ;;
        ids) for value in $loop_test_roots; do printf '%s: %s, label %s\n' "${value#"$home"/}" "$(project_id "$value")" "$(project_load "$value" >/dev/null 2>&1; printf '%s, agent %s, companion %s' "$PROJECT_LABEL" "$(project_agent_base_name)" "${PROJECT_ORCHESTRATOR:--}")"; done ;;
        issues) state_rows backlog | awk -F'\t' -v home="$home/" 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
                  { r = $c["root"]; sub(home, "", r); print $c["project"] " " r " #" $c["number"] " next=" $c["next"] " role=" $c["role"] }' ;;
        stop) loop_stop "$root" ;;
        clear) loop_clear "$root" ;;
      esac
    }
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      echo "> $line"
      run_loop_line "$line"
    done < "$1" 2>&1 | sed "s|$home|~|g"
    exec 7>&- 8<&-
    wait
    rm -rf "$home"
  )
}
