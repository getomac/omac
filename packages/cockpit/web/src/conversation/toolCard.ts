// The display rules of a tool card (#1058): what a tool call of the agent looks like in the chat, from what the
// transcript's reader kept of it (core/conversation/transcript.ts: time, ended, status, failed, args, result).
// Pure: ToolRun draws what this says.

import type { Message } from './types.ts';

export type ToolStatus = 'running' | 'ok' | 'failed' | 'stopped';

export const TEST_TIMEOUT = 540;
export const RESULT_LINES = 12;
const TEST_COMMAND = /\b(test|tests|jest|vitest|pytest|mocha|phpunit|rspec)\b|tests\/run\.sh/i;

/** How a tool call stands. A call without a result is running only while the agent works on it (live); else it was cut short. */
export function toolStatus(tool: Message, live: boolean): ToolStatus {
  if (tool.failed || tool.status === 'failed') return 'failed';
  if (tool.status === 'ok' || (tool.ended !== undefined && tool.ended !== null)) return 'ok';
  return live ? 'running' : 'stopped';
}

const WAITS_ON_USER = new Set(['ExitPlanMode', 'AskUserQuestion']);

/** A plan to approve or a question asked: the call lasts as long as the user takes to answer, not as the agent works. */
export const waitsOnUser = (tool: Message): boolean => WAITS_ON_USER.has(tool.text);

/** Seconds a call took (done), or has taken so far (running, from NOW in epoch seconds); null without times, when it was cut short or when it waits on the user. */
export function toolSeconds(tool: Message, status: ToolStatus, now: number): number | null {
  if (typeof tool.time !== 'number' || waitsOnUser(tool)) return null;
  if (status === 'running') return Math.max(0, now - tool.time);
  if (status === 'stopped' || typeof tool.ended !== 'number') return null;
  return Math.max(0, tool.ended - tool.time);
}

/** A test command still running past the timeout omac gives it. */
export const isLate = (tool: Message, status: ToolStatus, seconds: number | null, timeout: number): boolean =>
  status === 'running' && seconds !== null && seconds > timeout && TEST_COMMAND.test(`${tool.detail ?? ''} ${tool.args ?? ''}`);

/** "45 s", "1 min 12", "1 h 05" */
export function elapsed(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  if (whole < 3600) return `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, '0')}`;
  return `${Math.floor(whole / 3600)} h ${String(Math.floor((whole % 3600) / 60)).padStart(2, '0')}`;
}

/** "0,4 s", "8 s", "2 min 04": how long a command took, tenths under 10 seconds. */
export const took = (seconds: number, lang = ''): string => (seconds < 9.95 ? `${seconds.toLocaleString(lang || [], { maximumFractionDigits: 1 })} s` : elapsed(seconds));

/** A command the agent ran, as its hooks' journal keeps it (packages/agents/core/commands.ts): AT its end. */
export type RanCommand = { id: number; at: number; command: string; exitCode: number | null; failed: boolean; durationMs: number | null; output: string };
/** A line of the panel's commands: a tool call (its message, TOOL), a command of the journal (RAN), or both when one is the other. */
export type Call = { key: string; tool?: Message; ran?: RanCommand; status: ToolStatus; at: number };

const SAME_COMMAND_SECONDS = 120;
const flat = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/…$/, '');
// The transcript cuts a long command, the journal masks its secrets: the same when one starts as the other.
const sameCommand = (one: string, other: string): boolean => !!one && !!other && (one.startsWith(other) || other.startsWith(one));

/** What the agent ran, in one list: the calls of the conversation and the journal's commands, each command once (the journal
 * knows its exit code and its whole output), those under way first, then the newest. */
