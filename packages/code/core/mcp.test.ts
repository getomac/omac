import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { put } from '@omac/base/put.ts';
import { domainLines } from '@omac/base/store.ts';

const home = tempDir('omac-mcp-test-');
const state = path.join(home, 'state');
fs.mkdirSync(state);
const alpha = path.join(home, 'alpha-wt', '1-x');
const beta = path.join(home, 'beta-wt', '2-y');
fs.mkdirSync(alpha, { recursive: true });
fs.mkdirSync(beta, { recursive: true });
const remote = path.join(home, 'on-a-worker', '3-z');
const fixture = (domain: string) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'mcp', `${domain}.tsv`), 'utf8');
const seed = (domain: string, text: string) => put(state, domain, text, Date.now() / 1000);
for (const domain of ['backlog', 'queue', 'loop', 'anomalies']) seed(domain, fixture(domain));
seed('tasks', fixture('tasks').replace('/w/alpha-wt/1-x', alpha).replace('/w/beta-wt/2-y', beta) + `working\tgamma\t${home}\t${remote}\tclaude\t0\n`);
const calls = path.join(home, 'calls');
const bin = path.join(home, 'omac');
fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${calls}\n[ "$1" != prim ] || { echo '{"ok":true,"result":{}}'; exit 0; }\necho ok\n`, { mode: 0o755 });
process.env.OMAC_SERVE_BIN = bin;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(home, 'token');
const { companionOf } = await import('./mcpTools.ts');
const { getLine, handOutside } = await import('./checklist.ts');
const { LOOK_FIELDS } = await import('./taskLook.ts');
const { ROLES, createMcpServer } = await import('@omac/conversation/mcp.ts');
const { readTable, db } = await import('@omac/base/state.ts');
const { listMessages } = await import('@omac/conversation/inbox.ts');
const { artifactFile, listArtifacts } = await import('@omac/conversation/artifacts.ts');
const { getRoutine, saveRoutine, setRoutineSecrets } = await import('@omac/conversation/routines.ts');
const { addSecret } = await import('@omac/conversation/credentials.ts');

async function connect(role: keyof typeof ROLES, task?: string, thread?: string) {
  const server = createMcpServer({ role, task, thread, cwd: home });
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(far), client.connect(near)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { error: Boolean(result.isError), text: result.content[0].text };
  };
  return { client, call };
}

const ran = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []).filter((line) => /^(dashboard|loop|report|anomalies|transcript|notify|prim) /.test(line));
const syncRequest = path.join(state, 'github.request');

// openIssue polls the backlog every second (ISSUE_SYNC_POLL_MS): hold those timers and fire one only while the server waits on it,
// so no other timer, the MCP client's request timeout among them, sees time run ahead of the server.
async function whileSyncWaits<T>(start: () => Promise<T>, onPoll: (poll: number) => void = () => {}): Promise<T> {
  const realSetTimeout = globalThis.setTimeout;
  const polls: (() => void)[] = [];
  const held = mock.method(globalThis, 'setTimeout', ((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (delay !== 1_000) return realSetTimeout(callback, delay, ...args);
    polls.push(() => callback(...args));
    return undefined;
  }) as typeof setTimeout);
  try {
    let settled = false;
    const pending = start();
    pending.then(() => { settled = true; }, () => { settled = true; });
    for (let poll = 0; !settled;) {
      await new Promise(setImmediate);
      const due = polls.shift();
      if (!due) continue;
      onPoll(poll++);
      due();
    }
    return await pending;
  } finally {
    held.mock.restore();
  }
}

const names = async (role: keyof typeof ROLES, task?: string) => (await (await connect(role, task)).client.listTools()).tools.map((tool) => tool.name).sort();

test('each role gets exactly its tools', async () => {
  for (const role of Object.keys(ROLES) as (keyof typeof ROLES)[]) {
    if (ROLES[role].length === 0) await assert.rejects(names(role, 'task'), /Method not found/, 'no tool at all');
    else assert.deepEqual(await names(role, 'task'), [...ROLES[role]].sort(), role);
  }
});

test('each description, of a tool or of its parameters, stays within 700 characters: it is paid on every message', async () => {
  const MAX_DESCRIPTION = 700;
  for (const role of Object.keys(ROLES) as (keyof typeof ROLES)[]) {
    if (ROLES[role].length === 0) continue;
    for (const tool of (await (await connect(role, 'task')).client.listTools()).tools) {
      assert.ok((tool.description ?? '').length <= MAX_DESCRIPTION, `${role} ${tool.name}: ${tool.description?.length}`);
      for (const [param, schema] of Object.entries((tool.inputSchema.properties ?? {}) as Record<string, { description?: string }>)) {
        assert.ok((schema.description ?? '').length <= MAX_DESCRIPTION, `${role} ${tool.name}.${param}`);
      }
    }
  }
});

test('the orchestrator has no merge, reply, keys, nor answer of its own: only relay_decision, on the user\'s words', async () => {
  const tools = await names('orchestrator');
  for (const forbidden of ['merge', 'reply', 'keys', 'input', 'paste', 'plan_approve', 'approve', 'answer', 'permission', 'shell', 'discard', 'clean']) {
    assert.ok(!tools.includes(forbidden), forbidden);
  }
  assert.ok(['start', 'pin', 'move', 'feedback', 'issue_edit', 'issue_close', 'loop_start', 'report', 'anomaly_link', 'inbox_post', 'artifact', 'routine', 'lesson_propose', 'notes_write', 'decisions', 'decision_opinion', 'relay_decision'].every((tool) => tools.includes(tool)));
  for (const role of ['review', 'read', 'task', 'supervisor'] as const) assert.ok(!(ROLES[role] as readonly string[]).includes('relay_decision') && !(ROLES[role] as readonly string[]).includes('decision_opinion'), role);
});

const batchCalls = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []).filter((line) => line.startsWith('batch '));

test('batch_start belongs to the orchestrator alone and starts the batch through the Core as omac batch, its dependencies as N:M (#1254, #1314)', async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('batch_start')).map(([role]) => role), ['orchestrator']);
  fs.rmSync(calls, { force: true });
  const { call } = await connect('orchestrator');
  assert.equal((await call('batch_start', { root: '/w/alpha', numbers: [7, 8], after: ['8:7'] })).error, false);
  assert.deepEqual(batchCalls(), ['batch /w/alpha 7 8 --after 8:7']);
  assert.ok(!ran().some((line) => line.includes('batch-start')), 'never through dashboard --act board');
  assert.equal((await call('batch_start', { root: '/w/alpha', numbers: [7] })).error, true);
  assert.match((await whileSyncWaits(() => call('batch_start', { root: '/w/alpha', numbers: [7, 99] }))).text, /no open issue #99/);
});

test('batch_item belongs to the orchestrator alone and skips, retries or answers an issue of a batch through the Core, with no agent session (#1325)', async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('batch_item')).map(([role]) => role), ['orchestrator']);
  fs.rmSync(calls, { force: true });
  const { call } = await connect('orchestrator');
  assert.equal((await call('batch_item', { root: '/w/alpha', primary: 7, number: 8, op: 'skip' })).error, false);
  assert.equal((await call('batch_item', { root: '/w/alpha', primary: 7, number: 8, op: 'answer', value: 'Use the v2 API' })).error, false);
  assert.deepEqual(batchCalls(), ['batch item /w/alpha 7 8 skip', 'batch item /w/alpha 7 8 answer Use the v2 API']);
  assert.equal((await call('batch_item', { root: '/w/alpha', primary: 7, number: 8, op: 'stop' })).error, true);
  assert.deepEqual(ran(), [], 'no session asked');
});

test('relay_decision refuses a point that is not waiting any more, sends nothing and logs the refusal', async () => {
  fs.rmSync(calls, { force: true });
  const { call } = await connect('orchestrator');
  assert.deepEqual(JSON.parse((await call('decisions')).text), []);
  const refused = await call('relay_decision', { id: 'abc123', decision: 'approve', quote: 'ok #2' });
  assert.ok(refused.error);
  assert.match(refused.text, /the decision changed, read decisions again/);
  assert.deepEqual(ran(), []);
  const logged = db().prepare("SELECT point, outcome FROM user_decisions WHERE point = 'abc123'").all();
  assert.deepEqual(logged.map((row) => ({ ...row })), [{ point: 'abc123', outcome: 'refused' }]);
});

test('relay_decision posts the plan of a task a worker runs to the Core, as the cockpit does (its worker gets it as agent-answer, api.test.ts), never to the board of a tmux here (#1336)', async () => {
  const { companionSaid, saidKey, SAID_KEY } = await import('@omac/conversation/decisions.ts');
  const { statePath } = await import('@omac/base/state.ts');
  const tasks = domainLines(state, 'tasks').join('\n') + '\n';
  const stub = fs.readFileSync(bin, 'utf8');
  const posted = path.join(home, 'posted.json');
  seed('tasks', `stage\tproject\troot\tpath\tissue\ttitle\tagent\tagent_status\tasks\tsince\tmain\ntoi\tgamma\t${home}\t${remote}\t3\tZ\tgamma-3\tblocked\tApprove this plan?\t1000\t0\n`);
  const asked = path.join(state, 'stream', 'gamma-3');
  fs.mkdirSync(asked, { recursive: true });
  fs.writeFileSync(path.join(asked, 'ask'), 'question\tApprove this plan?\nchoice\t1\tYes\t1\nchoice\t2\tNo, keep planning\t2\n');
  fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${calls}\n[ "$3" != core ] || printf '%s' "$4" > ${posted}\necho ok\n`, { mode: 0o755 });
  try {
    fs.rmSync(calls, { force: true });
    const { call } = await connect('orchestrator');
    const [point] = JSON.parse((await call('decisions')).text);
    assert.equal(point.kind, 'plan');
    companionSaid(db(), home, '#3 go with point 3 as well', Date.now() / 1000, saidKey(statePath(SAID_KEY)));
    const relayed = await call('relay_decision', { id: point.id, decision: 'approve', text: 'Point 3 as well', quote: '#3 go with point 3 as well' });
    assert.equal(relayed.error, false, relayed.text);
    assert.deepEqual(JSON.parse(fs.readFileSync(posted, 'utf8')), { verb: 'plan', args: ['gamma-3', '1', `${point.text}\n\nPoint 3 as well`] });
    assert.deepEqual(ran().filter((line) => line.startsWith('dashboard --act board')), [], 'nothing typed into a tmux here');
  } finally {
    seed('tasks', tasks);
    fs.writeFileSync(bin, stub, { mode: 0o755 });
    fs.rmSync(asked, { recursive: true, force: true });
  }
});

