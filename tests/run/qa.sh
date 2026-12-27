# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/qa/.
# shellcheck disable=SC1090,SC2016,SC2034

# qa_db_lines DB SQL: the first column of each row SQL selects in DB (the sqlite3 command is not on every machine).
qa_db_lines() {
  [ -f "$1" ] || return 0
  node --disable-warning=ExperimentalWarning --input-type=module -e 'const { DatabaseSync } = await import("node:sqlite");
    for (const row of new DatabaseSync(process.argv[1]).prepare(process.argv[2]).all()) console.log(Object.values(row)[0]);' "$1" "$2" 2>/dev/null
}

# qa_verdict_lines DB: the stored verdicts, "route reason" a line.
qa_verdict_lines() { qa_db_lines "$1" "SELECT route || ' ' || reason FROM qa_verdicts"; }

run_qa_run() {
  (
    local home worktree COMMANDS="" STUB FRONT=up TIMEOUT=30 MAX=12000 BODY_CHARS=20 COMMENT_CHARS=20 AGENT_RAN ENV_LOCAL="" QA_ENV="" NAME=QA_TEST_PASSWORD SECRET=pw-7200072-secret CONTRACT=""
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    . "$1"
    worktree="$home/7-fix"; mkdir -p "$worktree" "$home/bin"
    git -C "$worktree" init -q -b 7-fix; git -C "$worktree" commit -q --allow-empty -m base
    printf 'stage\troot\tpath\tissue\nreview\t%s\t%s\t7\n' "$home" "$worktree" | core_node put.ts tasks "$(state_dir)"
    printf '#!/bin/sh\nexec node --disable-warning=ExperimentalWarning %s %s "$3"\n' "$OMAC_HOME/packages/code/core/qa.ts" "$(state_dir)" > "$home/bin/omac"
    chmod +x "$home/bin/omac"; export PATH="$home/bin:$PATH"
    AGENT_RAN="$home/agent-ran"
    if [ -n "$CONTRACT" ]; then
      printf '%s' "$CONTRACT" | core_node "$OMAC_HOME/packages/code/core/contract.ts" "$(state_dir)" "$worktree" write "$home/acceptance.json"
      printf '{"answer":"agree","missing":[],"wrong":[],"summary":"ok"}' | core_node "$OMAC_HOME/packages/code/core/contract.ts" "$(state_dir)" "$worktree" answer >/dev/null
    fi
    omac_path() { :; }
    project_load() { PROJECT_PATH="$worktree"; PROJECT_ROOT="$home"; PROJECT_LABEL=shop; PROJECT_URL_PATH=/en; }
    project_env_get() { echo local; }
    project_claude_dir() { :; }
    qa_browser_config() { echo "${2:-}" > "$home/browser-secrets"; echo '{"mcpServers":{}}'; }
    stack_task_ready() { [ "$FRONT" = up ]; }
    stack_task_up() { STACK_WHY="nothing listens on port 3000"; return 1; }
    check_run() { CHECK_URLS="http://localhost:3000"; }
    intervention_add() { echo "tokens: $*" >> "$home/interventions"; }
    gh() {
      case "$*" in
        *--comments*) printf 'comment %.0s' $(seq "$COMMENT_CHARS") ;;
        *) printf 'title:\tFix the save button\n'; printf 'body %.0s' $(seq "$BODY_CHARS") ;;
      esac
    }
    [ -z "$ENV_LOCAL" ] || printf "$ENV_LOCAL" "$SECRET" > "$worktree/.env.local"
    [ -z "$QA_ENV" ] || { mkdir -p "$(dirname "$(qa_env_file "$home")")"; printf "$QA_ENV" "$SECRET" > "$(qa_env_file "$home")"; }
    QA_SECRETS_FILE=$(qa_secrets_file "$worktree"); SEEN="$home/seen"
    export OMAC_QA_CMD="touch $AGENT_RAN; cat > $home/dossier; $STUB" QA_TIMEOUT="$TIMEOUT" QA_MAX_CHARS="$MAX" FIXTURES QA_SECRETS_FILE SEEN
    qa_run "$worktree"
    if [ -n "$ENV_LOCAL$QA_ENV" ]; then
      [ ! -f "$SEEN.mode" ] || echo "secrets file during the run: $(cat "$SEEN.mode"), $(sed 's/=.*//' "$SEEN" | paste -sd, -)"
      [ ! -f "$home/browser-secrets" ] || echo "browser --secrets: $([ -n "$(cat "$home/browser-secrets")" ] && echo given || echo none)"
      echo "dossier names: $(grep -c "$NAME" "$home/dossier") line, value in dossier: $(grep -c "$SECRET" "$home/dossier")"
      echo "value found in: $(grep -rl --exclude=.env.local --exclude='.env.qa-*' --exclude=seen --exclude=qa-run.jsonl -e "$SECRET" "$home" | wc -l | tr -d ' ') files"
      [ ! -e "$QA_SECRETS_FILE" ] && echo "secrets file: gone"
      [ -n "$QA_ENV" ] || echo "dossier says: $(grep -c "QA_TEST_\* keys of the worktree's .env files" "$home/dossier") worktree keys, $(grep -c 'kept by omac' "$home/dossier") QA env file"
      [ -z "$QA_ENV" ] || echo "dossier says: $(grep -c 'kept by omac, and nowhere else' "$home/dossier") dedicated file, $(grep -c 'QA_TEST' "$home/dossier") QA_TEST names; log: $(ls -l "$(proof_dir "$worktree")/qa-run.jsonl" | cut -c1-10), value in log: $(grep -c "$SECRET" "$(proof_dir "$worktree")/qa-run.jsonl")"
    fi
    [ -z "$COMMANDS" ] || echo "dossier commands: $(grep -c 'only these commands, each one alone: `git diff`.*`git grep`.*`omac qa verdict`' "$home/dossier") list, $(grep -c 'always end with your verdict' "$home/dossier") verdict even when refused"
    [ -e "$AGENT_RAN" ] && echo "agent: started" || echo "agent: not started"
    [ ! -f "$home/dossier" ] || echo "dossier: $(grep -c 'cut at' "$home/dossier") cut, $(grep -c 'Fix the save button' "$home/dossier") title, $(grep -c 'http://localhost:3000/en' "$home/dossier") url"
    [ -z "$CONTRACT" ] || echo "contract: $(grep -c 'c1: the form saves' "$home/dossier") in the dossier, passes $(jq -c 'map(.passes)' "$home/acceptance.json")"
    [ ! -f "$home/interventions" ] || sed "s|$home|HOME|" "$home/interventions"
    qa_verdict_lines "$(state_file omac.db)"
    [ ! -e "$(qa_pid_file "$worktree")" ] && echo "qa.pid: gone"
    [ ! -f "$(proof_dir "$worktree")/shot.png" ] || echo "shot: in the proof folder"
    [ ! -f "$worktree/shot.png" ] || echo "shot: left in the worktree"
    rm -rf "$home"
  )
}

