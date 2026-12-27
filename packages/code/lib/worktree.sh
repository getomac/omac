# shellcheck shell=bash
# omac — A worktree ready for its agent: its dependencies installed once per
# lockfile (omac deps), started as soon as the worktree exists, and its front
# on a port of its own, kept between runs, so two worktrees never fight over
# 3000. Sourced by bin/omac.
#
# The install is stamped in node_modules/.omac-deps with the lockfile's
# fingerprint: a missing node_modules, a half-done install or a lockfile
# changed by a rebase are all "not ready", and omac check --fix reinstalls.

# In the order they decide: the first one a checkout has names its package manager (project_package_manager) and stamps its
# install. pnpm's is last: a pnpm run writes one beside another manager's (#2077).
WORKTREE_LOCKFILES="package-lock.json yarn.lock bun.lock bun.lockb pnpm-lock.yaml"

# The fingerprint of checkout $1's dependencies: its lockfile, else its package.json.
worktree_deps_print() {
  local dir="$1" f
  for f in $WORKTREE_LOCKFILES; do
    [ -f "$dir/$f" ] && { git hash-object "$dir/$f"; return; }
  done
  git hash-object "$dir/package.json" 2>/dev/null
}

worktree_deps_stamp() { printf '%s/node_modules/.omac-deps' "$1"; }

# The folders of checkout $1 that get an install: its root with a package.json,
# and each folder one level down with a package.json and a lockfile of its own
# (a repo like omac keeps core/ and web/ apart, with no package.json at the root).
worktree_deps_dirs() {
  local dir="$1" sub lock
  [ -f "$dir/package.json" ] && echo "$dir"
  for sub in "$dir"/*/; do
    sub="${sub%/}"
    [ "${sub##*/}" = node_modules ] && continue
    [ -f "$sub/package.json" ] || continue
    for lock in $WORKTREE_LOCKFILES; do
      [ -f "$sub/$lock" ] && { echo "$sub"; break; }
    done
  done
}

worktree_deps_dir_ready() {
  [ -d "$1/node_modules" ] || return 1
  [ "$(cat "$(worktree_deps_stamp "$1")" 2>/dev/null)" = "$(worktree_deps_print "$1")" ] && return 0
  cmp -s "$1/package-lock.json" "$1/node_modules/.omac-lock" 2>/dev/null
}

# The install commands of checkout $1's folders, for messages.
worktree_deps_cmds() {
  local dir="$1" d rel out=""
  while read -r d; do
    [ -n "$d" ] || continue
    rel="${d#"$dir"}"; rel="${rel#/}"
    out+="${out:+, }$(project_install_cmd "$d")${rel:+ in $rel}"
  done < <(worktree_deps_dirs "$dir")
  printf '%s' "$out"
}

# The lock and the log of checkout $1's install, in the state folder.
worktree_deps_file() {
  local dir; dir=$(project_state deps); mkdir -p "$dir"
  printf '%s/%s.%s' "$dir" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9._-' '-')" "$2"
}

# An install holds the lock of checkout $1: its process is alive, or it took
# the lock less than a minute ago and has not written its pid yet.
worktree_deps_busy() {
  local lock pid
  lock=$(worktree_deps_file "$1" lock)
  [ -d "$lock" ] || return 1
  pid=$(cat "$lock/pid" 2>/dev/null)
  if [ -n "$pid" ]; then kill -0 "$pid" 2>/dev/null
  else [ -z "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ]; fi
}

worktree_deps_lock() {
  local lock; lock=$(worktree_deps_file "$1" lock)
  worktree_deps_busy "$1" && return 1
  rm -rf "$lock"
  mkdir "$lock" 2>/dev/null || return 1
  echo "$$" > "$lock/pid"
}

worktree_deps_unlock() { rm -rf "$(worktree_deps_file "$1" lock)"; }

# The setup command (PROJECT_WORKTREE_SETUP, #1094) runs once per worktree, after the install: its outcome is
# kept in the state folder (never in the worktree, nothing to commit), `ok` or `failed CODE`.
worktree_setup_stamp() { worktree_deps_file "$1" setup; }

# none (no setting, or not a worktree), pending (never ran), ok or failed.
worktree_setup_state() {
  local stamp
  [ -n "$PROJECT_WORKTREE" ] && [ -n "$PROJECT_WORKTREE_SETUP" ] || { echo none; return; }
  stamp=$(cat "$(worktree_setup_stamp "$1")" 2>/dev/null)
  case "$stamp" in ok) echo ok ;; failed*) echo failed ;; *) echo pending ;; esac
}

