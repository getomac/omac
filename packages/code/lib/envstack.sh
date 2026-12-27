# shellcheck shell=bash
# omac — The stack of a worktree for any compose (docs/ENVIRONMENTS.md § 6), when the project's .omac.yml classifies its
# services: each `per-worktree` service started again in a compose project `<stack>-<slug>` of its own (an override
# written by packages/code/core/envstack.ts into $(project_state env)/), on the main stack's network and shared volumes, its published
# ports on 127.0.0.1; each `data-copy` service's database copied once on the main stack's server; the worktree's copied
# .env files pointed at all of it. Removing the worktree removes them; a sweep removes what a vanished worktree left.

# The loaded worktree's stack comes from its .omac.yml: it lists compose services, some of them per worktree or copied.
envstack_wanted() {
  [ -n "${PROJECT_WORKTREE:-}" ] && [ "${PROJECT_DOCKER:-}" = 1 ] && [ -n "$(env_file "$PROJECT_ROOT")" ] || return 1
  env_tsv "$PROJECT_ROOT" | awk -F'\t' '$1 == "service" && $3 == "mode" && ($4 == "per-worktree" || $4 == "data-copy") { found = 1 } END { exit !found }'
}

# A worktree opened on the local env: its stack brought up in the background, once the main checkout's is.
envstack_worktree() {
  [ "$1" = local ] && envstack_wanted || return 0
  ( stack_background_up stack_environment_ready stack_environment_up ) </dev/null >/dev/null 2>&1 &
  return 0
}

# The worktree's untracked .env files (the ones project_copy_env copied).
env_copied_files() {
  local f
  (cd "$PROJECT_PATH" && find . -name node_modules -prune -o -name '.env*' -type f -print) | while read -r f; do
    git -C "$PROJECT_PATH" ls-files --error-unmatch "$f" >/dev/null 2>&1 || printf '%s\n' "$PROJECT_PATH/${f#./}"
  done
}

envstack_dir() { local d; d=$(project_state env); mkdir -p "$d"; printf '%s' "$d"; }
envstack_project() { printf '%s-%s' "$(project_stack_name)" "$(env_slug)" | tr '[:upper:]' '[:lower:]'; }
envstack_log() { printf '%s/%s.log' "$(envstack_dir)" "$(envstack_project)"; }

# The input packages/code/core/envstack.ts reads: the compose as the worktree's files give it under the main stack's name (so its
# volumes and networks carry their main names), the ports kept, the main .env and the processes' ports.
envstack_input() {
  local stack project compose ports='{}' process_ports='{}' line service target port name
  stack=$(project_stack_name); project=$(envstack_project)
  compose=$(cd "$PROJECT_PATH" && compose_files_env "" docker compose -p "$stack" config --format json 2>/dev/null) || return 1
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    service=${line%% *}; target=${line#* }
    port=$(docker_port_kept "$project" "$service" "$target") || continue
    ports=$(jq -c --arg k "$service.$target" --argjson p "$port" '. + {($k): $p}' <<< "$ports")
  done < <(jq -r '.services // {} | to_entries[] | .key as $s | (.value.ports // [])[] | "\($s) \(.target)"' <<< "$compose")
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    port=$(env_process_port "$name") || continue
    process_ports=$(jq -c --arg n "$name" --argjson p "$port" '. + {($n): $p}' <<< "$process_ports")
  done < <(env_ported_processes)
  jq -nc --argjson compose "$compose" --arg stack "$stack" --arg project "$project" --arg slug "$(env_slug)" \
    --arg worktree "$PROJECT_PATH" --arg root "$PROJECT_ROOT" --argjson ports "$ports" --argjson processPorts "$process_ports" \
    --arg dotenvFile "$PROJECT_ROOT/.env" --arg memory "${OMAC_STACK_MEMORY-768m}" \
    --argjson mainPorts "$(jq -c '[.services // {} | to_entries[] | .key as $s | (.value.ports // [])[] | select(.published) | {key: "\($s).\(.target)", value: (.published | tonumber? // empty)}] | from_entries' <<< "$compose")" \
    '{compose: $compose, stack: $stack, project: $project, slug: $slug, worktree: $worktree, root: $root, ports: $ports,
      processPorts: $processPorts, dotenvFile: $dotenvFile, memory: (if $memory == "" then null else $memory end), mainPorts: $mainPorts}'
}

