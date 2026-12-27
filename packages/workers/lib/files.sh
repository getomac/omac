# shellcheck shell=bash
# omac — `omac files list|get NAME`: a file of the files/ folder of the project of the task the agent works in (#1529,
# docs/WORKERS.md § 5). On a worker, the folder stays on the VPS: each file is asked for the task's lease (POST
# /api/worker/files, packages/workers/core/workerFiles.ts) and laid in STATE/worker-files/<worktree>/, never the folder whole.
# Here, the file of the project folder itself.

# The folder of the worktree WORKTREE where a worker lays the files it got.
files_worker_dir() { printf '%s/%s' "$(state_file worker-files)" "$(project_realpath "$1" | tr '/' '_')"; }

# The files/ folder of the project of the checkout or worktree CHECKOUT on this machine, when that project is a project
# folder (project_of: the one whose repo is CHECKOUT's main checkout); nothing otherwise.
files_local_dir() {
  local common main project
  common=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
  main=$(project_realpath "${common%/.git}")
  project=$(project_of "$main")
  [ -d "$project" ] && ! project_has_repo "$project" || return 1
  printf '%s/files' "$project"
}

# files_brief_block CHECKOUT: how the agent of a task of CHECKOUT asks for its project's files (prompt project-files), told in
# the brief the VPS writes for a worker (issue-branch, resume-brief) when the project is a project folder whose files/ has any.
files_brief_block() {
  local folder names count
  folder=$(files_local_dir "$1") && [ -d "$folder" ] || return 0
  names=$(cd "$folder" && find . -type f ! -path '*/.*' | sed 's|^\./||' | LC_ALL=C sort)
  [ -n "$names" ] || return 0
  count=$(printf '%s\n' "$names" | wc -l | tr -d ' ')
  prompt_render project-files "count=$count" "sample=$(printf '%s\n' "$names" | head -5 | sed 's/.*/`&`/' | paste -sd, - | sed 's/,/, /g')"
}

cmd_files() {
  local op="${1:-}" name="${2:-}" root lease folder usage="usage: omac files list | get NAME"
  case "$op" in
    list) [ $# -eq 1 ] || { echo "$usage" >&2; return 2; } ;;
    get) [ $# -eq 2 ] && [ -n "$name" ] || { echo "$usage" >&2; return 2; } ;;
    *) echo "$usage" >&2; return 2 ;;
  esac
  if [ "$op" = get ]; then
    case "/$name/" in */.*|//*|*//*) echo "omac files: not a file name of files/: $name" >&2; return 1 ;; esac
  fi
  root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "omac files: run it in the worktree of a task" >&2; return 1; }
  root=$(project_realpath "$root")
  lease=""
  ! worker_joined || lease=$(PROJECT_PATH="$root" project_kv_get worker-lease)
  if [ -n "$lease" ]; then
    if [ "$op" = list ]; then
      OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts files "${lease#* }" "${lease%% *}"
    else
      OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts files "${lease#* }" "${lease%% *}" "$name" "$(files_worker_dir "$root")"
    fi
    return
  fi
  folder=$(files_local_dir "$root") || { echo "omac files: the project of $(short_path "$root") is no project folder: it has no files/" >&2; return 1; }
  if [ "$op" = list ]; then
    [ -d "$folder" ] || return 0
    (cd "$folder" && find . -type f ! -path '*/.*' | sed 's|^\./||' | LC_ALL=C sort | while IFS= read -r name; do
      printf '%s\t%s\n' "$name" "$(wc -c < "$name" | tr -d ' ')"
    done)
    return 0
  fi
  [ -f "$folder/$name" ] || { echo "omac files: no file $name in $(short_path "$folder")" >&2; return 1; }
  printf '%s/%s\n' "$folder" "$name"
}
