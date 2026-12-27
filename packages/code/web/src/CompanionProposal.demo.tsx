import { useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import './CompanionProposal.tsx';

const field = (label: string, editable = false, multiline = false) => ({ label, key: `proposal.field.companion.${label}`, editable, multiline });
const KINDS: AgentProposals['kinds'] = {
  companion: {
    title: "work for a project's companion", key: 'proposal.kind.companion',
    fields: { project: field('project'), label: field('label'), request: field('request', true, true), source: field('source') },
  },
};
const base = { path: '', source: '', proposed: null, result: '', by: '', created: 1795400000, answered: null, ranAt: null, kind: 'companion', root: '/demo/agence' };
const REQUEST = `Basile demande de remplir les **meta title** et **meta description** du site Acme Docs pour les URL de sa feuille Drive.

- uniquement l'onglet « Basile », jamais celui de Carole ;
- désindexer (noindex) les 4 pages listées en bas de l'onglet ;
- répondre à Basile dans le fil Slack une fois fait.`;
const START: AgentProposal[] = [
  {
    ...base, id: 31, group: 'c@1', state: 'pending', why: 'Le compagnon Acme Docs a accès au site et à Drive : il peut le faire à ta place.',
    fields: { project: '/demo/docs', label: 'Acme Docs', request: REQUEST, source: 'https://acme.slack.com/archives/D0EXAMPLE01/p1700000000000100' },
  },
  {
    ...base, id: 32, group: 'c@2', state: 'pending', why: 'Le client envoie le rapport du mois à vérifier avant mardi.', question: 'Le comparer à octobre, ou seulement le relire ?',
    fields: { project: '/demo/shop', label: 'Shop', request: 'Relire le rapport GA4 de novembre joint au mail et signaler les chiffres qui ne collent pas avec le tableau de bord.', source: 'https://mail.google.com/mail/u/0/#inbox/18c2' },
  },
  {
    ...base, id: 33, group: 'c@3', state: 'done', by: 'you', answered: 1795400400, why: 'Mettre à jour les horaires de Noël sur la page contact.',
    fields: { project: '/demo/docs', label: 'Acme Docs', request: 'Afficher les horaires du 24 au 31 décembre sur la page contact.', source: 'https://app.asana.com/0/1200/1201' }, result: 'handed to the companion of Acme Docs',
  },
];

function useDemoSource(): ProposalSource {
  const [proposals, setProposals] = useState(START);
  const settle = (ids: number[], decide: (one: AgentProposal) => AgentProposal) => {
    const changed = proposals.filter((one) => ids.includes(one.id)).map(decide);
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  const hand = (one: AgentProposal, fields?: Record<string, string>): AgentProposal => ({ ...one, state: 'done', by: 'you', fields: { ...one.fields, ...fields }, proposed: fields ? one.fields : null, result: `handed to the companion of ${one.fields.label}` });
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision, fields) => settle([id], (one) => (decision === 'refuse' ? { ...one, state: 'refused', by: 'you' } : hand(one, fields))),
    acceptGroup: (group) => settle(proposals.filter((one) => one.group === group && one.state === 'pending').map((one) => one.id), (one) => hand(one)),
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

export const companionProposalDemos: Demo[] = [
  {
    id: 'companion-proposal', title: 'Companion proposal card',
    note: "The incoming triage hands work to a project's companion (#1751, propose with kind companion): who it goes to with the project's planet, the source with its service's mark and link, the request as the companion will read it. « Hand to the companion » sends it once; Edit opens the request. Below, a Slack request for Acme Docs, a mail with a question first, one handed.",
    render: () => <Cards />,
  },
];
