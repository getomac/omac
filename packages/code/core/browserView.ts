// omac — the browser of each task's agent as the cockpit sees it (#2071): one room per task, between the gate of that browser
// (browserGate.ts: its socket here, or the link a worker's daemon keeps, browserLink.ts) and the screens that look at it.
// All of it is in memory: what the user types goes through and is written nowhere. The image is asked of the browser only
// while a screen looks, and at the pace of the fastest one: an image that is late is replaced, never queued.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { writeAtomic } from '@omac/base/writeAtomic.ts';
import { pack, unpacker, type BrowserState, type FromGate, type Input, type Panel, type ToGate } from './browserWire.ts';

export const BROWSER_FOLDER = '.browser';
// The images a screen may be behind before it is sent no more: what it has seen comes back in its next request.
const AHEAD = 10;
const HERE_MS = 10_000;

export type Screen = {
  id: string;
  panel: Panel;
  // The packet written; false when the connection is full, and `flush` is then called once it is not.
  write(packet: Uint8Array): boolean;
};
type Looking = { screen: Screen; full: boolean; sent: number[]; waiting: { n: number; packet: Uint8Array } | null };
type Line = { say(head: ToGate): void };

export class Room {
  private folder: string;
  private line: Line | null = null;
  private state: BrowserState | null = null;
  private looking = new Set<Looking>();
  private unacked: number | null = null;
  // The image the page has now: Chrome gives no other while it does not move, and a screen may come any time.
  private last: { n: number; packet: Uint8Array } | null = null;
  private cut = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(folder: string) {
    this.folder = folder;
  }

  get idle() {
    return !this.line && !this.looking.size && !this.cut;
  }

  get linked() {
    return !!this.line;
  }

  // ── The browser's side ────────────────────────────────────────────────────

  // LINE replaces the one before (an agent started again, a worker that came back). `drop` ends that one alone; a REMOTE one
  // that ends while its browser was open is cut, not closed: its daemon says so when the browser itself ends (browserLink.ts).
  attach(line: Line, remote = false): { hear(head: FromGate, body: Uint8Array): void; drop(): void } {
    this.line = line;
    this.cut = false;
    this.unacked = null;
    this.last = null;
    this.watch();
    return {
      hear: (head, body) => this.line === line && this.heard(head, body),
      drop: () => {
        if (this.line !== line) return;
        this.line = null;
        this.last = null;
        this.cut = remote && this.state?.live === 'open';
        this.tell();
      },
    };
  }

  private heard(head: FromGate, body: Uint8Array) {
    if (head.type === 'state') {
      this.state = head.state;
      if (head.state.live === 'closed') this.last = null;
      this.tell();
    } else if (head.type === 'cursor') {
      const packet = pack(head);
      for (const one of this.looking) if (!one.full) this.write(one, packet);
    } else if (head.type === 'frame') {
      this.unacked = head.n;
      this.last = { n: head.n, packet: pack(head, body) };
      for (const one of this.looking) {
        one.waiting = this.last;
        this.offer(one);
      }
    }
  }

  // The last page of a browser on a worker, sent by its daemon: written here, where the task's proofs are.
  keep(state: BrowserState, jpeg: Uint8Array) {
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    if (jpeg.length) writeAtomic(path.join(this.folder, 'last.jpg'), Buffer.from(jpeg), { mode: 0o600 });
    writeAtomic(path.join(this.folder, 'last.json'), JSON.stringify(state), { mode: 0o600 });
  }

  // ── The screens' side ─────────────────────────────────────────────────────

  // null: this task's agent never opened its browser. Without a line, what is left of it: its last page and history.
  now(): { state: BrowserState; linked: boolean; picture: number } | null {
    const picture = Math.floor(fs.statSync(path.join(this.folder, 'last.jpg'), { throwIfNoEntry: false })?.mtimeMs ?? 0);
    const state = this.line ? this.state : this.cut ? { ...this.state!, doing: null, cut: true } : this.lastState();
    return state && { state, linked: this.linked, picture };
  }

  private lastState(): BrowserState | null {
    let kept: BrowserState | null = null;
    try {
      kept = JSON.parse(fs.readFileSync(path.join(this.folder, 'last.json'), 'utf-8')) as BrowserState;
    } catch {}
    // Closed, a browser has no address any more: the last page's own is the one kept with it.
    const { url, title, size } = (this.state?.url ? this.state : kept ?? this.state) ?? {};
    const last = this.state && (!kept || this.state.at > kept.at) ? { ...this.state, url: url!, title: title!, size: size! } : kept;
    return last && { ...last, live: 'closed', asleep: undefined, who: 'agent', screen: '', doing: null, dialog: undefined, endsAt: undefined };
  }

