# shellcheck shell=bash
# omac — what a project is to every brick: its identity (project_id, the main checkout a path belongs to), omac's
# state folder, the projects declared in omac.db and their settings (PROJECT_*/OMAC_*, project_setting), their
# resources (project_resources_block), every project's path and label. Loading a project for a task (project_load), its worktrees, envs and agents are in
# packages/code/lib/project.sh. Sourced by bin/omac.

# What names a main checkout ROOT in omac's own folders (its worktrees, its prompts): its folder's
# name, followed by a short hash of its path when another project has a folder of that name too
# (~/a/app and ~/b/app), which would else share them (#619). A repo of a project whose root is elsewhere (#1526,
# project_repos) is named after that project: its name for its main repo, <name>-<role> for another.
project_id() {
  local root="$1" name others path kind line
  line=$(project_repo_line "$root")
  if [ -n "$line" ] && [ "${line%%$'\t'*}" != "$root" ]; then
    printf '%s%s' "$(project_id "${line%%$'\t'*}")" "${line##*$'\t'}"
    return
  fi
  name=$(basename "$root")
  others=$(project_paths 2>/dev/null | while IFS=$'\t' read -r kind path; do
    [ "$kind" != repo ] || continue
    [ "$(basename "$path")" = "$name" ] && [ "$(project_realpath "$path")" != "$(project_realpath "$root")" ] && echo x
  done)
  if [ -n "$others" ]; then printf '%s-%s' "$name" "$(printf '%s' "$(project_realpath "$root")" | serve_hash | cut -c1-6)"
  else printf '%s' "$name"; fi
}

# Every repo of every declared project (#1526), `project root<TAB>checkout<TAB>role<TAB>id suffix` (empty for its main
# repo), from the projection's @repo lines (projectionText, packages/base/core/projectSettings.ts).
project_repos() {
  project_declared
  printf '%s\n' "$PROJECT_SETTINGS_TEXT" | awk -F'\t' -v OFS='\t' '$1 == "@repo" && $3 != "" { print $2, $3, $4, $5 }'
}

# project_repo_line CHECKOUT: `project root<TAB>role<TAB>id suffix` of the project CHECKOUT is a repo of, the project at
# CHECKOUT itself first; nothing when it is no project's repo.
project_repo_line() {
  project_declared
  printf '%s\n' "$PROJECT_SETTINGS_TEXT" | awk -F'\t' -v OFS='\t' -v c="$1" '
    $1 == "@repo" && $3 == c { if ($2 == c) { print $2, $4, $5; found = 1; exit } if (first == "") first = $2 OFS $4 OFS $5 }
    END { if (!found && first != "") print first }'
}

# project_repo_role CHECKOUT: the role of CHECKOUT in its project when that project has several repos (what marks its
# cards on the board), else nothing.
project_repo_role() {
  local line owner
  line=$(project_repo_line "$1")
  [ -n "$line" ] || return 0
  owner="${line%%$'\t'*}"
  [ "$(project_repos | awk -F'\t' -v r="$owner" '$1 == r' | wc -l)" -gt 1 ] || return 0
  line="${line#*$'\t'}"
  printf '%s' "${line%%$'\t'*}"
}

# The projects dir (#1527): each folder right under it is a project (~/Projets/<slug>), its repos in dev/<role>.
projects_dir() { printf '%s' "${OMAC_PROJECTS_DIR:-$HOME/Projets}"; }

# The dev dir: each git repo right under it is a project too, while projects move to the projects dir; omac clones and
# creates repos there.
projects_dev_dir() { printf '%s' "${OMAC_DEV_DIR:-$HOME/Dev}"; }

# Whether PATH is a project found right under the projects dir or the dev dir (not declared, no settings needed).
projects_found_dir() {
  local parent
  parent=$(project_realpath "$(dirname "$1")")
  [ "$parent" = "$(project_realpath "$(projects_dir)")" ] || [ "$parent" = "$(project_realpath "$(projects_dev_dir)")" ]
}

# omac's state folder holds tokens' traces (omac.db, sent.tsv, supervise.tsv):
# only you can read it, made so and set so again at each start (state_private).
project_state() { local d="${XDG_STATE_HOME:-$HOME/.local/state}/omac"; [ -d "$d" ] || (umask 077; mkdir -p "$d"); printf '%s/%s' "$d" "$1"; }

