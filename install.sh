#!/usr/bin/env bash
# OMAC installer. Idempotent: run it again after a `git pull` (or `omac update`).
#
# From a clone:   ./install.sh
# From nowhere:   curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
#                 (clones main over HTTPS into ~/.local/share/omac, OMAC_DIR to change it;
#                 OMAC_REPO=owner/name or OMAC_GIT_URL for another repository; options after `bash -s --`)
#
# OMAC: the CLI, agents in tmux, omac watch and omac serve (the cockpit in the
# browser, for the iPad too), at login: systemd user services on Linux, a
# LaunchAgent on a Mac. One question, then a bar that moves by real steps, and
# the cockpit's address (omac start --no-open); the detail is in a log.
#
#   --yes                      take every default answer: install every
#                              missing tool
#   --branch NAME              clone NAME instead of main
#   --no-browser               neither wait for the cockpit nor give its address at the
#                              end (the Mac app, apps/mac, opens it in its own window)
#   --worker URL TOKEN         a worker of a VPS's Core (docs/WORKERS.md), in one
#                              command: what its tasks need (git, node, tmux, jq, sqlite3,
#                              gh, claude), no cockpit, omac serve nor
#                              omac watch; joined with what omac worker pair NAME
#                              printed on the VPS, its daemon started with the
#                              session (omac worker setup)
#
# A shared VPS, in one command, by an admin (docs/ARCHITECTURE.md, « VPS partagé »):
#   git clone https://github.com/getomac/omac.git /tmp/omac \
#     && sudo /tmp/omac/install.sh --shared-vps [--user omac] [--memory 8G] [--cpus 4] [--branch main] [--yes]
#   --shared-vps               a dedicated user (no sudo, not in the docker group),
#                              rootless Docker, a memory and CPU ceiling on its
#                              cgroup, then this installer as that user; with
#                              Tailscale, sudo limited to an helper that serves a
#                              task's front on the tailnet (OMAC_FRONT_HOST=tailscale)
#   --user NAME                the dedicated user (default omac)
#   --memory SIZE, --cpus N    the ceilings (default: the free memory minus a
#                              margin, half the cores)
#   --uninstall                with --shared-vps: the services, rootless Docker,
#                              linger and the ceilings; the user stays unless
#                              asked (never with --yes)
#
# What a Linux worker needs from an admin (root), from the installer and never
# from the clone its agents can edit (install.sh --worker prints it):
#   curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh \
#     | sudo bash -s -- --front-helper --user NAME
#   --front-helper             a Chrome that runs (the agents' browser, with its
#                              system libraries), Docker with NAME in its group
#                              (the projects' stacks), then the helper that serves
#                              a task's front on the tailnet and the sudoers rule
#                              that lets NAME (else the user who ran sudo) run it;
#                              never tailscale set --operator
set -euo pipefail

# The PATH of the shell that runs this: installing node or claude adds ~/.local/bin to the script's own.
SHELL_PATH="$PATH"; NEW_TERMINAL=""
# What an earlier run put there is found, though this terminal was opened before it.
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) [ ! -d "$HOME/.local/bin" ] || export PATH="$HOME/.local/bin:$PATH" ;; esac
OMAC_PUBLIC_REPO="getomac/omac"
OMAC_REPO="${OMAC_REPO:-$OMAC_PUBLIC_REPO}"
OMAC_BRANCH="${OMAC_BRANCH:-main}"
OMAC_GIT_URL="${OMAC_GIT_URL:-https://github.com/$OMAC_REPO.git}"
YES=""; NO_BROWSER=""; BRANCH_NEXT=""; SHARED_VPS=""; UNINSTALL=""; OPTION_NEXT=""; FRONT_HELPER=""; USER_GIVEN=""
SV_USER="omac"; SV_MEMORY=""; SV_CPUS=""; WORKER_URL=""; WORKER_TOKEN=""
for arg in "$@"; do
  if [ -n "$BRANCH_NEXT" ]; then OMAC_BRANCH="$arg"; BRANCH_NEXT=""; continue; fi
  if [ -n "$OPTION_NEXT" ]; then
    case "$OPTION_NEXT" in
      user) SV_USER="$arg"; USER_GIVEN=yes ;;
      memory) SV_MEMORY="$arg" ;;
      cpus) SV_CPUS="$arg" ;;
      worker-url) WORKER_URL="$arg"; OPTION_NEXT=worker-token; continue ;;
      worker-token) WORKER_TOKEN="$arg" ;;
    esac
    OPTION_NEXT=""; continue
  fi
  case "$arg" in
    --shared-vps) SHARED_VPS=yes ;;
    --front-helper) FRONT_HELPER=yes ;;
    --uninstall) UNINSTALL=yes ;;
    --user) OPTION_NEXT=user ;;
    --memory) OPTION_NEXT=memory ;;
    --cpus) OPTION_NEXT=cpus ;;
    --worker) OPTION_NEXT=worker-url ;;
    --yes|-y) YES=yes ;;
    --no-browser) NO_BROWSER=yes ;;
    --branch) BRANCH_NEXT=yes ;;
    *) echo "install.sh: unknown option $arg" >&2; exit 1 ;;
  esac
done
[ -z "$BRANCH_NEXT" ] || { echo "install.sh: --branch needs a branch name" >&2; exit 1; }
case "$OPTION_NEXT" in worker-*) echo "install.sh: --worker needs the URL and the token omac worker pair printed" >&2; exit 1 ;; esac
[ -z "$OPTION_NEXT" ] || { echo "install.sh: --$OPTION_NEXT needs a value" >&2; exit 1; }
[ -z "$WORKER_URL" ] || [ -z "$SHARED_VPS" ] || { echo "install.sh: --worker installs no cockpit: not with --shared-vps" >&2; exit 1; }
[ -z "$FRONT_HELPER" ] || [ -z "$SHARED_VPS$WORKER_URL$UNINSTALL" ] || { echo "install.sh: --front-helper installs only the helper: alone, with --user" >&2; exit 1; }
[ -z "$UNINSTALL" ] || [ -n "$SHARED_VPS" ] || { echo "install.sh: --uninstall goes with --shared-vps" >&2; exit 1; }

# ── The screen ───────────────────────────────────────────────────────────────
# In this file, since `curl | bash` has nothing else before the clone; its words too, for i18n/ is not there yet.
# SCREEN, set by screen_open: `bar` on a terminal, `lines` on one without colours, UTF-8 or 48 columns, empty when the
# output is no terminal (the Mac app, Docker, a log): then the `==> ` lines alone, which apps/mac/Resources/installer.js
# reads. `say` writes those lines, in the log when there is a screen; `step` speaks to the screen only.
SCREEN=""; LOG=/dev/null; TICKER=""; STEP=""; STEP_NAME=""; STEP_AT=0; FAILED=""
STEPS="tools node claude packages cockpit service"; [ -z "$WORKER_URL" ] || STEPS="tools node claude packages service"
# Handed over by the script that cloned this one (exec, below): the question answered, the warnings so far.
HANDED="${OMAC_INSTALL_HANDED:-}"; NOTES="${OMAC_INSTALL_NOTES:-}"; unset OMAC_INSTALL_HANDED OMAC_INSTALL_NOTES

# The language OMAC will speak (omac_lang, packages/base/lib/core.sh).
screen_language() {
  local wanted="${OMAC_LANG:-}"
  [ -n "$wanted" ] || wanted=$(sed -n 's/^OMAC_LANG="\{0,1\}\([a-z]*\).*/\1/p' "$HOME/.config/omac/config.sh" 2>/dev/null | tail -n 1) || wanted=""
  case "$wanted" in ''|auto) wanted=$(defaults read -g AppleLanguages 2>/dev/null | grep -o '[A-Za-z][A-Za-z_-]*' | head -n 1) || wanted="" ;; esac
  case "${wanted:-${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}}" in fr*) echo fr ;; *) echo en ;; esac
}

