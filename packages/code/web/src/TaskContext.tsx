import { BrowserTab, showPage } from './BrowserTab.tsx';
import type { KnownBrowser } from './browserLive.ts';
import { type ReactNode, useEffect, useState } from 'react';
import { AgentTrail, DeliveryLine } from '@omac/cockpit/web/AgentTrail.tsx';
import { useTaskArtifacts } from '@omac/cockpit/web/Artifacts.tsx';
import { PanelGrip } from '@omac/cockpit/web/PanelGrip.tsx';
import { CONTEXT_EDGE } from '@omac/cockpit/web/panelWidth.ts';
import { artifactEntries, ArtifactsTab, DiffTab, type Capture, CapturesTab, CommandsTab, PlanTab, useDiffCount } from './ContextTabs.tsx';
import type { Activity } from '@omac/cockpit/web/trail.ts';
import { DeliveryFoot, type TestInfo, TestsLine } from './Delivery.tsx';
import { filesOfDiff, issueUrlOf, TaskFlow } from './TaskFlow.tsx';
import { baseOf, commitsOf } from './taskFlow.ts';
import { parseDiff } from './diffView.ts';
import { read } from '@omac/cockpit/web/api.ts';
import { ProjectContext } from './ProjectContext.tsx';
import { deliveryActions, type DeliveryAction } from './delivery.ts';
import type { Front } from './SitePage.tsx';
import { accountLabel, poolPicks, poolSwitchable, type PoolOptions } from '@omac/cockpit/web/claudeAccounts.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { KeyLine, LinesHead } from '@omac/cockpit/web/Lines.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { type TabOption, Tabs } from '@omac/cockpit/web/Tabs.tsx';
import { ComputerUseJournal, type TaskComputerUse } from '@omac/cockpit/web/ComputerUse.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { useWorkerGap, useWorkerPool } from '@omac/cockpit/web/Machines.tsx';
import { unpushedCommits } from '@omac/cockpit/web/model.ts';
import { PickMenu } from '@omac/cockpit/web/PickMenu.tsx';
import type { PreviewItem, Previews } from '@omac/cockpit/web/Preview.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Row, Task } from '@omac/cockpit/web/types.ts';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import type { Workflow } from './workflowForm.ts';
import { ClaudeMark, CodexMark, useTaskModel } from './ModelChip.tsx';
import { TaskNotes, useTaskNotes } from './TaskNotes.tsx';
import { WatchPanel, watchesOf, type WatchTarget } from './Watches.tsx';
import { modelName } from './ModelChip.tsx';
import type { TaskLayout } from './taskLayout.ts';
import './TaskContext.css';

// The label that made this task start on the VPS rather than on its project's worker (#1291), '' for any other task.
const labelledVps = (task: Task, backlog: Row[], label: string): string => {
  if (!label || task.worker || !task.issue) return '';
  const issue = backlog.find((row) => row.root === task.root && row.number === task.issue);
  return (issue?.labels ?? '').split(',').some((name) => name.trim().toLowerCase() === label.toLowerCase()) ? label : '';
};
const useVpsLabel = (task: Task): string => useSelector(domains, (state) => (state.workers ? labelledVps(task, state.backlog, state.vpsLabel) : ''));

