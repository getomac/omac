import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { HEADLESS, domainText } from '@omac/base/store.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-relay-');
process.env.OMAC_SERVE_BIN = '/bin/false';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { db, now } = await import('@omac/base/state.ts');
const { put } = await import('@omac/base/put.ts');
const { TRANSCRIPTS, agentStatusOf, reportOf } = await import('@omac/conversation/chat.ts');
const { answerOrder, applyEvents, remoteCheck, remoteStackProgress, remoteTranscript, workerEvents } = await import('@omac/workers/relay.ts');
const workers = await import('@omac/workers/workers.ts');
const { TASK_COLUMNS, buildTasks, parseFacts } = await import('./observe.ts');
const issueGroups = await import('./issueGroups.ts');
const { applyTransition, doingAt } = await import('./batches.ts');
const { deliveryJob, takeDeliveryRequests } = await import('./deliver.ts');

const TASK = '/vps/shop#7';
const WORKTREE = '/Users/mac/.omac/worktrees/shop/7-fix';
const SESSION = 'shop-7';

function remoteTask() {
  workers.openLease(db(), TASK, 'mac', now());
  workers.heartbeat(db(), 'mac', {}, now());
  const held = workers.leaseOf(db(), TASK)!;
  workers.enqueue(db(), 'start-7', held, 'task-start', [TASK, 'acme/shop', '7-fix'], now());
  workers.complete(db(), 'start-7', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: WORKTREE, session: SESSION } }), now());
  put(state, 'tasks', `path\tagent\tagent_status\tstage\n${WORKTREE}\t${SESSION}\tworking\tagent\n`, now());
}

const line = (role: 'user' | 'assistant', text: string, at: string) =>
  JSON.stringify({ type: role, uuid: `${role}-${at}`, timestamp: at, message: role === 'user' ? { role, content: text } : { role, content: [{ type: 'text', text }] } }) + '\n';

const at = () => now();
const turn = (id: string, state: string) => ({ id, at: at(), kind: 'fact' as const, type: 'turn', source: 'hook', data: { state, at: Math.trunc(now()), session: 'sess', turn: '1', seq: 1, by: 'hook' } });
const transcript = (id: string, offset: number, text: string) => ({ id, at: at(), kind: 'fact' as const, type: 'transcript', source: 'transcript', data: { offset, text } });

test('the start delay of an agent runs from its worker\'s answer to task-start, not from its request (#1971)', () => {
  const own = new DatabaseSync(':memory:');
  migrate(own);
  const asked = 1766300000;
  const start = (id: string, at: number) => workers.enqueue(own, id, workers.leaseOf(own, TASK)!, 'task-start', [TASK, 'acme/shop', '7-fix'], at);
  const answer = (id: string, at: number) =>
    assert.ok(workers.complete(own, id, 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: WORKTREE, session: SESSION } }), at));
  const seen = (at: number) => {
    const row = workers.remoteTaskRows(own)[0]!;
    const facts = [['project', 'shop', '/vps/shop', 'alice', '', '', '', '', '', '', '', 'main'],
      ['wt', 'shop', '/vps/shop', WORKTREE, '7-fix', '0', '0', '0', '0', '0', '-', 'remote', '-', '-', '-', '-', '-', 'abc'],
      ['remote', ...HEADLESS['remote-tasks'].map((column) => row[column]!)]];
    const task = buildTasks(parseFacts(`${facts.map((fact) => fact.join('\t')).join('\n')}\n`), at)[0]!;
    return [row.since, task[TASK_COLUMNS.indexOf('held')]!.replace(/:.*/, '')];
  };
  workers.openLease(own, TASK, 'mac', asked);
  workers.heartbeat(own, 'mac', {}, asked);
  start('first', asked);
  answer('first', asked + 614);
  assert.deepEqual(seen(asked + 622), [String(asked + 614), 'starting'], 'answered ten minutes later: its delay only begins');
  assert.deepEqual(seen(asked + 1000), [String(asked + 614), 'start-stalled'], 'silent long after the answer');
  start('again', asked + 1010);
  assert.deepEqual(seen(asked + 2000), ['waiting', 'starting'], 'started again, its worker has not answered yet');
  answer('again', asked + 2010);
  assert.deepEqual(seen(asked + 2015), [String(asked + 2010), 'starting']);
  assert.deepEqual(seen(asked + 2400), [String(asked + 2010), 'start-stalled']);
});

