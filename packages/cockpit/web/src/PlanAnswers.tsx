import type { ReactNode } from 'react';
import type { CardGesture } from './cardGestures.tsx';
import { pointKey, useDraft } from './cardStore.tsx';
import type { DecisionBody } from './DecisionPoints.tsx';
import { type CardPoint, type PlanAnswer, planAnswers, planDecision } from './decisionPoints.ts';
import { DraftText } from './DraftText.tsx';
import { t } from './i18n.ts';
import type { IconName } from './icons.tsx';

const WORDS: Record<PlanAnswer, () => string> = {
  send_back: () => t('decision.send_back'), approve: () => t('decision.approve'), refuse: () => t('decision.refuse'),
};
const ICONS: Record<PlanAnswer, IconName> = { send_back: 'sendBack', approve: 'check', refuse: 'close' };
const ROWS_MAX = 10;
const COLUMNS = 48;
const rowsOf = (text: string) => Math.min(ROWS_MAX, Math.max(3, text.split('\n').reduce((sum, line) => sum + Math.ceil((line.length || 1) / COLUMNS), 0)));

// A plan's field and buttons, the same on every card that decides one (#1993): the companion's correction folded under its
// opinion, opened and changed before it goes; without one, what to change, optional, sent with Refuse. The text stays when
// the send fails. LARGE (#2083): the field in sight, « Send the correction » once it says something, and a refusal of its
// own, which sends no text.
export function usePlanAnswers(point: CardPoint, busy: boolean, decide: (body: Omit<DecisionBody, 'id'>) => unknown, large = false): { field: ReactNode; gestures: CardGesture[] } {
  const [draft, setDraft] = useDraft<string | null>(pointKey(point.id), 'plan', null);
  const drafted = !!point.feedback?.trim();
  const text = draft ?? point.feedback ?? '';
  const correction = <DraftText label={large && !drafted ? t('card.correction') : drafted ? t('proposal.merge.feedback_label') : t('decision.refuse_why')} hint={drafted ? undefined : t('decision.optional')} placeholder={drafted ? undefined : t('proposal.feedback_placeholder')}
    value={text} rows={drafted ? rowsOf(point.feedback!) : 2} disabled={busy} onChange={setDraft} />;
  const field = drafted && !large ? <details className="decision-details"><summary>{t('decision.feedback')}</summary>{correction}</details> : correction;
  const gesture = (key: PlanAnswer, more: Partial<CardGesture> = {}, sent = text): CardGesture => ({
    key, icon: ICONS[key], disabled: busy, label: busy && key === 'send_back' ? t('decision.sending_back') : WORDS[key](),
    run: () => void decide(planDecision(key, point.feedback, sent)), ...more,
  });
  const answers = planAnswers(point.feedback).map((key, index) => gesture(key, { tone: index === 0 ? 'primary' : undefined, disabled: busy || (key === 'send_back' && !text.trim()) }));
  if (!large) return { field, gestures: answers };
  const refuse = gesture('refuse', { label: t('card.refuse_plan') }, '');
  return { field, gestures: [
    ...answers.filter((one) => one.key !== 'refuse'),
    ...(drafted ? [] : [{ ...gesture('send_back', { label: busy ? t('decision.sending_back') : t('card.send_correction'), disabled: busy || !text.trim() }), run: () => void decide(planDecision('refuse', undefined, text)) }]),
    refuse,
  ] };
}
