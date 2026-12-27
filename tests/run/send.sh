# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/send/.
#
#   send/NAME.env            STATUS and TEXT (see run_send): what
#                            a text from the chat does, and what the chat is told
# shellcheck disable=SC1090,SC2016,SC2034

# STATUS (idle, done, working, blocked, or none: no agent) and TEXT, sent by sess_agent_send as
# the chat's feedback does: what reaches the agent, what the chat is told, and the exit code.
# A reply to a question is the Core's (agentReply, packages/agents/core/agentActs.test.ts).
run_send() {
  (
    STATUS=idle TEXT="Fix the signup button too"
    . "$1"
    local rc home
    home=$(mktemp -d); HOME="$home" XDG_STATE_HOME="$home/state"
    sleep() { :; }
    sess_focus() { echo "  focus $1"; }
    sess_agent_at() { [ "$STATUS" = none ] || printf 'agent\t%s\n' "$STATUS"; }
    sess_agents() { [ "$STATUS" = none ] || printf '%s\tagent:ia.0\t/work/project\t\t\tagent\n' "$STATUS"; }
    sess_prompt() { echo "  prompt: $(printf '%s' "$2" | head -n 1)"; }
    project_open() { echo "  reopened $1"; }
    notify() { echo "  notify: $2"; }
    sess_agent_send /work/project "$TEXT" prompt stay
    rc=$?
    wait
    echo "rc $rc"
    rm -rf "$home"
  )
}
