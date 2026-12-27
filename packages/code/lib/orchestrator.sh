# shellcheck shell=bash
# omac — `omac orchestrator`: each project's orchestrator. Sourced by bin/omac.
#
# With OMAC_ORCHESTRATOR on (the default; 0 turns it off), or PROJECT_ORCHESTRATOR=1 in its projects/ file
# (0 there turns it off for that project alone), every project keeps an agent in its main
# checkout from the moment omac knows it, before its first task, so that it can
# help set the project up: the one opening it starts there, briefed by modes/orchestrator.md. You ask it about the
# project and it steers the other agents through the cockpit's verbs, only when
# asked: nothing starts on its own. omac watch starts it when it is missing,
# without taking the focus. It does not count in OMAC_MAX_AGENTS. Design:
# docs/COCKPIT.md, « Compagnon ».
#
# It keeps a notebook as it goes (`omac orchestrator --notes`, #1141): what is in
# progress, its decisions, promises, waits and next step. After a /clear or a
# compaction its SessionStart hook gives it back its brief, that notebook and
# omac's state. Its conversation grows all day: `omac orchestrator --fresh` (the
# card's Fresh start) sends it /clear (else quits it and starts a new
# conversation on its brief plus its notebook and omac's state). A full context
# is Claude Code's to compact. OMAC_ORCHESTRATOR_MODEL gives it `--model` (project_claude_models).
#
# With a subscription pool (packages/agents/lib/pool.sh, #978) a new conversation starts on its first available Claude account,
# and omac watch starts the orchestrator afresh on the next one when its account ran out, once it is at rest;
# a Fresh start at its limit resumes its conversation on the other account.
#
# `omac orchestrator --pause` quits it and marks its project paused: omac watch
# and omac restore leave it alone. `--resume` starts it again on the same
# conversation (claude --resume <session>), without sending a prompt.

# On for the project_load'ed project: its PROJECT_ORCHESTRATOR, else OMAC_ORCHESTRATOR (1 by default); never for a
# checkout whose project's companion runs elsewhere (orchestrator_covered).
orchestrator_on() {
  orchestrator_covered "${PROJECT_ROOT:-}" && return 1
  case "${PROJECT_ORCHESTRATOR:-}" in
    1) return 0 ;;
    0) return 1 ;;
    *) [ "${OMAC_ORCHESTRATOR:-1}" = 1 ] ;;
  esac
}

# Whether the companion of checkout $1 is another project's (#1543), so that a project reached by two paths gets one:
# $1 is a repo of another declared project, or lies inside a project's folder (a declared project, or a folder found
# right under the projects dir, as project_paths finds them), such as ~/Projets/NAME/dev/REPO inside ~/Projets/NAME.
orchestrator_covered() {
  local root="$1" line dir projects dev
  case "$root" in /?*) ;; *) return 1 ;; esac
  project_declared
  line=$(project_repo_line "$root")
  [ -n "$line" ] && [ "${line%%$'\t'*}" != "$root" ] && return 0
  projects=$(project_realpath "$(projects_dir)"); dev=$(project_realpath "$(projects_dev_dir)")
  dir="${root%/*}"
  while [ -n "$dir" ] && [ "$dir" != "$projects" ]; do
    case $'\n'"$PROJECT_DECLARED"$'\n' in *$'\t'"$dir"$'\n'*) return 0 ;; esac
    [ "${dir%/*}" = "$projects" ] && { [ "$projects" != "$dev" ] || project_has_repo "$dir"; } && return 0
    dir="${dir%/*}"
  done
  return 1
}

orchestrator_paused() { [ "$(project_kv_get orchestrator-paused "")" = 1 ]; }

# Put to sleep for being idle (a day, #924), not paused by hand: a paused orchestrator that
# the loop or an anomaly wakes. orchestrator-asleep keeps since when.
orchestrator_asleep() { [ -n "$(project_kv_get orchestrator-asleep "")" ]; }

# OMAC_COMPANION_SLEEP_HOURS (24 by default, 0 never) in seconds; 0 when the setting is not a number.
orchestrator_idle_seconds() {
  local hours="${OMAC_COMPANION_SLEEP_HOURS:-24}"
  case "$hours" in ''|*[!0-9]*) printf 0 ;; *) printf '%s' $((hours * 3600)) ;; esac
}

# Why ROOT's companion stays awake past its delay: a watch that is to wake it
# (packages/code/core/watches.ts, #1689). Nothing and status 1 when nothing keeps it.
orchestrator_kept() { core_node watches.ts "$(state_dir)" kept "$1" 2>/dev/null; }

# The agent it runs: OMAC_ORCHESTRATOR_AGENT when installed, else the project's.
orchestrator_agent() {
  if [ -n "${OMAC_ORCHESTRATOR_AGENT:-}" ] && project_agents | grep -qxF "$OMAC_ORCHESTRATOR_AGENT"; then
    printf '%s' "$OMAC_ORCHESTRATOR_AGENT"
  else
    project_agent_get
  fi
}

