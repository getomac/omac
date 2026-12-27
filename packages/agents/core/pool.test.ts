import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountId, next, options, parsePool, pick, pickAll, resolveAll, resolvePool } from './pool.ts';

const env = { home: '/h', defaults: { claude: '/h/.claude' } };
const GLOBAL = 'claude:~/.claude-perso\nclaude:~/.claude-pro\nclaude:~/.claude-team\n!claude:';
const entries = parsePool(GLOBAL, env);
const ids = entries.map((entry) => entry.id);
const win = (percent: number, resetsAt = new Date(5000 * 1000).toISOString()) => [{ label: 'Session (5-hour)', percent, resetsAt }];
const base = { entries, ready: ids, stop: 95, now: 1000 };

test('the pool is parsed into accounts ids like omac usage keeps them', () => {
  assert.deepEqual(ids, ['claude-perso', 'claude-pro', 'claude-team', 'claude']);
  assert.equal(accountId('claude', ''), 'claude');
  assert.equal(accountId('claude', '/h/.claude-team'), 'claude-team');
  assert.equal(entries[3].active, false);
  assert.equal(parsePool('claude:~/.claude', env)[0].dir, '');
});

test('a task starts on the first entry under the stop level', () => {
  const records = [{ id: ids[0], limits: win(0.97) }, { id: ids[1], limits: win(0.4) }];
  assert.equal(pick({ ...base, records }).entry?.id, ids[1]);
  assert.equal(pick({ ...base, records: [] }).entry?.id, ids[0]);
});

test('a window already reset does not count, and a signed-out account is skipped', () => {
  const records = [{ id: ids[0], limits: win(0.99, new Date(500 * 1000).toISOString()) }];
  assert.equal(pick({ ...base, records }).entry?.id, ids[0]);
  assert.equal(pick({ ...base, records: [], ready: ids.slice(1) }).entry?.id, ids[1]);
});

test('an exhausted pool says when the first account frees', () => {
  const records = ids.slice(0, 3).map((id, i) => ({ id, limits: win(1, new Date((3000 + i * 1000) * 1000).toISOString()) }));
  const answer = pick({ ...base, records });
  assert.equal(answer.state, 'exhausted');
  assert.equal(answer.resetAt, 3000);
});

test('a running task moves on only when its account is out, to the next available one', () => {
  const records = [{ id: ids[0], limits: win(0.96) }, { id: ids[1], limits: win(0.2) }];
  assert.equal(next({ ...base, records, current: ids[1], limited: false }).state, 'stay');
  const moved = next({ ...base, records, current: ids[0], limited: false });
  assert.equal(moved.state, 'switch');
  assert.equal(moved.entry?.id, ids[1]);
  assert.deepEqual(moved.reason, { kind: 'window', label: 'Session (5-hour)', percent: 96 });
});

test('a limit read on the screen switches even when usage reads under the stop level', () => {
  const answer = next({ ...base, records: [], current: ids[0], limited: true });
  assert.equal(answer.entry?.id, ids[1]);
  assert.equal(answer.reason?.kind, 'limit');
});

test('without an available entry the task stays and the reset is known', () => {
  const records = ids.slice(0, 3).map((id) => ({ id, limits: win(0.99) }));
  const answer = next({ ...base, records, current: ids[2], limited: true });
  assert.equal(answer.state, 'none');
});

test('an account with any window at the stop level is never a destination: no back and forth (#1584)', () => {
  const pair = parsePool('claude:\nclaude:~/.claude-perso', env);
  const weekly = [{ label: 'Weekly (7-day)', percent: 0.95, resetsAt: new Date(9000 * 1000).toISOString() }, { label: 'Session (5-hour)', percent: 0.1, resetsAt: new Date(5000 * 1000).toISOString() }];
  const records = [{ id: 'claude', limits: weekly }, { id: 'claude-perso', limits: win(0.96) }];
  const answer = next({ entries: pair, ready: ['claude', 'claude-perso'], stop: 95, now: 1000, records, current: 'claude-perso', limited: false });
  assert.equal(answer.state, 'none');
  assert.equal(answer.entry, null);
});

test('a project that declares its Claude account keeps it alone, never moved by the global pool', () => {
  const resolved = resolvePool({ project: '', global: GLOBAL, claudeDir: '/h/.claude-pro' }, env);
  assert.deepEqual(resolved.map((entry) => entry.id), [ids[1]]);
  assert.equal(resolvePool({ project: '', global: '', claudeDir: '/h/.claude-pro' }, env).length, 1);
  assert.equal(resolvePool({ project: '', global: GLOBAL, claudeDir: '' }, env).length, 4);
  assert.equal(resolvePool({ project: 'claude:~/.claude-team', global: GLOBAL, claudeDir: '/h/.claude-pro' }, env)[0].id, 'claude-team');
  assert.deepEqual(resolvePool({ project: '', global: '', claudeDir: '' }, env), []);
});

