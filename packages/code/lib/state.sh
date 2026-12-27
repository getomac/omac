# shellcheck shell=bash
# omac — the cockpit's state: what every task is at. The bash reads tmux, git and the caches
# (state_observe_facts); the Core computes tasks, task-facts, queue and checkouts and writes them
# into omac.db (packages/code/core/observe.ts, #1378). Sourced by bin/omac. Design: docs/COCKPIT.md.
#
# omac.db is the one copy of the state (#1378): the bash reads a domain with state_rows, as a TSV table with a header
# line naming its columns (read them by name: columns may be added), "-" for an empty field, and hands the rows it
# builds to the Core with state_put. `watch.beat` is touched on every pass: its age tells whether the state is live.
#
# tasks       — one row per linked worktree of every project (a task), and one
#               per main checkout an agent runs in:
#   stage       toi (agent blocked) | working | ship (commits or changes, no PR)
#               | review (open PR) | merge (PR ready) | cleanup (PR merged or closed)
#               | main (an agent resting in a project's main checkout)
#               | idle (nothing of the above: an agent done with nothing to ship,
#               or a worktree without agent nor work)
#               | parked (set aside by park, #911: out of Needs you, the loop and the queue)
#   project root path branch issue title
#   agent agent_status since pane        the agent in the worktree, `since` epoch
#   ahead added removed dirty            vs the project base; dirty 0/1
#   pr pr_url ci review mergeable draft  the open PR of the branch; once merged and to clean up, pr_url alone keeps the merged PR's
#   head pr_head                         the worktree's HEAD and the open PR's head on GitHub (- unknown):
#   started_at merged_at                 ISO time of the first agent start in the worktree (kept across restarts), and of its PR merge; - when unknown
#                                        a ci verdict is the HEAD's only when they match
#   checks                               its checks done/total (ci pending: how far it is), - without
#   account                              the account its agent runs on when the subscription pool gave it one
#                                        (packages/agents/lib/pool.sh, `claude-perso`); - without
#   session turn                         the agent's session id and its turn in it, as its hook last wrote them
#                                        (sess_status_set, #1012); - without
#   attention attention_actor attention_ack
#                                        why the task needs someone (plan, permission, question, report: what its
#                                        agent waits on, as its hook saw it or its report asks, #1357; blocked: a
#                                        blocked agent of unknown kind; finished, setup, ci,
#                                        conflict, changes, review, merge, ship, idle, toi), who is expected to act
#                                        (you, loop: the loop does it, - nobody) and what closes it (answer: your
#                                        reply to the agent; look: opening its card or session): one rule for the
#                                        cockpit's counts, the Dock badge and the menu bar (task_attention, #1060).
#                                        A look takes it out at once, unless it asks: a look never answers a question
#   port                                 the dev server listening from the worktree
#   unpushed                             commits not pushed to its open PR ("-": no PR)
#   upstream                             commits not on its branch on GitHub (origin/<branch>);
#                                        "-": the branch was never pushed
#   asks                                 the question its agent's report asks, during its
#                                        last turn: it waits on you, opened or not
#   main                                 1: the project's main checkout, a task while an
#                                        agent runs in it (toi, working or main), never shipped
#   orchestrator                         1: that agent is the project's orchestrator
#   fresh                                1: its orchestrator could start afresh
#                                        (packages/code/lib/orchestrator.sh), context: its
#                                        context grew by 200000 tokens
#   paused                               1: its orchestrator is paused (omac orchestrator --pause); the
#                                        main checkout's row is kept without an agent, paused or not
#                                        (#993), start-stalled:WHY when Claude refused to resume its
#                                        conversation (orchestrator_refused, packages/code/lib/orchestrator.sh)
#   stream                               "MODE MODEL" of a task's stream-json bridge,
#                                        as its bridge reports them; - when none runs
#   mode                                 the work mode the task was started in (plan-code, plan,
#                                        code, prompt); - for a checkout never started by omac
#   front                                where its dev server opens
#   signin                               1: its agent's screen asks to sign in again
#                                        (sess_signin_mark): blocked, Sign in expired
#   dev                                  its front in its tmux session: up, or down when
#                                        its dev pane is back to a shell (stopped, crashed)
#   env                                  the env its front runs against: local or a dev:<env>
#   envs                                 the project's dev:<env> envs, comma-separated
#   admin                                its stack's WordPress admin (wp-admin), when it has one
#                                        (admins.tsv, state_admins)
#   pages                                the front pages its agent reported (--page),
#                                        comma-separated
#   held                                 its Start held by the setup audit (packages/code/lib/setup.sh):
#                                        setup (waits on you: toi), fixing or resuming; or its
#                                        agent held for the environment (packages/code/lib/stack.sh): stack:REASON
#                                        (working); or its environment that did not come up, a warning
#                                        that never waits on you: stack-failed:REASON (#1320); or its
#                                        agent asked to start with no status yet (agent_start_list):
#                                        starting (working), start-stalled:CAUSE past 300 s (toi);
#                                        started (working) once it wrote one, until the agents read show it; or its own services
#                                        coming back (stack_wake, #758): waking (the stage is unchanged); or
#                                        set aside by park (packages/code/core/parked.ts, #911): parked (stage parked, working
#                                        while an agent still works), until unpark or its PR merged; or put to sleep
#                                        for being idle (packages/code/core/asleep.ts, #924): asleep:SINCE (the stage is unchanged), until a
#                                        message wakes its agent (idle_wake); or the lease of its worker that is not
#                                        live (#1157): worker-silent (the stage is unchanged), worker-lost (waits on
#                                        you: wait, resume elsewhere or abandon), worker-waited (the user waits for it);
#                                        or its agent died in its turn on its worker (#1964): agent-gone (waits on you)
#   report                               what its agent reported (omac report) during its
#                                        last turn: done, blocked or needs_review; none when
#                                        that turn ended (done) without a report: it waits
#                                        on you, seen or not, "stopped without a report"
#   source                               where the card reads what its agent says: report
#                                        (report.json), screen (a menu read on its screen,
#                                        the fallback), - (nothing to read)
#   worker                               the worker that runs it (remote-tasks, #1156: its path is on that machine,
#                                        its git columns and its agent's status relayed); - on this machine
#   front_note                           on a worker, why its front, up there (dev up), has no address on the
#                                        tailnet (Tailscale refused, not installed: #1290); - otherwise
#   target                               the branch its PR goes to: base when set, else the project's base (#1673)
#   front_env                            undeclared when its project declares no front (no dev command, no .omac.yml
#                                        process, no package.json: omac env detect proposes one, #1808); - otherwise
#   after_merge                          once GitHub merged its PR (#2046), what its branch still holds: dirty (changes not
#                                        committed), commits (made after the PR's head), resumed (its agent went on after
#                                        the merge), clean (nothing: omac removes the worktree by itself); - otherwise
# backlog     — open issues: project root number title assignees labels mine
#               started next (rank in next-<project>, "-" if not pinned)
#               updated (when GitHub last changed the issue, from issue-versions-<project>.tsv, "-" if unknown)
#               role (the repo's role in a project of several repos, #1526, "-" otherwise)
# reviews     — open PRs of others: project root number title author branch
#               draft ci review mergeable url requested (1: your review asked) worktree checks
#               reviewed (1: your latest review is in, approved, changes or a comment)
# queue       — the agents' queue, Next: project root running limit number title
#               next_project next_root. running: the tasks whose agent runs (toi,
#               working, or a live agent), main checkouts and parked tasks aside; limit:
#               OMAC_MAX_AGENTS (0: none). Per project, the issue to start when an
#               agent frees up: the first of its Next, else the first of another
#               project's (next_project, next_root). The row without a project
#               offers the first of any Next. blocked: why nothing starts
#               ("-": nothing stops it), an agent's window at OMAC_USAGE_STOP.
# usage-warnings.tsv — the usage windows at OMAC_USAGE_WARN or more (packages/agents/lib/usage.sh):
#               id name label percent resets running stop (1: at OMAC_USAGE_STOP or
#               more). The cockpit's Needs you shows one card per row; a card hidden
#               with its × comes back when its window resets or reaches the stop.
# update.json — OMAC itself (update.sh), one JSON object: behind (commits
#               of OMAC_HOME's upstream not pulled, as of its last fetch),
#               restart (commits pulled since omac serve started, or 1 when it
#               runs another one), pending and pulled (those commits, newest
#               first, 20 at most: sha subject), head, agents (the agents' CLIs
#               behind or below OMAC's minimum, packages/agents/lib/agents.sh: name label current
#               latest method command min behind below_min).
# loop        — the issues `omac loop` runs (packages/code/lib/loop.sh): project root number
#               title step (queued working review fixing shipped ready merged
#               done needs) need (why it needs you; for fixing, the step it
#               returns to) path pr fixes since parallel merge stopped notified
#               back name (the loop's name). Written by the loop only, not by omac watch's state pass.
# anomalies   — what omac finds wrong by itself (packages/code/lib/anomaly.sh): kind key project
#               first last count evidence status (open | cleared | ignored:<epoch> |
#               issue:<N>). Written by omac watch (anomaly_tick, in the background), read by omac anomalies.
# checkouts   — headless, the main checkout of each project with an orchestrator (state_checkout_line, #939), what
#               its orchestrator hears of when the user pushes or pulls without it: project root branch base
#               ahead behind (commits vs the branch's upstream, - without one) dirty (0/1) origin (oid of the upstream)
#               served (HEAD of OMAC_HOME, the version in service) pending (commits of base that omac update
#               would bring, - when OMAC_HOME is not this project's repository). Written by the Core (packages/code/core/observe.ts).
# projects.tsv — every project omac knows, as project_paths lists them:
#               kind (declared | repo | found) root project repo (1 with a git repo, empty for a folder, #1466) role (a
#               repo of a declared project whose root is elsewhere, #1526: its project's folder name and its role). A project
#               with no task, issue nor PR is one too.
#
# Network: every 60 s the open and lately closed PRs of each GitHub project, every
# 5 min its issues and merged PRs, in the background so agents stay at 3 s.
# `omac state --refresh` (⌘R) asks OMAC Core to read GitHub now (github.request) and rebuilds.
# The queue has one writer: packages/code/core/observe.ts, with the tasks (state_tasks) or alone (state_queue).
# Next edits and pruning share next-<project>.tsv.lock.

