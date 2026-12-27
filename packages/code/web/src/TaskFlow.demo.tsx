import { demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { AgentTrail, DeliveryLine } from '@omac/cockpit/web/AgentTrail.tsx';
import type { Fact, Step, Trail } from '@omac/cockpit/web/trail.ts';
import { TaskFlow } from './TaskFlow.tsx';

const LONG = 'When a task is resumed from the cockpit after its worktree was removed by hand, the loop puts it back in the queue forever without saying why, and the card keeps its old PR number';
const PR = 'https://github.com/example/shop/pull/';
const base = (issue: string, fields: Record<string, string>) =>
  demoTask({ path: `/omac-demo/shop/${issue}-flow`, branch: `${issue}-flow`, issue, title: 'Pay with a saved card', agent_status: 'done', ahead: '2', ...fields, stage: fields.stage ?? 'review', bot: 'available', available: '1', lane: 'running' });

const ago = (minutes: number) => Math.floor(Date.now() / 1000) - minutes * 60;
const agentStep = (id: string, short: string, status: Step['status'], from: number | null, to: number | null, facts: Fact[] = []): Step =>
  ({ id, short, status, started: from === null ? null : ago(from), ended: to === null ? null : ago(to), message: `m-${id}`, facts });
const trailOf = (steps: Step[], delivery: Partial<Trail['delivery']> = {}): Trail =>
  ({ steps, derived: false, delivery: { state: 'todo', wait: '', reason: '', tests: null, pr: '', pushed: false, ci: { state: 'none', checks: '' }, ...delivery } });
const AT_WORK = trailOf([
  agentStep('s0', 'Read the issue and the code', 'done', 22, 20),
  agentStep('s1', 'Add the delivery date field', 'done', 20, 12, [{ kind: 'edit', file: 'web/src/ProductPage.tsx', added: 42, removed: 6 }]),
  agentStep('s2', 'Wire the carrier estimate', 'now', 12, null, [{ kind: 'edit', file: 'core/carrier.ts', added: 18, removed: 2 }, { kind: 'tests', command: 'pnpm test -- carrier', ok: true, stale: false, seconds: 3 }]),
  agentStep('s3', 'Update the docs', 'todo', null, null),
]);
const DELIVERED = trailOf([
  agentStep('s0', 'Read the issue and the code', 'done', 90, 86),
  agentStep('s1', 'Store the saved card', 'done', 86, 60, [{ kind: 'commit', sha: '4f1c2a9', subject: 'Store the saved card' }]),
  agentStep('s2', 'Pay with it at checkout', 'done', 60, 41),
  agentStep('s3', 'Run the tests', 'done', 41, 39, [{ kind: 'tests', command: 'pnpm test', ok: true, stale: false, seconds: 112 }]),
]);
const FAILED = trailOf([
  agentStep('s0', 'Read the issue and the code', 'done', 30, 28),
  agentStep('s1', 'Offer gift wrapping', 'done', 28, 9),
], { state: 'failed', reason: 'The tests failed: pnpm test\n  FAIL src/gift.test.ts', tests: { ok: false, stale: false, seconds: 9 } });

const cases: { name: string; task: ReturnType<typeof demoTask>; trail?: Trail }[] = [
  { name: 'At work, its steps', task: base('43', { stage: 'working', ahead: '0', title: 'Show the delivery date on the product page' }), trail: AT_WORK },
  { name: 'Checks running, a long title and branch', task: base('12847', { title: LONG, branch: 'claude/12847-when-a-task-is-resumed-from-the-board-after-its-worktree-was-removed', pr: '12903', pr_url: `${PR}12903`, ci: 'pending', checks: '14/17', added: '128473', removed: '98234', unpushed: '3', upstream: '3' }) },
  { name: 'Changes requested and conflicts', task: base('58', { title: 'Offer gift wrapping', pr: '58', pr_url: `${PR}58`, ci: 'fail', checks: '5/5', review: 'changes_requested', mergeable: 'CONFLICTING', added: '64', removed: '9' }), trail: FAILED },
  { name: 'Ready to merge', task: base('45', { stage: 'merge', title: 'Accept a coupon at checkout', pr: '59', pr_url: `${PR}59`, ci: 'pass', checks: '5/5', review: 'approved', mergeable: 'MERGEABLE', added: '86', removed: '12' }), trail: DELIVERED },
  { name: 'Merging', task: base('46', { stage: 'merging', title: 'Keep the cart for a week', pr: '60', pr_url: `${PR}60`, ci: 'pass', checks: '5/5', review: 'approved', mergeable: 'MERGEABLE', added: '31', removed: '4' }) },
  { name: 'Merged', task: base('41', { stage: 'cleanup', title: 'Checkout in one page', pr: '41', pr_url: `${PR}41`, ci: 'pass', review: 'approved', merged_at: '2026-12-03T10:00:00Z', base: 'develop' }) },
  { name: 'Merged and cleaned up, its PR known from its URL', task: base('1616', { stage: 'cleanup', title: 'Fix three forbidden imports', pr: '-', pr_url: `${PR}1617`, merged_at: '2026-12-04T10:00:00Z' }) },
];

const MERGED_FILES = ['scheduler.ts', 'queue.ts', 'runs.tsx', 'checkout-one-page-with-saved-card-and-coupon.tsx', 'cart.test.ts', 'gift.css', 'i18n.json', 'README.md'];
const COMMITS = [
  { sha: '4f1c2a9e0b', subject: 'Wire up the coupon field at checkout' },
  { sha: 'b83d07c1aa', subject: 'Retry the coupon lookup with backoff' },
  { sha: '9e20f6d4c3', subject: 'Type the plan window of a coupon' },
];

// The way to main played for real, the agent goes through its steps, its branch is pushed,
// the PR's checks run, it is approved and ready; the button merges, the task turns `merging` a moment later and its PR
// is merged after a few seconds, as the server would say it. Again starts over from the agent at work.
const AGENT = ['Read the issue and the code', 'Add the coupon field at checkout', 'Retry the coupon lookup', 'Run the tests'];
const AGENT_MS = 1900;
const CI_MS = 650;
const agentAt = (at: number) => trailOf(AGENT.map((short, index) => agentStep(`s${index}`, short, index < at ? 'done' : index === at ? 'now' : 'todo', index <= at ? 10 - index * 2 : null, index < at ? 8 - index * 2 : null)));
const AT_START = base('45', { stage: 'working', ahead: '0', title: 'Accept a coupon at checkout', added: '0', removed: '0' });

function MergeDemo() {
  const [task, setTask] = useState(AT_START);
  const [trail, setTrail] = useState(agentAt(0));
  const [round, setRound] = useState(0);
  const timers = useRef<number[]>([]);
  const at = (ms: number, change: () => void) => timers.current.push(window.setTimeout(change, ms));
  const stop = () => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  };
  useEffect(() => {
    AGENT.forEach((_, index) => index && at(index * AGENT_MS, () => {
      setTrail(agentAt(index));
      setTask((current) => ({ ...current, added: String(30 * index), removed: String(4 * index) }));
    }));
    const end = AGENT.length * AGENT_MS;
    at(end, () => {
      setTrail(agentAt(AGENT.length));
      setTask((current) => ({ ...current, stage: 'ship', ahead: '3', added: '86', removed: '12' }));
    });
    at(end + 760, () => setTask((current) => ({ ...current, stage: 'ci', pr: '59', pr_url: `${PR}59`, ci: 'pending', checks: '0/5' })));
    for (let check = 1; check <= 5; check++) at(end + 760 + check * CI_MS, () => setTask((current) => ({ ...current, checks: `${check}/5` })));
    at(end + 760 + 5 * CI_MS + 300, () => setTask((current) => ({ ...current, stage: 'merge', ci: 'pass', review: 'approved', mergeable: 'MERGEABLE' })));
    return stop;
  }, [round]);
  const merge = () => {
    at(600, () => setTask((current) => ({ ...current, stage: 'merging' })));
    at(5200, () => setTask((current) => ({ ...current, stage: 'cleanup', merged_at: '2026-12-04T10:00:00Z' })));
    return Promise.resolve('ok');
  };
  const again = () => {
    stop();
    setTask(AT_START);
    setTrail(agentAt(0));
    setRound(round + 1);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-16)', maxWidth: 420 }}>
      <AgentTrail activity={{ trail }} delivery={false} />
      <TaskFlow key={round} task={task} onMerge={merge} commits={COMMITS} mergedFiles={() => Promise.resolve(MERGED_FILES)} onBranch={() => {}} />
      <TaskFlow task={task} compact />
      <div style={{ display: 'flex', gap: 'var(--space-8)' }}>
        <Button onClick={again}>Again</Button>
      </div>
    </div>
  );
}

