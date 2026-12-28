import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TranscriptReader } from '@omac/conversation/conversation/transcript.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import { put } from '@omac/base/put.ts';
import { INPUT_ORDERS, Memory, RelayMemory, TestReports, carryUploads, inputLost, layEnvOf, layMemory, looked, nextBatch, parseConf, refusal, refused, relayRound, runOrder, sendStrandedLessons, stackProgressName, taskMemoryDir, withLoadAge, withUploadsLost } from '@omac/workers/worker.ts';
import type { EventBatch } from '@omac/workers/relay.ts';
import { openDatabase } from '@omac/base/db.ts';
import { proposeLesson } from '@omac/conversation/lessons.ts';

const order = (name: string, args: string[] = ['/w/shop/wt']) => ({ id: 'abc123', name, args, epoch: 1, task: '/w/shop#1' });

test('the worker runs the closed list and refuses the rest with code 2', () => {
  for (const name of ['task-start', 'agent-send', 'agent-answer', 'agent-stop', 'commit', 'deliver-prepare', 'push', 'worktree-remove', 'test-run', 'front-restart', 'env-set']) assert.equal(refusal(order(name)), '');
  for (const name of ['shell-run', 'pr-merge', 'ship', 'issue-close', 'rm -rf /', '']) assert.match(refusal(order(name)), /not an order a worker runs/);
  assert.match(refusal(order('push', ['a\0b'])), /not text/);
  assert.match(refusal(order('push', ['x'.repeat(300_000)])), /too long/);
  assert.match(refusal({ ...order('push'), id: 'a\nb' }), /valid id/);
  assert.deepEqual(refused('no'), { code: 2, out: '{"ok":false,"error":"refused: no"}' });
});

test('the joined configuration is read as KEY=VALUE lines', () => {
  assert.deepEqual(parseConf('OMAC_WORKER_URL=https://vps.ts.net\nOMAC_WORKER_TOKEN=ab12\n\nnothing\n'), { OMAC_WORKER_URL: 'https://vps.ts.net', OMAC_WORKER_TOKEN: 'ab12' });
});

test('an order answered is kept: after a restart the same id gives the same result, only the last ones are kept', (t) => {
  const dir = tempDir('omac-worker-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'worker-orders.json');
  const memory = new Memory(file);
  memory.set('a', { code: 0, out: '{"ok":true,"result":{}}' });
  assert.deepEqual(new Memory(file).get('a'), { code: 0, out: '{"ok":true,"result":{}}' });
  for (let i = 0; i < 250; i++) memory.set(`id${i}`, { code: 0, out: '' });
  assert.equal(new Memory(file).get('a'), undefined);
  assert.deepEqual(new Memory(file).get('id249'), { code: 0, out: '' });
  assert.equal(fs.statSync(file).mode & 0o077, 0);
});

test('a batch carries what changed since the Core last applied one as events, never a file: whole lines of the transcript, never the Supervisor\'s decisions (#1189)', (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: 'shop-7', epoch: 2 };
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(state, name)), { recursive: true });
    fs.writeFileSync(path.join(state, name), text);
  };
  const transcript = path.join(state, 'claude.jsonl');
  write('agents/shop-7', 'working 1\n');
  write('agents/shop-71', 'idle 1\n');
  write('proof/w-shop-7-fix/report.json', '{"status":"done"}');
  write('deliver/1.request', '/w/shop/7-fix\t0\n');
  write('deliver/2.request', '/w/other\t0\n');
  write('transcripts/shop-7', `${transcript}\n`);
  write('claude.jsonl', '{"a":1}\n{"b":');
  write('supervise.tsv', '1\t/w/shop/7-fix\t7\tallow\n2\t/w/other\t8\tallow\n');

  const memory = new RelayMemory(path.join(state, 'worker-relay.json'));
  const first = nextBatch(state, watched, memory.get(watched.task), { ahead: 1, head: 'abc' });
  assert.equal(first.batch?.seq, 1);
  assert.equal(first.batch?.epoch, 2);
  assert.deepEqual(first.batch?.events?.map(({ id, kind, type, data }) => [id, kind, type, data]), [
    ['1.1', 'fact', 'turn', { state: 'working', at: 1, session: null, turn: null, seq: 0, by: null }],
    ['1.2', 'declaration', 'report', { report: { status: 'done' } }],
    ['1.3', 'declaration', 'deliver', { path: '/w/shop/7-fix', asked: '0' }],
    ['1.4', 'fact', 'transcript', { offset: 0, text: '{"a":1}\n' }],
  ]);
  assert.equal('files' in (first.batch ?? {}), false, 'no file goes to the Core');
  assert.equal('supervise' in (first.batch ?? {}), false, 'the Core decides and writes them');
  assert.deepEqual(first.batch?.git, { ahead: 1, head: 'abc' });
  memory.set(watched.task, first.after);

  const kept = new RelayMemory(path.join(state, 'worker-relay.json')).get(watched.task);
  assert.deepEqual(nextBatch(state, watched, kept, { ahead: 1, head: 'abc' }).batch, null);
  fs.appendFileSync(transcript, '2}\n');
  fs.rmSync(path.join(state, 'proof/w-shop-7-fix/report.json'));
  const second = nextBatch(state, watched, kept, null).batch;
  assert.equal(second?.seq, 2);
  assert.deepEqual(second?.events?.map(({ type, data }) => [type, data]), [['report', { report: null }], ['transcript', { offset: 8, text: '{"b":2}\n' }]]);
  assert.equal(second?.git, undefined);
});

