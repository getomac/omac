import assert from 'node:assert/strict';
import test from 'node:test';
import { disturbs, notifySettingsOf, notifySettingsOfEnv, worthPushing, type Note } from './disturb.ts';

const NOW = 1_800_000_000;
const CARDS = notifySettingsOf('');

// Each source of the audit of 18/12 (#1900), the event it now sends, and whether it disturbs by default.
const SOURCES: [string, Note, boolean][] = [
  ["a task's plan, question, permission or blocked report (watch_attention_notify)", { event: 'point' }, true],
  ["the companion's proposal, important", { event: 'proposal', importance: 2, dueAt: null }, true],
  ["the companion's proposal, due within the day", { event: 'proposal', importance: 0, dueAt: NOW + 3600 }, true],
  ["the companion's proposal, minor", { event: 'proposal', importance: 1, dueAt: null }, false],
  ["omac's own card (signed out, sign-in expired, quota, environment, loop needs you, silent end)", { event: 'proposal' }, true],
  ['a card put off that comes back', { event: 'later' }, true],
  ["the companion's answer, a task finished, idle or in review", { event: 'done' }, false],
  ['a merge or a ship without a card', { event: 'ready' }, false],
  ['a blocked agent without a point', { event: 'blocked' }, false],
  ["the loop's recaps", { event: 'done' }, false],
  ["the cockpit's jobs", { event: 'job-done' }, false],
  ["a cockpit's job that failed", { event: 'job-failed' }, false],
  ['a red CI', { event: 'ci' }, false],
  ['an important message of the inbox', { event: 'inbox' }, false],
  ['a watch alert', { event: 'ready' }, false],
  ['a watch alert that asks', { event: 'blocked' }, false],
];

test('by default only a card of To do disturbs: each source of the audit', () => {
  for (const [source, note, expected] of SOURCES) assert.equal(disturbs(note, CARDS, NOW), expected, source);
});

test('turned off, the former way: every event, a card read as its former event', () => {
  const all = notifySettingsOf('OMAC_NOTIFY_CARDS_ONLY=0');
  for (const [source, note] of SOURCES) {
    const minor = note.event === 'proposal' && note.importance !== undefined && !worthPushing(note.importance ?? 1, note.dueAt ?? null, NOW);
    assert.equal(disturbs(note, all, NOW), !minor, source);
  }
  const chosen = notifySettingsOf('OMAC_NOTIFY_CARDS_ONLY=0\nOMAC_NOTIFY_EVENTS="done blocked"');
  assert.deepEqual(['point', 'proposal', 'later', 'done', 'ci'].map((event) => disturbs({ event }, chosen, NOW)), [true, false, false, true, false]);
  assert.equal(disturbs({ event: 'ci', os: true }, chosen, NOW), true, 'the OS told every event, the choice was the phone\'s');
  assert.equal(disturbs({ event: 'ci', os: true }, CARDS, NOW), false);
  const human = notifySettingsOf("OMAC_NOTIFY_CARDS_ONLY='0'\nOMAC_NOTIFY_HUMAN=1 # what needs me");
  assert.deepEqual(['point', 'proposal', 'later', 'done', 'job-failed', 'ci'].map((event) => disturbs({ event }, human, NOW)), [true, true, true, false, true, false]);
});

test('the settings are what config.sh or the environment set last, cards only when unset', () => {
  assert.equal(notifySettingsOf('# OMAC_NOTIFY_CARDS_ONLY=0').cardsOnly, true);
  assert.equal(notifySettingsOf('OMAC_NOTIFY_CARDS_ONLY=0\nOMAC_NOTIFY_CARDS_ONLY=1').cardsOnly, true);
  assert.equal(notifySettingsOfEnv({ OMAC_NOTIFY_CARDS_ONLY: '0' }).cardsOnly, false);
  assert.equal(notifySettingsOfEnv({}).cardsOnly, true);
});
