import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { saveRoutine } from './routines.ts';
import {
  CredentialUnavailable, GOOGLE_REVOKED, GOOGLE_TOKEN, addSecret, addTokenCredential, credential, deleteCredential, finishGoogle, getCredential, googleAnswerOf,
  googleBack, googleEnded, keyFile, listCredentials, replaceSecret, replaceToken, saveGoogleClient, seal, secretValues, slackBotSecret, startGoogle, telegramBotToken, telegramBots, testCredential, unseal, type Vault,
} from './credentials.ts';

const T0 = 1_800_000_000;

function vault(t: TestContext, fetcher?: typeof fetch, clock = { now: T0 }): Vault & { clock: { now: number } } {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-credentials-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return { db, stateDir, fetcher, now: () => clock.now, clock };
}

type Call = { url: string; init: RequestInit };

function stub(answer: (url: string, init: RequestInit) => [number, unknown]): typeof fetch & { calls: Call[] } {
  const calls: Call[] = [];
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const [status, body] = answer(String(url), init);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch & { calls: Call[] };
  fetcher.calls = calls;
  return fetcher;
}

const NO_OMAP = { OMAP_STATE: '/nonexistent-omap' } as NodeJS.ProcessEnv;

async function googleCredential(v: Vault, expiresIn = 3600): Promise<number> {
  saveGoogleClient(v.stateDir, 'client.apps.googleusercontent.com', 'client-secret');
  const url = new URL(startGoogle(v, { name: 'Agency Google', root: '/agency', redirect: 'http://127.0.0.1:4000/api/credentials/google/callback' }, NO_OMAP));
  const exchange = v.fetcher;
  v.fetcher = stub((target) => {
    assert.equal(target, GOOGLE_TOKEN);
    return [200, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: expiresIn, id_token: `x.${Buffer.from(JSON.stringify({ email: 'me@example.com' })).toString('base64url')}.y` }];
  });
  const pasted = `http://127.0.0.1:4000/api/credentials/google/callback?state=${url.searchParams.get('state')}&code=the-code&scope=email`;
  const id = await finishGoogle(v, googleAnswerOf(pasted), NO_OMAP);
  v.fetcher = exchange;
  return id;
}

test('a sealed secret opens again with the key, a key kept in a file only its owner reads', (t) => {
  const v = vault(t);
  const sealed = seal(v.stateDir, { token: 'xoxb-secret' });
  assert.ok(!sealed.includes('xoxb-secret'));
  assert.deepEqual(unseal(v.stateDir, sealed), { token: 'xoxb-secret' });
  assert.equal(fs.statSync(keyFile(v.stateDir)).mode & 0o777, 0o600);
  fs.writeFileSync(keyFile(v.stateDir), Buffer.alloc(32, 7));
  assert.throws(() => unseal(v.stateDir, sealed));
});

test('a token is kept sealed in the database and never listed', (t) => {
  const v = vault(t);
  const id = addTokenCredential(v, { name: 'Our Slack', type: 'slack', token: 'xoxb-123-secret' });
  const stored = v.db.prepare('SELECT secret FROM credentials WHERE id = ?').get(id) as { secret: string };
  assert.ok(!stored.secret.includes('xoxb-123-secret'));
  const listed = JSON.stringify(listCredentials(v.db));
  assert.ok(!listed.includes('xoxb-123-secret'));
  assert.ok(!listed.includes(stored.secret));
  assert.equal(listCredentials(v.db)[0].status, 'untested');
  assert.throws(() => addTokenCredential(v, { name: 'G', type: 'google', token: 'x' }), /slack, asana, slack-bot or telegram-bot/);
  assert.throws(() => addTokenCredential(v, { name: 'S', type: 'slack', token: 'two words' }), /token/);
});

