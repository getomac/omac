import { pointKey, useFollowCards } from './cardStore.tsx';
import { domains } from './data.ts';
import { type Ago, type RowType, linkName, firstLink, permissionAsked, rowType, shortOpinion } from './deckCard.ts';
import type { CardPoint } from './decisionPoints.ts';
import { language, t, tGiven } from './i18n.ts';
import { planSynthesis } from './planBrief.ts';
import { type AgentProposal, type ProposalKindView, cardKey, proposalBody, runOutcome } from './ProposalCard.tsx';
import { projectName } from './TriageFolder.tsx';

// What a decision says of itself in a list and at the head of its card in large (#2083): what it is, its title, its
// opinion in a few words, the link it opens.
// COMMAND: what a permission would run, in place of the opinion.
export type CardWording = { kind: string; title: string; opinion: string; command?: { command: string; whole: boolean }; link: { name: string; url: string } | null };

export function agoText(ago: Ago, at: number): string {
  if (ago.unit === 'now') return t('deck.ago.now');
  if (ago.unit === 'min') return t('deck.ago.min', { n: String(ago.n) });
  if (ago.unit === 'h') return t('deck.ago.h', { n: String(ago.n) });
  const date = new Date(at * 1000);
  if (ago.unit === 'yesterday') return t('deck.ago.yesterday', { time: date.toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' }) });
  return date.toLocaleDateString(language() || [], { day: 'numeric', month: 'short' });
}

const TYPES: Record<Exclude<RowType, 'other'>, () => string> = {
  merge: () => t('proposal.merge.label_ready'), merge_fix: () => t('proposal.merge.label_fix'), plan: () => t('card.type.plan'), question: () => t('card.type.question'),
  permission: () => t('card.type.permission'), task: () => t('card.type.task'), manual: () => t('card.type.manual'),
};
const OTHERS: Record<string, (fields: Record<string, string>) => string> = {
  mail: (fields) => (fields.thread ? t('card.type.reply') : t('card.type.mail')), slack: () => t('card.type.slack'), event: () => t('card.type.event'), asana: () => t('card.type.asana'),
};
const appName = (url: string) => (linkName(url) === 'Google Calendar' ? t('deck.app.calendar') : linkName(url));

function proposalTitle(proposal: AgentProposal, said: string): string {
  const { kind, fields } = proposal;
  const drawn = proposalBody(kind);
  return drawn?.title?.(proposal) || drawn?.deck?.title?.(proposal) || (kind === 'manual' ? fields.action : '') || (kind === 'mail' ? fields.subject?.replace(/^(re|tr|fwd?)\s*:\s*/i, '') : '')
    || (kind === 'task' || kind === 'event' ? fields.title : '') || (kind === 'slack' ? (fields.thread ? t('deck.slack.reply') : t('deck.slack.write')) : '') || said || proposal.why;
}

export function proposalWords(proposal: AgentProposal, view: ProposalKindView): CardWording {
  const { kind, fields } = proposal;
  const deck = proposalBody(kind)?.deck;
  const type = rowType(kind, fields);
  const title = proposalTitle(proposal, tGiven(proposal.say?.key, '', proposal.say?.params));
  const url = deck?.link?.(proposal) || firstLink(fields.thread, fields.event, fields.task, fields.source, fields.where, fields.steps, fields.target);
  return {
    kind: type === 'other' ? deck?.label(proposal) || OTHERS[kind]?.(fields) || tGiven(view.key, view.title) : [TYPES[type](), kind === 'merge' && fields.pr ? `#${fields.pr}` : ''].filter(Boolean).join(' '),
    title, opinion: shortOpinion(deck?.opinion?.(proposal) || fields.verdict || (title === proposal.why ? '' : proposal.why)), link: url ? { name: appName(url), url } : null,
  };
}

export function pointWords(point: CardPoint): CardWording {
  const type = rowType(point.kind);
  const said = point.opinion || (point.kind === 'plan' ? planSynthesis(point.text, []).summary[0] ?? '' : point.text.split('\n').find((line) => line.trim()) ?? '');
  return { kind: [type === 'other' ? point.kind : TYPES[type](), point.number ? `#${point.number}` : ''].filter(Boolean).join(' '), title: point.title || `#${point.number}`, opinion: point.kind === 'permission' ? '' : shortOpinion(said), link: null, ...(point.kind === 'permission' && { command: permissionAsked(point.text) }) };
}

export const projectOfRoot = (root: string) => projectName(root, domains.get().tasks);

// The cards answered followed in what PROPOSALS and POINTS say now.
export function useFollowed(proposals: AgentProposal[], points: CardPoint[]) {
  const byKey = new Map(proposals.map((one) => [cardKey(one.id), one]));
  const listed = new Set([...proposals.filter((one) => one.state === 'pending').map((one) => cardKey(one.id)), ...points.map((point) => pointKey(point.id))]);
  useFollowCards(listed, byKey, { failure: t('proposal.failed'), ended: (key) => (byKey.has(key) ? runOutcome(byKey.get(key)!) : '') });
}
