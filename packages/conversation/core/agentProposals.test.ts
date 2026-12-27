import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, migrate } from '@omac/base/db.ts';
import { addSecret, addTokenCredential } from './credentials.ts';
import { saveRoutine, setRoutineSecrets } from './routines.ts';
import { DIRECT, SELF_RESULT, SLACK_BOT_ONLY, slackChannelOf, slackThreadOf, acceptGroup, acceptGroupSoon, actOutcome, answerProposal, answerProposalSoon, answerText, getProposal, listProposals, omacCard, projectProposals, propose, registerProposalKind, reportHanded, quietAnswer, setConnectorRun, setProposalGate, settleInterrupted, tellAgent, type Direct, type Fields, type Interrupted, type Proposal } from './agentProposals.ts';

const acted: [string, Direct, Fields][] = [];
let actAnswer = { code: 0, out: '{"ok": true, "result": "done"}' };
setConnectorRun(async (root, direct, fields) => {
  acted.push([root, direct, fields]);
  return actAnswer;
});

const ran: Fields[] = [];
let failNext = '';
registerProposalKind('stub-ticket', {
  title: 'ticket',
  fields: { project: { label: 'Project', required: true }, title: { label: 'Title', editable: true, required: true }, notes: { label: 'Notes', editable: true, multiline: true } },
  check: (fields) => ({ ...fields, title: fields.title.trim() }),
  run: async (fields) => {
    if (failNext) {
      const reason = failNext;
      failNext = '';
      throw new Error(reason);
    }
    ran.push(fields);
    return { ok: true, result: `created ${fields.title}` };
  },
});

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
const ticket = (db: DatabaseSync, title: string, group = 'w@1') => propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title }, why: 'The mail asks for it', root: '/shop', path: '/w/1', source: 'From: client', group }, 100);

test('a proposal changed by the user runs with its new fields, the proposed ones kept, once only', async () => {
  const db = memory();
  ran.length = 0;
  const id = ticket(db, 'Call the client');
  assert.deepEqual([getProposal(db, id)!.state, ran.length], ['pending', 0]);
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { project: 'Other' } }, 200), /project cannot be changed/);
  const done = await answerProposal(db, id, { decision: 'accept', fields: { title: ' Call the client on Monday ' }, by: 'ann' }, 200);
  assert.deepEqual([done.state, done.result, done.by, done.answered, done.fields.title, done.proposed?.title], ['done', 'created Call the client on Monday', 'ann', 200, 'Call the client on Monday', 'Call the client']);
  assert.deepEqual(ran, [{ project: 'Ops', title: 'Call the client on Monday' }]);
  await assert.rejects(answerProposal(db, id, { decision: 'accept' }, 201), /already answered/);
  assert.equal(ran.length, 1);
});

test('a failed run is kept with its reason and goes back to the agent; a refusal runs nothing', async () => {
  const db = memory();
  ran.length = 0;
  failNext = 'the tracker is down';
  const failed = await answerProposal(db, ticket(db, 'A'), { decision: 'accept' }, 200);
  assert.deepEqual([failed.state, failed.result, failed.proposed], ['failed', 'the tracker is down', null]);
  const told: [string, string][] = [];
  assert.equal(tellAgent((target, text) => told.push([target, text]), [], failed), '/w/1');
  const refused = await answerProposal(db, ticket(db, 'B'), { decision: 'refuse' }, 300);
  assert.equal(refused.state, 'refused');
  assert.equal(tellAgent((target, text) => told.push([target, text]), [{ orchestrator: '1', root: '/shop', path: '/w/companion' }], { ...refused, path: '' }), '/w/companion');
  assert.match(told[0][1], /accepted by the user, its run failed: the tracker is down/);
  assert.match(told[1][1], /refused by the user/);
  assert.equal(ran.length, 0);
});

test("a bot's write outside omac: nothing runs on accept, its companion is told to do it as the user changed it", async () => {
  const db = memory();
  const id = propose(db, { kind: 'external', fields: { action: 'send the mail', target: 'Gmail, to the client', content: 'Hello' }, why: 'The client waits since Monday', root: '/omap' }, 100);
  const done = await answerProposal(db, id, { decision: 'accept', fields: { content: 'Hello, see you Thursday' } }, 200);
  assert.deepEqual([done.state, done.fields.content, done.proposed?.content], ['done', 'Hello, see you Thursday', 'Hello']);
  await assert.rejects(answerProposal(db, propose(db, { kind: 'external', fields: { action: 'close X', target: 'Asana' }, why: 'w', root: '/omap' }, 100), { decision: 'accept', fields: { target: 'Gmail' } }, 200), /target cannot be changed/);
  const told: [string, string][] = [];
  assert.equal(tellAgent((target, text) => told.push([target, text]), [{ orchestrator: '1', root: '/omap', path: '/omap' }], done), '/omap');
  assert.match(told[0][1], /accepted by the user with these fields changed by the user: .*see you Thursday.* and run: do it now yourself, exactly as accepted/);
  assert.throws(() => propose(db, { kind: 'external', fields: { action: 'x' }, why: 'w', root: '/omap' }, 100), /external needs target/);
});