test('a batch of events: the Core writes the task\'s state where a local task\'s is, its transcript pinned here: the chat reads it as a local one', async () => {
  remoteTask();
  assert.match(workers.remoteTaskRows(db()).find((one) => one.path === WORKTREE)!.since, /^\d/, 'starting since its task-start, no turn heard yet (#1935)');
  const first = line('user', 'Fix the cart', '2026-11-18T10:00:00Z');
  const applied = applyEvents(db(), state, 'mac', {
    task: TASK, epoch: 1, seq: 1, git: { ahead: 2, added: 10, removed: 3, dirty: 1, head: 'abc' },
    events: [
      turn('1.1', 'working'),
      { id: '1.2', at: at(), kind: 'declaration', type: 'report', tool: 'omac report', data: { report: { at: Math.trunc(now()), status: 'blocked', summary: 'Which colour?', question: 'Which colour?', options: ['red', 'blue'] } } },
      { id: '1.3', at: at(), kind: 'fact', type: 'screen', data: {} },
      transcript('1.4', 0, first),
    ],
  });
  assert.deepEqual(applied, { batch: 'applied', refused: ['event 1.3'] });
  assert.equal(fs.readFileSync(path.join(state, 'transcripts', SESSION), 'utf-8'), `${remoteTranscript(state, 'mac', SESSION)}\n`);

  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 2, events: [transcript('2.1', Buffer.byteLength(first), line('assistant', 'Red or blue?', '2026-11-18T10:00:05Z'))] });
  const chat = await TRANSCRIPTS.read(WORKTREE);
  assert.deepEqual(chat.messages.map((message: any) => [message.role, message.text]), [['user', 'Fix the cart'], ['agent', 'Red or blue?']]);
  assert.equal(agentStatusOf(SESSION)?.value, 'working');
  assert.equal((await reportOf(WORKTREE))?.report?.question, 'Which colour?');
  const row = workers.remoteTaskRows(db()).find((one) => one.path === WORKTREE)!;
  assert.deepEqual([row.root, row.issue, row.branch, row.session, row.ahead, row.unpushed, row.lease], ['/vps/shop', '7', '7-fix', SESSION, '2', '-', 'live']);
  assert.match(domainText(state, 'remote-tasks'), /\t7-fix\t7\tmac\t1\tlive\tshop-7\t2\t10\t3\t1\t-\t-\tabc\t-\t-\t-\t-\t-\t-\t-\t-$/m, 'its first turn heard, since is gone');
  const kept = workerEvents(db(), TASK);
  assert.deepEqual(kept.map((event) => [event.id, event.kind, event.type]), [['1.1', 'fact', 'turn'], ['1.2', 'declaration', 'report'], ['1.4', 'fact', 'transcript'], ['1.status', 'decision', 'status'], ['1.report', 'decision', 'report'], ['2.1', 'fact', 'transcript']]);
  assert.deepEqual(kept.find((event) => event.id === '1.report')?.basis, ['1.2'], 'the decision names the declaration it rests on');
  assert.deepEqual(kept.find((event) => event.id === '1.4')?.data, { offset: 0, textBytes: Buffer.byteLength(first) }, 'the lines stay in the transcript, not in omac.db');
});

test('a duplicate batch or one of a stale epoch changes nothing; a transcript sent again writes the same bytes', () => {
  const status = path.join(state, 'agents', SESSION);
  const before = fs.readFileSync(status, 'utf-8');
  assert.equal(applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 2, events: [turn('2.1', 'idle')] }).batch, 'duplicate');
  assert.equal(applyEvents(db(), state, 'mac', { task: TASK, epoch: 0, seq: 9, events: [turn('9.1', 'idle')] }).batch, 'stale');
  assert.equal(applyEvents(db(), state, 'nuc', { task: TASK, epoch: 1, seq: 9, events: [turn('9.1', 'idle')] }).batch, 'stale');
  assert.equal(fs.readFileSync(status, 'utf-8'), before);
  assert.equal(workerEvents(db(), TASK).some((event) => event.id === '9.1'), false);

  const file = remoteTranscript(state, 'mac', SESSION);
  const kept = fs.readFileSync(file, 'utf-8');
  const second = kept.slice(kept.indexOf('\n') + 1);
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 3, events: [transcript('3.1', Buffer.byteLength(kept) - Buffer.byteLength(second), second)] });
  assert.equal(fs.readFileSync(file, 'utf-8'), kept);
});

test('an event about another task, or that names a file, is refused alone; a decision sent by a worker refuses its batch (400)', () => {
  const asked = applyEvents(db(), state, 'mac', {
    task: TASK, epoch: 1, seq: 4,
    events: [
      { id: '4.1', at: at(), kind: 'declaration', type: 'deliver', tool: 'Stop', data: { path: '/elsewhere', asked: '0' } },
      { id: '4.2', at: at(), kind: 'declaration', type: 'deliver', tool: 'Stop', data: { path: WORKTREE, asked: '0' } },
      { id: '4.3', at: at(), kind: 'declaration', type: 'attachment', tool: 'omac report', data: { name: '../../serve.token', base64: 'eA==' } },
      { id: '4.4', at: at(), kind: 'declaration', type: 'attachment', tool: 'omac report', data: { name: 'reports.jsonl', base64: 'eA==' } },
      { id: '4.5', at: at(), kind: 'declaration', type: 'question', tool: 'AskUserQuestion', data: { channel: '../x', question: 'Red?', choices: [] } },
      { id: '4.6', at: at(), kind: 'fact', type: 'file', source: 'hook', data: { name: 'agents/other', text: 'idle 1' } },
    ],
  });
  assert.deepEqual(asked.refused, ['event 4.1', 'event 4.3', 'event 4.4', 'event 4.5', 'event 4.6']);
  assert.deepEqual(fs.readdirSync(path.join(state, 'deliver')).map((name) => fs.readFileSync(path.join(state, 'deliver', name), 'utf-8')), [`${WORKTREE}\t0\n`]);
  assert.equal(fs.existsSync(path.join(state, 'serve.token.x')), false);

  const seq = workers.leaseOf(db(), TASK)!.seq;
  const decided = { task: TASK, epoch: 1, seq: seq + 1, events: [{ id: `${seq + 1}.1`, at: at(), kind: 'decision' as const, type: 'status', data: { value: 'done' } }] };
  assert.throws(() => applyEvents(db(), state, 'mac', decided), workers.Refused);
  assert.equal(workers.leaseOf(db(), TASK)!.seq, seq, 'the batch is not taken');
});

