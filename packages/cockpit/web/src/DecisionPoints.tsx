import { type ReactNode, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, toast } from './api.ts';
import { GestureButtons } from './cardGestures.tsx';
import { DecisionCard, type DecisionTone } from './DecisionCard.tsx';
import { ChoiceList } from './ChoiceList.tsx';
import { answerRows } from './answerOption.ts';
import type { CardGesture } from './cardGestures.tsx';
import { pointKey, useAnswered, useCardStore, useDraft, useLeave, type CardWords } from './cardStore.tsx';
import { Markdown } from './conversation/Markdown.tsx';
import { DraftText } from './DraftText.tsx';
import type { IconName } from './icons.tsx';
import { FreeAnswer } from './FreeAnswer.tsx';
import { usePlanAnswers } from './PlanAnswers.tsx';
import { planSynthesis } from './planBrief.ts';
import { language, t } from './i18n.ts';
import { cardsOf, isSentBack, type Announcement, type CardDecided, type CardPoint, type DecisionCards, type PointCard, type PointKind, type PointRef } from './decisionPoints.ts';

export type DecisionBody = { id: string; decision: 'approve' | 'refuse' | 'answer' | 'allow' | 'deny'; choice?: string; text?: string };
// Where the cards read the points of a project and send a decision: the Core, or a demo's own.
export type DecisionSource = {
  useCards: (root: string) => DecisionCards;
  answer: (root: string, body: DecisionBody) => Promise<DecisionCards>;
};

const EMPTY: DecisionCards = { points: [], decided: [] };
// Read again often while a point waits (its agent may move on, or Needs you decide it), seldom otherwise.
const WAITING_MS = 5000;
const QUIET_MS = 30000;

export const coreDecisions: DecisionSource = {
  useCards: (root) => useQuery({
    queryKey: ['decisions', root],
    queryFn: () => api<DecisionCards & { ok?: boolean }>(`/api/decisions?root=${encodeURIComponent(root)}`),
    refetchInterval: (query) => (query.state.data?.points?.length ? WAITING_MS : QUIET_MS),
  }).data ?? EMPTY,
  answer: async (root, body) => {
    const answer = await api<DecisionCards & { ok?: boolean; error?: string }>('/api/decisions/answer', { root, ...body });
    if (!answer.ok) throw new Error(answer.error || t('decision.not_taken'));
    return answer;
  },
};

const KIND: Record<PointKind, () => string> = {
  plan: () => t('decision.kind.plan'),
  question: () => t('decision.kind.question'),
  permission: () => t('decision.kind.permission'),
  report: () => t('decision.kind.report'),
};

const DECIDED: Record<string, { text: () => string; tone: DecisionTone }> = {
  approve: { text: () => t('decision.approved'), tone: 'done' },
  refuse: { text: () => t('decision.refused'), tone: 'refused' },
  answer: { text: () => t('decision.answered'), tone: 'done' },
  allow: { text: () => t('decision.allowed'), tone: 'done' },
  deny: { text: () => t('decision.denied'), tone: 'refused' },
};

// The word of a decision taken, and its tone: a plan refused with a text reads « Sent back » (#1993).
export const decidedLook = (decision: string, text = ''): { word: string; tone: DecisionTone } =>
  isSentBack(decision, text) ? { word: t('decision.sent_back'), tone: 'done' } : { word: DECIDED[decision]?.text() ?? decision, tone: DECIDED[decision]?.tone ?? 'done' };

const labelOf = (ref: PointRef) => [KIND[ref.kind]?.() ?? ref.kind, ref.number ? `#${ref.number}` : ''].filter(Boolean).join(' · ');
const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit' });

// The Bash command a permission asks for (`Bash CMD`, as the Core reads its menu), else its first line.
const permissionLine = (text: string) => {
  const first = text.split('\n').find((line) => line.trim()) ?? '';
  return first.replace(/^Bash\s+/, '').replace(/^\((.*)\)$/, '$1');
};

