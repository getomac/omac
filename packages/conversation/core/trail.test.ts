import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { activityOf, type Activity } from './activity.ts';
import { TranscriptReader } from './conversation/transcript.ts';
import { approvedPlan, declaredSteps, runningCommand, sameStep, stepCount, stepTitle, trailOf, type Inputs } from './trail.ts';

const FIXTURES = new URL('../../../tests/fixtures/transcript/', import.meta.url).pathname;
const folders: string[] = [];
after(() => folders.forEach((folder) => fs.rmSync(folder, { recursive: true, force: true })));

async function messagesOf(name: string) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-'));
  folders.push(folder);
  const file = path.join(folder, 'session.jsonl');
  fs.copyFileSync(path.join(FIXTURES, name), file);
  const { data } = await new TranscriptReader(file, name.split('.').at(-2)!, '/work/project').read();
  return data.messages;
}

const git = { commits: [], files: [], previews: [], dirty: [] };
const activityFor = (messages: Inputs['messages'], extra: Partial<Parameters<typeof activityOf>[0]['git']> = {}, task: Record<string, string> = {}): Activity =>
  activityOf({ messages, git: { ...git, ...extra }, task, testRun: null, projectTest: '' });
const trailFor = (messages: Inputs['messages'], over: Partial<Inputs> = {}, git2 = {}) =>
  trailOf({ messages, activity: activityFor(messages, git2, over.task as Record<string, string>), task: {}, undelivered: null, need: '', ...over });

const list = (id: string, time: number, ...todos: [string, string, string?][]) =>
  ({ id, role: 'tool', text: 'TodoWrite', detail: '', time, todos: todos.map(([text, status, short]) => ({ text, status, ...(short ? { short } : {}) })) });
const edit = (id: string, time: number, file: string) => ({ id, role: 'tool', text: 'Edit', detail: file, time });
const shell = (id: string, time: number, command: string, failed = false) => ({ id, role: 'tool', text: 'Bash', detail: command, time, failed });

test('a step shows its short form when it has one, else the long one, on a line cut on a word', () => {
  assert.equal(stepTitle({ text: 'Extract the badge of the home issue', short: 'Extracting the badge' }), 'Extracting the badge');
  assert.equal(stepTitle({ text: 'Wire the proposals' }), 'Wire the proposals');
  const long = 'Extract the home issue badge in a shared module with startInHome and the store';
  const cut = stepTitle({ text: long });
  assert.ok(cut.endsWith('…') && cut.length <= 48);
  assert.ok(long.startsWith(cut.slice(0, -1)) && long[cut.length - 1] === ' ');
});

test('declared steps follow the last list, with when each began and ended', () => {
  const steps = declaredSteps([
    list('a', 100, ['Read', 'in_progress', 'Reading'], ['Write', 'pending']),
    list('b', 160, ['Read', 'completed'], ['Write', 'in_progress']),
  ]);
  assert.deepEqual(steps.map((step) => [step.text, step.short ?? null, step.status, step.started, step.ended, step.message]),
    [['Read', 'Reading', 'completed', 100, 160, 'a'], ['Write', null, 'in_progress', 160, null, 'b']]);
});

test('a fact between two steps hangs under the last step begun, and one before any under the first', () => {
  const messages = [
    edit('e0', 50, 'early.ts'),
    list('a', 100, ['One', 'in_progress'], ['Two', 'pending']),
    list('b', 200, ['One', 'completed'], ['Two', 'pending']),
    shell('t1', 230, 'npm test'),
    list('c', 300, ['One', 'completed'], ['Two', 'in_progress']),
    edit('e1', 320, 'src/two.ts'),
  ];
  const trail = trailFor(messages, {}, { files: [{ path: 'src/two.ts', added: 4, removed: 1 }] });
  const kinds = trail.steps.map((step) => step.facts.map((fact) => fact.kind === 'edit' ? `edit:${fact.file}` : fact.kind));
  assert.deepEqual(kinds, [['edit:early.ts', 'tests'], ['edit:src/two.ts']]);
  const two = trail.steps[1].facts[0];
  assert.deepEqual(two.kind === 'edit' && [two.added, two.removed], [4, 1]);
});

