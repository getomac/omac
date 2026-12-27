# shellcheck shell=bash
# omac — Issues, shipping and reviews: everything that goes through gh. Sourced by bin/omac.

# ── Pull request status ─────────────────────────────────────────────────────
#
# One line per open PR of a project: `number<TAB>title<TAB>branch<TAB>ci<TAB>
# review<TAB>mergeable<TAB>draft<TAB>url<TAB>author`, ci being fail, pending,
# pass or none. Empty fields read "-": `read` would merge two tabs in a row.
# OMAC Core writes it (packages/code/core/github.ts).

pr_status_cache() { project_state "prs-$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '_').tsv"; }

# What a PR asks of you, if anything: conflicts, ci (red), changes (requested),
# ready (approved, green, mergeable); empty when it only waits on others.
pr_needs() {
  local ci="$1" review="$2" mergeable="$3" draft="$4"
  if [ "$mergeable" = conflicting ]; then echo conflicts
  elif [ "$ci" = fail ]; then echo ci
  elif [ "$review" = changes_requested ]; then echo changes
  # Approved, or no review required (empty decision); "-" is an empty field.
  elif [ "$mergeable" = mergeable ] && [ "$ci" != pending ] && [ "$draft" != true ] \
       && [ "$review" != review_required ]; then echo ready
  fi
}

pr_needs_label() {
  case "$1" in conflicts) echo conflicts ;; ci) echo "CI ✗" ;; changes) echo "changes requested" ;; ready) echo "ready to merge" ;; esac
}

# What the agent is told for a PR's need (ci, changes, conflicts): the failing
# CI log, the review's comments, or how to resolve the conflict. BRANCH ($4), the
# PR's branch when PATH is not its worktree (a task a worker runs, #1158).
pr_feedback_text() {
  local number="$1" path="$2" need="$3" run log comments inline base text="" push
  project_load "$path"
  [ -z "${4:-}" ] || PROJECT_BRANCH="$4"
  if sess_free "$PROJECT_PATH"; then push=$(prompt_text pr-push-free); else push=$(prompt_text pr-push); fi
  case "$need" in
    ci)
      run=$(cd "$PROJECT_PATH" && gh run list --branch "$PROJECT_BRANCH" --limit 10 \
              --json databaseId,conclusion --jq '[.[] | select(.conclusion == "failure")][0].databaseId' 2>/dev/null)
      log=$([ -n "$run" ] && cd "$PROJECT_PATH" && gh run view "$run" --log-failed 2>/dev/null | tail -200)
      if [ -z "$(printf '%s' "$log" | tr -d '[:space:]')" ]; then
        text=$(prompt_render pr-ci-nolog "push=$push" "number=$number")
      else
        text=$(prompt_render pr-ci-failed "push=$push" "number=$number" "log=$log")
      fi ;;
    changes)
      comments=$(cd "$PROJECT_PATH" && gh pr view "$number" --comments 2>/dev/null)
      inline=$(cd "$PROJECT_PATH" && gh api "repos/{owner}/{repo}/pulls/$number/comments" \
                 --jq '.[] | "- \(.path):\(.line // .original_line // "?") — \(.body)"' 2>/dev/null)
      text=$(prompt_render pr-changes "push=$push" "number=$number" "comments=$comments" "inline=$inline") ;;
    conflicts)
      base=$(cd "$PROJECT_PATH" && gh pr view "$number" --json baseRefName --jq .baseRefName 2>/dev/null)
      base="${base:-main}"
      text=$(prompt_render pr-conflicts "push=$push" "number=$number" "base=$base") ;;
  esac
  printf '%s' "$text"
}

# ── Issues (⌥I) ─────────────────────────────────────────────────────────────
#
# From a GitHub issue to an agent working on it: pick an issue of the active
# project and get a worktree on a branch linked to it (gh issue develop), the
# front running against the env you choose, and the agent started on the issue
# in the mode you pick (packages/agents/lib/modes.sh). An issue
# already in progress just reopens its worktree, unless its agent never got its brief: the Start
# is then played again (agent_start_replay).

# `number<TAB>title<TAB>assignees<TAB>labels` for the open issues, cached five
# minutes so ⌥I opens instantly; `--fresh` refetches.
# `owner/name` of the GitHub repo of the checkout $1: its origin remote tells it
# without a network call; gh is asked only for a remote it cannot read.
github_repo() {
  local url slug=""
  url=$(git -C "$1" remote get-url origin 2>/dev/null)
  case "$url" in
    *github.com[:/]*) slug="${url#*github.com[:/]}"; slug="${slug%/}"; slug="${slug%.git}" ;;
  esac
  case "$slug" in
    */*/*|*/|/*|"") slug="" ;;
    */*) printf '%s' "$slug"; return 0 ;;
  esac
  (cd "$1" && gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null)
}

issue_cache() { project_state "issues-$(state_slug "$1").tsv"; }

issue_list() {
  local cache tmp read=0
  cache=$(issue_cache "$PROJECT_ROOT")
  if [ "${1:-}" = --fresh ] || [ -z "$(find "$cache" -mmin -5 2>/dev/null)" ]; then
    tmp=$(mktemp "$cache.XXXXXX") || return 1
    (cd "$PROJECT_ROOT" && gh issue list --state open --limit 200 \
      --json number,title,assignees,labels \
      --jq '.[] | [(.number | tostring), .title, (.assignees | map(.login) | join(",")), (.labels | map(.name) | join(","))]
            | map(if . == "" then "-" else gsub("[\t\n\r]"; " ") end) | @tsv') \
      > "$tmp" 2>/dev/null && mv "$tmp" "$cache" || { rm -f "$tmp"; read=1; }
  fi
  cat "$cache" 2>/dev/null
  return "$read"
}

# An issue's title: the backlog's, else GitHub's when the cache predates the issue.
issue_title() {
  local title
  title=$(issue_list | awk -F'\t' -v n="$1" '$1 == n { print $2; exit }')
  [ -n "$title" ] || title=$(cd "$PROJECT_ROOT" && gh issue view "$1" --json title --jq .title 2>/dev/null)
  printf '%s' "$title"
}

# You on GitHub: the account of the project at $1 (PROJECT_GH_USER), else
# gh's active one.
gh_login() {
  local f user
  [ -n "${1:-}" ] && user=$(project_gh_user "$1") && [ -n "$user" ] && { printf '%s' "$user"; return; }
  f="$(project_state gh-login)"
  [ -s "$f" ] || env -u GH_TOKEN -u OMAC_GH_USER gh api user --jq .login > "$f" 2>/dev/null
  cat "$f" 2>/dev/null
}

# ── A GitHub account per project ────────────────────────────────────────────
#
# gh runs as its active account, unless the project sets PROJECT_GH_USER to
# another one gh is signed in with: then its gh calls, and its agent's
# session, get that account's token as GH_TOKEN. The active account stays
# what it is for everything else (no gh auth switch). OMAC_GH_USER names the
# account of the GH_TOKEN omac exported, so a GH_TOKEN of your own is left alone.

# The accounts gh is signed in with on github.com, the active one first.
gh_accounts() {
  command -v gh >/dev/null 2>&1 || return 0
  env -u GH_TOKEN -u OMAC_GH_USER gh auth status --hostname github.com 2>&1 \
    | awk '/Logged in to github\.com account/ { for (i = 1; i <= NF; i++) if ($i == "account") users[++n] = $(i + 1) }
           /Active account: true/ { active = users[n] }
           END { if (active != "") print active; for (i = 1; i <= n; i++) if (users[i] != active) print users[i] }'
}

# Make $1, an account gh is signed in with, the active one for every project
# without PROJECT_GH_USER, then ask OMAC Core to read GitHub again at once.
gh_switch() {
  local account="${1:-}"
  [ -n "$account" ] || { echo "usage: omac github switch ACCOUNT" >&2; return 1; }
  gh_accounts | grep -Fxq -- "$account" || { echo "gh is not signed in as $account (omac github status lists the accounts)" >&2; return 1; }
  env -u GH_TOKEN -u OMAC_GH_USER gh auth switch --hostname github.com --user "$account" >/dev/null 2>&1 \
    || { echo "gh could not switch to $account" >&2; return 1; }
  [ "$(gh_accounts | head -1)" = "$account" ] || { echo "gh is still not on $account" >&2; return 1; }
  : > "$(state_file github.request)" 2>/dev/null
  printf '%s\n' "$account"
}

# PROJECT_GH_USER of the project the checkout at $1 belongs to: empty for gh's
# active account; fails when $1 is not in a git repo.
project_gh_user() {
  local root
  [ -e "$1/.git" ] || git -C "$1" rev-parse --git-dir >/dev/null 2>&1 || return 1
  root=$(project_root_of "$(project_realpath "$1")")
  project_setting "$root" PROJECT_GH_USER
}

# GH_TOKEN exported for account $1, or the one omac exported dropped when $1
# is empty (gh's active account). An account gh has no token for is the active one too.
gh_env_use() {
  local user="${1:-}" token
  [ -n "$user" ] && [ "$user" = "${OMAC_GH_USER:-}" ] && [ -n "${GH_TOKEN:-}" ] && return 0
  if [ -n "$user" ] && token=$(env -u GH_TOKEN -u OMAC_GH_USER gh auth token --hostname github.com --user "$user" 2>/dev/null) && [ -n "$token" ]; then
    export GH_TOKEN="$token" OMAC_GH_USER="$user"
  elif [ -n "${OMAC_GH_USER:-}" ]; then
    unset GH_TOKEN OMAC_GH_USER
  fi
  return 0
}

# ── Who signs the commits (#2111) ────────────────────────────────────────────
# Read from git's configuration, never from `git var`: a machine with a full host name gives an address git makes up.
git_identity_set() { ( cd / && command git config --get "user.$1" 2>/dev/null ); }

# `omac github identity`, KEY<TAB>VALUE: state known, or missing with the name and email to propose, what is set already as
# it is (name_set, email_set) and the rest from gh's active account, its private address unless the user types another.
github_identity() {
  local name email id="" login="" full=""
  name=$(git_identity_set name); email=$(git_identity_set email)
  if [ -n "$name" ] && [ -n "$email" ]; then printf 'state\tknown\nname\t%s\nemail\t%s\n' "$name" "$email"; return 0; fi
  IFS=$'\037' read -r id login full < <(env -u GH_TOKEN -u GITHUB_TOKEN gh api user --jq '[.id, .login, (.name // "")] | map(tostring) | join("\u001f")' 2>/dev/null)
  printf 'state\tmissing\nname\t%s\nemail\t%s\n' "${name:-${full:-$login}}" "${email:-${id:+$id+$login@users.noreply.github.com}}"
  [ -z "$name" ] || printf 'name_set\t1\n'
  [ -z "$email" ] || printf 'email_set\t1\n'
}

# `omac github identity-set NAME EMAIL`: git's global identity, only the part that is not set: one already there is never
# replaced.
github_identity_set() {
  local name="${1:-}" email="${2:-}"
  case "$name" in ''|-*|*[\<\>]*|*$'\n'*) echo "a name is needed, without < nor >" >&2; return 1 ;; esac
  [[ "$email" =~ ^[^[:space:]\<\>@-][^[:space:]\<\>@]*@[^[:space:]\<\>@]+$ ]] || { echo "not an email address: $email" >&2; return 1; }
  [ -n "$(git_identity_set name)" ] || command git config --global user.name "$name" || return 1
  [ -n "$(git_identity_set email)" ] || command git config --global user.email "$email"
}

