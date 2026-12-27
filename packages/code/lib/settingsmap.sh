# shellcheck shell=bash
# omac — `omac settings map [SEARCH]`: where a setting lives, its one-line help, its config.sh key and the cockpit link that
# opens it, scrolled to and lit (#1898). Sourced by bin/omac. The map is built each time from the Settings' own catalog
# (packages/code/core/settingsMap.ts); the companions read it through the MCP tool settings_map.

cmd_settings() {
  case "${1:-}" in
    map) shift ;;
    *) echo "usage: omac settings map [SEARCH]" >&2; return 1 ;;
  esac
  OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE="$(state_dir)" OMAC_SERVE_TOKEN_FILE="$(serve_token_file)" \
    core_node "$OMAC_HOME/packages/code/core/settingsMap.ts" "$@"
}