# contract-NAME.txt (#810): a script replayed on the acceptance contract of a task. gate on|off (the project asks for the
# contract, PROJECT_QA_CONTRACT), qa JSON|none (what the next contract QA answers), report JSON (omac report --status
# contract), qa-retry JSON (the QA answers only its second run), qa-text JSON (the QA writes its answer command in its final
# message instead of running it), done, check (the gate of the delivery when the agent stops), core (the same gates decided
# on the VPS for a task a worker runs, deliver-gate: their exit and refusal), report-gate on|off (OMAC_REPORT_GATE), blocked, reopen (the user lifts the freeze), edit (a hand edit of acceptance.json), verdict JSON (omac qa verdict), show,
# orchestrator (the next reports come from the project's main checkout).
run_qa_contract() {
  (
    local home worktree line cmd rest gate="" answer="" skip=0 text="" proof root=""
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    worktree="$home/7-fix"; mkdir -p "$worktree"
    git -C "$worktree" init -q -b 7-fix; git -C "$worktree" commit -q --allow-empty -m base
    printf 'stage\troot\tpath\tissue\nworking\t%s\t%s\t7\n' "$home" "$worktree" | core_node put.ts tasks "$(state_dir)"
    export PATH="$OMAC_HOME/bin:$PATH" REPORT_DELIVER=off
    omac_path() { :; }
    project_load() { PROJECT_PATH="$worktree"; PROJECT_ROOT="${root:-$home}"; PROJECT_LABEL=shop; PROJECT_QA_CONTRACT="$gate"; }
    project_claude_dir() { :; }
    intervention_add() { :; }
    state_tasks() { :; }
    gh() { case "$*" in *--comments*) echo 'a comment' ;; *) printf 'title:\tFix the save button\nbody\n' ;; esac; }
    proof=$(proof_dir "$worktree")
    cd "$worktree" || exit 1
    { while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      echo "> $line"
      cmd="${line%% *}"; rest="${line#* }"
      case "$cmd" in
        gate) gate=""; [ "$rest" != on ] || gate=1 ;;
        qa) answer="$rest"; skip=0; text=""; [ "$rest" != none ] || answer="" ;;
        qa-retry) answer="$rest"; skip=1; text="" ;;
        qa-text) answer="$rest"; skip=0; text=1 ;;
        orchestrator) root="$worktree" ;;
        report)
          rm -f "$home/runs"
          ANSWER="$answer" SKIP="$skip" TEXT="$text" OMAC_QA_CMD='cat > "$HOME/dossier"; echo run >> "$HOME/runs"; [ -z "$ANSWER" ] || [ "$(wc -l < "$HOME/runs")" -le "$SKIP" ] || if [ -n "$TEXT" ]; then jq -cn --arg p "$PWD" --arg j "$ANSWER" "{type: \"result\", result: (\"I agree.\\n\\nomac qa answer \" + \$p + \" \\u0027\" + \$j + \"\\u0027\")}"; else omac qa answer "$PWD" "$ANSWER"; fi' \
            cmd_report --status contract --criteria - <<< "$rest"
          echo "exit $?" ;;
        done) cmd_report --status done --summary finished; echo "exit $?" ;;
        check) project_load "$worktree"; proof_unfinished_gate "$worktree"; echo "exit $?" ;;
        core) project_load "$home"; proof_core_gate "$worktree" "$home" 7; echo "exit $?${PROOF_GATE_REFUSAL:+ refused: ${PROOF_GATE_REFUSAL%%$'\n'*}}" ;;
        report-gate) OMAC_REPORT_GATE="$rest" ;;
        blocked) cmd_report --status blocked --summary "change of criteria" --question "drop c2?" --option yes; echo "exit $?" ;;
        reopen) cmd_qa reopen "$worktree"; echo "exit $?" ;;
        edit) sed -i.bak 's/"passes": false/"passes": true/' "$proof/acceptance.json" && rm -f "$proof/acceptance.json.bak" ;;
        verdict) cmd_qa verdict "$worktree" - <<< "$rest"; echo "exit $?" ;;
        show)
          jq -c 'map([.id, .passes])' "$proof/acceptance.json" 2>/dev/null || echo "no acceptance.json"
          qa_db_lines "$(state_file omac.db)" "SELECT 'contract ' || state || ', ' || amends || ' amend' FROM qa_contracts"
          [ ! -f "$proof/report.json" ] || jq -r '"report " + .status + (if .question then ": " + (.question | split("\n")[0]) else "" end)' "$proof/report.json"
          [ ! -f "$home/runs" ] || echo "qa runs: $(wc -l < "$home/runs" | tr -d ' ')"
          ls "$proof" | grep '^qa-contract-' || true
          [ ! -f "$home/dossier" ] || echo "dossier: $(grep -c 'Fix the save button' "$home/dossier") title, $(grep -c '"id": "c1"' "$home/dossier") c1" ;;
      esac
    done < "$1"; wait; } 2>&1 | sed -E "s|$home|~|g; s/qa-contract-[0-9]+-/qa-contract-TS-/"
    rm -rf "$home"
  )
}

