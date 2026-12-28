import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-loop-pass-'));
const log = path.join(state, 'calls');
const bin = path.join(state, 'omac');
const answers = path.join(state, 'answers');
fs.mkdirSync(answers);
fs.writeFileSync(bin, `#!/bin/sh
[ "$1" = prim ] || { echo "$*" >> '${log}'; exit 0; }
shift
echo "$*\${OMAC_START_HANDOFF:+ handoff=\$OMAC_START_HANDOFF}" >> '${log}'
[ ! -f '${answers}'/"$1.wait" ] || while [ -f '${answers}'/"$1.wait" ]; do sleep 0.01; done
[ ! -f '${answers}'/"$1-$2.wait" ] || while [ -f '${answers}'/"$1-$2.wait" ]; do sleep 0.01; done
[ ! -f '${answers}'/"$1" ] || { cat '${answers}'/"$1"; exit "$(cat '${answers}'/"$1.rc" 2>/dev/null || echo 0)"; }
case "$1 $2" in
  'loop-do projects') echo '{"ok":true,"result":{"projects":[],"reviewTries":2,"qaDryRun":false}}' ;;
  'loop-do blocked') echo '{"ok":true,"result":{"rc":1}}' ;;
  'loop-do review') [ "$5" = /w/shop/2-second ] && echo 'not json' || echo '{"ok":true,"result":{"rc":0}}' ;;
  'loop-do '*) echo '{"ok":true,"result":{"rc":0}}' ;;
  *) echo '{"ok":true,"result":{}}' ;;
esac
`, { mode: 0o755 });
const answer = (name: string, json: string, code = 0) => {
  fs.writeFileSync(path.join(answers, name), `${json}\n`);
  fs.writeFileSync(path.join(answers, `${name}.rc`), String(code));
};
process.env.OMAC_SERVE_BIN = bin;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'token');
delete process.env.OMAC_WORKERS;
const { loopPass } = await import('./loopPass.ts');
await import('./register.ts');
(await import('./machinePlaces.ts')).localLoadWith(async () => null);
const { put } = await import('@omac/base/put.ts');
const { domainLines } = await import('@omac/base/store.ts');
const seedDomain = (dir: string, domain: string, text: string) => put(dir, domain, text, Date.now() / 1000);
const { LOOP_COLUMNS } = await import('./loop.ts');

const ROOT = '/w/shop';
const row = (fields: Record<string, string>) => LOOP_COLUMNS.map((name) => fields[name] ?? ({ project: 'shop', root: ROOT, title: 'First', fixes: '0', since: '1000', parallel: '2', merge: '0', stopped: '0', profile: 'auto', review: 'ai', qa: 'off' } as Record<string, string>)[name] ?? '-').join('\t');
const writeLoop = (...rows: Record<string, string>[]) => seedDomain(state, 'loop', [LOOP_COLUMNS.join('\t'), ...rows.map(row)].join('\n') + '\n');
const loop = () => domainLines(state, 'loop').slice(1).map((line) => Object.fromEntries(line.split('\t').map((value, i) => [LOOP_COLUMNS[i], value])));
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf-8').trim().split('\n') : []);

beforeEach(() => {
  fs.rmSync(log, { force: true });
  fs.rmSync(answers, { recursive: true, force: true });
  fs.mkdirSync(answers);
  fs.rmSync(path.join(state, 'loop.lock'), { recursive: true, force: true });
  seedDomain(state, 'tasks', '');
});
after(() => fs.rmSync(state, { recursive: true, force: true }));

// The clean up left running by a pass let go of the task: its end is read by the next one.
const cleanEnded = async () => {
  const { db } = await import('@omac/base/state.ts');
  const { heldOf } = await import('./reserve.ts');
  await new Promise<void>((resolve) => {
    const check = () => (heldOf(db()).length ? setImmediate(check) : setImmediate(resolve));
    check();
  });
};

test('a queued row: the Core asks the bash whether it is held, starts it by its start flow and writes it working (#1379)', async () => {
  writeLoop({ number: '1', step: 'queued' });
  assert.equal(await loopPass(state, 2000), 0);
  assert.deepEqual(calls(), [`loop-do projects ${ROOT}`, `loop-do blocked ${ROOT} 1`, `issue-start ${ROOT} 1 - - - - - off - - - - -`]);
  assert.deepEqual([loop()[0].step, loop()[0].since, loop()[0].wait], ['working', '2000', '-']);
  assert.equal(fs.existsSync(path.join(state, 'loop.lock')), false);
});

