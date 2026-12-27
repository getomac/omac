# shellcheck shell=bash
# omac — The inbox (#1085): `omac inbox post` leaves the user a message that blocks nothing (an info, a finding, a
# result), read when they have time. The message is written by inbox.ts (packages/conversation/core), never by the bash;
# an important one also notifies the phone.

# A file joined to a message (omac inbox post --file, omac report --file): a regular file, of an allowed type, within
# 25 MB; why not on stdout.
attached_file_check() {
  local file="$1" extension allowed size max="${REPORT_FILE_MAX:-25000000}"
  allowed="csv tsv txt md json xml html htm pdf zip gz png jpg jpeg gif webp svg xlsx docx pptx ods odt"
  [ -f "$file" ] || { echo "no such file: $file"; return 1; }
  extension=$(printf '%s' "${file##*.}" | tr 'A-Z' 'a-z')
  case " $allowed " in *" $extension "*) [ "$extension" != "$(basename -- "$file" | tr 'A-Z' 'a-z')" ] || extension="" ;; *) extension="" ;; esac
  [ -n "$extension" ] || { echo "--file takes $allowed: $file"; return 1; }
  size=$(wc -c < "$file" | tr -d ' ')
  [ "$size" -le "$max" ] || { echo "$file is over $max bytes"; return 1; }
}

# omac inbox post --title TITLE [--body-file FILE] [--file FILE]... [--important]
#   The message is attached to the task of the current worktree (its issue, its path, its agent). A question that waits
#   for an answer is not for the inbox: omac report --status blocked.
cmd_inbox_post() {
  local path number check title="" body_file="" important=0 files=() file state json id body
  path=$(project_checkout_of "$PWD") || { echo "omac inbox post: run it from the worktree"; return 2; }
  while [ $# -gt 0 ]; do
    case "$1" in
      --title) [ $# -ge 2 ] || { echo "omac inbox post: --title needs a value"; return 2; }; title="$2"; shift 2 ;;
      --body-file) [ $# -ge 2 ] || { echo "omac inbox post: --body-file needs a value"; return 2; }; body_file="$2"; shift 2 ;;
      --file) [ $# -ge 2 ] || { echo "omac inbox post: --file needs a value"; return 2; }
        file="$2"; shift 2
        check=$(attached_file_check "$file") || { echo "omac inbox post: $check"; return 2; }
        files+=("$file") ;;
      --important) important=1; shift ;;
      -h|--help) echo "usage: omac inbox post --title TITLE [--body-file FILE] [--file FILE]... [--important]"; return 0 ;;
      *) echo "omac inbox post: unknown option: $1"; return 2 ;;
    esac
  done
  [ -n "${title//[[:space:]]/}" ] || { echo "omac inbox post: --title is needed"; return 2; }
  [ -z "$body_file" ] || [ -f "$body_file" ] || { echo "omac inbox post: no such file: $body_file"; return 2; }
  agent_project_load "$(project_realpath "$path")"
  state=$(state_dir)
  json=$(mktemp "${TMPDIR:-/tmp}/omac-inbox.XXXXXX") || return 1
  # shellcheck disable=SC2064
  trap "rm -f '$json'" RETURN
  number=""
  [[ "${PROJECT_BRANCH:-}" =~ ^([0-9]+)- ]] && number="${BASH_REMATCH[1]}"
  INBOX_TITLE="$title" INBOX_BODY_FILE="$body_file" INBOX_IMPORTANT="$important" INBOX_ROOT="$(project_of "${PROJECT_ROOT:-}")" INBOX_PATH="$path" \
    INBOX_NUMBER="$number" INBOX_AUTHOR="${OMAC_AGENT_NAME:-}" \
    core_node -e '
      const fs = require("node:fs");
      const env = process.env;
      process.stdout.write(JSON.stringify({
        authorKind: "task", author: env.INBOX_AUTHOR, root: env.INBOX_ROOT, path: env.INBOX_PATH,
        number: env.INBOX_NUMBER ? Number(env.INBOX_NUMBER) : null, title: env.INBOX_TITLE,
        body: env.INBOX_BODY_FILE ? fs.readFileSync(env.INBOX_BODY_FILE, "utf8") : "",
        important: env.INBOX_IMPORTANT === "1", files: process.argv.slice(1),
      }));' ${files[@]+"${files[@]}"} > "$json" || return 1
  id=$(core_node inbox.ts "$state" post "$json") || return 1
  if [ "$important" = 1 ]; then
    body=""
    [ -z "$body_file" ] || body=$(head -c 300 "$body_file")
    phone_notify inbox "$title" "${body:-$title}" "inbox|$id"
  fi
  echo "Posted to the inbox (#$id)."
}

