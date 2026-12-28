import { type ReactNode, useState } from 'react';
import { type CardGesture, GestureButtons } from './cardGestures.tsx';
import { type CardWords, clearDrafts, useAnswered, useCardStore, useDraft, useLeave } from './cardStore.tsx';
import { useQuery } from '@tanstack/react-query';
import { api, toast } from './api.ts';
import { Button } from './Button.tsx';
import { eventAcceptWord } from './EventForm.tsx';
import { domains } from './data.ts';
import { t, tGiven } from './i18n.ts';
import { useSelector } from './store.ts';
import { DecisionCard, type DecisionTone } from './DecisionCard.tsx';
import { FORM_KINDS, ProposalForm } from './ProposalForm.tsx';
import { Glyph, type IconName } from './icons.tsx';
import { projectName } from './TriageFolder.tsx';
import { URLS, linkName } from './deckCard.ts';
import './ProposalCard.css';

export type ProposalState = 'pending' | 'accepted' | 'modified' | 'refused' | 'done' | 'failed' | 'replaced';
export type ProposalField = { label: string; key?: string; editable?: boolean; multiline?: boolean; required?: boolean };
export type ProposalKindView = { title: string; key?: string; fields: Record<string, ProposalField> };
export type AgentProposal = {
  id: number; root: string; path: string; source: string; kind: string; fields: Record<string, string>; proposed: Record<string, string> | null;
  why: string; group: string; state: ProposalState; result: string; by: string; created: number; answered: number | null; ranAt: number | null;
  question?: string; reply?: string; importance?: number; dueAt?: number | null; itemId?: number | null; say?: { key: string; params: Record<string, string> } | null;
  // Where an action for the user handed to the agent stands, as the Core's one rule says (handedStage, #1857).
  handed?: 'agent' | 'agent_done' | 'returned' | '';
  // omac stopped during its run and cannot tell whether it was done (settleInterrupted, #1988): yours to retry or dismiss.
  undecided?: boolean;
  // Done, but what it launched waits for its worker (#2119).
  waits?: boolean;
};
export type AgentProposals = { proposals: AgentProposal[]; kinds: Record<string, ProposalKindView> };
export type ProposalDecision = 'accept' | 'refuse' | 'self' | 'retry' | 'agent';
// Where the card reads its proposals and sends the answers: the Core, or a demo's own.
export type ProposalSource = {
  useProposals: () => AgentProposals;
  load: (id: number) => Promise<AgentProposals>;
  answer: (id: number, decision: ProposalDecision, fields?: Record<string, string>, reply?: string) => Promise<AgentProposal[]>;
  acceptGroup: (group: string) => Promise<AgentProposal[]>;
};

const EMPTY: AgentProposals = { proposals: [], kinds: {} };

