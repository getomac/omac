import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ListenServer } from './phonon.ts';
import { followListenServer, listenServerState } from './serverState.ts';

const server = (state: ListenServer['state'], voices = 0): ListenServer => ({
  state, token: true, model: 'gradium/phonon-40m-fr', revision: 'r', lang: 'fr', page: '',
  voices: Array.from({ length: voices }, (_, index) => ({ name: `v${index}`, id: `v${index}`, gender: '', file: `voice-v${index}.safetensors` })),
});

test('an install followed from one row shows its voices to every row, asked once at a time', async () => {
  const answers = [server('downloading'), server('downloading'), server('ready', 15)];
  let asked = 0;
  let waited = 0;
  const ask = async () => answers[Math.min(asked++, answers.length - 1)];
  const seen: (string | undefined)[] = [];
  const stop = listenServerState.subscribe(() => seen.push(listenServerState.get().server?.state));
  await Promise.all([followListenServer(ask, async () => void waited++), followListenServer(ask, async () => void waited++)]);
  stop();
  assert.equal(asked, 3, 'one loop for both rows');
  assert.equal(waited, 2);
  assert.deepEqual(seen, ['downloading', 'downloading', 'ready']);
  assert.equal(listenServerState.get().server?.voices.length, 15, 'the voice list reads the same state');
});
