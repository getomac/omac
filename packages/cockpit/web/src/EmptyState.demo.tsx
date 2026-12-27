import { Button } from './Button.tsx';
import { EmptyState } from './EmptyState.tsx';
import { Glyph } from './icons.tsx';
import type { Demo } from './ds/demos.ts';

export const emptyStateDemos: Demo[] = [
  {
    id: 'empty-state', title: 'Empty state', note: 'A view with nothing to show: its icon, one sentence, and the action that fills it when there is one. Never a grey sentence alone in the middle.',
    render: () => <EmptyState icon="folder" text="No project yet." action={<Button tone="primary"><Glyph name="plus" />New project</Button>} />,
  },
];
