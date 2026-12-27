import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { DEMO_AT } from '@omac/cockpit/web/ds/sample.ts';
import type { WatchInfo } from '@omac/cockpit/web/types.ts';
import { WatchPanel, WatchRow, type WatchTarget } from './Watches.tsx';

const ROOT = '/omac-demo/omac';
const target: WatchTarget = { root: ROOT, kind: 'task', id: '/omac-demo/omac-wt/1637', pr: '1640', issue: '1637', label: 'Plan the notebook watches' };
const watch = (fields: Partial<WatchInfo>): WatchInfo => ({ id: 1, root: ROOT, targetKind: 'task', target: target.id, event: 'plan', action: 'alert', channels: ['cockpit', 'phone'], instruction: '', label: target.label, author: 'user', state: 'active', at: DEMO_AT - 600, firedAt: null, path: '', firedText: '', dueAt: null, delay: null, ...fields });
const watches: WatchInfo[] = [
  watch({ id: 1 }),
  watch({ id: 2, targetKind: 'pr', target: '1640', event: 'ready', action: 'wake', channels: [], instruction: 'review the PR then propose the merge', author: 'companion' }),
  watch({ id: 3, event: 'pr', state: 'fired', firedAt: DEMO_AT - 300, path: target.id, channels: ['slack'] }),
];
const reminders: WatchInfo[] = [
  watch({ id: 4, targetKind: 'none', target: '', event: 'time', action: 'wake', channels: [], dueAt: DEMO_AT + 7 * 86400, label: 'Fable for the companions', instruction: 'measure the cost then decide whether the companions move to Fable', author: 'companion' }),
  watch({ id: 5, event: 'time', dueAt: DEMO_AT + 86400 - 5 * 3600, instruction: 'look at the plan again' }),
  watch({ id: 6, targetKind: 'pr', target: '1738', event: 'done', action: 'wake', channels: [], delay: 7 * 86400, instruction: 'decide on Fable from the measure', author: 'companion' }),
];
const nothing = () => {};

export const watchesDemos: Demo[] = [
  {
    id: 'watch-panel', title: 'Notify me',
    note: "« Notify me » on a task or its PR (#1638): the target's watches (active: the event and where omac tells you, or the companion it wakes with its instruction; fired: when), then « On an event » or « At a date »: the events to tick, a watch each, the channels' switches, and the button at its foot. omac tells you itself, without the companion.",
    render: () => <div style={{ width: 320, background: 'var(--surface)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--float)' }}><WatchPanel target={target} watches={watches} lang="" onDone={nothing} /></div>,
  },
  {
    id: 'watch-rows', title: 'Watches',
    note: 'Settings › Watches: every watch of every project, its project, its target and its event; the active first, then those fired this week.',
    render: () => <ul className="watch-list" style={{ width: '100%', maxWidth: 520 }}>{[...reminders, ...watches].map((one) => <WatchRow key={one.id} watch={one} withTarget project="omac" lang="" />)}</ul>,
  },
  {
    id: 'watch-remind', title: 'Remind me…',
    note: "« Remind me… » (#1740), the panel « At a date »: in an hour, tomorrow 9:00, in a week or a date picked, what about, where; the reminder shows with a clock and its date. On a proposal, the panel has the date alone.",
    render: () => <div style={{ width: 320, background: 'var(--surface)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--float)' }}><WatchPanel target={target} watches={[reminders[1]]} lang="" onDone={nothing} mode="date" /></div>,
  },
];