test('a real sample (tests/fixtures/workerevents): the Core writes from the events the same files the relay of files copied, and decides the same status and question', async () => {
  const { nextBatch } = await import('@omac/workers/worker.ts');
  const { readSaid } = await import('@omac/agents/lane.ts');
  const { tableRows } = await import('@omac/base/store.ts');
  const sample = JSON.parse(fs.readFileSync(new URL('../../../tests/fixtures/workerevents/blocked-question.json', import.meta.url), 'utf-8'));
  const worker = tempDir('omac-worker-state-');
  const core = tempDir('omac-core-state-');
  const { openDatabase } = await import('@omac/base/db.ts');
  const base = openDatabase(path.join(core, 'omac.db'));
  try {
    workers.openLease(base, sample.watched.task, 'mac', now());
    workers.heartbeat(base, 'mac', {}, now());
    workers.enqueue(base, 'start-s', workers.leaseOf(base, sample.watched.task)!, 'task-start', [sample.watched.task, 'acme/shop', '7-fix'], now());
    workers.complete(base, 'start-s', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: sample.watched.path, session: sample.watched.session } }), now());
    put(core, 'tasks', `path\tagent\tagent_status\tstage\tsource\tasks\n${sample.watched.path}\t${sample.watched.session}\tworking\tworking\t-\t-\n`, now());
    for (const [name, text] of Object.entries(sample.files as Record<string, string>)) {
      fs.mkdirSync(path.dirname(path.join(worker, name)), { recursive: true });
      fs.writeFileSync(path.join(worker, name), text.replaceAll('@STATE@', worker));
    }
    const { batch } = nextBatch(worker, sample.watched, { seq: 0, files: {}, transcript: { file: '', offset: 0 }, git: '' }, null);
    assert.deepEqual(applyEvents(base, core, 'mac', batch!).refused, []);

    const relayed = Object.keys(sample.files).filter((name) => name.includes('/') && !name.startsWith('transcripts/') && !name.endsWith('report.json') && !name.startsWith('deliver/'));
    for (const name of relayed) assert.equal(fs.readFileSync(path.join(core, name), 'utf-8'), sample.files[name], name);
    const proof = path.join(core, 'proof', 'w-shop-7-fix');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(proof, 'report.json'), 'utf-8')), JSON.parse(sample.files['proof/w-shop-7-fix/report.json']));
    assert.equal(fs.readFileSync(path.join(proof, 'pages'), 'utf-8'), '/cart\n');
    assert.equal(fs.readFileSync(path.join(proof, 'reports.jsonl'), 'utf-8').split('\n').length, 2);
    const [request] = fs.readdirSync(path.join(core, 'deliver'));
    assert.equal(fs.readFileSync(path.join(core, 'deliver', request), 'utf-8'), sample.files['deliver/2264563093.request']);
    assert.equal(fs.readFileSync(remoteTranscript(core, 'mac', sample.watched.session), 'utf-8'), sample.files['claude.jsonl']);

    assert.deepEqual(readSaid(core, sample.watched.session), readSaid(worker, sample.watched.session), 'the same status and question');
    const [row] = tableRows(base, 'tasks');
    assert.deepEqual([row.agent_status, row.stage, row.attention, row.asks, row.report], ['blocked', 'toi', 'question', 'Where does the Core write the state it draws from a worker\'s events?', 'blocked']);
    const decisions = workerEvents(base, sample.watched.task).filter((event) => event.kind === 'decision');
    assert.deepEqual(decisions.map((event) => [event.type, event.data.status, event.basis]), [['status', 'blocked', ['1.1', '1.2', '1.4']], ['report', 'blocked', ['1.10']]]);
  } finally {
    base.close();
    fs.rmSync(worker, { recursive: true, force: true });
    fs.rmSync(core, { recursive: true, force: true });
  }
});

