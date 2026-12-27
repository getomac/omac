import { useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import './TaskProposal.tsx';
import { useDemoMachines } from './MachineMention.demo.tsx';

const field = (label: string, editable = false, multiline = false) => ({ label, key: `proposal.field.task.${label}`, editable, multiline });
const KINDS: AgentProposals['kinds'] = {
  task: {
    title: 'omac task', key: 'proposal.kind.task',
    fields: { project: field('project'), label: field('label'), repo: field('repo', true), repos: field('repos'), issue: field('issue'), title: field('title', true), body: field('body', true, true), mode: field('mode', true), mode_why: field('mode_why'), machine: field('machine', true), source: field('source') },
  },
};
const SUITE = JSON.stringify([{ role: 'omac', main: true, checkout: '/demo/oma-suite/dev/omac' }, { role: 'omap', main: false, checkout: '/demo/oma-suite/dev/omap' }]);
const SHOP = JSON.stringify([{ role: 'shop', main: true, checkout: '/demo/shop' }]);
const base = { path: '', source: '', proposed: null, result: '', by: '', created: 1795400000, answered: null, ranAt: null, kind: 'task' };
const START: AgentProposal[] = [
  {
    ...base, id: 21, root: '/demo/oma-suite', group: 't@1', state: 'pending', why: 'The client asked in Asana for a CSV export of the monthly reports.',
    fields: { project: '/demo/oma-suite', label: 'OMA suite', repos: SUITE, repo: 'omap', title: 'Export the monthly reports as CSV', body: '## Need\n\nThe client exports its **monthly reports** to share them.\n\n- one CSV per report\n- the same columns as the table', mode: 'plan-code', mode_why: 'A technical choice stays open: where the export runs.', source: 'https://app.asana.com/0/1200/1201' },
  },
  {
    ...base, id: 22, root: '/demo/shop', group: 't@2', state: 'pending', why: 'The checkout total misses the shipping cost on mobile.',
    fields: { project: '/demo/shop', label: 'shop', repos: SHOP, issue: '214', title: 'Fix the checkout total on mobile', mode: 'code', mode_why: 'The approach is checked in the code: one rounding in cart.ts.', source: 'https://mail.google.com/mail/u/0/#inbox/1' },
  },
  {
    ...base, id: 25, root: '/demo/shop', group: 't@5', state: 'pending', why: 'You asked for it on mac-mini.',
    fields: { project: '/demo/shop', label: 'shop', repos: SHOP, issue: '216', title: 'Profile the product search', mode: 'plan-code', mode_why: 'Where the time goes is not known yet.', machine: 'mac-mini' },
  },
  {
    ...base, id: 23, root: '/demo/shop', group: 't@3', state: 'done', by: 'you', answered: 1795400400, why: 'Renew the certificate before it expires.',
    fields: { project: '/demo/shop', label: 'shop', repos: SHOP, issue: '215', title: 'Renew the TLS certificate', mode: 'plan' }, proposed: { mode: 'code' } as Record<string, string>, result: '#215 started in plan (shop): started on ax-perso',
  },
  {
    ...base, id: 24, root: '/demo/oma-suite', group: 't@4', state: 'failed', by: 'you', answered: 1795400500, why: 'Add the weekly digest.',
    fields: { project: '/demo/oma-suite', label: 'OMA suite', repos: SUITE, repo: 'omac', title: 'Weekly digest', mode: 'code' }, result: '#310 created but not started in omac: worker ax-perso is offline',
  },
];

function useDemoSource(): ProposalSource {
  const [proposals, setProposals] = useState(START);
  const settle = (ids: number[], decide: (one: AgentProposal) => AgentProposal) => {
    const changed = proposals.filter((one) => ids.includes(one.id)).map(decide);
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  const launch = (one: AgentProposal, fields?: Record<string, string>): AgentProposal => {
    const now = { ...one.fields, ...fields };
    return { ...one, state: 'done', by: 'you', fields: now, proposed: fields ? one.fields : null, result: `#${now.issue || '311'} started in ${now.mode}` };
  };
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision, fields) => settle([id], (one) => (decision === 'refuse' ? { ...one, state: 'refused', by: 'you' } : launch(one, fields))),
    acceptGroup: (group) => settle(proposals.filter((one) => one.group === group && one.state === 'pending').map((one) => one.id), (one) => launch(one)),
  };
}

function Cards() {
  useDemoMachines();
  const source = useDemoSource();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 600 }}>
      {START.map((one) => <ProposalCard key={one.id} id={one.id} source={source} />)}
    </div>
  );
}

export const taskProposalDemos: Demo[] = [
  {
    id: 'task-proposal', title: 'Task proposal card',
    note: 'An agent proposes to start a task (#1597, propose with kind task): the project with its planet, the issue (its number and GitHub link) or the one to create (its title, its description folded), the source it comes from. The mode and, for a project of several repos, the repo are switches in sight, the agent\'s suggestion marked « suggested », its reason under it; an existing issue fixes its repo. Launch creates the issue if need be and starts it in the mode picked; Edit opens the title and description. Below, a new issue in a project of two repos, an existing issue, a machine named with @ (#1746) that is offline, one launched, one failed.',
    render: () => <Cards />,
  },
];
