// omac — the user's Asana tasks (#2109, docs/ARCHITECTURE.md § « Mes tâches »), as « My tasks » and the Home show them: read live
// with every Asana key of the vault (sourceCards.ts, readMyTasks), at most every READ_SECONDS and only when asked, so never
// while nobody looks. A read that fails leaves the last good one, with its hour; it is kept in memory alone, never in
// omac.db: Asana is the reference. A task closed here (setDone) wins over a read begun before Asana had it.

import { credential, listCredentials, type Vault } from './credentials.ts';
import { SourceError, readMyTasks, setAsanaDone, type MyTask } from './sourceCards.ts';
import { failureCause, type FailureCause } from './sources.ts';

export const READ_SECONDS = 300;
export const FAILED_SECONDS = 60;
// « Try again » asks at once, but not more often than this.
export const AGAIN_SECONDS = 10;
// How long after a write a read may still show the task as it was.
const SETTLE_SECONDS = 30;
// How long a reader is kept waiting: past it, the last read is given and this one goes on for the next to find.
const PATIENCE_MS = 7000;
const WRITES_KEPT_SECONDS = 3600;
const DONE_DAYS = 7;

type Good = { tasks: MyTask[]; more: boolean; at: number };
type Account = { good: Good | null; error: unknown; begun: number; next: number; again: boolean; reading: Promise<void> | null };
// STATE: absent without any key; error when one of the keys failed, TASKS then the last read, of AT (null: never read).
export type AsanaRead = { state: 'absent' | 'ok' | 'error'; tasks: MyTask[]; at: number | null; more: boolean; error: string; cause?: FailureCause };

export function asanaTasksReader(patience = PATIENCE_MS) {
  const accounts = new Map<string, Account>();
  const writes = new Map<string, { done: boolean; at: number }>();
  const turns = new Map<string, Promise<unknown>>();

  // The projects whose own key reads, '' for a common one.
  const rootsOf = (vault: Vault) => [...new Set(listCredentials(vault.db).filter((one) => one.type === 'asana').map((one) => one.root))];

  async function refresh(vault: Vault, root: string, account: Account, now: number) {
    account.begun = now;
    account.again = false;
    try {
      const since = new Date((now - DONE_DAYS * 86_400) * 1000).toISOString();
      const read = await readMyTasks(await credential(root, 'asana', vault), since, vault.fetcher ?? fetch);
      Object.assign(account, { good: { ...read, at: now }, error: null, next: now + READ_SECONDS });
    } catch (error) {
      Object.assign(account, { error, next: now + FAILED_SECONDS });
    } finally {
      if (account.again) account.next = 0;
      account.reading = null;
    }
  }

  const asWritten = (task: MyTask, readAt: number): MyTask => {
    const write = writes.get(task.gid);
    return write && readAt < write.at + SETTLE_SECONDS && write.done !== task.done ? { ...task, done: write.done, doneAt: write.done ? write.at : null } : task;
  };

  async function read(vault: Vault, now: number, again = false): Promise<AsanaRead> {
    const roots = rootsOf(vault);
    if (!roots.length) return { state: 'absent', tasks: [], at: null, more: false, error: '' };
    const read = roots.map((root) => {
      if (!accounts.has(root)) accounts.set(root, { good: null, error: null, begun: -Infinity, next: 0, again: false, reading: null });
      return accounts.get(root)!;
    });
    const reading = Promise.all(roots.map((root, index) => {
      const account = read[index];
      if (!account.reading && (now >= account.next || (again && now - account.begun >= AGAIN_SECONDS))) account.reading = refresh(vault, root, account, now);
      return account.reading;
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reading, new Promise((resolve) => { timer = setTimeout(resolve, patience); })]);
    clearTimeout(timer);
    const slow = (account: Account) => !!account.reading && now - (account.good?.at ?? -Infinity) >= READ_SECONDS;
    for (const [gid, write] of writes) if (now - write.at > WRITES_KEPT_SECONDS) writes.delete(gid);
    const tasks = new Map(read.flatMap(({ good }) => (good?.tasks ?? []).map((task) => [task.gid, asWritten(task, good!.at)] as const)));
    const failed = read.filter((account) => account.error || slow(account));
    const shown = { tasks: [...tasks.values()], more: read.some((account) => account.good?.more) };
    if (!failed.length) return { ...shown, state: 'ok', at: Math.min(...read.map((account) => account.good!.at)), error: '' };
    const error = failed[0].error ?? new SourceError('Asana: no answer yet');
    return { ...shown, state: 'error', at: failed.every((account) => account.good) ? Math.min(...failed.map((account) => account.good!.at)) : null, error: error instanceof Error ? error.message : String(error), cause: failureCause(error) };
  }

  const wrote = (gid: string, done: boolean, at: number) => void writes.set(gid, { done, at });

  // The task closed or open again, with the key that reads it (each in turn when none does), one write of a task at a time.
  // Refused, or without an answer, it throws; when Asana may have done it all the same, the next read asks it.
  function setDone(vault: Vault, gid: string, done: boolean, now: () => number): Promise<void> {
    const write = async () => {
      const roots = rootsOf(vault);
      const has = (root: string) => !!accounts.get(root)?.good?.tasks.some((task) => task.gid === gid);
      let refused: unknown = new SourceError('Asana: no key in Settings › Accounts', 401);
      for (const root of roots.sort((a, b) => Number(has(b)) - Number(has(a)))) {
        try {
          await setAsanaDone(await credential(root, 'asana', vault), gid, done, vault.fetcher ?? fetch);
          return wrote(gid, done, now());
        } catch (error) {
          refused = error;
          if (error instanceof SourceError && [403, 404].includes(error.status)) continue;
          if (!(error instanceof SourceError) || error.status === 0 || error.status >= 500) for (const account of accounts.values()) Object.assign(account, { next: 0, again: true });
          throw error;
        }
      }
      throw refused;
    };
    const turn = (turns.get(gid) ?? Promise.resolve()).catch(() => undefined).then(write);
    turns.set(gid, turn);
    void turn.catch(() => undefined).finally(() => turns.get(gid) === turn && turns.delete(gid));
    return turn;
  }

  return { read, setDone, wrote };
}

export const ASANA_TASKS = asanaTasksReader();