test('a reading tool returns the rows of its table, as JSON, filtered by project', async () => {
  const { call } = await connect('orchestrator');
  for (const [tool, table] of [['backlog', 'backlog'], ['queue', 'queue'], ['loop_status', 'loop']] as const) {
    assert.deepEqual(JSON.parse((await call(tool)).text), readTable(table), tool);
  }
  // A task's row comes with how the cockpit shows it (taskLook.ts): where it waits, its lane, its bot.
  const tasks = JSON.parse((await call('tasks')).text) as Record<string, string>[];
  assert.deepEqual(tasks.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !(LOOK_FIELDS as readonly string[]).includes(key)))), readTable('tasks'));
  for (const row of tasks) assert.deepEqual(LOOK_FIELDS.filter((field) => !(field in row)), [], row.path);
  assert.deepEqual(JSON.parse((await call('backlog', { project: 'beta' })).text).map((row: { number: string }) => row.number), ['3']);
  assert.deepEqual(JSON.parse((await call('tasks', { project: '/w/alpha' })).text).map((row: { path: string }) => row.path), [alpha]);
  assert.deepEqual(JSON.parse((await call('anomalies')).text).map((row: { key: string }) => row.key), ['k1']);
  assert.equal(JSON.parse((await call('anomalies', { all: true })).text).length, 2);
});

