# shellcheck shell=bash
# omac — The projects' settings, read and written for the cockpit's Projects view
# (⌘,). Sourced by bin/omac.
#
# A project's settings are kept by the Core (packages/base/core/projectSettings.ts, see
# "Les réglages d'un projet" in docs/PROJECTS.md), plus its base branch, `git config
# omac.base` in the repo. The view edits the keys below; the others stay as they are.

# The base branch project_base picks when omac.base is not set; $2 is the .omac's base when the caller has read it.
project_conf_base_default() {
  local ref="${2:-}"
  [ -n "$ref" ] || ref="${OMAC_BASE_BRANCH:-development}"
  git -C "$1" rev-parse --verify -q "refs/remotes/origin/$ref" >/dev/null 2>&1 && { printf '%s' "$ref"; return; }
  ref=$(git -C "$1" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null) && { printf '%s' "${ref#origin/}"; return; }
  for ref in main master; do
    git -C "$1" rev-parse --verify -q "refs/heads/$ref" >/dev/null 2>&1 && { printf '%s' "$ref"; return; }
  done
}

# What the repo of each project PATH says, one tab-separated line per path:
# path repo_dev repo_url repo_docker repo_base base base_default compose envs remote
# repo_* are the values of its .omac; base its `git config omac.base`, base_default the one project_base picks
# without it; compose is the compose file found; envs the dev:<env> scripts; remote its origin's URL (#1663). The Core caches them
# (packages/base/core/projects.ts), beside the settings it keeps itself.
project_conf_repo() {
  local path omac_settings repo_dev repo_url repo_docker repo_base base def compose envs remote c
  for path in "$@"; do
    [ -d "$path" ] || continue
    omac_settings=$(dotomac_file "$path" | dotomac_settings)
    repo_dev=$(dotomac_value "$omac_settings" dev); repo_url=$(dotomac_value "$omac_settings" url_path)
    repo_docker=$(dotomac_value "$omac_settings" docker); repo_base=$(dotomac_value "$omac_settings" base)
    base=$(git -C "$path" config omac.base 2>/dev/null)
    def=$(project_conf_base_default "$path" "$repo_base")
    compose=""
    for c in compose.yaml compose.yml docker-compose.yml docker-compose.yaml docker-compose.dev.yml; do
      [ -f "$path/$c" ] && { compose="$c"; break; }
    done
    envs=""
    [ -f "$path/package.json" ] \
      && envs=$(grep -oE '"dev:[A-Za-z0-9_.-]+"[[:space:]]*:' "$path/package.json" | sed -E 's/^"dev:([^"]+)".*/\1/' | paste -sd, -)
    remote=$(git -C "$path" remote get-url origin 2>/dev/null | sed -E 's#//[^/@]*@#//#')
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$path" "${repo_dev//$'\t'/ }" "$repo_url" "$repo_docker" "$repo_base" "$base" "$def" "$compose" "$envs" "$remote"
  done
}

# Saves a project's settings: OLD is the label it was declared under (empty for none), the others its new values
# (empty: the default). A new project's missing folder right under the projects dir (~/Projets/<slug>, #1527) is
# created with its dev/ folder. Without ORCHESTRATOR, GH_USER, CLAUDE_DIR, PR_QA, PR_QA_TEXT, LOOP_QA, QA_CONTRACT,
# START_ENV, START_MODE, TEST, WORKTREE_SETUP or WORKER (the Projects view sets none), they stay as
# they are, as every setting the view does not show. Prints why when it refuses.
project_conf_save() {
  local old="$1" label="$2" path="$3" dev="$4" url="${5:-}" docker="${6:-}" base="${7:-}" found="" settings
  local orchestrator="${8:-}" ghuser="${9:-}" claudedir="${10:-}" prqa="${11:-}" prqatext="${12:-}" loopqa="${13:-}" qacontract="${14:-}" startenv="${15:-}" startmode="${16:-}" testcmd="${17:-}" setupcmd="${18:-}" worker="${19:-}"
  case "$label" in ''|.*|*/*) echo "A name cannot be empty, start with a dot or hold a /."; return 1 ;; esac
  [[ "$ghuser" =~ ^[A-Za-z0-9-]*$ ]] || { echo "Not a GitHub account: $ghuser."; return 1; }
  case "$claudedir" in ""|/*|"~/"*) ;; *) echo "The Claude folder is a path: /path or ~/path."; return 1 ;; esac
  case "$label$dev$url$base$claudedir$prqatext" in *$'\n'*) echo "One line per setting."; return 1 ;; esac
  path="${path/#\~/$HOME}"
  local made=""
  [ -d "$path" ] || [ -n "$old" ] || [ "$(project_realpath "$(dirname "$path")")" != "$(project_realpath "$(projects_dir)")" ] \
    || [[ ! "${path##*/}" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || { mkdir -p "$path/dev" && made=1; } || { echo "Cannot create $(short_path "$path")."; return 1; }
  [ -d "$path" ] || { echo "No folder at $path."; return 1; }
  path=$(project_realpath "$path")
  case "$docker" in ''|0|1) ;; *) echo "Docker is on (1), off (0) or automatic (empty)."; return 1 ;; esac
  case "$prqa" in ''|1) ;; *) echo "The PR's QA procedure is on (1) or off (empty)."; return 1 ;; esac
  case "$loopqa" in ''|1) ;; *) echo "The loop's QA is on (1) or off (empty)."; return 1 ;; esac
  case "$qacontract" in ''|1) ;; *) echo "The QA contract is on (1) or off (empty)."; return 1 ;; esac
  [[ "$startenv" =~ ^([A-Za-z0-9_][A-Za-z0-9_.-]*)?$ ]] || { echo "The start env is local or one of the dev:<env> scripts."; return 1; }
  case "$startmode" in ''|code|plan|plan-code) ;; *) echo "The start mode is code, plan, plan-code or the agent's default (empty)."; return 1 ;; esac
  case "$setupcmd" in *$'\n'*|*$'\r'*) echo "The setup command is one line: separate several commands with && or ;."; return 1 ;; esac
  [[ "$worker" =~ ^([A-Za-z0-9][A-Za-z0-9\ ._-]*)?$ ]] || { echo "The machine is a paired worker's name, or empty for this one."; return 1; }
  case "$testcmd" in *$'\n'*|*$'\r'*) echo "The test command is one line: separate several commands with && or ;."; return 1 ;; esac
  case "$orchestrator" in ''|0|1) ;; *) echo "The orchestrator is on (1), off (0) or as in Settings (empty)."; return 1 ;; esac

  # The base branch lives in the repo, not in the settings.
  if git -C "$path" rev-parse --git-dir >/dev/null 2>&1; then
    if [ -n "$base" ]; then git -C "$path" config omac.base "$base"
    else git -C "$path" config --unset-all omac.base 2>/dev/null; fi
  fi

  # A repo found under the projects dir needs no settings for its defaults.
  [ -d "$path/.git" ] && project_has_repo "$path" && projects_found_dir "$path" && found=1
  # A project added arrives (project_arrive) once it is declared: its environment detected, its companion started; so
  # does one whose folder this save just made (#1663), its companion presenting itself (#1388).
  local arrive=""
  [ -z "$old" ] && { [ -n "$made" ] || git -C "$path" rev-parse --git-dir >/dev/null 2>&1; } && arrive=1
  if [ -z "$old" ] && [ -n "$found" ] && [ "$label" = "$(basename "$path")" ] && [ -z "$dev$url$docker$orchestrator$ghuser$claudedir$prqa$prqatext$loopqa$qacontract$startenv$startmode$testcmd$setupcmd$worker" ]; then
    [ -z "$arrive" ] || project_arrive "$path"
    return 0
  fi

  [ -z "$claudedir" ] || claudedir="${claudedir/#\~/$HOME}"
  settings=$(jq -nc --argjson given "$#" --arg dev "$dev" --arg url "$url" --arg docker "$docker" \
    --arg orchestrator "$orchestrator" --arg ghuser "$ghuser" --arg claudedir "$claudedir" \
    --arg prqa "$prqa" --arg prqatext "$prqatext" --arg loopqa "$loopqa" --arg qacontract "$qacontract" \
    --arg startenv "$startenv" --arg startmode "$startmode" --arg testcmd "$testcmd" --arg setupcmd "$setupcmd" \
    --arg worker "$worker" '
    [["PROJECT_DEV", $dev, 4], ["PROJECT_URL_PATH", $url, 5], ["PROJECT_DOCKER", $docker, 6],
     ["PROJECT_ORCHESTRATOR", $orchestrator, 8], ["PROJECT_GH_USER", $ghuser, 9],
     ["PROJECT_CLAUDE_CONFIG_DIR", $claudedir, 10], ["PROJECT_PR_QA", $prqa, 11], ["PROJECT_PR_QA_TEXT", $prqatext, 12],
     ["PROJECT_QA", $loopqa, 13], ["PROJECT_QA_CONTRACT", $qacontract, 14], ["PROJECT_START_ENV", $startenv, 15],
     ["PROJECT_START_MODE", $startmode, 16], ["PROJECT_TEST", $testcmd, 17], ["PROJECT_WORKTREE_SETUP", $setupcmd, 18],
     ["PROJECT_WORKER", $worker, 19]]
    | map(select(.[2] <= 6 or .[2] <= $given) | {key: .[0], value: .[1]}) | from_entries')
  jq -nc --arg old "$old" --arg label "$label" --arg root "$path" --argjson settings "$settings" \
    '{old: $old, label: $label, root: $root, settings: $settings}' | project_settings_call save || return 1
  [ -z "$arrive" ] || project_arrive "$path"
  return 0
}

