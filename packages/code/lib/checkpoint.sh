# shellcheck shell=bash
# omac — a snapshot of a checkout's files before each of your messages to its agent (after
# T3 Code's checkpoints): tracked and untracked files as they are (not the ignored ones), kept
# as a commit under refs/worktree/omac/turns/<epoch>, a ref of that worktree only (never pushed,
# gone with the worktree, kept from git gc). The chat shows what a turn changed (`turn-diff`)
# and puts the files back as they were before a message (primitive `checkpoint-restore`).
# OMAC_CHECKPOINTS=off: no snapshot; a checkout keeps the last 100.

CHECKPOINT_REFS=refs/worktree/omac/turns
CHECKPOINT_SLACK=10

# The tree of the checkout's files now, as git would commit them all: a copy of its index,
# every file added to it, never its own index.
checkpoint_tree() {
  local path="$1" git_dir index tree rc
  git_dir=$(git -C "$path" rev-parse --absolute-git-dir 2>/dev/null) || return 1
  index=$(mktemp "${TMPDIR:-/tmp}/omac-checkpoint.XXXXXX") || return 1
  cp "$git_dir/index" "$index" 2>/dev/null || rm -f "$index"
  tree=$(GIT_INDEX_FILE="$index" git -C "$path" add -A -- . 2>/dev/null && GIT_INDEX_FILE="$index" git -C "$path" write-tree 2>/dev/null)
  rc=$?
  rm -f "$index"
  [ "$rc" -eq 0 ] && [ -n "$tree" ] || return 1
  printf '%s\n' "$tree"
}

# The checkout's snapshots, oldest first: `epoch commit`.
checkpoint_list() {
  git -C "$1" for-each-ref --format='%(refname:lstrip=-1) %(objectname)' "$CHECKPOINT_REFS/" 2>/dev/null | sort -n
}

# The git checkout PATH is in, the one its snapshots go to; none for a free session of a folder project (#1669): its
# folder is in the project's git, whose snapshots are the companion's.
checkpoint_checkout() {
  local top
  top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || return 1
  [ "$(project_checkout_of "$1")" = "$top" ] || return 1
  printf '%s\n' "$top"
}

