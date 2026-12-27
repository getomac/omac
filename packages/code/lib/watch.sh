# shellcheck shell=bash
# omac — `omac watch`: OMAC comes to you. Sourced by bin/omac.
#
# A small daemon started by `omac startup`, next to `omac serve`. OMAC Core runs the passes
# (packages/base/core/scheduler.ts: agents read and said, the cockpit's state rebuilt, the loop, the
# updates, Claude's usage); omac watch keeps what must outlive the Core:
# its pidfile, the restart on newer code, the tasks brought back after a reboot
# (packages/code/lib/restore.sh), and a notification when the Core's beat (scheduler.beat) has stopped.
# `omac watch --once` reads the agents and the PRs once.

watch_pidfile() { project_state watch.pid; }
watch_running() { pid_is "$(watch_pidfile)" '*omac*watch*'; }
# omac serve (and its preview) starts omac watch beside it when it does not run (OMAC_HOOKS_SERVE_START, packages/cockpit/lib/serve.sh).
watch_ensure() { watch_running || ( nohup "$OMAC_HOME/bin/omac" watch >/dev/null 2>&1 & ); }
OMAC_HOOKS_SERVE_START="${OMAC_HOOKS_SERVE_START:-} watch_ensure"

# The checkout title for a cwd: `shop › 184-checkout`.
watch_title() {
  local top; top=$(project_checkout_of "$1") || { short_path "$1"; return; }
  project_load "$(project_realpath "$top")"; printf '%s' "$PROJECT_TITLE"
}

