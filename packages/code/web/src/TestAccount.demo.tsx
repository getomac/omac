import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { Saved } from '@omac/cockpit/web/SaveMark.tsx';
import { TestAccountForm } from './TestAccount.tsx';

const none = { saved: false, loginKey: 'QA_TEST_EMAIL', login: '', passwordKey: 'QA_TEST_PASSWORD', password: false, others: [] };
const saved = { ...none, saved: true, login: 'test@acme.example', password: true };

function Account({ start, mark }: { start: typeof none | typeof saved; mark?: Saved }) {
  const [account, setAccount] = useState(start);
  return (
    <TestAccountForm account={account} mark={mark} editor={null} editing={false} onEdit={() => {}} onRemove={() => setAccount(none)}
      onSave={async (login) => { setAccount({ ...saved, login: login || account.login }); return true; }} />
  );
}

export const testAccountDemos: Demo[] = [
  {
    id: 'test-account', title: 'Test account', note: "Settings › Projects › a project › QA (#2060): the account the agents' browser and the QA log in with, none yet, saved (the password never shown again), with other fields, being saved, refused.",
    render: () => (
      <>
        <Account start={none} />
        <Account start={saved} />
        <Account start={{ ...saved, others: ['QA_TEST_SHOP_CODE'] } as typeof saved} />
        <Account start={saved} mark={{ state: 'busy' }} />
        <Account start={saved} mark={{ state: 'failed', reason: 'omac did not answer in time' }} />
      </>
    ),
  },
];
