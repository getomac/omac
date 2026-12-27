# shellcheck shell=bash
# omac — the cockpit board's actions (packages/cockpit/serve/web), run as
# `omac dashboard --act board VALUE`: board_act (packages/cockpit/lib/board.sh) carries VALUE to board_verb
# (OMAC_HOOKS_BOARD_ACT). Sourced by bin/omac. Design: docs/COCKPIT.md.
#
# VALUE, fields separated by tabs (the last one may hold anything but a tab):
#   url|<url>                     the URL in the browser
#   ship    PATH  /  draft PATH   push and open the PR
#   pool-options PATH             its pool's accounts as JSON: which can be chosen, which is its own
#   pool-switch PATH ID           it moved to the pool account ID, conversation kept (an orchestrator: fresh start)
#   logs    PATH                  print the last lines of its front (its dev pane)
#   front-urls PATH               its front's address on localhost, then the one the
#                                 cockpit shows (the tailnet's once served)
#   front-hops PATH               the first hop between the cockpit and its front that
#                                 does not answer (front_hops), or ok URL
#   wake    PATH                  its own services started again when they were stopped for
#                                 being out of work (#758), without waiting for it
#   restart-front PATH [ENV]      its front stopped (Ctrl-C) and typed again, on
#                                 ENV (local or one of its dev:<env>) when given
#   proof   PATH [capture]        omac check's report, the front's pages captured
#                                 (with capture), its screenshots (packages/code/lib/proof.sh)
#   proof-summary PATH            its tests and lint runs, what Ship misses, the
#                                 agent's report, as JSON (packages/code/lib/proof.sh)
#   stack-hold PATH show|retry|start|cancel  an agent held because its environment did
#                                 not come up (packages/code/lib/stack.sh): the environment brought up
#                                 again, the agent started anyway (told the cause and
#                                 the log), or cancelled (worktree gone); show prints
#                                 the cause and the end of the log
#   orchestrator-fresh ROOT       its orchestrator on a new conversation, its brief,
#                                 notebook and omac's state given back (omac orchestrator --fresh)
#   orchestrator-pause ROOT       its orchestrator quit and kept from starting again
#                                 (omac orchestrator --pause)
#   orchestrator-resume ROOT      its paused orchestrator back on the same
#                                 conversation (omac orchestrator --resume)
#   commands PATH                 the / commands and skills its agent takes, as
#                                 TSV lines NAME DESCRIPTION
#   takeover ROOT N [ENV AGENT [TEXT]]  another dev's PR N continued here: a worktree on
#                                 its branch (a fork's too), the agent on TEXT; ENV
#                                 and AGENT, - for the project's last choice
#   details ROOT pr|issue N       the card's side panel: PR or issue as one JSON
#                                 object (body, checks, commits, last comments)
# The backlog's issues (ROOT, the project's main checkout; N, the issue):
#   start   ROOT N [ENV AGENT BASE [MODE [CHROME [AUTO [CHANGE]]]]]  start on it as ⌥I
#                                 does; with the side panel's choices, nothing
#                                 asks for them; ENV none: no environment brought
#                                 up (the stack off); CHROME, ignored (a slot
#                                 kept for its callers); AUTO, on|off|-: Claude's
#                                 plan approved as it arrives; CHANGE, a file: the agent does only
#                                 that change (the issue as context, no planner)
#   start-options ROOT N          what the side panel offers before a start, as
#                                 TSV lines: env|agent|base|mode:AGENT|auto|metier
#                                 NAME HINT SELECTED (auto on|off; metier without N),
#                                 then branch NAME, local BRANCH, worktree PATH
#   issue   ROOT N                open it in the browser
#   agent-update AGENT            runs the update command detected for that agent's install
#   qa PATH                       a QA run on the task's worktree (omac qa run), detached: its verdict is shown, nothing moves
#   anything else                 a terminal: agent|TARGET|PATH, a path
# The verbs the Core runs itself (seen, stop, ask, keys, plan, reply, push, commit,
# checkpoint-restore, agent-switch, feedback, clean, discard, merge, review, close,
# assign, unassign, pin, move, place, sync, ship, start…: packages/agents/core/agentActs.ts, packages/code/core/flows.ts;
# the git reads diff, previews, activity, commit-proposal, checkpoints, turn-diff,
# turn-files, commit-diff, the issue's edit and the loop-* controls: packages/code/core/coreActs.ts)
# are posted to it (POST /api/act, board_in_core) and followed to their end: docs/VERBS.md.
# TARGET is an agent's name, its tmux session (packages/agents/lib/sess.sh). Exit 1 prints the reason.
#
# You stay in the cockpit: no action opens a picker or a dialog (OMAC_BOARD;
# the side panel chose, the app confirmed), and what it starts or sends in the
# background leaves the focus on OMAC and opens no browser (OMAC_STAY). Only ⏎
# on a task (its pane, its checkout) and o (the browser) take you somewhere.

