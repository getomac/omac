# shellcheck shell=bash
# omac — a real start of a project's environment (#2059, docs/ENVIRONMENTS.md § 10), the way a task's worktree gets it: a
# throwaway checkout of the base branch under STATE/env-proof/ (never a task: project_worktrees lists ~/.omac/worktrees
# alone), its dependencies installed, its services and its front up (omac check --fix), its page opened and captured, then
# all of it stopped and removed. What it says is closed fields (packages/code/core/envProof.ts): no line of a log leaves
# this machine. The Core asks (packages/code/core/envProofRun.ts) and keeps it. Sourced by bin/omac.

PRIM_NAMES="${PRIM_NAMES:-} env-prove env-prove-brief"
PRIM_IDEMPOTENT="${PRIM_IDEMPOTENT:-} env-prove-brief"

# The time of each step in seconds, under the 20 minutes the worker's daemon gives the whole (PROVE_SECONDS). A page may take
# minutes to show the first time: its capture has the longest, or what is left of the whole.
ENV_PROVE_TOTAL_SECONDS="${ENV_PROVE_TOTAL_SECONDS:-1150}"
ENV_PROVE_STACK_SECONDS="${ENV_PROVE_STACK_SECONDS:-200}"
ENV_PROVE_INSTALL_SECONDS="${ENV_PROVE_INSTALL_SECONDS:-360}"
ENV_PROVE_UP_SECONDS="${ENV_PROVE_UP_SECONDS:-240}"
ENV_PROVE_WAIT_SECONDS="${ENV_PROVE_WAIT_SECONDS:-150}"
ENV_PROVE_PAGE_SECONDS="${ENV_PROVE_PAGE_SECONDS:-120}"
ENV_PROVE_CAPTURE_SECONDS="${ENV_PROVE_CAPTURE_SECONDS:-240}"
ENV_PROVE_SHOT_BYTES=3000000

# What of a project's settings decides its environment: a change of one makes its proof old.
ENV_PROVE_KEYS="PROJECT_ENV_SHA PROJECT_ENV_KEPT PROJECT_DEV PROJECT_URL_PATH PROJECT_DOCKER PROJECT_WORKTREE_SETUP"

env_prove_dir() { local dir; dir=$(project_state env-proof); mkdir -p "$dir"; printf '%s/%s' "$dir" "$(project_id "$1")"; }

# env-prove-brief ROOT, run on the Core: what env-prove needs to know of ROOT, {key, repo, base, settings, project, role, shared}.
# shared, `KIND:NAME`, says its setup may write in a database others use (packages/code/core/sharedData.ts): '' when not. key is
# the fingerprint of its environment: its settings (ENV_PROVE_KEYS), the lockfiles of its base branch, and the names, sizes
# and dates of its .env files, never their content.
prim_env_prove_brief() {
  local root="${1:-}" base settings key locks file stamp shared names=" $WORKTREE_LOCKFILES "
  prim_checkout "$root" || return
  root=$(project_realpath "$root")
  project_has_repo "$root" || { prim_refuse "no repository at $(short_path "$root")"; return; }
  project_load "$root"
  base=$(project_base "$root")
  settings=$(worker_project_settings "$root")
  locks=$(git -C "$root" ls-tree -r "$base" 2>/dev/null | awk -F'\t' -v names="$names" '{ n = split($2, part, "/"); if (n <= 2 && index(names, " " part[n] " ")) print $0 }')
  key=$({
    jq -cS --arg keys "$ENV_PROVE_KEYS" '($keys | split(" ")) as $k | with_entries(select(.key as $name | $k | index($name)))' <<< "$settings"
    printf '%s\n' "$locks"
    project_env_files "$root" | sort | while IFS= read -r file; do
      if on_linux; then stamp=$(stat -c '%s %Y' "$root/$file" 2>/dev/null); else stamp=$(stat -f '%z %m' "$root/$file" 2>/dev/null); fi
      printf '%s %s\n' "$file" "$stamp"
    done
  } | git hash-object --stdin)
  shared=$(env_prove_files "$root" | core_node "$OMAC_HOME/packages/code/core/sharedData.ts" "$root" "$PROJECT_DOCKER" "$(env_file "$root")" "$PROJECT_WORKTREE_SETUP" 2>/dev/null) || shared=$'unsure\t'
  prim_done "$(jq -nc --arg key "$key" --arg shared "${shared/$'\t'/:}" --arg repo "$(github_repo "$root")" --arg base "$base" --argjson settings "$settings" --argjson place "$(worker_project_place "$root")" \
    '{key: $key, repo: $repo, base: $base, settings: $settings, shared: $shared} + $place')"
}

