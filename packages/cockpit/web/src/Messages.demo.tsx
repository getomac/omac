import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import { DemoSheet } from './ds/DemoSheet.tsx';
import { useWide } from './Items.tsx';
import type { InboxMessage } from './inbox.ts';
import { useState } from 'react';
import { MailboxList, type ReadNav } from './Mailbox.tsx';
import type { ReadFolder } from './places.ts';
import type { TriageItem, TriageView } from './TriageFolder.tsx';
import type { Task } from './types.ts';
import { MessageBody, MessageCard, type MessageHandlers } from './Messages.tsx';

const base: InboxMessage = { id: 1, at: DEMO_AT, authorKind: 'task', author: 'claude', root: '/omac-demo/shop', path: '/omac-demo/shop-wt/42', number: 42, title: 'The saved card also breaks the guest checkout', body: 'While on **#42** I found that the *guest* checkout reads the same cookie.\n\n- `checkout.ts:88`\n- not in this issue\'s scope', files: [{ name: 'guest-checkout.png' }, { name: 'trace.txt' }], important: false, error: false, read: false, archived: false, lesson: null };
const capture = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600"><rect width="960" height="600" fill="#f4f6fa"/><rect width="960" height="64" fill="#3b6ef5"/><rect x="60" y="110" width="840" height="80" rx="10" fill="#dfe5f0"/><rect x="60" y="230" width="400" height="300" rx="10" fill="#e6ebf3"/><rect x="500" y="230" width="400" height="300" rx="10" fill="#f6d9d9"/><text x="480" y="160" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#445">Guest checkout</text></svg>')}`;
const handlers: MessageHandlers = { onRead: () => {}, onArchive: () => {}, onReply: () => {}, onTask: () => {}, onOpenTask: () => {}, onCards: () => {}, fileUrl: (_message, name) => (name.endsWith('.png') ? capture : '#') };

// To read (#1760) on sample data: a routine's report three times today (one row ×3) with a table, a task's demo, omac's
// recap yesterday, and the incoming triage's folders.
const NOW = Math.floor(new Date(2026, 11, 9, 17, 30).getTime() / 1000);
const at = (day: number, hour: number, minute = 0) => Math.floor(new Date(2026, 11, day, hour, minute).getTime() / 1000);
const SHOP = '/omac-demo/shop';
const AGENCY = '/omac-demo/agency';
const readTasks = [
  { root: SHOP, project: 'Shop', path: '/omac-demo/shop', orchestrator: '1' },
  { root: AGENCY, project: 'Agency', path: '/omac-demo/agency', orchestrator: '1' },
] as unknown as Task[];
const report = `#### Checkout error follow-up (#143), 4 pm\n\n**Verdict: waiting for a full day after the fix.** Today already shows 2 sessions with the error out of 25 checkout sessions.\n\n| Date | Sessions with the error | Checkout sessions | Rate |\n| --- | --- | --- | --- |\n| 01/12 | 7 | 93 | 7.5 % |\n| 02/12 | 8 | 77 | 10.4 % |\n| 03/12 | 12 | 72 | 16.7 % |\n| 09/12 (today) | 2 | 25 | 8.0 % |\n\n- **Average before** : 8.4 sessions a day, 11.2 % of checkout sessions.\n- **Average after** : no full day yet; see the [GA4 report](https://analytics.google.com/x) and the [Asana task](https://app.asana.com/0/1/2).`;
const send = (id: number, fields: Partial<InboxMessage>): InboxMessage => ({ ...base, id, root: SHOP, path: SHOP, number: null, authorKind: 'routine', files: [], read: true, ...fields });
const inbox: InboxMessage[] = [
  send(1, { title: 'Checkout error follow-up (#143)', at: at(9, 15, 1), body: report, read: false }),
  send(2, { title: 'Checkout error follow-up (#143)', at: at(9, 11, 1), body: 'Checkout fix 143 (noon): verdict waiting. No full day yet after the fix.' }),
  send(3, { title: 'Checkout error follow-up (#143)', at: at(9, 7, 0), body: 'Checkout fix 143 (8 am): verdict waiting. There is no full day after the fix yet.' }),
  send(4, { title: 'Morning digest', root: AGENCY, at: at(9, 7, 46), body: '#### Today\n\n- **Due today (3)**: site launch, tracking, sitemap.\n- **Late (2)**: Airtable script, schema.org.', read: false }),
  send(5, { title: 'Demo #1696: sign-in link', authorKind: 'task', number: 1696, at: at(8, 11, 21), body: 'The cockpit of branch 1696 runs on the real data.' }),
  send(6, { title: '6 choices made without you', authorKind: 'omac', at: at(8, 6, 4), body: '**#1696**\n\n- `?dir=` added to GET /api/project/files.' }),
];
const triageItem = (id: number, verdict: 'inform' | 'ignore', fields: Partial<TriageItem>): TriageItem => ({
  id, root: AGENCY, source: 'gmail', externalId: `x${id}`, link: 'https://mail.google.com/mail/u/0/#inbox/x', subject: '', lastFrom: '', addressed: 'to', summary: '', at: at(9, 17, 1),
  verdict, confidence: 0.9, category: '', reason: '', state: 'settled', settledBy: 'poll', ...fields,
});
const triage: TriageView = {
  sources: [], tokens: { runs: 0, input: 0, output: 0, costUsd: 0 },
  items: {
    decide: [],
    inform: [
      triageItem(11, 'inform', { subject: '[Shop] Password changed', lastFrom: 'Shop Cosmetics', summary: 'Shop Cosmetics reports a password change on an account of their WordPress site; check whether the agency made it.', reason: 'An automatic WordPress notification, the same kind as the earlier ones; nothing new to decide.' }),
      triageItem(12, 'inform', { source: 'slack', subject: 'PR merged: the trace under each message is read and tested', lastFrom: 'omac', summary: 'The trace under each companion message is read and tested on merged main.', reason: 'omac’s automatic notice on a task that has its own card.', at: at(9, 16, 10) }),
    ],
    ignore: [
      triageItem(21, 'ignore', { subject: 'New optional scopes available across your connected apps', lastFrom: 'HubSpot', summary: 'HubSpot announces new optional scopes for connected apps.', reason: 'An automatic notification with no request; validated preference: ignore.' }),
    ],
  },
};

