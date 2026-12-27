import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { addTokenCredential, type Vault } from './credentials.ts';
import {
  HookRefused, Refused, createWebhook, deleteWebhook, listReads, readSources, receiveHook, regenerateWebhook, registerSourceSpecs, revealWebhook, sourceItems, sourcesView,
} from './sources.ts';

const ROOT = '/agency';
const PERSO = '/perso';
const T0 = Date.parse('2026-12-02T18:26:40Z') / 1000;

registerSourceSpecs(() => [{ root: ROOT, sources: [{ name: 'asana' }, { name: 'slack', channels: ['C0CHAN001'] }, { name: 'connector-only' }] }, { root: PERSO, sources: [{ name: 'slack' }] }]);

function vault(t: TestContext, fetcher?: typeof fetch): Vault & { clock: { now: number } } {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-sources-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const clock = { now: T0 };
  return { db, stateDir, fetcher, now: () => clock.now, clock };
}

const task = (gid: string, modified: string) => ({ gid, name: `Task ${gid}`, modified_at: modified, assignee: null });

test('a read keeps only the new items and moves each cursor on; a failing source keeps its cursor and stops none of the others', async (t) => {
  let asanaTasks = [task('1', '2026-12-02T10:00:00Z'), task('2', '2026-12-02T11:00:00Z')];
  let slackError = '';
  const fetcher = (async (url: string | URL) => {
    const parsed = new URL(String(url));
    let body: unknown;
    if (parsed.pathname.endsWith('/users/me')) body = { data: { gid: 'me', workspaces: [{ gid: 'W1' }] } };
    else if (parsed.hostname === 'app.asana.com') body = { data: asanaTasks };
    else if (parsed.pathname.endsWith('auth.test')) body = slackError ? { ok: false, error: slackError } : { ok: true, user_id: 'U1' };
    else body = { ok: true, messages: [{ user: 'U2', text: 'salut', ts: '1764690000.000100' }] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const v = vault(t, fetcher);
  addTokenCredential(v, { name: 'Asana', type: 'asana', token: 'asana-token' });
  addTokenCredential(v, { name: 'Slack', type: 'slack', root: ROOT, token: 'xoxb-token' });

  assert.deepEqual(await readSources(ROOT, v), [{ source: 'asana', count: 2, error: '' }, { source: 'slack', count: 1, error: '' }]);
  const first = new Map(listReads(v.db, ROOT).map((row) => [row.source, row]));
  assert.equal(first.get('asana')!.cursor, '2026-12-02T18:25:40Z');

  v.clock.now = T0 + 600;
  asanaTasks = [task('2', '2026-12-02T11:00:00Z'), task('3', '2026-12-02T18:30:00Z'), task('1', '2026-12-02T18:31:00Z')];
  slackError = 'invalid_auth';
  const second = await readSources(ROOT, v);
  assert.deepEqual(second[0], { source: 'asana', count: 2, error: '' });
  assert.equal(second[1].count, 0);
  assert.match(second[1].error, /Slack: the credential was refused/);
  const reads = new Map(listReads(v.db, ROOT).map((row) => [row.source, row]));
  assert.equal(reads.get('slack')!.cursor, first.get('slack')!.cursor);
  assert.equal(reads.get('slack')!.readAt, T0 + 600);
  assert.equal(reads.get('slack')!.readUntil, T0);
  assert.equal(reads.get('asana')!.readUntil, T0 + 600);
  assert.notEqual(reads.get('asana')!.cursor, first.get('asana')!.cursor);
  assert.deepEqual(sourceItems(v.db, ROOT, { source: 'asana' }).map((item) => [item.externalId, item.lastId]), [
    ['1', '2026-12-02T18:31:00Z'], ['3', '2026-12-02T18:30:00Z'], ['2', '2026-12-02T11:00:00Z'], ['1', '2026-12-02T10:00:00Z'],
  ]);

  const view = sourcesView(v.db).projects.find((project) => project.root === ROOT)!;
  assert.deepEqual(view.sources.map((source) => [source.name, source.credential?.name, source.count, source.waiting]), [['asana', 'Asana', 2, 4], ['slack', 'Slack', 0, 1]]);
  assert.ok(!JSON.stringify(view).includes('xoxb-token'));
});

test('a source without its credential says so and the read goes on', async (t) => {
  const v = vault(t, (async () => new Response(JSON.stringify({ ok: true, user_id: 'U1', messages: [] }))) as unknown as typeof fetch);
  addTokenCredential(v, { name: 'Slack', type: 'slack', token: 'xoxb-token' });
  const outcomes = await readSources(ROOT, v);
  assert.match(outcomes[0].error, /no asana credential.*Settings › Credentials/);
  assert.deepEqual(outcomes[1], { source: 'slack', count: 0, error: '' });
  await assert.rejects(readSources('/elsewhere', v), Refused);
});

test('a Slack read without search:read keeps its direct messages, moves its cursor on and says the scope to add', async (t) => {
  const fetcher = (async (url: string | URL) => {
    const method = new URL(String(url)).pathname.split('/').pop();
    let body: unknown = { ok: true, messages: [{ user: 'U2', text: 'salut', ts: '1764690000.000100' }] };
    if (method === 'auth.test') body = { ok: true, user_id: 'U1' };
    else if (method === 'conversations.list') body = { ok: true, channels: [{ id: 'D1' }] };
    else if (method === 'search.messages') body = { ok: false, error: 'missing_scope', needed: 'search:read' };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const v = vault(t, fetcher);
  addTokenCredential(v, { name: 'Slack', type: 'slack', root: PERSO, token: 'xoxp-token' });
  const [outcome] = await readSources(PERSO, v);
  assert.equal(outcome.count, 1);
  assert.match(outcome.error, /add the search:read scope/);
  const [read] = listReads(v.db, PERSO);
  assert.equal(read.readUntil, T0);
  assert.equal(read.cursor, (T0 - 60).toFixed(6));
  assert.match(read.error, /search:read/);
  assert.deepEqual(sourceItems(v.db, PERSO, { source: 'slack' }).map((item) => item.externalId), ['D1:1764690000.000100']);
});

test('a webhook refuses without its token or with another, keeps what the right one pushes, and a new token retires the old', (t) => {
  const v = vault(t);
  const { webhook, token } = createWebhook(v, ROOT, 'N8n-Leads');
  assert.equal(webhook.name, 'n8n-leads');
  assert.equal(revealWebhook(v, webhook.id), token);
  assert.throws(() => createWebhook(v, ROOT, 'n8n-leads'), Refused);
  const item = { id: 'lead-1', subject: 'Nouveau lead', from: 'form@site.example', at: '2026-12-02T10:00:00Z', text: 'Bonjour' };

  assert.throws(() => receiveHook(v, webhook.id, undefined, item), HookRefused);
  assert.throws(() => receiveHook(v, webhook.id, 'Bearer wrong', item), HookRefused);
  assert.throws(() => receiveHook(v, webhook.id + 1, `Bearer ${token}`, item), HookRefused);
  assert.throws(() => receiveHook(v, webhook.id, `Bearer ${token}`, { items: [{ subject: 'no id' }] }), Refused);

  assert.deepEqual(receiveHook(v, webhook.id, `Bearer ${token}`, item), { received: 1, added: 1 });
  assert.deepEqual(receiveHook(v, webhook.id, `bearer ${token}`, { items: [item, { ...item, id: 'lead-2' }] }), { received: 2, added: 1 });
  assert.deepEqual(sourceItems(v.db, ROOT, { source: 'webhook:n8n-leads', waiting: true }).map((one) => [one.externalId, one.lastFrom, one.at]), [
    ['lead-2', 'form@site.example', Date.parse('2026-12-02T10:00:00Z') / 1000], ['lead-1', 'form@site.example', Date.parse('2026-12-02T10:00:00Z') / 1000],
  ]);

  const renewed = regenerateWebhook(v, webhook.id);
  assert.notEqual(renewed, token);
  assert.throws(() => receiveHook(v, webhook.id, `Bearer ${token}`, item), HookRefused);
  assert.equal(receiveHook(v, webhook.id, `Bearer ${renewed}`, item).received, 1);
  assert.ok(!JSON.stringify(sourcesView(v.db)).includes(renewed));
  deleteWebhook(v.db, webhook.id);
  assert.throws(() => receiveHook(v, webhook.id, `Bearer ${renewed}`, item), HookRefused);
});

test('a read from a given instant goes back before the cursor, and what the buffer holds stays once (#1896)', async (t) => {
  const asked: string[] = [];
  const fetcher = (async (url: string | URL) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith('/users/me')) return Response.json({ data: { gid: 'me', workspaces: [{ gid: 'W1' }] } });
    asked.push(parsed.searchParams.get('modified_since') ?? '');
    return Response.json({ data: asked.length === 1 ? [task('2', '2026-12-02T11:00:00Z')] : [task('1', '2026-11-30T10:00:00Z'), task('2', '2026-12-02T11:00:00Z')] });
  }) as typeof fetch;
  const v = vault(t, fetcher);
  addTokenCredential(v, { name: 'Asana', type: 'asana', token: 'asana-token' });
  await readSources(ROOT, { ...v, names: ['asana'] });
  assert.deepEqual(await readSources(ROOT, { ...v, names: ['asana'], from: T0 - 3 * 86_400 }), [{ source: 'asana', count: 1, error: '' }]);
  assert.equal(asked[1], '2026-11-29T18:26:40Z');
  assert.equal(sourceItems(v.db, ROOT).length, 2);
});
