// omac — a lock between writers, the bash's own (lock_take, packages/base/lib/core.sh; #1844): one protocol and one shape on
// disk for both languages, so that the Core's loop pass and the bash's `omac loop` commands never hold loop.lock at once.
//
// The directory LOCK, whose pid file names its holder. A stale lock goes to the next taker: its holder died, or the pid it
// names belongs to a process started after the lock was made, or it wrote no pid within a minute, or it is older than
// MAX_AGE seconds; and it still names the same holder once judged. One taker at a time clears a stale lock (LOCK.clear),
// judging it again first; a taker whose mkdir lands while a clear runs gives the lock back. A taker holds the lock once
// its pid is in it.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const pidOf = (lock: string): string => {
  try {
    return fs.readFileSync(path.join(lock, 'pid'), 'utf-8').trim();
  } catch {
    return '';
  }
};

// How long PID has run, in seconds (process_age, packages/base/lib/platform.sh); null when it is not running.
function processAge(pid: string): number | null {
  let etime: string;
  try {
    etime = execFileSync('ps', ['-o', 'etime=', '-p', pid], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
  if (!etime) return null;
  const [days, clock] = etime.includes('-') ? etime.split('-') : ['0', etime];
  return Number(days) * 86400 + clock.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

const alive = (pid: string) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

const minutesOld = (dir: string) => {
  try {
    return Date.now() - fs.statSync(dir).mtimeMs > 60_000;
  } catch {
    return false;
  }
};

// lock_stale
export function lockStale(lock: string, maxAge?: number): boolean {
  const holder = pidOf(lock);
  let made: number;
  try {
    made = fs.statSync(lock).mtimeMs / 1000;
  } catch {
    return false;
  }
  const age = Math.trunc(Date.now() / 1000 - made);
  const tooOld = maxAge !== undefined && age > maxAge;
  if (!tooOld && !holder && age <= 60) return false;
  if (!tooOld && holder && /^[0-9]+$/.test(holder) && alive(holder)) {
    const running = processAge(holder);
    if (running === null || running + 2 >= age) return false;
  }
  return pidOf(lock) === holder;
}

// lock_clearing
const lockClearing = (lock: string) => fs.existsSync(`${lock}.clear`) && !minutesOld(`${lock}.clear`);

// lock_clear
export function lockClear(lock: string, maxAge?: number): boolean {
  const guard = `${lock}.clear`;
  if (minutesOld(guard)) {
    try {
      fs.rmdirSync(guard);
    } catch {}
  }
  try {
    fs.mkdirSync(guard);
  } catch {
    return false;
  }
  try {
    if (!lockStale(lock, maxAge)) return false;
    fs.rmSync(lock, { recursive: true, force: true });
    return true;
  } finally {
    fs.rmSync(guard, { recursive: true, force: true });
  }
}

const lockMine = (lock: string) => pidOf(lock) === String(process.pid);

// lock_take without waiting: true once this process holds LOCK.
export function takeLock(lock: string, maxAge?: number): boolean {
  for (;;) {
    let made = false;
    try {
      fs.mkdirSync(lock);
      made = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
    }
    if (made) {
      try {
        fs.writeFileSync(path.join(lock, 'pid'), `${process.pid}\n`);
      } catch {
        return false;
      }
      if (!lockClearing(lock) && lockMine(lock)) return true;
      dropLock(lock);
      return false;
    }
    if (!(lockStale(lock, maxAge) && lockClear(lock, maxAge))) return false;
  }
}

// lock_drop: only its holder removes it.
export function dropLock(lock: string) {
  if (lockMine(lock)) fs.rmSync(lock, { recursive: true, force: true });
}
