// The one player of the cockpit (#1889): the reading queue (conversation/listenQueue.ts) applied to a voice (engine.ts),
// the lock screen's buttons (Media Session) and the highlight of the sentence heard. Listening to a reply stops the other.
import { spokenSentences, type Sentence } from '../conversation/speech.ts';
import {
  EMPTY_QUEUE, autoOff, autoOn, heard, listen, next, playing, stop, toggle, type ListenItem, type ListenQueue,
} from '../conversation/listenQueue.ts';
import { language, t } from '../i18n.ts';
import { createStore } from '../store.ts';
import { deviceEngine } from './deviceVoice.ts';
import { failureOf, type ListenEngine, type ListenFailure, type LoadProgress, type Playback } from './engine.ts';
import { findSentence } from './highlight.ts';
import { phononEngine, unlockAudio } from './phonon.ts';
import { listenSettings, setListen } from './settings.ts';
import { speechWords } from './words.ts';

export type PlayerState = ListenQueue & {
  progress: LoadProgress | null;
  failure: ListenFailure | null;
  /** The reply that failed, to try again with the device's voice. */
  failed: ListenItem | null;
};

export const player = createStore<PlayerState>({ ...EMPTY_QUEUE, progress: null, failure: null, failed: null });

let playback: Playback | null = null;
let run = 0;
let phonon: ListenEngine | null = null;

const engineFor = (): ListenEngine => {
  const lang = language();
  if (listenSettings.get().engine === 'device' || lang !== 'fr') return deviceEngine(lang, () => listenSettings.get().deviceVoice);
  return (phonon ??= phononEngine(() => listenSettings.get().voice));
};

function stopSound() {
  run += 1;
  playback?.stop();
  playback = null;
  clearHighlight();
  if (typeof navigator !== 'undefined' && navigator.mediaSession) navigator.mediaSession.playbackState = 'none';
}

function apply(queue: ListenQueue): void {
  const before = player.get();
  player.set({ ...queue, ...(queue.current ? { failure: null, failed: null } : {}) });
  if (!queue.current) {
    if (before.current) stopSound();
    return;
  }
  if (queue.current !== before.current || (queue.status === 'loading' && before.status !== 'loading' && before.status !== 'paused')) return begin(queue.current);
  if (queue.status === 'paused' && before.status !== 'paused') playback?.pause();
  if (queue.status !== 'paused' && before.status === 'paused') playback?.resume();
  mediaState();
}

function fail(item: ListenItem, failure: ListenFailure) {
  stopSound();
  player.set({ ...stop(player.get()), failure, failed: item, progress: null });
}

function begin(item: ListenItem): void {
  stopSound();
  const id = run;
  const sentences = spokenSentences(item.text, speechWords());
  if (!sentences.length) return apply(next(player.get()));
  const engine = engineFor();
  player.set({ sentence: 0, sentences: sentences.length, progress: null });
  engine.prepare((progress) => id === run && player.set({ progress }))
    .then(() => {
      if (id !== run) return;
      player.set({ progress: null });
      let from = 0;
      playback = engine.play(sentences.map((sentence) => sentence.say), {
        from: 0,
        rate: listenSettings.get().rate,
        onSentence: (at) => {
          if (id !== run) return;
          player.set(playing(player.get(), at, sentences.length));
          from = showSentence(item.key, sentences, at, from);
          mediaState();
        },
        onEnd: () => id === run && apply(next(player.get())),
        onError: (failure) => id === run && fail(item, failure),
      });
      if (player.get().status === 'paused') playback.pause();
      mediaSession(item);
    })
    .catch((error: unknown) => id === run && fail(item, failureOf(error)));
}

// ── What the views call ─────────────────────────────────────────────────────

/** Listen to a reply, from a tap: the same one again pauses or resumes it. */
export function listenTo(item: ListenItem) {
  unlockAudio();
  apply(listen(player.get(), item));
}

export const listenToggle = () => apply(toggle(player.get()));
export const listenNext = () => apply(next(player.get()));
export const listenStop = () => apply(stop(player.get()));
export const dismissFailure = () => player.set({ failure: null, failed: null });

