# shellcheck shell=bash
# omac — the subscription pool (#974): an ordered list of accounts (`agent:folder`, OMAC_AGENT_POOL, or
# PROJECT_AGENT_POOL for one project) a task starts on the first available of, and moves down when its own
# runs dry. The Core decides (packages/agents/core/pool.ts: resolve, pick, next); this file prepares what it reads and runs
# its answer. Sourced by bin/omac.
#
# An entry is one line, `claude:~/.claude-perso`, `claude:`, a `!` in front to switch it off; its account is
# the id omac keeps its usage record under (`claude`, `claude-perso`). A task's account is
# kept in the project-account memory (`agent:folder`) and given to its agent by project_load.
# An orchestrator follows it too (#978): its new conversations start on the first available Claude entry, and a fresh
# start moves it when its account ran out.
# A task or an orchestrator is moved by hand from the cockpit (pool_switch_manual, #1028).
# pool.tsv, one line per move: `epoch path from to reason`, at most POOL_LOG_MAX lines; `to` equal to `from` when an
# agent stays for want of a destination because accounts were set aside for their sign-in (#1605), written once.

POOL_LOG_MAX=500

pool_env_json() {
  jq -nc --arg home "$HOME" --arg claude "$(claude_default_dir)" --arg codex "${CODEX_HOME:-$HOME/.codex}" \
    '{home: $home, defaults: {claude: $claude, codex: $codex}}'
}

# pool_call OP JSON: packages/agents/core/pool.ts's answer for the operation OP over the object JSON.
pool_call() {
  jq -c --arg op "$1" --argjson env "$(pool_env_json)" '$env + . + {op: $op}' <<< "$2" | core_node pool.ts
}

# The PROJECT_AGENT_POOL of the project the checkout $1 belongs to.
project_pool_text() {
  local root
  root=$(project_root_of "$(project_realpath "$1")" 2>/dev/null) || return 0
  project_setting "$root" PROJECT_AGENT_POOL
}

# The pool of the project at ROOT, a JSON list of {agent, dir, id, active}: its own, else its Claude account
# alone (never moved to the global pool), else the global pool. `[]` when none is set: a project's Claude account
# alone is no pool, it keeps its agent and account as before.
pool_entries() {
  local own global="${OMAC_AGENT_POOL:-}"
  own=$(project_pool_text "$1")
  [ -n "${own//[[:space:]]/}" ] || [ -n "${global//[[:space:]]/}" ] || { echo '[]'; return 0; }
  pool_call resolve "$(jq -nc --arg project "$own" --arg global "${OMAC_AGENT_POOL:-}" --arg claudeDir "$(project_declared_claude_dir "$1")" \
    '{project: $project, global: $global, claudeDir: $claudeDir}')"
}

# Every entry of the global pool and of the projects' own, `id<TAB>dir`, for the agent $1: their usage is read
# beside the accounts the projects name.
pool_accounts() {
  local text label path entries
  text="${OMAC_AGENT_POOL:-}"
  project_declared
  while IFS=$'\t' read -r label path; do
    [ -n "$label" ] || continue
    text="$text"$'\n'"$(project_setting "$path" PROJECT_AGENT_POOL)"
  done <<< "$PROJECT_DECLARED"
  [ -n "${text//[[:space:]]/}" ] || return 0
  entries=$(pool_call parse "$(jq -nc --arg text "$text" '{text: $text}')") || return 0
  jq -r --arg agent "$1" '.[] | select(.agent == $agent and .dir != "") | [.id, .dir] | @tsv' <<< "$entries" | sort -u
}

pool_label() {
  local agent="${1%%-*}" rest=""
  [ "$1" = "$agent" ] || rest=" ${1#*-}"
  printf '%s%s%s' "$(printf '%s' "${agent:0:1}" | tr '[:lower:]' '[:upper:]')" "${agent:1}" "$rest"
}

# The ids of the entries (JSON list $1) an agent can start on here: installed, and signed in.
pool_ready() {
  local agents entry agent dir id ready=""
  agents=$(project_agents pool)
  while IFS='|' read -r agent dir id; do
    grep -qxF "$agent" <<< "$agents" || continue
    case "$agent" in
      codex) codex_signed_in "$dir" || continue ;;
      claude) if [ -n "$dir" ]; then claude_account_ready "$dir" >/dev/null || continue; fi ;;
    esac
    ready="$ready$id"$'\n'
  done < <(jq -r '.[] | select(.active) | [.agent, .dir, .id] | join("|")' <<< "$1")
  printf '%s' "$ready" | jq -Rsc 'split("\n") | map(select(. != ""))'
}

# pool_input ENTRIES READY [AGENT]: with AGENT only its entries count (an orchestrator's).
pool_input() {
  jq -nc --argjson entries "$1" --argjson ready "$2" --argjson records "$(usage_records | jq -sc '.')" --arg stop "${OMAC_USAGE_STOP:-95}" --argjson now "$(date +%s)" --arg agent "${3:-}" \
    '{entries: $entries, ready: $ready, records: $records, stop: (($stop | tonumber?) // 95), now: $now} + (if $agent != "" then {agent: $agent} else {} end)'
}

# pool_pick ROOT [AGENT]: the entry a new task of the project starts on (an orchestrator: the first of AGENT), as `agent|dir|id`. Fails when the
# project has no pool (the project's own agent and account, as before), or with `exhausted|RESET_EPOCH` (status 2).
pool_pick() {
  local entries ready answer
  entries=$(pool_entries "$1") || return 1
  [ "$entries" != '[]' ] && [ "$(jq 'length' <<< "$entries")" -gt 0 ] || return 1
  if [ -n "${2:-}" ] && ! jq -e --arg agent "$2" 'any(.[]; .agent == $agent)' <<< "$entries" >/dev/null; then return 1; fi
  ready=$(pool_ready "$entries")
  answer=$(pool_call pick "$(pool_input "$entries" "$ready" "${2:-}")") || return 1
  if [ "$(jq -r '.state' <<< "$answer")" = ok ]; then
    jq -r '.entry | [.agent, .dir, .id] | join("|")' <<< "$answer"
    return 0
  fi
  printf 'exhausted|%s\n' "$(jq -r '.resetAt // ""' <<< "$answer")"
  return 2
}

