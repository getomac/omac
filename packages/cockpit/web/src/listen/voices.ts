// Which device voices Listen may use (#1889): local ones only, in the cockpit's language. A voice that is not local (Google's
// in Chrome…) sends the text to its publisher: it is never listed nor picked, even when it is the only one. Pure.

export type DeviceVoice = { name: string; lang: string; voiceURI: string; localService: boolean };

const QUALITY = /premium|enhanced|améliorée|optimisée|natural|neural/i;

/** The local voices of LANG, the best first: premium or enhanced, then the language's own country (fr-FR), then the rest. */
export function localVoices<V extends DeviceVoice>(voices: readonly V[], lang: string): V[] {
  const base = lang.toLowerCase().split('-')[0];
  const home = `${base}-${base}`;
  const score = (voice: V) => (QUALITY.test(voice.name) ? 0 : 2) + (voice.lang.toLowerCase().replace('_', '-') === home ? 0 : 1);
  return voices
    .filter((voice) => voice.localService && voice.lang.toLowerCase().replace('_', '-').split('-')[0] === base)
    .map((voice, index) => ({ voice, index }))
    .sort((a, b) => score(a.voice) - score(b.voice) || a.index - b.index)
    .map(({ voice }) => voice);
}

/** The voice to speak with: the one chosen when it is still a local voice of LANG, else the best one, else none. */
export function pickVoice<V extends DeviceVoice>(voices: readonly V[], lang: string, chosen: string): V | null {
  const usable = localVoices(voices, lang);
  return usable.find((voice) => voice.voiceURI === chosen) ?? usable[0] ?? null;
}
