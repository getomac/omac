import { useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from './ProposalCard.tsx';
import type { Demo } from './ds/demos.ts';
import { DEMO_AT } from './ds/sample.ts';
import './LessonsProposal.tsx';

const KINDS: AgentProposals['kinds'] = {
  lessons: { title: 'lessons to tidy', key: 'proposal.kind.lessons', fields: { items: { label: 'items', key: 'proposal.field.lessons.items', required: true }, skip: { label: 'unticked', key: 'proposal.field.lessons.skip', editable: true } } },
};
const ITEMS = [
  { op: 'archive', ids: [12], why: 'Le défaut est corrigé : le panier relit son cookie à chaque page.', lessons: [{ id: 12, text: 'Le panier invité garde l’ancien cookie après un paiement refusé : vider le cookie avant de rejouer le test.', repo: 'app' }] },
  { op: 'archive', ids: [15], why: 'Le fichier seed-legacy.ts n’existe plus.', lessons: [{ id: 15, text: 'Lancer seed-legacy.ts avant les tests de l’API, sinon la table des tarifs est vide.', repo: 'api' }] },
  {
    op: 'merge', ids: [3, 9], text: 'Lancer un seul fichier de test à la fois, sans la suite entière : la base d’essai est partagée.', why: 'Les deux disent la même chose.',
    lessons: [{ id: 3, text: 'Ne jamais lancer deux fichiers de test de l’API en même temps.', repo: 'api' }, { id: 9, text: 'La base d’essai est partagée : lancer les tests fichier par fichier.', repo: 'api' }],
  },
];
const CARD: AgentProposal = {
  id: 640, kind: 'lessons', root: '/omac-demo/shop', path: '', source: '', proposed: null, result: '', by: '', created: DEMO_AT, answered: null, ranAt: null, group: '', importance: 1, state: 'pending',
  why: 'Trois changements libèrent un cinquième de la place des leçons.', fields: { items: JSON.stringify(ITEMS) },
};
const STATES: AgentProposal[] = [
  { ...CARD, id: 641, state: 'done', by: 'you', answered: DEMO_AT + 60, ranAt: DEMO_AT + 61, fields: { ...CARD.fields, skip: '[1]' }, result: '1 archived, 1 merged, 1 left as they were' },
  { ...CARD, id: 642, state: 'refused', by: 'you', answered: DEMO_AT + 60 },
  { ...CARD, id: 643, state: 'failed', by: 'you', answered: DEMO_AT + 60, result: "EACCES: permission denied, open '/omac-demo/shop/lessons.md'" },
];

function Cards({ list }: { list: AgentProposal[] }) {
  const [proposals, setProposals] = useState(list);
  const source: ProposalSource = {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: async (id, decision, fields) => {
      const changed = proposals.filter((one) => one.id === id).map((one): AgentProposal => ({ ...one, state: decision === 'refuse' ? 'refused' : 'done', by: 'you', fields: { ...one.fields, ...fields } }));
      setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
      return changed;
    },
    acceptGroup: async () => [],
  };
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-12)', maxWidth: 560 }}>{list.map((one) => <ProposalCard key={one.id} id={one.id} source={source} acceptAll={false} />)}</div>;
}

export const lessonsProposalDemos: Demo[] = [
  {
    id: 'lessons-tidy', title: 'Lessons to tidy',
    note: 'Near the budget, the companion proposes on one card which lessons to archive and which to merge (#2086), each with its reason. All ticked: untick what stays as it is, the button counts what is left. A merge shows its one sentence, then those it replaces.',
    render: () => <Cards list={[CARD]} />,
  },
  {
    id: 'lessons-tidy-states', title: 'Lessons to tidy, after the click',
    note: 'Applied, with what was left as it is and where an archived lesson is restored; refused; failed, with its reason and Retry.',
    render: () => <Cards list={STATES} />,
  },
];
