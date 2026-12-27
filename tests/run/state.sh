# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/state/.
#
#   state/NAME.txt           state/cache scripts in an isolated HOME and repo:
#                            json KEY JSON, set VAR VALUE, file NAME CONTENT (printf escapes, ROOT WORK… expanded),
#                            age NAME MIN, worktree BRANCH, proof BRANCH,
#                            hold LOCK, release LOCK, run FUNCTION ARGS,
#                            show NAME, ls [DIR], calls, put DOMAIN CONTENT (state_put with this
#                            checkout's core/, or PUT_HOME's: prints its rc), db (whether omac.db
#                            was written), remote PATH (a remote-tasks row for ~/PATH), purge-proof
#                            (state_purge_proof over the projects), tasks AGENTS (state_tasks with those agent lines,
#                            printf escapes: path, stage, attention, actor, question of each task); gh applies the real jq,
#                            tmux has no session; observe (state_observe_facts, no agent), gitcalls (whether git status
#                            and other git commands ran in the project since the last gitcalls).
# shellcheck disable=SC1090,SC2016,SC2034

run_state() {
  (
    local fixture="$1" home root line cmd rest name key value file branch lock rc
    home=$(project_realpath "$(mktemp -d)")
    export HOME="$home" XDG_STATE_HOME="$home/state" OMAC_HOME="$home/omac"
    fixture_core "$OMAC_HOME"
    root="$home/proj"
    local state_test_root="$root"
    mkdir -p "$root" "$OMAC_HOME" "$home/json" "$home/.omac/worktrees/proj" "$home/bin"
    printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "%s/git-calls"\nexec "%s" "$@"\n' "$home" "$(type -P git)" > "$home/bin/git"
    chmod +x "$home/bin/git"
    export PATH="$home/bin:$PATH"
    git -C "$root" init -q
    git -C "$root" -c user.name=Test -c user.email=test@example.invalid commit -qm initial --allow-empty
    git -C "$root" remote add origin https://github.com/o/proj
    project_paths() { printf 'declared\t%s\n' "$state_test_root"; }
    state_ports() { :; }
    state_admins() { :; }
    notify() { :; }
    phone_notify() { :; }
    tmux_find() { return 1; }
    tmx() { return 1; }
    stop_dir_processes() { :; }
    watch_prs() { :; }
    watch_prs_project() { :; }
    gh_login() { echo tester; }
    gh() {
      local kind="$1" verb="$2" state="" expr="."; shift 2
      while [ $# -gt 0 ]; do
        case "$1" in --state) state="$2"; shift ;; --jq) expr="$2"; shift ;; esac
        shift
      done
      printf '%s %s %s\n' "$kind" "$verb" "$state" >> "$home/calls"
      if [ -f "$home/json/$kind-$state" ]; then
        jq -r "$expr" "$home/json/$kind-$state"
      else printf '[]\n' | jq -r "$expr"; fi
    }
    run_state_expand() {
      local text="$1" work="$home/.omac/worktrees/proj"
      text="${text//SLUG/$(state_slug "$root")}"
      text="${text//ROOT/$root}"
      text="${text//WORK/$work}"
      text="${text//HOME/$(printf '%s' "${home#/}" | tr '/:' '--')}"
      printf '%s' "$text"
    }
    project_load "$root"
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      echo "> $line"
      cmd="${line%% *}"; rest="${line#"$cmd"}"; rest="${rest# }"
      case "$cmd" in
        json) key="${rest%% *}"; printf '%s\n' "${rest#* }" > "$home/json/$key" ;;
        file) name="${rest%% *}"; file=$(state_file "$(run_state_expand "$name")")
              mkdir -p "$(dirname "$file")"; printf '%b' "$(run_state_expand "${rest#"$name" }")" > "$file"; fixture_seed ;;
        age) name="${rest%% *}"; file=$(state_file "$(run_state_expand "$name")")
             value=$(date -u -r "$(( $(date +%s) - ${rest#* } * 60 ))" +%Y%m%d%H%M.%S 2>/dev/null) \
               || value=$(date -u -d "@$(( $(date +%s) - ${rest#* } * 60 ))" +%Y%m%d%H%M.%S)
             TZ=UTC touch -t "$value" "$file" ;;
        set) export "${rest%% *}=${rest#* }" ;;
        worktree) git -C "$root" worktree add -qb "$rest" "$home/.omac/worktrees/proj/$rest" ;;
        proof) branch="$rest"; project_load "$home/.omac/worktrees/proj/$branch"
               printf 'capture\n' > "$(proof_dir "$PROJECT_PATH")/front.png"
               name=$(project_agent_base_name)
               for key in agents transcripts activity; do file=$(state_file "$key/$name"); mkdir -p "$(dirname "$file")"; echo kept > "$file"; done
               project_load "$root" ;;
        hold) lock=$(state_file "$rest"); lock_take "$lock" 0 ;;
        release) lock_drop "$(state_file "$rest")" ;;
        run) rest=$(run_state_expand "$rest")
             # shellcheck disable=SC2086
             $rest; rc=$?; wait; echo "rc $rc" ;;
        show) file=$(state_file "$(run_state_expand "$rest")")
              if [ -f "$file" ]; then cat "$file"
              elif state_has "${rest%.tsv}"; then state_rows "${rest%.tsv}"
              else echo missing; fi ;;
        ls) file=$(state_file "$(run_state_expand "$rest")")
            find "$file" -type f 2>/dev/null | sort | while IFS= read -r name; do printf '%s\n' "${name#"$file"/}"; done ;;
        calls) cat "$home/calls" 2>/dev/null ;;
        observe) state_observe_facts "" >/dev/null 2>&1; echo "rc $?" ;;
        gitcalls) grep -v -e "-C $OMAC_HOME " "$home/git-calls" > "$home/git-read"
                  printf 'git status: %s, other git: %s\n' "$(grep -q ' status ' "$home/git-read" && echo yes || echo no)" \
                    "$(grep -vq ' status ' "$home/git-read" && echo yes || echo no)"; : > "$home/git-calls" ;;
        put) name="${rest%% *}"; printf '%b' "${rest#"$name" }" | OMAC_HOME="${PUT_HOME:-${GITHUB_SYNC%/packages/code/core/github.ts}}" state_put "$name"; echo "rc $?" ;;
        db) [ -s "$(state_file omac.db)" ] && echo "omac.db kept" || echo "no omac.db" ;;
        remote) { state_rows remote-tasks; printf '%s/%s\t%s\t7-fix\t7\tmac\t1\tlive\tshop-7\t-\t-\t-\t-\t-\t-\t-\n' "$home" "$rest" "$root"; } > "$home/remote-tasks"
                mv "$home/remote-tasks" "$(state_file remote-tasks)"; fixture_seed ;;
        purge-proof) state_purge_proof "$(project_paths)"; echo "rc $?" ;;
        tasks) state_tasks "$(printf '%b' "$(run_state_expand "$rest")")" >/dev/null 2>&1; echo "rc $?"
               awk -F'\t' -v OFS='\t' 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next } { print $c["path"], $c["stage"], $c["attention"], $c["attention_actor"], $c["asks"] }' <(state_rows tasks) ;;
      esac
    done < "$fixture" 2>&1 | sed -e "s|$(state_slug "$root")|SLUG|g" -e "s|$(printf '%s' "${home#/}" | tr '/:' '--')|HOME|g" -e "s|$home|~|g"
    rm -rf "$home"
  )
}
