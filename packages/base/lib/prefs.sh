# shellcheck shell=bash
# omac — What the cockpit's Settings read and change: config.sh, the login item,
# the GitHub sign-in. Sourced by bin/omac.
#
# config.sh stays the one source of truth: Settings only writes OMAC_* lines
# into it, through `omac config`, so the CLI and the app never disagree.

config_file() { printf '%s' "$OMAC_HOME/config.sh"; }

config_valid_key() { [[ "$1" =~ ^OMAC_[A-Z0-9_]+$ ]]; }

# Double-quoted, so config.sh can still be read and edited by hand.
config_quote() {
  local v="$1"
  v=${v//\\/\\\\}; v=${v//\"/\\\"}; v=${v//\$/\\\$}; v=${v//\`/\\\`}
  printf '"%s"' "$v"
}

# Drop the active KEY= lines (commented examples stay), then append the new one.
config_write() {
  local key="$1" line="${2:-}" file tmp
  file=$(config_file)
  [ -f "$file" ] || : > "$file"
  tmp=$(mktemp "${TMPDIR:-/tmp}/omac-config.XXXXXX") || return 1
  awk -v k="$key" '
    function unescaped_quotes(line) { gsub(/\\./, "", line); return gsub(/"/, "", line) }
    inside { if (unescaped_quotes($0) % 2) inside = 0; next }
    $0 ~ "^[[:space:]]*(export[[:space:]]+)?" k "=" { if (unescaped_quotes($0) % 2) inside = 1; next }
    { print }' "$file" > "$tmp"
  [ -n "$line" ] && printf '%s\n' "$line" >> "$tmp"
  cat "$tmp" > "$file"; rm -f "$tmp"
}

cmd_config() {
  local action="${1:-}" key="${2:-}"
  case "$action" in
    get|set|unset) config_valid_key "$key" || { echo "omac config: KEY must look like OMAC_SOMETHING" >&2; return 1; } ;;
    path) config_file; echo; return ;;
    # list KEY…: KEY<TAB>VALUE per key, what config.sh sets (empty: the default).
    list)
      shift
      for key in "$@"; do
        config_valid_key "$key" && printf '%s\t%s\n' "$key" "${!key:-}"
      done
      return 0 ;;
    *) echo "usage: omac config get|set|unset OMAC_KEY [VALUE] | list OMAC_KEY… | path" >&2; return 1 ;;
  esac
  case "$action" in
    get)   printf '%s\n' "${!key:-}" ;;
    set)   [ $# -ge 3 ] || { echo "omac config set: missing VALUE" >&2; return 1; }
           config_write "$key" "$key=$(config_quote "$3")" ;;
    unset) config_write "$key" ;;
  esac
}

# ── Login item ───────────────────────────────────────────────────────────────
# A LaunchAgent (macOS) or systemd units (Linux, linux_login) start omac watch
# and omac serve at login. startup is idempotent, so a window manager may run
# it too.
# AbandonProcessGroup: launchd leaves what startup started (omac watch, omac
# serve) running once it exits.

login_label() { printf 'dev.omac.startup'; }
login_plist() { printf '%s/Library/LaunchAgents/%s.plist' "$HOME" "$(login_label)"; }

cmd_startup() {
  if login_units_on; then
    systemctl --user reset-failed omac-watch.service omac-serve.service 2>/dev/null
    watch_running || systemctl --user start omac-watch.service || return 1
    serve_running || systemctl --user start omac-serve.service
    return
  fi
  watch_running || ( nohup "$OMAC_HOME/bin/omac" watch >/dev/null 2>&1 & )
  serve_running || "$OMAC_HOME/bin/omac" serve --start >/dev/null
}

# systemd runs omac watch and omac serve here (omac login on, on Linux): they are started by it, never beside it.
login_units_on() { on_linux && ! in_container && [ "$(linux_login status 2>/dev/null)" = on ]; }

cmd_login() {
  on_linux && { linux_login "$@"; return; }
  local plist; plist=$(login_plist)
  case "${1:-status}" in
    status) if [ -f "$plist" ]; then echo on; else echo off; fi ;;
    on)
      mkdir -p "$(dirname "$plist")"
      cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$(login_label)</string>
  <key>ProgramArguments</key>
  <array><string>$OMAC_HOME/bin/omac</string><string>startup</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>OMAC_HOME</key><string>$OMAC_HOME</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict>
