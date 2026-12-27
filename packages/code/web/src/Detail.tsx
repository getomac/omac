import { ArtifactOpener, type ArtifactShown, chooseArtifact } from '@omac/cockpit/web/Artifacts.tsx';
import { DemoFront } from '@omac/cockpit/web/DemoBlock.tsx';
import { type CSSProperties, type ReactNode, type RefObject, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectIssueLinks } from './issueLinks.tsx';
import { TaskMachine, useMachineMentions } from './MachineMention.tsx';
import { useQuery } from '@tanstack/react-query';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { ListenBar, ReadAloud } from '@omac/cockpit/web/listen/Listen.tsx';
import { flushSync } from 'react-dom';
import { cleanTask, commitTask, discardTask, mergeTask, moveTask, parkTask, pushTask, quitAgent, unparkTask } from './actions.ts';
import { act, api, read, toast } from '@omac/cockpit/web/api.ts';
import { frontEnvironment } from './frontState.ts';
import { look } from './optimistic.ts';
import { useLaunchedSlot } from './Launched.tsx';
import { ask, confirmed } from '@omac/cockpit/web/Ask.tsx';
import { secretCall, secretPrompt } from '@omac/cockpit/web/Secret.tsx';
import { AskCard } from '@omac/cockpit/web/AskCard.tsx';
import { AskMenu } from '@omac/cockpit/web/AskMenu.tsx';
import { Waiting } from '@omac/cockpit/web/DecisionPoints.tsx';
import { CHAT_CARD } from '@omac/cockpit/web/decisionDeck.ts';
import { type CardPoint, sameAsk } from '@omac/cockpit/web/decisionPoints.ts';
import { useFeedPoints } from '@omac/cockpit/web/Todo.tsx';
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { pendingPlan, unreadablePlan } from '@omac/cockpit/web/planReview.ts';
import { Conversation, type OnTurn, useChat } from '@omac/cockpit/web/Chat.tsx';
import { ChatDock, Composer as ComposerField, type SlashCommand, parseSlashCommands, waitingPlan } from '@omac/cockpit/web/conversation/index.ts';
import { useAwaitedAction, useTestInfo } from './Delivery.tsx';
import { type DeliveryAction, freeProposals } from './delivery.ts';
import { PreviewDialog, usePreviews, type PreviewItem } from '@omac/cockpit/web/Preview.tsx';
import { showContextTab, TaskContext } from './TaskContext.tsx';
import { type PoolOptions, accountName } from '@omac/cockpit/web/claudeAccounts.ts';
import { AgentTrail, useActivity } from '@omac/cockpit/web/AgentTrail.tsx';
import { BrowserLayer, BrowserLine, followAgent, openBrowserLayer, showPage } from './BrowserTab.tsx';
import { sitePages } from './browserMode.ts';
import { useFront } from './SitePage.tsx';
import { useTaskBrowser } from './browserLive.ts';
import { ComputerUseBar, type TaskComputerUse, openComputerUseSettings, resumeSession, stopSession, useTaskComputerUse } from '@omac/cockpit/web/ComputerUse.tsx';
import { trailSignature } from '@omac/cockpit/web/trail.ts';
import { queryKeys, readText, useRefetchOn } from '@omac/cockpit/web/query.ts';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { EXTENSION } from '@omac/cockpit/web/extend.tsx';
import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import { itemText, panelOf } from '@omac/cockpit/web/route.ts';
import { ErrorBoundary } from '@omac/cockpit/web/ErrorBoundary.tsx';
import { chatLast, sendChat } from './chatSend.ts';
import { domains, jobs } from '@omac/cockpit/web/data.ts';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import type { AttachedFile } from '@omac/cockpit/web/attachedFiles.ts';
import { AttachedFiles } from '@omac/cockpit/web/AttachedFiles.tsx';
import { attachFiles, removeAttached, sendDraft } from '@omac/cockpit/web/attaching.ts';
import { PASTE_AS_FILE, pastedFile, uploadFile } from './chatUpload.ts';
import { shownTask } from './moves.ts';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import { asksLabel, busyWith, companionAsleepSince, openableHere, repoUrl, runningJob, shownStage, stageName, taskKeys, taskSpec, unpushedCommits } from '@omac/cockpit/web/model.ts';
import { type TaskState, chatWorking, liveStatuses, taskState } from '@omac/cockpit/web/taskState.ts';
import { waitingName } from '@omac/cockpit/web/waiting.ts';
import { openWaiting, useNextWaiting } from '@omac/cockpit/web/waitingOpen.ts';
import { CommitDiffPanel, LogsPanel, type Panel, type ProofSummary, QaPanel, TurnDiffPanel, cancelJob } from './Panels.tsx';
import { BatchList } from './BatchList.tsx';
import { itemsOf } from './batch.ts';
import { parseEpochs } from '@omac/cockpit/web/turns.ts';
import { qaOf, qaRouteName, qaRunningSince, qaTone } from './qa.ts';
import { openUrl } from '@omac/cockpit/web/shell.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { answeredSince, suggestionStale } from '@omac/cockpit/web/answeredSince.ts';
import type { Message, Task } from '@omac/cockpit/web/types.ts';
import { TaskBrief, briefSubject } from './TaskBrief.tsx';
import { go, useShown } from '@omac/cockpit/web/address.ts';
import { type Item, back, select, setDraft, setPending, ui, openIssue } from '@omac/cockpit/web/ui.ts';
import { GroupDetail, LoopDetail } from './Backlog.tsx';
import { IssuePanel } from './Compose.tsx';
import { NewAgent } from './NewAgent.tsx';
import { itemId } from './ItemDetails.tsx';
import { ReviewDetail } from './Reviews.tsx';
import { SETTINGS_KINDS, settings } from '@omac/cockpit/web/settings.ts';
import { COMPACT_TOKENS, contextFill } from '@omac/cockpit/web/contextFill.ts';
import { jobShort } from '@omac/cockpit/web/jobText.ts';
import { refusalWords } from '@omac/cockpit/web/refusal.ts';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import { closeSubagent, subagents } from '@omac/cockpit/web/subagents.ts';
import { SubagentView } from '@omac/cockpit/web/Subagents.tsx';
import { Loader, WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { answerRows } from '@omac/cockpit/web/answerOption.ts';
import { ChoiceList, choiceLetter } from '@omac/cockpit/web/ChoiceList.tsx';
import { openWorkflows, useStartable, type Workflow } from './Workflows.tsx';
import { FreeAnswer } from '@omac/cockpit/web/FreeAnswer.tsx';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { WatchButton, type WatchTarget } from './Watches.tsx';
import { showsTurnFiles } from './taskFlow.ts';
import { ProjectHomeItem } from './ProjectHome.tsx';
import { companionHome } from './companionBubble.ts';
import { GiveItem, type Give } from './GiveMenu.tsx';
import { giveOf, withMoves } from './giveTask.ts';
import { projectHolding } from './projectGroups.ts';
import { readExchanges } from './Launched.tsx';
import { threadsApart } from './threadReads.ts';
import { KeptLine } from './KeptLine.tsx';
import { PushFailed } from './PushFailed.tsx';
import { openRecap } from './openRecap.ts';
import { ModelChip, useTaskModel } from './ModelChip.tsx';
import { TaskHead } from './TaskHead.tsx';
import { nextLayout, ORIGIN_LAYOUT, type LayoutEvent, type TaskLayout } from './taskLayout.ts';
import { track } from '@omac/cockpit/web/trail.ts';
import { ThreadSky } from './ThreadSky.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';


function placeholderOf(stage: string) {
  return (
    { toi: t('task.placeholder_answer'), review: t('task.placeholder_fix'), working: t('task.placeholder_more') }[stage] ??
    t('task.placeholder_next')
  );
}

// A message held by omac until the agent's turn ends (packages/agents/core/held.ts), rather than given to it at its
// next step: it shows as such in the chat, with Cancel, until it goes.
async function holdChat(task: Task, text: string) {
  const said = text.trim();
  if (!said) return false;
  let result: { ok: boolean; output?: string; held?: HeldRow };
  try {
    result = await api('/api/held', { path: task.path, text: said });
  } catch (error) {
    result = { ok: false, output: (error as Error).message === 'token' ? '' : (error as Error).message };
  }
  if (!result.ok || !result.held) {
    if (result.output) toast(refusalWords('feedback', result.output), true);
    return false;
  }
  setPending(task.path, [...(ui.get().pending[task.path] ?? []), heldMessage(task, said, result.held)]);
  return true;
}

// What omac.db says of a held message (packages/agents/core/held.ts): queued, sending (a job has it), failed (not delivered: its reason in
// receipt). A delivered one is gone from the list, and the chat shows it as sent.
type HeldRow = { id: string; text?: string; at: number; thread?: string; state?: string; receipt?: string };
const HELD_SHOWN: Record<string, string> = { queued: 'held', sending: 'sending', failed: 'lost' };

const heldMessage = (task: Task, text: string, held: HeldRow): Message => (
  { id: `held-${held.id}`, role: 'user', text, time: held.at, state: HELD_SHOWN[held.state ?? 'queued'] ?? 'held', held: held.id, since: held.at, ...(held.state === 'failed' ? { detail: refusalWords('feedback', held.receipt) } : {}), after: chatLast.get(task.path) ?? null, ...(held.thread ? { thread: held.thread } : {}) }
);

export async function cancelHeld(path: string, message: Message) {
  try {
    await api('/api/held/cancel', { id: message.held });
  } catch (error) {
    if ((error as Error).message !== 'token') toast((error as Error).message, true);
    return;
  }
  setPending(path, (ui.get().pending[path] ?? []).filter((known) => known.held !== message.held));
}

// The held messages of the task, as omac keeps them: those it sent go on as sent, those of
// another device or of before a reload show up.
type ReportOf = NonNullable<ProofSummary['report']>;

// GET /api/report: the report of the task's conversation (core/chat.ts).
function useReport(path: string, key: string) {
  const query = useQuery({
    queryKey: queryKeys.report(path),
    queryFn: async () => {
      const answer = await api<{ ok: boolean; report: ReportOf | null }>(`/api/report?${new URLSearchParams({ path })}`);
      if (!answer.ok) throw new Error('report: no answer');
      return { report: answer.report };
    },
  });
  useRefetchOn(query.refetch, key);
  return query.data ?? null;
}

function useHeld(task: Task) {
  const held = useSelector(ui, (state) => (state.pending[task.path] ?? []).filter((message) => message.held && (message.state === 'held' || message.state === 'sending')).length);
  useEffect(() => {
    let alive = true;
    const read = async () => {
      let answer: { ok: boolean; held?: (HeldRow & { text: string })[] };
      try {
        answer = await api(`/api/held?${new URLSearchParams({ path: task.path })}`);
      } catch {
        return;
      }
      if (!alive || !answer.ok) return;
      const rows = new Map((answer.held ?? []).map((one) => [one.id, one]));
      const pending = ui.get().pending[task.path] ?? [];
      const shown = new Set(pending.map((message) => message.held).filter(Boolean));
      const settled = pending.map((message) => {
        if (!message.held || !['held', 'sending', 'lost'].includes(message.state ?? '')) return message;
        const row = rows.get(message.held);
        if (!row) return message.state === 'lost' ? message : { ...message, state: 'sent', time: Date.now() / 1000 };
        const state = HELD_SHOWN[row.state ?? 'queued'] ?? 'held';
        return state === message.state ? message : { ...message, state, detail: row.state === 'failed' ? refusalWords('feedback', row.receipt) : message.detail };
      });
      const added = (answer.held ?? []).filter((one) => !shown.has(one.id)).map((one) => heldMessage(task, one.text, one));
      if (added.length || settled.some((message, index) => message !== pending[index])) setPending(task.path, [...settled, ...added]);
    };
    void read();
    const timer = held ? setInterval(() => void read(), 3000) : null;
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [task.path, held]);
}

async function freshStart(task: Task) {
  if (await confirmed(t('task.fresh_confirm'), t('task.fresh_start'), t('task.fresh_detail'))) await act('orchestrator-fresh', [task.path]);
}

async function cancelStackStart(task: Task) {
  if (await confirmed(t('report.held.cancel_title'), t('report.held.cancel_action'), t('report.held.cancel_text'))) await act('stack-hold', [task.path, 'cancel']);
}

// A task whose worker is lost (#1157): it resumes on the VPS or on a worker online, from its pushed branch; what the lost
// machine had not pushed is said before.
async function resumeElsewhere(task: Task) {
  const listed = await api<{ workers?: { name: string; online: boolean }[] }>('/api/workers').catch(() => ({ workers: [] }));
  const online = (listed.workers ?? []).filter((worker) => worker.online && worker.name !== task.worker).map((worker) => worker.name);
  const unpushed = Number(task.upstream) > 0 ? Number(task.upstream) : 0;
  const lost = [unpushed ? tn('task.worker_lost_unpushed', unpushed, { worker: task.worker }) : t('task.worker_lost_pushed', { worker: task.worker }), Number(task.dirty) > 0 ? t('task.worker_lost_dirty') : ''].filter(Boolean).join(' ');
  const answer = await ask({
    title: t('task.worker_resume_title'),
    text: lost,
    choices: [{ label: t('ask.cancel'), value: '' }, ...online.map((name) => ({ label: name, value: name })), { label: t('proof.start.machine_vps'), value: 'vps', main: true }],
  });
  if (answer?.value) await act('worker-lost', [task.path, 'resume', answer.value]);
}

async function abandonLostTask(task: Task) {
  if (await confirmed(t('task.worker_abandon_title'), t('task.worker_abandon'), t('task.worker_abandon_text', { worker: task.worker }))) await act('worker-lost', [task.path, 'abandon']);
}

async function pauseOrchestrator(task: Task) {
  if (await confirmed(t('task.pause_confirm'), t('task.pause'), t('task.pause_detail'))) await act('orchestrator-pause', [task.path]);
}

const NO_EPOCHS: number[] = [];

const NO_ATTACHED: AttachedFile[] = [];

const NO_COMMANDS: SlashCommand[] = [];

// The skills and commands of the task's agent for the / menu (verb `commands`), read once each time its conversation opens.
function useSlashCommands(path: string) {
  const query = useQuery({ queryKey: queryKeys.slashCommands(path), queryFn: async () => parseSlashCommands(await readText('commands', [path])), staleTime: Infinity, gcTime: 0, retry: false });
  return query.data ?? NO_COMMANDS;
}

// The snapshots of the task's files (packages/code/lib/checkpoint.sh), read again as the conversation grows.
// The checkpoints are taken before each of your messages: read again when one of yours lands.
function useTurns(path: string, count: number) {
  const query = useQuery({ queryKey: queryKeys.checkpoints(path), queryFn: async () => parseEpochs(await readText('checkpoints', [path])) });
  useRefetchOn(query.refetch, count);
  return query.data ?? NO_EPOCHS;
}

// The files put back as they were before one of your messages; the draft then holds what to tell
// the agent, which does not know it yet.
async function restoreTurn(task: Task, at: number, text: string) {
  const quoted = text.length > 80 ? `${text.slice(0, 80)}…` : text;
  if (!(await confirmed(t('turn.restore_confirm'), t('turn.restore'), t('turn.restore_detail', { message: quoted })))) return;
  if ((await act('checkpoint-restore', [task.path, String(at)])) === null) return;
  if (!ui.get().drafts[task.path]) setDraft(task.path, t('turn.restored_note', { message: quoted }));
}

// The task moved to another agent installed here, told what was said so far (agent-switch).
async function switchAgent(task: Task, from: string, others: string[], working: boolean) {
  const answer = await ask<string>({
    title: t('switch.ask'),
    text: working ? t('switch.interrupt', { from: from || t('switch.its_agent') }) : t('switch.text', { from: from || t('switch.its_agent') }),
    choices: [{ label: t('ask.cancel'), value: '' }, ...others.map((agent, index) => ({ label: agent === 'codex' ? 'Codex' : agent === 'claude' ? 'Claude Code' : agent, value: agent, main: index === 0 }))],
  });
  if (answer?.value) await act('agent-switch', [task.path, answer.value, ...(working ? ['interrupt'] : [])]);
}

// The pool's accounts the task's Agent line offers (pool-options), read again when its account or its agent's state changes.
// While it reads again the menu stays as it was, its `working` taken from the task as the stream says it now.
function usePoolOptions(task: Task) {
  const hasAgent = !!task.agent && task.agent !== '-';
  const account = task.account ?? '';
  const options = useQuery({
    queryKey: queryKeys.poolOptions(task.path, account, task.agent_status ?? ''),
    queryFn: async () => JSON.parse(await readText('pool-options', [task.path])) as PoolOptions,
    enabled: hasAgent,
    placeholderData: (previous, query) => (query?.queryKey[1] === task.path && query.queryKey[2] === account ? previous : undefined),
  }).data;
  return hasAgent && options ? { ...options, working: task.working === '1' || task.agent_status === 'working' } : null;
}

// The task moved to another account of the pool, conversation kept; an orchestrator restarts afresh, so it is asked first.
async function switchAccount(task: Task, pool: PoolOptions | null, id: string) {
  if (pool?.orchestrator && !(await confirmed(t('pool.menu_confirm', { to: accountName(id) }), t('pool.menu_confirm_action'), t('pool.menu_confirm_text')))) return;
  await act('pool-switch', [task.path, id]);
}

// Below the width that shows the task's context beside the chat, the button next to ⋯ that opens it in a sheet.
function ContextToggle({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return (
    <Button
      tone="ghost" className="ctx-toggle"
      type="button"
      aria-label={t('ctx.label')}
      title={t('ctx.label')}
      aria-expanded={open}
      onClick={(event) => {
        event.stopPropagation();
        document.body.classList.remove('sheet');
        onOpen();
      }}
    >
      <Glyph name="sidebar" />
    </Button>
  );
}

const given = (value: string | undefined) => (value && value !== '-' ? value : undefined);
const taskWatch = (task: Task, label: string): WatchTarget => ({ root: task.root, kind: 'task', id: task.path, pr: given(task.pr), issue: given(task.issue), label });

export function Head({ task, state, meta, tests, context }: { task: Task; state?: TaskState; meta: ReactNode; tests: ReactNode; context?: ReactNode }) {
  const here = useSelector(domains, (store) => store.here);
  const spec = taskSpec(task, here);
  const status = state ?? taskState(task);
  const pill = status.text ? (
    <span className={`status pill ${status.tone}`}>
      {status.live ? <span className="dot accent breathe" /> : null}
      <span className="pill-words">{status.text}</span>
    </span>
  ) : null;
  return (
    <div className="head">
      <Button tone="ghost" className="back" aria-label={t('task.back')} onClick={back}>
        <Glyph name="back" />
      </Button>
      <div className="what">
        <div className="line" id="head-line">
          {meta}
          {pill || tests ? <span className="inline-pill">{pill}{tests}</span> : null}
        </div>
        <b title={spec.title}>{spec.title}</b>
      </div>
      {pill || tests ? <span className="head-pill">{pill}{tests}</span> : null}
      {context}
      {task.main === '1' ? null : <WatchButton target={taskWatch(task, spec.title)} />}
      <Button
        tone="ghost" className="more"
        aria-label={t('task.actions')}
        title={t('task.actions')}
        onClick={(event) => {
          event.stopPropagation();
          document.body.classList.add('sheet');
        }}
      >
        <Glyph name="more" />
      </Button>
    </div>
  );
}

const pagePath = (task: Task, url: string) => {
  const origin = new URL(task.front).origin;
  return url.startsWith(origin) ? url.slice(origin.length) || '/' : url;
};

// A task whose project declares no front (front_env, #1808): its Front button opens the Browser tab, which proposes
// the detection, instead of an address made up.
const undeclaredFront = (task: Task) => task.front_env === 'undeclared' && task.main !== '1';

function FrontPages({ task, here }: { task: Task; here: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  const pages = sitePages(task);
  const reachable = openableHere(task.front, here);
  return (
    <div className={`pages${open ? ' open' : ''}`}>
      <button
        className="pages-toggle"
        type="button"
        disabled={!reachable}
        aria-haspopup="menu"
        aria-expanded={open}
        title={reachable ? `${task.dev === 'down' ? t('task.front_down') : t('task.front')} · ${t('task.front_pages')}` : t('task.mac_only', { url: task.front })}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => setOpen(!open));
          if (!open) void act('wake', [task.path]);
        }}
      >
        {task.dev ? <span className={`dot ${task.dev === 'down' ? 'off' : 'live'}`} /> : null}
        <span className="pages-label">{task.dev === 'down' ? t('task.front_down') : t('task.front')}</span>
      </button>
      <div className="pages-menu" role="menu" aria-label={t('task.front_pages')} hidden={!open}>
        {pages.map((url) => (
          <button key={url} role="menuitem" type="button" title={url} onClick={() => openUrl(url)}>
            {pagePath(task, url)}
          </button>
        ))}
      </div>
    </div>
  );
}

function useOpenMenu(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  return [open, (next) => flushSync(() => setOpen(next))];
}

// One primary action, a few secondary ones, the front's state, then More: the rest, and the
// destructive actions apart at its end. On a phone only the primary action keeps a row, when there is one; the rest is in the sheet.
// How many secondary buttons fit beside the title on the task's one-line bar, wide (each about 88 px once the title, the
// lead action, the front's pages and ⋯ have theirs); a phone shows them all in its sheet.
export const barRoom = (width: number) => (width <= 0 ? 3 : Math.max(0, Math.min(3, Math.floor((width - 640) / 88))));

function useBarRoom(bar: RefObject<HTMLDivElement | null>) {
  const wide = useWide();
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = bar.current;
    if (!element || !wide) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [bar, wide]);
  return wide ? barRoom(width) : 3;
}

