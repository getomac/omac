// omac — tests: Gmail and the calendar by Claude in the guided first start (firstStartGoogle.ts, #2130): each state of the
// screen, and « Connected » on Claude's word alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOTHING_KNOWN, SERVICES, answered, looks, opened, rowOf, screenOf, type Answer, type GoogleScreen, type Known, type Said } from './firstStartGoogle.ts';

const NONE: Answer = { gmail: 'absent', calendar: 'absent' };
const BOTH: Answer = { gmail: 'connected', calendar: 'connected' };
const MAILS: Answer = { gmail: 'connected', calendar: 'absent' };
const AGENDA: Answer = { gmail: 'absent', calendar: 'connected' };
type Move = ['open'] | ['hand' | 'alone', Answer | null];
const after = (...moves: Move[]): Known => moves.reduce((known, move) => (move[0] === 'open' ? opened(known) : answered(known, move[1]!, move[0] === 'hand')), NOTHING_KNOWN);

test('each state of the screen, its rows, and whether it looks by itself', () => {
  const cases: [string, Move[], GoogleScreen, [string, string], boolean][] = [
    ['it opens', [], 'checking', ['checking', 'checking'], false],
    ['nothing connected yet', [['hand', NONE]], 'todo', ['', ''], false],
    ['on Claude’s page', [['hand', NONE], ['open']], 'waiting', ['not_yet', 'not_yet'], true],
    ['nothing seen by itself', [['hand', NONE], ['open'], ['alone', NONE]], 'waiting', ['not_yet', 'not_yet'], true],
    ['Claude silent when nobody asked', [['hand', NONE], ['open'], ['alone', null]], 'waiting', ['not_yet', 'not_yet'], true],
    ['the calendar is missing', [['hand', NONE], ['open'], ['alone', MAILS]], 'mails', ['connected', 'not_yet'], true],
    ['the mails are missing', [['hand', AGENDA]], 'agenda', ['not_yet', 'connected'], false],
    ['done, she says, and nothing there', [['hand', NONE], ['open'], ['hand', NONE]], 'none', ['not_yet', 'not_yet'], true],
    ['still nothing, by itself', [['hand', NONE], ['open'], ['hand', NONE], ['alone', NONE]], 'none', ['not_yet', 'not_yet'], true],
    ['the page opened again', [['hand', NONE], ['open'], ['hand', NONE], ['open']], 'waiting', ['not_yet', 'not_yet'], true],
    ['Claude did not answer', [['hand', null]], 'unknown', ['', ''], false],
    ['Claude says of one alone', [['hand', { gmail: 'connected' }]], 'unknown', ['connected', ''], false],
    ['both', [['hand', NONE], ['open'], ['alone', BOTH]], 'ok', ['connected', 'connected'], false],
    ['both already there', [['hand', BOTH]], 'ok', ['connected', 'connected'], false],
  ];
  for (const [name, moves, screen, rows, looking] of cases) {
    const known = after(...moves);
    assert.equal(screenOf(known), screen, name);
    assert.deepEqual(SERVICES.map((service) => rowOf(screen, known, service)), rows, name);
    assert.equal(looks(known, screen), looking, name);
  }
  assert.equal(screenOf(after(['hand', null]), true), 'checking', 'asked again');
});

test('« Connected » is only ever Claude’s word, whatever happened before', () => {
  const words: (Said | undefined)[] = ['connected', 'absent', 'unknown', undefined];
  const answers: (Answer | null)[] = [null, ...words.flatMap((gmail) => words.map((calendar): Answer => ({ gmail, calendar })))];
  for (const before of [NONE, BOTH, MAILS]) {
    for (const answer of answers) {
      const known = answered(opened(answered(NOTHING_KNOWN, before, true)), answer, true);
      for (const service of SERVICES) assert.equal(rowOf(screenOf(known), known, service) === 'connected', answer?.[service] === 'connected', JSON.stringify([before, answer]));
      assert.equal(screenOf(known) === 'ok', answer?.gmail === 'connected' && answer.calendar === 'connected');
    }
  }
});
