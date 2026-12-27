import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Row } from '@omac/base/state.ts';
import type { Lookup } from './launched.ts';
import type { CompanionThread, ForkNow } from './companionThreads.ts';
import { launchesIn, mainOf, mergeThreads, threadExchanges, type Fork, type ThreadExchange } from './threadView.ts';

const ROOT = '/w/shop';
const task = (issue: number): Row => ({ root: ROOT, path: `/w/shop-wt/${issue}`, issue: String(issue), title: `Task ${issue}`, project: 'shop', agent: `a${issue}`, agent_status: 'working', stage: 'working', pr: '-', ci: '-', mergeable: '-', report: '-', held: '-', merged_at: '-', waits_on_you: '' });
const lookup: Lookup = {
  root: ROOT, task: (root, issue) => (root === ROOT ? task(issue) : null), proposal: () => null, watch: () => null, recap: () => null, companion: () => null, summary: () => '',
};
const thread = (id: string, created: number): CompanionThread => ({ id, root: ROOT, path: ROOT, title: id, tmux: `shop-t${id}`, session: '', transcript: '', state: 'live', created_at: created, last_at: created, rest_at: null, ended_at: null, rest_text: '', name: '', head: '', suggestion: '', suggested_at: 0 });
const say = (id: string, role: string, text: string, time: number) => ({ id, role, text, time });
const start = (id: string, issue: number, time: number) => ({ id, role: 'tool', text: 'mcp__omac__start', time, status: 'ok', args: JSON.stringify({ root: ROOT, number: issue }) });

const WORKS: ForkNow = { status: 'working', since: 0, activity: 'tool' };

// The main conversation: what was said before, then a notice on nothing a thread launched. Thread A forked at 150 (its
// transcript copies the main conversation's first message), thread B at 200.
const MAIN = [say('m1', 'user', 'hello', 100), say('m2', 'agent', 'hi', 101), say('n1', 'omac', 'What moved: #77 merged', 300), say('m3', 'agent', 'noted', 301)];
const A: Fork = { thread: thread('a', 150), messages: [say('m1', 'user', 'hello', 100), say('ua', 'user', 'Fix the footer', 160), start('sa', 12, 165), say('aa', 'agent', 'Started #12', 170), say('na2', 'omac', 'What moved: #12 plan', 310), say('ab', 'agent', 'The plan of #12 waits for you', 320)] };
const B: Fork = { thread: thread('b', 200), messages: [say('ub', 'user', 'Write the newsletter', 210), start('sb', 12, 215), say('bb', 'agent', 'Done', 400)] };

test("the threads' forks read as one conversation after the main one, by time, the main conversation's copy left out", () => {
  assert.deepEqual(mergeThreads(MAIN, [A, B]).map((message) => message.id), ['m1', 'm2', 'ua', 'sa', 'aa', 'ub', 'sb', 'n1', 'm3', 'na2', 'ab', 'bb']);
  assert.equal(mergeThreads(MAIN, []), MAIN, 'no fork: the main conversation as it is');
  assert.deepEqual(mainOf(mergeThreads(MAIN, [A, B]), [A, B]).map((message) => message.id), ['m1', 'm2', 'n1', 'm3']);
});

