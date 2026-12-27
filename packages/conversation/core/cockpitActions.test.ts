import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-cockpit-actions-');
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = `${state}/token`;
process.env.OMAC_SERVE_BIN = '/bin/false';
const { boundedText } = await import('./cockpitActions.ts');

test('a big answer of the cockpit is read only up to the limit, then the rest is cancelled', async () => {
  let pulled = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new TextEncoder().encode('y'.repeat(1000)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const text = await boundedText(new Response(endless), 5000);
  assert.equal(text, `${'y'.repeat(5000)}… (cut at 5000 characters)`);
  assert.ok(cancelled && pulled < 10, `pulled ${pulled}`);
  assert.equal(await boundedText(new Response('{"ok":true}'), 5000), '{"ok":true}');
});