test('needs you: the step, the way back and the note written by the Core, the notice asked once', async () => {
  writeLoop({ number: '1', step: 'working', path: '/w/shop/1-first', since: '1000' });
  seedDomain(state, 'tasks', 'root\tissue\tmain\tstage\tagent_status\tsince\treport\tasks\theld\tpath\thead\nroot\t1\t0\tworking\tblocked\t1500\t-\t-\t-\t/w/shop/1-first\tabc\n'.replace('root\t1', `${ROOT}\t1`));
  await loopPass(state, 2000);
  const [needs] = loop();
  assert.deepEqual([needs.step, needs.need, needs.back, needs.notified], ['needs', 'prompt', 'working/-', 'needs-prompt,summary']);
  assert.ok(calls().includes(`loop-do needs ${ROOT} 1 prompt`));
  fs.rmSync(log);
  await loopPass(state, 2010);
  assert.ok(!calls().some((call) => call.startsWith('loop-do needs')));
});

test('an action whose answer is not the contract stops its row for the pass, the others go on', async () => {
  writeLoop({ number: '2', step: 'review', path: '/w/shop/2-second' }, { number: '3', step: 'review', path: '/w/shop/3-third' });
  assert.equal(await loopPass(state, 2000), 1);
  const [broken, reviewed] = loop();
  assert.equal(broken.notified, 'review');
  assert.deepEqual([reviewed.notified, reviewed.wait], ['review', 'review']);
  assert.ok(calls().includes(`loop-do review ${ROOT} 3 /w/shop/3-third`));
});

test('loop.lock held by a live command: the pass does nothing and leaves it', async () => {
  writeLoop({ number: '1', step: 'queued' });
  fs.mkdirSync(path.join(state, 'loop.lock'));
  fs.writeFileSync(path.join(state, 'loop.lock', 'pid'), `${process.ppid}\n`);
  assert.equal(await loopPass(state, 2000), 0);
  assert.deepEqual(calls(), []);
  assert.equal(loop()[0].step, 'queued');
  assert.ok(fs.existsSync(path.join(state, 'loop.lock')));
});

test('a loop.tsv written before the last columns gets them before the pass decides', async () => {
  seedDomain(state, 'loop', `${LOOP_COLUMNS.slice(0, 16).join('\t')}\n${row({ number: '1', step: 'done', notified: 'summary' }).split('\t').slice(0, 15).join('\t')}\t-\n${row({ number: '2', step: 'needs', need: 'question' }).split('\t').slice(0, 15).join('\t')}\t-\n`);
  await loopPass(state, 2000);
  const [, second] = loop();
  assert.deepEqual([second.profile, second.review, second.qa, second.agent], ['auto', 'ai', 'off', '-']);
});

const tasks = (...rows: string[]) => seedDomain(state, 'tasks', ['root\tissue\tmain\tstage\tagent_status\tsince\treport\tasks\theld\tpr\tci\tmergeable\tupstream\thead\tpr_head\tahead\tdirty\treview\tdraft\tpath', ...rows].join('\n') + '\n');
const readyTask = `${ROOT}\t1\t0\treview\tidle\t500\t-\t-\t-\t7\tpass\tmergeable\t0\tabc\tabc\t1\t0\t-\t0\t/w/shop/1-first`;

test('a merge is the cockpit\'s merge flow run by the Core: merged, requested (6) and head moved (7) as the loop knew them', async () => {
  tasks(readyTask);
  writeLoop({ number: '1', step: 'ready', path: '/w/shop/1-first', pr: '7', merge: '1' });
  answer('pr-merge', '{"ok":true,"result":{"number":7,"merged":true}}');
  await loopPass(state, 2000);
  assert.ok(calls().includes(`pr-merge ${ROOT} 7  abc`));
  assert.ok(calls().some((call) => call.startsWith('notify OMAC PR #7 merged')));
  assert.equal(loop()[0].step, 'merged');
  writeLoop({ number: '1', step: 'ready', path: '/w/shop/1-first', pr: '7', merge: '1' });
  answer('pr-merge', '{"ok":true,"result":{"number":7,"merged":false,"requested":true}}');
  await loopPass(state, 2100);
  assert.deepEqual([loop()[0].step, loop()[0].wait, loop()[0].notified], ['ready', 'merging', 'merge-asked']);
  writeLoop({ number: '1', step: 'ready', path: '/w/shop/1-first', pr: '7', merge: '1' });
  answer('pr-merge', '{"ok":false,"error":"head moved: PR #7 is at def, not abc that was validated"}', 2);
  await loopPass(state, 2200);
  assert.equal(loop()[0].step, 'shipped');
});

