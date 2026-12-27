// omac — the Home (#1866, drawn as docs/mockups/cockpit-iso-vues.html since #2022): the first page, about the user's day.
// Bonjour and the day under way before 17 h, Bonsoir and tomorrow from then (the Core decides it, packages/cockpit/core/home.ts,
// from the browser's time zone), with four figures; the agents at work; then in two columns the last cards to handle, the
// calendar's day as a strip, the day's mails as the triage sorted them, the Asana tasks by due date. It has no panel beside the
// rail (#2044): the page takes the whole width. Calendar and Asana are read only: a task opens in Asana. A service with no account says so, with the way to Settings › Accounts. Home draws given
// data (the demo's); HomeView wires it to the Core.

import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { go } from './address.ts';
import { api } from './api.ts';
import { Button } from './Button.tsx';
import { domains } from './data.ts';
import { threadGroups } from './dashboard.ts';
import { useTick } from './hooks.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { projectColor } from './model.ts';
import { ServiceLogo } from './ServiceLogo.tsx';
import { useSelector } from './store.ts';
import { type TodoEntry, cardMeta, coreTodo, todoUi } from './Todo.tsx';
import { todoFeed } from './todo.ts';
import type { Task } from './types.ts';
import { openAccountsSettings, leaveFor } from './ui.ts';
import { waitingTasks } from './waiting.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import { DetailEmpty, shortAge } from './ListDetail.tsx';
import { Line, LinesHead, LinesMore } from './Lines.tsx';
import { Skeleton } from './Skeleton.tsx';
import './Home.css';

// What GET /api/home answers (home.ts HomeView), as the page reads it.
export type DayMode = { part: 'morning' | 'evening'; today: string; tomorrow: string; focus: string; todayStart: number; tomorrowStart: number };
export type MailRow = { id: number; root: string; from: string; subject: string; summary: string; at: number; verdict: 'decide' | 'inform' | 'ignore'; link: string };
export type HomeEvent = { id: string; title: string; start: number; end: number; allDay: boolean; link: string; visio: string; who: string; project: string; past: boolean; lane: 0 | 1 };
export type Agenda = { day: string; events: HomeEvent[]; next: HomeEvent | null; tonight: HomeEvent[]; tomorrow: { first: HomeEvent | null; count: number } | null; remaining: number; total: number };
export type DueTask = { gid: string; name: string; due: string; link: string };
export type AsanaGroup = { key: 'today' | 'week' | 'late' | 'tomorrow'; count: number; projects: { gid: string; name: string; tile: string; tasks: DueTask[] }[] };
type Live<T> = ({ state: 'ok' } & T) | { state: 'absent' } | { state: 'error'; error: string; cause?: FailureCause };
type FailureCause = 'refused' | 'quota' | 'unreachable';
export type HomeData = {
  mode: DayMode;
  mails: { toHandle: MailRow[]; info: MailRow[]; ignored: number; total: number };
  agenda: Live<Agenda>;
  asana: Live<{ groups: AsanaGroup[]; late: number; today: number; week: number; tomorrow: number }>;
};
export type AtWork = { project: string; what: string; path?: string };

const TODO_SHOWN = 4;
const MAILS_SHOWN = 5;
const STRIP_FROM = 8;
const STRIP_TO = 23;

