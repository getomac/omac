# shellcheck shell=bash
# omac — the transport of the cockpit board's verbs: `omac dashboard --act board VALUE`, VALUE's fields
# separated by tabs (the last one may hold anything but a tab), the verb first. The product runs the verbs
# (OMAC_HOOKS_BOARD_ACT, called with VERB REST VALUE: omac's board_verb, packages/code/lib/board.sh); the Core posts those it
# runs itself (POST /api/act, docs/VERBS.md). Sourced by bin/omac.

# Splits VALUE by tabs into the named variables, an empty field staying empty
# (read would fold two tabs into one); the last name takes the rest.
board_fields() {
  local fields_rest="$1" fields_name
  shift
  while [ "$#" -gt 1 ]; do
    fields_name="$1"; shift
    printf -v "$fields_name" '%s' "${fields_rest%%$'\t'*}"
    case "$fields_rest" in *$'\t'*) fields_rest="${fields_rest#*$'\t'}" ;; *) fields_rest="" ;; esac
  done
  printf -v "$1" '%s' "$fields_rest"
}

# board_act VALUE: the verb of VALUE run by the product, with OMAC_BOARD set (no picker, no dialog: the page chose).
board_act() {
  local value="$1" verb rest
  verb="${value%%$'\t'*}"; rest="${value#*$'\t'}"
  [ "$rest" = "$value" ] && rest=""
  export OMAC_BOARD=1
  [ -n "${OMAC_HOOKS_BOARD_ACT:-}" ] || { echo "omac: no verb $verb on this board" >&2; return 1; }
  hooks_run OMAC_HOOKS_BOARD_ACT "$verb" "$rest" "$value"
}
