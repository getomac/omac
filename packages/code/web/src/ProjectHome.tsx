// A project's home page (#1691), in the Agents view's detail at /agents?item=home:LABEL (#1696; /project/LABEL leads
// there): one of the companion's threads at its centre, and beside it, at a glance, what waits on a decision (a deck,
// decided in place and never in the chat; #1743: a deck of cards), the alerts, the latest results and the artifacts. Wide
// (#2010), its threads, its tasks and its pages are listed in the panel beside the rail (ProjectPanel.tsx), its bar says
// where you are, and « Decisions » (&tab=decisions) gives that column the whole page. Its pages show
// the files, the repos (their workflows, .env files, dev environment), the routines and the settings, whole and in place
// (#1752: one page of sections, &tab=SECTION in the address; /project/LABEL?tab=… leads there). The artifacts of the project and of its repos (#1728) close the rail
// in a block that scrolls in itself, and fill their own tab. It is the companion's only place (#1736): under 900 px (a
// phone) the list of threads fills the page, the pages are behind ☰, and the column, the tasks in it, is the Project tab. ProjectHomeView is the pure view (the demo's),
// ProjectHome its wiring.

import { createPortal } from 'react-dom';
import { type ReactNode, type Ref, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, session, toast } from '@omac/cockpit/web/api.ts';
import { type Artifact, ArtifactOpener, type ArtifactRemover, type ArtifactShown, type ArtifactSource, chooseArtifact } from '@omac/cockpit/web/Artifacts.tsx';
import { confirmed } from '@omac/cockpit/web/Ask.tsx';
import { aboutDemo } from '@omac/cockpit/web/demo.ts';
import type { BotState } from '@omac/cockpit/web/BotAvatar.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Conversation, useChat } from '@omac/cockpit/web/Chat.tsx';
import { domains, link } from '@omac/cockpit/web/data.ts';
import { togglePin, usePinnedNames } from '@omac/cockpit/web/pins.ts';
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import { deckOrder, isBack } from '@omac/cockpit/web/decisionDeck.ts';
import { useAwayCards, useCardStore } from '@omac/cockpit/web/cardStore.tsx';
import { CardRun, DecisionList, DecisionsEmpty, pointItem, proposalItem } from '@omac/cockpit/web/DecisionList.tsx';
import type { DecisionBody } from '@omac/cockpit/web/DecisionPoints.tsx';
import { EmptyState } from '@omac/cockpit/web/EmptyState.tsx';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { companionAsleepSince, runningFor } from '@omac/cockpit/web/model.ts';
import { ReadAloud } from '@omac/cockpit/web/listen/Listen.tsx';
import { Loader } from '@omac/cockpit/web/Loader.tsx';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { ChatSkeleton } from '@omac/cockpit/web/Skeleton.tsx';
import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import { botState, isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import { type AgentProposal, coreProposals, type ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import { routineHandlers, useRoutineSecrets, type RoutineHandlers, type RoutineProject, type RoutineSecrets } from '@omac/cockpit/web/Routines.tsx';
import type { Routine } from '@omac/cockpit/web/routines.ts';
import { Skeleton } from '@omac/cockpit/web/Skeleton.tsx';
import { loadSettings, settings, settingCall, type Project } from '@omac/cockpit/web/settings.ts';
import { projectNamed } from '@omac/cockpit/web/route.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { type TodoRead, coreTodo, openTodoCard, putOffPoint, putOffProposal, useDecidePoint, useFeedPoints } from '@omac/cockpit/web/Todo.tsx';
import { offFeed } from '@omac/cockpit/web/todo.ts';
import type { ChecklistLine, Task, WatchInfo } from '@omac/cockpit/web/types.ts';
import { go, shown, useShown } from '@omac/cockpit/web/address.ts';
import { NEW_THREAD, panelOf } from '@omac/cockpit/web/route.ts';
import { leaveFor, openProject, selectItem, ui } from '@omac/cockpit/web/ui.ts';
import { chatWorking, taskState, type TaskState } from '@omac/cockpit/web/taskState.ts';
import { Composer, FreshStart, cancelHeld } from './Detail.tsx';
import { sendChat } from './chatSend.ts';
import { type BubbleStatus, bubbleStatus, homeDecisions, inBackground, homeItem, homeWatches } from './companionBubble.ts';
import { EXTENSION } from '@omac/cockpit/web/extend.tsx';
import { alertView, type AlertView } from './homeAlerts.ts';
import { removeWatch } from './Watches.tsx';
import { ProjectDetail, RepoAdder, removeRepo } from './Projects.tsx';
import { artifactAuthor } from './projectArtifacts.ts';
import { ArtifactThumb, ArtifactsPage, PageSlot, ReposPage, RoutinesPage, type RepoActions } from './ProjectTabs.tsx';
import { type ChecklistData, ChecklistPage, ChecklistPart, openCount } from './Checklist.tsx';
import { checklistOps } from './checklist.ts';
import { ProjectFilesView, projectFileOps, type FileOps } from './ProjectFiles.tsx';
import { type HomeTab, homeTab, sectionOf } from './homeTab.ts';
import { projectGroups, type ProjectRepo } from './projectGroups.ts';
import { prNumberOf, showsFlow, taskFlow, type FlowState, type FlowStepId } from './taskFlow.ts';
import { stepOf, under } from '@omac/code/threadOrder.ts';
import { latestThread } from '@omac/code/threadReplies.ts';
import { type Exchange, renameThread, useExchanges } from './Launched.tsx';
import { ProjectPanel } from './ProjectPanel.tsx';
import { ThreadName } from './ThreadName.tsx';
import { ThreadTree, ThreadTreeSkeleton } from './ThreadTree.tsx';
import { NO_FILTER, towerUi } from './AgentsTower.tsx';
import { GiveMenu, GiveTasks, type Give } from './GiveMenu.tsx';
import { giveOf } from './giveTask.ts';
import { MoveThreads, moveThread, orderOf, type MoveThread } from './threadMove.ts';
import { keepShown, lastShown, readThreadsAgain, threadsApart, threadsBorn, threadsRead } from './threadReads.ts';
import { type ApartTask, type Chosen, keyOf, openedThread, shownThread, tasksByThread, threadAt, threadGone, threadTasks } from './threadTree.ts';
import { ThreadMenu, ThreadPill, ThreadSwitch, type ThreadView } from './ThreadBar.tsx';
import { ThreadAside, ThreadTasksView, type ThreadWork } from './ThreadTasks.tsx';
import { TaskBrief, briefSubject } from './TaskBrief.tsx';
import { companionName, composerText, inboxRows, inboxSending, PendingThread, replyCount, ThreadInbox, useThreadView, withoutBriefs } from './Threads.tsx';
import { ChatDock, type Message } from '@omac/cockpit/web/conversation/index.ts';
import { agentTime } from './Agents.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import { ProofCard, useProofs, type ProjectProof } from './EnvironmentProof.tsx';
import './ProjectHome.css';

export type ActivityItem = {
  key: string; at: number; kind: 'task' | 'commit' | 'decision' | 'routine'; text: string; detail?: string; tone?: 'refused' | 'failed'; onOpen?: () => void;
};
export type HomeRepo = { repo: ProjectRepo; base: string; tasks: number; prs: number; url: string };
// BACKGROUND: available while work it launched runs in the background (#1863).
export type CompanionData = { path: string; state: BotState; status: BubbleStatus; last: string; background?: boolean } | null;
// The project's artifacts (null while they load), who made each one (author: '' for the companion), and the copy of a
// version into the folder (only a project folder is written: none for a repo).
export type HomeArtifacts = { list: Artifact[] | null; author: (artifact: Artifact) => string; copy?: (artifact: Artifact, version: number) => Promise<string | null>; source?: ArtifactSource; remover?: ArtifactRemover };

const STEP_NAMES: Record<FlowStepId, () => string> = {
  issue: () => t('flow.step_issue'), branch: () => t('flow.step_branch'), pr: () => t('flow.step_pr'), review: () => t('flow.step_review'), merge: () => t('flow.step_merge'),
};
const STEP_STATES: Record<FlowState, () => string> = {
  done: () => t('home.flow.done'), now: () => t('home.flow.now'), wait: () => t('home.flow.wait'), bad: () => t('home.flow.bad'), todo: () => t('home.flow.todo'),
};
const DECISION_WORDS: Record<string, () => string> = {
  accepted: () => t('home.decision.accepted'), modified: () => t('home.decision.modified'), refused: () => t('home.decision.refused'),
  done: () => t('home.decision.done'), failed: () => t('home.decision.failed'), replaced: () => t('home.decision.replaced'),
};
const RESULT_ICONS: Record<ActivityItem['kind'], IconName> = { task: 'check', commit: 'commit', decision: 'decision', routine: 'later' };
const RESULTS_SHOWN = 4;

const known = (value: string | undefined) => (value && value !== '-' ? value : '');

const PAGE_NAMES: Record<Exclude<HomeTab, 'home' | 'project'>, () => string> = {
  decisions: () => t('home.decisions'), checklist: () => t('checklist.title'), artifacts: () => t('home.artifacts'), files: () => t('home.files'), repos: () => t('home.repos'), routines: () => t('home.routines'), settings: () => t('home.settings'),
};

// The thread the page shows, with its bar (#2033): its tasks sorted for the switch, the view chosen and how to change it,
// whether its title is a field (RENAMING).
type ShownThread = { thread: NonNullable<HomeData['thread']>; work: ThreadWork; view: ThreadView; onView: (view: ThreadView) => void; renaming: boolean; onRenaming: (on: boolean) => void };
const hasTasks = ({ work }: ShownThread) => work.open.length + work.over.length > 0;
const ViewSwitch = ({ shown }: { shown: ShownThread }) => <ThreadSwitch value={shown.view} count={shown.work.open.length} onChange={shown.onView} />;

// STILL: a phone's, renamed from the menu alone.
const ThreadTitle = ({ shown: { thread, renaming, onRenaming }, still }: { shown: ShownThread; still?: boolean }) =>
  <ThreadName key={thread.id} title={thread.title ?? t('thread.panel')} named={!!thread.named} still={still} editing={renaming} onEditing={onRenaming} onRename={thread.title ? thread.rename : undefined} />;

function ThreadTools({ data, shown: { thread, onRenaming } }: { data: HomeData; shown: ShownThread }) {
  return (
    <div className="thb-tools">
      <ThreadPill exchange={thread.exchange} busy={!!thread.busy} />
      {data.companion ? <ReadAloud chat={data.companion.path} icon /> : null}
      <ThreadMenu path={data.companion?.path ?? ''} id={thread.id ?? ''} exchange={thread.exchange} messages={thread.messages ?? 1} openedAt={thread.openedAt} onRename={thread.title && thread.rename ? () => onRenaming(true) : undefined} onMove={thread.move} fresh={data.freshItem} />
    </div>
  );
}

// Wide, the page's bar (#2010): the project, which leads back to its threads, then where you are in it; at its end the
// thread open, its switch, its state and its actions (#2033), else the companion, its state and a fresh start, its ring
// telling how full its context is; then what the page offers to do (SLOT, PageActions).
// A thread's title is renamed in place (#2034).
function PageBar({ data, tab, shown, slot }: { data: HomeData; tab: HomeTab; shown: ShownThread | null; slot?: Ref<HTMLSpanElement> }) {
  const { companion } = data;
  const here = tab === 'home' || tab === 'project' ? (data.composing ? t('panel.new_thread') : t('panel.threads')) : PAGE_NAMES[tab]();
  return (
    <header className={`view-bar home-bar${shown ? ' threaded' : ''}`}>
      <PanelToggle />
      <button type="button" className="home-crumb" title={t('home.badge', { name: data.name })} onClick={() => data.onTab('')}>{data.name}</button>
      <span className="home-crumb-sep" aria-hidden="true">/</span>
      {shown?.thread.title && !data.composing ? <ThreadTitle shown={shown} /> : <h1 title={here}>{here}</h1>}
      <span className="home-bar-fill" />
      {shown && hasTasks(shown) ? <ViewSwitch shown={shown} /> : null}
      {shown ? <ThreadTools data={data} shown={shown} /> : null}
      {companion && !shown ? <CompanionNow companion={companion} name={data.name} /> : null}
      {companion && !shown && data.fresh ? <span className="thi-tools">{data.fresh}</span> : null}
      <span className="home-bar-acts" ref={slot} />
    </header>
  );
}

// A phone's header: the project's badge, its tile in its colour and its name, which leads back home; its sections behind a
// burger, the chat and the column among them, Chat and Project, its badge the decisions that wait on you (#1736). On the threads'
// list, the companion's state under the name and its fresh start, no second bar for them. A thread
// open takes the badge's place: back to the list, its title, its state and its actions (#2033).
function HomeBar({ data, tab, narrow, slot, onTab, shown }: { data: HomeData; tab: HomeTab; narrow: boolean; slot?: Ref<HTMLSpanElement>; onTab: (tab: HomeTab) => void; shown: ShownThread | null }) {
  const decisions = data.decisions.points.length + data.decisions.proposals.length;
  const tabs: { value: HomeTab; label: ReactNode; count?: number }[] = [
    { value: 'home', label: t('home.tab.chat') },
    { value: 'project', label: <>{t('home.tab.project')}{decisions ? <span className="home-count warn" aria-label={tn('home.decisions.waiting', decisions)}>{decisions}</span> : null}</> },
    ...(data.checklist ? [{ value: 'checklist' as const, label: t('checklist.title'), count: openCount(data.checklist.lines) || undefined }] : []),
    { value: 'artifacts', label: t('home.artifacts'), count: data.artifacts.list?.length || undefined },
    { value: 'files', label: t('home.files') },
    { value: 'repos', label: t('home.repos'), count: data.repos.length || undefined },
    { value: 'routines', label: t('home.routines'), count: data.routines?.length || undefined },
    { value: 'settings', label: t('home.settings') },
  ];
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const thread = narrow && !!shown;
  const here = tabs.find((one) => one.value === tab);
  const onList = tab === 'home' && !!data.companion;
  // A swipe to the left opens the sections as the burger does, the page following the finger (not over the drawer, an
  // open thread, a field or a row still scrolling to the right); let go short of a third of the way, it slides back.
  useEffect(() => {
    if (!narrow || menu || thread) return;
    const pages = () => [document.getElementById('main'), document.getElementById('phone-tabs')].filter((one): one is HTMLElement => !!one);
    const reach = () => Math.min(320, window.innerWidth * 0.84);
    let swipe: { x: number; y: number; at: number; dx: number; drag: boolean | null } | null = null;
    const start = (event: TouchEvent) => {
      swipe = null;
      if (event.touches.length !== 1 || document.body.classList.contains('nav-open')) return;
      const target = event.target as Element;
      if (target.closest('textarea, input, select, .screen-term')) return;
      for (let one: Element | null = target; one && one !== document.body; one = one.parentElement) {
        if (one.scrollWidth > one.clientWidth + 1 && one.scrollLeft + one.clientWidth < one.scrollWidth - 1) return;
      }
      swipe = { x: event.touches[0].clientX, y: event.touches[0].clientY, at: Date.now(), dx: 0, drag: null };
    };
    const move = (event: TouchEvent) => {
      if (!swipe || swipe.drag === false) return;
      const dx = event.touches[0].clientX - swipe.x;
      const dy = event.touches[0].clientY - swipe.y;
      if (swipe.drag === null) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        swipe.drag = dx < 0 && -dx > Math.abs(dy) * 1.5;
        if (!swipe.drag) return;
      }
      event.preventDefault();
      swipe.dx = Math.min(reach(), Math.max(0, -dx));
      for (const one of pages()) {
        one.style.transition = 'none';
        one.style.transform = `translateX(${-swipe.dx}px)`;
      }
    };
    const end = () => {
      const now = swipe;
      swipe = null;
      if (!now?.drag) return;
      const speed = now.dx / Math.max(1, Date.now() - now.at);
      const open = now.dx > reach() / 3 || (speed > 0.5 && now.dx > 40);
      if (open) document.body.classList.add('home-menu-open');
      for (const one of pages()) one.removeAttribute('style');
      if (open) setMenu(true);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
    };
  }, [narrow, menu, thread]);
  // A phone: no row of tabs, the section open named beside the project, a burger opening them all from the right.
  if (!narrow) return <PageBar data={data} tab={tab} shown={shown} slot={slot} />;
  return (
    <header className="view-bar home-bar narrow">
      {shown ? (
        <>
          <button type="button" className="home-back" title={t('thread.back_to_chat')} aria-label={t('thread.back_to_chat')} onClick={shown.thread.close}><Glyph name="back" /></button>
          <ThreadTitle shown={shown} still />
          <ThreadTools data={data} shown={shown} />
        </>
      ) : (
        <>
          <button type="button" className="home-badge" aria-current={tab === 'home' ? 'page' : undefined} title={t('home.badge', { name: data.name })} onClick={() => onTab('home')}>
            <ProjectIcon name={data.name} size={22} />
            <span className="home-badge-who">
              <h1>{data.name}</h1>
              {onList ? <CompanionNow companion={data.companion!} name={data.name} /> : null}
            </span>
            {tab !== 'home' && here ? <small>{here.label}</small> : null}
          </button>
          <span className="home-bar-fill" />
          {onList && data.fresh ? <span className="thi-tools">{data.fresh}</span> : null}
          <HomePin name={data.name} />
        </>
      )}
      <button type="button" className="home-burger" aria-expanded={menu} aria-label={t('home.sections')} title={t('home.sections')} onClick={() => setMenu(true)}>
        <Glyph name="menu" />
        {decisions ? <span className="dot warn" /> : null}
      </button>
      <HomeMenu open={menu} tabs={tabs} tab={tab} onTab={onTab} onClose={closeMenu} />
    </header>
  );
}

// The project pinned in the rail, or not (#1934): its pin beside its name, pressed when pinned.
export function HomePin({ name, className = 'home-pin' }: { name: string; className?: string }) {
  const pinned = usePinnedNames().includes(name);
  const label = pinned ? t('rail.unpin') : t('rail.pin');
  return (
    <button type="button" className={`${className}${pinned ? ' on' : ''}`} aria-pressed={pinned} aria-label={label} title={label} onClick={() => void togglePin(name)}>
      <Glyph name="pin" />
    </button>
  );
}

// A phone's sections (#1756): a panel under the page at the right, the page sliding left to show it (as the drawer at the
// left, SideNav.css), one row per section with its count, the one open lit; a section picked, the page, Escape or ×
// close it, the page sliding back over it. Always there, under the page, so a swipe uncovers it; it lives in #app, whose
// fixed position on a phone stacks its own layers: from <body> it would lie over the whole app, page included.
function HomeMenu({ open: shown, tabs, tab, onTab, onClose: leave }: { open: boolean; tabs: { value: HomeTab; label: ReactNode; count?: number }[]; tab: HomeTab; onTab: (tab: HomeTab) => void; onClose: () => void }) {
  useEffect(() => {
    if (!shown) return;
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && leave();
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
    };
  }, [shown, leave]);
  useEffect(() => {
    document.body.classList.toggle('home-menu-open', shown);
  }, [shown]);
  useEffect(() => () => document.body.classList.remove('home-menu-open'), []);
  // No veil: the page lies over the menu, slid aside. A tap on what shows of it closes the menu, and a swipe to the right
  // brings it back as the drawer's does (navSwipe.ts), the page following the finger; let go past a third of the way (or
  // flicked) it closes, else it settles open again.
  useEffect(() => {
    if (!shown) return;
    const pages = () => [document.getElementById('main'), document.getElementById('phone-tabs')].filter((one): one is HTMLElement => !!one);
    const width = () => document.querySelector<HTMLElement>('.home-menu-panel')?.offsetWidth ?? 1;
    let swipe: { x: number; y: number; at: number; dx: number; drag: boolean | null } | null = null;
    const tap = (event: MouseEvent) => {
      if (!pages().some((one) => one.contains(event.target as Node))) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      swipe = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY, at: Date.now(), dx: 0, drag: null } : null;
    };
    const move = (event: TouchEvent) => {
      if (!swipe || swipe.drag === false) return;
      const dx = event.touches[0].clientX - swipe.x;
      const dy = event.touches[0].clientY - swipe.y;
      if (swipe.drag === null) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        swipe.drag = dx > 0 && dx > Math.abs(dy) * 1.5;
        if (!swipe.drag) return;
      }
      event.preventDefault();
      swipe.dx = Math.max(0, dx);
      for (const one of pages()) {
        one.style.transition = 'none';
        one.style.transform = `translateX(${Math.min(0, swipe.dx - width())}px)`;
      }
    };
    const end = () => {
      const now = swipe;
      swipe = null;
      if (!now?.drag) return;
      const speed = now.dx / Math.max(1, Date.now() - now.at);
      for (const one of pages()) one.removeAttribute('style');
      if (now.dx > width() / 3 || (speed > 0.5 && now.dx > 40)) leave();
    };
    document.addEventListener('click', tap, true);
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
    return () => {
      document.removeEventListener('click', tap, true);
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
      for (const one of pages()) one.removeAttribute('style');
    };
  }, [shown, leave]);
  return createPortal(
    <div className={`home-menu${shown ? ' in' : ''}`}>
      <nav className="home-menu-panel" aria-label={t('home.sections')} aria-hidden={!shown} inert={!shown}>
        <header>
          <b>{t('home.sections')}</b>
          <button type="button" className="home-back" aria-label={t('nav.close')} title={t('nav.close')} onClick={leave}><Glyph name="close" /></button>
        </header>
        {tabs.map((one) => (
          <button key={one.value} type="button" className={`home-menu-row${one.value === tab ? ' on' : ''}`} aria-current={one.value === tab ? 'page' : undefined} onClick={() => { onTab(one.value); leave(); }}>
            <span>{one.label}</span>
            {one.count ? <span className="home-menu-n">{one.count}</span> : null}
          </button>
        ))}
      </nav>
    </div>,
    document.getElementById('app') ?? document.body,
  );
}

