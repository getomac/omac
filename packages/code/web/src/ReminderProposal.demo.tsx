import { useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import './ReminderProposal.tsx';

const NAMES = ['project', 'label', 'text', 'mode', 'due_at', 'watch', 'target_kind', 'target', 'path', 'issue', 'pr', 'pr_url', 'title', 'instruction', 'watch_label', 'author', 'channels', 'choice', 'later'];
const KINDS: AgentProposals['kinds'] = {
  reminder: { title: 'a reminder', key: 'proposal.kind.reminder', fields: Object.fromEntries(NAMES.map((name) => [name, { label: name, key: `proposal.field.reminder.${name}`, editable: name === 'choice' || name === 'later' }])) },
};
const DUE = String(Math.round(new Date(2026, 11, 18, 9).getTime() / 1000));
const base = { kind: 'reminder', path: '/demo/lbe', source: 'omac', proposed: null, result: '', by: '', created: Number(DUE), answered: null, ranAt: null, group: '', root: '/demo/lbe', importance: 2, dueAt: Number(DUE), state: 'pending' as const };
const LBE = { project: '/demo/lbe', label: 'lbe', due_at: DUE, author: 'companion', channels: 'cockpit,phone' };
export const REMINDER_CARDS: AgentProposal[] = [
  {
    ...base, id: 81, why: 'lancer la tâche #859',
    fields: { ...LBE, text: 'lancer la tâche #859', mode: 'alert', watch: '41', target_kind: 'issue', target: '859', issue: '859', title: 'Export des factures', watch_label: 'Rappel : lancer la tâche #859' },
  },
  {
    ...base, id: 82, why: 'relire la PR des tarifs avant la démo',
    fields: { ...LBE, text: 'relire la PR des tarifs avant la démo', mode: 'wake', watch: '42', target_kind: 'pr', target: '312', path: '/demo/lbe-wt/310', issue: '310', pr: '312', pr_url: 'https://github.com/example/lbe/pull/312', title: 'Grille tarifaire 2027', instruction: 'relire la PR des tarifs avant la démo' },
  },
  {
    ...base, id: 83, why: 'vérifier les tests de nuit', by: 'agent', result: 'Tests de nuit verts sauf i18n : j’ai posé la carte de la tâche de réparation.',
    fields: { ...LBE, text: 'vérifier les tests de nuit', mode: 'wake', watch: '43', target_kind: 'none', target: '', instruction: 'vérifier les tests de nuit' },
  },
];
const STATES: AgentProposal[] = [
  { ...REMINDER_CARDS[0], id: 91, state: 'done', by: 'you', answered: Number(DUE) + 60, fields: { ...REMINDER_CARDS[0].fields, choice: 'later', later: String(Number(DUE) + 86400) }, result: 'set again' },
  { ...REMINDER_CARDS[2], id: 92, state: 'done', by: 'agent', answered: Number(DUE) + 60, result: 'Tests de nuit verts : rien à faire.' },
  { ...REMINDER_CARDS[1], id: 93, state: 'refused', by: 'you', answered: Number(DUE) + 60, reply: 'dismissed' },
];

function useReminderSource(start: AgentProposal[]): ProposalSource {
  const [proposals, setProposals] = useState(start);
  const settle = (id: number, decide: (one: AgentProposal) => AgentProposal) => {
    const changed = proposals.filter((one) => one.id === id).map(decide);
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision, fields, reply) => settle(id, (one) => (decision === 'refuse'
      ? { ...one, state: 'refused', by: 'you', reply: reply ?? '' }
      : { ...one, state: 'done', by: 'you', fields: { ...one.fields, ...(fields ?? {}) }, result: 'done' })),
    acceptGroup: () => Promise.resolve([]),
  };
}

function Cards({ list }: { list: AgentProposal[] }) {
  const source = useReminderSource(list);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 560 }}>
      {list.map((one) => <ProposalCard key={one.id} id={one.id} source={source} acceptAll={false} />)}
    </div>
  );
}

export const reminderCardsDemos: Demo[] = [
  {
    id: 'reminder-cards', title: 'Reminder cards',
    note: 'Every reminder that fires is a card in To do (#1923): what to remind, when it was due, what it is about. Done, Later… (the dates of « Remind me… », which set the reminder again) or Dismiss. A reminder that woke the companion says so, then shows what the companion did once it reported.',
    render: () => <Cards list={REMINDER_CARDS} />,
  },
  {
    id: 'reminder-states', title: 'Reminder cards, after the click',
    note: 'Set again for tomorrow, closed by the companion with what it did, dismissed.',
    render: () => <Cards list={STATES} />,
  },
];
