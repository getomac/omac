# shellcheck shell=bash
# omac — the bot (#1468): a project's companion given a metier (PROJECT_BOT_METIER, metiers/<name>.md). Its brief gets the
# metier's block (prompt bot), the project gets the metier's routines once, its routines run with the metier, and each
# report a routine leaves in the inbox is held for the companion too. Sourced by bin/omac.

# bot_metier ROOT: the bot's metier as `metiers.ts show` prints it; nothing for a project without a bot; fails with the
# registry's error when the metier is not found.
bot_metier() {
  [ -n "${PROJECT_BOT_METIER:-}" ] || return 0
  metiers_node show "$1" "$PROJECT_BOT_METIER"
}

# OMAC_HOOKS_AGENT_CONNECTORS ROOT (project_connector_settings, packages/agents/lib/accounts.sh): a task's agent gets the
# claude.ai connectors of the metier code (#1490), with those the project adds or removes (#1517); on a worker,
# those the VPS read (PROJECT_TASK_CONNECTORS, worker_project_settings, - for none).
metier_task_connectors() {
  if [ -n "${PROJECT_TASK_CONNECTORS:-}" ]; then printf '%s\n' "$PROJECT_TASK_CONNECTORS"; return 0; fi
  metiers_node connectors "$1" code 2>/dev/null
}
OMAC_HOOKS_AGENT_CONNECTORS="${OMAC_HOOKS_AGENT_CONNECTORS:-} metier_task_connectors"

# OMAC_HOOKS_COMPANION_CONNECTORS ROOT (sess_claude_hooks): a bot's companion gets the claude.ai connectors of its metier;
# fails for another session, or when the metier cannot be read (the companion keeps them all).
bot_companion_connectors() {
  [ -n "${PROJECT_BOT_METIER:-}" ] && [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ] || return 1
  metiers_node connectors "$1" "$PROJECT_BOT_METIER" 2>/dev/null
}
OMAC_HOOKS_COMPANION_CONNECTORS="${OMAC_HOOKS_COMPANION_CONNECTORS:-} bot_companion_connectors"

# bot_brief JSON: the metier's block of the bot's brief and of its routines' prompt (prompt bot), then what its user
# hands to omac (#2100) and the clients they named in the guided first start, if any (#1896: the triage knows by its messages
# one without a Gmail label).
bot_brief() {
  local list='if length == 0 then "none" else join(", ") end' clients
  prompt_render bot "name=$(jq -r .name <<< "$1")" "metier=$(jq -r .prompt <<< "$1")" \
    "connectors=$(jq -r ".connectors | $list" <<< "$1")"
  clients=$(jq -r '.clients // ""' <<< "$1")
  [ -z "$clients" ] || printf '\n%s\n' "$clients"
}

# bot_companion_brief: for orchestrator_brief, the metier's block of the companion of the loaded project when it is a
# bot, its error when its metier is not found. The metier's routines are kept for the project the first time the
# companion is briefed on this metier (kv bot-routines), those of its triage block the first time it has one (kv
# bot-triage, #1503): one the user removed is not put back. The preferences of its triage block (and of the metier's copy
# in the project) are proposed as lessons of the triage whenever they changed (kv bot-triage-preferences, #1508): one
# already proposed, refused or active is not proposed again.
bot_companion_brief() {
  local json seeded key
  [ -n "${PROJECT_BOT_METIER:-}" ] || return 0
  json=$(bot_metier "$PROJECT_ROOT" 2>&1) || { printf '## Your metier\n\nYour metier %s could not be read: %s\n' "$PROJECT_BOT_METIER" "$json"; return 0; }
  if [ "$(project_kv_get bot-routines "")" != "$PROJECT_BOT_METIER" ] \
    && core_node metiers.ts seed "$(state_dir)" "$PROJECT_ROOT" "$PROJECT_BOT_METIER" >/dev/null; then
    project_kv_set bot-routines "$PROJECT_BOT_METIER"
  fi
  if [ "$(project_kv_get bot-triage "")" != "$PROJECT_BOT_METIER" ] && [ "$(jq -r 'has("triage")' <<< "$json")" = true ] \
    && core_node metiers.ts seed-triage "$(state_dir)" "$PROJECT_ROOT" "$PROJECT_BOT_METIER" >/dev/null; then
    project_kv_set bot-triage "$PROJECT_BOT_METIER"
  fi
  if [ "$(jq -r 'has("triage")' <<< "$json")" = true ]; then
    seeded=$(core_node metiers.ts seed-preferences "$(state_dir)" "$PROJECT_ROOT" "$PROJECT_BOT_METIER" "$(project_kv_get bot-triage-preferences "")" 2>/dev/null) \
      && key=$(jq -r '.key // empty' <<< "$seeded") && [ -n "$key" ] && project_kv_set bot-triage-preferences "$key"
  fi
  bot_brief "$json"
}

