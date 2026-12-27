# shellcheck shell=bash
# omac — `omac loop`: several issues run on their own, from start to merge. Sourced by bin/omac.
#
# `omac loop start 1 2 3 --parallel 2 [--merge]` queues issues of a project;
# the Core's pass (packages/code/core/loopPass.ts, the scheduler's `loop` worker) walks each one through the same steps, from
# what tasks.tsv already says of its worktree (packages/code/lib/state.sh): start, agent done,
# review (an ephemeral reviewer, or you, on the card), origin/main merged in, ship,
# CI, merge, then the main checkout pulled, the project's checks run, OMAC
# restarted when it is the project, the worktree cleaned and the next issue
# started. The loop starts, ships, merges and sends the agent the CI log or the
# conflict; it never answers an agent: a question, a permission prompt, a plan
# to approve, a conflict it could not fix, CI red twice or a failed pull is
# "needs you". It sends nothing to a blocked agent (sess_agent_send refuses).
# Design: docs/COCKPIT.md.
#
# The loop, a domain of omac.db (state_rows loop), one row per issue (read by name, "-" for empty):
#   project root number title
#   step      queued working review qa fixing shipped ready merged done needs
#   need      for needs, why: question prompt setup stack report tests nocommit start ship
#             conflict ci merge pull checks row stalled qa; in an autopilot project (merge=auto) also
#             review (the reviewer sent it back OMAC_AUTOPILOT_REVIEW_TRIES times), hold (the reviewer
#             flagged a risk), base (the PR does not target the project's base), sensitive (the diff
#             touches an OMAC_AUTOPILOT_HOLD path) and nochecks (the PR has no CI check); hold also
#             for any row; for fixing, where it returns: ship
#   path pr fixes since   its worktree, its PR, the CI reds sent back, when it
#                         entered its step (an agent's done counts only after)
#   parallel merge stopped   as given at start: agents at once, merge when green (1; auto in a
#                         project in autopilot, #959: merged under the hard stops above),
#                         1 once stopped (nothing new starts)
#   notified  what was said once, comma-separated (took-over: the user wrote to the agent, the autopilot no longer merges, #1068; recap: the autopilot's recap of the merge was written, #960)
#   back      the step a needs returns to when its agent works again
#   name      the loop's name (--name at start; the project's label by default)
#   profile   auto (as many as parallel says), serial (one development at a time, the next
#             starts when the previous is ready to merge: "released" in notified), dependent
#             (the next starts once the previous is merged, pulled and checked)
#   review    ai (a reviewer reads each task) or off (a task goes from its report to ship)
#   wait      what the row waits for when it does not move, as packages/code/core/loop.ts says it (ci, github,
#             agent, review, qa, checks, slot, usage, you), "-" otherwise
#   qa        on (a task whose review passed is tested on its worktree before ship) or off
#   agent mode env   what each issue starts with (--agent, --mode, --env); "-": what Start would preselect

LOOP_HEADER=$'project\troot\tnumber\ttitle\tstep\tneed\tpath\tpr\tfixes\tsince\tparallel\tmerge\tstopped\tnotified\tback\tname\tprofile\treview\twait\tqa\tagent\tmode\tenv'

loop_lock() { state_file loop.lock; }
# QA runs at once across loops (LOOP_QA_MAX_RUNNING_DEFAULT), the frugality of a model run on a whole environment.
LOOP_QA_MAX_RUNNING_DEFAULT=1
# A tick stuck this long (seconds) loses loop.lock, so the loop never stays blocked.
LOOP_LOCK_AGE=900

loop_locked() {
  local lock rc=0; lock=$(loop_lock)
  lock_take "$lock" 30 "$LOOP_LOCK_AGE" || { echo "The loop is busy, try again"; return 1; }
  "$@" || rc=$?
  lock_drop "$lock"
  return "$rc"
}
loop_now() { date +%s; }

loop_rows() { state_rows loop | tail -n +2; }

# loop_get ROOT NUMBER FIELD
loop_get() {
  awk -F'\t' -v root="$1" -v number="$2" -v field="$3" '
    NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
    $c["root"] == root && $c["number"] == number { print $c[field]; exit }' <(state_rows loop) 2>/dev/null
}

# loop_works_at PATH: a loop task's agent works in the worktree at PATH (its step working or
# fixing), where the loop reads its report to move on.
loop_works_at() {
  awk -F'\t' -v path="$1" '
    NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
    $c["path"] == path && ($c["step"] == "working" || $c["step"] == "fixing") { found = 1; exit }
    END { exit !found }' <(state_rows loop) 2>/dev/null
}

# loop_update ROOT NUMBER FIELD VALUE [FIELD VALUE…]
loop_update() {
  local root="$1" number="$2" sets=""; shift 2
  while [ $# -gt 1 ]; do sets="$sets$1"$'\x1f'"$2"$'\x1e'; shift 2; done
  S_SETS="$sets" awk -F'\t' -v OFS='\t' -v root="$root" -v number="$number" '
    NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; n = split(ENVIRON["S_SETS"], P, "\036"); print; next }
    $c["root"] == root && $c["number"] == number {
      for (j = 1; j < n; j++) { split(P[j], kv, "\037"); if (!(kv[1] in c)) continue; v = kv[2]; gsub(/[\t\n\r]/, " ", v); if (v == "") v = "-"; $c[kv[1]] = v }
    }
    { print }' <(state_rows loop) 2>/dev/null | state_put loop
}

# The row with this worktree: `root<TAB>number`.
loop_find_path() {
  awk -F'\t' -v path="$1" 'NR > 1 && $7 == path { print $2 "\t" $3; exit }' <(state_rows loop) 2>/dev/null
}

# What the cockpit knows of the issue's worktree: loop_task ROOT NUMBER COLUMN, the row's own
# worktree (its path) first, else the issue's (packages/code/core/loop.ts picks the same).
loop_task() {
  local path
  path=$(loop_get "$1" "$2" path 2>/dev/null)
  awk -F'\t' -v root="$1" -v number="$2" -v path="${path:--}" -v field="$3" '
    NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; ok = (field in c); next }
    !ok || $c["main"] == "1" { next }
    path != "-" && $c["path"] == path { print $c[field]; found = 1; exit }
    $c["root"] == root && $c["issue"] == number { if (!kept) { kept = 1; value = $c[field] } }
    END { if (!found && kept) { print value; found = 1 }; exit !found }' <(state_rows tasks) 2>/dev/null
}

loop_said() { loop_get "$1" "$2" notified | tr ',' '\n' | grep -qx "$3"; }
loop_say() {
  local list; list=$(loop_get "$1" "$2" notified)
  [ "$list" = - ] && list=""
  loop_update "$1" "$2" notified "${list:+$list,}$3"
}
loop_forget() {
  local list; list=$(loop_get "$1" "$2" notified | tr ',' '\n' | grep -vx "$3" | paste -sd, -)
  loop_update "$1" "$2" notified "$list"
}

# ── What the loop does (the tests replace these) ────────────────────────────

# Work back to the worktree's agent, never to one waiting on you. What the loop
# says is omac's ([omac], transcript_parse), not the user's.
loop_do_feedback() {
  local found
  found=$(sess_agent_at "$1")
  [ "${found#*$'\t'}" = blocked ] && return 1
  ( export OMAC_BOARD=1 OMAC_STAY=1; board_feedback "$1" "${2:+[omac] $2}" ) >/dev/null 2>&1
}

