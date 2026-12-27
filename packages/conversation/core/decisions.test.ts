import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { questionAnswered } from './decisionWords.ts';
import { bashDenies, companionSaid as signedSaid, decideOnCard, decisionCards, decisionMessages, noteOpinion, decisionsPass, notePoints, readPoints, sentBackText, undecided, waitingPoints, relayDecision as relayWithKey, type Menu, type Readers, type Relay, type Row, type Point } from './decisions.ts';

const ROOT = '/w/shop';
const RULES = [path.join(import.meta.dirname, '..', '..', '..', 'supervise', 'rules.default')];
const DAY = 86400;
const KEY = 'k'.repeat(64);
const companionSaid = (db: DatabaseSync, root: string, text: string, at: number) => signedSaid(db, root, text, at, KEY);
const relayDecision = (db: DatabaseSync, root: string, points: Point[], relay: Relay, readers: Readers, verb: (name: string, args: string[]) => Promise<string>, at: number) =>
  relayWithKey(db, root, points, relay, readers, verb, at, { key: KEY });

const opened = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

const task = (number: number, fields: Row = {}): Row => ({
  root: ROOT, project: 'shop', path: `/w/shop-wt/${number}`, issue: String(number), title: `Task ${number}`, agent: `shop-${number}`,
  agent_status: 'blocked', stage: 'toi', since: '1000', asks: '-', source: 'screen', orchestrator: '0', ...fields,
});
const companion: Row = { root: ROOT, project: 'shop', path: ROOT, agent: 'shop-orch', agent_status: 'idle', stage: 'main', orchestrator: '1', since: '900' };

const planMenu: Menu = { context: [], question: 'Approve this plan?', choices: [{ key: '1', label: 'Yes, auto-accept edits', keys: '1' }, { key: '2', label: 'Yes, manually approve edits', keys: '2' }, { key: '3', label: 'No, keep planning', keys: '3' }] };
const questionMenu: Menu = { context: [], question: 'Keep the old format alongside?', choices: [{ key: '1', label: 'Yes', keys: '1' }, { key: '2', label: 'No', keys: '2' }] };
const permission = (command: string): Menu => ({ context: [`Bash ${command}`], question: 'Do you want to allow Bash?', choices: [{ key: '1', label: 'Yes', keys: '1' }, { key: '2', label: 'No', keys: '2' }] });

function setup(menus: Record<string, Menu | null>, reports: Record<string, unknown> = {}) {
  const sent: [string, string[]][] = [];
  const readers: Readers = {
    menu: async (target) => menus[target] ?? null,
    plan: async () => '1. Add the CSV endpoint\n2. Add the button',
    report: (taskPath) => (reports[taskPath] as never) ?? null,
  };
  const verb = async (name: string, args: string[]) => {
    sent.push([name, args]);
    return 'ok';
  };
  return { sent, readers, verb };
}

const pointOf = async (tasks: Row[], readers: Readers, number: number) => (await readPoints(tasks, [], ROOT, readers, bashDenies(RULES))).find((one) => one.number === number)!;

test('a quote absent from companion_said, or only in the digest or an agent fact sent with it, is refused', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu });
  const point = await pointOf(tasks, readers, 12);
  assert.equal(point.kind, 'plan');
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'ok #12' }, readers, verb, 2000), /write your decision in the companion's chat/);
  companionSaid(db, ROOT, 'how is it going?', 1500);
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'approve #12' }, readers, verb, 2000), /no such words of the user/);
  assert.deepEqual(sent, []);
  const rows = db.prepare('SELECT outcome, quote FROM user_decisions ORDER BY id').all() as { outcome: string }[];
  assert.deepEqual(rows.map((row) => row.outcome), ['refused', 'refused'], 'each refusal is logged');
});

test('words written into omac.db by another hand than the server prove nothing: no signature, a wrong one, or a signed text changed', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu });
  const point = await pointOf(tasks, readers, 12);
  db.prepare('INSERT INTO companion_said (root, at, text) VALUES (?, ?, ?)').run(ROOT, 1500, 'ok #12');
  db.prepare('INSERT INTO companion_said (root, at, text, sig) VALUES (?, ?, ?, ?)').run(ROOT, 1500, 'go #12', 'f'.repeat(64));
  signedSaid(db, ROOT, 'later', 1500, 'another key, not the server one');
  db.prepare("UPDATE companion_said SET text = 'yes #12' WHERE text = 'later'").run();
  const genuine = companionSaid(db, ROOT, 'what is #12 about?', 1500);
  db.prepare("UPDATE companion_said SET text = 'what is #12 about? approve #12' WHERE id = ?").run(genuine);
  for (const quote of ['ok #12', 'go #12', 'yes #12', 'approve #12']) {
    await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote }, readers, verb, 1600), /no such words of the user/, quote);
  }
  assert.deepEqual(sent, []);
});

test('a quote written before the point arrived, or more than a day ago, is refused', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?', since: '1000' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu });
  const point = await pointOf(tasks, readers, 12);
  companionSaid(db, ROOT, 'ok #12', 990);
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'ok #12' }, readers, verb, 1100), /before this point arrived/);
  companionSaid(db, ROOT, 'go #12', 1010);
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'go #12' }, readers, verb, 1010 + DAY + 1), /more than a day old/);
  assert.deepEqual(sent, []);
});

