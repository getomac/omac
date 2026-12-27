import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { draftsOfTranscript, exitPlan, payloadPlan } from './planDraft.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const PLAN = '/root/.claude/plans/brave-plan.md';
const call = (name: string, input: object) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name, name, input }] } });
const write = (content: string, file = PLAN) => call('Write', { file_path: file, content });
const edit = (old_string: string, new_string: string, more = {}) => call('Edit', { file_path: PLAN, old_string, new_string, ...more });

test('the plan of an ExitPlanMode: its input, its file, else rebuilt from the transcript, else unreadable (#1722)', () => {
  const dir = tempDir('omac-plan-draft-');
  const file = path.join(dir, 'plan.md');
  fs.writeFileSync(file, '# On disk\n');
  const cases: [string, object, string[], { text: string; source: string }][] = [
    ['(a) plan in the input', { plan: '# Inline\n', planFilePath: file }, [write('# Drafted\n')], { text: '# Inline\n', source: 'input' }],
    ['(b) a readable plan file', { planFilePath: file }, [write('# Drafted\n')], { text: '# On disk\n', source: 'file' }],
    ['(c) empty input, a Write of a plan', {}, ['{"type":"user"}', write('# Plan\n\n1. Do it\n')], { text: '# Plan\n\n1. Do it\n', source: 'transcript' }],
    ['(d) empty input, a Write then two Edit', {}, [write('# Plan\n\n1. Do it\n2. Test\n'), edit('Do it', 'Build it'), call('Write', { file_path: '/w/README.md', content: 'x' }), edit('Test', 'Test it\n3. Ship')],
      { text: '# Plan\n\n1. Build it\n2. Test it\n3. Ship\n', source: 'transcript' }],
    ['(e) empty input, no plan', {}, [call('Write', { file_path: '/w/notes.md', content: '# not a plan' })], { text: '', source: 'unreadable' }],
    ['a file this machine lacks, its own draft', { planFilePath: PLAN }, [write('# Mine\n'), write('# Other\n', '/root/.claude/plans/other.md')], { text: '# Mine\n', source: 'transcript' }],
    ['an Edit of a plan never written is unreadable', {}, [edit('a', 'b')], { text: '', source: 'unreadable' }],
    ['a blank plan is unreadable', { plan: '  ' }, [write('\n')], { text: '', source: 'unreadable' }],
  ];
  for (const [name, input, lines, expected] of cases) assert.deepEqual(exitPlan(input, draftsOfTranscript(lines.join('\n'))), expected, name);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a hook payload rebuilds its plan from its transcript_path', () => {
  const dir = tempDir('omac-plan-draft-');
  const transcript = path.join(dir, 's.jsonl');
  fs.writeFileSync(transcript, `${write('# P\n\nOpen points: none\n')}\n`);
  assert.deepEqual(payloadPlan({ tool_input: {}, transcript_path: transcript }), { text: '# P\n\nOpen points: none\n', source: 'transcript' });
  assert.equal(payloadPlan({ tool_input: {}, transcript_path: path.join(dir, 'gone.jsonl') }).source, 'unreadable');
  fs.rmSync(dir, { recursive: true, force: true });
});
