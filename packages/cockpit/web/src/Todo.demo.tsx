import { useMemo, useState } from 'react';
import { Button } from './Button.tsx';
import { DecisionCard } from './DecisionCard.tsx';
import type { DecisionSource } from './DecisionPoints.tsx';
import type { CardPoint } from './decisionPoints.ts';
import type { Demo } from './ds/demos.ts';
import { DemoSheet } from './ds/DemoSheet.tsx';
import { type AgentProposal, type AgentProposals, type ProposalSource, SELF_RESULT } from './ProposalCard.tsx';
import { createStore } from './store.ts';
import { type FeedMark } from './todo.ts';
import { type DecidedPoints, type MarkChange, type TodoEntry, type TodoSource, type TodoUi, TodoView, todoEntries } from './Todo.tsx';
import type { TriageItem } from './TriageFolder.tsx';
import type { Task } from './types.ts';

// The To-do feed (#1540) on sample data, the real view (Todo.tsx) given a source kept in the demo's state: every kind of
// card, Later, Dismiss and thumbs move it as the Core would, and nothing asks /api.

const NOW = Date.now() / 1000;
const HOUR = 3600;
const ROOT = '/demo/atelier';
const DENTAIRE = '/demo/dentaire';
const IMMO = '/demo/immo';
const tasks = [
  { root: ROOT, project: 'atelier', path: '/demo/atelier' }, { root: DENTAIRE, project: 'Cabinet dentaire', path: DENTAIRE }, { root: IMMO, project: 'Agence immo', path: IMMO },
] as unknown as Task[];

const KINDS: AgentProposals['kinds'] = {
  external: { title: 'écrire hors d’omac', key: 'proposal.kind.external', fields: { action: { label: 'action', key: 'proposal.field.external.action', required: true }, target: { label: 'where', key: 'proposal.field.external.target', required: true }, content: { label: 'content', key: 'proposal.field.external.content', editable: true, multiline: true }, thread: { label: 'thread', key: 'proposal.field.external.thread', multiline: true } } },
  manual: { title: 'à faire par vous', key: 'proposal.kind.manual', fields: { action: { label: 'action', key: 'proposal.field.manual.action', required: true }, where: { label: 'where', key: 'proposal.field.manual.where', required: true }, steps: { label: 'steps', key: 'proposal.field.manual.steps', multiline: true } } },
  mail: { title: 'brouillon d’e-mail', key: 'proposal.kind.mail', fields: { to: { label: 'to', key: 'proposal.field.mail.to', editable: true, required: true }, cc: { label: 'cc', key: 'proposal.field.mail.cc', editable: true }, subject: { label: 'subject', key: 'proposal.field.mail.subject', editable: true, required: true }, body: { label: 'body', key: 'proposal.field.mail.body', editable: true, multiline: true, required: true }, thread: { label: 'thread', key: 'proposal.field.mail.thread' } } },
  asana: { title: 'changement Asana', key: 'proposal.kind.asana', fields: { action: { label: 'action', key: 'proposal.field.asana.action' }, task: { label: 'task', key: 'proposal.field.asana.task' }, project: { label: 'project', key: 'proposal.field.asana.project' }, name: { label: 'name', key: 'proposal.field.asana.name', editable: true }, changes: { label: 'changes', key: 'proposal.field.asana.changes' }, comment: { label: 'comment', key: 'proposal.field.asana.comment', editable: true, multiline: true } } },
  slack: { title: 'message Slack', key: 'proposal.kind.slack', fields: { channel: { label: 'channel', key: 'proposal.field.slack.channel', required: true }, thread: { label: 'thread', key: 'proposal.field.slack.thread' }, text: { label: 'text', key: 'proposal.field.slack.text', editable: true, multiline: true, required: true } } },
  event: { title: 'événement d’agenda', key: 'proposal.kind.event', fields: { action: { label: 'action', key: 'proposal.field.event.action' }, event: { label: 'event', key: 'proposal.field.event.event' }, title: { label: 'title', key: 'proposal.field.event.title', editable: true }, start: { label: 'start', key: 'proposal.field.event.start', editable: true }, end: { label: 'end', key: 'proposal.field.event.end', editable: true }, location: { label: 'location', key: 'proposal.field.event.location', editable: true }, attendees: { label: 'attendees', key: 'proposal.field.event.attendees', editable: true }, description: { label: 'description', key: 'proposal.field.event.description', editable: true, multiline: true }, response: { label: 'response', key: 'proposal.field.event.response', editable: true }, conflict: { label: 'conflict', key: 'proposal.field.event.conflict' } } },
  routine: { title: 'routine', key: 'proposal.kind.routine', fields: { name: { label: 'name', key: 'proposal.field.routine.name', editable: true }, cron: { label: 'cron', key: 'proposal.field.routine.cron', editable: true }, agent: { label: 'agent', key: 'proposal.field.routine.agent' }, prompt: { label: 'prompt', key: 'proposal.field.routine.prompt', editable: true, multiline: true } } },
};

