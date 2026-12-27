// What a card shows before the state catches up (#621, #1041), in one place, from the click on: a ship or a merge
// shows the card where the action leaves it, a clean or a discard takes it out of the list, a push shows its branch
// pushed. Each is bound to its job by id as soon as the job shows and kept while that job runs; a failed job puts the
// card back as it was (jobNotices.ts says why, once, with a retry), a done one waits for the state to confirm it
// (moves.ts's rules, the only ones).
import { useEffect } from 'react';
import { domains, jobs, link } from '@omac/cockpit/web/data.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { taskKeys } from '@omac/cockpit/web/model.ts';
export { closesByLook, look, settle } from '@omac/cockpit/web/seen.ts';
import { COMMITS, HIDES, PUSHES, SETTLED, type Mark, commitConfirmed, markEnded, moveEnded, pushConfirmed } from './moves.ts';
import type { Job } from '@omac/cockpit/web/types.ts';
import { MOVES, back, ui } from '@omac/cockpit/web/ui.ts';
import { shown } from '@omac/cockpit/web/address.ts';

type MarkKind = 'cleaning' | 'pushing' | 'committing';
const marks: Record<MarkKind, Map<string, Mark>> = { cleaning: new Map(), pushing: new Map(), committing: new Map() };

export function startMove(path: string, from: string, verb: string): () => void {
  const to = SETTLED[verb] ?? MOVES[verb];
  if (!to) return () => {};
  ui.set({ moves: { ...ui.get().moves, [path]: { to, from, at: Date.now() } } });
  return () => dropMove(path);
}

export function dropMove(path: string) {
  const { [path]: _gone, ...rest } = ui.get().moves;
  ui.set({ moves: rest });
}

function startMark(kind: MarkKind, key: string): () => void {
  marks[kind].set(key, { at: Date.now() });
  if (kind === 'cleaning' && shown().task === key) back();
  if (!ui.get()[kind].includes(key)) ui.set({ [kind]: [...ui.get()[kind], key] });
  return () => stopMark(kind, key);
}

function stopMark(kind: MarkKind, key: string) {
  marks[kind].delete(key);
  if (ui.get()[kind].includes(key)) ui.set({ [kind]: ui.get()[kind].filter((known) => known !== key) });
}

// A clean, a discard or an issue closed: the card leaves the list at once.
export const startCleaning = (key: string) => startMark('cleaning', key);
// A push: the card shows its branch pushed at once.
export const startPushing = (key: string) => startMark('pushing', key);
// A commit: the card shows its tree clean at once.
export const startCommitting = (key: string) => startMark('committing', key);

// The task a job of a move acts on, by the card keys it names.
const movedTask = (job: Job) => (SETTLED[job.verb] ? (domains.get().tasks.find((task) => taskKeys(task).includes(job.key)) ?? null) : null);

const markKind = (verb: string): MarkKind | null => (HIDES.includes(verb) ? 'cleaning' : PUSHES.includes(verb) ? 'pushing' : COMMITS.includes(verb) ? 'committing' : null);

// A running job seen for the first time: what its card shows is made here when the action came from elsewhere
// (another device, the loop, a retry), and carries the job's id from now on. The last action asked on a card wins.
export function bindJob(job: Job) {
  if (job.state !== 'running') return;
  const task = movedTask(job);
  if (task) {
    const move = ui.get().moves[task.path];
    const bound = move?.job ? jobs.get().list.find((known) => known.id === move.job) : undefined;
    const newer = !bound || Number(job.started) >= Number(bound.started);
    if (!move || move.done || (move.job && move.job !== job.id && newer)) startMove(task.path, task.stage, job.verb);
    const known = ui.get().moves[task.path];
    if (known && !known.job) ui.set({ moves: { ...ui.get().moves, [task.path]: { ...known, job: job.id } } });
  }
  const kind = markKind(job.verb);
  if (!kind) return;
  if (!ui.get()[kind].includes(job.key)) startMark(kind, job.key);
  const mark = marks[kind].get(job.key);
  if (mark && !mark.job) marks[kind].set(job.key, { ...mark, job: job.id });
}

// What JOB, by its id, shows on its card.
export function boundTo(job: Job): { moved: string | null; quick: boolean } {
  const moved = Object.entries(ui.get().moves).find(([, move]) => move.job === job.id)?.[0] ?? null;
  const quick = Object.values(marks).some((kind) => [...kind.values()].some((mark) => mark.job === job.id));
  return { moved, quick };
}

// JOB ended: done, its move is marked done and waits for the state; failed, its card goes back to what the state says.
export function endJob(job: Job) {
  const { moved } = boundTo(job);
  if (job.state === 'done' && moved) ui.set({ moves: { ...ui.get().moves, [moved]: { ...ui.get().moves[moved], done: true } } });
  if (job.state !== 'failed') return;
  if (moved) dropMove(moved);
  for (const kind of Object.keys(marks) as MarkKind[]) {
    for (const [key, mark] of marks[kind]) if (mark.job === job.id) stopMark(kind, key);
  }
}

// What the state confirmed, or what waited too long, is forgotten.
export function expireOptimistic(now = Date.now()) {
  const tasks = new Map(domains.get().tasks.map((task) => [task.path, task]));
  const list = jobs.get().list;
  const moves = ui.get().moves;
  const kept = Object.fromEntries(Object.entries(moves).filter(([path, move]) => !moveEnded(move, tasks.get(path), list, now)));
  if (Object.keys(kept).length !== Object.keys(moves).length) ui.set({ moves: kept });
  const issues = new Set(domains.get().backlog.map((issue) => `${issue.root}#${issue.number}`));
  for (const key of ui.get().cleaning) {
    const mark = marks.cleaning.get(key) ?? { at: 0 };
    if (markEnded(mark, !tasks.has(key) && !issues.has(key), list, now)) stopMark('cleaning', key);
  }
  for (const key of ui.get().pushing) {
    const mark = marks.pushing.get(key) ?? { at: 0 };
    if (markEnded(mark, pushConfirmed(tasks.get(key)), list, now)) stopMark('pushing', key);
  }
  for (const key of ui.get().committing) {
    const mark = marks.committing.get(key) ?? { at: 0 };
    if (markEnded(mark, commitConfirmed(tasks.get(key)), list, now)) stopMark('committing', key);
  }
}

domains.subscribe(() => expireOptimistic());
jobs.subscribe(() => expireOptimistic());
setInterval(() => expireOptimistic(), 60000);

// What was taken out of its list on a click is forgotten once the state no longer lists it.
export function useSettledMoves() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const online = useSelector(link, (state) => state.online);
  useEffect(() => {
    const { cleaning } = ui.get();
    const { backlog } = domains.get();
    const gone = cleaning.filter((key) => !tasks.some((task) => task.path === key) && !backlog.some((issue) => `${issue.root}#${issue.number}` === key));
    if (gone.length) ui.set({ cleaning: cleaning.filter((path) => !gone.includes(path)) });
  }, [tasks, online]);
}
