# shellcheck shell=bash
# omac — `omac start`: the cockpit, for the person at this terminal: omac started when it does not run (cmd_startup, what
# the login runs), waited for until it answers, then opened in the browser; without a screen, the address that works from
# another computer. The end of install.sh runs it too, with --no-open. Sourced by bin/omac.

# The server answers its own machine: a 401, without a token, is an answer. `omac serve --status` is true before that.
serve_answers() {
  local base code
  serve_running && base=$(serve_own_base 2>/dev/null) || return 1
  code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$base/api/state" 2>/dev/null)
  case "$code" in 2??|401) return 0 ;; esac
  return 1
}

start_unit_value() { systemctl --user show omac-serve.service -p "$1" --value 2>/dev/null; }

# Waits SECONDS at most for the server's answer; fails as soon as it is gone, or started again by systemd (UNIT: it runs it).
start_wait() {
  local seconds="$1" unit="$2" deadline restarts=""
  deadline=$((SECONDS + seconds))
  [ -z "$unit" ] || restarts=$(start_unit_value NRestarts)
  while ! serve_answers; do
    [ "$SECONDS" -lt "$deadline" ] || return 1
    if [ -n "$unit" ]; then
      case "$(start_unit_value ActiveState)" in active|activating|reloading) ;; *) return 1 ;; esac
      [ "$(start_unit_value NRestarts)" = "$restarts" ] || return 1
    elif ! in_container; then
      serve_running || return 1
    fi
    sleep "${START_POLL:-0.5}"
  done
}

# Why it did not start, SAID being what the start itself told, and what to do; HUNG: it ran already, without an answer.
start_failed() {
  local said="$1" unit="$2" hung="$3" log cause
  if in_container; then log="docker compose logs omac" cause="$said"
  elif [ -n "$unit" ]; then
    log="journalctl --user -u omac-serve"
    cause=$(journalctl --user -u omac-serve -n 20 --no-pager -o cat 2>/dev/null | grep -vE '^[[:space:]]*$|systemd|^(Start|Stopp|omac-serve)' | tail -n 3)
    cause="${cause:-$said}"
  else
    log=$(short_path "$(state_file serve.log)")
    cause="${said:-$(tail -n 3 "$(state_file serve.log)" 2>/dev/null)}"
  fi
  cause=$(grep -v 'omac serve: listening on' <<< "$cause")
  {
    [ -n "$hung" ] || omac_text start.failed
    [ -z "$hung" ] || omac_text start.hung
    [ -z "$cause" ] || printf '%s\n' "$cause"
    omac_text start.failed.next "log=$log"
  } | sed 's/^/  /' >&2
}

start_headless() { [ -n "${SSH_CONNECTION:-}${SSH_TTY:-}" ] || { on_linux && ! linux_desktop; }; }

start_browser_found() {
  ! on_linux || [ -n "${OMAC_BROWSER:-}" ] || linux_chromium >/dev/null || command -v xdg-open >/dev/null 2>&1 \
    || command -v omarchy-launch-or-focus-webapp >/dev/null 2>&1
}

# An address of a private network, a tailnet's included.
start_private_address() {
  case "$1" in
    10.*|192.168.*|127.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*|f[cd]*:*|fe80:*|::1) return 0 ;;
  esac
  return 1
}

# `[-p PORT ]USER@ADDRESS`, as the computer of this SSH session reached this machine; the word ADDRESS when a provider
# translates it (a private address reached from a public one) or when nothing says it.
start_ssh_target() {
  local client="" server="" port="" option=""
  read -r client _ server port <<< "${SSH_CONNECTION:-}"
  if [ -z "$server" ]; then server=$(hostname -I 2>/dev/null | awk '{ print $1 }')
  elif start_private_address "$server" && ! start_private_address "$client"; then server=""; fi
  case "$port" in ''|22) ;; *) option="-p $port " ;; esac
  printf '%s%s@%s' "$option" "$(id -un)" "${server:-ADDRESS}"
}

# What is said once the cockpit answers; OPEN: opened here, on a machine with a screen. Its token is only told to a terminal.
start_tell() {
  local open="$1" host port url target setup=""
  [ -n "$(project_agents 2>/dev/null)" ] && [ -n "$(project_paths 2>/dev/null | head -n 1)" ] || setup=$(omac_text start.setup)
  if ! start_headless || in_container; then
    if in_container; then url=$(serve_refresh_url); else url=$(serve_local_url); fi
    [ -t 1 ] && printf '  %s\n' "$(omac_text start.ready "url=$url")" || printf '  %s\n' "$(omac_text start.ready "url=${url%%#*}")"
    if [ -n "$open" ] && ! in_container && start_browser_found; then
      setup="$(omac_text start.opening)${setup:+ $setup}"
      if on_linux; then linux_open_app "$url"; else mac_open_app "$url"; fi
    fi
    [ -z "$setup" ] || printf '  %s\n' "$setup"
    return 0
  fi
  read -r host port _ < "$(serve_listen_file)"
  url=$(serve_refresh_url)
  [ -t 1 ] || url="${url%%#*}"
  if serve_reachable "$host" "$port"; then
    printf '  %s\n\n' "$(omac_text start.ready_away)"
    serve_print_url "$url"
  else
    target=$(start_ssh_target)
    printf '  %s\n\n    ssh -L %s:%s:%s %s\n\n' "$(omac_text start.ready_ssh)" "$port" "$host" "$port" "$target"
    case "$target" in *@ADDRESS) printf '  %s\n' "$(omac_text start.ssh_address)" ;; esac
    printf '  %s\n\n    %s\n' "$(omac_text start.then_open)" "$url"
  fi
  [ -z "$setup" ] || printf '\n  %s\n' "$setup"
}

cmd_start() {
  local open=1 said="" unit="" hung="" erase='\r\033[K' wait=30 state=0
  omac_path
  case "${1:-}" in
    '') ;;
    --no-open) open="" ;;
    -h|--help) echo "usage: omac start [--no-open]"; return 0 ;;
    *) omac_text start.no_argument >&2; return 1 ;;
  esac
  if worker_joined; then
    printf '  %s\n' "$(omac_text start.worker "url=$(sed -n 's/^OMAC_WORKER_URL=//p' "$(worker_conf_file)" | head -n 1)")"
    return 0
  fi
  if ! serve_answers; then
    if [ -n "${NO_COLOR:-}" ] || [ "${TERM:-dumb}" = dumb ]; then erase='\n'; fi
    [ ! -t 1 ] || printf '  %s' "$(omac_text start.starting)"
    if serve_running; then hung=1
    elif ! in_container; then
      wait=600
      login_units_on && unit=1
      said=$(cmd_startup 2>&1 >/dev/null) || state=$?
    fi
    [ "$state" != 0 ] || start_wait "$wait" "$unit" || state=1
    [ ! -t 1 ] || printf '%b' "$erase"
    if [ "$state" != 0 ]; then start_failed "$said" "$unit" "$hung"; return 1; fi
  fi
  start_tell "$open"
}
