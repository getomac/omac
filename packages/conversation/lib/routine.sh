# shellcheck shell=bash
# omac — `omac routine run ID RUN`: one routine (#1086), an ephemeral read-only `claude -p` in the project's checkout, waited
# for. The Core (routineRunner.ts, packages/conversation/core) starts it on the routine's cadence; it ends with the run's
# result handed to routines.ts, which leaves it as a message of the inbox. 0 ended (a failure too: it is a message), 75 the budget
# holds it (the next beat retries). Sourced by bin/omac.

ROUTINE_READ_TOOLS='Read,Grep,Glob,WebFetch,WebSearch,Bash(git diff:*),Bash(git log:*),Bash(git show:*),Bash(git grep:*),Bash(git ls-files:*),Bash(gh issue list:*),Bash(gh issue view:*),Bash(gh pr list:*),Bash(gh pr view:*)'

routine_dir() { state_dir; }

# routine_command PATH MODEL [MCP_ROLE] [SECONDS]: the prompt on stdin, the result of claude -p on stdout as one JSON object.
# MODEL empty: Sonnet 5.5, never Claude's own default, which may be its costliest model.
# No MCP server (--strict-mcp-config), unless the product gives the routine claude.ai connectors (ROUTINE_CONNECTORS, a bot's
# metier's, #1490): then those alone, their tools allowed; with MCP_ROLE, omac's own (`omac mcp --role MCP_ROLE`), its tools
# allowed (the role of the routine's handler, granted by the product alone, routine without a handler: propose and read the
# project's proposals, #1933; its project given by --root). ROUTINE_TOOLS, when the product names them
# (#1501), are the only tools allowed: no reading tool, no whole connector. ROUTINE_NO_TOOLS=1 (a chain's agent, #1582): no
# tool at all (--tools ""), no connector, a few turns.
routine_command() {
  local config_dir models seconds="${4:-1800}" mcp=(--strict-mcp-config) settings tools="$ROUTINE_READ_TOOLS" known connector_tools connected turns=40 tool_flags
  config_dir=$(project_run_claude_dir "$1")
  if [ -n "${OMAC_ROUTINE_CMD:-}" ]; then
    ( claude_account_env "$config_dir"; OMAC_ROUTINE=1 qa_timed "$seconds" bash -c "$OMAC_ROUTINE_CMD" )
    return
  fi
  settings=$(supervised_hooks "$(state_file routine-hooks.json)")
  [ "${ROUTINE_NO_TOOLS:-}" != 1 ] || ROUTINE_CONNECTORS=""
  known=$(claude_connectors_known "$config_dir")
  connector_tools=$(claude_connector_tools "${ROUTINE_CONNECTORS:-}" "$known")
  if [ -n "$connector_tools" ]; then
    mcp=()
    tools="$tools,$connector_tools"
    connected=$(state_file "routine-hooks-$(state_slug "$PROJECT_ROOT").json")
    jq --argjson connectors "$(claude_connector_settings "$ROUTINE_CONNECTORS" "$known")" '. + $connectors' "$settings" | state_write "$connected"
    settings="$connected"
  fi
  if [ -n "${3:-}" ]; then
    mcp+=(--mcp-config "$(mcp_config "$3" "" "$1")")
    tools="$tools,mcp__omac"
  fi
  [ -z "${ROUTINE_TOOLS:-}" ] || tools="$ROUTINE_TOOLS"
  tool_flags=(--allowedTools "$tools")
  if [ "${ROUTINE_NO_TOOLS:-}" = 1 ]; then
    tool_flags=(--tools "")
    turns=3
  fi
  models=(--model "${2:-claude-sonnet-5-6}")
  (
    claude_account_env "$config_dir"
    TMPDIR=$(agent_tmpdir_make || printf %s "${TMPDIR:-/tmp}"); export TMPDIR
    OMAC_ROUTINE=1 qa_timed "$seconds" claude -p --output-format json \
      --permission-mode dontAsk --no-session-persistence ${mcp[@]+"${mcp[@]}"} --setting-sources project,local --disable-slash-commands --max-turns "$turns" "${models[@]}" \
      --settings "$settings" "${tool_flags[@]}"
  )
}

# routine_task NAME TEXT: the task of the routine, from its file under packages/conversation/prompts/routines/
# (prompts.local/routines/ first) or its text.
routine_task() {
  local file
  if [ -n "$1" ]; then
    for file in "$OMAC_HOME/prompts.local/routines/$1" "$OMAC_HOME/packages/conversation/prompts/routines/$1"; do
      [ -s "$file" ] && { cat "$file"; return 0; }
    done
    return 1
  fi
  printf '%s' "$2"
}

