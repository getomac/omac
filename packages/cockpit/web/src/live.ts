// The cockpit's streams from omac serve (#621): the state, a chat, an agent's screen, each one
// a subject followed with the same rules, checked each second while the page is visible. A
// stream is opened again when it said nothing for its QUIET time (the server beats on the state
// and the chat), when the page comes back to the front or the network back online; one that has
// not answered since it was opened, or that the browser closed, is tried again after 1 s, then
// twice as long each time up to 10 s.

type Handlers = Record<string, (data: any) => void>;

export type FollowOptions = {
  // Silence after which the stream is opened again; none for a stream the server may leave quiet.
  quietMs?: number;
  // Each time the stream is opened again: what to do meanwhile (read the chat once, say the
  // cockpit is reconnecting).
  onReopen?: () => void;
  onHeard?: () => void;
  onError?: (source: EventSource) => void;
  // A stream that ends on its own (an agent's screen gone) is not opened again.
  endEvent?: string;
};

export type Followed = { close: () => void; reopen: () => void; source: () => EventSource | null };

const PATIENCE_MAX_MS = 10000;
const followed = new Set<Follower>();

class Follower {
  private events: EventSource | null = null;
  private opened = 0;
  private heard = 0;
  private patience = 1000;
  private ended = false;

  private url: () => string;
  private handlers: Handlers;
  private options: FollowOptions;

  constructor(url: () => string, handlers: Handlers, options: FollowOptions) {
    this.url = url;
    this.handlers = handlers;
    this.options = options;
  }

  open() {
    this.events?.close();
    this.opened = Date.now();
    const source = new EventSource(this.url());
    for (const [name, handler] of Object.entries(this.handlers)) {
      source.addEventListener(name, (event) => {
        this.heard = Date.now();
        this.patience = 1000;
        this.options.onHeard?.();
        handler(JSON.parse((event as MessageEvent).data));
      });
    }
    if (this.options.endEvent) {
      source.addEventListener(this.options.endEvent, () => {
        this.ended = true;
        source.close();
      });
    }
    source.onerror = () => this.options.onError?.(source);
    this.events = source;
  }

  reopen() {
    if (this.ended) return;
    this.patience = 1000;
    this.options.onReopen?.();
    this.open();
  }

  close() {
    this.ended = true;
    this.events?.close();
    this.events = null;
    followed.delete(this);
  }

  source() {
    return this.events;
  }

  tick(now: number) {
    if (this.ended || !this.events) return;
    const silent = this.heard < this.opened || this.events.readyState === EventSource.CLOSED;
    if (!silent) {
      if (this.options.quietMs && now - this.heard > this.options.quietMs) this.reopen();
      return;
    }
    if (now - this.opened <= this.patience) return;
    this.patience = Math.min(this.patience * 2, PATIENCE_MAX_MS);
    this.options.onReopen?.();
    this.open();
  }
}

// Follows URL's stream, a handler per event name, until close().
export function follow(url: () => string, handlers: Handlers, options: FollowOptions = {}): Followed {
  const follower = new Follower(url, handlers, options);
  followed.add(follower);
  follower.open();
  return { close: () => follower.close(), reopen: () => follower.reopen(), source: () => follower.source() };
}

const reopenAll = () => followed.forEach((follower) => follower.reopen());
const back = new Set<() => void>();

// What else comes back with the page or the network (the state's start, when it never opened), until the function it gives is called.
export const onBack = (run: () => void) => {
  back.add(run);
  return () => void back.delete(run);
};

// How long to wait before each new try of what did not reach the server: 1 s, then twice longer each time up to 10 s.
export function growingWait() {
  let wait = 1000;
  return {
    next: () => {
      const now = wait;
      wait = Math.min(wait * 2, PATIENCE_MAX_MS);
      return now;
    },
    reset: () => (wait = 1000),
  };
}

// Ends when a new try is due: after WAIT ms with the page visible, at once when the page or the network comes back.
export const nextTry = (wait: number) => new Promise<void>((resolve) => {
  const due = () => {
    if (document.visibilityState !== 'visible') return;
    clearTimeout(timer);
    stop();
    resolve();
  };
  const timer = setTimeout(due, wait);
  const stop = onBack(due);
});

setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  const now = Date.now();
  followed.forEach((follower) => follower.tick(now));
}, 1000);

const comeBack = () => {
  reopenAll();
  back.forEach((run) => run());
};

document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && comeBack());
window.addEventListener('pageshow', (event) => event.persisted && comeBack());
window.addEventListener('online', comeBack);
