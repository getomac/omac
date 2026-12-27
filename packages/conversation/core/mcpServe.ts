// omac — `omac mcp --role ROLE [--task PATH] [--root ROOT] [--thread ID]` (packages/conversation/lib/mcp.sh): the MCP server of mcp.ts on stdio, the
// product's tools (OMAC_MCP_TOOLS) imported first. A file of its own: those modules import mcp.ts, which must be done
// evaluating before they run. --root: the project of a role without a task (a routine's), else the folder it runs in. --thread:
// the thread of the companion's chat its session is a fork for (#2073).

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { useFolderCommits } from '@omac/base/folderGit.ts';
import { ROLE_NAMES, createMcpServer, isRole, loadTools } from './mcp.ts';

// The cockpit sets this for what it runs; an agent's call is a terminal one, as through Bash.
delete process.env.OMAC_ORIGIN;

const [flag, role, ...rest] = process.argv.slice(2);
if (flag !== '--role' || !isRole(role)) {
  console.error(`usage: omac mcp --role ${ROLE_NAMES.join('|')} [--task PATH] [--root ROOT] [--thread ID]`);
  process.exit(1);
}
const option = (name: string) => {
  const index = rest.indexOf(name);
  return index >= 0 ? rest[index + 1] : undefined;
};
const task = option('--task');
const root = option('--root');
const thread = option('--thread');
useFolderCommits();
await loadTools();
await createMcpServer({ role, task, thread, cwd: root || process.cwd() }).connect(new StdioServerTransport());