# What Web Push says of the agent that stopped in the worktree $1, its turn
# begun at $2 ($3 the title otherwise): the title on the first line, the body
# after. Only from its report (omac report) written during this turn, by
# board_proof_summary's rule too: the issue, its question and options or its
# summary and the link omac gave to test it (#1808), then the diff, the PR and its CI (tasks.tsv). Fails without one.
watch_agent_detail() {
  local path="$1" turn="${2:-}" fallback="$3" report row issue title added removed pr ci text options link tail="" budget room
  report=$(board_proof_summary "$path" 2>/dev/null \
    | jq -c --arg turn "$turn" '.report | objects | select($turn == "" or (.at // 0) + 10 >= ($turn | tonumber))' 2>/dev/null)
  [ -n "$report" ] || return 1
  text=$(jq -r 'if (.question // "") != "" then .question else .summary // "" end' <<< "$report")
  [ -n "$text" ] || return 1
  options=$(jq -r 'if (.question // "") != "" then [.options // [] | .[0:6][] | gsub("\\s+"; " ") | "• " + (if length > 160 then .[0:159] + "…" else . end)] | join("\n") else "" end' <<< "$report")
  link=$(jq -r 'if (.question // "") == "" then .test.url // "" else "" end' <<< "$report")
  row=$(awk -F'\t' -v p="$path" -v r="$(project_realpath "$path")" 'NR > 1 && ($4 == p || $4 == r) { print; exit }' <(state_rows tasks) 2>/dev/null)
  IFS=$'\t' read -r _ _ _ _ _ issue title _ _ _ _ _ added removed _ pr _ ci _ <<< "$row"
  if [ -n "$issue" ] && [ "$issue" != - ] && [ -n "$title" ] && [ "$title" != - ]; then title="#$issue · $title"; else title="$fallback"; fi
  [ "${added:-0}${removed:-0}" != 00 ] && [ -n "$added" ] && tail="+$added −$removed"
  if [ -n "$pr" ] && [ "$pr" != - ]; then
    tail="${tail:+$tail · }PR #$pr"
    case "$ci" in pass) tail="$tail · CI green" ;; fail) tail="$tail · CI red" ;; pending) tail="$tail · CI running" ;; esac
  fi
  # The options, whole on a line each, never leave the question less room than 80 characters of them did.
  room=${#options}; [ "$room" -gt 80 ] && room=80
  budget=$((240 - room - ${#tail} - ${#link} - 3))
  [ "$budget" -lt 80 ] && budget=80
  phone_fit "$title" 60; echo
  text=$(phone_fit "$text" "$budget")
  printf '%s' "$text"
  case "$text" in *"$link"*) ;; *) printf '\n%s' "$link" ;; esac
  [ -n "$options" ] && printf '\n%s' "$options"
  [ -n "$tail" ] && printf '\n%s' "$tail"
  echo
}

# The options of the question an agent's report asks since TURN, one a line: the iOS app's notification has a button each.
watch_agent_options() {
  board_proof_summary "$1" 2>/dev/null \
    | jq -r --arg turn "${2:-}" '.report | objects | select($turn == "" or (.at // 0) + 10 >= ($turn | tonumber))
        | select((.question // "") != "") | .options // [] | .[] | gsub("\\s+"; " ")' 2>/dev/null
}

# The phone hears of an agent that stopped ($1 blocked or done, $2 the short
# message): a detail for Web Push when it has one, built in the background.
watch_phone_notify() {
  local event="$1" message="$2" cwd="$3" key="$4" path="$5" turn="$6" title detail options
  title=$(watch_title "$cwd")
  if [ -z "$path" ] || ! phone_backends | grep -qxE "webpush|apns"; then
    phone_notify "$event" "$title" "$message" "agent|$key|$path"; return 0
  fi
  (
    detail=$(watch_agent_detail "$path" "$turn" "$title")
    options=""
    [ "$event" = point ] && phone_backends | grep -qx apns && options=$(watch_agent_options "$path" "$turn")
    if [[ "$detail" == *$'\n'* ]]; then phone_notify "$event" "$title" "$message" "agent|$key|$path" "${detail%%$'\n'*}" "${detail#*$'\n'}" "$options"
    else phone_notify "$event" "$title" "$message" "agent|$key|$path"; fi
  ) </dev/null >/dev/null 2>&1 &
  return 0
}

# One pass over the agents ($1, sess_agents' lines, read when not given):
# notify a sign-in that expired, keep `key<TAB>status<TAB>since<TAB>turn`, turn
# being when it last started working. What waits on you is told from the state
# (watch_attention_notify), not from the agent's status.
watch_agents() {
  local agents prev now status pane cwd agent title name key old old_status since turn count=0 out="" tab=$'\t' unit=$'\037'
  if [ $# -gt 0 ]; then agents="$1"; else agents=$(sess_agents); fi
  prev=$(state_rows agent-since); now=$(date +%s)
  # The live line goes to Web Push (OMAC_NOTIFY_LIVE=1) or to the iOS app's live activities, which end as the agent
  # waits on you or finished.
  local live=0
  { [ "${OMAC_NOTIFY_LIVE:-0}" = 1 ] || [ "$(phone_apns_live_devices)" -gt 0 ]; } && live=1
  local prevlines=$'\n'"$prev"
  # \x1f rather than a tab between fields: read merges consecutive tabs, and an
  # agent often has no title.
  while IFS=$'\x1f' read -r status pane cwd agent title name; do
    [ -n "$status" ] || continue
    key="${name:-$pane}"
    old=""
    case "$prevlines" in
      *$'\n'"$key"$'\t'*) old="${prevlines#*$'\n'"$key"$'\t'}"; old="${old%%$'\n'*}" ;;
    esac
    IFS=$'\t' read -r old_status since turn <<< "$old"
    if [ -z "$old" ] || [ "$old_status" != "$status" ]; then
      since="$now"
      # A state seen for the first time right after start-up is not news.
      if [ -n "$prev" ] || [ -n "${WATCH_NOTIFY_FIRST:-}" ]; then
        if [ "$status" = blocked ] && [ "$title" = signin ]; then
          user_card "omac-need@signin|$key" "$(project_root_of "$cwd" 2>/dev/null)" "$(omac_text card.signin.why "agent=$key")" \
            "$(omac_text card.signin.action)" "$(omac_text card.signin.where)"
        fi
      fi
    fi
    if [ "$live" = 1 ] && { [ -n "$prev" ] || [ -n "${WATCH_NOTIFY_FIRST:-}" ]; }; then
      if [ "$status" = working ]; then phone_live "$([ "$old_status" = working ] && echo update || echo start)" "$key" "$cwd" "$since"
      elif [ "$old_status" = working ] && [ "$status" = idle ]; then phone_live stopped "$key" "$cwd" "$since"
      elif [ "$old_status" = working ] && { [ "$status" = blocked ] || [ "$status" = done ]; }; then phone_live "$status" "$key" "$cwd" "$since"
      elif [ "$status" != "$old_status" ]; then rm -f "$(phone_live_file "$key")" "$(phone_live_file "$key.apns")"
      fi
    fi
    case "$status" in blocked|done) count=$((count + 1)) ;; esac
    [ "$status" = working ] && turn="$since"
    out="$out$key	$status	$since	$turn
"
  done <<< "${agents//$tab/$unit}"
  [ -n "$out" ] && [ "${out%$'\n'}" = "$prev" ] || printf '%s' "$out" | state_put agent-since
  printf '%s' "$count"
}

# The automatic CI fixes sent for each PR, `key<TAB>count`; a green CI clears
# the PR's line, so the next red starts again.
watch_ci_fixes() {
  state_rows ci-fixes | awk -F'\t' -v k="$1" '$1 == k { print $2; found = 1 } END { if (!found) print 0 }'
}

watch_ci_fixes_set() {
  { state_rows ci-fixes | awk -F'\t' -v k="$1" '$1 != k'
    [ "$2" -gt 0 ] && printf '%s\t%s\n' "$1" "$2"; } | state_put ci-fixes
  return 0
}

# A red CI goes back to its worktree's agent, like conflicts, at most twice per
# PR and never to an agent waiting on you, to a loop's task (the loop does it) or in a project without CI (project_ci).
# Succeeds when it was handed to the sending; the count of fixes goes up when the agent
# was given the message, not before (#1012, F32). HEAD is the PR's head the red CI ran on: just before sending, the
# head, the red CI, the agent's session and its status are read again, and a message that no longer fits is not sent.
watch_auto_fix_ci() {
  local key="$1" path="$2" head="${3:-}" fixes found mark
  [ "${OMAC_AUTO_FIX_CI:-1}" = 1 ] || return 1
  [ "$(project_ci "$(project_root_of "$path")")" != off ] || return 1
  [ -z "$(loop_find_path "$path")" ] || return 1
  fixes=$(watch_ci_fixes "$key")
  [ "$fixes" -lt 2 ] || return 1
  found=$(sess_agent_at "$path")
  [ "${found#*$'\t'}" = blocked ] && return 1
  mark=$(idle_agent_mark "${found%%$'\t'*}")
  ( watch_ci_fix_send "$key" "$path" "$head" "$mark" "$fixes" >/dev/null 2>&1 & )
  return 0
}

watch_ci_fix_send() {
  local key="$1" path="$2" head="$3" mark="$4" fixes="$5"
  watch_ci_still_due "$path" "$head" "$mark" || { journal_stale_event "$path" ci-fix-refused "$key"; return 1; }
  OMAC_BOARD=1 OMAC_STAY=1 board_feedback "$path" "" || return 1
  watch_ci_fixes_set "$key" "$((fixes + 1))"
}

# The red CI is still the one to fix: the task's PR still has HEAD and a failing CI, its agent is the same session
# (the one MARK says) and is neither waiting on you nor asking.
watch_ci_still_due() {
  local path="$1" head="$2" mark="$3" found live row current ci asks
  found=$(sess_agent_at "$path")
  [ "${found#*$'\t'}" != blocked ] || return 1
  live=$(idle_agent_mark "${found%%$'\t'*}")
  [ "$(printf '%s' "$live" | cut -d' ' -f3)" = "$(printf '%s' "$mark" | cut -d' ' -f3)" ] || return 1
  row=$(awk -F'\t' -v p="$path" 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next } $c["path"] == p { print $c["pr_head"] "\t" $c["ci"] "\t" $c["asks"]; exit }' <(state_rows tasks) 2>/dev/null)
  IFS=$'\t' read -r current ci asks <<< "$row"
  [ -z "$head" ] || [ "$current" = "$head" ] || return 1
  [ -z "$row" ] || [ "$ci" = fail ] || return 1
  [ -z "${asks#-}" ]
}

# The head commit of PR N of ROOT as the PR state file says it (prs-state-SLUG.tsv column 13); empty when unknown.
watch_pr_head() {
  awk -F'\t' -v n="$2" '$3 != "" && $1 == n { print $13; exit }' "$(state_file "prs-state-$(state_slug "$1").tsv")" 2>/dev/null
}

# A task set aside (park, packages/code/core/parked.ts): its PR's needs are noted, never sent to its agent nor notified.
watch_parked() {
  grep -qxF "$1" < <(state_rows parked | cut -f1)
}

# A free session (sess_free, docs/FREE-SESSION.md): its PR's needs are noted, never sent to its agent; you drive it.
watch_free() {
  sess_free "$(project_realpath "$1")"
}

# One pass over your worktrees' PRs: notify each new need (CI ✗, changes, conflicts; ready only for a free session:
# a task's PR ready to merge is told when its attention turns to you, never when the loop merges it, watch_attention_notify).
# Reads the PR caches, which state_net has just fetched. A parked task's needs are noted, nothing else; a free session's
# are noted and notified, never sent to its agent.
watch_prs() {
  local prev root me wt cifixes
  prev=$(state_rows pr-needs)
  # The first pass only learns what is already there.
  local first=""; state_has pr-needs || first=1
  command -v gh >/dev/null 2>&1 || return 0
  cifixes=$(state_rows ci-fixes)
  project_paths | while IFS=$'\t' read -r _ root; do
    wt=$(project_worktrees "$root"); [ -n "$wt" ] || continue
    [ -f "$(pr_status_cache "$root")" ] || continue
    me=$(gh_login "$root")
    watch_prs_project "$root" "$wt" "$me" "$prev" "$first" "$cifixes"
  done | state_put pr-needs
  return 0
}

# The needs of your PRs in the project at ROOT ($1): its worktrees ($2), you ($3), the needs already told ($4, pr-needs),
# whether this is the first pass ($5) and the CI fixes sent (ci-fixes, $6); prints `key<TAB>need` and tells the new ones.
# One process per need told, none per PR (#1733).
watch_prs_project() {
  local root="$1" wt="$2" me="$3" prev=$'\n'"$4"$'\n' first="$5" cifixes=$'\n'"$6"$'\n'
  local number title branch ci review mergeable draft url author need path key line fixes branch_of
  while IFS=$'\t' read -r number title branch ci review mergeable draft url author; do
    [ "$author" = "$me" ] || continue
    key="$root#$number"
    if [ "$ci" = pass ]; then
      case "$cifixes" in
        *$'\n'"$key"$'\t'*) fixes="${cifixes#*$'\n'"$key"$'\t'}"; fixes="${fixes%%$'\n'*}" ;;
        *) fixes=0 ;;
      esac
      [ "$fixes" = 0 ] || watch_ci_fixes_set "$key" 0
    fi
    need=$(pr_needs "$ci" "$review" "$mergeable" "$draft"); [ -n "$need" ] || continue
    path=""
    while IFS=$'\t' read -r line branch_of; do
      [ "$branch_of" != "$branch" ] || { path="$line"; break; }
    done <<< "$wt"
    [ -n "$path" ] || continue
    printf '%s\t%s\n' "$key" "$need"
    [ -n "$first" ] && continue
    case "$prev" in *$'\n'"$key"$'\t'"$need"$'\n'*) continue ;; esac
    watch_parked "$path" && continue
    if watch_free "$path"; then
      notify "PR #$number · $(pr_needs_label "$need")" "$title" "pr|$number|$(project_realpath "$path")|$need" ci
      continue
    fi
    # Conflicts go straight to the worktree's agent (started if there is
    # none), with what the PR needs: what you would send it every time.
    if [ "$need" = conflicts ] && [ "${OMAC_AUTO_FIX_CONFLICTS:-1}" = 1 ] && [ -z "$(loop_find_path "$(project_realpath "$path")")" ]; then
      ( OMAC_BOARD=1 OMAC_STAY=1 board_feedback "$(project_realpath "$path")" "" >/dev/null 2>&1 & )
      notify "PR #$number · conflicts" "$title: sent to its agent to fix" "pr|$number|$(project_realpath "$path")|$need" ci
      continue
    fi
    if [ "$need" = ci ] && watch_auto_fix_ci "$key" "$(project_realpath "$path")" "$(watch_pr_head "$root" "$number")"; then
      notify "PR #$number · $(pr_needs_label "$need")" "$title: sent to its agent to fix" "pr|$number|$(project_realpath "$path")|$need" ci
      continue
    fi
    [ "$need" = ready ] && continue
    notify "PR #$number · $(pr_needs_label "$need")" "$title" "pr|$number|$(project_realpath "$path")|$need" ci
    case "$need" in ci) phone_notify "$need" "PR #$number · $(pr_needs_label "$need")" "$title" "pr|$number|$(project_realpath "$path")|$need" ;; esac
  done < "$(pr_status_cache "$root")"
}

