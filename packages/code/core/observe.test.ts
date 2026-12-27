import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@omac/base/db.ts';
import { applyObserve, buildQueue, buildTasks, parseFacts, replayTurn, TASK_COLUMNS } from './observe.ts';
import { beginCollect, tableRows } from '@omac/base/store.ts';
import { taskEnding } from './endings.ts';
import { withLooks } from './taskLook.ts';
import { taskHolds } from './watches.ts';

const worktree = (wpath: string, head: string) => `wt\tshop\t/r\t${wpath}\t${path.basename(wpath)}\t1\t3\t0\t0\t0\t-\t-\t-\t-\t-\t-\t-\t${head}\n`;
const facts = (seq: number, ...lines: string[]) => parseFacts(`seq\t${seq}\nproject\tshop\t/r\talice\t\t\t\t\t\t\t\n${lines.join('')}`);

test('the rows written into omac.db alone, an older collection refused (#1010, #1378)', (t) => {
  const dir = tempDir('omac-observe-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  t.after(() => db.close());
  const older = beginCollect(db, 'tasks');
  const newer = beginCollect(db, 'tasks');
  assert.ok(applyObserve(db, facts(newer, worktree('/w/7-fix', 'abc'))).tasks);
  assert.ok(applyObserve(db, facts(beginCollect(db, 'tasks'), worktree('/w/7-fix', 'abc'))).tasks);
  assert.deepEqual(fs.readdirSync(dir).filter((name) => !name.startsWith('omac.db')), [], 'no file besides omac.db');
  assert.equal(applyObserve(db, facts(older, worktree('/w/7-fix', 'old'))).tasks, null, 'a collection begun before the one applied');
  assert.deepEqual(tableRows(db, 'tasks').map((row) => row.head), ['abc']);
});

test('a project git could not read keeps its tasks, marked stale, instead of losing them (#1010)', (t) => {
  const dir = tempDir('omac-observe-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  t.after(() => db.close());
  applyObserve(db, facts(beginCollect(db, 'tasks'), worktree('/w/7-fix', 'abc')));
  applyObserve(db, parseFacts(`seq\t${beginCollect(db, 'tasks')}\nincomplete\t/r\n`));
  assert.deepEqual(tableRows(db, 'tasks').map((row) => [row.path, row.stale]), [['/w/7-fix', '1']]);
});

test('the queue counts this server\'s agents against OMAC_MAX_AGENTS, not a worker\'s (#1203)', () => {
  const row = (fields: Record<string, string>) => ({ main: '0', stage: 'working', agent: 'claude', worker: '-', root: '/w/shop', project: 'shop', ...fields });
  const queue = buildQueue([row({}), row({ worker: 'mac' }), row({ stage: 'toi', agent: '-', worker: '' })], [], '3', '', new Map());
  assert.deepEqual(queue.map((line) => line.slice(2, 4)), [['2', '3'], ['2', '3']]);
});

test('an answer read at its turn\'s end stays out of Needs you when the rebuild brings the diff; a new turn brings it back (#1596)', () => {
  const read = ['agent: done', 'turn: 100', 'since: 160', 'seen: 170'];
  for (const diff of [['ahead: 0', 'dirty: 0'], ['ahead: 3', 'dirty: 1'], ['ahead: 4', 'dirty: 0']]) {
    assert.match(replayTurn([...read, ...diff].join('\n')), /^needs: -$/m);
  }
  assert.match(replayTurn(['agent: done', 'turn: 200', 'since: 260', 'seen: 170', 'ahead: 4'].join('\n')), /^needs: you \(/m);
});

test('a merged task to clean up keeps the URL of its merged PR, the open-PR columns empty (#1618)', (t) => {
  const dir = tempDir('omac-observe-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  t.after(() => db.close());
  const merged = ['41', 'Fix it', '7-fix', 'pass', '', '', 'false', 'https://github.com/o/r/pull/41', 'alice', 'false', '', '', 'abc', '', '', 'merged', 'o/r', '7-fix', '1764800000'];
  applyObserve(db, facts(beginCollect(db, 'tasks'), worktree('/w/7-fix', 'abc'), `pr\t${merged.join('\t')}\n`, 'merged\t7-fix\n', 'mergedat\t7-fix\t2026-12-04T10:00:00Z\n'));
  const [row] = tableRows(db, 'tasks');
  assert.deepEqual([row.stage, row.pr, row.pr_url, row.merged_at], ['cleanup', '-', 'https://github.com/o/r/pull/41', '2026-12-04T10:00:00Z']);
});

test("a task on the project's base merges into that base, one kept at its Start into its own (#1673)", () => {
  const rows = buildTasks(parseFacts(['project\tshop\t/r\talice\t\t\t\t\t\t\t\tpreprod',
    'wt\tshop\t/r\t/w/835-filters\t835-filters\t1\t3\t0\t0\t0\t-\t-\t-\t-\t-\t-\t-\tabc',
    'wt\tshop\t/r\t/w/836-hotfix\t836-hotfix\t1\t3\t0\t0\t0\t-\t-\tmain\t-\t-\t-\t-\tdef', ''].join('\n')));
  const of = (wpath: string) => Object.fromEntries(TASK_COLUMNS.map((column, i) => [column, rows.find((row) => row[3] === wpath)![i]]));
  assert.deepEqual([of('/w/835-filters').base, of('/w/835-filters').target], ['-', 'preprod']);
  assert.deepEqual([of('/w/836-hotfix').base, of('/w/836-hotfix').target], ['main', 'main']);
});

test('a task of a project that declares no front says so, for the detection its Front tab proposes (#1808)', () => {
  const wt = 'wt\tshop\t/r\t/w/9-ui\t9-ui\t1\t3\t0\t0\t0\t-\t-\t-\t-\t-\t-\t-\tabc';
  const env = (nofront: string) => {
    const rows = buildTasks(parseFacts([`project\tshop\t/r\talice\t\t\t\t\t\t\t\tmain\t${nofront}`, wt, ''].join('\n')));
    return rows[0]![TASK_COLUMNS.indexOf('front_env')];
  };
  assert.equal(env('1'), 'undeclared');
  assert.equal(env(''), '-');
});

test("a thread's fork of the companion (ROOT/.omac/threads/ID, #1801) never stands for the main checkout's agent", () => {
  const rows = buildTasks(parseFacts(['project\tshop\t/r\talice\t1\t\t\t\t\t\t\tmain',
    'wt\tshop\t/r\t/r\tmain\t0\t0\t0\t0\t0\t-\tmain\t-\t-\t-\t-\tabc',
    'agent\tidle\tshop\t/r\tclaude\t\tshop',
    'agent\tworking\tshop-t3fa9c\t/r/.omac/threads/3fa9c01b2d4e\tclaude\t\tshop-t3fa9c', ''].join('\n')));
  const row = Object.fromEntries(TASK_COLUMNS.map((column, i) => [column, rows.find((one) => one[3] === '/r')![i]]));
  assert.deepEqual([row.agent, row.agent_status], ['shop', 'idle']);
});

test('a task a worker starts shows starting until its first relayed status, start-stalled past the start delay, never waiting on you (#1935)', () => {
  const now = 1766300000;
  const wt = 'wt\tshop\t/r\t/m/7-fix\t7-fix\t1\t3\t0\t0\t0\t-\tremote\t-\t-\t-\t-\t-\tabc';
  const remote = (lease: string, session: string, since: number) =>
    ['remote', '/m/7-fix', '/r', '7-fix', '7', 'mac', '1', lease, session, ...Array(13).fill('-'), String(since)].join('\t');
  const row = (lines: string[]) => {
    const rows = buildTasks(parseFacts(['project\tshop\t/r\talice\t\t\t\t\t\t\t\tmain', wt, ...lines, ''].join('\n')), now);
    const of = Object.fromEntries(TASK_COLUMNS.map((column, i) => [column, rows[0]![i]]));
    return [of.stage, of.attention, of.held.replace(/:.*/, ':')];
  };
  const cases: [string, string[], string[]][] = [
    ['lease live, no status relayed yet', [remote('live', 'shop-7', now - 20)], ['working', '-', 'starting']],
    ['lease waiting, no session yet', [remote('waiting', '-', now - 5)], ['working', '-', 'starting']],
    ['its agent works', [remote('live', 'shop-7', now - 20), 'agent\tworking\tshop-7\t/m/7-fix\tclaude\t\tshop-7'], ['working', '-', '-']],
    ['its agent is done: on you as any finished task not pushed yet', [remote('live', 'shop-7', now - 20), 'agent\tdone\tshop-7\t/m/7-fix\tclaude\t\tshop-7'], ['toi', 'question', '-']],
    ['no status past the start delay', [remote('live', 'shop-7', now - 400)], ['toi', 'setup', 'start-stalled:']],
    ['its agent stopped after a turn heard (no since)', [remote('live', 'shop-7', 0).replace(/\t0$/, '\t-')], ['toi', 'question', '-']],
    ['its agent died in its turn (#1964)', [remote('live', 'shop-7', 0).replace(/\t0$/, '\t-\tdied')], ['toi', 'question', 'agent-gone']],
    ['its agent died, then runs again', [remote('live', 'shop-7', 0).replace(/\t0$/, '\t-\tdied'), 'agent\tworking\tshop-7\t/m/7-fix\tclaude\t\tshop-7'], ['working', '-', '-']],
  ];
  for (const [name, lines, expected] of cases) assert.deepEqual(row(lines), expected, name);
});

test('a start under way is no failure: no end and no failed watch until it stalls, its environment fails or its agent stops (#1944)', () => {
  const now = 1766300000;
  const wt = 'wt\tshop\t/r\t/m/7-fix\t7-fix\t1\t0\t0\t0\t0\t-\tremote\t-\t-\t-\t-\t-\tabc';
  const remote = (lease: string, session: string, since: string, stack = '-') =>
    ['remote', '/m/7-fix', '/r', '7-fix', '7', 'mac', '1', lease, session, ...Array(9).fill('-'), stack, '-', '-', '-', since].join('\t');
  const here = 'wt\tshop\t/r\t/w/8-fix\t8-fix\t0\t0\t0\t0\t0\t-\t-\t-\t-\t-\t-\t-\tabc';
  const local = (held: string, agent = '') => [here, `held\t/w/8-fix\t${held}`, ...(agent ? [`agent\t${agent}\tshop-8\t/w/8-fix\tclaude\t\tshop-8`] : [])].join('\n');
  const ago = (seconds: number) => String(now - seconds);
  const said = (line: string) => {
    const rows = buildTasks(parseFacts(['project\tshop\t/r\talice\t\t\t\t\t\t\t\tmain', line.startsWith('wt') ? line : `${wt}\n${line}`, ''].join('\n')), now);
    const looked = withLooks(rows.map((row) => Object.fromEntries(TASK_COLUMNS.map((column, i) => [column, row[i]!]))), { loop: [], busy: new Set(), now })[0]!;
    const ending = taskEnding(looked);
    return [ending && `${ending.kind}/${ending.cause}: ${ending.reason.replace(/[:,].*/, '')}`, taskHolds('failed', looked)];
  };
  const cases: [string, string, [string | null, boolean]][] = [
    ['slow start, lease waiting', remote('waiting', '-', ago(20)), [null, false]],
    ['slow start, lease live, just under the start delay', remote('live', 'shop-7', ago(299)), [null, false]],
    ['its environment coming up on the worker', remote('live', '-', ago(20), 'stack:the environment is coming up'), [null, false]],
    ['a start on the server (#1946): its session open, its agent not read yet', local('starting'), [null, false]],
    ['a start on the server: its agent just wrote its first status, not read yet', local('started'), [null, false]],
    ['a start on the server: its agent read, no turn begun', local('starting', 'idle'), [null, false]],
    ['a start on the server: its agent works', local('starting', 'working'), [null, false]],
    ['a start on the server held until its environment is up', local('stack:its database'), [null, false]],
    ['start really failed: no status past the start delay', remote('live', 'shop-7', ago(301)), ['blocked/question: The agent did not start', true]],
    ['start really failed on the server: its agent exited as it started', local('start-stalled:its agent exited'), ['blocked/question: The agent did not start', true]],
    ['start really failed: its environment did not come up', remote('live', '-', ago(20), 'stack-failed:the front is dead'), ['blocked/question: Not on GitHub yet', true]],
    ['its agent stopped after it worked', remote('live', 'shop-7', '-'), ['blocked/question: Not on GitHub yet', true]],
    ['its agent died in its turn: a failure to relaunch, not a question (#1964)', remote('live', 'shop-7', '-\tdied'), ['failed/stopped: its agent stopped in the middle of its turn', true]],
  ];
  for (const [name, line, expected] of cases) assert.deepEqual(said(line), expected, name);
});
