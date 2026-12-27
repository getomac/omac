// Listen to the companion (#1889): the button under a reply, the player above the field, "Read aloud" in a header. Each is
// a pure view (shown in the demos, Listen.demo.tsx) and its wiring to the one player (player.ts).
import { useEffect, useId, useSyncExternalStore } from 'react';
import type { ListenItem, ListenStatus } from '../conversation/listenQueue.ts';
import { go } from '../address.ts';
import { t } from '../i18n.ts';
import { Glyph } from '../icons.tsx';
import { useSelector } from '../store.ts';
import { barOwner } from './barOwner.ts';
import type { ListenFailure, LoadProgress } from './engine.ts';
import {
  dismissFailure, listenNext, listenStop, listenTo, listenToggle, player, readAloud, setRate, shownEnds, withDeviceVoice,
} from './player.ts';
import { listenSettings, nextRate } from './settings.ts';
import './Listen.css';

const rateText = (rate: number) => `${new Intl.NumberFormat(document.documentElement.lang || undefined).format(rate)}×`;

// ── The button under a reply ────────────────────────────────────────────────

export type ButtonState = ListenStatus;

export function ListenButtonView({ state, onClick }: { state: ButtonState; onClick: () => void }) {
  const [icon, label, word] = {
    idle: ['speak', t('listen.listen'), ''],
    loading: ['spin', t('listen.pause'), t('listen.preparing')],
    playing: ['pause', t('listen.pause'), t('listen.playing')],
    paused: ['play', t('listen.resume'), t('listen.paused')],
  }[state];
  return (
    <button type="button" className={`j-act listen-act${state === 'idle' ? '' : ' live'}`} aria-label={label} title={label} onClick={onClick}>
      <Glyph name={icon} className={state === 'loading' ? 'listen-spin' : undefined} />
      {word ? <span>{word}</span> : null}
    </button>
  );
}

export function ListenButton({ item }: { item: ListenItem }) {
  const state = useSelector(player, (now) => (now.current?.key === item.key ? now.status : 'idle'));
  return <ListenButtonView state={state} onClick={() => listenTo(item)} />;
}

// ── The player above the field ──────────────────────────────────────────────

export type BarState = {
  status: ListenStatus;
  when: string;
  sentence: number;
  sentences: number;
  waiting: number;
  rate: number;
  progress: LoadProgress | null;
  failure: ListenFailure | null;
  /** "Read aloud" is on in this conversation, nothing being read. */
  listening: boolean;
};

export type BarActions = {
  toggle: () => void;
  next: () => void;
  stop: () => void;
  rate: () => void;
  dismiss: () => void;
  deviceVoice: () => void;
  settings: () => void;
  autoOff: () => void;
};

const FAILURE_TEXTS: Record<ListenFailure, () => [string, string]> = {
  'not-installed': () => [t('listen.error.not-installed'), t('listen.error.not-installed.hint')],
  download: () => [t('listen.error.download'), t('listen.error.download.hint')],
  'no-voice': () => [t('listen.error.no-voice'), t('listen.error.no-voice.hint')],
  blocked: () => [t('listen.error.blocked'), t('listen.error.blocked.hint')],
  failed: () => [t('listen.error.failed'), t('listen.error.failed.hint')],
};

const FAILURE_HAS_DEVICE: ListenFailure[] = ['not-installed', 'download'];