# ── Autopilot (#959) ────────────────────────────────────────────────────────
# A task started in autopilot (#1121, #1128: the Start's switch or a loop's autopilot, off by default) is in its loop, merged when
# everything is green, under hard stops no setting lifts: a PR that does not target the project's
# base, a diff on a sensitive path, a risk the reviewer flagged, a PR without any CI check.

# loop_autopilot_enroll ROOT NUMBER TITLE PATH [AUTO]: a task just started in autopilot (AUTO on; empty or off, nothing) gets its
# row, working, so that the loop takes it to the merge. A row of the issue still running (a loop start)
# is left as it is; the other rows of the project are never touched.
loop_autopilot_enroll() {
  local step
  [ "${5:-}" = on ] || return 0
  step=$(loop_get "$1" "$2" step)
  case "$step" in ''|done) ;; *) return 0 ;; esac
  loop_locked loop_enroll_locked "$1" "$2" "$3" "$4" working - auto
}

# loop_batch_enroll ROOT NUMBER TITLE PATH: the batch whose single PR just opened (docs/BATCH.md § 3, batch-review on) gets
# the row of its primary NUMBER, queued with need review, merge by you: decide adopts its task (no start) at the loop's review,
# then takes it through the QA and the merge as a task of the loop. A row of the issue still running is left as it is; the other rows of
# the project are never touched (loop_enqueue would rewrite their settings and drop a stopped loop). 0 enrolled, 2 already in.
loop_batch_enroll() {
  case "$(loop_get "$1" "$2" step)" in ''|done) ;; *) return 2 ;; esac
  loop_locked loop_enroll_locked "$1" "$2" "$3" "$4" queued review 0
}

# loop_enroll_locked ROOT NUMBER TITLE PATH STEP NEED MERGE: the row of NUMBER added at STEP, the project's parallel and QA.
loop_enroll_locked() {
  local root="$1" number="$2" title="$3" path="$4" step="$5" need="$6" merge="$7" label parallel qa
  label=$(basename "$root")
  state_has loop || printf '%s\n' "$LOOP_HEADER" | state_put loop
  loop_add_columns
  case "$(loop_get "$root" "$number" step)" in ''|done) ;; *) return 0 ;; esac
  [ -z "$(loop_get "$root" "$number" step)" ] || loop_remove "$root" "$number"
  parallel=$(loop_rows | awk -F'\t' -v r="$root" '$2 == r { print $11; exit }')
  case "$parallel" in ''|-|0|*[!0-9]*) parallel="${OMAC_MAX_AGENTS:-2}"; case "$parallel" in ''|0|*[!0-9]*) parallel=2 ;; esac ;; esac
  qa=$( project_load "$root" >/dev/null 2>&1; loop_qa_default )
  { state_rows loop
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t-\t0\t%s\t%s\t%s\t0\t-\t-\t%s\tauto\tai\t-\t%s\t-\t-\t-\n' \
      "$label" "$root" "$number" "$(printf '%s' "${title:--}" | tr '\t\n' '  ')" "$step" "$need" "${path:--}" "$(loop_now)" "$parallel" "$merge" "$label" "$qa"
  } | state_put loop
}

loop_gate_why_file() { state_file "loop-gate-$(state_slug "$1")-$2.why"; }
loop_review_why_file() { state_file "loop-review-$(state_slug "$1")-$2.why"; }

# The project's base branch now (omac.base), without origin/.
loop_project_base() { local base; base=$( project_load "$1" >/dev/null 2>&1; project_base "$1" ); printf '%s' "${base#origin/}"; }

# The branch PR $2 targets, read from GitHub now.
loop_pr_base() { ( cd "$1" && gh pr view "$2" --json baseRefName --jq .baseRefName 2>/dev/null ); }

# The files the task changes against BASE, one per line.
loop_diff_files() { git -C "$1" diff --name-only "origin/$2...HEAD" 2>/dev/null; }

# The globs a diff may not touch: OMAC_AUTOPILOT_HOLD when it is set (its default is the Core's, AUTOPILOT_HOLD_DEFAULT in
# packages/base/core/settings.ts: loop_projects_json says holdDefault), then the project's .omac-hold (one per line, read
# from its main checkout, so that a PR cannot lighten it).
loop_hold_globs() {
  [ -z "${OMAC_AUTOPILOT_HOLD+set}" ] || ( set -f; printf '%s\n' $OMAC_AUTOPILOT_HOLD )
  grep -vE '^[[:space:]]*(#|$)' "$1/.omac-hold" 2>/dev/null
  return 0
}

# The branch of PATH is among the PRs GitHub reports merged (not merely closed): the Core's rule
# (packages/code/core/prMerged.ts), on its prs table.
loop_do_merged() {
  core_node prMerged.ts "$(state_file omac.db)" "$1" "$(git -C "$2" rev-parse --abbrev-ref HEAD 2>/dev/null)" "$(git -C "$2" rev-parse HEAD 2>/dev/null)"
}

# The recap of a task about to be cleaned, whatever way it goes (#1027): the Done box's card, kept by packages/code/core/recap.ts
# before its worktree, its proof folder and its transcript's pin go. $1 the worktree, $2 how it ends (merged, closed,
# discarded, cleaned; empty: read from the PR caches). A task that is no issue's (no N- branch) has one under the number
# of its merged PR (number 0: recap.ts finds it), none without.
# Never stops the clean up: a recap that could not be kept is a missing card, not a task kept.
recap_keep() {
  local path="$1" outcome="${2:-}" state number found kind file
  number=0
  [[ "$PROJECT_BRANCH" =~ ^([0-9]+)- ]] && number="${BASH_REMATCH[1]}"
  state=$(state_dir)
  found=$(transcript_find "$path" 2>/dev/null)
  kind="${found%%$'\t'*}"; file="${found#*$'\t'}"
  case "$kind" in claude|codex) ;; *) kind=""; file="" ;; esac
  core_node "$OMAC_HOME/packages/code/core/recap.ts" "$state" keep "$PROJECT_ROOT" "$number" "$PROJECT_LABEL" "$path" "$(proof_dir "$path")" "$PROJECT_BRANCH" "$outcome" "$kind" "$file" >/dev/null 2>&1 || true
  return 0
}

# The Done box's cards seen more than 30 days ago go, with their transcript and captures.
recap_purge() {
  core_node "$OMAC_HOME/packages/code/core/recap.ts" "$(state_dir)" purge 30 >/dev/null 2>&1 || true
}

# Once a day, the captures of finished tasks (unknown to omac's state, worker's included) unchanged for OMAC_ARTIFACT_CAPTURES_DAYS days go (#1735,
# packages/conversation/core/artifacts.ts purgeCaptures); the count and the room freed go to the maintenance log.
artifact_captures_purge() {
  local days="${OMAC_ARTIFACT_CAPTURES_DAYS:-7}" stamp now last freed
  case "$days" in ''|*[!0-9]*|0) return 0 ;; esac
  stamp=$(state_file artifacts-purged); now=$(date +%s); last=$(cat "$stamp" 2>/dev/null)
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  [ $((now - last)) -ge 86400 ] || return 0
  freed=$(core_node "$OMAC_HOME/packages/conversation/core/artifacts.ts" "$(state_dir)" purge-captures "$days" 2>/dev/null) || return 0
  printf '%s\n' "$now" > "$stamp"
  echo "artifacts: ${freed%% *} captures of finished tasks older than $days days removed, ${freed#* } bytes freed"
}

# Why the main checkout was not pulled after a merge, kept by the Core's pass (packages/code/core/loopPass.ts) for the "needs you" note.
loop_pull_why_file() { state_file "loop-pull-$(state_slug "$1").why"; }