const LONG_NOTES = [
  'Refonte de la page d’accueil — lot 1', '', 'Contexte :', 'La page d’accueil date de 2021 et ne présente plus les nouvelles offres.',
  'Camille veut une page plus courte, centrée sur la prise de rendez-vous.', '', 'Périmètre :', '- Bandeau principal avec la photo de l’atelier',
  '- Trois blocs d’offres (Essentiel, Confort, Sur-mesure)', '- Avis clients repris de Google', '- Formulaire de contact simplifié (nom, e-mail, message)',
  '- Pied de page avec les horaires et le plan', '', 'Hors périmètre :', '- Migration du blog (lot 2)', '- Traduction anglaise', '',
  'Étapes :', '1. Maquette validée par Camille (fait le 2 déc.)', '2. Intégration sur la préproduction (fait le 12 déc.)',
  '3. Recette : affichage mobile, formulaire, temps de chargement (fait le 18 déc.)', '4. Mise en ligne le 20 déc. au soir',
  '', 'Liens :', 'Maquette : https://www.figma.com/file/atelier-accueil', 'Préproduction : https://preprod.atelier.example',
  'PR : https://github.com/atelier/site/pull/212', '', 'Contacts : Camille Martin (cliente), Léo (intégration), Inès (contenus).',
].join('\n');
const base = { root: ROOT, path: '', source: '', proposed: null, result: '', by: '', answered: null, ranAt: null, group: '', state: 'pending' as const };
const ITEMS: TriageItem[] = [
  { id: 1, root: ROOT, source: 'gmail', externalId: 'thread-devis', link: '', subject: 'Le devis révisé pour la refonte', lastFrom: 'camille.martin@atelier.example', addressed: 'to', summary: '', at: NOW - 2 * HOUR, verdict: 'decide', confidence: 0.9, category: '', reason: '', state: 'prepared', settledBy: 'poll' },
  // #1885: client messages the triage handed to the companion of their project: the one it still prepares (31) shows no card (#1984).
  { id: 31, root: ROOT, source: 'gmail', externalId: 'thread-rdv', link: 'https://mail.google.com/mail/u/0/#all/thread-rdv', subject: 'Déplacer le rendez-vous de jeudi', lastFrom: 'Monique <monique@cabinet.example>', addressed: 'to', summary: 'Monique demande de déplacer le rendez-vous de jeudi à vendredi matin.', at: NOW - 40 * 60, verdict: 'decide', confidence: 0.9, category: '', reason: '', state: 'handed', settledBy: 'route', handedTo: DENTAIRE, handedAt: NOW - 35 * 60, deliveredAt: NOW - 30 * 60 },
  { id: 32, root: ROOT, source: 'slack', externalId: 'C0IMMO:1', link: 'https://agence-immo.slack.com/archives/C0IMMO/p1', subject: '#immo-client : photos du lot B', lastFrom: 'paul', addressed: 'to', summary: 'Paul demande où en sont les photos du lot B pour l’annonce.', at: NOW - 6 * HOUR, verdict: 'decide', confidence: 0.85, category: '', reason: '', state: 'back', settledBy: 'route', handedTo: IMMO, handedAt: NOW - 6 * HOUR, deliveredAt: NOW - 5.5 * HOUR },
  { id: 33, root: ROOT, source: 'gmail', externalId: 'thread-visite', link: '', subject: 'Visite du T3, rue des Lilas', lastFrom: 'Paul <paul@agence-immo.example>', addressed: 'to', summary: 'Paul relance pour la visite du T3.', at: NOW - 2 * HOUR, verdict: 'decide', confidence: 0.9, category: '', reason: 'card 41 already waiting at Agence immo', state: 'prepared', settledBy: 'route', handedTo: IMMO, handedAt: NOW - 2 * HOUR, deliveredAt: null, updated: NOW - 2 * HOUR },
  { id: 34, root: ROOT, source: 'gmail', externalId: 'thread-merci', link: '', subject: 'Merci pour la mise en ligne', lastFrom: 'monique@cabinet.example', addressed: 'to', summary: 'Monique remercie pour la mise en ligne du site.', at: NOW - 4 * HOUR, verdict: 'inform', confidence: 0.9, category: '', reason: 'Un remerciement : déjà répondu au téléphone.', state: 'prepared', settledBy: 'companion', handedTo: DENTAIRE, handedAt: NOW - 4 * HOUR, deliveredAt: NOW - 4 * HOUR, updated: NOW - 3 * HOUR },
  { id: 35, root: ROOT, source: 'gmail', externalId: 'thread-horaires', link: '', subject: 'Horaires de décembre sur le site', lastFrom: 'Monique <monique@cabinet.example>', addressed: 'to', summary: '', at: NOW - 90 * 60, verdict: 'decide', confidence: 0.9, category: '', reason: '', state: 'prepared', settledBy: 'companion', handedTo: DENTAIRE, handedAt: NOW - 85 * 60, deliveredAt: NOW - 80 * 60 },
  { id: 2, root: ROOT, source: 'calendar', externalId: 'event-point', link: '', subject: 'Point mensuel avec l’Atelier', lastFrom: '', addressed: 'to', summary: '', at: NOW - 3 * HOUR, verdict: 'decide', confidence: 0.8, category: '', reason: '', state: 'prepared', settledBy: 'poll' },
];
const PROPOSALS: AgentProposal[] = [
  {
    ...base, root: DENTAIRE, id: 16, kind: 'mail', itemId: 35, importance: 2, dueAt: null, created: NOW - 70 * 60,
    fields: { to: 'monique@cabinet.example', subject: 'Re: Horaires de décembre sur le site', body: 'Bonjour Monique,\n\nLes horaires de décembre sont en ligne sur la page Contact, fermeture du 24 au 26 comprise.\n\nBonne journée' },
    why: 'Monique demande les horaires de décembre : je les ai mis en ligne hier, je lui confirme.', say: { key: 'proposal.say.draft', params: { to: 'Monique', title: 'Re: Horaires de décembre sur le site' } },
  },
  {
    ...base, id: 11, kind: 'mail', itemId: 1, importance: 3, dueAt: NOW + 20 * HOUR, created: NOW - 2 * HOUR,
    fields: { to: 'camille.martin@atelier.example', subject: 'Re: Devis refonte — version révisée', body: 'Bonjour Camille,\n\nVoici le devis révisé : la recette passe à deux semaines et la migration du blog sort du lot 1. Le total est inchangé.\n\nJe reste disponible pour en parler jeudi.' },
    why: 'Camille attend le devis révisé avant jeudi ; elle a relancé deux fois cette semaine.', say: { key: 'proposal.say.draft', params: { to: 'Camille Martin', title: 'Re: Devis refonte — version révisée' } },
  },
  {
    ...base, id: 12, kind: 'asana', importance: 2, dueAt: NOW + 3 * 24 * HOUR, created: NOW - 5 * HOUR,
    fields: { task: 'https://app.asana.com/0/1205/1209', changes: JSON.stringify({ assignee: ['Léo', 'Camille Martin'], due: ['28 nov.', '5 déc.'], status: ['En cours', 'À valider'] }), comment: 'Recette faite sur la préproduction, captures dans la PR #212.' },
    why: 'La PR est relue et la recette a eu lieu : la tâche peut passer à la validation client.', say: { key: 'proposal.say.external', params: { action: 'Paiement en trois fois : passer à « À valider », assignée à Camille', where: 'Asana' } },
  },
  {
    // #1939: a task to close whose notes run long, the card taller than the screen.
    ...base, id: 51, kind: 'asana', importance: 3, dueAt: NOW + 4 * HOUR, created: NOW - 30 * 60,
    fields: { action: 'complete', task: 'https://app.asana.com/0/1205/1230', changes: JSON.stringify({ notes: [LONG_NOTES, `${LONG_NOTES}\n\nClôturée : mise en ligne validée par Camille le 21 déc.`] }), comment: 'Mise en ligne faite, Camille a validé la recette.' },
    why: 'Camille a validé la mise en ligne ce matin : la tâche peut être fermée, avec la trace de sa validation dans les notes.', say: { key: 'proposal.say.asana_change', params: { fields: 'notes' } },
  },
  {
    // #1939: notes written whole on a task that had none, folded to their first lines.
    ...base, id: 52, kind: 'asana', importance: 1, dueAt: null, created: NOW - 40 * 60,
    fields: { task: 'https://app.asana.com/0/1205/1231', changes: JSON.stringify({ notes: ['', LONG_NOTES], status: ['À faire', 'En cours'] }) },
    why: 'La tâche de la refonte n’avait pas de description : je reprends le cadrage validé avec Camille.', say: { key: 'proposal.say.asana_change', params: { fields: 'notes, status' } },
  },
  {
    ...base, id: 13, kind: 'manual', importance: 2, dueAt: NOW + 6 * HOUR, created: NOW - HOUR,
    fields: { action: 'Se connecter à l’ancien hébergement', where: 'https://console.hebergeur.example/compte/agence-atelier/facturation?onglet=alertes&depuis=2026-09-01&vue=detaillee', steps: '1. Ouvrir la console avec l’identifiant de l’agence. 2. Se connecter une fois, pour que le compte ne soit pas désactivé. 3. Vérifier que la page de facturation n’affiche aucune alerte.' },
    question: 'Garder le compte après la migration, ou le laisser fermer ?',
    why: 'L’hébergeur désactive les comptes inutilisés depuis 90 jours ; celui-ci en est à 88.', say: { key: 'proposal.say.manual', params: { action: 'Se connecter à l’ancien hébergement', where: 'https://console.hebergeur.example/compte/agence-atelier/facturation?onglet=alertes&depuis=20…' } },
  },
  {
    ...base, id: 14, kind: 'external', itemId: 2, importance: 1, dueAt: NOW + 18 * HOUR, created: NOW - 3 * HOUR,
    fields: { action: 'enregistrer les points à aborder', target: 'Notion, page du client', content: '- Validation du devis révisé\n- Date de mise en ligne du paiement en trois fois\n- Le budget publicitaire de décembre\n- Qui reprend le blog pendant les fêtes' },
    why: 'J’ai relu les mails du mois et les tâches Asana du client pour préparer le point de demain 10 h.', say: { key: 'proposal.say.external_plain', params: { action: 'Préparer le point mensuel : 4 points à aborder' } },
  },
  {
    ...base, id: 15, kind: 'routine', importance: 1, dueAt: null, created: NOW - 26 * HOUR,
    fields: { name: 'Point du lundi', cron: '0 9 * * 1', agent: 'claude', prompt: 'Liste les tâches ouvertes de la semaine par projet, ce qui a été livré depuis lundi dernier et ce qui bloque.' },
    why: 'Vous me demandez chaque lundi vers 9 h l’état des tâches de la semaine : je peux le préparer tout seul.',
  },
  {
    ...base, id: 16, kind: 'external', importance: 1, dueAt: null, created: NOW - 4 * HOUR, state: 'done', by: 'you', answered: NOW - 20 * 60, result: 'publié',
    fields: { action: 'répondre dans le fil', target: 'Slack, #boutique-dev', content: 'Je propose de purger seulement les fiches touchées par l’import.' },
    why: 'Le fil sur le cache des fiches produit tournait sans décision.',
  },
  {
    ...base, id: 17, kind: 'external', importance: 2, dueAt: null, created: NOW - 8 * HOUR,
    fields: {
      action: 'répondre dans le fil', target: 'Slack, #boutique-dev', content: 'On met en ligne vendredi 10 h, Léo surveille la première heure.',
      thread: 'La date de mise en ligne de la boutique, après la recette.\nLéo : la recette est finie, rien de bloquant.\nCamille : le client valide les visuels.\nInès : on part sur quel jour pour la mise en ligne ?',
    },
    why: 'Inès demande la date de mise en ligne dans le fil.',
  },
  {
    ...base, id: 18, kind: 'slack', importance: 2, dueAt: NOW + 4 * HOUR, created: NOW - 90 * 60,
    fields: { channel: '#atelier-projet', thread: 'https://atelier.slack.com/archives/C04/p1733', text: 'Oui, la mise en ligne du paiement en trois fois est prévue mardi matin ; je vous envoie le lien de recette dès qu’il est prêt.' },
    why: 'Le client demande dans le fil quand le paiement en trois fois sera en ligne.', say: { key: 'proposal.say.slack', params: { channel: '#atelier-projet' } },
  },
  {
    ...base, id: 19, kind: 'asana', importance: 2, dueAt: null, created: NOW - 2 * HOUR, state: 'failed', by: 'you', answered: NOW - 10 * 60, result: 'Le projet 1205 est introuvable dans l’espace de travail Asana du compte.',
    fields: { action: 'create', project: 'https://app.asana.com/0/1205', name: 'Envoyer le devis révisé à Camille' },
    why: 'Le Point du matin : le devis révisé n’a pas de tâche, et Camille l’attend jeudi.', say: { key: 'proposal.say.asana_task', params: { project: 'Atelier', title: 'Envoyer le devis révisé à Camille', where: '' } },
  },
  {
    ...base, id: 20, kind: 'asana', importance: 1, dueAt: null, created: NOW - 3 * HOUR, state: 'done', by: 'you', answered: NOW - 25 * 60, result: 'échéance décalée au 4 déc. https://app.asana.com/0/1205/1211',
    fields: { task: 'https://app.asana.com/0/1205/1211', changes: JSON.stringify({ due: ['2 déc.', '4 déc.'] }) },
    why: 'Le Point du matin : la maquette du blog attend le retour du client.', say: { key: 'proposal.say.asana_change', params: { fields: 'due' } },
  },
  {
    ...base, id: 21, kind: 'event', itemId: 1, importance: 3, dueAt: NOW + 30 * HOUR, created: NOW - 50 * 60,
    fields: { action: 'create', title: 'Revue du devis révisé — Atelier', start: '2026-12-10T14:00:00+01:00', end: '2026-12-10T15:30:00+01:00', location: 'Visio Google Meet', attendees: 'camille.martin@atelier.example, leo@agence.example', description: 'Relire ensemble la recette sur deux semaines et la sortie du blog du lot 1.', conflict: 'Point hebdo Boutique 14:30–15:00' },
    why: 'Camille propose jeudi après-midi pour relire le devis ; vous avez déjà le point Boutique à 14 h 30.', say: { key: 'proposal.say.event_create', params: { title: 'Revue du devis révisé — Atelier', when: '2026-12-10 14:00' } },
  },
  {
    ...base, id: 22, kind: 'event', importance: 2, dueAt: NOW + 20 * HOUR, created: NOW - 70 * 60,
    fields: { action: 'respond', event: 'https://calendar.google.com/calendar/event?eid=YXRlbGllcg', title: 'Atelier — comité de lancement', start: '2026-12-11T09:30:00+01:00', end: '2026-12-11T10:30:00+01:00', location: '12 rue des Arts, Lyon', attendees: 'ines@atelier.example, camille.martin@atelier.example', response: 'accepted' },
    why: 'Inès vous invite au comité de lancement ; votre matinée est libre.', say: { key: 'proposal.say.event_respond', params: { title: 'Atelier — comité de lancement', when: '' } },
  },
  {
    ...base, id: 23, kind: 'event', importance: 1, dueAt: null, created: NOW - 3 * HOUR, state: 'done', by: 'you', answered: NOW - 15 * 60, result: 'événement déplacé, invités prévenus https://calendar.google.com/calendar/event?eid=cG9pbnQ',
    fields: { action: 'update', event: 'https://calendar.google.com/calendar/event?eid=cG9pbnQ', title: 'Point mensuel avec l’Atelier', start: '2026-12-09T11:00:00+01:00', end: '2026-12-09T11:45:00+01:00', attendees: 'camille.martin@atelier.example' },
    why: 'Camille demande de décaler le point mensuel d’une heure.', say: { key: 'proposal.say.event_update', params: { title: 'Point mensuel avec l’Atelier', when: '' } },
  },
  {
    ...base, id: 24, kind: 'event', importance: 2, dueAt: null, created: NOW - 2 * HOUR, state: 'failed', by: 'you', answered: NOW - 5 * 60, result: 'L’événement du lien est introuvable dans l’agenda du compte : il a peut-être été supprimé par son organisateur.',
    fields: { action: 'delete', event: 'https://calendar.google.com/calendar/event?eid=YW5udWxl', title: 'Atelier photo produits', start: '2026-12-12T15:00:00+01:00', end: '2026-12-12T17:00:00+01:00' },
    why: 'Le shooting est annulé : le photographe est malade.', say: { key: 'proposal.say.event_delete', params: { title: 'Atelier photo produits', when: '' } },
  },
];
const POINTS: CardPoint[] = [
  {
    id: '/demo/atelier/wt-218:permission', path: '/demo/atelier/wt-218', root: ROOT, number: 218, title: 'Le panier se vide après la connexion', agent: 'claude', kind: 'permission',
    text: 'Bash(npm run db:reset -- --seed demo)', choices: [], since: NOW - 40 * 60, critical: '', opinion: 'La base de la préproduction seulement : sans risque.',
  },
  {
    id: '/demo/atelier/wt-221:plan', path: '/demo/atelier/wt-221', root: ROOT, number: 221, title: 'Export CSV des commandes', agent: 'claude', kind: 'plan',
    text: '1. Ajouter la route /exports/orders.csv\n2. Écrire les lignes en flux, 500 commandes à la fois\n3. Un test sur 2 000 commandes', choices: [], since: NOW - 90 * 60, critical: '', opinion: '',
  },
  {
    id: '/demo/atelier/wt-224:plan', path: '/demo/atelier/wt-224', root: ROOT, number: 224, title: 'Rappel des paniers abandonnés', agent: 'claude', kind: 'plan',
    text: '1. Une tâche chaque nuit lit les paniers de plus de 24 h\n2. Un mail par panier, avec son contenu\n3. Un test du mail', choices: [], since: NOW - 100 * 60, critical: '',
    opinion: 'À corriger sur un point avant d’accepter : un client qui a déjà commandé recevrait quand même le rappel.',
    feedback: 'Le plan est bon, à un point près.\n\nAvant d’envoyer le rappel, vérifie que le client n’a pas passé commande depuis que le panier est abandonné : dans ce cas, n’envoie rien et ferme le panier.\n\nAjoute ce cas au test du mail, puis propose le plan corrigé.',
  },
];
const LATER: FeedMark[] = [{ key: 'proposal:17', title: 'Inès demande la date de mise en ligne dans le fil.', source: 'slack', snoozedUntil: NOW + 5 * HOUR, wokenAt: null, dismissedAt: null, vote: '', votedAt: null }];

