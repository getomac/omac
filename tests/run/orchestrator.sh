# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/orchestrator/.
# shellcheck disable=SC1090,SC2016,SC2034

# The orchestrator started first on a fresh tmux server: its marker stays out of the server's
# environment and its panes', so a task started from its pane is a task.
run_orchestrator_fresh_server() {
  command -v tmux >/dev/null || { echo "tmux missing"; return 0; }
  local real socket="omac-test-orch-$$" bin out pane
  real=$(command -v tmux)
  bin=$(mktemp -d); out=$(mktemp -d)
  printf '#!/bin/sh\nshift 4\nexec %s -L %s -f /dev/null "$@"\n' "$real" "$socket" > "$bin/tmux"
  chmod +x "$bin/tmux"
  PATH="$bin:$PATH"
  tmux_server_needs_scope() { return 1; }
  project_load() { PROJECT_PATH=/work/project; PROJECT_TITLE=project; }
  orchestrator_agent_env() { PROJECT_AGENT=claude; PROJECT_AGENT_ORCHESTRATOR=1; }
  tmux_find() { return 1; }
  orchestrator_idle_session() { return 1; }
  project_agent_name() { echo orchestrator-session; }
  sess_env_args() { SESS_ENV_ARGS=(); }
  tmux_agent_start() {
    tmx set-option -t "=$1:" @omac_path "$PROJECT_PATH"
    [ -z "${PROJECT_AGENT_ORCHESTRATOR:-}" ] || tmx set-option -t "=$1:" @omac_orchestrator 1
    tmx new-session -d -s "probe-$1" "sh -c 'printenv PROJECT_AGENT_ORCHESTRATOR > $out/pane-$1; sleep 5'"
  }
  orchestrator_start /work/project
  echo "server environment: [$(tmx show-environment -g PROJECT_AGENT_ORCHESTRATOR 2>&1)]"
  echo "orchestrator mark: [$(tmx show-options -qv -t '=orchestrator-session:' @omac_orchestrator)]"
  wait_for "the probe pane to write its environment" test -f "$out/pane-orchestrator-session"
  echo "orchestrator pane: [$(cat "$out/pane-orchestrator-session" 2>/dev/null)]"
  (
    export PROJECT_AGENT_ORCHESTRATOR=1
    eval "$(grep -m1 '^unset PROJECT_AGENT_ORCHESTRATOR' "$OMAC_HOME/bin/omac")"
    echo "task from a polluted pane: [${PROJECT_AGENT_ORCHESTRATOR-}]"
    unset -f orchestrator_agent_env
    PROJECT_AGENT=claude PROJECT_AGENT_MODE=plain
    tmux_agent_start() { tmx set-option -t "=$1:" @omac_path /work/project-wt/1-task; [ -z "${PROJECT_AGENT_ORCHESTRATOR:-}" ] || tmx set-option -t "=$1:" @omac_orchestrator 1; }
    tmux_agent_session task-session
    echo "task mark: [$(tmx show-options -qv -t '=task-session:' @omac_orchestrator)]"
  )
  tmx kill-server 2>/dev/null
  rm -rf "$bin" "$out"
}

