import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Task } from '@omac/cockpit/web/types.ts';
import type { AgentRow } from './agentList.ts';
import { alertsOf, oldestWait, settleAction } from './controlCenter.ts';

const row = (fields: Partial<AgentRow>): AgentRow => ({
  key: '/w/a', kind: 'task', root: '/w', project: 'w', title: 'a', role: '', state: 'waiting', waits: true, asks: false, at: 100, line: '', path: '/w/a', wait: 'question', ...fields,
});
const task = (path: string, fields: Partial<Task> = {}): Task => ({ path, root: '/w', project: 'w', stage: 'working', title: path.slice(3), pr: '12', ...fields }) as Task;

test("a row to settle opens on what it asks: answer a question or a permission, its plan, else open", () => {
  assert.deepEqual(['question', 'permission', 'plan', 'merge', 'setup', ''].map((wait) => settleAction(row({ wait }))), ['answer', 'answer', 'plan', 'open', 'open', 'open']);
});

test('the alerts, the worst first: a red CI, a conflict, a 5-hour window nearly spent; a task cleaned up and a machine off say nothing', () => {
  const alerts = alertsOf({
    tasks: [
      task('/w/conflict', { mergeable: 'CONFLICTING' }), task('/w/red', { ci: 'fail' }), task('/w/green', { ci: 'pass' }),
      task('/w/nopr', { ci: 'fail', pr: '-' }), task('/w/gone', { ci: 'fail', stage: 'cleanup' }),
    ],
    quotas: [{ id: 'claude', name: 'Claude', short: 0.93 }, { id: 'claude-perso', name: 'Claude perso', short: 0.4 }, { id: 'x', name: 'X', short: null }],
  });
  assert.deepEqual(alerts.map((alert) => [alert.kind, alert.tone, alert.subject]), [['ci', 'bad', 'red'], ['conflict', 'warn', 'conflict'], ['quota', 'warn', 'Claude']]);
});

test('the oldest wait lasts since the earliest row; nothing waiting, none', () => {
  assert.equal(oldestWait([row({ at: 300 }), row({ at: 100 }), row({ at: 0 })], 1000), 900);
  assert.equal(oldestWait([], 1000), null);
});
