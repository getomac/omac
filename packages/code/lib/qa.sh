# shellcheck shell=bash
# omac qa (#795): the QA agent's verdict on a task. Only transport: the JSON on stdin goes to
# packages/code/core/qa.ts, which validates it, routes it with a table (no model) and keeps it in omac.db
# (qa_verdicts), like state_put hands rows to packages/base/core/put.ts. The route is acted on by the loop.

QA_BROWSER_SERVER=omac-browser
QA_BROWSER_TOOLS=$(printf 'mcp__omac-browser__browser_%s,' navigate navigate_back snapshot click type fill_form select_option press_key hover wait_for take_screenshot console_messages network_requests network_request resize tabs close evaluate)
QA_BROWSER_TOOLS=${QA_BROWSER_TOOLS%,}

# qa_browser_cli: the MCP server's entry point, installed by core_deps with the Core's packages.
qa_browser_cli() { printf '%s/node_modules/@playwright/mcp/cli.js' "$OMAC_HOME"; }

# qa_browser_config DIR [SECRETS [VIEW]]: the --mcp-config JSON of the QA run's browser (#801). Headless, profile
# in memory (never the user's Chrome), the system Chrome of proof_chrome, screenshots without a file
# name in DIR (the task's proof_dir). SECRETS, a dotenv file, is given to --secrets (#822): the browser types a
# value when the agent gives the name and masks it in every answer. No origin filter (#818): the front loads its images and GraphQL
# from another origin (the preprod WordPress), which a filter blocked. browser_evaluate is allowed (#858: same-origin
# fetch calls with the open session); browser_run_code_unsafe stays out of QA_BROWSER_TOOLS.
# browser-server, beside this file, gives it a short TMPDIR of its own (#2055). VIEW set: the cockpit shows this browser
# live and the user can take the hand in it (#2071), a task's agent and a free session only, never the QA run.
qa_browser_config() {
  local chrome view=""
  [ -z "${3:-}" ] || view="$1/.browser"
  chrome=$(proof_chrome) || { echo "omac qa: no Chrome-family browser for the QA browser" >&2; return 1; }
  jq -n --arg server "$QA_BROWSER_SERVER" --arg run "$OMAC_HOME/packages/code/lib/browser-server" --arg cli "$(qa_browser_cli)" --arg chrome "$chrome" --arg dir "$1" --arg secrets "${2:-}" --arg view "$view" \
    '{mcpServers: {($server): {command: "bash", args: ([$run] + (if $view == "" then [] else ["--view", $view] end) + [$cli, "--headless", "--isolated", "--browser", "chrome", "--executable-path", $chrome, "--output-dir", $dir] + (if $secrets == "" then [] else ["--secrets", $secrets] end))}}}'
}

# qa_secrets_file PATH: where PATH's test account is kept for the run, outside the worktree. Its name starts with .env:
# the Supervisor's Read deny on */.env* keeps the QA agent from reading it.
qa_secrets_file() { state_file ".env.qa-$(state_slug "$1").secrets"; }

# qa_env_file ROOT: the env file of the test account of the project at ROOT (#842), edited in the project's QA settings
# as @qa. Outside the worktree, mode 600; its name starts with .env for the Supervisor's Read deny.
qa_env_file() { state_file ".env.qa-$(state_slug "$1")"; }

# account_lines: the NAME=value lines of the env file on stdin, `export` left out: what the browser's --secrets reads.
account_lines() { sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*=)/\2/p'; }

# account_names: the names of the env file on stdin, "A, B"; never a value.
account_names() { account_lines | sed 's/=.*//' | awk '!seen[$0]++' | paste -sd, - | sed 's/,/, /g'; }

