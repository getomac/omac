# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/projectmove/ (#1528).
#
#   projectmove/NAME.env   STEP (roundtrip: a declared repo with a worktree, a compose file, state rows, code rows, an
#                          agent's transcripts and memory, refused while an agent works in its worktree, then moved with
#                          `omac project move` and moved back; repo: one repo of a project folder moved with --repo, then
#                          back) in a throwaway HOME
# shellcheck disable=SC1090,SC2016,SC2034

projectmove_db() {
  sqlite3 -batch "$(state_dir)/omac.db" "$1" | sed "s|$PROJECTMOVE_HOME|~|g"
}

projectmove_snapshot() {
  echo "project_settings:"; projectmove_db "SELECT label, root FROM project_settings ORDER BY position" | sed 's/^/  /'
  echo "project_resources:"; projectmove_db "SELECT root, kind, ref FROM project_resources ORDER BY id" | sed 's/^/  /'
  echo "repos, issues, task_leases:"
  projectmove_db "SELECT 'repo', root FROM repos UNION ALL SELECT 'issue', root || '#' || number FROM issues UNION ALL SELECT 'lease', task FROM task_leases" | sed 's/^/  /'
  echo "state rows:"; projectmove_db "SELECT domain, key, data FROM state_rows ORDER BY domain, key" | sed 's/^/  /'
  echo "journal:"; projectmove_db "SELECT root FROM transitions" | sed 's/^/  /'
  echo "projection:"; sed "s|$PROJECTMOVE_HOME|~|g" "$(project_settings_file)" | sed 's/^/  /'
}

