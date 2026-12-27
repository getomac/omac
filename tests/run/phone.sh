# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/phone/.
# shellcheck disable=SC1090,SC2016,SC2034

run_phone() {
  (
    show() {
      local event
      printf "%s:" "$1"
      for event in done blocked job-done job-failed ci ready setup; do phone_event_wanted "$event" && printf " %s" "$event"; done
      echo
    }
    . "$1"
  )
}