# test_account ROOT: the test account of the project of the checkout ROOT, its lines on stdout, none without one: its own env
# file, else the one of the declared project ROOT is a repo of (one account per project). Fails when it could not be read.
test_account() {
  local root file lines
  for root in "$1" "$(project_of "$1")"; do
    file=$(qa_env_file "$root")
    [ -s "$file" ] || continue
    lines=$(cat "$file") || return 1
    lines=$(account_lines <<< "$lines")
    [ -z "$lines" ] || { printf '%s\n' "$lines"; return 0; }
  done
  return 0
}

# test_account_worktree PATH: the QA_TEST_* lines of PATH's .env and .env.local, for a project without an account of its own.
test_account_worktree() { cat "$1/.env" "$1/.env.local" 2>/dev/null | account_lines | grep '^QA_TEST_' || true; }

# qa_secrets PATH: the test account of PATH's project (test_account, else test_account_worktree), mode 600, in
# qa_secrets_file; its path on stdout, nothing (and no file) when there is none.
qa_secrets() {
  local file lines
  file=$(qa_secrets_file "$1")
  rm -f "$file"
  lines=$(test_account "$PROJECT_ROOT")
  [ -n "$lines" ] || lines=$(test_account_worktree "$1")
  [ -n "$lines" ] || return 0
  (umask 077; printf '%s\n' "$lines" > "$file")
  printf '%s' "$file"
}

# test_account_file PATH: the copy of the test account the browser of the agents of PATH reads (#2060), kept while the
# worktree exists: the browser reads it when it starts, and fails without it. Its first line names the worktree.
test_account_file() { state_file ".env.account-$(state_slug "$1")"; }

# test_account_lay PATH LINES: LINES are PATH's copy, mode 600; empty, there is none.
test_account_lay() {
  local file
  file=$(test_account_file "$1")
  if [ -n "$2" ]; then printf '# omac-checkout: %s\n%s\n' "$1" "$2" | state_write "$file" || true
  else rm -f "$file"; fi
}

# Every copy whose worktree no longer exists removed (a worktree removed outside omac), as agent_tmp_sweep does with the
# agents' TMPDIRs; one that names no checkout is left. Run by the maintenance, and by a worker's daemon (omac worker sweep).
test_account_sweep() {
  local file checkout
  for file in "$(state_dir)"/.env.account-*; do
    [ -f "$file" ] || continue
    IFS= read -r checkout < "$file" || true
    case "$checkout" in "# omac-checkout: /"?*) ;; *) continue ;; esac
    [ -d "${checkout#\# omac-checkout: }" ] || rm -f "$file"
  done
}

QA_CONTRACT_TOOLS='Read,Grep,Glob,Bash(omac qa answer:*)'
QA_READ_TOOLS='Read,Grep,Glob,Bash(git diff:*),Bash(git log:*),Bash(git show:*),Bash(git grep:*),Bash(git ls-files:*),Bash(curl -s http://localhost:**),Bash(omac check:*),Bash(omac qa verdict:*)'

# qa_bash_commands TOOLS: the Bash commands an --allowedTools list lets the QA run, as the dossier names them.
qa_bash_commands() { printf '%s' "$1" | tr ',' '\n' | sed -n -e 's/^Bash(\(.*\):\*\*)$/`\1:PORT\/...`/p' -e 's/^Bash(\(.*\):\*)$/`\1`/p' | paste -sd, - | sed 's/,/, /g'; }

qa_pid_file() { state_file "qa-$(state_slug "$1").pid"; }

# A run whose process died before it ended (OMAC or the machine restarted): its pid file is still there.
qa_lost() { [ -s "$(qa_pid_file "$1")" ] && ! pid_is "$(qa_pid_file "$1")" '*omac*'; }

# qa_clip TEXT: TEXT cut at 12000 characters, said when it was.
qa_clip() {
  local max="${QA_MAX_CHARS:-12000}"
  if [ "${#1}" -gt "$max" ]; then printf '%s\n[... cut at %s characters]' "${1:0:max}" "$max"; else printf '%s' "$1"; fi
}

