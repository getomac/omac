// The cockpit's sky: one calm grid of points, behind the « New task » screen (Constellation.tsx) and behind a thread at work
// (ThreadSky.tsx, packages/code); where its points lie, how they are painted, which agents shine in it and on which of its points.
import type { BotState } from './BotAvatar.tsx';

export type Box = { x: number; y: number; width: number; height: number };
export type Dot = { x: number; y: number; base: number; twinkle: number; cross: boolean; speed: number };
export type Slot = { x: number; y: number };
export type Star = { name: string; state: BotState };

// A hashed value: the same dots for the same panel, frame after frame.
const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export const STEP = 28;
// How faint the points at rest are, from the least to the most: fainter behind words to read than on an empty screen.
export type Faint = readonly [number, number];
export const BEHIND_WORDS: Faint = [0.025, 0.055];
export const OPEN_SKY: Faint = [0.05, 0.1];

// The points of a panel W × H, one every STEP px, one in seven brightening now and then, a few of them a cross that comes and goes.
export function skyDots(width: number, height: number, [least, most]: Faint): Dot[] {
  const dots: Dot[] = [];
  for (let y = STEP / 2; y < height; y += STEP) {
    for (let x = STEP / 2; x < width; x += STEP) {
      const roll = hash(x, y);
      dots.push({ x, y, base: least + hash(y, x) * (most - least), twinkle: roll < 0.14 ? hash(x * 3, y) * Math.PI * 2 : -1, cross: roll < 0.025, speed: 0.6 + hash(x, y * 2) * 0.9 });
    }
  }
  return dots;
}

// The points as they are at SECONDS, in INK, lit in ACCENT (both « r, g, b »).
export function paintDots(ctx: CanvasRenderingContext2D, dots: Dot[], seconds: number, ink: string, accent: string) {
  for (const dot of dots) {
    const wave = dot.twinkle >= 0 ? Math.max(0, Math.sin(seconds * dot.speed * (dot.cross ? 0.5 : 1) + dot.twinkle)) : 0;
    const alpha = dot.cross ? 0.35 * wave ** 2 : dot.base + 0.4 * wave ** 3;
    if (alpha < 0.01) continue;
    ctx.fillStyle = `rgba(${dot.cross || wave > 0.6 ? accent : ink}, ${alpha})`;
    if (dot.cross) {
      ctx.fillRect(dot.x - 3, dot.y - 0.6, 7, 1.2);
      ctx.fillRect(dot.x - 0.6, dot.y - 3, 1.2, 7);
    } else ctx.fillRect(dot.x - 1, dot.y - 1, 2, 2);
  }
}

// The agents that shine: at work, or waiting on you; one at rest or available is not in the sky.
export const shining = (stars: Star[]): Star[] => stars.filter(({ state }) => state === 'working' || state === 'waiting');

// The clearing around the title and the field: an ellipse a little larger than them, where the sky fades out.
export const clearingOf = (home: Box) => ({ x: home.x + home.width / 2, y: home.y + home.height / 2, rx: home.width / 2 + 60, ry: home.height / 2 + 40 });

const MARGIN = 28;
// How far from the box of the title and the field an agent stays, its corners reaching past the ellipse.
const AWAY = 14;
// Two agents never on top of each other: a dot and its glow take about 48 px.
const APART = 48;

// Where n agents shine, each on a point of the grid: the free one nearest to its place on a ring between the clearing and
// the panel's edge, evenly round from the top left, each nudged by its index so they never line up. Always inside the
// panel and out of the clearing: a panel with no point left there shows fewer of them.
export function agentSlots(count: number, width: number, height: number, home: Box): Slot[] {
  const clear = clearingOf(home);
  const onHome = (x: number, y: number) => ((x - clear.x) / clear.rx) ** 2 + ((y - clear.y) / clear.ry) ** 2 <= 1
    || (x > home.x - AWAY && x < home.x + home.width + AWAY && y > home.y - AWAY && y < home.y + home.height + AWAY);
  const free: Slot[] = [];
  for (let y = STEP / 2; y <= height - MARGIN; y += STEP) {
    for (let x = STEP / 2; x <= width - MARGIN; x += STEP) {
      if (x >= MARGIN && y >= MARGIN && !onHome(x, y)) free.push({ x, y });
    }
  }
  const reachX = Math.max(clear.rx, (width / 2 - MARGIN + clear.rx) / 2 + 30);
  const reachY = Math.max(clear.ry, (height / 2 - MARGIN + clear.ry) / 2 + 10);
  const placed: Slot[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = -Math.PI * 0.8 + (i * Math.PI * 2) / count + (hash(i, 7) - 0.5) * 0.5;
    const x = clear.x + Math.cos(angle) * reachX, y = clear.y + Math.sin(angle) * reachY;
    let best: Slot | null = null, near = Infinity;
    for (const slot of free) {
      const far = (slot.x - x) ** 2 + (slot.y - y) ** 2;
      if (far < near && placed.every((other) => Math.abs(other.x - slot.x) >= APART || Math.abs(other.y - slot.y) >= APART)) [best, near] = [slot, far];
    }
    if (best) placed.push(best);
  }
  return placed;
}