</plist>
PLIST
      # Loaded for the next login; nothing to start now.
      launchctl bootout "gui/$(id -u)/$(login_label)" >/dev/null 2>&1
      launchctl enable "gui/$(id -u)/$(login_label)" >/dev/null 2>&1
      echo on ;;
    off)
      launchctl bootout "gui/$(id -u)/$(login_label)" >/dev/null 2>&1
      rm -f "$plist"
      echo off ;;
    *) echo "usage: omac login [status|on|off]" >&2; return 1 ;;
  esac
}

# ── GitHub ───────────────────────────────────────────────────────────────────

# gh's active account on github.com, or nothing.
github_account() {
  command -v gh >/dev/null 2>&1 || return 1
  gh_accounts | head -1
}

# ── Signing a GitHub account in from the cockpit (#1723) ─────────────────────
# `gh auth login --web` runs in a hidden tmux session of the machine omac runs on, never in a terminal window: its
# one-time code and link go to a log the cockpit reads (`omac github login-show`), you type the code on
# github.com/login/device from any device, and gh ends on its own. One sign-in at a time: a second `login` while
# one waits shows that one again. The state file holds `running|done|failed|cancelled<TAB>why`; its .previous, the
# account active before: gh makes the new one active, and omac's PRs, issues and sync must stay on the one they were on.

github_login_state_file() { project_state "github-login"; }
github_login_session() { printf 'omac-github-login'; }

github_login_read() {
  local file; file=$(github_login_state_file)
  GITHUB_LOGIN_STATE="" GITHUB_LOGIN_MESSAGE=""
  [ -f "$file" ] || return 1
  IFS=$'\t' read -r GITHUB_LOGIN_STATE GITHUB_LOGIN_MESSAGE < "$file"
}

github_login_write() { printf '%s\t%s\n' "$1" "${2:-}" > "$(github_login_state_file)"; }

github_login_alive() { tmx has-session -t "=$(github_login_session)" 2>/dev/null; }

# What the hidden session runs: gh without a terminal to ask anything nor a browser to open, its output into the log,
# then its exit status next to it.
github_login_script() {
  cat <<'SCRIPT'
log=$1 status=$2
env -u GH_TOKEN -u GITHUB_TOKEN BROWSER=true GH_PROMPT_DISABLED=1 \
  gh auth login --hostname github.com --web --git-protocol https </dev/null >"$log" 2>&1
printf '%s\n' "$?" > "$status"
SCRIPT
}

github_login_start() {
  local file
  command -v gh >/dev/null 2>&1 || { echo "Install gh first: $(pkg_hint gh)" >&2; return 1; }
  command -v tmux >/dev/null 2>&1 || { echo "tmux is not installed" >&2; return 1; }
  file=$(github_login_state_file)
  if github_login_read && [ "$GITHUB_LOGIN_STATE" = running ] && github_login_alive; then
    printf 'state\trunning\n'
    return 0
  fi
  rm -f "$file.log" "$file.status"
  gh_accounts | head -1 > "$file.previous"
  github_login_write running
  if ! tmx new-session -d -s "$(github_login_session)" -x 200 -y 50 \
      "$(printf '%q ' bash -c "$(github_login_script)" omac-github-login "$file.log" "$file.status")"; then
    github_login_write failed "could not start gh in the background"
    echo "could not start gh in the background" >&2; return 1
  fi
  printf 'state\trunning\n'
}

# gh's log on stdin: `code` (the one-time code) and `url` (where to type it), `error` (its last line), as key<TAB>value.
github_login_screen() {
  local text
  text=$(sed "s/$(printf '\033')\\[[0-9;?]*[a-zA-Z]//g" | tr -d '\r')
  printf '%s\n' "$text" | grep -Eo 'one-time code: [A-Z0-9]{4}-[A-Z0-9]{4}' | head -1 | sed 's/^one-time code: /code\t/'
  printf '%s\n' "$text" | grep -Eo 'https://github\.com/login/device[^[:space:]]*' | head -1 | sed 's/^/url\t/'
  return 0
}

# Why gh failed, in one line: its last line that is not the code nor the link, else a general sentence.
github_login_why() {
  local line
  line=$(grep -vE 'one-time code|https://|^[[:space:]]*$|clipboard' "$1" 2>/dev/null | tail -n 1 \
    | sed "s/$(printf '\033')\\[[0-9;?]*[a-zA-Z]//g; s/^[[:space:]!X]*//" | tr '\t\r' '  ' | cut -c1-200)
  printf '%s' "${line:-the sign-in did not complete}"
}

