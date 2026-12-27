# shellcheck shell=bash
# omac — what a task shows before it ships: its environment (omac check) and
# its front's pages captured by headless Chrome, for the cockpit's Proof
# section (packages/cockpit/serve/web). Sourced by bin/omac.
#
# Each worktree has a proof directory in omac's state. The agent writes there
# the pages it changed (`pages`, one path per line: /produits/x) and may drop
# PNGs of its own; omac adds its captures (front-N.png, the page in
# front-N.url, on the address the cockpit shows for the front, front_url). proof_report_ask ask tells the agent where it is.

proof_dir_path() { local name="${1#/}"; printf '%s/omac/proof/%s' "${XDG_STATE_HOME:-$HOME/.local/state}" "${name//[\/:]/-}"; }

# A Chrome-family browser's binary, which takes --headless. Under Linux, the system's, else the newest Chromium Playwright
# downloaded (a server with no browser installed, #1511).
proof_chrome() {
  local app dir
  if on_linux; then
    for app in chromium chromium-browser google-chrome google-chrome-stable brave-browser microsoft-edge; do
      command -v "$app" >/dev/null 2>&1 && { command -v "$app"; return 0; }
    done
    for app in $(find "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" -mindepth 3 -maxdepth 3 -path '*/chromium-*/chrome-linux*/chrome' 2>/dev/null | sort -V -r); do
      [ -x "$app" ] && { printf '%s' "$app"; return 0; }
    done
    return 1
  fi
  for app in "${OMAC_BROWSER:-}" "Google Chrome" Chromium "Brave Browser" "Microsoft Edge"; do
    [ -n "$app" ] && is_chromium "$app" || continue
    for dir in /Applications "$HOME/Applications"; do
      [ -x "$dir/$app.app/Contents/MacOS/$app" ] && { printf '%s' "$dir/$app.app/Contents/MacOS/$app"; return 0; }
    done
  done
  return 1
}

# proof_headless CHROME FILE OUT URL SECONDS ARGS…: URL loaded once by headless Chrome with ARGS, which write FILE, its stdout in
# OUT, SECONDS at most. Chrome gets a profile of its own, removed after, and leads its own process group (job control, as setsid
# is not on macOS): once it ends or its time is up, the whole group is killed, and whatever still runs on the profile,
# so that no browser outlives the capture (#1511). Fails when FILE was not written, and says why on stderr.
proof_headless() {
  local chrome="$1" file="$2" out="$3" url="$4" seconds="$5" dir profile chrome_pid watchdog code why monitor=""
  shift 5
  case $- in *m*) monitor=1 ;; esac
  dir=$(agent_browser_tmpdir) || return 1
  profile="$dir/profile"
  set -m
  TMPDIR="$dir" "$chrome" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check \
    --user-data-dir="$profile" --virtual-time-budget=8000 "$@" "$url" >"$out" 2>"$dir/stderr" &
  chrome_pid=$!
  ( sleep "$seconds"; kill -KILL -- "-$chrome_pid" ) >/dev/null 2>&1 &
  watchdog=$!
  disown "$watchdog"
  [ -n "$monitor" ] || set +m
  wait "$chrome_pid" 2>/dev/null
  code=$?
  kill -KILL -- "-$watchdog" "-$chrome_pid" 2>/dev/null
  if [ "$code" = 137 ]; then echo "capture: $url did not load within $seconds s" >&2
  elif [ ! -s "$file" ]; then
    why=$(grep -m 1 FATAL "$dir/stderr" || tail -n 1 "$dir/stderr")
    echo "capture: ${chrome##*/} wrote no image of $url (exit $code)${why:+: $why}" >&2
  fi
  pkill -KILL -f -- "--user-data-dir=$profile" 2>/dev/null
  rm -rf "$dir"
  [ -s "$file" ]
}

# proof_capture CHROME FILE URL WIDTH,HEIGHT SECONDS: a PNG of URL in FILE, the window WIDTH×HEIGHT, SECONDS at most.
proof_capture() { proof_headless "$1" "$2" /dev/null "$3" "$5" --window-size="$4" --screenshot="$2"; }

# proof_dom CHROME FILE URL SECONDS: the DOM of URL once its scripts ran, in FILE.
proof_dom() { proof_headless "$1" "$2" "$2" "$3" "$4" --dump-dom; }

# omac shot URL [--wide] [--phone] [--out DIR] [--seconds N]: the captures of a page to attach to a report (omac report
# --file), wide (1440×900) and phone-sized (390×844), both without --wide nor --phone, in DIR (the current folder), by a
# Chrome used once that proof_capture stops (#1511): an agent never starts a browser itself. The PNGs' paths on stdout.
cmd_shot() {
  local url="" wide="" phone="" out=. seconds=30 chrome stamp size kind file failed=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --wide) wide=1 ;;
      --phone) phone=1 ;;
      --out) out="${2:-}"; shift ;;
      --seconds) seconds="${2:-}"; shift ;;
      -*) url="" ; break ;;
      *) url="$1" ;;
    esac
    shift
  done
  case "$seconds" in ''|*[!0-9]*) url="" ;; esac
  if [ -z "$url" ] || [ -z "$out" ]; then
    echo "usage: omac shot URL [--wide] [--phone] [--out DIR] [--seconds N]   (both sizes without --wide nor --phone)" >&2
    return 2
  fi
  chrome=$(proof_chrome) || { echo "omac shot: no Chrome-family browser" >&2; return 1; }
  [ -n "$wide$phone" ] || { wide=1; phone=1; }
  mkdir -p "$out" || return 1
  stamp=$(date +%Y%m%d-%H%M%S)
  for kind in wide phone; do
    case "$kind" in
      wide) [ -n "$wide" ] || continue; size=1440,900 ;;
      phone) [ -n "$phone" ] || continue; size=390,844 ;;
    esac
    file="$out/shot-$stamp-$kind.png"
    if proof_capture "$chrome" "$file" "$url" "$size" "$seconds"; then printf '%s\n' "$file"; else failed=1; fi
  done
  return "$failed"
}

