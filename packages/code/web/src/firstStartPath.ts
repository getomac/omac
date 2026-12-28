// omac — the steps of the guided first start (#2100, docs/COCKPIT.md § Premiers pas), from what the user hands to omac:
// their order and which show, never what omac can do. The one place that decides it: the screen draws it as the answers are
// ticked, the Core (packages/code/core/firstStart.ts) takes the next step from it.

export const USES = ['code', 'projects', 'daily'] as const;
export type Use = (typeof USES)[number];
export const PATH = ['welcome', 'usage', 'code', 'task', 'google', 'tools', 'clients', 'triage', 'phone'] as const;
export type PathStep = (typeof PATH)[number];

// DRY: Google left for later and no other account the triage reads: nothing to follow in the messages, nothing to sort. Her
// code goes straight to its first task (#2102, #2132), whatever else she hands over.
export function pathOf(uses: readonly Use[], dry = false): PathStep[] {
  const code = uses.includes('code');
  const messages = !code || uses.length > 1;
  const shown: Record<PathStep, boolean> = {
    welcome: true, usage: true, code, task: code, google: messages, tools: code || uses.includes('projects'), clients: messages && !dry, triage: messages && !dry, phone: true,
  };
  return PATH.filter((step) => shown[step]);
}

// The step of LIST that shows for STEP: itself, else the first one after it (its own left the path meanwhile).
export const stepIn = (list: PathStep[], step: PathStep): PathStep => list.find((one) => PATH.indexOf(one) >= PATH.indexOf(step)) ?? 'phone';

export const stepAfter = (list: PathStep[], step: PathStep): PathStep => list.find((one) => PATH.indexOf(one) > PATH.indexOf(step)) ?? 'phone';

// On from STEP: the next one, or from her first task opened again, the step FROM she left to look at it (what follows was
// done already, and passing her accounts again starts the sort over).
export const onFrom = (list: PathStep[], step: PathStep, from: PathStep | null): PathStep =>
  step === 'task' && from && PATH.indexOf(from) > PATH.indexOf(step) ? stepIn(list, from) : stepAfter(list, step);

// The tools her step offers, in their order: those that speak to her. Google is one of them when it has no step of its own.
// Those Claude reaches (CONNECTORS) are checked, and given to her assistant, when they are offered here only
// (packages/code/core/firstStartTools.ts).
export const CONNECTORS = ['linear', 'jira', 'notion'] as const;
export type Connector = (typeof CONNECTORS)[number];
export type ToolRow = Connector | 'slack' | 'asana' | 'google';
export function toolsOf(uses: readonly Use[]): ToolRow[] {
  if (!uses.includes('code')) return ['slack', 'asana', 'notion', 'jira'];
  if (uses.includes('projects')) return ['slack', 'linear', 'jira', 'asana'];
  return ['linear', 'jira', 'slack', ...(uses.length > 1 ? [] : ['google' as const])];
}
export const byClaude = (row: ToolRow): row is Connector => (CONNECTORS as readonly string[]).includes(row);
