# shellcheck shell=bash
# omac — the system primitives of omac's code (#545): worktrees, issues and PRs, the loop, delivery, the agents of
# a task, each a function prim_NAME that `omac prim` (packages/base/lib/prim.sh, the router and the contract,
# docs/PRIMITIVES.md) calls. The bash's own paths call the same functions (review_act merge, review_follow_merge,
# board_stop). Sourced by bin/omac.

PRIM_IDEMPOTENT="$PRIM_IDEMPOTENT changelog issue-edit git-read env-probe env-status worker-account handoff-text push pr-merge pull worktree-remove issue-close agent-stop pr-for-branch pr-close pr-ready branch-delete issue-assign backlog-sync feedback-text loop-requeue report-dismiss front-logs deliver-gate batch-enroll"
PRIM_NAMES="$PRIM_NAMES changelog issue-edit git-read loop-control env-probe env-status env-propose checkpoint-restore worker-account handoff-text agent-switch shell-run push pr-merge pull worktree-remove issue-close agent-send agent-stop pr-for-branch pr-close pr-ready branch-delete issue-assign backlog-sync next feedback-text agent-prompt review-open takeover ship issue-start free-start free-brief front-restart orchestrator stack-decide agent-update loop-requeue workflow-run commit test-run deliver-prepare deliver-gate deliver-record report-dismiss issue-branch task-start pr-open resume-brief agent-answer update front-logs supervise-decide agent-fresh batch-brief batch-wip batch-enroll loop-do night-tests env-set companion-fork project-arrive"

prim_shell_run() {
  local path="$1" id="$2" text="$3" state folder session lock launch request completion last
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  case "$id" in ''|*[!a-zA-Z0-9_-]*) prim_refuse 'invalid shell run id'; return ;; esac
  [ -n "$text" ] || { prim_refuse 'empty shell command'; return; }
  state=$(state_dir)
  folder="$state/shell/$id"
  session=$(shell_session "$path")
  mkdir -p "$state/shell"
  lock="$state/shell/$session.lock"
  lock_take "$lock" 0 || { PRIM_ERROR='the shell is busy'; return 3; }
  if [ -e "$folder" ]; then
    lock_drop "$lock"; prim_refuse 'this shell command has already been submitted'; return
  fi
  (umask 077; mkdir "$folder" && printf '%s\n' "$text" > "$folder/command") || {
    lock_drop "$lock"; prim_fail '' 'could not store the shell command'; return
  }
  # A command that never ended (its primitive stopped at its time) still holds the shell: the next one would be typed
  # into it. The shell starts again, fresh, unless the last command sent to it ended.
  last=$(cat "$state/shell/$session.last" 2>/dev/null)
  [ -n "$last" ] && [ -f "$state/shell/$last/code" ] || shell_stop "$path"
  printf '%s\n' "$id" > "$state/shell/$session.last"
  if ! tmx has-session -t "=$session" 2>/dev/null; then
    # Without a controlling terminal: what asks the terminal for a password or a key (sudo, ssh, a login) fails at
    # once instead of waiting for an answer nobody can type (setsid is not on macOS, perl is).
    printf -v launch 'exec perl -MPOSIX -e %q bash --noprofile --norc' 'if (my $child = fork) { waitpid $child, 0; exit($? >> 8) } POSIX::setsid(); exec @ARGV'
    tmx new-session -d -s "$session" -c "$path" "$launch" >/dev/null 2>&1 || {
      lock_drop "$lock"; prim_fail '' 'could not start the shell'; return
    }
  fi
  printf -v completion 'printf "%%s\\n" "$?" > %q' "$folder/code"
  printf -v request 'printf "%%s\\n" "$$" > %q; trap %q EXIT; . %q > %q 2>&1 < /dev/null; %s; trap - EXIT' "$folder/pid" "$completion" "$folder/command" "$folder/output" "$completion"
  tmx send-keys -t "=$session:0.0" -l "$request" && tmx send-keys -t "=$session:0.0" Enter || {
    lock_drop "$lock"; prim_fail '' 'could not submit the shell command'; return
  }
  while [ ! -f "$folder/code" ]; do
    if ! tmx has-session -t "=$session" 2>/dev/null; then
      [ -f "$folder/code" ] || printf '255\n' > "$folder/code"
      break
    fi
    sleep 0.2
  done
  lock_drop "$lock"
  prim_done "$(jq -nc --argjson code "$(cat "$folder/code")" '{code: $code}')"
}

# push PATH: the checkout's branch to origin, upstream set.
prim_push() {
  local path="$1" branch err
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  branch=$(git -C "$path" symbolic-ref --short -q HEAD) || { prim_refuse "$path is not on a branch"; return; }
  err=$(ship_push_retrying "$path" -q -u origin "$branch") || { prim_fail "$(ship_push_error <<< "$err")" "git push failed"; return; }
  prim_done "$(jq -nc --arg branch "$branch" '{branch: $branch}')"
}

# commit PATH MESSAGE: what is left in the worktree committed with MESSAGE (proof_commit_all: a known
# git identity, no .env file indexed, a passing pre-commit hook). Nothing to commit says `already`.
# Not idempotent: each call commits what changed since.
prim_commit() {
  local path="$1" message="${2:-}" rc
  prim_checkout "$path" || return
  [ -n "$message" ] || { prim_refuse "no commit message"; return; }
  proof_commit_all "$path" "$message"; rc=$?
  case "$rc" in
    0) prim_done "$(jq -nc --arg sha "$(git -C "$path" rev-parse --short HEAD)" --arg message "$message" '{sha: $sha, message: $message}')" ;;
    2) prim_done '{"already":true}' ;;
    *)
      [ "$PROOF_COMMIT_KIND" != env ] || PROOF_COMMIT_WHY="$PROOF_COMMIT_WHY $PROOF_COMMIT_NEXT."
      prim_refuse "not committed: $PROOF_COMMIT_WHY" ;;
  esac
}

# deliver-prepare PATH ASKED [GATE REFUSAL ITEM]: what a delivery decides before it ships (proof_deliver_prepare): the question the agent
# waits on, the guards, what was left committed. GATE and REFUSAL are deliver-gate's, for a task on a worker; ITEM, the batch's
# item that task works on (#1256), which a worker cannot read: its commit ends in " (#ITEM)", no contract asked. The result is its
# JSON {outcome: blocked|nothing|refused|ready, …}; a refusal is a result. Not idempotent: it commits.
prim_deliver_prepare() {
  prim_checkout "$1" || return
  prim_done "$(proof_deliver_prepare "$1" "${2:-0}" "${@:3}")"
}

# deliver-gate ROOT NUMBER PATH: the gates of the delivery of #NUMBER of ROOT, run on a worker at PATH, decided here with this
# omac's settings and state (proof_core_gate, #1187): {gate: on|off, refusal}, refusal the reason when the project asks for an
# acceptance contract the Core has not seen agreed. Read only.
prim_deliver_gate() {
  local root="$1" number="${2:-}" path="${3:-}" gate=on
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  [ -n "$path" ] || { prim_refuse "no worktree"; return; }
  prim_checkout "$root" || return
  project_load "$root"
  proof_core_gate "$path" "$root" "$number" || gate=off
  prim_done "$(jq -nc --arg gate "$gate" --arg refusal "$PROOF_GATE_REFUSAL" '{gate: $gate, refusal: $refusal}')"
}

# supervise-decide EVENT TOOL CWD SUBJECT FACTS: a permission request of an agent on a worker (#1189), decided here with this
# omac's settings, rules and judge, FACTS (JSON, supervise_worker_facts) standing for what only the worker reads, written to
# supervise.tsv. {answer}: the hook's answer, empty when Claude Code asks as usual. Never routed to the worker. Not idempotent:
# it writes the decision.
prim_supervise_decide() {
  local answer
  [ -n "${2:-}" ] && [ -n "${4:-}" ] || { prim_refuse "no tool or no subject"; return; }
  jq -e 'type == "object" and (.home | type == "string" and length > 0) and (.tmp | type == "string" and length > 0)' >/dev/null 2>&1 <<< "${5:-}" \
    || { prim_refuse "facts: an object with home and tmp"; return; }
  answer=$(supervise_remote_answer "$1" "$2" "${3:-}" "$4" "$5")
  prim_done "$(jq -nc --arg answer "$answer" '{answer: $answer}')"
}

# deliver-record PATH JSON: what the delivery came to written down (proof_deliver_record): delivery.json, the report of omac, the
# refusal on the card. Says `resend` with the text when a loop's agent is to be told why once, and the refusals in a row.
prim_deliver_record() {
  local out
  state_remote_row "${1:-}" >/dev/null || prim_checkout "$1" || return
  jq -e . >/dev/null 2>&1 <<< "${2:-}" || { prim_refuse "no JSON to record"; return; }
  out=$(proof_deliver_record "$1" "$2") || { prim_fail "$out" "could not record the delivery"; return; }
  prim_done "$(jq -nc --arg out "$out" --argjson refusals "$(proof_deliver_refusals "$1")" '{resend: ($out | startswith("resend\t")), text: ($out | sub("^resend\t"; "") | rtrimstr("\n")), refusals: $refusals}')"
}

