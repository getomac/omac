import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-merged-clean-');
process.env.OMAC_SERVE_BIN = '/bin/true';
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
delete process.env.OMAC_WORKERS;
const { db, now } = await import('@omac/base/state.ts');
const { put } = await import('@omac/base/put.ts');
const { beginCollect, tableRows } = await import('@omac/base/store.ts');
const { heldCancel, holdMessage } = await import('@omac/agents/held.ts');
const workers = await import('@omac/workers/workers.ts');
const { RETRY, runPrimitivesWith } = await import('./flows.ts');
await import('./register.ts');
const { cleanMerged, mergedCleanPass } = await import('./mergedCleanPass.ts');
const { applyObserve, parseFacts } = await import('./observe.ts');
const { lookedTasks } = await import('./taskLook.ts');
const { listRecaps, recapShot, recapTranscript } = await import('./recap.ts');
const { reserve } = await import('./reserve.ts');
RETRY.minTimeout = 1;

const ROOT = '/r';
const WORK = '/w/7-fix';
const MERGED = 1764800000;
const calls: string[] = [];
let answer: { outcome: 'done' | 'refused' | 'failed'; result: Record<string, unknown>; error: string };
const removals = () => calls.filter((call) => call.startsWith('worktree-remove'));

type Facts = { head?: string; ahead?: number; dirty?: number; pr?: 'merged' | 'closed' | 'open' | ''; agent?: string; turn?: number; report?: number; lease?: string; gone?: boolean };
// The state as omac observes it: the task 7-fix, its PR as GitHub says it, its agent.
function observe({ head = 'abc', ahead = 1, dirty = 0, pr = 'merged', agent = 'done', turn = MERGED - 600, report = MERGED - 300, lease = '', gone = false }: Facts = {}) {
  const wt = ['wt', 'shop', ROOT, WORK, '7-fix', ahead, 3, 0, dirty, 0, 0, lease ? 'remote' : '-', '-', report, 'done', '-', '-', head];
  const open = ['pr', '41', 'Fix it', '7-fix', 'pass', '', 'mergeable', 'false', 'https://github.com/o/r/pull/41', 'alice', 'false', '', '', 'abc', '', '', pr, 'o/r', '7-fix', pr === 'merged' ? MERGED : ''];
  const lines = [['seq', beginCollect(db(), 'tasks')], ['project', 'shop', ROOT, 'alice'], ...(gone ? [['wt', 'shop', ROOT, '/w/8-other', '8-other', 0, 0, 0, 0, 0, 0, '-', '-', '-', '-', '-', '-', 'def']] : [wt]), ...(pr ? [open] : []),
    ...(pr === 'merged' || pr === 'closed' ? [['merged', '7-fix']] : []), ...(pr === 'merged' ? [['mergedat', '7-fix', '2025-12-03T22:13:20Z']] : []),
    ...(agent ? [['agent', agent, 'shop-7', WORK, 'claude', '', 'shop-7'], ['since', 'shop-7', '', turn + 60, turn]] : []),
    ...(lease ? [['remote', WORK, ROOT, '7-fix', '7', 'mac', '1', lease, 'shop-7']] : [])];
  assert.ok(applyObserve(db(), parseFacts(lines.map((line) => `${line.join('\t')}\n`).join(''))).tasks);
}
const loop = (step: string, need = '-') => put(state, 'loop', `root\tnumber\tstep\tneed\tpath\tstopped\n${ROOT}\t7\t${step}\t${need}\t${WORK}\t0\n`, now());
const kept = () => lookedTasks(db(), now()).find((task) => task.path === WORK)?.kept;

beforeEach(async () => {
  observe({ gone: true });
  put(state, 'loop', 'root\tnumber\tstep\tneed\tpath\tstopped\n', now());
  for (const table of ['held_messages', 'reservations', 'recaps', 'prs']) db().prepare(`DELETE FROM ${table}`).run();
  await mergedCleanPass();
  calls.length = 0;
  answer = { outcome: 'done', result: {}, error: '' };
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    return name === 'worktree-remove' ? answer : { outcome: 'done', result: {}, error: '' };
  });
});

