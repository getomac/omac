# shellcheck shell=bash
# omac — Agent sessions, in tmux in the background. Sourced by bin/omac.
#
# Agents run in a tmux server of OMAC's own (`tmux -L omac`), with no window:
# the cockpit shows them and talks to them through their stream bridge.
#
# A checkout is one session named after its agent (`shop-184`), with
# @omac_path, @omac_agent and the windows ia (the agent), dev (the front) when
# the project has a front command, and docker for a main checkout with a stack.

# The GH_TOKEN of a project's account never reaches the tmux server: only the
# sessions of that project get it (sess_env_args). Nor does OMAC_ORIGIN (journal.sh):
# the panes would pass the origin of whoever started the server to every text omac types.
#
# On Linux, the new-session that starts the server runs in a systemd scope of
# its own (omac-tmux-…): started from omac watch's restore or omac serve's
# Start, the server would else live in that service's cgroup, and restarting
# the service would kill every agent. Without a systemd user manager, the
# plain command.
tmx() {
  local scope=()
  case "${1:-}" in new-session|start-server) tmux_server_needs_scope \
    && scope=(systemd-run --user --scope --quiet --collect --unit "omac-tmux-$(date +%s)-$$") ;; esac
  if [ -n "${OMAC_GH_USER:-}" ]; then env -u GH_TOKEN -u OMAC_GH_USER -u OMAC_ORIGIN -u PROJECT_AGENT_ORCHESTRATOR ${scope[@]+"${scope[@]}"} tmux -L omac -f "$OMAC_HOME/tmux/omac.conf" "$@"
  else env -u OMAC_ORIGIN -u PROJECT_AGENT_ORCHESTRATOR ${scope[@]+"${scope[@]}"} tmux -L omac -f "$OMAC_HOME/tmux/omac.conf" "$@"; fi
}

tmux_server_running() { tmux -L omac list-sessions >/dev/null 2>&1; }

tmux_server_needs_scope() { ! tmux_server_running && systemd_user_ready; }

# A systemd user manager omac can start scopes in: Linux, systemd-run, and systemctl --user answering.
systemd_user_ready() {
  on_linux && command -v systemd-run >/dev/null 2>&1 && systemctl --user show --property=Version >/dev/null 2>&1
}

# ── The agents' slice (#1790) ───────────────────────────────────────────────
# Every agent omac starts (tmux_agent_start: a task, a companion, a review, a worker's task) runs in a scope of its
# own inside omac-agents.slice, its children with it (tests, builds, browsers, demo servers). Each scope has its own
# ceiling (OMAC_AGENT_MEMORY_MAX, #1870): an agent past it has one of its processes killed, its commands first (their
# oom_score_adj raised by its bridge, packages/agents/lib/stream.ts), and the others go on. The slice bounds them all
# together (OMAC_AGENTS_MEMORY_MAX), never with a MemoryHigh: past it the kernel slowed every agent at once and froze
# them all, the one at fault and the one asked to stop included (#1870). OMAC_AGENTS_CPU_WEIGHT has them yield the
# CPU, never the cockpit, n8n or the other services.
# Without a systemd user manager (macOS, a container), agents start as before and the Machines view says why.
AGENTS_SLICE=omac-agents.slice

agents_slice_unit() {
  printf '[Unit]\nDescription=OMAC agents: every agent session and its children, bounded together\n\n[Slice]\n'
  [ -z "${OMAC_AGENTS_MEMORY_MAX-50%}" ] || printf 'MemoryMax=%s\n' "${OMAC_AGENTS_MEMORY_MAX-50%}"
  [ -z "${OMAC_AGENTS_SWAP_MAX-1G}" ] || printf 'MemorySwapMax=%s\n' "${OMAC_AGENTS_SWAP_MAX-1G}"
  [ -z "${OMAC_AGENTS_CPU_WEIGHT-20}" ] || printf 'CPUWeight=%s\n' "${OMAC_AGENTS_CPU_WEIGHT-20}"
}

# The slice's unit, written and loaded when its settings changed.
agents_slice_ensure() {
  local dir file unit
  dir=$(linux_unit_dir); file="$dir/$AGENTS_SLICE"; unit=$(agents_slice_unit)
  [ "$(cat "$file" 2>/dev/null)" = "$unit" ] && return 0
  mkdir -p "$dir" && printf '%s\n' "$unit" > "$file" || return 1
  systemctl --user daemon-reload 2>/dev/null
}

# Why agents run unbounded here, or nothing when the slice can hold them.
agents_slice_off_reason() {
  if ! on_linux; then printf 'no systemd on this system'
  elif ! command -v systemd-run >/dev/null 2>&1; then printf 'systemd-run is not installed'
  elif ! systemctl --user show --property=Version >/dev/null 2>&1; then printf 'no systemd user manager'
  fi
}

# agents_slice_wrap NAME: the words that start agent NAME's command in its scope of the slice, or nothing (the command
# as before), its scope bounded by OMAC_AGENT_MEMORY_MAX (empty: no ceiling of its own). OOMPolicy=continue
# (systemd 253+): the kernel killing a test worker leaves the agent and its bridge alive.
agents_slice_wrap() {
  local version
  [ -z "$(agents_slice_off_reason)" ] && agents_slice_ensure || return 0
  version=$(systemctl --user show --property=Version --value 2>/dev/null); version="${version%%[!0-9]*}"
  printf 'systemd-run --user --scope --quiet --collect --slice=%s %s ' "$AGENTS_SLICE" "$(printf '%q' "--description=omac agent $1")"
  [ -z "${OMAC_AGENT_MEMORY_MAX-25%}" ] || printf -- '-p MemoryMax=%s ' "$(printf '%q' "${OMAC_AGENT_MEMORY_MAX-25%}")"
  [ "${version:-0}" -lt 253 ] || printf -- '-p OOMPolicy=continue '
  printf -- '-- '
}

# The slice now, for the Machines view (packages/agents/core/agentsSlice.ts): `systemctl show`'s Key=Value lines, or
# `off<TAB>why`.
agents_slice_show() {
  local why
  why=$(agents_slice_off_reason)
  [ -z "$why" ] || { printf 'off\t%s\n' "$why"; return 0; }
  systemctl --user show "$AGENTS_SLICE" -p ActiveState -p MemoryCurrent -p MemoryHigh -p MemoryMax -p CPUUsageNSec -p CPUWeight 2>/dev/null
}

# The agents' memory pressure here and each session's weight (packages/agents/core/agentsPressure.ts, #1870), as JSON, or
# null when no agent runs in the slice.
agents_pressure_read() { core_node agentsPressure.ts read "$(state_dir)"; }

# The omac service whose cgroup holds the running tmux server
# (omac-watch.service, omac-serve.service), or nothing.
tmux_server_service() {
  local pid
  on_linux || return 0
  pid=$(tmux -L omac display-message -p '#{pid}' 2>/dev/null) && [ -r "/proc/$pid/cgroup" ] || return 0
  grep -o 'omac-\(watch\|serve\)\.service' "/proc/$pid/cgroup" | head -1
}

tmux_has() { [ -n "${1:-}" ] && command -v tmux >/dev/null 2>&1 && tmx has-session -t "=$1" 2>/dev/null; }

# The status the agents' hooks write (omac agent-hook): `status epoch session turn seq source` (#1012, F25).
# session is the agent's own session id (the hook's session_id), turn counts the prompts of that session, seq grows
# with every write, source says who wrote it: hook, or screen for what omac guessed from the pane (the fallback).
# "-" is an empty session or turn. A reader that wants the first words only still reads `status epoch`.
sess_status_dir() { local d; d="$(project_state agents)"; [ -d "$d" ] || mkdir -p "$d"; printf '%s' "$d"; }

# sess_status_set NAME STATUS [SESSION [TURN [SOURCE]]]: SESSION and TURN empty keep the file's; TURN "next" counts
# one more prompt; SOURCE is screen unless the caller is a hook.
sess_status_set() {
  local name="$1" status="$2" session="${3:-}" turn="${4:-}" source="${5:-screen}" file previous_status previous_epoch previous_session previous_turn previous_seq
  file="$(sess_status_dir)/$name"
  [ ! -f "$file" ] || read -r previous_status previous_epoch previous_session previous_turn previous_seq _ < "$file"
  [ -n "$session" ] || session="${previous_session:--}"
  [ "$session" = "${previous_session:--}" ] || previous_turn=""
  case "$turn" in
    next) case "${previous_turn:-}" in ''|-|*[!0-9]*) turn=1 ;; *) turn=$(( previous_turn + 1 )) ;; esac ;;
    '') turn="${previous_turn:--}" ;;
  esac
  case "${previous_seq:-}" in ''|*[!0-9]*) previous_seq=0 ;; esac
  printf '%s %s %s %s %s %s\n' "$status" "$(date +%s)" "$session" "$turn" "$(( previous_seq + 1 ))" "$source" | state_write "$file"
  return 0
}

# The session the hooks of agent $1 last announced (SessionStart): the one whose events count.
sess_session_file() { printf '%s/%s.session' "$(sess_status_dir)" "$1"; }

# Whether a hook event of SESSION may write agent $1's status: always without a session or a pin; a different session
# than the pinned one is an old conversation's event (a /clear, a resume, a process that outlived it) and is refused.
sess_session_current() {
  local pinned
  [ -n "$2" ] || return 0
  pinned=$(cat "$(sess_session_file "$1")" 2>/dev/null)
  [ -z "$pinned" ] || [ "$pinned" = "$2" ]
}

# What an agent does now, for the live line of the chat (omac serve's
# /api/chat): {"kind": "tool"|"thinking", "tool", "detail", "since"}, the tool
# and a short form of its input, cut like the transcript's. No file: nothing.
sess_activity_file() { local d; d="$(project_state activity)"; [ -d "$d" ] || mkdir -p "$d"; printf '%s/%s' "$d" "$1"; }

