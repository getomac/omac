import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entriesOf } from './entries.ts';
import { type LiveWork, STEPS_SHOWN, type Step, type StepGroup, StepKeys, bareCommand, heldThinking, shownSteps, stepGroups } from './steps.ts';
import type { Message, Now } from './types.ts';

const you: Message = { id: 'u', role: 'user', text: 'Go', time: 100 };
const says = (id: string, text: string, time: number): Message => ({ id, role: 'agent', text, time });
const call = (id: string, tool: string, detail: string, time: number, ended?: number, more: Partial<Message> = {}): Message => ({ id, role: 'tool', text: tool, detail, time, ...(ended === undefined ? {} : { ended, status: 'ok' as const }), ...more });
const now = (kind: string, since: number, more: Partial<Now> = {}): Now => ({ kind, since, age: 0, at: 0, ...more });
const card = (tool: Message) => !!tool.artifact || !!tool.spawn;
const read = (messages: Message[], work: Partial<LiveWork> | null = null, tailKey = '') => stepGroups(entriesOf(messages), work && { now: null, messages, streaming: false, ...work }, card, tailKey);
const words = (steps: Step[]) => steps.map((step) => `${step.verb}${step.target ? ` ${step.target}` : ''} ${step.state}`);
const all = (found: ReturnType<typeof read>): StepGroup[] => [...[...found.byEntry.values()].flat(), ...(found.tail ? [found.tail] : [])];

const TURN = [
  you, says('a', 'I look.', 101),
  call('t1', 'Read', '/shop/Home.tsx', 104, 105, { thought: 103 }), call('t2', 'Grep', 'openTab', 106, 107),
  says('b', 'I fix it.', 108), call('t3', 'Edit', '/shop/Home.tsx', 109, 110), call('t4', 'Bash', 'cd /shop && npm test', 110, 113),
  says('c', 'Done.', 115),
];

test('what the agent says closes a group of steps; the next work opens another under it', () => {
  const found = read(TURN);
  assert.deepEqual([...found.byEntry.keys()], [1, 2]);
  const [first, second] = all(found);
  assert.deepEqual(words(first.steps), ['think done', 'read Home.tsx done', 'search openTab done']);
  assert.deepEqual([first.count, first.seconds, first.open], [3, 6, false], 'from what it said to the last result');
  assert.deepEqual(first.steps.map((step) => step.seconds), [2, 1, 1]);
  assert.deepEqual(words(second.steps), ['edit Home.tsx done', 'test done']);
});

test('a turn followed live ends on the groups a reload reads, each step keeping its rank and its group its key', () => {
  const reloaded = read(TURN);
  const seen = new Map<string, string>();
  const live = (upTo: number, work: Partial<LiveWork>) => all(read(TURN.slice(0, upTo), work)).map((group) => {
    seen.set(group.key, words(group.steps).join());
    return `${group.key} ${group.open ? 'open' : 'folded'}: ${words(group.steps).join(', ')}`;
  });
  assert.deepEqual(live(2, { now: now('thinking', 102) }), ['a:0 open: think passing']);
  assert.deepEqual(live(2, { now: now('tool', 103.5, { tool: 'Read', detail: '' }), thoughtFrom: 102 }), ['a:0 open: think done, read running'], 'the call before the transcript has it');
  const pending = [...TURN.slice(0, 2), { ...TURN[2], ended: null, status: undefined }];
  assert.deepEqual(all(read(pending, { now: now('tool', 104.2, { tool: 'Read', detail: '/shop/Home.tsx' }), thoughtFrom: 102 })).map((group) => words(group.steps)), [['think done', 'read Home.tsx running']], 'the same call, once');
  assert.deepEqual(live(3, { now: now('tool', 104.2, { tool: 'Read', detail: '/shop/Home.tsx' }) }), ['a:0 open: think done, read Home.tsx done, think passing'], 'over, though its activity stays');
  assert.deepEqual(live(4, { streaming: true, now: now('text', 107.5, { text: 'I fix' }) }), ['a:0 folded: think done, read Home.tsx done, search openTab done']);
  assert.deepEqual(live(8, {}).length, 2, 'its last words said, nothing goes on until its activity says so');
  assert.deepEqual([...seen].slice(-2), all(reloaded).map((group) => [group.key, words(group.steps).join()]));
});

test('the first step comes under your message, and stays its group once a call is read', () => {
  assert.equal(read([you], {}).tail?.key, 'u:0');
  assert.equal(read([you, call('t', 'Read', 'a.ts', 102)], {}).byEntry.get(1)?.[0].key, 'u:0');
  assert.equal(read([you], {}, 'pending-1').tail?.key, 'pending-1:0', 'under the message just sent');
  assert.equal(read([you]).tail, null, 'at rest, none');
});

