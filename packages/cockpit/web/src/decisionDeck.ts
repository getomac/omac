// A decision card once answered (#1743, #2083): which way it leaves, when its place is free, when it comes back, and in
// which order the cards wait. cardStore.tsx keeps it, the lists and To do draw it.

export type ExitSide = 'right' | 'left';
// What answers a card, whatever its kind: a proposal's (accept, self, retry, group for Accept all, refuse), a task's point
// (approve, allow, answer, refuse, deny), the To-do feed's (dismiss, later).
export type DeckAnswer = string;

// Accepting moves the work on: Merge, Start, Send, Done, Hand to the agent, Reply… Anything else (Refuse, Send back, Later, Dismiss), and what
// is not known yet, goes left.
const ACCEPTING = new Set(['accept', 'self', 'retry', 'agent', 'group', 'approve', 'allow', 'answer']);

export const exitSide = (answer: DeckAnswer): ExitSide => (ACCEPTING.has(answer) ? 'right' : 'left');

// A project's decisions: the tasks' points first, as each holds an agent up, the oldest on top; then the proposals in the
// order they came (their ids).
export function deckOrder({ points, proposals }: { points: { id: string; since: number }[]; proposals: number[] }): string[] {
  return [
    ...[...points].sort((left, right) => left.since - right.since).map((point) => `point:${point.id}`),
    ...[...proposals].sort((left, right) => left - right).map((id) => `proposal:${id}`),
  ];
}

// A card answered: GONE, its slide is over and its place free, whatever the Core has said by then; TAKEN, its answer is
// recorded; ERROR, why it was not done: the card is back. PUT_OFF: only put off or set aside, the feed's marks say until
// when. DOING says what goes on meanwhile, in the project ROOT.
export type Answered = { side: ExitSide; gone: boolean; taken: boolean; error: string; putOff: boolean; doing: string; root: string };
export type AnsweredCards = Record<string, Answered>;

const without = (cards: AnsweredCards, key: string): AnsweredCards => {
  const { [key]: _forgotten, ...rest } = cards;
  return rest;
};

export const answeredCard = (cards: AnsweredCards, key: string, { answer, doing, root, gone = false }: { answer: DeckAnswer; doing: string; root: string; gone?: boolean }): AnsweredCards =>
  ({ ...cards, [key]: { side: exitSide(answer), gone, taken: false, error: '', putOff: answer === 'later' || answer === 'dismiss', doing, root } });
export const slidCard = (cards: AnsweredCards, key: string): AnsweredCards =>
  (cards[key] && !cards[key].error && !cards[key].gone ? { ...cards, [key]: { ...cards[key], gone: true } } : cards);
export const takenCard = (cards: AnsweredCards, key: string): AnsweredCards => (cards[key] ? { ...cards, [key]: { ...cards[key], taken: true } } : cards);
// Not done: back in its place with the reason, or as it was without one (told elsewhere).
export const failedCard = (cards: AnsweredCards, key: string, error: string): AnsweredCards =>
  (!cards[key] ? cards : error ? { ...cards, [key]: { ...cards[key], gone: false, taken: false, error } } : without(cards, key));

// The one rule of the place a card holds, which the lists and every count read: none once it slid off, unless it came back.
export const awayCards = (cards: AnsweredCards): Set<string> => new Set(Object.keys(cards).filter((key) => cards[key].gone));
// Whether a question answered leaves its chat: from there (OWN) or from a list (ELSEWHERE), it stays away while it is sent
// and once it is taken, until the Core withdraws it; not taken, it is back.
export const askAway = (own: Answered | undefined, elsewhere: Answered | undefined): boolean => (own ? own.gone && !own.error : !!elsewhere && !elsewhere.error);
export const isBack = (card: Answered | undefined) => !!card?.error;

// What the data says of the cards answered. A proposal's answer is recorded before its run ends (#1703): its card is
// followed until then, and comes back if the run fails. LISTED: the keys that still wait in the data; a card taken stays
// away while it is, so it never shows again between the Core's answer and the next read.
export type CardRun = { state: string; handed?: string; result?: string };
const RUNNING = new Set(['accepted', 'modified']);
// A question answered in its chat (AskCard.tsx) is in no list: its chat follows it.
export const CHAT_CARD = 'chat:';
export function followedCards(cards: AnsweredCards, listed: Set<string>, runs: Map<string, CardRun>, failure = ''): AnsweredCards {
  let next = cards;
  for (const [key, card] of Object.entries(cards)) {
    if (key.startsWith(CHAT_CARD)) continue;
    const run = runs.get(key);
    if (card.putOff && card.taken) {
      if (card.gone) next = without(next, key);
      continue;
    }
    if (card.error) {
      if (run ? run.state !== 'pending' && run.state !== 'failed' : !listed.has(key)) next = without(next, key);
      continue;
    }
    if (!card.taken) continue;
    if (run?.state === 'failed') next = failedCard(next, key, run.result || failure);
    else if (card.gone && (run ? run.state !== 'pending' && (!RUNNING.has(run.state) || !!run.handed) : !listed.has(key))) next = without(next, key);
  }
  return next;
}

// What goes on for the cards of ROOTS that left, one line each.
export const doingNow = (cards: AnsweredCards, roots: string[]): string[] =>
  Object.values(cards).filter((card) => card.gone && card.doing && roots.includes(card.root)).map((card) => card.doing);

// The rows drawn: those listed, and each one that still slides off or closes (STAYING) where it stood in the last drawing.
export function keptPlaces(before: string[], listed: string[], staying: Set<string>): string[] {
  const rows = [...listed];
  before.forEach((key, at) => {
    if (rows.includes(key) || !staying.has(key)) return;
    const above = before.slice(0, at).reverse().find((one) => rows.includes(one));
    rows.splice(above === undefined ? 0 : rows.indexOf(above) + 1, 0, key);
  });
  return rows;
}
