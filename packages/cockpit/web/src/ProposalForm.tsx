import { Fragment, type ReactNode, useState } from 'react';
import { type ValueLine, changedLines, folds } from './changeValue.ts';
import { t, tGiven } from './i18n.ts';
import { EventForm } from './EventForm.tsx';
import { Glyph } from './icons.tsx';
import { type AgentProposal, type ProposalKindView, linkName } from './ProposalCard.tsx';
import './ProactiveFeed.css';

// The ready form of a mail, an Asana change or a Slack message (#1567): its fields as the action will go, the editable ones
// written in place while it waits (DRAFT), read once answered. An Asana change shows each field before → after, a task to
// create its project and name, a task to close says so; a link reads as its app's name (Asana ↗), as in the card's sentence.
// A calendar event (#1678) is drawn by EventForm.
export const FORM_KINDS = ['mail', 'asana', 'slack', 'event'];

const CHANGE_NAMES: Record<string, () => string> = {
  assignee: () => t('proposal.asana.assignee'), due: () => t('proposal.asana.due'), due_on: () => t('proposal.asana.due'), status: () => t('proposal.asana.status'), priority: () => t('proposal.asana.priority'),
};

const changesOf = (text: string): [string, string, string][] => {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    return Object.entries(value).flatMap(([name, pair]) => (Array.isArray(pair) && pair.length === 2 ? [[name, String(pair[0]), String(pair[1])] as [string, string, string]] : []));
  } catch {
    return [];
  }
};

const webLink = (text: string) => (/^https:\/\/\S+$/.test(text) ? text : '');

function Link({ href }: { href: string }) {
  const safe = webLink(href);
  return safe ? <a className="decision-link" href={safe} title={safe} target="_blank" rel="noopener noreferrer">{linkName(safe)}<Glyph name="external" /></a> : <span>{href}</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="feed-field"><span>{label}</span>{children}</label>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="feed-field proposal-fact"><span>{label}</span><div className="feed-text">{children}</div></div>;
}

// A value of a change, before or after, line by line: a changed line struck before and bold after, a line of context
// plain; past a few lines folded, « Show all » opening it (#1939).
export function ChangeValue({ lines, before = false }: { lines: ValueLine[]; before?: boolean }) {
  const [open, setOpen] = useState(false);
  const long = folds(lines.map((line) => line.text).join('\n'));
  return (
    <div className={`feed-change-value${long && !open ? ' folded' : ''}`}>
      <span className={before ? 'feed-change-before' : 'feed-change-after'}>
        {lines.map((line, at) => (
          <Fragment key={at}>
            {at ? '\n' : null}
            {!line.changed ? <span className="feed-change-same">{line.text}</span> : before ? <s>{line.text}</s> : <b>{line.text}</b>}
          </Fragment>
        ))}
      </span>
      {long ? <button type="button" className="feed-change-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('proposal.change.less') : t('proposal.change.all')}</button> : null}
    </div>
  );
}

function ChangeRow({ name, before, after }: { name: string; before: string; after: string }) {
  const shown = changedLines(before, after);
  return (
    <div className="feed-change" role="row">
      <span className="feed-change-field">{Object.prototype.hasOwnProperty.call(CHANGE_NAMES, name) ? CHANGE_NAMES[name]() : name}</span>
      <ChangeValue lines={shown.before} before />
      <span className="feed-change-arrow" aria-hidden="true">→</span>
      <ChangeValue lines={shown.after} />
    </div>
  );
}

export function ProposalForm({ kind, proposal, draft, onDraft }: { kind: ProposalKindView; proposal: AgentProposal; draft: Record<string, string> | null; onDraft: (name: string, value: string) => void }) {
  const label = (name: string) => tGiven(kind.fields[name]?.key, kind.fields[name]?.label ?? name);
  const value = (name: string) => (draft && name in draft ? draft[name] : proposal.fields[name] ?? '');
  const writable = (name: string) => !!draft && !!kind.fields[name]?.editable;
  const text = (name: string, rows = 0, optional = false) => {
    if (!writable(name)) return value(name) ? <Fact key={name} label={label(name)}><span className="proposal-form-text">{value(name)}</span></Fact> : null;
    return (
      <Field key={name} label={label(name)}>
        {rows
          ? <textarea rows={rows} value={value(name)} onChange={(event) => onDraft(name, event.target.value)} />
          : <input value={value(name)} placeholder={optional ? t('proposal.optional') : undefined} onChange={(event) => onDraft(name, event.target.value)} />}
      </Field>
    );
  };
  if (proposal.kind === 'event') return <EventForm kind={kind} proposal={proposal} draft={draft} onDraft={onDraft} />;
  if (proposal.kind === 'mail') return <div className="feed-form proposal-form">{text('to')}{text('cc', 0, true)}{text('subject')}{text('body', 8)}</div>;
  if (proposal.kind === 'slack') {
    return (
      <div className="feed-form proposal-form">
        <div className="feed-pair proposal-form-pair">
          <Fact label={label('channel')}>{proposal.fields.channel}</Fact>
          {proposal.fields.thread ? <Fact label={label('thread')}><Link href={proposal.fields.thread} /></Fact> : null}
        </div>
        {text('text', 4)}
      </div>
    );
  }
  const changes = changesOf(proposal.fields.changes ?? '');
  const action = proposal.fields.action || 'update';
  return (
    <div className="feed-form proposal-form">
      {action === 'create'
        ? <>{proposal.fields.project ? <Fact label={label('project')}><Link href={proposal.fields.project} /></Fact> : null}{text('name')}</>
        : <Fact label={label('task')}><Link href={proposal.fields.task ?? ''} /></Fact>}
      {action === 'complete' ? <Fact label={label('action')}>{t('proposal.asana.complete')}</Fact> : null}
      {changes.length ? (
        <div className="feed-changes" role="table" aria-label={label('changes')}>
          <div className="feed-change head" role="row"><span>{t('feed.asana.field')}</span><span>{t('feed.asana.before')}</span><span aria-hidden="true" /><span>{t('feed.asana.after')}</span></div>
          {changes.map(([name, before, after]) => <ChangeRow key={name} name={name} before={before} after={after} />)}
        </div>
      ) : null}
      {text('comment', 3)}
    </div>
  );
}