# report-dismiss PATH: the question on the card set aside without a word to the agent (proof_report_dismiss); a task a worker
# runs needs no checkout here. Idempotent: a report already set aside, or none waiting, is `already`.
prim_report_dismiss() {
  local out
  state_remote_row "${1:-}" >/dev/null || prim_checkout "$1" || return
  out=$(proof_report_dismiss "$1") || { prim_fail "$out" "could not set the question aside"; return; }
  if [ "$out" = nothing ]; then prim_done '{"already":true}'; else prim_done '{"dismissed":true}'; fi
}

# prim_test_watch FOLDER PID LIMIT: stops the test command PID once it has run LIMIT seconds (FOLDER/timeout).
prim_test_watch() {
  local folder="$1" pid="$2" limit="$3" ran=0
  while [ "$ran" -lt "$limit" ]; do
    sleep 1
    ran=$((ran + 1))
  done
  : > "$folder/timeout"
  pkill -TERM -P "$pid" 2>/dev/null
  kill -TERM "$pid" 2>/dev/null
}

# test-run PATH ID: the project's test command (PROJECT_TEST, Settings › Projects › Workflow) run at the root of
# the worktree, under TEST_TIMEOUT_SECONDS (540) and with the environment omac runs in (nothing added, no
# network imposed, prim_test_watch). Its output goes to tests/ID/output of the state directory. The result says what was tested:
# {code, sha, command, seconds, timedOut}; the code is the command's, 124 when the deadline killed it. A command that fails is a
# result, not an error.
# Refused without a saved command: omac never runs one it was not given.
prim_test_run() {
  local path="$1" id="${2:-}" folder command sha started pid watcher code seconds limit="${TEST_TIMEOUT_SECONDS:-540}" timed_out=false
  prim_checkout "$path" || return
  case "$id" in ''|*[!a-zA-Z0-9_-]*) prim_refuse 'invalid test run id'; return ;; esac
  project_load "$path"
  command="${PROJECT_TEST:-}"
  [ -n "$command" ] || { prim_refuse 'no test command: save one in Settings › Projects › Workflow'; return; }
  folder="$(state_dir)/tests/$id"
  [ ! -e "$folder" ] || { prim_refuse 'this test run has already started'; return; }
  mkdir -p "$folder" 2>/dev/null || { prim_fail '' 'could not prepare the test run'; return; }
  case "$limit" in ''|*[!0-9]*|0) limit=300 ;; esac
  [ "$limit" -le 540 ] || limit=540
  sha=$(git -C "$path" rev-parse HEAD 2>/dev/null)
  started=$(date +%s)
  ( cd "$path" && exec bash -c "$command" ) >"$folder/output" 2>&1 </dev/null &
  pid=$!
  prim_test_watch "$folder" "$pid" "$limit" >/dev/null 2>&1 &
  watcher=$!
  wait "$pid"; code=$?
  kill "$watcher" 2>/dev/null; wait "$watcher" 2>/dev/null
  if [ -f "$folder/timeout" ]; then timed_out=true; code=124; fi
  seconds=$(( $(date +%s) - started ))
  prim_done "$(jq -nc --argjson code "$code" --arg sha "$sha" --arg command "$command" --argjson seconds "$seconds" --argjson timedOut "$timed_out" \
    '{code: $code, sha: $sha, command: $command, seconds: $seconds, timedOut: $timedOut}')"
}

# pr-merge ROOT N [merge|squash|rebase] [SHA]: GitHub's merge of PR N (OMAC_MERGE_METHOD by default),
# of the commit SHA that was validated (the head read now when none is given). The PR is read
# again first and canMerge (packages/code/core/merge.ts) must agree (its CI ignored when project_ci is off); gh gets --match-head-commit, so a push
# in between is refused ("head moved"). Done is MERGED read back from GitHub: a PR only queued
# or set to auto-merge answers {merged: false, requested: true}. A PR merged already is done.
# While GitHub still computes whether it can be merged (mergeable_unknown), the PR is read again, for some ten seconds.
prim_pr_merge() {
  local root="$1" number="$2" method="${3:-${OMAC_MERGE_METHOD:-merge}}" sha="${4:-}" msg view head verdict rereads=4
  case "$number" in ''|*[!0-9]*) prim_refuse "not a PR number: $number"; return ;; esac
  case "$method" in merge|squash|rebase) ;; *) prim_refuse "method: merge, squash or rebase"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  while :; do
    view=$(cd "$root" && gh pr view "$number" --json state,headRefOid,isDraft,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup 2>&1 </dev/null) \
      || { prim_fail "$view" "gh pr view failed"; return; }
    if [ "$(printf '%s' "$view" | jq -r '.state // empty' 2>/dev/null)" = MERGED ]; then
      prim_done "$(jq -nc --argjson n "$number" '{number: $n, already: true}')"; return
    fi
    head=$(printf '%s' "$view" | jq -r '.headRefOid // empty' 2>/dev/null)
    [ -n "$head" ] || { prim_fail "" "could not read the head of PR #$number"; return; }
    [ -n "$sha" ] || sha="$head"
    if [ "$head" != "$sha" ]; then prim_refuse "head moved: PR #$number is at ${head:0:7}, not ${sha:0:7} that was validated"; return; fi
    verdict=$(printf '%s' "$view" | core_node "$OMAC_HOME/packages/code/core/merge.ts" "$sha" "$root" "$(project_ci "$(project_root_of "$root")")" 2>/dev/null)
    [ "$verdict" = mergeable_unknown ] && [ "$rereads" -gt 0 ] || break
    rereads=$((rereads - 1)); sleep 2
  done
  [ "$verdict" = ok ] || { prim_refuse "not mergeable: ${verdict:-unread}"; return; }
  if msg=$(cd "$root" && gh pr merge "$number" "--$method" --match-head-commit "$sha" 2>&1 </dev/null); then
    if [ "$(cd "$root" && gh pr view "$number" --json state --jq .state 2>/dev/null)" = MERGED ]; then
      prim_done "$(jq -nc --argjson n "$number" --arg method "$method" '{number: $n, method: $method, merged: true}')"
    else
      prim_done "$(jq -nc --argjson n "$number" --arg method "$method" '{number: $n, method: $method, merged: false, requested: true}')"
    fi
    return
  fi
  if [ "$(cd "$root" && gh pr view "$number" --json state --jq .state 2>/dev/null)" = MERGED ]; then
    prim_done "$(jq -nc --argjson n "$number" '{number: $n, already: true}')"; return
  fi
  case "$msg" in
    *"head branch was modified"*|*"Head branch was modified"*) prim_refuse "head moved: PR #$number changed since it was validated"; return ;;
    *"not mergeable"*|*"policy prohibits"*|*"status check"*|*"approving review"*|*draft*|*"merge conflict"*|*"Merge conflict"*)
      prim_refuse "$(printf '%s' "$msg" | grep -v '^[[:space:]]*$' | head -n 1 | sed -E 's/^[X✗][[:space:]]+//')"; return ;;
  esac
  prim_fail "$msg" "gh pr merge failed"
}

# pull ROOT: the main checkout fast-forwarded to its upstream when it is on its base branch
# with nothing uncommitted; else nothing, and the result says why.
prim_pull() {
  local root="$1" base current err rc
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  base=$(project_base "$root"); base="${base#origin/}"
  current=$(git -C "$root" symbolic-ref --short -q HEAD)
  if [ -z "$base" ] || [ "$current" != "$base" ]; then
    prim_done "$(jq -nc --arg why "not on its base branch" '{pulled: false, why: $why}')"; return
  fi
  if [ -n "$(git -C "$root" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
    prim_done "$(jq -nc --arg why "uncommitted changes" '{pulled: false, why: $why}')"; return
  fi
  lock_take "$(pull_lock "$root")" 60 || { PRIM_ERROR="another pull of $root is running"; return 3; }
  err=$(git -C "$root" pull -q --ff-only 2>&1); rc=$?
  lock_drop "$(pull_lock "$root")"
  [ "$rc" -eq 0 ] || { prim_fail "$err" "git pull failed"; return; }
  prim_done '{"pulled":true}'
}

# worktree-remove PATH [force]: the worktree, its agent, front and proof gone; one gone already
# is done. Uncommitted changes refuse it unless force.
prim_worktree_remove() {
  local path="$1" force="${2:-}" why
  case "$force" in ''|force) ;; *) prim_refuse "force: empty or force"; return ;; esac
  [ -d "$path" ] || { prim_done '{"already":true}'; return; }
  if ! why=$(project_worktree_drop "$path" "${force:+1}"); then
    prim_worktree_gone "$path" && { prim_done '{"already":true}'; return; }
    prim_refuse "${why:-it could not be removed}"; return
  fi
  prim_done '{}'
}

# Another clean up (the loop's, a second tap) removed it meanwhile: git no longer has it as a
# worktree, whatever is left of its folder.
prim_worktree_gone() {
  local top
  [ -d "$1" ] || return 0
  top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || return 0
  [ "$(project_realpath "$top")" != "$(project_realpath "$1")" ]
}

# issue-close ROOT N completed|not-planned [COMMENT]: closed with that reason; closed already is done.
prim_issue_close() {
  local root="$1" number="$2" reason="$3" comment="${4:-}" state err
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  case "$reason" in completed) ;; not-planned) reason="not planned" ;; *) prim_refuse "reason: completed or not-planned"; return ;; esac
  state=$(cd "$root" 2>/dev/null && gh issue view "$number" --json state --jq .state 2>/dev/null) || { prim_fail "" "could not ask GitHub about #$number"; return; }
  [ "$state" = CLOSED ] && { prim_done "$(jq -nc --argjson n "$number" '{number: $n, already: true}')"; return; }
  err=$(cd "$root" && gh issue close "$number" --reason "$reason" ${comment:+--comment "$comment"} 2>&1 >/dev/null) \
    || { prim_fail "$err" "GitHub refused to close #$number"; return; }
  prim_done "$(jq -nc --argjson n "$number" '{number: $n}')"
}