# The orchestrator on the subscription pool (#978): where a new conversation starts, and when omac watch starts
# it afresh. POOL: the pool's entries, `;` apart; WINDOWS: `id percent;…` (usage records); CURRENT: the folder
# under $HOME it runs on now; STEP: start (a new conversation), watch, options (the Agent line's menu) or manual (CHOOSE: the id
# chosen by hand, TASK: a task rather than the orchestrator, WATCH: then a watch pass); STATUS and SCREEN: what watch sees;
# SIGNED_OUT: the folders under $HOME with no sign-in, REFUSED: the ids whose token the last read of the limits saw refused.
run_orchestrator_pool() {
  local home entry wt
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state" OMAC_USAGE_DIR="$home/usage"; export HOME XDG_STATE_HOME OMAC_USAGE_DIR
  mkdir -p "$OMAC_USAGE_DIR" "$home/project"; wt="$home/project"
  unset CLAUDE_CONFIG_DIR
  OMAC_AGENT_POOL="${POOL//;/$'\n'}"; export OMAC_AGENT_POOL
  while IFS=' ' read -r entry pct; do
    [ -n "$entry" ] || continue
    jq -nc --arg id "$entry" --argjson percent "$pct" '{id: $id, limits: [{label: "Session (5-hour)", percent: ($percent / 100), resetsAt: "2099-01-01T00:00:00Z"}]}' > "$OMAC_USAGE_DIR/$entry.json"
  done <<< "${WINDOWS//;/$'\n'}"
  for entry in ${REFUSED-}; do jq -nc --arg id "$entry" '{id: $id, signinRefused: true, limits: []}' > "$OMAC_USAGE_DIR/$entry.json"; done
  project_load() { PROJECT_PATH=$1; PROJECT_ROOT=$1; PROJECT_LABEL=project; PROJECT_TITLE=project; PROJECT_WORKTREE="${TASK:+$1}"; PROJECT_CLAUDE_CONFIG_DIR=""; project_task_account_apply; }
  project_pool_text() { :; }; project_declared_claude_dir() { :; }
  claude_account_ready() { case " ${SIGNED_OUT-} " in *" ${1#"$home"/} "*) return 1 ;; esac; return 0; }; project_agents() { printf 'claude\n'; }
  orchestrator_agent() { echo claude; }; orchestrator_on() { return 0; }
  tmx() { case "$1" in show-options) case "$*" in *@omac_agent*) echo claude ;; *@omac_orchestrator*) [ -n "${TASK-}" ] || echo 1 ;; *) echo 1 ;; esac ;; esac; }
  tmux_find() { echo sess; }; sess_agent_at() { printf 'sess\t%s\n' "${STATUS:-idle}"; }; orchestrator_restarting() { return 1; }
  agent_switch() { echo "agent switch to $2 on ${4#claude:"$home"/}" >&2; project_account_set "$4"; project_task_account_apply; }
  orchestrator_fresh() { echo "fresh start"; pool_orchestrator_use "$1" claude; }
  sess_read() { printf '%s\n' "$SCREEN"; }
  sess_agents() { printf '%s\tsess\t%s\tclaude\n' "${STATUS:-idle}" "$wt"; }
  notify() { echo "notify: $2"; }
  pool_orchestrator_fresh_async() { echo "fresh start on $(jq -r '.id' <<< "$2"): $3"; }
  project_load "$wt"
  [ -z "${CURRENT-}" ] || project_account_set "claude:$home/$CURRENT"
  project_load "$wt"
  # The cockpit's options and manual switch come in a fresh process: nothing loaded yet.
  case "$STEP" in options|manual) unset PROJECT_PATH PROJECT_ROOT PROJECT_TITLE PROJECT_WORKTREE ;; esac
  case "$STEP" in
    start) pool_orchestrator_use "$wt" claude
           echo "runs on: $(pool_current_id claude)" ;;
    watch) pool_watch ;;
    options) pool_options "$wt" | jq -c '.entries |= map(del(.agent))' ;;
    manual) pool_switch_manual "$wt" "$CHOOSE" 2>&1 | sed "s#$wt#PROJECT#"
            echo "refused: $([ "${PIPESTATUS[0]}" = 0 ] && echo no || echo yes)"
            if [ -n "${WATCH-}" ]; then echo "then watch:"; project_load "$wt"; pool_watch; fi ;;
    limit) # --fresh on an orchestrator that hit its limit: its conversation carried to the other account, resumed there.
           orchestrator_target() { printf 'sess\tidle\n'; }; orchestrator_at_limit() { return 0; }
           claude_conversation_carry() { echo "carried to ${2#"$home"/}" >&2; echo conv-1; }
           board_stop() { echo "stopped $1"; }
           orchestrator_start() { echo "started on $(pool_current_id claude), session $(project_kv_get orchestrator-session ''), briefed [$(project_kv_get orchestrator-briefed '')]"; }
           project_kv_set orchestrator-briefed claude
           orchestrator_fresh_run "$wt" 2>&1 | sed "s#$wt#PROJECT#" ;;
  esac
  cut -f2- "$(state_file pool.tsv)" 2>/dev/null | sed "s#$wt#PROJECT#"
  rm -rf "$home"
}

