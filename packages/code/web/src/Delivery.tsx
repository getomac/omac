import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { commitProposal, type DeliveryAction, nextDelivery } from './delivery.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { KeyLine } from '@omac/cockpit/web/Lines.tsx';
import { runningJob, taskKeys, unpushedCommits } from '@omac/cockpit/web/model.ts';
import { jobs } from '@omac/cockpit/web/data.ts';
import { jobShort } from '@omac/cockpit/web/jobText.ts';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { ui } from '@omac/cockpit/web/ui.ts';
import { awaitsAction } from './moves.ts';
import { PushFailed } from './PushFailed.tsx';
import type { Task } from '@omac/cockpit/web/types.ts';
import { queryKeys, readText, useRefetchOn } from '@omac/cockpit/web/query.ts';

export type TestRun = {
  id: string; command: string; seconds: number | null; code: number | null; running: boolean; passed: boolean; timedOut: boolean; stale: boolean; error: string; output: string;
};
export type TestInfo = { command: string; detected: string; run: TestRun | null };

// GET /api/tests: the project's saved test command and the last run of it on this task (packages/code/core/testRuns.ts). The run is read
// again while it goes on, and when the task's test job changes (JOBKEY: its id and state).
export function useTestInfo(path: string, enabled: boolean, jobKey = ''): TestInfo | null {
  const query = useQuery({
    queryKey: queryKeys.tests(path),
    enabled,
    queryFn: async () => {
      const answer = await api<{ ok: boolean } & TestInfo>(`/api/tests?${new URLSearchParams({ path })}`);
      if (!answer.ok) throw new Error('tests: no answer');
      return { command: answer.command, detected: answer.detected, run: answer.run };
    },
    refetchInterval: (state) => (state.state.data?.run?.running ? 2000 : false),
    staleTime: 15000,
    retry: false,
  });
  useRefetchOn(query.refetch, jobKey, enabled);
  return query.data ?? null;
}

// The commit message the form starts from: what the agent last said, else the files changed (verb commit-proposal, no model).
async function proposedMessage(path: string): Promise<string> {
  const { files, last } = JSON.parse(await readText('commit-proposal', [path])) as { files: string[]; last: string };
  return commitProposal(files ?? [], last ?? '');
}

const LABELS: Record<DeliveryAction, () => string> = {
  commit: () => t('delivery.commit'),
  test: () => t('delivery.test'),
  push: () => t('delivery.push_branch'),
  'pr-create': () => t('delivery.pr_create'),
  'pr-update': () => t('delivery.pr_update'),
};

const keepOpen = (event: MouseEvent) => event.stopPropagation();
const known = (value: string | undefined) => (value && value !== '-' ? value : '');

function CommitForm({ path, proposed, onSend, onCancel }: { path: string; proposed?: string; onSend: (message: string) => void; onCancel: () => void }) {
  const [message, setMessage] = useState(proposed ?? '');
  const edited = useRef(proposed !== undefined);
  const query = useQuery({ queryKey: queryKeys.commitProposal(path), enabled: proposed === undefined, queryFn: () => proposedMessage(path), staleTime: 0, gcTime: 0, retry: false });
  useEffect(() => {
    if (query.data !== undefined && !edited.current) setMessage(query.data);
  }, [query.data]);
  return (
    <form className="ctx-commit" onClick={keepOpen} onSubmit={(event) => { event.preventDefault(); if (message.trim()) onSend(message.trim()); }}>
      <label className="ctx-commit-label" htmlFor="ctx-commit-message">{t('delivery.commit_message')}</label>
      <textarea id="ctx-commit-message" rows={3} value={message} autoFocus maxLength={500} aria-busy={query.isFetching} onChange={(event) => { edited.current = true; setMessage(event.target.value); }} />
      <div className="ctx-commit-actions">
        <Button type="button" onClick={onCancel}>{t('ask.cancel')}</Button>
        <Button type="submit" tone="primary" disabled={!message.trim()}>{t('delivery.commit_do')}</Button>
      </div>
    </form>
  );
}

// The tests omac ran on the task, a line of its « Delivery » (TaskFlow.tsx): running, passed (or older than the last
// commit), failed, how long they took; their output a click away. A project without a test command has no line.
export function TestsLine({ test }: { test: TestInfo | null | undefined }) {
  const run = test?.run;
  if (!test?.command) return null;
  if (!run) return <KeyLine label={t('delivery.tests')} title={test.command}>{t('delivery.tests_never')}</KeyLine>;
  const stale = run.passed && run.stale && !run.running;
  const tone = run.running ? 'accent' : !run.passed ? 'bad' : stale ? 'warn' : 'good';
  const verdict = run.running ? t('delivery.test_running') : run.passed ? t('delivery.test_passed') : run.timedOut ? t('delivery.test_timed_out') : t('delivery.test_failed');
  const lines = run.output.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return (
    <details className="flow-tests" onClick={keepOpen}>
      <summary className="ln-kv" title={test.command}>
        <span>{t('delivery.tests')}</span>
        <span className="ln-value">
          <b className={tone}>{stale ? `${verdict} · ${t('delivery.test_stale')}` : verdict}</b>
          {run.running || run.seconds === null ? null : <span>{run.seconds} s</span>}
          <Glyph name="chevron" className="flow-fold" />
        </span>
      </summary>
      <pre className="ctx-output" aria-label={t('delivery.test_output')}>{run.error && !run.passed ? `${run.error}\n` : ''}{lines.reverse().join('\n') || t('delivery.test_no_output')}</pre>
    </details>
  );
}

