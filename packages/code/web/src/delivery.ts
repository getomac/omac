// The Delivery section of a task's context (#1046): which of its buttons the task needs, as a rule of the task's own
// fields (tasks.tsv), and the message the Commit form proposes. Nothing here calls omac: TaskContext draws what this says.
import type { Task } from '@omac/cockpit/web/types.ts';
import { freeProposals, pendingPush, type FreeProposals, unpushedCommits } from '@omac/cockpit/web/model.ts';

export { freeProposals, pendingPush, type FreeProposals };

export type DeliveryAction = 'commit' | 'test' | 'push' | 'pr-create' | 'pr-update';

const known = (value: string | undefined) => (value && value !== '-' ? value : '');

// The PR is behind the branch: commits it has not got, or a head that is not the one on GitHub.
export function prBehind(task: Task): boolean {
  if (!known(task.pr)) return false;
  if ((Number(task.unpushed) || 0) > 0) return true;
  const head = known(task.head);
  const prHead = known(task.pr_head);
  return !!head && !!prHead && !head.startsWith(prHead) && !prHead.startsWith(head);
}

// The buttons a task needs, in the order of the work: commit what is left, test it, push it, open or update its PR.
// A dirty tree offers only Commit before the push and the PR: ship refuses it. `hasTest`:
// the project saved a test command. The main checkout of an orchestrator is never delivered from here.
export function deliveryActions(task: Task, { hasTest = false }: { hasTest?: boolean } = {}): DeliveryAction[] {
  if (task.main === '1') return [];
  const actions: DeliveryAction[] = [];
  const dirty = task.dirty === '1';
  if (dirty) actions.push('commit');
  if (hasTest) actions.push('test');
  if (!dirty) {
    if (pendingPush(task)) actions.push('push');
    if (!known(task.pr)) {
      if ((Number(task.ahead) || 0) > 0) actions.push('pr-create');
    } else if (prBehind(task)) actions.push('pr-update');
  }
  return actions;
}

export type NextDelivery = { primary: DeliveryAction | 'pr-open' | null; more: DeliveryAction[] };
const PRIMARY: DeliveryAction[] = ['commit', 'push', 'pr-create', 'pr-update'];

// The panel's one button: the next step of the work among ACTIONS, else the PR to see, else the tests to run; the
// other actions go in its ⋯ menu, in the order of the work.
export function nextDelivery(task: Task, actions: DeliveryAction[]): NextDelivery {
  const step = PRIMARY.find((action) => actions.includes(action));
  const primary = step ?? (known(task.pr) && known(task.pr_url) ? 'pr-open' : actions.includes('test') ? 'test' : null);
  return { primary, more: actions.filter((action) => action !== primary) };
}

export type BranchFact = { state: 'dirty' | 'unpushed' | 'pushed' | 'even'; commits: number };

// Where the branch stands, as the Delivery section says it: changes left to commit, commits left to push, pushed, or
// nothing past its base.
export function branchFact(task: Task): BranchFact {
  if (task.dirty === '1') return { state: 'dirty', commits: 0 };
  if (pendingPush(task)) return { state: 'unpushed', commits: unpushedCommits(task) };
  return { state: known(task.upstream) ? 'pushed' : 'even', commits: 0 };
}


export type EnvironmentView =
  | { kind: 'none' }
  | { kind: 'launch' }
  | { kind: 'loading'; reason: string }
  | { kind: 'link' }
  | { kind: 'unpublished'; reason: string }
  | { kind: 'undeclared' }
  | { kind: 'error'; reason: string };

// What the Environment section shows of a task's front: a failed start (its message and a retry), the loader while it
// starts (a Launch in progress, an agent held for the stack, a WordPress waking) until its link exists (a port, the dev
// pane up), Launch when it is down (on a worker too: its dev window as the worker says it), then the link. A worker's front
// up there without an address on the tailnet says why (front_note, #1290). The main checkout of an orchestrator has no
// environment to launch. A project that declares no front (front_env, #1808) proposes its detection instead of a Launch.
export function environmentView(task: Task, { launching = false }: { launching?: boolean } = {}): EnvironmentView {
  const held = task.held ?? '';
  const linked = !!known(task.front) && task.dev !== 'down';
  if (task.main === '1') return linked ? { kind: 'link' } : { kind: 'none' };
  if (held.startsWith('stack-failed')) return { kind: 'error', reason: held.replace(/^stack-failed:?\s*/, '') };
  if (linked) return { kind: 'link' };
  if (launching || held === 'waking' || held.startsWith('stack')) return { kind: 'loading', reason: held.startsWith('stack:') ? held.slice(6).trim() : '' };
  if (task.front_env === 'undeclared') return { kind: 'undeclared' };
  if (task.dev === 'down') return { kind: 'launch' };
  if (task.dev === 'up' && known(task.worker)) return { kind: 'unpublished', reason: known(task.front_note) ? task.front_note : '' };
  return { kind: 'none' };
}

// What the agent last said, cut to its first sentence, without markdown marks or a leading "Done".
function firstSentence(text: string): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:#+|[-*>]|\d+[.)])\s+/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(done|ok|okay)[:.!,\s-]+/i, '');
  const sentence = plain.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? plain;
  return sentence.replace(/[.!?:]+$/, '').trim();
}

const LIMIT = 72;
const cut = (text: string) => (text.length <= LIMIT ? text : `${text.slice(0, LIMIT - 1).replace(/\s+\S*$/, '')}…`);

// The message proposed for a commit, with no model: the agent's last sentence when it said something, else the files
// the diff touches (`git status --short` lines).
export function commitProposal(files: string[], last: string): string {
  const said = firstSentence(last);
  if (said.length >= 8) return cut(said.charAt(0).toUpperCase() + said.slice(1));
  const names = files.map((line) => line.replace(/^\S+\s+/, '').replace(/^.* -> /, '').split('/').pop() ?? '').filter(Boolean);
  if (!names.length) return '';
  return cut(`Update ${names.length === 1 ? names[0] : `${names.length} files: ${names.join(', ')}`}`);
}
