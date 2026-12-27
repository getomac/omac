// omac — the lines of a project's checklist as the page shows them (#2108): in groups, their dates in words, a long text cut
// in a title and a note, and the state once the Core answered a write. Pure.
import type { ChecklistLine, Checklists } from '@omac/cockpit/web/types.ts';

export type Groups = { running: ChecklistLine[]; todo: ChecklistLine[]; done: ChecklistLine[] };

// What runs, the ones that wait on you first; what is to do by its date, the late ones first and the undated last; what is done, the last first.
export function groupsOf(lines: ChecklistLine[]): Groups {
  const of = (state: ChecklistLine['state']) => lines.filter((line) => line.state === state && !line.deleted);
  return {
    running: of('running').sort((a, b) => Number(!!b.waits) - Number(!!a.waits) || (a.handedAt ?? 0) - (b.handedAt ?? 0)),
    todo: of('todo').sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.id - b.id),
    done: of('done').sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0) || b.id - a.id),
  };
}

// LINES with the OLDER done ones read on demand, but those the state has since, or that were REMOVED since.
export function withOlder(lines: ChecklistLine[], older: ChecklistLine[], removed: number[]): ChecklistLine[] {
  const known = new Set([...lines.map((line) => line.id), ...removed]);
  return [...lines, ...older.filter((line) => !known.has(line.id))];
}

const dayOf = (due: string) => {
  const [year, month, day] = due.split('-').map(Number);
  return new Date(year, month - 1, day);
};
// How many days DUE is from NOW (ms), negative once late.
export function daysTo(due: string, now: number): number {
  const today = new Date(now);
  return Math.round((dayOf(due).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
}
// DUE as one says it: yesterday, 3 days ago, today, tomorrow, Friday, 12 Jan.
export function dayWords(due: string, now: number, lang: string): string {
  const days = daysTo(due, now);
  if (days <= 1) return new Intl.RelativeTimeFormat(lang || undefined, { numeric: 'auto' }).format(days, 'day');
  const day = dayOf(due);
  if (days < 7) return day.toLocaleDateString(lang || [], { weekday: 'long' });
  return day.toLocaleDateString(lang || [], { day: 'numeric', month: 'short', ...(day.getFullYear() === new Date(now).getFullYear() || days < 180 ? {} : { year: 'numeric' }) });
}

export const TITLE_MAX = 300;
// A long text pasted as a line: its first words the title, the rest its note.
export function titleAndNote(text: string): { title: string; note: string } {
  const title = [...text];
  if (title.length <= TITLE_MAX) return { title: text, note: '' };
  const head = title.slice(0, TITLE_MAX - 1).join('');
  const cut = head.lastIndexOf(' ') > TITLE_MAX / 2 ? head.lastIndexOf(' ') : head.length;
  return { title: `${head.slice(0, cut)}…`, note: text };
}

// STATE with LINE as the Core just answered it.
export function withLine(state: Checklists, line: ChecklistLine): Checklists {
  const before = state.lines.find((one) => one.id === line.id);
  if (before && before.rev >= line.rev) return state;
  const others = state.lines.filter((one) => one.id !== line.id);
  const moved = Number(line.state === 'done' && !line.deleted) - Number(!!before && before.state === 'done' && !before.deleted);
  const removed = state.removed.filter((id) => id !== line.id);
  return { roots: state.roots, sessions: state.sessions, removed: line.deleted ? [...removed, line.id] : removed, lines: line.deleted ? others : [...others, line], done: { ...state.done, [line.root]: Math.max(0, (state.done[line.root] ?? 0) + moved) } };
}