# loop-NAME.env: the loop's QA step (loop_do_qa) beside a QA run the cockpit started. COCKPIT (7, 8 or empty): the
# worktree a cockpit run is going on; MAX: QA_MAX_RUNNING. omac is a stub that, like qa_run, writes its pid file and
# waits: the step's code, whether a second run started, the runs counted and the verdicts stored.
run_qa_loop() {
  (
    local home n COCKPIT="" MAX=1 cockpit="" rc
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    . "$1"
    for n in 7 8; do mkdir -p "$home/$n-fix"; git -C "$home/$n-fix" init -q -b "$n-fix"; done
    printf 'stage\troot\tpath\tissue\nreview\t%s\t%s\t7\nreview\t%s\t%s\t8\n' "$home" "$home/7-fix" "$home" "$home/8-fix" \
      | core_node put.ts tasks "$(state_dir)"
    mkdir -p "$home/omac/bin"; ln -s "$OMAC_HOME/core" "$home/omac/core"; ln -s "$OMAC_HOME/packages" "$home/omac/packages"
    printf '#!/usr/bin/env bash\necho started >> %s/started\necho $$ > "$QA_PID_FILE"\nexec -a "omac qa run" sleep 5\n' "$home" > "$home/omac/bin/omac"
    chmod +x "$home/omac/bin/omac"
    if [ -n "$COCKPIT" ]; then
      bash -c 'exec -a "omac qa run" sleep 20' &
      cockpit=$!; echo "$cockpit" > "$(qa_pid_file "$home/$COCKPIT-fix")"
    fi
    run_is_named() { ps -o command= -p "$1" 2>/dev/null | grep -q 'omac qa run'; }
    [ -z "$cockpit" ] || wait_for "the cockpit run to carry its name" run_is_named "$cockpit"
    QA_PID_FILE=$(qa_pid_file "$home/7-fix")
    export OMAC_QA_CMD=true QA_MAX_RUNNING="$MAX" QA_PID_FILE
    OMAC_HOME="$home/omac" loop_do_qa "$home" 7 "$home/7-fix"; rc=$?
    echo "step: $rc"
    started_once() { [ -s "$home/started" ]; }
    [ "$rc" != 0 ] || [ "$COCKPIT" = 7 ] || wait_for "the run the loop started" started_once
    echo "runs started by the loop: $(cat "$home/started" 2>/dev/null | wc -l | tr -d ' ')"
    [ -z "$cockpit" ] || [ "$(cat "$(loop_checks_file "$home" 7 qa.pid)" 2>/dev/null)" != "$cockpit" ] || echo "the loop follows the cockpit's run"
    echo "QA runs counted: $(loop_qa_running)"
    core_node --input-type=module -e 'const { openDatabase } = await import(process.argv[1] + "/packages/base/core/db.ts"); const db = openDatabase(process.argv[2]);
      console.log("verdicts: " + (db.prepare("SELECT route || ? || reason AS v FROM qa_verdicts").all(": ").map((r) => r.v).join("; ") || "none"));' "$OMAC_HOME" "$(state_file omac.db)"
    [ -z "$cockpit" ] || kill "$cockpit" 2>/dev/null
    [ ! -s "$QA_PID_FILE" ] || kill "$(cat "$QA_PID_FILE")" 2>/dev/null
    rm -rf "$home"
  ) 2>&1 | grep -v -e ExperimentalWarning -e trace-warnings
}

