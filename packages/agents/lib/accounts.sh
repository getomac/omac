# shellcheck shell=bash
# omac — The coding agents a checkout runs and Claude's accounts: which agent, its session's name, its arguments for a
# start mode, the Claude folder of a project or a task, the sign-ins and the claude.ai connectors. Sourced by bin/omac.

# agent_project_load PATH: PROJECT_* for the checkout at PATH, as the product loads a project (OMAC_HOOKS_PROJECT_LOAD:
# project_load, packages/code/lib/project.sh): its root, label and title, its agent's settings and the account its task runs on.
agent_project_load() { hooks_run OMAC_HOOKS_PROJECT_LOAD "$@"; }

# The agents offered: installed, signed in when that can be told (provider_ready),
# and not hidden in ⌘, › Agents (OMAC_AGENTS_HIDDEN).
project_agents() {
  local a
  for a in ${OMAC_AGENTS:-claude codex}; do
    command -v "$a" >/dev/null 2>&1 || continue
    provider_hidden "$a" && continue
    if [ "$a" = codex ] && [ "${1:-}" != pool ]; then
      codex_available || continue
    fi
    provider_ready "$a" && printf '%s\n' "$a"
  done
}

# A named Codex account works even when the default account is signed out.
codex_available() {
  local dir entries
  codex_signed_in "${PROJECT_CODEX_HOME:-}" && return 0
  entries=$(pool_entries "${PROJECT_ROOT:-$PWD}") || return 1
  while IFS= read -r dir; do
    codex_signed_in "$dir" && return 0
  done < <(jq -r '.[] | select(.active and .agent == "codex") | .dir' <<< "$entries")
  return 1
}

# Why no agent is offered: the first one installed but not signed in, else none installed; with the command that fixes it.
agents_unready_reason() {
  local a name
  for a in ${OMAC_AGENTS:-claude codex}; do
    command -v "$a" >/dev/null 2>&1 && ! provider_hidden "$a" || continue
    [ "$a" != codex ] || { printf 'Codex is not signed in: codex login'; return 0; }
    name="$a"; [ "$a" = claude ] && name=Claude
    printf '%s is not signed in: %s, then /login' "$name" "$a"; return 0
  done
  printf 'No coding agent installed (%s): curl -fsSL https://claude.ai/install.sh | bash' "${OMAC_AGENTS:-claude codex}"
}

# The agent's name, its tmux session's: `shop` for a main checkout, `shop-184`
# for an issue's worktree (`184-…`), `shop-feat-pay` for another, or
# PROJECT_AGENT_NAME when set. Names are [a-z][a-z0-9_-]{0,31} and unique
# among live agents, so a taken one gets -2, -3…
project_agent_slug() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9_-' '-' | sed -E 's/^-+//; s/-+$//'
}

project_agent_base_name() {
  local name branch="$PROJECT_BRANCH"
  name="${PROJECT_AGENT_NAME:-}"
  if [ -z "$name" ]; then
    name=$(project_agent_slug "${PROJECT_AGENT_LABEL:-$PROJECT_LABEL}")
    if [ -n "$PROJECT_WORKTREE" ]; then
      case "$branch" in
        [0-9]*-*) name="$name-${branch%%-*}" ;;
        *)        name="$name-$(project_agent_slug "${branch:-$(basename "$PROJECT_PATH")}")" ;;
      esac
    fi
  fi
  case "$name" in [a-z]*) ;; *) name="a-$name" ;; esac
  name="${name:0:29}"; printf '%s' "${name%-}"
}

project_agent_name() {
  local base taken name i=2
  base=$(project_agent_base_name); name="$base"
  taken=$(sess_agents | cut -f6; command -v tmux >/dev/null 2>&1 && tmx list-sessions -F '#{session_name}' 2>/dev/null)
  while grep -qxF "$name" <<< "$taken"; do name="$base-$i"; i=$((i + 1)); done
  printf '%s' "$name"
}

# A name omac runs as an agent (not "-", not empty), whether it is signed in or not.
project_agent_known() {
  local agent="$1" a
  [ -n "$agent" ] || return 1
  for a in ${OMAC_AGENTS:-claude codex}; do [ "$a" = "$agent" ] && return 0; done
  return 1
}

project_agent_get() {
  local agent; agent=$(project_kv_get project-agent "")
  if project_agent_known "$agent"; then printf '%s' "$agent"; else project_agents | head -1; fi
}

project_agent_set() { project_kv_set project-agent "$1"; }

project_issue_agents() { project_agents; }

project_issue_agent_get() {
  local agent; agent=$(project_kv_get issue-agent "")
  project_agent_known "$agent" || agent=$(project_agent_get)
  printf '%s' "$agent"
}

project_issue_agent_set() { project_kv_set issue-agent "$1"; }