# ── A project's arrival ─────────────────────────────────────────────────────
# A project cloned or added (#1388): no model and nothing written in its repo. Its environment is detected (omac env
# detect), the settings that finds kept with the project's, outside the repo, for the user to review in the Projects
# view; then its companion starts at once and offers to audit the project (orchestrator_arrival).

# The checkout ROOT's arrival; $2 first-start: the guided first start's own project (orchestrator_arrival).
project_arrive() {
  local root probe yaml="" settings=""
  root=$(project_root_of "$(project_realpath "$1")")
  probe=$(cmd_prim env-probe "$root" 2>/dev/null | jq -c 'select(.ok) | .result')
  if [ -n "$probe" ]; then
    yaml=$(core_node "$OMAC_HOME/packages/code/core/detect.ts" --yaml <<< "$probe" 2>/dev/null)
    [ -n "$(env_file "$root")" ] || settings=$(core_node "$OMAC_HOME/packages/code/core/detect.ts" --settings <<< "$probe" 2>/dev/null)
    project_arrive_settings "$root" "$settings"
  fi
  orchestrator_arrival "$root" "$yaml" "${2:-}"
}

# The detected settings (JSON, detectedSettings) ROOT has no value for yet, neither its own nor its .omac's, kept as
# its settings: the project is declared if it was only found.
project_arrive_settings() {
  local root="$1" settings="$2" repo kept
  [ -n "$settings" ] && [ "$settings" != "{}" ] || return 0
  repo=$(dotomac_file "$root" | dotomac_settings | awk -F'\t' '$1 == "dev" { print "PROJECT_DEV" } $1 == "url_path" { print "PROJECT_URL_PATH" } $1 == "docker" { print "PROJECT_DOCKER" }')
  kept=$(project_settings_of "$root" | cut -f1 | cat - <(printf '%s\n' "$repo") \
    | jq -Rnc --argjson detected "$settings" '[inputs | select(. != "")] as $set | $detected | with_entries(select(.key as $k | $set | index($k) | not))')
  [ -n "$kept" ] && [ "$kept" != "{}" ] || return 0
  jq -nc --arg root "$root" --argjson settings "$kept" '{root: $root, settings: $settings}' | project_settings_call set >/dev/null || return 1
  state_projects 2>/dev/null
  return 0
}

