import { ErrorNotice } from './ErrorBoundary.tsx';
import type { Demo } from './ds/demos.ts';

const error = new Error('Minified React error #185; visit https://react.dev/errors/185 for the full message.');
const stay = () => {};

export const errorBoundaryDemos: Demo[] = [
  {
    id: 'errornotice', title: 'ErrorNotice', note: 'What a view, the loop band or the whole cockpit shows when it fails to draw: the error as it came and one button to reload, never a black screen.',
    render: () => (
      <div>
        <ErrorNotice error={error} onReload={stay} />
        <ErrorNotice error={error} compact onReload={stay} />
      </div>
    ),
  },
];
