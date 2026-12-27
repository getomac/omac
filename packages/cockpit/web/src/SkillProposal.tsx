// omac — the card of a skill made of what the user asks again and again (#2062, the kind skill,
// packages/conversation/core/skillProposal.ts): the request, the messages seen with their day, the skill's name, when it is
// used and its text, folded; Edit opens the three in place. Created, it says how to use it and where it is.
import { type ReactNode, useState } from 'react';
import { isLong } from './deckCard.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { registerProposalBody, type AgentProposal, type ProposalBodyProps } from './ProposalCard.tsx';
import './SkillProposal.css';

const SEEN_SHOWN = 3;
const TEXT_LINES = 6;

// The messages of the card's source, a line each: « mon 2026-11-09 09:05 the text » (rhythm.ts).
type Seen = { at: Date; text: string };
export function seenOf(source: string): Seen[] {
  return source.split('\n').flatMap((line) => {
    const found = /^[a-z]{3} (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) (.+)$/.exec(line);
    return found ? [{ at: new Date(`${found[1]}T${found[2]}:00`), text: found[3] }] : [];
  });
}

const dayOf = (at: Date) => new Intl.DateTimeFormat(language() || undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(at);

function SeenList({ source }: { source: string }) {
  const [all, setAll] = useState(false);
  const seen = seenOf(source);
  if (!seen.length) return null;
  return (
    <section className="skill-ask-part">
      <h4>{tn('proposal.skill.seen', seen.length)}</h4>
      <ul className="skill-ask-seen">
        {(all ? seen : seen.slice(-SEEN_SHOWN)).map((one) => <li key={one.at.getTime() + one.text}><time dateTime={one.at.toISOString()}>{dayOf(one.at)}</time><span>{one.text}</span></li>)}
      </ul>
      {seen.length > SEEN_SHOWN ? <button type="button" className="skill-ask-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('deck.fold') : tn('proposal.skill.seen_all', seen.length)}</button> : null}
    </section>
  );
}

function SkillText({ text, lines = TEXT_LINES }: { text: string; lines?: number }) {
  const [open, setOpen] = useState(false);
  const long = isLong(text, lines);
  return (
    <>
      <div className={`skill-ask-text${long && !open ? ' folded' : ''}`} style={long && !open ? { WebkitLineClamp: lines } : undefined}>{text}</div>
      {long ? <button type="button" className="skill-ask-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('deck.fold') : t('deck.read_all')}</button> : null}
    </>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="skill-ask-part"><h4>{title}</h4>{children}</section>;

function SkillBody({ proposal, draft, onDraft, editing, compact }: ProposalBodyProps) {
  const { fields, state } = proposal;
  const value = (name: string) => (draft && name in draft ? draft[name] : fields[name] ?? '');
  if (state === 'refused' || state === 'replaced') return null;
  if (state === 'done') {
    return (
      <div className="skill-ask">
        <p className="proposal-outcome skill-ask-done"><Glyph name="check" /><span>{t('proposal.skill.done', { name: fields.name })}</span></p>
        <p className="skill-ask-where">{t('proposal.skill.where', { name: fields.name })}</p>
      </div>
    );
  }
  if (editing) {
    return (
      <div className="skill-ask skill-ask-edit">
        <label><span>{t('proposal.field.skill.name')}</span><input value={value('name')} spellCheck={false} autoCapitalize="none" autoCorrect="off" onChange={(event) => onDraft('name', event.target.value)} /></label>
        <label><span>{t('proposal.field.skill.description')}</span><textarea rows={3} value={value('description')} onChange={(event) => onDraft('description', event.target.value)} /></label>
        <label><span>{t('proposal.field.skill.body')}</span><textarea rows={12} value={value('body')} onChange={(event) => onDraft('body', event.target.value)} /></label>
      </div>
    );
  }
  return (
    <div className="skill-ask">
      <Part title={t('proposal.field.skill.name')}><code className="skill-ask-name">/{value('name')}</code></Part>
      <Part title={t('proposal.field.skill.description')}><p>{value('description')}</p></Part>
      {compact ? null : (
        <>
          <SeenList source={proposal.source} />
          <Part title={t('proposal.field.skill.body')}><SkillText text={value('body')} /></Part>
          <p className="skill-ask-where">{t('proposal.skill.where', { name: value('name') })}</p>
        </>
      )}
    </div>
  );
}

const asked = (proposal: AgentProposal) => {
  const request = proposal.fields.request || proposal.fields.name || '';
  return request.charAt(0).toLocaleUpperCase(language() || undefined) + request.slice(1);
};

registerProposalBody('skill', {
  Body: SkillBody,
  accept: () => t('proposal.skill.create'),
  label: () => t('proposal.skill.label'),
  title: asked,
  sentence: (proposal) => proposal.why,
  retry: true,
  ownSource: true,
  deck: {
    label: () => t('proposal.skill.label'),
  },
});
