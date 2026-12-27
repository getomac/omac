// omac — the Core's side of `omac prim` (#545, docs/PRIMITIVES.md): a system primitive run in
// the bash, its one JSON line checked. What the Core decides next (#546) reads `outcome`: done,
// failed, refused (a wrong argument or a state that forbids it: never retried), busy (a lock
// held elsewhere: retried later), or broken (the line was not the contract's).

import { omac } from './state.ts';

export type PrimOutcome = 'done' | 'failed' | 'refused' | 'busy' | 'broken';
export type PrimAnswer = { outcome: PrimOutcome; result: Record<string, unknown>; error: string; timedOut?: true };

export const PRIMITIVES = ['changelog', 'issue-edit', 'git-read', 'loop-control', 'env-probe', 'env-status', 'env-propose', 'checkpoint-restore', 'worker-account', 'handoff-text', 'agent-switch', 'shell-run', 'push', 'pr-merge', 'pull', 'worktree-remove', 'issue-close', 'agent-send', 'agent-stop', 'pr-for-branch', 'pr-close', 'pr-ready', 'branch-delete', 'issue-assign', 'backlog-sync', 'next', 'feedback-text', 'agent-prompt', 'review-open', 'takeover', 'ship', 'issue-start', 'free-start', 'free-brief', 'front-restart', 'orchestrator', 'stack-decide', 'agent-update', 'loop-requeue', 'workflow-run', 'commit', 'test-run', 'deliver-prepare', 'deliver-gate', 'deliver-record', 'report-dismiss', 'issue-branch', 'task-start', 'pr-open', 'resume-brief', 'agent-answer', 'update', 'front-logs', 'supervise-decide', 'agent-fresh', 'batch-brief', 'batch-wip', 'batch-enroll', 'loop-do', 'night-tests', 'folder-commit', 'session-memory', 'folder-log', 'env-set', 'pool-align', 'companion-fork', 'project-arrive', 'env-prove', 'env-prove-brief'] as const;
export const IDEMPOTENT = new Set<string>(['changelog', 'issue-edit', 'git-read', 'env-probe', 'env-status', 'worker-account', 'handoff-text', 'push', 'pr-merge', 'pull', 'worktree-remove', 'issue-close', 'agent-stop', 'pr-for-branch', 'pr-close', 'pr-ready', 'branch-delete', 'issue-assign', 'backlog-sync', 'feedback-text', 'loop-requeue', 'report-dismiss', 'front-logs', 'deliver-gate', 'batch-enroll', 'folder-commit', 'session-memory', 'folder-log', 'pool-align', 'env-prove-brief']);

const OUTCOMES: Record<number, PrimOutcome> = { 0: 'done', 1: 'failed', 2: 'refused', 3: 'busy' };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// The exit code and the stdout of `omac prim`, as the contract says they go together: its answer
// is the last line of stdout. What the primitive's commands said on stderr (a Docker daemon down,
// a tmux session gone) never makes a done primitive broken; it only explains a broken answer.
export function parsePrim(code: number, out: string, stderr = ''): PrimAnswer {
  const broken = (error: string): PrimAnswer => ({ outcome: 'broken', result: {}, error: stderr.trim() ? `${error} (${stderr.trim().split('\n').at(-1)!.slice(0, 200)})` : error });
  const line = out.trim().split('\n').at(-1) ?? '';
  let answer: unknown;
  try {
    answer = JSON.parse(line);
  } catch {
    return broken(`not a JSON line: ${line.slice(0, 200)}`);
  }
  if (!isObject(answer) || typeof answer.ok !== 'boolean') return broken('no ok in the answer');
  const outcome = OUTCOMES[code];
  if (!outcome) return broken(`exit code ${code}`);
  if (answer.ok !== (code === 0)) return broken(`ok is ${answer.ok} with exit code ${code}`);
  if (answer.ok) return isObject(answer.result) ? { outcome, result: answer.result, error: '' } : broken('ok without a result object');
  return typeof answer.error === 'string' && answer.error ? { outcome, result: {}, error: answer.error } : broken('a failure without an error');
}

// Where a primitive runs when it is not here: the workers brick sets it (a task that has a worker's lease runs its
// primitives there, packages/workers/core/workers.ts); null from it, and without it, the primitive runs here as always.
// INPUT: what the primitive reads on its stdin there (a secret, #1804), never one of its arguments.
export type RemoteRunner = (name: string, args: string[], env: Record<string, string>, timeout: number, input?: string) => Promise<PrimAnswer | null>;
let remoteRunner: RemoteRunner | null = null;
export function setRemoteRunner(runner: RemoteRunner | null) {
  remoteRunner = runner;
}

// The primitive run where its task runs when that is not here, with INPUT on its stdin; null when it runs here.
export async function remotePrim(name: (typeof PRIMITIVES)[number], args: string[], env: Record<string, string>, timeout: number, input?: string): Promise<PrimAnswer | null> {
  return remoteRunner ? remoteRunner(name, args, env, timeout, input) : null;
}

export async function prim(name: (typeof PRIMITIVES)[number], args: string[], env: Record<string, string> = {}, timeout = 300): Promise<PrimAnswer> {
  const remote = remoteRunner ? await remoteRunner(name, args, env, timeout) : null;
  if (remote) return remote;
  const { code, out, stdout, stderr } = await omac(['prim', name, ...args], { timeout, env });
  if (stdout === undefined && code === 124) return { outcome: 'failed', result: {}, error: 'the primitive outlasted its time and was stopped', timedOut: true };
  return stdout === undefined ? parsePrim(code, out) : parsePrim(code, stdout, stderr);
}
