// The loader of what the agent does now: a round matrix of 7 × 7 dots, one motion and one colour per family of tools
// (ToolMatrix paints it). Reflecting orbits (think), one dot wandering with its trail (search), a column sweeping to and
// fro (read), chevrons running to the right (run), three dots bouncing (write), a ripple from the centre (agent), sparks
// (work), a slow breath (wait), a check drawn in (done), a cross after a flash (fail). Pure: the lights of each dot at a
// moment, the trail and the colour are the painter's. Then a tool in words (nowWords) and
// how long a step must last before it is announced (heldTitle).

export type MatrixKind = 'think' | 'search' | 'read' | 'run' | 'write' | 'agent' | 'work' | 'wait' | 'done' | 'fail';

const FAMILIES: Record<string, MatrixKind> = {
  Grep: 'search', Glob: 'search', LS: 'search', WebSearch: 'search', ToolSearch: 'search',
  Read: 'read', NotebookRead: 'read', WebFetch: 'read',
  Bash: 'run', BashOutput: 'run', KillShell: 'run', KillBash: 'run',
  Edit: 'write', MultiEdit: 'write', Write: 'write', NotebookEdit: 'write',
  Task: 'agent', Agent: 'agent',
};

/** The family of a tool by its name: an MCP tool or one this list does not know works as « work ». */
export const toolFamily = (tool: string | undefined): MatrixKind => FAMILIES[tool ?? ''] ?? 'work';

export const MATRIX_SIDE = 7;
const N = MATRIX_SIDE;
const distance = (row: number, column: number) => (row - 3) ** 2 + (column - 3) ** 2;
const inDisc = (row: number, column: number) => row >= 0 && row < N && column >= 0 && column < N && distance(row, column) <= 10;

/** The dots of the matrix, by their index (row × 7 + column): the 37 of the grid inside its disc. */
export const MATRIX_CELLS: number[] = [];
for (let row = 0; row < N; row++) for (let column = 0; column < N; column++) if (inDisc(row, column)) MATRIX_CELLS.push(row * N + column);

const CHECK = [[3, 1], [4, 2], [3, 3], [2, 4], [1, 5]];
const CROSS = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [1, 5], [2, 4], [4, 2], [5, 1]];

/** How fast a dot that went out fades, per 1/60 s: the trail each family leaves. */
export const MATRIX_DECAY: Record<MatrixKind, number> = { think: 0.86, search: 0.8, read: 0.84, run: 0.74, write: 0.72, agent: 0.8, work: 0.84, wait: 0.9, done: 0.9, fail: 0.9 };

/** The moment a still loader of a moving family shows (reduced motion). */
export const MATRIX_REST_AT = 0.4;

function random(seed: number) {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const walks = new Map<number, number[][]>();
function walk(seed: number): number[][] {
  const known = walks.get(seed);
  if (known) return known;
  const next = random(seed), path = [[3, 3]];
  let previous: number[] | null = null;
  while (path.length < 64) {
    const [row, column] = path[path.length - 1];
    const options: number[][] = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const r = row + dr, c = column + dc;
      if ((dr || dc) && distance(r, c) <= 5 && !(previous && previous[0] === r && previous[1] === c)) options.push([r, c]);
    }
    previous = [row, column];
    path.push(options[Math.floor(next() * options.length)]);
  }
  walks.set(seed, path);
  return path;
}

const lightUp = (lights: Float32Array, row: number, column: number, light: number) => {
  if (inDisc(row, column)) lights[row * N + column] = Math.max(lights[row * N + column], light);
};