# git asks gh for GitHub's password (gh auth git-credential) once an account is signed in here: gh sets it up by itself only
# in a terminal, where it can ask. What answers for github.com already stays.
github_git_access() {
  [ -z "$(cd / && command git config --get-urlmatch credential.helper https://github.com 2>/dev/null)" ] || return 0
  env -u GH_TOKEN -u GITHUB_TOKEN gh auth setup-git --hostname github.com >/dev/null 2>&1
}

# Every gh call omac makes runs as the account of the repo it runs in ($PWD);
# outside a repo, as the project loaded last.
gh() {
  local user
  user=$(project_gh_user "$PWD") || { command gh "$@"; return; }
  [ "$user" = "${OMAC_GH_USER:-}" ] && { command gh "$@"; return; }
  ( gh_env_use "$user"; command gh "$@" )
}

# Every git call omac makes that talks to the remote runs as the account of the
# repo it runs in (-C DIR, else $PWD): git's credential helper, `gh auth
# git-credential`, answers with GH_TOKEN when it is set, and with gh's active
# account otherwise. Local commands (status, rev-parse…) go straight through.
git() {
  local dir="" sub="" arg skip="" user
  for arg in "$@"; do
    if [ -n "$skip" ]; then
      [ "$skip" = dir ] && dir="$arg"
      skip=""
      continue
    fi
    case "$arg" in
      -C) skip=dir ;;
      -c|--git-dir|--work-tree|--namespace) skip=other ;;
      -*) ;;
      *)
        if [ -z "$sub" ]; then sub="$arg"; continue; fi
        [ "$sub" = remote ] && sub="remote-$arg"
        break ;;
    esac
  done
  case "$sub" in
    fetch|pull|push|ls-remote|clone|remote-update|remote-prune) ;;
    *) command git "$@"; return ;;
  esac
  user=$(project_gh_user "${dir:-$PWD}") || { command git "$@"; return; }
  [ "$user" = "${OMAC_GH_USER:-}" ] && { command git "$@"; return; }
  ( gh_env_use "$user"; command git "$@" )
}

# What OMAC Core syncs, one project per line: `root<TAB>slug<TAB>label<TAB>owner/name<TAB>user<TAB>token<TAB>base`.
# The token is the one of the project's PROJECT_GH_USER (gh's active account when empty);
# Core only runs omac, so this is how it learns who may read which repo.
github_targets() {
  local root label repo user token base tokens=""
  while IFS=$'\t' read -r root label; do
    [ -n "$root" ] || continue
    repo=$(github_repo "$root") || continue
    [ -n "$repo" ] || continue
    user=$(project_gh_user "$root")
    token=$(awk -F'\t' -v u="$user" '$1 == u { print $2; exit }' <<< "$tokens")
    if [ -z "$token" ]; then
      if [ -n "$user" ]; then token=$(env -u GH_TOKEN -u OMAC_GH_USER gh auth token --hostname github.com --user "$user" 2>/dev/null)
      else token=$(env -u GH_TOKEN -u OMAC_GH_USER gh auth token --hostname github.com 2>/dev/null); fi
      tokens="$tokens$user"$'\t'"$token"$'\n'
    fi
    base=$(project_base "$root"); base="${base#origin/}"
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$root" "$(state_slug "$root")" "$label" "$repo" "$user" "$token" "$base"
  done <<< "$(state_gh_projects)"
}

# The worktree (or failing that, the local branch) already started for an
# issue: its branch is named `<number>-…`.
issue_worktree() {
  local grouped
  grouped=$(issue_group_core worktree "$PROJECT_ROOT" "$1") || return 1
  [ -z "$grouped" ] || { printf '%s' "$grouped"; return; }
  project_worktrees "$PROJECT_ROOT" | awk -F'\t' -v n="$1" 'index($2, n "-") == 1 { print $1; exit }'
}

# What issue NUMBER of ROOT asks, as the budget gate hashes it (budget_title_hash, OMAC_HOOKS_TASK_TEXT): its title, then
# its version.
issue_task_text() {
  awk -F'\t' -v n="$2" '$1 == n { print $2; exit }' "$(issue_cache "$1")" 2>/dev/null
  awk -F'\t' -v n="$2" '$1 == n { print $2; exit }' "$(project_state "issue-versions-$(state_slug "$1").tsv")" 2>/dev/null
  return 0
}
OMAC_HOOKS_TASK_TEXT="${OMAC_HOOKS_TASK_TEXT:-} issue_task_text"

# The worktree of issue NUMBER of ROOT, when its task started (budget_held_replay, OMAC_HOOKS_TASK_STARTED).
issue_task_started() { (project_load "$1" >/dev/null 2>&1; issue_worktree "$2"); }
OMAC_HOOKS_TASK_STARTED="${OMAC_HOOKS_TASK_STARTED:-} issue_task_started"

# The Start of issue NUMBER of ROOT the budget gate held, played now (budget_held_replay, OMAC_HOOKS_TASK_START): ROOT NUMBER
# ENV AGENT BASE MODE CHROME AUTO CHANGE HANDOFF STACK EFFORT MODEL, a `-` for an empty field.
issue_task_start() {
  local root="$1" number="$2" env="$3" agent="$4" base="$5" mode="$6" chrome="$7" auto="$8" change="$9" handoff="${10}" stack="${11}" effort="${12}" model="${13}"
  ( export OMAC_BOARD=1 OMAC_STAY=1 OMAC_START_HANDOFF="${handoff/#-/}"
    board_issue start "$root"$'\t'"$number"$'\t'"${env/#-/}"$'\t'"${agent/#-/}"$'\t'"${base/#-/}"$'\t'"${mode/#-/}"$'\t'"${chrome/#-/}"$'\t'"${auto/#-/}"$'\t-\t'"${change/#-/}"$'\t'"${stack/#-/}"$'\t'"${effort/#-/}"$'\t'"${model/#-/}" )
}
OMAC_HOOKS_TASK_START="${OMAC_HOOKS_TASK_START:-} issue_task_start"

issue_group_core() {
  local database
  database=$(state_file omac.db)
  if [ ! -f "$database" ]; then
    case "$1" in numbers|closes) printf '%s\n' "$3" ;; esac
    return 0
  fi
  node --disable-warning=ExperimentalWarning "$OMAC_HOME/packages/code/core/issueGroups.ts" "$(dirname "$database")" "$@"
}

# issue_group_numbers N [BRANCH] [closes]: the members of N's group (N alone outside one); with closes, those its PR closes
# (a batch's done items only, #1250).
issue_group_numbers() { issue_group_core "${3:-numbers}" "$PROJECT_ROOT" "$1" "${2:-}"; }

issue_context() {
  local number members="${OMAC_BATCH_ITEM:-}"
  [ -n "$members" ] || members=$(issue_group_numbers "$1" "${2:-}") || return 1
  for number in $members; do
    (
      cd "$PROJECT_ROOT" || exit 1
      if [ "${3:-all}" != comments ]; then gh issue view "$number" || exit 1; fi
      if [ "${3:-all}" != body ]; then gh issue view "$number" --comments || exit 1; fi
    ) || return 1
  done
}

# The issue's local branch to start on again: never one whose work has landed (a merged PR,
# project_merged_branches), whose worktree the cockpit would clean up at once (#594).
issue_local_branch() {
  local merged
  merged=$(project_merged_branches "$PROJECT_ROOT")
  git -C "$PROJECT_ROOT" for-each-ref --format='%(refname:short)' "refs/heads/$1-*" \
    | { if [ -n "$merged" ]; then grep -vxF -- "$merged"; else cat; fi; } | head -1
  return 0
}

# NAME, or NAME-2, NAME-3…: the first that names no landed branch (the merged lists are read by
# name) and no branch here or on origin, for an issue started again after its PR merged.
issue_branch_fresh() {
  local name="$1" n=2 merged
  merged=$(project_merged_branches "$PROJECT_ROOT")
  while grep -qxF -- "$name" <<< "$merged" \
     || git -C "$PROJECT_ROOT" rev-parse -q --verify "refs/heads/$name" >/dev/null \
     || git -C "$PROJECT_ROOT" rev-parse -q --verify "refs/remotes/origin/$name" >/dev/null; do
    name="$1-$n"; n=$((n + 1))
  done
  printf '%s' "$name"
}