test('a mail, an Asana change and a Slack reply carry their form: refused without what they need, an edit keeps what was proposed', async () => {
  const db = memory();
  const mail = { to: 'ann@example.com', subject: 'The revised quote', body: 'Hello Ann,\n\nHere it is.' };
  assert.throws(() => propose(db, { kind: 'mail', fields: { ...mail, to: '' }, why: 'w', root: '/r' }, 100), /mail needs to/);
  assert.throws(() => propose(db, { kind: 'mail', fields: { to: mail.to, body: mail.body }, why: 'w', root: '/r' }, 100), /mail needs subject/);
  assert.throws(() => propose(db, { kind: 'mail', fields: { ...mail, to: 'ann' }, why: 'w', root: '/r' }, 100), /to: e-mail addresses/);
  const id = propose(db, { kind: 'mail', fields: mail, why: 'Camille waits for it', root: '/r' }, 100);
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { cc: 'nope' } }, 200), /cc: e-mail addresses/);
  const sent = await answerProposal(db, id, { decision: 'accept', fields: { body: 'Hello Ann,\n\nHere it is, see you Thursday.' } }, 200);
  assert.deepEqual([sent.state, sent.proposed?.body, sent.fields.body], ['done', mail.body, 'Hello Ann,\n\nHere it is, see you Thursday.']);
  assert.deepEqual(sent.say, { key: 'proposal.say.draft', params: { to: 'ann@example.com', title: 'The revised quote', where: '' } });

  const changes = { due: ['Dec 5', 'Dec 12'], assignee: ['Léa', 'Marc'] };
  assert.throws(() => propose(db, { kind: 'asana', fields: { task: 'https://app.asana.com/0/1/2' }, why: 'w', root: '/r' }, 100), /asana needs changes or comment/);
  assert.throws(() => propose(db, { kind: 'asana', fields: { task: 'https://app.asana.com/0/1/2', changes: '{"due":"Dec 12"}' }, why: 'w', root: '/r' }, 100), /changes: /);
  const asana = getProposal(db, propose(db, { kind: 'asana', fields: { task: 'https://app.asana.com/0/1/2', changes, comment: 'Moved after the review' }, why: 'w', root: '/r' }, 100))!;
  assert.deepEqual(JSON.parse(asana.fields.changes), changes);
  assert.deepEqual(asana.say, { key: 'proposal.say.asana_change', params: { fields: 'due, assignee' } });
  await assert.rejects(answerProposal(db, asana.id, { decision: 'accept', fields: { changes: '{}' } }, 200), /changes cannot be changed/);

  assert.throws(() => propose(db, { kind: 'slack', fields: { channel: '#projet', thread: 'https://x.slack.com/archives/C1/p1' }, why: 'w', root: '/r' }, 100), /slack needs text/);
  const slack = await answerProposal(db, propose(db, { kind: 'slack', fields: { channel: '#projet', text: 'Done, deployed.' }, why: 'w', root: '/r' }, 100), { decision: 'accept' }, 200);
  assert.match(answerText(slack), /\(Slack message\): accepted by the user and done by omac: done\. Nothing to do\.$/);
  assert.match(answerText(getProposal(db, id)!), /changed by the user: .*see you Thursday.* and done by omac: done\. Nothing to do\.$/);
  assert.ok(propose(db, { kind: 'external', fields: { action: 'send', target: 'Gmail', content: 'Hello' }, why: 'still taken', root: '/r' }, 100) > 0);
});

test('an action for the user runs nothing: done, or the user will not do it; its steps are not edited', async () => {
  const db = memory();
  ran.length = 0;
  const fields = { action: 'Sign in to the old account', where: 'hosting console', steps: '1. Open the console\n2. Sign in' };
  const id = propose(db, { kind: 'manual', fields, why: 'It is disabled on Friday', root: '/r' }, 100);
  await assert.rejects(answerProposal(db, id, { decision: 'accept', fields: { steps: '1. Sign in' } }, 200), /steps cannot be changed/);
  const done = await answerProposal(db, id, { decision: 'accept' }, 200);
  assert.deepEqual([done.state, done.result, done.handed, done.say?.key, ran.length], ['done', 'done by the user', '', 'proposal.say.manual', 0]);
  assert.match(answerText(done), /: done by the user\.$/);
  const refused = await answerProposal(db, propose(db, { kind: 'manual', fields: { action: 'Add Bob to the team', where: 'Vercel' }, why: 'w', root: '/r' }, 100), { decision: 'refuse' }, 200);
  assert.match(answerText(refused), /\(action for the user\): the user will not do it\.$/);
  assert.throws(() => propose(db, { kind: 'manual', fields: { action: 'x' }, why: 'w', root: '/r' }, 100), /manual needs where/);
});

// #1857: an action for the user handed to the agent that proposed it: with the agent, then done by it or handed back with why.
test('an action for the user handed to the agent: with it, then done by it or back to the user with the reason', async () => {
  const db = memory();
  const fields = { action: 'Check the GA4 tag', where: 'Addingwell', steps: '1. Open the container' };
  const cases: { report: { done: boolean; text: string }; state: string; handed: string; result: string }[] = [
    { report: { done: true, text: 'tag checked: it fires on purchase' }, state: 'done', handed: 'agent_done', result: 'tag checked: it fires on purchase' },
    { report: { done: false, text: 'the sign-in asks for a 2FA code' }, state: 'pending', handed: 'returned', result: 'the sign-in asks for a 2FA code' },
  ];
  for (const [index, one] of cases.entries()) {
    const id = propose(db, { kind: 'manual', fields: { ...fields, action: `${fields.action} ${index}` }, why: 'w', root: '/r', path: '/w/1' }, 100);
    const sent = await answerProposal(db, id, { decision: 'agent' }, 200);
    assert.deepEqual([sent.state, sent.handed, sent.by], ['accepted', 'agent', 'user']);
    assert.match(answerText(sent), new RegExp(`^proposal ${id} \\(action for the user\\): the user hands it to you: do it yourself with your tools .*Addingwell.*, then call proposal_report with done or why you can't\\.$`));
    const held: [string, string, boolean][] = [];
    assert.equal(tellAgent((target, text, quiet) => held.push([target, text, quiet]), [], sent), '/w/1');
    assert.equal(held[0][2], false);
    assert.throws(() => reportHanded(db, id, '/other', one.report, 300), /no action handed to you/);
    const reported = reportHanded(db, id, '/r', one.report, 300);
    assert.deepEqual([reported.state, reported.handed, reported.result, reported.by], [one.state, one.handed, one.result, 'agent']);
    assert.throws(() => reportHanded(db, id, '/r', one.report, 400), /no action handed to you/);
  }
  assert.throws(() => reportHanded(db, propose(db, { kind: 'manual', fields: { ...fields, action: 'x' }, why: 'w', root: '/r' }, 100), '/r', { done: true, text: 'done' }, 300), /no action handed to you/);
  const returned = listProposals(db).find((one) => one.handed === 'returned')!;
  assert.equal((await answerProposal(db, returned.id, { decision: 'accept' }, 500)).handed, '');
  const mail = propose(db, { kind: 'mail', fields: { to: 'a@b.c', subject: 'S', body: 'B' }, why: 'w', root: '/r' }, 100);
  await assert.rejects(answerProposal(db, mail, { decision: 'agent' }, 200), /only an action for the user/);
  assert.equal(getProposal(db, mail)!.handed, '');
});