# none (nothing to install), installing, missing (no node_modules), stale (not
# installed for this lockfile), setup (installed, its setup command not run yet) or ok.
worktree_deps_state() {
  local dir="$1" d state=ok dirs
  dirs=$(worktree_deps_dirs "$dir")
  if [ -z "$dirs" ]; then
    [ "$(worktree_setup_state "$dir")" = pending ] && { worktree_deps_busy "$dir" && echo installing || echo setup; return; }
    echo none; return
  fi
  worktree_deps_busy "$dir" && { echo installing; return; }
  while read -r d; do
    [ -d "$d/node_modules" ] || { echo missing; return; }
    worktree_deps_dir_ready "$d" || state=stale
  done <<< "$dirs"
  [ "$state" = ok ] && [ "$(worktree_setup_state "$dir")" = pending ] && state=setup
  echo "$state"
}

# The setup command at the root of worktree $1 (PROJECT_* loaded), once: its output goes to log $2, the main
# checkout's path is in OMAC_MAIN_CHECKOUT. A failure is an anomaly and an important inbox message; the agent runs anyway. In a trial of the environment (OMAC_ENV_PROOF), its result says it alone.
worktree_setup_run() {
  local dir="$1" log="$2" code body
  [ "$(worktree_setup_state "$dir")" = pending ] || return 0
  echo "omac setup: $PROJECT_WORKTREE_SETUP in $(short_path "$dir")" | tee -a "$log"
  (cd "$dir" && OMAC_MAIN_CHECKOUT="$PROJECT_ROOT" bash -c "$PROJECT_WORKTREE_SETUP") 2>&1 | tee -a "$log"
  code=${PIPESTATUS[0]}
  if [ "$code" = 0 ]; then
    echo ok > "$(worktree_setup_stamp "$dir")"
    anomaly_clear worktree-setup "$dir"
    return 0
  fi
  echo "failed $code" > "$(worktree_setup_stamp "$dir")"
  echo "omac setup: $PROJECT_WORKTREE_SETUP failed ($code) in $(short_path "$dir") (log $log)" | tee -a "$log"
  [ -z "${OMAC_ENV_PROOF:-}" ] || return 1
  anomaly_raise worktree-setup "$dir" "$PROJECT_LABEL" "setup command failed ($code) in $(short_path "$dir"), log $log" each
  body=$(mktemp "${TMPDIR:-/tmp}/omac-setup.XXXXXX") || return 1
  { echo "The worktree setup command (PROJECT_WORKTREE_SETUP) failed with code $code. The agent started anyway."; echo; echo "    $PROJECT_WORKTREE_SETUP"; echo; echo "End of its log ($log):"; echo; tail -n 20 "$log" | sed 's/^/    /'; } > "$body"
  (cd "$dir" && cmd_inbox_post --title "Worktree setup failed in $(basename "$dir")" --body-file "$body" --important) >/dev/null 2>&1
  rm -f "$body"
  return 1
}

# A worktree without node_modules starts from the main checkout's when both
# have the same lockfile: a copy-on-write clone, which costs neither time nor
# disk, and that the install then only checks. On macOS, APFS's clonefile; on
# Linux, a reflink (btrfs, XFS, bcachefs), only once one file of the checkout
# clones into the worktree: on ext4 nothing is copied, the install runs as before.
worktree_deps_seed() {
  local root="$1" dir="$2" probe
  [ ! -e "$dir/node_modules" ] && [ -d "$root/node_modules" ] || return 0
  [ "$(worktree_deps_print "$root")" = "$(worktree_deps_print "$dir")" ] || return 0
  if [ "$(uname)" = Darwin ]; then
    cp -cR "$root/node_modules" "$dir/node_modules" 2>/dev/null || rm -rf "$dir/node_modules"
  else
    probe="$dir/.omac-reflink-probe"
    cp --reflink=always "$root/package.json" "$probe" 2>/dev/null || { rm -f "$probe"; return 0; }
    rm -f "$probe"
    cp -R --reflink=always "$root/node_modules" "$dir/node_modules" 2>/dev/null || rm -rf "$dir/node_modules"
  fi
  rm -f "$(worktree_deps_stamp "$dir")"
}

