// omac — why the last push of a task did not go through, from its job: git's own words, sorted by what the user can do.
import { pendingPush, taskKeys } from '@omac/cockpit/web/model.ts';
import type { Job, Task } from '@omac/cockpit/web/types.ts';

export type PushCause = 'behind' | 'rules' | 'access' | 'remote' | 'network' | 'other';
export type PushFailure = { cause: PushCause; reason: string };

// The first that matches wins: a refused account or repository is told before a remote that did not answer.
const CAUSES: [PushCause, RegExp][] = [
  ['behind', /\((fetch first|non-fast-forward|stale info)\)/i],
  ['rules', /GH006|GH013|protected branch|rule violations/i],
  ['access', /Permission\b.*\bdenied|Authentication failed|could not read (Username|Password)|Invalid username|Repository not found|returned error: 40[13]|without `?workflow`? scope/i],
  ['remote', /does not appear to be a git repository|No such remote|No configured push destination/i],
  ['network', /Could not resolve host|returned error: 5\d\d|RPC failed|timed out|Failed to connect|Connection (refused|reset|closed)|without giving a reason/i],
];

export const pushCause = (reason: string): PushCause => CAUSES.find(([, words]) => words.test(reason))?.[0] ?? 'other';

const DELIVERS = ['ship', 'draft'];
// What a delivery says when its own push was refused (ship, packages/code/lib/github.sh).
const SHIP_PUSH = /^.*?Could not push \S+( to \S+)?: /;

// The last push asked on TASK when it failed, by itself or in a delivery; null once another one runs or went through, or
// when nothing is left to push.
export function pushFailure(task: Task, jobs: Job[]): PushFailure | null {
  if (!pendingPush(task)) return null;
  const keys = taskKeys(task);
  const last = jobs.filter((job) => keys.includes(job.key) && (job.verb === 'push' || DELIVERS.includes(job.verb))).sort((one, other) => Number(other.started) - Number(one.started))[0];
  if (last?.state !== 'failed') return null;
  const said = (last.reason || last.output || '').replace(/\s+/g, ' ').trim();
  if (last.verb !== 'push' && !SHIP_PUSH.test(said)) return null;
  const reason = last.verb === 'push' ? said : said.replace(SHIP_PUSH, '').trim();
  return { cause: pushCause(reason), reason };
}
