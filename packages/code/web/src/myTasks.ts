// omac — « My tasks » (#2109): the lines of omac's checklists and the tasks of the user's other tools (Asana, read live by
// packages/code/core/taskSources.ts) as one list, then in groups by date. Pure. A task of another tool shows what that tool
// says of it now; its line, when it was handed, only says who has it, how it ended and its document.
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { daysTo, groupsOf } from './checklistLines.ts';

export type OutsideTask = { source: string; id: string; title: string; note: string; due: string; link: string; place: string; root: string; done: boolean; doneAt: number | null };
export type FailureCause = 'refused' | 'quota' | 'unreachable';
export type SourceState = { source: string; state: 'absent' | 'ok' | 'error'; at: number | null; more: boolean; error: string; cause?: FailureCause };
export type TasksRead = { tasks: OutsideTask[]; sources: SourceState[] };

// A line as it is shown. KEY: its own among every source's; PLACE: where the tool keeps it, when no project of omac is linked;
// CLOSING: done by who had it, the user has yet to say whether to close it in its tool; FAILED: why it could not be closed.
export type ShownLine = ChecklistLine & { key?: string; place?: string; closing?: boolean; failed?: string };
export const lineKey = (line: ShownLine) => line.key ?? `omac:${line.id}`;
export const outsideKey = (source: string, id: string) => `${source}:${id}`;

const BLANK: Omit<ChecklistLine, 'root' | 'title' | 'note' | 'due' | 'source' | 'outsideId' | 'outsideLink'> = {
  id: 0, remindAt: null, state: 'todo', author: 'user', created: 0, hands: '', handedAt: null, step: '', session: '', message: '', thread: '', nudgedAt: null, missingAt: null,
  waits: '', doing: '', artifact: null, result: '', doneAt: null, back: '', backText: '', deleted: false, rev: 0, closedAt: null,
};
const handed = (line: ChecklistLine) => line.state === 'running' && line.hands !== 'user';
const toClose = (line: ChecklistLine) => line.state === 'done' && line.closedAt === null;

// TASK as its tool says it, with its LINE if it was ever handed.
function shownTask(task: OutsideTask, line: ChecklistLine | undefined): ShownLine {
  const said = { key: outsideKey(task.source, task.id), title: task.title, note: task.note, due: task.due, source: task.source, outsideId: task.id, outsideLink: task.link, place: task.root ? '' : task.place };
  const base = { ...BLANK, ...line, ...said, root: task.root };
  if (line && (handed(line) || (!task.done && (line.state === 'running' || toClose(line))))) {
    const root = line.root || task.root;
    return { ...base, root, place: root ? '' : task.place, ...(line.state === 'running' ? {} : { state: 'running' as const, closing: true }) };
  }
  if (task.done) return { ...base, state: 'done', doneAt: task.doneAt ?? line?.doneAt ?? null, back: '', backText: '' };
  return { ...base, state: 'todo', hands: '', doneAt: null, ...(line?.state === 'todo' ? {} : { back: '' as const, backText: '', result: '' }) };
}

// A line whose task its tool does not list: not read (READ false), as it was handed; else gone from the user's tasks.
function unlisted(line: ChecklistLine, read: boolean): ShownLine[] {
  const shown = { ...line, key: outsideKey(line.source, line.outsideId) };
  if (handed(line)) return [shown];
  if (!read && line.state === 'running') return [shown];
  if (!read && toClose(line)) return [{ ...shown, state: 'running', closing: true }];
  return line.state === 'done' && line.artifact ? [shown] : [];
}

// Every line to show. READ: null while the other tools were not read, or where they are not (a project's own page).
export function allLines(lines: ChecklistLine[], read: TasksRead | null): ShownLine[] {
  const own = lines.filter((line) => !line.source);
  const linked = new Map(lines.filter((line) => line.source).map((line) => [outsideKey(line.source, line.outsideId), line]));
  const tasks = read?.tasks ?? [];
  const listed = new Set(tasks.map((task) => outsideKey(task.source, task.id)));
  const whole = (source: string) => read?.sources.some((one) => one.source === source && (one.state === 'absent' || (one.state === 'ok' && !one.more))) ?? false;
  return [
    ...own,
    ...tasks.map((task) => shownTask(task, linked.get(outsideKey(task.source, task.id)))),
    ...[...linked].filter(([key]) => !listed.has(key)).flatMap(([, line]) => unlisted(line, whole(line.source))),
  ];
}

// READ as the clicks still on their way will leave it (DONE by key): a line moves at once, and comes back if refused.
export function withClicks(read: TasksRead | null, clicks: Record<string, boolean>, now: number): TasksRead | null {
  if (!read || !Object.keys(clicks).length) return read;
  return { ...read, tasks: read.tasks.map((task) => {
    const done = clicks[outsideKey(task.source, task.id)];
    return done === undefined || done === task.done ? task : { ...task, done, doneAt: done ? now : null };
  }) };
}

export const DUE_GROUPS = ['late', 'today', 'week', 'later', 'none'] as const;
export type DueGroup = (typeof DUE_GROUPS)[number];
// The group of a line due on DUE, NOW in ms: the week ends on Sunday.
export function dueGroup(due: string, now: number): DueGroup {
  if (!due) return 'none';
  const days = daysTo(due, now);
  if (days <= 0) return days < 0 ? 'late' : 'today';
  return days <= (7 - new Date(now).getDay()) % 7 ? 'week' : 'later';
}

export type Sections = { running: ShownLine[]; due: { group: DueGroup; lines: ShownLine[] }[]; done: ShownLine[] };
export function sectionsOf(lines: ShownLine[], now: number): Sections {
  const { running, todo, done } = groupsOf(lines);
  return { running, done, due: DUE_GROUPS.map((group) => ({ group, lines: todo.filter((line) => dueGroup(line.due, now) === group) })).filter((one) => one.lines.length) };
}

// What the Home counts: due today or late, and due tomorrow, whoever has them aside.
export function countsOf(lines: ShownLine[], now: number): { today: number; tomorrow: number } {
  const days = lines.filter((line) => line.state === 'todo' && line.due).map((line) => daysTo(line.due, now));
  return { today: days.filter((one) => one <= 0).length, tomorrow: days.filter((one) => one === 1).length };
}

// The places lines come from, to filter them by: a project of omac by its root, else a place of another tool.
export const placeKey = (line: ShownLine) => line.root || (line.place ? `${line.source}/${line.place}` : '');
