# shellcheck shell=bash
# omac — The journal of the commands an agent really ran (#1110): the Bash commands of a Claude session, from its hooks
# (PreToolUse notes the start, PostToolUse and PostToolUseFailure the end), with exit code, duration and the start and end of
# the output, secrets masked and size bounded here, then written by packages/agents/core/commands.ts (table task_commands), never by the bash.

COMMAND_OUTPUT_RAW_MAX=16384

# The values of the checkout's .env files, one per line, that an output could repeat on its own (6 characters or more).
command_env_values() {
  local file line value
  for file in "$1"/.env "$1"/.env.*; do
    [ -f "$file" ] || continue
    case "$file" in *.example|*.sample|*.dist) continue ;; esac
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ''|'#'*) continue ;; esac
      value=${line#*=}
      value=${value#\"}; value=${value%\"}; value=${value#\'}; value=${value%\'}
      [ "${#value}" -ge 6 ] && case "$value" in *$'\n'*) ;; *) printf '%s\n' "$value" ;; esac
    done < "$file"
  done
}

# command_redact CHECKOUT: stdin with its secrets masked (redact, and the values of CHECKOUT's .env files).
command_redact() {
  local text value
  text=$(redact)
  while IFS= read -r value; do
    [ -z "$value" ] || text=${text//"$value"/<secret>}
  done < <(command_env_values "$1")
  printf '%s' "$text"
}

# command_clip: stdin reduced to its first and last COMMAND_OUTPUT_RAW_MAX bytes before the mask runs.
command_clip() {
  local file size
  file=$(mktemp "${TMPDIR:-/tmp}/omac-cmd.XXXXXX") || return 1
  cat > "$file"
  size=$(wc -c < "$file" | tr -d ' ')
  if [ "$size" -gt $((COMMAND_OUTPUT_RAW_MAX * 2)) ]; then
    { head -c "$COMMAND_OUTPUT_RAW_MAX" "$file"; printf '\n'; tail -c "$COMMAND_OUTPUT_RAW_MAX" "$file"; }
  else cat "$file"; fi
  rm -f "$file"
}

command_start_dir() { printf '%s/%s.cmd' "$(sess_status_dir)" "$1"; }

command_now_ms() { perl -MTime::HiRes=time -e 'printf "%d", time() * 1000' 2>/dev/null || echo $(( $(date +%s) * 1000 )); }

# command_journal_start NAME INPUT: the start of a Bash command (PreToolUse's payload).
command_journal_start() {
  local name="$1" input="$2" id dir
  [ "$(jq -r '.tool_name // empty' <<< "$input" 2>/dev/null)" = Bash ] || return 0
  id=$(jq -r '.tool_use_id // empty' <<< "$input" 2>/dev/null)
  case "$id" in ''|*[!a-zA-Z0-9_-]*) return 0 ;; esac
  dir=$(command_start_dir "$name")
  mkdir -p "$dir" && command_now_ms > "$dir/$id"
  find "$dir" -type f -mmin +120 -delete 2>/dev/null
  return 0
}

# command_task_path NAME INPUT: the worktree the command ran in: the session's, else the payload's cwd checkout.
command_task_path() {
  local name="$1" input="$2" cwd top
  cwd=$(tmx show-options -qv -t "=$name:" @omac_path 2>/dev/null)
  [ -n "$cwd" ] || cwd=$(jq -r '.cwd // empty' <<< "$input" 2>/dev/null)
  top=$(project_checkout_of "${cwd:-$PWD}") || return 1
  project_realpath "$top"
}

# The file where a worker keeps the commands of task PATH for its daemon to relay to the Core (#1158), one JSON line each.
command_relay_file() { printf '%s/commands/%s.jsonl' "$(state_dir)" "$(basename "$(proof_dir "$1")")"; }

# command_journal_record NAME INPUT ok|failed: the end of a Bash command (PostToolUse's or PostToolUseFailure's payload).
# On a worker, which has no omac.db, a line of command_relay_file with the time it ended, that its daemon relays as a fact
# the Core writes in the journal (#1158).
command_journal_record() {
  local name="$1" input="$2" outcome="$3" task id started now duration="" command output code="" failed=0 json state relay
  [ "$(jq -r '.tool_name // empty' <<< "$input" 2>/dev/null)" = Bash ] || return 0
  task=$(command_task_path "$name" "$input") || return 0
  command=$(jq -r '.tool_input.command // empty' <<< "$input" 2>/dev/null)
  [ -n "$command" ] || return 0
  if [ "$outcome" = failed ]; then
    failed=1
    output=$(jq -r '.error // (.tool_response | strings) // ""' <<< "$input" 2>/dev/null)
    code=$(printf '%s' "$output" | sed -nE '1s/^Exit code ([0-9]+).*/\1/p')
  else
    code=0
    output=$(jq -r '.tool_response | if type == "object" then ((.stdout // "") + (if (.stderr // "") != "" then "\n" + .stderr else "" end)) else (. // "" | tostring) end' <<< "$input" 2>/dev/null)
    [ "$(jq -r '.tool_response.interrupted // false' <<< "$input" 2>/dev/null)" != true ] || { failed=1; code=""; }
  fi
  id=$(jq -r '.tool_use_id // empty' <<< "$input" 2>/dev/null)
  if [ -n "$id" ] && [ -r "$(command_start_dir "$name")/$id" ]; then
    started=$(cat "$(command_start_dir "$name")/$id"); now=$(command_now_ms)
    duration=$((now - started))
    rm -f "$(command_start_dir "$name")/$id"
  fi
  if [ -z "$duration" ]; then
    duration=$(jq -r '.duration_ms | numbers | select(. >= 0) | floor' <<< "$input" 2>/dev/null)
  fi
  command=$(printf '%s' "$command" | command_clip | command_redact "$task")
  output=$(printf '%s' "$output" | command_clip | command_redact "$task")
  json=$(mktemp -d "${TMPDIR:-/tmp}/omac-cmd.XXXXXX") || return 1
  printf '%s' "$command" > "$json/command"; printf '%s' "$output" > "$json/output"
  jq -n --arg path "$task" --rawfile command "$json/command" --rawfile output "$json/output" --arg code "$code" --arg duration "$duration" --argjson failed "$failed" \
    '{path: $path, command: $command, output: $output, failed: ($failed == 1), exitCode: (if $code == "" then null else ($code | tonumber) end), durationMs: (if $duration == "" then null else ($duration | tonumber) end)}' > "$json/entry.json"
  if worker_joined; then
    relay=$(command_relay_file "$task")
    mkdir -p "$(dirname "$relay")" && jq -c --argjson ended "$(command_now_ms)" '. + {ended: $ended}' "$json/entry.json" >> "$relay"
  else
    state=$(state_dir)
    core_node commands.ts "$state" record "$json/entry.json" 2>/dev/null
  fi
  rm -rf "$json"
  return 0
}

# command_journal_summary PATH: what the loop's review reads of the task's journal.
command_journal_summary() {
  core_node commands.ts "$(state_dir)" summary "$1" 2>/dev/null || echo "no command journal available"
}