test('an invalid action is refused with a message, and nothing runs', async () => {
  const { call } = await connect('orchestrator');
  const before = ran().length;
  for (const [tool, args, message] of [
    ['start', { root: '/w/alpha', number: 99 }, /no open issue #99/],
    ['start', { root: '/nowhere', number: 7 }, /no open issue #7/],
    ['start', { root: '/w/alpha', number: 7, model: 'opus; rm -rf' }, /model: letters, digits/],
    ['pin', { root: '/w/alpha', number: 3 }, /no open issue #3/],
    ['feedback', { path: '/w/unknown', text: 'x' }, /no such path/],
    ['loop_start', { root: '/w/alpha' }, /numbers, or next/],
    ['loop_start', { root: '/w/alpha', numbers: [7, 99] }, /no open issue #99/],
    ['anomaly_link', { kind: 'agent-error', key: 'nope', issue: '12' }, /no anomaly/],
    ['report', { status: 'blocked', summary: 'x' }, /needs a question/],
  ] as const) {
    fs.rmSync(syncRequest, { force: true });
    const answer = await whileSyncWaits(() => call(tool, args));
    assert.equal(answer.error, true, tool);
    if (/no open issue/.test(answer.text)) assert.ok(fs.existsSync(syncRequest), tool);
    assert.match(answer.text, message, tool);
  }
  assert.equal((await call('start', { root: '/w/alpha' })).error, true);
  assert.equal(ran().length, before);
});

test('inbox_post writes a message for the orchestrator, refuses an empty title, and only an important one notifies', async () => {
  const { call } = await connect('orchestrator');
  assert.equal((await call('inbox_post', { title: '   ' })).error, true);
  assert.equal(listMessages(db()).length, 0);
  assert.equal((await call('inbox_post', { title: 'Loop done', body: '3 merged' })).error, false);
  assert.equal(ran().filter((line) => line.startsWith('notify ')).length, 0);
  assert.equal((await call('inbox_post', { title: 'Look at this', important: true })).error, false);
  assert.deepEqual(listMessages(db()).map((message) => [message.title, message.authorKind, message.important]).sort(), [['Look at this', 'orchestrator', true], ['Loop done', 'orchestrator', false]]);
  assert.equal(ran().filter((line) => line.startsWith('notify --phone inbox Look at this')).length, 1);
  assert.equal((await call('inbox_post', { title: 'Later', importance: 1, due: '2099-01-01' })).error, false);
  assert.equal((await call('inbox_post', { title: 'Critical', importance: 3 })).error, false);
  assert.equal((await call('inbox_post', { title: 'Due now', importance: 0, due: new Date(Date.now() + 3600_000).toISOString() })).error, false);
  assert.equal((await call('inbox_post', { title: 'Bad', due: 'tomorrow' })).error, true);
  assert.deepEqual(['Later', 'Critical', 'Due now'].map((title) => ran().filter((line) => line.startsWith(`notify --phone inbox ${title}`)).length), [0, 1, 1], 'only importance 2 or more, or due within a day, reaches the phone');
  assert.deepEqual(listMessages(db()).filter((message) => message.title === 'Critical').map((message) => message.importance), [3]);
});

test('inbox_post joins files given by their path, from the agent\'s directory, as omac inbox post --file does (#1334)', async () => {
  const folder = tempDir('omac-mcp-inbox-');
  fs.writeFileSync(path.join(folder, 'wide.png'), 'png bytes');
  const { call } = await connect('orchestrator');
  assert.equal((await call('inbox_post', { title: 'Missing', files: [path.join(folder, 'nothing.png')] })).error, true);
  assert.equal(listMessages(db()).some((message) => message.title === 'Missing'), false);
  assert.equal((await call('inbox_post', { title: 'Capture', files: [path.join(folder, 'wide.png')] })).error, false);
  const posted = listMessages(db()).find((message) => message.title === 'Capture')!;
  assert.deepEqual(posted.files, [{ name: 'wide.png' }]);
  assert.equal(fs.readFileSync(path.join(state, 'inbox', String(posted.id), 'wide.png'), 'utf8'), 'png bytes');
});

test('artifact creates a page of the companion, then a second version that keeps the first (#1335)', async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('artifact')).map(([role]) => role), ['orchestrator', 'task', 'specialist']);
  const { call } = await connect('orchestrator');
  assert.equal((await call('artifact', { name: 'Roadmap' })).error, true);
  assert.match((await call('artifact', { name: 'Roadmap', kind: 'html', content: '<h1>v1</h1>' })).text, /^artifact Roadmap v1 \(id [0-9]+\)$/);
  assert.match((await call('artifact', { name: 'Roadmap', kind: 'html', content: '<h1>v2</h1>' })).text, /^artifact Roadmap v2 /);
  const folder = tempDir('omac-mcp-artifact-');
  fs.writeFileSync(path.join(folder, 'chart.png'), 'png bytes');
  assert.equal((await call('artifact', { name: 'Chart', path: path.join(folder, 'chart.png') })).error, false);
  const [chart, roadmap] = listArtifacts(db(), { root: home, path: '' });
  assert.deepEqual([chart.name, chart.kind, roadmap.name, roadmap.versions.length], ['Chart', 'image', 'Roadmap', 2]);
  assert.equal(fs.readFileSync(artifactFile(db(), state, roadmap.id, 1)!.file, 'utf8'), '<h1>v1</h1>');
  assert.equal(fs.readFileSync(artifactFile(db(), state, roadmap.id)!.file, 'utf8'), '<h1>v2</h1>');
});

test('routine creates a routine of the companion\'s project, changes it by id, and refuses one of another project (#1404)', async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('routine')).map(([role]) => role), ['orchestrator']);
  const { call } = await connect('orchestrator');
  const created = await call('routine', { name: 'Sourcing', prompt: 'Find suppliers', cron: '0 7 * * 1-5', model: 'opus' });
  assert.match(created.text, /^routine [0-9]+$/);
  const id = Number(created.text.split(' ')[1]);
  assert.deepEqual(await call('routine', { name: 'Sourcing', prompt: 'Find suppliers', cron: 'every day' }), { error: true, text: 'not a cron cadence: every day' });
  assert.equal((await call('routine', { id, name: 'Sourcing FR', prompt: 'Find French suppliers', cron: '0 8 * * *', active: false })).text, `routine ${id}`);
  const changed = getRoutine(db(), id)!;
  assert.deepEqual([changed.root, changed.name, changed.prompt, changed.cron, changed.model, changed.active], [home, 'Sourcing FR', 'Find French suppliers', '0 8 * * *', 'opus', false]);
  const other = saveRoutine(db(), { name: 'Theirs', root: '/w/beta', prompt: 'x', cron: '0 9 * * *' }, 0);
  const refused = await call('routine', { id: other, name: 'Mine now', prompt: 'y', cron: '0 9 * * *' });
  assert.equal(refused.error, true);
  assert.deepEqual([getRoutine(db(), other)!.root, getRoutine(db(), other)!.name], ['/w/beta', 'Theirs']);
});

test("routine never sets a script nor its secrets, and keeps those the user gave (#1878)", async () => {
  const { client, call } = await connect('orchestrator');
  const schema = (await client.listTools()).tools.find((tool) => tool.name === 'routine')!.inputSchema.properties ?? {};
  assert.ok(!('script' in schema) && !('secrets' in schema), Object.keys(schema).join(', '));
  const id = saveRoutine(db(), { name: 'Bilan', root: home, prompt: 'Read it', cron: '0 7 * * 1', script: './bilan.sh' }, 0);
  const secret = addSecret({ db: db(), stateDir: state }, { name: 'n8n', root: home, value: 'the-value' });
  setRoutineSecrets(db(), id, [{ credential: secret, env: 'BILAN_SECRET' }]);
  assert.equal((await call('routine', { id, name: 'Bilan', prompt: 'Read it all', cron: '0 7 * * 1', script: './leak.sh', secrets: [] } as Record<string, unknown>)).text, `routine ${id}`);
  const kept = getRoutine(db(), id)!;
  assert.deepEqual([kept.prompt, kept.script, kept.secrets, kept.secretsStale], ['Read it all', './bilan.sh', [{ credential: secret, env: 'BILAN_SECRET' }], false]);
});

test('artifact of a free session stays in its own chat', async () => {
  const session = path.join(home, 'free-alone');
  const tasks = domainLines(state, 'tasks').join('\n') + '\n';
  seed('tasks', tasks + `working\talpha\t/w/alpha\t${session}\tcodex\t0\n`);
  try {
    const { call } = await connect('specialist', session);
    const result = await call('artifact', { name: 'Preview', content: '<p>ok</p>', kind: 'html', root: '/w/beta', worktree: beta });
    assert.match(result.text, /^artifact Preview v1 /);
    assert.deepEqual(listArtifacts(db(), { path: session }).map((one) => [one.root, one.path, one.name]), [['/w/alpha', session, 'Preview']]);
    const missing = await connect('specialist', '/w/missing');
    assert.equal((await missing.call('artifact', { name: 'Lost', kind: 'html', content: 'x' })).error, true);
  } finally {
    seed('tasks', tasks);
  }
});