// A kind a brick above draws itself (#1597, the code brick's task): its body in place of the fields, the choices in it written
// to the draft at once (DRAFT, null once answered) and sent with Accept, named by ACCEPT wherever the card shows; Edit opens
// what EDITING lets write.
// COMPACT: the card in a chat, its body in short, the rest in To do behind Details.
// LARGE: the card in large (#2083), nothing folded.
// OPENED: an action of answer open was pressed (#1878: « Create » a secret asked for): the body draws its own form, which
// answers the card itself, and ONCLOSE folds it.
export type ProposalBodyProps = { proposal: AgentProposal; kind: ProposalKindView; draft: Record<string, string> | null; onDraft: (name: string, value: string) => void; editing: boolean; compact?: boolean; opened?: boolean; onClose?: () => void; large?: boolean };
// REFUSE names the refusal (a merge card's « Send back with feedback », #1734); REFUSE_NEEDS_REPLY has it open a field
// first, its text sent with the refusal and the button kept off while it is empty.
// DECK: the card as a row of a list (#2083, DecisionList.tsx): the word of its kind, its title, the opinion in a few words
// and the link it opens. WORDS: what goes on once it is answered (REPLY, the text sent with a refusal), and OUTCOME what
// its run did. FACTS: what stands beside it in large, a name and a value each.
export type ProposalDeck = { label: (proposal: AgentProposal) => string; title?: (proposal: AgentProposal) => string; opinion?: (proposal: AgentProposal) => string; link?: (proposal: AgentProposal) => string };
export type CardFact = [name: string, value: ReactNode];
// A card of a task's end (#1852) leads with its verdict: LABEL and SENTENCE take the card's label and sentence (the agent's
// why left out) under its TITLE, what was worked on; ACTIONS, when given, are its buttons while it waits, the first the one Enter takes: each accepts (with the
// fields it sets, over the draft), refuses (with its reply: a merge card sends back the feedback drafted) or opens the
// body's own form (OPENED); RETRY lets a failed run be tried again from the card.
export type ProposalAction = { label: string; icon?: IconName; answer: 'accept' | 'refuse' | 'open'; tone?: 'primary' | 'secondary' | 'ghost' | 'danger'; fields?: Record<string, string>; reply?: string };
export type ProposalBody = {
  Body: (props: ProposalBodyProps) => ReactNode; accept: () => string; editable?: (proposal: AgentProposal) => boolean;
  refuse?: () => string; refuseNeedsReply?: boolean; deck?: ProposalDeck; icon?: IconName;
  // In large, the refusal that sends nothing, in full (« Do not merge »); the one that needs a reply has its field there.
  decline?: () => string;
  words?: (proposal: AgentProposal, answer: ProposalDecision, reply: string) => CardWords | null; outcome?: (proposal: AgentProposal) => string;
  facts?: (proposal: AgentProposal) => CardFact[];
  label?: (proposal: AgentProposal) => string; title?: (proposal: AgentProposal) => string; sentence?: (proposal: AgentProposal) => ReactNode;
  actions?: (proposal: AgentProposal, draft: Record<string, string> | null) => ProposalAction[] | null; retry?: boolean;
  // The card has its own Later (#1923: a reminder sets itself again): To do leaves out the feed's.
  ownLater?: boolean;
  // Its body shows what the proposal comes from (#2062: the messages a skill was made of): no Details under it.
  ownSource?: boolean;
};
const BODIES = new Map<string, ProposalBody>();
export function registerProposalBody(kind: string, body: ProposalBody) {
  BODIES.set(kind, body);
}
export const proposalBody = (kind: string) => BODIES.get(kind);

// The proposal's id, from the call's result (`proposal N: …`, or `cockpit action N: …` before #1469, its id kept).
export const proposalId = (result: unknown): number | null => {
  const match = typeof result === 'string' ? /^(?:proposal|cockpit action) ([0-9]+):/.exec(result.trim()) : null;
  return match ? Number(match[1]) : null;
};

// The card's number as the agents quote it (« proposal 489 », #1858): the one label every view shows beside its kind.
export function ProposalNumber({ id }: { id: number }) {
  return <span className="proposal-number" title={t('proposal.number_title', { id })}>{t('proposal.number', { id })}</span>;
}

// The answered proposals put in the domain at once, before the server's next beat.
const merge = (answered: AgentProposal[]) => {
  const current = domains.get().agentProposals ?? EMPTY;
  const byId = new Map(current.proposals.map((one) => [one.id, one]));
  for (const one of answered) byId.set(one.id, one);
  domains.set({ agentProposals: { ...current, proposals: [...byId.values()].sort((a, b) => a.id - b.id) } });
};

const posted = async <T,>(path: string, body: unknown, pick: (answer: T) => AgentProposal[]) => {
  const answer = await api<T & { ok?: boolean; output?: string }>(path, body);
  if (!answer.ok) throw new Error(answer.output || t('proposal.not_taken'));
  const answered = pick(answer);
  merge(answered);
  return answered;
};

export const coreProposals: ProposalSource = {
  useProposals: () => useSelector(domains, (state) => state.agentProposals) ?? EMPTY,
  load: async (id) => {
    const answer = await api<{ ok?: boolean; proposal?: AgentProposal; kind?: ProposalKindView | null }>(`/api/agent-proposals/${id}`);
    return answer.proposal ? { proposals: [answer.proposal], kinds: answer.kind ? { [answer.proposal.kind]: answer.kind } : {} } : EMPTY;
  },
  answer: (id, decision, fields, reply) => posted<{ proposal: AgentProposal }>('/api/agent-proposals/answer', { id, decision, ...(fields ? { fields } : {}), ...(reply?.trim() ? { reply } : {}) }, (answer) => [answer.proposal]),
  acceptGroup: (group) => posted<{ proposals: AgentProposal[] }>('/api/agent-proposals/accept-group', { group }, (answer) => answer.proposals),
};

