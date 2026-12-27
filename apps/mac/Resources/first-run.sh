#!/bin/bash
# omac for Mac — what the app runs at each launch: which omac it opens (this Mac's or a distant one), and for this
# Mac's, installs it on a new Mac, then gives the cockpit's address.
#
#   first-run.sh                   the distant omac remembered, else the one this Mac works for (proposed), else this Mac's
#                                  own when it is installed, else the choice
#   first-run.sh change            the choice again (the app's menu)
#   first-run.sh local             this Mac's omac, installed when missing; the distant one is forgotten. A Mac that works
#                                  for a distant omac (worker.env) never installs nor serves one: it is proposed that one
#   first-run.sh remember ORIGIN   keeps the distant omac's https address, never a token
#
# Three steps, as the app's window names them: tools (Command Line Tools and Homebrew), omac (its clone and
# install.sh --yes --no-browser) and cockpit (omac serve running, its address). bash 3.2, nothing but macOS's own tools.
#
# What it prints, read by the app (apps/mac/Resources/installer.js), one marker per line; every other line is the log:
#   ::step tools|omac|cockpit running|done
#   ::password [retry]       the app asks the macOS password, then writes it on stdin (an empty line: refused)
#   ::fail STEP CODE [PATH]  the step stops on CODE, which installer.js's messages explain (with PATH, when it names one);
#                            the app offers Retry
#   ::url URL                the cockpit's address (with its token): the app opens it
#   ::choose worker|installed|new [ADDRESS]  the app asks which omac to open, ADDRESS already filled in
#   ::back                   that question can be left: an omac was already open
#   ::open ADDRESS           the distant omac to open
# The whole output is also kept in ~/Library/Logs/omac/install.log; the password and the cockpit's token never are.
#
# The code comes from omac.bundle, next to this script (a git bundle of main, apps/mac/scripts/build-dmg.sh): no
# GitHub account needed. Its copy in ~/.local/share/omac-app is the clone's origin, so a newer app brings updates
# that omac update pulls. A clone made otherwise (from GitHub) is left as it is.
set -u

omac_bin=""
resources="$(cd "$(dirname "$0")" && pwd)"
bundle="$resources/omac.bundle"
repo="$HOME/.local/share/omac"
app_data="$HOME/.local/share/omac-app"
address_file="$app_data/address"
worker_conf="${XDG_STATE_HOME:-$HOME/.local/state}/omac/worker.env"
log_dir="$HOME/Library/Logs/omac"
homebrew_installer="https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

step() { printf '::step %s %s\n' "$1" "$2"; }
# fail STEP CODE [PATH]: the step stops here; the app explains CODE (naming PATH) and offers Retry.
fail() { printf '::fail %s\n' "$*"; exit 1; }

brew_path() {
  local candidate
  command -v brew 2>/dev/null && return 0
  for candidate in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    [ -x "$candidate" ] && { printf '%s\n' "$candidate"; return 0; }
  done
  return 1
}

# Homebrew on the PATH of this run and of the user's shells, as Homebrew says to do at the end of its install.
brew_on_path() {
  local brew line
  brew=$(brew_path) || return 0
  eval "$("$brew" shellenv)"
  line="eval \"\$($brew shellenv)\""
  grep -qsF "$line" "$HOME/.zprofile" || printf '\n# Homebrew (omac)\n%s\n' "$line" >> "$HOME/.zprofile"
}

# The macOS password, asked by the app, kept in a 0600 file of a private folder for sudo's askpass; three tries.
# Removed at exit, whatever happens (main's trap).
password_dir=""
forget_password() { [ -z "$password_dir" ] || rm -rf "$password_dir"; password_dir=""; }
ask_password() {
  local tries=0 password
  password_dir=$(mktemp -d) || fail tools homebrew
  chmod 700 "$password_dir"
  export FIRST_RUN_PASSWORD_FILE="$password_dir/password" SUDO_ASKPASS="$resources/askpass.sh"
  while [ "$tries" -lt 3 ]; do
    if [ "$tries" -eq 0 ]; then echo "::password"; else echo "::password retry"; fi
    IFS= read -r password || password=""
    [ -n "$password" ] || fail tools password-cancelled
    ( umask 077; printf '%s\n' "$password" > "$FIRST_RUN_PASSWORD_FILE" )
    password=""
    sudo -k
    sudo -A -v >/dev/null 2>&1 && return 0
    tries=$((tries + 1))
  done
  fail tools password-wrong
}