# A running sign-in whose gh ended: done on status 0, else failed with gh's last line.
github_login_settle() {
  local file status
  file=$(github_login_state_file)
  if [ -f "$file.status" ]; then
    status=$(tr -dc '0-9' < "$file.status")
  elif github_login_alive; then
    return 0
  else
    status=1
  fi
  if [ "$status" = 0 ]; then
    github_git_access
    github_login_write "done" "$(github_login_keep_active "$(cat "$file.previous" 2>/dev/null)")"
  else github_login_write failed "$(github_login_why "$file.log")"; fi
  rm -f "$file.log" "$file.status" "$file.previous"
}

# The account active before the sign-in ($1) made active again, unless there was none or it is still the active one
# (the account signed in again); prints why when gh refuses.
github_login_keep_active() {
  local previous="$1" active
  [ -n "$previous" ] || return 0
  active=$(gh_accounts | head -1)
  [ -n "$active" ] && [ "$active" != "$previous" ] || return 0
  env -u GH_TOKEN -u GITHUB_TOKEN gh auth switch --hostname github.com --user "$previous" >/dev/null 2>&1 \
    || printf 'signed in, but %s could not be made active again' "$previous"
}

# state<TAB>none|running|done|failed|cancelled; while running: code and url; after a failure: output (why).
github_login_show() {
  local file
  file=$(github_login_state_file)
  github_login_read || { printf 'state\tnone\n'; return 0; }
  [ "$GITHUB_LOGIN_STATE" != running ] || { github_login_settle; github_login_read; }
  printf 'state\t%s\n' "$GITHUB_LOGIN_STATE"
  if [ "$GITHUB_LOGIN_STATE" = running ]; then
    github_login_screen 2>/dev/null < "$file.log"
  elif [ -n "$GITHUB_LOGIN_MESSAGE" ]; then
    printf 'output\t%s\n' "$GITHUB_LOGIN_MESSAGE"
  fi
  return 0
}

github_login_cancel() {
  local file
  file=$(github_login_state_file)
  tmx kill-session -t "=$(github_login_session)" 2>/dev/null
  if github_login_read && [ "$GITHUB_LOGIN_STATE" = running ]; then github_login_write cancelled; fi
  rm -f "$file.log" "$file.status" "$file.previous"
  return 0
}

# The repositories gh's active account reads, its organisations' included and the archived ones left out, the last pushed
# first: `owner/name<TAB>description<TAB>last push`, one per line (the first steps' choice, #2096).
github_repos() {
  local list
  command -v gh >/dev/null 2>&1 || { echo "Install gh first: $(pkg_hint gh)" >&2; return 1; }
  list=$(env -u GH_TOKEN -u OMAC_GH_USER gh api --paginate 'user/repos?sort=pushed&per_page=100' \
    --jq '.[] | select(.archived | not) | [.full_name, (.description // ""), (.pushed_at // "")] | @tsv' 2>&1) \
    || { printf '%s\n' "$list" | tail -n 1 >&2; return 1; }
  printf '%s\n' "$list"
}

cmd_github() {
  case "${1:-status}" in
    status) gh_accounts ;;
    targets) github_targets ;;
    repos) github_repos ;;
    issues) github_issues "${2:-}" ;;
    identity) github_identity ;;
    identity-set) github_identity_set "${2:-}" "${3:-}" ;;
    first-task) first_task_pick "${2:-}" "${3:-}" ;;
    login) github_login_start ;;
    login-show) github_login_show ;;
    login-cancel) github_login_cancel ;;
    switch)
      command -v gh >/dev/null 2>&1 || { echo "Install gh first: $(pkg_hint gh)" >&2; return 1; }
      gh_switch "${2:-}" ;;
    *) echo "usage: omac github [status|login|login-show|login-cancel|switch ACCOUNT|identity|identity-set NAME EMAIL|targets|repos|issues ROOT|first-task ROOT FILE]" >&2; return 1 ;;
  esac
}

# ── Settings ─────────────────────────────────────────────────────────────────

# Everything Settings shows, one KEY<TAB>VALUE per line.
cmd_prefs() {
  printf 'lang\t%s\n' "$(omac_lang)"
  printf 'login\t%s\n' "$(cmd_login status)"
  printf 'os_notifications\t%s\n' "${OMAC_OS_NOTIFICATIONS:-1}"
  printf 'projects_dir\t%s\n' "$(projects_dir)"
  printf 'dev_dir\t%s\n' "$(projects_dev_dir)"
  printf 'base_branch\t%s\n' "${OMAC_BASE_BRANCH:-}"
  if command -v gh >/dev/null 2>&1; then printf 'gh\tyes\n'; else printf 'gh\tno\ngh_install\t%s\n' "$(pkg_hint gh)"; fi
  printf 'github\t%s\n' "$(github_account)"
  printf 'github_accounts\t%s\n' "$(gh_accounts | paste -sd, -)"
  if command -v tmux >/dev/null 2>&1; then printf 'tmux\tyes\n'; else printf 'tmux\tno\n'; fi
  printf 'terminal\t%s\n' "$(terminal_app)"
  printf 'tmux_attach\t%s\n' "${OMAC_TMUX_ATTACH:-0}"
  printf 'commit\t%s\n' "$(git -C "$OMAC_HOME" log -1 --format='%h, %cd' --date=short 2>/dev/null)"
}

