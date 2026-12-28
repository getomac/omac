# shellcheck shell=bash
# omac — Shared helpers: notifications, app resolution, terminals, pickers. Sourced by bin/omac.

# notify TITLE MESSAGE [GOTO [EVENT]]: Linux's notification daemon, or terminal-notifier
# on a Mac, whose click brings the cockpit window already open forward, on
# GOTO's card (omac dashboard --focus). Without terminal-notifier the Mac is
# told nothing: AppleScript's notification opens Script Editor.
# During a board action, it goes to OMAC_NOTIFY_FILE instead (board_notes).
# OMAC_OS_NOTIFICATIONS=0 says nothing to the OS: the cockpit is enough; nor does a worker.
# An omac on another state (bench, tests, sandbox) says nothing to the OS either.
# EVENT, given by a background source (an agent, the loop, a job…), is told only when the Core's rule lets it disturb
# the user (phone_event_wanted, #1900); without it, the answer to a gesture of the user is always told.
notify() {
  local message="${2:-}"
  if [ -e "${OMAC_NOTIFY_FILE:-}" ]; then
    printf '%s\t%s\n' "$1" "${message//$'\n'/ }" >> "$OMAC_NOTIFY_FILE"
    return 0
  fi
  os_notifications_on || return 0
  on_account_state || return 0
  [ -z "${4:-}" ] || phone_event_wanted "$4" os || return 0
  if on_linux; then linux_notify "$1" "$message"; return 0; fi
  command -v terminal-notifier >/dev/null 2>&1 || return 0
  ( terminal-notifier -title "$1" -message "$message" ${3:+-group "omac-$3"} \
      -execute "'$OMAC_HOME/bin/omac' dashboard --focus '${3:-}'" >/dev/null 2>&1 & )
  return 0
}
on_account_state() {
  local account_home
  account_home=$(eval "printf '%s' ~$(id -un)")
  [ "${XDG_STATE_HOME:-$HOME/.local/state}" = "$account_home/.local/state" ]
}
# Read from config.sh each time, so that a long-running omac watch follows Settings. Never on a worker: its
# notifications are the cockpit's (Needs you, the phone).
os_notifications_on() {
  local setting
  worker_joined && return 1
  setting=$(OMAC_OS_NOTIFICATIONS=; [ -r "$OMAC_HOME/config.sh" ] && . "$OMAC_HOME/config.sh" >/dev/null 2>&1; printf '%s' "${OMAC_OS_NOTIFICATIONS:-1}")
  [ "$setting" != 0 ]
}
# The language OMAC speaks (OMAC_LANG): en, fr, or auto, the Mac's
# (AppleLanguages) or the session's (LANG); a language without its
# i18n/<lang>.tsv is English. config.sh is read again when it changed, so a
# long-running omac follows Settings.
omac_lang() { omac_lang_resolve; printf '%s\n' "$OMAC_LANG_RESOLVED"; }

omac_lang_resolve() {
  local config="$OMAC_HOME/config.sh" stamp setting
  stamp=$(file_mtime "$config" 2>/dev/null)
  [ -n "${OMAC_LANG_RESOLVED:-}" ] && [ "${OMAC_LANG_STAMP:-}" = "$stamp" ] && return 0
  setting=$([ -r "$config" ] && . "$config" >/dev/null 2>&1; printf '%s' "${OMAC_LANG:-auto}")
  [ "$setting" = auto ] && setting=$(omac_lang_auto)
  setting=$(printf '%s' "$setting" | cut -c1-2 | tr '[:upper:]' '[:lower:]')
  [ -n "$setting" ] && [ -r "$OMAC_HOME/i18n/$setting.tsv" ] || setting=en
  OMAC_LANG_RESOLVED=$setting OMAC_LANG_STAMP=$stamp
}

omac_lang_auto() {
  local wanted=""
  on_linux || wanted=$(defaults read -g AppleLanguages 2>/dev/null | grep -o '[A-Za-z][A-Za-z_-]*' | head -1)
  [ -n "$wanted" ] || wanted="${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}"
  printf '%s' "$wanted"
}

