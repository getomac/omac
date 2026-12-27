import { useState } from 'react';
import { AutopilotMark, AutopilotSwitch, EnvSwitch } from './AutopilotMark.tsx';
import type { Demo } from './ds/demos.ts';

export const autopilotMarkDemos: Demo[] = [
  { id: 'autopilot-mark', title: 'AutopilotMark', note: 'Beside the project of a card, a filter badge or a companion pill: the task or loop is in autopilot, its plans are approved as they arrive. The tooltip names the branch it merges into.', render: () => <AutopilotMark branch="preprod" /> },
  { id: 'autopilot-switch', title: 'AutopilotSwitch', note: "In the Start, for every agent: the switch then the bolt, lit when the task starts in autopilot (off by default, also in a loop's launch). Off, a normal task: its plan waits for Approve and you merge.", render: () => <SwitchDemo /> },
  { id: 'env-switch', title: 'EnvSwitch', note: "In the home's task box, beside the autopilot's, for a project with an environment (never toward the companion): lit, the environment comes up in the background and the agent starts at once; off, nothing is brought up. The last choice is kept per project.", render: () => <EnvSwitchDemo /> },
];

function EnvSwitchDemo() {
  const [on, setOn] = useState(true);
  return (
    <>
      <EnvSwitch on={on} change={setOn} />
      <EnvSwitch on={!on} change={(next) => setOn(!next)} />
    </>
  );
}

function SwitchDemo() {
  const [on, setOn] = useState(false);
  return (
    <>
      <AutopilotSwitch on={on} change={setOn} />
      <AutopilotSwitch compact on={on} change={setOn} />
    </>
  );
}
