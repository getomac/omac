# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/models/.
#
#   models/NAME.env          OMAC_CLAUDE_PLANNER_MODEL, OMAC_CLAUDE_CODER_MODEL and
#                            OMAC_CLAUDE_CODE_MODEL
#                            (unset when the file leaves them out) and KEPT (the
#                            mode the worktree's start kept) and TASK_MODEL (the model
#                            its Start chose, kept the same way): Claude's arguments
#                            and environment on an issue's start per mode, on a
#                            start without one (a review), on a resume, then
#                            mode_hint per mode and the companion's model. With PRINT_RUNS:
#                            the models Settings › Agents offers, then the model of a
#                            routine and of an issue's draft. With OMAC_CONCISE_CHAT or
#                            PROJECT_CONCISE_CHAT set: also whether each start,
#                            a resume and an orchestrator get the concise chat prompt.
#                            With RESOURCES (KIND|REF|LABEL;…, a repo's or files' REF a
#                            folder made in the project's): the project's resources in a
#                            task agent's system prompt
# shellcheck disable=SC1090,SC2016,SC2034

concise_flag() {
  local arg previous="" found=no
  for arg in ${PROJECT_AGENT_ARGS[@]+"${PROJECT_AGENT_ARGS[@]}"}; do
    [ "$previous" = --append-system-prompt ] && [ "$arg" = "$(prompt_text concise-chat)" ] && found=yes
    previous="$arg"
  done
  echo "$found"
}

# The project declared in omac.db with RESOURCES, then what a task agent's system prompt says of them (#1467), the
# temporary folder shown as TMP.
models_resources() {
  local dir kind ref label root
  dir=$(mktemp -d); root="$dir/shop"
  mkdir -p "$root/.git"
  while IFS='|' read -r kind ref label; do
    [ -n "$kind" ] || continue
    case "$kind" in repo|files) mkdir -p "$dir/$ref"; [ "$kind" = files ] || mkdir -p "$dir/$ref/.git"; ref="$dir/$ref" ;; esac
    jq -nc --arg kind "$kind" --arg ref "$ref" --arg label "$label" '{kind: $kind, ref: $ref, label: $label}'
  done <<< "${RESOURCES//;/$'\n'}" | MODELS_STATE="$(state_dir)" MODELS_ROOT="$root" node --input-type=module -e "
    import fs from 'node:fs';
    import { openDatabase } from '$OMAC_HOME/packages/base/core/db.ts';
    import { saveProject } from '$OMAC_HOME/packages/base/core/projectSettings.ts';
    import { addResource } from '$OMAC_HOME/packages/base/core/projectResources.ts';
    const db = openDatabase(process.env.MODELS_STATE + '/omac.db');
    const root = process.env.MODELS_ROOT;
    saveProject(db, { label: 'shop', root });
    for (const line of fs.readFileSync(0, 'utf8').split('\\n').filter(Boolean)) addResource(db, { root, ...JSON.parse(line) });"
  PROJECT_ROOT="$root" PROJECT_PATH="$root-wt/7-x" PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
  local arg previous=""
  for arg in "${PROJECT_AGENT_ARGS[@]}"; do
    [ "$previous" != --append-system-prompt ] || { echo "task system prompt:"; printf '%s\n' "$arg" | sed "s|$dir|TMP|g"; }
    previous="$arg"
  done
  rm -rf "$dir"
}

# The model of the runs of claude -p that name none: a routine's, then an issue's draft (a fake claude says its --model).
models_print_runs() {
  local dir; dir=$(mktemp -d)
  printf '#!/bin/sh\ncat > /dev/null\necho "$*" | grep -o -e "--model [^ ]*" || echo "no --model"\n' > "$dir/claude"; chmod +x "$dir/claude"
  (
    PATH="$dir:$PATH"; PROJECT_ROOT="$dir"
    unset OMAC_ROUTINE_CMD OMAC_DRAFT_CMD
    project_run_claude_dir() { :; }
    github_repo() { echo me/shop; }
    notify() { :; }
    printf 'routine without a model: '; routine_command "$dir" "" < /dev/null
    printf 'routine on haiku: '; routine_command "$dir" haiku < /dev/null
    printf 'issue draft: '; cat "$(issue_draft "an idea")"
  )
  rm -rf "$dir"
}