projectmove_files() {
  local file
  (cd "$PROJECTMOVE_HOME" && find Dev Projets wt .claude state/omac/memory \( -type l -o -type f \) 2>/dev/null) | while IFS= read -r file; do
    if [ -L "$PROJECTMOVE_HOME/$file" ]; then printf '  %s -> %s\n' "$file" "$(readlink "$PROJECTMOVE_HOME/$file")"
    else case "$file" in .claude/*|state/omac/memory/*) printf '  %s\n' "$file" ;; esac; fi
  done | sed "s|$PROJECTMOVE_HOME|~|g; s|$(claude_project_slug "$PROJECTMOVE_HOME")|~|g" | LC_ALL=C sort
}

projectmove_worktree() {
  echo "worktree: $(git -C "$PROJECTMOVE_HOME/wt/shop-12" status --short --branch 2>&1 | head -1 | sed "s|$PROJECTMOVE_HOME|~|g"), $(sed "s|$PROJECTMOVE_HOME|~|g" "$PROJECTMOVE_HOME/wt/shop-12/.git")"
}

run_projectmove() {
  (
    STEP=roundtrip
    . "$1"
    local home root before after out slug
    home=$(mktemp -d); home=$(cd -P "$home" && pwd)
    PROJECTMOVE_HOME="$home"
    HOME="$home"; XDG_STATE_HOME="$home/state"
    export HOME XDG_STATE_HOME
    unset CLAUDE_CONFIG_DIR OMAC_CLAUDE_DEFAULT_DIR OMAC_AGENT_POOL PROJECT_ROOT PROJECT_PATH PROJECT_CLAUDE_CONFIG_DIR OMAC_PROJECTS_DIR OMAC_DEV_DIR
    claude_accounts() { printf 'claude\t\n'; }
    pool_accounts() { return 0; }
    state_projects() { :; }
    project_arrive() { :; }
    sess_agents() { [ -z "${PROJECTMOVE_WORKING:-}" ] || printf 'working\tshop-12\t%s\tclaude\t\tshop-12\n' "$PROJECTMOVE_WORKING"; }
    mkdir -p "$home/Dev" "$home/Projets" "$home/wt" "$home/.claude/projects"
    case "$STEP" in
      roundtrip) root="$home/Dev/shop" ;;
      repo) root="$home/Projets/agence"; mkdir -p "$root/dev"
        OMAC_SERVE_BIN=true OMAC_SERVE_STATE="$(state_dir)" OMAC_SERVE_TOKEN_FILE="$home/token"
        export OMAC_SERVE_BIN OMAC_SERVE_STATE OMAC_SERVE_TOKEN_FILE ;;
    esac
    local repo="$root"
    [ "$STEP" != repo ] || repo="$root/dev/site"
    mkdir -p "$repo"
    git -C "$repo" init -q && printf 'services:\n  db:\n    image: x\n' > "$repo/compose.yml" && git -C "$repo" add -A && git -C "$repo" commit -qm init
    git -C "$repo" worktree add -q -b 12-task "$home/wt/shop-12" 2>/dev/null
    project_add "$root" shop >/dev/null 2>&1
    printf 'path\troot\tnumber\n%s\t%s\t12\n' "$home/wt/shop-12" "$repo" > "$(state_file tasks.tsv)"
    fixture_seed
    sqlite3 "$(state_dir)/omac.db" "INSERT INTO repos (root, slug, label, repo) VALUES ('$repo', 'shop', 'shop', 'o/shop');
      INSERT INTO issues (root, number, title) VALUES ('$repo', 12, 'Task');
      INSERT INTO task_leases (task, worker, renewed_at, path) VALUES ('$repo#12', 'mac', 1, '$home/wt/shop-12');
      INSERT INTO transitions (domain, key, field, before, after, reason, at, root) VALUES ('tasks', 'k', 'stage', 'a', 'b', 'r', 1, '$repo');"
    slug=$(claude_project_slug "$repo")
    mkdir -p "$home/.claude/projects/$slug" "$XDG_STATE_HOME/omac/memory/$slug"
    printf '{}\n' > "$home/.claude/projects/$slug/session.jsonl"
    printf -- '- a memory\n' > "$XDG_STATE_HOME/omac/memory/$slug/MEMORY.md"
    : > "$XDG_STATE_HOME/omac/memory/$slug.merged"
    before=$(projectmove_snapshot)
    echo "before:"; printf '%s\n' "$before"
    projectmove_worktree
    if [ "$STEP" = roundtrip ]; then
      PROJECTMOVE_WORKING="$home/wt/shop-12"
      project_move "$home/Dev/shop" "$home/Projets/shop" 2>&1 | sed "s|$home|~|g"
      echo "refused: ${PIPESTATUS[0]}, still in place: $([ -d "$home/Dev/shop/.git" ] && [ ! -e "$home/Projets/shop" ] && echo yes || echo no), rows unchanged: $([ "$(projectmove_snapshot)" = "$before" ] && echo yes || echo no)"
      PROJECTMOVE_WORKING=""
    fi
    if [ "$STEP" = repo ]; then
      project_move shop "$home/Projets/agence/dev/www" --repo site 2>&1 | sed "s|$home|~|g; s|move-[0-9TZ]*|move-STAMP|"
    else
      project_move "$home/Dev/shop" "$home/Projets/shop" 2>&1 | sed "s|$home|~|g; s|move-[0-9TZ]*|move-STAMP|"
    fi
    echo "after the move:"; projectmove_snapshot
    echo "files:"; projectmove_files
    echo ".env: $(cat "$(project_realpath "$repo")/.env" 2>/dev/null)"
    projectmove_worktree
    echo "backups: $(find "$(state_dir)/backups" -name 'omac-move-*.db' 2>/dev/null | wc -l | tr -d ' ')"
    if [ "$STEP" = repo ]; then
      project_move shop "$repo" --repo www 2>&1 | sed "s|$home|~|g; s|move-[0-9TZ]*|move-STAMP|"
    else
      project_move "$home/Projets/shop" "$home/Dev/shop" 2>&1 | sed "s|$home|~|g; s|move-[0-9TZ]*|move-STAMP|"
    fi
    after=$(projectmove_snapshot)
    echo "moved back, rows as before: $([ "$after" = "$before" ] && echo yes || { echo no; diff <(printf '%s\n' "$before") <(printf '%s\n' "$after"); })"
    echo "files:"; projectmove_files
    echo ".env: $(cat "$repo/.env" 2>/dev/null || echo none)"
    projectmove_worktree
    rm -rf "$home"
  ) 2>&1
}
