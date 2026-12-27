import { useQuery } from '@tanstack/react-query';
import { api, toast } from './api.ts';
import { t } from './i18n.ts';
import { queryClient } from './query.ts';
import type { Task } from './types.ts';

// The incoming triage (#1507, docs/TRIAGE.md) as To read's folders show it (Mailbox.tsx, #1760): what it kept to know and
// what it ignored, each item its one-sentence summary, its last author and the link to its source (never its body);
// one click reclassifies it, an item reclassified « to decide » is prepared at the preparation's next run.

export type TriageVerdict = 'ignore' | 'inform' | 'decide';
export type TriageSource = { root: string; source: string; cursor: string; polledAt: number | null; error: string };
export type TriageItem = {
  id: number; root: string; source: string; externalId: string; link: string; subject: string; lastFrom: string; addressed: string;
  summary: string; at: number; verdict: TriageVerdict; confidence: number; category: string; reason: string; state: string; settledBy: string;
  handedTo?: string; handedAt?: number | null; deliveredAt?: number | null; updated?: number;
};

// What the user has to know of an item handed to the companion of its project (#1885): back (delivered and left without
// an answer: signalled, the triage drafts nothing), lost (never delivered: the companion stopped, its queue stuck;
// signalled too), none (the companion settled it without a card), waiting (a card of that project already waited on its
// thread). null: not handed, still with the companion (#1984: nothing for the user to do), or ready (its card says it).
export type Handed = 'back' | 'lost' | 'none' | 'waiting';
export function handedState(item: TriageItem): Handed | null {
  if (!item.handedTo || item.state === 'handed') return null;
  if (item.state === 'back') return item.deliveredAt ? 'back' : 'lost';
  if (item.settledBy === 'route') return 'waiting';
  if (item.settledBy === 'companion' && item.verdict !== 'decide') return 'none';
  return null;
}
export type TriageView = { sources: TriageSource[]; items: Record<TriageVerdict, TriageItem[]>; tokens: { runs: number; input: number; output: number; costUsd: number } };

const EMPTY: TriageView = { sources: [], items: { ignore: [], inform: [], decide: [] }, tokens: { runs: 0, input: 0, output: 0, costUsd: 0 } };
const KEY = ['triage'];

export const useTriage = () => useQuery({ queryKey: KEY, queryFn: () => api<TriageView & { ok?: boolean }>('/api/triage'), refetchInterval: 60_000 }).data ?? EMPTY;

const SOURCE_NAMES: Record<string, () => string> = { gmail: () => t('triage.source.gmail'), calendar: () => t('triage.source.calendar'), asana: () => t('triage.source.asana'), slack: () => t('triage.source.slack') };
export const sourceName = (source: string) => SOURCE_NAMES[source]?.() ?? source;

// A source's link as the poll gave it, kept only when it is http(s): never a javascript: or data: address.
export const sourceLink = (link: string) => (/^https?:\/\//i.test(link) ? link : '');

export const projectName = (root: string, tasks: Task[]) => tasks.find((task) => task.root === root)?.project || root.split('/').filter(Boolean).pop() || '';
const MOVED: Record<TriageVerdict, () => string> = { decide: () => t('triage.moved.decide'), inform: () => t('triage.moved.inform'), ignore: () => t('triage.moved.ignore') };

// The user closes a message handed to a companion still without its card (#1913): done by them, or ignored.
export async function closeHanded(item: TriageItem, closing: 'done' | 'ignore') {
  const answer = await api<{ ok?: boolean; output?: string }>('/api/triage/handed', { id: item.id, closing });
  if (!answer.ok) throw new Error(answer.output || t('triage.not_taken'));
  await queryClient.invalidateQueries({ queryKey: KEY });
  const title = item.subject || item.summary;
  toast(closing === 'done' ? t('todo.handed.closed_done', { title }) : t('todo.handed.closed_ignore', { title }));
}

export async function reclassify(item: TriageItem, verdict: TriageVerdict) {
  const answer = await api<{ ok?: boolean; output?: string }>('/api/triage/item', { id: item.id, verdict });
  if (!answer.ok) throw new Error(answer.output || t('triage.not_taken'));
  await queryClient.invalidateQueries({ queryKey: KEY });
  toast(MOVED[verdict]());
}
