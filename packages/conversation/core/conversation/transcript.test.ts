import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { TranscriptReader, openWorkList, type Transcript } from './transcript.ts';
const plansFallback = () => `${process.env.OMAC_CLAUDE_DEFAULT_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')}/plans`;

process.env.CLAUDE_CONFIG_DIR = '/home/user/.claude';
delete process.env.OMAC_CLAUDE_DEFAULT_DIR;

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'tests', 'fixtures', 'transcript');
const ROOT = '/work/project';
const scratchFolders: string[] = [];
process.on('exit', () => {
  for (const folder of scratchFolders) fs.rmSync(folder, { recursive: true, force: true });
});
const scratch = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'transcript-'));
  scratchFolders.push(folder);
  return folder;
};

const fixtures = fs.readdirSync(FIXTURES).filter((name) => name.endsWith('.jsonl')).map((name) => {
  const base = name.slice(0, -'.jsonl'.length);
  const expected = fs.readFileSync(path.join(FIXTURES, `${base}.expected`), 'utf8').split('\n').filter((line) => !line.startsWith('lines read:'));
  return { base, kind: base.split('.').pop()!, lines: fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n').filter(Boolean), expected: JSON.parse(expected.join('\n')) };
});

const withoutFile = ({ file, ...rest }: Transcript) => rest;

for (const fixture of fixtures) {
  test(`${fixture.base} read at once is what omac transcript answered`, async () => {
    const file = path.join(scratch(), 'session.jsonl');
    fs.writeFileSync(file, fixture.lines.join('\n') + '\n');
    const { data } = await new TranscriptReader(file, fixture.kind, ROOT, false, plansFallback()).read();
    assert.deepEqual(withoutFile(data), fixture.expected);
  });

  test(`${fixture.base} read line by line gives the same`, async () => {
    const file = path.join(scratch(), 'session.jsonl');
    fs.writeFileSync(file, '');
    const reader = new TranscriptReader(file, fixture.kind, ROOT, false, plansFallback());
    let data = (await reader.read()).data;
    for (const line of fixture.lines) {
      fs.appendFileSync(file, line + '\n');
      data = (await reader.read()).data;
    }
    assert.deepEqual(withoutFile(data), fixture.expected);
  });
}

test("what the user wrote to the companion's Slack bot is theirs, marked Slack", async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const at = '2026-10-26T10:00:00.000Z';
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', uuid: 'u1', timestamp: at, message: { role: 'user', content: '[Slack] Où en est-on ?\n[omac] Since your last message, nothing moved.' } })}\n`);
  const messages = (await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read()).data.messages;
  assert.deepEqual(messages.map(({ role, text, via }) => ({ role, text, via })), [
    { role: 'user', text: 'Où en est-on ?', via: 'slack' },
    { role: 'omac', text: 'Since your last message, nothing moved.', via: undefined },
  ]);
});

test("what the user wrote to the companion's Telegram bot is theirs, marked Telegram", async () => {
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2026-12-19T10:00:00.000Z', message: { role: 'user', content: '[Telegram] Rappelle-moi le dentiste' } })}\n`);
  const messages = (await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read()).data.messages;
  assert.deepEqual(messages.map(({ role, text, via }) => ({ role, text, via })), [{ role: 'user', text: 'Rappelle-moi le dentiste', via: 'telegram' }]);
});

test('a line still being written is parsed once it is complete', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const line = JSON.stringify({ type: 'assistant', uuid: 'a1', timestamp: '2026-10-26T10:00:00.000Z', message: { content: [{ type: 'text', text: 'hello' }] } });
  fs.writeFileSync(file, line.slice(0, 40));
  const reader = new TranscriptReader(file, 'claude', ROOT, false, plansFallback());
  assert.equal((await reader.read()).data.messages.length, 0);
  fs.appendFileSync(file, line.slice(40));
  assert.equal((await reader.read()).data.messages.length, 1);
  fs.appendFileSync(file, '\n');
  assert.equal((await reader.read()).data.messages.length, 1);
});