# The pass is in workers, which OMAC Core's scheduler (#565, packages/base/core/scheduler.ts) also runs one by
# one as `omac tick`, each on its own triggers. The agents worker records what it read
# (agents.snapshot); the others read that record, never a shell variable shared with it:
#   agents       the agents read and said (watch_head)
#   observe      the facts read for the state the Core rebuilds: tasks, the queue, the checkouts (watch_observe)
#   observed     what follows once the Core wrote it: the front's ports, the restore record, notifications (watch_observed)
#   loop         the loop's decisions and what it carries out (watch_act): slow work (merge, pull) there holds
#                only the loop, never what is observed nor what an agent says (F24)
#   quotas       Claude's usage (watch_quotas)
#   updates      OMAC's and the agents' versions (watch_updates)
#   maintenance  orchestrators, admins (watch_maintenance)
#   health       the anomalies (watch_health)
#   ports, net, relay   the ports and projects, the GitHub caches' follow-up

# The agents read and said, then recorded.
watch_head() {
  anomaly_beat_check
  project_declared
  local agents remote; agents=$(sess_agents | sess_signin_mark)
  remote=$(state_remote_agents)
  watch_agents "$agents${remote:+$'\n'$remote}" >/dev/null
  local snapshot recorded=""; snapshot=$(state_file agents.snapshot)
  [ ! -f "$snapshot" ] || IFS= read -r -d '' recorded < "$snapshot" || true
  [ -f "$snapshot" ] && [ "$recorded" = "$agents" ] || printf '%s' "$agents" | state_write "$snapshot" || true
}

