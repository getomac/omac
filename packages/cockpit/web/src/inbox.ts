import { projectOrchestrator } from './dashboard.ts';
import type { Task } from './types.ts';

// The inbox (#1085): messages that block nothing, left by a task's agent, an orchestrator or a routine (core/inbox.ts).
export type AuthorKind = 'task' | 'orchestrator' | 'routine' | 'omac';
export type InboxMessage = {
  id: number;
  at: number;
  authorKind: AuthorKind;
  author: string;
  root: string;
  path: string;
  number: number | null;
  title: string;
  body: string;
  files: { name: string }[];
  important: boolean;
  importance?: number;
  dueAt?: number | null;
  error: boolean;
  read: boolean;
  archived: boolean;
  lesson: { id: number; state: string; text: string } | null;
  // The cards of To do this report proposed (#1560), counted by the Core.
  cards?: number;
};

export const AUTHORS: AuthorKind[] = ['task', 'orchestrator', 'routine'];

export const unreadCount = (messages: InboxMessage[]) => messages.filter((message) => !message.read && !message.archived).length;

// The unread first, then the latest first.
export const orderMessages = (messages: InboxMessage[]) =>
  [...messages].sort((left, right) => Number(left.read) - Number(right.read) || right.at - left.at || right.id - left.id);

export const projectOf = (message: InboxMessage, tasks: Task[]) =>
  tasks.find((task) => task.root === message.root)?.project || message.root.split('/').filter(Boolean).pop() || '';

// Where a reply goes: the agent of the task the message came from, the project's companion for any other (its own, a
// routine's report, omac's alert, #1560); the same `feedback` verb as the task's chat. An agent that is gone, or a
// message of no project with a companion, has nobody.
export function replyTarget(message: InboxMessage, tasks: Task[]): Task | null {
  if (message.authorKind === 'task') return tasks.find((task) => task.path === message.path) ?? null;
  return projectOrchestrator(tasks, message.root);
}

// How much of a report a reply quotes: enough for the companion to know what you answer, not a whole page.
export const REPORT_QUOTE_MAX = 2000;

// A reply to the companion, with the report it answers quoted above it: the companion did not write a routine's report or
// omac's alert, and has often forgotten its own. A task's agent wrote its message, and gets your words alone.
export function replyWithReport(message: InboxMessage, text: string): string {
  const body = message.body.trim();
  const cut = body.length > REPORT_QUOTE_MAX ? `${body.slice(0, REPORT_QUOTE_MAX)}…` : body;
  const quoted = [`**${message.title}**`, ...(cut ? ['', ...cut.split('\n')] : [])].map((line) => (line ? `> ${line}` : '>')).join('\n');
  return `${quoted}\n\n${text.trim()}`;
}

// CHAT: said to a companion, as from its chat (a thread of its own where they run apart).
export function replyAction(message: InboxMessage, tasks: Task[], text: string): { verb: 'feedback'; args: string[]; path: string; chat: boolean } | null {
  const target = replyTarget(message, tasks);
  const said = text.trim();
  if (!target || !said) return null;
  return { verb: 'feedback', args: [target.path, message.authorKind === 'task' ? said : replyWithReport(message, said)], path: target.path, chat: message.authorKind !== 'task' };
}
