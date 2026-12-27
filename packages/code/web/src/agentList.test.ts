import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Routine } from '@omac/cockpit/web/routines.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { type AgentLook, agentList, aliveSince, aliveSpan, lastSaid, lastSteps, projectGroups, projectRows, towerAlive, towerCounts, towerDone, towerGroups, towerLeft, towerLoops, towerParked, withoutRestingRoutines } from './agentList.ts';

const task = (path: string, fields: Partial<Task> = {}): Task => ({ path, root: '/shop', project: 'shop', stage: 'working', title: path.slice(1), since: '100', ...fields });
const routine = (fields: Partial<Routine>): Routine => ({ id: 1, name: 'SEO watch', root: '/atelier', promptFile: '', prompt: '', agent: '', model: '', cron: '0 8 * * 1-5', active: true, nextAt: null, runs: [], ...fields });

// The look the cockpit gives (taskState over the Core's look): here a task waits on you on stage toi unless the Core
// says it does not (waits_on_you ''), works on stage working, else is available. At rest is the Core's idle.
const look = (one: Task): AgentLook => {
  const waits = one.stage === 'toi' && one.waits_on_you !== '';
  return {
    bot: waits ? 'waiting' : one.stage === 'working' ? 'working' : 'available',
    waits, kind: waits ? one.wait || 'question' : '', status: one.stage === 'working' ? 'Working' : 'Done',
  };
};
const projects = [{ root: '/shop', project: 'shop' }, { root: '/omac', project: 'omac' }, { root: '/atelier', project: 'Atelier' }];
const list = (tasks: Task[], routines: Routine[] = [], now = 1000) => agentList({ tasks, routines, projects, look, now });

test('what waits on you comes first, the oldest wait first, with its question as its line, and leaves its project', () => {
  const { mine, recent } = list([
    task('/omac-1412', { root: '/omac', project: 'omac', stage: 'toi', asks: 'Title or branch first?', since: '300', issue: '1412' }),
    task('/omac-1400', { root: '/omac', project: 'omac', stage: 'toi', since: '200', wait: 'plan' }),
    task('/omac-1398', { root: '/omac', project: 'omac', stage: 'review', since: '50' }),
  ]);
  assert.deepEqual(mine.map((row) => [row.key, row.asks, row.line, row.wait]), [['/omac-1400', false, 'Done', 'plan'], ['/omac-1412', true, 'Title or branch first?', 'question']]);
  assert.deepEqual(recent.map((row) => [row.project, row.key]), [['omac', '/omac-1398']]);
});

test('a session that does not know its project yet is not listed, and one waiting on you gets its project from its root', () => {
  const { mine } = list([
    task('/starting', { root: '', project: '', stage: 'toi', wait: 'idle' }),
    task('/omac-1500', { root: '/omac', project: '', stage: 'toi', since: '200' }),
  ]);
  assert.deepEqual(mine.map((row) => [row.key, row.project]), [['/omac-1500', 'omac']]);
});

test('every other agent of every project in one list, what runs first then the most recent, each with its project', () => {
  const { recent } = list([
    task('/shop-free', { mode: 'free', since: '400' }),
    task('/shop-12', { issue: '12', mode: 'code', since: '300' }),
    task('/shop', { orchestrator: '1', companion: '1', stage: 'main', since: '100' }),
    task('/pilot', { since: '200' }),
    task('/gone', { stage: 'cleanup' }),
  ], [routine({ root: '/shop', runs: [{ id: 1, routineId: 1, trigger: 'cron', startedAt: 500, endedAt: 520, status: 'ok', reason: 'Report in the inbox', durationMs: 1, inputTokens: null, outputTokens: null, costUsd: null, messageId: 3 }] }), routine({ id: 2 })]);
  assert.deepEqual(recent.map((row) => [row.kind, row.key, row.project]), [
    ['free', '/shop-free', 'shop'], ['task', '/shop-12', 'shop'], ['task', '/pilot', 'shop'],
    ['routine', 'routine-1', 'shop'], ['companion', '/shop', 'shop'], ['routine', 'routine-2', 'Atelier'],
  ]);
  const routineRow = recent[3];
  assert.deepEqual([routineRow.role, routineRow.at, routineRow.line, routineRow.state], ['routines.when.weekdays · 8:00', 520, 'Report in the inbox', 'available']);
  assert.equal(recent[5].state, 'available');
});

