// A project's planet (#1477, artefact avatars-planetes.html), the avatar a user picks in Settings › Look instead of the
// initial: equal « + » marks on a grid whose density, not size, reads the light (8 × 8 Bayer ordered dithering), in three
// tones of the project's colour, sober: no ring, no halo, the same colour whatever its state; it turns only while it works.
// Its look is drawn from the project's name, the same for the same name; a frame is a list of marks, pure and the same in a test.
export type PlanetState = 'working' | 'available' | 'waiting' | 'paused';
export type Rgb = [number, number, number];

export const SURFACES = ['bands', 'gas', 'storm', 'ice', 'rock'] as const;
export type PlanetLook = { surface: (typeof SURFACES)[number]; seed: number; tilt: number; lightX: number; lightY: number; frequency: number };

// The frames of one turn of a working planet, its last frame joining its first; the others stand still.
export const LOOP_FRAMES = 96;
export const LOOPS: Record<PlanetState, { seconds: number }> = {
  working: { seconds: 12 },
  waiting: { seconds: 0 },
  available: { seconds: 0 },
  paused: { seconds: 0 },
};

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((value) => (value + 0.5) / 64);
const PAUSED_GREY: Rgb = [118, 118, 126];

function hashName(name: string): number {
  let hash = 2166136261;
  for (const char of name) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function seededRandom(seed: number): () => number {
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), seed | 1);
    seed ^= seed + Math.imul(seed ^ (seed >>> 7), seed | 61);
    return ((seed ^ (seed >>> 14)) >>> 0) / 4294967296;
  };
}

export function planetLook(name: string): PlanetLook {
  const random = seededRandom(hashName(name));
  return {
    surface: SURFACES[Math.floor(random() * SURFACES.length)],
    seed: hashName(name) & 0xffff,
    tilt: (random() - 0.5) * 0.5,
    lightX: -0.55 - random() * 0.35,
    lightY: -0.45 + random() * 0.25,
    frequency: 2.5 + random() * 3,
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function latticeValue(x: number, y: number, z: number, seed: number) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, z: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = smooth(x - xi), v = smooth(y - yi), w = smooth(z - zi);
  const at = (dx: number, dy: number, dz: number) => latticeValue(xi + dx, yi + dy, zi + dz, seed);
  return lerp(
    lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v),
    lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v),
    w,
  );
}

const fractalNoise = (x: number, y: number, z: number, seed: number) =>
  valueNoise(x, y, z, seed) * 0.6 + valueNoise(x * 2.1, y * 2.1, z * 2.1, seed + 7) * 0.3 + valueNoise(x * 4.3, y * 4.3, z * 4.3, seed + 13) * 0.1;

// The albedo, 0 to about 1.2, of a point of the unit sphere once tilted and turned by angle.
function albedo(look: PlanetLook, nx: number, ny: number, nz: number, angle: number): number {
  const cosTilt = Math.cos(look.tilt), sinTilt = Math.sin(look.tilt);
  const tx = nx * cosTilt - ny * sinTilt, y = nx * sinTilt + ny * cosTilt;
  const x = tx * Math.cos(angle) + nz * Math.sin(angle), z = -tx * Math.sin(angle) + nz * Math.cos(angle);
  const noise = fractalNoise(x * 1.8 + 3, y * 1.8, z * 1.8, look.seed);
  switch (look.surface) {
    case 'bands': return 0.55 + 0.45 * Math.sin(y * look.frequency * 3 + noise * 4);
    case 'gas': return 0.6 + 0.4 * Math.sin(y * look.frequency * 2.2 + noise * 2.5) * (0.6 + 0.4 * fractalNoise(x * 4, y * 9, z * 4, look.seed + 3));
    case 'storm': {
      const spot = Math.hypot(x - 0.35, y - 0.15, z - 0.85);
      return (0.6 + 0.35 * Math.sin(y * look.frequency * 2 + noise * 3)) * (spot < 0.32 ? 1.25 : 1) * (spot < 0.32 && spot > 0.22 ? 0.55 : 1);
    }
    case 'ice': return Math.abs(y) > 0.72 ? 1.15 : 0.5 + 0.5 * noise;
    default: return 0.35 + 0.9 * noise ** 1.4;
  }
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];

// The grid step and the « + » of a planet of size CSS pixels, in CSS pixels, as the mockup draws them: a fine grid under
// 40 px, so a small planet reads as a textured sphere, coarser above; the canvas is drawn at 2x at least and scaled down.
export function planetGrid(size: number): { pitch: number; arm: number; bar: number } {
  const pitch = size >= 120 ? 4.4 : size >= 40 ? 2.7 : 2.05;
  const arm = pitch * (size >= 120 ? 0.58 : 0.66) * 1.35;
  return { pitch, arm, bar: Math.max(0.55, arm * 0.3) };
}

// A mark's glow (artefact 319, glow 1 chosen 2026-12-03): a halo in its own colour, as wide as its arm and as strong as it
// is lit, so the lit side shines and the dark side stays crisp. ARM in css pixels, SCALE the canvas's device ratio;
// BLUR is canvas shadowBlur (device pixels, the transform does not scale it).
export const GLOW = 1;
export function markGlow(light: number, arm: number, scale: number): { blur: number; alpha: number } {
  return { blur: GLOW * arm * scale * light, alpha: Math.min(1, light * 1.2) };
}

export type PlanetMark = { x: number; y: number; color: Rgb; alpha: number };

// One frame (0 to LOOP_FRAMES - 1) of a planet of size CSS pixels: the centre, colour and opacity of each « + ».
// base is the project's colour; a paused planet is grey and fainter. Its state shows in a dot beside it (BotAvatar), not on it.
export function planetMarks(size: number, look: PlanetLook, base: Rgb, state: PlanetState, frame: number): PlanetMark[] {
  const { pitch } = planetGrid(size);
  const phase = LOOPS[state].seconds ? (frame % LOOP_FRAMES) / LOOP_FRAMES : 0;
  const tone = state === 'paused' ? PAUSED_GREY : base, density = state === 'paused' ? 0.6 : 1;
  const light = mixRgb(tone, [255, 255, 255], 0.5), dark = mixRgb(tone, [12, 12, 16], 0.35);
  const angle = phase * Math.PI * 2;
  const lightLength = Math.hypot(look.lightX, look.lightY, 0.8);
  const lx = look.lightX / lightLength, ly = look.lightY / lightLength, lz = 0.8 / lightLength;
  const radius = size * 0.41, center = size / 2;
  const cells = Math.ceil(size / pitch);
  const marks: PlanetMark[] = [];
  for (let row = 0; row < cells; row++) {
    for (let column = 0; column < cells; column++) {
      const gx = (column + 0.5) * pitch, gy = (row + 0.5) * pitch;
      const threshold = BAYER[(row & 7) * 8 + (column & 7)];
      const x = (gx - center) / radius, y = (gy - center) / radius, q = x * x + y * y;
      if (q > 1) continue;
      let color: Rgb | null = null, alpha = 1;
      const z = Math.sqrt(1 - q);
      const lambert = Math.max(0, x * lx + y * ly + z * lz);
      const brightness = (lambert ** 0.6 * (0.45 + 0.65 * albedo(look, x, y, z, angle)) + 0.06) * density + (1 - z) ** 4 * 0.5 * lambert;
      if (brightness > threshold) color = brightness > 0.78 ? light : brightness > 0.38 ? tone : dark;
      else if (lambert > 0.05 && brightness > threshold * 0.5) { color = dark; alpha = 0.55; }
      if (color) marks.push({ x: gx, y: gy, color, alpha });
    }
  }
  return marks;
}
