// omac — the watches in the cockpit (#1638, packages/code/core/watches.ts): « Notify me », the button on a task (its PR's
// events with it), which sets an alert omac tells the user itself on the channels picked, lists the
// target's watches (active: what and where; fired: when) and removes one; and Settings › Watches, every watch of every
// project, the companion's too (Watches.css). « Remind me… » (#1740) sets a reminder at a date instead of an event, on
// the same target; Settings › Watches lists the reminders to come by their date.

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { api, toast } from '@omac/cockpit/web/api.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { KeyLine, LinesHead, Toggle } from '@omac/cockpit/web/Lines.tsx';
import { Segmented } from '@omac/cockpit/web/Segmented.tsx';
import { mailWhen } from '@omac/cockpit/web/mailbox.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { WatchInfo } from '@omac/cockpit/web/types.ts';
import './Watches.css';

export type WatchTarget = { root: string; kind: 'task'; id: string; pr?: string; issue?: string; label: string };
type Event = WatchInfo['event'];
const TASK_EVENTS: Event[] = ['ready', 'question', 'plan', 'done', 'blocked', 'failed', 'conflict', 'pr'];
const CHANNELS = ['cockpit', 'phone', 'slack'] as const;
const WIDE = 900;
const EVENT_NAMES: Record<Event, () => string> = {
  plan: () => t('watch.event.plan'), question: () => t('watch.event.question'), pr: () => t('watch.event.pr'), ready: () => t('watch.event.ready'),
  conflict: () => t('watch.event.conflict'), done: () => t('watch.event.done'), blocked: () => t('watch.event.blocked'), failed: () => t('watch.event.failed'),
  time: () => t('watch.event.time'),
};
const HOUR = 3600;
const DAY = 86400;
export type Preset = 'hour' | 'tomorrow' | 'week' | 'pick';
export const PRESETS: Preset[] = ['hour', 'tomorrow', 'week', 'pick'];
export const PRESET_NAMES: Record<Preset, () => string> = {
  hour: () => t('watch.remind.hour'), tomorrow: () => t('watch.remind.tomorrow'), week: () => t('watch.remind.week'), pick: () => t('watch.remind.pick'),
};

// The date of PRESET from NOW (ms), in the browser's time zone: in an hour, tomorrow 9:00, in a week; PICKED a datetime-local.
export function presetDate(preset: Preset, now: number, picked = ''): Date | null {
  if (preset === 'hour') return new Date(now + HOUR * 1000);
  if (preset === 'week') return new Date(now + 7 * DAY * 1000);
  if (preset === 'tomorrow') {
    const date = new Date(now);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 9);
  }
  const date = picked ? new Date(picked) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

