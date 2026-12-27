import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promptOf, subagentCalled, subagentOf, subagentsFolder, subagentsOf } from './subagents.ts';
import { TranscriptReader } from './transcript.ts';

const line = (entry: Record<string, unknown>) => JSON.stringify(entry) + '\n';

function session() {
  const dir = tempDir('subagents-');
  const transcript = path.join(dir, 'session.jsonl');
  fs.writeFileSync(transcript, line({
    type: 'assistant', uuid: 'a1', isSidechain: false, timestamp: '2026-10-28T21:58:10.000Z',
    message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { description: 'Map the od differences', subagent_type: 'Explore', prompt: 'Find which fixtures use od.' } }] },
  }));
  const folder = subagentsFolder(transcript);
  fs.mkdirSync(folder, { recursive: true });
  const sidechain = { isSidechain: true, agentId: 'abc123' };
  fs.writeFileSync(path.join(folder, 'agent-abc123.jsonl'),
    line({ ...sidechain, type: 'user', uuid: 's1', timestamp: '2026-10-28T21:58:11.000Z', message: { role: 'user', content: 'Find which fixtures use od.' } })
    + line({ ...sidechain, type: 'assistant', uuid: 's2', timestamp: '2026-10-28T21:58:12.000Z', message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Grep', input: { pattern: 'od -' } }] } })
    + line({ ...sidechain, type: 'assistant', uuid: 's3', timestamp: '2026-10-28T21:58:14.000Z', message: { content: [{ type: 'tool_use', id: 'toolu_3', name: 'SubagentHandback', input: { message: '3 fixtures use od.' } }] } }));
  fs.writeFileSync(path.join(folder, 'agent-abc123.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Map the od differences', toolUseId: 'toolu_1', finished: true }));
  fs.writeFileSync(path.join(folder, 'agent-run2.jsonl'),
    line({ ...sidechain, agentId: 'run2', type: 'user', uuid: 'r1', timestamp: '2026-10-28T21:59:00.000Z', message: { role: 'user', content: 'Run the loop fixtures.' } })
    + line({ ...sidechain, agentId: 'run2', type: 'assistant', uuid: 'r2', timestamp: '2026-10-28T21:59:01.000Z', message: { content: [{ type: 'tool_use', id: 'toolu_4', name: 'Bash', input: { command: 'tests/run.sh loop' } }] } }));
  fs.writeFileSync(path.join(folder, 'agent-run2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Run the loop fixtures', toolUseId: 'toolu_5', finished: false }));
  return transcript;
}

test('the sub-agents of a session come from its subagents folder, in the order they started', async () => {
  const agents = await subagentsOf(session(), '/work');
  assert.deepEqual(agents.map(({ id, type, description, call, finished, step }) => ({ id, type, description, call, finished, step })), [
    { id: 'abc123', type: 'Explore', description: 'Map the od differences', call: 'toolu_1', finished: true, step: '3 fixtures use od.' },
    { id: 'run2', type: 'general-purpose', description: 'Run the loop fixtures', call: 'toolu_5', finished: false, step: 'Bash tests/run.sh loop' },
  ]);
  assert.equal(agents[0].started, Date.parse('2026-10-28T21:58:11.000Z') / 1000);
});

test("a sub-agent's transcript gives its prompt, its steps and what it sent back", async () => {
  const agent = await subagentOf(session(), 'abc123');
  assert.equal(agent?.prompt, 'Find which fixtures use od.');
  assert.equal(agent?.result, '3 fixtures use od.');
  assert.deepEqual(agent?.messages.map((message) => [message.role, message.text, message.detail]), [['tool', 'Grep', 'od -']]);
  assert.equal((await subagentOf(session(), 'run2'))?.result, '');
});

test('the Agent call that launched a sub-agent finds it', () => {
  assert.equal(subagentCalled(session(), 'toolu_1'), 'abc123');
  assert.equal(subagentCalled(session(), 'toolu_9'), '');
});

test('a sub-agent id that is no plain name, or a session without sub-agents, gives nothing', async () => {
  assert.equal(await subagentOf(session(), '../agent-abc123'), null);
  assert.deepEqual(await subagentsOf(path.join(os.tmpdir(), 'no-such-session.jsonl')), []);
});

test("the session's own chat skips the sub-agents' lines and marks the Agent call that launched one", async () => {
  const { data } = await new TranscriptReader(session(), 'claude', '').read();
  assert.deepEqual(data.messages.map(({ role, text, spawn, spawnType }) => ({ role, text, spawn, spawnType })), [
    { role: 'tool', text: 'Agent', spawn: 'toolu_1', spawnType: 'Explore' },
  ]);
});

test("a sub-agent's prompt drops the blocks the CLI wrapped around it, never the agent's own words", () => {
  const wrapped = 'Find the objectives API.\n\n<context_window_protection>\n<file_writing_policy>\nWrite files.\n</file_writing_policy>\n</context_window_protection>\n\n<system-reminder>\nBe brief.\n</system-reminder>';
  assert.equal(promptOf(wrapped), 'Find the objectives API.');
  assert.equal(promptOf('Compare <b>bold</b> and <one_line>tag</one_line> uses.'), 'Compare <b>bold</b> and <one_line>tag</one_line> uses.');
});