# OMAC_HOOKS_ROUTINE_AGENT ROOT HANDLER [chain] (routine_run, packages/conversation/lib/routine.sh): a routine of a bot's project
# runs with the metier's block before its prompt (ROUTINE_BRIEF), the metier's connectors (ROUTINE_CONNECTORS) and its
# model when the routine names none (ROUTINE_MODEL). When the metier has a triage block (#1503), a routine of the triage
# (HANDLER triage or triage-prepare) may call only the tools of its sources (ROUTINE_TOOLS), runs with the block's model
# or prepare_model, and its brief lists the sources and their queries; another routine's brief gets the items the triage
# kept in the last day. A chain (third argument, #1582) gets the triage's model alone: its source cards read the sources.
# Fails, the reason in ROUTINE_BRIEF, when the metier is not found. A routine of a project without a bot gets the
# connectors of the project's tasks (metier_task_connectors).
bot_routine_agent() {
  local json triage model
  [ -n "${PROJECT_BOT_METIER:-}" ] || { ROUTINE_CONNECTORS=$(metier_task_connectors "$1" | paste -sd ' ' -); [ "$ROUTINE_CONNECTORS" != - ] || ROUTINE_CONNECTORS=""; return 0; }
  json=$(bot_metier "$1" 2>&1) || { ROUTINE_BRIEF="the bot's metier: $(printf '%s\n' "$json" | grep -v '^[[:space:]]*$' | tail -n 1)"; return 1; }
  ROUTINE_BRIEF=$(bot_brief "$json")
  ROUTINE_MODEL=$(jq -r '.model // ""' <<< "$json")
  ROUTINE_CONNECTORS=$(jq -r '.connectors | join(" ")' <<< "$json")
  [ "$(jq -r 'has("triage")' <<< "$json")" = true ] || return 0
  triage=$(metiers_node triage-agent "$1" "$PROJECT_BOT_METIER" "${2:-}" ${3:+"$3"} 2>&1) || { ROUTINE_BRIEF="the bot's triage: $(printf '%s\n' "$triage" | tail -n 1)"; return 1; }
  [ -n "$triage" ] || return 0
  ROUTINE_TOOLS=$(jq -r '.tools' <<< "$triage")
  model=$(jq -r '.model' <<< "$triage")
  [ -z "$model" ] || ROUTINE_MODEL="$model"
  ROUTINE_BRIEF="$ROUTINE_BRIEF"$'\n\n'"$(jq -r '.brief' <<< "$triage")"
}
OMAC_HOOKS_ROUTINE_AGENT="${OMAC_HOOKS_ROUTINE_AGENT:-} bot_routine_agent"

# OMAC_HOOKS_ROUTINE_REPORTED ROOT NAME REPORT HANDLER: the report of a bot's routine held for its companion (it goes once
# its turn ends, prompt bot-routine-report), a companion put to sleep woken for it; one paused by hand is not. The triage
# poll's report is its JSON for triage_put, not news: the companion hears of it through the decisions prepared.
bot_routine_reported() {
  local file
  [ -n "${PROJECT_BOT_METIER:-}" ] && [ -n "$3" ] && [ "${4:-}" != triage ] || return 0
  file=$(mktemp "${TMPDIR:-/tmp}/omac-bot.XXXXXX") || return 1
  printf '[omac] %s\n' "$(prompt_render bot-routine-report "name=$2" "report=$3")" > "$file"
  core_node held.ts "$(state_dir)" hold "$1" "$file"
  rm -f "$file"
  orchestrator_wake_asleep "$1" || true
}
OMAC_HOOKS_ROUTINE_REPORTED="${OMAC_HOOKS_ROUTINE_REPORTED:-} bot_routine_reported"