// The companion's chat, the full screen's own conversation and field.
// A phone: its threads as a list (ThreadInbox, redesign v47), the conversation kept mounted behind it (it draws the thread
// open over the page). Wide, the list is the panel's (#2010): the thread open fills the centre (.home-thread), and this
// column only shows to write a new one, or while the threads load.
const BOT_TONES: Record<string, string> = { working: 'accent', waiting: 'warn', available: 'good', paused: '' };
const BOT_WORDS: Record<string, () => string> = { working: () => t('side.agent.working'), waiting: () => t('side.agent.waiting'), available: () => t('side.agent.available'), paused: () => t('side.agent.paused') };
function CompanionNow({ companion, name }: { companion: NonNullable<CompanionData>; name: string }) {
  return <span className="thi-now" title={companionName(name)}><span className={`dot ${BOT_TONES[companion.state]}${companion.state === 'working' ? ' pulse' : ''}`} /><span>{companion.background ? t('side.agent.available_background') : BOT_WORDS[companion.state]?.()}</span></span>;
}

function ChatColumn({ data, narrow }: { data: HomeData; narrow: boolean }) {
  const listed = narrow && !!data.inbox;
  const composing = !narrow && !!data.composing;
  const column = useRef<HTMLElement>(null);
  useEffect(() => {
    if (composing && !data.thread?.away) column.current?.querySelector<HTMLTextAreaElement>('.home-compose textarea')?.focus({ preventScroll: true });
  }, [composing, data.thread?.away]);
  return (
    <section ref={column} className={`home-chat${listed ? ' listed' : ''}${composing ? ' composing' : ''}`} aria-label={t('home.companion.of', { name: data.name })}>
      {data.companion ? (
        <>
          {listed ? data.inbox : null}
          {composing ? (
            <div className="home-new">
              {data.composing!.sent ?? <><b>{t('panel.new_thread')}</b><p>{t('panel.new_thread_hint')}</p></>}
            </div>
          ) : null}
          {data.chat}
          <ChatDock className="home-compose">{data.composer}</ChatDock>
        </>
      ) : <EmptyState icon="chat" text={t('home.companion.none')} action={<Button tone="primary" onClick={data.onStart}>{t('home.companion.start')}</Button>} />}
    </section>
  );
}

