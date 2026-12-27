# shellcheck shell=bash
# omac — a metier drafted from a few words (#1491): `omac metier draft ROOT IDEA_FILE` has an agent write a metier
# (prompt metier-draft) from the words, or a new version of the one opened, then packages/code/core/metiers.ts
# (draftMetier) keeps of it what the project can give and prints it as JSON for the editor of Settings › Metiers.
# Nothing is written: the editor saves it (writeMetier, saveMetier).

# metiers_node ACTION ARGS…: packages/code/core/metiers.ts given the state folder, where the common metiers
# (STATE/metiers/) and the projects' connectors (omac.db) are (#1517).
metiers_node() {
  OMAC_SERVE_STATE="$(state_dir)" core_node metiers.ts "$@"
}

# The skills installed for the project at ROOT: those of its Claude account, then those of its checkout, one per line.
metier_skills_installed() {
  local root="$1" folder skill
  for folder in "$(skill_dir_for claude "$(project_claude_dir "$root" 2>/dev/null)")" "$root/.claude/skills"; do
    [ -d "$folder" ] || continue
    for skill in "$folder"/*/; do
      [ -f "${skill}SKILL.md" ] || continue
      skill="${skill%/}"
      printf '%s\n' "${skill##*/}"
    done
  done | awk '!seen[$0]++'
}

# One or two of omac's metiers, whole, for the agent to follow their form.
metier_examples() {
  local name
  for name in seo chef-de-projet; do
    [ -f "$OMAC_HOME/metiers/$name.md" ] || continue
    printf '<metier file="%s.md">\n%s\n</metier>\n\n' "$name" "$(cat "$OMAC_HOME/metiers/$name.md")"
  done
}

# metier_draft ROOT IDEA_FILE: the draft as JSON on stdout. IDEA_FILE: {words, current, name} (current: the opened
# metier's Markdown, whose instruction the words are). The agent reads the checkout without changing it, on the Claude
# account of the project's workspace, whose connectors it is told (#1684).
metier_draft() {
  local root="$1" idea_file="$2" folder words current account connectors skills prompt answer rc=0 dir
  words=$(jq -r '.words // ""' "$idea_file") || { echo "The draft's request is not JSON" >&2; return 1; }
  current=$(jq -r '.current // ""' "$idea_file")
  folder=$(mktemp -d "${TMPDIR:-/tmp}/omac-metier.XXXXXX") || return 1
  dir=$(project_run_claude_dir "$root")
  account=$(claude_connectors_dir_json "$dir" 2>/dev/null) || account='{"known":[],"auth":[]}'
  printf '%s\n' "$account" > "$folder/account.json"
  metier_skills_installed "$root" > "$folder/skills"
  connectors=$(jq -r '.known | if length == 0 then "none" else join(", ") end' <<< "$account" 2>/dev/null)
  skills=$(paste -sd, "$folder/skills" | sed 's/,/, /g')
  [ -n "$current" ] || current="none: write it from the words"
  prompt=$(prompt_render metier-draft "words=$words" "current=$current" "connectors=${connectors:-none}" "skills=${skills:-none}" \
    "taken=$(metiers_node list "$root" 2>/dev/null | jq -r '[.metiers[].name] | join(", ")')" \
    "examples=$(metier_examples)" "resources=$(project_resources_block "$root")" "language=$(agent_language)")
  answer=$(cd "$root" && claude_account_env "$dir" && printf '%s\n' "$prompt" \
    | ${OMAC_DRAFT_CMD:-claude -p --model claude-sonnet-5-6 --no-session-persistence --strict-mcp-config --disable-slash-commands --allowedTools Read,Grep,Glob} 2>/dev/null)
  printf '%s\n' "$answer" | metiers_node draft "$root" "$idea_file" "$folder/account.json" "$folder/skills" || rc=$?
  rm -rf "$folder"
  return "$rc"
}

cmd_metier() {
  case "${1:-}" in
    draft)
      [ -d "${2:-}" ] && [ -f "${3:-}" ] || { echo "usage: omac metier draft ROOT IDEA_FILE" >&2; return 2; }
      project_load "$2"
      metier_draft "$PROJECT_ROOT" "$3" ;;
    *) echo "usage: omac metier draft ROOT IDEA_FILE" >&2; return 2 ;;
  esac
}