# issue-edit ROOT N TITLE FILE: the issue's title and body (FILE, Markdown) rewritten on GitHub. Idempotent: the same
# title and body twice give the same issue. The backlog is read again by backlog-sync, which the Core asks next.
prim_issue_edit() {
  local root="$1" number="${2:-}" title="${3:-}" body="${4:-}"
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: ${number:-?}"; return ;; esac
  prim_checkout "$root" || return
  [ -n "$title" ] && [ -f "$body" ] || { prim_refuse "edit: a title and a body file"; return; }
  project_load "$root"
  (cd "$root" && gh issue edit "$number" --title "$title" --body-file "$body" >/dev/null 2>&1) \
    || { prim_fail "" "GitHub refused the edit of #$number"; return; }
  prim_done "$(jq -nc --argjson n "$number" '{number: $n}')"
}

# agent-send TARGET TEXT [PATH]: TEXT put in the agent's stream inbox as a prompt (sess_prompt, journaled), the way a worker's
# agent gets the cockpit's messages (#1156). With PATH, its checkout, an agent gone is started again on TEXT, as agent-prompt
# does for a task of this machine (#1964). Not idempotent: asked twice, the
# agent reads it twice.
prim_agent_send() {
  local target="$1" text="$2" path="${3:-}"
  [ -n "$text" ] || { prim_refuse "nothing to send"; return; }
  if [ -n "$path" ] && [ "$(tmux_agent_state "$target")" = gone ]; then prim_agent_prompt "$path" "$text"; return; fi
  tmux_has "$target" || { prim_refuse "$target is gone"; return; }
  sess_prompt "$target" "$text" || { prim_fail "" "the stream inbox did not take the text"; return; }
  prim_done '{}'
}

# agent-answer TARGET key|plan KEYS [PLAN]: the user's answer to what the agent asks, as the cockpit's keys and plan give it:
# KEYS pressed (a choice of its question or permission, esc), or a choice of its plan's question with the plan as the user
# left it (sess_keys, sess_plan). The way a worker's agent gets an answer from Needs you (#1158). Not idempotent: pressed
# twice, the keys reach the agent twice.
prim_agent_answer() {
  local target="$1" kind="${2:-}" keys="${3:-}" plan="${4:-}" key
  case "$kind" in key|plan) ;; *) prim_refuse "key or plan: $kind"; return ;; esac
  [ -n "$keys" ] || { prim_refuse "no key"; return; }
  for key in $keys; do
    case "$key" in *[!A-Za-z0-9-]*|?????????????*) prim_refuse "not a key: $key"; return ;; esac
  done
  tmux_has "$target" || { prim_refuse "$target is gone"; return; }
  if [ "$kind" = key ]; then
    # shellcheck disable=SC2086
    sess_keys "$target" $keys || { prim_fail "" "the agent did not take the keys"; return; }
  else
    sess_plan "$target" "$keys" "$plan" || { prim_fail "" "the agent did not take the plan"; return; }
  fi
  prim_done '{}'
}

# pr-open PATH [draft]: the PR of a task a worker runs (remote-tasks, #1156), opened here from the branch the worker pushed,
# assigned as ship assigns it, its title and body as ship writes them, a draft with draft; an open PR of that branch is kept
# ({url, opened: false}).
prim_pr_open() {
  local path="$1" draft="${2:-}" row root branch out
  row=$(state_remote_row "$path") || { prim_refuse "not a task a worker runs: $path"; return; }
  IFS=$'\t' read -r _ root branch _ <<< "$row"
  out=$(ship_remote "$path" "$root" "$branch" "$draft") || { prim_fail "" "${out:-could not open the PR of $branch}"; return; }
  prim_done "$(jq -nc --arg url "${out%%$'\t'*}" --arg opened "${out##*$'\t'}" '{url: $url, opened: ($opened == "1")}')"
}

# checkpoint-restore PATH EPOCH: the checkout's files put back as they were before the message
# sent at EPOCH (packages/code/lib/checkpoint.sh), after a snapshot of them now, so that it can be undone the
# same way. Refused while its agent works. Not idempotent: a second call moves nothing but
# takes the snapshot of now again.
prim_checkpoint_restore() {
  local path="$1" at="$2" found before saved count
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  case "$at" in ''|*[!0-9]*) prim_refuse "not an epoch: $at"; return ;; esac
  path=$(checkpoint_checkout "$path") || { prim_refuse "$1 is not a git checkout"; return; }
  found=$(sess_agent_at "$path")
  [ "${found#*$'\t'}" != working ] || { prim_refuse "its agent is working: wait for its turn to end, or interrupt it"; return; }
  before=$(checkpoint_before "$path" "$at") || { prim_refuse "no snapshot of the files before that message"; return; }
  saved=$(OMAC_CHECKPOINTS=on checkpoint_take "$path") || { prim_fail "" "could not keep the files as they are now"; return; }
  count=$(checkpoint_restore_files "$path" "${before#* }") || { prim_fail "" "git could not put the files back"; return; }
  prim_done "$(jq -nc --argjson files "${count:-0}" --argjson saved "$saved" --argjson at "${before%% *}" '{files: $files, saved: $saved, snapshot: $at}')"
}

# worker-account ROOT: the VPS account id for a remote handoff back to Claude.
prim_worker_account() {
  local account
  prim_checkout "$1" || return
  account=$(pool_worker_pick "$1") || { prim_refuse "${account:-no available Claude account}"; return; }
  prim_done "$(jq -nc --arg account "$account" '{account: $account}')"
}

# handoff-text PATH AGENT: what AGENT would be told taking over PATH's task (agent_switch_text):
# {text}. A read.
prim_handoff_text() {
  local path="$1" agent="$2" text
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  [ -n "$agent" ] || { prim_refuse "no agent named"; return; }
  text=$(agent_switch_text "$path" "$agent") || { prim_refuse "$text"; return; }
  prim_done "$(jq -nc --arg text "$text" '{text: $text}')"
}

# agent-switch PATH AGENT TEXT: PATH's task moved to AGENT, started with TEXT (agent_switch). Not
# idempotent: asked twice, the second finds AGENT running and is refused.
prim_agent_switch() {
  local path="$1" agent="$2" text="$3" out
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  if [ "${OMAC_ORIGIN:-}" = worker ]; then
    case "$agent" in claude|codex) ;; *) prim_refuse "unsupported worker agent"; return ;; esac
    text=$(agent_switch_text "$path" "$agent") || { prim_refuse "$text"; return; }
  fi
  [ -n "$text" ] || { prim_refuse "nothing to hand over"; return; }
  out=$(agent_switch "$path" "$agent" "$text" "" "${4:-}" 2>&1) || { prim_refuse "$(printf '%s' "$out" | tail -n 1)"; return; }
  prim_done "$(jq -nc --arg agent "$agent" '{agent: $agent}')"
}

# agent-stop TARGET (a session, or its omac path): the agent stopped (agent_stop, packages/agents/lib/sess.sh). An agent
# gone already is done. A task's session stays, a companion's thread's (orchestrator_fork_path) is closed with its fork.
prim_agent_stop() {
  local why
  why=$(agent_stop "$1" 2>&1) || { prim_fail "" "$why"; return; }
  orchestrator_fork_close "$1"
  if [ -n "$why" ]; then prim_done "$(jq -nc --arg why "$why" '{already: true, why: $why}')"; else prim_done '{}'; fi
}

# agent-fresh PATH PROMPT_FILE: the agent of PATH stopped, then started again in its session on PROMPT_FILE alone, a fresh
# conversation (agent_fresh, packages/code/lib/batch.sh: the next item of a batch). {session}. Not idempotent: it starts an agent.
prim_agent_fresh() {
  local path="$1" file="${2:-}" out
  prim_checkout "$path" || return
  [ -s "$file" ] || { prim_refuse "no prompt at ${file:-?}"; return; }
  out=$(agent_fresh "$path" "$file" 2>&1) || { prim_fail "$(printf '%s' "$out" | tail -n 1)" "the agent did not start"; return; }
  prim_done "$(jq -nc --arg session "$(printf '%s' "$out" | tail -n 1)" --arg prompt "$file" '{session: $session, prompt: $prompt}')"
}

