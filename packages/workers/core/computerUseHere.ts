// omac — computer use on the Mac omac itself runs on (#2038, docs/WORKERS.md § 10): the orders computerUse.ts sends HERE, which
// no worker polls, run in place as `omac prim`, and what the driver of this Mac says, read again in the background. A reading
// asks the driver up to three questions of 10 s each: nothing waits for it, the cockpit shows the last one kept. Started
// by the server, on a Mac only; on any other machine nothing runs and look() does nothing.

import type { DatabaseSync } from 'node:sqlite';
import { keepHere, renew, settingOf, type DriverFacts } from './computerUse.ts';
import { HERE, complete, pending, queued, type WorkerOrder } from './workers.ts';

// `omac prim ARGS` within SECONDS: its exit code and its stdout.
export type RunPrim = (args: string[], seconds: number) => Promise<{ code: number; out: string }>;
type Options = { db: () => DatabaseSync; now: () => number; run: RunPrim; wait?: (milliseconds: number) => Promise<void> };

// Read again when the page asks and the last reading is older; and every ROUND_SECONDS while computer use is on here.
export const LOOK_SECONDS = 10;
const ROUND_SECONDS = 300;
const ORDER_SECONDS = 600;
const FACTS_SECONDS = 60;
// Once started, the daemon takes a moment to answer: read again SETTLE_TRIES times, a second apart, before it is said down.
const SETTLE_TRIES = 5;
// The orders that touch neither the driver's service nor its Stop, long ones: run beside the others, which go one at a time so
// that an Enable under way never lifts the Stop pressed after it.
const APART = new Set(['computer-use-install', 'computer-use-apps']);

// This machine is a Mac, as the bash tells it (OMAC_PLATFORM, on_linux).
export const onMac = (): boolean => (process.env.OMAC_PLATFORM || process.platform).toLowerCase() === 'darwin';

const factsOf = (out: string): DriverFacts | null => {
  try {
    const answer = JSON.parse(out.trim().split('\n').at(-1) ?? '') as { result?: { computerUse?: DriverFacts | null } };
    return answer.result?.computerUse ?? null;
  } catch {
    return null;
  }
};

export class ComputerUseHere {
  private readonly options: Options;
  private readonly running = new Set<string>();
  private line: Promise<unknown> = Promise.resolve();
  private reading: Promise<DriverFacts | null> | null = null;
  private lookedAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly drain = () => this.takeOrders();

  constructor(options: Options) {
    this.options = options;
  }

  get started(): boolean {
    return this.timer !== null;
  }

  // The orders left by a server that stopped go first, then this Mac is read. Resolves once read, for the tests.
  async start(): Promise<void> {
    if (this.started || !onMac()) return;
    queued.on(HERE, this.drain);
    this.timer = setInterval(() => void this.round(), ROUND_SECONDS * 1000);
    this.timer.unref();
    this.takeOrders();
    await this.round(true);
  }

  stop(): void {
    queued.off(HERE, this.drain);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // The page is open: this Mac read again, in the background, unless it was a moment ago.
  look(): void {
    if (this.started && this.options.now() - this.lookedAt >= LOOK_SECONDS) void this.read();
  }

  // This Mac read, then its daemon started again when its manifest is near its end (computerUse.ts renew). Off or under a Stop,
  // nothing asks the driver again until the page does.
  async round(always = false): Promise<void> {
    const { db, now } = this.options;
    const setting = settingOf(db(), HERE);
    if (!always && (!setting.enabled || setting.stoppedAt !== null)) return;
    if (await this.read()) renew(db(), HERE, now());
  }

  // One reading at a time, kept for the page and for the agents that start.
  private read(): Promise<DriverFacts | null> {
    this.lookedAt = this.options.now();
    return (this.reading ??= this.options.run(['computer-use-facts'], FACTS_SECONDS)
      .then(({ out }) => {
        const said = factsOf(out);
        if (said) keepHere(this.options.db(), said, this.options.now());
        return said;
      })
      .catch((error: Error) => (console.error(`omac serve: computer use on this Mac: ${error.message}`), null))
      .finally(() => (this.reading = null)));
  }

  private takeOrders(): void {
    for (const order of pending(this.options.db(), HERE)) {
      if (this.running.has(order.id)) continue;
      this.running.add(order.id);
      const run = () => this.options.run([order.name, ...order.args], ORDER_SECONDS).catch((error: Error) => ({ code: 1, out: JSON.stringify({ ok: false, error: error.message }) }));
      const answered = APART.has(order.name) ? run() : this.line.then(run);
      if (!APART.has(order.name)) this.line = answered;
      void answered.then((answer) => this.answered(order, answer)).catch((error: Error) => console.error(`omac serve: ${order.name}: ${error.message}`)).finally(() => this.running.delete(order.id));
    }
  }

  // What the driver says after ORDER is kept before the order is answered: the page never shows it done on the state of before.
  private async answered(order: WorkerOrder, { code, out }: { code: number; out: string }): Promise<void> {
    const { db, now, wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)) } = this.options;
    const said = factsOf(out);
    if (said) keepHere(db(), said, now());
    if (code === 0 && order.name === 'computer-use-apply' && order.args[0] !== '0') {
      for (let tries = 0, daemon = said?.daemon; daemon === 'down' && tries < SETTLE_TRIES; tries++) {
        await wait(1000);
        daemon = (await this.read())?.daemon ?? 'down';
      }
    }
    complete(db(), order.id, HERE, order.epoch, code, out, now());
  }
}
