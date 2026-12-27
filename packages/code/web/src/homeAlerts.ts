// The watches and reminders of a project as its home page lists them (#1756, « Alertes en cours »): two lines each,
// when (a reminder's day and hour, an event's target) and what (the instruction without its asides), the whole text on a
// click. ProjectHome.tsx draws them.

import type { WatchInfo } from '@omac/cockpit/web/types.ts';

// What an alert says on its second line: its first clause, without what it says in parentheses (nested ones too).
export function alertWhat(text: string): string {
  let plain = '';
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth += 1;
    else if (char === ')' && depth) depth -= 1;
    else if (!depth) plain += char;
  }
  const first = plain.split(/\s;\s/)[0];
  return first.replace(/\s+/g, ' ').replace(/\s+([,.])/g, '$1').trim();
}

// How long until AT, in its largest unit: minutes under an hour, hours under two days, else days.
export type Until = { n: number; unit: 'min' | 'h' | 'd' } | null;
export function untilOf(at: number, now: number): Until {
  const seconds = at - now;
  if (seconds <= 0) return null;
  if (seconds < 3600) return { n: Math.max(1, Math.round(seconds / 60)), unit: 'min' };
  if (seconds < 2 * 86400) return { n: Math.round(seconds / 3600), unit: 'h' };
  return { n: Math.round(seconds / 86400), unit: 'd' };
}

// A reminder's day: today, tomorrow, or a date written in full.
export function dayOf(at: number, now: number): 'today' | 'tomorrow' | 'date' {
  const day = new Date(at * 1000);
  const today = new Date(now * 1000);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (day.toDateString() === today.toDateString()) return 'today';
  if (day.toDateString() === tomorrow.toDateString()) return 'tomorrow';
  return 'date';
}

// What an event watch waits on: its PR, its issue, or what it was set on by name.
export function alertTarget(watch: Pick<WatchInfo, 'targetKind' | 'target' | 'label'>): string {
  if (watch.targetKind === 'pr') return `PR #${watch.target}`;
  if (watch.targetKind === 'issue') return `#${watch.target}`;
  if (watch.targetKind === 'task') return watch.label || watch.target.split('/').filter(Boolean).pop() || '';
  return watch.label || watch.target;
}

// An alert on its two lines: a reminder (its date, and how long until it), or an event awaited on its target.
export type AlertView = {
  id: number; reminder: boolean; event: WatchInfo['event']; target: string; at: number | null; day: 'today' | 'tomorrow' | 'date' | null;
  until: Until; what: string; full: string; wakes: boolean; byCompanion: boolean;
};

export function alertView(watch: WatchInfo, now: number): AlertView {
  const reminder = watch.event === 'time';
  const full = (watch.instruction || watch.label || '').trim();
  return {
    id: watch.id, reminder, event: watch.event, target: alertTarget(watch),
    at: reminder ? watch.dueAt : null, day: reminder && watch.dueAt ? dayOf(watch.dueAt, now) : null,
    until: reminder && watch.dueAt ? untilOf(watch.dueAt, now) : null,
    what: alertWhat(full), full, wakes: watch.action === 'wake', byCompanion: watch.author === 'companion',
  };
}

