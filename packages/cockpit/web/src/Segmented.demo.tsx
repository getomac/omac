import { useState } from 'react';
import { Segmented } from './Segmented.tsx';
import type { Demo } from './ds/demos.ts';

function SegmentedDemo() {
  const [value, setValue] = useState<'write' | 'preview'>('write');
  return <Segmented label="Write or preview" value={value} onChange={setValue} options={[{ value: 'write', label: 'Write' }, { value: 'preview', label: 'Preview' }]} />;
}

export const segmentedDemos: Demo[] = [
  {
    id: 'segmented', title: 'Segmented', note: 'A switch between a few exclusive choices, their words side by side with no tray; the chosen one in ink on a flat (#2022). Used to flip an issue between writing and its preview.',
    render: () => <SegmentedDemo />,
  },
];