# `123-fix-header-on-mobile`: ASCII, lowercase, dashes, 40 characters at most.
issue_branch_name() {
  local slug
  slug=$(printf '%s' "$2" | iconv -f UTF-8 -t ASCII//TRANSLIT 2>/dev/null || printf '%s' "$2")
  # macOS transliterates é to 'e: drop the accent marks it leaves behind.
  slug=$(printf '%s' "$slug" | tr -d "'\"^\`~?" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-' | sed -E 's/^-+//')
  local max=$((39 - ${#1}))
  # Too long: cut, then drop the word the cut went through.
  [ "${#slug}" -gt "$max" ] && { slug="${slug:0:$((max + 1))}"; slug="${slug%-*}"; }
  slug=$(printf '%s' "$slug" | sed -E 's/-+$//')
  printf '%s-%s' "$1" "${slug:-issue}"
}

# The prompt the agent starts on: the "issue" prompt (omac prompts) with
# {number}, {title}, {repo}, {branch} and {issue} (the issue and its comments)
# filled in. With the short brief (OMAC_TASK_BRIEF=short), "issue-short", which also says the base
# and PATH ($4, the worktree's; on a worker, unknown here: the current directory).
# For an item of a batch (OMAC_BATCH_ITEM=N, else the item `doing` in PATH), the issue N alone and the "batch-item" block
# instead of "issue-group": the batch's progress, N only, omac commits and moves on (docs/BATCH.md § 2).
issue_prompt() {
  local number="$1" title="$2" branch="$3" path="${4:-}" file repo text members base batch="${OMAC_BATCH_ITEM:-}" primary="$1"
  [ -n "$batch" ] || [ -z "$path" ] || batch=$(batch_doing_item "$path")
  if [ -n "$batch" ] && [ "$batch" != "$number" ]; then number="$batch"; title=$(issue_title "$batch"); fi
  local OMAC_BATCH_ITEM="$batch"
  file="$(project_state prompts)"; mkdir -p "$file"; file="$file/$(project_id "$PROJECT_ROOT")-$number.md"
  repo=$(github_repo "$PROJECT_ROOT")
  text=$(issue_context "$number" "$branch") || return 1
  if prompt_brief_short; then
    base=$(project_base "$PROJECT_ROOT" "$branch"); base="${base#origin/}"
    printf '%s\n' "$(prompt_render issue-short "number=$number" "title=$title" "repo=$repo" "branch=$branch" "base=${base:-?}" "path=${path:-the current directory}" "issue=$text")" > "$file"
  else
    printf '%s\n' "$(prompt_render issue "number=$number" "title=$title" "repo=$repo" "branch=$branch" "issue=$text")" > "$file"
  fi
  issue_attachments_fetch "$text" "$number" >> "$file"
  if [ -n "$batch" ]; then
    batch_item_block "$PROJECT_ROOT" "$primary" "$batch" "$path" >> "$file"
  else
    members=$(issue_group_numbers "$number" "$branch") || return 1
    case "$members" in *' '*) prompt_render issue-group "numbers=$members" >> "$file" ;; esac
  fi
  if [ "${PROJECT_QA_CONTRACT:-}" = 1 ] && [ -z "$batch" ]; then
    if prompt_brief_short; then printf '%s\n' "$(prompt_render issue-contract-short "number=$number")"; else prompt_render issue-contract "number=$number"; fi >> "$file"
  fi
  lessons_block "$PROJECT_ROOT" >> "$file"
  same_files_block "$PROJECT_ROOT" "${PROJECT_PATH:-}" >> "$file"
  printf '%s' "$file"
}

# Just one change around the issue, not the issue itself: the issue as context,
# then what to do ($4, a file), done narrowly. The cockpit's "Just a change".
issue_change_prompt() {
  local number="$1" title="$2" branch="$3" change file repo text
  change=$(cat "$4")
  file="$(project_state prompts)"; mkdir -p "$file"; file="$file/$(project_id "$PROJECT_ROOT")-$number-change.md"
  repo=$(github_repo "$PROJECT_ROOT")
  text=$(cd "$PROJECT_ROOT" && gh issue view "$number" 2>/dev/null)
  printf '%s\n' "$(prompt_render change "number=$number" "title=$title" "repo=$repo" "branch=$branch" "issue=$text" "change=$change")" > "$file"
  issue_attachments_fetch "$text" "$number" >> "$file"
  printf '%s' "$file"
}

# What the agent must know of the environment it works in, appended to its
# prompt file: where it is, how its front and back run, how to make
# sure they are up (omac check) before it says anything is broken, and that it
# never stands up another one. PROJECT_* are the worktree's; $1 env, $2 agent.
issue_worktree_context() {
  prompt_brief_short && { issue_worktree_context_short "$@"; return; }
  local env="$1" agent="$2" base port="" shown
  base=$(project_base "$PROJECT_ROOT" "$PROJECT_BRANCH"); base="${base#origin/}"
  worktree_front_claim
  printf '\n## Work environment (omac)\n\n'
  printf -- '- Directory: %s, branch %s (base %s), a worktree of the main checkout %s. Code, commands and tests happen here, never in the main checkout.\n' \
    "$PROJECT_PATH" "$PROJECT_BRANCH" "${base:-?}" "$PROJECT_ROOT"
  printf -- '- Temporary files: %s\n' "$(prompt_text temp-files)"
  if [ "$(project_stack_wait_get)" = off ]; then
    printf -- '- Environment: %s. %s\n' "$env" "$(prompt_text stack-off)"
  else
    printf -- '- Environment: %s. omac is bringing it up in the background while you start: it may take a few minutes to answer, `omac check --wait 180` waits for it. If it does not come up, keep working: `omac check --fix --wait 180` tries again, and a test that needs it is reported as skipped with the cause.\n' "$env"
  fi
  if [ -f "$PROJECT_PATH/package.json" ]; then
    printf -- '- Front: omac runs it in the "dev" window of this worktree'"'"'s tmux session, from this directory, with exactly: `%s`. If it must be restarted, use that command (or `omac check --fix`), never `%s` alone: it would lack this worktree'"'"'s port.\n' \
      "$(project_dev_cmd "$env")" "$PROJECT_DEV"
    if port=$(worktree_front_port); then
      shown=$(front_url "$port")
      printf -- '- Front port: %s, this worktree'"'"'s own, kept between runs: never 3000 or the main checkout'"'"'s. The .env files point at it.\n' "$port"
      printf -- '- Front link: %s%s, the one the cockpit shows me: open it and give it when you write about a page. `omac check` lists the current one first under "Test on".' "$shown" "$PROJECT_URL_PATH"
      [ "$shown" = "http://localhost:$port" ] || printf ' http://localhost:%s also answers from this machine.' "$port"
      printf '\n'
    fi
    printf -- '- Dependencies: omac installs them for the lockfile as soon as the worktree exists (`omac deps`). Before tests, a build or the front, `omac check --wait 180` must show `deps` OK; if not, `omac check --fix --wait 180` reinstalls them. Never delete node_modules.\n'
    [ -z "$PROJECT_WORKTREE_SETUP" ] || printf -- '- Setup: after the install, omac runs this project'"'"'s setup command once in this worktree (generated files, files copied from the main checkout): `omac check` shows its `setup` line. If it failed, do what it did by hand; it does not run again.\n'
  fi
  if [ "$env" = local ] && [ "$PROJECT_DOCKER" = 1 ]; then
    printf -- '- Back: the main checkout'"'"'s compose stack (%s), shared; a worktree never runs `docker compose` on it.\n' "$PROJECT_ROOT"
  fi
  printf '\n%s\n' "$(prompt_text environment)"
  env_proof_block "$PROJECT_ROOT" local
  issue_pr_qa "$env" "$port"
}

# The short brief's environment (OMAC_TASK_BRIEF=short): only what the agent cannot read
# elsewhere, each line when it applies: the env when it is not the local one started with
# it, the project's QA
# procedure. The rest is `omac check` and the skill's environment.md.
issue_worktree_context_short() {
  local env="$1" agent="$2" port="" stack
  stack=$(project_stack_wait_get)
  worktree_front_claim
  case "$stack" in
    off) printf '\nEnvironment: %s. %s\n' "$env" "$(prompt_text stack-off)" ;;
    *) [ "$env" = local ] || printf '\nEnvironment: %s. omac is bringing it up in the background while you start: it may take a few minutes to answer.\n' "$env" ;;
  esac
  if [ "${PROJECT_PR_QA:-}" = 1 ]; then
    [ -f "$PROJECT_PATH/package.json" ] && port=$(worktree_front_port) || port=""
  fi
  env_proof_block "$PROJECT_ROOT" local
  issue_pr_qa "$env" "$port"
}

# The QA procedure the project asked for in its PRs (PROJECT_PR_QA=1): its own
# text, else the suggested one, with the env and the addresses to open filled in.
issue_pr_qa() {
  local env="$1" port="$2" urls="" text
  [ "${PROJECT_PR_QA:-}" = 1 ] || return 0
  [ -n "$port" ] && urls="$(front_url "$port")$PROJECT_URL_PATH"
  text="${PROJECT_PR_QA_TEXT:-$(prompt_text pr-qa)}"
  printf '\n%s\n' "$(prompt_fill "$text" "env=$env" "urls=${urls:-none known yet}")"
}

issue_assign_self() {
  local number="$1"
  (cd "$PROJECT_ROOT" && gh issue edit "$number" --add-assignee @me >/dev/null 2>&1) \
    || echo "GitHub refused the assignment of #$number: started anyway"
  return 0
}

# A choice of issue_start that gave nothing: cancelled in a picker, nothing to
# report; from the cockpit or the loop (omac_board), where nothing is asked, an
# error, so that the loop sees at once the issue did not start.
issue_pick_failed() { ! omac_board; }

# A new issue: env, agent, the branch created on GitHub and linked to the issue
# (the PR then closes it), its worktree, and the agent started on the issue.
issue_start() {
  local number="$1" title="$2" branch base env agent path file local_branch
  PROJECT_TITLE="$PROJECT_LABEL › #$number"
  # The mode (packages/agents/lib/modes.sh): the side panel's, else the agent's default here
  # (`omac modes default`); the side panel's is for this issue only.
  # Just a change (OMAC_START_CHANGE, a file) is the plain prompt.
  PROJECT_AGENT_TEMPLATE="plan-code"
  env=$(project_env_pick task) || { issue_pick_failed; return; }
  local pool_dir="" pool_id="" pool_pick_row=""
  if { [ -z "${OMAC_START_AGENT:-}" ] || [ "$OMAC_START_AGENT" = codex ]; } && pool_pick_row=$(pool_pick "$PROJECT_ROOT" "${OMAC_START_AGENT:-}"); then
    IFS='|' read -r agent pool_dir pool_id <<< "$pool_pick_row"
  elif [ "${OMAC_START_AGENT:-}" = codex ] && [ "${pool_pick_row%%|*}" = exhausted ]; then
    echo "No available Codex account in the pool"; return 1
  else
    pool_pick_row=""
    agent=$(project_agent_pick) || { issue_pick_failed; return; }
  fi
  case "$env" in local) ;; *) grep -qxF -- "$env" <<< "$(project_envs)" || { echo "Unknown environment $env for $PROJECT_LABEL"; return 1; } ;; esac
  project_agent_known "$agent" || { echo "Unknown agent $agent for $PROJECT_LABEL"; return 1; }
  local mode="${OMAC_START_MODE:-}"
  [ -n "$agent" ] && project_issue_agent_set "$agent"
  [ -n "$mode" ] || mode=$(mode_get "$agent")
  [ -n "${OMAC_START_CHANGE:-}" ] && mode=prompt
  local chrome=""
  local auto
  auto=$(project_auto_plan_pick) || { issue_pick_failed; return; }
  OMAC_START_ENV="$env" OMAC_START_AGENT="$agent" OMAC_START_MODE="$mode" OMAC_START_AUTO="$auto" OMAC_START_STACK="${OMAC_START_STACK:-}" OMAC_START_EFFORT="${OMAC_START_EFFORT:-}" OMAC_START_MODEL="${OMAC_START_MODEL:-}" OMAC_START_ACCOUNT_ID="$pool_id" \
    budget_gate "$PROJECT_ROOT" "$number" "$agent" "$mode" || return 0
  PROJECT_AGENT_TEMPLATE=""
  local_branch=$(issue_local_branch "$number")
  if [ -z "$local_branch" ]; then
    git -C "$PROJECT_ROOT" fetch -q origin 2>/dev/null
    base=$(project_base_pick) || { issue_pick_failed; return; }
  fi

  if [ -n "$local_branch" ]; then
    branch="$local_branch"
    path=$(sess_worktree_create "$PROJECT_ROOT" "$branch")
  else
    branch=$(issue_branch_fresh "$(issue_branch_name "$number" "$title")")
    if (cd "$PROJECT_ROOT" && gh issue develop "$number" --name "$branch" --base "$base" >/dev/null 2>&1) \
       && git -C "$PROJECT_ROOT" fetch -q origin "$branch" 2>/dev/null; then
      path=$(sess_worktree_create "$PROJECT_ROOT" "$branch" "origin/$branch")
    else
      notify "OMAC" "Could not link $branch to #$number on GitHub; branching locally"
      path=$(sess_worktree_create "$PROJECT_ROOT" "$branch" "origin/$base")
    fi
  fi
  [ -n "$path" ] || { notify "OMAC" "Could not create the worktree for #$number"; return 1; }
  path=$(project_realpath "$path")
  budget_wait_on "$PROJECT_ROOT" "$number" && budget_unhold "$PROJECT_ROOT" "$number"
  # Never an agent outside its checkout: the path must be a worktree of this project.
  [ -d "$path" ] && [ "$(project_root_of "$path")" = "$PROJECT_ROOT" ] \
    || { notify "OMAC" "$(short_path "$path") is not a worktree of $PROJECT_LABEL: nothing started for #$number"; return 1; }
  agent_start_mark "$path" "$number" "$title" "$branch" "$env" "$agent" "$mode" "$chrome" "$auto"
  git -C "$path" rev-parse --verify -q "refs/remotes/origin/$branch" >/dev/null \
    && git -C "$path" branch -q --set-upstream-to="origin/$branch" 2>/dev/null
  [ -n "$base" ] && project_base_keep "$PROJECT_ROOT" "$branch" "$base"
  ( project_load "$path" >/dev/null 2>&1; issue_start_choices_keep "$agent"; if [ -n "$pool_pick_row" ] || [ "$agent" = codex ]; then project_account_set "$agent:$pool_dir"; fi )
  issue_group_core attach "$PROJECT_ROOT" "$number" "$branch" "$path" || return 1
  loop_autopilot_enroll "$PROJECT_ROOT" "$number" "$title" "$path" "$auto"
  local member members
  members=$(issue_group_numbers "$number" "$branch") || return 1
  for member in $members; do issue_assign_self "$member"; done
  worktree_prepare "$PROJECT_ROOT" "$path"
  issue_start_agent "$path" "$number" "$title" "$branch" "$env" "$agent" "$mode" "" "$chrome" "$auto"
}