# board verb `proof PATH [capture]`: omac check's report for the worktree;
# with capture, its front's pages (the project's URL path, then those the
# agent listed, six at most) captured anew, each given page_seconds before its
# Chrome is stopped; then `shot FILE URL` for every PNG of the proof
# directory, newest first.
board_proof() {
  local path="${1%%$'\t'*}" capture="" dir env url p page n=0 chrome file page_seconds=30
  [ "$path" != "$1" ] && capture="${1#*$'\t'}"
  [ -d "$path" ] || { echo "No worktree at $path"; return 1; }
  omac_path
  project_load "$path"
  env=$(project_env_get)
  dir=$(proof_dir "$PROJECT_PATH")
  [ -z "$capture" ] || stack_wake "$PROJECT_PATH"
  check_run "$env"
  check_report "$env"
  url=$(printf '%s' "$CHECK_URLS" | grep -m1 '^http://localhost')
  if [ -n "$url" ] && [ -n "$CHECK_FRONT_URL" ] && [ "$CHECK_FRONT_URL" != "$url" ]; then
    case "$(check_http "$CHECK_FRONT_URL/" "" 10)" in
      000) echo "capture: $CHECK_FRONT_URL is not reachable from this machine, captured on $url" ;;
      *) url="$CHECK_FRONT_URL" ;;
    esac
  fi
  if [ -n "$capture" ]; then
    if [ -z "$url" ]; then echo "capture: no front answers"
    elif ! chrome=$(proof_chrome); then echo "capture: no Chrome-family browser"
    else
      rm -f "$dir"/front-*.png "$dir"/front-*.url
      while IFS= read -r p; do
        case "$p" in http*) page="$p" ;; /*) page="$url$p" ;; *) page="$url/$p" ;; esac
        n=$((n + 1)); file="$dir/front-$n.png"
        proof_capture "$chrome" "$file" "$page" 1440,900 "$page_seconds" 2>&1 && printf '%s\n' "$page" > "$dir/front-$n.url"
      done < <({ printf '%s\n' "${PROJECT_URL_PATH:-/}"; [ -f "$dir/pages" ] && cat "$dir/pages"; } | awk 'NF && !seen[$0]++' | head -6)
    fi
  fi
  # shellcheck disable=SC2012 # names are ours, without newlines
  ls -t "$dir"/*.png 2>/dev/null | while IFS= read -r file; do
    printf 'shot\t%s\t%s\n' "$file" "$(cat "${file%.png}.url" 2>/dev/null)"
  done
  return 0
}

# What a tool call is (a test run, a lint run, or an edit that makes the runs before it stale)
# is defined once, in packages/conversation/core/proofPatterns.json, read here and by its activity.ts.
PROOF_PATTERNS="$OMAC_HOME/packages/conversation/core/proofPatterns.json"

# board verb `proof-summary PATH`: what the worktree shows before it ships,
# without running anything, as one JSON object:
#   runs      the last tests and lint its agent ran, from its transcript:
#             kind (tests, lint), command, ok, stale (code edited since), time
#   missing   what Ship says is missing: "no test run since the last edit"…
#   report    the agent's report.json (omac report), unless it is older than
#             the last thing you asked: it speaks of work that has moved on
#   reports   the reports before that one, oldest first (the last 50 of reports.jsonl,
#             without their pr), for the chat to keep each at its time; only those
#             since the conversation shown began (its first message, or the pin of
#             its agent's transcript when it has none yet): a handoff, a fresh
#             orchestrator or a takeover starts clean, the report of the
#             conversation before it included
#   declared  the tests the report declares, clash when the transcript
#             does not show them passing
board_proof_summary() {
  local path="$1" found report history agent pin pinned=null
  [ -d "$path" ] || { echo "No worktree at $path"; return 1; }
  project_load "$path"
  report="$(proof_dir "$PROJECT_PATH")/report.json"
  [ -f "$report" ] || report=/dev/null
  history="$(proof_dir "$PROJECT_PATH")/reports.jsonl"
  [ -f "$history" ] || history=/dev/null
  agent=$(sess_agent_at "$PROJECT_PATH" 2>/dev/null | cut -f1)
  if [ -n "$agent" ]; then
    pin=$(sess_transcript_file "$agent")
    [ -f "$pin" ] && pinned=$(file_mtime "$pin")
  fi
  found=$(transcript_find "$path")
  { if [ -n "$found" ] && [ -f "${found#*$'\t'}" ]; then transcript_parse "${found#*$'\t'}" "${found%%$'\t'*}" "$path"; else echo '{"messages":[]}'; fi; } \
    | jq -c --slurpfile patterns "$PROOF_PATTERNS" --arg project "${PROJECT_TEST:-}" --argjson pinned "${pinned:-null}" --rawfile report "$report" --rawfile history "$history" '
      $patterns[0] as $p | $p.tests as $tests | $p.lint as $lint | $p.edits as $edits
      | def edit: .role == "tool" and (.proofOpaque == true or ((.text | ascii_downcase) as $name | any($edits[]; . == $name)));
      (.messages // []) as $messages
      | ([$messages[] | select(.role == "user" or .role == "omac")] | last | if . == null then null else (.time // -1e18) end) as $asked
      | [["tests", $tests], ["lint", $lint]
         | . as [$kind, $pattern]
         | ($messages | to_entries | map(select(.value.role == "tool" and (.value | edit | not)
             and (.value.detail // "") != "" and (.value.detail | (test($pattern) or ($kind == "tests" and $project != "" and contains($project)))))) | last) as $hit
         | select($hit != null)
         | {kind: $kind, command: $hit.value.detail, ok: ($hit.value.failed != true),
            stale: ($messages[$hit.key + 1:] | any(edit)), time: $hit.value.time}] as $runs
      | ([$runs[] | select(.kind == "tests")][0]) as $tested
      | ([($messages | map(.time | numbers) | min), $pinned] | map(numbers) | min) as $began
      | ([$report | try fromjson catch null | objects
         | select($asked == null or (.at // 0) >= $asked - 2)
         | select($began == null or (.at // 0) >= $began - 2)][0]) as $said
      | ([$history | split("\n")[] | select(length > 0) | try (fromjson | del(.pr)) catch empty
         | select($began == null or (.at // 0) >= $began - 2)]) as $reported
      | {runs: $runs,
         reports: (if $said == null then $reported[-50:] else $reported[:-1][-50:] end),
         missing: [
           if any($messages[]; .proofOpaque == true) then "code-mode tool results are not individually visible" else empty end,
           if $tested == null then "no test run"
           elif ($tested.ok | not) then "the last test run failed"
           elif $tested.stale then "no test run since the last edit" else empty end,
           ($runs[] | select(.kind == "lint")
             | if (.ok | not) then "the last lint failed" elif .stale then "no lint since the last edit" else empty end)],
         report: $said,
         declared: ([$said.tests | objects | select(.ok != null)
           | {command: (.command // "tests"), ok, clash: (.ok and ($tested == null or ($tested.ok | not)))}][0])}'
}

# omac report — what an agent tells omac when it must: blocked on a question, a secret to
# ask for, or a sentence on where the work stands. Run by the agent from its worktree; writes
# report.json in the worktree's proof directory. It delivers nothing: when the agent stops
# with changes left, omac itself commits them, pushes the branch and
# opens or updates the PR (proof_deliver_request, packages/code/core/deliver.ts). Without a report, omac
# deduces the status: a question asked is blocked, work delivered is needs_review.
#
#   --status done|needs_review|blocked|contract   (done by default)
#   --criteria -          with --status contract (#810): the acceptance criteria as JSON on
#                         stdin, [{"id", "criterion", "how"}], written before the code. A QA
#                         run checks them against the issue: agreed (frozen from then on,
#                         only the QA marks them passed) or amended, and a second amendment
#                         goes to you. Nothing else is reported with it
#   --summary TEXT        one sentence: where the work stands (the commit's message and the
#                         PR's summary when you give no other)
#   --question TEXT       what it asks you, if it asks
#   --option TEXT         one possible answer; repeat it (two or three in general), written
#                         "Short choice: what it entails": the choice in 2 to 5 words, a verb,
#                         clear alone; the detail, one short sentence, optional. The one you
#                         recommend first, "(recommended)" ending its choice. The context goes
#                         in the question. A long option is never refused nor cut
#   --browser             with --status blocked and --question: it needs the user's hand in its
#                         browser (a code they receive, a captcha). The card offers to take
#                         it over, and to go on without
#   --secret KEY [--secret-file FILE]   a value it needs and must never see (a
#                         password, a token): the chat asks you for it masked
#                         and writes KEY=value in FILE (.env by default) of the
#                         worktree; you only get back "KEY set in FILE". FILE
#                         must be one git ignores (refused otherwise), and a
#                         .env* file is never committed. Repeat it; never ask
#                         for such a value in the chat
#   --view FILE           a self-contained HTML page (a chart, a table, a diagram, a
#                         mockup) shown in the chat above the report, sandboxed: inline
#                         styles, scripts and data: images only, nothing loaded from the
#                         network; 2 MB at most. Copied into the proof directory; repeat it
#   --file FILE           a file for the user to download (a CSV, a PDF, a ZIP, an image…): shown
#                         in the chat under the report with a Download button, never rendered
#                         (an HTML page to look at is --view). Documents, archives and images,
#                         25 MB at most; a refused file fails the
#                         command. Copied into the proof directory; repeat it
#   --demo [NAME:]ID[,ID…] the real component, live in the chat (#1642): each ID is a demo of the
#                         design system (its X.demo.tsx, the page /demo#ID of the task's running
#                         front), shown as a variant the user compares and keeps. Kept as the
#                         artifact "Demo NAME" (NAME is the first ID when left out): give it
#                         again to update it in place. A page of your own is the MCP tool
#                         artifact, kind demo
#
# --lesson TEXT: one sentence (300 characters at most) every agent of this project should know from now on, learned from this task.
#   It is only proposed: the user accepts it in the inbox. No client name, no figure, no secret. Repeat it; give none when there is none.
#   It is kept at the task's repo; on a worker it goes to the Core with the report.
#
# --decided TEXT: one choice you made without the user, and why (500 characters at most): the morning recap tells them all in
#   the user's inbox. Repeat it, one choice each.
#
# --thread ID: the thread of the companion's chat that asks (its report tool gives it): the answer goes back there.
# --commit TEXT: the commit's message, one English line (else the summary's first line, the issue's title, "Work on BRANCH").
#
# Deprecated, still accepted and kept (a warning on stderr), to be removed: --pr-title TEXT, --pr-body TEXT|- (the PR's text), --tests CMD
# --tests-ok 1|0, --page PATH, --step TEXT, --next TEXT. omac reads the tests, the pages and
# the commits itself.
cmd_report() {
  local path dir arg key val status=done pairs=() pages=() linked p asked_secret="" secret_files=() criteria="" views=() view files=() file lessons=() lesson_out number decided=() choice_out project demo="" demo_out=""
  path=$(project_checkout_of "$PWD") || { echo "omac report: run it from the worktree"; return 2; }
  while [ $# -gt 0 ]; do
    arg="$1"; shift
    case "$arg" in
      -h|--help) sed -n '/^# omac report/,/^cmd_report/p' "$OMAC_HOME/packages/code/lib/proof.sh" | sed '$d; s/^# \{0,1\}//'; return 0 ;;
      --criteria) [ "${1:-}" = - ] || { echo "omac report: --criteria takes - (the JSON on stdin)"; return 2; }
        shift; criteria=$(cat) ;;
      --view)
        [ $# -gt 0 ] || { echo "omac report: --view needs a value"; return 2; }
        view="$1"; shift
        case "$view" in *.html|*.htm) ;; *) echo "omac report: --view takes an .html file: $view"; return 2 ;; esac
        [ -f "$view" ] || { echo "omac report: no such file: $view"; return 2; }
        [ "$(wc -c < "$view" | tr -d ' ')" -le "2000000" ] || { echo "omac report: $view is over 2000000 bytes"; return 2; }
        views+=("$view") ;;
      --file)
        [ $# -gt 0 ] || { echo "omac report: --file needs a value"; return 2; }
        file="$1"; shift
        proof_file_check "$file" || return 2
        files+=("$file") ;;
      --browser) pairs+=(browser 1) ;;
      --demo)
        [ $# -gt 0 ] || { echo "omac report: --demo needs a value"; return 2; }
        [[ "$1" =~ ^([^:]+:)?[A-Za-z0-9._-]+(,[A-Za-z0-9._-]+)*$ ]] || { echo "omac report: --demo takes [NAME:]ID[,ID…], demo ids of the design system: $1"; return 2; }
        demo="$1"; shift ;;
      --lesson)
        [ $# -gt 0 ] || { echo "omac report: --lesson needs a value"; return 2; }
        lessons+=("$1"); shift ;;
      --decided)
        [ $# -gt 0 ] || { echo "omac report: --decided needs a value"; return 2; }
        decided+=("$1"); shift ;;
      --status|--summary|--question|--option|--secret|--secret-file|--step|--next|--tests|--tests-ok|--page|--pr-title|--pr-body|--commit|--thread)
        [ $# -gt 0 ] || { echo "omac report: $arg needs a value"; return 2; }
        key="${arg#--}"; val="$1"; shift
        case "$key" in pr-title|pr-body|tests|tests-ok|page|step|next) echo "omac report: --$key is deprecated: omac delivers the work when you stop, and reads the tests and the pages itself." >&2 ;; esac
        [ "$key" = pr-body ] && [ "$val" = - ] && val=$(cat)
        if [ "$key" = secret ]; then
          [[ "$val" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "omac report: --secret takes a variable name: $val"; return 2; }
          asked_secret=1
        fi
        if [ "$key" = secret-file ]; then
          [ -n "$asked_secret" ] || { echo "omac report: --secret-file comes after its --secret"; return 2; }
          case "$(basename -- "$val")" in .env*) ;; *) echo "omac report: --secret-file takes a .env* file: $val"; return 2 ;; esac
        fi
        if [ "$key" = status ]; then
          case "$val" in done|blocked|needs_review|contract) status="$val" ;; *) echo "omac report: --status done|blocked|needs_review|contract"; return 2 ;; esac
        else
          pairs+=("$key" "$val")
        fi ;;
      *) echo "omac report: unknown $arg (omac report --help)"; return 2 ;;
    esac
  done
  if [[ " ${pairs[*]-} " = *" browser 1 "* ]] && { [ "$status" != blocked ] || [[ " ${pairs[*]} " != *" question "* ]]; }; then
    echo "omac report: --browser goes with --status blocked and --question"; return 2
  fi
  for ((p = 0; p < ${#pairs[@]}; p += 2)); do
    case "${pairs[p]}" in
      secret) secret_files+=(.env) ;;
      secret-file) secret_files[${#secret_files[@]} - 1]="${pairs[p+1]}" ;;
    esac
  done
  for val in ${secret_files[@]+"${secret_files[@]}"}; do
    val=$(project_conf_env_private "$path" "$val") || { echo "omac report: $val"; return 2; }
  done
  project_load "$(project_realpath "$path")"
  dir=$(proof_dir "$PROJECT_PATH")
  for ((p = 0; p < ${#views[@]}; p++)); do
    view="view-$(date +%s)-$p-$(printf '%s' "$(basename -- "${views[p]}")" | LC_ALL=C tr -c 'A-Za-z0-9._-' '-' | sed 's/^[.-]*//' | cut -c1-80)"
    case "$view" in *.html) ;; *) view="$view.html" ;; esac
    cp -- "${views[p]}" "$dir/$view" || { echo "omac report: could not copy ${views[p]}"; return 1; }
    pairs+=(view "$view")
  done
  for ((p = 0; p < ${#files[@]}; p++)); do
    file="file-$(date +%s)-$p-$(printf '%s' "$(basename -- "${files[p]}")" | LC_ALL=C tr -c 'A-Za-z0-9._-' '-' | sed 's/^[.-]*//' | cut -c1-80)"
    cp -- "${files[p]}" "$dir/$file" || { echo "omac report: could not copy ${files[p]}"; return 1; }
    pairs+=(file "$file" file-name "$(basename -- "${files[p]}")" file-size "$(wc -c < "${files[p]}" | tr -d ' ')" file-type "$(proof_file_type "${files[p]}")")
  done
  project=$(project_of "$PROJECT_ROOT")
  worker_joined || proof_artifacts_put "$project" "$PROJECT_PATH" ${views[@]+"${views[@]}"} ${files[@]+"${files[@]}"}
  if [ -n "$demo" ]; then
    if worker_joined; then
      echo "omac report: --demo is kept by the VPS only: on a worker, send it with the MCP tool artifact, kind demo"
    else
      demo_out=$(proof_demo_put "$project" "$PROJECT_PATH" "$demo") || { echo "omac report: $demo_out"; return 1; }
    fi
  fi
  [ -n "$(batch_doing_item "$path")" ] || proof_contract_guard "$path" "$status" || return 1
  number=""
  [[ "${PROJECT_BRANCH:-}" =~ ^([0-9]+)- ]] && number="${BASH_REMATCH[1]}"
  for val in ${lessons[@]+"${lessons[@]}"}; do
    if worker_joined; then
      lesson_out=$(lessons_check "$PROJECT_ROOT" "$val" agent) || { echo "omac report: ${lesson_out#omac lessons: }"; return 1; }
      pairs+=(lesson "$val")
      echo "Lesson sent to the Core with this report."
      continue
    fi
    lesson_out=$(lessons_propose "$PROJECT_ROOT" "$val" agent "$path" "$number") || { echo "omac report: ${lesson_out#omac lessons: }"; return 1; }
    [ -z "$lesson_out" ] && echo "Lesson already known." || echo "Lesson proposed to the user (#$lesson_out)."
  done
  for val in ${decided[@]+"${decided[@]}"}; do
    choice_out=$(choices_record "$project" "$val" "$path" "$number") || { echo "omac report: ${choice_out}"; return 1; }
  done
  [ ${#decided[@]} -eq 0 ] || echo "Choices kept for the morning recap: ${#decided[@]}."
  [ "$status" != contract ] || { proof_contract "$path" "$dir" "$criteria"; return; }
  pages=()
  for ((p = 0; p < ${#pairs[@]}; p += 2)); do [ "${pairs[p]}" != page ] || pages+=("${pairs[p+1]}"); done
  for ((p = 0; p < ${#pairs[@]}; p += 2)); do
    [ "${pairs[p]}" = summary ] || continue
    linked=$(proof_test_link "${pairs[p+1]}" ${pages[@]+"${pages[@]}"}) && [ -n "$linked" ] || break
    pairs[p+1]=$(jq -r '.summary' <<< "$linked")
    val=$(jq -r '.test.url // empty' <<< "$linked"); [ -z "$val" ] || pairs+=(test-url "$val")
    val=$(jq -r '.test.reason // empty' <<< "$linked"); [ -z "$val" ] || pairs+=(test-reason "$val")
    break
  done
  proof_report_write "$dir" "$status" ${pairs[@]+"${pairs[@]}"} || return 1
  echo "Reported ($status)."
  [ -z "$demo_out" ] || echo "$demo_out"
  # The PR the stop's delivery opens is read from GitHub at its own end; a report moves the card now (a blocked question
  # answered, then done leaves For you), not at the next pass. On a worker, the daemon relays report.json to the Core.
  worker_joined || ( state_tasks "$(sess_agents | sess_signin_mark)" ) >/dev/null 2>&1 < /dev/null &
  return 0
}

# ROOT TASK FILE...: each page or file an omac report hands over, kept as an artifact of the task (core/artifacts.ts,
# #1335): the same name reported again is its next version. The proof folder keeps its copy; a failure here only says so.
proof_artifacts_put() {
  local root="$1" task="$2" file json state
  shift 2
  [ $# -gt 0 ] || return 0
  state=$(state_dir)
  json=$(mktemp "${TMPDIR:-/tmp}/omac-artifact.XXXXXX") || return 0
  for file in "$@"; do
    ARTIFACT_ROOT="$root" ARTIFACT_PATH="$task" ARTIFACT_FILE="$(cd "$(dirname -- "$file")" && pwd)/$(basename -- "$file")" core_node -e '
      const env = process.env;
      process.stdout.write(JSON.stringify({ root: env.ARTIFACT_ROOT, path: env.ARTIFACT_PATH, name: require("node:path").basename(env.ARTIFACT_FILE), file: env.ARTIFACT_FILE }));' > "$json" \
      && core_node artifacts.ts "$state" put "$json" >/dev/null \
      || echo "omac report: $file not kept as an artifact"
  done
  rm -f "$json"
  return 0
}

# ROOT TASK SPEC: the demo an omac report --demo [NAME:]ID[,ID…] hands over, kept as the artifact "Demo NAME" of the task,
# one variant per ID on the page /demo#ID of the task's front (core/demo.ts). Prints `artifact Demo NAME vN (id ID)`, the
# line the chat reads to draw it (artifactText.ts), or why it was refused.
proof_demo_put() {
  local root="$1" task="$2" spec="$3" json out name ids
  ids="${spec#*:}"
  if [[ "$spec" == *:* ]]; then name="${spec%%:*}"; else name="${ids%%,*}"; fi
  json=$(mktemp "${TMPDIR:-/tmp}/omac-demo.XXXXXX") || return 1
  DEMO_ROOT="$root" DEMO_PATH="$task" DEMO_NAME="Demo $name" DEMO_IDS="$ids" core_node -e '
    const env = process.env;
    const content = JSON.stringify({ variants: env.DEMO_IDS.split(",").map((id) => ({ name: id, url: `/demo#${encodeURIComponent(id)}` })) });
    process.stdout.write(JSON.stringify({ root: env.DEMO_ROOT, path: env.DEMO_PATH, name: env.DEMO_NAME, kind: "demo", content }));' > "$json" || { rm -f "$json"; echo "could not describe the demo"; return 1; }
  out=$(core_node artifacts.ts "$(state_dir)" put "$json" 2>&1) || { rm -f "$json"; printf '%s\n' "${out#omac artifact: }"; return 1; }
  rm -f "$json"
  printf 'artifact Demo %s v%s (id %s)\n' "$name" "${out#* }" "${out%% *}"
}

# Summary $1 with its addresses as omac publishes them, and the link to test it (packages/code/core/testLink.ts, #1808),
# as JSON: from the task's Front on this machine (a worker's on its tailnet only), its port, and whether its project
# declares a front at all. $2…: the pages the report names.
proof_test_link() {
  local summary="$1" urls front port declared=1
  shift
  urls=$(front_urls "$PROJECT_PATH" 2>/dev/null)
  port=$(printf '%s' "${urls%%$'\t'*}" | sed -n 's|^http://localhost:\([0-9]*\).*|\1|p')
  front=${urls#*$'\t'}
  if worker_joined; then case "$front" in http://localhost:*) front="" ;; esac; fi
  project_front_declared || declared=0
  printf '%s' "$summary" | core_node testLink.ts "$front" "$port" "$declared" "$(omac_text report.test_unpublished)" "$(omac_text report.test_undeclared)" "$@"
}

# report.json and reports.jsonl of DIR written for STATUS and the KEY VALUE pairs of omac report (what omac itself reports
# when the agent did not: by omac), its pages joined to those omac captures, the card told at once (packages/agents/core/lane.ts, F23).
proof_report_write() {
  local dir="$1" status="$2"
  shift 2
  OMAC_REPORTS_LOG="$dir/reports.jsonl" perl -CSA -MJSON::PP -e '
    my $previous = do { local $/; my $in; open($in, "<:encoding(UTF-8)", shift @ARGV) ? eval { JSON::PP->new->decode(<$in>) } : undef };
    my %r = (at => time, status => shift @ARGV);
    while (@ARGV) {
      my ($k, $v) = splice(@ARGV, 0, 2);
      if ($k eq "option") { push @{$r{options}}, $v }
      elsif ($k eq "browser") { $r{browser} = JSON::PP::true }
      elsif ($k eq "step") { push @{$r{steps}}, $v }
      elsif ($k eq "secret") { push @{$r{secrets}}, {key => $v, file => ".env"} }
      elsif ($k eq "secret-file") { $r{secrets}[-1]{file} = $v }
      elsif ($k eq "page") { push @{$r{pages}}, $v }
      elsif ($k eq "test-url") { $r{test}{url} = $v }
      elsif ($k eq "test-reason") { $r{test}{reason} = $v }
      elsif ($k eq "view") { push @{$r{views}}, $v }
      elsif ($k eq "lesson") { push @{$r{lessons}}, $v }
      elsif ($k eq "file") { push @{$r{files}}, {file => $v} }
      elsif ($k eq "file-name") { $r{files}[-1]{name} = $v }
      elsif ($k eq "file-size") { $r{files}[-1]{size} = $v + 0 }
      elsif ($k eq "file-type") { $r{files}[-1]{type} = $v }
      elsif ($k eq "tests") { $r{tests}{command} = $v }
      elsif ($k eq "tests-ok") { $r{tests}{ok} = $v =~ /^(1|true|yes|ok|pass)/i ? JSON::PP::true : JSON::PP::false }
      elsif ($k eq "pr-title") { $r{pr}{title} = $v }
      elsif ($k eq "pr-body") { $r{pr}{body} = $v }
      else { $r{$k} = $v }
    }
    my $kept = ref $previous eq "HASH" && ref $previous->{pr} eq "HASH" ? $previous->{pr} : undef;
    if ($r{pr}) { $r{pr}{at} = $r{at}; $kept and $r{pr}{$_} //= $kept->{$_} for qw(title body) }
    elsif ($kept) { $r{pr} = {%$kept}; $r{pr}{at} //= $previous->{at} }
    my $json = JSON::PP->new->canonical;
    open(my $log, ">>:encoding(UTF-8)", $ENV{OMAC_REPORTS_LOG}) or die "reports.jsonl: $!";
    print $log $json->encode(\%r), "\n";
    close $log;
    print $json->pretty->encode(\%r);
  ' "$dir/report.json" "$status" "$@" > "$dir/report.json.tmp" && mv "$dir/report.json.tmp" "$dir/report.json" \
    || { echo "omac report: could not write $dir/report.json"; return 1; }
  while [ $# -ge 2 ]; do
    [ "$1" != page ] || grep -qxF -- "$2" "$dir/pages" 2>/dev/null || printf '%s\n' "$2" >> "$dir/pages"
    shift 2
  done
  worker_joined && return 0
  core_node lane.ts report "$(state_dir)" "$PROJECT_PATH" "$dir/report.json" >/dev/null 2>&1 || true
}

# A file given to omac report --file: attached_file_check of the conversation brick, its reason said as omac report's.
proof_file_check() {
  local reason
  reason=$(attached_file_check "$1") || { echo "omac report: $reason"; return 1; }
}

# The MIME type of a file for the chat's attachment, from its extension (octet-stream when unknown).
proof_file_type() {
  case "$(printf '%s' "${1##*.}" | tr 'A-Z' 'a-z')" in
    csv) printf 'text/csv' ;; tsv) printf 'text/tab-separated-values' ;; txt) printf 'text/plain' ;; md) printf 'text/markdown' ;;
    json) printf 'application/json' ;; xml) printf 'application/xml' ;; html|htm) printf 'text/html' ;;
    pdf) printf 'application/pdf' ;; zip) printf 'application/zip' ;; gz) printf 'application/gzip' ;;
    png) printf 'image/png' ;; jpg|jpeg) printf 'image/jpeg' ;; gif) printf 'image/gif' ;; webp) printf 'image/webp' ;; svg) printf 'image/svg+xml' ;;
    xlsx) printf 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ;;
    docx) printf 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ;;
    pptx) printf 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ;;
    ods) printf 'application/vnd.oasis.opendocument.spreadsheet' ;; odt) printf 'application/vnd.oasis.opendocument.text' ;;
    *) printf 'application/octet-stream' ;;
  esac
}