test("a proposal's question: the user's reply is kept and told to the agent; without one, the answer is as before", async () => {
  const db = memory();
  ran.length = 0;
  const asked = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Q' }, why: 'w', root: '/r', question: ' Which week? ' }, 100);
  assert.deepEqual([getProposal(db, asked)!.question, getProposal(db, asked)!.reply], ['Which week?', '']);
  const done = await answerProposal(db, asked, { decision: 'accept', reply: ' The next one ' }, 200);
  assert.deepEqual([done.state, done.reply], ['done', 'The next one']);
  assert.equal(answerText(done), `proposal ${asked} (ticket): accepted by the user and run: created Q The user's reply to your question "Which week?": The next one`);
  const refused = await answerProposal(db, propose(db, { kind: 'manual', fields: { action: 'a', where: 'b' }, why: 'w', root: '/r', question: 'Now?' }, 100), { decision: 'refuse', reply: 'Never' }, 200);
  assert.match(answerText(refused), /the user will not do it\. The user's reply to your question "Now\?": Never$/);
  const plain = await answerProposal(db, ticket(db, 'Plain'), { decision: 'accept' }, 200);
  assert.deepEqual([plain.question, plain.reply], ['', '']);
  assert.equal(answerText(plain), `proposal ${plain.id} (ticket): accepted by the user and run: created Plain`);
});

test('the same action proposed again while it waits, or once refused, is refused; another project or a failed one is not', async () => {
  const db = memory();
  const id = ticket(db, 'Call the client');
  assert.throws(() => ticket(db, 'Call the client '), /already proposed as proposal [0-9]+ \(waiting/);
  await answerProposal(db, id, { decision: 'refuse' }, 200);
  assert.throws(() => ticket(db, 'Call the client'), /refused by the user/);
  assert.ok(propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Call the client' }, why: 'x', root: '/other' }, 300) > 0);
  assert.throws(() => propose(db, { kind: 'nothing', fields: {}, why: 'x', root: '/shop' }, 300), /kind: one of/);
  assert.throws(() => propose(db, { kind: 'stub-ticket', fields: { project: 'Ops' }, why: 'x', root: '/shop' }, 300), /needs title/);
  assert.throws(() => propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'x', due: 'now' }, why: 'x', root: '/shop' }, 300), /no field due/);
  assert.throws(() => propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'x' }, why: ' ', root: '/shop' }, 300), /why/);
});

test("a routine reads its project's waiting proposals and those refused in the last 30 days, newest first (#1933)", async () => {
  const db = memory();
  const day = 86400;
  const old = ticket(db, 'Refused long ago');
  await answerProposal(db, old, { decision: 'refuse', reply: 'no' }, 200);
  const refused = ticket(db, 'Refused lately');
  await answerProposal(db, refused, { decision: 'refuse', reply: 'not now' }, 40 * day);
  const done = ticket(db, 'Done');
  await answerProposal(db, done, { decision: 'accept' }, 40 * day);
  const waiting = ticket(db, 'Waiting');
  propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Elsewhere' }, why: 'x', root: '/other' }, 100);
  const seen = projectProposals(db, '/shop', 45 * day);
  assert.deepEqual(seen.map((one) => [one.id, one.state, one.fields.title, one.reply]), [[waiting, 'pending', 'Waiting', ''], [refused, 'refused', 'Refused lately', 'not now']]);
  assert.deepEqual(Object.keys(seen[0]).sort(), ['answered', 'created', 'fields', 'id', 'kind', 'question', 'reply', 'state', 'why']);
});

test('an agent asks for a secret on a card its turn never accepts: the card is done once the user created it, and the agent is told so, never its value (#1878)', async (t) => {
  const db = memory();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-secret-card-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const asked = propose(db, { kind: 'secret', fields: { name: 'RAPPORT_KEY', usage: 'Signs the calls to n8n', where: 'n8n › Credentials', routine: 'Report', env: 'RAPPORT_KEY' }, why: 'The script needs it', root: '/shop', path: '/shop', source: '', group: 'w@7' }, 100);
  const first = ticket(db, 'One', 'w@7');
  assert.deepEqual((await acceptGroup(db, 'w@7', 'ann', 150)).map((one) => one.id), [first], 'the turn is accepted without the secret');
  assert.equal(getProposal(db, asked)!.state, 'pending');
  await assert.rejects(acceptGroup(db, 'w@7', 'ann', 160), /nothing waits/);
  assert.match((await answerProposal(db, asked, { decision: 'accept' }, 170)).result, /not created yet/);
  const id = addSecret({ db, stateDir }, { name: 'RAPPORT_KEY', root: '/shop', value: 'the-secret-value' });
  const routine = saveRoutine(db, { name: 'Report', root: '/shop', prompt: 'Report', cron: '0 8 * * *', script: './report.sh' }, 180);
  setRoutineSecrets(db, routine, [{ credential: id, env: 'RAPPORT_KEY' }]);
  const done = await answerProposal(db, asked, { decision: 'retry' }, 190);
  assert.equal(done.state, 'done');
  assert.equal(done.result, 'the user created the secret RAPPORT_KEY, given to the routine Report as RAPPORT_KEY; its value is never shown to an agent');
  assert.ok(!answerText(done).includes('the-secret-value'));
});

test('what an agent proposed in one turn is accepted at once; what was answered already is left', async () => {
  const db = memory();
  ran.length = 0;
  const first = ticket(db, 'One');
  const second = ticket(db, 'Two');
  const third = ticket(db, 'Three');
  const other = ticket(db, 'Other turn', 'w@2');
  await answerProposal(db, second, { decision: 'refuse' }, 150);
  const accepted = await acceptGroup(db, 'w@1', 'ann', 200);
  assert.deepEqual(accepted.map((one) => [one.id, one.state]), [[first, 'done'], [third, 'done']]);
  assert.deepEqual(ran.map((one) => one.title), ['One', 'Three']);
  assert.equal(getProposal(db, other)!.state, 'pending');
  await assert.rejects(acceptGroup(db, 'w@1', 'ann', 300), /nothing waits/);
  assert.deepEqual(listProposals(db).map((one) => one.id), [first, second, third, other]);
});

// A run held until the test lets it go: a task card's start that lasts minutes (#1703).
let letGo: () => void = () => {};
registerProposalKind('stub-slow', {
  title: 'slow start',
  fields: { title: { label: 'Title', required: true } },
  check: (fields) => fields,
  run: async (fields) => {
    await new Promise<void>((resolve) => (letGo = resolve));
    return { ok: true, result: `started ${fields.title}` };
  },
});

test('an accepted card is answered once recorded, accepted while it runs, done when its run ends (#1703)', async () => {
  const db = memory();
  const slow = (title: string) => propose(db, { kind: 'stub-slow', fields: { title }, why: 'w', root: '/shop', path: '/w/1', source: '', group: 'w@9' }, 100);
  const id = slow('#12');
  const { proposal, ran } = answerProposalSoon(db, id, { decision: 'accept', by: 'ann' }, 200);
  assert.deepEqual([proposal.state, proposal.by, getProposal(db, id)!.state], ['accepted', 'ann', 'accepted']);
  assert.throws(() => answerProposalSoon(db, id, { decision: 'accept' }, 201), /already answered/);
  letGo();
  assert.deepEqual([(await ran).state, (await ran).result, getProposal(db, id)!.state], ['done', 'started #12', 'done']);
  const refused = answerProposalSoon(db, slow('#13'), { decision: 'refuse' }, 300);
  assert.equal((await refused.ran).state, 'refused');

  const [first, second] = [slow('#14'), slow('#15')];
  const group = acceptGroupSoon(db, 'w@9', 'ann', 400);
  assert.deepEqual(group.proposals.map((one) => [one.id, one.state]), [[first, 'accepted'], [second, 'accepted']]);
  letGo();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([getProposal(db, first)!.state, getProposal(db, second)!.state], ['done', 'accepted']);
  letGo();
  assert.deepEqual((await group.ran).map((one) => one.state), ['done', 'done']);
});