test('a line larger than what is left of a batch comes alone in the next one, one larger than a batch is left out: the relay never stops on a line', async (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: 'shop-7', epoch: 2 };
  const transcript = path.join(state, 'claude.jsonl');
  const said = (uuid: string, text: string) => `${JSON.stringify({ type: 'assistant', uuid, timestamp: '2026-11-19T15:08:00.000Z', message: { content: [{ type: 'text', text }] } })}\n`;
  fs.mkdirSync(path.join(state, 'transcripts'));
  fs.mkdirSync(path.join(state, 'agents'));
  fs.writeFileSync(path.join(state, 'transcripts', 'shop-7'), `${transcript}\n`);
  fs.writeFileSync(transcript, said('a', 'first') + said('b', 'x'.repeat(200_000)) + said('c', 'y'.repeat(300_000)) + said('d', 'last'));
  const core = path.join(state, 'core.jsonl');
  fs.writeFileSync(core, '');
  let sent = new RelayMemory(path.join(state, 'worker-relay.json')).get(watched.task);
  const relay = () => {
    const { batch, after } = nextBatch(state, watched, sent, null);
    const lines = batch?.events?.find((event) => event.type === 'transcript')?.data as { offset: number; text: string } | undefined;
    if (lines) {
      fs.truncateSync(core, lines.offset);
      fs.appendFileSync(core, lines.text);
    }
    sent = after;
    return lines;
  };

  const status = path.join(state, 'agents', 'shop-7');
  const tick = new Date();
  fs.writeFileSync(status, 'w'.repeat(100_000));
  fs.utimesSync(status, tick, tick);
  assert.equal(relay()?.text, said('a', 'first'));
  fs.writeFileSync(status, 'v'.repeat(100_000));
  fs.utimesSync(status, tick, tick);
  assert.equal(relay(), undefined);
  assert.equal(relay()?.text, said('b', 'x'.repeat(200_000)));
  assert.deepEqual(JSON.parse(relay()?.text ?? ''), { type: 'omitted', uuid: 'c', timestamp: '2026-11-19T15:08:00.000Z', omitted: { type: 'assistant', bytes: Buffer.byteLength(said('c', 'y'.repeat(300_000))) } });
  assert.equal(relay()?.text, said('d', 'last'));
  assert.equal(sent.transcript.offset, fs.statSync(transcript).size);
  assert.equal(relay(), undefined);

  const { data } = await new TranscriptReader(core, 'claude', '/w/shop/7-fix').read();
  assert.deepEqual(data.messages.map((message) => [message.role, message.text.slice(0, 30)]), [['agent', 'first'], ['agent', 'x'.repeat(30)], ['note', 'Too large to relay, left out'], ['agent', 'last']]);
});