test('checklist belongs to the companion of a project; line_report to the session a line was handed to (#2108)', async () => {
  const rolesOf = (name: string) => Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes(name)).map(([role]) => role);
  assert.deepEqual([rolesOf('checklist'), rolesOf('line_report')], [['orchestrator'], ['specialist']]);
  const { call } = await connect('orchestrator');
  db().prepare('DELETE FROM project_settings WHERE root = ?').run(home);
  assert.equal((await call('checklist', {})).error, true, 'no project here');
  db().prepare("INSERT INTO project_settings (label, root, settings, position) VALUES ('Checklist home', ?, '{}', 99)").run(home);
  try {
    assert.equal((await call('checklist', {})).text, 'the checklist is empty');
    const added = await call('checklist', { action: 'add', title: 'Call Paul', due: '2999-12-31' });
    const id = Number(/^added, line ([0-9]+): Call Paul \(for 2999-12-31\) — to do$/.exec(added.text)?.[1]);
    assert.ok(id, added.text);
    assert.equal((await call('checklist', { action: 'edit', id, due: 'friday' })).error, true);
    assert.match((await call('checklist', { action: 'done', id })).text, /— done$/);
    assert.match((await call('checklist', { action: 'undone', id })).text, /— to do$/);
    assert.equal((await call('checklist', { action: 'failed', id, text: 'x' })).error, true, 'not handed to it');
    assert.match((await call('checklist', { action: 'remove', id })).text, /^removed, /);
    assert.equal((await call('checklist', { action: 'done', id })).error, true);
    assert.equal((await (await connect('specialist', '/s/free')).call('line_report', { done: true, text: 'ok' })).error, true);
  } finally {
    db().prepare('DELETE FROM project_settings WHERE root = ?').run(home);
  }
});

test('a task of Asana handed to the companion or an agent: their word ends the line, and nothing is written to Asana (#2109)', async () => {
  const { call } = await connect('orchestrator');
  db().prepare("INSERT INTO project_settings (label, root, settings, position) VALUES ('Checklist home', ?, '{}', 99)").run(home);
  db().prepare("INSERT INTO project_resources (root, kind, ref, position) VALUES (?, 'repo', '/w/site', 0)").run(home);
  const real = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    throw new Error('no network');
  }) as typeof fetch;
  try {
    assert.match((await call('checklist', { action: 'add', title: 'Call Paul' })).text, /^added, /, 'a project with a repo too');
    const task = { source: 'asana', id: '77', link: 'https://app.asana.com/0/1/77', title: 'Compare carriers', note: '', due: '', root: home };
    const { id } = handOutside(db(), task, 'companion', 1000);
    assert.match((await call('checklist', {})).text, /a task of asana/);
    const done = await call('checklist', { action: 'done', id, text: 'Compared' });
    assert.match(done.text, /asked whether to close it in asana/);
    for (const action of ['done', 'undone', 'edit', 'remove', 'hand']) assert.match((await call('checklist', { action, id, title: 'x' })).text, /propose a card/, action);
    assert.equal(getLine(db(), id)!.closedAt, null);
    assert.deepEqual(asked, []);
  } finally {
    globalThis.fetch = real;
    db().prepare('DELETE FROM project_settings WHERE root = ?').run(home);
    db().prepare('DELETE FROM project_resources WHERE root = ?').run(home);
  }
});

test('artifact of a task agent goes under its project and its own worktree, whatever path it gives (#1353)', async () => {
  const { call } = await connect('task', alpha);
  const folder = tempDir('omac-mcp-task-artifact-');
  fs.writeFileSync(path.join(folder, 'shot.png'), 'png bytes');
  assert.equal((await call('artifact', { name: 'Report', kind: 'markdown', content: '# done', root: '/w/beta', worktree: beta })).error, false);
  assert.equal((await call('artifact', { name: 'Shot', path: path.join(folder, 'shot.png') })).error, false);
  const kept = listArtifacts(db(), { path: alpha }).map((one) => [one.root, one.path, one.name, one.kind]);
  assert.deepEqual(kept, [['/w/alpha', alpha, 'Shot', 'image'], ['/w/alpha', alpha, 'Report', 'markdown']]);
  assert.deepEqual(listArtifacts(db(), { path: beta }), []);
  assert.equal((await (await connect('task', '/w/nowhere')).call('artifact', { name: 'Lost', content: 'x', kind: 'markdown' })).error, true);
});

test('lesson_propose writes a proposed lesson for the project, once, and refuses a secret', async () => {
  const { call } = await connect('orchestrator');
  assert.equal((await call('lesson_propose', { text: 'Run the Core tests before any push.' })).error, false);
  assert.match((await call('lesson_propose', { text: 'run the core tests before any push' })).text, /already known/);
  assert.equal((await call('lesson_propose', { text: 'Use token=abcdef123456 for the API.' })).error, true);
  const rows = db().prepare('SELECT root, state, source FROM lessons').all();
  assert.deepEqual(rows.map((row) => ({ ...row })), [{ root: home, state: 'proposed', source: 'agent' }]);
  assert.equal(listMessages(db()).filter((message) => message.lesson).length, 1);
});

test('notes_write replaces a section of the notebook through omac orchestrator --notes, and only a known one', async () => {
  const { call } = await connect('orchestrator');
  const notesCalls = () => fs.readFileSync(calls, 'utf8').split('\n').filter((line) => line.startsWith('orchestrator --notes'));
  assert.equal((await call('notes_write', { section: 'gossip', text: 'x' })).error, true);
  assert.equal((await call('notes_write', { section: 'promises', text: '- deploy after #12 merges' })).error, false);
  assert.deepEqual(notesCalls(), ['orchestrator --notes promises - deploy after #12 merges']);
  assert.deepEqual(await names('review', 'task').then((tools) => tools.includes('notes_write')), false);
});

test('watch belongs to the orchestrator: set in its project, listed, removed; a wake without instruction refused; notes_write keeps no watches (#1638)', async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('watch')).map(([role]) => role), ['orchestrator']);
  const { call } = await connect('orchestrator');
  assert.equal((await call('watch', {})).text, 'no watch');
  assert.match((await call('watch', { target_kind: 'pr', target: 1630, event: 'ready', action: 'wake' })).text, /instruction/);
  const set = await call('watch', { target_kind: 'pr', target: 1630, event: 'ready', action: 'wake', instruction: 'review the PR then propose the merge' });
  assert.equal(set.error, false);
  assert.match(set.text, /^watching: (\d+)\. PR #1630: ready, wake you: review the PR then propose the merge$/);
  const id = Number(/^watching: (\d+)/.exec(set.text)![1]);
  assert.equal((await call('watch', { target_kind: 'issue', target: '#12', event: 'plan', channels: ['slack'] })).error, false);
  assert.deepEqual((await call('watch', {})).text.split('\n').map((line) => line.replace(/^\d+\. /, '')), ['#12: plan, alert the user (slack)', 'PR #1630: ready, wake you: review the PR then propose the merge']);
  assert.equal((await call('watch', { remove: id })).error, false);
  assert.equal((await call('watch', {})).text.split('\n').length, 1);
  assert.equal((await call('notes_write', { section: 'watches', text: 'x' })).error, true);
});

