import type { Demo } from './ds/demos.ts';
import { ProactiveFeed, type FeedCard } from './ProactiveFeed.tsx';

const cards: FeedCard[] = [
  {
    id: 'mail', kind: 'mail', source: 'gmail', from: 'Camille Martin · il y a 2 h', title: 'Le devis révisé pour la refonte',
    sentence: 'Camille attend le devis révisé avant jeudi. J’ai rédigé la réponse avec le PDF de la version 3.',
    why: 'Elle a relancé deux fois cette semaine.',
    to: 'camille.martin@atelier.example', subject: 'Re: Devis refonte — version révisée',
    body: 'Bonjour Camille,\n\nVoici le devis révisé : la recette passe à deux semaines et la migration du blog sort du lot 1.\nLe total est inchangé.\n\nJe reste disponible pour en parler jeudi.\n\nBonne soirée,',
    original: 'Bonjour,\nPouvez-vous m’envoyer le devis révisé avant jeudi ? Nous le validons en comité vendredi.\nMerci, Camille',
  },
  {
    id: 'asana', kind: 'asana', source: 'asana', from: 'Projet Boutique · Sprint 14', title: 'Paiement en trois fois',
    sentence: 'La PR est relue et la recette a eu lieu : la tâche peut passer à la validation client.',
    changes: [
      { field: 'Assigné', before: 'Léo', after: 'Camille Martin' },
      { field: 'Échéance', before: '28 nov.', after: '5 déc.' },
      { field: 'Statut', before: 'En cours', after: 'À valider' },
      { field: 'Priorité', before: 'Moyenne', after: 'Haute' },
    ],
    comment: 'Recette faite sur la préproduction, captures dans la PR #212. Il reste votre validation du libellé au panier.',
  },
  {
    id: 'slack', kind: 'slack', source: 'slack', from: '#boutique-dev · 14 messages', title: 'Le cache des fiches produit',
    sentence: 'Le fil tourne depuis ce matin sans décision. Je propose de trancher.',
    channel: '#boutique-dev',
    summary: ['Inès voit des prix périmés après une promo.', 'Léo propose de purger le cache à chaque import.', 'Personne n’a chiffré l’effet sur le temps de réponse.'],
    reply: 'Je propose de purger seulement les fiches touchées par l’import, et de mesurer le temps de réponse demain matin. Ça vous va ?',
  },
  {
    id: 'prep', kind: 'prep', source: 'calendar', from: 'Demain 10 h · Atelier', title: 'Préparer le point mensuel avec l’Atelier',
    sentence: 'J’ai relu les mails du mois et les tâches Asana du client pour préparer le point.',
    points: ['Validation du devis révisé (envoyé ce soir)', 'Date de mise en ligne du paiement en trois fois', 'Le budget publicitaire de décembre', 'Qui reprend le blog pendant les fêtes'],
  },
  {
    id: 'event', kind: 'event', source: 'calendar', from: 'Jeudi 14 h · 1 h', title: 'Atelier de cadrage, nouvelle marque',
    sentence: 'Le rendez-vous n’a pas d’ordre du jour. Je peux préparer le support à partir du brief.',
    when: 'Jeudi 4 décembre, 14 h – 15 h, visio', people: ['Camille Martin', 'Inès', 'Léo', 'Vous'],
    note: 'Le brief du 20 novembre parle d’un lancement en mars ; aucune maquette n’a encore été partagée.',
  },
  {
    id: 'routine', kind: 'routine', source: 'omac', from: 'Compagnon · vu 4 lundis de suite', title: 'Une routine pour le point du lundi',
    sentence: 'Vous me demandez chaque lundi vers 9 h l’état des tâches de la semaine. Je peux le préparer tout seul.',
    name: 'Point du lundi', cadence: 'Chaque lundi à 9 h', cadences: ['Chaque lundi à 9 h', 'Chaque jour ouvré à 9 h', 'Chaque vendredi à 17 h'],
    prompt: 'Liste les tâches ouvertes de la semaine par projet, ce qui a été livré depuis lundi dernier et ce qui bloque.',
  },
  {
    id: 'task', kind: 'task', source: 'omac', from: 'boutique · bug', title: 'Le panier se vide après la connexion',
    sentence: 'Trois clients l’ont signalé par mail cette semaine. L’issue est prête, un agent peut la prendre.',
    project: 'boutique', number: 218,
    body: 'Un client invité qui se connecte au moment de payer perd son panier : la session invitée n’est pas fusionnée avec celle du compte.',
  },
];

export const proactiveFeedDemos: Demo[] = [
  {
    id: 'proactive-feed', title: 'Proactive feed (mockup)', note: 'A clickable mockup of the proactive feed (#1540) on sample data: the greeting and how many things are ready, the list of the cards with their app (Gmail, Asana, Slack, calendar, omac), the one in view picked and a done one struck through; each card with its action ready, Comment / Later / Done and thumbs. Later takes the card out and counts it; nothing is sent. On a phone, one column.',
    render: () => <ProactiveFeed name="Camille" hour={20} cards={cards} />,
  },
];