state_logs_trim() {
  local file
  state_log_trim "$(state_file supervise.tsv)" 5000 header
  state_log_trim "$(state_file notify.log)" 2000
  state_log_trim "$(state_file serve.log)" 5000
  for file in "$(project_state setup)"/*.log; do state_log_trim "$file" 2000; done
  anomaly_offsets_forget
  state_prompts_purge
}

# The agents/NAME.prompt of sessions that no longer exist, a day old: state_prompts reads each one every pass.
state_prompts_purge() {
  local live file name
  command -v tmux >/dev/null 2>&1 || return 0
  live=$'\n'$(tmx list-sessions -F '#{session_name}' 2>/dev/null)$'\n' || return 0
  [ "$live" != $'\n\n' ] || return 0
  for file in $(find "$(project_state agents)" -maxdepth 1 -name '*.prompt' -mtime +0 2>/dev/null); do
    name="${file##*/}"; name="${name%.prompt}"
    case "$live" in *$'\n'"$name"$'\n'*) ;; *) rm -f "$file" ;; esac
  done
  return 0
}

# Main checkouts with a GitHub origin, as `root<TAB>label`.
state_gh_projects() {
  local root
  project_paths | while IFS=$'\t' read -r _ root; do
    case "$(git -C "$root" remote get-url origin 2>/dev/null)" in
      *github.com*) project_load "$root"; printf '%s\t%s\n' "$root" "$PROJECT_LABEL" ;;
    esac
  done
}

# ── Network (background) ────────────────────────────────────────────────────

# OMAC Core reads GitHub (packages/code/core/sync.ts) and writes the caches below; github.beat is
# its latest pass, fresh when younger than 10 minutes.
state_github_fresh() {
  [ -n "$(find "$(state_file github.beat)" -mmin -10 2>/dev/null)" ]
}

# Core wrote new caches (github.synced): the views built from them are rebuilt, in the background.
state_github_changed() {
  [ -f "$(state_file github.synced)" ] && ! [ "$(state_file github.seen)" -nt "$(state_file github.synced)" ]
}

# One pass over what the Core does not do, optionally slow too ($1: slow), shared with the
# manual benchmark: purging, and the views built from the GitHub caches (state_relay).
state_net_pass() {
  if [ "${1:-}" = slow ]; then
    state_purge
  fi
  state_relay
}

# The views built from the GitHub caches, project by project (#1733): the needs of your PRs (watch_prs_project), the
# backlog (state_backlog_project) and the reviews (state_reviews_project), as watch_prs, state_backlog and state_reviews
# make them. A project whose inputs did not change since the pass before gives what it gave then (relay-SLUG.key and
# relay-SLUG.out) and runs nothing. Its inputs are read for all the projects at once: the stamps of its git (config,
# branches, worktrees) and of the settings by one stat, its GitHub caches by one cksum (the sync touches them even
# unchanged), its Next list, its issue groups and its CI fixes from one read each. A need it gave that pr-needs no
# longer holds makes it read again, so that what is new is told as watch_prs would.
state_relay() {
  local statedir paths root slug i line globals="" stats sums prev first="" cifixes nexts groups gh="" key base stored
  local head flag label nextdomain wt me block hit needs="" backlog="" reviews="" rest tmp
  local roots=() slugs=() stamps=() checks=() statfiles=() sumfiles=()
  statedir=$(state_file x); statedir="${statedir%/x}"
  paths=$(project_paths)
  while IFS=$'\t' read -r _ root; do
    [ -n "$root" ] || continue
    roots+=("$root"); slugs+=("${root//[^A-Za-z0-9]/_}")
  done <<< "$paths"
  ! command -v gh >/dev/null 2>&1 || gh=1
  prev=$(state_rows pr-needs)
  state_has pr-needs || first=1
  cifixes=$(state_rows ci-fixes)
  nexts=$(state_rows_stamp next-)
  groups=$(issue_group_core active)
  statfiles=("$statedir/project-settings.tsv" "$statedir/project-account" "$statedir/gh-login" "$OMAC_HOME/config.sh")
  for i in ${roots[@]+"${!roots[@]}"}; do
    root="${roots[$i]}"; slug="${slugs[$i]}"
    statfiles+=(/dev/null "$root/.git/config" "$root/.git/HEAD" "$root/.git/packed-refs" "$root/.git/refs/heads" "$root/.git/worktrees" \
      "$root/.git/worktrees/"*/HEAD "$root/.omac" "$root/.omac.yml")
    sumfiles+=(/dev/null "$statedir/prs-full-$slug.tsv" "$statedir/issues-$slug.tsv" "$statedir/issue-versions-$slug.tsv")
  done
  [ "${#roots[@]}" -eq 0 ] || {
    if on_linux; then stats=$(stat -c '%n %y %s' "${statfiles[@]}" 2>/dev/null)
    else stats=$(stat -f '%N %Fm %z' "${statfiles[@]}" 2>/dev/null); fi
    sums=$(cksum "${sumfiles[@]}" 2>/dev/null)
  }
  i=-1
  while IFS= read -r line; do
    case "$line" in /dev/null\ *) i=$((i + 1)); stamps[$i]=""; continue ;; esac
    if [ "$i" -lt 0 ]; then globals="$globals$line"$'\n'; else stamps[$i]="${stamps[$i]}$line"$'\n'; fi
  done <<< "${stats:-}"
  i=-1
  while IFS= read -r line; do
    case "$line" in *' /dev/null') i=$((i + 1)); checks[$i]=""; continue ;; esac
    [ "$i" -lt 0 ] || checks[$i]="${checks[$i]}$line"$'\n'
  done <<< "${sums:-}"
  for i in ${roots[@]+"${!roots[@]}"}; do
    root="${roots[$i]}"; slug="${slugs[$i]}"
    base="$globals"$'\x1f'"${stamps[$i]:-}"$'\x1f'"${checks[$i]:-}"$'\x1f'"$gh $first"$'\x1f'
    while IFS= read -r line; do case "$line" in "$root"$'\t'*) base="$base$line"$'\n' ;; esac; done <<< "$groups"
    base="$base"$'\x1f'
    while IFS= read -r line; do case "$line" in "$root#"*) base="$base$line"$'\n' ;; esac; done <<< "$cifixes"
    stored=""; key=""; hit=""
    [ ! -f "$statedir/relay-$slug.out" ] || IFS= read -r -d '' stored < "$statedir/relay-$slug.out"
    if [ -n "$stored" ] && [ -f "$statedir/relay-$slug.key" ]; then
      head="${stored%%$'\x1d'*}"; nextdomain="${head##*$'\t'}"
      key=$(state_relay_key "$base" "$nextdomain" "$nexts")
      line=""; IFS= read -r -d '' line < "$statedir/relay-$slug.key"
      [ "$line" != "$key" ] || hit=1
    fi
    if [ -n "$hit" ]; then
      rest="${stored#*$'\x1d'}"; block="${rest%%$'\x1d'*}"
      while IFS= read -r line; do
        [ -z "$line" ] || case $'\n'"$prev"$'\n' in *$'\n'"$line"$'\n'*) ;; *) hit="" ;; esac
      done <<< "$block"
    fi
    if [ -n "$hit" ]; then
      needs="$needs$block"
      rest="${rest#*$'\x1d'}"; backlog="$backlog${rest%%$'\x1d'*}"; reviews="$reviews${rest#*$'\x1d'}"
      continue
    fi
    flag=""; label=""; nextdomain=""
    case "$(git -C "$root" remote get-url origin 2>/dev/null)" in
      *github.com*) flag=1; label=$(project_load "$root"; printf '%s' "$PROJECT_LABEL"); nextdomain=$(state_next_domain "$root" "$label") ;;
    esac
    wt=$(project_worktrees "$root")
    me=$(gh_login "$root")
    stored="$flag"$'\t'"$label"$'\t'"$nextdomain"$'\x1d'
    block=""
    if [ -n "$gh" ] && [ -n "$wt" ] && [ -f "$(pr_status_cache "$root")" ]; then
      block=$(watch_prs_project "$root" "$wt" "$me" "$prev" "$first" "$cifixes"); [ -z "$block" ] || block="$block"$'\n'
    fi
    needs="$needs$block"; stored="$stored$block"$'\x1d'
    block=""
    if [ -n "$flag" ]; then block=$(state_backlog_project "$root" "$label" "$groups" "$nextdomain" "$wt"); [ -z "$block" ] || block="$block"$'\n'; fi
    backlog="$backlog$block"; stored="$stored$block"$'\x1d'
    block=""
    if [ -n "$flag" ]; then block=$(state_reviews_project "$root" "$label" "$me" "$wt"); [ -z "$block" ] || block="$block"$'\n'; fi
    reviews="$reviews$block"; stored="$stored$block"
    rm -f "$statedir/relay-$slug.key"
    tmp=$(tmp_beside "$statedir/relay-$slug.out") && printf '%s' "$stored" > "$tmp" && mv -f "$tmp" "$statedir/relay-$slug.out"
    key=$(state_relay_key "$base" "$nextdomain" "$nexts")
    tmp=$(tmp_beside "$statedir/relay-$slug.key") && printf '%s' "$key" > "$tmp" && mv -f "$tmp" "$statedir/relay-$slug.key"
  done
  [ -z "$gh" ] || printf '%s' "$needs" | state_put pr-needs
  printf '%s\n%s' "$STATE_BACKLOG_HEADER" "$backlog" | state_put backlog
  printf '%s\n%s' "$STATE_REVIEWS_HEADER" "$reviews" | state_put reviews
  return 0
}