// A section of the rail: its title, a count, and a link on the right (« Tout traiter → », « Tableau → »…), or, for the
// decisions, what goes on in the projects RUN.
function RailPart({ id, title, count, warn = false, link, run, children }: { id: string; title: string; count?: number; warn?: boolean; link?: { label: string; onClick: () => void }; run?: string[]; children: ReactNode }) {
  const more = link ? <button type="button" className="home-link" onClick={link.onClick}>{link.label}<Glyph name="send" /></button> : null;
  return (
    <section className={`home-part home-part-${id}`} aria-labelledby={`home-${id}-title`}>
      <header className="home-sect-head">
        <h2 id={`home-${id}-title`}>{title}</h2>
        {count ? <span className={`home-count${warn ? ' warn' : ''}`}>{count}</span> : null}
        {run ? <CardRun roots={run}>{more}</CardRun> : more}
      </header>
      {children}
    </section>
  );
}

// Whether an agent can see what it builds here (#2059): each repo's environment on each machine of its tasks, the ones to
// repair first; trying again and the whole of it are in the settings.
const PROOF_ORDER = ['repair', 'old', 'never', 'running', 'ready'];
function EnvironmentPart({ data }: { data: HomeData }) {
  const lines = (data.environment?.proofs ?? []).flatMap(({ name, proof }) => proof.machines.map((one) => ({ name, root: proof.root, ignoredFile: proof.ignoredFile, one })))
    .sort((a, b) => PROOF_ORDER.indexOf(a.one.state) - PROOF_ORDER.indexOf(b.one.state));
  if (!lines.length) return null;
  return (
    <RailPart id="env" title={t('envproof.home')} link={{ label: t('envproof.home_open'), onClick: () => data.environment?.onOpen() }}>
      <div className="envproof-list">{lines.map(({ name, root, ignoredFile, one }) => <ProofCard key={`${root} ${one.machine}`} root={root} proof={one} now={data.now} name={name} ignoredFile={ignoredFile} compact />)}</div>
    </RailPart>
  );
}

// What waits on a decision in the project and its repos, out of the chat, a row each (#2083, DecisionList.tsx): the tasks'
// points first, then the proposals; each opens whole in large. What goes on for a card answered takes the link's place.
function DecisionsPart({ data }: { data: HomeData }) {
  const source = data.proposals ?? coreProposals;
  const known = source.useProposals().proposals;
  const { points, proposals } = data.decisions;
  const items = deckOrder(data.decisions).flatMap((key) => {
    const point = points.find((one) => `point:${one.id}` === key);
    if (point) return pointItem(point, { send: (body) => data.decidePoint(point, body), onTask: () => data.onPoint(point), onLater: () => data.onLater(point) });
    const proposal = known.find((one) => `proposal:${one.id}` === key);
    return proposal ? proposalItem(proposal.id, { root: proposal.root, at: proposal.created, source, onLater: () => data.onLater(proposal) }) : [];
  });
  const count = points.length + proposals.length;
  return (
    <RailPart id="decisions" title={t('home.decisions')} count={count} warn link={{ label: t('home.decisions.all'), onClick: data.onTodo }} run={data.roots}>
      <DecisionList items={items} now={data.now} label={t('home.decisions')} empty={<DecisionsEmpty />} read={data.decisionsRead} />
    </RailPart>
  );
}

