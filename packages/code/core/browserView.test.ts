import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { put } from '@omac/base/put.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { pack, unpacker, type BrowserState, type FromGate, type ToGate } from './browserWire.ts';

const state = tempDir('omac-browser-view-');
const [TOKEN, WORKER, OTHER] = ['a-device-token', 'a-worker-token', 'another-worker-token'];
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
delete process.env.OMAC_HOME;
delete process.env.OMAC_SERVE_TAILSCALE_USERS;
process.env.OMAC_WORKERS = 'on';
process.env.OMAC_SERVE_BIN = '/bin/false';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
fs.writeFileSync(path.join(state, 'serve.devices'), `mac\t${hash(TOKEN)}\t\t\nmini\t${hash(WORKER)}\t\tworker\nother\t${hash(OTHER)}\t\tworker\n`);
await import('./routes.ts');
const { handle } = await import('@omac/cockpit/api.ts');
const { db } = await import('@omac/base/state.ts');
const { openLease } = await import('@omac/workers/workers.ts');
const { BrowserLinks } = await import('./browserLink.ts');
const { proofFolder } = await import('@omac/conversation/chat.ts');

// Short: a socket's path has 104 characters at most.
const sockets = fs.mkdtempSync(path.join(os.tmpdir().length < 60 ? os.tmpdir() : '/tmp', 'omac-bv-'));
const [HERE, REMOTE] = ['/w/shop/12-code', '/worker/shop/13-code'];
const server = http.createServer(handle);
let origin = '';
before(async () => {
  put(state, 'tasks', `stage\tpath\tproject\tworker\nworking\t${HERE}\tshop\t\nworking\t${REMOTE}\tshop\tmini\n`, Date.now() / 1000);
  openLease(db(), '/w/shop#13', 'mini', Date.now() / 1000);
  db().prepare("UPDATE task_leases SET path = ?, state = 'live' WHERE task = '/w/shop#13'").run(REMOTE);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(sockets, { recursive: true, force: true });
});

const browserState = (more: Partial<BrowserState> = {}): BrowserState => ({
  live: 'open', url: 'http://localhost:18031/', title: 'Shop', who: 'agent', screen: '', noHand: '', doing: null, history: [], size: { width: 1280, height: 720 }, at: Date.now(), ...more,
});

// A browser as its gate shows it: what the Core says to it, and what it says.
async function gateOf(folder: string) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(sockets, `${Math.random().toString(36).slice(2)}.sock`);
  const heard: ToGate[] = [];
  const waiting = new Set<() => void>();
  let line: net.Socket | null = null;
  const listening = net.createServer((socket) => {
    line = socket;
    const packets = unpacker<ToGate>();
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      heard.push(...packets(chunk).map(({ head }) => head));
      for (const check of waiting) check();
    });
    socket.write(pack({ type: 'state', state: browserState() }));
  });
  await new Promise<void>((resolve) => listening.listen(file, resolve));
  fs.writeFileSync(path.join(folder, 'gate.json'), JSON.stringify({ socket: file, pid: process.pid }));
  return {
    heard,
    say: (head: FromGate, body?: Uint8Array) => void line?.write(pack(head, body)),
    until: (test: (heard: ToGate[]) => boolean) => new Promise<void>((resolve) => {
      const check = () => void (test(heard) && (waiting.delete(check), resolve()));
      waiting.add(check);
      check();
    }),
    close: () => {
      line?.destroy();
      listening.close();
      fs.rmSync(path.join(folder, 'gate.json'), { force: true });
    },
  };
}

const ask = (route: string, body?: object, token = TOKEN) =>
  fetch(origin + route, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });

async function screenOn(taskPath: string, screen: string) {
  const stop = new AbortController();
  const answer = await fetch(`${origin}/api/task-browser/live?path=${encodeURIComponent(taskPath)}&screen=${screen}&width=800&height=600`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: stop.signal });
  assert.equal(answer.status, 200);
  const packets = unpacker<FromGate>();
  const reader = answer.body!.getReader();
  const seen: { head: FromGate; body: Uint8Array }[] = [];
  const frames: Buffer[] = [];
  return {
    seen,
    // Every image that came, read or not.
    frames,
    until: async (type: FromGate['type'], test: (head: any) => boolean = () => true) => {
      for (;;) {
        const found = seen.findIndex(({ head }) => head.type === type && test(head));
        if (found >= 0) return seen.splice(0, found + 1).at(-1)!;
        const { value, done } = await reader.read();
        if (done) throw new Error('the answer ended');
        const came = packets(value);
        seen.push(...came);
        frames.push(...came.filter(({ head }) => head.type === 'frame').map(({ body }) => Buffer.from(body)));
      }
    },
    close: () => stop.abort(),
  };
}

test('no browser yet: nothing to show; an unknown task is refused', async () => {
  assert.deepEqual(await (await ask(`/api/task-browser?path=${encodeURIComponent(HERE)}`)).json(), { ok: true, browser: null });
  assert.equal((await ask('/api/task-browser?path=/etc')).status, 400);
});

