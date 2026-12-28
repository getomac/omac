# shellcheck shell=bash
# omac — Projects: loading one (project_load), their envs, worktrees, and what a task adds to its agent (its MCP,
# its autopilot). Sourced by bin/omac.

# ── Projects ────────────────────────────────────────────────────────────────
#
# Open a checkout without moving anything around: the agent's tmux session is
# opened or revived in the background, the browser lands on whatever
# port the dev server actually took, and a project with a compose stack first
# stops whichever other stack holds its host ports.
#
# Worktrees run the dev server against the main checkout's compose stack (one
# back per project) or against a remote env's data through a `dev:<env>`
# script, which needs no Docker at all. A project whose .omac.yml classifies its
# services gives each worktree its own of them on that stack (packages/code/lib/envstack.sh).

# Load PROJECT_* for a path, a main checkout or one of its worktrees: defaults, its .omac,
# then the declared settings of the main checkout (on a worker, its machine keys and then
# the VPS's settings of the task, #1187), then its environment (kept in omac, else its validated .omac.yml), each key it
# has winning (docs/ENVIRONMENTS.md § 9.1); GH_TOKEN for its PROJECT_GH_USER. Docker always means the main
# checkout's stack; a worktree only adds its own services to it (packages/code/lib/envstack.sh).
project_load() {
  local f key value path label
  PROJECT_PATH="$1"; PROJECT_ROOT="$(project_root_of "$1")"
  PROJECT_LABEL="${PROJECT_ROOT##*/}"
  project_package_manager "$1"; PROJECT_DEV_DEFAULT="$PACKAGE_MANAGER run dev"; PROJECT_DEV="$PROJECT_DEV_DEFAULT"
  PROJECT_DOCKER=""; PROJECT_URL_PATH=""; PROJECT_BRANCH=""; PROJECT_WORKTREE=""; PROJECT_ORCHESTRATOR=""
  PROJECT_GH_USER=""; PROJECT_CHECKS=""; PROJECT_CLAUDE_CONFIG_DIR=""
  PROJECT_PR_QA=""; PROJECT_PR_QA_TEXT=""; PROJECT_QA=""; PROJECT_QA_CONTRACT=""; PROJECT_START_ENV=""; PROJECT_START_MODE=""; PROJECT_TEST=""; PROJECT_WORKTREE_SETUP=""; PROJECT_CONCISE_CHAT=""; PROJECT_TASK_CONNECTORS=""; PROJECT_WORKER=""; PROJECT_BOT_METIER=""
  PROJECT_PRECHECK=""; PROJECT_ENV_SHA=""; PROJECT_ENV_FILE=""
  [ ! -f "$PROJECT_ROOT/.omac" ] || while IFS=$'\t' read -r key value; do
    case "$key" in dev) PROJECT_DEV="$value" ;; url_path) PROJECT_URL_PATH="$value" ;; docker) PROJECT_DOCKER="$value" ;; esac
  done < <(dotomac_file "$PROJECT_ROOT" | dotomac_settings)
  project_declared
  PROJECT_OF="$PROJECT_ROOT"; PROJECT_REPO_ROLE=""
  while IFS=$'\t' read -r label path; do
    [ "$path" = "$PROJECT_ROOT" ] || continue
    PROJECT_LABEL="$label"
    if worker_joined; then project_settings_apply "$PROJECT_ROOT" "$WORKER_MACHINE_PROJECT_KEYS"; else project_settings_apply "$PROJECT_ROOT"; fi
    break
  done <<< "$PROJECT_DECLARED"
  project_repo_load
  ! worker_joined || worker_task_settings_load "$1"
  if [ -n "$(env_file "$PROJECT_ROOT")" ]; then
    PROJECT_ENV_SHA=$(env_validated_sha "$PROJECT_ROOT")
    env_apply "$PROJECT_ROOT"
  fi
  PROJECT_PATH="$1"
  PROJECT_CLAUDE_CONFIG_DIR=$(claude_dir_clean "$PROJECT_CLAUDE_CONFIG_DIR")
  project_task_account_apply
  gh_env_use "$PROJECT_GH_USER"
  if [ -z "$PROJECT_DOCKER" ]; then
    for f in compose.yaml compose.yml docker-compose.yml docker-compose.yaml; do
      [ -f "$PROJECT_ROOT/$f" ] && { PROJECT_DOCKER=1; break; }
    done
    [ -z "$PROJECT_DOCKER" ] && [ -f "$PROJECT_ROOT/docker-compose.dev.yml" ] \
      && { PROJECT_DOCKER=1; export COMPOSE_FILE=docker-compose.dev.yml; }
    [ -n "${COMPOSE_FILE:-}" ] && [ -f "$PROJECT_ROOT/docker-compose.override.yml" ] \
      && COMPOSE_FILE="$COMPOSE_FILE:docker-compose.override.yml"
  fi
  PROJECT_TITLE="$PROJECT_LABEL"
  if [ "$PROJECT_PATH" != "$PROJECT_ROOT" ]; then
    PROJECT_WORKTREE=1
    ! project_has_repo "$PROJECT_ROOT" || PROJECT_BRANCH=$(git -C "$PROJECT_PATH" branch --show-current 2>/dev/null)
    PROJECT_TITLE="$PROJECT_LABEL › ${PROJECT_BRANCH:-$(basename "$PROJECT_PATH")}"
  fi
}
OMAC_HOOKS_PROJECT_LOAD="${OMAC_HOOKS_PROJECT_LOAD:-} project_load"

# A repo of a project whose root is elsewhere (#1526, project_repo_line), when it is not a declared project itself: the
# project's label and settings, the repo's own (its resource's, projected under its path) winning (project_settings_of);
# PROJECT_OF the project's root, PROJECT_REPO_ROLE its role when the project has several repos, PROJECT_AGENT_LABEL what names its agents (shop-front),
# so that two repos of a project never share an agent's name nor a Next list. Its project's companion is the one at the
# project's root: none in the repo (PROJECT_ORCHESTRATOR=0).
project_repo_load() {
  local line owner label path keys=""
  PROJECT_AGENT_LABEL="$PROJECT_LABEL"
  line=$(project_repo_line "$PROJECT_ROOT")
  [ -n "$line" ] || return 0
  owner="${line%%$'\t'*}"
  PROJECT_REPO_ROLE=$(project_repo_role "$PROJECT_ROOT")
  [ "$owner" != "$PROJECT_ROOT" ] || return 0
  while IFS=$'\t' read -r label path; do [ "$path" != "$PROJECT_ROOT" ] || return 0; done <<< "$PROJECT_DECLARED"
  ! worker_joined || keys="$WORKER_MACHINE_PROJECT_KEYS"
  while IFS=$'\t' read -r label path; do
    [ "$path" = "$owner" ] || continue
    PROJECT_LABEL="$label"
    project_settings_apply "$PROJECT_ROOT" ${keys:+"$keys"}
    break
  done <<< "$PROJECT_DECLARED"
  PROJECT_OF="$owner"; PROJECT_ORCHESTRATOR=0
  line="${line#*$'\t'}"
  PROJECT_AGENT_LABEL="$PROJECT_LABEL${line#*$'\t'}"
}