  lastPicture(): Buffer | null {
    try {
      return fs.readFileSync(path.join(this.folder, 'last.jpg'));
    } catch {
      return null;
    }
  }

  look(screen: Screen): { flush(): void; leave(): void } {
    const one: Looking = { screen, full: false, sent: [], waiting: null };
    this.looking.add(one);
    this.watch();
    const state = this.now();
    if (state) this.write(one, pack({ type: 'state', state: state.state }));
    one.waiting = this.last;
    this.offer(one);
    return {
      flush: () => {
        one.full = false;
        this.offer(one);
      },
      leave: () => {
        this.looking.delete(one);
        this.watch();
      },
    };
  }

  // What SCREEN asks: only the gate decides who acts, by the screen's name.
  ask(screen: string, asked: { seen?: number; panel?: Panel; take?: boolean; give?: boolean; events?: Input[] }) {
    for (const one of this.looking) {
      if (one.screen.id !== screen) continue;
      if (asked.panel) one.screen.panel = asked.panel;
      if (asked.seen !== undefined) {
        one.sent = one.sent.filter((n) => n > asked.seen!);
        this.offer(one);
      }
    }
    if (asked.panel) this.watch();
    if (asked.take) this.line?.say({ type: 'take', screen, panel: asked.panel });
    if (asked.events?.length) this.line?.say({ type: 'input', screen, events: asked.events });
    if (asked.give) this.line?.say({ type: 'give', screen });
  }

  private tell() {
    const now = this.now();
    if (!now) return;
    const packet = pack({ type: 'state', state: now.state });
    for (const one of this.looking) this.write(one, packet);
  }

  private write(one: Looking, packet: Uint8Array) {
    if (!one.screen.write(packet)) one.full = true;
  }

  private offer(one: Looking) {
    const { waiting } = one;
    if (!waiting || one.full || one.sent.length >= AHEAD) return;
    one.waiting = null;
    one.sent.push(waiting.n);
    this.write(one, waiting.packet);
    if (this.unacked === waiting.n) {
      this.unacked = null;
      this.line?.say({ type: 'ack', n: waiting.n });
    }
  }

  private watch() {
    const last = [...this.looking].at(-1);
    this.line?.say(last ? { type: 'watch', on: true, panel: last.screen.panel } : { type: 'watch', on: false });
    if (last) this.timer ??= setInterval(() => this.beat(), HERE_MS).unref();
    else if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // A screen that is there keeps its hand; one that is gone loses it after LINK_MS (browserHand.ts).
  private beat() {
    const beat = pack({ type: 'beat' });
    for (const one of this.looking) {
      this.line?.say({ type: 'here', screen: one.screen.id });
      this.write(one, beat);
    }
  }
}

const rooms = new Map<string, Room>();

// The room of the task at TASKPATH, whose browser's folder is FOLDER; those nobody uses any more go.
export function roomOf(taskPath: string, folder: string): Room {
  for (const [key, room] of rooms) if (key !== taskPath && room.idle) rooms.delete(key);
  let room = rooms.get(taskPath);
  if (!room) rooms.set(taskPath, (room = new Room(folder)));
  return room;
}

const connecting = new Map<Room, Promise<void>>();

// ROOM on the browser of this machine, by the socket its folder names; nothing when none runs.
export function reachHere(room: Room, folder: string): Promise<void> {
  if (room.linked) return Promise.resolve();
  const now = connecting.get(room);
  if (now) return now;
  const reached = new Promise<void>((resolve) => {
    let file = '';
    try {
      file = String(JSON.parse(fs.readFileSync(path.join(folder, 'gate.json'), 'utf-8')).socket);
    } catch {
      return resolve();
    }
    const socket = net.connect(file);
    const packets = unpacker<FromGate>();
    let line: ReturnType<Room['attach']> | null = null;
    // Its first state ends the wait: the task has a browser from its first answer on.
    socket.once('data', () => setImmediate(resolve));
    socket.on('connect', () => (line = room.attach({ say: (head) => void socket.write(pack(head)) })));
    socket.on('data', (chunk) => {
      try {
        for (const { head, body } of packets(chunk)) line?.hear(head, body);
      } catch {
        socket.destroy();
      }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => {
      line?.drop();
      resolve();
    });
  }).finally(() => connecting.delete(room));
  connecting.set(room, reached);
  return reached;
}