envstack_core() { core_node "$OMAC_HOME/packages/code/core/envstack.ts" "$1" "$(env_file "$PROJECT_ROOT")"; }

# The main stack's running container of service $1.
envstack_main_container() {
  docker ps -q --filter "label=com.docker.compose.project=$(project_stack_name)" --filter "label=com.docker.compose.service=$1" | head -1
}

# Runs inside a Postgres container: $1 size|create|clone|drop, $2 source, $3 target. size prints `exists` when $3 is there,
# `missing` when $2 is not, else $2's size in bytes; create makes an empty $3; clone makes $3 from $2 (a file copy through
# TEMPLATE, a dump when the source has open connections) unless it exists (exit 3).
OMAC_PG_DB_SH='
user="${POSTGRES_USER:-postgres}"
sql() { psql -U "$user" -d postgres -tAc "$1"; }
has() { [ "$(sql "SELECT 1 FROM pg_database WHERE datname = '\''$1'\''")" = 1 ]; }
case "$1" in
  size)
    if has "$3"; then echo exists; elif ! has "$2"; then echo missing; else sql "SELECT pg_database_size('\''$2'\'')"; fi ;;
  create) has "$3" && exit 3; sql "CREATE DATABASE \"$3\" OWNER \"$user\"" >/dev/null ;;
  clone)
    has "$3" && exit 3
    sql "CREATE DATABASE \"$3\" TEMPLATE \"$2\" OWNER \"$user\"" >/dev/null 2>&1 && { echo "copied $2 to $3 (template)"; exit 0; }
    sql "CREATE DATABASE \"$3\" OWNER \"$user\"" >/dev/null || exit 1
    pg_dump -U "$user" "$2" | psql -q -U "$user" -d "$3" >/dev/null || { sql "DROP DATABASE \"$3\""; exit 1; }
    echo "copied $2 to $3 (dump: the source had open connections)"
    ;;
  drop) sql "DROP DATABASE IF EXISTS \"$3\"" >/dev/null ;;
esac'

# The same for MariaDB and MySQL, root through the image's own env; the app's user (MARIADB_USER, MYSQL_USER) gets the
# copy.
OMAC_MY_DB_SH='
pw="${MARIADB_ROOT_PASSWORD:-$MYSQL_ROOT_PASSWORD}"
cli=$(command -v mariadb || command -v mysql)
dump=$(command -v mariadb-dump || command -v mysqldump)
sql() { "$cli" -uroot -p"$pw" -N -e "$1"; }
u="${MARIADB_USER:-$MYSQL_USER}"
case "$1" in
  size)
    if [ -n "$(sql "SHOW DATABASES LIKE '\''$3'\''")" ]; then echo exists
    elif [ -z "$(sql "SHOW DATABASES LIKE '\''$2'\''")" ]; then echo missing
    else sql "SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.tables WHERE table_schema = '\''$2'\''"; fi ;;
  create)
    [ -n "$(sql "SHOW DATABASES LIKE '\''$3'\''")" ] && exit 3
    sql "CREATE DATABASE \`$3\`" || exit 1
    [ -z "$u" ] || sql "GRANT ALL ON \`$3\`.* TO '\''$u'\''@'\''%'\''" ;;
  clone)
    [ -n "$(sql "SHOW DATABASES LIKE '\''$3'\''")" ] && exit 3
    sql "CREATE DATABASE \`$3\`" || exit 1
    [ -z "$u" ] || sql "GRANT ALL ON \`$3\`.* TO '\''$u'\''@'\''%'\''" || { sql "DROP DATABASE \`$3\`"; exit 1; }
    "$dump" -uroot -p"$pw" --single-transaction --routines --triggers --events "$2" | "$cli" -uroot -p"$pw" "$3" \
      || { sql "DROP DATABASE \`$3\`"; exit 1; }
    ;;
  drop) sql "DROP DATABASE IF EXISTS \`$3\`" ;;
esac'

# Runs action $2 of engine $1's script in container $3 with the rest as its arguments.
envstack_db() {
  local engine="$1" action="$2" container="$3" script
  shift 3
  case "$engine:$action" in
    postgres:*) script="$OMAC_PG_DB_SH" ;;
    *) script="$OMAC_MY_DB_SH" ;;
  esac
  docker exec -i "$container" sh -c "$script" sh "$action" "$@"
}