test('a list rewritten along the way keeps the facts of a step it dropped under the step that was current', () => {
  const messages = [
    list('a', 100, ['Old plan', 'in_progress'], ['Other', 'pending']),
    edit('e1', 150, 'a.ts'),
    list('b', 200, ['New one', 'in_progress'], ['New two', 'pending']),
    edit('e2', 250, 'b.ts'),
  ];
  const trail = trailFor(messages);
  assert.deepEqual(trail.steps.map((step) => step.text), ['New one', 'New two']);
  assert.deepEqual(trail.steps[0].facts.map((fact) => fact.kind === 'edit' && fact.file), ['a.ts', 'b.ts']);
  assert.deepEqual(trail.steps.map((step) => step.status), ['now', 'todo']);
});

test('a question waiting makes the current step wait and hangs under it', () => {
  const messages = [list('a', 100, ['One', 'in_progress']), { id: 'q', role: 'tool', text: 'AskUserQuestion', detail: '', time: 120, question: 'Which one?', options: ['A'], answered: false }];
  const trail = trailFor(messages);
  assert.equal(trail.steps[0].status, 'wait');
  assert.deepEqual(trail.steps[0].facts, [{ kind: 'question', text: 'Which one?' }]);
});

test('without a work list the steps are deduced from the actions, Claude transcript', async () => {
  const messages = (await messagesOf('activity-tests.claude.jsonl')).filter((message) => !message.todos);
  const trail = trailFor(messages);
  assert.equal(trail.derived, true);
  assert.ok(trail.steps.length > 0);
  assert.ok(trail.steps.every((step) => step.derived && step.text === undefined));
  assert.ok(trail.steps.some((step) => step.derived?.kind === 'tests'));
  assert.ok(trail.steps.some((step) => step.facts.some((fact) => fact.kind === 'tests')));
});

test('deduced steps merge neighbours of one kind, count them, leave out what was read before, and never pass eight', () => {
  const reads = [1, 2, 3, 4].map((n) => ({ id: `r${n}`, role: 'tool', text: 'Read', detail: `f${n}.ts`, time: n * 10 }));
  const messages = [...reads, edit('e', 50, 'x.ts'), shell('t', 60, 'npm test'), shell('c', 70, 'git commit -m x')];
  const trail = trailFor(messages);
  assert.deepEqual(trail.steps.map((step) => [step.derived?.kind, step.derived?.count]), [['edit', 1], ['tests', 1], ['commit', 1]]);
  const between = [edit('e1', 10, 'x.ts'), { ...reads[0], time: 20 }, edit('e2', 30, 'y.ts')];
  assert.deepEqual(trailFor(between).steps.map((step) => [step.derived?.kind, step.derived?.count]), [['edit', 2]]);
  const many = Array.from({ length: 30 }, (_, n) => (n % 2 ? edit(`e${n}`, n, `f${n}.ts`) : shell(`t${n}`, n, 'npm test')));
  assert.equal(trailFor(many).steps.length, 8);
});

test('reading and looking around are one step, « explore », shown only while the agent is at it', () => {
  const start = [{ id: 'r', role: 'tool', text: 'Read', detail: 'a.ts', time: 10 }, { id: 'w', role: 'tool', text: 'WebSearch', detail: 'x', time: 20 }, shell('l', 30, 'ls')];
  const kinds = (messages: Parameters<typeof trailFor>[0], working = true) => trailFor(messages, { working }).steps.map((step) => [step.derived?.kind, step.status, step.started]);
  assert.deepEqual(kinds(start), [['explore', 'now', 10]]);
  assert.deepEqual(kinds([...start, edit('e', 40, 'a.ts')]), [['edit', 'now', 40]]);
  assert.deepEqual(kinds([...start, edit('e', 40, 'a.ts'), { ...start[0], time: 50 }]), [['edit', 'done', 40], ['explore', 'now', 50]]);
  assert.deepEqual(kinds(start, false), []);
});

