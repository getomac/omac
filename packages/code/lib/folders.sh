# shellcheck shell=bash
# omac — OMAC's own folders, ~/.config/omac and ~/.local/state/omac, moved
# once from ~/.config/omarchy-mac and ~/.local/state/omarchy-mac. Sourced by
# bin/omac, which runs folders_move_once before any command: the first omac of
# this version moves them, whatever brought it (omac update, install.sh, a git
# pull), before anything reads or writes them.
#
# The old name stays, a link to the new one: what started before the move
# (omac watch, omac serve, an agent and its hooks) keeps working until
# it restarts. The login item and the systemd units get the new names for their
# next start.

folders_moved() { [ ! -e "$1" ] || [ "$1" -ef "$2" ]; }

# Nothing to do, without a fork, once both are moved. OMAC_HOME given with the
# old name (the login item's, until the next login) gets the new one.
folders_move_once() {
  local config="$HOME/.config" state="${XDG_STATE_HOME:-$HOME/.local/state}" lock
  if ! folders_moved "$config/omarchy-mac" "$config/omac" || ! folders_moved "$state/omarchy-mac" "$state/omac"; then
    mkdir -p "$state" && lock="$state/omac.moving" && lock_take "$lock" 30 && {
      folders_move "$config/omarchy-mac" "$config/omac" && folders_units_rename
      folders_move "$state/omarchy-mac" "$state/omac"
      lock_drop "$lock"
    }
  fi
  [ "${OMAC_HOME:-}" = "$config/omarchy-mac" ] && [ -d "$config/omac/packages" ] && OMAC_HOME="$config/omac"
  return 0
}

# OLD renamed NEW (the link itself when OLD is one), then OLD a link to NEW. A
# NEW already there is taken over only when empty; otherwise both stay as they
# are, and omac doctor says so.
folders_move() {
  local old="$1" new="$2"
  folders_moved "$old" "$new" && return 1
  [ -d "$new" ] && [ ! -L "$new" ] && rmdir "$new" 2>/dev/null
  { [ -e "$new" ] || [ -L "$new" ]; } && return 1
  mv "$old" "$new" || return 1
  folders_link_back "$old" "$new"
}

# An omac started before the move may make OLD again (mkdir -p) before the link
# is there: what it wrote goes into NEW, where a file of the same name stays
# NEW's (serve.token above all), then OLD becomes the link.
folders_link_back() {
  local old="$1" new="$2" entry tries=0
  until [ -L "$old" ] || [ "$tries" -ge 5 ]; do
    if [ -d "$old" ]; then
      for entry in "$old"/* "$old"/.[!.]*; do
        { [ -e "$entry" ] || [ -L "$entry" ]; } && ! [ "$entry" -ef "$new" ] || continue
        [ -e "$new/${entry##*/}" ] || [ -L "$new/${entry##*/}" ] || mv "$entry" "$new/"
      done
      rm -rf "$old"
    fi
    ln -s "$new" "$old" 2>/dev/null
    tries=$((tries + 1))
  done
  [ -L "$old" ]
}

# The login item (launchd) and the systemd units, written with the old folder
# and label, start from the new ones. launchd keeps the job it loaded at login
# until the next one: it already ran.
folders_units_rename() {
  local old="$HOME/.config/omarchy-mac" new="$HOME/.config/omac" agents="$HOME/Library/LaunchAgents" unit changed=""
  if [ -f "$agents/dev.omarchy-mac.startup.plist" ]; then
    OLD="$old" NEW="$new" LABEL="$(login_label)" \
      perl -pi -e 's/\Q$ENV{OLD}\E/$ENV{NEW}/g; s/dev\.omarchy-mac\.startup/$ENV{LABEL}/g' "$agents/dev.omarchy-mac.startup.plist" \
      && mv "$agents/dev.omarchy-mac.startup.plist" "$agents/$(login_label).plist"
  fi
  for unit in "$(linux_unit_dir)/omac-watch.service" "$(linux_unit_dir)/omac-serve.service"; do
    [ -f "$unit" ] && grep -qF "$old" "$unit" || continue
    OLD="$old" NEW="$new" perl -pi -e 's/\Q$ENV{OLD}\E/$ENV{NEW}/g' "$unit" && changed=1
  done
  [ -n "$changed" ] && on_linux && systemctl --user daemon-reload 2>/dev/null
  return 0
}

# The old folders left where they were, a new one being full already: OLD and
# NEW, tab-separated, one pair a line (omac doctor).
folders_unmoved() {
  local config="$HOME/.config" state="${XDG_STATE_HOME:-$HOME/.local/state}"
  folders_moved "$config/omarchy-mac" "$config/omac" || printf '%s\t%s\n' "$config/omarchy-mac" "$config/omac"
  folders_moved "$state/omarchy-mac" "$state/omac" || printf '%s\t%s\n' "$state/omarchy-mac" "$state/omac"
  return 0
}