# The key of a project's relay: what state_relay read of it ($1), then the rows of its Next list ($2) among those of
# every Next list ($3, state_rows_stamp).
state_relay_key() {
  local line
  printf '%s\x1f' "$1"
  [ -n "$2" ] || return 0
  while IFS= read -r line; do case "$line" in "$2"$'\t'*) printf '%s\n' "$line" ;; esac; done <<< "$3"
}

# Forget caches of removed projects, abandoned atomic-write files and orphan proofs.
state_purge() {
  local dir paths slugs root file slug
  dir=$(state_dir)
  paths=$(project_paths)
  [ -n "$paths" ] || return 0
  slugs=$(while IFS=$'\t' read -r _ root; do state_slug "$root"; printf '\n'; done <<< "$paths")
  for file in "$dir"/base-ci-*.tsv "$dir"/prs-*.tsv "$dir"/prs-*.txt "$dir"/issues-*.tsv "$dir"/issue-versions-*.tsv "$dir"/reviews-*.tsv \
    "$dir"/relay-*.key "$dir"/relay-*.out; do
    [ -f "$file" ] || continue
    slug=$(basename "$file" | sed -E 's/^(prs-(full|merged|closed|state)-|prs-|issue-versions-|issues-|reviews-|base-ci-|relay-)//; s/\.(tsv|txt|key|out)$//')
    grep -qxF "$slug" <<< "$slugs" || rm -f "$file"
  done
  find "$dir" -maxdepth 1 -type f \( -name '*.tmp.*' -o -name '*.tsv.??????' -o -name '*.txt.??????' \) -mtime +0 -delete
  state_purge_proof "$paths"
}

# proof/ dirs of checkouts gone for a day: no live worktree of a known project, nor a task a worker runs (its report is
# relayed here, its worktree is on that machine).
state_purge_proof() {
  local dir live root path
  dir=$(project_state proof)
  [ -d "$dir" ] || return 0
  live=$(while IFS=$'\t' read -r _ root; do
    git -C "$root" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p' \
      | while IFS= read -r path; do basename "$(proof_dir_path "$(project_realpath "$path")")"; done
  done <<< "$1"
  state_remote_tasks | while IFS=$'\t' read -r path _; do [ -z "$path" ] || basename "$(proof_dir_path "$path")"; done)
  [ -n "$live" ] || return 0
  find "$dir" -mindepth 1 -maxdepth 1 -type d -mtime +0 | while IFS= read -r path; do
    grep -qxF "$(basename "$path")" <<< "$live" || rm -rf "$path"
  done
}

# One background pass (state_net_pass), never two at once. $1 = slow too; relay: the Core's new caches.
# The pass holds net.lock (lock_take): a killed one, or one still running
# after ten minutes, loses it to the next.
state_net() {
  local lock; lock="$(state_file net.lock)"
  command -v gh >/dev/null 2>&1 || return 0
  (
    lock_take "$lock" 0 600 || exit 0
    trap 'lock_drop "$lock"' EXIT
    [ "${1:-}" = relay ] && touch "$(state_file github.seen)"
    state_net_pass "${1:-}"
  ) >/dev/null 2>&1 &
  [ -z "${OMAC_TICK_USAGE:-}" ] || wait $!
}

# ── Builders ────────────────────────────────────────────────────────────────

# `pid<TAB>port<TAB>command<TAB>cwd` of the listeners, refreshed every 15 s.
state_ports() {
  local file tmp; file="$(state_file listeners.tsv)"
  if [ "${1:-}" = --fetch ] || [ ! -f "$file" ]; then
    tmp=$(tmp_beside "$file") && { running_listeners > "$tmp" 2>/dev/null && mv "$tmp" "$file" || rm -f "$tmp"; }
  fi
  cat "$file" 2>/dev/null
}

# The report.json of the worktree at $1 (omac report, packages/code/lib/proof.sh):
# "epoch<TAB>status<TAB>question", "-" for each one missing.
state_report_of() { state_report_fields 2>/dev/null < "$(proof_dir "$1")/report.json" || printf -- '-\t-\t-\n'; }

# The files a task's branch changed against its base $2 (worktree $1), comma separated, the first
# STATE_FILES_MAX: what the Core compares between the tasks of a project (packages/code/core/overlap.ts, #1140).
STATE_FILES_MAX=300
state_changed_files() {
  git -C "$1" diff --name-only "$2...HEAD" 2>/dev/null | awk -v max="$STATE_FILES_MAX" 'NF && NR <= max { gsub(/[,\t]/, " "); printf "%s%s", (n++ ? "," : ""), $0 }'
}

# same_files_block ROOT [SELF]: what a brief says of the files the other tasks of ROOT already change (packages/code/core/overlap.ts,
# from the task-facts projection); nothing when none does.
same_files_block() {
  local tasks
  tasks=$(core_node "$OMAC_HOME/packages/code/core/overlap.ts" --brief "$(state_dir)" "$1" "${2:-}" 2>/dev/null) || return 0
  [ -n "$tasks" ] || return 0
  printf '\n%s\n' "$(prompt_render same-files "tasks=$tasks")"
}

# A report.json on stdin as state_report_of prints it.
state_report_fields() {
  local fields
  fields=$(jq -r '[(.at // "-" | tostring), (.status // "done"), ((.question // "") | gsub("[\t\n\r]+"; " ") | if . == "" then "-" else . end)] | @tsv' 2>/dev/null)
  [ -n "$fields" ] || fields=$(printf -- '-\t-\t-')
  printf '%s\n' "$fields"
}

# A turn replayed (tests/fixtures/turn/): `key: value` lines on stdin, # a comment. agent (its status, - none), turn, since,
# seen, prompt (epochs, - unknown), report (report.json on one line, or none), and the task's main, orchestrator, pr, gone,
# mine, mergeable, ci, review, draft, ahead, dirty, upstream, held, and wait (the kind its hook wrote, #1357). Prints what
# tasks.tsv would say of it: report, source, asks, stage, and the state the card shows. The rules are the Core's
# (turnRead, taskStage, taskAttention: packages/code/core/observe.ts, docs/COCKPIT.md).
state_turn_replay() { core_node "$OMAC_HOME/packages/code/core/observe.ts" --turn; }

# Sets the variable $1 to the text of file $2 without its trailing newlines,
# empty when the file is missing: `$(cat file)` without a process.
state_slurp() {
  local text=""
  [ -f "$2" ] && IFS= read -r -d '' text < "$2"
  while [ "${text%$'\n'}" != "$text" ]; do text="${text%$'\n'}"; done
  printf -v "$1" '%s' "$text"
}

# Sets STATE_REF_OID to the object name of ref $2 in $1, a `\nref oid` list.
state_ref_oid() {
  STATE_REF_OID=""
  case "$1" in *$'\n'"$2 "*) STATE_REF_OID="${1#*$'\n'"$2 "}"; STATE_REF_OID="${STATE_REF_OID%%$'\n'*}" ;; esac
}

# `ref oid` lines for what state_tasks looks up in a project: the worktrees'
# branches on origin, its base and the bases its branches keep. Only those: a
# full ref list makes bash 3.2's pattern matching crawl.
state_wanted_refs() {
  local root="$1" base="$2" omacbases="$3" wt="$4" patterns line
  patterns=$(state_ref_name "$base")
  while IFS=$'\t' read -r _ line _; do
    [ -n "$line" ] && patterns="$patterns refs/remotes/origin/$line"
  done <<< "$wt"
  while IFS= read -r line; do
    [ -n "$line" ] && patterns="$patterns refs/remotes/origin/${line#* }"
  done <<< "$omacbases"
  # shellcheck disable=SC2086
  git -C "$root" for-each-ref --format='%(refname) %(objectname)' $patterns 2>/dev/null
}

