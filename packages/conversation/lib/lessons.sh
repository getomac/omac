# shellcheck shell=bash
# omac — The lessons of a project (#1131): one-sentence lessons the agents propose (omac report --lesson, the MCP tool
# lesson_propose), the user accepts in the inbox, and every agent of the project then gets in its brief. They are written by
# lessons.ts (packages/conversation/core), never by the bash; a lesson never leaves its project.

lessons_state_dir() { state_dir; }

# lessons_propose ROOT TEXT SOURCE [PATH NUMBER]: a proposal for the inbox; nothing is printed for a duplicate, the reason on stdout when refused.
lessons_propose() { lessons_call propose "$@"; }

# lessons_check ROOT TEXT SOURCE: the lesson checked as a proposal is, nothing written (a worker's, sent with its report); the reason on stdout when refused.
lessons_check() { lessons_call check "$@"; }

lessons_call() {
  local action="$1" json
  shift
  json=$(mktemp "${TMPDIR:-/tmp}/omac-lesson.XXXXXX") || return 1
  # shellcheck disable=SC2064
  trap "rm -f '$json'" RETURN
  LESSON_ROOT="$1" LESSON_TEXT="$2" LESSON_SOURCE="$3" LESSON_PATH="${4:-}" LESSON_NUMBER="${5:-}" core_node -e '
    const env = process.env;
    process.stdout.write(JSON.stringify({ root: env.LESSON_ROOT, text: env.LESSON_TEXT, source: env.LESSON_SOURCE, path: env.LESSON_PATH, number: env.LESSON_NUMBER ? Number(env.LESSON_NUMBER) : null }));' > "$json" || return 1
  core_node lessons.ts "$(lessons_state_dir)" "$action" "$json" 2>&1
}

# lessons_block ROOT: the lessons prompt filled with the active lessons of ROOT for every agent (scope '', never the triage's,
# #1508), within the Core's budget (DEFAULT_MAX_BYTES); nothing when there is none.
lessons_block() {
  local lessons
  lessons=$(core_node lessons.ts "$(lessons_state_dir)" inject "$1" 2>/dev/null) || return 0
  [ -n "$lessons" ] || return 0
  printf '\n%s\n' "$(prompt_render lessons "lessons=$lessons")"
}

# omac lessons list [ROOT]: the lessons of the project (the current one by default): id, state, injections, last injection, text.
cmd_lessons() {
  local root
  case "${1:-}" in
    list) shift
      root="${1:-}"
      if [ -z "$root" ]; then
        root=$(git -C "$PWD" rev-parse --show-toplevel 2>/dev/null) || { echo "omac lessons list: run it from a project"; return 2; }
        agent_project_load "$(project_realpath "$root")"
        root="$PROJECT_ROOT"
      fi
      core_node lessons.ts "$(lessons_state_dir)" list "$root" ;;
    *) echo "usage: omac lessons list [ROOT]"; return 2 ;;
  esac
}
