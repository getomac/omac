# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/sess/.
#
#   sess/NAME.env            a script on a throwaway HOME (tmux faked by the script): what an
#                            agent's session start hands tmux, the state folder's mode; $repo is
#                            the checkout under test, for the files a fixture needs from it
# shellcheck disable=SC1090,SC2016,SC2034

run_sess() {
  (
    local home repo="$OMAC_HOME"
    home=$(project_realpath "$(mktemp -d)")
    export HOME="$home" TMPDIR="$home/tmp" XDG_STATE_HOME="$home/state" OMAC_HOME="$home/omac"
    mkdir -p "$TMPDIR" "$OMAC_HOME" "$home/bin"; PATH="$home/bin:$PATH"
    . "$1" 2>&1 | sed "s|$home|<home>|g"
    rm -rf "$home"
  )
}