sess_activity_set() {
  local file tmp
  file=$(sess_activity_file "$1"); tmp=$(tmp_beside "$file") || return 1
  jq -cn --arg kind "$2" --arg input "${3:-}" '
    def line($root): (if $root != "" then split($root + "/") | join("") else . end)
      | split("\n") | map(sub("^\\s+"; "") | sub("\\s+$"; "")) | map(select(length > 0)) | join(" ↵ ")
      | if length > 120 then .[:120] + "…" else . end;
    ($input | try fromjson catch {}) as $hook | ($hook.tool_input // {}) as $args
    | {kind: $kind, since: now}
    + if $kind == "tool" then
        {tool: ($hook.tool_name // "tool" | tostring),
         detail: (first(("command", "file_path", "path", "pattern", "url", "query", "description", "skill") as $key
           | $args[$key] | strings | select(length > 0) | line($hook.cwd // "")) // "")}
      else {} end' > "$tmp" 2>/dev/null && mv -f "$tmp" "$file" || rm -f "$tmp"
}

sess_activity_clear() { rm -f "$(sess_activity_file "$1")"; }

# The transcript an agent writes, as its hooks give it
# (transcript_path): the chat reads that one rather than the newest of its
# checkout's (transcript_find). Written on SessionStart (a start, a resume,
# /clear, a compaction), else on the first tool call of an agent without one.
sess_transcript_file() { local d; d="$(project_state transcripts)"; [ -d "$d" ] || mkdir -p "$d"; printf '%s/%s' "$d" "$1"; }

# A new conversation is about to start in agent $1's session (a start, a fresh orchestrator, a
# takeover): its pin is emptied rather than removed, so that the chat shows nothing, not the
# checkout's newest transcript (the conversation that just ended), until the agent's hooks pin
# its own. The pin's time is where the conversation shown begins (the shell commands and the
# reports before it belong to the previous one).
sess_transcript_fresh() { : > "$(sess_transcript_file "$1")"; }

sess_transcript_pin() {
  local file
  file=$(jq -r '.transcript_path | strings' <<< "$2" 2>/dev/null)
  case "$file" in /*.jsonl) printf '%s\n' "$file" | state_write "$(sess_transcript_file "$1")" ;; esac
  return 0
}

# Every agent, one per line:
# `status<TAB>pane<TAB>cwd<TAB>agent<TAB>title<TAB>name`, pane and name both the
# session. Its status is the one its bridge and hooks wrote (agents/NAME),
# working while sub-agents it waits on still run (sess_background_pass).
PRIM_NAMES="${PRIM_NAMES:-} session-memory"
PRIM_IDEMPOTENT="${PRIM_IDEMPOTENT:-} session-memory"

# omac prim session-memory (#1689): each omac tmux pane's checkout and process (`path|pid` lines), and the processes'
# table (`pid ppid rss_kb`), for the Core to weigh each session (packages/agents/core/sessionMemory.ts); slice, the
# agents' slice as agents_slice_show reads it (#1790, packages/agents/core/agentsSlice.ts).
prim_session_memory() {
  local panes="" procs
  command -v tmux >/dev/null 2>&1 && panes=$(tmx list-panes -a -F '#{@omac_path}|#{pane_pid}' 2>/dev/null)
  procs=$(ps -A -o pid=,ppid=,rss= 2>/dev/null)
  PRIM_RESULT=$(jq -nc --arg panes "$panes" --arg procs "$procs" --arg slice "$(agents_slice_show)" '{panes: $panes, procs: $procs, slice: $slice}')
}

# sess_agents' lines (above), in a pass costing the same few commands whatever the number of agents (#1730): one
# list-panes, the status files read by the shell, the background check made for all at once (sess_background_pass).
tmux_agents() {
  command -v tmux >/dev/null 2>&1 || return 0
  local dir panes name window index agent command path previous i=0
  local names=() paths=() kinds=() statuses=()
  dir=$(sess_status_dir)
  panes=$(tmx list-panes -a -F '#{session_name}|#{window_name}|#{pane_index}|#{@omac_agent}|#{pane_current_command}|#{@omac_path}' 2>/dev/null)
  while IFS='|' read -r name window index agent command path; do
    [ "$window" = ia ] && [ "$index" = 0 ] && [ -n "$agent" ] || continue
    case "$command" in zsh|bash|sh|fish|login|-zsh|-bash|-sh|-fish) continue ;; esac
    previous=""
    [ -f "$dir/$name" ] && read -r previous _ < "$dir/$name"
    names[i]="$name"; paths[i]="$path"; kinds[i]="$agent"; statuses[i]="${previous:-idle}"; i=$((i + 1))
  done <<< "$panes"
  [ "$i" -gt 0 ] || return 0
  sess_background_pass
  i=0
  while [ "$i" -lt "${#names[@]}" ]; do
    printf '%s\t%s\t%s\t%s\t\t%s\n' "${statuses[i]}" "${names[i]}" "${paths[i]}" "${kinds[i]}" "${names[i]}"
    i=$((i + 1))
  done
}

# A Claude that ended its turn (done) on background work still running waits for it: working, its activity `waiting`,
# until its notification wakes it or the work no longer counts (30 minutes): then done, never on a transcript it could
# not read. The terminal's Stop hook does the first half itself (cmd_agent_hook); the stream bridge does both itself, at
# its turn's end and on its tick (packages/agents/lib/stream.ts, #1842), the pass only catching up with it.
# For every agent of tmux_agents' pass at once (its names, paths and statuses arrays, statuses rewritten): the files that say whether background work still runs (the pinned transcript, its pin, the checkout's report) are
# stamped by one stat, and transcript_background_pending reads a transcript only when its stamps changed since it last
# found nothing pending there (agents.background, `name<TAB>stamps`). Only nothing pending is kept: time can only
# lower the count (its window of 30 minutes), so it holds until one of the files moves.
sess_background_pass() {
  local cache_file cache="" kept="" pins activities i n=${#names[@]} name status line file report stamps=() files=() at stamp
  local since reported fingerprint pending now=""
  pins=$(project_state transcripts); activities=$(project_state activity); cache_file=$(project_state agents.background)
  [ ! -f "$cache_file" ] || IFS= read -r -d '' cache < "$cache_file" || true
  local transcripts=() pinned=() reports=() checked=()
  i=0
  while [ "$i" -lt "$n" ]; do
    name="${names[i]}"; status="${statuses[i]}"; checked[i]=""
    if [ "$status" = working ]; then
      line=""; [ ! -f "$activities/$name" ] || IFS= read -r line < "$activities/$name" || true
      case "$line" in *'"kind":"waiting"'*) checked[i]=1 ;; esac
    elif [ "$status" = done ]; then checked[i]=1
    fi
    if [ -n "${checked[i]}" ] && [ -s "$pins/$name" ]; then
      file=""; read -r file < "$pins/$name" || true
      transcripts[i]="$file"; pinned[i]="$pins/$name"; report=""
      if [ -n "${paths[i]}" ]; then proof_dir_var "${paths[i]}"; report="$PROOF_DIR/report.json"; fi
      reports[i]="$report"
      for file in "${transcripts[i]}" "${pinned[i]}" "$report"; do
        [ -n "$file" ] && [ -f "$file" ] && files[${#files[@]}]="$file"
      done
    else transcripts[i]=""
    fi
    i=$((i + 1))
  done
  if [ "${#files[@]}" -gt 0 ]; then
    stamp=$(files_stamp "${files[@]}") || stamp=""
    i=0
    while IFS= read -r line; do stamps[i]="$line"; i=$((i + 1)); done <<< "$stamp"
    [ "$i" -eq "${#files[@]}" ] || stamps=()
  fi
  i=0
  while [ "$i" -lt "$n" ]; do
    name="${names[i]}"; status="${statuses[i]}"
    if [ -n "${checked[i]}" ]; then
      pending=0
      if [ -n "${transcripts[i]}" ]; then
        fingerprint=""; since=""; reported=0
        for file in "${transcripts[i]}" "${pinned[i]}" "${reports[i]}"; do
          stamp=none
          if [ -n "$file" ] && [ -f "$file" ]; then
            stamp="?"; at=0
            while [ "$at" -lt "${#stamps[@]}" ]; do [ "${files[at]}" != "$file" ] || { stamp="${stamps[at]}"; break; }; at=$((at + 1)); done
          fi
          fingerprint="$fingerprint|$stamp"
        done
        fingerprint="${transcripts[i]}$fingerprint"
        case $'\n'"$cache" in
          *$'\n'"$name"$'\t'"$fingerprint"$'\n'*) ;;
          *)
            since=$(file_mtime "${pinned[i]}")
            [ -z "${reports[i]}" ] || [ ! -f "${reports[i]}" ] || reported=$(file_mtime "${reports[i]}")
            [ -n "$now" ] || now=$(date +%s)
            pending=$(transcript_background_pending "${transcripts[i]}" "${since:-0}" "$now" "${reported:-0}") ;;
        esac
        [ "$pending" != 0 ] || case "$fingerprint" in *'|?'*) ;; *) kept="$kept$name	$fingerprint
" ;; esac
      fi
      if [ "$status" = done ] && [ "$pending" -gt 0 ] 2>/dev/null; then
        sess_status_set "$name" working; sess_activity_set "$name" waiting; statuses[i]=working
      elif [ "$status" = working ] && [ "$pending" = 0 ]; then
        sess_status_set "$name" done; sess_activity_clear "$name"; statuses[i]=done
      fi
    fi
    i=$((i + 1))
  done
  [ "$kept" = "$cache" ] || printf '%s' "$kept" | state_write "$cache_file" || true
}

# A session started with Claude's plan approved as it arrives (@omac_auto_plan).
sess_auto_plan_on() { [ -n "$(tmx show-options -qv -t "=$1:" @omac_auto_plan 2>/dev/null)" ]; }

# « gate »: a session in autopilote, whose plan is approved only when it lists no open points (the plan rule, OMAC_PLAN_RULE).
sess_auto_plan_gated() { [ "$(tmx show-options -qv -t "=$1:" @omac_auto_plan 2>/dev/null)" = gate ]; }

# The plan of session $1 (ExitPlanMode's payload $2) is in autopilot (#1357): its session was started so (@omac_auto_plan), or
# the product says its task runs in autopilot (OMAC_HOOKS_PLAN_AUTOPILOT: loop_plan_autopilot, packages/code/lib/loop.sh).
sess_plan_autopilot() {
  sess_auto_plan_on "$1" && return 0
  hooks_first OMAC_HOOKS_PLAN_AUTOPILOT "$1" "$2" >/dev/null
}

# The payload $2 of ExitPlanMode in session $1: approvable by the rule (always, in a session started in autopilot and not
# gated; a loop's autopilot is gated), never when its plan is unreadable (#1722, packages/agents/core/planDraft.ts).
# The rule is the product's: OMAC_PLAN_RULE, a Core module whose `gate` reads the
# payload (packages/code/core/plan.ts); without one, no plan is approved alone.
sess_plan_approvable() {
  printf '%s' "$2" | core_node planDraft.ts readable >/dev/null 2>&1 || return 1
  { sess_auto_plan_on "$1" && ! sess_auto_plan_gated "$1"; } && return 0
  [ -n "${OMAC_PLAN_RULE:-}" ] || return 1
  printf '%s' "$2" | core_node "$OMAC_PLAN_RULE" gate >/dev/null 2>&1
}

sess_agents() { tmux_agents; }

# What an agent's CLI shows when its sign-in expired or was never made.
SESS_SIGNIN_EXPIRED='Please run /login|OAuth token has expired|OAuth token revoked|Invalid API key · |access token could not be refreshed|Please (log|sign) in again'

# Whether one of the last $1 non-blank lines on stdin matches the pattern in S_PATTERN
# (case-blind when $2 = tolower).
screen_tail_matches() {
  awk -v last="$1" -v fold="${2:-}" 'NF { l[++n] = $0 }
    END { re = ENVIRON["S_PATTERN"]
          for (i = (n > last ? n - last + 1 : 1); i <= n; i++) if ((fold == "tolower" ? tolower(l[i]) : l[i]) ~ re) found = 1
          exit !found }'
}

# The agent's screen asks to sign in again, in its last lines (not a word of
# its conversation further up).
sess_signin_expired() {
  sess_read "$1" visible 2>/dev/null | S_PATTERN="$SESS_SIGNIN_EXPIRED" screen_tail_matches 8
}

# sess_agents' lines, an agent not working whose screen asks to sign in again
# made blocked, its title `signin` (state.sh's signin column, watch's
# notification). Not split on tabs by read: the agents have no title.
#
# The screens of all the agents not working are read by one tmux and matched by one awk (#1730): a marker line before
# each screen says whose it is. A session gone in between stops tmux's chain: each screen is then read on its own.
sess_signin_mark() {
  local line status rest pane name target lines=() targets=() args=() expired="" marker=$'\036omac-screen ' i=0 screens rc
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    lines[i]="$line"; i=$((i + 1))
    status=${line%%$'\t'*}; rest=${line#*$'\t'}; pane=${rest%%$'\t'*}; name=${line##*$'\t'}
    [ "$status" != working ] || continue
    target="${name:-$pane}"; targets[${#targets[@]}]="$target"
    args+=(display-message -p -t "=$target:ia.0" "$marker${target//#/##}" ';' capture-pane -p -t "=$target:ia.0" ';')
  done
  [ "$i" -gt 0 ] || return 0
  if [ "${#targets[@]}" -gt 0 ] && command -v tmux >/dev/null 2>&1; then
    screens=$(tmx "${args[@]}" 2>/dev/null); rc=$?
    if [ "$rc" -eq 0 ]; then
      expired=$'\n'$(printf '%s\n' "$screens" | S_PATTERN="$SESS_SIGNIN_EXPIRED" S_MARKER="$marker" awk -v last=8 '
        function judge(   i, re) { if (who == "") return; re = ENVIRON["S_PATTERN"]
          for (i = (n > last ? n - last + 1 : 1); i <= n; i++) if (l[i] ~ re) { print who; break } }
        index($0, ENVIRON["S_MARKER"]) == 1 { judge(); who = substr($0, length(ENVIRON["S_MARKER"]) + 1); n = 0; next }
        NF { l[++n] = $0 }
        END { judge() }')$'\n'
    else
      for name in "${targets[@]}"; do ! sess_signin_expired "$name" || expired="$expired"$'\n'"$name"; done
      expired="$expired"$'\n'
    fi
  fi
  i=0
  while [ "$i" -lt "${#lines[@]}" ]; do
    line="${lines[i]}"; i=$((i + 1))
    status=${line%%$'\t'*}; rest=${line#*$'\t'}; pane=${rest%%$'\t'*}; name=${line##*$'\t'}
    case "$expired" in
      *$'\n'"${name:-$pane}"$'\n'*) [ "$status" = working ] || { awk -F'\t' -v OFS='\t' '{ $1 = "blocked"; $5 = "signin"; print }' <<< "$line"; continue; } ;;
    esac
    printf '%s\n' "$line"
  done
}

# The tmux session open on a checkout.
tmux_find() {
  command -v tmux >/dev/null 2>&1 || return 1
  tmx list-sessions -F '#{session_name}|#{@omac_path}' 2>/dev/null \
    | awk -v p="$1" 'substr($0, index($0, "|") + 1) == p { print substr($0, 1, index($0, "|") - 1); found = 1; exit } END { exit !found }'
}

# Every session on the checkout $1 closed (its agent's, a review's of tmux_agent_session), their
# names printed: a review left running would go on spending tokens in a removed folder.
tmux_close_all() {
  local s
  tmx list-sessions -F '#{session_name}|#{@omac_path}' 2>/dev/null \
    | awk -v p="$1" 'substr($0, index($0, "|") + 1) == p { print substr($0, 1, index($0, "|") - 1) }' \
    | while IFS= read -r s; do sess_close "$s"; printf '%s\n' "$s"; done
}

# What an agent's pane shows (its bridge's log): `visible` or `recent` ($3 lines). Read for
# what Claude says there and the chat does not: a usage limit, a sign-in refused, a resume refused.
sess_read() {
  local target="$1" source="${2:-visible}" lines="${3:-40}"
  tmux_has "$target" || return 1
  if [ "$source" = recent ]; then
    tmx capture-pane -p -J -t "=$target:ia.0" -S "-$lines" | awk 'NF { last = NR } { l[NR] = $0 } END { for (i = 1; i <= last; i++) print l[i] }' | tail -n "$lines"
  else
    tmx capture-pane -p -t "=$target:ia.0"
  fi
}

# A choice of the plan's question with the plan edited (#1057): Claude goes on with that plan.
sess_plan() {
  local target="$1" key="$2" plan="$3"
  tmux_has "$target" || return 1
  stream_send "$target" plan "$key" "$plan"
}

# Key presses by name (enter, esc, 1…): each one a word, to the bridge (a choice of what Claude
# asks, or esc to interrupt it).
sess_keys() {
  local target="$1" key
  shift
  tmux_has "$target" || return 1
  for key in "$@"; do stream_send "$target" key "$key" || return 1; done
}

# A prompt to the agent's bridge, journaled (journal_sent_add).
sess_prompt() {
  local target="$1" text="$2"
  stream_send "$target" prompt "$text" || return 1
  journal_sent_add "$target" "$text"
}

# Show the agent: its session opens in the terminal (OMAC_TERMINAL), or the
# terminal already showing it comes forward. Seen, a done agent is idle.
sess_focus() {
  local target="$1" status
  tmux_has "$target" || return 1
  status=$(cut -d' ' -f1 "$(sess_status_dir)/$target" 2>/dev/null)
  [ "$status" = "done" ] && sess_status_set "$target" idle
  tmx select-window -t "=$target:ia" 2>/dev/null
  tmux_attach "$target"
}

# The session in a new terminal window.
# No `=` before its name there: zsh would expand =name as a command's path.
tmux_attach() {
  term_exec "tmux -L omac attach-session -t $(printf '%q' "$1")"
}

# Close a checkout's session; the product forgets it too (OMAC_HOOKS_AGENT_CLOSE, with its path).
sess_close() {
  hooks_run OMAC_HOOKS_AGENT_CLOSE "$(tmx display-message -p -t "=$1:" '#{@omac_path}' 2>/dev/null)"
  tmx kill-session -t "=$1"
  rm -f "$(sess_status_dir)/$1" "$(sess_status_dir)/$1.prompt"
}

# The agents/NAME.prompt of the sessions the tmux server no longer has: a new agent clears its own
# (tmux_agent_start), so they pile up for every session closed another way. The files are listed
# before the sessions, so one that starts meanwhile keeps its file; nothing goes when tmux cannot say.
sess_prompts_purge() {
  local dir file name names="" live
  dir=$(sess_status_dir)
  for file in "$dir"/*.prompt; do
    [ -f "$file" ] || continue
    name="${file##*/}"
    names="$names${name%.prompt}"$'\n'
  done
  [ -n "$names" ] || return 0
  live=$(tmx list-sessions -F '#{session_name}' 2>/dev/null) || return 0
  [ -n "$live" ] || return 0
  live=$'\n'"$live"$'\n'
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    case "$live" in *$'\n'"$name"$'\n'*) continue ;; esac
    rm -f "$dir/$name.prompt"
  done <<< "$names"
  return 0
}

# The agent working in a checkout, as `target<TAB>status`; among AGENTS ($2, sess_agents' lines) when given. One in a folder
# under it counts too, except a free session of a folder project (<root>/.omac/sessions/NAME): that one is never the root's.
sess_agent_at() {
  if [ $# -gt 1 ]; then printf '%s\n' "$2"; else sess_agents; fi | awk -F'\t' -v p="$1" 'index($3 "/", p "/") == 1 && index($3 "/", p "/.omac/") != 1 {
    print ($6 != "" ? $6 : $2) "\t" $1; exit }'
}

# Agent $1, of status $2, waits on you: blocked (its bridge says so as soon as Claude asks).
sess_waits_on_you() { [ "$2" = blocked ]; }

# What became of a text sent to an agent of status $1, for the chat:
# `queued` while it works (its own queue takes it at its next step), else
# `sent`; the chat waits for it in the transcript either way.
sess_delivery() { if [ "$1" = working ]; then echo queued; else echo sent; fi; }

# Text to agent $1 as a prompt ($2, the mode, is always prompt).
sess_agent_deliver() { sess_prompt "$1" "$3"; }

# Hand the checkout's agent some work ($2, one argument, no shell). An agent
# waiting on a question gets nothing and it fails. With no
# agent running, the checkout is reopened (which resumes its agent) and the
# text follows once it is ready — detached, since that can take a while.
# $3 = prompt (the only mode); $4 = stay leaves the focus where it is and prints what
# became of the text (sess_delivery). The product's hooks: OMAC_HOOKS_SEND_BEFORE (PATH TEXT MODE STAY) may take the
# text over first, by failing (a stack asleep woken, then the text sent again); OMAC_HOOKS_AGENT_ABSENT (PATH) wakes
# what a checkout without its agent needs, OMAC_HOOKS_AGENT_OPEN (PATH) opens it again, which resumes its agent;
# OMAC_HOOKS_AGENT_GOTO (TARGET PATH STATUS) brings you to the agent, its session by default.
sess_agent_send() {
  local path="$1" text="$2" mode="${3:-prompt}" stay="${4:-}" found target status i kept
  hooks_all OMAC_HOOKS_SEND_BEFORE "$path" "$text" "$mode" "$stay" || return 0
  found=$(sess_agent_at "$path")
  if [ -z "$found" ]; then
    ( hooks_run OMAC_HOOKS_AGENT_ABSENT "$path" ) >/dev/null 2>&1 || true
    kept=$(agent_project_load "$path"; project_kv_get project-agent "")
    if [ -n "$kept" ] && ! (agent_project_load "$path"; project_agent_known "$kept"); then
      notify "OMAC" "No known agent in $(short_path "$path") ($kept): start it again"
      [ -z "$stay" ] || echo "No known agent in $(short_path "$path") ($kept): start it again"
      return 1
    fi
    hooks_run OMAC_HOOKS_AGENT_OPEN "$path"
    (
      for ((i = 0; i < 60; i++)); do
        sleep 2; found=$(sess_agent_at "$path")
        case "${found#*$'\t'}" in idle|done) break ;; esac
      done
      [ -n "$found" ] && ! sess_waits_on_you "${found%%$'\t'*}" "${found#*$'\t'}" \
        && sess_agent_deliver "${found%%$'\t'*}" "$mode" "$text" \
        || notify "OMAC" "No agent came up in $(short_path "$path"): nothing sent"
    ) >/dev/null 2>&1 &
    [ -z "$stay" ] || echo starting
    return 0
  fi
  target="${found%%$'\t'*}"; status="${found#*$'\t'}"
  if sess_waits_on_you "$target" "$status"; then
    notify "OMAC" "$target is waiting on you: answer it first"
    return 1
  elif ! sess_agent_deliver "$target" "$mode" "$text"; then
    notify "OMAC" "Could not send it to $target"
    [ -n "$stay" ] || sess_agent_goto "$target" "$path" "$status"
    return 1
  elif [ -n "$stay" ]; then
    sess_delivery "$status"; return 0
  fi
  sess_agent_goto "$target" "$path" "$status"
}

# sess_agent_goto TARGET PATH STATUS: you brought to the agent TARGET of PATH, as the product does it (OMAC_HOOKS_AGENT_GOTO:
# project_agent_goto, packages/code/lib/project.sh), else on its session.
sess_agent_goto() {
  if [ -n "${OMAC_HOOKS_AGENT_GOTO:-}" ]; then hooks_run OMAC_HOOKS_AGENT_GOTO "$@"; else sess_focus "$1"; fi
}

# tmux_new_session ARGS…: `new-session ARGS…`, read by the tmux server from a
# file only you can read: the agent's tokens (-e VAR=VALUE) never show in ps.
tmux_new_session() {
  local arg line=new-session status
  for arg in "$@"; do line="$line $(tmux_quoted "$arg")"; done
  tmux_source_private "$line"; status=$?
  tmx set-environment -g -u PROJECT_AGENT_ORCHESTRATOR 2>/dev/null
  return "$status"
}

# TEXT as one double-quoted word of a tmux command file.
tmux_quoted() { printf '"%s"' "$(printf '%s' "$1" | tr '\n' ' ' | sed 's/[\\"$]/\\&/g')"; }

# The tmux commands TEXT, read by the server from a file only you can read, removed after.
tmux_source_private() {
  local file status
  file=$(umask 077; mktemp "${TMPDIR:-/tmp}/omac-session.XXXXXX") || return 1
  printf '%s\n' "$1" > "$file"
  tmx start-server \; source-file "$file"; status=$?
  rm -f "$file"
  return "$status"
}

# Session $1, its ia pane back to a shell, given the environment a new session gets (sess_env_args): a session keeps
# the one of its creation, days old for a companion (#1989). The shell is started again to read it, in the checkout. A
# token or key no longer set is taken out. Nothing while something runs in the pane.
tmux_session_env_renew() {
  local s="$1" var pair lines="" i
  orchestrator_tmux_free "$s" || return 0
  sess_env_args
  for var in GH_TOKEN OMAC_GH_USER $PROVIDER_SECRETS; do
    lines="${lines}set-environment -u -t $(tmux_quoted "=$s:") $var"$'\n'
  done
  for ((i = 1; i < ${#SESS_ENV_ARGS[@]}; i += 2)); do
    pair="${SESS_ENV_ARGS[i]}"
    lines="${lines}set-environment -t $(tmux_quoted "=$s:") ${pair%%=*} $(tmux_quoted "${pair#*=}")"$'\n'
  done
  tmux_source_private "${lines}respawn-pane -k -t $(tmux_quoted "=$s:ia.0") -c $(tmux_quoted "$PROJECT_PATH")"
}

# Environment for the agents' sessions: the GH_TOKEN of the project's account
# (PROJECT_GH_USER, packages/code/lib/github.sh), the API keys and Claude's subscription
# token saved in the keychain (omac provider key) and agents.env (omac provider env), as -e options.
sess_env_args() {
  local var value line
  SESS_ENV_ARGS=()
  [ -n "${OMAC_GH_USER:-}" ] && [ -n "${GH_TOKEN:-}" ] \
    && SESS_ENV_ARGS+=(-e "GH_TOKEN=$GH_TOKEN" -e "OMAC_GH_USER=$OMAC_GH_USER")
  for var in $PROVIDER_SECRETS; do
    value=$(secret_get "$var") && [ -n "$value" ] \
      && SESS_ENV_ARGS+=(-e "$var=$value")
  done
  if [ -f "$OMAC_HOME/agents.env" ]; then
    while IFS= read -r line; do
      line="${line#export }"
      [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] || continue
      value="${line#*=}"; value="${value%\"}"; value="${value#\"}"
      SESS_ENV_ARGS+=(-e "${line%%=*}=$value")
    done < "$OMAC_HOME/agents.env"
  fi
  value=$(agent_tmpdir_make) && SESS_ENV_ARGS+=(-e "TMPDIR=$value")
}

# ── An agent's TMPDIR ───────────────────────────────────────────────────────
# Every agent omac starts on a checkout (its task, the orchestrator, a review, QA, a routine) gets
# TMPDIR=~/.omac/tmp/<project_id>/<worktree folder> (.root for the main checkout): outside the
# checkout, so never committed, the same on a resume, removed with the worktree
# (project_worktree_drop), and by agent_tmp_sweep once its checkout is gone (.omac-checkout).

agent_tmp_root() { printf '%s/.omac/tmp' "$HOME"; }

# The TMPDIR of the checkout project_load'ed.
agent_tmpdir() {
  local root="${PROJECT_ROOT:-$PROJECT_PATH}" name
  name=$(basename "$PROJECT_PATH")
  [ "$(project_realpath "$PROJECT_PATH")" != "$(project_realpath "$root")" ] || name=.root
  printf '%s/%s/%s' "$(agent_tmp_root)" "$(project_id "$root" 2>/dev/null || basename "$root")" "$name"
}

# The TMPDIR of the checkout project_load'ed, made private, its checkout written in .omac-checkout. Prints it.
agent_tmpdir_make() {
  local dir
  [ -n "${PROJECT_PATH:-}" ] || return 1
  dir=$(agent_tmpdir)
  (umask 077; mkdir -p "$dir") || return 1
  agent_tmpdir_ours "$dir" || return 1
  printf '%s\n' "$PROJECT_PATH" > "$dir/.omac-checkout"
  printf '%s' "$dir"
}

# agent_tmpdir_ours DIR: DIR is an agent TMPDIR omac may remove: a real folder, yours, exactly two
# levels under ~/.omac/tmp, its parent no link.
agent_tmpdir_ours() {
  local dir="$1" top rest
  top=$(agent_tmp_root)
  case "$dir" in "$top"/?*/?*) ;; *) return 1 ;; esac
  rest="${dir#"$top"/}"
  case "$rest" in */*/*|..|../*|*/..|.|./*|*/.) return 1 ;; esac
  [ -d "$dir" ] && [ ! -L "$dir" ] && [ ! -L "${dir%/*}" ] && [ -O "$dir" ]
}

# agent_tmpdir_drop DIR: DIR removed when it is an agent TMPDIR (agent_tmpdir_ours); nothing else, ever.
agent_tmpdir_drop() {
  agent_tmpdir_ours "$1" || return 0
  rm -rf "$1"
}

# Every agent TMPDIR whose checkout no longer exists, removed (agent_tmpdir_drop), one path printed
# per folder removed. One without .omac-checkout, or whose checkout is still there, is left.
agent_tmp_sweep() {
  local top dir checkout
  top=$(agent_tmp_root)
  [ -d "$top" ] || return 0
  for dir in "$top"/*/* "$top"/*/.root; do
    agent_tmpdir_ours "$dir" && [ -f "$dir/.omac-checkout" ] || continue
    checkout=$(head -n 1 "$dir/.omac-checkout")
    case "$checkout" in /?*) ;; *) continue ;; esac
    [ -d "$checkout" ] && continue
    agent_tmpdir_drop "$dir" && printf '%s\n' "$dir"
  done
  for dir in "$top"/*; do
    [ -d "$dir" ] && [ ! -L "$dir" ] && [ -O "$dir" ] && rmdir "$dir" 2>/dev/null
  done
  return 0
}

# The processes, one per line: pid, parent pid and command line.
agent_ps() { ps -A -o pid= -o ppid= -o args= 2>/dev/null; }

# The headless browsers an agent started with a profile under its TMPDIR (~/.omac/tmp), or one omac started for it
# under its short one (agent_browser_tmpdir: the browser server, omac shot), and left behind (#1511): the
# command that started them is gone, so they were handed to init or to the user's service manager (systemd --user,
# launchd). One pid per line, the browser's own (its helpers, --type=, end with it).
agent_browser_orphans() {
  agent_ps | awk -v top="$(agent_tmp_root)/" -v short="$AGENT_BROWSER_TMP" '
    { pid[NR] = $1; parent[NR] = $2; name = $3; sub(/.*\//, "", name); program[$1] = name; line[NR] = $0 }
    END {
      for (i = 1; i <= NR; i++) {
        if (line[i] !~ /--headless/ || line[i] ~ /--type=/) continue
        if (!index(line[i], "--user-data-dir=" top) && !index(line[i], "--user-data-dir " top) && !index(line[i], "--user-data-dir=" short)) continue
        if (parent[i] == 1 || program[parent[i]] ~ /^(systemd|launchd|init)$/) print pid[i]
      }
    }'
}

# The browsers agent_browser_orphans finds, stopped (TERM: Chrome closes its helpers and its profile); a pid printed
# for each. Then the short folders of the browsers killed before they could remove theirs (#2071). Run by the maintenance
# (watch_maintenance).
agent_browser_sweep() {
  local pid
  for pid in $(agent_browser_orphans); do
    kill "$pid" 2>/dev/null && printf '%s\n' "$pid"
  done
  agent_browser_tmp_sweep
}

# The folders of agent_browser_tmpdir whose browser is gone, removed, one path printed for each: the server of the pid noted
# in it (browser-server) no longer runs, and no process names the folder. One without a pid is left. The processes are read
# after the folders: a browser that starts meanwhile is not taken for a gone one.
agent_browser_tmp_sweep() {
  local dir pid running found=()
  for dir in "$AGENT_BROWSER_TMP"*; do
    [ -d "$dir" ] && [ ! -L "$dir" ] && [ -O "$dir" ] && [ -s "$dir/pid" ] && found+=("$dir")
  done
  [ ${#found[@]} -gt 0 ] || return 0
  running=$(agent_ps)
  for dir in "${found[@]}"; do
    pid=$(head -n 1 "$dir/pid" 2>/dev/null)
    case "$pid" in ''|*[!0-9]*) continue ;; esac
    awk -v pid="$pid" -v dir="$dir/" '$1 == pid || index($0, dir) { found = 1 } END { exit !found }' <<< "$running" && continue
    rm -rf "$dir" && printf '%s\n' "$dir"
  done
  return 0
}

# agent_tmp_strays [DIR [DAYS]]: what you left directly in DIR (/tmp) more than DAYS (2) days ago, never
# removed, only told: `KB<TAB>path` per entry, the biggest first, 2000 entries at most.
agent_tmp_strays() {
  local dir="${1:-/tmp}" days="${2:-2}" path
  [ -d "$dir" ] || return 0
  find "$dir" -mindepth 1 -maxdepth 1 -user "$(id -u)" -mtime +"$days" 2>/dev/null | head -n 2000 \
    | while IFS= read -r path; do du -sk "$path" 2>/dev/null | head -n 1; done | sort -rn
}

# Open the checkout (project_load'ed) in tmux: its session, laid out on first
# use, the dev server revived when its pane is back to a shell, and so is its
# agent in a given session whose ia pane is back to a shell. Nothing on
# screen: the cockpit comes forward on the checkout, unless the start came from
# it or the background (OMAC_STAY); OMAC_TMUX_ATTACH=1 opens the session in the
# terminal too.
tmux_show() {
  local s="${1:-}" dev="$2"
  command -v tmux >/dev/null 2>&1 || { notify "OMAC" "tmux is not installed: brew install tmux"; return 1; }
  if [ -n "$s" ]; then
    tmux_dev_revive "$s" "$dev"
    ! orchestrator_tmux_free "$s" || tmux_agent_start "$s"
  else
    if s=$(tmux_find "$PROJECT_PATH") && ! stack_agent_running "$PROJECT_PATH"; then
      if tmux_in_checkout "$s" "$PROJECT_PATH"; then
        tmux_dev_revive "$s" "$dev"
      else
        sess_close "$s"
        s=$(tmux_session_new "$dev") || { notify "OMAC" "Could not open $PROJECT_TITLE in tmux"; return 1; }
      fi
    else
      s=$(tmux_session_new "$dev") || { notify "OMAC" "Could not open $PROJECT_TITLE in tmux"; return 1; }
    fi
    tmux_agent_start "$s"
  fi
  omac_stay && return 0
  if [ "${OMAC_TMUX_ATTACH:-0}" = 1 ]; then
    tmux_attach "$s"
  else
    ( "$OMAC_HOME/bin/omac" dashboard --select "$PROJECT_PATH" ) >/dev/null 2>&1 &
  fi
}

# A new session for the checkout (project_load'ed), its agent not started: the
# ia window, the front $1 in its dev window, and what the product adds (OMAC_HOOKS_SESSION_NEW, with its name: docker
# for a main checkout with a stack). Prints its name.
tmux_session_new() {
  local s dev="${1:-}"
  s=$(project_agent_name)
  sess_env_args
  tmux_new_session -d -s "$s" -n ia -c "$PROJECT_PATH" -x 200 -y 50 \
    -e "OMAC_AGENT_NAME=$s" ${SESS_ENV_ARGS[@]+"${SESS_ENV_ARGS[@]}"} || return 1
  tmx set-option -t "=$s:" @omac_path "$PROJECT_PATH"
  tmx set-option -t "=$s:" @omac_label "$PROJECT_TITLE"
  tmux_dev_revive "$s" "$dev"
  hooks_run OMAC_HOOKS_SESSION_NEW "$s"
  printf '%s' "$s"
}

# The front $1 that opening a checkout's session types: a worktree's, never the main checkout's,
# whose front starts only from the Launch of its project card (front_restart).
tmux_dev_auto() { [ -z "$PROJECT_WORKTREE" ] || printf '%s' "$1"; }

# A command typed into a pane's shell, out of copy mode first: there the keys would be swallowed. One longer than a
# terminal line (macOS keeps 1024 bytes of what is typed before the shell is ready: an agent's command on a Mac, #1903)
# is written to a file the shell reads, which removes it first.
tmux_run() {
  local line="$2" file
  if [ "${#line}" -gt 900 ] && file=$(mktemp "${TMPDIR:-/tmp}/omac-run.XXXXXX"); then
    printf 'command rm -f %q\n%s\n' "$file" "$line" > "$file"
    line=". $(printf '%q' "$file")"
  fi
  tmx copy-mode -q -t "=$1"; tmx send-keys -t "=$1" C-e C-u && tmx send-keys -t "=$1" -l "$line" && tmx send-keys -t "=$1" Enter
}

# The front in session $1's dev window, made when missing (a session opened
# before the project had a front), typed again when its pane is back to a shell.
tmux_dev_revive() {
  [ -n "$2" ] || return 0
  if ! tmx list-windows -t "=$1" -F '#{window_name}' 2>/dev/null | grep -qx dev; then
    tmx new-window -d -t "=$1:" -n dev -c "$PROJECT_PATH" || return 0
    [ "${OMAC_DEV_EMPTY:-}" = 1 ] || tmux_run "$1:dev.0" "$2"
    return 0
  fi
  [ "${OMAC_DEV_EMPTY:-}" = 1 ] && return 0
  [ "$(tmux_dev_state "$1")" = down ] && tmux_run "$1:dev.0" "$2"
  return 0
}

# Session $1's agent shell is in the checkout $2, not in a folder moved or removed
# since the session was opened (its shell would keep the old inode).
tmux_in_checkout() {
  local cwd
  cwd=$(tmx display-message -p -t "=$1:ia.0" '#{pane_current_path}' 2>/dev/null) || return 1
  case "$cwd/" in "$(project_realpath "$2")"/*) return 0 ;; *) return 1 ;; esac
}

tmux_is_shell() { case "$1" in zsh|bash|sh|fish|-zsh|-bash|-sh|-fish) return 0 ;; *) return 1 ;; esac; }

# Session $1's front: up (its dev pane runs something), down (back to a
# shell: stopped, crashed) or none (no dev window).
tmux_dev_state() {
  local cmd
  cmd=$(tmx display-message -p -t "=$1:dev.0" '#{pane_current_command}' 2>/dev/null) || { echo none; return 0; }
  if tmux_is_shell "$cmd"; then echo down; else echo up; fi
}

# Session $1's agent: up (its pane runs something) or gone (back to a shell, or no session).
tmux_agent_state() {
  local cmd
  cmd=$(tmx display-message -p -t "=$1:ia.0" '#{pane_current_command}' 2>/dev/null)
  if [ -z "$1" ] || [ -z "$cmd" ] || tmux_is_shell "$cmd"; then echo gone; else echo up; fi
}

# Every front of the tmux sessions, `path<TAB>up|down`, for tasks.tsv.
tmux_dev_states() {
  local cmd pane path window
  command -v tmux >/dev/null 2>&1 || return 0
  tmx list-panes -a -F '#{@omac_path}|#{window_name}|#{pane_index}|#{pane_current_command}' 2>/dev/null \
    | while IFS='|' read -r path window pane cmd; do
        [ -n "$path" ] && [ "$window" = dev ] && [ "$pane" = 0 ] || continue
        if tmux_is_shell "$cmd"; then printf '%s\tdown\n' "$path"; else printf '%s\tup\n' "$path"; fi
      done
}

# The agent in session $1's ia window: Claude or Codex behind its bridge (stream_cmd),
# with the hooks that report its status and the environment project_agent_args
# gives it, once the product laid what they name (OMAC_HOOKS_AGENT_BEFORE, with the agent). Refused, with the reason, where the bridge cannot run (stream_unready_reason). A fork of the orchestrator's
# conversation (PROJECT_AGENT_FORK) has its tools, never its mark @omac_orchestrator: one orchestrator per checkout.
tmux_agent_start() {
  local s="$1" agent="${PROJECT_AGENT:-$(project_agent_get)}" mode="${PROJECT_AGENT_MODE:-plain}" cmd envs auto="" reason wrap
  [ -n "$agent" ] || return 0
  reason=$(stream_unready_reason "$agent")
  [ -z "$reason" ] || { notify "OMAC" "$PROJECT_TITLE: $reason"; return 1; }
  if [ "$agent" = codex ] && ! codex_signed_in "${PROJECT_CODEX_HOME:-}"; then
    notify "OMAC" "$PROJECT_TITLE: run codex login or connect a Codex account in Settings"
    return 1
  fi
  if [ "$agent" = claude ] && [ -n "${PROJECT_CLAUDE_CONFIG_DIR:-}" ]; then
    reason=$(claude_account_ready "$PROJECT_CLAUDE_CONFIG_DIR") || { claude_signed_out_tell "$PROJECT_CLAUDE_CONFIG_DIR" "$reason"; return 1; }
    claude_trust_folder "$PROJECT_CLAUDE_CONFIG_DIR" "$PROJECT_PATH"
  fi
  rm -f "$(sess_status_dir)/$s" "$(sess_status_dir)/$s.prompt" "$(sess_session_file "$s")" "$(sess_ask_file "$s")"
  if [ "$mode" = resume ]; then rm -f "$(sess_transcript_file "$s")"; else sess_transcript_fresh "$s"; fi
  sess_activity_clear "$s"
  tmx set-option -t "=$s:" @omac_agent "$agent"
  tmx set-option -t "=$s:" @omac_agent_typed "$(date +%s)"
  if [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ] && [ -z "${PROJECT_AGENT_FORK:-}" ]; then tmx set-option -t "=$s:" @omac_orchestrator 1
  else tmx set-option -u -t "=$s:" @omac_orchestrator 2>/dev/null; fi
  hooks_first OMAC_HOOKS_AUTO_PLAN "$agent" "$mode" >/dev/null && auto=1
  hooks_run OMAC_HOOKS_AGENT_BEFORE "$agent"
  cmd=$(stream_cmd "$s" "$mode" "${PROJECT_AGENT_PROMPT:-}" "$auto" "$agent")
  project_agent_args "$agent" "$mode"
  if [ "$agent" = claude ] && [ -n "${PROJECT_WORKER_LEASE:-}" ]; then
    PROJECT_AGENT_ENV+=("OMAC_WORKER_LEASE=$PROJECT_WORKER_LEASE")
    wrap="$(printf '%q' "$OMAC_HOME/bin/omac") worker with-token "
    cmd="$wrap${cmd// || / || $wrap}"
  fi
  wrap=$(agents_slice_wrap "$s")
  [ -z "$wrap" ] || cmd="$wrap${cmd// || / || $wrap}"
  if [ -n "$auto" ]; then tmx set-option -t "=$s:" @omac_auto_plan gate
  else tmx set-option -u -t "=$s:" @omac_auto_plan 2>/dev/null; fi
  if [ ${#PROJECT_AGENT_ENV[@]} -gt 0 ]; then
    envs="$(printf '%q ' "${PROJECT_AGENT_ENV[@]}")"
    [ "$mode" = resume ] && cmd="${cmd// || / || $envs}"
    cmd="$envs$cmd"
  fi
  tmux_session_env_renew "$s" || { notify "OMAC" "$PROJECT_TITLE: could not renew its session's environment"; return 1; }
  tmux_run "$s:ia.0" "$cmd"
}

# A second agent on a checkout already open (a review of a PR checked out): a
# session of its own, on the same path, with only the agent. Its omac path is $2 when given (a fork of the
# companion's conversation, ROOT/.omac/threads/ID: never the checkout's own agent), its folder the checkout's.
tmux_agent_session() {
  local s="$1" at="${2:-$PROJECT_PATH}"
  sess_env_args
  tmux_new_session -d -s "$s" -n ia -c "$PROJECT_PATH" -x 200 -y 50 \
    -e "OMAC_AGENT_NAME=$s" ${SESS_ENV_ARGS[@]+"${SESS_ENV_ARGS[@]}"} || return 1
  tmx set-option -t "=$s:" @omac_path "$at"
  tmx set-option -t "=$s:" @omac_label "$PROJECT_TITLE"
  tmux_agent_start "$s"
}

# agent_switch_text PATH AGENT [EXCERPT]: what AGENT is told when it takes over PATH's task from its agent
# (agent_switch): the conversation so far (packages/agents/core/handoff.ts, 20000 characters of it), where
# the task stands and the report asked for. Fails with the reason when there is nothing to hand over.
agent_switch_text() {
  local path="$1" agent="$2" from found excerpt="${3:-}"
  [ -d "$path" ] || { echo "No checkout at $path"; return 1; }
  agent_project_load "$path"
  project_agent_known "$agent" || { echo "Unknown agent: $agent"; return 1; }
  from=$(tmx show-options -qv -t "=$(tmux_find "$PROJECT_PATH" 2>/dev/null):" @omac_agent 2>/dev/null)
  from="${from:-$(project_agent_get)}"
  if [ -z "$excerpt" ]; then
    found=$(transcript_find "$PROJECT_PATH")
    [ -n "${found#*$'\t'}" ] && [ -f "${found#*$'\t'}" ] || { echo "$PROJECT_TITLE: no conversation to hand over"; return 1; }
    excerpt=$(transcript_parse "${found#*$'\t'}" "${found%%$'\t'*}" "$PROJECT_PATH" | core_node handoff.ts 20000)
    [ -n "$excerpt" ] || { echo "$PROJECT_TITLE: no conversation to hand over"; return 1; }
  fi
  prompt_render agent-switch "from=$from" "conversation=$excerpt"
  printf '\n'
  hooks_run OMAC_HOOKS_SWITCH_TEXT "$PROJECT_PATH"
}

# agent_switch PATH AGENT [TEXT [ACCOUNT]]: PATH's task moved to another agent, in the same session and
# worktree: its agent quit, AGENT kept as the checkout's and started with TEXT (agent_switch_text
# by default). ACCOUNT (`agent:folder`, packages/agents/lib/pool.sh) is the account it runs on from now on: the same agent on
# another account is a switch too, and Claude's conversation is carried to the other account's folder and
# resumed there. Refused while the agent works without explicit interrupt, for the same agent on the same account, or for an orchestrator.
agent_switch() {
  local path="$1" agent="$2" text="${3:-}" account="${4:-}" s found file i running current resume="" excerpt="" reason choice dir
  [ -d "$path" ] || { echo "No checkout at $path"; return 1; }
  agent_project_load "$path"
  if [ -n "${PROJECT_WORKER_LEASE:-}" ]; then
    case "$agent" in
      claude) account=claude: ;;
      codex) account=$(codex_task_account "$PROJECT_ROOT") || { echo "$account"; return 1; } ;;
      *) return 1 ;;
    esac
  else
    project_agents | grep -qxF "$agent" || { echo "$agent is not installed and signed in here"; return 1; }
  fi
  s=$(tmux_find "$PROJECT_PATH") || { echo "No tmux session for $PROJECT_TITLE: open its task first"; return 1; }
  running=$(tmx show-options -qv -t "=$s:" @omac_agent 2>/dev/null)
  current=$(project_account_current "$running")
  { [ "$running" != "$agent" ] || { [ -n "$account" ] && [ "$account" != "$current" ]; }; } || { echo "$PROJECT_TITLE already runs $agent"; return 1; }
  [ -z "$(tmx show-options -qv -t "=$s:" @omac_orchestrator 2>/dev/null)" ] || { echo "$PROJECT_TITLE is an orchestrator: start it afresh instead"; return 1; }
  found=$(sess_agent_at "$PROJECT_PATH")
  [ "${found#*$'\t'}" != working ] || [ "${5:-}" = interrupt ] || { echo "$PROJECT_TITLE's agent is working: wait for its turn to end, or interrupt it"; return 1; }
  reason=$(stream_unready_reason "$agent")
  [ -z "$reason" ] || { echo "$reason"; return 1; }
  if [ -z "$account" ]; then
    if choice=$(pool_pick "$PROJECT_ROOT" "$agent"); then
      IFS='|' read -r agent dir _ <<< "$choice"
      account="$agent:$dir"
    elif [ "${choice%%|*}" = exhausted ]; then
      echo "No available $agent account in the pool"; return 1
    elif [ "$agent" = claude ]; then
      account="claude:$(project_declared_claude_dir "$PROJECT_ROOT")"
    else
      account="$agent:"
    fi
  fi
  dir="${account#*:}"
  case "$agent" in
    codex) codex_signed_in "$dir" || { echo "Sign in with codex login first"; return 1; } ;;
    claude) [ -z "$dir" ] || claude_account_ready "$dir" || return 1 ;;
  esac
  if [ "$running:$agent" = claude:claude ] && [ -n "$account" ]; then
    resume=$(claude_conversation_carry "$PROJECT_PATH" "${account#*:}") && excerpt="(this conversation is resumed: it is above)"
  fi
  [ -n "$text" ] || text=$(agent_switch_text "$PROJECT_PATH" "$agent" "$excerpt") || { printf '%s\n' "$text"; return 1; }
  file=$(umask 077; mktemp "${TMPDIR:-/tmp}/omac-switch.XXXXXX") || return 1
  printf '%s\n' "$text" > "$file"
  agent_stop "$s" >/dev/null 2>&1 || { rm -f "$file"; echo "Could not stop $s"; return 1; }
  for i in 1 2 3 4 5 6 7 8 9 10; do orchestrator_tmux_free "$s" && break; sleep 0.5; done
  orchestrator_tmux_free "$s" || { rm -f "$file"; echo "$s is still busy"; return 1; }
  rm -f "$(sess_ask_file "$s")" "$(stream_dir "$s")/ask" "$(stream_fallen_file "$s")"
  [ "$agent" = "$running" ] || rm -f "$(stream_dir "$s")/settings"
  project_agent_set "$agent"
  project_account_set "$account"; project_task_account_apply
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"; PROJECT_AGENT_FLOW=code
  PROJECT_AGENT_RESUME_SESSION="$resume"
  tmux_agent_start "$s" || { PROJECT_AGENT_RESUME_SESSION=""; return 1; }
  PROJECT_AGENT_RESUME_SESSION=""
  echo "$PROJECT_TITLE: $agent took over, with the conversation so far"
}

# claude_conversation_carry PATH DIR [SESSION]: PATH's Claude conversation SESSION (found in any account's folder), else
# its newest, copied with its folder (its subagents) into the projects folder of the Claude account DIR (empty: the
# default one), so that it resumes there; prints its session id. Fails without one. Each account keeps its own.
claude_conversation_carry() {
  local found file="" target dir slug copy
  if [ -n "${3:-}" ]; then
    slug=$(claude_project_slug "$(project_realpath "$1")")
    while IFS= read -r dir; do
      [ -f "$dir/projects/$slug/$3.jsonl" ] && { file="$dir/projects/$slug/$3.jsonl"; break; }
    done < <(claude_config_dirs)
  else
    found=$(transcript_find "$1")
    [ "${found%%$'\t'*}" = claude ] && file="${found#*$'\t'}"
  fi
  [ -n "$file" ] && [ -f "$file" ] || return 1
  target="$(claude_home "$2")/projects/$(basename "$(dirname "$file")")"
  [ "$(project_realpath "$(dirname "$file")")" = "$(project_realpath "$target")" ] && { basename "$file" .jsonl; return 0; }
  mkdir -p "$target" || return 1
  [ ! -d "${file%.jsonl}" ] || cp -Rp "${file%.jsonl}" "$target/" || return 1
  copy=$(mktemp "$target/.carry.XXXXXX") || return 1
  { cp -p "$file" "$copy" && mv -f "$copy" "$target/${file##*/}"; } || { rm -f "$copy"; return 1; }
  basename "$file" .jsonl
}

# The folder PATH marked trusted in the .claude.json of the Claude account DIR, the rest of the file as it was, so that
# an agent started there does not stop on Claude's trust dialog (#993). Nothing without that file.
claude_trust_folder() {
  local file="$1/.claude.json" path tmp
  [ -f "$file" ] || return 0
  path=$(project_realpath "$2")
  jq -e --arg p "$path" '.projects[$p].hasTrustDialogAccepted == true' "$file" >/dev/null 2>&1 && return 0
  tmp=$(mktemp "$file.XXXXXX") || return 0
  if jq --arg p "$path" '.projects[$p].hasTrustDialogAccepted = true' "$file" > "$tmp" 2>/dev/null; then mv "$tmp" "$file"
  else rm -f "$tmp"; fi
  return 0
}

# Claude Code's settings given with --settings. In the terminal, its hooks come with omac's
# plugin (plugins/claude/omac, --plugin-dir): this file only allows omac report and omac check.
# In stream-json (`stream`) the bridge writes the status, and the hooks here only pin the
# transcript and run the Supervisor, on the tools that write or run only (SUPERVISE_TOOL_MATCHER, #1302); with the
# Supervisor on, its Read denies of secrets come as Claude Code's own (supervise_read_denies). Every agent of the project, whatever its Claude account, keeps its auto memory in
# the project's own folder (project_memory_ready): one file per project; on a worker, the task's copy of the VPS's
# (worker_task_memory_dir, #1191), with a settings file of its own. Claude Code's messaging between local sessions
# is refused (crossSessionInbound, #1140): what an agent tells another goes through omac (note_orchestrator, feedback),
# kept in omac.db and seen in the cockpit and by the Supervisor. Claude Code's agent view is off (disableAgentView: no
# /background, --bg nor daemon, #993): a conversation it moves to a background session leaves omac's terminal on a shell
# and its fork, without a message, is what the next resume finds. A task's agent gets only the claude.ai connectors of its
# metier (project_connector_settings, #1490), in its own file; the orchestrator keeps them all, unless the product names
# its own (OMAC_HOOKS_COMPANION_CONNECTORS, called with the project's root: a bot's metier), in a file of its own too.
# Every agent asks the user before a mail leaves or is thrown away, or the calendar changes (claude_google_ask_rules, #2130).
sess_claude_hooks() {
  local file root memory slug role="" connectors="{}" denied="{}" listed omac="\\\"$OMAC_HOME/bin/omac\\\""
  root="${PROJECT_ROOT:-$PROJECT_PATH}"
  if worker_joined; then
    memory=$(worker_task_memory_dir "$PROJECT_PATH"); mkdir -p "$memory"
    slug=$(claude_project_slug "$(project_realpath "$PROJECT_PATH")")
  else
    memory=$(project_memory_ready "$(project_of "$root")")
    slug=$(claude_project_slug "$(project_realpath "$root")")
  fi
  if project_task_agent; then role="-task"; connectors=$(project_connector_settings "$PROJECT_PATH")
  elif listed=$(hooks_first OMAC_HOOKS_COMPANION_CONNECTORS "$root"); then
    role="-bot"; connectors=$(claude_connector_settings "$listed" "$(claude_connectors_known "$(project_claude_dir "$root")")")
  fi
  if supervise_on; then denied=$(supervise_read_denies); fi
  if [ "${1:-}" != stream ]; then
    file="$(project_state "claude-hooks$role$slug.json")"
    jq --argjson connectors "$connectors" --argjson denied "$denied" --argjson asked "$(claude_google_ask_rules)" '. + $connectors | .permissions += $denied + $asked' <<JSON | state_write "$file"
{
  "autoMemoryDirectory": "$memory",
  "crossSessionInbound": "refuse",
  "disableAgentView": true,
  "permissions": { "allow": ["Bash(omac report:*)", "Bash(omac check:*)"] }
}
JSON
    printf '%s' "$file"
    return 0
  fi
  file="$(project_state "claude-hooks-stream$role$slug.json")"
  jq --argjson connectors "$connectors" --argjson denied "$denied" --argjson asked "$(claude_google_ask_rules)" '. + $connectors | .permissions += $denied + $asked' <<JSON | state_write "$file"
{
  "autoMemoryDirectory": "$memory",
  "crossSessionInbound": "refuse",
  "disableAgentView": true,
  "permissions": { "allow": ["Bash(omac report:*)", "Bash(omac check:*)"] },
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "$omac agent-hook session" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "$omac agent-hook checkpoint" }] }],
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "$omac supervise permission", "timeout": 40 }] }],
    "PreToolUse": [
      { "matcher": "$SUPERVISE_TOOL_MATCHER", "hooks": [{ "type": "command", "command": "$omac supervise permission" }] },
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "$omac agent-hook command-start" }] }
    ],
    "PostToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "$omac agent-hook command" }] }],
    "PostToolUseFailure": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "$omac agent-hook command-failed" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "$omac agent-hook stop stream" }] }]
  }
}
JSON
  printf '%s' "$file"
}

