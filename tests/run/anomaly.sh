# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/anomaly/.
# shellcheck disable=SC1090,SC2016,SC2034

run_anomaly() {
  (
    local home
    home=$(mktemp -d); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME
    NOW=0
    anomaly_now() { echo "$NOW"; }
    at() { NOW=$1; }
    tmx() { :; }
    stack_docker_up() { return 1; }
    # A fixture names its own OMAC_HOME (the omac project): put.ts still comes from this checkout.
    eval "$(declare -f state_put | sed '1s/state_put/state_put_checkout/')"
    state_put() { OMAC_HOME="${CHECKOUT_CORE%/core}" state_put_checkout "$@"; }
    show() { echo "== $*"; state_rows anomalies | sed "s|$home|<home>|g"; echo "-- omac anomalies"; cmd_anomalies | sed "s|$home|<home>|g"; echo "-- omac anomalies --all"; cmd_anomalies --all | sed "s|$home|<home>|g"; echo "-- status $?"; }
    case "$1" in
      *.jsonl)
        cp "$1" "$home/first.jsonl"; cp "$1" "$home/second.jsonl"
        anomaly_agent_transcripts() { printf 'shop\t%s\n' "$home/first.jsonl" "$home/second.jsonl"; }
        at 100; anomaly_agent_errors_in shop "$home/first.jsonl"
        show first transcript
        at 200; anomaly_agent_errors_in shop "$home/first.jsonl"
        show first transcript again
        at 300; anomaly_agent_errors
        show every transcript
        head -n 2 "$1" >> "$home/second.jsonl"
        at 400; anomaly_agent_errors
        show a transcript that grew ;;
      *) . "$1" ;;
    esac
    rm -rf "$home"
  )
}