test('a pull that did not happen says why for the needs-you note, a network failure is tried again', async () => {
  writeLoop({ number: '1', step: 'merged', path: '/w/shop/1-first', pr: '7', merge: '1', notified: 'recap', since: '1990' });
  answer('pull', '{"ok":false,"error":"fatal: unable to access \'https://github.com/o/r/\': Could not resolve host: github.com"}', 1);
  await loopPass(state, 2000);
  const why = path.join(state, `loop-pull-${ROOT.replace(/[^A-Za-z0-9]/g, '_')}.why`);
  assert.match(fs.readFileSync(why, 'utf-8'), /^git pull: fatal: unable to access/);
  assert.equal(loop()[0].step, 'merged');
  answer('pull', '{"ok":true,"result":{"pulled":false,"why":"uncommitted changes"}}');
  await loopPass(state, 2100);
  assert.equal(fs.readFileSync(why, 'utf-8'), 'uncommitted changes\n');
  assert.deepEqual([loop()[0].step, loop()[0].need], ['needs', 'pull']);
});

test('a clean up longer than its grace goes on in the Core: the row waits, then reads how it ended once', async (t) => {
  const { loopTiming } = await import('./loopPass.ts');
  loopTiming.graceMs = 20;
  t.after(() => (loopTiming.graceMs = 5000));
  writeLoop({ number: '1', step: 'merged', path: '/w/shop/1-first', pr: '7', merge: '1', notified: 'recap,checks' });
  fs.writeFileSync(path.join(answers, 'worktree-remove.wait'), '');
  await loopPass(state, 2000);
  assert.deepEqual([loop()[0].step, loop()[0].wait], ['merged', 'clean']);
  fs.rmSync(path.join(answers, 'worktree-remove.wait'));
  await cleanEnded();
  await loopPass(state, 2010);
  assert.equal(loop()[0].step, 'done');
  assert.equal(calls().filter((call) => call.startsWith('worktree-remove')).length, 1);
});

test('a merged task of a worker is cleaned up on that worker: the order goes to it, its answer releases the lease (#1429)', async (t) => {
  const { loopTiming } = await import('./loopPass.ts');
  const { db } = await import('@omac/base/state.ts');
  const { complete, heartbeat, leaseOf, openLease, pending } = await import('@omac/workers/workers.ts');
  loopTiming.graceMs = 20;
  process.env.OMAC_WORKERS = 'on';
  t.after(() => {
    loopTiming.graceMs = 5000;
    delete process.env.OMAC_WORKERS;
  });
  const task = `${ROOT}#4`;
  const worktree = '/remote/shop/4-fourth';
  const at = Date.now() / 1000;
  heartbeat(db(), 'ax', {}, at);
  openLease(db(), task, 'ax', at);
  db().prepare("UPDATE task_leases SET state = 'live', path = ?, branch = '4-fourth' WHERE task = ?").run(worktree, task);
  writeLoop({ number: '4', step: 'merged', path: worktree, pr: '9', merge: '1', notified: 'recap,checks' });
  await loopPass(state, 2000);
  assert.deepEqual([loop()[0].step, loop()[0].wait], ['merged', 'clean']);
  assert.ok(!calls().some((call) => call.startsWith('worktree-remove')));
  const [order] = pending(db(), 'ax');
  assert.deepEqual([order?.name, order?.args], ['worktree-remove', [worktree]]);
  assert.ok(complete(db(), order.id, 'ax', order.epoch, 0, '{"ok":true,"result":{}}', Date.now() / 1000));
  await cleanEnded();
  await loopPass(state, 2010);
  assert.equal(loop()[0].step, 'done');
  assert.equal(leaseOf(db(), task)?.state, 'released');
});

