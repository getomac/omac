# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/turn/.
#
#   turn/NAME.txt            an agent's turn (its status, its report.json, its
#                            task): state_turn_replay, what tasks.tsv says of it
# shellcheck disable=SC1090,SC2016,SC2034

run_turn() { state_turn_replay < "$1"; }