# command-NAME.env (#842): qa_command with a claude that records its arguments; the permission mode, the tools it
# allows and the denies of its settings.
run_qa_command() {
  (
    local home
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    mkdir -p "$home/bin" "$home/work"
    printf '#!/bin/sh\nprintf "%%s\\n" "$@" > %s/args\n' "$home" > "$home/bin/claude"; chmod +x "$home/bin/claude"
    export PATH="$home/bin:$PATH"
    project_claude_dir() { :; }
    claude_account_env() { :; }
    (cd "$home/work" && echo dossier | qa_command "$home/work" '{"mcpServers":{}}') >/dev/null 2>&1
    echo "permission mode: $(grep -A1 -x -e --permission-mode "$home/args" | tail -1)"
    tools=$(grep -A1 -x -e --allowedTools "$home/args" | tail -1)
    echo "bare Bash allowed: $(printf '%s' "$tools" | tr ',' '\n' | grep -c -x Bash)"
    echo "Bash commands allowed: $(qa_bash_commands "$tools")"
    echo "browser_evaluate allowed: $(printf '%s' "$tools" | grep -c browser_evaluate)"
    echo "setting sources: $(grep -A1 -x -e --setting-sources "$home/args" | tail -1)"
    echo "env files denied in settings: $(jq -r '.permissions.deny | join(" ")' "$(grep -A1 -x -e --settings "$home/args" | tail -1)")"
    rm -rf "$home"
  )
}