# Fetch, then fast-forward the base branch: in place when the main checkout is on
# it, as a bare ref update otherwise. A worktree's own branch is never touched.
project_sync() {
  local base
  git -C "$PROJECT_ROOT" fetch -q origin 2>/dev/null || return 0
  [ -n "$PROJECT_WORKTREE" ] && return 0
  base=$(project_base "$PROJECT_ROOT"); base="${base#origin/}"
  [ -n "$base" ] || return 0
  if [ "$(git -C "$PROJECT_ROOT" branch --show-current)" = "$base" ]; then
    git -C "$PROJECT_ROOT" merge -q --ff-only "origin/$base" >/dev/null 2>&1 \
      || notify "OMAC" "$PROJECT_LABEL: $base could not fast-forward to origin"
  else
    git -C "$PROJECT_ROOT" fetch -q origin "$base:$base" 2>/dev/null
  fi
}

# Which remote branch a new branch starts from, the project's base preselected.
project_base_pick() {
  local base rows choice
  [ -n "${OMAC_START_BASE:-}" ] && { printf '%s' "$OMAC_START_BASE"; return 0; }
  base=$(project_base "$PROJECT_ROOT"); base="${base#origin/}"
  rows=$(git -C "$PROJECT_ROOT" for-each-ref --sort=-committerdate \
           --format='%(refname:lstrip=3)%09%(committerdate:relative)' refs/remotes/origin \
         | awk -F'\t' -v OFS='\t' -v base="$base" '$1 != "HEAD" { print "Base branches", $1, $1, $2, ($1 == base ? "default" : "") }')
  [ -n "$rows" ] || { notify "OMAC" "No remote branches in $PROJECT_LABEL"; return 1; }
  # From the cockpit, nothing asked: the project's base.
  omac_board && { printf '%s' "${base:-$(cut -f2 <<< "$rows" | head -1)}"; return 0; }
  choice=$(choose_from "$(printf '%s\n' "$rows" | cut -f2)" "Branch $PROJECT_TITLE from")
  [ -n "$choice" ] && printf '%s' "$choice"
}

# The base a Start branched BRANCH ($2) from, kept with it in ROOT's repo: its
# PR goes there. `git branch -D` drops it with the branch.
project_base_keep() { git -C "$1" config "branch.$2.omacBase" "$3"; }

# The branch new worktrees start from, and merged ones are measured against;
# with a BRANCH ($2), the base its Start kept while origin still has it.
project_base() {
  local ref
  if [ -n "${2:-}" ] && ref=$(git -C "$1" config "branch.$2.omacBase") \
     && git -C "$1" rev-parse --verify -q "refs/remotes/origin/$ref" >/dev/null; then
    printf 'origin/%s' "$ref"; return
  fi
  ref=$(git -C "$1" config omac.base || env_get "$1" base || dotomac_get "$1" base || printf '%s' "${OMAC_BASE_BRANCH:-development}")
  git -C "$1" rev-parse --verify -q "refs/remotes/origin/$ref" >/dev/null \
    && { printf 'origin/%s' "$ref"; return; }
  ref=$(git -C "$1" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null) && { printf '%s' "$ref"; return; }
  for ref in main master; do
    git -C "$1" rev-parse --verify -q "refs/heads/$ref" >/dev/null && { printf '%s' "$ref"; return; }
  done
}

# Linked worktrees of a main checkout, as `path<TAB>branch`: only those omac
# made, ~/.omac/worktrees/<project_id>/<name> (sess_worktree_create). A copy
# made on the fly (a review checkout under STATE, a `git worktree add` in
# $TMPDIR) or a Claude Code sub-agent's under .claude/worktrees/ is not a task.
project_worktrees() {
  local line path="" branch=""
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "worktree "*) path="${line#worktree }"; branch="" ;;
      "branch "*)   branch="${line#branch }"; branch="${branch#refs/heads/}" ;;
      "")           project_worktree_print "$1" "$path" "$branch"; path="" ;;
    esac
  done < <(git -C "$1" worktree list --porcelain 2>/dev/null)
  project_worktree_print "$1" "$path" "$branch"
}