OMAC_HOOKS_BOARD_ACT="${OMAC_HOOKS_BOARD_ACT:-} board_verb"

# board_verb VERB REST VALUE: omac's verbs of the board (OMAC_HOOKS_BOARD_ACT, board_act of the cockpit).
board_verb() {
  local verb="$1" rest="$2" value="$3" path status
  case "$verb" in seen|stop|ask|keys|plan|reply|push|commit|checkpoint-restore|agent-switch|feedback|clean|discard|merge|review|close|assign|unassign|pin|move|place|sync|ship|draft|start|restart-front|orchestrator-fresh|orchestrator-pause|orchestrator-resume|agent-update|diff|previews|activity|commit-proposal|checkpoints|turn-diff|turn-files|commit-diff|edit|loop-start|loop-stop|loop-clear|loop-approve|loop-retry|loop-autopilot)
    board_in_core "$verb" "$rest"; return ;;
    stack-hold) [ "${rest##*$'\t'}" = show ] || { board_in_core "$verb" "$rest"; return; } ;;
    takeover) board_in_core takeover "$(board_takeover_args "$rest")"; return ;;
  esac
  OMAC_NOTIFY_FILE=$(mktemp "${TMPDIR:-/tmp}/omac-notes.XXXXXX") && export OMAC_NOTIFY_FILE
  case "$verb" in
    url\|*) ship_open_url "${verb#url|}" ;;
    pool-options) pool_options "$rest" ;;
    pool-switch) local id; board_fields "$rest" path id; pool_switch_manual "$path" "$id" ;;
    logs) front_logs "$rest" ;;
    front-urls) front_urls "$rest" ;;
    front-hops) front_hops_of "$rest" ;;
    wake) board_wake "$rest" ;;
    proof) board_proof "$rest" ;;
    proof-summary) board_proof_summary "$rest" ;;
    commands) board_commands "$rest" ;;
    stack-hold) stack_decide "${rest%%$'\t'*}" "${rest#*$'\t'}" ;;
    details) board_details "$rest" ;;
    issue) board_issue "$verb" "$rest" ;;
    start-options) board_start_options "$rest" ;;
    qa) board_qa "$rest" ;;
    *) project_act "$value" ;;
  esac
  status=$?
  board_notes "$status"
  return "$status"
}

# board_takeover_args REST: the board's form ROOT N [ENV AGENT [TEXT]] in the Core's order, ROOT N TEXT ENV AGENT.
board_takeover_args() {
  local root number env agent text
  board_fields "$1" root number env agent text
  case "$1" in *$'\t'*$'\t'*) printf '%s\t%s\t%s\t%s\t%s' "$root" "$number" "$text" "${env:--}" "${agent:--}" ;; *) printf '%s' "$1" ;; esac
}

# board_in_core VERB REST: a verb the Core runs itself, posted to it as the cockpit posts it and followed to its end:
# what it said on stdout, its reason on stderr when it failed. Never run here: without omac serve, it says so.
board_in_core() {
  local body
  body=$(jq -nc --arg verb "$1" --arg rest "$2" '{verb: $verb, args: ($rest | if . == "" then [] else split("\t") end)}')
  SERVE_API_TIMEOUT="${SERVE_API_TIMEOUT:-120}" serve_act_wait "$body" "$1"
}