tools() {
  local installer
  step tools running
  curl -fsI --max-time 15 https://github.com >/dev/null 2>&1 || fail tools offline
  if ! brew_path >/dev/null; then
    dseditgroup -o checkmember -m "$(id -un)" admin >/dev/null 2>&1 || fail tools not-admin
    ask_password
    echo "==> Installing Homebrew (and the Command Line Tools when they are missing)"
    installer=$(curl -fsSL "$homebrew_installer") || fail tools offline
    NONINTERACTIVE=1 /bin/bash -c "$installer" </dev/null 2>&1 || fail tools homebrew
    forget_password
    brew_path >/dev/null || fail tools homebrew
  fi
  xcode-select -p >/dev/null 2>&1 || fail tools clt
  brew_owned
  brew_on_path
}

# Homebrew installed by another account of this Mac: its repository (brew --repository: /opt/homebrew on Apple Silicon,
# /usr/local/Homebrew on Intel) is not ours to write, and brew install would stop on "Permission denied". Not its
# prefix: /usr/local stays root's on Intel. Said with that path; only its owner or an administrator changes that.
brew_owned() {
  local repository
  repository=$("$(brew_path)" --repository 2>/dev/null) || return 0
  [ -z "$repository" ] || [ -w "$repository" ] || fail tools brew-owner "$repository"
}

# The app's bundle copied where the clone's origin points, when it changed.
bundle_copy() {
  [ -f "$bundle" ] || return 1
  mkdir -p "$app_data"
  cmp -s "$bundle" "$app_data/omac.bundle" || cp "$bundle" "$app_data/omac.bundle"
}

omac_install() {
  local status
  step omac running
  bundle_copy || fail omac bundle
  if [ ! -d "$repo/.git" ]; then
    echo "==> Cloning omac into $repo"
    mkdir -p "$(dirname "$repo")"
    git clone -q -b main "$app_data/omac.bundle" "$repo" 2>&1 || fail omac install
  fi
  bash "$repo/install.sh" --yes --no-browser </dev/null 2>&1
  status=$?
  [ "$status" -eq 0 ] && [ -x "$HOME/.local/bin/omac" ] || fail omac install
  step tools done
  step omac done
}

cockpit() {
  local tries=60 url
  step cockpit running
  if ! "$omac_bin" serve --status >/dev/null 2>&1; then
    "$omac_bin" serve --start 2>&1
    while ! "$omac_bin" serve --status >/dev/null 2>&1; do
      tries=$((tries - 1))
      [ "$tries" -gt 0 ] || fail cockpit serve
      sleep 0.5
    done
  fi
  url=$("$omac_bin" serve --url 2>/dev/null | head -n 1)
  # Its address on the Tailscale network (#2096) does not answer while Tailscale is off: this Mac's own then.
  case "$url" in https://*) curl -s -o /dev/null -m 8 "${url%%#*}" || url=$("$omac_bin" serve --local 2>/dev/null | head -n 1) ;; esac
  [ -n "$url" ] || fail cockpit serve
  step cockpit done
  printf '::url %s\n' "$url"
}

# The omac already installed, from this app or from any clone (~/.config/omac links to it): its command, else nothing.
installed_omac() {
  if [ -x "$HOME/.local/bin/omac" ]; then printf '%s\n' "$HOME/.local/bin/omac"
  elif [ -x "$HOME/.config/omac/bin/omac" ]; then printf '%s\n' "$HOME/.config/omac/bin/omac"
  else return 1; fi
}

