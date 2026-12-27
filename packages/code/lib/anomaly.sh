# shellcheck shell=bash
# omac — `omac anomalies`: what omac itself finds wrong, kept in omac.db (the domain anomalies). Sourced by bin/omac.
#
# Each rule omac can check alone (no LLM, no request beyond the ones it already makes) is
# looked at by omac watch (anomaly_tick_detached, every 20 passes, about a minute, in the background):
#   front-tailnet       with OMAC_FRONT_HOST=tailscale, a task's front port fails check_front_tailnet
#   orchestrator-twice  more than one orchestrator (orchestrator_target) on a project's main checkout;
#                       a conversation of yours open there is not one; counted at the project's folder when the
#                       checkout is inside it (orchestrator_covered, #1543), a session opened on a link to it included
#   session-cwd         a task's tmux session whose ia shell is outside its checkout (a worktree moved under it):
#                       the agent started there cannot read its directory (EPERM); one whose worktree is gone is closed;
#                       a thread's fork is in place in its project's root
#   base-ci             the last commit of a project's base branch has a red CI (base-ci-<slug>.tsv,
#                       written by OMAC Core's GitHub pass, packages/code/core/github.ts)
#   watch-gap           with omac serve running, a watch pass began more than 120 s after the latest of
#                       scheduler.beat and the start of the serve in service (its pid file: a restarted
#                       serve has not beaten yet), unless the machine booted or woke since (sleep and restart
#                       are not a freeze); a slow worker is not one
#   worker-timeout      a scheduler worker was killed by its timeout (exit 124) in the last hour
#                       (scheduler-timeouts.tsv, written by packages/base/core/scheduler.ts, with the memory
#                       pressure level, macOS's or its Linux equivalent from PSI and the swap traffic, what it was
#                       read from and the load: at 4, critical, the machine was saturated, which is shown but never
#                       relayed as a fault of omac, #1511), with the last line of the killed run's output
#                       (scheduler/<worker>.timeout.log)
#   pool-burst          more than 3 moves of the subscription pool (pool.tsv) in one minute of the last hour: agents
#                       moved all at once, which pool_watch's one move per pass forbids (#1584). Key: pool
#   account-signed-out  a Claude account a project declares (PROJECT_CLAUDE_CONFIG_DIR) or a pool names has no sign-in an
#                       agent can start on (claude_account_ready: none, or expired with no refresh token, #1591; or its token
#                       refused at the last read of the limits, #1605). Key: the
#                       account's id; evidence: why, and the command that signs it in again
#   agent-error         an omac command an agent ran (Bash tool, `omac …` alone on its line, after a
#                       `cd … &&` or not) failed with an exit code, in a Claude transcript of a task
#                       or of a main checkout. Key: `omac SUBCOMMAND: first error line`, paths, numbers
#                       and ids replaced by …; the count goes up for every new sighting, an agent
#                       more or the same one again. `omac check`, `omac doctor` and `omac hotfix --check` exiting 1 are the
#                       environment, not omac; so is `omac report` refused for unfinished work list steps or for a missing agreed acceptance contract (instructions, #846),
#                       or not committed because git has no author identity (omac doctor says so, #893) or the project's
#                       pre-commit hook refused it (its environment, #954); nor an `omac report` refused, then passed in the
#                       same session: an earlier tick's row of it, last seen in that transcript, is cleared (#980);
#                       an interruption, a timeout or a refused permission have no exit code. Nor is an omac call killed
#                       with 137 and no output in a session that was asked for its Fresh start handoff: omac quits it (#877)
#                       Only what a transcript gained since the last tick is read (agent-errors-<session>.tsv
#                       in the state folder: the byte offset, then the omac calls still without a result)
#   token-burn          a Claude session of a task or of a main checkout (its latest transcript, touched in
#                       the last hour) went past 5000000 tokens ( cache reads left out: they follow the context) or
#                       300 calls over the last hour. Key: the session's id;
#                       evidence: tokens, calls, the path and the role (worktree or checkout)
#   loop-merged         a loop issue still working, fixing, in review, shipping, shipped or ready whose task is in
#                       cleanup, or is gone with a PR: its PR landed and the loop did not move on. Key: ROOT#NUMBER
#   cleanup-live        a task in cleanup (not a main checkout) whose agent is working or blocked, or has an open
#                       question: its branch was merged then taken up again, and a clean up would close the
#                       session of an agent that is not done (#840). Key: the task's path
#   github-gap          omac serve runs but OMAC Core has not read GitHub for 10 minutes (github.beat,
#                       state_github_fresh): nothing else reads it, the cockpit's PRs and CI go stale
#   orchestrator-down   a project's orchestrator turned on, not paused, without an agent for
#                       ANOMALY_ORCHESTRATOR_DOWN_SECONDS (600; when it was first seen down: orchestrator-down.tsv),
#                       or one Claude refused to resume (orchestrator_refused: a background session, a
#                       conversation its account does not have, #993). Key: the main checkout
#   batch-stalled       a batch item doing whose task's agent is done for ANOMALY_BATCH_STALLED_SECONDS (600; when
#                       it was first seen done: batch-stalled.tsv): its stop's delivery request was lost or refused
#                       and the batch does not move on to its next item (#1458). Key: the worktree
#
# anomalies (state_rows anomalies), one row per anomaly, header line first, "-" for an empty field:
#   kind key project first last count evidence status
#   first, last   epochs of the first and the latest time the rule was found violated
#   count         how many episodes: it counts when the row opens or reopens, not while it stays open
#   status        open | relayed (sent to the project's orchestrator, once) | cleared (the rule
#                 holds again) | ignored:<epoch> | issue:<N>
# anomaly_raise reopens a cleared row, and leaves the others as they are (agent-error counts every
# sighting: nothing fixes it by itself). An anomaly open for
# 600 seconds, or found 3 times, is relayed to its project's orchestrator
# by anomaly_relay, at most 3 a day per project (anomaly-relays.tsv:
# epoch root kind key [failed], kept 7 days for `omac journal`, the cap counts the last 24 h,
# failed attempts too); a relay that could not be sent waits 5 min, then twice as long each time
# (6 h at most). Nothing is sent while the orchestrator waits on you. `omac anomalies link|ignore` is how the orchestrator answers. An ignored
# one is relayed again once its date has passed and the rule is still violated, an issue:<N>
# one once GitHub says that issue is closed. Nothing else is notified.
# Where the issue lives (anomaly_home): agent-error, orchestrator-twice, pool-burst, orchestrator-down, watch-gap, github-gap, loop-merged, batch-stalled and cleanup-live are
# defects of omac, so their issue belongs in omac_repo (packages/base/lib/platform.sh), never in a project's repository.
# Seen in a project whose repository is not omac_repo, their message gets a `Repo: <omac_repo>` line;
# one without a project goes to the orchestrator of omac's own checkout when it runs, else to the first
# one that runs. `omac anomalies link KIND KEY OWNER/REPO#N` records issue:OWNER/REPO#N, checked in that
# repository; issue:N stays an issue of the project's. `omac anomalies redact` is redact on stdin.