# Forgets the declared project LABEL: a repo under the projects dir goes back to its
# defaults, one elsewhere is no longer a project.
project_conf_remove() {
  jq -nc --arg label "${1:-}" '{label: $label}' | project_settings_call remove
}

# The remote branches a base can be, most recent first.
project_conf_branches() {
  [ -d "${1:-}" ] || return 1
  git -C "$1" for-each-ref --sort=-committerdate --format='%(refname:lstrip=3)' refs/remotes/origin 2>/dev/null \
    | grep -vx HEAD | head -40
}

# ── Clone from GitHub ───────────────────────────────────────────────────────
# A repo cloned into the projects dir is a project: found there, no file.

# project_conf_use PROJECT (a label or a root, or nothing): the gh calls that follow run as PROJECT's GitHub account
# (PROJECT_GH_USER, else gh's active one), from its folder: the gh wrapper (github.sh) takes the account of the repo it
# runs in, and the cockpit runs omac from a checkout of another project. PROJECT_CONF_ACCOUNT: that account.
project_conf_use() {
  local root
  PROJECT_CONF_ACCOUNT=""
  if [ -n "${1:-}" ] && root=$(project_repo_root "$1" 2>/dev/null) && [ -d "$root" ]; then
    PROJECT_CONF_ACCOUNT=$(project_setting "$root" PROJECT_GH_USER)
    cd "$root" || return 1
  fi
  gh_env_use "$PROJECT_CONF_ACCOUNT"
  [ -n "$PROJECT_CONF_ACCOUNT" ] || PROJECT_CONF_ACCOUNT=$(github_account)
  [ -n "$PROJECT_CONF_ACCOUNT" ] || { echo "Sign in to GitHub first: Settings › GitHub."; return 1; }
}