test('a message tells the context of its turn, read along or again', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const turn = (uuid: string, part: Record<string, unknown>, cacheRead: number) => JSON.stringify({ type: 'assistant', uuid, timestamp: '2026-10-26T10:00:00.000Z',
    message: { content: [part], usage: { input_tokens: 10, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0 } } });
  const brief = JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2026-10-26T10:00:00.000Z', message: { content: 'z'.repeat(600_000) } });
  fs.writeFileSync(file, brief + '\n' + turn('a1', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }, 65_000) + '\n');
  const reader = new TranscriptReader(file, 'claude', ROOT, false, plansFallback());
  await reader.read();
  fs.appendFileSync(file, turn('a2', { type: 'text', text: 'done' }, 80_000) + '\n');
  const last = (await reader.read()).data.messages.at(-1);
  assert.equal(last?.contextTokens, 80_010);
  assert.equal((await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read()).data.messages.at(-1)?.contextTokens, 80_010);
});

test('a tool marked failed by a later line is failed in the next read', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const call = JSON.stringify({ type: 'assistant', uuid: 'a1', timestamp: '2026-10-26T10:00:00.000Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'false' } }] } });
  const result = JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2026-10-26T10:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'boom' }] } });
  fs.writeFileSync(file, call + '\n');
  const reader = new TranscriptReader(file, 'claude', ROOT, false, plansFallback());
  assert.equal((await reader.read()).data.messages[0].failed, false);
  fs.appendFileSync(file, result + '\n');
  assert.equal((await reader.read()).data.messages[0].failed, true);
});

test('a truncated or replaced file is read again from its start', async () => {
  const dir = scratch();
  const file = path.join(dir, 'session.jsonl');
  const entry = (uuid: string, text: string) => JSON.stringify({ type: 'assistant', uuid, timestamp: '2026-10-26T10:00:00.000Z', message: { content: [{ type: 'text', text }] } }) + '\n';
  fs.writeFileSync(file, entry('a', 'one') + entry('b', 'two'));
  const reader = new TranscriptReader(file, 'claude', ROOT, false, plansFallback());
  assert.equal((await reader.read()).reset, true);
  fs.appendFileSync(file, entry('c', 'three'));
  const appended = await reader.read();
  assert.equal(appended.reset, false);
  assert.deepEqual(appended.data.messages.map((message) => message.id), ['a.0', 'b.0', 'c.0']);

  fs.writeFileSync(file, entry('d', 'new'));
  const truncated = await reader.read();
  assert.equal(truncated.reset, true);
  assert.deepEqual(truncated.data.messages.map((message) => message.id), ['d.0']);

  const elsewhere = path.join(dir, 'other.jsonl');
  fs.writeFileSync(elsewhere, entry('e', 'long enough to be larger than before') + entry('f', 'and more'));
  fs.renameSync(elsewhere, file);
  const replaced = await reader.read();
  assert.equal(replaced.reset, true);
  assert.deepEqual(replaced.data.messages.map((message) => message.id), ['e.0', 'f.0']);
});

test('one line appended to a 78 MB transcript is read in under 50 ms', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const entry = (index: number) => JSON.stringify({
    type: index % 2 ? 'user' : 'assistant', uuid: `uuid-${index}`, timestamp: '2026-10-26T10:00:00.000Z',
    message: { role: index % 2 ? 'user' : 'assistant', content: index % 2 ? `question ${index} ${'x'.repeat(300)}` : [{ type: 'text', text: `answer ${index} ${'y'.repeat(300)}` }] },
  }) + '\n';
  const fd = fs.openSync(file, 'w');
  let size = 0;
  for (let index = 0; size < 78_000_000; index += 1) {
    const chunk = Array.from({ length: 1000 }, (_, offset) => entry(index * 1000 + offset)).join('');
    fs.writeSync(fd, chunk);
    size += Buffer.byteLength(chunk);
  }
  fs.closeSync(fd);
  const reader = new TranscriptReader(file, 'claude', ROOT, false, plansFallback());
  const first = await reader.read();
  assert.equal(first.data.messages.length, 400);
  fs.appendFileSync(file, entry(-2).replace('uuid--2', 'uuid-last'));
  const started = performance.now();
  const { data, reset } = await reader.read();
  const took = performance.now() - started;
  assert.equal(reset, false);
  assert.equal(data.messages.at(-1)?.id, 'uuid-last.0');
  assert.ok(took < 50, `took ${took.toFixed(1)} ms`);
});

