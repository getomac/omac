import type { Demo } from './ds/demos.ts';
import { choiceLabel, PlanReview } from './PlanReview.tsx';
import { PlanUnreadable } from './AskMenu.tsx';
import type { ReactNode } from 'react';
import type { PlanOutline } from './conversation/types.ts';
import { add, remove, rename, move } from './planReview.ts';

const PLAIN = [
  '# Plan: export the orders as CSV', '', '## Context', 'The orders page has no export.', '', '## Steps',
  '1. **Write the CSV formatter** — a pure `toCsv(rows)` in `src/orders/csv.ts` that escapes quotes.',
  '2. Add the `GET /orders.csv` route behind the same filters as the list.',
  '   It streams the rows from `src/orders/query.ts`, a page at a time, so a large shop does not hold every order in memory.',
  '3. Wire the « Export » button in the list header.',
  '4. Test `toCsv` on commas, quotes and line breaks.', '', '## Verification', '- The file opens in a spreadsheet.', '',
].join('\n');
const PLAN = PLAIN.replace('## Context', [
  '## Summary',
  '- An « Export » button on the orders list downloads them as a CSV file.',
  '- The file is built on the server with the filters of the list, streamed so a large shop does not time out.',
  '- Nothing changes for a shop that never exports.', '', '## Context',
].join('\n')).replace('## Steps', [
  '## Decisions',
  '1. **Separator** — a comma, with a UTF-8 BOM so that Excel reads the accents.',
  '2. **Large exports** — streamed rather than paged: one download, whatever the size.', '',
  '## Open questions',
  '- Should cancelled orders be exported? I propose no, as the list hides them.', '',
  '## Risks', '- **Spreadsheets in another locale** may expect a semicolon.', '', '## Steps',
].join('\n'));

const launch = [
  { key: '1', label: 'Yes, and use auto mode', keys: '1' },
  { key: '2', label: 'Yes, and allow all edits this session', keys: '2' },
  { key: '3', label: 'Yes, and approve each edit', keys: '3' },
];
const keep = { key: '4', label: 'No, keep planning', keys: '4' };
const noop = () => undefined;
// What core/conversation/planSteps.ts makes of PLAN (and of PLAIN, after its own `before`).
const STEPS: PlanOutline['steps'] = [
  { title: 'Write the CSV formatter', body: 'a pure `toCsv(rows)` in `src/orders/csv.ts` that escapes quotes.' },
  { title: 'Add the `GET /orders.csv` route behind the same filters as…', body: 'Add the `GET /orders.csv` route behind the same filters as the list.\nIt streams the rows from `src/orders/query.ts`, a page at a time, so a large shop does not hold every order in memory.' },
  { title: 'Wire the « Export » button in the list header.', body: '' },
  { title: 'Test `toCsv` on commas, quotes and line breaks.', body: '' },
];
const outline: PlanOutline = {
  style: 'list', level: 0, before: PLAN.slice(0, PLAN.indexOf('1. **Write')), steps: STEPS,
  after: '\n## Verification\n- The file opens in a spreadsheet.\n',
};
const plainOutline: PlanOutline = { ...outline, before: PLAIN.slice(0, PLAIN.indexOf('1. **Write')) };

const frame = (child: ReactNode, width?: number) => (
  <div className="question" style={width ? { width, margin: 0 } : { margin: 0 }}>{child}</div>
);

