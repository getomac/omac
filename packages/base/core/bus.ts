// omac — what changed, told once to everyone: one loop looks at the state
// files each second (the stat calls no longer depend on how many pages
// listen), reads the domains that changed (packages/base/core/state.ts) and hands them to
// the open streams as a patch. What the Core writes itself (jobs, usage) is
// published at the write.

import { BOOT, DEVICES, DOMAINS, askedView, beatAge } from './state.ts';

export type Message = { event: 'patch' | 'beat' | 'view' | 'jobs' | 'usage'; data: unknown; seq?: number } | { event: 'tick' } | { event: 'revoked' };
type Listener = (message: Message) => void;
type Follower = (value: any) => void;
type Domain = { stamp: () => string | Promise<string>; read: () => unknown };

const TICK_MS = 1000;
const BEAT_EVERY_TICKS = 5;

// What a stream that was opening queued and the snapshot it then sent already includes is not sent again: a patch
// up to the snapshot's cursor, a jobs list not newer than the one sent (its version).
export const followsSnapshot = (message: Message, cursor: number, jobsVersion: number): boolean => {
  if (message.event === 'patch') return (message.seq ?? Infinity) > cursor;
  if (message.event === 'jobs') return Number((message.data as { version?: number })?.version ?? Infinity) > jobsVersion;
  return true;
};

// What a patch says of each domain it carries: `revs`, its revision, which only goes up while the server runs.
// Every message the bus publishes has a `seq`; a snapshot (snapshot()) is exactly the state at its `cursor`, the
// last seq it includes, so a stream that opens sends it and then only the messages that follow (packages/cockpit/core/api.ts).
export class Bus {
  private stamps = new Map<string, string>();
  private revs: Record<string, number> = {};
  private current: Record<string, unknown> = {};
  private seq = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Map<Listener, string>();
  private followers = new Map<string, Follower[]>();
  private viewStamp: string | null = null;
  private ticks = 0;

  private domains: Record<string, Domain>;

  constructor(domains: Record<string, Domain> = DOMAINS) {
    this.domains = domains;
  }

  subscribe(listener: Listener, token: string): () => void {
    this.listeners.set(listener, token);
    return () => {
      this.listeners.delete(listener);
    };
  }

  follow(domain: string, follower: Follower) {
    this.followers.set(domain, [...(this.followers.get(domain) ?? []), follower]);
  }

  publish(message: Message) {
    const sent: Message = message.event === 'tick' || message.event === 'revoked' ? message : { ...message, seq: ++this.seq };
    for (const listener of [...this.listeners.keys()]) {
      try {
        listener(sent);
      } catch (error) {
        console.error(`omac serve: a listener failed: ${error}`);
      }
    }
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  // The domains that changed, read, handed to their followers and published as one patch. A change is consumed
  // (its stamp kept) only once published: a domain that fails to read, or a follower that throws, loses nothing:
  // the first is read again next time, the others are not held back.
  refresh(silent = false): Promise<string[]> {
    return this.exclusive(async () => {
      const changed: Record<string, unknown> = {};
      const stamps = new Map<string, string>();
      for (const [name, domain] of Object.entries(this.domains)) {
        try {
          const stamp = await domain.stamp();
          if (stamp === this.stamps.get(name)) continue;
          changed[name] = await domain.read();
          stamps.set(name, stamp);
        } catch (error) {
          console.error(`omac serve: ${name}: ${error}`);
        }
      }
      const names = Object.keys(changed);
      if (!names.length) return names;
      const revs: Record<string, number> = {};
      for (const name of names) {
        this.current[name] = changed[name];
        revs[name] = this.revs[name] = (this.revs[name] ?? 0) + 1;
      }
      for (const name of names) {
        for (const follower of this.followers.get(name) ?? []) {
          try {
            follower(changed[name]);
          } catch (error) {
            console.error(`omac serve: a follower of ${name} failed: ${error}`);
          }
        }
      }
      if (!silent) this.publish({ event: 'patch', data: { ...changed, revs } });
      for (const [name, stamp] of stamps) this.stamps.set(name, stamp);
      return names;
    });
  }

  // The state as the stream and /api/state give it: every domain at its revision, and the cursor it is exact at.
  async snapshot(): Promise<Record<string, any>> {
    await this.refresh();
    return { ...this.current, beat: beatAge(), boot: BOOT, revs: { ...this.revs }, cursor: this.seq };
  }

  private dropRevoked() {
    const alive = new Map<string, boolean>();
    for (const [listener, token] of [...this.listeners]) {
      if (!alive.has(token)) alive.set(token, DEVICES.find(token) !== null);
      if (!alive.get(token)) {
        this.listeners.delete(listener);
        listener({ event: 'revoked' });
      }
    }
  }

  private async tick(silent: boolean) {
    const changed = await this.refresh(silent);
    if (silent) {
      this.viewStamp = askedView().stamp;
      return;
    }
    this.dropRevoked();
    const { stamp, view } = askedView();
    if (stamp !== this.viewStamp) {
      this.viewStamp = stamp;
      if (view.view || view.card) this.publish({ event: 'view', data: view });
    }
    if (!changed.length && this.ticks % BEAT_EVERY_TICKS === 0) this.publish({ event: 'beat', data: { beat: beatAge() } });
    this.publish({ event: 'tick' });
    this.ticks += 1;
  }

  async start() {
    for (let started = false; !started; ) {
      try {
        await this.tick(true);
        started = true;
      } catch (error) {
        console.error(`omac serve: ${error}`);
        await new Promise((resolve) => setTimeout(resolve, TICK_MS));
      }
    }
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, TICK_MS));
      try {
        await this.tick(false);
      } catch (error) {
        console.error(`omac serve: ${error}`);
      }
    }
  }
}

export const BUS = new Bus();
