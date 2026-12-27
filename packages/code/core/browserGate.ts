// omac — the gate of the browser of a task's agent (#2071): it runs in the process of Playwright's MCP server (`browserGate.ts
// DIR CLI ARGS…`, started by packages/code/lib/browser-server), between the agent and that server. It holds the agent's calls
// while the user has the hand, keeps the history without any value, and gives the page to the cockpit through a socket in the
// browser's short folder. The Core, or a worker's daemon, is the only one to come to that socket. DIR, in the task's proof
// folder, says where it is (gate.json) and keeps the last page and the history (last.jpg, last.json).
// It loads neither the Core nor anything beyond its own files: every task's agent has one.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { agentHand, callAfter, forgotten, gestureEnded, give, here, mayAct, take, warnedAt, type Hand } from './browserHand.ts';
import { Typed } from './browserMask.ts';
import { PageView, onPage, type Kept } from './browserPage.ts';
import { mayRest, turnOf, type Turn } from './browserRest.ts';
import { Sharp, sharpScale } from './browserSharp.ts';
import { pack, unpacker, type BrowserState, type FromGate, type Gesture, type Input, type Panel, type ToGate } from './browserWire.ts';

export const BEAT_MS = 20_000;
// Claude Code gives up a call after 30 minutes without a word (docs/ARCHITECTURE.md): answered before, without an error.
export const HOLD_MS = 25 * 60_000;
export const QUIET_MS = 10_000;
export const PANEL_MS = 500;
const TICK_MS = 500;
// Whether it may close is looked at this often, and its own call to close waits this long.
export const REST_LOOK_MS = 30_000;
const CLOSE_MS = 20_000;
const CLOSE_ID = 'omac-rest';
// What the user does shows at once, without waiting for a sharp image.
const HURRY_MS = 1000;
const HISTORY = 100;
const NAME_CHARS = 120;
const HEIGHT_STEP = 40;
const HEIGHTS = [720, 1600];
const TEXT_KEYS = new Set(['Enter', 'Tab', 'Escape']);

type Rpc = { id?: string | number; method?: string; params?: any; result?: any; error?: unknown };
type Args = Record<string, any>;

const KINDS: Record<string, string> = {
  navigate: 'open', navigate_back: 'back', click: 'click', hover: 'hover', drag: 'drag', drop: 'drag', type: 'fill', fill_form: 'fill', select_option: 'select',
  press_key: 'key', wait_for: 'wait', take_screenshot: 'shot', resize: 'size', tabs: 'tab', close: 'close', handle_dialog: 'dialog', file_upload: 'file',
};
const kindOf = (tool: string) => KINDS[tool] ?? 'look';

// An address as the history and the files keep it: what follows ? or # may hold a code or a token.
export function plainAddress(url: string): string {
  return url.replace(/[?#].*$/s, '');
}

const textOf = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, NAME_CHARS) : '');

// What a gesture was done on, in the agent's own words; never what it typed, chose or evaluated.
export function nameOf(tool: string, args: Args): string {
  if (tool === 'navigate') return plainAddress(textOf(args.url)).replace(/^https?:\/\//, '');
  if (tool === 'fill_form') return textOf((Array.isArray(args.fields) ? args.fields : []).map((field: Args) => textOf(field?.element) || textOf(field?.name)).filter(Boolean).join(', '));
  if (tool === 'press_key') return textOf(args.key).length > 1 ? textOf(args.key) : '';
  if (tool === 'resize') return `${Number(args.width)} × ${Number(args.height)}`;
  if (tool === 'drag') return textOf(args.startElement);
  return textOf(args.element);
}

// The name Playwright found itself, in the code it says it ran, for a call that gave only a reference.
const foundName = (text: string) => textOf(/\bname: '((?:[^'\\]|\\.)*)'/.exec(text)?.[1]?.replace(/\\(.)/g, '$1'));