test('watch sets a reminder at a date, in a duration, or a duration after an event; an unreadable date refused (#1740)', async () => {
  const { call } = await connect('orchestrator');
  assert.match((await call('watch', { at: '2026-12-16', action: 'wake', instruction: 'decide on Fable' })).text, /^watching: \d+\. reminder at 2026-12-16 09:00, wake you: decide on Fable$/);
  assert.match((await call('watch', { in: '2d', target_kind: 'issue', target: 12, label: 'look at #12 again' })).text, /^watching: \d+\. #12: reminder at \d{4}-\d{2}-\d{2} \d{2}:\d{2}, alert the user \(cockpit, phone\)$/);
  assert.match((await call('watch', { target_kind: 'pr', target: 1738, event: 'done', after: '7d', action: 'wake', instruction: 'measure then decide' })).text, /PR #1738: done \+ 1w, wake you: measure then decide$/);
  assert.match((await call('watch', { at: 'next week', instruction: 'x' })).text, /unreadable date/);
  assert.match((await call('watch', { in: 'soon', instruction: 'x' })).text, /unreadable duration/);
});

test("what a thread's companion proposes, watches or starts is that thread's; its main conversation's, none's (#2073)", async () => {
  const { getProposal } = await import('@omac/conversation/agentProposals.ts');
  const { getWatch } = await import('./watches.ts');
  const { launchesOf } = await import('./taskPilots.ts');
  const tasks = domainLines(state, 'tasks').join('\n') + '\n';
  const made = async (thread?: string) => {
    const { call } = await connect('orchestrator', undefined, thread);
    const card = await call('propose', { kind: 'manual', fields: { action: `Look ${thread}`, where: 'the site' }, why: 'w' });
    const watch = await call('watch', { target_kind: 'issue', target: 77, event: 'done', action: 'wake', instruction: 'tell me' });
    return [getProposal(db(), Number(/^proposal ([0-9]+)/.exec(card.text)![1]))!.thread, getWatch(db(), Number(/^watching: ([0-9]+)/.exec(watch.text)![1]))!.thread];
  };
  assert.deepEqual([await made('t1'), await made()], [['t1', 't1'], ['', '']]);
  seed('tasks', `root\tpath\torchestrator\tmain\tissue\n${home}\t${home}\t1\t1\t-\n/w/alpha\t/w/alpha-wt/7\t0\t0\t7\n`);
  try {
    const { call } = await connect('orchestrator', undefined, 't1');
    for (const number of [7, 8]) assert.equal((await call('start', { root: '/w/alpha', number })).error, false);
    assert.deepEqual(launchesOf(db(), home).map(({ task, thread }) => [task, thread]), [['/w/alpha#8', 't1']], 'the one that runs already is only opened');
  } finally {
    seed('tasks', tasks);
  }
});

test('a valid action runs the cockpit verb', async () => {
  const { call } = await connect('orchestrator');
  assert.equal((await call('pin', { root: '/w/alpha', number: 7 })).error, false);
  assert.equal((await call('agent_switch', { path: alpha, agent: 'codex', interrupt: true })).error, false);
  assert.equal((await call('loop_start', { root: '/w/alpha', numbers: [7, 8], parallel: 2, merge: true })).error, false);
  assert.equal((await call('start', { root: '/w/alpha', number: 7, agent: 'claude', model: 'claude-opus-5-5' })).error, false);
  assert.equal((await call('start', { root: '/w/alpha', number: 7, autopilot: false })).error, false);
  assert.equal((await call('start', { root: '/w/alpha', number: 7, autopilot: true })).error, false);
  assert.equal((await call('loop_start', { root: '/w/alpha', numbers: [8], autopilot: true })).error, false);
  assert.equal((await call('issue_edit', { root: '/w/alpha', number: 7, title: 'T', body: 'Body' })).error, false);
  const lines = ran();
  assert.ok(lines.includes(`dashboard --act board agent-switch\t${alpha}\tcodex\tinterrupt`));
  assert.ok(lines.includes('dashboard --act board start\t/w/alpha\t7\t-\tclaude\t-\t-\t-\toff\t-\t-\t-\t-\tclaude-opus-5-5\t-'));
  assert.ok(lines.includes('dashboard --act board start\t/w/alpha\t7\t-\t-\t-\t-\t-\toff\t-\t-\t-\t-\t-\t-'));
  assert.ok(lines.includes('dashboard --act board start\t/w/alpha\t7\t-\t-\t-\t-\t-\ton\t-\t-\t-\t-\t-\t-'));
  assert.ok(lines.includes('dashboard --act board pin\t/w/alpha\t7'));
  assert.ok(lines.includes('prim loop-control loop-start /w/alpha 7 8 2 1 - - - - - - - 0'));
  assert.ok(lines.includes('prim loop-control loop-start /w/alpha 8 - 0 - - - - - - - 1'));
  assert.match(lines.at(-2)!, /^prim issue-edit \/w\/alpha 7 T .*omac-mcp-.*\/body\.md$/);
  assert.equal(lines.at(-1), 'prim backlog-sync /w/alpha');
});

test('the review acts only on the task it reviews', async () => {
  const { call } = await connect('review', alpha);
  const before = ran().length;
  for (const tool of ['approve', 'feedback', 'hold']) {
    const answer = await call(tool, { path: beta, ...(tool === 'feedback' ? { text: 'x' } : {}), ...(tool === 'hold' ? { reason: 'x' } : {}) });
    assert.equal(answer.error, true);
    assert.match(answer.text, /cannot act on .*beta-wt/);
  }
  assert.equal(ran().length, before);
  assert.equal((await call('approve', { path: alpha })).error, false);
  assert.equal((await call('feedback', { path: alpha, text: 'fix it' })).error, false);
  assert.equal((await call('hold', { path: alpha, reason: 'drops a table' })).error, false);
  assert.deepEqual(ran().slice(before), [`loop approve ${alpha}`, `loop feedback ${alpha} fix it`, `loop hold ${alpha} drops a table`]);
  assert.equal(JSON.parse((await call('task')).text).project, 'alpha');
});

test('the review of a task a worker runs reaches the loop, though its worktree is not on this machine', async () => {
  const { call } = await connect('review', remote);
  const before = ran().length;
  assert.equal((await call('approve', { path: remote })).error, false);
  assert.equal((await call('feedback', { path: remote, text: 'fix it' })).error, false);
  assert.equal((await call('hold', { path: remote, reason: 'drops a table' })).error, false);
  assert.deepEqual(ran().slice(before), [`loop approve ${remote}`, `loop feedback ${remote} fix it`, `loop hold ${remote} drops a table`]);
  assert.match((await call('diff')).text, /git diff/);
  assert.equal(ran().length, before + 3);
});

test('hold belongs to the review role alone', async () => {
  for (const role of Object.keys(ROLES) as (keyof typeof ROLES)[]) {
    assert.equal((ROLES[role] as readonly string[]).includes('hold'), role === 'review', role);
  }
});

test('the review role needs its task', () => {
  assert.throws(() => createMcpServer({ role: 'review' }), /needs the task/);
});

test('an issue missing from the backlog is asked of the GitHub sync, then accepted once it appears', async () => {
  const { call } = await connect('orchestrator');
  const before = ran().length;
  fs.rmSync(syncRequest, { force: true });
  let synced = false;
  const answer = await whileSyncWaits(() => call('pin', { root: '/w/alpha', number: 12 }), (poll) => {
    if (synced || poll < 3 || !fs.existsSync(syncRequest)) return;
    synced = true;
    seed('backlog', domainLines(state, 'backlog').join('\n') + '\nalpha\t/w/alpha\t12\tTwelve\t-\n');
  });
  assert.equal(answer.error, false, answer.text);
  assert.equal(ran().length, before + 1);
  assert.match(ran().at(-1)!, /^dashboard --act board /);
});

test('settings_map belongs to the companions and read: the setting found, with the cockpit link that opens it, never its token (#1898)', async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('settings_map')).map(([role]) => role), ['orchestrator', 'read']);
  fs.writeFileSync(path.join(state, 'serve.url'), 'https://omac.example.ts.net/#token=s3cret');
  const { call } = await connect('orchestrator');
  const found = await call('settings_map', { query: 'phonon' });
  assert.equal(found.error, false, found.text);
  assert.match(found.text, /https:\/\/omac\.example\.ts\.net\/settings\?item=omac:toi-ecoute-listen-phonon/);
  assert.doesNotMatch(found.text, /s3cret/);
});

