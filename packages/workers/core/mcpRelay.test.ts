import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { put } from '@omac/base/put.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-mcp-relay-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
delete process.env.OMAC_WORKER_CONF;
const { createMcpServer } = await import('@omac/conversation/mcp.ts');
const { db } = await import('@omac/base/state.ts');
const { listArtifacts, artifactFile } = await import('@omac/conversation/artifacts.ts');
const { FILE_MAX_BYTES } = await import('./worker.ts');
const { runRelayedTool } = await import('./mcpRelay.ts');
const { complete, enqueue, heartbeat, leaseOf, openLease } = await import('./workers.ts');

// The worktree of the task on this worker: no row of it in the local state, as on a worker.
const worktree = tempDir('omac-mcp-relay-wt-');

async function connect(task: string) {
  const server = createMcpServer({ role: 'task', task, cwd: task });
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(far), client.connect(near)]);
  return async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { error: Boolean(result.isError), text: result.content[0].text };
  };
}

// A Core that keeps what it is posted and answers each call as ANSWER says.
async function fakeCore(answer: (body: any) => unknown) {
  const posted: { auth: string; body: any }[] = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      const body = JSON.parse(data);
      posted.push({ auth: String(req.headers.authorization), body });
      res.writeHead(req.url === '/api/worker/mcp' ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer(body)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, posted, close: () => new Promise((resolve) => server.close(resolve)) };
}

const join = (url: string) => {
  fs.writeFileSync(path.join(state, 'worker.env'), `OMAC_WORKER_URL=${url}\nOMAC_WORKER_TOKEN=tok\n`);
  fs.writeFileSync(path.join(state, 'worker-lease'), `${worktree}\t3 /w/shop#7\n`);
};

test('on a worker, the artifact of a task absent from the local state goes to the Core with the lease, in pieces, never with a path (#1891)', async () => {
  const core = await fakeCore((body) => ({ ok: true, text: body.piece && body.piece.offset + Buffer.from(body.piece.base64, 'base64').length < body.piece.size ? '' : `${body.tool} done` }));
  join(core.url);
  try {
    const call = await connect(worktree);
    assert.deepEqual(await call('artifact', { name: 'Maquette', kind: 'html', content: '<p>hi</p>' }), { error: false, text: 'artifact done' });
    const big = Buffer.alloc(FILE_MAX_BYTES + 10, 7);
    fs.writeFileSync(path.join(worktree, 'shot.png'), big);
    assert.deepEqual(await call('artifact', { name: 'Shot', path: 'shot.png' }), { error: false, text: 'artifact done' });
    assert.deepEqual(await call('note_orchestrator', { text: 'split a file' }), { error: false, text: 'note_orchestrator done' });
    const bodies = core.posted.map((one) => one.body);
    assert.ok(core.posted.every((one) => one.auth === 'Bearer tok'));
    assert.ok(bodies.every((body) => body.task === '/w/shop#7' && body.epoch === 3));
    assert.deepEqual(bodies.map((body) => body.tool), ['artifact', 'artifact', 'artifact', 'note_orchestrator']);
    assert.deepEqual(bodies[0].args, { name: 'Maquette', kind: 'html' });
    assert.equal(Buffer.from(bodies[0].piece.base64, 'base64').toString(), '<p>hi</p>');
    assert.equal(bodies[1].args.path, undefined);
    assert.deepEqual([bodies[1].piece.name, bodies[1].piece.offset, bodies[2].piece.offset, bodies[2].piece.size], ['shot.png', 0, FILE_MAX_BYTES, big.length]);
    assert.equal(bodies[1].piece.id, bodies[2].piece.id);
    assert.deepEqual(Buffer.concat([bodies[1], bodies[2]].map((body) => Buffer.from(body.piece.base64, 'base64'))), big);
    assert.deepEqual(bodies[3].args, { text: 'split a file' });
  } finally {
    await core.close();
  }
});

