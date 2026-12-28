// omac — the texts of i18n/<lang>.tsv and the language they are read in, for the Core and its commands alike: nothing here
// reads the configuration nor the state (state.ts does, and says the language it resolved: speak). A command started by
// the bash is told it in OMAC_SPOKEN_LANG (core_node, packages/base/lib/core.sh).

import fs from 'node:fs';
import path from 'node:path';

export type Words = Record<string, string>;

export const I18N = path.resolve(import.meta.dirname, '../../../i18n');

let resolved = '';
export function speak(lang: string): void {
  resolved = lang;
}
// The language omac speaks, as last resolved: English when nobody said.
export function spokenLang(): string {
  const lang = resolved || process.env.OMAC_SPOKEN_LANG || '';
  return /^[a-z]{2}$/.test(lang) ? lang : 'en';
}

export function languages(): string[] {
  try {
    return fs.readdirSync(I18N).filter((name) => /^[a-z]{2}\.tsv$/.test(name)).map((name) => name.slice(0, -4)).sort();
  } catch {
    return ['en'];
  }
}

// i18n/<lang>.tsv (KEY<TAB>TEXT, \n a new line), read again when it changed.
const CATALOGS = new Map<string, { stamp: string; text: Words }>();

export function readCatalog(name: string): Words {
  const file = path.join(I18N, name + '.tsv');
  let stamp: string;
  try {
    const stat = fs.statSync(file, { bigint: true });
    stamp = `${stat.mtimeNs}:${stat.size}`;
  } catch {
    return {};
  }
  const cached = CATALOGS.get(name);
  if (cached && cached.stamp === stamp) return cached.text;
  const text: Words = {};
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    if (!line || line.startsWith('#') || !line.includes('\t')) continue;
    const at = line.indexOf('\t');
    text[line.slice(0, at)] = line.slice(at + 1).replaceAll('\\n', '\n');
  }
  CATALOGS.set(name, { stamp, text });
  return text;
}

// The words of a language over en.tsv, the reference.
export const wordsIn = (lang: string): Words => (lang === 'en' ? { ...readCatalog('en') } : { ...readCatalog('en'), ...readCatalog(lang) });
