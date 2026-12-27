import { type ReactNode, useState } from 'react';
import { AskCard } from '@omac/cockpit/web/AskCard.tsx';
import { CardStore, newCardStore } from '@omac/cockpit/web/cardStore.tsx';
import type { PlanOutline } from '@omac/cockpit/web/conversation/types.ts';
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import { PlanReview } from '@omac/cockpit/web/PlanReview.tsx';
import { Actions, Composer, Head, Said } from './Detail.tsx';
import { ChatDock, TranscriptRows } from '@omac/cockpit/web/conversation/index.ts';
import { language } from '@omac/cockpit/web/i18n.ts';
import type { Message } from '@omac/cockpit/web/types.ts';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';

const asking = demoTask({ stage: 'toi', path: '/omac-demo/shop/42-saved-card', branch: '42-saved-card', issue: '42', title: 'Pay with a saved card', agent_status: 'blocked', attention: 'plan', attention_actor: 'you', attention_ack: 'answer', waits_on_you: '1', wait_kind: 'plan', bot: 'waiting', lane: 'waiting' });
const working = demoTask({ stage: 'working', path: '/omac-demo/shop/43-delivery-date', branch: '43-delivery-date', issue: '43', title: 'Show the delivery date', agent_status: 'working', bot: 'working', working: '1', lane: 'running' });

const freeSession = demoTask({ stage: 'toi', path: '/omac-demo/shop/free-cart-total', branch: 'free-cart-total', mode: 'free', title: 'Show the order total under the cart', agent_status: 'done', ahead: '2', upstream: '-', pr: '', dirty: '0', added: '24', removed: '3', waits_on_you: '1', wait_kind: 'finished', bot: 'waiting', lane: 'waiting' });

const before: Message[] = [
  { id: 'q1', role: 'user', text: 'Can customers pay with a card they saved?', time: DEMO_AT },
  { id: 'q2', role: 'tool', text: 'Read', detail: 'web/src/Checkout.tsx', time: DEMO_AT + 20 },
  { id: 'q3', role: 'assistant', text: 'The checkout already takes a card number. Saved cards need a new step after the address.', time: DEMO_AT + 60 },
];