test('a status file rewritten in the same mtime tick with the same size is relayed, and is not sent again once it is old', (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: 'shop-7', epoch: 2 };
  const status = path.join(state, 'agents', 'shop-7');
  fs.mkdirSync(path.join(state, 'agents'));
  const tick = new Date();
  const write = (text: string) => {
    fs.writeFileSync(status, text);
    fs.utimesSync(status, tick, tick);
  };
  const turns = (sent: ReturnType<RelayMemory['get']>) => {
    const { batch, after } = nextBatch(state, watched, sent, null);
    return { states: batch?.events?.map((event) => event.data?.state) ?? [], after };
  };
  write('working 1');
  const first = turns(new RelayMemory(path.join(state, 'worker-relay.json')).get(watched.task));
  assert.deepEqual(first.states, ['working']);
  write('waiting 1');
  const second = turns(first.after);
  assert.deepEqual(second.states, ['waiting']);
  t.mock.timers.enable({ apis: ['Date'], now: tick.getTime() + 60_000 });
  assert.deepEqual(turns(second.after).states, []);
});

test('a command of the journal larger than a batch is left out, the next ones are relayed', (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: '', epoch: 2 };
  const command = (name: string, output: string) => `${JSON.stringify({ command: name, exitCode: 0, durationMs: 5, output, ended: 1_000 })}\n`;
  fs.mkdirSync(path.join(state, 'commands'));
  fs.writeFileSync(path.join(state, 'commands', 'w-shop-7-fix.jsonl'), command('big', 'o'.repeat(300_000)) + command('ls', ''));
  const first = nextBatch(state, watched, new RelayMemory(path.join(state, 'worker-relay.json')).get(watched.task), null);
  assert.equal(first.batch, null);
  assert.deepEqual(nextBatch(state, watched, first.after, null).batch?.events?.map((event) => event.data?.command), ['ls']);
});

// The daemon's relay against a Core that applies every batch: its rounds until none asks for another, at most 40 batches.
function relayBench(t: { after: (done: () => void) => void }) {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const write = (name: string, data: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(state, name)), { recursive: true });
    fs.writeFileSync(path.join(state, name), data);
  };
  const watched = [7, 8].map((number) => ({ task: `/vps/shop#${number}`, path: `/w/shop/${number}-fix`, session: `shop-${number}`, epoch: 1 }));
  const sent: EventBatch[] = [];
  const relay = async (onSend: (batch: EventBatch) => void = () => undefined, rounds = Infinity) => {
    const before = sent.length;
    const relayed = new RelayMemory(path.join(state, 'worker-relay.json'));
    const tests = new TestReports(path.join(state, 'worker-tests.json'));
    const send = async (batch: EventBatch) => {
      if (sent.length - before >= 40) throw new Error('the relay never ends');
      sent.push(batch);
      onSend(batch);
      return { batch: 'applied' };
    };
    for (let round = 0; round < rounds && (await relayRound({ state, watched, relayed, tests, gitOf: () => null, send })); round++);
    return sent.slice(before);
  };
  return { state, write, relay };
}
const told = (batches: EventBatch[], type: string) => batches.flatMap((batch) => (batch.events ?? []).filter((event) => event.type === type).map((event) => ({ task: batch.task, data: event.data as Record<string, any> })));

test('an attachment that changes at each read holds neither the news of its own task nor those of the others, and is sent again whole once left alone (#2012)', async (t) => {
  const { state, write, relay } = relayBench(t);
  const trace = path.join(state, 'proof/w-shop-7-fix/trace.log');
  write('proof/w-shop-7-fix/trace.log', 'x'.repeat(400_000));
  write('proof/w-shop-7-fix/report.json', '{"status":"done"}');
  write('agents/shop-7', 'working 1\n');
  write('agents/shop-8', 'working 1\n');
  const grows = (batch: EventBatch) => {
    if (batch.task === '/vps/shop#7') fs.appendFileSync(trace, 'more\n');
  };
  const first = await relay(grows);
  assert.deepEqual(told(first, 'turn').map((one) => one.task), ['/vps/shop#7', '/vps/shop#8']);
  assert.deepEqual(told(first, 'report').map((one) => one.data.report.status), ['done'], 'the report does not wait for a file that keeps changing');
  assert.equal(told(first, 'attachment').length, 1, 'one piece, then it waits');

  write('agents/shop-7', 'waiting 2\n');
  write('agents/shop-8', 'waiting 2\n');
  const second = await relay(grows);
  assert.deepEqual(told(second, 'turn').map((one) => one.task), ['/vps/shop#7', '/vps/shop#8']);
  assert.equal(told(second, 'attachment').length, 0, 'still changing: not sent again');

  const quiet = new Date(Date.now() - 60_000);
  fs.utimesSync(trace, quiet, quiet);
  const pieces = told(await relay(), 'attachment').map((one) => Buffer.from(one.data.base64, 'base64'));
  assert.deepEqual(Buffer.concat(pieces), fs.readFileSync(trace));
  fs.appendFileSync(trace, 'again\n');
  assert.equal((await relay()).length, 0, 'sent whole then changed: it waits too');
});

