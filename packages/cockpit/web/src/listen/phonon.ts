// Phonon, the voice that runs in the page (#1889): `phonon-tts` (WebAssembly, in a worker), imported at the first listen
// only. Its model comes from omac's server (/api/listen/file, behind this device's token), kept in the Cache API under a
// key without the token and pinned to the model's commit, then handed to Phonon as blob: URLs. The sound goes through one
// <audio>: it keeps playing what is made when the page sleeps, and the lock screen shows it (Media Session, player.ts).
import type { PhononTTS } from 'phonon-tts';
import { api, session } from '../api.ts';
import { ListenError, type ListenEngine, type LoadProgress, type PlayOptions } from './engine.ts';

export type ListenServer = {
  state: 'missing' | 'downloading' | 'ready' | 'failed';
  token: boolean;
  model: string;
  revision: string;
  lang: string;
  page: string;
  progress?: { loaded: number; total: number | null };
  error?: 'token' | 'terms' | 'network' | 'disk';
  voices: { name: string; id: string; gender: string; file: string }[];
  defaultVoice?: string;
};

/** How fast the voice was, for "Test": the wait before the sound, and the time it took for a second of speech. */
export type PhononStats = { firstMs: number; realTime: number; device: string; threads: number };

export const listenServer = () => api<ListenServer & { ok: boolean }>('/api/listen');

const CACHE = 'omac-voice-v1';

async function fileBytes(server: ListenServer, name: string, onBytes: (bytes: number) => void): Promise<Blob> {
  const key = new URL(`/listen-cache/${server.revision}/${name}`, location.origin).href;
  const store = typeof caches === 'undefined' ? null : await caches.open(CACHE).catch(() => null);
  const hit = await store?.match(key).catch(() => undefined);
  if (hit) {
    const blob = await hit.blob();
    onBytes(blob.size);
    return blob;
  }
  const response = await fetch(`/api/listen/file/${encodeURIComponent(name)}`, { headers: { Authorization: `Bearer ${session.get().token}` } });
  if (!response.ok || !response.body) throw new ListenError(response.status === 404 ? 'not-installed' : 'download', `HTTP ${response.status}`);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  const blob = new Blob(parts as BlobPart[]);
  await store?.put(key, new Response(blob)).catch(() => {});
  return blob;
}

let loading: Promise<{ tts: PhononTTS; voices: string[] }> | null = null;
let loadedRevision = '';

async function load(onProgress: (progress: LoadProgress) => void) {
  const server = await listenServer();
  if (server.state !== 'ready') throw new ListenError('not-installed');
  const names = ['config.json', 'tokenizer.json', 'model.q8.gguf', ...server.voices.map((voice) => voice.file)];
  // The model is most of it: its size is known from the server's files only once fetched, so the total is a fair guess.
  const total = 78_000_000 + server.voices.length * 256_000;
  let loaded = 0;
  const blobs = await Promise.all(names.map((name) => fileBytes(server, name, (bytes) => {
    loaded += bytes;
    onProgress({ loaded: Math.min(loaded, total), total });
  })));
  const url = (index: number) => URL.createObjectURL(blobs[index]);
  const voices = Object.fromEntries(server.voices.map((voice, index) => [voice.name, url(3 + index)]));
  const { PhononTTS } = await import('phonon-tts');
  const tts = await PhononTTS.load({
    lang: server.lang as 'fr',
    model: { config: url(0), tokenizer: url(1), weights: { q8: url(2) }, voices, defaultVoice: server.defaultVoice },
    cache: false,
    device: 'auto',
  });
  loadedRevision = server.revision;
  return { tts, voices: server.voices.map((voice) => voice.name) };
}

function loaded(onProgress: (progress: LoadProgress) => void) {
  loading ??= load(onProgress).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

let audio: HTMLAudioElement | null = null;
const player = () => {
  audio ??= new Audio();
  audio.preload = 'auto';
  return audio;
};

// A tenth of a second of silence, 16-bit mono WAV.
function silence(): string {
  const samples = 2400;
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, value: string) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint32(28, 48000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }));
}

let unlocked = false;
/**
 * Called inside the tap that asks to listen: Safari lets a page play sound only from a tap, and the sentences are made
 * after it. Playing a short silence on the one <audio> now lets it play them later, and the next replies read aloud.
 */
export function unlockAudio() {
  if (unlocked || typeof Audio === 'undefined') return;
  unlocked = true;
  const element = player();
  element.src = silence();
  void element.play().catch(() => {
    unlocked = false;
  });
}

export let lastStats: PhononStats | null = null;

export function phononEngine(voice: () => string): ListenEngine {
  const engine: ListenEngine = {
    id: 'phonon',
    async prepare(onProgress = () => {}) {
      await loaded(onProgress);
      engine.media = player();
    },
    play(sentences, options: PlayOptions) {
      const element = player();
      const abort = new AbortController();
      const made: (string | null)[] = sentences.map(() => null);
      let at = options.from;
      let waiting = true;
      let paused = false;
      const begun = performance.now();
      const startAt = (index: number) => {
        if (abort.signal.aborted) return;
        if (index >= sentences.length) return options.onEnd();
        at = index;
        if (!made[index]) {
          waiting = true;
          return;
        }
        waiting = false;
        element.src = made[index]!;
        element.playbackRate = rateOf();
        options.onSentence(index);
        if (!paused) void element.play().catch((error: DOMException) => fail(error.name === 'NotAllowedError' ? 'blocked' : 'failed'));
      };
      let rate = options.rate;
      const rateOf = () => rate;
      const fail = (failure: 'blocked' | 'failed') => {
        if (abort.signal.aborted) return;
        abort.abort();
        options.onError(failure);
      };
      const ended = () => startAt(at + 1);
      element.addEventListener('ended', ended);
      abort.signal.addEventListener('abort', () => {
        element.removeEventListener('ended', ended);
        element.pause();
        element.removeAttribute('src');
        made.forEach((url) => url && URL.revokeObjectURL(url));
      });
      void (async () => {
        const { tts } = await loaded(() => {});
        const { encodeWav } = await import('phonon-tts');
        for (let index = options.from; index < sentences.length && !abort.signal.aborted; index++) {
          const started = performance.now();
          const pcm = await tts.synth(sentences[index], { voice: voice() || undefined, signal: abort.signal });
          if (abort.signal.aborted) return;
          if (index === options.from) lastStats = { firstMs: performance.now() - begun, realTime: (performance.now() - started) / 1000 / (pcm.length / tts.sampleRate), device: tts.device, threads: tts.threads };
          made[index] = URL.createObjectURL(encodeWav(pcm, tts.sampleRate));
          if (waiting && at === index) startAt(index);
        }
      })().catch(() => fail('failed'));
      return {
        pause: () => {
          paused = true;
          element.pause();
        },
        resume: () => {
          paused = false;
          if (!waiting) void element.play().catch(() => fail('failed'));
        },
        stop: () => abort.abort(),
        setRate: (next) => {
          rate = next;
          element.playbackRate = next;
        },
      };
    },
  };
  return engine;
}

/** Forget the model kept on this device (the server's copy stays). */
export async function forgetPhonon() {
  loading = null;
  loadedRevision = '';
  if (typeof caches !== 'undefined') await caches.delete(CACHE).catch(() => false);
}

export const phononLoaded = () => !!loadedRevision;
