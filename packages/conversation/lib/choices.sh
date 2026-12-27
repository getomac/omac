# shellcheck shell=bash
# omac — The choices an agent made without the user (omac report --decided), told together in the morning recap. They are
# written by choices.ts (packages/conversation/core), never by the bash.

# choices_record ROOT TEXT [PATH NUMBER]: the choice kept for the morning recap; the reason on stdout when refused.
choices_record() {
  local json
  json=$(mktemp "${TMPDIR:-/tmp}/omac-choice.XXXXXX") || return 1
  # shellcheck disable=SC2064
  trap "rm -f '$json'" RETURN
  CHOICE_ROOT="$1" CHOICE_TEXT="$2" CHOICE_PATH="${3:-}" CHOICE_NUMBER="${4:-}" core_node -e '
    const env = process.env;
    process.stdout.write(JSON.stringify({ root: env.CHOICE_ROOT, text: env.CHOICE_TEXT, path: env.CHOICE_PATH, number: env.CHOICE_NUMBER ? Number(env.CHOICE_NUMBER) : null }));' > "$json" || return 1
  core_node choices.ts "$(state_dir)" add "$json" 2>&1
}