watch_maintenance() {
  local agents STACK_DOCKER_SEEN=""; agents=$(watch_recorded_agents)
  if stack_docker_up; then STACK_DOCKER_SEEN=up; else STACK_DOCKER_SEEN=down; fi
  orchestrator_ensure "$agents"
  state_admins
  budget_tick
  stack_tick
  stack_idle_tick
  idle_tick
  envstack_sweep
  agent_start_settle
  state_logs_trim
  sess_prompts_purge
  agent_tmp_sweep >/dev/null
  test_account_sweep
  agent_browser_sweep >/dev/null
  recap_purge
  artifact_captures_purge
}

watch_health() { anomaly_tick_detached "$(watch_recorded_agents)"; }

# The state rebuilt from the recorded agents (tasks, task-facts, checkouts, queue: computed and written by the Core, packages/code/core/observe.ts);
# leaves the cockpit's Needs you count in WATCH_COUNT. Run by the Core's scheduler (OMAC_OBSERVE_FACTS), it only reads: the facts
# go to that file, the scheduler writes them and runs watch_observed after.
watch_observe() {
  stream_fallen_notify
  if [ -n "${OMAC_OBSERVE_FACTS:-}" ]; then
    state_observe_lock || return 1
    local rc
    { state_observe_facts "$(watch_recorded_agents)"; state_queue_facts; } > "$OMAC_OBSERVE_FACTS"; rc=$?
    state_observe_unlock
    return "$rc"
  fi
  state_tasks "$(watch_recorded_agents)"
  watch_observed
}