# The Start's stack, effort and model choices (OMAC_START_STACK off|bg, on read as bg, OMAC_START_EFFORT low … max|default,
# OMAC_START_MODEL a Claude model, empty or default its mode's; empty:
# the settings, the stack off when no env is named and the project's default env is none) kept for the loaded worktree before anything can hold the Start, so every replay and
# resume reads the same ones (#938). Effort and model are Claude's only.
issue_start_choices_keep() {
  local stack="${OMAC_START_STACK:-}" effort="${OMAC_START_EFFORT:-}"
  case "$stack" in
    on|off|bg) ;;
    *) if [ -z "${OMAC_START_ENV:-}" ] && [ "${PROJECT_START_ENV:-}" = none ]; then stack=off; else stack=$(project_stack_wait_default); fi ;;
  esac
  project_stack_wait_set "$stack"
  if [ "$1" = claude ]; then
    case "$effort" in low|medium|high|xhigh|max|default) ;; *) effort=$(project_claude_effort_default) ;; esac
    project_claude_effort_set "$effort"
    project_claude_model_set "${OMAC_START_MODEL:-}"
  else
    project_claude_effort_set ""
    project_claude_model_set ""
  fi
}

# The contract of mode $2 for agent $1, appended to the issue's prompt: a plain
# prompt has none; AUTO ($3) on, Claude's plan-code
# in autopilot, with what its plan must say to be approved alone.
issue_mode_contract() {
  case "$1:$2" in
    codex:plan|codex:plan-code) prompt_text codex-plan; printf '\n' ;;
    *:prompt) ;;
    *) prompt_known "mode-$2" && printf '%s\n' "$(prompt_text "$(prompt_brief_id "mode-$2")")" ;;
  esac
  if [ "$1:$2" = claude:plan-code ] && [ "${3:-}" = on ]; then printf '\n%s\n' "$(prompt_text mode-plan-code-autopilot)"; fi
  return 0
}

# The issue's agent started in its worktree PATH: its prompt, its env and agent (LIMITS, the
# slot of the old setup audit's findings, passed on); CHROME
# ($9) the slot of the old Chrome choice, passed on empty; AUTO ($10, on or off) whether the task
# is in autopilot (Claude's plan approved as it arrives), remembered the same way.
issue_start_agent() {
  local path="$1" number="$2" title="$3" branch="$4" env="$5" agent="$6" mode="$7" limits="$8" chrome="${9:-}" auto="${10:-}" file
  project_load "$(project_root_of "$path")"
  PROJECT_AGENT_TEMPLATE=""
  if [ -n "${OMAC_START_CHANGE:-}" ] && [ -f "$OMAC_START_CHANGE" ]; then
    file=$(issue_change_prompt "$number" "$title" "$branch" "$OMAC_START_CHANGE")
  else
    file=$(issue_prompt "$number" "$title" "$branch" "$path") || return 1
  fi
  [ -s "${OMAC_START_HANDOFF:-}" ] && printf '\n%s\n' "$(cat "$OMAC_START_HANDOFF")" >> "$file"
  project_load "$path"
  stack_gate "$path" "$number" "$title" "$branch" "$env" "$agent" "$mode" "$limits" "$chrome" "$auto" || return 0
  agent_start_mark "$path" "$number" "$title" "$branch" "$env" "$agent" "$mode" "$chrome" "$auto"
  if [ "$agent" = claude ]; then project_claude_flow_set "$mode"; else project_claude_flow_set ""; fi
  project_kv_set start-mode "$mode"
  [ -n "$(project_kv_get start-at)" ] || project_kv_set start-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  [ -n "$auto" ] || auto=$(project_auto_plan_default)
  if [ "$mode" = plan-code ]; then project_auto_plan_set "$auto"; else project_auto_plan_set ""; fi
  issue_worktree_context "$env" "$agent" >> "$file"
  [ -n "${OMAC_STACK_NOTE:-}" ] && printf '\n%s\n' "$OMAC_STACK_NOTE" >> "$file"
  issue_mode_contract "$agent" "$mode" "$auto" >> "$file"
  task_resources_ask "$path" "$agent" >> "$file"
  proof_report_ask >> "$file"
  project_env_set "$env"
  project_agent_set "$agent"
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"; PROJECT_AGENT_FLOW="$mode"
  project_launch "$env" ""
}

# ── New issue: the idea you type, drafted into a full issue by the agent ─────

# The agent's draft of an issue for $1, the idea as typed: the title on the
# first line, then the body. It reads the code but changes nothing. Prints the
# draft file; an agent that fails leaves the idea as the title, to write by hand.
issue_draft() {
  local idea="$1" file repo prompt out
  file="$(project_state drafts)"; mkdir -p "$file"
  file="$file/$(project_id "$PROJECT_ROOT")-$(date +%Y%m%d-%H%M%S).md"
  repo=$(github_repo "$PROJECT_ROOT")
  prompt=$(prompt_render new-issue "idea=$idea" "repo=$repo" "language=$(agent_language)")

  notify "OMAC" "Drafting the issue…"
  out=$(cd "$PROJECT_ROOT" && claude_account_env "$(project_run_claude_dir "$PROJECT_ROOT")" && printf '%s\n' "$prompt" \
        | ${OMAC_DRAFT_CMD:-claude -p --model claude-sonnet-5-6 --no-session-persistence --strict-mcp-config --disable-slash-commands --allowedTools Read,Grep,Glob} 2>/dev/null)
  out=$(printf '%s\n' "$out" | issue_draft_tidy)
  if [ -n "$(printf '%s' "$out" | tr -d '[:space:]')" ]; then
    printf '%s\n' "$out" > "$file"
  else
    notify "OMAC" "The agent wrote no draft: write it yourself"
    printf '%s\n\n' "$idea" > "$file"
  fi
  printf '%s' "$file"
}

# The agent's answer on stdin as a draft on stdout: its title line, a blank
# line, then the body. The title is the line marked "TITLE:" when there is one;
# otherwise the agent's preamble ("Voici l'issue :", "Here is…", a code fence,
# a lone "#" or "---") is dropped and the first line left is the title. A code
# block wrapping the whole answer is unwrapped. Prints nothing when no line is
# left.
issue_draft_tidy() {
  awk '
    function trimmed(text) { sub(/^[[:space:]]+/, "", text); sub(/[[:space:]]+$/, "", text); return text }
    function is_fence(text) { return trimmed(text) ~ /^(```|~~~)/ }
    function is_preamble(text,   lowered) {
      text = trimmed(text); lowered = tolower(text)
      return text == "" || is_fence(text) || text ~ /:$/ || text ~ /^#+$/ || text ~ /^(-{3,}|\*{3,})$/ \
        || lowered ~ /^(voici|here is|here[^[:alnum:][:space:]]*s)([^[:alnum:]]|$)/
    }
    function title_marker(text,   lowered) {
      lowered = tolower(trimmed(text)); gsub(/\*/, "", lowered)
      return lowered ~ /^(title|titre)[[:space:]]*:/
    }
    function title_of(text) {
      text = trimmed(text); gsub(/\*\*/, "", text)
      if (title_marker(text)) sub(/^[^:]*:/, "", text)
      sub(/^[[:space:]]*#+[[:space:]]*/, "", text)
      return trimmed(text)
    }
    { sub(/\r$/, ""); line[++count] = $0 }
    END {
      first = 1; last = count
      for (index_of_line = 1; index_of_line <= count; index_of_line++)
        if (title_marker(line[index_of_line])) { title = index_of_line; break }
      if (!title) {
        for (title = first; title <= last && is_preamble(line[title]); title++) ;
        if (title > last) exit
      }
      for (index_of_line = first; index_of_line < title; index_of_line++) if (is_fence(line[index_of_line])) opened = 1
      while (last > title && trimmed(line[last]) == "") last--
      if (opened && last > title && trimmed(line[last]) ~ /^(```|~~~)$/) last--
      body = title + 1
      while (body <= last && trimmed(line[body]) == "") body++
      while (last >= body && trimmed(line[last]) == "") last--
      print title_of(line[title])
      print ""
      for (index_of_line = body; index_of_line <= last; index_of_line++) print line[index_of_line]
    }
  '
}

# ── The first task of the guided first start (#2102) ────────────────────────

