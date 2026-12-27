import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TranscriptReader } from './transcript.ts';

test("the companion's [rien] to a notice of omac is shown nowhere; « Rien à ajouter, mais … » is (#1613)", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-transcript-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'session.jsonl');
  const at = '2026-12-04T10:00:00.000Z';
  const said = (uuid: string, text: string) => JSON.stringify({ type: 'assistant', uuid, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }] } });
  fs.writeFileSync(file, [
    JSON.stringify({ type: 'user', uuid: 'u1', timestamp: at, message: { role: 'user', content: '[omac] proposal 126 (Asana change): accepted by the user and done by omac: done.' } }),
    said('a1', '[rien]'), said('a2', ' [rien]. '), said('a3', '« [Rien] »'), said('a4', 'Rien à ajouter, mais la PR attend.'),
  ].join('\n') + '\n');
  const messages = (await new TranscriptReader(file, 'claude', '/work/project', false, path.join(folder, 'plans')).read()).data.messages;
  assert.deepEqual(messages.map(({ role, text }) => ({ role, text })), [
    { role: 'omac', text: 'proposal 126 (Asana change): accepted by the user and done by omac: done.' },
    { role: 'agent', text: 'Rien à ajouter, mais la PR attend.' },
  ]);
});

test('an ExitPlanMode sent without its text shows the plan its session wrote, OMAC handing the reader its plan drafts (#1722)', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-transcript-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'session.jsonl');
  const at = '2026-12-04T10:00:00.000Z';
  const call = (uuid: string, name: string, input: object) => JSON.stringify({ type: 'assistant', uuid, timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: uuid, name, input }] } });
  fs.writeFileSync(file, [
    call('a1', 'Write', { file_path: '/worker/.claude/plans/fix.md', content: '## Steps\n1. Read the parser\n2. Fix the total\n' }),
    call('a2', 'Edit', { file_path: '/worker/.claude/plans/fix.md', old_string: 'the total', new_string: 'the total and its test' }),
    call('a3', 'ExitPlanMode', {}),
  ].join('\n') + '\n');
  const messages = (await new TranscriptReader(file, 'claude', '/work/project', false, path.join(folder, 'plans')).read()).data.messages;
  const exit = messages.find((message) => message.text === 'ExitPlanMode');
  assert.equal(exit?.plan, '## Steps\n1. Read the parser\n2. Fix the total and its test\n');
  assert.deepEqual(exit?.planSteps?.steps.map((step: { title: string }) => step.title), ['Read the parser', 'Fix the total and its test']);
  assert.equal(exit?.planUnreadable, undefined);
});
