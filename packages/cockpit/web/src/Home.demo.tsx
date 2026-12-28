import type { Demo } from './ds/demos.ts';
import { type AtWork, type HomeData, type HomeTasks, Home, type HomeEvent } from './Home.tsx';
import type { TodoEntry } from './Todo.tsx';

// The Home (#1866) on sample data, drawn by its own code: the morning (14:30) and the evening (18:10) of one day, and a
// workspace with neither Google nor Asana connected. Nothing asks /api.

const midnight = new Date();
midnight.setHours(0, 0, 0, 0);
const DAY = midnight.getTime() / 1000;
const at = (hour: number, minute = 0, days = 0) => DAY + days * 86_400 + hour * 3600 + minute * 60;
const iso = (days: number) => {
  const date = new Date((DAY + days * 86_400 + 43_200) * 1000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const entry = (key: string, app: TodoEntry['app'], title: string, project: string, detail: string, createdAt: number): TodoEntry => ({
  key, filter: 'proposals', source: app === 'task' ? 'omac' : (app as 'gmail'), title, from: '', importance: 2, dueAt: null, createdAt, app, project, kind: '', detail, render: () => null,
});
const ENTRIES: TodoEntry[] = [
  entry('a', 'gmail', 'Victor propose mercredi 14 h pour la création du Hub', 'Boutique', 'attend ta réponse', at(8, 55)),
  entry('b', 'gmail', 'Confirmer l’accès au coffre pour Jeanne', 'Agence', 'à confirmer', at(10, 15)),
  entry('c', 'calendar', 'Dîner de fin d’année, ce soir 19 h 30', 'Agence', 'invitation sans réponse', at(8, 58)),
  entry('d', 'gmail', 'Heures supplémentaires à récupérer avant les congés', 'Agence', 'attend ta réponse', at(18, 0, -1)),
  entry('e', 'task', 'Signature électronique des devis', 'Atelier', 'le compagnon propose une tâche', at(16, 0, -1)),
];

const event = (id: string, title: string, start: number, end: number, project: string, more: Partial<HomeEvent> = {}): HomeEvent =>
  ({ id, title, start, end, allDay: false, link: '', visio: '', who: '', project, past: false, lane: 0, ...more });
const HOSTING = event('h', 'Hébergements : sites à nettoyer', at(9, 45), at(11, 15), 'Agence', { visio: 'https://meet.google.com/x', who: 'Simon', past: true });
const ALIGN = event('al', 'Plateforme B2B : point d’alignement', at(10, 30), at(11), 'Studio', { visio: 'https://teams.microsoft.com/x', who: 'Oscar', past: true, lane: 1 });
const DINNER = event('di', 'Dîner de fin d’année', at(19, 30), at(22, 30), 'Agence', { who: 'Alice' });
const DEMO = event('de', 'Démo du Hub de multi-diffusion', at(14, 0, 1), at(14, 45, 1), 'Boutique', { visio: 'https://meet.google.com/y', who: 'Jeanne, Victor' });

const mail = (id: number, from: string, subject: string, summary: string, when: number, verdict: 'decide' | 'inform') => ({ id, root: '/demo', from, subject, summary, at: when, verdict, link: '' });
const MAILS: HomeData['mails'] = {
  toHandle: [mail(2, 'Bitwarden', 'Action required: an account needs to be confirmed', 'Jeanne n’accède au coffre qu’une fois confirmée.', at(10, 15), 'decide'), mail(1, 'Victor Delmas', 'Re: Création du Hub', 'Propose mercredi à 14 h pour la création du Hub.', at(8, 55), 'decide')],
  info: [mail(3, 'Nadia Colin', 'Relevé mensuel des heures', 'Feuille partagée en édition, à compléter chaque mois.', at(13, 56), 'inform'), mail(4, 'Oscar', 'B2B Platform: Go-live', 'Date de mise en ligne, avec une première commande réelle.', at(10, 58), 'inform'), mail(5, 'Jeanne Perrin', 'Accepté : Démo du Hub', 'Jeanne sera à la démo de demain 14 h.', at(10, 14), 'inform')],
  ignored: 11, total: 16,
};
const ATWORK = [{ project: 'Studio', what: 'Studio · compagnon' }, { project: 'Atelier', what: 'Atelier · compagnon' }, { project: 'Boutique', what: 'Hub : alertes d’anomalie' }];

const mode = (part: 'morning' | 'evening') => ({ part, today: iso(0), tomorrow: iso(1), focus: iso(part === 'morning' ? 0 : 1), todayStart: at(0), tomorrowStart: at(0, 0, 1) });
const agenda = (events: HomeEvent[], rest: Partial<Extract<HomeData['agenda'], { state: 'ok' }>>): HomeData['agenda'] =>
  ({ state: 'ok', day: iso(0), events, next: null, tonight: [], tomorrow: null, remaining: 0, total: 0, ...rest });

const MORNING: HomeData = {
  mode: mode('morning'), mails: MAILS,
  agenda: agenda([HOSTING, ALIGN, DINNER], { next: DINNER, remaining: 1, total: 3, tomorrow: { first: DEMO, count: 1 } }),
};
const EVENING: HomeData = {
  mode: mode('evening'), mails: MAILS,
  agenda: agenda([DEMO], { day: iso(1), next: DEMO, tonight: [DINNER], remaining: 1, total: 1 }),
};
const ABSENT: HomeData = { mode: mode('morning'), mails: { toHandle: [], info: [], ignored: 0, total: 0 }, agenda: { state: 'absent' } };

const FAILED: HomeData = { ...MORNING, agenda: { state: 'error', error: 'HTTP 503', cause: 'unreachable' } };
// Read through Claude (#2130), whose access is gone.
const LOST: HomeData = { ...MORNING, mails: { ...MAILS, unread: { error: 'Needs authentication', cause: 'claude_refused' } }, agenda: { state: 'error', error: 'Needs authentication', cause: 'claude_refused' } };

const page = (data: HomeData, now: number, tasks: HomeTasks, entries = ENTRIES, pending = 11, atWork: AtWork[] = ATWORK, waiting = 1) => (
  <div className="acc-demo"><Home data={data} tasks={tasks} entries={entries} pending={pending} atWork={atWork} waiting={waiting} name="Camille" now={now} /></div>
);

// Its part of what the user has to do is the product's (extend.tsx, homeTasks), which gives it here: as usual, without a
// connected account, and with a key that stopped working.
export const homeDemosWith = (tasks: { usual: HomeTasks; alone: HomeTasks; refused: HomeTasks }): Demo[] => [
  {
    id: 'accueil-matin', title: 'Home in the morning',
    note: 'The Home (#1866, docs/mockups/cockpit-iso-vues.html) at 14:30: « Bonjour » and the day under way, four figures that lead to each part; no panel beside the rail (#2044); the agents at work on one line, each task a button that opens it, then who waits and the way to the Agents (stacked under the label below 720 px); then two columns of lines on hairlines (Lines.tsx), no card: the last four cards to handle; the calendar\'s day as a strip from 8 h to 23 h with the now line, the next meeting under it, tomorrow in one line; the day\'s mails as the triage sorted them, the ignored ones counted; what you have to do in every project, omac\'s and Asana\'s (#2109): late (folded past three), today, this week, ticked in place. Under 720 px, one column.',
    render: () => page(MORNING, at(14, 30), tasks.usual),
  },
  {
    id: 'accueil-soir', title: 'Home in the evening',
    note: 'The same Home from 17 h (#accueil-soir): « Bonsoir » and tomorrow — tomorrow\'s meetings and tasks, what is left to handle tonight; the agenda leads with what remains tonight then shows tomorrow.',
    render: () => page(EVENING, at(18, 10), tasks.usual),
  },
  {
    id: 'accueil-vide', title: 'Home with no account connected',
    note: 'Neither Google nor Asana connected: the agenda says so and leads to Settings › Accounts; My tasks shows those of omac, without a word on Asana. No mail sorted, nothing to handle, no agent at work.',
    render: () => page(ABSENT, at(10, 0), tasks.alone, [], 0, [], 0),
  },
  {
    id: 'accueil-panne', title: 'Home with a key that stopped working',
    note: 'Asana refuses its key and Google does not answer (#1896): each part says it in the user\'s words, with what to do; the last tasks read stay, with their hour.',
    render: () => page(FAILED, at(14, 30), tasks.refused),
  },
  {
    id: 'accueil-claude-perdu', title: 'Home, Claude\'s access gone',
    note: 'Without a Google application, Claude reads the mails and the calendar (#2130). Its access gone, both parts say it and lead to Settings › Accounts: what is shown never passes for the day\'s.',
    render: () => page(LOST, at(14, 30), tasks.usual),
  },
];
