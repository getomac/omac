import { useState } from 'react';
import { CheckRow } from './CheckRow.tsx';
import type { Demo } from './ds/demos.ts';

function Rows() {
  const [done, setDone] = useState(true);
  const [ready, setReady] = useState(false);
  return (
    <ul className="rows">
      <li><CheckRow checked={done} onChange={setDone} label="An agent finished" hint="Its task is done and its report is in." /></li>
      <li><CheckRow checked={ready} onChange={setReady} label="A PR is ready to merge" hint="Green, approved, no conflict." /></li>
    </ul>
  );
}

export const checkRowDemos: Demo[] = [
  { id: 'checkrow', title: 'CheckRow', note: 'A setting that is on or off: its name and what it does under it, in a line or two, then its switch at the row\'s end (30 × 18 px, the accent when on: Toggle\'s, Lines.tsx).', render: () => <Rows /> },
];