# An agreed acceptance contract (#810) is frozen: acceptance.json edited after the agreement is put back and the report
# refused, except a blocked one, where the agent proposes a change.
proof_contract_guard() {
  local out rc
  out=$(qa_contract_core "$1" guard 2>&1); rc=$?
  [ "$rc" = 1 ] || return 0
  echo "$out"
  [ "$2" = blocked ] && return 0
  echo "Run omac report again."
  return 1
}

# omac report --status contract: the contract written, checked by a QA run, and what comes of it told to the agent.
proof_contract() {
  local path="$1" dir="$2" criteria="$3" out answer outcome words
  [ -n "$criteria" ] || { echo "omac report: --status contract needs --criteria - (the JSON on stdin)"; return 2; }
  out=$(printf '%s' "$criteria" | qa_contract_core "$path" write "$dir/acceptance.json" 2>&1) || { echo "omac report: ${out#omac contract: }"; return 1; }
  answer=$(qa_contract "$path") || { echo "omac report: your contract is kept, but the QA gave no answer: run the same command again."; return 1; }
  outcome="${answer%%$'\n'*}"; words="${answer#*$'\n'}"
  case "$outcome" in
    agreed)
      echo "Contract agreed${words:+: $words}"
      echo "acceptance.json is frozen: start the code. A change is proposed with omac report --status blocked." ;;
    amend)
      echo "The QA amended your contract:"
      printf '%s\n' "$words"
      echo "Fix your list, keep every id, and run omac report --status contract again. A second amendment goes to the user." ;;
    blocked)
      echo "The QA amended your contract a second time: the user decides."
      cmd_report --status blocked --summary "The QA amended the acceptance contract twice" \
        --question "$(printf 'The QA twice found the acceptance contract incomplete or wrong:\n%s\nWhich criteria should the task follow?' "$words")" \
        --option "Follow the QA's amendments" --option "I give other criteria" ;;
    *) echo "omac report: unexpected answer: $outcome"; return 1 ;;
  esac
}

