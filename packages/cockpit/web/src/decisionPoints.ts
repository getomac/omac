// The points omac says wait on the user in the companion's chat ("[omac] Waiting on the user: #12 plan, #14 question"),
// read from its messages, each placed under the entry that shows it, and matched with what the Core says of it now
// (/api/decisions, #1513): still waiting (the latest naming of it only), decided (by whom), or gone (decided elsewhere).

export type PointKind = 'plan' | 'question' | 'permission' | 'report';
export type PointRef = { number: number | null; kind: PointKind };
export type Announcement = { id: string; index: number; time: number; refs: PointRef[] };
export type CardPoint = {
  id: string; path: string; root: string; number: number; title: string; agent: string; kind: PointKind; text: string; choices: string[];
  since: number; critical: string; opinion: string; feedback?: string;
};
export type CardDecided = { id: number; point: string; number: number | null; kind: string; decision: string; choice: string; quote: string; by: 'user' | 'companion'; at: number; reason: string };
export type DecisionCards = { points: CardPoint[]; decided: CardDecided[] };
export type PointCard = { ref: PointRef; key: string } & ({ state: 'waiting'; point: CardPoint } | { state: 'decided'; decided: CardDecided } | { state: 'gone' });

type Said = { id?: string | number; text: string; time?: number };

const WAITING = /\[omac\] Waiting on the user: ([^\n]*)/;
const REF = /(?:#([0-9]+)|a task) (plan|question|permission|report)\b/g;

export function refsOf(text: string): PointRef[] {
  const listed = WAITING.exec(text)?.[1];
  if (!listed) return [];
  return [...listed.matchAll(REF)].map((match) => ({ number: match[1] ? Number(match[1]) : null, kind: match[2] as PointKind }));
}

export function announcements(messages: Said[]): Announcement[] {
  return messages.flatMap((message, index) => {
    const refs = refsOf(message.text ?? '');
    return refs.length ? [{ id: String(message.id ?? index), index, time: message.time ?? 0, refs }] : [];
  });
}

// Each announcement under the entry that shows it: the last entry whose messages come at or before it in the chat (an
// announcement hidden with omac's lines goes under the entry before it). ENTRY_IDS: the ids of each entry's messages.
export function placed(messages: Said[], entryIds: (string | number | undefined)[][], said: Announcement[]): Map<number, Announcement[]> {
  const indexOf = new Map(messages.map((message, index) => [String(message.id ?? index), index]));
  const ends = entryIds.map((ids) => Math.max(-1, ...ids.filter((id) => id !== undefined).map((id) => indexOf.get(String(id)) ?? -1)));
  const byEntry = new Map<number, Announcement[]>();
  for (const one of said) {
    let at = 0;
    ends.forEach((end, entry) => {
      if (end >= 0 && end <= one.index) at = entry;
    });
    byEntry.set(at, [...(byEntry.get(at) ?? []), one]);
  }
  return byEntry;
}

const same = (ref: PointRef, number: number | null, kind: string) => ref.kind === kind && (ref.number ?? 0) === (number || 0);

// The cards of one announcement: a point still waiting shows under the latest announcement naming it; one decided since
// the announcement shows its decision; else it was settled elsewhere (the task, its agent, Needs you).
export function cardsOf(one: Announcement, all: Announcement[], cards: DecisionCards): PointCard[] {
  return one.refs.map((ref, position) => {
    const key = `${one.id}-${position}`;
    const later = all.some((other) => other.index > one.index && other.refs.some((each) => same(each, ref.number, ref.kind)));
    const point = cards.points.find((each) => same(ref, each.number, each.kind));
    if (point && !later) return { ref, key, state: 'waiting', point };
    const decided = cards.decided.filter((each) => same(ref, each.number, each.kind) && each.at >= one.time - 60)[0];
    if (decided) return { ref, key, state: 'decided', decided };
    return { ref, key, state: 'gone' };
  });
}

// How a plan is answered from its card (#1993), wherever it shows, the primary button first: the correction the companion
// drafted leads when there is one, Approve and Refuse after it; else Approve.
export type PlanAnswer = 'send_back' | 'approve' | 'refuse';
export const planAnswers = (feedback = ''): PlanAnswer[] => (feedback.trim() ? ['send_back', 'approve', 'refuse'] : ['approve', 'refuse']);

// What an answer sends: TEXT, the field of the card, goes with Send back (the companion's correction as changed) or, on a
// plan without one, with Refuse (what the user wants changed, if they said it).
export function planDecision(answer: PlanAnswer, feedback: string | undefined, text: string): { decision: 'approve' | 'refuse'; text?: string } {
  if (answer === 'approve') return { decision: 'approve' };
  const sent = answer === 'send_back' || !feedback?.trim() ? text.trim() : '';
  return sent ? { decision: 'refuse', text: sent } : { decision: 'refuse' };
}

// Whether a point of the lists is the question its chat shows, by their words: the lists may still have the one before.
const folded = (text: string) => text.replace(/\s+/g, ' ').trim();
export const sameAsk = (point: string, asked: string) => folded(point) === folded(asked);

// A plan refused with a text is sent back: its agent corrects it.
export const isSentBack = (decision: string, text = '') => decision === 'refuse' && !!text.trim();