// Beside an open task, wide: its panel, in tabs (docs/mockups/cockpit-iso-vues.html, « Tâche », #2027). The first, « Progress »,
// says where the agent is in its steps (`activity`, AgentTrail.tsx, rebuilt by the Core from its transcript and the
// branch's git; a click on a step calls `onStep` with the message where it began), then « Delivery », its way to its base
// (TaskFlow.tsx: branch, last commit, tests, PR, review, merge), and « Where it runs »: its machine, its model, its account
// (a menu when the project has a pool of two or more, `pool`, as pool-options reads it: `onAccount` moves the agent there),
// its repository and its issue. A line shows only when the task has it.
// For the companion (an orchestrator, in the main checkout) it is the « Context »: the code (what is not on GitHub yet), the
// GitHub Actions workflows started by hand (a discreet row while the first listing is read, `workflowsLoading`; a click
// opens the Actions dialog on that one), and its project (ProjectContext.tsx).
// Then (ContextTabs.tsx) Plan, the agent's plans (`plans`, the last one `planWaiting` on you), opened by its line in the
// conversation and by itself when a plan waits; Diff, the branch's diff with its line comments (not for the main checkout);
// Artifacts, what it left (the artifacts kept, `previews`); Browser, the task's site (`front`) and the page its agent holds
// (`browser`, BrowserTab.tsx); Commands, what the agent ran; Mac, its computer use; Captures of the front while it runs (`capture` takes
// them). A tab with nothing to show is not there; the one picked is kept from a task to the next.
// At the right of the tabs: the bell (`watch`, « Notify me »), ⋯, ⤢ that widens any tab over the whole task, the chat hidden,
// until Escape, ⤡ or another task. The left edge (PanelGrip.tsx) is dragged to widen the panel. At the foot, the next step of
// the delivery (`delivery`, Delivery.tsx: commit, test, push, open or update its PR), each only when needed.
// Narrower, it is a sheet over the task, `open` from the button next to ⋯ (Detail.tsx): its × (`onClose`) and any of its
// links and actions close it.

const named = (value: string | undefined) => (value && value !== '-' ? value : '');

export type Tab = 'context' | 'plan' | 'diff' | 'artifacts' | 'captures' | 'browser' | 'commands' | 'mac' | 'watch';
// The Browser tab's dot: what waits on you first, then the site that starts or failed, the agent on its page, the site up.
function browserDot(front: Front | undefined, browser: KnownBrowser | null | undefined, calls: boolean): string | undefined {
  const site = front?.state.kind;
  const open = browser?.state.live === 'open';
  if (calls && open) return 'warn';
  if (site === 'error') return 'bad';
  if (site === 'starting') return 'accent working';
  if (open) return 'accent breathe';
  return site === 'live' ? 'good' : undefined;
}

// The tab picked, the same from a task to the next while the cockpit is open. `showContextTab` picks one from outside the column (the narrow Diff button, Detail.tsx).
let keptTab: Tab = 'context';
const keptListeners = new Set<(tab: Tab) => void>();
export function showContextTab(tab: Tab) {
  keptTab = tab;
  keptListeners.forEach((listen) => listen(tab));
}
function useKeptTab(): [Tab, (tab: Tab) => void] {
  const [tab, setTab] = useState(keptTab);
  useEffect(() => {
    keptListeners.add(setTab);
    return () => {
      keptListeners.delete(setTab);
    };
  }, []);
  return [tab, showContextTab];
}

