# shellcheck shell=bash
# omac — `omac usage`: how much of each AI coding subscription is used, for
# the cockpit's agents panel. Sourced by bin/omac.
#
# The records: one JSON file per Claude account in usage_dir, with
# its limits and their reset, its tokens by day and by model. omac reads them
# as they are.
#
# --refresh writes Claude's record itself: its limits from Anthropic's usage
# endpoint, with the sign-in Claude Code keeps (the login keychain on the Mac,
# ~/.claude/.credentials.json on Linux), and the tokens of its transcripts of
# the last seven days. omac watch refreshes it every 5 minutes (usage_tick).
#
# On Linux with Omarchy, its omarchy-agent-usage-update writes the Claude
# records instead, in its own folder, and --refresh runs it. Either way
# there is a collector: `collector` is always true.
#
# The windows that run out: omac watch raises a Needs you card and a
# notification when one passes OMAC_USAGE_WARN (80 %), once per window
# (usage_watch), and the queue starts nothing on an account at OMAC_USAGE_STOP
# (95 %, usage_blocked). No record, no warning.
#
# usage_tick writes where the tokens of the last seven days went, by project and
# by role (a worktree's agent, a checkout's: the orchestrator's), to
# usage-audit.tsv every 5 minutes, and the JSON below carries it as `audit`.
# `omac usage --audit` breaks a window of days down by role, model, token type
# and task (usage_audit_report), and says what it does not count.
#
# Prints one JSON object: {"agents": [record…], "collector": true|false, "audit": [row…]}.

usage_dir() {
  if [ -n "${OMAC_USAGE_DIR:-}" ]; then printf '%s' "$OMAC_USAGE_DIR"
  elif [ -n "$(usage_collector)" ]; then printf '%s/omarchy/agents/usage' "${XDG_STATE_HOME:-$HOME/.local/state}"
  else state_file usage; fi
}

usage_collector() {
  command -v omarchy-agent-usage-update 2>/dev/null && return 0
  local bundled="${OMARCHY_PATH:-/usr/share/omarchy}/bin/omarchy-agent-usage-update"
  [ -x "$bundled" ] && printf '%s\n' "$bundled"
}

# A Claude account's record alone: a file left by an agent omac no longer runs (pi.json) is no account.
usage_records() {
  local dir file
  dir="$(usage_dir)"
  for file in "$dir"/claude.json "$dir"/claude-*.json; do
    [ -r "$file" ] && jq -c 'select(type == "object" and (.id | type) == "string")' "$file" 2>/dev/null
  done
  return 0
}

# Anthropic's usage endpoint's answer for the credentials on stdin. The access
# token goes nowhere but the Authorization header, through curl's stdin: never
# in an argv that ps shows, nor in a file. Fails with 3 when Anthropic refuses the token (401, 403): the account
# cannot start a session, the pool never moves an agent to it (#1605).
usage_claude_probe() {
  local answer code
  answer=$(jq -r '"Authorization: Bearer " + .claudeAiOauth.accessToken' 2>/dev/null \
    | curl -s --max-time 10 -w '\n%{http_code}' -H @- -H "anthropic-beta: oauth-2025-04-20" -H "Accept: application/json" \
      https://api.anthropic.com/api/oauth/usage 2>/dev/null)
  code="${answer##*$'\n'}"
  case "$code" in
    2??) printf '%s' "${answer%$'\n'*}" ;;
    401|403) return 3 ;;
    *) return 1 ;;
  esac
}

