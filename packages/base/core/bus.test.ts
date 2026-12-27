import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from './tempdir.ts';
const state = tempDir('omac-bus-');
process.env.OMAC_SERVE_BIN ??= '/bin/false';
process.env.OMAC_SERVE_STATE ??= state;
process.env.OMAC_SERVE_TOKEN_FILE ??= path.join(state, 'serve.token');
const { Bus, followsSnapshot } = await import('./bus.ts');
import type { Bus as BusClass, Message } from './bus.ts';

const heard = (bus: BusClass) => {
  const messages: Message[] = [];
  bus.subscribe((message) => messages.push(message), 'token');
  return messages;
};

const patches = (messages: Message[]) => messages.filter((message) => message.event === 'patch').map((message) => (message as { data: Record<string, unknown> }).data);

test('a domain that fails to read does not take the tasks patch with it, and is read again', async () => {
  let broken = true;
  const bus = new Bus({
    github: { stamp: () => '1', read: () => { if (broken) throw new Error('disk'); return ['pr']; } },
    tasks: { stamp: () => 'a', read: () => [{ stage: 'merge' }] },
  });
  const messages = heard(bus);
  const originalError = console.error;
  console.error = () => {};
  try {
    await bus.refresh();
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(patches(messages), [{ tasks: [{ stage: 'merge' }], revs: { tasks: 1 } }]);
  broken = false;
  await bus.refresh();
  assert.deepEqual(patches(messages).at(-1), { github: ['pr'], revs: { github: 1 } });
  await bus.refresh();
  assert.equal(patches(messages).length, 2, 'what was published is consumed once');
});

test('a follower or a listener that throws loses no patch, and the other followers still hear it', async () => {
  const bus = new Bus({ tasks: { stamp: () => 'a', read: () => ['x'] } });
  const followed: unknown[] = [];
  bus.follow('tasks', () => { throw new Error('follower'); });
  bus.follow('tasks', (rows) => followed.push(rows));
  bus.subscribe(() => { throw new Error('listener'); }, 'one');
  const messages = heard(bus);
  const originalError = console.error;
  console.error = () => {};
  try {
    await bus.refresh();
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(followed, [['x']]);
  assert.deepEqual(patches(messages), [{ tasks: ['x'], revs: { tasks: 1 } }]);
});

test('a snapshot carries a cursor and the revisions, and a stream sends only what follows it', async () => {
  let stamp = 'a';
  const bus = new Bus({ tasks: { stamp: () => stamp, read: () => [stamp] } });
  const messages = heard(bus);
  await bus.refresh();
  stamp = 'b';
  const snapshot = await bus.snapshot();
  assert.deepEqual(snapshot.tasks, ['b']);
  assert.deepEqual(snapshot.revs, { tasks: 2 });
  stamp = 'c';
  await bus.refresh();
  const sent = patches(messages);
  assert.equal(sent.length, 3);
  const queued = messages.filter((message) => message.event === 'patch');
  assert.deepEqual(queued.map((message) => followsSnapshot(message, snapshot.cursor, 0)), [false, false, true]);
  assert.equal(followsSnapshot({ event: 'jobs', data: { version: 4 } }, snapshot.cursor, 4), false);
  assert.equal(followsSnapshot({ event: 'jobs', data: { version: 5 } }, snapshot.cursor, 4), true);
  assert.equal(followsSnapshot({ event: 'view', data: {}, seq: 1 }, snapshot.cursor, 4), true);
});
