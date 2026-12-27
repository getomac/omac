# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/resume/.
# shellcheck disable=SC1090,SC2016,SC2034

# resume/NAME.env (#812): AHEAD (commits on the task branch), REPORT (its report.json), AGENT (the status of a running
# agent, none when empty), AGE (seconds since its transcript moved), FRESH and NUMBER (a takeover), BRANCH, CONTRACT
# (the agreed criteria), OFF (RESUME_CHECK=off) and NOTE (a feedback: what feedback_compose sends): the resume text, its
# resources line counted on an account with no usage record.
run_resume() {
  (
    local home worktree i out AHEAD=0 REPORT="" AGENT="" AGE=0 FRESH="" NUMBER="" BRANCH=7-fix CONTRACT="" OFF="" NOTE=""
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    . "$1"
    worktree="$home/wt"; mkdir -p "$worktree"
    git -C "$worktree" init -q -b main; git -C "$worktree" commit -q --allow-empty -m base
    git -C "$worktree" checkout -q -b "$BRANCH"
    for ((i = 1; i <= AHEAD; i++)); do git -C "$worktree" commit -q --allow-empty -m "work $i"; done
    [ -z "$REPORT" ] || printf '%s' "$REPORT" > "$(proof_dir "$worktree")/report.json"
    sess_agent_at() { [ -z "$AGENT" ] || printf 'ia:0\t%s' "$AGENT"; }
    transcript_find() { [ -z "$AGENT" ] || printf 'claude\t%s' "$home/transcript.jsonl"; }
    file_mtime() { echo $(( $(date +%s) - AGE )); }
    qa_contract_core() { [ -z "$CONTRACT" ] || printf '%s\n' "$CONTRACT"; }
    project_load() { PROJECT_PATH="$worktree"; PROJECT_ROOT="$worktree"; PROJECT_BRANCH="$BRANCH"; }
    pr_status_cache() { echo "$home/none"; }
    : > "$home/transcript.jsonl"
    [ -z "$OFF" ] || export RESUME_CHECK=off
    if [ -n "$NOTE" ]; then
      feedback_compose "$worktree" "$NOTE"
      printf '%s\n' "$FEEDBACK_TEXT"
    else
      out=$(resume_text "$worktree" $FRESH $NUMBER)
      printf '%s\n' "${out:-(no resume text)}"
    fi
    rm -rf "$home"
  )
}
