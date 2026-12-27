import { FreeAnswer } from './FreeAnswer.tsx';
import type { Demo } from './ds/demos.ts';

export const freeAnswerDemos: Demo[] = [
  {
    id: 'free-answer', title: 'Free answer', note: 'Under the options of a question: grows with the text, no length limit; Cmd/Ctrl+Enter sends, Enter is a new line.',
    render: () => <FreeAnswer onSend={async () => true} />,
  },
];