state_private() { chmod 700 "$(dirname "$(project_state x)")" 2>/dev/null; return 0; }

short_path() { case "$1" in "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;; *) printf '%s' "$1" ;; esac; }

# `~/x` → `$HOME/x`, then the real path, so paths compare reliably.
project_realpath() {
  local p="${1/#\~/$HOME}" origin="$PWD"
  if CDPATH= cd -P -- "$p" 2>/dev/null; then
    p="$PWD"
    cd -- "$origin" 2>/dev/null
  fi
  printf '%s' "$p"
}

# The main checkout a path belongs to: itself, the repo a worktree hangs off, or the folder project a session's
# subfolder (ROOT/.omac/sessions/NAME, project_session_dir) belongs to.
project_root_of() {
  local common root
  [ -d "$1/.git" ] && { project_realpath "$1"; return; }
  case "$1" in
    */.omac/sessions/?*)
      root="${1%%/.omac/sessions/*}"
      project_has_repo "$root" || { project_realpath "$root"; return; } ;;
  esac
  project_in_repo "$1" || { printf '%s' "$1"; return; }
  common=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) \
    && [ "${common##*/}" = .git ] && { project_realpath "${common%/*}"; return; }
  printf '%s' "$1"
}

# The checkout of the task a PATH is in: the session's subfolder of a folder project (ROOT/.omac/sessions/NAME), which
# git would lift to the folder's own git at ROOT, the companion's (#1525, #1667); else git's top level. Fails outside both.
project_checkout_of() {
  local root rest
  case "$1" in
    */.omac/sessions/?*)
      root="${1%%/.omac/sessions/*}"
      rest="${1#"$root"/.omac/sessions/}"
      project_has_repo "$root" || { project_realpath "$root/.omac/sessions/${rest%%/*}"; return; } ;;
  esac
  git -C "$1" rev-parse --show-toplevel 2>/dev/null
}

# Whether the project at ROOT has a git repo (#1466): a project is a folder, and only one with a repo gets the code
# brick's issues, PRs, worktrees and loop. The git omac keeps in a project folder (#1525, projectgit.sh) is not one.
project_has_repo() { [ -e "$1/.git" ] && [ ! -f "$1/.git/omac-folder" ]; }