export const dueText = (at: number, lang: string) =>
  new Date(at * 1000).toLocaleString(lang || [], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const delayText = (seconds: number) => (seconds >= DAY ? t('watch.after_days', { n: String(Math.round(seconds / DAY)) }) : t('watch.after_hours', { n: String(Math.round(seconds / HOUR)) }));
export const localValue = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const CHANNEL_NAMES: Record<string, () => string> = { cockpit: () => t('watch.channel.cockpit'), phone: () => t('watch.channel.phone'), slack: () => t('watch.channel.slack') };
const channelName = (one: string) => CHANNEL_NAMES[one]?.() ?? one;

// The watches of TARGET: by its path or id, and for a task, those set on its PR or its issue in its project.
export function watchesOf(watches: WatchInfo[], target: WatchTarget): WatchInfo[] {
  return watches.filter((watch) => {
    if (watch.targetKind === 'task') return watch.target === target.id;
    if (watch.root !== target.root) return watch.state === 'fired' && watch.path === target.id;
    return (watch.targetKind === 'pr' && !!target.pr && watch.target === target.pr) || (watch.targetKind === 'issue' && !!target.issue && watch.target === target.issue) || (watch.state === 'fired' && watch.path === target.id);
  });
}

const targetText = (watch: WatchInfo) =>
  watch.targetKind === 'none' ? watch.label : watch.targetKind === 'pr' ? `PR #${watch.target}` : watch.targetKind === 'issue' ? `#${watch.target}` : watch.label || watch.target.split('/').pop() || '';

const channelsText = (watch: WatchInfo) => (watch.action === 'wake' ? t('watch.wakes') : watch.channels.map((one) => channelName(one)).join(' · '));

export async function removeWatch(id: number) {
  const answer = await api<{ ok: boolean; output?: string }>('/api/watch/remove', { id }).catch((error: unknown) => ({ ok: false, output: String(error) }));
  if (!answer.ok) toast(answer.output || t('watch.failed'), true);
}

// One watch: its event, where it tells (or the companion it wakes), its state, the button that removes it.
export function WatchRow({ watch, withTarget = false, project, lang }: { watch: WatchInfo; withTarget?: boolean; project?: string; lang: string }) {
  const fired = watch.state === 'fired';
  const reminder = watch.event === 'time';
  const what = reminder ? `${t('watch.event.time')} · ${dueText(watch.dueAt ?? 0, lang)}` : watch.delay ? `${EVENT_NAMES[watch.event]()} ${delayText(watch.delay)}` : EVENT_NAMES[watch.event]();
  const target = withTarget || (reminder && watch.targetKind === 'none') ? `${targetText(watch)} · ` : '';
  return (
    <li className="watch-row" data-state={watch.state} data-reminder={reminder ? '' : undefined}>
      {reminder ? <Glyph name="later" className="watch-clock" /> : <span className="watch-dot" aria-hidden />}
      <span className="watch-what">
        <b>{target}{what}</b>
        <small>
          {project ? <span className="watch-project">{project}</span> : null}
          {fired ? t('watch.fired', { when: mailWhen(watch.firedAt ?? 0, lang) }) : channelsText(watch)}
          {watch.author === 'companion' ? ` · ${t('watch.by_companion')}` : ''}
        </small>
        {watch.instruction ? <small className="watch-instruction">« {watch.instruction} »</small> : null}
      </span>
      <Button tone="ghost" className="watch-remove" aria-label={t('watch.remove')} title={t('watch.remove')} onClick={() => void removeWatch(watch.id)}>
        <Glyph name="close" />
      </Button>
    </li>
  );
}

// A line to tick: what it is, its VALUE when ticked, the accent's check at its end. One of a few (radio), or as many as you like.
function Tick({ on, radio = false, value, onClick, children }: { on: boolean; radio?: boolean; value?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role={radio ? 'radio' : 'checkbox'} aria-checked={on} className={`ln-kv watch-tick${on ? ' on' : ''}`} onClick={onClick}>
      <span>{children}</span>
      <span className="ln-value">{on && value ? <span>{value}</span> : null}{on ? <Glyph name="check" /> : null}</span>
    </button>
  );
}

const post = (body: object) => api<{ ok: boolean; output?: string }>('/api/watch', body).catch((error: unknown) => ({ ok: false, output: String(error) }));

// The form of a new alert: the events awaited, a watch each, the channels, then « Notify me ».
function WatchForm({ target, onDone }: { target: WatchTarget; onDone: () => void }) {
  const [events, setEvents] = useState<Event[]>(['ready']);
  const [channels, setChannels] = useState<string[]>(['cockpit', 'phone']);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    for (const event of events) {
      const answer = await post({ root: target.root, targetKind: target.kind, target: target.id, event, channels, label: target.label });
      if (!answer.ok) {
        setBusy(false);
        return toast(answer.output || t('watch.failed'), true);
      }
      setEvents((now) => now.filter((one) => one !== event));
    }
    setBusy(false);
    toast(t('watch.set', { event: events.map((event) => EVENT_NAMES[event]()).join(', ') }));
    onDone();
  };
  const toggle = (event: Event) => setEvents(events.includes(event) ? events.filter((one) => one !== event) : TASK_EVENTS.filter((one) => one === event || events.includes(one)));
  return (
    <>
      <div role="group" aria-label={t('watch.when')}>
        {TASK_EVENTS.map((one) => <Tick key={one} on={events.includes(one)} onClick={() => toggle(one)}>{EVENT_NAMES[one]()}</Tick>)}
      </div>
      <Channels channels={channels} onChange={setChannels} />
      <Submit label={t('watch.notify_me')} disabled={busy || !channels.length || !events.length} onClick={() => void submit()} />
    </>
  );
}

