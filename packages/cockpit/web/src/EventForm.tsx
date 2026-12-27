import type { ReactNode } from 'react';
import { language, t, tGiven } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import type { AgentProposal, ProposalKindView } from './ProposalCard.tsx';
import { ServiceLogo } from './ServiceLogo.tsx';

// A Google Calendar event (#1678) on its card: the app's logo, the day and hours large, the duration, the place, the
// invited people, a conflict the agent saw in the calendar, and that Google tells the invited people of it. Its times are
// shown as written (the event's time zone, not the browser's); edited, the wall time changes and its offset is kept.
export const EVENT_RESPONSES = ['accepted', 'tentative', 'declined'] as const;

const RESPONSE_WORD: Record<(typeof EVENT_RESPONSES)[number], () => string> = {
  accepted: () => t('proposal.event.response.accepted'), tentative: () => t('proposal.event.response.tentative'), declined: () => t('proposal.event.response.declined'),
};

const ACTION_WORD: Record<string, () => string> = {
  create: () => t('proposal.event.action.create'), update: () => t('proposal.event.action.update'),
  delete: () => t('proposal.event.action.delete'), respond: () => t('proposal.event.action.respond'),
};

const ACCEPT_WORD: Record<string, () => string> = {
  create: () => t('feed.event.create'), update: () => t('feed.event.update'), delete: () => t('feed.event.delete'), respond: () => t('feed.event.respond'),
};

// The ready action's word of an event proposal: Create, Update, Delete the event or Send the answer.
export const eventAcceptWord = (proposal: AgentProposal): string => (ACCEPT_WORD[proposal.fields.action || 'create'] ?? ACCEPT_WORD.create)();

type Wall = { date: string; time: string; zone: string };

// 2026-12-10T14:00:00+01:00 → its date, its hour and its offset as written; a date alone is a whole day.
export function wallOf(text = ''): Wall | null {
  const found = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/.exec(text.trim());
  return found ? { date: found[1], time: found[2] ?? '', zone: found[3] ?? '' } : null;
}

// The edited wall time put back with the offset it had: a datetime-local's 2026-12-10T14:30 → 2026-12-10T14:30:00+01:00.
export function withWall(local: string, previous: string): string {
  const zone = wallOf(previous)?.zone ?? '';
  if (!local.includes('T')) return local;
  return `${local}:00${zone}`;
}

const minutesOf = (wall: Wall) => Date.UTC(...(wall.date.split('-').map(Number) as [number, number, number])) / 60_000
  + (wall.time ? Number(wall.time.slice(0, 2)) * 60 + Number(wall.time.slice(3)) : 0);

export function durationText(start: Wall, end: Wall | null): string {
  if (!end) return '';
  const minutes = !start.time ? minutesOf(end) - minutesOf(start) : (Date.parse(`${end.date}T${end.time}:00${end.zone}`) - Date.parse(`${start.date}T${start.time}:00${start.zone}`)) / 60_000;
  if (!(minutes > 0)) return '';
  if (!start.time) return minutes <= 1440 ? t('proposal.event.all_day') : t('proposal.event.days', { n: Math.round(minutes / 1440) });
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours && rest ? t('proposal.event.hours_minutes', { h: hours, m: String(rest).padStart(2, '0') }) : hours ? t('proposal.event.hours', { h: hours }) : t('proposal.event.minutes', { m: rest });
}

