import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { answerProposal, getProposal, propose } from './agentProposals.ts';
import { Refused, feedMarks, getMark, markCard, outOfFeed, wakeDue, wokenNotices } from './feed.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const NOW = new Date('2026-12-01T15:00:00Z').getTime() / 1000;
const TONIGHT = new Date('2026-12-01T17:00:00Z').getTime() / 1000;

test('a card put off leaves the feed and comes back at its hour, told once', () => {
  const db = memory();
  markCard(db, 'proposal:12', { later: TONIGHT, title: 'Reply to the client', source: 'gmail' }, NOW);
  assert.equal(outOfFeed(getMark(db, 'proposal:12'), NOW), true, 'out of the feed now');
  assert.equal(outOfFeed(getMark(db, 'proposal:12'), TONIGHT - 1), true, 'still out a second before');
  assert.deepEqual(wakeDue(db, TONIGHT - 1), [], 'nothing wakes before its hour');

  const woken = wakeDue(db, TONIGHT + 30);
  assert.deepEqual(woken.map((mark) => [mark.key, mark.title, mark.wokenAt]), [['proposal:12', 'Reply to the client', TONIGHT + 30]]);
  assert.equal(outOfFeed(getMark(db, 'proposal:12'), TONIGHT + 30), false, 'back in the feed');
  assert.deepEqual(wokenNotices(woken, 'Back in To do'), [['notify', '--phone', 'later', 'Reply to the client', 'Back in To do', 'todo|proposal:12']],
    'told through omac notify, where the rule of what disturbs the user decides (#1900)');
  assert.deepEqual(wakeDue(db, TONIGHT + 90), [], 'told once');

  assert.throws(() => markCard(db, 'proposal:12', { later: NOW - 60 }, NOW), Refused, 'a time past is refused');
  markCard(db, 'proposal:12', { later: TONIGHT + 3600 }, NOW);
  markCard(db, 'proposal:12', { later: null }, NOW + 10);
  assert.equal(outOfFeed(getMark(db, 'proposal:12'), NOW + 10), false, 'brought back by hand');
});

test('a refusal and a thumbs down stay recorded for the learning', async () => {
  const db = memory();
  const id = propose(db, { kind: 'external', fields: { action: 'send the mail', target: 'Gmail', content: 'Hello' }, why: 'The client waits', root: '/agence' }, NOW);
  await answerProposal(db, id, { decision: 'refuse' }, NOW + 5);
  markCard(db, `proposal:${id}`, { vote: 'down', title: 'The client waits', source: 'gmail' }, NOW + 6);
  markCard(db, 'point:/w/1:question', { dismiss: true, vote: 'down' }, NOW + 7);
  assert.equal(getProposal(db, id)!.state, 'refused');
  assert.deepEqual(feedMarks(db).map((mark) => [mark.key, mark.vote, mark.dismissedAt != null]), [['point:/w/1:question', 'down', true], [`proposal:${id}`, 'down', false]]);
  assert.equal(outOfFeed(getMark(db, 'point:/w/1:question'), NOW + 3600 * 24 * 30), true, 'set aside for good');
  assert.deepEqual(wakeDue(db, NOW + 3600 * 24 * 30), [], 'a card set aside never wakes');
  markCard(db, `proposal:${id}`, { vote: '' }, NOW + 8);
  assert.equal(getMark(db, `proposal:${id}`)!.vote, '', 'a vote taken back');
  assert.throws(() => markCard(db, 'no key', { vote: 'up' }, NOW), Refused);
});
