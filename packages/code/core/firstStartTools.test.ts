// omac — tests: Linear, Jira and Notion in the guided first start (firstStartTools.ts, #2102): connected when Claude says so
// only, and given to her assistant alone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { declaredProjects, saveProject } from '@omac/base/projectSettings.ts';
import { tempDir } from '@omac/base/tempdir.ts';
import type { Connector, Use } from '../web/src/firstStartPath.ts';

const dir = tempDir('omac-first-tools-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = dir;
process.env.OMAC_SERVE_BIN = path.join(dir, 'omac');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(dir, 'serve.token');
const { checkTools, parseTools } = await import('./firstStartTools.ts');

const ALL = ['linear', 'jira', 'notion'] as const satisfies Connector[];

test('a tool is connected when Claude says so, under either name of Jira; what it did not say is not known', () => {
  const said = parseTools('Linear\tabsent\tLinear\nAtlassian\tconnected\tAtlassian Rovo\nJira\tabsent\t\nNotion\tunknown\tNotion\n', [...ALL]);
  assert.deepEqual(said, { states: { linear: 'absent', jira: 'connected', notion: 'unknown' }, names: ['Atlassian Rovo'] });
  for (const out of ['', 'Linear\nNotion\tyes', 'Linear\tconnected\t\n']) assert.ok(!Object.values(parseTools(out, [...ALL]).states).includes('connected'), out);
});

const assistant = (name: string, connectors = '{}') => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const root = path.join(dir, name);
  fs.mkdirSync(root);
  saveProject(db, { label: name, root, settings: { PROJECT_BOT_METIER: 'chef-de-projet', PROJECT_METIER_CONNECTORS: connectors } });
  return { db, root, connectors: () => JSON.parse(declaredProjects(db)[0].settings!.PROJECT_METIER_CONNECTORS) };
};
const everything = async () => 'Linear\tconnected\tLinear\nAtlassian\tconnected\tAtlassian Rovo\nJira\tabsent\t\nNotion\tconnected\tNotion';

test('those connected go to her assistant, once, beside what it had; Claude silent changes nothing', async () => {
  const { db, root, connectors } = assistant('mon-assistant', '{"chef-de-projet":{"add":["Figma"],"remove":["Notion"]}}');
  const check = (ask: () => Promise<string | null>) => checkTools(db, root, 'chef-de-projet', ['projects'], ask);
  assert.deepEqual(await check(async () => null), { tools: { notion: 'unknown', jira: 'unknown' }, given: false });
  assert.equal((await check(everything)).given, true);
  assert.equal((await check(everything)).given, false);
  assert.deepEqual(connectors(), { 'chef-de-projet': { add: ['Figma', 'Atlassian_Rovo'], remove: ['Notion'] } });
});

test('a tool her step does not offer is neither asked for nor given, whatever Claude has', async () => {
  const cases: [Use[], string[], string[]][] = [
    [['code'], ['Linear', 'Atlassian', 'Jira'], ['Linear', 'Atlassian_Rovo']],
    [['code', 'projects'], ['Linear', 'Atlassian', 'Jira'], ['Linear', 'Atlassian_Rovo']],
    [['projects'], ['Notion', 'Atlassian', 'Jira'], ['Notion', 'Atlassian_Rovo']],
  ];
  for (const [uses, names, added] of cases) {
    const { db, root, connectors } = assistant(uses.join('-'));
    let asked: string[] = [];
    await checkTools(db, root, 'chef-de-projet', uses, async (_root, given) => {
      asked = given;
      return everything();
    });
    assert.deepEqual([asked, connectors()['chef-de-projet'].add], [names, added], uses.join('+'));
  }
});
