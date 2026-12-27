import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeCalls, took, capped, elapsed, groupLabel, groupSeconds, isLate, isOpen, pretty, toolSeconds, toolStatus, waitsOnUser } from './toolCard.ts';
import type { Message } from './types.ts';

const tool = (fields: Partial<Message>): Message => ({ role: 'tool', text: 'Bash', detail: 'npm test', time: 100, ...fields });

test('a call is running only while the agent works, else cut short; a result ends it, a failure wins', () => {
  assert.equal(toolStatus(tool({}), true), 'running');
  assert.equal(toolStatus(tool({}), false), 'stopped');
  assert.equal(toolStatus(tool({ status: 'ok', ended: 110 }), true), 'ok');
  assert.equal(toolStatus(tool({ ended: 110 }), false), 'ok');
  assert.equal(toolStatus(tool({ status: 'failed', failed: true, ended: 110 }), false), 'failed');
  assert.equal(toolStatus(tool({ failed: true }), true), 'failed');
});

test('the duration is the time the call took, or has taken so far, and nothing for a cut one', () => {
  assert.equal(toolSeconds(tool({ ended: 172 }), 'ok', 999), 72);
  assert.equal(toolSeconds(tool({}), 'running', 130), 30);
  assert.equal(toolSeconds(tool({}), 'stopped', 130), null);
  assert.equal(toolSeconds(tool({ time: undefined }), 'running', 130), null);
  assert.equal(toolSeconds(tool({ status: 'ok' }), 'ok', 130), null);
});

test('durations read as seconds, minutes and seconds, hours', () => {
  assert.deepEqual([4, 59.6, 72, 540, 3900].map(elapsed), ['4 s', '1 min 00', '1 min 12', '9 min 00', '1 h 05']);
});

test('a test command running past the timeout is late; another command or a finished one is not', () => {
  assert.equal(isLate(tool({}), 'running', 121, 120), true);
  assert.equal(isLate(tool({}), 'running', 120, 120), false);
  assert.equal(isLate(tool({ detail: 'sleep 500' }), 'running', 500, 120), false);
  assert.equal(isLate(tool({ ended: 400 }), 'ok', 300, 120), false);
  assert.equal(isLate(tool({ detail: 'tests/run.sh loop' }), 'running', 200, 120), true);
});

test('a card opens by itself when it should (a failed call, a group at work), unless the reader folded it by hand', () => {
  assert.equal(isOpen(true, false, false), true);
  assert.equal(isOpen(true, false, true), false);
  assert.equal(isOpen(false, false, false), false);
  assert.equal(isOpen(false, true, false), true);
});

test('JSON is indented, other text is left as it is', () => {
  assert.equal(pretty('{"a":1}'), '{\n  "a": 1\n}');
  assert.equal(pretty('{not json'), '{not json');
  assert.equal(pretty('plain'), 'plain');
});

test('a long text shows its first lines and counts the rest', () => {
  const text = Array.from({ length: 30 }, (_, at) => `l${at}`).join('\n');
  assert.deepEqual(capped(text, 12).hidden, 18);
  assert.equal(capped(text, 12).shown.split('\n').length, 12);
  assert.deepEqual(capped('a\nb', 12), { shown: 'a\nb', hidden: 0 });
});

test('a group says it is working, then its count and the time it took', () => {
  const done = [tool({ time: 100, ended: 110, status: 'ok' }), tool({ time: 120, ended: 172, status: 'failed', failed: true })];
  assert.deepEqual(groupLabel(done, false), { working: false, count: 2, failed: 1, seconds: 72 });
  assert.deepEqual(groupLabel([...done, tool({ time: 180 })], true), { working: true, count: 3, failed: 1, seconds: null });
  assert.equal(groupLabel([tool({ time: 100 })], false).seconds, null);
});

test('a group counts its seconds up while a call runs, then keeps the time from its first call to its last end', () => {
  const done = [tool({ time: 100, ended: 110, status: 'ok' }), tool({ time: 120, ended: 172, status: 'ok' })];
  assert.equal(groupSeconds([...done, tool({ time: 180 })], true, 220), 120);
  assert.equal(groupSeconds(done, false, 999), 72);
  assert.equal(groupSeconds([tool({ time: undefined })], true, 999), null);
  assert.equal(groupSeconds([tool({ time: 100 })], false, 999), null);
});

