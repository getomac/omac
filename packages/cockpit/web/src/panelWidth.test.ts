import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTEXT_EDGE, PANEL_EDGE, clampWidth, readFolded, readWidth, writeFolded, writeWidth } from './panelWidth.ts';

const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), kept };
};

test('the panel stays between its minimum and 70% of the window', () => {
  assert.equal(clampWidth(PANEL_EDGE, 200, 1600), PANEL_EDGE.min);
  assert.equal(clampWidth(PANEL_EDGE, 1500, 1600), 1120);
  assert.equal(clampWidth(PANEL_EDGE, 900.4, 1600), 900);
  assert.equal(clampWidth(PANEL_EDGE, 900, 700), PANEL_EDGE.min);
});

test("the context column leaves the conversation its room, and keeps its minimum", () => {
  assert.equal(clampWidth(CONTEXT_EDGE, 2000, 1440), 728);
  assert.equal(clampWidth(CONTEXT_EDGE, 2000, 2400), 1440);
  assert.equal(clampWidth(CONTEXT_EDGE, 440, 1100), 388);
  assert.equal(clampWidth(CONTEXT_EDGE, 2000, 1440, 336), 624, 'the panel open beside the rail (#2010)');
  assert.equal(clampWidth(CONTEXT_EDGE, 100, 1440), CONTEXT_EDGE.min);
});

test('a dragged width is kept, the default is forgotten', () => {
  const store = memory();
  assert.equal(readWidth(PANEL_EDGE, store), PANEL_EDGE.initial);
  writeWidth(PANEL_EDGE, store, 950);
  assert.equal(readWidth(PANEL_EDGE, store), 950);
  assert.equal(readWidth(CONTEXT_EDGE, store), CONTEXT_EDGE.initial);
  writeWidth(PANEL_EDGE, store, PANEL_EDGE.initial);
  assert.equal(store.kept.has(PANEL_EDGE.key), false);
  store.setItem(PANEL_EDGE.key, 'wide');
  assert.equal(readWidth(PANEL_EDGE, store), PANEL_EDGE.initial);
});

test('the panel beside the rail opens unfolded, its fold is kept, and storage refused never breaks it (#2010)', () => {
  const store = memory();
  assert.equal(readFolded(store), false);
  writeFolded(store, true);
  assert.equal(readFolded(store), true);
  assert.deepEqual([...store.kept], [['omac.panel.folded', '1']], 'where a browser kept it before (#2044)');
  writeFolded(store, false);
  assert.equal(readFolded(store), false);
  assert.equal(store.kept.size, 0);
  const refused = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(readFolded(refused), false);
  assert.equal(readFolded(null), false);
  writeFolded(refused, true);
});
