import { useEffect, useState } from 'react';
import { act, api } from '@omac/cockpit/web/api.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { type ChipSpec, ciStatus, loopRowTask } from '@omac/cockpit/web/model.ts';
import { taskState } from '@omac/cockpit/web/taskState.ts';
import { Chip } from '@omac/cockpit/web/List.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { QaVerdict, Row, Task } from '@omac/cockpit/web/types.ts';
import { qaAccountKeys, qaBackText, qaOf, qaQuestionText } from './qa.ts';
import { openProject, select } from '@omac/cockpit/web/ui.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { composeProjects } from './compose.ts';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { DetailEmpty, DetailHead, ListLoading, ListRow, useRowInSight } from '@omac/cockpit/web/ListDetail.tsx';
import type { TowerLoop } from './agentList.ts';
import { TowerPage } from './TowerPage.tsx';
import './Loop.css';

export const profileName = (profile: string) =>
  ({ auto: t('loop.profile.auto'), serial: t('loop.profile.serial'), dependent: t('loop.profile.dependent') })[profile] ?? profile;

const waitsFor = (row: Row, rows: Row[]) => {
  if (row.step !== 'queued' || !['serial', 'dependent'].includes(row.profile)) return '';
  const ahead = rows.slice(0, rows.indexOf(row)).find(
    (r) => r.root === row.root && !['queued', 'done'].includes(r.step)
      && !(row.profile === 'serial' && (r.notified || '').split(',').includes('released')),
  );
  if (!ahead) return '';
  return row.profile === 'serial' ? t('loop.waits_ready', { number: ahead.number }) : t('loop.waits_merged', { number: ahead.number });
};

// What the Core says the row waits for (packages/code/core/loop.ts), when the order of a serial or dependent loop says nothing.
// machine:NAME (#1203): its machine is at its limit of agents or full; local is this server.
const waitName = (wait: string) =>
  wait.startsWith('machine:') ? t('loop.wait.machine', { machine: wait.slice('machine:'.length) === 'local' ? t('loop.wait.machine_here') : wait.slice('machine:'.length) }) : ({
    ci: t('loop.wait.ci'), merging: t('loop.wait.merging'), github: t('loop.wait.github'), agent: t('loop.wait.agent'), deliver: t('loop.wait.deliver'), report: t('loop.wait.report'), start: t('loop.wait.start'), review: t('loop.wait.review'), qa: t('loop.wait.qa'),
    checks: t('loop.wait.checks'), clean: t('loop.wait.clean'), pull: t('loop.wait.pull'), slot: t('loop.wait.slot'), usage: t('loop.wait.usage'), budget: t('loop.wait.budget'), stack: t('loop.wait.stack'), you: t('loop.wait.you'), ci_unstarted: t('loop.wait.ci_unstarted'), stopped: t('loop.wait.stopped'), parked: t('loop.wait.parked'),
  })[wait] ?? '';

const NEEDS_NO_RETRY = ['question', 'prompt', 'setup', 'report', 'tests', 'takeover'];

const stepName = (step: string) =>
  ({
    queued: t('loop.step.queued'), working: t('loop.step.working'), review: t('loop.step.review'), qa: t('loop.step.qa'), fixing: t('loop.step.fixing'),
    shipped: t('loop.step.shipped'), ready: t('loop.step.ready'), merged: t('loop.step.merged'), done: t('loop.step.done'), needs: t('loop.step.needs'),
  })[step] ?? step;

export const needName = (need: string) =>
  ({
    question: t('loop.need.question'), prompt: t('loop.need.prompt'), setup: t('loop.need.setup'), report: t('loop.need.report'),
    tests: t('loop.need.tests'), nocommit: t('loop.need.nocommit'), start: t('loop.need.start'), ship: t('loop.need.ship'), conflict: t('loop.need.conflict'),
    ci: t('loop.need.ci'), merge: t('loop.need.merge'), pull: t('loop.need.pull'), checks: t('loop.need.checks'),
    stalled: t('loop.need.stalled'), row: t('loop.need.row'), regressed: t('loop.need.regressed'), unmerged: t('loop.need.unmerged'),
    review: t('loop.need.review'), hold: t('loop.need.hold'), base: t('loop.need.base'), sensitive: t('loop.need.sensitive'), nochecks: t('loop.need.nochecks'), ci_unknown: t('loop.need.ci_unknown'),
    takeover: t('loop.need.takeover'), closed: t('loop.need.closed'), clean: t('loop.need.clean'), qa: t('loop.need.qa'),
  })[need] ?? need;

const WORKING_STEPS = ['working', 'fixing', 'shipped', 'qa'];