# project-arrive ROOT [first-start]: the project just declared at ROOT arrives (project_arrive; first-start, #1887: the
# one the guided first start makes for a fresh install's user, its companion presenting itself): the projects' state read again, its environment detected, its companion started on
# its arrival note. {root}. Not idempotent: it starts an agent (one running already: nothing).
prim_project_arrive() {
  local root="${1:-}" kind="${2:-}"
  case "$root" in /*) ;; *) prim_refuse "not an absolute path: ${root:-?}"; return ;; esac
  case "$kind" in ''|first-start) ;; *) prim_refuse "unknown arrival: $kind"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no folder at $root"; return; }
  prim_on_stderr state_projects
  prim_on_stderr project_arrive "$root" "$kind"
  prim_done "$(jq -nc --arg root "$root" '{root: $root}')"
}

# companion-fork ROOT THREAD [SESSION]: thread THREAD's fork of the companion of ROOT started in a session of its own
# (#1801, orchestrator_fork_start): a fork of the companion's conversation, or its own conversation SESSION taken back
# after a rest. {tmux}. Not idempotent: it starts an agent (its session running already: that one, started again never).
prim_companion_fork() {
  local root="$1" thread="${2:-}" session="${3:-}" out
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  case "$thread" in ''|*[!a-zA-Z0-9]*) prim_refuse "invalid thread: $thread"; return ;; esac
  case "$session" in *[!a-zA-Z0-9-]*) prim_refuse "invalid session: $session"; return ;; esac
  out=$(orchestrator_fork_start "$root" "$thread" "$session" 2>&1) || { prim_fail "$(printf '%s' "$out" | tail -n 1)" "the thread's fork did not start"; return; }
  prim_done "$(jq -nc --arg tmux "$(printf '%s' "$out" | tail -n 1)" '{tmux: $tmux}')"
}

# batch-brief ROOT PATH N [BRANCH]: the brief of item N of the batch worked on in PATH, alone (batch_brief, packages/code/lib/batch.sh), written to a
# prompt file of its own: {file}. With BRANCH, PATH is the worktree on a worker (#1256): the brief is made from ROOT here, with
# what task-start needs, {file, prompt, repo, settings}. The refusals in a row of PATH start again from 0 (the next item). Not
# idempotent: each call writes the file again.
prim_batch_brief() {
  local root="$1" path="${2:-}" number="${3:-}" branch="${4:-}" out
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  if [ -n "$branch" ]; then
    case "$branch" in [0-9]*-*) ;; *) prim_refuse "not an omac branch: $branch"; return ;; esac
    case "$branch" in *[!A-Za-z0-9._/-]*|*..*) prim_refuse "not an omac branch: $branch"; return ;; esac
    prim_checkout "$root" || return
    out=$(batch_brief_remote "$root" "$number" "$branch" 2>/dev/null) || { prim_fail "$(printf '%s' "$out" | tail -n 1)" "no brief for #$number"; return; }
    proof_deliver_refusals "$path" reset >/dev/null
    prim_done "$(jq -nc --arg file "$out" --rawfile prompt "$out" --arg repo "$(github_repo "$root")" --argjson settings "$(worker_project_settings "$root")" \
      '{file: $file, prompt: $prompt, repo: $repo, settings: $settings}')"
    return
  fi
  prim_checkout "$path" || return
  out=$(batch_brief "$root" "$path" "$number" 2>/dev/null) || { prim_fail "$(printf '%s' "$out" | tail -n 1)" "no brief for #$number"; return; }
  proof_deliver_refusals "$path" reset >/dev/null
  prim_done "$(jq -nc --arg file "$out" '{file: $file}')"
}

# batch-wip save|restore PATH N: the work of batch item N set aside in refs/omac/batch/N, never on the stash the worktrees
# share, and the tree made clean (reset --hard, clean -fd: what git ignores stays); or put back uncommitted, {conflicts} the
# files it conflicts on. save {commit}, already when nothing was left; restore already without work set aside. Not idempotent.
prim_batch_wip() {
  local op="$1" path="${2:-}" number="${3:-}" commit rc
  case "$op" in save|restore) ;; *) prim_refuse "first argument: save or restore"; return ;; esac
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  prim_checkout "$path" || return
  if [ "$op" = save ]; then
    commit=$(batch_wip_save "$path" "$number") || { prim_fail "" "could not set the work of #$number aside"; return; }
    if [ -z "$commit" ]; then prim_done '{"already":true}'; else prim_done "$(jq -nc --arg commit "$commit" --arg ref "refs/omac/batch/$number" '{commit: $commit, ref: $ref}')"; fi
    return
  fi
  [ -z "$(git -C "$path" status --porcelain)" ] || { prim_refuse "$path has uncommitted changes"; return; }
  batch_wip_restore "$path" "$number"; rc=$?
  case "$rc" in
    0) prim_done "$(jq -nc --arg files "$BATCH_WIP_CONFLICTS" '{conflicts: ($files | split("\n") | map(select(. != "")))}')" ;;
    2) prim_done '{"already":true}' ;;
    *) prim_fail "" "could not put the work of #$number back" ;;
  esac
}

# batch-enroll ROOT PATH N (#1255, docs/BATCH.md § 3): the batch worked on in PATH, its single PR just opened, has its primary
# issue N put in the loop when its batch-review kv is on (loop_batch_enroll): {enrolled}, false when the kv is not on;
# {already} when N already has a running row of the loop. The loop is told at once.
prim_batch_enroll() {
  local root="$1" path="${2:-}" number="${3:-}" review rc
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  prim_checkout "$root" || return
  prim_checkout "$path" || return
  review=$( PROJECT_PATH="$path"; project_kv_get batch-review off )
  [ "$review" = on ] || { prim_done '{"enrolled":false}'; return; }
  project_load "$root"
  loop_batch_enroll "$root" "$number" "$(issue_title "$number" 2>/dev/null | tr '\t' ' ' | tr -d '\n')" "$path"; rc=$?
  case "$rc" in
    0) { watch_core_schedules || loop_tick; } >/dev/null 2>&1; prim_done '{"enrolled":true}' ;;
    2) prim_done '{"already":true}' ;;
    *) prim_fail "" "the loop did not take #$number" ;;
  esac
}

# changelog ROOT [OFFSET LIMIT]: what ROOT's history shipped, newest first, merge commits left
# out: {commits: [{hash, time, subject, pr}], more}. pr is the number of the PR a commit came in
# by (its merge commit's, or a trailing (#N)), null when it was committed straight on. Reads only.
prim_changelog() {
  local root="${1:-}" offset="${2:-0}" limit="${3:-200}" lines oldest pairs="" merge subject number
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  case "$offset$limit" in *[!0-9]*|"") prim_refuse "offset and limit are numbers"; return ;; esac
  [ "$limit" -ge 1 ] || { prim_refuse "limit is at least 1"; return; }
  lines=$(git -C "$root" log --topo-order --no-merges --skip="$offset" -n "$((limit + 1))" --format='%H%x09%ct%x09%s' HEAD 2>/dev/null) \
    || { prim_fail "" "could not read the history of $root"; return; }
  oldest=$(printf '%s\n' "$lines" | awk -F'\t' 'NF { t = $2 } END { print t + 0 }')
  while IFS=$'\t' read -r merge subject; do
    number=$(printf '%s' "$subject" | sed -nE 's/^Merge pull request #([0-9]+) .*/\1/p')
    [ -n "$merge" ] && [ -n "$number" ] || continue
    pairs="$pairs$(git -C "$root" rev-list --no-merges "$merge^1..$merge^2" 2>/dev/null | sed "s/\$/ $number/")"$'\n'
  done < <(git -C "$root" log --merges --since="@$oldest" --format='%H%x09%s' HEAD 2>/dev/null)
  prim_done "$(printf '%s' "$lines" | jq -R -s -c --arg pairs "$pairs" --argjson limit "$limit" '
    ($pairs | split("\n") | map(select(length > 0) | split(" ")) | map({key: .[0], value: (.[1] | tonumber)}) | from_entries) as $prs
    | (split("\n") | map(select(length > 0) | split("\t"))) as $rows
    | {commits: ($rows[:$limit] | map((.[2:] | join("\t")) as $subject
        | {hash: .[0][:7], time: (.[1] | tonumber), subject: $subject,
           pr: ($prs[.[0]] // ($subject | capture("\\(#(?<n>[0-9]+)\\)$")? | .n | tonumber) // null)})),
       more: (($rows | length) > $limit)}')"
}

# pr-for-branch ROOT BRANCH: the PRs GitHub has for BRANCH, {open, merged} (numbers, null when
# none), and whether origin still has the branch. Reads only.
prim_pr_for_branch() {
  local root="$1" branch="$2" prs remote=false
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  [ -n "$branch" ] || { prim_refuse "no branch"; return; }
  prs=$(cd "$root" && gh pr list --head "$branch" --state all --json number,state 2>/dev/null) \
    || { prim_fail "" "could not ask GitHub about $branch's PR"; return; }
  git -C "$root" ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1 && remote=true
  prim_done "$(printf '%s' "$prs" | jq -c --argjson remote "$remote" '{open: (map(select(.state == "OPEN")) | .[0].number // null),
    merged: (map(select(.state == "MERGED")) | .[0].number // null), remote: $remote}')"
}

# pr-close ROOT N [COMMENT]: closed unmerged; closed or merged already is done.
prim_pr_close() {
  local root="$1" number="$2" comment="${3:-}" state err
  case "$number" in ''|*[!0-9]*) prim_refuse "not a PR number: $number"; return ;; esac
  state=$(cd "$root" 2>/dev/null && gh pr view "$number" --json state --jq .state 2>/dev/null) || { prim_fail "" "could not ask GitHub about PR #$number"; return; }
  [ "$state" = OPEN ] || { prim_done "$(jq -nc --argjson n "$number" '{number: $n, already: true}')"; return; }
  err=$(cd "$root" && gh pr close "$number" ${comment:+--comment "$comment"} 2>&1 >/dev/null) \
    || { prim_fail "$err" "GitHub refused to close PR #$number"; return; }
  prim_done "$(jq -nc --argjson n "$number" '{number: $n}')"
}

# pr-ready ROOT N on|off: PR N marked ready for review (on) or turned back into a draft (off); a PR
# already so, or no longer open, is done with already.
prim_pr_ready() {
  local root="$1" number="$2" mode="$3" state draft undo err
  case "$number" in ''|*[!0-9]*) prim_refuse "not a PR number: $number"; return ;; esac
  case "$mode" in on|off) ;; *) prim_refuse "mode: on or off"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  state=$(cd "$root" && gh pr view "$number" --json state,isDraft --jq '"\(.state) \(.isDraft)"' 2>/dev/null) \
    || { prim_fail "" "could not ask GitHub about PR #$number"; return; }
  draft="${state#* }"; state="${state%% *}"
  if [ "$state" != OPEN ] || { [ "$mode" = on ] && [ "$draft" != true ]; } || { [ "$mode" = off ] && [ "$draft" = true ]; }; then
    prim_done "$(jq -nc --argjson n "$number" '{number: $n, already: true}')"; return
  fi
  undo=""; [ "$mode" = off ] && undo=--undo
  err=$(cd "$root" && gh pr ready "$number" ${undo:+"$undo"} 2>&1 >/dev/null) \
    || { prim_fail "$err" "GitHub refused to change PR #$number"; return; }
  prim_done "$(jq -nc --argjson n "$number" '{number: $n}')"
}

# branch-delete ROOT BRANCH [remote|empty]: the local branch deleted, and origin's with remote (empty: origin's alone, unless a commit is only there); a branch
# gone already is done. Never the base branch.
prim_branch_delete() {
  local root="$1" branch="$2" remote="${3:-}" base err
  case "$remote" in ''|remote|empty) ;; *) prim_refuse "third argument: nothing, remote or empty"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  [ -n "$branch" ] || { prim_refuse "no branch"; return; }
  base=$(project_base "$root"); base="${base#origin/}"
  [ "$branch" = "$base" ] && { prim_refuse "$branch is the project's base"; return; }
  [ "$remote" != empty ] || { prim_branch_delete_empty "$root" "$branch"; return; }
  if git -C "$root" rev-parse --verify -q "refs/heads/$branch" >/dev/null; then
    err=$(git -C "$root" branch -D "$branch" 2>&1 >/dev/null) || { prim_fail "$err" "the branch $branch kept"; return; }
  fi
  if [ -n "$remote" ] && git -C "$root" ls-remote --exit-code --heads origin "$branch" >/dev/null 2>&1; then
    err=$(git -C "$root" push -q origin --delete "$branch" 2>&1) || { prim_fail "$err" "$branch kept on GitHub"; return; }
  fi
  prim_done "$(jq -nc --arg b "$branch" '{branch: $b}')"
}