project_worktree_print() {
  local name
  case "$2" in "$HOME/.omac/worktrees/"*/*) ;; *) return 0 ;; esac
  name="${2#"$HOME/.omac/worktrees/"*/}"
  case "$name" in ""|*/*) return 0 ;; esac
  printf '%s\t%s\n' "$2" "$3"
}

# The sub-agent worktrees under $1/.claude/worktrees/, as `path<TAB>head<TAB>branch`.
project_subagent_worktrees() {
  git -C "$1" worktree list --porcelain 2>/dev/null | awk -v dir="$1/.claude/worktrees/" '
    /^worktree / { path = substr($0, 10); head = ""; branch = "" }
    /^HEAD /     { head = substr($0, 6) }
    /^branch /   { branch = substr($0, 8); sub(/^refs\/heads\//, "", branch) }
    /^$/         { if (index(path, dir) == 1) print path "\t" head "\t" branch; path = "" }
    END          { if (index(path, dir) == 1) print path "\t" head "\t" branch }
  '
}

# The sub-agent worktrees the agent of the worktree $1 left, removed with their
# worktree-agent-* branch when their commits are all in its branch (cherry-picked
# or merged). Under the worktree, one with commits of its own or uncommitted
# changes is kept, unless $2 = force, and said; the status says whether any was.
# Claude Code may put them under the main checkout's .claude/worktrees/ too,
# where another agent's may be: one there goes only when it is clean and did
# work (commits beyond the branch's base) that is all in the branch, and force
# never touches them: one kept there is not this worktree's to say.
project_subagents_drop() {
  local path="$1" force="${2:-}" root own base sub head branch unique kept=""
  root=$(project_root_of "$path"); own=$(git -C "$path" branch --show-current 2>/dev/null)
  git -C "$root" worktree prune 2>/dev/null
  while IFS=$'\t' read -r sub head branch; do
    [ -n "$sub" ] || continue
    if [ -z "$force" ]; then
      if [ -n "$(git -C "$sub" status --porcelain 2>/dev/null)" ]; then
        kept="$kept; its sub-agent worktree ${sub#"$path"/} has uncommitted changes"; continue
      fi
      unique=$(git -C "$path" cherry HEAD "$head" 2>/dev/null | grep -c '^+')
      if [ "$unique" -gt 0 ]; then
        kept="$kept; its sub-agent worktree ${sub#"$path"/} holds $unique commit(s) not in ${own:-its branch}"; continue
      fi
    fi
    project_subagent_remove "$root" "$sub" "$branch" || kept="$kept; its sub-agent worktree ${sub#"$path"/} could not be removed"
  done < <(project_subagent_worktrees "$path")
  base=$(project_base "$root" "$own")
  if [ -z "$force" ] && [ "$root" != "$path" ] && [ -n "$own" ] && [ -n "$base" ]; then
    while IFS=$'\t' read -r sub head branch; do
      [ -n "$sub" ] && [ -n "$head" ] || continue
      [ -z "$(git -C "$sub" status --porcelain 2>/dev/null)" ] || continue
      [ "$(git -C "$root" rev-list --count "$base..$head" 2>/dev/null)" -gt 0 ] 2>/dev/null || continue
      [ "$(git -C "$path" cherry HEAD "$head" 2>/dev/null | grep -c '^+')" = 0 ] || continue
      project_subagent_remove "$root" "$sub" "$branch"
    done < <(project_subagent_worktrees "$root")
  fi
  [ -z "$kept" ] || { printf '%s\n' "${kept#; }"; return 1; }
}

# The sub-agent worktree $2 of the main checkout $1 removed, its worktree-agent-*
# branch ($3) with it.
project_subagent_remove() {
  git -C "$1" worktree remove --force "$2" >/dev/null 2>&1 || return 1
  case "$3" in worktree-agent-*) git -C "$1" branch -D "$3" >/dev/null 2>&1 ;; esac
  return 0
}

# `branch.<name>.omacbase <base>` lines of the repo $1; git is asked only when its config mentions one.
project_omac_bases() {
  local config
  [ -d "$1/.git" ] && state_slurp config "$1/.git/config" || config=omacbase
  case "$config" in *[Oo]mac[Bb]ase*) git -C "$1" config --get-regexp '\.omacbase$' 2>/dev/null ;; esac
  return 0
}

# Branches whose work has landed: a merged PR on GitHub (from the PR cache,
# which also catches squash merges), or merged into their base with their remote
# branch deleted since. A branch just created from the base is not merged:
# nothing of it has landed yet, and cleaning it up would lose the work to come.
project_merged_branches() {
  local base default_base="${2:-}" cache branch gone overrides line
  cache="$(project_state "prs-merged-$(state_slug "$1").txt")"
  # nocache ($3): the merged PRs are read elsewhere, from the one file that identifies them (state_tasks, #1010).
  [ "${3:-}" != nocache ] && [ -f "$cache" ] && { IFS= read -r -d '' line < "$cache"; printf '%s' "$line"; }
  gone=$(git -C "$1" for-each-ref --format='%(refname:short) %(upstream:track)' refs/heads 2>/dev/null \
    | awk '$2 == "[gone]" { print $1 }')
  [ -n "$gone" ] || return 0
  overrides=$(project_omac_bases "$1")
  [ -n "$default_base" ] || default_base=$(project_base "$1")
  if [ -n "$default_base" ]; then
    S_OVERRIDES="$overrides" git -C "$1" for-each-ref --merged="$default_base" --format='%(refname:short) %(upstream:track)' refs/heads 2>/dev/null \
      | awk 'BEGIN { n = split(ENVIRON["S_OVERRIDES"], O, "\n"); for (i = 1; i <= n; i++) { split(O[i], f, " "); k = f[1]; sub(/^branch\./, "", k); sub(/\.omacbase$/, "", k); own[k] = 1 } }
             $2 == "[gone]" && !($1 in own) { print $1 }'
  fi
  while IFS= read -r branch; do
    case $'\n'"$overrides" in *$'\n'"branch.$branch.omacbase "*) ;; *) continue ;; esac
    base=$(project_base "$1" "$branch")
    [ -n "$base" ] && git -C "$1" merge-base --is-ancestor "$branch" "$base" 2>/dev/null && printf '%s\n' "$branch"
  done <<< "$gone"
  return 0
}

project_rows() {
  local kind path section chip
  project_paths | while IFS=$'\t' read -r kind path; do
    project_load "$path"
    section="Projects"; [ "$kind" = found ] && section="$(short_path "$(dirname "$path")")"
    chip=""; [ "$PROJECT_DOCKER" = 1 ] && chip="docker"
    printf '%s\t%s\t%s\t%s\t%s\n' "$section" "$PROJECT_LABEL" "$path" "$(short_path "$path")" "$chip"
  done
}

# Enter on an agent row: straight to its session (seen, a done agent is idle), with the
# dev server's preview for a finished one, ready to review.
project_agent_goto() {
  local pane="$1" path="$2" status="$3"
  if [ -n "$path" ]; then
    printf '%s\n' "$path" > "$(project_state project-current)"
    [ "$status" = done ] && nohup "$OMAC_HOME/bin/omac" project --browse "$path" >/dev/null 2>&1 &
  fi
  sess_focus "$pane" || { [ -d "$path" ] && project_open "$path"; }
}
OMAC_HOOKS_AGENT_GOTO="${OMAC_HOOKS_AGENT_GOTO:-} project_agent_goto"

# ── Environments: `local` (PROJECT_DEV, the compose stack) or any `dev:<env>`
#    script of the main checkout, which runs the front against that env's data.

project_envs() {
  [ -f "$PROJECT_ROOT/package.json" ] || return 0
  awk '{ while (match($0, /"dev:[A-Za-z0-9_.-]+"[[:space:]]*:/)) {
           name = substr($0, RSTART + 5, RLENGTH - 5); sub(/".*/, "", name)
           if (name != "local") print name
           $0 = substr($0, RSTART + RLENGTH) } }' "$PROJECT_ROOT/package.json"
}

project_env_get() { project_kv_get project-env local; }
project_env_set() { project_kv_set project-env "$1"; }

# The env a task starts on when its start names none: the project's
# PROJECT_START_ENV (Settings › Projects › Workflow) while it is local or one of
# its dev:<env> scripts, else the last choice for this path. None (none) brings
# nothing up (issue_start_choices_keep) but keeps the last choice for a front.
project_start_env() {
  case "${PROJECT_START_ENV:-}" in
    "") ;;
    local) printf 'local'; return 0 ;;
    *) project_envs | grep -qxF -- "$PROJECT_START_ENV" && { printf '%s' "$PROJECT_START_ENV"; return 0; } ;;
  esac
  project_env_get
}