# The notebook (#1141): its sections written by orchestrator_notes_set alone, its size capped; what the
# SessionStart hook adds to the context for each source and session (ROLE: orchestrator or
# task); the Fresh start of a Claude at rest (a /clear) and
# of one that is not (STATUS: working, its notebook in the handoff of a restart).
run_orchestrator_notes() {
  local home root source role pair
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  root="$home/project"; mkdir -p "$root"
  project_load() { PROJECT_PATH=$1; PROJECT_ROOT=$1; PROJECT_LABEL=project; }
  project_load "$root"
  role=orchestrator
  tmx() {
    case "$*" in
      *@omac_agent*) echo claude ;;
      *@omac_orchestrator*) [ "$role" = task ] || echo 1 ;;
    esac
  }
  echo "== notes"
  orchestrator_notes_set gossip "x" 2>&1; echo "unknown section: $?"
  orchestrator_notes_set promises "- deploy after #12 merges"
  orchestrator_notes_set progress $'- #12: waits for its CI\n## Not a section\n- #14: waits for a review'
  orchestrator_notes_set promises $'- deploy after #12 merges\n- start #15 after #14'
  orchestrator_notes_set next ""
  orchestrator_notes_set decisions "$(head -c 6000 /dev/zero | tr '\0' x)" 2>&1; echo "too long: $?"
  cat "$(orchestrator_notes_file)"
  orchestrator_notes_set progress "" >/dev/null
  echo "== after clearing progress"
  cat "$(orchestrator_notes_file)"
  echo "== hook"
  for pair in orchestrator:startup orchestrator:resume orchestrator:clear orchestrator:compact task:clear; do
    role=${pair%%:*} source=${pair#*:}
    printf '%s %s: ' "$role" "$source"
    OMAC_AGENT_NAME=sess cmd_agent_hook session <<< "{\"session_id\":\"s-$source\",\"source\":\"$source\",\"cwd\":\"$root\"}" \
      | jq -r '.hookSpecificOutput | [.hookEventName, (.additionalContext | split("\n")[0]),
          (.additionalContext | test("start #15 after #14")), (.additionalContext | test("# omac.s state"))] | @tsv' 2>/dev/null
    echo
  done
  echo "== fresh start"
  role=orchestrator
  orchestrator_on() { return 0; }; orchestrator_agent() { echo claude; }; sess_agents() { :; }
  orchestrator_target() { printf 'sess\t%s\n' "${STATUS:-idle}"; }
  orchestrator_at_limit() { return 1; }
  sess_prompt() { echo "sent to $1: $2"; }
  board_stop() { echo "stopped $1"; }
  orchestrator_start() { echo "started, handoff: $(grep -c 'start #15 after #14' "$ORCHESTRATOR_HANDOFF") promise, $(grep -c "^# omac's state" "$ORCHESTRATOR_HANDOFF") state"; }
  orchestrator_fresh_run "$root" | sed "s#$(state_slug "$root")#ROOT#g; s#$home#HOME#g"
  echo "== new conversations (#1245)"
  local was agent pair
  project_kv_set() { [ "$1" != orchestrator-briefed ] || echo "briefed [$2]"; }
  for pair in claude: claude:claude claude:claude:2; do
    agent=${pair%%:*} was=${pair#*:}
    project_kv_get() { case "$1" in orchestrator-briefed) printf '%s' "$was" ;; orchestrator-session) echo kept ;; *) printf '%s' "$2" ;; esac; }
    orchestrator_agent() { echo "$agent"; }
    ( orchestrator_agent_env
      printf '%s briefed [%s]: %s, system file %s' "$agent" "$was" "$PROJECT_AGENT_MODE" "$([ -s "$PROJECT_AGENT_SYSTEM_FILE" ] && head -n 1 "$PROJECT_AGENT_SYSTEM_FILE" || echo none)"
      [ "$PROJECT_AGENT_MODE" = resume ] || printf ', first message %s (%s lines), handoff %s' "$(head -n 1 "$PROJECT_AGENT_PROMPT")" \
        "$(wc -l < "$PROJECT_AGENT_PROMPT" | tr -d ' ')" "$(grep -c "^# omac's state" "$PROJECT_AGENT_PROMPT")"
      echo ) | sed "s#$home#HOME#g"
  done
  echo "== empty notebook"
  orchestrator_notes_set promises "" >/dev/null
  orchestrator_takeover | head -5
  echo "== where the notebook lives (#1524)"
  echo "project folder: $(orchestrator_notes_file | sed "s#$home#HOME#")"
  mkdir -p "$home/repo/.git"; project_load "$home/repo"
  echo "repo: $(orchestrator_notes_file | sed "s#$home#HOME#; s#$(state_slug "$home/repo")#SLUG#")"
  mkdir -p "$home/folder"
  printf 'kept in the state\n' > "$(state_file "orchestrator-notes-$(state_slug "$home/folder").md")"
  project_load "$home/folder"
  echo "moved to $(orchestrator_notes_file | sed "s#$home#HOME#"): $(cat "$home/folder/notes.md"), left in the state: $(ls "$home/state/omac" | grep -c "notes-$(state_slug "$home/folder")")"
  rm -rf "$home"
}