# Which agent works on this checkout; the last choice is preselected, and
# there is nothing to ask with a single agent installed.
project_agent_pick() {
  local agents choice
  [ -n "${OMAC_START_AGENT:-}" ] && { printf '%s' "$OMAC_START_AGENT"; return 0; }
  # On an issue (a template set), the agents that take issues.
  if [ -n "${PROJECT_AGENT_TEMPLATE:-}" ]; then agents=$(project_issue_agents); else agents=$(project_agents); fi
  [ -z "$agents" ] && { notify "OMAC" "$(agents_unready_reason)"; return 1; }
  [ "$(wc -l <<< "$agents")" -eq 1 ] && { printf '%s' "$agents"; return 0; }
  # From the cockpit, nothing asked: the last choice for this checkout.
  if omac_board; then
    if [ -n "${PROJECT_AGENT_TEMPLATE:-}" ]; then project_issue_agent_get; else project_agent_get; fi
    return 0
  fi
  choice=$(choose_from "$agents" "Agent for $PROJECT_TITLE")
  [ -n "$choice" ] && printf '%s' "$choice"
}

# Claude's accounts. A project names its own Claude config folder
# (PROJECT_CLAUDE_CONFIG_DIR) and its agents run with CLAUDE_CONFIG_DIR set to
# it: another sign-in, other transcripts and plans. An empty folder is the
# default account, the one omac itself runs under: such an agent gets it in
# OMAC_CLAUDE_DEFAULT_DIR, so that the omac it calls does not take its own
# CLAUDE_CONFIG_DIR for the default.
# claude_account_env DIR: a `claude -p` run in this shell uses the project's account DIR; with none, the default
# account, never the caller's: an agent of another workspace (its CLAUDE_CONFIG_DIR, OMAC_CLAUDE_DEFAULT_DIR set) that
# runs omac for a project on the default account must not lend it its own (#1684). Never CLAUDE_CONFIG_DIR=~/.claude
# for the default: Claude Code names its keychain entry after the folder it is given, and the default login is the
# entry without one ("Not logged in").
claude_account_env() {
  if [ -n "$1" ]; then
    export CLAUDE_CONFIG_DIR="$1" OMAC_CLAUDE_DEFAULT_DIR="$(claude_default_dir)" CLAUDE_CODE_OAUTH_TOKEN= ANTHROPIC_API_KEY=
    return 0
  fi
  [ -n "${OMAC_CLAUDE_DEFAULT_DIR:-}" ] || return 0
  if [ "$OMAC_CLAUDE_DEFAULT_DIR" = "$HOME/.claude" ]; then unset CLAUDE_CONFIG_DIR; else export CLAUDE_CONFIG_DIR="$OMAC_CLAUDE_DEFAULT_DIR"; fi
}

claude_default_dir() { printf '%s' "${OMAC_CLAUDE_DEFAULT_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}}"; }

