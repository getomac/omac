import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionMemory } from './sessionMemory.ts';

// ps -A -o pid=,ppid=,rss= (KB), as Linux and macOS print it: right-aligned columns.
const PROCS = [
  '    1     0   9000',
  '  100     1   2048', // the companion's pane: node, then claude under it
  '  101   100 204800',
  '  102   101  10240', // a tool claude runs
  '  200     1   1024', // a task's agent pane
  '  201   200 102400',
  '  210     1   3072', // the same task's dev window
  '  300     1   5000', // a pane whose session has no omac path
  '  999     1 512000', // not in any pane
].join('\n');

test('a session weighs the memory of every process under its panes, summed per checkout, in MB', () => {
  const panes = ['/w/shop|100', '/w/shop-wt/7|200', '/w/shop-wt/7|210', '|300', '/w/gone|4242', 'garbage'].join('\n');
  assert.deepEqual(sessionMemory(panes, PROCS), [
    { path: '/w/shop', mb: 212 },
    { path: '/w/shop-wt/7', mb: 104 },
  ]);
});

test('a process is counted once even when two panes reach it, and nothing comes from an empty reading', () => {
  assert.deepEqual(sessionMemory('/w/shop|100\n/w/shop|101', PROCS), [{ path: '/w/shop', mb: 212 }]);
  assert.deepEqual(sessionMemory('', ''), []);
});
