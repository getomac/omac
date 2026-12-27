# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/journal/.
#
#   journal/NAME.env         state files written with tsv/log/sent helpers, then omac journal per filter and sess_prompt
#                            into sent.tsv (caller, masked token, origin, at most 2 000 lines)
# shellcheck disable=SC1090,SC2016,SC2034

run_journal() {
  (
    local home
    home=$(mktemp -d); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME=/home/tester
    mkdir -p "$XDG_STATE_HOME/omac"
    tmx() { case "$1" in has-session) ;; display-message) echo "${PANE_PATH:-/home/tester/.omac/worktrees/shop/12-fix}" ;; esac; }
    tmux_has() { return 0; }
    show() { local status; echo "== $*"; cmd_journal "$@" > "$home/out" 2>&1; status=$?; sed "s|$home|<home>|g" "$home/out"; echo "-- status $status"; }
    . "$1"
    rm -rf "$home"
  )
}
