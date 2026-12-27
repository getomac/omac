import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountId, accountLabel, claudeAccountLabel, isClaudeAccount, poolPicks, poolSwitchable, type PoolOptions } from './claudeAccounts.ts';

test('the default and per-folder Claude records share the Claude tab, other agents do not', () => {
  assert.deepEqual(['claude', 'claude-perso', 'other', 'claudebar'].filter(isClaudeAccount), ['claude', 'claude-perso']);
});

test('an account of the pool is named for its tab: Claude, Claude perso', () => {
  assert.equal(claudeAccountLabel('claude'), 'Claude');
  assert.equal(claudeAccountLabel('claude-perso'), 'Claude perso');
});

test('an agent shows the pool account it runs on, else its own agent, else nothing', () => {
  assert.equal(accountLabel('claude', 'claude-perso'), 'Claude perso');
  assert.equal(accountLabel('claude', '-'), 'Claude');
  assert.equal(accountLabel('codex', '-'), 'Codex');
  assert.equal(accountLabel('shop-7', 'codex-team'), 'Codex team');
  assert.equal(accountLabel('-', '-'), '');
  assert.equal(accountLabel('omac-free-mission-2-you-are', '-'), 'Claude', 'the agent column names its session, never shown as its account (#1464)');
  assert.equal(accountId('omac-1464', '-'), 'claude');
  assert.equal(accountId('omac-1464', 'claude-perso'), 'claude-perso');
});

const entry = (id: string, state: PoolOptions['entries'][number]['state'] = 'ok', current = false) => ({ id, agent: id.split('-')[0], current, state, label: 'Session (5-hour)', percent: 97 });
const pool = (entries: PoolOptions['entries'], part: Partial<PoolOptions> = {}): PoolOptions => ({ orchestrator: false, working: false, current: 'claude-perso', entries, ...part });

test('the account menu opens only with another account in the pool', () => {
  assert.equal(poolSwitchable(null), false);
  assert.equal(poolSwitchable(pool([entry('claude-perso', 'ok', true)])), false);
  assert.equal(poolSwitchable(pool([entry('claude-perso', 'ok', true), entry('claude')])), true);
});

test('the account menu greys the current account, the ones at their limit, signed out or off, and all of them while the agent works', () => {
  const entries = [entry('claude-perso', 'ok', true), entry('claude'), entry('claude-pro', 'window'), entry('claude-old', 'signed-out'), entry('claude-team', 'off')];
  const picks = poolPicks(pool(entries));
  assert.deepEqual(picks.map((pick) => [pick.value, pick.disabled]), [['claude-perso', true], ['claude', false], ['claude-pro', true], ['claude-old', true], ['claude-team', true]]);
  assert.equal(picks[2].hint, 'pool.menu_window');
  assert.deepEqual(poolPicks(pool(entries, { working: true })).filter((pick) => !pick.disabled), []);
  assert.equal(poolPicks(pool(entries, { working: true }))[1].hint, 'pool.menu_working');
});

test('an account outside the pool is still shown, ticked, and an orchestrator says it restarts', () => {
  const picks = poolPicks(pool([entry('claude'), entry('claude-pro')], { current: 'claude-work', orchestrator: true }));
  assert.deepEqual(picks.map((pick) => pick.value), ['claude-work', 'claude', 'claude-pro']);
  assert.ok(picks.every((pick) => pick.group === 'pool.menu_fresh'));
});
