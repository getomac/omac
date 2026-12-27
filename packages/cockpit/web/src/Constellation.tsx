import { useEffect, useRef } from 'react';
import type { BotState } from './BotAvatar.tsx';
import { type Box, type Dot, agentSlots, clearingOf, fieldDots } from './constellation.ts';
import './Constellation.css';

export type Star = { name: string; state: BotState };

// The state's colour token, as the navigation's dots: green available, blue at work, orange when it asks, grey paused.
const TONE: Record<BotState, string> = { available: '--good-rgb', working: '--accent-rgb', waiting: '--warn-rgb', paused: '--dim-rgb' };
const EVERY = 1000 / 24;

// Behind « Sur quoi on travaille ? », wide and on a phone: a grid of faint squares full at the edges and thinning to the
// middle, a few twinkling, crosses coming and going, and each project's agent shining in the colour of its state, without
// a name; the one that asks you pulses faster. Around the field
// and its lines the dots fade out (constellation.ts places it all). Painted on a canvas from the theme's tokens, read
// again when the theme changes; still under prefers-reduced-motion, paused while the page is hidden. Decorative only:
// the navigation keeps the agents to click.
// `around` names, in the panel, what the clearing keeps readable.
export function Constellation({ stars, around }: { stars: Star[]; around: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(stars);
  latest.current = stars;
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    const panel = element?.parentElement;
    if (!element || !ctx || !panel) return;
    const content = () => panel.querySelector<HTMLElement>(around);
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0, height = 0, dots: Dot[] = [], tokens: Record<string, string> = {}, frame = 0, last = 0;
    const readTokens = () => {
      const css = getComputedStyle(document.documentElement);
      tokens = Object.fromEntries(['--ink-rgb', ...Object.values(TONE)].map((name) => [name, css.getPropertyValue(name).trim()]));
    };
    const homeBox = (): Box => {
      const home = content()?.getBoundingClientRect(), from = panel.getBoundingClientRect();
      return home ? { x: home.left - from.left, y: home.top - from.top + panel.scrollTop, width: home.width, height: home.height } : { x: width / 2, y: height / 2, width: 0, height: 0 };
    };
    const paint = (now: number) => {
      const seconds = now / 1000, ink = tokens['--ink-rgb'];
      ctx.clearRect(0, 0, width, height);
      for (const dot of dots) {
        // A cross comes and goes, seen a while then gone; a dot only brightens now and then.
        const wave = dot.twinkle >= 0 ? Math.max(0, Math.sin(seconds * (dot.cross ? 0.5 : 1.3) + dot.twinkle)) : 0;
        const alpha = dot.cross ? 0.5 * wave ** 2 : dot.base + 0.45 * wave ** 3;
        if (alpha < 0.01) continue;
        ctx.fillStyle = `rgba(${ink}, ${Math.min(1, alpha)})`;
        if (dot.cross) {
          ctx.fillRect(dot.x - 3, dot.y - 0.5, 7, 1.4);
          ctx.fillRect(dot.x - 0.5, dot.y - 3, 1.4, 7);
        } else ctx.fillRect(dot.x - 1, dot.y - 1, 2, 2);
      }
      const home = homeBox();
      const shown = latest.current;
      agentSlots(shown.length, width, height, home).forEach(({ x, y }, i) => {
        const { state } = shown[i];
        const rgb = tokens[TONE[state]];
        const pulse = state === 'paused' ? 0.3 : 0.5 + 0.5 * Math.sin(seconds * (state === 'waiting' ? 2.4 : 1.1) + i);
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 26);
        glow.addColorStop(0, `rgba(${rgb}, ${0.35 * pulse})`);
        glow.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(x - 26, y - 26, 52, 52);
        ctx.fillStyle = `rgb(${rgb})`;
        ctx.fillRect(x - 2, y - 2, 4, 4);
      });
      // The clearing: the field fades out round the title, the field and the line under it.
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
      // The screen's own density (3 on an iPhone): a canvas drawn at less is stretched, its names soft.
      const ratio = Math.min(devicePixelRatio || 1, 3);
      width = panel.clientWidth;
      height = panel.clientHeight;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      dots = fieldDots(width, height);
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
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      sized.disconnect();
      themed.disconnect();
      scheme.removeEventListener('change', retheme);
      still.removeEventListener('change', retheme);
    };
  }, [around]);
  return <canvas ref={canvas} className="constellation" aria-hidden="true" data-stars={stars.map((star) => `${star.name}:${star.state}`).join(' ')} />;
}
