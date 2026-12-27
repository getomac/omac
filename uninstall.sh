# shellcheck shell=bash
# omac — `omac uninstall`: OMAC off the machine. Sourced by bin/omac.
#
# It asks first, then does it all. The agents' tmux sessions are stopped only
# once listed and confirmed; the clone and the state (serve tokens, push
# subscriptions, history, and the API keys Settings saved in the keychain) go
# when answered yes. --yes answers yes to each; with no terminal, the default
# answers. The login item or the systemd units, omac serve and omac
# watch stop in that order, so that none starts another, before the sessions;
# then OMAC's links go.
#
# A clone that is one of the projects, or has worktrees (a checkout OMAC is
# developed in), stays: the projects and their worktrees are never touched,
# nor a config.sh linked from outside the clone. What is left is printed.

# omac watch ends its pass before it leaves, and its background passes go on
# without it: all of them gone, nothing writes the state again. $1: the clone.
uninstall_watch_stop() {
  local pattern="($HOME/.config/omac|$1)/bin/omac watch" tries=0
  cmd_watch --stop
  pkill -f "$pattern" 2>/dev/null
  while pgrep -f "$pattern" >/dev/null && [ "$tries" -lt 50 ]; do sleep 0.2; tries=$((tries + 1)); done
  pkill -9 -f "$pattern" 2>/dev/null
  return 0
}

uninstall_ask() {
  local default="$2" answer
  [ -n "$UNINSTALL_YES" ] && return 0
  { : </dev/tty; } 2>/dev/null || { [ "$default" = y ]; return; }
  read -r -p "$1 $([ "$default" = y ] && echo '[Y/n]' || echo '[y/N]') " answer </dev/tty
  [[ "${answer:-$default}" =~ ^[Yy] ]]
}

# What OMAC leaves on the machine, one line each: kept, or out of its reach.
uninstall_left() {
  local clone="$1" state="$2" config_copy="$3" sessions_kept="$4" rc
  [ -d "$HOME/.omac/worktrees" ] && echo "  $HOME/.omac/worktrees: your projects' worktrees"
  [ -d "$clone" ] && echo "  $clone: OMAC's clone"
  [ -n "$config_copy" ] && [ -e "$config_copy" ] && echo "  $config_copy: your config.sh"
  [ -d "$state" ] && echo "  $state: OMAC's state"
  [ -n "$sessions_kept" ] && echo "  The agents' tmux sessions: tmux -L omac kill-server stops them"
  for rc in "$HOME/.zshrc" "$HOME/.bash_profile" "$HOME/.bashrc"; do
    grep -qx '# OMAC' "$rc" 2>/dev/null && echo "  $rc: the PATH line OMAC added, after # OMAC"
  done
  return 0
}

cmd_uninstall() {
  local UNINSTALL_YES="" clone state sessions config_copy="" stop_sessions="" remove_clone="" remove_state="" name left
  case "${1:-}" in
    --yes|-y) UNINSTALL_YES=1 ;;
    '') ;;
    *) echo "usage: omac uninstall [--yes]" >&2; return 1 ;;
  esac
  case "${TMUX:-}" in */omac,*) echo "omac uninstall: run it from a terminal outside OMAC's tmux sessions" >&2; return 1 ;; esac
  clone=$(project_realpath "$OMAC_HOME")
  state="${XDG_STATE_HOME:-$HOME/.local/state}/omac"
  if [ -L "$clone/config.sh" ]; then
    config_copy=$(readlink "$clone/config.sh")
    case "$config_copy" in /*) ;; *) config_copy="$clone/$config_copy" ;; esac
    config_copy="$(project_realpath "$(dirname "$config_copy")")/$(basename "$config_copy")"
    case "$config_copy" in "$clone"/*) config_copy="" ;; esac
  fi

  sessions=$(cmd_sessions)
  if [ -n "$sessions" ]; then
    echo "The agents' tmux sessions, with their agents and fronts:"
    printf '%s\n' "$sessions" | sed 's/^/  /'
    uninstall_ask "Stop them?" n && stop_sessions=1
  fi
  if project_paths | cut -f2 | grep -qxF "$clone" || [ -n "$(project_worktrees "$clone")" ]; then
    echo "Keeping OMAC's clone, $clone: it is one of your projects, or has worktrees"
  elif uninstall_ask "Remove OMAC's clone, $clone?" y; then
    remove_clone=1
  fi
  uninstall_ask "Remove OMAC's state, $state (serve tokens, push subscriptions, history), and the API keys Settings saved in the keychain?" n \
    && remove_state=1

  cmd_login off >/dev/null 2>&1
  cmd_serve --stop
  uninstall_watch_stop "$clone"
  [ -n "$stop_sessions" ] && tmx kill-server 2>/dev/null

  cmd_skill --uninstall >/dev/null 2>&1
  for name in "$HOME/.local/bin/omac" "$HOME/.config/omac" "$HOME/.config/omarchy-mac" "${XDG_STATE_HOME:-$HOME/.local/state}/omarchy-mac"; do
    [ -L "$name" ] && rm -f "$name"
  done
  [ -n "$remove_clone" ] && [ -f "$clone/bin/omac" ] && rm -rf "$clone"
  if [ -n "$remove_state" ]; then
    for name in $PROVIDER_SECRETS; do secret_delete "$name"; done
    rm -rf "$state" "${XDG_STATE_HOME:-$HOME/.local/state}/omac-install.log"
  fi

  left=$(uninstall_left "$clone" "$state" "$config_copy" "$([ -n "$sessions" ] && [ -z "$stop_sessions" ] && echo 1)")
  if [ -n "$left" ]; then printf 'OMAC is uninstalled. Left on this machine:\n%s\n' "$left"
  else echo "OMAC is uninstalled: nothing of it is left on this machine."; fi
}