# How many agents or commands Claude Code launched in the background still run
# (transcript_background_pending), in agent $1's pinned transcript, else in its hook's
# payload $2 (transcript_path); nothing when it could not tell. A command launched before
# its last report is not waited on.
sess_background_pending() {
  local pinned file="" since=0 path report reported=0
  pinned=$(sess_transcript_file "$1")
  if [ -s "$pinned" ]; then
    read -r file < "$pinned"
    since=$(file_mtime "$pinned")
  elif [ -n "${2:-}" ]; then
    file=$(jq -r '.transcript_path // empty' <<< "$2" 2>/dev/null)
  fi
  [ -n "$file" ] || { echo 0; return 0; }
  path=$(tmx show-options -qv -t "=$1:" @omac_path 2>/dev/null)
  report="$(proof_dir "$path")/report.json"
  [ -z "$path" ] || [ ! -f "$report" ] || reported=$(file_mtime "$report")
  transcript_background_pending "$file" "${since:-0}" "$(date +%s)" "${reported:-0}"
}

# Claude Code ended its turn but work it launched in the background still runs: it is not
# done, its answer comes with their notification.
sess_waits_on_background() { [ "$(sess_background_pending "$1" "${2:-}")" -gt 0 ] 2>/dev/null; }

# What Claude asks through AskUserQuestion, from its hook's payload: the ask verb's lines (the
# question, one choice per option, its digit as key), for one question with single choice.
sess_ask_file() { printf '%s/%s.ask' "$(sess_status_dir)" "$1"; }
sess_ask_lines() {
  jq -r 'select(.tool_name == "AskUserQuestion") | .tool_input.questions // [] | select(length == 1) | .[0]
    | select((.multiSelect // false) | not) | select((.options // []) | length > 0)
    | ("question\t" + (.question // "" | gsub("[\t\n]"; " "))),
      (.options | to_entries[] | "choice\t\(.key + 1)\t\(.value.label | gsub("[\t\n]"; " "))\t\(.key + 1)")' 2>/dev/null
}

# What the agent waits on (#1357), written by its hook as the first line of its ask file (`wait\tKIND`) from Claude Code's
# own tool or event, never from the agent's words: plan (ExitPlanMode), question (AskUserQuestion), permission (a
# permission prompt); the stream bridge writes the same line (packages/agents/lib/stream.ts). Empty when unknown.
sess_wait_kind() { sed -n 's/^wait\t//p' "$(sess_ask_file "$1")" 2>/dev/null | head -n 1; }

# The kind a Notification of Claude Code says the agent waits on: its notification_type, else its own message
# ("Claude needs your permission to use Bash"); empty for any other.
sess_notification_wait() {
  jq -r '(.notification_type // "") as $type | (.message // "") as $message
    | if $type == "permission_prompt" or ($type == "" and ($message | test("needs your permission"; "i"))) then "permission"
      elif $type == "elicitation_dialog" then "question" else empty end' 2>/dev/null
}

# An agent that stops (Claude's Stop) leaves its checkout to the product (#1048), OMAC_HOOKS_AGENT_STOP with ROOT ASKED MODE:
# omac's delivery (proof_deliver_request, packages/code/core/deliver.ts): the work committed, tested, pushed and its PR opened, or the
# question it waits on put on the card. The checkout is the payload's cwd, else the one of the agent's session.
sess_deliver_ask() {
  local name="$1" input="$2" mode="${3:-}" cwd top asked
  cwd=$(jq -r '.cwd // empty' <<< "$input" 2>/dev/null)
  [ -n "$cwd" ] || cwd=$(tmx show-options -qv -t "=$name:" @omac_path 2>/dev/null)
  top=$(project_checkout_of "${cwd:-$PWD}") || return 0
  asked=$(cat "$(sess_status_dir)/$name.prompt" 2>/dev/null)
  hooks_run OMAC_HOOKS_AGENT_STOP "$(project_realpath "$top")" "${asked:-0}" "$mode"
}

# A stream bridge's turn that ended (`finished`, packages/agents/lib/stream.ts, once it wrote done): the delivery the terminal's Stop asks
# (sess_deliver_ask), only while the agent is still done and waits on no background work, and only with work to deliver.
sess_stream_finished() {
  [ "$(cut -d' ' -f1 "$(sess_status_dir)/$1" 2>/dev/null)" = done ] || return 0
  ! sess_waits_on_background "$1" "" || return 0
  sess_deliver_ask "$1" "" changes
}

# `omac agent-hook EVENT`, run by an agent's hooks inside its session (Claude's Stop is `stop`,
# its payload on stdin). A Stop on background work still
# running (sess_waits_on_background) is no stop: the agent works on, waiting, and no report
# is asked of it; one that stops leaves what it did to omac (sess_deliver_ask).
# (OMAC_AGENT_NAME). A question or a plan to approve is blocked, a plan in a
# session set to approve it (@omac_auto_plan) is answered instead; Claude's
# "waiting for your input" reminder is not, the turn is just done. Before each of your
# messages (Claude's `prompt`, `checkpoint` in its stream), what the product does then (OMAC_HOOKS_AGENT_PROMPT, with
# the session: a snapshot of its checkout, packages/code/lib/checkpoint.sh); at a session's start, OMAC_HOOKS_AGENT_SESSION (session,
# payload: the orchestrator's context).
cmd_agent_hook() {
  local name="${OMAC_AGENT_NAME:-}" event="${1:-}" input="" status waiting="" asked="" wait="" background="" session="" turn=""
  [ -n "$name" ] || return 0
  case "$event" in tool|notification|session|prompt|stop|checkpoint|command-start|command|command-failed) [ -t 0 ] || input=$(cat) ;; esac
  [ -z "$input" ] || session=$(jq -r '.session_id | strings' <<< "$input" 2>/dev/null)
  if [ "$event" != session ] && ! sess_session_current "$name" "$session"; then
    journal_stale_event "$name" "$event" "$session"
    return 0
  fi
  case "$event" in
    command-start) command_journal_start "$name" "$input"; return 0 ;;
    command) ( trap '' HUP; command_journal_record "$name" "$input" ok ) </dev/null >/dev/null 2>&1 & return 0 ;;
    command-failed) ( trap '' HUP; command_journal_record "$name" "$input" failed ) </dev/null >/dev/null 2>&1 & return 0 ;;
  esac
  case "$event" in
    finished) sess_stream_finished "$name"; return 0 ;;
    stop)
      background=0
      if sess_waits_on_background "$name" "$input"; then
        [ "${2:-}" != stream ] || return 0
        background=1
      fi
      [ "${2:-}" != stream ] || return 0
      event=done ;;
    session)
      [ -z "$session" ] || printf '%s\n' "$session" | state_write "$(sess_session_file "$name")"
      sess_transcript_pin "$name" "$input"
      hooks_run OMAC_HOOKS_AGENT_SESSION "$name" "$input"
      return 0 ;;
    tool) [ -s "$(sess_transcript_file "$name")" ] || sess_transcript_pin "$name" "$input" ;;
  esac
  case "$event" in
    checkpoint) grep -q '<task-notification>' <<< "$input" || hooks_run OMAC_HOOKS_AGENT_PROMPT "$name"; return 0 ;;
    prompt) grep -q '<task-notification>' <<< "$input" || hooks_run OMAC_HOOKS_AGENT_PROMPT "$name" ;;
  esac
  case "$event" in
    prompt)
      status=working
      grep -q '<task-notification>' <<< "$input" || { date +%s | state_write "$(sess_status_dir)/$name.prompt"; turn=next; } ;;
    working) status=working ;;
    idle) status=idle ;;
    blocked) status=blocked ;;
    done)
      status="done"
      if sess_waits_on_you "$name" ""; then status=blocked
      elif [ "$background" = 1 ] || { [ -z "$background" ] && sess_waits_on_background "$name" "$input"; }; then status=working; waiting=1
      fi ;;
    tool)
      if grep -Eq '"tool_name" *: *"ExitPlanMode"' <<< "$input" && sess_plan_autopilot "$name" "$input" && sess_plan_approvable "$name" "$input"; then status=working
      elif grep -Eq '"tool_name" *: *"ExitPlanMode"' <<< "$input"; then status=blocked; wait=plan
      elif grep -Eq '"tool_name" *: *"AskUserQuestion"' <<< "$input"; then
        status=blocked; wait=question
        asked=$(sess_ask_lines <<< "$input")
      else status=working
      fi ;;
    notification)
      if grep -qi 'waiting for your input' <<< "$input"; then status="done"
      else
        status=blocked
        [ "$(cut -d' ' -f1 "$(sess_status_dir)/$name" 2>/dev/null)" = blocked ] && [ -n "$(sess_wait_kind "$name")" ] || wait=$(sess_notification_wait <<< "$input")
      fi ;;
    *) return 0 ;;
  esac
  sess_status_set "$name" "$status" "$session" "$turn" hook
  if [ -n "$wait" ]; then { printf 'wait\t%s\n' "$wait"; [ -z "$asked" ] || printf '%s\n' "$asked"; } | state_write "$(sess_ask_file "$name")"
  elif [ "$status" != blocked ]; then rm -f "$(sess_ask_file "$name")"; fi
  case "$event:$status" in done:done) sess_deliver_ask "$name" "$input" changes ;; done:blocked) sess_deliver_ask "$name" "$input" ;; esac
  case "$event:$status" in
    tool:working) sess_activity_set "$name" tool "$input" ;;
    working:working) sess_activity_set "$name" thinking ;;
    *) sess_activity_clear "$name" ;;
  esac
  [ -z "$waiting" ] || sess_activity_set "$name" waiting
}