# The ref of a base as project_base names it: origin/<x> is a remote branch, else a local one.
state_ref_name() {
  case "$1" in origin/*) printf 'refs/remotes/%s' "$1" ;; *) printf 'refs/heads/%s' "$1" ;; esac
}

# `session<TAB>mode model` of each task's stream-json bridge (packages/agents/lib/stream.ts), only while its
# session is open (or runs on a worker). The open sessions are read once (#1711): a folder is left behind by every
# session that ended, hundreds of them.
state_streams() {
  local file s settings open
  open=$'\n'$(command -v tmux >/dev/null 2>&1 && tmx list-sessions -F '#{session_name}' 2>/dev/null)$'\n'
  open="$open"$(state_remote_tasks | awk -F'\t' '$8 != "" && $8 != "-" { print $8 }')$'\n'
  for file in "$(state_file stream)"/*/settings; do
    [ -f "$file" ] || continue
    s="${file%/settings}"; s="${s##*/}"
    case "$open" in *$'\n'"$s"$'\n'*) ;; *) continue ;; esac
    settings=""; IFS= read -r -d '' settings < "$file"
    settings="${settings//$'\t'/ }"
    printf '%s\t%s\n' "$s" "${settings//$'\n'/}"
  done
}

# `agent<TAB>epoch` of the last message you wrote to each agent (agents/NAME.prompt).
state_prompts() {
  local file name epoch
  for file in "$(project_state agents)"/*.prompt; do
    [ -f "$file" ] || continue
    name="${file##*/}"
    epoch=""; IFS= read -r -d '' epoch < "$file"
    printf '%s\t%s\n' "${name%.prompt}" "${epoch//$'\n'/}"
  done
}

# `agent<TAB>question<TAB>wait` of what each agent asks through its hook (agents/NAME.ask, sess_ask_lines) and the kind it
# waits on (sess_wait_kind, #1357: plan, question, permission), then the kind only of each stream bridge's (stream/NAME/ask).
state_hook_asks() {
  local file name
  for file in "$(project_state agents)"/*.ask; do
    [ -f "$file" ] || continue
    name="${file##*/}"
    printf '%s\t%s\t%s\n' "${name%.ask}" "$(sed -n 's/^question\t//p' "$file" | head -n 1)" "$(sed -n 's/^wait\t//p' "$file" | head -n 1)"
  done
  for file in "$(project_state stream)"/*/ask; do
    [ -f "$file" ] || continue
    name="${file%/ask}"
    printf '%s\t\t%s\n' "${name##*/}" "$(sed -n 's/^wait\t//p' "$file" | head -n 1)"
  done
}

# `agent<TAB>session<TAB>turn` of every agent whose status file names its session (sess_status_set, #1012).
state_agent_sessions() {
  local file name status_word epoch session turn rest
  for file in "$(project_state agents)"/*; do
    [ -f "$file" ] || continue
    name="${file##*/}"
    case "$name" in *.*) continue ;; esac
    read -r status_word epoch session turn rest < "$file" || continue
    [ -n "${session:-}" ] && [ "$session" != - ] || continue
    printf '%s\t%s\t%s\n' "$name" "$session" "${turn:--}"
  done
}

# `key<TAB>step<TAB>merge` of every loop row, key its worktree path and root#issue (what the loop does for a task).
state_loop_handles() {
  awk -F'\t' -v OFS='\t' 'NR > 1 { if ($7 != "" && $7 != "-") print $7, $5, $12; if ($2 != "" && $3 != "") print $2 "#" $3, $5, $12 }' <(state_rows loop) 2>/dev/null
}

# The tasks a worker runs (remote-tasks, written by the Core: packages/workers/core/workers.ts, #1156): `path root branch issue worker epoch
# lease session ahead added removed dirty unpushed upstream head front dev stack port unpublished title since agent`, the git columns as the worker
# last said them, front the address of its front on the tailnet (#1158), dev the state of its dev window (up, down, none:
# tmux_dev_state), stack the hold of its Start on its environment there as stack_held_list names it (stack:REASON,
# stack-failed:REASON, -: #1208), port its front's port on that machine and unpublished why it has no address (#1290), title, since
# when the worker answered its task-start while no turn of its agent was heard yet (#1935; waiting until it answers:
# #1971), agent its process (up, gone, died: #1964).
state_remote_tasks() { state_rows remote-tasks; }

# The remote-tasks row of PATH (a task a worker runs); 1 when PATH is not one.
state_remote_row() { [ -n "$1" ] && state_remote_tasks | awk -F'\t' -v p="$1" '$1 == p { print; f = 1; exit } END { exit !f }'; }

# The agent of each remote task as sess_agents prints a local one, its status as the relayed agents/<session> says it (the
# stream bridge's, which tmux_agent_status reads the same way for a local stream session). None before its first relayed
# status: the Core shows that task starting (packages/code/core/observe.ts, #1935), not idle.
state_remote_agents() {
  local path session status dir kind
  dir=$(sess_status_dir)
  state_remote_tasks | while IFS=$'\t' read -r path _ _ _ _ _ _ session _; do
    [ -n "$session" ] && [ "$session" != - ] || continue
    status=""; [ -f "$dir/$session" ] && read -r status _ < "$dir/$session"
    [ -n "$status" ] || continue
    kind=claude
    case "$(head -n 1 "$(project_state transcripts)/$session" 2>/dev/null)" in *.codex.jsonl) kind=codex ;; esac
    printf '%s\t%s\t%s\t%s\t\t%s\n' "$status" "$session" "$path" "$kind" "$session"
  done
}

# The row of a remote task as state_tasks' loop prints a local worktree's, its git columns from the worker, never git -C.
state_remote_line() {
  local label="$1" wanted="$2" path root branch ahead added removed dirty unpushed upstream head pages
  while IFS=$'\t' read -r path root branch _ _ _ _ _ ahead added removed dirty unpushed upstream head _; do
    [ "$path" = "$wanted" ] || continue
    state_slurp pages "$(proof_dir_path "$path")/pages"
    pages="${pages//$'\n'/,}"
    [ "$head" != - ] || head=""
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$label" "$root" "$path" "${branch:--}" \
      "$(state_number "$ahead")" "$(state_number "$added")" "$(state_number "$removed")" "$(state_number "$dirty")" "$(state_number "$unpushed")" "${upstream:--}" remote \
      - "$(state_report_of "$path")" "$pages" "$head"
    return 0
  done < <(state_remote_tasks)
}

state_number() { case "$1" in ''|-|*[!0-9]*) printf 0 ;; *) printf '%s' "$1" ;; esac; }

# tasks.tsv, task-facts, checkouts and queue from the agents ($1, sess_agents' lines), git and the caches: the bash reads
# (state_observe_facts), the Core computes and writes them into omac.db (packages/code/core/observe.ts), in one node.
state_tasks() {
  state_observe_lock || return 1
  { state_observe_facts "$1"; state_queue_facts; } | state_observe_apply
  state_observe_unlock
  front_sync
}

# One reading of the facts at a time (#1711): the scheduler's pass, omac report's and omac state --refresh's. Taken
# elsewhere, nothing is read and the caller fails (the scheduler runs observe again at its next beat).
state_observe_lock() {
  lock_take "$(state_file observe.lock)" 0 300 && return 0
  echo "omac: the state is being observed already; it is read again at the next pass" >&2
  return 1
}
state_observe_unlock() { lock_drop "$(state_file observe.lock)"; }

# The facts read on stdin go to the Core (packages/code/core/observe.ts), which computes the rows and writes them into omac.db. Returns 1, the reason on stderr, when it failed.
state_observe_apply() {
  local err rc
  err=$(core_node "$OMAC_HOME/packages/code/core/observe.ts" "$(state_dir)" 2>&1 >/dev/null); rc=$?
  [ "$rc" -eq 0 ] && return 0
  printf 'omac: omac.db did not take the state observed: %s\n' "$(printf '%s\n' "$err" | grep -m 1 -E 'Error|error' || printf '%s\n' "$err" | grep -v '^[[:space:]]*$' | tail -n 1)" >&2
  return 1
}

# Each line of $2 as a fact of type $1 (TYPE<TAB>LINE), the empty ones left out.
state_facts() {
  local line
  [ -n "$2" ] || return 0
  while IFS= read -r line; do
    [ -z "$line" ] || printf '%s\t%s\n' "$1" "$line"
  done <<< "$2"
}

# A line of observe's log before each read (#1511): a run killed by its timeout says in scheduler/observe.timeout.log
# where it stopped. On stderr, never among the facts, and only in the scheduler's run (OMAC_OBSERVE_FACTS).
state_observe_step() { [ -n "${OMAC_OBSERVE_FACTS:-}" ] || return 0; printf 'observe: +%ss %s\n' "$((SECONDS - ${OBSERVE_STARTED:-$SECONDS}))" "$*" >&2; }