# Claude Code losing the orchestrator's conversation (#993): a conversation without a message (a background session's
# fork) is not kept as orchestrator-session; Claude's refusal to resume it (a background session, a conversation the
# account does not have) pauses it on that conversation with the reason for its card, never a fresh interactive start;
# its conversation is carried to the account it now runs on before a resume; a pool account trusts its folder.
run_orchestrator_resume() {
  local home root slug screen
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  unset CLAUDE_CONFIG_DIR OMAC_CLAUDE_DEFAULT_DIR
  root="$home/project"; mkdir -p "$root"
  slug=$(claude_project_slug "$(project_realpath "$root")")
  project_load() { PROJECT_PATH=$1; PROJECT_ROOT=$1; PROJECT_LABEL=project; PROJECT_TITLE=project; PROJECT_WORKTREE=""; }
  project_load "$root"
  orchestrator_agent() { echo claude; }; orchestrator_on() { return 0; }
  claude_accounts() { printf 'claude\t\nclaude-perso\t%s\n' "$home/.claude-perso"; }; pool_accounts() { :; }
  notify() { echo "notify: $2"; }
  echo "== remembered session"
  project_kv_set orchestrator-session original
  mkdir -p "$home/.claude/projects/$slug"
  printf '{"type":"user","message":{"content":"hi"}}\n{"type":"assistant","message":{"content":"hello"}}\n' > "$home/.claude/projects/$slug/original.jsonl"
  printf '{"type":"ai-title","title":"import"}\n{"type":"agent-name","name":"import"}\n' > "$home/.claude/projects/$slug/fork.jsonl"
  printf '{"type":"user","message":{"content":"next"}}\n' > "$home/.claude/projects/$slug/later.jsonl"
  orchestrator_target() { printf 'sess\tidle\n'; }
  for screen in fork later; do
    printf '%s\n' "$home/.claude/projects/$slug/$screen.jsonl" > "$(sess_transcript_file sess)"
    orchestrator_remember_session "$root" ""
    echo "pinned $screen: kept $(project_kv_get orchestrator-session '')"
  done
  project_kv_set orchestrator-session original
  echo "== refused resume"
  TYPED=$(( $(date +%s) - 60 ))
  orchestrator_idle_session() { echo sess; }
  tmx() { case "$1" in show-options) echo "$TYPED" ;; capture-pane) printf '%s\n' "$SCREEN" ;; esac; }
  for screen in \
    $'$ claude --resume original\nThat session is running in the background (2f050990). Run `claude attach 2f050990` to open it, or stop it there first to resume it here.\n$ ' \
    $'$ claude --resume original\nNo conversation found with session ID: original\n$ ' \
    $'$ claude --resume original\nThat session is running in the background (2f050990).\n$ claude\n> /exit\n$ ' \
    $'$ ls\nREADME.md\n$ '; do
    project_kv_set orchestrator-paused ""; rm -f "$(orchestrator_refused_file)"
    SCREEN="$screen"
    if orchestrator_refused "$root"; then echo "refused: paused [$(project_kv_get orchestrator-paused '')], session $(project_kv_get orchestrator-session ''), card: $(cat "$(orchestrator_refused_file)")"
    else echo "not refused: paused [$(project_kv_get orchestrator-paused '')]"; fi
  done
  TYPED=$(date +%s)
  SCREEN='No conversation found with session ID: original'
  orchestrator_refused "$root" || echo "just typed: not read yet"
  echo "== carried to the account it runs on"
  mkdir -p "$home/.claude/projects/$slug/original/subagents"; echo sub > "$home/.claude/projects/$slug/original/subagents/agent-1.jsonl"
  PROJECT_CLAUDE_CONFIG_DIR="$home/.claude-perso"; mkdir -p "$PROJECT_CLAUDE_CONFIG_DIR"
  orchestrator_session_bring original
  (cd "$home" && find .claude-perso -type f | sort | sed "s#$slug#PROJECT#")
  cmp -s "$home/.claude/projects/$slug/original.jsonl" "$home/.claude-perso/projects/$slug/original.jsonl" && echo "same conversation, still in .claude: $([ -f "$home/.claude/projects/$slug/original.jsonl" ] && echo yes)"
  orchestrator_session_bring nowhere; echo "nowhere: $(ls "$home/.claude-perso/projects/$slug" | tr '\n' ' ')"
  echo "== trusted folder"
  printf '{"hasCompletedOnboarding":true,"theme":"dark","projects":{"/elsewhere":{"hasTrustDialogAccepted":true,"allowedTools":["x"]}}}\n' > "$home/.claude-perso/.claude.json"
  claude_trust_folder "$home/.claude-perso" "$root"
  claude_trust_folder "$home/.claude-perso" "$root"
  jq -cS --arg r "$(project_realpath "$root")" '.projects[$r] |= {hasTrustDialogAccepted} | .projects |= with_entries(.key |= if startswith("/elsewhere") then . else "ROOT" end)' "$home/.claude-perso/.claude.json"
  claude_trust_folder "$home/none" "$root"; echo "no .claude.json: $([ -e "$home/none/.claude.json" ] && echo written || echo untouched)"
  rm -rf "$home"
}

# A project that just arrived (#1388): its companion started at once, its first message the arrival's note (what omac
# detected, the offer to audit) instead of the ready?, taken once; nothing when one runs already.
run_orchestrator_arrival() {
  local home
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  project_load() { PROJECT_ROOT=$1; PROJECT_PATH=$1; PROJECT_LABEL=shop; }
  orchestrator_on() { return 0; }
  sess_agents() { :; }
  orchestrator_start() { echo "started $1" >> "$home/started"; }
  orchestrator_running() { return 0; }
  orchestrator_arrival /work/shop "processes: {}"
  wait
  echo "running already: $(cat "$home/started" 2>/dev/null || echo "nothing started"), note: $([ -s "$(orchestrator_arrival_file)" ] && echo kept || echo none)"
  orchestrator_running() { return 1; }
  orchestrator_arrival /work/shop "$(printf 'processes:\n  web:\n    command: npm run dev\n    port: { env: PORT }\ntest: npm run test')"
  wait
  cat "$home/started"
  echo "--- first message"
  cat "$(orchestrator_first_message claude)"
  echo "--- note left: $([ -e "$(orchestrator_arrival_file)" ] && echo yes || echo no)"
  echo "--- the next conversation"
  cat "$(orchestrator_first_message claude)"
  echo "--- a folder with no repo added otherwise (the settings): the usual arrival"
  mkdir -p "$home/Projets/mes-clients/dev"
  OMAC_USER_NAME=Camille orchestrator_arrival "$home/Projets/mes-clients" ""
  wait
  cat "$(orchestrator_first_message claude)" | sed "s#$home#HOME#g" | grep -c "audit"
  echo "--- the first start's project (#1887): the setup's presentation, by the user's first name"
  OMAC_USER_NAME=Camille orchestrator_arrival "$home/Projets/mes-clients" "" first-start
  wait
  cat "$(orchestrator_first_message claude)" | sed "s#$home#HOME#g"
  echo "--- its assistant stuck (#1887, Relancer): started afresh on its presentation"
  orchestrator_running() { return 0; }
  orchestrator_fresh() { echo "fresh $1" | sed "s#$home#HOME#g" >> "$home/started"; }
  : > "$home/started"
  OMAC_USER_NAME=Camille orchestrator_arrival "$home/Projets/mes-clients" "" first-start
  wait
  cat "$home/started"
  echo "presentation waiting: $(grep -c "Camille" "$(orchestrator_arrival_file)")"
  rm -rf "$home"
}

