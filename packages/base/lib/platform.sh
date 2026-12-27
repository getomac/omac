# shellcheck shell=bash
# omac — what differs between macOS and Linux, in one place: notifications,
# the browser, the clipboard, terminals, secrets, file times, package hints and
# starting at login. Sourced by bin/omac. Design: docs/SERVER.md « On Linux ».
#
# On Linux, OMAC is its CLI, `omac watch` and `omac serve` (the cockpit as an
# app window or on the iPad), and Walker, Omarchy's menu or fzf for lists.

# The public repository, a commit per version (publish/): what everyone installs, and the installer every machine reads.
OMAC_PUBLIC_REPO="getomac/omac"

# The repository of the omac that runs, owner/name: OMAC_REPO (config.sh), else its clone's origin on GitHub (a deploy
# key's ssh alias, git@github-omac:owner/name, included), else the public one (the Mac app's bundle).
omac_repo() {
  local url
  [ -z "${OMAC_REPO:-}" ] || { printf '%s' "$OMAC_REPO"; return 0; }
  url=$(git -C "$OMAC_HOME" remote get-url origin 2>/dev/null); url="${url%/}"; url="${url%.git}"
  if [[ "$url" =~ ^((https|ssh)://[^/]*github[^/]*/|([^/@:]+@)?[^/:]*github[^/:]*:)([^/]+/[^/]+)$ ]]; then printf '%s' "${BASH_REMATCH[4]}"
  else printf '%s' "$OMAC_PUBLIC_REPO"; fi
}

on_linux() { [ "${OMAC_PLATFORM:=$(uname -s)}" != Darwin ]; }

service_needs_graphical_session() {
  ! on_linux && [ -n "${SSH_CONNECTION:-}${SSH_TTY:-}" ]
}

service_graphical_ready() {
  tmux_server_running && return 0
  echo "omac: cannot start services from SSH without the omac tmux server. Log in to the Mac's graphical session and run omac startup, then retry." >&2
  return 1
}

service_start_graphical() {
  local command background=()
  service_graphical_ready || return 1
  printf -v command '%q ' env -u SSH_CONNECTION -u SSH_TTY -u SSH_CLIENT "OMAC_HOME=$OMAC_HOME" "$OMAC_HOME/bin/omac" "$@"
  [ "$1" = watch ] && background=(-b)
  tmux -L omac run-shell ${background[@]+"${background[@]}"} "${command% }"
}

# The processes working in DIR (their working directory is in it): a dev server
# or a script an agent left running. Not by their command line, which an editor
# opened on DIR shares. This shell, the ones that started it and its own
# children are left out; it looks from /, so that its own pipes are not in DIR.
pids_in_dir() (
  dir="${1%/}"
  [ -n "$dir" ] && [ "$dir" != / ] || exit 0
  cd / || exit 0
  mine=$(ps -axo pid=,ppid= 2>/dev/null | awk -v me=$$ '
    { parent[$1] = $2; kids[$2] = kids[$2] " " $1 }
    END {
      for (p = me; p > 1 && !(p in out); p = parent[p]) out[p] = 1
      queue = me
      while (queue != "") {
        n = split(queue, list, " "); queue = ""
        for (i = 1; i <= n; i++) { out[list[i]] = 1; queue = queue kids[list[i]] }
      }
      for (p in out) printf " %s", p
      print " "
    }')
  {
    if on_linux; then
      for pid in /proc/[0-9]*; do
        cwd=$(readlink "$pid/cwd" 2>/dev/null) || continue
        case "$cwd/" in "$dir"/*) echo "${pid#/proc/}" ;; esac
      done
    else
      lsof -nP -a -d cwd -Fpn 2>/dev/null | awk -v d="$dir/" '/^p/ { p = substr($0, 2) } /^n/ && index(substr($0, 2) "/", d) == 1 { print p }'
    fi
  } | sort -un | while read -r pid; do case "$mine" in *" $pid "*) ;; *) echo "$pid" ;; esac; done
)

# Stop what still runs in DIR: TERM, then KILL what is left after two seconds.
stop_dir_processes() {
  local pids i
  pids=$(pids_in_dir "$1")
  [ -n "$pids" ] || return 0
  # shellcheck disable=SC2086  # one pid per word
  kill $pids 2>/dev/null
  for i in 1 2 3 4; do
    sleep 0.5
    pids=$(pids_in_dir "$1")
    [ -n "$pids" ] || return 0
  done
  # shellcheck disable=SC2086
  kill -9 $pids 2>/dev/null
  return 0
}

# OMAC in a container (the Dockerfile): s6 runs omac watch and omac serve, no
# systemd, Tailscale beside them, no Docker.
in_container() { [ -n "${OMAC_CONTAINER:-}" ]; }

# A desktop session to open windows in (a server over SSH has none).
linux_desktop() { [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]; }

# pnpm's home (pnpm and its global packages): PNPM_HOME, else pnpm's default.
pnpm_home() {
  if [ -n "${PNPM_HOME:-}" ]; then printf %s "$PNPM_HOME"
  elif on_linux; then printf %s "${XDG_DATA_HOME:-$HOME/.local/share}/pnpm"
  else printf %s "$HOME/Library/pnpm"; fi
}

# The tool directories a GUI app or a service may lack (pnpm's PNPM_HOME,
# Homebrew, ~/.local/bin), put first only when PATH does not have them: a PATH
# that does keeps its order, so a tool's real install (mise's) stays ahead of a
# shim of the same name in ~/.local/bin that would call itself again.
omac_path() {
  local dir path="$PATH" pnpm
  pnpm=$(pnpm_home)
  for dir in "$pnpm" "$pnpm/bin" "$HOME/.local/bin" /usr/local/bin /opt/homebrew/bin; do
    case ":$path:" in *":$dir:"*) ;; *) [ -d "$dir" ] && path="$dir:$path" ;; esac
  done
  PATH="$path"
}

# tsv_table: tab-separated lines on stdin as aligned columns, two spaces
# apart, like `column -t -s TAB`, which a Linux without util-linux lacks.
tsv_table() {
  awk -F'\t' '
    { rows[NR] = $0; for (i = 1; i <= NF; i++) if (length($i) > width[i]) width[i] = length($i) }
    END {
      for (r = 1; r <= NR; r++) {
        n = split(rows[r], cell, "\t"); line = ""
        for (i = 1; i < n; i++) line = line sprintf("%-" (width[i] + 2) "s", cell[i])
        print line cell[n]
      }
    }'
}

# pid_is FILE PATTERN: the pid in FILE is alive and its command matches PATTERN
# (a case pattern). After a crash and a reboot, a pid file left behind names
# someone else's process: never believed, never killed, on its pid alone.
pid_is() {
  local pid
  pid=$(cat "$1" 2>/dev/null)
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$pid" 2>/dev/null || return 1
  # shellcheck disable=SC2254
  case "$(ps -p "$pid" -o command= 2>/dev/null)" in $2) return 0 ;; esac
  return 1
}

file_mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null; }

# `size mtime` of each FILE, one line each in their order, in one process; fails when one could not be read.
files_stamp() {
  [ $# -gt 0 ] || return 0
  if on_linux; then stat -c '%s %Y' -- "$@" 2>/dev/null; else stat -f '%z %m' -- "$@" 2>/dev/null; fi
}

# How many seconds ago the process PID started, from ps's [[dd-]hh:]mm:ss.
process_age() {
  local etime days=0 part seconds=0 IFS=:
  etime=$(ps -o etime= -p "$1" 2>/dev/null | tr -d ' ')
  [ -n "$etime" ] || return 1
  case "$etime" in *-*) days=${etime%%-*}; etime=${etime#*-} ;; esac
  for part in $etime; do seconds=$(( seconds * 60 + 10#$part )); done
  echo $(( 10#$days * 86400 + seconds ))
}

# The package that brings COMMAND, as this machine installs it.
pkg_hint() {
  local pkg="${2:-$1}"
  if ! on_linux; then printf 'brew install %s' "$pkg"; return; fi
  [ "$pkg" = node ] && pkg=nodejs
  if command -v apt-get >/dev/null 2>&1; then printf 'sudo apt install %s' "$pkg"
  elif command -v dnf >/dev/null 2>&1; then printf 'sudo dnf install %s' "$pkg"
  elif command -v pacman >/dev/null 2>&1; then [ "$pkg" = gh ] && pkg=github-cli; printf 'sudo pacman -S %s' "$pkg"
  elif command -v zypper >/dev/null 2>&1; then printf 'sudo zypper install %s' "$pkg"
  else printf 'install %s' "$pkg"; fi
}

linux_notify() {
  command -v notify-send >/dev/null 2>&1 && linux_desktop || return 0
  notify-send -a OMAC "$1" "${2:-}" >/dev/null 2>&1
}

# Open URLs in the browser: OMAC_BROWSER (a command) or the desktop's default.
linux_open_url() {
  linux_desktop || return 0
  local url
  for url in "$@"; do
    if [ -n "${OMAC_BROWSER:-}" ] && command -v "${OMAC_BROWSER%% *}" >/dev/null 2>&1; then
      # shellcheck disable=SC2086 # OMAC_BROWSER may carry its own arguments
      ( nohup ${OMAC_BROWSER} "$url" >/dev/null 2>&1 & )
    else
      ( nohup xdg-open "$url" >/dev/null 2>&1 & )
    fi
  done
}

linux_terminal() {
  local term
  [ -n "${OMAC_TERMINAL:-}" ] && { printf '%s' "$OMAC_TERMINAL"; return; }
  for term in ghostty alacritty kitty wezterm foot gnome-terminal konsole xterm; do
    command -v "$term" >/dev/null 2>&1 && { printf '%s' "$term"; return; }
  done
  return 1
}

# A command in a new terminal window, when there is a desktop to open it on.
linux_term_exec() {
  local cmd="$1" term
  linux_desktop && term=$(linux_terminal) || { echo "No terminal to open: run it yourself: $cmd" >&2; return 1; }
  case "$term" in
    wezterm)        ( nohup wezterm start -- /bin/sh -lc "$cmd" >/dev/null 2>&1 & ) ;;
    gnome-terminal) ( nohup gnome-terminal -- /bin/sh -lc "$cmd" >/dev/null 2>&1 & ) ;;
    kitty|foot)     ( nohup "$term" /bin/sh -lc "$cmd" >/dev/null 2>&1 & ) ;;
    *)              ( nohup "$term" -e /bin/sh -lc "$cmd" >/dev/null 2>&1 & ) ;;
  esac
}

# A Chromium-family browser's command, for its app windows (--app=):
# OMAC_BROWSER when it is one, else the first installed.
linux_chromium() {
  local browser browsers="chromium chromium-browser google-chrome-stable google-chrome brave brave-browser microsoft-edge vivaldi"
  [ -n "${OMAC_BROWSER:-}" ] && browsers="${OMAC_BROWSER%% *}"
  for browser in $browsers; do
    case "${browser##*/}" in
      chromium*|google-chrome*|brave*|microsoft-edge*|vivaldi*) command -v "$browser" >/dev/null 2>&1 && { printf '%s' "$browser"; return 0; } ;;
    esac
  done
  return 1
}

# The cockpit as an app window of its own (the browser without its chrome):
# Omarchy's launcher brings forward the one open on that host; else a
# Chromium-family browser's --app window; else a browser tab.
linux_open_app() {
  local url="$1" host browser
  linux_desktop || return 0
  if command -v omarchy-launch-or-focus-webapp >/dev/null 2>&1 && command -v hyprctl >/dev/null 2>&1; then
    host="${url#*://}"; host="${host%%[:/]*}"
    ( nohup omarchy-launch-or-focus-webapp "${host}__" "'$url'" >/dev/null 2>&1 & )
  elif browser=$(linux_chromium); then
    ( nohup "$browser" --app="$url" >/dev/null 2>&1 & )
  else
    linux_open_url "$url"
  fi
}

# The cockpit's window on a Mac: an app window of a Chromium
# browser (--app, no tabs or address bar), or a tab of any other browser.
mac_open_app() {
  local url="$1" browser; browser="$(browser_app)"
  if is_chromium "$browser"; then
    open -na "$browser" --args ${OMAC_BROWSER_PROFILE:+--profile-directory="$OMAC_BROWSER_PROFILE"} --app="$url"
  else
    open -a "$browser" "$url"
  fi
}

# A picker for OMAC's keys: Walker in dmenu mode, or Omarchy's own menu since
# Omarchy 4; fzf when run from a terminal.
linux_menu() {
  linux_desktop || return 1
  if command -v walker >/dev/null 2>&1; then printf walker
  elif command -v omarchy-menu-select >/dev/null 2>&1; then printf omarchy
  else return 1; fi
}

linux_choose() {
  local items="$1" title="$2" options=() option
  if [ -t 0 ] && command -v fzf >/dev/null 2>&1; then
    printf '%s\n' "$items" | fzf --prompt="$title  " --reverse --height=100% --info=inline-right \
      --no-scrollbar --border=rounded --padding=1,2 --delimiter='│' --with-nth=1 --nth=1
    return 0
  fi
  case "$(linux_menu)" in
    walker) printf '%s\n' "$items" | walker --dmenu -p "$title…" 2>/dev/null ;;
    omarchy)
      while IFS= read -r option; do options+=("$option"); done <<< "$items"
      omarchy-menu-select "$title" "${options[@]}" 2>/dev/null ;;
  esac
  return 0
}

# Secrets (the agents' API keys): the login keychain on macOS, the Secret
# Service (secret-tool, GNOME Keyring or KWallet) on Linux. A Linux server has
# no Secret Service on its session bus: the secrets go to secret_file instead,
# one account<TAB>value line each, mode 600. A read tries the Secret Service
# first, then the file. The key goes in on stdin (security -i reads its commands
# there) or through a builtin, never in an argv that ps shows.
secret_file() { state_file secrets; }

# True when secret-tool is there and a Secret Service answers it.
secret_service_up() {
  local error
  command -v secret-tool >/dev/null 2>&1 || return 1
  error=$(secret-tool lookup service omac-probe account omac-probe 2>&1 >/dev/null)
  [ -z "$error" ]
}

secret_file_get() {
  local file account value
  file=$(secret_file)
  [ -f "$file" ] || return 1
  while IFS=$'\t' read -r account value; do
    [ "$account" = "$1" ] && [ -n "$value" ] && { printf '%s' "$value"; return 0; }
  done < "$file"
  return 1
}

# secret_file_put ACCOUNT [VALUE]: replaces ACCOUNT's line; without a VALUE, drops it.
secret_file_put() {
  local file tmp account value
  file=$(secret_file)
  [ -f "$file" ] || [ -n "${2:-}" ] || return 0
  tmp=$(umask 077; mktemp "$file.XXXXXX") || return 1
  {
    if [ -f "$file" ]; then
      while IFS=$'\t' read -r account value; do
        [ -n "$account" ] && [ "$account" != "$1" ] && printf '%s\t%s\n' "$account" "$value"
      done < "$file"
    fi
    [ -z "${2:-}" ] || printf '%s\t%s\n' "$1" "$2"
  } > "$tmp" && chmod 600 "$tmp" || { rm -f "$tmp"; return 1; }
  if [ -s "$tmp" ]; then mv -f "$tmp" "$file"; else rm -f "$tmp" "$file"; fi
}

secret_get() {
  local value
  if on_linux; then
    if command -v secret-tool >/dev/null 2>&1; then
      value=$(secret-tool lookup service omac account "$1" 2>/dev/null)
      [ -n "$value" ] && { printf '%s' "$value"; return 0; }
    fi
    secret_file_get "$1"
  else
    security find-generic-password -s omac -a "$1" -w 2>/dev/null
  fi
}

secret_set() {
  if on_linux; then
    if secret_service_up; then
      printf '%s' "$2" | secret-tool store --label "omac $1" service omac account "$1" || return 1
      secret_file_put "$1"
      return 0
    fi
    case "$1$2" in
      *[$'\t\n\r']*) echo "$1 can't hold a tab or a line break" >&2; return 1 ;;
    esac
    secret_file_put "$1" "$2" || { echo "Could not save $1 in $(short_path "$(secret_file)")" >&2; return 1; }
  else
    case "$1$2" in
      *[\"\\]* | *[![:print:]]*) echo "$1 can't hold a quote, a backslash or a control character" >&2; return 1 ;;
    esac
    printf 'add-generic-password -U -s omac -a "%s" -w "%s"\n' "$1" "$2" | security -i >/dev/null
    [ "$(secret_get "$1")" = "$2" ] || { echo "The keychain did not save $1" >&2; return 1; }
  fi
}

secret_delete() {
  if on_linux; then
    command -v secret-tool >/dev/null 2>&1 && secret-tool clear service omac account "$1" 2>/dev/null
    secret_file_put "$1"
  else
    security delete-generic-password -s omac -a "$1" >/dev/null 2>&1
  fi
  true
}

# ── Login on Linux: systemd user services ────────────────────────────────────
# omac-watch keeps the cockpit's state; omac-serve shares it (omac serve, on
# OMAC_SERVE_HOST). Both restart on failure and start with the user's session,
# with the PATH of the shell that ran `omac login on`, where the agents are.
# KillMode=process: a restart stops the service's own process only, never a
# tmux server or a front it started (#179).

# Linger on: the user's services start at boot and outlive the last session.
linux_lingering() { [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = yes ]; }

linux_unit_dir() { printf '%s/systemd/user' "${XDG_CONFIG_HOME:-$HOME/.config}"; }

linux_unit() {
  local description="$1" command="$2" after="${3:-}"
  cat <<UNIT
[Unit]
Description=$description
${after:+After=$after
Wants=$after
}
[Service]
Environment=OMAC_HOME=$OMAC_HOME
Environment=PATH=$(omac_path; printf %s "$PATH")
${DOCKER_HOST:+Environment=DOCKER_HOST=$DOCKER_HOST
}ExecStart=$OMAC_HOME/bin/omac $command
Restart=on-failure
RestartSec=5
KillMode=process

[Install]
WantedBy=default.target
UNIT
}

# Units written before KillMode=process get it, then systemd reads them
# again: run by omac update, before it restarts them.
linux_units_upgrade() {
  local unit changed=""
  for unit in "$(linux_unit_dir)/omac-watch.service" "$(linux_unit_dir)/omac-serve.service"; do
    [ -f "$unit" ] && ! grep -q '^KillMode=' "$unit" || continue
    sed -i 's/^RestartSec=.*/&\nKillMode=process/' "$unit" && changed=1
  done
  [ -n "$changed" ] && systemctl --user daemon-reload 2>/dev/null
  return 0
}

linux_login() {
  local dir; dir=$(linux_unit_dir)
  command -v systemctl >/dev/null 2>&1 || { echo "No systemd: start omac watch and omac serve --start from your session's autostart" >&2; return 1; }
  case "${1:-status}" in
    status) if systemctl --user is-enabled omac-watch.service >/dev/null 2>&1; then echo on; else echo off; fi ;;
    on)
      mkdir -p "$dir"
      linux_unit "OMAC watch: the cockpit's state" "watch" > "$dir/omac-watch.service"
      linux_unit "OMAC serve: the cockpit over HTTP" "serve" omac-watch.service > "$dir/omac-serve.service"
      "$OMAC_HOME/bin/omac" watch --stop >/dev/null 2>&1
      "$OMAC_HOME/bin/omac" serve --stop >/dev/null 2>&1
      systemctl --user daemon-reload
      systemctl --user enable --now omac-watch.service omac-serve.service >/dev/null 2>&1 \
        || { echo "systemctl --user could not start them: systemctl --user status omac-watch omac-serve" >&2; return 1; }
      echo on ;;
    off)
      systemctl --user disable --now omac-watch.service omac-serve.service >/dev/null 2>&1
      rm -f "$dir/omac-watch.service" "$dir/omac-serve.service"
      systemctl --user daemon-reload
      echo off ;;
    *) echo "usage: omac login [status|on|off]" >&2; return 1 ;;
  esac
}

# qa_timed SECONDS COMMAND...: COMMAND in its own process group, the whole group stopped at the deadline (status 142).
qa_timed() {
  perl -e 'setpgrp(0, 0); $SIG{ALRM} = sub { $SIG{TERM} = "IGNORE"; kill "TERM", -$$; exit 142 }; alarm shift;
    my $pid = fork; exec @ARGV unless $pid; waitpid $pid, 0; exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' "$@"
}
