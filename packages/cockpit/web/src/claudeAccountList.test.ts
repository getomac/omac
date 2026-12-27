import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeAccountLines, moved, parsePool, poolText, workspacesOn } from './claudeAccountList.ts';

const POOL = parsePool('claude:\nclaude:~/.claude-pro\n!claude:~/.claude-perso');
const NOW = Date.parse('2026-12-10T12:00:00Z');

test('one line per account of the pool, in its order, its id the one usage and tokens use', () => {
  const lines = claudeAccountLines(POOL, [], [], [], NOW);
  assert.deepEqual(lines.map((line) => [line.at, line.id, line.entry.dir]), [[0, 'claude', ''], [1, 'claude-pro', '~/.claude-pro'], [2, 'claude-perso', '~/.claude-perso']]);
});

test('an account shows what is left of its session, its token, and its state', () => {
  const lines = claudeAccountLines(POOL, [
    { id: 'claude-pro', kept: true, created: '2026-12-08', expires: '2027-12-08', state: 'ok', signin: 'out', dir: '~/.claude-pro' },
  ], [
    { id: 'claude', limits: [{ label: 'Current session', percent: 3 }], limitsFetchedAt: NOW },
  ], [], NOW);
  assert.equal(lines[0].session, 97);
  assert.equal(lines[1].session, null);
  assert.equal(lines[1].token?.expires, '2027-12-08');
  assert.deepEqual(lines.map((line) => line.state), ['connected', 'signed-out', 'paused']);
});

test('a workspace on an account: the one it names, else every active account no workspace keeps', () => {
  const on = workspacesOn(POOL, [
    { name: 'Travail', settings: {} },
    { name: 'Perso', settings: { PROJECT_CLAUDE_CONFIG_DIR: '~/.claude-perso/' } },
  ]);
  assert.deepEqual(on, [['Travail'], ['Travail'], ['Perso']]);
});

test('a workspace with a pool of its own is on each account its pool lists', () => {
  const on = workspacesOn(POOL, [{ name: 'Client', settings: { PROJECT_AGENT_POOL: 'claude:~/.claude-pro\nclaude:~/.claude-perso' } }]);
  assert.deepEqual(on, [[], ['Client'], ['Client']]);
});

test('dragging an account moves its line and nothing else', () => {
  assert.deepEqual(moved(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(moved(['a', 'b', 'c'], 0, 5), ['a', 'b', 'c']);
});

test('the pool written back keeps its order and its paused lines', () => {
  assert.equal(poolText(moved(POOL, 2, 0)), '!claude:~/.claude-perso\nclaude:\nclaude:~/.claude-pro');
});