words() {
  case "$SPEAKS:$1" in
    fr:tagline) echo "Tes compagnons organisent. Tes agents travaillent. Tu décides." ;;
    fr:installing) echo "Installation d'omac" ;;
    fr:tools) echo "Installation des outils" ;;
    fr:clone) echo "Téléchargement d'omac" ;;
    fr:node) echo "Installation de Node" ;;
    fr:claude) echo "Installation de Claude Code" ;;
    fr:packages) echo "Installation des paquets" ;;
    fr:cockpit) echo "Construction du cockpit" ;;
    fr:service) echo "Mise en service" ;;
    fr:needs) echo "omac va installer sur cette machine :" ;;
    fr:with_sudo) echo "avec sudo" ;;
    fr:at_home) echo "dans ton dossier, sans sudo" ;;
    fr:brew) echo "Homebrew (plusieurs minutes)" ;;
    fr:brew_with) echo "Homebrew, avec les outils en ligne de commande d'Apple (plusieurs minutes, le mot de passe de ton Mac sera demandé)" ;;
    fr:brew_password) echo "Homebrew a besoin du mot de passe de ton Mac. Rien ne s'affiche pendant que tu le tapes." ;;
    fr:brew_refused) echo "Le mot de passe de ton Mac n'a pas été accepté, et Homebrew en a besoin. Relance l'installation pour le retaper." ;;
    fr:brew_admin) echo "omac a besoin de Homebrew, que seul un administrateur de ce Mac peut installer, et $2 ne l'est pas. Demande à un administrateur de l'installer (https://brew.sh), ou de te donner ses droits dans Réglages Système › Utilisateurs et groupes." ;;
    fr:brew_offline) echo "L'installeur de Homebrew n'a pas pu être téléchargé. Vérifie ta connexion à internet." ;;
    fr:brew_failed) echo "Homebrew ne s'est pas installé, la raison est dans le journal ci-dessous. Si ça recommence, installe-le toi-même depuis https://brew.sh." ;;
    fr:session) echo "Il démarrera avec ta session." ;;
    fr:go) echo "On y va ? [O/n]" ;;
    fr:refused) echo "Rien n'a été installé. Pour le faire toi-même, puis relancer l'installation :" ;;
    fr:failed) echo "L'installation s'est arrêtée :" ;;
    fr:log) echo "Le journal complet :" ;;
    fr:again) echo "Relance l'installation une fois corrigé : ce qui est fait ne sera pas refait." ;;
    fr:done) echo "Installé." ;;
    fr:later) echo "Plus tard, $2 le rouvre." ;;
    fr:retry) echo "Une fois corrigé : $2" ;;
    *:tagline) echo "Your companions organize. Your agents work. You decide." ;;
    *:installing) echo "Installing omac" ;;
    *:tools) echo "Installing the tools" ;;
    *:clone) echo "Downloading omac" ;;
    *:node) echo "Installing Node" ;;
    *:claude) echo "Installing Claude Code" ;;
    *:packages) echo "Installing the packages" ;;
    *:cockpit) echo "Building the cockpit" ;;
    *:service) echo "Setting up the service" ;;
    *:needs) echo "omac will install on this machine:" ;;
    *:with_sudo) echo "with sudo" ;;
    *:at_home) echo "in your home folder, without sudo" ;;
    *:brew) echo "Homebrew (several minutes)" ;;
    *:brew_with) echo "Homebrew, with Apple's command line tools (several minutes, your Mac's password will be asked)" ;;
    *:brew_password) echo "Homebrew needs your Mac's password. Nothing shows while you type it." ;;
    *:brew_refused) echo "Your Mac's password was not accepted, and Homebrew needs it. Run the installer again to type it again." ;;
    *:brew_admin) echo "omac needs Homebrew, which only an administrator of this Mac can install, and $2 is not one. Ask an administrator to install it (https://brew.sh), or to make you one in System Settings › Users & Groups." ;;
    *:brew_offline) echo "Homebrew's installer could not be downloaded. Check your internet connection." ;;
    *:brew_failed) echo "Homebrew did not install, the reason is in the log below. If it happens again, install it yourself from https://brew.sh." ;;
    *:session) echo "It will start with your session." ;;
    *:go) echo "Go ahead? [Y/n]" ;;
    *:refused) echo "Nothing was installed. To do it yourself, then run this again:" ;;
    *:failed) echo "The installation stopped:" ;;
    *:log) echo "The whole log:" ;;
    *:again) echo "Run the installer again once it is fixed: what is done is not done twice." ;;
    *:done) echo "Installed." ;;
    *:later) echo "Later, $2 opens it again." ;;
    *:retry) echo "Once it is fixed: $2" ;;
  esac
}

screen_columns() { local size; size=$(stty size 2>/dev/null </dev/tty) || size=""; size="${size#* }"; case "$size" in ''|0) size=80 ;; esac; echo "$size"; }

# The log, then the name and its line on a terminal. A second run starts a new log; the clone's own script goes on with it.
screen_open() {
  local state="${XDG_STATE_HOME:-$HOME/.local/state}"
  SPEAKS=$(screen_language)
  if mkdir -p "$state" 2>/dev/null; then
    LOG="$state/omac-install.log"
    [ -n "$HANDED" ] || ( umask 077; rm -f "$LOG"; date '+== %Y-%m-%d %H:%M:%S' > "$LOG" ) 2>/dev/null || true
    [ -w "$LOG" ] || LOG=/dev/null
  fi
  trap 'screen_leave $?' EXIT
  trap 'exit 130' INT TERM
  [ -t 1 ] || return 0
  SCREEN=lines
  case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in *[Uu][Tt][Ff]*) [ -n "${NO_COLOR:-}" ] || [ "${TERM:-dumb}" = dumb ] || [ "$(screen_columns)" -lt 48 ] || SCREEN=bar ;; esac
  [ -z "$HANDED" ] || return 0
  local line; line=$(words tagline)
  if [ "$SCREEN" = bar ]; then
    printf '\n  \033[1moma\033[38;5;147mc\033[0m\n'
    # Whole or not at all: too wide for this terminal, it would break in two.
    [ $((${#line} + 2)) -gt "$(screen_columns)" ] || printf '  \033[2m%s\033[0m\n' "$line"
    printf '\n'
  else printf '\n  omac\n  %s\n\n' "$line"; fi
}

# The bar: four cells a step, those of the step under way paler, with its name and how long it has taken.
screen_draw() {
  local number=0 name cells="" cell state seconds=$((SECONDS - STEP_AT)) text
  for name in $STEPS; do
    [ "$STEP" != "$name" ] || state=now
    case "${state:-done}" in done) cell='\033[38;5;105m■■■■' ;; now) cell='\033[38;5;147m■■■■'; state=later ;; *) cell='\033[38;5;240m□□□□' ;; esac
    cells="$cells$cell"; number=$((number + 1))
  done
  text="$STEP_NAME"
  [ -z "$STEP" ] || [ "$seconds" -lt 3 ] || [ $((number * 4 + ${#text} + 10 + ${#seconds})) -gt "$(screen_columns)" ] || text="$text \033[2m$seconds s"
  printf '\r\033[K  %b\033[0m  %b\033[0m' "$cells" "$text"
}

ticker_stop() {
  [ -n "$TICKER" ] || return 0
  kill "$TICKER" 2>/dev/null || true
  wait "$TICKER" 2>/dev/null || true
  TICKER=""
}

# step NAME [WORDS]: the step under way, a name of STEPS; WORDS, what is said of it when it is not its own.
step() {
  local number=0 name
  [ "$STEP" = "$1" ] || STEP_AT=$SECONDS
  STEP="$1"; STEP_NAME=$(words "${2:-$1}")
  for name in $STEPS; do number=$((number + 1)); [ "$name" != "$1" ] || break; done
  case "$SCREEN" in
    lines) printf '  %s/%s  %s\n' "$number" "$(printf '%s\n' $STEPS | wc -l | tr -d ' ')" "$STEP_NAME" ;;
    bar)
      ticker_stop
      printf '\033[?25l'
      screen_draw
      ( trap 'exit 0' TERM; trap - EXIT INT; while sleep 1; do screen_draw; done ) &
      TICKER=$! ;;
  esac
}

# The line above the bar, with the version once the clone says it.
screen_title() {
  case "$SCREEN" in
    bar) [ -z "$HANDED$STEP" ] || printf '\r\033[1A\033[K'; printf '  %s\n' "$1" ;;
    lines) [ "$HANDED" = clone ] || printf '  %s\n' "$1" ;;
  esac
}

screen_leave() {
  ticker_stop
  sudo_release
  [ "$SCREEN" != bar ] || printf '\033[?25h'
  # What stopped it without a word of its own (set -e): the log says it.
  if [ "$1" != 0 ] && [ "$1" != 130 ] && [ -z "$FAILED" ] && [ -n "$STEP" ]; then stop "exit $1"; fi
}

say() {
  if [ -n "$SCREEN" ]; then printf '==> %s\n' "$*" >> "$LOG"
  elif [ -t 1 ]; then printf '\033[1;32m==>\033[0m %s\n' "$*"
  else printf '==> %s\n' "$*"; printf '==> %s\n' "$*" >> "$LOG"; fi
}
# A warning: kept for the end on a screen, which would erase it.
warn() {
  if [ -n "$SCREEN" ]; then printf ' warn %s\n' "$*" >> "$LOG"; NOTES="$NOTES$*"$'\n'
  elif [ -t 1 ]; then printf '\033[1;33m warn\033[0m %s\n' "$*"
  else printf ' warn %s\n' "$*"; printf ' warn %s\n' "$*" >> "$LOG"; fi
}
screen_notes() {
  local note
  [ -n "$SCREEN" ] && [ -n "$NOTES" ] || return 0
  while IFS= read -r note; do [ -z "$note" ] || printf '  ! %s\n' "$note"; done <<< "$NOTES"
  NOTES=""
}

# stop WHY: the installation ends here, on its step, why, the end of the log and where it is.
stop() {
  FAILED=yes
  if [ -z "$SCREEN" ]; then
    warn "$1"
    [ "$LOG" = /dev/null ] || printf '%s %s\n' "$(words log)" "$LOG"
    exit 1
  fi
  ticker_stop
  [ "$SCREEN" != bar ] || [ -z "$STEP" ] || printf '\r\033[K'
  printf '  %s%s\n  %s\n' "$(words failed)" "${STEP_NAME:+ $STEP_NAME}" "$1"
  screen_notes
  if [ "$LOG" != /dev/null ]; then
    printf '\n'
    tail -n 8 "$LOG" | sed $'s/\033\\[[0-9;?]*[A-Za-z]//g; s/.*\r//' | cut -c "1-$(($(screen_columns) - 6))" | sed 's/^/    /'
    printf '\n  %s %s\n' "$(words log)" "$LOG"
  fi
  printf '  %s\n\n' "$(words again)"
  exit 1
}

# What the cockpit cannot do without: a worker and a container go on without it, omac serve tries again there.
must() { if [ -n "$WORKER_URL${OMAC_CONTAINER:-}" ]; then warn "$1"; else stop "$1"; fi; }