// The task's next step, the one button that leads its actions (a job under way has none to run, `run` absent: it says what runs).
type Lead = { key: string; label: string; title?: string; run?: () => void };

const leadButton = (lead: Lead | null, className = '') =>
  lead ? (
    <Button key={lead.key} tone="primary" className={`lead${lead.run ? '' : ' busy'}${className ? ` ${className}` : ''}`} disabled={!lead.run} aria-busy={lead.run ? undefined : 'true'} title={lead.title} onClick={lead.run}>
      {lead.run ? null : <WorkDots />}
      {lead.label}
    </Button>
  ) : null;

type ActionsProps = { task: Task; open: (panel: Panel) => void; onDiff?: () => void; onEnvironment?: () => void; source: string; pool?: PoolOptions | null; room?: number; workflows: Workflow[] };

// What can be done with a task, in the order its bar shows it: the lead, the secondary actions, the menu, the destructive
// ones at its end. The bar (Actions) and, wide, the context's ⋯ and foot (TaskMenu, Detail's TaskDetail) draw them.
function useTaskActions({ task, open, onDiff, source, pool, room = 3, workflows }: ActionsProps) {
  const wide = useWide();
  const here = useSelector(domains, (state) => state.here);
  const jobList = useSelector(jobs, (state) => state.list);
  const moves = useSelector(ui, (state) => state.moves);
  const awaited = useAwaitedAction(task);
  const busy = awaited.busy;
  const stage = shownStage(task, moves);
  const nextOne = useNextWaiting();
  const target = task.agent || task.pane;
  // A task a worker runs (#1156): no screen, terminal or worktree of it on this machine.
  const remote = !!task.worker;
  const toPush = unpushedCommits(task);
  // A free session (#1236) proposes only what its git state calls for: Open the PR, or Push (freeProposals).
  const free = task.mode === 'free';
  const proposals = free ? freeProposals(task) : null;
  const stackFailed = !remote && task.held?.startsWith('stack-failed');
  const workerLost = task.held === 'worker-lost';
  const agentGone = task.held === 'agent-gone';
  // Its agent opens the PR itself (#537): Ship and Draft stay a fallback, never the lead action.
  const shippable = !busy && !free && task.main !== '1' && !task.pr && Number(task.ahead) > 0 && stage !== 'working' && stage !== 'cleanup';
  const mergeable = !busy && !free && !!task.pr && task.draft !== 'true' && stage === 'merge';
  const orchestrator = !busy && task.orchestrator === '1';
  const currentAgent = remote ? source : pool?.agent || source;
  const others = (remote ? ['claude', 'codex'] : pool?.agents ?? []).filter((agent) => agent !== currentAgent);

  const lead: Lead | null = busy
    ? { key: 'busy', label: awaited.label }
    : stage === 'parked'
      ? { key: 'unpark', label: t('task.unpark'), title: t('task.unpark_title'), run: () => void unparkTask(task) }
      : workerLost
        ? { key: 'resume-elsewhere', label: t('task.worker_resume'), run: () => void resumeElsewhere(task) }
        : agentGone
          ? { key: 'relaunch', label: t('ending.relaunch'), title: t('task.relaunch_title', { worker: task.worker }), run: () => void act('feedback', [task.path, t('task.relaunch_text')], t('ending.done.relaunch')) }
        : stackFailed
          ? { key: 'retry', label: t('task.stack_retry'), run: () => void act('stack-hold', [task.path, 'retry']) }
          : proposals?.primary === 'ship'
            ? { key: 'open-pr', label: t('free.open_pr'), title: t('free.open_pr_title'), run: () => void moveTask(task, 'ship') }
            : toPush && (!free || proposals?.primary === 'push')
              ? { key: 'push', label: tn('task.push', toPush), title: task.branch ? t('task.push_title', { branch: task.branch }) : undefined, run: () => void pushTask(task) }
              : mergeable
                ? { key: 'merge', label: t('task.merge_pr', { pr: task.pr }), title: task.branch ? t('task.merge_title', { pr: task.pr, branch: task.branch }) : undefined, run: () => void mergeTask(task) }
                : stage === 'cleanup' && !task.kept
                  ? { key: 'clean', label: t('task.clean_up'), run: () => void cleanTask(task) }
                  : orchestrator && task.paused === '1'
                    ? { key: 'resume', label: companionAsleepSince(task) ? t('task.wake') : t('task.resume'), run: () => void act('orchestrator-resume', [task.path], companionAsleepSince(task) ? t('chat.waking') : undefined) }
                    : orchestrator && task.fresh === '1'
                      ? { key: 'fresh', label: t('task.fresh_start'), run: () => void freshStart(task) }
                      : null;

  const candidates: [string, ReactNode][] = [];
  // Wide, the bar has no Next (⌘] goes to the next one waiting).
  if (!wide)
    candidates.push(['next', <button key="next" disabled={!nextOne} title={nextOne ? waitingName(nextOne) : t('task.last_waiting')} onClick={() => nextOne && openWaiting(nextOne)}>{t('task.next')}</button>]);
  if (shippable) candidates.push(['ship', <button key="ship" onClick={() => void moveTask(task, 'ship')}>{t('task.ship')}</button>]);
  // Wide, the diff is a tab of the context column; narrow, its button opens the column on that tab.
  if (!wide && onDiff) candidates.push(['diff', <button key="diff" onClick={onDiff}>{t('task.diff')}</button>]);
  const secondaries = candidates.slice(0, room).map(([, button]) => button);

  // What did not fit on the bar leads the menu, in the bar's order.
  const menu: ReactNode[] = candidates.slice(room).map(([, button]) => button);
  if (!busy && proposals?.secondary.includes('push')) menu.push(<button key="push" onClick={() => void pushTask(task)}>{tn('task.push', toPush)}</button>);
  if (shippable) menu.push(<button key="draft" onClick={() => void moveTask(task, 'draft')}>{t('task.draft')}</button>);
  if (workerLost && !busy) {
    menu.push(<button key="worker-wait" onClick={() => void act('worker-lost', [task.path, 'wait'])}>{t('task.worker_wait', { worker: task.worker })}</button>);
    menu.push(<button key="worker-abandon" onClick={() => void abandonLostTask(task)}>{t('task.worker_abandon')}</button>);
  }
  if (stackFailed && !task.agent_status && !busy) menu.push(<button key="stack-start" onClick={() => void act('stack-hold', [task.path, 'start'])}>{t('task.stack_start')}</button>);
  if (orchestrator && task.fresh !== '1') menu.push(<button key="fresh" onClick={() => void freshStart(task)}>{t('task.fresh_start')}</button>);
  if (orchestrator && task.paused !== '1') menu.push(<button key="pause" onClick={() => void pauseOrchestrator(task)}>{t('task.pause')}</button>);
  if (task.pr_url) menu.push(<button key="github" onClick={() => openUrl(task.pr_url)}>GitHub</button>);
  if (target && stage === 'working') menu.push(<button key="esc" onClick={() => void act('keys', [target, 'esc'], t('task.esc_sent'))}>{t('task.interrupt')}</button>);
  if (target && !workerLost && !busy && task.orchestrator !== '1' && others.length)
    menu.push(
      <button key="switch" title={t('switch.title')} onClick={() => void switchAgent(task, currentAgent, others, stage === 'working' || !!pool?.working)}>
        {t('switch.action')}
      </button>,
    );
  if (task.admin)
    menu.push(
      <button
        key="admin"
        disabled={!openableHere(task.admin, here)}
        title={openableHere(task.admin, here) ? task.admin : t('task.mac_only', { url: task.admin })}
        onClick={() => openUrl(task.admin)}
      >
        {t('task.wp_admin')}
      </button>,
    );
  if (task.dev || task.main === '1') menu.push(<button key="logs" onClick={() => open('logs')}>{t('task.logs')}</button>);
  if (workflows.length) menu.push(<button key="workflows" onClick={() => openWorkflows(task.root)}>{t('gha.open')}</button>);
  if (task.main !== '1') menu.push(<button key="qa" onClick={() => open('qa')}>{t('qa.title')}</button>);
  if (!busy && task.main !== '1' && task.orchestrator !== '1' && stage !== 'parked' && stage !== 'cleanup')
    menu.push(<button key="park" title={t('task.park_title')} onClick={() => void parkTask(task)}>{t('task.park')}</button>);

  const danger: ReactNode[] = [];
  if (stackFailed && !busy)
    danger.push(
      <Button key="stack-cancel" tone="danger" onClick={() => void cancelStackStart(task)}>
        {t('task.stack_cancel')}
      </Button>,
    );
  if (!busy && stage !== 'cleanup' && stage !== 'main' && task.main !== '1')
    danger.push(
      <Button key="discard" tone="danger" onClick={() => void discardTask(task)}>
        {t('task.discard')}
      </Button>,
    );
  if (target)
    danger.push(
      <Button key="quit" tone="danger" onClick={() => void quitAgent(task, target)}>
        {t('task.quit')}
      </Button>,
    );

  return { lead, candidates, secondaries, menu, danger, here };
}

