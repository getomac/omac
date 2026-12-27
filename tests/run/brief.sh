# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/brief/.
# shellcheck disable=SC1090,SC2016,SC2034

# brief/NAME.env (#1263): BRIEF (OMAC_TASK_BRIEF, long or short), STACK (on, off or bg), ENV, AGENT, MODE,
# PROOF (the last real start of the environment on MACHINE, as JSON: #2059; its block alone is then printed too, as a worker's brief gets it),
# CONTRACT (PROJECT_QA_CONTRACT=1), WEB (a package.json, a front on port 3101): the brief
# a task starts on, assembled as issue_start_agent does (its resources 42 minutes in, on a stubbed account record), then its size outside the issue and the
# recited rules the short brief must have left to the `omac` skill and the task guard.
run_brief() {
  (
    local home worktree file issue size found word BRIEF=long STACK=on ENV=local AGENT=claude MODE=code CONTRACT="" WEB=1 PROOF="" MACHINE=local
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    . "$1"
    unset OMAC_ISSUE_PROMPT
    export OMAC_TASK_BRIEF="$BRIEF"
    worktree="$home/wt"; mkdir -p "$worktree"
    [ -z "$WEB" ] || echo '{}' > "$worktree/package.json"
    PROJECT_ROOT="$home/root" PROJECT_PATH="$worktree" PROJECT_BRANCH=7-fix PROJECT_URL_PATH=/en
    PROJECT_QA_CONTRACT="$CONTRACT" PROJECT_PR_QA="" PROJECT_WORKTREE_SETUP="" PROJECT_DOCKER=""
    issue='The issue: #7 Fix the cart, its body and comments.'
    github_repo() { echo o/shop; }
    project_base() { echo origin/main; }
    issue_context() { printf '%s\n' "$issue"; }
    issue_group_numbers() { echo "$1"; }
    issue_attachments_fetch() { :; }
    lessons_block() { :; }; same_files_block() { :; }
    project_stack_wait_get() { echo "$STACK"; }
    worktree_front_claim() { :; }; worktree_front_port() { echo 3101; }
    front_url() { echo "http://localhost:$1"; }
    PROJECT_DEV="pnpm run dev"
    project_dev_cmd() { echo 'PORT=3101 pnpm run dev'; }
    omac_lang() { echo fr; }; agent_language() { echo French; }
    if [ -n "$PROOF" ]; then
      mkdir -p "$(state_dir)"
      node --disable-warning=ExperimentalWarning --input-type=module -e "
        import { beginProof, endProof } from '$CHECKOUT_PACKAGES/code/core/envProof.ts';
        import { openDatabase } from '$CHECKOUT_PACKAGES/base/core/db.ts';
        const [dir, root, machine, result] = process.argv.slice(1);
        const db = openDatabase(dir + '/omac.db'), at = Date.now() / 1000;
        beginProof(db, root, machine, { key: 'k', order: 'o', auto: false, now: at });
        endProof(db, dir, root, machine, 'o', JSON.parse(result), null, at);" "$(state_dir)" "$PROJECT_ROOT" "$MACHINE" "$PROOF"
      echo "--- the block on $MACHINE, then on another machine"
      { env_proof_block "$PROJECT_ROOT" "$MACHINE"; env_proof_block "$PROJECT_ROOT" other; } | sed -E 's/on [0-9-]{10} [0-9:]{5} UTC/on <date>/'
      echo "--- the brief"
    fi
    file=$(issue_prompt 7 "Fix the cart" 7-fix "$worktree")
    budget_account() { echo acct; }
    budget_record() { echo '{"id":"acct","limits":[{"label":"Session (5-hour)","percent":0.04,"resetsAt":"2026-12-08T12:59:59.607772+00:00"},{"label":"Weekly (7-day)","percent":0.73},{"label":"Broken","percent":"?"}]}'; }
    { issue_worktree_context "$ENV" "$AGENT"; issue_mode_contract "$AGENT" "$MODE" ""
      printf '\n%s\n' "$(task_resources_text "$home/root" "$AGENT" 2026-12-08T10:00:00Z 1796726520)"; proof_report_ask; } >> "$file"
    sed -e "s#$home#<home>#g" -e "s#$OMAC_HOME#<omac>#g" -e 's/on [0-9-]\{10\} [0-9:]\{5\} UTC/on <date>/' "$file" > "$home/brief.md"; file="$home/brief.md"
    cat "$file"
    size=$(( $(wc -c < "$file") - ${#issue} - 1 ))
    echo "---"
    echo "outside the issue: $size bytes ($([ "$size" -le 2200 ] && echo within || echo over) 2.2 KB)"
    found=""
    for word in 'omac check --wait' '--secret' '/tmp'; do grep -qF -- "$word" "$file" && found="$found '$word'"; done
    echo "recited:${found:- none}"
    rm -rf "$home"
  )
}