# `omac sessions`: the agents' tmux sessions.
cmd_sessions() {
  case "${1:-}" in
    '') command -v tmux >/dev/null 2>&1 && tmx list-sessions -F '#{session_name}  #{@omac_path}' 2>/dev/null ;;
    attach) [ -n "${2:-}" ] && tmux_attach "$2" ;;
    *) echo "usage: omac sessions [attach SESSION]" >&2; return 1 ;;
  esac
}

# The agents read at the last agents pass; read live when none was recorded yet.
watch_recorded_agents() {
  if [ -f "$(state_file agents.snapshot)" ]; then cat "$(state_file agents.snapshot)"
  else sess_agents | sess_signin_mark; fi
}

# Session $1's ia window back to a bare shell.
orchestrator_tmux_free() {
  case "$(tmx display-message -p -t "=$1:ia.0" '#{pane_current_command}' 2>/dev/null)" in
    zsh|bash|sh|fish|-zsh|-bash) return 0 ;;
    *) return 1 ;;
  esac
}

# Whether the checkout at $1 has a session with its agent in it (a held one has only its front).
stack_agent_running() {
  local session
  session=$(tmux_find "$1" 2>/dev/null) || return 1
  [ -n "$(tmx show-options -qv -t "=$session:" @omac_agent 2>/dev/null)" ]
}