# What a project declares as its checks, one command per line: PROJECT_CHECKS in
# its settings, else .omac-checks at the root of its checkout.
loop_checks() {
  ( project_load "$1"
    if [ -n "$PROJECT_CHECKS" ]; then printf '%s\n' "$PROJECT_CHECKS"
    else grep -vE '^[[:space:]]*(#|$)' "$1/.omac-checks" 2>/dev/null; fi )
}

loop_checks_file() { state_file "loop-checks-$(printf '%s-%s' "${1#/}" "$2" | tr '/:' '--').$3"; }

loop_is_omac() { [ "$(project_realpath "$1")" = "$(project_realpath "$OMAC_HOME")" ]; }

# The review of a task is never typed into the orchestrator's long conversation: an ephemeral
# `claude -p` gets one dossier (loop-review prompt) and ends with `omac loop approve` or
# `omac loop feedback`. 0 started, 1 no Claude to run it, or no checkout of the task to review. A task a worker runs
# (remote-tasks), whose worktree is not here, is reviewed in a temporary worktree of the branch it pushed, removed after.
loop_do_review() {
  local root="$1" number="$2" path="$3" pidfile dossier checkout="$3" branch=""
  [ -n "${OMAC_REVIEW_CMD:-}" ] || command -v claude >/dev/null 2>&1 || return 1
  if [ ! -d "$path" ]; then
    branch=$(loop_review_remote_branch "$path") || return 1
    checkout=$(loop_review_checkout_add "$root" "$branch") || return 1
  fi
  dossier=$(loop_review_dossier "$root" "$number" "$path" "$checkout" "$branch") \
    || { loop_review_checkout_drop "$root" "$path" "$checkout"; return 1; }
  pidfile=$(loop_checks_file "$root" "$number" review.pid)
  (
    trap '' HUP
    trap 'loop_review_checkout_drop "$root" "$path" "$checkout"' EXIT
    trap 'exit 143' TERM
    loop_review_run "$root" "$number" "$path" "$dossier" "$checkout"
  ) >/dev/null 2>&1 </dev/null &
  echo "$!" > "$pidfile"
}

# The branch a worker pushed for the task at PATH (its remote-tasks row); 1 when PATH is not a task a worker runs.
loop_review_remote_branch() {
  local row branch
  row=$(state_remote_row "$1") || return 1
  IFS=$'\t' read -r _ _ branch _ <<< "$row"
  [ -n "$branch" ] && [ "$branch" != - ] || return 1
  printf '%s' "$branch"
}

# A temporary worktree of ROOT at BRANCH as origin has it, under the state folder: its path.
loop_review_checkout_add() {
  local root="$1" branch="$2" dir
  git -C "$root" fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch" >/dev/null 2>&1 || return 1
  dir=$(mktemp -d "$(state_file review-checkout.XXXXXX)") || return 1
  git -C "$root" worktree add -q --detach "$dir" "refs/remotes/origin/$branch" >/dev/null 2>&1 || { rm -rf "$dir"; return 1; }
  printf '%s' "$dir"
}

# loop_review_checkout_drop ROOT PATH CHECKOUT: the temporary worktree removed, when CHECKOUT is one (not PATH itself).
loop_review_checkout_drop() {
  [ "$3" != "$2" ] || return 0
  git -C "$1" worktree remove --force "$3" >/dev/null 2>&1 || rm -rf "$3"
  git -C "$1" worktree prune >/dev/null 2>&1
  return 0
}

# loop_review_dossier ROOT NUMBER PATH [CHECKOUT BRANCH]: git is read in CHECKOUT (PATH by default); the report, the
# commands and the contract are PATH's (a worker relays them here).
loop_review_dossier() {
  local root="$1" number="$2" path="$3" checkout="${4:-$3}" branch="${5:-}" commit report criteria
  criteria=$(qa_contract_core "$path" show 2>/dev/null)
  [ -n "$branch" ] || branch=$(git -C "$checkout" rev-parse --abbrev-ref HEAD 2>/dev/null)
  commit=$(git -C "$checkout" rev-parse --short HEAD 2>/dev/null)
  report=$(jq -r '"\(.status): \(.summary // "no summary"), tests " + (if .tests.ok == true then "passed" elif .tests.ok == false then "failed" else "not reported" end)' "$(proof_dir "$path")/report.json" 2>/dev/null) || report="no report"
  { prompt_render loop-review "number=$number" "title=$(loop_get "$root" "$number" title)" "path=$path" \
    "branch=${branch:--}" "commit=${commit:--}" "report=$report" "fixes=$(loop_get "$root" "$number" fixes)" \
    "diffstat=$(loop_do_diffstat "$checkout" "$branch")" "commands=$(command_journal_summary "$path")" "criteria=${criteria:-no agreed contract: judge the work by the issue title}"
    lessons_block "$root"
  }
}

loop_review_command() {
  local config_dir model models=() task="$1"
  config_dir=$(project_claude_dir "$1")
  model=$(modes_claude_model coder)
  [ -z "$model" ] || models=(--model "$model")
  if [ -n "${OMAC_REVIEW_CMD:-}" ]; then
    perl -e 'alarm 900; exec @ARGV' bash -c "$OMAC_REVIEW_CMD"
  else
    (
      claude_account_env "$config_dir"
      perl -e 'alarm 900; exec @ARGV' claude -p --output-format json \
        --no-session-persistence --strict-mcp-config --mcp-config "$(mcp_config review "$task")" --disable-slash-commands --max-turns 15 ${models[@]+"${models[@]}"} \
        --allowedTools "Read,Grep,Glob,Bash(git diff:*),Bash(git log:*),Bash(git show:*),mcp__omac"
    )
  fi
}

# One turn of the reviewer, journaled once with the tokens its JSON result reports; a review
# that ended without approving or sending back is left to the user.
loop_review_run() {
  local root="$1" number="$2" path="$3" dossier="$4" checkout="${5:-$3}" project result input output
  project=$(loop_get "$root" "$number" project)
  result=$(cd "$checkout" && printf '%s' "$dossier" | loop_review_command "$path" 2>/dev/null)
  read -r input output < <(printf '%s' "$result" | jq -r '(.usage // {}) | [((.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)), (.output_tokens // 0)] | @tsv' 2>/dev/null)
  intervention_add "$project" "$number" loop-review reviewer "${input:-0}" "${output:-0}"
  rm -f "$(loop_checks_file "$root" "$number" review.pid)"
  if [ "$(loop_get "$root" "$number" step)" = review ]; then
    loop_locked loop_say "$root" "$number" review-done >/dev/null
    notify "$project #$number" "$(omac_text loop.note.review)" "agent|$path" done
  fi
  return 0
}

loop_qa_why_file() { state_file "loop-qa-$(state_slug "$1")-$2.why"; }

# QA runs still running, whoever started them: the loops' (their pid files, written before the run is detached), then
# each run's own (qa_pid_file, the cockpit's Run QA included) that is not one of those nor started by one.
loop_qa_running() {
  local file pid parent loops="" count=0
  for file in "$(state_file loop-checks-)"*.qa.pid; do
    pid_is "$file" '*omac*' || continue
    loops="$loops $(cat "$file")"; count=$((count + 1))
  done
  for file in "$(state_file qa-)"*.pid; do
    pid_is "$file" '*omac*' || continue
    pid=$(cat "$file"); parent=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
    case " $loops " in *" $pid "*|*" ${parent:--} "*) continue ;; esac
    count=$((count + 1))
  done
  echo "$count"
}

# The QA of a task whose review passed: `omac qa run`, detached, on its worktree. 0 started, 3 too many QA runs at
# once (LOOP_QA_MAX_RUNNING_DEFAULT), 1 it cannot start (its reason is kept for the "needs you" note). A run that ends
# without a verdict is told as ignore, so a route is always stored. A run already going on the worktree (the cockpit's
# Run QA) is adopted: its verdict is the step's, no second run is started.
loop_do_qa() {
  local root="$1" number="$2" path="$3" pidfile why started
  why=$(loop_qa_why_file "$root" "$number")
  [ -n "${OMAC_QA_CMD:-}" ] || command -v claude >/dev/null 2>&1 || { echo "there is no claude to run the QA agent" > "$why"; return 1; }
  pidfile=$(loop_checks_file "$root" "$number" qa.pid)
  pid_is "$pidfile" '*omac*' && return 0
  if pid_is "$(qa_pid_file "$path")" '*omac*'; then cp "$(qa_pid_file "$path")" "$pidfile"; return 0; fi
  [ "$(loop_qa_running)" -lt "${QA_MAX_RUNNING:-$LOOP_QA_MAX_RUNNING_DEFAULT}" ] || return 3
  started=$(date +%s)
  (
    trap '' HUP
    "$OMAC_HOME/bin/omac" qa run "$path" || qa_ignore "$path" "$started" "the QA run could not start"
    rm -f "$pidfile"
  ) >/dev/null 2>&1 </dev/null &
  echo "$!" > "$pidfile"
}

# A QA run whose process died before it ended: its pid file is dropped, so it can be run again.
loop_do_qa_lost() {
  qa_lost "$1" || return 1
  rm -f "$(qa_pid_file "$1")" "$(qa_secrets_file "$1")"
}

loop_do_diffstat() {
  local base
  base=$( project_load "$1"; project_base "$PROJECT_ROOT" "${2:-$PROJECT_BRANCH}" )
  git -C "$1" diff --stat "${base:-origin/main}...HEAD" 2>/dev/null | tail -20
}

loop_text() {
  case "$1" in
    queued) omac_text loop.step.queued ;; working) omac_text loop.step.working ;;
    review) omac_text loop.step.review ;; qa) omac_text loop.step.qa ;; fixing) omac_text loop.step.fixing ;;
    shipped) omac_text loop.step.shipped ;; ready) omac_text loop.step.ready ;;
    merged) omac_text loop.step.merged ;; done) omac_text loop.step.done ;;
    needs) omac_text loop.step.needs ;; *) printf '%s' "$1" ;;
  esac
}

