import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { demoTask } from '@omac/cockpit/web/ds/sample.ts';
import { KeptLine } from './KeptLine.tsx';

const merged = { stage: 'cleanup', issue: '42', title: 'Pay with a saved card', branch: '42-saved-card', merged_at: '2026-12-23T10:00:00Z', agent_status: 'done', lane: 'done' };
const REASONS = ['dirty', 'commits', 'resumed', 'offline', 'failed:its session folder holds files'];

export const keptLineDemos: Demo[] = [
  {
    id: 'kept-line', title: 'Merged, its worktree kept', note: 'A merged task cleans itself up. When its worktree holds something the merge has not, one line above the field says what, with Clean up; Discard the changes when they would refuse it. A worker away: the line alone, nothing to do.',
    render: () => (
      <div className="ds-pane">
        {REASONS.map((kept) => <KeptLine key={kept} task={demoTask({ ...merged, path: `/omac-demo/shop/42-${kept.slice(0, 5)}`, kept, ...(kept === 'offline' ? { worker: 'mac' } : {}) })} />)}
      </div>
    ),
  },
];