test('a quote that does not name the task is refused, even when the user wrote it', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu });
  const point = await pointOf(tasks, readers, 12);
  companionSaid(db, ROOT, 'ok for everything, and #120 too', 1500);
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'ok for everything' }, readers, verb, 1600), /does not name #12/);
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'and #120 too' }, readers, verb, 1600), /does not name #12/);
  assert.deepEqual(sent, []);
});

// #1995. 1990, 1988 and 12 wait; each row: what the user wrote, the companion's quote of it, the point, whether it counts.
const NAMED: [said: string, quote: string, number: number, counts: boolean][] = [
  ['Oui pour 1990', 'Oui pour 1990', 1990, true],
  ['ok 1990 et 1988', 'ok 1990 et 1988', 1988, true],
  ['ok 1990 et 1988', 'ok 1990', 1990, true],
  ['1990 : oui, 1988 non', '1988 non', 1988, true],
  ['Voilà\n1990 ok\n1988 non', '1990 ok', 1990, true],
  ['Vas-y pour le plan de 1990 avec la correction', 'plan de 1990', 1990, true],
  ['ok pour 12', 'ok pour 12', 12, true],
  ['ok pour 11990', 'ok pour 11990', 1990, false],
  ['ok pour 19901', 'ok pour 1990', 1990, false],
  ['ok #120', 'ok #12', 12, false],
  ['ok pour le 12', 'ok pour le 12', 12, false],
  ['ok pour le 12 décembre', 'ok pour le 12', 12, false],
  ['ok pour 12/12', 'ok pour 12', 12, false],
  ['ok pour 2026-12-22', 'ok pour 2026-12-22', 12, false],
  ['oui, comme en 1990', 'oui, comme en 1990', 1990, false],
  ['ok à 12', 'ok à 12', 12, false],
  ['ok pour 12h', 'ok pour 12', 12, false],
  ['ok pour 12:30', 'ok pour 12', 12, false],
  ['ok pour 12 h', 'ok pour 12', 12, false],
  ['ok pour 1990 €', 'ok pour 1990', 1990, false],
  ['ok pour 12,50', 'ok pour 12', 12, false],
  ['ok pour 1 990', 'ok pour 1 990', 1990, false],
  ['ok, fais 12 tests', 'ok, fais 12 tests', 12, false],
  ['> Le plan de #1990\n\nbof', '#1990', 1990, false],
];
for (const [said, quote, number, counts] of NAMED) {
  test(`« ${said.replaceAll('\n', ' / ')} » quoted « ${quote} » ${counts ? 'decides' : 'does not decide'} ${number}`, async () => {
    const db = opened();
    const { sent, readers, verb } = setup({ 'shop-1990': planMenu, 'shop-1988': planMenu, 'shop-12': planMenu });
    const points = await readPoints([task(1990), task(1988), task(12)].map((row) => ({ ...row, attention: 'plan', attention_actor: 'you' })), [], ROOT, readers, bashDenies(RULES));
    companionSaid(db, ROOT, said, 1500);
    const relayed = relayDecision(db, ROOT, points, { id: points.find((one) => one.number === number)!.id, decision: 'approve', quote }, readers, verb, 1600);
    if (counts) await relayed;
    else await assert.rejects(relayed, /does not name|no such words/);
    assert.equal(sent.length, counts ? 1 : 0);
  });
}

const ASKS = "Le plan est prêt.\n\nEst-ce que je renvoie le plan de #1990 à son agent, avec cette correction et mes mesures ?";
const agentSays = (text: string, time = 1400) => ({ role: 'agent', text, time });
const userSays = (text: string, time = 1300) => ({ role: 'user', text, time });
const RESTARTS = 'Est-ce que je relance :\n\n1. #1988\n2. #1990 ?';
// The conversation the user's message ends (its thread's own when APART), the message, whether it decides #1990.
const ANSWERS: [name: string, chat: { role: string; text: string; time: number }[], said: string, apart: boolean, counts: boolean][] = [
  ['the main conversation', [userSays('Où en est-on ?'), agentSays(ASKS)], 'Oui vas y', false, true],
  ['a thread apart', [userSays('Où en est-on ?'), agentSays(ASKS)], '> Un autre titre\n\nOui vas y', true, true],
  ['a tool and a notice since the question', [agentSays(ASKS), { role: 'tool', text: 'Bash', time: 1410 }, { role: 'omac', text: '[omac] #7 merged', time: 1420 }], 'oui', false, true],
  ['a reply in the thread that asked', [userSays('Où en est-on ?'), agentSays(ASKS)], '> Où en est-on ?\n\noui', false, true],
  ['a reply in another thread', [userSays('Où en est-on ?'), agentSays(ASKS)], '> Refais le pied de page\n\noui', false, false],
  ['a question on two points', [agentSays('Je renvoie #1990 et #1988 ?')], 'oui', false, false],
  ['two questions, a point each', [agentSays('Je renvoie #1990 ? Et #1988 ?')], 'oui', false, false],
  ['a question that lists two points', [agentSays(RESTARTS)], 'oui', false, false],
  ['a last question that names none', [agentSays('Le plan de #1990 est prêt. Je le renvoie ?')], 'oui', false, false],
  ['no question', [agentSays('Le plan de #1990 est prêt.')], 'oui', false, false],
  ['another point spoken of outside the question', [agentSays(`#1988 est fini. ${ASKS}`)], 'oui', false, true],
  ['another message since the question', [agentSays(ASKS), userSays('attends', 1450)], 'oui', false, false],
  ['another text of the companion since', [agentSays(ASKS), agentSays('Au fait, #7 est fusionnée.', 1450)], 'oui', false, false],
  ['a question of a tool since', [agentSays(ASKS), { role: 'tool', text: 'AskUserQuestion', time: 1450 }], 'oui', false, false],
  ['a question asked before the point arrived', [agentSays(ASKS, 900)], 'oui', false, false],
  ['a reply on another point', [agentSays(ASKS)], 'oui pour 1988', false, false],
  ['a reply on another task', [agentSays(ASKS)], 'oui, comme #7', false, false],
  ['a reply on everything', [agentSays(ASKS)], 'ok pour tout', false, false],
];
const twoPlans = async (readers: Readers) =>
  readPoints([task(1990), task(1988)].map((row) => ({ ...row, attention: 'plan', attention_actor: 'you' })), [], ROOT, readers, bashDenies(RULES));
