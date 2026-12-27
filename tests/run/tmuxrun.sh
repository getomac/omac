# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/tmuxrun/.
# shellcheck disable=SC1090,SC2016,SC2034

# A command typed with tmux_run into a shell whose line already holds text: the
# line is cleared first, so only the command runs; one longer than a terminal line runs whole (#1903).
run_tmuxrun() {
  (
    command -v tmux >/dev/null || { echo "tmux missing"; return 0; }
    local socket="omac-test-run-$$" out
    out=$(mktemp)
    tmx() { tmux -L "$socket" -f /dev/null "$@"; }
    tmx new-session -d -s one -n ia -x 200 -y 50 "bash --norc --noprofile"
    shell_ready() { [ "$(tmx display-message -p -t "=one:ia.0" '#{pane_current_command}')" = bash ]; }
    wait_for "the shell of the pane" shell_ready
    tmx send-keys -t "=one:ia.0" -l "leftover text"
    tmux_run "one:ia.0" "echo ran > '$out' # $(printf 'x%.0s' $(seq 1 3000))"
    wait_for "the typed command to run" test -s "$out"
    cat "$out"
    tmx kill-server
    rm -f "$out"
  )
}