# What follows from the state just written: the restore record, the notifications, the Needs you count, the beat.
watch_observed() {
  restore_record
  watch_attention_notify
  WATCH_COUNT=$(watch_needs_you_count <(state_looks) <(state_rows reviews))
  watch_needs_you "$WATCH_COUNT"
  touch "$(state_file watch.beat)"
}

# What a notification says of a task whose attention (tasks.tsv, task_attention) turned to you, by its kind, as a
# messaging app's line under the conversation's name (#1367): « #1355 · plan to approve ».
watch_attention_text() {
  case "$1" in
    plan) echo "plan to approve" ;;
    permission) echo "permission asked" ;;
    question|report) echo "question for you" ;;
    merge) echo "ready to merge" ;;
    ship) echo "ready to ship" ;;
    review) echo "in review, waiting on you" ;;
    finished) echo "finished" ;;
    *) echo "waiting on you" ;;
  esac
}

# The conversation a notification names: a project's companion
# by its project, a task by its issue, else its agent or branch ($5).
watch_chat_name() {
  local orchestrator="$1" main="$2" project="$3" issue="$4" key="$5"
  if [ "$orchestrator" = 1 ] || [ "$main" = 1 ]; then printf 'Companion · %s' "$project"
  elif [ "$issue" != - ]; then printf '#%s' "$issue"
  else printf '%s' "$key"; fi
}