test('the cards of the cockpit_action calls move into the proposals with their ids', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'migrations-'));
  try {
    for (const name of fs.readdirSync(MIGRATIONS).filter((one) => one < '077.sql')) fs.copyFileSync(path.join(MIGRATIONS, name), path.join(folder, name));
    const db = new DatabaseSync(':memory:');
    migrate(db, folder);
    db.exec(`INSERT INTO cockpit_actions (id, root, method, route, body, why, state, code, answer, created, answered) VALUES
      (7, '/x', 'POST', '/api/update', '', 'Restart', 'pending', NULL, '', 1, NULL),
      (9, '/x', 'POST', '/api/workers/update', '{"worker":"mac"}', 'Update', 'done', 200, '{"ok":true}', 2, 3)`);
    fs.copyFileSync(path.join(MIGRATIONS, '077.sql'), path.join(folder, '077.sql'));
    migrate(db, folder);
    assert.deepEqual([getProposal(db, 7)!.kind, getProposal(db, 7)!.state, getProposal(db, 7)!.fields], ['cockpit', 'pending', { route: '/api/update', body: '' }]);
    assert.deepEqual([getProposal(db, 9)!.state, getProposal(db, 9)!.result, getProposal(db, 9)!.ranAt], ['done', '200\n{"ok":true}', 3]);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'cockpit_actions'").get(), undefined);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a proposal says in one sentence what it will do: a known tool's usual fields, else its action and where", () => {
  const db = memory();
  const asana = propose(db, { kind: 'external', fields: { action: 'mcp__claude_ai_Asana__asana_create_task', target: 'Website', content: '{"name":"Fix the checkout total","projects":["Website"]}' }, why: 'Client bug', root: '/r', path: '', group: 'g' }, 1);
  const mail = propose(db, { kind: 'external', fields: { action: 'gmail_send_message', target: 'client', content: '{"to":["ann@example.com"],"subject":"The fix ships tonight"}' }, why: 'Tell them', root: '/r', path: '', group: 'g' }, 1);
  const other = propose(db, { kind: 'external', fields: { action: 'notion_update_page', target: 'Roadmap', content: 'plain text' }, why: 'Keep it current', root: '/r', path: '', group: 'g' }, 1);
  assert.deepEqual(getProposal(db, asana)!.say, { key: 'proposal.say.asana_task', params: { where: 'Website', title: 'Fix the checkout total', project: 'Website' } });
  assert.deepEqual(getProposal(db, mail)!.say, { key: 'proposal.say.mail', params: { where: 'client', title: 'The fix ships tonight', to: 'ann@example.com' } });
  assert.deepEqual(getProposal(db, other)!.say, { key: 'proposal.say.external', params: { where: 'Roadmap', title: '', action: 'notion update page' } });
  assert.equal(getProposal(db, propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'x' }, why: 'w', root: '/r', path: '', group: 'g' }, 1))!.say, null);
});

test('a proposal keeps the importance and deadline its agent gave, 1 and none when it gave nothing', () => {
  const db = memory();
  const plain = ticket(db, 'Plain');
  const urgent = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Urgent' }, why: 'Due today', root: '/shop', importance: 3, dueAt: 9000 }, 100);
  assert.deepEqual([getProposal(db, plain)!.importance, getProposal(db, plain)!.dueAt], [1, null]);
  assert.deepEqual(listProposals(db).filter((one) => one.id === urgent).map((one) => [one.importance, one.dueAt]), [[3, 9000]]);
});

test('a proposal names the triage item it decides: one waits per item, a newer one replaces it, other projects and items left', async () => {
  const db = memory();
  const plain = ticket(db, 'Plain');
  const first = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Reply v1' }, why: 'w', root: '/shop', itemId: 7, importance: 2, dueAt: 500 }, 100);
  const elsewhere = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Reply v1' }, why: 'w', root: '/other', itemId: 7 }, 100);
  const otherItem = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Other' }, why: 'w', root: '/shop', itemId: 8 }, 100);
  assert.deepEqual([getProposal(db, plain)!.itemId, getProposal(db, first)!.itemId, getProposal(db, first)!.importance, getProposal(db, first)!.dueAt], [null, 7, 2, 500]);
  const second = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Reply v2' }, why: 'w', root: '/shop', itemId: 7 }, 200);
  assert.deepEqual([getProposal(db, first)!.state, getProposal(db, first)!.by, getProposal(db, first)!.result, getProposal(db, first)!.answered], ['replaced', 'triage', `replaced by proposal ${second}`, 200]);
  assert.deepEqual([elsewhere, otherItem, second].map((id) => getProposal(db, id)!.state), ['pending', 'pending', 'pending']);
  await assert.rejects(answerProposal(db, first, { decision: 'accept' }, 300), /already answered/);
  assert.equal(ran.some((fields) => fields.title === 'Reply v1'), false);
});

test('an item keeps one waiting proposal per kind: a reply beside the task, a newer reply replacing only the reply', () => {
  const db = memory();
  const task = propose(db, { kind: 'stub-ticket', fields: { project: 'Ops', title: 'Investigate the bug' }, why: 'w', root: '/shop', itemId: 9 }, 100);
  const reply = propose(db, { kind: 'mail', fields: { to: 'ann@example.com', subject: 'Re: bug', body: 'We are looking' }, why: 'w', root: '/shop', itemId: 9 }, 110);
  assert.deepEqual([task, reply].map((id) => getProposal(db, id)!.state), ['pending', 'pending']);
  const newer = propose(db, { kind: 'mail', fields: { to: 'ann@example.com', subject: 'Re: bug', body: 'We are on it' }, why: 'w', root: '/shop', itemId: 9 }, 120);
  assert.deepEqual([task, reply, newer].map((id) => getProposal(db, id)!.state), ['pending', 'replaced', 'pending']);
});

