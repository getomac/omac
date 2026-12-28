// omac — her first task in the guided first start (#2102, docs/mockups/premier-demarrage-usage.html): three open issues of
// her repositories with the reason of each, or what she writes when there is none, put into an issue she reads again; then
// the agent that works on it, by its own list of steps. Nothing leaves before « hand it to an agent ».
import { useState, type FormEvent, type ReactNode } from 'react';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import type { Todo } from '@omac/cockpit/web/types.ts';
import type { ChosenRepo } from './FirstStartGithub.tsx';
import { Waiting } from './FirstStartParts.tsx';

// As the Core gives them (packages/code/core/firstTask.ts).
export type IssuePick = { root: string; repo: string; number: string; title: string; why: { text: string } | { label: string } | { opened: number } };
export type Picks = { roots: string[]; off: string[]; left: number; by: 'claude' | 'rules'; issues: IssuePick[] };
export type HandedTask = { root: string; repo: string; number: string; title: string; free: boolean; state: 'starting' | 'started' | 'failed' | 'unknown'; error: string; path: string; at: number };
export type TaskPhase = 'none' | 'cloning' | 'clones' | 'reading' | 'unread' | 'pick' | 'write' | 'task';
// draft: her words (ask), the issue being written (look), then to read again (read). agent: the one that works on her task; gone: the
// task is no longer on omac, merged or removed since.
export type TaskCard = {
  phase: TaskPhase; picks: Picks | null; repos: { root: string; repo: string }[]; task: HandedTask | null; handing: boolean;
  draft: { root: string; state: 'ask' | 'look' | 'read'; title: string; body: string; failed: boolean };
  agent: { state: 'preparing' | 'working' | 'waits' | 'ready' | 'gone'; steps: Todo[] };
};
export type TaskHandlers = {
  handIssue: (issue: IssuePick) => void; handWritten: () => void;
  prepare: () => void; byHand: () => void; write: (words: { title?: string; body?: string }) => void; writeIn: (root: string) => void;
  taskAgain: () => void; readIssues: () => void; clonesAgain: () => void; toCode: () => void; next: () => void;
  // Her home meanwhile, the steps left kept for the next opening.
  look: () => void;
};

const TITLE_MAX = 200;
// Without issues on GitHub, her words go to the agent as they are.
export const freeOf = ({ picks, draft }: Pick<TaskCard, 'picks' | 'draft'>) => !!picks?.off.includes(draft.root);

const dayOf = (at: number) => new Date(at * 1000).toLocaleDateString(language() || [], { day: 'numeric', month: 'long', year: 'numeric' });
const whyOf = ({ why }: IssuePick) => ('text' in why ? why.text : 'label' in why ? t('first.task.why_label', { label: why.label }) : t('first.task.why_opened', { date: dayOf(why.opened) }));

const Later = ({ on }: { on: TaskHandlers }) => <button type="button" className="ghost" onClick={on.next}>{t('first.leave')}</button>;

function Choice({ issues, handing, on }: { issues: IssuePick[]; handing: boolean; on: TaskHandlers }) {
  const keyOf = (issue: IssuePick) => `${issue.root}#${issue.number}`;
  const [picked, setPicked] = useState('');
  const chosen = issues.find((issue) => keyOf(issue) === picked) ?? issues[0];
  return (
    <>
      <div className="fs-issues" role="radiogroup" aria-label={t('first.step.task')}>
        {issues.map((issue) => (
          <label key={keyOf(issue)}>
            <input type="radio" name="fs-issue" checked={issue === chosen} disabled={handing} onChange={() => setPicked(keyOf(issue))} />
            <span><b>{issue.title}</b><small>{issue.repo} #{issue.number}. {whyOf(issue)}</small></span>
          </label>
        ))}
      </div>
      <div className="fs-acts fs-foot">
        <button type="button" className="primary" disabled={handing} onClick={() => on.handIssue(chosen)}>{t('first.task.hand')}</button>
        <Later on={on} />
      </div>
    </>
  );
}

function RepoChoice({ card, on }: { card: TaskCard; on: TaskHandlers }) {
  if (card.repos.length < 2) return null;
  return (
    <p className="fs-in-repo">
      <label htmlFor="fs-repo">{t('first.task.in')}</label>
      <select id="fs-repo" value={card.draft.root} disabled={card.draft.state === 'look' || card.handing} onChange={(event) => on.writeIn(event.target.value)}>
        {card.repos.map(({ root, repo }) => <option key={root} value={root}>{repo}</option>)}
      </select>
    </p>
  );
}

function Ask({ card, on }: { card: TaskCard; on: TaskHandlers }) {
  const { draft, handing } = card;
  const looking = draft.state === 'look';
  const free = freeOf(card);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.body.trim() || looking || handing) return;
    if (free) on.handWritten();
    else on.prepare();
  };
  return (
    <form className="fs-ask" onSubmit={submit}>
      <label htmlFor="fs-want">{t('first.task.want')}</label>
      <textarea id="fs-want" rows={4} value={draft.body} maxLength={20_000} disabled={looking || handing} placeholder={t('first.task.placeholder')} onChange={(event) => on.write({ body: event.target.value })} />
      <RepoChoice card={card} on={on} />
      {looking ? <Waiting text={t('first.task.preparing')} /> : null}
      {draft.failed && !looking ? (
        <div className="fs-more bad fs-in" role="alert">{t('first.task.draft_ko')}
          <div className="fs-acts"><button type="submit" className="primary" disabled={!draft.body.trim()}>{t('first.svc.retry')}</button><button type="button" className="ghost" disabled={!draft.body.trim()} onClick={on.byHand}>{t('first.task.by_hand')}</button></div>
        </div>
      ) : null}
      <div className="fs-acts">
        {draft.failed && !looking ? null : <button type="submit" className="primary" disabled={!draft.body.trim() || looking || handing}>{free ? t('first.task.hand') : t('first.task.prepare')}</button>}
        <Later on={on} />
      </div>
    </form>
  );
}