export const pendingProposals = (state: AgentProposals) => state.proposals.filter((one) => one.state === 'pending');

const pretty = (text: string) => {
  if (!text) return '';
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

const isJson = (text: string) => {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null;
  } catch {
    return false;
  }
};

export { linkName };

// A text with each link shown as its app's name: the sentence cuts the agent's where at 90 characters, so the link
// opens the whole address found in the proposal's fields.
function Linked({ text, fields }: { text: string; fields: Record<string, string> }) {
  const known = Object.values(fields).flatMap((value) => value.match(URLS) ?? []);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(URLS)) {
    const trail = /[.,;:!?)\]]+$/.exec(match[0])?.[0] ?? '';
    const shown = match[0].slice(0, match[0].length - trail.length).replace(/…$/, '');
    const href = known.find((url) => url.startsWith(shown)) ?? shown;
    parts.push(text.slice(at, match.index));
    parts.push(<a key={match.index} className="decision-link" href={href} target="_blank" rel="noreferrer">{linkName(href)}<Glyph name="external" /></a>);
    parts.push(trail);
    at = match.index + match[0].length;
  }
  if (!parts.length) return <>{text}</>;
  parts.push(text.slice(at));
  return <>{parts}</>;
}

// The steps of an action by hand as a list when the agent numbered them (« 1. … 2. … », a line each or on one line);
// otherwise null, and the text is shown as written.
export function stepsOf(text: string): string[] | null {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const items = lines.length === 1 ? lines[0].split(/\s+(?=\d{1,2}[.)]\s)/) : lines;
  const numbers = items.map((item, index) => new RegExp(`^${index + 1}[.)]\\s+`).exec(item)?.[0]);
  if (items.length < 2 || numbers.some((number) => !number)) return null;
  return items.map((item, index) => item.slice(numbers[index]!.length));
}

function Steps({ text, fields }: { text: string; fields: Record<string, string> }) {
  const steps = stepsOf(text);
  if (!steps) return <p className="proposal-prose"><Linked text={text} fields={fields} /></p>;
  return <ol className="proposal-step-list">{steps.map((step, index) => <li key={index}><div><Linked text={step} fields={fields} /></div></li>)}</ol>;
}

// A field's long text: as prose, or JSON in mono.
const Block = ({ text }: { text: string }) => (isJson(text) ? <pre>{pretty(text)}</pre> : <pre className="prose">{text}</pre>);

// What a card the user did themselves keeps as its result (SELF_RESULT, packages/conversation/core/agentProposals.ts).
export const SELF_RESULT = 'done by the user';

const stateText = (proposal: AgentProposal) => {
  if (proposal.handed === 'agent') return t('proposal.manual.with_agent');
  if (proposal.handed === 'agent_done') return t('proposal.manual.agent_done');
  if (proposal.handed === 'returned') return t('proposal.manual.returned');
  if (proposal.state === 'done' && FORM_KINDS.includes(proposal.kind) && proposal.result === SELF_RESULT) return t('proposal.self_done');
  if (proposal.state === 'refused') return proposal.kind === 'manual' ? t('proposal.manual.refused') : t('proposal.refused');
  if (proposal.state === 'accepted' || proposal.state === 'modified') return t('proposal.running');
  if (proposal.undecided) return t('proposal.undecided');
  if (proposal.state === 'failed') return t('proposal.failed');
  if (proposal.state === 'done') return proposal.waits ? t('proposal.waits') : t('proposal.done');
  if (proposal.state === 'replaced') return t('proposal.replaced');
  return '';
};

const FORM_ACCEPT: Record<string, (proposal: AgentProposal) => string> = {
  mail: () => t('feed.mail.draft'), asana: () => t('feed.asana.apply'), slack: () => t('feed.slack.publish'), event: (proposal) => eventAcceptWord(proposal),
};