test("each fork is one thread: its spans in the merged conversation, a notice it got and the turn on it kept in it, its fork's state", () => {
  const merged = mergeThreads(MAIN, [A, B]);
  const exchanges = threadExchanges(MAIN, [A, B], merged, lookup, (one) => (one.id === 'b' ? WORKS : null));
  const a = exchanges.ua as ThreadExchange;
  const b = exchanges.ub as ThreadExchange;
  assert.deepEqual(a.spans, [['ua', 'aa'], ['na2', 'ab']]);
  assert.deepEqual([a.thread, a.fork, a.working, a.items.map((item) => item.key), a.replies, a.line], ['a', 'live', false, [`task:${ROOT}#12`], 2, 'The plan of #12 waits for you']);
  assert.deepEqual([b.spans, b.working, b.state], [[['ub', 'sb'], ['bb', 'bb']], true, 'live']);
  assert.deepEqual(Object.keys(exchanges).sort(), ['m1', 'ua', 'ub'], 'the main conversation keeps its own threads; its notice stays out of the forks');
  const named: Fork = { ...A, thread: { ...A.thread, name: 'Pied de page' } };
  assert.deepEqual([(threadExchanges(MAIN, [named], merged, lookup, () => null).ua as ThreadExchange).name, 'name' in a], ['Pied de page', false], 'the name you gave it (#2034)');
  const resting: Fork = { ...A, thread: { ...A.thread, state: 'closed', tmux: '' } };
  assert.equal((threadExchanges(MAIN, [resting], merged, lookup, () => null).ua as ThreadExchange).fork, 'closed');
  assert.equal((threadExchanges(MAIN, [resting], merged, lookup, () => null, new Set(['a'])).ua as ThreadExchange).fork, 'opening', 'a message waits: it opens again');
  const shown = (state: 'live' | 'closing' | 'resting', busy: boolean, queued: string[] = [], apart = true) => {
    const one = threadExchanges(MAIN, [{ ...A, thread: { ...A.thread, state } }], merged, lookup, () => (busy ? WORKS : null), new Set(queued), apart).ua as ThreadExchange;
    return [one.fork, one.closable];
  };
  assert.deepEqual([shown('live', true), shown('live', true, [], false)], [['live', true], ['live', false]], 'closed by hand only while threads run apart (#1977)');
  assert.deepEqual([shown('closing', true), shown('closing', false), shown('resting', false, ['a'])], [['closing', false], ['resting', false], ['resting', true]], 'one that rests by itself can be closed too (#1986)');
});

test('a thread gives the reply suggested in it, none while it works', () => {
  const given = (doing: ForkNow | null) => (threadExchanges(MAIN, [B], mergeThreads(MAIN, [B]), lookup, () => doing, new Set(), true, [], [], null, () => ({ text: 'Send it', at: 401 })).ub as ThreadExchange).suggestion;
  assert.deepEqual([given(null), given(WORKS)], ['Send it', undefined]);
});

test('each message of a fork says its thread, the main conversation\'s none (#1992)', () => {
  assert.deepEqual(mergeThreads(MAIN, [A, B]).filter((message) => message.thread).map((message) => [message.id, message.thread]), [['ua', 'a'], ['sa', 'a'], ['aa', 'a'], ['ub', 'b'], ['sb', 'b'], ['na2', 'a'], ['ab', 'a'], ['bb', 'b']]);
});

test('a thread at work shows it, with what waits on you there, until its turn ends (#1992)', () => {
  const talk = (id: string, created: number): Fork => ({ thread: thread(id, created), messages: [say(`u${id}`, 'user', `Ask ${id}`, created + 1), say(`a${id}`, 'agent', 'On it', created + 2)] });
  const [one, other] = [talk('c', 500), talk('d', 600)];
  const carded: Fork = { ...one, messages: [...one.messages, { id: 'pc', role: 'tool', text: 'mcp__omac__propose', time: 503, status: 'ok', args: '{}', result: 'proposal 7: a card waits' }] };
  const card = { ...lookup, proposal: () => ({ id: 7, kind: 'mail', state: 'pending', root: ROOT, why: 'A mail', fields: {}, created: 503 }) } as unknown as Lookup;
  const shows = (forks: Fork[], doing: Record<string, ForkNow>, queued: string[] = []) => {
    const found = threadExchanges(MAIN, forks, mergeThreads(MAIN, forks), card, (its) => doing[its.id] ?? null, new Set(queued));
    return forks.map((fork) => found[`u${fork.thread.id}`] as ThreadExchange).map((exchange) => [exchange.working, ...exchange.shows]);
  };
  const [done, blocked, background]: ForkNow[] = [{ status: 'done', since: 0 }, { status: 'blocked', since: 0 }, { status: 'working', since: 0, activity: 'waiting' }];
  assert.deepEqual(shows([one, other], { c: WORKS, d: WORKS }), [[true, 'live'], [true, 'live']], 'two at work');
  assert.deepEqual(shows([one, other], { c: WORKS, d: done }), [[true, 'live'], [false, 'answered']]);
  assert.deepEqual(shows([carded], { c: WORKS }), [[true, 'live', 'waits']], 'at work, a card waiting');
  assert.deepEqual(shows([carded], { c: done }), [[false, 'waits']], 'its turn over');
  assert.deepEqual(shows([one], { c: background }), [[false, 'answered']], 'only its work in the background is left');
  assert.deepEqual(shows([one], { c: blocked }, ['c']), [[false, 'answered']], 'it asks you something');
  const closed = (state: CompanionThread['state']): Fork => ({ ...one, thread: { ...one.thread, state, tmux: '' } });
  assert.deepEqual([...shows([closed('opening')], {}, ['c']), ...shows([closed('closed')], {}, ['c'])], [[true, 'opening'], [true, 'opening']], 'its fork starts for your message');
  assert.deepEqual(shows([closed('closed')], {}), [[false, 'rested']]);
});

