import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WAIT_KINDS, agentWorking, chatWorking, taskState } from './taskState.ts';
import { waitingCount } from './waiting.ts';
import type { Task } from './types.ts';

// The rule is the Core's (packages/code/core/taskLook.ts, tested there on one table): a task here carries its look, and
// taskState only reads it and composes it with what the browser knows (a live status, a move).
const task = (fields: Record<string, string> = {}) =>
  ({ path: '/w/shop/1', project: 'shop', root: '/w/shop', stage: 'toi', agent: 'shop-1', agent_status: 'done', since: '', asks: '', bot: 'available', lane: 'running', ...fields }) as Task;

const waiting = (kind: string, fields: Record<string, string> = {}) => task({ waits_on_you: '1', wait_kind: kind, lane: 'waiting', bot: 'waiting', ...fields });

test('every kind the Core says a task waits on is said in its own words, in the lane, the pill and the count alike', () => {
  const tones: Record<string, string> = { conflict: 'bad', ci: 'bad', changes: 'bad', merge: 'good', ship: 'good' };
  for (const kind of WAIT_KINDS) {
    const state = taskState(waiting(kind));
    assert.equal(state.waitsOnYou, true, kind);
    assert.equal(state.lane, 'waiting', kind);
    assert.equal(state.kind, kind);
    assert.equal(state.text, `wait.${kind}`);
    assert.equal(state.tone, tones[kind] ?? 'warn', kind);
    assert.equal(state.bot, 'waiting');
  }
  assert.equal(waitingCount(WAIT_KINDS.map((kind, at) => waiting(kind, { path: `/w/${at}` })), []), WAIT_KINDS.length);
});

test('a task the Core says does not wait on you is not waiting, whatever its stage', () => {
  const state = taskState(task({ stage: 'merge', pr: '7', ci: 'pass' }));
  assert.equal(state.waitsOnYou, false);
  assert.equal(state.lane, 'running');
  assert.equal(taskState(task({ companion: '1', lane: '', stage: 'toi' })).lane, undefined);
});

test('the live stream that says blocked before the row puts it in front of you at once, title and lane alike', () => {
  const row = task({ stage: 'working', agent_status: 'working', since: '100', bot: 'working', working: '1' });
  assert.equal(taskState(row).waitsOnYou, false);
  const state = taskState(row, { live: { value: 'blocked', at: 200 } });
  assert.equal(state.waitsOnYou, true);
  assert.equal(state.lane, 'waiting');
  assert.equal(state.kind, 'blocked');
  assert.equal(state.tone, 'warn');
  assert.equal(state.task.since, '200');
  const plan = taskState(waiting('plan', { agent_status: 'done' }), { live: { value: 'blocked', at: 200 } });
  assert.equal(plan.kind, 'plan', 'the pass knows what it waits on: the live status keeps it');
});

test('a live working takes the screen question back, a blocked read on the screen is kept over it', () => {
  const asked = waiting('question', { source: 'screen', asks: 'Which colour?' });
  const state = taskState(asked, { live: { value: 'working', at: 300 } });
  assert.equal(state.waitsOnYou, false);
  assert.equal(state.bot, 'working');
  assert.equal(state.lane, 'running');
  const blocked = { ...asked, agent_status: 'blocked' };
  assert.equal(taskState(blocked, { live: { value: 'working', at: 300 } }).waitsOnYou, true);
});

test('a live ended turn leaves work before the next pass', () => {
  const row = task({ stage: 'working', agent_status: 'working', bot: 'working', working: '1' });
  assert.equal(taskState(row, { live: { value: 'done', at: 400 } }).bot, 'available');
});

test('an optimistic move changes the lane and the pill together', () => {
  const ready = waiting('merge', { stage: 'merge', pr: '7', ci: 'pass' });
  const moves = { [ready.path]: { to: 'merging', from: 'merge', at: 0, job: 'j1' } };
  const state = taskState(ready, { moves });
  assert.equal(state.stage, 'merging');
  assert.equal(state.lane, 'running');
  assert.equal(state.waitsOnYou, false);
  assert.equal(state.tone, 'accent');
  assert.equal(waitingCount([ready], [], { moves }), 0);
});

test("a companion's face is the Core's bot", () => {
  for (const bot of ['waiting', 'working', 'available', 'paused']) assert.equal(taskState(task({ companion: '1', lane: '', bot })).bot, bot);
});

test("a chat's « Working » follows its agent's live status: gone once its turn ended, before the next pass (#1699)", () => {
  const streamed = task({ agent_status: 'working', working: '1', stream: 'auto claude-opus-5-5' });
  assert.equal(chatWorking(streamed, { value: 'done', at: 2 }), false, 'the turn ended, the state still says working');
  assert.equal(chatWorking({ ...streamed, working: '' }, { value: 'working', at: 1 }), true, 'a streamed agent works as soon as its status says so');
  assert.equal(chatWorking(task({ agent_status: 'working' }), { value: 'working', at: 1 }), false, 'without a stream, the state says when it starts');
  assert.equal(chatWorking(streamed, null), true, 'no live status yet: the state says');
});

test('a companion is at work as soon as one of its threads is, its main conversation at rest (#1992)', () => {
  const companion = task({ path: '/w/a', companion: '1', agent_status: 'done', working: '', threads_working: '1' });
  assert.equal(agentWorking(companion, {}), true);
  assert.equal(agentWorking(companion, { '/w/a': { value: 'done', at: 1 } }), true);
  assert.equal(agentWorking({ ...companion, threads_working: '' }, {}), false);
});
