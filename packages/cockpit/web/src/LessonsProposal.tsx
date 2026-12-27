// omac — the card that tidies a project's lessons near their budget (#2086, the kind lessons,
// packages/conversation/core/lessonsProposal.ts): a line for each lesson to archive or group to merge, with its reason, all
// ticked; the user unticks what stays as it is. Applied, it says what was done and where a lesson is restored.
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { Pill } from './Pill.tsx';
import { registerProposalBody, type AgentProposal, type ProposalBodyProps } from './ProposalCard.tsx';
import './LessonsProposal.css';

type TidyLine = { op: 'archive' | 'merge'; ids: number[]; text?: string; why: string; lessons: { id: number; text: string; repo: string }[] };
const linesOf = (proposal: AgentProposal) => JSON.parse(proposal.fields.items) as TidyLine[];
const skipped = (proposal: AgentProposal, draft: Record<string, string> | null) => new Set(JSON.parse(draft?.skip || proposal.fields.skip || '[]') as number[]);

// What the refusal tells the companion: a refusal of the card's own buttons goes with its words.
const KEEP_ALL = 'leave the lessons as they are';

const countOf = (lines: TidyLine[]) => {
  const archived = lines.filter((line) => line.op === 'archive').reduce((sum, line) => sum + line.ids.length, 0);
  return { archived, merged: lines.filter((line) => line.op === 'merge').length };
};

const titleOf = (proposal: AgentProposal) => {
  const { archived, merged } = countOf(linesOf(proposal));
  return [archived ? tn('proposal.lessons.to_archive', archived) : '', merged ? tn('proposal.lessons.to_merge', merged) : ''].filter(Boolean).join(', ');
};

function TidyRow({ line, kept, onKeep, disabled }: { line: TidyLine; kept: boolean; onKeep: () => void; disabled: boolean }) {
  const repos = [...new Set(line.lessons.map((lesson) => lesson.repo).filter(Boolean))];
  return (
    <li>
      <label className={`lesson-tidy-row${kept ? '' : ' off'}`}>
        <input type="checkbox" checked={kept} disabled={disabled} onChange={onKeep} />
        <span className="lesson-tidy-said">
          <span className="lesson-tidy-head"><b>{line.op === 'merge' ? t('proposal.lessons.merge') : t('lessons.archive')}</b>{repos.map((repo) => <Pill key={repo} tone="accent">{repo}</Pill>)}</span>
          {line.op === 'merge' ? (
            <>
              <span className="lesson-tidy-text">{line.text}</span>
              <span className="lesson-tidy-from">{t('proposal.lessons.replaces')}</span>
              {line.lessons.map((lesson) => <span key={lesson.id} className="lesson-tidy-source">{lesson.text}</span>)}
            </>
          ) : line.lessons.map((lesson) => <span key={lesson.id} className="lesson-tidy-text">{lesson.text}</span>)}
          <span className="lesson-tidy-why">{line.why}</span>
        </span>
      </label>
    </li>
  );
}

function LessonsBody({ proposal, draft, onDraft }: ProposalBodyProps) {
  const { state } = proposal;
  if (state === 'refused' || state === 'replaced') return null;
  const lines = linesOf(proposal);
  const skip = skipped(proposal, draft);
  if (state === 'done') {
    const { archived, merged } = countOf(lines.filter((_, index) => !skip.has(index)));
    const said = [archived ? tn('proposal.lessons.archived', archived) : '', merged ? tn('proposal.lessons.merged', merged) : '', skip.size ? tn('proposal.lessons.kept', skip.size) : ''].filter(Boolean).join(', ');
    return (
      <div className="lesson-tidy">
        <p className="proposal-outcome lesson-tidy-done"><Glyph name="check" /><span>{said}</span></p>
        <p className="lesson-tidy-where">{t('proposal.lessons.where')}</p>
      </div>
    );
  }
  const toggle = (index: number) => {
    const next = skip.has(index) ? [...skip].filter((one) => one !== index) : [...skip, index].sort((a, b) => a - b);
    onDraft('skip', next.length ? JSON.stringify(next) : '');
  };
  return (
    <ul className="lesson-tidy lesson-tidy-lines">
      {lines.map((line, index) => <TidyRow key={line.ids.join()} line={line} kept={!skip.has(index)} disabled={state !== 'pending'} onKeep={() => toggle(index)} />)}
    </ul>
  );
}

registerProposalBody('lessons', {
  Body: LessonsBody,
  accept: () => t('proposal.lessons.apply'),
  editable: () => true,
  label: () => t('proposal.lessons.label'),
  title: titleOf,
  sentence: (proposal) => proposal.why,
  actions: (proposal, draft) => {
    const kept = linesOf(proposal).length - skipped(proposal, draft).size;
    return [
      ...(kept ? [{ label: tn('proposal.lessons.apply_n', kept), answer: 'accept' as const, tone: 'primary' as const }] : []),
      { label: t('proposal.refuse'), answer: 'refuse', tone: 'secondary', reply: KEEP_ALL },
    ];
  },
  retry: true,
  icon: 'check',
  deck: { label: () => t('proposal.lessons.label') },
});
