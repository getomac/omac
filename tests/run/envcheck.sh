# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/envcheck/.
# shellcheck disable=SC1090,SC2016,SC2034

# What omac check says the environment lacks (check_environment, docs/ENVIRONMENTS.md § 6.8), with the project's real
# .omac.yml projection: a fixture writes OMAC_YML, WARNINGS (docker compose config's stderr), BINS (the binaries this
# machine has), LIBS (ldconfig -p), AUTHS (the Docker config) and SERVICES (`name state health` of the worktree's stack),
# then calls `check`.
run_envcheck() {
  (
    local home
    home=$(project_realpath "$(mktemp -d)")
    HOME="$home"; XDG_STATE_HOME="$home/state"; DOCKER_CONFIG="$home/docker"; export HOME XDG_STATE_HOME DOCKER_CONFIG
    PROJECT_ROOT="$home/shop"; PROJECT_PATH="$home/shop-7"; PROJECT_WORKTREE=1; PROJECT_DOCKER=1; PROJECT_BRANCH=7-cart
    mkdir -p "$PROJECT_ROOT" "$PROJECT_PATH" "$home/bin" "$home/docker"
    WARNINGS="" BINS="" LIBS="" AUTHS="" SERVICES="" NODE_DIR=$(dirname "$(command -v node)")
    on_linux() { return 0; }
    ldconfig() { printf '%s\n' "$LIBS"; }
    project_stack_name() { echo shop; }
    docker() {
      local all="$*"
      case "$all" in
        "compose config -q") [ -z "$WARNINGS" ] || printf '%s\n' "$WARNINGS" >&2 ;;
        ps\ *) awk -v s="${all##*service=}" '$1 == s && $2 == "running" { print "id-" $1 }' <<< "$SERVICES" | sed 's/ .*//' ;;
        inspect\ *) awk -v id="${all##* }" '"id-" $1 == id { print $3 }' <<< "$SERVICES" ;;
      esac
    }
    yml() { printf '%s' "$1" > "$PROJECT_ROOT/.omac.yml"; printf '%s\t%s\n' "$PROJECT_ROOT" "$(env_sha "$PROJECT_ROOT/.omac.yml")" > "$(project_state env-validated.tsv)"; }
    check() {
      local bin
      rm -f "$home/bin"/*.stub 2>/dev/null
      for bin in $BINS; do printf '#!/bin/sh\n' > "$home/bin/$bin"; chmod +x "$home/bin/$bin"; done
      printf '%s' "${AUTHS:-{\}}" > "$home/docker/config.json"
      CHECK_OUT="" CHECK_FAIL="" CHECK_SETTLED=""
      PATH="$home/bin:$NODE_DIR:/usr/bin:/bin" check_environment 1
      printf '%s' "$CHECK_OUT" | sed "s|$home|~|g"
      echo "down:${CHECK_FAIL:- none}${CHECK_SETTLED:+ (settled:$CHECK_SETTLED)}"
    }
    . "$1"
    rm -rf "$home"
  )
}