# omac_text KEY [NAME=VALUE…]: KEY's text in i18n/<lang>.tsv (KEY<TAB>TEXT,
# \n a new line), else in en.tsv, else KEY; each {NAME} replaced by its VALUE.
omac_text() {
  local key="$1" catalogs
  shift
  omac_lang_resolve
  catalogs="$OMAC_HOME/i18n/en.tsv"
  [ "$OMAC_LANG_RESOLVED" = en ] || catalogs="$OMAC_HOME/i18n/$OMAC_LANG_RESOLVED.tsv $catalogs"
  # shellcheck disable=SC2086
  OMAC_TEXT_PARAMS=$(printf '%s\037' "$@") awk -F '\t' -v key="$key" '
    !found && $1 == key && index($0, "\t") { text = substr($0, length(key) + 2); found = 1 }
    END {
      if (!found) text = key
      gsub(/\\n/, "\n", text)
      count = split(ENVIRON["OMAC_TEXT_PARAMS"], params, "\037")
      for (i = 1; i <= count; i++) {
        at = index(params[i], "="); if (!at) continue
        mark = "{" substr(params[i], 1, at - 1) "}"; value = substr(params[i], at + 1); done = ""
        while ((at = index(text, mark))) { done = done substr(text, 1, at - 1) value; text = substr(text, at + length(mark)) }
        text = done text
      }
      print text
    }' $catalogs 2>/dev/null
}

# The language agents speak with the user, named in English for their
# English briefs: "English", "French".
agent_language() {
  omac_text agent.language
}

