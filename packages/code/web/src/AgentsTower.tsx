// omac — the Agents view as the control tower of the agents alive, every project (#1759, #2015, as
// docs/mockups/cockpit-iso.html draws it). Wide, the panel beside the rail (SidePanel.tsx, #2010) starts an agent and
// filters them: by state, by machine, by project, each with how many. The page lists them (ListDetail.tsx) and shows the
// one picked. One row per agent alive (agentList.ts towerAlive: tasks, free sessions, routines that run; the companions
// live on their project's home page): its project's icon, its title on two lines, its last action or what it waits for,
// how long it lives; Waiting on you, At work, then those finished in 24 h. The agent picked: its project, its state, its
// title and what it is at, the decision it waits for, its last steps, then its conversation, its diff, its front, Stop. A
// phone: the list, by state or by machine, an agent opened over it. The panel also leads to what is no longer alive (#2045):
// the tasks set aside, the loops (Loop.tsx) and the History (History.tsx), at the foot of a phone's list.
import { type ReactNode, createContext, useContext } from 'react';
import { go, useShown } from '@omac/cockpit/web/address.ts';
import { act } from '@omac/cockpit/web/api.ts';
import { useChat } from '@omac/cockpit/web/Chat.tsx';
import { useCardStore } from '@omac/cockpit/web/cardStore.tsx';
import { CardRun, DecisionList, pointItem, proposalItem } from '@omac/cockpit/web/DecisionList.tsx';
import { domains, launchProjects, link } from '@omac/cockpit/web/data.ts';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { AutopilotMark, useTaskAutopilot } from '@omac/cockpit/web/AutopilotMark.tsx';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { DetailEmpty, DetailHead, Fact, Facts, ListLabel, ListLoading, ListRow, useRowInSight } from '@omac/cockpit/web/ListDetail.tsx';
import { openableHere } from '@omac/cockpit/web/model.ts';
import { PanelContent, PanelGroup, PanelRow, PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import { PickMenu } from '@omac/cockpit/web/PickMenu.tsx';
import { coreProposals } from '@omac/cockpit/web/ProposalCard.tsx';
import { openUrl } from '@omac/cockpit/web/shell.ts';
import { select, selectItem } from '@omac/cockpit/web/ui.ts';
import { mailWhen } from '@omac/cockpit/web/mailbox.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import { putOffPoint, putOffProposal, useDecidePoint, useFeedPoints } from '@omac/cockpit/web/Todo.tsx';
import type { Message } from '@omac/cockpit/web/conversation/types.ts';
import { present, type Row, type Task } from '@omac/cockpit/web/types.ts';
import { type AgentList, type AgentRow, type RecapLine, type TowerBy, type TowerDone, type TowerGroup, aliveSince, aliveSpan, lastSteps, towerAlive, towerCounts, towerDone, towerGroups, towerLeft, towerLoops, towerParked } from './agentList.ts';
import { agentLine, openAgent, useAgentList, useRoutines } from './Agents.tsx';
import { unparkTask } from './actions.ts';
import { History } from './History.tsx';
import { LoopsPage } from './Loop.tsx';
import { look } from './optimistic.ts';
import { useRecapReads } from './Recap.tsx';
import { useMachineOptions } from './MachineMention.tsx';
import { showContextTab } from './TaskContext.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import '@omac/cockpit/web/Skeleton.css';
import './AgentsTower.css';

// BY: a phone's grouping. STATE and MACHINE: what the panel keeps, wide.
export type TowerUi = { by: TowerBy; project: string; open: string; state: '' | 'wait' | 'work' | 'done' | 'parked'; machine: string };
export const NO_FILTER = { project: '', state: '', machine: '', open: '' } as const;
export const towerUi = createStore<TowerUi>({ by: 'state', ...NO_FILTER });

const lastPart = (path: string) => path.replace(/\/+$/, '').split('/').pop() ?? path;

const SPAN_WORDS = {
  s: (n: number | string) => t('tower.span.s', { n }),
  min: (n: number | string) => t('tower.span.min', { n }),
  h: (n: number | string, m: number | string) => t('tower.span.h', { n, m }),
  d: (n: number | string) => t('tower.span.d', { n }),
};

// How long an agent lives, in the mockup's words: 3 s, 48 min, 1 h 05, 2 j.
export function spanText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds > 365 * 86400) return '';
  const span = aliveSpan(seconds);
  return SPAN_WORDS[span.unit](span.n, span.m);
}