# What notify said during the action: on a failure, its last line on stdout,
# the reason the job or the footer shows; on a success, said as usual. Said
# later (an agent started in the background), it is a notification again.
board_notes() {
  local notes="${OMAC_NOTIFY_FILE:-}" title message
  unset OMAC_NOTIFY_FILE
  [ -f "$notes" ] || return 0
  if [ "$1" -ne 0 ]; then
    tail -n 1 "$notes" | cut -f2-
  else
    while IFS=$'\t' read -r title message; do notify "$title" "$message"; done < "$notes"
  fi
  rm -f "$notes"
}

# After the worktree is gone, close its issue when GitHub did not do it. This is
# a follow-up: a refusal is notified but never turns a successful clean into a
# failed one.
board_clean_follow() {
  local root="$1" branch="$2" issue="$3" pr
  pr=$(cd "$root" && gh pr list --head "$branch" --state merged --json number --jq '.[0].number // empty' 2>/dev/null)
  [ -n "$pr" ] || return 0
  [ "$(cd "$root" && gh issue view "$issue" --json state --jq .state 2>/dev/null)" = OPEN ] || return 0
  if (cd "$root" && gh issue close "$issue" --reason completed --comment "Closed by OMAC at clean up: PR #$pr merged." >/dev/null 2>&1); then
    notify "OMAC" "Closed #$issue: PR #$pr merged"
    board_issue sync "$root" >/dev/null 2>&1
  else
    notify "OMAC" "GitHub refused to close #$issue"
  fi
  return 0
}

board_clean_follow_detached() {
  (
    trap '' HUP
    board_clean_follow "$1" "$2" "$3"
    journal_action_followed
  ) </dev/null >/dev/null 2>&1 &
}

# Clean up, then close the task's issue asynchronously when its PR is merged
# and GitHub left it open (no "Closes #N", another base). A PR closed unmerged
# leaves it open. The worktree removal itself is the cockpit job.
board_clean() { reserved_path clean "$1" board_clean_run "$@"; }

board_clean_run() {
  local path="$1" force="$2" root branch issue=""
  project_load "$path"
  root="$PROJECT_ROOT"; branch="$PROJECT_BRANCH"
  if [[ "$branch" =~ ^([0-9]+)- ]]; then
    issue="${BASH_REMATCH[1]}"
  fi
  project_worktree_remove "$path" "$force" || return 1
  [ -n "$issue" ] && board_clean_follow_detached "$root" "$branch" "$issue"
  return 0
}

# Quit an agent: the process group in the foreground of its pane gets TERM,
# KILL after 3 s, and the shell under it stays. Its conversation is in its
# transcript: opening the checkout again resumes it.
board_stop() {
  local target="$1"
  prim_agent_stop "$target" || { echo "$PRIM_ERROR"; return 1; }
  case "$(printf '%s' "$PRIM_RESULT" | jq -r '.why // empty')" in
    gone) echo "$target is gone"; return 1 ;;
    'no agent') echo "No agent runs in $target's pane"; return 1 ;;
  esac
  notify "OMAC" "Quit $target"
}

# The worktree's own services started again in the background when they are stopped: the Front menu
# opens the site, which must not wait for it.
board_wake() {
  local path="$1"
  [ -d "$path" ] || { echo "No worktree at $path"; return 1; }
  (project_load "$path" >/dev/null 2>&1; stack_worktree_stopped "$path" || idle_stack_asleep || idle_asleep "$path") || { echo "up"; return 0; }
  ( project_load "$path" >/dev/null 2>&1; idle_stack_wake; stack_wake "$path"; idle_wake "$path" && project_open "$path" ) </dev/null >/dev/null 2>&1 &
  echo "waking"
}

# Work back to the agent: your note, then what the branch's PR needs.
board_feedback() { reserved_path feedback "$1" board_feedback_run "$@"; }

