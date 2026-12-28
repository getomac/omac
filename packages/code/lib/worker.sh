# shellcheck shell=bash
# omac — what a task needs on a worker (#1155, docs/WORKERS.md), beside the workers brick (packages/workers/lib/worker.sh):
# the GitHub half of a Start on the VPS (issue-branch, resume-brief), the task's checkout started on the machine
# (task-start), its settings from the VPS, the git and front its daemon relays (omac worker stats, front, load) and the .env
# files and the test account the VPS gives (omac worker env-files, test-account). Wired into the brick by its subcommands (worker_cmd_*), its inventory
# (OMAC_HOOKS_WORKER_INVENTORY) and the daemon's services (OMAC_WORKER_SERVICES).

# The daemon's services: the relay in front of each task's front (packages/code/core/frontRelay.ts).
OMAC_WORKER_SERVICES="$OMAC_HOME/packages/code/core/workerServices.ts"
WORKER_USAGE="${WORKER_USAGE:-} | load | stats PATH [SESSION] | front PATH | env-files ROOT | test-account ROOT | sweep"

# What a worker forces, whatever its config.sh says (#1178): its fronts served on the tailnet for the cockpit to open
# (OMAC_FRONT_HOST=tailscale), no browser window nor terminal opened on the machine (OMAC_STAY); no notification to its
# OS either (os_notifications_on).
worker_mode_force() {
  worker_joined || return 0
  export OMAC_FRONT_HOST=tailscale OMAC_STAY=1
}

# worker_stats PATH [SESSION]: what state_tasks reads of a local worktree with git, for the Core to show the row of a task that runs
# here (#1156): {ahead, added, removed, dirty, unpushed, upstream, head, agent, files}, files those its branch changed (state_changed_files, #2059), agent up or gone (tmux_agent_state, #1964) in SESSION, the task's (a worktree can keep an older session whose agent is dead, #1972), else in the first session on PATH, against the branch's omac base, else the project's,
# fetched again when it is on origin (worktree_base_fresh: this clone's own copy of main falls behind, #1618).
worker_stats() {
  local path="$1" session="${2:-}" status line files="" head="" tracked="" dirty=0 unpushed=0 upstream=-1 branch own stat added=0 removed=0 ahead=0
  [ -d "$path" ] || { echo "worker stats: no worktree at $path" >&2; return 1; }
  status=$(git -C "$path" status --porcelain=v2 --branch 2>/dev/null) || return 1
  case $'\n'"$status" in *$'\n'[!#]*) dirty=1 ;; esac
  while IFS= read -r line; do
    case "$line" in
      '# branch.oid '*) head="${line#\# branch.oid }"; [ "$head" = "(initial)" ] && head="" ;;
      '# branch.upstream '*) tracked="${line#\# branch.upstream }" ;;
      '# branch.ab +'*) unpushed="${line#\# branch.ab +}"; unpushed="${unpushed%% *}" ;;
      '#'*) ;;
      *) break ;;
    esac
  done <<< "$status"
  branch=$(git -C "$path" symbolic-ref --short -q HEAD)
  own=$(git -C "$path" config --get "branch.$branch.omacbase" 2>/dev/null)
  if [ -n "$own" ] && git -C "$path" rev-parse -q --verify "origin/$own" >/dev/null; then own="origin/$own"; else own=$(project_base "$path"); fi
  if [ -n "$own" ]; then
    worktree_base_fresh "$path" "$own"
    ahead=$(git -C "$path" rev-list --count "$own..HEAD" 2>/dev/null || echo 0)
    stat=$(git -C "$path" diff --shortstat "$own...HEAD" 2>/dev/null)
    [ "$ahead" = 0 ] || files=$(state_changed_files "$path" "$own")
    [[ "$stat" =~ ([0-9]+)\ insertion ]] && added="${BASH_REMATCH[1]}"
    [[ "$stat" =~ ([0-9]+)\ deletion ]] && removed="${BASH_REMATCH[1]}"
  fi
  if [ -n "$branch" ] && git -C "$path" rev-parse -q --verify "origin/$branch" >/dev/null; then
    if [ "$tracked" = "origin/$branch" ]; then upstream="$unpushed"
    else upstream=$(git -C "$path" rev-list --count "origin/$branch..HEAD" 2>/dev/null || echo -1); fi
  fi
  jq -nc --argjson ahead "${ahead:-0}" --argjson added "${added:-0}" --argjson removed "${removed:-0}" --argjson dirty "$dirty" \
    --argjson unpushed "${unpushed:-0}" --argjson upstream "${upstream:--1}" --arg head "$head" --arg files "$files" --arg agent "$(tmux_agent_state "${session:-$(tmux_find "$path")}")" \
    '{ahead: $ahead, added: $added, removed: $removed, dirty: $dirty, unpushed: $unpushed, head: $head, agent: $agent} + (if $upstream >= 0 then {upstream: $upstream} else {} end) + (if $files == "" then {} else {files: $files} end)'
}