# Two starts of one project's orchestrator a few seconds apart (#1579: two fresh starts of the pool on mobile, the second
# reading the briefed mark the first had just set, so resuming the older conversation): the second finds the first's
# agent at work in its marked session and starts nothing, never a session NAME-2; once that agent has quit, the next
# start takes its session back. tmux on a private server, claude a fake on the PATH that reads its input until C-d.
run_orchestrator_twice() {
  command -v tmux >/dev/null || { echo "tmux missing"; return 0; }
  local real socket="omac-test-twice-$$" bin
  real=$(command -v tmux)
  bin=$(mktemp -d)
  printf '#!/bin/sh\nshift 4\nexec %s -L %s -f /dev/null "$@"\n' "$real" "$socket" > "$bin/tmux"
  printf '#!/bin/bash\nexec -a claude cat\n' > "$bin/claude"
  chmod +x "$bin/tmux" "$bin/claude"
  PATH="$bin:$PATH"
  tmux_server_needs_scope() { return 1; }
  project_load() { PROJECT_PATH=/work/project; PROJECT_ROOT=/work/project; PROJECT_TITLE=project; PROJECT_LABEL=project; }
  project_agent_base_name() { echo project; }
  sess_agents() { :; }
  sess_env_args() { SESS_ENV_ARGS=(); }
  project_kv_get() { printf '%s' "$2"; }
  orchestrator_agent() { echo claude; }
  pool_orchestrator_use() { echo "account chosen for a new conversation"; }
  orchestrator_session_bring() { :; }
  orchestrator_agent_env() { PROJECT_AGENT=claude; PROJECT_AGENT_ORCHESTRATOR=1; PROJECT_AGENT_MODE=$MODE; PROJECT_AGENT_SESSION=$CONVERSATION; }
  tmux_agent_start() {
    tmx set-option -t "=$1:" @omac_orchestrator 1
    tmx send-keys -t "=$1:ia.0" "$bin/claude --resume $PROJECT_AGENT_SESSION" Enter
    wait_for "claude to run in $1" orchestrator_twice_busy "$1"
    echo "claude --resume $PROJECT_AGENT_SESSION in $1"
  }
  orchestrator_twice_busy() { ! orchestrator_tmux_free "$1"; }
  orchestrator_twice_sessions() { echo "sessions: $(tmx list-sessions -F '#{session_name}' | sort | paste -sd' ' -)"; }
  echo "== first start, a new conversation"
  MODE=prompt CONVERSATION=c4bcc5db orchestrator_start /work/project
  orchestrator_twice_sessions
  echo "== second start a few seconds later, on the older conversation"
  MODE=resume CONVERSATION=534c52da orchestrator_start /work/project; echo "status $?"
  orchestrator_twice_sessions
  echo "== its agent quit: the next start takes its session back"
  tmx send-keys -t "=project:ia.0" C-d
  wait_for "claude to quit" orchestrator_tmux_free project
  MODE=resume CONVERSATION=c4bcc5db orchestrator_start /work/project
  orchestrator_twice_sessions
  tmx kill-server 2>/dev/null
  rm -rf "$bin"
}