# Database $4 made for the worktree from $3 on the main stack's service $1 (engine $2), once (§ 6.6): copied when its size
# is within DB_CLONE_MAX_MB (2048), else, like a source that does not exist, created empty for the project's seed.
# 0 copied, 3 already there, 4 created empty (ENVSTACK_SEED_WHY says why); the reason of a failure on stdout.
envstack_clone() {
  local service="$1" engine="$2" source="$3" target="$4" container size max
  container=$(envstack_main_container "$service")
  [ -n "$container" ] || { echo "the main stack's $service is not running"; return 1; }
  size=$(envstack_db "$engine" size "$container" "$source" "$target" 2>/dev/null | tr -d '[:space:]')
  max="${DB_CLONE_MAX_MB:-2048}"
  case "$size" in
    exists) return 3 ;;
    missing) ENVSTACK_SEED_WHY="the main checkout has no database $source" ;;
    ''|*[!0-9]*) echo "could not measure $source on $service"; return 1 ;;
    *) if [ $((size / 1048576)) -gt "$max" ]; then
         ENVSTACK_SEED_WHY="$source is $((size / 1048576)) MB, over $max MB"
       else
         envstack_db "$engine" clone "$container" "$source" "$target" ""
         return
       fi ;;
  esac
  envstack_db "$engine" create "$container" - "$target" || return 1
  echo "created $target empty: $ENVSTACK_SEED_WHY"
  return 4
}

envstack_drop() {
  local service="$1" engine="$2" target="$3" container
  container=$(envstack_main_container "$service")
  [ -n "$container" ] || return 1
  envstack_db "$engine" drop "$container" - "$target" -
}

# The project's seed, once in the worktree (its .omac.yml `seed`), when a database could not be copied.
envstack_seed() {
  local seed log
  seed=$(env_get "$PROJECT_ROOT" seed) || return 1
  log=$(envstack_log)
  stack_note step "Seeding the worktree's database: $seed"
  (cd "$PROJECT_PATH" && bash -c "$seed") >> "$log" 2>&1
}

