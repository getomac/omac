import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testAccountOf } from './testAccount.ts';

test('the settings see the login and the names of a test account, never its password nor another value', () => {
  const account = testAccountOf("QA_TEST_EMAIL=me@shop.test\nQA_TEST_PASSWORD='pw#7200072'\nQA_TEST_SHOP_CODE=code-42\n");
  assert.deepEqual(account, { saved: true, loginKey: 'QA_TEST_EMAIL', login: 'me@shop.test', passwordKey: 'QA_TEST_PASSWORD', password: true, others: ['QA_TEST_SHOP_CODE'] });
  assert.doesNotMatch(JSON.stringify(account), /pw#7200072|code-42/);
});

test('a file that names its keys its own way keeps them, a password named after its user is no login', () => {
  const { loginKey, passwordKey, login } = testAccountOf('USER_PASSWORD=x1\nexport QA_LOGIN=me\n');
  assert.deepEqual([loginKey, passwordKey, login], ['QA_LOGIN', 'USER_PASSWORD', 'me']);
  assert.doesNotMatch(JSON.stringify(testAccountOf('USER_PASSWORD=x1\nADMIN_USER_PASS=x2\n')), /x1|x2/);
});

test('no account: an empty file, comments or empty values', () => {
  for (const text of ['', '# none\n', 'QA_TEST_PASSWORD=\n']) assert.deepEqual([testAccountOf(text).saved, testAccountOf(text).password], [false, false]);
});
