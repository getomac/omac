# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/tasks/.
#
# agentfile NAME LINE: the agent's status file as its hook wrote it (status epoch session turn seq source);
# loop WORKTREE STEP MERGE: a row of the loop for it (the loop's merge mode: auto, 1 or 0);
# remote BRANCH WORKER SESSION [ahead=N … lease=STATE front=URL dev=STATE stack=HELD port=N unpublished=WHY]: a row of remote-tasks (a task a worker runs, its path absent here; + in HELD is a space);
# startmode WORKTREE MODE: the start-mode kv of the worktree (free: a free session, docs/FREE-SESSION.md);
# freetitle WORKTREE TEXT: the free-title kv of the worktree (the first line of a free session's prompt);
# folder NAME [KEY=VALUE…]: a declared folder project without a repo at ~/Dev/NAME (#1466); NAME/SESSION is its session
# subfolder (ROOT/.omac/sessions/SESSION, `session NAME/SESSION` makes it); broken NAME: a declared project whose .git git
# cannot read (#1010); hold WHERE TEXT: a message held for that agent (packages/agents/core/held.ts), the paths due printed;
# companionasleep main SINCE: the companion put to sleep for being idle (orchestrator_idle_sleep); refused TEXT: why Claude refused to resume the orchestrator (orchestrator_refused). OMAC_ORCHESTRATOR is 0: a
# fixture turns it on with `project PROJECT_ORCHESTRATOR=1`.
#
#   tasks/NAME.txt           isolated real git worktrees, cached gh and simulated
#                            tmux: all the columns of state_tasks, transposed;
#                            no network, normalized paths and commit heads
#   (contracts)              the task columns (packages/code/core/observe.ts), the API schema and both
#                            cockpit fixture headers must agree
# shellcheck disable=SC1090,SC2016,SC2034

