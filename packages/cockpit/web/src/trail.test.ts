import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandNow, deliveryLines, duration, longForm, openStepId, progress, resumable, resumeText, stepSeconds, stepTitle, track, trailSignature, type Delivery, type Step, type Trail } from './trail.ts';

const step = (over: Partial<Step>): Step => ({ id: 's0', status: 'todo', started: null, ended: null, message: null, facts: [], ...over });
const delivery = (over: Partial<Delivery> = {}): Delivery => ({ state: 'todo', wait: '', reason: '', tests: null, pr: '', pushed: false, ci: { state: 'none', checks: '' }, ...over });

test('a step shows its short form, else the long one, on one line cut on a word', () => {
  assert.equal(stepTitle({ text: 'Extract the badge of the home issue in a shared module', short: 'Extracting the badge' }), 'Extracting the badge');
  assert.equal(stepTitle({ text: 'Wire the proposals' }), 'Wire the proposals');
  const long = 'Extract the home issue badge into a shared module with startInHome';
  const cut = stepTitle({ text: long });
  assert.ok(cut.endsWith('…') && cut.length <= 48 && !cut.includes('\n'));
  assert.equal(long[cut.length - 1], ' ');
  assert.equal(stepTitle({ text: 'x'.repeat(80) }).length, 48);
});

test('the long form is offered only when it says more than the line, not the same words in another tense', () => {
  assert.equal(longForm(step({ text: 'Extract the badge', short: 'Extracting the badge' })), '');
  assert.equal(longForm(step({ text: 'Extract the badge' })), '');
  assert.equal(longForm(step({ text: 'Same', short: 'Same' })), '');
  assert.equal(longForm(step({ text: 'Explore the plan gate and thread', short: 'Exploring the plan gate and thread' })), '');
  assert.equal(longForm(step({ text: 'Run the tests.', short: 'Running the tests' })), '');
  assert.equal(longForm(step({ text: 'Extract the badge into a shared module', short: 'Extracting the badge' })), 'Extract the badge into a shared module');
  assert.equal(longForm(step({ text: 'Fix the badge', short: 'Writing the badge' })), 'Fix the badge');
});

test('the counter counts the delivery as the last step', () => {
  const trail: Trail = { steps: [step({ status: 'done' }), step({ status: 'done', id: 's1' }), step({ status: 'now', id: 's2' })], derived: false, delivery: delivery() };
  assert.deepEqual(progress(trail), { done: 2, total: 4 });
  assert.deepEqual(progress({ ...trail, delivery: delivery({ state: 'done' }) }), { done: 3, total: 4 });
});

test('the head says the step the agent is on, out of those kept; the next one before it begins, the last once all are done', () => {
  const at = (statuses: Step['status'][], derived = false) => {
    const shown = track({ steps: statuses.map((status, index) => step({ id: `s${index}`, status })), derived, delivery: delivery() }, 0);
    return shown && [shown.step.id, shown.n, shown.total, shown.done];
  };
  assert.deepEqual(at(['done', 'done', 'now', 'todo']), ['s2', 3, 4, false]);
  assert.deepEqual(at(['done', 'wait', 'todo']), ['s1', 2, 3, false]);
  assert.deepEqual(at(['todo', 'todo']), ['s0', 1, 2, false], 'a plan just approved');
  assert.deepEqual(at(['done', 'todo', 'todo']), ['s1', 2, 3, false], 'between two steps');
  assert.deepEqual(at(['done', 'done']), ['s1', 2, 2, true]);
  assert.deepEqual(at(['done', 'now'], true), ['s1', 2, null, false], 'deduced from its actions, how many will come is unknown');
  assert.equal(at([]), null);
});

test('the steps together last what each took, said only from two on', () => {
  const steps = [step({ status: 'done', started: 0, ended: 60 }), step({ id: 's1', status: 'now', started: 100 }), step({ id: 's2' })];
  assert.equal(track({ steps, derived: false, delivery: delivery() }, 130)?.seconds, 90);
  assert.equal(track({ steps: steps.slice(1), derived: false, delivery: delivery() }, 130)?.seconds, null);
});

test('a step lasts from its start to its end, an open one up to now, a step to do has no time', () => {
  assert.equal(stepSeconds(step({ status: 'done', started: 100, ended: 460 }), 999), 360);
  assert.equal(stepSeconds(step({ status: 'now', started: 100 }), 220), 120);
  assert.equal(stepSeconds(step({ status: 'todo' }), 220), null);
  assert.equal(stepSeconds(step({ status: 'done', started: null }), 220), null);
  assert.deepEqual([duration(20), duration(360), duration(3900)], ['20 s', '6 min', '1 h 05']);
});