test('facts of a batch: a test run\'s output where the Test button reads it, a command of the agent in the commands journal, each about this task only', async () => {
  const { testStarted, latestTest } = await import('./testRuns.ts');
  const { listCommands } = await import('@omac/agents/commands.ts');
  testStarted(db(), 'job-test-7', WORKTREE);
  testStarted(db(), 'job-test-other', '/elsewhere');
  const at = now();
  const applied = applyEvents(db(), state, 'mac', {
    task: TASK, epoch: 1, seq: 5,
    events: [
      { id: '5.1', at, kind: 'fact', type: 'test', source: 'order', data: { id: 'job-test-7', output: '3 passed\n' } },
      { id: '5.2', at, kind: 'fact', type: 'test', source: 'order', data: { id: 'job-test-other', output: 'not mine\n' } },
      { id: '5.3', at, kind: 'fact', type: 'test', source: 'order', data: { id: '../omac', output: 'x' } },
      { id: '5.4', at, kind: 'fact', type: 'command', source: 'hook', data: { command: 'npm test', exit: 1, started: 1000, ended: 3500, failed: true, output: 'FAIL cart' } },
      { id: '5.5', at, kind: 'declaration', type: 'plan', tool: 'ExitPlanMode', text: 'A plan' },
    ],
  });
  assert.deepEqual(applied.refused, ['event 5.2', 'event 5.3', 'event 5.5']);
  assert.equal(latestTest(db(), state, WORKTREE, '')?.output, '3 passed\n');
  assert.equal(fs.existsSync(path.join(state, 'tests', 'job-test-other', 'output')), false);
  const [command] = listCommands(db(), WORKTREE);
  assert.deepEqual([command.command, command.exitCode, command.failed, command.durationMs, command.output], ['npm test', 1, true, 2500, 'FAIL cart']);
  assert.equal(applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 5, events: [{ id: '5.4', at, kind: 'fact', type: 'command', data: { command: 'npm test' } }] }).batch, 'duplicate');
  assert.equal(listCommands(db(), WORKTREE).length, 1, 'a batch sent again records nothing twice');
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 6, git: { ahead: 2, front: 'https://mac.tailnet.ts.net:15173', dev: 'up' } });
  const served = workers.remoteTaskRows(db()).find((one) => one.path === WORKTREE)!;
  assert.equal(served.front, 'https://mac.tailnet.ts.net:15173', 'the front the worker serves on the tailnet, for the cockpit to open');
  assert.equal(served.dev, 'up');
  const moved: string[] = [];
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 7, git: { ahead: 2, dev: 'down' } }, { gitMoved: () => moved.push('7') });
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 8, git: { ahead: 2, dev: 'down' } }, { gitMoved: () => moved.push('8') });
  assert.deepEqual(moved, ['7'], 'git facts that changed rebuild the state at once (a push or a commit on the worker, #1622), the same ones nothing');
  assert.equal(workers.remoteTaskRows(db()).find((one) => one.path === WORKTREE)?.dev, 'down', 'its dev window stopped, for the cockpit to offer Launch');
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: 9, git: { ahead: 2, dev: 'up', port: 3000, unpublished: 'tailscale serve --http=13000: Access denied:\tserve config denied' } });
  const refused = workers.remoteTaskRows(db()).find((one) => one.path === WORKTREE)!;
  assert.deepEqual([refused.front, refused.dev, refused.port, refused.unpublished], ['-', 'up', '3000', 'tailscale serve --http=13000: Access denied: serve config denied'], 'no address: the port and why it is not published, on one TSV line');
});

