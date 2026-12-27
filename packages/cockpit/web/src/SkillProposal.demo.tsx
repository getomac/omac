import { useState } from 'react';
import { ProposalCard, proposalBody, type AgentProposal, type AgentProposals, type ProposalSource } from './ProposalCard.tsx';
import type { Demo } from './ds/demos.ts';
import './SkillProposal.tsx';

const KINDS: AgentProposals['kinds'] = {
  skill: { title: 'skill', key: 'proposal.kind.skill', fields: Object.fromEntries(['name', 'description', 'body', 'request'].map((name) => [name, { label: name, key: `proposal.field.skill.${name}`, editable: name !== 'request', multiline: name === 'body' }])) },
};
const AT = Math.round(new Date(2026, 11, 13, 20, 30).getTime() / 1000);
const CARD: AgentProposal = {
  id: 612, kind: 'skill', root: '/omac-demo/shop', path: '', proposed: null, result: '', by: '', created: AT, answered: null, ranAt: null, group: '', importance: 1, state: 'pending',
  why: 'Demandé cinq fois, du 10 novembre au 10 décembre.',
  source: [
    'tue 2026-11-10 14:33 Prépare-moi un post LinkedIn sur le lancement du comparateur', 'mon 2026-11-16 15:10 écris un post linkedin pour annoncer le nouveau tarif',
    'tue 2026-11-24 12:18 J’aurais besoin d’un petit texte LinkedIn sur notre retour d’expérience du salon', 'wed 2026-12-02 18:12 rédige-moi quelque chose pour LinkedIn : on recrute un développeur',
    'thu 2026-12-10 10:25 un post linkedin sur le nouveau partenariat, même style que d’habitude',
  ].join('\n'),
  fields: {
    name: 'post-linkedin', request: 'un post LinkedIn',
    description: 'Quand on demande un post ou un petit texte LinkedIn : une annonce, un retour d’expérience, un recrutement.',
    body: 'Écris un post LinkedIn sur le sujet donné dans la demande.\n\n- 120 mots au maximum.\n- Commence par une question au lecteur, jamais par « Nous sommes fiers ».\n- Ni emoji, ni hashtag.\n- Ne tutoie jamais le lecteur.\n- Finis par une phrase simple, pas par un appel à l’action.\n- Garde le style des posts précédents.\n\nLe sujet manque : demande-le avant d’écrire.',
  },
};
const STATES: AgentProposal[] = [
  { ...CARD, id: 613, state: 'done', by: 'you', answered: AT + 60, ranAt: AT + 61, result: 'skill post-linkedin created: .claude/skills/post-linkedin/SKILL.md' },
  { ...CARD, id: 614, state: 'refused', by: 'you', answered: AT + 60 },
  { ...CARD, id: 615, state: 'failed', by: 'you', answered: AT + 60, result: "EACCES: permission denied, mkdir '/omac-demo/shop/.claude'" },
];

function useSkillSource(start: AgentProposal[]): ProposalSource {
  const [proposals, setProposals] = useState(start);
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: async (id, decision, fields) => {
      if (fields?.name === 'verify') throw new Error('name: a skill verify already exists, choose another name');
      const changed = proposals.filter((one) => one.id === id).map((one): AgentProposal => (decision === 'refuse' ? { ...one, state: 'refused', by: 'you' } : { ...one, state: 'done', by: 'you', fields: { ...one.fields, ...fields }, result: 'created' }));
      setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
      return changed;
    },
    acceptGroup: async () => [],
  };
}

function Cards({ list }: { list: AgentProposal[] }) {
  const source = useSkillSource(list);
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-12)', maxWidth: 560 }}>{list.map((one) => <ProposalCard key={one.id} id={one.id} source={source} acceptAll={false} />)}</div>;
}

// Edit pressed: the three fields, written in the demo's own draft.
function Editing() {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const { Body } = proposalBody('skill')!;
  return <div style={{ maxWidth: 560 }}><Body proposal={CARD} kind={KINDS.skill} draft={draft} onDraft={(name, value) => setDraft((now) => ({ ...now, [name]: value }))} editing /></div>;
}

export const skillProposalDemos: Demo[] = [
  {
    id: 'skill-proposal', title: 'Skill proposed',
    note: 'What the user asks again and again, at no fixed hour, offered as a skill (#2062): the request, how often, the skill’s name, when it is used, the messages seen with their day (the last three, then all), its text folded. Edit opens the three fields; a name already taken (try « verify ») is said on the card, which stays.',
    render: () => <Cards list={[CARD]} />,
  },
  {
    id: 'skill-proposal-edit', title: 'Skill proposed, edited',
    note: 'Edit: the name, when it is used and the text, written in place, 16 px under a finger.',
    render: () => <Editing />,
  },
  {
    id: 'skill-proposal-states', title: 'Skill proposed, after the click',
    note: 'Created, with how to use it and who reads it; refused; failed, with its reason and Retry.',
    render: () => <Cards list={STATES} />,
  },
];
