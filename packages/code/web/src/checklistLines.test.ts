import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChecklistLine, Checklists } from '@omac/cockpit/web/types.ts';
import { dayWords, groupsOf, titleAndNote, withLine, withOlder } from './checklistLines.ts';

const line = (id: number, fields: Partial<ChecklistLine> = {}): ChecklistLine => ({
  id, root: '/w/acme', title: `Line ${id}`, note: '', due: '', remindAt: null, state: 'todo', author: 'user', created: 0, hands: '', handedAt: null, step: '', session: '', message: '', thread: '',
  nudgedAt: null, missingAt: null, waits: '', doing: '', artifact: null, result: '', doneAt: null, back: '', backText: '', deleted: false, rev: id, source: '', outsideId: '', outsideLink: '', closedAt: null, ...fields,
});
const ids = (lines: ChecklistLine[]) => lines.map((one) => one.id);

test('to do by date, the late first and the undated last; what waits on you leads what runs', () => {
  const groups = groupsOf([line(1), line(2, { due: '2026-12-30' }), line(3, { due: '2026-12-20' }), line(4, { state: 'running', handedAt: 1 }), line(5, { state: 'running', handedAt: 2, waits: 'point' }), line(6, { state: 'done', doneAt: 5 }), line(7, { state: 'done', doneAt: 9 })]);
  assert.deepEqual([ids(groups.todo), ids(groups.running), ids(groups.done)], [[3, 2, 1], [5, 4], [7, 6]]);
});

test('the older done lines read on demand: the state wins over them, and one removed goes', () => {
  const older = [1, 2, 3].map((id) => line(id, { state: 'done' }));
  assert.deepEqual(withOlder([line(1, { state: 'todo' })], older, [2]).map((one) => [one.id, one.state]), [[1, 'todo'], [3, 'done']]);
});

test('a date in words, across a change of month', () => {
  const now = new Date(2026, 11, 30, 23, 50).getTime();
  assert.deepEqual(['2026-12-27', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04', '2027-01-20'].map((due) => dayWords(due, now, 'fr')), ['il y a 3 jours', 'hier', 'aujourd’hui', 'demain', 'lundi', '20 janv.']);
});

test('a text too long for a title goes in the note whole', () => {
  assert.deepEqual(titleAndNote('Short'), { title: 'Short', note: '' });
  const long = 'word '.repeat(200).trim();
  const { title, note } = titleAndNote(long);
  assert.ok([...title].length <= 300 && title.endsWith('word…'));
  assert.equal(note, long);
  assert.equal([...titleAndNote('x'.repeat(5000)).title].length, 300);
});

test("the Core's answer moves its line, never an older one over a newer", () => {
  const state: Checklists = { projects: [], roots: ['/w/acme'], lines: [line(1, { rev: 5 })], done: {}, removed: [], sessions: [] };
  const done = withLine(state, line(1, { rev: 6, state: 'done' }));
  assert.deepEqual([done.lines[0].state, done.done['/w/acme']], ['done', 1]);
  assert.equal(withLine(done, line(1, { rev: 5 })), done);
  const removed = withLine(done, line(1, { rev: 7, state: 'done', deleted: true }));
  assert.deepEqual([removed.lines, removed.done['/w/acme'], removed.removed], [[], 0, [1]]);
  assert.deepEqual(withLine(removed, line(1, { rev: 8 })).removed, []);
});
