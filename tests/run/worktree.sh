# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/worktree/.
#
#   worktree/NAME.env        SUBAGENTS (picked, merged, unique or dirty: the
#                            sub-agent worktrees an OMAC worktree's agent left),
#                            ROOT (picked, fresh or unique: those under the main
#                            checkout, from its base), FORCE: the board's
#                            worktrees, then project_subagents_drop; STRAYS=1
#                            adds a review copy under STATE and a copy in
#                            $TMPDIR, never on the board
# shellcheck disable=SC1090,SC2016,SC2034

run_worktree() {
  (
    SUBAGENTS="" ROOT="" FORCE="" STRAYS=""
    . "$1"
    local tmp repo wt kind sub git_q
    tmp=$(project_realpath "$(mktemp -d)"); repo="$tmp/project" HOME="$tmp"
    wt="$HOME/.omac/worktrees/project/253-issue"
    git_q() { git -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false "$@" >/dev/null 2>&1; }
    git init -q -b main "$repo" && git_q -C "$repo" commit --allow-empty -m base
    git_q -C "$repo" worktree add -b 253-issue "$wt"
    if [ -n "$STRAYS" ]; then
      git_q -C "$repo" worktree add --detach "$tmp/state/review-checkout.abc" main
      git_q -C "$repo" worktree add --detach "$tmp/tmp/pr-copy" main
    fi
    for kind in $SUBAGENTS root-${ROOT// / root-}; do
      case "$kind" in
        root-) continue ;;
        root-*) sub="$repo/.claude/worktrees/agent-$kind"; git_q -C "$repo" worktree add -b "worktree-agent-$kind" "$sub" main ;;
        *) sub="$wt/.claude/worktrees/agent-$kind"; git_q -C "$wt" worktree add -b "worktree-agent-$kind" "$sub" ;;
      esac
      case "${kind#root-}" in
        fresh) ;;
        dirty) echo wip > "$sub/wip.txt" ;;
        *) echo "$kind" > "$sub/$kind.txt"; git_q -C "$sub" add -A; git_q -C "$sub" commit -m "$kind" ;;
      esac
      case "${kind#root-}" in
        picked) git_q -C "$wt" cherry-pick "worktree-agent-$kind" ;;
        merged) git_q -C "$wt" merge --ff-only "worktree-agent-$kind" ;;
      esac
    done
    echo "--- board"
    project_worktrees "$repo" | sed "s|$tmp/||"
    echo "--- drop"
    if project_subagents_drop "$wt" "$FORCE"; then echo "dropped all"; else echo "kept some"; fi
    echo "--- left"
    git -C "$repo" worktree list --porcelain | sed -n "s|^worktree $tmp/||p"
    git -C "$repo" for-each-ref --format='%(refname:short)' 'refs/heads/worktree-agent-*'
    rm -rf "$tmp"
  )
}