# github_issues ROOT: the last 100 open issues and PRs of the checkout ROOT, as JSON: {on: whether its repo has issues, me:
# the account that reads, items: [{number, title, body, labels, assignees, created, pr, blocked}]}; blocked: an open issue
# blocks it. The PRs tell which issues are already worked on. Fails with gh's last line.
github_issues() {
  local root="$1" repo on list
  [ -d "$root" ] || { echo "usage: omac github issues ROOT" >&2; return 1; }
  command -v gh >/dev/null 2>&1 || { echo "Install gh first: brew install gh" >&2; return 1; }
  repo=$(github_repo "$root")
  [ -n "$repo" ] || { echo "$(short_path "$root") has no GitHub repository" >&2; return 1; }
  on=$(cd "$root" && gh api "repos/$repo" --jq .has_issues 2>&1) || { printf '%s\n' "$on" | tail -n 1 >&2; return 1; }
  [ "$on" != false ] || { echo '{"on":false,"me":"","items":[]}'; return 0; }
  list=$(cd "$root" && gh api "repos/$repo/issues?state=open&per_page=100" --jq '[.[] | {number, title, body: ((.body // "")[:4000]),
      labels: [.labels[].name], assignees: [.assignees[].login], created: .created_at, pr: (.pull_request != null),
      blocked: ((.issue_dependencies_summary.blocked_by // 0) > 0)}]' 2>&1) || { printf '%s\n' "$list" | tail -n 1 >&2; return 1; }
  jq -nc --arg me "$(gh_login "$root")" --argjson items "$list" '{on: true, me: $me, items: $items}'
}

# first_task_pick ROOT FILE: what Claude answers of the issues in FILE (prompt first-task), without any tool, on the account of
# the project ROOT; fails without an answer in 60 s.
first_task_pick() {
  local answer folder rc command=(claude -p --model haiku --no-session-persistence --strict-mcp-config --disable-slash-commands --tools "")
  [ -d "${1:-}" ] && [ -f "${2:-}" ] || { echo "usage: omac github first-task ROOT FILE" >&2; return 1; }
  [ -z "${OMAC_DRAFT_CMD:-}" ] || read -ra command <<< "$OMAC_DRAFT_CMD"
  folder=$(mktemp -d "${TMPDIR:-/tmp}/omac-first-task.XXXXXX") || return 1
  prompt_render first-task "language=$(agent_language)" "issues=$(cat "$2")" > "$folder/prompt"
  answer=$(cd "$folder" && claude_account_env "$(project_run_claude_dir "$1")" && qa_timed 60 "${command[@]}" < "$folder/prompt" 2>/dev/null); rc=$?
  rm -rf "$folder"
  [ "$rc" -eq 0 ] && [ -n "$answer" ] || { echo "Claude did not choose (code $rc)" >&2; return 1; }
  printf '%s\n' "$answer"
}

# Create the issue from a title and a Markdown body, as written (no agent),
# and print its number. Starting on it is the cockpit's side panel's job
# (Create and start opens it on the new issue).
# Fails only when GitHub did not create it, with gh's reason on stderr.
issue_create() {
  local title="$1" body="$2" out url number
  out=$(cd "$PROJECT_ROOT" && printf '%s\n' "$body" | gh issue create --title "$title" --body-file - 2>&1)
  url=$(printf '%s\n' "$out" | grep -E '^https://' | tail -1)
  number="${url##*/}"
  case "$number" in ''|*[!0-9]*)
    printf 'GitHub did not create the issue: %s\n' "${out:-gh wrote nothing}" >&2
    case "$out" in
      *"Could not resolve to a Repository"*|*"Not Found"*)
        printf 'Account used: %s. If it cannot read this repo, pick the right one in the project'"'"'s GitHub account setting, or make it active in Settings › Agents › GitHub.\n' \
          "$(project_gh_user "$PROJECT_ROOT" | grep . || gh_accounts | head -1)" >&2 ;;
    esac
    return 1 ;;
  esac
  issue_list --fresh >/dev/null
  printf '%s\n' "$number"
}

# ── Attachments: images and files of an issue, kept on GitHub ───────────────
#
# GitHub's API cannot attach a file to an issue: omac commits it to its own
# branch of the repo, omac-attachments (an orphan branch, never merged), and
# the issue links to it. Who can read the repo can read its attachments.

issue_attach_branch() { printf '%s' "omac-attachments"; }

# The attachments branch, created with a README when the repo has none yet.
issue_attach_branch_ensure() {
  local repo="$1" branch tree commit
  branch=$(issue_attach_branch)
  (cd "$PROJECT_ROOT" && gh api "repos/$repo/git/ref/heads/$branch") >/dev/null 2>&1 && return 0
  tree=$(cd "$PROJECT_ROOT" && gh api "repos/$repo/git/trees" -f 'tree[][path]=README.md' -f 'tree[][mode]=100644' -f 'tree[][type]=blob' \
    -f "tree[][content]=Files attached to this repo's issues by OMAC. Never merged." --jq .sha 2>/dev/null) || return 1
  commit=$(cd "$PROJECT_ROOT" && gh api "repos/$repo/git/commits" -f message="Attachments of the issues" -f tree="$tree" --jq .sha 2>/dev/null) || return 1
  (cd "$PROJECT_ROOT" && gh api "repos/$repo/git/refs" -f ref="refs/heads/$branch" -f sha="$commit") >/dev/null 2>&1
}

# Commit $1 (a file) as $2 (its name) on the attachments branch and print the
# Markdown that shows it in an issue: an image inline, any other file a link.
issue_attach() {
  local file="$1" name="$2" repo branch safe path request out url
  repo=$(github_repo "$PROJECT_ROOT")
  [ -n "$repo" ] || { echo "No GitHub repo for $PROJECT_LABEL" >&2; return 1; }
  issue_attach_branch_ensure "$repo" || { echo "GitHub refused the branch $(issue_attach_branch)" >&2; return 1; }
  branch=$(issue_attach_branch)
  safe=$(printf '%s' "${name:-$(basename "$file")}" | tr -c 'A-Za-z0-9._-' '-' | sed -E 's/-+/-/g; s/^[-.]+//')
  path="$(date +%Y%m%d-%H%M%S)-$RANDOM/${safe:-file}"
  request=$(mktemp "${TMPDIR:-/tmp}/omac-attach.XXXXXX")
  base64 < "$file" | tr -d '\n' \
    | jq -Rs --arg message "Attach $safe" --arg branch "$branch" '{message: $message, branch: $branch, content: .}' > "$request"
  out=$(cd "$PROJECT_ROOT" && gh api -X PUT "repos/$repo/contents/$path" --input "$request" 2>&1)
  rm -f "$request"
  printf '%s' "$out" | jq -e '.content.path' >/dev/null 2>&1 \
    || { printf 'GitHub did not keep the file: %s\n' "$(printf '%s' "$out" | tail -1)" >&2; return 1; }
  url="https://github.com/$repo/blob/$branch/$path"
  case "$(printf '%s' "$safe" | tr '[:upper:]' '[:lower:]')" in
    *.png|*.jpg|*.jpeg|*.gif|*.webp|*.svg) printf '![%s](%s?raw=true)\n' "$safe" "$url" ;;
    *) printf '[%s](%s)\n' "$safe" "$url" ;;
  esac
}

# The attachments $1 (an issue's text) links to, downloaded for the agent, which
# cannot read a private repo's files from their URL: a line per file, for its
# prompt, or nothing.
issue_attachments_fetch() {
  local text="$1" number="$2" repo branch dir url path file list=""
  repo=$(github_repo "$PROJECT_ROOT")
  [ -n "$repo" ] || return 0
  branch=$(issue_attach_branch)
  dir="$(project_state attachments)/$(basename "$PROJECT_ROOT")-$number"
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    path="${url#"https://github.com/$repo/blob/$branch/"}"
    file="$dir/${path//\//-}"
    mkdir -p "$dir"
    [ -s "$file" ] || (cd "$PROJECT_ROOT" && gh api "repos/$repo/contents/$path?ref=$branch" -H "Accept: application/vnd.github.raw") > "$file" 2>/dev/null \
      || { rm -f "$file"; continue; }
    list="$list- $file"$'\n'
  done <<< "$(printf '%s' "$text" | grep -oE "https://github\.com/$repo/blob/$branch/[A-Za-z0-9._/-]+" | sort -u)"
  [ -n "$list" ] && printf '\nThe issue'"'"'s attachments, downloaded for you (read the images):\n%s' "$list"
}

# The issues live in the cockpit (docs/COCKPIT.md). The
# backlog opens unfolded, the side panel on the first issue of the active
# project (or ROOT), on its Start section; n / ⌘N there drafts a new one.
cmd_issue() {
  omac_path
  local root="${1:-}" current
  command -v gh >/dev/null 2>&1 || { notify "OMAC" "⌥I needs the GitHub CLI: brew install gh"; return 1; }
  if [ -n "$root" ]; then
    root=$(dashboard_main_of "$(project_realpath "$root")")
  else
    current=$(cat "$(project_state project-current)" 2>/dev/null)
    [ -n "$current" ] && root=$(dashboard_main_of "$current")
  fi
  cmd_dashboard --issues "$root"
}

# An issue of the backlog (packages/code/lib/board.sh): N starts on it, or opens its
# worktree when there is one; open<TAB>N shows it in the browser.
issue_act() {
  local lock rc=0
  if budget_wait_on "$1" "$2"; then
    lock="$(budget_dir)/start-$(budget_key "$1" "$2").lock"
    lock_take "$lock" 0 || { echo "#$2 is already starting"; return 0; }
    issue_act_locked "$@" || rc=$?
    lock_drop "$lock"
    return "$rc"
  fi
  issue_act_locked "$@"
}

issue_act_locked() {
  local root="$1" choice="$2" number title path
  project_load "$root"
  case "$choice" in
    open$'\t'*)
      local url
      url=$(cd "$PROJECT_ROOT" && gh issue view "${choice#open$'\t'}" --json url --jq .url)
      if on_linux; then linux_open_url "$url"; else open -a "$(browser_app)" "$url"; fi
      return ;;
  esac
  number="$choice"
  title=$(issue_title "$number")
  path=$(issue_worktree "$number") || return 1
  if [ -n "$path" ]; then
    path=$(project_realpath "$path")
    if agent_start_unbriefed "$path"; then agent_start_replay "$path"; else project_open "$path"; fi
  else
    issue_start "$number" "$title"
  fi
}

# ── Ship ────────────────────────────────────────────────────────────────────
#
# Close the loop ⌥I opened: push a worktree's branch and open its pull request,
# titled after the issue and closing it, then show it in the browser. A branch
# that already has an open PR is pushed and its PR shown.

# From the cockpit or in the background (OMAC_STAY): no browser at all.
ship_open_url() {
  local browser; browser="$(browser_app)"
  omac_stay && return 0
  on_linux && { linux_open_url "$1"; return; }
  browser_focus_tab "${1%/}" && return 0
  if is_chromium "$browser" && [ -n "${OMAC_BROWSER_PROFILE:-}" ]; then
    open -na "$browser" --args --profile-directory="$OMAC_BROWSER_PROFILE" "$1"
  else
    open -a "$browser" "$1"
  fi
}

