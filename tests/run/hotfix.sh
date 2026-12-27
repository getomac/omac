# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/hotfix/.
#
#   hotfix/NAME.env          STATE (clean, dirty, branch, behind, rebase, lock): a real
#                            repo put in that state, then what hotfix_check says
#                            and its exit status
# shellcheck disable=SC1090,SC2016,SC2034

run_hotfix() {
  (
    . "$1"
    local tmp repo gitdir
    tmp=$(project_realpath "$(mktemp -d)"); repo="$tmp/project"
    git init -q -b main "$repo" && git -C "$repo" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false commit -q --allow-empty -m base
    gitdir="$repo/.git"
    case "$STATE" in
      dirty) echo wip > "$repo/wip.txt" ;;
      branch) git -C "$repo" checkout -q -b feature ;;
      behind)
        git init -q --bare -b main "$tmp/origin.git"
        git -C "$repo" remote add origin "$tmp/origin.git" && git -C "$repo" push -q origin main
        git clone -q "$tmp/origin.git" "$tmp/other"
        git -C "$tmp/other" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false commit -q --allow-empty -m upstream
        git -C "$tmp/other" push -q origin main ;;
      rebase) mkdir "$gitdir/rebase-merge" ;;
      lock) : > "$gitdir/index.lock" ;;
    esac
    hotfix_check "$repo" | sed "s|$tmp/||"
    echo "status ${PIPESTATUS[0]}"
    rm -rf "$tmp"
  )
}
