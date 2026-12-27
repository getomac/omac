// omac — the card of a PR the companion proposes to merge (#1734, the kind merge, packages/code/core/mergeProposal.ts): the
// GitHub mark, the PR's number (a link) and title, the project with its planet and the repo, the issue; the companion's review
// read as Markdown; the tests it ran as green or red boxes, with the tree they ran on; the captures; what follows the merge.
// When the PR's task shows a head other than the one reviewed, the card says so: a new commit needs a new review. Merge runs
// it; « Send back with feedback » opens a field whose text goes to the task's agent. After the click: « Merging… », then
// « Merged, omac restarts » (or updates), or the reason it was not merged.
import { useState } from 'react';
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { Markdown } from '@omac/cockpit/web/conversation/Markdown.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { DraftText } from '@omac/cockpit/web/DraftText.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { projectColor, repoUrl } from '@omac/cockpit/web/model.ts';
import { linkName, registerProposalBody, type AgentProposal, type CardFact, type ProposalBodyProps } from '@omac/cockpit/web/ProposalCard.tsx';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import './MergeProposal.css';
import { EndingFacts, EndingProject, Verdict } from './EndingParts.tsx';
import { Fact } from '@omac/cockpit/web/ListDetail.tsx';

import { type MergeTest, testsSummary } from './mergeCompact.ts';
export type { MergeTest };

// The tests as the companion gave them: a JSON list of {name, ok, detail}, else its text as one line each, without a verdict.
export const testsOf = (text: string | undefined): MergeTest[] | string => {
  if (!text?.trim()) return [];
  try {
    const value = JSON.parse(text) as MergeTest[];
    if (Array.isArray(value)) return value.filter((one) => one && typeof one.name === 'string');
  } catch {}
  return text;
};

const capturesOf = (text: string | undefined): string[] => {
  if (!text?.trim()) return [];
  try {
    const value = JSON.parse(text) as unknown;
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
  } catch {}
  return text.split(/\n|,\s+(?=https?:)/).map((one) => one.trim()).filter(Boolean);
};

// A capture's link reads as its file's name (two shots of one site would read the same by their host).
const captureName = (link: string): string => {
  try {
    return decodeURIComponent(new URL(link).pathname.split('/').filter(Boolean).pop() ?? '') || linkName(link);
  } catch {
    return linkName(link);
  }
};

// The PR's task, when omac has it, carries its head now (pr_head): another than the reviewed one means a new commit.
export const headMoved = (reviewed: string, now: string | undefined): boolean => {
  const current = (now ?? '').trim().toLowerCase();
  if (!current || current === '-' || !reviewed) return false;
  return !(current.startsWith(reviewed) || reviewed.startsWith(current));
};

const AFTER: Record<string, () => string> = {
  none: () => '', update: () => t('proposal.merge.after.update'), 'update-restart': () => t('proposal.merge.after.update_restart'),
};

// What the merge did, in words.
function mergedWords({ fields, result }: AgentProposal): string {
  if (/requested/i.test(result)) return t('proposal.merge.requested');
  if (/runs once the update or restart under way ends/.test(result)) return t('proposal.merge.merged_queued');
  return fields.after === 'update-restart' ? t('proposal.merge.merged_restart') : fields.after === 'update' ? t('proposal.merge.merged_update') : t('proposal.merge.merged');
}

function Outcome({ proposal }: { proposal: AgentProposal }) {
  if (proposal.state === 'accepted' || proposal.state === 'modified') {
    return <p className="merge-prop-outcome running" role="status"><span className="merge-prop-spinner" aria-hidden="true" />{t('proposal.merge.merging')}</p>;
  }
  if (proposal.state === 'done') {
    return <p className="merge-prop-outcome good" role="status"><Glyph name="merge" />{mergedWords(proposal)}</p>;
  }
  if (proposal.state === 'failed' && !proposal.undecided) {
    const moved = /new commit since the review/i.test(proposal.result);
    return <p className="merge-prop-outcome bad" role="status"><Glyph name="alert" />{moved ? t('proposal.merge.moved_failed') : t('proposal.merge.failed')}</p>;
  }
  if (proposal.state === 'refused' && proposal.reply) {
    return (
      <div className="merge-prop-outcome back" role="status">
        <span>{t('proposal.merge.sent_back')}</span>
        <p>{proposal.reply}</p>
      </div>
    );
  }
  return null;
}

