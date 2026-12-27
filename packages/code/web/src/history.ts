// omac — the Agents' History (#1560) without React: one list of what is over, the latest first. The finished tasks
// (their recaps), what moved in the tasks (#1340), the inbox's messages archived, and the cards of To do settled or set
// aside before today (places.ts: a card stays struck through in To do until the evening). Each row: when, what, its
// type, its issue.
import type { HistoryFilter } from '@omac/cockpit/web/places.ts';
import { roomOf } from '@omac/cockpit/web/places.ts';

export type HistoryKind = Exclude<HistoryFilter, 'all'>;
export type HistoryRow = { key: string; kind: HistoryKind; at: number; title: string; root: string; number: number | null; what: string };

type Recap = { root: string; number: number; ts: number; recap: { issue?: { title?: string } | null; outcome?: string } };
type Event = { id: string; root: string; number: number | null; kind: string; title: string; at: number };
type Message = { id: number; at: number; root: string; number: number | null; title: string; archived: boolean };
type Proposal = { id: number; root: string; why: string; state: string; answered: number | null };
type Mark = { key: string; title: string; dismissedAt: number | null };

export type HistoryInputs = { recaps: Recap[]; events: Event[]; archived: Message[]; proposals: Proposal[]; marks: Mark[]; now: number };

export function historyRows({ recaps, events, archived, proposals, marks, now }: HistoryInputs): HistoryRow[] {
  const rows: HistoryRow[] = [
    ...recaps.map((row) => ({ key: `done:${row.root}#${row.number}`, kind: 'done' as const, at: row.ts, title: row.recap.issue?.title || `#${row.number}`, root: row.root, number: row.number, what: row.recap.outcome ?? 'merged' })),
    ...events.map((event) => ({ key: `events:${event.id}`, kind: 'events' as const, at: event.at, title: event.title, root: event.root, number: event.number, what: event.kind })),
    ...archived.filter((message) => roomOf({ kind: 'message', archived: message.archived }) === 'history')
      .map((message) => ({ key: `messages:${message.id}`, kind: 'archived' as const, at: message.at, title: message.title, root: message.root, number: message.number, what: 'archived' })),
  ];
  const settled = proposals.filter((proposal) => proposal.state !== 'pending' && roomOf({ kind: 'proposal', settledAt: proposal.answered }, now) === 'history');
  rows.push(...settled.map((proposal) => ({ key: `proposal:${proposal.id}`, kind: 'cards' as const, at: proposal.answered ?? 0, title: proposal.why, root: proposal.root, number: null, what: proposal.state })));
  const taken = new Set(settled.map((proposal) => `proposal:${proposal.id}`));
  const dismissed = marks.filter((mark) => mark.dismissedAt != null && !taken.has(mark.key) && roomOf({ kind: 'proposal', settledAt: mark.dismissedAt }, now) === 'history');
  rows.push(...dismissed.map((mark) => ({ key: mark.key, kind: 'cards' as const, at: mark.dismissedAt ?? 0, title: mark.title, root: '', number: null, what: 'dismissed' })));
  return rows.sort((left, right) => right.at - left.at || left.key.localeCompare(right.key));
}

export const filteredHistory = (rows: HistoryRow[], filter: HistoryFilter) => (filter === 'all' ? rows : rows.filter((row) => row.kind === filter));
