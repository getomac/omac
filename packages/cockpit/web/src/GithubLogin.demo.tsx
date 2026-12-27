import { GithubLoginCard } from './GithubLogin.tsx';
import type { Demo } from './ds/demos.ts';

const url = 'https://github.com/login/device';
const none = () => undefined;

export const githubLoginDemos: Demo[] = [
  {
    id: 'githublogin',
    title: 'GithubLoginCard',
    note: 'Signing a GitHub account in from Settings without a terminal: gh starting, its one-time code with the GitHub page to open while it waits, then a failure with its reason and Try again.',
    render: () => (
      <div style={{ display: 'grid', gap: 'var(--space-12)', maxWidth: 520 }}>
        <GithubLoginCard login={null} onCopy={none} onCancel={none} onRetry={none} onClose={none} />
        <GithubLoginCard login={{ state: 'running', code: 'DAE9-3723', url, output: '' }} onCopy={none} onCancel={none} onRetry={none} onClose={none} />
        <GithubLoginCard login={{ state: 'failed', code: '', url, output: 'Failed to authenticate via web browser: This code has expired' }} onCopy={none} onCancel={none} onRetry={none} onClose={none} />
      </div>
    ),
  },
];