# Whether an absolute PATH may be in a git repo: a .git in it or above. A folder project's paths are never asked of git.
project_in_repo() {
  local dir="$1"
  case "$dir" in /*) ;; *) return 0 ;; esac
  while [ -n "$dir" ]; do
    project_has_repo "$dir" && return 0
    dir="${dir%/*}"
  done
  [ -e /.git ]
}

# The working folder of the session NAME in the folder project ROOT, without a repo (#1466): its own cwd, so that it is
# an agent of its own beside the companion, which holds ROOT.
project_session_dir() { printf '%s/.omac/sessions/%s' "$1" "$2"; }

# The resources of the project at ROOT (#1467: its repos, Asana project, client, files) as its agents' brief tells them,
# with the tool of each (prompts project-resources, lines by packages/base/core/projectResources.ts); nothing when it
# has none but its main repo, which sqlite3 sees without starting node. Then the AGENTS.md of its project when that is a
# project folder without a repo at its root (#1524): its worktrees are outside the folder, the brief is how its rules come.
project_resources_block() {
  local db root="${1:-}" lines resources="" rules
  [ -n "$root" ] || return 0
  db="$(state_dir)/omac.db"
  if [ -f "$db" ] && [ -n "$(sqlite3 -readonly -noheader -batch -cmd '.timeout 5000' "$db" \
    "SELECT 1 FROM project_resources WHERE root = '${root//\'/\'\'}' AND NOT (kind = 'repo' AND ref = root) LIMIT 1" 2>/dev/null)" ]; then
    lines=$(core_node projectResources.ts "$(state_dir)" brief "$root" 2>/dev/null) || lines=""
    [ -z "$lines" ] || resources=$(prompt_render project-resources "resources=$lines")
  fi
  rules=$(project_agents_block "$root")
  [ -n "$resources" ] && [ -n "$rules" ] && resources="$resources"$'\n\n'
  printf '%s%s' "$resources" "$rules"
}

# project_agents_block CHECKOUT: the AGENTS.md of CHECKOUT's project (project_of) as a brief tells it, when the project is a
# folder without a repo at its root and has one; at most 20000 bytes of it.
project_agents_block() {
  local root file rules
  root=$(project_of "${1:-}")
  file="$root/AGENTS.md"
  [ -d "$root" ] && ! project_has_repo "$root" && [ -s "$file" ] || return 0
  rules=$(head -c 20000 "$file")
  [ -n "${rules//[[:space:]]/}" ] || return 0
  prompt_render project-agents "path=$(short_path "$file")" "rules=$rules"
}

# project_of CHECKOUT: the project whose resource `repo` is CHECKOUT, itself first when it is a project of its own, else
# CHECKOUT (#1522, projectOf in packages/base/core/projectResources.ts). What a task writes to a generic table goes under it.
project_of() {
  local ref="${1:-}" db found=""
  [ "${#ref}" -le 1 ] || ref="${ref%/}"
  db="$(state_dir)/omac.db"
  [ -n "$ref" ] && [ -f "$db" ] && found=$(sqlite3 -readonly -noheader -batch -cmd '.timeout 5000' "$db" \
    "SELECT root FROM project_resources WHERE kind = 'repo' AND ref = '${ref//\'/\'\'}' ORDER BY root = ref DESC, position, id LIMIT 1" 2>/dev/null)
  printf '%s' "${found:-$ref}"
}

# omac project resource list|add|remove|set LABEL …: the resources of the declared project LABEL (projectResources.ts);
# set gives a repo of the project a setting of its own (#1526), an empty VALUE removing it.
project_resource_cmd() {
  local op="${1:-}" root out usage="usage: omac project resource list LABEL | add LABEL KIND REF [NAME [REPO]] | remove LABEL ID | set LABEL ID KEY [VALUE]"
  [ $# -ge 2 ] || { echo "$usage" >&2; return 2; }
  project_declared
  root=$(printf '%s\n' "$PROJECT_DECLARED" | awk -F'\t' -v label="$2" 'tolower($1) == tolower(label) { print $2; exit }')
  [ -n "$root" ] || { echo "No declared project $2: omac project show lists them" >&2; return 1; }
  case "$op" in
    list) out=$(jq -nc --arg root "$root" '{root: $root}' | core_node projectResources.ts "$(state_dir)" list) || { printf '%s\n' "$out" >&2; return 1; }
      jq -r '.[] | [.id, .kind, .ref, .label, (if .main then "main" elif .missing then "missing" else "" end), .repo, .role] | @tsv' <<< "$out" ;;
    add) [ $# -ge 4 ] && [ $# -le 6 ] || { echo "usage: omac project resource add LABEL KIND REF [NAME [REPO]]" >&2; return 2; }
      out=$(jq -nc --arg root "$root" --arg kind "$3" --arg ref "$4" --arg label "${5:-}" --arg repo "${6:-}" '{root: $root, kind: $kind, ref: $ref, label: $label, repo: $repo}' \
        | core_node projectResources.ts "$(state_dir)" add) || { printf '%s\n' "$out" >&2; return 1; }
      echo "Added the $3 $4 to $2" ;;
    remove) [ $# -eq 3 ] || { echo "usage: omac project resource remove LABEL ID" >&2; return 2; }
      out=$(jq -nc --arg root "$root" --arg id "$3" '{root: $root, id: $id}' | core_node projectResources.ts "$(state_dir)" remove) \
        || { printf '%s\n' "$out" >&2; return 1; }
      echo "Removed the resource $3 of $2" ;;
    set) [ $# -ge 4 ] && [ $# -le 5 ] || { echo "usage: omac project resource set LABEL ID KEY [VALUE]" >&2; return 2; }
      out=$(jq -nc --arg root "$root" --arg id "$3" --arg key "$4" --arg value "${5:-}" '{root: $root, id: $id, settings: {($key): $value}}' \
        | core_node projectResources.ts "$(state_dir)" settings) || { printf '%s\n' "$out" >&2; return 1; }
      if [ -n "${5:-}" ]; then echo "Set $4 on the resource $3 of $2"; else echo "Removed $4 from the resource $3 of $2"; fi ;;
    *) echo "$usage" >&2; return 2 ;;
  esac
}

# The projects' settings as the Core projects them (projectSettings.ts): the only file the shell reads them from.
project_settings_file() { project_state project-settings.tsv; }

# project_settings_call OP < JSON: projectSettings.ts's OP (save, set, remove, import, project) on omac.db, the
# projection written again; prints why when it refuses.
project_settings_call() {
  core_node projectSettings.ts "$(dirname "$(project_settings_file)")" "$1"
}

# omac workspace [list] | add NAME | set ID KEY VALUE | remove ID (#1679, docs/WORKSPACES.md): each workspace as
# `id<TAB>name<TAB>phone on|off`, then one `  KEY=value` per default its projects take; KEY of set is name, color (0 to 14),
# phone (on|off) or one of those defaults (PROJECT_CLAUDE_CONFIG_DIR, PROJECT_AGENT_POOL, PROJECT_GH_USER, PROJECT_WORKER),
# an empty VALUE unsetting it. A project joins one with omac project set LABEL PROJECT_WORKSPACE ID.
cmd_workspace() {
  local out input
  case "${1:-list}" in
    list)
      out=$(project_settings_call workspaces </dev/null) || { printf '%s\n' "$out" >&2; return 1; }
      jq -r '.workspaces[] | ([.id, .name, (if .phone then "phone on" else "phone off" end)] | join("\t")),
        (.settings | to_entries[] | "  \(.key)=\(.value | @sh)")' <<< "$out" ;;
    add) [ $# -eq 2 ] || { echo "usage: omac workspace add NAME" >&2; return 1; }
      input=$(jq -nc --arg name "$2" '{name: $name}') ;;
    set) [ $# -eq 4 ] || { echo "usage: omac workspace set ID name|color|phone|PROJECT_KEY VALUE" >&2; return 1; }
      case "$3" in
        name) input=$(jq -nc --arg id "$2" --arg value "$4" '{id: $id, name: $value}') ;;
        color) input=$(jq -nc --arg id "$2" --arg value "$4" '{id: $id, color: ($value | tonumber? // -1)}') ;;
        phone) case "$4" in on|off) ;; *) echo "omac workspace set ID phone on|off" >&2; return 1 ;; esac
          input=$(jq -nc --arg id "$2" --arg value "$4" '{id: $id, phone: ($value == "on")}') ;;
        *) input=$(jq -nc --arg id "$2" --arg key "$3" --arg value "$4" '{id: $id, settings: {($key): $value}}') ;;
      esac ;;
    remove) [ $# -eq 2 ] || { echo "usage: omac workspace remove ID" >&2; return 1; }
      out=$(jq -nc --arg id "$2" '{id: $id}' | project_settings_call workspace-remove) || { printf '%s\n' "$out" >&2; return 1; }
      return 0 ;;
    *) echo "usage: omac workspace [list] | add NAME | set ID KEY VALUE | remove ID" >&2; return 1 ;;
  esac
  [ -n "${input:-}" ] || return 0
  out=$(printf '%s' "$input" | project_settings_call workspace-save) || { printf '%s\n' "$out" >&2; return 1; }
  jq -r '[.id, .name] | join("\t")' <<< "$out"
}

# workspace_roots ID: the folder of each project (and repo of a project) in the workspace ID, one per line; refused for
# an ID that names none.
workspace_roots() {
  local out
  out=$(project_settings_call workspaces </dev/null) || { printf '%s\n' "$out" >&2; return 1; }
  jq -e --arg id "$1" 'any(.workspaces[]; .id == $id)' <<< "$out" >/dev/null \
    || { echo "No workspace $1: omac workspace lists them" >&2; return 1; }
  jq -r --arg id "$1" '.projects | to_entries[] | select(.value == $id) | .key' <<< "$out"
}

# PROJECT_DECLARED: `label<TAB>real path` of each declared project, and PROJECT_SETTINGS_TEXT the projection they come
# from, read again only when it changed since this shell last read it. Called before a pipeline or $(…), so what they
# fork from is already filled.
project_declared() {
  local text=""
  [ ! -f "$(project_settings_file)" ] || IFS= read -r -d '' text < "$(project_settings_file)"
  [ "$text" = "${PROJECT_SETTINGS_TEXT-unset}" ] && return 0
  PROJECT_SETTINGS_TEXT="$text"
  PROJECT_DECLARED=$(printf '%s' "$text" | awk -F'\t' 'NF == 2 { print $2 "\t" $1 }')
}

# project_settings_of ROOT: `KEY<TAB>value` (escaped as projected) of each setting a task of the checkout ROOT reads
# (#1544, effectiveSettings in packages/base/core/projectSettings.ts): those ROOT declares as a project, then those of its
# resource `repo`, then those of its folder, the first declared project other than itself that has it as a repo.
project_settings_of() {
  project_declared
  printf '%s\n' "$PROJECT_SETTINGS_TEXT" | awk -F'\t' -v r="$1" '
    $1 == "@repo" { if ($3 == r && $2 != r && folder == "") folder = $2; next }
    NF == 2 && $1 == r { mine = $2 }
    NF >= 4 { n++; at[n] = $1; label[n] = $2; key[n] = $3; value[n] = $4 }
    function take(pass,   i) {
      for (i = 1; i <= n; i++) {
        if (key[i] in got) continue
        if (pass == 1 && !(at[i] == r && label[i] == mine)) continue
        if (pass == 2 && at[i] != r) continue
        if (pass == 3 && (folder == "" || at[i] != folder)) continue
        got[key[i]] = 1; print key[i] "\t" value[i]
      }
    }
    END { take(1); take(2); take(3) }'
}

# project_setting ROOT KEY: the value of KEY a task of the checkout ROOT reads (project_settings_of), nothing when unset.
project_setting() {
  local key value
  project_declared
  while IFS=$'\t' read -r key value; do
    [ "$key" = "$2" ] || continue
    printf '%b' "$value"
    return 0
  done < <(project_settings_of "$1")
  return 0
}

# project_settings_apply ROOT [KEYS]: the PROJECT_* and OMAC_* settings a task of the checkout ROOT reads
# (project_settings_of) set in this shell (only the ones of KEYS, separated by spaces, when given).
project_settings_apply() {
  local key value
  project_declared
  while IFS=$'\t' read -r key value; do
    [[ "$key" =~ ^(PROJECT|OMAC)_[A-Z0-9_]+$ ]] || continue
    [ -z "${2:-}" ] || case " $2 " in *" $key "*) ;; *) continue ;; esac
    printf -v "$key" '%b' "$value"
  done < <(project_settings_of "$1")
}

# project_settings_file_read FILE: a projects/<label>.sh of an omac before #1380, as bash reads it, in the JSON
# projectSettings.ts imports: {label, root, settings}, settings every PROJECT_* it sets and every OMAC_* it changes.
project_settings_file_read() {
  (
    local name label root before pairs=()
    for name in $(compgen -A variable PROJECT_); do unset "$name"; done
    before=$(for name in $(compgen -A variable OMAC_); do printf '%s=%q\n' "$name" "${!name}"; done)
    . "$1" >/dev/null 2>&1
    [ -n "${PROJECT_PATH:-}" ] || exit 1
    label="${PROJECT_LABEL:-$(basename "$1" .sh)}"
    root=$(project_realpath "$PROJECT_PATH")
    for name in $(compgen -A variable PROJECT_); do [ -z "${!name}" ] || pairs+=("$name" "${!name}"); done
    for name in $(compgen -A variable OMAC_); do
      case $'\n'"$before"$'\n' in *$'\n'"$(printf '%s=%q' "$name" "${!name}")"$'\n'*) continue ;; esac
      pairs+=("$name" "${!name}")
    done
    jq -nc --arg label "$label" --arg root "$root" \
      '{label: $label, root: $root, settings: (reduce range(0; $ARGS.positional | length; 2) as $i ({}; . + {($ARGS.positional[$i]): $ARGS.positional[$i + 1]}))}' \
      --args ${pairs[@]+"${pairs[@]}"}
  )
}

# The projects/*.sh files of an omac before #1380 taken into the Core's settings once (omac update, and the start of
# omac serve, watch and worker), then the folder moved to projects.migrated-DATE: nothing deleted. A file's lines
# that are not a PROJECT_* or OMAC_* setting cannot be taken: they are said, kept in that folder. Without
# files, only the projection written again when it is missing.
project_settings_migrate() {
  local dir="$OMAC_HOME/projects" f item items="" odd="" target n=0
  if ! ls "$dir"/*.sh >/dev/null 2>&1; then
    [ -f "$(project_settings_file)" ] || project_settings_call project </dev/null >/dev/null
    return 0
  fi
  for f in "$dir"/*.sh; do
    if item=$(project_settings_file_read "$f"); then
      items="${items:+$items,}$item"; n=$((n + 1))
    else
      odd="$odd projects/${f##*/} (no PROJECT_PATH)"
      continue
    fi
    grep -vE '^[[:space:]]*(#|$)' "$f" | grep -qvE '^[[:space:]]*(export[[:space:]]+)?(PROJECT|OMAC)_[A-Z0-9_]+=' \
      && odd="$odd projects/${f##*/}"
  done
  printf '{"projects": [%s]}' "$items" | project_settings_call import >/dev/null || { echo "omac: the project files could not be taken into the settings: they stay in $(short_path "$dir")" >&2; return 1; }
  target="$OMAC_HOME/projects.migrated-$(date +%F)"
  while [ -e "$target" ]; do target="$target-1"; done
  mv "$dir" "$target" || return 1
  echo "omac: $n project file(s) taken into the projects' settings; the files are kept in $(short_path "$target")"
  [ -z "$odd" ] || {
    echo "omac: lines of$odd are not project settings and were not taken: see $(short_path "$target")" >&2
    inbox_post_omac "" "Project files with lines omac did not take" "The projects' settings now live in omac (Settings › Projects, omac project show). These files had lines that are no setting, not taken:$odd. They are kept in $(short_path "$target")." 2>/dev/null
  }
  return 0
}

