import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveLine } from './liveLine.ts';

test('a tool says what it does in words, never its command, path or query', () => {
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Bash', detail: 'S=~/.local/state/omac; for i in 1 2 3; do wc -l < $S/apns-live.tsv; done' }), { key: 'phone.live.tool.run', params: {} });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Read', detail: '/home/me/shop/packages/code/web/src/Threads.tsx' }), { key: 'phone.live.tool.read_file', params: { file: 'Threads.tsx' } });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Read', detail: '/home/me/shop/a-very-long-generated-file-name-for-tests.json' }), { key: 'phone.live.tool.read', params: {} });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Edit', detail: 'src/app.ts' }), { key: 'phone.live.tool.edit_file', params: { file: 'app.ts' } });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Write', detail: '' }), { key: 'phone.live.tool.edit', params: {} });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Grep', detail: 'password=' }), { key: 'phone.live.tool.search', params: {} });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'WebFetch', detail: 'https://example.com/secret?token=1' }), { key: 'phone.live.tool.web', params: {} });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'Agent', detail: 'Find the bug in auth' }), { key: 'phone.live.tool.agent', params: {} });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'mcp__omac__notes_write', detail: 'the whole note' }), { key: 'phone.live.tool.mcp', params: { tool: 'omac · notes write' } });
  assert.deepEqual(liveLine({ kind: 'tool', tool: 'SomethingNew', detail: 'rm -rf /tmp/x' }), { key: 'phone.live.tool.other', params: {} });
});

test('thinking and waiting keep their words; nothing known says nothing', () => {
  assert.deepEqual(liveLine({ kind: 'thinking' }), { key: 'phone.live.thinking', params: {} });
  assert.deepEqual(liveLine({ kind: 'waiting' }), { key: 'phone.live.waiting', params: {} });
  assert.deepEqual(liveLine({}), { key: '', params: {} });
});