# The task's account at PATH: `agent:folder`, empty when none was given it.
project_task_account() {
  local file="${XDG_STATE_HOME:-$HOME/.local/state}/omac/project-account" key value found=""
  [ -f "$file" ] || return 1
  while IFS=$'\t' read -r key value; do
    [ "$key" = "$1" ] && found="$value"
  done < "$file"
  [ -n "$found" ] || return 1
  printf '%s' "$found"
}

project_account_set() { project_kv_set project-account "$1"; }

# What the task's account changes in the loaded project: its agent's folder. A task a worker runs on the VPS's setup-token
# (#1188, task-start's worker-lease, `EPOCH TASK`) gets no account folder at all, its own or its projects/ file's:
# PROJECT_WORKER_LEASE, for omac worker with-token to ask the token by.
project_task_account_apply() {
  local account agent dir
  PROJECT_WORKER_LEASE=""
  PROJECT_CODEX_HOME=""
  if worker_joined; then
    PROJECT_WORKER_LEASE=$(project_kv_get worker-lease)
    [ -z "$PROJECT_WORKER_LEASE" ] || PROJECT_CLAUDE_CONFIG_DIR=""
  fi
  account=$(project_task_account "$PROJECT_PATH") || return 0
  agent="${account%%:*}"; dir="${account#*:}"
  case "$agent" in
    codex) PROJECT_CODEX_HOME="$dir" ;;
    claude) [ -n "$PROJECT_WORKER_LEASE" ] || PROJECT_CLAUDE_CONFIG_DIR=$(claude_dir_clean "$dir") ;;
  esac
  return 0
}

# The loaded project's account as `agent:folder` for the agent $1.
project_account_current() {
  case "$1" in
    codex) printf 'codex:%s' "${PROJECT_CODEX_HOME:-}" ;;
    claude) printf 'claude:%s' "${PROJECT_CLAUDE_CONFIG_DIR:-}" ;;
    *) printf '%s:' "$1" ;;
  esac
}

# The id of the loaded project's account for the agent $1.
pool_current_id() {
  case "$1" in
    codex) if [ -z "${PROJECT_CODEX_HOME:-}" ]; then printf codex
           else pool_call parse "$(jq -nc --arg text "codex:$PROJECT_CODEX_HOME" '{text: $text}')" | jq -r '.[0].id'; fi ;;
    claude) claude_account_id "${PROJECT_CLAUDE_CONFIG_DIR:-}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# A screen or stream's text on stdin says its agent hit its usage limit: its last lines only, so that a
# conversation about limits further up is not taken for one.
agent_limit_text() {
  tail -n 12 | grep -qiE "hit your (usage )?limit|usage limit (reached|exceeded)"
}

pool_log() {
  local file lines
  file=$(state_file pool.tsv)
  printf '%s\t%s\t%s\t%s\t%s\n' "$(date +%s)" "$1" "$2" "$3" "$4" >> "$file"
  lines=$(wc -l < "$file" 2>/dev/null)
  [ "${lines:-0}" -le "$POOL_LOG_MAX" ] || { tail -n "$POOL_LOG_MAX" "$file" > "$file.tmp" && mv "$file.tmp" "$file"; }
  return 0
}

# pool_log_stay PATH FROM EXCLUDED: the agent at PATH stays on FROM (an id), the accounts of EXCLUDED (JSON,
# [{id, reason}], pool.ts) set aside for their sign-in; not written again while it is the path's last line.
pool_log_stay() {
  local from reason last id why
  from=$(pool_label "$2")
  reason=$(jq -r '.[] | [.id, .reason] | @tsv' <<< "$3" | while IFS=$'\t' read -r id why; do
      case "$why" in
        (refused) omac_text pool.excluded.refused "account=$(pool_label "$id")" ;;
        (*) omac_text pool.excluded.signed-out "account=$(pool_label "$id")" ;;
      esac
    done | paste -sd ';' - | sed 's/;/; /g')
  [ -n "$reason" ] || return 0
  last=$(awk -F'\t' -v p="$1" '$2 == p' "$(state_file pool.tsv)" 2>/dev/null | tail -n 1 | cut -f3-)
  [ "$last" != "$from"$'\t'"$from"$'\t'"$reason" ] || return 0
  pool_log "$1" "$from" "$from" "$reason"
}

pool_reason_text() {
  case "$(jq -r '.kind' <<< "$1")" in
    window) omac_text pool.reason.window "label=$(jq -r '.label' <<< "$1")" "percent=$(jq -r '.percent' <<< "$1")" ;;
    manual) omac_text pool.reason.manual ;;
    *) omac_text pool.reason.limit ;;
  esac
}

# pool_switch PATH ENTRY REASON FROM_ID: the task at PATH moves to the entry (JSON), with its conversation
# (agent_switch), and the move is told: a notification and a line of the journal.
pool_switch() {
  local path="$1" agent dir id reason from out
  agent=$(jq -r '.agent' <<< "$2"); dir=$(jq -r '.dir' <<< "$2"); id=$(jq -r '.id' <<< "$2")
  reason=$(pool_reason_text "$3"); from="$4"
  out=$(agent_switch "$path" "$agent" "" "$agent:$dir") || { printf '%s\n' "$out" >&2; return 1; }
  pool_log "$path" "$(pool_label "$from")" "$(pool_label "$id")" "$reason"
  notify "OMAC" "$(omac_text pool.switched "title=$(agent_project_load "$path"; printf '%s' "$PROJECT_TITLE")" "from=$(pool_label "$from")" "to=$(pool_label "$id")" "reason=$reason")" "" done
  return 0
}