const WORDS: Record<DecisionBody['decision'], () => string> = {
  approve: () => t('card.done.approve'), refuse: () => t('card.done.plan_refused'), answer: () => t('card.done.answer'), allow: () => t('card.done.allow'), deny: () => t('card.done.deny'),
};
const wordsOf = ({ decision, text }: Omit<DecisionBody, 'id'>): CardWords => ({ doing: t('card.doing.agent'), done: isSentBack(decision, text) ? t('card.done.sent_back') : WORDS[decision]() });

// A point's gestures in order, for its card whole, its row in a list and the card in large, with the texts begun on it
// (cardStore.tsx). A question answered in large (LARGE) sends what is written, else the answer picked, the recommended one
// picked at first; from a row it only opens the card, never answered unread.
export function usePointAnswers(point: CardPoint, send: (body: Omit<DecisionBody, 'id'>) => Promise<unknown>, large = false) {
  const leave = useLeave();
  const key = pointKey(point.id);
  const store = useCardStore();
  const back = useAnswered(key)?.error ?? '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useDraft(key, 'text', '');
  const rows = answerRows(point.choices, point.opinion);
  const [picked, setPicked] = useDraft(key, 'picked', rows.find((one) => one.lead)?.id ?? '');
  const decide = async (body: Omit<DecisionBody, 'id'>) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await leave(body.decision, () => send(body), wordsOf(body));
      return true;
    } catch (failed) {
      if (!store.get().answered[key]) setError((failed as Error).message);
      toast((failed as Error).message, true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  // What is sent: the words once they are written, until an answer is picked again.
  const [own, setOwn] = useDraft(key, 'own', !!text.trim());
  const written = own || !rows.length ? text.trim() : '';
  const pick = (choice: string) => {
    setPicked(choice);
    setOwn(false);
  };
  const write = (words: string) => {
    setText(words);
    setOwn(!!words.trim());
  };
  const plan = usePlanAnswers(point, busy, decide, large);
  const gesture = (name: string, label: string, icon: IconName, body: Omit<DecisionBody, 'id'>, more: Partial<CardGesture> = {}): CardGesture => ({ key: name, label, icon, disabled: busy, run: () => void decide(body), ...more });
  const gestures = point.kind === 'plan' ? plan.gestures : point.kind === 'permission' ? [
    gesture('allow', t('decision.allow'), 'check', { decision: 'allow' }, { tone: 'primary' }),
    gesture('deny', t('decision.deny'), 'close', { decision: 'deny' }),
  ] : [
    gesture('answer', t('decision.send'), 'reply', written ? { decision: 'answer', text } : { decision: 'answer', choice: picked }, { tone: 'primary', opens: rows.length ? 'card' : 'field', disabled: busy || (large && !written && !picked), ...(!large && { run: () => undefined }) }),
  ];
  return { busy, error: error || back, decide, plan, gestures, rows, text, write, picked: written ? '' : picked, pick };
}

// A point waiting, on its card: Approve / Refuse a plan or send it back with a correction (PlanAnswers.tsx), Allow / Deny a permission, a question's choices and a free answer;
// ASIDE, what a place adds after its buttons; FOOTER, what it adds under them (the To-do feed's Later and thumbs). SEND
// takes the decision to the Core and throws when it is not taken: in a list the card leaves at the click and comes back
// with the reason (#1743). LARGE (#2083): the card in large, the plan whole, a question answered by the button at its foot.
export function Waiting({ point, send, aside, footer, large = false, facts, extra = [], later }: { point: CardPoint; send: (body: Omit<DecisionBody, 'id'>) => Promise<unknown>; aside?: ReactNode; footer?: ReactNode; large?: boolean; facts?: [string, ReactNode][]; extra?: CardGesture[]; later?: CardGesture }) {
  const { busy, error, decide, plan, gestures, rows, text, write, picked, pick } = usePointAnswers(point, send, large);
  const label = labelOf(point);
  const opinion = point.opinion ? <><b>{t('decision.opinion')}</b> {point.opinion}</> : undefined;
  const note = point.critical ? t('decision.critical', { why: point.critical }) : undefined;
  const failed = error || undefined;
  const shared = { tone: 'pending' as const, label, opinion, note, error: failed, footer, facts, large: large ? { gestures: [...gestures, ...extra], later } : undefined };
  if (point.kind === 'plan') {
    // Its synthesis read on the card, which scrolls (#1743); the whole plan folded under it.
    const summary = planSynthesis(point.text, []).summary;
    return (
      <DecisionCard {...shared} title={large ? point.title || `#${point.number}` : undefined} sentence={large ? t('card.plan_waits') : t('decision.plan_sentence', { title: point.title || `#${point.number}` })}
        details={large ? undefined : <pre>{point.text}</pre>} detailsLabel={t('decision.plan_details')}
        buttons={<GestureButtons gestures={gestures}>{aside}</GestureButtons>}>
        {point.feedback?.trim() && !large ? plan.field : null}
        {large ? <section className="decision-section">{/^\s*#/.test(point.text) ? null : <h4>{t('decision.plan_details')}</h4>}<div className="decision-plan-text"><Markdown text={point.text} /></div></section>
          : summary.length ? <ul className="decision-plan-summary">{summary.map((line) => <li key={line}>{line}</li>)}</ul> : null}
        {point.feedback?.trim() && !large ? null : plan.field}
      </DecisionCard>
    );
  }
  if (point.kind === 'permission') {
    const line = permissionLine(point.text);
    return (
      <DecisionCard {...shared} title={point.title} sentence={<>{t('decision.permission_sentence')} <code>{line}</code></>}
        details={point.text.trim() !== line ? <pre>{point.text}</pre> : undefined} detailsLabel={t('decision.details')} detailsOpen={large}
        buttons={<GestureButtons gestures={gestures}>{aside}</GestureButtons>} />
    );
  }
  // A question (#1852): its answers, the recommended one first (Enter takes it in To do).
  return (
    <DecisionCard {...shared} title={point.title} sentence={point.text || t('decision.no_text')} buttons={aside}>
      {rows.length ? <ChoiceList choices={rows} disabled={busy} {...(large && { picked, label: t('card.your_answer') })} onPick={(choice) => (large ? pick(choice.id) : decide({ decision: 'answer', choice: choice.id }))} /> : null}
      {large ? <DraftText label={rows.length ? t('card.own_words') : t('card.your_answer')} hint={rows.length ? t('card.own_words_hint') : ''} placeholder={t('ask.other_placeholder')} value={text} disabled={busy} onChange={write} />
        : <FreeAnswer keep={pointKey(point.id)} label={t('decision.send')} onSend={(sent) => decide({ decision: 'answer', text: sent })} />}
    </DecisionCard>
  );
}

function Decided({ named, decided }: { named: PointRef; decided: CardDecided }) {
  const shown = decidedLook(decided.decision, decided.choice);
  const who = decided.by === 'user' ? t('decision.by_you', { at: clock(decided.at) }) : t('decision.by_companion', { quote: decided.quote, at: clock(decided.at) });
  return <DecisionCard tone={shown.tone} label={labelOf(named)} state={shown.word} sentence={decided.choice || decided.reason} note={who} />;
}

function Card({ card, root, source }: { card: PointCard; root: string; source: DecisionSource }) {
  const client = useQueryClient();
  if (card.state === 'decided') return <Decided named={card.ref} decided={card.decided} />;
  if (card.state === 'gone') return <DecisionCard tone="settled" label={labelOf(card.ref)} state={t('decision.settled')} sentence={t('decision.settled_sentence')} />;
  const point = card.point;
  const send = async (body: Omit<DecisionBody, 'id'>) => {
    const cards = await source.answer(root, { id: point.id, ...body });
    client.setQueryData(['decisions', root], cards);
  };
  return <Waiting point={point} send={send} />;
}

// The cards of the points one "[omac] Waiting on the user" line names, in the companion's chat (#1513): a click decides a
// point as the task's own card does, with no relay by the companion; a point decided elsewhere follows.
export function DecisionPoints({ root, said, all, source = coreDecisions }: { root: string; said: Announcement; all: Announcement[]; source?: DecisionSource }) {
  const cards = source.useCards(root);
  return <>{cardsOf(said, all, cards).map((card) => <Card key={card.key} card={card} root={root} source={source} />)}</>;
}