const opinion: CardPoint = { id: 'demo-saved-card', path: asking.path, root: asking.root, number: 42, title: asking.title, agent: 'claude', kind: 'report', text: '', choices: [], since: DEMO_AT, critical: '', opinion: '“Yes, behind a flag”: a payment page is not replaced in one go.' };
const LONG_QUESTION = Array.from({ length: 6 }, (_, at) => `${at + 1}. ${['The cards saved before March have no expiry date: they would be refused at the first payment.', 'The bank asks for a new confirmation when a card moves to the new page.', 'Two shops still read the old table every night for their invoices.'][at % 3]}`).join('\n\n') + '\n\nWhich way do I move the cards already saved?';
const PLAN_STEPS = ['Read the saved cards from the new table', 'Show them after the address', 'Pay with the card picked', 'Keep the old page behind a flag', 'Test a refused card on a phone'];
const PLAN_TEXT = `# Pay with a saved card\n\n## Summary\n- A customer pays with a card they saved, without typing it again.\n- The old page stays behind a flag.\n- No card number is stored by us.\n\n## Steps\n${PLAN_STEPS.map((step, at) => `${at + 1}. ${step}\n   In \`web/src/Checkout.tsx\`, with its test.`).join('\n')}`;
const PLAN_OUTLINE: PlanOutline = { style: 'list', level: 2, before: '', steps: PLAN_STEPS.map((title) => ({ title, body: 'In `web/src/Checkout.tsx`, with its test.' })), after: '' };

// The foot of a task's chat, its conversation long enough to scroll behind what the agent asks.
function InChat({ children }: { children: ReactNode }) {
  const [store] = useState(newCardStore);
  return (
    <CardStore.Provider value={store}>
      <div className="ds-pane">
        <div className="task-main">
          <div className="task-bar"><Head task={asking} meta={null} tests={null} /></div>
          <div className="scroll" id="ds-question-scroll"><TranscriptRows messages={[...before.map((one) => ({ ...one, id: `a${one.id}` })), ...before]} lang={language()} /></div>
          <ChatDock>
            {children}
            <Composer task={working} messages={[]} next="" working={false} />
          </ChatDock>
        </div>
      </div>
    </CardStore.Provider>
  );
}

export const detailDemos: Demo[] = [
  {
    id: 'question', title: 'Question', note: 'The agent asks: its question and its options, each with its number key; a key or a tap answers.',
    render: () => (
      <Said task={asking} report={{ status: 'question', at: DEMO_AT, question: 'Should I keep the old checkout behind a flag while the saved cards roll out?', options: ['Yes, behind a flag', 'No, replace it'] }} />
    ),
  },
  {
    id: 'undelivered', title: 'Not delivered', note: 'A delivery refused is a state of the task, not a question: why, then the text to send back to the agent (editable), Retry the delivery once the cause is fixed by hand, and Dismiss, which closes it without a word to the agent.',
    render: () => (
      <Said task={asking} report={{ status: 'dismissed', at: DEMO_AT, undelivered: 'commit', reason: 'Not delivered: husky - pre-commit script failed (code 2)\nsrc/routes/__root.tsx(3,27): error TS2307: Cannot find module \'../routeTree.gen\'. Fix it.' }} />
    ),
  },
  {
    id: 'question-chat', title: 'Question, in its chat', note: 'What an agent asks stands over the field (#2083), the conversation read and scrolled above it: its question, the companion\'s opinion, its answers, each answered at a click or by its key, a free answer, « Show in large ».',
    render: () => <InChat><Said task={asking} point={opinion} report={{ status: 'question', at: DEMO_AT, question: 'Should I keep the old checkout behind a flag while the saved cards roll out?', options: ['Yes, behind a flag: the old page comes back at once if a payment fails', 'No, replace it'] }} /></InChat>,
  },
  {
    id: 'question-chat-long', title: 'A long question, in its chat', note: 'Bounded in height: the words scroll in the card, the answers stay in sight; the whole of it is read in large.',
    render: () => <InChat><Said task={asking} report={{ status: 'question', at: DEMO_AT, question: LONG_QUESTION, options: ['Keep both for a month', 'Move everyone tonight', 'Ask each customer at the next sign-in'] }} /></InChat>,
  },
  {
    id: 'question-chat-plan', title: 'A plan to approve, in its chat', note: 'The same card for a plan: its synthesis scrolls, its answers stay; in large, its steps are unfolded.',
    render: () => (
      <InChat>
        <AskCard chatKey="chat:demo-plan" root={asking.root} title={asking.title} kind="Claude demande" short={{ title: PLAN_STEPS[0], label: 'Lancer', icon: 'check' }}>
          {({ large, answer }) => <PlanReview card="chat:demo-plan" large={large} outline={PLAN_OUTLINE} plan={PLAN_TEXT} editable launch={[{ key: '1', label: 'Yes, and auto-accept edits', keys: '1' }, { key: '2', label: 'Yes, and manually approve edits', keys: '2' }]} keep={{ key: '3', label: 'No, keep planning', keys: '3' }} onLaunch={() => void answer(async () => undefined)} onKeep={() => void answer(async () => undefined)} />}
        </AskCard>
      </InChat>
    ),
  },
  {
    id: 'task-composer', title: 'Task composer', note: 'What you say next: the quick replies (the agent\'s suggested next step first), the field, attach and send; ! runs a command, / an agent command. Wide, one rounded box with the paperclip and Send at its corners; while the agent works, a round red Stop beside Send interrupts its turn, as Esc in its terminal.',
    render: () => (
      <div className="ds-stack">
        <Composer task={working} messages={[]} next="Run the captures" working={false} />
        <Composer task={working} messages={[]} next="" working />
      </div>
    ),
  },
  {
    id: 'free-session', title: 'Free session', note: 'A free session (#1236): the Free chip instead of an issue number, and only what its git state calls for: Open the PR on a clean branch with commits, Push in ⋯ while they are not on GitHub.',
    render: () => (
      <div className="task-bar">
        <Head task={freeSession} meta={null} tests={null} />
        <Actions task={freeSession} open={() => {}} source="claude" workflows={[]} />
      </div>
    ),
  },
];