export const taskFlowDemos: Demo[] = [
  {
    id: 'task-flow-merge', title: 'TaskFlow, the merge', note: "The way to main lived: the agent goes through its steps, its branch is pushed, the PR's checks run on a small gauge, it is approved and ready. Merge pressed (or started elsewhere): the button turns grey with its dots, the line says « Merging N commits », the commits come under it one by one; merged, « N commits merged », folded under its line, then the files merged. Under reduced motion the states come at once.",
    render: () => <MergeDemo />,
  },
  {
    id: 'task-flow', title: 'TaskFlow', note: "A task's « Delivery »: its branch with what it changed, its last commit and whether it is pushed, its PR and its checks, the review once there is one, the merge, each a line from the task's own columns: green once done, accent while it runs, amber while it waits, red when it went wrong. The merge's button at the end when the PR is ready.",
    render: () => (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 'var(--space-24)' }}>
        {cases.map(({ name, task, trail }) => (
          <div key={name}>
            <div style={{ margin: '0 0 var(--space-6)', font: '600 11px var(--meta)', color: 'var(--dim)', textTransform: 'uppercase', letterSpacing: '.04em' }}>{name}</div>
            {trail ? <><AgentTrail activity={{ trail }} delivery={false} /><DeliveryLine delivery={trail.delivery} /></> : null}
            <TaskFlow task={task} onBranch={() => {}} onMerge={() => Promise.resolve('ok')} commits={task.stage === 'merging' || task.merged_at ? COMMITS : []} />
          </div>
        ))}
      </div>
    ),
  },
  {
    id: 'task-flow-line', title: 'TaskFlow, one line', note: 'The same way as five dots on a thread, done ones in accent, a small spark looping to the step at work, the step that needs looking at in words after them (a board card); without words in the Agents list.',
    render: () => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-12)', maxWidth: 320 }}>
        {cases.map(({ name, task }) => (
          <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-12)' }}>
            <TaskFlow task={task} compact />
            <TaskFlow task={task} compact label={false} />
          </div>
        ))}
      </div>
    ),
  },
];
