# shellcheck shell=bash
# omac — The auto memory of a project's Claude agents (#1129). Claude Code keeps it per account, under
# <CLAUDE_CONFIG_DIR>/projects/<slug of the main checkout>/memory/: agents of a project on two accounts of the pool would
# each have their own. omac gives every one of them the same folder (autoMemoryDirectory in its --settings file), under
# its state, per project; the memories of each account are merged into it once, before its first agent starts. A project
# folder without a repo at its root keeps it in its own folder, ROOT/memory/ (#1524), shared by all its repos.

# Claude Code's name of the checkout $1 under <config>/projects/: each character other than a letter or a digit is a -.
claude_project_slug() { printf '%s' "$1" | LC_ALL=C sed 's/[^A-Za-z0-9]/-/g'; }

# The auto memory every Claude agent of the project of checkout $1 (project_of) shares, whatever its account and repo: the
# project folder's memory/, else a folder of omac's state named after the project's path.
project_memory_dir() {
  local root
  root=$(project_of "$(project_realpath "$1")")
  if [ -d "$root" ] && ! project_has_repo "$root"; then printf '%s/memory' "$root"
  else printf '%s/%s' "$(project_state memory)" "$(claude_project_slug "$root")"; fi
}

# Written once the accounts' memories of the memory folder $1 are merged into it: it lists the copies kept under two names.
# Kept in omac's state, never in a project folder.
project_memory_marker() {
  case "$1" in
    "$(project_state memory)"/*) printf '%s.merged' "$1" ;;
    *) printf '%s/%s.merged' "$(project_state memory)" "$(claude_project_slug "$1")" ;;
  esac
}

# Every Claude configuration folder omac knows: the default one, the projects' and the pool's, and any ~/.claude*.
claude_config_dirs() {
  local dir
  {
    claude_default_dir; printf '\n'
    claude_accounts | cut -f2
    pool_accounts claude 2>/dev/null | cut -f2
    for dir in "$HOME"/.claude*; do [ -d "$dir" ] && printf '%s\n' "$dir"; done
  } | while IFS= read -r dir; do
    [ -n "$dir" ] && [ -d "$dir" ] && project_realpath "$dir" && printf '\n'
  done | LC_ALL=C sort -u
  return 0
}

# The memory folders of the project at main checkout $1 in each Claude account (the folders $2, one a line, else
# claude_config_dirs), with something in them.
project_memory_sources() {
  local slug dir mem dirs="${2:-}"
  slug=$(claude_project_slug "$(project_realpath "$1")")
  [ -n "$dirs" ] || dirs=$(claude_config_dirs)
  printf '%s\n' "$dirs" | while IFS= read -r dir; do
    [ -n "$dir" ] || continue
    mem="$dir/projects/$slug/memory"
    [ -d "$mem" ] && [ -n "$(find "$mem" -type f -print -quit 2>/dev/null)" ] && printf '%s\n' "$mem"
  done
  return 0
}

# The name the file $1 of the account folder $2 keeps when another account has a different file of that name: x.md,
# x.from-claude-perso.md.
memory_copy_name() {
  local file="$1" label base ext
  label=$(basename "$2"); label="${label#.}"
  base=$(basename "$file"); ext=""
  case "$base" in ?*.*) ext=".${base##*.}"; base="${base%.*}" ;; esac
  case "$file" in */*) printf '%s/' "${file%/*}" ;; esac
  printf '%s.from-%s%s' "$base" "$label" "$ext"
}

# memory_merge TARGET SOURCE...: each file of each SOURCE memory folder copied into TARGET, nothing removed. A file of
# the same name and content is kept once; a different one is kept under both names (memory_copy_name), each printed
# `name<TAB>copy<TAB>source`, and listed in MEMORY.md. The lines of each MEMORY.md index missing from TARGET's are added
# to it.
memory_merge() {
  local target="$1" src file copy line account index
  shift
  mkdir -p "$target" || return 1
  index="$target/MEMORY.md"
  for src in "$@"; do
    account=$(dirname "$(dirname "$(dirname "$src")")")
    while IFS= read -r file; do
      [ -n "$file" ] && [ "$file" != MEMORY.md ] || continue
      if [ ! -e "$target/$file" ]; then
        mkdir -p "$(dirname "$target/$file")" && cp -p "$src/$file" "$target/$file"
      elif ! cmp -s "$src/$file" "$target/$file"; then
        copy=$(memory_copy_name "$file" "$account")
        cmp -s "$src/$file" "$target/$copy" 2>/dev/null && continue
        cp -p "$src/$file" "$target/$copy"
        printf '%s\t%s\t%s\n' "$file" "$copy" "$src"
        printf -- '- [%s, other version](%s) — same name as %s in %s: two versions kept, to reconcile\n' \
          "$file" "$copy" "$file" "$(short_path "$account")" >> "$index"
      fi
    done < <(cd "$src" && find . -type f | sed 's|^\./||' | LC_ALL=C sort)
    [ -f "$src/MEMORY.md" ] || continue
    while IFS= read -r line || [ -n "$line" ]; do
      [ -n "${line//[[:space:]]/}" ] || continue
      [ -f "$index" ] && grep -Fxq -- "$line" "$index" && continue
      printf '%s\n' "$line" >> "$index"
    done < "$src/MEMORY.md"
  done
  return 0
}