test('a large attachment that does not change arrives whole, its task and the others heard between its pieces, even after a restart of the worker (#2012)', async (t) => {
  const { write, relay } = relayBench(t);
  const capture = Buffer.alloc(700_000, 'capture');
  write('proof/w-shop-7-fix/capture.png', capture);
  const before = await relay(undefined, 2);
  assert.ok(told(before, 'attachment').length < 5, 'the relay stopped before the last piece');
  write('agents/shop-8', 'working 1\n');
  const after = await relay();
  assert.deepEqual(Buffer.concat(told([...before, ...after], 'attachment').map((one) => Buffer.from(one.data.base64, 'base64'))), capture);
  assert.equal(after[1].task, '/vps/shop#8', 'the other task is heard before the next piece');
});

test('a batch counts all it carries: a long transcript and many commands go in several, none over the limit, nothing lost (#2012)', async (t) => {
  const { state, write, relay } = relayBench(t);
  const line = (at: number) => `${JSON.stringify({ type: 'user', uuid: `u${at}`, text: '"quoted"\n'.repeat(100) })}\n`;
  const transcript = Array.from({ length: 300 }, (_, at) => line(at)).join('');
  const command = (at: number) => `${JSON.stringify({ command: `echo ${at}`, exitCode: 0, durationMs: 5, output: '"o"\n'.repeat(500), ended: 1_000 })}\n`;
  write('claude.jsonl', transcript);
  write('transcripts/shop-7', `${path.join(state, 'claude.jsonl')}\n`);
  write('commands/w-shop-7-fix.jsonl', Array.from({ length: 200 }, (_, at) => command(at)).join(''));
  const batches: EventBatch[] = [];
  for (let last = await relay(); last.length; last = await relay()) batches.push(...last);
  for (const batch of batches) assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 250_000, `${Buffer.byteLength(JSON.stringify(batch))} bytes`);
  assert.equal(told(batches, 'transcript').map((one) => one.data.text).join(''), transcript);
  assert.deepEqual(told(batches, 'command').map((one) => one.data.command), Array.from({ length: 200 }, (_, at) => `echo ${at}`));
});

test('a line of the transcript that does not fit beside a piece of an attachment goes before the next piece (#2012)', async (t) => {
  const { state, write, relay } = relayBench(t);
  write('proof/w-shop-7-fix/capture.png', Buffer.alloc(700_000, 'capture'));
  write('claude.jsonl', `${JSON.stringify({ type: 'user', text: 'y'.repeat(100_000) })}\n`);
  write('transcripts/shop-7', `${path.join(state, 'claude.jsonl')}\n`);
  const batches = await relay();
  assert.deepEqual(batches.map((batch) => batch.events?.map((event) => event.type)), [['transcript'], ...Array(5).fill(['attachment'])]);
});

test('the console log the browser writes by itself stays on the worker, one attached to the report goes (#2012)', async (t) => {
  const { write, relay } = relayBench(t);
  write('proof/w-shop-7-fix/console-2026-12-22T21-31-00-386Z.log', 'noise');
  write('proof/w-shop-7-fix/file-1700000000-0-console-2026-12-22T21-31-00-386Z.log', 'asked');
  assert.deepEqual(told(await relay(), 'attachment').map((one) => one.data.name), ['file-1700000000-0-console-2026-12-22T21-31-00-386Z.log']);
});