# The PR's title and body (sets title and body): the agent's brief (omac
# report) with the commits made after it, else the issue's title and the
# commits; "Closes #$2" unless the body already closes it. The commits are
# read in $3 up to $4 (the worktree and HEAD, by default).
ship_pr_text() {
  local base="$1" number="$2" repo="${3:-$PROJECT_PATH}" tip="${4:-HEAD}" range brief_at later members summary
  range="origin/$base..$tip"; git -C "$repo" rev-parse -q --verify "origin/$base" >/dev/null || range="$base..$tip"
  title=$(proof_report_get pr.title)
  [ -n "$title" ] || { [ -n "$number" ] && title=$(cd "$PROJECT_ROOT" && gh issue view "$number" --json title --jq .title 2>/dev/null); }
  [ -n "$title" ] || title=$(git -C "$repo" log -1 --format=%s "$tip")
  if body=$(proof_report_get pr.body); then
    brief_at=$(proof_report_get pr.at)
    later=$(git -C "$repo" log --reverse --format='%ct %s' "$range" 2>/dev/null \
              | awk -v at="$brief_at" '$1 > at { sub(/^[0-9]+ /, "- "); print }')
    [ -n "$later" ] && body="$body

### Since then

$later"
  else
    body=$(git -C "$repo" log --reverse --format='- %s' "$range" 2>/dev/null)
    summary=$(jq -r '.summary // empty' "$(proof_dir "$PROJECT_PATH")/report.json" 2>/dev/null)
    [ -z "$summary" ] || body="$summary

### Commits

$body"
  fi
  members=""
  [ -z "$number" ] || members=$(issue_group_numbers "$number" "$PROJECT_BRANCH" closes) || return 1
  for number in $members; do
    ! printf '%s' "$body" \
    | grep -qiE "(close[sd]?|fix(e[sd])?|resolve[sd]?):? +([[:alnum:]_.-]+/[[:alnum:]_.-]+)?#$number([^0-9]|$)" \
    && body="Closes #$number

$body"
  done
  return 0
}

# ship_remote PATH ROOT BRANCH [draft]: the PR of a task a worker runs and pushed (#1156), opened from the main checkout ROOT
# with the branch as origin has it, a draft with draft; PATH, the worktree on the worker, names its relayed report (the PR's brief). Prints
# `URL<TAB>1` once opened, `URL<TAB>0` for the PR already open; a reason and 1 when it could not.
ship_remote() {
  local path="$1" root="$2" branch="$3" base number url title body brief_at draft=""
  [ "${4:-}" = draft ] && draft="--draft"
  project_load "$root" >/dev/null 2>&1 || { echo "no project at $root"; return 1; }
  git -C "$root" fetch -q origin "$branch" 2>/dev/null || { echo "$branch is not on origin"; return 1; }
  base=$(project_base "$root" "$branch"); base="${base#origin/}"
  url=$(cd "$root" && gh pr view "$branch" --json url,state --jq 'select(.state == "OPEN") | .url' 2>/dev/null)
  [ -z "$url" ] || { printf '%s\t0\n' "$url"; return 0; }
  PROJECT_PATH="$path"; PROJECT_BRANCH="$branch"
  number=$(printf '%s' "$branch" | sed -nE 's/^([0-9]+)-.*/\1/p')
  ship_pr_text "$base" "$number" "$root" "origin/$branch" || { echo "could not write the PR of $branch"; return 1; }
  brief_at=$(proof_report_get pr.at) || brief_at=""
  url=$(cd "$root" && gh pr create --base "$base" --head "$branch" --assignee @me --title "$title" --body "$body" $draft 2>&1 | grep -v '^[[:space:]]*$' | tail -1)
  case "$url" in https://*) ;; *) echo "could not open a PR for $branch${url:+: $url}"; return 1 ;; esac
  [ -z "$brief_at" ] || echo "$brief_at" > "$(proof_dir "$path")/pr-shipped"
  notify "OMAC" "PR opened: $title"
  printf '%s\t1\n' "$url"
}

# The first line of a failed push that says why: git's own words, without its hints, or the
# hook's, without its information lines (gitleaks' INF, #1949); secrets masked. A refusal GitHub gives no
# reason for says so (#1036), rather than its bare `[remote rejected] … (failed)`.
ship_push_error() {
  local out
  out=$(cat)
  if ship_push_refused_without_reason "$out"; then
    echo "GitHub refused the push without giving a reason, $SHIP_PUSH_TRIES times: probably a passing error on its side, just deliver again"
    return
  fi
  sed -E $'s/\033\\[[0-9;]*m//g; s/^[0-9]{1,2}:[0-9]{2}[AP]M ([A-Z]{3} )/\\1/' <<< "$out" \
    | grep -vE '^(To |hint:|(INF|DBG|TRC) |remote:[[:space:]]*$)' | sed -E 's/^((error|fatal):|WRN) //' | redact_secrets | awk 'NF { print; exit }'
}

SHIP_PUSH_TRIES=3

ship_push_refused_without_reason() {
  grep -qE '\[remote rejected\].*\(failed\)' <<< "$1" && ! grep -q '^remote:' <<< "$1"
}

# Whether a failed push's OUTPUT is worth trying again: a refusal without reason, a 5xx, the network.
ship_push_transient() {
  ship_push_refused_without_reason "$1" \
    || grep -qE 'The requested URL returned error: 5|Could not resolve host|RPC failed' <<< "$1"
}

# ship_push_retrying DIR ARGS…: `git -C DIR push ARGS…`, tried again up to twice when it fails for a passing
# reason (ship_push_transient). Prints the last attempt's output, returns its status.
ship_push_retrying() {
  local dir="$1" out attempt=1
  shift
  while :; do
    out=$(git -C "$dir" push "$@" 2>&1) && { printf '%s' "$out"; return 0; }
    if [ "$attempt" -ge "$SHIP_PUSH_TRIES" ] || ! ship_push_transient "$out"; then printf '%s\n' "$out"; return 1; fi
    sleep $((attempt * 5))
    attempt=$((attempt + 1))
  done
}

# Push and open the PR for the worktree at $1; $2 = draft for a draft PR.
ship() {
  local base number title body url draft="" shipped brief_at open_pr created author report_at summary push_remote push_merge push_out remote_tip remote_branch pr_known=1 missing commit
  project_load "$1"
  [ "${2:-}" = draft ] && draft="--draft"
  if [ -z "$PROJECT_BRANCH" ]; then notify "OMAC" "$PROJECT_TITLE is not on a branch"; return 1; fi
  if [ -n "$(git -C "$PROJECT_PATH" status --porcelain)" ]; then
    notify "OMAC" "$PROJECT_TITLE has uncommitted changes: commit them first"; return 1
  fi
  base=$(project_base "$PROJECT_ROOT" "$PROJECT_BRANCH"); base="${base#origin/}"; base="${base:-main}"
  if [ "$(git -C "$PROJECT_PATH" rev-list --count "$base..HEAD" 2>/dev/null)" = 0 ] \
     && [ "$(git -C "$PROJECT_PATH" rev-list --count "origin/$base..HEAD" 2>/dev/null)" = 0 ]; then
    notify "OMAC" "Nothing to ship: $PROJECT_BRANCH has no commits over $base"; return 1
  fi

  push_remote=$(git -C "$PROJECT_PATH" config "branch.$PROJECT_BRANCH.remote")
  push_merge=$(git -C "$PROJECT_PATH" config "branch.$PROJECT_BRANCH.merge")
  case "$push_merge" in
    refs/pull/*) notify "OMAC" "$PROJECT_BRANCH is a fork's PR whose author closed edits by maintainers: nothing pushed"; return 1 ;;
  esac
  if ! open_pr=$(cd "$PROJECT_PATH" && gh pr view --json url,state,createdAt,author \
              --jq 'select(.state == "OPEN") | "\(.url)\t\(.createdAt | fromdateiso8601)\t\(.author.login)"' 2>&1); then
    case "$open_pr" in *"no pull requests found"*) ;; *) pr_known="" ;; esac
    open_pr=""
  fi
  IFS=$'\t' read -r url created author <<< "$open_pr"
  if [ -n "$push_remote" ] && [ "$push_remote" != origin ] && [ -n "$push_merge" ]; then
    push_out=$(ship_push_retrying "$PROJECT_PATH" -q "$push_remote" "HEAD:$push_merge") \
      || { notify "OMAC" "Could not push $PROJECT_BRANCH to $push_remote: $(ship_push_error <<< "$push_out")"; return 1; }
  else
    remote_branch="${push_merge#refs/heads/}"; remote_branch="${remote_branch:-$PROJECT_BRANCH}"
    remote_tip=$(git -C "$PROJECT_PATH" rev-parse -q --verify "refs/remotes/origin/$remote_branch") || remote_tip=""
    if [ -n "$remote_tip" ] && ! git -C "$PROJECT_PATH" merge-base --is-ancestor "$remote_tip" HEAD; then
      if [ "$remote_branch" = "$base" ]; then
        notify "OMAC" "origin/$remote_branch is the base branch: omac never force-pushes it"; return 1
      fi
      if [ -z "$pr_known" ]; then
        notify "OMAC" "GitHub did not say whose PR $PROJECT_BRANCH is: omac never force-pushes it without knowing"; return 1
      fi
      if [ -n "$author" ] && [ "$author" != "$(gh_login "$PROJECT_ROOT")" ]; then
        notify "OMAC" "$PROJECT_BRANCH is the PR of $author: omac never force-pushes it"; return 1
      fi
      # Only a rebase is forced: each commit origin has and HEAD lacks must be in HEAD as the
      # same change. A reviewer's commit (a suggestion committed on GitHub, Update branch) that
      # a fetch brought into the lease would be lost otherwise.
      missing=$(git -C "$PROJECT_PATH" cherry HEAD "$remote_tip" 2>/dev/null | awk '$1 == "+" { print $2 }' \
        | while read -r commit; do git -C "$PROJECT_PATH" log -1 --format=%s "$commit"; done | head -n 3 | paste -sd ';' -)
      if [ -n "$missing" ]; then
        notify "OMAC" "origin/$remote_branch has commits $PROJECT_BRANCH lacks ($missing): nothing pushed; merge or rebase them in first"; return 1
      fi
      push_out=$(ship_push_retrying "$PROJECT_PATH" -q --force-with-lease="$remote_branch:$remote_tip" -u origin "HEAD:refs/heads/$remote_branch") \
        || {
          case "$push_out" in
            *"stale info"*) notify "OMAC" "origin/$remote_branch changed since the rebase: nothing pushed" ;;
            *) notify "OMAC" "Could not push $PROJECT_BRANCH: $(ship_push_error <<< "$push_out")" ;;
          esac
          return 1
        }
    else
      push_out=$(ship_push_retrying "$PROJECT_PATH" -q -u origin HEAD) \
        || { notify "OMAC" "Could not push $PROJECT_BRANCH: $(ship_push_error <<< "$push_out")"; return 1; }
    fi
  fi

  number=$(printf '%s' "$PROJECT_BRANCH" | sed -nE 's/^([0-9]+)-.*/\1/p')
  shipped="$(proof_dir "$PROJECT_PATH")/pr-shipped"
  brief_at=$(proof_report_get pr.at) || brief_at=""
  if [ -z "$url" ]; then
    ship_pr_text "$base" "$number" || return 1
    url=$(cd "$PROJECT_PATH" && gh pr create --base "$base" --head "$PROJECT_BRANCH" --assignee @me \
            --title "$title" --body "$body" $draft 2>&1 | grep -v '^[[:space:]]*$' | tail -1)
    case "$url" in https://*) ;; *) notify "OMAC" "Could not open a PR for $PROJECT_BRANCH${url:+: $url}"; return 1 ;; esac
    [ -n "$brief_at" ] && echo "$brief_at" > "$shipped"
    notify "OMAC" "PR opened: $title"
  elif [ -n "$author" ] && [ "$author" != "$(gh_login "$PROJECT_ROOT")" ]; then
    report_at=$(proof_report_get at) || report_at=""
    summary=$(proof_report_get summary) || summary=""
    if [ -n "$report_at" ] && [ -n "$summary" ] && [ "$report_at" -gt "$(cat "$shipped" 2>/dev/null || echo 0)" ]; then
      (cd "$PROJECT_PATH" && gh pr comment "$url" --body "$summary" >/dev/null 2>&1) \
        || { notify "OMAC" "Pushed, but could not comment on the PR of $PROJECT_BRANCH"; ship_open_url "$url"; return 1; }
      echo "$report_at" > "$shipped"
      notify "OMAC" "Pushed and commented on the PR of $PROJECT_BRANCH"
    else
      notify "OMAC" "Pushed to the open PR of $PROJECT_BRANCH"
    fi
  elif [ -n "$brief_at" ] && [ "$brief_at" -gt "$created" ] \
       && [ "$brief_at" -gt "$(cat "$shipped" 2>/dev/null || echo 0)" ]; then
    ship_pr_text "$base" "$number" || return 1
    (cd "$PROJECT_PATH" && gh pr edit "$url" --title "$title" --body "$body" >/dev/null 2>&1) \
      || { notify "OMAC" "Pushed, but could not update the PR of $PROJECT_BRANCH"; ship_open_url "$url"; return 1; }
    echo "$brief_at" > "$shipped"
    notify "OMAC" "Pushed and updated the PR: $title"
  else
    notify "OMAC" "Pushed to the open PR of $PROJECT_BRANCH"
  fi
  ship_open_url "$url"
}