test('the fact file (#1191): a file of a worker task\'s auto memory goes to the project\'s memory here, nothing of this server\'s overwritten', async () => {
  const { projectMemoryDir } = await import('@omac/agents/memory.ts');
  const task = '/vps/shop#8';
  workers.openLease(db(), task, 'mac', now());
  workers.enqueue(db(), 'start-8', workers.leaseOf(db(), task)!, 'task-start', [task, 'acme/shop', '8-menu'], now());
  workers.complete(db(), 'start-8', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: '/Users/mac/.omac/worktrees/shop/8-menu', session: 'shop-8' } }), now());
  const memory = projectMemoryDir(state, '/vps/shop');
  fs.mkdirSync(memory, { recursive: true });
  fs.writeFileSync(path.join(memory, 'MEMORY.md'), '- [Ports](ports.md) — the dev ports\n');
  fs.writeFileSync(path.join(memory, 'ports.md'), 'port 3000\n');
  fs.writeFileSync(path.join(memory, 'old.md'), 'old\n');
  const file = (id: string, name: string, text: string | null) => ({ id, at: at(), kind: 'fact' as const, type: 'file', source: 'memory', data: text === null ? { name, gone: true } : { name, base64: Buffer.from(text).toString('base64') } });
  const read = (name: string) => fs.readFileSync(path.join(memory, name), 'utf-8');
  let seq = 0;
  const batch = (...events: ReturnType<typeof file>[]) => applyEvents(db(), state, 'mac', { task, epoch: 1, seq: ++seq, events: events.map((event, rank) => ({ ...event, id: `${seq}.${rank + 1}` })) });

  assert.deepEqual(batch(file('', 'ports.md', 'port 3000\n'), file('', 'old.md', 'old\n'), file('', 'MEMORY.md', '- [Ports](ports.md) — the dev ports\n')), { batch: 'applied', refused: [] }, 'what the task got at its Start, reported back: nothing changes');
  batch(file('', 'ports.md', 'port 3001\n'), file('', 'cart.md', 'the cart is in shop/cart\n'), file('', 'MEMORY.md', '- [Ports](ports.md) — the dev ports\n- [Cart](cart.md) — where the cart is\n'));
  assert.equal(read('ports.md'), 'port 3001\n', 'the version the task had is replaced by its own');
  assert.equal(read('cart.md'), 'the cart is in shop/cart\n');
  assert.equal(read('MEMORY.md'), '- [Ports](ports.md) — the dev ports\n- [Cart](cart.md) — where the cart is\n', 'the index gets the lines it misses');

  fs.writeFileSync(path.join(memory, 'ports.md'), 'port 4000, said an agent here\n');
  batch(file('', 'ports.md', 'port 3002\n'), file('', 'MEMORY.md', '- [Cart](cart.md) — where the cart is\n'));
  assert.equal(read('ports.md'), 'port 4000, said an agent here\n', 'a conflict: this server\'s version stays');
  assert.equal(read('ports.from-mac.md'), 'port 3002\n', 'the worker\'s is kept beside it');
  assert.match(read('MEMORY.md'), /^- \[Ports\]\(ports\.md\) — the dev ports\n- \[Cart\]\(cart\.md\)[^\n]*\n- \[ports\.md, other version\]\(ports\.from-mac\.md\) — same name as ports\.md on mac: two versions kept, to reconcile\n$/, 'listed in MEMORY.md, whose lines are never removed');

  fs.writeFileSync(path.join(memory, 'cart.md'), 'the cart moved to shop/basket\n');
  batch(file('', 'old.md', null), file('', 'cart.md', null), file('', 'MEMORY.md', null));
  assert.equal(fs.existsSync(path.join(memory, 'old.md')), false, 'removed on the worker, unchanged here: removed');
  assert.equal(read('cart.md'), 'the cart moved to shop/basket\n', 'removed on the worker but changed here: kept');
  assert.ok(fs.existsSync(path.join(memory, 'MEMORY.md')));

  const outside = batch(file('', '../../serve.token', 'x'), file('', '/etc/passwd', 'x'), file('', 'a/../../b', 'x'), file('', '.', 'x'));
  assert.deepEqual(outside.refused, [`${seq}.1`, `${seq}.2`, `${seq}.3`, `${seq}.4`].map((id) => `event ${id}`), 'a path out of the memory folder is refused');
  assert.equal(fs.existsSync(path.join(state, 'serve.token')), false);

  const before = read('ports.md');
  assert.equal(applyEvents(db(), state, 'mac', { task, epoch: 0, seq: 99, events: [{ ...file('', 'ports.md', 'stale'), id: '99.1' }] }).batch, 'stale', 'a past epoch');
  assert.equal(applyEvents(db(), state, 'nuc', { task, epoch: 1, seq: 99, events: [{ ...file('', 'ports.md', 'other'), id: '99.1' }] }).batch, 'stale', 'a worker that does not hold the task');
  assert.equal(read('ports.md'), before);
  assert.equal(fs.existsSync(path.join(memory, 'ports.from-nuc.md')), false);
});

test('a Start held on a worker for its environment (#1208): the fact stack holds the task here as a local one, the chat shows its progress, until it is gone', () => {
  const task = '/vps/shop#9';
  const worktree = '/Users/mac/.omac/worktrees/shop/9-footer';
  workers.openLease(db(), task, 'mac', now());
  workers.enqueue(db(), 'start-9', workers.leaseOf(db(), task)!, 'task-start', [task, 'acme/shop', '9-footer'], now());
  workers.complete(db(), 'start-9', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: worktree, session: '' } }), now());
  const stack = (id: string, data: Record<string, unknown>) => ({ id, at: at(), kind: 'fact' as const, type: 'stack', source: 'stack', data });
  const progress = (id: string, text: string | null) => ({ id, at: at(), kind: 'fact' as const, type: 'stack-progress', source: 'stack', data: { text } });
  const rowOf = () => workers.remoteTaskRows(db()).find((one) => one.path === worktree)!;
  const steps = `${JSON.stringify({ type: 'fail', text: 'the front did not answer' })}\n${JSON.stringify({ type: 'log', text: 'libatomic.so.1: cannot open shared object file' })}\n`;

  assert.deepEqual(applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 1, events: [stack('1.1', { state: 'failed', reason: 'the front did not answer\twithin 90 s', tries: 2 }), progress('1.2', steps)] }), { batch: 'applied', refused: [] }, 'no session needed: the agent has not started');
  assert.equal(rowOf().stack, 'stack-failed:the front did not answer within 90 s');
  assert.match(domainText(state, 'remote-tasks'), /\t9-footer\t9\tmac\t.*\tstack-failed:the front did not answer within 90 s\t-\t-\t-\t[\d.]+\tup$/m, 'remote-tasks written again at once');
  assert.equal(fs.readFileSync(remoteStackProgress(state, 'mac', worktree), 'utf-8'), steps);
  assert.equal(workerEvents(db(), task).find((event) => event.id === '1.2')?.data.textBytes, Buffer.byteLength(steps), 'the log stays out of omac.db');

  applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 2, events: [stack('2.1', { state: 'starting', reason: 'the environment is coming up' })] });
  assert.equal(rowOf().stack, 'stack:the environment is coming up');
  assert.deepEqual(applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 3, events: [stack('3.1', { state: 'failed; rm -rf', reason: 'x' })] }).refused, ['event 3.1'], 'a state that is not a word is refused');
  applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 4, events: [stack('4.1', { state: null }), progress('4.2', null)] });
  assert.equal(rowOf().stack, '-');
  assert.equal(fs.existsSync(remoteStackProgress(state, 'mac', worktree)), false);
});