board_feedback_run() {
  feedback_compose "$1" "$2" || { echo "Nothing to send: write a message"; return 1; }
  sess_agent_send "$1" "$FEEDBACK_TEXT" prompt stay || return
  case "$2" in ''|'!'*|/*) return 0 ;; esac
  [ "${OMAC_ORIGIN:-terminal}" = watch ] || qa_outcome "$(project_realpath "$1")" sent_back user "$2"
}

# What feedback types into the agent of $1, NOTE $2, in FEEDBACK_TEXT: a shell (!) or slash (/)
# command as typed; else the note and what its PR needs (red CI, changes asked, conflicts); with
# neither, nothing (returns 1: omac no longer asks an agent for its report).
feedback_compose() {
  local path="$1" note="$2" number ci review mergeable draft need context="" text resume
  project_load "$path"
  IFS=$'\t' read -r number ci review mergeable draft < <(awk -F'\t' -v b="$PROJECT_BRANCH" \
    '$3 == b { print $1 "\t" $4 "\t" $5 "\t" $6 "\t" $7; exit }' "$(pr_status_cache "$PROJECT_ROOT")" 2>/dev/null)
  if [ -n "$number" ]; then
    need=$(pr_needs "$ci" "$review" "$mergeable" "$draft")
    case "$need" in ci|changes|conflicts) context=$(pr_feedback_text "$number" "$path" "$need") ;; esac
    [ -z "$context" ] || context="[omac] $context"
  fi
  # A shell command (!) or a slash command (/) goes as typed: anything after it
  # would be part of the command.
  case "$note" in '!'*|/*) FEEDBACK_TEXT="$note"; return ;; esac
  text="$note"
  [ -n "$context" ] && text="${text:+$text

}$context"
  [ -n "$text" ] || return 1
  # Back after a while on a worktree that holds work: where it stands first (#812).
  resume=$(resume_text "$path")
  [ -z "$resume" ] || text="$text

[omac] $resume"
  FEEDBACK_TEXT="$text"
}

# feedback_compose for a task a worker runs (remote-tasks, #1158), whose worktree is not here: from
# its project ROOT and BRANCH, NOTE as typed for a ! or / command, else the note and what the PR of
# BRANCH needs, in FEEDBACK_TEXT; nothing (returns 1) with neither. No resume text: that reads the
# worktree, on the worker.
feedback_remote_compose() {
  local root="$1" branch="$2" note="$3" number ci review mergeable draft need context="" text
  case "$note" in '!'*|/*) FEEDBACK_TEXT="$note"; return ;; esac
  IFS=$'\t' read -r number ci review mergeable draft < <(awk -F'\t' -v b="$branch" \
    '$3 == b { print $1 "\t" $4 "\t" $5 "\t" $6 "\t" $7; exit }' "$(pr_status_cache "$root")" 2>/dev/null)
  if [ -n "$number" ]; then
    need=$(pr_needs "$ci" "$review" "$mergeable" "$draft")
    case "$need" in ci|changes|conflicts) context=$(pr_feedback_text "$number" "$root" "$need" "$branch") ;; esac
    [ -z "$context" ] || context="[omac] $context"
  fi
  text="$note"
  [ -n "$context" ] && text="${text:+$text

}$context"
  [ -n "$text" ] || return 1
  FEEDBACK_TEXT="$text"
}

# board verb `commands PATH`: the / commands the worktree's agent takes, as
# TSV lines NAME DESCRIPTION, for the chat's / list. Its kind is its newest
# transcript's (Claude Code without one). Claude Code: the skills its
# session lists (skill_listing in the transcript), plugins' and the
# project's included; then the built-ins.
# A task a worker runs reads the copy of its transcript kept here, pinned by
# transcripts/<session> (packages/workers/core/relay.ts); with no transcript, the built-ins.
board_commands() {
  local path="$1" found="" kind file
  if [ -d "$path" ]; then found=$(transcript_find "$path")
  else found=$(board_remote_transcript "$path"); fi
  kind="${found%%$'\t'*}"; file="${found#*$'\t'}"
  [ -n "$found" ] || kind=claude
  case "$kind" in
    claude)
      [ -n "$found" ] && grep -F '"skill_listing"' "$file" 2>/dev/null \
        | jq -r 'select(.type == "attachment" and .attachment.type == "skill_listing")
            | .attachment | ("\n" + (.content // "")) as $listed
            | (.names // [])[]
            | . as $name
            | (($listed | split("\n- " + $name + ":")[1] // "" | split("\n- ")[0]) // "") as $about
            | [$name, ($about | gsub("\\s+"; " ") | sub("^ "; ""))] | @tsv' 2>/dev/null
      board_builtins clear "Start a new conversation" compact "Summarize the conversation to free context" \
        context "What fills the context" model "Switch the model" usage "Plan usage and limits" \
        memory "Edit the memory files" mcp "MCP servers" ;;
  esac | awk -F '\t' '!seen[$1]++'
}

# `kind<TAB>file` of the transcript copied here for the task a worker runs at PATH; nothing otherwise.
board_remote_transcript() {
  local row session file
  row=$(state_remote_row "$1") || return 0
  session=$(printf '%s\n' "$row" | cut -f 8)
  case "$session" in ''|-|*/*) return 0 ;; esac
  file=$(head -n 1 "$(project_state transcripts)/$session" 2>/dev/null)
  [ -n "$file" ] && [ -f "$file" ] || return 0
  case "$file" in *.codex.jsonl) printf 'codex\t%s\n' "$file" ;; *) printf 'claude\t%s\n' "$file" ;; esac
}

