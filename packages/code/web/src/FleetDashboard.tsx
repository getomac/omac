// omac — the Dashboard (#1768), as the redesign's mockup draws it (docs/mockups/cockpit-redesign.html, classes d-*): its
// bar (the period, live, Start), the alert band when something breaks, one card of four numbers with their trend and
// their curve (Merged, Agent turns, At work, Waiting on you), then on the left the Activity (turns per hour or per day,
// stacked by project in its colour, its legend) and what was merged, on the right the Capacity (each Claude account's
// ring, each machine's processor) and who works now. Pure: DashboardPage.tsx wires it to the state, the demo to sample data;
// what it computes is in fleetDashboard.ts.
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { projectColor } from '@omac/cockpit/web/model.ts';
import { Segmented } from '@omac/cockpit/web/Segmented.tsx';
import { type FleetAnswer, type FleetPeriod, type MachineLoad, type NameOf, type LoadTone, busiestOf, loadTone, columnsOf, figuresOf, legendOf, paceOf, pastBuckets, peakOf, shippedRows, sparkPoints, sparkSeries, tickIndexes, trendOf } from './fleetDashboard.ts';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import './FleetDashboard.css';

export type LaunchKind = 'task' | 'agent';
export type FleetMachine = MachineLoad & { agents: number };
// A Claude account: what is left of its 5-hour window and of its week (0 to 1), its weekly pace in points (used minus
// planned), the tone of what is left.
export type FleetAccount = { id: string; name: string; shortLeft: number | null; weekLeft: number | null; paceGap: number | null };
export type FleetLive = { key: string; project: string; title: string; since: number; machine: string; onOpen: () => void };
export type FleetAlert = { kind: string; subject: string; project: string; onOpen: (() => void) | null };

export type FleetDashboardProps = {
  period: FleetPeriod;
  onPeriod: (period: FleetPeriod) => void;
  // The period's activity once read; null while it loads; error when it could not be read.
  answer: FleetAnswer | null;
  error?: boolean;
  now: number;
  nameOf: NameOf;
  alert: FleetAlert | null;
  todo: { count: number; onOpen: () => void };
  live: FleetLive[];
  machines: FleetMachine[];
  accounts: FleetAccount[];
  onLaunch: (kind: LaunchKind) => void;
  // The start box under the bar, open from Start › A task.
  launch?: ReactNode;
  onJournal: () => void;
  onAgents: () => void;
};

const SINCE: Record<FleetPeriod, () => string> = { '1h': () => t('fd.since.1h'), today: () => t('fd.since.today'), '7d': () => t('fd.since.7d'), '30d': () => t('fd.since.30d') };
const SHIPPED: Record<FleetPeriod, () => string> = { '1h': () => t('fd.shipped.1h'), today: () => t('fd.shipped.today'), '7d': () => t('fd.shipped.7d'), '30d': () => t('fd.shipped.30d') };
const PERIODS: { value: FleetPeriod; label: () => string }[] = [
  { value: '1h', label: () => t('fd.period.1h') },
  { value: 'today', label: () => t('fd.period.today') },
  { value: '7d', label: () => t('fd.period.7d') },
  { value: '30d', label: () => t('fd.period.30d') },
];
const LAUNCHES: { kind: LaunchKind; icon: IconName; label: () => string }[] = [
  { kind: 'task', icon: 'issue', label: () => t('cc.launch.task') },
  { kind: 'agent', icon: 'agents', label: () => t('cc.launch.agent') },
];

// A span of time, in the units it reaches: 40 s, 12 min, 2 h 05, 3 d 4 h.
function spanText(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return t('time.seconds', { n: whole });
  if (whole < 3600) return t('time.minutes', { n: Math.floor(whole / 60) });
  if (whole < 86400) return t('time.hours_minutes', { h: Math.floor(whole / 3600), m: Math.floor((whole % 3600) / 60) });
  return t('time.days_hours', { d: Math.floor(whole / 86400), h: Math.floor((whole % 86400) / 3600) });
}

const hourOf = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const percent = (ratio: number) => `${Math.round(ratio * 100)} %`;
const unnamed = (project: string) => project || t('fd.other');