# The folder as the agent gets it: ~ expanded, no trailing slash, empty when it
# is the default one. Claude names its keychain entry after a hash of this very
# string, so omac must always spell it the same way.
claude_dir_clean() {
  local dir="${1:-}"
  case "$dir" in "~") dir="$HOME" ;; "~/"*) dir="$HOME/${dir#\~/}" ;; esac
  while [ ${#dir} -gt 1 ] && [ "${dir%/}" != "$dir" ]; do dir="${dir%/}"; done
  [ -n "$dir" ] && [ "$dir" = "$(claude_default_dir)" ] && dir=""
  printf '%s' "$dir"
}

claude_home() { printf '%s' "${1:-$(claude_default_dir)}"; }

# Where Claude Code keeps the sign-in of the folder $1 (empty: the default
# account) in the macOS keychain: `Claude Code-credentials`, then the first 8
# hex digits of the SHA-256 of the folder for any other.
claude_keychain_service() {
  [ -n "${1:-}" ] || { printf 'Claude Code-credentials'; return; }
  printf 'Claude Code-credentials-%s' "$(printf '%s' "$1" | claude_sha256 | cut -c1-8)"
}

# The sign-in of the folder $1, as Claude Code stores it. Only ever in a
# variable or a pipe.
# The sign-in of the folder $1: the keychain's, or the file's (Linux, or a Claude Code run where
# the keychain was locked, as over SSH). With both, the one whose access token lasts longer: a
# Claude Code that renewed it into the file leaves the keychain's lapsed.
claude_credentials() {
  local dir="${1:-}" keychain="" file
  on_linux || keychain=$(security find-generic-password -s "$(claude_keychain_service "$dir")" -w 2>/dev/null)
  file=$(cat "$(claude_home "$dir")/.credentials.json" 2>/dev/null)
  if [ -n "$keychain" ] && [ -n "$file" ]; then
    jq -sr 'if ((.[1].claudeAiOauth.expiresAt? // 0) > (.[0].claudeAiOauth.expiresAt? // 0)) then 1 else 0 end' \
      <(printf '%s' "$keychain") <(printf '%s' "$file") 2>/dev/null | grep -qx 1 && keychain=""
  fi
  printf '%s' "${keychain:-$file}"
}

# claude_signin_state DIR: `ok` when the sign-in of the folder DIR (empty: the default) can start an agent, `expired`
# when its access token lapsed with no refresh token to renew it, `none` when there is none (#1591). Read from the
# credentials alone, as `claude auth status` does, with no request: a few milliseconds, so it needs no cache.
claude_signin_state() {
  local credentials state
  credentials=$(claude_credentials "${1:-}")
  state=$(jq -r --argjson now "$(date +%s)" '.claudeAiOauth // {}
      | if (.refreshToken // "") != "" then "ok"
        elif (.accessToken // "") == "" then "none"
        elif .expiresAt == null or (.expiresAt / 1000) > $now then "ok"
        else "expired" end' <<< "${credentials:-null}" 2>/dev/null)
  printf '%s' "${state:-none}"
}

claude_signed_in() { [ "$(claude_signin_state "${1:-}")" = ok ]; }

# The file that says the user was told the account of the folder $1 is signed out: once, until it is signed in again.
claude_signed_out_file() { state_file "claude-signed-out-$(state_slug "$1")"; }

# Succeeds when an agent can start on the folder $1; prints why and the command that signs it in again when it cannot.
# Never a fallback on another account: a project's code stays on its own.
claude_account_ready() {
  local dir="$1"
  [ -d "$dir" ] || { printf 'The Claude folder %s does not exist: CLAUDE_CONFIG_DIR=%s claude, then /login' "$dir" "$dir"; return 1; }
  case "$(claude_signin_state "$dir")" in
    ok) rm -f "$(claude_signed_out_file "$dir")"; return 0 ;;
    expired) printf 'The Claude sign-in of %s has expired and cannot be renewed: CLAUDE_CONFIG_DIR=%s claude, then /login' "$dir" "$dir"; return 1 ;;
    *) printf 'No Claude account is signed in for %s: CLAUDE_CONFIG_DIR=%s claude, then /login' "$dir" "$dir"; return 1 ;;
  esac
}

# claude_signed_out_tell DIR REASON: an agent was refused the signed-out account of the folder DIR. The user is told
# once per account (OMAC_HOOKS_CLAUDE_SIGNED_OUT: a card of To do), not once per agent refused.
claude_signed_out_tell() {
  local file
  file=$(claude_signed_out_file "$1")
  [ -f "$file" ] && return 0
  mkdir -p "$(dirname "$file")" && date +%s > "$file"
  notify "OMAC" "${PROJECT_TITLE:+$PROJECT_TITLE: }$2" "" blocked
  hooks_run OMAC_HOOKS_CLAUDE_SIGNED_OUT "$1" "$2"
  return 0
}

# The Claude folder of the project the checkout at $1 belongs to, or of the account its task
# was given (packages/agents/lib/pool.sh): empty for the default account.
project_claude_dir() {
  local task
  task=$(project_task_account "$(project_realpath "$1")") && case "$task" in claude:*) claude_dir_clean "${task#claude:}"; return 0 ;; esac
  project_declared_claude_dir "$1"
}

# The Claude account the project's settings declare, whatever account its checkout was given by the pool.
project_declared_claude_dir() {
  local root value
  root=$(project_root_of "$(project_realpath "$1")" 2>/dev/null) || return 0
  value=$(project_setting "$root" PROJECT_CLAUDE_CONFIG_DIR)
  [ -z "$value" ] || claude_dir_clean "$value"
}

# The Claude folder a short `claude -p` for the project at $1 runs on (a routine, a draft, a proposal carried out): the
# account its settings or its workspace declare, before the one the pool gave its root, whose claude.ai connectors
# (Gmail, Agenda) are another's (a personal Gmail read for the agency's, 2/12; #1684). Empty: the default account.
project_run_claude_dir() {
  local dir
  dir=$(project_declared_claude_dir "$1")
  [ -n "$dir" ] || dir=$(project_claude_dir "$1")
  printf '%s' "$dir"
}

# One line per Claude account: `id<TAB>folder`. `claude` is the default (empty
# folder); each other folder a project or the pool (packages/agents/lib/pool.sh) names is `claude-<its name>`.
claude_accounts() {
  local label path dir name seen=""
  printf 'claude\t\n'
  project_declared
  while IFS=$'\t' read -r label path; do
    [ -n "$label" ] || continue
    dir=$(project_declared_claude_dir "$path")
    [ -n "$dir" ] || continue
    case "$seen" in *"|$dir|"*) continue ;; esac
    seen="$seen|$dir|"
    name="${dir##*/}"; name="${name#.}"
    case "$name" in claude-*) ;; *) name="claude-$name" ;; esac
    printf '%s\t%s\n' "${name//[^A-Za-z0-9_-]/-}" "$dir"
  done <<< "$PROJECT_DECLARED"
  while IFS=$'\t' read -r name dir; do
    case "$seen" in *"|$dir|"*) continue ;; esac
    seen="$seen|$dir|"
    printf '%s\t%s\n' "$name" "$dir"
  done < <(pool_accounts claude)
}