// The CI step says how many times its red log went back to the agent (two at most, the third is
// yours); the checks done/total are the task's, shown beside the pill as on its card.
export const rowLabel = (row: Row) => (row.step === 'shipped' && Number(row.fixes || 0) > 0 ? t('loop.ci', { n: Math.min(Number(row.fixes), 2) }) : stepName(row.step));
const rowTone = (row: Row) => (row.step === 'needs' ? 'warn' : row.step === 'done' || row.step === 'merged' ? 'good' : row.step === 'queued' ? 'dim' : 'accent');
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// A row of the loop: the whole row opens its task, its state is a pill, and what it
// needs from you comes with its reason and its actions, always shown.
function LoopRow({ row, rows, tasks }: { row: Row; rows: Row[]; tasks?: Task[] }) {
  const verdict: QaVerdict | null = useSelector(domains, (state) => (row.step === 'needs' && row.need === 'qa' ? qaOf(state.qa, row.path) : null));
  const storedTask = useSelector(domains, (state) => loopRowTask(state.tasks, row));
  const task = tasks ? loopRowTask(tasks, row) : storedTask;
  const ci = task ? ciStatus(task) : null;
  const retry = row.step === 'needs' && !NEEDS_NO_RETRY.includes(row.need);
  const approve = !!row.path && (row.step === 'review' || (row.step === 'needs' && ['question', 'report', 'qa'].includes(row.need)));
  const tookOver = row.merge === 'auto' && (row.notified || '').split(',').includes('took-over') && row.step !== 'done' && row.step !== 'merged';
  const testsFailed = (row.notified || '').split(',').includes('tests-failed') && !['needs', 'merged', 'done'].includes(row.step);
  const sendBack = !!verdict && verdict.criteria.some((criterion) => criterion.status === 'ko');
  // For you: what the task's card says (taskState), the loop's own step for a row with no task yet.
  const forYou = task ? taskState(task).waitsOnYou : row.step === 'needs' || approve;
  const label = rowLabel(row);
  const tone = rowTone(row);
  const working = WORKING_STEPS.includes(row.step);
  const wait = waitsFor(row, rows) || (row.step !== 'needs' && row.step !== 'done' ? waitName(row.wait ?? '') : '');
  const why = verdict ? qaQuestionText(verdict) : '';
  const head = (
    <>
      <span className="lc-main">
        <span className="lc-num">{`#${row.number}`}</span>
        <span className="lc-text">{row.title}</span>
        {wait ? <span className="lc-wait">{wait}</span> : null}
      </span>
      {testsFailed ? <Chip chip={{ text: t('loop.tests_failed'), tone: 'warn' }} /> : null}
      {ci ? <Chip chip={{ text: ci.text, tone: ci.tone }} /> : null}
      <Pill tone={tone} working={working}>
        {label}
      </Pill>
      {row.path ? <span className="lc-chev" aria-hidden="true">›</span> : null}
    </>
  );
  return (
    <div className={`lc-row${forYou ? ' needs' : ''}${row.path ? '' : ' idle'}`} data-step={row.step}>
      {row.path ? (
        <button className="lc-open" title={row.title} aria-label={t('loop.open_task', { number: row.number, title: row.title })} onClick={() => select(row.path)}>
          {head}
        </button>
      ) : (
        <div className="lc-open">{head}</div>
      )}
      {row.step === 'needs' && row.need ? (
        <div className="lc-why">
          <b>{capitalized(needName(row.need))}</b>
          {why ? <p>{why}</p> : null}
        </div>
      ) : null}
      {approve || retry || tookOver || sendBack || qaAccountKeys(verdict).length ? (
        <div className="lc-actions">
          {qaAccountKeys(verdict).length ? <button onClick={() => openProject(composeProjects().find((known) => known.root === row.root)?.project ?? row.root.split('/').pop() ?? '', 'qa')}>{t('qa.open_account')}</button> : null}
          {approve ? (
            <Button tone="primary" onClick={() => void act('loop-approve', [row.path])}>
              {t('loop.approve')}
            </Button>
          ) : null}
          {retry ? <button onClick={() => void act('loop-retry', [row.root, row.number])}>{row.need === 'qa' ? t('qa.run_again') : t('loop.retry')}</button> : null}
          {tookOver ? <button onClick={() => void act('loop-autopilot', [row.root, row.number])}>{t('loop.autopilot_back')}</button> : null}
          {sendBack ? <button onClick={() => void act('feedback', [row.path, qaBackText(verdict)])}>{t('qa.send_back')}</button> : null}
        </div>
      ) : null}
    </div>
  );
}

type QaStats = { ok: boolean; days: number; agreed: number; overruled_pass: number; overruled_back: number; resolved: number; rate: number | null };