# Refuses the delivery of the work (when the agent stops) while the project's acceptance contract (PROJECT_QA_CONTRACT=1,
# #810) is not agreed; the orchestrator, in the project's main checkout, has no contract. An unfinished work list never
# holds the delivery. GATE and REFUSAL
# given, the Core decided them for a task on a worker (deliver-gate on the VPS, #1187): off lets the work go, a refusal
# says it.
proof_unfinished_gate() {
  if [ $# -ge 2 ]; then
    [ "$2" = on ] || return 0
    [ -z "${3:-}" ] || { printf '%s\n' "$3"; return 1; }
    return 0
  fi
  proof_core_gate "$1" || return 0
  [ -z "$PROOF_GATE_REFUSAL" ] || { printf '%s\n' "$PROOF_GATE_REFUSAL"; return 1; }
  return 0
}

# Whether git commit finds an author and a committer identity in DIR (#893).
proof_git_identity_known() {
  git -C "$1" var GIT_AUTHOR_IDENT >/dev/null 2>&1 && git -C "$1" var GIT_COMMITTER_IDENT >/dev/null 2>&1
}

# Everything left in DIR committed with MESSAGE (#1046), the guards of an agent's report and of the
# cockpit's Commit alike: a known git identity, `git add -A` (what .gitignore ignores stays out), no
# .env file indexed (the index is reset), a pre-commit hook that passes. Returns 0 committed, 2 nothing to
# commit, 1 refused: PROOF_COMMIT_KIND (identity, add, env, commit), PROOF_COMMIT_WHY (why, on one
# line) and PROOF_COMMIT_NEXT (what to do about it) say how. A refusal of the pre-commit hook names it, keeps its full output in
# commit-refused.log of the proof directory, and asks for pnpm install when its dependencies are out of sync (#954).
proof_commit_all() {
  local dir="$1" message="$2" out log
  PROOF_COMMIT_KIND="" PROOF_COMMIT_WHY="" PROOF_COMMIT_NEXT=""
  [ -n "$(git -C "$dir" status --porcelain 2>/dev/null)" ] || return 2
  if ! proof_git_identity_known "$dir"; then
    PROOF_COMMIT_KIND=identity
    PROOF_COMMIT_WHY='git has no author identity: run git config --global user.name "Your Name" and git config --global user.email you@example.com'
    return 1
  fi
  if ! out=$(git -C "$dir" add -A 2>&1); then
    PROOF_COMMIT_KIND=add
    PROOF_COMMIT_WHY=$(printf '%s\n' "$out" | grep -v '^[[:space:]]*$' | tail -n 3 | paste -sd ' ' -)
    return 1
  fi
  out=$(git -C "$dir" diff --cached --name-only | grep -E '(^|/)\.env[^/]*$' | grep -vE '\.(example|sample|template|dist)$' | paste -sd ' ' -)
  if [ -n "$out" ]; then
    git -C "$dir" reset -q
    PROOF_COMMIT_KIND=env
    PROOF_COMMIT_WHY="$out would go to GitHub, and a .env file holds secrets."
    PROOF_COMMIT_NEXT="Add it to .gitignore (git rm --cached it if git tracks it)"
    return 1
  fi
  if ! out=$(git -C "$dir" commit -q -m "$message" 2>&1); then
    PROOF_COMMIT_KIND=commit
    PROOF_COMMIT_WHY=$(proof_commit_why "$out")
    PROOF_COMMIT_NEXT="Fix it"
    if proof_pre_commit_hook "$dir"; then
      log="$(proof_dir "$dir")/commit-refused.log"
      printf '%s\n' "$out" > "$log" 2>/dev/null || log=""
      PROOF_COMMIT_WHY="the project's pre-commit hook refused the commit: $PROOF_COMMIT_WHY${log:+ (full output: $log)}"
      if printf '%s\n' "$out" | grep -qE 'runDepsStatusCheck|ERR_PNPM_OUTDATED_LOCKFILE|out of sync with your lockfile'; then
        PROOF_COMMIT_NEXT="The dependencies are out of sync with the lockfile: run pnpm install in the worktree, then deliver again"
      fi
    fi
    return 1
  fi
  return 0
}

# Whether the checkout DIR has an executable pre-commit hook (core.hooksPath, as husky sets it, or .git/hooks).
proof_pre_commit_hook() {
  local hook
  hook=$(git -C "$1" rev-parse --git-path hooks/pre-commit 2>/dev/null) || return 1
  case "$hook" in /*) ;; *) hook="$1/$hook" ;; esac
  [ -x "$hook" ]
}

# The lines of a refused git commit's OUTPUT that say why, on one line (#954): without the stack frames (`at …`), the lines
# of service of lint-staged (its states, its backup and how to restore it) and husky's own; the lines that name an error
# (ERR_, error, hint) first, else the last 3 left.
proof_commit_why() {
  local kept significant
  kept=$(printf '%s\n' "$1" | grep -v '^[[:space:]]*$' \
    | grep -vE '^[[:space:]]*at ' \
    | grep -viE 'lint-staged automatic backup|automatic lint-staged backup|Any lost modifications|git stash (list|apply)|Preparing lint-staged|Running tasks for staged files|Applying modifications from tasks|Skipped because of errors|Reverting to original state|Restoring (unstaged changes|to original state)|Hiding unstaged changes|Backed up original state|Cleaning up temporary files|^[[:space:]]*husky - ')
  significant=$(printf '%s\n' "$kept" | grep -E 'ERR_|[Ee]rror|ERROR|[Hh]int' | head -n 3)
  [ -n "$significant" ] || significant=$(printf '%s\n' "$kept" | grep -v '^$' | tail -n 3)
  [ -n "$significant" ] || significant=$(printf '%s\n' "$1" | grep -v '^[[:space:]]*$' | tail -n 3)
  printf '%s\n' "$significant" | sed 's/^[[:space:]]*//' | paste -sd ' ' -
}

# Whether the worktree at PATH is a task's, on a GitHub branch, with gh at hand: omac then
# delivers its work when the agent stops (PROJECT_*, project_load'ed); never for a free session (sess_free).
proof_deliver_applies() {
  [ "${REPORT_DELIVER:-on}" = on ] || return 1
  [ "$PROJECT_PATH" != "$PROJECT_ROOT" ] && [ -n "$PROJECT_BRANCH" ] || return 1
  ! sess_free "$PROJECT_PATH" || return 1
  case "$(git -C "$PROJECT_PATH" remote get-url origin 2>/dev/null)" in *github.com*) ;; *) return 1 ;; esac
  command -v gh >/dev/null 2>&1
}