# Ask which env a front about to start runs against; the last choice for this
# path is preselected, so ⏎ is enough. Nothing to ask without dev:* scripts.
# With "task" (an issue, a review, a takeover), the project's start env
# (project_start_env) is preselected instead.
project_env_pick() {
  local envs rows last choice e
  # Chosen ahead, in the cockpit's side panel (board_issue start).
  [ -n "${OMAC_START_ENV:-}" ] && { printf '%s' "$OMAC_START_ENV"; return 0; }
  envs=$(project_envs)
  [ -z "$envs" ] && { echo local; return 0; }
  if [ "${1:-}" = task ]; then last=$(project_start_env); else last=$(project_env_get); fi
  # From the cockpit, nothing asked: the last choice for this path.
  omac_board && { printf '%s' "${last:-local}"; return 0; }
  rows=$(
    printf 'Environments\tlocal\tlocal\t%s\t%s\n' "$PROJECT_DEV" "$([ "$PROJECT_DOCKER" = 1 ] && echo docker)"
    while read -r e; do printf 'Environments\t%s\t%s\t%s\n' "$e" "$e" "$PROJECT_DEV:$e"; done <<< "$envs"
  )
  choice=$(choose_from "$(printf '%s\n' "$rows" | cut -f2)" "Run $PROJECT_TITLE against")
  [ -n "$choice" ] && printf '%s' "$choice"
}

# ── Agents: what a task adds to the agents brick (packages/agents/lib/accounts.sh): its MCP, its stack, its autopilot.

# on or off: whether the project whose main checkout is ROOT has a CI the loop waits for and a merge
# heeds. Its PROJECT_CI, else OMAC_CI, else on.
project_ci() {
  local value
  value=$(project_setting "$1" PROJECT_CI)
  printf '%s' "${value:-${OMAC_CI:-on}}"
}

# Whether a task's Start brings its environment up (#938): off, or bg (#1145) where the agent starts at once while
# project_launch brings the environment up in the background. The agent is never held for it (#1320): on, kept by an older
# Start, reads bg. A checkout never started reads off: no stack and no dev server
# until the card starts the front (front_restart).
project_stack_wait_default() { echo off; }
project_stack_wait_get() {
  local v; v=$(project_kv_get stack-wait "")
  case "$v" in off) printf off ;; on|bg) printf bg ;; *) project_stack_wait_default ;; esac
}
project_stack_wait_set() { project_kv_set stack-wait "$1"; }
project_stack_wait_hint() {
  case "$1" in
    bg) echo "the agent starts at once, the stack and the front come up in the background" ;;
    *) echo "the agent starts at once, nothing is brought up: start the front later from the card" ;;
  esac
}

# An orchestrator steers through omac's MCP tools (core/mcp.ts, role orchestrator), allowed without
# a prompt (the = form: both options take a list, and the prompt after them is not one): a tool outside the role does not exist, and the auto mode does not stop the ones it has.
# A task's agent (a worktree, not the main checkout) gets the role task, on its own worktree only: artifact, and note_orchestrator, its one
# channel of facts to its orchestrator through omac (#1140). A free session (sess_free) is no task: it gets the role
# specialist on its own worktree: artifact, and line_report for one a line of a checklist was handed to (#2108).
# Both, a task's agent and a free session, also get the headless browser of the QA (omac-browser, qa_browser_config, its
# screenshots in the checkout's proof folder) when the machine has a Chrome (#1511): the session starts it and it ends
# with the session, so that an agent never starts a Chrome of its own that would outlive it. It knows the project's test
# account when there is one (project_test_account, #2060).
# Choose the same OMAC role and scope for either stream protocol.
project_agent_mcp() {
  if [ -n "${PROJECT_AGENT_ORCHESTRATOR:-}" ]; then mcp_config orchestrator "" "" "${PROJECT_AGENT_FORK:-}"; return; fi
  project_task_agent || return 1
  if ! sess_free "$PROJECT_PATH"; then mcp_config task "$PROJECT_PATH"; return; fi
  mcp_config specialist "$PROJECT_PATH"
}
OMAC_HOOKS_AGENT_MCP="${OMAC_HOOKS_AGENT_MCP:-} project_agent_mcp"

project_claude_mcp() {
  local server browser tools cua account
  server=$(project_agent_mcp) || return 0
  case "$(jq -r '.mcpServers.omac.args[2]' <<< "$server")" in
    task) tools=mcp__omac__note_orchestrator,mcp__omac__artifact ;;
    specialist) tools=mcp__omac__artifact,mcp__omac__line_report ;;
    *) PROJECT_AGENT_ARGS+=("--mcp-config=$server" --allowedTools=mcp__omac); return 0 ;;
  esac
  account=$(test_account_file "$PROJECT_PATH")
  [ -f "$account" ] || account=""
  if browser=$(qa_browser_config "$(proof_dir "$PROJECT_PATH")" "$account" view 2>/dev/null) && [ -n "$browser" ]; then
    server=$(jq -nc --argjson omac "$server" --argjson browser "$browser" '{mcpServers: ($omac.mcpServers + $browser.mcpServers)}')
    tools="$tools,$QA_BROWSER_TOOLS"
  fi
  # Computer use (#1890): on a Mac whose driver the Core offered this task, its MCP server, and what the agent may not touch.
  if cua=$(computer_use_mcp 2>/dev/null) && [ -n "$cua" ]; then
    server=$(jq -nc --argjson omac "$server" --argjson cua "$cua" '{mcpServers: ($omac.mcpServers + $cua.mcpServers)}')
    tools="$tools,$COMPUTER_USE_TOOLS"
    PROJECT_AGENT_ARGS+=("--disallowedTools=$(computer_use_denied)")
  fi
  PROJECT_AGENT_ARGS+=("--mcp-config=$server" "--allowedTools=$tools")
}
OMAC_HOOKS_AGENT_ARGS="${OMAC_HOOKS_AGENT_ARGS:-} project_claude_mcp"

# The project's test account laid for the browser of the task's or free session's Claude about to start (#2060): the
# project's (test_account; on a worker, asked of the VPS by the task's lease), else the QA_TEST_* lines of the worktree here.
# No answer from the VPS is not « no account »: the copy of the last start is kept.
project_test_account() {
  local lines answered=1
  [ "$1" = claude ] && project_task_agent || return 0
  if worker_joined; then lines=$(worker_test_account_fetch "${PROJECT_WORKER_LEASE:-}" 2>/dev/null) || answered=""
  else lines=$(test_account "$PROJECT_ROOT") || answered=""; fi
  [ -n "$answered" ] || [ ! -f "$(test_account_file "$PROJECT_PATH")" ] || return 0
  [ -n "$lines" ] || lines=$(test_account_worktree "$PROJECT_PATH")
  test_account_lay "$PROJECT_PATH" "$lines"
}
OMAC_HOOKS_AGENT_BEFORE="${OMAC_HOOKS_AGENT_BEFORE:-} project_test_account"