test('the last omac check of a task a worker runs (#1223) is kept here for omac check, its text out of omac.db, until it is gone', () => {
  const task = '/vps/shop#11';
  const worktree = '/home/me/.omac/worktrees/shop/11-cart';
  workers.openLease(db(), task, 'mac', now());
  workers.enqueue(db(), 'start-11', workers.leaseOf(db(), task)!, 'task-start', [task, 'acme/shop', '11-cart'], now());
  workers.complete(db(), 'start-11', 'mac', 1, 0, JSON.stringify({ ok: true, result: { path: worktree, session: '' } }), now());
  const check = (id: string, text: unknown) => ({ id, at: at(), kind: 'fact' as const, type: 'check', source: 'omac check', data: { text } });
  const text = 'omac check — shop › 11-cart, env local\nKO   env        MYSQL_ROOT_PASSWORD is not set for the compose of ~/w\nKO   system     libatomic.so.1 is missing on this machine\nDown: env system\n';
  assert.deepEqual(applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 1, events: [check('1.1', text)] }), { batch: 'applied', refused: [] });
  assert.equal(fs.readFileSync(remoteCheck(state, 'mac', worktree), 'utf-8'), text);
  assert.equal(workerEvents(db(), task).find((event) => event.id === '1.1')?.data.textBytes, Buffer.byteLength(text));
  assert.deepEqual(applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 2, events: [check('2.1', 42)] }).refused, ['event 2.1']);
  applyEvents(db(), state, 'mac', { task, epoch: 1, seq: 3, events: [check('3.1', null)] });
  assert.equal(fs.existsSync(remoteCheck(state, 'mac', worktree)), false);
});

test('a capture larger than a batch comes in pieces and is served whole once the last one is applied; a name outside SHOT stays refused (#1334)', async () => {
  const { nextBatch } = await import('@omac/workers/worker.ts');
  const { proofShot, proofShots, proofShotTimes } = await import('@omac/conversation/chat.ts');
  const { proofName } = await import('@omac/workers/relay.ts');
  const worker = tempDir('omac-worker-pieces-');
  const name = 'file-1700000000-0-wide.png';
  const capture = Buffer.alloc(400_000);
  for (let i = 0; i < capture.length; i++) capture[i] = (i * 7) % 251;
  fs.mkdirSync(path.join(worker, 'proof', proofName(WORKTREE)), { recursive: true });
  fs.writeFileSync(path.join(worker, 'proof', proofName(WORKTREE), name), capture);
  fs.writeFileSync(path.join(worker, 'proof', proofName(WORKTREE), 'report.json'), JSON.stringify({ at: Math.trunc(now()), status: 'done', summary: 'Wide capture' }));
  const watched = { task: TASK, path: WORKTREE, session: '', epoch: 1 };
  let sent = { seq: workers.leaseOf(db(), TASK)!.seq, files: {}, transcript: { file: '', offset: 0 }, git: '' } as Parameters<typeof nextBatch>[2];
  const offsets: number[] = [];
  const reportAt: boolean[] = [];
  for (let round = 0; round < 10; round++) {
    const { batch, after } = nextBatch(worker, watched, sent, null);
    if (!batch) break;
    offsets.push(...(batch.events ?? []).filter((event) => event.type === 'attachment').map((event) => Number(event.data?.offset)));
    reportAt.push((batch.events ?? []).some((event) => event.type === 'report'));
    assert.ok(Buffer.byteLength(JSON.stringify(batch)) < 400_000, 'each batch fits in a request body');
    if (round === 1) {
      assert.equal(await proofShot(WORKTREE, name), null, 'nothing is served before the last piece');
      assert.deepEqual(proofShots(WORKTREE).filter((shot) => shot.includes('wide')), []);
      assert.equal(applyEvents(db(), state, 'mac', batch).batch, 'applied');
      assert.equal(applyEvents(db(), state, 'mac', { ...batch, seq: batch.seq + 1, events: batch.events!.map((event) => ({ ...event, id: `${batch.seq + 1}.1` })) }).batch, 'applied', 'a piece sent again replaces what it covers');
      sent = { ...after, seq: batch.seq + 1 };
      continue;
    }
    assert.equal(applyEvents(db(), state, 'mac', batch).batch, 'applied');
    sent = after;
  }
  assert.deepEqual(offsets, [0, 150_000, 300_000]);
  assert.deepEqual(reportAt, [false, false, true], 'the report comes with the last piece');
  assert.equal(sent.parts, undefined);
  assert.deepEqual(await proofShot(WORKTREE, name), capture);
  assert.ok(proofShotTimes(WORKTREE)[name] > 0, 'and says when it came');
  assert.equal(nextBatch(worker, watched, sent, null).batch, null, 'nothing more to send');
  fs.writeFileSync(path.join(state, 'proof', proofName(WORKTREE), '.wide.png.part'), capture);
  assert.equal(await proofShot(WORKTREE, '.wide.png.part'), null);
  assert.equal(await proofShot(WORKTREE, '../wide.png'), null);

  const seq = workers.leaseOf(db(), TASK)!.seq;
  const piece = (id: string, name: string, offset: number) => ({ id, at: at(), kind: 'declaration' as const, type: 'attachment', tool: 'omac report', data: { name, base64: 'eA==', offset, size: 2 } });
  const asked = applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: seq + 1, events: [piece(`${seq + 1}.1`, '../x.png', 0), piece(`${seq + 1}.2`, 'reports.jsonl', 0), piece(`${seq + 1}.3`, 'gap.png', 5)] });
  assert.deepEqual(asked.refused, [`event ${seq + 1}.1`, `event ${seq + 1}.2`, `event ${seq + 1}.3`]);
  fs.rmSync(worker, { recursive: true, force: true });
});