test('a secret is kept sealed, never listed nor tested, and its value given only to what reads it for a routine (#1878)', async (t) => {
  const v = vault(t);
  const value = 'line one of 7f3a9c1e\nand its second line';
  const id = addSecret(v, { name: 'Bilan Ads · n8n', note: 'Signs the calls to n8n', root: '/agency', value: `${value}\n` });
  const stored = v.db.prepare('SELECT secret FROM credentials WHERE id = ?').get(id) as { secret: string };
  assert.ok(!stored.secret.includes('7f3a9c1e'));
  const listed = listCredentials(v.db);
  assert.ok(!JSON.stringify(listed).includes('7f3a9c1e'));
  assert.deepEqual([listed[0].type, listed[0].note, listed[0].lastUsedAt, listed[0].usedBy], ['secret', 'Signs the calls to n8n', null, []]);
  assert.throws(() => addSecret(v, { name: 'Empty', value: '  ' }), /value/);
  assert.throws(() => addSecret(v, { name: 'Nul', value: 'a\0b' }), /value/);
  await assert.rejects(testCredential(v, id), /not tested/);
  assert.throws(() => replaceToken(v, id, 'xoxb-1'), /its own route/);
  await assert.rejects(credential('/agency', 'slack', v), CredentialUnavailable, 'a secret is never a service\'s token');
  v.clock.now = T0 + 60;
  assert.deepEqual([...secretValues(v, [id], 7)], [[id, value]]);
  assert.equal(getCredential(v.db, id)!.lastUsedAt, T0 + 60);
  replaceSecret(v, id, 'the new one');
  assert.equal(secretValues(v, [id]).get(id), 'the new one');
  deleteCredential(v.db, id);
  assert.throws(() => secretValues(v, [id]), /no longer exists/);
  const token = addTokenCredential(v, { name: 'Our Slack', type: 'slack', token: 'xoxb-1' });
  assert.throws(() => secretValues(v, [token]), /no longer exists/, 'a service\'s token is never a script\'s secret');
  assert.throws(() => replaceSecret(v, token, 'x'), /not a secret/);
});

test('a test says OK with the account, or the service\'s exact error', async (t) => {
  const v = vault(t);
  const slack = addTokenCredential(v, { name: 'Slack', type: 'slack', token: 'xoxb-ok' });
  const asana = addTokenCredential(v, { name: 'Asana', type: 'asana', root: '/agency', token: 'pat-bad' });
  v.fetcher = stub((url, init) => {
    const auth = (init.headers as Record<string, string>).Authorization;
    if (url.includes('slack.com')) return [200, auth === 'Bearer xoxb-ok' ? { ok: true, team: 'Agency', user: 'omac' } : { ok: false, error: 'invalid_auth' }];
    return [401, { errors: [{ message: 'Not Authorized' }] }];
  });
  assert.deepEqual((({ status, account, lastError }) => ({ status, account, lastError }))(await testCredential(v, slack)), { status: 'ok', account: 'Agency · omac', lastError: '' });
  const failed = await testCredential(v, asana);
  assert.equal(failed.status, 'expired');
  assert.equal(failed.lastError, 'Asana: Not Authorized');
  assert.equal(failed.lastTestedAt, T0);
});

test("a companion's Telegram bot keeps BotFather's token sealed, belongs to a project, and is tested by getMe", async (t) => {
  const v = vault(t);
  const token = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
  assert.throws(() => addTokenCredential(v, { name: 'Bot', type: 'telegram-bot', token }), /one project/);
  assert.throws(() => addTokenCredential(v, { name: 'Bot', type: 'telegram-bot', root: '/perso', token: 'xoxb-1' }), /BotFather/);
  const id = addTokenCredential(v, { name: 'Assistant', type: 'telegram-bot', root: '/perso', token });
  assert.equal(telegramBotToken(v, id), token);
  assert.deepEqual(telegramBots(v.db).map((found) => found.id), [id]);
  assert.doesNotMatch(JSON.stringify(listCredentials(v.db)), /AAHdq/);
  let answer: [number, unknown] = [401, { ok: false, error_code: 401, description: 'Unauthorized' }];
  v.fetcher = stub((url) => {
    assert.equal(url, `https://api.telegram.org/bot${token}/getMe`);
    return answer;
  });
  assert.deepEqual((({ status, lastError }) => ({ status, lastError }))(await testCredential(v, id)), { status: 'expired', lastError: 'Telegram: Unauthorized' });
  answer = [200, { ok: true, result: { id: 123456789, is_bot: true, username: 'assistant_perso_bot' } }];
  assert.deepEqual((({ status, account, lastError }) => ({ status, account, lastError }))(await testCredential(v, id)), { status: 'ok', account: '@assistant_perso_bot', lastError: '' });
});