export const planReviewDemos: Demo[] = [
  {
    id: 'plan-review', title: 'Plan review',
    note: 'The question of an agent\'s plan opens on its synthesis (#1704): what the agent will do (the plan\'s « Summary » section as written), « To decide » (its Decisions, Open questions, Unknowns or Assumptions, one line each with what the agent proposes), its scope on a line (steps, folders touched, estimate) and its risks. The steps are folded under « Show the N steps »: cards with number, whole title, the files it names and two lines of what it does; a tap opens the step in full. No field, arrow or cross until Edit. The answers say what they do (Launch, Launch with edits allowed, Launch approving each edit), with the keys Claude knows.',
    render: () => frame(<PlanReview outline={outline} plan={PLAN} editable estimate="Estimate: 0.80–1.40 USD" launch={launch} keep={keep} onLaunch={noop} onKeep={noop} />),
  },
  {
    id: 'plan-review-plain', title: 'Plan review, nothing to decide',
    note: 'A plan with no « Summary » section is summed up from its own text: its goal (or title) and the first sentence of its Approach or Context. With no section of decisions and no risks, « To decide » and Risks are not drawn.',
    render: () => frame(<PlanReview outline={plainOutline} plan={PLAIN} editable launch={launch} keep={keep} onLaunch={noop} onKeep={noop} />),
  },
  {
    id: 'plan-review-edited', title: 'Plan review, edited',
    note: 'Edit gives the list as before: titles renamed in place, drag (or Alt+↑/↓, or the arrows a finger can press) to reorder, × to remove, a step added at the foot (its edge in accent). The head offers to undo, the line under the list counts the changes, and Launch sends the plan with a short « Reviewer notes » section and the steps renumbered. Done goes back to reading; an unchanged plan is launched exactly as before, by its key.',
    render: () => frame(<PlanReview outline={outline} plan={PLAN} editable launch={launch} keep={keep} onLaunch={noop} onKeep={noop} startEditing
      preset={(steps) => {
        const renamed = rename(steps, steps[0].key, 'Write the CSV formatter, with tests');
        const swapped = move(renamed, renamed[3].key, -1);
        const added = add(remove(swapped, swapped[1].key));
        return rename(added, added[added.length - 1].key, 'Document the export');
      }} />),
  },
  {
    id: 'plan-review-terminal', title: 'Plan review, terminal',
    note: 'An agent that runs in a terminal cannot take a changed plan back: its plan is read here, without Edit, its choices stay the ones of the terminal.',
    render: () => frame(<PlanReview outline={outline} plan={PLAN} editable={false} launch={launch} keep={keep} onLaunch={noop} onKeep={noop} />),
  },
  {
    id: 'plan-review-none', title: 'Plan without steps',
    note: 'A plan that lists no steps (no numbered list, no sections) stays text, with the four answers in plain words: the plan card above and the choices.',
    render: () => (
      <div className="question" style={{ margin: 0 }}>
        <div className="ask-question">Approve this plan?</div>
        <div className="choices">
          {[...launch, keep].map((choice) => (
            <button key={choice.key} className="choice"><span className="key">{choice.key}</span>{choiceLabel(choice.label)}</button>
          ))}
        </div>
      </div>
    ),
  },
  {
    id: 'plan-review-phone', title: 'Plan review, phone',
    note: 'On a phone the question is 300 px wide: the synthesis and the answers fit the first screen, the steps stay folded; titles and summaries wrap, the answers wrap on two lines rather than overflow, and the comment is above Keep planning.',
    render: () => frame(<PlanReview outline={outline} plan={PLAN} editable estimate="Estimate: 0.80–1.40 USD" launch={launch} keep={keep} onLaunch={noop} onKeep={noop} />, 300),
  },
  {
    id: 'plan-unreadable', title: 'Plan unreadable',
    note: 'The agent asked to approve a plan it did not send, and omac found none in its session either (#1722): an alert says so before the answers, never an empty card approved unread. Open the session shows where it asked; the answers stay below. Here 300 px wide, as on a phone.',
    render: () => (
      <div className="question" style={{ margin: 0, maxWidth: 300 }}>
        <PlanUnreadable onOpenSession={noop} />
        <div className="ask-question">Approve this plan?</div>
        <div className="choices">
          {[...launch, keep].map((choice) => (
            <button key={choice.key} className="choice"><span className="key">{choice.key}</span>{choiceLabel(choice.label)}</button>
          ))}
        </div>
      </div>
    ),
  },
];
