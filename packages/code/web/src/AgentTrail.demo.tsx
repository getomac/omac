import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { demoTask } from '@omac/cockpit/web/ds/sample.ts';
import { TaskContext } from './TaskContext.tsx';
import type { Activity, Delivery, Fact, Step } from '@omac/cockpit/web/trail.ts';
import { select } from '@omac/cockpit/web/ui.ts';

const NOW = () => Math.floor(Date.now() / 1000);
const task = (fields: Record<string, string> = {}) => demoTask({ stage: 'working', path: '/omac-demo/shop/1052-startbox', branch: '1052-startbox', issue: '1052', title: 'Everything is set in the startbox', agent_status: 'working', account: 'claude-perso', ...fields, bot: 'working', working: '1', lane: 'running' });

const step = (id: string, text: string, status: Step['status'], minutes: number | null, over: Partial<Step> = {}): Step => {
  const at = NOW();
  return { id, text, status, started: minutes === null ? null : at - (status === 'now' || status === 'wait' ? 120 : 600) - minutes * 60, ended: status === 'done' && minutes !== null ? at - 600 : null, message: `m-${id}`, facts: [], ...over };
};
const delivery = (over: Partial<Delivery> = {}): Delivery => ({ state: 'todo', wait: '', reason: '', tests: null, pr: '', pushed: false, ci: { state: 'none', checks: '' }, ...over });
const activity = (steps: Step[], derived = false, deliver = delivery()): Activity => ({ trail: { steps, derived, delivery: deliver } });

const inProgressFacts: Fact[] = [
  { kind: 'edit', file: 'web/src/Proposals.tsx', added: 42, removed: 18 },
  { kind: 'tests', command: 'pnpm test -- proposals', ok: true, stale: false, seconds: 3 },
  { kind: 'commit', sha: '2563006', subject: 'Proposals start from the home' },
];
const working = activity([
  step('s0', 'Read the issue and the code', 'done', 1),
  step('s1', 'Extract the badge of the home issue into a shared module', 'done', 6, { short: 'Extracting the badge' }),
  step('s2', 'Wire the issue panel', 'done', 9),
  step('s3', 'Wire the proposals', 'now', 2, { short: 'Wiring the proposals', facts: inProgressFacts }),
  step('s4', 'Update the docs and the labels', 'todo', null),
]);

const waitingMerge = activity([
  step('s0', 'Plan the delivery', 'done', 4), step('s1', 'Code the delivery', 'done', 31), step('s2', 'Slim down the report', 'done', 12),
  step('s3', 'Wire the loop', 'done', 8), step('s4', 'Fixtures and docs', 'done', 10),
], false, delivery({ state: 'wait', wait: 'merge', tests: { ok: true, stale: false, seconds: 112 }, pr: '51', pushed: true, ci: { state: 'pass', checks: '4/4' } }));

const undelivered = activity([
  step('s0', 'Plan the delivery', 'done', 4), step('s1', 'Code the delivery', 'done', 31), step('s2', 'Fixtures and docs', 'done', 10),
], false, delivery({ state: 'failed', reason: 'The tests failed: pnpm test\n  FAIL src/cart.test.ts\n  expected 4.5 to be 5', tests: { ok: false, stale: false, seconds: 9 } }));

const derived = (id: string, kind: NonNullable<Step['derived']>['kind'], count: number, status: Step['status'], file?: string, facts: Fact[] = []): Step => ({
  id, status, derived: { kind, count, ...(file ? { file } : {}) }, started: NOW() - 300, ended: status === 'done' ? NOW() - 200 : null, message: `m-${id}`, facts,
});
const noList = activity([
  derived('d1', 'edit', 1, 'done', 'web/src/TaskContext.tsx', [{ kind: 'edit', file: 'web/src/TaskContext.tsx', added: 12, removed: 3 }]),
  derived('d2', 'tests', 1, 'now', undefined, [{ kind: 'tests', command: 'pnpm test', ok: false, stale: false, seconds: 4 }]),
], true);

