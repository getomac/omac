// The thin seam between the player and a voice (#1889): the player gives sentences, the engine says them. Two engines:
// Phonon, on the device (phonon.ts), and the device's own local voice (deviceVoice.ts). Nothing else knows which one speaks.

export type LoadProgress = { loaded: number; total: number | null };

export type PlayOptions = {
  from: number;
  rate: number;
  /** Called when sentence AT starts being heard. */
  onSentence: (at: number) => void;
  onEnd: () => void;
  onError: (error: ListenFailure) => void;
};

export type Playback = {
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setRate: (rate: number) => void;
};

export type ListenEngine = {
  id: 'phonon' | 'device';
  /** Ready to speak: downloads and starts what it needs, once; ONPROGRESS while downloading. */
  prepare: (onProgress?: (progress: LoadProgress) => void) => Promise<void>;
  play: (sentences: string[], options: PlayOptions) => Playback;
  /** The element the sound goes through, when it is one (lock screen, Media Session): Phonon's. */
  media?: HTMLMediaElement;
};

/** Why a voice did not speak, each with what to do (listen.error.* in i18n). */
export type ListenFailure = 'no-voice' | 'blocked' | 'failed' | 'not-installed' | 'download';

export class ListenError extends Error {
  readonly failure: ListenFailure;
  constructor(failure: ListenFailure, detail: string = failure) {
    super(detail);
    this.failure = failure;
  }
}

export const failureOf = (error: unknown): ListenFailure => (error instanceof ListenError ? error.failure : 'failed');