test('more appended than the window since the last read is read again from the tail', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const failed = (text: string) => JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', type: 'fail', text });
  fs.writeFileSync(file, failed('first') + '\n');
  const reader = new TranscriptReader(file, 'stack', ROOT, false, plansFallback());
  await reader.read();
  const pad = JSON.stringify({ type: 'other', pad: 'x'.repeat(1_000_000) });
  fs.appendFileSync(file, Array(4).fill(pad).join('\n') + '\n' + failed('last') + '\n');
  const { reset, data } = await reader.read();
  assert.equal(reset, true);
  assert.deepEqual(data.messages.map((message) => message.text), ['The environment did not come up: last']);
});

test('a plan file is read only when it really is in the plans folder, not through a link out of it', async () => {
  const home = scratch();
  fs.mkdirSync(path.join(home, 'projects', 'p'), { recursive: true });
  fs.mkdirSync(path.join(home, 'plans'));
  fs.writeFileSync(path.join(home, 'plans', 'kept.md'), '# Kept\n');
  fs.writeFileSync(path.join(home, 'secret.md'), '# Secret\n');
  fs.symlinkSync(path.join(home, 'secret.md'), path.join(home, 'plans', 'link.md'));
  const file = path.join(home, 'projects', 'p', 'session.jsonl');
  const exit = (uuid: string, name: string) => JSON.stringify({ type: 'assistant', uuid, timestamp: '2026-01-01T00:00:00Z',
    message: { content: [{ type: 'tool_use', id: uuid, name: 'ExitPlanMode', input: { planFilePath: path.join(home, 'plans', name) } }] } });
  fs.writeFileSync(file, exit('u1', 'kept.md') + '\n' + exit('u2', 'link.md') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  assert.deepEqual(data.messages.map((message) => message.plan ?? null), ['# Kept\n', null]);
});

test('an ExitPlanMode carries its plan cut into steps and, once approved, the plan Claude went on with', async () => {
  const home = scratch();
  fs.mkdirSync(path.join(home, 'projects', 'p'), { recursive: true });
  const file = path.join(home, 'projects', 'p', 'session.jsonl');
  const plan = '## Steps\n1. Read the parser\n2. Fix the total\n';
  const edited = '## Steps\n1. Read the parser\n2. Fix the total\n3. Add a test\n';
  const lines = [
    { type: 'assistant', uuid: 'u1', timestamp: '2026-01-01T00:00:00Z', message: { content: [{ type: 'tool_use', id: 'c1', name: 'ExitPlanMode', input: { plan } }] } },
    { type: 'user', uuid: 'u2', timestamp: '2026-01-01T00:00:05Z', toolUseResult: { plan: edited, planWasEdited: true },
      message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'User has approved your plan.' }] } },
  ].map((line) => JSON.stringify(line));
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  const exit = data.messages.find((message) => message.text === 'ExitPlanMode');
  assert.deepEqual(exit?.planSteps?.steps.map((step: { title: string }) => step.title), ['Read the parser', 'Fix the total']);
  assert.equal(exit?.approvedPlan, edited);
});

test('an ExitPlanMode with an empty input is unreadable when the host app hands the reader no plan drafts (#1722)', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const plan = '/root/.claude/plans/brave-plan.md';
  const call = (uuid: string, name: string, input: object) => JSON.stringify({ type: 'assistant', uuid, timestamp: '2026-01-01T00:00:00Z',
    message: { content: [{ type: 'tool_use', id: uuid, name, input }] } });
  fs.writeFileSync(file, [
    call('u1', 'Write', { file_path: plan, content: '## Steps\n1. Read the parser\n2. Fix it\n' }),
    call('u2', 'ExitPlanMode', {}),
  ].join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  const exit = data.messages.find((message) => message.text === 'ExitPlanMode');
  assert.equal(exit?.plan, undefined);
  assert.equal(exit?.planUnreadable, true);
});