run_qa() {
  case "$(basename "$1")" in command-*.env) run_qa_command "$1"; return ;; run-*.env) run_qa_run "$1"; return ;; contract-*.txt) run_qa_contract "$1"; return ;; loop-*.env) run_qa_loop "$1"; return ;; esac
  (
    local home rc out
    home=$(mktemp -d); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    printf 'stage\troot\tpath\tissue\nreview\t/p\t/w/a\t7\n' | core_node put.ts tasks "$(state_dir)"
    case "$(basename "$1")" in account-*) printf 'QA_LOGIN=x\nQA_PASSWORD=y\n' > "$(qa_env_file /p)" ;; esac
    case "$(basename "$1")" in account-tried*) printf '{"type":"assistant","name":"mcp__omac-browser__browser_type"}\n' > "$home/log"; export OMAC_QA_LOG="$home/log" ;; esac
    case "$(basename "$1")" in
      arg-*) out=$(cmd_qa verdict /w/a "$(cat "$1")" 2>&1); rc=$? ;;
      *) out=$(cmd_qa verdict /w/a - < "$1" 2>&1); rc=$? ;;
    esac
    echo "exit $rc ${out:-stored nothing}"
    qa_verdict_lines "$(state_file omac.db)"
    rm -rf "$home"
  )
}