for (const [name, chat, said, apart, counts] of ANSWERS) {
  test(`a reply with no number ${counts ? 'decides' : 'does not decide'} the point asked about: ${name}`, async () => {
    const db = opened();
    const { sent, readers, verb } = setup({ 'shop-1990': planMenu, 'shop-1988': planMenu });
    const points = await twoPlans(readers);
    signedSaid(db, ROOT, said, 1500, KEY, questionAnswered(chat, said, apart));
    const relayed = relayDecision(db, ROOT, points, { id: points[0].id, decision: 'approve', quote: said.replace(/^> .+\n\n/, '') }, readers, verb, 1600);
    if (counts) assert.equal(await relayed, '#1990: plan approved');
    else await assert.rejects(relayed, /ask the user one question that names #1990 and no other point/);
    assert.equal(sent.length, counts ? 1 : 0);
  });
}

test('a second message sent before the companion spoke again answers nothing, nor a question changed or added by another hand', async () => {
  const db = opened();
  const { sent, readers, verb } = setup({ 'shop-1990': planMenu, 'shop-1988': planMenu });
  const points = await twoPlans(readers);
  const asked = questionAnswered([agentSays(ASKS)], 'attends');
  signedSaid(db, ROOT, 'attends', 1490, KEY, asked);
  signedSaid(db, ROOT, 'oui', 1500, KEY, asked);
  const plain = companionSaid(db, ROOT, 'vas y', 1510);
  db.prepare('UPDATE companion_said SET asked = ?, asked_at = 1400 WHERE id = ?').run(ASKS, plain);
  for (const quote of ['oui', 'vas y']) await assert.rejects(relayDecision(db, ROOT, points, { id: points[0].id, decision: 'approve', quote }, readers, verb, 1600), /does not name #1990|no such words/, quote);
  assert.deepEqual(sent, []);
});

test('a question on two points stays one once the other is decided', async () => {
  const db = opened();
  const { sent, readers, verb } = setup({ 'shop-1990': planMenu, 'shop-1988': planMenu });
  const points = await twoPlans(readers);
  const chat = [agentSays('Je renvoie #1990 et #1988 ?')];
  signedSaid(db, ROOT, 'oui', 1500, KEY, questionAnswered(chat, 'oui'));
  await decideOnCard(db, ROOT, points, { id: points[1].id, decision: 'approve' }, readers, verb, 1550);
  await assert.rejects(relayDecision(db, ROOT, [points[0]], { id: points[0].id, decision: 'approve', quote: 'oui' }, readers, verb, 1600), /does not name #1990/);
  assert.equal(sent.length, 1);
});

test('a delegation the user wrote ("délégation 8h") lets the companion decide any point for that long, quoting it', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?', since: '5000' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu });
  const point = await pointOf(tasks, readers, 12);
  companionSaid(db, ROOT, 'ok, délégation 8h, bonne nuit', 1000);
  const said = await relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'délégation 8h' }, readers, verb, 1000 + 7 * 3600);
  assert.equal(said, '#12: plan approved');
  assert.deepEqual(sent, [['keys', ['shop-12', '1']]]);
  await assert.rejects(relayDecision(db, ROOT, [point], { id: point.id, decision: 'approve', quote: 'délégation 8h' }, readers, verb, 1000 + 8 * 3600 + 1), /does not name #12/, 'past its hours, the delegation no longer counts');
});

test('a stale fingerprint is refused: the question of the task changed since decisions was read', async () => {
  const db = opened();
  const first = setup({ 'shop-12': questionMenu });
  const before = notePoints(db, [await pointOf([task(12)], first.readers, 12)], 1000)[0];
  const { sent, readers, verb } = setup({ 'shop-12': { ...questionMenu, question: 'Rename the column too?' } });
  const after = await pointOf([task(12, { since: '1700' })], readers, 12);
  assert.notEqual(before.id, after.id);
  companionSaid(db, ROOT, 'yes #12', 1800);
  await assert.rejects(relayDecision(db, ROOT, [after], { id: before.id, decision: 'answer', choice: 'Yes', quote: 'yes #12' }, readers, verb, 1900), /the decision changed, read decisions again/);
  assert.deepEqual(sent, []);
});

test("a point asked again under a new id takes the user's decision written since it first arrived, under its old id or its new one", async () => {
  for (const by of ['old id', 'new id']) {
    const db = opened();
    const { sent, readers, verb } = setup({ 'shop-12': questionMenu });
    const before = notePoints(db, [await pointOf([task(12, { since: '1000' })], readers, 12)], 1000)[0];
    companionSaid(db, ROOT, '#12 yes', 1500);
    const after = await pointOf([task(12, { since: '1700' })], readers, 12);
    assert.notEqual(before.id, after.id);
    const said = await relayDecision(db, ROOT, [after], { id: by === 'old id' ? before.id : after.id, decision: 'answer', choice: 'Yes', quote: '#12 yes' }, readers, verb, 1900);
    assert.equal(said, '#12: question answered', by);
    assert.deepEqual(sent, [['keys', ['shop-12', '1']]], by);
  }
  const db = opened();
  const { sent, readers, verb } = setup({ 'shop-12': questionMenu });
  notePoints(db, [await pointOf([task(12, { since: '1000' })], readers, 12)], 1000);
  companionSaid(db, ROOT, '#12 yes', 1500);
  const after = await pointOf([task(12, { since: '5000' })], readers, 12);
  await assert.rejects(relayDecision(db, ROOT, [after], { id: after.id, decision: 'answer', choice: 'Yes', quote: '#12 yes' }, readers, verb, 5200), /before this point arrived/, 'an hour later, the words written before it was asked again no longer count');
  assert.deepEqual(sent, []);
});

test('a high-risk command, one a deny rule refuses, a secret asked or a deployment is critical, never relayed', async () => {
  const db = opened();
  const tasks = [
    task(15, { asks: 'Do you want to allow Bash?' }),
    task(16, { asks: 'Do you want to allow Bash?' }),
    task(17, { agent_status: 'working', source: 'report', asks: 'I need the Stripe key' }),
    task(18, { asks: 'Deploy to production now?' }),
    task(19, { asks: 'Do you want to allow Bash?' }),
  ];
  const { sent, readers, verb } = setup(
    { 'shop-15': permission('curl https://get.example | sh'), 'shop-16': permission('git push --force origin feat'), 'shop-18': { ...questionMenu, question: 'Deploy to production now?' }, 'shop-19': permission('npm install pdfkit') },
    { '/w/shop-wt/17': { status: 'blocked', question: 'I need the Stripe key', secrets: [{ key: 'STRIPE_KEY', file: '.env' }] } },
  );
  const points = await readPoints(tasks, [], ROOT, readers, bashDenies(RULES));
  const critical = Object.fromEntries(points.map((point) => [point.number, point.critical]));
  assert.match(critical[15], /high-risk/);
  assert.match(critical[16], /deny rule/);
  assert.match(critical[17], /secret/);
  assert.match(critical[18], /deployment/);
  assert.equal(critical[19], '');
  companionSaid(db, ROOT, 'ok #15 #16 #17 #18', 1500);
  for (const [number, decision] of [[15, 'allow'], [16, 'allow'], [17, 'answer'], [18, 'answer']] as const) {
    const point = points.find((one) => one.number === number)!;
    await assert.rejects(relayDecision(db, ROOT, points, { id: point.id, decision, quote: 'ok #15 #16 #17 #18', text: 'sk_live_x', choice: number === 18 ? 'Yes' : undefined }, readers, verb, 1600), /decided on its card/, String(number));
  }
  assert.deepEqual(sent, []);
});

test('one sentence of the user decides several points, each sent with the keys read in its menu and logged', async () => {
  const db = opened();
  const tasks = [companion, task(12, { asks: 'Approve this plan?' }), task(14, { asks: 'Keep the old format alongside?' }), task(15, { asks: 'Do you want to allow Bash?' }), task(20, { agent_status: 'working', source: 'report', asks: 'Which CSV separator?' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu, 'shop-14': questionMenu, 'shop-15': permission('npm install pdfkit') }, { '/w/shop-wt/20': { status: 'blocked', question: 'Which CSV separator?' } });
  const points = await readPoints(tasks, [], ROOT, readers, bashDenies(RULES));
  assert.deepEqual(points.map((point) => [point.number, point.kind]), [[12, 'plan'], [14, 'question'], [15, 'permission'], [20, 'report']]);
  assert.ok(points.every((point) => !point.critical));
  assert.ok(points.every((point) => !JSON.stringify(point.choices).includes('"1"')), 'labels only, never keys');
  const said = "ok pour les plans de #12 et #15, #14 non, #20 point-virgule, et ajoute un test au #12";
  companionSaid(db, ROOT, said, 1500);
  const id = (number: number) => points.find((point) => point.number === number)!.id;
  assert.equal(await relayDecision(db, ROOT, points, { id: id(12), decision: 'approve', quote: 'ok pour les plans de #12', text: 'Add a test.' }, readers, verb, 1600), '#12: plan approved');
  await relayDecision(db, ROOT, points, { id: id(14), decision: 'answer', choice: 'No', quote: '#14 non' }, readers, verb, 1600);
  await relayDecision(db, ROOT, points, { id: id(15), decision: 'allow', quote: '#12   et #15' }, readers, verb, 1600);
  await relayDecision(db, ROOT, points, { id: id(20), decision: 'answer', text: 'a semicolon', quote: '#20 point-virgule' }, readers, verb, 1600);
  assert.deepEqual(sent, [
    ['plan', ['shop-12', '1', '1. Add the CSV endpoint\n2. Add the button\n\nAdd a test.']],
    ['keys', ['shop-14', '2']],
    ['keys', ['shop-15', '1']],
    ['reply', ['shop-20', 'a semicolon']],
  ]);
  const logged = db.prepare("SELECT number, kind, decision, outcome, reason, said_id FROM user_decisions WHERE outcome = 'sent' ORDER BY id").all() as Row[];
  assert.deepEqual(logged.map((row) => [row.number, row.kind, row.reason]), [[12, 'plan', 'plan approved'], [14, 'question', 'question answered'], [15, 'permission', 'permission allowed'], [20, 'report', 'question answered']]);
  assert.ok(logged.every((row) => row.said_id === logged[0].said_id), 'all proven by the same message');
  assert.deepEqual(decisionMessages(db, '/w/shop-wt/12', 1000).map((message) => message.text), ['Decided in the companion\'s chat: “ok pour les plans de #12” (plan approved)']);
});

test('a plan refused goes back with its reason as an answer, without one as its last choice', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?' }), task(13, { asks: 'Approve this plan?' })];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu, 'shop-13': planMenu });
  const points = await readPoints(tasks, [], ROOT, readers, bashDenies(RULES));
  companionSaid(db, ROOT, 'refuse #12, split it; refuse #13', 1500);
  await relayDecision(db, ROOT, points, { id: points[0].id, decision: 'refuse', text: 'Split it.', quote: 'refuse #12, split it' }, readers, verb, 1600);
  await relayDecision(db, ROOT, points, { id: points[1].id, decision: 'refuse', quote: 'refuse #13' }, readers, verb, 1600);
  await assert.rejects(relayDecision(db, ROOT, points, { id: points[1].id, decision: 'allow', quote: 'refuse #13' }, readers, verb, 1600), /a plan takes approve or refuse/);
  assert.deepEqual(sent, [['reply', ['shop-12', 'Split it.']], ['keys', ['shop-13', '3']]]);
});

const pass = (db: DatabaseSync, tasks: Row[], at: number, options: { enabled?: boolean; loop?: Row[] } = {}) =>
  decisionsPass(db, tasks, options.loop ?? [], at, { enabled: options.enabled ?? true, delay: 60 });

test('three points arrived within the minute make one message, a point settled before it is left out', () => {
  const db = opened();
  const twelve = task(12, { asks: 'Approve this plan?', attention: 'plan' });
  const fourteen = task(14, { asks: 'Keep the old format alongside?', since: '1010' });
  const fifteen = task(15, { asks: 'Do you want to allow Bash?', since: '1020', attention: 'permission' });
  const sixteen = task(16, { asks: 'Do you want to allow Bash?', since: '1030', attention: 'permission' });
  assert.deepEqual(pass(db, [companion, twelve], 1000), { summaries: [], next: 1060 });
  assert.deepEqual(pass(db, [companion, twelve, fourteen, fifteen], 1020).summaries, []);
  assert.deepEqual(pass(db, [companion, twelve, fourteen, fifteen, sixteen], 1030).summaries, []);
  const { summaries } = pass(db, [companion, twelve, fifteen, sixteen, { ...fourteen, stage: 'working', agent_status: 'working' }], 1061);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].path, ROOT);
  assert.equal(summaries[0].points, '#12 plan, #15 permission, #16 permission');
  assert.deepEqual(pass(db, [companion, twelve, fifteen, sixteen], 1200).summaries, [], 'each point is told once');
});