# The accounts a repo can come from: PROJECT's account (else the one gh is signed in with), then its orgs.
project_conf_owners() {
  project_conf_use "${1:-}" || return 1
  printf '%s\n' "$PROJECT_CONF_ACCOUNT"
  gh api --paginate user/orgs --jq '.[].login' 2>/dev/null
}

# OWNER's repositories, most recently pushed first, seen by PROJECT's account (its private ones too).
project_conf_repos() {
  local owner="${1:-}" list
  [[ "$owner" =~ ^[A-Za-z0-9-]+$ ]] || { echo "Not a GitHub account: $owner."; return 1; }
  [ -z "${2:-}" ] || project_conf_use "$2" || return 1
  list=$(gh repo list "$owner" --limit 1000 --json name --jq '.[].name' 2>&1) \
    || { printf '%s\n' "$list" | tail -1; return 1; }
  printf '%s\n' "$list"
}

# The line of a failed git or gh run that says why: git's own error (fatal:,
# ERROR:, error:, remote:), else its last line.
project_conf_git_error() {
  local log="$1" line
  line=$(printf '%s\n' "$log" | grep -m1 -E '^(fatal|error|ERROR|remote): ')
  [ -n "$line" ] || line=$(printf '%s\n' "$log" | grep -v '^[[:space:]]*$' | tail -1)
  printf '%s' "${line:-no output}"
}

# Clones OWNER/REPO into TARGET over HTTPS, as gh's active account, or ACCOUNT's when given (#1821): gh's git
# protocol may be ssh, with a key of another account. With ACCOUNT, it runs outside any repo, so that the gh wrapper
# keeps ACCOUNT's token rather than take the account of the checkout omac runs from.
project_conf_git_clone() {
  if [ -n "${3:-}" ]; then
    ( cd / && gh_env_use "$3" && gh repo clone "https://github.com/$1" "$2" -- -q 2>&1 )
  else
    gh repo clone "https://github.com/$1" "$2" -- -q 2>&1
  fi
}

