// omac — the card of work handed to a project's companion (#1751, the kind companion, packages/code/core/companionProposal.ts):
// « For the companion of » the project with its planet, the source it comes from with its service's mark (Slack, Gmail,
// Asana) and link, then the request in clear as the companion will read it. « Hand to the companion of X » sends it; Edit
// opens the request. Handed, it says so; failed, the reason as it is.
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { Markdown } from '@omac/cockpit/web/conversation/Markdown.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { projectColor } from '@omac/cockpit/web/model.ts';
import { linkName, registerProposalBody, type ProposalBodyProps } from '@omac/cockpit/web/ProposalCard.tsx';
import { ServiceLogo, type Service } from '@omac/cockpit/web/ServiceLogo.tsx';
import './CompanionProposal.css';

const HOSTS: [RegExp, Service][] = [[/(^|\.)slack\.com$/, 'slack'], [/^mail\.google\.com$/, 'gmail'], [/(^|\.)asana\.com$/, 'asana'], [/^calendar\.google\.com$/, 'calendar']];

// The service a source's link belongs to, for its mark; null for any other link.
export function sourceService(link: string): Service | null {
  try {
    const host = new URL(link).hostname;
    return HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
  } catch {
    return null;
  }
}

const webLink = (text: string | undefined) => (text && /^https:\/\/\S+$/.test(text) ? text : '');

function CompanionBody({ proposal, draft, onDraft, editing, compact }: ProposalBodyProps) {
  const { fields } = proposal;
  const label = fields.label || fields.project || '';
  const request = draft && 'request' in draft ? draft.request : fields.request ?? '';
  const source = webLink(fields.source);
  const service = source ? sourceService(source) : null;
  return (
    <div className="companion-prop">
      <div className="companion-prop-head">
        <span className="companion-prop-to">
          <BotAvatar name={label} state="available" color={projectColor(label)} size={24} />
          <span className="companion-prop-names">
            <span className="companion-prop-eyebrow">{t('proposal.companion.to')}</span>
            <span className="companion-prop-project">{label}</span>
          </span>
        </span>
        {source ? (
          <a className="companion-prop-source" href={source} target="_blank" rel="noopener noreferrer">
            {service ? <ServiceLogo service={service} size={14} /> : null}
            {linkName(source)}
            <Glyph name="external" />
          </a>
        ) : null}
      </div>
      {editing ? (
        <label className="companion-prop-edit">
          <span>{t('proposal.field.companion.request')}</span>
          <textarea rows={8} value={request} onChange={(event) => onDraft('request', event.target.value)} />
        </label>
      ) : (
        <div className={`companion-prop-request${compact ? ' compact' : ''}`}><Markdown text={request} /></div>
      )}
      {proposal.state === 'done' ? (
        <p className="proposal-outcome companion-prop-sent"><Glyph name="check" />{t('proposal.companion.sent', { name: label })}</p>
      ) : null}
    </div>
  );
}

registerProposalBody('companion', {
  Body: CompanionBody,
  accept: () => t('proposal.companion.send'),
});
