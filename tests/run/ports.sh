# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/ports/.
# shellcheck disable=SC1090,SC2016,SC2034

# docker_port_claim (packages/code/lib/docker.sh) in a throwaway state folder, OMAC_PORT_RANGE 18000-18009, Docker and the
# loopback simulated: a fixture sets LISTENING (the loopback ports something listens on, 127.0.0.1 or ::1), TASK_PORTS
# (the fronts tasks.tsv shows, the main checkout's among them) and PUBLISHED (`compose-project port` of running
# containers), then calls `claim STACK SERVICE TARGET [WANT]`, `nested STACK` (another claim of STACK, made by the next
# claim once it has picked its port and before it writes it: the claim's lock refuses it, DOCKER_CLAIM_WAIT=0),
# `race N` (N claims started at once, each for its own worktree: how many distinct ports) and `kept`.
run_ports() {
  (
    local home
    home=$(mktemp -d)
    HOME="$home"; XDG_STATE_HOME="$home/state"; export HOME XDG_STATE_HOME
    OMAC_PORT_RANGE=18000-18009 LISTENING="" TASK_PORTS="" PUBLISHED=""
    docker_published() { printf '%s' "$PUBLISHED"; }
    docker_port_listening() {
      local stack
      if [ "$1" -gt 30000 ] && [ -f "$home/nested" ]; then stack=$(cat "$home/nested"); rm -f "$home/nested"; claim "$stack" front dev > "$home/nested.tmp"; mv "$home/nested.tmp" "$home/nested.out"; fi
      grep -qx "$1" <<< "$LISTENING"
    }
    state_rows() { [ "$1" = tasks ] || return 0; printf 'path\tport\n'; local p; for p in $TASK_PORTS; do printf 'x\t%s\n' "$p"; done; }
    claim() {
      local port
      if port=$(docker_port_claim "$@" 2>&1); then echo "$1.$2.$3 → $port"; else echo "$1.$2.$3 → refused: ${port%% (*}"; fi
      [ ! -f "$home/nested.out" ] || { sed 's/^/  meanwhile: /' "$home/nested.out"; rm -f "$home/nested.out"; }
    }
    nested() { printf '%s' "$1" > "$home/nested"; }
    race() {
      local n i
      n="$1"
      for i in $(seq 1 "$n"); do DOCKER_CLAIM_WAIT=10 docker_port_claim "front-w$i" front dev > "$home/race.$i" 2>/dev/null & done
      wait
      echo "race of $n: $(for i in $(seq 1 "$n"); do cat "$home/race.$i"; echo; done | sort -u | grep -c .) distinct ports"
    }
    kept() { (cd "$(docker_port_dir)" && grep -H . ./*.*.* | sed 's|^\./||; s|:| = |'); }
    . "$1" 2>&1
    rm -rf "$home"
  )
}
