// omac — what the forks of the companions' threads do now (#1992), read from their bridges' files: the only reader of it.
// Whether a thread works is decided by atWork (companionThreads.ts); the open chat's stream (chatEvents), the threads'
// list (GET /api/launched) and the companion's face (taskLook.ts) all read it here, so none can say otherwise.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { heldThreads } from '@omac/agents/held.ts';
import { bridgeRunning } from '@omac/agents/streamBridge.ts';
import { atWork, threadsOf, type CompanionThread, type ForkNow } from './companionThreads.ts';

const textOf = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

const activityKind = (file: string): string => {
  try {
    return String(JSON.parse(textOf(file) || '{}')?.kind ?? '');
  } catch {
    return '';
  }
};

// What THREAD's fork does, from omac's state in STATEDIR: null when its bridge does not run.
export function forkNowIn(stateDir: string, thread: CompanionThread): ForkNow | null {
  if (!thread.tmux || !bridgeRunning(stateDir, thread.tmux)) return null;
  const [status = '', at] = textOf(path.join(stateDir, 'agents', thread.tmux)).trim().split(/\s+/);
  return { status, since: Number(at) || 0, activity: activityKind(path.join(stateDir, 'activity', thread.tmux)) };
}

// The threads of the companion at PATH that may work (a closed one with nothing waiting never does), each with its fork's
// agent and whether it works now; null for a chat that never had a thread apart.
export type ThreadNow = { thread: string; agent: string; working: boolean };
export function threadsNow(db: DatabaseSync, stateDir: string, companion: string): ThreadNow[] | null {
  const threads = threadsOf(db, companion);
  if (!threads.length) return null;
  const queued = heldThreads(db, companion);
  return threads.filter((thread) => thread.state !== 'closed' || queued.has(thread.id))
    .map((thread) => ({ thread: thread.id, agent: thread.tmux, working: atWork(thread, forkNowIn(stateDir, thread), queued.has(thread.id)) }));
}

// The companions, by their path, one of whose threads works now.
export function companionsAtWork(db: DatabaseSync, stateDir: string): Set<string> {
  const paths = (db.prepare('SELECT DISTINCT path FROM companion_threads').all() as { path: string }[]).map((row) => row.path);
  return new Set(paths.filter((one) => threadsNow(db, stateDir, one)?.some((thread) => thread.working)));
}