test('an agent goes to the idle ones as the Core says it, a routine once paused', () => {
  const day = 24 * 3600;
  const { recent, idle } = list([
    task('/run', { since: '10' }), task('/done', { stage: 'review', since: String(day) }),
    task('/old', { stage: 'review', since: '50', idle: '1' }), task('/shop', { orchestrator: '1', companion: '1', stage: 'main', since: String(day) }),
  ], [routine({ active: false })], day + 100);
  assert.deepEqual(recent.map((row) => row.key), ['/run', '/done', '/shop']);
  assert.deepEqual(idle.map((row) => row.key), ['/old', 'routine-1']);
});

test("a companion's line is the last thing it said, unless it asks; a task keeps its status", () => {
  const said = lastSaid([
    { role: 'user', text: 'Where is the audit?' },
    { role: 'agent', text: '\n**Reads** the reports of the audit…\nThen the summary.' },
    { role: 'agent', text: 'ls', shell: true },
    { role: 'tool', text: 'Read report.md' },
  ]);
  assert.equal(said, 'Reads the reports of the audit…');
  assert.equal(lastSaid([{ role: 'user', text: 'Hi' }]), '');
  const tasks = [task('/shop', { orchestrator: '1', companion: '1', stage: 'main' }), task('/shop-12', { issue: '12' }), task('/omac', { root: '/omac', project: 'omac', orchestrator: '1', companion: '1', stage: 'toi', asks: 'Merge it?' })];
  const { mine, recent } = agentList({ tasks, routines: [], projects, look, now: 1000, said: { '/shop': said, '/shop-12': 'Not shown', '/omac': 'Not shown' } });
  assert.deepEqual(recent.map((row) => [row.key, row.line]), [['/shop-12', 'Working'], ['/shop', 'Reads the reports of the audit…']]);
  assert.deepEqual(mine.map((row) => [row.key, row.line]), [['/omac', 'Merge it?']]);
  assert.equal(list([task('/shop', { orchestrator: '1', companion: '1', stage: 'main' })]).recent[0].line, 'Done');
});

test("a companion that only ended its turn is available, not waiting on you, in its project and the navigation's count; one that asks waits", () => {
  const all = list([
    task('/shop', { orchestrator: '1', companion: '1', stage: 'toi', wait: 'finished', since: '900', waits_on_you: '' }),
    task('/omac', { root: '/omac', project: 'omac', orchestrator: '1', companion: '1', stage: 'toi', wait: 'question', since: '500' }),
  ]);
  assert.deepEqual(all.mine.map((row) => row.key), ['/omac']);
  assert.equal([...all.recent, ...all.idle].find((row) => row.key === '/shop')?.state, 'available');
  const groups = projectGroups(list([
    task('/shop', { orchestrator: '1', companion: '1', stage: 'toi', wait: 'finished', since: '900', waits_on_you: '' }),
    task('/omac', { root: '/omac', project: 'omac', orchestrator: '1', companion: '1', stage: 'toi', wait: 'question', since: '500' }),
  ]));
  assert.deepEqual(groups.map((group) => [group.project, group.waiting]).sort(), [['omac', 1], ['shop', 0]]);
});

test('by project: the companion apart, what waits first, projects waiting on you then working then the most recent, idle ones inactive', () => {
  const groups = projectGroups(list([
    task('/shop', { orchestrator: '1', companion: '1', stage: 'main', since: '900', idle: '1' }),
    task('/shop-12', { issue: '12', stage: 'working', since: '800' }),
    task('/omac', { root: '/omac', project: 'omac', orchestrator: '1', companion: '1', stage: 'main', since: '500', idle: '1' }),
    task('/omac-7', { root: '/omac', project: 'omac', issue: '7', stage: 'toi', wait: 'merge', since: '400' }),
    task('/omac-8', { root: '/omac', project: 'omac', issue: '8', stage: 'review', since: '450', idle: '1' }),
    task('/atelier', { root: '/atelier', project: 'Atelier', orchestrator: '1', companion: '1', stage: 'main', since: '1', idle: '1' }),
  ], [], 200000));
  assert.deepEqual(groups.map((group) => [group.project, group.companion?.key, group.rows.map((row) => row.key), group.waiting, group.working, group.active]), [
    ['omac', '/omac', ['/omac-7', '/omac-8'], 1, false, true],
    ['shop', '/shop', ['/shop-12'], 0, true, true],
    ['Atelier', '/atelier', [], 0, false, false],
  ]);
});