test('an orchestrator counts the entries of its agent only', () => {
  const records = ids.slice(0, 3).map((id) => ({ id, limits: win(0.99) }));
  assert.equal(pick({ ...base, records, agent: 'claude' }).state, 'exhausted');
  assert.equal(pick({ ...base, records: [], agent: 'claude' }).entry?.id, ids[0]);
  const hot = [{ id: ids[0], limits: win(0.99) }];
  assert.equal(next({ ...base, records: hot, current: ids[0], limited: false, agent: 'claude' }).entry?.id, ids[1]);
  const all = ids.slice(0, 3).map((id) => ({ id, limits: win(0.99) }));
  assert.equal(next({ ...base, records: all, current: ids[0], limited: false, agent: 'claude' }).state, 'none');
});

test('the account menu says why an entry cannot be chosen', () => {
  const records = [{ id: ids[1], limits: win(0.97) }];
  const menu = options({ ...base, records, ready: ids.filter((id) => id !== 'claude-team'), current: ids[0] });
  assert.deepEqual(menu.map((option) => [option.id, option.current, option.state]), [
    ['claude-perso', true, 'ok'], ['claude-pro', false, 'window'], ['claude-team', false, 'signed-out'], ['claude', false, 'off'],
  ]);
  assert.deepEqual([menu[1].label, menu[1].percent], ['Session (5-hour)', 97]);
  assert.deepEqual(options({ ...base, records, current: ids[0], agent: 'claude' }).map((option) => option.id), ids);
});

test('an account that cannot start a session is never a destination, and the answer says why (#1605)', () => {
  const out = { id: ids[0], limits: win(0.99) };
  const unsigned = next({ ...base, ready: [ids[0], ids[2]], records: [out], current: ids[0], limited: false });
  assert.equal(unsigned.entry?.id, ids[2]);
  const refused = next({ ...base, ready: ids, records: [out, { id: ids[1], signinRefused: true }, { id: ids[2], signinRefused: true }], current: ids[0], limited: false });
  assert.equal(refused.state, 'none');
  assert.equal(refused.entry, null);
  assert.deepEqual(refused.excluded, [{ id: ids[1], reason: 'refused' }, { id: ids[2], reason: 'refused' }]);
  const alone = next({ ...base, ready: [ids[0]], records: [out], current: ids[0], limited: true });
  assert.equal(alone.state, 'none');
  assert.deepEqual(alone.excluded, [{ id: ids[1], reason: 'signed-out' }, { id: ids[2], reason: 'signed-out' }]);
  const started = pick({ ...base, records: [{ id: ids[0], signinRefused: true }] });
  assert.equal(started.entry?.id, ids[1]);
  const pair = parsePool('claude:\nclaude:~/.claude-pro', env);
  const fresh = pick({ entries: pair, ready: ['claude', 'claude-pro'], stop: 95, now: 1000, records: [{ id: 'claude', signinRefused: true }] });
  assert.equal(fresh.entry?.id, 'claude', 'the default account may run on CLAUDE_CODE_OAUTH_TOKEN: only its readiness counts');
  assert.equal(options({ ...base, records: [{ id: ids[1], signinRefused: true }], current: ids[0] })[1].state, 'signed-out');
});

test('the pools of every project are resolved and picked in one pass, as one by one (#1655)', () => {
  const projects = [
    { root: '/p/shop', project: '', claudeDir: '' },
    { root: '/p/perso', project: '', claudeDir: '/h/.claude-pro' },
    { root: '/p/team', project: 'claude:~/.claude-team', claudeDir: '' },
  ];
  const pools = resolveAll({ projects, global: GLOBAL }, env);
  for (const project of projects) assert.deepEqual(pools[project.root], resolvePool({ ...project, global: GLOBAL }, env));
  assert.deepEqual(resolveAll({ projects, global: '' }, env)['/p/shop'], []);
  const records = [{ id: 'claude-pro', limits: win(0.99) }, { id: 'claude-team', limits: win(0.99, new Date(7000 * 1000).toISOString()) }];
  const answers = pickAll({ pools, records, ready: ids, stop: 95, now: 1000 });
  assert.deepEqual(answers['/p/shop'], { state: 'ok', resetAt: null });
  assert.deepEqual(answers['/p/perso'], { state: 'exhausted', resetAt: 5000 });
  assert.deepEqual(answers['/p/team'], { state: 'exhausted', resetAt: 7000 });
  assert.equal(pickAll({ pools: { '/p/none': [] }, records, ready: ids, stop: 95, now: 1000 })['/p/none'], undefined, 'no pool, no answer: the own agent of the project counts');
});