test('calls running together each keep their line, and hold their group open whatever comes after', () => {
  const found = read([you, call('t1', 'Bash', 'npm run build', 101), call('t2', 'Bash', 'npm test', 101), call('t3', 'Bash', 'git status', 101, 102)], {});
  assert.deepEqual(words(all(found)[0].steps), ['run npm run build running', 'test running', 'run git status done']);
  const passed = read([you, call('t1', 'Agent', 'Review', 101, undefined, { spawn: 'x' }), call('t2', 'Read', 'a.ts', 102, 103)], {});
  assert.deepEqual(all(passed).map((group) => [group.key, group.open]), [['u:0', true], ['u:1', true]]);
});

test('a card closes its group, several calls that leave one in a row together', () => {
  const found = read([you, call('t1', 'Read', 'a.ts', 101, 102), call('t2', 'Agent', 'One', 102, 103, { spawn: '1' }), call('t3', 'Agent', 'Two', 102, 104, { spawn: '2' }), call('t4', 'Bash', 'ls', 105, 106)]);
  assert.deepEqual(all(found).map((group) => [group.key, group.tools.map((tool) => tool.id)]), [['u:0', ['t1', 't2', 't3']], ['u:1', ['t4']]]);
});

test('a call that failed is counted, one cut short has no time, a wait passes', () => {
  const messages = [you, call('t1', 'Bash', 'ls', 101, 103, { status: 'failed' }), call('t2', 'Bash', 'sleep 9', 104)];
  const [group] = all(read(messages));
  assert.deepEqual([words(group.steps), group.failed, group.steps[1].seconds, group.open], [['run ls failed', 'run sleep 9 stopped'], 1, null, false]);
  const [waiting] = all(read(messages.slice(0, 2), { now: now('waiting', 104) }));
  assert.deepEqual([words(waiting.steps), waiting.count], [['run ls failed', 'wait passing'], 1]);
});

test('the calls hidden, only the step under way shows', () => {
  const messages = [you, says('a', 'I look.', 101), call('t1', 'Read', 'a.ts', 102, 103), call('t2', 'Bash', 'npm test', 104)];
  const shown = stepGroups(entriesOf(messages.slice(0, 2)), { now: null, messages, streaming: false, hidden: true }, card);
  assert.deepEqual(words(all(shown).flatMap((group) => group.steps)), ['test running']);
});

test('a long work shows its last steps, those under way first, and counts the others', () => {
  const fifty = [you, ...Array.from({ length: 50 }, (_, at) => call(`t${at}`, 'Bash', `ls ${at}`, 101 + at, at === 3 ? undefined : 101.5 + at))];
  const [group] = all(read(fifty, {}));
  assert.equal(group.steps.length, 50);
  assert.deepEqual(shownSteps(group.steps), { shown: [3, 47, 48, 49], earlier: 46, running: 0 });
  assert.deepEqual(shownSteps(group.steps.slice(10, 13)), { shown: [0, 1, 2], earlier: 0, running: 0 });
  const busy = Array.from({ length: 6 }, (): Step => ({ ...group.steps[3], state: 'running' }));
  assert.deepEqual(shownSteps(busy), { shown: [2, 3, 4, 5], earlier: 6 - STEPS_SHOWN, running: 2 });
});

test('a command is said without the folder and the variables that set its scene', () => {
  assert.equal(bareCommand('cd "/a b" && FOO=1 env -u BAR git status'), 'git status');
  assert.equal(bareCommand('cd /only'), 'cd /only');
});

test('the group under way keeps its key as what stands above it is confirmed; one opened under new words has its own', () => {
  const keys = new StepKeys();
  const drawn = (found: ReturnType<typeof read>) => {
    const keyOf = keys.read(all(found));
    return all(found).map(keyOf);
  };
  const [first] = drawn(read([you], {}, 'pending-1'));
  const sent = { ...you, id: 'u2', time: 110 };
  assert.deepEqual(drawn(read([you, sent], {})), [first], 'your message read');
  const worked = [you, sent, call('t1', 'Read', 'a.ts', 111, 112)];
  assert.deepEqual(drawn(read(worked, {})), [first], 'its first call read');
  const [, second] = drawn(read(worked, { streaming: true, now: now('tool', 114, { tool: 'Bash', detail: 'ls', text: 'So' }) }));
  assert.notEqual(second, first);
  assert.deepEqual(drawn(read([...worked, says('s', 'So', 113.5)], { now: now('tool', 114, { tool: 'Bash', detail: 'ls' }) })), [first, second], 'the words above it read');
});

test('a thinking is remembered through the call after it, until the transcript holds that call', () => {
  const held = heldThinking(null, now('thinking', 102), [you]);
  assert.deepEqual(heldThinking(held, now('tool', 104, { tool: 'Read' }), [you]), { since: 102 });
  assert.equal(heldThinking(held, now('tool', 104, { tool: 'Read' }), [you, call('t', 'Read', 'a', 103.9)]), null);
  assert.equal(heldThinking(held, now('text', 104, { text: 'So' }), [you]), null);
});

test('under a message just sent, the agent thinks since you sent it, not since its last answer', () => {
  assert.equal(read([you, says('a', 'Done.', 105)], { asked: 300 }, 'pending-1').tail?.steps[0].since, 300);
});