test("a repo of a project folder is grouped under its folder's project, with its companion", () => {
  const groups = projectGroups(agentList({
    tasks: [
      task('/lbe', { root: '/lbe', project: 'La Boutique Éphémère', orchestrator: '1', companion: '1', stage: 'main', since: '900' }),
      task('/lbe-749', { root: '/lbe/dev/site', project: 'La Boutique Éphémère', issue: '749', stage: 'working', since: '800' }),
    ],
    routines: [], projects, owners: { '/lbe/dev/site': '/lbe' }, look, now: 1000,
  }));
  assert.deepEqual(groups.map((group) => [group.root, group.companion?.key, group.rows.map((row) => row.key)]), [['/lbe', '/lbe', ['/lbe-749']]]);
});

test('a routine at rest leaves the list for its companion context; one that runs, or of a project without a companion, stays', () => {
  const run = (status: 'running' | 'ok') => [{ id: 1, routineId: 1, trigger: 'cron', startedAt: 500, endedAt: status === 'ok' ? 520 : null, status, reason: '', durationMs: null, inputTokens: null, outputTokens: null, costUsd: null, messageId: null }];
  const all = list([task('/shop', { orchestrator: '1', companion: '1', stage: 'main', since: '100' }), task('/shop-12', { issue: '12', since: '300' })], [
    routine({ id: 1, root: '/shop', name: 'Evening', cron: '0 18 * * *', runs: run('ok') }),
    routine({ id: 2, root: '/shop', name: 'Morning', cron: '0 8 * * *', runs: run('running') }),
    routine({ id: 3, root: '/atelier' }),
  ]);
  const kept = withoutRestingRoutines(all);
  assert.deepEqual([...kept.mine, ...kept.recent, ...kept.idle].map((row) => row.key).sort(), ['/shop', '/shop-12', 'routine-2', 'routine-3']);
  const { routines, sessions } = projectRows(all, '/shop');
  assert.deepEqual([routines.map((row) => row.key), sessions.map((row) => row.key)], [['routine-2', 'routine-1'], ['/shop-12']]);
});

test("a project of the workspace without an agent at work is listed at rest, so that a new workspace shows its projects", () => {
  const groups = projectGroups(list([task('/shop', { orchestrator: '1', companion: '1', stage: 'main', since: '900' })]), [{ root: '/shop', project: 'shop' }, { root: '/assistant', project: 'Assistant' }]);
  assert.deepEqual(groups.map((group) => [group.project, group.companion?.key, group.rows.length, group.active]), [['shop', '/shop', 0, true], ['Assistant', undefined, 0, false]]);
});

test('the control tower lists the agents alive by state: what waits on you first, then what works; no companion, no routine at rest, no task merged (#1759)', () => {
  const agents = list([
    task('/shop', { stage: 'main', companion: '1' }),
    task('/omac-1751', { root: '/omac', project: 'omac', stage: 'toi', wait: 'plan', since: '400', issue: '1751' }),
    task('/shop-749', { stage: 'toi', wait: 'merge', since: '300', issue: '749' }),
    task('/omac-1745', { root: '/omac', project: 'omac', stage: 'working', since: '900', issue: '1745' }),
    task('/omac-1740', { root: '/omac', project: 'omac', stage: 'working', since: '950', issue: '1740', merged_at: '2026-12-09T16:31:00Z' }),
    task('/shop-free', { stage: 'working', mode: 'free', since: '800' }),
  ], [routine({ runs: [] }), routine({ id: 2, name: 'Triage', runs: [{ id: 1, status: 'running', startedAt: 990, endedAt: null, reason: '', messageId: null } as unknown as Routine['runs'][number]] })]);
  const rows = towerAlive(agents);
  const groups = towerGroups(rows, 'state', () => 'VPS');
  assert.deepEqual(groups.map((group) => [group.id, group.rows.map((row) => row.key)]), [
    ['wait', ['/shop-749', '/omac-1751']],
    ['work', ['routine-2', '/omac-1745', '/shop-free']],
  ]);
  assert.deepEqual(towerAlive(agents, '/omac').map((row) => row.key), ['/omac-1751', '/omac-1745'], 'one project');
  assert.deepEqual(towerGroups([], 'state', () => 'VPS'), [], 'no group without a row');
});