// How long a row's agent has lived, said again each second on the live page (AgentsView) without the whole page being
// drawn again, as Lasted does in the chat; a demo keeps the NOW it is given.
const LiveClock = createContext(false);
function AliveFor({ row, now }: { row: AgentRow; now: number }) {
  const live = useContext(LiveClock);
  useTick(1000, live);
  return <>{spanText((live ? Date.now() / 1000 : now) - aliveSince(row))}</>;
}

const issueOf = (row: AgentRow) => (row.kind === 'task' && present(row.task?.issue) ? row.task!.issue : '');
// A row's title, its number first when it has one (#1751 …).
const titleOf = (row: AgentRow) => (issueOf(row) ? `#${issueOf(row)} ${row.title}` : row.title);
// Its kind after its project in the detail: tâche #1751, session libre, routine.
function kindOf(row: AgentRow): string {
  if (row.kind === 'free') return t('tower.kind.free');
  if (row.kind === 'routine') return t('tower.kind.routine');
  return issueOf(row) ? t('tower.kind.task', { n: issueOf(row) }) : t('tower.kind.task_plain');
}
// What a row says of it: a task set aside, since when; else its last action or what it waits for.
const lineOf = (row: AgentRow, now: number) => (row.task?.stage === 'parked' ? `${t('tower.parked')} · ${mailWhen(row.at, language(), now * 1000)}` : agentLine(row));
// The task behind a row.
const taskOf = (row: AgentRow, tasks: Task[]): Task | undefined => row.task ?? (row.path ? tasks.find((task) => task.path === row.path) : undefined);

const GROUP_NAMES: Record<string, () => string> = { wait: () => t('tower.group.wait'), work: () => t('tower.group.work'), parked: () => t('tower.parked') };

function Rows({ groups, picked, now, onOpen }: { groups: TowerGroup[]; picked: string; now: number; onOpen: (row: AgentRow) => void }) {
  return (
    <>
      {groups.map((group) => {
        const machine = group.id.startsWith('machine:') ? group.id.slice('machine:'.length) : '';
        return (
          <div key={group.id} className="ld-group">
            <ListLabel label={machine || GROUP_NAMES[group.id]()} count={group.rows.length} />
            {group.rows.map((row) => <ListRow key={row.key} id={row.key} project={row.project} title={titleOf(row)} meta={lineOf(row, now)} waits={row.waits} end={<AliveFor row={row} now={now} />} on={row.key === picked} onOpen={() => onOpen(row)} />)}
          </div>
        );
      })}
    </>
  );
}

const timeOf = (at: number) => new Date(at * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });

const titleOfDone = (one: TowerDone) => (one.number ? `#${one.number} ${one.title}` : one.title);
const endedText = (one: TowerDone, merged: boolean, time: string) => (merged
  ? one.pr ? t('tower.done_row', { pr: one.pr, time }) : t('tower.done_row_nopr', { time })
  : one.pr ? t('tower.closed_row', { pr: one.pr, time }) : t('tower.closed_row_nopr', { time }));

// « Finished in 24 h »: a row per PR merged; it opens its task while its worktree is there, else it is only read.
function Done({ done, onOpen }: { done: TowerDone[]; onOpen: (path: string) => void }) {
  if (!done.length) return null;
  return (
    <div className="ld-group">
      <ListLabel label={t('tower.done')} count={done.length} />
      {done.map((one) => <ListRow key={one.key} id={one.key} project={one.project} title={titleOfDone(one)} meta={endedText(one, true, timeOf(one.at))} onOpen={one.path ? () => onOpen(one.path) : undefined} />)}
    </div>
  );
}

