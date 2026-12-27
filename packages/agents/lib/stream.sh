# shellcheck shell=bash
# omac — A Claude agent runs in stream-json, always: `claude -p` behind the
# bridge of stream.ts beside it, in the task's tmux pane. The bridge
# writes the status, the live line and the menu the cockpit reads; what goes
# the other way (a message, a choice) is a file of its inbox, never keys typed
# into a terminal. Sourced by bin/omac.

stream_dir() { printf '%s/%s' "$(project_state stream)" "$1"; }

# Why the bridge cannot run here, nothing when it can: Node 24, and a Claude Code that speaks
# its protocol (OMAC_MIN_CLAUDE, packages/agents/lib/agents.sh). Without them no Claude agent starts.
stream_unready_reason() {
  local current
  serve_node_ready || { echo "Agents need Node 24 or newer (omac doctor)"; return 0; }
  if [ "${1:-claude}" = codex ]; then
    command -v codex >/dev/null 2>&1 || { echo "Install @openai/codex and run codex login"; return 0; }
    codex app-server --help </dev/null >/dev/null 2>&1 || echo "Update @openai/codex for app-server support"
    return 0
  fi
  current=$(agents_version_parse "$(claude --version 2>/dev/null)")
  [ -n "$current" ] || { echo "Claude Code's version is not readable: is claude installed? (omac doctor)"; return 0; }
  [ "$(agents_version_cmp "$current" "$OMAC_MIN_CLAUDE")" != -1 ] \
    || echo "Claude Code $current is too old for the stream-json bridge (minimum $OMAC_MIN_CLAUDE): claude update"
}
stream_ready() { [ -z "$(stream_unready_reason)" ]; }