ANOMALY_GAP_SECONDS=120
ANOMALY_ORCHESTRATOR_DOWN_SECONDS=600
ANOMALY_BATCH_STALLED_SECONDS=600
ANOMALY_TIMEOUT_KEEP_SECONDS=3600
ANOMALY_POOL_BURST_MAX=3
ANOMALY_RELAYS_KEEP_SECONDS=604800

# `project<TAB>port` of every task with a front listening, omac serve's port aside as front_sync does.
anomaly_front_ports() {
  awk -F'\t' -v own="$(front_serve_port)" '
    NR == 1 { for (i = 1; i <= NF; i++) column[$i] = i; next }
    $(column["port"]) ~ /^[0-9]+$/ && $(column["port"]) != own { print $(column["project"]) "\t" $(column["port"]) }
  ' <(state_rows tasks) 2>/dev/null | sort -u
}

# The label projects.tsv gives main checkout ROOT, else its folder's name: project_paths has none.
anomaly_project_label() {
  local label
  label=$(awk -F'\t' -v root="$1" '$2 == root { print $3; exit }' "$(state_file projects.tsv)" 2>/dev/null)
  printf '%s' "${label:-${1##*/}}"
}

anomaly_front_tailnet() {
  local project port
  front_on || { anomaly_settle front-tailnet < /dev/null; return 0; }
  while IFS=$'\t' read -r project port; do
    CHECK_OUT=""; CHECK_FAIL=""
    check_front_tailnet "$port"
    [ -n "$CHECK_FAIL" ] || continue
    printf '%s\t%s\t%s\n' "$port" "$project" "$(head -n 1 <<< "$CHECK_OUT" | sed -E 's/^KO +tailnet +//')"
  done < <(anomaly_front_ports) | anomaly_settle front-tailnet
}

# AGENTS: sess_agents' lines.
anomaly_orchestrator_twice() {
  local agents="$1" root project sessions count
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] && ! orchestrator_covered "$root" || continue
    sessions=$(orchestrator_target "$root" "$agents" | cut -f1)
    [[ "$sessions" == *$'\n'* ]] || continue
    count=$(grep -c . <<< "$sessions")
    project=$(anomaly_project_label "$root")
    printf '%s\t%s\t%s orchestrators on the main checkout: %s\n' "$root" "$project" "$count" "$(paste -sd ' ' - <<< "$sessions")"
  done < <(project_paths) | anomaly_settle orchestrator-twice
}

# A task's session (a worktree, not a main checkout) marked @omac_orchestrator: it
# inherited the mark, and would run with the orchestrator's role and model.
anomaly_task_orchestrator() {
  local name path mark
  command -v tmux >/dev/null 2>&1 || return 0
  tmx list-sessions -F $'#{session_name}\t#{@omac_path}\t#{@omac_orchestrator}' 2>/dev/null \
    | while IFS=$'\t' read -r name path mark; do
        [ -n "$path" ] && [ -n "$mark" ] && [ "$(project_root_of "$path")" != "$(project_realpath "$path")" ] || continue
        printf '%s\t%s\tTask session marked as orchestrator (%s)\n' "$path" "$(anomaly_project_label "$(project_root_of "$path")")" "$name"
      done | anomaly_settle task-orchestrator
}

# AGENTS: sess_agents' lines.
anomaly_orchestrator_down() {
  local agents="$1" root file now since refused found="" seen=""
  file=$(state_file orchestrator-down.tsv); now=$(anomaly_now)
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    project_load "$root"
    orchestrator_on || continue
    refused=$(head -n 1 "$(orchestrator_refused_file)" 2>/dev/null)
    if [ -n "$refused" ]; then found+="$root"$'\t'"$PROJECT_LABEL"$'\t'"Resume refused: $refused"$'\n'; continue; fi
    ! orchestrator_paused && ! orchestrator_running "$root" "$agents" || continue
    since=$(awk -F'\t' -v r="$root" '$1 == r { print $2 }' "$file" 2>/dev/null)
    [ -n "$since" ] || since=$now
    seen+="$root"$'\t'"$since"$'\n'
    [ $((now - since)) -ge "$ANOMALY_ORCHESTRATOR_DOWN_SECONDS" ] || continue
    found+="$root"$'\t'"$PROJECT_LABEL"$'\t'"Turned on, without an agent for $(( (now - since) / 60 )) min"$'\n'
  done < <(project_paths)
  printf '%s' "$seen" > "$file"
  printf '%s' "$found" | anomaly_settle orchestrator-down
}