# One notification each time a task's attention_actor turns to you, or what it waits on changes while it waits on you
# (plan → question, merge → finished), naming it (#1359); never for what the loop acts on (attention_actor loop) nor for an
# agent's status alone. The tasks told and their kind are kept (attention-told) until they no longer wait on you. Left to their own notifier: a held setup (packages/code/lib/setup.sh), a PR's conflict, red CI or changes
# (watch_prs), a sign-in expired (watch_agents). The first pass only learns what is already there.
watch_attention_notify() {
  local prev rows out="" first="" path attention agent branch turn signin issue orchestrator main project key event message
  state_has tasks || return 0
  state_has attention-told || first=1
  prev=$'\n'"$(state_rows attention-told)"$'\n'
  rows=$(state_rows tasks | awk -F'\t' -v OFS='\t' 'NR == 1 { for (i = 1; i <= NF; i++) col[$i] = i; next }
    function f(name,    value) { value = (name in col) ? $(col[name]) : ""; return value == "" ? "-" : value }
    f("attention_actor") == "you" { print f("path"), f("attention"), f("agent"), f("branch"), f("turn"), f("signin"), f("issue"), f("orchestrator"), f("main"), f("project") }')
  while IFS=$'\t' read -r path attention agent branch turn signin issue orchestrator main project; do
    [ -n "$path" ] && [ "$path" != - ] || continue
    out="$out$path	$attention
"
    [ -z "$first" ] || continue
    case "$prev" in *$'\n'"$path"$'\t'"$attention"$'\n'*) continue ;; esac
    case "$attention" in setup|conflict|ci|changes) continue ;; esac
    case "$signin" in -|0) ;; *) continue ;; esac
    key="$agent"; [ "$key" != - ] || key="$branch"
    case "$attention" in
      plan|permission|question|report) event=point ;;
      blocked) event=blocked ;;
      merge|ship) event=ready ;;
      *) event=done ;;
    esac
    message="$(watch_chat_name "$orchestrator" "$main" "$project" "$issue" "$key")"
    case "$message" in "Companion · "*) message="$message: " ;; *) message="$message · " ;; esac
    message="$message$(watch_attention_text "$attention")"
    [ "$turn" != - ] || turn=""
    notify "$(watch_title "$path")" "$message" "agent|$key|$path" "$event"
    watch_phone_notify "$event" "$message" "$path" "$key" "$path" "$turn"
  done <<< "$rows"
  printf '%s' "$out" | state_put attention-told
  return 0
}

