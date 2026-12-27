# shellcheck shell=bash
# omac — The description of a project's environment (docs/ENVIRONMENTS.md § 3, § 9.1): the one omac keeps for it (#1809), else the
# .omac.yml of its main checkout, validated by packages/code/core/environment.ts and read here as KEY<TAB>VALUE lines. The bash never
# parses the YAML itself, and which one wins is the Core's (packages/code/core/envtrust.ts, env-validated.tsv). Without either, the
# description is what the project's settings (projects/NAME.sh, .omac) run today; omac env show prints it and says where it comes from.

# The .omac.yml of the checkout ROOT, when it is a plain file.
env_repo_file() { [ -f "$1/.omac.yml" ] && [ ! -L "$1/.omac.yml" ] && printf '%s/.omac.yml' "$1"; }

# The fingerprint of file $1 (the sha256 packages/code/core/envtrust.ts gives it).
env_sha() { { sha256sum 2>/dev/null || shasum -a 256; } < "$1" | cut -d' ' -f1; }

# The fingerprint of ROOT's environment the user validated in the Projects view (packages/code/core/envtrust.ts, env-validated.tsv):
# the one omac keeps, else its .omac.yml; on a worker, the one the VPS sent with the task (PROJECT_ENV_SHA).
env_validated_sha() {
  [ -z "${PROJECT_ENV_SHA:-}" ] || { printf '%s' "$PROJECT_ENV_SHA"; return 0; }
  awk -F'\t' -v r="$1" '$1 == r { print $2; exit }' "$(project_state env-validated.tsv)" 2>/dev/null
}

# The environment omac keeps for ROOT (#1809), a file of omac's state and never of the repository: on a worker, the one the VPS sent
# with the task (PROJECT_ENV_FILE, worker_task_settings_write); else the one the Core projected (env-kept/SHA.yml). Fails without.
env_kept_file() {
  local sha
  if [ -n "${PROJECT_ENV_FILE:-}" ]; then [ -f "$PROJECT_ENV_FILE" ] && printf '%s' "$PROJECT_ENV_FILE"; return; fi
  sha=$(awk -F'\t' -v r="$1" '$1 == r && $3 == "omac" { print $2; exit }' "$(project_state env-validated.tsv)" 2>/dev/null)
  [ -n "$sha" ] && [ -f "$(project_state env-kept)/$sha.yml" ] && printf '%s/%s.yml' "$(project_state env-kept)" "$sha"
}

# The description file of ROOT omac reads: the one it keeps, else the repository's .omac.yml. Fails without either.
env_file() { env_kept_file "$1" || env_repo_file "$1"; }

# Where ROOT's environment comes from (packages/code/core/envtrust.ts effectiveSource): omac, repo (its validated .omac.yml) or
# settings (neither, or a file not validated).
env_source() {
  if [ -z "$(env_tsv "$1")" ]; then printf 'settings'
  elif env_kept_file "$1" >/dev/null; then printf 'omac'
  else printf 'repo'
  fi
}

# The projection of ROOT's description file (packages/code/core/environment.ts tsv), kept until the file changes: nothing when it has
# none, when it is invalid (omac env show says why), or when it is not the one the user validated (docs/ENVIRONMENTS.md § 8.3: a
# .omac.yml's commands come from the repository, a branch or a pull may change them).
env_tsv() {
  local file cache stamp tmp
  file=$(env_file "$1") || return 0
  cache="$(project_state env-repo)/$(printf '%s' "$file" | cksum | cut -d' ' -f1)"
  stamp="$(file_mtime "$file") $(wc -c < "$file" | tr -d ' ')"
  if [ "$(cat "$cache.stamp" 2>/dev/null)" != "$stamp" ]; then
    mkdir -p "$(dirname "$cache")"
    rm -f "$cache.stamp"
    tmp=$(tmp_beside "$cache.tsv") || return 0
    core_node "$OMAC_HOME/packages/code/core/environment.ts" tsv "$file" > "$tmp" 2>/dev/null || : > "$tmp"
    mv -f "$tmp" "$cache.tsv"
    tmp=$(tmp_beside "$cache.sha") || return 0
    env_sha "$file" > "$tmp"
    mv -f "$tmp" "$cache.sha"
    tmp=$(tmp_beside "$cache.stamp") || return 0
    printf '%s' "$stamp" > "$tmp"
    mv -f "$tmp" "$cache.stamp"
  fi
  [ "$(cat "$cache.sha" 2>/dev/null)" = "$(env_validated_sha "$1")" ] || return 0
  cat "$cache.tsv"
}