// A task under way on one line (#1756): its state's dot, its number and title, what it waits on or does on the right;
// under them its way to main in five segments, its repo, then how long it has run or its PR.
export const taskTone = (state: TaskState) => (state.waitsOnYou ? 'warn' : state.tone === 'bad' ? 'bad' : state.tone === 'good' ? 'good' : state.live ? 'accent' : '');

function TaskLine({ state, here, now, onOpen }: { state: TaskState; here: string; now: number; onOpen: () => void }) {
  const { task } = state;
  const tone = taskTone(state);
  const repo = (task.root !== here ? task.root : here).split('/').filter(Boolean).pop() ?? '';
  const flow = showsFlow(task) ? taskFlow(task) : null;
  const flowLabel = flow ? flow.steps.map((step) => `${STEP_NAMES[step.id]()} ${STEP_STATES[step.state]()}`).join(', ') : '';
  const pr = prNumberOf(task);
  const since = Number(task.since || 0);
  const tail = pr ? t('home.task.pr', { pr }) : since ? runningFor(now - since) : '';
  return (
    <li>
      <button type="button" className="home-task" onClick={onOpen}>
        <span className={`dot ${tone}`} aria-hidden="true" />
        <span className="home-task-title">{known(task.issue) ? <span className="home-task-n">{`#${task.issue}`}</span> : null}{task.title || task.branch || task.path}</span>
        <span className={`home-task-st ${tone}`}>{state.waitsOnYou ? t('home.task.waits') : state.text.split(' · ')[0]}</span>
        <span className="home-task-meta">
          {flow ? <span className="home-flow" role="img" aria-label={flowLabel} title={flowLabel}>{flow.steps.map((step) => <i key={step.id} className={step.state} />)}</span> : null}
          {repo ? <span>{repo}</span> : null}
          {tail ? <span>· {tail}</span> : null}
        </span>
      </button>
      <GiveMenu task={task} onOpen={onOpen} />
    </li>
  );
}

function TasksPart({ data }: { data: HomeData }) {
  return (
    <RailPart id="tasks" title={t('home.tasks')} count={data.tasks.length} link={{ label: t('view.agents'), onClick: data.onAgents }}>
      {data.tasks.length ? (
        <ul className="home-tasks">
          {data.tasks.map((state) => <TaskLine key={state.task.path} state={state} here={data.root} now={data.now} onOpen={() => data.onTask(state.task)} />)}
        </ul>
      ) : <p className="home-quiet">{t('home.tasks.none')}</p>}
      <button type="button" className="home-launch" onClick={data.onLaunch}><Glyph name="plus" />{t('home.launch_agent')}</button>
    </RailPart>
  );
}

const UNTIL: Record<'min' | 'h' | 'd', (n: string) => string> = { min: (n) => t('home.alert.in_min', { n }), h: (n) => t('home.alert.in_h', { n }), d: (n) => t('home.alert.in_d', { n }) };
const ALERT_EVENTS: Record<WatchInfo['event'], (target: string) => string> = {
  plan: (target) => t('home.alert.on.plan', { target }), question: (target) => t('home.alert.on.question', { target }),
  pr: (target) => t('home.alert.on.pr', { target }), ready: (target) => t('home.alert.on.ready', { target }),
  conflict: (target) => t('home.alert.on.conflict', { target }), done: (target) => t('home.alert.on.done', { target }),
  blocked: (target) => t('home.alert.on.blocked', { target }), failed: (target) => t('home.alert.on.failed', { target }),
  time: (target) => t('home.alert.on.time', { target }),
};

// An alert's first line: a reminder's day and hour, or what it waits on.
function alertHead(alert: AlertView, lang: string): string {
  if (!alert.reminder) return ALERT_EVENTS[alert.event](alert.target);
  const date = new Date((alert.at ?? 0) * 1000);
  const hour = date.toLocaleTimeString(lang || [], { hour: '2-digit', minute: '2-digit' });
  const day = alert.day === 'today' ? t('home.alert.today', { time: hour }) : alert.day === 'tomorrow' ? t('home.alert.tomorrow', { time: hour })
    : `${date.toLocaleDateString(lang || [], { weekday: 'short', day: 'numeric', month: 'short' })} ${hour}`;
  return `${t('watch.event.time')} · ${day}`;
}