test('the command answers when run through a link to the checkout, as ~/.config/omac is', () => {
  const link = path.join(scratch(), 'omac');
  fs.symlinkSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..'), link);
  const fixture = fixtures[0];
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, fixture.lines.join('\n') + '\n');
  const run = spawnSync(process.execPath, [path.join(link, 'packages', 'conversation', 'core', 'transcript.ts'), file, fixture.kind, ROOT], { encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.deepEqual(withoutFile(JSON.parse(run.stdout)), fixture.expected);
});

test('a TaskCreate after a fully completed work list starts a new list', () => {
  const messages = fixtures.find((fixture) => fixture.base === 'task-lists-two.claude')!.expected.messages;
  const lists = messages.filter((message: { todos?: unknown }) => message.todos).map((message: { todos: { text: string }[] }) => message.todos.map((todo) => todo.text));
  assert.deepEqual(lists[3], ['Read the cart spec', 'Write the endpoint']);
  assert.deepEqual(lists[4], ['Write the cart tests']);
});

test('a work list begun long before the tail read again is whole and up to date', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const line = (entry: Record<string, unknown>) => JSON.stringify({ isSidechain: false, timestamp: '2026-10-26T10:00:00.000Z', ...entry }) + '\n';
  const call = (uuid: string, id: string, name: string, input: Record<string, unknown>) =>
    line({ type: 'assistant', uuid, message: { role: 'assistant', content: [{ id, input, name, type: 'tool_use' }] } });
  const created = (uuid: string, call: string, task: string) =>
    line({ type: 'user', uuid, message: { role: 'user', content: [{ content: `Task #${task} created`, tool_use_id: call, type: 'tool_result' }] }, toolUseResult: { task: { id: task } } });
  const padLine = line({ type: 'user', uuid: 'pad', message: { content: 'x'.repeat(1_000_000) } });
  const pad = (count: number) => padLine.repeat(count);
  fs.writeFileSync(file, call('a1', 't1', 'TaskCreate', { subject: 'Read the spec' }) + created('u1', 't1', '1') + pad(30)
    + call('a2', 't2', 'TaskCreate', { subject: 'Write the code' }) + created('u2', 't2', '2') + pad(5)
    + call('a3', 't3', 'TaskUpdate', { taskId: '1', status: 'completed' }) + call('a4', 't4', 'TaskUpdate', { taskId: '2', status: 'in_progress' }));
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  assert.deepEqual(openWorkList(data.messages), [{ text: 'Read the spec', status: 'completed' }, { text: 'Write the code', status: 'in_progress' }]);
});

test('the card shows the last work list while a step is open, and none once all are done', () => {
  const step = (text: string, status: string) => ({ text, status });
  const open = [step('a', 'completed'), step('b', 'in_progress')];
  assert.deepEqual(openWorkList([{ todos: [step('a', 'pending')] }, { text: 'x' }, { todos: open }]), open);
  assert.equal(openWorkList([{ todos: open }, { todos: [step('a', 'completed')] }]), null);
  assert.equal(openWorkList([{ text: 'x' }]), null);
});

test('a message of yours is shown as written, whatever it quotes', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const said = (uuid: string, content: string) => JSON.stringify({ type: 'user', uuid, timestamp: '2026-10-26T10:00:00.000Z', message: { content } }) + '\n';
  const quoted = 'A log:\nfoo <command-name>/clear</command-name> <bash-input>ls</bash-input>';
  fs.writeFileSync(file, said('u1', 'Caveat: this endpoint is slow') + said('u2', quoted) + said('u3', '[Image #1]')
    + said('u4', 'Caveat: The messages below were generated by the user while running local commands.')
    + said('u5', '<command-message>clear</command-message>\n<command-name>/clear</command-name>') + said('u6', '<bash-input>ls</bash-input>'));
  const { messages } = (await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read()).data;
  assert.deepEqual(messages.map((message) => [message.id, message.role, message.text]), [
    ['u1', 'user', 'Caveat: this endpoint is slow'], ['u2', 'user', quoted], ['u3', 'user', '(image)'],
    ['u5', 'user', '/clear'], ['u6', 'user', '! ls'],
  ]);
});