// A task's page gives it to a thread of its project's companion too (#2040): the threads are read as its menu opens, and what
// it opens is that project's page. None where the threads have no session of their own.
const givable = (task: Task) => task.main !== '1' && !isOrchestrator(task) && task.stage !== 'cleanup';
async function giveFromTask(task: Task): Promise<Give | null> {
  const project = projectHolding(task.root, settings.get().projects ?? []);
  const root = String(project?.path ?? task.root);
  const companion = domains.get().tasks.find((one) => one.root === root && isOrchestrator(one));
  if (!companion) return null;
  const exchanges = await readExchanges(companion.path).catch(() => null);
  if (!exchanges || !threadsApart.get().by[companion.path]) return null;
  const name = String(project?.label ?? EXTENSION.projectOf(task.path));
  const open = (id: string | null) => (id ? go({ view: 'project', project: name, task: '', item: null, tab: '', thread: id }) : go({ task: task.path, item: null }));
  return giveOf({ path: companion.path, exchanges: withMoves(exchanges), shown: null, open });
}

export function Actions({ context, ...props }: ActionsProps & { context?: ReactNode }) {
  const { task } = props;
  const { lead, secondaries, menu, danger, here } = useTaskActions(props);
  const [menuOpen, setMenuOpen] = useOpenMenu();
  return (
    <div className={`actions sheet${lead ? ' leads' : ''}`} id="actions" onClick={(event) => (event.target as Element).closest('button:not(.more-toggle)') && document.body.classList.remove('sheet')}>
      {leadButton(lead)}
      {secondaries}
      {task.front && task.front !== '-' ? <FrontPages task={task} here={here} />
        : undeclaredFront(task) ? <Button tone="ghost" title={t('ctx.env_undeclared_note')} onClick={props.onEnvironment}>{t('task.front_undeclared')}</Button> : null}
      {menu.length || danger.length ? (
        <div className={`more-wrap${menuOpen ? ' open' : ''}`}>
          <Button
            tone="ghost" className="more-toggle"
            type="button"
            aria-label={t('task.more')}
            title={t('task.more')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen(!menuOpen);
            }}
          >
            <Glyph name="more" />
          </Button>
          <div className="more-menu" role="menu" aria-label={t('task.actions')}>
            {menu}
            {givable(task) ? <GiveItem task={task} open={menuOpen} read={giveFromTask} onChoose={() => setMenuOpen(false)} /> : null}
            {menu.length && danger.length ? <hr /> : null}
            {danger}
          </div>
        </div>
      ) : null}
      {context}
    </div>
  );
}

