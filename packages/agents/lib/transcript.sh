# shellcheck shell=bash
# omac — `omac transcript`: an agent's conversation, read from its own
# transcript (Claude Code writes one per session, as JSON lines),
# for the cockpit's chat and Proof and any other client. Sourced by bin/omac.
# Design: docs/ARCHITECTURE.md « La conversation ».
#
# Prints one JSON object: {"source", "file", "messages"}, source being claude or codex
# ("" without a transcript). Each message has an id, a role (user,
# agent, tool, note), its text, a detail (a tool's command or file), its time
# (epoch seconds, null when unknown) and failed (a tool call that errored).
# The last 400 messages, read from the transcript's last 3 MB; for Claude
# Code, from the lines the chat shows of its last 32 MB (core/transcript.ts).
#
# A plan (Claude Code's plan mode) is the Markdown of an ExitPlanMode call: its
# plan input, else its file. That line carries it as plan; the Write and Edit of
# a plan file carry planRef, the id of the line showing their last version (the
# next ExitPlanMode, else the last of those lines, which carries the file).
# Only a file of the plans folder of the transcript's Claude account (~/.claude/plans) is ever read.

# The newest .jsonl in DIR, with its mtime: "mtime<TAB>file".
transcript_newest() {
  local dir="$1" file
  [ -d "$dir" ] || return 1
  file="$(ls -t "$dir"/*.jsonl 2>/dev/null | head -n 1)"
  [ -n "$file" ] || return 1
  printf '%s\t%s\n' "$(file_mtime "$file")" "$file"
}

# When transcript FILE last got a turn: its last line's timestamp, its mtime
# without one. Claude Code's metadata lines (last-prompt, mode…) have none, so
# they do not make an old conversation the newest.
transcript_turn_time() {
  local at
  at=$(tail -c 600000 "$1" 2>/dev/null | jq -Rn '[inputs | fromjson? | objects | .timestamp? | strings
    | try (sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) catch empty] | max // empty' 2>/dev/null)
  printf '%s' "${at:-$(file_mtime "$1")}"
}

# The transcripts OMAC agents on DIRS pin through agent-hook
# (sess_transcript_pin): "time<TAB>file" for each one written yet (an empty pin,
# sess_transcript_fresh, is a conversation about to begin: nothing), those of the
# orchestrator's sessions (@omac_orchestrator) alone when there is one. Nothing
# printed and 1 returned when no agent there has one.
transcript_pinned() {
  local pins name at mark real dir file turn found=1 all="" marked=""
  pins="$(project_state transcripts)"
  [ -d "$pins" ] && command -v tmux >/dev/null 2>&1 || return 1
  while IFS=$'\t' read -r name at real mark; do
    [ -f "$pins/$name" ] || continue
    for dir in "$@"; do
      [ "$at" = "$dir" ] || [ "$real" = "$dir" ] || continue
      found=0
      [ -s "$pins/$name" ] || break
      file="$(head -n 1 "$pins/$name")"
      [ -f "$file" ] || break
      turn=$(transcript_turn_time "$file")
      all="$all$turn"$'\t'"$file"$'\n'
      [ -z "$mark" ] || marked="$marked$turn"$'\t'"$file"$'\n'
      break
    done
  done < <(if [ -n "${TRANSCRIPT_SESSIONS+set}" ]; then printf '%s\n' "$TRANSCRIPT_SESSIONS"; else transcript_sessions; fi)
  printf '%s' "${marked:-$all}"
  return "$found"
}

# The tmux sessions on a checkout, `name<TAB>path<TAB>physical path<TAB>orchestrator mark`, as transcript_pinned
# reads them; a caller that finds many checkouts' transcripts reads them once into TRANSCRIPT_SESSIONS (#1038).
transcript_sessions() {
  local name at mark
  tmx list-sessions -F $'#{session_name}\t#{@omac_path}\t#{@omac_orchestrator}' 2>/dev/null \
    | while IFS=$'\t' read -r name at mark; do
        [ -n "$at" ] || continue
        if CDPATH= cd -P -- "$at" 2>/dev/null; then printf '%s\t%s\t%s\t%s\n' "$name" "$at" "$PWD" "$mark"
        else printf '%s\t%s\t%s\t%s\n' "$name" "$at" "$at" "$mark"; fi
      done
}

transcript_kind() { local line; while IFS= read -r line; do printf '%s\t%s\n' "$1" "$line"; done; }

