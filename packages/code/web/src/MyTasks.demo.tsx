import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { homeDemosWith } from '@omac/cockpit/web/Home.demo.tsx';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { toast } from '@omac/cockpit/web/api.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { HomeTasks, type MyTasksData, MyTasksPage } from './MyTasks.tsx';
import { type OutsideTask, type ShownLine, type SourceState, allLines, countsOf, lineKey } from './myTasks.ts';

// « My tasks » (#2109) on sample data: nothing asks /api nor Asana, a click changes the demo alone.
const NOW = Date.now() / 1000;
const day = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const [SHOP, SPRING, TEAM] = ['/omac-demo/shop', '/omac-demo/spring', '/omac-demo/team'];
const line = (id: number, title: string, root: string, fields: Partial<ChecklistLine> = {}): ChecklistLine => ({
  id, root, title, note: '', due: '', remindAt: null, state: 'todo', author: 'user', created: NOW, hands: '', handedAt: null, step: '', session: '', message: '', thread: '', nudgedAt: null, missingAt: null, waits: '',
  doing: '', artifact: null, result: '', doneAt: null, back: '', backText: '', deleted: false, rev: id, source: '', outsideId: '', outsideLink: '', closedAt: null, ...fields,
});
const task = (id: string, title: string, root: string, due = '', fields: Partial<OutsideTask> = {}): OutsideTask => ({ source: 'asana', id, title, note: '', due, link: `https://app.asana.com/0/0/${id}`, place: 'Boutique en ligne', root, done: false, doneAt: null, ...fields });
const FR = () => language().startsWith('fr');
const PROJECTS = () => (FR() ? [{ root: SHOP, label: 'Acme Boutique' }, { root: SPRING, label: 'Acme Printemps' }, { root: TEAM, label: 'Acme Interne' }] : [{ root: SHOP, label: 'Acme Shop' }, { root: SPRING, label: 'Acme Spring' }, { root: TEAM, label: 'Acme Team' }]);
const say = (french: string, english: string) => (FR() ? french : english);

const own = () => [
  line(1, say('Préparer l’ordre du jour du lancement', 'Prepare the agenda of the launch'), SPRING, { state: 'running', hands: 'companion', step: 'live', waits: 'point', handedAt: NOW - 900, due: day(1) }),
  line(3, say('Relancer Claire Martin pour le devis', 'Chase Claire Martin for the quote'), SPRING, { due: day(-1), note: say('Devis des étiquettes, envoyé le 14.', 'The labels, sent on the 14th.') }),
  line(5, say('Appeler le comptable', 'Call the accountant'), TEAM, { due: day(0) }),
  line(7, say('Réserver le studio photo', 'Book the photo studio'), SPRING, { due: day(1) }),
  line(9, say('Trier les retours clients de décembre', 'Sort the December feedback'), TEAM),
  line(10, say('Envoyer les photos à l’imprimeur', 'Send the pictures to the printer'), SPRING, { state: 'done', hands: 'user', doneAt: NOW - 86_400 }),
];
const handed = (fields: Partial<ChecklistLine> = {}) => line(2, '', SHOP, { source: 'asana', outsideId: '2', state: 'running', hands: 'agent', step: 'live', doing: 'web', handedAt: NOW - 260, ...fields });
const tasks = () => [
  task('2', say('Comparer trois transporteurs', 'Compare three carriers'), SHOP, day(2), { note: say('Colis de moins de 2 kg, France et Belgique.', 'Parcels under 2 kg, France and Belgium.') }),
  task('4', say('Mettre à jour les frais de port', 'Update the delivery costs'), SHOP, day(0), { note: say('La nouvelle grille est en pièce jointe dans Asana.', 'The new grid is attached in Asana.') }),
  task('6', say('Écrire l’annonce des soldes', 'Write the sales announcement'), SHOP, day(1)),
  task('8', say('Choisir les visuels de février', 'Pick the February visuals'), SHOP, day(13)),
  task('12', say('Relire la charte des visites', 'Proofread the visit guidelines'), '', day(16), { place: say('Visites d’atelier', 'Workshop visits') }),
  task('11', say('Résumer les ventes de décembre', 'Sum up the December sales'), SHOP, '', { done: true, doneAt: NOW - 86_400 }),
];
const OK: SourceState = { source: 'asana', state: 'ok', at: NOW, more: false, error: '' };