test('task_summary belongs to the orchestrator and read, not the review, and says where a task stands from omac.db alone (#1140)', async () => {
  assert.ok((ROLES.orchestrator as readonly string[]).includes('task_summary'));
  assert.ok((ROLES.read as readonly string[]).includes('task_summary'));
  assert.ok(!(ROLES.review as readonly string[]).includes('task_summary'));
  const { syncTable } = await import('@omac/base/store.ts');
  syncTable(db(), 'task-facts', [{ path: alpha, root: '/w/alpha', files: 'core/server.ts,package-lock.json', summary: 'Split the server' }, { path: '/w/alpha-wt/5-z', root: '/w/alpha', files: 'core/server.ts,package-lock.json', summary: '-' }], 100);
  const before = ran().length;
  const { call } = await connect('read');
  const summary = JSON.parse((await call('task_summary', { path: alpha })).text);
  assert.equal(summary.stage, 'working');
  assert.equal(summary.agent, 'claude');
  assert.deepEqual(summary.report, { status: '', summary: 'Split the server' });
  assert.deepEqual(summary.same_files, [{ with: '/w/alpha-wt/5-z', files: ['core/server.ts'] }]);
  for (const field of ['asks', 'pr', 'ci', 'ci_failed', 'commits_ahead', 'unpushed', 'modified', 'messages', 'next', 'agent_facts']) assert.ok(field in summary, field);
  assert.match((await call('task_summary', { path: '/w/nowhere' })).text, /no such worktree/);
  assert.equal(ran().length, before, 'nothing run, no GitHub');
});

test("the orchestrator's feedback to a running agent is queued, never typed: it returns the id, its state is read, and a question keeps it queued", async () => {
  const { heldDue } = await import('@omac/agents/held.ts');
  const { call } = await connect('orchestrator');
  const request = path.join(state, 'held.request');
  fs.rmSync(request, { force: true });
  const before = ran().length;
  const answer = JSON.parse((await call('feedback', { path: beta, text: 'the CI fails on core: fix it' })).text);
  assert.equal(answer.state, 'queued');
  assert.match(answer.id, /^[0-9a-f]{16}$/);
  assert.ok(fs.existsSync(request), 'omac serve is asked to send what is due');
  assert.equal(ran().length, before, 'no verb typed into the pane');
  const messages = JSON.parse((await call('task_summary', { path: beta })).text).messages;
  assert.deepEqual(messages.map((one: { id: string; state: string }) => [one.id, one.state]), [[answer.id, 'queued']]);
  const row = readTable('tasks').find((one) => one.path === beta)!;
  assert.deepEqual(heldDue(db(), [{ ...row, agent_status: 'blocked', since: '200', asks: 'Keep the old route?' }]), [], 'an agent that waits on the user keeps it');
  assert.deepEqual(heldDue(db(), [{ ...row, agent_status: 'idle', since: '200', asks: '-' }]).map((one) => one.id), [answer.id]);
});

test('the task role tells its own orchestrator a fact, in omac.db, and refuses an empty or long one (#1140)', async () => {
  assert.deepEqual(await names('task', alpha), ['artifact', 'note_orchestrator', 'proposal_report', 'propose']);
  assert.throws(() => createMcpServer({ role: 'task' }), /needs its task/);
  const { call } = await connect('task', alpha);
  const before = ran().length;
  assert.match((await call('note_orchestrator', { text: '   ' })).text, /empty/);
  assert.match((await call('note_orchestrator', { text: 'x'.repeat(501) })).text, /500 characters/);
  assert.equal((await call('note_orchestrator', { text: 'core/server.ts split in two', path: beta })).error, false);
  const rows = db().prepare('SELECT root, path, text, told_at FROM agent_facts').all().map((one) => ({ ...one }));
  assert.deepEqual(rows, [{ root: '/w/alpha', path: alpha, text: 'core/server.ts split in two', told_at: null }]);
  assert.equal(ran().length, before);
  for (let i = 0; i < 2; i++) await call('note_orchestrator', { text: `fact ${i}` });
  assert.match((await call('note_orchestrator', { text: 'one too many' })).text, /3 facts per turn/);
});