export type View = Pick<PageView, 'state' | 'size' | 'agentTab' | 'watch' | 'frameTaken' | 'sharp' | 'resize' | 'act' | 'field' | 'handStarts' | 'handEnds' | 'reveal' | 'picture' | 'memory' | 'comesBack' | 'noHand'>;
export type Words = { back: string; stale: string; held: string; hidden: string; reopened: string; gone: string };
type Held = { message: Rpc; at: number; beatAt: number; beats: number };
type Running = { gesture: Gesture; tool: string; args: Args; told: string };
// The browser closed at rest: what it showed, and what it takes to open it again.
type Asleep = { shown: Pick<BrowserState, 'url' | 'title' | 'size'>; url: string; kept: Kept };
type Ends = {
  toAgent(line: string): void;
  toServer(line: string): void;
  toCockpit(head: FromGate, body?: Uint8Array): void;
  image(jpeg: Buffer): void;
  // `sharpen` is called after MS, in place of the time asked before.
  wake(ms: number): void;
  keep(state: BrowserState, picture: Buffer | null): void;
  // The agent's turn, and when it asked for the user's hand in its browser (browserRest.ts).
  turn(): { turn: Turn; help: number };
  words: Words;
  now(): number;
};

export class Gate {
  private hand: Hand = agentHand();
  private ending = false;
  private held: Held[] = [];
  private running = new Map<string | number, Running>();
  private history: Gesture[] = [];
  private typed = new Typed();
  private fieldRead = true;
  // One thing at a time towards the server and the page: a call never starts while the page is resized or pictured.
  private turn: Promise<unknown> = Promise.resolve();
  private inputs: Promise<unknown> = Promise.resolve();
  private panel: Panel | null = null;
  private panelAt = 0;
  private agentSized = false;
  private sizing = false;
  private natural: { width: number; height: number } | null = null;
  private beforePhone: { width: number; height: number } | null = null;
  private quietSince = 0;
  private watched: Panel | null = null;
  private sharp = new Sharp();
  private asleep: Asleep | null = null;
  private resting: Promise<void> | null = null;
  private closed: (() => void) | null = null;
  // The last time the browser served: a call, a hand, a screen.
  private leftAt = 0;
  private restLookedAt = 0;
  private ends: Ends;
  private view: View;

  constructor(view: View, ends: Ends, history: Gesture[] = []) {
    this.view = view;
    this.ends = ends;
    this.history = history.slice(-HISTORY);
  }

  // ── The agent's calls ─────────────────────────────────────────────────────

  fromAgent(line: string) {
    const message = parsed(line);
    if (message?.method === 'notifications/cancelled') this.held = this.held.filter((one) => one.message.id !== message.params?.requestId);
    if (message?.method !== 'tools/call' || message.id === undefined) return void this.next(() => this.ends.toServer(line));
    if (this.hand.who !== 'agent' || this.ending) {
      const now = this.ends.now();
      this.held.push({ message, at: now, beatAt: now, beats: 0 });
      return;
    }
    if (this.resting) return void this.resting.then(() => this.fromAgent(line));
    this.call(message);
  }

  private next(work: () => unknown) {
    this.turn = this.turn.then(work).catch(() => undefined);
    return this.turn;
  }

  private call(message: Rpc) {
    const tool = String(message.params?.name ?? '').replace(/^browser_/, '');
    const args = (message.params?.arguments ?? {}) as Args;
    const { asleep } = this;
    const { words } = this.ends;
    const verdict = callAfter(asleep ? { ...this.hand, back: true } : this.hand, tool);
    // Closed at rest, it opens at the first call that needs no element of the page before.
    if (asleep && verdict === 'stale') return this.answer(message, words.gone);
    this.hand = { ...this.hand, back: false };
    if (verdict === 'stale') return this.answer(message, words.stale);
    if (asleep) {
      this.asleep = null;
      this.view.comesBack({ kept: asleep.kept, url: tool === 'navigate' || tool === 'close' ? '' : asleep.url, size: this.agentSized ? asleep.shown.size : null });
    }
    const gesture: Gesture = { at: this.ends.now(), kind: kindOf(tool), name: this.hide(nameOf(tool, args)), by: 'agent' };
    this.running.set(message.id!, { gesture, tool, args, told: verdict !== 'told' ? '' : asleep ? words.reopened : words.back });
    if (tool === 'resize') this.agentSized = true;
    this.quietSince = 0;
    this.changed();
    void this.next(async () => {
      // The browser is about to go: its last page is taken before.
      if (tool === 'close') await this.keepLast();
      this.ends.toServer(JSON.stringify(message));
    });
  }

