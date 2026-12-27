# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/poolconnect/ (#976).
#
#   poolconnect/NAME.screen  a login screen (claude auth login): what
#                            pool_connect_screen reads from it, never more than a link, a code field, an error
#   poolconnect/NAME.env     SCENARIO: a whole connection with claude and tmux stubbed (the hidden session,
#                            the pasted code and the account folder are files of a private HOME): what the cockpit
#                            would read at each step, the pool at the end, and whether the pasted code reached
#                            the state or the config
#                            (default-account: the default ~/.claude, whose folder is empty in the state)
#                            (share*: ~/.claude-shared, #994, the accounts' folders are files of the private HOME)
# shellcheck disable=SC1090,SC2016,SC2034

poolconnect_stubs() {
  claude() { return 0; }
  tmux() { return 0; }
  tmx() {
    case "$1" in
      new-session) : > "$HOME/session-alive" ;;
      has-session) [ -f "$HOME/session-alive" ] ;;
      kill-session) rm -f "$HOME/session-alive" ;;
      capture-pane) cat "$HOME/screen" 2>/dev/null ;;
      load-buffer) cat > "$HOME/buffer" ;;
      paste-buffer) echo pasted >> "$HOME/keys" ;;
      send-keys) echo "$*" >> "$HOME/keys" ;;
    esac
  }
}

poolconnect_reload_config() { OMAC_AGENT_POOL=""; . "$OMAC_HOME/config.sh" 2>/dev/null; }

poolconnect_step() {
  local label="$1"
  shift
  printf '%s: ' "$label"
  { "$@" 2>&1 || echo "(status $?)"; } | tr '\n\t' '|/' | sed 's#|$##'
  echo
}

poolconnect_paths() { sed -E "s#$HOME#~#g; s/\.bak-[0-9]{8}-[0-9]{6}/.bak-DATE/g"; }

poolconnect_shared_home() {
  mkdir -p "$HOME/.claude/skills/deck" "$HOME/.claude-perso/skills/synced/org_user"
  echo deck > "$HOME/.claude/skills/deck/SKILL.md"
  echo '{"theme":"dark","permissions":{"allow":["Bash(ls)","Read"]}}' > "$HOME/.claude/settings.json"
  echo '{"theme":"light","permissions":{"allow":["Read","mcp__airtable__list"]}}' > "$HOME/.claude-perso/settings.json"
  echo main > "$HOME/.claude/.credentials.json"
  echo perso > "$HOME/.claude-perso/.credentials.json"
  claude_signed_in() { [ -f "${1:-$HOME/.claude}/.credentials.json" ]; }
  claude_accounts() { printf 'claude\t\nclaude-perso\t%s\n' "$HOME/.claude-perso"; }
}