# Every project, one path per line: declared ones first, then the other repos of the declared projects (#1526, kind
# repo: each one runs, under its project's label), then those found that none of them already covers (#1527): the
# folders under the projects dir and the git repos under it and the dev dir (only the git repos when both are one).
project_paths() {
  local f label path seen="" dir dev owner role
  project_declared
  while IFS=$'\t' read -r label path; do
    [ -d "$path" ] || continue
    printf 'declared\t%s\n' "$path"; seen="$seen|$path|"
  done <<< "$PROJECT_DECLARED"
  while IFS=$'\t' read -r owner path role; do
    [ -n "$path" ] && [ -d "$path" ] || continue
    case "$seen" in *"|$path|"*) continue ;; esac
    printf 'repo\t%s\n' "$path"; seen="$seen|$path|"
  done <<< "$(project_repos)"
  dir=$(project_realpath "$(projects_dir)")
  dev=$(project_realpath "$(projects_dev_dir)")
  for f in "$dir"/* "$dev"/*; do
    [ -d "$f" ] || continue
    if [ -d "$f/.git" ] && project_has_repo "$f"; then :
    elif [ "${f%/*}" != "$dir" ] || [ "$dir" = "$dev" ] || project_has_repo "$f"; then continue; fi
    path=$(project_realpath "$f")
    case "$seen" in *"|$path|"*) continue ;; esac
    printf 'found\t%s\n' "$path"; seen="$seen|$path|"
  done
}

# Every project, `label<TAB>path`: its declared name, else its folder's; a repo of a project (#1526), `label › role`.
project_labels() {
  local kind path label name root line
  project_declared
  project_paths | while IFS=$'\t' read -r kind path; do
    label="${path##*/}"
    if [ "$kind" = repo ] && line=$(project_repo_line "$path") && [ -n "$line" ]; then
      while IFS=$'\t' read -r name root; do
        [ "$root" = "${line%%$'\t'*}" ] && { label="$name"; break; }
      done <<< "$PROJECT_DECLARED"
      line="${line#*$'\t'}"; label="$label › ${line%%$'\t'*}"
    fi
    [ "$kind" != declared ] || while IFS=$'\t' read -r name root; do
      [ "$root" = "$path" ] && { label="$name"; break; }
    done <<< "$PROJECT_DECLARED"
    printf '%s\t%s\n' "$label" "$path"
  done
}

