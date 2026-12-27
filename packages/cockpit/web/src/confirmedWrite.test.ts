import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeConfirmed } from './confirmedWrite.ts';

// A server holding one value per key, whose writes end when the test lets them.
function server(start: string) {
  let held = start;
  const written: string[] = [];
  const waiting: (() => void)[] = [];
  return {
    written,
    held: () => held,
    release: () => waiting.splice(0).forEach((go) => go()),
    field: (refuse = '', keep = false) => ({
      write: async (value: string) => {
        await new Promise<void>((go) => waiting.push(go));
        if (refuse) return refuse;
        written.push(value);
        if (!keep) held = value;
        return '';
      },
      read: async () => held,
    }),
  };
}

const settle = () => new Promise((go) => setImmediate(go));

test('saved only when the value read back is the one chosen', async () => {
  const one = server('chef-de-projet');
  const end = writeConfirmed('a:metier', 'assistant-perso', one.field());
  await settle();
  one.release();
  assert.deepEqual(await end, { ok: true, value: 'assistant-perso' });
});

test('a write the server answers but does not keep is not saved, and gives the value it holds', async () => {
  const one = server('chef-de-projet');
  const end = writeConfirmed('b:metier', 'assistant-perso', one.field('', true));
  await settle();
  one.release();
  assert.deepEqual(await end, { ok: false, reason: '', value: 'chef-de-projet' });
});

test('a refused write gives its reason and the value the server still holds', async () => {
  const one = server('chef-de-projet');
  const end = writeConfirmed('c:metier', 'Bad Name', one.field('PROJECT_BOT_METIER: not a valid value'));
  await settle();
  one.release();
  assert.deepEqual(await end, { ok: false, reason: 'PROJECT_BOT_METIER: not a valid value', value: 'chef-de-projet' });
});

test('three quick choices of one field: the first written meanwhile, the middle one skipped, the last one written and kept', async () => {
  const one = server('');
  const first = writeConfirmed('d:metier', 'chef-de-projet', one.field());
  await settle();
  const middle = writeConfirmed('d:metier', 'commercial', one.field());
  const last = writeConfirmed('d:metier', 'assistant-perso', one.field());
  one.release();
  assert.equal(await first, null, 'a write a later choice follows says nothing: the last one says how it ended');
  assert.equal(await middle, null);
  await settle();
  one.release();
  assert.deepEqual(await last, { ok: true, value: 'assistant-perso' });
  assert.deepEqual(one.written, ['chef-de-projet', 'assistant-perso']);
  assert.equal(one.held(), 'assistant-perso');
});

test('two fields write at once, each in its own order', async () => {
  const one = server('');
  const a = writeConfirmed('e:metier', 'x', one.field());
  const b = writeConfirmed('e:model', 'y', one.field());
  await settle();
  assert.equal(one.written.length, 0);
  one.release();
  await Promise.all([a, b]);
  assert.deepEqual(one.written.sort(), ['x', 'y']);
});