# A batch item doing (the domain batches) whose task's agent is done (tasks) for 10 min: the delivery its stop asks moves the
# batch on within seconds (batch-advance), so the request was lost or refused on its way, here or from a worker (#1458).
anomaly_batch_stalled() {
  local file now path root since found="" seen=""
  file=$(state_file batch-stalled.tsv); now=$(anomaly_now)
  while IFS=$'\t' read -r path root; do
    [ -n "$path" ] || continue
    since=$(awk -F'\t' -v p="$path" '$1 == p { print $2 }' "$file" 2>/dev/null)
    [ -n "$since" ] || since=$now
    seen+="$path"$'\t'"$since"$'\n'
    [ $((now - since)) -ge "$ANOMALY_BATCH_STALLED_SECONDS" ] || continue
    found+="$path"$'\t'"$(anomaly_project_label "$root")"$'\t'"Batch item done for $(( (now - since) / 60 )) min without moving on: its delivery request was lost or refused"$'\n'
  done < <(awk -F'\t' '
      FNR == 1 { file++ }
      file == 1 { if ($5 == "doing" && $8 != "" && $8 != "-") doing[$8] = $1; next }
      FNR == 1 { for (i = 1; i <= NF; i++) column[$i] = i; next }
      ($(column["path"]) in doing) && $(column["agent_status"]) == "done" { print $(column["path"]) "\t" doing[$(column["path"])] }
    ' <(state_rows batches; echo) <(state_rows tasks) 2>/dev/null)
  printf '%s' "$seen" > "$file"
  printf '%s' "$found" | anomaly_settle batch-stalled
}

anomaly_agentless() {
  {
    anomaly_agentless_sessions
    anomaly_stack_stuck
    anomaly_stack_memory_long
  } | anomaly_settle agentless
}

anomaly_agentless_sessions() {
  local path window index agent front_only
  command -v tmux >/dev/null 2>&1 || return 0
  tmx list-panes -a -F '#{@omac_path}|#{window_name}|#{pane_index}|#{@omac_agent}|#{@omac_front_only}' 2>/dev/null \
    | while IFS='|' read -r path window index agent front_only; do
        [ -n "$path" ] && [ "$window" = ia ] && [ "$index" = 0 ] || continue
        project_agent_known "$agent" && continue
        [ -z "$agent" ] && [ "$front_only" = 1 ] && continue
        [ -n "$(stack_held_row "$path")" ] && continue
        printf '%s\t%s\tSession opened without a known agent (%s)\n' "$path" "$(anomaly_project_label "$(project_root_of "$path")")" "${agent:-none}"
      done
}

anomaly_session_cwd() {
  local path window cwd session
  command -v tmux >/dev/null 2>&1 || return 0
  tmx list-windows -a -F '#{@omac_path}|#{window_name}|#{pane_current_path}|#{session_name}' 2>/dev/null \
    | while IFS='|' read -r path window cwd session; do
        [ -n "$path" ] && [ "$window" = ia ] || continue
        # Its worktree removed outside omac (gh pr merge --delete-branch, by hand): its session and agent go too.
        [ -d "$path" ] || { sess_close "$session" >/dev/null 2>&1; continue; }
        case "$cwd/" in "$(project_realpath "$path")"/*) continue ;; esac
        # A thread's fork runs in its project's root, on purpose (#1989).
        orchestrator_fork_session "$session" \
          && [ "$(project_realpath "$path")" = "$(project_realpath "$(orchestrator_fork_path "$cwd" "${path##*/}")")" ] && continue
        printf '%s\t%s\tSession whose shell is not in its checkout (%s)\n' "$path" "$(anomaly_project_label "$(project_root_of "$path")")" "$cwd"
      done | anomaly_settle session-cwd
}

# A task's session whose issue is closed for sure (#1689: a PR merged outside the loop, an issue closed by hand) is
# stopped, unless its agent is in a turn or a loop still leads the task (its own `closed` need says it). Its worktree
# goes with it when nothing is left there (no commit missing from the remote, no local change); else it stays and the
# inbox says what is left. A free session and a project's main checkout are never touched.
anomaly_session_closed() {
  local path window session root branch number found looped unpushed dirty body
  command -v tmux >/dev/null 2>&1 || return 0
  looped=$(loop_rows 2>/dev/null | awk -F'\t' -v h="$LOOP_HEADER" 'BEGIN { n = split(h, names, "\t"); for (i = 1; i <= n; i++) c[names[i]] = i }
    $c["step"] != "merged" && $c["step"] != "done" { print $c["path"] }')
  tmx list-windows -a -F '#{@omac_path}|#{window_name}|#{session_name}' 2>/dev/null \
    | while IFS='|' read -r path window session; do
        [ -n "$path" ] && [ "$window" = ia ] && [ -d "$path" ] || continue
        root=$(project_root_of "$path")
        [ -n "$root" ] && [ "$root" != "$path" ] || continue
        case "$path/" in "$root/.omac/sessions/"*) continue ;; esac
        branch=$(git -C "$path" branch --show-current 2>/dev/null)
        number="${branch%%-*}"
        case "$number" in ''|*[!0-9]*) continue ;; esac
        [ "$number" != "$branch" ] || continue
        ! printf '%s\n' "$looped" | grep -qxF "$path" || continue
        found=$(sess_agent_at "$path")
        [ "${found#*$'\t'}" != working ] || continue
        anomaly_issue_closed "$root" "$number" || continue
        unpushed=$(running_unpushed "$path"); dirty=$(running_dirty "$path")
        if [ "${unpushed:-0}" = 0 ] && [ "$dirty" = 0 ]; then
          project_worktree_drop "$path" "" closed >/dev/null 2>&1 && continue
        fi
        sess_close "$session" >/dev/null 2>&1
        body="Its session was stopped to free the server's memory; its worktree $(short_path "$path") is kept:"
        [ "${unpushed:-0}" = 0 ] || body="$body"$'\n'"- $unpushed commit(s) on $branch not pushed"
        [ "$dirty" = 0 ] || body="$body"$'\n'"- local changes: $(git -C "$path" status --porcelain 2>/dev/null | awk '{ print $2 }' | head -10 | paste -sd ' ' -)"
        body="$body"$'\n\n'"Push or discard them, then remove it (omac running --remove)."
        inbox_post_omac "$root" "Issue #$number closed: its worktree has work left" "$body"
      done
}

# A held agent whose environment is "coming up" with no bring-up alive, or for longer than it may take.
anomaly_stack_stuck() {
  local path state since now
  now=$(anomaly_now)
  while IFS=$'\t' read -r path _ _ _ _ _ _ _ _ _ _ _ state _ since _; do
    [ "$state" = starting ] || continue
    stack_bringup_alive "$path" && [ $((now - since)) -le "$(stack_wait_seconds)" ] && continue
    printf '%s\t%s\tHeld agent stuck in starting: no bring-up is running for its environment\n' "$path" "$(anomaly_project_label "$(project_root_of "$path")")"
  done < <(stack_held_rows)
}

anomaly_stack_memory_long() {
  local path state reason since now
  now=$(anomaly_now)
  while IFS=$'\t' read -r path _ _ _ _ _ _ _ _ _ _ _ state reason since _; do
    [ "$state" = held ] && [ "$reason" = memory ] && [ $((now - since)) -gt "1800" ] || continue
    printf '%s\t%s\tHeld agent waiting for memory for too long: the stack has not started\n' "$path" "$(anomaly_project_label "$(project_root_of "$path")")"
  done < <(stack_held_rows)
}

anomaly_loop_merged() {
  local tasks loop
  tasks=$(state_rows tasks); loop=$(state_rows loop)
  [ -n "$loop" ] && [ -n "$tasks" ] || { anomaly_settle loop-merged < /dev/null; return 0; }
  awk -F'\t' '
    FNR == 1 { file++; if (file == 1) for (i = 1; i <= NF; i++) column[$i] = i; next }
    file == 1 { if ($(column["main"]) != "1") stage[$(column["root"]) "#" $(column["issue"])] = $(column["stage"]); next }
    $5 ~ /^(working|fixing|review|ship|shipped|ready)$/ {
      key = $2 "#" $3
      if (key in stage ? stage[key] == "cleanup" : ($8 != "-" && $8 != ""))
        print key "\t" $1 "\tIssue #" $3 " is " $5 " but its PR landed (" (key in stage ? "task in cleanup" : "task gone") ")"
    }' <(printf '%s\n' "$tasks") <(printf '%s\n' "$loop") 2>/dev/null | anomaly_settle loop-merged
}

