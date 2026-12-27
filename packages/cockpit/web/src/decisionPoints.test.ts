import assert from 'node:assert/strict';
import { test } from 'node:test';
import { announcements, cardsOf, isSentBack, placed, planAnswers, planDecision, refsOf, type CardPoint, type DecisionCards } from './decisionPoints.ts';

const point = (number: number, kind: CardPoint['kind']): CardPoint => ({ id: `p${number}`, path: `/w/${number}`, root: '/w', number, title: `Task ${number}`, agent: `a${number}`, kind, text: 'Keep it?', choices: ['Yes', 'No'], since: 1, critical: '', opinion: '' });

test("omac's line names the points that wait, with or without the user's words around it", () => {
  assert.deepEqual(refsOf('hello\n\n[omac] Waiting on the user: #12 plan, #14 question, a task report. Read the decisions page of the omac-companion skill.'), [
    { number: 12, kind: 'plan' }, { number: 14, kind: 'question' }, { number: null, kind: 'report' },
  ]);
  assert.deepEqual(refsOf('#12 plan, said the user'), []);
});

test('a point waits on the latest card naming it; an older card says it was decided, by whom, or settled elsewhere', () => {
  const messages = [
    { id: 'a', text: 'hi', time: 100 },
    { id: 'b', text: '[omac] Waiting on the user: #12 plan, #14 question', time: 200 },
    { id: 'c', text: 'ok', time: 300 },
    { id: 'd', text: '[omac] Waiting on the user: #14 question', time: 400 },
  ];
  const said = announcements(messages);
  const cards: DecisionCards = { points: [point(14, 'question')], decided: [{ id: 1, point: 'p12', number: 12, kind: 'plan', decision: 'approve', choice: '', quote: '', by: 'user', at: 250, reason: 'plan approved' }] };
  assert.deepEqual(cardsOf(said[0], said, cards).map((card) => [card.ref.number, card.state]), [[12, 'decided'], [14, 'gone']]);
  assert.deepEqual(cardsOf(said[1], said, cards).map((card) => [card.ref.number, card.state]), [[14, 'waiting']]);
  const hidden = placed(messages, [['a'], ['c']], said);
  assert.deepEqual([...hidden].map(([entry, list]) => [entry, list.map((one) => one.id)]), [[0, ['b']], [1, ['d']]]);
});

test("a plan's correction leads its card and goes as changed; without one, Approve leads and Refuse says what to change if told (#1993)", () => {
  assert.deepEqual(planAnswers('Add a test.'), ['send_back', 'approve', 'refuse']);
  assert.deepEqual([planAnswers(''), planAnswers('  '), planAnswers()], Array(3).fill(['approve', 'refuse']));
  assert.deepEqual(planDecision('send_back', 'Add a test.', ' Add two tests. '), { decision: 'refuse', text: 'Add two tests.' });
  assert.deepEqual(planDecision('refuse', 'Add a test.', 'Add a test.'), { decision: 'refuse' });
  assert.deepEqual(planDecision('refuse', '', 'Split it.'), { decision: 'refuse', text: 'Split it.' });
  assert.deepEqual(planDecision('refuse', undefined, '  '), { decision: 'refuse' });
  assert.deepEqual(planDecision('approve', '', 'Split it.'), { decision: 'approve' });
  assert.deepEqual([isSentBack('refuse', 'Split it.'), isSentBack('refuse'), isSentBack('approve', 'x'), isSentBack('deny', 'x')], [true, false, false, false]);
});