# The cockpit's Needs you, for the menu bar item (#1359): the tasks the Core says wait on you (LOOKS: `omac state looks`,
# packages/code/core/taskLook.ts, #1708), then the reviews asked of you (REVIEWS), as waitingCount
# (packages/cockpit/web/src/waiting.ts) counts them. Read only: the rule is the Core's.
watch_needs_you_count() {
  local looks="$1" reviews="$2"
  [ -e "$looks" ] || looks=/dev/null; [ -e "$reviews" ] || reviews=/dev/null
  {
    awk -F'\t' 'FNR == 1 { delete col; for (i = 1; i <= NF; i++) col[$i] = i; next }
      FILENAME == ARGV[1] && ("waits_on_you" in col) && $(col["waits_on_you"]) == "1" { n++ }
      FILENAME == ARGV[2] && ("requested" in col) && $(col["requested"]) == "1" { n++ }
      END { print n + 0 }' "$looks" "$reviews"
  } 2>/dev/null
}

# What the loop decides on the state observed, and carries out: the Core's pass (packages/code/core/loopPass.ts).
watch_act() { loop_tick; }

# Both, one after the other: omac watch's own loop, when the Core's scheduler does not run the workers apart.
watch_loop() {
  watch_observe
  watch_act
}

watch_updates() {
  update_tick
  agents_tick
}

watch_quotas() {
  usage_tick
  usage_watch
  pool_watch
  pool_tokens_warn
}

# SketchyBar's item hears of the Needs you count when it changes.
watch_needs_you() {
  local file last
  file=$(state_file needs-you.count)
  last=$(cat "$file" 2>/dev/null)
  [ "$1" = "$last" ] && return 0
  printf '%s\n' "$1" > "$file"
  command -v sketchybar >/dev/null 2>&1 && pgrep -x sketchybar >/dev/null && sketchybar --trigger omac_needs_you COUNT="$1" >/dev/null 2>&1
  return 0
}

# The Core's scheduler runs the pass: its beat is fresh.
watch_core_schedules() {
  local beat; beat=$(file_mtime "$(state_file scheduler.beat)") || return 1
  [ $(( $(date +%s) - beat )) -lt 15 ]
}

# omac tick agents PID|observe|observed|quotas|updates|maintenance|health|ports|net [slow|relay]: one
# worker, as OMAC Core's scheduler triggers it.
cmd_tick() {
  omac_path
  export OMAC_ORIGIN=watch
  # shellcheck disable=SC2064
  [ -z "${OMAC_TICK_USAGE:-}" ] || trap "times > \"$OMAC_TICK_USAGE\" 2>/dev/null" EXIT
  project_declared
  case "${1:-}" in
    agents) watch_head ;;
    observe) watch_observe ;;
    observed) front_sync; watch_observed ;;
    quotas) watch_quotas ;;
    updates) watch_updates ;;
    maintenance) watch_maintenance ;;
    health) watch_health ;;
    ports) state_ports --fetch >/dev/null; state_projects ;;
    net)
      case "${2:-}" in
        '') state_net ;;
        slow) state_net slow ;;
        relay) if state_github_changed; then state_net relay; fi ;;
        *) echo "omac tick net: slow or relay" >&2; return 1 ;;
      esac ;;
    *) echo "Usage: omac tick agents [PID]|observe|observed|quotas|updates|maintenance|health|ports|net [slow|relay]" >&2; return 1 ;;
  esac
}

