# shellcheck shell=bash
# omac — `omac budget`: wait for enough quota before a task starts. Sourced by bin/omac.

budget_dir() { local d; d="$(project_state budget)"; [ -d "$d/held" ] || mkdir -p "$d/held"; printf '%s' "$d"; }
budget_key() { printf '%s-%s' "$(state_slug "$1")" "$2"; }
budget_file() { printf '%s/%s.json' "$(budget_dir)" "$(budget_key "$1" "$2")"; }
budget_held_file() { printf '%s/held/%s.tsv' "$(budget_dir)" "$(budget_key "$1" "$2")"; }
budget_history_file() { project_state budget-history.tsv; }

budget_locked() {
  local lock rc=0; lock="$(budget_dir)/lock"
  [ "${OMAC_BUDGET_LOCKED:-}" != 1 ] || { "$@"; return; }
  lock_take "$lock" 30 || { echo "The budget gate is busy, try again"; return 1; }
  local OMAC_BUDGET_LOCKED=1
  "$@" || rc=$?
  lock_drop "$lock"
  return "$rc"
}

budget_task() { jq -c 'objects' "$(budget_file "$1" "$2")" 2>/dev/null || echo '{}'; }

# budget_update ROOT NUMBER FILTER [JQ ARGS…]: the task's file through a jq filter.
budget_update() { budget_locked budget_update_locked "$@"; }

budget_update_locked() {
  local root="$1" number="$2" filter="$3" file tmp; shift 3
  file=$(budget_file "$root" "$number")
  tmp=$(tmp_beside "$file") || return 1
  if { cat "$file" 2>/dev/null || echo '{}'; } | jq -c "$@" "$filter" > "$tmp" && [ -s "$tmp" ]; then mv "$tmp" "$file"
  else rm -f "$tmp"; return 1; fi
}

budget_wait_set() { budget_update "$1" "$2" '.wait = ($on == "on") | .allow = false' --arg on "$3"; }

budget_wait_on() {
  local file; file=$(budget_file "$1" "$2")
  [ -f "$file" ] || return 1
  jq -e 'objects' "$file" >/dev/null 2>&1 || return 0
  [ "$(budget_task "$1" "$2" | jq -r '.wait // false')" = true ]
}

# The agent a Start on this project would use, as the queue's block checks it.
budget_agent() {
  local agent
  agent=$(agent_project_load "$1" >/dev/null 2>&1; OMAC_BOARD=1 OMAC_START_AGENT= PROJECT_AGENT_TEMPLATE=plan-code project_agent_pick 2>/dev/null)
  printf '%s' "$agent"
}

budget_account() {
  case "$2" in
    claude) claude_account_id "$(project_claude_dir "$1")" ;;
    *) printf '%s' "$2" ;;
  esac
}

budget_record() {
  usage_records | jq -c --arg id "$1" 'select(.id == $id)' | head -1 | awk 'NF { print; found = 1 } END { if (!found) print "null" }'
}

# task_resources_ask PATH [AGENT]: the `resources` line for the task of worktree PATH, its agent (default the one
# recorded for PATH) counted from now, between two blank lines.
task_resources_ask() {
  local PROJECT_PATH="$1" agent="${2:-}"
  [ -n "$agent" ] || agent=$(project_kv_get project-agent claude)
  printf '\n%s\n' "$(task_resources_text "$(project_root_of "$1")" "$agent" "$(project_kv_get start-at)" "$(date +%s)")"
}

