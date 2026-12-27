import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WatchInfo } from '@omac/cockpit/web/types.ts';
import { alertTarget, alertView, alertWhat, dayOf, untilOf } from './homeAlerts.ts';

test("an alert's second line drops its asides, nested ones too, and keeps its first clause", () => {
  const cases: [string, string][] = [
    ["Vérifier que le bloc `compte` n'est plus null dans la synthèse budget (solde réel, commit 5fed3b7) et le dire à l'utilisateur.",
      "Vérifier que le bloc `compte` n'est plus null dans la synthèse budget et le dire à l'utilisateur."],
    ['Lancer omac usage --audit (ligne omac / orchestrator) et comparer à l avant (7 j au 09/12 : 165 appels (cache), ctx 139 k), puis recommander',
      'Lancer omac usage --audit et comparer à l avant, puis recommander'],
    ['Relire la PR de #1740 (event time), tester, proposer la fusion par carte merge (after update-restart) ; après fusion poser le rappel',
      'Relire la PR de #1740, tester, proposer la fusion par carte merge'],
    ['Plain text', 'Plain text'],
    ['Merci :) à demain', 'Merci :) à demain'],
  ];
  for (const [text, what] of cases) assert.equal(alertWhat(text), what);
});

test('how long until a reminder reads in its largest unit, nothing once past', () => {
  const now = 1_800_000_000;
  assert.deepEqual(untilOf(now + 20 * 60, now), { n: 20, unit: 'min' });
  assert.deepEqual(untilOf(now + 21 * 3600, now), { n: 21, unit: 'h' });
  assert.deepEqual(untilOf(now + 7 * 86400, now), { n: 7, unit: 'd' });
  assert.equal(untilOf(now - 1, now), null);
});

test("a reminder's day: today, tomorrow, or a date", () => {
  const now = new Date(2026, 11, 9, 20, 0).getTime() / 1000;
  assert.equal(dayOf(new Date(2026, 11, 9, 23, 0).getTime() / 1000, now), 'today');
  assert.equal(dayOf(new Date(2026, 11, 10, 17, 0).getTime() / 1000, now), 'tomorrow');
  assert.equal(dayOf(new Date(2026, 11, 16, 9, 0).getTime() / 1000, now), 'date');
});

const watch = (over: Partial<WatchInfo>): WatchInfo => ({
  id: 1, root: '/p', targetKind: 'none', target: '', event: 'time', action: 'wake', channels: [], instruction: '', label: '', author: 'companion',
  state: 'active', at: 0, firedAt: null, path: '', firedText: '', dueAt: null, delay: null, ...over,
});

test('an alert on two lines: a reminder by its date, an event watch by its target, the full text kept for a click', () => {
  const now = 1_800_000_000;
  const reminder = alertView(watch({ dueAt: now + 21 * 3600, instruction: 'Check the budget (real balance) and tell the user.' }), now);
  assert.equal(reminder.reminder, true);
  assert.deepEqual(reminder.until, { n: 21, unit: 'h' });
  assert.equal(reminder.what, 'Check the budget and tell the user.');
  assert.equal(reminder.full, 'Check the budget (real balance) and tell the user.');
  assert.equal(reminder.wakes && reminder.byCompanion, true);
  const ready = alertView(watch({ event: 'ready', targetKind: 'issue', target: '1740', instruction: 'Review the PR', author: 'user', action: 'alert' }), now);
  assert.equal(ready.target, '#1740');
  assert.equal(ready.until, null);
  assert.equal(ready.byCompanion || ready.wakes, false);
  assert.equal(alertTarget({ targetKind: 'pr', target: '51', label: '' }), 'PR #51');
  assert.equal(alertTarget({ targetKind: 'task', target: '/w/omac/1751-x', label: '' }), '1751-x');
});
