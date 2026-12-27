// omac — the card of a reminder that fired (#1923, the kind reminder of the agents' proposals, agentProposals.ts): every
// watch of event `time` (watches.ts), alert or wake, set by the companion or the user, is a card in To do once it fires,
// so that no reminder is lost when nobody looks at the inbox or the companion woken does nothing visible. It says what
// to remind, the date it was due and what it is about (a task, a PR, an issue); Done closes it, Later sets the same
// reminder again at the date chosen (a new watch, which brings a new card and, for a wake, wakes the companion again),
// Dismiss (a refusal) sets it aside. The one of a checklist's line (#2108) ticks that line with Done, moves its date with
// Later, and is closed by omac once the line is done, removed, handed to someone or of another date. The companion woken by it may close it itself with what it did (proposal_report).

import type { DatabaseSync } from 'node:sqlite';
import { Refused, propose, registerProposalKind, runsAgain, type ProposalKind } from '@omac/conversation/agentProposals.ts';
import { editLine, getLine, tickLine } from './checklist.ts';
import { addWatch, type Fired, type Watch } from './watches.ts';

export const REMINDER_CHOICES = ['done', 'later'] as const;

// What to remind, as the user reads it: the label for a wake (the instruction is the companion's), the instruction for an
// alert, without a « Reminder: » the companion already wrote (the card says it is one).
export function reminderText(watch: Pick<Watch, 'action' | 'instruction' | 'label'>): string {
  const text = (watch.action === 'wake' ? watch.label || watch.instruction : watch.instruction || watch.label).trim();
  return text.replace(/^(?:rappel|reminder)\s*:\s*/i, '').trim() || text;
}

// The card of FIRED, on the companion at PATH (told the answer, quiet), due at its date so that the phone hears of it by
// the rule of the cards (disturb.ts). THREAD: the thread its wake goes to.
export function reminderCard(db: DatabaseSync, fired: Fired, path: string, at: number, thread = ''): number {
  const { watch, hit } = fired;
  const target = watch.targetKind === 'none' ? '' : watch.target;
  return propose(db, {
    kind: 'reminder', root: watch.root, path, thread, source: 'omac', group: `omac-reminder@${watch.id}`, importance: 2, dueAt: watch.dueAt, repeat: true,
    why: reminderText(watch),
    fields: {
      project: watch.root, label: watch.root.split('/').filter(Boolean).pop() ?? watch.root, text: reminderText(watch), mode: watch.action,
      due_at: String(watch.dueAt ?? at), watch: String(watch.id), target_kind: watch.targetKind, target, path: hit.path,
      issue: hit.number ? String(hit.number) : '', pr: hit.pr ? String(hit.pr) : '', pr_url: hit.url, title: hit.title,
      instruction: watch.instruction, watch_label: watch.label, author: watch.author, channels: watch.channels.join(','), line: watch.line ? String(watch.line) : '',
    },
  }, at);
}

export function checkReminder(fields: Record<string, string>): Record<string, string> {
  const choice = (fields.choice ?? '').trim();
  if (choice && !(REMINDER_CHOICES as readonly string[]).includes(choice)) throw new Refused(`choice: ${REMINDER_CHOICES.join(' or ')}, not ${choice}`);
  if (choice === 'later' && !Number.isFinite(Number(fields.later) || NaN)) throw new Refused('later: the date to remind again, in epoch seconds');
  return { ...fields, choice };
}

// Why the card of a checklist's line waits no more, '' while it does: the line is not to do any more, or not at that date.
export function reminderOutdated(fields: Record<string, string>, db: DatabaseSync): string {
  if (!fields.line) return '';
  const line = getLine(db, Number(fields.line));
  if (!line || line.deleted) return 'its line was removed';
  if (line.state !== 'todo') return line.state === 'done' ? 'its line is done' : 'its line is under way';
  return line.remindAt !== Number(fields.due_at) ? 'its line has another date' : '';
}

// Done: nothing to run, but a checklist's line ticked. Later: the same reminder set again at its new date.
export async function runReminder(fields: Record<string, string>, db: DatabaseSync | undefined, thread: string | null = null): Promise<{ ok: boolean; result: string }> {
  const later = fields.choice === 'later';
  const line = Number(fields.line) || 0;
  if (!later && !line) return { ok: true, result: 'done' };
  if (!db) return { ok: false, result: 'no state to set the reminder in' };
  const dueAt = Number(fields.later);
  if (line) {
    if (!later) {
      if (getLine(db, line)?.state !== 'done') tickLine(db, line, true, Date.now() / 1000);
      return { ok: true, result: 'done' };
    }
    editLine(db, line, { remindAt: dueAt }, Date.now() / 1000);
    return { ok: true, result: `set again for ${new Date(dueAt * 1000).toISOString()} (line ${line})` };
  }
  const again = addWatch(db, {
    root: fields.project, targetKind: fields.target_kind || 'none', target: fields.target ?? '', event: 'time', action: fields.mode,
    channels: (fields.channels ?? '').split(',').filter(Boolean), instruction: fields.instruction, label: fields.watch_label, author: fields.author || 'user', dueAt, thread,
  }, Date.now() / 1000);
  return { ok: true, result: `set again for ${new Date(dueAt * 1000).toISOString()} (watch ${again.id})` };
}

export const reminderKind = (): ProposalKind => ({
  title: 'a reminder',
  key: 'proposal.kind.reminder',
  fields: {
    project: { label: 'project', key: 'proposal.field.reminder.project', required: true },
    label: { label: 'project name', key: 'proposal.field.reminder.label' },
    text: { label: 'reminder', key: 'proposal.field.reminder.text', required: true },
    mode: { label: 'mode', key: 'proposal.field.reminder.mode', required: true },
    due_at: { label: 'due', key: 'proposal.field.reminder.due_at', required: true },
    watch: { label: 'watch', key: 'proposal.field.reminder.watch' },
    target_kind: { label: 'about', key: 'proposal.field.reminder.target_kind' },
    target: { label: 'target', key: 'proposal.field.reminder.target' },
    path: { label: 'task', key: 'proposal.field.reminder.path' },
    issue: { label: 'issue', key: 'proposal.field.reminder.issue' },
    pr: { label: 'PR', key: 'proposal.field.reminder.pr' },
    pr_url: { label: 'PR link', key: 'proposal.field.reminder.pr_url' },
    title: { label: 'title', key: 'proposal.field.reminder.title' },
    instruction: { label: 'instruction', key: 'proposal.field.reminder.instruction' },
    watch_label: { label: 'label', key: 'proposal.field.reminder.watch_label' },
    author: { label: 'set by', key: 'proposal.field.reminder.author' },
    channels: { label: 'channels', key: 'proposal.field.reminder.channels' },
    line: { label: 'line', key: 'proposal.field.reminder.line' },
    choice: { label: 'answer', key: 'proposal.field.reminder.choice', editable: true },
    later: { label: 'remind again at', key: 'proposal.field.reminder.later', editable: true },
  },
  check: checkReminder,
  run: (fields, context) => runReminder(fields, context.db, context.thread ?? null),
  // The same reminder set twice is one watch (addWatch).
  interrupted: runsAgain,
  outdated: (proposal, db) => reminderOutdated(proposal.fields, db),
  quiet: true,
  agentReports: true,
});

registerProposalKind('reminder', reminderKind());