test('a start is the cockpit\'s start flow run by the Core with the row\'s choices; a refusal says why for the needs-you note', async () => {
  writeLoop({ number: '1', step: 'queued', agent: 'claude', mode: 'code', env: 'local', merge: 'auto' });
  await loopPass(state, 2000);
  assert.ok(calls().includes(`issue-start ${ROOT} 1 local claude - code - on - - - - -`), calls().join('\n'));
  assert.equal(loop()[0].step, 'working');
  writeLoop({ number: '1', step: 'queued' });
  answer('issue-start', '{"ok":false,"error":"no branch could be made"}', 2);
  await loopPass(state, 2100);
  assert.deepEqual([loop()[0].step, loop()[0].need], ['needs', 'start']);
  const file = (suffix: string) => path.join(state, `loop-checks-w-shop-1.${suffix}`);
  assert.equal(fs.readFileSync(file('start.exit'), 'utf-8'), '1\n');
  assert.match(fs.readFileSync(file('start.err'), 'utf-8'), /no branch could be made/);
});

test('a dependent row starts with the handoff the row before it left', async () => {
  writeLoop({ number: '1', step: 'done', profile: 'dependent', notified: 'summary' }, { number: '2', step: 'queued', profile: 'dependent' });
  fs.writeFileSync(path.join(state, 'loop-checks-w-shop-1.handoff.md'), 'handoff\n');
  await loopPass(state, 2000);
  assert.ok(calls().includes(`issue-start ${ROOT} 2 - - - - - off - - - - - handoff=${path.join(state, 'loop-checks-w-shop-1.handoff.md')}`), calls().join('\n'));
  fs.rmSync(path.join(state, 'loop-checks-w-shop-1.handoff.md'));
});

test('a start longer than its grace goes on in the Core: collected once it ended, then nothing', async (t) => {
  const { loopTiming } = await import('./loopPass.ts');
  loopTiming.graceMs = 20;
  t.after(() => (loopTiming.graceMs = 5000));
  writeLoop({ number: '1', step: 'queued' });
  fs.writeFileSync(path.join(answers, 'issue-start.wait'), '');
  await loopPass(state, 2000);
  assert.deepEqual([loop()[0].step, loop()[0].wait], ['working', '-']);
  fs.rmSync(path.join(answers, 'issue-start.wait'));
  await loopPass(state, 2010);
  await loopPass(state, 2020);
  assert.equal(calls().filter((call) => call.startsWith('issue-start')).length, 1);
  assert.equal(loop()[0].wait, 'start');
});

test('a start waits for its worker as long as it takes; one that worker fails needs you, with its reason (#2119)', async (t) => {
  const { db } = await import('@omac/base/state.ts');
  const { enqueue, openLease } = await import('@omac/workers/workers.ts');
  const { failedStart, noteStart, startFailed, startLeft } = await import('./workerStarts.ts');
  t.after(() => {
    for (const table of ['task_leases', 'worker_orders', 'worker_starts']) db().prepare(`DELETE FROM ${table}`).run();
  });
  const start = { task: `${ROOT}#1`, action: 'l1', worker: 'mac', verb: 'start', args: [ROOT, '1'], branch: '1-first', fresh: true, title: 'First' };
  enqueue(db(), 'l1:task-start', openLease(db(), start.task, 'mac', 2000), 'task-start', [start.task], 2000);
  noteStart(db(), start, 2000);
  startLeft(db(), start, false);
  writeLoop({ number: '1', step: 'working', since: '2000' });
  await loopPass(state, 9000);
  assert.deepEqual([loop()[0].step, loop()[0].wait], ['working', 'start']);
  startFailed(db(), { ...start, askedAt: 2000, failedAt: null, reason: '' }, 'the server answered 502', 9000);
  await loopPass(state, 9010);
  assert.deepEqual([loop()[0].step, loop()[0].need, failedStart(db(), start.task)], ['needs', 'start', null]);
  assert.equal(fs.readFileSync(path.join(state, 'loop-checks-w-shop-1.start.err'), 'utf-8'), 'the server answered 502\n');
});

