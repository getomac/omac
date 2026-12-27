import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bridgeDelivery, bridgeMark, bridgeRunning, bridgeSend } from './streamBridge.ts';
import { OMAC_BIN } from '../lib/stream.ts';

const stateDir = (t: { after: (run: () => void) => void }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-bridge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a bridge runs only with its pid alive and its inbox there', (t) => {
  const state = stateDir(t);
  assert.equal(bridgeRunning(state, 'omac-a'), false);
  const unmark = bridgeMark(state, 'omac-a', 4242);
  assert.equal(bridgeRunning(state, 'omac-a', () => true), false, 'no inbox yet');
  fs.mkdirSync(path.join(state, 'stream', 'omac-a', 'inbox'));
  assert.equal(bridgeRunning(state, 'omac-a', () => true), true);
  assert.equal(bridgeRunning(state, 'omac-a', () => false), false, 'a pid left by a bridge killed');
  assert.equal(bridgeRunning(state, '../omac-a', () => true), false);
  unmark();
  assert.equal(bridgeRunning(state, 'omac-a', () => true), false);
});

test('a bridge ending does not remove the pid of the one that replaced it', (t) => {
  const state = stateDir(t);
  const first = bridgeMark(state, 'omac-a', 1);
  bridgeMark(state, 'omac-a', 2);
  first();
  assert.equal(fs.readFileSync(path.join(state, 'stream', 'omac-a', 'pid'), 'utf-8').trim(), '2');
});

test('a reply lands in the inbox as one JSON file the bridge reads, nothing hidden left', (t) => {
  const state = stateDir(t);
  const inbox = path.join(state, 'stream', 'omac-a', 'inbox');
  fs.mkdirSync(inbox, { recursive: true });
  bridgeSend(state, 'omac-a', { kind: 'prompt', text: 'go on' });
  const names = fs.readdirSync(inbox);
  assert.equal(names.length, 1);
  assert.match(names[0], /^[^.].*\.json$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(inbox, names[0]), 'utf-8')), { kind: 'prompt', text: 'go on' });
  assert.throws(() => bridgeSend(state, 'a/b', { kind: 'prompt', text: 'x' }));
});

test('the chat is told what board_reply would say', () => {
  assert.equal(bridgeDelivery('blocked'), 'answered');
  assert.equal(bridgeDelivery('working'), 'queued');
  assert.equal(bridgeDelivery('idle'), 'sent');
  assert.equal(bridgeDelivery(undefined), 'sent');
});

test('a stream turn that ends runs the omac of the checkout, which asks the delivery of its stop (#1458)', () => {
  assert.equal(fs.statSync(OMAC_BIN).isFile(), true, OMAC_BIN);
  assert.equal(path.relative(path.resolve(import.meta.dirname, '..', '..', '..'), OMAC_BIN), path.join('bin', 'omac'));
});
