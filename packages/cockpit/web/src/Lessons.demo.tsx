import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import { LessonDecision, LessonsList } from './Lessons.tsx';
import type { Lesson } from './lessons.ts';

const lessons: Lesson[] = [
  { id: 4, root: '/omac-demo/shop/dev/app', repo: 'app', text: 'Pass the target window to every computer use gesture that types or clicks.', source: 'agent', number: 45, state: 'proposed', at: DEMO_AT, lastInjectedAt: null, injections: 0 },
  { id: 1, root: '/omac-demo/shop/dev/api', repo: 'api', text: 'Run the Core tests before pushing a change to core/.', source: 'review', number: 42, state: 'active', at: DEMO_AT, lastInjectedAt: DEMO_AT, injections: 12 },
  { id: 3, root: '/omac-demo/shop', repo: '', text: 'Write the design docs in French, the code in English.', source: 'user', number: null, state: 'active', at: DEMO_AT - 3600, lastInjectedAt: DEMO_AT, injections: 4 },
  { id: 2, root: '/omac-demo/shop/dev/app', repo: 'app', text: 'The guest checkout reads the same cookie as the saved card.', source: 'ci', number: 40, state: 'archived', at: DEMO_AT - 86400, lastInjectedAt: null, injections: 0 },
];

export const lessonsDemos: Demo[] = [
  {
    id: 'lessons', title: 'Project lessons', note: 'Project › Lessons (#1131, #1906): the lessons of the project and of each of its repos (the repo named), the proposed ones first to accept or refuse, then the accepted ones injected into the briefs, with the budget used, those past it that no agent gets any more (#2086), their state, how many briefs got them and Archive or Restore.',
    render: () => <LessonsList lessons={lessons} used={8104} maxBytes={8000} left={[3]} onDecide={() => {}} />,
  },
  {
    id: 'lesson-decision', title: 'Lesson to decide', note: 'A proposal in the inbox: the sentence is editable, Accept (or Accept as edited) makes it active, Refuse keeps it out for good. Nothing is active without the user.',
    render: () => <LessonDecision lesson={{ id: 3, state: 'proposed', text: 'Never edit a migration that was already applied.' }} onDecide={() => {}} />,
  },
];
