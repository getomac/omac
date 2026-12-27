import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answeredSince, suggestionStale } from './answeredSince.ts';

test('a report older than your last answer is answered', () => {
  assert.equal(answeredSince({ at: 100 }, [{ role: 'agent', time: 90 }, { role: 'user', time: 110 }]), true);
});

test('a report written after your answer, or within the same 2 s, still asks', () => {
  assert.equal(answeredSince({ at: 120 }, [{ role: 'user', time: 110 }]), false);
  assert.equal(answeredSince({ at: 109 }, [{ role: 'user', time: 110 }]), false);
});

test('without a report or an answer with a time, nothing is answered', () => {
  assert.equal(answeredSince(undefined, [{ role: 'user', time: 110 }]), false);
  assert.equal(answeredSince({ at: 100 }, [{ role: 'agent', time: 110 }]), false);
  assert.equal(answeredSince({ at: 100 }, [{ role: 'user' }]), false);
});

test('a suggestion older than your last message is stale, none is stale too', () => {
  assert.equal(suggestionStale({ at: 100 }, [{ role: 'user', time: 110 }]), true);
  assert.equal(suggestionStale({ at: 120 }, [{ role: 'user', time: 110 }]), false);
  assert.equal(suggestionStale(null, []), true);
});