type Case = { mine?: ChecklistLine[]; outside?: OutsideTask[]; sources?: SourceState[] | null; loading?: boolean; failed?: Record<string, string>; refuses?: boolean };
function useDemo({ mine = [...own(), handed()], outside = tasks(), sources = [OK], loading, failed = {}, refuses }: Case): MyTasksData {
  const [lines, setLines] = useState<ShownLine[]>(() => allLines(mine, { tasks: sources?.[0]?.state === 'absent' ? [] : outside, sources: sources ?? [] }).map((one) => ({ ...one, failed: failed[lineKey(one)] })));
  const change = (one: ShownLine, fields: Partial<ShownLine>) => {
    setLines((now) => now.map((each) => (lineKey(each) === lineKey(one) ? { ...each, ...fields } : each)));
    return Promise.resolve(true);
  };
  const demo = () => toast(t('files.demo'));
  return {
    lines: loading ? null : lines, projects: PROJECTS(), sources, removed: [], done: lines.filter((one) => one.state === 'done' && !one.source).length, companion: (root) => root !== TEAM,
    ops: {
      add: () => Promise.resolve(true), edit: (one, fields) => change(one, fields), more: () => Promise.resolve([]),
      tick: (one, done) => {
        if (one.source && refuses) return change(one, { failed: t('mytasks.still_open', { reason: t('mytasks.why.unreachable', { tool: 'Asana' }) }) });
        const undo = { label: t('checklist.undo'), run: () => void change(one, one) };
        toast(one.source ? (done ? t('mytasks.closed', { tool: 'Asana' }) : t('mytasks.reopened', { tool: 'Asana' })) : t('checklist.ticked'), false, undo);
        return change(one, done ? { state: 'done', closing: false, doneAt: Date.now() / 1000 } : { state: 'todo', hands: '', doneAt: null });
      },
      remove: (one) => {
        setLines((now) => now.filter((each) => lineKey(each) !== lineKey(one)));
        return Promise.resolve(true);
      },
      hand: (one, to, root) => change(one, { state: 'running', hands: to, step: to === 'user' ? '' : 'starting', handedAt: Date.now() / 1000, ...(root ? { root } : {}) }),
      take: (one) => change(one, { state: 'todo', hands: '', waits: '' }), leave: (one) => change(one, { state: 'todo', closing: false, hands: '' }),
    },
    asked: () => say('Je garde le point sur les retours clients ?', 'Do I keep the item on customer feedback?'), onAnswer: demo, onTalk: (one) => (one.hands === 'agent' ? demo : null), document: () => t('checklist.document'), onDocument: demo,
    onAgain: () => Promise.resolve(demo()), onAccounts: demo,
    add: (root, title, due) => {
      setLines((now) => [...now, line(100 + now.length, title, root, { due })]);
      toast(t('mytasks.added', { project: PROJECTS().find((one) => one.root === root)!.label }));
      return Promise.resolve(true);
    },
  };
}

const Page = ({ opened, ...given }: Case & { opened?: string }) => <div style={{ height: 860 }}><MyTasksPage data={useDemo(given)} now={NOW} opened={opened} drafted={SPRING} /></div>;
const Part = (given: Case) => <HomeTasks data={useDemo(given)} now={NOW} onAll={() => toast(t('files.demo'))} onOpen={() => toast(t('files.demo'))} />;
const TO_CLOSE = () => [...own(), handed({ state: 'done', doneAt: NOW - 60, artifact: 4 })];
const absent: SourceState[] = [{ ...OK, state: 'absent', at: null }];
const refused: SourceState[] = [{ ...OK, state: 'error', cause: 'refused', at: NOW - 3000 }];
const silent: SourceState[] = [{ ...OK, state: 'error', cause: 'unreachable', at: NOW - 1500 }];

export const myTasksDemos: Demo[] = [
  { id: 'mytasks', title: 'My tasks', note: 'Everything you have to do, in every project (#2109, docs/mockups/mes-taches.html): omac\'s lines and the Asana tasks assigned to you, with its logo. In progress (what waits on you first), then by date, then what is done, folded. The field writes a line of omac in the project picked.', render: () => <Page /> },
  { id: 'mytasks-open', title: 'My tasks, an Asana task open', note: 'Its title, note and date are Asana\'s to change: Open in Asana. Hand over is the same as for a line of omac; for a task of no project, it asks which one.', render: () => <Page opened="asana:4" /> },
  { id: 'mytasks-close', title: 'My tasks, done by an agent', note: 'An agent never closes a task in Asana: the line asks you, with its document. Leave it open is in the line.', render: () => <Page mine={TO_CLOSE()} opened="asana:2" /> },
  { id: 'mytasks-refused', title: 'My tasks, Asana did not close it', note: 'The line comes back and says why: never done here while it is open there.', render: () => <Page refuses failed={{ 'asana:4': t('mytasks.still_open', { reason: t('mytasks.why.unreachable', { tool: 'Asana' }) }) }} /> },
  { id: 'mytasks-silent', title: 'My tasks, Asana does not answer', note: 'The last tasks read stay, with their hour, and Try again.', render: () => <Page sources={silent} /> },
  { id: 'mytasks-expired', title: 'My tasks, the key no longer works', note: 'The cause, and the way to replace it.', render: () => <Page sources={refused} /> },
  { id: 'mytasks-alone', title: 'My tasks, no Asana account', note: 'The lines of omac, without a word on Asana.', render: () => <Page mine={own()} sources={absent} /> },
  { id: 'mytasks-empty', title: 'My tasks, empty', note: 'One sentence, three examples, and the way to connect Asana.', render: () => <Page mine={[]} outside={[]} sources={absent} /> },
  { id: 'mytasks-loading', title: 'My tasks, loading', note: 'Grey lines at the height of the real ones.', render: () => <Page loading sources={null} /> },
];
const counts = () => countsOf(allLines(own(), { tasks: tasks(), sources: [OK] }), NOW * 1000);
export const homeDemos: Demo[] = homeDemosWith({
  usual: { counts: counts(), part: <Part /> }, refused: { counts: counts(), part: <Part sources={refused} /> },
  alone: { counts: countsOf(allLines(own(), null), NOW * 1000), part: <Part mine={own()} sources={absent} /> },
});
