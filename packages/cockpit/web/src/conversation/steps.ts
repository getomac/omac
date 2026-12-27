// What an agent does, in steps (#2053): each of its calls, and the thinking before it, is a line of the conversation where it
// happens, in groups that what it says, or the card a call leaves, closes. The groups come from the transcript, the same
// after a reload; what the agent does now (Now) adds the step the transcript does not hold yet, which the real one takes the
// place of, by its rank in the group. Pure: AgentSteps draws them.

import { streamSettled } from './chatFilter.ts';
import type { Entry } from './entries.ts';
import { toolSeconds, toolStatus, workSeconds } from './toolCard.ts';
import { type MatrixKind, type NowVerb, nowWords, toolFamily } from './toolMatrix.ts';
import type { Message, Now } from './types.ts';

export type StepVerb = NowVerb | 'think' | 'answer' | 'wait' | 'ask' | 'test';
// passing: shown while it lasts, taken over by the next step or gone, never counted (thinking under way, an answer about to
// begin, a wait on the background).
export type StepState = 'running' | 'passing' | 'done' | 'failed' | 'stopped';
// target: '' when the call names nothing (yet). since: when one under way began; seconds: how long one over took. Epoch seconds.
export type Step = { verb: StepVerb; target: string; kind: MatrixKind; state: StepState; seconds: number | null; since: number | null };
// tools: its calls, for the cards they left, drawn after it. open: the agent is still at it; else it folds in one line.
export type StepGroup = { key: string; steps: Step[]; tools: Message[]; open: boolean; count: number; failed: number; seconds: number | null };

export type LiveWork = {
  now: Now | null;
  // Every message of this conversation or thread, those the chat hides included.
  messages: Message[];
  // Words of the agent are being written under its last entry, not in the transcript yet.
  streaming: boolean;
  // When the thinking just seen began, once the call after it is under way and until the transcript tells it.
  thoughtFrom?: number | null;
  // The chat hides the calls: only the step under way shows.
  hidden?: boolean;
  // When you sent the message TAIL stands under, not in the transcript yet: the agent thinks from there, not from its last answer.
  asked?: number | null;
};

const RUNNER = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|(?:npx\s+|pnpm\s+exec\s+)?(?:jest|vitest|playwright\s+test|mocha)\b|node\s+--test\b|(?:python3?\s+-m\s+)?pytest\b|(?:\.\/)?tests\/run\.sh\b|(?:cargo|go|make|deno)\s+test\b|(?:vendor\/bin\/)?phpunit\b|(?:bundle\s+exec\s+)?rspec\b)/;

