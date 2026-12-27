import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { toast } from '@omac/cockpit/web/api.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import type { ChecklistOps } from './checklist.ts';
import { type ChecklistData, ChecklistPage, ChecklistPart } from './Checklist.tsx';

const NOW = Date.now() / 1000;
const day = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const line = (id: number, title: string, fields: Partial<ChecklistLine> = {}): ChecklistLine => ({
  id, root: '/omac-demo/acme', title, note: '', due: '', remindAt: null, state: 'todo', author: 'user', created: NOW, hands: '', handedAt: null, step: '', session: '', message: '', thread: '',
  nudgedAt: null, missingAt: null, waits: '', doing: '', artifact: null, result: '', doneAt: null, back: '', backText: '', deleted: false, rev: id, source: '', outsideId: '', outsideLink: '', closedAt: null, ...fields,
});
const LINES = (french: boolean): ChecklistLine[] => (french ? [
  line(1, 'Comparer trois transporteurs pour la livraison', { state: 'running', hands: 'agent', step: 'live', doing: 'web', handedAt: NOW - 260, due: day(3), note: 'Colis de moins de 2 kg, France et Belgique.' }),
  line(2, 'Préparer l’ordre du jour de la réunion de lundi', { state: 'running', hands: 'companion', step: 'live', waits: 'point', handedAt: NOW - 900, due: day(2) }),
  line(10, 'Appeler la mairie', { state: 'running', hands: 'user', handedAt: NOW - 4000 }),
  line(3, 'Relancer Claire Martin pour le devis', { note: 'Devis des étiquettes, envoyé le 14.', due: day(-1) }),
  line(4, 'Écrire l’annonce de la collection de printemps', { note: 'Ton simple, 150 mots, une version pour Instagram.', due: day(4) }),
  line(5, 'Réserver le studio photo', { due: day(10), back: 'silent', artifact: 5 }),
  line(6, 'Trier les retours clients de décembre', { note: 'Les exports sont dans Fichiers.' }),
  line(7, 'Résumer les ventes de novembre', { state: 'done', hands: 'agent', artifact: 7, result: 'Hausse de 12 %, portée par les coffrets.', doneAt: NOW - 86_400 }),
  line(8, 'Envoyer les photos à l’imprimeur', { state: 'done', hands: 'user', doneAt: NOW - 3 * 86_400 }),
] : [
  line(1, 'Compare three carriers for the deliveries', { state: 'running', hands: 'agent', step: 'live', doing: 'web', handedAt: NOW - 260, due: day(3), note: 'Parcels under 2 kg, France and Belgium.' }),
  line(2, 'Prepare the agenda of the Monday meeting', { state: 'running', hands: 'companion', step: 'live', waits: 'point', handedAt: NOW - 900, due: day(2) }),
  line(10, 'Call the town hall', { state: 'running', hands: 'user', handedAt: NOW - 4000 }),
  line(3, 'Chase Claire Martin for the quote', { note: 'The labels, sent on the 14th.', due: day(-1) }),
  line(4, 'Write the spring collection announcement', { note: 'Plain words, 150 of them, one version for Instagram.', due: day(4) }),
  line(5, 'Book the photo studio', { due: day(10), back: 'silent', artifact: 5 }),
  line(6, 'Sort the December feedback', { note: 'The exports are in Files.' }),
  line(7, 'Sum up the November sales', { state: 'done', hands: 'agent', artifact: 7, result: 'Up 12 %, thanks to the gift boxes.', doneAt: NOW - 86_400 }),
  line(8, 'Send the pictures to the printer', { state: 'done', hands: 'user', doneAt: NOW - 3 * 86_400 }),
]);