function ReadDemo({ source: first = 'messages', wide }: { source?: ReadFolder; wide?: boolean }) {
  const [where, setWhere] = useState<{ source: string; mail: string }>({ source: first, mail: '' });
  const [messages, setMessages] = useState(inbox);
  const nav: ReadNav = { ...where, go: (to) => setWhere((now) => ({ source: to.source ?? now.source, mail: to.mail })) };
  const mark = (ids: number[], read: boolean) => setMessages((now) => now.map((one) => (ids.includes(one.id) ? { ...one, read } : one)));
  const archive = (ids: number[]) => setMessages((now) => now.filter((one) => !ids.includes(one.id)));
  const view = <MailboxList wide={wide} now={NOW} data={{ inbox: messages, tasks: readTasks, triage, mark, archive }} nav={nav} />;
  const screenWide = useWide();
  return (wide ?? screenWide) ? <DemoSheet>{view}</DemoSheet> : <div className="ds-read">{view}</div>;
}

export const messagesDemos: Demo[] = [
  {
    id: 'mailbox', title: 'To read', note: 'To read (#1760, docs/mockups/cockpit-iso-vues.html): the panel holds the search and the folders (Journal, Kept for info, Ignored), the list by day (ListDetail.tsx) one row per title and day, the unread in ink with a dot, the sends of the day counted; the row open beside it on a 640 px column: its actions on top, its sender, the earlier sends folded, its Markdown, the cards it made on one line, the reply to its project\'s companion at the foot. A phone: the search and the folders over the list, a row opened in its place.',
    render: () => <ReadDemo />,
  },
  {
    id: 'mailbox-kept', title: 'To read, kept for info', note: 'An item of the incoming triage open: It was to handle, Ignore from now on, its source; its summary; why the triage kept it.',
    render: () => <ReadDemo source="informed" />,
  },
  {
    id: 'messages', title: 'Inbox message', note: 'A message that blocks nothing: the unread in bold with a bar, an important one tagged (it also notifies the phone). Opened, it shows its Markdown, its images as thumbnails that open the viewer, its other files and the actions: mark read, archive, reply to its author, make a task of it.',
    render: () => (
      <div className="ds-stack">
        <MessageCard message={base} tasks={[]} open handlers={handlers} />
        <MessageCard message={{ ...base, id: 2, authorKind: 'orchestrator', author: 'orchestrator', number: null, title: 'Loop over: 3 merged, 1 left', important: true, files: [] }} tasks={[]} handlers={handlers} />
        <MessageCard message={{ ...base, id: 3, authorKind: 'routine', title: 'Weekly dependency check', body: '', files: [], read: true }} tasks={[]} handlers={handlers} />
      </div>
    ),
  },
];
