import { useState } from 'react';
import { answerRows } from './answerOption.ts';
import { ChoiceList } from './ChoiceList.tsx';
import { DecisionList, pointItem } from './DecisionList.tsx';
import { Waiting } from './DecisionPoints.tsx';
import type { CardPoint } from './decisionPoints.ts';
import type { Demo } from './ds/demos.ts';

const LONG = [
  'Attendre #2022 (recommandé) : je repars de main une fois fusionnée, sans conflit, et je livre la vue des fils sur la barre de gauche que tu as déjà validée',
  "Continuer maintenant : je refais la vue sur l'ancienne barre, puis je règle moi-même les conflits quand #2022 arrive, avec une seconde relecture à prévoir",
  "Tout mettre dans #2022 : une seule PR à relire, plus longue, et rien ne sort avant que ses deux moitiés soient prêtes",
];
const question = (id: string, title: string, text: string, choices: string[], opinion = ''): CardPoint => ({
  id, path: `/demo/wt/${id}`, root: '/demo', number: 2027, title, agent: 'demo', kind: 'report', text, choices, since: 1795400000, critical: '', opinion,
});
const LONG_POINT = question('long', 'La vue des fils, au même dessin que le reste', 'La tâche #2022 refait la même barre de gauche et sa PR n’est pas encore fusionnée. Comment je continue ?', LONG);
const YES_NO = question('yes-no', "Export des commandes", "Je garde l'ancien format d'export à côté du nouveau ?", ['Oui', 'Non']);

const row = { display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' } as const;
const column = { flex: '1 1 280px', minWidth: 0, maxWidth: 440 } as const;
// Sent after a moment, so that the row picked shows its sending.
const slowly = () => new Promise((done) => setTimeout(done, 1200));

function Places({ point }: { point: CardPoint }) {
  return (
    <div style={row}>
      <div style={column}><Waiting point={point} send={slowly} /></div>
      <div style={column}><DecisionList label="Decisions" now={1795403600} items={[pointItem(point, { send: slowly, onTask: () => undefined })]} /></div>
    </div>
  );
}

function Alone() {
  const [sent, setSent] = useState('');
  return (
    <div style={{ maxWidth: 560 }}>
      <ChoiceList choices={answerRows(LONG)} onPick={async (choice) => { await slowly(); setSent(choice.id); }} />
      {sent ? <p style={{ color: 'var(--secondary)', fontSize: 13 }}>Sent: {sent}</p> : null}
    </div>
  );
}

export const choiceListDemos: Demo[] = [
  {
    id: 'choice-list', title: 'ChoiceList', note: 'A question\'s answers, one row each under its letter (A, B, C…): the choice in bold, what it entails under it, both wrapped in full however long. The recommended one comes first, its letter filled with the accent, and says so once; « (recommandé) » leaves its text. The whole row is the button; picked, it breathes while the answer goes. What is sent is the whole option.',
    render: () => <Alone />,
  },
  {
    id: 'choice-list-long', title: 'Three long answers, on the cards',
    note: 'The question of a report with three long answers (#2028): left, in To do and in the companion\'s chat, a click answers; right, its row on a project\'s home and in the Agents view, which opens it in large, where a click picks and « Répondre » sends.',
    render: () => <Places point={LONG_POINT} />,
  },
  {
    id: 'choice-list-yes-no', title: 'Yes or no, on the cards',
    note: 'Two answers of one word, none recommended: none is put forward.',
    render: () => <Places point={YES_NO} />,
  },
];