# What tmux, git, the GitHub caches and the state files say of every task, for the Core to compute tasks, task-facts and
# checkouts (packages/code/core/observe.ts parseFacts: one TYPE<TAB>FIELDS line each, a project's own lines after its `project` line).
# The collection is the one the Core opened (OMAC_COLLECT_SEQ); without the scheduler, the rows are applied without one.
state_observe_facts() {
  local agents="$1" remote since seen ports served fronthost="" root label mine base merged prs issues wt path branch me devs fenvs envs held parked admins startmodes freetitles startats accounts mergedats streams refs omacbases gitcache gitcache_file status closed pages main paused wts prompts hookasks agentsessions loops collectseq statedir slug orchestrator refused fresh cioff served_head home_url remoterows line repo now agentpaths statgnu=""
  # git status refreshes the index it reads only when asked to (#1711): else every pass would move the key of a checkout
  # just edited (state_observe_cached).
  local GIT_OPTIONAL_LOCKS=0; export GIT_OPTIONAL_LOCKS
  OBSERVE_STARTED=$SECONDS
  state_observe_step state files
  project_declared
  statedir=$(state_file x); statedir="${statedir%/x}"
  collectseq="${OMAC_COLLECT_SEQ:-}"
  [ -z "$collectseq" ] || printf 'seq\t%s\n' "$collectseq"
  since=$(state_rows agent-since)
  seen=$(state_rows agent-seen)
  remote=$(state_remote_tasks)
  [ -z "$remote" ] || agents="${agents:+$agents$'\n'}$(state_remote_agents)"
  state_observe_step tmux and hooks
  prompts=$(state_prompts)
  hookasks=$(state_hook_asks)
  agentsessions=$(state_agent_sessions)
  loops=$(state_loop_handles)
  state_observe_step gh login, ports and fronts
  me=$(gh_login)
  ports=$(state_ports)
  devs=$(tmux_dev_states)
  state_slurp fenvs "$(state_file project-env)"
  state_slurp startmodes "$(state_file start-mode)"
  state_slurp freetitles "$(state_file free-title)"
  state_slurp startats "$(state_file start-at)"
  state_slurp accounts "$(state_file project-account)"
  state_slurp admins "$(state_file admins.tsv)"
  served=$(front_served | awk '{ printf "%s:%s:%s ", $1, $2, $3 }')
  [ -n "$served" ] && fronthost=$(front_name)
  served_head=$(git -C "$OMAC_HOME" rev-parse -q --verify HEAD 2>/dev/null)
  home_url=$(git -C "$OMAC_HOME" remote get-url origin 2>/dev/null)
  state_observe_step stacks and held starts
  held=$(stack_down_list; stack_waking_list; agent_start_list; stack_held_list)
  parked=$(state_rows parked | cut -f1)
  streams=$(state_streams)
  printf 'served\t%s\n' "$served"
  printf 'fronthost\t%s\n' "$fronthost"
  state_facts agent "$agents"
  state_facts since "$since"
  state_facts seen "$seen"
  state_facts prompt "$prompts"
  state_facts hookask "$hookasks"
  state_facts session "$agentsessions"
  state_facts loophandle "$loops"
  state_facts port "$ports"
  state_facts dev "$devs"
  state_facts fenv "$fenvs"
  state_facts startmode "$startmodes"
  state_facts freetitle "$freetitles"
  state_facts startat "$startats"
  state_facts account "$accounts"
  state_facts admin "$admins"
  state_facts held "$held"
  state_facts parked "$parked"
  state_facts stream "$streams"
  state_facts remote "$remote"
  awk -F'\t' '$4 == "task" { print "asleep\t" $1 "\t" $5 }' <(state_rows asleep) 2>/dev/null
  awk -F'\t' '$5 == "blocked" && $8 != "-" && $8 != "" { print "batchblocked\t" $8 "\t" $2 }' <(state_rows batches) 2>/dev/null
  now=$(date +%s)
  agentpaths=""
  while IFS=$'\t' read -r _ _ path _; do [ -z "$path" ] || agentpaths="$agentpaths$path"$'\n'; done <<< "$agents"
  stat -c %s "$statedir" >/dev/null 2>&1 && statgnu=1
  project_paths | while IFS=$'\t' read -r _ root; do
    state_observe_step git "$root"
    state_observe_cached "$root"
  done
}

# How many seconds (0-149) the read again every 300 s of the project ROOT ($1) comes early, the same at every pass: each
# project its own, so that the projects read in one pass (after omac's update, say) are not all read again in one pass.
state_observe_offset() { local sum; sum=$(printf '%s' "$1" | cksum); echo $(( ${sum%% *} % 150 )); }

# The facts of the project whose main checkout is ROOT ($1), read again only when what they are read from changed
# (#1711): its git (its .git's folders and files, which every fetch, push or new checkout rewrites, and git status of
# each of its checkouts, read at every pass), its files, the caches of its PRs and issues, its checkouts' reports, the
# settings, its agents and remote tasks. That key is taken before the facts are read, so a change while they are read
# shows in the next key; and the facts are read again at least every 300 s, for what the key does not see.
# The folders of .git/worktrees/ are not in the key (#1733): an agent's git rewrites its index.lock there at every
# command, and a checkout's commit or branch is already in its git status.
# observe-SLUG.key holds when the facts were read, the checkouts they cover and the key; observe-SLUG.facts the facts.
# What a project read again finds unchanged in a checkout is not read again (observe-SLUG.wt/, state_observe_project):
# OBSERVE_PATHS and OBSERVE_STATUSES hold each checkout's git status read for the key, OBSERVE_STAMPED and OBSERVE_STAMPS
# the stamps of their reports and pages, OBSERVE_REUSE whether the checkouts' facts may be reused (the 300 s are not
# over). Arrays, looked up one by one: a pattern over a long string makes bash crawl.
state_observe_cached() {
  local root="$1" slug cache cached="" at=0 key paths="" files=() file name block path line status
  local OBSERVE_PATHS=() OBSERVE_STATUSES=() OBSERVE_STAMPED=() OBSERVE_STAMPS=() OBSERVE_REUSE=""
  slug="${root//[^A-Za-z0-9]/_}"
  cache="$statedir/observe-$slug"
  [ ! -f "$cache.key" ] || IFS= read -r -d '' cached < "$cache.key"
  [ -z "$cached" ] || { at="${cached%%$'\n'*}"; cached="${cached#*$'\n'}"; paths="${cached%%$'\n'*}"; cached="${cached#*$'\n'}"; }
  if [ -d "$root/.git" ]; then
    files=("$root/.git/refs/heads" "$root/.git/refs/remotes/origin" "$root/.git/packed-refs" "$root/.git/FETCH_HEAD" \
      "$root/.git/config" "$root/.git/worktrees")
  fi
  files+=("$root/.git" "$root/.omac" "$root/.omac.yml" "$root/.omac/sessions" "$root/package.json" "$root/"compose.y*ml "$root/"docker-compose*.y*ml \
    "$statedir/project-settings.tsv" "$statedir/project-account" "$statedir/env-validated.tsv" "$statedir/orchestrator-paused" \
    "$statedir/orchestrator-asleep" "$statedir/worker.env" "$statedir/worker-lease" "$OMAC_HOME/config.sh")
  for file in "$statedir/"*"$slug"*; do
    case "${file##*/}" in observe-*|worktree-git-*.tsv) ;; *) files+=("$file") ;; esac
  done
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    name="${path#/}"; name="$statedir/proof/${name//[\/:]/-}"
    files+=("$name" "$name/report.json" "$name/pages")
  done <<< "${paths//$'\t'/$'\n'}"
  if [ -n "$statgnu" ]; then key=$(stat -c '%n %y %s' "${files[@]}" 2>/dev/null)
  else key=$(stat -f '%N %Fm %z' "${files[@]}" 2>/dev/null); fi
  while IFS= read -r line; do
    case "$line" in
      "$statedir/proof/"*/report.json\ *) OBSERVE_STAMPED+=("${line%%/report.json *}/report.json"); OBSERVE_STAMPS+=("${line#*/report.json }") ;;
      "$statedir/proof/"*/pages\ *) OBSERVE_STAMPED+=("${line%%/pages *}/pages"); OBSERVE_STAMPS+=("${line#*/pages }") ;;
    esac
  done <<< "$key"
  if project_has_repo "$root"; then
    while IFS= read -r path; do
      [ -n "$path" ] || continue
      status=$(git -C "$path" status --porcelain=v2 --branch 2>/dev/null)
      key="$key"$'\n'"$status"
      OBSERVE_PATHS+=("$path"); OBSERVE_STATUSES+=("$status")
    done <<< "${paths//$'\t'/$'\n'}"
  fi
  while IFS= read -r path; do
    case "$path/" in "$root/"*) key="$key"$'\n'"agent $path" ;; esac
  done <<< "$agentpaths"
  while IFS= read -r line; do
    case "$line" in *$'\t'"$root"$'\t'*) key="$key"$'\n'"remote $line" ;; esac
  done <<< "$remote"
  key="$key"$'\n'"$me $served_head $home_url"$'\n'
  if [ "$cached" = "$key" ] && [ $((now - at)) -lt 300 ] && [ -f "$cache.facts" ]; then
    block=""; IFS= read -r -d '' block < "$cache.facts"
    printf '%s' "$block"
    return 0
  fi
  : > "$cache.key"
  [ $((now - at)) -ge 300 ] || OBSERVE_REUSE=1
  block=$(state_observe_project "$root")
  [ -z "$block" ] || block="$block"$'\n'
  paths=""
  while IFS=$'\t' read -r line _ _ path _; do [ "$line" != wt ] || paths="$paths$path"$'\t'; done <<< "$block"
  printf '%s' "$block" > "$cache.facts"
  printf '%s\n%s\n%s' "$((now - $(state_observe_offset "$root")))" "${paths%$'\t'}" "$key" > "$cache.key"
  printf '%s' "$block"
}