  private answer(message: Rpc, text: string) {
    this.ends.toAgent(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }] } }));
  }

  fromServer(line: string) {
    const message = this.running.size || line.includes(CLOSE_ID) ? parsed(line) : null;
    // Its own call: the agent hears nothing of it.
    if (message?.id === CLOSE_ID && message.method === undefined) return void this.closed?.();
    const ended = message && message.method === undefined && message.id !== undefined ? this.running.get(message.id) : undefined;
    if (!message || !ended) return this.ends.toAgent(line);
    this.running.delete(message.id!);
    const text = (message.result?.content ?? []).map((part: any) => part?.text ?? '').join('\n');
    const failed = !!message.error || !!message.result?.isError;
    this.remember({ ...ended.gesture, name: ended.gesture.name || this.hide(foundName(text)), ...(failed && { failed }) });
    if (ended.tool === 'tabs' && !failed) this.view.agentTab(String(ended.args.action), ended.args.index);
    if (ended.told && message.result) {
      message.result.content = [{ type: 'text', text: ended.told }, ...(message.result.content ?? [])];
      this.ends.toAgent(JSON.stringify(message));
    } else this.ends.toAgent(line);
    if (!this.running.size) {
      this.quietSince = this.leftAt = this.ends.now();
      const before = this.hand.who;
      this.hand = gestureEnded(this.hand, this.ends.now());
      if (before === 'asked') this.handStarts();
      this.sharpen();
    }
    this.changed();
  }

  private remember(gesture: Gesture) {
    const last = this.history.at(-1);
    if (last?.kind === 'look' && gesture.kind === 'look' && last.name === gesture.name) this.history.pop();
    this.history = [...this.history, gesture].slice(-HISTORY);
  }

  // ── What goes out ─────────────────────────────────────────────────────────

  // Every text Playwright answers or writes in a file passes here (browserPage.ts). While the user has the hand no call
  // runs: the only text is the console's, and a page may log each key.
  hide(text: string): string {
    return this.hand.who === 'user' ? this.ends.words.hidden : this.typed.mask(text);
  }

  userActs() {
    return this.hand.who === 'user';
  }

  state(): BrowserState {
    const running = [...this.running.values()].at(-1);
    return {
      ...this.view.state(), ...(this.asleep && { ...this.asleep.shown, live: 'closed' as const, asleep: true }), who: this.hand.who, screen: this.hand.screen, noHand: this.view.noHand,
      endsAt: warnedAt(this.hand, this.ends.now()), doing: running?.gesture ?? null, history: this.history, at: this.ends.now(),
    };
  }

  changed() {
    this.ends.toCockpit({ type: 'state', state: this.state() });
  }

  // Kept on disk: no address after ?, no title nor name with what the user typed.
  private kept(): BrowserState {
    const state = this.state();
    return { ...state, url: plainAddress(this.typed.mask(state.url)), title: this.typed.mask(state.title), screen: '', dialog: undefined, endsAt: undefined, doing: null };
  }

  private async keepLast() {
    if (this.hand.who !== 'agent' || this.view.state().live === 'closed') return;
    const picture = await this.view.picture();
    if (this.hand.who === 'agent') this.ends.keep(this.kept(), picture);
  }

  // The agent's session ends: the last page, then the server is told.
  async end() {
    await this.next(() => this.keepLast());
  }

  // ── The cockpit ───────────────────────────────────────────────────────────

  fromCockpit(message: ToGate) {
    const now = this.ends.now();
    switch (message.type) {
      case 'watch': {
        if (!message.on || !this.watched) this.sharp.reset();
        if (this.watched) this.leftAt = now;
        const before = this.watched;
        this.watched = message.on ? message.panel ?? { width: 1280, height: 720 } : null;
        this.view.watch(this.watched);
        // The image was made for the size of before.
        if (before && this.watched && sharpScale(this.view.size(), before) !== sharpScale(this.view.size(), this.watched)) {
          this.sharp.resized(now);
          this.sharpen();
        }
        this.panel = message.on ? message.panel ?? null : null;
        this.panelAt = now;
        if (this.beforePhone && this.panel?.phone && this.hand.who === 'user') this.phoneFit(this.panel);
        return;
      }
      case 'ack': return this.view.frameTaken();
      case 'here':
        this.hand = here(this.hand, message.screen, now);
        return;
      case 'take': return this.taken(message.screen, message.panel, now);
      case 'give':
        if (this.hand.who !== 'agent' && this.hand.screen === message.screen) void this.release();
        return;
      case 'input':
        if (this.ending || !mayAct(this.hand, message.screen)) return;
        if (warnedAt(this.hand, now)) this.next(() => this.changed());
        this.hand = { ...this.hand, usedAt: now, hereAt: now };
        this.inputs = this.inputs.then(() => this.played(message.screen, message.events)).catch(() => undefined);
    }
  }

  private taken(screen: string, panel: Panel | undefined, now: number) {
    if (this.ending || this.resting || this.view.noHand || this.view.state().live === 'closed') return;
    const before = this.hand.who;
    this.hand = take(this.hand, screen, this.running.size > 0, now);
    if (panel) this.panel = panel;
    if (before !== 'user' && this.hand.who === 'user') this.handStarts();
    else if (before === 'user' && panel) this.handMoves(panel);
    this.changed();
  }

  private handStarts() {
    this.view.handStarts();
    this.remember({ at: this.ends.now(), kind: 'take', name: '', by: 'user' });
    const { panel } = this;
    if (!panel?.phone) return;
    this.beforePhone = this.view.size();
    this.phoneFit(panel);
  }

  // From one screen of the user to another: the page has the size this one needs.
  private handMoves(panel: Panel) {
    const before = this.beforePhone;
    if (panel.phone) {
      this.beforePhone ??= this.view.size();
      this.phoneFit(panel);
    } else if (before) {
      this.beforePhone = null;
      this.inputs = this.inputs.then(() => this.resize(before.width, before.height)).catch(() => undefined);
    }
  }

  // On a phone the page takes the screen's own size, and what the keyboard leaves of it: a field would be unreadable else.
  private phoneFit({ width, height }: Panel) {
    this.inputs = this.inputs.then(async () => {
      const size = this.view.size();
      if (this.hand.who !== 'user' || (size.width === width && size.height === height)) return;
      await this.resize(width, height);
      await this.view.reveal();
    }).catch(() => undefined);
  }

  private async played(screen: string, events: Input[]) {
    for (const event of events) {
      if (!mayAct(this.hand, screen)) return;
      if (event.kind === 'text') {
        this.typed.add(event.text);
        this.fieldRead = false;
      } else if (event.kind === 'key' && event.key === 'Backspace') this.typed.erase();
      // What follows may send the field or leave it: its value is read before.
      else if (event.kind === 'down' || event.kind === 'go' || (event.kind === 'key' && TEXT_KEYS.has(event.key))) await this.readField();
      await this.view.act(event);
    }
  }

  private async readField() {
    this.typed.commit();
    if (this.fieldRead) return;
    this.fieldRead = true;
    this.typed.field(await this.view.field());
  }

  // The hand goes back to the agent: what was typed is hidden first, then what waited goes on.
  async release() {
    if (this.ending || this.hand.who === 'agent') return;
    this.ending = true;
    const had = this.hand.who === 'user';
    try {
      if (had) {
        await this.inputs;
        await this.readField();
        await this.view.handEnds();
        if (this.beforePhone) await this.resize(this.beforePhone.width, this.beforePhone.height);
        this.remember({ at: this.ends.now(), kind: 'give', name: '', by: 'user' });
      }
    } finally {
      this.beforePhone = null;
      this.hand = give(this.hand);
      this.ending = false;
      this.quietSince = this.leftAt = this.ends.now();
      for (const { message } of this.held.splice(0)) this.call(message);
      this.changed();
    }
  }

  // ── The image ─────────────────────────────────────────────────────────────

  // Chrome fits the page of before in the size of now for a while: no sharp image of that.
  private async resize(width: number, height: number) {
    await this.view.resize(width, height);
    this.sharp.resized(this.ends.now());
    this.sharpen();
  }

  // A live image. One that is not shown is taken all the same: Chrome gives the next only then.
  frame(jpeg: Buffer) {
    const now = this.ends.now();
    if (this.sharp.heard(jpeg, now, this.hand.who === 'user' && now - this.hand.usedAt < HURRY_MS)) this.ends.image(jpeg);
    else this.view.frameTaken();
    this.sharpen();
  }

  // The page at rest, at the density of the screen. Never during a call of the agent, whose own captures it would cross:
  // one that comes meanwhile waits for it.
  sharpen() {
    const due = this.sharp.due();
    if (due === null || !this.watched || this.running.size) return;
    const left = due - this.ends.now();
    if (left > 0) return this.ends.wake(left);
    this.sharp.starts();
    void this.next(async () => {
      const jpeg = this.watched && !this.running.size ? await this.view.sharp(sharpScale(this.view.size(), this.watched)) : null;
      if (jpeg && this.watched) this.ends.image(jpeg);
      this.sharp.ends(!!jpeg, this.ends.now());
    }).then(() => this.sharpen());
  }

  // ── The clock, every TICK_MS ──────────────────────────────────────────────

  tick() {
    const now = this.ends.now();
    if (forgotten(this.hand, now) || (this.hand.who !== 'agent' && this.view.state().live === 'closed')) void this.release();
    else if (warnedAt(this.hand, now) && now - warnedAt(this.hand, now)! + 60_000 < TICK_MS) this.changed();
    for (const held of [...this.held]) {
      if (now - held.at >= HOLD_MS) {
        this.held = this.held.filter((one) => one !== held);
        this.answer(held.message, this.ends.words.held);
      } else if (now - held.beatAt >= BEAT_MS) {
        held.beatAt = now;
        const progressToken = held.message.params?._meta?.progressToken;
        if (progressToken !== undefined) this.ends.toAgent(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress: ++held.beats } }));
      }
    }
    if (this.hand.who !== 'agent' || this.running.size) return;
    if (this.quietSince && now - this.quietSince >= QUIET_MS) {
      this.quietSince = 0;
      void this.next(() => this.keepLast());
    }
    this.fit(now);
    if (now - this.restLookedAt < REST_LOOK_MS) return;
    this.restLookedAt = now;
    if (this.unused(now)) this.rest();
  }

  // ── At rest ───────────────────────────────────────────────────────────────

  private unused(now: number) {
    return !this.watched && this.hand.who === 'agent' && !this.ending && !this.running.size && this.view.state().live === 'open'
      && mayRest({ now, left: this.leftAt, ...this.ends.turn() });
  }

  // Closed by the agent's own tool, asked by the gate: Playwright opens it again at the next call. A call that comes
  // meanwhile waits for the end.
  private rest() {
    if (this.resting) return;
    this.resting = this.next(async () => {
      await this.keepLast();
      const kept = await this.view.memory();
      if (!kept || !this.unused(this.ends.now())) return;
      const { url, title, size } = this.view.state();
      const asleep = { shown: { url: plainAddress(this.typed.mask(url)), title: this.typed.mask(title), size }, url, kept };
      const answered = new Promise<void>((resolve) => (this.closed = resolve));
      this.ends.toServer(JSON.stringify({ jsonrpc: '2.0', id: CLOSE_ID, method: 'tools/call', params: { name: 'browser_close', arguments: {} } }));
      const late = setTimeout(() => this.closed?.(), CLOSE_MS);
      await answered;
      clearTimeout(late);
      this.asleep = asleep;
      this.remember({ at: this.ends.now(), kind: 'rest', name: '', by: 'agent' });
      this.ends.keep(this.kept(), null);
    }).then(() => {
      this.resting = this.closed = null;
      this.changed();
    });
  }

  // The page's height follows the panel's shape, its width never: the width is what the agent tests. Between two gestures,
  // once the panel has stopped moving, and never again once the agent chose a size.
  private fit(now: number) {
    if (this.agentSized || this.sizing || now - this.panelAt < PANEL_MS || this.view.state().live === 'closed') return;
    const size = this.view.size();
    if (!this.panel && !this.natural) return;
    this.natural ??= size;
    const { panel, natural } = this;
    const wanted = panel?.width ? Math.min(HEIGHTS[1], Math.max(HEIGHTS[0], Math.floor((natural.width * panel.height) / panel.width / HEIGHT_STEP) * HEIGHT_STEP)) : natural.height;
    if (!panel) this.natural = null;
    if (wanted === size.height) return;
    this.sizing = true;
    void this.next(() => this.resize(natural.width, wanted)).finally(() => (this.sizing = false));
  }
}