# The .env files a trial of ROOT has, `tracked|untracked<TAB>PATH`: neither the examples nor the production ones.
env_prove_files() {
  local root="$1" file
  { project_env_files "$root" | sed 's/^/untracked	/'; git -C "$root" ls-files -- '.env*' '*/.env*' | sed 's/^/tracked	/'; } | while IFS= read -r file; do
    case "${file##*/}" in *example*|*sample*|*template*|*.dist|.env.prod*|.env-prod*) ;; *) printf '%s\n' "$file" ;; esac
  done
}

# env-prove ROOT REPO BASE [SETTINGS PROJECT ROLE]: BASE (origin/main) of the repository really started on this machine. ROOT is
# the Core's checkout: this machine's too when it is the Core, else the clone of REPO, made when there is none, with the
# SETTINGS and the .env files of the Core (worker_env_fetch, by the id of this order). Its result: {ok, reason, …}, the
# closed fields of packages/code/core/envProof.ts, with shot, the capture in base64, or shotWhy, why there is none; {held: "full"} when the machine is.
prim_env_prove() {
  local root="${1:-}" repo="${2:-}" base="${3:-}" settings="${4:-}" place_project="${5:-}" place_role="${6:-}" path out="" gh_user
  case "$base" in ''|-*|*[!A-Za-z0-9._/-]*|*..*) prim_refuse "not a base branch: $base"; return ;; esac
  [ -z "$settings" ] || worker_project_settings_valid "$settings" || { prim_refuse "not the settings of a project"; return; }
  worker_place_valid "$place_project" "$place_role" || { prim_refuse "not the place of a clone: $place_project/$place_role"; return; }
  if stack_machine_full; then prim_done '{"held":"full"}'; return; fi
  if worker_joined; then
    case "$repo" in */*/*|*/|/*|""|*[!A-Za-z0-9._/-]*|.*|*/.*) prim_done '{"ok":false,"reason":"clone_failed"}'; return ;; esac
    gh_user=$(jq -r '.PROJECT_GH_USER // ""' <<< "${settings:-"{}"}")
    if ! root=$(worker_repo_root "$repo" "$place_project" "$place_role" "$gh_user" 2>/dev/null) \
      || ! worker_project_settings_write "$root" "$place_project" "$place_role" "$gh_user" >/dev/null 2>&1; then
      prim_done '{"ok":false,"reason":"clone_failed"}'; return
    fi
  else
    prim_checkout "$root" || return
    root=$(project_realpath "$root")
  fi
  path=$(env_prove_dir "$root")
  lock_take "$path.lock" 0 1500 || { PRIM_ERROR="a try is under way"; return 3; }
  out=$(env_prove_run "$root" "$path" "$base" "${settings:-"{}"}" "$1" 2>/dev/null)
  lock_drop "$path.lock"
  jq -e 'type == "object"' >/dev/null 2>&1 <<< "$out" || out='{"ok":false,"reason":"failed"}'
  prim_done "$(printf '%s' "$out" | jq -c .)"
}

