// The review of an agent's plan (#1057): its steps as a draft you rename, reorder, remove and add to, and the Markdown sent
// back to the agent when you launch it. Pure: PlanReview.tsx draws it, the Core cut the plan (core/conversation/planSteps.ts).

import type { Message, PlanOutline } from './conversation/types.ts';
import { clientKey, moveItem } from './draftList.ts';

export type StepDraft = { key: string; title: string; body: string; from: number | null };

export const fromOutline = (outline: PlanOutline): StepDraft[] => outline.steps.map((step, at) => ({ key: clientKey(), title: step.title, body: step.body, from: at }));

const indexOf = (draft: { key: string }[], key: string) => draft.findIndex((step) => step.key === key);

export const rename = (draft: StepDraft[], key: string, title: string): StepDraft[] => draft.map((step) => (step.key === key ? { ...step, title } : step));
export const remove = (draft: StepDraft[], key: string): StepDraft[] => draft.filter((step) => step.key !== key);
export const add = (draft: StepDraft[]): StepDraft[] => [...draft, { key: clientKey(), title: '', body: '', from: null }];
export const move = (draft: StepDraft[], key: string, offset: number): StepDraft[] => moveItem(draft, indexOf(draft, key), offset);

/** The step dragged onto another's place (any list keyed by `key`: a batch's items too). */
export function reorder<T extends { key: string }>(draft: T[], key: string, over: string): T[] {
  const from = indexOf(draft, key);
  const to = indexOf(draft, over);
  if (from < 0 || to < 0 || from === to) return draft;
  const next = [...draft];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** The steps that will be sent: an added one left without a title is not a step. */
export const kept = (draft: StepDraft[]): StepDraft[] => draft.filter((step) => step.from !== null || step.title.trim() !== '');

const titleOf = (step: StepDraft) => step.title.trim();

/** What you changed, one line each, in the order of the plan: what the agent reads under « Reviewer notes ». */
export function changes(outline: PlanOutline, draft: StepDraft[]): string[] {
  const steps = kept(draft);
  const lines: string[] = [];
  outline.steps.forEach((step, at) => {
    if (!steps.some((each) => each.from === at)) lines.push(`Step ${at + 1} removed: ${step.title}`);
  });
  steps.forEach((step, at) => {
    if (step.from === null) lines.push(`Step ${at + 1} added: ${titleOf(step)}`);
    else if (titleOf(step) !== outline.steps[step.from].title) lines.push(`Step ${at + 1} renamed: ${outline.steps[step.from].title} → ${titleOf(step)}`);
  });
  const survivors = steps.flatMap((step) => (step.from === null ? [] : [step.from]));
  if (survivors.some((from, at) => at > 0 && from < survivors[at - 1])) lines.push('Steps reordered');
  return lines;
}

export const edited = (outline: PlanOutline, draft: StepDraft[]): boolean => changes(outline, draft).length > 0;

const indented = (body: string) => body.split('\n').map((line) => (line ? `   ${line}` : line)).join('\n');

/** The plan as you left it: its text with the steps rewritten, a short list of your changes at the top, the agent told to follow them. */
export function planMarkdown(outline: PlanOutline, draft: StepDraft[]): string {
  const steps = kept(draft);
  const notes = changes(outline, draft);
  const review = notes.length
    ? `## Reviewer notes\n${notes.map((line) => `- ${line}`).join('\n')}\n\nThe steps below are the plan as the reviewer left it: follow them, in this order, as your work list.\n\n`
    : '';
  if (outline.style === 'list') {
    const items = steps.map((step, at) => `${at + 1}. ${titleOf(step)}${step.body ? `\n${indented(step.body)}` : ''}`);
    return `${review}${outline.before}${items.join('\n')}\n${outline.after}`;
  }
  const marks = '#'.repeat(outline.level);
  const sections = steps.map((step, at) => `${marks} ${at + 1}. ${titleOf(step)}${step.body ? `\n\n${step.body}` : ''}`);
  return `${review}${outline.before}${sections.join('\n\n')}\n${outline.after ? `\n${outline.after}` : ''}`;
}

export type PendingPlan = { id: string; text: string; outline: PlanOutline };

/** The plan the agent waits on but never sent (#1722): its last message is an ExitPlanMode the Core found no plan for, its id. */
export function unreadablePlan(messages: Message[]): string {
  const last = messages[messages.length - 1];
  return last && last.text === 'ExitPlanMode' && !last.failed && last.planUnreadable && !last.plan ? String(last.id) : '';
}

/** The plan the agent waits on: its last message is an ExitPlanMode with a plan the Core could cut into steps. */
export function pendingPlan(messages: Message[]): PendingPlan | null {
  const last = messages[messages.length - 1];
  if (!last || last.text !== 'ExitPlanMode' || last.failed || !last.plan || !last.planSteps) return null;
  return { id: String(last.id), text: last.plan, outline: last.planSteps };
}