test('the kind an agent waits on crosses the relay: a plan seen by the hook, with no question, is declared a plan and written back as such (#1357)', async () => {
  const { askDeclaration } = await import('@omac/workers/worker.ts');
  const { askLines, parseAsk } = await import('@omac/workers/relay.ts');
  const plan = askDeclaration(Buffer.from('wait\tplan\n'), 'hook');
  assert.equal(plan.type, 'plan');
  assert.equal(askLines(parseAsk('wait\tplan\n')!), 'wait\tplan\n');
  assert.equal(askDeclaration(Buffer.from('wait\tquestion\nquestion\tWhich?\nchoice\t1\tA\t1\n'), 'hook').type, 'question');
  assert.equal(askDeclaration(Buffer.from('wait\tpermission\ncontext\tBash ls\nquestion\tAllow?\n'), 'stream').type, 'permission');
});

test('the stop of a batch item on a worker: its deliver declaration asks the delivery here, which moves the batch on (batch-advance, #1458)', () => {
  const { reserveGroup, attachGroup } = issueGroups;
  const lease = workers.leaseOf(db(), TASK)!;
  reserveGroup(db(), '/vps/shop', ['7', '8'], 'batch-1458', ['7', '8'].map((number) => ({ root: '/vps/shop', number, started: '0' })), [], [], 'batch');
  attachGroup(db(), '/vps/shop', '7', '7-fix', WORKTREE);
  applyTransition(db(), null, '/vps/shop', '7', '7', { kind: 'begin', base: 'aaa' }, 10);
  const dir = path.join(state, 'deliver');
  fs.rmSync(dir, { recursive: true, force: true });
  const applied = applyEvents(db(), state, 'mac', {
    task: TASK, epoch: lease.epoch, seq: lease.seq + 1,
    events: [{ id: `${lease.seq + 1}.1`, at: at(), kind: 'declaration', type: 'deliver', tool: 'Stop', data: { path: WORKTREE, asked: '1700000000' } }],
  });
  assert.deepEqual(applied.refused, []);
  const [request] = takeDeliveryRequests(dir);
  assert.deepEqual(deliveryJob(request, !!doingAt(db(), request.path)), ['batch-advance', [WORKTREE, '1700000000']]);
  assert.deepEqual(deliveryJob({ path: '/w/other', asked: '0' }, !!doingAt(db(), '/w/other')), ['deliver', ['/w/other']]);
});

test('a project folder keeps its agents\' memory in its own memory/ (#1524), a repo in the state', async () => {
  const { projectMemoryDir } = await import('@omac/agents/memory.ts');
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(state, 'agence-')));
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(state, 'site-')));
  fs.mkdirSync(path.join(repo, '.git'));
  assert.equal(projectMemoryDir(state, folder), path.join(folder, 'memory'));
  assert.equal(projectMemoryDir(state, repo), path.join(state, 'memory', repo.replace(/[^A-Za-z0-9]/g, '-')));
});

test('a lesson the agent of a worker task proposes with its report is proposed here, at its project and repo, once (#1906)', async () => {
  const { projectLessons } = await import('@omac/conversation/lessons.ts');
  const { listMessages } = await import('@omac/conversation/inbox.ts');
  remoteTask();
  db().prepare("INSERT INTO project_resources (root, kind, ref, label, position) VALUES ('/vps/suite', 'repo', '/vps/shop', '', 0)").run();
  const seq = workers.leaseOf(db(), TASK)!.seq;
  const report = (id: string, lessons: unknown[]) => ({ id, at: at(), kind: 'declaration' as const, type: 'report', tool: 'omac report', data: { report: { at: Math.trunc(now()), status: 'done', summary: 'Done', lessons } } });
  const text = 'Pass a window target to every computer use gesture.';
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: seq + 1, events: [report(`${seq + 1}.1`, [text, `Use token=${'ab12'.repeat(8)} for the API.`, 7])] });
  applyEvents(db(), state, 'mac', { task: TASK, epoch: 1, seq: seq + 2, events: [report(`${seq + 2}.1`, [text])] });
  const lessons = projectLessons(db(), '/vps/suite');
  assert.deepEqual(lessons.map((one) => [one.root, one.repo, one.state, one.number, one.path, one.source, one.text]), [['/vps/shop', 'shop', 'proposed', 7, WORKTREE, 'agent', text]]);
  assert.equal(listMessages(db()).filter((message) => message.lesson?.id === lessons[0].id).length, 1, 'one inbox card');
});

