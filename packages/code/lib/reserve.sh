# shellcheck shell=bash
# omac — `omac reserve`: one reservation of a task, its PR and its worktree for the cockpit's jobs, the CLI and
# the loop (packages/code/core/reserve.ts, omac.db, #1012). Sourced by bin/omac.
#
# omac reserve list                     what is reserved, by whom, for how long
# omac reserve take HOLDER VERB RES…    take RES (wt:PATH, pr:ROOT#N, task:ROOT#N) for HOLDER; exit 3 when held
# omac reserve release HOLDER           give back everything HOLDER holds
#
# A reservation is void when its holder's process is gone (for `omac reserve take`: the shell that ran it) or its time
# (900 s) is up.
# Under a cockpit action (OMAC_ACTION_ID) the Core's job holds the rows already: reserved_run only runs.

RESERVE_TTL=900

reserve_dir() { dirname "$(state_file x)"; }

# reserve_take HOLDER VERB RESOURCE…: 0 taken (also when the state cannot be read: it never blocks), 3 held by
# another, whose holder and verb are printed.
reserve_take() {
  local holder="$1" verb="$2" out rc
  shift 2
  out=$(core_node "$OMAC_HOME/packages/code/core/reserve.ts" take "$(reserve_dir)" "$holder" "$verb" "$RESERVE_TTL" "${RESERVE_PID:-$$}" "$@" 2>/dev/null); rc=$?
  [ "$rc" -eq 3 ] || return 0
  printf '%s\n' "$out"
  return 3
}

reserve_drop() { core_node "$OMAC_HOME/packages/code/core/reserve.ts" release "$(reserve_dir)" "$1" >/dev/null 2>&1; return 0; }

# The resources of the task at PATH: its worktree, and the PR and issue its row names.
reserve_resources_path() {
  awk -F'\t' -v p="$1" 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
    $c["path"] == p { out = "wt:" p; if ($c["pr"] != "-" && $c["pr"] != "") out = out " pr:" $c["root"] "#" $c["pr"]
      if ($c["issue"] != "-" && $c["issue"] != "") out = out " task:" $c["root"] "#" $c["issue"]; print out; found = 1; exit }
    END { if (!found) print "wt:" p }' <(state_rows tasks) 2>/dev/null
}

# The resources of PR N of ROOT: itself, and the worktree and issue of the task whose row names it.
reserve_resources_pr() {
  awk -F'\t' -v r="$1" -v n="$2" 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
    $c["root"] == r && $c["pr"] == n { out = out " wt:" $c["path"]; if ($c["issue"] != "-" && $c["issue"] != "") out = out " task:" r "#" $c["issue"] }
    END { print "pr:" r "#" n out }' <(state_rows tasks) 2>/dev/null
}

# reserved_run VERB "RESOURCES" COMMAND…: COMMAND while RESOURCES are reserved; 3 when another holds one.
reserved_run() {
  local verb="$1" resources="$2" holder owner rc
  shift 2
  if [ -n "${OMAC_ACTION_ID:-}" ] || [ -n "${OMAC_RESERVED:-}" ]; then "$@"; return; fi
  holder="sh-$$-$verb-$RANDOM"
  # shellcheck disable=SC2086
  owner=$(reserve_take "$holder" "$verb" $resources); rc=$?
  if [ "$rc" -eq 3 ]; then
    PRIM_ERROR="busy: already ${owner#*$'\t'}"
    printf '%s\n' "$PRIM_ERROR" >&2
    return 3
  fi
  OMAC_RESERVED=1 "$@"; rc=$?
  reserve_drop "$holder"
  return "$rc"
}

reserved_path() { local verb="$1" path="$2"; shift 2; reserved_run "$verb" "$(reserve_resources_path "$path")" "$@"; }

reserved_pr() { local verb="$1" root="$2" number="$3"; shift 3; reserved_run "$verb" "$(reserve_resources_pr "$root" "$number")" "$@"; }

cmd_reserve() {
  case "${1:-}" in
    list) core_node "$OMAC_HOME/packages/code/core/reserve.ts" list "$(reserve_dir)" ;;
    take) [ $# -ge 4 ] || { echo "Usage: omac reserve take HOLDER VERB RESOURCE…" >&2; return 1; }; shift; RESERVE_PID="$PPID" reserve_take "$@" ;;
    release) [ -n "${2:-}" ] || { echo "Usage: omac reserve release HOLDER" >&2; return 1; }; reserve_drop "$2" ;;
    *) echo "Usage: omac reserve list | take HOLDER VERB RESOURCE… | release HOLDER" >&2; return 1 ;;
  esac
}