# prim_branch_delete_empty ROOT BRANCH: origin's branch deleted when no commit is only there (#2119, the branch of a start that
# failed) and nobody pushed to it meanwhile; else kept, and said so. The local one is left alone.
prim_branch_delete_empty() {
  local root="$1" branch="$2" tip own err
  tip=$(git -C "$root" ls-remote --heads origin "refs/heads/$branch" 2>&1) || { prim_fail "$tip" "origin could not be read"; return; }
  tip="${tip%%[!0-9a-f]*}"
  [ -n "$tip" ] || { prim_done "$(jq -nc --arg b "$branch" '{branch: $b}')"; return; }
  err=$(git -C "$root" fetch -q origin 2>&1) || { prim_fail "$err" "origin could not be read"; return; }
  own=$(git -C "$root" rev-list --count "$tip" --not --exclude="origin/$branch" --remotes=origin 2>/dev/null)
  [ "$own" = 0 ] || { prim_done "$(jq -nc --arg b "$branch" '{branch: $b, kept: true}')"; return; }
  err=$(git -C "$root" push -q --force-with-lease="refs/heads/$branch:$tip" origin ":refs/heads/$branch" 2>&1) || { prim_fail "$err" "$branch kept on GitHub"; return; }
  prim_done "$(jq -nc --arg b "$branch" '{branch: $b}')"
}

# issue-assign ROOT N add|remove: you (@me) added to or taken off issue N's assignees.
prim_issue_assign() {
  local root="$1" number="$2" how="$3" err
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  case "$how" in add|remove) ;; *) prim_refuse "add or remove"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  err=$(cd "$root" && gh issue edit "$number" "--$how-assignee" @me 2>&1 >/dev/null) \
    || { prim_fail "$err" "GitHub refused to change who #$number is assigned to"; return; }
  prim_done "$(jq -nc --argjson n "$number" '{number: $n}')"
}

# backlog-sync ROOT: the project's open issues read again from GitHub, and backlog.tsv rebuilt.
prim_backlog_sync() {
  local root="$1"
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  project_load "$root"
  PROJECT_ROOT="$root" issue_list --fresh >/dev/null || { prim_fail "" "could not read the issues of $root from GitHub"; return; }
  state_backlog
  prim_done '{}'
}

# next ROOT N add|drop|toggle|swap [-1|1]: the project's Next list (next-<label>), N added
# (an issue that is open on GitHub only), dropped, toggled, or swapped with its neighbour; then
# backlog.tsv rebuilt. Result: whether N is in Next. toggle and swap are not idempotent.
prim_next() {
  local root="$1" number="$2" how="$3" direction="${4:-1}" domain why adding=""
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  case "$how" in add|drop|toggle) ;; swap) case "$direction" in -1|1) ;; *) prim_refuse "direction: -1 or 1"; return ;; esac ;;
    *) prim_refuse "add, drop, toggle or swap"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  project_load "$root"
  domain=$(board_next_domain)
  if [ "$how" = add ] || { [ "$how" = toggle ] && ! state_rows "$domain" | grep -qxF "$number"; }; then
    why=$(board_next_pinnable "$root" "$number") || { prim_refuse "$why"; return; }
    adding=1
  fi
  case "$how" in
    add) state_next_edit "$domain" next_add "$number" ;;
    drop) state_next_edit "$domain" next_drop "$number" ;;
    toggle) state_next_edit "$domain" next_toggle "$number" ;;
    swap) state_next_edit "$domain" next_swap "$number" "$direction" ;;
  esac 2>/dev/null || { PRIM_ERROR="Next is busy, try again"; return 3; }
  state_backlog
  if [ -n "$adding" ] && ! why=$(board_next_kept "$domain" "$number"); then prim_refuse "$why"; return; fi
  if state_rows "$domain" | grep -qxF "$number"; then prim_done '{"next":true}'; else prim_done '{"next":false}'; fi
}

# feedback-text PATH [NOTE]: what feedback would type into the worktree's agent (feedback_compose,
# packages/code/lib/board.sh); for a task a worker runs (remote-tasks), composed here from its project and branch
# (feedback_remote_compose, #1158). Reads only.
prim_feedback_text() {
  local path="$1" note="${2:-}" row root branch
  FEEDBACK_TEXT=""
  if row=$(state_remote_row "$path"); then
    IFS=$'\t' read -r _ root branch _ <<< "$row"
    feedback_remote_compose "$root" "$branch" "$note" || { prim_refuse "nothing to send: a note is required"; return; }
    prim_done "$(jq -nc --arg t "$FEEDBACK_TEXT" '{text: $t}')"
    return
  fi
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  feedback_compose "$path" "$note" || { prim_refuse "nothing to send: a note is required"; return; }
  prim_done "$(jq -nc --arg t "$FEEDBACK_TEXT" '{text: $t}')"
}

# agent-prompt PATH TEXT: TEXT given to the worktree's agent as a prompt, the agent started (its
# conversation resumed) when none runs (sess_agent_send). Not idempotent.
prim_agent_prompt() {
  local path="$1" text="$2"
  [ -d "$path" ] || { prim_refuse "no checkout at $path"; return; }
  [ -n "$text" ] || { prim_refuse "nothing to send"; return; }
  sess_agent_send "$path" "$text" prompt stay || { prim_fail "" "the agent of $path did not take it"; return; }
  prim_done '{}'
}

# review-open ROOT N: PR N's worktree opened, or made from its branch, with an agent to review it
# (review_act). Not idempotent: it starts an agent.
prim_review_open() {
  local root="$1" number="$2" out
  case "$number" in ''|*[!0-9]*) prim_refuse "not a PR number: $number"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  out=$(review_act "$root" "review"$'\t'"$number" 2>&1) || { prim_fail "$out" "the review of PR #$number did not start"; return; }
  prim_done "$(jq -nc --argjson n "$number" '{number: $n}')"
}

# takeover ROOT N [CHANGE [ENV [AGENT]]]: PR N taken over, in a worktree of its branch, with an
# agent (takeover_act, run whole as issue-start is); ENV and AGENT, - or empty: the
# project's last choice. Not idempotent.
prim_takeover() {
  local root="$1" number="$2" change="${3:-}" env="${4:--}" agent="${5:--}"
  case "$number" in ''|*[!0-9]*) prim_refuse "not a PR number: $number"; return ;; esac
  [ -d "$root" ] || { prim_refuse "no checkout at $root"; return; }
  [ "$env" = - ] && env=""
  [ "$agent" = - ] && agent=""
  prim_whole takeover "$root" "$number" prim_takeover_run "$root" "$number" "$change" "$env" "$agent"
}

prim_takeover_run() { OMAC_START_ENV="$4" OMAC_START_AGENT="$5" takeover_act "$1" "$2" "$3"; }