WATCH_CORE_GRACE="${WATCH_CORE_GRACE:-60}"

# The code omac watch would restart on parses (bash -n): a file caught mid-write (an update, an edit) keeps the
# running watch on its code until a later pass finds it whole.
watch_code_parses() {
  local file
  for file in "$OMAC_HOME"/packages/*/lib/*.sh "$OMAC_HOME"/doctor.sh "$OMAC_HOME"/update.sh "$OMAC_HOME"/uninstall.sh "$OMAC_HOME/bin/omac" "$OMAC_HOME/config.sh"; do
    [ ! -f "$file" ] || bash -n "$file" 2>/dev/null || return 1
  done
}

cmd_watch() {
  omac_path
  export OMAC_ORIGIN=watch
  local missing_since="" told=0 now
  case "${1:-}" in
    --status) if watch_running; then echo "omac watch is running (pid $(cat "$(watch_pidfile)"))"; else echo "omac watch is not running"; return 1; fi; return ;;
    --stop)   watch_running && kill "$(cat "$(watch_pidfile)")" 2>/dev/null; rm -f "$(watch_pidfile)"; return ;;
    --once)   WATCH_NOTIFY_FIRST=1 watch_agents >/dev/null; watch_prs; return ;;
  esac
  if service_needs_graphical_session; then
    service_start_graphical watch "$@"
    return
  fi
  watch_running && return 0
  echo $$ > "$(watch_pidfile)"
  trap '[ "$(cat "$(watch_pidfile)" 2>/dev/null)" = $$ ] && rm -f "$(watch_pidfile)"; exit 0' INT TERM
  local code_stamp; code_stamp="$(state_file watch.code)"
  touch "$code_stamp"
  state_private
  project_settings_migrate
  restore_at_start
  while :; do
    [ "$(cat "$(watch_pidfile)" 2>/dev/null)" = $$ ] || exit 0
    if [ -n "$(find "$OMAC_HOME"/packages/*/lib "$OMAC_HOME"/doctor.sh "$OMAC_HOME"/update.sh "$OMAC_HOME"/uninstall.sh "$OMAC_HOME/bin/omac" "$OMAC_HOME/config.sh" -newer "$code_stamp" -print -quit 2>/dev/null)" ] \
      && watch_code_parses; then
      rm -f "$(watch_pidfile)"
      exec "$OMAC_HOME/bin/omac" watch
    fi
    if watch_core_schedules; then
      missing_since="" told=0
    else
      now=$(date +%s)
      : "${missing_since:=$now}"
      if [ "$told" = 0 ] && [ $((now - missing_since)) -ge "$WATCH_CORE_GRACE" ]; then
        told=1
        notify OMAC "$(omac_text watch.core_missing)"
      fi
    fi
    sleep 3
  done
}

# Where a notification click (or anything else) takes you: an agent's pane,
# or the cockpit on that PR's card.
cmd_goto() {
  omac_path
  local value="${1:-}" rest target path
  case "$value" in
    agent\|*)
      rest="${value#agent|}"; target="${rest%%|*}"; path="${rest#*|}"
      project_agent_goto "$target" "$path" "$(sess_agents | awk -F'\t' -v k="$target" '($6 == k || $2 == k) { print $1; exit }')" ;;
    pr\|*) cmd_dashboard --select "$value"; cmd_dashboard ;;
  esac
}
