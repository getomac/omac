import { Conversation, type useChat } from '@omac/cockpit/web/Chat.tsx';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { language } from '@omac/cockpit/web/i18n.ts';
import { LaunchedFoot, launchedSlot, type Exchanges, type Launched } from './Launched.tsx';

// Times from the page's clock: the chips say « 2 h ago », the first exchange is two days old and folds by itself.
const NOW = Math.floor(Date.now() / 1000);
const ROOT = '/omac-demo/shop';
// What the chips leave aside: the thread's agents and spans (Threads.demo.tsx draws them).
const FLAT = { agents: [], spans: [], state: 'answered' as const, back: null, line: '' };
const chip = (fields: Partial<Launched> & Pick<Launched, 'kind' | 'key' | 'label' | 'state' | 'tone'>): Launched => ({ service: 'project', project: 'shop', waits: false, at: NOW - 7200, open: {}, ...fields });

const messages: Message[] = [
  { id: 'x1', role: 'user', text: 'Start #412, the CSV export of the orders.', time: NOW - 2 * 86400 },
  { id: 'x1t', role: 'tool', text: 'mcp__omac__start', detail: 'shop #412', time: NOW - 2 * 86400 + 20, status: 'ok' },
  { id: 'x1a', role: 'assistant', text: 'Started #412 in plan-code on ax-perso.', time: NOW - 2 * 86400 + 40 },
  { id: 'x2', role: 'user', text: 'Draft a follow-up mail to Acme about the Q4 quote.', time: NOW - 3 * 3600 },
  { id: 'x2t', role: 'tool', text: 'mcp__omac__propose', detail: 'mail', time: NOW - 3 * 3600 + 30, status: 'ok' },
  { id: 'x2a', role: 'assistant', text: 'The mail waits in **To do**: a short reminder of the quote sent on the 2nd, with the PDF again.', time: NOW - 3 * 3600 + 50 },
  { id: 'x3', role: 'user', text: 'Fix the cart total rounding, and tell me when its PR is ready.', time: NOW - 2 * 3600 },
  { id: 'x3t', role: 'tool', text: 'mcp__omac__start', detail: 'shop #418', time: NOW - 2 * 3600 + 20, status: 'ok' },
  { id: 'x3w', role: 'tool', text: 'mcp__omac__watch', detail: 'pr ready', time: NOW - 2 * 3600 + 30, status: 'ok' },
  { id: 'x3a', role: 'assistant', text: 'Started #418 in code. I set a watch: omac tells you as soon as its PR is ready to merge.', time: NOW - 2 * 3600 + 45 },
  { id: 'x3b', role: 'assistant', text: 'It found the cause: the total rounds each line before adding them.', time: NOW - 3000 },
];

const exchanges: Exchanges = {
  x1: { ...FLAT, replies: 1, waits: false, last: NOW - 2 * 86400 + 40, items: [chip({ kind: 'task', key: 't412', label: 'CSV export of the orders', state: 'merged', tone: 'good', at: NOW - 2 * 86400 })] },
  x2: { ...FLAT, replies: 1, waits: true, last: NOW - 3 * 3600 + 50, items: [chip({ kind: 'card', key: 'c7', label: 'Follow-up: Q4 quote for Acme', service: 'gmail', state: 'pending', tone: 'warn', waits: true, at: NOW - 3 * 3600 })] },
  x3: {
    ...FLAT, replies: 2, waits: false, last: NOW - 3000, items: [
      chip({ kind: 'task', key: 't418', label: 'Cart total rounding', state: 'working', tone: 'accent', at: NOW - 2 * 3600 }),
      chip({ kind: 'watch', key: 'w5', label: 'PR of #418', service: 'watch', event: 'ready', state: 'active', tone: 'accent', at: NOW - 2 * 3600 }),
    ],
  },
};

const chat = { messages, source: 'demo', loaded: true, error: '', now: null, status: null, suggestion: null, reports: 0, starting: false } as unknown as ReturnType<typeof useChat>;
const nowhere = () => {};

export const launchedDemos: Demo[] = [
  {
    id: 'launched-chat', title: 'What the companion launched',
    note: "Under each message of yours in the companion's chat (#1745): a chip per thing its turn launched (a task with its project's planet, a card with its service's logo, a watch, a hotfix), its state now and when; then the exchange's line, its replies and whether it waits on you, and its fold. An exchange settled for a day folds by itself; « Unfold » on top opens them all.",
    render: () => (
      <div style={{ maxWidth: 760, height: 860, display: 'flex', flexDirection: 'column' }}>
        <Conversation path={ROOT} chat={chat} lang={language()} working={false} starting={false} decisionsAside exchanges={launchedSlot(exchanges, nowhere)} />
      </div>
    ),
  },
  {
    id: 'launched-chips', title: 'Launched chips',
    note: 'Every state a chip can say: a task at work, waiting on you, its PR ready, merged, failed; a card pending, accepted, refused, done; a watch; a hotfix committed on main.',
    render: () => (
      <div style={{ maxWidth: 620 }}>
        <LaunchedFoot onOpen={nowhere} fold={null} exchange={{
          ...FLAT, replies: 3, waits: true, last: NOW, items: [
            chip({ kind: 'task', key: 'a', label: 'Cart total rounding', state: 'working', tone: 'accent' }),
            chip({ kind: 'task', key: 'b', label: 'Stripe webhook retries', state: 'waiting', tone: 'warn', waits: true }),
            chip({ kind: 'task', key: 'c', label: 'Product page speed', state: 'ready', tone: 'good' }),
            chip({ kind: 'task', key: 'd', label: 'CSV export of the orders', state: 'merged', tone: 'good' }),
            chip({ kind: 'task', key: 'e', label: 'Search with accents', state: 'failed', tone: 'bad' }),
            chip({ kind: 'card', key: 'f', label: 'Follow-up: Q4 quote', service: 'gmail', state: 'pending', tone: 'warn' }),
            chip({ kind: 'card', key: 'g', label: 'Merge PR #90', service: 'github', state: 'accepted', tone: 'accent' }),
            chip({ kind: 'card', key: 'h', label: 'Review with Acme, Thursday 10:00', service: 'calendar', state: 'refused', tone: 'dim' }),
            chip({ kind: 'card', key: 'i', label: 'Post the release notes', service: 'slack', state: 'done', tone: 'good' }),
            chip({ kind: 'watch', key: 'k', label: 'PR of #418', service: 'watch', state: 'fired', tone: 'good' }),
            chip({ kind: 'commit', key: 'l', label: 'Fix the footer link', service: 'github', state: 'done', tone: 'good' }),
          ],
        }} />
      </div>
    ),
  },
];
