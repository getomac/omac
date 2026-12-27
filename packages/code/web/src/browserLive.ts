// The browser of a task's agent, followed by this screen (#2071): what is known of it at all times (useTaskBrowser), and while
// it is shown, its live image and the user's gestures (LiveBrowser). The keys typed go out as they come and stay nowhere.
import { useEffect, useState } from 'react';
import { api, session } from '@omac/cockpit/web/api.ts';
import { batchOf, joinInputs, type Live, type LiveLink } from './browserInput.ts';
import { unpacker, type BrowserState, type FromGate, type Input, type Panel } from '@omac/code/browserWire.ts';

export type KnownBrowser = { state: BrowserState; linked: boolean; picture: number };

const OPEN_MS = 3000;
const CLOSED_MS = 15_000;
const SEEN_MS = 200;
// Two beats of the Core missed (HERE_MS, browserView.ts): the answer is dead, whatever the network says.
export const SILENT_MS = 25_000;
const RETRY_MS = [500, 1000, 2000, 4000];

// This page of the cockpit, the same after a reload: the hand is one screen's.
export const screenId = (() => {
  const made = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  let id = '';
  return () => {
    if (id) return id;
    try {
      id = sessionStorage.getItem('omac.screen') || made();
      sessionStorage.setItem('omac.screen', id);
    } catch {
      id = made();
    }
    return id;
  };
})();

// CALLS: how many calls of the browser the conversation shows; a new one is looked at at once.
export function useTaskBrowser(path: string, companion: boolean, calls: number): KnownBrowser | null {
  const [known, setKnown] = useState<{ path: string; browser: KnownBrowser | null }>({ path, browser: null });
  useEffect(() => {
    if (companion) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      let browser: KnownBrowser | null = null;
      if (document.visibilityState === 'visible') {
        try {
          browser = (await api<{ browser: KnownBrowser | null }>(`/api/task-browser?path=${encodeURIComponent(path)}`)).browser ?? null;
          if (alive) setKnown({ path, browser });
        } catch {}
      }
      if (alive) timer = setTimeout(() => void load(), browser?.linked || calls ? OPEN_MS : CLOSED_MS);
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, companion, calls]);
  return known.path === path ? known.browser : null;
}

const visible = () => document.visibilityState === 'visible';

type Hears = { changed(live: Live): void; picture(image: ImageBitmap): void };

export class LiveBrowser {
  private path: string;
  private panel: Panel;
  private hears: Hears;
  private live: Live = { link: 'opening', state: null, cursor: null };
  private stop: AbortController | null = null;
  private ended = false;
  private waiting: Input[] = [];
  private asked: { take?: boolean; give?: boolean; panel?: Panel } = {};
  private sending = false;
  private seen = 0;
  private seenTimer: ReturnType<typeof setTimeout> | null = null;
  private drawing = false;
  private late: Uint8Array | null = null;
  private pictured = false;

  constructor(path: string, panel: Panel, hears: Hears) {
    this.path = path;
    this.panel = panel;
    this.hears = hears;
    document.addEventListener('visibilitychange', this.shown);
    void this.follow();
  }

  close() {
    this.ended = true;
    document.removeEventListener('visibilitychange', this.shown);
    this.stop?.abort();
    if (this.seenTimer) clearTimeout(this.seenTimer);
  }

  // Hidden, this screen looks no more: the browser gives no image for it.
  private shown = () => {
    if (!visible()) this.stop?.abort();
    else if (!this.stop) void this.follow();
  };

  private set(next: Partial<Live>) {
    this.live = { ...this.live, ...next };
    if (!this.ended) this.hears.changed(this.live);
  }