test('a thread closed by hand is out of the list, unless something in it waits on you (#1986)', () => {
  const merged = mergeThreads(MAIN, [A, B]);
  const archived = (messages: Fork['messages'], { ended = 330 as number | null, queued = [] as string[], waits = '' } = {}) => {
    const fork: Fork = { thread: { ...A.thread, state: 'closed', ended_at: ended }, messages };
    return (threadExchanges(MAIN, [fork], merged, { ...lookup, task: (_, issue) => ({ ...task(issue), waits_on_you: waits }) }, () => null, new Set(queued)).ua as ThreadExchange).archived;
  };
  assert.deepEqual([archived(A.messages), archived(A.messages, { ended: null })], [true, false], 'at rest by itself, it stays');
  assert.deepEqual([archived(A.messages, { queued: ['a'] }), archived(A.messages, { waits: '1' })], [true, false], 'a notice held for it brings nothing back');
  const failed = [...A.messages, { id: 'fa', role: 'tool', text: 'Agent', time: 321, ended: 325, status: 'failed', spawn: 'call-1', detail: 'Audit', result: 'crashed' }];
  assert.deepEqual([archived(failed), archived([...failed, say('uc', 'user', 'Leave it', 328)])], [false, true], 'a failure waits until you answer');
});

test('a thread of the main conversation is closed by hand too, and is back for what comes in it since', () => {
  const said = [say('m1', 'user', 'hello', 100), say('m2', 'agent', 'hi', 101), say('u2', 'user', 'Fix the footer', 110), start('s2', 12, 111), say('a2', 'agent', 'Started #12', 112)];
  const stands = (messages: typeof said, { closed = {} as Record<string, number>, busy = false, row = {} as Row } = {}) => {
    const look = { ...lookup, task: (_: string, issue: number) => ({ ...task(issue), ...row }) };
    const found = threadExchanges(messages, [], messages, look, () => null, new Set(), false, [], [], { closed: new Map(Object.entries(closed)), busy }) as Record<string, ThreadExchange>;
    return ['m1', 'u2'].map((id) => [found[id].closable, found[id].archived]);
  };
  const [open, held, away] = [[true, false], [false, false], [false, true]];
  const over = { agent_status: 'done', stage: 'done', pr: '9', merged_at: '1' };
  assert.deepEqual(stands(said), [open, held], 'its task at work');
  assert.deepEqual(stands(said, { row: over }), [open, open], 'no fork needed');
  assert.deepEqual(stands(said, { row: over, busy: true }), [open, held], 'the one the companion answers now');
  assert.deepEqual(stands(said, { row: over, closed: { m1: 120, u2: 120 } }), [away, away]);
  assert.deepEqual(stands(said, { row: { waits_on_you: '1' }, closed: { u2: 120 } }), [open, held], 'it waits on you');
  const notice = [...said, say('n2', 'omac', 'What moved: #12 merged', 130)];
  assert.deepEqual(stands(notice, { row: over, closed: { u2: 120 } })[1], away, 'a notice alone brings nothing back');
  assert.deepEqual(stands([...notice, say('a3', 'agent', 'The footer is live', 131)], { row: over, closed: { u2: 120 } })[1], open, 'the companion says something new');
  assert.deepEqual(stands([...said, say('u3', 'user', '> hello\n\nAnd now?', 130)], { row: over, closed: { m1: 120 } })[0], open, 'you write in it');
  const failed = [...said, { id: 'f1', role: 'tool', text: 'Agent', time: 113, ended: 115, status: 'failed', spawn: 'call-1', detail: 'Audit', result: 'crashed' }];
  assert.deepEqual([stands(failed, { row: over })[1], stands(failed, { row: over, closed: { u2: 120 } })[1]], [open, away], 'a failure you saw does not hold it');
  assert.equal('closable' in threadExchanges(said, [], said, lookup, () => null).m1, false, "a task's own chat has none");
});