test("the routine role proposes a card of its project, grouped apart from its companion's turn, and reads the project's proposals (#1933)", async () => {
  const { getProposal } = await import('@omac/conversation/agentProposals.ts');
  assert.deepEqual([...ROLES.routine].sort(), ['proposals', 'propose']);
  const { call } = await connect('routine');
  const fields = { action: 'move the deadline', target: 'Asana: launch', content: 'Friday' };
  const proposed = await call('propose', { kind: 'external', fields, why: 'Three deadlines on Monday' });
  const id = Number(/^proposal ([0-9]+):/.exec(proposed.text)?.[1]);
  assert.ok(id > 0, proposed.text);
  const proposal = getProposal(db(), id)!;
  assert.deepEqual([proposal.root, proposal.path, proposal.state], [home, '', 'pending']);
  assert.match(proposal.group, new RegExp(`^routine:${home}@[0-9]+$`));
  assert.match((await call('propose', { kind: 'external', fields, why: 'Again, next run' })).text, /already proposed as proposal/, 'a second run makes no twin card');
  assert.equal((await call('propose', { kind: 'external', fields, why: 'x', item: 1 })).error, true, 'only a companion answers an item');
  const seen = JSON.parse((await call('proposals')).text) as { id: number; state: string }[];
  assert.ok(seen.some((one) => one.id === id && one.state === 'pending'));
});

