import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { eventLine, eventsPass, listEvents, taskEvents } from './events.ts';
import type { Row } from '@omac/base/state.ts';

const ROOT = '/w/shop';
const companion: Row = { root: ROOT, path: ROOT, agent: 'shop-orch', stage: 'main', main: '1', orchestrator: '1' };
const task = (number: number, fields: Row = {}): Row => ({ root: ROOT, path: `/w/shop-wt/${number}`, issue: String(number), title: `Task ${number}`, agent: `a${number}`, agent_status: 'working', stage: 'working', since: '1000', pr: '-', ci: '-', mergeable: '-', pr_head: '-', report: '-', asks: '-', held: '-', ...fields });

const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('between two states of the tasks: a PR opened, a conflict, a red CI, a stop without delivering nor asking (#1340)', () => {
  const before = [companion, task(12), task(14, { pr: '50', ci: 'pending', pr_head: 'aaa' }), task(15, { pr: '51', ci: 'pending', pr_head: 'bbb' }), task(16), task(17)];
  const after = [companion, task(12, { pr: '52', ci: 'pending', stage: 'review', pr_head: 'ccc' }), task(14, { pr: '50', ci: 'pending', pr_head: 'aaa', mergeable: 'conflicting' }), task(15, { pr: '51', ci: 'fail', pr_head: 'bbb' }), task(16, { agent: '-' }), task(17, { report: 'blocked' })];
  const events = taskEvents(before, after);
  assert.deepEqual(events.map((event) => [event.number, event.kind, event.pr]), [[12, 'pr', 52], [14, 'conflict', 50], [15, 'ci', 51], [16, 'stopped', null], [17, 'stopped', null]]);
  assert.equal(eventLine(events[0]), '#12 opened PR #52 “Task 12”, CI pending');
});

test('a CI GitHub refused to run (billing, #1318), a question, a delivered task and the companion are no events', () => {
  const before = [companion, task(15, { pr: '51', ci: 'pending' }), task(17), task(18, { report: 'done' }), task(19)];
  const after = [{ ...companion, agent: '-' }, task(15, { pr: '51', ci: 'fail' }), task(17, { report: 'blocked', asks: 'Which CSV separator?', stage: 'toi' }), task(18, { report: 'done', agent: '-' }), task(19, { agent: '-', held: 'asleep:1200' })];
  assert.deepEqual(taskEvents(before, after, new Set([`${ROOT}#51`])), []);
});

test('a stop without delivering is the failed watch\'s own rule (#1844): a stage that rests, the main checkout too, is no event', () => {
  const resting = ['cleanup', 'parked', 'idle', 'main'].map((stage, i) => [task(30 + i), task(30 + i, { agent: '-', stage })]);
  assert.deepEqual(taskEvents([companion, ...resting.map(([one]) => one)], [companion, ...resting.map(([, two]) => two)]), []);
});

test('an agent started again is no stop while it starts, one whose start stalled is (#1944)', () => {
  const kinds = (held: string) => taskEvents([companion, task(12)], [companion, task(12, { agent: '-', held })]).map((event) => event.kind);
  assert.deepEqual(['starting', 'started', 'stack:its database', 'start-stalled:no status', 'stack-failed:port taken'].map(kinds), [[], [], [], ['stopped'], ['stopped']]);
});

test('a PR opened with a CI GitHub refused to run says so, not CI fail (#1349)', () => {
  const events = taskEvents([companion, task(15)], [companion, task(15, { pr: '51', ci: 'fail' })], new Set([`${ROOT}#51`]));
  assert.deepEqual(events.map((event) => [event.kind, event.ci]), [['pr', 'unstarted']]);
  assert.equal(eventLine(events[0]), '#15 opened PR #51 “Task 15”, CI not started (GitHub refused the jobs)');
});

test('an event is told once, in one message per project after the delay; the same state again adds none', () => {
  const db = opened();
  const before = [companion, task(12), task(15, { pr: '51', ci: 'pending', pr_head: 'bbb' })];
  const after = [companion, task(12, { pr: '52', ci: 'pending' }), task(15, { pr: '51', ci: 'fail', pr_head: 'bbb' })];
  const first = eventsPass(db, taskEvents(before, after), after, 1000, { enabled: true, delay: 60 });
  assert.deepEqual(first, { summaries: [], next: 1060 });
  const told = eventsPass(db, [], after, 1060, { enabled: true, delay: 60 });
  assert.equal(told.summaries.length, 1);
  assert.equal(told.summaries[0].path, ROOT);
  assert.equal(told.summaries[0].lines, '- #12 opened PR #52 “Task 12”, CI pending\n- #15 PR #51 CI failed');
  const flapped = [companion, task(12, { pr: '52', ci: 'pending' }), task(15, { pr: '51', ci: 'pending', pr_head: 'bbb' })];
  const again = eventsPass(db, [...taskEvents(after, flapped), ...taskEvents(flapped, after)], after, 1200, { enabled: true, delay: 0 });
  assert.deepEqual(again.summaries, []);
  assert.deepEqual(listEvents(db).map((row) => row.kind), ['ci', 'pr']);
});

