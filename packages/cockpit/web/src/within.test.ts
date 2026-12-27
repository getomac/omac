import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { within } from './within.ts';

test('a promise settled in time gives its value, one still pending is late', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    assert.deepEqual(await within(Promise.resolve('sent'), 1000), { late: false, value: 'sent' });
    const never = within(new Promise<string>(() => {}), 1000);
    mock.timers.tick(1000);
    assert.deepEqual(await never, { late: true });
  } finally {
    mock.timers.reset();
  }
});