# The bridge says why it gave up (stream/SESSION/fallen: Claude died under it, or asks for
# /login): you are told once, with the reason, and the file goes.
stream_fallen_file() { printf '%s/fallen' "$(stream_dir "$1")"; }
stream_fallen_notify() {
  local file s reason path
  for file in "$(project_state stream)"/*/fallen; do
    [ -f "$file" ] || continue
    s=$(basename "$(dirname "$file")"); reason=$(head -n 1 "$file")
    path=$(tmx show-options -qv -t "=$s:" @omac_path 2>/dev/null)
    rm -f "$file"
    notify "OMAC" "$s: the stream stopped (${reason:-no reason}): open its task" "agent|$s|${path:-}" blocked
  done
  return 0
}

# A message to the bridge of session $1: KIND prompt (VALUE is the text, a
# message to Claude or the answer to what it asks), key (a choice of `ask`, or
# esc), plan (a choice of the plan's question, $3, with the plan as the user
# left it, $4: Claude goes on with that plan) or set (VALUE is the setting, model or mode, and $4 its new value). One file, written whole, then moved where the bridge reads.
stream_send() {
  local dir file
  dir="$(stream_dir "$1")/inbox"
  mkdir -p "$dir" || return 1
  file="$dir/$(date +%s)-$$-$RANDOM.json"
  case "$2" in
    prompt) jq -cn --arg text "$3" '{kind: "prompt", text: $text}' > "$file.tmp" ;;
    key) jq -cn --arg key "$3" '{kind: "key", key: $key}' > "$file.tmp" ;;
    plan) jq -cn --arg key "$3" --arg plan "$4" '{kind: "plan", key: $key, plan: $plan}' > "$file.tmp" ;;
    set) jq -cn --arg setting "$3" --arg value "$4" '{kind: "set", setting: $setting, value: $value}' > "$file.tmp" ;;
    *) return 1 ;;
  esac && mv "$file.tmp" "$file"
}

stream_forget() { rm -rf "$(stream_dir "$1")"; }

# What a resumed session picks back up of its bridge's last mode and model
# (claude --resume remembers neither): added to PROJECT_AGENT_ARGS.
stream_kept_settings() {
  local file kept_mode="" kept_model=""
  file="$(stream_dir "$1")/settings"
  [ -f "$file" ] && IFS=$'\t' read -r kept_mode kept_model < "$file"
  case "$kept_mode" in acceptEdits|auto|plan) ;; *) kept_mode=$(claude_transcript_mode "$PROJECT_PATH") ;; esac
  case "$kept_mode" in acceptEdits|auto|plan) PROJECT_AGENT_ARGS+=(--permission-mode "$kept_mode") ;; esac
  [ -n "$kept_model" ] && PROJECT_AGENT_ARGS+=(--model "$kept_model")
  return 0
}

# The permission mode a Claude agent starts in when nothing else set one (an issue's plan, the
# mode a resume keeps): OMAC_CLAUDE_PERMISSION_MODE, auto by default; default leaves Claude's own.
claude_default_mode() {
  case "${OMAC_CLAUDE_PERMISSION_MODE:-auto}" in auto|acceptEdits) printf '%s' "${OMAC_CLAUDE_PERMISSION_MODE:-auto}" ;; esac
}
claude_default_mode_args() {
  local arg default
  for arg in ${PROJECT_AGENT_ARGS[@]+"${PROJECT_AGENT_ARGS[@]}"}; do [ "$arg" = --permission-mode ] && return 0; done
  default=$(claude_default_mode)
  [ -n "$default" ] && PROJECT_AGENT_ARGS+=(--permission-mode "$default")
  return 0
}

# The permission mode Claude last noted in PATH's transcript (on each message you send), so a
# resumed conversation keeps auto, accept edits or plan.
claude_transcript_mode() {
  local found
  found=$(transcript_find "$1")
  [ "${found%%$'\t'*}" = claude ] || return 0
  grep -o '"permissionMode":"[A-Za-z]*"' "${found#*$'\t'}" 2>/dev/null | tail -n 1 | sed 's/.*:"\(.*\)"/\1/'
}

# The bridge's command line for session $1 in start mode $2 (project_agent_args),
# the prompt in file $3, $4 non-empty when Claude's plan is approved as it comes, by the product's plan rule (OMAC_PLAN_RULE);
# a plan nobody answered is approved after OMAC_PLAN_WAIT_MINUTES (60, 0 never).
# A resume with nothing to resume starts fresh, and keeps
# the mode and model the bridge last reported.
stream_cmd() {
  local s="$1" mode="$2" file="$3" auto="$4" flags=() state hooks fresh mcp memory
  state=$(project_state ""); state="${state%/}"
  if [ "${5:-claude}" = codex ]; then
    [ -n "$auto" ] && flags+=(--auto-plan)
    [ -z "${OMAC_PLAN_RULE:-}" ] || flags+=(--plan-rule "$OMAC_PLAN_RULE")
    [ "${OMAC_PLAN_WAIT_MINUTES:-60}" -gt 0 ] 2>/dev/null && flags+=(--plan-wait "${OMAC_PLAN_WAIT_MINUTES:-60}")
    if worker_joined; then memory=$(worker_task_memory_dir "$PROJECT_PATH"); mkdir -p "$memory"
    else memory=$(project_memory_ready "${PROJECT_ROOT:-$PROJECT_PATH}"); fi
    flags+=(--memory "$memory")
    if mcp=$(hooks_first OMAC_HOOKS_AGENT_MCP); then flags+=(--omac-mcp "$mcp"); fi
    case "${PROJECT_AGENT_FLOW:-}" in plan|plan-code) flags+=(--planning) ;; esac
    [ "$mode" = prompt ] && [ -n "$file" ] && flags+=(--prompt-file "$file")
    [ "$mode" = resume ] && flags+=(--resume)
    printf '%q ' node "$OMAC_HOME/packages/agents/lib/stream.ts" run "$s" "$state" ${flags[@]+"${flags[@]}"} --
    printf codex
    return 0
  fi
  hooks=$(sess_claude_hooks stream)
  [ -n "$auto" ] && flags+=(--auto-plan --plan-gate)
  [ -z "${OMAC_PLAN_RULE:-}" ] || flags+=(--plan-rule "$OMAC_PLAN_RULE")
  [ "${OMAC_PLAN_WAIT_MINUTES:-60}" -gt 0 ] 2>/dev/null && flags+=(--plan-wait "${OMAC_PLAN_WAIT_MINUTES:-60}")
  [ "$mode" = prompt ] && [ -n "$file" ] && flags+=(--prompt-file "$file")
  fresh=$(printf '%q ' node "$OMAC_HOME/packages/agents/lib/stream.ts" run "$s" "$state" ${flags[@]+"${flags[@]}"} -- claude --settings "$hooks")
  project_agent_args claude "$mode"
  [ "$mode" = resume ] && stream_kept_settings "$s"
  claude_default_mode_args
  printf '%s' "$fresh"
  [ ${#PROJECT_AGENT_ARGS[@]} -gt 0 ] && printf '%q ' "${PROJECT_AGENT_ARGS[@]}"
  if [ "$mode" = resume ] && [ ${#PROJECT_AGENT_ARGS[@]} -gt 0 ]; then
    printf '|| %s' "$fresh"
    [ -n "$(claude_default_mode)" ] && printf -- '--permission-mode %s ' "$(claude_default_mode)"
  fi
  return 0
}
