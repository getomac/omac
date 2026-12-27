// The Dashboard's constellation (Constellation.tsx): where its stars lie and where each agent shines, pure so that the
// canvas only paints. The dots are a grid of squares that thins from the edges to the middle, so no mass draws a map;
// an agent sits on a ring around the clearing that keeps « Sur quoi on travaille ? » readable, inside the panel.

export type Box = { x: number; y: number; width: number; height: number };
export type Dot = { x: number; y: number; base: number; twinkle: number; cross: boolean };
export type Slot = { x: number; y: number };

// A hashed value: the same dots for the same panel, frame after frame.
export const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export const GAP = 12;
// How far from the panel's edges the grid thins out to nothing but a rare dot.
const REACH = 140;

// The dots of a panel W × H: a grid of small squares every GAP px, full near the edges and thinning towards the middle,
// framing the page without masses that read as a map; most faint, one in twenty twinkling, one in sixty a cross that
// comes and goes.
export function fieldDots(width: number, height: number): Dot[] {
  const dots: Dot[] = [];
  for (let y = GAP / 2; y < height; y += GAP) {
    for (let x = GAP / 2; x < width; x += GAP) {
      const edge = Math.min(1, Math.min(x, width - x, y, height - y) / REACH);
      if (hash(x, y) > Math.max(0.04, 0.75 - edge * 0.55)) continue;
      const cross = hash(x * 2, y) < 0.017;
      const twinkles = cross || hash(y, x) < 0.05;
      dots.push({ x, y, base: 0.08 + (1 - edge) * 0.25, twinkle: twinkles ? hash(y * 3, x) * Math.PI * 2 : -1, cross });
    }
  }
  return dots;
}

// The clearing around the field and its lines: an ellipse a little larger than them, where the field fades out.
export const clearingOf = (home: Box) => ({ x: home.x + home.width / 2, y: home.y + home.height / 2, rx: home.width / 2 + 60, ry: home.height / 2 + 40 });

const MARGIN = 28;

// Where n agents shine: evenly round a ring between the clearing and the panel's edge, the first at the top left, each
// nudged by its index so they never line up, kept MARGIN px inside the panel; where
// the panel is too narrow for the ring, above or under the clearing; never one on top of another.
export function agentSlots(count: number, width: number, height: number, home: Box): Slot[] {
  const clear = clearingOf(home);
  const reachX = Math.max(clear.rx, (width / 2 - MARGIN + clear.rx) / 2 + 30);
  const reachY = Math.max(clear.ry, (height / 2 - MARGIN + clear.ry) / 2 + 10);
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI * 0.8 + (i * Math.PI * 2) / Math.max(1, count) + (hash(i, 7) - 0.5) * 0.5;
    const x = Math.min(width - MARGIN, Math.max(MARGIN, clear.x + Math.cos(angle) * reachX));
    let y = clear.y + Math.sin(angle) * reachY;
    // A narrow panel pulls an agent back over the clearing: it moves up or down out of it, on the side it leans to.
    const across = 1 - ((x - clear.x) / clear.rx) ** 2;
    if (across > 0) {
      const out = clear.ry * Math.sqrt(across) + 14;
      if (Math.abs(y - clear.y) < out) y = clear.y + (Math.sin(angle) < 0 ? -out : out);
    }
    return { x, y: Math.min(height - MARGIN, Math.max(MARGIN, y)) };
  }).reduce<Slot[]>((placed, slot) => [...placed, apart(slot, placed, height)], []);
}

// Two agents never on top of each other (a dot and its glow take about 48 px): one that would cover another moves down
// a step, or up when the panel's bottom is near.
const NAME = { width: 48, height: 48 };
function apart(slot: Slot, placed: Slot[], height: number): Slot {
  const clash = (y: number) => placed.some((other) => Math.abs(other.x - slot.x) < NAME.width && Math.abs(other.y - y) < NAME.height);
  for (let step = 1, y = slot.y; clash(y) && step < 12; step += 1) {
    y = slot.y + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * NAME.height;
    if (y >= MARGIN && y <= height - MARGIN && !clash(y)) return { x: slot.x, y };
  }
  return slot;
}
