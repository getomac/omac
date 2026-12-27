# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/processes/.
# shellcheck disable=SC1090,SC2016,SC2034

# The processes of an .omac.yml in a worktree (docs/ENVIRONMENTS.md § 5), its real projection by packages/code/core/environment.ts:
# a fixture writes OMAC_YML, LISTENERS (`port<TAB>pid<TAB>command` from the checkout), RIVALS (`port address pid cwd`
# outside it) and CODES (`port code`), then calls `check` (check_processes) or `claim` (env_processes_claim on the
# copied .env files, the ports claimed from 18010 on).
run_processes() {
  (
    local home root next
    home=$(project_realpath "$(mktemp -d)")
    HOME="$home"; XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
    root="$home/acme"; mkdir -p "$root" "$home/state"
    PROJECT_ROOT="$root"; PROJECT_PATH="$home/acme-524"; PROJECT_WORKTREE=1; PROJECT_TITLE="acme › 524-cart"
    mkdir -p "$PROJECT_PATH"
    OMAC_YML="" LISTENERS="" RIVALS="" CODES=""
    check_front_ports() { [ -z "$LISTENERS" ] || printf '%s\n' "$LISTENERS"; }
    check_port_rival() { awk -v p="$1" '$1 == p { print $2, $3, $4; found = 1 } END { exit !found }' <<< "$RIVALS"; }
    check_http() { local port; port=$(sed -E 's|^http://localhost:([0-9]+).*|\1|' <<< "$1"); awk -v p="$port" '$1 == p { print $2; found = 1 } END { if (!found) print "000" }' <<< "$CODES"; }
    front_on() { return 1; }
    front_url() { printf 'http://localhost:%s' "$1"; }
    docker_port_claim() {
      local file="$home/ports/$1.$2.$3"
      mkdir -p "$home/ports"
      [ -s "$file" ] || { next=$(cat "$home/next" 2>/dev/null || echo 18010); echo "$next" > "$file"; echo $((next + 1)) > "$home/next"; }
      cat "$file"
    }
    docker_port_kept() { cat "$home/ports/$1.$2.$3" 2>/dev/null; }
    env_copied_files() { find "$PROJECT_PATH" -name '.env*' -type f | sort; }
    check() {
      CHECK_OUT="" CHECK_FAIL="" CHECK_URLS="" CHECK_SETTLED=""
      check_processes
      printf '%s' "$CHECK_OUT" | sed "s|$home|~|g"
      echo "down:${CHECK_FAIL:- none}${CHECK_SETTLED:+ (settled:$CHECK_SETTLED)}"
      [ -z "$CHECK_URLS" ] || printf 'test on:\n%s' "$CHECK_URLS"
    }
    claim() {
      env_processes_claim
      for f in $(env_copied_files); do echo "--- ${f#"$PROJECT_PATH"/}"; cat "$f"; done
      (cd "$home/ports" && grep -H . ./* | sed -E 's|^\./front-.*acme-524\.|front-<worktree>.|')
    }
    yml() { printf '%s' "$1" > "$root/.omac.yml"; printf '%s\t%s\n' "$PROJECT_ROOT" "$(env_sha "$PROJECT_ROOT/.omac.yml")" > "$(project_state env-validated.tsv)"; }
    . "$1" 2>&1 | sed "s|$home|~|g"
    rm -rf "$home"
  )
}
