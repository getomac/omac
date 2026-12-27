// A spacing token the stylesheets use without a fallback must exist in app.css: an unknown var() makes the whole
// declaration invalid, and the browser drops it silently (the To-do view lost its padding to --space-20, #1540).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FONT_SETS, THEMES, lookChoice, paintAppBar } from './look.ts';

const ROOT = path.join(import.meta.dirname, '..', '..', '..', '..');
const APP_CSS = path.join(ROOT, 'packages', 'cockpit', 'serve', 'web', 'app.css');

function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

test('every spacing token used without a fallback is defined', () => {
  const defined = new Set([...fs.readFileSync(APP_CSS, 'utf8').matchAll(/(--space-\d+)\s*:/g)].map((match) => match[1]));
  const sources = fs.readdirSync(path.join(ROOT, 'packages')).map((pkg) => path.join(ROOT, 'packages', pkg, 'web', 'src')).filter((dir) => fs.existsSync(dir));
  const unknown = sources.flatMap(cssFiles).flatMap((file) =>
    [...fs.readFileSync(file, 'utf8').matchAll(/var\((--space-\d+)\)/g)].filter((match) => !defined.has(match[1])).map((match) => `${path.relative(ROOT, file)}: ${match[1]}`));
  assert.deepEqual(unknown, []);
});

const sheets = () => [APP_CSS, ...fs.readdirSync(path.join(ROOT, 'packages')).map((pkg) => path.join(ROOT, 'packages', pkg, 'web', 'src')).filter((dir) => fs.existsSync(dir)).flatMap(cssFiles)];

test('a browser with nothing kept opens in Hanken Grotesk and Indigo Citron; what is kept wins', (t) => {
  const kept: Record<string, string> = {};
  Object.assign(globalThis, { localStorage: { getItem: (key: string) => kept[key] ?? null }, document: { cookie: '' } });
  t.after(() => Object.assign(globalThis, { localStorage: undefined, document: undefined }));
  assert.equal(lookChoice('omac.fonts', FONT_SETS), 'hanken');
  assert.equal(lookChoice('omac.theme', THEMES), 'void');
  Object.assign(kept, { 'omac.fonts': 'onest', 'omac.theme': 'indigo-light' });
  assert.equal(lookChoice('omac.fonts', FONT_SETS), 'onest');
  assert.equal(lookChoice('omac.theme', THEMES), 'indigo-light');
});

test('in the iOS app the page runs under the status bar, its time dark on a light theme; a browser has none', async () => {
  const calls: unknown[] = [];
  const bar = { setOverlaysWebView: async (options: unknown) => { calls.push(options); }, setStyle: async (options: unknown) => { calls.push(options); throw new Error('refused'); } };
  paintAppBar(false, bar);
  paintAppBar(true, bar);
  paintAppBar(true, undefined);
  await Promise.resolve();
  assert.deepEqual(calls, [{ overlay: true }, { style: 'DARK' }, { overlay: true }, { style: 'LIGHT' }]);
});

test('every theme and font set but the default has its block', () => {
  const css = fs.readFileSync(APP_CSS, 'utf8');
  assert.deepEqual(THEMES.slice(1).filter((id) => !css.includes(`:root[data-theme="${id}"] {`)), []);
  assert.deepEqual(FONT_SETS.filter((id) => !css.includes(`:root[data-fonts="${id}"] {`)), []);
});

// The citron flat cannot be read as words on a light theme (#2011): words, icons and hairlines take --warn-text.
test('no rule writes in the flat of a state', () => {
  const written = sheets().flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/(?<![\w-])color: var\(--(warn|good|bad)\)/g)].map((match) => `${path.relative(ROOT, file)}: ${match[0]}`));
  assert.deepEqual(written, []);
});

// A size container has no width of its own: beside the stage's auto margins (.ctx-stage > *) it closed up on an empty page.
test('a demo in the Artifacts tab takes the whole width', () => {
  const rule = sheets().map((file) => /^\.artifact-demo \{([^}]*)\}/m.exec(fs.readFileSync(file, 'utf8'))?.[1]).find(Boolean);
  assert.match(rule ?? '', /(?<![\w-])width: 100%/);
});

// Sticky stops above the padding of what scrolls: with the list's room under it, an open card's buttons floated over its text.
test('a phone keeps no room under an open To do card, its buttons at the bottom of the screen', () => {
  const css = fs.readFileSync(path.join(ROOT, 'packages', 'cockpit', 'web', 'src', 'Todo.css'), 'utf8');
  assert.match(css, /#list:has\(\.todo-open\) \{ padding-bottom: 0; \}/);
});

// Picked or pressed, a thread's row shows its ground: at 4 px its dot and its state touched the ground's edges.
test('a phone keeps 12 px between a thread row and the edge of its ground', () => {
  const css = fs.readFileSync(path.join(ROOT, 'packages', 'code', 'web', 'src', 'ProjectHome.css'), 'utf8');
  assert.match(css, /^:where\(\.project-home\.narrow\) \.thi-row \{[^}]*padding: var\(--space-12\);/m);
});

// A thread opens over the list, on the whole page: the row left under it looked picked during the swipe back and after.
test('a phone draws no thread of the list as picked', () => {
  const css = fs.readFileSync(path.join(ROOT, 'packages', 'code', 'web', 'src', 'ProjectHome.css'), 'utf8');
  assert.match(css, /^:where\(\.project-home\.narrow\) \.thi-glide \{ display: none; \}/m);
});

// A button does not shrink by itself (app.css, button): a long title left its card, and its two lines never cut it.
test("a task's title stays inside its card in a thread's Tasks view", () => {
  const css = fs.readFileSync(path.join(ROOT, 'packages', 'code', 'web', 'src', 'ThreadTasks.css'), 'utf8');
  assert.match(css, /^\.tkv-card h3 > button \{[^}]*flex: 0 1 auto;[^}]*min-width: 0;/m);
});