test('every issue done or waiting on you: the summary said once, on the desktop, the phone and in the inbox, by the Core', async () => {
  const { db } = await import('@omac/base/state.ts');
  db().prepare('DELETE FROM inbox_messages').run();
  writeLoop({ number: '1', step: 'done', title: 'First' }, { number: '2', step: 'needs', need: 'question', title: 'Second' });
  await loopPass(state, 2000);
  assert.ok(calls().includes('notify shop Loop over: 1 merged, 1 waiting on you  done'), calls().join('\n'));
  assert.ok(calls().includes('notify --phone done shop Loop over: 1 merged, 1 waiting on you agents'));
  const posted = db().prepare('SELECT author_kind, title, body FROM inbox_messages').all() as { author_kind: string; title: string; body: string }[];
  assert.deepEqual(posted.map((one) => [one.author_kind, one.title, one.body]), [['omac', 'Loop over: 1 merged, 1 waiting on you', '#1 First: merged\n#2 Second: waiting on you']]);
  assert.deepEqual(loop().map((one) => one.notified), ['summary', 'summary']);
  fs.rmSync(log);
  await loopPass(state, 2010);
  assert.equal(db().prepare('SELECT count(*) AS n FROM inbox_messages').get()?.n, 1);
  assert.deepEqual(calls(), [`loop-do projects ${ROOT}`]);
});

test('the autopilot\'s hold globs: a case pattern crosses a /, the name globs spare tests and code files', async () => {
  const { sensitiveFiles } = await import('./loopPass.ts');
  const globs = ['*migrations/*', '*.sql', '.env*', '*/.env*', '*secret*', '*credentials*', '.github/workflows/*', 'conf/[!a]?.yml'];
  const files = ['src/app.ts', 'db/migrations/001.up', 'schema.sql', '.env.local', 'web/.env', 'config/secrets.json', 'core/secrets.ts', 'tests/fixtures/x-secrets.txt', 'aws-credentials', '.github/workflows/ci.yml', 'conf/b1.yml', 'conf/a1.yml'];
  assert.deepEqual(sensitiveFiles(files, globs), ['db/migrations/001.up', 'schema.sql', '.env.local', 'web/.env', 'config/secrets.json', 'aws-credentials', '.github/workflows/ci.yml', 'conf/b1.yml']);
});

test('the hold globs\' default is the Core\'s (#1844): OMAC_AUTOPILOT_HOLD unset holds migrations, the same the cockpit shows; set, even empty, it alone counts', async () => {
  const { holdGlobs, sensitiveFiles } = await import('./loopPass.ts');
  const { settingDefault } = await import('@omac/base/settings.ts');
  const files = ['db/migrations/002.sql', 'src/app.ts', 'deploy/prod.yml'];
  assert.deepEqual(holdGlobs({ hold: ['deploy/*'], holdDefault: true }), [...settingDefault('OMAC_AUTOPILOT_HOLD').split(' '), 'deploy/*']);
  assert.deepEqual(sensitiveFiles(files, holdGlobs({ hold: [], holdDefault: true })), ['db/migrations/002.sql', 'deploy/prod.yml']);
  assert.deepEqual(sensitiveFiles(files, holdGlobs({ hold: [], holdDefault: false })), []);
});