test("a companion's Slack bot keeps its pair sealed, belongs to a project, and is tested by auth.test then Socket Mode", async (t) => {
  const v = vault(t);
  assert.throws(() => addTokenCredential(v, { name: 'Bot', type: 'slack-bot', token: 'xoxb-1', appToken: 'xapp-1' }), /one project/);
  assert.throws(() => addTokenCredential(v, { name: 'Bot', type: 'slack-bot', root: '/agency', token: 'xoxp-1', appToken: 'xapp-1' }), /xoxb-/);
  assert.throws(() => addTokenCredential(v, { name: 'Bot', type: 'slack-bot', root: '/agency', token: 'xoxb-1', appToken: 'xoxb-2' }), /xapp-/);
  const id = addTokenCredential(v, { name: 'Agency bot', type: 'slack-bot', root: '/agency', token: 'xoxb-bot', appToken: 'xapp-app', userId: 'U0ME' });
  assert.deepEqual(slackBotSecret(v, id), { bot: 'xoxb-bot', app: 'xapp-app', userId: 'U0ME' });
  let socket = { ok: false, error: 'invalid_auth' } as Record<string, unknown>;
  v.fetcher = stub((url, init) => {
    const auth = (init.headers as Record<string, string>).Authorization;
    if (url.endsWith('/auth.test')) return [200, auth === 'Bearer xoxb-bot' ? { ok: true, team: 'Agency', user: 'agence' } : { ok: false, error: 'invalid_auth' }];
    assert.equal(auth, 'Bearer xapp-app');
    return [200, socket];
  });
  assert.deepEqual((({ status, lastError }) => ({ status, lastError }))(await testCredential(v, id)), { status: 'expired', lastError: 'Slack (Socket Mode): invalid_auth' });
  socket = { ok: true, url: 'wss://example.invalid/link' };
  assert.deepEqual((({ status, account, lastError }) => ({ status, account, lastError }))(await testCredential(v, id)), { status: 'ok', account: 'Agency · agence', lastError: '' });
});

test('a Google sign-in is kept, and its expired access token renewed alone before a call', async (t) => {
  const v = vault(t);
  const id = await googleCredential(v, 60);
  assert.equal(getCredential(v.db, id)?.account, 'me@example.com');
  const refresh = stub((url, init) => {
    assert.equal(url, GOOGLE_TOKEN);
    assert.match(String(init.body), /grant_type=refresh_token&refresh_token=refresh-1/);
    return [200, { access_token: 'access-2', expires_in: 3600 }];
  });
  v.fetcher = refresh;
  const [first, second] = await Promise.all([credential('/agency', 'google', { ...v, by: 7, env: NO_OMAP }), credential('/agency', 'google', { ...v, env: NO_OMAP })]);
  assert.deepEqual([first, second], ['access-2', 'access-2']);
  assert.equal(refresh.calls.length, 1);
  assert.equal(await credential('/agency', 'google', { ...v, env: NO_OMAP }), 'access-2');
  assert.equal(refresh.calls.length, 1);
  assert.equal(getCredential(v.db, id)?.lastUsedAt, T0);
});

test('a revoked Google access marks the credential expired with the reason', async (t) => {
  const v = vault(t);
  const id = await googleCredential(v, 60);
  v.fetcher = stub(() => [400, { error: 'invalid_grant' }]);
  await assert.rejects(credential('/agency', 'google', { ...v, env: NO_OMAP }), CredentialUnavailable);
  assert.deepEqual((({ status, lastError }) => ({ status, lastError }))(getCredential(v.db, id)!), { status: 'expired', lastError: GOOGLE_REVOKED });
  const tested = await testCredential(v, id, NO_OMAP);
  assert.equal(tested.status, 'expired');
});

test('a sign-in answer is taken once, and only for the state omac gave', async (t) => {
  const v = vault(t, stub(() => [200, { access_token: 'a', refresh_token: 'r' }]));
  saveGoogleClient(v.stateDir, 'client.apps.googleusercontent.com', 'client-secret');
  assert.equal(fs.statSync(path.join(v.stateDir, 'secrets')).mode & 0o777, 0o600);
  await assert.rejects(finishGoogle(v, { code: 'c', state: 'forged', error: '' }, NO_OMAP), /unknown/);
  const state = new URL(startGoogle(v, { name: 'G', redirect: 'http://127.0.0.1:1/cb' }, NO_OMAP)).searchParams.get('state')!;
  await finishGoogle(v, { code: 'c', state, error: '' }, NO_OMAP);
  await assert.rejects(finishGoogle(v, { code: 'c', state, error: '' }, NO_OMAP), /unknown/);
});

