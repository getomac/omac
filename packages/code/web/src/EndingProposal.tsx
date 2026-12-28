// omac — the card of a task's end that is no PR to merge (#1852, the kind ending, packages/code/core/endingProposal.ts): a
// failure, a task blocked without a question, a task finished without a PR, or omac's own card when the companion gave no
// opinion in time. Its verdict leads; the task (its project's planet, its issue, its PR if any), where it stands, one risk;
// the text the agent gets on Relaunch, changed in place; the detail folded. The recommended action is the button Enter
// takes, the others beside it; omac's own card asks the companion again.
import { DraftText } from '@omac/cockpit/web/DraftText.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { registerProposalBody, type AgentProposal, type ProposalAction, type ProposalBodyProps } from '@omac/cockpit/web/ProposalCard.tsx';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { EndingFacts, EndingProject, Verdict, type VerdictTone } from './EndingParts.tsx';
import { type EndingAction, endingOrder } from './endingOrder.ts';

// Why a silent end was brought to the user, by its cause (endings.ts's Cause).
const CAUSE: Record<string, () => string> = {
  ready: () => t('ending.cause.ready'), question: () => t('ending.cause.question'), conflict: () => t('ending.cause.conflict'),
  ci: () => t('ending.cause.ci'), undelivered: () => t('ending.cause.undelivered'), stopped: () => t('ending.cause.stopped'), start: () => t('ending.cause.start'),
  done: () => t('ending.cause.done'),
};
const causeText = (cause: string | undefined) => (cause ? CAUSE[cause]?.() ?? '' : '');

const TONE: Record<string, VerdictTone> = { failed: 'bad', blocked: 'warn', finished: 'good', silent: 'plain' };
const LABEL: Record<string, () => string> = {
  failed: () => t('ending.label.failed'), blocked: () => t('ending.label.blocked'), finished: () => t('ending.label.finished'), silent: () => t('ending.label.silent'),
};
const DONE: Record<string, () => string> = {
  relaunch: () => t('ending.done.relaunch'), close: () => t('ending.done.close'), abandon: () => t('ending.done.abandon'), review: () => t('ending.done.review'),
};

function Outcome({ proposal }: { proposal: AgentProposal }) {
  if (proposal.state === 'accepted' || proposal.state === 'modified') return <p className="merge-prop-outcome running" role="status"><span className="merge-prop-spinner" aria-hidden="true" />{t('ending.running')}</p>;
  if (proposal.state === 'done') return <p className="merge-prop-outcome good" role="status"><Glyph name="check" />{proposal.fields.cause === 'start' && proposal.fields.action === 'relaunch' ? t('ending.done.relaunch_start') : DONE[proposal.fields.action]?.() ?? proposal.result}</p>;
  if (proposal.state === 'failed' && !proposal.undecided) return <p className="merge-prop-outcome bad" role="status"><Glyph name="alert" />{t('ending.failed')}</p>;
  return null;
}

function EndingBody({ proposal, draft, onDraft, compact, large }: ProposalBodyProps) {
  const { fields } = proposal;
  const project = fields.label || fields.project;
  const pending = proposal.state === 'pending';
  const silent = fields.end === 'silent';
  return (
    <div className="merge-prop">
      <div className="ending-meta">
        {fields.pr ? <ServiceLogo service="github" size={16} /> : null}
        <EndingProject name={project} />
        {fields.issue ? <span>· #{fields.issue}</span> : null}
        {fields.pr_url ? <a href={fields.pr_url} target="_blank" rel="noopener noreferrer">PR #{fields.pr} ↗</a> : fields.pr ? <span>· PR #{fields.pr}</span> : <span>· {t('ending.no_pr')}</span>}
      </div>
      {silent && fields.reason ? <p className="decision-opinion">{t('ending.silent.why', { reason: causeText(fields.cause) || fields.reason })}</p> : null}
      <EndingFacts label={t('ending.where')} changes={fields.changes} risk={fields.risk} />
      {pending && !compact && !silent && fields.action === 'relaunch' && fields.cause !== 'start' ? (
        <DraftText label={t('ending.feedback_label')} value={draft?.feedback ?? fields.feedback ?? ''} onChange={(value) => onDraft('feedback', value)} />
      ) : null}
      {!compact && (fields.details || fields.reason) && !silent ? (
        <details className="ending-fold" open={large}>
          <summary>{t('proposal.details')}</summary>
          <div className="ending-fold-body"><pre className="ending-details">{[fields.reason, fields.details].filter(Boolean).join('\n\n')}</pre></div>
        </details>
      ) : null}
      <Outcome proposal={proposal} />
    </div>
  );
}

// The buttons: the recommended action leads (endingOrder.ts), the others beside; abandon stays red wherever it is.
export function endingActions(proposal: AgentProposal): ProposalAction[] {
  const { end, action } = proposal.fields;
  if (end === 'silent') return [{ label: t('ending.review'), answer: 'accept', icon: 'refresh', tone: 'primary' }];
  const buttons: Record<EndingAction, ProposalAction> = {
    relaunch: { label: t('ending.relaunch'), answer: 'accept', fields: { action: 'relaunch' }, icon: 'refresh' },
    close: { label: t('ending.close'), answer: 'accept', fields: { action: 'close' }, icon: 'check' },
    abandon: { label: t('ending.abandon'), answer: 'accept', fields: { action: 'abandon' }, icon: 'trash' },
  };
  return endingOrder(end, action).map((name, index) => ({ ...buttons[name], tone: name === 'abandon' ? 'danger' : index === 0 ? 'primary' : 'secondary' }));
}

registerProposalBody('ending', {
  Body: EndingBody,
  label: (proposal) => LABEL[proposal.fields.end]?.() ?? '',
  title: (proposal) => proposal.fields.title ?? '',
  sentence: (proposal) => <Verdict text={proposal.fields.verdict ?? ''} tone={TONE[proposal.fields.end] ?? 'plain'} />,
  actions: (proposal) => endingActions(proposal),
  accept: () => t('ending.relaunch'),
  editable: () => false,
  retry: true,
  deck: {
    label: (proposal) => LABEL[proposal.fields.end]?.() ?? '',
    link: (proposal) => proposal.fields.pr_url ?? '',
  },
});
