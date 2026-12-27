import { Skeleton } from './Skeleton.tsx';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { api, noAnswer, toast } from './api.ts';
import { Button } from './Button.tsx';
import { allDomains, currentWorkspace, domains, jobs, workspacePick } from './data.ts';
import { usePoll } from './hooks.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { KeyLine, Line, LinesHead } from './Lines.tsx';
import { WorkDots } from './Loader.tsx';
import { bandOf, barTone, defaultMachine, lateMachines, machineState, panelAgents, poolGap, poolView, workingAgents, workersAlert, type MachineFacts, type MachineState, type PoolStatus } from './machinesTable.ts';
import { companionAsleepSince, duration } from './model.ts';
import { isOrchestrator } from './orchestrators.ts';
import { health, loadHealth, pendingUpdate, startUpdate, updateJobOf, updating, type HealthData } from './panels.ts';
import { serverMemory, type ServerMemory, type SessionMemory, workspaceResources } from './resources.ts';
import { settingCall } from './settings.ts';
import { createStore, useSelector } from './store.ts';
import { EXTENSION, type MachineNote } from './extend.tsx';
import { Console } from './Top.tsx';
import type { Commit, Task } from './types.ts';
import { select } from './ui.ts';
import { DEFAULT_WORKSPACE, type Workspaces, workspaceById } from './workspace.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import { PanelToggle } from './SidePanel.tsx';
import './Machines.css';

// The Machines view (#1182, #1772, docs/WORKERS.md § 9): one table of the machines, this server first, then each paired worker,
// read from GET /api/workers and GET /api/health, and the machine picked in a panel; a worker's omac updated by the order
// update (POST /api/workers/update), its pool of plugins and skills aligned by the order pool-align (#1813, POST /api/workers/pool-align). This server's own update lives in its panel (#1292: update or restart, the rollback), and
// Update all updates it then has every worker follow it (POST /api/update with workers).

export type OmacVersion = { commit?: string; date?: string };
export type WorkerInventory = {
  protocol?: number; omac?: OmacVersion; gh?: string; versions?: Record<string, string>;
  load?: { sessions?: number; agents?: number; memoryMb?: number | null; totalMb?: number | null; full?: boolean; why?: string; ageSeconds?: number };
  health?: { cpu: number | null; memory: number | null; disk: number | null; level: 'ok' | 'warn' | 'bad'; host?: string; os?: string };
  pool?: PoolStatus | null;
};
// The room of a machine as the Core decides a start on it (#1202, packages/workers/core/workers.ts machineRooms): 'local' is this server.
export type Room = { machine: string; state: 'free' | 'full' | 'none'; why: string; availableMb: number | null; totalMb: number | null; agents: number; limit?: number | null };
export type UpdateOrder = { id: string; state: 'pending' | 'done'; code: number | null; out: string; args?: string[] };
export type WorkerEntry = { name: string; seenAt: number; online: boolean; inventory: WorkerInventory; update: UpdateOrder | null; poolAlign?: UpdateOrder | null; updateWanted?: number; slice?: AgentsSlice | null };
// The agents' slice of a machine (#1790, packages/agents/core/agentsSlice.ts): what its agents use together, in MB, under
// which limits (null: none), their CPU in % of one core; or why its agents run unbounded.
export type AgentsSlice = { state: 'on'; memoryMb: number | null; highMb: number | null; maxMb: number | null; weight: number | null; active: boolean; cpu: number | null } | { state: 'off'; why: string };
// This server's update as its card says it (#1292): what is to pull or to restart, the commit a rollback goes back to, and the
// update running or failed.
export type ServerUpdate = { behind: number; restart: number; pending: Commit[]; pulled: Commit[]; rollback: string; busy: boolean; status: string; error: string; output: string };
// offlineWarn: how long a machine is only shown offline before it is warned of (#1816, the Core's DEFAULT_OFFLINE_WARN_SECONDS).
export type Here = { omac: OmacVersion; protocol: number; silent: number; lost: number; offlineWarn: number; gh?: string; versions?: Record<string, string> };
// since: when its agent started (epoch seconds); companion: a project's companion, asleep while it sleeps (#1772).
export type MachineTask = { path: string; project: string; issue: string; title: string; working: boolean; since?: string; companion?: boolean; asleep?: boolean };
// A start that waits for its worker (#1964, the Core's pendingStarts): its task (ROOT#NUMBER, or ROOT#free-…), when it was asked.
export type PendingStart = { task: string; worker: string; at: number; title: string; sent?: boolean };
export type Heartbeat = 'live' | 'silent' | 'lost' | 'never';
type Tone = 'good' | 'warn' | 'bad' | 'accent' | 'dim';

const MISSING = '—';
const REFRESH_MS = 10000;
const ALERT_REFRESH_MS = 60000;

export function heartbeatOf(seenAt: number, now: number, here: Pick<Here, 'silent' | 'lost'>): Heartbeat {
  if (!seenAt) return 'never';
  const quiet = now - seenAt;
  return quiet >= here.lost ? 'lost' : quiet >= here.silent ? 'silent' : 'live';
}

// What sets a worker apart from this server: another protocol (its heartbeat is refused), no version said (an omac from
// before #1182), an older or newer omac; nothing when it runs the same. REFUSED when no task can start there because of it
// (versionRefusal, packages/workers/core/workers.ts): one on another commit takes tasks (#1999).
export type VersionGap = { tone: Tone; text: string; refused: boolean };
export function versionGap(inventory: WorkerInventory, here: Here): VersionGap | null {
  if (inventory.protocol !== undefined && inventory.protocol !== here.protocol) return { tone: 'bad', text: t('machines.gap.protocol', { worker: inventory.protocol, here: here.protocol }), refused: true };
  if (!inventory.omac?.commit) return { tone: 'warn', text: t('machines.gap.unknown'), refused: true };
  if (!here.omac.commit || inventory.omac.commit === here.omac.commit) return null;
  const older = !!inventory.omac.date && !!here.omac.date && Date.parse(inventory.omac.date) < Date.parse(here.omac.date);
  return { tone: 'warn', text: older ? t('machines.gap.older') : t('machines.gap.other'), refused: false };
}

