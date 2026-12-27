// omac — the map of the Settings (#1898): every place a setting lives, with its path in the user's language, its one-line
// help, its config.sh key and the link that opens it in the cockpit, so that an agent guiding the user to a setting gives
// that link rather than a path from memory. Built each time from the page's own catalog (settingsCatalog.ts: its groups,
// sections and rows), the pages out of the groups (OUTSIDE_PAGES) and the sections of a project's page (projectSections.ts):
// nothing is copied, nothing goes stale. A row's link opens it, scrolled to and lit (settingsPlace); a project's section
// has no rows to name, its link stops at the section, and the entry says so. `omac settings map [SEARCH]` and the MCP
// tool settings_map (mcpTools.ts) print it.

import fs from 'node:fs';
import { setCatalog, t } from '@omac/cockpit/web/i18n.ts';
import { OUTSIDE_PAGES, folded, rowId, settingsAddress, settingsCatalog } from '@omac/cockpit/web/settingsCatalog.ts';
import { projectSections } from '../web/src/projectSections.ts';

export type MapEntry = {
  path: string[];
  help: string;
  link: string;
  key: string;
  // The text of the entry itself (its label, help, words, key) and of where it lives (its section's), for the search.
  own: string;
  around: string;
  // Said when the link stops short of the setting (a project's section).
  stops: string;
};

const PATH_SEPARATOR = ' › ';
export const MAP_SEARCH_LIMIT = 12;
const DEFAULT_PORT = '7685';
// Where the link of a project's section names the project when the agent has none.
export const PROJECT_PLACEHOLDER = 'PROJECT';

const OUTSIDE_TITLES: Record<string, () => string> = { routines: () => t('settings.tab.routines'), watches: () => t('settings.tab.watches'), prompts: () => t('rg.prompts') };
const OUTSIDE_NOTES: Record<string, () => string> = { routines: () => t('rg.page.routines'), watches: () => t('rg.page.watches'), prompts: () => t('rg.page.prompts') };

const PROJECT_TITLES: Record<string, () => string> = {
  project: () => t('project.tab.project'), environment: () => t('project.tab.environment'), workflow: () => t('project.tab.workflow'), qa: () => t('project.tab.qa'),
  recaps: () => t('project.tab.recaps'), share: () => t('project.tab.share'), lessons: () => t('project.tab.lessons'),
};

const words = (...parts: (string | undefined)[]) => folded(parts.filter(Boolean).join(' '));

// The map in the language of the catalog in force (t), its links on BASE, a project's sections named for PROJECT.
export function settingsMap(base: string, project = ''): MapEntry[] {
  const settings = t('rg.title');
  const link = (address: string) => `${base}/settings?item=omac:${address}`;
  const entries: MapEntry[] = [];
  for (const group of settingsCatalog()) {
    for (const section of group.sections) {
      const place = [settings, group.title, section.title];
      const around = words(group.title, section.title, section.note, section.words);
      entries.push({ path: place, help: section.note ?? '', link: link(settingsAddress(group.id, section.id)), key: '', own: words(section.title, section.note), around, stops: '' });
      for (const row of section.rows) {
        const id = rowId(row);
        entries.push({
          path: [...place, row.label], help: row.hint ?? '', link: link(settingsAddress(group.id, section.id, id)), key: row.key ?? '',
          own: words(row.label, row.hint, row.words, row.key, id), around, stops: '',
        });
      }
    }
  }
  for (const page of OUTSIDE_PAGES) {
    const title = OUTSIDE_TITLES[page]?.() ?? page;
    entries.push({ path: [settings, title], help: OUTSIDE_NOTES[page]?.() ?? '', link: link(page), key: '', own: words(title, page), around: '', stops: '' });
  }
  const label = project || PROJECT_PLACEHOLDER;
  for (const section of projectSections(false)) {
    const title = PROJECT_TITLES[section]?.() ?? section;
    entries.push({
      path: [t('side.projects'), label, title], help: '', link: `${base}/agents?item=home:${encodeURIComponent(label)}&tab=${section}`, key: '',
      own: words(title, section), around: words(t('side.projects')), stops: t('settings_map.section_only'),
    });
  }
  return entries;
}

// The entries QUERY finds, those found by their own text before those found by where they live; all of them when empty.
export function searchMap(entries: MapEntry[], query: string, limit = MAP_SEARCH_LIMIT): MapEntry[] {
  const wanted = folded(query.trim());
  if (!wanted) return entries;
  const own = entries.filter((entry) => entry.own.includes(wanted));
  const around = entries.filter((entry) => !own.includes(entry) && entry.around.includes(wanted));
  return [...own, ...around].slice(0, limit);
}

// An entry in two lines: its path and its help, then its link, its key and what the link stops at.
export const entryText = (entry: MapEntry) =>
  `${entry.path.join(PATH_SEPARATOR)}${entry.help ? ` — ${entry.help}` : ''}\n  ${entry.link}${entry.key ? `  [${entry.key}]` : ''}${entry.stops ? `  (${entry.stops})` : ''}`;

// The cockpit's address as it announces itself (serve.url's ANNOUNCED), without its token, else the local one.
export function cockpitBase(announced: string): string {
  const base = announced.split('#')[0].trim().replace(/\/+$/, '');
  return /^https?:\/\//.test(base) ? base : `http://127.0.0.1:${process.env.OMAC_SERVE_PORT || DEFAULT_PORT}`;
}

// What `omac settings map` and settings_map answer: the entries QUERY finds, in the user's language. The Core's state is
// imported here, so that the map itself needs none (its test).
export async function settingsMapText(query: string, project = ''): Promise<string> {
  const { catalog, readText, statePath } = await import('@omac/base/state.ts');
  setCatalog(await catalog());
  const found = searchMap(settingsMap(cockpitBase(readText(statePath('serve.url')) ?? ''), project), query);
  if (!found.length) return t('settings_map.none', { query });
  return found.map(entryText).join('\n');
}

const runAsCommand = () => {
  try {
    return import.meta.filename === fs.realpathSync(process.argv[1] ?? '');
  } catch {
    return false;
  }
};

if (runAsCommand()) process.stdout.write(`${await settingsMapText(process.argv.slice(2).join(' '))}\n`);