# ── Agents: sign-in, API keys, environment ───────────────────────────────────
# OMAC keeps no credentials of its own: each CLI keeps its sign-in. API keys
# and Claude's subscription token (`claude setup-token`) typed in Settings go
# to the keychain (service `omac`), and agents.env holds what the agents'
# sessions need besides (Bedrock, Vertex, a gateway). Both reach the agents
# through their tmux sessions (sess_env_args).

PROVIDER_SECRETS="CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY"

provider_key_get() { secret_get "$1"; }

provider_env_has() { grep -Eq "^(export )?$1=" "$OMAC_HOME/agents.env" 2>/dev/null; }

# How an agent is signed in, in a few words; empty when it is not.
provider_state() {
  case "$1" in
    claude)
      if [ -n "$(provider_key_get CLAUDE_CODE_OAUTH_TOKEN)" ]; then echo "Subscription token"
      elif security find-generic-password -s "Claude Code-credentials" >/dev/null 2>&1 || [ -f "$HOME/.claude/.credentials.json" ]; then
        echo "Claude account"
      elif provider_env_has CLAUDE_CODE_USE_BEDROCK; then echo "Amazon Bedrock (agents.env)"
      elif provider_env_has CLAUDE_CODE_USE_VERTEX; then echo "Google Vertex (agents.env)"
      elif provider_env_has ANTHROPIC_BASE_URL; then echo "Gateway (agents.env)"
      elif [ -n "$(provider_key_get ANTHROPIC_API_KEY)" ]; then echo "API key"
      elif provider_env_has CLAUDE_CODE_OAUTH_TOKEN || provider_env_has ANTHROPIC_API_KEY; then echo "API key (agents.env)"
      fi ;;
    *) echo "its own config" ;;
  esac
}

provider_ready() {
  case "$1" in
    claude) [ -n "$(provider_state "$1")" ] ;;
    *) return 0 ;;
  esac
}

provider_hidden() { case " ${OMAC_AGENTS_HIDDEN:-} " in *" $1 "*) return 0 ;; esac; return 1; }

# The agent's own sign-in, in a terminal: the CLI shows the URL and the code.
provider_login() {
  case "$1" in
    claude) notify "OMAC" "Claude Code opens: type /login, then /exit once signed in"
            term_exec "claude" ;;
    *) command -v "$1" >/dev/null 2>&1 && term_exec "$1" ;;
  esac
}

cmd_provider() {
  local agent value
  case "${1:-status}" in
    status)
      for agent in ${OMAC_AGENTS:-claude codex}; do
        if command -v "$agent" >/dev/null 2>&1; then
          printf '%s\tyes\t%s\t%s\n' "$agent" "$(provider_state "$agent")" "$(provider_hidden "$agent" && echo hidden || echo shown)"
        else
          printf '%s\tno\t\t\n' "$agent"
        fi
      done ;;
    login) [ -n "${2:-}" ] && provider_login "$2" ;;
    # key VAR: the value on stdin; empty removes it.
    key)
      case " $PROVIDER_SECRETS " in *" ${2:-?} "*) ;; *) echo "omac provider key ${PROVIDER_SECRETS// /|} < value" >&2; return 1 ;; esac
      value=$(cat)
      value=$(printf '%s' "$value" | tr -d '[:space:]')
      if [ -n "$value" ]; then secret_set "$2" "$value"; else secret_delete "$2"; fi ;;
    # keys: VAR<TAB>yes|no, whether a key is kept for it; never the key itself.
    keys)
      for value in $PROVIDER_SECRETS; do
        if [ -n "$(provider_key_get "$value")" ]; then printf '%s\tyes\n' "$value"; else printf '%s\tno\n' "$value"; fi
      done ;;
    # env: agents.env from stdin; env --show prints it.
    env)
      if [ "${2:-}" = --show ]; then cat "$OMAC_HOME/agents.env" 2>/dev/null; return 0; fi
      cat > "$OMAC_HOME/agents.env"; chmod 600 "$OMAC_HOME/agents.env" ;;
    *) echo "usage: omac provider status | login AGENT | key VAR < value | keys | env [--show] < file" >&2; return 1 ;;
  esac
}