// The gap of a worker to this server (#1186), for the card of its task or of a start it refused.
export function useWorkerGap(worker: string | undefined): VersionGap | null {
  const data = useSelector(machines, (state) => state.data);
  useEffect(() => {
    if (worker && worker !== '-') void loadMachines();
  }, [worker]);
  const entry = worker ? data?.workers.find((listed) => listed.name === worker) : undefined;
  return entry && data ? versionGap(entry.inventory, data.here) : null;
}

// What a task's card says of its worker's pool (#1813): the plugins and skills it lacks, '' when complete or unknown.
export function useWorkerPool(worker: string | undefined): string {
  const data = useSelector(machines, (state) => state.data);
  const entry = worker && worker !== '-' ? data?.workers.find((listed) => listed.name === worker) : undefined;
  return poolGap(entry?.inventory.pool);
}

const answerOf = (out: string): { result?: { commit?: string }; error?: string } => {
  try {
    return JSON.parse(out.trim().split('\n').pop() ?? '');
  } catch {
    return {};
  }
};

// The last update asked, as the card says it: waiting for the worker's next poll, done (the version it pulled), or failed.
export function updateState(order: UpdateOrder | null): { tone: Tone; text: string; working: boolean } | null {
  if (!order) return null;
  if (order.state === 'pending') return { tone: 'accent', text: t('machines.update.pending'), working: true };
  const answer = answerOf(order.out);
  if (order.code === 0) return { tone: 'good', text: t('machines.update.done', { commit: shortCommit(answer.result?.commit) }), working: false };
  return { tone: 'bad', text: t('machines.update.failed', { error: (answer.error ?? order.out).replace(/^refused: /, '') || MISSING }), working: false };
}

// An update all waiting for this worker (#1292): sent once the server is back on its new commit, when its last agent stops,
// or at its next contact when it is off.
export function wantedState(worker: WorkerEntry, beat: Heartbeat, busy: boolean): { tone: Tone; text: string; when: string } | null {
  if (!worker.updateWanted || worker.update?.state === 'pending') return null;
  const when = beat !== 'live' ? t('machines.wanted.contact') : busy ? t('machines.wanted.agent') : t('machines.wanted.server');
  return { tone: 'accent', text: t('machines.wanted'), when };
}

// A worker from before the order update (#1184): its inventory does not say its omac, or it refused update as an order it
// does not know. It is updated once by hand on the machine; the button waits for that.
export function needsManualUpdate(inventory: WorkerInventory, order: UpdateOrder | null, gap: { tone: Tone } | null): boolean {
  const refused = order?.state === 'done' && order.code === 2 && /not an order a worker runs/.test(order.out);
  return !inventory.omac?.commit || (refused && gap !== null);
}