test('the browser is asked for its image only while a screen looks, and gives the next one once this one left', async () => {
  const gate = await gateOf(path.join(proofFolder(HERE), '.browser'));
  const now = await (await ask(`/api/task-browser?path=${encodeURIComponent(HERE)}`)).json() as any;
  assert.deepEqual([now.browser.linked, now.browser.state.title], [true, 'Shop']);
  await gate.until((heard) => heard.length > 0);
  assert.deepEqual(gate.heard, [{ type: 'watch', on: false }]);
  const screen = await screenOn(HERE, 'screen-one');
  await gate.until((heard) => heard.some((head) => head.type === 'watch' && head.on && head.panel?.width === 800));
  gate.say({ type: 'frame', n: 1, width: 1280, height: 720 }, Buffer.from('jpeg'));
  assert.equal(Buffer.from((await screen.until('frame')).body).toString(), 'jpeg');
  await gate.until((heard) => heard.some((head) => head.type === 'ack' && head.n === 1));
  // A screen that says nothing of what it saw is not sent more than it can be behind.
  for (let n = 2; n <= 30; n++) gate.say({ type: 'frame', n, width: 1280, height: 720 }, Buffer.from('jpeg'));
  gate.say({ type: 'state', state: browserState({ title: 'after' }) });
  const last = async () => {
    await screen.until('state', (head) => head.state.title === 'after');
    return gate.heard.filter((head) => head.type === 'ack').length;
  };
  assert.equal(await last(), 10);
  await ask('/api/task-browser/act', { path: HERE, screen: 'screen-one', seen: 10 });
  assert.equal(((await screen.until('frame')).head as any).n, 30);
  screen.close();
  await gate.until((heard) => heard.at(-1)?.type === 'watch' && !(heard.at(-1) as any).on);
  gate.close();
  while ((await (await ask(`/api/task-browser?path=${encodeURIComponent(HERE)}`)).json() as any).browser.linked);
});

test('a screen that comes to a page that does not move has its image at once', async () => {
  const gate = await gateOf(path.join(proofFolder(HERE), '.browser'));
  const first = await screenOn(HERE, 'screen-one');
  await gate.until((heard) => heard.some((head) => head.type === 'watch' && head.on));
  gate.say({ type: 'frame', n: 1, width: 1280, height: 720 }, Buffer.from('still'));
  await first.until('frame');
  const second = await screenOn(HERE, 'screen-two');
  gate.say({ type: 'state', state: browserState({ title: 'later' }) });
  await second.until('state', (head) => head.state.title === 'later');
  assert.equal(second.seen.length, 0);
  assert.equal(second.frames.map(String).join(), 'still');
  first.close();
  second.close();
  gate.close();
  while ((await (await ask(`/api/task-browser?path=${encodeURIComponent(HERE)}`)).json() as any).browser.linked);
});

test('what the user does reaches the browser and is written nowhere at the Core', async () => {
  const gate = await gateOf(path.join(proofFolder(HERE), '.browser'));
  const act = (body: object) => ask('/api/task-browser/act', { path: HERE, screen: 'screen-one', ...body });
  assert.equal((await act({ take: true, panel: { width: 390, height: 700, phone: true } })).status, 200);
  assert.equal((await act({ events: [{ kind: 'text', text: 'code-771204' }] })).status, 200);
  const refused = await act({ events: [{ kind: 'shout', text: 'code-771204' }] });
  assert.equal(refused.status, 400);
  assert.doesNotMatch(await refused.text(), /771204/);
  await act({ give: true });
  await gate.until((heard) => heard.at(-1)?.type === 'give');
  assert.deepEqual(gate.heard.filter((head) => head.type !== 'watch' && head.type !== 'here'), [
    { type: 'take', screen: 'screen-one', panel: { width: 390, height: 700, phone: true } },
    { type: 'input', screen: 'screen-one', events: [{ kind: 'text', text: 'code-771204' }] },
    { type: 'give', screen: 'screen-one' },
  ]);
  const files = fs.readdirSync(state, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  assert.ok(files.some((file) => file.includes('omac.db')));
  for (const file of files) assert.equal(fs.readFileSync(file).includes('771204'), false, file);
  gate.close();
});

test('without the identity of the cockpit nothing is seen nor done', async () => {
  for (const token of ['', 'wrong', WORKER]) {
    assert.equal((await ask(`/api/task-browser?path=${encodeURIComponent(HERE)}`, undefined, token)).status, 401);
    assert.equal((await ask(`/api/task-browser/live?path=${encodeURIComponent(HERE)}&screen=screen-one&width=800&height=600`, undefined, token)).status, 401);
    assert.equal((await ask('/api/task-browser/act', { path: HERE, screen: 'screen-one', take: true }, token)).status, 401);
  }
  process.env.OMAC_SERVE_TAILSCALE_USERS = 'me@example.com';
  try {
    const stranger = await fetch(`${origin}/api/task-browser?path=${encodeURIComponent(HERE)}`, { headers: { authorization: `Bearer ${TOKEN}`, 'tailscale-user-login': 'other@example.com' } });
    assert.equal(stranger.status, 401);
  } finally {
    delete process.env.OMAC_SERVE_TAILSCALE_USERS;
  }
});

test('a worker brings the browser of its own task only, at the epoch of its lease', async () => {
  const link = (task: string, epoch: number, token: string) => ask('/api/worker/browser/link', { task, epoch }, token);
  assert.equal((await link('/w/shop#13', 1, OTHER)).status, 400);
  assert.equal((await link('/w/shop#13', 9, WORKER)).status, 400);
  assert.equal((await link('/w/shop#13', 1, TOKEN)).status, 401);
  const up = (epoch: string, token: string) => fetch(`${origin}/api/worker/browser/up`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-omac-task': encodeURI('/w/shop#13'), 'x-omac-epoch': epoch }, body: pack({ type: 'last', state: browserState() }, Buffer.from('jpeg')) as Uint8Array<ArrayBuffer>,
  });
  assert.equal((await up('1', OTHER)).status, 400);
  assert.equal((await up('9', WORKER)).status, 400);
  assert.equal(fs.existsSync(path.join(proofFolder(REMOTE), '.browser')), false);
});

