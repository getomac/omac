# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/start/ (#2111).
#
#   start/NAME.env   `omac start ARGS`, then what it ran. RUNNING=1: omac serve already runs; ANSWER, what its server gives
#                    after how many looks (0 by default; never); START=fails: `omac serve --start` stops on a reason;
#                    UNITS=1: systemd runs omac, LOOPS=1: it starts it again and again; LISTEN, the address it listens on;
#                    SCREEN=1: a desktop with a browser; SSH, the session's SSH_CONNECTION; WORKER=1: a worker; NEW=1: no
#                    agent signed in. The browser, systemctl, curl, nohup'd omac are stand-ins. Not on a terminal, so the
#                    address is told without its token.
# shellcheck disable=SC1090,SC2016,SC2034

run_start() {
  (
    ARGS="" RUNNING="" ANSWER=0 START=ok UNITS="" LOOPS="" LISTEN=127.0.0.1 SCREEN="" SSH="" WORKER="" NEW=""
    . "$1"
    local home checkout="$OMAC_HOME"; home=$(mktemp -d)
    HOME="$home/home" XDG_STATE_HOME="$home/state" OMAC_HOME="$home/omac" OMAC_LANG=en LANG=C
    export HOME XDG_STATE_HOME START_DIR="$home" START
    unset SSH_TTY DISPLAY WAYLAND_DISPLAY OMAC_BROWSER OMAC_CONTAINER OMAC_SERVE_PUBLIC_URL OMAC_LANG_RESOLVED OMAC_LANG_STAMP
    SSH_CONNECTION="$SSH"
    mkdir -p "$HOME" "$OMAC_HOME/bin" "$(state_dir)"
    ln -s "$checkout/i18n" "$OMAC_HOME/i18n"
    : > "$home/calls"; echo 0 > "$home/looks"; echo 0 > "$home/restarts"
    [ -z "$RUNNING" ] || : > "$home/running"
    cat > "$OMAC_HOME/bin/omac" <<'OMAC'
#!/bin/sh
# omac watch, started just before in the background, has written its line: the calls keep one order.
[ "$1" != serve ] || until grep -q "^omac watch" "$START_DIR/calls"; do :; done
echo "omac $*" >> "$START_DIR/calls"
[ "$1" = serve ] || exit 0
[ "$START" = ok ] || { echo "omac serve: port 7685 is held by pid 12 (python3)" >&2; exit 1; }
: > "$START_DIR/running"
OMAC
    chmod +x "$OMAC_HOME/bin/omac"
    echo "$LISTEN 7685 http" > "$(serve_listen_file)"
    printf 'http://%s:7685/#token=%s' "$LISTEN" "$(serve_token)" > "$(serve_url_file)"
    [ -z "$WORKER" ] || { mkdir -p "$(dirname "$(worker_conf_file)")"; echo "OMAC_WORKER_URL=https://omac.example.ts.net" > "$(worker_conf_file)"; }
    on_linux() { return 0; }
    linux_desktop() { [ -n "$SCREEN" ]; }
    linux_chromium() { echo chromium; }
    linux_open_app() { echo "browser ${1%%=*}" >> "$home/calls"; }
    serve_tailscale_bin() { return 1; }
    serve_running() { [ -f "$home/running" ]; }
    watch_running() { [ -f "$home/running" ]; }
    project_agents() { [ -n "$NEW" ] || echo claude; }
    project_paths() { printf 'declared\t/home/camille/Dev/site\n'; }
    linux_login() { [ -n "$UNITS" ] && echo on || echo off; }
    hostname() { echo "10.0.2.15 fe80::1"; }
    id() { echo camille; }
    nohup() { "$@"; }
    systemctl() {
      case "$*" in
        *"start omac-serve"*) echo "systemctl $*" >> "$home/calls"; [ -n "$LOOPS" ] || : > "$home/running" ;;
        *" start "*) echo "systemctl $*" >> "$home/calls" ;;
        *ActiveState*) echo activating ;;
        *NRestarts*) cat "$home/restarts"; [ -z "$LOOPS" ] || echo $(( $(cat "$home/restarts") + 1 )) > "$home/restarts" ;;
      esac
    }
    journalctl() { printf 'Started omac-serve.service.\nomac serve: port 7685 is taken\n'; }
    curl() {
      local looks; looks=$(cat "$home/looks"); echo $((looks + 1)) > "$home/looks"
      [ "$ANSWER" != never ] && [ "$looks" -ge "$ANSWER" ] && printf 401 || { printf 000; return 7; }
    }
    # A server that never answers: the deadline comes at once.
    [ "$ANSWER" != never ] || sleep() { SECONDS=$((SECONDS + 1000)); }
    START_POLL=0
    # shellcheck disable=SC2086
    cmd_start $ARGS 2>&1 | sed "s#$home/home#~#g; s#$home#TMP#g"; echo "status ${PIPESTATUS[0]}"
    echo "--- calls"; cat "$home/calls"
    rm -rf "$home"
  )
}
