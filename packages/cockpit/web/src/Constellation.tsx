import { useEffect, useRef } from 'react';
import { type Box, type Dot, OPEN_SKY, type Slot, type Star, agentSlots, clearingOf, paintDots, shining, skyDots } from './constellation.ts';
import './Constellation.css';

const TONE = { working: '--accent-rgb', waiting: '--warn-rgb', available: '', paused: '' };
const EVERY = 1000 / 24;
const GLOW = 20;

// Behind « New task » (#2116): the sky of a thread at work, and on its points the agents at work (accent) or waiting on
// you (citron, pulsing faster), a small round dot in a quiet glow, without a name. Around the title and the field it all
// fades out (constellation.ts places it). Painted on a canvas from the theme's tokens, read again when the theme changes;
// still under prefers-reduced-motion, paused while the page is hidden. Decorative only: the navigation keeps the agents to click.
// `around` names, in the panel, what the clearing keeps readable.
export function Constellation({ stars, around }: { stars: Star[]; around: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const lit = shining(stars);
  const shown = lit.map((star) => `${star.name}:${star.state}`).join(' ');
  const latest = useRef(lit);
  latest.current = lit;
  const repaint = useRef(() => {});
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    const panel = element?.parentElement;
    if (!element || !ctx || !panel) return;
    const content = () => panel.querySelector<HTMLElement>(around);
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0, height = 0, dots: Dot[] = [], slots: Slot[] = [], placedFor = '', tokens: Record<string, string> = {}, frame = 0, last = 0;
    const readTokens = () => {
      const css = getComputedStyle(document.documentElement);
      tokens = Object.fromEntries(['--ink-rgb', '--accent-rgb', '--warn-rgb'].map((name) => [name, css.getPropertyValue(name).trim()]));
    };
    const homeBox = (): Box => {
      const home = content()?.getBoundingClientRect(), from = panel.getBoundingClientRect();
      return home ? { x: home.left - from.left, y: home.top - from.top + panel.scrollTop, width: home.width, height: home.height } : { x: width / 2, y: height / 2, width: 0, height: 0 };
    };
    const paint = (now: number) => {
      const seconds = now / 1000, home = homeBox(), agents = latest.current;
      ctx.clearRect(0, 0, width, height);
      paintDots(ctx, dots, seconds, tokens['--ink-rgb'], tokens['--accent-rgb']);
      const place = [agents.length, width, height, home.x, home.y, home.width, home.height].map(Math.round).join(' ');
      if (place !== placedFor) {
        placedFor = place;
        slots = agentSlots(agents.length, width, height, home);
      }
      slots.forEach(({ x, y }, i) => {
        const { state } = agents[i];
        const rgb = tokens[TONE[state]];
        const pulse = 0.5 + 0.5 * Math.sin(seconds * (state === 'waiting' ? 2.4 : 1.1) + i);
        const glow = ctx.createRadialGradient(x, y, 0, x, y, GLOW);
        glow.addColorStop(0, `rgba(${rgb}, ${0.22 * pulse})`);
        glow.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(x - GLOW, y - GLOW, GLOW * 2, GLOW * 2);
        ctx.fillStyle = `rgb(${rgb})`;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      });
      // The clearing: the sky fades out round the title and the field.
      const clear = clearingOf(home);
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.translate(clear.x, clear.y);
      ctx.scale(clear.rx / clear.ry, 1);
      const fade = ctx.createRadialGradient(0, 0, clear.ry * 0.55, 0, 0, clear.ry * 1.25);
      fade.addColorStop(0, 'rgba(0, 0, 0, .92)');
      fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = fade;
      ctx.fillRect(-clear.ry * 1.3, -clear.ry * 1.3, clear.ry * 2.6, clear.ry * 2.6);
      ctx.restore();
    };
    const resize = () => {
      // The screen's own density (3 on an iPhone): a canvas drawn at less is stretched, its points soft.
      const ratio = Math.min(devicePixelRatio || 1, 3);
      width = panel.clientWidth;
      height = panel.clientHeight;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      dots = skyDots(width, height, OPEN_SKY);
      paint(performance.now());
    };
    const loop = (now: number) => {
      if (!document.hidden && !still.matches && now - last >= EVERY) {
        last = now;
        paint(now);
      }
      frame = requestAnimationFrame(loop);
    };
    const retheme = () => {
      readTokens();
      paint(performance.now());
    };
    readTokens();
    const sized = new ResizeObserver(resize);
    sized.observe(panel);
    const inside = content();
    if (inside) sized.observe(inside);
    const themed = new MutationObserver(retheme);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-fonts', 'class', 'style'] });
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', retheme);
    still.addEventListener('change', retheme);
    repaint.current = () => paint(performance.now());
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      sized.disconnect();
      themed.disconnect();
      scheme.removeEventListener('change', retheme);
      still.removeEventListener('change', retheme);
    };
  }, [around]);
  // Still under reduced motion, the sky is painted again when an agent starts, waits or stops.
  useEffect(() => repaint.current(), [shown]);
  return <canvas ref={canvas} className="constellation" aria-hidden="true" data-stars={shown} />;
}
