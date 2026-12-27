import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { actionBegan, actionEnded } from './timings.ts';
import { tempDir } from './tempdir.ts';
import { formatTrace, trace } from './trace.ts';
import { journalEvent, patchRow, syncTable, transition } from './store.ts';

const ENV = ['OMAC_ORIGIN', 'OMAC_EVENT', 'OMAC_SESSION_ID', 'OMAC_TURN_ID', 'OMAC_ACTION_ID', 'OMAC_RUN_ID'];

function withEnv<T>(values: Record<string, string>, run: () => T): T {
  const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
  for (const name of ENV) delete process.env[name];
  Object.assign(process.env, values);
  try {
    return run();
  } finally {
    for (const name of ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

const task = (fields: Record<string, string>) => ({ stage: 'working', project: 'shop', root: '/p/shop', path: '/w/a', pr: '12', pr_head: 'abc123', agent_status: 'working', ...fields });

test('a transition carries its source, build, session, turn, PR, head and run', () => {
  const db = openDatabase(':memory:');
  syncTable(db, 'tasks', [task({})], 100);
  withEnv({ OMAC_ORIGIN: 'cockpit', OMAC_SESSION_ID: 's-1', OMAC_TURN_ID: '3', OMAC_RUN_ID: '777', OMAC_ACTION_ID: 'act1' }, () => {
    transition(db, 'tasks', '/w/a', 'stage', 'toi', 'hook', 'act1', 200);
  });
  const row = db.prepare("SELECT * FROM transitions WHERE field = 'stage' AND after = 'toi'").get() as Record<string, string>;
  assert.deepEqual([row.source, row.session, row.turn, row.pr, row.head, row.run, row.task, row.action], ['cockpit', 's-1', '3', '/p/shop#12', 'abc123', '777', '/w/a', 'act1']);
  assert.equal(typeof row.build, 'string');
});

test('a return to you is explained by one trace: the agent event, the task, the session and the turn', () => {
  const db = openDatabase(':memory:');
  syncTable(db, 'tasks', [task({ session: 's-1', turn: '2' })], 100);
  withEnv({ OMAC_EVENT: 'stop', OMAC_ORIGIN: 'hook' }, () => {
    patchRow(db, 'tasks', '/w/a', { stage: 'toi', agent_status: 'done' }, 'lane', 150);
  });
  const events = trace(db, 's-1');
  const stage = events.find((event) => event.summary.startsWith('stage: working → toi'));
  assert.ok(stage, 'found from the session alone');
  assert.equal(stage.cause.event, 'stop');
  assert.equal(stage.cause.turn, '2');
  assert.equal(stage.cause.task, '/w/a');
});

test('a slow merge is explained from the PR: the action, its follow-up, the merged state', () => {
  const db = openDatabase(':memory:');
  const dir = tempDir('omac-trace-');
  syncTable(db, 'tasks', [task({})], 100);
  actionBegan(db, 'm1', 'merge', '/p/shop#12', 110);
  withEnv({ OMAC_ACTION_ID: 'm1', OMAC_ORIGIN: 'cockpit' }, () => {
    transition(db, 'tasks', '/w/a', 'stage', 'merged', 'merge', 'm1', 115);
  });
  actionEnded(db, dir, 'm1', 0, 116);
  db.prepare("INSERT INTO follows (id, job, verb, args, state, attempts, at, done_at) VALUES ('f1', 'm1', 'pull', '[]', 'done', 2, 117, 160)").run();
  journalEvent(db, 'flow', '/p/shop#12', 'deadline', null, 'reached', 'flow-timeout', 170, { pr: '/p/shop#12' });
  const events = trace(db, '/p/shop#12');
  assert.deepEqual(events.map((event) => event.kind), ['transition', 'action', 'transition', 'action', 'follow', 'transition']);
  assert.match(formatTrace(events), /pull done after 2 attempts/);
  assert.match(formatTrace(events), /flow-timeout/);
  assert.deepEqual(trace(db, 'm1').map((event) => event.at), events.map((event) => event.at));
});
