import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { applyShare, changePermission, checkAccounts, linkAccount, planShare, readPermissions, validateRule } from './claudeShared.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const json = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

function setup() {
  const home = tempDir('claude-shared-');
  const main = path.join(home, '.claude');
  const perso = path.join(home, '.claude-perso');
  const shared = path.join(home, '.claude-shared');
  write(path.join(main, 'settings.json'), JSON.stringify({ theme: 'dark', model: 'opus', permissions: { allow: ['Bash(ls)', 'Read'], deny: ['Bash(rm *)'] } }));
  write(path.join(perso, 'settings.json'), JSON.stringify({ theme: 'light', permissions: { allow: ['Read', 'mcp__airtable__list'] } }));
  write(path.join(main, 'CLAUDE.md'), 'be nice\n');
  write(path.join(main, 'skills', 'deck', 'SKILL.md'), 'deck');
  write(path.join(main, 'skills', 'both', 'SKILL.md'), 'same');
  write(path.join(perso, 'skills', 'both', 'SKILL.md'), 'same');
  write(path.join(main, 'skills', 'clash', 'SKILL.md'), 'main version');
  write(path.join(perso, 'skills', 'clash', 'SKILL.md'), 'perso version');
  write(path.join(perso, 'skills', 'synced', 'org_user', 'SKILL.md'), 'claude.ai');
  for (const dir of [main, perso]) {
    write(path.join(dir, '.credentials.json'), `{"token":"${path.basename(dir)}"}`);
    write(path.join(dir, '.claude.json'), '{"mcpServers":{"airtable":{}}}');
    write(path.join(dir, 'projects', 'p', 'a.jsonl'), 'conversation');
  }
  return { home, main, perso, shared, input: { shared, defaultDir: main, accounts: [perso], date: 'D' } };
}

const snapshot = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const name of fs.readdirSync(current).sort()) {
      const item = path.join(current, name);
      const stat = fs.lstatSync(item);
      out.push(`${item}${stat.isSymbolicLink() ? ` -> ${fs.readlinkSync(item)}` : stat.isFile() ? `:${fs.readFileSync(item, 'utf8')}` : ''}`);
      if (stat.isDirectory()) walk(item);
    }
  };
  walk(dir);
  return out;
};

test('the migration merges the accounts into the shared folder, backs up and links, and leaves the sign-ins and conversations alone', () => {
  const { home, main, perso, shared, input } = setup();
  const kept = [main, perso].flatMap((dir) => ['.credentials.json', '.claude.json', 'projects'].map((name) => path.join(dir, name))).flatMap((item) => snapshot(path.dirname(item)).filter((line) => line.startsWith(item)));
  const plan = applyShare(input);
  const settings = json(path.join(shared, 'settings.json'));
  assert.deepEqual(settings.permissions.allow, ['Bash(ls)', 'Read', 'mcp__airtable__list']);
  assert.deepEqual(settings.permissions.deny, ['Bash(rm *)']);
  assert.equal(settings.theme, 'dark');
  assert.ok(plan.conflicts.some((line) => line.includes('settings.json theme') && line.includes('light')));
  assert.ok(plan.conflicts.some((line) => line.includes('skills/clash')));
  assert.ok(plan.notes.some((line) => line.includes('MCP servers')));
  for (const dir of [main, perso]) {
    assert.equal(fs.readlinkSync(path.join(dir, 'settings.json')), path.join(shared, 'settings.json'));
    assert.equal(fs.readlinkSync(path.join(dir, 'skills', 'deck')), path.join(shared, 'skills', 'deck'));
    assert.equal(fs.readlinkSync(path.join(dir, 'skills', 'both')), path.join(shared, 'skills', 'both'));
  }
  assert.equal(fs.readlinkSync(path.join(perso, 'CLAUDE.md')), path.join(shared, 'CLAUDE.md'));
  assert.equal(fs.readFileSync(path.join(perso, 'skills', 'deck', 'SKILL.md'), 'utf8'), 'deck');
  assert.equal(fs.lstatSync(path.join(perso, 'skills', 'clash')).isDirectory(), true);
  assert.equal(fs.lstatSync(path.join(perso, 'skills', 'synced')).isDirectory(), true);
  assert.equal(fs.existsSync(path.join(shared, 'skills', 'synced')), false);
  assert.equal(json(`${path.join(main, 'settings.json')}.bak-D`).theme, 'dark');
  assert.equal(json(`${path.join(perso, 'settings.json')}.bak-D`).theme, 'light');
  assert.equal(fs.readFileSync(path.join(main, 'skills.bak-D', 'deck', 'SKILL.md'), 'utf8'), 'deck');
  assert.equal(fs.readdirSync(path.join(main, 'skills')).some((name) => name.includes('.bak-')), false);
  const after = [main, perso].flatMap((dir) => ['.credentials.json', '.claude.json', 'projects'].map((name) => path.join(dir, name))).flatMap((item) => snapshot(path.dirname(item)).filter((line) => line.startsWith(item)));
  assert.deepEqual(after, kept);
  assert.equal(home.length > 0, true);
});