function ReadAgain({ card, on }: { card: TaskCard; on: TaskHandlers }) {
  const { draft, handing } = card;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.title.trim() && !handing) on.handWritten();
  };
  return (
    <form className="fs-ask fs-issue fs-in" onSubmit={submit}>
      <label htmlFor="fs-title">{t('first.task.title')}</label>
      <input id="fs-title" value={draft.title} maxLength={TITLE_MAX} disabled={handing} onChange={(event) => on.write({ title: event.target.value })} />
      <label htmlFor="fs-body">{t('first.task.body')}</label>
      <textarea id="fs-body" rows={12} value={draft.body} maxLength={60_000} disabled={handing} onChange={(event) => on.write({ body: event.target.value })} />
      <RepoChoice card={card} on={on} />
      <div className="fs-acts">
        <button type="submit" className="primary" disabled={!draft.title.trim() || handing}>{t('first.task.hand')}</button>
        <Later on={on} />
      </div>
    </form>
  );
}

function Steps({ steps }: { steps: Todo[] }) {
  return (
    <ul className="fs-run" aria-label={t('first.task.steps')}>
      {steps.map(({ text, status }, at) => (
        <li key={at} className={status === 'completed' ? 'done' : status === 'in_progress' ? 'now' : ''} aria-current={status === 'in_progress' ? 'step' : undefined}>
          <span aria-hidden="true">{status === 'completed' ? <Glyph name="check" /> : status === 'in_progress' ? <i className="fs-spin" /> : <i className="dot" />}</span>{text}
        </li>
      ))}
    </ul>
  );
}

const Ways = ({ on, main = true }: { on: TaskHandlers; main?: boolean }) => (
  <div className="fs-acts fs-foot"><button type="button" className={main ? 'primary' : 'secondary'} onClick={on.next}>{t('first.next')}</button><button type="button" className="ghost" onClick={on.look}>{t('first.triage.home_now')}</button></div>
);

function Handed({ task, agent, on }: { task: HandedTask; agent: TaskCard['agent']; on: TaskHandlers }) {
  const left = task.state === 'failed' || task.state === 'unknown';
  const head = <div className="fs-handed"><b>{task.title}</b><small>{task.repo}{task.number ? ` #${task.number}` : ''}</small></div>;
  if (left) {
    return (
      <>
        {head}
        <div className="fs-more bad fs-in" role="alert">{task.state === 'failed' ? t('first.task.failed') : t('first.task.unknown')}
          {task.error ? <p className="fs-error">{task.error}</p> : null}
          <div className="fs-acts"><button type="button" className="primary" onClick={on.taskAgain}>{t('first.svc.retry')}</button><button type="button" className="ghost" onClick={on.readIssues}>{t('first.task.another')}</button><Later on={on} /></div>
        </div>
      </>
    );
  }
  const waiting = agent.state === 'preparing' ? t('first.task.copy', { repo: task.repo }) : agent.state === 'working' && !agent.steps.length ? t('first.task.working') : '';
  return <>{head}{agent.steps.length ? <Steps steps={agent.steps} /> : null}{waiting ? <Waiting text={waiting} /> : null}<Ways on={on} /></>;
}

// A way on beside the one thing that unblocks her.
const Stuck = ({ children, on }: { children: ReactNode; on: TaskHandlers }) => <div className="fs-acts">{children}<Later on={on} /></div>;

export function Task({ card, clones, on }: { card: TaskCard; clones: ChosenRepo[]; on: TaskHandlers }) {
  switch (card.phase) {
    case 'none': return <Stuck on={on}><button type="button" className="primary" onClick={on.toCode}>{t('first.task.to_code')}</button></Stuck>;
    case 'cloning': return <><Waiting text={t('first.task.cloning')} /><div className="fs-acts fs-foot"><Later on={on} /></div></>;
    case 'clones': return (
      <div className="fs-more bad fs-in" role="alert">
        {clones.map(({ repo, error }) => <p key={repo}><b>{repo}</b><br />{error || t('first.github.cut')}</p>)}
        <Stuck on={on}><button type="button" className="primary" onClick={on.clonesAgain}>{t('first.svc.retry')}</button><button type="button" className="ghost" onClick={on.toCode}>{t('first.task.to_code')}</button></Stuck>
      </div>
    );
    case 'reading': return <><Waiting text={t('first.task.reading')} /><div className="fs-acts fs-foot"><Later on={on} /></div></>;
    case 'unread': return <Stuck on={on}><button type="button" className="primary" onClick={on.readIssues}>{t('first.svc.retry')}</button></Stuck>;
    case 'pick': return <Choice issues={card.picks?.issues ?? []} handing={card.handing} on={on} />;
    case 'write': return card.draft.state === 'read' && !freeOf(card) ? <ReadAgain card={card} on={on} /> : <Ask card={card} on={on} />;
    case 'task': return card.task ? <Handed task={card.task} agent={card.agent} on={on} /> : null;
  }
}