# run COMMAND…: its output in the log, and on the output too when that is no terminal.
run() {
  if [ -n "$SCREEN" ]; then "$@" >> "$LOG" 2>&1 </dev/null; return; fi
  "$@" 2>&1 | tee -a "$LOG"
  return "${PIPESTATUS[0]}"
}

# Node 24 or newer runs OMAC Core (packages/cockpit/core/server.ts) without a build step.
node_ready() {
  command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ] 2>/dev/null
}
# core_deps: the monorepo's npm packages (the root's package-lock.json: OMAC Core's
# and the front's), installed here and stamped as omac serve expects
# (packages/base/lib/core.sh), which installs them when it starts if this could
# not. The node_modules a checkout of before the monorepo kept in core/ and web/ go.
core_deps() {
  [ -f "$REPO/package-lock.json" ] || return 0
  node_ready && command -v npm >/dev/null 2>&1 || return 0
  say "Installing OMAC Core's packages"
  rm -rf "$REPO/core/node_modules" "$REPO/web/node_modules"
  run npm_packages || must "OMAC Core's packages did not install (cd $REPO && npm ci)"
}
npm_packages() (
  cd "$REPO" && npm ci --no-audit --no-fund && cp package-lock.json node_modules/.omac-lock
)
# build_web: the cockpit's front (web/, React) is built here, not committed;
# omac serve builds it when it starts if this could not.
build_web() {
  [ -f "$REPO/web/build.sh" ] || return 0
  node_ready && command -v npm >/dev/null 2>&1 || { must "The cockpit needs node 24 or newer and npm: omac serve will not start without them"; return 0; }
  say "Building the cockpit"
  run "$REPO/web/build.sh" --force || must "The cockpit did not build ($REPO/web/build.sh --force)"
}
# ask QUESTION [y|n]: the default answers with --yes, or on ⏎. Read from the
# terminal, since the script itself may be coming down stdin.
ask() {
  local def="${2:-n}" a
  if [ -n "$YES" ] || ! { : </dev/tty; } 2>/dev/null; then [ "$def" = y ]; return; fi
  read -r -p "$1 $([ "$def" = y ] && echo '[Y/n]' || echo '[y/N]') " a </dev/tty
  [ -z "$a" ] && a="$def"
  [[ "$a" =~ ^[Yy] ]]
}

# install_claude_native: Claude Code through its own installer (no sudo,
# ~/.local/bin, it updates itself), on Linux and macOS. Fails when it did not
# work, so macOS can fall back on Homebrew.
install_claude_native() {
  if curl -fsSL "${OMAC_CLAUDE_INSTALL_URL:-https://claude.ai/install.sh}" 2>/dev/null | bash >> "$LOG" 2>&1 \
     && [ -x "$HOME/.local/bin/claude" ]; then
    export PATH="$HOME/.local/bin:$PATH"
    return 0
  fi
  return 1
}

# ── A shared VPS (#889): a dedicated user, rootless Docker, ceilings ─────────
# Run by an admin (root), before the clone: the script may be coming down stdin.
# Never stops the system's Docker, never replaces a Docker package, never adds
# the user to the sudo or docker groups.
SV_SYSROOT="${OMAC_SYSROOT:-}"

sv_die() { printf '\033[1;31m  fail\033[0m %s\n' "$*" >&2; exit 1; }
sv_path() { printf '%s%s' "$SV_SYSROOT" "$1"; }
sv_uid() { id -u "$SV_USER"; }
sv_home() { getent passwd "$SV_USER" | cut -d: -f6; }
sv_pkg_installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'install ok installed'; }

# sv_as_user SCRIPT [ARGS...]: SCRIPT in bash as the dedicated user, with its
# systemd session (linger) and the rootless Docker's address.
sv_as_user() {
  local script="$1" uid home
  shift
  uid=$(sv_uid); home=$(sv_home)
  runuser -u "$SV_USER" -- env HOME="$home" USER="$SV_USER" LOGNAME="$SV_USER" \
    XDG_RUNTIME_DIR="/run/user/$uid" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
    DOCKER_HOST="unix:///run/user/$uid/docker.sock" OMAC_REPO="$OMAC_REPO" OMAC_GIT_URL="$OMAC_GIT_URL" OMAC_BRANCH="$OMAC_BRANCH" \
    PATH="$home/bin:$home/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    bash -c "cd \"\$HOME\" && $script" sv-user "$@"
}

sv_to_mb() {
  case "$1" in
    *[Gg]) printf '%s' "$(( ${1%[Gg]} * 1024 ))" ;;
    *[Mm]) printf '%s' "${1%[Mm]}" ;;
    *) return 1 ;;
  esac
}

sv_fmt_mb() {
  if [ $(( $1 % 1024 )) -eq 0 ]; then printf '%sG' "$(( $1 / 1024 ))"; else printf '%sM' "$1"; fi
}

sv_checks() {
  [ "$(id -u)" = 0 ] || sv_die "run it as root: git clone $OMAC_GIT_URL /tmp/omac && sudo /tmp/omac/install.sh --shared-vps"
  [ "$(uname -s)" = Linux ] || sv_die "--shared-vps is for a Linux server"
  command -v apt-get >/dev/null 2>&1 || sv_die "--shared-vps takes apt (Debian, Ubuntu): on another system, docs/ARCHITECTURE.md « VPS partagé » by hand"
  command -v systemctl >/dev/null 2>&1 && command -v loginctl >/dev/null 2>&1 || sv_die "--shared-vps needs systemd"
  case "$SV_USER" in
    ''|[!a-z_]*|*[!a-z0-9_-]*) sv_die "--user $SV_USER: a lowercase name (letters, digits, - and _)" ;;
  esac
  [ "$SV_USER" != root ] || sv_die "--user root: OMAC's agents must not run as root"
  if [ -n "$SV_MEMORY" ]; then sv_to_mb "$SV_MEMORY" >/dev/null 2>&1 || sv_die "--memory $SV_MEMORY: a size like 8G or 6144M"; fi
  if [ -n "$SV_CPUS" ]; then
    case "$SV_CPUS" in *[!0-9.]*|''|.) sv_die "--cpus $SV_CPUS: a number of cores like 4" ;; esac
  fi
}

sv_packages() {
  local pkg missing=""
  for pkg in git jq tmux perl lsof curl sqlite3 ca-certificates qrencode uidmap dbus-user-session systemd-container slirp4netns; do
    sv_pkg_installed "$pkg" || missing="$missing $pkg"
  done
  if [ -n "$missing" ]; then
    ask "Install$missing (apt)?" y || sv_die "OMAC needs:$missing"
    say "Installing$missing"
    DEBIAN_FRONTEND=noninteractive apt-get update -qq || warn "apt-get update failed"
    # shellcheck disable=SC2086
    DEBIAN_FRONTEND=noninteractive apt-get install -y $missing || sv_die "apt-get install$missing failed"
  fi
  if ! sv_pkg_installed gh && ! command -v gh >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y gh || warn "gh did not install: https://github.com/cli/cli/blob/trunk/docs/install_linux.md"
  fi
  sv_docker_extras
}

# The rootless pieces of the Docker the system already has, at exactly its
# version: apt can neither update nor replace what the other services run on.
sv_docker_extras() {
  local version
  sv_pkg_installed docker-ce || return 0
  sv_pkg_installed docker-ce-rootless-extras && return 0
  version=$(dpkg-query -W -f='${Version}' docker-ce 2>/dev/null)
  [ -n "$version" ] || return 0
  say "Installing docker-ce-rootless-extras $version (the system's Docker stays as it is)"
  DEBIAN_FRONTEND=noninteractive apt-get install -y "docker-ce-rootless-extras=$version" \
    || warn "docker-ce-rootless-extras=$version did not install: Docker's rootless installer is used instead"
}

sv_user_create() {
  local file start flag
  if id "$SV_USER" >/dev/null 2>&1; then
    say "The user $SV_USER exists"
  else
    ask "Create the user $SV_USER (no password, no sudo, not in the docker group)?" y || sv_die "No dedicated user: nothing to do"
    adduser --disabled-password --gecos "" "$SV_USER" || sv_die "adduser $SV_USER failed"
  fi
  case " $(id -nG "$SV_USER") " in
    *" sudo "*|*" docker "*|*" root "*|*" wheel "*|*" admin "*)
      sv_die "$SV_USER is in a group that gives it the machine (sudo, docker, root…): gpasswd -d $SV_USER <group>, then run this again" ;;
  esac
  for file in subuid subgid; do
    grep -q "^$SV_USER:" "$(sv_path "/etc/$file")" 2>/dev/null && continue
    start=$(awk -F: 'BEGIN { top = 100000 } { end = $2 + $3; if (end > top) top = end } END { print top }' "$(sv_path "/etc/$file")" 2>/dev/null || true)
    [ -n "$start" ] || start=100000
    case "$file" in subuid) flag=--add-subuids ;; *) flag=--add-subgids ;; esac
    usermod "$flag" "$start-$((start + 65535))" "$SV_USER" || warn "no $file range for $SV_USER: rootless Docker will not start"
  done
}