// In a chat (compact): the tests on one line, the tree, what follows the merge; the review, each test and the captures
// are in To do, behind Details.
function Compact({ proposal, tests, after }: { proposal: AgentProposal; tests: MergeTest[] | string; after: string }) {
  const summary = Array.isArray(tests) ? testsSummary(tests) : null;
  return (
    <div className="merge-prop-compact">
      {summary && summary.total ? (
        <p className={`merge-prop-line ${summary.failed.length ? 'bad' : 'good'}`}>
          <Glyph name={summary.failed.length ? 'close' : 'check'} />
          <span>{t('proposal.merge.tests')} <b>{summary.passed}/{summary.total}</b>{summary.failed.length ? ` · ${summary.failed.join(', ')}` : ''}</span>
        </p>
      ) : typeof tests === 'string' && tests ? <p className="merge-prop-line"><Glyph name="check" /><span>{tests.split('\n')[0]}</span></p> : null}
      {proposal.fields.tree ? <p className="merge-prop-line"><Glyph name="branch" /><span>{proposal.fields.tree}</span></p> : null}
      {after && proposal.state === 'pending' ? <p className="merge-prop-line"><Glyph name="restart" /><span>{after}</span></p> : null}
    </div>
  );
}

function MergeBody(props: ProposalBodyProps) {
  return props.proposal.fields.verdict ? <ShortBody {...props} /> : <LongBody {...props} />;
}

