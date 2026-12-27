import { ContractView } from './Contract.tsx';
import { DEMO_AT } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { QaContract } from '@omac/cockpit/web/types.ts';

const criteria = [
  { id: 'C1', criterion: 'The saved card shows on the checkout', how: 'Log in as the test customer, open the checkout: the card ending 4242 is offered', passes: false },
  { id: 'C2', criterion: 'Paying with it needs no new entry', how: 'Pay the test order with the saved card: no card form appears', passes: false },
  { id: 'C3', criterion: 'A removed card is no longer offered', how: 'Remove it in the account, reload the checkout', passes: false },
];

const agreed: QaContract = { path: '/omac-demo/shop/42-saved-card', state: 'agreed', amends: 0, ts: DEMO_AT, criteria, answer: { outcome: 'agree', summary: 'The three criteria cover the issue.', at: DEMO_AT + 60, wrong: [], added: [] } };
const amended: QaContract = { ...agreed, state: 'written', amends: 1, answer: { outcome: 'amend', summary: '', at: DEMO_AT + 60, wrong: [{ id: 'C2', problem: '3-D Secure may still ask; say what is expected' }], added: ['C3'] } };

export const contractDemos: Demo[] = [
  {
    id: 'contract', title: 'Contract', note: 'The acceptance contract in the chat: its criteria and how each is checked, what the QA said (a wrong criterion in red, an added one tagged), what comes next.',
    render: () => (
      <div className="ds-stack">
        <ContractView contract={agreed} />
        <ContractView contract={amended} />
      </div>
    ),
  },
];