test("the lessons stranded on a worker before #1906 reach the Core once, at their task found by its lease, its branch or its repo's folder", async () => {
  const { takeStrandedLessons } = await import('@omac/workers/relay.ts');
  const { listLessons } = await import('@omac/conversation/lessons.ts');
  db().prepare("INSERT INTO task_leases (task, worker, epoch, renewed_at, state, path, session, branch) VALUES ('/vps/omac#1903', 'vps', 2, 1, 'released', '', '', '1903-commande-longue'), ('/vps/hub#1903', 'vps', 2, 1, 'released', '', '', '1903-other'), ('/vps/hub#30', 'vps', 2, 1, 'released', '', '', '')").run();
  const stranded = [
    { id: 1, root: '/Users/me/omac', path: '/Users/me/.omac/worktrees/omac/1903-commande-longue', number: 1903, text: 'Pass a target window to computer use.' },
    { id: 2, root: '/home/w/Projets/hub', path: '/home/w/.omac/worktrees/hub/30-tableau', number: 30, text: 'Dashboard sheets are already styled.' },
    { id: 3, root: '/home/w/Projets/shop', path: '/home/w/.omac/worktrees/shop/99-gone', number: 99, text: 'A lesson of a task the Core never leased.' },
    { id: 4, root: WORKTREE, path: WORKTREE, number: 7, text: 'Read the cart before writing it.' },
  ];
  assert.deepEqual(takeStrandedLessons(db(), 'mac', stranded, now()), [1, 2, 4]);
  assert.deepEqual(takeStrandedLessons(db(), 'mac', stranded, now()), [1, 2, 4], 'sent again: taken, not proposed twice');
  const texts = new Set(stranded.map((one) => one.text));
  assert.deepEqual(['/vps/omac', '/vps/hub', '/vps/shop'].map((root) => listLessons(db(), root, ['proposed']).filter((one) => texts.has(one.text)).map((one) => [one.number, one.text])), [
    [[1903, 'Pass a target window to computer use.']], [[30, 'Dashboard sheets are already styled.']], [[7, 'Read the cart before writing it.']],
  ]);
});

// A task of its own on the worker mac, its agent at work.
function working(number: number) {
  const task = `/vps/shop#${number}`;
  const session = `shop-${number}`;
  const answer = (name: string, args: string[], result: object, id = `${name}-${number}`, code = 0) => {
    workers.enqueue(db(), id, workers.leaseOf(db(), task)!, name, args, now());
    return answerOrder(db(), state, 'mac', { order: id, epoch: 1, code, out: JSON.stringify(code ? { ok: false, error: 'x' } : { ok: true, result }) }, now());
  };
  workers.openLease(db(), task, 'mac', now());
  answer('task-start', [task, 'acme/shop', `${number}-fix`], { path: `/Users/mac/wt/${number}`, session });
  let seq = 0;
  const said = (git: object, ...events: ReturnType<typeof turn>[]) => applyEvents(db(), state, 'mac', { task, epoch: 1, seq: ++seq, git, events });
  said({ ahead: 1, agent: 'up' }, turn('1.1', 'working'));
  const seen = () => [agentStatusOf(session)?.value ?? '', workers.remoteTaskRows(db()).find((row) => row.session === session)!.agent];
  assert.deepEqual(seen(), ['working', 'up']);
  return { task, session, answer, said, seen };
}

test('an agent-stop its worker answered ends the status of the agent here, even when it found none to stop (#1964)', () => {
  const one = working(40);
  assert.ok(one.answer('agent-stop', [one.session], {}, 'stop-failed', 1));
  assert.deepEqual(one.seen(), ['working', 'up'], 'a stop that failed ends nothing');
  assert.ok(one.answer('agent-stop', [one.session], { already: true, why: 'gone' }, 'stop-gone'));
  assert.deepEqual(one.seen(), ['', 'gone']);
  one.said({ ahead: 1, agent: 'gone' });
  assert.deepEqual(one.seen(), ['', 'gone'], 'stopped by the user, it did not die');
});

test('an agent whose process its worker no longer sees is not working any more: died in its turn, until one runs again (#1964)', () => {
  const one = working(41);
  one.said({ ahead: 1, agent: 'gone' });
  assert.deepEqual(one.seen(), ['', 'died']);
  one.said({ ahead: 2, agent: 'gone' });
  assert.deepEqual(one.seen(), ['', 'died'], 'said again, still so');
  one.answer('agent-send', [one.session, 'go on'], {});
  assert.deepEqual(one.seen(), ['', 'up'], 'a message started it again');

  const rested = working(42);
  rested.said({ ahead: 1, agent: 'gone' }, turn('2.1', 'done'));
  assert.deepEqual(rested.seen(), ['', 'gone'], 'its turn was over: gone, nothing to relaunch');

  const switched = working(43);
  workers.enqueue(db(), 'switch-43', workers.leaseOf(db(), switched.task)!, 'agent-switch', ['/Users/mac/wt/43', 'codex'], now());
  switched.said({ ahead: 1, agent: 'gone' });
  assert.deepEqual(switched.seen(), ['', 'gone'], 'an order was replacing it');
});
