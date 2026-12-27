# shellcheck shell=bash
# omac — `omac journal`: everything omac and the Supervisor did without you, in one
# timeline, newest first. Sourced by bin/omac.
#
# omac journal [--since EPOCH] [--project NAME] [--source S] [--origin O] [--json]
# omac journal --trace KEY [--json]   one chronology of a worktree path, `root#pr`, an agent session or an action id,
#                                     with the cause of each transition (packages/base/core/trace.ts)
# One row per event, `ts source project kind summary detail origin` (tab-separated, "-" for an empty
# field; --json: a list of objects with the same names, ts a number), read from:
#   supervise   supervise.tsv (supervise_log): kind is the decision (allow deny ask take release retry escalate)
#   anomaly     the anomalies of omac.db (open, then cleared, issue, ignored) and anomaly-relays.tsv (relayed)
#   sent        sent.tsv: a text omac typed into an agent, kind is the function that sent it
#   pool        pool.tsv (packages/agents/lib/pool.sh): a task moved to the next account of the pool, kind is switch, or stay
#   notify      notify.log: a notification backend that did not answer
#   action      actions.tsv: an action of the cockpit, how long it took to its main result, and to
#               the end of its follow-ups when one ran in the background (action-follows.tsv)
# The project is the one a path belongs to: the folder after `worktrees/`, else the checkout's name.
#
# sent.tsv, written by sess_prompt (the only way omac writes to an agent), no header, at most
# JOURNAL_SENT_MAX lines:
#   epoch session path caller text origin action
#   caller    the first function of the call stack that is not sess_*
#   origin    who typed: cockpit (the server ran the verb), watch (omac watch, the loop, the
#             anomaly relay) or terminal (anything else), from OMAC_ORIGIN; older lines have none
#   text      the first 200 characters, after redact, on one line
#   action    the cockpit's action that sent it (OMAC_ACTION_ID, packages/base/core/timings.ts), - for none
#
# actions.tsv, written by OMAC Core (packages/base/core/timings.ts): started finished id verb key code.
# action-follows.tsv, written here (journal_action_followed): id epoch, one line per
# follow-up of an action that ended in the background, at most JOURNAL_SENT_MAX lines.

JOURNAL_SENT_MAX=2000
JOURNAL_SUMMARY_MAX=120

journal_sent_file() { state_file sent.tsv; }
journal_actions_file() { state_file actions.tsv; }
journal_follows_file() { state_file action-follows.tsv; }

# A follow-up of the cockpit's action OMAC_ACTION_ID ended: the journal measures the
# action up to it. Nothing without an action.
journal_action_followed() {
  local file lines
  [ -n "${OMAC_ACTION_ID:-}" ] || return 0
  file=$(journal_follows_file)
  printf '%s\t%s\n' "$OMAC_ACTION_ID" "$(date +%s)" >> "$file"
  lines=$(wc -l < "$file")
  if [ "$lines" -gt "$JOURNAL_SENT_MAX" ]; then tail -n "$JOURNAL_SENT_MAX" "$file" | state_write "$file"; fi
  return 0
}

# A hook event of an old session was refused (sess_session_current): `epoch agent event session`, at most
# JOURNAL_SENT_MAX lines, so that a status that did not move can be explained (#1012).
journal_stale_event() {
  local file lines
  file=$(state_file stale-events.tsv)
  printf '%s\t%s\t%s\t%s\n' "$(date +%s)" "$1" "$2" "$3" >> "$file"
  lines=$(wc -l < "$file")
  if [ "$lines" -gt "$JOURNAL_SENT_MAX" ]; then tail -n "$JOURNAL_SENT_MAX" "$file" | state_write "$file"; fi
  return 0
}