# The id of the account whose folder is $1 (empty: the default), among ACCOUNTS ($2, claude_accounts' lines) when given.
claude_account_id() {
  local id dir accounts="${2:-}"
  [ -n "$accounts" ] || accounts=$(claude_accounts)
  while IFS=$'\t' read -r id dir; do
    [ "$dir" = "${1:-}" ] && { printf '%s' "$id"; return; }
  done <<< "$accounts"
  printf claude
}

# The agent's arguments for a start mode, in PROJECT_AGENT_ARGS, and what its
# environment adds, in PROJECT_AGENT_ENV: `prompt` starts on $3 when given,
# Claude in plan mode (PROJECT_AGENT_FLOW, packages/agents/lib/modes.sh) so it proposes before
# it spends; `resume` picks the conversation back up; `plain` just starts it. What the product adds (an MCP config) comes
# from OMAC_HOOKS_AGENT_ARGS, after the brief.
# PROJECT_AGENT_FORK (an id): the agent runs a fork of another conversation, given OMAC_AGENT_FORK; with
# PROJECT_AGENT_FORK_NEW, its resume forks PROJECT_AGENT_SESSION (--fork-session) instead of taking it back.
# Claude on an issue gets its planner and coder too (project_claude_models).
project_agent_args() {
  local agent="$1" mode="$2" prompt="${3:-}"
  PROJECT_AGENT_ARGS=()
  PROJECT_AGENT_ENV=()
  if [ "$agent" = codex ]; then
    PROJECT_AGENT_ENV+=("CODEX_HOME=${PROJECT_CODEX_HOME:-${CODEX_HOME:-$HOME/.codex}}")
    [ -z "${PROJECT_CODEX_HOME:-}" ] || PROJECT_AGENT_ENV+=("OPENAI_API_KEY=" "CODEX_API_KEY=")
  fi
  case "$mode:$agent" in
    prompt:claude) case "${PROJECT_AGENT_FLOW:-plan-code}" in plan|plan-code) PROJECT_AGENT_ARGS=(--permission-mode plan) ;; esac
                   [ -z "${PROJECT_AGENT_RESUME_SESSION:-}" ] || PROJECT_AGENT_ARGS+=(--resume "$PROJECT_AGENT_RESUME_SESSION")
                   project_claude_models "${PROJECT_AGENT_FLOW:-}"
                   project_claude_tuning
                   project_claude_concise "${PROJECT_AGENT_FLOW:-}"
                   project_claude_brief
                   project_claude_subagents
                   project_claude_project_dir
                   hooks_run OMAC_HOOKS_AGENT_ARGS ;;
    resume:claude) if [ -n "${PROJECT_AGENT_SESSION:-}" ]; then PROJECT_AGENT_ARGS=(--resume "$PROJECT_AGENT_SESSION"); else PROJECT_AGENT_ARGS=(--continue); fi
                   [ -z "${PROJECT_AGENT_FORK_NEW:-}" ] || PROJECT_AGENT_ARGS+=(--fork-session)
                   project_claude_models "$(project_claude_flow_get)"
                   project_claude_tuning
                   project_claude_concise "$(project_claude_flow_get)"
                   project_claude_brief
                   project_claude_subagents
                   project_claude_project_dir
                   hooks_run OMAC_HOOKS_AGENT_ARGS ;;
  esac
  case "$mode:$agent" in
    prompt:claude) [ -n "$prompt" ] && PROJECT_AGENT_ARGS+=("$prompt") ;;
  esac
  [ -z "${PROJECT_AGENT_FORK:-}" ] || PROJECT_AGENT_ENV+=("OMAC_AGENT_FORK=$PROJECT_AGENT_FORK")
  [ "$agent" = claude ] && [ -n "${PROJECT_CLAUDE_CONFIG_DIR:-}" ] \
    && PROJECT_AGENT_ENV+=("CLAUDE_CONFIG_DIR=$PROJECT_CLAUDE_CONFIG_DIR" "OMAC_CLAUDE_DEFAULT_DIR=$(claude_default_dir)" "CLAUDE_CODE_OAUTH_TOKEN=" "ANTHROPIC_API_KEY=")
  return 0
}

# A session in its own subfolder of a folder project without a repo (project_session_dir) gets the project's folder too,
# to read and write its files.
project_claude_project_dir() {
  [ -n "${PROJECT_ROOT:-}" ] && [ "${PROJECT_PATH:-}" != "$PROJECT_ROOT" ] && ! project_has_repo "$PROJECT_ROOT" \
    && PROJECT_AGENT_ARGS+=("--add-dir=$PROJECT_ROOT")
  return 0
}

