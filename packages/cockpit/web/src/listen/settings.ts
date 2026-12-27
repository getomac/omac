// The Listen settings of this device (#1889), kept in its localStorage: each device keeps its own voice and speed.
import { createStore } from '../store.ts';

export const RATES = [1, 1.25, 1.5] as const;
export type ListenSettings = {
  /** 'phonon' once its voice is installed on the server; 'device' for the device's own local voice. */
  engine: 'phonon' | 'device';
  /** Phonon's voice, by name (Augustin…); empty: the model's default. */
  voice: string;
  /** The device voice, by its voiceURI; empty: the best local one. */
  deviceVoice: string;
  rate: number;
};

const KEY = 'omac.listen';
const DEFAULTS: ListenSettings = { engine: 'phonon', voice: '', deviceVoice: '', rate: 1 };

function readSettings(): ListenSettings {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ListenSettings>;
    return {
      engine: kept.engine === 'device' ? 'device' : 'phonon',
      voice: typeof kept.voice === 'string' ? kept.voice : '',
      deviceVoice: typeof kept.deviceVoice === 'string' ? kept.deviceVoice : '',
      rate: RATES.includes(kept.rate as (typeof RATES)[number]) ? (kept.rate as number) : 1,
    };
  } catch {
    return DEFAULTS;
  }
}

export const listenSettings = createStore<ListenSettings>(typeof localStorage === 'undefined' ? DEFAULTS : readSettings());

export function setListen(patch: Partial<ListenSettings>) {
  listenSettings.set(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(listenSettings.get()));
  } catch {}
}

export const nextRate = (rate: number) => RATES[(RATES.indexOf(rate as (typeof RATES)[number]) + 1) % RATES.length];
