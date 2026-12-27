import { PlainCard } from '@omac/cockpit/web/List.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';

export const listDemos: Demo[] = [
  {
    id: 'plaincard', title: 'PlainCard', note: 'An issue or a project in a list; its chips say what it is waiting on.',
    render: () => (
      <div className="ds-cards">
        <PlainCard kind="issue" id="/omac-demo/shop#44" picked={false} project="shop" number="44" title="Gift message on the order" status="Next" note="Opened by a customer, 2 comments" chips={[{ text: 'enhancement', tone: 'dim' }]} onPick={() => {}} />
      </div>
    ),
  },
];