# Claude's models for an issue's mode ($1): plan-code
# runs opusplan, Opus while it plans and Sonnet once you approve, each pinned
# to the planner and the coder (modes_claude_model); plan starts on the
# planner, code on the code model (OMAC_CLAUDE_CODE_MODEL); a model chosen at the Start for the task
# (project_claude_model_get) in place of both. A model left empty is Claude's own; another mode
# (a prompt, a free session) runs on the code model. An orchestrator runs on
# OMAC_ORCHESTRATOR_MODEL, Opus (modes_claude_default) when unset or empty. Claude's own default may be its costliest model (Fable):
# no start leaves it the choice unless a setting says so.
project_claude_models() {
  local planner coder
  if [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ]; then
    PROJECT_AGENT_ARGS+=(--model "${OMAC_ORCHESTRATOR_MODEL:-$(modes_claude_default opus)}")
    return 0
  fi
  if [ -n "$(project_claude_model_get)" ]; then
    PROJECT_AGENT_ARGS+=(--model "$(project_claude_model_get)")
    return 0
  fi
  planner=$(modes_claude_model planner); coder=$(modes_claude_model coder)
  case "$1" in
    plan-code)
      [ -n "$planner$coder" ] || return 0
      PROJECT_AGENT_ARGS+=(--model opusplan)
      planner=$(project_claude_pinned opus "$planner"); coder=$(project_claude_pinned sonnet "$coder")
      [ -n "$planner" ] && PROJECT_AGENT_ENV+=("ANTHROPIC_DEFAULT_OPUS_MODEL=$planner")
      [ -n "$coder" ] && PROJECT_AGENT_ENV+=("ANTHROPIC_DEFAULT_SONNET_MODEL=$coder") ;;
    plan) [ -n "$planner" ] && PROJECT_AGENT_ARGS+=(--model "$planner") ;;
    *) coder=$(modes_claude_model code); [ -n "$coder" ] && PROJECT_AGENT_ARGS+=(--model "$coder") ;;
  esac
  return 0
}

# Claude's reasoning effort (--effort) and its sub-agents' model
# (CLAUDE_CODE_SUBAGENT_MODEL), each set apart for an orchestrator
# (OMAC_ORCHESTRATOR_EFFORT, OMAC_ORCHESTRATOR_SUBAGENT_MODEL) and for a task
# (OMAC_CLAUDE_EFFORT, OMAC_CLAUDE_SUBAGENT_MODEL). Empty: Claude's own.
project_claude_tuning() {
  local effort subagent
  if [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ]; then
    effort="${OMAC_ORCHESTRATOR_EFFORT:-}"; subagent="${OMAC_ORCHESTRATOR_SUBAGENT_MODEL:-}"
  else
    effort=$(project_claude_effort_get); subagent="${OMAC_CLAUDE_SUBAGENT_MODEL:-}"
    [ "$effort" = default ] && effort=""
  fi
  [ -n "$effort" ] && PROJECT_AGENT_ARGS+=(--effort "$effort")
  [ -n "$subagent" ] && PROJECT_AGENT_ENV+=("CLAUDE_CODE_SUBAGENT_MODEL=$subagent")
  return 0
}

# Claude's effort for a task (#938): chosen at the Start (low … max, or default: Claude's own), kept
# for the worktree so a resume passes the same --effort; a checkout never started so follows
# OMAC_CLAUDE_EFFORT.
project_claude_effort_default() { printf '%s' "${OMAC_CLAUDE_EFFORT:-default}"; }

project_claude_effort_get() {
  local v; v=$(project_kv_get claude-effort "")
  case "$v" in low|medium|high|xhigh|max|default) printf '%s' "$v" ;; *) project_claude_effort_default ;; esac
}

project_claude_effort_set() { project_kv_set claude-effort "$1"; }

# Claude's model for a task, chosen at the Start in place of its mode's planner and coder
# (project_claude_models), kept for the worktree the same way; empty or default: the mode's.
project_claude_model_get() {
  local v; v=$(project_kv_get claude-model "")
  case "$v" in default|*[!A-Za-z0-9._:@-]*) ;; *) printf '%s' "$v" ;; esac
}

project_claude_model_set() { project_kv_set claude-model "$1"; }

project_claude_effort_hint() {
  case "$1" in
    default) echo "Claude Code's own effort, no --effort" ;;
    *) echo "--effort $1" ;;
  esac
}

