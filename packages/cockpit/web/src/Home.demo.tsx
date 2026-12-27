import type { Demo } from './ds/demos.ts';
import { type AsanaGroup, type AtWork, type HomeData, Home, type HomeEvent } from './Home.tsx';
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

const task = (gid: string, name: string, due: number) => ({ gid, name, due: iso(due), link: `https://app.asana.com/0/0/${gid}` });
const project = (gid: string, name: string, tile: string, tasks: ReturnType<typeof task>[]) => ({ gid, name, tile, tasks });
const TODAY_TASKS = [project('p1', 'Refonte e-commerce', 'Atelier', [task('1', 'Bouton de l’encart : texte à 14 px', 0)]), project('p2', 'Backlog Atelier', 'Atelier', [task('2', 'Le chat ne répond plus', 0)])];
const LATE = [
  project('p2', 'Backlog Atelier', 'Atelier', [task('3', 'Remettre les mentions sous les formulaires', -3), task('4', 'Encarts de réassurance dans le listing', -2)]),
  project('p3', 'Hub Boutique', 'Boutique', [task('5', 'Alertes d’anomalie : Slack et e-mail', -4)]),
  project('p4', 'Sprints projets', '', [task('6', 'Plan de tracking et recommandations data', -6)]),
];
const WEEK = [
  project('p2', 'Backlog Atelier', 'Atelier', [task('7', 'Vérifier les échecs du tag server-side', 1)]),
  project('p3', 'Hub Boutique', 'Boutique', [task('8', 'Choisir le serveur du hub', 2), task('9', 'Récupérer les cahiers des charges', 3)]),
  project('p5', 'Support et maintenance', 'Studio', [task('10', 'Envoyer le récapitulatif du mois', 3)]),
];
const TOMORROW = [project('p2', 'Backlog Atelier', 'Atelier', [task('7', 'Vérifier les échecs du tag server-side', 1)]), project('p4', 'Sprints projets', '', [task('11', 'Remplir les profils de l’équipe', 1)])];
const count = (projects: ReturnType<typeof project>[]) => projects.reduce((sum, one) => sum + one.tasks.length, 0);
const group = (key: AsanaGroup['key'], projects: ReturnType<typeof project>[]): AsanaGroup => ({ key, count: count(projects), projects });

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
  asana: { state: 'ok', groups: [group('today', TODAY_TASKS), group('week', WEEK), group('late', LATE)], today: count(TODAY_TASKS), week: count(WEEK), late: count(LATE), tomorrow: 0 },
};
const EVENING: HomeData = {
  mode: mode('evening'), mails: MAILS,
  agenda: agenda([DEMO], { day: iso(1), next: DEMO, tonight: [DINNER], remaining: 1, total: 1 }),
  asana: { state: 'ok', groups: [group('tomorrow', TOMORROW), group('today', TODAY_TASKS), group('late', LATE)], tomorrow: count(TOMORROW), today: count(TODAY_TASKS), late: count(LATE), week: 0 },
};
const ABSENT: HomeData = { mode: mode('morning'), mails: { toHandle: [], info: [], ignored: 0, total: 0 }, agenda: { state: 'absent' }, asana: { state: 'absent' } };

const FAILED: HomeData = { ...MORNING, agenda: { state: 'error', error: 'HTTP 503', cause: 'unreachable' }, asana: { state: 'error', error: 'Asana: Not Authorized', cause: 'refused' } };

const page = (data: HomeData, now: number, entries = ENTRIES, pending = 11, atWork: AtWork[] = ATWORK, waiting = 1) => (
  <div className="acc-demo"><Home data={data} entries={entries} pending={pending} atWork={atWork} waiting={waiting} name="Camille" now={now} /></div>
);

export const homeDemos: Demo[] = [
  {
    id: 'accueil-matin', title: 'Home in the morning',
    note: 'The Home (#1866, docs/mockups/cockpit-iso-vues.html) at 14:30: « Bonjour » and the day under way, four figures that lead to each part; no panel beside the rail (#2044); the agents at work on one line, each task a button that opens it, then who waits and the way to the Agents (stacked under the label below 720 px); then two columns of lines on hairlines (Lines.tsx), no card: the last four cards to handle; the calendar\'s day as a strip from 8 h to 23 h with the now line, the next meeting under it, tomorrow in one line; the day\'s mails as the triage sorted them, the ignored ones counted; the Asana tasks, the late ones first (folded past three), then today, then this week. Under 720 px, one column.',
    render: () => page(MORNING, at(14, 30)),
  },
  {
    id: 'accueil-soir', title: 'Home in the evening',
    note: 'The same Home from 17 h (#accueil-soir): « Bonsoir » and tomorrow — tomorrow\'s meetings and Asana tasks, what is left to handle tonight; the agenda leads with what remains tonight then shows tomorrow; Asana due tomorrow, then what is left of the day, then late.',
    render: () => page(EVENING, at(18, 10)),
  },
  {
    id: 'accueil-vide', title: 'Home with no account connected',
    note: 'Neither Google nor Asana connected: each part says so and leads to Settings › Accounts; never an error. No mail sorted, nothing to handle, no agent at work.',
    render: () => page(ABSENT, at(10, 0), [], 0, [], 0),
  },
  {
    id: 'accueil-panne', title: 'Home with a key that stopped working',
    note: 'Asana refuses its key and Google does not answer (#1896): each part says it in the user\'s words, with what to do; the key leads to Settings › Accounts.',
    render: () => page(FAILED, at(14, 30)),
  },
];