# Transcript $1's first user message opens with the orchestrator's brief
# (modes/orchestrator.md: "## Role: <project>'s companion", "orchestrator" before #1245).
orchestrator_brief_first() {
  jq -Rn 'first(inputs | fromjson? | objects | select(.type == "user") | .message.content
    | if type == "array" then map(.text? // "") | join("") else . end | strings)
    | test("^## Role: .+\u0027s (orchestrator|companion)")' "$1" 2>/dev/null | grep -qx true
}

# Session $1 is a thread's fork of the companion (orchestrator_fork_path): its omac path says so.
orchestrator_fork_session() {
  case "$(tmx show-options -qv -t "=$1:" @omac_path 2>/dev/null)" in */.omac/threads/*) return 0 ;; esac
  return 1
}

# Session $1 started as an orchestrator: its @omac_orchestrator mark, or a
# brief as its conversation's first message, which then gets the mark, or one
# started before that whose transcript names the brief file it was given.
# Never a thread's fork, whose conversation, copied from the companion's, opens with the same brief (#1980): a mark
# it was given is taken off.
orchestrator_marked() {
  local pin
  if orchestrator_fork_session "$1"; then tmx set-option -u -t "=$1:" @omac_orchestrator 2>/dev/null; return 1; fi
  [ -n "$(tmx show-options -qv -t "=$1:" @omac_orchestrator 2>/dev/null)" ] && return 0
  pin=$(cat "$(sess_transcript_file "$1")" 2>/dev/null) || return 1
  [ -f "$pin" ] || return 1
  if orchestrator_brief_first "$pin"; then tmx set-option -t "=$1:" @omac_orchestrator 1; return 0; fi
  head -c 200000 "$pin" | grep -qE '/orchestrator-[^/ "]+\.md'
}

# sess_agents' lines with each path read through its links: a session opened on a path that has since become a link
# to the checkout (~/Dev/NAME after omac project move, #1543) is at work in that checkout.
orchestrator_agents_real() {
  local line status rest name path
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    status="${line%%$'\t'*}"; rest="${line#*$'\t'}"; name="${rest%%$'\t'*}"; rest="${rest#*$'\t'}"; path="${rest%%$'\t'*}"
    case "$rest" in *$'\t'*) rest="${rest#*$'\t'}" ;; *) rest="" ;; esac
    [ -z "$path" ] || [ ! -e "$path" ] || path=$(project_realpath "$path")
    printf '%s\t%s\t%s\t%s\n' "$status" "$name" "$path" "$rest"
  done <<< "$1"
}

# The sessions of $2 (sess_agents' lines) at work in main checkout $1, not in
# one of its worktrees: one name each (its pane when it has no name).
orchestrator_checkout_sessions() {
  local root="$1" agents wts
  agents=$(orchestrator_agents_real "$2")
  wts=$(project_worktrees "$root" | cut -f1)
  S_WTS="$wts" awk -F'\t' -v r="$root" '
    BEGIN { nw = split(ENVIRON["S_WTS"], W, "\n") }
    $1 != "" && index($3 "/", r "/") == 1 {
      for (j = 1; j <= nw; j++) if (W[j] != "" && index($3 "/", W[j] "/") == 1) next
      print ($6 != "" ? $6 : $2) "\t" $1
    }' <<< "$agents"
}

# The orchestrators of $2 (sess_agents' lines) at work in main checkout $1, not
# in one of its worktrees, one `name<TAB>status` line each (its pane when it has
# no name). Another conversation open on the checkout is never one of them.
orchestrator_target() {
  local root="$1" agents="$2" name status found=""
  while IFS=$'\t' read -r name status; do
    orchestrator_marked "$name" && found="$found$name"$'\t'"$status"$'\n'
  done < <(orchestrator_checkout_sessions "$root" "$agents")
  [ -n "$found" ] || return 1
  printf '%s' "$found"
}

orchestrator_running() { orchestrator_target "$1" "$2" >/dev/null; }

# The threads' forks of $2 (sess_agents' lines) at work beside the companion of main checkout $1, one name each: what
# quits with it (--fresh, --pause), each taken back by its thread's next message.
orchestrator_forks() {
  local name
  while IFS=$'\t' read -r name _; do
    ! orchestrator_fork_session "$name" || printf '%s\n' "$name"
  done < <(orchestrator_checkout_sessions "$1" "$2")
}

# The companion's brief (modes/orchestrator.md) for this project, where the agent can read it, with what the accounts
# connected in omac give it (prompts/agent-accesses.md, packages/conversation/core/accesses.ts, #1915), the project's
# resources (project_resources_block, #1467), its metier when it is a bot (bot_companion_brief, #1468) and the language
# line after it: Claude's system prompt (--append-system-prompt-file), so that it survives a /clear,
# a compaction and a resume; the first message of any other agent.
orchestrator_brief() {
  local file resources bot accesses
  file=$(state_file "orchestrator-$(state_slug "$PROJECT_ROOT").md")
  resources=$(project_resources_block "$PROJECT_ROOT")
  bot=$(bot_companion_brief)
  accesses=$(core_node accesses.ts "$(state_dir)" "$PROJECT_ROOT" 2>/dev/null) || accesses=""
  { prompt_render orchestrator "project=$PROJECT_LABEL" "root=$PROJECT_ROOT"
    [ -z "$accesses" ] || printf '\n%s\n' "$(prompt_render agent-accesses "accesses=$accesses")"
    [ -z "$resources" ] || printf '\n%s\n' "$resources"
    [ -z "$bot" ] || printf '\n%s\n' "$bot"
    proof_language_ask; } > "$file"
  printf '%s' "$file"
}

# The first message of a new conversation of agent $1: for Claude, whose brief is in its system prompt, the
# brief's title line (orchestrator_brief_first knows the conversation by it) and a ready?; for any other, the
# brief itself. The arrival's note instead of the ready? when the project just arrived (orchestrator_arrival), taken
# once; ORCHESTRATOR_HANDOFF's file after it when set (a fresh start, a brief that changed).
orchestrator_first_message() {
  local file arrival
  file=$(state_file "orchestrator-$(state_slug "$PROJECT_ROOT").first.md")
  arrival=$(orchestrator_arrival_file)
  if [ "$1" = claude ]; then
    printf '%s\n\nYour brief is in your system prompt.' "$(prompt_render orchestrator "project=$PROJECT_LABEL" "root=$PROJECT_ROOT" | head -n 1)" > "$file"
    if [ -s "$arrival" ]; then printf '\n\n' >> "$file"; else printf ' Say in one sentence that you are ready.\n' >> "$file"; fi
  else
    cat "$(orchestrator_brief)" > "$file"
    [ ! -s "$arrival" ] || printf '\n' >> "$file"
  fi
  if [ -s "$arrival" ]; then cat "$arrival" >> "$file"; rm -f "$arrival"; fi
  if [ -s "${ORCHESTRATOR_HANDOFF:-}" ]; then
    { printf '\n%s\n\n' "$(prompt_text orchestrator-handoff)"
      cat "$ORCHESTRATOR_HANDOFF"; } >> "$file"
  fi
  printf '%s' "$file"
}

# What orchestrator-briefed keeps for a conversation of agent $1 started on the current brief: Claude's carries
# the brief's version, so that one started on an older brief starts afresh, with a handoff.
orchestrator_briefed_value() {
  if [ "$1" = claude ]; then printf 'claude:2'; else printf '%s' "$1"; fi
}

# The handoff a new conversation takes over from (orchestrator_takeover), kept in
# orchestrator-handoff-SLUG.md with the last few before it: its path.
orchestrator_handoff_write() {
  local handoff
  handoff=$(state_file "orchestrator-handoff-$(state_slug "$PROJECT_ROOT").md")
  orchestrator_handoff_rotate "$handoff"
  orchestrator_takeover > "$handoff"
  printf '%s' "$handoff"
}

# How the orchestrator starts, in PROJECT_AGENT*: marked as the orchestrator, Claude with its brief in
# PROJECT_AGENT_SYSTEM_FILE (project_claude_brief), its conversation resumed by its id (orchestrator-session)
# once briefed with this agent and brief, else a new one, Claude out of plan mode. A conversation briefed
# before (another agent, an older brief) is not lost: the new one takes over from the handoff.
orchestrator_agent_env() {
  local briefed ORCHESTRATOR_HANDOFF="${ORCHESTRATOR_HANDOFF:-}"
  PROJECT_AGENT=$(orchestrator_agent)
  PROJECT_AGENT_ORCHESTRATOR=1
  PROJECT_AGENT_SYSTEM_FILE=""
  [ "$PROJECT_AGENT" != claude ] || PROJECT_AGENT_SYSTEM_FILE=$(orchestrator_brief)
  briefed=$(project_kv_get orchestrator-briefed "")
  if [ "$briefed" = "$(orchestrator_briefed_value "$PROJECT_AGENT")" ]; then
    PROJECT_AGENT_MODE=resume
    PROJECT_AGENT_SESSION=$(project_kv_get orchestrator-session "")
  else
    [ -z "$briefed" ] || [ -s "${ORCHESTRATOR_HANDOFF:-}" ] || ORCHESTRATOR_HANDOFF=$(orchestrator_handoff_write)
    PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_FLOW=prompt; PROJECT_AGENT_TEMPLATE=""
    PROJECT_AGENT_PROMPT=$(orchestrator_first_message "$PROJECT_AGENT")
    project_kv_set orchestrator-briefed "$(orchestrator_briefed_value "$PROJECT_AGENT")"
    project_kv_set orchestrator-briefed-at "$(date +%s)"
  fi
}

# A session on checkout $1 an orchestrator ran in (@omac_orchestrator), its ia
# window back to a bare shell: its name.
orchestrator_idle_session() {
  local name at mark
  while IFS=$'\t' read -r name at mark; do
    [ "$at" = "$1" ] && [ -n "$mark" ] && orchestrator_tmux_free "$name" && { printf '%s' "$name"; return 0; }
  done < <(tmx list-sessions -F $'#{session_name}\t#{@omac_path}\t#{@omac_orchestrator}' 2>/dev/null)
  return 1
}

# A session on checkout $1 marked @omac_orchestrator whose agent runs: its name.
orchestrator_live_session() {
  local name at mark
  while IFS=$'\t' read -r name at mark; do
    [ "$at" = "$1" ] && [ -n "$mark" ] && ! orchestrator_tmux_free "$name" && { printf '%s' "$name"; return 0; }
  done < <(tmx list-sessions -F $'#{session_name}\t#{@omac_path}\t#{@omac_orchestrator}' 2>/dev/null)
  return 1
}

# Start the orchestrator of main checkout $1, the focus left where it is: in
# its session's ia window when back to a bare shell, else in the session of an
# orchestrator that stopped, else in a session of its own with only the agent.
# Nothing when its agent already runs in its marked session, even one sess_agents
# does not list yet (two starts seconds apart, #1579): never a second session NAME-2.
# Run detached: the agent takes a while to be ready.
orchestrator_start() {
  local s PROJECT_AGENT_ORCHESTRATOR
  project_load "$1"
  ! orchestrator_live_session "$PROJECT_PATH" >/dev/null || return 0
  # A new conversation starts on the pool's first available account; a resumed one stays on its own.
  [ "$(project_kv_get orchestrator-briefed "")" = "$(orchestrator_briefed_value "$(orchestrator_agent)")" ] || pool_orchestrator_use "$PROJECT_PATH" "$(orchestrator_agent)"
  orchestrator_agent_env
  [ -n "$PROJECT_AGENT" ] || return 1
  [ "$PROJECT_AGENT:${PROJECT_AGENT_MODE:-}" != claude:resume ] || orchestrator_session_bring "$PROJECT_AGENT_SESSION"
  if s=$(tmux_find "$PROJECT_PATH") && orchestrator_tmux_free "$s"; then tmux_agent_start "$s"
  elif s=$(orchestrator_idle_session "$PROJECT_PATH"); then tmux_agent_start "$s"
  else tmux_agent_session "$(project_agent_name)"; fi
}

# The omac path of thread $2's fork of the companion of main checkout $1 (#1801): a folder of its own under .omac, empty
# and out of git, so that the checkout's agent stays the companion (sess_agent_at, observe) while the fork runs in ROOT.
orchestrator_fork_path() { printf '%s/.omac/threads/%s' "$1" "$2"; }

# Thread $2's fork of the companion of main checkout $1 started in a session of its own, its name printed (#1801,
# packages/code/core/companionThreads.ts): a fork of the companion's conversation (orchestrator-session,
# --fork-session) when SESSION ($3) is empty, else the fork's own conversation SESSION taken back after a rest. Briefed
# and tooled as the companion (its brief, its MCP role), never marked as it. Its session already running: its name.
orchestrator_fork_start() {
  local thread="$2" session="${3:-}" s path PROJECT_AGENT_ORCHESTRATOR PROJECT_AGENT_FORK PROJECT_AGENT_FORK_NEW="" PROJECT_AGENT_NAME
  case "$thread" in ''|*[!a-zA-Z0-9]*) echo "Invalid thread: $thread"; return 1 ;; esac
  project_load "$1"
  orchestrator_on || { echo "$PROJECT_LABEL has no companion"; return 1; }
  [ "$(orchestrator_agent)" = claude ] || { echo "Threads apart need Claude as the companion's agent"; return 1; }
  path=$(orchestrator_fork_path "$PROJECT_PATH" "$thread")
  if s=$(tmux_find "$path") && ! orchestrator_tmux_free "$s"; then printf '%s\n' "$s"; return 0; fi
  if [ -z "$session" ]; then
    session=$(project_kv_get orchestrator-session "")
    [ -n "$session" ] || { echo "$PROJECT_LABEL's companion has no conversation to fork yet"; return 1; }
    PROJECT_AGENT_FORK_NEW=1
  fi
  PROJECT_AGENT=claude
  PROJECT_AGENT_ORCHESTRATOR=1
  PROJECT_AGENT_FORK="$thread"
  PROJECT_AGENT_SYSTEM_FILE=$(orchestrator_brief)
  PROJECT_AGENT_MODE=resume
  PROJECT_AGENT_SESSION="$session"
  orchestrator_session_bring "$session"
  mkdir -p "$path" || { echo "Could not make $path"; return 1; }
  if s=$(tmux_find "$path") && orchestrator_tmux_free "$s"; then tmux_agent_start "$s" || return 1
  else
    PROJECT_AGENT_NAME="$(project_agent_base_name | cut -c1-22)"
    PROJECT_AGENT_NAME="${PROJECT_AGENT_NAME%-}-t${thread:0:5}"
    s=$(project_agent_name)
    tmux_agent_session "$s" "$path" || return 1
  fi
  printf '%s\n' "$s"
}

# The session TARGET (its name, or its omac path) closed when it is a thread's fork's (orchestrator_fork_path): it held only
# that fork, which its next message starts in a new one. Any other session is left as it is.
orchestrator_fork_close() {
  local s="$1"
  case "$s" in /*) s=$(tmux_find "$s") || return 0 ;; esac
  ! orchestrator_fork_session "$s" || sess_close "$s" >/dev/null 2>&1
  return 0
}

# The orchestrator's conversation SESSION, about to be resumed on the Claude account it runs on now (project loaded):
# copied there from the account that has it when it is not there (each account keeps its own conversations, #993).
# Not found anywhere, Claude says so as it resumes and orchestrator_refused takes it from there.
orchestrator_session_bring() {
  local slug
  [ -n "${1:-}" ] || return 0
  slug=$(claude_project_slug "$(project_realpath "$PROJECT_PATH")")
  [ -f "$(claude_home "${PROJECT_CLAUDE_CONFIG_DIR:-}")/projects/$slug/$1.jsonl" ] && return 0
  claude_conversation_carry "$PROJECT_PATH" "${PROJECT_CLAUDE_CONFIG_DIR:-}" "$1" >/dev/null
  return 0
}

# Why Claude refused to resume a conversation, from its terminal's text $1 (wrapped lines joined), Claude's last words
# before the shell's prompt: `background ID` (it runs as a Claude Code background session) or `missing ID` (no
# conversation of that id in the account's folder).
orchestrator_resume_refusal() {
  grep -v '^[[:space:]]*$' <<< "$1" | tail -n 3 | sed -nE \
    -e 's/.*running in the background \((session )?([0-9A-Za-z-]+)\).*/background \2/p' \
    -e 's/.*No conversation found with session ID:? *([0-9A-Za-z-]+).*/missing \1/p' | tail -n 1
}

# The card's words for a refusal (orchestrator_resume_refusal).
orchestrator_refusal_text() {
  case "$1" in
    background\ *) printf 'Claude Code moved its conversation to a background session (%s): Resume takes back its original conversation; to open the background one instead, run claude attach %s in its terminal' "${1#* }" "${1#* }" ;;
    missing\ *) printf 'Claude found no conversation %s on the account it runs on: Resume tries again, Fresh start begins a new conversation' "${1#* }" ;;
  esac
}

