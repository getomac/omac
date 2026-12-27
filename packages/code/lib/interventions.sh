# shellcheck shell=bash
# omac — What the orchestrator costs: one row per intervention, summed by `omac loop interventions`.
# Sourced by bin/omac.
#
# interventions.tsv in the state dir, no header, at most INTERVENTION_MAX lines:
#   epoch project number reason source input output
#   reason  loop-review qa loop-over user relay-decision other
#           (relay-decision: a decision of the user the companion relayed, written by core/decisions.ts)
#   source  reviewer (the loop's ephemeral review: exact tokens of its turn) or
#           orchestrator (a text typed into its conversation: input is the size of the
#           context its next turn reloads, read in its transcript, output is 0)
#   number  the issue, "-" when none is known

INTERVENTION_MAX=5000

intervention_file() { state_file interventions.tsv; }

# intervention_add PROJECT NUMBER REASON SOURCE INPUT OUTPUT
intervention_add() {
  local file lines
  file=$(intervention_file)
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date +%s)" "$1" "${2:--}" "$3" "$4" "${5:-0}" "${6:-0}" >> "$file"
  lines=$(wc -l < "$file")
  if [ "$lines" -gt "$INTERVENTION_MAX" ]; then tail -n "$INTERVENTION_MAX" "$file" | state_write "$file"; fi
  return 0
}

# intervention_routine PROJECT NAME INPUT OUTPUT: a routine's run (OMAC_HOOKS_ROUTINE_RAN, packages/conversation/lib/routine.sh).
intervention_routine() { intervention_add "$1" - routine "$2" "$3" "$4"; }
OMAC_HOOKS_ROUTINE_RAN="${OMAC_HOOKS_ROUTINE_RAN:-} intervention_routine"

# A text omac typed into session $1 (journal_sent_add): counted when that session is an orchestrator.
intervention_orchestrator_sent() {
  local session="$1" path="$2" reason pin
  orchestrator_marked "$session" || return 0
  reason="${OMAC_INTERVENTION_REASON:-}"
  if [ -z "$reason" ]; then
    case "${OMAC_ORIGIN:-terminal}" in cockpit|terminal) reason=user ;; *) reason=other ;; esac
  fi
  pin=$(cat "$(sess_transcript_file "$session")" 2>/dev/null)
  intervention_add "$(basename "${path:-$session}")" - "$reason" orchestrator "$(transcript_context_tokens "$pin")" 0
}

# intervention_summary [SINCE_EPOCH]: per reason, how many interventions and their tokens.
intervention_summary() {
  local since="${1:-0}" file
  file=$(intervention_file)
  [ -s "$file" ] || { echo "No intervention"; return 0; }
  awk -F'\t' -v since="$since" '
    $1 >= since { n[$4]++; i[$4] += $6; o[$4] += $7; tn++; ti += $6; to += $7 }
    END {
      if (tn == 0) { print "No intervention"; exit }
      print "reason\tinterventions\tinput tokens\toutput tokens"
      fflush()
      for (r in n) print r "\t" n[r] "\t" i[r] "\t" o[r] | "sort"
      close("sort")
      print "total\t" tn "\t" ti "\t" to
    }' "$file" | tsv_table
}

# `omac loop interventions [--days N]`
intervention_report() {
  local since=0
  case "${1:-}" in
    --days) case "${2:-}" in ''|*[!0-9]*) echo "usage: omac loop interventions [--days N]" >&2; return 1 ;; esac
            since=$(( $(date +%s) - $2 * 86400 )) ;;
    '') ;;
    *) echo "usage: omac loop interventions [--days N]" >&2; return 1 ;;
  esac
  intervention_summary "$since"
}