# The facts of the project whose main checkout is ROOT ($1), with the variables state_observe_facts read for every project.
state_observe_project() {
  local root="$1" repo wt wts path branch main label mine cioff slug orchestrator paused remoterows envs base merged prs
  local nofront issues mergedats omacbases refs gitcache gitcache_file="/dev/null" closed refused fresh status pages wtdir seen=() file i
  # A project git cannot be read in right now is unobserved, not empty: its tasks stay, stale (omac.db, #1010).
  # A folder project has no repo (#1466): its tasks are its companion and its sessions' subfolders, without git facts.
  repo=""
  if project_has_repo "$root"; then
    repo=1
    git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || { printf 'incomplete\t%s\n' "$root"; return 0; }
    wt=$(project_worktrees "$root")
  else
    wt=$(state_folder_sessions "$root")
  fi
  wts=""
  while IFS=$'\t' read -r path _; do wts="$wts$path"$'\n'; done <<< "$wt"
  wts="${wts%$'\n'}"
  project_load "$root"; label="$PROJECT_LABEL"; mine="${PROJECT_GH_USER:-$me}"
  cioff=""; [ "$(project_ci "$root")" != off ] || cioff=1
  slug=$(state_slug "$root")
  orchestrator=""; paused=""
  if orchestrator_on; then orchestrator=1; orchestrator_paused && paused=1; fi
  # A companion put to sleep for being idle (orchestrator_idle_sleep, #1689) shows asleep:SINCE as a task does.
  [ -z "$paused" ] || ! orchestrator_asleep || printf 'asleep\t%s\t%s\n' "$root" "$(project_kv_get orchestrator-asleep "")"
  # The main checkout is a task too while an agent runs in it (main=1), its
  # orchestrator when the project has one (orchestrator=1, packages/code/lib/orchestrator.sh),
  # and as long as the project has one, running or not (#993).
  { [ -n "$orchestrator" ] || awk -F'\t' -v r="$root" 'index($3 "/", r "/") == 1 && index($3 "/", r "/.omac/sessions/") != 1 { f = 1 } END { exit !f }' <<< "$agents"; } \
    && wt="$root	$(if [ -n "$repo" ]; then git -C "$root" branch --show-current 2>/dev/null; else printf -- -; fi)	main${wt:+
$wt}"
  remoterows=$(awk -F'\t' -v OFS='\t' -v r="$root" '$2 == r { print $1, $3, "remote" }' <<< "$remote")
  [ -z "$remoterows" ] || wt="${wt:+$wt$'\n'}$remoterows"
  [ -n "$wt" ] || return 0
  envs=$(project_envs); envs="${envs//$'\n'/,}"
  base=""; merged=""; prs=""; issues=""; mergedats=""; omacbases=""; refs=""; gitcache=""
  if [ -n "$repo" ]; then
    base=$(project_base "$root")
    # The PRs are read from one file when there is one (prs-state, packages/code/core/github.ts: every PR of the repo, one generation,
    # identified by repo and number with its head), never from the several caches written one after the other.
    if [ -f "$statedir/prs-state-$slug.tsv" ]; then
      merged=$(project_merged_branches "$root" "$base" nocache)
      state_slurp prs "$statedir/prs-state-$slug.tsv"
    else
      merged=$(project_merged_branches "$root" "$base")
      state_slurp closed "$statedir/prs-closed-$slug.txt"
      merged="$merged"$'\n'"$closed"
      if [ -f "$statedir/prs-full-$slug.tsv" ]; then state_slurp prs "$statedir/prs-full-$slug.tsv"
      else prs=$(cut -f1-9 "$(pr_status_cache "$root")" 2>/dev/null); fi
    fi
    state_slurp issues "$statedir/issues-$slug.tsv"
    state_slurp mergedats "$statedir/prs-merged-at-$slug.tsv"
    omacbases=$'\n'$(project_omac_bases "$root")
    refs=$'\n'$(state_wanted_refs "$root" "$base" "$omacbases" "$wt")
    gitcache_file="$statedir/worktree-git-$slug.tsv"
    state_slurp gitcache "$gitcache_file"; [ -z "$gitcache" ] || gitcache=$'\n'"$gitcache"
    : > "$gitcache_file"
  fi
  state_slurp refused "$statedir/orchestrator-$slug.refused"; refused="${refused%%$'\n'*}"
  state_slurp fresh "$statedir/orchestrator-$slug.fresh"
  nofront=""
  project_front_declared || nofront=1
  printf 'project\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$label" "$root" "$mine" "$orchestrator" "$paused" "${refused//$'\t'/ }" \
    "${fresh//[$'\t\n\r']/ }" "$cioff" "$PROJECT_URL_PATH" "$envs" "${base#origin/}" "$nofront"
  [ -z "$orchestrator" ] || [ -z "$repo" ] || state_checkout_line "$label" "$root" "$served_head" "$home_url"
  state_facts pr "$prs"
  state_facts issue "$issues"
  state_facts merged "$merged"
  state_facts mergedat "$mergedats"
  state_facts wtpath "$wts"
  wtdir="$statedir/observe-$slug.wt"
  [ -d "$wtdir" ] || mkdir -p "$wtdir"
  while IFS=$'\t' read -r path branch main; do
    if [ "$main" = remote ]; then
      line=$(state_remote_line "$label" "$path") && printf 'wt\t%s\n' "$line"
      continue
    fi
    [ -d "$path" ] || continue
    [ "$branch" != - ] || branch=""
    local ahead=0 added=0 removed=0 dirty=0 unpushed=0 upstream=- stat own head="" tracked="" line ownoid cached files="" originoid
    local wtkey report summary lines gitline stored known=""
    status=""
    if [ -n "$repo" ]; then
      for i in ${OBSERVE_PATHS[@]+"${!OBSERVE_PATHS[@]}"}; do
        [ "${OBSERVE_PATHS[$i]}" != "$path" ] || { status="${OBSERVE_STATUSES[$i]}"; known=1; break; }
      done
      [ -n "$known" ] || status=$(git -C "$path" status --porcelain=v2 --branch 2>/dev/null)
    fi
    case $'\n'"$status" in *$'\n'[!#]*) dirty=1 ;; esac
    while IFS= read -r line; do
      case "$line" in
        '# branch.oid '*) head="${line#\# branch.oid }"; [ "$head" = "(initial)" ] && head="" ;;
        '# branch.upstream '*) tracked="${line#\# branch.upstream }" ;;
        '# branch.ab +'*) unpushed="${line#\# branch.ab +}"; unpushed="${unpushed%% *}" ;;
        '#'*) ;;
        *) break ;;
      esac
    done <<< "$status"
    own="$base"
    case "$omacbases" in
      *$'\n'"branch.$branch.omacbase "*)
        own="${omacbases#*$'\n'"branch.$branch.omacbase "}"; own="${own%%$'\n'*}"
        case "$refs" in *$'\n'"refs/remotes/origin/$own "*) own="origin/$own" ;; *) own="$base" ;; esac ;;
    esac
    ownoid=""; originoid=""
    if [ -n "$own" ]; then
      case "$own" in origin/*) state_ref_oid "$refs" "refs/remotes/$own" ;; *) state_ref_oid "$refs" "refs/heads/$own" ;; esac
      ownoid="$STATE_REF_OID"
    fi
    if [ -n "$branch" ]; then state_ref_oid "$refs" "refs/remotes/origin/$branch"; originoid="$STATE_REF_OID"; fi
    proof_dir_var "$path"; report="$PROOF_DIR/report.json"
    wtkey="$path"$'\t'"$branch"$'\t'"$main"$'\t'"$label"$'\t'"$base"$'\t'"$own"$'\t'"$ownoid"$'\t'"$originoid"
    for line in "$report" "$PROOF_DIR/pages"; do
      stored=-
      for i in ${OBSERVE_STAMPED[@]+"${!OBSERVE_STAMPED[@]}"}; do
        [ "${OBSERVE_STAMPED[$i]}" != "$line" ] || { stored="${OBSERVE_STAMPS[$i]}"; break; }
      done
      wtkey="$wtkey"$'\t'"$stored"
    done
    wtkey="$wtkey"$'\n'"$status"
    file="$wtdir/${path//[^A-Za-z0-9]/_}"
    seen+=("${file##*/}")
    stored=""
    [ -z "${OBSERVE_REUSE:-}" ] || [ ! -f "$file.key" ] || IFS= read -r -d '' stored < "$file.key"
    if [ -n "$stored" ] && [ "$stored" = "$wtkey" ] && [ -f "$file.facts" ]; then
      lines=""; IFS= read -r -d '' lines < "$file.facts"
      gitline="${lines#*$'\x1d'}"; lines="${lines%%$'\x1d'*}"
      [ -z "$gitline" ] || printf '%s\n' "$gitline" >> "$gitcache_file"
      printf '%s\n' "$lines"
      continue
    fi
    gitline=""
    if [ -n "$own" ]; then
      cached=""
      if [ -n "$head" ] && [ -n "$ownoid" ]; then
        case "$gitcache" in
          *$'\n'"$path"$'\t'"$head:$own:$ownoid"$'\t'*)
            cached="${gitcache#*$'\n'"$path"$'\t'"$head:$own:$ownoid"$'\t'}"; cached="${cached%%$'\n'*}" ;;
        esac
      fi
      if [ -n "$cached" ]; then
        IFS=$'\t' read -r ahead added removed files <<< "$cached"
      else
        ahead=$(git -C "$path" rev-list --count "$own..HEAD" 2>/dev/null || echo 0)
        stat=$(git -C "$path" diff --shortstat "$own...HEAD" 2>/dev/null)
        [[ "$stat" =~ ([0-9]+)\ insertion ]] && added="${BASH_REMATCH[1]}"
        [[ "$stat" =~ ([0-9]+)\ deletion ]] && removed="${BASH_REMATCH[1]}"
      fi
      if [ "$main" != main ] && [ -z "$files" ]; then files=$(state_changed_files "$path" "$own"); files="${files:--}"; fi
      if [ -n "$head" ] && [ -n "$ownoid" ]; then
        printf -v gitline '%s\t%s:%s:%s\t%s\t%s\t%s\t%s' "$path" "$head" "$own" "$ownoid" "$ahead" "${added:-0}" "${removed:-0}" "${files:--}"
        printf '%s\n' "$gitline" >> "$gitcache_file"
      fi
    fi
    report=$(state_report_both "$report")
    summary="${report#*$'\n'}"; report="${report%%$'\n'*}"
    lines=""
    [ "$main" = main ] || printf -v lines 'fact\t%s\t%s\t%s\t%s\n' "$path" "$root" "${files:--}" "$summary"
    if [ -n "$originoid" ]; then
      if [ "$originoid" = "$head" ]; then upstream=0
      elif [ "$tracked" = "origin/$branch" ]; then
        upstream="$unpushed"
      else upstream=$(git -C "$path" rev-list --count "origin/$branch..HEAD" 2>/dev/null)
      fi
    fi
    [ "$own" = "$base" ] && own=-
    state_slurp pages "$PROOF_DIR/pages"
    pages="${pages//$'\n'/,}"
    printf -v line 'wt\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s' "$label" "$root" "$path" "${branch:--}" \
      "$ahead" "${added:-0}" "${removed:-0}" "$dirty" "${unpushed:-0}" "${upstream:--}" "${main:--}" \
      "${own#origin/}" "$report" "$pages" "$head"
    lines="$lines$line"
    printf '%s\n' "$lines"
    printf '%s\x1d%s' "$lines" "$gitline" > "$file.facts"
    printf '%s' "$wtkey" > "$file.key"
  done <<< "$wt"
  state_observe_wt_prune "$wtdir" ${seen[@]+"${seen[@]}"}
}

