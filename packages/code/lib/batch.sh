# shellcheck shell=bash
# omac — the batch of tasks (#1251, docs/BATCH.md § 2): an ordered list of issues one worktree works through, one fresh
# session and one commit per issue, one PR at the end. The Core decides (packages/code/core/batches.ts, flows batch-start and
# batch-advance); here the bash carries out: the brief of one item, its work set aside, the fresh session, `omac batch`.

# batch_core COMMAND ROOT NUMBER ARGS…: packages/code/core/batches.ts on this machine's omac.db.
batch_core() {
  local database
  database=$(state_file omac.db)
  [ -f "$database" ] || return 1
  core_node "$OMAC_HOME/packages/code/core/batches.ts" "$(dirname "$database")" "$@"
}

# The number of the batch item `doing` in the worktree PATH (the domain `batches` of omac.db), nothing outside a batch.
batch_doing_item() {
  state_rows batches | awk -F'\t' -v path="$1" '$8 == path && $5 == "doing" { print $2; exit }'
}

# The progress of the batch of NUMBER of ROOT for a brief, one line per item: its state, and for a done item the title of
# its commit and what its agent reported; the user's answer to the item ITEM when it is taken up again.
batch_progress() {
  local root="$1" number="$2" item="$3" path="${4:-}" facts line head
  facts=$(batch_core brief-facts "$root" "$number") || return 1
  jq -r --arg item "$item" '.items[] | "- #\(.number): \(if .number == $item then "this session" else .state end)"
    + (if .waiting != [] then " (waits for #" + (.waiting | join(", #")) + ")" else "" end)
    + (if .state == "done" and .summary != "" then " — " + (.summary | gsub("\\s+"; " ")) else "" end)
    + (if .head != "" then "\t" + .head else "" end)' <<< "$facts" \
  | while IFS=$'\t' read -r line head; do
      if [ -n "$head" ] && [ -n "$path" ]; then printf '%s (commit: %s)\n' "$line" "$(git -C "$path" log -1 --format=%s "$head" 2>/dev/null)"
      else printf '%s\n' "$line"; fi
    done
  jq -r --arg item "$item" '.items[] | select(.number == $item and .answer != "") | "\nThe user answered the question this issue was blocked on: \(.answer | gsub("\\s+"; " "))"' <<< "$facts"
}

# The block of the brief of item ITEM of the batch of NUMBER (prompts/batch-item.md).
batch_item_block() {
  local root="$1" number="$2" item="$3" path="${4:-}" facts position total
  facts=$(batch_core brief-facts "$root" "$number") || return 1
  total=$(jq '.items | length' <<< "$facts")
  position=$(jq --arg item "$item" '[.items[].number] | index($item) + 1' <<< "$facts")
  printf '%s\n' "$(prompt_render batch-item "number=$item" "position=$position" "total=$total" "progress=$(batch_progress "$root" "$number" "$item" "$path")")"
}

# batch_brief ROOT PATH N: the brief of item N of the batch worked on in PATH, written to a prompt file of its own (printed):
# the issue N alone, the batch's progress, the worktree's environment, the code mode and the report.
batch_brief() {
  local root="$1" path="$2" number="$3" file agent env
  project_load "$path" >/dev/null 2>&1 || { echo "no project at $path"; return 1; }
  [ "$PROJECT_ROOT" = "$root" ] || { echo "$path is not a worktree of $root"; return 1; }
  agent=$(project_agent_get); env=$(project_env_get)
  file=$(OMAC_BATCH_ITEM="$number" issue_prompt "$number" "$(issue_title "$number")" "$PROJECT_BRANCH" "$path") || { echo "could not read issue #$number"; return 1; }
  {
    issue_worktree_context "$env" "$agent"
    issue_mode_contract "$agent" code ""
    proof_report_ask
  } >> "$file"
  printf '%s' "$file"
}

# batch_brief_remote ROOT N BRANCH: the brief of item N of the batch a worker runs on BRANCH (#1256), made from ROOT's checkout
# here, as issue-branch makes a worker's (the issue N alone, the batch's progress, the code mode, the report), written to a
# prompt file of its own (printed).
batch_brief_remote() {
  local root="$1" number="$2" branch="$3" file
  project_load "$root" >/dev/null 2>&1 || { echo "no project at $root"; return 1; }
  file=$(OMAC_BATCH_ITEM="$number" issue_prompt "$number" "$(issue_title "$number")" "$branch") || { echo "could not read issue #$number"; return 1; }
  { issue_mode_contract claude code ""; env_proof_block "$root" "${OMAC_START_MACHINE:-}"; proof_report_ask; } >> "$file"
  printf '%s' "$file"
}

# batch_wip_save PATH N: the work item N left in PATH (tracked or not, never what git ignores) kept in refs/omac/batch/N,
# never on the shared stash, then the tree made clean for the next item. Prints the commit kept, nothing when the tree was clean.
batch_wip_save() {
  local path="$1" number="$2" tree commit
  git -C "$path" add -A || return 1
  tree=$(git -C "$path" write-tree) || return 1
  [ "$tree" != "$(git -C "$path" rev-parse 'HEAD^{tree}')" ] || { git -C "$path" reset -q; return 0; }
  commit=$(git -C "$path" -c user.name=omac -c user.email=omac@localhost commit-tree "$tree" -p HEAD -m "omac: the work of #$number set aside") || return 1
  git -C "$path" update-ref "refs/omac/batch/$number" "$commit" || return 1
  git -C "$path" reset -q --hard HEAD && git -C "$path" clean -fdq || return 1
  printf '%s' "$commit"
}