# watch's pass: a task at rest in a project with a pool whose account ran out (its agent says so, or its windows
# are at OMAC_USAGE_STOP) moves to the next available entry. One agent per pass at most (#1584), the pass every
# 5 minutes: those whose screen shows the limit first, then those moved ahead of it. A task on an account outside the
# pool, or with its agent working, is left; one that moved never moves back by itself. The main checkout's agent is the
# product's (OMAC_HOOKS_POOL_MAIN_OUT SESSION AGENT, project loaded, succeeding only when it moved it: the orchestrator's
# fresh start on its limit alone, pool_watch_orchestrator).
POOL_WATCH_MOVED=3
pool_watch() {
  local agents status session path agent hot=false round limited rc
  pool_usage_hot && hot=true
  agents=$(watch_recorded_agents)
  for round in limit window; do
    [ "$round" = limit ] || [ "$hot" = true ] || return 0
    while IFS=$'\t' read -r status session path agent _; do
      [ "$status" != working ] || continue
      case "$agent" in claude|codex) ;; *) continue ;; esac
      [ -d "$path" ] || continue
      limited=false
      sess_read "$session" 2>/dev/null </dev/null | agent_limit_text && limited=true
      if [ "$round" = limit ]; then [ "$limited" = true ] || continue
      else [ "$limited" = false ] || continue; fi
      rc=0
      pool_watch_one "$session" "$path" "$agent" "$limited" </dev/null || rc=$?
      [ "$rc" != "$POOL_WATCH_MOVED" ] || return 0
    done <<< "$agents"
  done
  return 0
}

# pool_watch_one SESSION PATH AGENT LIMITED: the agent moved if its account ran out, in a subshell (its project
# loaded there); exits POOL_WATCH_MOVED when it was.
pool_watch_one() {
  ( local session="$1" path="$2" agent="$3" limited="$4" root entries current ready answer
    agent_project_load "$path"
    if [ -z "$PROJECT_WORKTREE" ]; then
      if hooks_run OMAC_HOOKS_POOL_MAIN_OUT "$session" "$agent"; then exit "$POOL_WATCH_MOVED"; fi
      exit 0
    fi
    [ -z "$(tmx show-options -qv -t "=$session:" @omac_orchestrator 2>/dev/null)" ] || exit 0
    root="$PROJECT_ROOT"
    entries=$(pool_entries "$root") || exit 0
    [ "$(jq 'length' <<< "$entries")" -gt 0 ] || exit 0
    current=$(pool_current_id "$agent")
    jq -e --arg id "$current" 'any(.[]; .id == $id)' <<< "$entries" >/dev/null || exit 0
    ready=$(pool_ready "$entries")
    answer=$(pool_call next "$(pool_input "$entries" "$ready" | jq -c --arg current "$current" --argjson limited "$limited" '. + {current: $current, limited: $limited}')") || exit 0
    if [ "$(jq -r '.state' <<< "$answer")" != switch ]; then
      [ "$(jq -r '.state' <<< "$answer")" != none ] || pool_log_stay "$path" "$current" "$(jq -c '.excluded // []' <<< "$answer")"
      exit 0
    fi
    pool_switch "$path" "$(jq -c '.entry' <<< "$answer")" "$(jq -c '.reason' <<< "$answer")" "$current" || exit 0
    exit "$POOL_WATCH_MOVED" )
}

# Some account's usage reached the stop level in a window (OMAC_USAGE_STOP), reset since or not: without one, and
# without a limit on its agent's screen, no agent at rest has to move (packages/agents/core/pool.ts next stays), and pool_watch
# asks the pool nothing (#1038).
pool_usage_hot() {
  usage_records | jq -se --arg stop "${OMAC_USAGE_STOP:-95}" \
    'any(.[].limits[]?; ((.percent // 0) * 100 | round) >= (($stop | tonumber?) // 95))' >/dev/null 2>&1
}

# ── The orchestrator's account (#978) ────────────────────────────────────────
# The orchestrator's account is the project-account memory of the project's root, like a task's of its
# worktree: project_load gives it to the agent. A new conversation takes the first available entry of its
# agent; a resumed one stays where its conversation is, until pool_watch_orchestrator starts it afresh.

# pool_orchestrator_choice ROOT AGENT: `dir|id` the new conversation starts on: the entry pool_watch chose
# (ORCHESTRATOR_POOL_ENTRY, JSON), else the first available of the pool, or with `limited` the entry after its own. Fails without a pool or an available entry.
pool_orchestrator_choice() {
  local row entries current answer
  if [ -n "${ORCHESTRATOR_POOL_ENTRY:-}" ]; then
    jq -r '[.dir, .id] | join("|")' <<< "$ORCHESTRATOR_POOL_ENTRY"
    return 0
  fi
  if [ "${3:-}" = limited ]; then
    # Its agent said its account ran out: the next entry, not the first (which may be that account).
    entries=$(pool_entries "$1") || return 1
    current=$(pool_current_id "$2")
    answer=$(pool_call next "$(pool_input "$entries" "$(pool_ready "$entries")" "$2" | jq -c --arg current "$current" '. + {current: $current, limited: true}')") || return 1
    [ "$(jq -r '.state' <<< "$answer")" = switch ] || return 1
    jq -r '.entry | [.dir, .id] | join("|")' <<< "$answer"
    return 0
  fi
  row=$(pool_pick "$1" "$2") || return 1
  printf '%s|%s' "$(cut -d'|' -f2 <<< "$row")" "$(cut -d'|' -f3 <<< "$row")"
}

# pool_orchestrator_move ROOT AGENT DIR ID REASON: the project loaded now runs its orchestrator on that account;
# a different one than before is told (journal and notification).
pool_orchestrator_move() {
  local root="$1" agent="$2" dir="$3" id="$4" reason="${5:-}" from
  [ -n "$reason" ] || reason=$(omac_text pool.reason.start)
  from=$(pool_current_id "$agent")
  project_account_set "$agent:$dir"
  project_task_account_apply
  [ "$from" != "$id" ] || return 0
  pool_log "$root" "$(pool_label "$from")" "$(pool_label "$id")" "$reason"
  notify "OMAC" "$(omac_text pool.switched.orchestrator "title=$PROJECT_LABEL" "from=$(pool_label "$from")" "to=$(pool_label "$id")" "reason=$reason")" "" done
  return 0
}

