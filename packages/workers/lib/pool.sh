# shellcheck shell=bash
# omac — `omac worker pool`: this worker's Claude plugins and skills aligned on the Core's pool (#1813, docs/WORKERS.md § 8),
# at omac worker setup, at each omac update and at the Machines view's Align (order pool-align). The Core gives its pool
# (POST /api/worker/pool, omac pool manifest there), packages/agents/core/claudePool.ts says what this machine lacks, this
# bash does it: claude plugin, gh or git, the folder skills the Core sends, links. Nothing here is removed; what is in the
# way and not ours is kept and said. The outcome, in STATE/pool.json, goes with the inventory to the Machines view.

PRIM_NAMES="${PRIM_NAMES:-} pool-align"
PRIM_IDEMPOTENT="${PRIM_IDEMPOTENT:-} pool-align"

worker_pool_file() { state_file pool.json; }
# Where the skills' repositories are cloned (as on the Core), and the folder skills the Core sends laid.
worker_pool_repo_root() { printf '%s' "${XDG_DATA_HOME:-$HOME/.local/share}"; }
worker_pool_folder_root() { state_file pool-skills; }

# The Core's pool (JSON) and one of its folder skills laid in DIR, asked with this worker's token.
worker_pool_manifest() { OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts pool; }
worker_pool_skill() { OMAC_WORKER_CONF=$(worker_conf_file) core_node worker.ts pool-skill "$1" "$2"; }

# The Claude folders of this machine, one per line: the default one (an agent of a task runs on it) and each other one
# that exists, signed in or not (a worker's agents run on the Core's token).
worker_pool_accounts() {
  local id dir
  { claude_default_dir; printf '\n'
    while IFS=$'\t' read -r id dir; do [ -n "$dir" ] && [ -d "$dir" ] && printf '%s\n' "$dir"; done < <(claude_accounts)
  } | awk 'NF && !seen[$0]++'
}

# What git says of each repository of the manifest $1 here: {name, present, url, commit}.
worker_pool_repos() {
  local name dir url commit root
  root=$(worker_pool_repo_root)
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    dir="$root/$name"
    if [ -d "$dir/.git" ] || git -C "$dir" rev-parse --git-dir >/dev/null 2>&1; then
      url=$(git -C "$dir" remote get-url origin 2>/dev/null)
      commit=$(git -C "$dir" rev-parse HEAD 2>/dev/null)
      jq -nc --arg name "$name" --arg url "$url" --arg commit "$commit" '{name: $name, present: true, url: $url, commit: $commit}'
    else
      jq -nc --arg name "$name" '{name: $name, present: false}'
    fi
  done < <(jq -r '.repos[].name' <<< "$1") | jq -sc .
}

# The reason of a failed command: its first error line, else its last line.
worker_pool_reason() {
  local reason
  reason=$(printf '%s\n' "$1" | grep -m 1 -iE '^(fatal|error)|failed|not found' | head -n 1)
  [ -n "$reason" ] || reason=$(printf '%s\n' "$1" | grep -v '^[[:space:]]*$' | tail -n 1)
  printf '%s' "${reason:-failed}" | cut -c1-300
}

# worker_pool_run ACTION: one action of the plan done; its output (on failure, the reason) on stdout.
worker_pool_run() {
  local action="$1" op url dir slug account
  op=$(jq -r '.op' <<< "$action")
  account=$(jq -r '.account // ""' <<< "$action")
  case "$op" in
    repo-clone)
      url=$(jq -r '.url' <<< "$action"); dir=$(jq -r '.dir' <<< "$action")
      mkdir -p "$(dirname "$dir")" || return 1
      slug=$(printf '%s' "$url" | sed -nE 's#^(https://|ssh://git@|git@)github\.com[:/]([^/]+/[^/]+)$#\2#p' | sed 's/\.git$//')
      if [ -n "$slug" ] && command -v gh >/dev/null 2>&1; then gh repo clone "$slug" "$dir" -- -q 2>&1
      else git clone -q "$url" "$dir" 2>&1; fi ;;
    repo-pull)
      dir=$(jq -r '.dir' <<< "$action")
      git -C "$dir" fetch -q 2>&1 && git -C "$dir" merge --ff-only -q "$(jq -r '.commit' <<< "$action")" 2>&1 ;;
    folder-fetch)
      dir=$(jq -r '.dir' <<< "$action")
      mkdir -p "$(dirname "$dir")" && worker_pool_skill "$(jq -r '.name' <<< "$action")" "$dir" 2>&1 ;;
    marketplace-add)
      command -v claude >/dev/null 2>&1 || { echo "claude is not installed on this machine"; return 1; }
      CLAUDE_CONFIG_DIR="$account" claude plugin marketplace add "$(jq -r '.source' <<< "$action")" --scope user 2>&1 </dev/null ;;
    plugin-install)
      command -v claude >/dev/null 2>&1 || { echo "claude is not installed on this machine"; return 1; }
      CLAUDE_CONFIG_DIR="$account" claude plugin install "$(jq -r '.id' <<< "$action")" --scope user 2>&1 </dev/null ;;
    link)
      dir=$(jq -r '.path' <<< "$action")
      mkdir -p "$(dirname "$dir")" && ln -s "$(jq -r '.target' <<< "$action")" "$dir" 2>&1 ;;
    *) echo "unknown action $op"; return 1 ;;
  esac
}

