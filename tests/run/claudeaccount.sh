# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/claudeaccount/.
#
#   claudeaccount/NAME.env   ACCOUNT (none|ready|unsigned|expired|missing: the project's PROJECT_CLAUDE_CONFIG_DIR
#                            and what is in that folder): the command tmux_agent_start types for Claude
#                            (its stream-json bridge) per start mode, or why it refuses and what the user is told
#                            (once per account), whether claude_account_ready lets it, the pool's ready ids and
#                            where `next` moves a task off the default account, then the keychain service of that folder
#   claudeaccount/connector-check.env (CONNECTORS=1): whether Gmail is connected, as claude_connector_check reads each answer
#                            of `claude mcp list` (#1896), several at once (#2102), and the list it keeps for the agents
# shellcheck disable=SC1090,SC2016,SC2034

claudeaccount_connectors() {
  local home answer
  home=$(mktemp -d)
  HOME="$home"; XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
  mkdir -p "$(dirname "$(claude_connectors_file "")")"
  claude() { printf '%b' "$answer"; [ -n "$answer" ]; }
  qa_timed() { shift; "$@"; }
  while IFS= read -r answer; do
    printf 'claude.ai Docs\n' > "$(claude_connectors_file "")"
    echo "${answer:-(no answer)}"
    echo "  $(claude_connector_check "" Gmail || echo unknown), kept: $(paste -sd, - < "$(claude_connectors_file "")")"
  done <<'ANSWERS'
claude.ai Slack: https://slack.example - ✓ Connected\nclaude.ai Gmail: https://gmail.example - ✓ Connected
claude.ai Gmail: https://gmail.example - ! Needs authentication
claude.ai Slack: https://slack.example - ✓ Connected
No MCP servers configured. Use `claude mcp add` to add a server.
claude.ai Gmail: https://gmail.example - ✗ Failed to connect

ANSWERS
  answer='claude.ai Linear: https://linear.example - ✓ Connected\nclaude.ai Atlassian Rovo: https://jira.example - ✓ Connected\nclaude.ai Notion: https://notion.example - ✗ Failed to connect\nLinear: https://other.example - ✓ Connected'
  echo "several at once, asked once"
  claude_connectors_check "" Linear Atlassian Jira Notion | sed 's/^/  /'
  answer='claude.ai Atlassian: https://old.example - ! Needs authentication\nclaude.ai Atlassian Rovo: https://jira.example - ✓ Connected\nclaude.ai Linear: https://linear.example - ! Needs authentication'
  claude_connectors_check "" Linear Atlassian | sed 's/^/  /'
  answer=''
  claude_connectors_check "" Linear Notion || echo "  no answer: none is said connected"
  rm -rf "$home"
}

run_claudeaccount() {
  (
    ACCOUNT=none CALLER="" CONNECTORS=""
    . "$1"
    if [ -n "$CONNECTORS" ]; then claudeaccount_connectors; return; fi
    local home mode entries
    home=$(mktemp -d)
    HOME="$home"; XDG_STATE_HOME="$home/state"; PROJECT_PATH=/work/project PROJECT_TITLE=project PROJECT_AGENT=claude PROJECT_AGENT_FLOW=""
    export HOME XDG_STATE_HOME
    unset CLAUDE_CONFIG_DIR OMAC_CLAUDE_PLANNER_MODEL OMAC_CLAUDE_CODER_MODEL OMAC_CLAUDE_CODE_MODEL
    on_linux() { return 0; }
    notify() { echo "notify: $2"; }
    OMAC_HOOKS_CLAUDE_SIGNED_OUT="told"
    told() { echo "told: $(claude_account_id "$1")"; }
    claude_accounts() { printf 'claude\t\nclaude-perso\t%s\n' "$home/.claude-perso"; }
    project_agents() { echo claude; }
    usage_records() { :; }
    tmx() { :; }
    tmux_run() { echo "typed: $2"; }
    agents_slice_wrap() { :; }
    sess_claude_hooks() { echo /hooks.json; }
    stream_unready_reason() { :; }
    case "$ACCOUNT" in
      none) PROJECT_CLAUDE_CONFIG_DIR="" ;;
      ready) PROJECT_CLAUDE_CONFIG_DIR="$home/.claude-perso"; mkdir -p "$home/.claude-perso"
             echo '{"claudeAiOauth":{"accessToken":"a","refreshToken":"r","expiresAt":1000}}' > "$home/.claude-perso/.credentials.json" ;;
      expired) PROJECT_CLAUDE_CONFIG_DIR="$home/.claude-perso"; mkdir -p "$home/.claude-perso"
             echo '{"claudeAiOauth":{"accessToken":"a","expiresAt":1000}}' > "$home/.claude-perso/.credentials.json" ;;
      unsigned) PROJECT_CLAUDE_CONFIG_DIR="$home/.claude-perso"; mkdir -p "$home/.claude-perso" ;;
      missing) PROJECT_CLAUDE_CONFIG_DIR="$home/.claude-perso" ;;
    esac
    [ "$CALLER" = agent ] && export CLAUDE_CONFIG_DIR="$home/.claude-perso" OMAC_CLAUDE_DEFAULT_DIR="$home/.claude"
    PROJECT_CLAUDE_CONFIG_DIR=$(claude_dir_clean "$PROJECT_CLAUDE_CONFIG_DIR")
    PROJECT_AGENT_PROMPT="$home/prompt"; echo task > "$PROJECT_AGENT_PROMPT"
    for mode in prompt resume; do
      PROJECT_AGENT_MODE="$mode"
      printf '%s: ' "$mode"; tmux_agent_start session | sed "s|$home|~|g; s|$OMAC_HOME|OMAC_HOME|g"
      echo "returned ${PIPESTATUS[0]}"
    done
    if claude_account_ready "$PROJECT_CLAUDE_CONFIG_DIR" >/dev/null; then echo "ready: yes"; else echo "ready: no"; fi
    if [ -n "$PROJECT_CLAUDE_CONFIG_DIR" ]; then
      entries=$(jq -nc --arg dir "$PROJECT_CLAUDE_CONFIG_DIR" '[{agent: "claude", dir: "", id: "claude", active: true}, {agent: "claude", dir: $dir, id: "claude-perso", active: true}]')
      echo "pool ready: $(pool_ready "$entries")"
      echo "next: $(pool_call next "$(pool_input "$entries" "$(pool_ready "$entries")" | jq -c '. + {current: "claude", limited: true}')" | jq -c '{state, id: .entry.id}')"
    fi
    echo "folder: $(claude_dir_clean '~/.claude-perso/' | sed "s|$home|~|")"
    echo "keychain: $(claude_keychain_service /home/user/.claude-perso)"
    echo "default keychain: $(claude_keychain_service "$(claude_dir_clean "$home/.claude")")"
    rm -rf "$home"
  ) 2>&1
}