# The kernel's files agent_scope_dir reads (a fixture points them at its own).
AGENT_PROC=/proc
AGENT_CGROUPS=/sys/fs/cgroup

# agent_scope_dir PID: the folder of the scope PID was started in, in omac-agents.slice (#1870), or nothing (fails) when it
# runs elsewhere, or when what started it is in that scope too: an omac an agent tries (tests/serve/trial.sh) runs its own
# agents in that agent's scope, which stopping one of them must not kill (#2108). As scopeOf (packages/agents/core/agentScope.ts).
agent_scope_dir() {
  local line stat parent
  line=$(grep -m 1 '^0::/' "$AGENT_PROC/$1/cgroup" 2>/dev/null) || return 1
  case "$line" in 0::/*/omac-agents.slice/*.scope) ;; *) return 1 ;; esac
  case "${line#*/omac-agents.slice/}" in */*) return 1 ;; esac
  if stat=$(cat "$AGENT_PROC/$1/stat" 2>/dev/null); then
    read -r _ parent _ <<< "${stat##*) }"
    ! grep -qxF -- "$line" "$AGENT_PROC/$parent/cgroup" 2>/dev/null || return 1
  fi
  printf '%s%s' "$AGENT_CGROUPS" "${line#0::}"
}

# agent_stop TARGET (its session, or the session's omac path): the process group in the foreground of the agent's pane
# gets TERM, then, after 3 s at most, its scope in the slice is killed whole by the kernel (cgroup.kill, #1870): the
# commands Claude runs in sessions of their own die with it. Without a scope, KILL to the group. Its shell stays. Prints
# `gone` or `no agent` when there was none to stop; fails, saying why, when what runs in its pane cannot be read.
agent_stop() {
  local target="$1" pane shell pgid i scope
  pane=$(sess_agents | awk -F'\t' -v k="$target" '($6 == k || $2 == k || $3 == k) { print $2; exit }')
  case "$target" in /*) target="$pane" ;; esac
  [ -n "$pane" ] && tmux_has "$target" || { echo gone; return 0; }
  shell=$(tmx display-message -p -t "=$target:ia.0" '#{pane_pid}' 2>/dev/null)
  pgid=$(ps -o tpgid= -p "$shell" 2>/dev/null | tr -d ' ')
  case "$pgid" in ''|*[!0-9]*) echo "Could not read what runs in $target's pane"; return 1 ;; esac
  [ "$pgid" -gt 1 ] && [ "$pgid" != "$shell" ] && [ "$pgid" != "$$" ] || { echo "no agent"; return 0; }
  scope=$(agent_scope_dir "$pgid") || scope=""
  kill -TERM -- "-$pgid" 2>/dev/null
  for i in 1 2 3 4 5 6; do kill -0 -- "-$pgid" 2>/dev/null || break; sleep 0.5; done
  if [ -z "$scope" ] || ! printf '1\n' 2>/dev/null > "$scope/cgroup.kill"; then
    kill -0 -- "-$pgid" 2>/dev/null && kill -KILL -- "-$pgid" 2>/dev/null
  fi
  rm -f "$(sess_status_dir)/$target" "$(sess_session_file "$target")" "$(sess_transcript_file "$target")"
  return 0
}