function TestList({ tests }: { tests: MergeTest[] }) {
  return (
    <ul className="merge-prop-tests">
      {tests.map((one, index) => (
        <li key={`${one.name}-${index}`} className={one.ok ? 'good' : 'bad'}>
          <span className="merge-prop-box" aria-label={one.ok ? t('proposal.merge.test_ok') : t('proposal.merge.test_bad')}><Glyph name={one.ok ? 'check' : 'close'} /></span>
          <span className="merge-prop-test-name">{one.name}</span>
          {one.detail ? <span className="merge-prop-test-detail">{one.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
}

// A capture: its link by its file's name; SEEN (in large), the image itself, while it can be read from here.
function Capture({ link, seen }: { link: string; seen?: boolean }) {
  const [unread, setUnread] = useState(false);
  if (!/^https?:\/\/\S+$/.test(link)) return <li><span><Glyph name="image" />{link}</span></li>;
  if (seen && !unread) return <li className="seen"><a href={link} target="_blank" rel="noopener noreferrer"><img src={link} alt={captureName(link)} loading="lazy" onError={() => setUnread(true)} /><small>{captureName(link)}</small></a></li>;
  return <li><a href={link} target="_blank" rel="noopener noreferrer"><Glyph name="image" />{captureName(link)}</a></li>;
}
const Captures = ({ captures, seen }: { captures: string[]; seen?: boolean }) => <ul className={`merge-prop-captures${seen ? ' seen' : ''}`}>{captures.map((one) => <Capture key={one} link={one} seen={seen} />)}</ul>;

// A card from before #1852, without a verdict: the review and the tests in full.
function LongBody({ proposal, compact }: ProposalBodyProps) {
  const { fields } = proposal;
  const checkout = fields.checkout ?? fields.project ?? '';
  const repo = useSelector(domains, (state) => repoUrl(state.github, checkout));
  const task = useSelector(domains, (state) => state.tasks.find((row) => row.root === checkout && row.pr === fields.pr));
  const prLink = fields.pr_url || (repo ? `${repo}/pull/${fields.pr}` : '');
  const issueLink = fields.issue && repo ? `${repo}/issues/${fields.issue}` : '';
  const head = (fields.head ?? '').slice(0, 7);
  const moved = proposal.state === 'pending' && headMoved(fields.head ?? '', task?.pr_head);
  const tests = testsOf(fields.tests);
  const captures = capturesOf(fields.captures);
  const after = AFTER[fields.after ?? 'none']?.() ?? '';
  const passed = Array.isArray(tests) ? tests.filter((one) => one.ok).length : 0;
  return (
    <div className="merge-prop">
      <div className="merge-prop-head">
        <ServiceLogo service="github" size={20} />
        {prLink
          ? <a className="merge-prop-number" href={prLink} target="_blank" rel="noopener noreferrer">PR #{fields.pr}<Glyph name="external" /></a>
          : <span className="merge-prop-number">PR #{fields.pr}</span>}
        <span className="merge-prop-project">
          <BotAvatar name={fields.label || fields.project} state="available" color={projectColor(fields.label || fields.project)} size={18} />
          <span>{fields.label || fields.project}</span>
          {fields.repo ? <span className="merge-prop-repo">/ {fields.repo}</span> : null}
        </span>
        {fields.issue ? (
          issueLink
            ? <a className="merge-prop-issue" href={issueLink} target="_blank" rel="noopener noreferrer">#{fields.issue}</a>
            : <span className="merge-prop-issue">#{fields.issue}</span>
        ) : null}
      </div>
      {moved ? (
        <p className="merge-prop-moved" role="alert"><Glyph name="alert" />{t('proposal.merge.moved', { reviewed: head, now: (task?.pr_head ?? '').slice(0, 7) })}</p>
      ) : null}
      {compact ? <Compact proposal={proposal} tests={tests} after={after} /> : <>
      <section className="merge-prop-section">
        <h4>{t('proposal.merge.review')}{head ? <code className="merge-prop-head-sha" title={fields.head}>{head}</code> : null}</h4>
        <div className="merge-prop-review"><Markdown text={fields.review ?? ''} /></div>
      </section>
      {(Array.isArray(tests) ? tests.length > 0 : !!tests) ? (
        <section className="merge-prop-section">
          <h4>
            {t('proposal.merge.tests')}
            {Array.isArray(tests) ? <span className={`merge-prop-count${passed === tests.length ? ' good' : ' bad'}`}>{passed}/{tests.length}</span> : null}
          </h4>
          {Array.isArray(tests) ? (
            <TestList tests={tests} />
          ) : <p className="merge-prop-test-text">{tests}</p>}
          {fields.tree ? <p className="merge-prop-tree"><Glyph name="branch" />{fields.tree}</p> : null}
        </section>
      ) : null}
      {captures.length ? (
        <section className="merge-prop-section">
          <h4>{t('proposal.merge.captures')}</h4>
          <Captures captures={captures} />
        </section>
      ) : null}
      {after && proposal.state === 'pending' ? <p className="merge-prop-after"><Glyph name="restart" />{after}</p> : null}
      </>}
      <Outcome proposal={proposal} />
    </div>
  );
}

// A card of a task's end (#1852): the GitHub mark, the project's planet, the PR and its issue on one line; its facts, what
// changes for the user, one risk, the tests and the tree they ran on, what follows the merge; a fix recommended shows the
// feedback drafted for the agent, changed in place; the review, each test, the captures and the diff folded under Details.
function ShortBody({ proposal, compact, draft, onDraft, large }: Pick<ProposalBodyProps, 'proposal' | 'compact' | 'draft' | 'onDraft' | 'large'>) {
  const { fields } = proposal;
  const checkout = fields.checkout ?? fields.project ?? '';
  const repo = useSelector(domains, (state) => repoUrl(state.github, checkout));
  const prLink = fields.pr_url || (repo ? `${repo}/pull/${fields.pr}` : '');
  const tests = testsOf(fields.tests);
  const summary = Array.isArray(tests) ? testsSummary(tests) : null;
  const captures = capturesOf(fields.captures);
  const after = AFTER[fields.after ?? 'none']?.() ?? '';
  const fix = fields.recommend === 'fix';
  const pending = proposal.state === 'pending';
  const project = fields.label || fields.project;
  return (
    <div className="merge-prop">
      {large ? null : (
        <div className="ending-meta">
          <ServiceLogo service="github" size={16} />
          <EndingProject name={project} />
          {prLink ? <a href={prLink} target="_blank" rel="noopener noreferrer">PR #{fields.pr} ↗</a> : <span>PR #{fields.pr}</span>}
          {fields.issue ? <span>· #{fields.issue}</span> : null}
        </div>
      )}
      <EndingFacts label={t('ending.changes')} changes={fields.changes} risk={fields.risk}>
        {[
          summary?.total ? (
            <Fact key="tests" icon={summary.failed.length ? 'close' : 'check'} tone={summary.failed.length ? 'bad' : 'good'}>
              {[t('deck.merge.tests', { passed: String(summary.passed), total: String(summary.total) }), fields.tree].filter(Boolean).join(' · ')}
            </Fact>
          ) : null,
          fields.unseen ? <Fact key="unseen" icon="warn" tone="warn"><b>{t('proposal.merge.unseen')}</b> {fields.unseen}</Fact> : null,
          after && pending && !fix ? <Fact key="after" icon="restart">{after}</Fact> : null,
        ]}
      </EndingFacts>
      {large ? (
        <>
          {fields.review ? <section className="merge-prop-section"><h4>{t('proposal.merge.review')}</h4><div className="merge-prop-review"><Markdown text={fields.review} /></div></section> : null}
          {typeof tests === 'string' ? <section className="merge-prop-section"><h4>{t('proposal.merge.tests')}</h4><p className="merge-prop-test-text">{tests}</p></section>
            : tests.length ? <section className="merge-prop-section"><h4>{t('deck.merge.tests', { passed: String(summary!.passed), total: String(summary!.total) })}</h4><TestList tests={tests} /></section> : null}
          {captures.length ? <section className="merge-prop-section"><h4>{t('proposal.merge.captures')}</h4><Captures captures={captures} seen /></section> : null}
        </>
      ) : null}
      {fix && pending && !compact ? (
        <DraftText label={t('proposal.merge.feedback_label')} value={draft?.feedback ?? fields.feedback ?? ''} onChange={(value) => onDraft('feedback', value)} />
      ) : null}
      {compact || large ? null : (
        <details className="ending-fold">
          <summary>
            {t('proposal.details')}
            {captures.length ? <span className="ending-chip">{t('proposal.merge.captures_count', { n: String(captures.length) })}</span> : null}
          </summary>
          <div className="ending-fold-body">
            {fields.review ? <section className="merge-prop-section"><h4>{t('proposal.merge.review')}</h4><div className="merge-prop-review"><Markdown text={fields.review} /></div></section> : null}
            {Array.isArray(tests) && tests.length ? <TestList tests={tests} /> : typeof tests === 'string' && tests ? <p className="merge-prop-test-text">{tests}</p> : null}
            {captures.length ? <Captures captures={captures} /> : null}
            {prLink ? <a className="merge-prop-diff" href={`${prLink}/files`} target="_blank" rel="noopener noreferrer">{t('proposal.merge.diff')} ↗</a> : null}
          </div>
        </details>
      )}
      <Outcome proposal={proposal} />
    </div>
  );
}

const mergeLink = (proposal: AgentProposal) => {
  const { fields } = proposal;
  const repo = repoUrl(domains.get().github, fields.checkout ?? fields.project ?? '');
  return fields.pr_url || (repo && fields.pr ? `${repo}/pull/${fields.pr}` : '');
};

const mergeFacts = (proposal: AgentProposal): CardFact[] => {
  const { fields } = proposal;
  const link = mergeLink(proposal);
  const repo = repoUrl(domains.get().github, fields.checkout ?? fields.project ?? '');
  const outside = (href: string, text: string) => (href ? <a href={href} target="_blank" rel="noopener noreferrer">{text} ↗</a> : text);
  const after = AFTER[fields.after ?? 'none']?.() ?? '';
  return [
    ['PR', outside(link, `#${fields.pr}`)],
    ...(link ? [[t('proposal.merge.diff'), outside(`${link}/files`, t('card.fact.see_diff'))] as CardFact] : []),
    ...(fields.issue ? [[t('card.fact.issue'), outside(repo && `${repo}/issues/${fields.issue}`, `#${fields.issue}`)] as CardFact] : []),
    ...(fields.tree ? [[t('card.fact.tested_on'), fields.tree] as CardFact] : []),
    [t('card.fact.after'), after || t('card.fact.after_none')],
  ];
};

// The verdict leads a card that has one (#1852): « PR ready » or « PR to fix » as its label; a fix recommended sends the
// feedback back first (Enter), merging anyway second.
const shortMerge = (proposal: AgentProposal) => !!proposal.fields.verdict;
export const mergeLabel = (proposal: AgentProposal) => (proposal.fields.recommend === 'fix' ? t('proposal.merge.label_fix') : t('proposal.merge.label_ready'));
registerProposalBody('merge', {
  Body: MergeBody,
  title: (proposal) => proposal.fields.title ?? '',
  label: (proposal) => (shortMerge(proposal) ? mergeLabel(proposal) : ''),
  sentence: (proposal) => (shortMerge(proposal) ? <Verdict text={proposal.fields.verdict} tone={proposal.fields.recommend === 'fix' ? 'warn' : 'good'} /> : null),
  actions: (proposal, draft) => (shortMerge(proposal) && proposal.fields.recommend === 'fix' ? [
    { label: t('proposal.merge.send_back_agent'), answer: 'refuse', icon: 'sendBack', tone: 'primary', reply: draft?.feedback ?? proposal.fields.feedback ?? '' },
    { label: t('proposal.merge.merge_anyway'), answer: 'accept', icon: 'merge', tone: 'secondary' },
  ] : null),
  retry: true,
  icon: 'merge',
  deck: { label: mergeLabel, title: (proposal) => t('card.pr', { pr: proposal.fields.pr }), link: mergeLink },
  facts: mergeFacts,
  words: (proposal, answer, reply) => (answer !== 'refuse' ? { doing: t('card.doing.merge', { pr: proposal.fields.pr }) }
    : reply.trim() ? { doing: t('card.doing.agent'), done: t('card.done.sent_back') } : { doing: t('card.doing.save'), done: t('card.done.not_merged', { pr: proposal.fields.pr }) }),
  outcome: (proposal) => `${t('card.pr', { pr: proposal.fields.pr })} · ${mergedWords(proposal)}`,
  accept: () => t('proposal.merge.accept'),
  editable: () => false,
  refuse: () => t('proposal.merge.send_back'),
  refuseNeedsReply: true,
  decline: () => t('card.not_merged'),
});