# batch_wip_restore PATH N: the work of item N set aside put back in PATH, uncommitted. BATCH_WIP_CONFLICTS lists the files
# it conflicts on (left with their markers, the ref kept); the ref is dropped once restored cleanly. 2 without work set aside.
batch_wip_restore() {
  local path="$1" number="$2" ref="refs/omac/batch/$2"
  BATCH_WIP_CONFLICTS=""
  git -C "$path" rev-parse -q --verify "$ref" >/dev/null || return 2
  if ! git -C "$path" cherry-pick --no-commit "$ref" >/dev/null 2>&1; then
    BATCH_WIP_CONFLICTS=$(git -C "$path" diff --name-only --diff-filter=U)
    [ -n "$BATCH_WIP_CONFLICTS" ] || return 1
    git -C "$path" cherry-pick --quit 2>/dev/null
  fi
  git -C "$path" reset -q
  [ -n "$BATCH_WIP_CONFLICTS" ] || git -C "$path" update-ref -d "$ref"
}

# agent_fresh PATH PROMPT_FILE: the agent of PATH stopped and started again in the same session on PROMPT_FILE alone, a
# conversation of its own (the sequence of agent_switch, without its refusal of the same agent).
agent_fresh() {
  local path="$1" file="$2" s i
  project_load "$path" >/dev/null 2>&1 || { echo "no project at $path"; return 1; }
  s=$(tmux_find "$PROJECT_PATH") || { echo "No tmux session for $PROJECT_TITLE"; return 1; }
  prim_agent_stop "$s" >/dev/null 2>&1
  for i in 1 2 3 4 5 6 7 8 9 10; do orchestrator_tmux_free "$s" && break; sleep 0.5; done
  rm -f "$(sess_ask_file "$s")" "$(stream_dir "$s")/ask" "$(stream_fallen_file "$s")"
  PROJECT_AGENT=$(project_agent_get); PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"; PROJECT_AGENT_FLOW=code
  tmux_agent_start "$s" || { echo "the agent of $PROJECT_TITLE did not start"; return 1; }
  printf '%s' "$s"
}

# omac batch review PATH on|off: whether the batch worked on in PATH has its single PR reviewed, QA'd and merged by the loop
# (the batch-review kv, read by batch-enroll when the PR opens).
batch_review_set() {
  local path="$1" mode="${2:-}"
  case "$mode" in on|off) ;; *) echo "usage: omac batch review PATH on|off" >&2; return 1 ;; esac
  [ -d "$path" ] || { echo "no checkout at $path" >&2; return 1; }
  ( project_load "$(project_realpath "$path")" && project_kv_set batch-review "$mode" ) || return 1
  echo "Batch review $mode for $path"
}

# omac batch item ROOT PRIMARY N skip|retry|answer [VALUE]: what the user does to item N of the batch of PRIMARY (verb
# batch-item of the Core), with no session of an agent; what the Core did, or why it refused.
batch_item_act() {
  local root="${1:-}" primary="${2:-}" number="${3:-}" op="${4:-}" value="${5:-}" body
  case "$primary$number" in ''|*[!0-9]*) echo "usage: omac batch item ROOT PRIMARY N skip|retry|answer [VALUE]" >&2; return 1 ;; esac
  case "$op" in skip|retry|answer) ;; *) echo "usage: omac batch item ROOT PRIMARY N skip|retry|answer [VALUE]" >&2; return 1 ;; esac
  body=$(jq -nc --arg root "$(project_realpath "$root")" --arg primary "$primary" --arg number "$number" --arg op "$op" --arg value "$value" \
    '{verb: "batch-item", args: ([$root, $primary, $number, $op] + (if $value == "" then [] else [$value] end))}')
  serve_act_wait "$body" "#$number of the batch of #$primary" "${BATCH_WAIT:-240}"
}

# omac batch ROOT N1 N2 … [--after N:M]… [--machine NAME]: a batch of those issues started in one worktree (verb batch-start
# of the Core); --after N:M holds N until M is done; --machine runs it on that worker (vps: here), else the project's. Waits
# for the Core's job (BATCH_WAIT seconds at most) and says what it did, or why it failed.
cmd_batch() {
  local root="" numbers="" after="" machine="" body usage='usage: omac batch ROOT N1 N2 … [--after N:M]… [--machine NAME] | omac batch item ROOT PRIMARY N skip|retry|answer [VALUE] | omac batch review PATH on|off'
  [ "${1:-}" != review ] || { shift; batch_review_set "$@"; return; }
  [ "${1:-}" != item ] || { shift; batch_item_act "$@"; return; }
  while [ $# -gt 0 ]; do
    case "$1" in
      --after) case "${2:-}" in [0-9]*:[0-9]*) after="${after:+$after }$2"; shift 2 ;; *) echo "$usage" >&2; return 1 ;; esac ;;
      --machine) [ -n "${2:-}" ] || { echo "$usage" >&2; return 1; }; machine="$2"; shift 2 ;;
      -h|--help) echo "$usage"; return 0 ;;
      *) if [ -z "$root" ]; then root="$1"; else case "$1" in ''|*[!0-9]*) echo "$usage" >&2; return 1 ;; esac; numbers="${numbers:+$numbers }$1"; fi; shift ;;
    esac
  done
  [ -n "$root" ] && [ -n "$numbers" ] || { echo "$usage" >&2; return 1; }
  body=$(jq -nc --arg root "$(project_realpath "$root")" --arg numbers "$numbers" --arg after "${after:--}" --arg machine "$machine" \
    '{verb: "batch-start", args: ([$root, $numbers, $after] + (if $machine == "" then [] else ["", "", "", "", "", "", "", $machine] end))}')
  serve_act_wait "$body" "the batch of #${numbers%% *}" "${BATCH_WAIT:-240}"
}