const dayText = (wall: Wall) => new Intl.DateTimeFormat(language() || undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  .format(new Date(`${wall.date}T00:00:00Z`));

const webLink = (text = '') => (/^https:\/\/\S+$/.test(text) ? text : '');

function Line({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return <div className="event-line" role="group" aria-label={label} title={label}><span className="event-line-icon" aria-hidden="true"><Glyph name={icon} /></span><div className="event-line-text">{children}</div></div>;
}

export function EventForm({ kind, proposal, draft, onDraft }: { kind: ProposalKindView; proposal: AgentProposal; draft: Record<string, string> | null; onDraft: (name: string, value: string) => void }) {
  const label = (name: string) => tGiven(kind.fields[name]?.key, kind.fields[name]?.label ?? name);
  const value = (name: string) => (draft && name in draft ? draft[name] : proposal.fields[name] ?? '');
  const writable = (name: string) => !!draft && !!kind.fields[name]?.editable;
  const action = proposal.fields.action || 'create';
  const start = wallOf(value('start'));
  const end = wallOf(value('end'));
  const attendees = value('attendees').split(',').map((one) => one.trim()).filter(Boolean);
  const link = webLink(proposal.fields.event);
  const timed = (name: 'start' | 'end') => {
    const wall = wallOf(value(name));
    const local = wall ? (wall.time ? `${wall.date}T${wall.time}` : wall.date) : '';
    return (
      <label className="feed-field">
        <span>{label(name)}</span>
        <input type={wall && !wall.time ? 'date' : 'datetime-local'} value={local} onChange={(event) => onDraft(name, withWall(event.target.value, value(name)))} />
      </label>
    );
  };
  const text = (name: string, multiline = false) => (writable(name)
    ? (
      <label className="feed-field">
        <span>{label(name)}</span>
        {multiline ? <textarea rows={3} value={value(name)} onChange={(event) => onDraft(name, event.target.value)} />
          : <input value={value(name)} placeholder={name === 'title' ? undefined : t('proposal.optional')} onChange={(event) => onDraft(name, event.target.value)} />}
      </label>
    ) : null);
  const times = action !== 'respond' && action !== 'delete' && (start || end);
  const notified = (proposal.state === 'pending' || proposal.state === 'failed') && (action === 'delete' || ((action === 'create' || action === 'update') && attendees.length > 0));
  return (
    <div className="feed-form proposal-form proposal-event">
      <div className={`event-head action-${action}`}>
        <ServiceLogo service="calendar" size={36} className="event-logo" />
        <div className="event-when">
          <span className="event-action">{(ACTION_WORD[action] ?? ACTION_WORD.create)()}</span>
          {value('title') ? <strong className="event-title">{value('title')}</strong> : null}
          {start ? (
            <>
              <span className="event-day">{dayText(start)}</span>
              <span className="event-hours">
                {start.time ? `${start.time}${end?.time ? ` – ${end.time}` : ''}` : t('proposal.event.all_day')}
                {durationText(start, end) && start.time ? <span className="event-duration">{durationText(start, end)}</span> : null}
              </span>
            </>
          ) : null}
        </div>
        {link ? <a className="decision-link event-open" href={link} target="_blank" rel="noopener noreferrer">Google Calendar<Glyph name="external" /></a> : null}
      </div>
      {proposal.fields.conflict ? (
        <div className="event-conflict" role="note"><Glyph name="alert" /><strong>{t('proposal.event.conflict')}</strong> {proposal.fields.conflict}</div>
      ) : null}
      {draft && writable('title') && action !== 'respond' && action !== 'delete' ? text('title') : null}
      {draft && times ? <div className="feed-pair proposal-form-pair">{timed('start')}{timed('end')}</div> : null}
      {action === 'respond' ? (
        <div className="feed-field">
          <span>{label('response')}</span>
          <div className="event-responses" role="radiogroup" aria-label={label('response')}>
            {EVENT_RESPONSES.map((one) => (
              <button key={one} type="button" role="radio" aria-checked={value('response') === one} disabled={!writable('response')}
                className={`event-response${value('response') === one ? ' chosen' : ''}`} onClick={() => onDraft('response', one)}>
                {RESPONSE_WORD[one]()}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {draft && action !== 'respond' && action !== 'delete' ? <>{text('location')}{text('attendees')}{text('description', true)}</> : (
        <>
          {value('location') ? <Line icon="map" label={label('location')}>{value('location')}</Line> : null}
          {attendees.length ? (
            <Line icon="account" label={label('attendees')}>
              <ul className="event-people">{attendees.map((one) => <li key={one}>{one}</li>)}</ul>
            </Line>
          ) : null}
          {value('description') ? <Line icon="page" label={label('description')}><span className="proposal-form-text">{value('description')}</span></Line> : null}
        </>
      )}
      {notified ? <p className="event-notice">{action === 'delete' ? t('proposal.event.delete_notice') : t('proposal.event.notify', { n: attendees.length })}</p> : null}
    </div>
  );
}
