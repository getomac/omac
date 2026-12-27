import type { PoolOptions } from '@omac/cockpit/web/claudeAccounts.ts';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { PlanTab } from './ContextTabs.tsx';
import { Plan, type Folding, type Message } from '@omac/cockpit/web/conversation/index.ts';
import { TaskContext } from './TaskContext.tsx';
import type { TestInfo } from './Delivery.tsx';
import { select } from '@omac/cockpit/web/ui.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { TaskMenu } from './Detail.tsx';

const review = demoTask({
  stage: 'review', path: '/omac-demo/shop/42-saved-card', branch: '42-saved-card', issue: '42', title: 'Pay with a saved card', agent_status: 'done',
  pr: '57', pr_url: 'https://github.com/example/shop/pull/57', account: 'claude-perso', ci: 'pending', checks: '2/5', review: 'approved', added: '128', removed: '42', head: '9a03b7d', worker: 'ax-perso', port: '3000', env: 'local', mode: 'plan-code', since: String(DEMO_AT - 900), bot: 'available', available: '1', lane: 'running' });
const mergeable = demoTask({
  stage: 'merge', path: '/omac-demo/shop/45-coupon', branch: '45-coupon', issue: '45', title: 'Accept a coupon at checkout', agent_status: 'done',
  pr: '59', pr_url: 'https://github.com/example/shop/pull/59', draft: 'false', ci: 'success', checks: '5/5', review: 'approved', ahead: '2', upstream: '0', head: '7c1e0aa', pr_head: '7c1e0aa', added: '86', removed: '12', front: 'http://localhost:3002', pages: '/cart,/checkout', port: '3002', bot: 'available', available: '1', lane: 'running' });
const asking = demoTask({ stage: 'toi', path: '/omac-demo/shop/43-delivery-date', branch: '43-delivery-date', issue: '43', title: 'Show the delivery date', agent_status: 'waiting', waits_on_you: '1', wait_kind: 'finished', bot: 'waiting', lane: 'waiting' });
const orchestrator = demoTask({ stage: 'main', path: '/omac-demo/shop', branch: 'main', main: '1', orchestrator: '1', title: 'Companion', ahead: '0', upstream: '2', dirty: '1', agent_status: 'working', account: 'claude-perso', companion: '1', bot: 'working', working: '1' });
const workflows = [
  { file: 'deploy.yml', name: 'Deploy', inputs: [] },
  { file: 'refresh-db.yml', name: 'Refresh the preprod database', inputs: [] },
];
const working = demoTask({ stage: 'working', path: '/omac-demo/wiki/7-search', project: 'wiki', root: '/omac-demo/wiki', branch: '7-search', issue: '7', title: 'Index the pages for the search box', agent_status: 'working', bot: 'working', working: '1', lane: 'running' });

const delivering = (fields: Record<string, string>) => demoTask({ ...fields, stage: 'review', path: '/omac-demo/shop/44-gift-wrap', branch: '44-gift-wrap', issue: '44', title: 'Offer gift wrapping', agent_status: 'done', added: '64', removed: '9', port: '3001', env: 'local', bot: 'available', available: '1', lane: 'running' });
const deliveries: { name: string; task: ReturnType<typeof demoTask>; test?: TestInfo }[] = [
  { name: 'Dirty tree', task: delivering({ dirty: '1', ahead: '1', upstream: '-', pr: '-' }) },
  { name: 'To push', task: delivering({ ahead: '2', upstream: '2', pr: '-' }) },
  { name: 'No PR', task: delivering({ ahead: '2', upstream: '0', pr: '-' }) },
  { name: 'PR behind HEAD', task: delivering({ ahead: '3', upstream: '0', pr: '58', pr_url: 'https://github.com/example/shop/pull/58', head: 'e4f81c2', pr_head: '9a03b7d', unpushed: '1' }) },
  { name: 'Tests passed', task: delivering({ ahead: '3', upstream: '0', pr: '58', pr_url: 'https://github.com/example/shop/pull/58', head: '9a03b7d', pr_head: '9a03b7d' }),
    test: { command: 'pnpm test', detected: '', run: { id: 'a1', command: 'pnpm test', seconds: 14, code: 0, running: false, passed: true, timedOut: false, stale: false, error: '', output: 'RUN  v2.1.4\n ✓ cart.test.ts (6)\n ✓ gift.test.ts (4)\n\nTests  10 passed (10)\n' } } },
  { name: 'Tests failed, older than the last commit', task: delivering({ ahead: '3', upstream: '0', pr: '58', pr_url: 'https://github.com/example/shop/pull/58', head: '9a03b7d', pr_head: '9a03b7d' }),
    test: { command: 'pnpm test', detected: '', run: { id: 'a2', command: 'pnpm test', seconds: 9, code: 1, running: false, passed: false, timedOut: false, stale: true, error: 'Tests failed with exit code 1', output: 'RUN  v2.1.4\n ✓ cart.test.ts (6)\n ✗ gift.test.ts (4)\n   AssertionError: expected 4.5 to be 5\n\nTests  1 failed | 9 passed (10)\n' } } },
];