run_poolconnect() {
  case "$1" in
    *.screen) pool_connect_screen < "$1"; return ;;
  esac
  (
    SCENARIO=""
    . "$1"
    local home code=SECRET-CODE-1234#STATE
    home=$(mktemp -d)
    OMAC_HOME="$home/omac"; HOME="$home/home"; XDG_STATE_HOME="$home/state"; TMPDIR="$home"
    mkdir -p "$HOME"
    fixture_core "$OMAC_HOME"
    : > "$OMAC_HOME/config.sh"
    export OMAC_HOME HOME XDG_STATE_HOME
    unset CLAUDE_CONFIG_DIR OMAC_AGENT_POOL
    poolconnect_stubs
    short_path() { printf '~%s' "${1#"$HOME"}"; }
    case "$SCENARIO" in
      success-claude)
        poolconnect_step "connect" pool_connect_start claude pro
        echo "folder: $([ -d "$HOME/.claude-pro" ] && echo yes || echo no)"
        cp "$FIXTURES/poolconnect/claude-starting.screen" "$HOME/screen"
        poolconnect_step "starting" pool_connect_show claude-pro
        cp "$FIXTURES/poolconnect/claude-link.screen" "$HOME/screen"
        poolconnect_step "link" pool_connect_show claude-pro
        printf '%s\n' "$code" | pool_connect_code claude-pro
        echo "pasted: $([ -f "$HOME/buffer" ] && echo yes || echo no), sent keys: $(tr '\n' ' ' < "$HOME/keys")"
        poolconnect_step "taken while connecting" pool_connect_start claude pro
        echo '{"claudeAiOauth":{"refreshToken":"REFRESH"}}' > "$HOME/.claude-pro/.credentials.json"
        pool_connect_finish claude-pro 0
        poolconnect_step "done" pool_connect_show claude-pro
        poolconnect_reload_config
        echo "pool: $(printf '%s' "$OMAC_AGENT_POOL" | tr '\n' ';')"
        poolconnect_step "reconnect" pool_connect_start claude "" "$HOME/.claude-pro"
        pool_connect_finish claude-pro 0
        poolconnect_reload_config
        echo "pool after reconnect: $(printf '%s' "$OMAC_AGENT_POOL" | tr '\n' ';')"
        echo "code in the state or the config: $(grep -rlF "$code" "$XDG_STATE_HOME" "$OMAC_HOME/config.sh" 2>/dev/null | wc -l | tr -d ' ')"
        ;;
      default-account)
        poolconnect_step "reconnect the default account" pool_connect_start claude ""
        mkdir -p "$HOME/.claude"
        echo '{"claudeAiOauth":{"refreshToken":"REFRESH"}}' > "$HOME/.claude/.credentials.json"
        pool_connect_finish claude 0
        poolconnect_step "done" pool_connect_show claude
        ;;
      taken-and-invalid)
        mkdir -p "$HOME/.claude-pro"
        poolconnect_step "taken" pool_connect_start claude pro
        poolconnect_step "upper case" pool_connect_start claude Pro
        poolconnect_step "path" pool_connect_start claude ../x
        poolconnect_step "space" pool_connect_start claude "a b"
        poolconnect_step "no name" cmd_pool connect claude
        poolconnect_step "unknown agent" pool_connect_start aider pro
        echo "sessions opened: $([ -f "$HOME/session-alive" ] && echo yes || echo no)"
        ;;
      timeout)
        pool_connect_start claude slow >/dev/null
        pool_connect_finish claude-slow 143
        poolconnect_step "show" pool_connect_show claude-slow
        echo "folder left: $([ -e "$HOME/.claude-slow" ] && echo yes || echo no)"
        echo "pool: $(grep -c . "$OMAC_HOME/config.sh")"
        pool_connect_start claude late >/dev/null
        : > "$(pool_connect_state_file claude-late).timeout"
        pool_connect_finish claude-late 1
        poolconnect_step "stopped by the deadline" pool_connect_show claude-late
        echo "folder left: $([ -e "$HOME/.claude-late" ] && echo yes || echo no)"
        ;;
      failed)
        pool_connect_start claude bad >/dev/null
        cp "$FIXTURES/poolconnect/claude-code-typed.screen" "$HOME/screen"
        poolconnect_step "screen" pool_connect_show claude-bad
        pool_connect_finish claude-bad 1
        poolconnect_step "show" pool_connect_show claude-bad
        echo "folder left: $([ -e "$HOME/.claude-bad" ] && echo yes || echo no)"
        echo "pool: $(grep -c . "$OMAC_HOME/config.sh")"
        echo "again allowed: $(pool_connect_start claude bad 2>&1 | tr '\t' ' ')"
        ;;
      cancel)
        pool_connect_start claude quit >/dev/null
        pool_connect_cancel claude-quit
        poolconnect_step "show" pool_connect_show claude-quit
        echo "session left: $([ -f "$HOME/session-alive" ] && echo yes || echo no)"
        echo "folder left: $([ -e "$HOME/.claude-quit" ] && echo yes || echo no)"
        echo "pool: $(grep -c . "$OMAC_HOME/config.sh")"
        poolconnect_step "code after cancel" pool_connect_code claude-quit <<< "$code"
        ;;
      login-reads-input)
        mkdir -p "$home/bin"
        printf '#!/bin/sh\nIFS= read -r line\nprintf "%%s\\n" "$line" > "$HOME/read"\n' > "$home/bin/claude"
        printf '#!/bin/sh\nprintf "%%s\\n" "$*" > "$HOME/finish"\n' > "$home/bin/omac"
        printf '#!/bin/sh\nread -r line < "%s"\n' "$home/deadline" > "$home/bin/sleep"
        mkfifo "$home/deadline"
        chmod +x "$home/bin/claude" "$home/bin/omac" "$home/bin/sleep"
        mkdir -p "$HOME/.claude-pro"
        printf '%s\n' "$code" | PATH="$home/bin:$PATH" bash -c "$(pool_connect_script)" omac-connect claude "$HOME/.claude-pro" claude-pro 30 "$home/bin/omac" "$home/marker"
        exec 3<> "$home/deadline"
        exec 3>&-
        echo "code read by the login: $([ "$(cat "$HOME/read" 2>/dev/null)" = "$code" ] && echo yes || echo no)"
        echo "finish: $(cat "$HOME/finish" 2>/dev/null)"
        echo "deadline marker: $([ -e "$home/marker" ] && echo yes || echo no)"
        ;;
      share)
        poolconnect_shared_home
        poolconnect_step "dry run" pool_share --dry-run | poolconnect_paths
        echo "shared folder after the dry run: $([ -e "$HOME/.claude-shared" ] && echo yes || echo no)"
        poolconnect_step "share" pool_share | poolconnect_paths
        echo "main settings: $(readlink "$HOME/.claude/settings.json" | poolconnect_paths)"
        echo "perso skill deck: $(readlink "$HOME/.claude-perso/skills/deck" | poolconnect_paths)"
        echo "perso own skill kept: $([ -d "$HOME/.claude-perso/skills/synced" ] && echo yes || echo no)"
        echo "allow: $(jq -c '.permissions.allow' "$HOME/.claude-shared/settings.json")"
        echo "backups: $(cd "$HOME" && ls -d .claude/settings.json.bak-* .claude-perso/settings.json.bak-* .claude/skills.bak-* | sed -E 's/bak-[0-9]{8}-[0-9]{6}/bak-DATE/' | tr '\n' ' ')"
        echo "credentials kept: $(cat "$HOME/.claude/.credentials.json" "$HOME/.claude-perso/.credentials.json" | tr -d '\n')"
        poolconnect_step "again" pool_share | poolconnect_paths
        poolconnect_step "check" pool_share_check
        rm "$HOME/.claude-perso/settings.json"
        echo '{}' > "$HOME/.claude-perso/settings.json"
        poolconnect_step "own file" pool_share_check | poolconnect_paths
        poolconnect_step "doctor" doctor_claude_shared | poolconnect_paths
        ;;
      share-connect)
        poolconnect_shared_home
        poolconnect_step "no shared folder" pool_connect_start claude pro
        echo "links without the shared folder: $(ls -A "$HOME/.claude-pro" | tr '\n' ' ')"
        pool_share >/dev/null
        poolconnect_step "new account" pool_connect_start claude work
        echo "links with the shared folder: $(cd "$HOME/.claude-work" && ls -A . skills | tr '\n' ' ')"
        echo "credentials: $([ -e "$HOME/.claude-work/.credentials.json" ] && echo yes || echo no)"
        echo '{}' > "$HOME/.claude-pro/.credentials.json"
        pool_connect_finish claude-pro 0
        echo "reconnected account: $(cd "$HOME/.claude-pro" && ls -A . | tr '\n' ' ')"
        ;;
      forget)
        mkdir -p "$HOME/.claude-old" "$HOME/.claude-used" "$HOME/other"
        cmd_config set OMAC_AGENT_POOL "claude:$HOME/.claude-used"
        poolconnect_reload_config
        poolconnect_step "in the pool" pool_forget "$HOME/.claude-used"
        poolconnect_step "not an account folder" pool_forget "$HOME/other"
        poolconnect_step "default folder" pool_forget "$HOME/.claude"
        poolconnect_step "unused" pool_forget "$HOME/.claude-old"
        echo "old folder left: $([ -e "$HOME/.claude-old" ] && echo yes || echo no)"
        ;;
    esac
    rm -rf "$home"
  )
}