test('a mail, an Asana change or a Slack message accepted is done by omac on its connector, a mail only ever as a draft', async () => {
  const db = memory();
  acted.length = 0;
  actAnswer = { code: 0, out: 'Draft written.\n{"ok": true, "result": "draft created", "link": "https://mail.google.com/mail/#drafts/r1"}' };
  const mail = await answerProposal(db, propose(db, { kind: 'mail', fields: { to: 'ann@example.com', subject: 'Re: quote', body: 'Hello', thread: 'https://mail.google.com/mail/#inbox/t1' }, why: 'w', root: '/agency' }, 100), { decision: 'accept' }, 200);
  assert.deepEqual([mail.state, mail.result], ['done', 'draft created https://mail.google.com/mail/#drafts/r1']);
  assert.deepEqual(acted.map(([root, direct, fields]) => [root, direct.connector, direct.prompt, fields.thread]), [['/agency', 'Gmail', 'proposal-act-mail', 'https://mail.google.com/mail/#inbox/t1']]);
  assert.deepEqual(DIRECT.mail.tools, ['mcp__claude_ai_Gmail__create_draft', 'mcp__claude_ai_Gmail__get_thread']);
  assert.ok(['get_me', 'search_objects'].every((name) => DIRECT.asana.tools.includes(`mcp__claude_ai_Asana__${name}`)), 'an assignee by name is found: me, then a user search');
  assert.ok(DIRECT.asana.tools.includes('mcp__claude_ai_Asana__get_project'), 'a section is found among the project\'s sections');
  assert.ok(Object.values(DIRECT).every((direct) => direct.tools.every((tool) => !/send_message$|delete|trash/.test(tool) || tool.endsWith('slack_send_message') || tool.endsWith('Google_Calendar__delete_event'))));

  actAnswer = { code: 0, out: '{"ok": false, "reason": "the task 2 is not found"}' };
  const changes = { due: ['Dec 2', 'Dec 4'] };
  const asana = await answerProposal(db, propose(db, { kind: 'asana', fields: { task: 'https://app.asana.com/0/1/2', changes }, why: 'w', root: '/agency', path: '/agency' }, 100), { decision: 'accept' }, 200);
  assert.deepEqual([asana.state, asana.result], ['failed', 'the task 2 is not found']);
  assert.match(answerText(asana), /omac's run failed: the task 2 is not found\. The card offers the user to retry: do nothing\.$/);
  actAnswer = { code: 0, out: '{"ok": true, "result": "due moved to Dec 4", "link": "https://app.asana.com/0/1/2"}' };
  const retried = await answerProposal(db, asana.id, { decision: 'retry', by: 'ann' }, 300);
  assert.deepEqual([retried.state, retried.result, retried.by, acted.at(-1)![1].connector, acted.at(-1)![2].changes], ['done', 'due moved to Dec 4 https://app.asana.com/0/1/2', 'ann', 'Asana', JSON.stringify(changes)]);
  await assert.rejects(answerProposal(db, asana.id, { decision: 'retry' }, 400), /no failed run to retry/);

  actAnswer = { code: 0, out: '{"ok": false, "reason": "the section is not there"}' };
  const stuck = await answerProposal(db, propose(db, { kind: 'asana', fields: { task: 'https://app.asana.com/0/1/3', changes }, why: 'w2', root: '/agency', path: '/agency' }, 100), { decision: 'accept' }, 200);
  const dismissed = await answerProposal(db, stuck.id, { decision: 'refuse', by: 'ann' }, 300);
  assert.deepEqual([dismissed.state, dismissed.result, dismissed.by], ['refused', 'the section is not there', 'ann'], 'a failed run is dismissed, its reason kept');
  await assert.rejects(answerProposal(db, stuck.id, { decision: 'retry' }, 400), /no failed run to retry/);

  actAnswer = { code: 1, out: 'claude: not signed in' };
  const slack = await answerProposal(db, propose(db, { kind: 'slack', fields: { channel: '#projet', text: 'Done.' }, why: 'w', root: '/agency' }, 100), { decision: 'accept' }, 200);
  assert.deepEqual([slack.state, slack.result], ['failed', 'claude: not signed in']);
  assert.deepEqual(actOutcome(2, ''), { ok: false, result: 'the action ended without a result (code 2)' });
});

test('a calendar event is refused without what its action needs, and done by omac on the Google Calendar connector with its link', async () => {
  const db = memory();
  const event = { title: 'Revue du lot 2', start: '2026-12-10T14:00:00+01:00', end: '2026-12-10T15:00:00+01:00', attendees: 'ann@example.com, bob@example.com' };
  const proposeEvent = (fields: Record<string, unknown>) => propose(db, { kind: 'event', fields, why: 'w', root: '/agency' }, 100);
  assert.throws(() => proposeEvent({ ...event, start: '' }), /event create needs start/);
  assert.throws(() => proposeEvent({ ...event, end: '2026-12-10T13:00:00+01:00' }), /end: after start/);
  assert.throws(() => proposeEvent({ ...event, end: event.start }), /end: after start/);
  assert.throws(() => proposeEvent({ ...event, start: '2026-12-10T14:00:00' }), /start: an ISO date and time with its time zone/);
  assert.throws(() => proposeEvent({ ...event, attendees: 'ann' }), /attendees: e-mail addresses/);
  assert.throws(() => proposeEvent({ ...event, action: 'move' }), /action: create, update, respond, delete, not move/);
  assert.throws(() => proposeEvent({ action: 'update', title: 'x' }), /event update needs event/);
  assert.throws(() => proposeEvent({ action: 'update', event: 'https://calendar.google.com/calendar/event?eid=e1' }), /event update needs a field to change/);
  assert.throws(() => proposeEvent({ action: 'respond', event: 'https://calendar.google.com/calendar/event?eid=e1', response: 'maybe' }), /response: accepted, declined or tentative/);
  assert.throws(() => proposeEvent({ action: 'delete' }), /event delete needs event/);
  assert.ok(proposeEvent({ action: 'create', title: 'Jour off', start: '2026-12-11', end: '2026-12-12' }) > 0, 'a whole day is a date alone');

  assert.deepEqual(DIRECT.event.tools, ['create_event', 'update_event', 'respond_to_event', 'delete_event', 'get_event'].map((name) => `mcp__claude_ai_Google_Calendar__${name}`));
  acted.length = 0;
  actAnswer = { code: 0, out: 'Created.\n{"ok": true, "result": "event created, invitations sent", "link": "https://calendar.google.com/calendar/event?eid=new1"}' };
  const id = proposeEvent(event);
  const done = await answerProposal(db, id, { decision: 'accept', fields: { start: '2026-12-10T14:30:00+01:00', end: '2026-12-10T15:30:00+01:00' } }, 200);
  assert.deepEqual([done.state, done.result, done.proposed?.start], ['done', 'event created, invitations sent https://calendar.google.com/calendar/event?eid=new1', event.start]);
  assert.deepEqual(acted.map(([root, direct, fields]) => [root, direct.connector, direct.prompt, fields.start]), [['/agency', 'Google_Calendar', 'proposal-act-event', '2026-12-10T14:30:00+01:00']]);
  assert.deepEqual(done.say, { key: 'proposal.say.event_create', params: { title: 'Revue du lot 2', when: '2026-12-10 14:30' } });
  await assert.rejects(answerProposal(db, proposeEvent({ ...event, title: 'Autre' }), { decision: 'accept', fields: { conflict: 'none' } }, 200), /conflict cannot be changed/);
});

test('an Asana task to complete is closed by omac itself with the vault\'s key, by the connector otherwise', async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-proposals-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const db = memory();
  const calls: string[] = [];
  let status = 200;
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    return new Response(JSON.stringify(status === 200 ? { data: { completed: true } } : { errors: [{ message: 'no' }] }), { status });
  }) as unknown as typeof fetch;
  const close = async (fields: Fields) => {
    const before = acted.length;
    const answered = await answerProposal(db, propose(db, { kind: 'asana', fields: { action: 'complete', ...fields }, why: JSON.stringify(fields) + status, root: '/agency' }, 100), { decision: 'accept' }, 200, { stateDir, fetcher });
    return [answered.state, calls.splice(0).join(), acted.length - before];
  };
  const link = 'https://app.asana.com/0/12/34';
  assert.deepEqual(await close({ task: link }), ['done', '', 1], 'no key');
  addTokenCredential({ db, stateDir }, { name: 'Me', type: 'asana', root: '', token: 'asana-key' });
  assert.deepEqual(await close({ task: `${link}/f` }), ['done', 'PUT /api/1.0/tasks/34', 0]);
  assert.deepEqual(await close({ task: link, comment: 'Sent' }), ['done', '', 1], 'a comment to leave');
  status = 404;
  assert.deepEqual(await close({ task: link, name: 'x' }), ['done', 'PUT /api/1.0/tasks/34', 1], 'a task this key does not see');
  status = 500;
  assert.deepEqual(await close({ task: link, name: 'y' }), ['failed', 'PUT /api/1.0/tasks/34', 0]);
});