cmd_lang() {
  local catalog
  case "${1:-}" in
    "") omac_lang ;;
    --list) for catalog in "$OMAC_HOME"/i18n/*.tsv; do basename "$catalog" .tsv; done ;;
    *) echo "usage: omac lang [--list]" >&2; return 1 ;;
  esac
}

have_app() { [ -d "/Applications/$1.app" ] || [ -d "$HOME/Applications/$1.app" ] || [ -d "/System/Applications/$1.app" ] || [ -d "/System/Applications/Utilities/$1.app" ]; }

first_app() {
  local app
  for app in "$@"; do
    have_app "$app" && { printf '%s' "$app"; return 0; }
  done
  return 1
}

# ── App resolution ───────────────────────────────────────────────────────────

terminal_app() {
  on_linux && { linux_terminal || printf 'xterm'; return; }
  [ -n "${OMAC_TERMINAL:-}" ] && { printf '%s' "$OMAC_TERMINAL"; return; }
  first_app Ghostty Alacritty WezTerm kitty iTerm Terminal || printf 'Terminal'
}

browser_app() {
  [ -n "${OMAC_BROWSER:-}" ] && { printf '%s' "$OMAC_BROWSER"; return; }
  on_linux && { printf 'xdg-open'; return; }
  first_app "Google Chrome" Chromium "Brave Browser" "Microsoft Edge" Arc Firefox Safari || printf 'Safari'
}

# Chrome-family browsers take --app= and --incognito; others do not.
is_chromium() {
  case "$1" in
    "Google Chrome"|Chromium|"Brave Browser"|"Microsoft Edge"|Vivaldi) return 0 ;;
    *) return 1 ;;
  esac
}

# The cockpit is where you work (docs/COCKPIT.md): an action it runs never
# opens a picker or a dialog (OMAC_BOARD, the app asked and confirmed already),
# and one it triggers leaves the focus on it (OMAC_STAY): the terminal is not
# raised, no browser opens. Both set by board_act (packages/code/lib/board.sh).
# A temporary file next to $1, of this writer only: watch's background pass,
# its loop and the cockpit's actions write the same caches, and a shared name (or $$,
# the same in a subshell) lets one truncate what the other is moving.
tmp_beside() { mktemp "$1.XXXXXX"; }

# A lock between writers: the directory NAME, whose pid file names the process
# holding it (sh's $PPID, right in a subshell and on bash 3.2, which has no
# $BASHPID). lock_take takes it, waiting up to WAIT seconds (0: not at all),
# else returns 1. lock_drop removes it only for its holder. The Core takes the
# same locks by the same protocol (packages/base/core/lock.ts): change both.
#
# A stale lock goes to the next taker: its holder died, or the pid it names
# belongs to a process started after the lock was made (reused, after a
# reboot or a long time), or it wrote no pid within a minute, or it is older
# than MAX_AGE seconds when the caller gives one; and it still names the same
# holder once judged, so a lock taken over meanwhile is never judged on the
# last one. A taker holds the lock once its pid is in it: one that gives it
# back, or whose lock went before its pid was written, removes only its own.
lock_take() {
  local lock="$1" tries=$(( ${2:-0} * 10 )) max_age="${3:-}"
  while :; do
    if mkdir "$lock" 2>/dev/null; then
      if sh -c 'echo "$PPID"' 2>/dev/null > "$lock/pid"; then
        if ! lock_clearing "$lock" && lock_mine "$lock"; then
          return 0
        fi
        lock_drop "$lock"
      fi
    elif lock_stale "$lock" "$max_age" && lock_clear "$lock" "$max_age"; then
      continue
    fi
    [ "$tries" -gt 0 ] || return 1
    tries=$((tries - 1)); sleep 0.1
  done
}

lock_stale() {
  local made age holder running
  holder=$(cat "$1/pid" 2>/dev/null)
  made=$(file_mtime "$1") || return 1
  age=$(( $(date +%s) - made ))
  if [ -n "${2:-}" ] && [ "$age" -gt "$2" ]; then
    :
  elif [ -z "$holder" ]; then
    [ "$age" -gt 60 ] || return 1
  elif kill -0 "$holder" 2>/dev/null; then
    running=$(process_age "$holder") || return 1
    [ $(( running + 2 )) -lt "$age" ] || return 1
  fi
  [ "$(cat "$1/pid" 2>/dev/null)" = "$holder" ]
}

# A stale lock removed by one taker at a time, which checks it again first:
# another may have taken it over already. A taker whose mkdir lands while a
# clear runs gives the lock back (lock_clearing): the clear judged an older
# holder and would remove it under the new one.
lock_clearing() { [ -d "$1.clear" ] && [ -z "$(find "$1.clear" -maxdepth 0 -mmin +1 2>/dev/null)" ]; }

lock_clear() {
  local guard="$1.clear" cleared=1
  [ -n "$(find "$guard" -maxdepth 0 -mmin +1 2>/dev/null)" ] && rmdir "$guard" 2>/dev/null
  mkdir "$guard" 2>/dev/null || return 1
  lock_stale "$1" "${2:-}" && rm -rf "$1" && cleared=0
  rmdir "$guard"
  return "$cleared"
}

lock_mine() { sh -c '[ "$(cat "$1/pid" 2>/dev/null)" = "$PPID" ]' _ "$1"; }

lock_drop() {
  lock_mine "$1" && rm -rf "$1"
  return 0
}

# The pid holding the lock NAME while it runs, else nothing and 1.
lock_holder() {
  local pid; pid=$(cat "$1/pid" 2>/dev/null)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && printf '%s' "$pid"
}

omac_board() { [ -n "${OMAC_BOARD:-}" ]; }
omac_stay() { [ -n "${OMAC_STAY:-}" ]; }

# Bring forward the tab already showing $1 (or a page under it), if any.
browser_focus_tab() {
  local browser; browser="$(browser_app)"
  on_linux && return 1
  is_chromium "$browser" || return 1
  osascript - "$browser" "$1" <<'APPLESCRIPT' 2>/dev/null | grep -q found
on run {appName, wanted}
  using terms from application "Google Chrome"
    tell application appName
      repeat with w in windows
        set i to 0
        repeat with t in tabs of w
          set i to i + 1
          set tabUrl to URL of t
          if tabUrl is wanted or tabUrl starts with (wanted & "/") or tabUrl starts with (wanted & "?") or tabUrl starts with (wanted & "#") then
            set active tab index of w to i
            set index of w to 1
            activate
            return "found"
          end if
        end repeat
      end repeat
    end tell
  end using terms from
  return "missing"
end run
APPLESCRIPT
}

# Open a command in a fresh terminal window, whatever terminal is installed.
term_exec() {
  local cmd="$1" term
  on_linux && { linux_term_exec "$cmd"; return; }
  term="$(terminal_app)"
  case "$term" in
    Ghostty)             open -na Ghostty --args -e /bin/sh -lc "$cmd" ;;
    Alacritty)           open -na Alacritty --args -e /bin/sh -lc "$cmd" ;;
    WezTerm)             open -na WezTerm --args start -- /bin/sh -lc "$cmd" ;;
    kitty)               open -na kitty --args /bin/sh -lc "$cmd" ;;
    iTerm)               osascript -e "tell application \"iTerm\" to create window with default profile command \"/bin/sh -lc '$cmd'\"" >/dev/null ;;
    *)                   osascript -e "tell application \"Terminal\" to do script \"$cmd\"" -e 'tell application "Terminal" to activate' >/dev/null ;;
  esac
}

# AppleScript list picker: no dependency, type-to-filter, Escape to cancel.
# On Linux, Walker, Omarchy's menu or fzf (linux_choose).
choose_from() {
  local items="$1" title="$2"
  on_linux && { linux_choose "$items" "$title"; return; }
  osascript <<APPLESCRIPT 2>/dev/null
set theList to paragraphs of "$(printf '%s' "$items" | sed 's/\\/\\\\/g; s/"/\\"/g')"
set picked to choose from list theList with title "$title" with prompt "" without multiple selections allowed
if picked is false then return ""
return item 1 of picked
APPLESCRIPT
}

# core_node SCRIPT ARGS…: runs a Core script without Node's warning that node:sqlite is experimental, which would land
# in the terminal and in stderr. SCRIPT is a path, or the name of a script of a brick (put.ts: packages/*/core/put.ts,
# loopPass.ts: packages/code/core/loopPass.ts), so that a script moved to its brick keeps its callers. The script is told
# the language omac speaks (OMAC_SPOKEN_LANG, packages/base/core/catalog.ts).
core_node() {
  local script="$1" candidate
  shift
  case "$script" in
    -*|*/*) ;;
    *)
      for candidate in "$OMAC_HOME"/packages/*/core/"$script"; do
        [ -f "$candidate" ] && break
      done
      script="$candidate" ;;
  esac
  omac_lang_resolve
  OMAC_SPOKEN_LANG="$OMAC_LANG_RESOLVED" node --disable-warning=ExperimentalWarning "$script" "$@"
}

