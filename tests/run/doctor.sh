# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/doctor/ (#1887).
#
#   doctor/NAME.env   GH (installed and signed in: 1, installed only: out, none: empty), GITHUB (1: a project's repo is
#                     on GitHub): omac doctor's first steps and its GitHub section, with an agent signed in and the cockpit
#                     running. Without a project on GitHub, GitHub is neither a step left nor a problem, only optional.
# shellcheck disable=SC1090,SC2016,SC2034

run_doctor() {
  (
    GH="" GITHUB=""
    . "$1"
    project_agents() { echo claude; }
    in_container() { return 1; }
    serve_running() { return 0; }
    project_paths() { printf 'declared\t/home/camille/Projets/mes-clients\n'; }
    state_gh_projects() { [ -z "$GITHUB" ] || printf '/home/camille/Dev/site\tsite\n'; }
    pkg_hint() { echo "brew install $1"; }
    doctor_have() { [ "$1" != gh ] || [ -n "$GH" ]; }
    gh() { [ "$GH" = 1 ]; }
    gh_accounts() { echo camille; }
    doctor_github_repos() { :; }
    doctor_git_identity() { :; }; doctor_agent_versions() { :; }; doctor_claude_stream() { :; }
    doctor_claude_accounts() { :; }; doctor_claude_shared() { :; }; doctor_claude_memory() { :; }
    DOCTOR_FAILS=0 DOCTOR_OPTIONAL=""
    doctor_first_steps; echo "first steps: status $?"
    doctor_github
    doctor_optional_section
    echo "problems: $DOCTOR_FAILS"
  ) 2>&1
}
