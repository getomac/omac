import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { TOOLS, type Call } from './connectorCards.ts';
import { addTokenCredential, credentialFor, seal, type Vault } from './credentials.ts';
import { listMessages } from './inbox.ts';
import {
  HookRefused, Refused, TOLD_AFTER_SECONDS, checkConnectors, claudeAccesses, confirmConnectors, connectorOf, createWebhook, deleteWebhook, listReads, readConfirmed, readSources, receiveHook, regenerateWebhook, registerSourceSpecs, revealWebhook, sourceItems, sourcesView,
} from './sources.ts';

const ROOT = '/agency';
const PERSO = '/perso';
const T0 = Date.parse('2026-12-02T18:26:40Z') / 1000;

registerSourceSpecs(() => [{ root: ROOT, sources: [{ name: 'asana' }, { name: 'slack', channels: ['C0CHAN001'] }, { name: 'connector-only' }] }, { root: PERSO, sources: [{ name: 'slack' }] }, { root: '/mails', sources: [{ name: 'gmail', query: 'in:inbox' }, { name: 'calendar' }] }]);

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

// ---- Gmail and the calendar through Claude's connectors (#2130)

const MAILS = '/mails';
type Given = Record<string, object | string>;
// The stand-in Claude: what it answers each tool (an object: Google's answer; a text: the connector's refusal), and what it was asked.
function claude(given: Given, states: Record<string, string> = {}) {
  const calls: Call[][] = [];
  const checks: string[][] = [];
  return {
    calls, checks, given, states,
    run: async (_root: string, asked: Call[]) => {
      calls.push(asked);
      const lines: object[] = [{ type: 'system', subtype: 'init', tools: Object.values(TOOLS), mcp_servers: [] }];
      asked.forEach((call, at) => lines.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${at}`, name: call.tool, input: call.input }] } }));
      asked.forEach((call, at) => {
        const answer = given[call.tool] ?? {};
        lines.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${at}`, is_error: typeof answer === 'string', content: typeof answer === 'string' ? answer : JSON.stringify(answer) }] } });
      });
      lines.push({ type: 'result', subtype: 'error_max_turns', is_error: true, usage: { input_tokens: 3900, output_tokens: 100 } });
      return { code: 0, out: lines.map((line) => JSON.stringify(line)).join('\n') };
    },
    check: async (_root: string, names: string[]) => {
      checks.push(names);
      return new Map(names.map((name) => [name, states[name] ?? 'absent']));
    },
  };
}
const when = (at: number) => new Date(at * 1000).toISOString();
const threads = (...list: [string, number][]) => ({ threads: list.map(([id, at]) => ({ id, viewUrl: `https://mail.google.com/mail/?authuser=me%40initech.example#all/${id}`, messages: [{ id: `m${id}`, subject: id, sender: 'sam@acme.example', toRecipients: ['me@initech.example'], date: when(at), labelIds: ['Label_1'] }] })) });
const GOOD = (): Given => ({
  [TOOLS.threads]: threads(['a', T0 - 60]), [TOOLS.labels]: { labels: [{ labelId: 'Label_1', name: 'Clients/Acme' }] },
  [TOOLS.events]: { events: [{ id: 'e', summary: 'Kickoff', updated: when(T0 - 60), start: { dateTime: when(T0 + 3600) }, end: { dateTime: when(T0 + 7200) } }] },
});

test('with a Google account in the vault, Claude is never asked, the account expired included', async (t) => {
  const urls: string[] = [];
  const v = vault(t, (async (url: string | URL) => {
    urls.push(new URL(String(url)).pathname);
    return new Response(JSON.stringify(String(url).includes('/profile') ? { emailAddress: 'me@initech.example', historyId: '9' } : { nextSyncToken: 's1' }), { status: 200 });
  }) as typeof fetch);
  const secret = seal(v.stateDir, { access: 'token', refresh: 'r', expiresAt: T0 + 86_400 });
  v.db.prepare("INSERT INTO credentials (name, type, root, secret, status, created_at) VALUES ('Google', 'google', '', ?, 'ok', ?)").run(secret, T0);
  confirmConnectors(v.db, MAILS, ['gmail', 'calendar'], T0);
  const stand = claude(GOOD());
  assert.deepEqual(await readSources(MAILS, { ...v, claude: stand }), [{ source: 'gmail', count: 0, error: '' }, { source: 'calendar', count: 0, error: '' }]);
  assert.deepEqual(urls, ['/gmail/v1/users/me/profile', '/gmail/v1/users/me/messages', '/calendar/v3/calendars/primary/events']);
  assert.deepEqual(listReads(v.db, MAILS).map((row) => [row.source, row.cursor]), [['calendar', '{"primary":"s1"}'], ['gmail', '9']]);
  v.db.exec("UPDATE credentials SET status = 'expired'");
  assert.equal(credentialFor(v.db, MAILS, 'google')?.status, 'expired');
  assert.equal(connectorOf(v.db, MAILS, 'gmail'), null);
  await readSources(MAILS, { ...v, claude: stand });
  assert.deepEqual([stand.calls, stand.checks], [[], []]);
});

