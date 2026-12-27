// omac — the test account of a project (#842, #2060): the env file its settings write as @qa, kept in the state folder, which
// the browsers of the QA run and of the project's agents type by name. What the settings show of it never holds the password.

import { parseEnv } from 'node:util';

export type TestAccount = { saved: boolean; loginKey: string; login: string; passwordKey: string; password: boolean; others: string[] };

const LOGIN = /EMAIL|LOGIN|USER|IDENTIFIANT/i;
const PASSWORD = /PASS|PWD/i;

// The names of the env file TEXT, never a value.
export const accountKeys = (text: string): string[] =>
  [...new Set(text.split('\n').flatMap((line) => line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/)?.[1] ?? []))];

// The account of the env file TEXT as the settings show it: its login, whether it has a password, the names of its other
// keys. A file that already names its keys keeps them (QA_LOGIN); a new one gets QA_TEST_EMAIL and QA_TEST_PASSWORD.
export function testAccountOf(text: string): TestAccount {
  const values = parseEnv(text);
  const keys = accountKeys(text).filter((key) => values[key]);
  const passwordKey = keys.find((key) => PASSWORD.test(key));
  const loginKey = keys.find((key) => key !== passwordKey && !PASSWORD.test(key) && LOGIN.test(key));
  return {
    saved: keys.length > 0,
    loginKey: loginKey ?? 'QA_TEST_EMAIL',
    login: loginKey ? values[loginKey]! : '',
    passwordKey: passwordKey ?? 'QA_TEST_PASSWORD',
    password: !!passwordKey,
    others: keys.filter((key) => key !== passwordKey && key !== loginKey),
  };
}