orchestrator_refused_file() { state_file "orchestrator-$(state_slug "$PROJECT_ROOT").refused"; }

# The orchestrator of ROOT (project loaded, not running) whose terminal went back to its shell, at least 10 s after
# omac typed its command, on Claude's refusal to resume its conversation: paused on that conversation
# (orchestrator-session stays), the reason in orchestrator-SLUG.refused for its card (Needs you) and the anomaly.
orchestrator_refused() {
  local s typed refusal text
  [ "$(orchestrator_agent)" = claude ] || return 1
  s=$(orchestrator_idle_session "$1") || return 1
  typed=$(tmx show-options -qv -t "=$s:" @omac_agent_typed 2>/dev/null)
  [ $(( $(date +%s) - ${typed:-0} )) -ge 10 ] 2>/dev/null || return 1
  refusal=$(orchestrator_resume_refusal "$(tmx capture-pane -p -J -t "=$s:ia.0" 2>/dev/null)")
  [ -n "$refusal" ] || return 1
  text=$(orchestrator_refusal_text "$refusal")
  project_kv_set orchestrator-paused 1
  printf '%s\n' "$text" > "$(orchestrator_refused_file)"
  notify "OMAC" "$PROJECT_LABEL: $text" "" blocked
}

# The conversation of the orchestrator at work in main checkout $1 ($2: sess_agents' lines, $3: orchestrator_target's when read already)
# kept as orchestrator-session, so that its next start
# resumes it by its id rather than the newest conversation of the checkout.
# One without a message of its own (a fork Claude Code made for a background
# session holds only its title and name, #993) is not: the previous one stays.
orchestrator_remember_session() {
  local target file session
  if [ $# -gt 2 ]; then target="${3%%$'\t'*}"; else target=$(orchestrator_target "$1" "$2" | head -n 1 | cut -f1); fi
  [ -n "$target" ] || return 0
  file=$(head -n 1 "$(sess_transcript_file "$target")" 2>/dev/null)
  session=$(basename "$file" .jsonl)
  [ -n "$session" ] && [ "$session" != "$(project_kv_get orchestrator-session "")" ] || return 0
  claude_transcript_has_messages "$file" && project_kv_set orchestrator-session "$session"
  return 0
}

# A Claude conversation FILE with at least one message, the user's or the agent's.
claude_transcript_has_messages() { grep -qE '"type": ?"(user|assistant)"' "$1" 2>/dev/null; }

orchestrator_arrival_file() { state_file "orchestrator-$(state_slug "$PROJECT_ROOT").arrival.md"; }

# A project that just arrived (project_arrive, #1388), its environment detected ($2, the draft's YAML): its companion
# started now, not at omac watch's next maintenance pass (every 5 min), its first message the arrival's note: what omac
# detected and the offer to audit the project for its worktrees; for the project the guided first start made ($3
# first-start, #1887: a folder with no repo, its setup screen open), its presentation to the user, by their first
# name, as the one who helps them set omac up. Nothing when it is off or paused; when it runs already, nothing either,
# but the first start's, asked again when its assistant did not show (Relancer): started afresh on its presentation.
orchestrator_arrival() {
  local again=0
  project_load "$1"
  orchestrator_on && ! orchestrator_paused || return 0
  if orchestrator_running "$PROJECT_ROOT" "$(sess_agents)"; then
    [ "${3:-}" = first-start ] || return 0
    again=1
  fi
  if [ "${3:-}" = first-start ]; then
    { prompt_render orchestrator-arrival-folder "project=$PROJECT_LABEL" "name=${OMAC_USER_NAME:-the user}"; echo; } > "$(orchestrator_arrival_file)"
  else
    { prompt_render orchestrator-arrival "project=$PROJECT_LABEL" "root=$PROJECT_ROOT" "detected=${2:-# nothing detected}"; echo; } > "$(orchestrator_arrival_file)"
  fi
  touch "$(state_file "orchestrator-$(state_slug "$PROJECT_ROOT").tried")"
  if [ "$again" = 1 ]; then ( orchestrator_fresh "$PROJECT_ROOT" ) </dev/null >/dev/null 2>&1 &
  else ( orchestrator_start "$PROJECT_ROOT" ) </dev/null >/dev/null 2>&1 &
  fi
  return 0
}

# One pass: each project without an orchestrator gets one, tried at most
# every 5 min so that one that will not start is not started over and over.
# $1: sess_agents' lines.
orchestrator_ensure() {
  local agents="$1" root tried targets kind
  while IFS=$'\t' read -r kind root; do
    [ "$kind" != repo ] || continue
    project_load "$root"
    orchestrator_on && ! orchestrator_paused || continue
    targets=$(orchestrator_target "$root" "$agents") && { orchestrator_remember_session "$root" "$agents" "$targets"; orchestrator_idle_sleep "$root" "$agents"; continue; }
    orchestrator_refused "$root" && continue
    tried=$(state_file "orchestrator-$(state_slug "$PROJECT_ROOT").tried")
    [ -n "$(find "$tried" -mmin -5 2>/dev/null)" ] && continue
    touch "$tried"
    ( orchestrator_start "$root" ) >/dev/null 2>&1 &
  done < <(project_paths)
}

# The orchestrator of ROOT (project loaded) without a message of yours nor an event for OMAC_COMPANION_SLEEP_HOURS
# (its conversation's last write, its row's last status, its brief, its last resume), neither at work nor asking, with
# no loop running on the project, no watch to wake it (orchestrator_kept), none of its threads' forks running (the pause
# would quit them; one at rest closes by itself, packages/code/core/threadsPass.ts): paused as `--pause`
# does, on the same conversation, and marked asleep so that the loop, an anomaly or a message wakes it
# (orchestrator_wake). AGENTS: sess_agents' lines the pass already read. Its transcript is looked for only when nothing
# else says it was active within the delay.
orchestrator_idle_sleep() {
  local root="$1" idle now activity value found file at
  idle=$(orchestrator_idle_seconds)
  [ "$idle" -gt 0 ] 2>/dev/null || return 0
  now=$(date +%s)
  idle_looped_roots | grep -qxF "$root" && return 0
  found=$(sess_agent_at "$root" "${@:2}")
  case "${found#*$'\t'}" in idle|done) ;; *) return 0 ;; esac
  case "${2:-}" in *$'\t'"$root/.omac/threads/"*) return 0 ;; esac
  activity=0
  for value in "$(project_kv_get orchestrator-briefed-at "")" "$(project_kv_get orchestrator-woke "")" \
    "$(awk -F'\t' -v p="$root" 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next } $c["path"] == p && $c["since"] ~ /^[0-9]+$/ { print $c["since"] }' <(state_rows tasks) 2>/dev/null)"; do
    case "$value" in ''|*[!0-9]*) ;; *) [ "$value" -gt "$activity" ] && activity=$value ;; esac
  done
  [ "$activity" -eq 0 ] || [ $((now - activity)) -ge "$idle" ] || return 0
  at=$(transcript_find "$root" 2>/dev/null)
  file="${at#*$'\t'}"
  if [ -n "$at" ] && [ "${at%%$'\t'*}" != stack ] && [ -f "$file" ]; then
    value=$(file_mtime "$file")
    [ "${value:-0}" -gt "$activity" ] && activity=$value
  fi
  [ "$activity" -gt 0 ] && [ $((now - activity)) -ge "$idle" ] || return 0
  orchestrator_kept "$root" >/dev/null && return 0
  orchestrator_pause "$root" >/dev/null || return 0
  project_kv_set orchestrator-asleep "$now"
}