# The trial in a process of its own, whatever stops it: the checkout made, tried, then removed. Its result alone on stdout.
env_prove_run() (
  root="$1" path="$2" base="$3" settings="$4" asked="$5"
  export OMAC_ENV_PROOF=1
  started=$SECONDS
  said=$(mktemp -d "${TMPDIR:-/tmp}/omac-env-proof.XXXXXX") || exit 1
  trap 'env_prove_drop "$root" "$path" >/dev/null 2>&1; rm -rf "$said"' EXIT
  trap 'exit 143' TERM INT HUP
  exec 3>&1 >/dev/null
  env_prove_drop "$root" "$path"
  result=$(env_prove_steps "$root" "$path" "$base" "$settings" "$asked" "$said")
  jq -c --argjson seconds "$((SECONDS - started))" --arg commit "$(git -C "$path" rev-parse --short=12 HEAD 2>/dev/null)" \
    '. + {seconds: $seconds} + (if $commit == "" then {} else {commit: $commit} end)' <<< "$result" >&3
)

env_prove_said() {   # REASON [KEY VALUE]
  jq -nc --arg reason "$1" --arg key "${2:-}" --arg value "${3:-}" '{ok: false, reason: $reason} + (if $key == "" then {} else {($key): $value} end)'
}

env_prove_steps() {
  local root="$1" path="$2" base="$3" settings="$4" asked="$5" said="$6" log
  if git -C "$root" fetch -q origin "${base#origin/}" 2>/dev/null && [ "$base" != "${base#origin/}" ]; then base=FETCH_HEAD; fi
  git -C "$root" worktree add -q --detach "$path" "$base" >/dev/null 2>&1 || { env_prove_said clone_failed; return; }
  if worker_joined; then
    worker_task_settings_write "$path" "$settings" >/dev/null || { env_prove_said failed; return; }
    env_prove_env_files "$root" "$path" "$asked" || { env_prove_said failed; return; }
  else
    project_copy_env "$root" "$path"
  fi
  project_load "$path"
  project_env_set local
  worktree_front_claim >/dev/null 2>&1
  # The databases copied and the .env files pointed at the copies before the install, which runs the setup (its migrations):
  # after it, they would write in the original.
  if envstack_wanted; then
    env_prove_within "$ENV_PROVE_STACK_SECONDS" env_prove_stack || { if stack_docker_up; then env_prove_said stack_failed; else env_prove_said docker_off; fi; return; }
  fi
  log=$(worktree_deps_file "$path" log)
  qa_timed "$ENV_PROVE_INSTALL_SECONDS" "$OMAC_HOME/bin/omac" deps "$path" >/dev/null 2>&1
  case "$(worktree_deps_state "$path")" in
    none|ok|setup) ;;
    *) core_node "$OMAC_HOME/packages/code/core/installFailure.ts" "$log" | jq -c '{ok: false} + .'; return ;;
  esac
  [ "$(worktree_setup_state "$path")" != failed ] || { env_prove_said setup_failed; return; }
  env_prove_declared || { env_prove_said front_undeclared; return; }
  qa_timed "$ENV_PROVE_UP_SECONDS" "$OMAC_HOME/bin/omac" check "$path" --fix --wait "$ENV_PROVE_WAIT_SECONDS" > "$said/check" 2>/dev/null
  env_prove_page "$said"
}

env_prove_stack() { stack_up && envstack_up; }

# FUNCTION in a process group of its own, stopped whole after SECONDS.
env_prove_within() {
  local seconds="$1" pid watchdog code monitor=""
  shift
  case $- in *m*) monitor=1 ;; esac
  set -m
  ( "$@" ) >/dev/null 2>&1 &
  pid=$!
  ( sleep "$seconds"; kill -TERM -- "-$pid" ) >/dev/null 2>&1 &
  watchdog=$!
  disown "$watchdog"
  [ -n "$monitor" ] || set +m
  wait "$pid"; code=$?
  kill -KILL -- "-$watchdog" 2>/dev/null
  return "$code"
}

# What is left of the whole trial, WANTED seconds at most.
env_prove_left() {
  local left=$((ENV_PROVE_TOTAL_SECONDS - SECONDS + started))
  [ "$left" -ge "$1" ] && left="$1"
  [ "$left" -gt 0 ] && printf '%s' "$left" || printf 1
}