# worker_front PATH: the front of a task this worker runs (#1158): the port of its dev server, served
# on the tailnet as the VPS serves a front (front_expose: on its port + 10000, always through the daemon's relay, so that
# the cockpit frames it with its picker; served again when Tailscale lost it): {port, url}, the url only once
# Tailscale serves it (OMAC_FRONT_HOST=tailscale here); without a package.json (a front from the .omac
# file), the lowest port listening from inside the worktree, as state_tasks finds it. With dev, the state of the dev window
# of its session as tmux_dev_states says it on the VPS (up, down, none), also while nothing answers on that port. Without a
# url, unpublished says why (worker_front_unpublished), for the cockpit to show it with the front's logs.
worker_front() {
  local path="$1" port="" url="" unpublished="" dev
  [ -d "$path" ] || { echo '{}'; return 0; }
  project_load "$path"
  dev=$(tmux_dev_state "$(tmux_find "$path")")
  port=$(worktree_front_port 2>/dev/null)
  [ -n "$port" ] || port=$(running_listeners | awk -F'\t' -v p="$path/" 'index($4 "/", p) == 1 { print $2; exit }')
  [[ "$port" =~ ^[0-9]+$ ]] && { curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/" || curl -sg -o /dev/null --max-time 2 "http://[::1]:$port/"; } || { jq -nc --arg dev "$dev" '{dev: $dev}'; return 0; }
  front_expose "$port"
  url="$(front_url "$port")$PROJECT_URL_PATH"
  case "$url" in http://localhost:*) url="" ;; esac
  [ -n "$url" ] || ! front_on || unpublished=$(worker_front_unpublished "$port")
  jq -nc --argjson port "$port" --arg url "$url" --arg dev "$dev" --arg unpublished "$unpublished" \
    '{port: $port, dev: $dev} + (if $url == "" then {} else {url: $url} end) + (if $unpublished == "" then {} else {unpublished: $unpublished} end)'
}

# Why the front of a port found is not published on the tailnet (#1290): the error front_expose kept (Tailscale refused,
# not installed), the MagicDNS name missing, else the first hop that does not answer (front_hops).
worker_front_unpublished() {
  local error
  error=$(front_error)
  if [ -n "$error" ]; then printf '%s' "$error"
  elif ! serve_tailscale_bin >/dev/null; then printf 'Tailscale is not installed'
  elif [ -z "$(front_name)" ]; then printf 'Tailscale gives no MagicDNS name'
  elif error=$(front_hops "$1"); then printf 'not served on the tailnet yet'
  else printf '%s' "$error"; fi
}

# The room of this machine (#1202), what the Core decides a start on: its sessions in omac's tmux server, its task agents (the
# agent pane of a session, not its dev windows), its memory available and total in MB, and whether it is full by the rule a
# stack waits on here (stack_machine_full), with why, and its agents' slice (agents_slice_show, #1790), and their memory
# pressure with each session's weight when agents run in it (agents_pressure_read, #1870: the Core tells a lasting
# saturation). Read again at each poll's interval by the daemon (omac worker load).
worker_load() {
  local available total sessions agents full=false pressure
  IFS=$'\t' read -r available total <<< "$(stack_machine_memory_mb)"
  sessions=$(tmx list-sessions 2>/dev/null | wc -l | tr -d ' ')
  agents=$(tmx list-panes -a -F '#{window_name}|#{pane_index}|#{@omac_agent}' 2>/dev/null | awk -F'|' '$1 == "ia" && $2 == "0" && $3 != ""' | wc -l | tr -d ' ')
  if stack_machine_full; then full=true; fi
  pressure=$(agents_pressure_read 2>/dev/null)
  jq -nc --arg sessions "$sessions" --arg agents "$agents" --arg available "$available" --arg total "$total" --argjson full "$full" --arg why "$MACHINE_FULL_WHY" --arg slice "$(agents_slice_show)" --arg pressure "$pressure" '
    {sessions: ($sessions | tonumber? // 0), agents: ($agents | tonumber? // 0), memoryMb: ($available | tonumber? // null),
     totalMb: ($total | tonumber? // null), full: $full, slice: $slice} + (if $full then {why: $why} else {} end)
    + (($pressure | fromjson? // null) as $read | if ($read | type) == "object" then {pressure: $read} else {} end)'
}

# The branch of issue NUMBER already on origin and not merged, the first one, nothing when there is none: a Start on a worker
# takes it again rather than make a suffixed one (#1158). Read after a fetch that pruned the branches deleted on GitHub.
worker_issue_branch_kept() {
  local root="$1" number="$2" merged ref
  merged=$(project_merged_branches "$root")
  while IFS= read -r ref; do
    [ -n "$ref" ] || continue
    grep -qxF -- "$ref" <<< "$merged" && continue
    printf '%s' "$ref"
    return 0
  done <<< "$(git -C "$root" for-each-ref --format='%(refname:lstrip=3)' "refs/remotes/origin/$number-*" 2>/dev/null)"
  return 0
}

# What decides a task, or how its agent starts, on a worker comes from the VPS (#1187, docs/WORKERS.md § 5): these settings
# of its project and of its config.sh go with each task-start, are the task's alone (worker_task_settings_file) and
# win over the worker's config.sh and project settings. None is a secret. PROJECT_ENV_SHA and PROJECT_ENV_KEPT are no settings:
# the fingerprint of the project's environment the user validated, and the text of the one omac keeps (#1809), when it does.
# PROJECT_GH_USER is the project's GitHub account as the VPS resolves it (project, then workspace): the worker clones,
# fetches, pushes and opens the PR with it, and keeps it in its own settings of the project (#1821).
WORKER_VPS_PROJECT_KEYS="PROJECT_ENV_SHA PROJECT_ENV_KEPT PROJECT_GH_USER PROJECT_DEV PROJECT_URL_PATH PROJECT_DOCKER PROJECT_TEST PROJECT_WORKTREE_SETUP PROJECT_PRECHECK PROJECT_CHECKS PROJECT_QA PROJECT_QA_CONTRACT PROJECT_PR_QA PROJECT_PR_QA_TEXT PROJECT_START_ENV PROJECT_START_MODE PROJECT_TASK_CONNECTORS PROJECT_CONCISE_CHAT"
WORKER_VPS_OMAC_KEYS="OMAC_REPORT_GATE OMAC_CONCISE_CHAT OMAC_CLAUDE_CODE_MODEL OMAC_CLAUDE_PLANNER_MODEL OMAC_CLAUDE_CODER_MODEL OMAC_CLAUDE_SUBAGENT_MODEL OMAC_CLAUDE_EFFORT OMAC_CLAUDE_PERMISSION_MODE OMAC_SUPERVISOR OMAC_CHECKPOINTS OMAC_BASE_BRANCH OMAC_COMPUTER_USE"

# The only settings of a project a worker keeps and reads: where the project is, and this machine's accounts.
WORKER_MACHINE_PROJECT_KEYS="PROJECT_PATH PROJECT_GH_USER PROJECT_CLAUDE_CONFIG_DIR"

# The settings of the VPS a task on a worker runs with (#1178, #1187), as JSON {NAME: value}: the WORKER_VPS_PROJECT_KEYS
# ROOT's project sets, and the WORKER_VPS_OMAC_KEYS this omac has, empty ones too (an empty model is Claude's own).
# PROJECT_TASK_CONNECTORS is no setting: the claude.ai connectors of the project's metier code read here (#1490), - for none.
worker_project_settings() {
  local root pairs=() key value file
  root=$(project_realpath "$1")
  for key in $WORKER_VPS_PROJECT_KEYS; do
    case "$key" in
      PROJECT_TASK_CONNECTORS)
        value=$(metiers_node connectors "$root" code 2>/dev/null) || value=""
        pairs+=("$key" "${value:--}")
        continue ;;
      PROJECT_ENV_SHA) value=$(env_validated_sha "$root") ;;
      PROJECT_ENV_KEPT) value=$(file=$(env_kept_file "$root") && cat "$file" && printf x); value=${value%x} ;;
      *) value=$(project_setting "$root" "$key") ;;
    esac
    [ -z "$value" ] || pairs+=("$key" "$value")
  done
  for key in $WORKER_VPS_OMAC_KEYS; do [ -z "${!key+set}" ] || pairs+=("$key" "${!key}"); done
  jq -nc 'reduce range(0; $ARGS.positional | length; 2) as $i ({}; . + {($ARGS.positional[$i]): $ARGS.positional[$i + 1]})' --args ${pairs[@]+"${pairs[@]}"}
}

# Settings task-start may carry: an object of strings, 4000
# characters at most (an environment kept in omac, 60000), the url path and docker in the shape project_load takes. A key outside
# WORKER_VPS_PROJECT_KEYS and WORKER_VPS_OMAC_KEYS is one a newer Core sends (#1999): worker_task_settings_write leaves it out.
worker_project_settings_valid() {
  jq -e '
    type == "object"
    and all(to_entries[]; (.value | type == "string") and (.value | length) <= (if .key == "PROJECT_ENV_KEPT" then 60000 else 4000 end))
    and ((.PROJECT_URL_PATH // "") | test("^(/[A-Za-z0-9._~/?=&%#:+-]{0,200})?$"))
    and ((.PROJECT_DOCKER // "") | test("^[01]?$"))' <<< "$1" >/dev/null 2>&1
}

# worker_project_settings_write ROOT [PROJECT ROLE [ACCOUNT]]: ROOT's settings on this worker cut to WORKER_MACHINE_PROJECT_KEYS,
# ROOT declared when it is not yet: nothing else of them decides a task here. ACCOUNT, the GitHub account the VPS sent
# (#1821), becomes its PROJECT_GH_USER, for the commands run outside a task too. A clone placed at ~/Projets/PROJECT/dev/ROLE (#1529)
# is named PROJECT-ROLE, so that two projects' repos of one role (site-web) stand side by side; another keeps its folder's
# name. Says why when it cannot.
worker_project_settings_write() {
  local label=""
  [ -z "${2:-}" ] || [ -z "${3:-}" ] || label="$2-$3"
  jq -nc --arg root "$1" --arg label "$label" --arg keys "$WORKER_MACHINE_PROJECT_KEYS" --arg account "${4:-}" \
    '{root: $root, only: ($keys | split(" ")), settings: (if $account == "" then {} else {PROJECT_GH_USER: $account} end)}
     + (if $label == "" then {} else {label: $label} end)' \
    | project_settings_call set
}

# The VPS's settings of the task of worktree PATH on this worker, sourced by project_load after config.sh and the project's settings.
worker_task_settings_file() { printf '%s/%s.sh' "$(state_file worker-tasks)" "$(printf '%s' "$1" | tr '/' '_')"; }

# worker_task_settings_write PATH SETTINGS: SETTINGS (worker_project_settings of the VPS) for the task of worktree PATH alone:
# the WORKER_VPS_OMAC_KEYS the VPS has not set are unset there, whatever this machine's config.sh says. The environment omac
# keeps goes into a file of the worker's state next to them (PROJECT_ENV_FILE), never into the clone.
worker_task_settings_write() {
  local file key lines=""
  file=$(worker_task_settings_file "$1")
  mkdir -p "$(dirname "$file")" || { echo "could not write $(short_path "$file")"; return 1; }
  rm -f "${file%.sh}.yml"
  for key in $WORKER_VPS_PROJECT_KEYS $WORKER_VPS_OMAC_KEYS; do
    if [ "$key" = PROJECT_ENV_KEPT ]; then
      jq -e 'has("PROJECT_ENV_KEPT")' <<< "$2" >/dev/null || continue
      (umask 077; jq -j '.PROJECT_ENV_KEPT' <<< "$2" > "${file%.sh}.yml") || { echo "could not write $(short_path "${file%.sh}.yml")"; return 1; }
      lines="${lines}PROJECT_ENV_FILE=$(printf '%q' "${file%.sh}.yml")"$'\n'
    elif jq -e --arg k "$key" 'has($k)' <<< "$2" >/dev/null; then
      lines="${lines}${key}=$(printf '%q' "$(jq -r --arg k "$key" '.[$k]' <<< "$2")")"$'\n'
    else
      case "$key" in OMAC_*) lines="${lines}unset ${key}"$'\n' ;; esac
    fi
  done
  mkdir -p "$(dirname "$file")" && printf '%s' "$lines" > "$file.new" && mv "$file.new" "$file" || { echo "could not write $(short_path "$file")"; return 1; }
}

# worker_task_settings_load PATH: the VPS's settings of the task of worktree PATH (project_load, on a worker).
worker_task_settings_load() {
  local file
  file=$(worker_task_settings_file "$(project_realpath "$1")")
  [ ! -f "$file" ] || . "$file"
}

# worker_project_rules ROOT: what an agent of ROOT's project gets beside its repo, written into the brief the VPS computes for a
# worker (#1529), which has the task's GitHub repo alone: the project's resources and its AGENTS.md (project_resources_block,
# as a task here gets them in its system prompt), then how to ask for a file of its files/ (files_brief_block).
worker_project_rules() {
  local rules files
  rules=$(project_resources_block "$1")
  files=$(files_brief_block "$1")
  [ -z "$rules" ] || printf '\n%s\n' "$rules"
  [ -z "$files" ] || printf '\n%s\n' "$files"
}

# worker_project_place ROOT: where a worker lays its clone of ROOT, as {project, role} (#1529): a repo of a project folder
# (~/Projets/<slug>/dev/<role> here) gets the same place there; another, nothing, and the worker's projects dir as before.
worker_project_place() {
  local project role=""
  project=$(project_of "$1")
  if [ "$project" != "$1" ] && [ -d "$project" ] && ! project_has_repo "$project"; then role="${1##*/}"; project="${project##*/}"; else project=""; fi
  worker_place_valid "$project" "$role" || { project=""; role=""; }
  jq -nc --arg project "$project" --arg role "$role" '{project: $project, role: $role}'
}

# Whether PROJECT and ROLE name a place a worker may clone to: both plain folder names, or both empty; PROJECT alone, the
# folder of a project without a repository a free session runs in (#1917).
worker_place_valid() {
  [ -z "$1$2" ] && return 0
  [ -n "$1" ] || return 1
  case "$1" in .*|*[!A-Za-z0-9._-]*) return 1 ;; esac
  case "$2" in .*|*[!A-Za-z0-9._-]*) return 1 ;; esac
}

# worker_place_root REPO PROJECT ROLE [ACCOUNT]: the clone of REPO at ~/Projets/PROJECT/dev/ROLE, made as ACCOUNT when
# there is none (#1529).
worker_place_root() {
  local target
  target="$(projects_dir)/$2/dev/$3"
  if [ -d "$target/.git" ] && [ "$(github_repo "$target")" = "$1" ]; then project_realpath "$target"; return; fi
  project_conf_clone "$1" "$target" "${4:-}"
}

# worker_repo_root REPO [PROJECT ROLE ACCOUNT]: this machine's checkout of REPO, that of a project declared here, else cloned
# as ACCOUNT, at ~/Projets/PROJECT/dev/ROLE when they are given; why it could not be, with status 1.
worker_repo_root() {
  anomaly_repo_root "$1" && return 0
  if [ -n "${2:-}" ]; then worker_place_root "$1" "$2" "${3:-}" "${4:-}"; else project_conf_clone "$1" "" "${4:-}"; fi
}

# issue-branch ROOT NUMBER [AGENT BASE MODE]: the GitHub half of a Start that runs on a worker (#1155): the issue's branch on
# GitHub, the one already there and not merged, else one created and linked to the issue (fresh), the issue assigned, the
# agent's brief written with whether the site runs on the machine it starts on (OMAC_START_MACHINE, env_proof_block) and the contract of MODE (empty: this project's default). No worktree: the worker makes it. Its
# result is what task-start needs: {branch, repo, title, prompt, mode, fresh, settings, account, project, role}: account, the Claude account
# of this VPS's pool the task runs on (pool_worker_pick, #1188), refused before any branch when none can take it.
prim_issue_branch() {
  local root="$1" number="${2:-}" agent="${3:-claude}" base="${4:-}" mode="${5:-}" title branch repo file fresh=false account
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  prim_checkout "$root" || return
  case "$agent" in claude|codex) ;; *) prim_refuse "unsupported worker agent: $agent"; return ;; esac
  [ -z "$mode" ] || modes_of "$agent" | grep -qxF -- "$mode" || { prim_refuse "not a mode of $agent: $mode"; return; }
  account=""
  if [ "$agent" = claude ] && ! account=$(pool_worker_pick "$root"); then
    if [ -z "${3:-}" ] && [ "${6:-}" = codex ] && pool_entries "$root" | jq -e 'any(.[]; .active and .agent == "codex")' >/dev/null; then
      agent=codex; account=""
    else prim_refuse "${account:-no Claude account of the pool can take it}"; return; fi
  fi
  project_load "$root"
  title=$(issue_title "$number")
  [ -n "$title" ] || { prim_fail '' "no title for issue #$number"; return; }
  git -C "$root" fetch -q --prune origin 2>/dev/null
  if [ -z "$base" ]; then base=$(project_base "$root"); base="${base#origin/}"; fi
  branch=$(worker_issue_branch_kept "$root" "$number")
  if [ -z "$branch" ]; then
    branch=$(issue_branch_fresh "$(issue_branch_name "$number" "$title")")
    (cd "$root" && gh issue develop "$number" --name "$branch" --base "$base" >/dev/null 2>&1) && git -C "$root" fetch -q origin "$branch" 2>/dev/null \
      || { prim_fail '' "could not link $branch to #$number on GitHub"; return; }
    fresh=true
    project_base_keep "$root" "$branch" "$base"
  fi
  issue_assign_self "$number" >/dev/null
  [ -n "$mode" ] || mode=$(mode_get "$agent")
  file=$(issue_prompt "$number" "$title" "$branch") || { prim_fail '' "no brief for #$number"; return; }
  { issue_mode_contract "$agent" "$mode" ""; worker_project_rules "$root"; env_proof_block "$root" "${OMAC_START_MACHINE:-}"; proof_report_ask; } >> "$file"
  repo=$(github_repo "$root")
  prim_done "$(jq -nc --arg branch "$branch" --arg repo "$repo" --arg title "$title" --rawfile prompt "$file" --arg mode "$mode" --argjson fresh "$fresh" \
    --argjson settings "$(worker_project_settings "$root")" --arg account "$account" --arg agent "$agent" --argjson place "$(worker_project_place "$root")" \
    '{branch: $branch, repo: $repo, title: $title, prompt: $prompt, mode: $mode, fresh: $fresh, settings: $settings, account: $account, agent: $agent} + $place')"
}

# free-brief ROOT PROMPT [AGENT METIER MODEL]: the VPS half of a free session started on a worker (#1904, docs/FREE-SESSION.md):
# no branch, no issue; the session's name free-<slug>-<4 hex> (its lease ROOT#NAME and its worktree there), its title (the
# prompt's first line), its brief (PROMPT alone, or after METIER's prompt, as free_start writes it), the model (the metier's,
# else MODEL), followed by the project's rules and files (worker_project_rules), and the Claude account of this VPS's pool it
# runs on (pool_worker_pick, #1188). A folder without a repository (#1917) gives no repo and its folder's name as project, no
# role: the worker clones nothing. Its result is what task-start needs: {name, title, prompt, repo, agent, account, model,
# settings, project, role}.
prim_free_brief() {
  local root="${1:-}" prompt="${2:-}" agent="${3:-}" metier="${4:-}" model="${5:-}" metier_json="" brief title name account="" repo place proof
  prim_checkout "$root" || return
  [ -n "$(printf '%s' "$prompt" | tr -d '[:space:]')" ] || { prim_refuse "empty prompt"; return; }
  project_load "$root"
  [ -n "$agent" ] || agent=$(project_agent_pick) || { prim_refuse "no agent for $PROJECT_LABEL"; return; }
  case "$agent" in claude|codex) ;; *) prim_refuse "unsupported worker agent: $agent"; return ;; esac
  if [ "$agent" = claude ] && ! account=$(pool_worker_pick "$root"); then prim_refuse "${account:-no Claude account of the pool can take it}"; return; fi
  brief="$prompt"
  if [ -n "$metier" ]; then
    metier_json=$(metiers_node show "$root" "$metier" 2>&1) \
      || { prim_refuse "$(printf '%s\n' "$metier_json" | grep -v '^[[:space:]]*$' | tail -n 1)"; return; }
    brief=$(free_metier_brief "$metier_json" "$prompt") || { prim_fail '' "could not write the brief of the free session"; return; }
    model=$(jq -r --arg model "$model" '.model // "" | if . == "" then $model else . end' <<< "$metier_json")
  fi
  brief="$brief$(worker_project_rules "$root")"
  proof=$(! project_has_repo "$root" || env_proof_block "$root" "${OMAC_START_MACHINE:-}")
  brief="$brief${proof:+$'\n'$proof}"
  title=$(printf '%s\n' "$prompt" | grep -m1 -v '^[[:space:]]*$' | tr '\t' ' ')
  name="free-$(free_slug "$prompt")-$(od -An -N2 -tx1 /dev/urandom | tr -d ' \n')"
  if project_has_repo "$root"; then repo=$(github_repo "$root"); place=$(worker_project_place "$root")
  else repo=""; place=$(jq -nc --arg project "$(printf '%s' "${root##*/}" | tr -c 'A-Za-z0-9._-' '-' | sed 's/^[.-]*//')" '{project: $project, role: ""}'); fi
  prim_done "$(jq -nc --arg name "$name" --arg title "$title" --arg prompt "$brief" --arg repo "$repo" --arg agent "$agent" \
    --arg account "$account" --arg model "$model" --argjson settings "$(worker_project_settings "$root")" --argjson place "$place" \
    '{name: $name, title: $title, prompt: $prompt, repo: $repo, agent: $agent, account: $account, model: $model, settings: $settings} + $place')"
}

# resume-brief ROOT NUMBER BRANCH PATH: the brief of a task that resumes from its pushed BRANCH, on another worker or here,
# after its worker was lost (#1157): the issue's brief, the `resume` section (its work on origin, the last report relayed
# under PATH, its worktree on the machine it left), the report section. Its result is what task-start needs: {repo, prompt, settings,
# account, accountRefusal, project, role}: the account a worker would run it on (pool_worker_pick, #1188), or why there is none.
prim_resume_brief() {
  local root="$1" number="${2:-}" branch="${3:-}" path="${4:-}" title file resume account refusal=""
  case "$number" in ''|*[!0-9]*) prim_refuse "not an issue number: $number"; return ;; esac
  case "$branch" in "$number"-*) ;; *) prim_refuse "not the branch of #$number: $branch"; return ;; esac
  case "$branch" in *[!A-Za-z0-9._/-]*|*..*) prim_refuse "not an omac branch: $branch"; return ;; esac
  prim_checkout "$root" || return
  project_load "$root"
  git -C "$root" fetch -q origin "$branch" 2>/dev/null || { prim_fail '' "$branch is not on origin"; return; }
  title=$(issue_title "$number")
  [ -n "$title" ] || { prim_fail '' "no title for issue #$number"; return; }
  file=$(issue_prompt "$number" "$title" "$branch") || { prim_fail '' "no brief for #$number"; return; }
  resume=$(resume_text_branch "$root" "$branch" "$number" "$path")
  { [ -z "$resume" ] || printf '\n%s\n' "$resume"; worker_project_rules "$root"; env_proof_block "$root" "${OMAC_START_MACHINE:-}"; proof_report_ask; } >> "$file"
  account=$(pool_worker_pick "$root") || { refusal="${account:-no Claude account of the pool can take it}"; account=""; }
  prim_done "$(jq -nc --arg repo "$(github_repo "$root")" --rawfile prompt "$file" --argjson settings "$(worker_project_settings "$root")" \
    --arg account "$account" --arg refusal "$refusal" --argjson place "$(worker_project_place "$root")" \
    '{repo: $repo, prompt: $prompt, settings: $settings, account: $account, accountRefusal: $refusal} + $place')"
}