test('by machine, one group per machine in the order its first agent comes by state, each keeping that order', () => {
  const agents = list([
    task('/a', { stage: 'working', since: '900', worker: 'ax-perso' }),
    task('/b', { stage: 'toi', since: '300', worker: 'ax-perso' }),
    task('/c', { stage: 'working', since: '800' }),
    task('/d', { stage: 'toi', since: '200' }),
  ]);
  const machine = (row: { task?: Task }) => row.task?.worker || 'VPS';
  assert.deepEqual(towerGroups(towerAlive(agents), 'machine', machine).map((group) => [group.id, group.rows.map((row) => row.key)]), [
    ['machine:VPS', ['/d', '/c']],
    ['machine:ax-perso', ['/b', '/a']],
  ]);
});

test('the panel counts the agents alive by state, machine and project; a machine omac knows without an agent comes last, offline said so', () => {
  const rows = towerAlive(list([
    task('/omac-1', { root: '/omac', project: 'OMA suite', stage: 'working', since: '900', worker: 'tour' }),
    task('/omac-2', { root: '/omac', project: 'OMA suite', stage: 'toi', since: '300', worker: 'tour' }),
    task('/shop-1', { root: '/shop', project: 'Shop', stage: 'working', since: '800' }),
  ]));
  const counts = towerCounts(rows, (row) => row.task?.worker || 'VPS', [{ name: 'VPS', online: true }, { name: 'mac', online: false }, { name: 'spare', online: true }]);
  assert.deepEqual([counts.wait, counts.work], [1, 2]);
  assert.deepEqual(counts.machines.map((one) => [one.name, one.count, one.online]), [['tour', 2, true], ['VPS', 1, true], ['spare', 0, true], ['mac', 0, false]]);
  assert.deepEqual(counts.projects.map((one) => [one.root, one.count]), [['/omac', 2], ['/shop', 1]]);
});

test('how long an agent is alive: since its first start, said as 3 s, 48 min, 1 h 05, 2 j', () => {
  const [row] = towerAlive(list([task('/a', { stage: 'working', since: '900', started_at: '1970-01-01T00:05:00Z' })]));
  assert.equal(aliveSince(row), 300);
  const [restless] = towerAlive(list([task('/b', { stage: 'working', since: '900', started_at: '-' })]));
  assert.equal(aliveSince(restless), 900, 'its status when its start is unknown');
  assert.deepEqual(aliveSpan(3), { unit: 's', n: 3, m: '' });
  assert.deepEqual(aliveSpan(48 * 60 + 10), { unit: 'min', n: 48, m: '' });
  assert.deepEqual(aliveSpan(3600 + 5 * 60), { unit: 'h', n: 1, m: '05' });
  assert.deepEqual(aliveSpan(2 * 86400 + 7200), { unit: 'd', n: 2, m: '' });
});

test('finished in the last 24 hours: the PRs merged, from the tasks still listed and the recaps kept, each issue once, the most recent first', () => {
  const now = Date.parse('2026-12-09T20:00:00Z') / 1000;
  const recap = (number: number, ts: number, outcome = 'merged') => ({ root: '/omac', number, project: 'omac', pr: String(number + 7), ts, recap: { outcome, issue: { title: `Issue ${number}` } } });
  // Merged three days ago, cleaned up now (#2046): it did not finish today.
  const old = recap(1690, now - 60);
  const done = towerDone({
    now,
    tasks: [
      task('/omac-1740', { root: '/omac', project: 'omac', issue: '1740', title: 'Reminders', pr: '1747', merged_at: '2026-12-09T16:31:00Z' }),
      task('/omac-1745', { root: '/omac', project: 'omac', issue: '1745', stage: 'working' }),
    ],
    recaps: [recap(1740, now - 100), recap(1733, now - 5 * 3600), recap(1700, now - 25 * 3600), recap(1720, now - 3600, 'closed'), { ...old, recap: { ...old.recap, mergedAt: now - 3 * 86400 } }],
  });
  assert.deepEqual(done.map((one) => [one.number, one.title, one.pr]), [['1740', 'Reminders', '1747'], ['1733', 'Issue 1733', '1740']]);
  assert.deepEqual(towerDone({ now, tasks: [], recaps: [recap(1733, now - 60)], project: '/shop' }), [], 'another project');
});

