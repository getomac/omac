// omac — the sub-agents an agent launched with Claude Code's Agent tool. Claude
// Code keeps each one beside the session's transcript: SESSION/subagents/
// agent-ID.jsonl, its own transcript with every line marked as a sidechain, and
// agent-ID.meta.json, what it was asked (agentType, description, toolUseId,
// finished). Read from those files only: no request to the agent.

import fs from 'node:fs';
import path from 'node:path';
import { TranscriptReader, plansFallback, type Message } from './transcript.ts';

export type Subagent = {
  id: string;
  type: string;
  description: string;
  call: string;
  finished: boolean;
  started: number | null;
  updated: number;
  step: string;
};

export type SubagentTranscript = Subagent & { prompt: string; result: string; messages: Message[] };

const AGENT_FILE = /^agent-([A-Za-z0-9_-]+)\.meta\.json$/;
// A block the CLI or a hook adds around the prompt (<context_window_protection>, <system-reminder>…):
// a tag with an underscore or a dash in its name, opened and closed on lines of their own.
const INJECTED_BLOCK = /^<([a-z]+[_-][a-z_-]+)>\n[\s\S]*?\n<\/\1>[ \t]*$/gm;

// What the agent asked its sub-agent, without what was added around it.
export function promptOf(text: string) {
  return text.replace(INJECTED_BLOCK, '').replace(/\n{3,}/g, '\n\n').trim();
}
const READERS_KEPT = 64;
const readers = new Map<string, { stamp: string; reader: TranscriptReader; messages: Message[] }>();

// The folder of SESSION.jsonl's sub-agents.
export function subagentsFolder(transcript: string) {
  return path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
}

const isId = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

function readMeta(file: string): Record<string, unknown> {
  try {
    const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof meta === 'object' && meta !== null && !Array.isArray(meta) ? meta : {};
  } catch {
    return {};
  }
}

function firstTime(file: string): number | null {
  try {
    const handle = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(4096);
      const read = fs.readSync(handle, buffer, 0, buffer.length, 0);
      const match = /"timestamp":"([^"]+)"/.exec(buffer.subarray(0, read).toString('utf8'));
      const time = match ? Date.parse(match[1]) : NaN;
      return Number.isNaN(time) ? null : time / 1000;
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return null;
  }
}

async function messagesOf(file: string, root: string): Promise<Message[]> {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return [];
  }
  const stamp = `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
  const kept = readers.get(file);
  if (kept && kept.stamp === stamp) return kept.messages;
  const reader = kept?.reader ?? new TranscriptReader(file, 'claude', root, true, plansFallback());
  const messages = (await reader.read()).data.messages;
  readers.delete(file);
  readers.set(file, { stamp, reader, messages });
  for (const oldest of readers.keys()) {
    if (readers.size <= READERS_KEPT) break;
    readers.delete(oldest);
  }
  return messages;
}

// What a sub-agent does last: its last tool and what it was given, or its last words.
function stepOf(messages: Message[]) {
  const last = messages.at(-1);
  if (!last) return '';
  if (last.role === 'tool') return [last.text, last.detail].filter(Boolean).join(' ');
  return String(last.text ?? '').split('\n')[0].slice(0, 160);
}

function resultOf(messages: Message[]) {
  const handback = messages.findLast((message) => message.handback === true);
  if (handback) return String(handback.text);
  const words = messages.findLast((message) => message.role === 'agent');
  return words ? String(words.text) : '';
}

async function describe(folder: string, id: string, root: string): Promise<{ agent: Subagent; messages: Message[] } | null> {
  const meta = readMeta(path.join(folder, `agent-${id}.meta.json`));
  const transcript = path.join(folder, `agent-${id}.jsonl`);
  let updated: number;
  try {
    updated = fs.statSync(transcript).mtimeMs / 1000;
  } catch {
    return null;
  }
  const messages = await messagesOf(transcript, root);
  return {
    agent: {
      id,
      type: typeof meta.agentType === 'string' ? meta.agentType : '',
      description: typeof meta.description === 'string' ? meta.description : '',
      call: typeof meta.toolUseId === 'string' ? meta.toolUseId : '',
      finished: meta.finished === true,
      started: firstTime(transcript),
      updated,
      step: stepOf(messages),
    },
    messages,
  };
}

// The sub-agents of the session in TRANSCRIPT, in the order they started.
export async function subagentsOf(transcript: string, root = ''): Promise<Subagent[]> {
  const folder = subagentsFolder(transcript);
  let names: string[];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return [];
  }
  const ids = names.map((name) => AGENT_FILE.exec(name)?.[1]).filter((id): id is string => !!id);
  const agents = (await Promise.all(ids.map((id) => describe(folder, id, root)))).filter((each) => each !== null).map((each) => each.agent);
  return agents.sort((a, b) => (a.started ?? a.updated) - (b.started ?? b.updated));
}

// The id of the sub-agent the Agent call CALL launched, '' when none is known.
export function subagentCalled(transcript: string, call: string) {
  if (!isId(call)) return '';
  const folder = subagentsFolder(transcript);
  let names: string[];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return '';
  }
  for (const name of names) {
    const id = AGENT_FILE.exec(name)?.[1];
    if (id && readMeta(path.join(folder, name)).toolUseId === call) return id;
  }
  return '';
}

// One sub-agent's whole transcript: what it was asked, its steps, what it sent back.
export async function subagentOf(transcript: string, id: string, root = ''): Promise<SubagentTranscript | null> {
  if (!isId(id)) return null;
  const described = await describe(subagentsFolder(transcript), id, root);
  if (!described) return null;
  const { agent, messages } = described;
  const asked = messages.find((message) => message.role === 'user');
  return {
    ...agent,
    prompt: asked ? promptOf(String(asked.text)) : '',
    result: agent.finished ? resultOf(messages) : '',
    messages: messages.filter((message) => message !== asked && message.handback !== true),
  };
}