export function mergeCalls(tools: Message[], commands: RanCommand[], live: boolean): Call[] {
  const left = new Set(commands);
  const calls = [...tools].reverse().map((tool, index): Call => {
    const status = toolStatus(tool, live);
    const ended = tool.ended ?? tool.time;
    const command = tool.text === 'Bash' && status !== 'running' ? flat(tool.detail ?? '') : '';
    const apart = (one: RanCommand) => (typeof ended === 'number' ? Math.abs(one.at - ended) : 0);
    const ran = !command ? undefined : [...left]
      .filter((one) => sameCommand(flat(one.command), command) && one.failed === (status === 'failed') && apart(one) < SAME_COMMAND_SECONDS)
      .sort((one, other) => apart(one) - apart(other))[0];
    if (ran) left.delete(ran);
    return { key: `tool:${tool.id ?? index}`, tool, ran, status: ran ? (ran.failed ? 'failed' : 'ok') : status, at: ran?.at ?? ended ?? 0 };
  });
  const others = [...left].map((ran): Call => ({ key: `ran:${ran.id}`, ran, status: ran.failed ? 'failed' : 'ok', at: ran.at }));
  const running = (call: Call) => (call.status === 'running' ? 1 : 0);
  return [...calls, ...others].sort((one, other) => running(other) - running(one) || other.at - one.at);
}

/** JSON indented, else the text as it is. */
export function pretty(text: string): string {
  const trimmed = text.trim();
  if (!/^[{[]/.test(trimmed)) return text;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return text;
  }
}

/** The first lines of a text, and how many were left out. */
export function capped(text: string, maxLines = RESULT_LINES): { shown: string; hidden: number } {
  const lines = text.split('\n');
  if (lines.length <= maxLines) return { shown: text, hidden: 0 };
  return { shown: lines.slice(0, maxLines).join('\n'), hidden: lines.length - maxLines };
}

export const toolKey = (tool: Message, index: number) => `tool-${tool.id ?? index}`;
export const foldedKey = (key: string) => `fold-${key}`;

/** A card opens by itself when it failed (a group, while one of its calls runs), unless the reader folded it by hand; any other opens only when the reader opened it. */
export const isOpen = (auto: boolean, openedByHand: boolean, foldedByHand: boolean): boolean => !foldedByHand && (openedByHand || auto);

export type GroupLabel = { working: boolean; count: number; failed: number; seconds: number | null };

/** The seconds from the first of TOOLS to END, less those spent only waiting on the user; null when nothing but waits has a
 * start. LIVE: a call without an end still runs. */
export function workSeconds(tools: Message[], end: number, live: boolean): number | null {
  const spans = tools.flatMap((tool) => {
    if (typeof tool.time !== 'number') return [];
    const waits = waitsOnUser(tool);
    const to = typeof tool.ended === 'number' ? tool.ended : waits || live ? end : tool.time;
    return [{ waits, from: Math.min(tool.time, end), to: Math.min(to, end) }];
  });
  if (spans.every((span) => span.waits)) return null;
  const edges = [...spans.flatMap((span) => [span.from, span.to]), end].sort((a, b) => a - b);
  return edges.slice(1).reduce((total, to, index) => {
    const from = edges[index];
    const during = spans.filter((span) => span.from <= from && span.to >= to);
    const waiting = during.length > 0 && during.every((span) => span.waits);
    return waiting ? total : total + to - from;
  }, 0);
}

/** The head of a group of calls: while one runs, "working"; then their count and the time they took. */
export function groupLabel(tools: Message[], live: boolean): GroupLabel {
  const statuses = tools.map((tool) => toolStatus(tool, live));
  const working = statuses.includes('running');
  const done = statuses.every((status) => status === 'ok' || status === 'failed');
  return { working, count: tools.length, failed: statuses.filter((status) => status === 'failed').length, seconds: !working && done ? groupSeconds(tools, false, 0) : null };
}

/** The seconds of a group: from its first call to its last end, or to NOW while one runs, the waits on the user left out; null without a start. */
export function groupSeconds(tools: Message[], working: boolean, now: number): number | null {
  if (working) return workSeconds(tools, now, true);
  const ends = tools.flatMap((tool) => (typeof tool.ended === 'number' ? [tool.ended] : []));
  return ends.length ? workSeconds(tools, Math.max(...ends), false) : null;
}
