# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/find/.
#
#   find/NAME.env            FILES, SESSIONS and HOOKS (see run_find): the
#                            transcripts the hooks pinned, then transcript_find
# shellcheck disable=SC1090,SC2016,SC2034

# FILES ("TOUCH-TIME FILE [LAST-TURN-TIMESTAMP]" lines, under a throwaway HOME),
# SESSIONS ("NAME PATH [MARK]": OMAC's tmux sessions, MARK for an orchestrator's), FRESH (the
# sessions a new conversation was just launched in, sess_transcript_fresh) and HOOKS ("NAME EVENT
# FILE": omac agent-hook run by agent NAME, given that transcript_path): the transcripts pinned,
# then what transcript_find takes for each path of ASK (PASS: what the health pass finds for them all at once).
run_find() {
  (
    FILES="" SESSIONS="" FRESH="" HOOKS="" ASK=/work/project
    . "$1"
    local home when file stamp name event pin fresh
    home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"
    unset CLAUDE_CONFIG_DIR
    tmux() { :; }
    tmx() { [ "$1" = list-sessions ] && echo read >> "$home/sessions-read" && printf '%s\n' "$SESSIONS" | awk 'NF { print $1 "\t" $2 "\t" $3 }'; }
    while read -r when file stamp; do
      [ -n "$file" ] || continue
      mkdir -p "$home/$(dirname "$file")"
      if [ -n "$stamp" ]; then jq -cn --arg stamp "$stamp" '{type: "user", timestamp: $stamp}' > "$home/$file"; else echo '{}' > "$home/$file"; fi
      touch -t "$when" "$home/$file"
    done <<< "$FILES"
    for fresh in $FRESH; do sess_transcript_fresh "$fresh"; done
    while read -r name event file; do
      [ -n "$name" ] || continue
      jq -cn --arg file "$home/$file" '{hook_event_name: "x", transcript_path: $file}' | OMAC_AGENT_NAME="$name" cmd_agent_hook "$event"
    done <<< "$HOOKS"
    for pin in "$home/state/omac/transcripts"/*; do
      [ -f "$pin" ] && echo "pin $(basename "$pin"): $(sed "s#^$home/#~/#" "$pin")"
    done
    if [ -n "${PASS-}" ]; then
      anomaly_agent_checkouts() { printf 'project\t%s\n' $ASK; }
      : > "$home/sessions-read"
      anomaly_agent_transcripts | sed "s#$home/#~/#"
      echo "tmux sessions read: $(wc -l < "$home/sessions-read" | tr -d ' ')"
    else
      for file in $ASK; do echo "$file: $(transcript_find "$file" | sed "s#$home/#~/#")"; done
    fi
    rm -rf "$home"
  )
}
