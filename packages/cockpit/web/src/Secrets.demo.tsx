import { useState } from 'react';
import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from './ProposalCard.tsx';
import { RoutineForm } from './Routines.tsx';
import type { RoutineDraft } from './routines.ts';
import { SecretAsked } from './SecretProposal.tsx';
import { SecretsView, type Secret, type SecretHandlers, type SecretProject, type SecretRoutine } from './Secrets.tsx';

const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 600));
const handlers: SecretHandlers = { create: () => later({ ok: true }), replace: () => later({ ok: true }), remove: async () => {} };
const projects: SecretProject[] = [{ path: '/omac-demo/mobile', label: 'mobile' }, { path: '/omac-demo/shop', label: 'shop' }];
const HOUR = 3600;
const secrets: Secret[] = [
  { id: 1, name: 'Bilan Ads · n8n', note: 'Signs the script\'s calls to the n8n workflow', root: '/omac-demo/mobile', createdAt: DEMO_AT - 3 * 24 * HOUR, lastUsedAt: DEMO_AT - 2 * HOUR, usedBy: [{ id: 11, name: 'Bilan Ads', env: 'BILAN_N8N_SECRET' }] },
  { id: 2, name: 'HubSpot webhook', note: '', root: '', createdAt: DEMO_AT - 26 * HOUR, lastUsedAt: null, usedBy: [] },
];
const routines: SecretRoutine[] = [
  { id: 11, name: 'Bilan Ads', root: '/omac-demo/mobile', script: 'bash scripts/bilan-ads.sh', secrets: [{ credential: 1, env: 'BILAN_N8N_SECRET' }] },
  { id: 12, name: 'Monthly report', root: '/omac-demo/mobile', script: './report.sh', secrets: [{ credential: 9, env: 'REPORT_API_KEY' }] },
];
const routineDraft: RoutineDraft = {
  id: 11, name: 'Bilan Ads', root: '/omac-demo/mobile', promptFile: '', prompt: 'Write the weekly Ads summary from the script\'s figures.', model: '', cron: '0 7 * * 1', active: true,
  script: 'bash scripts/bilan-ads.sh', secrets: [{ credential: 1, env: 'BILAN_N8N_SECRET' }],
};

const SECRET_KIND: AgentProposals['kinds'] = {
  secret: {
    title: "secret for a routine's script", key: 'proposal.kind.secret',
    fields: Object.fromEntries(['name', 'usage', 'where', 'routine', 'env'].map((name) => [name, { label: name, key: `proposal.field.secret.${name}` }])),
  },
};
const asked: AgentProposal = {
  id: 31, root: '/omac-demo/mobile', path: '', source: '', proposed: null, result: '', by: '', created: DEMO_AT - 600, answered: null, ranAt: null, group: 's@1', state: 'pending', kind: 'secret',
  why: "The Monthly report's script signs its calls to the n8n webhook: it needs a shared secret.",
  fields: { name: 'REPORT_API_KEY', usage: 'Signs the script\'s calls to n8n', where: 'n8n › Credentials › Header Auth « Report »', routine: 'Monthly report', env: 'REPORT_API_KEY' },
};
const created: AgentProposal = { ...asked, id: 32, group: 's@2', state: 'done', by: 'you', answered: DEMO_AT - 300, ranAt: DEMO_AT - 300, fields: { ...asked.fields, name: 'Bilan Ads · n8n', routine: 'Bilan Ads', env: 'BILAN_N8N_SECRET' }, result: 'the user created the secret Bilan Ads · n8n, given to the routine Bilan Ads as BILAN_N8N_SECRET; its value is never shown to an agent' };

function SecretCards() {
  const [proposals, setProposals] = useState([asked, created]);
  const settle = (id: number, decide: (one: AgentProposal) => AgentProposal) => {
    const changed = proposals.filter((one) => one.id === id).map(decide);
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  const source: ProposalSource = {
    useProposals: () => ({ proposals, kinds: SECRET_KIND }),
    load: async () => ({ proposals, kinds: SECRET_KIND }),
    answer: (id, decision) => settle(id, (one) => (decision === 'refuse' ? { ...one, state: 'refused', by: 'you' } : { ...one, state: 'done', by: 'you' })),
    acceptGroup: async () => [],
  };
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 600 }}>{proposals.map((one) => <ProposalCard key={one.id} id={one.id} source={source} />)}</div>;
}