# project_launch in ENV, what it said of a failure kept in WORKER_LAUNCH_SAID, secrets masked (#1949): the last line of its
# errors when it failed, else its last notification (tmux_show returns 0 when the agent alone was refused). Through files,
# not $(…): what it leaves running in the background would hold the pipe.
worker_launch() {
  local errors status
  errors=$(mktemp "${TMPDIR:-/tmp}/omac-launch.XXXXXX") || return 1
  OMAC_NOTIFY_FILE=$(mktemp "${TMPDIR:-/tmp}/omac-notes.XXXXXX") && export OMAC_NOTIFY_FILE
  project_launch "$1" "" >/dev/null 2>"$errors"; status=$?
  WORKER_LAUNCH_SAID=""
  [ "$status" -eq 0 ] || WORKER_LAUNCH_SAID=$(grep -v '^[[:space:]]*$' "$errors" | tail -n 1)
  # A launch without Docker goes on (project_docker): never why the agent is missing.
  [ -n "$WORKER_LAUNCH_SAID" ] || WORKER_LAUNCH_SAID=$(cut -f2- "$OMAC_NOTIFY_FILE" | grep -vx 'Docker is not installed' | tail -n 1)
  WORKER_LAUNCH_SAID=$(redact <<< "$WORKER_LAUNCH_SAID")
  rm -f "$errors"
  board_notes 0
  return "$status"
}