// The demo's state: the proposals answered, the points decided, the marks, as the Core would keep them.
function useDemoSource(): TodoSource {
  const [proposals, setProposals] = useState(PROPOSALS);
  const [decided, setDecided] = useState<DecidedPoints>({});
  const [marks, setMarks] = useState<FeedMark[]>(LATER);
  const settle = (id: number, change: Partial<AgentProposal>) => {
    const next = proposals.map((one) => (one.id === id ? { ...one, ...change, answered: NOW, by: 'you' } : one));
    setProposals(next);
    return Promise.resolve(next.filter((one) => one.id === id));
  };
  const proposalSource: ProposalSource = {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision, fields) => {
      const one = proposals.find((other) => other.id === id)!;
      if (decision === 'refuse') return settle(id, { state: 'refused' });
      if (decision === 'self') return settle(id, { state: 'done', result: SELF_RESULT });
      if (decision === 'agent') return settle(id, { state: 'accepted', result: '', handed: 'agent' });
      const link = one.kind === 'mail' ? 'brouillon créé https://mail.google.com/mail/#drafts' : one.kind === 'slack' ? `message publié ${one.fields.thread ?? ''}` : one.kind === 'event' ? `fait ${one.fields.event || 'https://calendar.google.com/calendar/r'}` : `fait ${one.fields.task || one.fields.project || ''}`;
      return settle(id, { state: 'done', result: link, fields: { ...one.fields, ...fields } });
    },
    acceptGroup: async () => [],
  };
  const answer: DecisionSource['answer'] = async () => ({ points: [], decided: [] });
  const issue: TodoEntry = {
    key: 'card:empty:/demo/atelier#230', filter: 'proposals', source: 'omac', title: 'Le lien « Mot de passe oublié » renvoie une 404', from: 'atelier · #230',
    importance: 1, dueAt: null, createdAt: NOW - 30 * HOUR,
    render: (tools) => <DecisionCard tone="pending" label="Proposition" sentence="Le lien « Mot de passe oublié » renvoie une 404" opinion="Rien n’est dans « À suivre » : cette issue est prête, un agent peut la prendre." buttons={<><Button tone="primary">Lancer la tâche</Button><Button tone="ghost">Écarter</Button></>} footer={tools} />,
  };
  const items = useMemo(() => new Map(ITEMS.map((item) => [item.id, item])), []);
  const entries = todoEntries({
    proposals: { proposals, kinds: KINDS }, points: POINTS.filter((point) => !decided[point.id]), decided, tasks, items, added: [issue], now: Date.now() / 1000,
    lessons: [{ id: 3, root: '/demo/atelier/dev/app', project: '/demo/atelier', repo: 'app', text: 'Passe toujours la fenêtre cible aux gestes de saisie de computer use.', source: 'agent', number: 231, state: 'proposed', at: NOW - 2 * HOUR, lastInjectedAt: null, injections: 0 }],
    deciders: { proposals: proposalSource, answer, onDecided: (point, { decision, text }) => setDecided((now) => ({ ...now, [point.id]: { point, decision, text, at: Date.now() / 1000 } })) },
  });
  const mark = async (entry: { key: string; title: string; source: string }, change: MarkChange) => {
    setMarks((now) => {
      const was = now.find((one) => one.key === entry.key) ?? { key: entry.key, title: entry.title, source: entry.source, snoozedUntil: null, wokenAt: null, dismissedAt: null, vote: '' as const, votedAt: null };
      const next = {
        ...was,
        ...(change.later !== undefined ? { snoozedUntil: change.later } : {}),
        ...(change.dismiss !== undefined ? { dismissedAt: change.dismiss ? Date.now() / 1000 : null } : {}),
        ...(change.vote !== undefined ? { vote: change.vote, votedAt: Date.now() / 1000 } : {}),
      };
      return [...now.filter((one) => one.key !== entry.key), next];
    });
    return true;
  };
  return { useEntries: () => entries, useMarks: () => marks, mark };
}

