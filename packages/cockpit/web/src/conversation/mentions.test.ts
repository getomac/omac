import assert from 'node:assert/strict';
import { test } from 'node:test';
import { erasedMark } from './mentions.ts';

test('Backspace after a mention pill takes it away whole, its blank with it; elsewhere it erases a letter (#1746)', () => {
  const text = 'Lance sur @ax-perso et dis-moi';
  const marks = [{ at: 10, length: 9, color: 'var(--accent)' }];
  const cases: [number, { text: string; caret: number } | null][] = [
    [19, { text: 'Lance sur  et dis-moi', caret: 10 }],
    [20, { text: 'Lance sur et dis-moi', caret: 10 }],
    [18, null],
    [21, null],
    [5, null],
  ];
  for (const [caret, erased] of cases) assert.deepEqual(erasedMark(text, caret, marks), erased, String(caret));
  assert.equal(erasedMark('@inconnu ', 9, [{ at: 0, length: 8 }]), null, 'an unknown name is plain text');
});
