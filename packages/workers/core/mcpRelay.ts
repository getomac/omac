// omac — the MCP tools of a task's agent on a worker, run on the Core (#1891, docs/WORKERS.md § 3.1). The agent's MCP server
// runs on its machine, whose state holds no task: the Core does. On a joined machine (worker.env), a call of the role task
// for a worktree with a lease (worker-lease, set by task-start) is posted to the Core (POST /api/worker/mcp) with the worker's
// token, the lease's task and epoch: the Core checks the lease (heldLease) and runs the tool there for the lease's worktree,
// never a path the agent gives. An artifact's content or file goes in pieces of FILE_MAX_BYTES, as the relay sends a report's
// attachments (addPiece), and is published once whole: an interrupted upload publishes nothing. Elsewhere (the Core, a
// free session), the tool runs here as before.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import type { DatabaseSync } from 'node:sqlite';
import { ROLES, registerToolRelay, runTool, type McpOptions } from '@omac/conversation/mcp.ts';
import { statePath } from '@omac/base/state.ts';
import { addPiece } from './relay.ts';
import { FILE_MAX_BYTES, parseConf } from './worker.ts';
import { Refused, heldLease } from './workers.ts';

export const RELAYED_ARTIFACT_MAX = 20 * 1024 * 1024;
const RELAY_SECONDS = 120;
const PARTS_KEPT_SECONDS = 24 * 3600;

export type Piece = { id: string; base64: string; offset: number; size: number; name?: string };
export type RelayedCall = { task: string; epoch: number; tool: string; args: Record<string, unknown>; piece?: Piece };
export type RelayAnswer = { ok: boolean; text: string; received?: number };

// The lease of the worktree WORKTREE on this machine (`EPOCH TASK`, the last line of worker-lease for it), null without one.
export function leaseHere(worktree: string, file = statePath('worker-lease')): { task: string; epoch: number } | null {
  let lines: string[];
  try {
    lines = fs.readFileSync(file, 'utf8').split('\n');
  } catch {
    return null;
  }
  const same = (one: string) => one === worktree || (fs.existsSync(one) && fs.existsSync(worktree) && fs.realpathSync(one) === fs.realpathSync(worktree));
  let value = '';
  for (const line of lines) {
    const tab = line.indexOf('\t');
    if (tab > 0 && same(line.slice(0, tab))) value = line.slice(tab + 1).trim();
  }
  const space = value.indexOf(' ');
  const epoch = Number(value.slice(0, space));
  return space > 0 && Number.isSafeInteger(epoch) ? { task: value.slice(space + 1), epoch } : null;
}

// The Core this machine is joined to, null when it is none (worker.env absent or empty).
function joinedCore(): { url: string; token: string } | null {
  let text = '';
  try {
    text = fs.readFileSync(process.env.OMAC_WORKER_CONF || statePath('worker.env'), 'utf8');
  } catch {
    return null;
  }
  const { OMAC_WORKER_URL: url, OMAC_WORKER_TOKEN: token } = parseConf(text);
  return url && token ? { url, token } : null;
}

async function post(core: { url: string; token: string }, call: RelayedCall): Promise<RelayAnswer> {
  let response: Response;
  try {
    response = await fetch(`${core.url}/api/worker/mcp`, { method: 'POST', headers: { authorization: `Bearer ${core.token}`, 'content-type': 'application/json' }, body: JSON.stringify(call), signal: AbortSignal.timeout(RELAY_SECONDS * 1000) });
  } catch (error) {
    const late = error instanceof Error && error.name === 'TimeoutError';
    throw new Error(late
      ? `the Core (${core.url}) did not answer within ${RELAY_SECONDS} s: ${call.tool} may or may not have been done there; check before calling it again`
      : `the Core (${core.url}) could not be reached (${error instanceof Error ? (error.cause as Error | undefined)?.message ?? error.message : error}): nothing was done there; call ${call.tool} again once it answers`);
  }
  const answer = (await response.json().catch(() => ({}))) as { ok?: boolean; text?: string; output?: string; error?: string; received?: number };
  if (!response.ok || answer.ok !== true) throw new Error(answer.text || answer.output || answer.error || `the Core answered ${response.status}`);
  return { ok: true, text: String(answer.text ?? ''), received: answer.received };
}

