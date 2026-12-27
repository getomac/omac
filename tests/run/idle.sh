# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/idle/.
#
#   idle/NAME.env           AGE (days since the branch's last commit and checkout),
#                            PUSHED, DIRTY, PR (an open PR's number), ACTIONS (free,
#                            remove): isolated real worktrees with a node_modules git
#                            ignores and a vendor/ it tracks: running_idle's row, then
#                            each action's answer and what is left of the worktree
# shellcheck disable=SC1090,SC2016,SC2034

run_idle() {
  (
    AGE=30 PUSHED=1 DIRTY="" PR="" ACTIONS=""
    . "$1"
    local home root wt state then action
    home=$(project_realpath "$(mktemp -d)")
    trap 'rm -rf "$home"' EXIT
    export HOME="$home" XDG_STATE_HOME="$home/state" OMAC_HOME="$home/omac" OMAC_PROJECTS_DIR="$home/Dev"
    export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
    export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.invalid GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.invalid
    root="$home/Dev/proj" wt="$home/.omac/worktrees/proj/7-issue" state="$(project_state '')"
    then=$(( $(date +%s) - AGE * 86400 ))
    notify() { :; }
    tmux_find() { return 1; }
    mkdir -p "$home/Dev" "$home/.omac/worktrees/proj"
    git init -q --bare -b main "$home/origin.git"
    git init -q -b main "$root"
    git -C "$root" config commit.gpgsign false
    git -C "$root" remote add origin "$home/origin.git"
    printf 'node_modules/\n' > "$root/.gitignore"
    git -C "$root" add .gitignore
    git -C "$root" commit -q -m base
    git -C "$root" push -q origin main
    git -C "$root" worktree add -q -b 7-issue "$wt"
    mkdir -p "$wt/vendor" "$wt/node_modules/pkg"
    echo lib > "$wt/vendor/lib.php"; echo dep > "$wt/node_modules/pkg/index.js"
    git -C "$wt" add vendor
    GIT_AUTHOR_DATE="@$then +0000" GIT_COMMITTER_DATE="@$then +0000" git -C "$wt" commit -q -m work
    [ "$PUSHED" = 1 ] && git -C "$wt" push -q origin 7-issue
    [ -z "$DIRTY" ] || echo wip > "$wt/wip.txt"
    touch -t "$(date -u -r "$then" +%Y%m%d%H%M 2>/dev/null || date -u -d "@$then" +%Y%m%d%H%M)" "$(git -C "$wt" rev-parse --absolute-git-dir)/logs/HEAD"
    fixture_files_as_state
    printf 'path\tpr\n%s\t%s\n' "$wt" "${PR:--}" > "$state/tasks.tsv"
    echo "--- idle"
    running_idle | awk -F'\t' -v now="$(date +%s)" -v home="$home/" '
      { sub(home, "", $1); print $1, $2, $3, int((now - $4) / 86400) "d", "pr:" $5, "free:" ($7 > 0 ? "yes" : "no"), "dirty:" $8, "unpushed:" $9 }'
    for action in $ACTIONS; do
      echo "--- $action"
      RUNNING_YES=1 "running_$action" "$wt" | sed "s|$home/||g"
      [ -d "$wt" ] && echo "worktree: kept" || echo "worktree: gone"
      [ -d "$wt/node_modules" ] && echo "node_modules: kept" || echo "node_modules: gone"
      [ -d "$wt/vendor" ] && echo "vendor: kept" || echo "vendor: gone"
    done
  )
}
