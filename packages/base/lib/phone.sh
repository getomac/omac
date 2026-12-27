# shellcheck shell=bash
# omac — Notifications on the phone: ntfy (OMAC_NOTIFY_NTFY, OMAC_NOTIFY_NTFY_TOKEN),
# a webhook (OMAC_NOTIFY_WEBHOOK, a JSON POST for n8n or anything else), and
# Web Push to the cockpit on the home screen (packages/cockpit/core/webpush.ts, the devices
# subscribed from Settings, in webpush.tsv), and APNs to the iOS app (packages/cockpit/core/apns.ts, the devices the app
# registered, in apns.tsv, with the team's key from Settings).
# Sourced by bin/omac. Design: docs/COCKPIT.md « Les notifications sur le téléphone ».
#
# Only what the Core's rule lets through goes there (packages/base/core/disturb.ts, #1900): by default a card of
# To do (a task's point, a proposal, a card put off that comes back); with OMAC_NOTIFY_CARDS_ONLY=0, every event
# OMAC_NOTIFY_EVENTS and OMAC_NOTIFY_HUMAN keep. Independent of
# OMAC_OS_NOTIFICATIONS. Nothing private leaves: a title, the event, and the
# cockpit's link to its card (#card=), never the token, the code or an output.
# Web Push alone, encrypted for the subscribed devices, may get a detail: what
# the agent did or asks (packages/code/lib/watch.sh), cut to what iOS shows.
# Sent in the background: a backend that does not answer never holds omac
# watch, and is logged once.

phone_log() { state_file notify.log; }
phone_failing_file() { state_file "notify.failing.$1"; }
phone_webpush() {
  local verb="$1" state; shift
  state=$(dirname "$(state_file webpush.tsv)")
  core_node webpush.ts "$verb" "$state" "$@"
}
phone_apns() {
  local verb="$1" state; shift
  state=$(dirname "$(state_file apns.tsv)")
  OMAC_APNS_TOPIC="${OMAC_APNS_TOPIC:-}" core_node apns.ts "$verb" "$state" "$@"
}
# The app's devices, 0 without the key that sends to them.
phone_apns_devices() {
  local count
  [ -s "$(state_file apns.conf)" ] || { echo 0; return 0; }
  count=$(grep -c . "$(state_file apns.tsv)" 2>/dev/null); printf '%s\n' "${count:-0}"
}
phone_webpush_devices() { local count; count=$(grep -c . "$(state_file webpush.tsv)" 2>/dev/null); printf '%s\n' "${count:-0}"; }
phone_failing_since() {
  local seconds
  seconds=$(file_mtime "$(phone_failing_file "$1")") || return 0
  date -d "@$seconds" '+%F %R' 2>/dev/null || date -r "$seconds" '+%F %R'
}
phone_backends() {
  [ -n "${OMAC_NOTIFY_NTFY:-}" ] && printf 'ntfy\n'
  [ -n "${OMAC_NOTIFY_WEBHOOK:-}" ] && printf 'webhook\n'
  [ "$(phone_webpush_devices)" -gt 0 ] && printf 'webpush\n'
  [ "$(phone_apns_devices)" -gt 0 ] && printf 'apns\n'
  return 0
}

# The cockpit's link to a card, without the token: omac serve's address when
# a phone can reach it (not 127.0.0.1). Empty otherwise.
phone_link() {
  local url base
  url=$(cat "$(serve_url_file)" 2>/dev/null) || return 0
  base="${url%%#*}"
  case "$base" in http://127.*|http://localhost*|http://\[::1\]*|"") return 0 ;; esac
  if [ -n "${1:-}" ]; then printf '%s#card=%s' "$base" "$(jq -rn --arg v "$1" '$v|@uri')"
  else printf '%s' "$base"; fi
}

# curl_config KEY VALUE: a line of curl's config (-K), for what ps must not
# show (a token, a webhook URL that is worth an access) while stdin is the body.
curl_config() { printf '%s = "%s"\n' "$1" "$(printf '%s' "$2" | sed 's/[\\"]/\\&/g')"; }