test('a batch carries the facts of its task: the output of a test run the worker ran, each command its agent ran once, as § 3.5 numbers them', (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: '', epoch: 2 };
  fs.mkdirSync(path.join(state, 'tests', 'job-9'), { recursive: true });
  fs.writeFileSync(path.join(state, 'tests', 'job-9', 'output'), '3 passed\n');
  const journal = path.join(state, 'commands', 'w-shop-7-fix.jsonl');
  fs.mkdirSync(path.dirname(journal), { recursive: true });
  fs.writeFileSync(journal, `${JSON.stringify({ path: watched.path, command: 'npm test', exitCode: 1, failed: true, durationMs: 2500, output: 'FAIL', ended: 1_763_460_003_500 })}\nnot json\n{"command":"half`);
  const reports = new TestReports(path.join(state, 'worker-tests.json'));
  reports.add(watched.task, 'job-9');
  const first = nextBatch(state, watched, { seq: 4, files: {}, transcript: { file: '', offset: 0 }, git: '' }, null, reports.of(watched.task));
  assert.deepEqual(first.batch?.events?.map(({ id, kind, type, source, data }) => ({ id, kind, type, source, data })), [
    { id: '5.1', kind: 'fact', type: 'test', source: 'order', data: { id: 'job-9', output: '3 passed\n' } },
    { id: '5.2', kind: 'fact', type: 'command', source: 'hook', data: { command: 'npm test', exit: 1, started: 1_763_460_001_000, ended: 1_763_460_003_500, failed: true, output: 'FAIL' } },
  ]);
  reports.done(watched.task, ['job-9']);
  assert.deepEqual(new TestReports(path.join(state, 'worker-tests.json')).of(watched.task), [], 'a report the Core applied is not sent again, even after a restart');
  assert.equal(nextBatch(state, watched, first.after, null, []).batch, null, 'a command is sent once; a half-written line waits for its end');
  fs.appendFileSync(journal, `" ,"ended": 1}\n`);
  assert.equal(nextBatch(state, watched, first.after, null, []).batch?.events?.length, 1);
});

test('a batch carries the hold of its task\'s Start on its environment here (#1208): its stack-held row and the progress its chat shows, then their end', (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#9', path: '/w/shop/9-footer', session: '', epoch: 1 };
  const held = (row: string[]) => row.join('\t');
  const other = held(['/w/shop/3-other', '/w/shop', '3', 'Other', '3-other', 'local', 'claude', '-', '-', '-', '-', '-', 'failed', 'not mine', '100', '2']);
  put(state, 'stack-held', `${other}\n${held([watched.path, '/w/shop', '9', 'Footer', '9-footer', 'local', 'claude', '-', '-', '-', '-', '-', 'failed', 'docker compose up failed', '100', '2'])}\n`, 100);
  fs.mkdirSync(path.join(state, 'stack'));
  fs.writeFileSync(path.join(state, stackProgressName(watched.path)), '{"type":"log","text":"Database is uninitialized"}\n');
  const first = nextBatch(state, watched, { seq: 0, files: {}, transcript: { file: '', offset: 0 }, git: '' }, null);
  assert.deepEqual(first.batch?.events?.map(({ type, data }) => ({ type, data })), [
    { type: 'stack', data: { state: 'failed', reason: 'docker compose up failed', tries: 2 } },
    { type: 'stack-progress', data: { text: '{"type":"log","text":"Database is uninitialized"}\n' } },
  ]);
  put(state, 'stack-held', `${other}\n`, 200);
  fs.rmSync(path.join(state, stackProgressName(watched.path)));
  assert.deepEqual(nextBatch(state, watched, first.after, null).batch?.events?.map(({ type, data }) => ({ type, data })), [
    { type: 'stack', data: { state: null } },
    { type: 'stack-progress', data: { text: null } },
  ], 'its agent started: the hold is gone');
});

test('the auto memory of a task here (#1191): laid as the VPS gave it, each file its agent writes or removes there reported as the fact file', async (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: '', epoch: 1 };
  const dir = path.join(state, taskMemoryDir(watched.path));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'stale.md'), 'from an earlier Start');
  fs.writeFileSync(path.join(dir, 'ports.md'), 'port 1');
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  layMemory(dir, [{ name: 'MEMORY.md', base64: b64('- [Ports](ports.md)\n') }, { name: 'ports.md', base64: b64('port 3000') }, { name: 'notes/a.md', base64: b64('a') }, { name: '../escape.md', base64: b64('x') }]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['MEMORY.md', 'notes', 'ports.md'], 'the VPS\'s files, nothing else: none from this machine, none out of the folder');
  assert.equal(fs.readFileSync(path.join(dir, 'ports.md'), 'utf-8'), 'port 3000');
  assert.equal(fs.existsSync(path.join(state, 'worker-memory', 'escape.md')), false);

  const files = (batch: ReturnType<typeof nextBatch>['batch']) => batch?.events?.filter((event) => event.type === 'file').map(({ kind, source, data }) => [kind, source, data]);
  const first = nextBatch(state, watched, new RelayMemory(path.join(state, 'worker-relay.json')).get(watched.task), null);
  assert.deepEqual(files(first.batch), [
    ['fact', 'memory', { name: 'MEMORY.md', base64: b64('- [Ports](ports.md)\n') }],
    ['fact', 'memory', { name: 'notes/a.md', base64: b64('a') }],
    ['fact', 'memory', { name: 'ports.md', base64: b64('port 3000') }],
  ]);
  fs.writeFileSync(path.join(dir, 'ports.md'), 'port 3001');
  fs.rmSync(path.join(dir, 'notes'), { recursive: true });
  assert.deepEqual(files(nextBatch(state, watched, first.after, null).batch), [['fact', 'memory', { name: 'ports.md', base64: b64('port 3001') }], ['fact', 'memory', { name: 'notes/a.md', gone: true }]]);
});

