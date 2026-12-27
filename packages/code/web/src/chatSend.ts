import { act } from '@omac/cockpit/web/api.ts';
import { refusedPending } from '@omac/cockpit/web/lostPending.ts';
import { companionAsleepSince } from '@omac/cockpit/web/model.ts';
import { settle } from './optimistic.ts';
import { threadsBorn } from './threadReads.ts';
import type { Message, Task } from '@omac/cockpit/web/types.ts';
import { setPending, ui } from '@omac/cockpit/web/ui.ts';
import { within } from '@omac/cockpit/web/within.ts';

// A send the server has not answered after this long shows as not delivered instead of « sending… »
// for ever (a network that stalls); its answer, if it still comes, puts it right.
const SEND_WAIT_MS = 30000;

// What a task's chat says to its agent, here and from the Dashboard: the last message the open conversation shows
// (chatLast, kept by the chat that shows it: what you send is looked for after it) and the send itself. A companion
// asleep (#1689) wakes on its conversation: its message says « waking up… » until it is delivered. THREAD: its thread apart
// the text was written in (#2001); out of every one, the thread it opens is told to the page that waits for it (threadsBorn).
export const chatLast = new Map<string, string | number | null>();

// WHOLE: its answer awaited however late, for a card that comes back only if the send did fail.
export async function sendChat(task: Task, text: string, thread?: string, { whole = false }: { whole?: boolean } = {}) {
  const target = task.agent || task.pane;
  const reply = task.stage === 'toi' && !!target;
  const said = text.trim();
  if (!said && (reply || task.stage !== 'review')) return false;
  const asleep = !!companionAsleepSince(task);
  // The same text not delivered before leaves with this one: its Resend would send it twice.
  const known = (ui.get().pending[task.path] ?? []).filter((message) => message.state !== 'lost' || !!message.held || message.text !== said || message.thread !== thread);
  const pending: Message | null = said
    ? { id: `pending-${Date.now()}`, role: 'user', text: said, time: Date.now() / 1000, state: asleep ? 'waking' : 'sending', after: chatLast.get(task.path) ?? null, ...(thread && { thread }) }
    : null;
  if (pending) setPending(task.path, [...known, pending]);
  const mark = (state: string) =>
    setPending(task.path, (ui.get().pending[task.path] ?? []).map((message) => (message.id === pending?.id ? { ...message, state } : message)));
  let refusal = '';
  const refused = (reason: string) => {
    refusal = reason;
  };
  const answered = (done: string | null) => {
    if (done === null) {
      if (pending) setPending(task.path, refusedPending(ui.get().pending[task.path] ?? [], pending.id, refusal));
      return false;
    }
    if (reply) settle(task);
    if (pending) {
      const word = String(done).trim().split('\n').pop();
      mark(word === 'starting' && asleep ? 'waking' : ['queued', 'starting', 'waiting', 'opening', 'full'].includes(word ?? '') ? word! : 'sent');
    }
    return true;
  };
  const taken = thread ? undefined : (opened: string) => threadsBorn.set({ by: { ...threadsBorn.get().by, [task.path]: opened } });
  const asking = said.startsWith('!')
    ? act('shell', [task.path, said.slice(1)], undefined, { refused })
    : reply ? act('reply', [target, said], undefined, { refused, thread, taken }) : act('feedback', [task.path, said], undefined, { chat: true, refused, thread, taken });
  const first = await within(asking, SEND_WAIT_MS);
  if (!first.late) return answered(first.value);
  if (!pending) return answered(await asking);
  mark('lost');
  if (whole) return answered(await asking);
  void asking.then((done) => {
    if (done !== null) answered(done);
  });
  return true;
}