test('a Slack message accepted is posted by omac with the user\'s token of the vault, in the thread of its link; no token, the connector', async (t) => {
  const db = memory();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-proposals-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const calls: { url: string; auth: string; body: Record<string, string> }[] = [];
  let posted: Record<string, unknown> = { ok: true, channel: 'C0PROJ', ts: '1800000100.000200' };
  const fetcher = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    calls.push({ url, auth: headers.authorization, body: Object.fromEntries(new URLSearchParams(String(init.body))) });
    const said = url.endsWith('chat.postMessage') ? posted : { ok: true, permalink: 'https://team.slack.com/archives/C0PROJ/p1800000100000200?thread_ts=1800000000.000100' };
    return new Response(JSON.stringify(said), { status: 200 });
  }) as typeof fetch;
  const vault = { stateDir, fetcher };
  const proposeSlack = (text: string, root = '/agency') => propose(db, { kind: 'slack', fields: { channel: '#projet', thread: 'https://team.slack.com/archives/C0PROJ/p1800000050000300?thread_ts=1800000000.000100&cid=C0PROJ', text }, why: 'w', root, path: '/w/1' }, 100);

  acted.length = 0;
  actAnswer = { code: 0, out: '{"ok": true, "result": "message posted", "link": "https://team.slack.com/archives/C0PROJ/p1"}' };
  const viaConnector = await answerProposal(db, proposeSlack('No token yet.'), { decision: 'accept' }, 200, vault);
  assert.deepEqual([viaConnector.state, acted.length, calls.length], ['done', 1, 0]);

  addTokenCredential({ db, stateDir }, { name: 'Me', type: 'slack', root: '', token: 'xoxp-user-token' });
  const sent = await answerProposal(db, proposeSlack('Done, deployed.'), { decision: 'accept', fields: { text: 'Done, deployed today.' } }, 200, vault);
  assert.deepEqual([sent.state, acted.length], ['done', 1], 'no agent ran');
  assert.deepEqual(calls[0], { url: 'https://slack.com/api/chat.postMessage', auth: 'Bearer xoxp-user-token', body: { channel: 'C0PROJ', text: 'Done, deployed today.', thread_ts: '1800000000.000100' } });
  assert.equal(sent.result, 'message posted https://team.slack.com/archives/C0PROJ/p1800000100000200?thread_ts=1800000000.000100');
  assert.match(answerText(sent), /done by omac: message posted https:\/\/team\.slack\.com\/archives\/C0PROJ\/p1800000100000200/);

  posted = { ok: false, error: 'missing_scope' };
  const failed = await answerProposal(db, proposeSlack('Again.'), { decision: 'accept' }, 200, vault);
  assert.deepEqual([failed.state, failed.result], ['failed', 'Slack chat.postMessage: missing_scope']);
  assert.match(answerText(failed), /omac's run failed: Slack chat\.postMessage: missing_scope\./);

  const bot = memory();
  addTokenCredential({ db: bot, stateDir }, { name: 'Bot', type: 'slack', root: '/agency', token: 'xoxb-bot-token' });
  calls.length = 0;
  const asBot = await answerProposal(bot, propose(bot, { kind: 'slack', fields: { channel: '#projet', text: 'Hi.' }, why: 'w', root: '/agency' }, 100), { decision: 'accept' }, 200, vault);
  assert.deepEqual([asBot.state, asBot.result, calls.length, acted.length], ['done', `message posted https://team.slack.com/archives/C0PROJ/p1 (${SLACK_BOT_ONLY})`, 0, 2]);

  assert.deepEqual(slackThreadOf('https://slack.com/archives/D07/p1733130000123456'), { channel: 'D07', ts: '1733130000.123456' });
  assert.equal(slackThreadOf('#projet'), null);
  // The channel as an agent writes it for the card: its id wins (« #client-x (C0EXAMPLE01) »), else the name as written.
  assert.equal(slackChannelOf('#client-initech (C0EXAMPLE01)'), 'C0EXAMPLE01');
  assert.equal(slackChannelOf('C0EXAMPLE01'), 'C0EXAMPLE01');
  assert.equal(slackChannelOf(' #projet '), '#projet');
});

test('« I do it myself » runs nothing and tells the agent there is nothing to do; only a mail, an Asana change or a Slack message', async () => {
  const db = memory();
  acted.length = 0;
  const self = await answerProposal(db, propose(db, { kind: 'slack', fields: { channel: '#projet', text: 'On it.' }, why: 'w', root: '/agency' }, 100), { decision: 'self' }, 200);
  assert.deepEqual([self.state, self.result, self.ranAt, acted.length], ['done', SELF_RESULT, 200, 0]);
  assert.match(answerText(self), /done by the user themselves, nothing ran: do nothing\.$/);
  await assert.rejects(answerProposal(db, self.id, { decision: 'self' }, 300), /already answered/);
  await assert.rejects(answerProposal(db, ticket(db, 'Not mine'), { decision: 'self' }, 300), /only a mail, an Asana change, a Slack message or a calendar event/);
});