test('on a worker, a Core that refuses or cannot be reached is said to the agent, nothing done (#1891)', async () => {
  const core = await fakeCore(() => ({ ok: false, text: 'no task at /w/x' }));
  join(core.url);
  const call = await connect(worktree);
  try {
    assert.deepEqual(await call('propose', { kind: 'manual', why: 'w' }), { error: true, text: 'no task at /w/x' });
  } finally {
    await core.close();
  }
  const unreached = await call('note_orchestrator', { text: 'x' });
  assert.equal(unreached.error, true);
  assert.match(unreached.text, /could not be reached .*nothing was done there; call note_orchestrator again/);
  fs.rmSync(path.join(state, 'worker.env'));
  fs.rmSync(path.join(state, 'worker-lease'));
});

// The Core's side: a lease of the worker mac on /w/shop#7, its worktree /w/shop-wt/7 on that worker.
function liveLease(task: string, worker: string, where: string) {
  openLease(db(), task, worker, 100);
  heartbeat(db(), worker, {}, 100);
  const held = leaseOf(db(), task)!;
  enqueue(db(), `start-${task}`, held, 'task-start', [task], 100);
  assert.ok(complete(db(), `start-${task}`, worker, held.epoch, 0, JSON.stringify({ ok: true, result: { path: where, session: 's' } }), 100));
  return leaseOf(db(), task)!;
}

test("the Core runs a worker's call for its lease's worktree only: a whole artifact once its last piece came, never another task's (#1891)", async () => {
  put(state, 'tasks', 'stage\tproject\troot\tpath\tagent\tmain\nworking\tshop\t/w/shop\t/w/shop-wt/7\tclaude\t0\nworking\tshop\t/w/shop\t/w/shop-wt/8\tclaude\t0\n', 100);
  const mine = liveLease('/w/shop#7', 'mac', '/w/shop-wt/7');
  liveLease('/w/shop#8', 'pc', '/w/shop-wt/8');
  const data = Buffer.from('a'.repeat(30) + 'b'.repeat(20));
  const piece = (offset: number, size: number) => ({ id: '0123456789abcdef', base64: data.subarray(offset, offset + size).toString('base64'), offset, size: data.length, name: '../../etc/shot.png' });
  const first = await runRelayedTool(db(), state, 'mac', { task: '/w/shop#7', epoch: mine.epoch, tool: 'artifact', args: { name: 'Shot', path: '/w/shop-wt/8/x' }, piece: piece(0, 30) });
  assert.deepEqual(first, { ok: true, text: '', received: 30 });
  assert.deepEqual(listArtifacts(db(), {}), []);
  const last = await runRelayedTool(db(), state, 'mac', { task: '/w/shop#7', epoch: mine.epoch, tool: 'artifact', args: { name: 'Shot' }, piece: piece(30, 20) });
  assert.equal(last.ok, true);
  const [kept] = listArtifacts(db(), {});
  assert.deepEqual([kept.path, kept.name, kept.kind], ['/w/shop-wt/7', 'Shot', 'image']);
  assert.deepEqual(fs.readFileSync(artifactFile(db(), state, kept.id, 1)!.file), data);
  assert.deepEqual(fs.readdirSync(path.join(state, 'worker-mcp')).flatMap((one) => fs.readdirSync(path.join(state, 'worker-mcp', one))), []);
  await assert.rejects(runRelayedTool(db(), state, 'mac', { task: '/w/shop#8', epoch: 1, tool: 'note_orchestrator', args: { text: 'x' } }), /not a task of mac/);
  await assert.rejects(runRelayedTool(db(), state, 'mac', { task: '/w/shop#7', epoch: mine.epoch + 1, tool: 'note_orchestrator', args: { text: 'x' } }), /is past/);
  await assert.rejects(runRelayedTool(db(), state, 'mac', { task: '/w/shop#7', epoch: mine.epoch, tool: 'routine', args: {} }), /no tool of a task's agent/);
  assert.deepEqual(await runRelayedTool(db(), state, 'mac', { task: '/w/shop#7', epoch: mine.epoch, tool: 'proposal_report', args: { id: 999, done: true, text: 'x' } }).then((answer) => answer.ok), false);
});
