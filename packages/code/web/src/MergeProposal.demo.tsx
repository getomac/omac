import { useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import './MergeProposal.tsx';

const field = (label: string, multiline = false) => ({ label, key: `proposal.field.merge.${label}`, multiline });
const KINDS: AgentProposals['kinds'] = {
  merge: {
    title: 'PR merge', key: 'proposal.kind.merge',
    fields: Object.fromEntries(['project', 'label', 'repo', 'checkout', 'pr', 'pr_url', 'title', 'issue', 'head', 'tree', 'after'].map((name) => [name, field(name)])
      .concat(['review', 'tests', 'captures'].map((name) => [name, field(name, true)]))),
  },
};
const REVIEW = 'Adds the **merge** card the companion proposes once a PR is reviewed.\n\n- the merge goes through `pr-merge` on the reviewed head only\n- *Send back* queues the text for the task\'s agent\n- no migration, no change to the loop';
const TESTS = JSON.stringify([
  { name: 'mergeProposal.test.ts', ok: true, detail: '5 cases' },
  { name: 'agentProposals.test.ts', ok: true, detail: '21 cases' },
  { name: 'precheck', ok: true },
]);
const RED = JSON.stringify([
  { name: 'checkout.test.ts', ok: true },
  { name: 'cart rounding (e2e)', ok: false, detail: 'total off by 0.01 € on 3 items' },
]);
const base = {
  path: '', source: '', proposed: null, result: '', by: '', created: 1795400000, answered: null, ranAt: null, kind: 'merge', group: '',
  why: 'Reviewed and tested on the tree merged with main: ready to merge.',
};
const SUITE = { project: '/demo/oma-suite', label: 'OMA suite', repo: 'omac', checkout: '/demo/oma-suite/dev/omac', pr_url: 'https://github.com/oma-suite/omac/pull/1740' };
const START: AgentProposal[] = [
  {
    ...base, id: 31, root: '/demo/oma-suite', state: 'pending',
    fields: { ...SUITE, pr: '1740', issue: '1734', title: 'A merge card in Needs you', head: 'abc1234def5678abc1234def5678abc1234def56', review: REVIEW, tests: TESTS, tree: 'merged with main @ 26c5080', captures: 'https://omac.example/shots/merge-wide.png\nhttps://omac.example/shots/merge-phone.png', after: 'update-restart' },
  },
  {
    ...base, id: 32, root: '/demo/shop', state: 'pending', why: 'Reviewed, but an end-to-end test is red: your call.',
    fields: { project: '/demo/shop', label: 'shop', checkout: '/demo/shop', pr: '218', issue: '214', title: 'Fix the checkout total on mobile', head: '9f8e7d6c5b4a', review: 'Rounds once, in `cart.ts`; the mobile total now matches the desktop one.', tests: RED, tree: 'merged with main @ 4b1c2d0', after: 'none' },
  },
  {
    ...base, id: 33, root: '/demo/oma-suite', state: 'done', by: 'you', answered: 1795400400, result: 'Merged PR #1741; omac update --restart started',
    fields: { ...SUITE, pr: '1741', title: 'Tick agents ten times cheaper', head: '1a2b3c4d5e6f', review: 'Same commands whatever the number of agents.', tests: TESTS, after: 'update-restart' },
  },
  {
    ...base, id: 34, root: '/demo/oma-suite', state: 'failed', by: 'you', answered: 1795400500,
    result: 'PR #1742 got a new commit since the review (head moved: PR #1742 is at 77aa881, not 5e6f7a8 that was validated): not merged, review it again before proposing it',
    fields: { ...SUITE, pr: '1742', title: 'Project home shows artifacts', head: '5e6f7a8b9c0d', review: 'Compact block, scrolls in itself.', tests: TESTS, after: 'update' },
  },
  {
    ...base, id: 35, root: '/demo/oma-suite', state: 'refused', by: 'you', answered: 1795400600, reply: 'The phone layout overflows on 390 px: wrap the head line.',
    result: "sent back to the task's agent with: The phone layout overflows on 390 px: wrap the head line.",
    fields: { ...SUITE, pr: '1743', title: 'Settings page in two columns', head: '0d0e0f101112', review: 'Two columns from 900 px.', tests: TESTS, after: 'none' },
  },
];

function useDemoSource(): ProposalSource {
  const [proposals, setProposals] = useState(START);
  const settle = (ids: number[], decide: (one: AgentProposal) => AgentProposal) => {
    const changed = proposals.filter((one) => ids.includes(one.id)).map(decide);
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision, _fields, reply) => settle([id], (one) => (decision === 'refuse'
      ? { ...one, state: 'refused', by: 'you', reply: reply ?? '' }
      : { ...one, state: 'accepted', by: 'you' })),
    acceptGroup: () => Promise.resolve([]),
  };
}

function Cards() {
  const source = useDemoSource();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 600 }}>
      {START.map((one) => <ProposalCard key={one.id} id={one.id} source={source} />)}
    </div>
  );
}

export const mergeProposalDemos: Demo[] = [
  {
    id: 'merge-proposal', title: 'Merge proposal card',
    note: 'The companion proposes to merge a PR it reviewed (#1734, propose with kind merge): the GitHub mark, the PR number as a link, the project and repo, the issue; its review as Markdown, the reviewed head beside it; the tests as green or red boxes with the tree they ran on; the captures; what follows the merge. Merge shows « Merging… », then merged (omac restarts or updates) or why not; Send back with feedback opens a field whose text goes to the task\'s agent. Below: one ready on omac, one with a red test, one merged, one refused for a new commit, one sent back.',
    render: () => <Cards />,
  },
];
