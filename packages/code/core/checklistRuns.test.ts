import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import type { Held } from '@omac/agents/held.ts';

const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-checklist-runs-'));
after(() => fs.rmSync(STATE, { recursive: true, force: true }));
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = STATE;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(STATE, 'token');
process.env.OMAC_SERVE_BIN = '/bin/false';
const { migrate } = await import('@omac/base/db.ts');
const { HELD_ATTEMPTS } = await import('@omac/agents/held.ts');
const { putArtifact } = await import('@omac/conversation/artifacts.ts');
const { addLine, getLine, handLine, lineLive, lineStarting, takeLine } = await import('./checklist.ts');
const { SETTLE_SECONDS, ABSENT_SECONDS, UNSEEN_SECONDS, companionFacts, cutStart, decide, lineAnswered, lineReported, sessionFacts, toCome } = await import('./checklistRuns.ts');

const ROOT = '/w/acme';
const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const none = { missingAt: null, waits: '', nudgedAt: null };
const line = { handedAt: 100, nudgedAt: null };
const row = (fields: Record<string, string>) => ({ agent: 'acme-free', agent_status: 'working', since: '110', held: '', waits_on_you: '', wait_kind: '', ...fields });
const held = (fields: Partial<Held>): Held => ({ id: 'm', path: ROOT, text: '', at: 100, state: 'delivered', attempts: 1, receipt: '', job: '', sent_at: 120, thread: '', ...fields });
const NO_CARD = { waits: '', answered: 0 };
const decided = (facts: ReturnType<typeof sessionFacts>, at: number, was = {}) => decide({ ...none, ...was }, facts, at);

test('an agent: an ended turn is never done; asked once, then the line comes back', () => {
  const facts = (fields: Record<string, string>, sent: Held | null = null, queued = false) => sessionFacts(line, row(fields), true, sent, queued);
  assert.deepEqual(decided(facts({}), 9999), { do: 'none' }, 'at work, in the background too');
  const ended = facts({ agent_status: 'done', since: '200' });
  assert.deepEqual(decided(ended, 200 + SETTLE_SECONDS - 1), { do: 'none' });
  assert.deepEqual(decided(ended, 200 + SETTLE_SECONDS), { do: 'nudge' });
  const asked = { nudgedAt: 230 };
  assert.deepEqual(decided(facts({ agent_status: 'done', since: '200' }, held({ sent_at: 231 })), 240, asked), { do: 'none' }, 'its turn on what omac asked has not come');
  assert.deepEqual(decided(facts({ agent_status: 'done', since: '231' }, held({ sent_at: 231.4 })), 999, asked), { do: 'back', back: 'silent', text: '' }, 'a turn shorter than a second');
  assert.deepEqual(decided(facts({ agent_status: 'done', since: '260' }, held({ sent_at: 231 })), 999, asked), { do: 'back', back: 'silent', text: '' });
  const lost = held({ state: 'failed', attempts: HELD_ATTEMPTS, sent_at: null });
  assert.deepEqual(decided(facts({ agent_status: 'done', since: '200' }, lost, toCome([lost])), 999, asked), { do: 'back', back: 'silent', text: '' }, 'what omac asked will never reach it');
  const retried = held({ state: 'failed', attempts: 1, sent_at: null });
  assert.deepEqual(decided(facts({ agent_status: 'done', since: '200' }, retried, toCome([retried])), 999, asked), { do: 'none' }, 'sent again soon');
  assert.deepEqual(decided(facts({ agent_status: 'done', since: '200' }, null, true), 999), { do: 'none' }, 'a message of yours waits for it');
  assert.deepEqual(decided(facts({ waits_on_you: '1', wait_kind: 'report', agent_status: 'done', since: '200' }), 999), { do: 'waits', waits: 'point' });
  assert.deepEqual(decided(facts({ waits_on_you: '1', wait_kind: 'idle', agent_status: 'done', since: '200' }), 999), { do: 'nudge' }, 'an ended turn to look at is no question');
});

test('an agent gone: only once it stays so, unless omac knows it never started', () => {
  const gone = sessionFacts(line, row({ agent: '' }), true, null, false);
  assert.deepEqual(decided(gone, 500), { do: 'missing' });
  assert.deepEqual(decided(gone, 500 + ABSENT_SECONDS - 1, { missingAt: 500 }), { do: 'none' });
  assert.deepEqual(decided(gone, 500 + ABSENT_SECONDS, { missingAt: 500 }), { do: 'back', back: 'stopped', text: '' });
  assert.deepEqual(decided(sessionFacts(line, row({}), true, null, false), 501, { missingAt: 500 }), { do: 'seen' });
  assert.deepEqual(decided(sessionFacts(line, undefined, false, null, false), 600, { missingAt: 500 }), { do: 'back', back: 'gone', text: '' });
  assert.deepEqual(decided(sessionFacts(line, undefined, true, null, false), 600, { missingAt: 500 }), { do: 'none' }, 'a new session is not seen at once');
  assert.deepEqual(decided(sessionFacts(line, row({ agent: '', held: 'start-stalled:signed out' }), true, null, false), 500), { do: 'back', back: 'start', text: 'signed out' });
  assert.deepEqual(decided(sessionFacts(line, row({ agent: '', held: 'starting' }), true, null, false), 500), { do: 'none' });
});

