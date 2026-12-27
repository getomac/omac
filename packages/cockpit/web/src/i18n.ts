type Params = Record<string, string | number>;
type Catalog = { lang: string; text: Record<string, string> };

const KEPT = 'omac.i18n';
let catalog: Catalog = { lang: 'en', text: {} };
const listeners = new Set<() => void>();

const fill = (text: string, params?: Params) =>
  params ? text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole)) : text;

export function t(key: string, params?: Params): string {
  return fill(catalog.text[key] ?? key, params);
}

// A key the server gives (a proposal's kind, its sentence, #1513): its text, else FALLBACK when the catalogue lacks it.
export function tGiven(key: string | undefined, fallback: string, params?: Params): string {
  return key && key in catalog.text ? fill(catalog.text[key], params) : fallback;
}

export function tn(key: string, count: number, params?: Params): string {
  const form = new Intl.PluralRules(catalog.lang).select(count) === 'one' ? 'one' : 'other';
  return t(`${key}.${form}`, { n: count, ...params });
}

export const language = () => catalog.lang;

export function onCatalog(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function use(next: Catalog) {
  catalog = next;
  const page = (globalThis as { document?: { documentElement: { lang: string } } }).document;
  if (page) page.documentElement.lang = next.lang;
  listeners.forEach((listener) => listener());
}

// The catalog given outright: the Core's, for a text it builds from the page's own words (the settings map, #1898).
export const setCatalog = (next: Catalog) => use(next);

export async function loadCatalog() {
  try {
    const response = await fetch('/i18n.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const next = (await response.json()) as Catalog;
    use(next);
    try {
      localStorage.setItem(KEPT, JSON.stringify(next));
    } catch {}
  } catch {
    try {
      const kept = localStorage.getItem(KEPT);
      if (kept) use(JSON.parse(kept) as Catalog);
    } catch {}
  }
}

export function followLanguage(lang: string | undefined) {
  if (lang && lang !== catalog.lang) void loadCatalog();
}
