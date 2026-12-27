// omac — the cockpit's verbs on an agent that the Core runs itself, without `omac dashboard --act board` (#1382):
// seen writes agent-seen (the last look at each agent), stop quits the agent of a session through the primitive
// agent-stop, as for a task a worker runs; ask reads the menu it waits on, keys, plan and reply go to its stream
// bridge's inbox when it runs here, else through the primitives agent-answer and agent-send (its tmux here, or its
// worker). Each answers as board_act answered: its code and what it printed.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { applyRows, tableRows } from '@omac/base/store.ts';
import type { PrimAnswer } from '@omac/base/prim.ts';
import { bridgeDelivery, bridgeFolder, bridgePid, bridgeRunning, bridgeSend, pidAlive, safeSession, type BridgeMessage } from './streamBridge.ts';
import { KERNEL, killCommands, killScope, scopeOf, sessionOfPid, type Kernel } from './agentScope.ts';

export type ActAnswer = { code: number; out: string };

// seen TARGET: you looked at what it did, at AT (seconds); a done agent leaves Needs you.
export function agentSeen(db: DatabaseSync, dir: string, target: string, at: number, action: string | null = null): ActAnswer {
  const rows = tableRows(db, 'agent-seen').filter((row) => row.key !== target && /^[0-9]+$/.test(row.at ?? '') && !/^\s/.test(row.key ?? ''));
  applyRows(db, 'agent-seen', [...rows, { key: target, at: String(Math.trunc(at)) }], at, 'cockpit', action);
  return { code: 0, out: '' };
}

// stop TARGET: the process group in the foreground of its pane gets TERM, then KILL, the shell under it stays; its
// conversation stays in its transcript. QUIT tells it once done (the notification of board_stop).
// SCOPE first (#1870): its scope in the slice ended by the Core itself, no shell nor tmux between, the commands it runs
// with it; once it did, the primitive only tidies up, and Stop does not wait for it on a machine short of memory.
export async function agentStop(target: string, stop: (target: string) => Promise<PrimAnswer>, quit: (message: string) => unknown, scope: () => Promise<boolean> = async () => false): Promise<ActAnswer> {
  if (await scope()) {
    void stop(target).catch(() => undefined);
    void quit(`Quit ${target}`);
    return { code: 0, out: '' };
  }
  const answer = await stop(target);
  if (answer.outcome !== 'done') return { code: 1, out: answer.error };
  if (answer.result.why === 'gone') return { code: 1, out: `${target} is gone` };
  if (answer.result.why === 'no agent') return { code: 1, out: `No agent runs in ${target}'s pane` };
  void quit(`Quit ${target}`);
  return { code: 0, out: '' };
}

const readText = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// ask TARGET: the menu its agent waits on, as TSV lines (context, question, choice): its stream bridge's (relayed from a
// worker for a task it runs, packages/workers/core/relay.ts), else its hook's when it holds a question; nothing without one.
export function agentAsk(dir: string, target: string): ActAnswer {
  if (!safeSession(target)) return { code: 0, out: '' };
  const streamed = readText(path.join(bridgeFolder(dir, target), 'ask'));
  if (streamed) return { code: 0, out: streamed.trim() };
  const hooked = readText(path.join(dir, 'agents', `${target}.ask`));
  return { code: 0, out: /^question/m.test(hooked) ? hooked.trim() : '' };
}

type Bridge = { running: (dir: string, target: string) => boolean; send: (dir: string, target: string, message: BridgeMessage) => void };
const BRIDGE: Bridge = { running: bridgeRunning, send: bridgeSend };

// The messages straight into the inbox of the bridge that runs here; false when none runs or it did not take them.
function toBridge(dir: string, target: string, messages: BridgeMessage[], bridge: Bridge): boolean {
  if (!bridge.running(dir, target)) return false;
  try {
    for (const message of messages) bridge.send(dir, target, message);
    return true;
  } catch {
    return false;
  }
}

// keys TARGET KEYS / plan TARGET KEY PLAN: key presses (a choice of what it asks, esc), or a choice of its plan's question
// with the plan as the user left it. ANSWER is the primitive agent-answer, for an agent whose bridge does not run here.
export async function agentAnswer(dir: string, target: string, keys: string, plan: string | null, answer: (args: string[]) => Promise<PrimAnswer>, bridge = BRIDGE): Promise<ActAnswer> {
  const said = plan === null ? '' : 'plan sent';
  const messages: BridgeMessage[] = plan === null ? keys.split(/\s+/).filter(Boolean).map((key) => ({ kind: 'key', key })) : [{ kind: 'plan', key: keys, plan }];
  if (toBridge(dir, target, messages, bridge)) return { code: 0, out: said };
  const answered = await answer(plan === null ? [target, 'key', keys] : [target, 'plan', keys, plan]);
  return answered.outcome === 'done' ? { code: 0, out: said } : { code: 1, out: answered.error };
}

// reply TARGET TEXT: TEXT to its agent as a prompt, the answer to what it asks when it waits (STATUS blocked). SEND is the
// primitive agent-send, for an agent whose bridge does not run here.
export async function agentReply(dir: string, target: string, text: string, status: string | undefined, send: (args: string[]) => Promise<PrimAnswer>, bridge = BRIDGE): Promise<ActAnswer> {
  if (toBridge(dir, target, [{ kind: 'prompt', text }], bridge)) return { code: 0, out: bridgeDelivery(status) };
  const sent = await send([target, text]);
  return sent.outcome === 'done' ? { code: 0, out: bridgeDelivery(status) } : { code: 1, out: sent.error };
}

// The scope of TARGET's bridge in the slice (#1870), null when it runs elsewhere (a worker, macOS, before the slice).
function bridgeScope(dir: string, target: string, kernel: Kernel): { pid: number; scope: string } | null {
  const pid = bridgePid(dir, target);
  const scope = pid === null ? null : scopeOf(pid, kernel);
  return pid === null || scope === null ? null : { pid, scope };
}

// Stop (esc, #1870): the commands TARGET's agent runs killed with its turn, whatever its bridge and Claude can still do;
// none when it waits on a question (esc then declines it, and what runs in the background stays). Their count.
export function agentInterrupt(dir: string, target: string, kernel: Kernel = KERNEL, kill?: (pid: number) => void): number {
  if (agentAsk(dir, target).out) return 0;
  const found = bridgeScope(dir, target, kernel);
  const sid = found ? sessionOfPid(found.pid, kernel) : null;
  return found && sid !== null ? killCommands(found.scope, sid, kernel, kill) : 0;
}

// Quit (#1870): TARGET's bridge asked to end (TERM: it ends its Claude), then its whole scope killed at once by the kernel
// (cgroup.kill), the commands Claude ran in sessions of their own included. False when it has no scope here.
export async function agentQuitScope(dir: string, target: string, kernel: Kernel = KERNEL, signal: (pid: number, name: NodeJS.Signals) => void = (pid, name) => process.kill(pid, name), wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms)), alive: (pid: number) => boolean = pidAlive): Promise<boolean> {
  const found = bridgeScope(dir, target, kernel);
  if (!found) return false;
  try {
    signal(found.pid, 'SIGTERM');
  } catch {}
  for (let i = 0; i < 6 && alive(found.pid); i++) await wait(500);
  return killScope(found.scope);
}