// The word of a pending proposal's accept, wherever it shows: its kind's own, a form's ready action, Done for an action by hand.
export function acceptWord(proposal: AgentProposal): string {
  const drawn = BODIES.get(proposal.kind);
  if (drawn) return drawn.accept();
  if (FORM_ACCEPT[proposal.kind]) return FORM_ACCEPT[proposal.kind](proposal);
  return proposal.kind === 'manual' ? t('proposal.manual.done') : t('proposal.accept');
}

const TONE: Record<ProposalState, DecisionTone> = { pending: 'pending', accepted: 'running', modified: 'running', refused: 'refused', done: 'done', failed: 'failed', replaced: 'refused' };

// The proposal's kind, as registered, or its fields as they are when this cockpit does not know it.
export const kindOf = (state: AgentProposals, proposal: AgentProposal): ProposalKindView => state.kinds[proposal.kind]
  ?? { title: proposal.kind, fields: Object.fromEntries(Object.keys(proposal.fields).map((name) => [name, { label: name }])) };

function Fields({ kind, proposal, draft, onDraft, omit = [] }: { kind: ProposalKindView; proposal: AgentProposal; draft: Record<string, string> | null; onDraft: (name: string, value: string) => void; omit?: string[] }) {
  return (
    <div className="proposal-fields">
      {Object.entries(kind.fields).filter(([name]) => !omit.includes(name)).map(([name, field]) => {
        const value = proposal.fields[name] ?? '';
        const label = tGiven(field.key, field.label);
        if (draft && field.editable) {
          return (
            <label key={name} className="proposal-field editing">
              <span>{label}</span>
              {field.multiline
                ? <textarea rows={Math.min(10, Math.max(3, pretty(draft[name] ?? '').split('\n').length))} value={draft[name] ?? ''} onChange={(event) => onDraft(name, event.target.value)} />
                : <input value={draft[name] ?? ''} onChange={(event) => onDraft(name, event.target.value)} />}
            </label>
          );
        }
        if (!value) return null;
        return field.multiline
          ? <div key={name} className="proposal-field"><span>{label}</span><Block text={value} /></div>
          : <div key={name} className="proposal-field inline"><span>{label}</span><code>{value}</code></div>;
      })}
    </div>
  );
}

const ICONS: Record<string, IconName> = { manual: 'check', mail: 'compose', slack: 'send', asana: 'proof', event: 'calendar', cockpit: 'play' };
const iconOf = (proposal: AgentProposal): IconName => BODIES.get(proposal.kind)?.icon ?? ICONS[proposal.kind] ?? 'check';
export const cardKey = (id: number) => `proposal:${id}`;
export const runOutcome = (proposal: AgentProposal) => BODIES.get(proposal.kind)?.outcome?.(proposal) ?? t('card.done.accept');

// Whether a run that failed may be tried again from its card; else it is only dismissed.
export const canRetry = (proposal: AgentProposal) => proposal.state === 'failed' && (FORM_KINDS.includes(proposal.kind) || !!BODIES.get(proposal.kind)?.retry || !!proposal.undecided);