test('a step keeps its short form (activeForm) from TodoWrite, TaskCreate and TaskUpdate', async () => {
  const file = path.join(scratch(), 'session.jsonl');
  const line = (entry: Record<string, unknown>) => JSON.stringify({ isSidechain: false, timestamp: '2026-10-26T10:00:00.000Z', ...entry }) + '\n';
  const call = (uuid: string, name: string, input: Record<string, unknown>) =>
    line({ type: 'assistant', uuid, message: { role: 'assistant', content: [{ id: uuid, input, name, type: 'tool_use' }] } });
  fs.writeFileSync(file, call('a1', 'TodoWrite', { todos: [{ content: 'Extract the badge', activeForm: 'Extracting the badge', status: 'in_progress' }, { content: 'Wire it', status: 'pending' }] })
    + call('a2', 'TaskCreate', { subject: 'Write the docs', activeForm: 'Writing the docs' }));
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  const lists = data.messages.filter((message) => message.todos).map((message) => message.todos);
  assert.deepEqual(lists[0], [{ text: 'Extract the badge', status: 'in_progress', short: 'Extracting the badge' }, { text: 'Wire it', status: 'pending' }]);
  assert.deepEqual(lists[1], [{ text: 'Write the docs', status: 'pending', short: 'Writing the docs' }]);
});

test('a tool card never shows a value of the worktree .env files, nor the result of reading one', async () => {
  const root = scratch();
  fs.writeFileSync(path.join(root, '.env'), 'DB_PASSWORD="correct-horse-battery"\nSHORT=abc\n');
  const lines = [
    { type: 'assistant', uuid: 'u1', timestamp: '2026-11-10T09:00:00.000Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'echo correct-horse-battery' } }] } },
    { type: 'user', uuid: 'u2', timestamp: '2026-11-10T09:00:03.000Z', message: { content: [{ tool_use_id: 't1', type: 'tool_result', content: 'said correct-horse-battery and abc' }] } },
    { type: 'assistant', uuid: 'u3', timestamp: '2026-11-10T09:00:04.000Z', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'cat .env' } }] } },
    { type: 'user', uuid: 'u4', timestamp: '2026-11-10T09:00:05.000Z', message: { content: [{ tool_use_id: 't2', type: 'tool_result', content: 'OTHER=visible-but-hidden' }] } },
  ].map((line) => JSON.stringify(line));
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', root, false, plansFallback()).read();
  const [echo, cat] = data.messages;
  assert.equal(echo.result, 'said •••• and abc');
  assert.ok(!echo.detail.includes('correct-horse-battery') && !echo.args.includes('correct-horse-battery'));
  assert.equal(echo.ended - echo.time, 3);
  assert.equal(cat.status, 'ok');
  assert.equal(cat.result, undefined);
});

