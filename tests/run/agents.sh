# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/agents/.
#
#   agents/NAME.txt          lines run on packages/agents/lib/agents.sh, no network: cmp A B (the
#                            version order), parse TEXT (what --version prints),
#                            method AGENT PATH (how it was installed, and the
#                            command that updates it), entry AGENT CURRENT
#                            LATEST (- for unknown) METHOD (behind, below the minimum);
#                            installed AGENT LIST… (under pipefail, whether AGENT is
#                            found when OMAC_AGENTS is LIST);
#                            skill ARGS|state: omac skill ARGS in a sandbox HOME with claude
#                            installed; foreign AGENT: an omac folder
#                            of its own in that agent's skills; update AGENT: omac agents
#                            --update AGENT with its update and probe stubbed, then its skill state
# shellcheck disable=SC1090,SC2016,SC2034

run_agents_skill() {
  cmd_skill "$@" 2>&1 | sed "s|$HOME|~|g"
  printf 'code %s\n' "${PIPESTATUS[0]}"
}

run_agents() {
  local line kind rest method sandbox
  sandbox=$(mktemp -d)
  mkdir -p "$sandbox/home" "$sandbox/bin"
  for method in claude; do printf '#!/bin/sh\n' > "$sandbox/bin/$method"; chmod +x "$sandbox/bin/$method"; done
  HOME="$sandbox/home" PATH="$sandbox/bin:$PATH" OMAC_HOME="$sandbox/omac"
  mkdir -p "$OMAC_HOME"
  unset CLAUDE_CONFIG_DIR
  OMAC_AGENTS="claude"
  OMAC_MIN_CLAUDE=2.1.100
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    kind="${line%% *}"; rest="${line#* }"
    printf '%s: ' "$line"
    # shellcheck disable=SC2086 # the words are the arguments
    case "$kind" in
      cmp) agents_version_cmp $rest ;;
      parse) echo "[$(agents_version_parse "$rest")]" ;;
      method) set -- $rest; method=$(agents_method_for "$1" "$2"); printf '%s | %s\n' "$method" "$(agents_update_command "$1" "$method")" ;;
      entry) set -- $rest; agents_entry "$1" "$2" "${3#-}" "$4" | jq -c '{behind, below_min, command}' ;;
      skill) run_agents_skill $rest; echo ;;
      state) run_agents_skill; echo ;;
      account) mkdir -p "$HOME/$rest"; fixture_project "$rest" "$HOME/$rest" "PROJECT_CLAUDE_CONFIG_DIR=$HOME/.claude-$rest"; echo ;;
      foreign) mkdir -p "$(skill_dir_for "$rest")/omac"; echo ;;
      update) (agents_update_command() { echo true; }; agents_probe() { echo '{"current":"0.165.0","behind":false,"below_min":false}'; }
        agents_refresh() { :; }; agents_update "$rest" | sed "s|$HOME|~|g"; skill_state "$rest") ;;
      installed) set -- $rest; (OMAC_AGENTS="${*:2}"; set -o pipefail; agents_installed | grep -qx "$1" && echo found || echo missing) ;;
    esac
  done < "$1"
  rm -rf "$sandbox"
}
