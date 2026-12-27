// omac — a demo artifact (#1642): what an agent shows live in its chat, a few named variants side by side and the axes
// it declares itself (`density: compact | wide`, `theme: dark | light`…). The cockpit draws the controls from this
// declaration, nothing in it is fixed. A variant is a self-contained page (`html`) or a path on the task's own front
// (`url`, the real component, `/demo#Button`), never another host. Checked here before artifacts.ts keeps it.

export type DemoAxis = { name: string; options: string[] };
export type DemoVariant = { name: string; description: string; html?: string; url?: string };
export type Demo = { axes: DemoAxis[]; variants: DemoVariant[] };

export class DemoRefused extends Error {}

const MAX_DESCRIPTION = 240;
const MAX_VARIANTS = 12;
const MAX_AXES = 6;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 8;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function uniqueNames(names: string[], what: string) {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) throw new DemoRefused(`${what} "${name}" is given twice`);
    seen.add(name);
  }
}

function axisOf(value: unknown): DemoAxis {
  if (!isObject(value) || !text(value.name)) throw new DemoRefused('an axis needs a name');
  const options = Array.isArray(value.options) ? value.options.map(text).filter(Boolean) : [];
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) throw new DemoRefused(`the axis "${text(value.name)}" needs 2 to 8 options`);
  uniqueNames(options, `the option of "${text(value.name)}"`);
  return { name: text(value.name), options };
}

function variantOf(value: unknown): DemoVariant {
  if (!isObject(value)) throw new DemoRefused('a variant is an object');
  const name = text(value.name);
  const description = text(value.description);
  if (description.length > MAX_DESCRIPTION) throw new DemoRefused(`the description of "${name}" is over ${MAX_DESCRIPTION} characters`);
  const html = typeof value.html === 'string' && value.html.trim() ? value.html : undefined;
  const url = text(value.url) || undefined;
  if ((html === undefined) === (url === undefined)) throw new DemoRefused(`the variant "${name}" needs an html or a url, one of them`);
  if (url !== undefined && !/^\/(?!\/)/.test(url)) throw new DemoRefused(`the url of "${name}" is a path on the task's front (/demo#Button), not ${url}`);
  return { name, description, ...(html !== undefined ? { html } : { url }) };
}

// The demo a JSON declaration describes: { axes?, variants } or { axes?, html } for a page alone.
export function parseDemo(json: string): Demo {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new DemoRefused('a demo is a JSON declaration: { axes, variants }');
  }
  if (!isObject(value)) throw new DemoRefused('a demo is a JSON object: { axes, variants }');
  const axes = Array.isArray(value.axes) ? value.axes.slice(0, MAX_AXES).map(axisOf) : [];
  uniqueNames(axes.map((axis) => axis.name), 'the axis');
  const given = Array.isArray(value.variants) ? value.variants : typeof value.html === 'string' ? [{ name: '', html: value.html }] : [];
  if (given.length === 0) throw new DemoRefused('a demo needs at least one variant (variants, or an html alone)');
  if (given.length > MAX_VARIANTS) throw new DemoRefused(`a demo shows ${MAX_VARIANTS} variants at most`);
  const variants = given.map(variantOf);
  uniqueNames(variants.map((variant) => variant.name), 'the variant');
  return { axes, variants };
}