# What that agent is told of it (prompt test-account): the names its browser knows, never a value; in its system prompt, so
# that a resume tells it again. Nothing without an account or a browser.
project_test_account_brief() {
  local file
  project_task_agent || return 0
  file=$(test_account_file "$PROJECT_PATH")
  [ -f "$file" ] && proof_chrome >/dev/null 2>&1 || return 0
  prompt_render test-account "names=$(account_names < "$file")"
}
OMAC_HOOKS_AGENT_SYSTEM="${OMAC_HOOKS_AGENT_SYSTEM:-} project_test_account_brief"

# What an agent of omac's own Mac is told of computer use (#2038), when the driver is offered to it as project_claude_mcp gives
# it: in its system prompt, so that a resume tells it again. A worker's agent has it in its brief (task-start).
project_computer_use_brief() {
  if worker_joined || ! project_task_agent; then return 0; fi
  computer_use_brief || return 0
}
OMAC_HOOKS_AGENT_SYSTEM="${OMAC_HOOKS_AGENT_SYSTEM:-} project_computer_use_brief"

# The task in autopilot (#1121), on or off, chosen at its start for every agent: on, Claude's plan is
# approved as it arrives once it lists no open points (packages/code/core/plan.ts), the task gets its loop row with
# merge=auto and the loop merges it under its hard stops; off, the plan waits for its Approve button
# and you merge. Kept for the worktree (claude-auto-plan) so a resume does the same; a checkout never
# started that way is off (#1128: never a project setting). With it on, omac answers « Yes,
# and use auto mode » on the plan's dialog (sess_plan_answer); nothing else is answered.
project_autopilot_decide() { core_node "$OMAC_HOME/packages/code/core/plan.ts" autopilot "${1:-}"; }
project_auto_plan_default() { project_autopilot_decide ""; }
project_auto_plan_get() {
  local v; v=$(project_kv_get claude-auto-plan "")
  case "$v" in on|off) printf '%s' "$v" ;; *) project_auto_plan_default ;; esac
}
project_auto_plan_set() { project_kv_set claude-auto-plan "$1"; }
project_auto_plan_hint() {
  case "$1" in
    on) echo "autopilot: the plan is approved as it arrives, the loop reviews and merges the task" ;;
    *) echo "a normal task: the plan waits for the Approve button and you merge" ;;
  esac
}

# on or off, the autopilot of an issue's start: as the side panel chose (OMAC_START_AUTO), else asked
# in a list, off preselected.
project_auto_plan_pick() {
  local default choice
  case "${OMAC_START_AUTO:-}" in on|off) printf '%s' "$OMAC_START_AUTO"; return 0 ;; esac
  default=$(project_auto_plan_default)
  omac_board && { printf '%s' "$default"; return 0; }
  choice=$(choose_from "$(printf 'autopilot\nnormal task\n')" "autopilot on $PROJECT_TITLE")
  case "$choice" in autopilot) choice=on ;; "normal task") choice=off ;; esac
  case "$choice" in on|off) printf '%s' "$choice" ;; *) return 1 ;; esac
}

# PACKAGE_MANAGER: the one whose lockfile checkout $1 has, pnpm when it has none. It installs the checkout
# (project_install_cmd) and starts its default front (project_load). No subshell: project_load runs in loops.
project_package_manager() {
  local lock
  PACKAGE_MANAGER=pnpm
  for lock in $WORKTREE_LOCKFILES; do
    [ -f "$1/$lock" ] || continue
    case "$lock" in package-lock.json) PACKAGE_MANAGER=npm ;; yarn.lock) PACKAGE_MANAGER=yarn ;; bun.lock*) PACKAGE_MANAGER=bun ;; esac
    return 0
  done
}

project_install_cmd() {
  local PACKAGE_MANAGER
  project_package_manager "${1:-$PROJECT_PATH}"
  printf '%s install' "$PACKAGE_MANAGER"
}

# Whether the front is the one omac starts when nothing says how (project_load), a package.json's dev script.
project_dev_is_default() { [ "${PROJECT_DEV:-}" = "${PROJECT_DEV_DEFAULT:-}" ]; }

# Whether the checkout loaded declares a front at all (#1808): a dev command project_dev_cmd gives (an .omac.yml
# process, a PROJECT_DEV, a package.json for the default one). Without one, omac env detect proposes an .omac.yml.
project_front_declared() { [ -n "$(project_dev_cmd local 2>/dev/null)" ]; }

project_dev_cmd() {
  local dev="$PROJECT_DEV" exports port
  # An .omac.yml with processes: every one on its port (omac env run, docs/ENVIRONMENTS.md § 5).
  if [ "$1" = local ] && [ -n "$(env_processes)" ]; then
    dev="omac env run $(printf '%q' "$PROJECT_PATH")"
    [ -n "$PROJECT_WORKTREE" ] && [ -f "$PROJECT_PATH/package.json" ] && dev="omac deps; $dev"
    printf '%s' "$dev"
    return 0
  fi
  # The default front is a package.json's: a checkout without one (and no
  # PROJECT_DEV of its own) has none, and its install would make one up.
  project_dev_is_default && [ ! -f "$PROJECT_PATH/package.json" ] && return 0
  [ "$1" != local ] && dev="$PROJECT_DEV:$1"
  exports="$(front_dev_env)"
  # A worktree's front on its own port, once its dependencies are installed
  # for its lockfile (packages/code/lib/worktree.sh).
  if port=$(worktree_front_port); then
    exports+="export PORT=$port; "
    dev+="$(worktree_front_port_args "$dev" "$port")"
  fi
  [ -n "$PROJECT_WORKTREE" ] && [ -f "$PROJECT_PATH/package.json" ] && dev="omac deps; $dev"
  [ -n "$exports" ] && exports="export TURBO_ENV_MODE=loose; $exports"
  printf '%s%s' "$exports" "$dev"
}

# ── Worktrees ───────────────────────────────────────────────────────────────

# The untracked .env files of checkout $1 (./path), out of node_modules: what a new
# worktree gets from it, here (project_copy_env) or on a worker (packages/workers/core/workerEnv.ts).
project_env_files() {
  local src="$1" f
  # A checkout inside (a project folder's dev/ROLE) keeps its own .env files: they are not this one's.
  (cd "$src" && find . \( -name node_modules -o \( -type d ! -path . -exec test -e '{}/.git' \; \) \) -prune -o -name '.env*' -type f -print) | while read -r f; do
    git -C "$src" ls-files --error-unmatch "$f" >/dev/null 2>&1 || printf '%s\n' "$f"
  done
}