# The transcript of a task a worker runs, in place of a local one (transcript_find, OMAC_HOOKS_TRANSCRIPT, #1722): `omac transcript
# PATH` and the companion's transcript tool read its relayed copy. A worktree here is never a worker's task.
board_transcript_hook() {
  local found
  [ -d "$1" ] && return 1
  found=$(board_remote_transcript "$1")
  [ -n "$found" ] || return 1
  printf '%s\n' "$found"
}
OMAC_HOOKS_TRANSCRIPT="${OMAC_HOOKS_TRANSCRIPT:-} board_transcript_hook"

board_builtins() {
  while [ $# -ge 2 ]; do printf '%s\t%s\n' "$1" "$2"; shift 2; done
}

# What the side panel shows of a PR or an issue, in one shape for both; long
# lists cut to their last items and long texts to a few hundred characters.
board_details() {
  local root kind number
  board_fields "$1" root kind number
  [ -d "$root" ] || { echo "No project at $root"; return 1; }
  case "$number" in ''|*[!0-9]*) echo "No number"; return 1 ;; esac
  local notes='[.comments[-5:][]? | {author: .author.login, body: (.body // "")[0:900], createdAt}]'
  case "$kind" in
    pr)
      (cd "$root" && gh pr view "$number" --json number,title,body,url,state,author,createdAt,updatedAt,isDraft,labels,assignees,reviewDecision,headRefName,baseRefName,additions,deletions,changedFiles,commits,statusCheckRollup,reviews,comments \
        --jq "{number, title, body, url, state, author: .author.login, createdAt, updatedAt, draft: .isDraft,
               labels: [.labels[]?.name], assignees: [.assignees[]?.login], reviewDecision,
               head: .headRefName, base: .baseRefName, additions, deletions, files: .changedFiles,
               commits: [.commits[-8:][]? | {oid: .oid[0:7], headline: .messageHeadline}],
               checks: [.statusCheckRollup[]? | {name: (.name // .context), state: (.conclusion // .state // .status // \"\")}],
               reviews: [.reviews[-5:][]? | {author: .author.login, state, body: (.body // \"\")[0:900], createdAt: .submittedAt}],
               comments: $notes}") 2>/dev/null || { echo "GitHub did not answer for PR #$number"; return 1; } ;;
    issue)
      (cd "$root" && gh issue view "$number" --json number,title,body,url,state,author,createdAt,updatedAt,labels,assignees,comments \
        --jq "{number, title, body, url, state, author: .author.login, createdAt, updatedAt,
               labels: [.labels[]?.name], assignees: [.assignees[]?.login], comments: $notes}") 2>/dev/null \
        || { echo "GitHub did not answer for issue #$number"; return 1; } ;;
    *) echo "details: pr or issue"; return 1 ;;
  esac
}

# The choices an issue's start needs, for the side panel to show at
# once: environments, agents, base branches (the last choice or the default
# marked), the branch the start would create, and what is already there.
board_start_options() {
  local root number title last current localb="" wt e a m front
  board_fields "$1" root number
  [ -d "$root" ] || { echo "No project at $root"; return 1; }
  case "$number" in *[!0-9]*) echo "No issue number"; return 1 ;; esac
  project_load "$root"
  if [ -n "$number" ]; then
    wt=$(issue_worktree "$number")
    [ -n "$wt" ] && printf 'worktree\t%s\n' "$wt"
    localb=$(issue_local_branch "$number")
    [ -n "$localb" ] && printf 'local\t%s\n' "$localb"
    title=$(issue_list | awk -F'\t' -v n="$number" '$1 == n { print $2; exit }')
    printf 'branch\t%s\n' "${localb:-$(issue_branch_name "$number" "$title")}"
  fi

  last=$(project_start_env)
  [ "${PROJECT_START_ENV:-}" = none ] && last=none
  # The local env's hint: docker, else its front's command; none when it has neither (no package.json, no dev of its own).
  front="${PROJECT_DEV:-}"
  project_dev_is_default && [ ! -f "$PROJECT_ROOT/package.json" ] && front=""
  printf 'env\tlocal\t%s\t%s\n' "$([ "$PROJECT_DOCKER" = 1 ] && echo docker || echo "$front")" "$([ "$last" = local ] && echo 1)"
  while read -r e; do
    [ -n "$e" ] && printf 'env\t%s\t%s\t%s\n' "$e" "${PROJECT_DEV:-dev}:$e" "$([ "$last" = "$e" ] && echo 1)"
  done <<< "$(project_envs)"
  # The project's default is None (Settings › Projects › Workflow): the Start opens on it.
  [ "$last" = none ] && printf 'env\tnone\t\t1\n'

  current=$(project_issue_agent_get)
  while read -r a; do
    [ -n "$a" ] || continue
    printf 'agent\t%s\t\t%s\n' "$a" "$([ "$current" = "$a" ] && echo 1)"
    last=$(mode_get "$a")
    modes_of "$a" | while read -r m; do
      printf 'mode:%s\t%s\t%s\t%s\n' "$a" "$m" "$(mode_hint "$a" "$m")" "$([ "$last" = "$m" ] && echo 1)"
    done
  done <<< "$(project_issue_agents)"
  # The autopilot (#1121), for every agent: on, the plan approved as it arrives and the loop merges; off, a normal task.
  last=$(project_auto_plan_default)
  for e in on off; do
    printf 'auto\t%s\t%s\t%s\n' "$e" "$(project_auto_plan_hint "$e")" "$([ "$last" = "$e" ] && echo 1)"
  done

  last=$(project_stack_wait_default)
  for e in bg off; do
    printf 'stack\t%s\t%s\t%s\n' "$e" "$(project_stack_wait_hint "$e")" "$([ "$last" = "$e" ] && echo 1)"
  done

  # The machine (#1155, OMAC_WORKERS=on): automatic (omac places the task, #1204) once a worker is paired, this one, or a paired
  # worker; the project's PROJECT_WORKER is the one preselected, else automatic.
  if [ "${OMAC_WORKERS:-}" = on ]; then
    local paired chosen_machine
    paired=$(awk -F'\t' '$4 == "worker" { print $1 }' "$(serve_devices_file)" 2>/dev/null)
    case "${PROJECT_WORKER:-}" in ''|vps) chosen_machine=auto ;; *) chosen_machine=$PROJECT_WORKER ;; esac
    [ -n "$paired" ] || chosen_machine=vps
    [ -z "$paired" ] || printf 'machine\tauto\t\t%s\n' "$([ "$chosen_machine" = auto ] && echo 1)"
    printf 'machine\tvps\t\t%s\n' "$([ "$chosen_machine" = vps ] && echo 1)"
    while read -r e; do
      [ -n "$e" ] && printf 'machine\t%s\t\t%s\n' "$e" "$([ "$chosen_machine" = "$e" ] && echo 1)"
    done <<< "$paired"
  fi

  # Claude only: its --effort for the task; default passes none.
  last=$(project_claude_effort_default)
  for e in default low medium high xhigh max; do
    printf 'effort\t%s\t%s\t%s\n' "$e" "$(project_claude_effort_hint "$e")" "$([ "$last" = "$e" ] && echo 1)"
  done

  # Claude only: its model for the task; default runs its mode's planner and coder.
  printf 'model\tdefault\t%s\t1\n' "$(omac_text mode.model_default)"
  modes_claude_models | grep '^claude-' | while read -r e; do
    printf 'model\t%s\t%s\t\n' "$e" "$(modes_model_label "$e")"
  done

  # Without an issue, the metiers a free session may start on (packages/code/core/metiers.ts), none selected, then
  # where each comes from (omac or project) and its model.
  [ -n "$number" ] || metiers_node list "$PROJECT_ROOT" 2>/dev/null \
    | jq -r '.metiers[]? | ["metier", .name, (.description | gsub("[\t\n\r]+"; " ")), "", .source, (.model // "")] | @tsv' 2>/dev/null

  # A local branch is picked back up, or a project folder has no repo (#1466): no base to choose.
  [ -n "$localb" ] && return 0
  project_has_repo "$PROJECT_ROOT" || return 0
  current=$(project_base "$PROJECT_ROOT"); current="${current#origin/}"
  git -C "$PROJECT_ROOT" for-each-ref --sort=-committerdate --count=40 \
      --format='%(refname:lstrip=3)%09%(committerdate:relative)' refs/remotes/origin \
    | awk -F'\t' -v OFS='\t' -v base="$current" '$1 != "HEAD" { print "base", $1, $2, ($1 == base ? 1 : "") }'
}