# The orchestrator of PATH's project back from a pause, asleep or by hand, on its conversation, for what is
# sent to it. Nothing when it is not paused.
orchestrator_wake() {
  project_load "$1"
  [ -z "$PROJECT_WORKTREE" ] && orchestrator_on && orchestrator_paused || return 1
  orchestrator_resume "$PROJECT_ROOT" >/dev/null
}
OMAC_HOOKS_AGENT_ABSENT="${OMAC_HOOKS_AGENT_ABSENT:-} orchestrator_wake"

# The same, only for one put to sleep: what the loop and the anomalies send is not a reason to lift a pause by hand.
orchestrator_wake_asleep() {
  ( project_load "$1" && [ -z "$PROJECT_WORKTREE" ] && orchestrator_on && orchestrator_asleep ) || return 1
  ( orchestrator_wake "$1" )
}

# Each project's orchestrator: `project<TAB>on|off<TAB>agent<TAB>running|paused|-`.
orchestrator_status() {
  local agents root kind
  agents=$(sess_agents)
  while IFS=$'\t' read -r kind root; do
    [ "$kind" != repo ] || continue
    project_load "$root"
    printf '%s\t%s\t%s\t%s\n' "$PROJECT_LABEL" "$(orchestrator_on && echo on || echo off)" \
      "$(orchestrator_agent)" "$(orchestrator_paused && echo paused || { orchestrator_running "$root" "$agents" && echo running || echo -; })"
  done < <(project_paths)
}

