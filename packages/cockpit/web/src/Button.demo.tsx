import { Button } from './Button.tsx';
import type { Demo } from './ds/demos.ts';

export const buttonDemos: Demo[] = [
  {
    id: 'button', title: 'Button', note: 'Default, primary for the one action that moves things on, ghost beside it, danger for what cannot be undone; disabled while its job runs.',
    render: () => (
      <div className="ds-row">
        <Button>Retry</Button>
        <Button tone="primary">Approve</Button>
        <Button tone="ghost">Cancel</Button>
        <Button tone="danger">Stop</Button>
        <Button disabled>Shipping…</Button>
      </div>
    ),
  },
];