phone_ntfy_send() {
  local title="$1" message="$2" link="$3" event="$4" server="${OMAC_NOTIFY_NTFY%/*}" topic="${OMAC_NOTIFY_NTFY##*/}" tags
  case "$event" in
    blocked|point) tags='["raising_hand"]' ;; proposal|later|inbox) tags='["inbox_tray"]' ;; done|job-done|ready) tags='["white_check_mark"]' ;;
    ci|job-failed) tags='["x"]' ;; *) tags='[]' ;;
  esac
  jq -cn --arg topic "$topic" --arg title "$title" --arg message "$message" --arg click "$link" --argjson tags "$tags" \
      '{topic: $topic, title: $title, message: $message, tags: $tags} + (if $click == "" then {} else {click: $click} end)' \
    | curl -fsS -m 10 -o /dev/null -K <(curl_config url "$server/"; [ -z "${OMAC_NOTIFY_NTFY_TOKEN:-}" ] || curl_config header "Authorization: Bearer $OMAC_NOTIFY_NTFY_TOKEN") \
        -H "Content-Type: application/json" --data-binary @- 2>&1
}

phone_webhook_send() {
  jq -cn --arg event "$4" --arg title "$1" --arg message "$2" --arg link "$3" --arg card "$5" \
      '{event: $event, title: $title, message: $message, card: $card, link: $link}' \
    | curl -fsS -m 10 -o /dev/null -K <(curl_config url "$OMAC_NOTIFY_WEBHOOK") -H "Content-Type: application/json" --data-binary @- 2>&1
}

# The card rides along, not the link: the service worker opens it in the
# cockpit it belongs to. The detail, when given, replaces title and message.
phone_webpush_send() {
  jq -cn --arg event "$4" --arg title "${6:-$1}" --arg message "${7:-$2}" --arg card "$5" \
      '{event: $event, title: $title, body: $message, card: $card}' \
    | phone_webpush send 2>&1
}

# The same notification to the iOS app, by APNs: the card rides along, a tap opens it in the cockpit. With the
# options of an agent's question ($8, one a line) and the buttons' words, apns.ts gives it the card's buttons.
phone_apns_send() {
  local labels
  labels=$(jq -cn --arg accept "$(omac_text phone.action.accept)" --arg refuse "$(omac_text phone.action.refuse)" \
    --arg send_back "$(omac_text phone.action.send_back)" --arg reply "$(omac_text phone.action.reply)" \
    --arg send "$(omac_text phone.action.send)" --arg placeholder "$(omac_text phone.action.placeholder)" \
    --arg failed "$(omac_text phone.action.failed)" '$ARGS.named')
  jq -cn --arg event "$4" --arg title "${6:-$1}" --arg message "${7:-$2}" --arg card "$5" --arg options "${8:-}" --argjson labels "$labels" \
      '{event: $event, title: $title, body: $message, card: $card, labels: $labels}
       + (if $options == "" then {} else {options: ($options | split("\n") | map(select(. != "")))} end)' \
    | phone_apns send 2>&1
}

# One backend, now: 0 when it took it. A failure is logged once, until it works again.
phone_send() {
  local backend="$1" event="$2" title="$3" message="$4" card="${5:-}" detail_title="${6:-}" detail_body="${7:-}" options="${8:-}" link error
  link=$(phone_link "$card")
  [ -n "$detail_body" ] || detail_title=""
  if error=$("phone_${backend}_send" "$title" "$message" "$link" "$event" "$card" "$detail_title" "$detail_body" "$options"); then
    rm -f "$(phone_failing_file "$backend")"
    return 0
  fi
  if [ ! -e "$(phone_failing_file "$backend")" ]; then
    printf '%s %s\n' "$(date '+%F %T') $backend" "${error:-did not answer}" >> "$(phone_log)"
    printf '%s\n' "${error:-did not answer}" > "$(phone_failing_file "$backend")"
  fi
  printf '%s\n' "${error:-did not answer}"
  return 1
}

# phone_event_wanted EVENT [os]: an EVENT that may disturb the user (on the OS with os): the Core's one rule (packages/base/core/disturb.ts), on the settings as config.sh
# sets them now (OMAC_NOTIFY_CARDS_ONLY, OMAC_NOTIFY_EVENTS, OMAC_NOTIFY_HUMAN), so that a long-running omac watch
# follows Settings.
phone_event_wanted() {
  (
    [ -r "$OMAC_HOME/config.sh" ] && . "$OMAC_HOME/config.sh" >/dev/null 2>&1
    export OMAC_NOTIFY_CARDS_ONLY="${OMAC_NOTIFY_CARDS_ONLY:-}" OMAC_NOTIFY_EVENTS="${OMAC_NOTIFY_EVENTS:-}" OMAC_NOTIFY_HUMAN="${OMAC_NOTIFY_HUMAN:-}"
    core_node disturb.ts "$1" "${2:-}" >/dev/null 2>&1
  )
}