journal_sent_caller() {
  local index
  for (( index = 1; index < ${#FUNCNAME[@]}; index++ )); do
    case "${FUNCNAME[$index]}" in sess_*|journal_*) continue ;; esac
    printf '%s' "${FUNCNAME[$index]}"
    return 0
  done
  printf 'main'
}

# journal_sent_add SESSION TEXT
journal_sent_add() {
  local session="$1" file lines path text caller
  file=$(journal_sent_file)
  path=$(tmx display-message -p -t "=$session:ia.0" '#{pane_current_path}' 2>/dev/null)
  text=$(printf '%s' "$2" | redact | tr '\t\n\r' '   ' | cut -c1-200)
  caller=$(journal_sent_caller)
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date +%s)" "$session" "${path:--}" "$caller" "${text:--}" "${OMAC_ORIGIN:-terminal}" "${OMAC_ACTION_ID:--}" >> "$file"
  intervention_orchestrator_sent "$session" "$path"
  lines=$(wc -l < "$file")
  if [ "$lines" -gt "$JOURNAL_SENT_MAX" ]; then tail -n "$JOURNAL_SENT_MAX" "$file" | state_write "$file"; fi
  return 0
}

JOURNAL_AWK_COMMON='
function project_of(path,   parts, count) {
  if (path == "" || path == "-") return "-"
  if (match(path, /\/worktrees\/[^\/]+/)) return substr(path, RSTART + 11, RLENGTH - 11)
  count = split(path, parts, "/")
  return parts[count] == "" ? "-" : parts[count]
}
function plain(text) { gsub(/[\t\r\n]/, " ", text); return text == "" ? "-" : text }
function shorten(text) { text = plain(text); return length(text) > max ? substr(text, 1, max - 1) "…" : text }
function emit(ts, source, project, kind, summary, detail, origin) {
  print ts, source, project, plain(kind), shorten(summary), plain(detail), (origin == "" ? "-" : origin)
}'

journal_supervise() {
  supervise_log | awk -F'\t' -v OFS='\t' -v max="$JOURNAL_SUMMARY_MAX" "$JOURNAL_AWK_COMMON"'
    NR == 1 { next }
    {
      what = $5 ($6 != "-" ? " " $6 : "") ($7 != "-" ? ": " $7 : "")
      emit($1, "supervise", project_of($2), $5, what, "rule: " $8 " · task: " ($3 != "-" ? "#" $3 : "-") " · " $4 " · " $7 " · " $2)
    }'
}

journal_anomaly() {
  awk -F'\t' -v OFS='\t' -v max="$JOURNAL_SUMMARY_MAX" "$JOURNAL_AWK_COMMON"'
    $1 == "kind" { next }
    NF >= 8 {
      detail = $7 " · seen " $6 " times"
      emit($4, "anomaly", $3, "open", $1 " " $2, detail)
      status = $8; sub(/:.*/, "", status)
      if (status != "open" && status != "relayed") emit($5, "anomaly", $3, status, $1 " " $2 " → " $8, detail)
    }' <(state_rows anomalies) 2>/dev/null
  awk -F'\t' -v OFS='\t' -v max="$JOURNAL_SUMMARY_MAX" "$JOURNAL_AWK_COMMON"'
    NF >= 5 && $5 == "failed" { emit($1, "anomaly", project_of($2), "relay-failed", "could not be relayed to the orchestrator: " $3 " " $4, $2); next }
    NF >= 4 { emit($1, "anomaly", project_of($2), "relayed", "relayed to the orchestrator: " $3 " " $4, $2) }' "$(anomaly_relays_file)" 2>/dev/null
  return 0
}

journal_sent() {
  awk -F'\t' -v OFS='\t' -v max="$JOURNAL_SUMMARY_MAX" "$JOURNAL_AWK_COMMON"'
    NF >= 5 { emit($1, "sent", project_of($3), $4, $5, $5 " · session: " $2 ($7 != "" && $7 != "-" ? " · action: " $7 : ""), $6) }' "$(journal_sent_file)" 2>/dev/null
  return 0
}

# An action: when its main result came (the row's time), how long it took, and how long until
# its last follow-up ended; the key is the card it acted on (a path, ROOT#N or a root).
journal_actions() {
  awk -F'\t' -v OFS='\t' -v max="$JOURNAL_SUMMARY_MAX" -v follows="$(journal_follows_file)" "$JOURNAL_AWK_COMMON"'
    function seconds(value) { return value < 10 ? sprintf("%.1f s", value) : sprintf("%d s", value + 0.5) }
    BEGIN { while ((getline line < follows) > 0) { split(line, part, "\t"); if (part[2] + 0 > last[part[1]] + 0) last[part[1]] = part[2] } }
    NF >= 6 {
      card = $5; sub(/#.*$/, "", card)
      name = $5; if (name ~ /#/) sub(/^.*#/, "#", name); else sub(/^.*\//, "", name)
      took = "took " seconds($2 - $1) (($3 in last) ? ", follow-ups " seconds(last[$3] - $1) : "")
      emit(int($2), "action", project_of(card), ($6 == 0 ? "done" : "failed"), $4 " " name ": " took, $5 " · action " $3 ", exit " $6, "cockpit")
    }' "$(journal_actions_file)" 2>/dev/null
  return 0
}

journal_notify() {
  perl -MPOSIX=mktime -lne '
    next unless /^(\d+)-(\d+)-(\d+) (\d+):(\d+):(\d+) (\S+) ?(.*)$/;
    my ($epoch, $backend, $error) = (mktime($6, $5, $4, $3, $2 - 1, $1 - 1900), $7, $8);
    $error = "did not answer" if $error eq "";
    $error =~ s/\t/ /g;
    my $summary = "$backend: $error"; $summary = substr($summary, 0, 119) . "…" if length($summary) > 120;
    print join "\t", $epoch, "notify", "-", $backend, $summary, $error, "-";' "$(phone_log)" 2>/dev/null
  return 0
}

# A task moved to the next account of the pool (packages/agents/lib/pool.sh): pool.tsv, `epoch path from to reason`; `to`
# equal to `from`, it stayed for want of a destination (#1605).
journal_pool() {
  awk -F'\t' -v OFS='\t' -v max="$JOURNAL_SUMMARY_MAX" "$JOURNAL_AWK_COMMON"'
    NF >= 5 && $3 == $4 { emit($1, "pool", project_of($2), "stay", "stayed on " $3 ": " $5, $2, "watch"); next }
    NF >= 5 { emit($1, "pool", project_of($2), "switch", "moved from " $3 " to " $4 ": " $5, $2, "watch") }' "$(state_file pool.tsv)" 2>/dev/null
  return 0
}

journal_rows() {
  local since="$1" project="$2" source="$3" origin="$4"
  { journal_supervise; journal_anomaly; journal_sent; journal_actions; journal_notify; journal_pool; } \
    | awk -F'\t' -v since="$since" -v project="$project" -v source="$source" -v origin="$origin" \
      '$1 + 0 >= since + 0 && (project == "" || $3 == project) && (source == "" || $2 == source) && (origin == "" || $7 == origin)' \
    | LC_ALL=C sort -t "$(printf '\t')" -k1,1nr -s
}

journal_json() {
  jq -Rn '[inputs | split("\t") | {ts: (.[0] | tonumber), source: .[1], project: (if .[2] == "-" then "" else .[2] end), kind: .[3], summary: .[4], detail: (if .[5] == "-" then "" else .[5] end), origin: (if .[6] == "-" then "" else .[6] end)}]'
}

# One chronology of a task, a PR, an agent session or an action (packages/base/core/trace.ts, #1012): every transition that
# names KEY, with its cause, and what it leads to: the action, the follow-ups, the held messages.
journal_trace() {
  local key="$1" json="$2"
  if [ "$json" = 1 ]; then core_node trace.ts "$(dirname "$(state_file x)")" "$key" --json
  else core_node trace.ts "$(dirname "$(state_file x)")" "$key"; fi
}

cmd_journal() {
  local since=0 project="" source="" origin="" json=0 trace=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --since) since="${2:-}"; shift ;;
      --project) project="${2:-}"; shift ;;
      --source) source="${2:-}"; shift ;;
      --origin) origin="${2:-}"; shift ;;
      --json) json=1 ;;
      --trace) trace="${2:-}"; shift ;;
      *) echo "Usage: omac journal [--since EPOCH] [--project NAME] [--source supervise|anomaly|sent|action|notify] [--origin cockpit|watch|terminal] [--trace KEY] [--json]" >&2; return 1 ;;
    esac
    shift
  done
  case "$since" in ''|*[!0-9]*) echo "omac journal: --since takes an epoch" >&2; return 1 ;; esac
  if [ -n "$trace" ]; then
    journal_trace "$trace" "$json"
    return
  fi
  if [ "$json" = 1 ]; then journal_rows "$since" "$project" "$source" "$origin" | journal_json
  else journal_rows "$since" "$project" "$source" "$origin"; fi
}
