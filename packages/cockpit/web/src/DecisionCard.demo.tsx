import { useState } from 'react';
import { Button } from './Button.tsx';
import { DecisionCard } from './DecisionCard.tsx';
import { DecisionList, pointItem } from './DecisionList.tsx';
import { DecisionPoints, type DecisionBody, type DecisionSource } from './DecisionPoints.tsx';
import { announcements, type CardPoint, type DecisionCards } from './decisionPoints.ts';
import type { Demo } from './ds/demos.ts';

const column = { display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 600 } as const;

function States() {
  return (
    <div style={column}>
      <DecisionCard tone="pending" label="Proposal · write outside omac" sentence="Create a task in Asana, project Website: “Fix the checkout total on mobile”"
        opinion="The client reported it this morning; it blocks their orders." details={<pre>{'{"name":"Fix the checkout total on mobile","due_on":"2026-12-03"}'}</pre>} detailsLabel="Details"
        buttons={<><Button tone="primary">Accept</Button><Button>Edit</Button><Button>Refuse</Button></>} />
      <DecisionCard tone="running" label="Proposal · cockpit action" state="Running…" sentence="Call the cockpit: POST /api/routines" note="Answered by you" />
      <DecisionCard tone="done" label="#12 · plan" state="Approved" sentence="Add the CSV export: an endpoint, a button, a test." note="Decided by you at 10:42" />
      <DecisionCard tone="refused" label="#15 · permission" state="Denied" sentence="npm install pdfkit" note="Relayed by the companion at 10:44: “no #15”" />
      <DecisionCard tone="failed" label="Proposal · write outside omac" state="Failed" sentence="Send an email to ann@example.com: “The fix ships tonight”" note="Answered by you">
        <pre className="decision-pre">Gmail answered 503</pre>
      </DecisionCard>
      <DecisionCard tone="settled" label="#16 · question" state="Settled" sentence="Decided elsewhere, or no longer asked." />
    </div>
  );
}

const point = (number: number, kind: CardPoint['kind'], text: string, choices: string[], extra: Partial<CardPoint> = {}): CardPoint => ({
  id: `p${number}`, path: `/demo/wt/${number}`, root: '/demo', number, title: `Task ${number}`, agent: `demo-${number}`, kind, text, choices, since: 1795400000, critical: '', opinion: '', ...extra,
});
const POINTS: CardPoint[] = [
  point(12, 'plan', '## Plan\n1. Route GET /api/orders.csv\n2. An Export button on the list\n3. A test of the CSV', ['Yes', 'No'], { title: 'CSV export of the orders', opinion: 'Approve: it does what the issue asks, nothing more.' }),
  point(14, 'question', 'Keep the old export format alongside?', ['Yes', 'No'], { title: 'Export format', opinion: 'No: nothing reads it any more.' }),
  point(15, 'permission', 'Bash npm install pdfkit', ['Yes', 'No'], { title: 'PDF invoices' }),
  point(16, 'permission', 'Bash git push --force origin main', ['Yes', 'No'], { title: 'Release', critical: 'a high-risk command (force push)' }),
];
const SAID = announcements([{ id: 'demo-waiting', text: '[omac] Waiting on the user: #12 plan, #14 question, #15 permission, #16 permission', time: 1795400000 }]);

// A source kept in the demo's state: a click decides the point as the Core would.
function useDemoSource(): DecisionSource {
  const [cards, setCards] = useState<DecisionCards>({ points: POINTS, decided: [] });
  return {
    useCards: () => cards,
    answer: async (_root, body: DecisionBody) => {
      const decided = cards.points.find((one) => one.id === body.id)!;
      const next: DecisionCards = {
        points: cards.points.filter((one) => one.id !== body.id),
        decided: [...cards.decided, { id: cards.decided.length + 1, point: body.id, number: decided.number, kind: decided.kind, decision: body.decision, choice: body.choice ?? body.text ?? '', quote: '', by: 'user', at: Date.now() / 1000, reason: `${decided.kind} decided` }],
      };
      setCards(next);
      return next;
    },
  };
}

