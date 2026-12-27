import { useMemo, useState } from 'react';
import { ProposalCard, type AgentProposal, type AgentProposals, type ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import { Waiting } from '@omac/cockpit/web/DecisionPoints.tsx';
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { DemoSheet } from '@omac/cockpit/web/ds/DemoSheet.tsx';
import { createStore } from '@omac/cockpit/web/store.ts';
import { type TodoSource, type TodoUi, TodoView, todoEntries } from '@omac/cockpit/web/Todo.tsx';
import './MergeProposal.tsx';
import './EndingProposal.tsx';

const spec = (kind: string, names: string[], multiline: string[] = [], editable: string[] = []) => Object.fromEntries(names.map((name) => [name, {
  label: name, key: `proposal.field.${kind}.${name}`, multiline: multiline.includes(name), editable: editable.includes(name),
}]));
const KINDS: AgentProposals['kinds'] = {
  merge: { title: 'PR merge', key: 'proposal.kind.merge', fields: spec('merge', ['project', 'label', 'checkout', 'pr', 'pr_url', 'title', 'issue', 'head', 'verdict', 'changes', 'risk', 'recommend', 'feedback', 'review', 'tests', 'tree', 'captures', 'after'], ['review', 'tests', 'captures', 'feedback', 'changes'], ['feedback']) },
  ending: { title: "a task's end", key: 'proposal.kind.ending', fields: spec('ending', ['project', 'label', 'path', 'issue', 'title', 'pr', 'pr_url', 'end', 'key', 'reason', 'cause', 'verdict', 'changes', 'risk', 'details', 'feedback', 'action'], ['changes', 'details', 'feedback'], ['feedback', 'action']) },
};
const base = { path: '', source: '', proposed: null, result: '', by: '', created: 1795400000, answered: null, ranAt: null, group: '', root: '/demo/omac', why: 'Reviewed and tested on the tree merged with main.' };
const OMAC = { project: '/demo/omac', label: 'omac', checkout: '/demo/omac' };
const TESTS = JSON.stringify([{ name: 'notify.test.ts', ok: true, detail: 'one send' }, { name: 'apns.test.ts', ok: true, detail: 'badge' }, { name: 'precheck', ok: true }]);
const RED = JSON.stringify([{ name: 'todoCount.test.ts', ok: false, detail: 'counts refused cards' }, { name: 'precheck', ok: true }]);
export const ENDING_CARDS: AgentProposal[] = [
  {
    ...base, id: 61, kind: 'merge', state: 'pending',
    fields: { ...OMAC, pr: '1849', pr_url: 'https://github.com/oma-suite/omac/pull/1849', issue: '1845', title: 'Notifications en double', head: 'abc1234def5678',
      verdict: 'Je recommande de fusionner : le double message ne revient plus, testé sur main.', changes: JSON.stringify(['Une notification arrive une seule fois sur le téléphone.', 'Le badge À lire compte juste après une relance.']),
      risk: "Les anciens abonnements Web Push reçoivent encore un double jusqu'au prochain rechargement.", recommend: 'merge',
      review: 'Le dédoublonnage passe par l\'**id** de la notification.', tests: TESTS, tree: 'main + PR', captures: 'https://omac.example/shots/wide.png\nhttps://omac.example/shots/phone.png', after: 'update-restart' },
  },
  {
    ...base, id: 62, kind: 'merge', state: 'pending',
    fields: { ...OMAC, pr: '1851', pr_url: 'https://github.com/oma-suite/omac/pull/1851', issue: '1846', title: "Badge d'À traiter", head: '9f8e7d6c5b4a',
      verdict: 'À corriger : le badge compte encore les cartes refusées.', changes: JSON.stringify(["Le badge d'À traiter suit les cartes qui attendent vraiment."]), recommend: 'fix',
      feedback: 'Le badge compte encore les propositions refusées : ne compte que celles qui attendent, et ajoute le cas au test du compte.', tests: RED, tree: 'main + PR', after: 'none' },
  },
  {
    ...base, id: 63, kind: 'ending', state: 'pending', why: "L'agent s'est arrêté.",
    fields: { ...OMAC, path: '/demo/omac-wt/1840', issue: '1840', title: 'Export CSV du Journal', end: 'failed', action: 'relaunch',
      verdict: "Échec : l'agent s'est arrêté sur la limite de quota au milieu des tests.", changes: JSON.stringify(["L'export est écrit et commité ; il reste son test."]),
      feedback: "Reprends où tu t'es arrêté : écris le test de l'export puis livre.", reason: 'its agent stopped without delivering nor asking', details: 'claude: usage limit reached (resets 14:00)' },
  },
  {
    ...base, id: 64, kind: 'ending', state: 'pending', why: "Le compagnon n'a pas donné son avis sur cette fin de tâche",
    fields: { ...OMAC, path: '/demo/omac-wt/1850', issue: '1850', title: 'Journal', pr: '1853', pr_url: 'https://github.com/oma-suite/omac/pull/1853', end: 'silent', action: 'review', cause: 'ready',
      verdict: "Le compagnon n'a pas donné son avis sur cette fin de tâche", reason: 'its PR is ready to merge' },
  },
  {
    ...base, id: 66, kind: 'ending', state: 'pending', why: "La PR n'est pas partie.",
    fields: { ...OMAC, path: '/demo/omac-wt/1860', issue: '1860', title: 'Téléchargements', end: 'finished', action: 'relaunch',
      verdict: "Je conseille de relancer : le code est prêt, seul son envoi a été refusé.", changes: JSON.stringify(["L'agent corrige le fichier signalé, puis sa PR part."]),
      feedback: 'Corrige le fichier signalé, puis termine : omac livrera.' },
  },
];
// The page the task changed could not be seen (#2059): omac's own line, with why.
const UNSEEN: AgentProposal[] = [
  {
    ...base, id: 65, kind: 'merge', state: 'pending',
    fields: { ...OMAC, pr: '72', pr_url: 'https://github.com/oma-suite/omac/pull/72', issue: '70', title: 'Tableau des lots', head: '1f2e3d4c5b6a',
      verdict: 'Je recommande de fusionner : le calcul est juste, testé sur main.', changes: JSON.stringify(["Le tableau des lots montre le plan de l'étage au survol."]), recommend: 'merge',
      tests: TESTS, tree: 'main + PR', unseen: 'La page /dashboard répond une erreur 503.', after: 'none' },
  },
];
const STATES: AgentProposal[] = [
  { ...ENDING_CARDS[0], id: 71, state: 'accepted', by: 'you' },
  { ...ENDING_CARDS[0], id: 72, state: 'done', by: 'you', result: 'Merged PR #1849; omac update --restart started' },
  { ...ENDING_CARDS[1], id: 73, state: 'refused', by: 'you', reply: ENDING_CARDS[1].fields.feedback, result: "sent back to the task's agent" },
  { ...ENDING_CARDS[2], id: 74, state: 'done', by: 'you', result: 'relaunched' },
  { ...ENDING_CARDS[0], id: 75, state: 'failed', by: 'you', result: 'PR #1849 not merged: checks failing' },
];
export const QUESTION: CardPoint = {
  id: 'q1', path: '/demo/mobile-wt/212', root: '/demo/mobile', number: 212, title: 'Alerte stock Slack', agent: 'a212', kind: 'question',
  text: "Sur quel canal Slack envoyer l'alerte de stock bas ?", choices: ['#general', '#ops-stock', "Message privé à l'équipe logistique"], since: 1, critical: '',
  opinion: "#ops-stock, c'est là que l'équipe suit déjà les ruptures.",
};

export function useEndingSource(start: AgentProposal[]): ProposalSource {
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
  const source = useEndingSource(list);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 560 }}>
      {list.slice(0, 2).map((one) => <ProposalCard key={one.id} id={one.id} source={source} acceptAll={false} />)}
      {list === ENDING_CARDS ? <Waiting point={QUESTION} send={async () => undefined} /> : null}
      {list.slice(2).map((one) => <ProposalCard key={one.id} id={one.id} source={source} acceptAll={false} />)}
    </div>
  );
}