# The worktree's dependencies (PROJECT_* loaded) ready for its lockfile: an
# install running elsewhere is waited for (15 minutes), else one
# runs here, its output on stdout and in its log. 1 when it failed.
worktree_deps_ensure() {
  local dir="$PROJECT_PATH" log status deadline target
  [ -n "$PROJECT_WORKTREE" ] || return 0
  deadline=$((SECONDS + 900))
  while :; do
    case "$(worktree_deps_state "$dir")" in
      none|ok) return 0 ;;
      installing)
        [ "$SECONDS" -lt "$deadline" ] || { echo "omac deps: the install of $(short_path "$dir") still runs (log $(worktree_deps_file "$dir" log))"; return 1; }
        sleep 2; continue ;;
    esac
    worktree_deps_lock "$dir" && break
    sleep 1
  done
  log=$(worktree_deps_file "$dir" log)
  : > "$log"
  status=0
  while read -r target; do
    worktree_deps_dir_ready "$target" && continue
    worktree_deps_seed "$PROJECT_ROOT${target#"$dir"}" "$target"
    echo "omac deps: $(project_install_cmd "$target") in $(short_path "$target")"
    (cd "$target" && bash -c "$(project_install_cmd "$target")") 2>&1 | tee -a "$log"
    if [ "${PIPESTATUS[0]}" = 0 ] && [ -d "$target/node_modules" ]; then
      worktree_deps_print "$target" > "$(worktree_deps_stamp "$target")"
    else
      echo "omac deps: $(project_install_cmd "$target") failed in $(short_path "$target") (log $log)"
      status=1
    fi
  done < <(worktree_deps_dirs "$dir")
  [ "$status" = 0 ] && { worktree_setup_run "$dir" "$log" || status=1; }
  worktree_deps_unlock "$dir"
  return "$status"
}

# A new worktree's .env files from its main checkout, and its install started
# in the background: it runs while the agent reads the issue.
worktree_prepare() {
  local root="$1" path="$2"
  project_copy_env "$root" "$path"
  [ -n "$(worktree_deps_dirs "$path")" ] || [ -n "$PROJECT_WORKTREE_SETUP" ] || return 0
  nohup "$OMAC_HOME/bin/omac" deps "$path" >/dev/null 2>&1 &
}

# ── The front's port ────────────────────────────────────────────────────────

# The ports folder's key for the worktree's front (packages/code/lib/docker.sh keeps them):
# worktree fronts and services' ports come from the same range, never shared.
worktree_front_stack() { printf 'front-%s' "$(printf '%s' "$PROJECT_PATH" | tr -c 'A-Za-z0-9._-' '-')"; }

# The port kept for the worktree's front, if any.
worktree_front_port() {
  [ -n "$PROJECT_WORKTREE" ] || return 1
  [ -f "$PROJECT_PATH/package.json" ] || [ -n "$(env_processes)" ] || return 1
  docker_port_kept "$(worktree_front_stack)" front dev
}

# The dev script that command $1 runs (`pnpm run dev`, `npm run dev:staging`…),
# as package.json has it.
worktree_dev_script() {
  local name
  case "$1" in pnpm\ run\ *|npm\ run\ *|yarn\ run\ *|bun\ run\ *) name="${1#* run }" ;; *) return 1 ;; esac
  case "$name" in *" "*|"") return 1 ;; esac
  jq -r --arg s "$name" '.scripts[$s] // empty' "$PROJECT_PATH/package.json" 2>/dev/null | grep .
}

# The program a dev script starts, past its VAR=value and cross-env.
worktree_dev_tool() {
  local word words
  read -ra words <<< "$1"
  for word in ${words[@]+"${words[@]}"}; do
    case "$word" in *=*|cross-env|dotenv|--) continue ;; esac
    printf '%s' "${word##*/}"; return
  done
}

# The port the main checkout's front takes: the script's own -p/--port, else
# PORT in its .env, else its tool's default.
worktree_front_main_port() {
  local script="$1" port
  port=$(printf '%s' "$script" | sed -nE 's/.*(-p|--port)[ =]+([0-9]+).*/\2/p')
  [ -n "$port" ] || port=$(sed -nE 's/^PORT=["'\'']?([0-9]+).*/\1/p' "$PROJECT_ROOT/.env" 2>/dev/null | tail -1)
  [ -n "$port" ] || case "$(worktree_dev_tool "$script")" in
    next|nuxt|nuxi|remix) port=3000 ;; vite) port=5173 ;; astro) port=4321 ;;
  esac
  printf '%s' "$port"
}

