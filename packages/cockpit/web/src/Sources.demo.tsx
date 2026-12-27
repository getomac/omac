import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import type { Credential } from './Credentials.tsx';
import { SourcesView, type SourceCard, type SourceProject, type SourcesHandlers, type SourcesProject } from './Sources.tsx';

const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 600));
const handlers: SourcesHandlers = {
  read: (_root, source) => later({ ok: true, outcomes: [{ source, count: 3, error: '' }] }),
  createHook: () => later({ ok: true, token: 'omh_demo0123456789abcdefghijklmnopq' }),
  reveal: () => later({ ok: true, token: 'omh_demo0123456789abcdefghijklmnopq' }),
  regenerate: () => later({ ok: true, token: 'omh_demoRENEWED456789abcdefghijklmn' }),
  removeHook: async () => {},
};
const HOUR = 3600;
const known: SourcesProject[] = [{ path: '/omac-demo/agency', label: 'agency' }, { path: '/omac-demo/shop', label: 'shop' }];
const credential = (id: number, name: string, type: Credential['type'], status: Credential['status'], account: string): Credential => ({
  id, name, type, root: '/omac-demo/agency', account, status, lastError: '', createdAt: DEMO_AT - 40 * 24 * HOUR, lastUsedAt: DEMO_AT - HOUR, lastTestedAt: DEMO_AT - 2 * HOUR, usedBy: [],
});
const google = credential(1, 'Agency Google', 'google', 'ok', 'team@agency.example');
const card = (fields: Partial<SourceCard> & Pick<SourceCard, 'name' | 'credentialType'>): SourceCard => ({
  credential: null, filters: {}, cursor: '', readAt: null, readUntil: null, count: 0, error: '', waiting: 0, ...fields,
});
const projects: SourceProject[] = [{
  root: '/omac-demo/agency',
  sources: [
    card({ name: 'gmail', credentialType: 'google', credential: google, filters: { query: 'in:inbox' }, cursor: '9002', readAt: DEMO_AT - 0.2 * HOUR, readUntil: DEMO_AT - 0.2 * HOUR, count: 12, waiting: 12 }),
    card({ name: 'calendar', credentialType: 'google', credential: google, cursor: '{}', readAt: DEMO_AT - 0.2 * HOUR, readUntil: DEMO_AT - 0.2 * HOUR, count: 2 }),
    card({ name: 'asana', credentialType: 'asana', credential: credential(3, 'Asana', 'asana', 'ok', 'Sam Doe'), readAt: DEMO_AT - 0.2 * HOUR, readUntil: DEMO_AT - 26 * HOUR, error: 'Asana: quota reached (Rate limit exceeded, retry in 60 s): the next read tries again' }),
    card({ name: 'slack', credentialType: 'slack', credential: credential(2, 'Agency Slack', 'slack', 'expired', 'Agency · omac'), filters: { channels: ['C01', 'C02', 'C03'] }, readAt: DEMO_AT - 0.2 * HOUR, readUntil: DEMO_AT - 30 * HOUR, error: 'Slack: the credential was refused (auth.test: token_revoked): test or reconnect it in Settings › Credentials' }),
  ],
  webhooks: [{ id: 4, root: '/omac-demo/agency', name: 'n8n-leads', source: 'webhook:n8n-leads', createdAt: DEMO_AT - 5 * 24 * HOUR, lastAt: DEMO_AT - 3 * HOUR, count: 1, waiting: 4 }],
}, {
  root: '/omac-demo/shop',
  sources: [card({ name: 'gmail', credentialType: 'google', filters: { query: 'label:orders' } })],
  webhooks: [],
}];

export const sourcesDemos: Demo[] = [
  {
    id: 'sources', title: 'Sources', note: "Settings › Sources: per project, each source with its service's mark, its filters, the credential it reads with and that credential's state, « Read up to » its last good read, the new items of its last read, and Read now; an error shows the service's exact message and the way out. A webhook shows its URL and its hidden token to copy, Show, Regenerate, and a curl ready to paste.",
    render: () => <SourcesView projects={projects} known={known} hookPath="/api/hooks/source/" handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'sources-token', title: 'Sources, a webhook just created', note: 'Right after its creation (or Show), the token and the curl are in clear, ready to copy.',
    render: () => <SourcesView projects={projects.slice(0, 1).map((project) => ({ ...project, sources: [] }))} known={known} hookPath="/api/hooks/source/" handlers={handlers} now={DEMO_AT} initialTokens={{ 4: 'omh_demo0123456789abcdefghijklmnopq' }} />,
  },
  {
    id: 'sources-empty', title: 'Sources, none yet', note: 'No source: the marks of what can be read and one call to create a webhook.',
    render: () => <SourcesView projects={[]} known={known} hookPath="/api/hooks/source/" handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'sources-loading', title: 'Sources, loading', note: 'While they load: the skeleton of their lines.',
    render: () => <SourcesView projects={[]} known={known} hookPath="/api/hooks/source/" handlers={handlers} loading now={DEMO_AT} />,
  },
  {
    id: 'sources-new-hook', title: 'Sources, a new webhook', note: 'Creating a webhook: its project and its name.',
    render: () => <SourcesView projects={projects} known={known} hookPath="/api/hooks/source/" handlers={handlers} now={DEMO_AT} initialAdding />,
  },
];