# Untracked .env files are not in a fresh worktree: copy them from the main
# checkout, keeping their place in the tree, never over an existing file.
project_copy_env() {
  local src="$1" dst="$2" f
  project_env_files "$src" | while read -r f; do
    [ -e "$dst/$f" ] && continue
    mkdir -p "$(dirname "$dst/$f")" && cp -p "$src/$f" "$dst/$f"
  done
}

# Remove the worktree at $1, no questions asked: its tmux session (and the
# agent in it) closed, then the checkout. One with
# uncommitted changes is kept; the reason is printed. $3 how the task ends for its recap (#1027): merged, closed,
# discarded or cleaned, none for a worktree that never was a task; empty reads it from the PR caches.
project_worktree_drop() {
  local ids err proof agent name dir force="${2:-}" outcome="${3:-}"
  project_load "$1"
  [ -n "$PROJECT_WORKTREE" ] || { echo "it is the project's main checkout, not a worktree"; return 1; }
  ! project_has_repo "$PROJECT_ROOT" || project_subagents_drop "$PROJECT_PATH" "$force" || return 1
  if project_has_repo "$PROJECT_ROOT"; then
    if [ -z "$force" ] && [ -n "$(git -C "$PROJECT_PATH" status --porcelain 2>/dev/null)" ]; then
      echo "it has uncommitted changes"; return 1
    fi
  elif [ -z "$force" ] && [ -n "$(ls -A "$PROJECT_PATH" 2>/dev/null)" ]; then
    echo "its session folder holds files"; return 1
  fi
  [ "$outcome" = none ] || recap_keep "$PROJECT_PATH" "$outcome"
  proof=$(proof_dir_path "$PROJECT_PATH")
  agent=$(project_agent_base_name)
  shell_stop "$PROJECT_PATH"
  ids=$(tmux_close_all "$PROJECT_PATH")
  stop_dir_processes "$PROJECT_PATH"
  envstack_remove
  docker_ports_release "$(worktree_front_stack)"
  if project_has_repo "$PROJECT_ROOT"; then
    err=$(git -C "$PROJECT_ROOT" worktree remove ${force:+--force} "$PROJECT_PATH" 2>&1 >/dev/null) || { echo "${err:-it has changes}"; return 1; }
  else
    rm -rf "$PROJECT_PATH" || { echo "its session folder could not be removed"; return 1; }
  fi
  issue_group_core forget "$PROJECT_PATH" || return 1
  project_parked_forget "$PROJECT_PATH"
  idle_forget "$PROJECT_PATH"
  agent_tmpdir_drop "$(agent_tmpdir)"
  rm -rf "$proof"
  test_account_lay "$PROJECT_PATH" ""
  for name in "$agent" $ids; do
    [ -n "$name" ] || continue
    for dir in agents transcripts activity; do rm -f "$(project_state "$dir")/$name"; done
    stream_forget "$name"
  done
}

# A removed worktree is no longer set aside (packages/code/core/parked.ts): a new one at the same path starts in the flow.
project_parked_forget() {
  state_rows parked | grep -qF "$1" || return 0
  core_node "$OMAC_HOME/packages/code/core/parked.ts" "$(state_dir)" forget "$1" >/dev/null || true
}

# From the cockpit, it has confirmed already: $2 = force discards the changes.
project_worktree_remove() {
  local why
  [ -d "$1" ] || { echo "$(short_path "$1") is already cleaned up"; return 0; }
  project_load "$1"
  why=$(project_worktree_drop "$1" "${2:+1}") || { echo "Kept $PROJECT_TITLE: $why"; return 1; }
  notify "OMAC" "Removed $PROJECT_TITLE"
}

# ── Open a checkout ─────────────────────────────────────────────────────────

# Everything after the checkout and its env are known: remember them, Docker,
# browser, and the agent's session last.
project_launch() {
  local env="$1" ws="$2"
  local dev
  printf '%s\n' "$PROJECT_PATH" > "$(project_state project-current)"
  dev=$(tmux_dev_auto "$(project_dev_cmd "$env")")
  if [ -n "$PROJECT_WORKTREE" ] && [ "$(project_stack_wait_get)" = off ]; then
    worktree_front_claim
    [ -d "$PROJECT_PATH" ] || { notify "OMAC" "$(short_path "$PROJECT_PATH") does not exist: nothing opened"; return 1; }
    OMAC_DEV_EMPTY=1 tmux_show "$ws" "$dev"
    return
  fi
  project_docker "$env"
  envstack_worktree "$env"
  worktree_front_claim
  [ -z "$dev" ] || nohup "$OMAC_HOME/bin/omac" project --browse "$PROJECT_PATH" >/dev/null 2>&1 &
  [ -d "$PROJECT_PATH" ] || { notify "OMAC" "$(short_path "$PROJECT_PATH") does not exist: nothing opened"; return 1; }
  tmux_show "$ws" "$dev"
}

project_open() {
  local ws env
  project_load "$1"
  # Only a front about to start asks for its env; a running one keeps its own.
  if ws=$(tmux_find "$PROJECT_PATH"); then
    env=$(project_env_get)
  else
    ws=""
    env=$(project_env_pick) || return 0
    project_env_set "$env"
  fi
  # The session was closed, or its agent stopped, not the work: resume the
  # agent's conversation. In a main checkout, that agent is the orchestrator
  # when there is one.
  if [ -z "$ws" ] || orchestrator_tmux_free "$ws"; then
    PROJECT_AGENT=$(project_agent_get); PROJECT_AGENT_MODE=resume
    [ -z "$PROJECT_WORKTREE" ] && orchestrator_on && orchestrator_agent_env
  fi
  project_sync
  project_launch "$env" "$ws"
}

# A checkout without its agent opened again (sess_agent_send, OMAC_HOOKS_AGENT_OPEN): its held Start tried again, else the
# checkout opened, which resumes its agent.
project_reopen() {
  if [ -n "$(stack_held_row "$1")" ]; then
    ( project_load "$1" >/dev/null 2>&1; stack_decide "$1" retry ) >/dev/null 2>&1
  else
    project_open "$1"
  fi
}
OMAC_HOOKS_AGENT_OPEN="${OMAC_HOOKS_AGENT_OPEN:-} project_reopen"