# The terminfo of the admin's terminal ($TERM), for everyone, when the system
# lacks it (Ghostty, kitty…): tmux and the editors refuse a terminal they do not know.
sv_terminfo() {
  local term="${TERM:-}" definition
  case "$term" in ''|dumb|unknown) return 0 ;; esac
  env -u TERMINFO -u TERMINFO_DIRS HOME=/nonexistent infocmp -x "$term" >/dev/null 2>&1 && return 0
  if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
    definition=$(runuser -u "$SUDO_USER" -- infocmp -x "$term" 2>/dev/null) || definition=""
  else
    definition=$(infocmp -x "$term" 2>/dev/null) || definition=""
  fi
  if [ -n "$definition" ] && printf '%s\n' "$definition" | tic -x -o "$(sv_path /usr/share/terminfo)" - 2>/dev/null; then
    say "Terminfo of $term installed for everyone"
  else
    warn "The terminfo of $term is nowhere on this machine: from your computer, infocmp -x $term | ssh <this machine> 'sudo tic -x -o /usr/share/terminfo -'"
  fi
}

sv_session() {
  local uid tries=20
  uid=$(sv_uid)
  if [ "$(loginctl show-user "$SV_USER" -p Linger --value 2>/dev/null)" != yes ]; then
    loginctl enable-linger "$SV_USER" || sv_die "loginctl enable-linger $SV_USER failed"
    say "Linger is on for $SV_USER: its services outlive any session"
  fi
  systemctl start "user@$uid.service" || warn "user@$uid.service did not start"
  while [ ! -e "$(sv_path "/run/user/$uid/bus")" ] && [ "$tries" -gt 0 ]; do tries=$((tries - 1)); sleep 0.5; done
  [ -e "$(sv_path "/run/user/$uid/bus")" ] || sv_die "no systemd session for $SV_USER (/run/user/$uid/bus): is dbus-user-session installed?"
}

# Memory: what is free (MemAvailable) minus a margin of a tenth of the machine,
# 1 GiB at least; CPU: half the cores. What is already set stays, unless an
# option says otherwise: a second run does not shrink the ceiling by what OMAC
# itself uses.
sv_limits() {
  local uid slice meminfo total avail margin current_memory current_cpu memory_mb="" high_mb cpu_percent="" properties="" memory_text cpu_text
  uid=$(sv_uid); slice="user-$uid.slice"
  meminfo="${OMAC_MEMINFO:-/proc/meminfo}"
  current_memory=$(systemctl show "$slice" -p MemoryMax --value 2>/dev/null || true)
  current_cpu=$(systemctl show "$slice" -p CPUQuotaPerSecUSec --value 2>/dev/null || true)
  if [ -n "$SV_MEMORY" ]; then
    memory_mb=$(sv_to_mb "$SV_MEMORY")
  else
    case "$current_memory" in
      ''|infinity)
        total=$(awk '/^MemTotal:/ { print int($2 / 1024) }' "$meminfo")
        avail=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' "$meminfo")
        [ -n "$total" ] && [ -n "$avail" ] || sv_die "cannot read $meminfo: --memory 8G"
        margin=$((total / 10)); [ "$margin" -ge 1024 ] || margin=1024
        memory_mb=$(( (avail - margin) / 1024 * 1024 ))
        [ "$memory_mb" -gt 0 ] || sv_die "no memory left for $SV_USER (${avail} MB free, margin ${margin} MB): --memory 2G to force it" ;;
    esac
  fi
  if [ -n "$SV_CPUS" ]; then
    cpu_percent=$(awk -v cpus="$SV_CPUS" 'BEGIN { printf "%d", cpus * 100 }')
  else
    case "$current_cpu" in
      ''|infinity)
        cpu_percent=$(( $(nproc) / 2 * 100 )); [ "$cpu_percent" -ge 100 ] || cpu_percent=100 ;;
    esac
  fi
  if [ -z "$memory_mb$cpu_percent" ]; then
    say "The ceilings of $slice stay: MemoryMax=$current_memory (--memory and --cpus change them)"
    return 0
  fi
  memory_text="kept"; cpu_text="kept"
  if [ -n "$memory_mb" ]; then
    [ "$memory_mb" -ge 2048 ] || warn "$(sv_fmt_mb "$memory_mb") of memory is little: omac doctor warns under 2 GB"
    high_mb=$((memory_mb * 9 / 10))
    memory_text="MemoryMax=$(sv_fmt_mb "$memory_mb") MemoryHigh=$(sv_fmt_mb "$high_mb")"
    properties="MemoryHigh=$(sv_fmt_mb "$high_mb") MemoryMax=$(sv_fmt_mb "$memory_mb")"
  fi
  if [ -n "$cpu_percent" ]; then
    cpu_text="CPUQuota=${cpu_percent}%"
    properties="$properties CPUQuota=${cpu_percent}%"
  fi
  say "Ceilings for everything $SV_USER runs ($slice): $memory_text, $cpu_text"
  if ask "Apply them (--memory and --cpus change them)?" y; then
    # shellcheck disable=SC2086
    systemctl set-property "$slice" $properties || warn "systemctl set-property $slice $properties failed"
  else
    warn "No ceiling on $slice: omac doctor says so"
  fi
}

# Docker's containers only have their mem_limit when cgroup v2 hands memory and
# cpu to the user's own systemd.
sv_delegation() {
  local uid controllers dropin_dir
  uid=$(sv_uid)
  controllers=$(sv_path "/sys/fs/cgroup/user.slice/user-$uid.slice/user@$uid.service/cgroup.controllers")
  [ -r "$controllers" ] || { warn "cgroup v2 is not readable here: omac doctor checks the delegation of memory and cpu"; return 0; }
  grep -qw memory "$controllers" && grep -qw cpu "$controllers" && return 0
  dropin_dir=$(sv_path /etc/systemd/system/user@.service.d)
  say "Delegating memory, cpu and pids to the users' systemd"
  mkdir -p "$dropin_dir"
  printf '# omac install.sh --shared-vps\n[Service]\nDelegate=cpu memory pids\n' > "$dropin_dir/delegate.conf"
  systemctl daemon-reload
  systemctl restart "user@$uid.service" || warn "systemctl restart user@$uid.service failed"
}

# Rootless Docker for the user. The system's own daemon and socket are not
# touched: setuptool refuses (and never gets --force) if the user could reach it.
sv_rootless() {
  if sv_as_user 'systemctl --user is-active --quiet docker'; then
    say "Rootless Docker already runs for $SV_USER"
  else
    say "Rootless Docker for $SV_USER"
    sv_as_user 'command -v dockerd-rootless-setuptool.sh >/dev/null 2>&1 || curl -fsSL https://get.docker.com/rootless | sh
systemctl --user cat docker.service >/dev/null 2>&1 || dockerd-rootless-setuptool.sh install
systemctl --user enable --now docker' || warn "Rootless Docker did not start: as $SV_USER, dockerd-rootless-setuptool.sh install says why"
  fi
  sv_as_user 'grep -qs "# omac: DOCKER_HOST" ~/.bashrc || printf "\n# omac: DOCKER_HOST\nexport DOCKER_HOST=unix://\$XDG_RUNTIME_DIR/docker.sock\n" >> ~/.bashrc'
}

sv_browser() {
  local browser deb work arch
  # A browser that does not start (a system library missing) is as good as none.
  for browser in chromium chromium-browser google-chrome-stable google-chrome brave-browser microsoft-edge; do
    command -v "$browser" >/dev/null 2>&1 && "$browser" --version >/dev/null 2>&1 && return 0
  done
  ask "Install a Chrome for the QA browser?" y || { warn "No Chrome: the QA browser does not run (omac doctor)"; return 0; }
  arch=$(dpkg --print-architecture 2>/dev/null)
  case "$arch" in
    amd64)
      work=$(mktemp -d); deb="$work/google-chrome-stable_current_amd64.deb"
      if curl -fsSL -o "$deb" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
         && DEBIAN_FRONTEND=noninteractive apt-get install -y "$deb"; then say "Google Chrome installed"; else warn "Google Chrome did not install: https://www.google.com/chrome/"; fi
      rm -rf "$work" ;;
    *)
      if grep -qs '^ID=ubuntu' /etc/os-release; then
        warn "Ubuntu's chromium is a snap, which agents cannot drive: install a Chrome-family browser by hand"
      else
        DEBIAN_FRONTEND=noninteractive apt-get install -y chromium || warn "chromium did not install"
      fi ;;
  esac
}

# Tailscale when the machine has none, never with --operator (the agents would
# drive Tailscale for the whole VPS) nor --ssh, and without its DNS.
sv_tailscale() {
  command -v tailscale >/dev/null 2>&1 && return 0
  ask "Install Tailscale (the phone reaches the cockpit through it; --accept-dns=false)?" y || { warn "No Tailscale: the cockpit listens on 127.0.0.1 only"; return 0; }
  say "Installing Tailscale"
  curl -fsSL https://tailscale.com/install.sh | sh || { warn "Tailscale did not install: https://tailscale.com/download/linux"; return 0; }
  if command -v timeout >/dev/null 2>&1; then timeout 180 tailscale up --accept-dns=false || warn "Open the login address above, or run: tailscale up --accept-dns=false"
  else tailscale up --accept-dns=false || warn "tailscale up --accept-dns=false failed"; fi
}

SV_SERVE_HELPER=/usr/local/sbin/omac-tailscale-serve
SV_SERVE_SUDOERS=/etc/sudoers.d/omac-tailscale-serve