run_models() {
  (
    unset OMAC_ORCHESTRATOR_MODEL OMAC_CLAUDE_PLANNER_MODEL OMAC_CLAUDE_CODER_MODEL OMAC_CLAUDE_CODE_MODEL OMAC_CLAUDE_EFFORT OMAC_CLAUDE_SUBAGENT_MODEL OMAC_ORCHESTRATOR_EFFORT OMAC_ORCHESTRATOR_SUBAGENT_MODEL OMAC_CONCISE_CHAT PROJECT_CONCISE_CHAT
    KEPT="" TASK_MODEL=""
    . "$1"
    XDG_STATE_HOME=$(mktemp -d); PROJECT_PATH=/work/project PROJECT_TITLE=project
    export XDG_STATE_HOME
    project_claude_model_set "$TASK_MODEL"
    local flow mode
    for flow in plan-code plan code prompt ""; do
      PROJECT_AGENT_FLOW="$flow" project_agent_args claude prompt PROMPT
      printf 'start %s:' "${flow:-(none)}"; printf ' [%s]' ${PROJECT_AGENT_ARGS[@]+"${PROJECT_AGENT_ARGS[@]}"}
      printf ' env:'; printf ' %s' ${PROJECT_AGENT_ENV[@]+"${PROJECT_AGENT_ENV[@]}"}; echo
    done
    project_claude_flow_set "$KEPT"
    project_agent_args claude resume
    printf 'resume %s:' "${KEPT:-(none)}"; printf ' [%s]' ${PROJECT_AGENT_ARGS[@]+"${PROJECT_AGENT_ARGS[@]}"}
    printf ' env:'; printf ' %s' ${PROJECT_AGENT_ENV[@]+"${PROJECT_AGENT_ENV[@]}"}; echo
    for mode in plan-code plan code prompt; do printf 'hint %s: %s\n' "$mode" "$(mode_hint claude "$mode")"; done
    PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_FLOW="" project_agent_args claude prompt PROMPT
    printf 'orchestrator:'; printf ' %s' "${PROJECT_AGENT_ARGS[@]}" | grep -oE ' --model [^ ]+' | tr -d '\n'; echo
    [ -z "${PRINT_RUNS:-}" ] || { printf 'offered: %s\n' "$(modes_claude_models | paste -sd ' ' -)"; models_print_runs; }
    if [ -n "${TASK_MCP:-}" ]; then
      proof_chrome() { return 1; }
      PROJECT_ROOT=/work/project PROJECT_PATH=/work/project-wt/12-x PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
      printf 'task agent in a worktree:'; printf ' %s' "${PROJECT_AGENT_ARGS[@]}" | grep -oE ' --(mcp-config|allowedTools)=[^ ]*' | sed "s|$OMAC_HOME|OMAC_HOME|" | tr -d '\n'; echo
      PROJECT_ROOT=/work/project PROJECT_PATH=/work/project PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
      printf 'agent in the main checkout:'; printf ' %s' "${PROJECT_AGENT_ARGS[@]}" | grep -oE ' --(mcp-config|allowedTools)=[^ ]*' | tr -d '\n'; echo
      proof_chrome() { printf '/usr/bin/chromium'; }
      PROJECT_ROOT=/work/project PROJECT_PATH=/work/project-wt/12-x PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
      printf 'task agent with a browser:'; printf ' %s' "${PROJECT_AGENT_ARGS[@]}" | grep -oE ' --(mcp-config|allowedTools)=[^ ]*' | sed "s|$OMAC_HOME|OMAC_HOME|g; s|$XDG_STATE_HOME|STATE|g" | tr -d '\n'; echo
      sess_free() { true; }
      PROJECT_ROOT=/work/project PROJECT_PATH=/work/project-wt/free-1 PROJECT_AGENT_FLOW=prompt project_agent_args claude prompt PROMPT
      printf 'free session with a browser:'; printf ' %s' "${PROJECT_AGENT_ARGS[@]}" | grep -oE ' --(mcp-config|allowedTools)=[^ ]*' | sed "s|$OMAC_HOME|OMAC_HOME|g; s|$XDG_STATE_HOME|STATE|g" | tr -d '\n'; echo
      unset -f proof_chrome sess_free
    fi
    local flag
    if [ -n "${OMAC_CONCISE_CHAT:-}${PROJECT_CONCISE_CHAT:-}" ]; then
      for flow in plan-code plan code prompt ""; do
        PROJECT_AGENT_FLOW="$flow" project_agent_args claude prompt PROMPT
        printf 'concise start %s: %s\n' "${flow:-(none)}" "$(concise_flag)"
      done
      project_claude_flow_set code; project_agent_args claude resume
      printf 'concise resume code: %s\n' "$(concise_flag)"
      PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
      printf 'concise orchestrator: %s\n' "$(concise_flag)"
    fi
    [ -z "${RESOURCES:-}" ] || models_resources
    if [ -n "${LANGUAGE:-}" ]; then
      omac_lang() { echo "$LANGUAGE"; }
      agent_language() { echo French; }
      language_flag() { case " ${PROJECT_AGENT_ARGS[*]-} " in *"--append-system-prompt "*French*) echo yes ;; *) echo no ;; esac; }
      for flow in prompt code; do
        PROJECT_AGENT_FLOW="$flow" project_agent_args claude prompt PROMPT
        printf 'language start %s: %s\n' "$flow" "$(language_flag)"
      done
      project_claude_flow_set code; project_agent_args claude resume
      printf 'language resume code: %s\n' "$(language_flag)"
      PROJECT_AGENT_ORCHESTRATOR=1 PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
      printf 'language orchestrator (its brief has it): %s\n' "$(language_flag)"
      LANGUAGE=en PROJECT_AGENT_FLOW=code project_agent_args claude prompt PROMPT
      printf 'language in English: %s\n' "$(language_flag)"
    fi
    local agent contract heading
    for agent in claude; do
      for mode in plan-code plan code prompt; do
        contract=$(issue_mode_contract "$agent" "$mode")
        heading=$(awk '/^## / { print; exit }' <<< "$contract")
        printf 'contract %s %s: %s | asks-plan-approval:' "$agent" "$mode" "${heading:--}"
        case "$contract" in *ExitPlanMode*) echo yes ;; *) echo no ;; esac
      done
    done
    rm -rf "$XDG_STATE_HOME"
  )
}