# ── Changing the account by hand (#1028) ─────────────────────────────────────
# The cockpit's Agent line of a task's context: `omac pool options PATH` lists the entries a task (or the orchestrator
# of the main checkout) can be moved to, `pool_switch_manual PATH ID` moves it: a task by pool_switch, the
# orchestrator by a fresh start on that entry. Never while its agent works, never to the account it is on.

# pool_manual_state: the loaded project's `orchestrator|task`, its running agent and its status, one per line. The caller
# loads the project itself: run in a $( ), a project_load here would leave PROJECT_ROOT, PROJECT_TITLE… unset in it.
pool_manual_state() {
  local session agent found
  session=$(tmux_find "$PROJECT_PATH") || return 1
  agent=$(tmx show-options -qv -t "=$session:" @omac_agent 2>/dev/null)
  found=$(sess_agent_at "$PROJECT_PATH")
  if [ -z "$PROJECT_WORKTREE" ]; then printf 'orchestrator\n'; else printf 'task\n'; fi
  printf '%s\n%s\n' "$agent" "${found#*$'\t'}"
}

# pool_options PATH: `{orchestrator, working, current, entries: [{id, agent, current, state, label, percent}]}`; the entries
# empty without a pool.
pool_options() {
  local state kind agent status entries current ready
  agent_project_load "$1"
  state=$(pool_manual_state) || { echo '{"orchestrator":false,"working":false,"current":"","entries":[]}'; return 0; }
  { read -r kind; read -r agent; read -r status; } <<< "$state"
  case "$agent" in claude|codex) ;; *) echo '{"orchestrator":false,"working":false,"current":"","entries":[]}'; return 0 ;; esac
  entries=$(pool_entries "$PROJECT_ROOT") || entries='[]'
  ready=$(pool_ready "$entries")
  current=$(pool_current_id "$agent")
  pool_call options "$(pool_input "$entries" "$ready" "$([ "$kind" = orchestrator ] && printf %s "$agent")" | jq -c --arg current "$current" '. + {current: $current}')" \
    | jq -c --arg kind "$kind" --arg status "$status" --arg current "$current" --arg agent "$agent" --arg agents "$(project_agents)" \
      '{agent: $agent, agents: ($agents | split("\n") | map(select(. != ""))), orchestrator: ($kind == "orchestrator"), working: ($status == "working"), current: $current, entries: .}'
}

# pool_switch_manual PATH ID: PATH's agent moved to the pool entry ID, as the cockpit asks; the main checkout's by the
# product (OMAC_HOOKS_POOL_MAIN_SWITCH ENTRY, project loaded: the orchestrator's fresh start, orchestrator_pool_switch).
pool_switch_manual() {
  local path="$1" id="$2" state kind agent status entries current entry
  agent_project_load "$path"
  state=$(pool_manual_state) || { echo "No agent is running for $path" >&2; return 1; }
  { read -r kind; read -r agent; read -r status; } <<< "$state"
  case "$agent" in claude|codex) ;; *) echo "No agent is running for $PROJECT_TITLE" >&2; return 1 ;; esac
  entries=$(pool_entries "$PROJECT_ROOT") || entries='[]'
  [ "$kind" != orchestrator ] || entries=$(jq -c --arg a "$agent" '[.[] | select(.agent == $a)]' <<< "$entries")
  [ "$(jq 'length' <<< "$entries")" -gt 0 ] || { echo "$PROJECT_TITLE has no subscription pool" >&2; return 1; }
  entry=$(jq -c --arg id "$id" 'map(select(.id == $id and .active)) | .[0] // empty' <<< "$entries")
  [ -n "$entry" ] || { echo "$id is not an account of $PROJECT_TITLE's pool" >&2; return 1; }
  current=$(pool_current_id "$agent")
  [ "$current" != "$id" ] || { echo "$PROJECT_TITLE already runs on $(pool_label "$id")" >&2; return 1; }
  [ "$status" != working ] || { echo "$PROJECT_TITLE's agent is working: wait for its turn to end, or interrupt it" >&2; return 1; }
  if [ "$kind" = orchestrator ]; then
    hooks_run OMAC_HOOKS_POOL_MAIN_SWITCH "$entry"
    return
  fi
  pool_switch "$path" "$entry" '{"kind":"manual"}' "$current"
}

# A new conversation of the orchestrator of ROOT (project loaded): on its pool's first available entry of AGENT.
# Without a pool, or with all of it out, nothing changes.
pool_orchestrator_use() {
  local root="$1" agent="$2" choice
  if [ "$(jq 'length' <<< "$(pool_entries "$root")")" = 0 ]; then
    project_task_account "$root" >/dev/null && { project_account_set ""; agent_project_load "$PROJECT_PATH"; }
    return 0
  fi
  choice=$(pool_orchestrator_choice "$root" "$agent") || return 0
  pool_orchestrator_move "$root" "$agent" "${choice%%|*}" "${choice#*|}" "${ORCHESTRATOR_POOL_REASON:-}"
}

# The why of a queue that starts nothing, for a project whose whole pool is out: when the first account frees.
pool_blocked_text() {
  local reset="$1"
  if [ -n "$reset" ]
  then omac_text usage.blocked.pool "when=$(date -d "@$reset" '+%b %d %H:%M' 2>/dev/null || date -r "$reset" '+%b %d %H:%M' 2>/dev/null)"
  else omac_text usage.blocked.pool.undated
  fi
}

# ── The folder the Claude accounts share (#994) ─────────────────────────────
# ~/.claude-shared holds the user's settings.json, CLAUDE.md, skills, agents, commands and output styles; each
# signed-in account's folder links to it (packages/agents/core/claudeShared.ts decides and does the files). `omac pool share` merges
# the accounts' own copies into it, backing each one up as NAME.bak-DATE; nothing is shared without that command.

claude_shared_dir() { printf '%s' "${OMAC_CLAUDE_SHARED_DIR:-$HOME/.claude-shared}"; }