function parsed(line: string): Rpc | null {
  try {
    const message = JSON.parse(line);
    return message && typeof message === 'object' ? message : null;
  } catch {
    return null;
  }
}

// When the report in TEXT asked for the user's hand in the browser, 0 when it does not.
export function helpAsked(text: string): number {
  const report = parsed(text) as { browser?: boolean; status?: string; at?: number } | null;
  return report?.browser && report.status === 'blocked' ? Number(report.at) * 1000 || 0 : 0;
}

// The lines of a stream of text, whatever the pieces it comes in.
function lines(each: (line: string) => void) {
  const decoder = new TextDecoder();
  let kept: string[] = [];
  return (chunk: Uint8Array | string) => {
    const parts = (typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })).split('\n');
    for (const part of parts.slice(0, -1)) {
      const line = kept.join('') + part;
      kept = [];
      if (line.trim()) each(line);
    }
    if (parts.at(-1)) kept.push(parts.at(-1)!);
  };
}

function main(dir: string, cli: string, args: string[]) {
  const agent = process.stdin;
  const write = process.stdout.write.bind(process.stdout) as (text: string) => boolean;
  const server = new PassThrough();
  const read = (name: string) => {
    try {
      return fs.readFileSync(name, 'utf-8');
    } catch {
      return '';
    }
  };
  const home = path.resolve(import.meta.dirname, '../../..');
  // A prompt as `omac prompts --text` gives it: the machine's override unless it is blank, else the default.
  const said = (name: string) => read(path.join(home, 'prompts.local', `${name}.md`)).trim() || fs.readFileSync(path.join(home, 'prompts', `${name}.md`), 'utf-8').trim();
  const word = (name: string) => said(`browser-hand-${name}`);
  const file = (name: string) => path.join(dir, name);
  const put = (name: string, content: string | Buffer) => {
    fs.writeFileSync(`${file(name)}.${process.pid}.tmp`, content, { mode: 0o600 });
    fs.renameSync(`${file(name)}.${process.pid}.tmp`, file(name));
  };
  const history = (): Gesture[] => {
    try {
      return JSON.parse(fs.readFileSync(file('last.json'), 'utf-8')).history ?? [];
    } catch {
      return [];
    }
  };
  const watchers = new Map<net.Socket, Panel | null>();
  let frame = 0;
  const say = (head: FromGate, body?: Uint8Array) => {
    if (!watchers.size) return;
    const packet = pack(head, body);
    for (const [socket, panel] of watchers) if (panel || (head.type !== 'frame' && head.type !== 'cursor')) socket.write(packet);
  };
  let gate: Gate | null = null;
  let told: NodeJS.Timeout | null = null;
  let waking: NodeJS.Timeout | null = null;
  const view = new PageView({
    frame: (jpeg) => gate?.frame(jpeg),
    cursor: (x, y, press) => say({ type: 'cursor', x, y, press }),
    changed: () => gate?.changed(),
    hide: (text) => gate?.hide(text) ?? text,
    userActs: () => gate?.userActs() ?? false,
  });
  gate = new Gate(view, {
    toAgent: (line) => write(`${line}\n`),
    toServer: (line) => void server.write(`${line}\n`),
    toCockpit: (head) => {
      if (head.type !== 'state') return say(head);
      // Several changes of one gesture are one message.
      told ??= setTimeout(() => {
        told = null;
        say({ type: 'state', state: gate!.state() });
      }, 25);
    },
    image: (jpeg) => say({ type: 'frame', n: ++frame, ...view.size() }, jpeg),
    wake: (ms) => {
      if (waking) clearTimeout(waking);
      waking = setTimeout(() => gate!.sharpen(), ms).unref();
    },
    keep: (state, picture) => {
      if (picture) put('last.jpg', picture);
      put('last.json', JSON.stringify(state));
    },
    words: { back: word('back'), stale: word('stale'), held: word('held'), hidden: word('hidden'), reopened: said('browser-rest-back'), gone: said('browser-rest-stale') },
    turn: () => ({ turn: turnOf(read(path.join(dir, '../../../agents', process.env.OMAC_AGENT_NAME || '-'))), help: helpAsked(read(path.join(dir, '../report.json'))) }),
    now: Date.now,
  }, history());

  const socketFile = path.join(process.env.TMPDIR || '/tmp', 'view.sock');
  const listening = net.createServer((socket) => {
    watchers.set(socket, null);
    const packets = unpacker<ToGate>();
    socket.write(pack({ type: 'state', state: gate!.state() }));
    socket.on('data', (chunk) => {
      try {
        for (const { head } of packets(chunk)) {
          if (head.type === 'watch') watchers.set(socket, head.on ? head.panel ?? { width: 1280, height: 720 } : null);
          gate!.fromCockpit(head);
        }
      } catch {
        socket.destroy();
      }
    });
    const gone = () => {
      if (watchers.delete(socket) && ![...watchers.values()].some(Boolean)) gate!.fromCockpit({ type: 'watch', on: false });
    };
    socket.on('close', gone);
    socket.on('error', gone);
  });
  listening.unref();
  let open = false;
  onPage(async (page) => {
    view.register(page);
    start();
    await view.restore(page);
  });
  const start = () => {
    if (open) return;
    open = true;
    setInterval(() => gate!.tick(), TICK_MS).unref();
    listening.listen(socketFile, () => {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.chmodSync(socketFile, 0o600);
      put('gate.json', JSON.stringify({ socket: socketFile, pid: process.pid }));
    });
  };
  process.on('exit', () => {
    try {
      if (JSON.parse(fs.readFileSync(file('gate.json'), 'utf-8')).pid === process.pid) fs.rmSync(file('gate.json'));
    } catch {}
  });

  Object.defineProperty(process, 'stdin', { value: server });
  const fromServer = lines((line) => gate!.fromServer(line));
  process.stdout.write = ((chunk: Uint8Array | string, encoding?: unknown, done?: () => void) => {
    fromServer(chunk);
    (typeof encoding === 'function' ? encoding as () => void : done)?.();
    return true;
  }) as typeof process.stdout.write;
  agent.on('data', lines((line) => gate!.fromAgent(line)));
  agent.on('end', () => void gate!.end().finally(() => server.end()));
  process.argv = [process.argv[0], cli, ...args];
  createRequire(import.meta.url)(cli);
}

if (import.meta.main) main(process.argv[2], process.argv[3], process.argv.slice(4));