# A QA run started from the cockpit, outside the loop: detached, since it lasts minutes; its verdict lands in
# qa_verdicts and the cockpit shows it.
board_qa() {
  pid_is "$(qa_pid_file "$1")" '*omac*' && { echo "A QA run is already running on $1"; return 1; }
  ( trap '' HUP; "$OMAC_HOME/bin/omac" qa run "$1" ) >/dev/null 2>&1 </dev/null &
  echo "QA started on $1"
}

# ── Backlog ─────────────────────────────────────────────────────────────────

# The Next list of the loaded project, a domain of omac.db (state_rows, state_next_edit).
board_next_domain() { printf 'next-%s' "$(state_slug "${PROJECT_AGENT_LABEL:-$PROJECT_LABEL}")"; }

board_next_pinnable() {
  local root="$1" number="$2" status
  awk -F'\t' -v n="$number" '$1 == n { found = 1 } END { exit !found }' "$(issue_cache "$root")" 2>/dev/null && return 0
  PROJECT_ROOT="$root" issue_list --fresh >/dev/null
  awk -F'\t' -v n="$number" '$1 == n { found = 1 } END { exit !found }' "$(issue_cache "$root")" 2>/dev/null && return 0
  status=$(cd "$root" && gh issue view "$number" --json state --jq .state 2>/dev/null)
  case "$status" in
    CLOSED) echo "#$number is closed on GitHub: not pinned" ;;
    OPEN) echo "#$number is open, but the issue list could not be refreshed or has more than 200 issues: not pinned" ;;
    *) echo "#$number does not exist in this project: not pinned" ;;
  esac
  return 1
}