const uiStore = (open = '', view: TodoUi['view'] = 'feed') => createStore<TodoUi>({ filter: 'all', open, view });

function Wide() {
  const source = useDemoSource();
  const ui = useMemo(() => uiStore(), []);
  return (
    <DemoSheet height={780}>
      <TodoView source={source} ui={ui} wide hour={9} name="Camille" />
    </DemoSheet>
  );
}

// The cards put off, the view before its cards are read, once they could not be, and with nothing left.
const without = (state: 'ready' | 'loading' | 'failed'): TodoSource => ({ useEntries: () => [], useMarks: () => [], useRead: () => ({ state, retry: () => undefined }), mark: async () => true });
const SOURCES = { loading: without('loading'), failed: without('failed'), empty: without('ready') };
function PutOff() {
  const source = useDemoSource();
  const ui = useMemo(() => uiStore('', 'later'), []);
  return <DemoSheet height={420}><TodoView source={source} ui={ui} wide hour={9} name="Camille" /></DemoSheet>;
}
function Without({ state }: { state: keyof typeof SOURCES }) {
  const ui = useMemo(() => uiStore(), []);
  return <DemoSheet height={420}><TodoView source={SOURCES[state]} ui={ui} wide hour={9} name="Camille" /></DemoSheet>;
}