# A front to start: an environment with processes, a PROJECT_DEV of the project's own, else a dev script in its package.json.
env_prove_declared() {
  project_front_declared || return 1
  [ -z "$(env_processes)" ] && project_dev_is_default || return 0
  jq -e '(.scripts.dev // "") != ""' "$PROJECT_PATH/package.json" >/dev/null 2>&1
}

# The .env files of the Core for this order, in the throwaway checkout; in the clone too when its Docker stack reads them,
# as a task's start lays them there.
env_prove_env_files() {
  local root="$1" path="$2" asked="$3" dirs
  dirs=("$path")
  [ "$(project_load "$path" >/dev/null 2>&1; printf '%s' "$PROJECT_DOCKER")" != 1 ] || dirs=("$root" "$path")
  worker_env_fetch_order "${OMAC_ACTION_ID:-}" "$asked" "${dirs[@]}" >/dev/null 2>&1
}

# What omac check left down, as a reason: KO lines read by name, in the order they depend on each other. Nothing when all
# is up, or when the only one down is the front of the page ($2, front or front-NAME) and nothing holds its port: a front slower
# than omac check waits, or that answers an error, is judged on its page. Its dependencies did install before it (env_prove_steps):
# deps down now is what the start did to them since, and says nothing by itself; or a setup command that had no time to run.
env_prove_down() {
  awk -v page="$2" '
    $1 == "KO" { name = $2; line = $0; sub(/^KO +[^ ]+ +/, "", line); if (!(name in detail)) { detail[name] = line; order[++n] = name } }
    END {
      if ("docker" in detail) { print "docker_off"; exit }
      if ("env" in detail) { split(detail["env"], w, " "); print "env_missing\t" w[1]; exit }
      if ("system" in detail) {
        if (match(detail["system"], /no docker login for /)) { print "registry_login\t" substr(detail["system"], RLENGTH + 1); exit }
        split(detail["system"], w, " "); print "system_missing\t" w[1]; exit
      }
      if ("setup" in detail || detail["deps"] ~ /^the setup command /) { print "setup_failed"; exit }
      if ("back" in detail) { print "stack_failed"; exit }
      for (i = 1; i <= n; i++) if (order[i] ~ /^stack-/) { print "service_failed\t" substr(order[i], 7); exit }
      for (i = 1; i <= n; i++) if (order[i] ~ /^front/ && detail[order[i]] !~ /→ 5[0-9][0-9]/ && (order[i] != page || detail[order[i]] ~ /held by pid|may reach/)) { print "front_silent"; exit }
    }' "$1"
}