# pool_share_call OP [JSON]: packages/agents/core/claudeShared.ts's answer for the operation OP.
pool_share_call() {
  local body="${2:-}"
  [ -n "$body" ] || body='{}'
  jq -c --arg op "$1" --arg shared "$(claude_shared_dir)" '. + {op: $op, shared: $shared}' <<< "$body" | core_node claudeShared.ts
}

# The folders of the signed-in Claude accounts, the default first: one per line.
pool_claude_dirs() {
  local id dir
  if claude_signed_in ""; then claude_default_dir; printf '\n'; fi
  while IFS=$'\t' read -r id dir; do
    [ -n "$dir" ] && claude_signed_in "$dir" && printf '%s\n' "$dir"
  done < <(claude_accounts)
  return 0
}

pool_share_input() {
  local default="" accounts
  claude_signed_in "" && default=$(claude_default_dir)
  accounts=$(pool_claude_dirs | awk -v d="$default" 'NF && $0 != d && !seen[$0]++' | jq -Rsc 'split("\n") | map(select(. != ""))')
  jq -nc --arg default "$default" --argjson accounts "$accounts" '{defaultDir: $default, accounts: $accounts}'
}

# pool_share [--dry-run]: merges the accounts' own settings and skills into the shared folder and links them to it.
pool_share() {
  local op=share answer
  case "${1:-}" in --dry-run) op=plan ;; "") ;; *) echo "usage: omac pool share [--dry-run]" >&2; return 1 ;; esac
  answer=$(pool_share_call "$op" "$(pool_share_input)") || return 1
  if [ -z "$(jq -r '.lines[]?' <<< "$answer")" ]; then echo "$(short_path "$(claude_shared_dir)") is already shared by every account"; return 0; fi
  jq -r '.lines[]' <<< "$answer"
  if [ "$op" = plan ]; then echo "dry run: nothing was written"; else echo "done: each replaced item is kept as NAME.bak-DATE next to its link (skills in skills.bak-DATE/)"; fi
}

# The links the account folder $1 needs, when the shared folder exists.
pool_share_link() {
  [ -n "${1:-}" ] && [ -d "$(claude_shared_dir)" ] || return 0
  pool_share_call link "$(jq -nc --arg dir "$1" '{dir: $dir}')" >/dev/null
}

# `ACCOUNT<TAB>ITEM<TAB>REASON` for each item of a signed-in account that is not a link to the shared folder.
pool_share_check() {
  [ -d "$(claude_shared_dir)" ] || return 0
  pool_share_call check "$(pool_share_input | jq -c '{accounts: ([.defaultDir] + .accounts | map(select(. != "")))}')" \
    | jq -r '.findings[] | [.account, .item, .reason] | @tsv'
}

# ── The pool of plugins and skills other machines copy (#1813) ────────────
# packages/agents/core/claudePool.ts reads the default account and the shared folder; the bash only adds what git knows of a
# skill that lives in a clone (its root, origin and commit), so that a worker clones the repository rather than copies files.

# `NAME<TAB>ROOT<TAB>ORIGIN<TAB>COMMIT` for each skill of the folder $1 whose real folder is in a git clone with an origin.
pool_git_skills() {
  local link name real root url commit
  for link in "$1"/*; do
    [ -L "$link" ] || continue
    name=$(basename "$link")
    real=$(cd "$link" 2>/dev/null && pwd -P) || continue
    root=$(git -C "$real" rev-parse --show-toplevel 2>/dev/null) || continue
    url=$(git -C "$root" remote get-url origin 2>/dev/null) || continue
    commit=$(git -C "$root" rev-parse HEAD 2>/dev/null) || continue
    printf '%s\t%s\t%s\t%s\n' "$name" "$root" "$url" "$commit"
  done
}

# pool_manifest: this machine's pool as JSON, what a worker aligns on (omac worker pool).
pool_manifest() {
  local claude shared git
  claude=$(claude_default_dir)
  shared=$(claude_shared_dir)
  git=$({ pool_git_skills "$shared/skills"; pool_git_skills "$claude/skills"; } \
    | jq -Rsc 'split("\n") | map(select(. != "") | split("\t") | {name: .[0], root: .[1], url: .[2], commit: .[3]})')
  jq -nc --arg claude "$claude" --arg shared "$shared" --arg omac "$(skill_source)" --argjson git "$git" \
    '{op: "manifest", claudeDir: $claude, sharedDir: $shared, omacSkill: $omac, gitSkills: $git}' | core_node claudePool.ts
}

# ── Connecting an account from the cockpit (#976) ───────────────────────────
# `omac pool connect AGENT NAME` makes the account's folder and signs in to it in a hidden tmux session
# (`claude auth login`); the cockpit reads the link with
# `connect-show`, gives Claude's code back with `connect-code` (on stdin, never in a argument), and the account
# joins the end of OMAC_AGENT_POOL once it is signed in. The state file keeps `state agent folder new` only:
# never the code, a token or the screen.

POOL_CONNECT_TIMEOUT_DEFAULT=900

pool_connect_state_file() { project_state "pool-connect.$1"; }
pool_connect_session() { printf 'omac-connect-%s' "$1"; }

# A login screen on stdin: `url`, `prompt` (Claude asks for the code) and
# `error` (one line, cut short), each as `key<TAB>value`. Never more of the screen than that.
pool_connect_screen() {
  local text
  text=$(sed "s/$(printf '\033')\\[[0-9;?]*[a-zA-Z]//g")
  printf '%s\n' "$text" | grep -Eo 'https://[^[:space:]]+' | head -1 | sed 's/^/url\t/'
  printf '%s\n' "$text" | awk 'NF == 1 && $1 ~ /^[A-Z0-9][A-Z0-9][A-Z0-9][A-Z0-9]-[A-Z0-9]+$/ {print "code\t" $1; exit}'
  printf '%s\n' "$text" | grep -qiE 'paste code here|paste the code' && printf 'prompt\t1\n'
  printf '%s\n' "$text" | grep -iE 'invalid (code|authorization)|oauth error|login failed|authentication failed|sign-?in failed|code (has )?expired|expired' \
    | grep -viE 'expires in' | tail -n 1 | tr '\t' ' ' | sed 's/^[[:space:]]*//' | cut -c1-160 | sed 's/^/error\t/'
  return 0
}