export function ListenBarView({ state, on }: { state: BarState; on: BarActions }) {
  if (state.failure) {
    const [title, hint] = FAILURE_TEXTS[state.failure]();
    return (
      <div className="listen-bar note" role="status">
        <Glyph name="warn" className="listen-warn" />
        <div>
          <b>{title}</b>
          <small>{hint}</small>
          <span className="listen-note-acts">
            {FAILURE_HAS_DEVICE.includes(state.failure) ? <button type="button" className="listen-txt" onClick={on.deviceVoice}>{t('listen.use_device_voice')}</button> : null}
            {state.failure !== 'blocked' ? <button type="button" className="listen-txt" onClick={on.settings}>{t('listen.open_settings')}</button> : null}
          </span>
        </div>
        <button type="button" aria-label={t('listen.dismiss')} title={t('listen.dismiss')} onClick={on.dismiss}><Glyph name="close" /></button>
      </div>
    );
  }
  if (state.status === 'idle') {
    if (!state.listening) return null;
    return (
      <div className="listen-bar wait" role="status">
        <Glyph name="speak" className="listen-on" />
        <div>
          <b>{t('listen.auto.waiting')}</b>
          <small>{t('listen.auto.next')}</small>
        </div>
        <button type="button" className="listen-txt" onClick={on.autoOff}>{t('listen.auto.off')}</button>
      </div>
    );
  }
  const loading = state.status === 'loading';
  const downloading = loading && state.progress;
  const percent = downloading && state.progress!.total ? Math.round((100 * state.progress!.loaded) / state.progress!.total) : null;
  const title = downloading
    ? t('listen.downloading', { percent: percent ?? 0 })
    : loading ? t('listen.preparing') : state.status === 'paused' ? t('listen.paused') : state.when ? t('listen.bar.reply', { when: state.when }) : t('listen.title');
  const detail = downloading
    ? t('listen.downloading.once')
    : state.sentences ? t('listen.bar.sentence', { at: state.sentence + 1, of: state.sentences }) + (state.waiting ? ` · ${t('listen.bar.then', { n: state.waiting })}` : '') : '';
  const fill = downloading ? (percent ?? 0) : state.sentences ? (100 * (state.sentence + 1)) / state.sentences : 0;
  const paused = state.status === 'paused';
  return (
    <div className="listen-bar" role="region" aria-label={t('listen.player')}>
      <div aria-live="polite">
        <b>{title}</b>
        {detail ? <small>{detail}</small> : null}
      </div>
      <button type="button" className="listen-rate" aria-label={t('listen.rate', { rate: rateText(state.rate) })} title={t('listen.rate_title')} onClick={on.rate}>{rateText(state.rate)}</button>
      <button type="button" className="listen-main" aria-label={paused ? t('listen.resume') : t('listen.pause')} title={paused ? t('listen.resume') : t('listen.pause')} onClick={on.toggle}>
        <Glyph name={paused ? 'play' : 'pause'} />
      </button>
      <button type="button" aria-label={t('listen.next')} title={t('listen.next')} disabled={!state.waiting} onClick={on.next}><Glyph name="skip" /></button>
      <button type="button" aria-label={t('listen.stop')} title={t('listen.stop')} onClick={on.stop}><Glyph name="stop" /></button>
      <em className="listen-progress" style={{ width: `${fill}%` }} />
    </div>
  );
}

// The bars mounted now, each with the conversation of its field: one alone shows the player (barOwner.ts).
const mounted: { id: string; chat: string }[] = [];
const bars = new Set<() => void>();
const changed = () => bars.forEach((listener) => listener());
const subscribeBars = (listener: () => void) => {
  bars.add(listener);
  return () => void bars.delete(listener);
};
let barsKey = '';
const barsNow = () => barsKey;

/** Settings › Listen, where its voice is installed and chosen. */
export const openListenSettings = () => go({ view: 'settings', item: { kind: 'omac', id: 'toi-ecoute' }, task: '' });

export function ListenBar({ chat }: { chat: string }) {
  const id = useId();
  useEffect(() => {
    mounted.push({ id, chat });
    barsKey = mounted.map((bar) => bar.id).join();
    changed();
    return () => {
      mounted.splice(mounted.findIndex((bar) => bar.id === id), 1);
      barsKey = mounted.map((bar) => bar.id).join();
      changed();
    };
  }, [id, chat]);
  useSyncExternalStore(subscribeBars, barsNow, barsNow);
  const now = useSelector(player, (state) => state);
  const rate = useSelector(listenSettings, (state) => state.rate);
  if (barOwner(mounted, now) !== id) return null;
  const state: BarState = {
    status: now.status, when: now.current?.when ?? '', sentence: now.sentence, sentences: now.sentences, waiting: now.waiting.length, rate,
    progress: now.progress, failure: now.failure, listening: !!now.auto,
  };
  return (
    <ListenBarView state={state} on={{
      toggle: listenToggle, next: listenNext, stop: listenStop, rate: () => setRate(nextRate(rate)), dismiss: dismissFailure,
      deviceVoice: withDeviceVoice, settings: openListenSettings, autoOff: () => readAloud('', [], false),
    }} />
  );
}

// ── "Read aloud", in a conversation's header ────────────────────────────────

// ICON: alone, lit once on, its words its name (a thread's bar, #2033).
export function ReadAloudView({ on, onToggle, icon = false }: { on: boolean; onToggle: () => void; icon?: boolean }) {
  return (
    <button type="button" className={`listen-auto${on ? ' on' : ''}`} aria-pressed={on} aria-label={icon ? t('listen.auto') : undefined} title={on ? t('listen.auto.on_title') : t('listen.auto.title')} onClick={onToggle}>
      <Glyph name={on || icon ? 'speak' : 'mute'} />
      {icon ? null : <span>{on ? t('listen.auto.on') : t('listen.auto')}</span>}
    </button>
  );
}

export function ReadAloud({ chat, icon }: { chat: string; icon?: boolean }) {
  const on = useSelector(player, (state) => state.auto?.chat === chat);
  return <ReadAloudView on={on} icon={icon} onToggle={() => readAloud(chat, shownEnds(chat), !on)} />;
}