# What puts dev command $1 on port $2: PORT for every server that reads it,
# and --port for Vite, Next, Nuxt and Astro, which do not (Next reads PORT,
# but a -p in its script wins; its last --port wins over it). A script that
# runs several commands, or Vite with a port of its own, gets PORT only. Vite
# also gets --strictPort: on a port taken it stops and says so, instead of
# sliding to the next one, where the relay, the tailnet and the cockpit do not
# look (a 502), and which may be another checkout's.
worktree_front_port_args() {
  local dev="$1" port="$2" script tool strict=""
  script=$(worktree_dev_script "$dev") || return 0
  case "$script" in *"&&"*|*"||"*|*";"*|*"|"*|*"&"*) return 0 ;; esac
  tool=$(worktree_dev_tool "$script")
  case "$tool" in
    next) ;;
    vite|nuxt|nuxi|astro) case " $script " in *" -p "*|*" --port"*) return 0 ;; esac ;;
    *) return 0 ;;
  esac
  [ "$tool" = vite ] && case " $script " in *" --strictPort"*) ;; *) strict=" --strictPort" ;; esac
  case "$dev" in npm\ *) printf ' -- --port %s%s' "$port" "$strict" ;; *) printf ' --port %s%s' "$port" "$strict" ;; esac
}

# Point the worktree's copied .env files at its front's port: the main
# front's localhost URLs and PORT, and the port it had before ($1).
worktree_front_env() {
  local before="$1" port="$2" main f
  main=$(worktree_front_main_port "$(worktree_dev_script "$PROJECT_DEV")")
  env_copied_files | while read -r f; do
    [ -f "$f" ] || continue
    OLD="$main $before" NEW="$port" perl -pi -e '
      BEGIN { @old = grep { length && $_ ne $ENV{NEW} } split / /, $ENV{OLD} }
      for my $p (@old) { s/\b(localhost|127\.0\.0\.1):\Q$p\E(?![0-9])/$1:$ENV{NEW}/g; s/^PORT=(["'\'']?)\Q$p\E(?![0-9])/PORT=$1$ENV{NEW}/ }' "$f"
  done
}

# The worktree's front on its port (PROJECT_* loaded): kept, else claimed in
# OMAC_PORT_RANGE, and its .env files following it when it moves there. A front already running
# from the worktree keeps the port it has.
worktree_front_claim() {
  local before port
  [ -n "$PROJECT_WORKTREE" ] || return 0
  if [ -n "$(env_processes)" ]; then
    [ -n "$(check_front_ports)" ] && [ -n "$(worktree_front_port)" ] || env_processes_claim
    return 0
  fi
  [ -f "$PROJECT_PATH/package.json" ] || return 0
  before=$(worktree_front_port)
  if [ -n "$before" ] && [ -n "$(check_front_ports)" ]; then return 0; fi
  port=$(docker_port_claim "$(worktree_front_stack)" front dev) || return 0
  worktree_front_moves "$port" && worktree_front_env "$before" "$port"
}

# The front does start on port $1: --port goes to it, or it is not Vite, which
# never reads PORT. A Vite pinned by its own script keeps its .env as they are.
worktree_front_moves() {
  [ -n "$(worktree_front_port_args "$PROJECT_DEV" "$1")" ] && return 0
  [ "$(worktree_dev_tool "$(worktree_dev_script "$PROJECT_DEV")")" != vite ]
}

# omac deps [PATH] [--background]
cmd_deps() {
  local path="" background=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --background) background=1 ;;
      -h|--help) echo "omac deps [PATH] [--background]: this worktree's dependencies installed for its lockfile, once"; return 0 ;;
      *) path="$1" ;;
    esac
    shift
  done
  path=$(git -C "${path:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || { echo "omac deps: not in a git checkout"; return 2; }
  if [ -n "$background" ]; then
    nohup "$OMAC_HOME/bin/omac" deps "$path" >/dev/null 2>&1 &
    return 0
  fi
  project_load "$(project_realpath "$path")"
  worktree_deps_ensure
}

# ── What the cockpit reads of a worktree (the primitive git-read) ─────────────

# The base origin/REF of worktree PATH fetched again, once in two minutes at most (its FETCH_HEAD tells): a worker's
# clone or a checkout nobody fetched would count the commits main took since as the task's (#1618). Another base: nothing.
worktree_base_fresh() {
  local fetched
  case "$2" in origin/?*) ;; *) return 0 ;; esac
  fetched=$(git -C "$1" rev-parse --git-path FETCH_HEAD 2>/dev/null) || return 0
  case "$fetched" in /*) ;; *) fetched="$1/$fetched" ;; esac
  [ -z "$(find "$fetched" -mmin -2 2>/dev/null)" ] || return 0
  GIT_TERMINAL_PROMPT=0 git -C "$1" fetch -q origin "${2#origin/}" 2>/dev/null
  return 0
}

# Where the work of the loaded worktree's branch lies, as `EXCLUDE<TAB>FORK`: its commits are EXCLUDE..HEAD, its files the
# diff from FORK. Against its base fetched now; once a merge commit took the branch into that base, against the merge's
# first parent, so that a merged branch keeps the commits and files of its PR (#1618). Fails without a base.
worktree_work_range() {
  local base exclude merge fork
  base=$(project_base "$PROJECT_ROOT" "$PROJECT_BRANCH")
  [ -n "$base" ] || return 1
  worktree_base_fresh "$PROJECT_PATH" "$base"
  exclude="$base"
  if git -C "$PROJECT_PATH" merge-base --is-ancestor HEAD "$base" 2>/dev/null; then
    for merge in $(git -C "$PROJECT_PATH" rev-list --ancestry-path --merges --reverse "HEAD..$base" 2>/dev/null | head -n 500); do
      git -C "$PROJECT_PATH" merge-base --is-ancestor HEAD "$merge^1" 2>/dev/null || { exclude="$merge^1"; break; }
    done
  fi
  fork=$(git -C "$PROJECT_PATH" merge-base "$exclude" HEAD 2>/dev/null) || return 1
  printf '%s\t%s\n' "$exclude" "$fork"
}

# The branch's work against its base, then what is not committed; the diff goes from where
# the branch left its base to the files now, committed or not (a snapshot, packages/code/lib/checkpoint.sh).
worktree_diff() {
  local base range exclude fork now
  project_load "$1"
  base=$(project_base "$PROJECT_ROOT" "$PROJECT_BRANCH")
  fork="" now=""
  if [ -n "$base" ] && range=$(worktree_work_range); then
    exclude="${range%%$'\t'*}" fork="${range#*$'\t'}"
    now=$(checkpoint_tree "$PROJECT_PATH") || now=HEAD
    echo "── $PROJECT_BRANCH vs $base"
    git -C "$PROJECT_PATH" log --oneline "$exclude..HEAD" 2>/dev/null
    echo
    [ -n "$fork" ] && git -C "$PROJECT_PATH" diff --stat "$fork" "$now" 2>/dev/null
  fi
  if [ -n "$(git -C "$PROJECT_PATH" status --porcelain 2>/dev/null | head -1)" ]; then
    echo; echo "── Not committed"
    git -C "$PROJECT_PATH" status --short 2>/dev/null
  fi
  [ -n "$fork" ] && { echo; git -C "$PROJECT_PATH" diff "$fork" "$now" 2>/dev/null | head -1500; }
}

# What commit SHA of the worktree PATH changed, its message then its diff (the card of a batch opens an item's commit).
worktree_commit_diff() {
  project_load "$1"
  git -C "$PROJECT_PATH" cat-file -e "$2^{commit}" 2>/dev/null || { echo "No commit $2 in $PROJECT_PATH"; return 1; }
  git -C "$PROJECT_PATH" show --stat --patch --format='── %h %s%n' "$2" 2>/dev/null | head -1500
}

# The HTML files the branch adds or changes against its base, tracked by git,
# committed or not, one path per line; the cockpit lists them as previews.
worktree_previews() {
  local range fork
  project_load "$1"
  range=$(worktree_work_range) || return 0
  fork="${range#*$'\t'}"
  git -C "$PROJECT_PATH" diff --name-only --diff-filter=AMR "$fork" -- '*.html' '*.htm' 2>/dev/null
}

# The design system's demos the branch adds or changes against its base (#1556), committed or not: the
# page /demo#ID of each demo of a *.demo.tsx file it touched, which opens that demo alone, without a token.
worktree_demo_pages() {
  local range fork file
  project_load "$1"
  range=$(worktree_work_range) || return 0
  fork="${range#*$'\t'}"
  git -C "$PROJECT_PATH" diff --name-only --diff-filter=AMR "$fork" -- '*.demo.tsx' 2>/dev/null | while IFS= read -r file; do
    [ ! -f "$PROJECT_PATH/$file" ] || cat "$PROJECT_PATH/$file"
  done | perl -0777 -ne 'while (/\bid:\s*["\x27]([a-z0-9-]+)["\x27],\s*title:\s*(?:\x27(?:[^\x27\\]|\\.)*\x27|"(?:[^"\\]|\\.)*"|`[^`]*`|t\([^)]*\)),\s*note:/gs) { print "/demo#$1\n" }' | awk '!seen[$0]++'
}

# The git facts of what an agent did (#1047), tab-separated lines the Core reads (core/activity.ts parseGit):
#   commit  sha epoch subject      the branch's commits over its base, the latest first (50 at most), kept once merged
#   file    added removed path     the files it changed against the base, committed or not (200 at most), kept once merged
#   preview path                   the HTML files it added or changed (as `previews`)
#   dirty   XY path                what is not committed yet (50 at most)
# Nothing without a base; nothing is written but the base fetched again (worktree_work_range).
worktree_activity() {
  local range exclude fork
  project_load "$1"
  if range=$(worktree_work_range); then
    exclude="${range%%$'\t'*}" fork="${range#*$'\t'}"
    git -C "$PROJECT_PATH" log -n 50 --format='commit%x09%h%x09%ct%x09%s' "$exclude..HEAD" 2>/dev/null
    git -C "$PROJECT_PATH" diff --numstat --no-renames "$fork" 2>/dev/null | head -n 200 | awk -F'\t' '{ printf "file\t%s\t%s\t%s\n", ($1 == "-" ? 0 : $1), ($2 == "-" ? 0 : $2), $3 }'
    worktree_previews "$1" | sed 's/^/preview\t/'
  fi
  git -C "$PROJECT_PATH" status --short 2>/dev/null | head -n 50 | sed 's/^/dirty\t/'
  return 0
}

# What the cockpit proposes as the message of a commit (#1046), one JSON line: `files` (git status --short of
# the worktree, as `XY path`), `stat` (the last line of git diff HEAD --stat) and `last` (the agent's last answer
# in its transcript, 2000 characters at most). No model is asked: the page cuts the message out of them.
worktree_commit_proposal() {
  local found last
  project_load "$1"
  found=$(transcript_find "$PROJECT_PATH" 2>/dev/null)
  if [ -n "$found" ] && [ -f "${found#*$'\t'}" ]; then
    last=$(transcript_parse "${found#*$'\t'}" "${found%%$'\t'*}" "$PROJECT_PATH" 2>/dev/null \
      | jq -r '[.messages[]? | select(.role == "assistant" and ((.text // "") | length) > 0)] | last | (.text // "")[0:2000]' 2>/dev/null)
  fi
  jq -nc --arg files "$(git -C "$PROJECT_PATH" status --short 2>/dev/null | head -n 200)" \
    --arg stat "$(git -C "$PROJECT_PATH" diff HEAD --stat 2>/dev/null | tail -n 1)" --arg last "${last:-}" \
    '{files: ($files | split("\n") | map(select(. != ""))), stat: $stat, last: $last}'
}

# A worktree of main checkout $1 on branch $2, made by git in
# ~/.omac/worktrees/<project_id>/<branch>: the branch checked out when it exists,
# else created from $3 (a ref) or HEAD. Prints its path.
sess_worktree_create() {
  local root="$1" branch="$2" base="${3:-}" path err
  [ -n "$root" ] && [ -n "$branch" ] || return 1
  path="$HOME/.omac/worktrees/$(project_id "$root")/$(printf '%s' "$branch" | tr '/' '-')"
  mkdir -p "$(dirname "$path")"
  if git -C "$root" rev-parse --verify -q "refs/heads/$branch" >/dev/null; then
    err=$(git -C "$root" worktree add -q "$path" "$branch" 2>&1)
  else
    err=$(git -C "$root" worktree add -q -b "$branch" "$path" ${base:+"$base"} 2>&1)
  fi || { printf '%s\n' "$err" >&2; return 1; }
  printf '%s\n' "$path"
}

# A worktree of main checkout $1 named $2, detached on $3 (a ref), made by git in
# ~/.omac/worktrees/<project_id>/<name>: no branch, the agent makes its own. Prints its path.
sess_worktree_create_detached() {
  local root="$1" name="$2" base="$3" path err
  [ -n "$root" ] && [ -n "$name" ] && [ -n "$base" ] || return 1
  path="$HOME/.omac/worktrees/$(project_id "$root")/$(printf '%s' "$name" | tr '/' '-')"
  [ ! -e "$path" ] || { printf '%s already exists\n' "$path" >&2; return 1; }
  mkdir -p "$(dirname "$path")"
  err=$(git -C "$root" worktree add -q --detach "$path" "$base" 2>&1) || { printf '%s\n' "$err" >&2; return 1; }
  printf '%s\n' "$path"
}