# Why the last start of ROOT's issue N failed: the last line it said on stderr (the Core's refusal of a worker, #1201).
loop_start_why() {
  local code
  code=$(cat "$(loop_checks_file "$1" "$2" start.exit)" 2>/dev/null)
  case "$code" in ''|0|*[!0-9]*) return 0 ;; esac
  grep -v '^[[:space:]]*$' "$(loop_checks_file "$1" "$2" start.err)" 2>/dev/null | tail -n 1
}

loop_need_text() {
  local root="${2:-}" why
  case "$1" in
    review|hold) why=$(cat "$(loop_review_why_file "$root" "${3:-}")" 2>/dev/null) ;;
    start) why=$(loop_start_why "$root" "${3:-}") ;;
    base|sensitive) why=$(cat "$(loop_gate_why_file "$root" "${3:-}")" 2>/dev/null) ;;
    *) why="" ;;
  esac
  if [ -n "$root" ] && [ -n "$why" ]; then printf '%s: %s' "$(omac_text "loop.need.$1")" "$why"; return; fi
  if [ "$1" = pull ] && [ -n "$root" ] && why=$(cat "$(loop_pull_why_file "$root")" 2>/dev/null) && [ -n "$why" ]; then
    printf '%s: %s' "$(omac_text loop.need.pull)" "$why"; return
  fi
  if [ "$1" = qa ] && [ -n "$root" ] && why=$(cat "$(loop_qa_why_file "$root" "${3:-}")" 2>/dev/null) && [ -n "$why" ]; then
    printf '%s: %s' "$(omac_text loop.need.qa)" "$why"; return
  fi
  case "$1" in
    qa) omac_text loop.need.qa ;; question) omac_text loop.need.question ;; prompt) omac_text loop.need.prompt ;;
    setup) omac_text loop.need.setup ;; stack) omac_text loop.need.stack ;; report) omac_text loop.need.report ;;
    tests) omac_text loop.need.tests ;; nocommit) omac_text loop.need.nocommit ;; start) omac_text loop.need.start ;;
    ship) omac_text loop.need.ship ;; conflict) omac_text loop.need.conflict ;;
    closed) omac_text loop.need.closed ;; ci) omac_text loop.need.ci ;; merge) omac_text loop.need.merge ;;
    pull) omac_text loop.need.pull ;; checks) omac_text loop.need.checks ;;
    row) omac_text loop.need.row ;; stalled) omac_text loop.need.stalled ;;
    review) omac_text loop.need.review ;; hold) omac_text loop.need.hold ;; base) omac_text loop.need.base ;;
    sensitive) omac_text loop.need.sensitive ;; nochecks) omac_text loop.need.nochecks ;; ci_unknown) omac_text loop.need.ci_unknown ;;
    regressed) omac_text loop.need.regressed ;; unmerged) omac_text loop.need.unmerged ;; takeover) omac_text loop.need.takeover ;;
    *) printf '%s' "$1" ;;
  esac
}

loop_go() {
  local root="$1" number="$2" step="$3" need="${4:--}" path
  loop_update "$root" "$number" step "$step" need "$need" since "$(loop_now)" wait -
  [ "$step" = merged ] || return 0
  path=$(loop_get "$root" "$number" path)
  [ -z "$path" ] || [ "$path" = - ] || qa_outcome "$path" merged "$(case "$(loop_get "$root" "$number" merge)" in 1|auto) echo loop ;; *) echo user ;; esac)"
}

# Needs you: the card says why, told once (the Supervisor's escalation; the Core's pass does the same, packages/code/core/loopPass.ts).
loop_needs() {
  local root="$1" number="$2" cause="$3" step="$4" need="$5" back="-"
  case "$cause" in
    question|prompt|setup|report|tests|nocommit|stalled|row) back="$step/$need" ;;
    ship|ci|review|hold|takeover) back="head:$(loop_task "$root" "$number" head)" ;;
  esac
  loop_update "$root" "$number" step needs need "$cause" back "$back" since "$(loop_now)" wait -
  if ! loop_said "$root" "$number" "needs-$cause"; then
    loop_say "$root" "$number" "needs-$cause"
    loop_needs_told "$root" "$number" "$cause"
  fi
}

# What a row that needs you for CAUSE says: a card of To do (#1900), but for what the agent asks itself (its own point)
# or a held environment (its own card), only said on the desktop when the rule lets it.
loop_needs_told() {
  local root="$1" number="$2" cause="$3" project path message
  project=$(loop_get "$root" "$number" project)
  path=$(loop_get "$root" "$number" path)
  message=$(omac_text loop.note.needs "why=$(loop_need_text "$cause" "$root" "$number")")
  case "$cause" in
    question|prompt|setup|stack) notify "$project #$number" "$message" "agent|$path" blocked ;;
    *) user_card "omac-need@loop|$root#$number|$cause" "$root" "$(omac_text card.loop.why "project=$project" "number=$number")" \
         "$(loop_need_text "$cause" "$root" "$number")" "$project #$number" ;;
  esac
}

