import assert from 'node:assert/strict';
import test from 'node:test';
import { tokenExpires, tokenState, warnExpiring, workerPick } from './tokens.ts';

const DAY = 86_400;
const now = Date.parse('2026-11-20T12:00:00Z') / 1000;
const entry = (id: string, active = true) => ({ agent: 'claude', dir: id === 'claude' ? '' : `/home/me/.${id}`, id, active });
const hot = (id: string, percent: number) => ({ id, limits: [{ label: '5h', percent, resetsAt: '2026-11-20T15:00:00Z' }] });
const base = { entries: [entry('claude'), entry('claude-perso'), entry('claude-pro')], records: [], stop: 95, now };

test('a token typed on a day lasts a year; a month before its end it is expiring, then expired', () => {
  assert.equal(tokenExpires('2025-11-20'), Date.parse('2026-11-20T00:00:00Z') / 1000);
  assert.equal(tokenExpires('unknown'), null);
  assert.equal(tokenState('2026-01-10', now), 'ok');
  assert.equal(tokenState('2025-12-10', now), 'expiring');
  assert.equal(tokenState('2025-11-01', now), 'expired');
  assert.equal(tokenState('unknown', now), 'ok');
});

test('the account of a task on a worker is the pool pick among the accounts with a valid token (#1188)', () => {
  const tokens = [{ id: 'claude-perso', created: '2026-03-01' }, { id: 'claude-pro', created: '2026-03-01' }];
  assert.deepEqual(workerPick({ ...base, tokens }), { state: 'ok', id: 'claude-perso' }, 'claude has no token: skipped, in the pool order');
  assert.deepEqual(workerPick({ ...base, tokens, records: [hot('claude-perso', 0.97)] }), { state: 'ok', id: 'claude-pro' }, 'past OMAC_USAGE_STOP');
  assert.deepEqual(workerPick({ ...base, tokens, records: [hot('claude-perso', 0.9)] }), { state: 'ok', id: 'claude-perso' }, 'under the stop level');
  const expired = [{ id: 'claude-perso', created: '2025-10-01' }, { id: 'claude-pro', created: '2026-03-01' }];
  assert.deepEqual(workerPick({ ...base, tokens: expired }), { state: 'ok', id: 'claude-pro' }, 'an expired token leaves the choice');
  assert.deepEqual(workerPick({ ...base, entries: [entry('claude-perso', false), entry('claude-pro')], tokens }), { state: 'ok', id: 'claude-pro' }, 'an entry switched off');
});

test('no account for a worker: every account says why', () => {
  const none = workerPick({ ...base, tokens: [{ id: 'claude-perso', created: '2025-10-01' }, { id: 'claude-pro', created: '2026-03-01' }], records: [hot('claude-pro', 0.99)] });
  assert.equal(none.state, 'none');
  assert.match(none.state === 'none' ? none.reason : '', /claude: no setup-token.*claude-perso: its setup-token expired on 2026-10-01.*claude-pro: past OMAC_USAGE_STOP.*free again on 2026-11-20T15:00:00/);
  assert.deepEqual(workerPick({ ...base, entries: [], tokens: [] }), { state: 'none', reason: 'no Claude account in the pool of this project' });
});

test('a month before a token ends, the notify says so once; a new token is a new notice', () => {
  const said = new Map<string, string>();
  const notify = (title: string, body: string) => !said.has(title) && !!said.set(title, body);
  const tokens = [{ id: 'claude-perso', created: '2025-12-10' }, { id: 'claude-pro', created: '2026-06-01' }];
  assert.equal(warnExpiring(tokens, now, notify), 1);
  assert.equal(warnExpiring(tokens, now + DAY, notify), 0, 'once');
  assert.deepEqual([...said.keys()], ['The setup-token of claude-perso expires on 2026-12-10']);
  assert.equal(warnExpiring([{ id: 'claude-perso', created: '2025-12-11' }], now, notify), 1);
  assert.equal(warnExpiring([{ id: 'claude-perso', created: '2025-01-01' }], now, notify), 0, 'an expired token leaves the choice, with no notice');
});