# routine_end RUN JSON: the run's result to the Core.
routine_end() {
  local file rc=0
  file=$(mktemp "${TMPDIR:-/tmp}/omac-routine.XXXXXX") || return 1
  printf '%s' "$2" > "$file"
  core_node routines.ts "$(routine_dir)" finish "$1" "$file" || rc=$?
  rm -f "$file"
  return "$rc"
}

routine_fail() { routine_end "$1" "$(jq -nc --arg reason "$2" '{ok: false, reason: $reason}')"; }

# routine_script COMMAND [ID]: a routine's script (#1721), run by omac itself in the project's root before its agent, which never
# runs it nor sees what it reads; bounded by OMAC_ROUTINE_SCRIPT_SECONDS, no stdin. Its stdout on stdout, cut to
# OMAC_ROUTINE_SCRIPT_MAX_BYTES. Failing (an exit code, the time out): the sentence that says it, with the last lines of its
# stderr, on stdout, and non-zero. With ID, the routine has secrets (#1878): `routines.ts secrets` gives them, ENV=value each
# ended by NUL and an empty item last, read and exported in the script's own subshell alone (never an argument, never the
# agent's), and each value is masked as [secret ENV] in its stdout and stderr before they are read (the masking failing,
# neither is passed on and the run fails); refused (its script changed since), the script is not run.
routine_script() {
  local dir rc=0 seconds="${OMAC_ROUTINE_SCRIPT_SECONDS:-120}" max="${OMAC_ROUTINE_SCRIPT_MAX_BYTES:-20000}" size names ended pair
  dir=$(mktemp -d "${TMPDIR:-/tmp}/omac-routine-script.XXXXXX") || return 1
  (
    cd "$PROJECT_ROOT" || exit 1
    names="" ended="" pair="" code=0
    if [ -n "${2:-}" ]; then
      while IFS= read -r -d '' pair; do
        if [ -z "$pair" ]; then ended=1; else export "${pair?}"; names="$names ${pair%%=*}"; fi
      done < <(core_node routines.ts "$(routine_dir)" secrets "$2" "$1" 2> "$dir/refused")
      [ -n "$ended" ] || { [ -s "$dir/refused" ] || echo "no answer" > "$dir/refused"; exit 1; }
      rm -f "$dir/refused"
    fi
    qa_timed "$seconds" bash -c "$1" < /dev/null > "$dir/out" 2> "$dir/err" || code=$?
    if [ -n "$names" ] && ! OMAC_SECRET_NAMES="$names" perl -0777 -pi -e 'for my $n (sort { length($ENV{$b}) <=> length($ENV{$a}) } split " ", $ENV{OMAC_SECRET_NAMES}) { my $v = $ENV{$n}; s/\Q$v\E/[secret $n]/g if length $v }' "$dir/out" "$dir/err"; then
      rm -f "$dir/out" "$dir/err"
      : > "$dir/unmasked"
      exit 1
    fi
    exit "$code"
  ) || rc=$?
  if [ -e "$dir/refused" ]; then
    printf "The routine's script was not run: %s" "$(tail -n 1 "$dir/refused" | sed 's/^omac routine: //')"
    rc=1
  elif [ -e "$dir/unmasked" ]; then
    printf "The routine's script output could not be masked: neither it nor its errors were passed on"
    rc=1
  elif [ "$rc" -eq 0 ]; then
    head -c "$max" "$dir/out"
    size=$(wc -c < "$dir/out")
    [ "$((size))" -le "$max" ] || printf '\n(cut: the first %s bytes of %s)' "$max" "$((size))"
  else
    if [ "$rc" -eq 142 ]; then printf "The routine's script did not end within %s s" "$seconds"; else printf "The routine's script failed (code %s)" "$rc"; fi
    [ ! -s "$dir/err" ] || printf ': %s' "$(tail -n 5 "$dir/err")"
  fi
  rm -rf "$dir"
  [ "$rc" -eq 0 ]
}

