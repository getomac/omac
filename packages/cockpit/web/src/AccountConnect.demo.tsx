import { ConnectCard } from './AccountConnect.tsx';
import type { Demo } from './ds/demos.ts';

const link = 'https://claude.com/cai/oauth/authorize?code=true&client_id=00000000&state=sample';
const none = () => undefined;

export const accountConnectDemos: Demo[] = [
  {
    id: 'accountconnect',
    title: 'ConnectCard',
    note: 'The sign-in of an account joining the pool: starting, the link and Claude’s code field, then a failure that left nothing behind.',
    render: () => (
      <div style={{ display: 'grid', gap: 'var(--space-12)', maxWidth: 520 }}>
        <ConnectCard title="Connecting claude pro" connection={null} sent={false} onSend={none} onCancel={none} onClose={none} />
        <ConnectCard title="Connecting claude pro" connection={{ state: 'running', url: link, code: '', prompt: true, error: '', output: '' }} sent={false} onSend={none} onCancel={none} onClose={none} />
        <ConnectCard title="Connecting claude pro" connection={{ state: 'running', url: link, code: '', prompt: true, error: 'Login failed: Invalid code', output: '' }} sent={false} onSend={none} onCancel={none} onClose={none} />
        <ConnectCard title="Connecting claude pro" connection={{ state: 'timeout', url: '', code: '', prompt: false, error: '', output: '' }} sent={false} onSend={none} onCancel={none} onClose={none} />
      </div>
    ),
  },
];
