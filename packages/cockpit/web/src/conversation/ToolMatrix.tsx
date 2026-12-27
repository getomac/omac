import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MATRIX_CELLS, MATRIX_DECAY, MATRIX_SIDE, type MatrixKind, matrixLights } from './toolMatrix.ts';
import './ToolMatrix.css';

// The matrix of what the agent does (toolMatrix.ts), painted on a canvas at 2x at least in its family's colour from the
// theme (ToolMatrix.css), read again when the theme changes. Its dots glow past its square, so the canvas overflows it by
// a margin. A new family starts its motion again and slides its colour; a still matrix (STILL, or reduced motion) is painted once. Every moving matrix on
// screen runs on one animation frame, and one off screen stops.
const COLOR_MS = 320;
const WHITE: Rgb = [255, 255, 255];
type Rgb = [number, number, number];

const painters = new Set<(now: number) => void>();
let frame = 0;
function tick(now: number) {
  frame = painters.size ? requestAnimationFrame(tick) : 0;
  for (const paint of painters) paint(now);
}
const join = (paint: (now: number) => void) => {
  painters.add(paint);
  if (!frame) frame = requestAnimationFrame(tick);
};

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const deviceRatio = () => Math.max(2, Math.min(3, window.devicePixelRatio || 1));
const mix = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const rgba = (color: Rgb, alpha: number) => `rgba(${Math.round(color[0])},${Math.round(color[1])},${Math.round(color[2])},${alpha.toFixed(3)})`;

/** A computed colour's channels, as rgb() or as color(srgb …) gives them. */
function channelsOf(color: string): Rgb {
  const numbers = color.match(/-?[\d.]+/g)?.map(Number) ?? [];
  if (numbers.length < 3) return [128, 128, 128];
  const scale = color.startsWith('color(') ? 255 : 1;
  return [numbers[0] * scale, numbers[1] * scale, numbers[2] * scale];
}

let seeds = 0;

/** The host app's theme, as it marks it on the root element (a data- attribute, a class, its style). */
const rootTheme = () => {
  const root = document.documentElement;
  return `${root.className}|${JSON.stringify(root.dataset)}|${root.style.colorScheme}`;
};
const watchRootTheme = (changed: () => void) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true });
  return () => observer.disconnect();
};

export function ToolMatrix({ kind, size = 16, still = false }: { kind: MatrixKind; size?: number; still?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const memory = useRef<{ rgb: Rgb | null; lights: Float32Array; drawn: number }>({ rgb: null, lights: new Float32Array(MATRIX_SIDE * MATRIX_SIDE), drawn: 0 });
  const [seed] = useState(() => ++seeds);
  const theme = useSyncExternalStore(watchRootTheme, rootTheme, () => '');
  const pad = Math.round(size * 0.4), box = size + pad * 2;
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const ratio = deviceRatio();
    if (element.width !== Math.round(box * ratio)) element.width = element.height = Math.round(box * ratio);
    const style = getComputedStyle(element);
    const target = channelsOf(style.color), light = style.colorScheme === 'light';
    const remembered = memory.current;
    const from = remembered.rgb ?? target;
    const slides = from.some((channel, index) => Math.abs(channel - target[index]) > 0.5);
    const began = performance.now();
    const rest = still || reducedMotion();
    const pitch = size / MATRIX_SIDE, radius = pitch * 0.32;
    const paint = (now: number) => {
      const blend = slides ? Math.min(1, Math.max(0, now - began) / COLOR_MS) : 1;
      const rgb = mix(from, target, blend);
      remembered.rgb = rgb;
      const goal = matrixLights(kind, (now - began) / 1000, seed, rest);
      const step = Math.min(64, Math.max(0, now - (remembered.drawn || now)));
      remembered.drawn = now;
      const decay = rest ? 0 : MATRIX_DECAY[kind] ** (step / 16.7);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, box, box);
      for (const index of MATRIX_CELLS) {
        const value = Math.max(goal[index], remembered.lights[index] * decay);
        remembered.lights[index] = value;
        const x = pad + pitch * ((index % MATRIX_SIDE) + 0.5), y = pad + pitch * (Math.floor(index / MATRIX_SIDE) + 0.5);
        context.fillStyle = rgba(rgb, light ? 0.14 : 0.15);
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
        if (value < 0.03) continue;
        context.shadowBlur = pitch * 2.2 * value * ratio;
        context.shadowColor = rgba(rgb, (light ? 0.35 : 0.9) * value);
        context.fillStyle = light ? rgba(rgb, 0.15 + 0.85 * value * value) : rgba(mix(rgb, WHITE, 0.55 * value), 0.3 + 0.7 * value);
        context.beginPath();
        context.arc(x, y, radius * (1 + 0.3 * value), 0, Math.PI * 2);
        context.fill();
        context.shadowBlur = 0;
      }
      return blend < 1;
    };
    if (rest) {
      const settle = (now: number) => {
        if (!paint(now)) painters.delete(settle);
      };
      if (paint(began)) join(settle);
      return () => { painters.delete(settle); };
    }
    const run = (now: number) => { paint(now); };
    const seen = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) join(run);
      else painters.delete(run);
    });
    seen.observe(element);
    join(run);
    return () => {
      seen.disconnect();
      painters.delete(run);
    };
  }, [kind, size, still, seed, pad, box, theme]);
  const placed: CSSProperties = { width: box, height: box, margin: -pad };
  return <canvas ref={canvas} className={`tool-matrix ${kind}`} style={placed} aria-hidden="true" />;
}
