import assert from 'node:assert/strict';
import { test } from 'node:test';
import { poolAccounts, usageLevel, weeklyPace, worstPace, type QuotaRecord } from './quota.ts';

const DAY = 24 * 60 * 60 * 1000;
const reset = Date.parse('2026-11-11T17:00:00Z');
const week = (used: number) => ({ left: 1 - used, resetsAt: new Date(reset).toISOString() });
const at = (days: number) => reset - 7 * DAY + days * DAY;

test('ahead of the pace: 39 % used after 2.1 days is about 14 points, 1.2 days, red', () => {
  const pace = weeklyPace(week(0.39), at(2.1), 12)!;
  assert.ok(Math.abs(pace.planned - 25.2) < 1e-9);
  assert.ok(Math.abs(pace.gap - 13.8) < 1e-9);
  assert.ok(Math.abs(pace.gapDays - 1.15) < 1e-9);
  assert.equal(pace.level, 'bad');
});

test('behind the pace is green, on time is green, a little ahead is orange', () => {
  assert.equal(weeklyPace(week(0.1), at(2), 12)!.level, 'good');
  assert.equal(weeklyPace(week(0.24), at(2), 12)!.gap, 0);
  assert.equal(weeklyPace(week(0.24), at(2), 12)!.level, 'good');
  assert.equal(weeklyPace(week(0.28), at(2), 12)!.level, 'warn');
});

test('the planned share is capped at 100 % and the elapsed time at 7 days', () => {
  assert.equal(weeklyPace(week(0.5), at(9), 20)!.planned, 100);
  assert.equal(weeklyPace(week(0.5), reset + 3 * DAY, 12)!.planned, 84);
});

test('a window that just reset plans nothing and a window not yet open counts zero days', () => {
  assert.equal(weeklyPace(week(0), at(0))!.planned, 0);
  assert.equal(weeklyPace(week(0), at(-1))!.planned, 0);
  assert.equal(weeklyPace(week(0), at(0))!.level, 'good');
});

test('no window, no reset time or no share gives nothing', () => {
  assert.equal(weeklyPace(null, at(1)), null);
  assert.equal(weeklyPace({ left: 0.5, resetsAt: '' }, at(1)), null);
  assert.equal(weeklyPace(week(0.5), at(1), 0), null);
});

test('the worst account wins, a stale one is ignored', () => {
  const record = (id: string, percent: number, stale = false): QuotaRecord => ({ id, limitsStale: stale, limitsFetchedAt: at(2), limits: [{ label: 'Weekly (7-day)', percent, resetsAt: new Date(reset).toISOString() }] });
  const worst = worstPace([record('claude', 0.3), record('claude-perso', 0.6), record('claude-old', 0.9, true)], at(2));
  assert.equal(worst?.id, 'claude-perso');
  assert.equal(worstPace([record('claude', 0.3, true)], at(2)), null);
  assert.equal(worstPace([undefined], at(2)), null);
});

test('the usage icon takes the worse of the peak limit and the weekly pace, and no colour without data', () => {
  assert.equal(usageLevel(-1), null);
  assert.equal(usageLevel(0.2), 'ok');
  assert.equal(usageLevel(-1, 'good'), 'ok');
  assert.equal(usageLevel(0.75, 'good'), 'warn');
  assert.equal(usageLevel(0.2, 'bad'), 'bad');
  assert.equal(usageLevel(0.95, 'warn'), 'bad');
});

test('the pool names its accounts as omac keeps their usage: own folder suffix, default folder bare, off entries skipped', () => {
  const pool = 'claude:\nclaude:~/.claude-perso\n# note\n!claude:~/.claude-old\nclaude:~/.claude/\nclaude:~/work/pro';
  assert.deepEqual(poolAccounts(pool), ['claude', 'claude-perso', 'claude-pro']);
  assert.deepEqual(poolAccounts(''), []);
});
