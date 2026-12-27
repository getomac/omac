// omac — the browser of a task's agent on a worker, brought to the Core by the worker's daemon (#2071): a link per task whose
// browser runs, opened from here like everything a worker does. What the Core asks comes down one answer that stays open
// (/api/worker/browser/link); what the browser says goes up in requests, one at a time (/api/worker/browser/up): a newer image
// or state replaces the one that waits, and Chrome gives the next image once the Core has the last. No port is opened.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { CoreCall, Watched } from '@omac/workers/worker.ts';
import { proofName } from '@omac/workers/relay.ts';
import { pack, unpacker, type BrowserState, type FromGate, type ToGate } from './browserWire.ts';

const FOLDER = '.browser';
const UP_SECONDS = 20;
// Three beats of the Core missed (browserRoutes.ts): the answer is dead, whatever TCP says.
const SILENT_MS = 45_000;
const RETRY_MS = [500, 1000, 2000, 5000, 10_000];

const joined = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

export class BrowserLink {
  private ended = new AbortController();
  private state: Uint8Array | null = null;
  // The last one, said again to a Core that starts.
  private known: BrowserState | null = null;
  private frame: Uint8Array | null = null;
  private cursor: Uint8Array | null = null;
  private sending = false;
  private down = false;
  private socket: net.Socket;
  private task: Watched;
  private core: CoreCall;

  constructor(file: string, task: Watched, core: CoreCall) {
    this.task = task;
    this.core = core;
    this.socket = net.connect(file);
    const packets = unpacker<FromGate>();
    this.socket.on('connect', () => void this.listen());
    this.socket.on('data', (chunk) => {
      try {
        for (const { head, body } of packets(chunk)) {
          if (head.type === 'state') this.state = pack({ type: 'state', state: (this.known = head.state) });
          else if (head.type === 'frame') this.frame = pack(head, body);
          else if (head.type === 'cursor') this.cursor = pack(head);
        }
      } catch {
        return this.close();
      }
      void this.send();
    });
    this.socket.on('error', () => undefined);
    this.socket.on('close', () => void this.gone());
  }

  get over() {
    return this.ended.signal.aborted;
  }

  close() {
    this.ended.abort();
    this.socket.destroy();
  }

  // The browser ended by itself: said to the Core before the link goes, which would else take it for a cut.
  private async gone() {
    const { known } = this;
    if (!this.over && this.down && known) await sendUp(this.core, this.task, pack({ type: 'state', state: { ...known, live: 'closed', doing: null } }) as Uint8Array<ArrayBuffer>).catch(() => undefined);
    this.close();
  }

  private say(head: ToGate) {
    if (!this.over) this.socket.write(pack(head));
  }

  private async listen() {
    for (let failures = 0; !this.over; failures++) {
      const silent = new AbortController();
      let timer = setTimeout(() => silent.abort(), SILENT_MS);
      try {
        const answer = await this.core('/api/worker/browser/link', { task: this.task.task, epoch: this.task.epoch }, { signal: AbortSignal.any([this.ended.signal, silent.signal]) });
        if (!answer.ok || !answer.body) throw new Error(String(answer.status));
        const packets = unpacker<ToGate>();
        for await (const chunk of answer.body) {
          clearTimeout(timer);
          timer = setTimeout(() => silent.abort(), SILENT_MS);
          for (const { head } of packets(chunk)) {
            if (head.type !== 'beat') this.say(head);
            else if (!this.down) {
              this.down = true;
              failures = 0;
              if (this.known) this.state ??= pack({ type: 'state', state: this.known });
              void this.send();
            }
          }
        }
      } catch {} finally {
        clearTimeout(timer);
      }
      // Nobody at the Core any more: the image stops. The hand is kept a while by the gate itself.
      this.down = false;
      this.say({ type: 'watch', on: false });
      await delay(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)], undefined, { signal: this.ended.signal }).catch(() => undefined);
    }
  }

  private async send() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.down && !this.over) {
        const parts = [this.state, this.cursor, this.frame].filter((part) => part !== null);
        if (!parts.length) return;
        const { state, frame } = this;
        this.state = this.cursor = this.frame = null;
        const sent = await sendUp(this.core, this.task, joined(parts), this.ended.signal).catch(() => false);
        // Sent again unless a newer one came: Chrome gives no other image before this one is taken.
        if (!sent) {
          this.state ??= state;
          this.frame ??= frame;
          await delay(1000, undefined, { signal: this.ended.signal }).catch(() => undefined);
        }
      }
    } finally {
      this.sending = false;
    }
  }
}

async function sendUp(core: CoreCall, task: Watched, body: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<boolean> {
  const late = AbortSignal.timeout(UP_SECONDS * 1000);
  const answer = await core('/api/worker/browser/up', body, {
    headers: { 'x-omac-task': encodeURI(task.task), 'x-omac-epoch': String(task.epoch) }, signal: signal ? AbortSignal.any([signal, late]) : late,
  });
  await answer.arrayBuffer();
  return answer.ok;
}

const readOr = (file: string): Buffer | null => {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
};

export class BrowserLinks {
  private links = new Map<string, { link: BrowserLink; key: string }>();
  // The last page of each task as the Core has it, by the time of its file.
  private kept = new Map<string, string>();
  private state: string;

  constructor(state: string) {
    this.state = state;
  }

  sync(tasks: Watched[], core: CoreCall) {
    for (const [name, { link }] of this.links) {
      if (tasks.some((task) => task.task === name) && !link.over) continue;
      link.close();
      this.links.delete(name);
    }
    for (const task of tasks) {
      const folder = path.join(this.state, 'proof', proofName(task.path), FOLDER);
      this.reach(task, folder, core);
      void this.sendLast(task, folder, core);
    }
  }

  private reach(task: Watched, folder: string, core: CoreCall) {
    const said = readOr(path.join(folder, 'gate.json'));
    if (!said) return;
    let key = '';
    try {
      const { socket, pid } = JSON.parse(said.toString('utf-8'));
      key = `${socket}\t${pid}\t${task.epoch}`;
      const now = this.links.get(task.task);
      if (now?.key === key) return;
      now?.link.close();
      this.links.set(task.task, { key, link: new BrowserLink(socket, task, core) });
    } catch {}
  }

  private async sendLast(task: Watched, folder: string, core: CoreCall) {
    const stamp = String(fs.statSync(path.join(folder, 'last.json'), { throwIfNoEntry: false })?.mtimeMs ?? '');
    if (!stamp || this.kept.get(task.task) === stamp) return;
    const before = this.kept.get(task.task);
    this.kept.set(task.task, stamp);
    try {
      const state = JSON.parse(readOr(path.join(folder, 'last.json'))!.toString('utf-8')) as BrowserState;
      const sent = await sendUp(core, task, pack({ type: 'last', state }, readOr(path.join(folder, 'last.jpg')) ?? undefined) as Uint8Array<ArrayBuffer>);
      if (!sent) throw new Error('refused');
    } catch {
      if (before === undefined) this.kept.delete(task.task);
      else this.kept.set(task.task, before);
    }
  }

  close() {
    for (const { link } of this.links.values()) link.close();
    this.links.clear();
  }
}
