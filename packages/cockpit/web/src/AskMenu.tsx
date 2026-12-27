import { useCallback, useEffect, useState } from 'react';
import { act, read } from './api.ts';
import { t } from './i18n.ts';
import { asksLabel } from './model.ts';
import type { Task } from './types.ts';
import { usePoll } from './hooks.ts';
import { Button } from './Button.tsx';
import { ChoiceList, choiceLetter } from './ChoiceList.tsx';
import { AskCard, type AskParts, type AskShort } from './AskCard.tsx';
import { useBudget } from './Budget.tsx';
import { CHAT_CARD } from './decisionDeck.ts';
import { type CardPoint, sameAsk } from './decisionPoints.ts';
import { forgetCard, useAnswered, useCardStore, useDraft } from './cardStore.tsx';
import { permissionAsked } from './deckCard.ts';
import { planSynthesis } from './planBrief.ts';
import { choiceLabel, PlanReview } from './PlanReview.tsx';
import type { PendingPlan } from './planReview.ts';
import { Glyph } from './icons.tsx';

type Choice = { key: string; label: string; keys: string };
type Menu = { context: string[]; question: string; choices: Choice[] };

const NO_MENU: Menu = { context: [], question: '', choices: [] };
const POLL_MS = 3000;
const AFTER_KEYS_MS = 700;
const SHORT_COMMAND = 48;
// When the agent was blocked on the question answered last, by its key: blocked again since, it asks again, be it the same.
const answeredAt = new Map<string, number>();
const PLAN_QUESTION = 'Approve this plan?';


export function parseAsk(output: string): Menu {
  const menu: Menu = { context: [], question: '', choices: [] };
  for (const line of output.split('\n')) {
    const [kind, first = '', second = '', third = ''] = line.split('\t');
    if (kind === 'context') menu.context.push(first);
    else if (kind === 'question') menu.question = first;
    else if (kind === 'choice') menu.choices.push({ key: first, label: second, keys: third });
  }
  return menu;
}