# task_resources_text ROOT AGENT START NOW: the `resources` line of a task's brief (#1701), at its start and its
# resume: the minutes since START (ISO UTC, the task's start-at; empty: 0) and, per window of the
# agent's account as `omac budget` reads it, the percent used and when it resets, all counted from NOW (epoch).
task_resources_text() {
  local root="$1" agent="$2" start="$3" now="$4" elapsed quota
  elapsed=$(jq -nr --arg start "$start" --argjson now "$now" '
    ($start | try fromdateiso8601 catch null) as $at
    | if $at == null or $now < $at then 0 else ($now - $at) / 60 | floor end')
  quota=$(budget_record "$(budget_account "$root" "$agent")" | jq -r --argjson now "$now" '
    def left: if . >= 3600 then "\(. / 3600 | floor) h \(. % 3600 / 60 | floor) min" else "\(. / 60 | floor) min" end;
    [(.limits // [])[] | select(.percent | type == "number")
      | ((.resetsAt // "") | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | try fromdateiso8601 catch null) as $reset
      | "\(.label) \(.percent * 100 | round) % used" + (if $reset != null and $reset > $now then ", reset in \($reset - $now | left)" else "" end)]
    | if length == 0 then "unknown" else join("; ") end' 2>/dev/null)
  prompt_render resources "elapsed=$elapsed" "quota=${quota:-unknown}"
}

# A hash of what task NUMBER of ROOT asks (OMAC_HOOKS_TASK_TEXT: its title and its version): it changes when the task does.
budget_title_hash() {
  hooks_run OMAC_HOOKS_TASK_TEXT "$1" "$2" | cksum | cut -d' ' -f1
}

budget_min_samples() { printf 3; }

# What finished tasks measured for the account: per window kind, the quota points per million
# tokens (hors cache) of each sample alone on its account, the lowest, the highest and how many.
budget_models() {
  case "$1" in
    claude) if [ "$2" = code ]; then modes_claude_model code; else printf '%s,%s' "$(modes_claude_model planner)" "$(modes_claude_model coder)"; fi ;;
  esac
}

budget_calibration() {
  [ -r "$(budget_history_file)" ] || { echo '{}'; return 0; }
  jq -Rsc --arg account "$1" --arg model "$2" --arg mode "$3" '
    split("\n")[1:] | map(select(length > 0) | split("\t") | {account: .[1], kind: .[2], tokens: (.[3] | tonumber), points: (.[4] | tonumber), alone: .[5], model: (.[6] // ""), mode: (.[7] // "")})
    | map(select(.account == $account and $model != "" and .model == $model and .mode == $mode and .alone == "1" and .tokens > 0 and .points > 0 and (.kind == "session" or .kind == "weekly")))
    | group_by(.kind) | map({key: .[0].kind, value: (map(.points / (.tokens / 1000000)) | {lowPerMtok: min, highPerMtok: max, n: length})}) | from_entries' \
    "$(budget_history_file)" 2>/dev/null
}

# The other tasks on the account, as the gate must count them: their estimate's upper bound
# reserved at admission and the percents the windows stood at then, or nulls for a task running
# with no admission.
budget_others() {
  local root="$1" number="$2" account="$3" row_root row_issue row_agent provider reserved_account file
  {
    awk -F'\t' 'NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
      $c["agent"] != "-" && (!("agent_status" in c) || $c["agent_status"] == "working" || $c["agent_status"] == "tool" || ($c["main"] != "1" && $c["report"] != "done" && $c["report"] != "needs_review")) { print $c["root"] "\t" $c["issue"] "\t" $c["agent"] }' <(state_rows tasks) 2>/dev/null
    for file in "$(budget_dir)"/*.json; do
      [ -f "$file" ] || continue
      jq -r 'select((.admission // null) != null and (.admission.closed // null) == null )
        | [.admission.root, .admission.number, .admission.agent] | join("\t")' "$file" 2>/dev/null
    done
  } | LC_ALL=C sort -t $'\t' -k1,1 -k2,2 -u | while IFS=$'\t' read -r row_root row_issue row_agent; do
    { [ "$row_root" = "$root" ] && [ "$row_issue" = "$number" ]; } && continue
    case "$row_agent" in claude) provider="$row_agent" ;;
      *) provider=$(tmx show-options -qv -t "=$row_agent:" @omac_agent 2>/dev/null) ;;
    esac
    reserved_account=$(budget_task "$row_root" "$row_issue" | jq -r '.admission.account // empty')
    if [ -n "$reserved_account" ]; then [ "$reserved_account" = "$account" ] || continue
    else [ -z "$provider" ] || [ "$(budget_account "$row_root" "$provider")" = "$account" ] || continue; fi
    budget_task "$row_root" "$row_issue" | jq -c --arg root "$row_root" --arg number "$row_issue" '{root: $root, number: $number, high: (.admission.reserve // null), percentAt: (.admission.percentAt // null)}' 2>/dev/null \
      || printf '{"root":"%s","number":"%s","high":null,"percentAt":null}\n' "$row_root" "$row_issue"
  done | jq -sc '.'
}

# budget_eval ROOT NUMBER [AGENT [MODE]]: the verdict, one JSON object (see packages/agents/core/budget.ts).
budget_eval() {
  local root="$1" number="$2" agent="${3:-}" mode="${4:-}" account now
  [ -n "$agent" ] || agent=$(budget_agent "$root")
  [ -n "$mode" ] || mode=$(mode_get "$agent")
  account="${OMAC_START_ACCOUNT_ID:-$(budget_account "$root" "$agent")}"
  now=$(date +%s)
  jq -nc \
    --argjson task "$(budget_task "$root" "$number")" \
    --argjson record "$(budget_record "$account")" \
    --argjson others "$(budget_others "$root" "$number" "$account")" \
    --argjson calib "$(budget_calibration "$account" "$(budget_models "$agent" "$mode")" "$mode")" \
    --argjson cfg "$(jq -nc --argjson now "$now" --arg account "$account" --arg agent "$agent" --arg mode "$mode" --arg model "$(budget_models "$agent" "$mode")" \
      --arg titleHash "$(budget_title_hash "$root" "$number")" --arg maxUncertainty medium \
      --arg stop "${OMAC_USAGE_STOP:-95}" --arg preview "${OMAC_BUDGET_PREVIEW:-}" --arg maxAge 900 --arg margin 0 --argjson minSamples "$(budget_min_samples)" \
      '{now: $now, account: $account, agent: $agent, mode: $mode, model: $model, titleHash: $titleHash, maxUncertainty: $maxUncertainty,
        preview: ($preview == "1"), stop: (($stop | tonumber?) // 95), maxAge: (($maxAge | tonumber?) // 900), margin: (($margin | tonumber?) // 0), minSamples: $minSamples}')" \
    '{task: $task, record: $record, others: $others, calib: $calib, cfg: $cfg}' | core_node budget.ts
}

budget_reason() {
  local verdict="$1" state key
  state=$(jq -r '.state' <<< "$verdict")
  local -a vars=()
  while IFS= read -r key; do vars+=("$key"); done < <(jq -r '.vars | to_entries[] | "\(.key)=\(.value)"' <<< "$verdict")
  if [ "$state" = insufficient ] && [ -z "$(jq -r '.vars.when' <<< "$verdict")" ]; then state=insufficient_undated; fi
  omac_text "budget.state.$state" ${vars[@]+"${vars[@]}"}
}

# The estimate's upper bound per window kind, and the percents the windows stand at: what the
# admission of a task reserves, and what later tells how much it consumed.
budget_admission_json() {
  jq -c --arg root "$2" --arg number "$3" --arg agent "$4" --argjson now "$(date +%s)" '
    {at: $now, root: $root, number: $number, agent: $agent, account: .account, estimate: .estimate,
     reserve: (.windows | map(select(.high != null) | {key: .kind, value: .high}) | from_entries),
     percentAt: (.windows | map({key: .kind, value: .percent}) | from_entries),
     resetsAt: (.windows | map({key: .kind, value: .resets}) | from_entries),
     alone: ((.others | length) == 0)}' <<< "$1"
}

# budget_gate ROOT NUMBER AGENT MODE: whether the Start may go on. Nothing without the option.
# Allowed, it records the admission (the reservation the next task counts); held, it keeps the
# Start's fields, says why, and fails.
budget_gate() {
  budget_wait_on "$1" "$2" || return 0
  budget_locked budget_gate_locked "$@"
}

budget_gate_locked() {
  local root="$1" number="$2" agent="${3:-}" mode="${4:-}" verdict state reason admission other_root other_number
  [ -n "$agent" ] || agent=$(budget_agent "$root")
  if ! verdict=$(budget_eval "$root" "$number" "$agent" "$mode"); then
    budget_hold "$root" "$number" unreadable "$(omac_text budget.unreadable)"
    echo "Held #$number: $(omac_text budget.unreadable)"
    return 1
  fi
  state=$(jq -r '.state' <<< "$verdict")
  case "$state" in
    ok|allowed)
      admission=$(budget_admission_json "$verdict" "$root" "$number" "$agent")
      budget_update "$root" "$number" '.admission = $admission | .held = false | .allow = false' --argjson admission "$admission" || return 1
      jq -r '.others[] | [.root, .number] | @tsv' <<< "$verdict" | while IFS=$'\t' read -r other_root other_number; do
        budget_update "$other_root" "$other_number" 'if (.admission // null) != null then .admission.overlap = true else . end'
      done
      return 0 ;;
  esac
  reason=$(budget_reason "$verdict")
  budget_hold "$root" "$number" "$state" "$reason"
  echo "Held #$number: $reason"
  return 1
}

# The Start's fields as the board gave them, kept to replay.
budget_hold() {
  local root="$1" number="$2" state="$3" reason="$4" file already change="${OMAC_START_CHANGE:-}"
  file=$(budget_held_file "$root" "$number")
  if [ -n "$change" ] && [ -f "$change" ]; then [ "$change" = "$file.change" ] || cp "$change" "$file.change"; change="$file.change"; else rm -f "$file.change"; change=""; fi
  [ "${OMAC_BUDGET_LOOP:-}" = 1 ] || printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$root" "$number" "${OMAC_START_ENV:--}" "${OMAC_START_AGENT:--}" "${OMAC_START_BASE:--}" \
    "${OMAC_START_MODE:--}" - "${OMAC_START_AUTO:--}" "${change:--}" "${OMAC_START_HANDOFF:--}" "${OMAC_START_STACK:--}" "${OMAC_START_EFFORT:--}" "${OMAC_START_MODEL:--}" > "$file"
  already=$(budget_task "$root" "$number" | jq -r --arg state "$state" 'if .held == true and .state == $state then "same" else "" end')
  budget_update "$root" "$number" '.held = true | .state = $state | .reason = $reason | .root = $root | .number = $number' \
    --arg state "$state" --arg reason "$reason" --arg root "$root" --arg number "$number"
  [ -n "$already" ] && return 0
  notify "OMAC" "$(basename "$root") #$number: $reason" "" blocked
}

# The held Start dropped: the task started another way, or you chose to start without waiting.
budget_unhold() {
  rm -f "$(budget_held_file "$1" "$2")" "$(budget_held_file "$1" "$2").change"
  budget_update "$1" "$2" '.held = false' 2>/dev/null
  return 0
}

# One held Start, claimed by renaming its file so that two passes never start it twice, put back
# when the gate still holds it or the start did not happen. The product says whether the task started already
# (OMAC_HOOKS_TASK_STARTED ROOT NUMBER: its checkout) and starts it (OMAC_HOOKS_TASK_START ROOT NUMBER FIELDS…, the held row's).
budget_held_replay() {
  local file="$1" claimed root number env agent base mode chrome auto change handoff stack effort model verdict state
  claimed="$file"
  [ -f "$file" ] || return 0
  IFS=$'\t' read -r root number env agent base mode chrome auto change handoff stack effort model < "$claimed"
  if ! budget_wait_on "$root" "$number" || [ -n "$(hooks_first OMAC_HOOKS_TASK_STARTED "$root" "$number")" ]; then
    rm -f "$claimed" "$file.change"; budget_update "$root" "$number" '.held = false'; return 0
  fi
  [ "$agent" = - ] && agent=""; [ "$mode" = - ] && mode=""
  if ! verdict=$(budget_eval "$root" "$number" "$agent" "$mode"); then
    budget_hold "$root" "$number" unreadable "$(omac_text budget.unreadable)"
    echo "Held #$number: $(omac_text budget.unreadable)"
    return 1
  fi
  state=$(jq -r '.state' <<< "$verdict")
  case "$state" in
    ok|allowed) ;;
    *)
      budget_update "$root" "$number" '.state = $state | .reason = $reason' --arg state "$state" --arg reason "$(budget_reason "$verdict")"
      return 0 ;;
  esac
  [ "$handoff" = - ] && handoff=""
  ( hooks_run OMAC_HOOKS_TASK_START "$root" "$number" "$env" "$agent" "$base" "$mode" "$chrome" "$auto" "$change" "$handoff" "$stack" "$effort" "$model" ) >/dev/null 2>&1
  if [ -n "$(hooks_first OMAC_HOOKS_TASK_STARTED "$root" "$number")" ]; then rm -f "$file" "$file.change"; fi
}

budget_tick() {
  local lock; lock="$(budget_dir)/tick.lock"
  lock_take "$lock" 0 || return 0
  budget_tick_locked
  lock_drop "$lock"
}

budget_tick_locked() {
  local file root number
  for file in "$(budget_dir)"/*.json; do
    [ -f "$file" ] && jq -r 'select((.admission // null) != null and (.admission.closed // null) == null) | [.admission.root, .admission.number] | @tsv' "$file" 2>/dev/null
  done | while IFS=$'\t' read -r root number; do
    budget_locked budget_reconcile_task "$root" "$number"
  done
  for file in "$(budget_dir)"/held/*.tsv; do
    [ -f "$file" ] && budget_held_replay "$file"
  done
  return 0
}

budget_reconcile_task() {
  budget_note_path "$1" "$2"
  budget_reconcile_due "$1" "$2" && budget_reconcile "$1" "$2"
  return 0
}

budget_row_field() {
  awk -F'\t' -v root="$1" -v number="$2" -v field="$3" '
    NR == 1 { for (i = 1; i <= NF; i++) c[$i] = i; next }
    $c["root"] == root && $c["issue"] == number && $c["main"] != "1" { print $c[field]; exit }' <(state_rows tasks) 2>/dev/null
}

budget_note_path() {
  local path; path=$(budget_row_field "$1" "$2" path)
  [ -n "$path" ] && [ "$path" != - ] || return 0
  [ "$(budget_task "$1" "$2" | jq -r '.admission.path // ""')" != "$path" ] || return 0
  budget_update "$1" "$2" 'if (.admission // null) != null and (.admission.closed // null) == null then .admission.path = $path else . end' --arg path "$path"
}

# An admitted task whose agent is gone, five minutes after its admission, not reconciled yet.
budget_reconcile_due() {
  local agent now at status report
  now=$(date +%s)
  at=$(budget_task "$1" "$2" | jq -r 'select((.admission // null) != null and (.admission.closed // null) == null) | .admission.at // empty')
  [ -n "$at" ] && [ $((now - at)) -ge 300 ] || return 1
  agent=$(budget_row_field "$1" "$2" agent)
  [ -z "$agent" ] || [ "$agent" = - ] && return 0
  status=$(budget_row_field "$1" "$2" agent_status)
  report=$(budget_row_field "$1" "$2" report)
  case "$status:$report" in done:done|done:needs_review|idle:done|idle:needs_review) return 0 ;; esac
  return 1
}

# What the transcripts of the worktree $1 in Claude's folder $2 (empty: the default) say the
# task consumed: the tokens by type, each call counted once.
budget_observed() {
  local projects; projects="$(claude_home "$2")/projects"
  [ -n "$1" ] && [ -d "$projects" ] || { echo null; return 0; }
  usage_claude_lines "$2" \
    | jq -nR --arg path "$1" --argjson since "$3" '
        [inputs | fromjson? | objects
          | select(.type == "assistant" and (.message.usage | type) == "object" and (.cwd | type) == "string" and (.cwd == $path or (.cwd | startswith($path + "/"))))
          | select((.timestamp | strings | sub("\\.[0-9]+"; "") | fromdateiso8601?) >= $since)
          | {id: (.message.id // .uuid), model: (.message.model // "?"), usage: .message.usage}]
        | group_by(.id) | map(max_by(.usage.output_tokens // 0))
        | if length == 0 then null else {models: (map(.model) | unique), costUsd: (if all(.usage.costUsd != null) then map(.usage.costUsd) | add else null end), calls: length, input: (map(.usage.input_tokens // 0) | add), output: (map(.usage.output_tokens // 0) | add),
            cacheRead: (map(.usage.cache_read_input_tokens // 0) | add), cacheWrite: (map(.usage.cache_creation_input_tokens // 0) | add)} end'
}

# The task's estimate beside what it consumed, in its file; the samples that were measured
# alone on their account go to budget-history.tsv. What was not measured stays null and says why.
budget_reconcile() {
  local root="$1" number="$2" task agent account path verdict observed result history
  task=$(budget_task "$root" "$number")
  agent=$(jq -r '.admission.agent' <<< "$task")
  path=$(jq -r '.admission.path // empty' <<< "$task")
  account=$(jq -r '.admission.account // empty' <<< "$task")
  [ -n "$account" ] || account=$(budget_account "$root" "$agent")
  verdict=$(budget_eval "$root" "$number" "$agent" "")
  if [ "$(jq -r '(.ageSeconds // 1000000) > .maxAgeSeconds' <<< "$verdict")" = true ] \
    && [ $(( $(date +%s) - $(jq -r '.admission.at' <<< "$task") )) -lt 3600 ]; then return 0; fi
  observed=null
  if [ "$agent" = claude ]; then observed=$(budget_observed "$path" "$(project_claude_dir "$root")" "$(jq -r '.admission.at' <<< "$task")"); fi
  result=$(jq -c --argjson task "$task" --argjson observed "$observed" --arg agent "$agent" --arg path "$path" --argjson now "$(date +%s)" '
    ($task.admission) as $a
    | .windows as $windows
    | {at: $now, agent: $agent, mode: $task.estimate.assumptions.mode, model: $task.estimate.assumptions.model,
       covered: ($observed != null),
       why: (if $agent != "claude" then "only Claude transcripts are read" elif $path == "" then "the worktree was not seen" elif $observed == null then "no transcript found for the worktree" else "" end),
       tokens: $observed,
       freshTokens: (if $observed == null then null else $observed.input + $observed.output end),
       points: ($windows | map({key: .kind, value: (if .resets == null or .resets != ($a.resetsAt[.kind] // null) or ($a.percentAt[.kind] // null) == null or $now - ($a.at) < 0 then null else ([.percent - $a.percentAt[.kind], 0] | max) end)}) | from_entries),
       reset: ($windows | map({key: .kind, value: (.resets != ($a.resetsAt[.kind] // null))}) | from_entries),
       alone: ($a.alone == true and ($a.overlap // false) != true),
       scopeChanged: (($task.estimate // null) != null and ($task.estimate.titleHash // "") != $titleHash)}
    | . + {withinEstimate: (.points | with_entries(.value as $p | .key as $k | .value = (if $p == null or ($task.estimate.quota[$k] // null) == null then null else ($p >= $task.estimate.quota[$k].low and $p <= $task.estimate.quota[$k].high) end)))}' \
    --arg titleHash "$(budget_title_hash "$root" "$number")" <<< "$verdict")
  budget_update "$root" "$number" '.reconciliation = $result | .admission.closed = $result.at' --argjson result "$result"
  history=$(jq -r --arg account "$account" '
    select(.covered and (.scopeChanged | not) and .alone and .freshTokens != null and .freshTokens > 0 and (.tokens.models | length) == 1 and .tokens.models[0] == .model)
    | .at as $at | .freshTokens as $tokens | .model as $model | .mode as $mode | .points | to_entries[] | select(.value != null and .value > 0)
    | [$at, $account, .key, $tokens, .value, 1, $model, $mode] | @tsv' <<< "$result")
  [ -n "$history" ] || return 0
  [ -f "$(budget_history_file)" ] || printf 'at\taccount\tkind\ttokens\tpoints\talone\tmodel\tmode\n' > "$(budget_history_file)"
  printf '%s\n' "$history" >> "$(budget_history_file)"
}

# budget_loop_blocked ROOT NUMBER: whether a queued loop task must keep waiting for its budget.
budget_loop_blocked() {
  local state
  budget_wait_on "$1" "$2" || return 1
  state=$(budget_eval "$1" "$2" | jq -r '.state')
  case "$state" in ok|allowed|off) return 1 ;; esac
  return 0
}

budget_range() {
  case "$1" in
    *[!0-9.-]*|''|-*|*-|*-*-*) return 1 ;;
  esac
  local low="${1%-*}" high="${1#*-}"
  [ "$low" != "$1" ] || high="$low"
  jq -nc --argjson low "$low" --argjson high "$high" 'select($low <= $high) | {low: $low, high: $high}' 2>/dev/null | grep . || return 1
}

budget_usage() {
  cat >&2 <<'USAGE'
usage: omac budget show [N] [--project PATH] [--json]
       omac budget estimate N [--project PATH] [--session LOW-HIGH] [--weekly LOW-HIGH] [--tokens LOW-HIGH]
                              [--window LABEL LOW-HIGH] [--cost LOW-HIGH] [--agent A] [--model M] [--mode MODE] [--tests T]
                              [--uncertainty low|medium|high] [--source orchestrator|history|manual]
       omac budget wait N on|off [--project PATH]
       omac budget allow N [--project PATH]
       omac budget history
  --session, --weekly: quota points (of that window) the task may use; --tokens: fresh tokens
  (input + output, cache aside), converted to quota only through measured history; --cost: dollars.
USAGE
  return 1
}

budget_project_arg() {
  local path="${1:-.}"
  project_root_of "$(project_realpath "$path")"
}

cmd_budget() {
  local verb="${1:-}" number root="" json="" arg tmp
  [ $# -gt 0 ] && shift
  case "$verb" in
    history) cat "$(budget_history_file)" 2>/dev/null || echo "No measured task yet: nothing calibrates tokens into quota"; return 0 ;;
    show|estimate|wait|allow) ;;
    *) budget_usage; return ;;
  esac
  number="${1:-}"; [ $# -gt 0 ] && shift
  case "$number" in ''|*[!0-9]*) budget_usage; return ;; esac
  local session="" weekly="" windows='{}' tokens="" cost="" agent="" model="" mode="" tests="" uncertainty=medium source=manual setting="" OMAC_BUDGET_PREVIEW=""
  [ "$verb" = wait ] && { setting="${1:-}"; [ $# -gt 0 ] && shift; }
  while [ $# -gt 0 ]; do
    case "$1" in
      --project) root=$(budget_project_arg "${2:-}"); shift ;;
      --json) json=1 ;;
      --preview) OMAC_BUDGET_PREVIEW=1 ;;
      --session) session="${2:-}"; shift ;;
      --weekly) weekly="${2:-}"; shift ;;
      --window)
        [ $# -ge 3 ] || { budget_usage; return 1; }
        tmp=$(budget_range "$3") || { echo "--window: LABEL LOW-HIGH"; return 1; }
        windows=$(jq -c --arg label "$2" --argjson range "$tmp" '.[$label] = $range' <<< "$windows")
        shift 2 ;;
      --tokens) tokens="${2:-}"; shift ;;
      --cost) cost="${2:-}"; shift ;;
      --agent) agent="${2:-}"; shift ;;
      --model) model="${2:-}"; shift ;;
      --mode) mode="${2:-}"; shift ;;
      --tests) tests="${2:-}"; shift ;;
      --uncertainty) uncertainty="${2:-}"; shift ;;
      --source) source="${2:-}"; shift ;;
      *) budget_usage; return ;;
    esac
    shift
  done
  [ -n "$root" ] || root=$(budget_project_arg .)
  case "$verb" in
    show)
      tmp=$(budget_eval "$root" "$number" "$agent" "$mode")
      if [ -n "$json" ]; then printf '%s\n' "$tmp"; else printf '#%s: %s\n' "$number" "$(budget_reason "$tmp")"; fi ;;
    wait)
      case "$setting" in on|off) ;; *) budget_usage; return ;; esac
      budget_wait_set "$root" "$number" "$setting"
      [ "$setting" = on ] || budget_unhold "$root" "$number"
      echo "#$number: $([ "$setting" = on ] && echo "starts only with enough budget" || echo "starts as before")" ;;
    allow)
      budget_update "$root" "$number" '.allow = true'
      echo "#$number: may start whatever the budget check says (the usage limits still hold)" ;;
    estimate)
      case "$uncertainty" in low|medium|high) ;; *) echo "uncertainty: low, medium or high"; return 1 ;; esac
      [ -n "$agent" ] || agent=$(budget_agent "$root")
      [ -n "$mode" ] || mode=$(mode_get "$agent")
      [ -n "$model" ] || model=$(budget_models "$agent" "$mode")
      local quota="$windows" range kind
      for kind in session weekly; do
        case "$kind" in session) arg="$session" ;; *) arg="$weekly" ;; esac
        [ -n "$arg" ] || continue
        range=$(budget_range "$arg") || { echo "--$kind: LOW-HIGH, two numbers"; return 1; }
        quota=$(jq -c --arg kind "$kind" --argjson range "$range" '.[$kind] = $range' <<< "$quota")
      done
      local tokens_json=null cost_json=null
      [ -z "$tokens" ] || tokens_json=$(budget_range "$tokens") || { echo "--tokens: LOW-HIGH, two numbers"; return 1; }
      [ -z "$cost" ] || cost_json=$(budget_range "$cost") || { echo "--cost: LOW-HIGH, two numbers"; return 1; }
      [ "$quota" != '{}' ] || [ "$tokens_json" != null ] || { echo "An estimate needs --session/--weekly, or --tokens"; return 1; }
      budget_update "$root" "$number" '.estimate = {quota: $quota, tokens: $tokens, costUsd: $cost, uncertainty: $uncertainty, source: $source, at: $now, titleHash: $titleHash,
          assumptions: {agent: $agent, model: $model, mode: $mode, tests: $tests}} | .root = $root | .number = $number' \
        --argjson quota "$quota" --argjson tokens "$tokens_json" --argjson cost "$cost_json" --arg uncertainty "$uncertainty" --arg source "$source" \
        --argjson now "$(date +%s)" --arg titleHash "$(budget_title_hash "$root" "$number")" --arg agent "$agent" --arg model "$model" --arg mode "$mode" \
        --arg tests "$tests" --arg root "$root" --arg number "$number"
      echo "#$number: estimate recorded ($source, uncertainty $uncertainty)" ;;
  esac
}