test('the step the agent works on is the last deduced one while it works, none once it stopped', () => {
  const messages = [edit('e', 10, 'x.ts')];
  assert.deepEqual(trailFor(messages, { working: true }).steps.map((step) => step.status), ['now']);
  assert.deepEqual(trailFor(messages, { working: false }).steps.map((step) => step.status), ['done']);
});

const delivery = (task: Record<string, string>, over: Partial<Inputs> = {}) => trailFor([], { task, ...over }).delivery;

test('the delivery is todo while the agent works and nothing is shipped', () => {
  assert.equal(delivery({ stage: 'working' }).state, 'todo');
});

test('the delivery is active once a PR exists, with its CI, and done after cleanup', () => {
  const active = delivery({ stage: 'ci', pr: '12', ci: 'pending', checks: '2/4', upstream: '0' });
  assert.deepEqual([active.state, active.pr, active.pushed, active.ci], ['active', '12', true, { state: 'pending', checks: '2/4' }]);
  assert.equal(delivery({ stage: 'cleanup', pr: '12' }).state, 'done');
});

test('the delivery waits for a decision: merge, sensitive files, a question, a permission', () => {
  assert.deepEqual([delivery({ stage: 'merge', pr: '3' }).state, delivery({ stage: 'merge', pr: '3' }).wait], ['wait', 'merge']);
  assert.equal(delivery({ stage: 'review', pr: '3' }, { need: 'sensitive' }).wait, 'sensitive');
  assert.equal(delivery({ stage: 'toi', agent_status: 'blocked' }).wait, 'question');
  assert.equal(delivery({ stage: 'toi', agent_status: 'blocked', attention: 'permission' }).wait, 'permission');
});

test('a delivery omac could not make is failed with its reason, whatever else the task says', () => {
  const failed = delivery({ stage: 'toi', pr: '3' }, { undelivered: { kind: 'tests', reason: 'The tests failed: npm test' } });
  assert.deepEqual([failed.state, failed.reason], ['failed', 'The tests failed: npm test']);
});

test('the delivery carries the tests omac ran', () => {
  const activity = activityOf({ messages: [], git, task: {}, projectTest: '', testRun: { command: 'npm test', passed: true, running: false, stale: false, seconds: 112, started: 5, output: '', error: '' } });
  const trail = trailOf({ messages: [], activity, task: {}, undelivered: null, need: '' });
  assert.deepEqual(trail.delivery.tests, { ok: true, stale: false, seconds: 112 });
});

const PLAN = '## Steps\n1. Read the parser\n2. Fix the total\n3. Add a test\n';
const exit = (id: string, time: number, over: Record<string, unknown> = {}) => ({ id, role: 'tool', text: 'ExitPlanMode', detail: '', time, plan: PLAN, status: 'ok', ...over });

test('the plan you approved gives the steps of the trail until the agent writes its own list', () => {
  const trail = trailFor([exit('e1', 10)], { working: true });
  assert.deepEqual(trail.steps.map((step) => [step.text, step.status]), [['Read the parser', 'todo'], ['Fix the total', 'todo'], ['Add a test', 'todo']]);
  assert.equal(trail.derived, false);
});

test('the plan as you edited it is the one followed, and a plan not approved gives nothing', () => {
  const edited = exit('e1', 10, { approvedPlan: '## Steps\n1. Fix the total\n2. Document it\n' });
  assert.deepEqual(approvedPlan([edited])?.steps.map((step) => step.title), ['Fix the total', 'Document it']);
  assert.equal(approvedPlan([exit('e2', 10, { status: 'failed', failed: true })]), null);
  assert.equal(approvedPlan([exit('e3', 10, { status: undefined })]), null);
});

test('an agent list that follows the plan keeps its steps as the plan\'s, adds its own and leaves out the ones it gave up', () => {
  const messages = [exit('e1', 10),
    list('t1', 20, ['Read the parser', 'completed'], ['Fix the total in cart.ts', 'in_progress'], ['Update the changelog', 'pending'])];
  const trail = trailFor(messages);
  assert.deepEqual(trail.steps.map((step) => [step.text, step.status]), [
    ['Read the parser', 'done'], ['Fix the total in cart.ts', 'now'], ['Update the changelog', 'todo'],
  ]);
  assert.equal(trail.rewritten, undefined);
});

