// A live demo in the chat (#1642): the variants and the free axes an agent declared (packages/conversation/core/demo.ts
// checks them when it is written), the choice sent back by Keep this one, and the frame each variant is drawn in.
import { guardedPage } from './pageView.ts';

export type DemoAxis = { name: string; options: string[] };
export type DemoVariant = { name: string; description: string; html?: string; url?: string };
export type Demo = { axes: DemoAxis[]; variants: DemoVariant[] };
export type DemoChoice = Record<string, string>;
export type DemoLook = { variables: Record<string, string>; dark: boolean };
export type DemoFrame =
  | { kind: 'page'; srcDoc: string; sandbox: string }
  | { kind: 'url'; src: string; sandbox: string }
  | { kind: 'no-front' }
  | { kind: 'refused' };

// What a version holds: a demo's declaration, or a plain page shown as a demo of one variant.
export function demoOf(kind: string, text: string): Demo {
  if (kind !== 'demo') return { axes: [], variants: [{ name: '', description: '', html: text }] };
  const value = JSON.parse(text) as Partial<Demo>;
  if (!Array.isArray(value.variants) || value.variants.length === 0) throw new Error('a demo without variants');
  return { axes: Array.isArray(value.axes) ? value.axes : [], variants: value.variants };
}

export const firstChoice = (demo: Demo): DemoChoice => Object.fromEntries(demo.axes.map((axis) => [axis.name, axis.options[0]]));

// The answer Keep this one sends: the variant, then the option picked on each axis, in the order they were declared.
export function keptChoice(demo: Demo, variant: number, chosen: DemoChoice): string {
  const picked = demo.axes.map((axis) => (axis.options.includes(chosen[axis.name]) ? chosen[axis.name] : axis.options[0]));
  return [demo.variants[variant]?.name ?? '', ...picked].filter(Boolean).join(' · ');
}

export const axisAttribute = (name: string) =>
  `data-${name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'axis'}`;

// An option named dark or light, on any axis, sets the page's colour scheme; else the cockpit's.
export function schemeOf(chosen: DemoChoice, dark: boolean): boolean {
  const said = Object.values(chosen).map((option) => option.toLowerCase()).find((option) => option === 'dark' || option === 'light');
  return said ? said === 'dark' : dark;
}

const scriptSafe = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

const PAGE_SANDBOX = 'allow-scripts';
const FRONT_SANDBOX = 'allow-scripts allow-same-origin allow-forms';

// A page runs in its own opaque origin (no allow-same-origin) under pageView.ts's policy, the choice set on its <html>
// before it runs. A url is a path on the task's running front, framed there only: never the cockpit's origin.
export function demoFrame(variant: DemoVariant, { look, chosen, front, cockpitOrigin }: { look: DemoLook; chosen: DemoChoice; front: string; cockpitOrigin: string }): DemoFrame {
  if (variant.html !== undefined) {
    const dark = schemeOf(chosen, look.dark);
    const attributes = Object.fromEntries(Object.entries(chosen).map(([axis, option]) => [axisAttribute(axis), option]));
    const choice = `<script>(function(){var a=${scriptSafe(attributes)};for(var k in a)document.documentElement.setAttribute(k,a[k]);window.omacDemo=${scriptSafe({ variant: variant.name, axes: chosen })};})()</script>`;
    const page = guardedPage(variant.html, look.variables, dark);
    const at = page.indexOf('</style>') + '</style>'.length;
    return { kind: 'page', srcDoc: page.slice(0, at) + choice + page.slice(at), sandbox: PAGE_SANDBOX };
  }
  const path = variant.url ?? '';
  if (!/^\/(?!\/)/.test(path)) return { kind: 'refused' };
  if (!front) return { kind: 'no-front' };
  let url: URL;
  try {
    url = new URL(path, front);
  } catch {
    return { kind: 'refused' };
  }
  if (url.origin === new URL(cockpitOrigin).origin || !/^https?:$/.test(url.protocol)) return { kind: 'refused' };
  for (const [axis, option] of Object.entries(chosen)) url.searchParams.set(axis, option);
  return { kind: 'url', src: url.href, sandbox: FRONT_SANDBOX };
}