# Whether the worktree has work to deliver: something uncommitted, or commits over its base (ship pushes what GitHub lacks).
proof_deliver_wanted() {
  local base
  [ -z "$(git -C "$PROJECT_PATH" status --porcelain 2>/dev/null)" ] || return 0
  base=$(project_base "$PROJECT_ROOT" "$PROJECT_BRANCH"); base="${base#origin/}"; base="${base:-main}"
  [ "$(git -C "$PROJECT_PATH" rev-list --count "origin/$base..HEAD" 2>/dev/null || echo 1)" != 0 ]
}

# The delivery of the worktree at PATH asked of the Core, which picks the request up at its next pass over the tasks
# (packages/code/core/deliver.ts): ASKED is when its agent last got a message, the turn that ends. Nothing for a worktree that omac does not
# deliver. Called when an agent stops (cmd_agent_hook) and by the loop's pass (askDelivery, packages/code/core/deliver.ts); a stop on a question asks it
# too, to put the question on the card. With `changes` as third argument, only when there is work to deliver.
# The file is put in place whole: the Core takes and removes it as soon as it appears, so one written in place was at times
# read empty and removed, the delivery lost (#1958).
proof_deliver_request() {
  local path="$1" asked="${2:-0}" dir
  project_load "$path" >/dev/null 2>&1 || return 0
  proof_deliver_applies || return 0
  [ "${3:-}" != changes ] || proof_deliver_wanted || return 0
  dir="$(state_dir)/deliver"
  mkdir -p "$dir" 2>/dev/null || return 0
  printf '%s\t%s\n' "$PROJECT_PATH" "$asked" | state_write "$dir/$(printf '%s' "$PROJECT_PATH" | cksum | cut -d' ' -f1).request" || return 0
}
OMAC_HOOKS_AGENT_STOP="${OMAC_HOOKS_AGENT_STOP:-} proof_deliver_request"