// Wide, the task has no bar: its actions are a ⋯ at the end of the context's tabs, the lead first, every secondary
// action, the front's pages, then the menu and the destructive ones apart. The tabs scroll, so the menu is placed fixed
// under its button.
export function TaskMenu(props: ActionsProps) {
  const { task } = props;
  const { lead, candidates, menu, danger, here } = useTaskActions(props);
  const [menuOpen, setMenuOpen] = useOpenMenu();
  const [place, setPlace] = useState<CSSProperties>({});
  const pages = task.front ? sitePages(task) : [];
  const reachable = !!task.front && openableHere(task.front, here);
  return (
    <div className={`more-wrap ctx-more${menuOpen ? ' open' : ''}`}>
      <button
        type="button" className="ctx-full ctx-more-toggle"
        aria-label={t('task.task_actions')} title={t('task.task_actions')}
        aria-haspopup="menu" aria-expanded={menuOpen}
        onClick={(event) => {
          event.stopPropagation();
          const box = event.currentTarget.getBoundingClientRect();
          setPlace({ position: 'fixed', top: box.bottom + 4, right: window.innerWidth - box.right });
          setMenuOpen(!menuOpen);
          if (!menuOpen && task.front) void act('wake', [task.path]);
        }}
      >
        <Glyph name="more" />
      </button>
      <div className="more-menu" role="menu" aria-label={t('task.task_actions')} style={place}>
        {lead?.run ? <button key="lead" type="button" title={lead.title} onClick={lead.run}>{lead.label}</button> : null}
        {candidates.map(([, button]) => button)}
        {pages.map((url) => (
          <button key={`page-${url}`} type="button" disabled={!reachable} title={reachable ? url : t('task.mac_only', { url: task.front })} onClick={() => openUrl(url)}>
            {task.dev === 'down' ? t('task.front_down') : t('task.front')}
            <span className="ctx-more-page">{pagePath(task, url)}</span>
          </button>
        ))}
        {menu}
        {givable(task) ? <GiveItem task={task} open={menuOpen} read={giveFromTask} onChoose={() => setMenuOpen(false)} /> : null}
        {danger.length && (menu.length || pages.length || lead || candidates.length) ? <hr /> : null}
        {danger}
      </div>
    </div>
  );
}

// A value the agent asked for with omac report --secret: typed masked, written in the checkout's
// .env file, and once every one asked is set, the agent only hears "KEY set in FILE".
const secretsSet = new Map<string, Set<string>>();