# The page an agent would open, at the address the project declares, on the front of omac check (its report in $1/check). Its
# final answer and its content decide; a capture that fails or outlasts its time leaves it ready, and says why (shotWhy).
env_prove_page() {
  local said="$1" down reason="" name main url page code final chrome look=ok why=""
  main=$(env_main_process)
  if grep -q '^omac check' "$said/check" 2>/dev/null; then
    down=$(env_prove_down "$said/check" "front${main:+-$main}")
    if [ -n "$down" ]; then
      IFS=$'\t' read -r reason name <<< "$down"
      env_prove_said "$reason" ${name:+name "$name"}
      return
    fi
  fi
  # Only a server of this checkout: another one may answer on the port.
  url=$(check_front_ports | awk -F'\t' -v kept="$(worktree_front_port)" '!first { first = $1 } $1 == kept { found = $1 } END { print found ? found : first }')
  [ -n "$url" ] || { env_prove_said front_silent; return; }
  url="http://localhost:$url"
  [ -z "$main" ] || page=$(env_process_field "$main" url_path)
  page="${page:-${PROJECT_URL_PATH:-/}}"
  # The first request compiles the page: the capture finds it ready.
  IFS=$'\t' read -r code final < <(curl -sL --max-redirs 10 -m "$(env_prove_left "$ENV_PROVE_PAGE_SECONDS")" -o "$said/body" -w '%{http_code}\t%{url_effective}\n' "$url$page" 2>/dev/null)
  case "$final" in "$url"/*) page="${final#"$url"}" ;; esac
  page="${page%%[?#]*}"
  [ -n "$code" ] && [ "$code" != 000 ] || { env_prove_said front_silent; return; }
  if ! chrome=$(proof_chrome); then why=no_browser
  elif ! proof_capture "$chrome" "$said/shot.png" "$url$page" 1440,900 "$(env_prove_left "$ENV_PROVE_CAPTURE_SECONDS")" 2> "$said/capture"; then
    if grep -q 'did not load within' "$said/capture"; then why=timeout; else why=failed; fi
  else
    [ "$(wc -c < "$said/shot.png")" -le "$ENV_PROVE_SHOT_BYTES" ] || { why=too_big; rm -f "$said/shot.png"; }
    if [ "${code:0:1}" = 2 ] && proof_dom "$chrome" "$said/dom" "$url$page" "$(env_prove_left "$ENV_PROVE_PAGE_SECONDS")" 2>/dev/null; then
      look=$(core_node "$OMAC_HOME/packages/code/core/pageLook.ts" "$said/dom")
    fi
  fi
  [ -f "$said/shot.png" ] || : > "$said/shot.png"
  base64 < "$said/shot.png" | tr -d '\n' > "$said/shot.b64"
  if [ "${code:0:1}" != 2 ]; then reason=page_error
  elif [ ! -s "$said/body" ] || [ "$look" = empty ]; then reason=page_empty
  elif [ "$look" = broken ]; then reason=page_broken
  fi
  jq -nc --arg reason "$reason" --argjson http "$((10#$code))" --arg page "$page" --arg why "$why" --rawfile shot "$said/shot.b64" \
    '{ok: ($reason == ""), http: $http, page: $page} + (if $reason == "" then {} else {reason: $reason} end) + (if $why == "" then {} else {shotWhy: $why} end)
     + (if $shot == "" then {} else {shot: $shot} end)'
}

# The checkout PATH of a trial gone, with all it started and all omac kept of it: one a stop of the machine left included.
env_prove_drop() {
  local root="$1" path="$2" file
  [ -n "$path" ] || return 1
  if [ -e "$path" ]; then
    ( project_worktree_drop "$path" force none ) >/dev/null 2>&1
    if [ -e "$path" ]; then stop_dir_processes "$path"; rm -rf "$path"; fi
    git -C "$root" worktree prune >/dev/null 2>&1
  fi
  file=$(worker_task_settings_file "$path")
  rm -rf "$file" "${file%.sh}.yml" "$(worktree_deps_file "$path" log)" "$(worktree_deps_file "$path" setup)" "$(worktree_deps_file "$path" lock)" "$(check_snapshot_file "$path")"
}

# env_proof_block ROOT MACHINE: what the brief of an agent that starts on MACHINE (local: here) is told of whether ROOT's site
# runs there (packages/code/core/envProof.ts briefFacts), so that it neither looks for a known failure again nor builds a demo
# server of its own. Nothing without a machine, nor here while nothing was proved: the brief's own lines say how to check.
env_proof_block() {
  local root="$1" machine="${2:-}" state day page why fix
  [ -n "$machine" ] && [ -f "$(state_dir)/omac.db" ] || return 0
  IFS=$'\037' read -r state day page why fix < <(core_node "$OMAC_HOME/packages/code/core/envProof.ts" brief "$(state_dir)" "$OMAC_HOME/i18n/en.tsv" "$root" "$machine" 2>/dev/null | tr '\t' '\037')
  case "$state" in
    ready) printf '\n%s\n' "$(prompt_render environment-ready "date=$day" "page=$page")" ;;
    broken) printf '\n%s\n' "$(prompt_render environment-broken "date=$day" "why=$why" "fix=$fix")" ;;
    unproved) [ "$machine" = local ] || printf '\n%s\n' "$(prompt_text environment-unproved)" ;;
  esac
}