test('a poll carries the age of its load in seconds of the worker, none when no load was ever read (#1202)', () => {
  const inventory = { protocol: 3, load: { memoryMb: 1 } };
  assert.deepEqual(withLoadAge(inventory, { memoryMb: 9000, full: false }, 10_000, 41_400), { protocol: 3, load: { memoryMb: 9000, full: false, ageSeconds: 31 } });
  assert.deepEqual(withLoadAge({ protocol: 3 }, undefined, 0, 1000), { protocol: 3 });
});

test("a task's look keeps its last git facts when a read fails, and its front's port while the dev server is down or omac worker front did not answer", () => {
  const git = { ahead: 1, added: 2, removed: 0, dirty: 0, unpushed: 0, head: 'abc' };
  const first = looked(undefined, { facts: git, port: 18004 }, 1000);
  assert.deepEqual(first, { at: 1000, facts: git, port: 18004 });
  assert.deepEqual(looked(first, { facts: null, port: undefined }, 2000), { at: 2000, facts: git, port: 18004 });
  assert.deepEqual(looked(first, { facts: { ...git, dirty: 1 }, port: null }, 3000), { at: 3000, facts: { ...git, dirty: 1 }, port: 18004 });
  assert.deepEqual(looked(first, { facts: git, port: 18005 }, 4000).port, 18005);
  assert.deepEqual(looked(undefined, { facts: null, port: null }, 5000), { at: 5000, facts: null, port: null });
});