# ROOT's description value of a top KEY (dev, url_path, docker, compose_files, base, setup, test, precheck); fails when it
# has none.
env_get() {
  local value
  value=$(env_tsv "$1" | awk -F'\t' -v k="$2" '!found && $1 == k { print $2; found = 1 }')
  [ -n "$value" ] && printf '%s' "$value"
}

# The .omac of the checkout ROOT, on stdin of dotomac_settings; nothing when it is missing or a link. A .omac a repo
# already has is read, never written: omac keeps a project's settings outside its repo (#1388).
dotomac_file() { [ -f "$1/.omac" ] && [ ! -L "$1/.omac" ] && cat "$1/.omac"; return 0; }

# The keys of a .omac (stdin) omac knows, KEY<TAB>VALUE, the first of each, each value in the plain shape its key
# takes. Nothing in it is ever run.
dotomac_settings() {
  local line key value seen=" "
  local re_base='^[A-Za-z0-9._/-]{1,100}$'
  local re_dev='^[A-Za-z0-9 ._:/=@+-]{1,200}$'
  local re_url='^/[A-Za-z0-9._~/?=&%#:+-]{0,200}$'
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    key=${line%%=*}; value=${line#*=}
    [ "$key" != "$line" ] || continue
    case "$seen" in *" $key "*) continue ;; esac
    case "$key" in
      base) [[ "$value" =~ $re_base ]] || continue ;;
      dev) [[ "$value" =~ $re_dev ]] || continue ;;
      url_path) [[ "$value" =~ $re_url ]] || continue ;;
      docker) case "$value" in 0|1) ;; *) continue ;; esac ;;
      *) continue ;;
    esac
    seen="$seen$key "
    printf '%s\t%s\n' "$key" "$value"
  done
}

# The value KEY ($2) has in KEY<TAB>VALUE lines ($1).
dotomac_value() { printf '%s\n' "$1" | awk -F'\t' -v k="$2" '!found && $1 == k { print $2; found = 1 }'; }

# ROOT's .omac value of KEY; fails when it has none.
dotomac_get() {
  local value
  value=$(dotomac_value "$(dotomac_file "$1" | dotomac_settings)" "$2")
  [ -n "$value" ] && printf '%s' "$value"
}

# Sets what project_load takes from ROOT's description: it comes after .omac and the project's settings, a key it has winning
# (docs/ENVIRONMENTS.md § 9.1). A compose without files is found as before (compose.yaml…, docker-compose.dev.yml); no compose
# means no stack.
env_apply() {
  local key value
  while IFS=$'\t' read -r key value; do
    case "$key" in
      dev) PROJECT_DEV="$value" ;;
      url_path) PROJECT_URL_PATH="$value" ;;
      docker) [ "$value" = 1 ] || PROJECT_DOCKER=0 ;;
      compose_files) PROJECT_DOCKER=1; export COMPOSE_FILE="$value" ;;
      setup) PROJECT_WORKTREE_SETUP="$value" ;;
      test) PROJECT_TEST="$value" ;;
      precheck) PROJECT_PRECHECK="$value" ;;
    esac
  done < <(env_tsv "$1")
}