# qa_contract_core PATH ACTION...: packages/code/core/contract.ts (#810) on PATH's acceptance contract.
qa_contract_core() {
  local path="$1"; shift
  core_node "$OMAC_HOME/packages/code/core/contract.ts" "$(state_dir)" "$path" "$@"
}

# qa_calibration ROOT: the verdicts the user overruled on ROOT's project (#811), as the QA prompt's examples;
# 3 of them.
qa_calibration() {
  [ "3" != 0 ] || return 0
  core_node "$OMAC_HOME/packages/code/core/calibration.ts" "$(state_dir)" examples "$1" "3" 2>/dev/null
}

# qa_outcome PATH OUTCOME BY [NOTE]: what was done with PATH's last QA verdict (approved, sent_back, merged; by user or
# loop), the first decision kept. NOTE, the user's feedback, is redacted. Nothing without a verdict; never fails.
qa_outcome() {
  local note=""
  [ -z "${4:-}" ] || note=$(printf '%s' "$4" | redact)
  core_node "$OMAC_HOME/packages/code/core/calibration.ts" "$(state_dir)" outcome "$1" "$2" "$3" "$note" >/dev/null 2>&1 || true
}

# qa_dossier PATH NUMBER ENV ORIGIN [SECRETS]: the QA prompt of issue NUMBER, run from a loaded project after omac check found its URLs.
# SECRETS, the dotenv file of the test account: only its names reach the prompt.
qa_dossier() {
  local path="$1" number="$2" title body comments branch commit urls contract names="" secrets=""
  [ -z "${5:-}" ] || names=$(account_names < "$5")
  if [ -n "$names" ] && [ -n "$(test_account "$PROJECT_ROOT")" ]; then
    secrets="Test account: your credentials are in the project's test account, kept by omac, and nowhere else; the browser knows ${names}."
  elif [ -n "$names" ]; then
    secrets="Test account: the QA_TEST_* keys of the worktree's .env files; the browser knows ${names}."
  fi
  [ -z "$secrets" ] || secrets="$secrets Type a name as it is in browser_type or browser_fill_form: the browser puts its value in and hides it. Never look for the value, and never read a .env file."
  branch=$(git -C "$path" rev-parse --abbrev-ref HEAD 2>/dev/null)
  commit=$(git -C "$path" rev-parse --short HEAD 2>/dev/null)
  body=$(issue_context "$number" "$branch" body) || return 1
  comments=$(issue_context "$number" "$branch" comments) || return 1
  title=$(printf '%s' "$body" | sed -n 's/^title:[[:space:]]*//p' | head -1)
  urls=$(printf '%s' "$CHECK_URLS" | awk -v suffix="$PROJECT_URL_PATH" -v tailnet="${CHECK_FRONT_URL:-}" 'NF && ($0 != tailnet || tailnet ~ /^http:\/\/localhost/) { printf "%s%s%s", sep, $0, suffix; sep = ", " }')
  contract=$(qa_contract_core "$path" show 2>/dev/null)
  [ -z "$contract" ] || contract="The agreed contract, frozen (check all of it first, each criterion with its id):"$'\n'"$contract"
  { prompt_render qa "commands=$(qa_bash_commands "$QA_READ_TOOLS")" "contract=$contract" "calibration=$(qa_calibration "$PROJECT_ROOT")" "number=$number" "title=$title" "path=$path" "branch=${branch:--}" "commit=${commit:--}" "urls=${urls:--}" \
    "issue=$(qa_clip "$body")"$'\n\n'"$(qa_clip "$comments")" "hint=$(issue_pr_qa "$3" "${4##*:}")" "secrets=$secrets"
    lessons_block "$PROJECT_ROOT"
  }
}

# qa_hooks: the QA run's settings.
qa_hooks() { supervised_hooks "$(state_file qa-hooks.json)"; }

# qa_command PATH BROWSER_CONFIG [TOOLS [SECONDS]]: the dossier on stdin, the agent's run on stdout as stream-json, its result
# the last line. TOOLS replaces the QA run's (the contract check's); SECONDS, 1800 by default.
qa_command() {
  local config_dir tools="${3:-$QA_READ_TOOLS}" seconds="${4:-${QA_TIMEOUT:-1800}}" browser=()
  config_dir=$(project_claude_dir "$1")
  if [ -n "${OMAC_QA_CMD:-}" ]; then
    OMAC_QA=1 qa_timed "$seconds" bash -c "$OMAC_QA_CMD"
    return
  fi
  if [ -n "$2" ]; then browser=(--mcp-config "$2"); tools="$tools,$QA_BROWSER_TOOLS"; elif [ -z "${3:-}" ]; then tools="$tools,Bash(omac qa shot:*)"; fi
  (
    claude_account_env "$config_dir"
    TMPDIR=$(agent_tmpdir_make || printf %s "${TMPDIR:-/tmp}"); export TMPDIR
    OMAC_QA=1 qa_timed "$seconds" claude -p --output-format stream-json --verbose \
      --permission-mode dontAsk --no-session-persistence --strict-mcp-config --setting-sources project,local --disable-slash-commands --max-turns 40 --model "${OMAC_QA_MODEL:-sonnet}" \
      --settings "$(qa_hooks)" ${browser[@]+"${browser[@]}"} --allowedTools "$tools"
  )
}

# qa_ignore PATH SINCE REASON: the run ends as ignore, unless a verdict came in since SINCE; the route is told.
qa_ignore() {
  core_node "$OMAC_HOME/packages/code/core/qa.ts" "$(state_dir)" "$1" --ignore "$3" "$2"
}

# qa_finish PATH SINCE REASON: the run is over, as ignore with REASON unless a verdict came in since SINCE; its route is told.
qa_finish() {
  local route reason
  rm -f "$(qa_pid_file "$1")"
  IFS=$'\t' read -r route reason < <(qa_ignore "$1" "$2" "$3")
  echo "$route: $reason${OMAC_QA_DRY_RUN:+ (dry run: nothing acted on)}"
}

# omac qa run PATH: one ephemeral, read-only QA agent on PATH's worktree, waited for. The front must answer first,
# else no agent is started and the run ends as ignore.
qa_run() {
  local path env number started result input output rc=0 reason error origin dossier log mcp="" secrets="" json run
  omac_path
  project_load "$1"
  path="$PROJECT_PATH"
  pid_is "$(qa_pid_file "$path")" '*omac*' && { echo "omac qa: a QA run is already running on $path" >&2; return 1; }
  [ -n "${OMAC_QA_CMD:-}" ] || command -v claude >/dev/null 2>&1 || { echo "omac qa: no claude to run the QA agent" >&2; return 1; }
  number=$(git -C "$path" rev-parse --abbrev-ref HEAD 2>/dev/null | sed 's/-.*//')
  started=$(date +%s)
  echo "$$" > "$(qa_pid_file "$path")"
  rm -f "$(qa_secrets_file "$path")"
  env=$(project_env_get)
  if ! stack_task_ready "$env" && ! stack_task_up "$env" >/dev/null 2>&1; then
    qa_finish "$path" "$started" "the front did not answer: ${STACK_WHY:-no reason given}"
    return 0
  fi
  check_run "$env"
  origin=$(printf '%s' "$CHECK_URLS" | grep -m1 '^http://localhost' | sed -E 's#^(https?://[^/]+).*#\1#')
  [ -z "$origin" ] || secrets=$(qa_secrets "$path")
  run=$(core_node "$OMAC_HOME/packages/code/core/qa.ts" "$(state_dir)" "$path" --start 2>/dev/null)
  dossier=$(qa_dossier "$path" "$number" "$env" "$origin" "$secrets")
  [ -z "$origin" ] || mcp=$(qa_browser_config "$(proof_dir "$path")" "$secrets" 2>/dev/null) || mcp=""
  log="$(proof_dir "$path")/qa-run.jsonl"
  (umask 077; : > "$log")
  chmod 600 "$log"
  (cd "$path" && printf '%s' "$dossier" | OMAC_QA_LOG="$log" qa_command "$path" "$mcp" > "$log" 2>/dev/null) || rc=$?
  rm -f "$(qa_secrets_file "$path")"
  result=$(jq -c 'select(.type? == "result")' "$log" 2>/dev/null | tail -1)
  [ -n "$result" ] || result=$(tail -n 1 "$log")
  read -r input output < <(printf '%s' "$result" | jq -r '(.usage // {}) | [((.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)), (.output_tokens // 0)] | @tsv' 2>/dev/null)
  intervention_add "$PROJECT_LABEL" "$number" qa reviewer "${input:-0}" "${output:-0}"
  qa_keep_shots "$path" "$(qa_pid_file "$path")"
  json=""
  qa_ran "$log" verdict || json=$(qa_written_json "$result" verdict)
  [ -z "$json" ] || printf '%s\n' "$json" | core_node "$OMAC_HOME/packages/code/core/qa.ts" "$(state_dir)" "$path" ${run:+--run "$run"} >/dev/null 2>&1
  reason="the agent ended without a verdict"
  error=$(printf '%s' "$result" | jq -r 'select(.is_error == true) | .result // empty' 2>/dev/null | head -1)
  [ -z "$error" ] || reason="the agent failed: $error"
  error=$(printf '%s' "$result" | jq -r '(.permission_denials // [])[0] | select(.) | "\(.tool_name) \(.tool_input.command // .tool_input.file_path // "" | .[0:120])"' 2>/dev/null)
  [ -z "$error" ] || reason="$reason; refused: $error"
  [ "$rc" != 142 ] || reason="timeout after ${QA_TIMEOUT:-1800} s"
  qa_finish "$path" "$started" "$reason"
}

# omac qa contract PATH: one ephemeral, read-only QA agent checks the acceptance contract the agent wrote (#810) against the
# issue, waited for. Prints the outcome (agreed, amend or blocked) then the words for the agent; 1 when the QA gave no answer.
qa_contract() {
  local path number body comments title dossier answer log result input output rc attempt
  omac_path
  project_load "$1"
  path="$PROJECT_PATH"
  [ -n "${OMAC_QA_CMD:-}" ] || command -v claude >/dev/null 2>&1 || { echo "omac qa: no claude to run the QA agent" >&2; return 1; }
  number=$(git -C "$path" rev-parse --abbrev-ref HEAD 2>/dev/null | sed 's/-.*//')
  body=$(issue_context "$number" "$(git -C "$path" rev-parse --abbrev-ref HEAD)" body) || return 1
  comments=$(issue_context "$number" "$(git -C "$path" rev-parse --abbrev-ref HEAD)" comments) || return 1
  title=$(printf '%s' "$body" | sed -n 's/^title:[[:space:]]*//p' | head -1)
  dossier=$(prompt_render qa-contract "number=$number" "title=$title" "path=$path" \
    "issue=$(qa_clip "$body")"$'\n\n'"$(qa_clip "$comments")" "contract=$(cat "$(proof_dir "$path")/acceptance.json" 2>/dev/null)")
  answer="$(proof_dir "$path")/contract-answer.txt"
  log="$(proof_dir "$path")/qa-contract.jsonl"
  for attempt in 1 2; do
    rm -f "$answer"
    : > "$log"
    rc=0
    (cd "$path" && printf '%s' "$dossier" | qa_command "$path" "" "$QA_CONTRACT_TOOLS" "300" > "$log" 2>/dev/null) || rc=$?
    result=$(jq -c 'select(.type? == "result")' "$log" 2>/dev/null | tail -1)
    read -r input output < <(printf '%s' "$result" | jq -r '(.usage // {}) | [((.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)), (.output_tokens // 0)] | @tsv' 2>/dev/null)
    intervention_add "$PROJECT_LABEL" "$number" qa-contract reviewer "${input:-0}" "${output:-0}"
    [ -s "$answer" ] || qa_ran "$log" answer || qa_contract_written "$path" "$result" "$answer"
    [ ! -s "$answer" ] || { cat "$answer"; return 0; }
    mv -f "$log" "$(proof_dir "$path")/qa-contract-$(date +%s)-$attempt.jsonl"
  done
  echo "omac qa contract: the QA gave no answer ($(qa_contract_cause "$result" "$rc" "$(ls -t "$(proof_dir "$path")"/qa-contract-*.jsonl | head -1)"))" >&2
  return 1
}

# qa_contract_written PATH RESULT ANSWER_FILE: an answer the QA wrote in its final message without running omac qa answer
# is taken as if it had run it (the same validation by the Core).
qa_contract_written() {
  local json out
  json=$(qa_written_json "$2" answer)
  [ -n "$json" ] || return 0
  out=$(printf '%s\n' "$json" | qa_contract_core "$1" answer 2>/dev/null) || return 0
  printf '%s\n' "$out" > "$3"
}

# qa_contract_cause RESULT RC LOG: why the contract QA gave no answer: its first permission denial, is_error, timeout (142) or no tool_use.
qa_contract_cause() {
  local cause
  cause=$(printf '%s' "$1" | jq -r '(.permission_denials // [])[0] | select(.) | "refused: \(.tool_name) \(.tool_input.command // .tool_input.file_path // "" | .[0:120])"' 2>/dev/null)
  [ -z "$cause" ] || { echo "$cause"; return; }
  cause=$(printf '%s' "$1" | jq -r 'select(.is_error == true) | "the agent failed: \(.result // "")"' 2>/dev/null | head -1)
  [ -z "$cause" ] || { echo "$cause"; return; }
  [ "$2" != 142 ] || { echo "timeout after 300 s"; return; }
  jq -e 'select(.type? == "assistant") | .message.content[]? | select(.type == "tool_use")' "$3" >/dev/null 2>&1 && echo "a tool was called but no answer was written, log kept as $(basename "$3")" || echo "no tool_use, log kept as $(basename "$3")"
}

# qa_written_json RESULT KIND: the JSON of an omac qa KIND command (verdict, answer) the agent wrote in its final message
# instead of running it, from the stream-json RESULT line; nothing when it wrote none. Validation stays the Core's.
qa_written_json() {
  printf '%s' "$1" | jq -r '.result // empty' 2>/dev/null \
    | KIND="$2" perl -0777 -ne 'print $1 if /omac qa \Q$ENV{KIND}\E\s+(?:\x27[^\x27]*\x27|"[^"]*"|\S+)\s+\x27(\{.*\})\x27/s'
}

# qa_ran LOG KIND: the agent ran omac qa KIND with its Bash tool during the run.
qa_ran() {
  jq -e --arg cmd "omac qa $2" 'select(.type? == "assistant") | .message.content[]? | select(.type == "tool_use" and ((.input.command // "") | startswith($cmd)))' "$1" >/dev/null 2>&1
}

# qa_json_in ARG: the JSON of omac qa verdict|answer on stdout: ARG itself, or stdin when ARG is -. The QA agents give it
# as an argument on one line: under --permission-mode dontAsk, Claude Code never matches a heredoc command against
# --allowedTools, so the heredoc form is refused (#842).
qa_json_in() { if [ "$1" = - ]; then cat; else printf '%s\n' "$1"; fi; }

# qa_keep_shots PATH SINCE_FILE: the screenshots the QA browser saved in the worktree during the run (a file name it is
# given lands in the agent's folder) go to the proof folder, where the cockpit serves them and no commit takes them.
qa_keep_shots() {
  find "$1" -maxdepth 1 -type f -name '*.png' -newer "$2" -exec mv -f {} "$(proof_dir "$1")/" \; 2>/dev/null
}

# omac qa shot PATH URL: a PNG of URL in PATH's proof folder, the fallback when the QA browser cannot start.
qa_shot() {
  local chrome file
  chrome=$(proof_chrome) || { echo "omac qa: no Chrome-family browser" >&2; return 1; }
  project_load "$1"
  file="$(proof_dir "$PROJECT_PATH")/qa-$(date +%s).png"
  proof_capture "$chrome" "$file" "$2" 1440,900 30 2>/dev/null && echo "$file"
}

# omac qa browser PATH
# The --mcp-config JSON for PATH's front, on stdout; the tools to allow are QA_BROWSER_TOOLS.
# omac qa run PATH
# omac qa shot PATH URL
# omac qa contract PATH
# omac qa reopen PATH   (the user lifts an agreed contract's freeze, after the agent proposed a change)
# omac qa answer PATH 'JSON' | -   (the contract QA's answer, from the QA run of omac qa contract)
# omac qa verdict PATH 'JSON' | omac qa verdict PATH -   (the JSON on one line as its argument, or on stdin)
# Exit 0 stored, 1 invalid (the reason on stderr: fix the JSON and send it again), 2 no QA
# running on PATH.
cmd_qa() {
  case "${1:-}" in
    verdict)
      [ -n "${2:-}" ] && [ -n "${3:-}" ] || { echo "usage: omac qa verdict PATH 'JSON'   (or - and the JSON on stdin)" >&2; return 2; }
      qa_json_in "$3" | core_node "$OMAC_HOME/packages/code/core/qa.ts" "$(state_dir)" "$2" ;;
    contract) [ -d "${2:-}" ] || { echo "usage: omac qa contract PATH" >&2; return 2; }; qa_contract "$2" ;;
    reopen)
      [ -d "${2:-}" ] || { echo "usage: omac qa reopen PATH" >&2; return 2; }
      qa_contract_core "$2" reopen && echo "The contract of $2 is open: its agent can write it again." ;;
    answer)
      [ "${OMAC_QA:-}" = 1 ] || { echo "omac qa answer: only the QA run of omac qa contract answers" >&2; return 2; }
      [ -n "${2:-}" ] && [ -n "${3:-}" ] || { echo "usage: omac qa answer PATH 'JSON'   (or - and the JSON on stdin)" >&2; return 2; }
      local out rc
      out=$(qa_json_in "$3" | qa_contract_core "$2" answer); rc=$?
      [ "$rc" = 0 ] || return "$rc"
      printf '%s\n' "$out" > "$(proof_dir "$(project_realpath "$2")")/contract-answer.txt"
      printf '%s\n' "${out%%$'\n'*}" ;;
    browser)
      [ -d "${2:-}" ] || { echo "usage: omac qa browser PATH" >&2; return 2; }
      omac_path
      project_load "$2"
      check_run "$(project_env_get)"
      printf '%s' "$CHECK_URLS" | grep -q '^http://localhost' || { echo "omac qa: no front answers on $2" >&2; return 1; }
      qa_browser_config "$(proof_dir "$PROJECT_PATH")" ;;
    run) [ -d "${2:-}" ] || { echo "usage: omac qa run PATH" >&2; return 2; }; qa_run "$2" ;;
    shot) [ -d "${2:-}" ] && [ -n "${3:-}" ] || { echo "usage: omac qa shot PATH URL" >&2; return 2; }; qa_shot "$2" "$3" ;;
    *) echo "usage: omac qa run PATH | omac qa verdict PATH 'JSON'|- | omac qa contract PATH | omac qa answer PATH 'JSON'|- | omac qa reopen PATH | omac qa browser PATH | omac qa shot PATH URL" >&2; return 2 ;;
  esac
}