// The finished tasks whose worktree is still there: each opens on its page, where it is cleaned up.
function Left({ left, now, onOpen }: { left: ReturnType<typeof towerLeft>; now: number; onOpen: (path: string) => void }) {
  if (!left.length) return null;
  return (
    <div className="ld-group">
      <ListLabel label={t('tower.left')} count={left.length} />
      {left.map((one) => <ListRow key={one.path} id={one.path} project={one.project} title={titleOfDone(one)} meta={endedText(one, one.merged, mailWhen(one.at, language(), now * 1000))} onOpen={() => onOpen(one.path)} />)}
    </div>
  );
}

// The decision the agent waits for, as a row that opens in large (DecisionList.tsx): its point (a plan, a question, a
// permission), else a proposal of its own (a merge…). Answered, what goes on is said in its place.
function Decision({ row, now }: { row: AgentRow; now: number }) {
  const points = useFeedPoints();
  const decide = useDecidePoint();
  const answered = useSelector(useCardStore(), (state) => state.answered);
  const proposals = coreProposals.useProposals().proposals;
  if (!row.path) return null;
  const point = row.waits ? points.find((one) => one.path === row.path) : undefined;
  const proposal = point ? undefined : proposals.find((one) => one.path === row.path && ((row.waits && one.state === 'pending') || !!answered[`proposal:${one.id}`]));
  const items = point ? [pointItem(point, { send: (body) => decide(point, body), onTask: () => openAgent(row), onLater: () => putOffPoint(point) })]
    : proposal ? [proposalItem(proposal.id, { root: proposal.root, at: proposal.created, onLater: () => putOffProposal(proposal) })] : [];
  return <div className="tower-dec"><DecisionList items={items} now={now} label={t('tower.waits')} /><CardRun roots={[row.root]} /></div>;
}

// What it does: its last steps, a tool and its target (✓ or ✕ once ended) or what it said.
function Trail({ messages }: { messages: Message[] }) {
  const steps = lastSteps(messages);
  if (!steps.length) return null;
  return (
    <Facts label={t('tower.what')}>
      {steps.map((step) => (step.kind === 'say'
        ? <Fact key={step.key} icon="chat"><span className="tower-say">{step.text}</span></Fact>
        : <Fact key={step.key} icon={step.result === 'ok' ? 'check' : step.result === 'failed' ? 'close' : undefined} tone={step.result === 'failed' ? 'bad' : ''}><span className="tower-step">{step.tool} <code title={step.target}>{step.target}</code></span></Fact>
      ))}
    </Facts>
  );
}
const LiveTrail = ({ path }: { path: string }) => <Trail messages={useChat(path).messages} />;

// OFFLINE: what a demo gives in place of the Core (the decision is the Core's, not drawn; the conversations by path).
type Offline = { chats: Record<string, Message[]> };
function Detail({ row, now, machine, tasks, here, offline }: { row: AgentRow; now: number; machine: string; tasks: Task[]; here: boolean; offline?: Offline }) {
  const task = taskOf(row, tasks);
  const front = task && present(task.front) && task.dev !== 'down' && openableHere(task.front, here) ? task.front : '';
  const about = [
    kindOf(row),
    row.kind === 'task' && present(task?.mode) ? task!.mode : '',
    row.kind === 'task' ? lastPart(row.root) : '',
    machine,
  ].filter(Boolean).join(' · ');
  // It is written to in its conversation (the field alone wrote blind, #1759); the decision's own button leads when it waits.
  const open = () => openAgent(row);
  const agent = task && row.state === 'working' ? task.agent || task.pane : '';
  const aside = task?.stage === 'parked';
  const autopilot = useTaskAutopilot(task);
  return (
    <div className="tower-detail" key={row.key}>
      <DetailHead project={row.project} pill={aside ? t('tower.parked') : row.waits ? t('tower.waits') : row.state === 'working' ? t('tower.group.work') : t('tower.at_rest')} tone={row.waits ? 'warn' : row.state === 'working' ? 'accent' : ''} end={<AliveFor row={row} now={now} />}>
        <span>{about}</span>
        {autopilot ? <AutopilotMark /> : null}
      </DetailHead>
      <h2 className="ld-heading"><button type="button" onClick={open}>{row.title}</button></h2>
      <p className="ld-words">{lineOf(row, now) || t('tower.no_news')}</p>
      {offline ? null : <Decision row={row} now={now} />}
      {task ? (offline ? <Trail messages={offline.chats[task.path] ?? []} /> : <LiveTrail key={task.path} path={task.path} />) : null}
      <div className="tower-acts decision-buttons">
        {aside ? <Button tone="primary" title={t('task.unpark_title')} onClick={() => void unparkTask(task)}>{t('task.unpark')}</Button> : null}
        <Button tone={row.waits || aside ? undefined : 'primary'} onClick={open}>{task && !aside ? t('tower.write') : t('tower.open_short')}</Button>
        {task ? <Button disabled={task.main === '1'} onClick={() => { showContextTab('diff'); open(); }}>{t('tower.diff')}</Button> : null}
        {task ? <Button disabled={!front} title={front || t('tower.no_front')} onClick={() => front && openUrl(front)}>{t('tower.front')}</Button> : null}
        {agent ? <Button tone="ghost" className="tower-stop" onClick={() => void act('keys', [agent, 'esc'], t('task.esc_sent'))}>{t('tower.stop')}</Button> : null}
      </div>
    </div>
  );
}

