import { DemoSheet } from '@omac/cockpit/web/ds/DemoSheet.tsx';
import { LoopsPage } from './Loop.tsx';
import { towerLoops } from './agentList.ts';
import { demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';

const ROOT = '/omac-demo/shop';
const row = (number: string, title: string, step: string, more: Record<string, string> = {}) => ({
  project: 'shop', root: ROOT, number, title, step, need: '-', path: '', pr: '', fixes: '0', since: '0', parallel: '2', merge: '1', stopped: '0',
  notified: '-', back: '-', name: 'Checkout', profile: 'auto', review: 'ai', wait: '-', qa: 'off', agent: '-', mode: '-', env: '-', ...more,
});

const tasks = [
  demoTask({ stage: 'ci', path: '/omac-demo/shop/46-coupon-codes', branch: '46-coupon-codes', issue: '46', title: 'Coupon codes at checkout', pr: '46', ci: 'fail', bot: 'available', available: '1', lane: 'running' }),
];

// Two loops: one that needs you, one stopped; the Agents' demo shows them too.
export const demoLoop = [
  row('41', 'Checkout in one page', 'done'),
  row('42', 'Pay with a saved card', 'needs', { need: 'question', path: '/omac-demo/shop/42-saved-card' }),
  row('43', 'Show the delivery date', 'working', { path: '/omac-demo/shop/43-delivery-date' }),
  row('44', 'Gift message on the order', 'queued'),
  row('45', 'Admin help page for the restaurants', 'needs', { need: 'prompt' }),
  row('46', 'Coupon codes at checkout', 'needs', { need: 'ci', path: '/omac-demo/shop/46-coupon-codes', pr: '46' }),
  row('7', 'Index the pages for the search box', 'done', { root: '/omac-demo/wiki', project: 'wiki', name: 'Search', stopped: '1' }),
  row('8', 'Suggest a page while typing', 'queued', { root: '/omac-demo/wiki', project: 'wiki', name: 'Search', stopped: '1' }),
];

export const loopDemos: Demo[] = [
  {
    id: 'loops', title: 'Loops', note: 'A page of the Agents\' panel (#2045): one line per loop with how far it is; open, one row per issue with its step; what needs you keeps its reason and its actions in sight; a row whose pull request has a CI result shows it beside its step. Stop asks first; a loop that no longer runs is cleared.',
    render: () => <DemoSheet><div className="tower-frame"><LoopsPage loops={towerLoops(demoLoop)} loaded open="" wide tasks={tasks} onOpen={() => {}} onBack={() => {}} /></div></DemoSheet>,
  },
  {
    id: 'loops-empty', title: 'Loops · none', note: 'An old link to the loops when none runs.',
    render: () => <DemoSheet height={360}><div className="tower-frame"><LoopsPage loops={[]} loaded open="" wide onOpen={() => {}} onBack={() => {}} /></div></DemoSheet>,
  },
];