# prim_whole VERB CARD NUMBER COMMAND…: an action run whole, as the cockpit always ran it (its notes, its phone call, its
# refresh), by its own function, never through omac board: what it printed is the result's `said`, its last line the error
# when it fails. CARD and NUMBER name the card the phone rings for. Its output goes to a file, not the command
# substitution's pipe, which an agent or a dev server left running would hold open. For the actions that are mostly system
# work (a PR shipped, an agent started), where the Core has little left to decide.
prim_whole() {
  local verb="$1" card="$2" number="$3" out_file out rc
  shift 3
  out_file=$(mktemp "${TMPDIR:-/tmp}/omac-prim.XXXXXX") || { PRIM_ERROR="no temporary file"; return 1; }
  prim_whole_run "$verb" "$card" "$number" "$@" >"$out_file" 2>&1 </dev/null; rc=$?
  out=$(cat "$out_file"); rm -f "$out_file"
  if [ "$rc" -ne 0 ]; then
    PRIM_ERROR=$(printf '%s\n' "$out" | grep -v '^[[:space:]]*$' | tail -n 1)
    PRIM_ERROR="${PRIM_ERROR:-$verb failed}"
    return 1
  fi
  prim_done "$(jq -nc --arg said "$out" '{said: $said}')"
}

# No action opens a picker or a dialog (OMAC_BOARD); what it starts or sends leaves the focus on OMAC (OMAC_STAY). What
# notify says during it is its reason on a failure (board_notes).
prim_whole_run() (
  local verb="$1" card="$2" number="$3" phone_job status
  shift 3
  export OMAC_BOARD=1
  case "$verb" in start|takeover|ship|draft|stack-hold) export OMAC_STAY=1 ;; esac
  OMAC_NOTIFY_FILE=$(mktemp "${TMPDIR:-/tmp}/omac-notes.XXXXXX") && export OMAC_NOTIFY_FILE
  phone_job=$(prim_phone_job "$verb" "$card" "$number")
  "$@"; status=$?
  # A PR opened moves on the board at the Core's next GitHub read, not a minute later.
  if [ "$status" = 0 ]; then
    case "$verb" in ship|draft) : > "$(state_file github.request)" ;; esac
  fi
  [ -n "$phone_job" ] && prim_phone_said "$phone_job" "$status"
  board_notes "$status"
  return "$status"
)

# A job that ends or fails rings the phone (lib/phone.sh): what it was, on what, and its card; read before the action,
# which may remove its worktree. VERB<TAB>SUBJECT<TAB>CARD, empty for an action that is not such a job.
prim_phone_job() {
  local verb="$1" first="$2" number="$3" subject card
  [ -n "$(phone_backends)" ] || return 0
  case "$verb" in
    ship|draft) subject=$(watch_title "$first"); card="$first" ;;
    takeover) subject="$(basename "$first") · PR #$number"; card="review|$first|$number" ;;
    start) subject="$(basename "$first") · #$number"; card="issue|$first|$number" ;;
    orchestrator-fresh|orchestrator-pause|orchestrator-resume) subject="$(basename "$first") · orchestrator"; card="$first" ;;
    *) return 0 ;;
  esac
  printf '%s\t%s\t%s' "$verb" "$subject" "$card"
}

prim_phone_said() {
  local verb subject card succeeded failed
  board_fields "$1" verb subject card
  case "$verb" in
    ship) succeeded="Shipped: its PR is open"; failed="Ship failed" ;;
    draft) succeeded="Shipped as a draft PR"; failed="Draft PR failed" ;;
    start) succeeded="Started"; failed="Start failed" ;;
    orchestrator-fresh) succeeded="Started afresh"; failed="Fresh start failed" ;;
    orchestrator-pause) succeeded="Paused"; failed="Pause failed" ;;
    orchestrator-resume) succeeded="Resumed"; failed="Resume failed" ;;
    *) succeeded="Done"; failed="Failed" ;;
  esac
  if [ "$2" = 0 ]; then phone_notify job-done "$subject" "$succeeded" "$card"
  else phone_notify job-failed "$subject" "$failed: see the cockpit" "$card"; fi
}

prim_checkout() { [ -d "${1:-}" ] || prim_refuse "no checkout at ${1:-}"; }

# workflow-run ROOT WORKFLOW REF [KEY=VALUE…]: `gh workflow run` of the workflow file (deploy.yml)
# on REF with those inputs, as the project's GitHub account. Not idempotent: each call starts a run.
# The result carries the run's number and URL when this gh prints them.
prim_workflow_run() {
  local root="$1" workflow="${2:-}" ref="${3:-}" out pair url flags=()
  prim_checkout "$root" || return
  case "$workflow" in ''|*[!A-Za-z0-9._-]*|.*) prim_refuse "workflow: a file name in .github/workflows"; return ;; esac
  case "$ref" in ''|*[[:space:]]*|-*) prim_refuse "ref: a branch or a tag"; return ;; esac
  shift 3
  for pair in "$@"; do
    case "$pair" in [A-Za-z_]*=*) flags+=(-f "$pair") ;; *) prim_refuse "input: KEY=VALUE, got $pair"; return ;; esac
  done
  out=$(cd "$root" && gh workflow run "$workflow" --ref "$ref" ${flags[@]+"${flags[@]}"} 2>&1 </dev/null) \
    || { prim_fail "$out" "gh workflow run failed"; return; }
  url=$(printf '%s\n' "$out" | grep -Eo 'https://[^[:space:]]+/actions/runs/[0-9]+' | head -n 1)
  if [ -n "$url" ]; then
    prim_done "$(jq -nc --arg url "$url" '{run: ($url | split("/") | last | tonumber), url: $url}')"
  else
    prim_done '{}'
  fi
}

# ship PATH [draft]: the worktree's branch pushed and its PR opened, edited or commented on, with
# the agent's report as its body (ship, packages/code/lib/github.sh). Not idempotent: it comments.
prim_ship() {
  local path="$1" draft="${2:-}"
  case "$draft" in ''|draft) ;; *) prim_refuse "second argument: empty or draft"; return ;; esac
  prim_checkout "$path" || return
  if [ -n "$draft" ]; then prim_whole draft "$path" "" project_act "alt"$'\t'"ship|$path"
  else prim_whole ship "$path" "" project_act "ship|$path"; fi
}

# issue-start ROOT N [FIELD…]: issue N started in a worktree of its own with an agent, the
# Start dialog's fields as the board passes them (board_issue start), on this machine: the Core
# chose it (packages/code/core/flows.ts startMachine), so the machine field is vps. Not idempotent.
prim_issue_start() {
  case "${2:-}" in ''|*[!0-9]*) prim_refuse "not an issue number: ${2:-}"; return ;; esac
  prim_checkout "$1" || return
  local value="" field count=0
  for field in "${@:1:13}"; do value="$value${value:+$'\t'}$field"; count=$((count + 1)); done
  while [ "$count" -lt 13 ]; do value="$value"$'\t-'; count=$((count + 1)); done
  prim_whole start "$1" "$2" board_issue start "$value"$'\tvps'
}

# free-start ROOT PROMPT [AGENT [ENV [METIER [MODEL]]]]: a free session of project ROOT (free_start, packages/code/lib/free.sh): a
# worktree detached on origin/<base>, the agent launched on PROMPT alone, or after METIER's prompt. AGENT and ENV, - or
# empty: the project's choice; METIER, - or empty: none; MODEL, - or empty: the metier's, else the project's. Run whole, as the board runs a Start. Gives {path, said}. Not idempotent: it starts an agent.
prim_free_start() {
  local root="${1:-}" prompt="${2:-}" agent="${3:--}" env="${4:--}" metier="${5:--}" model="${6:--}" folder out_file out rc path
  prim_checkout "$root" || return
  [ -n "$(printf '%s' "$prompt" | tr -d '[:space:]')" ] || { prim_refuse "empty prompt"; return; }
  folder=$(mktemp -d "${TMPDIR:-/tmp}/omac-free.XXXXXX") || { PRIM_ERROR="no temporary file"; return 1; }
  printf '%s' "$prompt" > "$folder/prompt"
  out_file="$folder/out"
  ( export OMAC_BOARD=1 OMAC_STAY=1; free_start "$root" "$folder/prompt" "$agent" "$env" "$metier" "$model" ) >"$out_file" 2>&1 </dev/null; rc=$?
  out=$(cat "$out_file"); rm -rf "$folder"
  if [ "$rc" -ne 0 ]; then
    prim_fail "$(printf '%s\n' "$out" | grep -v '^[[:space:]]*$' | tail -n 1)" "the free session did not start"; return
  fi
  path=$(printf '%s\n' "$out" | grep -v '^[[:space:]]*$' | tail -n 1)
  prim_done "$(jq -nc --arg path "$path" --arg said "$out" '{path: $path, said: $said}')"
}

# front-restart PATH [ENV]: the worktree's front started again (front_restart).
prim_front_restart() {
  prim_checkout "$1" || return
  prim_whole restart-front "$1" "" front_restart "$1" "${2:-}"
}

# front-logs PATH [LINES]: the last LINES lines of the worktree's front (front_logs), read where it runs: the order by which
# the cockpit reads the front of a task a worker runs (#1182). Gives {text}.
prim_front_logs() {
  prim_checkout "$1" || return
  case "${2:-}" in *[!0-9]*) prim_refuse "lines: a number"; return ;; esac
  prim_done "$(jq -nc --arg text "$(front_logs "$1" "${2:-}")" '{text: $text}')"
}