const lang = () => language() || [];
const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' });
const dayAt = (day: string) => new Date(`${day}T12:00:00`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const hourOf = (at: number) => {
  const date = new Date(at * 1000);
  return date.getHours() + date.getMinutes() / 60;
};
const tone = (project: string) => (project ? projectColor(project) : 'var(--accent)');
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
const openLink = (link: string) => /^https?:\/\//i.test(link) && window.open(link, '_blank', 'noopener');

const Tile = ({ project, size = 18 }: { project: string; size?: number }) => (project ? <ProjectIcon name={project} size={size} labelled /> : null);

// A part of the page: its head, then its lines.
const Part = ({ id, head, children }: { id: string; head: ReactNode; children: ReactNode }) => <section id={id} className="acc-part">{head}{children}</section>;

// A service with no account: what it would show, and where to connect it; never an error.
function Absent({ service }: { service: 'google' | 'asana' }) {
  return (
    <div className="acc-absent">
      <ServiceLogo service={service === 'google' ? 'calendar' : 'asana'} size={22} />
      <span>{service === 'google' ? t('home.absent.google') : t('home.absent.asana')}</span>
      <LinesMore label={t('home.absent.connect')} onClick={openAccountsSettings} />
    </div>
  );
}

// A service that fails: why in the user's words and what to do (the Core's cause), a refused access leading to where it is
// replaced; the service's own message goes to the console.
function Unread({ service, error, cause }: { service: 'google' | 'asana'; error: string; cause?: FailureCause }) {
  useEffect(() => console.warn(`omac home: ${service}: ${error}`), [service, error]);
  const google = service === 'google';
  const name = google ? 'Google' : 'Asana';
  const said = cause === 'refused' ? (google ? t('home.failed.google_refused') : t('home.failed.asana_refused')) : cause === 'quota' ? t('home.failed.quota', { name }) : t('home.failed.unreachable', { name });
  return (
    <div className="acc-absent">
      <ServiceLogo service={google ? 'calendar' : 'asana'} size={22} />
      <span>{said}</span>
      {cause === 'refused' ? <LinesMore label={t('home.failed.replace')} onClick={openAccountsSettings} /> : null}
    </div>
  );
}

// ---- The head: the greeting, the lead sentence, the figures

const Hl = ({ tone: kind = '', onClick, children }: { tone?: string; onClick: () => void; children: ReactNode }) => (
  <button type="button" className={`acc-hl ${kind}`} onClick={onClick}>{children}</button>
);

function joined(parts: ReactNode[]): ReactNode[] {
  return parts.flatMap((part, index) => (index === 0 ? [part] : [index === parts.length - 1 ? ` ${t('home.and')} ` : ', ', part]));
}

function Hero({ data, name, pending, now }: { data: HomeData; name: string; pending: number; now: number }) {
  const { mode, mails, agenda, asana } = data;
  const evening = mode.part === 'evening';
  const hello = evening ? (name ? t('home.evening', { name }) : t('home.evening_plain')) : name ? t('home.hello', { name }) : t('home.hello_plain');
  const date = capital(dayAt(mode.today).toLocaleDateString(lang(), { weekday: 'long', day: 'numeric', month: 'long' }));
  const todo = <Hl key="todo" tone="warn" onClick={() => leaveFor('todo')}>{tn('home.points', pending)}</Hl>;
  const stats: { key: string; value: ReactNode; label: string; tone?: string; go: () => void }[] = [];
  let lead: ReactNode = null;
  if (!evening) {
    stats.push({ key: 'todo', value: pending, label: t('home.stat.todo'), tone: pending ? 'warn' : '', go: () => leaveFor('todo') });
    stats.push({ key: 'mails', value: mails.total, label: t('home.stat.mails'), go: () => leaveFor('messages') });
    if (agenda.state === 'ok') stats.push({ key: 'agenda', value: <>{agenda.remaining}<i>/{agenda.total}</i></>, label: t('home.stat.meetings'), go: () => scrollTo('acc-agenda') });
    if (asana.state === 'ok') stats.push({ key: 'asana', value: asana.today, label: t('home.stat.asana_today'), go: () => scrollTo('acc-asana') });
  } else {
    const tomorrow: ReactNode[] = [];
    if (agenda.state === 'ok') {
      const first = agenda.next;
      tomorrow.push(<span key="agenda"><Hl onClick={() => scrollTo('acc-agenda')}>{tn('home.meetings', agenda.remaining)}</Hl>{first ? ` ${t('home.meeting_first', { title: first.title, time: clock(first.start) })}` : ''}</span>);
    }
    if (asana.state === 'ok') tomorrow.push(<span key="asana"><Hl tone="accent" onClick={() => scrollTo('acc-asana')}>{tn('home.asana', asana.tomorrow)}</Hl> {t('home.asana_due')}</span>);
    const tonight: ReactNode[] = [todo];
    if (asana.state === 'ok' && asana.today) tonight.push(<span key="asana"><Hl tone="bad" onClick={() => scrollTo('acc-asana')}>{tn('home.asana', asana.today)}</Hl> {t('home.asana_today')}</span>);
    lead = <>{tomorrow.length ? <>{t('home.lead.tomorrow')} {joined(tomorrow)}. </> : null}{t('home.lead.tonight')} {joined(tonight)}.</>;
    if (agenda.state === 'ok') stats.push({ key: 'agenda', value: agenda.remaining, label: t('home.stat.meetings_tomorrow'), go: () => scrollTo('acc-agenda') });
    if (asana.state === 'ok') stats.push({ key: 'asana', value: asana.tomorrow, label: t('home.stat.asana_tomorrow'), go: () => scrollTo('acc-asana') });
    stats.push({ key: 'todo', value: pending, label: t('home.stat.tonight'), tone: pending ? 'warn' : '', go: () => leaveFor('todo') });
  }
  return (
    <section className="acc-hero" data-now={now}>
      <div>
        <span className="acc-day">{date}</span>
        <h2>{hello}</h2>
        {lead && <p>{lead}</p>}
      </div>
      <div className="acc-stats">
        {stats.map((stat) => (
          <button key={stat.key} type="button" onClick={stat.go}><b className={stat.tone}>{stat.value}</b><small>{stat.label}</small></button>
        ))}
      </div>
    </section>
  );
}

// ---- At work: each task opens itself, Agents its view

function Live({ atWork, waiting }: { atWork: AtWork[]; waiting: number }) {
  return (
    <section className="acc-live" aria-label={t('home.live')}>
      <span className="acc-lead"><span className="dot accent" />{t('home.live')}</span>
      <div className="acc-lvs">
        {atWork.map((one, index) => (
          <button key={one.path ?? index} type="button" className="acc-lv" title={one.what} onClick={() => (one.path ? go({ view: 'agents', task: one.path, item: null }) : leaveFor('agents'))}>
            <Tile project={one.project} /><span>{one.what}</span>
          </button>
        ))}
        {atWork.length ? null : <span className="acc-none">{t('home.live.none')}</span>}
      </div>
      <button type="button" className="acc-to" onClick={() => leaveFor('agents')}>
        {waiting ? <span className="acc-wait">{tn('side.waiting', waiting)}</span> : null}
        {t('view.agents')}<Glyph name="chevron" />
      </button>
    </section>
  );
}

// ---- To handle

function Todo({ entries, pending, evening, now }: { entries: TodoEntry[]; pending: number; evening: boolean; now: number }) {
  const shown = entries.slice(0, TODO_SHOWN);
  const open = (key: string) => {
    todoUi.set({ open: key });
    leaveFor('todo');
  };
  return (
    <Part id="acc-todo" head={<LinesHead icon="inbox" title={evening ? t('home.todo.tonight') : t('view.todo')} count={pending} warn={pending > 0} action={<LinesMore label={t('home.see_all')} onClick={() => leaveFor('todo')} />} />}>
      {shown.map((entry) => (
        <Line key={entry.key} lead={entry.project ? <Tile project={entry.project} size={22} /> : <Glyph name="decision" />} title={entry.title} full={[entry.title, entry.detail].filter(Boolean).join(' · ')}
          sub={cardMeta(entry)} end={shortAge(entry.createdAt, now)} onClick={() => open(entry.key)} />
      ))}
      {shown.length ? null : <p className="ln-note">{t('home.todo.empty')}</p>}
      {pending > shown.length ? <p className="ln-note">{t('home.todo.more', { n: pending - shown.length })}</p> : null}
    </Part>
  );
}

// ---- The day's mails

function Mails({ mails }: { mails: HomeData['mails'] }) {
  const rows = [...mails.toHandle, ...mails.info].slice(0, MAILS_SHOWN);
  return (
    <Part id="acc-mails" head={<LinesHead mark={<ServiceLogo service="gmail" size={16} />} title={t('home.mails.title')} count={mails.total} action={<LinesMore label={t('view.messages')} onClick={() => leaveFor('messages')} />} />}>
      {rows.map((mail) => (
        <Line key={mail.id} title={mail.subject} sub={[mail.from, mail.summary].filter(Boolean).join(' · ')} tag={mail.verdict === 'decide' ? t('home.mail.decide') : null} end={clock(mail.at)}
          onClick={() => (mail.link ? openLink(mail.link) : leaveFor('messages'))} />
      ))}
      {rows.length ? null : <p className="ln-note">{t('home.mails.empty')}</p>}
      {mails.ignored ? <p className="ln-note">{tn('home.mails.ignored', mails.ignored)}</p> : null}
    </Part>
  );
}

// ---- Agenda

const STRIP_TICKS = [8, 11, 14, 17, 20, 23];
const stripAt = (hour: number) => Math.max(0, Math.min(1, (hour - STRIP_FROM) / (STRIP_TO - STRIP_FROM))) * 100;

function Strip({ events, next, now, today }: { events: HomeEvent[]; next: HomeEvent | null; now: number; today: boolean }) {
  const timed = events.filter((event) => !event.allDay);
  const nowHour = hourOf(now);
  return (
    <div className="acc-fr">
      <div className="acc-fr-track">
        {timed.map((event) => {
          const left = stripAt(hourOf(event.start));
          const right = stripAt(event.end - event.start >= 86_400 ? STRIP_TO : hourOf(event.end));
          return <span key={event.id} className={`acc-fr-b${event.past ? ' past' : ''}${event.id === next?.id ? ' next' : ''}${event.lane ? ' lane' : ''}`} style={{ left: `${left}%`, width: `${Math.max(right - left, 0.8)}%`, '--c': tone(event.project) } as CSSProperties} title={event.title} />;
        })}
        {today && nowHour >= STRIP_FROM && nowHour <= STRIP_TO ? <span className="acc-fr-now" style={{ left: `${stripAt(nowHour)}%` }} /> : null}
      </div>
      <div className="acc-fr-ticks">{STRIP_TICKS.map((hour) => <span key={hour} style={{ left: `${stripAt(hour)}%` }}>{hour} h</span>)}</div>
    </div>
  );
}

const inText = (seconds: number) => {
  const minutes = Math.max(0, Math.round(seconds / 60));
  return minutes < 60 ? t('home.in.minutes', { n: minutes }) : t('home.in.hours', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') });
};

// What else of the day, in one line: tonight after today, tomorrow's first.
const Aside = ({ label, event, more = 0 }: { label: string; event: HomeEvent | null; more?: number }) => (
  <p className="acc-aside"><b>{label}</b>{event ? <><time>{event.allDay ? t('home.agenda.all_day') : clock(event.start)}</time><Tile project={event.project} size={16} /><span>{event.title}</span>{more ? <small>+{more}</small> : null}</> : <span>{t('home.agenda.tomorrow_none')}</span>}</p>
);

function AgendaPart({ agenda, mode, now }: { agenda: HomeData['agenda']; mode: DayMode; now: number }) {
  const evening = mode.part === 'evening';
  const day = evening ? t('home.agenda.tomorrow', { day: dayAt(mode.tomorrow).toLocaleDateString(lang(), { weekday: 'short', day: 'numeric' }) }) : t('home.agenda.today');
  const head = <LinesHead mark={<ServiceLogo service="calendar" size={16} />} title={t('home.agenda.title')} count={day} action={<LinesMore out label={t('home.agenda.open')} onClick={() => openLink('https://calendar.google.com/')} />} />;
  if (agenda.state !== 'ok') return <Part id="acc-agenda" head={head}>{agenda.state === 'absent' ? <Absent service="google" /> : <Unread service="google" error={agenda.error} cause={agenda.cause} />}</Part>;
  const { next } = agenda;
  const rest = agenda.events.filter((event) => event.id !== next?.id);
  return (
    <Part id="acc-agenda" head={head}>
      {agenda.tonight.map((event) => <Aside key={event.id} label={t('home.agenda.tonight')} event={event} />)}
      <Strip events={agenda.events} next={next} now={now} today={!evening} />
      {next ? (
        <div className="acc-next" style={{ '--c': tone(next.project) } as CSSProperties}>
          <span className="ln-bar" />
          <span className="ln-text">
            <small>{evening ? t('home.agenda.first') : next.start <= now ? t('home.agenda.now') : t('home.agenda.next', { in: inText(next.start - now) })}</small>
            <b title={next.title}>{next.title}</b>
            <small>{[`${clock(next.start)} – ${clock(next.end)}`, next.visio ? t('home.agenda.visio') : '', next.who].filter(Boolean).join(' · ')}</small>
          </span>
          {next.visio ? <Button tone="primary" onClick={() => openLink(next.visio)}>{t('home.agenda.join')}</Button> : null}
        </div>
      ) : null}
      {rest.map((event) => (
        <Line key={event.id} bar={tone(event.project)} title={event.title} off={event.past}
          sub={[event.allDay ? '' : t('home.agenda.until', { time: clock(event.end) }), event.visio ? t('home.agenda.visio') : '', event.who].filter(Boolean).join(' · ')}
          end={event.allDay ? t('home.agenda.all_day') : clock(event.start)} onClick={() => openLink(event.link)} />
      ))}
      {!agenda.events.length ? <p className="ln-note">{evening ? t('home.agenda.empty_tomorrow') : t('home.agenda.empty_today')}</p> : !rest.length && next ? <p className="ln-note">{evening ? t('home.agenda.nothing_else_tomorrow') : t('home.agenda.nothing_else')}</p> : null}
      {agenda.tomorrow ? <Aside label={t('home.agenda.tomorrow_line')} event={agenda.tomorrow.first} more={agenda.tomorrow.count - 1} /> : null}
    </Part>
  );
}

// ---- Asana: the late tasks first, folded past a few, then by due date

const LATE_SHOWN = 3;
const GROUP_ORDER: AsanaGroup['key'][] = ['late', 'tomorrow', 'today', 'week'];
const asanaDue = (asana: HomeData['asana']) => (asana.state === 'ok' ? asana.groups.reduce((sum, group) => sum + group.count, 0) : 0);

function AsanaPart({ asana, mode }: { asana: HomeData['asana']; mode: DayMode }) {
  const due = asanaDue(asana);
  const head = <LinesHead mark={<ServiceLogo service="asana" size={16} />} title={t('home.asana.title')} count={due ? t('home.asana.count', { n: due }) : ''} action={<LinesMore out label={t('home.asana.mine')} onClick={() => openLink('https://app.asana.com/')} />} />;
  if (asana.state !== 'ok') return <Part id="acc-asana" head={head}>{asana.state === 'absent' ? <Absent service="asana" /> : <Unread service="asana" error={asana.error} cause={asana.cause} />}</Part>;
  const names: Record<AsanaGroup['key'], string> = {
    today: mode.part === 'evening' ? t('home.asana.group.today_evening') : t('home.asana.group.today'),
    week: t('home.asana.group.week'), late: t('home.asana.group.late'), tomorrow: t('home.asana.group.tomorrow'),
  };
  const groups = GROUP_ORDER.flatMap((key) => asana.groups.find((group) => group.key === key && group.count) ?? []);
  const when = (task: DueTask, key: AsanaGroup['key']) => (key === 'week' || key === 'late' ? dayAt(task.due).toLocaleDateString(lang(), { weekday: 'short' }) : '');
  return (
    <Part id="acc-asana" head={head}>
      {groups.map((group) => (
        <details key={group.key} className={`acc-due${group.key === 'late' ? ' late' : ''}`} open={group.key !== 'late' || group.count <= LATE_SHOWN}>
          <summary><b>{names[group.key]}</b>{group.count}<Glyph name="chevron" /></summary>
          {group.projects.flatMap((project) => project.tasks.map((task) => (
            <Line key={`${project.gid}-${task.gid}`} tight lead={<span className="acc-ring" />} title={task.name} full={`${task.name} · ${t('home.asana.open')}`}
              end={<>{project.name ? <span className="acc-where">{project.name}</span> : null}<Tile project={project.tile} />{when(task, group.key)}</>} onClick={() => openLink(task.link)} />
          )))}
        </details>
      ))}
      {groups.length ? null : <p className="ln-note">{t('home.asana.empty')}</p>}
    </Part>
  );
}

// ---- The page

const Bar = ({ now }: { now: number }) => (
  <header className="view-bar ld-bar">
    <h1>{t('view.home')}</h1>
    <time className="acc-clock">{clock(now)}</time>
  </header>
);

export function Home({ data, entries, pending, atWork, waiting, name, now }: { data: HomeData; entries: TodoEntry[]; pending: number; atWork: AtWork[]; waiting: number; name: string; now: number }) {
  const evening = data.mode.part === 'evening';
  return (
    <div className="acc" data-part={data.mode.part}>
      <Bar now={now} />
      <div className="acc-body">
        <div className="acc-wrap">
          <Hero data={data} name={name} pending={pending} now={now} />
          <Live atWork={atWork} waiting={waiting} />
          <div className="acc-parts">
            <Todo entries={entries} pending={pending} evening={evening} now={now} />
            <AgendaPart agenda={data.agenda} mode={data.mode} now={now} />
            <Mails mails={data.mails} />
            <AsanaPart asana={data.asana} mode={data.mode} />
          </div>
        </div>
      </div>
    </div>
  );
}

// The agents at work as the line shows them: each running task's title, a companion's project.
export function atWorkOf(tasks: Task[]): AtWork[] {
  const running = threadGroups(tasks).find((group) => group.id === 'running')?.tasks ?? [];
  return running.map((task) => ({ project: task.project, what: task.orchestrator === '1' ? `${task.project} · ${t('home.live.companion')}` : task.title || task.branch, path: task.path }));
}

// The page before the day is read: its bar, then lines that breathe in the two columns.
const Loading = () => (
  <div className="acc" aria-busy="true">
    <Bar now={Date.now() / 1000} />
    <div className="acc-body"><div className="acc-wrap"><div className="acc-parts loading">{[0, 1, 2, 3].map((part) => <section key={part} className="acc-part"><Skeleton label={t('home.loading')} rows={4} /></section>)}</div></div></div>
  </div>
);

const ZONE = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function HomeView() {
  useTick(60_000);
  const tasks = useSelector(domains, (state) => state.tasks);
  const name = useSelector(domains, (state) => state.userName) ?? '';
  const entries = coreTodo.useEntries();
  const marks = coreTodo.useMarks();
  const now = Date.now() / 1000;
  const { feed, pending } = todoFeed(entries, marks, now);
  const { data, isError, refetch } = useQuery({ queryKey: ['home'], queryFn: () => api<HomeData & { ok?: boolean }>(`/api/home?tz=${encodeURIComponent(ZONE())}`), refetchInterval: 300_000 });
  if (!data?.mode && isError) return <div className="acc"><Bar now={now} /><DetailEmpty icon="alert" tone="bad" title={t('home.unread')} action={<Button onClick={() => void refetch()}>{t('home.retry')}</Button>} /></div>;
  if (!data?.mode) return <Loading />;
  return <Home data={data} entries={feed} pending={pending} atWork={atWorkOf(tasks)} waiting={waitingTasks(tasks).length} name={name} now={now} />;
}
