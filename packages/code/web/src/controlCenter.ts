// omac — what the Dashboard reads (FleetDashboard.tsx), pure: the way a row to settle opens, the alerts
// (what breaks without asking: a red CI, a conflict, a 5-hour window nearly spent; a machine off is
// only off, the Machines card shows it), and how long the
// oldest wait has lasted. The view words them.
import { present, type Task } from '@omac/cockpit/web/types.ts';
import type { AgentRow } from './agentList.ts';

// What a row to settle asks of you, and so its button: answer (a question, a permission), its plan, else open it.
// Every one opens the agent's conversation: nothing is decided from the Dashboard.
export type SettleAction = 'answer' | 'plan' | 'open';

export function settleAction(row: AgentRow): SettleAction {
  if (row.wait === 'question' || row.wait === 'permission') return 'answer';
  if (row.wait === 'plan') return 'plan';
  return 'open';
}

export type AlertKind = 'ci' | 'conflict' | 'quota';
export type Alert = { key: string; kind: AlertKind; tone: 'bad' | 'warn'; subject: string; project: string; path: string };
export type AlertQuota = { id: string; name: string; short: number | null };

// A 5-hour window used at least this much is an alert.
export const QUOTA_ALERT = 0.9;

const TONE_ORDER = { bad: 0, warn: 1 };

// The alerts, the worst first: a task whose pull request's CI failed (red), one in conflict with its base (orange), a 5-hour
// window at QUOTA_ALERT or more (orange). A task being cleaned up says nothing.
export function alertsOf({ tasks, quotas }: { tasks: Task[]; quotas: AlertQuota[] }): Alert[] {
  const alerts: Alert[] = [];
  for (const task of tasks) {
    if (task.stage === 'cleanup' || !present(task.pr)) continue;
    const subject = present(task.title) ? task.title : task.branch || task.path;
    if (task.ci === 'fail') alerts.push({ key: `ci:${task.path}`, kind: 'ci', tone: 'bad', subject, project: task.project, path: task.path });
    if (task.mergeable === 'conflicting' || task.mergeable === 'CONFLICTING') alerts.push({ key: `conflict:${task.path}`, kind: 'conflict', tone: 'warn', subject, project: task.project, path: task.path });
  }
  for (const quota of quotas) if (quota.short !== null && quota.short >= QUOTA_ALERT) alerts.push({ key: `quota:${quota.id}`, kind: 'quota', tone: 'warn', subject: quota.name, project: '', path: '' });
  return alerts.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}

// How long the oldest wait has lasted, in seconds; null when nothing waits.
export function oldestWait(rows: AgentRow[], now: number): number | null {
  const known = rows.map((row) => row.at).filter((at) => at > 0);
  return known.length ? Math.max(0, now - Math.min(...known)) : null;
}
