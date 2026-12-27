# shellcheck shell=bash
# omac — examples/bot: what the bot adds to the bricks' bash. Its project is a folder (no git, no worktree, no issue),
# loaded by the hook the agents brick calls (OMAC_HOOKS_PROJECT_LOAD); its agent is one `claude -p` on that folder,
# shown in the cockpit as a row of `tasks` whose conversation is the transcript it pinned. Sourced by bin/bot.

# bot_project_load PATH: PROJECT_* for the folder PATH, as the agents brick asks a product to load a project.
bot_project_load() {
  local folder
  folder=$(project_realpath "$1")
  PROJECT_ROOT="$folder"
  PROJECT_PATH="$folder"
  PROJECT_LABEL=$(basename "$folder")
  PROJECT_TITLE="$PROJECT_LABEL"
  PROJECT_BRANCH=""
  PROJECT_WORKTREE=""
  PROJECT_AGENT=claude
}
OMAC_HOOKS_PROJECT_LOAD="${OMAC_HOOKS_PROJECT_LOAD:-} bot_project_load"

# bot_agent_row NAME STATUS: the bot's agent as the cockpit lists an agent, a row of `tasks` for its folder.
bot_agent_row() {
  printf 'path\troot\tbranch\tagent\tstage\tagent_status\ttitle\n%s\t%s\t-\t%s\t%s\t%s\t%s\n' \
    "$PROJECT_PATH" "$PROJECT_ROOT" "$1" "$2" "$2" "$PROJECT_TITLE" | state_put tasks
  return 0
}

# bot_agent FOLDER PROMPT: one agent on FOLDER, told PROMPT, waited for; its transcript pinned for the cockpit's chat.
bot_agent() {
  local folder="${1:-}" prompt="${2:-}" name found rc=0
  [ -d "$folder" ] && [ -n "$prompt" ] || { echo "usage: bot agent FOLDER PROMPT" >&2; return 2; }
  agent_project_load "$folder"
  name=$(project_agent_slug "$PROJECT_LABEL")
  sess_transcript_fresh "$name"
  bot_agent_row "$name" working
  (
    claude_account_env "$(project_claude_dir "$PROJECT_ROOT")"
    cd "$PROJECT_PATH" && claude -p --output-format json --permission-mode dontAsk "$prompt"
  ) || rc=$?
  found=$(transcript_find "$PROJECT_PATH")
  [ -z "${found#*$'\t'}" ] || printf '%s\n' "${found#*$'\t'}" | state_write "$(sess_transcript_file "$name")"
  if [ "$rc" -eq 0 ]; then bot_agent_row "$name" idle; else bot_agent_row "$name" stopped; fi
  return "$rc"
}