# The mark orchestrator_fresh keeps while the orchestrator of $1 is being replaced.
orchestrator_restarting_file() { state_file "orchestrator-restarting-$(state_slug "$1").mark"; }

# True for at most 10 min after orchestrator_fresh began: what is sent to the
# orchestrator then would go to the one being quit, so senders wait.
orchestrator_restarting() { [ -n "$(find "$(orchestrator_restarting_file "$1")" -mmin -10 2>/dev/null)" ]; }

# The orchestrator's notebook (#1141): what only its conversation knows, kept as it goes, so that a
# /clear, a compaction or a fresh start loses nothing. orchestrator_notes_set is its only writer. A project folder without a
# repo at its root keeps it as its notes.md (#1524), the one omac kept in its state moved there once.
orchestrator_notes_file() {
  local kept
  kept=$(state_file "orchestrator-notes-$(state_slug "$PROJECT_ROOT").md")
  if [ ! -d "$PROJECT_ROOT" ] || project_has_repo "$PROJECT_ROOT"; then printf '%s' "$kept"; return 0; fi
  [ -e "$PROJECT_ROOT/notes.md" ] || [ ! -f "$kept" ] || mv "$kept" "$PROJECT_ROOT/notes.md" 2>/dev/null
  printf '%s/notes.md' "$PROJECT_ROOT"
}

orchestrator_notes_sections() { printf 'progress\ndecisions\npromises\nnext\n'; }

# The companion's own sections take orchestrator_notes_max bytes at most, the whole notebook orchestrator_notes_total: the
# threads always have the rest for theirs (#2086). From orchestrator_notes_near on, the companion is told to shorten its own.
orchestrator_notes_max() { printf '5000'; }
orchestrator_notes_total() { printf '7000'; }
orchestrator_notes_near() { printf '4000'; }

orchestrator_notes_title() {
  case "$1" in
    progress) printf 'In progress' ;;
    decisions) printf 'Decisions' ;;
    promises) printf 'Promises' ;;
    next) printf 'Next' ;;
    *) return 1 ;;
  esac
}

# Section $2's text in notebook file $1, without the blank lines around it.
orchestrator_notes_section() {
  awk -v heading="## $2" '
    $0 == heading { on = 1; next }
    /^## / { on = 0 }
    on { lines[++n] = $0 }
    END {
      first = 1; while (first <= n && lines[first] ~ /^[[:space:]]*$/) first++
      last = n; while (last >= first && lines[last] ~ /^[[:space:]]*$/) last--
      for (i = first; i <= last; i++) print lines[i]
    }' "$1" 2>/dev/null
}

# The threads' sections of notebook file $1 (#1801): each `## Thread ID` with its lines up to the next `## `, in their
# order, but thread $2's.
orchestrator_notes_threads() {
  awk -v mine="## Thread $2" '/^## / { on = (index($0, "## Thread ") == 1 && $0 != mine) } on { print }' "$1" 2>/dev/null
}