pool_connect_read() {
  local file line tab=$'\t' sep=$'\037'; file=$(pool_connect_state_file "$1")
  [ -f "$file" ] || return 1
  IFS= read -r line < "$file"
  IFS=$sep read -r POOL_CONNECT_STATE POOL_CONNECT_AGENT POOL_CONNECT_DIR POOL_CONNECT_NEW POOL_CONNECT_MESSAGE <<< "${line//$tab/$sep}"
}

pool_connect_write() {
  printf '%s\t%s\t%s\t%s\t%s\n' "$2" "$3" "$4" "$5" "${6:-}" > "$(pool_connect_state_file "$1")"
}

# `ID<TAB>1|0` for the account agent:folder ($1, $2): its id, and whether OMAC_AGENT_POOL has an entry of it.
pool_connect_probe() {
  pool_call parse "$(jq -nc --arg text "${OMAC_AGENT_POOL:-}"$'\n'"$1:$2" '{text: $text}')" \
    | jq -r '(.[-1].id) as $id | [$id, (if any(.[:-1][]; .id == $id) then "1" else "0" end)] | @tsv'
}

# Adds `agent:folder` to the end of OMAC_AGENT_POOL unless an entry of that account is there.
pool_connect_join() {
  local agent="$1" dir="$2" text probe
  probe=$(pool_connect_probe "$agent" "$dir")
  [ "${probe#*$'\t'}" = 0 ] || return 0
  text="${OMAC_AGENT_POOL:-}"
  [ -z "${text//[[:space:]]/}" ] || text="$text"$'\n'
  cmd_config set OMAC_AGENT_POOL "$text$agent:$(short_path "$dir")"
}

# Only a machine-local account is selected. Never accept a home directory from a worker order.
codex_task_account() {
  local choice dir
  project_agents pool | grep -qx codex || { echo "Codex is not enabled here"; return 1; }
  if choice=$(pool_pick "$1" codex); then
    IFS='|' read -r _ dir _ <<< "$choice"
  elif [ "${choice%%|*}" = exhausted ]; then
    echo "No available Codex account in the pool"; return 1
  else dir=""; fi
  codex_signed_in "$dir" || { echo "Sign in with codex login on this machine first"; return 1; }
  printf 'codex:%s' "$dir"
}

codex_signed_in() {
  local home="${1:-${CODEX_HOME:-$HOME/.codex}}"
  [ -d "$home" ] && CODEX_HOME="$home" codex login status </dev/null >/dev/null 2>&1
}

pool_connect_signed_in() {
  case "$1" in
    codex) codex_signed_in "$2" ;;
    claude) claude_signed_in "$2" ;;
    *) return 1 ;;
  esac
}

# The folder of a new account's name: ~/.claude-NAME.
pool_connect_folder() { printf '%s/.%s-%s' "$HOME" "$1" "$2"; }

pool_connect_session_alive() { tmx has-session -t "=$(pool_connect_session "$1")" 2>/dev/null; }

# The command the hidden session runs: the login, a deadline that stops it, then connect-finish with its status.
pool_connect_script() {
  cat <<'SCRIPT'
agent=$1 dir=$2 id=$3 limit=$4 omac=$5 marker=$6
case "$agent" in
  codex) set -- env CODEX_HOME="${dir:-${CODEX_HOME:-$HOME/.codex}}" codex login --device-auth ;;
  claude) if [ -n "$dir" ]; then set -- env CLAUDE_CONFIG_DIR="$dir" BROWSER=true claude auth login --claudeai; else set -- env BROWSER=true claude auth login --claudeai; fi ;;
esac
"$@" <&0 &
pid=$!
( sleep "$limit"; : > "$marker"; kill "$pid" 2>/dev/null ) &
watchdog=$!
wait "$pid"
status=$?
kill "$watchdog" 2>/dev/null
"$omac" pool connect-finish "$id" "$status" >/dev/null 2>&1
SCRIPT
}

pool_connect_start() {
  local agent="$1" name="${2:-}" dir="${3:-}" new=0 id probe limit script
  case "$agent" in claude|codex) ;; *) echo "omac pool connect: expected claude or codex" >&2; return 1 ;; esac
  command -v "$agent" >/dev/null 2>&1 || { echo "$agent is not installed" >&2; return 1; }
  command -v tmux >/dev/null 2>&1 || { echo "tmux is not installed" >&2; return 1; }
  [ "$agent" != claude ] || claude auth login --help >/dev/null 2>&1 || { echo "this Claude Code has no \`claude auth login\`: update it" >&2; return 1; }
  if [ -n "$name" ]; then
    printf '%s' "$name" | grep -Eq '^[a-z0-9][a-z0-9_-]{0,30}$' || { echo "A name is lowercase letters, digits, - and _ (30 at most)" >&2; return 1; }
    dir=$(pool_connect_folder "$agent" "$name")
    probe=$(pool_connect_probe "$agent" "$dir"); id="${probe%%$'\t'*}"
    if [ "${probe#*$'\t'}" = 1 ] || [ -e "$dir" ]; then echo "The account name $name is already taken ($(short_path "$dir"))" >&2; return 1; fi
    mkdir -p "$dir" && chmod 700 "$dir" || { echo "could not create $dir" >&2; return 1; }
    [ "$agent" != claude ] || pool_share_link "$dir"
    new=1
  else
    case "$agent:$dir" in 'codex:~/'*) dir="$HOME/${dir#??}" ;; esac
    [ "$agent" != claude ] || dir=$(claude_dir_clean "$dir")
    [ -z "$dir" ] || dir=$(project_realpath "$dir")
    probe=$(pool_connect_probe "$agent" "$dir"); id="${probe%%$'\t'*}"
    [ -z "$dir" ] || [ -d "$dir" ] || mkdir -p "$dir" || { echo "could not create $dir" >&2; return 1; }
  fi
  if pool_connect_read "$id" && [ "$POOL_CONNECT_STATE" = running ] && pool_connect_session_alive "$id"; then
    echo "$id is already being connected" >&2; return 1
  fi
  limit="$POOL_CONNECT_TIMEOUT_DEFAULT"
  pool_connect_write "$id" running "$agent" "$dir" "$new"
  script=$(pool_connect_script)
  if ! tmx new-session -d -s "$(pool_connect_session "$id")" -x 200 -y 50 \
      "$(printf '%q ' bash -c "$script" omac-connect "$agent" "$dir" "$id" "$limit" "$(command -v omac || echo "$OMAC_HOME/bin/omac")" "$(pool_connect_state_file "$id").timeout")"; then
    pool_connect_write "$id" failed "$agent" "$dir" "$new" "could not open the sign-in session"
    [ "$new" != 1 ] || rmdir "$dir" 2>/dev/null
    echo "could not open the sign-in session" >&2; return 1
  fi
  printf 'id\t%s\n' "$id"
}