type Case = { name: string; facts?: Facts; before?: () => void; cleaned: boolean; kept?: string };
const CASES: Case[] = [
  { name: 'merged, its agent at rest', cleaned: true },
  { name: 'merged, its agent gone', facts: { agent: '' }, cleaned: true },
  { name: 'merged by a merge commit, its branch behind the PR head but nothing its base lacks', facts: { head: 'old', ahead: 0 }, cleaned: true },
  { name: 'its agent at work', facts: { agent: 'working' }, cleaned: false },
  { name: 'its agent asks a permission', facts: { agent: 'blocked' }, cleaned: false },
  { name: 'a message in the queue', before: () => holdMessage(db(), WORK, 'one more thing', now()), cleaned: false },
  { name: 'changes not committed', facts: { dirty: 1 }, cleaned: false, kept: 'dirty' },
  { name: 'commits made after the merge', facts: { head: 'new', ahead: 2 }, cleaned: false, kept: 'commits' },
  { name: 'its agent sent back to work after the merge', facts: { turn: MERGED + 60 }, cleaned: false, kept: 'resumed' },
  { name: 'its agent reported after the merge', facts: { report: MERGED + 60 }, cleaned: false, kept: 'resumed' },
  { name: 'a PR closed without a merge', facts: { pr: 'closed' }, cleaned: false },
  { name: 'a merge only asked for: GitHub still says it open', facts: { pr: 'open' }, cleaned: false },
  { name: 'a project without GitHub', facts: { pr: '' }, cleaned: false },
  { name: 'the loop still reads it', before: () => loop('merged'), cleaned: false },
  { name: 'the loop is done with it', before: () => loop('done'), cleaned: true },
  { name: 'a loop row an older omac left on its clean up', before: () => loop('needs', 'clean'), cleaned: true },
  { name: 'its worker offline', facts: { lease: 'silent' }, cleaned: false, kept: 'offline' },
  { name: 'its worker back', facts: { lease: 'live' }, cleaned: true },
];
for (const one of CASES) {
  test(`${one.cleaned ? 'cleaned up' : 'left there'}: ${one.name}`, async () => {
    observe(one.facts);
    one.before?.();
    await mergedCleanPass();
    assert.deepEqual(removals(), one.cleaned ? [`worktree-remove ${WORK}`] : []);
    assert.equal(kept(), one.kept ?? '');
  });
}

test('what held it back over, it goes: the message cancelled, the agent at rest', async () => {
  observe({ agent: 'working' });
  const held = holdMessage(db(), WORK, 'one more thing', now());
  await mergedCleanPass();
  observe();
  await mergedCleanPass();
  assert.deepEqual(removals(), []);
  heldCancel(db(), held.id);
  await mergedCleanPass();
  assert.deepEqual(removals(), [`worktree-remove ${WORK}`]);
});

test('one clean up per task: two passes and the loop at once, and the passes before the state is read again', async () => {
  observe();
  const ends = await Promise.all([mergedCleanPass(), mergedCleanPass(), cleanMerged(WORK, { byLoop: true }), cleanMerged(WORK)]);
  assert.deepEqual(ends.slice(2), ['cleaned', 'cleaned']);
  await mergedCleanPass();
  observe();
  await mergedCleanPass();
  assert.deepEqual(removals(), [`worktree-remove ${WORK}`]);
});

test('a task another action holds waits for it', async () => {
  observe();
  assert.ok(reserve(db(), [`wt:${WORK}`], 'job-1', 'merge', now(), 900).ok);
  assert.equal(await cleanMerged(WORK), 'wait');
  assert.deepEqual([removals(), kept()], [[], '']);
});