# The admin's helper: written from this script, never copied from the clone the
# agents can edit. It only creates or cuts a relay to localhost, HTTP or HTTPS
# (Tailscale's certificate for the machine's name, so that a cockpit in https
# may frame the front), on a tailnet port from 10000 up; the cockpit's own serve
# (#912) stays out of reach.
sv_serve_helper_text() {
  cat <<'HELPER'
#!/bin/bash
# omac install.sh --shared-vps: omac-tailscale-serve on|on-https TAILNET_PORT LOCAL_PORT | off|off-https TAILNET_PORT
set -eu
PATH=/usr/local/bin:/usr/bin:/bin
number() { [[ "$1" =~ ^[0-9]{1,5}$ ]] && [ "$((10#$1))" -ge "$2" ] && [ "$((10#$1))" -le 65535 ]; }
ts=$(command -v tailscale) || { echo "omac-tailscale-serve: tailscale not found" >&2; exit 1; }
case "${1:-}:$#" in
  on:3|on-https:3)
    number "$2" 10000 && number "$3" 1024 && [ "$((10#$2))" -ne "$((10#$3))" ] || { echo "omac-tailscale-serve: ports refused" >&2; exit 2; }
    scheme=http; [ "$1" = on ] || scheme=https
    exec "$ts" serve --bg --yes --"$scheme"="$((10#$2))" "http://localhost:$((10#$3))" ;;
  off:2|off-https:2)
    number "$2" 10000 || { echo "omac-tailscale-serve: port refused" >&2; exit 2; }
    scheme=http; [ "$1" = off ] || scheme=https
    exec "$ts" serve --"$scheme"="$((10#$2))" off ;;
  *) echo "usage: omac-tailscale-serve on|on-https TAILNET_PORT LOCAL_PORT | off|off-https TAILNET_PORT" >&2; exit 2 ;;
esac
HELPER
}

sv_serve_sudoers_text() {
  printf '# omac install.sh --shared-vps: %s may only create or cut a tailscale serve relay to localhost\n%s ALL=(root) NOPASSWD: %s\n' "$SV_USER" "$SV_USER" "$SV_SERVE_HELPER"
}

sv_install_if_changed() {
  local mode="$1" target="$2" tmp
  tmp=$(mktemp)
  cat > "$tmp"
  if [ -f "$target" ] && cmp -s "$tmp" "$target"; then rm -f "$tmp"; return 1; fi
  mkdir -p "$(dirname "$target")"
  install -m "$mode" -o root -g root "$tmp" "$target"
  rm -f "$tmp"
}

sv_tailscale_serve() {
  local rule check
  command -v tailscale >/dev/null 2>&1 || return 0
  command -v visudo >/dev/null 2>&1 || { warn "No visudo: the fronts stay on localhost (docs/ARCHITECTURE.md « VPS partagé »)"; return 0; }
  rule=$(mktemp); sv_serve_sudoers_text > "$rule"
  check=$(visudo -cf "$rule" 2>&1) || { rm -f "$rule"; warn "visudo refuses the sudoers rule, none installed: $check"; return 0; }
  sv_serve_helper_text | sv_install_if_changed 0755 "$(sv_path "$SV_SERVE_HELPER")" && say "Installed $SV_SERVE_HELPER"
  sv_install_if_changed 0440 "$(sv_path "$SV_SERVE_SUDOERS")" < "$rule" && say "Installed $SV_SERVE_SUDOERS ($SV_USER may only run $SV_SERVE_HELPER)"
  rm -f "$rule"
  return 0
}

# The command an admin runs to install the helper for USER ($1), from the installer on GitHub, never from the clone
# (the public one: OMAC_REPO may be a private repository, which curl cannot read).
front_helper_command() {
  printf 'curl -fsSL https://raw.githubusercontent.com/%s/main/install.sh | sudo bash -s -- --front-helper --user %s' "$OMAC_PUBLIC_REPO" "$1"
}

# Docker for a worker's projects (their stacks, docs/WORKERS.md H15), run by its user ($SV_USER) through the docker group.
worker_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    ask "Install Docker (the projects' stacks: WordPress, databases)?" y || { warn "No Docker: the projects' stacks do not start (omac doctor)"; return 0; }
    curl -fsSL https://get.docker.com | sh || { warn "Docker did not install: https://docs.docker.com/engine/install/"; return 0; }
  fi
  id -nG "$SV_USER" | tr ' ' '\n' | grep -qx docker && return 0
  if usermod -aG docker "$SV_USER"; then say "$SV_USER is in the docker group: omac worker install, as $SV_USER, restarts its service with it"
  else warn "Could not add $SV_USER to the docker group: usermod -aG docker $SV_USER"; fi
}

sv_front_host() {
  command -v tailscale >/dev/null 2>&1 || return 0
  [ -x "$(sv_path "$SV_SERVE_HELPER")" ] || return 0
  sv_as_user 'omac config set OMAC_FRONT_HOST tailscale >/dev/null' || warn "OMAC_FRONT_HOST=tailscale not set: omac config set OMAC_FRONT_HOST tailscale, as $SV_USER"
}

sv_install_omac() {
  local dir="${OMAC_DIR:-$(sv_home)/.local/share/omac}" source_dir=""
  if [ -f "${BASH_SOURCE[0]:-}" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/bin/omac" ]; then
    source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  fi
  if ! sv_as_user 'dir=$1
if [ -d "$dir/.git" ]; then GIT_TERMINAL_PROMPT=0 git -C "$dir" pull --ff-only -q
else mkdir -p "$(dirname "$dir")" && GIT_TERMINAL_PROMPT=0 git clone -q -b "$OMAC_BRANCH" "$OMAC_GIT_URL" "$dir"; fi' "$dir"; then
    [ -n "$source_dir" ] || sv_die "Could not clone $OMAC_REPO as $SV_USER (private repository?): clone it, then sudo ./install.sh --shared-vps from the clone"
    warn "Could not clone $OMAC_REPO as $SV_USER: the copy this script runs from is used"
    sv_as_user 'mkdir -p "$1"' "$dir"
    tar -C "$source_dir" -cf - . | runuser -u "$SV_USER" -- tar -xf - -C "$dir" || sv_die "Could not copy $source_dir to $dir"
  fi
  sv_as_user 'mkdir -p ~/Dev'
  sv_as_user 'set -o pipefail; bash "$1/install.sh" --yes --no-browser | cat' "$dir" || warn "OMAC's installer as $SV_USER did not finish: as $SV_USER, bash $dir/install.sh"
}

# HTTPS for the cockpit without --operator: an admin (you, now) has tailscale
# serve hand it to omac serve; 8443 when a reverse proxy holds 443. omac then
# announces the relay's address (omac serve --url, notifications).
sv_relay_advice() {
  local hostport="${1#http://}" https=443
  case "$1" in http://*) ;; *) return 0 ;; esac
  hostport="${hostport%%/*}"
  command -v ss >/dev/null 2>&1 && ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq '[:.]443$' && https=8443
  printf '\n  HTTPS (the phone installs the cockpit from it), run as an admin, not as %s:\n\n    tailscale serve --bg --https=%s http://%s\n\n  (never tailscale set --operator: %s would own this machine'"'"'s Tailscale.)\n' \
    "$SV_USER" "$https" "$hostport" "$SV_USER"
}

sv_final() {
  local address doctor
  address=$(sv_as_user 'omac serve --url 2>/dev/null | head -n 1' || true)
  doctor=$(sv_as_user 'omac doctor 2>&1 | grep -A1 "✗"' || true)
  printf '\n'
  say "OMAC is installed for $SV_USER on this shared VPS"
  [ -z "$address" ] || printf '  Cockpit: %s\n' "$address"
  sv_relay_advice "$address"
  cat <<DONE

  What only a person can do, as $SV_USER (ssh $SV_USER@… with Tailscale SSH, or
  sudo machinectl shell $SV_USER@):

    gh auth login
    claude          then /login

  Then omac doctor must show no ✗.
DONE
  [ -z "$doctor" ] || printf '\n  omac doctor, for now:\n%s\n' "$doctor"
  printf '\n  Uninstall: install.sh --shared-vps --uninstall%s\n\n' "$([ "$SV_USER" = omac ] || printf ' --user %s' "$SV_USER")"
}

sv_uninstall() {
  local uid dropin
  id "$SV_USER" >/dev/null 2>&1 || sv_die "No user $SV_USER: nothing to uninstall"
  uid=$(sv_uid)
  ask "Uninstall OMAC's services, rootless Docker, linger and the ceilings of $SV_USER?" y || exit 0
  systemctl start "user@$uid.service" || true
  sv_as_user 'omac login off >/dev/null 2>&1 || true
systemctl --user disable --now docker || true
dockerd-rootless-setuptool.sh uninstall || true
rootlesskit rm -rf ~/.local/share/docker 2>/dev/null || true' || warn "Part of the user's side did not uninstall"
  loginctl disable-linger "$SV_USER" || true
  systemctl revert "user-$uid.slice" || true
  dropin=$(sv_path /etc/systemd/system/user@.service.d/delegate.conf)
  if grep -qs 'omac install.sh --shared-vps' "$dropin"; then rm -f "$dropin"; systemctl daemon-reload; fi
  if grep -qs 'omac install.sh --shared-vps' "$(sv_path "$SV_SERVE_SUDOERS")"; then rm -f "$(sv_path "$SV_SERVE_SUDOERS")" "$(sv_path "$SV_SERVE_HELPER")"; fi
  loginctl terminate-user "$SV_USER" || true
  if ask "Delete the user $SV_USER and its home (projects, worktrees, logins)?" n; then
    deluser --remove-home "$SV_USER"
  else
    say "The user $SV_USER and its home stay: deluser --remove-home $SV_USER removes them"
  fi
}

if [ -n "$SHARED_VPS" ]; then
  sv_checks
  if [ -n "$UNINSTALL" ]; then sv_uninstall; exit 0; fi
  sv_packages
  sv_user_create
  sv_terminfo
  sv_session
  sv_limits
  sv_delegation
  sv_rootless
  sv_browser
  sv_tailscale
  sv_tailscale_serve
  sv_install_omac
  sv_front_host
  sv_final
  exit 0
fi

# --front-helper: the helper and its sudoers rule alone, for a worker's user (#1290), the one of sudo by default.
if [ -n "$FRONT_HELPER" ]; then
  [ "$(id -u)" = 0 ] || sv_die "run it as root: $(front_helper_command "${USER:-omac}")"
  [ "$(uname -s)" = Linux ] || sv_die "--front-helper is for Linux: on a Mac, the user is Tailscale's operator"
  [ -n "$USER_GIVEN" ] || SV_USER="${SUDO_USER:-}"
  [ -n "$SV_USER" ] && [ "$SV_USER" != root ] || sv_die "--front-helper needs --user NAME, the user omac runs as"
  id -u "$SV_USER" >/dev/null 2>&1 || sv_die "no user $SV_USER"
  command -v apt-get >/dev/null 2>&1 || sv_die "--front-helper takes apt (Debian, Ubuntu)"
  sv_browser
  worker_docker
  command -v tailscale >/dev/null 2>&1 || sv_die "Tailscale is not installed: https://tailscale.com/download/linux, then this again"
  sv_tailscale_serve
  exit 0
fi
libatomic_present() {
  local lib
  { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libatomic\.so\.1' && return 0
  for lib in /lib/*/libatomic.so.1 /usr/lib/*/libatomic.so.1 /lib64/libatomic.so.1 /usr/lib64/libatomic.so.1; do
    [ -e "$lib" ] && return 0
  done
  return 1
}

# linux_package MANAGER TOOL: the package that brings TOOL.
linux_package() {
  case "$1:$2" in
    dnf:sqlite3|pacman:sqlite3) echo sqlite ;;
    pacman:gh) echo github-cli ;;
    dnf:ps|pacman:ps) echo procps-ng ;;
    *:ps) echo procps ;;
    pacman:libatomic) echo gcc-libs ;;
    dnf:libatomic) echo libatomic ;;
    *:libatomic) echo libatomic1 ;;
    *) echo "$2" ;;
  esac
}

