// omac — the routes of the browser of a task's agent (#2071): the cockpit looks at it and takes the hand (/api/task-browser…),
// and the daemon of the worker a task runs on brings its browser here (/api/worker/browser/…), for the lease it holds. They
// pass the same identity check as every route. Nothing here is logged nor kept: a refusal never quotes what was sent.
// Imported by routes.ts.

import type http from 'node:http';
import { known } from '@omac/base/actions.ts';
import { DEVICES, KNOWN_DOMAINS, Refused, db, snapshotOf, type Row } from '@omac/base/state.ts';
import { mountRoutes } from '@omac/cockpit/api.ts';
import { proofFolder } from '@omac/conversation/chat.ts';
import { HERE, enabled as workersEnabled, heldLease } from '@omac/workers/workers.ts';
import path from 'node:path';
import { z } from 'zod';
import { BROWSER_FOLDER, reachHere, roomOf, type Room } from './browserView.ts';
import { pack, unpacker, type FromGate } from './browserWire.ts';

const REVOKED_MS = 5000;
const LINK_BEAT_MS = 15_000;
const UP_MAX = 8_000_000;
const TEXT_MAX = 100_000;

const position = { x: z.number().min(-10_000).max(100_000), y: z.number().min(-10_000).max(100_000) };
const button = { ...position, button: z.enum(['left', 'middle', 'right']), count: z.number().int().min(1).max(3) };
const INPUT = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('move'), ...position }),
  z.object({ kind: z.literal('down'), ...button }),
  z.object({ kind: z.literal('up'), ...button }),
  z.object({ kind: z.literal('wheel'), ...position, dx: z.number(), dy: z.number() }),
  z.object({ kind: z.literal('key'), key: z.string().min(1).max(60) }),
  z.object({ kind: z.literal('text'), text: z.string().min(1).max(TEXT_MAX) }),
  z.object({ kind: z.literal('go'), to: z.enum(['back', 'forward', 'reload']) }),
  z.object({ kind: z.literal('dialog'), accept: z.boolean() }),
]);
const SCREEN = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const PANEL = z.object({ width: z.number().int().min(100).max(8000), height: z.number().int().min(100).max(8000), phone: z.boolean().optional(), density: z.number().min(0.25).max(10).optional() });
const ACT = z.object({ path: z.string(), screen: SCREEN, seen: z.number().int().optional(), panel: PANEL.optional(), take: z.boolean().optional(), give: z.boolean().optional(), events: z.array(INPUT).max(500).optional() });
const LEASE = z.object({ task: z.string(), epoch: z.number().int() });

const folderOf = (taskPath: string) => path.join(proofFolder(taskPath), BROWSER_FOLDER);

async function roomNamed(taskPath: string): Promise<Room> {
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) throw new Refused('no such task');
  const task = ((await snapshotOf(['tasks'])).tasks as Row[]).find((one) => one.path === taskPath);
  const folder = folderOf(taskPath);
  const room = roomOf(taskPath, folder);
  if (!task?.worker || task.worker === '-' || task.worker === HERE) await reachHere(room, folder);
  return room;
}

// An answer that goes on: its packets as they come, no proxy keeping them.
function openPackets(res: http.ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
  res.socket?.setNoDelay(true);
  res.flushHeaders();
}

mountRoutes((app, { route, send, queryOf, checked, readBody, contentLength, rawBody }) => {
  app.get('/api/task-browser', route(async (req, res) => {
    const room = await roomNamed(queryOf(req).get('path') ?? '');
    return send(req, res, 200, { ok: true, browser: room.now() });
  }));

  app.get('/api/task-browser/last', route(async (req, res) => {
    const picture = (await roomNamed(queryOf(req).get('path') ?? '')).lastPicture();
    if (!picture) return send(req, res, 404, { error: 'no page kept' });
    return send(req, res, 200, picture, { kind: 'image/jpeg' });
  }));

  app.get('/api/task-browser/live', route(async (req, res, call) => {
    const query = queryOf(req);
    const screen = SCREEN.safeParse(query.get('screen'));
    const panel = PANEL.safeParse({ width: Number(query.get('width')), height: Number(query.get('height')), phone: query.get('phone') === '1', density: Number(query.get('density') || 1) });
    if (!screen.success || !panel.success) throw new Refused('screen: its name, width and height: its panel');
    const room = await roomNamed(query.get('path') ?? '');
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '').trim() || (query.get('token') ?? '');
    const device = call.get('device');
    openPackets(res);
    const looked = room.look({ id: screen.data, panel: panel.data, write: (packet) => res.write(packet) });
    res.on('drain', looked.flush);
    // A browser that opens or comes back while the screen is there, and a device whose access was taken back.
    const timer = setInterval(() => {
      if (DEVICES.find(token) !== device) return void res.end();
      if (!room.linked) void roomNamed(query.get('path') ?? '').catch(() => res.end());
    }, REVOKED_MS);
    res.on('close', () => {
      clearInterval(timer);
      looked.leave();
    });
  }));

  app.post('/api/task-browser/act', route(async (req, res, call) => {
    const { path: taskPath, screen, ...asked } = checked(call, ACT, 'path, screen, and what it asks of the browser');
    (await roomNamed(taskPath)).ask(screen, asked);
    return send(req, res, 200, { ok: true });
  }));

  // ── A worker's daemon ─────────────────────────────────────────────────────

  const leased = (device: string, task: string, epoch: number) => {
    if (!workersEnabled()) throw new Refused('workers are not enabled (OMAC_WORKERS)');
    const held = heldLease(db(), DEVICES.name(device), task, epoch);
    if (!held.path) throw new Refused('this task has no worktree yet');
    return roomOf(held.path, folderOf(held.path));
  };
  const lines = new Map<string, { hear(head: FromGate, body: Uint8Array): void; drop(): void }>();

  app.post('/api/worker/browser/link', route((_req, res, call) => {
    const { task, epoch } = checked(call, LEASE, 'task, epoch');
    const room = leased(call.get('device'), task, epoch);
    openPackets(res);
    const line = room.attach({ say: (head) => void res.write(pack(head)) }, true);
    const key = `${task}\t${epoch}`;
    lines.set(key, line);
    res.write(pack({ type: 'beat' }));
    const beat = setInterval(() => {
      try {
        leased(call.get('device'), task, epoch);
        res.write(pack({ type: 'beat' }));
      } catch {
        res.end();
      }
    }, LINK_BEAT_MS);
    res.on('close', () => {
      clearInterval(beat);
      if (lines.get(key) === line) lines.delete(key);
      line.drop();
    });
  }));

  rawBody('/api/worker/browser/up');
  app.post('/api/worker/browser/up', route(async (req, res, call) => {
    const task = decodeURI(String(req.headers['x-omac-task'] ?? ''));
    const epoch = Number(req.headers['x-omac-epoch']);
    const room = leased(call.get('device'), task, epoch);
    const length = contentLength(req);
    if (!(length > 0 && length <= UP_MAX)) throw new Refused('the size of a page');
    const packets = unpacker<FromGate>()(await readBody(req, length));
    for (const { head, body } of packets) {
      if (head.type === 'last') room.keep(head.state, body);
      else lines.get(`${task}\t${epoch}`)?.hear(head, body);
    }
    return send(req, res, 200, { ok: true });
  }));
});