test('the tasks of a thread of their own make their own message, the others one together (#2040)', () => {
  const db = opened();
  const [before, after] = ['-', '5'].map((pr) => [companion, ...[12, 13, 14].map((number) => task(number, { pr: pr === '-' ? pr : `${pr}${number}` }))]);
  const { summaries } = eventsPass(db, taskEvents(before, after), after, 1000, { enabled: true, delay: 0, threadOf: (path) => (path === task(13).path ? 'its thread' : '') });
  assert.deepEqual(summaries.map((one) => [one.thread, one.lines.match(/^- #[0-9]+/gm)]), [['', ['- #12', '- #14']], ['its thread', ['- #13']]]);
});

test('off: the events are kept for the cockpit, the companion is told nothing', () => {
  const db = opened();
  const after = [companion, task(12, { pr: '52', ci: 'pending' })];
  const pass = eventsPass(db, taskEvents([companion, task(12)], after), after, 1000, { enabled: false, delay: 0 });
  assert.deepEqual(pass, { summaries: [], next: null });
  assert.equal(listEvents(db).length, 1);
  assert.deepEqual(eventsPass(db, [], after, 2000, { enabled: true, delay: 0 }).summaries, []);
});

test("a task of a repo placed in a project's folder: its event goes under that project and to its companion, its id keeps the repo (#1522)", () => {
  const db = opened();
  const agency = '/w/agency';
  const lead: Row = { ...companion, root: agency, path: agency, agent: 'agency-orch' };
  const after = [lead, task(12, { pr: '52', ci: 'pending' })];
  const events = taskEvents([lead, task(12)], after, new Set(), (root) => (root === ROOT ? agency : root));
  assert.deepEqual(events.map((event) => [event.id, event.root]), [[`pr:${ROOT}#52`, agency]]);
  const pass = eventsPass(db, events, after, 1000, { enabled: true, delay: 0 });
  assert.deepEqual(pass.summaries.map((summary) => [summary.root, summary.path]), [[agency, agency]]);
});

test('an event a watch answers leaves the generic notice: marked told, never said; the others still are (#1638)', () => {
  const db = opened();
  const before = [companion, task(12), task(14)];
  const after = [companion, task(12, { pr: '52', ci: 'pending' }), task(14, { pr: '53', ci: 'pending' })];
  const covered = (event: { path: string; kind: string }) => event.path === '/w/shop-wt/12' && event.kind === 'pr';
  const pass = eventsPass(db, taskEvents(before, after), after, 1000, { enabled: true, delay: 0, covered });
  assert.equal(pass.summaries.length, 1);
  assert.equal(pass.summaries[0].lines, '- #14 opened PR #53 “Task 14”, CI pending');
  const alone = eventsPass(db, taskEvents(after, [companion, task(12, { pr: '52', ci: 'pending', mergeable: 'conflicting' }), task(14, { pr: '53', ci: 'pending' })]), after, 1100, { enabled: true, delay: 0, covered: () => true });
  assert.deepEqual(alone.summaries, []);
  assert.equal(listEvents(db).length, 3);
});

test('a recap of 300 events stays under the 20 000 characters a job takes: it lists the first, then how many more (#1656)', () => {
  const db = opened();
  const long = (number: number, fields: Row = {}) => task(number, { title: `Task ${number} ${'x'.repeat(200)}`, ...fields });
  const numbers = Array.from({ length: 300 }, (_, i) => 100 + i);
  const before = [companion, ...numbers.map((number) => long(number))];
  const after = [companion, ...numbers.map((number) => long(number, { pr: String(number + 1000), ci: 'pending', stage: 'review', pr_head: 'aaa' }))];
  const { summaries } = eventsPass(db, taskEvents(before, after), after, 1000, { enabled: true, delay: 0 });
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].ids.length, 300);
  assert.ok(summaries[0].lines.length < 20000, `${summaries[0].lines.length} characters`);
  assert.match(summaries[0].lines, /\n- and 260 more: call `tasks`$/);
});
