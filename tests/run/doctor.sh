# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/doctor/ (#1887).
#
#   doctor/NAME.env   GH (installed and signed in: 1, installed only: out, none: empty), GITHUB (1: a project's repo is
#                     on GitHub): omac doctor's first steps and its GitHub section, with an agent signed in and the cockpit
#                     running (SERVE= : it is not; PROJECTS= : none; AGENT: ready, unsigned or none). BEAT and STATE, in
#                     seconds: how old the scheduler's beat and the last pass are, and whether omac doctor calls the
#                     state live (SERVED: since when the server runs). Without a project on GitHub, GitHub is neither a step left nor a problem, only optional.
# shellcheck disable=SC1090,SC2016,SC2034

doctor_aged() { perl -e 'my ($age, $file) = @ARGV; open(my $out, ">", $file); close $out; my $at = time - $age; utime $at, $at, $file' "$1" "$(state_file "$2")"; }

run_doctor() {
  (
    GH="" GITHUB="" SERVE=1 PROJECTS=1 AGENT=ready BEAT="" STATE="" SERVED=86400
    . "$1"
    project_agents() { [ "$AGENT" != ready ] || echo claude; }
    agents_unready_reason() { if [ "$AGENT" = unsigned ]; then echo "Claude is not signed in: claude, then /login"; else echo "No coding agent installed (claude codex): curl"; fi; }
    in_container() { return 1; }
    serve_running() { [ -n "$SERVE" ]; }
    project_paths() { [ -z "$PROJECTS" ] || printf 'declared\t/home/camille/Projets/mes-clients\n'; }
    state_gh_projects() { [ -z "$GITHUB" ] || printf '/home/camille/Dev/site\tsite\n'; }
    pkg_hint() { echo "brew install $1"; }
    doctor_have() { [ "$1" != gh ] || [ -n "$GH" ]; }
    gh() { [ "$GH" = 1 ]; }
    gh_accounts() { echo camille; }
    doctor_github_repos() { :; }
    doctor_git_identity() { :; }; doctor_agent_versions() { :; }; doctor_claude_stream() { :; }
    doctor_claude_accounts() { :; }; doctor_claude_shared() { :; }; doctor_claude_memory() { :; }
    DOCTOR_FAILS=0 DOCTOR_OPTIONAL=""
    if [ -n "$BEAT" ]; then
      local home; home=$(mktemp -d)
      XDG_STATE_HOME="$home"; mkdir -p "$(state_dir)"
      doctor_aged "$BEAT" scheduler.beat; doctor_aged "$STATE" watch.beat; doctor_aged "$SERVED" serve.pid
      watch_running() { return 0; }; doctor_service_session() { :; }; doctor_scheduler_cost() { :; }; serve_runs_as_preview() { return 1; }; on_linux() { return 0; }
      doctor_watch 2>/dev/null | sed "s#$home#~#"
      rm -rf "$home"
      return
    fi
    doctor_first_steps; echo "first steps: status $?"
    doctor_github
    doctor_optional_section
    echo "problems: $DOCTOR_FAILS"
  ) 2>&1
}