# user_card GROUP ROOT WHY ACTION WHERE [STEPS]: a situation that needs the user (a signed-out account, a quota, an
# environment that does not come up, the loop waiting on them), as a card of To do rather than a bare alert (#1900):
# OMAC_HOOKS_USER_CARD posts it, one per GROUP while it waits, and tells the phone of a new one. Without the brick that
# fills it, the phone hears it as before.
user_card() {
  [ -n "${OMAC_HOOKS_USER_CARD:-}" ] && { hooks_run OMAC_HOOKS_USER_CARD "$@"; return 0; }
  phone_notify blocked "$3" "$4" ""
}

# phone_workspace CARD: `phone<TAB>name` of the workspace of the project CARD names (its first field that is a folder),
# from the workspaces' projection (packages/base/core/projectSettings.ts, #1679); nothing with one workspace or no folder.
phone_workspace() {
  local file folder id
  file="$(dirname "$(project_settings_file)")/workspaces.tsv"
  [ "$(grep -c . "$file" 2>/dev/null)" -ge 2 ] || return 0
  folder=$(printf '%s\n' "$1" | tr '|' '\n' | grep -m1 '^/') || return 0
  id=$(project_setting "$(project_root_of "$folder")" PROJECT_WORKSPACE)
  awk -F'\t' -v id="${id:-work}" '$1 == id { found = $3 "\t" $2 } $1 == "work" { work = $3 "\t" $2 }
    END { if (found != "") print found; else if (work != "") print work }' "$file"
}

# phone_notify EVENT TITLE MESSAGE [CARD [DETAIL_TITLE DETAIL_BODY [OPTIONS]]]: to every
# backend, in the background; the detail goes to Web Push and APNs only, the options of an agent's question (one a
# line) to APNs only, as the notification's buttons. With several workspaces, the title says the card's
# first, and a workspace whose phone is off sends nothing (#1679).
phone_notify() {
  local backend backends workspace
  command -v curl >/dev/null 2>&1 && command -v jq >/dev/null 2>&1 || return 0
  backends=$(phone_backends)
  [ -n "$backends" ] || return 0
  phone_event_wanted "$1" || return 0
  workspace=$(phone_workspace "${4:-}")
  if [ -n "$workspace" ]; then
    [ "${workspace%%$'\t'*}" = 1 ] || return 0
    set -- "$1" "${workspace#*$'\t'} · $2" "${@:3}"
  fi
  for backend in $backends; do
    ( phone_send "$backend" "$@" </dev/null >/dev/null 2>&1 & )
  done
  return 0
}