# omac project add PATH [LABEL] | show [LABEL] | set LABEL KEY VALUE | unset LABEL KEY | resource … | repo add|create … (#1663) | move OLD NEW [--repo ROLE]
# (project_move, #1528): a folder declared as
# a project, with or without a git repo (#1466); its resources (project_resource_cmd, #1467); a declared project's settings, the ones the Settings view does not show too
# (PROJECT_CHECKS, PROJECT_CI, PROJECT_AGENT_POOL…, docs/PROJECTS.md).
cmd_project() {
  case "${1:-}" in
    add) [ $# -ge 2 ] && [ $# -le 3 ] || { echo "usage: omac project add PATH [LABEL]" >&2; return 1; }
      project_add "$2" "${3:-}"; return ;;
    show) if [ "${2:-}" = --workspace ]; then
        [ $# -eq 3 ] || { echo "usage: omac project show --workspace ID" >&2; return 1; }
        local PROJECT_SHOW_ROOTS
        PROJECT_SHOW_ROOTS=$(workspace_roots "$3") || return 1
        project_settings_show ""; return
      fi
      project_settings_show "${2:-}"; return ;;
    connectors) if [ "${2:-}" = --dir ]; then
        [ $# -le 3 ] || { echo "usage: omac project connectors ROOT | --dir [DIR]" >&2; return 1; }
        metier_account_json "${3:-}"; return
      fi
      if [ $# -eq 4 ] && [ "$3" = --check ]; then
        claude_connector_check "$(project_run_claude_dir "$2")" "$4" || { echo "claude did not say whether $4 is connected" >&2; return 1; }
        return 0
      fi
      if [ $# -gt 4 ] && [ "$3" = --check ]; then
        claude_connectors_check "$(project_run_claude_dir "$2")" "${@:4}" || { echo "claude did not say which connectors it has" >&2; return 1; }
        return 0
      fi
      [ $# -eq 2 ] || { echo "usage: omac project connectors ROOT [--check NAME…] | --dir [DIR]" >&2; return 1; }
      metier_account_json "$(project_run_claude_dir "$2")" "$2"; return ;;
    resource) shift; project_resource_cmd "$@"; return ;;
    repo) shift; project_repo_cmd "$@"; return ;;
    move) shift; project_move "$@"; return ;;
    export) [ $# -le 2 ] || { echo "usage: omac project export [PATH]" >&2; return 1; }
      project_config_export "$(project_root_of "$(project_realpath "${2:-$PWD}")")"; return ;;
    import) [ $# -ge 2 ] && [ $# -le 3 ] && [ -f "$2" ] || { echo "usage: omac project import FILE [PATH]" >&2; return 1; }
      project_config_import "$(project_root_of "$(project_realpath "${3:-$PWD}")")" < "$2" || return 1
      state_projects 2>/dev/null; return 0 ;;
    set) [ $# -eq 4 ] || { echo "usage: omac project set LABEL KEY VALUE" >&2; return 1; }
      project_settings_set "$2" "$3" "$4"; return ;;
    unset) [ $# -eq 3 ] || { echo "usage: omac project unset LABEL KEY" >&2; return 1; }
      project_settings_set "$2" "$3" ""; return ;;
  esac
  omac_path
  [ "${1:-}" = "--browse" ] && { project_load "$2"; project_browse; }
}

# Each declared project (LABEL's alone when given, or the folder LABEL found but not declared): `label<TAB>root`, then one `  KEY=value` per setting, the value
# quoted as bash would read it, and one `  ~/path: KEY=value` per setting of one of its repos (#1526). PROJECT_SHOW_ROOTS,
# when set, keeps the projects whose folder it lists, one per line (omac project show --workspace ID, #1679).
project_settings_show() {
  local root label key value shown="" heading="" hidden=""
  project_declared
  while IFS=$'\t' read -r root label key value; do
    [ -n "$root" ] && [ "$root" != @repo ] && { [ -z "${1:-}" ] || [ "$label" = "$1" ]; } || continue
    if [ -n "${PROJECT_SHOW_ROOTS+set}" ] && [ -z "$key" ]; then
      case $'\n'"$PROJECT_SHOW_ROOTS"$'\n' in *$'\n'"$root"$'\n'*) hidden="" ;; *) hidden="$label" ;; esac
    fi
    [ -z "$hidden" ] || [ "$label" != "$hidden" ] || continue
    shown=1
    if [ -z "$key" ]; then printf '%s\t%s\n' "$label" "$root"; heading="$root"
    elif [ "$root" = "$heading" ]; then printf -v value '%b' "$value"; printf '  %s=%q\n' "$key" "$value"
    else printf -v value '%b' "$value"; printf '  %s: %s=%q\n' "$(short_path "$root")" "$key" "$value"; fi
  done <<< "$PROJECT_SETTINGS_TEXT"
  [ -n "$shown" ] || [ -z "${1:-}" ] || project_settings_show_found "$1"
}

# project_settings_show_found NAME: a folder NAME found under the projects or the dev dir but not declared (#1400),
# shown without settings with the command that declares it; any other NAME refused.
project_settings_show_found() {
  local kind path
  while IFS=$'\t' read -r kind path; do
    [ "$kind" = found ] && [ "${path##*/}" = "$1" ] || continue
    printf '%s\t%s\n' "$1" "$path"
    echo "  not declared, no settings: omac project add $(short_path "$path") declares it, then omac project set $1 KEY VALUE" >&2
    return 0
  done <<< "$(project_paths)"
  echo "No project $1, declared or found in $(short_path "$(projects_dir)") or $(short_path "$(projects_dev_dir)"): omac project show lists the declared ones, omac project add PATH declares a folder" >&2
  return 1
}

# project_add PATH [LABEL]: the folder PATH declared as a project named LABEL (its folder's name by default).
project_add() {
  local root label out
  [ -d "$1" ] || { echo "No folder at $1" >&2; return 1; }
  root=$(project_realpath "$1")
  label="${2:-${root##*/}}"
  out=$(jq -nc --arg label "$label" --arg root "$root" '{old: "", label: $label, root: $root}' | project_settings_call save) \
    || { printf '%s\n' "${out:-Could not declare $root}" >&2; return 1; }
  state_projects 2>/dev/null
  if project_has_repo "$root"; then project_arrive "$root"; echo "Declared $label: $(short_path "$root")"
  else echo "Declared $label: $(short_path "$root"), a folder without a git repo (no issues, PRs, worktrees nor loop)"; fi
}

# A project's config as a file to give a colleague (#1388): the settings kept for the checkout ROOT
# (packages/base/core/projectSettings.ts, exportConfig), with its base branch (`git config omac.base`), as JSON.
project_config_export() {
  local root="$1" config base
  [ -d "$root" ] || { echo "No folder at $root" >&2; return 1; }
  config=$(jq -nc --arg root "$root" '{root: $root}' | project_settings_call export) || { printf '%s\n' "$config" >&2; return 1; }
  base=$(git -C "$root" config omac.base 2>/dev/null)
  jq --arg base "$base" 'if $base == "" then . else . + {base: $base} end' <<< "$config"
}

