import { taskKeys } from '@omac/cockpit/web/model.ts';
import type { Job, Task } from '@omac/cockpit/web/types.ts';
import type { EnvironmentView } from './delivery.ts';

// What a task's site shows in its Browser tab (SitePage.tsx), from the state (`view`, environmentView), the Launch
// clicked here (`launched`, ms), the job that types the front's command again (`job`) and the cockpit's own look at the
// front (`probe`, GET /api/front): `local`, it answers on localhost (the dev server is up); `reachable`, the address the
// cockpit shows answers (`url`, the tailnet's once its relay serves it). The state learns that the front runs at its
// next pass, minutes after it does: the probe answering is enough to show it. Launched, it starts until that address
// answers: first the dev server, then the URL, never the localhost address in between.

// `why`: the first hop that does not answer (front_hops, a worker's front_note), when the address does not (#1808).
export type FrontProbe = { url?: string; frame?: string; key?: string; port?: string; local?: boolean; reachable: boolean; frameable: boolean; why?: string };
export type FrontJob = { state: string; started: number; reason?: string; output?: string };
// Why the front is not framed here: on this Mac's localhost seen from another device, in http under a cockpit in
// https (the browser blocks it without a word), or refused by the front itself (X-Frame-Options, frame-ancestors).
export type FrameBlock = '' | 'remote' | 'insecure' | 'refused';

export type FrontState =
  | { kind: 'live'; block: FrameBlock }
  | { kind: 'starting'; step: 'start' | 'url'; reason: string; slow: boolean; why?: string }
  | { kind: 'error'; reason: string; retry: 'launch' | 'stack' }
  | { kind: 'launch' }
  | { kind: 'unpublished'; reason: string }
  | { kind: 'undeclared' }
  | { kind: 'none' };

// After this long without an answer, the tab says it takes longer than it should.
export const SLOW_MS = 120_000;

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)[:/]/;

export function frameBlock(url: string, { here, secure, probe }: { here: boolean; secure: boolean; probe: FrontProbe | null }): FrameBlock {
  if (!here && LOCAL.test(url)) return 'remote';
  if (secure && /^http:/.test(url) && !LOCAL.test(url)) return 'insecure';
  if (probe?.reachable && !probe.frameable) return 'refused';
  return '';
}

export function frontState({ url, view, launched, job, probe, here, secure, now }: {
  url: string; view: EnvironmentView; launched: number; job: FrontJob | null; probe: FrontProbe | null; here: boolean; secure: boolean; now: number;
}): FrontState {
  const failed = !!launched && job?.state === 'failed' && job.started * 1000 >= launched - 5000;
  if (failed) return { kind: 'error', reason: job.reason || job.output || '', retry: 'launch' };
  if (view.kind === 'error') return { kind: 'error', reason: view.reason, retry: 'stack' };
  const running = job?.state === 'running';
  if (url && !running && (probe?.reachable || (view.kind === 'link' && !launched))) return { kind: 'live', block: frameBlock(url, { here, secure, probe }) };
  if (launched || running || view.kind === 'loading') {
    const reason = view.kind === 'loading' ? view.reason : '';
    const slow = !!launched && now - launched > SLOW_MS;
    return { kind: 'starting', step: running || view.kind === 'loading' || !probe?.local ? 'start' : 'url', reason, slow, ...(slow && probe?.why ? { why: probe.why } : {}) };
  }
  if (view.kind === 'launch') return { kind: 'launch' };
  if (view.kind === 'unpublished') return { kind: 'unpublished', reason: view.reason };
  if (view.kind === 'undeclared') return { kind: 'undeclared' };
  return { kind: 'none' };
}

// The front of a task for its Browser tab: the last launch of its own (restart-front, or the stack held), and what
// Launch, Restart and Try again send: restart-front on its path, on its machine (local or worker) by the Core.
export function frontEnvironment(task: Task, jobs: Job[], act: (verb: string, args: string[]) => unknown) {
  const keys = taskKeys(task);
  const job = jobs.filter((one) => (one.verb === 'restart-front' || one.verb === 'stack-hold') && keys.includes(one.key)).sort((a, b) => b.started - a.started)[0] ?? null;
  return { job, onLaunch: () => void act('restart-front', [task.path]), onRetry: () => void act('stack-hold', [task.path, 'retry']) };
}