// A proposal, the texts begun on it (kept while the page lives, wherever it shows: cardStore.tsx) and its gestures in
// order, for the card whole, its row in a list and the card in large (LARGE: its feedback has its field in sight, so the
// refusal that sends it stands beside the one that sends nothing). FETCHED: one read apart, no longer among SOURCE's. Where the card leaves, the store holds why it is back.
export function useProposalAnswers(id: number, { source = coreProposals, accept, refuse, acceptAll = true, large = false, fetched = EMPTY }: { source?: ProposalSource; accept?: string; refuse?: string; acceptAll?: boolean; large?: boolean; fetched?: AgentProposals }) {
  const state = source.useProposals();
  const listed = state.proposals.find((one) => one.id === id);
  const known = listed ? state : fetched;
  const proposal = listed ?? known.proposals.find((one) => one.id === id);
  const key = cardKey(id);
  const store = useCardStore();
  const back = useAnswered(key)?.error ?? '';
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useDraft<Record<string, string> | null>(key, 'draft', null);
  const [reply, setReply] = useDraft(key, 'reply', '');
  const [editing, setEditing] = useDraft(key, 'editing', false);
  const [replying, setReplying] = useDraft(key, 'replying', false);
  const [opened, setOpened] = useDraft(key, 'opened', false);
  const [error, setError] = useState('');
  const leave = useLeave();
  if (!proposal) return null;
  const kind = kindOf(known, proposal);
  const editable = Object.entries(kind.fields).filter(([, field]) => field.editable).map(([name]) => name);
  const siblings = proposal.group ? pendingProposals(state).filter((one) => one.group === proposal.group) : [];
  const drawn = BODIES.get(proposal.kind);
  const wordsOf = (answer: ProposalDecision, sent: string): CardWords => drawn?.words?.(proposal, answer, sent) ?? (answer === 'refuse'
    ? { doing: t('card.doing.save'), done: t('card.done.refuse') } : { doing: proposal.kind === 'manual' ? t('card.doing.save') : t('card.doing.accept'), ...(answer === 'agent' && { done: t('card.done.agent') }) });
  // ANSWER says which way the card leaves (decisionDeck.ts); a run that failed at once brings it back, its reason shown.
  const run = async (answer: ProposalDecision | 'group', action: () => Promise<AgentProposal[]>, sent = '') => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await leave(answer, async () => {
        const answered = await action();
        const failed = answered.find((one) => one.id === id && one.state === 'failed');
        if (failed) throw new Error(failed.result || t('proposal.failed'));
        return answered;
      }, wordsOf(answer === 'group' ? 'accept' : answer, sent));
      clearDrafts(store, key);
    } catch (error) {
      if (!store.get().answered[key]) setError((error as Error).message);
      toast((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const changed = draft ? Object.fromEntries(editable.filter((name) => name in draft && draft[name] !== (proposal.fields[name] ?? '')).map((name) => [name, draft[name]])) : {};
  const manual = proposal.kind === 'manual';
  const form = FORM_KINDS.includes(proposal.kind);
  const pending = proposal.state === 'pending';
  const retry = canRetry(proposal);
  const sendChanged = () => source.answer(id, 'accept', Object.keys(changed).length ? changed : undefined, reply);
  const refuseLabel = drawn?.refuse?.() ?? refuse ?? t('proposal.refuse');
  const refuseWith = (text?: string) => run('refuse', () => source.answer(id, 'refuse', undefined, text), text ?? '');
  const actions = drawn && pending && (large || !replying) ? drawn.actions?.(proposal, draft) ?? null : null;
  const act = (action: ProposalAction) => {
    if (action.answer === 'open') return setOpened(!opened);
    if (action.answer === 'refuse') return refuseWith(action.reply ?? reply);
    const fields = { ...changed, ...(action.fields ?? {}) };
    return run('accept', () => source.answer(id, 'accept', Object.keys(fields).length ? fields : undefined, reply));
  };
  const gesture = (name: string, label: string, icon: IconName, go: () => unknown, more: Partial<CardGesture> = {}): CardGesture => ({ key: name, label, icon, disabled: busy, run: () => void go(), ...more });
  const all = acceptAll && siblings.length > 1 ? [gesture('group', t('proposal.accept_all', { n: siblings.length }), 'done', () => run('group', () => source.acceptGroup(proposal.group)), { tone: 'ghost', aside: true })] : [];
  const cancel = (go: () => void) => gesture('cancel', t('proposal.cancel'), 'close', go, { tone: 'ghost' });
  const decline = drawn?.decline ? [gesture('refuse', drawn.decline(), 'close', () => refuseWith(), { tone: 'danger' })] : [];
  // ASIDED: whether what a place adds after the buttons (a meeting's « Work on it ») goes with these.
  const { gestures, asided = true }: { gestures: CardGesture[]; asided?: boolean } = actions ? {
    gestures: [
      ...actions.map((action, index) => gesture(action.answer === 'refuse' && action.tone !== 'primary' ? 'refuse' : `${action.answer}${index}`, action.label, action.icon ?? (action.answer === 'refuse' ? 'close' : action.answer === 'open' ? 'compose' : iconOf(proposal)), () => act(action), {
        tone: action.tone === 'secondary' ? undefined : action.tone, opens: action.answer === 'open' ? 'field' : undefined, disabled: busy || (action.answer === 'refuse' && !(action.reply ?? reply).trim()),
      })),
      ...(large ? decline : []),
    ],
  } : drawn && pending && replying && !large ? {
    gestures: [
      gesture('send_back', refuseLabel, 'sendBack', () => refuseWith(reply), { tone: 'primary', disabled: busy || !reply.trim() }),
      cancel(() => { setReplying(false); setReply(''); }),
    ], asided: false,
  } : drawn && pending ? {
    gestures: [
      gesture('accept', drawn.accept(), iconOf(proposal), () => run('accept', sendChanged), { tone: 'primary' }),
      ...(editing ? [cancel(() => { setEditing(false); setDraft(null); })]
        : (drawn.editable?.(proposal) ?? editable.length > 0) ? [gesture('edit', t('proposal.edit'), 'compose', () => setEditing(true), { opens: 'field' })] : []),
      ...(!drawn.refuseNeedsReply ? [gesture('refuse', refuseLabel, 'close', () => refuseWith(reply))]
        : large ? [gesture('send_back', refuseLabel, 'sendBack', () => refuseWith(reply), { disabled: busy || !reply.trim() }), ...decline]
          : [gesture('send_back', refuseLabel, 'sendBack', () => setReplying(true), { opens: 'field' })]),
      ...all,
    ],
  } : retry ? {
    gestures: [
      gesture('retry', t('proposal.retry'), 'refresh', () => run('retry', () => source.answer(id, 'retry')), { tone: 'primary' }),
      gesture('refuse', t('proposal.dismiss'), 'close', () => refuseWith()),
    ],
  } : proposal.state === 'failed' && back ? {
    gestures: [gesture('refuse', t('proposal.dismiss'), 'close', () => refuseWith())],
  } : !pending ? { gestures: [] } : form ? {
    gestures: [
      gesture('accept', accept ?? FORM_ACCEPT[proposal.kind](proposal), iconOf(proposal), () => run('accept', sendChanged), { tone: 'primary' }),
      gesture('self', t('proposal.self'), 'you', () => run('self', () => source.answer(id, 'self', undefined, reply))),
      gesture('refuse', refuse ?? t('proposal.refuse'), 'close', () => refuseWith(reply)),
      ...all,
    ],
  } : draft ? {
    gestures: [gesture('accept', t('proposal.save_accept'), iconOf(proposal), () => run('accept', sendChanged), { tone: 'primary' }), cancel(() => setDraft(null))], asided: false,
  } : {
    gestures: [
      gesture('accept', manual ? t('proposal.manual.done') : accept ?? t('proposal.accept'), iconOf(proposal), () => run('accept', () => source.answer(id, 'accept', undefined, reply)), { tone: 'primary' }),
      ...(manual ? [gesture('agent', t('proposal.manual.to_agent'), 'agents', () => run('agent', () => source.answer(id, 'agent', undefined, reply)), { title: t('proposal.manual.to_agent_title') })]
        : editable.length ? [gesture('edit', t('proposal.edit'), 'compose', () => setDraft(Object.fromEntries(editable.map((name) => [name, proposal.fields[name] ?? '']))), { opens: 'field' })] : []),
      gesture('refuse', manual ? t('proposal.manual.refuse') : refuse ?? t('proposal.refuse'), 'close', () => refuseWith(reply)),
      ...all,
    ],
  };
  const onDraft = (name: string, value: string) => setDraft((now) => ({ ...(now ?? {}), [name]: value }));
  return {
    proposal, kind, drawn, manual, form, pending, busy, error: error || back, draft, onDraft, reply, setReply, replying, editing, opened, setOpened,
    gestures, asided, refuseLabel, siblings,
  };
}
export type ProposalAnswers = NonNullable<ReturnType<typeof useProposalAnswers>>;

// An agent's proposal to write outside omac (#1469), on a decision card (#1513): one sentence of what will happen (or its
// why), the agent's why under it, the fields and the text it comes from folded, Accept / Edit / Refuse; nothing runs before
// the user's answer. Edit opens the fields the kind lets change; what the agent proposed in the same turn is accepted at
// once. Answered, it says what became of it (done, failed and why, refused) and who answered. Left unanswered, it stays.
// A question the agent asks first (#1504) heads it, with a field for the reply sent with the answer; an action the user
// does by hand (kind manual) shows its steps, and Done / I won't do it instead of Accept / Refuse. A reply in a thread
// (Slack, #1566) shows the thread it answers and the reply above its buttons.
// A mail, an Asana change or a Slack message (#1567) shows its ready form, the editable fields written in place, and its
// accept has omac do it at once with what was changed (#1572): a mail as a Gmail draft. « I do it myself » runs nothing;
// done, the card shows what omac did and its link; failed, its reason and Retry. Any card omac's stop cut without a way to
// tell whether it was done (#1988) says so, with Retry and Dismiss.
// In the To-do feed (#1540), ACCEPT and REFUSE name its ready action (Send, Apply the changes…) and Dismiss; ASIDE comes after its
// buttons, FOOTER (Later, thumbs) under them; ACCEPT_ALL false leaves out « Accept all », as each card of the feed is decided on its own.
// A link in what it says (the where of an action by hand, often a long URL) reads as its app's name.
// ON_DETAILS (a chat): a kind drawn above shows its body in short, and Details opens the card whole in To do.
// LARGE (DecisionLarge.tsx): under the HEADING its row had, LATER among its gestures and the FACTS its place adds.
export function ProposalCard({ id, source = coreProposals, accept, refuse, aside, footer, acceptAll = true, onDetails, large = false, later, heading, facts = [] }: {
  id: number; source?: ProposalSource; accept?: string; refuse?: string; aside?: ReactNode; footer?: ReactNode; acceptAll?: boolean; onDetails?: () => void; large?: boolean; later?: CardGesture; heading?: string; facts?: CardFact[];
}) {
  const listed = source.useProposals().proposals.some((one) => one.id === id);
  const fetched = useQuery({ queryKey: ['agent-proposal', id], enabled: !listed, queryFn: () => source.load(id) }).data;
  const card = useProposalAnswers(id, { source, accept, refuse, acceptAll, large, fetched });
  const tasks = useSelector(domains, (state) => state.tasks);
  if (!card) return <DecisionCard tone="settled" label={t('proposal.title')} sentence="…" />;
  const { proposal, kind, drawn, manual, form, pending, error, draft, onDraft, reply, setReply, replying, editing, opened, setOpened, gestures, asided, refuseLabel } = card;
  const said = tGiven(proposal.say?.key, '', proposal.say?.params);
  const drawnSentence = drawn?.sentence?.(proposal);
  const sentence = said || proposal.why;
  const why = drawnSentence || sentence === proposal.why ? '' : proposal.why;
  const failed = proposal.state === 'failed' && proposal.result;
  const notes = [proposal.proposed ? t('proposal.edited') : '', proposal.state !== 'pending' && proposal.by && proposal.handed !== 'agent_done' ? t('proposal.by', { who: proposal.by }) : ''].filter(Boolean).join(' ');
  const threaded = !manual && !form && !drawn && !!proposal.fields.thread;
  const compact = !!drawn && !!onDetails;
  const buttons = !gestures.length ? (pending ? null : aside ?? null) : (
    <GestureButtons gestures={gestures}>
      {compact && pending && asided ? <Button tone="ghost" title={t('proposal.open_todo_title')} onClick={onDetails}>{t('proposal.open_todo')}</Button> : null}
      {asided ? aside : null}
    </GestureButtons>
  );
  // A merge's feedback, its field always in sight in large.
  const feedback = !!drawn && pending && !proposal.question && (large ? !!drawn.refuseNeedsReply && !drawn.actions?.(proposal, draft) : replying);
  const details = (
    <>
      {form || drawn ? null : <Fields kind={kind} proposal={proposal} draft={null} onDraft={onDraft} omit={manual ? (large ? ['steps', 'action', 'where'] : ['steps']) : threaded ? ['thread', 'content'] : []} />}
      {proposal.source ? <div className="proposal-field"><span>{t('proposal.source')}</span><Block text={proposal.source} /></div> : null}
      {proposal.result && proposal.state === 'done' && !proposal.handed ? <div className="proposal-field"><span>{t('proposal.result')}</span><pre>{pretty(proposal.result)}</pre></div> : null}
    </>
  );
  return (
    <DecisionCard
      tone={proposal.undecided || proposal.waits ? 'pending' : TONE[proposal.state]}
      label={drawn?.label?.(proposal) || t('proposal.label', { kind: tGiven(kind.key, kind.title) })}
      number={<ProposalNumber id={proposal.id} />}
      state={stateText(proposal)}
      title={drawn?.title?.(proposal) || (heading === sentence ? undefined : heading)}
      sentence={drawnSentence || <Linked text={sentence} fields={proposal.fields} />}
      opinion={why ? <Linked text={why} fields={proposal.fields} /> : undefined}
      details={drawn?.ownSource || (draft && !form && !drawn) || (large && manual && !proposal.source && !proposal.result) || (drawn && !proposal.source && (proposal.state !== 'done' || !!drawnSentence)) ? undefined : details}
      detailsLabel={t('proposal.details')}
      facts={large ? [[t('card.fact.project'), proposal.fields.label || projectName(proposal.root, tasks)] as CardFact, ...(drawn?.facts?.(proposal) ?? []), ...facts] : undefined}
      large={large ? { gestures, later } : undefined}
      detailsOpen={large}
      buttons={large ? undefined : buttons}
      note={notes || undefined}
      error={error && error !== proposal.result ? error : undefined}
      footer={footer}
    >
      {proposal.question ? (
        <div className="proposal-question">
          <span>{t('proposal.question')}</span>
          <p><Linked text={proposal.question} fields={proposal.fields} /></p>
          {pending
            ? <textarea rows={2} value={reply} placeholder={t('proposal.reply_placeholder')} aria-label={t('proposal.reply')} onChange={(event) => setReply(event.target.value)} />
            : proposal.reply ? <p className="proposal-reply"><span>{t('proposal.reply')}</span> {proposal.reply}</p> : null}
        </div>
      ) : null}
      {form ? <ProposalForm kind={kind} proposal={proposal} draft={pending ? draft ?? {} : null} onDraft={onDraft} /> : null}
      {drawn ? <drawn.Body proposal={proposal} kind={kind} draft={pending ? draft ?? {} : null} onDraft={onDraft} editing={pending && editing} compact={compact} large={large} opened={opened && (pending || proposal.state === 'failed')} onClose={() => setOpened(false)} /> : null}
      {feedback ? (
        <div className="proposal-question">
          <span>{large ? t('card.feedback') : refuseLabel}</span>
          <textarea rows={3} autoFocus={!large} value={reply} placeholder={t('proposal.feedback_placeholder')} aria-label={refuseLabel} onChange={(event) => setReply(event.target.value)} />
        </div>
      ) : null}
      {threaded && !draft && !drawn ? (
        <>
          <div className="proposal-field proposal-thread"><span>{t('proposal.field.external.thread')}</span><Block text={proposal.fields.thread} /></div>
          {proposal.fields.content ? <div className="proposal-field proposal-thread"><span>{t('proposal.field.external.reply')}</span><Block text={proposal.fields.content} /></div> : null}
        </>
      ) : null}
      {proposal.handed === 'returned' ? <p className="proposal-outcome returned"><span>{t('proposal.manual.returned_why')}</span> <Linked text={proposal.result} fields={{}} /></p> : null}
      {proposal.handed === 'agent_done' ? <p className="proposal-outcome"><Linked text={proposal.result} fields={{}} /></p> : null}
      {manual && !draft && proposal.fields.steps ? <div className="proposal-field proposal-steps"><span>{t('proposal.field.manual.steps')}</span><Steps text={proposal.fields.steps} fields={proposal.fields} /></div> : null}
      {draft && !form && !drawn ? <Fields kind={kind} proposal={proposal} draft={draft} onDraft={onDraft} /> : null}
      {form && proposal.state === 'done' && proposal.result !== SELF_RESULT ? <p className="proposal-outcome"><Linked text={proposal.result} fields={{}} /></p> : null}
      {proposal.undecided ? <p className="proposal-outcome returned"><span>{t('proposal.undecided_why')}</span></p> : null}
      {failed && proposal.kind === 'mail' ? <p className="decision-opinion">{t('proposal.mail.failed')}</p> : null}
      {failed ? <pre className="decision-pre">{pretty(proposal.result)}</pre> : null}
    </DecisionCard>
  );
}