# Per-checkout memory, one `path<TAB>value` line each: the env and the agent.
project_kv_get() {
  local v="" path value file
  file="$(project_state "$1")"
  [ -f "$file" ] && while IFS=$'\t' read -r path value; do
    [ "$path" = "$PROJECT_PATH" ] && v="$value"
  done < "$file"
  printf '%s' "${v:-${2:-}}"
}

# Under a lock, through a file of its own: two starts at once (a cockpit job and
# the loop) both keep their line.
project_kv_set() {
  local f tmp status
  f="$(project_state "$1")"
  lock_take "$f.lock" 30 30 || return 1
  tmp=$(tmp_beside "$f") \
    && { awk -F'\t' -v p="$PROJECT_PATH" '$1 != p' "$f" 2>/dev/null; printf '%s\t%s\n' "$PROJECT_PATH" "$2"; } > "$tmp" \
    && mv "$tmp" "$f"
  status=$?
  [ -z "${tmp:-}" ] || rm -f "$tmp"
  lock_drop "$f.lock"
  return "$status"
}

# project_move_source OLD [ROLE]: the folder `omac project move` moves: the repo of ROLE in the project OLD (its label or
# its path), else the declared project of label OLD, else the path OLD.
project_move_source() {
  local old="$1" role="${2:-}" root
  project_declared
  root=$(printf '%s\n' "$PROJECT_DECLARED" | awk -F'\t' -v l="$old" '$1 == l { print $2; exit }')
  [ -n "$root" ] || root=$(project_realpath "$old")
  [ -n "$role" ] || { printf '%s' "$root"; return; }
  project_repos | awk -F'\t' -v r="$root" -v role="$role" '$1 == r && $3 == role { print $2; found = 1; exit } END { exit !found }' \
    || { echo "No repo $role in the project at $(short_path "$root"): omac project show lists them" >&2; return 1; }
}

