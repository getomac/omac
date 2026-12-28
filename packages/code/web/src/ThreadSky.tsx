import { useEffect, useRef } from 'react';
import { BEHIND_WORDS, type Dot, paintDots, skyDots } from '@omac/cockpit/web/constellation.ts';

// Behind a thread while its agent works: a faint grid of dots, a few brightening now and then, crosses coming and going,
// the sky of « New task » (Constellation.tsx) but fainter, without its agents. Painted on a canvas from the theme's tokens;
// it fades in and out with ON, stops painting when off or under prefers-reduced-motion. Decorative only.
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
      dots = skyDots(width, height, BEHIND_WORDS);
    };
    const paint = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      paintDots(ctx, dots, now / 1000, ink, accent);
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
