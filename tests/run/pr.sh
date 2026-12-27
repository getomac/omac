# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/pr/.
#
#   pr/NAME.env              MODE (takeover|ship), AUTHOR (me|dev), FORK, MODIFY (maintainers
#                            may edit a fork's PR), REWRITE (the branch rebased on a main that moved), MOVED (origin's branch moved after the rebase), ON_BASE (it tracks the base branch), DIVERGED (a local branch of that name
#                            exists, off the PR), TEXT, TWICE, PUSH_REFUSE (what a stubbed git push says
#                            on its first PUSH_REFUSE_TIMES attempts): real repos (origin, a fork)
#                            and a stubbed gh: takeover_act's worktree, commits, upstream,
#                            prompt and launches, or ship's push and gh calls on a PR
# shellcheck disable=SC1090,SC2016,SC2034

run_pr() {
  (
    MODE=takeover VIA="" PICK_ENV="" PICK_AGENT="" AUTHOR=me FORK=false MODIFY=true DIVERGED="" TEXT="" TWICE="" REWRITE="" MOVED="" ON_BASE="" REVIEWER="" GH_DOWN="" PUSH_REFUSE="" PUSH_REFUSE_TIMES=0
    . "$1"
    local tmp repo origin fork calls wt tip pr_json launches
    tmp=$(project_realpath "$(mktemp -d)"); repo="$tmp/project"; origin="$tmp/base/proj.git"; fork="$tmp/dev/proj"; calls="$tmp/gh.calls"; launches="$tmp/launches"
    HOME="$tmp/home"; XDG_STATE_HOME="$tmp/state"; export HOME XDG_STATE_HOME
    mkdir -p "$HOME"
    export GIT_AUTHOR_NAME=omac GIT_AUTHOR_EMAIL=omac@localhost GIT_COMMITTER_NAME=omac GIT_COMMITTER_EMAIL=omac@localhost
    git init -q --bare -b main "$origin"
    git init -q -b main "$repo"
    git -C "$repo" remote add origin "$origin"
    git -C "$repo" -c commit.gpgsign=false commit -q --allow-empty -m base
    git -C "$repo" push -q origin main
    git -C "$repo" checkout -q -b feat
    git -C "$repo" -c commit.gpgsign=false commit -q --allow-empty -m "their first"
    git -C "$repo" -c commit.gpgsign=false commit -q --allow-empty -m "their second"
    tip=$(git -C "$repo" rev-parse HEAD)
    if [ "$FORK" = true ]; then
      git init -q --bare -b main "$fork"
      git -C "$repo" push -q "$fork" feat
    else
      git -C "$repo" push -q origin feat
    fi
    git -C "$repo" push -q origin "$tip:refs/pull/7/head"
    git -C "$repo" checkout -q main
    git -C "$repo" branch -q -D feat
    if [ -n "$DIVERGED" ]; then
      git -C "$repo" checkout -q -b "$DIVERGED" main
      git -C "$repo" -c commit.gpgsign=false commit -q --allow-empty -m "old local work"
      git -C "$repo" checkout -q main
    fi
    pr_json="{\"headRefName\":\"feat\",\"isCrossRepository\":$FORK,\"maintainerCanModify\":$MODIFY,\"headRepositoryOwner\":{\"login\":\"dev\"},\"headRepository\":{\"name\":\"proj\"},\"title\":\"Their PR\",\"state\":\"OPEN\",\"url\":\"https://github.com/o/proj/pull/7\",\"createdAt\":\"2020-01-01T00:00:00Z\",\"author\":{\"login\":\"$([ "$AUTHOR" = me ] && echo me || echo dev)\"}}"
    gh() {
      printf 'gh %s\n' "$(printf '%s ' "$@" | cut -c1-70)" >> "$calls"
      case "$1 $2" in
        "pr view")
          [ -z "${GH_DOWN:-}" ] || { echo "error connecting to api.github.com" >&2; return 1; }
          case " $* " in
            *" --jq "*) local expr; expr=$(printf '%s\n' "$@" | awk 'f { print; exit } $0 == "--jq" { f = 1 }'); printf '%s' "$pr_json" | jq -r "$expr" ;;
            *) echo "PR 7 body" ;;
          esac ;;
        "pr diff") echo "diff --git a/x b/x" ;;
      esac
    }
    gh_login() { echo me; }
    github_repo() { echo o/proj; }
    notify() { echo "notify: $2"; }
    ship_open_url() { :; }
    if [ -z "$VIA" ]; then
      project_env_pick() { echo local; }
      project_agent_pick() { echo claude; }
    else
      choose_from() { echo "choose_from called" >> "$launches"; return 1; }
      osascript() { echo "osascript called" >> "$launches"; return 1; }
      project_agents() { printf 'claude\npi\n'; }
      prim_done() { :; }
    fi
    project_copy_env() { :; }
    issue_worktree_context() { :; }
    project_env_set() { :; }
    project_agent_set() { :; }
    project_launch() { echo "launch $PROJECT_AGENT_NAME $(basename "$PROJECT_AGENT_PROMPT")${VIA:+ env=$1 agent=$PROJECT_AGENT flow=$PROJECT_AGENT_FLOW}" >> "$launches"; }
    project_open() { echo "open $(basename "$1")" >> "$launches"; }
    sess_agent_send() { echo "send $(basename "$1"): $2" >> "$launches"; }
    : > "$calls"; : > "$launches"
    project_load "$repo"
    case "$MODE" in
      takeover)
        if [ -n "$VIA" ]; then prim_takeover "$repo" 7 "$TEXT" "$PICK_ENV" "$PICK_AGENT"; else takeover_act "$repo" 7 "$TEXT"; fi; echo "status $?"
        [ -z "$TWICE" ] || { takeover_act "$repo" 7 "$TEXT"; echo "status again $?"; }
        wt=$(review_worktree "$([ "$FORK" = true ] && echo dev/feat || echo feat)")
        if [ -n "$wt" ]; then
          echo "worktree: $(basename "$wt")"
          echo "commits: $(git -C "$wt" log --reverse --format=%s main..HEAD | paste -sd ',' -)"
          echo "tracks: $(git -C "$wt" config "branch.$(git -C "$wt" symbolic-ref --short HEAD).remote") $(git -C "$wt" config "branch.$(git -C "$wt" symbolic-ref --short HEAD).merge")"
          grep -h "Finish the tests\|Rebase the docs\|ask me what to do\|does not allow maintainers\|pushes your commits" "$(find "$XDG_STATE_HOME" -name '*takeover.md' | head -1)" | cut -c1-80
        else
          echo "no worktree"
        fi
        echo "branches: $(git -C "$repo" branch --format='%(refname:lstrip=2)' | paste -sd ' ' -)"
        echo "launches:"; cat "$launches" ;;
      ship)
        wt="$tmp/wt"
        git -C "$repo" worktree add -q -b 7-feat "$wt" "$tip"
        git -C "$wt" config branch.7-feat.remote origin
        git -C "$wt" config branch.7-feat.merge refs/heads/feat
        git -C "$wt" -c commit.gpgsign=false commit -q --allow-empty -m "my fix"
        if [ -n "$REVIEWER" ]; then
          git clone -q -b feat "$origin" "$tmp/reviewer"
          printf 'suggested\n' > "$tmp/reviewer/suggestion.txt"
          git -C "$tmp/reviewer" add suggestion.txt
          git -C "$tmp/reviewer" -c commit.gpgsign=false commit -q -m "Apply suggestion from review"
          git -C "$tmp/reviewer" push -q origin feat
        fi
        if [ -n "$REWRITE" ] || [ -n "$ON_BASE" ]; then
          git clone -q "$origin" "$tmp/other"
          git -C "$tmp/other" -c commit.gpgsign=false commit -q --allow-empty -m "main moved"
          git -C "$tmp/other" push -q origin main
          git -C "$wt" fetch -q origin
        fi
        [ -z "$REWRITE" ] || git -C "$wt" -c commit.gpgsign=false rebase -q origin/main
        [ -z "$ON_BASE" ] || git -C "$wt" config branch.7-feat.merge refs/heads/main
        if [ -n "$MOVED" ]; then
          git clone -q -b feat "$origin" "$tmp/other-moved"
          git -C "$tmp/other-moved" -c commit.gpgsign=false commit -q --allow-empty -m "someone else pushed"
          git -C "$tmp/other-moved" push -q origin feat
        fi
        project_load "$wt"
        mkdir -p "$(proof_dir "$wt")"
        printf '{"at":%s,"summary":"I fixed it","pr":{"title":"Mine","body":"Body","at":%s}}\n' "$(( $(date +%s) + 10 ))" "$(( $(date +%s) + 10 ))" > "$(proof_dir "$wt")/report.json"
        if [ -n "$PUSH_REFUSE" ]; then
          mkdir -p "$tmp/bin"; printf '%s\n' "$PUSH_REFUSE" > "$tmp/refusal"; echo "$PUSH_REFUSE_TIMES" > "$tmp/refusals"
          printf '#!/bin/bash\ncase " $* " in *" push "*)\n  echo push >> "%s"\n  n=$(cat "%s")\n  if [ "$n" -gt 0 ]; then echo $((n - 1)) > "%s"; cat "%s" >&2; exit 1; fi ;;\nesac\nexec %s "$@"\n' \
            "$tmp/pushes" "$tmp/refusals" "$tmp/refusals" "$tmp/refusal" "$(type -P git)" > "$tmp/bin/git"
          chmod +x "$tmp/bin/git"; : > "$tmp/pushes"
          sleep() { echo "sleep $1" >> "$tmp/pushes"; }
        fi
        PATH="${PUSH_REFUSE:+$tmp/bin:}$PATH" ship "$wt"; echo "status $?"
        [ -z "$PUSH_REFUSE" ] || { echo "push attempts:"; cat "$tmp/pushes"; }
        echo "pushed: $(git -C "$origin" log --format=%s -1 feat)"
        [ -z "$REWRITE$MOVED$ON_BASE" ] || {
          echo "origin feat is HEAD: $([ "$(git -C "$origin" rev-parse feat)" = "$(git -C "$wt" rev-parse HEAD)" ] && echo yes || echo no)"
          echo "origin main: $(git -C "$origin" log --format=%s -1 main)"
        }
        echo "gh calls:"; grep -v "pr view" "$calls" ;;
    esac
    rm -rf "$tmp"
  )
}
