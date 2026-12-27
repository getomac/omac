# shellcheck shell=bash
# omac — the git of a project folder without a repo at its root (#1525): omac inits it with its .gitignore and commits
# alone after each of its writes (project.yml, routines/, lessons.md, notes.md, memory/), one commit per write under the
# author omac; an edit by hand is committed at the next pass of the scheduler (packages/code/core/register.ts). Never
# pushed: a remote stays the user's choice. Its .git holds the mark omac-folder, so that project_has_repo stays false:
# the folder keeps being a project without a repo (no issues, PRs, worktrees nor loop). What memory/ adds is scanned for
# secrets first (gitleaks when installed, else redact_secrets): a file with one is not committed, and the inbox says so
# once (OMAC_HOOKS_FOLDER_SECRET).

FOLDER_GIT_MARK=omac-folder

PRIM_NAMES="$PRIM_NAMES folder-commit folder-log"
PRIM_IDEMPOTENT="$PRIM_IDEMPOTENT folder-commit folder-log"

# Whether the git at ROOT is omac's own git of a project folder.
folder_git_is() { [ -f "$1/.git/$FOLDER_GIT_MARK" ]; }

folder_git() { git -C "$1" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false "${@:2}"; }

folder_git_ignore_text() {
  cat <<'EOF'
# Written by omac (#1525): what the git of this project folder never keeps.
.omac/
dev/
.env*
memory/*.from-*
project.yml.invalid
*.new
*.[0-9]*.[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]
EOF
}

# The git of the project folder ROOT, made once: git init, the mark, its .gitignore. A folder with a repo of its own is left alone.
folder_git_init() {
  local root="$1"
  if [ -e "$root/.git" ]; then folder_git_is "$root"; return; fi
  git init -q -b main "$root" >/dev/null 2>&1 || git init -q "$root" >/dev/null 2>&1 || return 1
  : > "$root/.git/$FOLDER_GIT_MARK"
  [ -e "$root/.gitignore" ] || folder_git_ignore_text > "$root/.gitignore"
}

# The files under ROOT/files/ larger than OMAC_FOLDER_GIT_MAX_MB written to .git/info/exclude: git never reads them.
folder_git_exclude_large() {
  local root="$1" max="${OMAC_FOLDER_GIT_MAX_MB:-20}" exclude
  case "$max" in ''|*[!0-9]*) max=20 ;; esac
  exclude="$root/.git/info/exclude"
  mkdir -p "$root/.git/info"
  {
    echo "# Files over ${max} MB under files/, left out by omac (OMAC_FOLDER_GIT_MAX_MB)."
    [ -d "$root/files" ] && (cd "$root" && find files -type f -size +"$((max * 1024))"k 2>/dev/null | LC_ALL=C sort | sed 's#^#/#')
  } > "$exclude"
}

# Whether the file FILE holds a secret: gitleaks says so when it is installed, else redact_secrets would mask something.
folder_git_secret() {
  local file="$1"
  if command -v gitleaks >/dev/null 2>&1; then
    gitleaks dir "$file" --no-banner --redact --exit-code 7 >/dev/null 2>&1
    [ $? -eq 7 ]
    return
  fi
  [ "$(redact_secrets < "$file")" != "$(cat "$file")" ]
}

# The staged files of memory/ in ROOT that hold a secret taken out of the index, one per line on stdout.
folder_git_withhold() {
  local root="$1" file
  git -C "$root" diff --cached --name-only --diff-filter=AM -z -- memory | while IFS= read -r -d '' file; do
    folder_git_secret "$root/$file" || continue
    git -C "$root" reset -q -- "$file" >/dev/null 2>&1
    printf '%s\n' "$file"
  done
}

# The files of WITHHELD (one per line) not said yet for their current content, the list kept in .git/omac-withheld;
# a pass that staged other paths keeps what was said.
folder_git_unsaid() {
  local root="$1" withheld="$2" said file sha
  said="$root/.git/omac-withheld"
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    sha=$(git -C "$root" hash-object -- "$file" 2>/dev/null)
    grep -qxF "$file"$'\t'"$sha" "$said" 2>/dev/null && continue
    printf '%s\n' "$file"
    printf '%s\t%s\n' "$file" "$sha" >> "$said"
  done <<< "$withheld"
}

# folder_git_commit ROOT MESSAGE [PATH…]: what changed in the project folder ROOT (only PATH… when given, relative to
# ROOT) committed by omac with MESSAGE, else "Edited by hand: <files>". Nothing for a root that has a repo or no folder.
# Prints the new commit's sha, nothing when there was nothing to commit; 3 when another commit holds the folder.
folder_git_commit() {
  local root="$1" message="$2" lock withheld unsaid files rc=0
  shift 2
  [ -d "$root" ] && ! project_has_repo "$root" || return 0
  folder_git_init "$root" || return 1
  # Nothing to commit: .git left as it is, read without its index's lock (#1744: the pass `projects` runs this on every
  # folder each minute, and a lock or index written there moves .git, which makes observe read the project again).
  # A file kept out as a secret and already said (.git/omac-withheld, same content) is not a change either.
  local changed="" line file
  while IFS= read -r line; do
    file="${line:3}"
    [ -n "$file" ] || continue
    grep -qxF "$file"$'\t'"$(git -C "$root" hash-object -- "$file" 2>/dev/null)" "$root/.git/omac-withheld" 2>/dev/null && continue
    changed=1; break
  done < <(cd "$root" && GIT_OPTIONAL_LOCKS=0 git status --porcelain --untracked-files=all -- "$@" 2>/dev/null)
  [ -n "$changed" ] || return 0
  lock="$root/.git/omac-commit.lock"
  lock_take "$lock" 10 || return 3
  folder_git_exclude_large "$root"
  if [ $# -gt 0 ]; then
    git -C "$root" add -A -- "$@" >/dev/null 2>&1
    git -C "$root" ls-files --error-unmatch .gitignore >/dev/null 2>&1 || git -C "$root" add -- .gitignore >/dev/null 2>&1
  else
    git -C "$root" add -A >/dev/null 2>&1
  fi
  withheld=$(folder_git_withhold "$root")
  if ! git -C "$root" diff --cached --quiet 2>/dev/null; then
    if [ -z "$message" ]; then
      files=$(git -C "$root" diff --cached --name-only | head -n 5 | paste -sd ',' - | sed 's/,/, /g')
      message="Edited by hand: $files"
    fi
    folder_git "$root" commit -q --no-verify -m "$message" >/dev/null 2>&1 || rc=1
    [ "$rc" -ne 0 ] || git -C "$root" rev-parse HEAD
  fi
  unsaid=$(folder_git_unsaid "$root" "$withheld")
  lock_drop "$lock"
  [ -z "$unsaid" ] || hooks_run OMAC_HOOKS_FOLDER_SECRET "$root" "$unsaid" >/dev/null 2>&1
  return "$rc"
}

# folder-commit ROOT MESSAGE [PATH…]: folder_git_commit, its new commit in the result (empty: nothing to commit).
prim_folder_commit() {
  local root="${1:-}" sha rc
  [ -n "$root" ] && [ "${root#/}" != "$root" ] || { prim_refuse 'an absolute project folder'; return; }
  sha=$(folder_git_commit "$@"); rc=$?
  [ "$rc" -ne 3 ] || { PRIM_ERROR='another commit holds the folder'; return 3; }
  [ "$rc" -eq 0 ] || { prim_fail '' "could not commit in $root"; return; }
  prim_done "$(jq -nc --arg commit "$sha" '{commit: $commit, already: ($commit == "")}')"
}

# folder_git_log ROOT [COUNT]: the last COUNT (20) commits of the git of the project folder ROOT, newest first, one
# "sha<TAB>epoch<TAB>author<TAB>subject" line each; nothing when ROOT has no such git.
folder_git_log() {
  local count="${2:-20}"
  folder_git_is "$1" || return 0
  case "$count" in '' | *[!0-9]*) count=20 ;; esac
  git -C "$1" log -n "$count" --format='%h%x09%at%x09%an%x09%s' 2>/dev/null || true
}

# folder-log ROOT [COUNT]: folder_git_log, as {commits: [{sha, at, author, subject}]} (the activity of a project's home page, #1691).
prim_folder_log() {
  local root="${1:-}"
  [ -n "$root" ] && [ "${root#/}" != "$root" ] || { prim_refuse 'an absolute project folder'; return; }
  prim_done "$(folder_git_log "$root" "${2:-20}" | jq -Rsc '{commits: [split("\n")[] | select(length > 0) | split("\t") | {sha: .[0], at: (.[1] | tonumber), author: .[2], subject: (.[3:] | join("\t"))}]}')"
}