test('an upload of the chat in a message to a task here travels with it (#1664): laid in this machine\'s uploads/, its line rewritten; one not given is said in the message; a line out of uploads/ is left as is', async (t) => {
  const dir = tempDir('omac-uploads-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const here = path.join(dir, 'worker', 'uploads');
  const asked: string[] = [];
  const fetchUpload = async (name: string) => {
    asked.push(name);
    if (name === 'gone.pdf') throw new Error('no file gone.pdf in the uploads');
    return Buffer.from(`data of ${name}`);
  };
  const lost = (kind: string, reason: string) => `(${kind} not passed on: ${reason})`;
  const text = ['Look at this', 'Image: /home/omac/.local/state/omac/uploads/x.png', 'File: /srv/state/uploads/gone.pdf', 'Image: /tmp/elsewhere/y.png'].join('\n');
  const carried = await carryUploads(['agent-1', text], fetchUpload, here, lost);
  assert.deepEqual(asked, ['x.png', 'gone.pdf']);
  assert.equal(fs.readFileSync(path.join(here, 'x.png'), 'utf-8'), 'data of x.png');
  assert.equal(fs.statSync(path.join(here, 'x.png')).mode & 0o077, 0);
  assert.deepEqual(carried.args, ['agent-1', ['Look at this', `Image: ${path.join(here, 'x.png')}`, '(file not passed on: no file gone.pdf in the uploads)', 'Image: /tmp/elsewhere/y.png'].join('\n')]);
  assert.deepEqual(carried.lost, ['gone.pdf: no file gone.pdf in the uploads']);
  assert.deepEqual(await carryUploads(['agent-1', 'Image: /s/uploads/../x.png'], fetchUpload, here, lost), { args: ['agent-1', 'Image: /s/uploads/../x.png'], lost: [] });
});

test('an order\'s answer carries the uploads that could not travel, for the cockpit to say (#1664)', () => {
  assert.deepEqual(JSON.parse(withUploadsLost({ code: 0, out: '{"ok":true,"result":{"sent":1}}' }, ['x.png: gone']).out), { ok: true, result: { sent: 1, uploadsLost: ['x.png: gone'] } });
  assert.deepEqual(withUploadsLost({ code: 0, out: 'not json' }, ['x.png: gone']), { code: 0, out: 'not json' });
  assert.deepEqual(withUploadsLost({ code: 0, out: '{"ok":true,"result":{}}' }, []), { code: 0, out: '{"ok":true,"result":{}}' });
});

test('an order that outlasts its time (#1844) is stopped with all it started: no test run, git or agent left behind', async (t) => {
  const dir = tempDir('omac-worker-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const omac = path.join(dir, 'omac');
  fs.writeFileSync(omac, `#!/bin/sh\nsleep 30 &\necho $! > "${dir}/child"\nwait\n`, { mode: 0o755 });
  const done = await runOrder(omac, order('test-run', ['/w/shop/wt']), undefined, 0.1);
  assert.notEqual(done.code, 0);
  const child = Number(fs.readFileSync(path.join(dir, 'child'), 'utf-8'));
  const alive = () => {
    try {
      process.kill(child, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let tries = 0; tries < 200 && alive(); tries++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(alive(), false);
});

test('env-set runs on the worker with the value on its stdin only, never in its arguments; a value that did not come fails it (#1804)', async (t) => {
  const dir = tempDir('omac-worker-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const omac = path.join(dir, 'omac');
  fs.writeFileSync(omac, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/argv"\nif [ "$2" = env-set ]; then cat > "${dir}/stdin"; else : > "${dir}/stdin"; fi\necho '{"ok":true,"result":{"said":"STRIPE_KEY set in .env.local"}}'\n`, { mode: 0o755 });
  const cases = [
    { name: 'env-set', args: ['/w/shop/wt', '.env.local', 'STRIPE_KEY'], input: 'sk_live_Zq9\n', stdin: 'sk_live_Zq9\n' },
    { name: 'front-logs', args: ['/w/shop/wt'], input: undefined, stdin: '' },
  ];
  for (const one of cases) {
    assert.equal(INPUT_ORDERS.has(one.name), one.input !== undefined, one.name);
    const done = await runOrder(omac, order(one.name, one.args), one.input);
    assert.equal(done.code, 0, one.name);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'argv'), 'utf-8').trim().split('\n'), ['prim', one.name, ...one.args], one.name);
    assert.equal(fs.readFileSync(path.join(dir, 'stdin'), 'utf-8'), one.stdin, one.name);
  }
  assert.deepEqual(JSON.parse(inputLost('the input of abc123 is gone: set it again').out), { ok: false, error: 'the value did not reach the worker (the input of abc123 is gone: set it again): set it again' });
});

test('the lessons proposed on this worker before #1906 are sent to the Core once, the ids it took kept, its omac.db left as it is', async (t) => {
  const dir = tempDir('omac-worker-lessons-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = openDatabase(path.join(dir, 'omac.db'));
  const first = proposeLesson(db, { root: '/w/omac', text: 'Pass a target window to computer use.', source: 'agent', path: '/w/wt/omac/1903-x', number: 1903 }, 1)!;
  const second = proposeLesson(db, { root: '/w/hub', text: 'A lesson of a task the Core does not know.', source: 'agent', path: '/w/wt/hub/99-y', number: 99 }, 2)!;
  proposeLesson(db, { root: '/w/hub', text: 'A lesson of the review.', source: 'review' }, 3);
  db.close();
  const sent: number[][] = [];
  const send = async (lessons: { id: number; number: number | null }[]) => {
    sent.push(lessons.map((one) => one.id));
    return lessons.filter((one) => one.number === 1903).map((one) => one.id);
  };
  assert.deepEqual(await sendStrandedLessons(dir, send), [first]);
  assert.deepEqual(await sendStrandedLessons(dir, send), []);
  assert.deepEqual(sent, [[first, second], [second]], 'the one taken is not sent again; the other is, at the next start');
  const after = openDatabase(path.join(dir, 'omac.db'));
  assert.equal((after.prepare("SELECT COUNT(*) AS n FROM lessons WHERE state = 'proposed'").get() as { n: number }).n, 3);
  after.close();
});

test('an agent that runs again after its process was seen gone has its status told again, the Core having taken it off (#1964)', (t) => {
  const state = tempDir('omac-relay-');
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const watched = { task: '/vps/shop#7', path: '/w/shop/7-fix', session: 'shop-7', epoch: 2 };
  fs.mkdirSync(path.join(state, 'agents'));
  fs.writeFileSync(path.join(state, 'agents', 'shop-7'), 'working 1');
  let sent = new RelayMemory(path.join(state, 'worker-relay.json')).get(watched.task);
  const told = (agent: 'up' | 'gone') => {
    const { batch, after } = nextBatch(state, watched, sent, { ahead: 1, agent });
    sent = after;
    return [batch?.git?.agent, batch?.events?.map((event) => event.data?.state) ?? []];
  };
  assert.deepEqual(told('up'), ['up', ['working']]);
  assert.deepEqual(told('gone'), ['gone', []]);
  assert.deepEqual(told('up'), ['up', ['working']]);
  assert.deepEqual(told('up'), [undefined, []]);
});

// A server that answers the worker's requests with STATUSES in turn, the last one for good, and a clock only the pauses move.
async function awayServer(t: { after: (fn: () => unknown) => void }, statuses: number[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-worker-away-'));
  let asked = 0;
  const server = http.createServer((req, res) => {
    req.resume().on('end', () => {
      const status = statuses[Math.min(asked++, statuses.length - 1)];
      res.writeHead(status);
      res.end(status === 200 ? JSON.stringify({ files: [{ name: '.env', base64: Buffer.from('A=1\n').toString('base64') }] }) : status === 403 ? '{"output":"not a task of mac"}' : '<h1>Bad gateway</h1>');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const conf = path.join(dir, 'worker.env');
  fs.writeFileSync(conf, `OMAC_WORKER_URL=http://127.0.0.1:${(server.address() as { port: number }).port}\nOMAC_WORKER_TOKEN=tok\n`);
  const before = process.env.OMAC_WORKER_CONF;
  process.env.OMAC_WORKER_CONF = conf;
  t.after(() => {
    if (before === undefined) delete process.env.OMAC_WORKER_CONF;
    else process.env.OMAC_WORKER_CONF = before;
    fs.rmSync(dir, { recursive: true, force: true });
    return new Promise((resolve) => (server.listening ? server.close(resolve) : resolve(undefined)));
  });
  let clock = 0;
  const pauses: number[] = [];
  const wait = { now: () => clock, pause: async (milliseconds: number) => void (pauses.push(milliseconds), (clock += milliseconds)) };
  return { dir, server, pauses, wait, asked: () => asked, spent: () => clock };
}
const ASKED = { task: '/w/shop#7', epoch: 1 };

test('a start asks the server again while it restarts, and lays what it gave once it is back (#2119)', async (t) => {
  const away = await awayServer(t, [502, 503, 200]);
  await layEnvOf(ASKED, [away.dir], away.wait);
  assert.deepEqual([away.asked(), away.pauses], [3, [1000, 2000]]);
  assert.equal(fs.readFileSync(path.join(away.dir, '.env'), 'utf-8'), 'A=1\n');
});

test('a server away for good fails the start after two minutes, a refusal at once (#2119)', async (t) => {
  const away = await awayServer(t, [502]);
  await assert.rejects(layEnvOf(ASKED, [away.dir], away.wait), /the server answered 502, asked [0-9]+ times in 1[0-2][0-9] s/);
  assert.ok(away.spent() > 100_000 && away.spent() <= 120_000, `${away.spent()} ms`);
  const refusing = await awayServer(t, [403]);
  await assert.rejects(layEnvOf(ASKED, [refusing.dir], refusing.wait), /^Error: not a task of mac$/);
  assert.deepEqual([refusing.asked(), refusing.pauses], [1, []]);
});

test('no connection at all is asked again too (#2119)', async (t) => {
  const away = await awayServer(t, [200]);
  const { port } = away.server.address() as { port: number };
  await new Promise((resolve) => away.server.close(resolve));
  const pause = async (milliseconds: number) => {
    await away.wait.pause(milliseconds);
    if (away.pauses.length === 2) await new Promise<void>((resolve) => away.server.listen(port, '127.0.0.1', resolve));
  };
  await layEnvOf(ASKED, [away.dir], { now: away.wait.now, pause });
  assert.deepEqual([away.asked(), away.pauses], [1, [1000, 2000]]);
});