anomaly_cleanup_live() {
  local tasks
  tasks=$(state_rows tasks)
  [ -n "$tasks" ] || { anomaly_settle cleanup-live < /dev/null; return 0; }
  printf '%s\n' "$tasks" | awk -F'\t' '
    NR == 1 { for (i = 1; i <= NF; i++) column[$i] = i; complete = ("stage" in column) && ("main" in column) && ("agent_status" in column) && ("asks" in column) && ("path" in column); next }
    complete && $(column["stage"]) == "cleanup" && $(column["main"]) != "1" && ($(column["agent_status"]) ~ /^(working|blocked)$/ || ($(column["asks"]) != "-" && $(column["asks"]) != "")) {
      print $(column["path"]) "\t" $(column["project"]) "\tTask " $(column["branch"]) " is in cleanup but its agent is " $(column["agent_status"]) (($(column["asks"]) != "-" && $(column["asks"]) != "") ? " and asks" : "")
    }' 2>/dev/null | anomaly_settle cleanup-live
}

anomaly_base_ci() {
  local root project ci url sha infra base_ci_file
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    project=$(anomaly_project_label "$root")
    base_ci_file=$(state_file "base-ci-$(state_slug "$root").tsv")
    [ -f "$base_ci_file" ] || continue
    IFS=$'\t' read -r ci url sha infra < "$base_ci_file"
    [ "$ci" = fail ] || continue
    if [ -n "$infra" ] && [ "$infra" != - ]; then
      printf '%s\t%s\tCI red on the last commit of the base, %s, in the runner (stopped in "%s", before any test): %s\n' "$root" "$project" "${sha:0:7}" "$infra" "$url"
    else
      printf '%s\t%s\tCI red on the last commit of the base, %s: %s\n' "$root" "$project" "${sha:0:7}" "$url"
    fi
  done < <(project_paths) | anomaly_settle base-ci
}

# The epochs in sysctl's `{ sec = 1792565974, usec = 255584 } Wed Oct 21 …` lines on stdin,
# one per line; a time never reached (sec = 0, a Mac that never slept) is no epoch.
anomaly_sysctl_epochs() {
  sed -nE 's/^\{ sec = ([0-9]+),.*/\1/p' | awk '$1 > 0'
}

# The epochs the machine booted and woke at, one per line.
anomaly_machine_epochs() {
  if on_linux; then
    awk -v now="$(anomaly_now)" '{ printf "%d\n", now - $1 }' /proc/uptime 2>/dev/null
  else
    sysctl -n kern.boottime kern.waketime 2>/dev/null | anomaly_sysctl_epochs
  fi
}

# Looked at by every pass, before it does anything: the gap since the Core's scheduler last beat,
# whatever its workers take, counted from the serve's start when it is later (its first pass reads the beat of the
# serve before it), unless the machine booted or woke in it. anomaly_tick reads what it leaves, so a gap
# stays open a minute at least.
anomaly_beat_check() {
  local beat started age latest
  serve_running || return 0
  beat=$(file_mtime "$(state_file scheduler.beat)") || beat=0
  started=$(file_mtime "$(serve_pidfile)") || started=0
  [ "$started" -le "$beat" ] || beat=$started
  [ "$beat" -gt 0 ] || return 0
  age=$(( $(anomaly_now) - beat ))
  [ "$age" -gt "$ANOMALY_GAP_SECONDS" ] || return 0
  latest=$(anomaly_machine_epochs | sort -n | tail -n 1)
  [ -z "$latest" ] || [ "$latest" -le "$beat" ] || return 0
  echo "$age" > "$(state_file watch.gap)"
}

anomaly_watch_gap() {
  local gap_file gap=""
  gap_file=$(state_file watch.gap)
  [ -f "$gap_file" ] && { gap=$(cat "$gap_file"); rm -f "$gap_file"; }
  if [ -n "$gap" ]; then printf 'watch\t-\tscheduler.beat was %s s old when a pass began (limit %s s)\n' "$gap" "$ANOMALY_GAP_SECONDS"; fi | anomaly_settle watch-gap
}

anomaly_worker_timeout() {
  local since worker project evidence step
  since=$(( $(anomaly_now) - ANOMALY_TIMEOUT_KEEP_SECONDS ))
  awk -F'\t' -v since="$since" '$1 + 0 >= since { last[$2] = $1; limit[$2] = $3; pressure[$2] = ($4 == "" ? "-" : $4); detail[$2] = ($6 == "" || $6 == "-" ? "" : " (" $6 ")"); load[$2] = ($5 == "" ? "" : ", load " $5) }
      END { for (worker in last) printf "%s\t-\tkilled after %s s at %s, memory pressure %s%s%s\n", worker, limit[worker], last[worker], pressure[worker], detail[worker], load[worker] }' \
    "$(state_file scheduler-timeouts.tsv)" 2>/dev/null | sort | while IFS=$'\t' read -r worker project evidence; do
      step=$(grep -v '^[[:space:]]*$' "$(state_file scheduler)/$worker.timeout.log" 2>/dev/null | tail -n 1 | tr '\t' ' ' | cut -c1-200)
      printf '%s\t%s\t%s%s\n' "$worker" "$project" "$evidence" "${step:+, last step: $step}"
    done | anomaly_settle worker-timeout
}

# More than ANOMALY_POOL_BURST_MAX moves of the pool (pool.tsv, packages/agents/lib/pool.sh) in one minute of the last hour:
# the agents moved all at once (#1584). The worst minute, its moves and where they went.
anomaly_pool_burst() {
  local since
  since=$(( $(anomaly_now) - ANOMALY_TIMEOUT_KEEP_SECONDS ))
  awk -F'\t' -v since="$since" -v max="$ANOMALY_POOL_BURST_MAX" '$1 + 0 >= since && NF >= 5 && $3 != $4 {
        minute = int($1 / 60); count[minute]++
        if (!((minute, $3 " to " $4) in moves)) order[minute, ++kinds[minute]] = $3 " to " $4
        moves[minute, $3 " to " $4]++
      }
      END {
        worst = ""; for (minute in count) if (count[minute] > max && (worst == "" || count[minute] > count[worst] || (count[minute] == count[worst] && minute + 0 > worst + 0))) worst = minute
        if (worst == "") exit
        detail = ""; for (i = 1; i <= kinds[worst]; i++) detail = detail (i == 1 ? "" : ", ") moves[worst, order[worst, i]] " from " order[worst, i]
        printf "pool\t-\t%d moves of the pool in the minute of %d (more than %d): %s\n", count[worst], worst * 60, max, detail
      }' "$(state_file pool.tsv)" 2>/dev/null | anomaly_settle pool-burst
}