test('the steps of the plan the agent gave up are not shown', () => {
  const messages = [exit('e1', 10), list('t1', 20, ['Read the parser', 'in_progress']), edit('x1', 30, 'a.ts')];
  const trail = trailFor(messages);
  assert.deepEqual(trail.steps.map((step) => [step.status, step.facts.length]), [['now', 1]]);
});

test('a list with nothing of the plan is the agent\'s own, and says it rewrote the plan', () => {
  const trail = trailFor([exit('e1', 10), list('t1', 20, ['Do something else', 'in_progress'])]);
  assert.deepEqual(trail.steps.map((step) => step.text), ['Do something else']);
  assert.equal(trail.rewritten, true);
});

test('a work list from before the plan does not hide it', () => {
  const trail = trailFor([list('t0', 5, ['Old step', 'completed']), exit('e1', 10)]);
  assert.deepEqual(trail.steps.map((step) => step.text), ['Read the parser', 'Fix the total', 'Add a test']);
});

test('two steps are the same when their words are, one holds the other or most are shared', () => {
  assert.equal(sameStep('Fix the total', 'fix the total!'), true);
  assert.equal(sameStep('Fix the total', 'Fix the total in cart.ts'), true);
  assert.equal(sameStep('Read the parser', 'Update the changelog'), false);
  assert.equal(sameStep('', 'x'), false);
});

test('a step loses the counter its todo ends with, kept apart: « n / m », or « n units » set off by a dash, a colon or brackets', () => {
  assert.deepEqual(stepCount('Meta title et description 36/40'), { text: 'Meta title et description', count: '36 / 40' });
  assert.deepEqual(stepCount('Noindex des 4 pages (2 / 4)'), { text: 'Noindex des 4 pages', count: '2 / 4' });
  assert.deepEqual(stepCount('Lire la feuille de Basile — 40 URL'), { text: 'Lire la feuille de Basile', count: '40 URL' });
  assert.deepEqual(stepCount('Read the sheet (40 URLs)'), { text: 'Read the sheet', count: '40 URLs' });
  assert.deepEqual(stepCount('Fix 2 bugs'), { text: 'Fix 2 bugs' });
  assert.deepEqual(stepCount('Ship v2'), { text: 'Ship v2' });
  assert.deepEqual(stepCount('3/4'), { text: '3/4' });
});

test('a step whose counter moves from one list to the next stays one step, its counter the last written', () => {
  const steps = trailFor([
    list('l1', 10, ['Noindex des 4 pages 1/4', 'in_progress', 'Noindex 1/4']),
    list('l2', 20, ['Noindex des 4 pages 2/4', 'in_progress', 'Noindex 2/4']),
  ]).steps;
  assert.equal(steps.length, 1);
  assert.deepEqual([steps[0].text, steps[0].short, steps[0].count, steps[0].started], ['Noindex des 4 pages', 'Noindex', '2 / 4', 10]);
});

test('the command under way: the last one of the agent turn, whatever it is, none before it runs one, once you write or once it stops', () => {
  const turn = [{ id: 'u', role: 'user', text: 'go', time: 1 }, shell('b1', 5, 'npm test'), edit('e', 6, 'a.ts'), { ...shell('b2', 8, 'wp-staging.py set-noindex /offres'), ended: undefined }];
  assert.deepEqual(runningCommand(turn, true), { text: 'wp-staging.py set-noindex /offres', started: 8, ended: null });
  assert.deepEqual(runningCommand([...turn.slice(0, 2), { ...shell('b3', 9, 'ls'), ended: 12 }], true), { text: 'ls', started: 9, ended: 12 });
  assert.equal(runningCommand(turn, false), null);
  assert.equal(runningCommand([...turn, { id: 'u2', role: 'user', text: 'stop', time: 9 }], true), null);
  assert.equal(runningCommand([{ id: 'u', role: 'user', text: 'go', time: 1 }, edit('e', 6, 'a.ts')], true), null);
  assert.equal(trailFor(turn, { working: true }).command?.text, 'wp-staging.py set-noindex /offres');
  assert.equal(trailFor(turn).command, undefined);
});