const Submit = ({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) => (
  <div className="watch-foot" data-foot><Button tone="primary" disabled={disabled} onClick={onClick}>{label}</Button></div>
);

function Channels({ channels, onChange }: { channels: string[]; onChange: (channels: string[]) => void }) {
  return (
    <section>
      <LinesHead title={t('watch.where')} />
      {CHANNELS.map((one) => (
        <KeyLine key={one} label={channelName(one)}>
          <Toggle on={channels.includes(one)} label={channelName(one)} onChange={(on) => onChange(on ? [...channels, one] : channels.filter((other) => other !== one))} />
        </KeyLine>
      ))}
    </section>
  );
}

// « Remind me… »: when (in an hour, tomorrow 9:00, in a week, a date picked), what about, where; the date goes as an
// absolute ISO time, read in the browser's zone.
export function RemindForm({ target, onDone, lang, now = Date.now() }: { target: WatchTarget; onDone: () => void; lang: string; now?: number }) {
  const [preset, setPreset] = useState<Preset>('tomorrow');
  const [picked, setPicked] = useState(() => localValue(new Date(now + 2 * DAY * 1000)));
  const [what, setWhat] = useState('');
  const [channels, setChannels] = useState<string[]>(['cockpit', 'phone']);
  const [busy, setBusy] = useState(false);
  const due = presetDate(preset, now, picked);
  const submit = async () => {
    if (!due) return;
    setBusy(true);
    const answer = await post({
      root: target.root, targetKind: target.kind, target: target.id, at: due.toISOString(), channels, label: target.label, ...(what.trim() ? { instruction: what.trim() } : {}),
    });
    setBusy(false);
    if (!answer.ok) return toast(answer.output || t('watch.failed'), true);
    toast(t('watch.remind.set', { when: dueText(due.getTime() / 1000, lang) }));
    onDone();
  };
  return (
    <>
      <div role="radiogroup" aria-label={t('watch.when')}>
        {PRESETS.map((one) => <Tick key={one} radio on={preset === one} value={due ? dueText(due.getTime() / 1000, lang) : ''} onClick={() => setPreset(one)}>{PRESET_NAMES[one]()}</Tick>)}
      </div>
      {preset === 'pick' ? <input className="watch-input" type="datetime-local" aria-label={t('watch.remind.pick')} value={picked} onChange={(event) => setPicked(event.target.value)} /> : null}
      <section>
        <LinesHead title={t('watch.remind.what')} />
        <input className="watch-input" type="text" maxLength={300} placeholder={target.label} aria-label={t('watch.remind.what')} value={what} onChange={(event) => setWhat(event.target.value)} />
      </section>
      <Channels channels={channels} onChange={setChannels} />
      <Submit label={t('watch.remind.submit')} disabled={busy || !channels.length || !due} onClick={() => void submit()} />
    </>
  );
}

// The panel under the button: the target's watches, then the form of an event or, « Remind me… », of a date.
export function WatchPanel({ target, watches, lang, onDone, mode: start = 'event' }: { target: WatchTarget; watches: WatchInfo[]; lang: string; onDone: () => void; mode?: 'event' | 'date' }) {
  const [mode, setMode] = useState<'event' | 'date'>(start);
  return (
    <div className="watch-panel">
      <header className="watch-head" title={target.label}>
        <h3>{t('watch.notify_me')}</h3>
        <p>{t('watch.once')}</p>
      </header>
      {watches.length ? <ul className="watch-list">{watches.map((watch) => <WatchRow key={watch.id} watch={watch} lang={lang} />)}</ul> : null}
      <Segmented label={t('watch.when')} value={mode} options={[{ value: 'event', label: t('watch.mode.event') }, { value: 'date', label: t('watch.mode.date') }]} onChange={setMode} />
      {mode === 'date' ? <RemindForm target={target} onDone={onDone} lang={lang} /> : <WatchForm target={target} onDone={onDone} />}
    </div>
  );
}

// « Notify me »: a bell, lit while a watch of the target is active, that opens its panel.
export function WatchButton({ target }: { target: WatchTarget }) {
  const title = t('watch.notify_me');
  const all = useSelector(domains, (store) => store.watches);
  const lang = useSelector(domains, (store) => store.lang);
  const mine = watchesOf(all ?? [], target);
  const active = mine.filter((watch) => watch.state === 'active').length;
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties | undefined>(undefined);
  const toggle = (button: HTMLElement) => {
    const rect = button.getBoundingClientRect();
    setPlace(window.innerWidth >= WIDE ? { position: 'fixed', top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) } : undefined);
    setOpen(!open);
  };
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!(event.target as Element | null)?.closest?.('.watch-wrap')) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('click', close);
    window.addEventListener('keydown', escape);
    return () => { document.removeEventListener('click', close); window.removeEventListener('keydown', escape); };
  }, [open]);
  return (
    <div className={`watch-wrap${open ? ' open' : ''}`}>
      <Button tone="ghost" className="watch-toggle" data-on={active ? '' : undefined} aria-haspopup="dialog" aria-expanded={open}
        aria-label={title} title={active ? t('watch.active', { n: String(active) }) : title}
        onClick={(event) => { event.stopPropagation(); toggle(event.currentTarget); }}>
        <Glyph name={active ? 'ringing' : 'bell'} />
        {active ? <span className="watch-count">{active}</span> : null}
      </Button>
      {open ? <div className="watch-pop" style={place} role="dialog" aria-label={title}><WatchPanel target={target} watches={mine} lang={lang} onDone={() => setOpen(false)} /></div> : null}
    </div>
  );
}

// Settings › Watches: every watch, the active first then those fired this week, the companion's with their instruction.
export function WatchesBody() {
  const all = useSelector(domains, (store) => store.watches) ?? [];
  const lang = useSelector(domains, (store) => store.lang);
  const projects = useSelector(domains, (store) => store.projects);
  const nameOf = (root: string) => projects.find((one) => one.root === root)?.project || root.split('/').pop() || root;
  const active = all.filter((watch) => watch.state === 'active' && watch.event !== 'time');
  const reminders = all.filter((watch) => watch.state === 'active' && watch.event === 'time').sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const fired = all.filter((watch) => watch.state === 'fired');
  const group = (title: string, list: WatchInfo[]) => (
    <section className="watch-group">
      <h3>{title} <span className="watch-group-count">{list.length}</span></h3>
      {list.length ? (
        <ul className="watch-list">
          {list.map((watch) => <WatchRow key={watch.id} watch={watch} withTarget project={nameOf(watch.root)} lang={lang} />)}
        </ul>
      ) : <p className="watch-none">{t('watch.none')}</p>}
    </section>
  );
  return (
    <div className="watches-settings">
      <p className="watch-note">{t('watch.note')}</p>
      {group(t('watch.group.reminders'), reminders)}
      {group(t('watch.group.active'), active)}
      {group(t('watch.group.fired'), fired)}
    </div>
  );
}