# memory_unmerged TARGET SOURCE...: each file of a SOURCE not in TARGET, under its name or its copy's, `source/file`;
# each line of a SOURCE's MEMORY.md missing from TARGET's, `source/MEMORY.md: line`. Once TARGET is merged, only what
# a SOURCE was given since counts: a memory removed from TARGET after the merge stays removed.
memory_unmerged() {
  local target="$1" src file line account marker newer=()
  shift
  marker=$(project_memory_marker "$target")
  [ -f "$marker" ] && newer=(-newer "$marker")
  for src in "$@"; do
    account=$(dirname "$(dirname "$(dirname "$src")")")
    while IFS= read -r file; do
      [ -n "$file" ] && [ "$file" != MEMORY.md ] || continue
      cmp -s "$src/$file" "$target/$file" 2>/dev/null && continue
      cmp -s "$src/$file" "$target/$(memory_copy_name "$file" "$account")" 2>/dev/null && continue
      printf '%s/%s\n' "$src" "$file"
    done < <(cd "$src" && find . -type f ${newer[@]+"${newer[@]}"} | sed 's|^\./||' | LC_ALL=C sort)
    [ -f "$src/MEMORY.md" ] || continue
    [ ${#newer[@]} -eq 0 ] || [ "$src/MEMORY.md" -nt "$marker" ] || continue
    while IFS= read -r line || [ -n "$line" ]; do
      [ -n "${line//[[:space:]]/}" ] || continue
      grep -Fxq -- "$line" "$target/MEMORY.md" 2>/dev/null || printf '%s/MEMORY.md: %s\n' "$src" "$line"
    done < "$src/MEMORY.md"
  done
  return 0
}

# The shared memory of the project at main checkout $1, made and merged from each account's the first time, and from the
# one omac kept in its state for that checkout before its project got a folder of its own.
project_memory_ready() {
  local dir marker sources=() src kept
  dir=$(project_memory_dir "$1")
  marker=$(project_memory_marker "$dir")
  if [ ! -f "$marker" ]; then
    kept="$(project_state memory)/$(claude_project_slug "$(project_realpath "$1")")"
    [ "$kept" = "$dir" ] || [ ! -d "$kept" ] || sources+=("$kept")
    while IFS= read -r src; do [ -n "$src" ] && sources+=("$src"); done < <(project_memory_sources "$1")
    mkdir -p "$dir" && memory_merge "$dir" ${sources[@]+"${sources[@]}"} > "$marker.tmp" && mv "$marker.tmp" "$marker"
  fi
  printf '%s' "$dir"
}

# The auto memory of the task of worktree $1 on this worker (#1191): a cache of the project's memory on the VPS, laid at its
# Start by worker_memory_fetch, given to its agent as autoMemoryDirectory (sess_claude_hooks); the daemon reports each file its
# agent writes or removes there to the Core, which alone writes the project's memory. Never merged from this machine's accounts.
worker_task_memory_dir() { printf '%s/%s' "$(state_file worker-memory)" "$(project_realpath "$1" | tr '/' '_')"; }

# OMAC_HOOKS_PROJECT_MOVE (project_move, #1528): the shared memory omac keeps in its state for the folder $1, and its
# marker, renamed to $2's (a project folder's own memory/ went with it); in each Claude configuration folder, the
# transcripts of $2 and of each folder of it a session runs in (dev/<role>, .omac/sessions/<name>) copied from $1's, never
# moved nor overwritten, so `claude --resume` finds them in both places.
memory_project_move() {
  local from="$1" to="$2" state name old new folder dir src dst
  state=$(project_state memory)
  for name in "$(claude_project_slug "$from")|$(claude_project_slug "$to")" \
    "$(claude_project_slug "$from").merged|$(claude_project_slug "$to").merged" \
    "$(claude_project_slug "$from/memory").merged|$(claude_project_slug "$to/memory").merged"; do
    old="$state/${name%%|*}"; new="$state/${name#*|}"
    [ -e "$old" ] && [ ! -e "$new" ] && mv "$old" "$new"
  done
  while IFS= read -r dir; do
    [ -d "$dir/projects" ] || continue
    for folder in "$to" "$to"/dev/* "$to"/.omac/sessions/*; do
      [ -d "$folder" ] || continue
      src="$dir/projects/$(claude_project_slug "$from${folder#"$to"}")"; dst="$dir/projects/$(claude_project_slug "$folder")"
      [ -d "$src" ] || continue
      mkdir -p "$dst" && cp -Rp -n "$src"/. "$dst"/ 2>/dev/null
    done
  done < <(claude_config_dirs)
  return 0
}
OMAC_HOOKS_PROJECT_MOVE="${OMAC_HOOKS_PROJECT_MOVE:-} memory_project_move"

# OMAC_HOOKS_PROJECT_BUSY (project_move): the name of an agent working in the folder $1, or in a worktree of a repo in it.
agents_working_in() {
  local status pane cwd agent title name root
  while IFS=$'\t' read -r status pane cwd agent title name; do
    [ "$status" = working ] && [ -n "$cwd" ] || continue
    root=$(project_root_of "$cwd")
    case "$cwd/" in "$1"/*) printf '%s' "${name:-$pane}"; return 0 ;; esac
    case "$root/" in "$1"/*) printf '%s' "${name:-$pane}"; return 0 ;; esac
  done < <(sess_agents)
  return 1
}
OMAC_HOOKS_PROJECT_BUSY="${OMAC_HOOKS_PROJECT_BUSY:-} agents_working_in"