// The PR ready and the failed task in To do, as the feed draws every card.
function InTodo() {
  const now = Date.now() / 1000;
  const proposals = useEndingSource(ENDING_CARDS.map((one, at) => ({ ...one, created: now - 240 - at * 1500 })));
  const ui = useMemo(() => createStore<TodoUi>({ filter: 'all', open: 'proposal:61', view: 'feed' }), []);
  const source: TodoSource = {
    useEntries: () => todoEntries({
      proposals: proposals.useProposals(), points: [{ ...QUESTION, since: now - 7200 }], decided: {}, tasks: [], items: new Map(), added: [], now,
      deciders: { proposals, answer: async () => ({ points: [], decided: [] }), onDecided: () => undefined },
    }),
    useMarks: () => [], mark: async () => true,
  };
  return <DemoSheet height={780}><TodoView source={source} ui={ui} wide hour={19} name="Camille" /></DemoSheet>;
}

export const endingCardsDemos: Demo[] = [
  {
    id: 'ending-cards', title: "A task's end cards",
    note: "Each end of a task on one short card (#1852): what was worked on, the verdict in one line, its facts (what changes for the user, one risk, the tests, what follows), the rest under Details; the button Enter takes first. A PR ready (Merge), a PR to fix (Send back to the agent with the feedback drafted, Merge anyway), a question (the companion's pick first), a failure (Relaunch, Abandon), and omac's own card when the companion gave no opinion (Ask again).",
    render: () => <Cards list={ENDING_CARDS} />,
  },
  {
    id: 'ending-unseen', title: 'A PR ready whose page was not seen',
    note: 'omac adds the line itself (#2059) when the task changed the interface, no capture was kept and its front never answered: the reason is the machine\'s, when it is known. The merge stays one click away.',
    render: () => <Cards list={UNSEEN} />,
  },
  {
    id: 'ending-todo', title: "A task's end in To do",
    note: "The same cards in To do (#2015): the PR's title, the verdict, its facts on a card of their own, the gestures with Later at their right.",
    render: () => <InTodo />,
  },
  {
    id: 'ending-states', title: "A task's end cards, after the click",
    note: 'Merging, merged and deployed, sent back, relaunched, and a merge that failed with its reason and Retry.',
    render: () => <Cards list={STATES} />,
  },
];
