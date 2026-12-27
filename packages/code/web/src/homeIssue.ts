import { domains } from '@omac/cockpit/web/data.ts';
import { createStore } from '@omac/cockpit/web/store.ts';
import type { Row } from '@omac/cockpit/web/types.ts';
import { go, shown } from '@omac/cockpit/web/address.ts';
import { leaveFor } from '@omac/cockpit/web/ui.ts';

// The issue the Dashboard's home holds: a badge in place of the text, and Send starts that issue with the environment,
// agent, mode, model and effort set there. Every start of an existing issue comes through it (#1052).
// `pick` until the home has chosen the issue's project (DashboardHome), so compose.ts stays out of this module.
export type HomeIssue = { root: string; number: string; title: string; pick?: boolean };
export const homeIssue = createStore<{ issue: HomeIssue | null }>({ issue: null });

const titleOf = (root: string, number: string) => [...domains.get().backlog, ...domains.get().tasks].find((row) => row.root === root && String(row.number ?? row.issue) === number)?.title ?? '';

// An issue to start goes into the home as a badge, its project chosen, the Dashboard shown and its Send focused.
export function startInHome({ root, number, title = '' }: Row) {
  (globalThis.document?.activeElement as HTMLElement | null | undefined)?.blur();
  if (shown().view !== 'dashboard') leaveFor('dashboard');
  else go({ task: '', item: null });
  homeIssue.set({ issue: { root, number, title: title || titleOf(root, number) || `#${number}`, pick: true } });
  globalThis.requestAnimationFrame?.(() => document.querySelector<HTMLElement>('.dash-home .dash-send')?.focus());
}

const SLASH_MOST = 8;
const slashRank = (issue: Row) => (issue.next ? 0 : issue.mine === '1' ? 1 : 2);

// Typed after a "/" in the home's text: the project's backlog issues not started yet, matched on their number or their
// words, Next's first in its order, then yours, then the newest; null when the text is not a "/" command.
export function slashIssues(backlog: Row[], root: string, text: string): Row[] | null {
  if (!text.startsWith('/') || text.includes('\n')) return null;
  const words = text.slice(1).trim().toLowerCase().replace(/^#/, '').split(/\s+/).filter(Boolean);
  return backlog
    .filter((issue) => issue.root === root && issue.started !== '1')
    .filter((issue) => words.every((word) => String(issue.number).startsWith(word) || (issue.title ?? '').toLowerCase().includes(word)))
    .sort((a, b) => slashRank(a) - slashRank(b) || Number(a.next || 0) - Number(b.next || 0) || Number(b.number) - Number(a.number))
    .slice(0, SLASH_MOST);
}
