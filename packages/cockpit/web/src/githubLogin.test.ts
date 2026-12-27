import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GITHUB_DEVICE_URL, parseGithubLogin } from './githubLogin.ts';

test('a waiting sign-in gives its one-time code and the device page', () => {
  assert.deepEqual(parseGithubLogin('state\trunning\ncode\tDAE9-3723\nurl\thttps://github.com/login/device\n'), {
    state: 'running', code: 'DAE9-3723', url: GITHUB_DEVICE_URL, output: '',
  });
});

test('a failure keeps its reason; an unknown state or a foreign link is never trusted', () => {
  assert.equal(parseGithubLogin('state\tfailed\noutput\tThis code has expired').output, 'This code has expired');
  assert.equal(parseGithubLogin('state\tweird').state, 'failed');
  assert.equal(parseGithubLogin(undefined).state, 'failed');
  const forged = parseGithubLogin('state\trunning\ncode\t<b>x</b>\nurl\thttps://evil.example/login/device');
  assert.equal(forged.code, '');
  assert.equal(forged.url, GITHUB_DEVICE_URL);
});
