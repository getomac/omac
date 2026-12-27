# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/commands/ (#1110), the journal of the commands an agent ran.
# shellcheck disable=SC1090,SC2016,SC2034

# A fixture (commands/*.env) is a script over a throwaway worktree, with the real Core on a throwaway omac.db:
# `envfile LINE` writes a line of the worktree's .env, `pre ID COMMAND`, `post ID COMMAND STDOUT [STDERR]` and
# `fail ID COMMAND ERROR` replay Claude's PreToolUse, PostToolUse and PostToolUseFailure payloads for a Bash command,
# `big N` prints N characters; `rows` prints the journal as the cockpit reads it, `leaks WORD...` counts the rows where a
# word shows in clear.
run_commands() {
  (
    local home work
    home=$(project_realpath "$(mktemp -d)"); export HOME="$home" XDG_STATE_HOME="$home/state"
    work="$home/work"; git init -q "$work"
    tmx() { printf '%s' "$work"; }
    payload() { jq -nc --arg event "$1" --arg id "$2" --arg command "$3" --arg cwd "$work" "{hook_event_name: \$event, tool_name: \"Bash\", tool_use_id: \$id, cwd: \$cwd, tool_input: {command: \$command}} + \$extra[0]" --slurpfile extra <(printf '%s' "$4"); }
    envfile() { printf '%s\n' "$1" >> "$work/.env"; }
    pre() { command_journal_start t "$(payload PreToolUse "$1" "$2" '{}')"; }
    post() { printf '%s' "$3" > "$home/out"; command_journal_record t "$(payload PostToolUse "$1" "$2" "$(jq -nc --rawfile out "$home/out" --arg err "${4:-}" '{tool_response: {stdout: $out, stderr: $err, interrupted: false}}')")" ok; }
    fail() { command_journal_record t "$(payload PostToolUseFailure "$1" "$2" "$(jq -nc --arg error "$3" '{error: $error, is_interrupt: false}')")" failed; }
    big() { head -c "$1" /dev/zero | tr '\0' x; }
    rows() {
      core_node --input-type=module -e '
        import { DatabaseSync } from "node:sqlite";
        const db = new DatabaseSync(process.argv[1], { readOnly: true });
        for (const row of db.prepare("SELECT command, exit_code, failed, duration_ms IS NOT NULL AS timed, output FROM task_commands ORDER BY id").all())
          console.log(JSON.stringify({ command: row.command, exit_code: row.exit_code, failed: row.failed, timed: row.timed, output: row.output }));
      ' "$XDG_STATE_HOME/omac/omac.db"
    }
    leaks() { local word n=0; for word in "$@"; do n=$((n + $(rows | grep -c -- "$word"))); done; echo "in clear: $n"; }
    . "$1"
    rm -rf "$home"
  )
}
