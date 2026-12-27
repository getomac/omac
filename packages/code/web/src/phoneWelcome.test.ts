import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phoneScreen } from './phoneWelcome.ts';

const phone = { linked: true, handheld: true, standalone: false, canNotify: false };

test('a phone just linked learns to keep omac on its home screen; from its icon, only the notifications left to accept', () => {
  assert.equal(phoneScreen(phone), 'linked');
  assert.equal(phoneScreen({ ...phone, standalone: true, canNotify: true }), 'notify');
  assert.equal(phoneScreen({ ...phone, standalone: true }), '', 'opened from the icon with nothing left: the cockpit');
  assert.equal(phoneScreen({ ...phone, linked: false }), '', 'a phone linked before, otherwise');
  assert.equal(phoneScreen({ ...phone, handheld: false }), '', 'a computer');
});