# The projects of the loop (ROOT…) as the Core's pass reads them: each one's issues file, whether its CI counts, its base
# branch, its checks (loop_checks), the globs an autopilot merge may not touch (loop_hold_globs) and whether it is OMAC
# itself; the autopilot's review tries, whether QA only rehearses (OMAC_QA_DRY_RUN) and this server's limit of agents
# (OMAC_MAX_AGENTS, 0 for none, #1203).
loop_projects_json() {
  local root records="" omac
  for root in "$@"; do
    if loop_is_omac "$root"; then omac=true; else omac=false; fi
    records="$records$root"$'\037'"$(issue_cache "$root")"$'\037'"$(project_ci "$root")"$'\037'"$(loop_project_base "$root")"$'\037'"$(loop_checks "$root")"$'\037'"$(loop_hold_globs "$root")"$'\037'"$omac"$'\036'
  done
  prim_done "$(jq -nc --arg records "$records" --arg tries "${OMAC_AUTOPILOT_REVIEW_TRIES:-2}" --arg dry "${OMAC_QA_DRY_RUN:-}" --arg max "${OMAC_MAX_AGENTS:-}" --arg holdset "${OMAC_AUTOPILOT_HOLD+set}" '
    def lines: split("\n") | map(select(. != ""));
    {projects: ($records | split("\u001e") | map(select(. != "") | split("\u001f")
       | {root: .[0], issues: .[1], ci: .[2], base: .[3], checks: (.[4] | lines), hold: (.[5] | lines), holdDefault: ($holdset == ""), omac: (.[6] == "true")})),
     reviewTries: (($tries | tonumber?) // 2), qaDryRun: ($dry != ""), maxAgents: (($max | tonumber?) // 0)}')"
}

# loop_pr_target_json ROOT PR [PATH BASE]: the branch PR targets, read from GitHub now ("" when it could not be read), and
# with PATH and BASE the files its worktree changes against BASE (the autopilot's gate, packages/code/core/loopPass.ts).
loop_pr_target_json() {
  local files=""
  [ -z "${3:-}" ] || files=$(loop_diff_files "$3" "$4")
  prim_done "$(jq -nc --arg target "$(loop_pr_base "$1" "$2")" --arg files "$files" '{target: $target, files: ($files | split("\n") | map(select(. != "")))}')"
}

# loop_pr_merged_json ROOT PATH PR: what a merged task left, for its handoff and its recap (packages/code/core/loopPass.ts): its branch,
# the commit of PR on ROOT's base ("" when not found) and the files that commit changed (git show --stat).
loop_pr_merged_json() {
  local branch commit="" stat=""
  branch=$(git -C "$2" rev-parse --abbrev-ref HEAD 2>/dev/null)
  [ "$3" = - ] || commit=$(git -C "$1" log -1 --format=%h --fixed-strings --grep="(#$3)" 2>/dev/null)
  [ -z "$commit" ] || stat=$(git -C "$1" show --stat --format= "$commit" 2>/dev/null | tail -15)
  prim_done "$(jq -nc --arg branch "$branch" --arg commit "$commit" --arg stat "$stat" '{branch: $branch, commit: $commit, stat: $stat}')"
}

# The pass of omac loop when the Core's scheduler does not run it (omac watch alone, a command without omac serve): the
# Core decides and acts (packages/code/core/loopPass.ts), asking the bash for its actions (prim_loop_do).
loop_tick() {
  state_has loop || return 0
  OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE="$(state_dir)" OMAC_SERVE_TOKEN_FILE="$(serve_token_file)" \
    core_node "$OMAC_HOME/packages/code/core/loopPass.ts" "$(loop_now)"
}

# ── Commands ────────────────────────────────────────────────────────────────

# loop_enqueue ROOT PARALLEL MERGE NAME PROFILE REVIEW QA AGENT MODE ENV NUMBER…: the issues queued (those already in
# the loop and not done are left as they are), the project's loop restarted.
loop_enqueue() { loop_locked loop_enqueue_locked "$@"; }

loop_enqueue_locked() {
  local root="$1" parallel="$2" merge="$3" name="$4" profile="$5" review="$6" qa="$7" agent="$8" mode="$9" env="${10}" number title label existing; shift 10
  label=$(basename "$root")
  state_has loop || printf '%s\n' "$LOOP_HEADER" | state_put loop
  loop_add_columns
  if loop_has_rows "$root" && ! loop_live "$root"; then loop_drop "$root"; fi
  for number in "$@"; do
    case "$number" in ''|*[!0-9]*) echo "not an issue number: $number"; return 1 ;; esac
    existing=$(loop_get "$root" "$number" step)
    if [ "$existing" = needs ]; then loop_retry_locked "$root" "$number" > /dev/null; continue; fi
    case "$existing" in ''|done) ;; *) continue ;; esac
    [ -n "$existing" ] && loop_remove "$root" "$number"
    title=$(issue_title "$number" 2>/dev/null | tr '\t' ' ' | tr -d '\n')
    { state_rows loop
      printf '%s\t%s\t%s\t%s\tqueued\t-\t-\t-\t0\t%s\t%s\t%s\t0\t-\t-\t%s\t%s\t%s\t-\t%s\t%s\t%s\t%s\n' \
        "$label" "$root" "$number" "${title:--}" "$(loop_now)" "$parallel" "$merge" "${name:-$label}" "$profile" "$review" "$qa" "${agent:--}" "${mode:--}" "${env:--}"
    } | state_put loop
  done
  loop_rows | awk -F'\t' -v r="$root" '$2 == r { print $3 }' | while read -r number; do
    loop_update "$root" "$number" stopped 0 parallel "$parallel" merge "$merge" name "${name:-$label}" profile "$profile" review "$review" qa "$qa" agent "${agent:--}" mode "${mode:--}" env "${env:--}"; loop_forget "$root" "$number" summary
  done
  return 0
}

# loop_live ROOT: a row of the project's loop is not done and not stopped.
loop_live() {
  loop_rows | awk -F'\t' -v r="$1" '$2 == r && $5 != "done" && $13 != 1 { found = 1 } END { exit !found }'
}

loop_has_rows() { loop_rows | awk -F'\t' -v r="$1" '$2 == r { found = 1 } END { exit !found }'; }

# loop_drop ROOT: the project's rows leave the loop, nothing else does.
loop_drop() {
  state_rows loop | awk -F'\t' -v root="$1" 'NR == 1 || $2 != root' | state_put loop
}

# A loop written before a column existed gets it: the name is the project, the profile auto, the review ai, the qa off.
loop_add_columns() {
  [ "$(state_rows loop | head -n 1)" = "$LOOP_HEADER" ] && return 0
  awk -F'\t' -v OFS='\t' -v want="$LOOP_HEADER" '
    BEGIN { n = split(want, W, "\t") }
    NR == 1 { have = NF; print want; next }
    { for (i = have + 1; i <= n; i++) $i = (W[i] == "name" ? ($1 == "" ? "-" : $1) : W[i] == "profile" ? "auto" : W[i] == "review" ? "ai" : W[i] == "qa" ? "off" : "-"); print }' <(state_rows loop) | state_put loop
}

loop_remove() {
  state_rows loop | awk -F'\t' -v root="$1" -v number="$2" 'NR == 1 || !($2 == root && $3 == number)' | state_put loop
}

# The issues Next lists for the project (board_next_domain), not started yet.
loop_next_numbers() {
  state_rows "$(board_next_domain)" | awk -F'\t' 'NF { print $1 }'
}

# The project's QA setting (PROJECT_QA=1 in its file) is the loop's default.
loop_qa_default() { [ "${PROJECT_QA:-}" = 1 ] && echo on || echo off; }