# The Claude accounts of the projects and the pools that no agent can start on (#1591), or whose token Anthropic refused at
# the last read of the limits (#1605); the default one is omac's own.
anomaly_account_signed_out() {
  local id dir reason refused
  refused=$(usage_records | jq -r 'select(.signinRefused == true) | .id')
  claude_accounts | while IFS=$'\t' read -r id dir; do
    [ -n "$dir" ] || continue
    if reason=$(claude_account_ready "$dir"); then
      grep -qxF "$id" <<< "$refused" || continue
      reason="Anthropic refused the Claude token of $dir at the last read of its limits: CLAUDE_CONFIG_DIR=$dir claude, then /login"
    fi
    printf '%s\t-\t%s\n' "$id" "$reason"
  done | anomaly_settle account-signed-out
}

ANOMALY_AGENT_PENDING_MAX=50

anomaly_github_gap() {
  if ! state_github_fresh && serve_running && [ -n "$(state_gh_projects)" ]; then
    printf 'github\t-\tomac serve runs and github.beat is %s\n' "$(anomaly_github_beat_age)"
  fi | anomaly_settle github-gap
}

anomaly_github_beat_age() {
  local beat
  beat=$(file_mtime "$(state_file github.beat)") || { echo missing; return 0; }
  echo "$(( $(anomaly_now) - beat )) s old"
}

# `project<TAB>path` of every task's worktree and of the main checkout it comes from. A column
# tasks.tsv lacks is skipped: $(column["path"]) would read the whole line under gawk and mawk.
anomaly_agent_checkouts() {
  awk -F'\t' '
    function checkout(name) { if ((name in column) && $(column[name]) !~ /^-?$/) print $(column["project"]) "\t" $(column[name]) }
    NR == 1 { for (i = 1; i <= NF; i++) column[$i] = i; next }
    { checkout("path"); checkout("root") }
  ' <(state_rows tasks) 2>/dev/null | sort -u
}

# `project<TAB>transcript` of the Claude transcript of each of them. The tmux sessions are
# read once for all of them (TRANSCRIPT_SESSIONS).
anomaly_agent_transcripts() {
  local project path found TRANSCRIPT_SESSIONS
  TRANSCRIPT_SESSIONS=$(transcript_sessions)
  while IFS=$'\t' read -r project path; do
    [ -n "$path" ] || continue
    found=$(transcript_find "$path")
    case "$found" in claude$'\t'*) printf '%s\t%s\n' "$project" "${found#*$'\t'}" ;; esac
  done < <(anomaly_agent_checkouts) | sort -u
}

