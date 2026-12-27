// omac — how much work Claude Code left running in the background when its turn ended (#1842): the one rule that says
// an agent whose turn is over is not done yet. Its stream bridge reads it at each turn's end (packages/agents/lib/stream.ts),
// the bash through `transcript_background_pending` (packages/agents/lib/transcript.sh) for an agent in a terminal and for the
// delivery's gate; the views read only its outcome, the agent's status (working, its activity `waiting`).
//
// What counts: the agents it launched (Agent tool: "Async agent launched") that sent no <task-notification> yet, while
// their own transcript (SESSION/subagents/agent-ID.jsonl, else their launch) moved less than 30 minutes ago, so a sub-agent
// that died does not hold the agent forever; and the commands it runs in the background ("Command running in background
// with ID: …", Bash's run_in_background, or "…was moved to the background (ID: …)", a command past its timeout; "Monitor
// started (task …", Monitor) neither notified nor killed (KillShell, TaskStop). A command counts only in the turn of your
// last prompt (what omac sends, "[omac] …", the Stop hook's feedback and the <…> notifications are not yours; a
// notification that arrives during a turn is an attachment, queued_command), after the agent's last report (a dev server
// left running is not waited on once it reported) and for 30 minutes at most: a command that never ends, a watcher, does
// not hold the agent forever. A tool output that only quotes those words counts for nothing. A line cut by the tail is
// skipped.

import fs from 'node:fs';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';

// How long work in the background is waited on without a sign of life, in seconds.
export const BACKGROUND_MAX_SECONDS = 1800;
// How much of the transcript's end is read.
const TAIL_BYTES = 4_000_000;

const MARKS = /Async agent launched|Command running in background|moved to the background|Monitor started/;
const KEPT = /Async agent launched|<task-notification>|Command running in background|moved to the background|Monitor started|KillShell|TaskStop|"message":\{"role":"user","content":"/;

type Json = Record<string, any>;
export type PendingOptions = {
  // The session's pin (seconds): what came before belongs to an earlier conversation.
  since: number;
  now: number;
  // The agent's last report (seconds), 0 without one.
  reported: number;
  // When the sub-agent ID last showed life (its own transcript's time, seconds), undefined when it cannot tell.
  agentSeen?: (id: string) => number | undefined;
};

const at = (line: Json) => Math.floor(Date.parse(typeof line.timestamp === 'string' ? line.timestamp : '1970-01-01T00:00:00Z') / 1000) || 0;

function textOf(line: Json): string {
  const content = line.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => {
    const inner = block?.content ?? block?.text;
    if (Array.isArray(inner)) return inner.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
    return typeof inner === 'string' ? inner : '';
  }).join('');
}

function resultText(block: Json): string {
  const content = block.content;
  if (Array.isArray(content)) return typeof content[0]?.text === 'string' ? content[0].text : '';
  return typeof content === 'string' ? content : JSON.stringify(content ?? null);
}

const isUser = (line: Json) => line.type === 'user' && line.isSidechain !== true;
const toolResults = (line: Json): Json[] => (Array.isArray(line.message?.content) ? line.message.content.filter((block: Json) => block?.type === 'tool_result') : []);
const capture = (text: string, pattern: RegExp) => text.match(pattern)?.[1];