// Start: a task (the start box under the bar) or an agent (its screen in the Agents view).
function LaunchMenu({ onLaunch }: { onLaunch: (kind: LaunchKind) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  return (
    <div className={`more-wrap d-launch${open ? ' open' : ''}`}>
      <Button tone="primary" className="d-launch-btn" aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }}>
        <Glyph name="plus" />{t('cc.launch')}
      </Button>
      <div className="more-menu" role="menu">
        {LAUNCHES.map((one) => <button key={one.kind} type="button" role="menuitem" onClick={() => onLaunch(one.kind)}><Glyph name={one.icon} />{one.label()}</button>)}
      </div>
    </div>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const points = sparkPoints(sparkSeries(values));
  if (!points) return <svg className="d-spark" viewBox="0 0 96 28" aria-hidden="true" />;
  return (
    <svg className="d-spark" viewBox="0 0 96 28" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={points.area} fill={color} opacity=".12" />
      <polyline points={points.line} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// A trend on the period before: ▲ +6 on yesterday, ▼ −2, = the same.
function Delta({ current, previous, period }: { current: number; previous: number; period: FleetPeriod }) {
  const trend = trendOf(current, previous);
  const since = SINCE[period]();
  const sign = trend.dir === 'up' ? `▲ +${trend.delta}` : trend.dir === 'down' ? `▼ −${-trend.delta}` : '=';
  return <span className={`d-delta${trend.dir === 'up' ? ' up' : ''}`}>{sign} {since}</span>;
}

function Kpis({ answer, period, now, live, machines, todo }: Pick<FleetDashboardProps, 'answer' | 'period' | 'now' | 'live' | 'machines' | 'todo'>) {
  const figures = figuresOf(answer);
  const past = pastBuckets(answer?.buckets ?? [], now);
  const where = busiestOf(machines, live.map((row) => row.machine));
  const loading = !answer;
  const busiest = where.busiest && where.busiest.load !== null ? { name: where.busiest.label, load: percent(where.busiest.load) } : null;
  const machinesText = tn('fd.machines', where.machines);
  const work = !busiest ? machinesText : where.machines ? t('fd.kpi.working.where', { machines: machinesText, ...busiest }) : t('fd.kpi.working.load', busiest);
  return (
    <section className="d-kpis" aria-label={t('fd.numbers')}>
      <div className="d-kpi">
        <span className="lbl">{t('fd.kpi.merged')}</span>
        <div className="d-kv"><b className="mono">{loading ? '–' : figures.merged}</b><small>{t('fd.kpi.merged.unit')}</small><Spark values={past.map((one) => one.merges)} color="var(--good)" /></div>
        {answer ? <Delta current={figures.merged} previous={answer.previous.merges} period={period} /> : <span className="d-delta">&nbsp;</span>}
      </div>
      <div className="d-kpi">
        <span className="lbl">{t('fd.kpi.turns')}</span>
        <div className="d-kv"><b className="mono">{loading ? '–' : figures.turns}</b><Spark values={past.map((one) => one.turns)} color="var(--accent)" /></div>
        {answer ? <Delta current={figures.turns} previous={answer.previous.turns} period={period} /> : <span className="d-delta">&nbsp;</span>}
      </div>
      <div className="d-kpi">
        <span className="lbl">{t('fd.kpi.working')}</span>
        <div className="d-kv"><b className="mono">{live.length}</b><small>{tn('fd.kpi.working.unit', live.length)}</small><Spark values={past.map((one) => one.agents)} color="var(--secondary)" /></div>
        <span className="d-delta" title={work}>{work}</span>
      </div>
      <a className={`d-kpi${todo.count ? ' warn' : ''}`} href="#todo" onClick={(event) => { event.preventDefault(); todo.onOpen(); }}>
        <span className="lbl">{t('fd.kpi.waiting')}</span>
        <div className="d-kv"><b className="mono">{todo.count}</b><small>{tn('fd.kpi.waiting.unit', todo.count)}</small></div>
        <span className="d-delta go"><Glyph name="forward" />{t('view.todo')}</span>
      </a>
    </section>
  );
}

// A label under the axis: the hour today, hour and minute in the last hour, the weekday in 7 days, the date in 30.
function tickLabel(period: FleetPeriod, at: number, now: boolean): string {
  if (now) return period === '7d' || period === '30d' ? t('fd.axis.today') : t('fd.axis.now');
  const date = new Date(at * 1000);
  if (period === 'today') return `${String(date.getHours()).padStart(2, '0')}h`;
  if (period === '1h') return hourOf(at);
  if (period === '7d') return date.toLocaleDateString(language() || [], { weekday: 'short' });
  return date.toLocaleDateString(language() || [], { day: 'numeric', month: 'short' });
}

function Activity({ answer, period, now, nameOf, error }: Pick<FleetDashboardProps, 'answer' | 'period' | 'now' | 'nameOf' | 'error'>) {
  const figures = figuresOf(answer);
  const buckets = answer?.buckets ?? [];
  const columns = columnsOf(buckets, nameOf, now);
  const peak = peakOf(columns);
  const ticks = new Set(tickIndexes(period, columns));
  const legend = legendOf(buckets, nameOf);
  const color = (project: string) => (project ? projectColor(project) : 'var(--dim)');
  return (
    <section className="d-card d-act" aria-label={t('fd.activity')}>
      <header className="d-h">
        <h2>{t('fd.activity')}</h2>
        {answer ? (
          <span className="d-sum">
            <b className="mono">{figures.turns}</b> {tn('fd.sum.turns', figures.turns)} <span className="dim">·</span> <b className="mono">{figures.deliveries}</b> {tn('fd.sum.deliveries', figures.deliveries)} <span className="dim">·</span> <b className="mono">{figures.merged}</b> {tn('fd.sum.merges', figures.merged)}
          </span>
        ) : null}
      </header>
      {!answer ? (
        <div className="d-chart d-chart-wait"><span className="dim">{error ? t('fd.activity.error') : t('fd.activity.loading')}</span></div>
      ) : (
        <>
          <div className="d-chart" data-empty={figures.turns ? undefined : ''}>
            <div className="d-grid"><span className="mono">{peak}</span><span className="mono">{Math.floor(peak / 2) || ''}</span><span /></div>
            <div className="d-bars" style={{ gridTemplateColumns: `repeat(${columns.length}, 1fr)` }}>
              {columns.map((column, index) => (
                <div key={column.at} className={`d-col${column.now ? ' now' : ''}${column.future ? ' future' : ''}`} data-n={column.future ? undefined : column.count}>
                  <div className="d-stack">
                    {column.slices.map((slice) => (
                      <i key={slice.project} style={{ '--c': color(slice.project), height: `${((slice.count / peak) * 100).toFixed(2)}%` } as CSSProperties} title={`${unnamed(slice.project)} · ${tn('fd.turns', slice.count)}`} />
                    ))}
                  </div>
                  {ticks.has(index) ? <span className="d-hl mono">{tickLabel(period, column.at, column.now)}</span> : null}
                </div>
              ))}
            </div>
            {figures.turns ? null : <span className="d-chart-none dim">{t('fd.activity.none')}</span>}
          </div>
          {legend.length ? (
            <div className="d-legend">
              {legend.map((item) => (
                <span key={item.project} className="d-leg">
                  <i className="d-key" style={{ background: color(item.project) }} />{unnamed(item.project)} <b className="mono">{item.total}</b>
                </span>
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function Shipped({ answer, period, nameOf, onJournal }: Pick<FleetDashboardProps, 'answer' | 'period' | 'nameOf' | 'onJournal'>) {
  const [all, setAll] = useState(false);
  const merged = answer?.merged ?? [];
  const { rows, more } = shippedRows(merged, all ? merged.length : 10);
  return (
    <section className="d-card d-ship" aria-label={SHIPPED[period]()}>
      <header className="d-h">
        <h2>{SHIPPED[period]()} {answer ? <span className="d-n">{merged.length}</span> : null}</h2>
        <a className="d-link" href="#journal" onClick={(event) => { event.preventDefault(); onJournal(); }}>{t('view.journal')}<Glyph name="forward" /></a>
      </header>
      {!answer ? <p className="d-none">{t('fd.activity.loading')}</p> : rows.length ? (
        <div className="d-rows">
          {rows.map((row) => (
            <div key={`${row.root}#${row.number}`} className="d-row">
              <ProjectIcon name={nameOf(row.root)} size={16} labelled />
              <span className="d-num mono">#{row.number}</span>
              <span className="d-t" title={row.title}>{row.title}</span>
              <span className="d-pr"><Glyph name="pr" />{t('fd.merged')}</span>
              <span className="d-time mono">{hourOf(row.at)}</span>
            </div>
          ))}
          {more ? <button type="button" className="d-more" onClick={() => setAll(true)}>{t('fd.more', { n: more })}</button> : null}
        </div>
      ) : <p className="d-none">{t('fd.shipped.none')}</p>}
    </section>
  );
}

const RING = 2 * Math.PI * 15;
const ringTone = (left: number | null) => (left === null ? 'var(--dim)' : left <= 0.1 ? 'var(--bad)' : left <= 0.3 ? 'var(--warn-text)' : 'var(--good)');

function Account({ account }: { account: FleetAccount }) {
  const pace = paceOf(account.paceGap);
  const left = account.shortLeft;
  return (
    <div className="d-acc">
      <svg className="d-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="15" className="tr" />
        {left !== null ? <circle cx="18" cy="18" r="15" stroke={ringTone(left)} strokeDasharray={`${(Math.max(0, Math.min(1, left)) * RING).toFixed(1)} ${RING.toFixed(1)}`} transform="rotate(-90 18 18)" /> : null}
      </svg>
      <div className="d-accl">
        <b>{account.name}{pace ? <span className={`d-pace${pace.kind === 'over' ? ' over' : ''}`}>{pace.kind === 'on_time' ? t('fd.pace.on_time') : pace.kind === 'ahead' ? t('fd.pace.ahead', { n: pace.points }) : t('fd.pace.over', { n: pace.points })}</span> : null}</b>
        <span>
          <span className="mono">{left === null ? '–' : percent(left)}</span> {t('fd.quota.short')} · <span className="mono">{account.weekLeft === null ? '–' : percent(account.weekLeft)}</span> {t('fd.quota.week')}
        </span>
      </div>
    </div>
  );
}

function Machine({ machine }: { machine: FleetMachine }) {
  const tone: LoadTone = loadTone(machine.load, machine.online);
  return (
    <div className={`d-mach${machine.online ? '' : ' off'}`}>
      <span className={`d-dot${machine.online ? '' : ' off'}`} />
      <b title={machine.label}>{machine.label}</b>
      <span className="dim">{machine.online ? tn('fd.machine.agents', machine.agents) : t('fd.machine.offline')}</span>
      <span className="d-meter" role="meter" aria-label={t('fd.machine.load', { name: machine.label })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={machine.load === null ? undefined : Math.round(machine.load * 100)}>
        <i className={tone} style={{ width: `${machine.online && machine.load !== null ? Math.round(Math.min(1, machine.load) * 100) : 0}%` }} />
      </span>
      <span className="mono d-pc">{machine.online && machine.load !== null ? percent(machine.load) : '—'}</span>
    </div>
  );
}

function Capacity({ accounts, machines }: Pick<FleetDashboardProps, 'accounts' | 'machines'>) {
  return (
    <section className="d-card" aria-label={t('fd.capacity')}>
      <header className="d-h"><h2>{t('fd.capacity')}</h2><span className="d-sum dim">{t('fd.capacity.sub')}</span></header>
      {accounts.length ? (
        <>
          <div className="d-sub lbl">{t('fd.capacity.accounts')}</div>
          {accounts.map((account) => <Account key={account.id} account={account} />)}
        </>
      ) : null}
      <div className="d-sub lbl">{t('fd.capacity.machines')}</div>
      {machines.length ? machines.map((machine) => <Machine key={machine.name} machine={machine} />) : <p className="d-none">{t('fd.machine.none')}</p>}
    </section>
  );
}

function Live({ live, now, onAgents }: Pick<FleetDashboardProps, 'live' | 'now' | 'onAgents'>) {
  return (
    <section className="d-card" aria-label={t('fd.live')}>
      <header className="d-h">
        <h2>{t('fd.live')} <span className="d-n">{live.length}</span></h2>
        <a className="d-link" href="#agents" onClick={(event) => { event.preventDefault(); onAgents(); }}>{t('view.agents')}<Glyph name="forward" /></a>
      </header>
      {live.length ? (
        <div className="d-rows">
          {live.map((row) => (
            <button key={row.key} type="button" className="d-row d-live" onClick={row.onOpen}>
              <ProjectIcon name={row.project} size={16} labelled />
              <span className="d-t" title={row.title}>{row.title}</span>
              <span className="d-pulse" />
              <span className="d-time mono">{row.since ? spanText(Math.max(0, now - row.since)) : ''}</span>
              <span className="dim d-m" title={row.machine}>{row.machine}</span>
            </button>
          ))}
        </div>
      ) : <p className="d-none">{t('cc.live.none')}</p>}
    </section>
  );
}

export function FleetDashboardView(props: FleetDashboardProps) {
  const { period, onPeriod, alert, onLaunch, launch } = props;
  return (
    <div className="d-view">
      <header className="view-bar ld-bar d-bar">
        <PanelToggle />
        <h1>{t('view.dashboard')}</h1>
        <div className="d-seg"><Segmented value={period} label={t('fd.period')} onChange={onPeriod} options={PERIODS.map((one) => ({ value: one.value, label: one.label() }))} /></div>
        <span className="d-spacer" />
        <span className="d-livebadge"><i />{t('cc.live')}</span>
        <LaunchMenu onLaunch={onLaunch} />
      </header>
      {launch}
      <div className="d-body">
        <div className="d-wrap">
          {alert ? (
            <div className="d-alert" role="alert">
              <span className="d-ai"><Glyph name="alert" /></span>
              <b>{alert.kind}</b>
              <span className="d-at" title={alert.subject}>{alert.subject}</span>
              {alert.project ? <><ProjectIcon name={alert.project} size={16} /><span className="dim">{alert.project}</span></> : null}
              {alert.onOpen ? <Button className="d-open" onClick={alert.onOpen}>{t('cc.action.open')}</Button> : null}
            </div>
          ) : null}
          <Kpis {...props} />
          <div className="d-grid2">
            <div className="d-colL">
              <Activity {...props} />
              <Shipped {...props} />
            </div>
            <div className="d-colR">
              <Capacity {...props} />
              <Live {...props} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