cmd_ship() {
  omac_path
  command -v gh >/dev/null 2>&1 || { notify "OMAC" "omac ship needs the GitHub CLI: brew install gh"; return 1; }
  [ -n "${1:-}" ] || { echo "usage: omac ship path [draft]" >&2; return 1; }
  ship "$(project_realpath "$1")" "${2:-}"
}

# The jq both PR lists share: a PR's ci (not_observed, not_required, fail, pending, unknown, pass) and its
# checks, `done/total`, a check done being any that is no longer running or
# queued, failed or not. A PR without any check needs none only when GitHub calls it CLEAN and its repo runs
# no CI on pull requests (runs_ci, see pr_rollup_jq); else its CI has not registered yet (ciWithoutChecks, packages/code/core/merge.ts).
PR_ROLLUP_JQ='def failed: ((.conclusion // "") + " " + (.state // "")) | test("FAILURE|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED|STARTUP_FAILURE");
  def pending: ((.status // "COMPLETED") != "COMPLETED") or ((.state // "") | test("PENDING|EXPECTED"));
  def passed: ((.conclusion // "") + (.state // "")) | test("^(SUCCESS|NEUTRAL|SKIPPED)$");
  def ci: if (.statusCheckRollup | length) == 0 then (if (.mergeStateStatus // "") == "CLEAN" and (runs_ci | not) then "not_required" else "not_observed" end)
    elif any(.statusCheckRollup[]; failed) then "fail"
    elif any(.statusCheckRollup[]; pending) then "pending"
    elif all(.statusCheckRollup[]; passed) then "pass" else "unknown" end;
  def checks: if (.statusCheckRollup | length) == 0 then "-"
    else "\([.statusCheckRollup[] | select(pending | not)] | length)/\(.statusCheckRollup | length)" end;'

# ROOT has a GitHub Actions workflow that runs on pull requests (runsCiOnPullRequests, packages/code/core/merge.ts, reads it the same way).
github_runs_pr_ci() {
  grep -qs '^[^#]*pull_request' "$1"/.github/workflows/*.yml "$1"/.github/workflows/*.yaml
}

# PR_ROLLUP_JQ for the repo checked out at ROOT.
pr_rollup_jq() {
  local runs_ci=false
  github_runs_pr_ci "$1" && runs_ci=true
  printf 'def runs_ci: %s;\n%s' "$runs_ci" "$PR_ROLLUP_JQ"
}

# ── Reviews ─────────────────────────────────────────────────────────────────
#
# An issue's start, for pull requests: an open PR of a project gets a
# worktree on its branch, the front running against the env you choose, and the
# agent started on the PR — Claude in plan mode, so it reviews without
# touching anything. A PR already checked out reopens its checkout, the review in a new tab.

# `number<TAB>title<TAB>branch<TAB>author<TAB>draft<TAB>fork<TAB>reviewers<TAB>
# ci<TAB>review<TAB>mergeable<TAB>checks`, "-" for an empty field.
# Unlike pr_status_cache, this cache also contains fork and reviewer metadata.
review_list() {
  local cache tmp
  cache="$(project_state "reviews-$(printf '%s' "$PROJECT_ROOT" | tr -c 'A-Za-z0-9' '_').tsv")"
  if [ "${1:-}" = --fresh ] || [ -z "$(find "$cache" -mmin -5 2>/dev/null)" ]; then
    tmp=$(tmp_beside "$cache") || return 1
    review_fetch > "$tmp" && mv "$tmp" "$cache" || rm -f "$tmp"
  fi
  cat "$cache" 2>/dev/null
}

review_fetch() {
  (cd "$PROJECT_ROOT" && gh pr list --state open --limit 100 \
    --json number,title,headRefName,author,isDraft,isCrossRepository,reviewRequests,statusCheckRollup,reviewDecision,mergeable,mergeStateStatus \
    --jq "$(pr_rollup_jq "$PROJECT_ROOT")"'
          .[] | [(.number | tostring), .title, .headRefName, .author.login, (.isDraft | tostring),
                 (.isCrossRepository | tostring), (.reviewRequests | map(.login // .name) | join(",")),
                 ci,
                 ((.reviewDecision // "") | ascii_downcase), ((.mergeable // "") | ascii_downcase), checks]
          | map(if . == "" then "-" else gsub("[\t\n\r]"; " ") end) | @tsv') 2>/dev/null
}

review_worktree() {
  git -C "$PROJECT_ROOT" worktree list --porcelain 2>/dev/null \
    | awk -v b="branch refs/heads/$1" '/^worktree / { path = substr($0, 10) } $0 == b { print path; exit }'
}

# The prompt the agent starts on: the "review" prompt (omac prompts) with
# {number}, {title}, {repo}, {branch} and {pr} (the PR and its comments) filled in.
review_prompt() {
  local number="$1" title="$2" branch="$3" file repo text prompt merge base
  file="$(project_state prompts)"; mkdir -p "$file"; file="$file/$(project_id "$PROJECT_ROOT")-pr-$number.md"
  # A PR in conflict gets that resolved first: a review of code that no longer
  # merges would review the wrong thing.
  merge=$(cd "$PROJECT_ROOT" && gh pr view "$number" --json mergeable,baseRefName --jq '.mergeable + " " + .baseRefName' 2>/dev/null)
  base="${merge#* }"; merge="${merge%% *}"
  repo=$(github_repo "$PROJECT_ROOT")
  text=$(cd "$PROJECT_ROOT" && gh pr view "$number" && gh pr view "$number" --comments 2>/dev/null)
  prompt=$(prompt_render review "number=$number" "title=$title" "repo=$repo" "branch=$branch" "pr=$text")
  if [ "$merge" = CONFLICTING ]; then
    prompt="$(prompt_render review-conflicts "base=${base:-main}")

$prompt"
  fi
  printf '%s\n' "$prompt" > "$file"
  printf '%s' "$file"
}

# A PR not checked out yet: env, agent, a worktree on its branch up to date with
# the remote, and the agent started on the review.
review_start() {
  local number="$1" title="$2" branch="$3" env agent path file
  PROJECT_TITLE="$PROJECT_LABEL › PR #$number"
  env=$(project_env_pick task) || return 0
  agent=$(project_agent_pick) || return 0

  git -C "$PROJECT_ROOT" fetch -q origin "$branch" 2>/dev/null \
    || { notify "OMAC" "Could not fetch $branch from origin"; return 1; }
  path=$(sess_worktree_create "$PROJECT_ROOT" "$branch" "origin/$branch")
  [ -n "$path" ] || { notify "OMAC" "Could not create the worktree for PR #$number"; return 1; }
  path=$(project_realpath "$path")
  git -C "$path" branch -q --set-upstream-to="origin/$branch" 2>/dev/null
  git -C "$path" merge -q --ff-only "origin/$branch" 2>/dev/null

  worktree_prepare "$PROJECT_ROOT" "$path"
  file=$(review_prompt "$number" "$title" "$branch")
  project_load "$path"
  issue_worktree_context "$env" "$agent" >> "$file"
  proof_report_ask >> "$file"
  project_env_set "$env"
  project_agent_set "$agent"
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"
  PROJECT_AGENT_NAME="$(project_agent_slug "${PROJECT_AGENT_LABEL:-$PROJECT_LABEL}")-pr$number"
  project_launch "$env" ""
}

# A PR already checked out: its session reopened, and the agent started on the
# review in a session of its own, beside the work in progress.
review_tab() {
  local number="$1" title="$2" branch="$3" path="$4" agent
  project_load "$path"
  agent=$(project_agent_pick) || return 0
  project_open "$path"
  PROJECT_AGENT_NAME="$(project_agent_slug "${PROJECT_AGENT_LABEL:-$PROJECT_LABEL}")-pr$number"
  tmux_find "$PROJECT_PATH" >/dev/null || { notify "OMAC" "No session for $PROJECT_TITLE"; return 1; }
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt
  PROJECT_AGENT_PROMPT=$(review_prompt "$number" "$title" "$branch")
  proof_report_ask >> "$PROJECT_AGENT_PROMPT"
  tmux_agent_session "$(project_agent_name)" || notify "OMAC" "Could not start the review of PR #$number"
  omac_stay || ( "$OMAC_HOME/bin/omac" dashboard --select "$PROJECT_PATH" ) >/dev/null 2>&1 &
}

# After a merge, the project's main checkout takes it when it sits clean on the
# PR's base: fast-forward only, never over your changes.
review_follow_merge() {
  local base current
  base=$(cd "$PROJECT_ROOT" && gh pr view "$1" --json baseRefName --jq .baseRefName 2>/dev/null) || return 0
  current=$(git -C "$PROJECT_ROOT" symbolic-ref --short -q HEAD) || return 0
  [ -n "$base" ] && [ "$current" = "$base" ] || return 0
  prim_pull "$PROJECT_ROOT"
  return 0
}

# The merge is already done on GitHub: pulling the main checkout and refreshing
# the PR cache must not keep its cockpit job saying "merging…".
review_follow_merge_detached() {
  (
    trap '' HUP
    review_follow_merge "$1"
    review_list --fresh >/dev/null
    journal_action_followed
  ) </dev/null >/dev/null 2>&1 &
}

review_act() {
  local root="$1" choice="$2" number title branch fork path state rest method sha
  project_load "$root"
  case "$choice" in
    merge$'\t'*)
      # merge<TAB>N[<TAB>merge|squash|rebase[<TAB>SHA]]: GitHub's merge of the commit SHA, nothing local
      # (no branch deleted here; the repo's own setting applies on GitHub). Exit 0 merged (read back
      # from GitHub), 6 only requested (queue, auto-merge), 7 the head moved since SHA, 1 refused.
      # On failure, gh's reason is printed for the dashboard and notified.
      rest="${choice#merge$'\t'}"; number="${rest%%$'\t'*}"; method="${rest#*$'\t'}"
      if [ "$method" = "$rest" ]; then method="${OMAC_MERGE_METHOD:-merge}"; sha=""
      else rest="$method"; method="${rest%%$'\t'*}"; sha="${rest#*$'\t'}"; [ "$sha" = "$rest" ] && sha=""; [ -n "$method" ] || method="${OMAC_MERGE_METHOD:-merge}"; fi
      case "$method" in merge|squash|rebase) ;; *) return 1 ;; esac
      case "$number" in ''|*[!0-9]*) return 1 ;; esac
      if ! reserved_pr merge "$PROJECT_ROOT" "$number" prim_pr_merge "$PROJECT_ROOT" "$number" "$method" "$sha"; then
        # gh's first line is the reason ("X Pull request … is not mergeable: …");
        # the hints that follow it are not (prim_fail).
        notify "OMAC" "PR #$number not merged: $PRIM_ERROR"
        printf '%s\n' "$PRIM_ERROR"
        case "$PRIM_ERROR" in "head moved"*) return 7 ;; esac
        return 1
      fi
      if [ "$(printf '%s' "$PRIM_RESULT" | jq -r '.requested // false')" = true ]; then
        notify "OMAC" "PR #$number: merge requested, not merged yet ($method)"
        return 6
      fi
      notify "OMAC" "PR #$number merged ($method)"
      review_follow_merge_detached "$number"
      return 0 ;;
    open$'\t'*)
      (cd "$PROJECT_ROOT" && ship_open_url "$(gh pr view "${choice#open$'\t'}" --json url --jq .url)")
      return ;;
  esac
  # A bare number opens the PR in the browser: no worktree, no agent.
  case "$choice" in
    review$'\t'*) number="${choice#review$'\t'}" ;;
    *)
      (cd "$PROJECT_ROOT" && ship_open_url "$(gh pr view "$choice" --json url --jq .url)")
      return ;;
  esac
  IFS=$'\t' read -r _ title branch _ _ fork _ < <(review_list | awk -F'\t' -v n="$number" '$1 == n { print; exit }')
  [ "$fork" = true ] && { notify "OMAC" "PR #$number comes from a fork: not supported yet"; return 1; }
  if path=$(review_worktree "$branch") && [ -n "$path" ]; then
    review_tab "$number" "$title" "$branch" "$(project_realpath "$path")"
  else
    review_start "$number" "$title" "$branch"
  fi
}

# ── Takeover ────────────────────────────────────────────────────────────────
#
# Someone else's PR continued here: a worktree on its branch (a fork's too, its
# commits fetched from the PR's head), the agent started on takeover.md with
# your text. The branch is never reset: a local one that has diverged stops it.

takeover_prompt() {
  local number="$1" title="$2" branch="$3" change="$4" closed="$5" file repo text diff base
  file="$(project_state prompts)"; mkdir -p "$file"; file="$file/$(project_id "$PROJECT_ROOT")-pr-$number-takeover.md"
  repo=$(github_repo "$PROJECT_ROOT")
  text=$(cd "$PROJECT_ROOT" && gh pr view "$number" && gh pr view "$number" --comments 2>/dev/null)
  diff=$(cd "$PROJECT_ROOT" && gh pr diff "$number" 2>/dev/null | head -n 2000)
  if [ -n "$change" ]; then change="Your instructions:

$change"
  else change="Read the PR and its diff, then ask me what to do."; fi
  [ -z "$closed" ] || change="$change

$closed"
  prompt_render takeover "number=$number" "title=$title" "repo=$repo" "branch=$branch" "pr=$text" "diff=$diff" "change=$change" > "$file"
  printf '\n' >> "$file"
  printf '%s' "$file"
}

takeover_fork_remote() {
  local owner="$1" name="$2" url
  git -C "$PROJECT_ROOT" remote get-url "$owner" >/dev/null 2>&1 && return 0
  url=$(git -C "$PROJECT_ROOT" remote get-url origin) || return 1
  url=$(printf '%s' "$url" | sed -E "s#([:/])[^/:]+/[^/]+\$#\\1$owner/$name#")
  git -C "$PROJECT_ROOT" remote add "$owner" "$url"
}

# Prints the commit the PR's branch is at; fails with the reason on stderr when
# the local branch of that name is not the PR's.
takeover_tip() {
  local number="$1" local_branch="$2" head="$3" fork="$4" ref tip
  if [ "$fork" = true ]; then ref="refs/pull/$number/head"; else ref="$head"; fi
  git -C "$PROJECT_ROOT" fetch -q origin "$ref" 2>/dev/null || { echo "Could not fetch PR #$number from origin" >&2; return 1; }
  tip=$(git -C "$PROJECT_ROOT" rev-parse -q --verify FETCH_HEAD) || return 1
  if git -C "$PROJECT_ROOT" rev-parse -q --verify "refs/heads/$local_branch" >/dev/null \
     && ! git -C "$PROJECT_ROOT" merge-base --is-ancestor "refs/heads/$local_branch" "$tip" \
     && ! git -C "$PROJECT_ROOT" merge-base --is-ancestor "$tip" "refs/heads/$local_branch"; then
    echo "The local branch $local_branch has diverged from PR #$number: rename it (git branch -m $local_branch $local_branch-old) and take the PR over again" >&2
    return 1
  fi
  printf '%s' "$tip"
}

takeover_reopen() {
  local path="$1" text="$2"
  project_open "$path"
  [ -z "$text" ] || sess_agent_send "$path" "$text" prompt stay
}

takeover_start() {
  local number="$1" title="$2" head="$3" local_branch="$4" tip="$5" fork="$6" owner="$7" name="$8" modify="$9" change="${10}"
  local env agent path file closed="" resume mode
  PROJECT_TITLE="$PROJECT_LABEL › PR #$number"
  PROJECT_AGENT_TEMPLATE="plan-code"
  env=$(project_env_pick task) || return 0
  agent=$(project_agent_pick) || return 0
  PROJECT_AGENT_TEMPLATE=""
  case "$env" in local) ;; *) grep -qxF -- "$env" <<< "$(project_envs)" || { echo "Unknown environment $env for $PROJECT_LABEL"; return 1; } ;; esac
  project_agent_known "$agent" || { echo "Unknown agent $agent for $PROJECT_LABEL"; return 1; }
  project_issue_agent_set "$agent"
  path=$(sess_worktree_create "$PROJECT_ROOT" "$local_branch" "$tip")
  [ -n "$path" ] || { notify "OMAC" "Could not create the worktree for PR #$number"; return 1; }
  path=$(project_realpath "$path")
  git -C "$path" merge -q --ff-only "$tip" 2>/dev/null
  if [ "$fork" != true ]; then
    git -C "$path" branch -q --set-upstream-to="origin/$head" 2>/dev/null
  elif [ "$modify" = true ] && [ -n "$owner" ] && takeover_fork_remote "$owner" "$name" \
       && git -C "$PROJECT_ROOT" fetch -q "$owner" "$head" 2>/dev/null; then
    git -C "$path" config "branch.$local_branch.remote" "$owner"
    git -C "$path" config "branch.$local_branch.merge" "refs/heads/$head"
  else
    git -C "$path" config "branch.$local_branch.remote" origin
    git -C "$path" config "branch.$local_branch.merge" "refs/pull/$number/head"
    closed="The author of this PR does not allow maintainers to edit it: omac will not push your commits to it. Commit here and tell me in your report that the push is closed."
    notify "OMAC" "PR #$number: the author closed edits by maintainers, commits stay local"
  fi
  worktree_prepare "$PROJECT_ROOT" "$path"
  file=$(takeover_prompt "$number" "$title" "$local_branch" "$change" "$closed")
  project_load "$path"
  resume=$(resume_text "$path" fresh "$number")
  [ -z "$resume" ] || printf '\n%s\n' "$resume" >> "$file"
  issue_worktree_context "$env" "$agent" >> "$file"
  proof_report_ask >> "$file"
  project_env_set "$env"
  project_agent_set "$agent"
  mode=$(mode_get "$agent")
  if [ "$agent" = claude ]; then project_claude_flow_set "$mode"; else project_claude_flow_set ""; fi
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"; PROJECT_AGENT_FLOW="$mode"
  PROJECT_AGENT_NAME="$(project_agent_slug "${PROJECT_AGENT_LABEL:-$PROJECT_LABEL}")-pr$number"
  project_launch "$env" ""
}

takeover_act() {
  local root="$1" number="$2" change="$3" info head fork modify owner name title state local_branch path tip
  project_load "$root"
  case "$number" in ''|*[!0-9]*) return 1 ;; esac
  info=$(cd "$PROJECT_ROOT" && gh pr view "$number" --json headRefName,isCrossRepository,maintainerCanModify,headRepositoryOwner,headRepository,title,state \
    --jq '[.headRefName, (.isCrossRepository | tostring), (.maintainerCanModify | tostring), (.headRepositoryOwner.login // "-"), (.headRepository.name // "-"), .title, .state] | @tsv' 2>/dev/null)
  IFS=$'\t' read -r head fork modify owner name title state <<< "$info"
  [ -n "$head" ] || { echo "PR #$number not found"; notify "OMAC" "PR #$number not found"; return 1; }
  [ "$state" = OPEN ] || { echo "PR #$number is not open"; notify "OMAC" "PR #$number is not open"; return 1; }
  [ "$fork" = true ] && [ "$owner" = - ] && { echo "The fork of PR #$number was deleted"; notify "OMAC" "The fork of PR #$number was deleted"; return 1; }
  local_branch="$head"; [ "$fork" = true ] && local_branch="$owner/$head"
  if path=$(review_worktree "$local_branch") && [ -n "$path" ]; then
    takeover_reopen "$(project_realpath "$path")" "$change"
    return
  fi
  tip=$(takeover_tip "$number" "$local_branch" "$head" "$fork" 2>&1) \
    || { printf '%s\n' "$tip"; notify "OMAC" "$tip"; return 1; }
  takeover_start "$number" "$title" "$head" "$local_branch" "$tip" "$fork" "$owner" "$name" "$modify" "$change"
}