# Part $2 (its `### ` title) of thread $3's section in notebook file $1, without the blank lines around it.
orchestrator_notes_thread_part() {
  awk -v heading="## Thread $3" -v part="### $2" '
    /^## / { inside = ($0 == heading); on = 0; next }
    inside && /^### / { on = ($0 == part); next }
    inside && on { lines[++n] = $0 }
    END {
      first = 1; while (first <= n && lines[first] ~ /^[[:space:]]*$/) first++
      last = n; while (last >= first && lines[last] ~ /^[[:space:]]*$/) last--
      for (i = first; i <= last; i++) print lines[i]
    }' "$1" 2>/dev/null
}

# The companion's part of notebook file $1, section $2 replaced by $3 when given (its `## ` headings demoted so that they
# open no section): the title and the companion's own sections.
orchestrator_notes_own() {
  local file="$1" section="${2:-}" text="${3:-}" id content
  printf "# %s's orchestrator notebook\n" "$PROJECT_LABEL"
  while read -r id; do
    if [ "$id" = "$section" ]; then content=$(printf '%s\n' "$text" | sed 's/^## /### /')
    else content=$(orchestrator_notes_section "$file" "$(orchestrator_notes_title "$id")"); fi
    [ -z "$content" ] || printf '\n## %s\n\n%s\n' "$(orchestrator_notes_title "$id")" "$content"
  done < <(orchestrator_notes_sections)
}

# Thread $2's section of notebook file $1, its part $3 replaced by $4 (headings demoted); nothing when it is empty.
orchestrator_notes_mine() {
  local file="$1" thread="$2" section="$3" text="$4" id content mine
  mine=$(while read -r id; do
    if [ "$id" = "$section" ]; then content=$(printf '%s\n' "$text" | sed -E 's/^#{2,3} /#### /')
    else content=$(orchestrator_notes_thread_part "$file" "$(orchestrator_notes_title "$id")" "$thread"); fi
    [ -z "$content" ] || printf '\n### %s\n\n%s\n' "$(orchestrator_notes_title "$id")" "$content"
  done < <(orchestrator_notes_sections))
  [ -z "$mine" ] || printf '\n## Thread %s\n%s\n' "$thread" "$mine"
}

orchestrator_notes_size() { [ -z "$1" ] && printf 0 || printf '%s\n' "$1" | wc -c | tr -d ' '; }

# The longest section of the companion's part $1, as `Decisions (3100 bytes)`.
orchestrator_notes_longest() {
  LC_ALL=C awk '/^## / { name = substr($0, 4) } name { size[name] += length($0) + 1 }
    END { for (one in size) if (size[one] > most) { most = size[one]; best = one } if (best) printf "%s (%d bytes)", best, most }' <<< "$1"
}

# Section $1 of the loaded project's notebook replaced by $2 (empty clears it): the companion's own, or in a thread's fork
# (OMAC_AGENT_FORK, #1801) that part of the thread's section, written last. The companion's part and the threads' each have
# their room (orchestrator_notes_max): the threads' sections written longest ago leave first; refused, the notebook unchanged,
# what does not fit in its own. A part already over (a notebook edited by hand) takes what shortens it.
orchestrator_notes_set() {
  local section="$1" text="$2" thread="${OMAC_AGENT_FORK:-}" file title own mine="" others size room max threads
  title=$(orchestrator_notes_title "$section") || { echo "Unknown section $section: $(orchestrator_notes_sections | paste -sd' ' -)" >&2; return 1; }
  file=$(orchestrator_notes_file)
  max=$(orchestrator_notes_max)
  if [ -n "$thread" ]; then
    own=$(orchestrator_notes_own "$file")
    mine=$(orchestrator_notes_mine "$file" "$thread" "$section" "$text")
  else own=$(orchestrator_notes_own "$file" "$section" "$text"); fi
  size=$(orchestrator_notes_size "$own")
  if [ -z "$thread" ] && [ "$size" -gt "$max" ] && [ "$size" -ge "$(orchestrator_notes_size "$(orchestrator_notes_own "$file")")" ]; then
    echo "Your own sections would be $size bytes, over $max (the threads' notes are not counted): shorten the longest, $(orchestrator_notes_longest "$own"), drop what is done" >&2
    return 1
  fi
  room=$(($(orchestrator_notes_total) - (size > max ? max : size)))
  if [ "$(orchestrator_notes_size "$mine")" -gt "$room" ]; then
    echo "This thread's own notes would be $(orchestrator_notes_size "$mine") bytes, over the $room it has: shorten its $title, drop what is done (the other sections are not in cause)" >&2
    return 1
  fi
  others=$(orchestrator_notes_threads "$file" "$thread")
  while :; do
    threads="${others:+$'\n'$others}${mine:+${others:+$'\n'}$mine}"
    [ -n "$others" ] && [ "$(orchestrator_notes_size "$threads")" -gt "$room" ] || break
    others=$(awk '/^## Thread / { n++ } n >= 2' <<< "$others")
  done
  printf '%s%s\n' "$own" "${threads:+$'\n'$threads}" | state_write "$file"
  [ "$file" != "$PROJECT_ROOT/notes.md" ] || folder_git_commit "$PROJECT_ROOT" "Companion notes: $title" notes.md >/dev/null
  if [ -n "$thread" ]; then echo "$title noted (this thread's notes: $(orchestrator_notes_size "$mine") of $room bytes)"; return 0; fi
  echo "$title noted (your sections: $size of $max bytes)"
  [ "$size" -lt "$(orchestrator_notes_near)" ] || echo "Your notebook is nearly full: shorten it now, before a note is refused. The longest section is $(orchestrator_notes_longest "$own"); drop what is done."
}

