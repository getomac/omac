// omac — the tools of the guided first start that Claude reaches itself (#2102, docs/COCKPIT.md § Premiers pas): Linear, Jira
// and Notion, by the claude.ai connectors of her account. Claude alone says whether one is connected; those that are go to
// her assistant's project, never to the agents of her code: a connector gives tools that write too.

import type { DatabaseSync } from 'node:sqlite';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { omac } from '@omac/base/state.ts';
import { byClaude, toolsOf, type Connector as Tool, type Use } from '../web/src/firstStartPath.ts';
import { connectorChanges, setProjectConnectors } from './metiers.ts';

export type ToolState = 'connected' | 'absent' | 'unknown';
export type ToolStates = Partial<Record<Tool, ToolState>>;

// The names Claude may give each: Jira comes with Atlassian's.
const NAMES: Record<Tool, string[]> = { linear: ['Linear'], jira: ['Atlassian', 'Jira'], notion: ['Notion'] };

// What `omac project connectors ROOT --check NAME…` prints, by tool of TOOLS, and Claude's own names of those connected. Not said,
// it is not known.
export function parseTools(out: string, tools: Tool[]): { states: ToolStates; names: string[] } {
  const lines = new Map(out.split('\n').map((line) => line.split('\t')).map(([asked, state, name = '']) => [asked, { state, name }]));
  const states: ToolStates = {};
  const names: string[] = [];
  for (const tool of tools) {
    const said = NAMES[tool].map((name) => lines.get(name));
    const connected = said.find((one) => one?.state === 'connected' && one.name);
    states[tool] = connected ? 'connected' : said.every((one) => one?.state === 'absent') ? 'absent' : 'unknown';
    if (connected) names.push(connected.name);
  }
  return { states, names };
}

// Claude asked now, at once (about ten seconds), for the tools the step offers her for USES and no other: what she does not
// see is never given. Those connected go to METIER in the project ROOT, whose own list is left as it is. GIVEN: whether that list changed.
export async function checkTools(database: DatabaseSync, root: string, metier: string, uses: Use[], ask = askClaude): Promise<{ tools: ToolStates; given: boolean }> {
  const shown = toolsOf(uses).filter(byClaude);
  const { states, names } = parseTools((await ask(root, shown.flatMap((tool) => NAMES[tool]))) ?? '', shown);
  const own = connectorChanges(declaredProjects(database).find((project) => project.root === root)?.settings)[metier] ?? { add: [], remove: [] };
  const added = names.map((name) => name.replace(/[^A-Za-z0-9_-]/g, '_')).filter((name) => !own.add.includes(name) && !own.remove.includes(name));
  if (added.length) setProjectConnectors(database, root, metier, { add: [...own.add, ...added], remove: own.remove });
  return { tools: states, given: added.length > 0 };
}

async function askClaude(root: string, names: string[]): Promise<string | null> {
  const { code, out } = await omac(['project', 'connectors', root, '--check', ...names], { timeout: 120, data: true });
  return code === 0 ? out : null;
}
