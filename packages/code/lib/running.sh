# shellcheck shell=bash
# omac — The dev servers: a process listening from inside one of your
# checkouts, and the worktrees that sleep (`omac running --idle`): what they
# weigh, free their dependency folders, remove them. Sourced by bin/omac.

RUNNING_FREEABLE="node_modules vendor .next dist build .turbo .cache"

# `pid<TAB>port<TAB>command<TAB>cwd` for every listening process but the agents, lowest port per
# process, in two lsof passes and one ps whatever the number of processes.
running_listeners() {
  local listen pids agents
  listen=$(lsof -nP -iTCP -sTCP:LISTEN -Fpcn 2>/dev/null | awk '
    /^p/ { pid = substr($0, 2) } /^c/ { cmd[pid] = substr($0, 2) }
    /^n/ { n = split($0, a, ":"); p = a[n] + 0
           if (p < 49152 && (!(pid in port) || p < port[pid])) port[pid] = p }
    END { for (pid in port) print pid "\t" port[pid] "\t" cmd[pid] }')
  [ -n "$listen" ] || return 0
  pids=$(cut -f1 <<< "$listen" | paste -sd, -)
  agents=$(ps -o pid=,comm= -p "$pids" 2>/dev/null | awk -v names=" ${OMAC_AGENTS:-claude codex} " '
    { name = $2; sub(/.*\//, "", name); if (index(names, " " name " ")) printf " %s ", $1 }')
  awk -F'\t' -v OFS='\t' -v agents="$agents" 'NR == FNR { if ($0 ~ /^p/) pid = substr($0, 2); else if ($0 ~ /^n/) cwd[pid] = substr($0, 2); next }
                         ($1 in cwd) && !index(agents, " " $1 " ") { print $1, $2, $3, cwd[$1] }' \
    <(lsof -a -d cwd -p "$pids" -Fpn 2>/dev/null) <(printf '%s\n' "$listen") | sort -t$'\t' -k2,2n
}

# `path<TAB>branch<TAB>root` for the linked worktrees of every project.
running_worktrees() {
  local root path branch
  while IFS=$'\t' read -r _ root; do
    while IFS=$'\t' read -r path branch; do
      printf '%s\t%s\t%s\n' "$path" "$branch" "$root"
    done < <(project_worktrees "$root")
  done < <(project_paths)
}

running_is_worktree() {
  running_worktrees | cut -f1 | grep -Fxq -- "$1"
}

running_idle_days() { echo 14; }

# The folders of worktree $1 that `--free` deletes: dependencies and builds git
# ignores and holds no file of.
running_freeable_dirs() {
  local dir
  for dir in $RUNNING_FREEABLE; do
    [ -d "$1/$dir" ] && [ ! -L "$1/$dir" ] || continue
    git -C "$1" check-ignore -q "$dir" || continue
    [ -z "$(git -C "$1" ls-files -- "$dir" | head -n 1)" ] && printf '%s\n' "$dir"
  done
}

running_dirs_kb() {
  local dir total=0 kb
  for dir in "$@"; do
    kb=$(du -sk "$dir" 2>/dev/null | cut -f1)
    total=$((total + ${kb:-0}))
  done
  echo "$total"
}

running_open_pr() {
  awk -F'\t' -v path="$1" '
    NR == 1 { for (i = 1; i <= NF; i++) col[$i] = i; next }
    $col["path"] == path { print $col["pr"]; exit }' <(state_rows tasks) 2>/dev/null
}

# Commits of worktree $1 no remote branch has.
running_unpushed() {
  git -C "$1" rev-list --count HEAD --not --remotes 2>/dev/null || echo 0
}

running_dirty() {
  [ -n "$(git -C "$1" status --porcelain 2>/dev/null)" ] && echo 1 || echo 0
}

# The worktrees untouched for 14 days with no open PR, one per
# line: `path project branch last-commit(epoch) pr size(KB) freeable(KB) dirty unpushed`.
# Untouched: neither a commit nor a checkout since, whichever is later.
running_idle() {
  local path branch root limit committed touched lastseen pr dirs
  limit=$(( $(date +%s) - $(running_idle_days) * 86400 ))
  while IFS=$'\t' read -r path branch root; do
    committed=$(git -C "$path" log -1 --format=%ct 2>/dev/null) || continue
    touched=$(file_mtime "$(git -C "$path" rev-parse --absolute-git-dir 2>/dev/null)/logs/HEAD")
    lastseen=$committed
    [ "${touched:-0}" -gt "$lastseen" ] && lastseen=$touched
    [ "$lastseen" -lt "$limit" ] || continue
    pr=$(running_open_pr "$path")
    case "$pr" in ""|-) pr="-" ;; *) continue ;; esac
    dirs=$(running_freeable_dirs "$path")
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$path" "$(basename "$root")" "$branch" "$committed" "$pr" \
      "$(du -sk "$path" 2>/dev/null | cut -f1)" \
      "$(cd "$path" && running_dirs_kb $dirs)" \
      "$(running_dirty "$path")" "$(running_unpushed "$path")"
  done < <(running_worktrees)
}

running_human_kb() {
  awk -v kb="$1" 'BEGIN { if (kb >= 1048576) printf "%.1f GB", kb / 1048576; else if (kb >= 1024) printf "%.0f MB", kb / 1024; else printf "%d KB", kb }'
}

running_idle_print() {
  local rows path project branch committed pr size freeable dirty unpushed
  rows=$(running_idle)
  [ -n "$rows" ] || { echo "No worktree has slept for $(running_idle_days) days."; return 0; }
  while IFS=$'\t' read -r path project branch committed pr size freeable dirty unpushed; do
    printf '%s  %s  last commit %s days ago  %s (%s to free)%s%s\n' "$project" "$branch" \
      "$(( ($(date +%s) - committed) / 86400 ))" "$(running_human_kb "$size")" "$(running_human_kb "$freeable")" \
      "$([ "$dirty" = 1 ] && echo '  uncommitted changes')" "$([ "$unpushed" -gt 0 ] && echo "  $unpushed unpushed commit(s)")"
    printf '    %s\n' "$path"
  done <<< "$rows"
}

running_confirm() {
  [ -n "$RUNNING_YES" ] && return 0
  { : </dev/tty; } 2>/dev/null || { echo "Nothing done: ask for it with --yes"; return 1; }
  local answer
  read -r -p "$1 [y/N] " answer </dev/tty
  [[ "$answer" =~ ^[Yy] ]]
}

running_free() {
  local path="$1" dirs dir
  running_is_worktree "$path" || { echo "$path is not a worktree of a project"; return 1; }
  dirs=$(running_freeable_dirs "$path")
  [ -n "$dirs" ] || { echo "Nothing to free in $path"; return 0; }
  running_confirm "Delete $(tr '\n' ' ' <<< "$dirs")in $path ($(running_human_kb "$(cd "$path" && running_dirs_kb $dirs)"))?" || return 1
  while IFS= read -r dir; do rm -rf "${path:?}/$dir"; done <<< "$dirs"
  echo "Freed $path; its branch and worktree are kept"
}

running_remove() {
  local path="$1" unpushed pr
  running_is_worktree "$path" || { echo "$path is not a worktree of a project"; return 1; }
  [ "$(running_dirty "$path")" = 0 ] || { echo "Kept $path: it has uncommitted changes"; return 1; }
  unpushed=$(running_unpushed "$path")
  [ "$unpushed" = 0 ] || { echo "Kept $path: $unpushed commit(s) are not pushed"; return 1; }
  pr=$(running_open_pr "$path")
  case "$pr" in ""|-) ;; *) echo "Kept $path: its PR #$pr is open"; return 1 ;; esac
  running_confirm "Remove the worktree $path?" || return 1
  project_worktree_remove "$path"
}

cmd_running() {
  local action="" target="" tsv=""
  RUNNING_YES=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes) RUNNING_YES=1 ;;
      --idle) action=idle ;;
      --tsv) tsv=1 ;;
      --free|--remove) action="${1#--}"; shift; target="${1:-}"; [ -n "$target" ] || { echo "omac running --$action PATH"; return 1; } ;;
      *) echo "omac running --idle [--tsv] | --free PATH | --remove PATH [--yes]"; return 1 ;;
    esac
    shift
  done
  case "$action" in
    idle) if [ -n "$tsv" ]; then running_idle; else running_idle_print; fi ;;
    free) running_free "$target" ;;
    remove) running_remove "$target" ;;
    *) echo "omac running --idle [--tsv] | --free PATH | --remove PATH [--yes]"; return 1 ;;
  esac
}