# The checkouts' facts kept in DIR ($1) for checkouts no longer there (the names after DIR: those still there) removed.
state_observe_wt_prune() {
  local dir="$1" file name gone=() keep; shift
  for file in "$dir"/*.key; do
    [ -f "$file" ] || continue
    name="${file##*/}"; name="${name%.key}"; keep=""
    for keep in "$@" ""; do [ "$keep" != "$name" ] || break; done
    [ -n "$keep" ] || gone+=("$file" "${file%.key}.facts")
  done
  [ "${#gone[@]}" -eq 0 ] || rm -f "${gone[@]}"
}

# A checkout's report.json ($1) read once (#1733): state_report_of's line, then its summary on one line of 160 characters at most; the "-" of each
# when the file is missing or not JSON. The summary keeps the link to test the task omac gave it (#1808), or the line
# saying its environment is not declared, when its 160 characters would cut it.
state_report_both() {
  local both=""
  [ ! -f "$1" ] || both=$(jq -r '([(.at // "-" | tostring), (.status // "done"), ((.question // "") | gsub("[\t\n\r]+"; " ") | if . == "" then "-" else . end)] | @tsv),
    ((.summary // "" | split("\n")) as $lines | (.test.reason == "undeclared" and ($lines | length) > 1) as $undeclared
      | (if $undeclared then $lines[-1] else .test.url // "" end) as $tail
      | (if $undeclared then $lines[:-1] else $lines end | join(" ") | gsub("[\t\n\r\u001c-\u001f]+"; " ")) as $body
      | if $tail == "" or ($body | .[0:160] | contains($tail)) then $body | .[0:160]
        else [($body | .[0:(159 - ($tail | length))]), $tail] | map(select(. != "")) | join(" ") end)' "$1" 2>/dev/null)
  case "$both" in
    '') printf -- '-\t-\t-\n-' ;;
    *$'\n'?*) printf '%s' "$both" ;;
    *) printf '%s\n-' "${both%$'\n'}" ;;
  esac
}

# admins.tsv: path<TAB>wp-admin URL of each checkout whose project has a
# WordPress (project_admin_url asks docker, so state_tasks reads this cache).
state_admins() {
  local path root
  project_paths | while IFS=$'\t' read -r _ root; do
    project_load "$root"
    [ "$PROJECT_DOCKER" = 1 ] && command -v docker >/dev/null 2>&1 || continue
    project_worktrees "$root" | cut -f1 | { echo "$root"; cat; } | while read -r path; do
      [ -d "$path" ] || continue
      project_load "$path"
      printf '%s\t%s\n' "$path" "$(project_admin_url)"
    done
  done | awk -F'\t' '$2 != ""' | state_write "$(state_file admins.tsv)"
}

# backlog.tsv from the issue caches, the worktrees and the next-<project> pins.
STATE_BACKLOG_HEADER=$'project\troot\tnumber\ttitle\tassignees\tlabels\tmine\tstarted\tnext\tupdated\trole'
state_backlog() {
  local root label projects groups
  projects="${1-$(state_gh_projects)}"
  groups=$(issue_group_core active)
  {
    printf '%s\n' "$STATE_BACKLOG_HEADER"
    while IFS=$'\t' read -r root label; do
      [ -n "$root" ] || continue
      state_backlog_project "$root" "$label" "$groups" "$(state_next_domain "$root" "$label")" "$(project_worktrees "$root")"
    done <<< "$projects"
  } | state_put backlog
}

# The Next list of the project at ROOT ($1, label $2): next-<label>, or its project's when it is one of its repos.
state_next_domain() {
  local line
  line=$(project_repo_line "$1")
  if [ -z "$line" ] || [ "${line%%$'\t'*}" = "$1" ]; then printf 'next-%s' "$(state_slug "$2")"
  else (project_load "$1" >/dev/null 2>&1; board_next_domain); fi
}

# The backlog rows of the project at ROOT ($1, label $2), GROUPS ($3) the issue groups (issue_group_core active), its
# Next list ($4, state_next_domain) and its worktrees ($5, project_worktrees).
state_backlog_project() {
  local root="$1" label="$2" groups="$3" nextdomain="$4" me next wt statedir issues versions role
  statedir=$(state_file x); statedir="${statedir%/x}"
  me=$(gh_login "$root")
  wt=$(printf '%s\n' "$5" | cut -f2; git -C "$root" for-each-ref --format='%(refname:short)' refs/heads 2>/dev/null; awk -F'\t' -v r="$root" '$1 == r { print $2 }' <<< "$groups")
  role=$(project_repo_role "$root")
  issues=$(issue_cache "$root")
  state_next_prune "$nextdomain" "$issues" "$wt"
  next=$(state_rows "$nextdomain")
  state_slurp versions "$statedir/issue-versions-$(state_slug "$root").tsv"
  S_NEXT="$next" S_WT="$wt" S_VERS="$versions" awk -F'\t' -v OFS='\t' -v label="$label" -v root="$root" -v me="$me" -v role="${role:--}" '
    BEGIN { m = split(ENVIRON["S_VERS"], V, "\n"); for (i = 1; i <= m; i++) { split(V[i], f, "\t"); if (f[1] != "" && f[2] != "") upd[f[1]] = f[2] }
            m = split(ENVIRON["S_NEXT"], N, "\n"); for (i = 1; i <= m; i++) { split(N[i], f, "\t"); if (f[1] != "") rank[f[1]] = i }
            m = split(ENVIRON["S_WT"], W, "\n"); for (i = 1; i <= m; i++) if (match(W[i], /^[0-9]+-/)) started[substr(W[i], 1, RLENGTH - 1)] = 1 }
    { mine = (me != "" && index("," $3 ",", "," me ",")) ? 1 : 0
      print label, root, $1, $2, $3, $4, mine, (($1 in started) ? 1 : 0), (($1 in rank) ? rank[$1] : "-"), (($1 in upd) ? upd[$1] : "-"), role }
  ' "$issues" 2>/dev/null
}