test('the companion: told or not, its card waits on you, and your answer to it starts its time again', () => {
  const facts = (sent: Held | null, talk: { status: string; since: number } | null, asks = NO_CARD, queued = false, at = 500) => companionFacts(line, sent, talk, queued, asks, at);
  assert.deepEqual(decided(facts(null, null), 500), { do: 'back', back: 'unsent', text: '' }, 'called off in its chat');
  assert.deepEqual(decided(facts(held({ state: 'failed', attempts: 3, receipt: 'too long' }), null), 500), { do: 'back', back: 'unsent', text: 'too long' });
  assert.deepEqual(decided(facts(held({ state: 'queued', sent_at: null }), { status: 'done', since: 50 }), 500), { do: 'none' });
  assert.deepEqual(decided(facts(held({}), { status: 'done', since: 90 }), 125), { do: 'none' }, 'the turn before it was told');
  const done = { status: 'done', since: 300 };
  assert.deepEqual(decided(facts(held({}), done), 500), { do: 'nudge' });
  assert.deepEqual(decided(facts(held({}), done, { waits: 'card:7', answered: 0 }), 500), { do: 'waits', waits: 'card:7' });
  assert.deepEqual(decided(facts(held({}), done, { waits: '', answered: 490 }), 500, { waits: '' }), { do: 'none' });
  assert.deepEqual(decided(facts(held({}), { status: 'blocked', since: 300 }), 500), { do: 'waits', waits: 'point' });
  assert.deepEqual(decided(facts(null, done, NO_CARD, false, 100 + 2 * 86400), 100 + 2 * 86400), { do: 'nudge' }, 'its message is kept a day once told');
});

test('done on the word of who has the line: an agent with its document, never one the line was taken from', () => {
  const db = opened();
  const { id } = addLine(db, { root: ROOT, title: 'Compare three carriers' }, 90);
  const report = (done: boolean, at: number) => lineReported(db, '/s/1', { done, text: 'Compared' }, at);
  assert.throws(() => report(true, 100), /no line of a checklist/);
  putArtifact(db, STATE, { root: ROOT, path: '/s/1', name: 'Older', kind: 'markdown', content: 'x' }, 95);
  lineLive(db, handLine(db, id, 'agent', 100), { session: '/s/1' }, 101);
  assert.throws(() => report(true, 102), /needs its document/);
  const { id: document } = putArtifact(db, STATE, { root: ROOT, path: '/s/1', name: 'Carriers', kind: 'markdown', content: 'x' }, 103);
  const done = report(true, 104);
  assert.deepEqual([done.state, done.artifact, done.result], ['done', document, 'Compared']);

  const other = addLine(db, { root: ROOT, title: 'Prepare Monday' }, 200).id;
  lineLive(db, handLine(db, other, 'agent', 200), { session: '/s/2' }, 201);
  takeLine(db, other, 202);
  assert.throws(() => lineReported(db, '/s/2', { done: false, text: 'x' }, 203), /took it back/);
  handLine(db, other, 'companion', 204);
  assert.throws(() => lineAnswered(db, '/w/other', other, { done: true, text: 'x' }, 205), /no line/);
  assert.throws(() => lineAnswered(db, ROOT, other, { done: true, text: 'x', artifact: 99 }, 205), /no artifact/);
  assert.equal(lineAnswered(db, ROOT, other, { done: false, text: 'No calendar access' }, 205).back, 'failed');
  assert.throws(() => lineAnswered(db, ROOT, other, { done: true, text: 'x' }, 206), /not with you/);
  assert.equal(getLine(db, other)!.state, 'todo');
});

test('a start cut by a stop of omac: the session it left is taken, none and the line comes back, never started again', async () => {
  const { db } = await import('@omac/base/state.ts');
  const starting = (title: string) => {
    const { id } = addLine(db(), { root: ROOT, title }, 90);
    return lineStarting(db(), handLine(db(), id, 'agent', 1000), 1001)!;
  };
  const session = (title: string, at: number) => ({ path: `/s/${title}-${at}`, root: ROOT, title, mode: 'free', started_at: new Date(at * 1000).toISOString() });
  const left = starting('Left');
  cutStart(left, [session('Left', 500), session('Other', 1002), session('Left', 1002)], 1010);
  assert.deepEqual([getLine(db(), left.id)!.step, getLine(db(), left.id)!.session], ['live', '/s/Left-1002'], 'not one of before');
  const lost = starting('Lost');
  cutStart(lost, [session('Lost', 500)], 1010);
  const waiting = getLine(db(), lost.id)!;
  assert.equal(waiting.step, 'starting');
  cutStart(waiting, [], 1010 + UNSEEN_SECONDS);
  assert.deepEqual([getLine(db(), lost.id)!.state, getLine(db(), lost.id)!.back], ['todo', 'cut']);
});