function SecretChoice({ task, report, secret }: { task: Task; report: NonNullable<ProofSummary['report']>; secret: { key: string; file?: string } }) {
  const id = `${task.path}\t${report.at ?? 0}`;
  const set = secretsSet.get(id) ?? new Set<string>();
  secretsSet.set(id, set);
  const file = secret.file || '.env';
  const name = `${secret.key} set in ${file}`;
  const [done, setDone] = useState(set.has(name));
  if (done) return <button className="choice" disabled><Glyph name="check" />{t('secret.key_set', { key: secret.key })}</button>;
  const ask = async () => {
    const result = await secretPrompt({
      title: t('env.secret.title', { file }),
      label: secret.key,
      action: t('env.secret.action'),
      text: t('env.secret.text'),
      set: (value) => secretCall('env-set', [task.path, file, secret.key], value),
    });
    if (!result) return;
    set.add(name);
    setDone(true);
    const all = (report.secrets ?? []).map((each) => `${each.key} set in ${each.file || '.env'}`);
    if (all.every((each) => set.has(each))) await sendChat(task, all.join(', '));
  };
  return (
    <button className="choice" onClick={() => void ask()}>
      {t('secret.set_key', { key: secret.key })}
    </button>
  );
}

// What waits on you from a report: the agent's question, or a delivery refused (#1093, its reason: it asks nothing since #1182),
// which is a state of the task with its own actions (send back to the agent the text, editable; retry the delivery; dismiss). Any of them can be dismissed
// without a word to the agent: the Core's `dismiss` sets the report aside, on every device.
// BROWSER, a call for help in the agent's browser (#2071): its hand is the first answer, « go on without » the other.
// The card is the chat's one for whatever an agent asks (AskCard.tsx); in large, a question is answered as in every list.
export function Said({ task, report, browser, point }: { task: Task; report: NonNullable<ProofSummary['report']>; browser?: { open: boolean; mine?: boolean; take: () => void }; point?: CardPoint }) {
  const secrets = report.secrets ?? [];
  const options = report.options ?? [];
  const refused = report.question || report.reason || '';
  const undelivered = !!report.undelivered && !!refused;
  const [dismissed, setDismissed] = useState<number | null>(null);
  if (dismissed === report.at) return null;
  const chatKey = `${CHAT_CARD}${task.path}:${report.at ?? 0}`;
  const title = task.title || t('card.the_task');
  const say = async (text: string) => {
    if (!(await sendChat(task, text, undefined, { whole: true }))) throw new Error(t('ask.not_sent'));
  };
  const dismiss = (
    <Button tone="ghost" className="dismiss" title={t('report.dismiss_title')} onClick={() => void act('dismiss', [task.path]).then((done) => done !== null && setDismissed(report.at ?? 0))}>
      {t('report.dismiss')}
    </Button>
  );
  if (undelivered) {
    return (
      <AskCard key={chatKey} chatKey={chatKey} root={task.root} title={title} point={point} tone="bad" kind={t('card.undelivered')} hint={dismiss} question={refused} mono short={{ title: t('card.undelivered'), label: t('report.send_back'), icon: 'sendBack' }}>
        {({ answer }) => (
          <>
            <FreeAnswer keep={chatKey} initial={refused} label={t('report.send_back')} onSend={(text) => answer(() => say(text))} />
            <div className="flow">
              <Button className="retry" title={t('report.retry_delivery_title')} onClick={() => void act('deliver', [task.path])}>{t('report.retry_delivery')}</Button>
            </div>
          </>
        )}
      </AskCard>
    );
  }
  const asked: CardPoint = {
    id: chatKey, path: task.path, root: task.root, number: Number(task.issue) || 0, title, agent: task.agent, kind: 'question', text: report.question ?? '', choices: options, since: report.at ?? 0,
    critical: point?.critical ?? '', opinion: point?.opinion ?? '',
  };
  return (
    <AskCard key={chatKey} chatKey={chatKey} root={task.root} title={title} point={point} kind={asksLabel(task)}
      short={{ title: report.question || t('report.needs', { keys: secrets.map((secret) => secret.key).join(', ') }), label: t('decision.send'), icon: 'reply' }}
      question={report.question || t('report.needs', { keys: secrets.map((secret) => secret.key).join(', ') })}
      note={browser ? <p>{browser.mine ? t('browser.card_mine') : browser.open ? t('browser.card') : t('browser.card_closed')}</p> : undefined}
      hint={<>
        {options.length ? <span className="ask-keys">{`${t('ask.keys_hint', { n: options.length, last: choiceLetter(options.length - 1) })} ·`}</span> : null}
        {dismiss}
      </>}
      whole={report.question && !secrets.length && !browser ? ({ answer }) => (
        <Waiting point={asked} large facts={[[t('card.fact.project'), task.project]]} send={async ({ choice, text }) => {
          if (!(await answer(() => say(choice ?? text ?? '')))) throw new Error(t('ask.not_sent'));
        }} />
      ) : undefined}>
      {({ large, answer }) => (
        <>
          {secrets.length ? (
            <div className="choices">{secrets.map((secret) => <SecretChoice key={`${secret.key}\t${secret.file ?? ''}`} task={task} report={report} secret={secret} />)}</div>
          ) : null}
          {browser ? (
            <div className="flow">
              {browser.open && !browser.mine ? <Button tone="primary" onClick={browser.take}>{t('browser.take')}</Button> : null}
              <Button onClick={() => void answer(() => say(t('browser.without')))}>{t('browser.go_without')}</Button>
            </div>
          ) : null}
          {options.length ? <ChoiceList keys={!large} choices={answerRows(options, point?.opinion)} onPick={(choice) => answer(() => say(choice.id))} /> : null}
          {report.question || options.length ? <FreeAnswer keep={chatKey} onSend={(text) => answer(() => say(text))} /> : null}
        </>
      )}
    </AskCard>
  );
}

const RING_RADIUS = 5;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

// How full the companion's context is, on the way to Claude's compaction (contextFill.ts).
function ContextRing({ fill }: { fill: number }) {
  return (
    <svg className="context-ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r={RING_RADIUS} className="track" />
      <circle cx="7" cy="7" r={RING_RADIUS} className="fill" strokeDasharray={`${RING_LENGTH * fill} ${RING_LENGTH}`} transform="rotate(-90 7 7)" />
    </svg>
  );
}

// RING: the ring alone, its words in its title (the home's threads head). ITEM: a line of a thread's menu, how full the
// context is in words.
export function FreshStart({ task, messages, ring = false, item = false }: { task: Task; messages: Message[]; ring?: boolean; item?: boolean }) {
  const tokens = useMemo(() => [...messages].reverse().find((message) => message.contextTokens !== undefined)?.contextTokens, [messages]);
  const fill = contextFill(tokens);
  const freshTitle = tokens === undefined ? '' : t('task.fresh_fill', { tokens: tokens.toLocaleString(language()), limit: COMPACT_TOKENS.toLocaleString(language()) });
  if (item) {
    return (
      <button type="button" role="menuitem" title={freshTitle || undefined} onClick={() => void freshStart(task)}>
        <Glyph name="restart" />{t('task.fresh_start')}{fill !== null ? <small>{t('thread.context_used', { percent: Math.round(fill * 100) })}</small> : null}
      </button>
    );
  }
  return (
    <Button className={`fresh${ring ? ' ring' : ''}`} title={ring ? [t('task.fresh_start'), freshTitle].filter(Boolean).join(' · ') : freshTitle || undefined} aria-label={ring ? t('task.fresh_start') : undefined} onClick={() => void freshStart(task)}>
      {fill !== null || ring ? <ContextRing fill={fill ?? 0} /> : null}
      {ring ? null : t('task.fresh_start')}
    </Button>
  );
}