// `live`: the chat's stream says the agent is blocked (its hooks or its bridge wrote it) before
// the agents pass reports it in tasks.tsv: the menu is read at once; `liveAt`, since when.
// `point`: the same wait as the lists of decisions have it.
// In little room, a plan changed by hand or never sent, and a command its two lines would cut (SHORT_COMMAND), are read in
// large before they go.
// `unreadable`: the plan asked for is one the agent never sent (#1722); `onOpenSession` shows where it called for it.
export function AskMenu({ task, target, live = false, liveAt, plan = null, unreadable = false, point, onShowPlan, onOpenSession }: { task: Task; target: string; point?: CardPoint; live?: boolean; liveAt?: number; plan?: PendingPlan | null; unreadable?: boolean; onShowPlan?: () => void; onOpenSession?: () => void }) {
  const blocked = live || task.agent_status === 'blocked';
  const [menu, setMenu] = useState<Menu>(NO_MENU);

  const load = useCallback(async () => {
    const output = await read('ask', [target]);
    if (output !== null) setMenu(parseAsk(output));
  }, [target]);

  useEffect(() => {
    if (!blocked) setMenu(NO_MENU);
  }, [blocked]);
  usePoll(load, POLL_MS, blocked);

  const after = () => new Promise((done) => setTimeout(done, AFTER_KEYS_MS)).then(load);
  const sent = async (verb: string, args: string[]) => {
    let refusal = '';
    if ((await act(verb, args, undefined, { refused: (reason) => (refusal = reason) })) === null) throw new Error(refusal || t('ask.not_sent'));
  };
  const planAsked = /\bplan\b/i.test(menu.question);
  const reviewed = blocked && !!plan && menu.question === PLAN_QUESTION && menu.choices.length > 1;
  const budget = useBudget(task.root, reviewed && task.issue && task.issue !== '-' ? task.issue : '', '', '');
  const cost = budget?.estimate?.costUsd;

  const key = `${CHAT_CARD}${target}:${JSON.stringify(menu)}`;
  const [changed] = useDraft<unknown>(key, 'steps', null);
  const store = useCardStore();
  const asked = useAnswered(key);
  // A question answered is let go once the agent asks no more, asks something else, or was blocked again since.
  useEffect(() => {
    const again = !!asked?.taken && liveAt !== undefined && (answeredAt.get(key) ?? liveAt) !== liveAt;
    if (asked && liveAt !== undefined && !answeredAt.has(key)) answeredAt.set(key, liveAt);
    if (blocked && !menu.choices.length && !again) return;
    for (const one of Object.keys(store.get().answered)) {
      if (!one.startsWith(`${CHAT_CARD}${target}:`) || (blocked && one === key && !again)) continue;
      answeredAt.delete(one);
      forgetCard(store, one);
    }
  }, [asked, blocked, key, liveAt, menu, store, target]);

  const shown = blocked ? menu.choices.length : 0;
  if (!shown) return null;

  const keep = menu.choices[menu.choices.length - 1];
  const first = menu.choices[0];
  const asksPermission = !planAsked && menu.context.length > 0;
  const { command, whole } = permissionAsked(menu.context.join('\n'), SHORT_COMMAND);
  const goal = reviewed && plan ? planSynthesis(plan.text, plan.outline.steps).summary[0] : '';
  const short: AskShort = reviewed && plan && !changed ? { title: goal || t('card.type.plan'), label: choiceLabel(first.label), icon: 'check', send: () => sent('keys', [target, first.keys]) }
    : asksPermission && whole ? { title: command, whole: true, label: t('decision.allow'), icon: 'check', send: () => sent('keys', [target, first.keys]) }
      : { title: goal || (asksPermission ? command : menu.question), label: asksPermission ? t('card.read_command') : t('decision.send'), icon: asksPermission ? 'eye' : 'reply' };
  const answers = ({ large, answer }: AskParts) => (reviewed && plan ? (
    <PlanReview
      key={plan.id} card={key} large={large} outline={plan.outline} plan={plan.text} editable
      estimate={cost ? t('plan.estimate', { low: String(cost.low), high: String(cost.high) }) : undefined}
      launch={menu.choices.slice(0, -1)} keep={keep} onShowPlan={large ? undefined : onShowPlan}
      onLaunch={(keys, edited) => void answer(() => (edited === null ? sent('keys', [target, keys]) : sent('plan', [target, keys, edited])))}
      onKeep={(keys, comment) => void answer(() => (comment ? sent('reply', [target, comment]) : sent('keys', [target, keys])))}
    />
  ) : (
    <ChoiceList keys={!large} choices={menu.choices.map((choice, index) => ({ id: choice.key, label: planAsked ? choiceLabel(choice.label) : choice.label, ...(index === 0 && { lead: 'first' as const }) }))}
      onPick={(_, index) => answer(() => sent('keys', [target, menu.choices[index].keys]))} />
  ));
  return (
    <AskCard key={key} chatKey={key} root={task.root} title={task.title} point={point && (reviewed ? point.kind === 'plan' : sameAsk(point.text, [...menu.context, menu.question].join('\n'))) ? point : undefined} kind={asksLabel(task)} short={short} after={after}
      question={reviewed ? undefined : menu.question}
      note={reviewed || (!unreadable && !menu.context.length) ? undefined : <>
        {unreadable && menu.question === PLAN_QUESTION ? <PlanUnreadable onOpenSession={onOpenSession} /> : null}
        {menu.context.length ? <pre className="console ask">{menu.context.join('\n')}</pre> : null}
      </>}
      hint={<>
        <span className="ask-keys">{`${t('ask.keys_hint', { n: menu.choices.length, last: choiceLetter(menu.choices.length - 1) })} ·`}</span>
        <Button tone="ghost" className="esc" onClick={() => void act('keys', [target, 'esc']).then(after)}>esc</Button>
      </>}>
      {answers}
    </AskCard>
  );
}

// A plan the agent asked to approve without sending it (#1722): said plainly, never an empty card approved unread.
export function PlanUnreadable({ onOpenSession }: { onOpenSession?: () => void }) {
  return (
    <div className="plan-unreadable" role="alert">
      <span className="plan-unreadable-icon" aria-hidden="true"><Glyph name="alert" /></span>
      <div className="plan-unreadable-body">
        <strong>{t('plan.unreadable_title')}</strong>
        <span>{t('plan.unreadable_text')}</span>
      </div>
      {onOpenSession ? <Button className="plan-unreadable-open" onClick={onOpenSession}>{t('plan.unreadable_open')}</Button> : null}
    </div>
  );
}