# Such a file (stdin) applied to the checkout ROOT: its settings set, the project declared if it was only found, and its
# base branch set in the repo's git config.
project_config_import() {
  local root="$1" config base out
  [ -d "$root" ] || { echo "No folder at $root" >&2; return 1; }
  config=$(jq -c . 2>/dev/null) && [ -n "$config" ] || { echo "Not a JSON file" >&2; return 1; }
  base=$(jq -r '.base // "" | strings' <<< "$config")
  [ -z "$base" ] || [[ "$base" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] || { echo "Not a branch name: $base" >&2; return 1; }
  out=$(jq -nc --arg root "$root" --argjson config "$config" '{root: $root, config: ($config | del(.base))}' | project_settings_call import-config) \
    || { printf '%s\n' "$out" >&2; return 1; }
  [ -z "$base" ] || ! git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || git -C "$root" config omac.base "$base"
  jq -r --arg base "$base" '"Imported into \(.label): \(.settings | join(", ") | if . == "" then "no setting" else . end)\(if $base == "" then "" else ", base \($base)" end)"' <<< "$out"
}

# project_settings_set LABEL KEY VALUE: KEY of the declared project LABEL set to VALUE, unset when VALUE is empty.
project_settings_set() {
  jq -nc --arg label "$1" --arg key "$2" --arg value "$3" '{label: $label, settings: {($key): $value}}' | project_settings_call set
}

# What the board hands over: an agent's pane, a checkout, or one to ship.
project_act() {
  local choice="$1" pane path status
  case "$choice" in
    ship\|*) ship "${choice#ship|}" ;;
    alt$'\t'ship\|*) ship "${choice#alt$'\t'ship|}" draft ;;
    agent\|*)
      pane="${choice#agent|}"; path="${pane#*|}"; pane="${pane%%|*}"
      status=$(sess_agents | awk -F'\t' -v k="$pane" '($6 == k || $2 == k) { print $1; exit }')
      project_agent_goto "$pane" "$path" "$status" ;;
    *) project_open "$choice" ;;
  esac
}

# Claude started or resumed on an issue in plan-code with its plan approved as
# it arrives (project_auto_plan_pick).
tmux_agent_auto_plan() {
  local flow
  if [ "$1" = codex ]; then
    [ "$2" = resume ] || [ "${PROJECT_AGENT_FLOW:-}" = plan-code ] || return 1
    [ "$(project_auto_plan_get)" = on ]
    return
  fi
  [ "$1" = claude ] || return 1
  case "$2" in resume) flow=$(project_claude_flow_get) ;; *) flow="${PROJECT_AGENT_FLOW:-}" ;; esac
  [ "$flow" = plan-code ] && [ "$(project_auto_plan_get)" = on ]
}
OMAC_HOOKS_AUTO_PLAN="${OMAC_HOOKS_AUTO_PLAN:-} tmux_agent_auto_plan"
# The plan rule of the agents brick (sess_plan_approvable, the stream bridge's --plan-rule): packages/code/core/plan.ts.
OMAC_PLAN_RULE="$OMAC_HOME/packages/code/core/plan.ts"
# omac's own MCP tools (tasks, issues, loop, batches, review), registered on the conversation brick's server (omac mcp).
OMAC_MCP_TOOLS="${OMAC_MCP_TOOLS:-} $OMAC_HOME/packages/code/core/mcpTools.ts"
# omac's routes and what it starts beside them on the cockpit's server (omac serve), from the checkout that serves.
OMAC_SERVER_MODULES="packages/code/core/routes.ts"
# omac's tables keyed by a repo's path, rewritten when a project or a repo moves (project_move, #1528).
OMAC_PROJECT_MOVE_MODULES="${OMAC_PROJECT_MOVE_MODULES:-} $OMAC_HOME/packages/code/core/repoMove.ts"

# The git checkouts a move from $1 to $2 took along: $2 itself and those of its dev/ folder, `old<TAB>new`.
project_moved_checkouts() {
  local checkout
  for checkout in "$2" "$2"/dev/*; do
    [ -d "$checkout" ] && [ ! -L "$checkout" ] && project_has_repo "$checkout" || continue
    printf '%s\t%s\n' "$1${checkout#"$2"}" "$checkout"
  done
}

# The compose project name docker gives the folder $1 by default: its name in lower case, letters, digits, _ and - only.
compose_default_name() { basename "$1" | tr '[:upper:]' '[:lower:]' | LC_ALL=C sed 's/[^a-z0-9_-]//g'; }

# project_move_compose OLD NEW: a checkout with a compose file whose folder's name changed keeps its compose project name
# (else its dev volumes are orphaned): COMPOSE_PROJECT_NAME=<the old one> added to its .env when neither its compose
# file nor its .env names one; a COMPOSE_PROJECT_NAME that is the folder's default name again (a move back) taken away.
project_move_compose() {
  local old="$1" new="$2" file compose="" was now
  for file in "$new"/compose.y*ml "$new"/docker-compose.y*ml; do
    [ -f "$file" ] || continue
    grep -q '^name:' "$file" && return 0
    compose=1
  done
  [ -n "$compose" ] || return 0
  was=$(compose_default_name "$old"); now=$(compose_default_name "$new")
  if grep -qx "COMPOSE_PROJECT_NAME=$now" "$new/.env" 2>/dev/null; then
    grep -vx "COMPOSE_PROJECT_NAME=$now" "$new/.env" > "$new/.env.omac-move" || true
    if [ -s "$new/.env.omac-move" ]; then cat "$new/.env.omac-move" > "$new/.env"; else rm -f "$new/.env"; fi
    rm -f "$new/.env.omac-move"
  elif [ "$was" != "$now" ] && ! grep -q '^COMPOSE_PROJECT_NAME=' "$new/.env" 2>/dev/null; then
    printf 'COMPOSE_PROJECT_NAME=%s\n' "$was" >> "$new/.env"
  fi
}

# OMAC_HOOKS_PROJECT_MOVE (project_move): each checkout moved has its worktrees found again (git worktree repair) and keeps
# its compose project name.
project_move_repos() {
  local old new
  while IFS=$'\t' read -r old new; do
    git -C "$new" worktree repair >/dev/null 2>&1 || echo "git worktree repair failed in $(short_path "$new")" >&2
    project_move_compose "$old" "$new"
  done < <(project_moved_checkouts "$1" "$2")
  state_projects 2>/dev/null
  return 0
}
OMAC_HOOKS_PROJECT_MOVE="${OMAC_HOOKS_PROJECT_MOVE:-} project_move_repos"