# The live activity of an agent on the phone (after T3 Code's): what it does now, since when.
# - Web Push (OMAC_NOTIFY_LIVE=1): one notification per agent that works, its card's, replaced in place and quietly
#   while it works, at most every 120 s, then by its done or blocked notification, which has the same card; `stopped`
#   when its turn ended without either (an interruption). Not to the PWA of an iPhone whose app shows live activities.
# - The iOS app's live activities (#1834, packages/cockpit/core/apnsLive.ts), on an iPhone that turned them on: the
#   Core starts, updates (what it does, at most every 15 s) and ends them; blocked, done and stopped end them.
# phone_live STATE AGENT CWD SINCE: STATE start|update|blocked|done|stopped.
phone_live_file() { local d; d="$(dirname "$(state_file webpush.tsv)")/live"; mkdir -p "$d"; printf '%s/%s' "$d" "$1"; }
# The iPhones whose app shows live activities: on, with iOS's push-to-start token, and the key to send to them.
phone_apns_live_devices() {
  local count
  [ -s "$(state_file apns.conf)" ] || { echo 0; return 0; }
  count=$(awk -F'\t' '$7 == "1" && $8 != ""' "$(state_file apns.tsv)" 2>/dev/null | grep -c .); printf '%s\n' "${count:-0}"
}
phone_live() {
  local state="$1" agent="$2" cwd="$3" since="$4" now last minutes doing body path web=0 app=0 heading project task words
  [ "${OMAC_NOTIFY_LIVE:-0}" = 1 ] && phone_backends | grep -qx webpush && web=1
  [ "$(phone_apns_live_devices)" -gt 0 ] && app=1
  [ "$web$app" != 00 ] || return 0
  now=$(date +%s)
  case "$state" in
    update)
      last=$(cat "$(phone_live_file "$agent")" 2>/dev/null)
      [ -z "$last" ] || [ $((now - last)) -ge 120 ] || web=0
      last=$(cat "$(phone_live_file "$agent.apns")" 2>/dev/null)
      [ -z "$last" ] || [ $((now - last)) -ge 15 ] || app=0 ;;
    stopped) [ -f "$(phone_live_file "$agent")" ] || web=0 ;;
    blocked|done) web=0 ;;
  esac
  [ "$state" != update ] || [ "$web$app" != 00 ] || return 0
  case "$state" in
    start|update)
      [ "$web" = 0 ] || printf '%s\n' "$now" > "$(phone_live_file "$agent")"
      [ "$app" = 0 ] || printf '%s\n' "$now" > "$(phone_live_file "$agent.apns")"
      minutes=$(( (now - ${since:-$now}) / 60 ))
      doing=$(phone_live_line "$agent")
      body="$(omac_text phone.live.working "minutes=$minutes")${doing:+ · $doing}" ;;
    *)
      rm -f "$(phone_live_file "$agent")" "$(phone_live_file "$agent.apns")"
      body="$(omac_text phone.live.stopped)" ;;
  esac
  path=$(project_checkout_of "$cwd")
  heading=$(watch_title "$cwd")
  if [ "$web" = 1 ]; then
    ( jq -cn --arg title "$(phone_fit "$heading" 60)" --arg body "$body" --arg card "agent|$agent|$path" --arg state "$state" \
        '{event: "live", live: $state, silent: true, title: $title, body: $body, card: $card}' \
      | phone_webpush send ) </dev/null >/dev/null 2>&1 &
  fi
  if [ "$app" = 1 ]; then
    project="${heading%% › *}"; task="${heading#* › }"; [ "$task" != "$heading" ] || task=""
    words=$(jq -cn --arg working "$(omac_text phone.live.state.working)" --arg waiting "$(omac_text phone.live.state.waiting)" \
      --arg done "$(omac_text phone.live.state.done)" --arg stopped "$(omac_text phone.live.state.stopped)" '$ARGS.named')
    ( jq -cn --arg live "$state" --arg agent "$agent" --arg since "${since:-$now}" --arg line "${doing:-}" --arg project "$project" \
        --arg title "$task" --arg card "agent|$agent|$path" --argjson words "$words" \
        '{live: $live, agent: $agent, since: ($since | tonumber? // null), line: $line, project: $project, title: $title, card: $card, words: $words}' \
      | phone_apns_live | phone_live_log ) </dev/null >/dev/null 2>&1 &
  fi
  return 0
}
# What AGENT does now in one short sentence, in the user's language: the same for the app and Web Push, nothing
# technical on a lock screen (packages/cockpit/core/liveLine.ts).
phone_live_line() {
  local key line params=()
  {
    IFS= read -r key || return 0
    while IFS= read -r line; do params+=("$line"); done
  } < <(core_node liveLine.ts 2>/dev/null < "$(sess_activity_file "$1")")
  [ -n "$key" ] || return 0
  phone_fit "$(omac_text "$key" ${params[@]+"${params[@]}"})" 120
}
phone_apns_live() {
  local state
  state=$(dirname "$(state_file apns.tsv)")
  OMAC_APNS_TOPIC="${OMAC_APNS_TOPIC:-}" core_node apnsLive.ts send "$state"
}
# What apnsLive.ts says went wrong (a start iOS did not take, a push refused), in the phone's log.
phone_live_log() { local line; while IFS= read -r line; do [ -z "$line" ] || printf '%s apns %s\n' "$(date '+%F %T')" "$line" >> "$(phone_log)"; done; }