test('a text to send with a hole to fill is refused when proposed; an Asana task is created or completed with what it needs', () => {
  const db = memory();
  assert.throws(() => propose(db, { kind: 'slack', fields: { channel: '#c', text: 'Hi Simon, it ships [quoi ?] next week' }, why: 'w', root: '/r' }, 100), /text: a text ready to send, without a hole.*\[quoi \?\]/);
  assert.throws(() => propose(db, { kind: 'mail', fields: { to: 'a@b.co', subject: 'Quote', body: 'See you on [date…]' }, why: 'w', root: '/r' }, 100), /body: a text ready to send/);
  assert.throws(() => propose(db, { kind: 'mail', fields: { to: 'a@b.co', subject: '[TODO] Quote', body: 'Hello' }, why: 'w', root: '/r' }, 100), /subject: a text ready/);
  assert.ok(propose(db, { kind: 'mail', fields: { to: 'a@b.co', subject: 'Quote', body: 'See the note [1] and https://x.co/a?b=1' }, why: 'w', root: '/r' }, 100) > 0);

  assert.throws(() => propose(db, { kind: 'asana', fields: { action: 'create', project: 'https://app.asana.com/0/9' }, why: 'w', root: '/r' }, 100), /asana create needs project and name/);
  assert.throws(() => propose(db, { kind: 'asana', fields: { action: 'complete' }, why: 'w', root: '/r' }, 100), /asana complete needs task/);
  assert.throws(() => propose(db, { kind: 'asana', fields: { action: 'archive', task: 'x' }, why: 'w', root: '/r' }, 100), /action: update, create, complete/);
  const created = getProposal(db, propose(db, { kind: 'asana', fields: { action: 'create', project: 'https://app.asana.com/0/9', name: 'Send the quote' }, why: 'w', root: '/r' }, 100))!;
  assert.deepEqual(created.say, { key: 'proposal.say.asana_task', params: { project: 'https://app.asana.com/0/9', title: 'Send the quote', where: '' } });
  const closed = getProposal(db, propose(db, { kind: 'asana', fields: { action: 'complete', task: 'https://app.asana.com/0/1/3' }, why: 'w', root: '/r' }, 100))!;
  assert.deepEqual(closed.say, { key: 'proposal.say.asana_complete', params: { where: 'https://app.asana.com/0/1/3' } });
});

test('a card done without needing its agent is told quietly, at its next turn; a refusal, a failure, a change or a reply at once (#1613)', async () => {
  const db = memory();
  const told: [string, string, boolean][] = [];
  const tell = (proposal: Parameters<typeof tellAgent>[2]) => tellAgent((target, text, quiet) => told.push([target, text, quiet]), [{ orchestrator: '1', root: '/agency', path: '/agency' }], proposal);
  let n = 0;
  const card = (fields: Record<string, string> = {}, question = '') => propose(db, { kind: 'slack', fields: { channel: '#projet', text: `On it ${++n}`, ...fields }, why: 'w', root: '/agency', ...(question ? { question } : {}) }, 100);
  actAnswer = { code: 0, out: '{"ok": true, "result": "done"}' };
  tell(await answerProposal(db, card(), { decision: 'accept' }, 200));
  tell(await answerProposal(db, card(), { decision: 'self' }, 200));
  tell(await answerProposal(db, card(), { decision: 'refuse' }, 200));
  tell(await answerProposal(db, card(), { decision: 'accept', fields: { text: 'On it today' } }, 200));
  tell(await answerProposal(db, card({}, 'Today?'), { decision: 'accept', reply: 'Yes' }, 200));
  actAnswer = { code: 0, out: '{"ok": false, "reason": "missing_scope"}' };
  tell(await answerProposal(db, card(), { decision: 'accept' }, 200));
  actAnswer = { code: 0, out: '{"ok": true, "result": "done"}' };
  assert.deepEqual(told.map(([, , quiet]) => quiet), [true, true, false, false, false, false]);
  assert.ok(!told[0][1].startsWith('[omac]'), 'a quiet one is grouped under one line of omac');
  for (const [, text] of told.slice(2)) assert.match(text, /^\[omac\] .*If you have nothing to tell the user, answer exactly \[rien\]\.$/s);
});

test('a kind may act on a refusal with a reply: its answer kept as the result and told to the agent; a bare refusal calls nothing', async () => {
  const db = memory();
  const backs: [Fields, string][] = [];
  registerProposalKind('stub-back', {
    title: 'stub back',
    fields: { what: { label: 'What', required: true } },
    run: async () => ({ ok: true, result: 'ran' }),
    refused: async (fields, reply) => {
      backs.push([fields, reply]);
      return `sent back with: ${reply}`;
    },
  });
  const sent = await answerProposal(db, propose(db, { kind: 'stub-back', fields: { what: 'x' }, why: 'w', root: '/r' }, 100), { decision: 'refuse', reply: ' Fix the test ' }, 200);
  assert.deepEqual([sent.state, sent.result, backs], ['refused', 'sent back with: Fix the test', [[{ what: 'x' }, 'Fix the test']]]);
  assert.equal(answerText(sent), `proposal ${sent.id} (stub back): refused by the user, sent back with: Fix the test.`);
  const bare = await answerProposal(db, propose(db, { kind: 'stub-back', fields: { what: 'y' }, why: 'w', root: '/r' }, 100), { decision: 'refuse' }, 200);
  assert.deepEqual([bare.state, bare.result, backs.length], ['refused', '', 1]);
});

test("omac's own card of a situation is posted once while it waits, and comes back after the user put it aside", async () => {
  const db = memory();
  const card = { root: '', group: 'omac-need@quota|claude|week', why: 'Claude at 95 % of its week', action: 'Free some room or wait for Monday', where: 'Settings › Agents' };
  const first = omacCard(db, card, 100);
  assert.equal(first.fresh, true);
  assert.deepEqual(omacCard(db, card, 110), { id: first.id, fresh: false });
  const shown = getProposal(db, first.id)!;
  assert.deepEqual([shown.kind, shown.source, shown.importance, shown.fields.where], ['manual', 'omac', 2, 'Settings › Agents']);
  await answerProposal(db, first.id, { decision: 'refuse' }, 120);
  const again = omacCard(db, card, 130);
  assert.equal(again.fresh, true);
  assert.notEqual(again.id, first.id);
  assert.equal(omacCard(db, { ...card, group: 'omac-need@quota|codex|week' }, 140).fresh, true);
});