# The settings project_load made, as the JSON packages/code/core/environment.ts legacy reads.
env_legacy_json() {
  jq -n --arg dev "$PROJECT_DEV" --arg urlPath "$PROJECT_URL_PATH" --arg docker "${PROJECT_DOCKER:-}" \
    --arg composeFile "${COMPOSE_FILE:-}" --arg base "$(b=$(project_base "$PROJECT_ROOT"); printf '%s' "${b#origin/}")" \
    --arg setup "$PROJECT_WORKTREE_SETUP" --arg test "$PROJECT_TEST" --arg precheck "$PROJECT_PRECHECK" \
    '{dev: $dev, urlPath: $urlPath, docker: $docker, composeFile: $composeFile, base: $base, setup: $setup, test: $test, precheck: $precheck}
     | with_entries(select(.value != ""))'
}

# omac env detect [--json] [PATH]: what omac reads of the project at PATH as it is (packages/code/core/detect.ts): the draft of its
# .omac.yml, then what it could not tell, the brakes on running worktrees side by side and the missing variables.
env_detect() {
  local json="" path="" root probe
  while [ $# -gt 0 ]; do
    case "$1" in --json) json=1 ;; *) path="$1" ;; esac
    shift
  done
  root=$(git -C "${path:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || { echo "omac env detect: not in a project"; return 2; }
  probe=$(cmd_prim env-probe "$(project_realpath "$root")" | jq -c 'select(.ok) | .result') && [ -n "$probe" ] \
    || { echo "omac env detect: could not read $(short_path "$root")"; return 1; }
  if [ -n "$json" ]; then core_node "$OMAC_HOME/packages/code/core/detect.ts" <<< "$probe"; return; fi
  core_node "$OMAC_HOME/packages/code/core/detect.ts" --yaml <<< "$probe"
  core_node "$OMAC_HOME/packages/code/core/detect.ts" <<< "$probe" | jq -r '
    (.notes | to_entries | map(select(.value.confidence == "inferred")) | map("# inferred: \(.key) (\(.value.source))") | .[]),
    (.unknowns | map("# unknown: \(.)") | .[]),
    (.blockers | map("# brake: \(.)") | .[]),
    (.missingVariables | map("# missing variable: \(.)") | .[])'
}

# The settings of the project that contradict its .omac.yml (TSV $1, the file's own projection): set outside the repository
# (projects/NAME.sh, .omac), the file wins over them once validated (§ 9.1): they are ignored, to be removed.
env_conflicts() {
  local tsv="$1" key file_value value name
  for key in dev:PROJECT_DEV url_path:PROJECT_URL_PATH docker:PROJECT_DOCKER setup:PROJECT_WORKTREE_SETUP test:PROJECT_TEST precheck:PROJECT_PRECHECK; do
    name="${key#*:}"; key="${key%%:*}"
    file_value=$(awk -F'\t' -v k="$key" '$1 == k { print $2; exit }' <<< "$tsv")
    value="${!name:-}"
    [ -n "$file_value" ] && [ -n "$value" ] && [ "$file_value" != "$value" ] || continue
    [ "$name" = PROJECT_DEV ] && project_dev_is_default && continue
    jq -nc --arg setting "$name" --arg value "$value" --arg key "$key" --arg file "$file_value" '{setting: $setting, value: $value, key: $key, file: $file}'
  done | jq -sc '.'
}

# omac env show [--tsv] [PATH]: the description of the project at PATH (the current one by default) and where it comes from: the
# one omac keeps, else its .omac.yml validated, else the one its settings make today. omac env detect: see env_detect.
cmd_env() {
  local tsv="" path="" root file source
  [ "${1:-}" != detect ] || { shift; env_detect "$@"; return; }
  [ "${1:-}" != run ] || { shift; env_run "$@"; return; }
  [ "${1:-}" != reset-db ] || { shift; envstack_reset_db "$@"; return; }
  [ "${1:-}" = show ] || { echo "usage: omac env show [--tsv] [PATH] | omac env detect [--json] [PATH] | omac env run [PATH] | omac env reset-db [PATH]"; return 2; }
  shift
  while [ $# -gt 0 ]; do
    case "$1" in --tsv) tsv=1 ;; *) path="$1" ;; esac
    shift
  done
  root=$(git -C "${path:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || { echo "omac env show: not in a project"; return 2; }
  project_load "$(project_realpath "$root")"
  source=$(env_source "$PROJECT_ROOT")
  if [ -n "$tsv" ]; then printf 'source\t%s\n' "$source"
  else
    case "$source" in
      omac) echo "# Source: omac (kept in omac, no file in $(short_path "$PROJECT_ROOT"))." ;;
      repo) echo "# Source: the .omac.yml of $(short_path "$PROJECT_ROOT"), validated." ;;
      *) if [ -n "$(env_repo_file "$PROJECT_ROOT")" ]; then
           echo "# Source: the project's settings (the .omac.yml of $(short_path "$PROJECT_ROOT") is not validated: omac env show says why below)."
         else echo "# Source: the project's settings (no .omac.yml in $(short_path "$PROJECT_ROOT")): what they run today."
         fi ;;
    esac
  fi
  if file=$(env_file "$PROJECT_ROOT"); then
    core_node "$OMAC_HOME/packages/code/core/environment.ts" "$([ -n "$tsv" ] && echo tsv || echo show)" "$file"
    return
  fi
  env_legacy_json | core_node "$OMAC_HOME/packages/code/core/environment.ts" legacy ${tsv:+--tsv}
}

