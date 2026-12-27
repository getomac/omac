#!/usr/bin/env bash
# omac — OMAC in Docker (Dockerfile, compose.yaml, docker/): the image builds,
# nothing is published nor mounted from the host, omac serve answers on /api,
# omac doctor leaves only what a person does, and what OMAC keeps (config, gh,
# the cockpit's token) survives down, a rebuild and up. Tailscale is off
# (OMAC_TAILSCALE=off): no key in a test, and the cockpit answers inside the
# container.
set -uo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
cd "$here" || exit 1
command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 || { echo "tests/docker.sh needs docker compose"; exit 0; }

export COMPOSE_PROJECT_NAME="omac-test-$$" OMAC_TAILSCALE=off OMAC_MEMORY=3g OMAC_CPUS=2
failures=0
fail() { printf 'FAIL %s\n' "$*"; failures=$((failures + 1)); }
as_omac() { docker compose exec -T -u omac omac "$@"; }
cleanup() { docker compose down --volumes --timeout 5 >/dev/null 2>&1; docker image rm "$COMPOSE_PROJECT_NAME:local" >/dev/null 2>&1; }
trap cleanup EXIT

# Until the Core answers on /api (401 without a token): `omac serve --status` already counts the `omac serve` that s6
# started, before node core/server.ts listens.
wait_for_serve() {
  local _
  for _ in $(seq 120); do
    [ "$(as_omac curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7685/api/state 2>/dev/null)" = 401 ] && return 0
    sleep 5
  done
  return 1
}

config=$(docker compose config)
grep -q 'docker.sock' <<<"$config" && fail "compose.yaml mounts the Docker socket"
grep -q '^    ports:' <<<"$config" && fail "compose.yaml publishes a port"
grep -q 'mem_limit' <<<"$config" || grep -q 'memory:' <<<"$config" || fail "no memory limit in compose.yaml"
grep -q 'cpus' <<<"$config" || fail "no cpus limit in compose.yaml"

docker compose build --quiet >/dev/null || { fail "the image does not build"; exit 1; }
docker compose up -d >/dev/null || { fail "docker compose up failed"; exit 1; }
wait_for_serve || { fail "omac serve did not start"; docker compose logs --tail 40 omac; exit 1; }

[ "$(as_omac id -u)" != 0 ] || fail "omac runs as root"
as_omac node -v | grep -q '^v24' || fail "node is not 24"
for tool in omac tmux gh claude jq; do as_omac which "$tool" >/dev/null || fail "$tool is not in the image"; done
as_omac pgrep -f 'omac watch' >/dev/null || fail "omac watch does not run"
as_omac pgrep -f 'core/server.ts' >/dev/null || fail "omac serve does not run"
docker compose exec -T omac ls /var/run/docker.sock >/dev/null 2>&1 && fail "a Docker socket is in the container"
[ -z "$(docker compose port omac 7685 2>/dev/null)" ] || fail "port 7685 is published on the host"

token=$(as_omac omac serve --url | sed 's/.*token=//' | tr -d '\r\n')
[ "$(as_omac curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7685/api/state)" = 401 ] || fail "/api/state without a token is not 401"
[ "$(as_omac curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" http://127.0.0.1:7685/api/state)" = 200 ] || fail "/api/state with the token is not 200"

report=$(as_omac omac doctor 2>&1 | sed 's/\x1b\[[0-9;]*m//g')
problems=$(grep -A1 '^  ✗' <<<"$report" | grep -v '^--' | paste - - | grep -v -E 'gh is not logged in|No coding agent ready' || true)
[ -z "$problems" ] || fail "omac doctor has a problem a person does not own: $problems"
grep -qi 'linger\|systemd' <<<"$report" && fail "omac doctor mentions linger or systemd"

as_omac bash -c 'echo "OMAC_KEPT_BY_TEST=yes" >> ~/.config/omac/config.sh; mkdir -p ~/.config/gh; echo kept > ~/.config/gh/hosts.yml; mkdir -p ~/.claude; echo kept > ~/.claude/.credentials.json'

stack=$(as_omac bash -c 'for f in ~/.config/omac/packages/*/lib/*.sh ~/.config/omac/doctor.sh ~/.config/omac/update.sh ~/.config/omac/uninstall.sh; do . "$f"; done; PROJECT_ROOT=/tmp stack_ready; echo "status $?"' 2>&1)
grep -q 'no Docker daemon' <<<"$stack" && grep -q 'status 1' <<<"$stack" || fail "a Docker project without a daemon gives no clear message: $stack"
as_omac omac serve --status >/dev/null || fail "omac serve died on a Docker project"

docker compose down >/dev/null && docker compose build --quiet >/dev/null && docker compose up -d >/dev/null || fail "down, build, up failed"
wait_for_serve || fail "omac serve did not start again"
[ "$(as_omac curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" http://127.0.0.1:7685/api/state)" = 200 ] || fail "the token did not survive down and up"
as_omac grep -q OMAC_KEPT_BY_TEST ~/.config/omac/config.sh 2>/dev/null || as_omac bash -c 'grep -q OMAC_KEPT_BY_TEST ~/.config/omac/config.sh' || fail "config.sh did not survive"
as_omac bash -c 'test "$(cat ~/.config/gh/hosts.yml)" = kept && test "$(cat ~/.claude/.credentials.json)" = kept' || fail "the gh and agent logins did not survive"

if [ "$failures" -eq 0 ]; then echo "tests/docker.sh: ok"; else echo "tests/docker.sh: $failures failure(s)"; exit 1; fi
