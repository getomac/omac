import { type CSSProperties, useEffect, useRef } from 'react';
import { avatarLook } from './look.ts';
import { LOOP_FRAMES, LOOPS, type PlanetState, planetGrid, planetLook, planetMarks, type Rgb } from './planet.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import { useSelector } from './store.ts';
import './BotAvatar.css';

export type BotState = PlanetState;

// A project's face, as Settings › Look picks it (omac.avatar): its icon (ProjectIcon.tsx, the value kept is `initial`),
// the row beside it saying the state, or its planet in « + » marks (planet.ts), its look drawn from the project's name,
// turning while an agent works. The planet's state is its companion's, told by a dot in the corner: the accent, breathing,
// at work, citron waiting on you, none when available; paused, it is grey.
//
// The planet's canvas is drawn at 2x at least, scaled down on a 1x screen rather than coarsening the grid. A frame is
// painted once per planet, colour, state, size and frame, then copied (frames). Every working planet on screen turns on
// one shared clock, a few frames a second, none off screen, in a hidden tab or when the system asks for reduced motion.
const MAX_CACHED_WIDTH = 150;
const MAX_CACHED_PIXELS = 8_000_000;
const frames = new Map<string, HTMLCanvasElement>();
let cachedPixels = 0;

type Planet = { canvas: HTMLCanvasElement; name: string; color: string; state: BotState; size: number; key: string; width: number; base: Rgb; frame: number };
const mounted = new Set<Planet>();
const moving = new Set<Planet>();
const planetOf = new WeakMap<Element, Planet>();

const pixelRatio = () => Math.max(2, Math.min(3, window.devicePixelRatio || 1));
const stillMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function resolveRgb(element: HTMLElement, color: string): Rgb {
  element.style.color = color;
  const channels = getComputedStyle(element).color.match(/[\d.]+/g)?.map(Number) ?? [128, 128, 128];
  return [channels[0], channels[1], channels[2]];
}

function paintMarks(context: CanvasRenderingContext2D, planet: Planet, frame: number) {
  const scale = planet.width / planet.size;
  const { arm, bar } = planetGrid(planet.size);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, planet.size, planet.size);
  for (const mark of planetMarks(planet.size, planetLook(planet.name), planet.base, planet.state, frame)) {
    context.fillStyle = `rgba(${mark.color[0]},${mark.color[1]},${mark.color[2]},${mark.alpha})`;
    context.fillRect(mark.x - arm / 2, mark.y - bar / 2, arm, bar);
    context.fillRect(mark.x - bar / 2, mark.y - arm / 2, bar, arm);
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
}

function cachedFrame(planet: Planet, frame: number): HTMLCanvasElement | null {
  if (planet.width > MAX_CACHED_WIDTH) return null;
  const key = `${planet.key}|${frame}`;
  const cached = frames.get(key);
  if (cached) {
    frames.delete(key);
    frames.set(key, cached);
    return cached;
  }
  const copy = document.createElement('canvas');
  copy.width = copy.height = planet.width;
  const context = copy.getContext('2d');
  if (!context) return null;
  paintMarks(context, planet, frame);
  frames.set(key, copy);
  cachedPixels += planet.width * planet.width;
  for (const [oldest, canvas] of frames) {
    if (cachedPixels <= MAX_CACHED_PIXELS) break;
    frames.delete(oldest);
    cachedPixels -= canvas.width * canvas.height;
  }
  return copy;
}

function show(planet: Planet, frame: number) {
  planet.frame = frame;
  const context = planet.canvas.getContext('2d');
  if (!context) return;
  const image = cachedFrame(planet, frame);
  if (!image) return paintMarks(context, planet, frame);
  context.clearRect(0, 0, planet.width, planet.width);
  context.drawImage(image, 0, 0);
}

const frameAt = (state: BotState, now: number) => {
  const { seconds } = LOOPS[state];
  return seconds ? Math.floor(((now / 1000 / seconds) % 1) * LOOP_FRAMES) : 0;
};

let ticking = 0;
function tick(now: number) {
  ticking = 0;
  for (const planet of moving) {
    const frame = frameAt(planet.state, now);
    if (frame !== planet.frame) show(planet, frame);
  }
  if (moving.size) ticking = requestAnimationFrame(tick);
}

const onScreen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const planet = planetOf.get(entry.target);
    if (!planet) continue;
    if (entry.isIntersecting) moving.add(planet);
    else moving.delete(planet);
  }
  if (moving.size && !ticking) ticking = requestAnimationFrame(tick);
});

function prepare(planet: Planet) {
  planet.width = Math.round(planet.size * pixelRatio());
  planet.base = resolveRgb(planet.canvas, planet.color);
  planet.key = `${planet.name}|${planet.base}|${planet.state}|${planet.size}|${planet.width}`;
  planet.canvas.width = planet.canvas.height = planet.width;
  show(planet, frameAt(planet.state, performance.now()));
}

function mountPlanet(canvas: HTMLCanvasElement, name: string, color: string, state: BotState, size: number) {
  const planet: Planet = { canvas, name, color, state, size, key: '', width: 0, base: [0, 0, 0], frame: -1 };
  mounted.add(planet);
  planetOf.set(canvas, planet);
  prepare(planet);
  const animated = LOOPS[state].seconds > 0 && !stillMotion();
  if (animated) onScreen?.observe(canvas);
  return () => {
    mounted.delete(planet);
    moving.delete(planet);
    if (animated) onScreen?.unobserve(canvas);
  };
}

if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
  new MutationObserver(() => {
    for (const planet of mounted) prepare(planet);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function PlanetFace({ state, color, name, size }: { state: BotState; color: string; name: string; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? mountPlanet(ref.current, name, color, state, size) : undefined), [name, color, state, size]);
  return <canvas ref={ref} />;
}

// The dot's size and the gap cut round it, by the face's size: a small face gets a small dot.
export function stateDot(size: number): { dot: number; ring: number; offset: number } {
  if (size < 16) return { dot: 4, ring: 1.5, offset: -1 };
  if (size < 24) return { dot: 6, ring: 2, offset: -2 };
  if (size < 40) return { dot: 8, ring: 2, offset: -2 };
  return { dot: Math.round(size * 0.2), ring: 3, offset: -2 };
}

// The icon in the place of a planet SIZE wide: as big in a row's small one, drawn finer in a head's.
export const iconSize = (size: number) => Math.min(size, Math.max(20, Math.round(size * 0.6)));

export function BotAvatar({ state, color, name = '', size = 26 }: { state: BotState; color: string; name?: string; size?: number }) {
  const look = useSelector(avatarLook, (current) => current.style);
  if (look !== 'planet') return <ProjectIcon name={name} size={iconSize(size)} />;
  const { dot, ring, offset } = stateDot(size);
  const style = {
    width: size,
    height: size,
    color: state === 'paused' ? undefined : color,
    '--face-dot': `${dot}px`,
    '--face-dot-ring': `${ring}px`,
    '--face-dot-offset': `${offset}px`,
  } as CSSProperties;
  return (
    <span className={`companion-face ${state}`} style={style} aria-hidden="true">
      <PlanetFace state={state} color={color} name={name} size={size} />
      {state === 'working' || state === 'waiting' ? <i className={`face-dot ${state}`} /> : null}
    </span>
  );
}
