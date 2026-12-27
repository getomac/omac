import assert from 'node:assert/strict';
import test from 'node:test';
import { reportImages } from './reportImages.ts';

test('a report call shows the images it handed over, the copy stored at its time when the name came back later (#1334)', () => {
  const kept = ['front-1.png', 'file-1000-0-wide.png', 'file-1000-1-export.csv', 'file-2000-0-wide.png', 'file-2000-1-phone-shot.png'];
  assert.deepEqual(reportImages(['wide.png', 'export.csv'], 999.4, kept), ['file-1000-0-wide.png']);
  assert.deepEqual(reportImages(['/tmp/x/wide.png', 'phone shot.png'], 1999, kept), ['file-2000-0-wide.png', 'file-2000-1-phone-shot.png']);
  assert.deepEqual(reportImages(['wide.png'], 3000, kept), ['file-2000-0-wide.png'], 'a call after every copy shows the latest');
  assert.deepEqual(reportImages(['missing.png', 'notes.txt'], 1000, kept), []);
});