function Phone() {
  const list = useDemoSource();
  const card = useDemoSource();
  const listUi = useMemo(() => uiStore(), []);
  const handCard = useDemoSource();
  const cardUi = useMemo(() => uiStore('proposal:11'), []);
  const handUi = useMemo(() => uiStore('proposal:13'), []);
  const handed = useDemoSource();
  const handedUi = useMemo(() => uiStore('handed:32'), []);
  return (
    <div className="todo-demo-phones">
      <div className="todo-demo phone"><TodoView source={list} ui={listUi} wide={false} hour={19} name="Camille" /></div>
      <div className="todo-demo phone"><TodoView source={card} ui={cardUi} wide={false} hour={19} name="Camille" /></div>
      <div className="todo-demo phone"><TodoView source={handCard} ui={handUi} wide={false} hour={19} name="Camille" /></div>
      <div className="todo-demo phone"><TodoView source={handed} ui={handedUi} wide={false} hour={19} name="Camille" /></div>
    </div>
  );
}

// A plan to decide on a phone (#1993): with the companion's correction ready, and without one.
function PlanPhones() {
  const drafted = useDemoSource();
  const bare = useDemoSource();
  const draftedUi = useMemo(() => uiStore('point:/demo/atelier/wt-224:plan'), []);
  const bareUi = useMemo(() => uiStore('point:/demo/atelier/wt-221:plan'), []);
  return (
    <div className="todo-demo-phones">
      <div className="todo-demo phone"><TodoView source={drafted} ui={draftedUi} wide={false} hour={19} name="Camille" /></div>
      <div className="todo-demo phone"><TodoView source={bare} ui={bareUi} wide={false} hour={19} name="Camille" /></div>
    </div>
  );
}