# Clones OWNER/REPO into TARGET (empty: the projects dir), as ACCOUNT when given, then prints its path. It arrives
# (project_arrive), but on a worker: the VPS has it.
project_conf_clone() {
  local repo="${1:-}" dir target="${2:-}" account="${3:-}" log
  [[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || { echo "Not a GitHub repository: $repo."; return 1; }
  [ -n "$(github_account)" ] || { echo "Sign in to GitHub first: Settings › GitHub."; return 1; }
  [ -n "$target" ] || target="$(projects_dev_dir)/${repo#*/}"
  dir="${target%/*}"
  [ -e "$target" ] && { echo "$(short_path "$target") already exists."; return 1; }
  mkdir -p "$dir" || { echo "Cannot create $(short_path "$dir")."; return 1; }
  log=$(project_conf_git_clone "$repo" "$target" "$account") \
    || { printf '%s\n' "Could not clone $repo: $(project_conf_git_error "$log")"; return 1; }
  target=$(project_realpath "$target")
  worker_joined || project_arrive "$target"
  printf '%s\n' "$target"
}

# ── A repo of a project (#1663) ─────────────────────────────────────────────
# A code repo of a project is its folder dev/ROLE: cloned there from GitHub (or another git host), or created on GitHub
# then cloned, and kept as the project's repo resource, so that its issues, Backlog and Lancer come with it.

# The folder of the project PROJECT (its label, or its folder's path), declared first when it was only found.
project_repo_root() {
  local project="$1" root out
  project_declared
  root=$(printf '%s\n' "$PROJECT_DECLARED" | awk -F'\t' -v label="$project" 'tolower($1) == tolower(label) || $2 == label { print $2; exit }')
  [ -n "$root" ] && { printf '%s\n' "$root"; return 0; }
  case "$project" in /*) root="$project" ;; *) root="$(projects_dir)/$project" ;; esac
  [ -d "$root" ] || { echo "No project $project: omac project show lists them."; return 1; }
  root=$(project_realpath "$root")
  out=$(project_add "$root" 2>&1) || { printf '%s\n' "$out"; return 1; }
  printf '%s\n' "$root"
}

# The GitHub OWNER/REPO SOURCE names (owner/repo, an https or ssh URL of github.com), '' for another host.
project_repo_github() {
  local source="${1%/}"
  source="${source%.git}"
  case "$source" in
    https://github.com/*) source="${source#https://github.com/}" ;;
    git@github.com:*) source="${source#git@github.com:}" ;;
    ssh://git@github.com/*) source="${source#ssh://git@github.com/}" ;;
  esac
  [[ "$source" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] && printf '%s\n' "$source"
}

# The role a repo gets without one given: its name as a folder's slug.
project_repo_role() {
  local name="${1%/}"
  name="${name%.git}"; name="${name##*/}"; name="${name##*:}"
  printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9._-]+/-/g; s/^[-.]+//; s/-+$//'
}

# project_repo_add PROJECT SOURCE [ROLE]: SOURCE (owner/repo or a git URL) cloned into PROJECT's dev/ROLE (the repo's
# name by default) and added as its repo. Refused when that folder is there, said in clear when the clone is refused.
project_repo_add() {
  local project="${1:-}" source="${2:-}" role="${3:-}" root repo target log label
  [ -n "$project" ] && [ -n "$source" ] || { echo "usage: omac project repo add PROJECT OWNER/REPO|URL [ROLE]"; return 2; }
  repo=$(project_repo_github "$source")
  [ -n "$repo" ] || [[ "$source" =~ ^(https://|ssh://|git@)[^[:space:]]+$ ]] \
    || { echo "Not a repository: $source (owner/repo or a git URL)."; return 1; }
  [ -n "$role" ] || role=$(project_repo_role "${repo:-$source}")
  [[ "$role" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || { echo "A role is a folder's name, in lower case: $role."; return 1; }
  root=$(project_repo_root "$project") || { printf '%s\n' "$root"; return 1; }
  project_declared
  label=$(printf '%s\n' "$PROJECT_DECLARED" | awk -F'\t' -v root="$root" '$2 == root { print $1; exit }')
  target="$root/dev/$role"
  [ -e "$target" ] && { echo "$(short_path "$target") is already there: give this repo another role."; return 1; }
  mkdir -p "$root/dev" || { echo "Cannot create $(short_path "$root/dev")."; return 1; }
  if [ -n "$repo" ]; then
    project_conf_use "$root" || return 1
    log=$(project_conf_git_clone "$repo" "$target") || {
      rm -rf "$target"
      case "$log" in
        *"not found"*|*"access rights"*|*"403"*|*"Permission denied"*|*"Authentication failed"*)
          echo "Access refused: the GitHub account $PROJECT_CONF_ACCOUNT cannot read $repo, or it does not exist ($(project_conf_git_error "$log"))." ;;
        *) echo "Could not clone $repo: $(project_conf_git_error "$log")" ;;
      esac
      return 1
    }
  else
    log=$(git clone -q "$source" "$target" 2>&1) || { rm -rf "$target"; echo "Could not clone $source: $(project_conf_git_error "$log")"; return 1; }
  fi
  target=$(project_realpath "$target")
  log=$(jq -nc --arg root "$root" --arg ref "$target" '{root: $root, kind: "repo", ref: $ref, label: "", repo: ""}' \
    | core_node projectResources.ts "$(state_dir)" add 2>&1) \
    || { echo "Cloned into $(short_path "$target"), but not added to ${label:-the project}: $log"; return 1; }
  state_projects 2>/dev/null
  echo "Cloned ${repo:-$source} into $(short_path "$target"): the repo $role of ${label:-$(basename "$root")}."
}

# project_repo_create PROJECT OWNER/NAME [ROLE] [private|public]: OWNER/NAME created on GitHub (private by default, its
# README its first commit, so that it has a branch to start from), then cloned into PROJECT (project_repo_add).
project_repo_create() {
  local project="${1:-}" repo="${2:-}" role="${3:-}" visibility="${4:-private}" log
  [ -n "$project" ] && [[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_-][A-Za-z0-9._-]*$ ]] \
    || { echo "usage: omac project repo create PROJECT OWNER/NAME [ROLE] [private|public]"; return 2; }
  case "$visibility" in private|public) ;; *) echo "A repository is private or public."; return 1 ;; esac
  project_conf_use "$project" || return 1
  case "$(gh repo view "$repo" --json viewerPermission --jq .viewerPermission 2>/dev/null)" in
    ADMIN|MAINTAIN|WRITE) ;;
    *) log=$(gh repo create "$repo" "--$visibility" --add-readme 2>&1) \
         || { echo "GitHub did not create $repo: $(project_conf_git_error "$log")"; return 1; } ;;
  esac
  project_repo_add "$project" "$repo" "$role"
}

# omac project repo add|create …
project_repo_cmd() {
  case "${1:-}" in
    add) shift; project_repo_add "$@" ;;
    create) shift; project_repo_create "$@" ;;
    *) echo "usage: omac project repo add PROJECT OWNER/REPO|URL [ROLE] | create PROJECT OWNER/NAME [ROLE] [private|public]"; return 2 ;;
  esac
}

# ── Create on GitHub ────────────────────────────────────────────────────────
# A new repo, cloned into the projects dir, with its first issue: the
# project's bootstrap, from the brief on stdin, which the cockpit then starts.

