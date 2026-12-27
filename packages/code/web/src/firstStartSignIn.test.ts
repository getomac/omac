import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signInCause } from './firstStartSignIn.ts';

const shown = { state: 'running' as const, url: '', code: '', prompt: true, error: '', output: '' };

test('a failed Claude sign-in says its real cause, never the code when none was pasted', () => {
  assert.equal(signInCause({ ...shown, state: 'timeout', output: 'timed out' }, false), 'timeout');
  assert.equal(signInCause({ ...shown, state: 'timeout', output: 'timed out' }, true), 'timeout');
  assert.equal(signInCause({ ...shown, state: 'failed', output: 'OAuth error: Invalid code' }, true), 'code');
  assert.equal(signInCause({ ...shown, state: 'failed', output: 'the sign-in did not complete' }, false), 'claude');
  assert.equal(signInCause({ ...shown, state: 'failed', output: 'the sign-in did not complete' }, true), 'claude', 'pasted, but Claude ended without a word on the code');
  assert.equal(signInCause(null, false), 'open', 'no sign-in could start');
});

test('a code Claude refuses while it still waits is said on the spot', () => {
  assert.equal(signInCause({ ...shown, error: 'OAuth error: Invalid code' }, true), 'code');
  assert.equal(signInCause(shown, true), '');
  assert.equal(signInCause(shown, false), '');
});
