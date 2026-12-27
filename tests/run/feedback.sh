# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/feedback/.
# shellcheck disable=SC1090,SC2016,SC2034

# Merge and clean report their completed core action before their network
# follow-ups finish. Each gate is opened only after the detached wrapper has
# returned, so a synchronous regression deadlocks and the fixture times out.
run_feedback() {
  (
    local home result gate tries
    home=$(mktemp -d); result="$home/result"; gate="$home/gate"; : > "$result"
    review_follow_merge() { while [ ! -e "$gate" ]; do sleep 0.01; done; echo merge-follow >> "$result"; }
    review_list() { echo merge-refresh >> "$result"; }
    review_follow_merge_detached 7
    echo "merge returned"
    : > "$gate"
    tries=0
    while [ "$(wc -l < "$result" 2>/dev/null || echo 0)" -lt 2 ] && [ "$tries" -lt 100 ]; do sleep 0.01; tries=$((tries + 1)); done
    sort "$result"

    : > "$result"; rm -f "$gate"
    board_clean_follow() { while [ ! -e "$gate" ]; do sleep 0.01; done; echo clean-follow >> "$result"; }
    board_clean_follow_detached /work/project 45 12
    echo "clean returned"
    : > "$gate"
    tries=0
    while [ "$(wc -l < "$result" 2>/dev/null || echo 0)" -lt 1 ] && [ "$tries" -lt 100 ]; do sleep 0.01; tries=$((tries + 1)); done
    cat "$result"
    rm -rf "$home"
  )
}
