import { BatchList } from './BatchList.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { BatchItem } from '@omac/cockpit/web/types.ts';

const ROOT = '/omac-demo/shop';
const PATH = `${ROOT}/51-batch`;
const item = (number: string, position: number, state: string, title: string, fields: Partial<BatchItem> = {}): BatchItem =>
  ({ root: ROOT, primary: '51', path: PATH, number, position, state, title, after: [], head: '', summary: '', question: null, answer: '', at: 0, ...fields });

export const DEMO_BATCH: BatchItem[] = [
  item('51', 0, 'done', 'Store the delivery slots', { head: '4f1c2a9e7b', summary: 'A slots table with its migration and a pure availability check, tested on a full day.' }),
  item('52', 1, 'done', 'Show the slots at checkout', { head: '9a03d6c1f2', summary: 'The checkout lists the free slots of the next three days; a taken slot is greyed out.' }),
  item('53', 2, 'blocked', 'Email the chosen slot', { question: { text: 'The shop has two mail providers. Which one sends the slot confirmation?', options: ['Postmark', 'The SMTP relay'], by: 'agent' } }),
  item('54', 3, 'doing', 'Let the customer change the slot'),
  item('55', 4, 'todo', 'Remind the customer the day before', { after: ['53'] }),
  item('56', 5, 'todo', 'Export the day\'s slots as CSV'),
];

const task = demoTask({ stage: 'working', path: PATH, root: ROOT, branch: '51-batch', issue: '51', title: 'Delivery slots', pr: '', bot: 'available', available: '1', lane: 'running' });
const noop = () => undefined;
const frame = (items: BatchItem[], fields: Record<string, string> = {}) => (
  <div style={{ display: 'flex', flexDirection: 'column', maxWidth: 760 }}><BatchList task={{ ...task, ...fields }} items={items} onCommit={noop} /></div>
);

export const batchListDemos: Demo[] = [
  {
    id: 'batch-list', title: 'Batch of tasks',
    note: 'A batch\'s card in the task: its issues in order, each with its state. A done one shows its commit (a tap opens its diff) and its summary; the one in progress waves; a blocked one shows its question with its options, Answer, Retry and Skip; a todo one says what it waits for and moves by the handle or Alt+↑/↓. The foot acts on the batch: stop after the item in progress, pause, add an issue.',
    render: () => frame(DEMO_BATCH),
  },
  {
    id: 'batch-list-waiting', title: 'Batch waiting on a blocked issue',
    note: 'No item can start: the batch waits on #53. « Open the PR without the blocked » skips the blocked items and those that wait for them, then opens the batch\'s single PR. A batch stopped by hand shows Resume on the item that starts next. omac\'s own blocking (refused twice) offers Retry and Skip.',
    render: () => frame([
      ...DEMO_BATCH.slice(0, 2),
      item('53', 2, 'blocked', 'Email the chosen slot', { question: { text: 'The delivery was refused twice: the precheck fails on web/src/Slots.tsx.', options: ['Retry', 'Skip'], by: 'omac' } }),
      item('54', 3, 'done', 'Let the customer change the slot', { head: 'c2be019d44', summary: 'A Change link on the order page reopens the slot picker.' }),
      item('55', 4, 'todo', 'Remind the customer the day before', { after: ['53'] }),
    ]),
  },
  {
    id: 'batch-list-shipped', title: 'Batch shipped',
    note: 'Once the batch\'s PR is open, its card only reads: no action on an item, the skipped one struck through.',
    render: () => frame([...DEMO_BATCH.slice(0, 2), item('53', 2, 'skipped', 'Email the chosen slot'), item('54', 3, 'done', 'Let the customer change the slot', { head: 'c2be019d44' })], { pr: '88' }),
  },
];
