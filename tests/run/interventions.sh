# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/interventions/.
#
#   interventions/NAME.env   loop_review_run on a stub OMAC_REVIEW_CMD, texts typed into an orchestrator,
#                            then interventions.tsv and intervention_summary
# shellcheck disable=SC1090,SC2016,SC2034

run_interventions() {
  (
    local home
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME=/home/tester
    mkdir -p "$XDG_STATE_HOME/omac"
    . "$1" 2>&1 | sed "s|$home|<home>|g"
    rm -rf "$home"
  )
}
