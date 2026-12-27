// omac — the writes of a project's checklist (#2108): each is answered by the Core with the line as it is now
// (packages/code/core/checklist.ts), shown at once. A tick and a removal offer Undo.
import { api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { domains, keepChecklist } from '@omac/cockpit/web/data.ts';
import { aboutDemo } from '@omac/cockpit/web/demo.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { titleAndNote, withLine } from './checklistLines.ts';

type Verb = 'add' | 'edit' | 'tick' | 'remove' | 'restore' | 'hand' | 'take';
// The write VERB asked of the Core: the line it gives back, null when it refused it or did not answer, a message saying why.
async function write(verb: Verb, body: Record<string, unknown>): Promise<ChecklistLine | null> {
  const answer = await api<{ ok: boolean; output?: string; line?: ChecklistLine }>(`/api/checklist/${verb}`, body)
    .catch((error: unknown): { ok: boolean; output?: string; line?: ChecklistLine } => ({ ok: false, output: noAnswer(error) }));
  if (!answer.ok || !answer.line) {
    toast(answer.output ? t('checklist.failed_why', { reason: answer.output }) : t('checklist.failed'), true);
    return null;
  }
  const state = domains.get().checklist;
  if (state) keepChecklist(withLine(state, answer.line));
  return answer.line;
}

// A line the companion wrote, taken back from its chat.
export const removeWritten = (id: number) => write('remove', { id });

export type Hands = 'user' | 'companion' | 'agent';
export type ChecklistOps = {
  add: (title: string, due: string) => Promise<boolean>;
  edit: (line: ChecklistLine, change: { title?: string; note?: string; due?: string }) => Promise<boolean>;
  tick: (line: ChecklistLine, done: boolean) => Promise<boolean>; remove: (line: ChecklistLine) => Promise<boolean>;
  hand: (line: ChecklistLine, to: Hands) => Promise<boolean>; take: (line: ChecklistLine) => Promise<boolean>;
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
      const answered = await ask('tick', { id: line.id, done });
      if (answered && done) toast(t('checklist.ticked'), false, undoing('tick', { id: line.id, done: false }));
      return !!answered;
    },
    remove: async (line) => {
      const answered = await ask('remove', { id: line.id });
      if (answered) toast(t('checklist.removed'), false, undoing('restore', { id: line.id }));
      return !!answered;
    },
    hand: async (line, to) => {
      const answered = await ask('hand', { id: line.id, to });
      if (answered && to !== 'user') toast(to === 'agent' ? t('checklist.handed_agent') : t('checklist.handed_companion'));
      return !!answered;
    },
    take: async (line) => !!(await ask('take', { id: line.id })),
    more: async () => {
      const answer = await api<{ ok: boolean; lines?: ChecklistLine[] }>(`/api/checklist/done?root=${encodeURIComponent(root)}`).catch(() => null);
      if (!answer?.lines) toast(t('checklist.failed'), true);
      return answer?.lines ?? null;
    },
  };
};
