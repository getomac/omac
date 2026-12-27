import assert from 'node:assert/strict';
import { test } from 'node:test';
import { briefLines, ignoredFile, overlaps, overlapsOf } from './overlap.ts';

const row = (path: string, files: string, root = '/w/shop') => ({ path, root, files, summary: '-' });

test('two tasks of a project that change one same file are a pair, with the files they share (#1140)', () => {
  const rows = [
    row('/w/shop-12', 'core/server.ts,core/api.ts,README.md'),
    row('/w/shop-15', 'core/server.ts,core/api.ts,web/x.tsx'),
    row('/w/shop-16', 'lib/state.sh'),
    row('/w/blog-3', 'core/server.ts', '/w/blog'),
  ];
  const pairs = overlaps(rows);
  assert.deepEqual(pairs, [{ a: '/w/shop-12', b: '/w/shop-15', files: ['core/api.ts', 'core/server.ts'] }]);
  assert.deepEqual(overlapsOf(pairs, '/w/shop-15'), [{ with: '/w/shop-12', files: ['core/api.ts', 'core/server.ts'] }]);
  assert.deepEqual(overlapsOf(pairs, '/w/shop-16'), []);
});

test('lockfiles and generated files are no overlap', () => {
  const rows = [
    row('/w/shop-12', 'package-lock.json,core/package-lock.json,web/dist/app.js,pnpm-lock.yaml,a.min.js,x/__snapshots__/a.snap,go.sum'),
    row('/w/shop-15', 'package-lock.json,core/package-lock.json,web/dist/app.js,pnpm-lock.yaml,a.min.js,x/__snapshots__/a.snap,go.sum'),
    row('/w/shop-16', '-'),
  ];
  assert.deepEqual(overlaps(rows), []);
  assert.equal(ignoredFile('core/overlap.ts'), false);
  assert.equal(ignoredFile('distribution/notes.md'), false);
});

test("a task's brief lists the files the other tasks of its project change, not its own nor another project's", () => {
  const rows = [row('/w/shop-wt/12-a', 'core/server.ts,yarn.lock'), row('/w/shop-wt/16-new', 'x.ts'), row('/w/shop-wt/15-b', 'yarn.lock'), row('/w/blog-wt/3-c', 'y.ts', '/w/blog')];
  assert.deepEqual(briefLines(rows, '/w/shop', '/w/shop-wt/16-new'), ['- #12 (12-a): core/server.ts']);
});