# `omac orchestrator --notes [SECTION [TEXT]]`, in the project's main checkout: the notebook printed,
# or SECTION replaced by TEXT (stdin when TEXT is not given).
orchestrator_notes() {
  local text
  project_load "$PWD"
  if [ $# -eq 0 ]; then cat "$(orchestrator_notes_file)" 2>/dev/null || echo "$PROJECT_LABEL's notebook is empty"; return 0; fi
  if [ $# -ge 2 ]; then text="$2"; else text=$(cat); fi
  orchestrator_notes_set "$1" "$text"
}

# The watches omac keeps for the project (#1638, packages/code/core/watches.ts), one line each; nothing when there is none.
orchestrator_watches() {
  core_node watches.ts "$(state_dir)" list "$PROJECT_ROOT" 2>/dev/null
}

# What a new conversation of the orchestrator takes over from: its notebook, the watches omac keeps, then omac's state.
orchestrator_takeover() {
  local notes watches
  notes=$(orchestrator_notes_file)
  if grep -q '^## ' "$notes" 2>/dev/null; then cat "$notes"; else printf "# %s's orchestrator notebook\n\nEmpty.\n" "$PROJECT_LABEL"; fi
  watches=$(orchestrator_watches)
  [ -z "$watches" ] || printf '\n## Waits and watches (kept by omac, `watch` lists and changes them)\n\n%s\n' "$watches"
  printf '\n'
  orchestrator_handoff_state
}

# The SessionStart hook's answer ($2: its payload) for agent session $1: for an orchestrator's or a thread's fork's
# Claude whose conversation was cleared or compacted (source), an additionalContext with its notebook
# and omac's state (its brief stays in its system prompt); nothing otherwise. The project is the session's own (its omac path,
# a fork's without its thread), never its current folder, which follows its `cd` into a repo of the project (#2086).
orchestrator_session_context() {
  local name="$1" input="$2" source root said
  source=$(jq -r '.source | strings' <<< "$input" 2>/dev/null)
  case "$source" in clear) said=cleared ;; compact) said=compacted ;; *) return 0 ;; esac
  [ "$(tmx show-options -qv -t "=$name:" @omac_agent 2>/dev/null)" = claude ] || return 0
  [ -n "$(tmx show-options -qv -t "=$name:" @omac_orchestrator 2>/dev/null)" ] || orchestrator_fork_session "$name" || return 0
  root=$(tmx show-options -qv -t "=$name:" @omac_path 2>/dev/null)
  [ -n "$root" ] || root=$(jq -r '.cwd | strings' <<< "$input" 2>/dev/null)
  project_load "$(sed -E 's#/\.omac/threads/[^/]+$##' <<< "${root:-$PWD}")"
  {
    printf '[omac] %s\n\n' "$(prompt_render orchestrator-reinject "source=$said" "project=$PROJECT_LABEL")"
    orchestrator_takeover
  } | head -c 9500 | jq -Rsc '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: .}}'
}
OMAC_HOOKS_AGENT_SESSION="${OMAC_HOOKS_AGENT_SESSION:-} orchestrator_session_context"

# What omac's state says of the project: its tasks, its next issues, today's commits.
orchestrator_handoff_state() {
  local root="$PROJECT_ROOT"
  printf "# omac's state\n\n"
  printf '## Tasks in progress\n\n'
  awk -F'\t' -v r="$root" 'NR > 1 && $3 == r && $25 != "1" {
      printf "- %s%s (%s): step %s, agent %s%s%s\n", ($6 != "-" ? "#" $6 " " : ""), ($7 != "-" ? $7 : $5), $4, $1,
        ($8 != "-" ? $8 " (" $9 ")" : "none"), ($16 != "-" ? ", PR #" $16 " (CI " $18 ", review " $19 ", " $20 ")" : ""),
        ($26 != "-" ? ", asks: " $26 : ""); n++ }
    END { if (!n) print "- none" }' <(state_rows tasks) 2>/dev/null
  printf '\n## Next\n\n'
  awk -F'\t' -v r="$root" 'NR > 1 && $2 == r && $9 != "-" { printf "%s\t- #%s %s\n", $9, $3, $4; n++ } END { if (!n) print "0\t- empty" }' \
    <(state_rows backlog) 2>/dev/null | sort -n | cut -f2-
  printf "\n## Today's commits on %s\n\n" "$(! project_has_repo "$root" || git -C "$root" branch --show-current 2>/dev/null)"
  ! project_has_repo "$root" || git -C "$root" log --since=midnight --format='- %h %s' 2>/dev/null | head -30
}

# The last few handoffs kept: orchestrator-handoff-<project>.md the newest, then .1 … .5.
orchestrator_handoff_rotate() {
  local base="${1%.md}" i
  for i in 4 3 2 1; do [ -f "$base.$i.md" ] && mv -f "$base.$i.md" "$base.$((i + 1)).md"; done
  [ -f "$1" ] && mv -f "$1" "$base.1.md"
  return 0
}

# Session $1's pane (its bridge's log) says its agent has hit its usage limit.
orchestrator_at_limit() {
  sess_read "$1" 2>/dev/null | agent_limit_text
}

# `omac orchestrator --fresh [PATH]`: the orchestrator of PATH's project on a new conversation that
# loses nothing (#1141): it is quit and started again on its brief plus its notebook and omac's state; one at its
# account's limit has its
# conversation carried to another account of the pool instead. Its threads' forks quit with it (orchestrator_forks).
orchestrator_fresh_run() {
  local root slug handoff agents found target name choice="" carried="" agent
  project_load "${1:-$PWD}"
  root="$PROJECT_ROOT"
  orchestrator_on || { echo "$PROJECT_LABEL has no orchestrator (OMAC_ORCHESTRATOR, PROJECT_ORCHESTRATOR)"; return 1; }
  slug=$(state_slug "$PROJECT_ROOT")
  handoff=$(state_file "orchestrator-handoff-$slug.md")
  touch "$(state_file "orchestrator-$slug.tried")"
  agents=$(sess_agents)
  found=$(orchestrator_target "$root" "$agents")
  target=$(head -n 1 <<< "$found" | cut -f1)
  agent=$(orchestrator_agent)
  if [ -n "$target" ] && [ "$agent" = claude ] && orchestrator_at_limit "$target" \
    && choice=$(pool_orchestrator_choice "$root" "$agent" limited) && [ "${choice#*|}" != "$(pool_current_id "$agent")" ]; then
    # Its account ran out: its conversation goes on, copied to the other account.
    carried=$(claude_conversation_carry "$root" "${choice%%|*}" "$(project_kv_get orchestrator-session "")") || choice=""
  else
    choice=""
  fi
  [ -n "$carried" ] || handoff=$(orchestrator_handoff_write)
  while IFS=$'\t' read -r name _; do
    [ -n "$name" ] || continue
    board_stop "$name" >/dev/null || { echo "Could not quit $name: nothing restarted"; return 1; }
  done <<< "$found"$'\n'"$(orchestrator_forks "$root" "$agents")"
  project_load "$root"
  if [ -n "$carried" ]; then
    pool_orchestrator_move "$root" "$agent" "${choice%%|*}" "${choice#*|}" "${ORCHESTRATOR_POOL_REASON:-$(omac_text pool.reason.limit)}"
    project_kv_set orchestrator-session "$carried"
  else
    project_kv_set orchestrator-briefed ""
  fi
  project_kv_set orchestrator-paused ""
  rm -f "$(state_file "orchestrator-$slug.fresh")" "$(orchestrator_refused_file)"
  ORCHESTRATOR_HANDOFF="$handoff" orchestrator_start "$root" || { echo "Could not start $PROJECT_LABEL's orchestrator again: omac watch will"; return 1; }
  if [ -n "$carried" ]; then echo "Orchestrator of $PROJECT_LABEL back on its conversation, on ${choice#*|} (its account ran out)"; return 0; fi
  echo "Fresh orchestrator for $PROJECT_LABEL, on its notebook and omac's state ($(short_path "$handoff"))"
}