# TEXT cut to MAX characters, on one line, at a word with … when it is longer.
phone_fit() {
  perl -CSA -e 'my ($t, $max) = @ARGV; $t =~ s/\s+/ /g; $t =~ s/^ | $//g;
    if (length $t > $max) { $t = substr($t, 0, $max - 1); $t =~ s/\s+\S*$// if $t =~ /\s/; $t =~ s/[\s,;:.\x{2014}-]+$//; $t .= "\x{2026}" }
    print $t' "$1" "$2"
}

# A secret topic on ntfy.sh: whoever knows it reads the notifications.
phone_new_topic() { printf 'omac-%s' "$(od -An -N10 -tx1 /dev/urandom | tr -d ' \n')"; }

# What Settings › Notifications shows, KEY<TAB>VALUE: the ntfy address, its
# topic, the QR code (an SVG, base64) that opens it, the webhook, the devices
# on Web Push, failures.
phone_status() {
  local backend apns_count apns_key
  printf 'ntfy\t%s\n' "${OMAC_NOTIFY_NTFY:-}"
  printf 'webhook\t%s\n' "$([ -n "${OMAC_NOTIFY_WEBHOOK:-}" ] && echo yes)"
  printf 'webpush\t%s\n' "$(phone_webpush_devices)"
  IFS=$'\t' read -r apns_count apns_key <<< "$(phone_apns status 2>/dev/null)"
  printf 'apns\t%s\n' "${apns_count:-0}"
  printf 'apns_key\t%s\n' "${apns_key:-}"
  printf 'link\t%s\n' "$(phone_link)"
  if [ -n "${OMAC_NOTIFY_NTFY:-}" ]; then
    printf 'topic\t%s\n' "${OMAC_NOTIFY_NTFY##*/}"
    command -v qrencode >/dev/null 2>&1 \
      && printf 'qr\t%s\n' "$(qrencode -t SVG -m 2 -o - "$OMAC_NOTIFY_NTFY" | base64 | tr -d '\n')"
  fi
  for backend in ntfy webhook webpush apns; do
    [ -e "$(phone_failing_file "$backend")" ] && printf 'failing_%s\t%s\n' "$backend" "$(head -n 1 "$(phone_failing_file "$backend")")"
  done
  return 0
}

phone_on() {
  if [ -z "${OMAC_NOTIFY_NTFY:-}" ]; then
    OMAC_NOTIFY_NTFY="https://ntfy.sh/$(phone_new_topic)"
    config_write OMAC_NOTIFY_NTFY "OMAC_NOTIFY_NTFY=$(config_quote "$OMAC_NOTIFY_NTFY")"
    rm -f "$(phone_failing_file ntfy)"
  fi
  phone_status
}

phone_off() {
  config_write OMAC_NOTIFY_NTFY
  config_write OMAC_NOTIFY_NTFY_TOKEN
  rm -f "$(phone_failing_file ntfy)"
  echo "Notifications on the phone are off."
}

# A test notification to each backend, now: says which took it.
phone_test() {
  local backend error fails=0
  [ -n "$(phone_backends)" ] || { echo "No notification backend: set OMAC_NOTIFY_NTFY or OMAC_NOTIFY_WEBHOOK (omac notify --phone-on), or turn on Notifications in the cockpit's Settings" >&2; return 1; }
  command -v curl >/dev/null 2>&1 && command -v jq >/dev/null 2>&1 || { echo "omac notify needs curl and jq" >&2; return 1; }
  for backend in $(phone_backends); do
    if error=$(phone_send "$backend" test "OMAC" "Notifications reach this phone" ""); then
      echo "$backend: sent"
    else
      echo "$backend: $error" >&2; fails=$((fails + 1))
    fi
  done
  [ "$fails" = 0 ]
}

cmd_notify() {
  omac_path
  case "${1:-}" in
    --test) phone_test ;;
    --phone-on) phone_on ;;
    --phone-off) phone_off ;;
    --phone-status) phone_status ;;
    --apns-key) [ $# -eq 3 ] || { echo "usage: omac notify --apns-key KEY_ID TEAM_ID < AuthKey.p8" >&2; return 1; }
      phone_apns key-set "$2" "$3" && rm -f "$(phone_failing_file apns)" ;;
    --phone) shift; [ $# -ge 3 ] || { echo "usage: omac notify --phone EVENT TITLE MESSAGE [CARD [DETAIL_TITLE DETAIL_BODY]]" >&2; return 1; }
      phone_notify "$@" ;;
    -h|--help|"") echo "usage: omac notify --test | --phone-on | --phone-off | --phone-status | --apns-key KEY_ID TEAM_ID | --phone EVENT TITLE MESSAGE [CARD [DETAIL_TITLE DETAIL_BODY]] | TITLE MESSAGE [CARD [EVENT]]" >&2
      [ -n "${1:-}" ] ;;
    *) notify "$1" "${2:-}" "${3:-}" "${4:-}" ;;
  esac
}
