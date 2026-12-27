// omac — what a task's next agent is told of the conversation of the one it takes over from
// (agent-switch, after T3 Code's portable handoffs): the first request whole, then the most recent
// exchanges and command outcomes that fit, oldest first. Every message kept keeps its whole text
// and its author; what does not fit is said, never cut in the middle.
// `node packages/agents/core/handoff.ts [BUDGET]` reads `omac transcript` JSON on stdin and prints the excerpt.

import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';

type Message = { role?: string; text?: string; detail?: string; failed?: boolean; plan?: string };

const FIRST_MAX = 6000;
const MESSAGE_MAX = 4000;
const AUTHORS: Record<string, string> = { user: 'User', omac: 'omac', agent: 'Agent' };

function lineOf(message: Message): string | null {
  if (message.role === 'tool') {
    const detail = (message.detail ?? '').replace(/\s+/g, ' ').trim();
    if (!detail) return null;
    return `- ${message.text || 'tool'}: ${detail.slice(0, 300)}${message.failed ? ' (failed)' : ''}`;
  }
  const author = AUTHORS[message.role ?? ''];
  const text = (message.plan || message.text || '').trim();
  if (!author || !text) return null;
  return `${author}: ${text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX)}… [${text.length - MESSAGE_MAX} more characters]` : text}`;
}

export function handoffExcerpt(messages: Message[], budget = 20000): string {
  const lines = messages.map(lineOf);
  const firstAt = messages.findIndex((message, index) => (message.role === 'user' || message.role === 'omac') && lines[index]);
  if (firstAt < 0) return '';
  const first = lines[firstAt]!.length > FIRST_MAX ? `${lines[firstAt]!.slice(0, FIRST_MAX)}… [the rest of the first request left out]` : lines[firstAt]!;
  const kept: string[] = [];
  let used = first.length;
  let index = lines.length - 1;
  for (; index > firstAt; index--) {
    const line = lines[index];
    if (!line) continue;
    if (used + line.length + 1 > budget) break;
    kept.unshift(line);
    used += line.length + 1;
  }
  const left = lines.slice(firstAt + 1, index + 1).filter(Boolean).length;
  return [first, ...(left ? [`[${left} earlier messages and tool runs left out]`] : []), ...kept].join('\n');
}

if (runAsCommand(import.meta)) {
  const transcript = JSON.parse(fs.readFileSync(0, 'utf-8') || '{}');
  process.stdout.write(handoffExcerpt(transcript.messages ?? [], Number(process.argv[2]) || undefined) + '\n');
}
