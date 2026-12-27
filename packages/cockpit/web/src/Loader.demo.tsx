import { Loader } from './Loader.tsx';
import type { Demo } from './ds/demos.ts';

export const loaderDemos: Demo[] = [
  {
    id: 'loader', title: 'Loader', note: 'Waiting on the server: the waving dots and what is loading.',
    render: () => <Loader label="Loading the projects…" />,
  },
];
