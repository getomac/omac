// The device's own voice (Web Speech), local voices only (voices.ts): while Phonon is not installed, or by choice. It speaks
// sentence by sentence, so the player knows which one is heard, starting from the tap that asked (iOS lets a page speak
// only then). No lock screen: the browser stops it with the page.
import { ListenError, type ListenEngine, type PlayOptions } from './engine.ts';
import { pickVoice } from './voices.ts';

// A voice that has not started after this long did not start (some browsers stay silent rather than fail).
const START_MS = 6000;

const synth = () => (typeof speechSynthesis === 'undefined' ? null : speechSynthesis);

/** The voices of the device, once the browser has listed them (it lists none at first in Chrome). */
export function deviceVoices(): Promise<SpeechSynthesisVoice[]> {
  const speech = synth();
  if (!speech) return Promise.resolve([]);
  const now = speech.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speech.getVoices());
    speech.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

export function deviceEngine(lang: string, chosen: () => string): ListenEngine {
  let voice: SpeechSynthesisVoice | null = null;
  return {
    id: 'device',
    async prepare() {
      if (!synth()) throw new ListenError('no-voice');
      voice = pickVoice(await deviceVoices(), lang, chosen());
      if (!voice) throw new ListenError('no-voice');
    },
    play(sentences, options: PlayOptions) {
      const speech = synth()!;
      let at = options.from;
      let rate = options.rate;
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const say = () => {
        if (stopped) return;
        if (at >= sentences.length) return options.onEnd();
        const utterance = new SpeechSynthesisUtterance(sentences[at]);
        utterance.voice = voice;
        utterance.lang = voice?.lang ?? lang;
        utterance.rate = rate;
        timer = setTimeout(() => {
          if (stopped) return;
          stopped = true;
          speech.cancel();
          options.onError(new ListenError('failed').failure);
        }, START_MS);
        utterance.onstart = () => {
          clearTimeout(timer);
          options.onSentence(at);
        };
        utterance.onend = () => {
          clearTimeout(timer);
          at += 1;
          say();
        };
        utterance.onerror = (event) => {
          clearTimeout(timer);
          if (stopped || event.error === 'interrupted' || event.error === 'canceled') return;
          stopped = true;
          options.onError(event.error === 'not-allowed' ? 'blocked' : 'failed');
        };
        speech.speak(utterance);
      };
      speech.cancel();
      say();
      return {
        pause: () => speech.pause(),
        resume: () => speech.resume(),
        stop: () => {
          stopped = true;
          clearTimeout(timer);
          speech.cancel();
        },
        // Takes effect at the next sentence: an utterance keeps the rate it started with.
        setRate: (next) => {
          rate = next;
        },
      };
    },
  };
}