const previews = { key: '0'.repeat(32), files: ['docs/emails/index.html', 'docs/emails/order-shipped.html'], views: ['view-1792300000-0-summary.html'], shots: ['front-1.png', 'front-2.png'], attachments: [{ file: 'file-1792300000-1-export.csv', name: 'export.csv' }] };

const PLAN_V1 = ['# Export the orders as CSV', '', '## Steps', '1. Add a route that streams the orders as CSV', '2. Add an Export button on the orders page'].join('\n');
const PLAN_V2 = [
  '# Export the orders as CSV, filtered', '', '## Context', 'The orders page has no export; the filters of the list should apply to it.', '',
  '## Steps', '1. **Write the CSV** in `lib/orders/csv.ts`: one line per order, its columns in the order of the table.',
  '2. **Stream it** from `GET /orders/export`, with the filters of the list as its query.', '3. **Add the Export button** above the list, next to the filters.', '',
  '## Decisions', '- The dates in ISO 8601, in UTC.', '', '## Tests', '- A case per filter in `orders.test.ts`.',
].join('\n');
const plans: Message[] = [
  { id: 'p1', role: 'tool', text: 'ExitPlanMode', plan: PLAN_V1, time: DEMO_AT - 1800 },
  { id: 'p2', role: 'tool', text: 'ExitPlanMode', plan: PLAN_V2, time: DEMO_AT - 60 },
];
const planFolding: Folding = { expanded: new Set(), toggle: () => {}, showPlan: () => select('') };

const pool: PoolOptions = {
  orchestrator: false, working: false, current: 'claude-perso',
  entries: [
    { id: 'claude-perso', agent: 'claude', current: true, state: 'ok', label: '', percent: 0 },
    { id: 'claude', agent: 'claude', current: false, state: 'window', label: 'Session (5-hour)', percent: 97 },
    { id: 'claude-pro', agent: 'claude', current: false, state: 'ok', label: '', percent: 0 },
    { id: 'claude-old', agent: 'claude', current: false, state: 'signed-out', label: '', percent: 0 },
  ],
};

