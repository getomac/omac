import { useState } from 'react';
import { Tabs } from './Tabs.tsx';
import type { Demo } from './ds/demos.ts';

function TabsDemo() {
  const [value, setValue] = useState<'all' | 'done'>('all');
  return (
    <div className="view-bar">
      <h1>History</h1>
      <Tabs label="Filters" value={value} onChange={setValue} options={[{ value: 'all', label: 'All', count: 4 }, { value: 'done', label: 'Finished' }]} />
    </div>
  );
}

export const tabsDemos: Demo[] = [
  {
    id: 'tabs', title: 'Tabs', note: 'Underlined tabs filter what one view shows (the Agents\' History, the Journal\'s sources, To do\'s kinds); in a view\'s bar they run down to its hairline. Going to another view is a switch (Segmented), never tabs.',
    render: () => <TabsDemo />,
  },
];