# The newest transcript of an agent run in PATH: "kind<TAB>file". For Claude,
# the ones its OMAC agents' hooks named when there are (transcript_pinned):
# another session in the same checkout, or in one whose path gives the same
# folder name, is never taken for theirs. What the product shows in its place comes first (OMAC_HOOKS_TRANSCRIPT).
transcript_find() {
  local path="$1" real dir dirs claude pinned at file pins=0 shown newest="" newest_at=0
  shown=$(hooks_first OMAC_HOOKS_TRANSCRIPT "$path") && { printf '%s\n' "$shown"; return 0; }
  dirs=("$path")
  real="$(cd "$path" 2>/dev/null && pwd -P)"
  [ -n "$real" ] && [ "$real" != "$path" ] && dirs+=("$real")
  pinned="$(transcript_pinned "${dirs[@]}")" && pins=1
  if [ "$pins" = 1 ]; then
    [ -n "$pinned" ] || return 0
    while IFS=$'\t' read -r at file; do
      if [ -z "$newest" ] || [ "${at:-0}" -gt "$newest_at" ] 2>/dev/null; then newest="$file"; newest_at="${at:-0}"; fi
    done <<< "$pinned"
    case "$newest" in *.codex.jsonl) printf 'codex\t%s\n' "$newest" ;; *) printf 'claude\t%s\n' "$newest" ;; esac
    return 0
  fi
  claude="$(claude_home "$(project_claude_dir "$path")")/projects"
  {
    for dir in "${dirs[@]}"; do
      transcript_newest "$claude/$(LC_ALL=C; printf '%s' "${dir//[^A-Za-z0-9]/-}")" | transcript_kind claude
    done
  } | LC_ALL=C sort -t "$(printf '\t')" -k2,2nr | head -n 1 | cut -f 1,3
}

TRANSCRIPT_TURN_CONTEXT='def turn_context: fromjson? | objects
  | if .type == "assistant" then .message.usage
    else empty end | objects
  | (.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)
  | select(. > 0);'

# The context size, in tokens, of Claude Code transcript FILE: its last
# assistant turn's input, cache read and cache creation tokens. Nothing when
# the transcript gives no usage (other agents').
transcript_context_tokens() {
  local file="$1"
  [ -f "$file" ] || return 0
  tail -c 600000 "$file" | jq -Rn "$TRANSCRIPT_TURN_CONTEXT"'
    [inputs | turn_context] | if length > 0 then last else empty end'
}

# How much work Claude Code left running in the background when its turn ended, in transcript FILE ($1), after epoch $2 (the
# session's pin), at $3 (now), the agent's last report at $4 (epoch, 0 without one): the rule of OMAC Core's backgroundWork.ts
# (agents launched not handed back, commands in the background of your last turn, each for 30 minutes without a sign of
# life). A transcript it could not read prints nothing, which is no answer.
transcript_background_pending() {
  local file="$1"
  [ -f "$file" ] || { echo 0; return; }
  core_node backgroundWork.ts "$file" "${2:-0}" "${3:-$(date +%s)}" "${4:-0}" 2>/dev/null
}

# FILE's messages, as an agent of KIND writes them; ROOT is cut from paths.
# Read by OMAC Core's reader (core/transcript.ts), the one the chat follows
# incrementally: Claude Code's last 32 MB, the others' last 3 MB.
transcript_parse() {
  core_node transcript.ts "$1" "$2" "${3:-}"
}

cmd_transcript() {
  case "${1:-}" in
    --find) [ -n "${2:-}" ] || { echo "usage: omac transcript --find PATH" >&2; return 2; }
      transcript_find "$2" ;;
    --read) [ -n "${2:-}" ] && [ -n "${3:-}" ] || { echo "usage: omac transcript --read FILE KIND [ROOT]" >&2; return 2; }
      transcript_parse "$2" "$3" "${4:-}" ;;
    ""|-h|--help)
      echo "usage: omac transcript PATH | --find PATH | --read FILE KIND [ROOT]" >&2; [ -n "${1:-}" ] ;;
    *) local found
      found="$(transcript_find "$1")"
      if [ -z "$found" ]; then printf '{"source":"","file":"","messages":[]}\n'
      else transcript_parse "${found#*$'\t'}" "${found%%$'\t'*}" "$1"; fi ;;
  esac
}
