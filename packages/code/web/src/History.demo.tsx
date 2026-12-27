import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { DemoSheet } from '@omac/cockpit/web/ds/DemoSheet.tsx';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { HistoryFilter } from '@omac/cockpit/web/places.ts';
import { type HistoryData, HistoryView } from './History.tsx';
import type { HistoryRow } from './history.ts';

const ROOT = '/omac-demo/shop';
const rows: HistoryRow[] = [
  { key: 'proposal:1', kind: 'cards', at: DEMO_AT - 600, title: 'Reply sent to Priya (Northwind)', root: ROOT, number: null, what: 'done' },
  { key: 'done:a', kind: 'done', at: DEMO_AT - 1200, title: 'Each triage decision is prepared with the other sources', root: ROOT, number: 1505, what: 'merged' },
  { key: 'done:b', kind: 'done', at: DEMO_AT - 1300, title: 'What waits is ranked by importance and urgency, whatever the project it comes from', root: ROOT, number: 1506, what: 'closed' },
  { key: 'events:c', kind: 'events', at: DEMO_AT - 2400, title: 'Keep the typed prompt in the start box', root: ROOT, number: 1332, what: 'conflict' },
  { key: 'messages:d', kind: 'archived', at: DEMO_AT - 3 * 3600, title: 'Morning digest, December 1', root: ROOT, number: null, what: 'archived' },
  { key: 'card:e', kind: 'cards', at: DEMO_AT - 86400, title: 'Start #1498', root: '', number: null, what: 'dismissed' },
];
const tasks = [demoTask({ stage: 'review', root: ROOT, project: 'shop', path: `${ROOT}-wt/1332`, bot: 'available', available: '1', lane: 'running' })];

// The History on sample rows, also a page of the Agents' demo (Agents.demo.tsx).
export function DemoHistory({ wide, state = 'ready', none = false, first = '', onBack = () => {} }: { wide: boolean; state?: HistoryData['state']; none?: boolean; first?: string; onBack?: () => void }) {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [open, setOpen] = useState(first);
  return (
    <HistoryView data={{ rows: none ? [] : rows, tasks, state, retry: () => {} }} now={DEMO_AT} wide={wide} filter={filter} open={open} onFilter={setFilter} onOpen={setOpen} onBack={onBack}
      body={() => <p className="ld-words history-result">Sent from gmail at 21:05, the reply as accepted.</p>} />
  );
}

const page = (state: HistoryData['state'], none = true) => () => <DemoSheet><div className="tower-frame"><DemoHistory wide state={state} none={none} /></div></DemoSheet>;

export const historyDemos: Demo[] = [
  { id: 'history-empty', title: 'History · empty', note: 'Nothing is over yet: the page says what will come here.', render: page('ready') },
  { id: 'history-loading', title: 'History · loading', note: 'Before it is read, rows drawn as the real ones, grey bars that breathe.', render: page('loading') },
  { id: 'history-failed', title: 'History · not read', note: 'It could not be read: why, and a way to try again. When a part of it was read, its rows stand under a line that says so.', render: () => <>{page('failed')()}{page('failed', false)()}</> },
  {
    id: 'history-phone', title: 'History · phone', note: 'A phone: a way back to the Agents, the tabs scrolling sideways, the list; a row opens over it.',
    render: () => <div className="todo-demo-phones">{['', 'done:a'].map((first) => <div key={first} className="todo-demo phone"><div className="tower-frame" style={{ height: 760 }}><DemoHistory wide={false} first={first} /></div></div>)}</div>,
  },
];