const shortCommit = (commit: string | undefined) => (commit ? commit.slice(0, 7) : MISSING);
const dayOf = (date: string | undefined) => (date ? new Date(date).toLocaleDateString(language() || [], { day: 'numeric', month: 'short' }) : '');
// Gigabytes as the view writes them: one decimal, in the reader's language (7,5 Go).
const gb = (mb: number) => (mb / 1024).toLocaleString(language() || undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const gbOf = (mb: number) => t('health.gb', { n: gb(mb) });
const percentOf = (ratio: number | null | undefined) => (ratio === undefined || ratio === null ? MISSING : `${Math.round(ratio * 100)} %`);
const STATE_TONES: Record<MachineState, string> = { online: 'good', loaded: 'warn', lost: '' };
const stateWord = (state: MachineState) => ({ online: t('machines.state.online'), loaded: t('machines.state.loaded'), lost: t('machines.state.lost') })[state];

// How long an agent has been on its task: 18 min, 1 h 04, 2 j.
function spent(since: string | undefined, now: number): string {
  const seconds = since ? Math.max(0, Math.floor(now - Number(since))) : -1;
  if (seconds < 0) return '';
  if (seconds < 3600) return t('time.minutes', { n: Math.max(1, Math.floor(seconds / 60)) });
  if (seconds < 86400) return t('machines.agent.hm', { h: Math.floor(seconds / 3600), m: String(Math.floor((seconds % 3600) / 60)).padStart(2, '0') });
  return t('time.days', { n: Math.floor(seconds / 86400) });
}

// A row of the table and the panel it opens: this server (id '') or a paired worker, with what both show of it.
export type Machine = MachineFacts & {
  server: boolean; kind: string; workspace: string; host: string; os: string;
  cpu: number | null; memory: number | null; disk: number | null;
  agents: number; limit: number | null; tasks: MachineTask[]; starts?: PendingStart[];
  omac: OmacVersion; protocol: number | undefined; gap: { tone: Tone; text: string } | null;
  freeMb: number | null; totalMb: number | null; gh: string; claude: string; worker: WorkerEntry | null; slice?: AgentsSlice | null;
};

// How full a resource is: its share over a thin bar, orange then red as it fills. LEAD: the figure first, its name under it.
function Gauge({ label, ratio, lead = false }: { label: string; ratio: number | null; lead?: boolean }) {
  return (
    <span className="m-gauge" title={`${label} ${percentOf(ratio)}`}>
      {lead ? <><b>{percentOf(ratio)}</b>{label}</> : `${label} ${percentOf(ratio)}`}
      <Bar ratio={ratio} />
    </span>
  );
}
const Bar = ({ ratio }: { ratio: number | null }) => <i className="m-bar"><i className={barTone(ratio)} style={{ width: `${Math.round((ratio ?? 0) * 100)}%` }} /></i>;

function Gauges({ machine, lead = false }: { machine: Machine; lead?: boolean }) {
  return (
    <span className="m-gauges">
      <Gauge label={t('machines.col.cpu')} ratio={machine.cpu} lead={lead} />
      <Gauge label={lead ? t('machines.col.memory') : t('machines.col.memory_short')} ratio={machine.memory} lead={lead} />
      <Gauge label={t('machines.col.disk')} ratio={machine.disk} lead={lead} />
    </span>
  );
}

const seenWord = (machine: Machine) => (machine.server ? t('machines.seen.here') : machine.seenAt ? t('machines.seen', { ago: duration(String(machine.seenAt)) }) : t('machines.seen.never'));

function Row({ machine, on, onPick }: { machine: Machine; on: boolean; onPick: () => void }) {
  const lost = machine.state === 'lost';
  const gap = poolGap(machine.worker?.inventory.pool);
  return (
    <button type="button" className={`m-row${on ? ' on' : ''}${lost ? ' off' : ''}`} aria-pressed={on} onClick={onPick}>
      <span className={`dot ${STATE_TONES[machine.state]}`} role="img" aria-label={stateWord(machine.state)} title={`${stateWord(machine.state)} · ${seenWord(machine)}`} />
      <span className="m-name">
        <b>{machine.name}{gap ? <small className="m-pool-mark" title={gap}>{t('machines.pool.mark')}</small> : null}</b>
        <small>{[machine.kind, machine.workspace].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="m-num" title={tn('machines.room.agents', machine.agents)}>{lost ? '' : machine.limit ? `${machine.agents} / ${machine.limit}` : machine.agents}</span>
      {lost ? <span className="m-num m-away">{machine.seenAt ? t('machines.offline_since', { age: duration(String(machine.seenAt)) }) : t('machines.seen.never')}</span> : <Gauges machine={machine} />}
      <span className="m-ver"><code title={machine.omac.commit}>{shortCommit(machine.omac.commit)}</code><small>{machine.late || machine.blocked ? t('machines.late') : t('machines.version.current')}</small></span>
    </button>
  );
}

// The server's memory cut by workspace (#1689), under the table: one stacked bar and its legend.
export type SpaceShare = { id: string; name: string; color: number; mb: number; sessions: number; machines: string[] };
function SpacesMemory({ spaces, memory }: { spaces: SpaceShare[]; memory: ServerMemory }) {
  const width = (mb: number) => `${memory.totalMb > 0 ? (mb / memory.totalMb) * 100 : 0}%`;
  const color = (one: SpaceShare) => ({ '--c': `var(--project-${one.color % 15})` }) as CSSProperties;
  return (
    <section className="m-ws" aria-label={t('machines.ws.title')}>
      <LinesHead title={t('machines.ws.title')} count={t('machines.ws.free', { free: gbOf(memory.freeMb), total: gb(memory.totalMb) })} />
      <div className="m-wsbar" role="img" aria-label={spaces.map((one) => `${one.name} ${gbOf(one.mb)}`).join(', ')}>
        {spaces.map((one) => one.mb ? <i key={one.id} style={{ ...color(one), width: width(one.mb) }} title={`${one.name} · ${gbOf(one.mb)}`} /> : null)}
        {memory.otherMb ? <i className="rest" style={{ width: width(memory.otherMb) }} title={t('machines.resources.other', { size: gbOf(memory.otherMb) })} /> : null}
      </div>
      <div className="m-wsleg">
        {spaces.map((one) => (
          <span key={one.id}>
            <i style={color(one)} />{one.name} <b>{gbOf(one.mb)}</b>
            <small>{[tn('machines.resources.sessions', one.sessions), one.machines.join(', ')].filter(Boolean).join(' · ')}</small>
          </span>
        ))}
        <span><i className="rest" />{t('machines.resources.other_name')} <b>{gbOf(memory.otherMb)}</b></span>
      </div>
    </section>
  );
}

const LIMIT_MAX = 99;
function Stepper({ limit, onLimit }: { limit: number | null; onLimit: (limit: number | null) => void }) {
  return (
    <span className="m-step">
      <button type="button" aria-label={t('machines.limit.less')} disabled={!limit} onClick={() => onLimit(limit && limit > 1 ? limit - 1 : null)}>−</button>
      <b>{limit ? String(limit) : t('machines.limit.none')}</b>
      <button type="button" aria-label={t('machines.limit.more')} disabled={(limit ?? 0) >= LIMIT_MAX} onClick={() => onLimit((limit ?? 0) + 1)}>+</button>
    </span>
  );
}

// The agents' slice (#1790): what all the machine's agents and what they run use together, against the slice's limit (or
// the machine's memory), their CPU and its weight; on a machine without it, why its agents run unbounded.
function SliceBlock({ slice, totalMb }: { slice: AgentsSlice; totalMb: number | null }) {
  if (slice.state === 'off') {
    return (
      <div className="m-sec">
        <LinesHead title={t('machines.slice')} />
        <p className="ln-note">{t('machines.slice.off', { why: slice.why })}</p>
      </div>
    );
  }
  const limit = slice.maxMb ?? totalMb;
  const ratio = slice.memoryMb !== null && limit ? Math.min(1, slice.memoryMb / limit) : null;
  const used = slice.memoryMb === null ? MISSING
    : slice.maxMb ? t('machines.slice.of_max', { used: gbOf(slice.memoryMb), max: gbOf(slice.maxMb) }) : gbOf(slice.memoryMb);
  return (
    <div className="m-sec">
      <LinesHead title={t('machines.slice')} />
      <div className="m-slice" title={t('machines.slice.title')}>
        <div className="m-slice-h"><b>{used}</b><span>{percentOf(ratio)}</span></div>
        <Bar ratio={ratio} />
      </div>
      <KeyLine label={t('machines.slice.slows')}><b>{slice.highMb ? gbOf(slice.highMb) : t('machines.limit.none')}</b></KeyLine>
      <KeyLine label={t('machines.col.cpu')}><b>{[slice.cpu === null ? MISSING : t('machines.slice.cpu', { n: slice.cpu }), slice.weight ? t('machines.slice.weight', { n: slice.weight }) : ''].filter(Boolean).join(' · ')}</b></KeyLine>
    </div>
  );
}

// What the panel says of a worker's omac: older (or another, or unknown) than the server's, or its protocol refused; then when
// it updates (startHeld and sendOrders, packages/workers/core/workers.ts), or that its update failed: tasks start there anyway.
function versionNote(machine: Machine, here: Here): MachineNote | null {
  if (!machine.gap) return null;
  const title = machine.blocked ? t('machines.note.protocol') : t('machines.note.older');
  const busy = machine.tasks.filter((task) => task.working).map((task) => `${task.project} #${task.issue}`);
  const update = machine.worker?.update;
  const failed = update?.state === 'done' && update.code !== 0 && !!here.omac.commit && update.args?.[0] === here.omac.commit;
  const sub = machine.state === 'lost' ? t('machines.note.on_return')
    : machine.worker && needsManualUpdate(machine.worker.inventory, machine.worker.update, machine.gap) ? t('machines.update.manual')
    : failed ? t('machines.note.update_failed')
    : machine.worker?.updateWanted && busy.length ? t('machines.note.after_agents')
    : busy.length ? t('machines.update.busy', { tasks: busy.join(', ') }) : t('machines.note.before_next');
  return { tone: machine.blocked ? 'bad' : 'warn', title, sub };
}

function NoteBand({ note }: { note: MachineNote }) {
  return (
    <div className={`m-note ${note.tone}`} role="status">
      <span className="m-ni"><Glyph name="alert" /></span>
      <div><b>{note.title}</b><small>{note.sub}</small></div>
      {note.action ? <Button tone="ghost" className="m-btn" onClick={note.action.run}>{note.action.label}</Button> : null}
    </div>
  );
}

function AgentLine({ task, now }: { task: MachineTask; now: number }) {
  const state = task.companion ? t('machines.agent.companion') : task.working ? t('machines.agent.working') : t('machines.agent.waiting');
  return <Line lead={<ProjectIcon name={task.project} size={20} labelled />} title={task.title || task.project} sub={state} end={task.asleep ? t('machines.agent.asleep') : spent(task.since, now)} onClick={() => select(task.path)} />;
}

// A start that still waits for this machine (#1964): what it is, since when, and Cancel.
function StartLine({ start, now, onCancel }: { start: PendingStart; now: number; onCancel: (task: string) => void }) {
  const cut = start.task.lastIndexOf('#');
  const project = start.task.slice(0, cut).split('/').pop() ?? '';
  const number = /^[0-9]+$/.test(start.task.slice(cut + 1)) ? start.task.slice(cut) : '';
  const name = [number, start.title].filter(Boolean).join(' ') || project;
  return (
    <Line lead={<ProjectIcon name={project} size={20} labelled />} title={name}
      end={<>{spent(String(start.at), now)}<Button tone="ghost" className="m-btn" aria-label={t('machines.start.cancel_of', { name })} onClick={() => onCancel(start.task)}>{t('ask.cancel')}</Button></>} />
  );
}

// The pool block (#1813): a worker's Claude plugins and skills against the server's, what it lacks or failed and why, what was
// kept as found; Align runs the alignment again.
function PoolBlock({ worker, aligning, onAlign }: { worker: WorkerEntry; aligning: boolean; onAlign: (name: string) => void }) {
  const view = poolView(worker.inventory.pool, worker.poolAlign);
  if (!view) return null;
  const lines = view.state === 'aligning' ? [] : [
    ...view.failed.map((one) => ({ tone: 'bad', item: one.item, why: one.reason })),
    ...view.missing.map((item) => ({ tone: 'warn', item, why: '' })),
  ];
  const title = view.state === 'aligning' ? <span className="m-busy"><WorkDots />{t('machines.pool.aligning')}</span>
    : view.state === 'missing' ? t('machines.pool.missing', { items: view.missing.join(', ') })
    : view.state === 'failed' ? t('machines.pool.failed') : view.state === 'never' ? t('machines.pool.never') : t('machines.pool.ok');
  return (
    <div className="m-sec">
      <LinesHead title={t('machines.pool')} />
      <div className="m-upd m-pool">
        <span className={`m-pool-st ${view.tone}`} aria-hidden="true"><Glyph name={view.state === 'ok' ? 'check' : 'alert'} /></span>
        <div>
          <b>{title}</b>
          {worker.inventory.pool?.at && view.state !== 'aligning' ? <small>{t('machines.seen', { ago: duration(String(worker.inventory.pool.at)) })}</small> : null}
        </div>
        <Button tone={view.state === 'ok' ? 'ghost' : 'primary'} className="m-btn" title={t('machines.pool.title')} disabled={aligning || view.state === 'aligning' || !worker.online} onClick={() => onAlign(worker.name)}>
          {t('machines.pool.align')}
        </Button>
      </div>
      {lines.length ? (
        <ul className="m-pool-list">
          {lines.map((line) => <li key={`${line.tone}${line.item}`} className={line.tone}><code>{line.item}</code>{line.why ? <small>{line.why}</small> : null}</li>)}
        </ul>
      ) : null}
      {view.kept.length && view.state !== 'aligning' ? <p className="ln-note">{t('machines.pool.kept', { items: view.kept.map((item) => item.replace(/^skill /, '')).join(', ') })}</p> : null}
    </div>
  );
}

// The Version block: this server restarts (or updates and restarts when commits wait); a worker behind updates.
function VersionBlock({ machine, here, server, asking, onUpdate, onUpdateServer, onRollback }: {
  machine: Machine; here: Here; server: ServerUpdate; asking: boolean; onUpdate: (name: string) => void; onUpdateServer: () => void; onRollback: () => void;
}) {
  const [shown, setShown] = useState(false);
  const order = machine.worker ? updateState(machine.worker.update) : null;
  const wanted = machine.worker && !order?.working ? wantedState(machine.worker, machine.state === 'lost' ? 'lost' : 'live', machine.tasks.some((task) => task.working)) : null;
  const current = [t('machines.version.current'), dayOf(machine.omac.date), machine.protocol !== undefined ? t('machines.protocol', { n: machine.protocol }) : ''].filter(Boolean).join(' · ');
  let small: ReactNode = current;
  let action: ReactNode = null;
  if (machine.server) {
    if (server.busy) small = <span className="m-busy"><WorkDots />{server.status}</span>;
    else if (server.error) small = <span className="m-bad">{server.error}</span>;
    else if (server.behind) small = tn('machines.version.behind', server.behind);
    else if (server.restart) small = t('update.stale');
    action = (
      <Button tone={server.behind || server.restart ? 'primary' : 'ghost'} className="m-btn" disabled={server.busy} onClick={onUpdateServer}>
        {server.behind ? t('machines.update') : t('machines.restart')}
      </Button>
    );
  } else {
    if (order?.working) small = <span className="m-busy"><WorkDots />{order.text}</span>;
    else if (wanted) small = `${wanted.text} · ${wanted.when}`;
    else if (order && order.tone === 'bad') small = <span className="m-bad">{order.text}</span>;
    else if (machine.gap) small = t('machines.version.server_on', { commit: shortCommit(here.omac.commit) });
    const manual = machine.worker ? needsManualUpdate(machine.worker.inventory, machine.worker.update, machine.gap) : false;
    if (machine.gap && !wanted) action = (
      <Button tone="primary" className="m-btn" disabled={asking || !!order?.working || manual || machine.blocked || !machine.seenAt} onClick={() => onUpdate(machine.id)}>{t('machines.update')}</Button>
    );
  }
  return (
    <div className="m-sec">
      <LinesHead title={t('machines.version')} />
      <div className="m-upd">
        <div><b>omac <code title={machine.omac.commit}>{shortCommit(machine.omac.commit)}</code></b><small>{small}</small></div>
        {action}
      </div>
      {machine.server && (server.rollback || (server.error && server.output)) && !server.busy ? (
        <div className="m-more">
          {server.error && server.output ? <button type="button" className="m-link" onClick={() => setShown(!shown)}>{t('update.output')}</button> : null}
          {server.rollback ? (
            <button type="button" className="m-link" title={t('machines.rollback.title', { commit: server.rollback })} onClick={() => { if (window.confirm(t('machines.rollback.confirm', { commit: server.rollback }))) onRollback(); }}>
              {t('machines.rollback', { commit: server.rollback })}
            </button>
          ) : null}
        </div>
      ) : null}
      {machine.server && server.output && shown ? <Console output={server.output} /> : null}
    </div>
  );
}

function Panel({ machine, here, server, asking, aligning, now, notes, onClose, onUpdate, onUpdateServer, onRollback, onLimit, onAlign, onCancelStart }: {
  machine: Machine; here: Here; server: ServerUpdate; asking: boolean; aligning: boolean; now: number; notes: MachineNote[]; onClose: () => void;
  onUpdate: (name: string) => void; onUpdateServer: () => void; onRollback: () => void; onLimit: (name: string, limit: number | null) => void; onAlign: (name: string) => void; onCancelStart: (task: string) => void;
}) {
  const lost = machine.state === 'lost';
  // Its starts wait for its return or its update; else it was given them all and is making them (#1999).
  const waiting = lost || !!machine.starts?.some((start) => !start.sent);
  const { working, asleep } = panelAgents(machine.tasks);
  const [showAsleep, setShowAsleep] = useState(false);
  const shown = machine.server ? notes : [versionNote(machine, here)].filter((one): one is MachineNote => !!one);
  // A pool that lacks something is said above the agents, where it is seen; an aligned one sits with the version.
  const poolAhead = !!machine.worker && ['failed', 'missing'].includes(poolView(machine.worker.inventory.pool, machine.worker.poolAlign)?.state ?? '');
  const memory = machine.freeMb === null ? MISSING
    : lost ? t('machines.memory.last', { free: gbOf(machine.freeMb) })
    : machine.totalMb ? t('machines.ws.free', { free: gbOf(machine.freeMb), total: gb(machine.totalMb) }) : gbOf(machine.freeMb);
  return (
    <aside className="m-detail" aria-label={machine.name}>
      <header className="m-dh">
        <button type="button" className="m-back" onClick={onClose}><Glyph name="back" />{t('view.machines')}</button>
        <h2>{machine.name}</h2>
        <p>{[stateWord(machine.state), machine.os, machine.host !== machine.name ? machine.host : '', machine.server ? '' : seenWord(machine)].filter(Boolean).join(' · ')}</p>
      </header>
      {shown.map((note) => <NoteBand key={note.title} note={note} />)}
      {lost ? null : <Gauges machine={machine} lead />}
      {machine.worker && poolAhead ? <PoolBlock worker={machine.worker} aligning={aligning} onAlign={onAlign} /> : null}
      <div className="m-sec">
        <LinesHead title={t('machines.agents')} count={working.length || ''} />
        {working.map((task) => <AgentLine key={task.path} task={task} now={now} />)}
        {asleep.length ? (
          <>
            <button type="button" className={`m-asleep${showAsleep ? ' open' : ''}`} aria-expanded={showAsleep} onClick={() => setShowAsleep(!showAsleep)}>
              <Glyph name="moon" />{tn('machines.panel.asleep', asleep.length)}<Glyph name="chevron" />
            </button>
            {showAsleep ? asleep.map((task) => <AgentLine key={task.path} task={task} now={now} />) : null}
          </>
        ) : null}
        {machine.tasks.length ? null : <p className="ln-note">{t('machines.panel.none')}</p>}
      </div>
      {machine.starts?.length ? (
        <div className="m-sec">
          <LinesHead title={waiting ? t('machines.panel.starts') : t('machines.panel.starting')} count={machine.starts.length} />
          {machine.starts.map((start) => <StartLine key={start.task} start={start} now={now} onCancel={onCancelStart} />)}
          {waiting ? <p className="ln-note">{lost ? t('machines.start.on_return') : t('machines.start.on_update')}</p> : null}
        </div>
      ) : null}
      {machine.slice && !lost ? <SliceBlock slice={machine.slice} totalMb={machine.totalMb} /> : null}
      <div className="m-sec">
        <LinesHead title={t('machines.panel.settings')} />
        <KeyLine label={t('machines.limit')}><Stepper limit={machine.limit} onLimit={(limit) => onLimit(machine.id, limit)} /></KeyLine>
        <KeyLine label={t('machines.panel.space')}><b>{machine.workspace || MISSING}</b></KeyLine>
        <KeyLine label={t('machines.panel.github')}><b>{machine.gh || MISSING}</b></KeyLine>
        <KeyLine label="Claude Code"><code>{machine.claude || MISSING}</code></KeyLine>
        <KeyLine label={t('machines.col.memory')}><b>{memory}</b></KeyLine>
      </div>
      {machine.worker && !poolAhead ? <PoolBlock worker={machine.worker} aligning={aligning} onAlign={onAlign} /> : null}
      <VersionBlock machine={machine} here={here} server={server} asking={asking} onUpdate={onUpdate} onUpdateServer={onUpdateServer} onRollback={onRollback} />
    </aside>
  );
}

// The view, pure (its demo shows it): the bar, the band when a machine is offline too long or blocked, one table of the machines (this
// server first), the server's memory by workspace, and the machine picked in a panel on the right (#1772). PICKED: the
// machine shown first, its panel open (a demo); without it, defaultMachine's.
export function MachinesView({ here, machines: rows, spaces = [], memory = null, server, now, serverNotes = [], placement = '', preferred = '', asking = '', aligning = '', picked: pickedFirst, onUpdate, onUpdateAll, onUpdateServer, onRollback, onLimit = () => undefined, onAdd = () => undefined, onAlign = () => undefined, onCancelStart = () => undefined }: {
  here: Here; machines: Machine[]; spaces?: SpaceShare[]; memory?: ServerMemory | null; server: ServerUpdate; now: number; serverNotes?: MachineNote[];
  placement?: string; preferred?: string; asking?: string; aligning?: string; picked?: string;
  onUpdate: (name: string) => void; onUpdateAll: () => void; onUpdateServer: () => void; onRollback: () => void; onLimit?: (name: string, limit: number | null) => void; onAdd?: () => void; onAlign?: (name: string) => void; onCancelStart?: (task: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(pickedFirst ?? null);
  const [opened, setOpened] = useState(pickedFirst !== undefined);
  const pickedId = picked !== null && rows.some((row) => row.id === picked) ? picked : defaultMachine(rows, preferred);
  const machine = rows.find((row) => row.id === pickedId);
  const band = bandOf(rows, placement, now, here.offlineWarn);
  const late = lateMachines(rows);
  const online = rows.filter((row) => row.state !== 'lost').length;
  const agents = rows.reduce((sum, row) => sum + row.agents, 0);
  const pick = (id: string) => { setPicked(id); setOpened(true); };
  const lateTitle = late.length ? tn('machines.update_all.late', late.length, { names: late.map((one) => (one.away ? t('machines.update_all.away', { name: one.name }) : one.name)).join(', ') }) : t('machines.update_all.title');
  return (
    <div className={`m-view${opened ? ' m-opened' : ''}`}>
      <div className="view-bar ld-bar">
        <PanelToggle />
        <h1>{t('view.machines')}</h1>
        <span className="m-sum">{[tn('machines.count', rows.length), t('machines.count.online', { n: online }), tn('machines.count.agents', agents)].join(' · ')}</span>
        <span className="m-spacer" />
        <Button className="m-add" onClick={onAdd}><Glyph name="plus" />{t('machines.add')}</Button>
        <Button tone="primary" disabled={server.busy} title={lateTitle} onClick={onUpdateAll}>
          {server.busy ? <WorkDots /> : <Glyph name="refresh" />}
          {t('machines.update_all')}
        </Button>
      </div>
      <div className="m-body">
        <div className="m-main">
          {band ? (
            <div className="m-alert" role="status">
              <span className="m-ni"><Glyph name="alert" /></span>
              <b>{band.kind === 'lost' ? t('machines.band.lost', { name: band.name }) : t('machines.band.blocked', { name: band.name })}</b>
              <span className="m-at">{band.kind === 'lost'
                ? [t('machines.band.since', { age: duration(String(band.since)) }), band.goesTo ? t('machines.band.goes_to', { machine: band.goesTo }) : ''].filter(Boolean).join(' · ')
                : t('machines.band.blocked_why')}</span>
              <Button tone="ghost" className="m-btn" onClick={() => pick(band.id)}>{t('machines.see')}</Button>
            </div>
          ) : null}
          <section className="m-list" aria-label={t('view.machines')}>
            <div className="m-row m-heads" aria-hidden="true"><span /><span>{t('machines.col.machine')}</span><span>{t('machines.agents')}</span><span>{t('machines.col.load')}</span><span>omac</span></div>
            {rows.map((row) => <Row key={row.id || '-'} machine={row} on={row.id === pickedId} onPick={() => pick(row.id)} />)}
          </section>
          {memory && spaces.length ? <SpacesMemory spaces={spaces} memory={memory} /> : null}
        </div>
        {machine ? (
          <Panel machine={machine} here={here} server={server} asking={asking === machine.id} aligning={aligning === machine.id} now={now} notes={serverNotes} onClose={() => setOpened(false)}
            onUpdate={onUpdate} onUpdateServer={onUpdateServer} onRollback={onRollback} onLimit={onLimit} onAlign={onAlign} onCancelStart={onCancelStart} />
        ) : null}
      </div>
    </div>
  );
}

// placement (#1204): the machine omac would place a task on now, and why; null when none has room or no worker is paired.
// sessions (#1689): this server's agent sessions and their memory, by checkout.
// slice (#1790): this server's agents' slice.
// choices (#1904): the machines a launch may name, this server first, each ready, offline, stale or never connected (launchChoices).
export type LaunchChoice = { name: string; here: boolean; online: boolean; state: 'ready' | 'offline' | 'stale' | 'never'; why: string };
export type WorkersAnswer = { enabled: boolean; here: Here; workers: WorkerEntry[]; starts?: PendingStart[]; rooms?: Room[]; choices?: LaunchChoice[]; placement?: { machine: string; why: string } | null; sessions?: SessionMemory[]; slice?: AgentsSlice | null };
export const machines = createStore({ data: null as WorkersAnswer | null, error: '', asking: '', aligning: '', at: 0 });

export async function loadMachines() {
  try {
    machines.set({ data: await api<WorkersAnswer>('/api/workers'), error: '', at: Date.now() / 1000 });
  } catch (error) {
    if ((error as Error).message !== 'token') machines.set({ error: noAnswer(error) });
  }
}

async function askUpdate(worker: string) {
  machines.set({ asking: worker });
  try {
    const answer = await api<{ ok: boolean; output?: string }>('/api/workers/update', { worker });
    if (!answer.ok) toast(answer.output || t('api.refused'), true);
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
  machines.set({ asking: '' });
  await loadMachines();
}

async function askAlign(worker: string) {
  machines.set({ aligning: worker });
  try {
    const answer = await api<{ ok: boolean; output?: string }>('/api/workers/pool-align', { worker });
    if (!answer.ok) toast(answer.output || t('api.refused'), true);
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
  machines.set({ aligning: '' });
  await loadMachines();
}

async function cancelStart(task: string) {
  try {
    const answer = await api<{ ok: boolean; output?: string }>('/api/workers/cancel-start', { task });
    if (!answer.ok) toast(answer.output || t('api.refused'), true);
    else toast(t('machines.start.cancelled'));
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
  await loadMachines();
}

async function setLimit(worker: string, limit: number | null) {
  try {
    const answer = await api<{ ok: boolean; output?: string }>('/api/workers/limit', { worker, limit });
    if (!answer.ok) toast(answer.output || t('api.refused'), true);
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
  await loadMachines();
}

// What a Start says beside a machine (#1203): « 3/3 » at or under its limit, « full » when short of memory, '' when nothing is
// known; 'vps' or '' is this server. A machine at its limit or full still starts: only the loop waits for room.
export const roomNote = (rooms: Room[] | undefined, name: string): string => {
  const room = (rooms ?? []).find((one) => one.machine === (name === 'vps' || name === '' ? 'local' : name));
  if (!room) return '';
  if (room.state === 'full') return t('machines.room.full');
  return room.limit ? `${room.agents}/${room.limit}` : '';
};

// The notes of the Start's machines, the rooms read once when nothing has read them yet.
// The machine omac would place a start on now (#1204), for the Start's automatic choice.
export function usePlacement(): { machine: string; why: string } | null {
  return useSelector(machines, (state) => state.data?.placement ?? null);
}

export function useRoomNotes(): (name: string) => string {
  const rooms = useSelector(machines, (state) => state.data?.rooms);
  const read = useSelector(machines, (state) => !!state.data);
  useEffect(() => {
    if (!read) void loadMachines();
  }, [read]);
  return (name) => roomNote(rooms, name);
}

export function tasksByMachine(tasks: Task[]): Record<string, MachineTask[]> {
  const byMachine: Record<string, MachineTask[]> = {};
  for (const task of tasks) {
    if (isOrchestrator(task)) continue;
    const machine = task.worker && task.worker !== '-' ? task.worker : '';
    (byMachine[machine] ??= []).push({ path: task.path, project: task.project, issue: task.issue ?? '', title: task.title ?? '', working: task.working === '1' });
  }
  return byMachine;
}

// This server's update as the card shows it (#1292), from update.json and the update job running or failed.
function useServerUpdate(): ServerUpdate {
  const update = useSelector(domains, (state) => state.update);
  const list = useSelector(jobs, (state) => state.list);
  const { job: jobId, error, output } = useSelector(updating, (state) => state);
  const pending = pendingUpdate(update);
  const job = updateJobOf(list, jobId);
  const status = job?.state === 'done' ? t('update.restarting') : job?.short === 'waiting for the merge…' ? t('update.waiting_merge') : t('update.pulling');
  return {
    behind: pending ? Number(pending.behind) || 0 : 0, restart: pending ? Number(pending.restart) || 0 : 0, pending: pending?.pending ?? [], pulled: pending?.pulled ?? [],
    rollback: update?.rollback ?? '', busy: !!jobId, status, error, output,
  };
}

// The dot on the Machines entry of the navigation (#1292): why OMAC or a machine is to update, '' when none is. The workers are
// read in the background while OMAC_WORKERS is on.
export function useMachinesAlert(): string {
  const update = useSelector(domains, (state) => state.update);
  const workersOn = useSelector(domains, (state) => state.workers);
  const failed = useSelector(updating, (state) => !state.job && !!state.error);
  const data = useSelector(machines, (state) => state.data);
  usePoll(loadMachines, ALERT_REFRESH_MS, workersOn);
  const pending = pendingUpdate(update);
  const behind = pending ? Number(pending.behind) || 0 : 0;
  if (failed) return t('update.failed_title');
  if (behind) return tn('update.to_pull', behind);
  if (pending) return t('update.needs_restart');
  if (!workersOn || !data) return '';
  const now = Date.now() / 1000;
  const workers = data.workers.map((worker) => ({ name: worker.name, seenAt: worker.seenAt, live: heartbeatOf(worker.seenAt, now, data.here) === 'live', late: !!versionGap(worker.inventory, data.here) }));
  const { away, late } = workersAlert(workers, now, data.here.offlineWarn);
  if (away) return t('machines.band.lost', { name: away });
  return late ? tn('machines.alert.behind', late) : '';
}

// This server's limit of agents is OMAC_MAX_AGENTS (#1203), a worker's its own (POST /api/workers/limit); '' is this server.
async function setMachineLimit(machine: string, limit: number | null) {
  if (machine) return setLimit(machine, limit);
  if (await settingCall(limit ? 'config-set' : 'config-unset', limit ? ['OMAC_MAX_AGENTS', String(limit)] : ['OMAC_MAX_AGENTS'])) await loadMachines();
}

// The agents of each machine for its panel (#1772): its tasks and, on this server, the companions; '' is this server.
// A companion not working right now rests, whether the Core put it to sleep or it only waits for a message.
export function agentsByMachine(tasks: Task[]): Record<string, MachineTask[]> {
  const byMachine: Record<string, MachineTask[]> = {};
  for (const task of tasks) {
    const machine = task.worker && task.worker !== '-' ? task.worker : '';
    const companion = isOrchestrator(task);
    (byMachine[machine] ??= []).push({
      path: task.path, project: task.project, issue: task.issue ?? '', title: task.title ?? '', working: task.working === '1',
      since: task.since, companion, asleep: companion && (task.working !== '1' || !!companionAsleepSince(task)),
    });
  }
  return byMachine;
}

const MB = 1024 * 1024;
const worstDisk = (data: HealthData | null) => (data?.disks.length ? Math.max(...data.disks.map((disk) => disk.ratio)) : null);

// The workspaces whose tasks go to MACHINE ('' this server, SERVER its name): those whose PROJECT_WORKER names it; this
// server, those that name none (Travail when there is no workspace).
export function workspacesOn(workspaces: Workspaces, machine: string, serverName: string): string {
  const goesTo = (worker: string | undefined) => (worker ?? '').trim();
  const mine = (worker: string) => (machine ? worker === machine : worker === '' || worker === serverName);
  const list = [...workspaces.list].sort((a, b) => a.position - b.position).filter((one) => mine(goesTo(one.settings.PROJECT_WORKER)));
  return list.length || machine ? list.map((one) => one.name).join(', ') : workspaceById(workspaces, DEFAULT_WORKSPACE).name;
}

// The rows of the table: this server first, then each paired worker, as the panel shows them too.
export function machinesOf({ data, health: here, tasks, workspaces, server, serverName, now }: {
  data: WorkersAnswer; health: HealthData | null; tasks: Record<string, MachineTask[]>; workspaces: Workspaces; server: ServerUpdate; serverName: string; now: number;
}): Machine[] {
  const roomOf = (machine: string) => data.rooms?.find((room) => room.machine === machine);
  const local = roomOf('local');
  const cpu = here?.cpu?.ratio ?? null, memory = here?.memory?.ratio ?? null, disk = worstDisk(here);
  const self: Machine = {
    id: '', name: serverName, server: true, kind: t('machines.kind.server'), workspace: workspacesOn(workspaces, '', serverName),
    host: here?.host ?? '', os: here?.os ?? '', cpu, memory, disk,
    state: machineState({ live: true, gauges: [cpu, memory, disk], full: local?.state === 'full' }), seenAt: now,
    late: server.behind > 0, blocked: false, gap: null,
    agents: workingAgents(tasks[''] ?? []), limit: local?.limit ?? null, tasks: tasks[''] ?? [],
    omac: data.here.omac, protocol: data.here.protocol, gh: data.here.gh ?? '', claude: data.here.versions?.claude ?? '',
    freeMb: here?.memory?.availableMb ?? local?.availableMb ?? null, totalMb: here?.memory?.total ? Math.round(here.memory.total / MB) : local?.totalMb ?? null, worker: null,
    slice: data.slice ?? null,
  };
  const workers = data.workers.map((worker): Machine => {
    const { inventory } = worker;
    const live = heartbeatOf(worker.seenAt, now, data.here) === 'live';
    const room = roomOf(worker.name);
    const gap = versionGap(inventory, data.here);
    const gauges = inventory.health ?? { cpu: null, memory: null, disk: null };
    return {
      id: worker.name, name: worker.name, server: false, kind: t('machines.worker'), workspace: workspacesOn(workspaces, worker.name, serverName),
      host: inventory.health?.host ?? '', os: inventory.health?.os ?? '', cpu: gauges.cpu, memory: gauges.memory, disk: gauges.disk,
      state: machineState({ live, gauges: [gauges.cpu, gauges.memory, gauges.disk], full: room?.state === 'full' }), seenAt: worker.seenAt,
      late: !!gap && gap.tone !== 'bad', blocked: gap?.tone === 'bad', gap,
      agents: live ? workingAgents(tasks[worker.name] ?? []) : 0, limit: room?.limit ?? null, tasks: tasks[worker.name] ?? [], starts: (data.starts ?? []).filter((start) => start.worker === worker.name),
      omac: inventory.omac ?? {}, protocol: inventory.protocol, gh: inventory.gh ?? '', claude: inventory.versions?.claude ?? '',
      freeMb: room?.availableMb ?? inventory.load?.memoryMb ?? null, totalMb: room?.totalMb ?? inventory.load?.totalMb ?? null, worker,
      slice: worker.slice ?? null,
    };
  });
  // The live workers before the lost ones, each group in the order the Core lists them.
  return [self, ...workers.filter((one) => one.state !== 'lost'), ...workers.filter((one) => one.state === 'lost')];
}

// The server's memory cut by workspace (#1689): the workspaces with a session or a share, and where their tasks run.
export function spacesOf(rows: ReturnType<typeof workspaceResources>, memory: ServerMemory | null, serverName: string): SpaceShare[] {
  if (!memory) return [];
  return rows.map((row, index) => ({ id: row.id, name: row.name, color: row.color, mb: memory.shares[index] ?? 0, sessions: row.sessions, machines: row.machines.map((one) => one.machine || serverName) }))
    .filter((one) => one.mb > 0 || one.sessions > 0);
}

export function MachinesList() {
  const { data, error, asking, aligning, at } = useSelector(machines, (state) => state);
  const healthData = useSelector(health, (state) => state.data);
  const tasks = useSelector(allDomains, (state) => state.tasks);
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  const serverName = useSelector(domains, (state) => state.vpsLabel) || 'vps';
  const serverNotes = EXTENSION.serverNotes.map((one) => one.useNote()).filter((one): one is MachineNote => !!one);
  useSelector(workspacePick, (state) => state.picked);
  const server = useServerUpdate();
  useEffect(() => {
    const load = () => void Promise.all([loadMachines(), loadHealth()]);
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  if (!data) {
    return (
      <div className="m-view">
        <div className="view-bar ld-bar"><PanelToggle /><h1>{t('view.machines')}</h1></div>
        <div className="m-main">{error ? <p className="ln-note m-bad" role="alert">{error}</p> : <Skeleton label={t('view.machines')} rows={4} />}</div>
      </div>
    );
  }
  const rows = machinesOf({ data, health: healthData, tasks: agentsByMachine(tasks), workspaces, server, serverName, now: at });
  const resources = workspaceResources(data.sessions ?? [], tasks, workspaces);
  const memory = serverMemory(healthData?.memory, resources);
  const shown = workspaces.list.find((one) => one.id === currentWorkspace());
  const preferred = (shown?.settings.PROJECT_WORKER ?? '').trim();
  const placement = data.placement?.machine === 'local' ? serverName : data.placement?.machine ?? '';
  return (
    <>
      {error ? <div className="compose-state bad">{error}</div> : null}
      <MachinesView
        here={data.here} machines={rows} spaces={spacesOf(resources, memory, serverName)} memory={memory} server={server} now={Date.now() / 1000} serverNotes={serverNotes}
        placement={placement} preferred={preferred === serverName ? '' : preferred} asking={asking} aligning={aligning} onAlign={(name) => void askAlign(name)} onCancelStart={(task) => void cancelStart(task)}
        onUpdate={(name) => void askUpdate(name)} onUpdateAll={() => void startUpdate({ workers: true })} onUpdateServer={() => void startUpdate()} onRollback={() => void startUpdate({ rollback: true })}
        onLimit={(name, limit) => void setMachineLimit(name, limit)} onAdd={() => toast(t('machines.none'))}
      />
    </>
  );
}