# linux_missing: what OMAC runs on and is not here, NEEDED, and what it does without, EXTRA, as this system's packages;
# INSTALL, the command that brings them (sudo when not root).
linux_missing() {
  local tool
  MANAGER="" SUDO="" NEEDED="" EXTRA="" INSTALL=""
  for tool in apt-get dnf pacman zypper; do command -v "$tool" >/dev/null 2>&1 && { MANAGER="$tool"; break; }; done
  for tool in git curl tmux jq perl lsof sqlite3 ps; do command -v "$tool" >/dev/null 2>&1 || NEEDED="$NEEDED $(linux_package "$MANAGER" "$tool")"; done
  libatomic_present || NEEDED="$NEEDED $(linux_package "$MANAGER" libatomic)"
  for tool in gh qrencode; do command -v "$tool" >/dev/null 2>&1 || EXTRA="$EXTRA $(linux_package "$MANAGER" "$tool")"; done
  [ "$(id -u)" = 0 ] || SUDO="sudo "
  case "$MANAGER" in
    apt-get) INSTALL="${SUDO}env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq" ;;
    dnf) INSTALL="${SUDO}dnf install -y" ;;
    pacman) INSTALL="${SUDO}pacman -S --needed --noconfirm" ;;
    zypper) INSTALL="${SUDO}zypper --non-interactive install" ;;
  esac
}

# linux_packages: they are installed, before the clone that needs git. What OMAC cannot do without stops the installer on
# the command to run; gh and qrencode only warn.
linux_packages() {
  local tool
  [ -n "$NEEDED$EXTRA" ] || return 0
  if [ -z "$MANAGER" ]; then [ -z "$NEEDED" ] || stop "OMAC needs$NEEDED: install them, then run this again."; return 0; fi
  if [ -n "$SUDO" ] && ! command -v sudo >/dev/null 2>&1; then
    [ -z "$NEEDED" ] || stop "OMAC needs$NEEDED, and there is no sudo here: as root, ${INSTALL#sudo }$NEEDED, then run this again."
    return 0
  fi
  say "Installing$NEEDED$EXTRA"
  # shellcheck disable=SC2086
  [ "$MANAGER" != apt-get ] || run ${SUDO}apt-get update -qq || warn "apt-get update failed"
  # shellcheck disable=SC2086
  [ -z "$NEEDED" ] || run $INSTALL $NEEDED || stop "OMAC needs$NEEDED, which did not install: $INSTALL$NEEDED, then run this again."
  for tool in $EXTRA; do
    # shellcheck disable=SC2086
    $INSTALL "$tool" >> "$LOG" 2>&1 </dev/null || warn "$tool did not install ($INSTALL $tool): $([ "$tool" = qrencode ] && echo "no QR code in the terminal" || echo "https://github.com/cli/cli/blob/trunk/docs/install_linux.md")"
  done
}

claude_wanted() { [ -z "${OMAC_CONTAINER:-}" ] && ! command -v claude >/dev/null 2>&1; }

# What brew brings on a Mac: COMMAND<TAB>what for.
brew_tools() {
  printf "git\tthe projects' clones, a worktree per task\n"
  printf "jq\treads GitHub's and the agents' answers\n"
  printf 'tmux\tagents run in it, in the background\n'
  printf 'curl\tupdates, notifications on the phone\n'
  printf 'gh\tissues, PRs, reviews: OMAC works through it\n'
  [ -n "$WORKER_URL" ] || printf "terminal-notifier\tOMAC's notifications in macOS\n"
}
brew_missing() { local tool; while IFS=$'\t' read -r tool _; do command -v "$tool" >/dev/null 2>&1 || printf ' %s' "$tool"; done < <(brew_tools); }

# Homebrew, on a Mac without it (#2132): one more line of the question, then its own installer, never without a terminal
# to ask the Mac's password on. BREW_WANTED: it is to install. OMAC_BREW_INSTALL_URL: the tests' own installer.
BREW_INSTALLER="${OMAC_BREW_INSTALL_URL:-https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh}"
BREW_WANTED=""; SUDO_KEEPER=""

# brew where it installs itself, Apple Silicon then Intel, when this terminal's PATH does not have it.
brew_find() {
  local prefix
  command -v brew >/dev/null 2>&1 && return 0
  for prefix in "$SV_SYSROOT/opt/homebrew" "$SV_SYSROOT/usr/local"; do
    [ -x "$prefix/bin/brew" ] || continue
    export PATH="$prefix/bin:$prefix/sbin:$PATH"
    return 0
  done
  return 1
}

brew_there() {
  [ "$(uname -s)" = Darwin ] || return 0
  brew_find && return 0
  { : </dev/tty; } 2>/dev/null || stop "Homebrew not found — install it from https://brew.sh, then re-run."
  dseditgroup -o checkmember -m "$(id -un)" admin >/dev/null 2>&1 || stop "$(words brew_admin "$(id -un)")"
  BREW_WANTED=yes
}

# The password given holds five minutes, Apple's tools take longer: kept while Homebrew installs, then given up.
sudo_keep() { ( trap - EXIT INT TERM; while sleep 50; do sudo -n -v || exit 0; done ) >/dev/null 2>&1 & SUDO_KEEPER=$!; }
sudo_release() {
  [ -n "$SUDO_KEEPER" ] || return 0
  kill "$SUDO_KEEPER" 2>/dev/null || true
  wait "$SUDO_KEEPER" 2>/dev/null || true
  SUDO_KEEPER=""
  sudo -k 2>/dev/null || true
}

brew_install() {
  local installer failed=""
  [ -n "$BREW_WANTED" ] || return 0
  step tools brew
  say "Installing Homebrew, with Apple's command line tools: several minutes"
  installer=$(curl -fsSL "$BREW_INSTALLER" 2>> "$LOG") && [ -n "$installer" ] || stop "$(words brew_offline)"
  sudo_keep
  run env -u INTERACTIVE NONINTERACTIVE=1 /bin/bash -c "$installer" || failed=yes
  sudo_release
  [ -z "$failed" ] && brew_find || stop "$(words brew_failed)"
  BREW_WANTED=""
  step tools
}

# brew in the user's next terminals too, as Homebrew says to do at the end of its install.
brew_on_path() {
  local brew line shell_rc
  brew=$(command -v brew) || return 0
  case ":$SHELL_PATH:" in *":${brew%/brew}:"*) return 0 ;; esac
  case "$(basename "${SHELL:-}")" in zsh) shell_rc="$HOME/.zprofile" ;; bash) shell_rc="$HOME/.bash_profile" ;; *) return 0 ;; esac
  line="eval \"\$($brew shellenv)\""
  grep -qsF "$line" "$shell_rc" || printf '\n# Homebrew (omac)\n%s\n' "$line" >> "$shell_rc"
  NEW_TERMINAL=yes
}