loop_start() {
  local parallel="" asked_parallel merge=0 autopilot="" next="" numbers="" arg name="" profile=auto review=ai qa="" detail="" budget= agent=- mode=- env=-
  while [ $# -gt 0 ]; do
    case "$1" in
      --parallel) parallel="${2:-}"; shift ;;
      --merge) merge=1 ;;
      --autopilot) autopilot=1 ;;
      --next) next=1 ;;
      --name) name=$(printf '%s' "${2:-}" | tr '\t\n' '  '); shift ;;
      --profile) profile="${2:-}"; shift ;;
      --review) review="${2:-}"; shift ;;
      --qa) qa="${2:-}"; shift ;;
      --wait-budget) budget=1 ;;
      --agent) agent="${2:--}"; shift ;;
      --mode) mode="${2:--}"; shift ;;
      --env) env="${2:--}"; shift ;;
      -*) echo "usage: omac loop start [N…] [--next] [--parallel K] [--merge] [--autopilot] [--name NAME] [--profile auto|serial|dependent] [--review ai|off] [--qa on|off] [--wait-budget] [--agent AGENT] [--mode MODE] [--env ENV]" >&2; return 1 ;;
      *) numbers="$numbers $1" ;;
    esac
    shift
  done
  case "$profile" in auto|serial|dependent) ;; *) echo "profile: auto, serial or dependent"; return 1 ;; esac
  case "$review" in ai|off) ;; *) echo "review: ai or off"; return 1 ;; esac
  [ -n "$qa" ] || qa=$(loop_qa_default)
  case "$qa" in on|off) ;; *) echo "qa: on or off"; return 1 ;; esac
  case "$agent$mode$env" in *[!A-Za-z0-9._:-]*) echo "agent, mode, env: a word each"; return 1 ;; esac
  case "$agent" in -) ;; *) project_agent_known "$agent" || { echo "Unknown agent $agent for $PROJECT_LABEL"; return 1; } ;; esac
  case "$env" in -|local) ;; *) grep -qxF -- "$env" <<< "$(project_envs)" || { echo "Unknown environment $env for $PROJECT_LABEL"; return 1; } ;; esac
  [ -n "$autopilot" ] && merge=auto
  [ -z "$numbers" ] && next=1
  [ -n "$next" ] && numbers="$numbers $(loop_next_numbers | tr '\n' ' ')"
  asked_parallel="$parallel"
  [ -n "$parallel" ] || parallel="${OMAC_MAX_AGENTS:-}"
  case "$parallel" in ''|0|*[!0-9]*) parallel=2 ;; esac
  if [ "$profile" != auto ]; then
    [ -z "$asked_parallel" ] || [ "$parallel" = 1 ] || detail="$detail, parallel 1 (profil $profile)"
    parallel=1
  fi
  # shellcheck disable=SC2086 # the numbers are words on purpose
  set -- $numbers
  [ $# -gt 0 ] || { echo "No issue to loop: give numbers, or pin some in Next"; return 1; }
  if [ -n "$budget" ]; then
    for arg in "$@"; do budget_wait_set "$PROJECT_ROOT" "$arg" on || return 1; done
    detail="$detail, each starts only with enough budget"
  fi
  arg=$(printf '%s ' "$@")
  loop_enqueue "$PROJECT_ROOT" "$parallel" "$merge" "$name" "$profile" "$review" "$qa" "$agent" "$mode" "$env" $arg || return 1
  [ "$agent$mode$env" = --- ] || detail="$detail, agent: $agent, mode: $mode, env: $env"
  [ "$profile" = auto ] || detail="$detail, profile: $profile"
  [ "$review" = ai ] || detail="$detail, no AI review"
  [ "$qa" = off ] || detail="$detail, QA before ship"
  echo "Loop started on $(printf '#%s ' "$@")(up to $parallel at once, merge: $(case "$merge" in auto) echo "autopilot" ;; 1) echo "when green" ;; *) echo "you" ;; esac)$detail)"
  watch_core_schedules || loop_tick
}

# loop_put_first ROOT NUMBER: issue NUMBER in the project's loop ahead of its other queued issues (a red night's repair task,
# #1496), with the settings of the project's loop when it has one, loop_start's defaults else; the loop runs again.
loop_put_first() { loop_locked loop_put_first_locked "$@"; }

loop_put_first_locked() {
  local root="$1" number="$2" settings parallel merge name profile review qa agent mode env
  settings=$(loop_rows | awk -F'\t' -v r="$root" '$2 == r && $5 != "done" { print $11 "\t" $12 "\t" $16 "\t" $17 "\t" $18 "\t" $20 "\t" $21 "\t" $22 "\t" $23; exit }')
  if [ -n "$settings" ]; then
    IFS=$'\t' read -r parallel merge name profile review qa agent mode env <<< "$settings"
  else
    parallel="${OMAC_MAX_AGENTS:-}"; case "$parallel" in ''|0|*[!0-9]*) parallel=2 ;; esac
    merge=0 name="" profile=auto review=ai qa=$(loop_qa_default) agent=- mode=- env=-
  fi
  loop_enqueue_locked "$root" "$parallel" "$merge" "$name" "$profile" "$review" "$qa" "$agent" "$mode" "$env" "$number" || return 1
  state_rows loop | awk -F'\t' -v r="$root" -v n="$number" '
    NR == 1 { print; next }
    $2 == r && $3 == n { mine = $0; next }
    { rows[++count] = $0; queued[count] = ($2 == r && $5 == "queued") }
    END {
      put = (mine == "")
      for (i = 1; i <= count; i++) { if (!put && queued[i]) { print mine; put = 1 } print rows[i] }
      if (!put) print mine
    }' | state_put loop
  return 0
}

loop_stop() { loop_locked loop_stop_locked "$@"; }

loop_stop_locked() {
  local number
  loop_rows | awk -F'\t' -v r="$1" '$2 == r { print $3 }' | while read -r number; do
    loop_update "$1" "$number" stopped 1
  done
  echo "Loop stopped: nothing new starts, agents in flight keep running"
}

loop_clear() { loop_locked loop_clear_locked "$@"; }

loop_clear_locked() {
  loop_has_rows "$1" || { echo "No loop to clear"; return 0; }
  if loop_live "$1"; then echo "The loop is still live: stop it first, or wait for it to finish"; return 1; fi
  loop_drop "$1"
  echo "Loop cleared"
}

# `omac loop approve PATH`: the review is done (or an agent's question or missing report is waved through), ship it.
loop_approve() {
  loop_locked loop_approve_locked "$@" || return 1
  watch_core_schedules || loop_tick
}