# What the agent's last turn left, from its transcript, as the messages of transcript_parse: the question it waits on (its last
# AskUserQuestion without an answer) as {question, options}, and the first line of its last message.
proof_turn_facts() {
  local found
  found=$(transcript_find "$1") || { echo '{}'; return 0; }
  [ -n "$found" ] || { echo '{}'; return 0; }
  transcript_parse "${found#*$'\t'}" "${found%%$'\t'*}" "$1" 2>/dev/null | jq -c '
    (.messages // []) as $m
    | {question: ([$m[] | select(.role == "tool" and ((.question | type) == "string"))] | last // empty
        | select(.answered != true and .failed != true) | {text: .question, options: (.options // [])}),
       last: ([$m[] | select(.role == "assistant" and ((.text // "") | length) > 0)] | last // {} | (.text // "") | split("\n") | map(select(length > 0)) | .[0] // "")}' 2>/dev/null \
    || echo '{}'
}

# The first non-empty line of TEXT, at most 72 characters, cut on a word.
proof_commit_line() {
  local line
  line=$(printf '%s\n' "$1" | awk 'NF { sub(/^[ \t]+/, ""); print; exit }')
  if [ "${#line}" -gt 72 ]; then
    line="${line:0:72}"
    case "$line" in *" "*) line="${line% *}" ;; esac
  fi
  printf '%s' "$line"
}

# The title of the issue a branch "NUMBER-slug" works on, empty without one.
proof_commit_issue_title() {
  local number="${1%%-*}"
  case "$number" in ''|*[!0-9]*) return 0 ;; esac
  proof_commit_line "$(issue_title "$number" 2>/dev/null)"
}

# proof_precheck PATH: the project's fast checks before a push (PROJECT_PRECHECK, #1138; omac's own: node tests/precheck.ts) run at
# the root of the worktree on what it is about to deliver, with OMAC_PRECHECK_BASE (origin/<base>) and OMAC_PRECHECK_MAX_SECONDS
# (120, 240 at most: the step that prepares a delivery has 300) in its environment; stopped a little past those seconds
# (prim_test_watch). Prints {status, seconds, output} (the end of the output):
# passed, failed (its exit code is not 0), or timeout (stopped: neither passed nor failed, the delivery goes on and says so).
# Nothing without a command: a project without one delivers as before.
proof_precheck() {
  local path="$1" command="${PROJECT_PRECHECK:-}" limit="${PRECHECK_MAX_SECONDS:-120}" base folder pid watcher code started status
  [ -n "$command" ] || return 0
  case "$limit" in ''|*[!0-9]*|0) limit=120 ;; esac
  [ "$limit" -le 240 ] || limit=240
  base=$(project_base "$PROJECT_ROOT" "$PROJECT_BRANCH"); base="${base#origin/}"; base="origin/${base:-main}"
  folder=$(mktemp -d)
  : > "$folder/output"
  started=$(date +%s)
  ( cd "$path" && OMAC_PRECHECK_BASE="$base" OMAC_PRECHECK_MAX_SECONDS="$limit" exec bash -c "$command" ) >"$folder/output" 2>&1 </dev/null &
  pid=$!
  prim_test_watch "$folder" "$pid" "$((limit + 15))" >/dev/null 2>&1 &
  watcher=$!
  wait "$pid"; code=$?
  kill "$watcher" 2>/dev/null; wait "$watcher" 2>/dev/null
  if [ -f "$folder/timeout" ]; then status=timeout
  elif [ "$code" = 0 ]; then status=passed
  else status=failed; fi
  jq -nc --arg status "$status" --argjson seconds "$(( $(date +%s) - started ))" --arg output "$(tail -n 60 "$folder/output")" \
    '{status: $status, seconds: $seconds, output: $output}'
  rm -rf "$folder"
}

# proof_core_gate PATH [ROOT NUMBER]: whether the gates of the delivery apply to the task of worktree PATH, with this omac's settings
# and state: false when OMAC_REPORT_GATE is off;
# PROOF_GATE_REFUSAL set to the refusal when the project asks for an acceptance contract and none is agreed. ROOT and NUMBER for a
# task on a worker, whose PATH is not on this machine.
proof_core_gate() {
  local path="$1" root="${2:-}"
  PROOF_GATE_REFUSAL=""
  [ "${OMAC_REPORT_GATE:-on}" = on ] || return 1
  if [ -z "$root" ]; then
    [ "$PROJECT_PATH" != "$PROJECT_ROOT" ] || return 0
  fi
  [ "${PROJECT_QA_CONTRACT:-}" = 1 ] || return 0
  qa_contract_core "$path" guard require >/dev/null 2>&1
  [ "$?" = 3 ] || return 0
  PROOF_GATE_REFUSAL="omac: the project asks for an acceptance contract and none is agreed.
Write the criteria and run omac report --status contract --criteria - (the JSON on stdin), then stop again."
  return 0
}

# The demos of the design system the branch changed join the worktree's pages (#1556): the task's line offers
# them on its front, /demo#ID, which opens without a token, and the report captures them.
proof_demo_pages() {
  local dir page
  dir=$(proof_dir "$1")
  worktree_demo_pages "$1" | while IFS= read -r page; do
    grep -qxF -- "$page" "$dir/pages" 2>/dev/null || printf '%s\n' "$page" >> "$dir/pages"
  done
}

# deliver-prepare PATH ASKED [GATE REFUSAL]: everything a delivery decides before it ships, as one JSON object {outcome, …}: blocked
# (the agent waits on a question: it is put on the card, nothing is delivered), nothing (no change to deliver, or the agent reported itself
# blocked; `why`: working, blocked with its question and options, off, or empty), refused (a guard says no: kind contract, gate, identity, add, env, commit; reason), or ready (committed what was left;
# message, head, and facts: reported, summary, status, the agent's last test run). The guards are those of the agent's report
# before: the acceptance contract (proof_contract_guard), the contract required and the work list (proof_unfinished_gate; GATE
# and REFUSAL: what the Core decided of them for a task on a worker, #1187), and the commit's (proof_commit_all); then the
# project's fast checks on what was committed (proof_precheck: kind precheck, with their output; their result in `precheck`
# when they did not fail). For an item of a batch (docs/BATCH.md § 2), the message ends in " (#N)" and the acceptance contract,
# which holds for a worktree and not for one of its items, is not asked.
proof_deliver_prepare() {
  local path="$1" asked="${2:-0}" gated=() agent facts question out message="" rc report status="" reported="false" summary="" tests head loop=false precheck item
  [ $# -lt 3 ] || gated=("$3" "${4:-}")
  project_load "$path" >/dev/null 2>&1 || { echo '{"outcome":"nothing","why":"off"}'; return 0; }
  proof_deliver_applies || { echo '{"outcome":"nothing","why":"off"}'; return 0; }
  loop_works_at "$PROJECT_PATH" && loop=true
  facts=$(proof_turn_facts "$PROJECT_PATH")
  question=$(jq -c '.question // empty' <<< "$facts")
  if [ -n "$question" ]; then
    jq -nc --argjson question "$question" --argjson loop "$loop" '{outcome: "blocked", question: $question.text, options: $question.options, loop: $loop}'
    return 0
  fi
  agent=$(sess_agent_at "$PROJECT_PATH" 2>/dev/null | cut -f1)
  [ -z "$agent" ] || case "$(cut -d' ' -f1 "$(sess_status_dir)/$agent" 2>/dev/null)" in working|blocked) echo '{"outcome":"nothing","why":"working"}'; return 0 ;; esac
  # A turn that ended on work still running in the background is not the end of the work, whatever its status says (#1842).
  [ -z "$agent" ] || ! sess_waits_on_background "$agent" "" || { echo '{"outcome":"nothing","why":"working"}'; return 0; }
  report="$(proof_dir "$PROJECT_PATH")/report.json"
  if [ -f "$report" ] && [ "$(jq -r --argjson asked "${asked:-0}" '(.at // 0) >= ($asked - 2) and (.by // "") != "omac" and (.undelivered // "") == ""' "$report" 2>/dev/null)" = true ]; then
    reported=true
    status=$(jq -r '.status // "done"' "$report")
    summary=$(jq -r '.summary // ""' "$report")
    message=$(jq -r '.commit // ""' "$report")
    [ -n "$message" ] || message=$(proof_commit_line "$summary")
    [ "$status" != blocked ] || { jq -c '{outcome: "nothing", why: "blocked", question: (.question // .summary // ""), options: (.options // [])}' "$report"; return 0; }
  fi
  proof_deliver_wanted || { echo '{"outcome":"nothing","why":"empty"}'; return 0; }
  refused() { jq -nc --arg kind "$1" --arg reason "$2" --arg next "${3:-}" --argjson loop "$loop" '{outcome: "refused", kind: $kind, reason: $reason, next: $next, loop: $loop}'; }
  item="${5:-}"
  [ -n "$item" ] || item=$(batch_doing_item "$PROJECT_PATH")
  if [ -z "$item" ] && ! out=$(proof_contract_guard "$PROJECT_PATH" done); then refused contract "$(printf '%s' "$out" | grep -v '^Run omac report again' | paste -sd ' ' -)"; return 0; fi
  if ! out=$(proof_unfinished_gate "$PROJECT_PATH" ${gated[@]+"${gated[@]}"}); then refused gate "$(printf '%s' "$out" | sed 's/^omac: //' | paste -sd ' ' -)"; return 0; fi
  [ -n "$message" ] || message=$(proof_commit_line "$(jq -r '.last // ""' <<< "$facts")")
  [ -z "$item" ] || [ -n "$message" ] || message=$(proof_commit_issue_title "$item")
  [ -n "$message" ] || message=$(proof_commit_issue_title "$PROJECT_BRANCH")
  [ -n "$message" ] || message="Work on $PROJECT_BRANCH"
  [ -z "$item" ] || case "$message" in *" (#$item)") ;; *) message="$message (#$item)" ;; esac
  proof_commit_all "$PROJECT_PATH" "$message"; rc=$?
  if [ "$rc" = 1 ]; then refused "$PROOF_COMMIT_KIND" "$PROOF_COMMIT_WHY" "$PROOF_COMMIT_NEXT"; return 0; fi
  proof_demo_pages "$PROJECT_PATH"
  precheck=$(proof_precheck "$PROJECT_PATH")
  if [ -n "$precheck" ] && [ "$(jq -r '.status' <<< "$precheck")" = failed ]; then
    refused precheck "$(jq -r '"fast checks failed before the push (PROJECT_PRECHECK):\n" + .output' <<< "$precheck")" "Fix what failed"
    return 0
  fi
  head=$(git -C "$PROJECT_PATH" rev-parse HEAD)
  tests=$(board_proof_summary "$PROJECT_PATH" 2>/dev/null | jq -c '[.runs[]? | select(.kind == "tests")][0] // null' 2>/dev/null)
  jq -nc --arg message "$message" --arg head "$head" --argjson reported "$reported" --arg status "${status:-}" --arg summary "$summary" \
    --arg last "$(jq -r '.last // ""' <<< "$facts")" --argjson tests "${tests:-null}" --argjson committed "$([ "$rc" = 0 ] && echo true || echo false)" --argjson loop "$loop" \
    --argjson precheck "${precheck:-null}" \
    '{outcome: "ready", message: $message, head: $head, reported: $reported, status: $status, summary: $summary, last: $last, tests: $tests, committed: $committed, loop: $loop, precheck: $precheck}'
}

# deliver-record PATH JSON: what a delivery came to, JSON being {delivered, needsReview, kind, reason, next, loop, blocked, question,
# options, summary}. delivery.json of the proof directory keeps the head delivered, the refusals in a row, all the refusals of
# the worktree (refused) and the last one's reason. A delivery without a report of the agent
# is reported by omac (needs_review, its last message as the summary); a refusal
# is "Not delivered: why" on the card, a report set aside (`dismissed`, its `reason` kept) that asks nothing and blocks nothing:
# the user takes over. A loop's agent is sent each new reason once (prints `resend`); the same refusal again, still on the card,
# only counts one more refusal in a row. A task a worker runs (remote-tasks, #1156) is recorded from its project's checkout here, its head as origin has it.
proof_deliver_record() {
  local path="$1" json="$2" dir file refusals=0 refused=0 status summary question label undelivered kind loop option options=() remote root branch head same=false
  if remote=$(state_remote_row "$path"); then
    IFS=$'\t' read -r _ root branch _ <<< "$remote"
    project_load "$root" >/dev/null 2>&1 || return 1
    PROJECT_PATH="$path"; PROJECT_BRANCH="$branch"
  else
    project_load "$path" >/dev/null 2>&1 || return 1
  fi
  dir=$(proof_dir "$PROJECT_PATH"); file="$dir/delivery.json"
  [ -f "$file" ] && refusals=$(jq -r '.refusals // 0' "$file" 2>/dev/null) && refused=$(jq -r '.refused // .refusals // 0' "$file" 2>/dev/null)
  loop=$(jq -r '.loop // false' <<< "$json")
  if [ "$(jq -r '.blocked // false' <<< "$json")" = true ]; then
    question=$(jq -r '.question' <<< "$json")
    while IFS= read -r option; do [ -z "$option" ] || options+=(option "$option"); done < <(jq -r '.options // [] | .[]' <<< "$json")
    proof_report_write "$dir" blocked summary "${question%%$'\n'*}" question "$question" by omac ${options[@]+"${options[@]}"}
    return 0
  fi
  if [ "$(jq -r '.delivered // false' <<< "$json")" = true ]; then
    if [ -n "$remote" ]; then head=$(git -C "$root" ls-remote origin "refs/heads/$branch" 2>/dev/null | cut -f1)
    else head=$(git -C "$PROJECT_PATH" rev-parse HEAD); fi
    jq -nc --arg head "$head" --argjson at "$(date +%s)" --argjson refused "${refused:-0}" '{at: $at, head: $head, refusals: 0, refused: $refused}' > "$file"
    status=needs_review
    summary=$(jq -r '.summary // ""' <<< "$json")
    if [ "$(jq -r '.reported // false' <<< "$json")" = true ]; then
      [ "$(jq -r '.needsReview // false' <<< "$json")" = true ] && [ "$(jq -r '.status // ""' <<< "$json")" = done ] || return 0
    fi
    [ -n "$summary" ] || summary=$(jq -r '.last // ""' <<< "$json")
    proof_report_write "$dir" "$status" summary "${summary:-Work delivered}" by omac
    return 0
  fi
  kind=$(jq -r '.kind // "delivery"' <<< "$json")
  label=$(omac_text card.undelivered)
  undelivered="$label: $(jq -r '.reason' <<< "$json")"
  [ -z "$(jq -r '.next // ""' <<< "$json")" ] || undelivered="$undelivered $(jq -r '.next' <<< "$json")."
  [ -f "$file" ] && [ "$(jq -r '.reason // ""' "$file" 2>/dev/null)" = "$undelivered" ] && same=true
  if [ "$same" = true ] && [ -n "$(jq -r '.undelivered // ""' "$dir/report.json" 2>/dev/null)" ]; then
    jq -c '.refusals = ((.refusals // 0) + 1)' "$file" > "$file.tmp" && mv "$file.tmp" "$file"
    return 0
  fi
  refusals=$((refusals + 1)); refused=$((${refused:-0} + 1))
  jq -nc --argjson refusals "$refusals" --argjson refused "$refused" --arg kind "$kind" --arg reason "$undelivered" --argjson at "$(date +%s)" '{at: $at, refusals: $refusals, refused: $refused, undelivered: $kind, reason: $reason}' > "$file"
  proof_report_write "$dir" dismissed summary "$undelivered" reason "$undelivered" undelivered "$kind" by omac || return 1
  [ "$loop" = true ] && [ "$same" = false ] && printf 'resend\t%s\n' "$undelivered"
  return 0
}

# The refusals in a row of the deliveries of the worktree PATH (delivery.json), 0 once one is delivered: the flow of a batch
# blocks its item at the second (docs/BATCH.md § 4). With `reset`, set back to 0 first: the next item of a batch starts.
proof_deliver_refusals() {
  local path="$1" reset="${2:-}" remote root file
  if remote=$(state_remote_row "$path"); then
    IFS=$'\t' read -r _ root _ <<< "$remote"
    project_load "$root" >/dev/null 2>&1 || { echo 0; return 0; }
    PROJECT_PATH="$path"
  else
    project_load "$path" >/dev/null 2>&1 || { echo 0; return 0; }
  fi
  file="$(proof_dir "$PROJECT_PATH")/delivery.json"
  [ "$reset" != reset ] || [ ! -f "$file" ] || { jq -c '.refusals = 0' "$file" > "$file.tmp" && mv "$file.tmp" "$file"; }
  jq -r '.refusals // 0' "$file" 2>/dev/null || echo 0
}

# report-dismiss PATH: the question on the card set aside without a word to the agent (#1093): a blocked report (the agent's
# question), or omac's "Not delivered: why" (its reason), rewritten as `dismissed`, its question and reason dropped, its summary
# and what was not delivered kept, so the card says "Not delivered" still, without its actions. A new report of the agent asks
# again. A task a worker runs is set aside here, where its report is, without its checkout. Prints `dismissed`, or `nothing`
# when no report waits on you.
proof_report_dismiss() {
  local path="$1" dir report summary kind remote root
  if remote=$(state_remote_row "$path"); then
    IFS=$'\t' read -r _ root _ <<< "$remote"
    project_load "$root" >/dev/null 2>&1 || return 1
    PROJECT_PATH="$path"
  else
    project_load "$path" >/dev/null 2>&1 || return 1
  fi
  dir=$(proof_dir "$PROJECT_PATH"); report="$dir/report.json"
  [ "$(jq -r '.status == "blocked" or (.reason // "") != ""' "$report" 2>/dev/null)" = true ] || { echo nothing; return 0; }
  summary=$(jq -r '.summary // .question // ""' "$report")
  kind=$(jq -r '.undelivered // ""' "$report")
  proof_report_write "$dir" dismissed summary "${summary:-Dismissed}" ${kind:+undelivered "$kind"} by omac >/dev/null || return 1
  echo dismissed
}

# What every prompt asks of its agent about omac report, said here only.
# Without argument, the instruction that ends each start prompt (an issue, a
# change, a review, the orchestrator's brief, a Start the setup audit held),
# for the project_load'ed checkout: report when the task changes state, not
# on every answer.
# A line "[omac] …" starts what the chat shows as omac's, not yours
# (transcript_parse).
# The `tests` prompt follows: only the test of the change is run, the whole suite runs at night (#1496).
# With the short brief (OMAC_TASK_BRIEF=short), their short forms, which name the `omac` skill's index.
proof_report_ask() {
  if prompt_brief_short; then
    printf '\n%s\n' "$(prompt_render report-short "omac_skill=$OMAC_HOME/skills/omac/SKILL.md")"
  else
    printf '\n%s\n' "$(prompt_text report)"
  fi
  printf '\n%s\n' "$(prompt_text "$(prompt_brief_id tests)")"
  proof_language_ask
}

# resume_text PATH [fresh [NUMBER]]: the `resume` prompt (#812) for a task agent coming back to PATH's worktree, which already
# holds work (commits ahead of its base, or a report): its history, omac check, one check of the front's main path
# (the agreed contract's criteria when there are some), before any code. Only when the agent was away: no agent
# running there, or its transcript untouched for 900 seconds; `fresh` (a takeover) skips that, and
# NUMBER (the PR's) stands for the branch's. Nothing without a number.
resume_text() {
  local path="$1" branch number base ahead report check found age
  [ "${RESUME_CHECK:-on}" != off ] || return 0
  branch=$(git -C "$path" rev-parse --abbrev-ref HEAD 2>/dev/null) || return 0
  number="${3:-${branch%%-*}}"
  case "$number" in ''|*[!0-9]*) return 0 ;; esac
  base=$(project_base "$path" "$branch")
  ahead=$(git -C "$path" rev-list --count "${base:-HEAD}..HEAD" 2>/dev/null || echo 0)
  report=$(resume_report "$path")
  [ "$ahead" -gt 0 ] || [ -n "$report" ] || return 0
  if [ "${2:-}" != fresh ] && [ -n "$(sess_agent_at "$path")" ]; then
    found=$(transcript_find "$path")
    found="${found#*$'\t'}"
    [ -n "$found" ] && [ -f "$found" ] || return 0
    age=$(( $(date +%s) - $(file_mtime "$found") ))
    [ "$age" -ge "900" ] || return 0
  fi
  resume_render "$path" "$number" "$branch" "$base" "$report"
}

# What a task adds to the brief of the agent it is handed to (agent_switch_text, OMAC_HOOKS_SWITCH_TEXT): where it stands,
# and how to report.
agent_switch_task_text() {
  resume_text "$1" fresh
  proof_report_ask
}
OMAC_HOOKS_SWITCH_TEXT="${OMAC_HOOKS_SWITCH_TEXT:-} agent_switch_task_text"

# The last report of PATH's task, `status: summary`, from its proof dir (a relayed one for a task a worker ran).
resume_report() {
  local file
  file="$(proof_dir "$1")/report.json"
  [ -f "$file" ] && jq -r '"\(.status // "-"): \(.summary // "no summary")"' "$file" 2>/dev/null
  return 0
}

# resume_render PATH NUMBER BRANCH BASE REPORT: the `resume` prompt, the criteria to check read from PATH's proof dir,
# then the task's resources (task_resources_ask).
resume_render() {
  local check
  check=$(qa_contract_core "$1" show 2>/dev/null)
  if [ -n "$check" ]; then check="the agreed criteria of acceptance.json:"$'\n'"$check"; else check="the issue's main acceptance criterion."; fi
  prompt_render resume "number=$2" "branch=$3" "base=${4:-its base}" "report=${5:-nothing yet.}" "check=$check"
  echo; task_resources_ask "$1"
}

# resume_text_branch ROOT BRANCH NUMBER PATH: the `resume` prompt for a task that starts again from its pushed BRANCH on
# another machine (#1157), its worktree PATH on the machine it left: its work counted on origin from ROOT, its last report
# the one relayed under PATH's proof dir. Nothing when the branch holds no work and no report was relayed.
resume_text_branch() {
  local root="$1" branch="$2" number="$3" path="$4" base ahead report
  [ "${RESUME_CHECK:-on}" != off ] || return 0
  base=$(project_base "$root" "$branch")
  ahead=$(git -C "$root" rev-list --count "${base:-HEAD}..origin/$branch" 2>/dev/null || echo 0)
  report=$(resume_report "$path")
  [ "$ahead" -gt 0 ] || [ -n "$report" ] || return 0
  resume_render "$path" "$number" "$branch" "$base" "$report"
}

# The language the agent speaks with the user, OMAC_LANG's: a line after the
# report section, none for English. The briefs themselves stay in English.
proof_language_ask() {
  [ "$(omac_lang)" = en ] && return 0
  printf '\n%s\n' "$(prompt_render language "language=$(agent_language)")"
}

# A field of the worktree's report, when it is newer than its last commit: an
# older one speaks of work that has moved on. The PR brief (pr.title, pr.body,
# pr.at: when it was written) holds until a new one: ship adds the later commits.
proof_report_get() {
  local file
  file="$(proof_dir "$PROJECT_PATH")/report.json"
  [ -f "$file" ] || return 1
  perl -CS -MJSON::PP -e 'local $/; my $r = eval { JSON::PP->new->decode(<STDIN>) } or exit 1;
    if ($ARGV[0] =~ /^pr\./) { ref $r->{pr} eq "HASH" or exit 1; $r->{pr}{at} //= $r->{at} }
    else { ($r->{at} // 0) >= $ARGV[1] or exit 1 }
    my $v = $r; for (split /\./, $ARGV[0]) { $v = ref $v eq "HASH" ? $v->{$_} : undef }
    defined $v && !ref $v && length $v or exit 1; print $v' \
    "$1" "$(git -C "$PROJECT_PATH" log -1 --format=%ct 2>/dev/null || echo 0)" < "$file"
}
