import { type ReactNode, useState } from 'react';
import { mergeTask } from './actions.ts';
import { act, api } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { closeReason } from './ItemDetails.tsx';
import { duration } from '@omac/cockpit/web/model.ts';
import { type Card, type CardKind, type Dismissal, DEFAULT_STALE_DAYS, DEFAULT_WAIT_HOURS, closableIssue, proposals } from './proposals.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { startInHome } from './homeIssue.ts';
import { select, ui } from '@omac/cockpit/web/ui.ts';
import './Proposals.css';

// The Proposals view (#989): the few actions worth taking, from the state alone (proposals.ts), each button a verb the cockpit
// already has. Nothing applies by itself. "Later" and "Dismiss" are kept by the server (packages/code/core/proposals.ts), so they hold on every device.

const reason = (card: Card) => {
  const when = card.since ? duration(String(card.since)) : '';
  if (card.kind === 'empty') return when ? t('proposals.empty', { when }) : t('proposals.empty_plain');
  if (card.kind === 'ready') return t('proposals.ready', { when });
  if (card.kind === 'waiting') return t('proposals.waiting', { when });
  return t('proposals.stale', { when });
};

// A task that waits on you, or its PR ready to merge, is already in the Dashboard's « À traiter »: the view keeps what
// nothing else shows, an issue to start when Next is empty and an issue left untouched for weeks. (What is in Next is the
// Dashboard's « À suivre ».)
const KINDS: CardKind[] = ['empty', 'stale'];

// The proposals shown, less those just acted on.
function useProposalCards(acted: string[] = []) {
  const tasks = useSelector(domains, (state) => state.tasks);
  const backlog = useSelector(domains, (state) => state.backlog);
  const queue = useSelector(domains, (state) => state.queue);
  const loop = useSelector(domains, (state) => state.loop);
  const dismissals = useSelector(domains, (state) => state.dismissals);
  const moves = useSelector(ui, (state) => state.moves);
  useTick(60000);
  const cards = proposals({
    tasks, backlog, queue, loop, dismissals: [...dismissals, ...acted.map((key): Dismissal => ({ key, kind: 'later', revision: '', until: Infinity }))], moves, now: Date.now() / 1000,
    staleDays: DEFAULT_STALE_DAYS, waitHours: DEFAULT_WAIT_HOURS,
    kinds: KINDS,
  });
  return cards;
}

export const proposalReason = reason;

// The proposals left and the buttons of each, every one a verb the cockpit already has.
export function useProposalBox() {
  const [acted, setActed] = useState<string[]>([]);
  const cards = useProposalCards(acted);
  // The card goes at once; it comes back if the verb failed.
  const done = async (card: Card, run: () => Promise<string | null | undefined>) => {
    setActed((now) => [...now, card.key]);
    const result = await run();
    if (result === null || result === undefined) setActed((now) => now.filter((key) => key !== card.key));
  };
  const dismiss = (card: Card, kind: 'later' | 'refuse') =>
    done(card, async () => {
      try {
        const answer = await api('/api/proposal/dismiss', { key: card.key, kind, revision: card.revision });
        if (!answer.ok) return null;
        domains.set({ dismissals: [...domains.get().dismissals.filter((one) => one.key !== card.key), answer.dismissed] });
        return 'ok';
      } catch {
        return null;
      }
    });
  // Closed as GitHub closes an issue, done or not to be done, like everywhere else in the cockpit (askClose).
  const close = async (card: Card, issue: string) => {
    const why = await closeReason(issue);
    if (why) await done(card, () => act('close', [card.root, issue, why]));
  };
  const merge = (card: Card) => card.task && done(card, async () => (await mergeTask(card.task as NonNullable<Card['task']>)) ?? null);
  // The card's own action first, Close for any card about an issue, Later last.
  const buttons = (card: Card) => {
    const issue = closableIssue(card);
    const closer = issue ? [<Button key="close" tone="danger" onClick={() => void close(card, issue)}>{t('proposals.close')}</Button>] : [];
    const later = <Button key="later" tone="ghost" onClick={() => void dismiss(card, 'later')}>{t('proposals.later')}</Button>;
    const next = <Button key="next" onClick={() => void done(card, () => act('pin', [card.root, card.number]))}>{t('proposals.next')}</Button>;
    switch (card.kind) {
      case 'stale':
        // Untouched for weeks: closing it is the likeliest answer, so it comes first.
        return [...closer, next, later];
      case 'ready':
        return [
          <Button key="merge" tone="primary" onClick={() => void merge(card)}>{t('proposals.merge')}</Button>,
          <Button key="view" onClick={() => card.task && select(card.task.path)}>{t('proposals.view')}</Button>,
          ...closer,
          later,
        ];
      case 'waiting':
        return [<Button key="view" tone="primary" onClick={() => card.task && select(card.task.path)}>{t('proposals.view')}</Button>, ...closer, later];
      default:
        return [
          <Button key="start" tone="primary" onClick={() => startInHome({ root: card.root, number: card.number, title: card.title })}>{t('proposals.start')}</Button>,
          next,
          ...closer,
          later,
        ];
    }
  };
  return { cards, buttons, refuse: (card: Card) => void dismiss(card, 'refuse') };
}

// A proposal opened in the Inbox, under its head (title, project, issue: Mailbox.tsx): why it is proposed, then its buttons.
export function ProposalCard({ card, buttons }: { card: Card; buttons: ReactNode }) {
  return (
    <article className={`proposal ${card.kind}`} data-kind={card.kind}>
      <p className="proposal-reason">{reason(card)}</p>
      <div className="proposal-actions">{buttons}</div>
    </article>
  );
}
