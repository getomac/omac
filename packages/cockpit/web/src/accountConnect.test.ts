import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountName, parseConnection } from './accountConnect.ts';

test('a running Claude sign-in: its link, and the code field it waits on', () => {
  const connection = parseConnection('state\trunning\nurl\thttps://claude.com/cai/oauth/authorize?code=true&state=S\nprompt\t1\n');
  assert.deepEqual(connection, { state: 'running', url: 'https://claude.com/cai/oauth/authorize?code=true&state=S', code: '', prompt: true, error: '', output: '' });
});

test('a link that is not https, or an unknown state, is not trusted', () => {
  assert.equal(parseConnection('state\trunning\nurl\tjavascript:alert(1)\n').url, '');
  assert.equal(parseConnection('state\trunning\nurl\thttps://a.test/x" onclick="y\n').url, '');
  assert.equal(parseConnection('state\tdone\n').state, 'done');
  assert.equal(parseConnection('nonsense').state, 'failed');
  assert.equal(parseConnection(undefined).state, 'failed');
});

test('a failure carries its words', () => {
  assert.equal(parseConnection('state\tfailed\noutput\tLogin failed: Invalid code\n').output, 'Login failed: Invalid code');
});

test('the name of an account from its folder', () => {
  assert.equal(accountName('claude', '~/.claude-pro'), 'pro');
  assert.equal(accountName('claude', '/home/me/.claude-work'), 'work');
  assert.equal(accountName('claude', ''), 'claude');
});