/** How many agents and commands launched in the background still run, read from the transcript's LINES (JSON text). */
export function pendingWork(lines: string[], options: PendingOptions): number {
  const { since, now, reported } = options;
  const parsed: Json[] = [];
  for (const raw of lines) {
    if (!KEPT.test(raw)) continue;
    try {
      const line = JSON.parse(raw);
      if (line && typeof line === 'object' && !Array.isArray(line)) parsed.push(line);
    } catch {}
  }
  const done = new Set<string>();
  const notices = [
    ...parsed.filter(isUser).map(textOf),
    ...parsed.filter((line) => line.type === 'attachment' && line.attachment?.type === 'queued_command' && typeof line.attachment.prompt === 'string').map((line) => line.attachment.prompt as string),
  ];
  for (const notice of notices.filter((text) => text.startsWith('<task-notification>'))) {
    for (const pattern of [/<tool-use-id>([^<]*)<\/tool-use-id>/, /<task-id>([^<]*)<\/task-id>/]) {
      const id = capture(notice, pattern);
      if (id !== undefined) done.add(id);
    }
  }
  for (const line of parsed.filter((one) => one.type === 'assistant')) {
    for (const block of Array.isArray(line.message?.content) ? line.message.content : []) {
      if (block?.type !== 'tool_use' || (block.name !== 'KillShell' && block.name !== 'TaskStop')) continue;
      const id = block.input?.shell_id ?? block.input?.task_id;
      if (typeof id === 'string') done.add(id);
    }
  }
  const prompted = Math.max(0, ...parsed
    .filter((line) => isUser(line) && typeof line.message?.content === 'string')
    .filter((line) => !/^(<|\[omac\]|Stop hook feedback:)/.test(textOf(line)))
    .map(at));
  let agents = 0;
  let commands = 0;
  for (const line of parsed.filter(isUser)) {
    const when = at(line);
    if (when < since) continue;
    for (const block of toolResults(line)) {
      const said = resultText(block);
      if (said.startsWith('Async agent launched')) {
        const id = typeof line.toolUseResult?.agentId === 'string' ? line.toolUseResult.agentId : capture(said, /agentId: ([A-Za-z0-9_-]+)/);
        if (done.has(block.tool_use_id) || (id !== undefined && done.has(id))) continue;
        const seen = Math.max(when, (id !== undefined && options.agentSeen?.(id)) || 0);
        if (seen >= now - BACKGROUND_MAX_SECONDS) agents++;
        continue;
      }
      if (when < prompted || when < reported || when < now - BACKGROUND_MAX_SECONDS) continue;
      const command = said.startsWith('Command running in background with ID: ') || said.startsWith('Monitor started (task ')
        || (said.startsWith('Command did not complete within') && said.includes('moved to the background (ID: '));
      if (!command) continue;
      const shell = capture(said, /(?:ID: |task )([^.,)\s]+)/);
      if (!done.has(block.tool_use_id) && !(shell !== undefined && done.has(shell))) commands++;
    }
  }
  return agents + commands;
}

// When sub-agent ID of the session transcript FILE last wrote its own transcript (SESSION/subagents/agent-ID.jsonl).
const subagentSeen = (file: string) => (id: string): number | undefined => {
  try {
    return Math.floor(fs.statSync(path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents', `agent-${id}.jsonl`)).mtimeMs / 1000);
  } catch {
    return undefined;
  }
};

/** pendingWork of transcript FILE's last 4 MB, each sub-agent's life read beside it: 0 for a file that does not exist,
 * null for one it could not read (no answer). */
export function pendingIn(file: string, options: Omit<PendingOptions, 'agentSeen'>): number | null {
  if (!fs.existsSync(file)) return 0;
  let text: string;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      text = buffer.subarray(0, fs.readSync(fd, buffer, 0, length, size - length)).toString('utf-8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  if (!MARKS.test(text)) return 0;
  return pendingWork(text.split('\n'), { ...options, agentSeen: subagentSeen(file) });
}

// node packages/agents/core/backgroundWork.ts FILE [SINCE] [NOW] [REPORTED]: the count; nothing when FILE could not be read.
if (runAsCommand(import.meta)) {
  const [file, since, now, reported] = process.argv.slice(2);
  const number = (value: string | undefined, fallback: number) => (value && /^[0-9]+$/.test(value) ? Number(value) : fallback);
  const count = file ? pendingIn(file, { since: number(since, 0), now: number(now, Math.floor(Date.now() / 1000)), reported: number(reported, 0) }) : null;
  if (count !== null) process.stdout.write(`${count}\n`);
}