# project_move OLD NEW [--repo ROLE] (#1528): a project's folder, or the checkout of one of its repos, moved to NEW, and
# every path of it in omac.db with it (packages/base/core/projectMove.ts, after a copy in STATE/backups/); then the bricks
# above follow (OMAC_HOOKS_PROJECT_MOVE FROM TO: the code's worktrees and compose name, the agents' memory and
# transcripts), before OLD is a link again so that git sees its worktrees' links broken and repairs them. A
# link OLD → NEW stays for the transition; moving NEW back onto that link takes it away and puts everything back. Refused
# while an agent of it works (OMAC_HOOKS_PROJECT_BUSY prints it).
project_move() {
  local old="" new="" role="" from to busy undo="" out
  while [ $# -gt 0 ]; do
    case "$1" in
      --repo) role="${2:-}"; shift 2 || { echo "usage: omac project move OLD NEW [--repo ROLE]" >&2; return 1; } ;;
      *) if [ -z "$old" ]; then old="$1"; elif [ -z "$new" ]; then new="$1"; else old=""; break; fi; shift ;;
    esac
  done
  [ -n "$old" ] && [ -n "$new" ] || { echo "usage: omac project move OLD NEW [--repo ROLE]" >&2; return 1; }
  from=$(project_move_source "$old" "$role") || return 1
  to="${new/#\~/$HOME}"
  [ "${#to}" -le 1 ] || to="${to%/}"
  case "$to" in /*) ;; *) to="$PWD/$to" ;; esac
  [ -d "$from" ] && [ ! -L "$from" ] || { echo "No folder at $(short_path "$from")" >&2; return 1; }
  if [ -L "$to" ] && [ "$(project_realpath "$to")" = "$from" ]; then undo=1
  elif [ -e "$to" ] || [ -L "$to" ]; then echo "$(short_path "$to") already exists" >&2; return 1; fi
  [ -d "$(dirname "$to")" ] || { echo "No folder $(short_path "$(dirname "$to")") to move into" >&2; return 1; }
  if busy=$(hooks_first OMAC_HOOKS_PROJECT_BUSY "$from"); then
    echo "An agent of $(short_path "$from") is working ($busy): stop it, or wait for it, before moving it" >&2
    return 1
  fi
  [ -z "$undo" ] || rm "$to" || return 1
  if ! mv "$from" "$to"; then
    [ -z "$undo" ] || ln -s "$from" "$to"
    return 1
  fi
  # shellcheck disable=SC2086
  if ! out=$(core_node projectMove.ts "$(state_dir)" "$from" "$to" ${OMAC_PROJECT_MOVE_MODULES:-}); then
    mv "$to" "$from"
    [ -z "$undo" ] || ln -s "$from" "$to"
    echo "Could not move $(short_path "$from") in omac.db: nothing moved" >&2
    return 1
  fi
  hooks_run OMAC_HOOKS_PROJECT_MOVE "$from" "$to"
  [ -n "$undo" ] || ln -s "$to" "$from"
  echo "Moved $(short_path "$from") to $(short_path "$to") ($(printf '%s' "$out" | jq -r '.rows') rows; copy of omac.db: $(short_path "$(printf '%s' "$out" | jq -r '.backup')"))"
  [ -n "$undo" ] || echo "$(short_path "$from") is a link to it until you remove it"
}