# The bootstrap issue's body: the brief, then what OMAC's worktrees need.
project_conf_bootstrap_body() {
  local brief="$1"
  printf '%s\n\n' "${brief:-Set up the project: stack, tooling and a first page that runs.}"
  cat <<'BODY'
## OMAC

This repository was just created by OMAC: bootstrap it so that its worktrees run side by side.

- [ ] A README that says what the project is and how to run it.
- [ ] pnpm as the package manager, with a `dev` script; the dev server takes the next free port when its default is taken.
- [ ] Settings and secrets come from `.env*` files (a committed `.env.example`), never a hardcoded host, port or absolute path.
- [ ] A `.gitignore` for the stack.
BODY
}

# Creates OWNER/NAME (private or public) with a README, clones it into the
# projects dir, opens its bootstrap issue, then prints its path and the issue's number.
# OWNER/NAME already on GitHub, writable and not cloned yet (a create whose
# clone failed) is cloned and goes on.
project_conf_create() {
  local owner="${1:-}" name="${2:-}" visibility="${3:-private}" brief dir target log number
  [[ "$owner" =~ ^[A-Za-z0-9-]+$ ]] || { echo "Not a GitHub account: $owner."; return 1; }
  [[ "$name" =~ ^[A-Za-z0-9_-][A-Za-z0-9._-]*$ ]] || { echo "A repository name holds letters, digits, . _ and -: $name."; return 1; }
  case "$visibility" in private|public) ;; *) echo "A repository is private or public."; return 1 ;; esac
  [ -n "$(github_account)" ] || { echo "Sign in to GitHub first: Settings › GitHub."; return 1; }
  brief=$(cat)
  dir=$(projects_dev_dir)
  target="$dir/$name"
  [ -e "$target" ] && { echo "$(short_path "$target") already exists."; return 1; }
  mkdir -p "$dir" || { echo "Cannot create $(short_path "$dir")."; return 1; }
  case "$(gh repo view "$owner/$name" --json viewerPermission --jq .viewerPermission 2>/dev/null)" in
    ADMIN|MAINTAIN|WRITE) ;;
    *) log=$(gh repo create "$owner/$name" "--$visibility" --add-readme \
               --description "$(head -1 <<< "$brief" | cut -c1-200)" 2>&1) \
         || { printf '%s\n' "GitHub did not create $owner/$name: $(project_conf_git_error "$log")"; return 1; } ;;
  esac
  log=$(project_conf_git_clone "$owner/$name" "$target") \
    || { printf '%s\n' "Created $owner/$name on GitHub, but could not clone it: $(project_conf_git_error "$log")"; return 1; }
  target=$(project_realpath "$target")
  number=$(cd "$target" && gh issue create --title "Bootstrap $name" \
             --body "$(project_conf_bootstrap_body "$brief")" 2>&1 | tail -1)
  number="${number##*/}"
  [[ "$number" =~ ^[0-9]+$ ]] || { printf '%s\n' "Created $owner/$name in $(short_path "$target"), but not its bootstrap issue."; return 1; }
  ( project_load "$target"; issue_list --fresh >/dev/null )
  printf '%s\n%s\n' "$target" "$number"
}

# ── .env files ──────────────────────────────────────────────────────────────
# The main checkout's .env* files, the ones a new worktree gets a copy of
# (project_copy_env). Their contents go through stdin and stdout only, never
# argv.

# One line per .env* file of the checkout PATH: file<TAB>git[<TAB>example],
# file relative to PATH, git one of tracked (committed: not copied to
# worktrees), ignored, untracked (neither: git status shows it, a commit would
# take it), or missing: a .example of it is there, the file itself is not yet.
# The .example files themselves are not listed.
project_conf_envs() {
  local path="${1:-}" f git
  [ -d "$path" ] || return 1
  (cd "$path" && find . \( -name node_modules -o -name .git \) -prune -o -name '.env*' -type f -print) \
    | sed 's|^\./||' | while IFS= read -r f; do
      case "$f" in
        *.example)
          [ -e "$path/${f%.example}" ] || printf '%s\tmissing\t%s\n' "${f%.example}" "$f"
          continue ;;
      esac
      if git -C "$path" ls-files --error-unmatch -- "$f" >/dev/null 2>&1; then git=tracked
      elif git -C "$path" check-ignore -q -- "$f" 2>/dev/null; then git=ignored
      else git=untracked; fi
      printf '%s\t%s\n' "$f" "$git"
    done | LC_ALL=C sort
}

