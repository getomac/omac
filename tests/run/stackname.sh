# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/stackname/.
# shellcheck disable=SC1090,SC2016,SC2034

# project_stack_name and its cache (#1038): STEPS, one per line, `name` (the name asked, with how many times docker
# compose config ran so far), `touch FILE` (a file of the main checkout changes, made newer than the cache) and
# `env VAR=VALUE` (the environment docker compose reads).
run_stackname() {
  (
    local home step arg calls
    STEPS=""
    . "$1"
    home=$(mktemp -d); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME
    PROJECT_ROOT="$home/shop"; mkdir -p "$PROJECT_ROOT"; echo 'services: {}' > "$PROJECT_ROOT/compose.yaml"
    unset COMPOSE_FILE COMPOSE_PROJECT_NAME
    echo 0 > "$home/calls"
    docker() { echo $(( $(cat "$home/calls") + 1 )) > "$home/calls"; jq -nc --arg name "${COMPOSE_PROJECT_NAME:-shop}" '{name: $name}'; }
    while read -r step arg; do
      case "$step" in
        name) echo "name: $(project_stack_name), compose config run $(cat "$home/calls") time(s)" ;;
        touch) find "$home/state" -type f -exec touch -t 200001010000 {} +; touch "$PROJECT_ROOT/$arg"; echo "changed: $arg" ;;
        env) export "${arg?}"; echo "env: $arg" ;;
      esac
    done <<< "$STEPS"
    rm -rf "$home"
  )
}
