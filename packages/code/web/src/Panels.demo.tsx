import { QaPanel } from './Panels.tsx';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { QaVerdict } from '@omac/cockpit/web/types.ts';

const task = demoTask({ stage: 'review', path: '/omac-demo/shop/41-one-page', branch: '41-one-page', issue: '41', title: 'Checkout in one page', agent_status: 'done', pr: '41', bot: 'available', available: '1', lane: 'running' });
const back = () => {};

const verdict: QaVerdict = {
  path: task.path, root: task.root, number: '41', route: 'back', reason: 'one criterion failed', ts: DEMO_AT, commit: 'aaaaaaa', verdict: 'fail', confidence: 'high', dry_run: false,
  criteria: [
    { id: 'C1', criterion: 'Address, delivery and payment are on one page', status: 'ok', proof: 'The checkout shows the three blocks without a step' },
    { id: 'C2', criterion: 'The order summary stays beside the form', status: 'ko', proof: 'On a phone the summary drops below the payment button' },
  ],
  proofs: [], question: '', summary: 'The one-page checkout works; on a phone the summary falls under the button.',
};

export const panelDemos: Demo[] = [
  {
    id: 'qaview', title: 'QAView', note: 'The QA\'s verdict: its route and confidence, each criterion ticked or crossed with its proof, what to send back.',
    render: () => (
      <div className="ds-pane">
        <QaPanel task={task} verdict={verdict} running={null} back={back} />
      </div>
    ),
  },
];