# The lines of a transcript chunk on stdin, then ARGS: TRANSCRIPT PENDING (the omac calls still
# without a result, `id<TAB>command<TAB>time`) ROTATING (true when the session was asked for its
# Fresh start handoff: omac then quits it, and an omac call killed with 137 and no output is not an error). Writes `S` when an `omac report` passed,
# `E<TAB>key<TAB>evidence` per failed omac call (an `omac report` that a later one passed is not) and
# `P<TAB>id<TAB>command<TAB>time` per omac call that has no result yet.
anomaly_agent_scan() {
  jq -Rrn --arg transcript "$1" --arg pending "$2" --argjson pending_max "$ANOMALY_AGENT_PENDING_MAX" --argjson rotating "$3" '
    def text: .content | if type == "array" then map(.text? // "") | join("") elif type == "string" then . else "" end;
    def first_line: split("\n")[0] // "";
    def unquoted: gsub("\"[^\"]*\""; "") | gsub("\u0027[^\u0027]*\u0027"; "") | gsub("[0-9]*>&[0-9]"; "");
    def omac_command:
      first_line | sub("^cd [^;&|]* && "; "") | gsub("\t"; " ")
      | select(test("^omac( |$)")) | select(unquoted | test("[;&|]") | not);
    def subcommand:
      [split(" ")[1:][] | sub("^\\$?[\"\u0027]"; "") | sub("\\\\t.*$"; "")]
      | [foreach .[] as $word (true; . and ($word | test("^([a-z][a-z-]*|--act)$")); if . then $word else empty end)]
      | .[0:4] | join(" ");
    def environment_checks: ["omac check", "omac doctor", "omac hotfix --check"];
    def environment_check: . as $command | any(environment_checks[]; . as $check | $command == $check or ($command | startswith($check + " ")));
    def report_gate_refusal($sub; $first): $sub == "report" and ($first | (startswith("omac report: your work list has unfinished steps") or startswith("omac report: the project asks for an acceptance contract and none is agreed")));
    def commit_refused_by_project($sub; $out): ($sub == "report" and any($out[]; startswith("omac report: not committed:")))
      or ($sub == "prim" and any($out[]; test("not committed: the project.s pre-commit hook")));
    def killed_by_rotation($code; $body): $rotating and $code == "137" and ($body | map(select(test("\\S"))) | length == 0);
    def normalize:
      gsub("(?<lead>^|[\\s=(\"\u0027])~?(/[^\\s:\"\u0027)]+)+"; "\(.lead)…")
      | gsub("[0-9a-f]{8,}"; "…") | gsub("[0-9]+"; "…") | .[0:160];
    [inputs | fromjson?] as $lines
    | ($pending | split("\n") | map(select(length > 0) | split("\t") | {key: .[0], value: {command: .[1], time: .[2]}}) | from_entries) as $before
    | ([$lines[] | select(.type == "assistant") | .timestamp as $time | .message.content[]?
        | select(.type == "tool_use" and .name == "Bash") | select(.input.command | type == "string")
        | (.input.command | omac_command) as $command | {key: .id, value: {command: $command, time: $time}}] | from_entries) as $new
    | ($before + $new) as $calls
    | [$lines[] | select(.type == "user") | .timestamp as $time | .message.content[]?
        | select(.type == "tool_result") | {id: .tool_use_id, error: (.is_error == true), text: text, time: $time}] as $results
    | ($results | map(.id)) as $answered
    | [$results | to_entries[] | select(.value.error | not) | (.value.id // "") as $id
        | select($calls[$id] != null and ($calls[$id].command | subcommand | split(" ")[0]) == "report") | .key] as $reported
    | (if $reported != [] then "S" else empty end),
      ($results | to_entries[] | .key as $at | .value | select(.error and $calls[.id // ""] != null)
        | (.text | split("\n")) as $out
        | ($out[0] | capture("^Exit code (?<code>[0-9]+)")?) as $exit | select($exit != null)
        | ($calls[.id // ""].command | subcommand) as $sub
        | select(($calls[.id // ""].command | environment_check and $exit.code == "1") | not)
        | select(report_gate_refusal($sub | split(" ")[0]; $out[1] // "") | not)
        | select(commit_refused_by_project($sub | split(" ")[0]; $out) | not)
        | select(killed_by_rotation($exit.code; $out[1:]) | not)
        | select(($sub | split(" ")[0]) == "report" and any($reported[]; . > $at) | not)
        | ($out[1:] | map(select(test("\\S")))) as $body
        | ("omac " + ($sub | split(" ")[0]) + ": ") as $prefix
        | (first($body[] | select(startswith($prefix))) // $body[0] // "(no output)" | ltrimstr($prefix)) as $first
        | ["E", ("omac " + $sub + ": " + ($first | normalize)),
           ($transcript + " at " + (.time // "?") + ": " + ($body[0:3] | join(" | ")))] | map(gsub("[\t\r]"; " ")) | join("\t")),
      ([$calls | to_entries[] | select(.key as $id | $answered | index($id) | not)
        | ["P", .key, .value.command, (.value.time // "?")] | join("\t")] | .[-$pending_max:][])
  '
}

# The open agent-error rows of an `omac report` last refused in TRANSCRIPT: that session reported since (#980).
anomaly_report_refusals_clear() {
  state_has anomalies || return 0
  ANOMALY_TRANSCRIPT="$1" awk -F'\t' -v OFS='\t' '
    $1 == "agent-error" && index($2, "omac report: ") == 1 && index($7, ENVIRON["ANOMALY_TRANSCRIPT"] " at ") == 1 && ($8 == "open" || $8 == "relayed") { $8 = "cleared" }
    { print }' <(state_rows anomalies) | state_put anomalies
  return 0
}

# FILE of PROJECT: what it gained since the offset kept in agent-errors-<session>.tsv, and that
# only up to its last complete line.
anomaly_agent_errors_in() {
  local project="$1" transcript="$2" session state offset=0 pending="" pending_next="" size partial=0 rotating=false kind key evidence rest
  session="${transcript##*/}"; session="${session%.jsonl}"
  state=$(state_file "agent-errors-${session//[^A-Za-z0-9]/_}.tsv")
  size=$(( $(wc -c < "$transcript") ))
  if [ -f "$state" ]; then
    { IFS= read -r offset; IFS= read -r -d '' pending; } < "$state"
    case "$offset" in ''|*[!0-9]*) offset=0 ;; esac
  fi
  [ "$size" -ge "$offset" ] || { offset=0; pending=""; }
  [ "$size" -gt "$offset" ] || { [ ! -f "$state" ] || touch "$state"; return 0; }
  grep -qF 'Fresh start: write your handoff' "$transcript" && rotating=true
  [ -z "$(tail -c 1 "$transcript")" ] || partial=$(( $(tail -n 1 "$transcript" | wc -c) ))
  while IFS=$'\t' read -r kind key evidence rest; do
    case "$kind" in
      S) anomaly_report_refusals_clear "$transcript" ;;
      E) anomaly_raise agent-error "$key" "$project" "$evidence" each ;;
      P) pending_next+="$key"$'\t'"$evidence"$'\t'"$rest"$'\n' ;;
    esac
  done < <(tail -c $((size - offset)) "$transcript" | grep -E '"name":"Bash"|"tool_use_id"' | anomaly_agent_scan "$transcript" "$pending" "$rotating")
  { echo $((size - partial)); printf '%s' "$pending_next"; } | state_write "$state"
  return 0
}

# The transcript lines on stdin, $1 an epoch: `tokens<TAB>calls<TAB>role<TAB>cwd` of the calls since then, nothing
# without any. A streamed answer is several lines with one message id: the one with the most output tokens counts.
anomaly_token_burn_hour() {
  jq -Rrn --argjson since "$1" '
    [inputs | fromjson? | objects
      | select(.type == "assistant" and (.message.usage | type) == "object" and (.timestamp | type) == "string")
      | select((.timestamp | sub("\\.[0-9]+"; "") | fromdateiso8601?) >= $since)
      | {id: (.message.id // .uuid), out: (.message.usage.output_tokens // 0), cwd: (.cwd // ""),
         total: (.message.usage | (.input_tokens // 0) + (.output_tokens // 0) + (.cache_creation_input_tokens // 0))}]
    | group_by(.id) | map(max_by(.out)) | select(length > 0)
    | [(map(.total) | add), length, (.[0].cwd | if contains("/worktrees/") then "worktree" else "checkout" end), .[0].cwd] | @tsv'
}

# Where the last hour of TRANSCRIPT starts, as far as the ticks saw it: token-burn-<session>.tsv
# keeps `epoch<TAB>size` at each tick for an hour and a bit, and the read starts at the size of the
# newest tick at least an hour old (0 until there is one). Prints the offset.
anomaly_token_burn_from() {
  local transcript="$1" session file now size
  session="${transcript##*/}"; session="${session%.jsonl}"
  file=$(state_file "token-burn-${session//[^A-Za-z0-9]/_}.tsv")
  now=$(anomaly_now); size=$(( $(wc -c < "$transcript") ))
  { awk -F'\t' -v since=$(( now - 4000 )) '$1 >= since' "$file" 2>/dev/null; printf '%s\t%s\n' "$now" "$size"; } | state_write "$file"
  awk -F'\t' -v hour=$(( now - 3600 )) -v size="$size" '$1 <= hour && $2 <= size { from = $2 } END { print from + 0 }' "$file"
}

# The offsets kept for transcripts no tick has seen for a week (#620): their agents are gone.
anomaly_offsets_forget() {
  find "$(dirname "$(state_file x)")" -maxdepth 1 \( -name 'agent-errors-*.tsv' -o -name 'token-burn-*.tsv' \) -mtime +7 -exec rm -f {} + 2>/dev/null
  return 0
}

anomaly_token_burn() {
  local project transcript tokens calls role cwd session hour_max calls_max from
  hour_max=5000000; calls_max=300
  while IFS=$'\t' read -r project transcript; do
    [ -f "$transcript" ] && [ -n "$(find "$transcript" -mmin -60 2>/dev/null)" ] || continue
    from=$(anomaly_token_burn_from "$transcript")
    IFS=$'\t' read -r tokens calls role cwd < <(tail -c +$(( from + 1 )) "$transcript" | grep '"usage":' | anomaly_token_burn_hour $(( $(anomaly_now) - 3600 )))
    [ -n "$tokens" ] || continue
    [ "$tokens" -gt "$hour_max" ] || [ "$calls" -gt "$calls_max" ] || continue
    session="${transcript##*/}"; session="${session%.jsonl}"
    printf '%s\t%s\t%s tokens, %s calls in the last hour, %s (%s)\n' "$session" "$project" "$tokens" "$calls" "$cwd" "$role"
  done < <(anomaly_transcripts_given "$@") | anomaly_settle token-burn
}

anomaly_agent_errors() {
  local project transcript
  while IFS=$'\t' read -r project transcript; do
    [ -f "$transcript" ] || continue
    anomaly_agent_errors_in "$project" "$transcript"
  done < <(anomaly_transcripts_given "$@")
}

# The agents' transcripts the pass found once ($1, anomaly_agent_transcripts' lines), found now without it.
anomaly_transcripts_given() {
  if [ $# -gt 0 ]; then [ -z "$1" ] || printf '%s\n' "$1"
  else anomaly_agent_transcripts; fi
}

anomaly_relays_file() { state_file anomaly-relays.tsv; }

# Where an anomaly's issue lives: `omac` (omac_repo) for a defect of omac itself, `project` (the
# repository of the project it was seen in) for what the project or its machine caused.
anomaly_home() {
  case "$1" in
    agent-error|agentless|session-cwd|orchestrator-twice|orchestrator-down|watch-gap|worker-timeout|pool-burst|github-gap|loop-merged|batch-stalled|cleanup-live) echo omac ;;
    *) echo project ;;
  esac
}

# The main checkout whose GitHub repository is REPO (owner/name), none when no project is it.
anomaly_repo_root() {
  local root
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    [ "$(github_repo "$root")" = "$1" ] && { printf '%s' "$root"; return 0; }
  done < <(project_paths)
  return 1
}

# The main checkout an anomaly without a project goes to: omac's own when an orchestrator runs
# there, else the first project that has one. AGENTS: sess_agents' lines.
anomaly_orchestrator_root() {
  local own root
  own=$(project_realpath "$OMAC_HOME")
  if orchestrator_running "$own" "$1"; then printf '%s' "$own"; return 0; fi
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    orchestrator_running "$root" "$1" && { printf '%s' "$root"; return 0; }
  done < <(project_paths)
  printf '%s' "$own"
}

# The main checkout an anomaly belongs to: its key when that is one (base-ci, orchestrator-twice),
# else the one of the project named PROJECT, else the one of an orchestrator that runs (watch-gap
# has no project). AGENTS: sess_agents' lines.
anomaly_project_root() {
  local project="$1" key="$2" agents="$3" root
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    [ "$root" = "$key" ] && { printf '%s' "$root"; return 0; }
  done < <(project_paths)
  if [ "$project" = - ]; then anomaly_orchestrator_root "$agents"; return 0; fi
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    [ "$( project_load "$root"; printf '%s' "$PROJECT_LABEL" )" = "$project" ] && { printf '%s' "$root"; return 0; }
  done < <(project_paths)
  return 1
}

anomaly_issue_open() {
  awk -F'\t' -v root="$1" -v number="$2" '
    NR == 1 { for (i = 1; i <= NF; i++) column[$i] = i; next }
    $(column["root"]) == root && $(column["number"]) == number { found = 1 }
    END { exit !found }
  ' <(state_rows backlog) 2>/dev/null
}

# ROOT NUMBER [REPO]: the issue of REPO when given, else of ROOT's own repository.
anomaly_issue_state() {
  if [ -n "${3:-}" ]; then gh issue view "$2" --repo "$3" --json state --jq .state 2>/dev/null
  else (cd "$1" && gh issue view "$2" --json state --jq .state) 2>/dev/null; fi
}

# ROOT REF, REF being N (an issue of ROOT's repository) or OWNER/REPO#N. Closed for sure:
# backlog.tsv only lists an issue made a minute ago once it is read again, so a number
# missing from it is asked to GitHub.
anomaly_issue_closed() {
  local root="$1" ref="$2" repo="" number backlog_root
  number="${ref##*#}"; backlog_root="$root"
  case "$ref" in
    *#*) repo="${ref%#*}"; backlog_root=$(anomaly_repo_root "$repo") || backlog_root="" ;;
  esac
  [ -z "$backlog_root" ] || ! anomaly_issue_open "$backlog_root" "$number" || return 1
  [ "$(anomaly_issue_state "$root" "$number" "$repo")" = CLOSED ]
}

anomaly_relays_today() {
  awk -F'\t' -v root="$1" -v since="$(( $(anomaly_now) - 86400 ))" '$1 > since && $2 == root { count++ } END { print count + 0 }' < <(cat "$(anomaly_relays_file)" 2>/dev/null)
}

anomaly_relays_note() {
  local file now; file=$(anomaly_relays_file); now=$(anomaly_now)
  { awk -F'\t' -v since="$(( now - ANOMALY_RELAYS_KEEP_SECONDS ))" '$1 > since' < <(cat "$file" 2>/dev/null)
    printf '%s\t%s\t%s\t%s%s\n' "$now" "$1" "$2" "$3" "${4:+$'\t'$4}"; } | state_write "$file"
}

# The failed attempts to relay KIND KEY to ROOT since the last one sent, and the last one's time.
anomaly_relay_failures() {
  awk -F'\t' -v root="$1" -v kind="$2" -v key="$3" '
    $2 == root && $3 == kind && $4 == key { if ($5 == "failed") { n++; last = $1 } else n = 0 }
    END { print n + 0, last + 0 }' < <(cat "$(anomaly_relays_file)" 2>/dev/null)
}

# True while that relay waits after failed attempts: 5 min after the first, twice as long
# after each next one, 6 h at most.
anomaly_relay_waits() {
  local failures last wait=300
  read -r failures last < <(anomaly_relay_failures "$1" "$2" "$3")
  [ "$failures" -gt 0 ] || return 1
  while [ "$failures" -gt 1 ] && [ "$wait" -lt 21600 ]; do wait=$((wait * 2)); failures=$((failures - 1)); done
  [ "$wait" -le 21600 ] || wait=21600
  [ $(( $(anomaly_now) - last )) -lt "$wait" ]
}

# The orchestrator of ROOT, among AGENTS, waits on you: a relay would only be refused.
anomaly_orchestrator_waits() {
  local found
  found=$(awk -F'\t' -v p="$1" '$3 == p { print ($6 != "" ? $6 : $2) "\t" $1; exit }' <<< "$2")
  [ -n "$found" ] && sess_waits_on_you "${found%%$'\t'*}" "${found#*$'\t'}"
}

anomaly_set_status() {
  local rows
  state_has anomalies || return 1
  rows=$(ANOMALY_KIND="$1" ANOMALY_KEY="$2" ANOMALY_STATUS="$3" \
    awk -F'\t' -v OFS='\t' '
      $1 == ENVIRON["ANOMALY_KIND"] && $2 == ENVIRON["ANOMALY_KEY"] { $8 = ENVIRON["ANOMALY_STATUS"]; found = 1 }
      { print }
      END { exit !found }
    ' <(state_rows anomalies)) || return 1
  printf '%s\n' "$rows" | state_put anomalies
  return 0
}

# SINCE: the epoch this tick began at: an ignored or linked anomaly is only relayed when the
# rule was found violated again in it. AGENTS: sess_agents' lines.
anomaly_relay() {
  local since="$1" agents="$2" kind key project status evidence root repo_line omac_home_repo
  omac_home_repo=$(omac_repo)
  while IFS=$'\t' read -r kind key project status evidence; do
    [ -n "$key" ] || continue
    root=$(anomaly_project_root "$project" "$key" "$agents") || continue
    case "$status" in
      issue:*) anomaly_issue_closed "$root" "${status#issue:}" || continue ;;
    esac
    [ "$(anomaly_relays_today "$root")" -lt "${ANOMALY_MAX_DAY:-3}" ] || continue
    orchestrator_running "$root" "$agents" || orchestrator_wake_asleep "$root" || true
    orchestrator_running "$root" "$agents" && ! orchestrator_restarting "$root" || continue
    anomaly_relay_waits "$root" "$kind" "$key" && continue
    anomaly_orchestrator_waits "$root" "$agents" && continue
    repo_line=""
    if [ "$(anomaly_home "$kind")" = omac ] && [ "$(github_repo "$root")" != "$omac_home_repo" ]; then repo_line="Repo: $omac_home_repo"; fi
    sess_agent_send "$root" "[omac] $(prompt_render anomaly-relay "kind=$kind" "key=$key" "repo=$repo_line" "evidence=$evidence" | awk 'NF')" prompt stay >/dev/null 2>&1 \
      || { anomaly_relays_note "$root" "$kind" "$key" failed; continue; }
    anomaly_relays_note "$root" "$kind" "$key"
    anomaly_set_status "$kind" "$key" relayed
  done < <(
    ANOMALY_NOW=$(anomaly_now) ANOMALY_SINCE="$since" ANOMALY_AFTER=600 \
      awk -F'\t' -v OFS='\t' '
        NR == 1 { next }
        {
          due = 0
          if ($8 == "open") due = (ENVIRON["ANOMALY_NOW"] - $4 >= ENVIRON["ANOMALY_AFTER"] || $6 >= 3)
          else if ($8 ~ /^ignored:/) due = (substr($8, index($8, ":") + 1) <= ENVIRON["ANOMALY_NOW"] && $5 >= ENVIRON["ANOMALY_SINCE"])
          else if ($8 ~ /^issue:/) due = ($5 >= ENVIRON["ANOMALY_SINCE"])
          if ($1 == "worker-timeout" && $7 ~ /memory pressure 4([ ,]|$)/) due = 0
          if (due) print $1, $2, $3, $8, $7
        }
      ' <(state_rows anomalies) 2>/dev/null
  )
}

anomaly_tick() {
  local since transcripts; since=$(anomaly_now)
  anomaly_front_tailnet
  anomaly_orchestrator_twice "$1"
  anomaly_task_orchestrator
  anomaly_orchestrator_down "$1"
  anomaly_agentless
  anomaly_session_cwd
  anomaly_session_closed
  anomaly_loop_merged
  anomaly_batch_stalled
  anomaly_cleanup_live
  anomaly_base_ci
  anomaly_watch_gap
  anomaly_worker_timeout
  anomaly_pool_burst
  anomaly_account_signed_out
  transcripts=$(anomaly_agent_transcripts)
  anomaly_agent_errors "$transcripts"
  anomaly_token_burn "$transcripts"
  anomaly_github_gap
  anomaly_relay "$since" "$1"
}

# In the background, under a lock: a front that does not answer takes check_http up to
# 15 s, which must never hold a pass of omac watch, nor two ticks overlap.
anomaly_tick_detached() {
  local lock; lock=$(state_file anomaly.lock)
  (
    trap '' HUP
    lock_take "$lock" 0 600 || exit 0
    trap 'lock_drop "$lock"' EXIT
    anomaly_tick "$1"
  ) >/dev/null 2>&1 </dev/null &
  [ -z "${OMAC_TICK_USAGE:-}" ] || wait $!
}

anomalies_usage() {
  echo "Usage: omac anomalies [--all] | link KIND KEY N|OWNER/REPO#N | ignore KIND KEY [--days D] | redact" >&2
  return 2
}

# Under the lock of the tick, which may rewrite the file for several seconds: an answer
# written meanwhile would be written over.
anomalies_set() {
  local lock rc; lock=$(state_file anomaly.lock)
  lock_take "$lock" 30 600 || { echo "omac anomalies: the watch is busy, try again" >&2; return 1; }
  anomaly_set_status "$1" "$2" "$3"; rc=$?
  lock_drop "$lock"
  [ "$rc" -eq 0 ] || echo "omac anomalies: no anomaly $1 $2" >&2
  return "$rc"
}

# omac anomalies [--all]: the open ones (relayed too), or every row; link and ignore
# are how the orchestrator answers an anomaly it was sent.
cmd_anomalies() {
  local all=0 days=7
  case "${1:-}" in
    "") ;;
    --all) all=1 ;;
    link)
      [ $# -eq 4 ] && [[ "$4" =~ ^([0-9]+|[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[0-9]+)$ ]] || { anomalies_usage; return; }
      anomalies_set "$2" "$3" "issue:$4"; return ;;
    redact) redact; return ;;
    ignore)
      [ $# -ge 3 ] || { anomalies_usage; return; }
      if [ $# -eq 5 ] && [ "$4" = --days ] && [[ "$5" =~ ^[0-9]+$ ]]; then days="$5"
      elif [ $# -ne 3 ]; then anomalies_usage; return; fi
      anomalies_set "$2" "$3" "ignored:$(( $(anomaly_now) + days * 86400 ))"; return ;;
    *) anomalies_usage; return ;;
  esac
  state_rows anomalies | awk -F'\t' -v all="$all" 'NR > 1 && (all == 1 || $8 == "open" || $8 == "relayed")'
}