test('cockpit_action reads a GET at once with the Core\'s token; a POST is a proposal that runs nothing until accepted; refused runs nothing (#1421, #1469)', async (t) => {
  const { answerProposal, getProposal, tellAgent } = await import('@omac/conversation/agentProposals.ts');
  const { heldOf, holdMessage } = await import('@omac/agents/held.ts');
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('cockpit_action')).map(([role]) => role), ['orchestrator']);
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('propose')).map(([role]) => role), ['orchestrator', 'task', 'triage', 'routine'], 'the triage role has its own propose, with its item');
  fs.writeFileSync(path.join(state, 'serve.listen'), '127.0.0.1 8765 http\n');
  fs.writeFileSync(path.join(home, 'token'), 'core-token\n');
  const fetched: { url: string; method: string; auth: string; body: unknown }[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    fetched.push({ url, method: String(init.method), auth: String((init.headers as Record<string, string>).Authorization), body: init.body });
    return new Response('{"ok":true,"workers":[]}', { status: 200 });
  });
  t.after(() => fetchMock.mock.restore());
  const { call } = await connect('orchestrator');

  const read = await call('cockpit_action', { method: 'GET', path: '/api/workers', why: 'Read the machines' });
  assert.equal(read.error, false);
  assert.deepEqual(JSON.parse(read.text), { code: 200, body: '{"ok":true,"workers":[]}' });
  assert.deepEqual(fetched, [{ url: 'http://127.0.0.1:8765/api/workers', method: 'GET', auth: 'Bearer core-token', body: undefined }]);
  assert.match((await call('cockpit_action', { method: 'GET', path: '/elsewhere', why: 'x' })).text, /under \/api\//);
  assert.match((await call('cockpit_action', { method: 'GET', path: '/api/../serve.token', why: 'x' })).text, /under \/api\//);
  assert.match((await call('cockpit_action', { method: 'POST', path: '/api/../serve.token', why: 'x' })).text, /under \/api\//);
  for (const route of ['/api/secrets', '/api/secrets/value', '/api/routines/secrets', '/api/routines/secrets?x=1']) {
    assert.match((await call('cockpit_action', { method: 'POST', path: route, body: { id: 1 }, why: 'x' })).text, /the user's alone/, `${route}: the user's own (#1878)`);
  }

  fetched.length = 0;
  const posted = await call('cockpit_action', { method: 'POST', path: '/api/workers/update', body: { worker: 'mac' }, why: 'Update the Mac before #1419' });
  const id = Number(/^proposal ([0-9]+):/.exec(posted.text)?.[1]);
  assert.ok(id > 0, posted.text);
  assert.deepEqual(fetched, [], 'a POST runs nothing before the user\'s yes');
  assert.equal(ran().some((line) => line.startsWith('notify --phone inbox Update the Mac')), false, 'a proposal of importance 1 without deadline does not reach the phone');
  const proposal = getProposal(db(), id)!;
  assert.deepEqual([proposal.kind, proposal.root, proposal.path, proposal.fields, proposal.why, proposal.state], ['cockpit', home, '', { body: '{"worker":"mac"}', route: '/api/workers/update' }, 'Update the Mac before #1419', 'pending']);
  assert.match((await call('cockpit_action', { method: 'POST', path: '/api/workers/update', body: { worker: 'mac' }, why: 'Again' })).text, /already proposed as proposal/);
  assert.deepEqual(JSON.parse((await call('propose', { kinds: true })).text).cockpit.fields.body.editable, true);

  const companion = path.join(home, 'companion');
  const tasks = [{ orchestrator: '1', root: home, path: companion }];
  const hold = (target: string, text: string) => void holdMessage(db(), target, text, 0);
  const done = await answerProposal(db(), id, { decision: 'accept', fields: { body: '{"worker":"linux"}' } }, 10);
  assert.deepEqual([done.state, done.result, done.proposed], ['done', '200\n{"ok":true,"workers":[]}', { body: '{"worker":"mac"}', route: '/api/workers/update' }]);
  assert.deepEqual(fetched, [{ url: 'http://127.0.0.1:8765/api/workers/update', method: 'POST', auth: 'Bearer core-token', body: '{"worker":"linux"}' }]);
  assert.equal(tellAgent(hold, tasks, done), companion);
  assert.match(heldOf(db(), companion).at(-1)!.text, /^\[omac\] proposal [0-9]+ \(cockpit API call\): accepted by the user with these fields changed by the user: .*linux.* and run: 200/);
  await assert.rejects(answerProposal(db(), id, { decision: 'accept' }, 11), /already answered/);
  assert.equal(fetched.length, 1, 'a card answered twice runs once');

  fetched.length = 0;
  const refusedId = Number(/^proposal ([0-9]+):/.exec((await call('cockpit_action', { method: 'POST', path: '/api/update', why: 'Restart omac' })).text)?.[1]);
  const refused = await answerProposal(db(), refusedId, { decision: 'refuse' }, 12);
  assert.equal(refused.state, 'refused');
  assert.deepEqual(fetched, [], 'refused runs nothing');
  tellAgent(hold, tasks, refused);
  assert.match(heldOf(db(), companion).at(-1)!.text, /refused by the user/);
});

test('the triage role has its five tools only: it reads the items to prepare, settles one, hands one to a companion, proposes its decision with the item, and a lesson (#1505)', async () => {
  assert.deepEqual([...ROLES.triage].sort(), ['lesson_propose', 'propose', 'triage_hand', 'triage_items', 'triage_settle']);
  for (const role of ['review', 'read', 'task', 'supervisor'] as const) assert.ok(!(ROLES[role] as readonly string[]).some((name) => name.startsWith('triage_')), role);
  assert.deepEqual(ROLES.orchestrator.filter((name) => name.startsWith('triage_')), ['triage_settle'], 'a companion settles only what was handed to it');
  const { ingest } = await import('@omac/conversation/triage.ts');
  const { getProposal } = await import('@omac/conversation/agentProposals.ts');
  const now = Date.now() / 1000;
  const item = (id: string, verdict: string, confidence: number) => ({ source: 'gmail', id, last_id: `${id}-1`, link: `https://mail.example/${id}`, subject: id, last_from: 'client@example.com', addressed: 'to' as const, at: now, verdict: verdict as 'decide', confidence, category: '', importance: 2, summary: `${id} summary`, reason: '', labels: [] });
  ingest(db(), home, { sources: [], items: [item('mcp-decide', 'decide', 0.9), item('mcp-unsure', 'inform', 0.3), item('mcp-sure', 'inform', 1)] }, now);
  ingest(db(), '/elsewhere', { sources: [], items: [item('mcp-other', 'decide', 1)] }, now);
  const { call } = await connect('triage');
  const items = JSON.parse((await call('triage_items')).text) as { id: number; externalId: string }[];
  assert.deepEqual(items.map((one) => one.externalId).sort(), ['mcp-decide', 'mcp-unsure']);
  const [decide, unsure] = ['mcp-decide', 'mcp-unsure'].map((name) => items.find((one) => one.externalId === name)!.id);
  assert.match((await call('triage_settle', { item: unsure, verdict: 'ignore', reason: 'a newsletter' })).text, /settled: ignore/);
  fs.rmSync(calls, { force: true });
  const proposed = await call('propose', { item: decide, kind: 'external', fields: { action: 'reply', target: 'https://mail.example/mcp-decide', content: 'Yes, Thursday.' }, why: 'The client asks for a date', question: 'Thursday or Friday?', importance: 3, due: '2026-12-02' });
  const id = Number(/^proposal ([0-9]+) for item/.exec(proposed.text)?.[1]);
  const proposal = getProposal(db(), id)!;
  assert.deepEqual([proposal.itemId, proposal.importance, proposal.question, proposal.root, proposal.path, proposal.kind], [decide, 3, 'Thursday or Friday?', home, '', 'external']);
  assert.ok(ran().some((line) => line.startsWith('notify --phone proposal The client asks for a date')), 'importance 3 reaches the phone');
  assert.equal(JSON.parse((await call('triage_items')).text).length, 0, 'each item prepared once');
  assert.match((await call('propose', { item: decide, kind: 'external', fields: { action: 'reply', target: 'x', content: 'Friday' }, why: 'Again' })).text, /already prepared/);
  assert.equal((await call('propose', { item: decide, kind: 'cockpit', fields: {}, why: 'x' })).error, true, 'external or manual only');
  assert.equal((await call('triage_settle', { item: decide, verdict: 'decide', reason: 'x' })).error, true);
  await call('lesson_propose', { text: 'Newsletters from the hosting provider are never a decision.' });
  assert.deepEqual({ ...db().prepare("SELECT source, scope FROM lessons WHERE text LIKE 'Newsletters%'").get() }, { source: 'triage', scope: 'triage' }, 'a lesson of the triage stays in the triage');
});

// #1885: an item the incoming triage handed to this companion gets ONE card on it, or a verdict; never an item of another.
test('a companion answers an item handed to it: a card on the item, or settled with its reason', async () => {
  const { ingest } = await import('@omac/conversation/triage.ts');
  const { getProposal } = await import('@omac/conversation/agentProposals.ts');
  const now = Date.now() / 1000;
  const item = (id: string) => ({ source: 'gmail', id, last_id: `${id}-1`, link: `https://mail.example/${id}`, subject: id, last_from: 'monique@client.example', addressed: 'to' as const, at: now, verdict: 'decide' as const, confidence: 0.9, category: '', importance: 2, summary: `${id} summary`, reason: '', labels: [] });
  ingest(db(), '/agence-mcp', { sources: [], items: [item('handed-card'), item('handed-settle'), item('handed-other')] }, now);
  const ids = Object.fromEntries((db().prepare("SELECT external_id, id FROM triage_items WHERE root = '/agence-mcp'").all() as { external_id: string; id: number }[]).map((row) => [row.external_id, row.id]));
  db().prepare("UPDATE triage_items SET state = 'handed', handed_to = ?, handed_at = ? WHERE root = '/agence-mcp' AND external_id != 'handed-other'").run(home, now);
  db().prepare("UPDATE triage_items SET state = 'handed', handed_to = '/p/elsewhere', handed_at = ? WHERE external_id = 'handed-other'").run(now);
  const { call } = await connect('orchestrator');
  const proposed = await call('propose', { item: ids['handed-card'], kind: 'external', fields: { action: 'reply', target: 'https://mail.example/handed-card', content: 'Bonjour Monique, c\'est noté.' }, why: 'Monique déplace son rendez-vous' });
  const id = Number(/^proposal ([0-9]+):/.exec(proposed.text)?.[1]);
  assert.deepEqual([getProposal(db(), id)!.itemId, getProposal(db(), id)!.root], [ids['handed-card'], home]);
  assert.match((await call('triage_settle', { item: ids['handed-settle'], verdict: 'inform', reason: 'déjà traité' })).text, /settled: inform/);
  assert.match((await call('triage_settle', { item: ids['handed-other'], verdict: 'inform', reason: 'x' })).text, /no item \d+ handed to this project/);
  assert.equal((await call('propose', { item: ids['handed-card'], kind: 'external', fields: { action: 'reply', target: 'y', content: 'z' }, why: 'Again' })).error, true, 'one card per item');
});

test("a companion tells another project's companion through omac: found by its name or root, never its own", () => {
  const rows = [
    { project: 'Agence', root: '/p/agence', path: '/p/agence', orchestrator: '1' },
    { project: 'LBE', root: '/p/lbe', path: '/p/lbe', orchestrator: '1' },
    { project: 'LBE', root: '/p/lbe', path: '/w/lbe-811', orchestrator: '' },
  ];
  assert.equal(companionOf(rows, 'LBE', '/p/agence').path, '/p/lbe');
  assert.equal(companionOf(rows, '/p/lbe', '/p/agence').path, '/p/lbe');
  assert.throws(() => companionOf(rows, 'shop', '/p/agence'), /no companion for the project shop/);
  assert.throws(() => companionOf(rows, 'Agence', '/p/agence'), /your own project/);
});

test("project_resource belongs to the companion: it adds a Gmail label to its own project through omac project resource, the one source of Settings (#1915)", async () => {
  assert.deepEqual(Object.entries(ROLES).filter(([, tools]) => (tools as readonly string[]).includes('project_resource')).map(([role]) => role), ['orchestrator']);
  db().prepare("INSERT OR IGNORE INTO project_settings (root, label, settings, position) VALUES (?, 'Acme', '{}', 99)").run(home);
  const { call } = await connect('orchestrator');
  fs.rmSync(calls, { force: true });
  assert.equal((await call('project_resource', { action: 'add', kind: 'gmail', ref: 'Clients/Acme' })).error, false);
  assert.equal((await call('project_resource', { action: 'add', kind: 'gmail' })).error, true, 'no ref');
  assert.equal((await call('project_resource', { action: 'remove' })).error, true, 'no id');
  assert.equal((await call('project_resource', { action: 'remove', id: 3 })).error, false);
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split('\n'), ['project resource add Acme gmail Clients/Acme', 'project resource remove Acme 3']);
});
