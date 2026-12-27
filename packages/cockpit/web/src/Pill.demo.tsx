import { Pill } from './Pill.tsx';
import type { Demo } from './ds/demos.ts';

export const pillDemos: Demo[] = [
  {
    id: 'pill', title: 'Pill', note: 'A state in one or two words: accent while it works (with the waving dots), warn when it needs you, good when done, bad when it failed, dim when it waits; with onClick it opens what it names.',
    render: () => (
      <div className="ds-row">
        <Pill tone="accent" working>working</Pill>
        <Pill tone="warn">needs you</Pill>
        <Pill tone="good">done</Pill>
        <Pill tone="bad">failed</Pill>
        <Pill tone="dim">queued</Pill>
        <Pill tone="good" className="tests-pill" onClick={() => {}}>tests</Pill>
      </div>
    ),
  },
];