const PATTERNS: Record<MatrixKind, (t: number, lights: Float32Array, seed: number, still: boolean) => void> = {
  think(t, lights) {
    for (const index of MATRIX_CELLS) {
      const row = Math.floor(index / N), column = index % N;
      if (distance(row, column) <= 5) lights[index] = 0.2 + 0.08 * Math.sin(t * 3 + row * 1.7 + column * 2.3);
    }
    for (let k = 0; k < 3; k++) {
      const angle = t * (2.1 + 0.55 * k) + k * 2.1, radius = 1.05 + 0.6 * Math.sin(t * 1.7 + k * 1.3);
      lightUp(lights, Math.round(3 + radius * Math.sin(angle)), Math.round(3 + radius * Math.cos(angle)), 1 - 0.15 * k);
    }
  },
  search(t, lights, seed) {
    const path = walk(seed);
    const [row, column] = path[Math.floor(t / 0.15) % path.length];
    lights[row * N + column] = 1;
  },
  read(t, lights) {
    const phase = t % 1.9;
    const x = phase < 0.6 ? (phase / 0.6) * 6.99 : phase >= 0.95 && phase < 1.55 ? 6.99 - ((phase - 0.95) / 0.6) * 6.99 : -1;
    if (x < 0) return;
    for (let row = 0; row < N; row++) lightUp(lights, row, Math.floor(x), 1);
  },
  run(t, lights) {
    for (let k = 0; k < 2; k++) {
      const x = ((t * 6.5 + k * 4.5) % 9) - 1.5, light = Math.min(1, 1.15 - Math.abs(x - 2.6) / 4);
      for (let row = 1; row <= 5; row++) lightUp(lights, row, Math.round(x) + 2 - Math.abs(row - 3), light);
    }
  },
  write(t, lights) {
    for (let column = 1; column <= 5; column++) lights[3 * N + column] = 0.12;
    const phase = t % 1.4;
    for (let k = 0; k < 3; k++) {
      const start = 0.15 + 0.14 * k, up = phase >= start && phase < start + 0.26;
      lights[(up ? 2 : 3) * N + 2 + k] = 1;
    }
  },
  agent(t, lights) {
    const phase = t % 1.3, front = phase < 0.9 ? (phase / 0.9) * 4 : -2;
    for (const index of MATRIX_CELLS) {
      const away = distance(Math.floor(index / N), index % N);
      const ring = away === 0 ? 0 : away <= 2 ? 1 : away <= 5 ? 2 : 3;
      lights[index] = Math.max(0, 1 - Math.abs(front - ring) * 1.3);
    }
    lights[3 * N + 3] = Math.max(lights[3 * N + 3], 0.55);
  },
  work(t, lights, seed) {
    const next = random(seed * 7919 + Math.floor(t / 0.09));
    for (let k = 0; k < 2; k++) lights[MATRIX_CELLS[Math.floor(next() * MATRIX_CELLS.length)]] = 1;
    lights[3 * N + 3] = Math.max(lights[3 * N + 3], 0.25);
  },
  wait(t, lights) {
    const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 2.4);
    for (const index of MATRIX_CELLS) lights[index] = 0.1 + breath * (0.75 - distance(Math.floor(index / N), index % N) * 0.05);
  },
  fail(t, lights, _seed, still) {
    const flash = still ? 0 : Math.max(0, 1 - t / 0.35);
    for (const index of MATRIX_CELLS) lights[index] = 0.06 + 0.55 * flash;
    for (const [row, column] of CROSS) lights[row * N + column] = 0.95;
  },
  done(t, lights, _seed, still) {
    for (const index of MATRIX_CELLS) lights[index] = 0.06;
    CHECK.forEach(([row, column], k) => {
      if (still) lights[row * N + column] = 0.9;
      else if (t >= 0.07 * k) lights[row * N + column] = 0.88 + 0.12 * Math.sin(t * 2.4 + k);
    });
  },
};

/**
 * The light of each dot (0 to 1, by index, 0 off the disc) of KIND, T seconds after it began; SEED tells two loaders'
 * wanderings and sparks apart. STILL draws a finished tool at rest and a moving family at MATRIX_REST_AT.
 */
export function matrixLights(kind: MatrixKind, t: number, seed = 1, still = false): Float32Array {
  const lights = new Float32Array(N * N);
  PATTERNS[kind](still && kind !== 'done' && kind !== 'fail' ? MATRIX_REST_AT : Math.max(0, t), lights, seed, still);
  for (const [index, light] of lights.entries()) lights[index] = Math.min(1, Math.max(0, light));
  return lights;
}

export type NowVerb = 'read' | 'search' | 'run' | 'edit' | 'web' | 'agent' | 'todo' | 'tool';
const VERBS: Record<string, NowVerb> = {
  Read: 'read', NotebookRead: 'read', Grep: 'search', Glob: 'search', LS: 'search',
  Bash: 'run', BashOutput: 'run', KillShell: 'run', KillBash: 'run',
  Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit',
  WebSearch: 'web', WebFetch: 'web', Task: 'agent', Agent: 'agent', TodoWrite: 'todo',
};

/** A tool's name as words: an MCP tool by its server and its own name (mcp__omac__task_start: « omac · task start »). */
export function toolName(tool: string): string {
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(tool);
  return (mcp ? `${mcp[1]} · ${mcp[2]}` : tool).replace(/_/g, ' ');
}

/**
 * What a tool does, in words: its verb and its target, the file by its name alone (a path's last part),
 * a command or a query as they are; a tool with nothing to say of its target names itself.
 */
export function nowWords(tool: string | undefined, detail: string | undefined): { verb: NowVerb; target: string } {
  const name = tool ?? '';
  const verb = VERBS[name] ?? 'tool';
  const said = (detail ?? '').split('\n')[0].trim();
  const target = verb === 'read' || verb === 'edit' ? said.replace(/^.*\//, '') : said;
  if (verb === 'tool') return { verb, target: target ? `${toolName(name)} · ${target}` : toolName(name) };
  return { verb, target: target || toolName(name) };
}

/** How long a step must last before a screen reader is told of it, in ms: a shorter one is never said. */
export const TITLE_HOLD_MS = 700;
export type HeldTitle = { shown: string; next: string | null; since: number };

/** The step announced once WANTED is asked at AT (ms): the first at once, another after TITLE_HOLD_MS of being asked. */
export function heldTitle(held: HeldTitle | null, wanted: string, at: number): HeldTitle {
  if (!held || held.shown === wanted) return { shown: wanted, next: null, since: at };
  if (held.next !== wanted) return { shown: held.shown, next: wanted, since: at };
  return at - held.since >= TITLE_HOLD_MS ? { shown: wanted, next: null, since: at } : held;
}