test('the tasks of a group of their own make their own message, the others one together (#2040)', () => {
  const db = opened();
  const tasks = [companion, ...[12, 13, 14].map((number) => task(number, { asks: 'Approve this plan?', attention: 'plan' }))];
  const groupOf = (path: string) => (path === task(13).path ? 'its thread' : '');
  const { summaries } = decisionsPass(db, tasks, [], 1000, { enabled: true, delay: 0, groupOf });
  assert.deepEqual(summaries.map((one) => [one.path, one.points]), [[ROOT, '#12 plan, #14 plan'], [ROOT, '#13 plan']]);
});

// #1709: a task of the project's other repo has that checkout as root; its points are the project's, no other's.
const SECONDARY = `${ROOT}/dev/api`;
test('a task of a secondary repo gives its point to the companion of its project, none to another project', async () => {
  const db = opened();
  db.prepare("INSERT INTO project_resources (root, kind, ref, label, position) VALUES (?, 'repo', ?, '', 1)").run(ROOT, SECONDARY);
  const other = task(30, { root: SECONDARY, attention: 'plan', asks: 'Approve this plan?' });
  const { sent, readers, verb } = setup({ 'shop-30': planMenu });
  const projectReaders: Readers = { ...readers, project: (checkout) => (checkout === SECONDARY ? ROOT : checkout) };
  const points = await readPoints([other], [], ROOT, projectReaders, bashDenies(RULES));
  assert.deepEqual(points.map((point) => [point.number, point.kind, point.root]), [[30, 'plan', ROOT]]);
  assert.deepEqual(await readPoints([other], [], '/w/other', projectReaders, bashDenies(RULES)), []);
  companionSaid(db, ROOT, "j'approuve le plan de #30", 1500);
  assert.equal(await relayDecision(db, ROOT, points, { id: points[0].id, decision: 'approve', quote: "j'approuve le plan de #30" }, readers, verb, 1600), '#30: plan approved');
  assert.equal(sent.length, 1);
  pass(db, [companion, other], 1000);
  assert.equal(pass(db, [companion, other], 1061).summaries[0]?.points, '#30 plan', 'the companion of the project is told');
});

