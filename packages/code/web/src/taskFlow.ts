// A task's way from its issue to main (#1612): issue → branch → pull request → review → merge, each step's state read
// from the task's own columns (tasks.tsv). A step with nothing known about it stays `todo`: the flow never makes one up.
import type { Activity } from '@omac/cockpit/web/trail.ts';
import type { Task } from '@omac/cockpit/web/types.ts';

export type FlowStepId = 'issue' | 'branch' | 'pr' | 'review' | 'merge';
export type FlowState = 'done' | 'now' | 'wait' | 'bad' | 'todo';
export type FlowStep = { id: FlowStepId; state: FlowState; checks?: { done: number; total: number }; draft?: boolean };
export type TaskFlow = { steps: FlowStep[]; now: FlowStepId | null; ready: boolean };

const known = (value: string | undefined) => (value && value !== '-' ? value : '');
const AT_WORK = ['working', 'toi'];
const URGENCY: FlowState[] = ['bad', 'now', 'wait'];

function checksOf(task: Task) {
  const match = /^(\d+)\/(\d+)$/.exec(task.checks || '');
  return match && Number(match[2]) ? { done: Number(match[1]), total: Number(match[2]) } : undefined;
}

// The number of the task's PR: its open one, else the merged one whose URL the row keeps once the PR is merged (#1618).
export const prNumberOf = (task: Task) => known(task.pr) || (/\/pull\/(\d+)/.exec(known(task.pr_url))?.[1] ?? '');

// The branch the task merges into (#1673): its target (its own base, else the project's), its own base from an older
// row, main only when nothing says it.
export const baseOf = (task: Task) => known(task.target) || known(task.base) || 'main';

// A task with a way to main to show: its own worktree's branch or PR, not the main checkout nor a free session.
export const showsFlow = (task: Task) => task.main !== '1' && task.mode !== 'free' && (!!known(task.branch) || !!known(task.pr));

export function taskFlow(task: Task): TaskFlow {
  const pr = !!known(task.pr);
  const merged = !!known(task.merged_at);
  const merging = !merged && task.stage === 'merging';
  const landing = merged || merging;
  const draft = pr && task.draft === '1';
  const conflicts = /^conflicting$/i.test(task.mergeable || '');
  const changes = task.review === 'changes_requested';
  const branchNamed = !!known(task.branch);

  const branch: FlowState = !branchNamed && !pr && !landing ? 'todo'
    : pr || landing ? 'done'
    : AT_WORK.includes(task.stage) ? 'now'
    : (Number(task.ahead) || 0) > 0 ? 'done' : 'now';

  const counted = checksOf(task);
  const checks = counted ? { checks: counted } : {};
  const prStep: FlowStep = landing ? { id: 'pr', state: 'done' }
    : !pr ? { id: 'pr', state: branch === 'done' ? 'wait' : 'todo' }
    : task.ci === 'fail' ? { id: 'pr', state: 'bad', ...checks }
    : task.ci === 'pending' ? { id: 'pr', state: 'now', ...checks }
    : draft ? { id: 'pr', state: 'wait', draft: true, ...checks }
    : { id: 'pr', state: 'done', ...checks };

  const review: FlowState = landing ? 'done' : !pr || draft ? 'todo' : changes ? 'bad' : task.review === 'approved' ? 'done' : 'wait';

  // No CI to wait for (not_required, since #1496) is as good as a green one; only a red or running one holds the merge.
  const ready = pr && !landing && !draft && task.ci !== 'fail' && task.ci !== 'pending' && !conflicts && !changes;
  const merge: FlowState = merged ? 'done' : merging ? 'now' : !pr ? 'todo' : conflicts ? 'bad' : ready ? 'wait' : 'todo';

  const steps: FlowStep[] = [
    { id: 'issue', state: known(task.issue) ? 'done' : 'todo' },
    { id: 'branch', state: branch },
    prStep,
    { id: 'review', state: review },
    { id: 'merge', state: merge },
  ];

  const now = URGENCY.map((state) => steps.find((step) => step.state === state)).find(Boolean)?.id ?? null;
  return { steps, now, ready };
}

// Whether the card draws STEP: only what happened or happens, never a step that is only to come. No issue or branch
// yet, no PR opened, a review nobody gave, a merge the PR is not ready for: not there, rather than « No PR yet ».
export function stepShown(task: Task, step: FlowStep): boolean {
  if (step.id === 'issue') return !!known(task.issue);
  if (step.id === 'pr') return !!prNumberOf(task);
  if (step.id === 'review') return task.review === 'approved' || task.review === 'changes_requested';
  return step.state !== 'todo';
}

// What the merge plays (TaskFlow, #1612), from one reading of the task to the next: `launch` when the merge starts,
// `landed` when the PR is merged; nothing on a first reading, so opening a merged task plays nothing.
export type FlowMoment = 'launch' | 'landed';
export function flowMoment(before: TaskFlow | null, after: TaskFlow): FlowMoment | null {
  if (!before) return null;
  const was = before.steps[4].state;
  const is = after.steps[4].state;
  if (is === 'done' && was !== 'done') return 'landed';
  if (is === 'now' && was !== 'now') return 'launch';
  return null;
}

// The merge as the card plays it (#1612, #1671): `ready` offers its button; once pressed here or started elsewhere,
// `merging` until the PR is merged and its commits have come (`running`), then `merged`. The steps already done are not
// played again. Nothing to merge, or a step gone wrong: null, no button.
export type MergePhase = 'ready' | 'merging' | 'merged';
export const MERGE_STEP = 4;
export function mergePhase(flow: TaskFlow, play: { pressed: boolean; running: boolean }): MergePhase | null {
  const merge = flow.steps[MERGE_STEP].state;
  if (merge === 'done' && !play.running) return 'merged';
  if (merge === 'done' || merge === 'now' || (play.pressed && merge !== 'bad')) return 'merging';
  return flow.ready ? 'ready' : null;
}

// The commits a merge takes to its base, as the agent's trail holds them: each once, in the order they were made.
export type FlowCommit = { sha: string; subject: string };
export function commitsOf(activity: Activity | null | undefined): FlowCommit[] {
  const seen = new Set<string>();
  const commits: FlowCommit[] = [];
  for (const step of activity?.trail.steps ?? [])
    for (const fact of step.facts)
      if (fact.kind === 'commit' && fact.sha && !seen.has(fact.sha)) {
        seen.add(fact.sha);
        commits.push({ sha: fact.sha, subject: fact.subject });
      }
  return commits;
}

// The files a turn changed, with its diff and restore (#1658), belong to a task's own worktree: the companion works on
// the main checkout, where they would only show its notes or the others' work.
export const showsTurnFiles = (task: Task) => task.main !== '1' && task.orchestrator !== '1';