# `omac orchestrator --pause [PATH]`: the orchestrator of PATH's project quit,
# its conversation's id kept, the project marked paused until --resume. Its threads' forks quit with it (orchestrator_forks).
orchestrator_pause() {
  local root agents found target name session=""
  project_load "${1:-$PWD}"
  root="$PROJECT_ROOT"
  orchestrator_on || { echo "$PROJECT_LABEL has no orchestrator (OMAC_ORCHESTRATOR, PROJECT_ORCHESTRATOR)"; return 1; }
  agents=$(sess_agents)
  found=$(orchestrator_target "$root" "$agents")
  target=$(head -n 1 <<< "$found" | cut -f1)
  if [ -n "$target" ]; then
    session=$(head -n 1 "$(sess_transcript_file "$target")" 2>/dev/null)
    claude_transcript_has_messages "$session" && session=$(basename "$session" .jsonl) || session=""
  fi
  while IFS=$'\t' read -r name _; do
    [ -n "$name" ] || continue
    board_stop "$name" >/dev/null || { echo "Could not quit $name: not paused"; return 1; }
  done <<< "$found"$'\n'"$(orchestrator_forks "$root" "$agents")"
  project_load "$root"
  [ -n "$session" ] && project_kv_set orchestrator-session "$session"
  project_kv_set orchestrator-paused 1
  echo "Paused $PROJECT_LABEL's orchestrator"
}

# `omac orchestrator --resume [PATH]`: the pause lifted, the orchestrator back on
# the conversation it had, without a prompt.
orchestrator_resume() {
  local root
  project_load "${1:-$PWD}"
  root="$PROJECT_ROOT"
  orchestrator_paused || { echo "$PROJECT_LABEL's orchestrator is not paused"; return 1; }
  project_kv_set orchestrator-paused ""
  project_kv_set orchestrator-asleep ""
  project_kv_set orchestrator-woke "$(date +%s)"
  rm -f "$(orchestrator_refused_file)"
  touch "$(state_file "orchestrator-$(state_slug "$PROJECT_ROOT").tried")"
  PROJECT_AGENT_SESSION=$(project_kv_get orchestrator-session "") orchestrator_start "$root" \
    || { echo "Could not resume $PROJECT_LABEL's orchestrator: omac watch will start it"; return 1; }
  echo "Resumed $PROJECT_LABEL's orchestrator"
}

# The new orchestrator is marked, so that something sent to the project's
# orchestrator waits for it (orchestrator_restarting); up to 60 s once started.
orchestrator_fresh() {
  local root mark rc i
  project_load "${1:-$PWD}"
  root="$PROJECT_ROOT"
  mark=$(orchestrator_restarting_file "$root")
  touch "$mark"
  orchestrator_fresh_run "$root"; rc=$?
  if [ "$rc" = 0 ]; then
    for ((i = 0; i < 30; i += 1)); do
      project_load "$root"
      orchestrator_running "$root" "$(sess_agents)" && break
      sleep 2
    done
  fi
  rm -f "$mark"
  return "$rc"
}

cmd_orchestrator() {
  omac_path
  case "${1:---status}" in
    --status)
      if [ "${OMAC_ORCHESTRATOR:-1}" = 1 ]; then echo "Orchestrators on, but in projects with PROJECT_ORCHESTRATOR=0"
      else echo "Orchestrators off, but in projects with PROJECT_ORCHESTRATOR=1 (omac config unset OMAC_ORCHESTRATOR: all)"; fi
      orchestrator_status | tsv_table ;;
    --ensure) orchestrator_ensure "$(sess_agents)" ;;
    --fresh) orchestrator_fresh "${2:-}" ;;
    --notes) shift; orchestrator_notes "$@" ;;
    --pause) orchestrator_pause "${2:-}" ;;
    --resume) orchestrator_resume "${2:-}" ;;
    --wake-asleep) orchestrator_wake_asleep "${2:-$PWD}" ;;
    *) echo "usage: omac orchestrator [--status | --ensure | --fresh [PATH] | --notes [SECTION [TEXT]] | --pause [PATH] | --resume [PATH] | --wake-asleep [PATH]]" >&2; return 1 ;;
  esac
}

# The orchestrator (project loaded, main checkout) of SESSION, at rest, whose own screen says its account hit its limit:
# a fresh start (orchestrator_fresh: a new conversation on its notebook and omac's state) on the entry `next` names, in
# the background. An account only at OMAC_USAGE_STOP leaves it where it is (#1584): a message that wakes it on a spent
# account shows the limit, and the next pass moves it. Never while it works, is being replaced, or is paused; never
# back by itself. Succeeds only when it started one, so that pool_watch moves one agent per pass.
pool_watch_orchestrator() {
  local session="$1" agent="$2" root="$PROJECT_ROOT" entries current ready answer
  orchestrator_marked "$session" || return 1
  orchestrator_on && ! orchestrator_paused || return 1
  ! orchestrator_restarting "$root" || return 1
  sess_read "$session" 2>/dev/null | agent_limit_text || return 1
  entries=$(pool_entries "$root") || return 1
  jq -e --arg a "$agent" 'any(.[]; .agent == $a)' <<< "$entries" >/dev/null || return 1
  current=$(pool_current_id "$agent")
  jq -e --arg id "$current" --arg a "$agent" 'any(.[]; .id == $id and .agent == $a)' <<< "$entries" >/dev/null || return 1
  ready=$(pool_ready "$entries")
  answer=$(pool_call next "$(pool_input "$entries" "$ready" "$agent" | jq -c --arg current "$current" '. + {current: $current, limited: true}')") || return 1
  [ "$(jq -r '.state' <<< "$answer")" = switch ] || return 1
  pool_orchestrator_fresh_async "$root" "$(jq -c '.entry' <<< "$answer")" "$(pool_reason_text "$(jq -c '.reason' <<< "$answer")")"
}

# pool_orchestrator_fresh_async ROOT ENTRY REASON: the fresh start, detached.
pool_orchestrator_fresh_async() {
  ( ORCHESTRATOR_POOL_ENTRY="$2" ORCHESTRATOR_POOL_REASON="$3" orchestrator_fresh "$1" ) >/dev/null 2>&1 &
  return 0
}
OMAC_HOOKS_POOL_MAIN_OUT="${OMAC_HOOKS_POOL_MAIN_OUT:-} pool_watch_orchestrator"

# The orchestrator of the loaded project moved to the pool entry ENTRY (JSON) by hand (pool_switch_manual,
# OMAC_HOOKS_POOL_MAIN_SWITCH): a fresh start on it, refused while one is under way.
orchestrator_pool_switch() {
  ! orchestrator_restarting "$PROJECT_ROOT" || { echo "$PROJECT_TITLE's orchestrator is being started afresh" >&2; return 1; }
  ORCHESTRATOR_POOL_ENTRY="$1" ORCHESTRATOR_POOL_REASON=$(pool_reason_text '{"kind":"manual"}') orchestrator_fresh "$PROJECT_ROOT"
}
OMAC_HOOKS_POOL_MAIN_SWITCH="${OMAC_HOOKS_POOL_MAIN_SWITCH:-} orchestrator_pool_switch"
