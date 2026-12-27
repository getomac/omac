# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/usage/.
#
#   usage/NAME.json          Anthropic's usage endpoint's answer: usage_claude_limits
#   usage/NAME.jsonl         Claude Code's transcripts' lines: usage_claude_tokens
#   usage/NAME-audit.jsonl   the same with their cwd: usage_claude_audit
#   usage/NAME-audit-tsv.jsonl  the same, as usage-audit.tsv and the `audit` of omac usage
#   usage/NAME.env           a collection: usage_collector starts empty, whatever
#                            machine runs it (Omarchy or not); a fixture that
#                            wants Omarchy redefines it
#   usage/window-NAME.env    usage_window_key, usage_local_time and usage_warned_migrate
# shellcheck disable=SC1090,SC2016,SC2034

run_usage() {
  case "$1" in
    */claude-*.env|*/window-*.env) ( usage_collector() { :; }; . "$1" ) ;;
    *audit-tsv.jsonl)
      (
        local home; home=$(mktemp -d)
        XDG_STATE_HOME="$home"; export XDG_STATE_HOME
        project_paths() { printf 'shop\t/home/user/Dev/shop\n'; }
        usage_audit_write 1792411200 < "$1"
        cat "$(state_file usage-audit.tsv)"
        echo "-- omac usage"; usage_audit_json | jq -c '.[]'
        echo "-- omac usage --audit"; usage_audit_table 1792411200 < "$1" | diff - "$(state_file usage-audit.tsv)" && echo same
        rm -rf "$home"
      ) ;;
    *audit.jsonl) usage_claude_audit 1792411200 /home/user/Dev/shop < "$1" ;;
    *breakdown.jsonl)
      (
        local merged audit; merged=$(mktemp)
        printf '%s\n' '{"project":"shop","task":"12","title":"Cart","additions":30,"deletions":5,"files":3,"mergedAt":"2026-10-15T11:00:00Z"}' \
          '{"project":"shop","task":"13","title":"Pay","additions":1,"deletions":1,"files":1,"mergedAt":"2026-10-20T11:00:00Z"}' \
          '{"project":"other","unknown":true}' > "$merged"
        audit=$(usage_audit_report 2 2026-10-15 "$merged" /home/user/Dev/shop < "$1")
        jq . <<< "$audit"
        usage_audit_text <<< "$audit"
        rm -f "$merged"
      ) ;;
    *.jsonl) usage_claude_tokens 1792411200 < "$1" | jq . ;;
    *.records.json)
      local dir; dir=$(mktemp -d); cp "$1" "$dir/claude.json"
      OMAC_USAGE_DIR="$dir" usage_hot_windows 80; rm -rf "$dir" ;;
    *) usage_claude_limits < "$1" | jq . ;;
  esac
}
