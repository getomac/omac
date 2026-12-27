import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BACKGROUND_MAX_SECONDS, pendingIn } from './backgroundWork.ts';

const LAUNCHED_AT = Date.parse('2026-12-14T16:41:50Z') / 1000;

// A session transcript whose turn ended on one sub-agent launched in the background (agentId a1e5), not handed back.
function session(dir: string, notified = false): string {
  const file = path.join(dir, 'session.jsonl');
  const lines = [
    { type: 'user', isSidechain: false, timestamp: '2026-12-14T16:41:50.050Z', toolUseResult: { agentId: 'a1e5', status: 'async_launched' },
      message: { role: 'user', content: [{ tool_use_id: 'toolu_1', type: 'tool_result', content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: a1e5 (internal ID)' }] }] } },
    { type: 'assistant', isSidechain: false, timestamp: '2026-12-14T16:46:50.676Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Waiting on the doc agent.' }] } },
    ...(notified ? [{ type: 'attachment', timestamp: '2026-12-14T16:50:24Z', attachment: { type: 'queued_command', prompt: '<task-notification>\n<task-id>a1e5</task-id>\n<tool-use-id>toolu_1</tool-use-id>' } }] : []),
  ];
  fs.writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return file;
}

function subagentWrote(file: string, at: number) {
  const own = path.join(path.dirname(file), 'session', 'subagents', 'agent-a1e5.jsonl');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, '{}\n');
  fs.utimesSync(own, at, at);
}

function withDir(run: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-background-'));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a sub-agent launched in the background and not handed back keeps the turn unfinished', () => withDir((dir) => {
  assert.equal(pendingIn(session(dir), { since: 0, now: LAUNCHED_AT + 300, reported: 0 }), 1);
}));

test('its notification, even queued while a turn runs, hands it back', () => withDir((dir) => {
  assert.equal(pendingIn(session(dir, true), { since: 0, now: LAUNCHED_AT + 600, reported: 0 }), 0);
}));

test('a sub-agent still writing its own transcript counts past 30 minutes after its launch', () => withDir((dir) => {
  const file = session(dir);
  const now = LAUNCHED_AT + BACKGROUND_MAX_SECONDS + 600;
  subagentWrote(file, now - 60);
  assert.equal(pendingIn(file, { since: 0, now, reported: 0 }), 1);
}));

test('a sub-agent silent for 30 minutes no longer holds the agent', () => withDir((dir) => {
  const file = session(dir);
  const now = LAUNCHED_AT + BACKGROUND_MAX_SECONDS + 600;
  subagentWrote(file, now - BACKGROUND_MAX_SECONDS - 1);
  assert.equal(pendingIn(file, { since: 0, now, reported: 0 }), 0);
  fs.rmSync(path.join(dir, 'session'), { recursive: true });
  assert.equal(pendingIn(file, { since: 0, now, reported: 0 }), 0);
}));

test('one launched before the session was pinned belongs to an earlier conversation', () => withDir((dir) => {
  assert.equal(pendingIn(session(dir), { since: LAUNCHED_AT + 1, now: LAUNCHED_AT + 300, reported: 0 }), 0);
}));
