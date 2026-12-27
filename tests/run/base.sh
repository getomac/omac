# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/base/.
#
#   base/NAME.env            ORIGIN (origin's branches), DEFAULT (omac.base) and
#                            KEPT (the base a Start kept, project_base_keep):
#                            project_base of the project, then of its branch
# shellcheck disable=SC1090,SC2016,SC2034

run_base() {
  (
    ORIGIN="" DEFAULT="" KEPT="" OMAC_BASE_BRANCH=""
    . "$1"
    local repo b
    repo=$(mktemp -d)
    git -C "$repo" init -q
    git -C "$repo" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false commit -q --allow-empty -m base
    for b in $ORIGIN; do git -C "$repo" update-ref "refs/remotes/origin/$b" HEAD; done
    [ -n "$DEFAULT" ] && git -C "$repo" config omac.base "$DEFAULT"
    [ -n "$KEPT" ] && project_base_keep "$repo" 219-issue "$KEPT"
    echo "project: $(project_base "$repo")"
    echo "219-issue: $(project_base "$repo" 219-issue)"
    rm -rf "$repo"
  )
}