// The call of the tool NAME of a task's agent sent to the Core: an artifact's bytes (its content, or the file it names,
// read here) in pieces, the tool run with the last one.
export async function relayTool(core: { url: string; token: string }, lease: { task: string; epoch: number }, name: string, args: Record<string, unknown>, context: McpOptions): Promise<string> {
  if (name !== 'artifact') return (await post(core, { ...lease, tool: name, args })).text;
  const { content, path: file, ...rest } = args as { content?: unknown; path?: unknown };
  if ((content === undefined) === (file === undefined)) throw new Error('give the content or the path of a file, one of them');
  let data: Buffer;
  let fileName: string | undefined;
  if (typeof file === 'string') {
    const source = path.resolve(context.cwd ?? context.task ?? process.cwd(), file);
    if (!fs.statSync(source, { throwIfNoEntry: false })?.isFile()) throw new Error(`no such file: ${source}`);
    data = fs.readFileSync(source);
    fileName = path.basename(source);
  } else data = Buffer.from(String(content), 'utf8');
  if (data.length > RELAYED_ARTIFACT_MAX) throw new Error(`an artifact of ${RELAYED_ARTIFACT_MAX / 1024 / 1024} MB at most from a worker`);
  const id = randomBytes(8).toString('hex');
  for (let offset = 0; ; offset += FILE_MAX_BYTES) {
    const piece = data.subarray(offset, offset + FILE_MAX_BYTES);
    const answer = await post(core, { ...lease, tool: name, args: rest, piece: { id, base64: piece.toString('base64'), offset, size: data.length, ...(fileName ? { name: fileName } : {}) } });
    if (offset + piece.length >= data.length) return answer.text;
  }
}

// The relay of this machine (registerToolRelay): only for the role task, on a joined machine, for a worktree with a lease.
export function workerRelay(name: string, args: Record<string, unknown>, context: McpOptions): Promise<unknown> | undefined {
  if (context.role !== 'task' || !context.task) return undefined;
  const core = joinedCore();
  const lease = core && leaseHere(context.task);
  return core && lease ? relayTool(core, lease, name, args, context) : undefined;
}
registerToolRelay(workerRelay);

const partsFolder = (state: string, task: string) => path.join(state, 'worker-mcp', String(crc32(task)));

// A call a worker posted for the agent of its task (POST /api/worker/mcp): only by the worker of the lease, at its epoch, while
// it is taken or live (heldLease), for a tool of the role task, run for the lease's worktree whatever the call says. An
// artifact's piece is gathered until whole (addPiece), then published from it and removed; a tool's refusal is answered so.
export async function runRelayedTool(db: DatabaseSync, state: string, worker: string, call: RelayedCall, at = Date.now() / 1000): Promise<RelayAnswer> {
  const held = heldLease(db, worker, call.task, call.epoch);
  if (!ROLES.task.includes(call.tool)) throw new Refused(`${call.tool} is no tool of a task's agent`);
  const context: McpOptions = { role: 'task', task: held.path, cwd: held.path };
  const args = { ...call.args };
  delete args.content;
  delete args.path;
  let whole: string | undefined;
  if (call.tool === 'artifact') {
    const piece = call.piece;
    if (!piece || !/^[0-9a-f]{16}$/.test(piece.id)) throw new Refused('an artifact comes in pieces, each with its upload id');
    if (!Number.isSafeInteger(piece.size) || piece.size < 0 || piece.size > RELAYED_ARTIFACT_MAX) throw new Refused(`an artifact of ${RELAYED_ARTIFACT_MAX / 1024 / 1024} MB at most from a worker`);
    const folder = path.join(partsFolder(state, held.task), piece.id);
    if (piece.offset === 0) clearOld(path.dirname(folder), at);
    const bytes = Buffer.from(piece.base64, 'base64');
    if (!addPiece(folder, 'whole', bytes, piece.offset, piece.size)) throw new Refused('a piece past a gap: send the artifact again');
    if (piece.offset + bytes.length < piece.size) return { ok: true, text: '', received: piece.offset + bytes.length };
    whole = path.join(folder, 'whole');
    if (piece.name !== undefined) {
      const named = path.join(folder, path.basename(piece.name) || 'file');
      fs.renameSync(whole, named);
      whole = named;
      args.path = named;
    } else args.content = fs.readFileSync(whole, 'utf8');
  }
  try {
    return { ok: true, text: String(await runTool('task', call.tool, args, context)) };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : String(error) };
  } finally {
    if (whole) fs.rmSync(path.dirname(whole), { recursive: true, force: true });
  }
}

// The uploads of a task left unfinished (a worker gone mid-way) for more than a day, removed.
function clearOld(folder: string, at: number) {
  let names: string[] = [];
  try {
    names = fs.readdirSync(folder);
  } catch {}
  for (const name of names) {
    const one = path.join(folder, name);
    try {
      if (at - fs.statSync(one).mtimeMs / 1000 > PARTS_KEPT_SECONDS) fs.rmSync(one, { recursive: true, force: true });
    } catch {}
  }
}
