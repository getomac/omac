import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Routine, cronOf, lastRunLabel, pastOnce, routineCadence, routineMark, routineNext, routineRunning, routineSummary, scheduleOf, spokenSchedule } from './routines.ts';

test('a cron the form offers reads as a cadence and is written back the same', () => {
  const cases: [string, ReturnType<typeof scheduleOf>][] = [
    ['0 7 * * *', { kind: 'daily', hour: 7, minute: 0 }],
    ['0 8 * * 1-5', { kind: 'weekdays', hour: 8, minute: 0 }],
    ['30 7 * * 1', { kind: 'days', hour: 7, minute: 30, days: [1] }],
    ['0 9 * * 1,3,5', { kind: 'days', hour: 9, minute: 0, days: [1, 3, 5] }],
    ['0 9 1 12 *', { kind: 'once', hour: 9, minute: 0, month: 12, day: 1 }],
  ];
  for (const [cron, schedule] of cases) {
    assert.deepEqual(scheduleOf(cron), schedule, cron);
    assert.equal(cronOf(schedule!), cron);
  }
});

test('the week days a cron names are read whatever their form', () => {
  assert.deepEqual(scheduleOf('0 7 * * 0-6'), { kind: 'daily', hour: 7, minute: 0 });
  assert.deepEqual(scheduleOf('0 7 * * 1,2,3,4,5'), { kind: 'weekdays', hour: 7, minute: 0 });
  assert.deepEqual(scheduleOf('0 7 * * 7,6'), { kind: 'days', hour: 7, minute: 0, days: [0, 6] });
});

test('a cron the words do not say gives no cadence and shows as it is', () => {
  for (const cron of ['*/15 * * * *', '0 8-18 * * *', '0 8 1 * *', '0 8 * 12 *', '0 8 1 12 1', '0 8 * * MON', '0 25 * * *', '0 8 * *']) {
    assert.equal(scheduleOf(cron), null, cron);
    if (!['*/15 * * * *', '0 8-18 * * *'].includes(cron)) assert.equal(spokenSchedule(cron, 'fr'), cron);
  }
});

test('a cadence by steps is said in words too: every N minutes or hours, between two hours, on its days', () => {
  assert.equal(spokenSchedule('*/30 7-19 * * 1-5', 'fr'), 'routines.when.weekdays · routines.when.every_minutes · routines.when.between');
  assert.equal(spokenSchedule('15 8-18 * * 1-5', 'fr'), 'routines.when.weekdays · routines.when.hourly · routines.when.between');
  assert.equal(spokenSchedule('0 */2 * * 0,6', 'fr'), 'routines.when.on_days · routines.when.every_hours');
  assert.equal(spokenSchedule('*/15 * * * *', 'fr'), 'routines.when.every_minutes');
  assert.equal(spokenSchedule('0 8-18 * * *', 'fr'), 'routines.when.hourly · routines.when.between');
  assert.equal(spokenSchedule('*/15 8 * * *', 'fr'), '*/15 8 * * *', 'a step inside one hour stays as it is');
});

test('a cadence is said in words, its days and date in the language', () => {
  assert.equal(spokenSchedule('0 7 * * *', 'fr'), 'routines.when.daily · 7:00');
  assert.equal(spokenSchedule('5 8 * * 1-5', 'fr'), 'routines.when.weekdays · 8:05');
  assert.equal(spokenSchedule('30 7 * * 1', 'fr'), 'routines.when.on_day · 7:30');
  assert.equal(spokenSchedule('0 9 1 12 *', 'fr'), 'routines.when.once · 1 déc. 9:00');
  assert.equal(spokenSchedule('0 9 1 12 *', 'en'), 'routines.when.once · Dec 1 9:00');
});