export const taskContextDemos: Demo[] = [
  {
    id: 'task-context', title: 'Task context',
    note: 'Beside an open task, on a wide enough screen, its panel. The tabs by their names, the open one underlined, a count or the state\'s dot beside it; too many, they scroll, the open one in sight, the bell, ⋯, ⤢ and × always there. « Progress »: the agent\'s steps (see Agent trail), « Delivery » (branch, last commit, tests, PR, review, merge; see TaskFlow), « Where it runs » (machine, model, account, repository, issue), lines on hairlines, each only when the task has it. The foot: the next step, the front, the other actions in ⋯.',
    render: () => <div className="ds-context"><TaskContext task={review} here={false} repoUrl="https://github.com/example/shop" /></div>,
  },
  {
    id: 'task-context-previews', title: 'Task context, previews',
    note: 'The Artifacts tab: the pages it showed with --view, the files it handed over and the HTML files the branch adds or changes against its base (an index first, then by path). A click opens the page big in a frame with no script and no form, its images and styles served from the worktree; a button switches between wide and phone width (390 px). Files download.',
    render: () => <div className="ds-context"><TaskContext task={review} here={false} repoUrl="https://github.com/example/shop" previews={previews} onPreview={() => select('')} /></div>,
  },
  {
    id: 'task-context-account', title: 'Task context, account of the pool',
    note: 'With a pool of two accounts or more, the Account line is a menu: the account it runs on is ticked, one at its limit, signed out or switched off is greyed with why, and every one is greyed while the agent works. Choosing one moves the task there with its conversation; a companion asks first, as it restarts afresh.',
    render: () => <div className="ds-context"><TaskContext task={review} here={false} pool={pool} onAccount={() => select('')} /></div>,
  },
  {
    id: 'task-context-plan', title: 'Task context, plan',
    note: 'The agent\'s plan is read in a Plan tab beside the conversation, there as soon as the conversation has one: the last plan in full at the column\'s width, its title and state on top (waiting on you, else its time), the plans it replaced folded under it, newest first. In the conversation a plan is one line, « Plan — title — state », that opens the tab, as « Show the whole plan » of its review does; a plan that comes to wait on you picks the tab by itself.',
    render: () => (
      <div className="ds-context-grid">
        <figure>
          <figcaption>In the conversation</figcaption>
          <div className="journal">
            <Plan entry={{ kind: 'plan', message: plans[1], tools: [] }} open={false} waiting folding={planFolding} />
            <Plan entry={{ kind: 'plan', message: plans[0], tools: [] }} open={false} waiting={false} folding={planFolding} />
          </div>
        </figure>
        <figure>
          <figcaption>The Plan tab</figcaption>
          <div className="ds-context"><div className="ctx-body plan"><PlanTab plans={plans} waiting /></div></div>
        </figure>
      </div>
    ),
  },
  {
    id: 'task-context-orchestrator', title: 'Task context, companion',
    note: 'A companion\'s context shows the branch of the main checkout it runs in, with its commits not pushed and its uncommitted changes, and lists the project\'s GitHub Actions workflows that can be started by hand: a click opens the Actions dialog on that workflow.',
    render: () => <div className="ds-context"><TaskContext task={orchestrator} here={false} repoUrl="https://github.com/example/shop" workflows={workflows} onWorkflow={() => select('')} /></div>,
  },
  {
    id: 'task-context-delivery', title: 'Task context, delivery',
    note: 'Code says the issue, the branch and the PR (or that there is none yet); Delivery says facts, not buttons: the tests (verdict and time, their output folded under the line, and when they are older than the last commit), the last commit, and where the branch stands. At the foot, one button for the next step of the work: Commit (a small form above it, its message proposed from the agent\'s last sentence or the files changed) while the tree is dirty, then Push the branch with its commits, then Create or Update the PR, else See the PR on GitHub, else Test; the other actions in the ⋯ menu, which opens upwards.',
    render: () => (
      <div className="ds-context-grid">
        {deliveries.map((one) => (
          <figure key={one.name}>
            <figcaption>{one.name}</figcaption>
            <div className="ds-context"><TaskContext task={one.task} here={false} repoUrl="https://github.com/example/shop" delivery={{ test: one.test ?? null, proposed: 'Add gift wrapping to the cart', onAction: () => select(''), onCommit: () => select('') }} /></div>
          </figure>
        ))}
      </div>
    ),
  },
  {
    id: 'task-context-actions', title: 'Task context, the task\'s actions',
    note: 'Beside its context (1100 px and wider) the task has no bar: its actions are the ⋯ at the end of the tabs, before ⤢ (its next step first, then everything the bar\'s menu had, the front\'s pages, and the destructive actions apart), and its next step when it is not a delivery one (Merge, Clean up, Unpark, a job under way) leads the foot, the delivery\'s own step then heading the foot\'s ⋯.',
    render: () => (
      <div className="ds-context">
        <TaskContext
          task={mergeable} here={false} repoUrl="https://github.com/example/shop"
          actions={<TaskMenu task={mergeable} open={() => select('')} source="claude" workflows={[]} />}
          primary={<Button tone="primary" className="lead ctx-foot-main">Merge PR #59</Button>}
          delivery={{ test: null, onAction: () => select(''), onCommit: () => select('') }}
        />
      </div>
    ),
  },
];