test('a tool result is kept as its start and end, a few kilobytes at most', async () => {
  const output = `${'a'.repeat(5000)}MIDDLE${'z'.repeat(50000)}`;
  const lines = [
    { type: 'assistant', uuid: 'u1', timestamp: '2026-11-10T09:00:00.000Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'make' } }] } },
    { type: 'user', uuid: 'u2', timestamp: '2026-11-10T09:00:03.000Z', message: { content: [{ tool_use_id: 't1', type: 'tool_result', content: output }] } },
  ].map((line) => JSON.stringify(line));
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  const result: string = data.messages[0].result;
  assert.ok(result.length < 2600 && result.includes('[…]') && !result.includes('MIDDLE'));
  assert.ok(result.startsWith('aaa') && result.endsWith('zzz'));
});

test('an omac report call names the files it hands over, quoted or not; another command names none (#1334)', async () => {
  const call = (id: string, command: string) => ({ type: 'assistant', uuid: id, timestamp: '2026-11-22T09:00:00.000Z', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const lines = [
    call('t1', `omac report --summary "Done" --file /tmp/shots/wide.png --file='phone shot.png' --file "./out/export.csv" --commit "x"`),
    call('t2', 'omac inbox post --title Hi --file wide.png'),
    call('t3', 'omac report --status done'),
  ].map((line) => JSON.stringify(line));
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  assert.deepEqual(data.messages.map((message) => message.reportFiles), [['wide.png', 'phone shot.png', 'export.csv'], undefined, undefined]);
});

test('the companion\'s artifact call names its artifact, another MCP tool none (#1335)', async () => {
  const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'assistant', uuid: id, timestamp: '2026-11-23T09:00:00.000Z', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const lines = [
    call('t1', 'mcp__omac__artifact', { name: ' Roadmap ', kind: 'html', content: '<h1>x</h1>' }),
    call('t2', 'mcp__omac__inbox_post', { name: 'Roadmap', title: 'x' }),
    call('t3', 'mcp__omac__artifact', { kind: 'html' }),
    call('t4', 'mcp__omac__artifact', { name: 'Agent thread', kind: 'demo', content: '{}' }),
    call('t6', 'mcp__omac__checklist', { action: 'add', title: ' Call Paul ', due: '2026-12-29' }),
    call('t7', 'mcp__omac__checklist', { action: 'edit', id: 3, title: 'Call Paul' }),
    call('t5', 'Bash', { command: 'omac report --demo "Agent thread:Lift tray,Satellites" --summary x' }),
  ].map((line) => JSON.stringify(line));
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  assert.deepEqual(data.messages.map((message) => message.artifact), ['Roadmap', undefined, undefined, 'Agent thread', undefined, undefined, 'Demo Agent thread']);
  assert.deepEqual(data.messages.map((message) => message.artifactKind), [undefined, undefined, undefined, 'demo', undefined, undefined, 'demo']);
  assert.deepEqual(data.messages.map((message) => message.line), [undefined, undefined, undefined, undefined, 'Call Paul', undefined, undefined], 'a line it wrote in the checklist (#2108)');
});

test('a proposal and the companion\'s POST to the cockpit\'s API are a card, its GET, the list of kinds and another tool none (#1421, #1469)', async () => {
  const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'assistant', uuid: id, timestamp: '2026-11-27T09:00:00.000Z', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const lines = [
    call('t1', 'mcp__omac__cockpit_action', { method: 'POST', path: '/api/workers/update', body: { worker: 'mac' }, why: 'Update the Mac' }),
    call('t2', 'mcp__omac__cockpit_action', { method: 'GET', path: '/api/workers', why: 'Read the machines' }),
    call('t3', 'mcp__omac__inbox_post', { method: 'POST', title: 'x' }),
    call('t4', 'mcp__omac__propose', { kind: 'ticket', fields: { title: 'x' }, why: 'y' }),
    call('t5', 'mcp__omac__propose', { kinds: true }),
  ].map((line) => JSON.stringify(line));
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  assert.deepEqual(data.messages.map((message) => message.proposal), [true, undefined, undefined, true, undefined]);
});

test('a call says when the thinking before it ended, never its words; one after words or a result says nothing (#2053)', async () => {
  const at = (second: number) => `2026-12-23T09:00:${String(second).padStart(2, '0')}.000Z`;
  const line = (second: number, part: object) => JSON.stringify({ parentUuid: null, isSidechain: false, message: { role: 'assistant', content: [part] }, type: 'assistant', uuid: `m${second}`, timestamp: at(second) });
  const thinking = (second: number) => line(second, { type: 'thinking', thinking: 'My secret plan, "timestamp":"2020-01-01T00:00:00.000Z"', signature: 'x' });
  const call = (second: number) => line(second, { type: 'tool_use', id: `t${second}`, name: 'Read', input: { file_path: '/a' } });
  const lines = [thinking(5), call(6), call(7), thinking(8), line(9, { type: 'text', text: 'Found it.' }), call(10)];
  const file = path.join(scratch(), 'session.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const { data } = await new TranscriptReader(file, 'claude', ROOT, false, plansFallback()).read();
  assert.deepEqual(data.messages.map((message) => message.thought), [Date.parse(at(5)) / 1000, undefined, undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(data), /secret plan/);
});