# What Claude's system prompt gets besides its own, as one --append-system-prompt: short chat replies
# (prompts/concise-chat.md, #928) for a task agent only, flow code or plan-code ($1), never an orchestrator, a review or a
# plan alone (PROJECT_CONCISE_CHAT, then OMAC_CONCISE_CHAT, off by default); then the project's resources
# (project_resources_block, #1467) and the user's language (proof_language_ask), and what the bricks above add (OMAC_HOOKS_AGENT_SYSTEM), but for the companion, whose brief
# file holds them (orchestrator_brief).
project_claude_concise() {
  local setting text="" resources language more
  [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ] && return 0
  case "$1" in
    code|plan-code) setting="${PROJECT_CONCISE_CHAT:-${OMAC_CONCISE_CHAT:-off}}"
      [ "$setting" != on ] || text=$(prompt_text concise-chat) ;;
  esac
  resources=$(project_resources_block "${PROJECT_ROOT:-}")
  [ -z "$resources" ] || text="${text:+$text$'\n\n'}$resources"
  # The user's language here too, given again at each start and resume: read only in the first brief, it was lost as the
  # context grew or was compacted, and the agent spoke English again.
  language=$(proof_language_ask)
  [ -z "$language" ] || text="${text:+$text$'\n\n'}${language#$'\n'}"
  more=$(hooks_run OMAC_HOOKS_AGENT_SYSTEM)
  [ -z "$more" ] || text="${text:+$text$'\n\n'}$more"
  [ -z "$text" ] || PROJECT_AGENT_ARGS+=(--append-system-prompt "$text")
  return 0
}

# The companion's brief (orchestrator_brief, PROJECT_AGENT_SYSTEM_FILE) in Claude's system prompt, given again at
# each start, a resume too: it survives a /clear and a compaction, and a corrected brief applies at the next start.
project_claude_brief() {
  [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ] && [ -n "${PROJECT_AGENT_SYSTEM_FILE:-}" ] || return 0
  PROJECT_AGENT_ARGS+=(--append-system-prompt-file "$PROJECT_AGENT_SYSTEM_FILE")
}

