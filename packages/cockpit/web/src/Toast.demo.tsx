import { Button } from './Button.tsx';
import type { Demo } from './ds/demos.ts';
import { toast } from './toasts.ts';

const undo = { label: 'Undo', run: () => toast('Thread open again') };
const closed = () => toast('Thread closed', false, undo);

export const toastDemos: Demo[] = [
  {
    id: 'toast', title: 'Toast', note: 'The page\'s messages: in the bottom right corner (at the top on a phone), as wide as their words, above whatever is marked data-foot. The ring is the time left, still under the pointer or the focus; a failure stays until it is closed. Three at most, piled up, unfolded under the pointer.',
    render: () => (
      <div className="ds-row">
        <Button onClick={() => toast('Setting saved')}>Short</Button>
        <Button onClick={closed}>With an action</Button>
        <Button onClick={() => toast('“Export the orders” given to this thread', false, undo, { label: 'See', run() {} })}>Two actions</Button>
        <Button onClick={() => toast('The thread could not be closed: OMAC does not answer. Nothing has changed.', true)}>Failure</Button>
        <Button onClick={() => { toast('Setting saved'); toast('Link copied'); closed(); }}>Three in a row</Button>
      </div>
    ),
  },
];