test('a dry run writes nothing and a second migration changes nothing', () => {
  const { home, input, shared } = setup();
  const before = snapshot(home);
  const plan = planShare(input);
  assert.ok(plan.actions.length > 5);
  assert.deepEqual(snapshot(home), before);
  assert.equal(fs.existsSync(shared), false);
  applyShare(input);
  const done = snapshot(home);
  const again = applyShare(input);
  assert.deepEqual(again.actions, []);
  assert.deepEqual(snapshot(home), done);
  assert.deepEqual(checkAccounts(shared, [input.defaultDir, ...input.accounts]).map((finding) => `${path.basename(finding.account)} ${finding.item}`), ['.claude-perso skills/clash']);
});

test('a folder already linked by hand is recognised, an own file or a broken link is reported', () => {
  const { main, perso, shared, input } = setup();
  applyShare(input);
  fs.rmSync(path.join(perso, 'settings.json'));
  write(path.join(perso, 'settings.json'), '{}');
  fs.rmSync(path.join(main, 'skills', 'deck'));
  fs.symlinkSync(path.join(main, 'nowhere'), path.join(main, 'skills', 'deck'));
  const found = checkAccounts(shared, [main, perso]);
  assert.deepEqual(found.map((finding) => `${path.basename(finding.account)} ${finding.item} ${finding.reason}`).sort(), ['.claude skills/deck broken link', '.claude-perso settings.json own file', '.claude-perso skills/clash own file']);
});

test('a new account gets the links when the shared folder exists, nothing otherwise', () => {
  const { home, shared, input } = setup();
  const fresh = path.join(home, '.claude-pro');
  fs.mkdirSync(fresh);
  assert.deepEqual(linkAccount(shared, fresh), []);
  assert.deepEqual(fs.readdirSync(fresh), []);
  applyShare(input);
  const linked = linkAccount(shared, fresh);
  assert.ok(linked.length >= 4);
  assert.equal(fs.readlinkSync(path.join(fresh, 'settings.json')), path.join(shared, 'settings.json'));
  assert.equal(fs.readlinkSync(path.join(fresh, 'skills', 'deck')), path.join(shared, 'skills', 'deck'));
  assert.deepEqual(linkAccount(shared, fresh), []);
  assert.equal(fs.existsSync(path.join(fresh, '.credentials.json')), false);
});

test('permissions are added and removed in the shared file, keeping its other keys and the accounts links', () => {
  const { main, perso, shared, input } = setup();
  assert.equal(readPermissions(shared).exists, false);
  assert.throws(() => changePermission(shared, 'add', 'allow', 'Read'), /does not exist/);
  applyShare(input);
  const added = changePermission(shared, 'add', 'allow', 'mcp__airtable__create_records');
  assert.deepEqual(added.allow, ['Bash(ls)', 'Read', 'mcp__airtable__list', 'mcp__airtable__create_records']);
  assert.deepEqual(changePermission(shared, 'add', 'allow', 'Read').allow, added.allow);
  const removed = changePermission(shared, 'remove', 'allow', 'Bash(ls)');
  assert.deepEqual(removed.allow, ['Read', 'mcp__airtable__list', 'mcp__airtable__create_records']);
  assert.deepEqual(changePermission(shared, 'add', 'deny', 'WebFetch(domain:example.com)').deny, ['Bash(rm *)', 'WebFetch(domain:example.com)']);
  assert.equal(json(path.join(shared, 'settings.json')).theme, 'dark');
  assert.equal(json(path.join(shared, 'settings.json')).model, 'opus');
  for (const dir of [main, perso]) {
    assert.equal(fs.readlinkSync(path.join(dir, 'settings.json')), path.join(shared, 'settings.json'));
    assert.deepEqual(json(path.join(dir, 'settings.json')).permissions.allow, removed.allow);
  }
  assert.deepEqual(fs.readdirSync(shared).filter((name) => name.includes('.tmp-')), []);
});

test('an invalid rule is refused with its reason', () => {
  assert.equal(validateRule(' Bash(npm test) '), 'Bash(npm test)');
  assert.equal(validateRule('mcp__airtable'), 'mcp__airtable');
  assert.equal(validateRule('mcp__claude_ai_Airtable__list_bases'), 'mcp__claude_ai_Airtable__list_bases');
  assert.equal(validateRule('Read'), 'Read');
  for (const bad of ['', 'bash', 'Bash(', 'Bash()', 'mcp__', 'Read\nWrite', 'two words']) assert.throws(() => validateRule(bad), /rule/);
  const { shared, input } = setup();
  applyShare(input);
  assert.throws(() => changePermission(shared, 'add', 'ask', 'Read'), /allow or deny/);
});

test('digest ends on a folder with a link back to one of its parents (a plugin cache on a Mac)', async () => {
  const { digest } = await import('./claudeShared.ts');
  const home = tempDir('claude-digest-');
  try {
    write(path.join(home, 'plugins', 'a', 'file.txt'), 'x');
    fs.symlinkSync(path.join(home, 'plugins'), path.join(home, 'plugins', 'a', 'loop'));
    assert.match(digest(path.join(home, 'plugins')), /^[0-9a-f]{64}$/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