# task-start TASK REPO BRANCH AGENT ACCOUNT PROMPT [MODE EFFORT MODEL ENV STACK SETTINGS PROJECT ROLE]: the machine half of a Start, run on
# the worker: the worktree of the branch the Core made, Codex on a local login or Claude in stream mode on the setup-token of
# ACCOUNT, the account of the VPS's pool the Core picked (#1188), asked for the lease at the order's epoch (OMAC_ORDER_EPOCH),
# in the Start's mode (the one the brief's contract was written for), effort and model, its environment brought up as a Start
# here does (#1158), its auto memory the project's on the VPS (worker_memory_fetch, #1191), its .env files and its clone's the
# ones of the project's checkout on the VPS (worker_env_fetch, #1208). Empty, each is this project's
# default. The project is the one of this machine whose GitHub repository is REPO, cloned into the projects folder when
# there is none (#1178), at ~/Projets/PROJECT/dev/ROLE when the VPS gave them (worker_project_place, #1529); on a worker, SETTINGS (worker_project_settings of the VPS) are this task's settings, its projects/
# file cut to this machine's own lines (#1187). A TASK ROOT#free-<name> with no BRANCH is a free session (#1904): its worktree <name> detached on the base, the free flow, no upstream; with no REPO and a PROJECT alone, a free session of a folder without a repository (#1917): nothing cloned, its folder ~/Projets/PROJECT/.omac/sessions/<name> (project_session_dir), env local with no stack. Gives {path, session, branch}; fails when no session of the agent shows within 30 s (#1350), with what the launch or git said (#1949).
prim_task_start() {
  local task="$1" repo="${2:-}" branch="${3:-}" agent="${4:-}" account="${5:-}" prompt="${6:-}" mode="${7:-}" effort="${8:-}" model="${9:-}" env="${10:-}" stack="${11:-}" settings="${12:-}" place_project="${13:-}" place_role="${14:-}" root path file number brief session="" tries=0 why gh_user host free="" base
  case "$task" in *#[0-9]*) ;; *#free-*) free="${task##*#}" ;; *) prim_refuse "not a task: $task"; return ;; esac
  case "$free" in *[!a-z0-9-]*) prim_refuse "not a free session: $free"; return ;; esac
  if [ -z "$free$repo" ] || [ -z "$place_project" ] || [ -n "$place_role" ]; then
    case "$repo" in */*/*|*/|/*|""|*[!A-Za-z0-9._/-]*|.*|*/.*) prim_refuse "not a GitHub repository: $repo"; return ;; esac
  fi
  if [ -n "$free" ]; then
    [ -z "$branch" ] || { prim_refuse "a free session starts on no branch: $branch"; return; }
  else
    case "$branch" in [0-9]*-*) ;; *) prim_refuse "not an omac branch: $branch"; return ;; esac
    case "$branch" in *[!A-Za-z0-9._/-]*|*..*) prim_refuse "not an omac branch: $branch"; return ;; esac
  fi
  case "$agent" in claude|codex) ;; *) prim_refuse "unsupported worker agent: $agent"; return ;; esac
  [ -n "$prompt" ] || { prim_refuse "an empty brief"; return; }
  [ "$agent" != codex ] || [ -z "$account" ] || { prim_refuse "Codex uses a worker-local login"; return; }
  [ -z "$mode" ] || modes_of "$agent" | grep -qxF -- "$mode" || { prim_refuse "not a mode of $agent: $mode"; return; }
  case "$effort" in ''|low|medium|high|xhigh|max|default) ;; *) prim_refuse "not an effort: $effort"; return ;; esac
  case "$model" in *[!A-Za-z0-9._:@-]*) prim_refuse "not a model: $model"; return ;; esac
  case "$stack" in ''|on|off|bg) ;; *) prim_refuse "not a stack choice: $stack"; return ;; esac
  case "$env" in *[!A-Za-z0-9._-]*) prim_refuse "not an environment: $env"; return ;; esac
  case "$account" in *[!A-Za-z0-9_-]*) prim_refuse "not an account of the pool: $account"; return ;; esac
  [ -z "$settings" ] || worker_project_settings_valid "$settings" || { prim_refuse "not the settings of a project: $settings"; return; }
  worker_place_valid "$place_project" "$place_role" && { [ -z "$repo" ] || [ -z "$place_project" ] || [ -n "$place_role" ]; } \
    || { prim_refuse "not the place of a clone: $place_project/$place_role"; return; }
  gh_user=$(jq -r '.PROJECT_GH_USER // ""' <<< "${settings:-"{}"}")
  if [ -n "$gh_user" ] && ! ( gh_env_use "$gh_user"; [ "${OMAC_GH_USER:-}" = "$gh_user" ] ); then
    host=$(hostname -s 2>/dev/null); host="${host:-this worker}"
    prim_refuse "$host is not signed in to the GitHub account $gh_user: Machines › $host › GitHub"; return
  fi
  if [ -z "$repo" ]; then
    # A free session of a folder without a repository (#1917): the project's folder of this machine, nothing cloned.
    root="$(projects_dir)/$place_project"
    mkdir -p "$root" || { prim_fail '' "could not make the folder of $place_project"; return; }
    root=$(project_realpath "$root")
  elif ! root=$(worker_repo_root "$repo" "$place_project" "$place_role" "$gh_user"); then
    prim_refuse "${root:-could not clone $repo}"; return
  fi
  if worker_joined; then
    why=$(worker_project_settings_write "$root" "$place_project" "$place_role" "$gh_user") || { prim_refuse "$why"; return; }
  fi
  if [ -n "$free" ] && [ -z "$repo" ]; then
    # Its own subfolder of the project's folder, as free_start makes one here.
    number="$free"
    path=$(project_session_dir "$root" "$free")
    mkdir -p "$path" || { prim_fail '' "could not make the folder of $free"; return; }
    env=local; stack=off
  elif [ -n "$free" ]; then
    # A free session (#1904): a worktree detached on the project's base, where its agent makes its own branch, as free_start does.
    number="$free"
    git -C "$root" fetch -q origin 2>/dev/null
    path="$HOME/.omac/worktrees/$(project_id "$root")/$free"
    if [ ! -d "$path" ]; then
      base=$(project_load "$root" >/dev/null 2>&1; project_base "$root")
      path=$(sess_worktree_create_detached "$root" "$free" "$base" 2>&1) || { prim_fail "$(redact <<< "$path")" "could not create the worktree of $free"; return; }
    fi
  else
    number="${branch%%-*}"
    git -C "$root" fetch -q origin "$branch" 2>/dev/null || { prim_fail '' "$branch is not on origin"; return; }
    path="$HOME/.omac/worktrees/$(project_id "$root")/$(printf '%s' "$branch" | tr '/' '-')"
    [ -d "$path" ] || path=$(sess_worktree_create "$root" "$branch" "origin/$branch" 2>&1) || { prim_fail "$(redact <<< "$path")" "could not create the worktree of $branch"; return; }
    # The worktree a start that failed left (#2119): on the branch as it is now; one with work of its own does not move.
    git -C "$path" merge -q --ff-only "origin/$branch" >/dev/null 2>&1 || true
  fi
  path=$(project_realpath "$path")
  if worker_joined; then
    why=$(worker_task_settings_write "$path" "${settings:-"{}"}") || { prim_fail '' "$why"; return; }
  fi
  [ -n "$free" ] || git -C "$path" branch -q --set-upstream-to="origin/$branch" 2>/dev/null
  project_load "$root"
  file="$(project_state prompts)"; mkdir -p "$file"; file="$file/$(project_id "$root")-$number.md"
  printf '%s\n' "$prompt" > "$file"
  project_load "$path"
  ! brief=$(computer_use_brief) || printf '\n%s\n' "$brief" >> "$file"
  why=$(stream_unready_reason "$agent"); [ -z "$why" ] || { prim_refuse "$why"; return; }
  if [ -n "$account" ] || { [ "$agent" = codex ] && worker_joined; }; then
    case "${OMAC_ORDER_EPOCH:-}" in ''|*[!0-9]*) prim_refuse "no epoch for the account $account: an order of the Core only"; return ;; esac
    project_kv_set worker-lease "$OMAC_ORDER_EPOCH $task"
  else
    project_kv_set worker-lease ""
  fi
  if worker_joined; then
    case "${OMAC_ORDER_EPOCH:-}" in ''|*[!0-9]*) prim_refuse "no epoch to ask the project's memory by: an order of the Core only"; return ;; esac
    why=$(worker_memory_fetch "$task" "$OMAC_ORDER_EPOCH" "$(worker_task_memory_dir "$path")" 2>&1) \
      || { prim_fail "$why" "could not get the project's memory from the VPS"; return; }
    why=$(worker_env_fetch "$task" "$OMAC_ORDER_EPOCH" "$root" "$path" 2>&1) \
      || { prim_fail "$why" "could not get the project's .env files from the VPS"; return; }
  fi
  project_load "$path"
  if [ "$agent" = codex ]; then
    why=$(codex_task_account "$root") || { prim_refuse "$why"; return; }
    project_account_set "$why"
    project_task_account_apply
  elif [ -n "$account" ] && worker_joined; then
    project_account_set "claude:"
    project_task_account_apply
  fi
  [ -n "$mode" ] || mode=$(mode_get "$agent")
  [ -z "$free" ] || mode=free
  [ "$env" = none ] && { env=""; stack=off; }
  env=$(OMAC_START_ENV="$env" OMAC_BOARD=1 project_env_pick task)
  case "$env" in local) ;; *) grep -qxF -- "$env" <<< "$(project_envs)" || { prim_refuse "no environment $env for this project here"; return; } ;; esac
  OMAC_START_ENV="${10:-}" OMAC_START_STACK="$stack" OMAC_START_EFFORT="$effort" OMAC_START_MODEL="$model" issue_start_choices_keep "$agent"
  if [ "$agent" = claude ]; then project_claude_flow_set "$mode"; else project_claude_flow_set ""; fi
  project_kv_set start-mode "$mode"
  project_kv_set start-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  [ -z "$free" ] || project_kv_set free-title "$(printf '%s\n' "$prompt" | grep -m1 -v '^[[:space:]]*$' | tr '\t' ' ')"
  project_env_set "$env"
  project_agent_set "$agent"
  [ -z "$repo" ] || worktree_prepare "$root" "$path"
  worktree_front_claim
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"; PROJECT_AGENT_FLOW="$mode"
  worker_launch "$env" || { prim_fail "$WORKER_LAUNCH_SAID" "the agent did not start in $path"; return; }
  while [ -z "$session" ] && [ "$tries" -lt 150 ]; do
    session=$(sess_agent_at "$path" | cut -f1)
    [ -n "$session" ] || { sleep 0.2; tries=$((tries + 1)); }
  done
  [ -n "$session" ] || { prim_fail "$WORKER_LAUNCH_SAID" "the agent did not start in $path"; return; }
  prim_done "$(jq -nc --arg path "$path" --arg session "$session" --arg branch "$branch" '{path: $path, session: $session, branch: $branch}')"
}