# The login ended (its status $2): signed in, the account joins the pool; else the state says why.
pool_connect_finish() {
  local id="$1" status="${2:-1}" message
  pool_connect_read "$id" && [ "$POOL_CONNECT_STATE" = running ] || return 0
  [ ! -f "$(pool_connect_state_file "$id").timeout" ] || { status=124; rm -f "$(pool_connect_state_file "$id").timeout"; }
  if [ "$status" = 0 ] && pool_connect_signed_in "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR"; then
    [ "$POOL_CONNECT_AGENT" != claude ] || pool_share_link "$POOL_CONNECT_DIR"
    pool_connect_join "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" || { pool_connect_write "$id" failed "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" "$POOL_CONNECT_NEW" "signed in, but the pool could not be written"; return 0; }
    pool_connect_write "$id" done "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" "$POOL_CONNECT_NEW"
    return 0
  fi
  case "$status" in
    143|137|124) pool_connect_write "$id" timeout "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" "$POOL_CONNECT_NEW" "timed out"; pool_connect_discard "$id" ;;
    *) message=$(tmx capture-pane -p -J -t "=$(pool_connect_session "$id"):" 2>/dev/null | pool_connect_screen | awk -F'\t' '$1 == "error" { print $2 }')
       [ -n "$message" ] || message="the sign-in did not complete"
       pool_connect_write "$id" failed "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" "$POOL_CONNECT_NEW" "$message"
       pool_connect_discard "$id" ;;
  esac
  return 0
}

# A new account's folder left by a connection that did not end signed in: gone, unless it holds a sign-in.
pool_connect_discard() {
  pool_connect_read "$1" || return 0
  [ "$POOL_CONNECT_NEW" = 1 ] || return 0
  [ -n "$POOL_CONNECT_DIR" ] || return 0
  pool_connect_signed_in "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" && return 0
  rm -rf "$POOL_CONNECT_DIR"
}

# state<TAB>running|done|failed|timeout|cancelled; while running: url, prompt (Claude waits for its code),
# error; else: output (why).
pool_connect_show() {
  local id="$1" screen
  pool_connect_read "$id" || { printf 'state\tfailed\noutput\tno such sign-in\n'; return 0; }
  if [ "$POOL_CONNECT_STATE" = running ] && ! pool_connect_session_alive "$id"; then
    pool_connect_finish "$id" 1
    pool_connect_read "$id"
  fi
  printf 'state\t%s\n' "$POOL_CONNECT_STATE"
  if [ "$POOL_CONNECT_STATE" = running ]; then
    screen=$(tmx capture-pane -p -J -t "=$(pool_connect_session "$id"):" 2>/dev/null)
    printf '%s\n' "$screen" | pool_connect_screen
  elif [ -n "$POOL_CONNECT_MESSAGE" ]; then
    printf 'output\t%s\n' "$POOL_CONNECT_MESSAGE"
  fi
  return 0
}

# The code Claude shows after the account is accepted, on stdin: pasted into the login, never in an argument.
pool_connect_code() {
  local id="$1" code buffer
  pool_connect_read "$id" && [ "$POOL_CONNECT_STATE" = running ] && pool_connect_session_alive "$id" || { echo "no sign-in is waiting" >&2; return 1; }
  code=$(tr -d '[:space:]')
  [ -n "$code" ] || { echo "the code is empty" >&2; return 1; }
  buffer="omac-connect-$id"
  printf '%s' "$code" | tmx load-buffer -b "$buffer" - || return 1
  tmx paste-buffer -d -b "$buffer" -t "=$(pool_connect_session "$id"):" || return 1
  tmx send-keys -t "=$(pool_connect_session "$id"):" Enter
}

pool_connect_cancel() {
  local id="$1"
  pool_connect_read "$id" || return 0
  [ "$POOL_CONNECT_STATE" != running ] || pool_connect_write "$id" cancelled "$POOL_CONNECT_AGENT" "$POOL_CONNECT_DIR" "$POOL_CONNECT_NEW" "cancelled"
  tmx kill-session -t "=$(pool_connect_session "$id")" 2>/dev/null
  pool_connect_discard "$id"
  return 0
}

# Removes the folder of an account no pool and no project names any more.
pool_forget() {
  local dir label path used
  dir=$(project_realpath "$1")
  case "$dir" in "$HOME"/.claude-*) ;; *) echo "only ~/.claude-NAME folders can be deleted" >&2; return 1 ;; esac
  [ -d "$dir" ] || { echo "no such folder: $(short_path "$dir")" >&2; return 1; }
  used=$(pool_accounts claude | awk -F'\t' -v d="$dir" '$2 == d' | head -1)
  project_declared
  while IFS=$'\t' read -r label path; do
    [ -n "$label" ] || continue
    [ "$(project_declared_claude_dir "$path")" != "$dir" ] || used=$label
  done <<< "$PROJECT_DECLARED"
  [ -z "$used" ] || { echo "$(short_path "$dir") is still used: remove it from the pool and the projects first" >&2; return 1; }
  rm -rf "$dir"
  echo "deleted $(short_path "$dir")"
}