# The npm workspaces of the monorepo (package.json's workspaces): each may hold node_modules of its own beside the
# root's, for a version the root could not hoist.
core_workspaces() {
  local checkout="$1" dir
  for dir in "$checkout"/packages/* "$checkout"/examples/* "$checkout/core" "$checkout/web"; do
    [ -f "$dir/package.json" ] && printf '%s\n' "${dir#"$checkout"/}"
  done
  return 0
}

# core_deps [CHECKOUT]: the npm packages of the monorepo (the root's package-lock.json, OMAC Core's and the front's) in
# CHECKOUT/node_modules (OMAC_HOME by default), installed again only when the lockfile changed: a copy of it,
# node_modules/.omac-lock, says which one is there. The development ones come too, so that this checkout stays the
# one its types are checked and its front built in. They are installed in .deps.next, a copy of the package.json
# files, whose node_modules take the place of the checkout's only once npm ci succeeded: a failed install leaves the
# packages that were there, for the server that runs on them. The node_modules a checkout of before the monorepo kept
# in core/ and web/ go with them, and core/'s once core/ is no workspace any more (the code brick, #1415).
core_deps() {
  local checkout="${1:-$OMAC_HOME}" lock stamp next old dir
  lock="$checkout/package-lock.json"; stamp="$checkout/node_modules/.omac-lock"
  [ -f "$lock" ] || return 0
  cmp -s "$lock" "$stamp" 2>/dev/null && return 0
  command -v npm >/dev/null 2>&1 || { echo "omac: OMAC Core needs npm to install its packages ($(pkg_hint node))" >&2; return 1; }
  next="$checkout/.deps.next"; old="$checkout/.deps.old"
  rm -rf "$next" "$old"
  mkdir -p "$next" && cp "$checkout/package.json" "$lock" "$next/" || return 1
  for dir in $(core_workspaces "$checkout"); do
    mkdir -p "$next/$dir" && cp "$checkout/$dir/package.json" "$next/$dir/" || return 1
  done
  ( cd "$next" && npm ci --no-audit --no-fund >/dev/null ) \
    || { rm -rf "$next"; echo "omac: OMAC Core's packages did not install: cd $checkout && npm ci says why" >&2; return 1; }
  cp "$lock" "$next/node_modules/.omac-lock"
  for dir in . $(core_workspaces "$checkout"); do
    mkdir -p "$old/$dir"
    if [ -d "$checkout/$dir/node_modules" ]; then mv "$checkout/$dir/node_modules" "$old/$dir/node_modules"; fi
    if [ -d "$next/$dir/node_modules" ]; then mv "$next/$dir/node_modules" "$checkout/$dir/node_modules"; fi
  done
  [ -f "$checkout/core/package.json" ] || rm -rf "$checkout/core/node_modules"
  rm -rf "$next" "$old"
}

# A Node that runs the Core: 24 or later.
serve_node_ready() {
  command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ]
}

# ── Hooks (docs/BRICKS.md § 3): a brick calls a brick above it only through these. A hook is a variable that lists
# function names apart by spaces, appended to by the file of the brick above when bin/omac sources it
# (OMAC_HOOKS_AGENT_CLOSE="${OMAC_HOOKS_AGENT_CLOSE:-} restore_forget"); a hook nobody filled does nothing. Bash 3.2: no
# array, no associative array.

# hooks_run HOOK ARGS…: each function HOOK lists, called with ARGS in order; the status of the last, 0 with none.
hooks_run() {
  local list="${!1:-}" hook status=0
  shift
  for hook in $list; do "$hook" "$@"; status=$?; done
  return "$status"
}

# hooks_all HOOK ARGS…: each function HOOK lists, called with ARGS in order until one fails: its status, 0 when none does.
hooks_all() {
  local list="${!1:-}" hook
  shift
  for hook in $list; do "$hook" "$@" || return; done
  return 0
}

# hooks_first HOOK ARGS…: what the first function HOOK lists that succeeds prints; 1 when none does.
hooks_first() {
  local list="${!1:-}" hook out
  shift
  for hook in $list; do
    out=$("$hook" "$@") || continue
    printf '%s\n' "$out"
    return 0
  done
  return 1
}