# The one question, before anything: what will be installed, where sudo serves, and that omac starts with the session.
# Nothing to install over an omac already there: not asked. Refused: the commands, and nothing else. The answer is yes
# with --yes, and without a terminal to ask. Read from the terminal, since the script itself may be coming down stdin.
agree() {
  local by="" system="" home="" brew="" answer="" session=yes listed
  if [ "$(uname -s)" = Linux ]; then
    linux_missing; system="$NEEDED$EXTRA"; by="$MANAGER${SUDO:+, $(words with_sudo)}"
    node_ready || home="Node 24"
    if claude_wanted; then home="$home${home:+, }Claude Code"; fi
  else
    system=$(brew_missing); by=Homebrew
    [ -z "$BREW_WANTED" ] || brew=$(words brew_with)
    node_ready || system="$system node"
    if claude_wanted; then home="Claude Code"; fi
  fi
  [ ! -e "$HOME/.config/omac" ] || session=""
  # shellcheck disable=SC2015
  [ "$(uname -s)" = Darwin ] || { command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; } || session=""
  [ -n "$brew$system$home$session" ] || return 0
  listed=$(printf '%s' "${system# }" | sed 's/ /, /g')
  if [ -z "$YES" ] && { : </dev/tty; } 2>/dev/null; then
    {
      if [ -n "$brew$system$home" ]; then
        printf '  %s\n' "$(words needs)"
        [ -z "$brew" ] || printf '    - %s\n' "$brew"
        [ -z "$system" ] || printf '    - %s (%s)\n' "$listed" "$by"
        [ -z "$home" ] || printf '    - %s (%s)\n' "$home" "$(words at_home)"
      fi
      [ -z "$session" ] || [ -n "${OMAC_CONTAINER:-}" ] || printf '  %s\n' "$(words session)"
      printf '\n  %s ' "$(words go)"
    } > /dev/tty
    read -r answer < /dev/tty || answer=n
    case "$answer" in
      ''|[YyOo]*) printf '\n' > /dev/tty ;;
      *)
        printf '\n  %s\n' "$(words refused)"
        if [ "$(uname -s)" = Linux ]; then
          [ -z "$NEEDED$EXTRA" ] || printf '    %s\n' "${INSTALL:-install}$NEEDED$EXTRA"
          node_ready || printf '    Node 24: https://nodejs.org/en/download\n'
        else
          [ -z "$brew" ] || printf '    /bin/bash -c "$(curl -fsSL %s)"\n    eval "$(%s/bin/brew shellenv)"\n' "$BREW_INSTALLER" "$([ "$(uname -m)" = arm64 ] && echo /opt/homebrew || echo /usr/local)"
          [ -z "$system" ] || printf '    brew install%s\n' "$system"
        fi
        ! claude_wanted || printf '    curl -fsSL https://claude.ai/install.sh | bash\n'
        printf '\n'
        FAILED=yes; exit 1 ;;
    esac
  fi
  # The password now, on a line of its own: the bar would erase its prompt.
  if [ -n "$SCREEN" ] && [ -n "${SUDO:-}" ] && [ -n "$system" ] && command -v sudo >/dev/null 2>&1 && ! sudo -n true 2>/dev/null; then
    sudo -v </dev/tty || { FAILED=yes; exit 1; }
    printf '\n'
  fi
  [ -z "$brew" ] || sudo -n true 2>/dev/null || {
    printf '  %s\n' "$(words brew_password)" > /dev/tty
    sudo -v </dev/tty || stop "$(words brew_refused)"
    printf '\n' > /dev/tty
  }
}

# ── The clone ────────────────────────────────────────────────────────────────
# Piped in: clone (or update) the repository, then run its own installer.
SRC="${BASH_SOURCE[0]:-}"
if [ -z "$SRC" ] || [ ! -f "$(dirname "$SRC")/bin/omac" ]; then
  DIR="${OMAC_DIR:-$HOME/.local/share/omac}"
  screen_open
  brew_there
  agree
  screen_title "$(words installing)"
  step tools
  brew_install
  [ "$(uname -s)" != Linux ] || linux_packages
  step tools clone
  if [ -d "$DIR/.git" ]; then
    current=$(git -C "$DIR" rev-parse --abbrev-ref HEAD)
    if { [ -n "$WORKER_URL" ] && [ "$current" != "$OMAC_BRANCH" ]; } || ! git -C "$DIR" ls-remote -q --exit-code --heads origin "$current" >/dev/null 2>&1; then
      say "Switching $DIR to $OMAC_BRANCH"
      run git -C "$DIR" fetch -q origin "$OMAC_BRANCH" && run git -C "$DIR" checkout -q "$OMAC_BRANCH" \
        || stop "Could not switch $DIR to $OMAC_BRANCH: run git -C $DIR checkout $OMAC_BRANCH, then this again."
    fi
    say "Updating $DIR"
    run git -C "$DIR" pull --ff-only -q || stop "Could not update $DIR: git -C $DIR pull --ff-only says why."
  else
    say "Cloning $OMAC_GIT_URL into $DIR"
    export GIT_TERMINAL_PROMPT=0
    run git clone -q -b "$OMAC_BRANCH" "$OMAC_GIT_URL" "$DIR" \
      || stop "Could not clone $OMAC_GIT_URL (a private repository takes gh auth login, then gh auth setup-git): then run this again."
  fi
  ticker_stop
  export OMAC_INSTALL_HANDED=clone OMAC_INSTALL_NOTES="$NOTES"
  exec env PATH="$SHELL_PATH" bash "$DIR/install.sh" "$@"
fi
REPO="$(cd "$(dirname "$SRC")" && pwd)"
OMAC_HOME="$HOME/.config/omac"

if command -v git >/dev/null 2>&1 && [ -d "$REPO/.githooks" ] && git -C "$REPO" rev-parse --git-dir >/dev/null 2>&1; then
  git -C "$REPO" config core.hooksPath .githooks
fi

[ "$(uname -s)" = Darwin ] || [ "$(uname -s)" = Linux ] || { echo "OMAC runs on macOS and Linux."; exit 1; }
FRESH=""; [ -e "$OMAC_HOME" ] || FRESH=yes
screen_open
brew_there
[ -n "$HANDED" ] || agree
# The published version; between two, in the private repository, the day of its last commit.
OMAC_VERSION=$(git -C "$REPO" describe --tags --exact-match --match 'v*' 2>/dev/null || git -C "$REPO" log -1 --format=%cd --date=format:%Y.%m.%d 2>/dev/null) || OMAC_VERSION=""
OMAC_VERSION="${OMAC_VERSION#v}"
screen_title "$(words installing)${OMAC_VERSION:+ $OMAC_VERSION}"

# ── Links (both systems) ─────────────────────────────────────────────────────
link() { # link <source> <target>
  local src="$1" dst="$2"
  mkdir -p "$(dirname "$dst")"
  [ -e "$dst" ] && [ ! -L "$dst" ] && mv "$dst" "$dst.bak.$(date +%s)" && warn "backed up $dst"
  ln -sfn "$src" "$dst"
}

# An omac of this version first moves OMAC's folders from their old names
# (packages/code/lib/folders.sh); a clone that is OMAC_HOME itself stays where it is.
link_omac() {
  OMAC_HOME="$REPO" "$REPO/bin/omac" state --dir >/dev/null
  say "Linking $REPO → $OMAC_HOME"
  mkdir -p "$(dirname "$OMAC_HOME")"
  if [ ! "$REPO" -ef "$OMAC_HOME" ]; then
    if [ -L "$OMAC_HOME" ]; then rm "$OMAC_HOME"; elif [ -e "$OMAC_HOME" ]; then
      mv "$OMAC_HOME" "$OMAC_HOME.bak.$(date +%s)"
    fi
    ln -s "$REPO" "$OMAC_HOME"
  fi
  link "$REPO/bin/omac" "$HOME/.local/bin/omac"
  [ -f "$REPO/config.sh" ] || cp "$REPO/config.sh.example" "$REPO/config.sh"
  case ":$SHELL_PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *)
      case "$(basename "${SHELL:-}")" in
        zsh) shell_rc="$HOME/.zshrc" ;;
        bash) if [ "$(uname -s)" = Darwin ]; then shell_rc="$HOME/.bash_profile"; else shell_rc="$HOME/.bashrc"; fi ;;
        *) shell_rc="" ;;
      esac
      if [ -z "$shell_rc" ]; then
        warn "Add \$HOME/.local/bin to your PATH to run \`omac\` from a shell."
      else
        grep -qs '\.local/bin' "$shell_rc" || printf '\n# OMAC\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$shell_rc"
        say "~/.local/bin is on your PATH in $shell_rc: open a new terminal to run omac"
        NEW_TERMINAL=yes
      fi ;;
  esac
  [ "$(uname -s)" != Darwin ] || brew_on_path
}

sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# Node's official Linux binary, checked against nodejs.org's SHASUMS256.txt,
# in ~/.local/share/omac-node and linked in ~/.local/bin: no sudo, no package
# of the distribution (they are rarely 24 yet).
download_node_linux() {
  local dist="${OMAC_NODE_DIST:-https://nodejs.org/dist/latest-v24.x}" arch sums file expected work
  local target="$HOME/.local/share/omac-node" tool
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) return 1 ;;
  esac
  command -v curl >/dev/null 2>&1 && command -v tar >/dev/null 2>&1 || return 1
  sums=$(curl -fsSL "$dist/SHASUMS256.txt" 2>> "$LOG") || return 1
  file=$(printf '%s\n' "$sums" | awk -v suffix="-linux-$arch.tar.gz" 'index($2, "node-v") == 1 && substr($2, length($2) - length(suffix) + 1) == suffix { print $2; exit }')
  expected=$(printf '%s\n' "$sums" | awk -v file="$file" '$2 == file { print $1; exit }')
  [ -n "$file" ] && [ -n "$expected" ] || return 1
  work=$(mktemp -d) || return 1
  if curl -fsSL -o "$work/$file" "$dist/$file" 2>> "$LOG" && [ "$(sha256_of "$work/$file")" = "$expected" ] \
     && tar -xzf "$work/$file" -C "$work" && [ -x "$work/${file%.tar.gz}/bin/node" ]; then
    rm -rf "$target"; mkdir -p "$(dirname "$target")" "$HOME/.local/bin"
    mv "$work/${file%.tar.gz}" "$target"
    for tool in node npm npx; do ln -sfn "$target/bin/$tool" "$HOME/.local/bin/$tool"; done
    rm -rf "$work"
    export PATH="$HOME/.local/bin:$PATH"
    return 0
  fi
  rm -rf "$work"
  return 1
}

