import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDay } from './checklistDay.ts';

const SATURDAY = new Date(2026, 11, 26, 15);
const cases = (lang: string, list: [string, string, string][]) => {
  for (const [text, title, due] of list) assert.deepEqual(readDay(text, SATURDAY, lang), { title, due }, text);
};

test('a day at the end or the start of a line leaves it, in French', () => cases('fr', [
  ['Relancer Paul vendredi', 'Relancer Paul', '2027-01-01'],
  ['Rappelle-moi de relancer Paul vendredi', 'Relancer Paul', '2027-01-01'],
  ['Relancer Paul demain.', 'Relancer Paul', '2026-12-27'],
  ['Relancer Paul après-demain', 'Relancer Paul', '2026-12-28'],
  ['Appeler aujourd’hui', 'Appeler', '2026-12-26'],
  ['Payer le loyer le 12 janvier', 'Payer le loyer', '2027-01-12'],
  ['Payer le loyer avant le 12 janvier', 'Payer le loyer', '2027-01-12'],
  ['Rendre le dossier pour le 3/01', 'Rendre le dossier', '2027-01-03'],
  ['Rappeler Léa dans 3 jours', 'Rappeler Léa', '2026-12-29'],
  ['Dimanche, ranger le bureau', 'Ranger le bureau', '2026-12-27'],
  ['Relancer samedi', 'Relancer', '2027-01-02'],
]));

test('a day the title needs stays in it', () => {
  cases('fr', [
    ['Préparer la réunion de lundi', 'Préparer la réunion de lundi', '2026-12-28'],
    ['Lire Vendredi de Tournier', 'Lire Vendredi de Tournier', '2027-01-01'],
    ['demain', 'Demain', '2026-12-27'],
  ]);
  cases('en', [['Prepare the Monday meeting', 'Prepare the Monday meeting', '2026-12-28']]);
});

test('what is no day is none', () => {
  cases('fr', ['Sam a envoyé le devis', 'Relire la page 12', 'Facture de mars', 'Appeler Paul à 15h', 'Commander 10 sacs', 'La semaine prochaine voir Léa', 'Envoyer 150 mots'].map((text) => [text, text, '']));
  cases('en', ['Sat down with Sam', 'May I call Paul', 'March plan', 'Read page 12', 'Plan next week'].map((text) => [text, text, '']));
});

test('in English', () => cases('en', [
  ['Remind me to call Paul on Friday', 'Call Paul', '2027-01-01'],
  ['Pay the rent by Jan 12', 'Pay the rent', '2027-01-12'],
  ['Send the invoice today', 'Send the invoice', '2026-12-26'],
  ['Tomorrow: call Paul', 'Call Paul', '2026-12-27'],
]));

test('a weekday said that very day is the next one', () => {
  assert.equal(readDay('Relancer Paul lundi', new Date(2026, 11, 28, 8), 'fr').due, '2027-01-04');
  assert.equal(readDay('Relancer Paul lundi', new Date(2026, 11, 28, 18), 'fr').due, '2027-01-04');
});