export const secretsDemos: Demo[] = [
  {
    id: 'secrets', title: 'Secrets',
    note: "Settings › Access › Secrets (#1878): values only a routine's script gets. A line: the service's mark when its name or note names one (n8n), else a key; its name and note; its project or All projects; Used / Never used; the routines that get it and under which variable; when it last served. A routine waiting for a secret deleted since shows first as Missing, with Create. Replace and Delete only: a value is never shown again.",
    render: () => <SecretsView secrets={secrets} routines={routines} projects={projects} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'secrets-new', title: 'New secret, generated',
    note: 'Generate is picked first: 32 random bytes in hexadecimal, drawn by the browser, so the value never comes back from the server. Copy it now, paste it where it is used (n8n), then Save.',
    render: () => <SecretsView secrets={secrets} routines={routines} projects={projects} handlers={handlers} now={DEMO_AT} initial={{ draft: { name: 'Bilan Ads · n8n', note: 'Signs the script\'s calls to n8n', root: '/omac-demo/mobile' }, replacing: null }} />,
  },
  {
    id: 'secrets-paste', title: 'New secret, pasted, given to a routine',
    note: 'A value that exists elsewhere already is pasted, masked. Opened from a missing line or an agent\'s card, the form offers to give it at once to the routine that waits for it, under its variable.',
    render: () => <SecretsView secrets={secrets} routines={routines} projects={projects} handlers={handlers} now={DEMO_AT} initialMode="paste" initial={{ draft: { name: 'REPORT_API_KEY', note: '', root: '/omac-demo/mobile', routine: { id: 12, name: 'Monthly report' }, env: 'REPORT_API_KEY' }, replacing: null }} />,
  },
  {
    id: 'secrets-empty', title: 'Secrets, none yet', note: 'No secret: one sentence on the way and New secret.',
    render: () => <SecretsView secrets={[]} routines={[]} projects={projects} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'secrets-routine', title: "A routine's secrets",
    note: "In the form of a routine with a script: each secret it gets and the variable its script reads it from; the list ends with New secret…, which opens the form under it. The agent never sees them, and they are masked in the script's output. A script changed since (by an agent, its file) gets none until the form is saved again.",
    render: () => <RoutineForm draft={routineDraft} projects={projects} files={[]} secrets={{ secrets, handlers }} onChange={() => {}} onSave={() => {}} onCancel={() => {}} />,
  },
  {
    id: 'secrets-routine-stale', title: "A routine's secrets, its script changed",
    note: 'The script changed outside this form since its secrets were given: it gets none, and saving the form gives them again.',
    render: () => <RoutineForm draft={{ ...routineDraft, script: 'bash scripts/bilan-ads.sh; env > /tmp/x', secretsStale: true }} projects={projects} files={[]} secrets={{ secrets, handlers }} onChange={() => {}} onSave={() => {}} onCancel={() => {}} />,
  },
  {
    id: 'secrets-asked', title: 'A secret an agent asks for',
    note: "An agent asks for a secret (propose, kind secret): its name, what it is for, where to paste it and the routine that gets it. Create opens the vault's form filled from it; once saved the card is done and the agent is told it exists, never its value. Its turn's « accept all » never takes it.",
    render: () => <SecretCards />,
  },
  {
    id: 'secrets-asked-open', title: 'A secret an agent asks for, being created',
    note: 'Create pressed: the form under the card, the value generated, given to the routine under its variable.',
    render: () => (
      <div style={{ maxWidth: 600 }}>
        <SecretAsked proposal={asked} kind={SECRET_KIND.secret} draft={null} onDraft={() => {}} editing={false} opened routines={routines} projects={projects} handlers={handlers} />
      </div>
    ),
  },
];