// A checklist that lives in the demo alone: what the Core would answer, answered here.
function useDemo(first: ChecklistLine[]): ChecklistData {
  const [lines, setLines] = useState(first);
  const change = (id: number, fields: Partial<ChecklistLine>) => {
    setLines((now) => now.map((one) => (one.id === id ? { ...one, ...fields } : one)));
    return Promise.resolve(true);
  };
  const ops: ChecklistOps = {
    add: (title, due) => {
      setLines((now) => [...now, line(Math.max(100, ...now.map((one) => one.id)) + 1, title, { due })]);
      return Promise.resolve(true);
    },
    edit: (one, fields) => change(one.id, fields),
    tick: (one, done) => {
      if (done) toast(t('checklist.ticked'), false, { label: t('checklist.undo'), run: () => void change(one.id, { state: 'todo', doneAt: null }) });
      return change(one.id, done ? { state: 'done', hands: 'user', doneAt: Date.now() / 1000 } : { state: 'todo', hands: '', doneAt: null });
    },
    remove: (one) => {
      toast(t('checklist.removed'), false, { label: t('checklist.undo'), run: () => void change(one.id, { deleted: false }) });
      return change(one.id, { deleted: true });
    },
    hand: (one, to) => change(one.id, { state: 'running', hands: to, step: to === 'user' ? '' : 'starting', handedAt: Date.now() / 1000, back: '' }),
    take: (one) => change(one.id, { state: 'todo', hands: '', waits: '' }),
    leave: () => Promise.resolve(true),
    more: () => Promise.resolve([]),
  };
  const shown = lines.filter((one) => !one.deleted);
  const french = language().startsWith('fr');
  return {
    lines: shown, done: shown.filter((one) => one.state === 'done').length, removed: [], companion: () => true, ops,
    asked: () => (french ? 'Je garde le point sur les retours clients ?' : 'Do I keep the item on customer feedback?'), onAnswer: () => toast(t('files.demo')), onTalk: (one) => (one.hands === 'agent' ? () => toast(t('files.demo')) : null),
    document: (one) => (one.id === 7 ? (french ? 'Ventes de novembre' : 'November sales') : t('checklist.document')), onDocument: () => toast(t('files.demo')),
  };
}

function Page({ empty, open, state }: { empty?: boolean; open?: string; state?: 'loading' | 'unread' }) {
  const data = useDemo(empty ? [] : LINES(language().startsWith('fr')));
  return <div className="pt-page" style={{ minHeight: 640 }}><ChecklistPage data={state ? { ...data, lines: null, failed: state === 'unread' } : data} now={NOW} opened={open} /></div>;
}

function Part() {
  const data = useDemo(LINES(language().startsWith('fr')));
  return <div style={{ maxWidth: 300 }}><ChecklistPart data={data} now={NOW} onOpen={() => toast(t('files.demo'))} /></div>;
}

export const checklistDemos: Demo[] = [
  { id: 'checklist', title: 'Checklist', note: 'What there is to do in a project (#2108), a line each: what is under way (who has it, what they do, what waits on you in citron), what is to do by its date, what is done, folded. Hand over opens the three choices. Write « Call Paul on Friday »: the day shows before it is sent.', render: () => <Page /> },
  { id: 'checklist-open', title: 'Checklist, a line open', note: 'A line opens in place: its title, its note and its date change there; Escape closes it. On a phone, Hand over is there.', render: () => <Page open="omac:4" /> },
  { id: 'checklist-back', title: 'Checklist, a line that came back', note: 'An agent that stopped without saying it was done: the line is to do again, says why, and keeps the document.', render: () => <Page open="omac:5" /> },
  { id: 'checklist-empty', title: 'Checklist, empty', note: 'One sentence and three examples; a click writes one.', render: () => <Page empty /> },
  { id: 'checklist-loading', title: 'Checklist, loading', note: 'Grey lines at the height of the real ones.', render: () => <Page state="loading" /> },
  { id: 'checklist-unread', title: 'Checklist, not read', note: 'The state cannot be read: said, and tried again on its own.', render: () => <Page state="unread" /> },
  { id: 'checklist-part', title: 'Checklist, beside the chat', note: 'The next four lines, in the column beside the companion\'s chat.', render: () => <Part /> },
];