linux_node() {
  node_ready && return 0
  libatomic_present || warn "Node's Linux binary needs libatomic.so.1: $(pkg_hint libatomic1)"
  say "Installing node: OMAC Core runs on it"
  download_node_linux && node_ready && return 0
  must "Could not install node from nodejs.org (checksum or download failed). OMAC needs node 24 or newer: $(pkg_hint node)"
}

linux_pnpm() {
  command -v pnpm >/dev/null 2>&1 && return 0
  node_ready && command -v npm >/dev/null 2>&1 || return 0
  say "Installing pnpm in ~/.local (omac deps runs it)"
  npm install -g pnpm --prefix "$HOME/.local" >> "$LOG" 2>&1 \
    || warn "pnpm did not install: npm install -g pnpm --prefix \"\$HOME/.local\""
}

linux_claude() {
  claude_wanted || return 0
  say "Installing claude with its own installer"
  install_claude_native || warn "Claude Code's own installer did not work: curl -fsSL https://claude.ai/install.sh | bash (omac doctor says when it is missing)"
}

# A server has no desktop session: services that must outlive
# any login (linger), and the cockpit on the Tailscale address.
linux_server_setup() {
  local user="${USER:-$(id -un)}" tailscale_address
  [ -z "${OMAC_CONTAINER:-}" ] || return 0
  if command -v loginctl >/dev/null 2>&1 && [ "$(loginctl show-user "$user" -p Linger --value 2>/dev/null)" != yes ]; then
    # Refused without polkit: through the sudo just allowed for the packages, never a new prompt.
    if run loginctl --no-ask-password enable-linger "$user" || { command -v sudo >/dev/null 2>&1 && run sudo -n loginctl enable-linger "$user"; }; then say "Linger is on for $user"
    else warn "omac stops when you log out: sudo loginctl enable-linger $user keeps it up, and starts it at boot"; fi
  fi
  if command -v tailscale >/dev/null 2>&1; then
    tailscale_address=$(tailscale ip -4 2>/dev/null | head -n 1)
    if [ -z "$tailscale_address" ]; then
      say "Tailscale is not connected: sudo tailscale up --ssh, then run this again"
    elif [ -z "$("$REPO/bin/omac" config get OMAC_SERVE_HOST 2>/dev/null)" ]; then
      "$REPO/bin/omac" config set OMAC_SERVE_HOST "$tailscale_address" && say "omac serve listens on the Tailscale address $tailscale_address"
    fi
  else
    say "No Tailscale (https://tailscale.com/download/linux): with it, the phone reaches OMAC"
  fi
}

# A Linux worker's fronts are published on the tailnet by the admin's helper (#1290), its user not being Tailscale's
# operator (never tailscale set --operator, #914): installed here when this runs as root (through sudo), else the command
# an admin runs is said. A worker without Tailscale publishes nothing: omac doctor says so.
worker_front_helper() {
  command -v tailscale >/dev/null 2>&1 || { warn "No Tailscale here: its tasks' fronts are published on the tailnet once it is installed (https://tailscale.com/download/linux)"; return 0; }
  if [ "$(id -u)" = 0 ]; then
    SV_USER="${SUDO_USER:-}"
    [ -n "$SV_USER" ] && [ "$SV_USER" != root ] || return 0
    sv_tailscale_serve
    return 0
  fi
  local browser ready=""
  for browser in chromium chromium-browser google-chrome-stable google-chrome; do
    command -v "$browser" >/dev/null 2>&1 && "$browser" --version >/dev/null 2>&1 && ready=yes && break
  done
  [ -n "$ready" ] && docker info >/dev/null 2>&1 \
    && [ -x "$(sv_path "$SV_SERVE_HELPER")" ] && command -v sudo >/dev/null 2>&1 && sudo -n -l "$SV_SERVE_HELPER" >/dev/null 2>&1 && return 0
  [ -n "$ready" ] || warn "No Chrome that starts here: the agents' browser and screenshots do not run"
  docker info >/dev/null 2>&1 || warn "No Docker for $(id -un): the projects' stacks do not start"
  warn "Chrome, Docker and its tasks' fronts on the tailnet come from an admin: as an admin, $(front_helper_command "$(id -un)")"
}

# A worker (--worker): joined to the Core, its daemon started with the session;
# nothing else of OMAC runs here.
worker_finish() {
  link_omac
  ticker_stop
  [ "$SCREEN" != bar ] || printf '\n\n'
  screen_notes
  say "Joining the Core and starting the worker with the session (omac worker setup)"
  "$REPO/bin/omac" worker setup "$WORKER_URL" "$WORKER_TOKEN" || { FAILED=yes; echo "The worker is joined but its service did not start: do what is said above, then omac worker install"; exit 1; }
  cat <<'DONE'

  OMAC is installed as a worker: no app, cockpit, omac serve nor omac watch here.
  Its tasks are started from the VPS's cockpit; their fronts are served on the
  tailnet and open from there, its notifications are the cockpit's.

  What only a person can do, on this machine:

    gh auth login
    claude          then /login

  Then omac doctor must show no ✗. omac update updates, as a worker.

DONE
  exit 0
}

# omac watch and omac serve started with the session; an omac already there keeps its owner's choice.
start_with_session() {
  [ -n "$FRESH$YES" ] || [ "$("$REPO/bin/omac" login status 2>/dev/null)" = on ] || return 1
  run "$REPO/bin/omac" login on
}

# The end: the cockpit's address once it answers (omac start's own words), then how to come back to it.
finish() {
  local omac="$REPO/bin/omac" later="omac start"
  mkdir -p "$("$omac" config get OMAC_DEV_DIR 2>/dev/null | grep . || echo "$HOME/Dev")"
  ticker_stop
  if [ "$SCREEN" = bar ]; then STEP=""; STEP_NAME=""; screen_draw; printf '\n'; fi
  STEP=""
  if [ -n "$SCREEN" ]; then printf '  %s\n\n' "$(words done)"; else say "OMAC is installed"; fi
  [ -z "$SCREEN" ] || [ -z "$NOTES" ] || { screen_notes; printf '\n'; }
  [ -z "$NO_BROWSER" ] || exit 0
  # shellcheck disable=SC2088 # the words to type, not a path of this script
  [ -z "$NEW_TERMINAL" ] || later="~/.local/bin/omac start"
  if "$omac" start --no-open; then printf '\n  %s\n\n' "$(words later "$later")"
  else printf '\n  %s\n\n' "$(words retry "$later")"; fi
  exit 0
}

# ── Linux: the CLI, omac watch and omac serve (the cockpit in the browser) ───
if [ "$(uname -s)" = Linux ]; then
  . "$REPO/packages/base/lib/platform.sh"
  LINUX_SERVER=""
  linux_desktop || LINUX_SERVER=yes
  if [ -z "$HANDED" ]; then step tools; linux_packages; fi
  step node
  linux_node
  linux_pnpm
  step claude
  linux_claude
  step packages
  core_deps
  if [ -n "$WORKER_URL" ]; then
    step service
    worker_front_helper
    worker_finish
  fi
  step cockpit
  build_web
  step service
  link_omac
  [ -z "$LINUX_SERVER" ] || linux_server_setup
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    if start_with_session; then
      say "omac-watch and omac-serve run (systemctl --user status omac-watch omac-serve)"
      [ -z "$NO_BROWSER" ] || for _ in 1 2 3 4 5 6 7 8 9 10; do "$REPO/bin/omac" serve --status >/dev/null 2>&1 && break; sleep 0.5; done
    fi
  fi
  if [ -n "${OMAC_CONTAINER:-}" ]; then
    say "OMAC is installed in the container: s6 runs omac watch and omac serve (docs/SERVER.md « OMAC in Docker »)"
    exit 0
  fi
  finish
fi

# ── macOS: what brew brings ──────────────────────────────────────────────────
step tools
brew_install
while IFS=$'\t' read -r tool what_for; do
  command -v "$tool" >/dev/null 2>&1 && continue
  say "Installing $tool: $what_for"
  run brew install "$tool" </dev/null || warn "brew install $tool failed: omac doctor says what is missing"
done < <(brew_tools)
step node
if ! node_ready; then
  say "Installing node: OMAC Core runs on it"
  run brew install node || warn "brew install node failed: omac doctor says what is missing"
fi
# Claude Code through its own installer when it can (no sudo, ~/.local/bin, it
# updates itself); else the Homebrew cask, which omac doctor and the cockpit's
# update badge keep an eye on.
step claude
if claude_wanted; then
  say "Installing claude with its own installer"
  if ! install_claude_native; then
    say "Claude Code's own installer did not work: Homebrew instead (omac doctor says when it is behind)"
    run brew install --cask claude-code || warn "brew install --cask claude-code failed: omac doctor says what is missing"
  fi
fi
step packages
core_deps
if [ -n "$WORKER_URL" ]; then step service; worker_finish; fi
step cockpit
build_web

# ── The cockpit: omac watch and omac serve at login ──────────────────────────
step service
link_omac
if [ "$("$REPO/bin/omac" login status)" = off ]; then start_with_session || true; fi
finish
