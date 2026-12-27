// omac — the files of a stream-json bridge (packages/agents/lib/stream.ts) that the Core uses too: its pid
// (stream/SESSION/pid) while it runs, and its inbox (stream/SESSION/inbox/), where a message
// dropped as one JSON file reaches Claude's input at once. The chat's reply to such an agent
// goes there from the Core, with no shell between (packages/agents/lib/stream.sh's stream_send writes the same).

import fs from 'node:fs';
import path from 'node:path';

export type BridgeMessage = { kind: 'prompt'; text: string } | { kind: 'key'; key: string } | { kind: 'plan'; key: string; plan: string };

export const safeSession = (session: string) => !!session && !session.includes('/') && session !== '.' && session !== '..';

export const bridgeFolder = (state: string, session: string) => path.join(state, 'stream', session);

export const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

// Written by the bridge as it starts, removed as it ends: what says it runs.
export function bridgeMark(state: string, session: string, pid = process.pid): () => void {
  const file = path.join(bridgeFolder(state, session), 'pid');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${pid}\n`);
  return () => {
    try {
      if (fs.readFileSync(file, 'utf-8').trim() === String(pid)) fs.unlinkSync(file);
    } catch {}
  };
}

// The pid the bridge of SESSION wrote as it started, null without one.
export function bridgePid(state: string, session: string): number | null {
  if (!safeSession(session)) return null;
  try {
    const pid = Number(fs.readFileSync(path.join(bridgeFolder(state, session), 'pid'), 'utf-8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function bridgeRunning(state: string, session: string, alive: (pid: number) => boolean = pidAlive): boolean {
  if (!safeSession(session)) return false;
  const folder = bridgeFolder(state, session);
  let pid: number;
  try {
    pid = Number(fs.readFileSync(path.join(folder, 'pid'), 'utf-8').trim());
  } catch {
    return false;
  }
  return Number.isInteger(pid) && pid > 0 && fs.existsSync(path.join(folder, 'inbox')) && alive(pid);
}

// The bridge reads only names ending in .json that do not start with a dot: the file is written
// under a hidden name, then renamed, so that it is never read half written.
export function bridgeSend(state: string, session: string, message: BridgeMessage): void {
  if (!safeSession(session)) throw new Error(`not a session: ${session}`);
  const inbox = path.join(bridgeFolder(state, session), 'inbox');
  const name = `${Math.floor(Date.now() / 1000)}-${process.pid}-${Math.random().toString(36).slice(2, 10)}.json`;
  const hidden = path.join(inbox, `.${name}.tmp`);
  fs.writeFileSync(hidden, JSON.stringify(message));
  fs.renameSync(hidden, path.join(inbox, name));
}

// What the chat says of a reply the agent took (agentReply, packages/agents/core/agentActs.ts): an agent that
// waited on a question has its answer, one at work queues it, any other has it now.
export const bridgeDelivery = (status: string | undefined) => (status === 'blocked' ? 'answered' : status === 'working' ? 'queued' : 'sent');