// placeholder: the field's words in place of the task's stage's (the Agents view's « Write to the agent… », #1759).
// DRAFT and DELIVER: a field of its own on the same task (a thread's reply, Threads.tsx): its draft and files kept under
// DRAFT, what it sends handed to DELIVER (the thread quotes its root).
export function Composer({ task, messages, next, working, model = '', agentKind = '', placeholder, draft: draftKey, deliver: own, computerUse }: { task: Task; messages: Message[]; next: string; working: boolean; model?: string; agentKind?: string; placeholder?: string; draft?: string; deliver?: (text: string) => Promise<boolean>; computerUse?: TaskComputerUse }) {
  const key = draftKey ?? task.path;
  const mine = useSelector(domains, (state) => state.quickReplies);
  const replies = next ? [next, ...mine.filter((text) => text !== next)] : mine;
  const draft = useSelector(ui, (state) => state.drafts[key] ?? '');
  const attached = useSelector(ui, (state) => state.attached[key] ?? NO_ATTACHED);
  const picker = useRef<HTMLInputElement>(null);
  const commands = useSlashCommands(task.path);
  const companion = task.orchestrator === '1';
  const machineMentions = useMachineMentions(companion ? task.root : '');
  // Its threads apart, what you write opens one: nothing waits for the main conversation's turn.
  const apart = useSelector(threadsApart, (state) => companion && !!state.by[task.path]);

  useEffect(() => {
    if (draftKey) return undefined;
    chatLast.set(task.path, messages[messages.length - 1]?.id ?? null);
    return () => void chatLast.delete(task.path);
  }, [task.path, messages, draftKey]);

  const send = async (text: string, fromField: boolean, later = false) => {
    const deliver = (message: string) => (own ? own(message) : later ? holdChat(task, message) : sendChat(task, message));
    if (!fromField) {
      if (!(await deliver(text)) && own && !ui.get().drafts[key]) setDraft(key, text);
      return;
    }
    await sendDraft(key, text, deliver);
  };
  const box = useRef<HTMLDivElement>(null);
  const chosen = useTaskModel(task, model);
  const canHold = working && (!!draft.trim() || attached.some((file) => file.state === 'ready')) && !draft.startsWith('!');
  const target = task.agent || task.pane;

  return (
    <div className="tk-compose" ref={box}>
    {computerUse?.machine ? <ComputerUseBar data={computerUse} onStop={() => void stopSession(task.path)} onResume={() => void resumeSession(task.path)} onSettings={openComputerUseSettings} /> : null}
    <ComposerField
      value={draft}
      onChange={(text) => setDraft(key, text)}
      onSend={(text, later) => void send(text, true, later)}
      placeholder={placeholder ?? placeholderOf(task.stage)}
      quick={working ? [] : replies.map((text) => ({ text, highlighted: text === next, title: text === next ? t('report.next_hint') : undefined }))}
      quickRoom={working && replies.length > 0}
      onQuick={(text) => void send(text, false)}
      canHold={canHold && !own && !apart}
      commands={commands}
      mentions={companion ? machineMentions : undefined}
      above={<ListenBar chat={task.path} />}
      after={<>{task.orchestrator === '1' && !own ? <><ReadAloud chat={task.path} /><FreshStart task={task} messages={messages} /></> : null}</>}
      stop={
        target && working && !attached.length ? (
          <Button className="stop" title={t('task.interrupt_title')} aria-label={t('task.interrupt')} onClick={() => void act('keys', [target, 'esc'], t('task.esc_sent'))}>
            <Glyph name="stop" />
          </Button>
        ) : null
      }
      onPaste={(event) => {
        const files = [...event.clipboardData.files];
        const text = files.length ? '' : event.clipboardData.getData('text/plain');
        if (!files.length && text.length < PASTE_AS_FILE) return;
        event.preventDefault();
        void attachFiles(key, files.length ? files : [pastedFile(text)], uploadFile);
      }}
      files={<AttachedFiles files={attached} onRemove={(id) => removeAttached(key, id)} />}
      before={
        <>
          <Button tone="ghost" type="button" className="attach" title={t('ask.attach')} aria-label={t('ask.attach')} onClick={() => picker.current?.click()}>
            <Glyph name="attach" />
          </Button>
          {companion ? null : (
            <span className="tk-chips">
              <TaskMachine task={task} />
              {agentKind && agentKind !== 'claude' && agentKind !== 'codex' ? null : <ModelChip codex={agentKind === 'codex'} task={task} model={chosen.model} effort={chosen.effort} composer={box} />}
            </span>
          )}
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              void attachFiles(key, [...(event.target.files ?? [])], uploadFile);
              event.target.value = '';
            }}
          />
        </>
      }
      labels={{
        options: t('task.options'), send: t('task.send'), sendLabel: t('task.send_label'), sendTitle: t('task.send_title'), sendIcon: <Glyph name="send" />,
        later: t('task.after_turn'), laterTitle: t('task.after_turn_title'), laterIcon: <Glyph name="later" />, commands: t('task.slash_commands'),
      }}
    />
    </div>
  );
}

// Whether the context stands beside the conversation (TaskContext.css, 1100 px): the task then has no bar, its actions in
// the context (TaskMenu, and its lead at the context's foot).
const BESIDE = window.matchMedia('(min-width: 1100px)');
function useBeside() {
  const [beside, setBeside] = useState(BESIDE.matches);
  useEffect(() => {
    const follow = () => setBeside(BESIDE.matches);
    BESIDE.addEventListener('change', follow);
    return () => BESIDE.removeEventListener('change', follow);
  }, []);
  return beside;
}