// How often the QA and the user agreed on ROOT's project over 30 days (#811), asked while the loop runs QA.
function useQaStats(root: string, on: boolean) {
  const [stats, setStats] = useState<QaStats | null>(null);
  useEffect(() => {
    if (!on) return setStats(null);
    let alive = true;
    const refresh = () => api<QaStats>(`/api/qa/stats?${new URLSearchParams({ root })}`)
      .then((result) => alive && setStats(result.ok ? result : null))
      .catch(() => alive && setStats(null));
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [root, on]);
  return stats;
}

function QaAgreement({ stats }: { stats: QaStats }) {
  if (stats.rate === null) return <div className="meta qa-agreement">{t('qa.agreement_none', { days: stats.days })}</div>;
  const decided = stats.agreed + stats.overruled_pass + stats.overruled_back;
  return (
    <div className="meta qa-agreement">
      {t('qa.agreement', { rate: Math.round(stats.rate * 100), agreed: stats.agreed, decided, days: stats.days })}
      {stats.overruled_pass ? ` · ${t('qa.overruled_pass', { count: stats.overruled_pass })}` : ''}
      {stats.overruled_back ? ` · ${t('qa.overruled_back', { count: stats.overruled_back })}` : ''}
    </div>
  );
}

// How a loop runs, in one line: its profile or how many at once, who merges, no AI review; or that it is finished or stopped.
export const loopMeta = (rows: Row[], active: boolean) => {
  const first = rows[0];
  const merge = first.merge === '1' || first.merge === 'auto' ? t('loop.merge_green') : t('loop.merge_you');
  return active
    ? [first.profile && first.profile !== 'auto' ? profileName(first.profile) : t('loop.parallel_count', { count: first.parallel || '2' }), merge, first.review === 'off' ? t('loop.review_none') : '']
        .filter(Boolean).join(' · ')
    : rows.every((row) => row.step === 'done') ? t('loop.finished_badge') : t('loop.stopped_badge');
};

function StopConfirm({ root, onClose }: { root: string; onClose: () => void }) {
  return (
    <div className="confirm" role="alertdialog" aria-label={t('loop.stop_title')}>
      <span>{t('loop.stop_confirm')}</span>
      <Button tone="ghost" onClick={onClose}>
        {t('loop.stop_cancel')}
      </Button>
      <Button
        tone="danger"
        onClick={async () => {
          onClose();
          await act('loop-stop', [root], t('loop.stopped'));
        }}
      >
        {t('loop.stop')}
      </Button>
    </div>
  );
}

const toneOf = (loop: TowerLoop) => (loop.waits ? 'warn' : loop.active ? 'accent' : loop.done === loop.rows.length ? 'good' : '');
const doneOf = (loop: TowerLoop) => `${loop.done}/${loop.rows.length}`;

// A loop open: how it runs, one row per issue with its step, then Stop while it runs (asked first), Clear once it does not.
export function LoopView({ loop, tasks }: { loop: TowerLoop; tasks?: Task[] }) {
  const { root, rows, active } = loop;
  const [asking, setAsking] = useState(false);
  const qaStats = useQaStats(root, rows.some((row) => row.qa === 'on'));
  return (
    <div className="tower-detail loop-view">
      <DetailHead project={loop.project} pill={loop.waits ? t('tower.waits') : active ? t('loop.active_badge') : loopMeta(rows, false)} tone={toneOf(loop)} end={doneOf(loop)} />
      <h2 className="ld-heading">{loop.name}</h2>
      <p className="ld-words">{loopMeta(rows, true)}</p>
      {qaStats ? <QaAgreement stats={qaStats} /> : null}
      <div className="loop-rows">
        {rows.map((row) => <LoopRow key={row.number} row={row} rows={rows} tasks={tasks} />)}
        {active && asking ? <StopConfirm root={root} onClose={() => setAsking(false)} /> : null}
      </div>
      <div className="tower-acts decision-buttons">
        {active ? <Button disabled={asking} onClick={() => setAsking(true)}>{t('loop.stop')}</Button> : <Button onClick={() => void act('loop-clear', [root], t('loop.cleared'))}>{t('loop.clear')}</Button>}
      </div>
    </div>
  );
}

// The loops of every project (#2045), a page of the Agents' panel: how far each is, the one picked beside.
export function LoopsPage({ loops, loaded, open, wide, tasks, onOpen, onBack }: { loops: TowerLoop[]; loaded: boolean; open: string; wide: boolean; tasks?: Task[]; onOpen: (root: string) => void; onBack: () => void }) {
  const picked = loops.find((loop) => loop.root === open) ?? (wide ? loops[0] : undefined);
  const list = useRowInSight(wide ? picked?.root ?? '' : '');
  return (
    <TowerPage title={t('tower.loops')} wide={wide} listRef={list} onBack={onBack} onClose={() => onOpen('')}
      list={loaded ? loops.map((loop) => (
        <ListRow key={loop.root} id={loop.root} project={loop.project} title={loop.name} waits={loop.waits} meta={loop.waits ? t('tower.waits') : loopMeta(loop.rows, loop.active)} end={doneOf(loop)} on={wide && loop.root === picked?.root} onOpen={() => onOpen(loop.root)} />
      )) : <ListLoading label={t('agentlist.loading')} />}
      detail={picked ? <LoopView key={picked.root} loop={picked} tasks={tasks} /> : null}
      nothing={loaded && !loops.length ? <DetailEmpty title={t('tower.no_loop')} note={t('tower.no_loop_note')} /> : null}
    />
  );
}