# What a routine's run cost, told to the product (OMAC_HOOKS_ROUTINE_RAN, called with PROJECT NAME INPUT OUTPUT tokens):
# omac counts it among the orchestrator's interventions (intervention_routine, packages/code/lib/interventions.sh).
# What the product adds first (OMAC_HOOKS_ROUTINE_AGENT, called with ROOT and the routine's handler): a block before the prompt in ROUTINE_BRIEF,
# a model in ROUTINE_MODEL when the routine names none, its claude.ai connectors in ROUTINE_CONNECTORS; failing, the run fails
# with ROUTINE_BRIEF as its reason (a bot's metier, packages/code/lib/bot.sh). Its report once it is in the inbox
# (OMAC_HOOKS_ROUTINE_REPORTED, called with ROOT NAME REPORT HANDLER): a bot's companion is told it. The hook may also name the only
# tools the routine is allowed (ROUTINE_TOOLS, comma-separated). A routine with a handler gets its brief after its prompt
# (`routines.ts brief`, the handlers of OMAC_ROUTINE_HANDLERS loaded), and its handler's MCP role omac's MCP server; one without a handler, the role routine (routineLaunch).
# A chain (#1582) gets the new items of its sources in that brief; the hook is told it (a third argument, chain), and its
# agent has no connector, and no tool unless the chain allows the reading ones. A routine's script (routine_script) runs
# before its agent, with the secrets the user gave it (#1878), its output in the prompt after the task, those secrets masked;
# failing, it ends the run and no agent is called.
routine_run() {
  local id="$1" run="$2" json root name file text model task prompt resources blocked out rc=0 result input output report brief role seconds handler chain tools script script_out secrets
  [ -n "$id" ] && [ -n "$run" ] || { echo "usage: omac routine run ID RUN" >&2; return 2; }
  omac_path
  export OMAC_ROUTINE_HANDLERS="${OMAC_ROUTINE_HANDLERS:-}"
  json=$(core_node routines.ts "$(routine_dir)" get "$id") || return 1
  root=$(jq -r '.root' <<< "$json"); name=$(jq -r '.name' <<< "$json"); file=$(jq -r '.promptFile' <<< "$json")
  text=$(jq -r '.prompt' <<< "$json"); model=$(jq -r '.model' <<< "$json")
  role=$(jq -r '.mcpRole // ""' <<< "$json"); handler=$(jq -r '.handler // ""' <<< "$json"); seconds=$(jq -r '.timeoutSeconds // 1800' <<< "$json")
  chain=$(jq -r 'if .chain then "chain" else "" end' <<< "$json"); tools=$(jq -r '.tools // false' <<< "$json")
  script=$(jq -r '.script // ""' <<< "$json"); secrets=$(jq -r 'if (.secrets // []) | length > 0 then .id else "" end' <<< "$json")
  agent_project_load "$root" || { routine_fail "$run" "the project $root is not known"; return 0; }
  blocked=$(usage_blocked "$root")
  if [ -n "$blocked" ]; then
    core_node routines.ts "$(routine_dir)" hold "$run" "$blocked"
    echo "held: $blocked"
    return 75
  fi
  [ -n "${OMAC_ROUTINE_CMD:-}" ] || command -v claude >/dev/null 2>&1 || { routine_fail "$run" "there is no claude to run the routine"; return 0; }
  task=$(routine_task "$file" "$text") || { routine_fail "$run" "the prompt file $file does not exist"; return 0; }
  ROUTINE_BRIEF=""; ROUTINE_MODEL=""; ROUTINE_CONNECTORS=""; ROUTINE_TOOLS=""; ROUTINE_NO_TOOLS=""
  hooks_all OMAC_HOOKS_ROUTINE_AGENT "$PROJECT_ROOT" "$handler" "$chain" || { routine_fail "$run" "$ROUTINE_BRIEF"; return 0; }
  if [ -n "$chain" ]; then
    ROUTINE_CONNECTORS=""; ROUTINE_TOOLS=""
    [ "$tools" = true ] || ROUTINE_NO_TOOLS=1
  fi
  [ -n "$model" ] || model="$ROUTINE_MODEL"
  prompt=$(prompt_render routine "name=$name" "project=$PROJECT_LABEL" "date=$(date '+%Y-%m-%d %H:%M')" "task=$task")
  [ -z "$ROUTINE_BRIEF" ] || prompt="$ROUTINE_BRIEF"$'\n\n'"$prompt"
  if [ -n "$script" ]; then
    script_out=$(routine_script "$script" "$secrets") || { routine_end "$run" "$(jq -nc --arg reason "$script_out" '{ok: false, script: true, reason: $reason}')"; return 0; }
    prompt="$prompt"$'\n\n'"$(prompt_render routine-script "command=$script" "output=$script_out")"
  fi
  brief=$(core_node routines.ts "$(routine_dir)" brief "$id") || { routine_fail "$run" "its handler could not write its brief"; return 0; }
  [ -z "$brief" ] || prompt="$prompt"$'\n\n'"$brief"
  resources=$(project_resources_block "$PROJECT_ROOT")
  [ -z "$resources" ] || prompt="$prompt"$'\n\n'"$resources"
  out=$(cd "$PROJECT_ROOT" && printf '%s' "$prompt" | routine_command "$PROJECT_ROOT" "$model" "$role" "$seconds" 2>/dev/null) || rc=$?
  result=$(printf '%s' "$out" | jq -c 'select(type == "object")' 2>/dev/null | tail -1)
  if [ -z "$result" ]; then
    routine_fail "$run" "the agent ended without a result (code $rc)"
    return 0
  fi
  read -r input output < <(jq -r '(.usage // {}) | [((.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)), (.output_tokens // 0)] | @tsv' <<< "$result")
  hooks_run OMAC_HOOKS_ROUTINE_RAN "$PROJECT_LABEL" "$name" "${input:-0}" "${output:-0}"
  routine_end "$run" "$(jq -c --argjson rc "$rc" '
    {ok: ((.is_error // false) == false and $rc == 0), text: (.result // ""), reason: (if (.is_error // false) then (.result // "the agent failed") else "the agent exited \($rc)" end),
     durationMs: .duration_ms, inputTokens: ((.usage.input_tokens // 0) + (.usage.cache_read_input_tokens // 0) + (.usage.cache_creation_input_tokens // 0)),
     outputTokens: (.usage.output_tokens // 0), costUsd: .total_cost_usd} | with_entries(select(.value != null))' <<< "$result")" || return
  report=$(jq -r --argjson rc "$rc" 'if (.is_error // false) == false and $rc == 0 then .result // "" else "" end' <<< "$result")
  hooks_run OMAC_HOOKS_ROUTINE_REPORTED "$PROJECT_ROOT" "$name" "$report" "$handler"
  return 0
}

# routine_act ROOT CONNECTOR TOOLS PROMPT: a card of To do accepted (a mail draft, an Asana change, a Slack message, #1572,
# packages/conversation/core/agentProposals.ts), done at once by a short agent without session in the project's
# checkout, on its account's claude.ai CONNECTOR, allowed only TOOLS (comma-separated), of OMAC_PROPOSAL_MODEL. Its fields as
# JSON on stdin go in the prompt PROMPT; its final text on stdout ends with the JSON line the Core reads. Fails (non-zero,
# the reason on stdout) when the project is unknown, the budget holds it or it ends without a result.
routine_act() {
  local root="$1" connector="$2" tools="$3" name="$4" fields prompt out result rc=0 blocked
  [ -n "$root" ] && [ -n "$connector" ] && [ -n "$tools" ] && [ -n "$name" ] || { echo "usage: omac routine act ROOT CONNECTOR TOOLS PROMPT < FIELDS" >&2; return 2; }
  fields=$(cat)
  omac_path
  agent_project_load "$root" || { echo "the project $root is not known"; return 1; }
  blocked=$(usage_blocked "$root")
  [ -z "$blocked" ] || { echo "held by the budget: $blocked"; return 1; }
  [ -n "${OMAC_ROUTINE_CMD:-}" ] || command -v claude >/dev/null 2>&1 || { echo "there is no claude to run it"; return 1; }
  prompt=$(prompt_render "$name" "fields=$fields") || { echo "no prompt $name"; return 1; }
  out=$(cd "$PROJECT_ROOT" && printf '%s' "$prompt" | ROUTINE_CONNECTORS="$connector" ROUTINE_TOOLS="$tools" routine_command "$PROJECT_ROOT" "${OMAC_PROPOSAL_MODEL:-haiku}" "" 180 2>/dev/null) || rc=$?
  result=$(printf '%s' "$out" | jq -c 'select(type == "object")' 2>/dev/null | tail -1)
  [ -n "$result" ] || { echo "the agent ended without a result (code $rc)"; return 1; }
  jq -r '.result // ""' <<< "$result"
  [ "$(jq -r '.is_error // false' <<< "$result")" = false ] && [ "$rc" -eq 0 ]
}

# What reads Gmail and Google Calendar for omac itself (#2130), named one by one, and what is taken out of the session so
# that the agent is not even told of it: the connectors' other tools, by their verbs. Denied or not, no other tool is allowed.
ROUTINE_CONNECTOR_READS='["mcp__claude_ai_Gmail__search_threads", "mcp__claude_ai_Gmail__list_labels", "mcp__claude_ai_Google_Calendar__list_events"]'
ROUTINE_CONNECTOR_REST='["Gmail__get_*", "Gmail__list_drafts", "Gmail__list_filters", "Gmail__create_*", "Gmail__update_*", "Gmail__delete_*", "Gmail__send_*", "Gmail__reply*", "Gmail__forward*", "Gmail__label_*", "Gmail__unlabel_*", "Gmail__apply_*", "Gmail__trash_*", "Gmail__untrash_*", "Gmail__mark_*", "Gmail__unmark_*", "Google_Calendar__get_*", "Google_Calendar__list_calendars", "Google_Calendar__search_*", "Google_Calendar__suggest_*", "Google_Calendar__create_*", "Google_Calendar__update_*", "Google_Calendar__delete_*", "Google_Calendar__respond_*"]'

# routine_read ROOT: the calls on stdin (a JSON list of {tool, input}) made at once on ROOT's Claude account's connectors by an
# agent stopped before it answers (--max-turns 1): what it streams on stdout, for the Core to take the tools' answers from
# (packages/conversation/core/connectorCards.ts); it never reads them. The only calls made, and tools allowed, are those of
# ROUTINE_CONNECTOR_READS, whatever else is given. 75 when the budget holds it, 1 when the project is unknown or there is no claude.
routine_read() {
  local root="$1" calls tools rest prompt blocked config_dir settings connectors
  calls=$(jq -c --argjson reads "$ROUTINE_CONNECTOR_READS" 'select(type == "array") | map(select(.tool | IN($reads[])))' 2>/dev/null)
  tools=$(jq -r '[.[].tool] | unique | join(",")' <<< "${calls:-[]}")
  [ -n "$root" ] && [ -n "$tools" ] || { echo "usage: omac routine read ROOT < CALLS" >&2; return 2; }
  omac_path
  agent_project_load "$root" || { echo "the project $root is not known"; return 1; }
  blocked=$(usage_blocked "$root")
  [ -z "$blocked" ] || { echo "$blocked"; return 75; }
  command -v claude >/dev/null 2>&1 || { echo "there is no claude to read it"; return 1; }
  config_dir=$(project_run_claude_dir "$PROJECT_ROOT")
  connectors=$(jq -r '[splits(",") | split("__")[1] | sub("^claude_ai_"; "")] | unique | join(" ")' <<< "\"$tools\"")
  settings=$(claude_connector_settings "$connectors" "$(claude_connectors_known "$config_dir")")
  rest=$(jq -nr --argjson rest "$ROUTINE_CONNECTOR_REST" --argjson reads "$ROUTINE_CONNECTOR_READS" --arg tools "$tools" \
    '[($rest[] | "mcp__claude_ai_" + .), ($reads[] | select(IN($tools | splits(",")) | not))] | join(",")')
  prompt=$(prompt_render connector-read "calls=$(jq -r '.[] | "- `\(.tool)` with `\(.input | tojson)`"' <<< "$calls")") || { echo "no prompt connector-read"; return 1; }
  (
    claude_account_env "$config_dir"
    TMPDIR=$(agent_tmpdir_make || printf %s "${TMPDIR:-/tmp}"); export TMPDIR
    cd "$PROJECT_ROOT" || exit 1
    printf '%s' "$prompt" | MAX_MCP_OUTPUT_TOKENS=200000 CLAUDE_CODE_MCP_STARTUP_WAIT_MS=30000 OMAC_ROUTINE=1 qa_timed 120 claude -p --output-format stream-json --verbose \
      --permission-mode dontAsk --no-session-persistence --setting-sources "" --disable-slash-commands --max-turns 1 --model haiku \
      --system-prompt "You call the tools you are told to, once each, and write nothing." --tools "" --allowedTools "$tools" --disallowedTools "$rest" --settings "$settings" 2>/dev/null
  )
  return 0
}

cmd_routine() {
  case "${1:-}" in
    run) shift; routine_run "${1:-}" "${2:-}" ;;
    act) shift; routine_act "${1:-}" "${2:-}" "${3:-}" "${4:-}" ;;
    read) shift; routine_read "${1:-}" ;;
    *) echo "usage: omac routine run ID RUN | act ROOT CONNECTOR TOOLS PROMPT < FIELDS | read ROOT < CALLS" >&2; return 2 ;;
  esac
}
