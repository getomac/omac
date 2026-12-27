import { useEffect, useRef } from 'react';

// Behind a thread while its agent works: a faint grid of dots, a few brightening now and then, crosses coming and going,
// as the Dashboard's constellation (Constellation.tsx) but quieter. Painted on a canvas from the theme's tokens; it fades
// in and out with ON, stops painting when off or under prefers-reduced-motion. Decorative only.
type Dot = { x: number; y: number; base: number; twinkle: number; cross: boolean; speed: number };
const STEP = 28;

export function ThreadSky({ on }: { on: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!on || !element || !ctx || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let dots: Dot[] = [], width = 0, height = 0, frame = 0;
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--ink-rgb').trim() || '255, 255, 255';
    const accent = css.getPropertyValue('--accent-rgb').trim() || '91, 141, 239';
    const resize = () => {
      const box = element.getBoundingClientRect(), dpr = devicePixelRatio || 1;
      width = Math.round(box.width);
      height = Math.round(box.height);
      element.width = width * dpr;
      element.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dots = [];
      for (let y = STEP / 2; y < height; y += STEP) for (let x = STEP / 2; x < width; x += STEP) {
        const roll = Math.random();
        dots.push({ x, y, base: 0.025 + Math.random() * 0.03, twinkle: roll < 0.14 ? Math.random() * 6.3 : -1, cross: roll < 0.025, speed: 0.6 + Math.random() * 0.9 });
      }
    };
    const paint = (now: number) => {
      const seconds = now / 1000;
      ctx.clearRect(0, 0, width, height);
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
      frame = requestAnimationFrame(paint);
    };
    const watcher = new ResizeObserver(resize);
    watcher.observe(element);
    resize();
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
    };
  }, [on]);
  return <canvas ref={canvas} className={`thp-sky${on ? ' on' : ''}`} aria-hidden="true" />;
}