# ── Processes (docs/ENVIRONMENTS.md § 5) ──

# The processes of the project's .omac.yml, one name per line, in its order; nothing without the file.
env_processes() { env_tsv "$PROJECT_ROOT" | awk -F'\t' '$1 == "process" && $3 == "command" { print $2 }'; }

# Field $2 of process $1 (command, cwd, port_env, port_arg, port_main, url_path, ready).
env_process_field() { env_tsv "$PROJECT_ROOT" | awk -F'\t' -v n="$1" -v f="$2" '$1 == "process" && $2 == n && $3 == f { print $4; exit }'; }

# The processes that take a port, one name per line.
env_ported_processes() { env_tsv "$PROJECT_ROOT" | awk -F'\t' '$1 == "process" && $3 == "port_env" { print $2 }'; }

# The process the worktree's front is: the first with a page and a port, else the first with a port. Its port keeps the
# front's key, so the cockpit, the relay and the tailnet follow it as before.
env_main_process() {
  local tsv
  tsv=$(env_tsv "$PROJECT_ROOT")
  awk -F'\t' '$1 == "process" && $3 == "port_env" { ported[$2] = 1; if (!first) first = $2 }
    $1 == "process" && $3 == "url_path" { page[$2] = 1 }
    $1 == "process" && $3 == "command" { order[++n] = $2 }
    END { for (i = 1; i <= n; i++) if (ported[order[i]] && page[order[i]]) { print order[i]; exit } if (first) print first }' <<< "$tsv"
}

env_process_key() { if [ "$1" = "$(env_main_process)" ]; then printf 'front'; else printf 'p-%s' "$1"; fi; }

# The port process $1 runs on: kept for it in a worktree, its port.main in the main checkout.
env_process_port() {
  if [ -n "${PROJECT_WORKTREE:-}" ]; then docker_port_kept "$(worktree_front_stack)" "$(env_process_key "$1")" dev
  else env_process_field "$1" port_main | grep .
  fi
}