board_next_kept() {
  state_rows "$1" | grep -qxF "$2" && return 0
  echo "#$2 could not stay in Next: it is no longer open or has already started"
  return 1
}

# board_start_worker: the loaded project's worker when a Start of it that names no machine is the Core's to run (#1201):
# PROJECT_WORKER with workers on. Empty (this machine starts it, as before) without them, and for the Start the Core
# itself hands to issue-start, which names vps.
board_start_worker() {
  case "${OMAC_WORKERS:-}" in on|1) ;; *) return 0 ;; esac
  case "${PROJECT_WORKER:-}" in ''|vps) return 0 ;; esac
  printf '%s\n' "$PROJECT_WORKER"
}

# board_core_start ROOT N FIELDS: the Start of issue N asked of the Core (POST /api/act, verb start, no machine: the Core
# takes the project's PROJECT_WORKER, packages/code/core/flows.ts startMachine), followed until its job ends. What the job said on
# stdout, its reason on stderr when it failed; a worker offline is a Start done, said "… is offline: …".
board_core_start() {
  local root="$1" number="$2" fields="$3" body
  body=$(jq -nc --arg root "$root" --arg number "$number" --arg fields "$fields" \
    '($fields | if . == "" then [] else split("\t") end) as $given
     | {verb: "start", args: ([$root, $number] + $given[0:11] + [range(11 - ($given[0:11] | length)) | "-"] + ["-"])}')
  SERVE_ACT_POLL="${BOARD_CORE_START_POLL:-2}" serve_act_wait "$body" "the start of #$number" "${BOARD_CORE_START_WAIT:-1900}"
}

# board_core_act BODY VALUE: a verb asked of the Core as the cockpit asks it (POST /api/act with BODY), which reaches the
# agent of a task where it runs, its tmux here or its worker (#1336); its job followed to its end. Without omac serve, VALUE
# runs here (board_act).
board_core_act() {
  serve_running || { board_act "$2"; return; }
  SERVE_API_TIMEOUT="${SERVE_API_TIMEOUT:-120}" serve_act_wait "$1" "$(jq -r '.verb' <<< "$1")"
}

board_issue() {
  local verb="$1" root number arg
  board_fields "$2" root number arg
  [ -d "$root" ] || { echo "No project at $root"; return 1; }
  project_load "$root"
  case "$verb" in sync) ;; *) case "$number" in ''|*[!0-9]*) echo "No issue number"; return 1 ;; esac ;; esac
  case "$verb" in
    start)
      local env agent base mode chrome auto budget change stack effort model machine
      board_fields "$arg" env agent base mode chrome auto budget change stack effort model machine
      # A Start on a worker (#1155) is the Core's (packages/code/core/flows.ts startOnWorker): refused here rather than run on this machine.
      case "$machine" in ''|-|vps) ;; *) echo "#$number starts on $machine from the cockpit only (omac serve): this command starts a task on this machine"; return 1 ;; esac
      # One that names no machine, of a project on a worker (#1201: the loop, the orchestrator's start), is asked of the Core.
      case "$machine" in ''|-) [ -z "$(board_start_worker)" ] || { board_core_start "$root" "$number" "$arg"; return; } ;; esac
      [ "$env" = - ] && env=""
      [ "$agent" = - ] && agent=""
      [ "$base" = - ] && base=""
      [ "$mode" = - ] && mode=""
      # The slot of the old Chrome choice: ignored. A change file in its
      # place is a caller from before the choice.
      case "$chrome" in headless|on|off|-|"") ;; *) change="$chrome"; auto="" ;; esac
      # The task in autopilot (on, off; - the project's default, #1121), the same way.
      case "$auto" in on|off) ;; -|"") auto="" ;; *) change="$auto"; auto="" ;; esac
      case "$budget" in wait|off|allow) ;; -|"") budget="" ;; *) change="$budget"; budget="" ;; esac
      # Waiting for the stack and Claude's effort (#938), after the change file; - or empty: the settings.
      [ "$change" = - ] && change=""
      case "$stack" in on|off|bg) ;; *) stack="" ;; esac
      case "$effort" in low|medium|high|xhigh|max|default) ;; *) effort="" ;; esac
      # Claude's model for the task, in place of its mode's planner and coder; - or empty: the mode's.
      case "$model" in -|*[!A-Za-z0-9._:@-]*) model="" ;; esac
      # No environment (none, the Start's None): the stack off, nothing brought up and no front,
      # the project's default env kept for a front started later from the card.
      [ "$env" = none ] && { env=""; stack=off; }
      case "$budget" in
        wait) budget_wait_set "$root" "$number" on || return 1 ;;
        allow) budget_update "$root" "$number" '.wait = true | .allow = true' || return 1 ;;
        off) budget_wait_set "$root" "$number" off; budget_unhold "$root" "$number" ;;
      esac
      OMAC_START_ENV="$env" OMAC_START_AGENT="$agent" OMAC_START_BASE="$base" OMAC_START_MODE="$mode" \
        OMAC_START_AUTO="$auto" OMAC_START_CHANGE="$change" \
        OMAC_START_STACK="$stack" OMAC_START_EFFORT="$effort" OMAC_START_MODEL="$model" issue_act "$root" "$number" ;;
    issue) issue_act "$root" "open"$'\t'"$number" ;;
    sync) PROJECT_ROOT="$root" issue_list --fresh >/dev/null; state_backlog ;;
  esac
}