export const todoDemos: Demo[] = [
  {
    id: 'todo', title: 'To do (the decision feed)',
    note: 'The To-do view (#1540, #2015, docs/mockups/cockpit-iso.html) on sample data, drawn by its own code. The panel: the filters with their counts, the projects, then Later (the cards put off, those done today). A 380 px list: the greeting with the first name of Settings › General (OMAC_USER_NAME) and how many decisions wait, a row per card ranked by urgency and importance (#1506), its project\'s icon, its title on two lines, what it is, how long it waits. On the page the card open: its project and kind, a 22 px title, why, its facts or its form on a card, its gestures with the thumbs and Later at their right; answered, it leaves to the right when accepted, to the left otherwise, and the next one comes up from blurred to sharp. J K move, Enter accepts. Everything moves in the demo\'s state; nothing is sent.',
    render: () => <Wide />,
  },
  {
    id: 'todo-later', title: 'To do, the cards put off',
    note: 'Later, in the panel: the cards put off, when each comes back, and its way back now. « Done today » lists its cards the same way.',
    render: () => <PutOff />,
  },
  {
    id: 'todo-loading', title: 'To do, loading', note: 'Before the decisions are read: rows drawn as the real ones, grey bars that breathe.',
    render: () => <Without state="loading" />,
  },
  {
    id: 'todo-failed', title: 'To do, not read', note: 'The decisions could not be read: what happened, and Retry.',
    render: () => <Without state="failed" />,
  },
  {
    id: 'todo-empty', title: 'To do, nothing left', note: 'Every decision taken: the greeting says so, the detail shows it.',
    render: () => <Without state="empty" />,
  },
  {
    id: 'todo-phone', title: 'To do on a phone',
    note: 'The same view at a phone\'s width, on the page\'s 16 px gutter: the filters on one line, the greeting as a large title, the rows a finger\'s height, « Done today » and the cards put off folded. A card opens over it with « ← To do »: the action that moves things on in a full row, the others sharing the next, then the thumbs and Later. Left, the list; then the mail card, an action by hand, and a client\'s message handed to the companion of its project and left without an answer (#1885) opened; one still being prepared is not in the list.',
    render: () => <Phone />,
  },
  {
    id: 'todo-plan', title: 'A plan in To do on a phone',
    note: 'A plan to decide (#1993). Left, the companion would correct it: Send back with the correction leads in a full row, its text folded under the opinion, opened and changed in place. Right, no correction: Approve leads, and an optional field says what to change, sent with Refuse. The buttons stay in sight at the bottom.',
    render: () => <PlanPhones />,
  },
];