# env-files ROOT, run on the VPS by POST /api/worker/env: the untracked .env files of its project's checkout ROOT, one per line,
# that a worker task of it gets (packages/workers/core/workerEnv.ts reads them and leaves the production ones out). Only a project of this omac.
worker_env_files() {
  local root="${1:-}"
  [ -n "$root" ] && [ -d "$root" ] || { echo "omac worker env-files: no checkout $root" >&2; return 1; }
  project_paths | cut -f2 | grep -qxF -- "$root" || { echo "omac worker env-files: $root is not a project of this omac" >&2; return 1; }
  project_env_files "$root"
}

# test-account ROOT, run on the VPS by POST /api/worker/test-account: the test account of the project of the checkout ROOT
# (#2060) on stdout, none without one. Only a project of this omac.
worker_test_account() {
  local root="${1:-}"
  [ -n "$root" ] && project_paths | cut -f2 | grep -qxF -- "$root" || { echo "omac worker test-account: $root is not a project of this omac" >&2; return 1; }
  test_account "$root"
}
OMAC_HOOKS_TASK_SETTINGS="${OMAC_HOOKS_TASK_SETTINGS:-} worker_task_settings_load"

# What omac adds to a worker's inventory: its gh login, empty when GitHub refuses, and the machine's room (worker_load).
worker_inventory_code() {
  local login
  # Refused, gh api prints GitHub's answer on stdout.
  login=$(gh api user --jq .login 2>/dev/null) || login=""
  jq -nc --arg gh "$login" --argjson load "$(worker_load)" '{gh: $gh, load: $load}'
}
OMAC_HOOKS_WORKER_INVENTORY="${OMAC_HOOKS_WORKER_INVENTORY:-} worker_inventory_code"

worker_cmd_load() { worker_load; }
worker_cmd_stats() { worker_stats "$@"; }
worker_cmd_front() { worker_front "$@"; }
worker_cmd_env_files() { worker_env_files "$@"; }
worker_cmd_test_account() { worker_test_account "$@"; }
# What the maintenance of an omac that serves does here too, run by the worker's daemon: the test accounts of worktrees gone.
worker_cmd_sweep() { test_account_sweep; }