loop_approve_locked() {
  local found root number step next
  found=$(loop_find_path "$(project_realpath "$1")")
  [ -n "$found" ] || { echo "No loop on $1"; return 1; }
  IFS=$'\t' read -r root number <<< "$found"
  step=$(loop_get "$root" "$number" step)
  case "$step/$(loop_get "$root" "$number" need)" in
    review/*|needs/question|needs/report|needs/qa|needs/review|needs/hold) ;;
    *) echo "#$number is not waiting on a review (it is: $step)"; return 1 ;;
  esac
  next=ship
  [ "$step/$(loop_get "$root" "$number" need)" != needs/qa ] || qa_outcome "$(loop_get "$root" "$number" path)" approved user
  if [ "$(loop_get "$root" "$number" qa)" = on ] && [ "$(loop_get "$root" "$number" need)" != qa ]; then next=qa; fi
  loop_forget "$root" "$number" "needs-$(loop_get "$root" "$number" need)"
  loop_go "$root" "$number" "$next"
  loop_forget "$root" "$number" conflict
  return 0
}

# `omac loop feedback PATH TEXT`: the review sends the work back to its agent.
loop_feedback() {
  local found root number
  found=$(loop_find_path "$(project_realpath "$1")")
  [ -n "$found" ] || { echo "No loop on $1"; return 1; }
  IFS=$'\t' read -r root number <<< "$found"
  [ "$(loop_get "$root" "$number" step)" = review ] || { echo "#$number is not waiting on a review"; return 1; }
  if [ "$(loop_get "$root" "$number" merge)" = auto ]; then
    printf '%s\n' "$2" > "$(loop_review_why_file "$root" "$number")"
    loop_locked loop_say "$root" "$number" review-feedback
    return
  fi
  loop_do_feedback "$(project_realpath "$1")" "$2" || { echo "The agent of #$number could not be reached"; return 1; }
}

# `omac loop hold PATH REASON`: the review found a risk (security, data, deployment): the task never merges by itself.
loop_hold() {
  local found root number
  found=$(loop_find_path "$(project_realpath "$1")")
  [ -n "$found" ] || { echo "No loop on $1"; return 1; }
  IFS=$'\t' read -r root number <<< "$found"
  [ "$(loop_get "$root" "$number" step)" = review ] || { echo "#$number is not waiting on a review"; return 1; }
  printf '%s\n' "$2" > "$(loop_review_why_file "$root" "$number")"
  loop_locked loop_say "$root" "$number" review-hold
}

# `omac loop takeover PATH`: the user wrote to the task's agent; an autopilot row is no longer merged by the loop.
loop_takeover() {
  local found root number
  found=$(loop_find_path "$(project_realpath "$1")")
  [ -n "$found" ] || return 0
  IFS=$'\t' read -r root number <<< "$found"
  [ "$(loop_get "$root" "$number" merge)" = auto ] || return 0
  loop_said "$root" "$number" took-over && return 0
  loop_locked loop_say "$root" "$number" took-over
}

# `omac loop autopilot N`: the autopilot given back to the task, which the loop merges again.
loop_give_autopilot() { loop_locked loop_give_autopilot_locked "$@" && { watch_core_schedules || loop_tick; }; }

loop_give_autopilot_locked() {
  local root="$1" number="$2"
  [ -n "$(loop_get "$root" "$number" step 2>/dev/null)" ] || { echo "No loop on #$number"; return 1; }
  loop_forget "$root" "$number" took-over
  if [ "$(loop_get "$root" "$number" step)/$(loop_get "$root" "$number" need)" = needs/takeover ]; then
    loop_forget "$root" "$number" needs-takeover
    loop_go "$root" "$number" ready
  fi
}

# `omac loop retry N`: what needed you is done or fixed, the step runs again.
loop_retry() { loop_locked loop_retry_locked "$@"; }

loop_retry_locked() {
  local root="$1" number="$2" need step="working" fixes note
  [ "$(loop_get "$root" "$number" step)" = needs ] || { echo "#$number does not need you"; return 1; }
  need=$(loop_get "$root" "$number" need); fixes=""
  if [ "$need" = regressed ]; then
    loop_do_feedback "$(loop_get "$root" "$number" path)" "" || { echo "The agent of #$number could not be reached"; return 1; }
    loop_forget "$root" "$number" "needs-regressed"
    loop_go "$root" "$number" fixing ship
    return 0
  fi
  if [ "$need" = report ]; then
    loop_do_feedback "$(loop_get "$root" "$number" path)" "$(prompt_text loop-report)" || { echo "The agent of #$number could not be reached"; return 1; }
    loop_forget "$root" "$number" "needs-report"
    loop_forget "$root" "$number" summary
    loop_go "$root" "$number" working
    return 0
  fi
  case "$need" in
    start) step=queued ;;
    qa) step=qa; loop_forget "$root" "$number" qa; loop_forget "$root" "$number" qa-retried ;;
    ship|conflict) step=ship; loop_forget "$root" "$number" conflict ;;
    ci) step=shipped; fixes=0 ;;
    unmerged) step=shipped ;;
    merge|base|sensitive) step=ready ;;
    takeover) step=ready; loop_forget "$root" "$number" took-over ;;
    nochecks|ci_unknown) step=shipped ;;
    review|hold) step=review
      for note in review-back-1 review-back-2 review-back-3 review-back-4 review-back-5 review-back-6 review-back-7 review-back-8 review-back-9 review review-retried review-done review-feedback review-hold; do
        loop_forget "$root" "$number" "$note"
      done ;;
    pull|checks) step=merged ;;
  esac
  loop_forget "$root" "$number" "needs-$need"
  case "$need" in pull|checks) loop_forget "$root" "$number" checks ;; esac
  loop_forget "$root" "$number" summary
  [ -n "$fixes" ] && loop_update "$root" "$number" fixes "$fixes"
  loop_go "$root" "$number" "$step"
}

# `omac loop requeue N`: the issue back in the loop's queue, at its place (#1285). Its agent is stopped and its worktree
# removed with it, only when nothing was done there (no commit, no change, no PR); a task a worker runs is left alone.
loop_requeue() { loop_locked loop_requeue_locked "$@"; }

loop_requeue_locked() {
  local root="$1" number="$2" step path pr why
  step=$(loop_get "$root" "$number" step)
  case "$step" in
    '') echo "#$number is not in the loop"; return 1 ;;
    done) echo "#$number is done"; return 1 ;;
    queued) echo "#$number is queued already"; return 0 ;;
  esac
  pr=$(loop_get "$root" "$number" pr)
  [ -z "$pr" ] || [ "$pr" = - ] || { echo "#$number keeps its place: it has PR #$pr"; return 1; }
  path=$(loop_get "$root" "$number" path)
  if [ -z "$path" ] || [ "$path" = - ]; then path=$(loop_task "$root" "$number" path) || path=""; fi
  [ "$path" != - ] || path=""
  if [ -n "$path" ] && state_remote_row "$path" >/dev/null 2>&1; then
    echo "#$number keeps its place: a worker runs it, stop it from its card first"; return 1
  fi
  if [ -n "$path" ] && [ -d "$path" ]; then
    why=$(loop_requeue_unworked "$root" "$path") || { echo "#$number keeps its worktree: $why"; return 1; }
    why=$(project_worktree_drop "$path" "" none 2>&1) || { echo "#$number keeps its worktree: ${why:-it could not be removed}"; return 1; }
  fi
  loop_update "$root" "$number" step queued need - path - back - fixes 0 notified - since "$(loop_now)" wait -
  echo "#$number is queued again"
}

# Nothing was done in the worktree at PATH: no change, no commit its base branch lacks; else why, and 1.
loop_requeue_unworked() {
  local root="$1" path="$2" branch base ahead
  [ -z "$(git -C "$path" status --porcelain 2>/dev/null)" ] || { echo "it has uncommitted changes"; return 1; }
  branch=$(git -C "$path" symbolic-ref --short -q HEAD 2>/dev/null)
  base=$(project_base "$root" "$branch")
  ahead=$(git -C "$path" rev-list --count "$base..HEAD" 2>/dev/null) || { echo "omac could not compare it with $base"; return 1; }
  [ "$ahead" = 0 ] || { echo "it has $ahead commit(s) that $base does not have"; return 1; }
}

# loop_status ROOT: the loop's name and each of its issues with its step; a queued task of a serial or dependent loop says
# what it waits for, the first task ahead of it still in the way. The loop is read once.
loop_status() {
  local line number title step need ahead name table
  table=$(state_rows loop)
  [ -n "$table" ] || { echo "No loop"; return 0; }
  {
    IFS= read -r name
    [ -n "$name" ] && [ "$name" != - ] && printf 'Loop %s\n' "$name"
    while IFS=$'\t' read -r number title step need ahead; do
      line="#$number $title: $(loop_text "$step")"
      [ "$step" = needs ] && line="$line ($(loop_need_text "$need" "$1" "$number"))"
      [ "$ahead" = - ] || line="$line ($(omac_text "loop.waits_${ahead%%:*}" "number=${ahead#*:}"))"
      printf '%s\n' "$line"
    done
  } < <(awk -F'\t' -v r="$1" '
    NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
    $2 != r { next }
    {
      if (!n) name = $c["name"]
      n++; number[n] = $3; title[n] = $4; step[n] = $5; need[n] = $6; ahead[n] = "-"; profile = $c["profile"]
      if ($5 == "queued" && (profile == "serial" || profile == "dependent"))
        for (i = 1; i < n; i++) if (active[i] && !(profile == "serial" && released[i])) { ahead[n] = (profile == "serial" ? "ready" : "merged") ":" number[i]; break }
      active[n] = $5 != "queued" && $5 != "done"; released[n] = $14 ~ /(^|,)released(,|$)/
    }
    END { print (name == "" ? "-" : name); for (i = 1; i <= n; i++) print number[i] "\t" title[i] "\t" step[i] "\t" need[i] "\t" ahead[i] }' <<< "$table")
}

cmd_loop() {
  omac_path
  export OMAC_ORIGIN=watch
  local sub="${1:-status}" top
  [ $# -gt 0 ] && shift
  top=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "omac loop: run it from a project's checkout or worktree" >&2; return 1; }
  project_load "$(project_realpath "$top")"
  case "$sub" in
    start) loop_start "$@" ;;
    status) loop_status "$PROJECT_ROOT" ;;
    stop) loop_stop "$PROJECT_ROOT" ;;
    clear) loop_clear "$PROJECT_ROOT" ;;
    approve) [ -n "${1:-}" ] || { echo "usage: omac loop approve PATH" >&2; return 1; }; loop_approve "$1" ;;
    feedback) [ -n "${1:-}" ] && [ -n "${2:-}" ] || { echo "usage: omac loop feedback PATH TEXT" >&2; return 1; }; loop_feedback "$1" "$2" ;;
    hold) [ -n "${1:-}" ] && [ -n "${2:-}" ] || { echo "usage: omac loop hold PATH REASON" >&2; return 1; }; loop_hold "$1" "$2" ;;
    takeover) [ -n "${1:-}" ] || { echo "usage: omac loop takeover PATH" >&2; return 1; }; loop_takeover "$1" ;;
    autopilot) [ -n "${1:-}" ] || { echo "usage: omac loop autopilot N" >&2; return 1; }; loop_give_autopilot "$PROJECT_ROOT" "$1" ;;
    interventions) intervention_report "$@" ;;
    retry) [ -n "${1:-}" ] || { echo "usage: omac loop retry N" >&2; return 1; }; loop_retry "$PROJECT_ROOT" "$1" ;;
    requeue) case "${1:-}" in ''|*[!0-9]*) echo "usage: omac loop requeue N" >&2; return 1 ;; esac; loop_requeue "$PROJECT_ROOT" "$1" ;;
    *) echo "usage: omac loop [start [N…] [--next] [--parallel K] [--merge] [--autopilot] [--name NAME] [--profile auto|serial|dependent] [--review ai|off] [--qa on|off] | status | stop | clear | approve PATH | feedback PATH TEXT | hold PATH REASON | takeover PATH | autopilot N | interventions [--days N] | retry N | requeue N]" >&2; return 1 ;;
  esac
}

# loop_control VERB FIELDS: the cockpit's control of the loop (the primitive loop-control): loop-start ROOT NUMBERS K MERGE
# [NAME [PROFILE [REVIEW [BUDGET [AGENT [MODE [ENV [AUTOPILOT]]]]]]]], loop-stop|loop-clear ROOT, loop-approve PATH,
# loop-retry|loop-autopilot ROOT N; FIELDS tab-separated, - for a choice left to the loop.
loop_control() {
  local verb="$1" root number numbers parallel merge name profile review budget agent mode env autopilot
  case "$verb" in
    loop-start)
      board_fields "$2" root numbers parallel merge name profile review budget agent mode env autopilot
      [ -d "$root" ] || { echo "No project at $root"; return 1; }
      project_load "$root"
      [ "$numbers" = - ] && numbers=""
      [ "$parallel" = - ] && parallel=""
      [ "$name" = - ] && name=""
      [ "$profile" = - ] && profile=""
      [ "$review" = - ] && review=""
      # shellcheck disable=SC2086 # the numbers are words on purpose
      loop_start ${numbers:+$numbers} ${parallel:+--parallel "$parallel"} $([ "$merge" = 1 ] && echo --merge) $([ "$autopilot" = 1 ] && echo --autopilot) ${name:+--name "$name"} ${profile:+--profile "$profile"} ${review:+--review "$review"} $([ "$budget" = wait ] && echo --wait-budget) ${agent:+--agent "$agent"} ${mode:+--mode "$mode"} ${env:+--env "$env"} ;;
    loop-stop) loop_stop "$2" ;;
    loop-clear) loop_clear "$2" ;;
    loop-approve) loop_approve "$2" ;;
    loop-retry) board_fields "$2" root number; loop_retry "$root" "$number" ;;
    loop-autopilot) board_fields "$2" root number; loop_give_autopilot "$root" "$number" ;;
  esac
}

# loop_supervise ACTION ROOT N: what `omac supervise` asks the loop (supervise_loop, OMAC_HOOKS_SUPERVISE_LOOP): known
# (whether the loop runs task N), take, release, retry or escalate; 3 when it failed.
loop_supervise() {
  local root="$2" number="$3" step need
  case "$1" in
    known) [ -n "$(loop_get "$root" "$number" step)" ] ;;
    take) (cd "$root" && cmd_loop start "$number") || return 3 ;;
    release) loop_locked loop_remove "$root" "$number" ;;
    retry) loop_retry "$root" "$number" || return 3 ;;
    escalate)
      step=$(loop_get "$root" "$number" step); need=$(loop_get "$root" "$number" need)
      loop_locked loop_needs "$root" "$number" stalled "$step" "$need" ;;
    *) return 3 ;;
  esac
}
OMAC_HOOKS_SUPERVISE_LOOP="${OMAC_HOOKS_SUPERVISE_LOOP:-} loop_supervise"

# The plan of session $1 (ExitPlanMode's payload $2) in autopilot because the loop runs its worktree's task so (#1357,
# sess_plan_autopilot, OMAC_HOOKS_PLAN_AUTOPILOT): its loop row merges alone (merge=auto), the rule core/decisions.ts
# (autopilotOf) reads too.
loop_plan_autopilot() {
  local cwd top found root number
  cwd=$(jq -r '.cwd // empty' <<< "$2" 2>/dev/null)
  top=$(project_checkout_of "${cwd:-$PWD}") || return 1
  found=$(loop_find_path "$(project_realpath "$top")")
  [ -n "$found" ] || return 1
  IFS=$'\t' read -r root number <<< "$found"
  [ "$(loop_get "$root" "$number" merge)" = auto ]
}
OMAC_HOOKS_PLAN_AUTOPILOT="${OMAC_HOOKS_PLAN_AUTOPILOT:-} loop_plan_autopilot"