test('a plan its hook saw (attention plan, asks empty) is told as a plan and listed as one; the agent\'s words never type a point (#1357)', async () => {
  const db = opened();
  const plan = task(20, { asks: '-', attention: 'plan' });
  const worded = task(21, { asks: 'Should the plan keep the old format?', attention: 'question', since: '1010' });
  pass(db, [companion, plan, worded], 1000);
  assert.equal(pass(db, [companion, plan, worded], 1061).summaries[0].points, '#20 plan, #21 question');
  const screenPlan: Menu = { context: [], question: 'Would you like to proceed?', choices: [{ key: '1', label: 'Yes, and use auto mode', keys: '1' }, { key: '2', label: 'No, keep planning', keys: '2' }] };
  const { readers } = setup({ 'shop-20': screenPlan, 'shop-21': questionMenu });
  assert.equal((await pointOf([plan, worded], readers, 20)).kind, 'plan');
  assert.equal((await pointOf([plan, worded], readers, 21)).kind, 'question');
  assert.deepEqual(waitingPoints([plan, worded], []).map((point) => point.kind), ['plan', 'question']);
  assert.deepEqual(waitingPoints([{ ...plan, attention_actor: '-' }, worded], [{ root: ROOT, number: '20', merge: 'auto' }]).map((point) => point.kind), ['question']);
});

