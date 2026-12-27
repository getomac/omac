/*!
 * The merge's sequence ported from UImaxxing's issue-activity-card.
 * UImaxxing™ — © 2026 Yogi Suria. All rights reserved.
 * Free to use, modify and ship in your own products, commercial ones
 * included. Not for republication as a component library, and not as
 * machine-learning training data. See LICENSE.
 * @author Yogi Suria <yogi@jumper.xyz>
 * @license SEE LICENSE IN LICENSE
 * @preserve
 */
// A task's way to main (#1612), from taskFlow, as the lines of its panel's « Delivery » (#2027): its branch and what it
// changed, its last commit and whether it is pushed, the tests omac ran (`tests`), its PR and its checks, the review once
// there is one, the merge, what else to know (`notes`), then the merge's button. `compact` is the same way as a line of five dots.
import { type CSSProperties, type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { KeyLine } from '@omac/cockpit/web/Lines.tsx';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { ciStatus } from '@omac/cockpit/web/model.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { type BranchFact, branchFact } from './delivery.ts';
import { baseOf, flowMoment, MERGE_STEP, mergePhase, prNumberOf, stepShown, taskFlow, type FlowCommit, type FlowState, type FlowStep, type FlowStepId } from './taskFlow.ts';
import './TaskFlow.css';

const STEP_NAMES: Record<FlowStepId, () => string> = {
  issue: () => t('flow.step_issue'), branch: () => t('flow.step_branch'), pr: () => t('flow.step_pr'), review: () => t('flow.step_review'), merge: () => t('flow.step_merge'),
};
const TONES: Record<FlowState, string> = { done: 'good', now: 'accent', wait: 'warn', bad: 'bad', todo: '' };
const known = (value: string | undefined) => (value && value !== '-' ? value : '');

export const issueUrlOf = (task: Task) =>
  known(task.issue) && /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(task.pr_url || '') ? task.pr_url.replace(/\/pull\/\d+.*$/, `/issues/${task.issue}`) : '';

// Where an open PR stands: a draft, or its checks.
const prStanding = (task: Task, step: FlowStep): string => (!known(task.pr) ? '' : step.draft ? t('pr.draft') : ciStatus(task)?.text ?? '');

// What a step says, in words, from the task's own columns.
export function stepText(task: Task, step: FlowStep): string {
  const base = baseOf(task);
  if (step.id === 'issue') return known(task.issue) ? `#${task.issue}` : t('flow.issue_none');
  if (step.id === 'branch') return known(task.branch) || t('flow.branch_none');
  if (step.id === 'pr') {
    const number = prNumberOf(task);
    if (!number) return t('delivery.pr_none');
    return [`PR #${number}`, prStanding(task, step)].filter(Boolean).join(' · ');
  }
  if (step.id === 'review') return task.review === 'approved' ? t('flow.review_approved') : task.review === 'changes_requested' ? t('flow.review_changes') : step.state === 'done' ? t('flow.review_done') : t('flow.review_wait');
  if (step.state === 'done') return t('flow.merged', { base });
  if (step.state === 'now') return t('flow.merging', { base });
  if (step.state === 'bad') return t('flow.conflicts', { base });
  if (step.state === 'wait') return t('flow.merge_ready', { base });
  return t('flow.merge_todo', { base });
}

// The merge, played on the real moment only (flowMoment). A PR ready to merge shows its button under the lines. Pressed
// here, or a merge started elsewhere: the commits going to the base come in turn under "Merging N commits". Merged: "N
// commits merged into main", its commits folded under it, and the files merged. Under reduced motion the same states come at once.
const TRAVEL_MS = 760;
const COMMIT_MS = 360;
const COMMITS_SHOWN = 12;
const FILES_SHOWN = 6;

type Play = { n: number; shown: number; running: boolean };
type TaskFlowState = ReturnType<typeof taskFlow>;

const quiet = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const basename = (path: string) => path.split('/').pop() || path;

type Props = { task: Task; compact?: boolean; label?: boolean; onBranch?: () => void; onMerge?: () => unknown; commits?: FlowCommit[]; mergedFiles?: () => Promise<string[]>; tests?: ReactNode; notes?: ReactNode };

// Where the branch stands, beside its last commit: changes to commit, commits to push, pushed.
const BRANCH_TONES: Record<BranchFact['state'], string> = { dirty: 'warn', unpushed: 'warn', pushed: 'good', even: '' };
const branchState = (fact: BranchFact) =>
  fact.state === 'dirty' ? t('delivery.branch_dirty') : fact.state === 'unpushed' ? tn('delivery.branch_unpushed', fact.commits) : fact.state === 'pushed' ? t('delivery.branch_pushed') : '';

export function TaskFlow(props: Props) {
  return props.compact ? <FlowLine task={props.task} label={props.label ?? true} /> : <FlowCard {...props} />;
}

// On the line, a small spark loops from the dot before the step at work to it (#1671); nothing when no step runs.
function FlowLine({ task, label }: { task: Task; label: boolean }) {
  const flow = taskFlow(task);
  const now = flow.steps.find((step) => step.id === flow.now);
  const at = now?.state === 'now' ? flow.steps.indexOf(now) : -1;
  const said = flow.steps.map((step) => `${STEP_NAMES[step.id]()} : ${stepText(task, step)}`).join(' · ');
  return (
    <span className={`task-flow-line${label ? '' : ' bare'}`} role="img" aria-label={said} title={said}>
      <span className="flow-nodes">
        {flow.steps.map((step) => <i key={step.id} className={`flow-node ${step.state}`} />)}
        {at >= 0 ? <span className="flow-spark" style={{ '--at': at } as CSSProperties} aria-hidden="true" /> : null}
      </span>
      {label && now ? <span className={`flow-now ${now.state}`}>{stepText(task, now)}</span> : null}
    </span>
  );
}

function useMergePlay(flow: TaskFlowState, commits: FlowCommit[], mergedFiles: Props['mergedFiles'], onMerge: Props['onMerge']) {
  const [pressed, setPressed] = useState(false);
  const [play, setPlay] = useState<Play | null>(null);
  const [taken, setTaken] = useState<FlowCommit[]>([]);
  const [landed, setLanded] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const before = useRef<TaskFlowState | null>(null);
  const toLand = useRef(false);
  const counter = useRef(0);
  const shape = flow.steps.map((step) => step.state).join(' ');
  const launch = () => {
    counter.current += 1;
    setTaken(commits.slice(0, COMMITS_SHOWN));
    setPlay({ n: counter.current, shown: 0, running: true });
  };
  const land = () => {
    counter.current += 1;
    setLanded(counter.current);
    if (!mergedFiles) return;
    void mergedFiles().then((names) => names.length && setFiles(names)).catch(() => {});
  };
  useEffect(() => {
    const moment = flowMoment(before.current, flow);
    before.current = flow;
    if (moment === 'launch' && !pressed && !play?.running) launch();
    if (moment !== 'landed') return;
    if (play && !play.running) {
      land();
      return;
    }
    toLand.current = true;
    if (!play) launch();
  }, [shape]);
  useEffect(() => {
    if (!play?.running) return;
    const pace = quiet() ? 0 : 1;
    const n = play.n;
    const count = taken.length;
    const at = (ms: number, change: (current: Play) => Play) => window.setTimeout(() => setPlay((current) => (current?.n === n ? change(current) : current)), ms * pace);
    const timers = [
      ...Array.from({ length: count }, (_, index) => at(TRAVEL_MS + index * COMMIT_MS, (current) => ({ ...current, shown: index + 1 }))),
      at(TRAVEL_MS + count * COMMIT_MS, (current) => ({ ...current, running: false })),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [play?.n]);
  useEffect(() => {
    if (!play || play.running || !toLand.current) return;
    toLand.current = false;
    land();
  }, [play?.running]);
  const press = onMerge
    ? () => {
        setPressed(true);
        launch();
        void Promise.resolve(onMerge()).then((result) => {
          if (result !== null) return;
          setPressed(false);
          setPlay(null);
        });
      }
    : undefined;
  const phase = mergePhase(flow, { pressed, running: !!play?.running });
  return { play, phase, press, taken, landed, files };
}

function FlowCard({ task, onBranch, onMerge, commits = [], mergedFiles, tests, notes }: Props) {
  const flow = taskFlow(task);
  const { play, phase, press, taken, landed, files } = useMergePlay(flow, commits, mergedFiles, onMerge);
  const [open, setOpen] = useState<boolean | null>(null);
  const base = baseOf(task);
  const branch = known(task.branch);
  const added = Number(task.added) || 0;
  const removed = Number(task.removed) || 0;
  const fact = branchFact(task);
  const standing = branchState(fact);
  const head = known(task.head).slice(0, 7);
  const [, , pr, review, merge] = flow.steps;
  const number = prNumberOf(task);
  const lighting = phase === 'merging';
  const merged = phase === 'merged';
  const shownCommits = play ? taken.slice(0, play.running ? play.shown : taken.length) : merged || lighting ? commits : [];
  const count = (play ? taken : commits).length;
  const unfolded = open ?? (landed > 0 || lighting);
  const shownFiles = landed ? files.slice(0, FILES_SHOWN) : [];
  const moreFiles = files.length - shownFiles.length;
  const mergeText = lighting ? (count ? tn('flow.commits_merging', count, { base }) : t('flow.merging', { base }))
    : merged ? (count ? tn('flow.commits_merged', count, { base }) : t('flow.merged', { base })) : stepText(task, merge);
  const mergeTone = lighting ? 'accent' : merged ? 'good' : TONES[merge.state];
  const keep = (change: () => void) => (event: MouseEvent) => {
    event.stopPropagation();
    change();
  };
  return (
    <div className="task-flow" aria-label={t('flow.label')}>
      <KeyLine label={t('flow.step_branch')} title={branch || undefined} onClick={onBranch && branch ? keep(onBranch) : undefined}>
        {branch ? <code>{branch}</code> : t('flow.branch_none')}
        {added || removed ? <span className="flow-lines"><span className="good">+{added}</span> <span className="bad">−{removed}</span></span> : null}
      </KeyLine>
      {head || standing ? <KeyLine label={t('delivery.last_commit')} title={known(task.head) || undefined}>{head ? <code>{head}</code> : null}{standing ? <span className={BRANCH_TONES[fact.state]}>{standing}</span> : null}</KeyLine> : null}
      {tests}
      <KeyLine label={t('flow.pr')} title={stepText(task, pr)} href={number ? known(task.pr_url) || undefined : undefined}>
        {number ? <span>#{number}</span> : <b>{t('delivery.pr_none')}</b>}
        {number && prStanding(task, pr) ? <b className={TONES[pr.state]}>{prStanding(task, pr)}</b> : null}
        {pr.checks && pr.state === 'now' ? <span className="flow-meter" aria-hidden="true"><i style={{ width: `${Math.round((pr.checks.done / pr.checks.total) * 100)}%` }} /></span> : null}
      </KeyLine>
      {stepShown(task, review) ? <KeyLine label={t('flow.step_review')}><b className={TONES[review.state]}>{stepText(task, review)}</b></KeyLine> : null}
      {stepShown(task, merge) || phase ? (
        <KeyLine label={t('flow.step_merge')} title={mergeText} onClick={merged && count ? keep(() => setOpen(!unfolded)) : undefined} expanded={merged && count ? unfolded : undefined}>
          <b className={mergeTone}>{mergeText}</b>
          {merged && count ? <Glyph name="chevron" className={`flow-fold${unfolded ? ' open' : ''}`} /> : null}
        </KeyLine>
      ) : null}
      {unfolded && shownCommits.length ? (
        <ul className="flow-commits">
          {shownCommits.map((commit) => <li key={commit.sha}><span title={commit.subject}>{commit.subject}</span><code>{commit.sha.slice(0, 7)}</code></li>)}
        </ul>
      ) : null}
      {shownFiles.length ? (
        <div className="flow-files" key={`files-${landed}`} aria-label={t('flow.files')}>
          {shownFiles.map((name, index) => <span key={name + index} className="chip flow-file" title={name}>{name}</span>)}
          {moreFiles > 0 ? <span className="chip flow-file">+{moreFiles}</span> : null}
        </div>
      ) : null}
      {notes}
      {phase === 'ready' && press ? (
        <div className="flow-act"><Button tone="primary" onClick={press}><Glyph name="merge" />{t('flow.merge_button')}</Button></div>
      ) : lighting ? (
        <div className="flow-act" aria-busy="true"><Button tone="primary" disabled><WorkDots />{t('flow.merging_button')}</Button></div>
      ) : null}
    </div>
  );
}

export const filesOfDiff = (names: string[]) => [...new Set(names.map(basename))];
