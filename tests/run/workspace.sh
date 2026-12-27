# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/workspace/ (#1679): omac workspace and omac project show --workspace.
# shellcheck disable=SC1090,SC2016,SC2034

run_workspace() {
  (
    HOME=$(mktemp -d); XDG_STATE_HOME="$HOME/state"
    export HOME XDG_STATE_HOME
    . "$1"
    rm -rf "$HOME"
  )
}