  private async follow() {
    for (let failures = 0; !this.ended && visible() && !this.stop; failures++) {
      const stop = (this.stop = new AbortController());
      let silent = setTimeout(() => stop.abort(), SILENT_MS);
      try {
        const query = new URLSearchParams({ path: this.path, screen: screenId(), width: String(this.panel.width), height: String(this.panel.height), phone: this.panel.phone ? '1' : '0', density: String(this.panel.density ?? 1) });
        const answer = await fetch(`/api/task-browser/live?${query}`, { headers: { Authorization: `Bearer ${session.get().token}` }, signal: stop.signal, cache: 'no-store' });
        if (!answer.ok || !answer.body) throw new Error(String(answer.status));
        const packets = unpacker<FromGate>();
        const reader = answer.body.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          failures = 0;
          clearTimeout(silent);
          silent = setTimeout(() => stop.abort(), SILENT_MS);
          for (const { head, body } of packets(value)) this.heard(head, body);
        }
      } catch {}
      clearTimeout(silent);
      this.stop = null;
      if (this.ended || !visible()) return;
      if (this.live.link === 'live') this.set({ link: 'cut' });
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]));
    }
  }

  private heard(head: FromGate, body: Uint8Array) {
    if (head.type === 'state') {
      const { state } = head;
      const link: LiveLink = state.cut ? 'cut' : state.live === 'closed' ? 'closed' : this.pictured ? 'live' : 'opening';
      if (state.live === 'closed') void this.last();
      this.set({ state, link, ...(state.who === 'user' && { cursor: null }) });
    } else if (head.type === 'cursor') {
      this.set({ cursor: { x: head.x, y: head.y, presses: (this.live.cursor?.presses ?? 0) + (head.press ? 1 : 0) } });
    } else if (head.type === 'frame') {
      this.seen = head.n;
      this.saySeen(SEEN_MS);
      void this.draw(body);
    }
  }

  private saySeen(ms: number) {
    this.seenTimer ??= setTimeout(() => {
      this.seenTimer = null;
      void this.send();
    }, ms);
  }

  // One image drawn at a time, the newest: a slow phone skips some, it never falls behind.
  private async draw(jpeg: Uint8Array) {
    if (this.drawing) return void (this.late = jpeg);
    this.drawing = true;
    try {
      for (let next: Uint8Array | null = jpeg; next && !this.ended; next = this.late) {
        this.late = null;
        const image = await createImageBitmap(new Blob([next as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })).catch(() => null);
        if (!image || this.ended) break;
        this.hears.picture(image);
        this.pictured = true;
        if (this.live.link === 'opening' || (this.live.link === 'cut' && !this.live.state?.cut)) this.set({ link: 'live' });
      }
    } finally {
      this.drawing = false;
    }
  }

  // The last page kept, for a browser that is closed when this screen comes; one seen live stays as it is.
  private async last() {
    if (this.pictured) return;
    this.pictured = true;
    try {
      const answer = await fetch(`/api/task-browser/last?path=${encodeURIComponent(this.path)}`, { headers: { Authorization: `Bearer ${session.get().token}` }, cache: 'no-store' });
      if (answer.ok) await this.draw(new Uint8Array(await answer.arrayBuffer()));
    } catch {}
  }

  resized(panel: Panel) {
    this.panel = panel;
    this.asked.panel = panel;
    void this.send();
  }

  take() {
    this.asked = { panel: this.panel, take: true };
    void this.send();
  }

  give() {
    this.asked.give = true;
    return this.send();
  }

  input(input: Input) {
    this.waiting = joinInputs(this.waiting, input);
    void this.send();
  }

  // One request at a time, so that the gestures arrive in their order; what comes meanwhile leaves together.
  private async send() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (!this.ended && (this.waiting.length || this.seen || Object.keys(this.asked).length)) {
        const count = batchOf(this.waiting);
        const { seen } = this;
        const body = { path: this.path, screen: screenId(), ...this.asked, ...(this.seen && { seen: this.seen }), ...(this.waiting.length && { events: this.waiting.slice(0, count) }) };
        this.waiting = this.waiting.slice(count);
        this.asked = {};
        this.seen = 0;
        const answer = await fetch('/api/task-browser/act', { method: 'POST', headers: { Authorization: `Bearer ${session.get().token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
        // Gestures that did not arrive are not played later, on a page the user no longer sees the same.
        if (answer?.ok) continue;
        this.waiting = [];
        // What was seen is said again: the Core stops the image for a screen that says nothing.
        if (!seen || this.ended) continue;
        if (!this.seen) this.seen = seen;
        this.saySeen(RETRY_MS[1]);
        return;
      }
    } finally {
      this.sending = false;
    }
  }
}
