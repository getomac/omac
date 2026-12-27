import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameBlock, frontEnvironment, frontState, SLOW_MS } from './frontState.ts';

const url = 'http://vps.example.ts.net:28004/';
const base = { url, view: { kind: 'launch' } as const, launched: 0, job: null, probe: null, here: true, secure: false, now: 1_000_000 };

test('a stopped front offers its launch; launched, it starts until localhost answers, then until its URL does', () => {
  assert.deepEqual(frontState(base), { kind: 'launch' });
  const launched = { ...base, launched: base.now };
  const typed = { state: 'done', started: base.now / 1000 };
  assert.deepEqual(frontState({ ...launched, job: { state: 'running', started: base.now / 1000 } }), { kind: 'starting', step: 'start', reason: '', slow: false });
  assert.deepEqual(frontState({ ...launched, job: typed }), { kind: 'starting', step: 'start', reason: '', slow: false });
  assert.deepEqual(frontState({ ...launched, job: typed, probe: { local: true, reachable: false, frameable: false } }), { kind: 'starting', step: 'url', reason: '', slow: false });
  // The state sees the front run on localhost before the tailnet serves it: still the URL being made.
  assert.deepEqual(frontState({ ...launched, view: { kind: 'link' }, job: typed, probe: { local: true, reachable: false, frameable: false } }), { kind: 'starting', step: 'url', reason: '', slow: false });
  assert.equal((frontState({ ...launched, now: base.now + SLOW_MS + 1 }) as { slow: boolean }).slow, true);
});

test('the front answering at its URL is enough, before the state sees it run', () => {
  const answered = frontState({ ...base, launched: base.now, job: { state: 'done', started: base.now / 1000 }, probe: { local: true, reachable: true, frameable: true } });
  assert.deepEqual(answered, { kind: 'live', block: '' });
  assert.deepEqual(frontState({ ...base, probe: { reachable: true, frameable: true } }), { kind: 'live', block: '' });
  assert.deepEqual(frontState({ ...base, view: { kind: 'link' } }), { kind: 'live', block: '' });
});

test('a launch that failed says why; an old failure does not', () => {
  const job = { state: 'failed', started: base.now / 1000, reason: 'No tmux session' };
  assert.deepEqual(frontState({ ...base, launched: base.now, job }), { kind: 'error', reason: 'No tmux session', retry: 'launch' });
  assert.deepEqual(frontState({ ...base, job }), { kind: 'launch' });
  assert.deepEqual(frontState({ ...base, view: { kind: 'error', reason: 'docker' } }), { kind: 'error', reason: 'docker', retry: 'stack' });
});

test('a front that cannot be framed here says why', () => {
  assert.equal(frameBlock('http://localhost:3000/', { here: false, secure: false, probe: null }), 'remote');
  assert.equal(frameBlock('http://localhost:3000/', { here: true, secure: true, probe: null }), '');
  assert.equal(frameBlock(url, { here: true, secure: true, probe: null }), 'insecure');
  assert.equal(frameBlock(url, { here: true, secure: false, probe: { reachable: true, frameable: false } }), 'refused');
  assert.equal(frameBlock(url, { here: true, secure: false, probe: { reachable: false, frameable: false } }), '');
});

test('a worker\'s front up without an address says why it is not published, until it is or the state sees it (#1290)', () => {
  const unpublished = { kind: 'unpublished', reason: 'Tailscale is not installed' } as const;
  assert.deepEqual(frontState({ ...base, url: '', view: unpublished }), { kind: 'unpublished', reason: 'Tailscale is not installed' });
  assert.deepEqual(frontState({ ...base, url: '', view: unpublished, launched: base.now }).kind, 'starting');
});

test('a launch that takes too long says what blocks it, from the first hop that does not answer (#1808)', () => {
  const launched = { ...base, launched: base.now, job: { state: 'done', started: base.now / 1000 } };
  const probe = { local: true, reachable: false, frameable: false, why: 'tailscale: port 13130 is not served' };
  assert.deepEqual(frontState({ ...launched, probe, now: base.now + SLOW_MS + 1 }), { kind: 'starting', step: 'url', reason: '', slow: true, why: probe.why });
  assert.deepEqual(frontState({ ...launched, probe }), { kind: 'starting', step: 'url', reason: '', slow: false }, 'not while it is still starting');
  assert.deepEqual(frontState({ ...base, view: { kind: 'undeclared' } }), { kind: 'undeclared' });
});

test('the task\'s front is launched again by restart-front on its path, the last launch of its own front being its job (#1810)', () => {
  const task = { path: '/w/shop-32', project: 'shop', stage: 'code', root: '/r/shop', issue: '32' } as Parameters<typeof frontEnvironment>[0];
  const sent: [string, string[]][] = [];
  const job = (verb: string, started: number, key = '/w/shop-32') => ({ id: `${verb}${started}`, key, kind: 'act', verb, state: 'running', short: '', started });
  const environment = frontEnvironment(task, [job('restart-front', 1), job('stack-hold', 2), job('restart-front', 3, '/w/other'), job('test', 4)], (verb, args) => sent.push([verb, args]));
  assert.equal(environment.job?.id, 'stack-hold2');
  environment.onLaunch();
  environment.onRetry();
  assert.deepEqual(sent, [['restart-front', ['/w/shop-32']], ['stack-hold', ['/w/shop-32', 'retry']]]);
});