// The view, pure of where its data comes from (its demo gives its own): LIST the agents (useAgentList), TASKS the
// tasks, RECAPS the recaps kept, LOOP the loops' rows, UI its store; WIDE the screen's width unless given. TAB: the page of its panel
// shown in place of the agents, as the address says it (ON_TAB goes there); HISTORY draws the History.
export type TowerData = { list: AgentList; tasks: Task[]; recaps: RecapLine[]; loop?: Row[]; vpsLabel: string; here: boolean; loaded: boolean; projects: { root: string; project: string }[]; machines?: { name: string; online: boolean }[]; offline?: Offline };
export type TowerTab = '' | 'history' | 'loops';
export function TowerView({ data, now, ui = towerUi, wide: asked, tab = '', onTab, history }: { data: TowerData; now: number; ui?: typeof towerUi; wide?: boolean; tab?: TowerTab; onTab: (tab: TowerTab) => void; history: (wide: boolean) => ReactNode }) {
  const { list, tasks, recaps, vpsLabel, here, loaded } = data;
  const { by, project, open, state, machine } = useSelector(ui, (all) => all);
  const screenWide = useWide();
  const wide = asked ?? screenWide;
  const machineOf = (row: AgentRow) => {
    const task = taskOf(row, tasks);
    return task && present(task.worker) ? task.worker : vpsLabel || t('machines.here');
  };
  const everyone = towerAlive(list);
  const counts = towerCounts(everyone, machineOf, data.machines);
  const alive = wide ? everyone.filter((row) => (!project || row.root === project) && (!machine || machineOf(row) === machine)) : towerAlive(list, project);
  const everyParked = towerParked(list);
  const parked = wide ? everyParked.filter((row) => (!project || row.root === project) && (!machine || machineOf(row) === machine)) : towerParked(list, project);
  const setAside: TowerGroup[] = parked.length ? [{ id: 'parked', rows: parked }] : [];
  const shown = !wide || !state ? alive : state === 'done' || state === 'parked' ? [] : alive.filter((row) => row.waits === (state === 'wait'));
  // Wide, the tasks set aside have their line in the panel; a phone lists them under the others.
  const groups = wide && state === 'parked' ? setAside : [...towerGroups(shown, wide ? 'state' : by, machineOf), ...(wide ? [] : setAside)];
  const ordered = groups.flatMap((group) => group.rows);
  const finished = towerDone({ tasks, recaps, now });
  // A finished task no longer says where it ran: a machine picked lists none.
  const showsFinished = !wide || ((!state || state === 'done') && !machine);
  const done = showsFinished ? finished.filter((one) => !project || one.root === project) : [];
  const everyLeft = towerLeft({ tasks, now });
  const left = showsFinished ? everyLeft.filter((one) => !project || one.root === project) : [];
  const loops = towerLoops(data.loop ?? []);
  const loopsWaiting = loops.filter((one) => one.waits).length;
  const openTask = (path: string) => { const task = tasks.find((one) => one.path === path); if (task) look(task); select(path); };
  const waiting = alive.filter((row) => row.waits).length;
  const picked = ordered.find((row) => row.key === open) ?? (wide ? ordered[0] : undefined);
  const pickedKey = wide ? picked?.key ?? '' : '';
  const listBox = useRowInSight(pickedKey);
  const projects = [...new Map([...data.projects, ...alive.map((row) => ({ root: row.root, project: row.project }))].map((one) => [one.root, one])).values()].sort((a, b) => a.project.localeCompare(b.project));
  const pick = (key: string) => ui.set({ open: key });
  const launch = () => selectItem('agent', 'new');
  // One state at a time; a machine or a project picked again is let go.
  const show = (next: Partial<TowerUi>) => { ui.set({ ...next, open: '' }); if (tab) onTab(''); };
  const page = (next: TowerTab) => { ui.set({ open: '' }); onTab(next); };
  const listed = !tab;
  const states = [
    { id: 'wait', dot: 'warn', label: t('tower.group.wait'), count: counts.wait }, { id: 'work', dot: 'accent', label: t('tower.group.work'), count: counts.work },
    { id: 'done', dot: 'good', label: t('tower.finished'), count: finished.length + everyLeft.length },
  ] as const;
  const panel = (
    <PanelContent title={t('view.agents')}>
      <button type="button" className="sp-new" onClick={launch}><Glyph name="plus" />{t('home.launch_agent')}</button>
      <PanelRow icon="agents" label={t('tower.all')} count={everyone.length} on={listed && !state && !machine && !project} onClick={() => show(NO_FILTER)} />
      {states.map((one) => <PanelRow key={one.id} lead={<span className="tower-dot"><span className={`dot ${one.dot}`} /></span>} label={one.label} count={one.count} on={listed && state === one.id} onClick={() => show({ state: listed && state === one.id ? '' : one.id })} />)}
      {everyParked.length ? <PanelRow icon="pause" label={t('tower.parked')} count={everyParked.length} on={listed && state === 'parked'} onClick={() => show({ state: listed && state === 'parked' ? '' : 'parked' })} /> : null}
      {loops.length ? <PanelRow icon="loops" label={t('tower.loops')} count={loopsWaiting || loops.length} warn={loopsWaiting > 0} on={tab === 'loops'} onClick={() => page('loops')} /> : null}
      <PanelRow icon="later" label={t('history.title')} on={tab === 'history'} onClick={() => page('history')} />
      {counts.machines.length ? (
        <PanelGroup id="agents-machines" label={t('view.machines')}>
          {counts.machines.map((one) => <PanelRow key={one.name} icon="machine" label={one.name} count={one.online ? one.count : t('machine.offline')} on={listed && machine === one.name} onClick={() => show({ machine: listed && machine === one.name ? '' : one.name })} />)}
        </PanelGroup>
      ) : null}
      {counts.projects.length ? (
        <PanelGroup id="agents-projects" label={t('side.projects')}>
          {counts.projects.map((one) => <PanelRow key={one.root} lead={<ProjectIcon name={one.project} size={20} />} label={one.project} count={one.count} on={listed && project === one.root} onClick={() => show({ project: listed && project === one.root ? '' : one.root })} />)}
        </PanelGroup>
      ) : null}
    </PanelContent>
  );
  if (tab) {
    const pageProps = { loops, loaded, open, wide, onOpen: (root: string) => ui.set({ open: root }), onBack: () => page('') };
    return <div className="tower-frame">{wide ? panel : null}{tab === 'history' ? history(wide) : <LoopsPage {...pageProps} tasks={data.offline ? tasks : undefined} />}</div>;
  }
  const filters = (
    <>
      <span className="tower-proj">
        <PickMenu label={t('agentlist.filter')} icon="filter" value={project} picks={[{ value: '', label: t('agentlist.filter.all') }, ...projects.map((one) => ({ value: one.root, label: one.project }))]} onPick={(root) => ui.set({ project: root, open: '' })} />
      </span>
      <div className="tower-seg" role="radiogroup" aria-label={t('tower.group_by')}>
        {(['state', 'machine'] as const).map((one) => (
          <button key={one} type="button" role="radio" aria-checked={by === one} className={by === one ? 'on' : undefined} onClick={() => ui.set({ by: one })}>{one === 'state' ? t('tower.by_state') : t('tower.by_machine')}</button>
        ))}
      </div>
    </>
  );
  const listPane = (
    <aside ref={listBox} className="ld-list tower-list" aria-label={t('view.agents')}>
      {!loaded ? <ListLoading label={t('agentlist.loading')} /> : <Rows groups={groups} picked={pickedKey} now={now} onOpen={wide ? (row) => pick(row.key) : openAgent} />}
      {loaded && !ordered.length && !done.length && !left.length ? <p className="tower-none">{t('tower.empty')}</p> : null}
      <Done done={done} onOpen={openTask} />
      <Left left={left} now={now} onOpen={openTask} />
      {wide || !loaded ? null : (
        <div className="ld-group">
          {loops.length ? <ListRow id="loops" lead={<Glyph name="loops" />} title={t('tower.loops')} waits={loopsWaiting > 0} meta={loopsWaiting ? t('tower.waits') : undefined} end={loops.length} onOpen={() => page('loops')} /> : null}
          <ListRow id="history" lead={<Glyph name="later" />} title={t('history.title')} onOpen={() => page('history')} />
        </div>
      )}
    </aside>
  );
  const detail = picked ? <Detail row={picked} now={now} machine={machineOf(picked)} tasks={tasks} here={here} offline={data.offline} /> : null;
  if (!wide && picked) {
    return (
      <div className="tower-frame">
        <div className="tower open">
          <button type="button" className="mail-back tower-back" onClick={() => pick('')}><Glyph name="back" />{t('view.agents')}</button>
          <section className="ld-detail">{detail}</section>
        </div>
      </div>
    );
  }
  if (!wide) {
    return (
      <div className="tower-frame">
        <div className="tower">
          <header className="view-bar tower-bar">
            <h1>{t('view.agents')}</h1>
            <span className="tower-sum"><b>{alive.length}</b> {t('tower.alive')} · <b className="w">{waiting}</b> {waiting === 1 ? t('tower.waiting_one') : t('tower.waiting_other')}</span>
            <span className="tower-spacer" />{filters}
          </header>
          {listPane}
        </div>
      </div>
    );
  }
  return (
    <div className="tower-frame">
      {panel}
      <div className="tower wide">
        <header className="view-bar ld-bar">
          <PanelToggle />
          <h1>{t('view.agents')}</h1>
          <span className="tower-sum">{everyone.length} {t('tower.alive')}</span>
          <span className="tower-spacer" />
          <Button tone="primary" onClick={launch}><Glyph name="plus" />{t('home.launch_agent')}</Button>
        </header>
        <div className="ld-body">
          {listPane}
          <section className="ld-detail">{detail ?? (loaded ? <DetailEmpty title={everyone.length ? t('tower.none_here') : t('tower.empty')} note={everyone.length ? undefined : t('tower.empty_note')} /> : null)}</section>
        </div>
      </div>
    </div>
  );
}

export function AgentsView() {
  const routines = useRoutines();
  const list = useAgentList(routines);
  const tasks = useSelector(domains, (state) => state.tasks);
  const vpsLabel = useSelector(domains, (state) => state.vpsLabel);
  const here = useSelector(domains, (state) => state.here);
  const loaded = useSelector(link, (state) => state.loaded);
  const loop = useSelector(domains, (state) => state.loop);
  const { tab } = useShown();
  const recaps = useRecapReads('').data ?? NO_RECAPS;
  const machines = useMachineOptions('').map((one) => ({ name: one.here ? vpsLabel || t('machines.here') : one.name, online: one.online }));
  useTick(60000);
  return (
    <LiveClock.Provider value>
      <TowerView data={{ list, tasks, recaps, loop, vpsLabel, here, loaded, projects: launchProjects(), machines }} now={Date.now() / 1000}
        tab={tab === 'history' || tab === 'loops' ? tab : ''} onTab={(next) => go({ tab: next, source: 'all', mail: '' }, next ? 'push' : 'close')} history={(wide) => <History wide={wide} />} />
    </LiveClock.Provider>
  );
}
const NO_RECAPS: RecapLine[] = [];