# The loaded worktree's stack up (stack_up first): its ports, its databases, its copied .env files, its override and its
# per-worktree services. On failure, status 1 and the reason in STACK_WHY.
envstack_up() {
  local project dir log plan kind service target engine source rc services=() override input table file seed_why=""
  envstack_wanted || return 0
  project=$(envstack_project); dir=$(envstack_dir); log=$(envstack_log)
  : > "$log"
  printf '%s\n' "$PROJECT_PATH" > "$dir/$project.path"
  input=$(envstack_input) || { STACK_WHY="docker compose config failed in $(short_path "$PROJECT_PATH")"; return 1; }
  plan=$(envstack_core plan <<< "$input") || { STACK_WHY="the .omac.yml of $PROJECT_LABEL is invalid (omac env show)"; return 1; }
  while IFS=$'\t' read -r kind service target engine source; do
    case "$kind" in
      up) services+=("$service") ;;
      port) docker_port_claim "$project" "$service" "$target" >/dev/null \
              || { STACK_WHY="no free port in ${OMAC_PORT_RANGE:-18000-18999} for $service of $PROJECT_TITLE"; return 1; } ;;
      clone)
        # clone SERVICE ENGINE SOURCE TARGET: read into service, target, engine, source in that order
        set -- "$target" "$engine" "$source"; engine="$1"; source="$2"; target="$3"
        stack_note step "Copying the database $source of $service to $target"
        ENVSTACK_SEED_WHY=""
        envstack_clone "$service" "$engine" "$source" "$target" >> "$log" 2>&1; rc=$?
        case "$rc" in
          0|3|4) printf '%s\t%s\t%s\n' "$service" "$engine" "$target" >> "$dir/$project.dbs"; sort -u -o "$dir/$project.dbs" "$dir/$project.dbs" ;;
          *) STACK_WHY="could not copy $source to $target on $service: see $(short_path "$log")"; return 1 ;;
        esac
        [ "$rc" != 4 ] || seed_why="$ENVSTACK_SEED_WHY" ;;
    esac
  done <<< "$plan"
  input=$(envstack_input) || { STACK_WHY="docker compose config failed in $(short_path "$PROJECT_PATH")"; return 1; }
  table=$(envstack_core table <<< "$input")
  while IFS= read -r file; do
    [ -f "$file" ] && core_node "$OMAC_HOME/packages/code/core/envstack.ts" rewrite "$file" <<< "$table"
  done < <(env_copied_files)
  if [ ${#services[@]} -gt 0 ]; then
    override="$dir/$project.yml"
    envstack_core override <<< "$input" > "$override.new" 2>> "$log" \
      || { rm -f -- "${override:?}.new"; STACK_WHY="omac refuses to start $(tail -1 "$log") for $PROJECT_TITLE (docs/ENVIRONMENTS.md § 8.3)"; return 1; }
    mv "$override.new" "$override"
    stack_note step "Starting ${services[*]} of $project"
    (cd "$PROJECT_PATH" && compose_files_env "$override" docker compose -p "$project" up -d --no-deps --remove-orphans "${services[@]}") >> "$log" 2>&1 \
      || { STACK_WHY="${services[*]} of $PROJECT_TITLE did not start: see $(short_path "$log")"; return 1; }
  fi
  [ -n "$seed_why" ] || return 0
  env_get "$PROJECT_ROOT" seed >/dev/null \
    || { STACK_WHY="$seed_why, and the .omac.yml has no seed: add a seed command"; return 1; }
  envstack_seed || { STACK_WHY="$seed_why, and its seed failed: see $(short_path "$log")"; return 1; }
}

# omac env reset-db [PATH]: the worktree's databases dropped and copied again from the main checkout's.
envstack_reset_db() {
  local root project dir service engine target
  root=$(git -C "${1:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || { echo "omac env reset-db: not in a project"; return 2; }
  project_load "$(project_realpath "$root")"
  envstack_wanted || { echo "omac env reset-db: $(short_path "$PROJECT_PATH") has no database of its own (.omac.yml, data-copy)"; return 2; }
  project=$(envstack_project); dir=$(envstack_dir)
  if [ -f "$dir/$project.dbs" ]; then
    while IFS=$'\t' read -r service engine target; do
      [ -n "$target" ] || continue
      echo "Dropping $target on $service"
      envstack_drop "$service" "$engine" "$target" >/dev/null 2>&1 || { echo "could not drop $target: is the main stack up?"; return 1; }
    done < "$dir/$project.dbs"
    rm -f -- "${dir:?}/${project:?}.dbs"
  fi
  envstack_up || { echo "$STACK_WHY"; return 1; }
  echo "The databases of $PROJECT_TITLE are copies of the main checkout's again."
}

# The loaded worktree's stack is up: every per-worktree service runs in its project.
envstack_ready() {
  local project service
  envstack_wanted || return 0
  project=$(envstack_project)
  [ -f "$(envstack_dir)/$project.path" ] || return 1
  ! env_tsv "$PROJECT_ROOT" | awk -F'\t' '$1 == "service" && $3 == "mode" && $4 == "per-worktree" { print $2 }' | while IFS= read -r service; do
    docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service" | grep -q . || echo down
  done | grep -q down
}

# Compose project $1 of a worktree gone: its containers and own volumes, its databases, its ports and files.
envstack_remove_project() {
  local project="$1" dir service engine target
  dir=$(envstack_dir)
  docker compose -p "$project" down -v --remove-orphans >/dev/null 2>&1
  if [ -f "$dir/$project.dbs" ]; then
    while IFS=$'\t' read -r service engine target; do
      [ -n "$target" ] && envstack_drop "$service" "$engine" "$target" >/dev/null 2>&1
    done < "$dir/$project.dbs"
  fi
  docker_ports_release "$project"
  rm -f -- "${dir:?}/${project:?}.yml" "${dir:?}/${project:?}.log" "${dir:?}/${project:?}.dbs" "${dir:?}/${project:?}.path"
}

# Removing the loaded worktree: its stack goes with it.
envstack_remove() {
  local project
  [ -n "${PROJECT_WORKTREE:-}" ] && [ -n "$(env_file "$PROJECT_ROOT")" ] || return 0
  project=$(envstack_project)
  [ -f "$(envstack_dir)/$project.path" ] || return 0
  envstack_remove_project "$project"
}

# The stacks whose worktree folder is gone, removed (omac watch).
envstack_sweep() {
  local file project path
  [ -d "$(project_state env)" ] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  for file in "$(project_state env)"/*.path; do
    [ -f "$file" ] || continue
    project=$(basename "$file" .path); path=$(cat "$file")
    [ -d "$path" ] || envstack_remove_project "$project"
  done
}
