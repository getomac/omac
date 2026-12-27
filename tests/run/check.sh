# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/check/.
# shellcheck disable=SC1090,SC2016,SC2034

# DOWN (the items check_run finds down), UP_AT (`item:N`: it answers from the Nth
# check_run on), WAIT, FIX (--fix or empty), LOG_TEXT (what the front's log holds), STACK_FAIL and
# STACK_OK_FROM (the stack fails with that reason until its Nth bring-up), ALIVE_FROM (the Nth launch of the front stays
# alive; before it, the front dies at once), REAL=1 (check_run itself runs, on a front answering
# 200 on port 3004 and, with DOCKER=1, the main checkout's compose up), SETTLED (the items whose KO waiting cannot change): what `omac check` prints, and its exit status.
run_check() {
  (
    DOWN="" UP_AT="" WAIT=0 FIX="" LOG_TEXT="" STACK_FAIL="Docker is not running: open Docker Desktop" STACK_OK_FROM=1 ALIVE_FROM=1 SETTLED="" REAL=0 DOCKER=0
    . "$1"
    local tmp calls=0 item stack_calls=0 front_launches=0
    tmp=$(mktemp -d); git init -q "$tmp/repo"
    omac_path() { :; }
    project_load() { PROJECT_TITLE=shop PROJECT_PATH="$1" PROJECT_ROOT="$1" PROJECT_WORKTREE=""; }
    project_env_get() { echo local; }
    project_state() { echo "$tmp/state/$1"; }
    stack_log() { echo "$tmp/state/dev-logs/stack-shop.log"; }
    stack_up() {
      stack_calls=$((stack_calls + 1))
      [ "$stack_calls" -ge "$STACK_OK_FROM" ] && return 0
      STACK_WHY="$STACK_FAIL"; return 1
    }
    envstack_wanted() { return 1; }
    check_front_alive() { wait; [ "$front_launches" -ge "$ALIVE_FROM" ]; }
    eval "$(declare -f check_failure_logs | sed '1s/check_failure_logs/check_failure_logs_real/')"
    check_failure_logs() { wait; check_failure_logs_real "$@"; }
    project_dev_cmd() { echo "npm run dev"; }
    project_install_cmd() { echo "npm ci"; }
    worktree_deps_cmds() { project_install_cmd; }
    worktree_front_claim() { front_launches=$((front_launches + 1)); }
    worktree_deps_busy() { return 1; }
    OMAC_HOME="$tmp/home"; mkdir -p "$OMAC_HOME/bin"; printf '#!/bin/sh\n' > "$OMAC_HOME/bin/omac"; chmod +x "$OMAC_HOME/bin/omac"
    check_front_ports() { :; }
    short_path() { case "$1" in "$tmp"/state*) echo "<state>${1#"$tmp/state"}" ;; */repo) echo "<repo>" ;; *) echo "$1" ;; esac; }
    sleep() { SECONDS=$((SECONDS + 3)); }
    nohup() { printf '%s\n' "$LOG_TEXT" > "$tmp/state/dev-logs/shop.log"; }
    if [ "$REAL" = 1 ]; then
      project_load() { PROJECT_TITLE=shop PROJECT_PATH="$1" PROJECT_ROOT="$1" PROJECT_WORKTREE="" PROJECT_DOCKER="$DOCKER" PROJECT_URL_PATH=/shop; }
      touch "$tmp/repo/package.json"
      docker() { case "$1 ${2:-}" in "info ") return 0 ;; "compose ps") printf 'c1\nc2\n' ;; esac; }
      check_environment() { :; }
      env_ported_processes() { :; }
      check_front_ports() { printf '3004\t42\tnode\n'; }
      check_port_rival() { return 1; }
      check_http() { echo 200; }
      worktree_front_port() { echo 3004; }
      front_url() { echo "http://box:1$1"; }
      front_on() { return 1; }
    else
    check_run() {
      calls=$((calls + 1)); CHECK_OUT="" CHECK_FAIL="" CHECK_URLS="" CHECK_SETTLED=""
      for item in $DOWN; do
        case " $UP_AT " in *" $item:"*) [ "$calls" -ge "${UP_AT##*"$item":}" ] && { check_line OK "$item" up; continue; } ;; esac
        check_line KO "$item" down
        case " $SETTLED " in *" $item "*) check_settled "$item" ;; esac
      done
    }
    fi
    unset SECONDS; SECONDS=0
    cmd_check "$tmp/repo" ${FIX:+"$FIX"} ${WAIT:+--wait "$WAIT"}
    echo "exit $?"
    rm -rf "$tmp"
  )
}