const KEY = `${ROOT}#12`;
const given = (thread: string, key = KEY, at = 500) => ({ task: key, title: 'Task 12', thread, at });
const drives = (forks: Fork[], choice: ReturnType<typeof given>[], look = lookup) => {
  const found = threadExchanges(MAIN, forks, mergeThreads(MAIN, forks), look, () => null, new Set(), true, choice);
  return Object.fromEntries(forks.map((fork) => [fork.thread.id, Object.values(found).find((one) => (one as ThreadExchange).thread === fork.thread.id) as ThreadExchange]));
};

test('a task given to a thread by hand is held by it alone, whatever launched it; taken out, by none (#2040)', () => {
  const C: Fork = { thread: thread('c', 220), messages: [say('uc', 'user', 'Colours', 230), say('ac', 'agent', 'Noted', 231)] };
  const held = (choice: ReturnType<typeof given>[]) => Object.fromEntries(Object.entries(drives([A, B, C], choice)).map(([id, one]) => [id, one.items.map((item) => item.task)]));
  assert.deepEqual(held([given('c')]), { a: [], b: [], c: [KEY] }, 'the choice over what was launched');
  assert.deepEqual(held([given('')]), { a: [], b: [], c: [] }, 'taken out, it stays out');
  const { a, c } = drives([A, B, C], [given('c')]);
  assert.deepEqual([a.state, a.agents.length, a.passed?.map((agent) => agent.from)], ['answered', 0, ['sa']], 'its card stays where it was launched, out of the state of its thread');
  assert.deepEqual([c.state, c.items[0].open, c.items[0].from, c.passed], ['live', { path: '/w/shop-wt/12' }, undefined, undefined]);
  const again: Lookup = { ...lookup, task: (root, issue) => ({ ...lookup.task(root, issue)!, path: '/w/shop-wt/12-again' }) };
  assert.deepEqual(drives([A, C], [given('c')], again).c.items[0].open, { path: '/w/shop-wt/12-again' }, 'started again, the same issue keeps its pilot');
  const free: Lookup = { ...lookup, at: (path) => ({ ...task(0), path, issue: '-', title: 'A font' }) };
  assert.deepEqual(drives([C], [given('c', '/w/shop-wt/free')], free).c.items.map((item) => [item.label, item.open.path]), [['A font', '/w/shop-wt/free']], 'a free session by its folder');
  const main = [...MAIN, say('m4', 'user', 'Start it', 330), start('sm', 12, 331)];
  const before = threadExchanges(main, [C], mergeThreads(main, [C]), lookup, () => null, new Set(), true, []);
  const after = threadExchanges(main, [C], mergeThreads(main, [C]), lookup, () => null, new Set(), true, [given('c')]);
  assert.deepEqual([before.m4.items.length, before.m4.state, after.m4.items.length, after.m4.agents.length], [1, 'live', 0, 0], 'a thread of the main conversation loses it too');
});

