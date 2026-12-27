// The design system's demos (ds/DesignSystem.tsx) draw the real components on sample data: what they would do to a task never happens.
let demoClicks = 0;

export function demoClick() {
  demoClicks += 1;
  setTimeout(() => { demoClicks -= 1; });
}

const fromDemoStage = () => {
  const target = typeof window === 'undefined' ? null : window.event?.target;
  return !!target && typeof Element !== 'undefined' && target instanceof Element && !!target.closest('.ds-stage');
};

export const inDemo = () => demoClicks > 0 || fromDemoStage();

export const designSystemShown = () => !!document.querySelector('.ds-stage');

// The demos' sample tasks live under this root, which no checkout has: the cockpit never asks the server about it.
export const DEMO_ROOT = '/omac-demo/';
export const aboutDemo = (text: string) => text.includes(DEMO_ROOT) || text.includes(encodeURIComponent(DEMO_ROOT));
