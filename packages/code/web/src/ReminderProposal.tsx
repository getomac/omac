// omac — the card of a reminder that fired (#1923, the kind reminder, packages/code/core/reminderProposal.ts): what to
// remind leads, then when it was due, its project and what it is about (the PR, the task, the issue). Done closes it;
// Later… opens the dates of « Remind me… » (in an hour, tomorrow 9:00, in a week, a date picked) and sets the reminder
// again; Dismiss sets it aside. A reminder that woke the companion says so, and shows what the companion did once it
// reported on it.
import { useState } from 'react';
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { projectColor } from '@omac/cockpit/web/model.ts';
import { registerProposalBody, type AgentProposal, type ProposalAction, type ProposalBodyProps } from '@omac/cockpit/web/ProposalCard.tsx';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { select } from '@omac/cockpit/web/ui.ts';
import { PRESETS, PRESET_NAMES, dueText, localValue, presetDate, type Preset } from './Watches.tsx';
import { EndingProject } from './EndingParts.tsx';
import './ReminderProposal.css';

const DISMISSED = 'dismissed';

// What the reminder is about: its PR (a link), its task (opened in the cockpit), its issue.
function About({ fields }: { fields: Record<string, string> }) {
  const name = [fields.issue ? `#${fields.issue}` : fields.target_kind === 'issue' ? `#${fields.target}` : '', fields.title ?? ''].filter(Boolean).join(' ');
  const pr = fields.pr || (fields.target_kind === 'pr' ? fields.target : '');
  return (
    <>
      {name && fields.path ? <button type="button" className="reminder-task" onClick={() => select(fields.path)}>{name}</button> : name ? <span>· {name}</span> : null}
      {fields.pr_url ? <a className="reminder-link" href={fields.pr_url} target="_blank" rel="noopener noreferrer"><ServiceLogo service="github" size={14} />PR #{pr} ↗</a> : pr ? <span>· PR #{pr}</span> : null}
    </>
  );
}

// The dates of Later…, the one picked set in the draft as the date to remind again.
function LaterDates({ onDraft }: { onDraft: ProposalBodyProps['onDraft'] }) {
  const [now] = useState(() => Date.now());
  const [preset, setPreset] = useState<Preset | ''>('');
  const [picked, setPicked] = useState(() => localValue(new Date(now + 2 * 86400 * 1000)));
  const choose = (one: Preset, value = picked) => {
    setPreset(one);
    const due = presetDate(one, now, value);
    onDraft('later', due ? String(Math.round(due.getTime() / 1000)) : '');
  };
  return (
    <div className="watch-events reminder-later" role="radiogroup" aria-label={t('reminder.later')}>
      {PRESETS.map((one) => (
        <button key={one} type="button" role="radio" aria-checked={preset === one} className={preset === one ? 'on' : undefined} onClick={() => choose(one)}>{PRESET_NAMES[one]()}</button>
      ))}
      {preset === 'pick' ? <input className="watch-input" type="datetime-local" aria-label={t('watch.remind.pick')} value={picked} onChange={(event) => { setPicked(event.target.value); choose('pick', event.target.value); }} /> : null}
    </div>
  );
}

function Outcome({ proposal }: { proposal: AgentProposal }) {
  if (proposal.state !== 'done') return null;
  const later = proposal.fields.choice === 'later' && proposal.fields.later ? dueText(Number(proposal.fields.later), language()) : '';
  return <p className="merge-prop-outcome good" role="status"><Glyph name={later ? 'later' : 'check'} />{later ? t('reminder.done.later', { when: later }) : t('reminder.done.done')}</p>;
}

function ReminderBody({ proposal, onDraft, opened, compact }: ProposalBodyProps) {
  const { fields } = proposal;
  const project = fields.label || fields.project;
  const companion = proposal.by === 'agent' && proposal.result;
  return (
    <div className="merge-prop">
      <div className="ending-meta">
        <span className="reminder-due"><Glyph name="later" />{t('reminder.due', { when: dueText(Number(fields.due_at), language()) })}</span>
        <EndingProject name={project} />
        <About fields={fields} />
      </div>
      {companion ? (
        <p className="reminder-companion"><BotAvatar name={project} state="available" color={projectColor(project)} size={16} /><span><b>{t('reminder.companion')}</b> {proposal.result}</span></p>
      ) : fields.mode === 'wake' && proposal.state === 'pending' ? (
        <p className="reminder-woken">{t('reminder.woken')}</p>
      ) : null}
      {opened && proposal.state === 'pending' && !compact ? <LaterDates onDraft={onDraft} /> : null}
      <Outcome proposal={proposal} />
    </div>
  );
}

// Done first; Later… opens the dates, a date picked becomes « Remind me … »; Dismiss beside.
export function reminderActions(proposal: AgentProposal, draft: Record<string, string> | null): ProposalAction[] {
  const done: ProposalAction = { label: t('reminder.done'), answer: 'accept', fields: { choice: 'done' } };
  const dismiss: ProposalAction = { label: t('todo.dismiss'), answer: 'refuse', tone: 'ghost', reply: DISMISSED };
  const later = draft?.later;
  if (later) return [{ label: t('reminder.later_at', { when: dueText(Number(later), language()) }), answer: 'accept', tone: 'primary', fields: { choice: 'later', later } }, { ...done, tone: 'secondary' }, dismiss];
  return [{ ...done, tone: 'primary' }, { label: t('reminder.later'), answer: 'open', icon: 'later', tone: 'secondary' }, dismiss];
}

registerProposalBody('reminder', {
  Body: ReminderBody,
  label: () => t('reminder.label'),
  sentence: (proposal) => proposal.fields.text || proposal.why,
  actions: reminderActions,
  accept: () => t('reminder.done'),
  editable: () => false,
  ownLater: true,
  deck: {
    label: () => t('reminder.label'),
    title: (proposal) => proposal.fields.text || proposal.why,
    link: (proposal) => proposal.fields.pr_url ?? '',
  },
});