test('a sign-in started from the first start says where it goes back, and its end, connected or refused, is kept for the screen (#1887)', async (t) => {
  const v = vault(t, stub(() => [200, { access_token: 'a', refresh_token: 'r' }]));
  saveGoogleClient(v.stateDir, 'client.apps.googleusercontent.com', 'client-secret');
  const started = (back?: string) => new URL(startGoogle(v, { name: 'G', redirect: 'http://127.0.0.1:1/cb', back }, NO_OMAP)).searchParams.get('state')!;
  const settings = started();
  assert.equal(googleBack(settings), '');
  const welcome = started('first-start');
  assert.equal(googleBack(welcome), 'first-start');
  assert.equal(googleEnded(welcome), null);
  await finishGoogle(v, { code: 'c', state: welcome, error: '' }, NO_OMAP);
  assert.deepEqual(googleEnded(welcome), { outcome: 'connected', reason: '' });
  const refused = started('first-start');
  await assert.rejects(finishGoogle(v, { code: '', state: refused, error: 'access_denied' }, NO_OMAP), /refused/);
  assert.deepEqual(googleEnded(refused), { outcome: 'refused', reason: 'Google refused the sign-in (access_denied)' });
  assert.equal(googleBack(refused), 'first-start', 'still known once ended, for the page the callback draws');
  assert.equal(googleEnded('forged'), null);
});

test('a Google sign-in that did not grant both accesses is kept but said missing, for the screen and the settings (#1887)', async (t) => {
  const granted = (scope: string) => stub(() => [200, { access_token: 'a', refresh_token: 'r', scope }]);
  const v = vault(t, granted('openid email https://www.googleapis.com/auth/gmail.readonly'));
  saveGoogleClient(v.stateDir, 'client.apps.googleusercontent.com', 'client-secret');
  const started = () => new URL(startGoogle(v, { name: 'G', redirect: 'http://127.0.0.1:1/cb', back: 'first-start' }, NO_OMAP)).searchParams.get('state')!;
  const partial = started();
  const id = await finishGoogle(v, { code: 'c', state: partial, error: '' }, NO_OMAP);
  assert.deepEqual(googleEnded(partial), { outcome: 'partial', reason: 'calendar' });
  assert.equal(getCredential(v.db, id)!.status, 'error');
  assert.match(getCredential(v.db, id)!.lastError, /calendar/);
  v.fetcher = granted('openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly');
  const whole = started();
  await finishGoogle(v, { code: 'c', state: whole, error: '' }, NO_OMAP);
  assert.deepEqual(googleEnded(whole), { outcome: 'connected', reason: '' });
  v.fetcher = stub(() => [200, { access_token: 'a', refresh_token: 'r' }]);
  const silent = started();
  await finishGoogle(v, { code: 'c', state: silent, error: '' }, NO_OMAP);
  assert.deepEqual(googleEnded(silent), { outcome: 'connected', reason: '' }, 'no scope in the answer: Google gave what was asked');
});

test('a project\'s own credential comes before a common one, and the routines that used it are named', async (t) => {
  const v = vault(t);
  const common = addTokenCredential(v, { name: 'Common', type: 'asana', token: 'pat-common' });
  addTokenCredential(v, { name: 'Shop', type: 'asana', root: '/shop', token: 'pat-shop' });
  const routine = saveRoutine(v.db, { name: 'Triage', root: '/agency', prompt: 'p', cron: '0 8 * * *' }, T0);
  assert.equal(await credential('/shop', 'asana', v), 'pat-shop');
  assert.equal(await credential('/agency', 'asana', { ...v, by: routine }), 'pat-common');
  assert.deepEqual(getCredential(v.db, common)?.usedBy, [{ id: routine, name: 'Triage' }]);
  await assert.rejects(credential('/agency', 'slack', v), /no slack credential/);
  deleteCredential(v.db, common);
  await assert.rejects(credential('/agency', 'asana', v), CredentialUnavailable);
});