# That answer (stdin) as the record's limits: the 5-hour and weekly windows,
# then those a single model draws from. A payload with a value of 1 or more
# speaks in percent; a limit's percent is a share.
usage_claude_limits() {
  jq -c '
    def number: if . == null then null else tostring | sub("%"; "") | tonumber? end;
    (.seven_day_oauth_apps // .seven_day) as $week
    | ([.five_hour.utilization?, $week.utilization?] + [.limits[]? | objects | .percent] | map(number | numbers) | any(. >= 1)) as $percent
    | def share: number | numbers | select(. >= 0) | (if $percent or . > 1 then . / 100 else . end) | [., 1] | min;
      def window: ascii_downcase | if test("month") then "Monthly" elif test("week|day") then "Weekly" elif test("hour|session") then "Session" else "" end;
    [ (.five_hour | objects | {label: "Session (5-hour)", percent: (.utilization | share), resetsAt: (.resets_at // "")}),
      ($week | objects | {label: "Weekly (7-day)", percent: (.utilization | share), resetsAt: (.resets_at // "")}),
      (.limits[]? | objects
        | ((.scope | objects | .model | objects | .display_name // .id) // "" | tostring) as $model | select($model != "")
        | ((.kind // "" | tostring | window) as $window | if $window == "" then $model else $model + " " + $window end) as $title
        | {label: $title, title: $title, percent: (.percent | share), resetsAt: (.resets_at // "")}) ]'
}

# The transcripts' lines of the last seven days that carry usage, of the Claude
# account whose folder is $1 (empty: the default account).
usage_claude_lines() {
  local projects
  projects="$(claude_home "${1:-}")/projects"
  [ -d "$projects" ] || return 0
  find "$projects" -name '*.jsonl' -mmin -10080 -print0 2>/dev/null | xargs -0 grep -h '"usage":' 2>/dev/null
}

# Those lines (stdin) as the record's tokens: each of the seven days ending
# at $1 (now, in seconds) and each model over them, today's prompts and
# sessions. A streamed answer is several lines with one message id: the one
# with the most output tokens counts.
usage_claude_tokens() {
  jq -nRc --argjson now "${1:-$(date +%s)}" '
    [range(6; -1; -1) as $back | $now - $back * 86400 | strflocaltime("%Y-%m-%d")] as $days
    | $days[-1] as $today
    | [inputs | fromjson? | objects
        | select(.type == "assistant" and (.message.usage | type) == "object" and (.timestamp | type) == "string")
        | {id: (.message.id // .uuid), model: (.message.model // "claude"), session: .sessionId,
           day: (.timestamp | sub("\\.[0-9]+"; "") | fromdateiso8601? | strflocaltime("%Y-%m-%d")),
           usage: (.message.usage | {inputTokens: (.input_tokens // 0), outputTokens: (.output_tokens // 0),
             cacheReadInputTokens: (.cache_read_input_tokens // 0), cacheCreationInputTokens: (.cache_creation_input_tokens // 0)})}
        | .total = (.usage | add) | select(.total > 0 and .day >= $days[0])]
    | group_by(.id) | map(max_by(.usage.outputTokens))
    | map(select(.day == $today)) as $todays
    | {recentDays: [$days[] as $day | {date: $day, messageCount: (map(select(.day == $day) | .total) | add // 0)}],
       modelUsage: (group_by(.model) | map({key: .[0].model,
         value: (reduce .[].usage as $usage ({}; reduce ($usage | to_entries[]) as $field (.; .[$field.key] += $field.value)))}) | from_entries),
       todayPrompts: ($todays | length), todaySessions: ($todays | map(.session) | unique | length),
       todayTotalTokens: ($todays | map(.total) | add // 0)}'
}

# Those lines (stdin) of the seven days ending at $1 (now, in seconds), as
# `project<TAB>role<TAB>sessions<TAB>calls<TAB>tokens`, the heaviest first. A
# checkout under a worktrees/ folder is a worktree (its project the folder above
# its branch); any other folder is a checkout, its project the last component of
# the project among $2… (the roots omac knows) that holds it, else the folder
# itself. Tokens are the context each call read plus what it wrote, so a long
# conversation weighs more than its length: the same dedup as above.
usage_claude_audit() {
  local now="$1"; shift
  jq -nRr --argjson now "$now" '
    [range(6; -1; -1) as $back | $now - $back * 86400 | strflocaltime("%Y-%m-%d")][0] as $first
    | $ARGS.positional as $roots
    | [inputs | fromjson? | objects
      | select(.type == "assistant" and (.message.usage | type) == "object" and (.cwd | type) == "string" and (.timestamp | type) == "string")
      | select((.timestamp | sub("\\.[0-9]+"; "") | fromdateiso8601? | strflocaltime("%Y-%m-%d")) >= $first)
      | .cwd as $cwd | ($cwd | split("/")) as $parts
      | ([$roots[] as $r | select($cwd == $r or ($cwd | startswith($r + "/"))) | $r] | max_by(length)) as $root
      | {id: (.message.id // .uuid), session: .sessionId, out: (.message.usage.output_tokens // 0),
         total: (.message.usage | (.input_tokens // 0) + (.output_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)),
         role: (if ($parts | index("worktrees")) then "worktree" else "checkout" end),
         project: (if ($parts | index("worktrees")) then $parts[($parts | index("worktrees")) + 1] else (($root // $cwd) | split("/")[-1]) end)}
      | select(.total > 0)]
    | group_by(.id) | map(max_by(.out))
    | group_by([.project, .role])
    | map({project: .[0].project, role: .[0].role, sessions: (map(.session) | unique | length), calls: length, tokens: (map(.total) | add)})
    | sort_by(-.tokens)[] | [.project, .role, .sessions, .calls, .tokens] | @tsv' --args "$@"
}

# usage_claude_audit's rows with their header, the lines on stdin, $1 now.
usage_audit_table() {
  printf 'project\trole\tsessions\tcalls\ttokens\n'
  usage_claude_audit "$1" $(project_paths | cut -f2)
}

usage_audit_write() { usage_audit_table "$1" | state_write "$(state_file usage-audit.tsv)"; }

usage_audit_json() {
  jq -Rsc 'split("\n")[1:] | map(select(length > 0) | split("\t") | {project: .[0], role: .[1], sessions: (.[2] | tonumber), calls: (.[3] | tonumber), tokens: (.[4] | tonumber)})' \
    "$(state_file usage-audit.tsv)" 2>/dev/null || echo '[]'
}

# The transcripts' lines of every account in files touched in the last $1
# minutes: the calls (they carry usage), the prompts sent as text, and the tools and MCP instructions a session was given.
usage_audit_lines() {
  local id dir projects
  while IFS=$'\t' read -r id dir; do
    projects="$(claude_home "$dir")/projects"
    [ -d "$projects" ] || continue
    find "$projects" -name '*.jsonl' -mmin "-$1" -print0 2>/dev/null \
      | xargs -0 grep -h -e '"usage":' -e '"role":"user","content":"' -e '"deferred_tools_delta"' -e '"mcp_instructions_delta"' 2>/dev/null
  done < <(claude_accounts)
  return 0
}

# The PRs merged in each project omac knows, one JSON line each: the task is
# the issue number its branch starts with. A project gh cannot read prints
# {"project": …, "unknown": true}.
usage_audit_merged() {
  local root project prs
  while read -r root; do
    project="${root##*/}"
    if prs=$(cd "$root" 2>/dev/null && gh pr list --state merged --limit 300 \
      --json headRefName,title,additions,deletions,changedFiles,mergedAt 2>/dev/null); then
      jq -c --arg project "$project" '.[] | (.headRefName | capture("^(?<n>[0-9]+)-")) as $m
        | {project: $project, task: $m.n, title, additions, deletions, files: .changedFiles, mergedAt}' <<< "$prs"
    else
      jq -nc --arg project "$project" '{project: $project, unknown: true}'
    fi
  done < <(project_paths | cut -f2)
}

# The lines on stdin as the audit of the $1 days ending on day $2 (YYYY-MM-DD,
# local), as JSON: by project, role and model (calls, sessions, mean context,
# uncached input, cache writes and reads, output), and by task (its tokens,
# sessions, the prompts a person and omac sent it, its blocked reports, its
# merged PR from usage_audit_merged's lines in file $3). $4… are the project
# roots. A checkout's session is the orchestrator's when one of its prompts is
# the brief; a sub-agent's call counts under its role with /subagent. The first
# prompt of a session is its brief, not a person's. `starts` is the context a
# session's first call already carried (uncached input, cache writes and reads),
# by project and role, and the claude.ai connectors in it (#1139): their tools
# (mcp__claude_ai_*) and the instructions of their servers that the session's
# transcript lists, at 4 characters a token.
usage_audit_report() {
  local days="$1" until="$2" merged="$3"; shift 3
  jq -nRc --argjson n "$days" --arg until "$until" --slurpfile merged "$merged" '
    def day: sub("\\.[0-9]+"; "") | fromdateiso8601? | strflocaltime("%Y-%m-%d");
    def median: sort | if length == 0 then 0 else .[length / 2 | floor] end;
    ("\($until)T12:00:00Z" | fromdateiso8601) as $noon
    | [range($n - 1; -1; -1) as $back | $noon - $back * 86400 | strflocaltime("%Y-%m-%d")] as $days
    | $ARGS.positional as $roots
    | [inputs | fromjson? | objects
        | select((.timestamp | type) == "string" and (.cwd | type) == "string" and (.sessionId | type) == "string")
        | {type, timestamp, cwd, session: .sessionId, sub: (.isSidechain // false), id: (.message.id // .uuid), model: (.message.model // "?"),
           text: (if .type == "user" and (.message.content | type) == "string" then .message.content[0:300] else null end),
           usage: (if .type == "assistant" and (.message.usage | type) == "object" then .message.usage else null end),
           blocked: ([.message.content[]? | select(.type == "tool_use") | .input.command? // "" | select(test("omac report[^\n]*--status blocked"))] | length),
           connector_tools: (if .attachment.type? == "deferred_tools_delta" then [(.attachment.addedNames // [])[] | strings | select(startswith("mcp__claude_ai_"))] | length else 0 end),
           connector_chars: (if .attachment.type? == "deferred_tools_delta" then [(.attachment.addedLines // .attachment.addedNames // [])[] | strings | select(startswith("mcp__claude_ai_")) | length + 1] | add // 0
             elif .attachment.type? == "mcp_instructions_delta" then [(.attachment.addedBlocks // [])[] | strings | select(startswith("## claude.ai ")) | length] | add // 0
             else 0 end)}] as $all
    | ($all | map(select(.text)) | group_by(.session)
        | map({key: .[0].session, value: {orchestrator: any(.[]; .text | test("^## Role: .+.s (orchestrator|companion)")),
            first: (min_by(.timestamp) | .timestamp)}}) | from_entries) as $sessions
    | ($all | map(. + {day: (.timestamp | day)} | select(.day >= $days[0] and .day <= $days[-1])
        | (.cwd | split("/")) as $parts | ($parts | index("worktrees")) as $w
        | if $w then . + {project: $parts[$w + 1], role: "task", task: (($parts[$w + 2] // "" | capture("^(?<n>[0-9]+)-").n) // null)}
          else ([$roots[] as $r | .cwd as $cwd | select($cwd == $r or ($cwd | startswith($r + "/"))) | $r] | max_by(length)) as $root
            | . + {project: (($root // .cwd) | split("/")[-1]), task: null,
                role: (if $sessions[.session].orchestrator then "orchestrator" else "checkout" end)} end)) as $lines
    | ($lines | map(select(.usage)) | group_by(.id)
        | map(max_by(.usage.output_tokens // 0) as $call
          | {project: $call.project, role: ($call.role + (if $call.sub then "/subagent" else "" end)), task: $call.task,
             session: $call.session, sub: $call.sub, model: $call.model,
             uncached: ($call.usage.input_tokens // 0), cache_write: ($call.usage.cache_creation_input_tokens // 0),
             cache_read: ($call.usage.cache_read_input_tokens // 0), output: ($call.usage.output_tokens // 0), cost: ($call.usage.costUsd // 0),
             blocked: (map(.blocked) | add)}
          | .context = .uncached + .cache_write + .cache_read | .tokens = .context + .output)
        | map(select(.tokens > 0))) as $calls
    | ($lines | map(select(.text and .timestamp != $sessions[.session].first)
        | {project, task, role, from: (.text | if startswith("[omac]") then "omac" elif startswith("<") then "meta" else "person" end),
           kind: (.text | sub("^\\[omac\\] *"; "") | gsub("[0-9]+"; "N") | split("\n")[0] | .[0:40])})) as $prompts
    | ($merged | map(select(.unknown | not))) as $prs
    | ($calls | map(select(.task)) | group_by([.project, .task])
        | map(.[0] as $first | ($prs | map(select(.project == $first.project and .task == $first.task)) | first) as $pr
          | ($prompts | map(select(.project == $first.project and .task == $first.task))) as $sent
          | {project: $first.project, task: $first.task, calls: length, sessions: (map(select(.sub | not) | .session) | unique | length),
             tokens: (map(.tokens) | add), costUsd: (map(.cost) | add), opus_calls: (map(select(.model | test("opus"))) | length),
             person_prompts: ($sent | map(select(.from == "person")) | length),
             omac_prompts: ($sent | map(select(.from == "omac")) | group_by(.kind) | map({key: .[0].kind, value: length}) | from_entries),
             blocked: (map(.blocked) | add),
             merged: (((($pr // {}).mergedAt // "") | day) // "" | . >= $days[0] and . <= $days[-1]),
             title: ($pr.title // null), additions: ($pr.additions // null), deletions: ($pr.deletions // null), files: ($pr.files // null)})
        | sort_by(-.tokens)) as $tasks
    | ($tasks | map(select(.merged))) as $done
    | ($lines | map(select(.sub | not)) | group_by(.session)
        | map((map(select(.usage)) | min_by(.timestamp)) as $first | select($first != null)
          | {project: $first.project, role: $first.role,
             context: ($first.usage | (.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)),
             connector_tools: (map(.connector_tools) | add), connector_tokens: (map(.connector_chars) | add / 4 | floor)})
        | group_by([.project, .role])
        | map({project: .[0].project, role: .[0].role, sessions: length, start_context_median: (map(.context) | median),
            start_context_max: (map(.context) | max), connector_tools_median: (map(.connector_tools) | median),
            connector_tokens_median: (map(.connector_tokens) | median),
            connector_percent: ((map(.connector_tokens) | add) * 100 / ([map(.context) | add, 1] | max) | floor)})
        | sort_by(.project, .role)) as $starts
    | {window: {from: $days[0], to: $days[-1], days: $n},
       uncovered: ([
         "claude -p calls with --no-session-persistence (routines, OMAC_DRAFT_CMD: issue drafts, setup) leave no transcript",
         "tokens a task spent before the window",
         "prompts typed while an agent works (queued) and prompts with images"]
         + ($merged | map(select(.unknown) | "merged PRs of \(.project): gh could not list them"))),
       roles: ($calls | group_by([.project, .role, .model])
         | map({project: .[0].project, role: .[0].role, model: .[0].model, calls: length, sessions: (map(.session) | unique | length),
             mean_context: (map(.context) | add / length | floor), uncached: (map(.uncached) | add), cache_write: (map(.cache_write) | add),
             cache_read: (map(.cache_read) | add), output: (map(.output) | add), costUsd: (map(.cost) | add), tokens: (map(.tokens) | add)}) | sort_by(-.tokens)),
       tasks: $tasks,
       starts: $starts,
       totals: ($calls | group_by(.project) | map(.[0].project as $p | ($done | map(select(.project == $p))) as $merged_here
         | (map(select(.role | startswith("orchestrator"))) | map(.tokens) | add // 0) as $orchestrator
         | {project: $p, calls: length, costUsd: (map(.cost) | add), tokens: (map(.tokens) | add), orchestrator_tokens: $orchestrator,
            tasks: ($tasks | map(select(.project == $p)) | length), merged_tasks: ($merged_here | length),
            merged_task_tokens_median: ($merged_here | map(.tokens) | median),
            tokens_per_merged_task: (if ($merged_here | length) > 0 then (map(.tokens) | add) / ($merged_here | length) | floor else null end),
            orchestrator_per_merged_task: (if ($merged_here | length) > 0 then $orchestrator / ($merged_here | length) | floor else null end),
            lines_merged: ($merged_here | map((.additions // 0) + (.deletions // 0)) | add // 0),
            person_prompts: ($prompts | map(select(.project == $p and .from == "person")) | length),
            omac_prompts: ($prompts | map(select(.project == $p and .from == "omac")) | length),
            task_sessions_beyond_first: ($tasks | map(select(.project == $p) | .sessions - 1 | if . > 0 then . else 0 end) | add // 0),
            blocked: (map(.blocked) | add)}) | sort_by(-.tokens))}' --args "$@"
}

# The audit as text: its window, what it does not count, then its tables.
usage_audit_text() {
  local audit
  audit=$(cat)
  jq -r '"Window: \(.window.from) to \(.window.to) (\(.window.days) days)", "Not counted:", (.uncovered[] | "  - \(.)")' <<< "$audit"
  printf '\nBy project, role and model\n'
  jq -r '(["project", "role", "model", "calls", "sessions", "mean_ctx", "uncached", "cache_write", "cache_read", "output", "tokens", "cost_usd"] | @tsv),
    (.roles[] | [.project, .role, .model, .calls, .sessions, .mean_context, .uncached, .cache_write, .cache_read, .output, .tokens, .costUsd] | @tsv)' \
    <<< "$audit" | tsv_table
  printf '\nBy project\n'
  jq -r '(["project", "calls", "tokens", "orchestrator", "tasks", "merged", "median/merged", "tokens/merged", "orch/merged", "lines_merged", "person", "omac", "more_sessions", "blocked"] | @tsv),
    (.totals[] | [.project, .calls, .tokens, .orchestrator_tokens, .tasks, .merged_tasks, .merged_task_tokens_median, (.tokens_per_merged_task // "-"),
      (.orchestrator_per_merged_task // "-"), .lines_merged, .person_prompts, .omac_prompts, .task_sessions_beyond_first, .blocked] | @tsv)' \
    <<< "$audit" | tsv_table
  printf '\nStarting context by project and role (first call of each session; connectors: claude.ai tools and instructions, estimated)\n'
  jq -r '(["project", "role", "sessions", "start_median", "start_max", "connector_tools", "connector_tokens", "connector_%"] | @tsv),
    (.starts[] | [.project, .role, .sessions, .start_context_median, .start_context_max, .connector_tools_median, .connector_tokens_median, .connector_percent] | @tsv)' \
    <<< "$audit" | tsv_table
  printf '\nBy task\n'
  jq -r '(["project", "task", "merged", "tokens", "calls", "sessions", "opus_calls", "person", "omac", "blocked", "+/-", "title"] | @tsv),
    (.tasks[] | [.project, "#\(.task)", (if .merged then "yes" else "no" end), .tokens, .calls, .sessions, .opus_calls, .person_prompts,
      (.omac_prompts | add // 0), .blocked, (if .additions then "+\(.additions)/-\(.deletions)" else "-" end), ((.title // "-") | .[0:50])] | @tsv)' \
    <<< "$audit" | tsv_table
}

# `omac usage --audit [--days N] [--until YYYY-MM-DD] [--project NAME] [--json]`.
usage_audit_cmd() {
  local days=7 until json="" project="" merged minutes
  until=$(date +%Y-%m-%d)
  while [ $# -gt 0 ]; do
    case "$1" in
      --days) days="${2:-}"; shift ;;
      --until) until="${2:-}"; shift ;;
      --project) project="${2:-}"; shift ;;
      --json) json=1 ;;
      *) echo "usage: omac usage --audit [--days N] [--until YYYY-MM-DD] [--project NAME] [--json]" >&2; return 1 ;;
    esac
    shift
  done
  case "$days" in ''|0|*[!0-9]*) echo "omac usage --audit: --days takes a number of days" >&2; return 1 ;; esac
  [[ "$until" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "omac usage --audit: --until takes YYYY-MM-DD" >&2; return 1; }
  minutes=$(( ( $(date +%s) - $(jq -n --arg d "$until" '"\($d)T00:00:00Z" | fromdateiso8601') ) / 60 + (days + 1) * 1440 ))
  merged=$(mktemp) || return 1
  usage_audit_merged > "$merged"
  usage_audit_lines "$minutes" | usage_audit_report "$days" "$until" "$merged" $(project_paths | cut -f2) \
    | jq -c --arg p "$project" 'if $p == "" then . else .roles |= map(select(.project == $p)) | .tasks |= map(select(.project == $p)) | .totals |= map(select(.project == $p)) | .starts |= map(select(.project == $p)) end' \
    | if [ -n "$json" ]; then jq .; else usage_audit_text; fi
  rm -f "$merged"
}

# The record of the Claude account $2 whose folder is $3 (empty: the default),
# $1 the previous one: its limits stay when a probe fails. The transcripts'
# lines are on stdin. signinRefused: Anthropic refused its token at this read.
usage_claude_record() {
  local previous="${1:-null}" id="${2:-claude}" dir="${3:-}" credentials now login="" limits="" name="Claude Code" answer refused=false status
  [ "$id" = claude ] || name="Claude Code (${id#claude-})"
  credentials=$(claude_credentials "$dir")
  now=$(date +%s)
  [ -n "$credentials" ] && login=$(printf '%s' "$credentials" | jq -c --argjson now "$now" '.claudeAiOauth | objects | {
    plan: ((.subscriptionType // "" | if . == "" then "" else (.[0:1] | ascii_upcase) + .[1:] end) as $plan
      | ((.rateLimitTier // "" | capture("max_(?<x>[0-9]+x)"; "i") | .x) // "") as $x
      | if $x == "" then $plan elif $plan == "" then "Max " + $x else $plan + " " + $x end),
    token: ((.accessToken // "") != ""),
    lapsed: ((.expiresAt // 0) > 0 and .expiresAt / 1000 <= $now),
    expired: ((.refreshTokenExpiresAt // 0) > 0 and .refreshTokenExpiresAt / 1000 <= $now)}' 2>/dev/null)
  if [ -n "$login" ] && [ "$(printf '%s' "$login" | jq -r '.token and (.lapsed | not)')" = true ]; then
    status=0
    answer=$(printf '%s' "$credentials" | usage_claude_probe) || status=$?
    [ "$status" != 3 ] || refused=true
    [ -z "$answer" ] || limits=$(printf '%s' "$answer" | usage_claude_limits 2>/dev/null)
  fi
  usage_claude_tokens "$now" | jq -c --argjson now "$now" --argjson previous "$previous" --arg id "$id" --arg name "$name" \
    --argjson login "${login:-null}" --argjson fresh "${limits:-[]}" --argjson refused "$refused" '
    ($previous.limits // []) as $kept
    | (if $login == null or ($login.token | not) then {limits: [], status: "Not signed in", help: "Sign in to Claude Code (`claude auth login`) to see its limits."}
       elif $refused then {status: "Sign-in refused", help: "Anthropic refused this account'"'"'s token: run `claude auth login` with its folder to sign in again."}
       elif ($fresh | length) > 0 then {limits: $fresh, live: true, fetched: ($now * 1000)}
       elif $login.lapsed and $login.expired then {status: "Sign-in expired", help: "Start Claude Code, or run `claude auth login`, to sign in again."}
       elif $login.lapsed then {status: "Limits paused", help: "The access token lapsed: start Claude Code to refresh it, no need to sign in again."}
       elif ($kept | length) > 0 then {}
       else {status: "Claude limits unavailable", help: "Anthropic did not answer the usage check. Local stats are still shown."} end) as $state
    | {schemaVersion: 1, id: $id, name: $name, updatedAt: ($now | todate), hasLocalStats: true,
       tierLabel: ($login.plan // ""), usageStatusText: ($state.status // ""), authHelpText: ($state.help // ""),
       limits: ($state.limits // $kept), limitsStale: ($state.live | not),
       limitsFetchedAt: ($state.fetched // $previous.limitsFetchedAt // 0), signinRefused: $refused} + .
    | .ready = ((.limits | length) > 0 or (.recentDays | map(.messageCount) | add) > 0)'
}

usage_claude_write() {
  local id="${1:-claude}" dir="${2:-}" file tmp
  file="$(usage_dir)/$id.json"
  mkdir -p "$(usage_dir)" && tmp=$(tmp_beside "$file") || return 1
  if usage_claude_record "$(jq -c 'objects' "$file" 2>/dev/null)" "$id" "$dir" > "$tmp" && [ -s "$tmp" ]; then mv "$tmp" "$file"
  else rm -f "$tmp"; return 1; fi
}

# Everything omac collects itself, from one read of the transcripts: a Claude
# record per account (unless Omarchy's collector writes them), and the
# audit. The record of an account no project names any more
# goes.
usage_collect() {
  local lines all id dir ids=" " omarchy
  omarchy=$(usage_collector)
  lines=$(mktemp) || return 1
  all=$(mktemp) || { rm -f "$lines"; return 1; }
  while IFS=$'\t' read -r id dir; do
    usage_claude_lines "$dir" > "$lines"
    cat "$lines" >> "$all"
    [ -n "$omarchy" ] || usage_claude_write "$id" "$dir" < "$lines"
    ids="$ids$id "
  done < <(claude_accounts)
  usage_audit_write "$(date +%s)" < "$all"
  rm -f "$lines" "$all"
  [ -z "$omarchy" ] || return 0
  for dir in "$(usage_dir)"/claude-*.json; do
    [ -f "$dir" ] || continue
    id=$(basename "$dir" .json)
    case "$ids" in *" $id "*) ;; *) rm -f "$dir" ;; esac
  done
  return 0
}

# omac watch's pass: usage_collect again every 5 minutes, in the background. The
# stamp goes first, so neither a slow collection nor a watch that restarts sends
# another probe before then.
usage_tick() {
  local stamp now last
  stamp="$(state_file usage.refreshed)"; now=$(date +%s); last=$(cat "$stamp" 2>/dev/null)
  [ $((now - ${last:-0})) -ge 300 ] || return 0
  printf '%s\n' "$now" > "$stamp"
  ( usage_collect >/dev/null 2>&1 ) </dev/null &
}

# The windows at $1 percent or more, one per line: id name label percent
# resetsAt. A record's percents are shares of 1 when all of them are 1 or
# less, percents otherwise: decided per record, never per value.
usage_hot_windows() {
  local threshold="${1:-80}"
  case "$threshold" in ''|*[!0-9]*) threshold=80 ;; esac
  usage_records | jq -r --argjson threshold "$threshold" '
    (.name // .id) as $name | .id as $id
    | ([.limits[]? | objects | .percent | numbers] | (length > 0 and all(. <= 1))) as $share
    | .limits[]? | objects | select((.percent | type) == "number")
    | ((if $share then .percent * 100 else .percent end) | floor) as $percent
    | select($percent >= $threshold)
    | [$id, $name, (.label // .title // "Limit"), $percent, (.resetsAt // .resets_at // "")] | join("\t")' 2>/dev/null
}

# The agents running, as the queue counts them (queue.tsv).
usage_running_agents() {
  awk -F'\t' 'NR > 1 && $1 == "-" && $2 == "-" { print $3; exit }' <(state_rows queue) 2>/dev/null
}

# usage-warnings.tsv: the windows at OMAC_USAGE_WARN or more, with the agents
# running: id name label percent resets running stop (1 at OMAC_USAGE_STOP or more).
usage_warnings_write() {
  local running stop="${OMAC_USAGE_STOP:-95}"; running=$(usage_running_agents)
  case "$stop" in ''|*[!0-9]*) stop=95 ;; esac
  {
    printf 'id\tname\tlabel\tpercent\tresets\trunning\tstop\n'
    usage_hot_windows "${OMAC_USAGE_WARN:-80}" | awk -F'\t' -v OFS='\t' -v running="${running:-0}" -v stop="$stop" '{ print $0, running, ($4 + 0 >= stop ? 1 : 0) }'
  } | state_write "$(state_file usage-warnings.tsv)"
}

# Why the queue starts nothing, from usage-warnings.tsv: the first window at
# OMAC_USAGE_STOP or more. With the project $1 (its root), only its effective
# issue agent counts, and Claude only on its own account. Empty when none.
usage_blocked() {
  local picked agent
  if [ -n "${1:-}" ]; then
    picked=$(pool_pick "$1"); case $? in 0) return 0 ;; 2) pool_blocked_text "${picked#exhausted|}"; echo; return 0 ;; esac
  fi
  [ -r "$(state_file usage-warnings.tsv)" ] || return 0
  [ -n "${1:-}" ] || { usage_blocked_match '*'; return 0; }
  agent=$(agent_project_load "$1"; OMAC_BOARD=1 OMAC_START_AGENT= PROJECT_AGENT_TEMPLATE=plan-code project_agent_pick)
  usage_blocked_match "$agent" "$1"
}

# usage_blocked_match AGENT [ROOT [ACCOUNTS]]: usage_blocked's window for a project of root ROOT whose issue agent is AGENT
# (`*`: any project), its Claude account looked up among ACCOUNTS (claude_accounts' lines) only when a Claude window counts.
usage_blocked_match() {
  local stop="${OMAC_USAGE_STOP:-95}" agent="$1" root="${2:-}" accounts="${3:-}" id name label percent account=""
  case "$stop" in ''|*[!0-9]*) stop=95 ;; esac
  while IFS=$'\t' read -r id name label percent _; do
    [ "$id" = id ] && continue
    [ "${percent:-0}" -ge "$stop" ] || continue
    if [ "$agent" != '*' ]; then
      case "$id" in claude|claude-*)
        [ "$agent" = claude ] || continue
        [ -n "$account" ] || account=$(claude_account_id "$(project_claude_dir "$root")" "$accounts")
        [ "$id" = "$account" ] || continue ;;
        *) [ "$id" = "$agent" ] || continue ;;
      esac
    fi
    omac_text usage.blocked "name=$name" "label=$label" "percent=$percent"; echo
    return 0
  done < "$(state_file usage-warnings.tsv)"
  return 0
}

# usage_blocked for every root on stdin, in one pass: `root<TAB>why`, as usage_blocked ROOT says it. The pools are resolved
# and picked in one call to the Core each, the agents and the Claude accounts read once: the queue asks for all the
# projects on each pass, and one by one took more than a minute with a few dozen of them (#1655).
usage_blocked_roots() {
  local roots root own global="${OMAC_AGENT_POOL:-}" input pools='{}' union ready answers answer agents agent="" accounts="" loaded="" why
  roots=$(grep -v '^$')
  [ -n "$roots" ] || return 0
  # A project has a pool only with its own or the global one (pool_entries): its Claude account alone is none.
  input=$(while IFS= read -r root; do
    own=$(project_pool_text "$root")
    [ -n "${own//[[:space:]]/}" ] || [ -n "${global//[[:space:]]/}" ] || continue
    jq -nc --arg root "$root" --arg project "$own" --arg claudeDir "$(project_declared_claude_dir "$root")" \
      '{root: $root, project: $project, claudeDir: $claudeDir}'
  done <<< "$roots")
  [ -z "$input" ] || pools=$(pool_call resolveAll "$(jq -sc --arg global "$global" '{projects: ., global: $global}' <<< "$input")") || pools='{}'
  answers='{}'
  if [ "$(jq '[.[][]] | length' <<< "$pools")" -gt 0 ]; then
    union=$(jq -c '[.[][] | select(.active)] | unique_by(.id)' <<< "$pools")
    ready=$(pool_ready "$union")
    answers=$(pool_call pickAll "$(pool_input '[]' "$ready" | jq -c --argjson pools "$pools" 'del(.entries) + {pools: $pools}')") || answers='{}'
  fi
  while IFS= read -r root; do
    answer=$(jq -r --arg root "$root" '.[$root] // {} | [.state // "", .resetAt // ""] | @tsv' <<< "$answers")
    why=""
    case "${answer%%$'\t'*}" in
      ok) ;;
      exhausted) why=$(pool_blocked_text "${answer#*$'\t'}") ;;
      *) if [ -r "$(state_file usage-warnings.tsv)" ]; then
           if [ -z "$loaded" ]; then
             loaded=1; agents=$(project_agents)
             [ "$(grep -c . <<< "$agents")" -ne 1 ] || agent="$agents"
             ! grep -q $'^claude[^\t]*\t' "$(state_file usage-warnings.tsv)" || accounts=$(claude_accounts)
           fi
           why=$(usage_blocked_match "${agent:-$(agent_project_load "$root"; OMAC_BOARD=1 OMAC_START_AGENT= PROJECT_AGENT_TEMPLATE=plan-code project_agent_pick)}" "$root" "$accounts")
         fi ;;
    esac
    printf '%s\t%s\n' "$root" "$why"
  done <<< "$roots"
}

# An ISO time ($1: fractional seconds or not, `Z` or `±HH:MM`) in the local zone,
# as `Oct 19 15:20`; the time as it came when date cannot read it.
usage_local_time() {
  local iso="${1%%.*}" zone="" result
  case "$1" in *Z) zone=+0000 ;; *[+-][0-9][0-9]:[0-9][0-9]) zone="${1: -6:3}${1: -2}" ;; esac
  iso="${iso%Z}"; iso="${iso%[+-][0-9][0-9]:[0-9][0-9]}"
  result=$(date -d "$1" '+%b %e %H:%M' 2>/dev/null) \
    || { [ -n "$zone" ] && result=$(date -j -f '%Y-%m-%dT%H:%M:%S%z' "$iso$zone" '+%b %e %H:%M' 2>/dev/null); } \
    || result=""
  printf '%s' "${result:-$1}"
}

# A window's reset ($1, ISO: fractional seconds, `Z` or `±HH:MM`) as its key:
# `@EPOCH` rounded to the nearest 10 minutes, since the collector's reset moves by
# a second or so on every fetch (16:59:59.78, 17:00:00.36…); `~` and the time
# without its seconds when date cannot read it; empty when empty.
usage_window_key() {
  local iso="${1%%.*}" zone="" epoch
  [ -n "$1" ] || return 0
  case "$1" in *Z) zone=+0000 ;; *[+-][0-9][0-9]:[0-9][0-9]) zone="${1: -6:3}${1: -2}" ;; esac
  iso="${iso%Z}"; iso="${iso%[+-][0-9][0-9]:[0-9][0-9]}"
  epoch=$(date -d "$1" +%s 2>/dev/null) \
    || { [ -n "$zone" ] && epoch=$(date -j -f '%Y-%m-%dT%H:%M:%S%z' "$iso$zone" +%s 2>/dev/null); } \
    || epoch=""
  case "$epoch" in
    ''|*[!0-9-]*) iso="${1%%.*}"; iso="${iso%Z}"; case "$iso" in *T*:*:*[+-]*) iso="${iso%[+-]*}" ;; esac
       case "$iso" in *T*:*:*) iso="${iso%:*}" ;; esac
       printf '~%s' "$iso" ;;
    *) printf '@%s' $(( (epoch + 300) / 600 * 600 )) ;;
  esac
}

# usage.warned's lines from before usage_window_key (a raw reset), as their keys.
usage_warned_migrate() {
  local file="$1" line reset
  grep -qv -e '|[@~][^|]*$' -e '|$' -e '^$' "$file" 2>/dev/null || return 0
  while IFS= read -r line; do
    reset="${line##*|}"
    case "$reset" in ''|@*|"~"*) printf '%s\n' "$line" ;; *) printf '%s|%s\n' "${line%|*}" "$(usage_window_key "$reset")" ;; esac
  done < "$file" | awk '!seen[$0]++' > "$file.tmp" && mv "$file.tmp" "$file"
}

# omac watch's pass, every minute: usage-warnings.tsv, and one notification
# per window passing the threshold. A window is named by its reset
# (usage_window_key), so it warns again only once the window has reset.
usage_watch() {
  local stamp now last warned id name label percent resets running key
  stamp="$(state_file usage.watched)"; now=$(date +%s); last=$(cat "$stamp" 2>/dev/null)
  [ $((now - ${last:-0})) -ge 60 ] || return 0
  printf '%s\n' "$now" > "$stamp"
  usage_warnings_write
  warned="$(state_file usage.warned)"
  usage_warned_migrate "$warned"
  while IFS=$'\t' read -r id name label percent resets running _; do
    [ "$id" = id ] && continue
    key="$id|$label|$(usage_window_key "$resets")"; resets=$(omac_text usage.resets_at "time=$(usage_local_time "$resets")")
    grep -qxF "$key" "$warned" 2>/dev/null && continue
    printf '%s\n' "$key" >> "$warned"
    user_card "omac-need@quota|$key" "" "$(omac_text usage.warn.title "name=$name" "label=$label" "percent=$percent")" \
      "$(omac_text card.quota.action)" "$(omac_text card.quota.where)" \
      "$(omac_text usage.warn.body "left=$((100 - percent))" "running=$running" "resets=$resets")"
  done < "$(state_file usage-warnings.tsv)"
  [ -f "$warned" ] && [ "$(wc -l < "$warned")" -gt 200 ] && { tail -100 "$warned" > "$warned.tmp" && mv "$warned.tmp" "$warned"; }
  return 0
}

cmd_usage() {
  local refresh="" collector
  case "${1:-}" in
    --audit) shift; usage_audit_cmd "$@"; return ;;
    --refresh) refresh=1 ;;
    "") ;;
    *) echo "usage: omac usage [--refresh|--audit]" >&2; return 1 ;;
  esac
  collector="$(usage_collector)"
  if [ -n "$refresh" ] && [ -n "$collector" ]; then
    OMARCHY_PATH="${OMARCHY_PATH:-$(dirname "$(dirname "$collector")")}" "$collector" >/dev/null 2>&1
  elif [ -n "$refresh" ]; then
    usage_collect
  fi
  usage_records | jq -sc --argjson collector true \
    --argjson audit "$(usage_audit_json)" \
    '{agents: (map(select(.ready or .hasLocalStats or (.limits | length > 0))) | sort_by(.name)), collector: $collector, audit: $audit}'
}