# ROOT TITLE BODY [important]: a message from omac itself (author omac), attached to the project at ROOT. Wakes no agent;
# an important one notifies the phone too.
inbox_post_omac() {
  local json rc id important="${4:-}"
  json=$(mktemp "${TMPDIR:-/tmp}/omac-inbox.XXXXXX") || return 1
  INBOX_ROOT="$1" INBOX_TITLE="$2" INBOX_BODY="$3" INBOX_IMPORTANT="$important" core_node -e '
    const env = process.env;
    process.stdout.write(JSON.stringify({ authorKind: "omac", author: "omac", root: env.INBOX_ROOT, path: "", number: null, title: env.INBOX_TITLE, body: env.INBOX_BODY, important: env.INBOX_IMPORTANT === "important" }));' > "$json" \
    && id=$(core_node inbox.ts "$(state_dir)" post "$json")
  rc=$?
  rm -f "$json"
  [ "$rc" -eq 0 ] && [ "$important" = important ] && phone_notify inbox "$2" "$3" "inbox|$id"
  return "$rc"
}

# GROUP ROOT WHY ACTION WHERE [STEPS]: omac's own card of To do for a situation that needs the user (user_card, #1900),
# an action for them; a new one told on the desktop and the phone as a card, one that waits already told nothing.
inbox_card() {
  local json out id
  json=$(mktemp "${TMPDIR:-/tmp}/omac-card.XXXXXX") || return 1
  jq -n --arg group "$1" --arg root "$2" --arg why "$3" --arg action "$4" --arg where "$5" --arg steps "${6:-}" \
    '{group: $group, root: $root, why: $why, action: $action, where: $where} + (if $steps == "" then {} else {steps: $steps} end)' > "$json" \
    && out=$(core_node inbox.ts "$(state_dir)" card "$json")
  rm -f "$json"
  case "$out" in new\ *) id="${out#new }" ;; *) return 0 ;; esac
  notify "$3" "$4" "inbox|proposal-$id" proposal
  phone_notify proposal "$3" "$4" "inbox|proposal-$id"
}
OMAC_HOOKS_USER_CARD="${OMAC_HOOKS_USER_CARD:-} inbox_card"

# DIR REASON: agents were refused the Claude account of the folder DIR, signed out (claude_signed_out_tell): a card of
# To do with the command that signs it in again. Its agents are never moved to another account.
inbox_claude_signed_out() {
  local id
  id=$(claude_account_id "$1")
  inbox_card "omac-need@signed-out|$id" "${PROJECT_ROOT:-}" "$(omac_text card.signed_out.why "account=$id")" \
    "$(omac_text card.signed_out.action)" "$(omac_text card.signed_out.where)" "$2"
}
OMAC_HOOKS_CLAUDE_SIGNED_OUT="${OMAC_HOOKS_CLAUDE_SIGNED_OUT:-} inbox_claude_signed_out"

# ROOT FILES: the files of FILES (one per line) the git of the project folder ROOT did not commit, a secret found in them
# (packages/base/lib/projectgit.sh, #1525), said in the inbox.
inbox_folder_secret() {
  local files
  files=$(printf '%s\n' "$2" | sed '/^$/d; s/^/- /')
  inbox_post_omac "$1" "A secret kept out of the project's git" \
    "omac did not commit these files of $(short_path "$1"), a secret was found in them; remove it and they are committed at the next pass:"$'\n'"$files"
}
OMAC_HOOKS_FOLDER_SECRET="${OMAC_HOOKS_FOLDER_SECRET:-} inbox_folder_secret"

# A message in the inbox, once, for each Claude setup-token whose year ends within a month (warnExpiring of the agents
# brick, told by inboxNotify of inbox.ts).
pool_tokens_warn() {
  local tokens
  tokens=$(pool_tokens_json) || return 0
  [ "$tokens" != "[]" ] || return 0
  jq -nc --argjson tokens "$tokens" --argjson now "$(date +%s)" '{tokens: $tokens, now: $now}' \
    | core_node inbox.ts "$(state_dir)" tokens-warn >/dev/null
}