function Points() {
  const source = useDemoSource();
  return <div style={column}><DecisionPoints root="/demo" said={SAID[0]} all={SAID} source={source} /></div>;
}

const PLANS: CardPoint[] = [
  point(31, 'plan', '## Plan\n1. A nightly job reads the carts left for 24 h\n2. One mail per cart, with what it holds\n3. A test of the mail', [], {
    title: 'Reminder of the carts left', opinion: 'Correct one point before accepting: a client who ordered since would still get the reminder.',
    feedback: 'The plan is right but for one point.\n\nBefore sending the reminder, check that the client has not ordered since they left the cart: if they did, send nothing and close the cart.\n\nAdd that case to the test of the mail, then propose the corrected plan.',
  }),
  point(32, 'plan', '## Plan\n1. Route GET /api/orders.csv\n2. An Export button on the list\n3. A test of the CSV', [], { title: 'CSV export of the orders' }),
];

// The plans of the companion's chat, then the same on a project's home deck; the first send fails, its text kept.
function Plans() {
  const [cards, setCards] = useState<DecisionCards>({ points: PLANS, decided: [] });
  const [failed, setFailed] = useState(false);
  const said = announcements([{ id: 'plans', text: '[omac] Waiting on the user: #31 plan, #32 plan', time: 1795400000 }]);
  const source: DecisionSource = {
    useCards: () => cards,
    answer: async (_root, body) => {
      await new Promise((done) => setTimeout(done, 600));
      if (!failed) {
        setFailed(true);
        throw new Error('The agent could not be reached.');
      }
      const one = cards.points.find((each) => each.id === body.id)!;
      const next: DecisionCards = {
        points: cards.points.filter((each) => each.id !== body.id),
        decided: [...cards.decided, { id: one.number, point: one.id, number: one.number, kind: one.kind, decision: body.decision, choice: body.text ?? '', quote: '', by: 'user', at: Date.now() / 1000, reason: `plan ${body.decision}` }],
      };
      setCards(next);
      return next;
    },
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
      <div style={{ ...column, flex: '1 1 340px' }}><DecisionPoints root="/demo" said={said[0]} all={said} source={source} /></div>
      <div style={{ ...column, flex: '1 1 340px', maxWidth: 440 }}><DecisionList label="Decisions" now={1795403600} items={PLANS.map((one) => pointItem(one, { send: async () => undefined, onTask: () => undefined }))} /></div>
    </div>
  );
}

export const decisionCardDemos: Demo[] = [
  {
    id: 'decision-plan', title: 'A plan, with or without a correction',
    note: 'A plan the companion would correct (#1993): Send back with the correction leads, Approve and Refuse second; the text its agent gets is folded under the opinion, opened and changed before the click. Without a correction, Approve leads and an optional field says what to change, sent with Refuse. Left, as in the companion\'s chat (the first send fails here: its reason shows and the text stays; sent, the card says Sent back with the text). Right, its row on a project\'s home and in the Agents view, which opens it in large.',
    render: () => <Plans />,
  },
  {
    id: 'decision-card', title: 'Decision card',
    note: 'One card for every decision (#1513): an agent\'s proposal, the companion\'s cockpit action, a task\'s question, plan or permission. On the surface under its hairline, never a coloured edge: the state is a 6 px dot before the label and, once decided, a word on the right. One title, one strong line when the title does not say it (a question, a verdict), an opinion, the detail folded, the buttons, who decided. Below: waiting, running, done, refused, failed, settled elsewhere.',
    render: () => <States />,
  },
  {
    id: 'decision-points', title: 'Decisions in the companion\'s chat',
    note: 'Under omac\'s line "Waiting on the user", one card per point of a task: a question with its options and a free answer, a plan with Approve / Refuse and the plan folded, a permission with Allow / Deny. A click decides it as the task\'s own card does, no relay by the companion; a sensitive point too, since you click it. The companion\'s opinion shows on the card. Decided, the card says what and by whom; decided elsewhere, it says so.',
    render: () => <Points />,
  },
];