# ── Setup-tokens for the workers (#1188, docs/WORKERS.md § 5) ────────────────
# One `claude setup-token` per Claude account of the pool, kept by secret_set under CLAUDE_ACCOUNT_TOKEN_<id> (never in
# agents.env, config.sh nor omac.db), and the day it was typed under CLAUDE_ACCOUNT_TOKEN_DATE_<id>. Only the VPS keeps them:
# a task on a worker runs on the account packages/agents/core/tokens.ts picks, and its worker asks for that token for its lease alone
# (POST /api/worker/token). The VPS's own sessions keep CLAUDE_CODE_OAUTH_TOKEN (PROVIDER_SECRETS) and their folders.

pool_token_name() { printf 'CLAUDE_ACCOUNT_TOKEN_%s' "$1"; }
pool_token_date_name() { printf 'CLAUDE_ACCOUNT_TOKEN_DATE_%s' "$1"; }
pool_token_id_valid() { [[ "$1" =~ ^claude(-[A-Za-z0-9_-]+)?$ ]]; }

# pool_token_set ID: the token on stdin, kept with today's date; empty forgets both.
pool_token_set() {
  local id="$1" value
  pool_token_id_valid "$id" || { echo "not a Claude account: $id" >&2; return 1; }
  value=$(tr -d '[:space:]')
  if [ -z "$value" ]; then
    secret_delete "$(pool_token_name "$id")"
    secret_delete "$(pool_token_date_name "$id")"
    return 0
  fi
  secret_set "$(pool_token_name "$id")" "$value" || return 1
  secret_set "$(pool_token_date_name "$id")" "$(date -u +%Y-%m-%d)"
}

# pool_token_get ID: the token on stdout, for the Core's POST /api/worker/token only.
pool_token_get() {
  pool_token_id_valid "$1" || return 1
  secret_get "$(pool_token_name "$1")"
}

# The Claude accounts a token can be kept for, `id<TAB>created<TAB>signin<TAB>folder`, created empty when none is: the default
# login, the projects' accounts and the pools' (claude_accounts). signin is `ok`, or `out` when no agent can start on the
# account's folder (claude_account_ready, #1591); empty for the default one, omac's own, signed in its own way. Never the token.
pool_tokens() {
  local id dir created signin
  claude_accounts | while IFS=$'\t' read -r id dir; do
    [ -n "$id" ] || continue
    created=""
    if [ -n "$(pool_token_get "$id")" ]; then
      created=$(secret_get "$(pool_token_date_name "$id")")
      [ -n "$created" ] || created=unknown
    fi
    signin=""
    if [ -n "$dir" ]; then
      if claude_account_ready "$dir" >/dev/null; then signin=ok; else signin=out; fi
    fi
    printf '%s\t%s\t%s\t%s\n' "$id" "$created" "$signin" "$dir"
  done | awk -F'\t' '!seen[$1]++'
}

# The kept tokens as JSON, [{id, created}], for packages/agents/core/tokens.ts.
pool_tokens_json() {
  pool_tokens | jq -Rsc 'split("\n") | map(select(. != "") | split("\t") | select(.[1] != "") | {id: .[0], created: .[1]})'
}

# pool_worker_pick ROOT: the id of the Claude account a task of the project at ROOT starts on when it runs on a worker, by
# packages/agents/core/tokens.ts (the pool's pick among the accounts with a valid token). The project's own Claude account when it has no
# pool. Fails with the reason on stdout.
pool_worker_pick() {
  local entries answer
  entries=$(pool_entries "$1") || return 1
  [ "$(jq 'length' <<< "$entries")" -gt 0 ] || entries=$(pool_call parse "$(jq -nc --arg text "claude:$(project_declared_claude_dir "$1")" '{text: $text}')") || return 1
  answer=$(jq -nc --argjson entries "$entries" --argjson records "$(usage_records | jq -sc '.')" --argjson tokens "$(pool_tokens_json)" \
    --arg stop "${OMAC_USAGE_STOP:-95}" --argjson now "$(date +%s)" \
    '{entries: $entries, records: $records, tokens: $tokens, stop: (($stop | tonumber?) // 95), now: $now}' | core_node tokens.ts pick) || return 1
  if [ "$(jq -r '.state' <<< "$answer")" = ok ]; then
    jq -r '.id' <<< "$answer"
    return 0
  fi
  jq -r '.reason' <<< "$answer"
  return 1
}

cmd_pool() {
  case "${1:-}" in
    connect)
      if [ "${3:-}" = --dir ]; then pool_connect_start "${2:-}" "" "${4:-}"
      elif [ -n "${3:-}" ]; then pool_connect_start "${2:-}" "$3"
      else echo "omac pool connect AGENT NAME|--dir FOLDER: a name is needed" >&2; return 1; fi ;;
    reconnect) pool_connect_start "${2:-}" "" "${3:-}" ;;
    connect-show) pool_connect_show "${2:-}" ;;
    connect-code) pool_connect_code "${2:-}" ;;
    connect-cancel) pool_connect_cancel "${2:-}" ;;
    connect-finish) pool_connect_finish "${2:-}" "${3:-1}" ;;
    share) pool_share "${2:-}" ;;
    forget) pool_forget "${2:-}" ;;
    options) pool_options "${2:-}" ;;
    switch) pool_switch_manual "${2:-}" "${3:-}" ;;
    token-set) pool_token_set "${2:-}" ;;
    token-get) pool_token_get "${2:-}" ;;
    tokens) pool_tokens ;;
    manifest) pool_manifest ;;
    *) echo "usage: omac pool connect AGENT NAME | reconnect AGENT [FOLDER] | connect-show ID | connect-code ID < code | connect-cancel ID | share [--dry-run] | forget FOLDER | options PATH | switch PATH ID | token-set ID < token | token-get ID | tokens | manifest" >&2; return 1 ;;
  esac
}