test('a clean up that failed keeps the task and its reason, is not tried again, and is forgotten with the task', async () => {
  observe();
  answer = { outcome: 'refused', result: {}, error: 'its session folder holds files' };
  await mergedCleanPass();
  observe();
  await mergedCleanPass();
  assert.deepEqual([removals().length, kept()], [1, 'failed:its session folder holds files']);
  observe({ gone: true });
  await mergedCleanPass();
  answer = { outcome: 'done', result: {}, error: '' };
  observe();
  await mergedCleanPass();
  assert.equal(removals().length, 2, 'a new task at the same path');
});

test('the loop: a worktree kept ends its row, one not read since the merge waits, a task gone is cleaned up as before', async () => {
  observe({ dirty: 1 });
  assert.equal(await cleanMerged(WORK, { byLoop: true }), 'kept');
  observe({ pr: 'open' });
  assert.equal(await cleanMerged(WORK, { byLoop: true }), 'wait');
  observe({ gone: true });
  assert.equal(await cleanMerged(WORK, { byLoop: true }), 'cleaned');
  assert.deepEqual(removals(), [`worktree-remove ${WORK}`]);
});

test("a worker's task leaves its recap here, with the captures and the conversation its worker relayed, only once its worktree is gone", async (t) => {
  process.env.OMAC_WORKERS = 'on';
  t.after(() => {
    delete process.env.OMAC_WORKERS;
    db().prepare('DELETE FROM task_leases').run();
  });
  const task = `${ROOT}#7`;
  workers.heartbeat(db(), 'mac', {}, now());
  workers.openLease(db(), task, 'mac', now());
  db().prepare("UPDATE task_leases SET state = 'live', path = ?, session = 'shop-7', branch = '7-fix' WHERE task = ?").run(WORK, task);
  db().prepare("INSERT INTO prs (root, number, state, title, branch, url, seen_at, merged_at) VALUES (?, 41, 'merged', 'Fix it', '7-fix', 'https://github.com/o/r/pull/41', 0, '2025-12-03T22:13:20Z')").run(ROOT);
  const proof = path.join(state, 'proof', 'w-7-fix');
  const transcript = path.join(state, 'remote', 'mac', 'transcripts', 'shop-7.jsonl');
  for (const dir of [proof, path.dirname(transcript), path.join(state, 'transcripts')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(proof, 'report.json'), JSON.stringify({ status: 'done', summary: 'The cart keeps its items' }));
  fs.writeFileSync(path.join(proof, 'file-1764799000-0-shot-cart-wide.png'), 'png');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2025-12-03T21:00:00Z', message: { role: 'user', content: 'Fix the cart' } })}\n`);
  fs.writeFileSync(path.join(state, 'transcripts', 'shop-7'), `${transcript}\n`);
  observe({ lease: 'live' });
  answer = { outcome: 'refused', result: {}, error: 'it has uncommitted changes' };
  await mergedCleanPass();
  assert.deepEqual(listRecaps(db(), ROOT), []);
  db().prepare('DELETE FROM merged_cleanups').run();
  runPrimitivesWith(async (name, args) => {
    calls.push([name, ...args].join(' '));
    // The worker drops its proof folder with the worktree, and says so here before it answers.
    if (name === 'worktree-remove') fs.rmSync(proof, { recursive: true, force: true });
    return { outcome: 'done', result: {}, error: '' };
  });
  await mergedCleanPass();
  const [row] = listRecaps(db(), ROOT);
  assert.deepEqual([row.number, row.project, row.recap.outcome, row.recap.summary, row.recap.mergedAt, row.recap.pr], [7, 'shop', 'merged', 'The cart keeps its items', MERGED, '41']);
  assert.deepEqual(row.recap.shots, ['file-1764799000-0-shot-cart-wide.png']);
  assert.equal(String(recapShot(db(), state, ROOT, 7, row.recap.shots[0])), 'png');
  assert.equal((await recapTranscript(db(), state, ROOT, 7))?.messages[0]?.text, 'Fix the cart');
  assert.ok(tableRows(db(), 'tasks').length, 'its row goes at the next read of the state');
});