# The sessions of a folder project (ROOT/.omac/sessions/NAME, project_session_dir), one `path<TAB>` line each, as
# project_worktrees lists a repo's worktrees.
state_folder_sessions() {
  local dir
  for dir in "$(project_session_dir "$1" "")"*/; do
    [ -d "$dir" ] || continue
    printf '%s\t\n' "${dir%/}"
  done
}

# The checkout fact of an orchestrated project's main checkout ($1 label, $2 root): where it stands against its remote,
# and the version in service when the project is OMAC itself ($3 HEAD of OMAC_HOME, $4 its origin; served, and pending:
# the commits of the base it lacks). Nothing when git cannot read it.
state_checkout_line() {
  local project="$1" root="$2" served_head="$3" home_url="$4" branch=- ahead=- behind=- dirty=0 origin=- served=- pending=- base status line oid root_url
  [ -d "$root" ] || return 0
  status=$(git -C "$root" status --porcelain=v2 --branch 2>/dev/null) || return 0
  case $'\n'"$status" in *$'\n'[!#]*) dirty=1 ;; esac
  while IFS= read -r line; do
    case "$line" in
      '# branch.head '*) branch="${line#\# branch.head }" ;;
      '# branch.ab +'*) ahead="${line#\# branch.ab +}"; behind="${ahead#* -}"; ahead="${ahead%% *}" ;;
      '#'*) ;;
      *) break ;;
    esac
  done <<< "$status"
  oid=$(git -C "$root" rev-parse -q --verify '@{upstream}' 2>/dev/null) && origin="$oid"
  base=$(project_base "$root")
  root_url=$(git -C "$root" remote get-url origin 2>/dev/null)
  if [ -n "$served_head" ] && [ -n "$home_url" ] && [ "$root_url" = "$home_url" ]; then
    served="$served_head"
    pending=$(git -C "$root" rev-list --count "$served_head..$base" 2>/dev/null) || pending=-
  fi
  printf 'checkout\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$project" "$root" "$branch" "${base:--}" "$ahead" "$behind" "$dirty" "$origin" "$served" "$pending"
}

# queue.tsv, from the tasks and the backlog omac.db has (packages/code/core/observe.ts buildQueue).
state_queue() {
  { printf 'only\tqueue\n'; state_queue_facts; } | state_observe_apply
  return 0
}

# What the queue is computed with besides the tasks and the backlog: OMAC_MAX_AGENTS (0: none), and why nothing starts
# (an agent's window at OMAC_USAGE_STOP), for all and for each project.
state_queue_facts() {
  local limit="${OMAC_MAX_AGENTS:-0}" blocked
  case "$limit" in ''|*[!0-9]*) limit=0 ;; esac
  state_observe_step queue
  printf 'limit\t%s\n' "$limit"
  blocked=$(usage_blocked)
  printf 'blocked\t%s\n' "${blocked:--}"
  [ -n "$blocked" ] || return 0
  project_paths | cut -f2 | usage_blocked_roots | awk '{ print "blockedroot\t" $0 }'
}

# state_next_edit DOMAIN COMMAND…: the Next list of a project (next-<label>) rewritten by COMMAND, its rows on stdin.
state_next_edit() {
  local domain="$1" lock lines rc=0; shift
  lock="$(state_file "$domain.tsv.lock")"
  lock_take "$lock" 10 || { echo "Next is busy, try again" >&2; return 1; }
  if lines=$("$@" < <(state_rows "$domain")); then
    printf '%s\n' "$lines" | grep -v '^$' | state_put "$domain"
  else rc=$?; fi
  lock_drop "$lock"
  return "$rc"
}

next_add() { awk -v n="$1" 'NF { print; if ($0 == n) found = 1 } END { if (!found) print n }'; }
next_drop() { awk -v n="$1" 'NF && $0 != n'; }
next_toggle() {
  awk -v n="$1" 'NF { if ($0 == n) found = 1; else rows[++m] = $0 }
    END { for (i = 1; i <= m; i++) print rows[i]; if (!found) print n }'
}
next_swap() {
  awk -v n="$1" -v d="$2" 'NF { l[++m] = $0; if ($0 == n) i = m }
    END { j = i + d; if (i && j >= 1 && j <= m) { t = l[i]; l[i] = l[j]; l[j] = t }
          for (k = 1; k <= m; k++) print l[k] }'
}

# Next keeps only open issues not started yet: a closed one, or one with a
# branch (a task now), leaves it. Kept as is when the issue cache is missing.
state_next_prune() {
  local domain="$1" cache="$2" branches="$3"
  [ -n "$(state_rows "$domain")" ] && [ -s "$cache" ] || return 0
  S_BRANCHES="$branches" state_next_edit "$domain" awk -F'\t' 'NR == FNR { open[$1] = 1; next }
    FNR == 1 { m = split(ENVIRON["S_BRANCHES"], B, "\n"); for (i = 1; i <= m; i++) if (match(B[i], /^[0-9]+-/)) started[substr(B[i], 1, RLENGTH - 1)] = 1 }
    ($1 in open) && !($1 in started)' "$cache" -
}

# projects.tsv from project_paths; a repo of a project (#1526) under its project's folder name, with its role.
state_projects() {
  local kind root line project role
  {
    printf 'kind\troot\tproject\trepo\trole\n'
    project_paths | while IFS=$'\t' read -r kind root; do
      project=$(basename "$root"); role=""
      if [ "$kind" = repo ] && line=$(project_repo_line "$root") && [ -n "$line" ]; then
        project=$(basename "${line%%$'\t'*}"); line="${line#*$'\t'}"; role="${line%%$'\t'*}"
      fi
      printf '%s\t%s\t%s\t%s\t%s\n' "$kind" "$root" "$project" "$(project_has_repo "$root" && echo 1)" "$role"
    done
  } | state_write "$(state_file projects.tsv)"
}

# reviews.tsv: the open PRs of others, from the full PR caches; requested 1: your review is asked,
# reviewed 1: your latest review is in (approved, changes or a comment), the PR waits on its author.
STATE_REVIEWS_HEADER=$'project\troot\tnumber\ttitle\tauthor\tbranch\tdraft\tci\treview\tmergeable\turl\trequested\tworktree\tchecks\treviewed'
state_reviews() {
  local root label projects
  projects="${1-$(state_gh_projects)}"
  {
    printf '%s\n' "$STATE_REVIEWS_HEADER"
    while IFS=$'\t' read -r root label; do
      [ -n "$root" ] || continue
      state_reviews_project "$root" "$label" "$(gh_login "$root")" "$(project_worktrees "$root")"
    done <<< "$projects"
  } | state_put reviews
}

# The reviews rows of the project at ROOT ($1, label $2), for you ($3), its worktrees ($4, project_worktrees).
state_reviews_project() {
  S_WT="$4" awk -F'\t' -v OFS='\t' -v label="$2" -v root="$1" -v me="$3" '
    BEGIN { m = split(ENVIRON["S_WT"], W, "\n"); for (i = 1; i <= m; i++) { split(W[i], f, "\t"); if (f[2] != "") path[f[2]] = f[1] } }
    $9 != me {
      req = (me != "" && index("," $11 ",", "," me ",")) ? 1 : 0
      done = (me != "" && index("," $14 ",", "," me ",")) ? 1 : 0
      print label, root, $1, $2, $9, $3, $7, $4, $5, $6, $8, req, (($3 in path) ? path[$3] : "-"), ($12 == "" ? "-" : $12), done
    }' "$(state_file "prs-full-$(state_slug "$1").tsv")" 2>/dev/null
}

# ── Command ─────────────────────────────────────────────────────────────────

# A table `omac state` shows: a domain of omac.db, or projects.tsv.
state_table() { if [ "$1" = projects ]; then cat "$(state_file projects.tsv)" 2>/dev/null; else state_rows "$1"; fi; }

# Each task's look, as the Core computes it for every view (packages/code/core/taskLook.ts, #1708): whether it waits on
# you and on what, its lane, its face, at work, at rest, asleep, starting. A TSV: path and the look's fields, - for empty.
state_looks() { core_node "$OMAC_HOME/packages/code/core/taskLook.ts" "$(state_dir)" 2>/dev/null; }

cmd_state() {
  omac_path
  case "${1:-}" in
    --refresh)
      : > "$(state_file github.request)"
      state_projects; state_ports --fetch >/dev/null; state_admins; state_backlog; state_tasks "$(sess_agents | sess_signin_mark)"; state_reviews ;;
    --dir) state_dir ;;
    tasks|backlog|reviews|queue|projects|loop)
      if [ "${2:-}" = --root ] && [ -n "${3:-}" ]; then
        state_table "$1" | awk -F'\t' -v root="$3" 'NR == 1 { for (i = 1; i <= NF; i++) if ($i == "root") column = i; print; next } column && $column == root' | tsv_table
      else
        state_table "$1" | tsv_table
      fi ;;
    done)
      core_node "$OMAC_HOME/packages/code/core/recap.ts" "$(state_dir)" list "${3:-}" 2>/dev/null | tsv_table ;;
    looks) state_looks | tsv_table ;;
    *) echo "usage: omac state [--refresh | --dir | tasks|backlog|reviews|queue|projects|loop|done [--root ROOT] | looks]" >&2; return 1 ;;
  esac
}