const plan = (fields: Partial<Message>) => tool({ text: 'ExitPlanMode', detail: '', ...fields });

test('a plan or a question waits on the user: no duration, answered, refused or still waiting', () => {
  assert.equal(waitsOnUser(plan({})), true);
  assert.equal(waitsOnUser(tool({ text: 'AskUserQuestion' })), true);
  assert.equal(waitsOnUser(tool({})), false);
  assert.equal(toolSeconds(plan({ ended: 3700 }), 'ok', 9999), null);
  assert.equal(toolSeconds(plan({ ended: 3700 }), 'failed', 9999), null);
  assert.equal(toolSeconds(plan({}), 'running', 3700), null);
});

test('a group leaves out the time it waited on the user, unless another call was working meanwhile', () => {
  const read = tool({ time: 100, ended: 110, status: 'ok' });
  const answered = plan({ time: 120, ended: 3720, status: 'ok' });
  const build = tool({ time: 3725, ended: 3740, status: 'ok' });
  assert.equal(groupSeconds([read, answered, build], false, 9999), 40);
  assert.equal(groupLabel([read, answered, build], false).seconds, 40);
  assert.equal(groupSeconds([read, plan({ time: 120 })], true, 3720), 20, 'frozen while the plan waits');
  assert.equal(groupSeconds([answered], false, 9999), null, 'nothing but a wait');
  assert.equal(groupSeconds([plan({ time: 120 })], true, 3720), null);
  assert.equal(groupSeconds([answered, tool({ time: 120, ended: 150, status: 'ok' })], false, 9999), 30, 'a command beside the plan');
});

test('the calls and the journal make one list: a command once with its exit code, the one under way first, then the newest', () => {
  const ran = (id: number, command: string, at: number, exitCode = 0) => ({ id, command, at, exitCode, failed: exitCode !== 0, durationMs: 10, output: 'out' });
  const tool = (id: string, text: string, detail: string, time: number, ended?: number, status: 'ok' | 'failed' = 'ok'): Message => ({ id, role: 'tool', text, detail, time, ...(ended ? { ended, status } : {}) });
  const tools = [
    tool('a', 'Bash', 'npm test', 100, 110),
    tool('b', 'Read', 'web/App.tsx', 120, 121),
    tool('c', 'Bash', 'npm test', 5000, 5010, 'failed'),
    tool('d', 'Bash', 'node build.ts --with a very long …', 5020),
  ];
  const calls = mergeCalls(tools, [ran(3, 'npm  test', 5010, 1), ran(2, 'git status', 200), ran(1, 'npm test', 110)], true);
  assert.deepEqual(calls.map((call) => [call.key, call.ran?.id ?? null, call.status]), [
    ['tool:d', null, 'running'], ['tool:c', 3, 'failed'], ['ran:2', 2, 'ok'], ['tool:b', null, 'ok'], ['tool:a', 1, 'ok'],
  ]);
  assert.deepEqual(mergeCalls([tool('d', 'Bash', 'sleep 9', 5020)], [ran(9, 'sleep 9', 4950)], true).map((call) => call.key), ['tool:d', 'ran:9'], 'one under way is not the one that ran before');
  assert.deepEqual(mergeCalls([tool('f', 'Bash', 'npm test', 0, 5), tool('g', 'Bash', 'npm test', 50, 55)].map((one, at) => (at ? one : { ...one, status: 'failed' as const })), [ran(1, 'npm test', 5, 1)], false).map((call) => [call.key, call.status]), [['tool:g', 'ok'], ['tool:f', 'failed']], 'the run that passed after is not the one that failed');
  assert.equal(mergeCalls([tool('e', 'Bash', 'node build.ts --w…', 10, 12)], [ran(4, 'node build.ts --with x', 12)], false).length, 1, 'a cut command is still the same');
});

test('a command says its time in tenths under ten seconds', () => {
  assert.deepEqual([took(0.4, 'fr'), took(8, 'fr'), took(124, 'fr')], ['0,4 s', '8 s', '2 min 04']);
});
