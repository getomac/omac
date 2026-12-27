# shellcheck shell=bash
# omac — `omac hotfix --check`: the read-only preflight before the orchestrator fixes something
# straight on the main checkout's branch. Sourced by bin/omac.
#
# It reports each thing that makes a direct commit unsafe (not on the base branch, behind its remote,
# uncommitted changes, a git operation in progress, a git lock) and lists the project's worktrees at work,
# which only get the commit when they merge or rebase the base branch. Exit status 1 when something blocks.

hotfix_git_dir() { git -C "$1" rev-parse --absolute-git-dir 2>/dev/null; }

hotfix_behind_remote() {
  local root="$1" base="$2" behind
  git -C "$root" fetch -q origin "$base" 2>/dev/null
  behind=$(git -C "$root" rev-list --count "$base..origin/$base" 2>/dev/null) || return 0
  [ "${behind:-0}" -eq 0 ] || echo "behind origin/$base by $behind: git pull --rebase first"
}

hotfix_blockers() {
  local root="$1" base current gitdir marker
  base=$(project_base "$root"); base="${base#origin/}"
  current=$(git -C "$root" symbolic-ref --short -q HEAD || echo "detached HEAD")
  [ "$current" = "$base" ] || echo "on $current, not on $base"
  hotfix_behind_remote "$root" "$base"
  [ -z "$(git -C "$root" status --porcelain 2>/dev/null)" ] || echo "uncommitted changes in $root"
  gitdir=$(hotfix_git_dir "$root")
  for marker in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_LOG index.lock; do
    [ ! -e "$gitdir/$marker" ] || echo "git in progress: $marker"
  done
}

hotfix_check() {
  local root="$1" blockers worktrees
  blockers=$(hotfix_blockers "$root")
  worktrees=$(project_worktrees "$root" | awk -F'\t' '{ print "  " $2 " (" $1 ")" }')
  if [ -n "$blockers" ]; then
    echo "Hotfix blocked:"
    printf '%s\n' "$blockers" | sed 's/^/  /'
  else
    echo "Hotfix clear: the base branch is checked out and clean"
  fi
  [ -z "$worktrees" ] || printf 'Worktrees at work (they only get the commit when they merge or rebase main):\n%s\n' "$worktrees"
  [ -z "$blockers" ]
}

cmd_hotfix() {
  omac_path
  case "${1:---check}" in
    --check) project_load "${2:-$PWD}" && hotfix_check "$PROJECT_ROOT" ;;
    *) echo "usage: omac hotfix --check [PATH]" >&2; return 1 ;;
  esac
}
