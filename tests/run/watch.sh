# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/watch/.
#
#   watch/NAME.env           omac watch's pass and `omac tick`, every part stubbed to print its
#                            name (run_watch)
# shellcheck disable=SC1090,SC2016,SC2034

# The pass of omac watch and `omac tick`, its parts stubbed to say their name (#548).
run_watch() {
  (
    local home fn
    home=$(mktemp -d); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    for fn in anomaly_beat_check project_declared state_ports state_projects state_admins \
      orchestrator_ensure anomaly_tick_detached state_tasks state_queue state_observe_facts state_queue_facts front_sync loop_tick restore_record \
      update_tick agents_tick usage_tick usage_watch idle_tick artifact_captures_purge; do
      eval "$fn() { echo \"$fn \$*\"; }"
    done
    PROJECT_DECLARED=""
    budget_tick() { echo budget_tick; }
    state_net() { echo "state_net $*"; }
    sess_agents() { printf 'agents\n'; }
    sess_signin_mark() { cat; }
    watch_agents() { echo "watch_agents $1"; }
    . "$1" 2>&1 | sed "s|$home|~|g"
    rm -rf "$home"
  )
}
