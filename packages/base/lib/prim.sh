# shellcheck shell=bash
# omac — `omac prim NAME ARGS…`: the router of the system primitives OMAC Core calls (#545), each a short command
# with no business decision in it (what comes next is the Core's). Sourced by bin/omac.
# Contract (docs/PRIMITIVES.md): one JSON line on stdout, {"ok":true,"result":{…}} or
# {"ok":false,"error":"…"}, and an exit code: 0 done, 1 failed, 2 refused (a wrong argument or
# a state that forbids it), 3 busy (a lock held elsewhere: ask again later). An idempotent
# primitive gives the same result asked twice (`already` in its result when there was nothing
# left to do); the others say so in PRIM_IDEMPOTENT.
#
# A primitive is a function prim_NAME (NAME with _ for -) that returns its exit code and sets
# PRIM_RESULT (a JSON object) or PRIM_ERROR (one line); cmd_prim prints them. Each brick declares its own in the file
# that defines them, appended to PRIM_NAMES (and PRIM_IDEMPOTENT for those that may run twice) when bin/omac sources
# it: the router finds the function by its name.

PRIM_NAMES=""
PRIM_IDEMPOTENT=""

prim_refuse() { PRIM_ERROR="$1"; return 2; }

prim_fail() { PRIM_ERROR=$(printf '%s' "$1" | grep -v '^[[:space:]]*$' | head -n 1 | sed -E 's/^[X✗][[:space:]]+//'); PRIM_ERROR="${PRIM_ERROR:-$2}"; return 1; }

prim_done() { PRIM_RESULT="$1"; return 0; }

# FN ARGS… with its stdout on stderr, the primitive's stdout closed rather than saved: a `FN >&2` would leave bash's saved
# copy of it to a process FN starts in the background (a review, a QA, checks, an agent), and the Core, reading it to
# the end, would wait for that process and stop it at its timeout (#1419).
prim_on_stderr() { ( exec 1>&2; "$@" ); }

# omac prim NAME ARGS… | omac prim --list
cmd_prim() {
  local name="${1:-}" fn rc
  if [ "$name" = --list ]; then
    for fn in $PRIM_NAMES; do
      case " $PRIM_IDEMPOTENT " in *" $fn "*) printf '%s\tidempotent\n' "$fn" ;; *) printf '%s\tonce\n' "$fn" ;; esac
    done
    return 0
  fi
  case " $PRIM_NAMES " in
    *" $name "*) ;;
    *) jq -nc --arg e "no primitive ${name:-?}: omac prim --list" '{ok: false, error: $e}'; return 2 ;;
  esac
  shift
  PRIM_RESULT='{}' PRIM_ERROR=""
  fn="prim_${name//-/_}"
  "$fn" "$@"; rc=$?
  if [ "$rc" -eq 0 ]; then
    case "$PRIM_RESULT" in
      *$'\n'*|'') printf '%s' "$PRIM_RESULT" | jq -c '{ok: true, result: .}' ;;
      *) printf '{"ok":true,"result":%s}\n' "$PRIM_RESULT" ;;
    esac
  else jq -nc --arg e "${PRIM_ERROR:-failed}" '{ok: false, error: $e}'; fi
  return "$rc"
}
