// omac — « My tasks » and the tools its tasks come from (#2109, docs/ARCHITECTURE.md § « Mes tâches »). A source is a tool that
// keeps tasks of the user's own: it reads them and closes one, no more; the page, the routes and omac.db know a task by its
// source and its id there. Asana is the only one. A task is closed there by the user's click alone (closeTask, its route in
// routes.ts); what an agent says of the work it was handed goes to its line (checklist.ts) and never here.

import type { DatabaseSync } from 'node:sqlite';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { resourcesOf } from '@omac/base/projectResources.ts';
import { ASANA_TASKS } from '@omac/conversation/asanaTasks.ts';
import type { Vault } from '@omac/conversation/credentials.ts';
import { SourceError } from '@omac/conversation/sourceCards.ts';
import { failureCause, type FailureCause } from '@omac/conversation/sources.ts';
import { Refused, handOutside, outsideClosed, outsideHeld, outsideLines, outsideReopened, type Hands, type Line } from './checklist.ts';

// PLACE: where it is kept there (an Asana project); ROOT: the project of omac linked to that place, '' for none.
export type OutsideTask = { source: string; id: string; title: string; note: string; due: string; link: string; place: string; root: string; done: boolean; doneAt: number | null };
type Found = Omit<OutsideTask, 'source' | 'root' | 'place'> & { place: { id: string; name: string } | null };
// STATE: absent without an account; error when it could not be read now, its tasks then those of AT (null: never read).
export type SourceState = { source: string; state: 'absent' | 'ok' | 'error'; at: number | null; more: boolean; error: string; cause?: FailureCause };
export type TaskSource = {
  read: (vault: Vault, now: number, again: boolean) => Promise<Omit<SourceState, 'source'> & { tasks: Found[] }>;
  setDone: (vault: Vault, id: string, done: boolean, now: () => number) => Promise<void>;
};

// Each by its name, which is also the kind of the project resource that links one of its places to a project of omac.
const SOURCES: Record<string, TaskSource> = {
  asana: {
    read: async (vault, now, again) => {
      const { tasks, ...state } = await ASANA_TASKS.read(vault, now, again);
      return { ...state, tasks: tasks.map(({ gid, name, project, ...task }) => ({ ...task, id: gid, title: name, place: project && { id: project.gid, name: project.name } })) };
    },
    setDone: ASANA_TASKS.setDone,
  },
};

const sourceNamed = (name: string): TaskSource => {
  if (!Object.hasOwn(SOURCES, name)) throw new Refused(`source: ${Object.keys(SOURCES).join(', ')}, not ${name}`);
  return SOURCES[name];
};

const placesOf = (db: DatabaseSync, source: string) =>
  new Map(declaredProjects(db).reverse().flatMap(({ root }) => resourcesOf(db, root).filter((one) => one.kind === source).map((one) => [one.ref, root] as const)));

// The lines of tasks closed in their tool, or gone from the user's there (WHOLE: they were all read), wait for nothing more.
function settle(db: DatabaseSync, source: string, tasks: Found[], whole: boolean, now: number) {
  const known = new Map(tasks.map((task) => [task.id, task]));
  for (const line of outsideLines(db)) {
    if (line.source !== source || line.closedAt !== null || line.state === 'todo' || (line.handedAt ?? 0) > now) continue;
    const task = known.get(line.outsideId);
    if (task ? task.done : whole) outsideClosed(db, source, line.outsideId, now);
  }
}

export type MyTasks = { tasks: OutsideTask[]; sources: SourceState[] };
export async function myTasks(vault: Vault, now: number, again = false, sources: Record<string, TaskSource> = SOURCES): Promise<MyTasks> {
  const read = await Promise.all(Object.entries(sources).map(async ([source, { read }]) => ({ source, ...(await read(vault, now, again)) })));
  return {
    sources: read.map(({ tasks: _tasks, ...state }) => state),
    tasks: read.flatMap(({ source, state, more, tasks }) => {
      settle(vault.db, source, tasks, state === 'ok' && !more, now);
      const places = placesOf(vault.db, source);
      return tasks.map((task) => ({ ...task, source, place: task.place?.name ?? '', root: (task.place && places.get(task.place.id)) ?? '' }));
    }),
  };
}

// Handed as « My tasks » shows it now: in its own project, else in ROOT, the one picked with it.
export async function handTask(vault: Vault, { source, id, to, root = '' }: { source: string; id: string; to: Hands; root?: string }, now: number): Promise<Line> {
  sourceNamed(source);
  const task = (await myTasks(vault, now)).tasks.find((one) => one.source === source && one.id === id);
  if (!task || task.done) throw new Refused(task ? 'the task is closed' : 'the task is not one of yours any more');
  return handOutside(vault.db, { ...task, root: task.root || root }, to, now);
}

// Why a task could not be closed or opened again: its key refused, the task not the user's to change, wait, or no answer.
export type CloseFailure = FailureCause | 'denied';
export const closeFailure = (error: unknown): CloseFailure => (error instanceof SourceError && [403, 404].includes(error.status) ? 'denied' : failureCause(error));

// The user's click on the box of a task: closed in its tool first, then its line, if it was handed; a stop in between is
// caught at the next read (settle).
export async function closeTask(vault: Vault, { source, id, done }: { source: string; id: string; done: boolean }, now: () => number): Promise<Line | null> {
  const tool = sourceNamed(source);
  const held = done ? outsideHeld(vault.db, source, id) : '';
  if (held) throw new Refused(`${held}: take it back first`);
  await tool.setDone(vault, id, done, now);
  return (done ? outsideClosed : outsideReopened)(vault.db, source, id, now());
}