// Beside the chat, where the task has no bar (Detail.tsx), `actions` (its ⋯, TaskMenu) ends the tabs before
// ⤢ and `primary`, its next step when it has one, leads the foot.
export function TaskContext({ computerUse, browser, browserCalls = false, onBrowser, front, layout, model = '', actions, watch, primary, onMerge, activity, plans = [], toolCalls = [], toolsLive = false, planWaiting = false, task, here, repoUrl = '', onIssue, onStep, onResume, capture, previews = null, onPreview, workflows = [], workflowsLoading = false, onWorkflow, pool, onAccount, delivery, open = false, onClose }: { browser?: KnownBrowser | null; browserCalls?: boolean; onBrowser?: () => void; front?: Front; layout?: TaskLayout; model?: string; actions?: ReactNode; watch?: WatchTarget; primary?: ReactNode; onMerge?: () => unknown; activity?: Activity | null; plans?: Message[]; toolCalls?: Message[]; toolsLive?: boolean; planWaiting?: boolean; delivery?: { busy?: boolean; busyLabel?: string; test?: TestInfo | null; proposed?: string; onAction: (action: DeliveryAction) => void; onCommit: (message: string) => void }; open?: boolean; onClose?: () => void; task: Task; here: boolean; repoUrl?: string; onIssue?: () => void; onStep?: (message: string) => void; onResume?: (text: string) => void; capture?: Capture; previews?: Previews | null; onPreview?: (item: PreviewItem) => void; workflows?: Workflow[]; workflowsLoading?: boolean; onWorkflow?: (file: string) => void; pool?: PoolOptions | null; onAccount?: (id: string) => void; computerUse?: TaskComputerUse }) {
  const checkout = task.main === '1';
  const branch = named(task.branch);
  const notes = useTaskNotes(task.path, `${task.agent_status}\t${task.since}\t${task.head}`);
  const unpushed = checkout ? unpushedCommits(task) : 0;
  const modified = checkout && task.dirty === '1';
  const workerGap = useWorkerGap(task.worker);
  const workerPool = useWorkerPool(task.worker);
  const vpsLabel = useVpsLabel(task);
  // The account of the pool it runs on (Claude perso), else its agent's own (Claude), and its mode at the end.
  const account = accountLabel(task.agent, task.account);
  const mode = named(task.mode);
  const issueUrl = issueUrlOf(task);
  const kept = useTaskArtifacts(task);
  const artifacts = artifactEntries(kept, previews).length;
  const diffCount = useDiffCount(task);
  const shots = previews?.shots ?? [];
  // « Notify me » (`watch`, beside the chat): the bell after the tabs, its panel in the column, ringing while a watch is on.
  const allWatches = useSelector(domains, (state) => state.watches);
  const lang = useSelector(domains, (state) => state.lang);
  const watches = watch ? watchesOf(allWatches ?? [], watch) : [];
  const watching = watches.filter((one) => one.state === 'active').length;
  const tabs: TabOption<Tab>[] = [
    { value: 'context', label: checkout ? t('ctx.label') : t('ctx.progress') },
    ...(plans.length ? [{ value: 'plan' as Tab, label: t('ctx.plan'), dot: planWaiting ? 'accent breathe' : undefined }] : []),
    ...(checkout ? [] : [{ value: 'diff' as Tab, label: t('task.diff'), count: diffCount }]),
    ...(artifacts ? [{ value: 'artifacts' as Tab, label: t('panel.artifacts'), count: artifacts }] : []),
    // Narrower than the panel, it opens over the whole screen instead (BrowserLayer, Detail.tsx).
    ...(front?.there || browser ? [{ value: 'browser' as Tab, label: t('browser.tab'), dot: browserDot(front, browser, browserCalls) }] : []),
    ...(checkout ? [] : [{ value: 'commands' as Tab, label: t('cmd.tab') }]),
    ...(computerUse?.gestures.length ? [{ value: 'mac' as Tab, label: t('cu.tab'), count: computerUse.gestures.length, dot: computerUse.live ? 'accent breathe' : undefined }] : []),
    // Captures are taken of the front running: the tab is there while it runs (or a capture is under way).
    ...(capture && onPreview && (front?.state.kind === 'live' || capture.busy) ? [{ value: 'captures' as Tab, label: t('panel.captures'), count: shots.length || undefined }] : []),
  ];
  const [picked, pick] = useKeptTab();
  const tab = (tabs.some((one) => one.value === picked) && (picked !== 'browser' || !!layout)) || (watch && picked === 'watch') ? picked : 'context';
  const [wide, setWide] = useState(false);
  useEffect(() => setWide(false), [task.path]);
  // Beside the chat in one of the four layouts (#1764), the layouts widen the panel: no ⤢ of its own.
  const full = wide && !layout;
  const shownModel = useTaskModel(task, model).model;
  useEffect(() => {
    if (!full) return;
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"]'))) return;
      if (event.key === 'Escape') setWide(false);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [full]);
  let body: ReactNode;
  if (tab === 'plan') body = <PlanTab plans={plans} waiting={planWaiting} />;
  else if (tab === 'diff') body = <DiffTab task={task} />;
  else if (tab === 'artifacts') body = <ArtifactsTab path={task.path} kept={kept} previews={previews} full={full} />;
  else if (tab === 'captures' && onPreview) body = <CapturesTab path={task.path} shots={shots} times={previews?.shotTimes} capture={capture} />;
  else if (tab === 'browser') body = front ? <BrowserTab key={task.path} task={task} here={here} front={front} known={browser ?? null} calls={browserCalls} /> : null;
  else if (tab === 'mac' && computerUse) body = <ComputerUseJournal data={computerUse} />;
  else if (tab === 'commands') body = <CommandsTab path={task.path} tools={toolCalls} live={toolsLive} />;
  else if (tab === 'watch' && watch) body = <WatchPanel key={watch.id} target={watch} watches={watches} lang={lang} onDone={() => pick('context')} />;
  return (
    <aside className={`task-context${open ? ' open' : ''}${tab === 'context' ? '' : ' staged'}${full ? ' full' : ''}`} data-over-chat={open || undefined} aria-label={t('ctx.label')}>
      <PanelGrip edge={CONTEXT_EDGE} />
      <div className="ctx-tabs">
        <Tabs label={t('panel.tabs')} value={tab} options={tabs} onChange={(next) => {
          if (next === 'browser') onBrowser?.();
          if (next !== 'browser' || layout) pick(next);
        }} />
        <div className="ctx-tools">
          {watch ? (
            <button type="button" className={`ctx-full ctx-bell${watching ? ' ringing' : ''}`} aria-pressed={tab === 'watch'} aria-label={t('watch.notify_me')} title={watching ? t('watch.active', { n: String(watching) }) : t('watch.notify_me')} onClick={() => pick('watch')}>
              <Glyph name={watching ? 'ringing' : 'bell'} />
            </button>
          ) : null}
          {actions}
          {layout ? null : (
            <button type="button" className="ctx-full ctx-widen" aria-pressed={full} aria-label={full ? t('ctx.unfull') : t('ctx.full')} title={full ? t('ctx.unfull') : t('ctx.full')} onClick={() => setWide(!full)}>
              <Glyph name={full ? 'collapse' : 'expand'} />
            </button>
          )}
          {onClose ? (
            <button type="button" className="ctx-full ctx-close" aria-label={t('ctx.close')} title={t('ctx.close')} onClick={onClose}>
              <Glyph name="close" />
            </button>
          ) : null}
        </div>
      </div>
      {body ? <div className={`ctx-body ${tab}`} role="tabpanel">{body}</div> : (
      <div className="ctx-body context" role="tabpanel" onClick={onClose ? (event) => (event.target as Element).closest('a, button') && onClose() : undefined}>
        {checkout ? (
          <section>
            <LinesHead title={t('ctx.code')} />
            <KeyLine label={t('ctx.project')} title={repoUrl || undefined} href={repoUrl || undefined}><b>{task.project}</b></KeyLine>
            {branch ? (
              <KeyLine label={t('flow.step_branch')} title={branch}>
                <code>{branch}</code>
                {unpushed ? <span className="warn" title={t('card.not_pushed', { commits: tn('card.commits', unpushed) })}>{tn('card.commits', unpushed)}</span> : null}
                {modified ? <span className="warn">{t('card.modified')}</span> : null}
              </KeyLine>
            ) : null}
          </section>
        ) : (
          <>
            <AgentTrail activity={activity} onStep={onStep} onResume={onResume} delivery={false} />
            <section>
              <LinesHead title={t('trail.delivery')} count={t('ctx.to_main', { base: baseOf(task) })} />
              <DeliveryLine delivery={activity?.trail.delivery} />
              <TaskFlow
                task={task}
                onBranch={() => pick('diff')}
                onMerge={onMerge}
                commits={commitsOf(activity)}
                mergedFiles={() => read('diff', [task.path]).then((text) => filesOfDiff(parseDiff(text).files.map((file) => file.path)))}
                tests={<TestsLine test={delivery?.test} />}
                notes={<TaskNotes notes={notes} />}
              />
            </section>
          </>
        )}
        {task.orchestrator === '1' && (workflows.length || workflowsLoading) && onWorkflow ? (
          <section>
            <LinesHead title={t('ctx.workflows')} />
            {workflowsLoading ? <div className="ctx-row" aria-busy="true"><Glyph name="workflow" /><span className="ctx-text dim">{t('gha.loading')}</span></div> : null}
            {workflows.map((workflow) => (
              <button key={workflow.file} className="ctx-row" title={workflow.file} onClick={() => onWorkflow(workflow.file)}>
                <Glyph name="workflow" />
                <span className="ctx-text">{workflow.name || workflow.file}</span>
              </button>
            ))}
          </section>
        ) : null}
        {task.orchestrator === '1' ? <ProjectContext task={task} /> : null}
        {checkout && !task.worker && !account ? null : <section>
          <LinesHead title={t('ctx.where')} />
          {task.worker ? <KeyLine label={t('newagent.machine')} title={t('task.remote_note', { worker: task.worker })}><b>{task.worker}</b></KeyLine> : null}
          {shownModel && !checkout ? <KeyLine label={t('model.label')} title={shownModel}>{shownModel.startsWith('gpt-') ? <CodexMark small /> : <ClaudeMark small />}<b>{modelName(shownModel)}{mode ? ` · ${mode}` : ''}</b></KeyLine> : null}
          {account ? (
            <KeyLine label={t('ctx.account')} title={[account, mode].filter(Boolean).join(' · ')}>
              {poolSwitchable(pool) && onAccount ? <span onClick={(event) => event.stopPropagation()}><PickMenu label={t('pool.menu_label')} value={pool.current} picks={poolPicks(pool)} onPick={onAccount} /></span> : <b>{account}</b>}
              {mode && (checkout || !shownModel) ? <span>{mode}</span> : null}
            </KeyLine>
          ) : null}
          {!checkout ? <KeyLine label={t('ctx.project')} title={repoUrl || undefined} href={repoUrl || undefined}><b>{task.project}</b></KeyLine> : null}
          {!checkout && named(task.issue) ? <KeyLine label={t('flow.step_issue')} title={named(task.title) || undefined} href={issueUrl || undefined} onClick={onIssue}><b>#{task.issue}</b></KeyLine> : null}
          {task.worker && checkout ? <p className="ctx-note">{t('task.remote_note', { worker: task.worker })}</p> : null}
          {vpsLabel ? <p className="ctx-note">{t('task.vps_label_note', { label: vpsLabel })}</p> : null}
          {task.worker && workerGap ? <p className="ctx-note warn">{t('task.worker_gap', { worker: task.worker, gap: workerGap.text })}</p> : null}
          {task.worker && workerPool ? <p className="ctx-note warn">{t('task.worker_pool', { worker: task.worker, items: workerPool })}</p> : null}
        </section>}
      </div>
      )}
      {tab !== 'context' && tab !== 'diff' ? null : delivery && !checkout ? (
        <DeliveryFoot task={task} lead={primary} also={tab === 'context' && front?.state.kind === 'live' ? <Button onClick={() => { showPage(task.path); onBrowser?.(); if (layout) pick('browser'); }}>{t('panel.open_front')}</Button> : null} actions={deliveryActions(task, { hasTest: !!delivery.test?.command })} busy={delivery.busy} busyLabel={delivery.busyLabel} test={delivery.test} proposed={delivery.proposed} onAction={delivery.onAction} onCommit={delivery.onCommit} />
      ) : primary && !body ? (
        <div className="ctx-foot" data-foot>
          <div className="ctx-foot-actions">{primary}</div>
        </div>
      ) : null}
    </aside>
  );
}