test('a routine to run once is past only once its date came after it was made', () => {
  const at = (year: number, month: number, day: number, hour = 0) => new Date(year, month - 1, day, hour).getTime() / 1000;
  const once = { cron: '0 9 1 12 *', createdAt: at(2026, 11, 20) };
  assert.equal(pastOnce(once, at(2026, 11, 30)), false);
  assert.equal(pastOnce(once, at(2026, 12, 1, 10)), true);
  assert.equal(pastOnce({ cron: '0 9 30 11 *', createdAt: at(2026, 12, 2) }, at(2026, 12, 5)), false);
  assert.equal(pastOnce({ cron: '0 9 * * *', createdAt: at(2026, 11, 20) }, at(2026, 12, 5)), false);
});

test('what a routine does is the first line of its prompt, else its file', () => {
  assert.equal(routineSummary({ prompt: '\n# Night digest\nPRs, CI.', promptFile: '' }), 'Night digest');
  assert.equal(routineSummary({ prompt: '', promptFile: 'digest.md' }), 'digest.md');
});

// A project's Routines tab (#1757): the line's cadence, next run and dot, short as the mockup says them.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime() / 1000;
const NOW = at(9, 23); // a Wednesday
const run = (startedAt: number, status: 'ok' | 'error' | 'running', endedAt: number | null = startedAt + 60) => ({ id: startedAt, routineId: 1, trigger: 'schedule', startedAt, endedAt, status, reason: '', durationMs: 60_000, inputTokens: null, outputTokens: null, costUsd: null, messageId: null });
const routine = (patch: Partial<Routine>): Routine => ({ id: 1, name: 'Point du matin', root: '/p', promptFile: '', prompt: 'x', agent: 'claude', model: '', cron: '0 7 * * *', active: true, nextAt: at(10, 7), runs: [], ...patch });

test('a routine line says its cadence and its next run in short', () => {
  assert.equal(routineCadence('0 7 * * *', 'fr'), 'routines.row.daily 07:00');
  assert.equal(routineCadence('30 7 * * 1', 'fr'), 'lundi 07:30');
  assert.equal(routineNext(routine({}), NOW, 'fr'), 'routines.row.tomorrow 07:00');
  assert.equal(routineNext(routine({ nextAt: at(14, 7, 30) }), NOW, 'fr'), 'lun. 07:30');
  assert.equal(routineNext(routine({ active: false }), NOW, 'fr'), 'routines.row.paused');
});

test("a routine's dot says when its last run ended, its failure, or nothing yet", () => {
  assert.deepEqual(routineMark(routine({ runs: [run(at(9, 7), 'ok')] }), NOW, 'fr'), { tone: 'good', label: 'routines.row.morning' });
  assert.deepEqual(routineMark(routine({ runs: [run(at(7, 7, 30), 'error')] }), NOW, 'fr'), { tone: 'bad', label: 'routines.row.failed' });
  assert.deepEqual(routineMark(routine({ active: false, runs: [run(at(28 - 30, 7), 'ok')] }), NOW, 'fr').tone, 'dim');
  assert.deepEqual(routineMark(routine({}), NOW, 'fr'), { tone: 'dim', label: 'routines.row.never' });
  assert.equal(lastRunLabel(run(at(7, 7, 30), 'error'), NOW, 'fr'), 'lun. 07:30 · routines.row.failure');
});

test('Run now: running from the click until the run it started has ended, then just now', () => {
  const before = routine({ runs: [run(at(9, 7), 'ok')] });
  assert.equal(routineRunning(before, NOW, NOW), true, 'the Core has no run since the click yet');
  assert.deepEqual(routineMark(before, NOW, 'fr', NOW), { tone: 'run', label: 'routines.row.running' });
  const started = routine({ runs: [run(NOW + 1, 'running', null), run(at(9, 7), 'ok')] });
  assert.equal(routineRunning(started, NOW + 10, NOW), true);
  const ended = routine({ runs: [run(NOW + 1, 'ok', NOW + 40), run(at(9, 7), 'ok')] });
  assert.deepEqual(routineMark(ended, NOW + 50, 'fr', NOW), { tone: 'good', label: 'routines.row.just_now' });
  assert.equal(lastRunLabel(ended.runs[0], NOW + 50, 'fr'), 'routines.row.just_now');
  assert.equal(routineRunning(before, NOW + 600, NOW), false, 'a click the Core never followed stops saying running');
});