/** A command without what only sets its scene: the folder it goes to, the variables given to it. */
export function bareCommand(command: string): string {
  let bare = command.trim();
  for (let before = ''; before !== bare;) {
    before = bare;
    bare = bare.replace(/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/, '').replace(/^(?:env\s+(?:-u\s+\w+\s+)*)?(?:\w+=(?:"[^"]*"|'[^']*'|[^\s;&|]*)\s+)+/, '').replace(/^env\s+(?:-u\s+\w+\s+)+/, '');
  }
  return bare || command.trim();
}

function said(tool: string | undefined, detail: string | undefined): Pick<Step, 'verb' | 'target' | 'kind'> {
  const kind = toolFamily(tool);
  if (tool === 'AskUserQuestion') return { verb: 'ask', target: '', kind: 'wait' };
  const { verb, target } = nowWords(tool, detail);
  if (verb === 'tool') return { verb, target, kind };
  if (!detail?.trim()) return { verb, target: '', kind };
  if (verb !== 'run') return { verb, target, kind };
  const command = bareCommand(target);
  return RUNNER.test(command) ? { verb: 'test', target: '', kind } : { verb, target: command, kind };
}

const passing = (verb: 'think' | 'answer' | 'wait', since: number | null): Step => ({ verb, target: '', kind: verb === 'wait' ? 'wait' : 'think', state: 'passing', seconds: null, since });
const thought = (from: number | null, to: number): Step => ({ verb: 'think', target: '', kind: 'think', state: 'done', seconds: from === null ? null : Math.max(0, to - from), since: from });

function stepOf(tool: Message, live: boolean): Step {
  const status = toolStatus(tool, live);
  return { ...said(tool.text, tool.detail), state: status === 'ok' ? 'done' : status, seconds: toolSeconds(tool, status === 'running' ? 'stopped' : status, 0), since: tool.time ?? null };
}

const later = (a: number | null, b: number | null | undefined) => (typeof b !== 'number' ? a : a === null ? b : Math.max(a, b));

// The bridge tells a call as the transcript writes it, a moment apart (WRITTEN_WITHIN, seconds): whether MESSAGES hold it.
const WRITTEN_WITHIN = 1.5;
const readAlready = (now: Now, messages: Message[]) => messages.some((message) => message.role === 'tool' && message.text === now.tool && (message.time ?? 0) >= now.since - WRITTEN_WITHIN);

// The step under way that no call of STEPS says: none (null) while one of them runs or the agent writes. SINCE: the last moment
// something ended; SPOKE: its last act is what it said, after which only its own activity says it goes on.
function underWay({ now, messages }: LiveWork, running: boolean, since: number | null, spoke: boolean): Step | null {
  const fresh = !!now && !now.settling && !streamSettled(messages, now.since);
  if (fresh && now.kind === 'text') return now.text ? null : passing('answer', now.since);
  if (fresh && now.kind === 'waiting') return running ? null : passing('wait', now.since);
  if (fresh && now.kind === 'tool' && !readAlready(now, messages)) return { ...said(now.tool, now.detail), state: 'running', seconds: null, since: now.since };
  if (running || (spoke && !fresh)) return null;
  return passing('think', fresh && now.kind === 'thinking' ? now.since : since);
}

/**
 * The groups of steps of ENTRIES, by the index of the entry each comes after, in order; TAIL, the one that stands after what
 * the agent is writing or what you just sent (its KEY then given). WORK: null when the agent is at rest. LEAVES: a call whose card
 * stays in the conversation: it closes its group, several in a row together.
 */
export function stepGroups(entries: Entry[], work: LiveWork | null, leaves: (tool: Message) => boolean, tailKey = ''): { byEntry: Map<number, StepGroup[]>; tail: StepGroup | null } {
  const byEntry = new Map<number, StepGroup[]>();
  let moment: number | null = null;
  let before = 'start';
  const lastIndex = entries.length - 1;
  const group = (key: string, steps: Step[], tools: Message[], open: boolean): StepGroup => {
    const counted = steps.filter((step) => step.state !== 'passing');
    const spans = [...tools.filter((tool) => typeof tool.ended === 'number'), ...counted.filter((step) => step.verb === 'think' && step.since !== null).map((step): Message => ({ role: 'tool', text: '', time: step.since!, ended: step.since! + (step.seconds ?? 0) }))];
    const seconds = spans.length ? workSeconds(spans, Math.max(...spans.map((span) => span.ended!)), false) : null;
    return { key, steps, tools, open: open || steps.some((step) => step.state === 'running'), count: counted.length, failed: counted.filter((step) => step.state === 'failed').length, seconds };
  };
  // What is under way goes on in the last entry's last group, unless words or a message of yours stand after it.
  const joins = !!work && !work.streaming && !tailKey && !work.hidden;
  let spoke = false;
  entries.forEach((entry, index) => {
    const id = String(entry.message.id ?? entry.tools[0]?.id ?? index);
    const words = entry.kind !== 'agent' || !!entry.message.text;
    if (words) moment = later(moment, entry.message.time);
    const anchor = words ? id : before;
    if (words) before = id;
    const last = index === lastIndex;
    const runs: Message[][] = [];
    entry.tools.forEach((tool, at) => {
      if (!at || (leaves(entry.tools[at - 1]) && !leaves(tool))) runs.push([]);
      runs[runs.length - 1].push(tool);
    });
    const groups = runs.map((tools, at): [Step[], Message[], string] => {
      const steps: Step[] = [];
      for (const tool of tools) {
        if (typeof tool.thought === 'number') {
          steps.push(thought(moment, tool.thought));
          moment = later(moment, tool.thought);
        }
        steps.push(stepOf(tool, !!work && last));
        moment = later(moment, typeof tool.ended === 'number' ? tool.ended : tool.time);
      }
      return [steps, tools, `${anchor}:${at}`];
    });
    if (last) spoke = entry.kind === 'agent' && !!entry.message.text && !entry.tools.length;
    if (last && joins && entry.kind !== 'you') {
      const running = groups.some(([steps]) => steps.some((step) => step.state === 'running'));
      const step = underWay(work, running, moment, spoke);
      if (step) {
        const held = groups[groups.length - 1];
        const closed = !held || leaves(held[1][held[1].length - 1]);
        const into: [Step[], Message[], string] = closed ? [[], [], `${anchor}:${groups.length}`] : held;
        if (closed) groups.push(into);
        if (step.state === 'running' && typeof work.thoughtFrom === 'number' && !entry.tools.some((tool) => (tool.thought ?? 0) >= work.thoughtFrom!)) into[0].push(thought(work.thoughtFrom, step.since ?? work.thoughtFrom));
        into[0].push(step);
      }
    }
    if (groups.length) byEntry.set(index, groups.map(([steps, tools, key], at) => group(key, steps, tools, !!work && last && joins && at === groups.length - 1)));
  });
  const yours = lastIndex < 0 || entries[lastIndex].kind === 'you';
  if (!work || (joins && !yours)) return { byEntry, tail: null };
  const held = work.hidden ? work.messages[work.messages.length - 1] : undefined;
  const hiddenCall = held?.role === 'tool' && typeof held.ended !== 'number' ? stepOf(held, true) : null;
  const step = hiddenCall ?? underWay(work, false, tailKey ? later(moment, work.asked) : moment, (spoke || work.streaming) && !tailKey);
  if (!step) return { byEntry, tail: null };
  const steps = step.state === 'running' && !hiddenCall && !work.hidden && typeof work.thoughtFrom === 'number' ? [thought(work.thoughtFrom, step.since ?? work.thoughtFrom), step] : [step];
  return { byEntry, tail: group(`${tailKey || (work.streaming ? `${before}:written` : before)}:0`, steps, [], true) };
}

/** How many steps show at once while the agent works. */
export const STEPS_SHOWN = 4;
/** How many dots the folded line shows, the last ones. */
export const DOTS_SHOWN = 8;

/** The steps that show, by their rank, oldest first: those under way, then the latest. EARLIER counts the others, RUNNING of them. */
export function shownSteps(steps: Step[], max = STEPS_SHOWN): { shown: number[]; earlier: number; running: number } {
  const active = (step: Step) => step.state === 'running' || step.state === 'passing';
  const ranks = steps.map((_, rank) => rank);
  const shown = [...ranks.filter((rank) => active(steps[rank])).reverse(), ...ranks.filter((rank) => !active(steps[rank])).reverse()].slice(0, max).sort((a, b) => a - b);
  const rest = ranks.filter((rank) => !shown.includes(rank));
  return { shown, earlier: rest.length, running: rest.filter((rank) => active(steps[rank])).length };
}


/**
 * The key each group is drawn under, kept while the agent is at it: the group under way changes its name when your message is
 * confirmed or the words written above it are read from the transcript, and goes on in place.
 */
export class StepKeys {
  private drawn = new Map<string, string>();
  private under: string | null = null;

  read(groups: StepGroup[]): (group: StepGroup) => string {
    const open = [...groups].reverse().find((group) => group.open)?.key ?? null;
    if (open !== null && this.under !== null && open !== this.under && !this.drawn.has(open) && !groups.some((group) => group.key === this.under)) {
      this.drawn.set(open, this.drawn.get(this.under) ?? this.under);
    }
    this.under = open;
    return (group) => `steps-${this.drawn.get(group.key) ?? group.key}`;
  }
}

type Thinking = { since: number };
/**
 * When the thinking just seen began, by the activity NOW, HELD from one render to the next: kept through the call that
 * follows it, until MESSAGES hold that call and tell it themselves.
 */
export function heldThinking(held: Thinking | null, now: Now | null, messages: Message[]): Thinking | null {
  if (now?.kind === 'thinking') return held ?? { since: now.since };
  if (now?.kind !== 'tool' || !held) return null;
  return messages.some((message) => message.role === 'tool' && (message.time ?? 0) > held.since) ? null : held;
}
