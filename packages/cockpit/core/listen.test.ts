import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DEFAULT_MODEL, createListen, hfSecretOf } from './listen.ts';

const TOKEN = 'hf_secretTOKEN0123456789';
const VOICES_JSONL = [
  { filename: 'voices/Tek4tJXiX6_yvXq7.safetensors', name: 'Augustin', voice_id: 'Tek4tJXiX6_yvXq7', language: 'fr', gender: 'male' },
  { filename: 'voices/FXxJ9mANRq6BCTX5.safetensors', name: 'Noémie', voice_id: 'FXxJ9mANRq6BCTX5', language: 'fr', gender: 'female' },
  { filename: 'voices/NbpkqMVS3CJeq2j8.safetensors', name: 'Zoey', voice_id: 'NbpkqMVS3CJeq2j8', language: 'en', gender: 'female' },
].map((row) => JSON.stringify(row)).join('\n');

type Seen = { url: string; authorization: string | null };

// Hugging Face, offline: the gated model answers ANSWER with the right token, 401 without; the voices are public.
function fakeHub(answer = 200) {
  const seen: Seen[] = [];
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const authorization = new Headers(init?.headers).get('authorization');
    seen.push({ url, authorization });
    if (url.includes('/gradium/phonon-voices/')) return new Response(url.endsWith('voices.jsonl') ? VOICES_JSONL : `voice ${url}`);
    if (authorization !== `Bearer ${TOKEN}`) return new Response('no', { status: 401 });
    if (answer !== 200) return new Response('no', { status: answer });
    const body = url.endsWith('model.q8.gguf') ? 'w'.repeat(1000) : '{}';
    return new Response(body, { headers: { 'content-length': String(body.length) } });
  }) as typeof fetch;
  return { fetcher, seen };
}

test('without a token nothing is downloaded, and the status says so', async () => {
  const hub = fakeHub();
  const listen = createListen({ stateDir: tempDir('listen-'), token: () => null, fetcher: hub.fetcher });
  assert.equal(listen.status().state, 'missing');
  assert.equal(listen.status().token, false);
  await listen.install();
  assert.deepEqual(hub.seen, []);
  assert.equal(listen.status().state, 'failed');
  assert.equal(listen.status().error, 'token');
});

test('install downloads the model with the token, the voices of its language without it, once', async () => {
  const hub = fakeHub();
  const listen = createListen({ stateDir: tempDir('listen-'), token: () => TOKEN, fetcher: hub.fetcher });
  const twice = [listen.install(), listen.install()];
  assert.equal(listen.status().state, 'downloading');
  await Promise.all(twice);
  const status = listen.status();
  assert.equal(status.state, 'ready');
  assert.deepEqual(status.voices.map((voice) => voice.name), ['Augustin', 'Noémie']);
  assert.equal(status.defaultVoice, 'Augustin');
  const revision = DEFAULT_MODEL.split('@')[1];
  assert.ok(hub.seen.filter((call) => call.url.includes('phonon-40m-fr')).every((call) => call.url.includes(`/resolve/${revision}/`)), 'pinned to its commit');
  assert.ok(hub.seen.filter((call) => call.url.includes('phonon-voices')).every((call) => call.authorization === null), 'the token goes to the gated model alone');
  assert.equal(hub.seen.filter((call) => call.url.endsWith('model.q8.gguf')).length, 1, 'one download for two calls');
  const model = listen.file('model.q8.gguf');
  assert.ok(model && fs.readFileSync(model, 'utf-8').length === 1000);
  assert.ok(listen.file('voice-Tek4tJXiX6_yvXq7.safetensors'));
  const before = hub.seen.length;
  await listen.install();
  assert.equal(hub.seen.length, before, 'an installed voice is not downloaded again');
});

test('only the files of the voice are served, never a path out of its folder', async () => {
  const hub = fakeHub();
  const listen = createListen({ stateDir: tempDir('listen-'), token: () => TOKEN, fetcher: hub.fetcher });
  assert.equal(listen.file('config.json'), null, 'nothing before it is installed');
  await listen.install();
  for (const name of ['../secrets', 'manifest.json', 'voices.jsonl', 'voice-../../x.safetensors', 'config.json.part']) assert.equal(listen.file(name), null, name);
  assert.ok(listen.file('config.json'));
});

test('terms not accepted or a refused token fail with what to do, and the token is never in the status', async () => {
  for (const [answer, error] of [[403, 'terms'], [500, 'network']] as const) {
    const hub = fakeHub(answer);
    const listen = createListen({ stateDir: tempDir('listen-'), token: () => TOKEN, fetcher: hub.fetcher });
    await listen.install();
    const status = listen.status();
    assert.equal(status.state, 'failed');
    assert.equal(status.error, error);
    assert.equal(status.token, true);
    assert.ok(!JSON.stringify(status).includes(TOKEN));
  }
  const wrong = createListen({ stateDir: tempDir('listen-'), token: () => 'hf_wrong', fetcher: fakeHub().fetcher });
  await wrong.install();
  assert.equal(wrong.status().error, 'token');
});

test('an error that carries the token is cleaned of it, and a later install starts again', async () => {
  let fail = true;
  const hub = fakeHub();
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    if (fail) throw new Error(`connect failed with Bearer ${TOKEN}`);
    return hub.fetcher(input, init);
  }) as typeof fetch;
  const listen = createListen({ stateDir: tempDir('listen-'), token: () => TOKEN, fetcher });
  await listen.install();
  assert.equal(listen.status().state, 'failed');
  assert.ok(!JSON.stringify(listen.status()).includes(TOKEN));
  fail = false;
  await listen.install();
  assert.equal(listen.status().state, 'ready');
});

test('the token is the vault secret HF_TOKEN the user already keeps, of a project or of all, never another secret', () => {
  const secret = (id: number, name: string, root = '', type = 'secret') => ({ id, name, root, type });
  assert.equal(hfSecretOf([secret(1, 'OPENAI_KEY'), secret(2, 'HF_TOKEN', '/home/omac/oma-suite')]), 2, 'a project\'s HF_TOKEN');
  assert.equal(hfSecretOf([secret(2, 'HF_TOKEN', '/home/omac/oma-suite'), secret(3, 'HF_TOKEN')]), 3, 'the one for all projects first');
  assert.equal(hfSecretOf([secret(4, 'HF_TOKEN', '', 'slack'), secret(5, 'hf_token_old')]), undefined, 'not a credential of another kind nor another name');
  assert.equal(hfSecretOf([]), undefined);
});

test('a connection cut while downloading is a network error, a disk that refuses to write is a disk error', async () => {
  const hub = fakeHub();
  const cut = (async (input: string | URL, init?: RequestInit) => {
    if (!String(input).endsWith('model.q8.gguf')) return hub.fetcher(input, init);
    const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(10)); controller.error(new TypeError('terminated')); } });
    return new Response(body, { headers: { 'content-length': '1000' } });
  }) as typeof fetch;
  const listen = createListen({ stateDir: tempDir('listen-'), token: () => TOKEN, fetcher: cut });
  await listen.install();
  assert.equal(listen.status().error, 'network');
  const state = tempDir('listen-');
  const folder = path.join(state, 'listen', `gradium--phonon-40m-fr@${DEFAULT_MODEL.split('@')[1]}`);
  fs.mkdirSync(folder, { recursive: true });
  fs.chmodSync(folder, 0o500);
  const full = createListen({ stateDir: state, token: () => TOKEN, fetcher: fakeHub().fetcher });
  await full.install();
  fs.chmodSync(folder, 0o700);
  assert.equal(full.status().error, 'disk');
});