test("the browser of a worker's task is seen and driven through its daemon, and its last page kept here", async () => {
  const machine = tempDir('omac-browser-worker-');
  const folder = path.join(machine, 'proof', path.basename(proofFolder(REMOTE)), '.browser');
  const gate = await gateOf(folder);
  const links = new BrowserLinks(machine);
  let lost = false;
  const core = async (route: string, body: any, { headers = {}, signal }: any = {}) =>
    lost && route.endsWith('/up') ? ((lost = false), Response.error()) : fetch(origin + route, { method: 'POST', headers: { ...headers, authorization: `Bearer ${WORKER}` }, body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body), signal });
  const sync = () => links.sync([{ task: '/w/shop#13', path: REMOTE, session: 's', epoch: 1 }], core);
  sync();
  const screen = await screenOn(REMOTE, 'screen-one');
  await screen.until('state', (head) => head.state.title === 'Shop');
  await gate.until((heard) => heard.some((head) => head.type === 'watch' && head.on));
  gate.say({ type: 'frame', n: 1, width: 1280, height: 720 }, Buffer.from('jpeg'));
  await screen.until('frame');
  await gate.until((heard) => heard.some((head) => head.type === 'ack'));
  await ask('/api/task-browser/act', { path: REMOTE, screen: 'screen-one', events: [{ kind: 'text', text: 'code-771204' }] });
  await gate.until((heard) => heard.some((head) => head.type === 'input'));
  assert.equal((db().prepare('SELECT count(*) AS n FROM worker_orders').get() as { n: number }).n, 0);

  // An image that did not arrive is sent again: Chrome gives no other before this one is taken.
  lost = true;
  gate.say({ type: 'frame', n: 2, width: 1280, height: 720 }, Buffer.from('again'));
  assert.equal(Buffer.from((await screen.until('frame')).body).toString(), 'again');
  assert.equal(lost, false);

  // The network cut is not the browser's end.
  links.close();
  assert.equal((await screen.until('state', (head) => head.state.cut)).head.type, 'state');
  sync();
  await screen.until('state', (head) => head.state.live === 'open' && !head.state.cut);

  fs.writeFileSync(path.join(folder, 'last.jpg'), 'the last page');
  fs.writeFileSync(path.join(folder, 'last.json'), JSON.stringify(browserState({ title: 'Last' })));
  gate.say({ type: 'state', state: browserState({ live: 'closed', url: '', title: '', at: Date.now() + 1000 }) });
  await screen.until('state', (head) => head.state.live === 'closed');
  gate.close();
  const here = path.join(proofFolder(REMOTE), '.browser');
  sync();
  const kept = new Promise<void>((resolve) => {
    fs.mkdirSync(here, { recursive: true });
    const watcher = fs.watch(here, () => fs.existsSync(path.join(here, 'last.json')) && (watcher.close(), resolve()));
    if (fs.existsSync(path.join(here, 'last.json'))) watcher.close(), resolve();
  });
  await kept;
  const known = async () => await (await ask(`/api/task-browser?path=${encodeURIComponent(REMOTE)}`)).json() as any;
  let now = await known();
  while (now.browser.linked) now = await known();
  assert.deepEqual([now.browser.linked, now.browser.state.live, now.browser.state.title], [false, 'closed', 'Last']);
  assert.equal(await (await ask(`/api/task-browser/last?path=${encodeURIComponent(REMOTE)}`)).text(), 'the last page');
  screen.close();
  links.close();
});