# The app's bundle refreshed only for a clone this app made (its origin is the bundle's copy): any other is left alone.
refresh_own_clone() {
  local clone
  for clone in "$HOME/.config/omac" "$repo"; do
    [ "$(git -C "$clone" remote get-url origin 2>/dev/null)" = "$app_data/omac.bundle" ] || continue
    history_follow "$clone" && bundle_copy
    return 0
  done
  return 0
}

# A bundle whose history has nothing in common with CLONE's (an app of before the public repository, #2106): omac update
# cannot fast-forward to it. The clone goes to it here, its former code kept in the branch before-public, then omac is
# built and started again. Refused, the bundle left out, when the clone has commits of its own or a changed file in the way.
history_follow() {
  local clone="$1" next
  [ -f "$bundle" ] && git -C "$clone" fetch -q "$bundle" main 2>&1 || return 1
  next=$(git -C "$clone" rev-parse FETCH_HEAD) || return 1
  git -C "$clone" merge-base HEAD "$next" >/dev/null 2>&1 && return 0
  step omac running
  echo "==> This app's omac has a new history: moving $clone to it"
  git -C "$clone" merge-base --is-ancestor HEAD '@{upstream}' 2>/dev/null \
    || { echo "$clone has commits of its own: left as it is"; return 1; }
  git -C "$clone" branch -f before-public HEAD && git -C "$clone" reset -q --keep "$next" 2>&1 \
    || { echo "$clone has changed files in the way: left as it is"; return 1; }
  bundle_copy && git -C "$clone" fetch -q 2>&1
  "$omac_bin" update --restart 2>&1 || echo "omac update did not end well: the cockpit's Machines view says why"
}

# The distant omac opened last, nothing when there is none.
remembered() { [ -s "$address_file" ] && head -n 1 "$address_file"; }

# remember ORIGIN: an https origin alone, in a file only the user reads.
remember() {
  case "$1" in https://*[/#?@]*|https://) return 1 ;; https://*) ;; *) return 1 ;; esac
  mkdir -p "$app_data"
  ( umask 077; printf '%s\n' "$1" > "$address_file.new" ) && mv "$address_file.new" "$address_file"
}

# This Mac works for a distant omac: worker_joined's rule (packages/base/lib/state.sh). Its file is only read, and its
# token never.
works_for_another() { [ -s "$worker_conf" ]; }

# choose: which omac to open, with the address to propose.
choose() {
  local kind=new address
  address=$(remembered)
  if works_for_another; then
    kind=worker
    [ -n "$address" ] || address=$(sed -n 's/^OMAC_WORKER_URL=//p' "$worker_conf" | head -n 1)
  elif installed_omac >/dev/null; then
    kind=installed
  fi
  printf '::choose %s%s\n' "$kind" "${address:+ $address}"
  if [ "$kind" = installed ] || remembered >/dev/null; then echo "::back"; fi
}

this_mac() {
  if omac_bin=$(installed_omac); then
    refresh_own_clone
    step tools done
    step omac done
  else
    tools
    omac_install
    omac_bin="$HOME/.local/bin/omac"
  fi
  cockpit
}

main() {
  local address
  trap forget_password EXIT
  [ "$(uname -s)" = Darwin ] || fail tools not-mac
  case "${1:-}" in
    change) choose; return ;;
    local)
      works_for_another && { choose; return; }
      rm -f "$address_file"
      this_mac; return ;;
  esac
  if address=$(remembered); then printf '::open %s\n' "$address"
  elif works_for_another || ! installed_omac >/dev/null; then choose
  else this_mac; fi
}

# The output, passed on as it comes and kept in the log without the cockpit's token.
logged() {
  local line
  while IFS= read -r line || [ -n "$line" ]; do
    printf '%s\n' "$line"
    printf '%s\n' "${line%%#token=*}" >> "$log_dir/install.log"
  done
}

[ "${1:-}" != remember ] || { remember "${2:-}"; exit; }

mkdir -p "$log_dir"
printf '\n== %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" >> "$log_dir/install.log"
main "$@" 2>&1 | logged
exit "${PIPESTATUS[0]}"