# The companion's subagents (--agents, #1738): each name with its model and tools, at a start and a resume, with the
# defaults then OMAC_COMPANION_*_MODEL set (empty: no model, the companion's own); a task gets none.
run_orchestrator_subagents() {
  local role mode agents i home
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  unset CLAUDE_CONFIG_DIR
  PROJECT_PATH=/work/project PROJECT_ROOT=/work/project PROJECT_LABEL=project PROJECT_AGENT=claude
  for role in orchestrator task; do
    for mode in prompt resume; do
      PROJECT_AGENT_ORCHESTRATOR=$([ "$role" = orchestrator ] && echo 1) PROJECT_AGENT_FLOW=prompt project_agent_args claude "$mode" PROMPT
      agents=none
      for ((i = 0; i < ${#PROJECT_AGENT_ARGS[@]}; i++)); do
        [ "${PROJECT_AGENT_ARGS[i]}" = --agents ] || continue
        agents=$(jq -r 'to_entries | map("\(.key)=\(.value.model // "inherit") [\(.value.tools | join(","))] prompt:\(.value.prompt | length > 0) description:\(.value.description | length > 0)") | join(" ")' <<< "${PROJECT_AGENT_ARGS[i + 1]}")
      done
      echo "$role $mode: $agents"
    done
  done
  OMAC_COMPANION_READER_MODEL=claude-haiku-4-5 OMAC_COMPANION_TRIAGE_MODEL='' PROJECT_AGENT_ORCHESTRATOR=1 project_agent_args claude resume
  for ((i = 0; i < ${#PROJECT_AGENT_ARGS[@]}; i++)); do
    [ "${PROJECT_AGENT_ARGS[i]}" != --agents ] || echo "set: $(jq -r 'to_entries | map("\(.key)=\(.value.model // "inherit")") | join(" ")' <<< "${PROJECT_AGENT_ARGS[i + 1]}")"
  done
}

# The notebook of a companion whose threads run apart (#1801): a thread's fork writes its own section, never another's nor
# the companion's; the sections written longest ago go first when the notebook is full.
run_orchestrator_thread_notes() {
  local home root
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  root="$home/project"; mkdir -p "$root"
  project_load() { PROJECT_PATH=$1; PROJECT_ROOT=$1; PROJECT_LABEL=project; }
  project_load "$root"
  orchestrator_notes_set decisions "- the footer stays blue"
  OMAC_AGENT_FORK=aaa orchestrator_notes_set progress $'- #12: waits for its CI\n### Not a part'
  OMAC_AGENT_FORK=bbb orchestrator_notes_set promises "- send the newsletter Friday"
  OMAC_AGENT_FORK=aaa orchestrator_notes_set decisions "- the header too"
  orchestrator_notes_set next "- review #12"
  cat "$(orchestrator_notes_file)"
  echo "== full: the sections written longest ago go first, as many as it takes"
  OMAC_AGENT_FORK=ccc orchestrator_notes_set progress "$(head -c 6800 /dev/zero | tr '\0' x)"
  grep '^## ' "$(orchestrator_notes_file)"
  echo "== the companion's sections full (#2086): a thread still notes, each is told its own cause"
  orchestrator_notes_set decisions "$(head -c 4900 /dev/zero | tr '\0' x)"
  OMAC_AGENT_FORK=ddd orchestrator_notes_set progress "- #14: waits for a review"
  OMAC_AGENT_FORK=eee orchestrator_notes_set next "$(head -c 1900 /dev/zero | tr '\0' x)"
  OMAC_AGENT_FORK=eee orchestrator_notes_set next "$(head -c 2100 /dev/zero | tr '\0' x)" 2>&1; echo "status $?"
  orchestrator_notes_set next "$(head -c 200 /dev/zero | tr '\0' x)" 2>&1; echo "status $?"
  grep '^## ' "$(orchestrator_notes_file)"
  echo "== a notebook left too long by hand takes what shortens it"
  printf '# notebook\n\n## Decisions\n\n%s\n\n## Next\n\n- review #12\n' "$(head -c 6000 /dev/zero | tr '\0' x)" > "$(orchestrator_notes_file)"
  OMAC_AGENT_FORK=ddd orchestrator_notes_set progress "- #14: waits for a review"
  orchestrator_notes_set next ""
  orchestrator_notes_set decisions "- the footer stays blue"
  cat "$(orchestrator_notes_file)"
  rm -rf "$home"
}

# A thread's fork of the companion (#1801, orchestrator_fork_start): forked from the companion's conversation, taken back
# on its own conversation after a rest, refused without a conversation to fork or with a thread id that is not one; the
# session it starts on ROOT/.omac/threads/ID, never marked as the companion, and the arguments Claude gets.
run_orchestrator_fork() {
  local home main=main-conv
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  unset CLAUDE_CONFIG_DIR
  project_load() { PROJECT_PATH="$home/project"; PROJECT_ROOT="$home/project"; PROJECT_LABEL=project; PROJECT_TITLE=project; PROJECT_WORKTREE=""; PROJECT_BRANCH=main; }
  orchestrator_on() { return 0; }
  orchestrator_agent() { echo claude; }
  orchestrator_brief() { echo /tmp/system.md; }
  orchestrator_session_bring() { echo "brought $1"; }
  project_kv_get() { if [ "$1" = orchestrator-session ]; then printf '%s' "$main"; else printf '%s' "${2:-}"; fi; }
  tmux_find() { return 1; }
  tmx() { :; }
  sess_agents() { :; }
  tmux_agent_session() {
    echo "session $1 at ${2#"$home/"} fork=$PROJECT_AGENT_FORK new=$PROJECT_AGENT_FORK_NEW resume=$PROJECT_AGENT_SESSION companion=$PROJECT_AGENT_ORCHESTRATOR brief=$PROJECT_AGENT_SYSTEM_FILE"
    [ -d "$2" ] && echo "its folder is there"
  }
  echo "== a new thread"
  orchestrator_fork_start "$home/project" 3fa9c01b2d4e; echo "status $?"
  echo "== the thread back after a rest, on its own conversation"
  orchestrator_fork_start "$home/project" 3fa9c01b2d4e fork-conv; echo "status $?"
  echo "== no conversation to fork yet"
  main="" orchestrator_fork_start "$home/project" 77aa; echo "status $?"
  echo "== not a thread id"
  orchestrator_fork_start "$home/project" '../x'; echo "status $?"
  echo "== Claude's arguments and environment for a new fork"
  PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_FORK=3fa9c01b2d4e PROJECT_AGENT_FORK_NEW=1 PROJECT_AGENT_SESSION=main-conv project_agent_args claude resume
  printf '%s\n' "${PROJECT_AGENT_ARGS[*]:0:3}" "${PROJECT_AGENT_ENV[*]-}"
  echo "== its omac tools, and the companion's own"
  PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_FORK=3fa9c01b2d4e project_agent_mcp | jq -c '.mcpServers.omac.args'
  PROJECT_AGENT_ORCHESTRATOR=1 project_agent_mcp | jq -c '.mcpServers.omac.args'
  echo "== and for a fork taken back"
  PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_FORK=3fa9c01b2d4e PROJECT_AGENT_SESSION=fork-conv project_agent_args claude resume
  printf '%s\n' "${PROJECT_AGENT_ARGS[*]:0:3}"
  rm -rf "$home"
}

# A thread's fork alive beside the companion (#1980), its conversation opening with the companion's brief, marked as it by
# an older omac or not: never taken for the companion. tmux's options are files under $home/tmux.
run_orchestrator_beside_thread() {
  local home root mark at
  home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  root="$home/project"; mkdir -p "$root" "$home/tmux"
  project_load() { PROJECT_PATH=$1; PROJECT_ROOT=$1; PROJECT_LABEL=project; PROJECT_TITLE=project; PROJECT_WORKTREE=""; }
  project_load "$root"
  project_paths() { printf 'project\t%s\n' "$home/project"; }
  project_worktrees() { :; }
  orchestrator_on() { return 0; }; orchestrator_agent() { echo claude; }; orchestrator_at_limit() { return 1; }
  orchestrator_idle_sleep() { :; }; orchestrator_refused() { return 1; }
  orchestrator_watches() { :; }; orchestrator_handoff_state() { :; }
  orchestrator_start() { echo "started" >> "$home/started"; }
  board_stop() { echo "$1" >> "$home/stopped"; }
  tmx() {
    local name
    case "$1" in
      show-options) name=${4#=}; cat "$home/tmux/${name%:}$5" 2>/dev/null ;;
      set-option)
        if [ "$2" = -u ]; then name=${4#=}; rm -f "$home/tmux/${name%:}$5"
        else name=${3#=}; printf '%s\n' "$5" > "$home/tmux/${name%:}$4"; fi ;;
    esac
  }
  beside_session() {
    printf '%s\n' "$2" > "$home/tmux/$1@omac_path"; echo claude > "$home/tmux/$1@omac_agent"
    jq -cn '{type: "user", message: {role: "user", content: "## Role: project\u0027s companion"}}' > "$home/$1-conv.jsonl"
    printf '%s\n' "$home/$1-conv.jsonl" | state_write "$(sess_transcript_file "$1")"
    AGENTS="${AGENTS:+$AGENTS$'\n'}$(printf 'idle\t%s\t%s\tclaude\t\t%s' "$1" "$2" "$1")"
  }
  sess_agents() { printf '%s\n' "$AGENTS"; }
  beside_target() { orchestrator_target "$root" "$AGENTS" || echo "no companion"; }
  beside_stopped() { echo "stopped: $(paste -sd' ' - < "$home/stopped")"; rm -f "$home/stopped"; }
  for mark in "" 1; do
    echo "== companion stopped, a thread alive, marked [$mark]"
    AGENTS=""; rm -f "$home/started"
    beside_session thread "$root/.omac/threads/3fa9c0"
    [ -z "$mark" ] || echo 1 > "$home/tmux/thread@omac_orchestrator"
    project_kv_set orchestrator-session main-conv
    beside_target
    orchestrator_ensure "$AGENTS"; wait
    echo "companion $(cat "$home/started" 2>/dev/null || echo "not started"), session $(project_kv_get orchestrator-session ''), thread mark [$(tmx show-options -qv -t =thread: @omac_orchestrator)]"
    rm -f "$(state_file "orchestrator-$(state_slug "$root").tried")"
  done
  echo "== the thread after a compaction"
  orchestrator_notes_set promises "- deploy" >/dev/null
  mkdir -p "$root/dev/shop"
  for at in "$root" "$root/dev/shop"; do
    orchestrator_session_context thread "{\"source\":\"compact\",\"cwd\":\"$at\"}" \
      | jq -r --arg at "${at#"$home/"}" '.hookSpecificOutput.additionalContext | "in \($at), its notebook: \(test("- deploy"))"'
  done
  echo "== an unmarked companion beside it"
  beside_session project "$root"
  beside_target
  echo "companion mark [$(tmx show-options -qv -t =project: @omac_orchestrator)]"
  orchestrator_remember_session "$root" "$AGENTS"
  echo "session $(project_kv_get orchestrator-session '')"
  echo "== a fresh start, then a pause"
  orchestrator_fresh_run "$root" >/dev/null; beside_stopped
  orchestrator_pause "$root"; beside_stopped
  echo "session $(project_kv_get orchestrator-session '')"
  rm -rf "$home"
}

run_orchestrator() {
  {
  (
    RESUME="" PAUSED="" REVIEW="" FRESH="" SESSION="" RUNNING="" MODEL="" EFFORT="" SUBAGENT="" STEP="" POOL="" WINDOWS="" CURRENT="" STATUS="" SCREEN="" TASK="" CHOOSE="" WATCH="" NOTES="" ARRIVAL="" TWICE="" SUBAGENTS="" FORK="" THREAD_NOTES="" BESIDE=""
    . "$1"
    if [ -n "$ARRIVAL" ]; then run_orchestrator_arrival; return 0; fi
    if [ -n "$TWICE" ]; then run_orchestrator_twice; return 0; fi
    if [ -n "$SUBAGENTS" ]; then run_orchestrator_subagents; return 0; fi
    if [ -n "$BESIDE" ]; then run_orchestrator_beside_thread; return 0; fi
    if [ -n "$FORK" ]; then run_orchestrator_fork; return 0; fi
    if [ -n "$THREAD_NOTES" ]; then run_orchestrator_thread_notes; return 0; fi
    if [ -n "$NOTES" ]; then run_orchestrator_notes; return 0; fi
    if [ -n "$RESUME" ]; then run_orchestrator_resume; return 0; fi
    if [ -n "$REVIEW" ]; then
      local bin
      bin=$(mktemp -d)
      printf '#!/bin/sh\nprintf "%%s\\n" "$*"\n' > "$bin/claude"; chmod +x "$bin/claude"
      project_claude_dir() { :; }; modes_claude_model() { :; }; claude_account_env() { :; }
      PATH="$bin:$PATH" loop_review_command "$REVIEW"
      rm -rf "$bin"
      return 0
    fi
    if [ -n "$FRESH" ]; then run_orchestrator_fresh_server; return 0; fi
    if [ -n "$STEP" ]; then run_orchestrator_pool; return 0; fi
    [ -z "$MODEL" ] || export OMAC_ORCHESTRATOR_MODEL="$MODEL"
    [ -z "$EFFORT" ] || export OMAC_ORCHESTRATOR_EFFORT="$EFFORT"
    [ -z "$SUBAGENT" ] || export OMAC_ORCHESTRATOR_SUBAGENT_MODEL="$SUBAGENT"
    local home
    home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
    unset CLAUDE_CONFIG_DIR
    PROJECT_PATH=/work/project PROJECT_LABEL=project PROJECT_AGENT=claude
    project_paths() { printf 'project\t/work/project\n'; }
    project_load() { PROJECT_ROOT=$1; }
    project_worktrees() { :; }
    project_agent_get() { echo claude; }
    orchestrator_on() { return 0; }
    tmux_find() { return 1; }
    orchestrator_start() { echo "started $1" >> "$home/started"; }
    if [ -n "$RUNNING" ]; then orchestrator_target() { printf 'orchestrator\tidle\n'; }
    else orchestrator_target() { return 1; }; fi
    [ -z "$PAUSED" ] || project_kv_set orchestrator-paused 1
    orchestrator_ensure ""
    wait
    cat "$home/started" 2>/dev/null || echo "nothing started"
    agent_line() {
      local i; project_agent_args claude "$@"
      for ((i = 1; i < ${#PROJECT_AGENT_ARGS[@]}; i++)); do [ "${PROJECT_AGENT_ARGS[i - 1]}" != --agents ] || PROJECT_AGENT_ARGS[i]=JSON; done
      printf '%s' "$(printf '%q ' claude ${PROJECT_AGENT_ARGS[@]+"${PROJECT_AGENT_ARGS[@]}"})"
    }
    PROJECT_AGENT_SESSION="$SESSION" agent_line resume
    echo
    PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_SYSTEM_FILE=/tmp/system.md PROJECT_AGENT_SESSION="$SESSION" agent_line resume
    echo
    if [ -n "$MODEL" ]; then
      PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_SYSTEM_FILE=/tmp/system.md PROJECT_AGENT_FLOW=prompt agent_line prompt PROMPT
      echo
      PROJECT_AGENT_FLOW=prompt agent_line prompt PROMPT
      echo
    fi
    if [ -n "$EFFORT$SUBAGENT" ]; then
      for role in orchestrator task; do
        for mode in prompt resume; do
          PROJECT_AGENT_ORCHESTRATOR=$([ "$role" = orchestrator ] && echo 1) PROJECT_AGENT_FLOW=prompt PROJECT_AGENT_SESSION="$SESSION" \
            project_agent_args claude "$mode" PROMPT
          printf '%s %s: [%s] env: %s\n' "$role" "$mode" "${PROJECT_AGENT_ARGS[*]}" "${PROJECT_AGENT_ENV[*]-}"
        done
      done
    fi
    rm -rf "$home"
  )
  } | sed "s#$OMAC_HOME#OMAC_HOME#g"
}