test('the project\'s checks run by the Core: slower than the grace the row waits, their end is read once; a process gone leaves it in a file', async (t) => {
  const { loopTiming } = await import('./loopPass.ts');
  loopTiming.graceMs = 20;
  t.after(() => (loopTiming.graceMs = 5000));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-loop-checks-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const go = path.join(root, 'go');
  const project = (checks: string[]) => answer('loop-do', JSON.stringify({ ok: true, result: { projects: [{ root, issues: '', ci: 'on', base: 'main', checks, hold: [], omac: false }], reviewTries: 2, qaDryRun: false } }));
  const file = (suffix: string) => path.join(state, `loop-checks-${`${root.replace(/^\//, '')}-1`.replace(/[/:]/g, '-')}.${suffix}`);
  project(['echo first', `while [ ! -f ${go} ]; do sleep 0.01; done; exit 3`]);
  writeLoop({ root, number: '1', step: 'merged', path: '/w/shop/1-first', pr: '7', merge: '1', notified: 'recap,checks' });
  await loopPass(state, 2000);
  assert.deepEqual([loop()[0].step, loop()[0].wait], ['merged', 'checks']);
  fs.writeFileSync(go, '');
  await new Promise<void>((resolve) => {
    const check = () => (fs.existsSync(file('rc')) ? resolve() : setImmediate(check));
    check();
  });
  assert.match(fs.readFileSync(file('log'), 'utf-8'), /^\$ echo first\nfirst\n\$ while/);
  await loopPass(state, 2010);
  assert.deepEqual([loop()[0].step, loop()[0].need], ['needs', 'checks']);
  assert.equal(fs.existsSync(file('rc')), false);
  project([]);
  writeLoop({ root, number: '1', step: 'merged', path: '/w/shop/1-first', pr: '7', merge: '1', notified: 'recap,checks' });
  fs.writeFileSync(file('rc'), '0\n');
  await loopPass(state, 2020);
  assert.notEqual(loop()[0].step, 'needs');
  assert.ok(calls().some((call) => call.startsWith('worktree-remove')), calls().join('\n'));
  writeLoop({ root, number: '1', step: 'merged', path: '/w/shop/1-first', pr: '7', merge: '1', notified: 'recap,checks' });
  fs.writeFileSync(file('rc'), '');
  await loopPass(state, 2030);
  assert.deepEqual([loop()[0].step, loop()[0].need], ['needs', 'checks'], 'an empty end (#1844) is a failure, never a success');
});

test('a check that never ends (#1844): stopped with all it started after its limit, the row needs you, the log says it timed out', async (t) => {
  const { loopTiming } = await import('./loopPass.ts');
  loopTiming.graceMs = 20;
  loopTiming.checksMs = 100;
  t.after(() => Object.assign(loopTiming, { graceMs: 5000, checksMs: 30 * 60 * 1000 }));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-loop-stuck-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pidFile = path.join(root, 'pid');
  answer('loop-do', JSON.stringify({ ok: true, result: { projects: [{ root, issues: '', ci: 'on', base: 'main', checks: [`sleep 30 & echo $! > ${pidFile}; wait`], hold: [], omac: false }], reviewTries: 2, qaDryRun: false } }));
  const file = (suffix: string) => path.join(state, `loop-checks-${`${root.replace(/^\//, '')}-1`.replace(/[/:]/g, '-')}.${suffix}`);
  writeLoop({ root, number: '1', step: 'merged', path: '/w/shop/1-first', pr: '7', merge: '1', notified: 'recap,checks' });
  await loopPass(state, 2000);
  await new Promise<void>((resolve) => {
    const check = () => (fs.existsSync(file('rc')) ? resolve() : setTimeout(check, 10));
    check();
  });
  assert.match(fs.readFileSync(file('log'), 'utf-8'), /omac: timed out after 0 s: sleep 30/);
  const sleeper = Number(fs.readFileSync(pidFile, 'utf-8'));
  const alive = () => {
    try {
      process.kill(sleeper, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let tries = 0; tries < 200 && alive(); tries++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(alive(), false);
  await loopPass(state, 2010);
  assert.deepEqual([loop()[0].step, loop()[0].need], ['needs', 'checks']);
});

test('a review slower than its grace leaves the pass: the row waits, a later pass reads that it started; each action is told as the pass\'s step (#1418)', { timeout: 5000 }, async (t) => {
  const { loopTiming } = await import('./loopPass.ts');
  loopTiming.graceMs = 20;
  t.after(() => (loopTiming.graceMs = 5000));
  writeLoop({ number: '3', step: 'review', path: '/w/shop/3-third' });
  const wait = path.join(answers, 'loop-do-review.wait');
  fs.writeFileSync(wait, '');
  const steps: string[] = [];
  assert.equal(await loopPass(state, 2000, (text) => void steps.push(text)), 0);
  assert.deepEqual(steps, ['projects', `${ROOT} #3: review`, `${ROOT}: summary`]);
  assert.deepEqual([loop()[0].step, loop()[0].wait, loop()[0].notified], ['review', 'review', '-']);
  fs.rmSync(wait);
  for (let pass = 1; pass < 200 && loop()[0].notified !== 'review'; pass++) await loopPass(state, 2000 + pass);
  assert.deepEqual([loop()[0].step, loop()[0].wait, loop()[0].notified], ['review', 'review', 'review']);
  assert.equal(calls().filter((call) => call.startsWith('loop-do review')).length, 1);
});