test("what an agent does: its last tools with their target and result, and what it said", () => {
  const steps = lastSteps([
    { id: 1, role: 'user', text: 'Go' },
    { id: 2, role: 'tool', text: 'Read', detail: 'triage.ts', status: 'ok' },
    { id: 3, role: 'tool', text: 'Bash', detail: 'npm test', status: 'failed' },
    { id: 4, role: 'agent', text: '**Plan** ready' },
    { id: 5, role: 'tool', text: 'Write', detail: 'PLAN.md' },
  ], 3);
  assert.deepEqual(steps, [
    { key: '3', kind: 'tool', tool: 'Bash', target: 'npm test', result: 'failed' },
    { key: '4', kind: 'say', text: 'Plan ready' },
    { key: '5', kind: 'tool', tool: 'Write', target: 'PLAN.md', result: '' },
  ]);
});

test('a task set aside is with the ones set aside, never at work, however recent (#2045)', () => {
  const agents = list([
    task('/run', { since: '900' }), task('/aside', { stage: 'parked', since: '990' }),
    task('/old', { stage: 'parked', since: '10', idle: '1' }), task('/omac-3', { root: '/omac', project: 'omac', stage: 'parked', since: '500' }),
  ]);
  assert.deepEqual(towerAlive(agents).map((row) => row.key), ['/run']);
  assert.deepEqual(towerParked(agents).map((row) => row.key), ['/aside', '/omac-3', '/old'], 'the last set aside first');
  assert.deepEqual(towerParked(agents, '/omac').map((row) => row.key), ['/omac-3']);
});

test('a finished task whose worktree stays is still listed once out of the last 24 hours, or closed without a merge (#2045)', () => {
  const day = 24 * 3600;
  const now = 10 * day;
  const iso = (at: number) => new Date(at * 1000).toISOString();
  const tasks = [
    task('/fresh', { stage: 'cleanup', issue: '1', merged_at: iso(now - 60) }),
    task('/kept', { stage: 'cleanup', issue: '2', pr: '20', merged_at: iso(now - 3 * day), since: String(now - 3 * day) }),
    task('/closed', { stage: 'cleanup', issue: '3', pr: '30', merged_at: '-', since: String(now - 60) }),
    task('/run', { issue: '4' }),
    task('/shop', { companion: '1', stage: 'cleanup' }),
  ];
  assert.deepEqual(towerDone({ tasks, recaps: [], now }).map((one) => [one.key, one.path]), [['/shop#1', '/fresh']], 'its page still opens');
  assert.deepEqual(towerLeft({ tasks, now }).map((one) => [one.path, one.pr, one.merged]), [['/closed', '30', false], ['/kept', '20', true]]);
  assert.deepEqual(towerLeft({ tasks, now, project: '/omac' }), []);
});

test('a loop is one line per project: how far it is, whether it runs, whether it needs you (#2045)', () => {
  const row = (root: string, number: string, step: string, more: Record<string, string> = {}) => ({ root, project: root.slice(1), number, step, name: 'Checkout', stopped: '0', ...more });
  const loops = towerLoops([
    row('/shop', '1', 'done'), row('/shop', '2', 'working'), row('/shop', '3', 'queued'),
    row('/omac', '7', 'done', { name: '-' }), row('/omac', '8', 'needs', { name: '-' }),
    row('/wiki', '4', 'done'), row('/atelier', '5', 'queued', { stopped: '1' }),
  ]);
  assert.deepEqual(loops.map((one) => [one.root, one.name, one.done, one.rows.length, one.active, one.waits]), [
    ['/omac', 'omac', 1, 2, true, true], ['/shop', 'Checkout', 1, 3, true, false],
    ['/wiki', 'Checkout', 1, 1, false, false], ['/atelier', 'Checkout', 0, 1, false, false],
  ], 'what needs you first, then what runs');
  assert.deepEqual(towerLoops([]), []);
});