# A snapshot of the checkout now; prints its epoch. Two calls for one message (two hooks of
# the same turn, a few seconds apart, nothing changed) keep one.
checkpoint_take() {
  local path="$1" at tree last parent commit
  [ "${OMAC_CHECKPOINTS:-on}" != off ] || return 0
  path=$(checkpoint_checkout "$path") || return 1
  tree=$(checkpoint_tree "$path") || return 1
  at=$(date +%s)
  last=$(checkpoint_list "$path" | tail -n 1)
  if [ -n "$last" ] && [ $((at - ${last%% *})) -lt 3 ] && [ "$(git -C "$path" rev-parse -q --verify "${last#* }^{tree}")" = "$tree" ]; then
    printf '%s\n' "${last%% *}"; return 0
  fi
  while git -C "$path" rev-parse -q --verify "$CHECKPOINT_REFS/$at" >/dev/null; do at=$((at + 1)); done
  parent=$(git -C "$path" rev-parse -q --verify HEAD)
  commit=$(git -C "$path" -c user.name=omac -c user.email=omac@localhost commit-tree "$tree" ${parent:+-p "$parent"} -m "omac checkpoint $at") || return 1
  git -C "$path" update-ref "$CHECKPOINT_REFS/$at" "$commit" || return 1
  checkpoint_prune "$path"
  printf '%s\n' "$at"
}

checkpoint_prune() {
  local path="$1" keep="${CHECKPOINTS_KEEP:-100}" at
  checkpoint_list "$path" | awk -v keep="$keep" '{ line[NR] = $1 } END { for (i = 1; i <= NR - keep; i++) print line[i] }' \
    | while read -r at; do git -C "$path" update-ref -d "$CHECKPOINT_REFS/$at"; done
}

# A snapshot before the message agent $1 is about to get, in its checkout (its session's
# @omac_path). Never fails the hook that asks for it.
checkpoint_agent() {
  local path
  path=$(tmx show-options -qv -t "=$1:" @omac_path 2>/dev/null)
  [ -n "$path" ] && [ -d "$path" ] || return 0
  checkpoint_take "$path" >/dev/null 2>&1 || true
}
OMAC_HOOKS_AGENT_PROMPT="${OMAC_HOOKS_AGENT_PROMPT:-} checkpoint_agent"

# The snapshot taken for the message sent at epoch $2 (`epoch commit`): the nearest to it, within
# a few seconds (the hook runs as the message is written); none further than that.
checkpoint_before() {
  checkpoint_list "$1" | awk -v at="$2" -v slack="$CHECKPOINT_SLACK" '
    { gap = $1 - at; if (gap < 0) gap = -gap }
    gap <= slack && (found == "" || gap < best) { found = $0; best = gap }
    END { if (found == "") exit 1; print found }'
}

# The snapshot that follows the one taken at epoch $2: the next message's, if any.
checkpoint_after() {
  checkpoint_list "$1" | awk -v at="$2" '$1 > at { print; found = 1; exit } END { if (!found) exit 1 }'
}

# The epochs of the checkout's snapshots, one per line (board verb `checkpoints PATH`).
checkpoint_epochs() {
  [ -d "$1" ] || { echo "No checkout at $1"; return 1; }
  checkpoint_list "$1" | cut -d' ' -f1
}

# The two trees of the turn of the message sent at $2: its snapshot, then the next message's, or
# the files now for the last one. Prints "FROM TO LABEL"; on a refusal, why, and fails.
checkpoint_turn_range() {
  local path="$1" at="$2" before after to label
  [ -d "$path" ] || { echo "No checkout at $path"; return 1; }
  case "$at" in ''|*[!0-9]*) echo "Not an epoch: $at"; return 1 ;; esac
  before=$(checkpoint_before "$path" "$at") || { echo "No snapshot of the files before this message"; return 1; }
  if after=$(checkpoint_after "$path" "${before%% *}"); then
    to="${after#* }"; label="your next message"
  else
    to=$(checkpoint_tree "$path") || { echo "Could not read the files now"; return 1; }
    label="now"
  fi
  printf '%s %s %s\n' "${before#* }" "$to" "$label"
}

# What the turn of the message sent at $2 changed in the checkout: from its snapshot to the
# next message's, or to the files now for the last one (board verb `turn-diff PATH EPOCH`).
checkpoint_turn_diff() {
  local range from to label
  range=$(checkpoint_turn_range "$1" "$2") || { printf '%s\n' "$range"; return 1; }
  read -r from to label <<< "$range"
  echo "── From your message to $label"
  git -C "$1" diff --stat "$from" "$to" 2>/dev/null
  echo
  git -C "$1" diff "$from" "$to" 2>/dev/null | head -n 3000
}

# The files the same turn changed, one per line: ADDED<TAB>REMOVED<TAB>PATH, - and - for a binary
# file (board verb `turn-files PATH EPOCH`, the conversation's card of changed files).
checkpoint_turn_files() {
  local range from to label
  range=$(checkpoint_turn_range "$1" "$2") || { printf '%s\n' "$range"; return 1; }
  read -r from to label <<< "$range"
  git -C "$1" diff --numstat "$from" "$to" 2>/dev/null
}

# The checkout's files put back as they were in snapshot $2 (a commit): changed ones written
# again, those added since removed; its commits, branch and index are left alone. Prints how
# many files moved.
checkpoint_restore_files() {
  local path="$1" commit="$2" now index count file
  now=$(checkpoint_tree "$path") || return 1
  index=$(mktemp "${TMPDIR:-/tmp}/omac-checkpoint.XXXXXX") || return 1
  rm -f "$index"
  GIT_INDEX_FILE="$index" git -C "$path" read-tree "$commit" || { rm -f "$index"; return 1; }
  count=$(git -C "$path" diff --name-only --no-renames "$commit" "$now" | wc -l | tr -d ' ')
  git -C "$path" diff --name-only --no-renames -z "$commit" "$now" \
    | while IFS= read -r -d '' file; do
        if git -C "$path" cat-file -e "$commit:$file" 2>/dev/null; then printf '%s\0' "$file"; else rm -f "$path/$file"; fi
      done \
    | GIT_INDEX_FILE="$index" git -C "$path" checkout-index -f -z --stdin
  rm -f "$index"
  printf '%s\n' "$count"
}