# worker_pool_align: the pool aligned on the Core's; its status (claudePool.ts statusOf) written in pool.json and summed up on
# stdout. False when something failed; an update or a setup goes on all the same.
worker_pool_align() {
  local manifest out plan accounts repos action item needs i=0 lost="|" results="" output file
  file=$(worker_pool_file)
  mkdir -p "$(dirname "$file")"
  if ! manifest=$(worker_pool_manifest 2>&1); then
    jq -nc --arg reason "$(worker_pool_reason "$manifest")" --argjson at "$(date +%s)" \
      '{at: $at, state: "failed", missing: [], failed: [{item: "pool", reason: $reason}], kept: []}' | state_write "$file"
    echo "pool: failed: $(worker_pool_reason "$manifest")"
    return 1
  fi
  accounts=$(worker_pool_accounts | jq -Rsc 'split("\n") | map(select(. != ""))')
  repos=$(worker_pool_repos "$manifest")
  plan=$(jq -nc --argjson manifest "$manifest" --argjson accounts "$accounts" --argjson repos "$repos" \
    --arg shared "$(claude_shared_dir)" --arg repoRoot "$(worker_pool_repo_root)" --arg folderRoot "$(worker_pool_folder_root)" --arg omac "$(skill_source)" \
    '{op: "plan", manifest: $manifest, accounts: $accounts, sharedDir: $shared, repoRoot: $repoRoot, folderRoot: $folderRoot, omacSkill: $omac, repos: $repos}' \
    | core_node claudePool.ts) || { echo "pool: no plan"; return 1; }
  while IFS= read -r action; do
    item=$(jq -r '.item' <<< "$action")
    needs=$(jq -r '.needs // ""' <<< "$action")
    if [ -n "$needs" ] && [[ "$lost" == *"|$needs|"* ]]; then
      results="$results$(jq -nc --argjson i "$i" '{i: $i, ok: false, reason: "skipped"}')"$'\n'
      lost="$lost$item|"
    elif output=$(worker_pool_run "$action"); then
      results="$results$(jq -nc --argjson i "$i" '{i: $i, ok: true}')"$'\n'
    else
      results="$results$(jq -nc --argjson i "$i" --arg reason "$(worker_pool_reason "$output")" '{i: $i, ok: false, reason: $reason}')"$'\n'
      lost="$lost$item|"
    fi
    i=$((i + 1))
  done < <(jq -c '.actions[]' <<< "$plan")
  out=$(jq -nc --argjson plan "$plan" --argjson results "$(printf '%s' "$results" | jq -sc .)" '{op: "status", plan: $plan, results: $results}' | core_node claudePool.ts) || return 1
  printf '%s\n' "$out" | state_write "$file"
  jq -r '"pool: \(.state)"
    + (if (.missing | length) > 0 then ", missing \(.missing | join(", "))" else "" end)
    + (if (.failed | length) > 0 then ", failed " + ([.failed[] | "\(.item) (\(.reason))"] | join(", ")) else "" end)
    + (if (.kept | length) > 0 then ", kept as found: " + ([.kept[].item] | unique | join(", ")) else "" end)' <<< "$out"
  [ "$(jq -r '.state' <<< "$out")" = ok ]
}

# The last alignment's status, null when the pool was never aligned here.
worker_pool_status() { jq -c . "$(worker_pool_file)" 2>/dev/null || echo null; }

# pool-align: Align of the Machines view (#1813), the status as its result, whatever it says.
prim_pool_align() {
  worker_joined || { prim_refuse "not a worker"; return; }
  prim_on_stderr worker_pool_align
  prim_done "$(worker_pool_status)"
}

worker_pool_command() {
  case "${1:-}" in
    --status) worker_pool_status ;;
    "") worker_pool_align ;;
    *) echo "usage: omac worker pool [--status]" >&2; return 1 ;;
  esac
}