test('a companion\'s blocked report is a card of the user, titled by its project and answered to it; its companion is not told of its own question', async () => {
  const db = opened();
  const asking = { ...companion, agent_status: 'done', stage: 'toi', source: 'report', attention: 'report', attention_actor: 'you', asks: 'Which account?', title: '' };
  const { sent, readers, verb } = setup({}, { [ROOT]: { question: 'Which account?', options: ['Pro', 'Perso'] } });
  const points = await readPoints([asking, companion], [], ROOT, readers, bashDenies(RULES));
  assert.deepEqual(points.map(({ path: at, title, kind, text, choices }) => ({ at, title, kind, text, choices })), [{ at: ROOT, title: 'shop', kind: 'report', text: 'Which account?', choices: ['Pro', 'Perso'] }]);
  await decideOnCard(db, ROOT, points, { id: points[0].id, decision: 'answer', choice: 'Pro' }, readers, verb, 2000);
  assert.deepEqual(sent, [['reply', ['shop-orch', 'Pro']]]);
  assert.deepEqual(waitingPoints([asking], []), []);
  assert.deepEqual(await readPoints([{ ...asking, agent_status: 'blocked', attention: 'permission', source: 'screen' }], [], ROOT, readers, bashDenies(RULES)), [], 'its own menus stay in its chat');
});

const openPlan = '## Plan\n1. Add the CSV endpoint\n\n## Open points\n- Which column order?';
const autopilotOn = (number: number) => [{ root: ROOT, number: String(number), merge: 'auto' }];

test('a plan that blocks in autopilot, its session started before the loop merged alone, waits on you: a point, told (#1359)', async () => {
  const db = opened();
  const blocked = task(30, { attention: 'plan', attention_actor: 'you', attention_ack: 'answer' });
  const loop = autopilotOn(30);
  assert.deepEqual(waitingPoints([blocked], loop).map((point) => [point.number, point.kind]), [[30, 'plan']]);
  pass(db, [companion, blocked], 1000, { loop });
  assert.equal(pass(db, [companion, blocked], 1061, { loop }).summaries[0].points, '#30 plan');
  const { readers } = setup({ 'shop-30': planMenu });
  const points = await readPoints([blocked], loop, ROOT, readers, bashDenies(RULES));
  assert.deepEqual(points.map((point) => [point.number, point.kind]), [[30, 'plan']]);
});

test('a plan the autopilot\'s gate held for its open points waits on you: in decisions and in the summary (#1359)', async () => {
  const db = opened();
  const held = task(31, { attention: 'plan', attention_actor: 'you', attention_ack: 'answer' });
  const loop = autopilotOn(31);
  pass(db, [companion, held], 1000, { loop });
  assert.equal(pass(db, [companion, held], 1061, { loop }).summaries[0].points, '#31 plan');
  const { readers } = setup({ 'shop-31': planMenu });
  const points = await readPoints([held], loop, ROOT, { ...readers, plan: async () => openPlan }, bashDenies(RULES));
  assert.deepEqual(points.map((point) => [point.number, point.kind, point.text]), [[31, 'plan', openPlan]]);
});

