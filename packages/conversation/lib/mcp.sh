# shellcheck shell=bash
# omac — `omac mcp`: the MCP server of the agents that steer omac (#866). Sourced by bin/omac.
#
# `omac mcp --role ROLE [--task PATH]` is the stdio server mcpServe.ts (packages/conversation/core) that Claude Code starts
# from the --mcp-config that `omac mcp --config ROLE [--task PATH]` prints. A role is a list of tools
# (orchestrator, review, supervisor, read, task, triage, specialist, routine), registered by the bricks (registerTool): the product's come from the
# modules of OMAC_MCP_TOOLS (packages/code/lib/project.sh), its environment from OMAC_HOOKS_MCP_ENV (packages/cockpit/lib/serve.sh). The tools wrap the commands
# the cockpit and `omac state` already run, so that nothing outside the role's list exists for
# the agent. docs/ARCHITECTURE.md, « Le serveur MCP ».

# The --mcp-config JSON that starts `omac mcp --role $1 [--task $2] [--root $3] [--thread $4]`.
mcp_config() {
  jq -nc --arg bin "$OMAC_HOME/bin/omac" --arg role "$1" --arg task "${2:-}" --arg root "${3:-}" --arg thread "${4:-}" \
    '{mcpServers: {omac: {command: $bin, args: (["mcp", "--role", $role] + (if $task == "" then [] else ["--task", $task] end) + (if $root == "" then [] else ["--root", $root] end) + (if $thread == "" then [] else ["--thread", $thread] end))}}}'
}

mcp_serve() {
  serve_node_ready || { echo "omac mcp: Node 24 or later is needed (omac doctor)" >&2; return 1; }
  export OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE OMAC_MCP_TOOLS="${OMAC_MCP_TOOLS:-}"
  OMAC_SERVE_STATE=$(state_dir)
  hooks_run OMAC_HOOKS_MCP_ENV
  exec node --disable-warning=ExperimentalWarning "$OMAC_HOME/packages/conversation/core/mcpServe.ts" "$@"
}

cmd_mcp() {
  omac_path
  case "${1:-}" in
    --role) [ -n "${2:-}" ] || { echo "usage: omac mcp --role ROLE [--task PATH]" >&2; return 1; }; mcp_serve "$@" ;;
    --config)
      [ -n "${2:-}" ] || { echo "usage: omac mcp --config ROLE [--task PATH]" >&2; return 1; }
      mcp_config "$2" "$([ "${3:-}" = --task ] && printf '%s' "${4:-}")" ;;
    *) echo "usage: omac mcp --role ROLE [--task PATH] | --config ROLE [--task PATH]   (ROLE: orchestrator, review, supervisor, read, task, triage, specialist, routine)" >&2; return 1 ;;
  esac
}