run_tasks() {
  (
    local home root state slug line op where rest name status kind path n i head key value branch sha mode model
    home=$(project_realpath "$(mktemp -d)")
    trap 'rm -rf "$home"' EXIT
    export HOME="$home" XDG_STATE_HOME="$home/state" OMAC_HOME="$home/omac" OMAC_PROJECTS_DIR="$home/Dev"
    fixture_core "$OMAC_HOME"
    unset OMAC_FRONT_HOST OMAC_MAX_AGENTS
    export OMAC_ORCHESTRATOR=0
    export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
    export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.invalid GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.invalid
    export GIT_AUTHOR_DATE='2001-01-01T00:00:00Z' GIT_COMMITTER_DATE='2001-01-01T00:00:00Z'
    root="$home/Dev/proj"; state="$(project_state '')"; slug=$(state_slug "$root")
    mkdir -p "$home/bin" "$home/.omac/worktrees/proj" "$state/agents" "$home/screens"
    fixture_project proj "$root"
    printf 'alice\n' > "$state/gh-login"
    : > "$state/listeners.tsv"; : > "$home/panes"; : > "$home/devs"
    printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "%s/gh.calls"\nexit 1\n' "$home" > "$home/bin/gh"
    chmod +x "$home/bin/gh"
    export PATH="$home/bin:$PATH"
    git init -q --bare -b main "$home/origin.git"
    git init -q -b main "$root"
    git -C "$root" config commit.gpgsign false
    git -C "$root" config omac.base main
    printf 'base\n' > "$root/base"
    git -C "$root" add base
    git -C "$root" commit -qm base
    git -C "$root" remote add origin "$home/origin.git"
    git -C "$root" push -qu origin main
    tasks_path() {
      if [ "$1" = main ]; then printf '%s' "$root"
      elif [ -d "$home/Dev/${1%%/*}" ] && [ ! -e "$home/Dev/${1%%/*}/.git" ]; then
        case "$1" in */*) project_session_dir "$home/Dev/${1%%/*}" "${1#*/}" ;; *) printf '%s/Dev/%s' "$home" "$1" ;; esac
      elif [ -e "$home/Dev/$1/.git" ]; then printf '%s/Dev/%s' "$home" "$1"
      else printf '%s/.omac/worktrees/proj/%s' "$home" "$1"; fi
    }
    tmux() { :; }
    tmx() {
      local target
      case "$1" in
        list-panes)
          case "$*" in *session_name*) cat "$home/panes" ;; *) cat "$home/devs" ;; esac ;;
        has-session)
          target="${3#=}"; grep -qF "$target|ia|" "$home/panes" ;;
        capture-pane)
          while [ "$#" -gt 0 ]; do
            if [ "$1" = -t ]; then shift; target="${1#=}"; target="${target%%:*}"; break; fi
            shift
          done
          [ ! -f "$home/screens/$target" ] || cat "$home/screens/$target" ;;
        show-options)
          target="${4#=}"; target="${target%:}"
          return 0 ;;
        *) return 1 ;;
      esac
    }
    front_sync() { :; }
    front_served() { :; }
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      op="${line%% *}"; rest="${line#* }"; where="${rest%% *}"
      path=$(tasks_path "$where")
      case "$op" in
        me) printf '%s\n' "$rest" > "$state/gh-login" ;;
        project) fixture_project proj "$root" "$rest" ;;
        folder)
          mkdir -p "$home/Dev/$where"
          if [ "$rest" = "$where" ]; then fixture_project "$where" "$home/Dev/$where"; else fixture_project "$where" "$home/Dev/$where" "${rest#* }"; fi ;;
        session) mkdir -p "$path" ;;
        broken) mkdir -p "$home/Dev/$where"; printf 'gitdir: %s/nowhere\n' "$home" > "$home/Dev/$where/.git"; fixture_project "$where" "$home/Dev/$where" ;;
        hold) printf '%s' "${rest#* }" > "$home/held"; core_node "$OMAC_HOME/packages/agents/core/held.ts" "$state" hold "$path" "$home/held" ;;
        envs)
          printf '{"scripts":{' > "$root/package.json"
          printf '%s\n' "$rest" | tr ',' '\n' | awk 'NR > 1 { printf "," } { printf "\"dev:%s\":\"dev\"", $0 }' >> "$root/package.json"
          printf '}}\n' >> "$root/package.json" ;;
        worktree) git -C "$root" worktree add -q -b "$where" "$path" origin/main >/dev/null ;;
        sibling) git -C "$root" worktree add -q --detach "$home/Dev/$where" origin/main >/dev/null ;;
        commit)
          n="${rest#* }"
          for i in $(seq 1 "$n"); do
            printf '%s %s\n' "$where" "$i" >> "$path/f$i"
            git -C "$path" add "f$i"; git -C "$path" commit -qm "$where $i"
          done ;;
        remove) git -C "$path" rm -q "${rest#* }"; git -C "$path" commit -qm "remove ${rest#* }" ;;
        base)
          git -C "$root" update-ref "refs/remotes/origin/${rest#* }" main
          project_base_keep "$root" "$where" "${rest#* }" ;;
        dirty) printf 'dirty\n' > "$path/dirty" ;;
        push) git -C "$path" push -qu origin "$where" ;;
        gone) git -C "$root" push -q origin --delete "$where" ;;
        issue) printf '%s\t%s\t-\t-\n' "$where" "${rest#* }" >> "$state/issues-$slug.tsv" ;;
        pr)
          local number=90 ci=- review=- mergeable=mergeable draft=false author=alice checks=- prhead=-
          for key in ${rest#* }; do
            value="${key#*=}"; key="${key%%=*}"
            case "$key" in
              number) number="$value" ;; ci) ci="$value" ;; review) review="$value" ;;
              mergeable) mergeable="$value" ;; draft) draft="$value" ;; author) author="$value" ;; checks) checks="$value" ;;
              head) if [ "$value" = stale ]; then prhead=$(git -C "$path" rev-parse HEAD~1); else prhead=$(git -C "$(tasks_path "$value")" rev-parse HEAD); fi ;;
              *) echo "unknown PR field: $key"; exit 1 ;;
            esac
          done
          printf '%s\tPR for %s\t%s\t%s\t%s\t%s\t%s\thttps://example.invalid/pull/%s\t%s\tfalse\t-\t%s\t%s\n' "$number" "$where" "$where" "$ci" "$review" "$mergeable" "$draft" "$number" "$author" "$checks" "$prhead" >> "$state/prs-full-$slug.tsv" ;;
        prsstate)
          local sstate=closed sfork=false shead=- smerged=""
          for key in ${rest#* }; do
            case "$key" in
              merged|closed) sstate="$key" ;;
              head=other) shead=0000000000000000000000000000000000000000 ;;
              head=*) shead=$(git -C "$(tasks_path "${key#*=}")" rev-parse HEAD) ;;
              fork=*) sfork="${key#*=}" ;;
              at=*) smerged="${key#*=}" ;;
              *) echo "unknown prsstate field: $key"; exit 1 ;;
            esac
          done
          printf '90\tPR for %s\t%s\t-\t-\t-\tfalse\t-\t-\t%s\t-\t-\t%s\t-\t-\t%s\t-\t%s\t%s\n' "$where" "$where" "$sfork" "$shead" "$sstate" "$where" "$smerged" >> "$state/prs-state-$slug.tsv" ;;
        startmode) printf '%s\t%s\n' "$path" "${rest#* }" >> "$state/start-mode" ;;
        freetitle) printf '%s\t%s\n' "$path" "${rest#* }" >> "$state/free-title" ;;
        startat) printf '%s\t%s\n' "$path" "${rest#* }" >> "$state/start-at" ;;
        account) printf '%s\t%s\n' "$path" "${rest#* }" >> "$state/project-account" ;;
        mergedat) printf '%s\t%s\n' "$where" "${rest#* }" >> "$state/prs-merged-at-$slug.tsv" ;;
        merged|closed) printf '%s\n' "$where" >> "$state/prs-$op-$slug.txt" ;;
        graphql)
          value="${rest##*head=}"; prhead=-
          case "$value" in
            "$rest") ;;
            stale) prhead=$(git -C "$root" rev-parse "$(git -C "$root" for-each-ref --format='%(refname:short)' refs/heads | grep -vx main | head -1)~1") ;;
            *) prhead=$(git -C "$(tasks_path "$value")" rev-parse HEAD) ;;
          esac
          core_node "$GITHUB_SYNC" --export "$FIXTURES/graphql/$where.json" "$state" "$root" || exit 1
          for value in prs-full prs-state; do
            sed "s/@HEAD/$prhead/g" "$state/$value-$slug.tsv" > "$home/prs-full" && mv "$home/prs-full" "$state/$value-$slug.tsv"
          done ;;
        agent)
          read -r name where status kind <<< "$rest"; path=$(tasks_path "$where")
          printf '%s 0\n' "$status" > "$state/agents/$name"
          printf '%s|ia|0|%s|agent|%s\n' "$name" "${kind:-claude}" "$path" >> "$home/panes" ;;
        agentfile) printf '%s\n' "${rest#* }" > "$state/agents/$where" ;;
        loop) read -r _ step merge <<< "$rest"; [ -s "$state/loop.tsv" ] || printf '%s\n' "$LOOP_HEADER" > "$state/loop.tsv"; printf 'proj\t%s\t7\tx\t%s\t-\t%s\t-\t0\t100\t2\t%s\t0\t-\t-\tloop\tauto\tai\tci\n' "$root" "$step" "$path" "$merge" >> "$state/loop.tsv" ;;
        stream) mkdir -p "$state/stream/$where"; read -r _ mode model <<< "$rest"; printf '%s\t%s\n' "$mode" "$model" > "$state/stream/$where/settings" ;;
        since) printf '%s\n' "$rest" | tr ' ' '\t' >> "$state/agent-since" ;;
        seen) printf '%s\n' "$rest" | tr ' ' '\t' >> "$state/agent-seen" ;;
        report) printf '%s\n' "${rest#* }" > "$(proof_dir "$path")/report.json" ;;
        pages) printf '%s\n' "${rest#* }" | tr ',' '\n' > "$(proof_dir "$path")/pages" ;;
        port) printf '1\t%s\tnode\t%s\n' "${rest#* }" "$path" >> "$state/listeners.tsv" ;;
        dev) kind=node; [ "${rest#* }" != down ] || kind=bash; printf '%s|dev|0|%s\n' "$path" "$kind" >> "$home/devs" ;;
        env) printf '%s\t%s\n' "$path" "${rest#* }" >> "$state/project-env" ;;
        admin) printf '%s\t%s\n' "$path" "${rest#* }" >> "$state/admins.tsv" ;;
        paused) printf '%s\t1\n' "$root" > "$state/orchestrator-paused" ;;
        companionasleep) printf '%s\t%s\n' "$root" "${rest#* }" > "$state/orchestrator-asleep" ;;
        asleep) printf '%s\t%s\t%s\ttask\t%s\t%s\n' "$path" "$root" "$where" "${rest#* }" "${rest#* }" >> "$state/asleep" ;;
        fresh) printf '%s' "$rest" > "$state/orchestrator-$slug.fresh" ;;
        refused) printf '%s\n' "${rest#* }" > "$state/orchestrator-$slug.refused" ;;
        remote)
          local rworker rsession rahead=- radded=- rremoved=- rdirty=- runpushed=- rupstream=- rhead=- rlease=live rfront=- rdev=- rstack=- rport=- runpublished=-
          read -r _ rworker rsession rest <<< "$rest"
          for key in $rest; do
            value="${key#*=}"; key="${key%%=*}"
            case "$key" in
              ahead) rahead="$value" ;; added) radded="$value" ;; removed) rremoved="$value" ;; dirty) rdirty="$value" ;;
              unpushed) runpushed="$value" ;; upstream) rupstream="$value" ;; head) rhead="$value" ;; lease) rlease="$value" ;; front) rfront="$value" ;; dev) rdev="$value" ;; stack) rstack="${value//+/ }" ;; port) rport="$value" ;; unpublished) runpublished="${value//+/ }" ;;
              *) echo "unknown remote field: $key"; exit 1 ;;
            esac
          done
          printf '%s\t%s\t%s\t%s\t%s\t1\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$path" "$root" "$where" "${where%%-*}" "$rworker" "$rlease" "$rsession" \
            "$rahead" "$radded" "$rremoved" "$rdirty" "$runpushed" "$rupstream" "$rhead" "$rfront" "$rdev" "$rstack" "$rport" "$runpublished" >> "$state/remote-tasks" ;;
        *) echo "unknown task instruction: $op"; exit 1 ;;
      esac
    done < "$1"
    fixture_seed
    eval "$(declare -f state_observe_apply | sed '1s/^state_observe_apply/fixture_observe_apply/')"
    state_observe_apply() { tee "$home/facts" | fixture_observe_apply; }
    state_tasks "$(sess_agents | sess_signin_mark)"
    # Prefer a branch's own current head, then its old heads, then main.
    : > "$home/heads"
    git -C "$root" for-each-ref --format='%(refname:short)' refs/heads | while read -r branch; do
      [ "$branch" != main ] || continue
      git -C "$root" rev-list "$branch" --not origin/main | while read -r sha; do
        head=$(git -C "$root" rev-parse "$branch")
        if [ "$sha" = "$head" ]; then key="@$branch"; else key="@$branch~$(git -C "$root" rev-list --count "$sha..$branch")"; fi
        printf '%s\t%s\n' "$sha" "$key"
      done
    done > "$home/heads"
    printf '%s\t@main\n' "$(git -C "$root" rev-parse main)" >> "$home/heads"
    awk -F'\t' 'NR == FNR { heads[$1] = $2; next } FNR == 1 { for (i = 1; i <= NF; i++) cols[i] = $i; count = NF; next }
      { print "== " $4; for (i = 1; i <= count; i++) print "  " cols[i] ": " (($i in heads) ? heads[$i] : $i) }' "$home/heads" <(state_rows tasks) | sed "s|$home|~|g"
    ! grep -q '^incomplete' "$home/facts" || { echo 'incomplete:'; grep '^incomplete' "$home/facts" | cut -f2 | sed "s|$home|~|g"; }
    [ ! -f "$home/held" ] || { echo 'held due:'; node --disable-warning=ExperimentalWarning --input-type=module -e '
      const { openDatabase } = await import(process.argv[1] + "/base/core/db.ts");
      const { tableRows } = await import(process.argv[1] + "/base/core/store.ts");
      const { heldDue } = await import(process.argv[1] + "/agents/core/held.ts");
      const db = openDatabase(process.argv[2] + "/omac.db");
      for (const held of heldDue(db, tableRows(db, "tasks"))) console.log(held.path, held.text);
    ' "$OMAC_HOME/packages" "$state" | sed "s|$home|~|g"; }
    if [ -s "$home/gh.calls" ]; then echo 'gh calls:'; sed "s|$home|~|g" "$home/gh.calls"; else echo 'gh calls: none'; fi
  )
}