# env-set PATH FILE KEY: KEY in the .env file FILE of the worktree PATH gets the value on stdin (project_conf_env_set, its
# checks), where the worktree is: the order by which the cockpit's secret prompt reaches a task a worker runs (#1804). The
# value is never an argument. A production file (.env.production*, .env.prod*) stays on the server, as workerEnv.ts envName
# keeps it. Gives {said}.
prim_env_set() {
  local out base prod='^\.env[._-]prod(uction)?([._-]|$)'
  base=$(printf '%s' "${2##*/}" | tr '[:upper:]' '[:lower:]')
  [[ ! "$base" =~ $prod ]] || { prim_refuse "${2:-} is a production file: it stays on the server."; return; }
  out=$(project_conf_env_set "${1:-}" "${2:-}" "${3:-}") || { prim_refuse "$(printf '%s' "$out" | head -n 1)"; return; }
  prim_done "$(jq -nc --arg said "$out" '{said: $said}')"
}

# git-read KIND PATH [ARG]: what the cockpit reads of a worktree, as text: diff (its work against its base, then what is
# not committed), previews (its HTML files changed), activity (core/activity.ts parseGit), commit-proposal (one JSON
# line), checkpoints (the epochs of its snapshots), turn-diff and turn-files EPOCH (the turn of the message sent at
# EPOCH), commit-diff SHA (a commit of its branch). Fails with what the read said (no snapshot, no such commit).
# Idempotent: it only reads.
prim_git_read() {
  local kind="${1:-}" path="${2:-}" arg="${3:-}" text rc=0
  case "$kind" in
    diff|previews|activity|commit-proposal|checkpoints) ;;
    turn-diff|turn-files|commit-diff) [ -n "$arg" ] || { prim_refuse "$kind: PATH and its argument"; return; } ;;
    *) prim_refuse "no read ${kind:-?}"; return ;;
  esac
  [ -n "$path" ] || { prim_refuse "$kind: a path"; return; }
  case "$kind" in
    diff) text=$(worktree_diff "$path" 2>&1) || rc=$? ;;
    previews) text=$(worktree_previews "$path" 2>&1) || rc=$? ;;
    activity) text=$(worktree_activity "$path" 2>&1) || rc=$? ;;
    commit-proposal) text=$(worktree_commit_proposal "$path" 2>&1) || rc=$? ;;
    checkpoints) text=$(checkpoint_epochs "$path" 2>&1) || rc=$? ;;
    turn-diff) text=$(checkpoint_turn_diff "$path" "$arg" 2>&1) || rc=$? ;;
    turn-files) text=$(checkpoint_turn_files "$path" "$arg" 2>&1) || rc=$? ;;
    commit-diff) text=$(worktree_commit_diff "$path" "$arg" 2>&1) || rc=$? ;;
  esac
  [ "$rc" -eq 0 ] || { prim_fail "$text" "$kind failed"; return; }
  prim_done "$(printf '%s' "$text" | jq -Rsc '{text: .}')"
}