# A port for each process of the worktree, kept from one run to the next, and the worktree's copied .env files following
# them: localhost:<main port> of each process becomes its port, PORT=<main port> only for the main process.
env_processes_claim() {
  local name before port main key primary f
  [ -n "${PROJECT_WORKTREE:-}" ] || return 0
  primary=$(env_main_process)
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    key=$(env_process_key "$name")
    before=$(docker_port_kept "$(worktree_front_stack)" "$key" dev)
    port=$(docker_port_claim "$(worktree_front_stack)" "$key" dev) || continue
    main=$(env_process_field "$name" port_main)
    env_copied_files | while read -r f; do
      [ -f "$f" ] || continue
      OLD="$main $before" NEW="$port" MAIN_PROCESS="$([ "$name" = "$primary" ] && echo 1)" perl -pi -e '
        BEGIN { @old = grep { length && $_ ne $ENV{NEW} } split / /, $ENV{OLD} }
        for my $p (@old) {
          s/\b(localhost|127\.0\.0\.1):\Q$p\E(?![0-9])/$1:$ENV{NEW}/g;
          s/^PORT=(["'\'']?)\Q$p\E(?![0-9])/PORT=$1$ENV{NEW}/ if $ENV{MAIN_PROCESS};
        }' "$f"
    done
  done < <(env_ported_processes)
}

# The ports and names the plan resolves templates with: each process's, then each port omac keeps for the worktree's own
# services (packages/code/lib/envstack.sh), under the service's name.
env_plan_input() {
  local name port ports='{}' slug project file
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    port=$(env_process_port "$name") || continue
    ports=$(jq -c --arg n "$name" --argjson p "$port" '. + {($n): $p}' <<< "$ports")
  done < <(env_ported_processes)
  if [ -n "${PROJECT_WORKTREE:-}" ] && envstack_wanted; then
    project=$(envstack_project)
    for file in "$(docker_port_dir)/$project".*; do
      [ -f "$file" ] || continue
      name=${file##*/}; name=${name#"$project".}; name=${name%.*}
      port=$(cat "$file")
      [[ "$port" =~ ^[0-9]+$ ]] || continue
      ports=$(jq -c --arg n "$name" --argjson p "$port" 'if has($n) then . else . + {($n): $p} end' <<< "$ports")
    done
  fi
  slug=$(env_slug)
  jq -nc --argjson ports "$ports" --arg slug "$slug" --arg dotenv "$PROJECT_ROOT/.env" '{ports: $ports, slug: $slug, dotenv: $dotenv}'
}

# The worktree's slug: the issue number its branch starts with, else the
# branch made fit for a compose project and a database name.
env_slug() {
  local slug
  slug=$(printf '%s' "${PROJECT_BRANCH:-}" | sed -nE 's/^([0-9]+)([^0-9].*)?$/\1/p')
  [ -n "$slug" ] || slug=$(printf '%s' "${PROJECT_BRANCH:-$(basename "$PROJECT_PATH")}" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-' | sed -E 's/-+/-/g; s/^-//; s/-$//' | cut -c1-24)
  printf '%s' "$slug"
}

# The plan of the checkout's processes (packages/code/core/environment.ts plan): process, env and missing lines.
env_plan() {
  local file
  file=$(env_file "$PROJECT_ROOT") || return 1
  env_plan_input | core_node "$OMAC_HOME/packages/code/core/environment.ts" plan "$file"
}

env_log_file() { local dir; dir="$(project_state dev-logs)"; mkdir -p "$dir"; printf '%s/%s.%s.log' "$dir" "$(printf '%s' "$PROJECT_TITLE" | tr -c 'A-Za-z0-9._-' '-')" "$1"; }

# omac env run [PATH]: every process of the checkout at once, each on its port with its variables, its output in its own
# log and prefixed with its name here; ^C stops them all. What the dev window runs when the project has an .omac.yml.
env_run() {
  local root plan name cwd port command key value log pids=() exports
  root=$(git -C "${1:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || { echo "omac env run: not in a project"; return 2; }
  project_load "$(project_realpath "$root")"
  plan=$(env_plan) || { echo "omac env run: no valid .omac.yml in $(short_path "$PROJECT_ROOT") (omac env show says why)"; return 2; }
  exports="$(front_dev_env)"
  awk -F'\t' '$1 == "missing" { print "omac: " $2 ": " $3 " left to its .env" }' <<< "$plan"
  trap 'trap - INT TERM; kill "${pids[@]}" 2>/dev/null; wait' INT TERM
  while IFS=$'\t' read -r key name cwd port command; do
    [ "$key" = process ] || continue
    log=$(env_log_file "$name")
    echo "omac: $name${port:+ on port $port}: $command (log $(short_path "$log"))"
    (
      cd "$PROJECT_PATH/$cwd" || exit 1
      export TURBO_ENV_MODE=loose
      eval "$exports"
      while IFS=$'\t' read -r _ _ key value; do export "$key=$value"; done < <(awk -F'\t' -v n="$name" '$1 == "env" && $2 == n' <<< "$plan")
      exec bash -c "$command"
    ) > >(tee "$log" | sed -u "s/^/[$name] /") 2>&1 &
    pids+=("$!")
  done <<< "$plan"
  wait
}