// One alert on two lines (#1756): when, and what without its asides; a click shows the whole text and who set it, × on
// hover removes it.
function AlertRow({ alert, lang, onRemove }: { alert: AlertView; lang: string; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const note = [alert.wakes ? t('home.alert.wakes') : '', alert.byCompanion ? t('watch.by_companion') : ''].filter(Boolean).join(' · ');
  const left = alert.until ? UNTIL[alert.until.unit](String(alert.until.n)) : alert.reminder ? t('home.alert.due') : t('home.alert.waiting');
  return (
    <li className={`home-alert${open ? ' open' : ''}${leaving ? ' leaving' : ''}`}>
      <button type="button" className="home-alert-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="home-alert-ic" aria-hidden="true"><Glyph name={alert.reminder ? 'later' : 'eye'} /></span>
        <span className="home-alert-x">
          <span className="home-alert-head"><b>{alertHead(alert, lang)}</b><span className="home-alert-left">{left}</span></span>
          {open ? (
            <span className="home-alert-full">{alert.full}{note ? <small>{note}</small> : null}</span>
          ) : alert.what ? <span className="home-alert-what">{alert.what}</span> : null}
        </span>
      </button>
      <button type="button" className="home-alert-del" aria-label={t('watch.remove')} title={t('watch.remove')} onClick={() => {
        setLeaving(true);
        onRemove();
      }}><Glyph name="close" /></button>
    </li>
  );
}

const ALERTS_SHOWN = 3;

// What is watched in the project, set in the chat or from a card (#1740): its reminders by date, then its event watches.
// The first three, the others behind a click.
function AlertsPart({ data }: { data: HomeData }) {
  const [all, setAll] = useState(false);
  const alerts = data.watches.map((watch) => alertView(watch, data.now));
  const more = alerts.length - ALERTS_SHOWN;
  return (
    <RailPart id="watches" title={t('home.watches')} count={alerts.length} link={alerts.length ? { label: t('home.watches.all'), onClick: data.onWatches } : undefined}>
      {alerts.length ? (
        <ul className="home-alerts">
          {(all ? alerts : alerts.slice(0, ALERTS_SHOWN)).map((alert) => <AlertRow key={alert.id} alert={alert} lang={data.lang} onRemove={() => data.onRemoveWatch(alert.id)} />)}
        </ul>
      ) : <p className="home-quiet">{t('home.watches.none')}</p>}
      {more > 0 ? <button type="button" className="home-link home-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('chat.show_less') : t('fd.more', { n: String(more) })}</button> : null}
    </RailPart>
  );
}

// What there is to do in a project that has a checklist (#2108): its next lines and how many there are. Nothing while it is
// empty, but on a phone, where this column is the way to its page.
function ToDoPart({ data, narrow, onOpen }: { data: HomeData; narrow: boolean; onOpen: (line?: ChecklistLine) => void }) {
  const { checklist } = data;
  const count = openCount(checklist?.lines);
  if (!checklist || (!count && !narrow)) return null;
  return (
    <RailPart id="checklist" title={t('checklist.title')} count={count} link={{ label: t('checklist.open'), onClick: () => onOpen() }}>
      {count ? <ChecklistPart data={checklist} now={data.now} onOpen={onOpen} /> : <p className="home-quiet">{t('checklist.none')}</p>}
    </RailPart>
  );
}

const RESULT_TONES: Partial<Record<ActivityItem['kind'], string>> = { task: 'good', decision: 'accent' };

function Result({ item, now }: { item: ActivityItem; now: number }) {
  const icon: IconName = item.tone === 'failed' ? 'alert' : item.tone === 'refused' ? 'close' : RESULT_ICONS[item.kind];
  const tone = item.tone === 'failed' ? 'bad' : item.tone === 'refused' ? '' : RESULT_TONES[item.kind] ?? '';
  const inner = (
    <>
      <span className={`home-res-ic${tone ? ` ${tone}` : ''}`} aria-hidden="true"><Glyph name={icon} /></span>
      <span className="home-res-x"><span>{item.text}</span>{item.detail ? <small>{item.detail}</small> : null}</span>
      <time dateTime={new Date(item.at * 1000).toISOString()}>{agentTime(item.at, now)}</time>
    </>
  );
  return item.onOpen ? <button type="button" className="home-res" onClick={item.onOpen}>{inner}</button> : <div className="home-res">{inner}</div>;
}

// What came out lately, the most recent first: tasks merged, routine runs (a failed one in red), the folder's
// commits, the decisions taken.
function ResultsPart({ items, now, onHistory }: { items: ActivityItem[] | null; now: number; onHistory: () => void }) {
  const shown = (items ?? []).slice(0, RESULTS_SHOWN);
  return (
    <RailPart id="results" title={t('home.results')} link={{ label: t('view.journal'), onClick: onHistory }}>
      {items === null ? <Skeleton label={t('home.loading')} rows={3} />
        : shown.length ? <ol className="home-results">{shown.map((item) => <li key={item.key}><Result item={item} now={now} /></li>)}</ol>
        : <p className="home-quiet">{t('home.activity.none')}</p>}
    </RailPart>
  );
}

const ARTIFACTS_SHOWN = 3;

// The latest artifacts of the project and of its repos (#1728), three thumbnails; all of them in their tab.
function ArtifactsPart({ artifacts, onOpen, onAll }: { artifacts: HomeArtifacts; onOpen: (artifact: Artifact) => void; onAll: () => void }) {
  const { list } = artifacts;
  return (
    <RailPart id="artifacts" title={t('home.artifacts')} count={list?.length} link={list?.length ? { label: t('home.artifacts.all'), onClick: onAll } : undefined}>
      {list === null ? <Skeleton label={t('home.loading')} rows={2} />
        : list.length ? (
          <div className="home-arts">
            {list.slice(0, ARTIFACTS_SHOWN).map((artifact) => <ArtifactThumb key={artifact.id} artifact={artifact} author={artifacts.author(artifact)} onOpen={() => onOpen(artifact)} />)}
          </div>
        ) : <p className="home-quiet">{t('home.artifacts.none')}</p>}
    </RailPart>
  );
}

export type HomeData = {
  name: string; root: string; folderOnly: boolean; companion: CompanionData; chat: ReactNode; composer: ReactNode;
  // The companion's threads as a list (ThreadInbox), in place of the chat on a phone; as a tree in the panel, wide, their
  // tasks under them; APART the tasks of no thread listed, none while the threads are not read (#2029).
  inbox?: ReactNode; tree?: ReactNode; apart: ApartTask<TaskState>[]; onNewThread: () => void;
  // How a task is given to a thread by hand (#2040), when they have a session of their own.
  give?: Give | null;
  // How a thread is moved in the list (#2073), none while the threads are not read.
  moveThreads?: MoveThread | null;
  // Wide, a new thread being written (#2010): what you just sent, until its thread is read and opens.
  composing?: { sent?: ReactNode } | null;
  // A fresh start for the companion, with how full its context is (Detail.tsx's FreshStart).
  fresh?: ReactNode;
  // The same as a line of the thread's menu.
  freshItem?: ReactNode;
  // Where the thread you open shows (#1788): the page's centre, the whole page on a phone.
  threadPanel?: (element: HTMLElement | null) => void;
  // The thread open, if one is (a phone's header then leads back from it, left of the project's name).
  // AWAY: another page or a task of the project is shown over it.
  // What its bar and its Tasks view say of it (#2033): its exchange, whether the companion answers it now, its messages and
  // when it opened; TASKS the rows its tasks are found in, POINTS and MERGES what waits on you in every project.
  // NAMED: by you, not by its first line; RENAME: for one with a session of its own only (#2034). MOVE: past the next one of
  // the list, up and down (#2073).
  thread?: {
    open: boolean; id?: string | null; title?: string; named?: boolean; rename?: (name: string) => void; move?: Record<'up' | 'down', (() => void) | null>; away?: boolean; close: () => void;
    exchange?: Exchange; busy?: boolean; messages?: number; openedAt?: number; tasks?: Task[]; points?: CardPoint[]; merges?: AgentProposal[];
  };
  // What waits on a decision (homeDecisions), whether it is read yet, and the project's roots, whose cards answered say what goes on.
  decisions: { proposals: number[]; points: CardPoint[] }; decisionsRead?: TodoRead; roots: string[]; proposals?: ProposalSource; onPoint: (point: CardPoint) => void;
  decidePoint: (point: CardPoint, body: Omit<DecisionBody, 'id'>) => Promise<void>;
  // What there is to do (#2108), for a project that has a checklist.
  checklist?: ChecklistData;
  tasks: TaskState[]; watches: WatchInfo[]; lang: string; files: { ops: FileOps; onChanged: () => void }; repos: HomeRepo[]; routines: Routine[] | null;
  routineHandlers: RoutineHandlers; activity: ActivityItem[] | null; artifacts: HomeArtifacts; now: number;
  // What the Routines tab offers a routine (its project, a prompt file) and what the Repos tab can do (add, open, remove).
  routineProjects: RoutineProject[]; routineFiles: string[]; routineSecrets: RoutineSecrets; repoActions: RepoActions;
  // Whether the environments of the project and its repos really start (#2059), each named when there are several.
  environment?: { proofs: { name?: string; proof: ProjectProof }[]; onOpen: () => void };
  // The settings whole (Projects.tsx, ProjectDetail), the section of them the address names ('' when it names none) and
  // what says it in the address; onTab opens a section from elsewhere in the page.
  settings: ReactNode; section: string; onSection: (section: string) => void;
  onTab: (tab: string) => void; onStart: () => void; onRoutines: () => void; onTask: (task: Task) => void; onLaunch: () => void; onAgents: () => void; onHistory: () => void;
  // To do whole, a proposal put off until tomorrow morning, every watch (Settings › Watches), one removed.
  onTodo: () => void; onLater: (card: AgentProposal | CardPoint) => Promise<boolean>; onWatches: () => void; onRemoveWatch: (id: number) => void;
};

// A phone's page: the window's width decides (useWide), not the page's, which the panel beside the rail narrows (#2010); a
// frame as narrow as a phone's is one too (the design system's demos). Read before the first paint, so a phone never shows
// the wide page first.
const PHONE_FRAME_PX = 520;
// A companion's brief, as packages/code/lib/orchestrator.sh writes it at each (fresh) start: its role's first line, then
// « Your brief is in your system prompt. »
const isBrief = (message: Message) => message.role === 'user' && /\n\nYour brief is in your system prompt\./.test(String(message.text ?? ''));
function useNarrow(page: RefObject<HTMLDivElement | null>) {
  const wide = useWide();
  const [framed, setFramed] = useState(false);
  useLayoutEffect(() => {
    const element = page.current;
    if (!element) return;
    const fit = (width: number) => setFramed(width > 0 && width < PHONE_FRAME_PX);
    fit(element.getBoundingClientRect().width);
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(([entry]) => fit(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [page]);
  return !wide || framed;
}

// AWAY: a task of the project is open over the page (wide), which stays mounted out of sight: back to it, the chat, the
// draft and the place you read are as you left them. ROW: the line lit in the panel (panelOf, route.ts).
// VIEW: what the first thread shown opens on (a demo's).
const NO_ROWS: never[] = [];
export function ProjectHomeView({ data, tab: first = 'home', row = 'threads', away = false, view: firstView = 'chat' }: { data: HomeData; tab?: HomeTab; row?: string; away?: boolean; view?: ThreadView }) {
  const page = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(page);
  const [onProject, setOnProject] = useState(first === 'project');
  // Away, the address says the task: the page left stays mounted, a file being edited in it with it.
  const left = useRef<HomeTab>('home');
  const tab = away ? left.current : homeTab({ section: data.section, thread: !!data.thread?.open, onProject, narrow, checklist: !!data.checklist });
  useEffect(() => {
    left.current = tab;
  }, [tab]);
  const [openPath, setOpenPath] = useState('');
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const openTab = (next: HomeTab) => {
    if (next === 'home' || next === 'project') setOnProject(next === 'project');
    data.onSection(sectionOf(next));
  };
  // From the rail, or from a card of the chat (ArtifactOpener), on the version it wrote. One not listed yet opens the list.
  const openArtifact = ({ id, version }: ArtifactShown) => {
    chooseArtifact({ key: `kept:${id}`, version });
    setArtifact(data.artifacts.list?.find((one) => one.id === id) ?? null);
    openTab('artifacts');
  };
  const onTab = (next: HomeTab) => {
    setOpenPath('');
    setArtifact(null);
    setLine(null);
    openTab(next);
  };
  // The panel's lines and the bar's crumb say a page as the address does ('' the threads).
  const onPage = (section: string) => onTab(section === '' ? 'home' : section === 'project' ? 'settings' : (section as HomeTab));
  const { copy } = data.artifacts;
  const onCopy = copy ? (one: Artifact, version: number) => void copy(one, version).then((path) => {
    if (path) toast(t('home.artifacts.copied', { path }), false, { label: t('artifact.open'), run: () => {
      setOpenPath(path);
      openTab('files');
    } });
  }) : undefined;
  const home = tab === 'home' || tab === 'project' || tab === 'decisions';
  // A thread opens on its conversation; its tasks stay shown as long as it is the one open.
  const threadId = data.thread?.id ?? null;
  const [picked, setPicked] = useState({ id: threadId, view: firstView });
  useEffect(() => setPicked((now) => (now.id === threadId ? now : { id: threadId, view: 'chat' })), [threadId]);
  const { exchange, tasks = NO_ROWS, points = NO_ROWS, merges = NO_ROWS } = data.thread ?? {};
  const work = useMemo(() => threadTasks(exchange?.items ?? [], tasks, points, merges), [exchange, tasks, points, merges]);
  const [renaming, setRenaming] = useState(false);
  useEffect(() => setRenaming(false), [threadId]);
  const toChat = useCallback(() => setPicked((now) => ({ ...now, view: 'chat' })), []);
  const open = data.thread?.open ? { thread: data.thread, work, view: picked.id === threadId ? picked.view : 'chat', onView: (view: ThreadView) => setPicked({ id: threadId, view }), renaming, onRenaming: setRenaming } satisfies ShownThread : null;
  const onTasks = !!open && open.view === 'tasks' && hasTasks(open);
  const aside = { leave: toChat, view: onTasks ? <ThreadTasksView work={work} now={data.now} source={data.proposals ?? coreProposals} decide={data.decidePoint} /> : null };
  const inBar = tab === 'home' || tab === 'project' ? open : null;
  const shown: HomeData = { ...data, onTab: onPage, thread: data.thread && { ...data.thread, away: away || !home } };
  return (
    <GiveTasks.Provider value={data.give ?? null}><MoveThreads.Provider value={data.moveThreads ?? null}>
    <div className={`project-home${narrow ? ' narrow' : ''}${away ? ' away' : ''}`} ref={page} inert={away}>
      {narrow ? null : <ProjectPanel data={shown} row={row} />}
      <HomeBar data={shown} tab={tab} narrow={narrow} slot={setSlot} onTab={onTab} shown={inBar} />
      {narrow && inBar && hasTasks(inBar) ? <div className="home-views"><ViewSwitch shown={inBar} /></div> : null}
      {home || !narrow ? (
        // The chat stays mounted under the Project tab and, wide, under every page: back to it, it is where it was,
        // nothing loaded again.
        <div className="home-body" data-pane={home ? tab : 'away'} inert={!home}>
          <ArtifactOpener.Provider value={openArtifact}><ThreadAside.Provider value={aside}><ChatColumn data={shown} narrow={narrow} /></ThreadAside.Provider></ArtifactOpener.Provider>
          <div className="home-thread" ref={data.threadPanel} />
          <aside className="home-rail" aria-label={t('home.glance')}>
            <DecisionsPart data={data} />
            <ToDoPart data={data} narrow={narrow} onOpen={(one) => {
              onTab('checklist');
              setLine(one?.id ?? null);
            }} />
            {narrow ? <TasksPart data={data} /> : null}
            <AlertsPart data={data} />
            <ResultsPart items={data.activity} now={data.now} onHistory={data.onHistory} />
            <ArtifactsPart artifacts={data.artifacts} onOpen={({ id }) => openArtifact({ id })} onAll={() => onTab('artifacts')} />
            <EnvironmentPart data={data} />
          </aside>
        </div>
      ) : null}
      {home ? null : (
        // A page past the chat (#1757): its line of tools on top, its rows on the pane (ProjectTabs.tsx).
        <PageSlot.Provider value={narrow ? null : slot}><div className={`pt-page tab-${tab}`}>
          {tab === 'checklist' && data.checklist ? <ChecklistPage data={{ ...data.checklist, onDocument: ({ artifact: id }) => id && openArtifact({ id }) }} now={data.now} opened={line} /> : null}
          {tab === 'artifacts' ? <ArtifactsPage artifacts={data.artifacts} root={data.root} now={data.now} opened={artifact} onOpen={setArtifact} onCopied={onCopy} /> : null}
          {tab === 'files' ? <ProjectFilesView name={data.name} ops={data.files.ops} onChanged={data.files.onChanged} openPath={openPath || undefined} /> : null}
          {tab === 'repos' ? <ReposPage repos={data.repos} actions={data.repoActions} /> : null}
          {tab === 'routines' ? <RoutinesPage input={{ routines: data.routines, handlers: data.routineHandlers, projects: data.routineProjects, files: data.routineFiles, secrets: data.routineSecrets, root: data.root, now: data.now }} /> : null}
          {tab === 'settings' ? data.settings : null}
        </div></PageSlot.Provider>
      )}
    </div>
    </MoveThreads.Provider></GiveTasks.Provider>
  );
}

// ── The wiring ───────────────────────────────────────────────────────────────

// Waiting on you first, then what runs, the most recent first.
export function homeTasks(tasks: Task[], roots: string[], waits: (task: Task) => boolean): Task[] {
  const mine = tasks.filter((task) => roots.includes(task.root) && !isOrchestrator(task) && task.stage !== 'cleanup' && task.stage !== 'done');
  return mine.sort((a, b) => Number(waits(b)) - Number(waits(a)) || Number(b.since || 0) - Number(a.since || 0));
}

type Commit = { sha: string; at: number; author: string; subject: string };

// A version of an artifact copied into the folder's artefacts/ (#1728), asked first when a file is there: its path once
// written, null when it was not (refused, or the replace declined).
export async function copyArtifact(root: string, artifact: Artifact, version: number): Promise<string | null> {
  if (aboutDemo(root)) {
    toast(t('files.demo'), true);
    return null;
  }
  const post = async (replace: boolean) => {
    const response = await fetch('/api/project/files/copy-artifact', {
      method: 'POST', headers: { Authorization: `Bearer ${session.get().token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ root, id: artifact.id, version, replace }),
    });
    const body = await response.json().catch(() => ({})) as { ok?: boolean; path?: string; exists?: string; error?: string; output?: string };
    if (!response.ok) throw new Error(body.output || body.error || String(response.status));
    return body;
  };
  try {
    let answer = await post(false);
    if (answer.exists) {
      if (!(await confirmed(t('home.artifacts.copy_replace', { path: answer.exists }), t('home.artifacts.copy_replace_action'), t('home.artifacts.copy_replace_why')))) return null;
      answer = await post(true);
    }
    return answer.ok && answer.path ? answer.path : null;
  } catch (failure) {
    toast(t('home.artifacts.copy_failed', { reason: (failure as Error).message }), true);
    return null;
  }
}

// AWAY: a task of the project is open in its place (wide): the page stays mounted for its chat and its panel, and what it
// reads on a timer waits.
export function ProjectHome({ project, away = false }: { project: Project; away?: boolean }) {
  const root = String(project.path);
  const name = String(project.label);
  const tasks = useSelector(domains, (state) => state.tasks);
  const lang = useSelector(domains, (state) => state.lang);
  const proposals = useSelector(domains, (state) => state.agentProposals.proposals);
  const moves = useSelector(ui, (state) => state.moves);
  const allProjects = useSelector(settings, (state) => state.projects);
  const repos = projectGroups(allProjects ?? [project]).find((group) => group.project.path === root)?.repos ?? [];
  const roots = [root, ...repos.map((repo) => repo.path)];
  // The reminder of a line is its date, shown with the line.
  const watches = homeWatches(useSelector(domains, (state) => state.watches) ?? [], roots).filter((watch) => !watch.line);
  const companionTask = tasks.find((task) => task.root === root && isOrchestrator(task) && task.stage !== 'cleanup') ?? null;
  const chat = useChat(companionTask?.path ?? '');
  const exchanges = useExchanges(companionTask?.path ?? '', chat.messages, chat.threads?.working, chat.suggested);
  const busyBot = companionTask ? botState(companionTask) : 'available';
  const background = inBackground(busyBot, chat.now?.kind);
  // One of its threads at work, it is too, whatever its main conversation does (#1992).
  const bot = background && companionTask?.threads_working !== '1' ? 'available' : busyBot;
  // Its live status, as the task's Detail reads it (chatWorking): « Working » leaves once its turn ended, or once only
  // work in the background is left.
  const working = !!companionTask && !background && chatWorking(companionTask, chat.status);
  const starting = companionTask?.starting === '1';
  const reply = useCallback((text: string, thread?: string) => (companionTask ? sendChat(companionTask, text, thread) : Promise.resolve(false)), [companionTask]);
  const [threadPanel, setThreadPanel] = useState<HTMLElement | null>(null);
  const pendingMessages = useSelector(ui, (state) => state.pending[companionTask?.path ?? '']);
  // The thread open is the address's (#2010), by its id, NEW_THREAD to write one; wide, while you pick none, the one shown
  // stays at the centre (shownThread, #2073).
  const wide = useWide();
  const place = useShown();
  const { thread: asked } = place;
  const composing = wide && asked === NEW_THREAD;
  const chatPath = companionTask?.path ?? '';
  const briefSubjectText = companionTask ? briefSubject(companionTask) : '';
  const briefRow = useMemo(() => ({ is: isBrief, text: `${t('brief.label')} · ${briefSubjectText}` }), [briefSubjectText]);
  const latest = useMemo(() => (wide && exchanges ? latestThread(withoutBriefs(chat.messages, exchanges, briefRow), exchanges) : null), [wide, exchanges, chat.messages, briefRow]);
  const answered = useSelector(threadsRead, (state) => state.by[chatPath] ?? null);
  // The messages say which thread is the latest and which one an old link names: nothing is decided without them.
  const chatRead = chat.loaded || !!chat.error;
  const read = chatRead ? answered : null;
  // What the page shows by itself, since it is there: the thread it showed last, and the one this device kept.
  const seen = useRef<{ path: string; asked: Chosen | null; shown: Chosen | null; last: Chosen | null }>({ path: '', asked: null, shown: null, last: null });
  if (seen.current.path !== chatPath) {
    const kept = lastShown(chatPath);
    seen.current = { path: chatPath, asked: null, shown: null, last: kept ? { key: kept, at: 0 } : null };
  }
  if (!asked || asked === NEW_THREAD) seen.current.asked = null;
  else if (seen.current.asked?.key !== asked) seen.current.asked = { key: asked, at: Date.now() };
  const { asked: chosen, shown: showing, last: kept } = seen.current;
  const found = composing || !exchanges ? { id: null, waits: false }
    : shownThread(exchanges, chat.messages, read, { asked: chosen, shown: wide ? showing : null, last: wide ? kept : null, latest: wide && chatRead && latest ? String(latest.id) : null });
  const here = found.id || chatRead || composing ? found : { id: null, waits: true };
  // Its messages are read apart from the threads: until they are, a skeleton rather than the chat without it.
  const undrawn = here.waits || (!!here.id && !chat.messages.some((message) => String(message.id) === here.id));
  const hereKey = here.id && exchanges ? keyOf(exchanges, here.id) : null;
  useEffect(() => {
    if (!hereKey) return;
    if (seen.current.shown?.key !== hereKey) seen.current.shown = { key: hereKey, at: Date.now() };
    keepShown(chatPath, hereKey);
  }, [chatPath, hereKey]);
  // A thread not read yet, or gone: a read asked since tells which. Gone, it leaves the address and this device.
  const lost = !!chosen && !!exchanges && threadAt(exchanges, chat.messages, chosen.key) === null;
  const gone = lost && threadGone(chosen, read);
  useEffect(() => {
    if (lost && !gone) readThreadsAgain();
  }, [lost, gone, chosen?.key]);
  useEffect(() => {
    if (gone) go({ thread: '' }, 'replace');
  }, [gone]);
  const pick = useCallback((id: string | null) => {
    if (id) go({ view: 'project', project: name, task: '', item: null, tab: '', thread: exchanges ? keyOf(exchanges, id) : id }, asked ? 'replace' : 'push');
    else go({ thread: '' }, 'close');
  }, [name, asked, exchanges]);
  const opened = useMemo(() => ({ id: chosen ? here.id : null, pick }), [chosen, here.id, pick]);
  // The companion's brief, sent at each fresh start: its root drawn folded in its thread open (TaskBrief), as the chat
  // drew it; the list leaves it out until you write in it (withoutBriefs).
  const brief = useMemo(() => ({ is: isBrief, draw: (message: Message) => <TaskBrief text={message.text} subject={briefSubjectText} /> }), [briefSubjectText]);
  const threads = useThreadView({ path: companionTask?.path ?? '', project: name, exchanges, busy: working || starting, panel: threadPanel, onSend: reply, standing: here.id, brief, opened, stays: wide });
  // A new thread: what you sent from its page opens as soon as the Core has read its thread.
  const sending = inboxSending(pendingMessages ?? []);
  const writing = useRef<{ known: Set<string>; text: string } | null>(null);
  const bornThread = useSelector(threadsBorn, (state) => state.by[chatPath]);
  if (!composing) writing.current = null;
  else if (exchanges && !writing.current) writing.current = { known: new Set(Object.keys(exchanges)), text: '' };
  if (writing.current && sending.length) writing.current.text = sending[sending.length - 1].text;
  // Of the send from this page alone: one left before is forgotten when it opens again.
  useEffect(() => {
    if (composing) threadsBorn.set({ by: { ...threadsBorn.get().by, [chatPath]: undefined } });
  }, [composing, chatPath]);
  const born = composing && exchanges && writing.current?.text ? openedThread(exchanges, chat.messages, writing.current.known, { thread: bornThread, text: writing.current.text }) : null;
  useEffect(() => {
    if (born) pick(born);
  }, [born, pick]);
  const rows = useMemo(() => (exchanges ? inboxRows(exchanges, chat.messages, working || starting, briefRow) : []), [exchanges, chat.messages, working, starting, briefRow]);
  const unread = writing.current?.text ? rows.find((row) => row.fresh) : undefined;
  const log = useQuery({ queryKey: ['project-log', root], enabled: !project.repo, queryFn: () => api<{ ok: boolean; commits: Commit[] }>(`/api/project/log?root=${encodeURIComponent(root)}`) });
  const artifacts = useQuery({
    queryKey: ['artifacts', 'project', ...roots],
    queryFn: () => api<{ ok: boolean; artifacts?: Artifact[] }>(`/api/artifacts?${new URLSearchParams(roots.map((one) => ['root', one]))}`),
    refetchInterval: away ? false : 15000,
    placeholderData: (previous) => previous,
  });
  // Read again every 2 s while one runs: Run now's dot goes from « en cours » to « à l'instant » on its own.
  const routines = useQuery({
    queryKey: ['routines'], queryFn: () => api<{ ok: boolean; routines: Routine[]; files?: string[] }>('/api/routines'),
    refetchInterval: (query) => (away ? false : query.state.data?.routines.some((routine) => routine.runs[0]?.status === 'running') ? 2000 : 10000),
  });
  const routineSecrets = useRoutineSecrets();
  const proofRoots = repos.length ? repos.filter((repo) => !repo.missing).map((repo) => repo.path) : project.repo ? [root] : [];
  const proofsRead = useProofs(proofRoots, { away }).data ?? [];
  const envProofs = proofsRead.map((proof) => ({ proof, name: repos.length > 1 ? repos.find((repo) => repo.path === proof.root)?.role : undefined }));
  // What To do put off until later or set aside stays out of the home page too.
  // So does a card answered, as soon as its place is free (#2083); one whose run failed is back.
  const cardsAway = useAwayCards();
  const cards = useSelector(useCardStore(), (state) => state.answered);
  const marked = offFeed(useSelector(domains, (state) => state.feedMarks) ?? [], Date.now() / 1000);
  const off = new Set([...marked, ...cardsAway]);
  const decisionsRead = coreTodo.useRead?.();
  const waitingPoints = useFeedPoints();
  const decisions = homeDecisions({ proposals, points: waitingPoints, roots, off, back: (key) => isBack(cards[key]) });
  const decidePoint = useDecidePoint();
  const ops = useMemo(() => projectFileOps(root), [root]);
  const now = Date.now() / 1000;
  const section = place.item?.kind === 'home' ? place.tab : '';
  const panel = panelOf(place, EXTENSION.projectOf);
  const stateOf = (task: Task) => taskState(task, { moves });
  // A session a line was handed to is shown by its line (#2108), unless it waits on you.
  const lineSessions = useSelector(domains, (state) => state.checklist?.sessions) ?? [];
  const shownTasks = homeTasks(tasks.filter((task) => !lineSessions.includes(task.path) || task.waits_on_you === '1'), roots, (task) => stateOf(task).waitsOnYou).map(stateOf);
  // The chat's messages carry the threads' names: a task waits for both before it is said of no thread.
  const threadsKnown = !!exchanges && !!threads?.open && chatRead;
  const placed = !companionTask ? tasksByThread(shownTasks, [], {}) : threadsKnown ? tasksByThread(shownTasks, rows, exchanges) : { under: {}, apart: [] };
  const projectRoutines = routines.data ? routines.data.routines.filter((routine) => roots.includes(routine.root)) : null;
  const onRoutines = () => {
    leaveFor('settings');
    selectItem('omac', 'routines');
  };
  const homeRepos: HomeRepo[] = repos.map((repo) => {
    const row = (allProjects ?? []).find((one) => one.path === repo.path);
    const ofRepo = tasks.filter((task) => task.root === repo.path && !isOrchestrator(task));
    return { repo, base: String(row?.base || row?.base_default || ''), tasks: ofRepo.length, prs: ofRepo.filter((task) => task.pr).length, url: String(row?.url || '') };
  });
  const activity: ActivityItem[] | null = !project.repo && log.isPending ? null : [
    ...tasks.filter((task) => roots.includes(task.root) && !isOrchestrator(task) && known(task.merged_at)).map((task): ActivityItem => ({
      key: `task:${task.path}`, at: Date.parse(task.merged_at) / 1000 || 0, kind: 'task', text: String(task.title || task.branch || task.path),
      detail: t('home.results.task_merged', { repo: task.root.split('/').filter(Boolean).pop() ?? '' }), onOpen: () => go({ task: task.path, item: null }),
    })),
    ...(projectRoutines ?? []).flatMap((routine) => routine.runs.filter((run) => run.status === 'ok' || run.status === 'error').slice(0, 3).map((run): ActivityItem => ({
      key: `routine:${run.id}`, at: run.endedAt ?? run.startedAt, kind: 'routine', text: routine.name, onOpen: onRoutines,
      ...(run.status === 'error' ? { tone: 'failed' as const, detail: t('home.results.routine_failed', { reason: run.reason || '?' }) } : { detail: t('home.results.routine_ok') }),
    }))),
    ...(log.data?.commits ?? []).slice(0, 10).map((commit): ActivityItem => ({ key: `commit:${commit.sha}`, at: commit.at, kind: 'commit', text: commit.subject, detail: t('home.results.commit', { sha: commit.sha.slice(0, 7) }) })),
    ...proposals.filter((one) => one.state !== 'pending' && roots.includes(one.root) && one.answered).slice(-6).map((one): ActivityItem => ({
      key: `decision:${one.id}`, at: one.answered ?? one.created, kind: 'decision', text: one.why || one.kind, detail: DECISION_WORDS[one.state]?.() ?? one.state, ...(one.state === 'refused' ? { tone: 'refused' as const } : {}),
    })),
  ].filter((item) => item.at > 0).sort((a, b) => b.at - a.at);
  const last = [...chat.messages].reverse().find((message) => message.role === 'assistant')?.id ?? '';
  const onNewThread = useCallback(() => pick(NEW_THREAD), [pick]);
  const apartHere = useSelector(threadsApart, (state) => !!state.by[chatPath]);
  const openTask = (task: Task) => go({ task: task.path, item: null });
  const move = useCallback((thread: string, before: string) => void moveThread(chatPath, thread, before), [chatPath]);
  // How the thread open passes the next one of the list (its menu, #2073).
  const step = (by: -1 | 1) => {
    const before = hereKey && exchanges ? stepOf(orderOf(exchanges), rows.filter((row) => !row.archived && !row.fresh).map((row) => keyOf(exchanges, row.id)), hereKey, by) : null;
    return before === null ? null : () => move(hereKey!, before);
  };
  // The thread open, for its bar and its tasks: one may have launched a task in another project.
  const openId = threads?.selected ?? '';
  const openExchange = exchanges?.[openId];
  const atWork = (working || starting) && openId === String(latestThread(chat.messages, exchanges ?? {})?.id ?? '');
  const lists = useSelector(domains, (state) => state.checklist);
  const stateLost = useSelector(link, (state) => state.unreached && !state.loaded);
  const lineOps = useMemo(() => checklistOps(root), [root]);
  const questionOf = (line: ChecklistLine): { key: string; text: string } | null => {
    const card = /^card:([0-9]+)$/.exec(line.waits);
    if (card) return { key: `proposal:${card[1]}`, text: proposals.find((one) => one.id === Number(card[1]))?.why ?? '' };
    const point = waitingPoints.find((one) => one.path === (line.session || chatPath));
    return point ? { key: `point:${point.id}`, text: point.text } : null;
  };
  const talkOf = (line: ChecklistLine) => {
    if (line.session) return tasks.some((task) => task.path === line.session) ? () => go({ task: line.session, item: null }) : null;
    if (line.thread) return () => go({ view: 'project', project: name, task: '', item: null, tab: '', thread: line.thread });
    return line.hands === 'companion' && line.state === 'running' && companionTask ? () => openProject(name, '') : null;
  };
  const checklist: ChecklistData | undefined = !lists || lists.roots.includes(root) ? {
    lines: lists ? lists.lines.filter((line) => line.root === root) : null, failed: stateLost, done: lists?.done[root] ?? 0, removed: lists?.removed ?? [], companion: !!companionTask, ops: lineOps,
    asked: (line) => questionOf(line)?.text ?? '',
    onAnswer: (line) => {
      const question = questionOf(line);
      if (question) openTodoCard(question.key);
      else talkOf(line)?.();
    },
    onTalk: talkOf,
    document: (line) => artifacts.data?.artifacts?.find((one) => one.id === line.artifact)?.name ?? t('checklist.document'), onDocument: () => undefined,
  } : undefined;
  const data: HomeData = {
    name, root, checklist: lists || section === 'checklist' ? checklist : undefined, folderOnly: !project.repo,
    companion: companionTask ? {
      path: companionTask.path, state: bot, last: String(last), background: background && bot === 'available',
      status: bubbleStatus({ asleep: !!companionAsleepSince(companionTask), bot, streaming: chat.now?.kind === 'text' && !!chat.now.text }),
    } : null,
    // The full screen's own conversation and field (Chat.tsx, Detail.tsx): the same sending, scrolling and streaming; its
    // decisions are listed beside it.
    // Its threads not read yet, the chat waits for them rather than show itself flat a moment (Launched.tsx).
    chat: companionTask && (!exchanges || (wide && undrawn)) ? <ChatSkeleton label={t('chat.loading')} /> : companionTask ? <Conversation path={companionTask.path} chat={chat} lang={language()} working={working} starting={starting} decisionsAside threads={threads} lead={threads ? undefined : (message) => <TaskBrief text={message.text} subject={briefSubject(companionTask)} />} onSend={reply} onCancelHeld={(message) => void cancelHeld(companionTask.path, message)} /> : null,
    inbox: companionTask && exchanges && threads?.open ? (
      <ThreadInbox path={companionTask.path} exchanges={exchanges} messages={chat.messages} pending={pendingMessages ?? []} busy={working || starting} selected={threads.selected} onOpen={threads.open} brief={briefRow} />
    ) : undefined,
    tree: !companionTask ? undefined : threadsKnown && threads?.open ? (
      <ThreadTree path={companionTask.path} exchanges={exchanges} messages={chat.messages} pending={pendingMessages ?? []} busy={working || starting} selected={away || section ? null : threads.selected} now={now} onOpen={threads.open} brief={briefRow}
        under={placed.under} openTask={place.task} onTask={openTask} />
    ) : <ThreadTreeSkeleton />,
    apart: placed.apart,
    give: apartHere && threadsKnown ? giveOf({ path: chatPath, exchanges, shown: away || section ? null : threads?.selected ?? null, open: pick }) : null,
    moveThreads: companionTask && threadsKnown ? { move, after: (thread) => under(orderOf(exchanges), thread) } : null,
    onNewThread,
    // Nothing to show at the centre either: no thread yet.
    composing: composing || (wide && !!exchanges && !!threads && !threads.selected && !here.waits) ? {
      sent: unread && !sending.length ? <PendingThread message={{ id: unread.id, role: 'user', text: unread.text, state: 'sending' }} /> : sending.length ? <span hidden /> : undefined,
    } : null,
    fresh: companionTask ? <FreshStart task={companionTask} messages={chat.messages} ring /> : undefined,
    freshItem: companionTask ? <FreshStart task={companionTask} messages={chat.messages} item /> : undefined,
    threadPanel: setThreadPanel,
    thread: {
      open: !!threads?.selected, id: threads?.selected, title: rows.find((row) => row.id === openId)?.text, close: () => threads?.close?.(),
      named: !!openExchange?.name, rename: openExchange?.thread ? (to) => void renameThread(chatPath, openExchange.thread!, to) : undefined,
      move: openExchange && !openExchange.archived ? { up: step(-1), down: step(1) } : undefined,
      exchange: openExchange, busy: atWork, messages: 1 + (openExchange ? replyCount(openExchange) : 0), openedAt: chat.messages.find((message) => String(message.id) === openId)?.time, tasks,
      points: waitingPoints.filter((point) => !marked.has(`point:${point.id}`)), merges: proposals.filter((one) => !marked.has(`proposal:${one.id}`)).map((one) => (isBack(cards[`proposal:${one.id}`]) ? { ...one, back: true } : one)),
    },
    composer: companionTask ? <Composer key={companionTask.path} task={companionTask} messages={chat.messages} next="" working={working && !starting} placeholder={composerText(name)} /> : null,
    decisions, decisionsRead, roots, tasks: shownTasks, watches, lang,
    onPoint: (point) => go({ task: point.path, item: null }),
    decidePoint,

    files: { ops, onChanged: () => void log.refetch() },
    repos: homeRepos, routines: projectRoutines, routineHandlers, activity,
    routineProjects: [{ path: root, label: name }, ...repos.map((repo) => ({ path: repo.path, label: repo.label || `${name} · ${repo.role}` }))],
    routineFiles: routines.data?.files ?? [], routineSecrets,
    repoActions: {
      form: (close) => <RepoAdder project={project} onClose={close} />,
      onSettings: (one) => one.repo.label && openProject(one.repo.label),
      onRemove: (one) => void removeRepo(root, name, one.repo),
    },
    artifacts: {
      list: artifacts.data ? (artifacts.data.ok ? artifacts.data.artifacts ?? [] : []) : artifacts.isError ? [] : null,
      author: (artifact) => artifactAuthor(artifact, tasks),
      copy: project.repo ? undefined : (artifact, version) => copyArtifact(root, artifact, version),
    },
    now,
    settings: <ProjectDetail project={project} isNew={false} />, section, onSection: (next) => openProject(name, next),
    environment: { proofs: envProofs, onOpen: () => openProject(name, repos.length ? 'repos' : 'environment') },
    onTab: (tab) => openProject(name, tab),
    onStart: () => void settingCall('project-companion', [root]),
    onRoutines,
    onTask: openTask,
    onLaunch: () => go({ view: 'agents', task: '', item: { kind: 'agent', id: `new@${root}` } }),
    onAgents: () => {
      towerUi.set({ ...NO_FILTER, project: root });
      leaveFor('agents');
    },
    onHistory: () => leaveFor('journal'),
    onTodo: () => leaveFor('todo'),
    onLater: (card) => ('choices' in card ? putOffPoint(card) : putOffProposal(card)),
    onWatches: () => {
      leaveFor('settings');
      selectItem('omac', 'watches');
    },
    onRemoveWatch: (id) => void removeWatch(id),
  };
  return <ProjectHomeView data={data} row={panel?.kind === 'project' ? panel.row : ''} away={away} />;
}

// The home page as the Agents view's item home:NAME (#1696): the project by its label, or its folder's name (an old
// address), the address then saying its label; a project no one knows gives way to the Agents.
// AWAY: a task of the project, or its launch form, is open instead: its page out of sight, its panel in place.
export function ProjectHomeItem({ name, away = false }: { name: string; away?: boolean }) {
  const projects = useSelector(settings, (state) => state.projects);
  useEffect(() => void loadSettings(), []);
  const project = projects ? projectNamed(name, projects) : undefined;
  useEffect(() => {
    if (!projects || away) return;
    if (!project) go({ item: null }, 'replace');
    else if (project.label !== name) go({ item: homeItem(String(project.label)), tab: shown().tab, thread: shown().thread }, 'replace');
  }, [projects, name, project?.label, away]);
  if (!project) return away ? null : <Loader label={t('home.loading')} />;
  return <ProjectHome key={project.path} project={project} away={away} />;
}