# env-probe ROOT: what the detection of the project's environment reads (packages/code/core/detect.ts, docs/ENVIRONMENTS.md § 4):
# its tracked files (four levels deep at most), its manifests, its compose as `docker compose config --no-interpolate`
# gives it (the YAML itself without Docker) with the variables compose says are missing, its untracked .env files and,
# of their values, only the ports. Idempotent: it only reads.
prim_env_probe() {
  local root="${1:-}" files manifests='{}' file compose_files=() compose="null" source="null" warnings envs ports='{}' line
  prim_checkout "$root" || return
  git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || { prim_fail '' "not a git repository: $(short_path "$root")"; return; }
  files=$(git -C "$root" ls-files 2>/dev/null | awk -F/ 'NF <= 4' | head -5000)
  for file in compose.yaml compose.yml docker-compose.yml docker-compose.yaml; do
    [ -f "$root/$file" ] && { compose_files=("$file"); break; }
  done
  [ ${#compose_files[@]} -gt 0 ] || [ ! -f "$root/docker-compose.dev.yml" ] || compose_files=(docker-compose.dev.yml)
  if [ ${#compose_files[@]} -gt 0 ]; then
    for file in docker-compose.override.yml compose.override.yml; do [ -f "$root/$file" ] && compose_files+=("$file"); done
  else
    for file in .devcontainer/compose.yml .devcontainer/compose.yaml .devcontainer/docker-compose.yml; do
      [ -f "$root/$file" ] && { compose_files=("$file"); break; }
    done
  fi
  while IFS= read -r file; do
    case "$file" in
      package.json|*/package.json|pnpm-workspace.yaml|turbo.json|nx.json|lerna.json|composer.json|Procfile.dev|Makefile|.devcontainer.json|.devcontainer/devcontainer.json) ;;
      *) continue ;;
    esac
    [ -f "$root/$file" ] && [ ! -L "$root/$file" ] && [ "$(wc -c < "$root/$file")" -le 200000 ] || continue
    manifests=$(jq -c --arg p "$file" --rawfile c "$root/$file" '. + {($p): $c}' <<< "$manifests")
  done <<< "$files"
  for file in ${compose_files[@]+"${compose_files[@]}"}; do
    [ "$(wc -c < "$root/$file")" -le 200000 ] && manifests=$(jq -c --arg p "$file" --rawfile c "$root/$file" '. + {($p): $c}' <<< "$manifests")
  done
  warnings='[]'
  if [ ${#compose_files[@]} -gt 0 ]; then
    source='"yaml"'
    if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
      local args=() out
      for file in "${compose_files[@]}"; do args+=(-f "$file"); done
      if out=$(cd "$root" && docker compose "${args[@]}" config --format json --no-interpolate 2>/dev/null) && jq -e 'type == "object"' >/dev/null 2>&1 <<< "$out"; then
        compose=$(jq -c '{services: (.services // {}), volumes: (.volumes // {}), networks: (.networks // {})}' <<< "$out"); source='"docker"'
      fi
      warnings=$(cd "$root" && docker compose "${args[@]}" config -q 2>&1 | grep 'variable is not set' | jq -Rsc 'split("\n") | map(select(length > 0))')
    fi
  fi
  envs=$(cd "$root" && find . -maxdepth 4 -name node_modules -prune -o -name '.env*' -type f -print 2>/dev/null | sed 's|^\./||' | sort \
    | while IFS= read -r file; do git -C "$root" ls-files --error-unmatch "$file" >/dev/null 2>&1 || printf '%s\n' "$file"; done)
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    while IFS= read -r line; do
      [[ "$line" =~ ^(export[[:space:]]+)?([A-Z_]*PORT)=[\"\']?([0-9]{2,5})[\"\']?[[:space:]]*$ ]] || continue
      ports=$(jq -c --arg f "$file" --arg k "${BASH_REMATCH[2]}" --argjson v "${BASH_REMATCH[3]}" '.[$f] += {($k): $v}' <<< "$ports")
    done < "$root/$file"
  done <<< "$envs"
  prim_done "$(jq -nc --arg root "$root" --arg files "$files" --argjson manifests "$manifests" --argjson compose "$compose" \
    --argjson source "$source" --argjson warnings "$warnings" --arg envs "$envs" --argjson ports "$ports" \
    --args '{root: $root, files: ($files | split("\n") | map(select(length > 0))), manifests: $manifests, compose: $compose,
      composeFiles: $ARGS.positional, composeSource: $source, composeWarnings: $warnings,
      envFiles: ($envs | split("\n") | map(select(length > 0))), envPorts: $ports}' ${compose_files[@]+"${compose_files[@]}"})"
}

# env-status ROOT: the project's .omac.yml for the Projects view (#1221): its text and fingerprint, its errors, the settings
# outside the repository that contradict it, and without a file the detection's draft. Idempotent: it only reads.
prim_env_status() {
  local root="${1:-}" file content="" sha="" errors="" tsv="" conflicts='[]' draft="null" probe
  prim_checkout "$root" || return
  git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || { prim_fail '' "not a git repository: $(short_path "$root")"; return; }
  project_load "$root"
  if file=$(env_repo_file "$PROJECT_ROOT"); then
    content=$(cat "$file"; printf x); content="${content%x}"
    sha=$(env_sha "$file")
    errors=$(core_node "$OMAC_HOME/packages/code/core/environment.ts" check "$file" 2>&1 >/dev/null)
    tsv=$(core_node "$OMAC_HOME/packages/code/core/environment.ts" tsv "$file" 2>/dev/null)
    conflicts=$(env_conflicts "$tsv")
  else
    probe=$(cmd_prim env-probe "$PROJECT_ROOT" | jq -c 'select(.ok) | .result')
    [ -z "$probe" ] || draft=$(core_node "$OMAC_HOME/packages/code/core/detect.ts" <<< "$probe" | jq -c '.') || draft="null"
  fi
  prim_done "$(jq -nc --arg root "$PROJECT_ROOT" --arg content "$content" --arg sha "$sha" --arg errors "$errors" \
    --argjson conflicts "${conflicts:-[]}" --argjson draft "${draft:-null}" --arg exists "$([ -n "$sha" ] && echo 1)" \
    '{root: $root, file: (if $exists == "1" then $content else null end), sha: $sha,
      errors: ($errors | split("\n") | map(select(length > 0) | sub("^\\.omac\\.yml: "; ""))), conflicts: $conflicts, draft: $draft}')"
}

# env-propose ROOT FILE: FILE as the project's .omac.yml on branch omac-env, from its base, pushed, with its pull request
# opened once (an open one is updated by the push); omac never writes the main checkout itself. Not idempotent: each call
# pushes again.
prim_env_propose() {
  local root="${1:-}" file="${2:-}" base blob dir tree commit number url title
  prim_checkout "$root" || return
  [ -f "$file" ] || { prim_refuse "no file at $file"; return; }
  core_node "$OMAC_HOME/packages/code/core/environment.ts" check "$file" >/dev/null 2>&1 || { prim_refuse "the proposed .omac.yml is invalid"; return; }
  base=$(project_base "$root"); base=${base#origin/}
  git -C "$root" rev-parse --verify -q "refs/remotes/origin/$base" >/dev/null || { prim_fail '' "no origin/$base in $(short_path "$root")"; return; }
  blob=$(git -C "$root" hash-object -w "$file") || { prim_fail '' 'could not store the file in git'; return; }
  dir=$(mktemp -d)
  tree=$( export GIT_INDEX_FILE="$dir/index"
    git -C "$root" read-tree "origin/$base" \
      && git -C "$root" update-index --add --cacheinfo "100644,$blob,.omac.yml" \
      && git -C "$root" write-tree ) 2>/dev/null
  rm -rf -- "${dir:?}"
  [ -n "$tree" ] || { prim_fail '' 'could not build the commit'; return; }
  if [ "$tree" = "$(git -C "$root" rev-parse "origin/$base^{tree}")" ]; then prim_done '{"already":true}'; return; fi
  title="Describe the environment in .omac.yml"
  git -C "$root" cat-file -e "origin/$base:.omac.yml" 2>/dev/null && title="Update .omac.yml"
  commit=$(git -C "$root" commit-tree "$tree" -p "origin/$base" -m "$title" 2>/dev/null) \
    && git -C "$root" push -q --force origin "$commit:refs/heads/omac-env" >/dev/null 2>&1 \
    || { prim_fail '' "could not push branch omac-env of $(short_path "$root")"; return; }
  number=$(cd "$root" && gh pr list --head omac-env --state open --json number --jq '.[0].number // empty' 2>/dev/null)
  if [ -z "$number" ]; then
    url=$(cd "$root" && gh pr create --base "$base" --head omac-env --title "$title" \
      --body "The environment omac runs this project in (docs/ENVIRONMENTS.md in omac): its processes and ports, its compose services, the files copied into a worktree and its commands. Once merged, validate it in omac's Projects view: omac runs its commands only then." 2>/dev/null | tail -1)
    number=${url##*/}
    [[ "$number" =~ ^[0-9]+$ ]] || { prim_fail '' 'gh could not open the pull request'; return; }
    prim_done "$(jq -nc --argjson n "$number" --arg url "$url" '{number: $n, url: $url, opened: true}')"
    return
  fi
  prim_done "$(jq -nc --argjson n "$number" '{number: $n, opened: false}')"
}

# orchestrator PATH fresh|pause|resume: the project's orchestrator started afresh, paused or
# resumed. Not idempotent (fresh drops its conversation).
prim_orchestrator() {
  prim_checkout "$1" || return
  case "${2:-}" in fresh|pause|resume) ;; *) prim_refuse "fresh, pause or resume"; return ;; esac
  prim_whole "orchestrator-$2" "$1" "" "orchestrator_$2" "$1"
}

# stack-decide PATH DECISION: the answer to an agent held for its environment (stack_decide). Not idempotent.
prim_stack_decide() {
  prim_checkout "$1" || return
  [ -n "${2:-}" ] || { prim_refuse "no decision"; return; }
  prim_whole stack-hold "$1" "" stack_decide "$1" "$2"
}

# agent-update NAME: the agent's CLI updated (agents_update).
prim_agent_update() {
  [ -n "${1:-}" ] || { prim_refuse "no agent"; return; }
  prim_whole agent-update "" "" agents_update "$1"
}

# loop-requeue ROOT N: the loop's row of issue N back to queued at its place (loop_requeue_locked, #1285), its agent stopped
# and its worktree removed when nothing was done there. {already}: it was queued. Refused when the row is done or missing,
# has a PR, runs on a worker, or its worktree has commits or changes (the reason says which); busy (3) while loop.lock is held.
prim_loop_requeue() {
  local root="$1" number="${2:-}" lock step out rc=0
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: ${number:-?}"; return ;; esac
  prim_checkout "$root" || return
  project_load "$root"
  lock=$(loop_lock)
  lock_take "$lock" 30 "$LOOP_LOCK_AGE" || { PRIM_ERROR="the loop is busy"; return 3; }
  step=$(loop_get "$root" "$number" step)
  out=$(loop_requeue_locked "$root" "$number") || rc=$?
  lock_drop "$lock"
  [ "$rc" -eq 0 ] || { prim_refuse "$(printf '%s' "$out" | tail -n 1)"; return; }
  [ "$step" = queued ] || { { watch_core_schedules || loop_tick; } >/dev/null 2>&1; }
  prim_done "$(jq -nc --argjson already "$([ "$step" = queued ] && echo true || echo false)" '{already: $already}')"
}

# loop-control VERB ARGS…: the cockpit's control of the loop (loop_control, packages/code/lib/loop.sh), run whole as the board ran it
# (its notes; what it printed in `said`): loop-start ROOT NUMBERS K MERGE [NAME …], loop-stop|loop-clear ROOT,
# loop-approve PATH, loop-retry|loop-autopilot ROOT N. Not idempotent: loop-start queues, loop-retry runs the step again.
prim_loop_control() {
  local verb="${1:-}" fields="" arg
  case "$verb" in loop-start|loop-stop|loop-clear|loop-approve|loop-retry|loop-autopilot) ;; *) prim_refuse "no loop control ${verb:-?}"; return ;; esac
  shift
  [ $# -ge 1 ] || { prim_refuse "usage: loop-control $verb ARGS…"; return; }
  for arg in "$@"; do fields="$fields${fields:+$'\t'}$arg"; done
  prim_whole "$verb" "" "" loop_control "$verb" "$fields"
}

# night-tests start ROOT DATE | report ROOT TITLE BODY_FILE [ISSUE]: the night's suite (packages/code/lib/nighttests.sh, #1496).
# start: the whole suite of ROOT's repo on origin's main, run in a copy of its own in the background; refused when that night
# already started. report: the repair issue (ISSUE rewritten while open, a new one else) at the head of ROOT's loop:
# {number, created}. Not idempotent: report twice without ISSUE opens two issues.
prim_night_tests() {
  local action="${1:-}" root="${2:-}" out rc=0
  case "$action" in start|report) ;; *) prim_refuse "start or report: ${action:-?}"; return ;; esac
  prim_checkout "$root" || return
  shift 2
  if [ "$action" = start ]; then
    case "${1:-}" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) prim_refuse "not a date: ${1:-?}"; return ;; esac
    out=$(night_tests_start "$root" "$1") || rc=$?
    [ "$rc" -ne 2 ] || { prim_refuse "$out"; return; }
    [ "$rc" -eq 0 ] || { prim_fail "$out" "the night's suite could not start"; return; }
    prim_done '{}'
    return
  fi
  [ -n "${1:-}" ] && [ -f "${2:-}" ] || { prim_refuse "report: a title and a body file"; return; }
  case "${3:-}" in *[!0-9]*) prim_refuse "not an issue number: $3"; return ;; esac
  out=$(night_tests_report "$root" "$1" "$2" "${3:-}") || { prim_fail "$out" "the repair issue could not be written"; return; }
  prim_done "$(jq -nc --argjson n "${out% *}" --argjson c "${out#* }" '{number: $n, created: ($c == 1)}')"
}

# loop-do ACTION ARGS…: one of the loop's actions the Core's pass (packages/code/core/loopPass.ts) still asks the bash for, its exit
# code in rc (what follows it is the Core's). `projects ROOT…` gives what the pass reads of each project and of the
# settings; `pr-target` and `pr-merged` what git and GitHub say of a task's PR (loop_pr_target_json, loop_pr_merged_json).
# What an action says goes to stderr.
prim_loop_do() {
  local action="${1:-}" rc=0
  [ $# -ge 1 ] || { prim_refuse "usage: loop-do ACTION ARGS…"; return; }
  shift
  export OMAC_ORIGIN=watch
  project_declared
  case "$action" in
    projects) loop_projects_json "$@"; return ;;
    blocked)
      if [ -n "$(usage_blocked "$1")" ]; then rc=0
      elif budget_loop_blocked "$1" "$2" >&2; then rc=2
      else rc=1; fi ;;
    pr-target) loop_pr_target_json "$@"; return ;;
    pr-merged) loop_pr_merged_json "$@"; return ;;
    pr-comment) ( cd "$1" && gh pr comment "$2" --body-file "$3" ) >/dev/null 2>&1 || rc=1 ;;
    review) prim_on_stderr loop_do_review "$1" "$2" "$3"; rc=$? ;;
    qa) prim_on_stderr loop_do_qa "$1" "$2" "$3"; rc=$? ;;
    qa_lost) prim_on_stderr loop_do_qa_lost "$1"; rc=$? ;;
    merged) prim_on_stderr loop_do_merged "$1" "$2"; rc=$? ;;
    restart) prim_on_stderr update_restart; rc=$? ;;
    needs) prim_on_stderr loop_needs_told "$1" "$2" "$3" ;;
    *) prim_refuse "no loop action ${action:-?}"; return ;;
  esac
  prim_done "{\"rc\":$rc}"
}

