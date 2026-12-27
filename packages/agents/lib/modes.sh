# shellcheck shell=bash
# omac — How an agent starts on an issue: its mode. Sourced by bin/omac.
#
#   prompt     the issue's prompt, nothing else
#   plan       a plan only, to validate before code
#   plan-code  a plan, then the code (Claude: its plan mode)
#   code       straight to the code, then checks
#
# Claude gets modes/<mode>.md after the issue's prompt; Claude plans on
# OMAC_CLAUDE_PLANNER_MODEL, codes a plan-code on OMAC_CLAUDE_CODER_MODEL and
# a code, a prompt or a free session on OMAC_CLAUDE_CODE_MODEL (project_claude_models, packages/code/lib/project.sh),
# set but empty: Claude's default.

modes_of() {
  case "$1" in
    claude|codex) printf '%s\n' plan-code plan code prompt ;;
    *) printf '%s\n' prompt ;;
  esac
}

mode_label() {
  case "$1" in
    plan-code) echo "Plan + code" ;;
    plan) echo "Plan" ;;
    code) echo "Code" ;;
    *) echo "Prompt" ;;
  esac
}

mode_hint() {
  local planner coder code
  planner=$(modes_claude_label planner); coder=$(modes_claude_label coder); code=$(modes_claude_label code)
  case "$1:$2" in
    claude:plan-code)
      if [ -n "$(modes_claude_model planner)$(modes_claude_model coder)" ]; then
        omac_text mode.hint.claude_plan_code_on planner="$planner" coder="$coder"
      else omac_text mode.hint.claude_plan_code
      fi ;;
    claude:plan)
      if [ -n "$(modes_claude_model planner)" ]; then omac_text mode.hint.claude_plan_on model="$planner"
      else omac_text mode.hint.claude_plan
      fi ;;
    claude:code)
      if [ -n "$(modes_claude_model code)" ]; then omac_text mode.hint.code_on model="$code"
      else omac_text mode.hint.code
      fi ;;
    *:plan) omac_text mode.hint.plan ;;
    *:code) omac_text mode.hint.code ;;
    *) omac_text mode.hint.prompt ;;
  esac
}

# An agent's default mode in this project: PROJECT_START_MODE (Settings ›
# Projects › Workflow) when the agent has it, else the one `omac modes default`
# set, else its first. A mode picked at a Start is for that issue only: it does
# not become the default.
mode_get() {
  local set
  if [ -n "${PROJECT_START_MODE:-}" ] && modes_of "$1" | grep -qx "$PROJECT_START_MODE"; then printf '%s' "$PROJECT_START_MODE"; return 0; fi
  set=$(project_kv_get "issue-mode-$1" "")
  if [ -n "$set" ] && modes_of "$1" | grep -qx "$set"; then printf '%s' "$set"; else modes_of "$1" | head -1; fi
}
mode_set() { project_kv_set "issue-mode-$1" "$2"; }

# `omac modes default [AGENT [MODE]]`, from a project or one of its worktrees:
# the default mode of each agent there, or AGENT's set to MODE.
modes_default() {
  local agent="${1:-}" mode="${2:-}" a
  agent_project_load "$(project_root_of "$PWD")"
  if [ -z "$agent" ]; then
    for a in claude; do
      printf '%s\t%s\n' "$a" "$(mode_get "$a")"
    done
    return 0
  fi
  [ -n "$mode" ] || { printf '%s\n' "$(mode_get "$agent")"; return 0; }
  modes_of "$agent" | grep -qx "$mode" \
    || { echo "$agent has no mode '$mode' ($(modes_of "$agent" | paste -sd ' ' -))" >&2; return 1; }
  mode_set "$agent" "$mode"
  echo "$PROJECT_LABEL: $agent starts an issue in $(mode_label "$mode") by default"
  [ -z "${PROJECT_START_MODE:-}" ] || [ "$PROJECT_START_MODE" = "$mode" ] || ! modes_of "$agent" | grep -qx "$PROJECT_START_MODE" \
    || echo "but Settings › Projects › Workflow sets $(mode_label "$PROJECT_START_MODE") for $PROJECT_LABEL, and it wins" >&2
}

# omac's default Claude model of a family ($1: opus or sonnet), the one source of the planner's, the code's and the
# companion's (project_claude_models) and of the coder's.
modes_claude_default() {
  case "$1" in
    opus) printf '%s' claude-opus-5-6 ;;
    sonnet) printf '%s' claude-sonnet-5-6 ;;
  esac
}

# Claude's planner and coder of a plan-code, and its model in code mode:
# OMAC_CLAUDE_*_MODEL, Opus, Sonnet and Opus (modes_claude_default) when unset, nothing
# (Claude's own default) when set but empty.
modes_claude_model() {
  case "$1" in
    planner) printf '%s' "${OMAC_CLAUDE_PLANNER_MODEL-$(modes_claude_default opus)}" ;;
    coder) printf '%s' "${OMAC_CLAUDE_CODER_MODEL-$(modes_claude_default sonnet)}" ;;
    code) printf '%s' "${OMAC_CLAUDE_CODE_MODEL-$(modes_claude_default opus)}" ;;
  esac
}

# What Settings › Agents offers for them, beside Claude's default and any name; the newest of a family first, the
# model an alias of opusplan is pinned to (project_claude_pinned).
modes_claude_models() {
  printf '%s\n' claude-fable-5-1 claude-opus-5-6 claude-sonnet-5-6 claude-opus-5-5 claude-sonnet-5-5 claude-haiku-4-5 fable opus sonnet haiku
}

# A model as said: claude-opus-5-6 is Opus 5.6, sonnet Sonnet, another name itself.
modes_model_label() {
  local name="${1#claude-}" family version
  family=${name%%-*}
  case "$family" in fable|opus|sonnet|haiku) ;; *) printf '%s' "$1"; return 0 ;; esac
  version=$(printf '%s' "${name#"$family"}" | sed -nE 's/^-([0-9]+)-([0-9]+).*/ \1.\2/p')
  printf '%s%s%s' "$(printf '%s' "${family:0:1}" | tr '[:lower:]' '[:upper:]')" "${family:1}" "$version"
}

modes_claude_label() {
  local model; model=$(modes_claude_model "$1")
  if [ -n "$model" ]; then modes_model_label "$model"
  else omac_text mode.claude_default
  fi
}

modes_status() {
  local name
  for name in planner coder code; do printf 'claude_%s\t%s\n' "$name" "$(modes_claude_model "$name")"; done
}

cmd_modes() {
  case "${1:-status}" in
    status) modes_status ;;
    models) modes_claude_models ;;
    default) shift; modes_default "$@" ;;
    *) echo "usage: omac modes [status|models|default [AGENT [MODE]]]" >&2; return 1 ;;
  esac
}