test('a task is in the thread it was launched in alone, whoever starts it again or watches it, even once its launch is no longer read (#2073)', () => {
  const watching: Lookup = { ...lookup, watch: (id) => ({ id, root: ROOT, targetKind: 'issue', target: '13', event: 'pr', action: 'wake', state: 'active', label: '' }) as unknown as ReturnType<Lookup['watch']> };
  const C: Fork = { thread: thread('c', 220), messages: [say('uc', 'user', 'Colours', 230), { ...start('wc', 13, 231), text: 'mcp__omac__watch', result: 'watching: 3. #13: pr' }] };
  const D: Fork = { thread: thread('d', 80), messages: [say('ud', 'user', 'Fonts', 85), say('ad', 'agent', 'On it', 90)] };
  const held = (forks: Fork[], launches: Parameters<typeof threadExchanges>[8], choice: ReturnType<typeof given>[] = [], main = MAIN) => {
    const found = threadExchanges(main, forks, mergeThreads(main, forks), watching, () => null, new Set(), true, choice, launches);
    return Object.fromEntries(Object.entries(found).map(([id, one]) => [(one as ThreadExchange).thread ?? id, one.items.filter((item) => item.kind === 'task').map((item) => item.task)]));
  };
  assert.deepEqual(held([A, B], []), { m1: [], a: [KEY], b: [] }, 'the first to launch it, not the last');
  assert.deepEqual(held([B, A], []), { m1: [], b: [], a: [KEY] }, 'whatever the order of the threads');
  const launch = (thread: string, key: string) => ({ task: key, thread, at: 86 });
  assert.deepEqual(held([D, C], [launch('d', `${ROOT}#13`)]), { m1: [], d: [`${ROOT}#13`], c: [] }, 'its launch out of what is read, watched in another');
  assert.deepEqual(held([A, B, D], [launch('d', KEY)]), { m1: [], a: [], b: [], d: [KEY] }, 'where it was launched, over what is read');
  assert.deepEqual(held([A, B, D], [launch('d', KEY)], [given('b')]), { m1: [], a: [], b: [KEY], d: [] }, 'your choice over it');
  const main = [...MAIN, say('m4', 'user', 'Start it', 330), start('sm', 12, 331), say('m5', 'user', 'Again', 340), start('sn', 12, 341)];
  assert.deepEqual(held([B], [launch('', KEY)], [], main), { m1: [], m4: [KEY], m5: [], b: [] }, 'the main conversation, in its first thread that says so');
  assert.deepEqual(held([B], [launch('', KEY)]), { m1: [], b: [] }, 'launched in the main conversation, no longer read there: in no thread');
  assert.deepEqual(launchesIn(main, [B, C], watching), [{ task: KEY, thread: '', at: 331 }, { task: KEY, thread: '', at: 341 }, { task: KEY, thread: 'b', at: 215 }]);
});

test('without a task given, nothing of the threads changes (#2040)', () => {
  const merged = mergeThreads(MAIN, [A, B]);
  const other = [given('b', `${ROOT}#77`)];
  const seen = (choice: ReturnType<typeof given>[]) => threadExchanges(MAIN, [A], merged, lookup, () => WORKS, new Set(), true, choice);
  assert.deepEqual(seen(other), seen([]));
  assert.ok(!('passed' in seen([]).ua));
});

test('a thread born of a task given opens on that line, before its fork wrote anything (#2040)', () => {
  const line = { id: 'given-7', role: 'note', text: 'Night tests', time: 600, opens: true };
  const born: Fork = { thread: { ...thread('n', 600), state: 'opening', title: 'Night tests' }, messages: [line] };
  const found = threadExchanges(MAIN, [born], mergeThreads(MAIN, [born]), lookup, () => null, new Set(['n']), true, [given('n')]);
  const one = found['given-7'] as ThreadExchange;
  assert.deepEqual([one.thread, one.title, one.fork, one.spans, one.items.length], ['n', 'Night tests', 'opening', [['given-7', 'given-7']], 1]);
  const spoke: Fork = { ...born, messages: [line, say('p', 'omac', 'The user gave #12', 610), say('r', 'agent', 'It runs its tests.', 620)] };
  const later = threadExchanges(MAIN, [spoke], mergeThreads(MAIN, [spoke]), lookup, () => null, new Set(), true, [given('n')])['given-7'];
  assert.deepEqual([later.spans, later.replies, later.line], [[['given-7', 'r']], 1, 'It runs its tests.'], 'the same thread once it answered');
});