// The layout of an open task, wide (taskLayout.ts): the same from a task to the next while the cockpit is open. Escape goes
// back to 4/1 (a menu open closes first: it stops the key), an artifact card of the chat opens the panel wide on it.
let keptLayout: TaskLayout = ORIGIN_LAYOUT;
function useTaskLayout(beside: boolean): [TaskLayout, (event: LayoutEvent) => void] {
  const [layout, setLayout] = useState(keptLayout);
  const move = useCallback((event: LayoutEvent) => setLayout((current) => (keptLayout = nextLayout(current, event))), []);
  useEffect(() => {
    if (!beside || layout === ORIGIN_LAYOUT) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.more-wrap.open, .modal, dialog[open]')) return;
      move({ kind: 'escape' });
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [beside, layout, move]);
  return [beside ? layout : ORIGIN_LAYOUT, move];
}

// The step the agent is on, out of its steps (« étape 3/5 »): the header's chip in 5/0 and 0/5.
const stepOf = (activity: ReturnType<typeof useActivity>) => {
  const trail = activity?.trail;
  const at = trail ? track(trail, 0) : null;
  if (!at) return '';
  return at.total === null ? t('trail.step_n', { n: at.n }) : t('taskview.step', { n: at.n, total: at.total });
};

// The lead actions the delivery foot already has (Push, Open the PR): beside a delivery, the foot does not show them twice.
const DELIVERED = ['push', 'open-pr'];

function TaskDetail({ task }: { task: Task }) {
  const moves = useSelector(ui, (state) => state.moves);
  const awaited = useAwaitedAction(task);
  const beside = useBeside();
  const [layout, moveLayout] = useTaskLayout(beside);
  const [floatMin, setFloatMin] = useState(false);
  useEffect(() => setFloatMin(false), [layout]);
  const here = useSelector(domains, (state) => state.here);
  const repo = useSelector(domains, (state) => repoUrl(state.github, task.root));
  const bar = useRef<HTMLDivElement>(null);
  const room = useBarRoom(bar);
  const { workflows, loading: workflowsLoading } = useStartable(task.root, task.main === '1');
  const chat = useChat(task.path);
  // A companion's chat shows under each message of yours what it launched (#1745); a task's, nothing.
  const launched = useLaunchedSlot(task.orchestrator === '1' ? task.path : '', chat.messages);
  const activity = useActivity(task.path, task.main !== '1', [task.head, task.added, task.removed, task.ci, task.checks, task.agent_status, task.dirty, task.asks, task.stage, task.pr, trailSignature(chat.messages)].join('|'));
  const [preview, setPreview] = useState<PreviewItem | null>(null);
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  const jobList = useSelector(jobs, (state) => state.list);
  // The capture under way: its own job, not any job of the task.
  const captureJob = jobList.find((job) => job.verb === 'proof' && job.state === 'running' && taskKeys(task).includes(job.key)) ?? null;
  const computerUse = useTaskComputerUse(task.path, task.orchestrator === '1');
  const browserCallsSeen = useMemo(() => chat.messages.filter((message) => message.role === 'tool' && message.text.startsWith('mcp__omac-browser__')).length, [chat.messages]);
  const browser = useTaskBrowser(task.path, task.orchestrator === '1', browserCallsSeen);
  const front = useFront(task, here, frontEnvironment(task, jobList, act));
  const [browserOpen, setBrowserOpen] = useState(false);
  useEffect(() => setBrowserOpen(false), [task.path]);
  const previews = usePreviews(task.path, task.main !== '1', `${chat.reports}:${captureJob ? captureJob.id : ''}`);
  const testJob = jobList.find((job) => job.verb === 'test' && taskKeys(task).includes(job.key));
  const testInfo = useTestInfo(task.path, task.main !== '1', testJob ? `${testJob.id}:${testJob.state}` : '');
  const deliver = (action: DeliveryAction) => {
    if (action === 'push') void pushTask(task);
    else if (action === 'pr-create' || action === 'pr-update') void moveTask(task, 'ship');
    else if (action === 'test') void act('test', [task.path]);
  };
  const target = task.agent || task.pane;
  const starting = task.starting === '1';
  // Narrow, the context is not beside the chat: its button next to ⋯ opens it in a sheet, closed by its ×, a tap beside it,
  // Escape, or one of its links and actions.
  const [contextOpen, setContextOpen] = useState(false);
  useEffect(() => {
    if (!contextOpen) return;
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setContextOpen(false);
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [contextOpen]);
  // The agent's plans read in the Plan tab beside the conversation: a plan's line or « Show the whole plan » opens it, and a plan
  // that comes to wait on you picks it, shown at once wide, when the context is opened narrower.
  const plans = useMemo(() => chat.messages.filter((message) => message.plan), [chat.messages]);
  const toolCalls = useMemo(() => chat.messages.filter((message) => message.role === 'tool' && !message.plan), [chat.messages]);
  const planWaiting = waitingPlan(chat.messages);
  useEffect(() => {
    if (planWaiting) showContextTab('plan');
  }, [planWaiting]);
  const openPlan = () => {
    showContextTab('plan');
    setContextOpen(true);
  };
  const jumpTo = (id: string) => {
    setPanel('chat');
    setContextOpen(false);
    setJump({ id, n: Date.now() });
  };
  const capture = task.main === '1' ? undefined : {
    busy: !!captureJob, label: captureJob ? jobShort(captureJob) : '',
    onCapture: () => void act('proof', [task.path, 'capture']), onCancel: captureJob?.verb === 'proof' ? () => void cancelJob(captureJob) : undefined,
  };
  const contextToggle = <ContextToggle open={contextOpen} onOpen={() => setContextOpen(true)} />;
  const meta = (
    <>
      <span>{task.project}</span>
      {task.branch && task.main !== '1' ? <code>{task.branch}</code> : null}
      <span>{starting ? t('task.agent_starting') : task.agent ? chat.source || task.agent : t('task.no_agent')}</span>
      {moves[task.path] ? <span>{stageName(shownStage(task, moves))}</span> : null}
    </>
  );

  const [panel, setPanel] = useState<Panel>('chat');
  const [turnAt, setTurnAt] = useState(0);
  const [commitSha, setCommitSha] = useState('');
  const batchItems = useSelector(domains, (state) => itemsOf(state.batches ?? [], task));
  const turns = useTurns(task.path, useMemo(() => chat.messages.filter((message) => message.role === 'user' && !message.shell).length, [chat.messages]));
  const onTurn = useCallback<OnTurn>((kind, at, text) => {
    if (kind === 'diff') {
      setTurnAt(at);
      setPanel('turn');
    } else void restoreTurn(task, at, text);
  }, [task]);
  const turnFiles = showsTurnFiles(task);
  const openSub = useSelector(subagents, (state) => (state.open?.path === task.path ? state.open : null));
  useEffect(() => () => {
    if (subagents.get().open?.path === task.path) closeSubagent();
  }, [task.path]);
  // The agent's own status, pushed by the chat's stream as soon as it is written, says its turn is
  // over before the next agents pass does (its stream bridge writes it, packages/agents/lib/stream.ts).
  const live = chat.status;
  useEffect(() => {
    if (!live) return;
    liveStatuses.set({ ...liveStatuses.get(), [task.path]: live });
    return () => {
      const { [task.path]: _gone, ...rest } = liveStatuses.get();
      liveStatuses.set(rest);
    };
  }, [task.path, live]);
  useEffect(() => {
    if (target) look(task, live);
  }, [task.path, target, task.stage, task.agent_status, task.since, task.attention_ack, live?.value, live?.at]);
  const working = chatWorking(task, live);
  const liveBlocked = live?.value === 'blocked';
  // The head's pill follows the live status too, with the time it was written, through taskState as every screen: a live
  // blocked waits on you at once; the pass's blocked (a menu on the screen) is kept over a live working.
  const headState = taskState(task, { live, moves });
  // The report, read by the Core at once: when a report lands (`report` on the
  // chat's stream), when the agent's status moves.
  const reports = useReport(task.path, `${chat.reports}:${live?.value ?? ''}:${task.agent_status}:${task.stage}`);
  const asked = useFeedPoints().find((one) => one.path === task.path);
  const back = () => setPanel('chat');
  const sending = useSelector(ui, (state) => (state.pending[task.path] ?? []).some((message) => message.state !== 'lost' && message.state !== 'held'));
  useHeld(task);
  const answered = answeredSince(reports?.report ?? undefined, chat.messages);
  const report = working || sending || answered ? undefined : reports?.report ?? undefined;
  // The agent ended its turn on a call for help in its browser (omac report --browser).
  const browserCalls = !!report?.browser && !!report.question;
  const showBrowser = () => {
    if (beside) {
      showContextTab('browser');
      moveLayout({ kind: 'artifact' });
    } else if (!browserOpen) {
      setContextOpen(false);
      openBrowserLayer();
      setBrowserOpen(true);
    }
  };
  const takeBrowser = () => {
    followAgent(task.path, true);
    showBrowser();
  };
  const showSite = () => {
    showPage(task.path);
    showBrowser();
  };
  const suggested = working || sending || suggestionStale(chat.suggestion, chat.messages) ? '' : chat.suggestion?.text ?? '';
  const verdict = useSelector(domains, (state) => qaOf(state.qa, task.path));
  const pool = usePoolOptions(task);
  const qaSince = useSelector(domains, (state) => qaRunningSince(state.qaRunning, task.path));
  const qaPill = qaSince !== null ? (
    <Pill tone="accent" working className="tests-pill" title={`${t('qa.running')} ${t('qa.minutes', { minutes: Math.max(0, Math.floor((Date.now() / 1000 - qaSince) / 60)) })}`} onClick={() => setPanel('qa')}>
      {t('qa.pill')}
    </Pill>
  ) : verdict ? (
    <Pill tone={qaTone(verdict.route)} className="tests-pill" title={qaRouteName(verdict.route)} onClick={() => setPanel('qa')}>
      {t('qa.pill')}
    </Pill>
  ) : null;
  const openArtifact = (shown: ArtifactShown) => {
    chooseArtifact({ key: `kept:${shown.id}`, version: shown.version });
    showContextTab('artifacts');
    if (beside) moveLayout({ kind: 'artifact' });
    else setContextOpen(true);
  };
  const frontHere = task.front && task.front !== '-' && task.dev !== 'down' && openableHere(task.front, here) ? task.front : '';
  const demoFront = useMemo(() => ({ url: frontHere, start: showSite }), [frontHere, beside, browserOpen, task.path]);
  const actionProps: ActionsProps = { task, open: setPanel, onDiff: task.main === '1' ? undefined : () => { showContextTab('diff'); setContextOpen(true); }, onEnvironment: demoFront.start, source: chat.source, pool: pool && { ...pool, working: working || pool.working }, workflows };
  // Beside its context, the lead of the task's actions at the context's foot; beside a delivery, only one it has not
  // (DELIVERED); a merge is the button of the task's flow (TaskFlow) instead.
  const { lead } = useTaskActions(actionProps);
  const footLead = beside && lead && lead.key !== 'merge' && !(task.main !== '1' && DELIVERED.includes(lead.key)) ? leadButton(lead, 'ctx-foot-main') : null;
  const panels: Record<string, ReactNode> = {
    turn: <TurnDiffPanel task={task} at={turnAt} back={back} />,
    commit: <CommitDiffPanel task={task} sha={commitSha} back={back} />,
    logs: <LogsPanel task={task} back={back} />,
    qa: <QaPanel task={task} verdict={verdict} running={qaSince} back={back} />,
  };
  return (
    <ProjectIssueLinks root={task.root}>
      <ArtifactOpener.Provider value={openArtifact}>
      <DemoFront.Provider value={demoFront}>
      <div className={`task-view${floatMin ? ' min' : ''}`} data-lay={beside ? layout : undefined}>
      {beside ? (
        <TaskHead
          task={headState.task} state={headState} step={stepOf(activity)} layout={layout} onLayout={(one) => moveLayout({ kind: 'pick', layout: one })}
          onDiff={task.main === '1' ? undefined : () => { showContextTab('diff'); if (layout === '50') moveLayout({ kind: 'pick', layout: ORIGIN_LAYOUT }); }}
          front={task.front && task.front !== '-' ? <button type="button" className="tk-btn" disabled={!openableHere(task.front, here)} title={task.front} onClick={() => openUrl(task.front)}><Glyph name="external" />{task.dev === 'down' ? t('task.front_down') : t('task.front')}</button>
            : undeclaredFront(task) ? <button type="button" className="tk-btn" title={t('ctx.env_undeclared_note')} onClick={demoFront.start}><Glyph name="env" />{t('task.front_undeclared')}</button> : null}
          more={<TaskMenu {...actionProps} />}
        />
      ) : null}
      <div className="task-split">
      <div className={`task-main${beside ? ' bare' : ''}`}>
        <ThreadSky on={working && panel === 'chat' && !openSub} />
      {beside && layout === '05' ? (
        <header className="tk-float-bar">
          <ProjectIcon name={task.project} size={18} labelled />
          <b>{task.issue && task.issue !== '-' ? `#${task.issue}` : task.project}</b>
          {working ? <span className="dot accent pulse" /> : null}
          <span className="spacer" />
          <button type="button" className="pico2" title={t('taskview.reduce')} aria-label={t('taskview.reduce')} onClick={() => setFloatMin(true)}><Glyph name="collapse" /></button>
          <button type="button" className="pico2" title={`${t('taskview.dock')} · 1 / 4`} aria-label={t('taskview.dock')} onClick={() => moveLayout({ kind: 'dock' })}><Glyph name="expand" /></button>
        </header>
      ) : null}
      {/* Wide, one line: the title, its state, then the actions that fit; the others go to ⋯ (Actions). Beside its context, none. */}
      {beside ? null : (
        <div className="task-bar" ref={bar}>
          <PanelToggle />
          <Head task={headState.task} state={headState} meta={meta} tests={qaPill} context={contextToggle} />
          <Actions {...actionProps} room={room} context={contextToggle} />
        </div>
      )}
      {openSub ? (
        <div className="scroll subagent-scroll" id="conversation">
          <SubagentView key={openSub.id ?? openSub.call} open={openSub} agentName={chat.source || task.agent} lang={language()} back={closeSubagent} />
        </div>
      ) : panel === 'chat' ? (
        <Conversation exchanges={task.orchestrator === '1' ? launched : undefined} jump={jump} path={task.path} chat={chat} previews={previews} onPlan={openPlan} lang={language()} working={working} starting={starting} onSend={(text) => sendChat(task, text)} onCancelHeld={(message) => void cancelHeld(task.path, message)} turns={turnFiles ? turns : undefined} onTurn={turnFiles ? onTurn : undefined} trail={task.main !== '1' && activity?.trail.steps.length ? <AgentTrail activity={activity} onStep={jumpTo} /> : null} lead={task.mode === 'free' || (task.main === '1' && task.orchestrator !== '1') ? undefined : (message) => <TaskBrief text={message.text} subject={briefSubject(task)} />} />
      ) : (
        <div className="scroll panel-view pane-scroll" id="conversation">
          {panels[panel]}
        </div>
      )}
      <ChatDock>
      {!openSub && panel === 'chat' ? <BatchList task={task} items={batchItems} onCommit={(sha) => { setCommitSha(sha); setPanel('commit'); }} /> : null}
      {!openSub && panel === 'chat' && (report?.question || report?.secrets?.length || (report?.undelivered && report.reason)) && task.agent_status !== 'blocked' ? <Said task={task} report={report} point={asked && (!report.question || sameAsk(asked.text, report.question)) ? asked : undefined} browser={report.browser ? { open: browser?.linked === true && browser.state.live === 'open', mine: browser?.state.who === 'user', take: takeBrowser } : undefined} /> : null}
      {!openSub && panel === 'chat' && (task.stage === 'toi' || liveBlocked) && target ? <AskMenu task={task} target={target} point={asked} live={liveBlocked} liveAt={liveBlocked ? live?.at : undefined} plan={pendingPlan(chat.messages)} unreadable={!!unreadablePlan(chat.messages)} onShowPlan={openPlan} onOpenSession={() => jumpTo(unreadablePlan(chat.messages))} /> : null}
      {task.kept ? <KeptLine task={task} /> : null}
      {beside && layout !== '50' ? null : <PushFailed task={task} />}
      {!beside && !openSub && panel === 'chat' && (browser || front.state.kind === 'live') ? <BrowserLine known={browser} stopped={front.there && ['launch', 'error'].includes(front.state.kind)} calls={browserCalls} working={task.agent_status === 'working'} onOpen={showBrowser} /> : null}
      {openSub || panel !== 'chat' ? null : <Composer task={task} messages={chat.messages} next={report?.next || suggested} working={working && !starting} model={chat.model} agentKind={chat.source} computerUse={computerUse} />}
      </ChatDock>
      </div>
      {browserOpen ? <BrowserLayer key={task.path} task={task} here={here} front={front} known={browser} calls={browserCalls} onClose={() => setBrowserOpen(false)} /> : null}
      {contextOpen ? <div className="ctx-scrim" onClick={() => setContextOpen(false)} /> : null}
      <TaskContext computerUse={computerUse} browser={browser} browserCalls={browserCalls} onBrowser={showBrowser} front={front} layout={beside ? layout : undefined} model={chat.model} watch={beside && task.main !== '1' ? taskWatch(task, given(task.title) ?? task.path.split('/').pop() ?? '') : undefined} primary={footLead} onMerge={lead?.key === 'merge' ? () => mergeTask(task) : undefined} activity={activity} plans={plans} toolCalls={toolCalls} toolsLive={working} planWaiting={!!planWaiting} open={contextOpen} onClose={() => setContextOpen(false)} task={task} here={here} repoUrl={repo} pool={pool} onAccount={(id) => void switchAccount(task, pool, id)} workflows={workflows} workflowsLoading={workflowsLoading} onWorkflow={(file) => openWorkflows(task.root, file)} delivery={task.main === '1' ? undefined : { busy: awaited.busy, busyLabel: awaited.label, test: testInfo, onAction: deliver, onCommit: (message) => void commitTask(task, message) }} onStep={jumpTo} onResume={(text) => void act('feedback', [task.path, text], t('trail.resume_sent'))} capture={capture} previews={previews} onPreview={setPreview} onIssue={task.issue && task.issue !== '-' ? () => openIssue(task.root, task.issue) : undefined} />
      {beside && layout === '05' && floatMin ? (
        <button type="button" className="tk-pill" onClick={() => setFloatMin(false)}>
          <ProjectIcon name={task.project} size={18} labelled />
          {t('taskview.chat_pill', { n: task.issue && task.issue !== '-' ? `#${task.issue}` : task.project })}
        </button>
      ) : null}
      {preview && previews ? <PreviewDialog path={task.path} previews={previews} item={preview} onClose={() => setPreview(null)} /> : null}
      </div>
      </div>
      </DemoFront.Provider>
      </ArtifactOpener.Provider>
    </ProjectIssueLinks>
  );
}

function ItemDetail({ item }: { item: Item }) {
  const reviews = useSelector(domains, (state) => state.reviews);
  const backlog = useSelector(domains, (state) => state.backlog);
  if (item.kind === 'group') return <GroupDetail />;
  if (item.kind === 'loop') return <LoopDetail />;
  if (item.kind === 'new') return <IssuePanel key="new" issue={null} />;
  if (item.kind === 'agent' && item.id === 'new') return <NewAgent />;
  // From a project's home: its project fixed, only the metier and the account to pick.
  if (item.kind === 'agent' && item.id.startsWith('new@')) return <NewAgent key={item.id} fixed={item.id.slice('new@'.length)} />;
  const review = item.kind === 'review' ? reviews.find((known) => itemId(known) === item.id) : null;
  if (review) return <ReviewDetail key={item.id} review={review} />;
  const issue = item.kind === 'issue' ? backlog.find((known) => itemId(known) === item.id) : null;
  if (issue) return <IssuePanel key={item.id} issue={issue} />;
  if (SETTINGS_KINDS.includes(item.kind)) return <SettingsDetail item={item} />;
  return <div className="placeholder">{t('detail.pick')}</div>;
}

// The Settings' pages are rarely open and weigh on the page's first load: fetched the first time one opens.
const SettingsPages = lazy(() => import('@omac/cockpit/web/Settings.tsx').then((loaded) => ({ default: loaded.SettingsDetail })));

function SettingsDetail({ item }: { item: Item }) {
  return (
    <Suspense fallback={<Loader label={t('loader.settings')} />}>
      <SettingsPages item={item} />
    </Suspense>
  );
}

export function Detail() {
  const selected = useShown().task;
  const item = useShown().item;
  const view = useShown().view;
  const shownNow = useShown();
  const tasks = useSelector(domains, (state) => state.tasks);
  const pushing = useSelector(ui, (state) => state.pushing);
  const found = tasks.find((known) => known.path === selected);
  const committing = useSelector(ui, (state) => state.committing);
  const task = found ? shownTask(found, pushing, committing) : found;
  // The merged task open here was cleaned up (#2046): its recap takes its place.
  const last = useRef<Task | undefined>(undefined);
  if (found) last.current = found;
  const gone = !found && tasks.length > 0 && last.current?.path === selected ? last.current : undefined;
  useEffect(() => {
    const number = gone && (given(gone.issue) || /\/pull\/(\d+)/.exec(gone.pr_url)?.[1]);
    if (gone && number && given(gone.after_merge)) openRecap(gone.root, number, 'replace');
  }, [gone?.path]);
  // A companion lives on its project's home page (#1736): whatever opened its task goes there instead.
  const home = companionHome(selected, tasks);
  useEffect(() => {
    if (home) go(home, 'replace');
  }, [home?.item?.id]);
  useTick(30000);
  useEffect(() => {
    const closeSheet = () => document.body.classList.remove('sheet');
    document.addEventListener('click', closeSheet);
    return () => document.removeEventListener('click', closeSheet);
  }, []);
  // Wide, the project of what is open keeps its home page mounted (#2010): its panel stays beside a task of it, and back on
  // its page the chat, the draft and the place you read are there.
  const wide = useWide();
  const panel = panelOf(shownNow, EXTENSION.projectOf);
  const project = item?.kind === 'home' ? item.id : wide && panel?.kind === 'project' && !home ? panel.project : '';
  const onHome = item?.kind === 'home';
  return (
    <>
      {project ? <ProjectHomeItem key={project} name={project} away={!onHome} /> : null}
      {onHome ? null : <ErrorBoundary key={selected || (item ? itemText(item) : '')}><DetailOf item={item} view={view} selected={selected} task={task} home={!!home} /></ErrorBoundary>}
    </>
  );
}

function DetailOf({ item, view, selected, task, home }: { item: Item | null; view: string; selected: string; task: Task | undefined; home: boolean }) {
  if (item) return <ItemDetail item={item} />;
  if (view === 'settings' && !selected) return <SettingsDetail item={{ kind: 'omac', id: 'toi' }} />;
  // The Agents with nothing open: an agent to start.
  if (view === 'agents' && !selected) return <NewAgent />;
  if (!task) return <div className="placeholder">{view === 'inbox' ? t('detail.no_agent_waiting') : t('detail.pick')}</div>;
  if (home) return <Loader label={t('home.loading')} />;
  return <TaskDetail key={task.path} task={task} />;
}
