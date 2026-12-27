import { Skeleton } from './Skeleton.tsx';
import type { Demo } from './ds/demos.ts';

export const skeletonDemos: Demo[] = [
  {
    id: 'skeleton', title: 'Skeleton', note: 'A view that loads shows grey lines at the height of its real rows (comfortable 44 px or compact 32 px), never a centred loader that jumps; a wait inside a box keeps the Loader.',
    render: () => <Skeleton label="Loading the journal" rows={4} />,
  },
];