# The companion's subagents (#1738), given at each start and resume like its brief: companion-reader reads a diff, a
# transcript, a screenshot or a log and sums it up (OMAC_COMPANION_READER_MODEL, haiku when unset), companion-triage sorts
# a list (OMAC_COMPANION_TRIAGE_MODEL, sonnet); set empty, the companion's own model. Their prompts (prompts/companion-*.md):
# the first line is the description that tells the companion when to call it, the rest the subagent's own prompt.
# Their model wins over OMAC_ORCHESTRATOR_SUBAGENT_MODEL (CLAUDE_CODE_SUBAGENT_MODEL comes after a definition's model).
project_claude_subagents() {
  [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ] || return 0
  local reader triage
  reader=$(prompt_text companion-reader) && triage=$(prompt_text companion-triage) || return 0
  PROJECT_AGENT_ARGS+=(--agents "$(jq -cn --arg reader "$reader" --arg triage "$triage" \
    --arg reader_model "${OMAC_COMPANION_READER_MODEL-haiku}" --arg triage_model "${OMAC_COMPANION_TRIAGE_MODEL-sonnet}" '
    def agent($text; $model): ($text | split("\n")) as $lines
      | { description: $lines[0], prompt: ($lines[1:] | join("\n") | sub("^\\s+"; "")),
          tools: ["Read", "Grep", "Glob", "Bash"] } + (if $model == "" then {} else { model: $model } end);
    { "companion-reader": agent($reader; $reader_model), "companion-triage": agent($triage; $triage_model) }')")
}

# A task's agent: a worktree of the project, not its main checkout, never its orchestrator.
project_task_agent() {
  [ -z "${PROJECT_AGENT_ORCHESTRATOR:-}" ] && [ -n "${PROJECT_PATH:-}" ] && [ -n "${PROJECT_ROOT:-}" ] && [ "$PROJECT_PATH" != "$PROJECT_ROOT" ]
}

# The file where Claude Code keeps the global state of the Claude folder $1 (empty: the default account).
claude_global_config() {
  local dir="${1:-${OMAC_CLAUDE_DEFAULT_DIR:-${CLAUDE_CONFIG_DIR:-}}}"
  if [ -n "$dir" ]; then printf '%s/.claude.json' "$dir"; else printf '%s/.claude.json' "$HOME"; fi
}

# The claude.ai connectors the account of the Claude folder $1 has connected, one display name a line
# ("claude.ai Slack"): the ones `claude mcp list` last gave (claude_connectors_refresh, run in the background when its
# list is missing or older than 6 hours), and the ones Claude Code itself remembers: ever connected
# (claudeAiMcpEverConnected) or waiting for a sign-in (mcp-needs-auth-cache.json).
claude_connectors_known() {
  local listed
  listed=$(claude_connectors_file "${1:-}")
  if [ ! -f "$listed" ] || [ $(( $(date +%s) - $(file_mtime "$listed") )) -gt 21600 ]; then
    ( claude_connectors_refresh "${1:-}" >/dev/null 2>&1 & )
  fi
  {
    cat "$listed" 2>/dev/null
    jq -r '.claudeAiMcpEverConnected[]?' "$(claude_global_config "${1:-}")" 2>/dev/null
    claude_connectors_auth "${1:-}"
  } | grep '^claude\.ai ' | LC_ALL=C sort -u
}

# The claude.ai connectors of the account of the Claude folder $1 waiting for a sign-in on claude.ai, one display name a line.
claude_connectors_auth() {
  jq -r 'keys[]?' "$(claude_home "${1:-}")/mcp-needs-auth-cache.json" 2>/dev/null | grep '^claude\.ai ' | LC_ALL=C sort -u
}

# claude_connectors_dir_json DIR: the claude.ai connectors of the account of the Claude folder DIR (empty: the default), for
# Settings › Metiers, as JSON: {known: those it has, auth: those waiting for a sign-in}, each named as in its tools
# (mcp__claude_ai_<name>__*).
claude_connectors_dir_json() {
  local dir
  dir=$(claude_dir_clean "${1:-}")
  jq -nc --arg known "$(claude_connectors_known "$dir")" --arg auth "$(claude_connectors_auth "$dir")" '
    def names: [splits("\n") | select(length > 0) | sub("^claude\\.ai "; "") | gsub("[^A-Za-z0-9_-]"; "_")] | unique;
    {known: ($known | names), auth: ($auth | names)}'
}

claude_connectors_file() { state_file "claude-connectors-$(state_slug "${1:-default}").txt"; }

# The claude.ai connectors of the account of the Claude folder $1, as `claude mcp list` says them (about 10 s: it checks
# each server), their names kept in claude_connectors_file; fails when claude did not answer.
claude_connectors_listed() {
  local said names
  said=$(cd "$HOME" && claude_account_env "${1:-}" && qa_timed 90 claude mcp list 2>/dev/null) && [ -n "$said" ] || return 1
  names=$(sed -n 's/^\(claude\.ai [^:]*\): .*/\1/p' <<< "$said")
  [ -z "$names" ] || printf '%s\n' "$names" | state_write "$(claude_connectors_file "${1:-}")"
  printf '%s\n' "$said"
}

claude_connectors_refresh() {
  claude_connectors_listed "${1:-}" >/dev/null
  return 0
}

# claude_connector_check DIR NAME: connected or absent (not there, or waiting for a sign-in), the claude.ai connector NAME
# (Gmail) of the account of the Claude folder DIR, asked to claude now (#1896); fails when claude did not say. The kept list
# is read again with it: a connector just added would otherwise be left out of the agents for up to 6 hours.
claude_connector_check() {
  local listed state
  listed=$(claude_connectors_listed "$(claude_dir_clean "${1:-}")") || return 1
  IFS=$'\t' read -r state _ <<< "$(claude_connector_state "$listed" "$2")"
  [ "$state" != unknown ] && echo "$state"
}

# claude_connectors_check DIR NAME…: the same for several, asked once (#2102): `NAME<TAB>connected|absent|unknown<TAB>the name
# claude gives it`, one line each.
claude_connectors_check() {
  local listed name
  listed=$(claude_connectors_listed "$(claude_dir_clean "${1:-}")") || return 1
  shift
  for name; do printf '%s\t%s\n' "$name" "$(claude_connector_state "$listed" "$name")"; done
}

# claude_connector_state LISTED NAME: what LISTED (claude mcp list) says of NAME, then the name claude gives it, which may go
# on after NAME (Atlassian Rovo). Of several, the connected one.
claude_connector_state() {
  awk -v name="$2" '
    BEGIN { want = tolower("claude.ai " name); state = "absent" }
    {
      at = index($0, ": "); if (!at) next
      said = substr($0, 1, at - 1); key = tolower(said)
      if (key != want && index(key, want " ") != 1) next
      now = /Needs authentication/ ? "absent" : / - .*Connected$/ ? "connected" : "unknown"
      if (named == "" || now == "connected") { state = now; named = substr(said, 11) }
      if (now == "connected") exit
    }
    END { printf "%s\t%s\n", state, named }' <<< "$1"
}

# claude_connector_settings LISTED KNOWN: the Claude Code settings that leave a task agent or a routine only the
# claude.ai connectors LISTED names (a metier's connectors: words, a connector's name with _ for its spaces, as in
# its tools mcp__claude_ai_<name>__*), out of the account's KNOWN ones (claude_connectors_known). Nothing listed, or
# none of them among the known: none at all (disableClaudeAiConnectors). Else every other known one is denied by name
# (deniedMcpServers): Claude Code has no allowlist of connectors outside managed settings. Nothing known yet (a fresh
# Claude account: `claude mcp list` still running in the background, no connector ever connected): no setting, the
# session keeps them all, rather than none (#1915: the first session of a fresh omac said it had no access, the next one
# saw its connectors).
claude_connector_settings() {
  jq -nc --arg listed "$1" --arg known "$2" '
    def key: sub("^claude\\.ai "; "") | gsub("[^A-Za-z0-9_-]"; "_") | ascii_downcase;
    ($listed | [splits("[[:space:]]+") | select(length > 0) | key]) as $want
    | [$known | splits("\n") | select(length > 0)] as $all
    | if ($want | length) > 0 and ($all | length) == 0 then {}
      elif ($want | length) == 0 or ([$all[] | select(key | IN($want[]))] | length) == 0
      then {disableClaudeAiConnectors: true}
      else {deniedMcpServers: [$all[] | select(key | IN($want[]) | not) | {serverName: .}]} end'
}

# claude_connector_tools LISTED KNOWN: the tool patterns of the listed connectors the account has, comma-separated
# (mcp__claude_ai_<name>), for an agent that only runs the tools it is allowed (a routine); nothing known yet (a fresh
# Claude account), those of the listed names as they are written. Of Gmail and Google Calendar, the tools that read alone
# (#2130): nobody is in front of a routine, and these connectors also send, forward and delete.
claude_connector_tools() {
  jq -nr --arg listed "$1" --arg known "$2" '
    def key: sub("^claude\\.ai "; "") | gsub("[^A-Za-z0-9_-]"; "_") | ascii_downcase;
    def tool: ("mcp__claude_ai_" + (sub("^claude\\.ai "; "") | gsub("[^A-Za-z0-9_-]"; "_"))) as $server
      | if key == "gmail" then "get_*", "list_*", "search_*" | "\($server)__\(.)"
        elif key == "google_calendar" then "get_*", "list_*", "search_*", "suggest_time" | "\($server)__\(.)"
        else $server end;
    ($listed | [splits("[[:space:]]+") | select(length > 0)]) as $names
    | ($names | map(key)) as $want
    | [$known | splits("\n") | select(length > 0)] as $all
    | if ($all | length) == 0 then [$names[] | tool] | join(",")
      else [$all[] | select(key | IN($want[])) | tool] | join(",") end'
}

# claude_google_ask_rules: {"ask": […]}, the tools of the claude.ai connectors Gmail and Google Calendar an agent asks the user
# before calling, whatever its permission mode, auto included (#2130): what leaves (a mail sent, an event its guests are told
# of) or throws away. What only tidies the mailbox (labels, archive, drafts, out of the trash) is free. An ask rule names
# tools, it cannot say « all but these »; label_thread and label_message are looked at in supervise_permission.
claude_google_ask_rules() {
  printf '%s\n' '{"ask": ["mcp__claude_ai_Gmail__send_*", "mcp__claude_ai_Gmail__reply*", "mcp__claude_ai_Gmail__forward*", "mcp__claude_ai_Gmail__trash_*", "mcp__claude_ai_Gmail__mark_*_spam", "mcp__claude_ai_Gmail__apply_sensitive_*", "mcp__claude_ai_Gmail__delete_*", "mcp__claude_ai_Gmail__create_filter", "mcp__claude_ai_Gmail__update_filter", "mcp__claude_ai_Google_Calendar__create_*", "mcp__claude_ai_Google_Calendar__update_*", "mcp__claude_ai_Google_Calendar__delete_*", "mcp__claude_ai_Google_Calendar__respond_*"]}'
}

# The connector settings of a task's agent (claude_connector_settings), for the checkout $1: the list it was started with
# (kv agent-connectors of PROJECT_PATH, a free session's metier; - for none), else the one the product gives the project's
# task agents (OMAC_HOOKS_AGENT_CONNECTORS, called with the project's root: the metier code, packages/code/lib/bot.sh);
# none without either.
project_connector_settings() {
  local listed
  listed=$(project_kv_get agent-connectors "")
  [ -n "$listed" ] || listed=$(hooks_first OMAC_HOOKS_AGENT_CONNECTORS "${PROJECT_ROOT:-$1}") || listed=""
  [ "$listed" != - ] || listed=""
  claude_connector_settings "$listed" "$(claude_connectors_known "$(project_claude_dir "$1")")"
}

# What opusplan's alias $1 is pinned to for model $2: a full name as it is,
# the alias itself nothing (Claude's own), another alias its model in
# modes_claude_models.
project_claude_pinned() {
  case "$2" in
    "$1") ;;
    fable|opus|sonnet|haiku) modes_claude_models | grep -m1 "^claude-$2-" ;;
    *) printf '%s' "$2" ;;
  esac
}

# The mode Claude started on an issue in this checkout, kept for its resumes
# (project_claude_models); empty for another agent or a checkout never started so.
project_claude_flow_get() { project_kv_get claude-flow ""; }

project_claude_flow_set() { project_kv_set claude-flow "$1"; }

claude_sha256() { if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi; }