# PATH/FILE when FILE is a .env* file of the checkout PATH: relative, no ..,
# in a folder of the checkout. Prints why when it is not.
project_conf_env_file() {
  local path="$1" file="$2" dir root
  [ -d "$path" ] || { echo "No folder at $path."; return 1; }
  [ "$file" != @qa ] || { qa_env_file "$(project_root_of "$path")"; return; }
  case "$file" in
    ''|/*|*$'\n'*) echo "A .env file of the project, relative to its folder."; return 1 ;;
  esac
  case "/$file/" in */../*|*/./*) echo "A .env file of the project, relative to its folder."; return 1 ;; esac
  case "$(basename "$file")" in .env*) ;; *) echo "Only .env* files: $file is not one."; return 1 ;; esac
  dir=$(dirname "$path/$file")
  [ -d "$dir" ] || { echo "No folder $(dirname "$file") in the project."; return 1; }
  root=$(project_realpath "$path"); dir=$(project_realpath "$dir")
  case "$dir/" in "$root"/*) ;; *) echo "$file is outside the project."; return 1 ;; esac
  printf '%s' "$path/$file"
}

# The first usual .env file of the checkout PATH that git ignores and does not track, nothing without one.
project_conf_env_ignored() {
  local path="$1" candidate
  for candidate in .env .env.local .env.development.local; do
    git -C "$path" ls-files --error-unmatch -- "$candidate" >/dev/null 2>&1 && continue
    git -C "$path" check-ignore -q -- "$candidate" && { printf '%s' "$candidate"; return 0; }
  done
  return 0
}

# FILE (relative to the checkout PATH) can hold a secret: git ignores it, so no commit
# takes it. Else why not, and what to do: a file git already ignores there, when there is one. A folder outside git always can.
project_conf_env_private() {
  local path="$1" file="$2" why fix ignored
  [ "$file" != @qa ] || return 0
  git -C "$path" rev-parse --git-dir >/dev/null 2>&1 || return 0
  if git -C "$path" ls-files --error-unmatch -- "$file" >/dev/null 2>&1; then
    why="is tracked by git"; fix="Use a file git ignores: add one to .gitignore first."
  elif git -C "$path" check-ignore -q -- "$file"; then
    return 0
  else
    why="is not ignored by git"; fix="Add it to .gitignore, or use a file git ignores."
  fi
  ignored=$(project_conf_env_ignored "$path")
  [ -z "$ignored" ] || fix="Use $ignored instead: git ignores it here."
  echo "$file $why: a secret written there would be committed. $fix"
  return 1
}

# FILE's contents on stdout.
project_conf_env_read() {
  local target
  target=$(project_conf_env_file "${1:-}" "${2:-}") || { printf '%s\n' "$target"; return 1; }
  if [ "${2:-}" = @qa ]; then [ ! -f "$target" ] || cat "$target"; return 0; fi
  [ -f "$target" ] || { echo "No $2 any more."; return 1; }
  cat "$target"
}

# ── Markdown docs ───────────────────────────────────────────────────────────
# The main checkout's Markdown files, read-only: the docs the agents write.

# One path per line, relative to the checkout PATH: the .md and .markdown files
# git tracks or would take (not the ignored ones, so never node_modules).
project_conf_docs() {
  local path="${1:-}"
  [ -d "$path" ] || return 1
  git -C "$path" ls-files -co --exclude-standard -- '*.md' '*.markdown' 2>/dev/null | LC_ALL=C sort
}

# FILE's contents on stdout when FILE is a Markdown file of the checkout PATH:
# relative, no .., inside the project.
project_conf_doc_read() {
  local path="${1:-}" file="${2:-}" dir root
  [ -d "$path" ] || { echo "No folder at $path."; return 1; }
  case "$file" in
    ''|/*|*$'\n'*) echo "A Markdown file of the project, relative to its folder."; return 1 ;;
  esac
  case "/$file/" in */../*|*/./*) echo "A Markdown file of the project, relative to its folder."; return 1 ;; esac
  case "$file" in *.md|*.markdown) ;; *) echo "Only Markdown files: $file is not one."; return 1 ;; esac
  dir=$(dirname "$path/$file")
  [ -d "$dir" ] || { echo "No folder $(dirname "$file") in the project."; return 1; }
  root=$(project_realpath "$path"); dir=$(project_realpath "$dir")
  case "$dir/" in "$root"/*) ;; *) echo "$file is outside the project."; return 1 ;; esac
  [ -f "$path/$file" ] || { echo "No $file any more."; return 1; }
  cat "$path/$file"
}

# FILE, new, from its example EXAMPLE (FILE.example).
project_conf_env_from_example() {
  local path="${1:-}" file="${2:-}" source
  [ "${file}.example" = "${3:-}" ] || { echo "Not the example of $file."; return 1; }
  source=$(project_conf_env_file "$path" "$3") || { printf '%s\n' "$source"; return 1; }
  [ -f "$source" ] || { echo "No $3 any more."; return 1; }
  project_conf_env_write "$path" "$file" new < "$source"
}

# FILE gets stdin, through a temporary file: its mode stays, a new one is 600.
# new: refuses when FILE already exists.
project_conf_env_write() {
  local path="${1:-}" file="${2:-}" new="${3:-}" target tmp
  target=$(project_conf_env_file "$path" "$file") || { printf '%s\n' "$target"; return 1; }
  [ -L "$target" ] && { echo "$file is a link: edit what it points to."; return 1; }
  if [ -e "$target" ]; then
    [ -n "$new" ] && { echo "$file already exists."; return 1; }
    [ -f "$target" ] || { echo "$file is not a file."; return 1; }
  fi
  tmp=$(mktemp "$(dirname "$target")/.omac-env.XXXXXX") || { echo "Cannot write in $(dirname "$file")."; return 1; }
  if [ -e "$target" ]; then chmod "$(stat -c '%a' "$target" 2>/dev/null || stat -f '%Lp' "$target")" "$tmp"
  else chmod 600 "$tmp"; fi
  cat > "$tmp" || { rm -f "$tmp"; echo "Cannot write $file."; return 1; }
  # The last line ends like the others: some loaders skip it otherwise.
  [ -s "$tmp" ] && [ -n "$(tail -c 1 "$tmp")" ] && printf '\n' >> "$tmp"
  mv "$tmp" "$target" || { rm -f "$tmp"; echo "Cannot write $file."; return 1; }
}

# KEY=value as a .env line: bare when the value is plain, else in single
# quotes (taken as they are), or double quotes when it holds one, with \ " $ and
# ` escaped: a shell that sources the file runs nothing.
project_conf_env_line() {
  local key="$1" value="$2"
  if [[ "$value" =~ ^[A-Za-z0-9_./:@+,-]*$ ]]; then printf '%s=%s\n' "$key" "$value"
  elif [[ "$value" != *"'"* ]]; then printf "%s='%s'\n" "$key" "$value"
  else
    value=${value//\\/\\\\}; value=${value//\"/\\\"}; value=${value//\$/\\\$}; value=${value//\`/\\\`}
    printf '%s="%s"\n' "$key" "$value"
  fi
}

# KEY=value as a line of the test account (@qa), which the browser's dotenv reads: it undoes no escape, so a value it would cut
# or trim goes in a quote it does not hold. Fails, with why, when none can hold it.
project_conf_account_line() {
  local key="$1" value="$2" quote
  case "$value" in
    *'#'*|[\'\"\`[:space:]]*|*[[:space:]]) ;;
    *) printf '%s=%s\n' "$key" "$value"; return 0 ;;
  esac
  for quote in "'" '`' '"'; do
    case "$value" in *"$quote"*|*\\) continue ;; esac
    [ "$quote" != '"' ] || [[ "$value" != *\\* ]] || continue
    printf '%s=%s%s%s\n' "$key" "$quote" "$value" "$quote"; return 0
  done
  echo "The browser could not read this value back ($key): it mixes a # or a space at its end with quotes or a final \\."
  return 1
}

# KEY in FILE gets the value on stdin (the cockpit's secret prompt): its line
# replaced, `export ` kept, else added at the end; FILE is made when missing.
# The value stays in this shell: printf is a builtin, nothing gets it in argv.
project_conf_env_set() {
  local path="${1:-}" file="${2:-}" key="${3:-}" target value line found="" lines=() written
  [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "Not a variable name: $key"; return 1; }
  target=$(project_conf_env_file "$path" "$file") || { printf '%s\n' "$target"; return 1; }
  project_conf_env_private "$path" "$file" || return 1
  IFS= read -r value || [ -n "$value" ] || { echo "No value for $key."; return 1; }
  value=${value%$'\r'}
  [ -n "$value" ] || { echo "No value for $key."; return 1; }
  if [ "$file" = @qa ]; then written=$(project_conf_account_line "$key" "$value") || { printf '%s\n' "$written"; return 1; }
  else written=$(project_conf_env_line "$key" "$value"); fi
  if [ -f "$target" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?"$key"[[:space:]]*= ]]; then
        [ -n "$found" ] && continue
        found=1
        line="${BASH_REMATCH[1]}$written"
      fi
      lines+=("$line")
    done < "$target"
  fi
  [ -n "$found" ] || lines+=("$written")
  printf '%s\n' "${lines[@]}" | project_conf_env_write "$path" "$file" || return 1
  echo "$key set in $file"
}
