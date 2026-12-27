import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CodexBridge } from './codex.ts';
import { omacServer } from '../lib/codexHooks.ts';

function open(thread = '', options = {}) {
  const sent: any[] = [], rows: any[] = [], activity: any[] = [], statuses: string[] = [], asks: string[] = [];
  let finished = 0;
  const bridge = new CodexBridge({
    send: message => sent.push(message), append: row => rows.push(row), pin: () => {},
    activity: value => activity.push(value), status: value => statuses.push(value),
    ask: value => asks.push(value), journal: () => {}, finished: () => finished++, fallen: assert.fail,
  }, options);
  bridge.begin(thread);
  bridge.inbox({ kind: 'prompt', text: 'first' });
  assert.equal(sent[0].method, 'initialize');
  bridge.event({ id: sent[0].id, result: {} });
  assert.equal(sent.at(-1).method, thread ? 'thread/resume' : 'thread/start');
  assert.equal(sent.at(-1).params.threadId, thread || undefined);
  bridge.event({ id: sent.at(-1).id, result: { thread: { id: 'one' }, model: 'test' } });
  assert.equal(sent.at(-1).method, 'turn/start');
  bridge.event({ id: sent.at(-1).id, result: { turn: { id: 'turn1' } } });
  const emit = (method: string, params: object, id?: number) => bridge.event({ method, params: { threadId: 'one', turnId: 'turn1', ...params }, id });
  return { bridge, sent, rows, activity, statuses, asks, emit, finished: () => finished };
}

test('Codex streams only the current thread, records answers and serializes turns', () => {
  const { bridge, emit, activity, rows, sent, finished } = open();
  emit('item/agentMessage/delta', { itemId: 'a', delta: 'yes' });
  emit('item/agentMessage/delta', { threadId: 'other', itemId: 'a', delta: 'no' });
  assert.equal(activity.at(-1).text, 'yes');
  emit('item/completed', { item: { type: 'agentMessage', id: 'a', text: 'yes' } });
  assert.deepEqual(rows.map(row => row.type), ['user', 'assistant']);
  assert.equal(activity.at(-1), null, 'a saved message leaves the live preview');
  bridge.inbox({ kind: 'prompt', text: 'second' });
  assert.equal(sent.filter(m => m.method === 'turn/start').length, 1);
  emit('turn/completed', { turn: { id: 'turn1', status: 'completed' } });
  assert.equal(sent.at(-1).params.input[0].text, 'second');
  assert.equal(finished(), 0);
});

test('Codex requests approval, interrupts a resumed turn and never delivers interrupted work', () => {
  const { emit, bridge, sent, statuses, asks, finished } = open('one');
  emit('item/commandExecution/requestApproval', { command: 'ls' }, 45);
  assert.match(asks.at(-1)!, /permission.*ls/s);
  assert.equal(statuses.at(-1), 'blocked');
  bridge.inbox({ kind: 'key', key: '2' });
  assert.deepEqual(sent.at(-1), { id: 45, result: { decision: 'decline' } });
  bridge.inbox({ kind: 'key', key: 'esc' });
  assert.equal(sent.at(-1).method, 'turn/interrupt');
  emit('turn/completed', { turn: { id: 'turn1', status: 'interrupted' } });
  assert.equal(finished(), 0);
  assert.equal(asks.at(-1), '');
});

test('Codex reports command failures and finishes only once on a completed turn', () => {
  const { emit, rows, activity, finished } = open();
  const item = { type: 'commandExecution', command: 'npm test', id: 'tool' };
  emit('item/started', { item });
  assert.equal(activity.at(-1).detail, 'npm test');
  emit('item/completed', { item: { ...item, status: 'failed', aggregatedOutput: 'failed test' } });
  assert.equal(rows.at(-1).message.content[0].is_error, true);
  const turn = { id: 'turn1', status: 'completed' };
  emit('turn/completed', { turn });
  emit('turn/completed', { turn });
  assert.equal(finished(), 1);
  assert.equal(activity.at(-1), null);
});

test('Codex holds an unresolved plan, accepts edits, then runs the approved version in code mode', () => {
  const { emit, sent, bridge, statuses, finished } = open('', { planning: true, auto: () => true, held: () => 'open points', implement: 'Implement' });
  assert.equal(sent.at(-1).params.collaborationMode.mode, 'plan');
  emit('item/completed', { item: { type: 'plan', id: 'p', text: 'review me' } });
  emit('turn/completed', { turn: { id: 'turn1', status: 'completed' } });
  assert.equal(statuses.at(-1), 'blocked');
  assert.equal(finished(), 0);
  bridge.inbox({ kind: 'plan', key: '1', plan: 'approved revision' });
  assert.equal(sent.at(-1).params.collaborationMode.mode, 'default');
  assert.match(sent.at(-1).params.input[0].text, /approved revision/);
});

test('the omac MCP server is accepted through a symlinked omac home, another command is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-mcp-'));
  try {
    fs.mkdirSync(path.join(dir, 'share', 'bin'), { recursive: true });
    const bin = path.join(dir, 'share', 'bin', 'omac');
    fs.writeFileSync(bin, '');
    fs.symlinkSync(path.join(dir, 'share'), path.join(dir, 'config'));
    const mcp = (command: string) => JSON.stringify({ mcpServers: { omac: { command, args: ['mcp', '--role', 'specialist'] } } });
    assert.match(omacServer(bin, mcp(path.join(dir, 'config', 'bin', 'omac'))), /^mcp_servers\.omac=\{command=/);
    assert.throws(() => omacServer(bin, mcp('/usr/bin/env')), /Invalid OMAC MCP server/);
    assert.throws(() => omacServer(bin, JSON.stringify({ mcpServers: { omac: { command: bin, args: ['serve'] } } })), /Invalid OMAC MCP server/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Codex reviews requests automatically and applies settings only to the next turn', () => {
  for (const thread of ['', 'one']) {
    const { bridge, sent, emit, rows } = open(thread);
    assert.equal(sent[2].params.approvalsReviewer, 'auto_review');
    assert.equal(sent[2].params.sandbox, 'workspace-write');
    bridge.inbox({ kind: 'prompt', text: '/model gpt-6.3-astra' });
    bridge.inbox({ kind: 'prompt', text: '/effort high' });
    emit('item/completed', { item: { type: 'agentMessage', text: 'answer' } });
    assert.equal(rows.at(-1).message.model, 'test');
    emit('turn/completed', { turn: { id: 'turn1', status: 'completed' } });
    bridge.inbox({ kind: 'prompt', text: 'next' });
    assert.equal(sent.at(-1).params.input[0].text, 'next');
    assert.equal(sent.at(-1).params.model, 'gpt-6.3-astra');
    assert.equal(sent.at(-1).params.effort, 'high');
  }
});

test('Codex keeps the OMAC artifact card and receipt without copying its source into chat', () => {
  const { emit, rows } = open();
  const item = { type: 'mcpToolCall', id: 'preview', server: 'omac', tool: 'artifact', arguments: { name: 'Menu', kind: 'demo', content: 'private source' } };
  emit('item/started', { item });
  const receipt = 'artifact Menu v1 (id 42)';
  emit('item/completed', { item: { ...item, status: 'completed', result: { content: [{ type: 'text', text: receipt }] } } });
  const call = rows.at(-2).message.content[0];
  assert.equal(call.name, 'mcp__omac__artifact');
  assert.deepEqual(call.input, { name: 'Menu', kind: 'demo' });
  assert.equal(rows.at(-1).message.content[0].content, receipt);
  assert.equal(rows.at(-1).message.content[0].tool_use_id, call.id);
});
