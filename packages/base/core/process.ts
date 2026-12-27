// omac — a command run with a time limit (#1844): spawned in its own process group, so that a timeout stops it and
// everything it started (git, gh, docker, a test runner, a shell it ran), not only the process omac launched (#1012, F28).
// No side effect on import: the worker daemon, which has no state folder of the server, runs its orders with it too.

import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';

export function killGroup(child: { pid?: number; kill: (signal?: NodeJS.Signals) => boolean }) {
  try {
    if (child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {}
  }
}

// Settled when CHILD (spawned detached) ends, or once it outlasted SECONDS: then its group is killed and the answer is
// 124 at once, even if something that left the group still holds its output open.
export function finishOrKill(child: ChildProcess, seconds: number): Promise<{ code: number; timedOut: boolean; error?: string }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      killGroup(child);
      resolve({ code: 124, timedOut: true });
    }, seconds * 1000);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: 127, timedOut: false, error: error.message });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? (signal ? 128 : 1), timedOut: false });
    });
  });
}

export type Bounded = { code: number; stdout: string; stderr: string; timedOut: boolean; error?: string };

// BIN ARGS run for at most SECONDS, STDIN on its stdin when given: its exit code (124 timed out, 127 not launched), what
// it printed on stdout and on stderr.
export function runBounded(bin: string, args: string[], { seconds, stdin, env, cwd }: { seconds: number; stdin?: string; env?: NodeJS.ProcessEnv; cwd?: string }): Promise<Bounded> {
  const child = spawn(bin, args, { cwd, env, detached: true, stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] as StdioOptions });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout!.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr!.on('data', (chunk: Buffer) => stderr.push(chunk));
  if (stdin !== undefined) {
    child.stdin!.on('error', () => {});
    child.stdin!.end(stdin);
  }
  return finishOrKill(child, seconds).then((ended) => ({
    ...ended,
    stdout: Buffer.concat(stdout).toString('utf-8'),
    stderr: Buffer.concat(stderr).toString('utf-8'),
  }));
}
