import { DEMO_AT } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { type RecapRow, RecapView } from './Recap.tsx';

const shot = (label: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="220" height="140"><rect width="220" height="140" fill="#e8ecf4"/><text x="110" y="74" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#556">${label}</text></svg>`)}`;
const demoShot = (_row: RecapRow, name: string) => shot(name);

const full: RecapRow = {
  root: '/omac-demo/shop', number: 42, project: 'shop', pr: '57', base: 'main', posted: true, ts: DEMO_AT, seen: false,
  recap: {
    pr: '57', base: 'main', branch: '42-saved-card', commit: 'a1b2c3d', summary: 'The checkout offers the saved card and pays with it without a new entry.',
    tests: { command: 'npm test', ok: true },
    qa: { route: 'pass', summary: 'Both criteria hold.', criteria: [{ criterion: 'The saved card shows on the checkout', status: 'ok', proof: 'card ending 4242 offered' }, { criterion: 'A removed card is no longer offered', status: 'ko', proof: 'still listed after reload' }] },
    sentBack: { review: 1, qa: 0, ci: 1 }, shots: ['qa-1.png', 'qa-2.png'],
    outcome: 'merged', issue: { number: 42, title: 'Pay with the saved card', url: '#' }, prUrl: '#', seconds: 2460, usage: { input: 18000, output: 52000, cacheRead: 910000, cacheWrite: 61000, costUsd: null }, transcript: { kind: 'claude' },
  },
};
const discarded: RecapRow = { ...full, number: 44, pr: '-', posted: false, recap: { ...full.recap, pr: null, base: null, outcome: 'discarded', prUrl: null, qa: null, tests: null, usage: null, transcript: null, shots: [] } };
const partial: RecapRow = { ...full, number: 43, posted: false, seen: true, recap: { pr: '58', base: 'main', branch: null, commit: null, summary: null, tests: null, qa: null, sentBack: { review: 0, qa: 0, ci: 0 }, shots: [] } };

export const recapDemos: Demo[] = [
  {
    id: 'recap', title: 'Recap', note: 'The recap of a task the autopilot merged: what was merged and where, the report, the tests, the QA criteria, the screenshots, how often it was sent back. A missing artifact says « not reported ».',
    render: () => (
      <div className="ds-stack">
        <RecapView row={full} shotUrl={demoShot} onSeen={() => {}} onFollowUp={() => {}} />
        <RecapView row={partial} shotUrl={demoShot} />
        <RecapView row={discarded} shotUrl={demoShot} />
      </div>
    ),
  },
];