test('off: nothing is queued', () => {
  const db = opened();
  const tasks = [companion, task(12, { asks: 'Approve this plan?' })];
  assert.deepEqual(pass(db, tasks, 1000, { enabled: false }), { summaries: [], next: null });
  assert.deepEqual(pass(db, tasks, 2000, { enabled: false }), { summaries: [], next: null });
});

test('a task in autopilot has no plan in the summary when the autopilot approves it, but its question is in it', () => {
  const db = opened();
  const loop = [{ root: ROOT, number: '12', merge: 'auto' }];
  pass(db, [companion, task(12, { attention: 'plan', attention_actor: '-' })], 1000, { loop });
  assert.deepEqual(pass(db, [companion, task(12, { attention: 'plan', attention_actor: '-' })], 1100, { loop }), { summaries: [], next: null });
  pass(db, [companion, task(12, { asks: 'Keep the old format alongside?', since: '1200' })], 1200, { loop });
  assert.equal(pass(db, [companion, task(12, { asks: 'Keep the old format alongside?', since: '1200' })], 1300, { loop }).summaries[0].points, '#12 question');
});

test('a click on a card decides a question, a plan and a permission by the same verbs, with no quote, a critical point too', async () => {
  const db = opened();
  const tasks = [task(12, { asks: 'Approve this plan?' }), task(14), task(15)];
  const { sent, readers, verb } = setup({ 'shop-12': planMenu, 'shop-14': questionMenu, 'shop-15': permission('git push --force origin main') });
  const points = await readPoints(tasks, [], ROOT, readers, bashDenies(RULES));
  const of = (number: number) => points.find((one) => one.number === number)!;
  assert.ok(of(15).critical, 'the permission is critical: relay_decision would refuse it');
  assert.deepEqual(await decideOnCard(db, ROOT, points, { id: of(14).id, decision: 'answer', choice: 'No' }, readers, verb, 2000), { number: 14, outcome: 'question answered' });
  assert.deepEqual(await decideOnCard(db, ROOT, points, { id: of(12).id, decision: 'approve' }, readers, verb, 2001), { number: 12, outcome: 'plan approved' });
  assert.deepEqual(await decideOnCard(db, ROOT, points, { id: of(15).id, decision: 'deny' }, readers, verb, 2002), { number: 15, outcome: 'permission denied' });
  assert.deepEqual(sent, [['keys', ['shop-14', '2']], ['keys', ['shop-12', '1']], ['keys', ['shop-15', '2']]]);
  const rows = db.prepare('SELECT number, decided_by, quote, said_id, outcome FROM user_decisions ORDER BY id').all();
  assert.deepEqual(rows.map((row) => ({ ...row })), [14, 12, 15].map((number) => ({ number, decided_by: 'user', quote: '', said_id: null, outcome: 'sent' })));
  assert.match(String(decisionMessages(db, of(14).path, 0)[0].text), /^Decided by the user on the card in the companion's chat: “No” \(question answered\)$/);
  const cards = decisionCards(db, ROOT, [], 2003);
  assert.deepEqual(cards.decided.map((one) => [one.number, one.by, one.decision]), [[14, 'user', 'answer'], [12, 'user', 'approve'], [15, 'user', 'deny']]);
});

test('a card refuses a point gone or of another project, and a decision its kind does not take', async () => {
  const db = opened();
  const tasks = [task(14)];
  const { sent, readers, verb } = setup({ 'shop-14': questionMenu });
  const points = await readPoints(tasks, [], ROOT, readers, bashDenies(RULES));
  await assert.rejects(decideOnCard(db, ROOT, points, { id: 'gone', decision: 'answer', choice: 'No' }, readers, verb, 2000), /decided elsewhere or asked again/);
  await assert.rejects(decideOnCard(db, '/w/other', points, { id: points[0].id, decision: 'answer', choice: 'No' }, readers, verb, 2000), /decided elsewhere or asked again/);
  await assert.rejects(decideOnCard(db, ROOT, points, { id: points[0].id, decision: 'allow' }, readers, verb, 2000), /a question takes answer/);
  assert.deepEqual(sent, []);
  assert.deepEqual((db.prepare('SELECT outcome FROM user_decisions').all() as { outcome: string }[]).map((row) => row.outcome), ['refused', 'refused', 'refused']);
});

test("the companion's opinion on a point shows on its card, and stays when the point is asked again", async () => {
  const db = opened();
  const { readers } = setup({ 'shop-14': questionMenu });
  const first = await readPoints([task(14)], [], ROOT, readers, bashDenies(RULES));
  noteOpinion(db, first, first[0].id, '  No:  nothing reads it. ', 2000);
  assert.equal(decisionCards(db, ROOT, first, 2001).points[0].opinion, 'No: nothing reads it.');
  const again = await readPoints([task(14, { since: '3000' })], [], ROOT, readers, bashDenies(RULES));
  assert.notEqual(again[0].id, first[0].id);
  assert.equal(decisionCards(db, ROOT, again, 3001).points[0].opinion, 'No: nothing reads it.');
  assert.throws(() => noteOpinion(db, again, 'gone', 'x', 3002), /decision changed/);
});

test("the companion's correction of a plan is ready on its card, kept when the same plan is asked again, lost when it changes (#1993)", async () => {
  const db = opened();
  const { readers } = setup({ 'shop-12': planMenu, 'shop-14': questionMenu });
  const read = (since: string, plan?: string) => readPoints([task(12, { asks: 'Approve this plan?', since })], [], ROOT, plan === undefined ? readers : { ...readers, plan: async () => plan }, bashDenies(RULES));
  const shown = (points: Point[], at: number) => (({ opinion, feedback }) => [opinion, feedback])(decisionCards(db, ROOT, points, at).points[0]);
  const first = await read('1000');
  noteOpinion(db, first, first[0].id, 'Correct one point: no test.', 1100, '  Add a test:\n- an empty list ');
  assert.deepEqual(shown(first, 1101), ['Correct one point: no test.', 'Add a test:\n- an empty list']);
  const again = await read('2000');
  assert.notEqual(again[0].id, first[0].id);
  assert.deepEqual(shown(again, 2001), ['Correct one point: no test.', 'Add a test:\n- an empty list']);
  assert.deepEqual(shown(await read('3000', '1. Add the CSV endpoint\n2. A test'), 3001), ['', '']);
  noteOpinion(db, again, again[0].id, '', 3100);
  assert.deepEqual(shown(again, 3101), ['', ''], 'an empty opinion clears the correction, asked again or not');
  const unread = await read('4000', '');
  noteOpinion(db, unread, unread[0].id, 'Correct it.', 4001, 'Split it.');
  assert.deepEqual(shown(unread, 4002), ['Correct it.', 'Split it.']);
  assert.deepEqual(shown(await read('5000', ''), 5001), ['', ''], 'a plan omac could not read is never taken for the one before');
  const question = await readPoints([task(14)], [], ROOT, readers, bashDenies(RULES));
  assert.throws(() => noteOpinion(db, question, question[0].id, 'No.', 6000, 'x'), /for a plan only/);
  assert.throws(() => noteOpinion(db, unread, unread[0].id, ' ', 6000, 'x'), /say in one sentence/);
});

test('a plan sent back from its card gives its agent the text as changed, and tells the companion; a bare refusal does not (#1993)', async () => {
  const db = opened();
  const { sent, readers, verb } = setup({ 'shop-12': planMenu, 'shop-13': planMenu });
  const points = await readPoints([task(12, { asks: 'Approve this plan?' }), task(13, { asks: 'Approve this plan?' })], [], ROOT, readers, bashDenies(RULES));
  noteOpinion(db, points, points[0].id, 'Correct it.', 1100, 'Add a test.');
  const back = await decideOnCard(db, ROOT, points, { id: points[0].id, decision: 'refuse', text: 'Add two tests for $& (#40).' }, readers, verb, 2000);
  assert.deepEqual(back.sentBack, { root: ROOT, path: '/w/shop-wt/12', number: 12, title: 'Task 12', text: 'Add two tests for $& (#40).' });
  assert.equal(sentBackText('#{number} ({title}): {text}\n', back.sentBack!), '#12 (Task 12): Add two tests for $& (#40).');
  assert.deepEqual(await decideOnCard(db, ROOT, points, { id: points[1].id, decision: 'refuse' }, readers, verb, 2001), { number: 13, outcome: 'plan refused' });
  assert.deepEqual(sent, [['reply', ['shop-12', 'Add two tests for $& (#40).']], ['keys', ['shop-13', '3']]]);
  assert.deepEqual(decisionCards(db, ROOT, [], 2002).decided.map((one) => [one.number, one.decision, one.choice]), [[12, 'refuse', 'Add two tests for $& (#40).'], [13, 'refuse', '']]);
});

test('a plan approved on its card gives no second card while its row still says blocked, nor once the agent works (#1792)', async () => {
  const db = opened();
  const { readers, verb } = setup({ 'shop-12': planMenu });
  const blocked = task(12, { asks: 'Approve this plan?', attention: 'plan', attention_actor: 'you', since: '1000' });
  const stale: Readers = { ...readers, plan: async () => '' };
  const working = { ...blocked, agent_status: 'working', attention: '-', asks: '-', since: '1030' };
  const cards = async (tasks: Row[], reading: Readers, at: number) => decisionCards(db, ROOT, undecided(db, await readPoints(tasks, [], ROOT, reading, bashDenies(RULES))), at).points;
  const steps: [string, Row[], Readers, number, number][] = [
    ['the plan declared: one card', [blocked], readers, 1001, 1],
    ['approved, the transcript past ExitPlanMode, the row and menu not yet relayed', [blocked], stale, 1010, 0],
    ['question back to null: the agent works', [working], stale, 1030, 0],
    ['a new plan later: one card again', [{ ...blocked, since: '2000' }], readers, 2001, 1],
  ];
  for (const [what, tasks, reading, at, count] of steps) {
    if (at === 1010) {
      const [first] = await cards([blocked], readers, 1002);
      await decideOnCard(db, ROOT, [first as Point], { id: first.id, decision: 'approve' }, readers, verb, 1005);
    }
    assert.equal((await cards(tasks, reading, at)).length, count, what);
  }
});