test('without one, the connectors Claude confirmed are read in one run, and those it did not stay absent', async (t) => {
  const v = vault(t);
  const stand = claude(GOOD());
  assert.match((await readSources(MAILS, { ...v, claude: stand }))[0].error, /no google credential/, 'nothing supposed');
  confirmConnectors(v.db, MAILS, ['gmail'], T0);
  const half = await readSources(MAILS, { ...v, claude: stand });
  assert.deepEqual([half[0], half[1].cause], [{ source: 'gmail', count: 1, error: '' }, 'refused']);
  confirmConnectors(v.db, MAILS, ['calendar'], T0);
  assert.deepEqual(await readSources(MAILS, { ...v, claude: stand }), [{ source: 'gmail', count: 0, error: '' }, { source: 'calendar', count: 1, error: '' }]);
  assert.equal(stand.calls.length, 2);
  assert.deepEqual([connectorOf(v.db, MAILS, 'gmail')?.account, connectorOf(v.db, MAILS, 'gmail')?.labels, connectorOf(v.db, MAILS, 'calendar')?.events.map((event) => event.title)], ['me@initech.example', ['Clients/Acme'], ['Kickoff']]);
  assert.deepEqual(sourcesView(v.db).projects.find((project) => project.root === MAILS)!.sources.map((source) => [source.name, source.credential, source.connector?.tokens]), [['gmail', null, 4000], ['calendar', null, 4000]]);
});

test('a connector taken away is told once, keeps what was read, and costs no model until Claude says it is back', async (t) => {
  const v = vault(t);
  const stand = claude(GOOD(), { Gmail: 'absent', 'Google Calendar': 'absent' });
  confirmConnectors(v.db, MAILS, ['gmail', 'calendar'], T0);
  await readSources(MAILS, { ...v, claude: stand });
  Object.assign(stand.given, { [TOOLS.threads]: 'Needs authentication', [TOOLS.labels]: 'Needs authentication', [TOOLS.events]: 'Needs authentication' });
  const titles = () => listMessages(v.db).map((message) => message.title);
  for (const pass of [1, 2, 3]) {
    v.clock.now = T0 + pass * 1800;
    assert.deepEqual((await readSources(MAILS, { ...v, claude: stand })).map(({ count, cause }) => [count, cause]), [[0, 'claude_refused'], [0, 'claude_refused']]);
  }
  assert.deepEqual([stand.calls.length, stand.checks.length, titles().length], [2, 2, 1]);
  assert.match(titles()[0], /Claude.*mail.*calendar/i);
  const row = connectorOf(v.db, MAILS, 'calendar')!;
  assert.deepEqual([row.readAt, row.cause, row.events.length], [T0, 'claude_refused', 1]);

  Object.assign(stand.states, { Gmail: 'connected', 'Google Calendar': 'connected' });
  Object.assign(stand.given, GOOD(), { [TOOLS.threads]: threads(['b', T0 + 600]) });
  assert.deepEqual((await readSources(MAILS, { ...v, claude: stand })).map(({ count, error }) => [count, error]), [[1, ''], [0, '']], 'what came meanwhile is read');
  stand.given[TOOLS.threads] = 'Needs authentication';
  await readSources(MAILS, { ...v, claude: stand });
  assert.equal(titles().length, 2, 'a new failure is told again');
});

test('a silence is told only once it lasts', async (t) => {
  const v = vault(t);
  const stand = claude(GOOD());
  confirmConnectors(v.db, MAILS, ['gmail', 'calendar'], T0);
  await readSources(MAILS, { ...v, claude: stand });
  stand.given[TOOLS.events] = 'Internal error';
  const told = async (after: number) => {
    v.clock.now = T0 + after;
    await readSources(MAILS, { ...v, claude: stand });
    return listMessages(v.db).length;
  };
  assert.deepEqual([await told(1800), await told(TOLD_AFTER_SECONDS), await told(TOLD_AFTER_SECONDS + 1800)], [0, 1, 1]);
});

test('what Claude says is connected is kept, service by service; what it did not say is not known; two checks at once are one', async (t) => {
  const v = vault(t);
  let asked = 0;
  const check = (said: Record<string, string> | null) => checkConnectors(v.db, MAILS, T0, async () => {
    asked++;
    return said && new Map(Object.entries(said));
  });
  assert.deepEqual(await check(null), { gmail: 'unknown', calendar: 'unknown' });
  assert.deepEqual(await check({ Gmail: 'needs you', 'Google Calendar': 'absent' }), { gmail: 'unknown', calendar: 'absent' });
  assert.deepEqual(claudeAccesses(v.db), [{ root: MAILS, gmail: '', calendar: '', account: '' }]);
  asked = 0;
  assert.deepEqual(await Promise.all([check({ Gmail: 'connected', 'Google Calendar': 'absent' }), check(null)]), [{ gmail: 'connected', calendar: 'absent' }, { gmail: 'connected', calendar: 'absent' }]);
  assert.equal(asked, 1);
  assert.deepEqual([connectorOf(v.db, MAILS, 'gmail')?.confirmedAt, connectorOf(v.db, MAILS, 'calendar')], [T0, null]);
  const stand = claude(GOOD());
  await readConfirmed({ ...v, claude: stand }, MAILS);
  await readConfirmed({ ...v, claude: stand }, MAILS);
  assert.equal(stand.calls.length, 1, 'read once, then by the passes');
  assert.deepEqual(claudeAccesses(v.db), [{ root: MAILS, gmail: 'connected', calendar: '', account: 'me@initech.example' }]);
});