// Whether TASK awaits an action asked (awaitsAction, moves.ts) and what its buttons say meanwhile: what its job does, else
// that omac waits for the state to confirm it. The same everywhere its actions show (#1622).
export function useAwaitedAction(task: Task): { busy: boolean; label: string } {
  const moves = useSelector(ui, (state) => state.moves);
  const pushing = useSelector(ui, (state) => state.pushing);
  const committing = useSelector(ui, (state) => state.committing);
  const list = useSelector(jobs, (state) => state.list);
  const job = runningJob(list, taskKeys(task));
  const busy = awaitsAction(task, { moves, pushing, committing, job });
  return { busy, label: busy ? (job && jobShort(job)) || t('task.confirming') : '' };
}

// The foot of a task's context: one button for the next step of the work (nextDelivery, delivery.ts), its other actions
// in a ⋯ menu that opens upwards; Commit opens a small form with a proposed message above them. A click is answered by the
// card at once (optimistic.ts) while the rest runs in the background. LEAD, the task's own next step when it has one
// (Merge, Clean up, a job under way: Detail.tsx), takes the button's place, and the delivery's step heads the menu. ALSO: a second way beside it (the front).
export function DeliveryFoot({ task, actions, lead, also, busy = false, busyLabel, test = null, proposed, onAction, onCommit }: {
  task: Task; actions: DeliveryAction[]; lead?: ReactNode; also?: ReactNode; busy?: boolean; busyLabel?: string; test?: TestInfo | null; proposed?: string; onAction: (action: DeliveryAction) => void; onCommit: (message: string) => void;
}) {
  const [committing, setCommitting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!actions.includes('commit')) setCommitting(false);
  }, [actions]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);
  const next = nextDelivery(task, actions);
  const primary = lead ? null : next.primary;
  const more = lead && next.primary ? [next.primary, ...next.more] : next.more;
  if (!lead && !also && !busy && !primary && !more.length) return null;
  const openPr = () => window.open(task.pr_url, '_blank', 'noopener,noreferrer');
  const run = (action: DeliveryAction) => {
    setMenuOpen(false);
    if (action === 'commit') setCommitting(true);
    else onAction(action);
  };
  const label = (action: DeliveryAction) => (action === 'test' && test?.run ? t('delivery.test_rerun') : LABELS[action]());
  const commits = unpushedCommits(task);
  return (
    <div className="ctx-foot" data-foot onClick={keepOpen}>
      <PushFailed task={task} />
      {committing ? <CommitForm path={task.path} proposed={proposed} onCancel={() => setCommitting(false)} onSend={(message) => { setCommitting(false); onCommit(message); }} /> : null}
      <div className="ctx-foot-actions">
        {lead}
        {!lead && busy ? (
          <Button tone="primary" className="ctx-foot-main lead busy" disabled aria-busy="true">
            <WorkDots />
            {busyLabel || t('task.confirming')}
          </Button>
        ) : primary === 'pr-open' ? (
          <Button className="ctx-foot-main" onClick={openPr}>{t('delivery.pr_open', { pr: task.pr })}<Glyph name="external" /></Button>
        ) : primary ? (
          <Button tone="primary" className="ctx-foot-main" disabled={busy || (primary === 'commit' && committing)} onClick={() => run(primary)}>
            {label(primary)}
            {primary === 'push' && commits ? <span className="ctx-foot-count">↑{commits}</span> : null}
          </Button>
        ) : null}
        {also}
        {more.length ? (
          <div className={`more-wrap${menuOpen ? ' open' : ''}`}>
            <Button tone="ghost" className="more-toggle" type="button" aria-label={t('delivery.more')} title={t('delivery.more')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
              <Glyph name="more" />
            </Button>
            <div className="more-menu" role="menu" aria-label={t('delivery.more')}>
              {more.map((action) =>
                action === 'pr-open' ? (
                  <button key={action} type="button" role="menuitem" onClick={() => { setMenuOpen(false); openPr(); }}>{t('delivery.pr_open', { pr: task.pr })}</button>
                ) : (
                  <button key={action} type="button" role="menuitem" disabled={busy} onClick={() => run(action)}>{label(action)}</button>
                ),
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