# The project's QA procedure (PROJECT_PR_QA): off adds nothing to the agent's
# prompt, on adds the suggestion or the project's own text with the env and
# the addresses filled in; the Projects view's save keeps the settings it does not show.
qa_check() {
  local home problems="" got
  home=$(mktemp -d); mkdir -p "$home/projects" "$home/folder"
  ln -s "$OMAC_HOME/prompts" "$home/prompts"; ln -s "$OMAC_HOME/modes" "$home/modes"; ln -s "$OMAC_HOME/core" "$home/core"; ln -s "$OMAC_HOME/packages" "$home/packages"
  problems=$(
    OMAC_HOME="$home"; : > "$home/config.sh"
    PROJECT_PR_QA=""; PROJECT_PR_QA_TEXT=""; PROJECT_URL_PATH=/en
    [ -z "$(issue_pr_qa preprod 3001)" ] || echo "off: something was added"
    PROJECT_PR_QA=1
    got=$(issue_pr_qa preprod 3001)
    [[ "$got" == *QA*preprod*"http://localhost:3001/en"* ]] || echo "on: the suggestion lacks env or urls: $got"
    [[ "$got" != *"{env}"* && "$got" != *"{urls}"* ]] || echo "on: a placeholder is left"
    [[ "$(issue_pr_qa staging '')" == *"none known yet"* ]] || echo "on: no address is not said"
    PROJECT_PR_QA_TEXT='Test {urls} on {env}.'
    [ "$(issue_pr_qa staging 3002)" = "$(printf '\nTest http://localhost:3002/en on staging.')" ] || echo "own text: not used as is"
    (
      project_base() { echo origin/main; }
      worktree_front_claim() { :; }
      PROJECT_PATH="$home/folder" PROJECT_ROOT="$home" PROJECT_BRANCH=7-fix
      set -u
      issue_worktree_context staging claude >/dev/null 2>&1
    ) || echo "context: dies without a package.json at the root"
    XDG_STATE_HOME="$home/state"
    qa_setting() { project_setting "$home/folder" "$1"; }
    project_conf_save "" shop "$home/folder" x '' '' '' >/dev/null || echo "save: refused"
    project_settings_set shop OMAC_CUSTOM 1 || echo "set: refused"
    [ -z "$(qa_setting PROJECT_PR_QA)" ] || echo "save with 7 args: set the QA"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' 1 "Test it's {urls}" >/dev/null || echo "save: refused QA"
    [ "$(qa_setting PROJECT_PR_QA)" = 1 ] || echo "save: no switch"
    [ "$(qa_setting PROJECT_PR_QA_TEXT)" = "Test it's {urls}" ] || echo "save: no text"
    [ "$(qa_setting OMAC_CUSTOM)" = 1 ] || echo "save: a setting the view does not show was lost"
    project_conf_save shop shop "$home/folder" x >/dev/null
    [ "$(qa_setting PROJECT_PR_QA)" = 1 ] || echo "save with 4 args: QA not kept"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' >/dev/null
    [ -z "$(qa_setting PROJECT_PR_QA)" ] || echo "save: an emptied QA stays"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' 2 '' >/dev/null && echo "save: accepted a bad switch"
    project_conf_save "" other "$home/folder" x >/dev/null && echo "save: a folder declared twice"
    ( PROJECT_AUTOPILOT=1; [ "$(project_auto_plan_default)" = off ] || echo "autopilot: a project setting turned it on (#1128)" )
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' '' '' '' '' "pnpm test && pnpm run check" >/dev/null || echo "test: refused"
    [ "$(qa_setting PROJECT_TEST)" = "pnpm test && pnpm run check" ] || echo "test: not kept as it was typed"
    project_conf_save shop shop "$home/folder" x >/dev/null
    [ -n "$(qa_setting PROJECT_TEST)" ] || echo "test: lost by a save without it"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' '' '' '' '' $'a\nb' >/dev/null && echo "test: accepted two lines"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' '' '' '' '' '' >/dev/null
    [ -z "$(qa_setting PROJECT_TEST)" ] || echo "test: an emptied one stays"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' '' '' '' '' '' '' "mac mini" >/dev/null || echo "worker: refused"
    [ "$(qa_setting PROJECT_WORKER)" = "mac mini" ] || echo "worker: not kept as chosen"
    project_conf_save shop shop "$home/folder" x >/dev/null
    [ -n "$(qa_setting PROJECT_WORKER)" ] || echo "worker: lost by a save without it"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' '' '' '' '' '' '' 'mini;rm' >/dev/null && echo "worker: accepted a bad name"
    project_conf_save shop shop "$home/folder" x '' '' '' '' '' '' '' '' '' '' '' '' '' '' '' '' >/dev/null
    [ -z "$(qa_setting PROJECT_WORKER)" ] || echo "worker: this server (empty) stays a machine"
    project_settings_set shop PROJECT_TEST "make test"
    ( project_load "$home/folder"; [ "$PROJECT_TEST" = "make test" ] && [ "$PROJECT_LABEL" = shop ] || echo "load: test not read" )
    project_settings_set shop PROJECT_TEST ""
    ( PROJECT_TEST=x; project_load "$home/folder"; [ -z "$PROJECT_TEST" ] || echo "load: test not reset" )
    project_conf_save shop boutique "$home/folder" x >/dev/null || echo "rename: refused"
    ( project_load "$home/folder"; [ "$PROJECT_LABEL" = boutique ] && [ "$OMAC_CUSTOM" = 1 ] || echo "rename: lost the name or the settings" )
    project_conf_remove shop >/dev/null && echo "remove: an old name was removed"
    project_conf_remove boutique || echo "remove: refused"
    [ -z "$(qa_setting OMAC_CUSTOM)" ] || echo "remove: the settings stay"
    (
      arrived=""; project_arrive() { arrived="$1"; }
      OMAC_PROJECTS_DIR="$home/projects"
      project_conf_save "" Initech "$home/projects/initech" '' >/dev/null || echo "new: refused"
      [ -d "$home/projects/initech/dev" ] || echo "new: no dev/ folder"
      [ "$arrived" = "$home/projects/initech" ] || echo "new: a project created did not arrive, its companion not started (#1663)"
    )
    (
      OMAC_SERVE_BIN=true OMAC_SERVE_STATE="$(state_dir)" OMAC_SERVE_TOKEN_FILE="$home/token"
      export OMAC_SERVE_BIN OMAC_SERVE_STATE OMAC_SERVE_TOKEN_FILE
      mkdir -p "$home/lbe/dev/site/.git" "$home/lbe/dev/app/.git"
      project_add "$home/lbe" lbe >/dev/null && project_add "$home/lbe/dev/app" lbe-app >/dev/null || echo "folder: not declared"
      project_settings_set lbe PROJECT_ASANA 42 && project_settings_set lbe PROJECT_TEST "npm test" && project_settings_set lbe-app PROJECT_TEST "pnpm test" || echo "folder: not set"
      [ "$(project_setting "$home/lbe/dev/site" PROJECT_ASANA)" = 42 ] || echo "folder: a repo of it lacks its setting"
      [ "$(project_setting "$home/lbe/dev/app" PROJECT_ASANA)" = 42 ] || echo "folder: a declared repo of it lacks its setting"
      [ "$(project_setting "$home/lbe/dev/app" PROJECT_TEST)" = "pnpm test" ] || echo "folder: the repo's own setting lost to the folder's"
      PROJECT_TEST=""; PROJECT_ASANA=""; project_settings_apply "$home/lbe/dev/app"
      [ "$PROJECT_TEST $PROJECT_ASANA" = "pnpm test 42" ] || echo "folder: applied $PROJECT_TEST $PROJECT_ASANA"
    )
  )
  rm -rf "$home"
  [ -z "$problems" ] || { printf '%s\n' "$problems"; return 1; }
}