/** The reply that failed, again, with the device's voice (Phonon not installed yet). */
export function withDeviceVoice() {
  const failed = player.get().failed;
  setListen({ engine: 'device' });
  if (failed) listenTo(failed);
}

export function setRate(rate: number) {
  setListen({ rate });
  playback?.setRate(rate);
}

/** "Read aloud" in CHAT, from a tap: its replies shown now (ENDS) are not read, those that end later are. */
export function readAloud(chat: string, ends: string[], on: boolean) {
  if (!on) return apply(autoOff(player.get()));
  unlockAudio();
  apply(autoOn(player.get(), chat, ends));
}

// The reply ends each conversation shows now: those are not read when "Read aloud" is turned on.
const shown = new Map<string, string[]>();
export const shownEnds = (chat: string) => shown.get(chat) ?? [];

/** A conversation's reply ends, as they are now (replyEnds): the new ones of the conversation read aloud are queued. */
export const repliesShown = (chat: string, ends: ListenItem[]) => {
  shown.set(chat, ends.map((end) => end.key));
  const queue = player.get();
  if (queue.auto?.chat === chat) apply(heard(queue, chat, ends));
};

// ── The lock screen (Media Session) ─────────────────────────────────────────

function mediaSession(item: ListenItem) {
  const session = typeof navigator === 'undefined' ? null : navigator.mediaSession;
  if (!session) return;
  session.metadata = new MediaMetadata({ title: item.when ? t('listen.bar.reply', { when: item.when }) : t('listen.title'), artist: 'omac' });
  const handlers: [MediaSessionAction, () => void][] = [
    ['play', () => player.get().status === 'paused' && listenToggle()],
    ['pause', () => player.get().status !== 'paused' && listenToggle()],
    ['nexttrack', listenNext],
    ['stop', listenStop],
  ];
  for (const [action, handler] of handlers) {
    try {
      session.setActionHandler(action, handler);
    } catch {}
  }
  mediaState();
}

function mediaState() {
  const session = typeof navigator === 'undefined' ? null : navigator.mediaSession;
  if (!session) return;
  const { status } = player.get();
  session.playbackState = status === 'idle' ? 'none' : status === 'paused' ? 'paused' : 'playing';
}

// ── The sentence heard, highlighted (CSS Custom Highlight API) ─────────────

const HIGHLIGHT = 'listen-now';
const highlights = () => (typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null);

function clearHighlight() {
  highlights()?.delete(HIGHLIGHT);
}

// The bubbles of a reply: the row that ends it (its actions carry data-listen-end) and the agent's rows before it.
function replyBubbles(key: string): Element[] {
  const end = document.querySelector(`[data-listen-end="${CSS.escape(key)}"]`)?.closest('.j-row');
  const rows: Element[] = [];
  for (let row: Element | null = end ?? null; row && !row.matches('.j-row.you'); row = row.previousElementSibling) if (row.matches('.j-row')) rows.unshift(row);
  return rows.flatMap((row) => [...row.querySelectorAll('.bubble')]);
}

/** Highlights sentence AT of the reply KEY, searched from FROM in its shown text; gives where it ends, or FROM. */
function showSentence(key: string, sentences: Sentence[], at: number, from: number): number {
  const registry = highlights();
  if (!registry || typeof Highlight === 'undefined') return from;
  const nodes: { node: Text; start: number }[] = [];
  let text = '';
  for (const bubble of replyBubbles(key)) {
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    text += '\n';
  }
  const found = findSentence(text, sentences[at].raw, at === 0 ? 0 : from);
  if (!found) {
    clearHighlight();
    return from;
  }
  const place = (offset: number) => {
    const holder = [...nodes].reverse().find((one) => one.start <= offset) ?? nodes[0];
    return { node: holder.node, offset: Math.min(offset - holder.start, holder.node.data.length) };
  };
  const range = document.createRange();
  const start = place(found[0]);
  const end = place(found[1]);
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  registry.set(HIGHLIGHT, new Highlight(range));
  const box = range.getBoundingClientRect();
  if (box.height && (box.top < 80 || box.bottom > window.innerHeight - 160)) start.node.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return found[1];
}