test('only the step the agent is on is open, unless the reader picked another', () => {
  const steps = [step({ id: 'a', status: 'done' }), step({ id: 'b', status: 'now' }), step({ id: 'c' })];
  assert.equal(openStepId(steps, null), 'b');
  assert.equal(openStepId(steps, 'a'), 'a');
  assert.equal(openStepId(steps, 'gone'), 'b');
  assert.equal(openStepId(steps, ''), null);
  assert.equal(openStepId([step({ id: 'a', status: 'done' })], null), null);
  assert.equal(openStepId([step({ id: 'a', status: 'wait' })], null), 'a');
});

test('the delivery lines say omac\'s tests, the PR, the CI and what it waits for or why it failed', () => {
  const lines = deliveryLines(delivery({ state: 'wait', wait: 'merge', tests: { ok: true, stale: false, seconds: 112 }, pr: '51', pushed: true, ci: { state: 'pass', checks: '4/4' } }));
  assert.deepEqual(lines.map((line) => [line.id, line.tone, line.value]), [['tests', 'good', '2 min'], ['push', 'dim', '#51'], ['ci', 'good', '4/4'], ['wait', 'warn', 'merge']]);
  const failed = deliveryLines(delivery({ state: 'failed', reason: 'The tests failed: npm test', tests: { ok: false, stale: false, seconds: 9 } }));
  assert.deepEqual(failed.map((line) => [line.id, line.tone]), [['tests', 'bad'], ['failed', 'bad']]);
  assert.deepEqual(deliveryLines(delivery()), []);
});

test('the signature moves with the work list and the tool calls, not with the text said', () => {
  const tool = { role: 'tool' };
  const list = (status: string) => ({ role: 'tool', todos: [{ text: 'One', status }] });
  const one = trailSignature([list('in_progress'), tool]);
  assert.notEqual(one, trailSignature([list('in_progress'), tool, tool]));
  assert.notEqual(one, trailSignature([list('completed'), tool]));
  assert.equal(trailSignature([list('in_progress'), tool, { role: 'agent' }]), one);
});

const row = (id: string, text: string, status: Step['status'], facts: Step['facts'] = []): Step => ({ id, text, status, started: null, ended: null, message: null, facts });
const failedTests: Step['facts'] = [{ kind: 'tests', command: 'npm test', ok: false, stale: false, seconds: 3 }];

test('only a failed step can be resumed', () => {
  assert.equal(resumable(row('s0', 'Fix the total', 'done', failedTests)), true);
  assert.equal(resumable(row('s2', 'Read it', 'done', [{ kind: 'tests', command: 'npm test', ok: true, stale: false, seconds: 3 }])), false);
  assert.equal(resumable(row('s3', 'Read it', 'done', [...failedTests, { kind: 'tests', command: 'npm test', ok: true, stale: false, seconds: 3 }])), false);
});

test('resuming from a step sends its title, why, and the steps after it', () => {
  const steps = [row('s0', 'Read the parser', 'done'), row('s1', 'Fix the total', 'done', failedTests), row('s3', 'Add a test', 'todo')];
  assert.equal(resumeText(steps, 's1'), [
    'Start again from this step: "Fix the total". Its last test run failed: npm test.', '', 'The steps from here:', '1. Fix the total', '2. Add a test', '',
    'Keep them in your work list, in this order, and carry on from the first one.',
  ].join('\n'));
  assert.equal(resumeText(steps, 'nope'), '');
});

test('the counter: the steps done out of all, the delivery as the last one', () => {
  const trail = { steps: [row('a', 'A', 'done'), row('c', 'C', 'todo')], derived: false, delivery: { state: 'todo' as const, wait: '' as const, reason: '', tests: null, pr: '', pushed: false, ci: { state: 'none' as const, checks: '' } } };
  assert.deepEqual(progress(trail), { done: 1, total: 3 });
});

test('the command under way: the one the trail holds, timed from its start, ticking while it runs, held once it ended', () => {
  const trail = (command?: Trail['command']): Trail => ({ steps: [], derived: false, delivery: delivery(), ...(command ? { command } : {}) });
  assert.deepEqual(commandNow(trail({ text: 'wp-staging.py set-noindex /offres', started: 100, ended: null }), 108.4), { text: 'wp-staging.py set-noindex /offres', seconds: 8 });
  assert.deepEqual(commandNow(trail({ text: 'ls', started: 100, ended: 103 }), 200), { text: 'ls', seconds: 3 });
  assert.deepEqual(commandNow(trail({ text: 'ls', started: null, ended: null }), 200), { text: 'ls', seconds: null });
  assert.equal(commandNow(trail(), 200), null);
});
