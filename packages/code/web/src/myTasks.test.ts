process.env.TZ = 'Europe/Paris';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { allLines, countsOf, dueGroup, sectionsOf, withClicks, type OutsideTask, type SourceState } from './myTasks.ts';

const NOW = Date.parse('2027-01-05T15:00:00+01:00');
const task = (id: string, fields: Partial<OutsideTask> = {}): OutsideTask => ({ source: 'asana', id, title: `Task ${id}`, note: '', due: '', link: `https://app.asana.com/0/0/${id}`, place: 'Shop', root: '/w/acme', done: false, doneAt: null, ...fields });
const line = (id: number, fields: Partial<ChecklistLine> = {}): ChecklistLine => ({
  id, root: '/w/acme', title: `Asked ${id}`, note: '', due: '', remindAt: null, state: 'todo', author: 'user', created: 0, hands: '', handedAt: null, step: '', session: '', message: '', thread: '', nudgedAt: null, missingAt: null,
  waits: '', doing: '', artifact: null, result: '', doneAt: null, back: '', backText: '', deleted: false, rev: id, source: 'asana', outsideId: String(id), outsideLink: '', closedAt: null, ...fields,
});
const state = (fields: Partial<SourceState> = {}): SourceState => ({ source: 'asana', state: 'ok', at: 1, more: false, error: '', ...fields });
const RUNNING = { state: 'running', hands: 'agent', handedAt: 5 } as const;
const TO_CLOSE = { state: 'done', hands: 'agent', doneAt: 9, artifact: 4 } as const;
const CLOSED = { ...TO_CLOSE, closedAt: 10 } as const;
const said = (lines: ReturnType<typeof allLines>) => lines.map((one) => [one.title, one.closing ? 'to close' : one.state, one.back].filter(Boolean).join(' '));
const shown = (tasks: OutsideTask[], lines: ChecklistLine[], sources = [state()]) => said(allLines(lines, { tasks, sources }));

test('a task shows what its tool says, and its line who has it', () => {
  assert.deepEqual(shown([task('1')], []), ['Task 1 todo']);
  assert.deepEqual(shown([task('1')], [line(1, { back: 'failed' })]), ['Task 1 todo failed']);
  assert.deepEqual(shown([task('1')], [line(1, CLOSED)]), ['Task 1 todo'], 'open again there');
  assert.deepEqual(shown([task('1')], [line(1, RUNNING)]), ['Task 1 running']);
  assert.deepEqual(shown([task('1')], [line(1, TO_CLOSE)]), ['Task 1 to close']);
  assert.deepEqual(shown([task('1', { done: true })], [line(1, RUNNING)]), ['Task 1 running'], 'its agent still works');
  for (const one of [line(1, TO_CLOSE), line(1, { ...RUNNING, hands: 'user' }), line(1, CLOSED)]) assert.deepEqual(shown([task('1', { done: true })], [one]), ['Task 1 done']);
  assert.deepEqual(allLines([line(1, CLOSED)], { tasks: [task('1', { done: true, doneAt: 77 })], sources: [state()] }).map((one) => [one.artifact, one.doneAt]), [[4, 77]]);
});

test('a task its tool does not list any more, or could not say', () => {
  const lines = [line(1, RUNNING), line(2, TO_CLOSE), line(3, { ...TO_CLOSE, artifact: null }), line(4, { ...RUNNING, hands: 'user' }), line(5)];
  assert.deepEqual(shown([], lines), ['Asked 1 running', 'Asked 2 done']);
  const unread = ['Asked 1 running', 'Asked 2 to close', 'Asked 3 to close', 'Asked 4 running'];
  assert.deepEqual(shown([], lines, [state({ state: 'error', at: null })]), unread);
  assert.deepEqual(shown([], lines, [state({ more: true })]), unread, 'a list cut short says nothing of the others');
  assert.deepEqual(said(allLines(lines, null)), unread, 'a project\'s own page');
  assert.deepEqual(shown([], lines, [state({ state: 'absent' })]), ['Asked 1 running', 'Asked 2 done'], 'its key taken away');
});

test('handed in a project picked with it, a task of no project shows there; its own place otherwise', () => {
  const alone = task('1', { root: '' });
  const of = (lines: ChecklistLine[]) => allLines(lines, { tasks: [alone], sources: [state()] }).map((one) => [one.root, one.place]);
  assert.deepEqual([of([]), of([line(1, RUNNING)]), of([line(1, CLOSED)])], [[['', 'Shop']], [['/w/acme', '']], [['', 'Shop']]]);
});

test('a click moves the line at once', () => {
  const read = { tasks: [task('1'), task('2')], sources: [state()] };
  assert.deepEqual(said(allLines([line(1, TO_CLOSE)], withClicks(read, { 'asana:1': true }, 50))), ['Task 1 done', 'Task 2 todo']);
  assert.equal(withClicks(read, {}, 50), read);
});

test('the groups: what waits on you first, the week until Sunday', () => {
  const groups = (day: string) => dueGroup(day, NOW);
  assert.deepEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-10', '2027-01-11', ''].map(groups), ['late', 'today', 'week', 'week', 'later', 'none']);
  assert.equal(dueGroup('2027-01-11', Date.parse('2027-01-10T10:00:00+01:00')), 'later', 'on a Sunday, tomorrow is another week');
  const lines = allLines([line(1, { ...RUNNING, handedAt: 1 }), line(2, { ...TO_CLOSE, handedAt: 9 }), line(9, { source: '', due: '2027-01-06' })], { tasks: [task('1'), task('2'), task('3', { due: '2027-01-05' }), task('4', { due: '2027-01-02' })], sources: [state()] });
  const { running, due } = sectionsOf(lines, NOW);
  assert.deepEqual([running.map((one) => one.outsideId), due.map((one) => [one.group, one.lines.length])], [['2', '1'], [['late', 1], ['today', 1], ['week', 1]]]);
  assert.deepEqual(countsOf(lines, NOW), { today: 2, tomorrow: 1 });
});