const planned = (id: string, text: string, status: Step['status'], over: Partial<Step> = {}): Step => step(id, text, status, status === 'todo' ? null : 4, over);
const launched = activity([
  planned('s0', 'Write the CSV formatter', 'todo'), planned('s1', 'Add the orders.csv route', 'todo'),
  planned('s2', 'Wire the Export button', 'todo'), planned('s3', 'Test it on awkward values', 'todo'),
]);
const followed = activity([
  planned('s0', 'Write the CSV formatter', 'done'),
  planned('s1', 'Add the orders.csv route', 'now', { facts: [{ kind: 'tests', command: 'pnpm test -- csv', ok: false, stale: false, seconds: 4 }] }),
  step('s3', 'Escape formulas in cells', 'todo', null),
  planned('s4', 'Test it on awkward values', 'todo'),
]);
const rewritten: Activity = { trail: { ...followed.trail, rewritten: true, steps: [step('s0', 'Something else entirely', 'now', 1)] } };

const previews = { key: '0'.repeat(32), files: ['docs/recap.html'], views: [], shots: ['front-1.png', 'front-2.png'], attachments: [] };
const capture = { busy: false, label: '', onCapture: () => select('') };

const context = (fields: Record<string, string>, shown: Activity, width?: number) => (
  <div className="ds-context" style={width ? { width } : undefined}>
    <TaskContext task={task(fields)} here={false} repoUrl="https://github.com/example/shop" activity={shown} previews={previews} onPreview={() => select('')} onStep={() => select('')} onResume={() => select('')} capture={capture} />
  </div>
);

export const agentTrailDemos: Demo[] = [
  {
    id: 'agent-trail', title: 'Agent trail',
    note: 'First in a task\'s panel: the step the agent is on, large, under its place among them (« Step 4 of 5 ») and how long they took in all, a bar of one segment a step, then the steps of its work list as short titles (its short form when it wrote one, else the long one on hover), each with its duration; the one it is on unfolded with what just happened under it (file and lines, tests with their verdict, commits, a question). A long form that only repeats the title in another tense is not shown again. A click unfolds another step and opens the conversation where it began. omac\'s delivery is under « Delivery ».',
    render: () => context({}, working),
  },
  {
    id: 'agent-trail-merge', title: 'Agent trail, delivery waiting',
    note: 'Every step done and what the delivery waits for in amber (merge, sensitive files, a question, a permission): omac\'s tests with their time, the push and the PR, the CI.',
    render: () => context({ stage: 'merge', pr: '51', pr_url: 'https://github.com/example/shop/pull/51', agent_status: 'done' }, waitingMerge),
  },
  {
    id: 'agent-trail-undelivered', title: 'Agent trail, not delivered',
    note: 'A delivery omac could not make is red, with the reason it gives (a refused push, tests that failed).',
    render: () => context({ stage: 'toi', agent_status: 'done' }, undelivered),
  },
  {
    id: 'agent-trail-no-list', title: 'Agent trail, without a work list',
    note: 'An agent that keeps no list still has a trail, deduced from its actions without a model: an edit, the tests it ran; « Explore » alone while it reads and looks around, gone once it moves on. How many will come is unknown: neither the total nor the bar.',
    render: () => context({}, noList),
  },
  {
    id: 'agent-trail-plan', title: 'Agent trail, the approved plan',
    note: 'Once you launch a plan, its steps (as you left them) are the trail until the agent writes its own list: nothing has begun yet.',
    render: () => context({}, launched),
  },
  {
    id: 'agent-trail-plan-followed', title: 'Agent trail, plan followed and changed',
    note: 'The agent\'s list read against the plan: its steps that are the plan\'s, the one it added in its place; one of the plan\'s it gave up is not shown. The step that failed its tests unfolds a « Resume from here » that sends the agent that step and the ones after it.',
    render: () => context({}, followed),
  },
  {
    id: 'agent-trail-plan-rewritten', title: 'Agent trail, plan rewritten',
    note: 'A list with nothing of the plan you approved: the trail shows the agent\'s own and says so.',
    render: () => context({}, rewritten),
  },
  {
    id: 'agent-trail-phone', title: 'Agent trail, phone',
    note: 'On a phone the context is a sheet over the task, 300 px wide here: the titles stay on one line, cut on a word.',
    render: () => context({ stage: 'merge', pr: '51', agent_status: 'done' }, waitingMerge, 300),
  },
  {
    id: 'agent-trail-phone-working', title: 'Agent trail, phone, at work',
    note: 'The step under way unfolded at 300 px. Where the context is not beside the conversation (a phone, a narrow window), the same trail sits at the foot of the conversation while the agent works through its list, in place of the old work list.',
    render: () => context({}, working, 300),
  },
];
