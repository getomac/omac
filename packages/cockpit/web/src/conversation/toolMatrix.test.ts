import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type HeldTitle, MATRIX_CELLS, type MatrixKind, TITLE_HOLD_MS, heldTitle, matrixLights, nowWords, toolFamily } from './toolMatrix.ts';

const KINDS: MatrixKind[] = ['think', 'search', 'read', 'run', 'write', 'agent', 'work', 'wait', 'done', 'fail'];
const MOVING = KINDS.filter((kind) => kind !== 'done' && kind !== 'fail');
const disc = new Set(MATRIX_CELLS);

test('every family lights only the dots of the round matrix, between 0 and 1', () => {
  assert.equal(MATRIX_CELLS.length, 37);
  for (const kind of KINDS) for (const still of [false, true]) for (let t = 0; t < 4; t += 0.07) {
    matrixLights(kind, t, 3, still).forEach((light, index) => {
      assert.ok(light >= 0 && light <= 1, `${kind} at ${t.toFixed(2)} s: ${light}`);
      if (!disc.has(index)) assert.equal(light, 0, `${kind} at ${t.toFixed(2)} s lights ${index}, off the disc`);
    });
  }
});

test('a frame stamped just before its start draws the first one', () => {
  for (const kind of KINDS) for (const seed of [1, 2, 3, 40]) assert.deepEqual(matrixLights(kind, -0.016, seed), matrixLights(kind, 0, seed), kind);
});

test('a running family moves, a still one is the same at every moment; a finished tool rests as a check or a cross', () => {
  for (const kind of MOVING) {
    const frames = new Set<string>();
    for (let t = 0; t < 2; t += 0.1) frames.add(matrixLights(kind, t, 3).join());
    assert.ok(frames.size > 3, `${kind} hardly moves`);
  }
  for (const kind of KINDS) assert.deepEqual(matrixLights(kind, 0.2, 3, true), matrixLights(kind, 7.9, 3, true), `${kind} still`);
  const lit = (kind: MatrixKind) => [...matrixLights(kind, 0, 3, true).entries()].filter(([, light]) => light > 0.5).map(([index]) => index).sort((a, b) => a - b);
  assert.deepEqual(lit('done'), [12, 18, 22, 24, 30]);
  assert.deepEqual(lit('fail'), [8, 12, 16, 18, 24, 30, 32, 36, 40]);
});

test('the families tell themselves apart over a second', () => {
  const signature = (kind: MatrixKind) => Array.from({ length: 20 }, (_, step) => [...matrixLights(kind, step * 0.05, 3)]).flat();
  const signatures = KINDS.map(signature);
  for (let a = 0; a < KINDS.length; a++) for (let b = a + 1; b < KINDS.length; b++) {
    const gap = signatures[a].reduce((sum, light, index) => sum + Math.abs(light - signatures[b][index]), 0) / signatures[a].length;
    assert.ok(gap > 0.04, `${KINDS[a]} and ${KINDS[b]} look alike`);
  }
});

test('a command runs forward: chevrons pointing right, their tip ahead, move rightwards', () => {
  const tip = (t: number) => {
    const lights = matrixLights('run', t);
    for (let row = 0; row < 3; row++) for (let column = 0; column < 7; column++) assert.equal(lights[row * 7 + column], lights[(6 - row) * 7 + column], `${t} s: row ${row}`);
    return [3, 2, 1].map((row) => [6, 5, 4, 3, 2, 1, 0].find((column) => lights[row * 7 + column] > 0));
  };
  assert.deepEqual(tip(0.4), [3, 2, 1]);
  assert.deepEqual(tip(0.5), [4, 3, 2]);
});

test("a tool's family by its name: what it searches, reads, runs, writes, delegates, any other one works", () => {
  for (const tool of ['Grep', 'Glob', 'LS', 'WebSearch']) assert.equal(toolFamily(tool), 'search', tool);
  for (const tool of ['Read', 'NotebookRead', 'WebFetch']) assert.equal(toolFamily(tool), 'read', tool);
  assert.equal(toolFamily('Bash'), 'run');
  assert.equal(toolFamily('MultiEdit'), 'write');
  assert.equal(toolFamily('Task'), 'agent');
  assert.equal(toolFamily('mcp__omac__start'), 'work');
  assert.equal(toolFamily(undefined), 'work');
});

test('a tool is said in words: a file by its name, a command as it is, an MCP tool by its server and name', () => {
  assert.deepEqual(nowWords('Read', '/home/me/shop/web/src/Todo.tsx'), { verb: 'read', target: 'Todo.tsx' });
  assert.deepEqual(nowWords('Bash', 'npm test\nand more'), { verb: 'run', target: 'npm test' });
  assert.deepEqual(nowWords('Grep', 'shadow-raised'), { verb: 'search', target: 'shadow-raised' });
  assert.deepEqual(nowWords('mcp__omac__start', ''), { verb: 'tool', target: 'omac · start' });
  assert.deepEqual(nowWords('mcp__claude_ai_Airtable__list_records', '#12'), { verb: 'tool', target: 'claude ai Airtable · list records · #12' });
  assert.deepEqual(nowWords('TodoWrite', undefined), { verb: 'todo', target: 'TodoWrite' });
});

test('a step too short is never announced', () => {
  const titles = (asked: [string, number][]) => {
    let held: HeldTitle | null = null;
    return asked.map(([wanted, at]) => (held = heldTitle(held, wanted, at)).shown);
  };
  assert.deepEqual(titles([['work', 0], ['think', 100], ['work', 100 + TITLE_HOLD_MS - 1], ['think', 100 + TITLE_HOLD_MS]]), ['work', 'work', 'work', 'work']);
  assert.deepEqual(titles([['work', 0], ['think', 100], ['think', 100 + TITLE_HOLD_MS]]), ['work', 'work', 'think']);
});
