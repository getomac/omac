import { TaskNotes } from './TaskNotes.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';

export const taskNotesDemos: Demo[] = [
  {
    id: 'task-notes',
    title: 'TaskNotes',
    note: "In a task's context, under its branch in « To main »: the other tasks of its project that change the same files (before their PRs conflict), one folded line each that unfolds to the files and a link to the other task.",
    render: () => <TaskNotes notes={{ same_files: [{ with: '/w/shop-wt/15-auth', files: ['core/server.ts', 'core/api.ts', 'core/auth.ts', 'web/src/Login.tsx'] }] }} />,
  },
];
