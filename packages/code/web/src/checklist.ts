// omac — the writes of a project's checklist (#2108): each is answered by the Core with the line as it is now
// (packages/code/core/checklist.ts), shown at once. A tick and a removal offer Undo. A line that is a task of another tool
// (Asana, #2109) is closed there: it moves as you click, and comes back saying why when the tool did not take it.
import { useQuery } from '@tanstack/react-query';
import { api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { domains, keepChecklist } from '@omac/cockpit/web/data.ts';
import { aboutDemo } from '@omac/cockpit/web/demo.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { MINUTE_MS, queryClient } from '@omac/cockpit/web/query.ts';
import { createStore } from '@omac/cockpit/web/store.ts';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { titleAndNote, withLine } from './checklistLines.ts';
import { type FailureCause, type ShownLine, type TasksRead, lineKey, withClicks } from './myTasks.ts';

type Verb = 'add' | 'edit' | 'tick' | 'remove' | 'restore' | 'hand' | 'take';
// The write VERB asked of the Core: the line it gives back, null when it refused it or did not answer, a message saying why.
const write = (verb: Verb, body: Record<string, unknown>) => written(`/api/checklist/${verb}`, body);
async function written(route: string, body: Record<string, unknown>): Promise<ChecklistLine | null> {
  const answer = await api<{ ok: boolean; output?: string; line?: ChecklistLine }>(route, body)
    .catch((error: unknown): { ok: boolean; output?: string; line?: ChecklistLine } => ({ ok: false, output: noAnswer(error) }));
  if (!answer.ok || !answer.line) {
    toast(answer.output ? t('checklist.failed_why', { reason: answer.output }) : t('checklist.failed'), true);
    return null;
  }
  kept(answer.line);
  return answer.line;
}
function kept(line: ChecklistLine) {
  const state = domains.get().checklist;
  if (state) keepChecklist(withLine(state, line));
}

// ---- The tasks of other tools

export const TOOLS: Record<string, string> = { asana: 'Asana' };
export const toolOf = (source: string) => TOOLS[source] ?? source;

const MY_TASKS = ['mytasks'];
const FAILED_AGAIN_MS = MINUTE_MS;
async function readTasks(again = false): Promise<TasksRead> {
  const answer = await api<{ ok?: boolean } & TasksRead>(`/api/mytasks${again ? '?fresh=1' : ''}`);
  if (!answer.ok) throw new Error('no answer');
  return { tasks: answer.tasks, sources: answer.sources };
}
// The tasks of the user's other tools, read while a page that shows them is open (the Core keeps them five minutes).
export const useTasksRead = () => useQuery({
  queryKey: MY_TASKS, queryFn: () => readTasks(), staleTime: MINUTE_MS, refetchOnWindowFocus: true,
  refetchInterval: (query) => (query.state.error || query.state.data?.sources.some((one) => one.state === 'error') ? FAILED_AGAIN_MS : 5 * MINUTE_MS),
});
export async function readTasksAgain(): Promise<void> {
  const read = await readTasks(true).catch(() => null);
  if (read) queryClient.setQueryData(MY_TASKS, read);
  const failed = read?.sources.find((one) => one.state === 'error');
  if (!read || failed) toast(t('mytasks.again_failed', { tool: toolOf(failed?.source ?? 'asana') }), true);
  else for (const one of read.sources) if (one.state === 'ok') toast(t('mytasks.again_ok', { tool: toolOf(one.source) }));
}

// The document to open as its project's page of Artifacts does (« My tasks »), by its id.
export const documentAsked = createStore({ id: 0 });

// The clicks on their way, by line (true: to close), and why the last one of a line was not taken.
export const clicks = createStore<{ done: Record<string, boolean>; failed: Record<string, string> }>({ done: {}, failed: {} });
const without = <T,>(all: Record<string, T>, key: string) => Object.fromEntries(Object.entries(all).filter(([one]) => one !== key));

type CloseFailure = FailureCause | 'denied';
const WHY: Record<CloseFailure, (tool: string) => string> = {
  denied: (tool) => t('mytasks.why.denied', { tool }), refused: (tool) => t('mytasks.why.refused', { tool }), quota: (tool) => t('mytasks.why.quota', { tool }), unreachable: (tool) => t('mytasks.why.unreachable', { tool }),
};
// LINE closed in its tool, or open again there. It moves at once; not taken, it comes back and says why, and the tool is
// asked again, as it may have done it all the same.
export async function closeOutside(line: ShownLine, done: boolean): Promise<boolean> {
  const [key, tool] = [lineKey(line), toolOf(line.source)];
  clicks.set({ done: { ...clicks.get().done, [key]: done }, failed: without(clicks.get().failed, key) });
  await queryClient.cancelQueries({ queryKey: MY_TASKS });
  const answer = await api<{ ok: boolean; output?: string; cause?: CloseFailure; line?: ChecklistLine | null }>('/api/mytasks/close', { source: line.source, id: line.outsideId, done })
    .catch((): { ok: boolean; output?: string; cause?: CloseFailure; line?: ChecklistLine | null } => ({ ok: false, cause: 'unreachable' }));
  if (answer.ok) {
    queryClient.setQueryData<TasksRead>(MY_TASKS, (read) => withClicks(read ?? null, { [key]: done }, Date.now() / 1000) ?? undefined);
    if (answer.line) kept(answer.line);
  }
  clicks.set({ done: without(clicks.get().done, key) });
  if (answer.ok) toast(done ? t('mytasks.closed', { tool }) : t('mytasks.reopened', { tool }), false, done ? { label: t('checklist.undo'), run: () => void closeOutside(line, false) } : null);
  else {
    const reason = answer.cause ? WHY[answer.cause](tool) : answer.output || t('mytasks.why.unreachable', { tool });
    const failed = done ? t('mytasks.still_open', { reason }) : t('mytasks.still_closed', { reason });
    clicks.set({ failed: { ...clicks.get().failed, [key]: failed } });
    toast(failed, true);
    void queryClient.invalidateQueries({ queryKey: MY_TASKS });
  }
  return answer.ok;
}

// A line the companion wrote, taken back from its chat.
export const removeWritten = (id: number) => write('remove', { id });

export type Hands = 'user' | 'companion' | 'agent';
export type ChecklistOps = {
  add: (title: string, due: string) => Promise<boolean>;
  edit: (line: ShownLine, change: { title?: string; note?: string; due?: string }) => Promise<boolean>;
  tick: (line: ShownLine, done: boolean) => Promise<boolean>; remove: (line: ShownLine) => Promise<boolean>;
  // ROOT: the project a task of none is handed in. LEAVE: done, but left open in its tool.
  hand: (line: ShownLine, to: Hands, root?: string) => Promise<boolean>; take: (line: ShownLine) => Promise<boolean>; leave: (line: ShownLine) => Promise<boolean>;
  // The done lines the state does not carry.
  more: () => Promise<ChecklistLine[] | null>;
};

export const checklistOps = (root: string): ChecklistOps => {
  const ask = async (verb: Verb, body: Record<string, unknown>) => {
    if (!aboutDemo(root)) return write(verb, body);
    toast(t('files.demo'), true);
    return null;
  };
  const undoing = (verb: Verb, body: Record<string, unknown>) => ({ label: t('checklist.undo'), run: () => void ask(verb, body) });
  return {
    add: async (text, due) => {
      const { title, note } = titleAndNote(text);
      return !!(await ask('add', { root, title, note, due }));
    },
    edit: async (line, change) => !!(await ask('edit', { id: line.id, ...change })),
    tick: async (line, done) => {
      if (line.source) return closeOutside(line, done);
      const answered = await ask('tick', { id: line.id, done });
      if (answered && done) toast(t('checklist.ticked'), false, undoing('tick', { id: line.id, done: false }));
      return !!answered;
    },
    remove: async (line) => {
      const answered = await ask('remove', { id: line.id });
      if (answered) toast(t('checklist.removed'), false, undoing('restore', { id: line.id }));
      return !!answered;
    },
    hand: async (line, to, into) => {
      const answered = line.source ? await written('/api/mytasks/hand', { source: line.source, id: line.outsideId, to, ...(into ? { root: into } : {}) }) : await ask('hand', { id: line.id, to });
      if (answered && to !== 'user') toast(to === 'agent' ? t('checklist.handed_agent') : t('checklist.handed_companion'));
      return !!answered;
    },
    take: async (line) => !!(await ask('take', { id: line.id })),
    leave: async (line) => {
      const answered = await written('/api/mytasks/leave', { id: line.id });
      if (answered) toast(t('mytasks.left', { tool: toolOf(line.source) }));
      return !!answered;
    },
    more: async () => {
      const answer = await api<{ ok: boolean; lines?: ChecklistLine[] }>(`/api/checklist/done?root=${encodeURIComponent(root)}`).catch(() => null);
      if (!answer?.lines) toast(t('checklist.failed'), true);
      return answer?.lines ?? null;
    },
  };
};
