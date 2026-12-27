import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { PushFailedLine } from './PushFailed.tsx';
import type { PushFailure } from './pushFailure.ts';

const FAILURES: PushFailure[] = [
  { cause: 'behind', reason: '! [rejected] 42-saved-card -> 42-saved-card (fetch first)' },
  { cause: 'rules', reason: 'remote: error: GH006: Protected branch update failed for refs/heads/42-saved-card.' },
  { cause: 'access', reason: 'remote: Permission to acme/shop.git denied to me.' },
  { cause: 'remote', reason: "'origin' does not appear to be a git repository" },
  { cause: 'network', reason: 'Could not resolve host: github.com' },
  { cause: 'other', reason: 'gitleaks found a secret in config/payment.ts' },
];

export const pushFailedDemos: Demo[] = [
  {
    id: 'push-failed', title: 'A push that did not go through', note: 'At the foot of the task’s panel, over the button that pushes again; over the chat’s field on a phone. Why, and what to do; git’s own words when omac does not know the cause.',
    render: () => (
      <div className="ds-pane">
        {FAILURES.map((failure) => <div key={failure.cause} className="ctx-foot"><PushFailedLine failure={failure} /></div>)}
      </div>
    ),
  },
];