// The cards a stop of omac cut (#1988): accepted in the state, no run in this process, as the next server finds them.
let fate: Interrupted | Error = { how: 'again' };
registerProposalKind('stub-cut', {
  title: 'cut', fields: { title: { label: 'Title', required: true } },
  interrupted: async () => {
    if (fate instanceof Error) throw fate;
    return fate;
  },
  run: async (fields, { progress, note }) => {
    ran.push(fields);
    note!({ made: '42' });
    return { ok: true, result: `ran ${fields.title} (${String(progress?.made)})` };
  },
});
const cut = (db: DatabaseSync, progress: string, kind = 'stub-cut', fields: Record<string, string> = { title: 'A' }) => {
  const id = propose(db, { kind, fields, why: 'w', root: '/shop', path: '/w/1', repeat: true }, 100);
  db.prepare("UPDATE agent_proposals SET state = 'accepted', by = 'user', answered = 200, progress = ? WHERE id = ?").run(progress, id);
  return id;
};
const settle = async (db: DatabaseSync) => {
  const told: Proposal[] = [];
  const waits = await settleInterrupted(db, 300, async (proposal) => void told.push(proposal));
  return { waits, told: told.map((one) => [one.id, one.state, one.result, one.undecided]) };
};
const BEGAN = '{"began":201}';

test('at the next start (#1988), an accepted card whose run never began runs, once', async () => {
  const db = memory();
  ran.length = 0;
  fate = { how: 'unknown', result: 'never asked' };
  const id = cut(db, '{}');
  assert.deepEqual(await settle(db), { waits: false, told: [[id, 'done', 'ran A (42)', false]] });
  assert.deepEqual([await settle(db), ran.length], [{ waits: false, told: [] }, 1]);
});

test('a run cut (#1988) is told by its proof without running again, runs again when it may, and waits while it may go on', async () => {
  const db = memory();
  ran.length = 0;
  const id = cut(db, BEGAN);
  fate = { how: 'wait' };
  assert.deepEqual([await settle(db), getProposal(db, id)!.state], [{ waits: true, told: [] }, 'accepted']);
  fate = { how: 'done', result: '#1979 started' };
  assert.deepEqual(await settle(db), { waits: false, told: [[id, 'done', '#1979 started', false]] });
  const failed = cut(db, BEGAN);
  fate = { how: 'failed', result: 'worker offline' };
  assert.deepEqual((await settle(db)).told, [[failed, 'failed', 'worker offline', false]]);
  assert.equal(ran.length, 0);
  const again = cut(db, BEGAN);
  fate = { how: 'again' };
  assert.deepEqual((await settle(db)).told, [[again, 'done', 'ran A (42)', false]]);
});

test('a run nobody can tell of (#1988) goes back to the user with why, its agent told to do nothing: retried with what it had done, or dismissed', async () => {
  const db = memory();
  ran.length = 0;
  const id = cut(db, '{"began":201,"made":"41"}');
  fate = new Error('GitHub did not answer');
  assert.deepEqual((await settle(db)).told, [[id, 'failed', 'omac could not look whether it was done: GitHub did not answer', true]]);
  const back = getProposal(db, id)!;
  assert.match(answerText(back), /omac stopped during its run and cannot tell whether it was done: .*GitHub did not answer\. The card is back with the user, .*do nothing\.$/);
  assert.equal(quietAnswer(back), true);
  assert.equal(listProposals(db).filter((one) => one.id === id && one.undecided).length, 1);
  assert.deepEqual([(await settle(db)).told, ran.length], [[], 0]);
  const retried = await answerProposal(db, id, { decision: 'retry' }, 400);
  assert.deepEqual([retried.state, retried.undecided, ran.length], ['done', false, 1]);
  const other = cut(db, BEGAN);
  await settle(db);
  const dismissed = await answerProposal(db, other, { decision: 'refuse' }, 400);
  assert.deepEqual([dismissed.state, dismissed.undecided, ran.length], ['refused', false, 1]);
});

test('a mail, an Asana change, a Slack message or an event cut on its way (#1988) is never sent a second time by omac', async () => {
  const db = memory();
  acted.length = 0;
  const cards = [
    cut(db, BEGAN, 'mail', { to: 'ann@example.com', subject: 'Quote', body: 'Hello' }), cut(db, BEGAN, 'asana', { task: 'https://app.asana.com/0/1/2', comment: 'Done' }),
    cut(db, BEGAN, 'slack', { channel: '#projet', text: 'Done' }), cut(db, BEGAN, 'event', { title: 'Review', start: '2026-12-10T14:00:00+01:00', end: '2026-12-10T15:00:00+01:00' }),
  ];
  assert.deepEqual((await settle(db)).told.map(([id, state, , undecided]) => [id, state, undecided]), cards.map((id) => [id, 'failed', true]));
  assert.equal(acted.length, 0);
});

test('a card answered by an omac that kept no trace (#1988) never runs again: done when proven, else back with the user; an action handed to the agent stays with it', async () => {
  const db = memory();
  ran.length = 0;
  const handed = cut(db, '', 'manual', { action: 'Check the tag', where: 'Addingwell' });
  const old = cut(db, '');
  fate = { how: 'again' };
  const { told } = await settle(db);
  assert.deepEqual(told.map(([id, state, , undecided]) => [id, state, undecided]), [[old, 'failed', true]]);
  assert.match(String(told[0][2]), /older omac/);
  const proven = cut(db, '');
  fate = { how: 'done', result: '#1979 started' };
  assert.deepEqual((await settle(db)).told, [[proven, 'done', '#1979 started', false]]);
  assert.deepEqual([getProposal(db, handed)!.handed, ran.length], ['agent', 0]);
});

test('while omac stops (#1988), no answer is taken, a run refused for it is left to the next start, and the rest of a turn too', async (t) => {
  const db = memory();
  let stopping = '';
  const held: number[] = [];
  setProposalGate({ stopping: () => stopping, during: (id, _title, work) => (held.push(id), work()) });
  t.after(() => setProposalGate({ stopping: () => '', during: (_id, _title, work) => work() }));
  ran.length = 0;
  registerProposalKind('stub-stopped', { title: 'stopped', fields: { title: { label: 'Title' } }, run: async () => {
    stopping = 'OMAC is restarting';
    return { ok: false, result: 'not started: OMAC is restarting' };
  } });
  const first = propose(db, { kind: 'stub-stopped', fields: { title: 'A' }, why: 'w', root: '/shop', group: 'g@1' }, 100);
  const second = ticket(db, 'B', 'g@1');
  const { ran: group } = acceptGroupSoon(db, 'g@1', 'ann', 200);
  assert.deepEqual([(await group).map((one) => one.state), held, ran.length], [['accepted', 'accepted'], [first], 0]);
  const late = ticket(db, 'C');
  assert.throws(() => answerProposalSoon(db, late, { decision: 'accept' }, 201), /OMAC is restarting/);
  assert.equal(getProposal(db, late)!.state, 'pending');
  assert.deepEqual((await settle(db)).told, [], 'a server that stops settles nothing');
  stopping = '';
  registerProposalKind('stub-stopped', { title: 'stopped', fields: { title: { label: 'Title' } }, run: async () => ({ ok: true, result: 'started' }) });
  assert.deepEqual((await settle(db)).told, [[first, 'done', 'started', false], [second, 'done', 'created B', false]]);
});
