import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setCatalog } from '@omac/cockpit/web/i18n.ts';
import { OUTSIDE_PAGES, rowId, settingsCatalog, settingsPlace } from '@omac/cockpit/web/settingsCatalog.ts';
import { PROJECT_PLACEHOLDER, cockpitBase, entryText, searchMap, settingsMap } from './settingsMap.ts';

const BASE = 'https://omac.example.ts.net';
const I18N = path.resolve(import.meta.dirname, '../../../i18n');

function useLanguage(lang: string) {
  const text: Record<string, string> = {};
  for (const name of ['en', lang]) {
    for (const line of fs.readFileSync(path.join(I18N, `${name}.tsv`), 'utf-8').split('\n')) {
      const at = line.indexOf('\t');
      if (at > 0 && !line.startsWith('#')) text[line.slice(0, at)] = line.slice(at + 1);
    }
  }
  setCatalog({ lang, text });
}

// The address a settings link opens: its item=omac:… read as the page reads it.
const placeOf = (link: string) => settingsPlace(new URL(link).searchParams.get('item')!.replace(/^omac:/, ''));

test('every row of the catalog is in the map, with a link that opens that very row', () => {
  useLanguage('fr');
  const map = settingsMap(BASE);
  for (const group of settingsCatalog()) {
    for (const section of group.sections) {
      for (const row of section.rows) {
        const entry = map.find((one) => one.path.join('|') === ['Réglages', group.title, section.title, row.label].join('|'));
        assert.ok(entry, `${group.id} › ${section.id} › ${rowId(row)} is missing`);
        assert.ok(entry.link.startsWith(`${BASE}/settings?item=omac:`), entry.link);
        assert.deepEqual(placeOf(entry.link), { group: group.id, section: section.id, row: rowId(row) });
        assert.equal(entry.key, row.key ?? '');
      }
      const own = map.find((one) => one.path.join('|') === ['Réglages', group.title, section.title].join('|'));
      assert.deepEqual(own && placeOf(own.link), { group: group.id, section: section.id, row: '' });
    }
  }
  for (const page of OUTSIDE_PAGES) assert.ok(map.some((one) => one.link === `${BASE}/settings?item=omac:${page}`), page);
});

test('a search finds the setting asked, by its words, without accents nor case', () => {
  useLanguage('fr');
  const map = settingsMap(BASE);
  const first = (query: string) => searchMap(map, query)[0];
  assert.equal(first('Phonon').link, `${BASE}/settings?item=omac:toi-ecoute-listen-phonon`);
  assert.equal(first('computer use').link, `${BASE}/settings?item=omac:agents-computer-use`);
  assert.ok(searchMap(map, 'voix').some((one) => one.link.endsWith('toi-ecoute-listen-voice')));
  assert.equal(first('omac_claude_coder_model').key, 'OMAC_CLAUDE_CODER_MODEL');
  assert.deepEqual(searchMap(map, 'zzzz'), []);
  assert.ok(searchMap(map, 'modele').length <= 12);
});

test("a project's section links to its page, says it stops there, and names the agent's project", () => {
  useLanguage('fr');
  const workflow = searchMap(settingsMap(BASE, 'La Boutique Éphémère'), 'workflow').find((one) => one.path[0] === 'Projets')!;
  assert.equal(workflow.link, `${BASE}/agents?item=home:La%20Boutique%20%C3%89ph%C3%A9m%C3%A8re&tab=workflow`);
  assert.match(entryText(workflow), /section/);
  assert.ok(settingsMap(BASE).some((one) => one.link.includes(`home:${PROJECT_PLACEHOLDER}&`)));
});

test("the link's base is the cockpit's announced address, never its token", () => {
  assert.equal(cockpitBase('https://omac.example.ts.net/#token=secret\n'), BASE);
  assert.match(cockpitBase(''), /^http:\/\/127\.0\.0\.1:\d+$/);
});
