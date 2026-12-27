import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { manifestOf, planAlign, sameOrigin, statusOf, type PlanInput } from './claudePool.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const link = (target: string, at: string) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at);
};
const PLUGINS = { version: 2, plugins: { 'frontend-design@official': [{ scope: 'user', version: '1' }], 'local-only@mine': [{ scope: 'project' }] } };
const MARKETS = { official: { source: { source: 'github', repo: 'anthropics/claude-plugins-official' } } };

// The Core of the issue: a plugin, a folder skill, a hub of skills (a git clone) and omac's skill, in the default account
// and in the shared folder.
function core() {
  const home = tempDir('claude-pool-core-');
  const claudeDir = path.join(home, '.claude');
  const sharedDir = path.join(home, '.claude-shared');
  const hub = path.join(home, '.local', 'share', 'acme-skill-hub');
  const omacSkill = path.join(home, 'omac', 'skills', 'omac');
  write(path.join(claudeDir, 'plugins', 'installed_plugins.json'), JSON.stringify(PLUGINS));
  write(path.join(claudeDir, 'plugins', 'known_marketplaces.json'), JSON.stringify(MARKETS));
  write(path.join(claudeDir, 'skills', 'impeccable', 'SKILL.md'), 'impeccable');
  write(path.join(claudeDir, 'skills', 'impeccable', 'ref', 'a.md'), 'a');
  write(path.join(hub, 'audit-tracking', 'SKILL.md'), 'audit');
  write(path.join(omacSkill, 'SKILL.md'), 'omac');
  link(path.join(hub, 'audit-tracking'), path.join(sharedDir, 'skills', 'audit-tracking'));
  link(omacSkill, path.join(sharedDir, 'skills', 'omac'));
  link(path.join(sharedDir, 'skills', 'omac'), path.join(claudeDir, 'skills', 'omac'));
  write(path.join(claudeDir, 'skills', 'synced', 'x', 'SKILL.md'), 'claude.ai');
  const manifest = manifestOf({ claudeDir, sharedDir, omacSkill, gitSkills: [{ name: 'audit-tracking', root: hub, url: 'https://github.com/Acme-Agency/acme-skill-hub.git', commit: 'c1' }] });
  return { manifest, impeccable: path.join(claudeDir, 'skills', 'impeccable') };
}

test('the manifest is what the Core holds: its user plugins and their marketplace, a folder, a hub of skills, omac', () => {
  const { manifest } = core();
  assert.deepEqual(manifest.plugins, [{ id: 'frontend-design@official', marketplace: 'official' }]);
  assert.deepEqual(manifest.marketplaces, { official: 'anthropics/claude-plugins-official' });
  assert.deepEqual(manifest.repos, [{ name: 'acme-skill-hub', url: 'https://github.com/Acme-Agency/acme-skill-hub.git', commit: 'c1', skills: [{ name: 'audit-tracking', sub: 'audit-tracking' }] }]);
  assert.deepEqual(manifest.folders.map((folder) => folder.name), ['impeccable']);
  assert.deepEqual(manifest.omac, ['omac']);
});

// A worker's accounts, in a fresh home; `shape` lays what it already has.
function worker(shape: (paths: { home: string; account: string; repoRoot: string; folderRoot: string; omacSkill: string; sharedDir: string }) => Partial<PlanInput> | void) {
  const { manifest } = core();
  const home = tempDir('claude-pool-worker-');
  const paths = { home, account: path.join(home, '.claude'), repoRoot: path.join(home, '.local', 'share'), folderRoot: path.join(home, 'state', 'pool-skills'), omacSkill: path.join(home, 'omac', 'skills', 'omac'), sharedDir: path.join(home, '.claude-shared') };
  write(path.join(paths.omacSkill, 'SKILL.md'), 'omac');
  fs.mkdirSync(paths.account, { recursive: true });
  const extra = shape(paths) ?? {};
  const input: PlanInput = { manifest, accounts: [paths.account], sharedDir: paths.sharedDir, repoRoot: paths.repoRoot, folderRoot: paths.folderRoot, omacSkill: paths.omacSkill, repos: [{ name: 'acme-skill-hub', present: false }], ...extra };
  return { input, plan: planAlign(input), paths };
}

const ops = (plan: ReturnType<typeof planAlign>) => plan.actions.map((action) => `${action.op} ${action.item}`);

// The same worker once aligned: what a run of the empty case's plan would have laid.
function aligned(paths: { account: string; repoRoot: string; folderRoot: string; omacSkill: string }, impeccable: string) {
  write(path.join(paths.account, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'frontend-design@official': [{ scope: 'user' }] } }));
  write(path.join(paths.account, 'plugins', 'known_marketplaces.json'), JSON.stringify(MARKETS));
  fs.cpSync(impeccable, path.join(paths.folderRoot, 'impeccable'), { recursive: true });
  write(path.join(paths.repoRoot, 'acme-skill-hub', 'audit-tracking', 'SKILL.md'), 'audit');
  link(path.join(paths.repoRoot, 'acme-skill-hub', 'audit-tracking'), path.join(paths.account, 'skills', 'audit-tracking'));
  link(path.join(paths.folderRoot, 'impeccable'), path.join(paths.account, 'skills', 'impeccable'));
  link(paths.omacSkill, path.join(paths.account, 'skills', 'omac'));
}

const CASES: { name: string; shape: Parameters<typeof worker>[0]; ops: string[]; kept?: string[]; failed?: string[] }[] = [
  {
    name: 'an empty worker gets the marketplace, the plugin, the hub cloned, the folder and every link',
    shape: () => undefined,
    ops: ['repo-clone repo acme-skill-hub', 'folder-fetch skill impeccable', 'marketplace-add marketplace official', 'plugin-install plugin frontend-design@official', 'link skill audit-tracking', 'link skill impeccable', 'link skill omac'],
  },
  {
    name: 'a worker already aligned has nothing to do',
    shape: (paths) => {
      aligned(paths, core().impeccable);
      return { repos: [{ name: 'acme-skill-hub', present: true, url: 'git@github.com:Acme-Agency/acme-skill-hub.git', commit: 'c1' }] };
    },
    ops: [],
  },
  {
    name: 'a hub behind the Core is pulled, nothing else',
    shape: (paths) => {
      aligned(paths, core().impeccable);
      return { repos: [{ name: 'acme-skill-hub', present: true, url: 'https://github.com/acme-agency/acme-skill-hub', commit: 'old' }] };
    },
    ops: ['repo-pull repo acme-skill-hub'],
  },
  {
    name: 'a skill laid by hand under the same name is kept and said, never replaced',
    shape: (paths) => {
      write(path.join(paths.account, 'skills', 'impeccable', 'SKILL.md'), 'mine');
      return undefined;
    },
    ops: ['repo-clone repo acme-skill-hub', 'folder-fetch skill impeccable', 'marketplace-add marketplace official', 'plugin-install plugin frontend-design@official', 'link skill audit-tracking', 'link skill omac'],
    kept: ['skill impeccable'],
  },
  {
    name: 'a clone of another repository where the hub goes fails with the reason, its skills are not linked',
    shape: () => ({ repos: [{ name: 'acme-skill-hub', present: true, url: 'https://github.com/someone/else', commit: 'x' }] }),
    ops: ['folder-fetch skill impeccable', 'marketplace-add marketplace official', 'plugin-install plugin frontend-design@official', 'link skill impeccable', 'link skill omac'],
    failed: ['repo acme-skill-hub'],
  },
  {
    name: 'a machine that shares its accounts gets the links in the shared folder, each account linked to it',
    shape: (paths) => {
      fs.mkdirSync(paths.sharedDir, { recursive: true });
      return undefined;
    },
    ops: ['repo-clone repo acme-skill-hub', 'folder-fetch skill impeccable', 'marketplace-add marketplace official', 'plugin-install plugin frontend-design@official', 'link skill audit-tracking', 'link skill audit-tracking', 'link skill impeccable', 'link skill impeccable', 'link skill omac', 'link skill omac'],
  },
];

for (const each of CASES) {
  test(`the plan: ${each.name}`, () => {
    const { plan } = worker(each.shape);
    assert.deepEqual(ops(plan), each.ops);
    assert.deepEqual(plan.kept.map((entry) => entry.item), each.kept ?? []);
    assert.deepEqual(plan.failed.map((entry) => entry.item), each.failed ?? []);
  });
}

test('the shared links point the account at the shared folder', () => {
  const { plan, paths } = worker((p) => {
    fs.mkdirSync(p.sharedDir, { recursive: true });
  });
  const omac = plan.actions.filter((action) => action.op === 'link' && action.item === 'skill omac');
  assert.deepEqual(omac.map((action) => action.op === 'link' && [action.path, action.target]), [
    [path.join(paths.sharedDir, 'skills', 'omac'), paths.omacSkill],
    [path.join(paths.account, 'skills', 'omac'), path.join(paths.sharedDir, 'skills', 'omac')],
  ]);
});

test('the status: a failed plugin says why, the others are laid, a link whose clone failed is missing', () => {
  const { plan } = worker(() => undefined);
  const results = plan.actions.map((action, i) =>
    action.op === 'plugin-install' ? { i, ok: false, reason: 'marketplace unreachable' } : action.item === 'skill audit-tracking' ? { i, ok: false, reason: 'skipped' } : { i, ok: true });
  const status = statusOf(plan, results, 100);
  assert.equal(status.state, 'failed');
  assert.deepEqual(status.failed, [{ item: 'plugin frontend-design@official', reason: 'marketplace unreachable' }]);
  assert.deepEqual(status.missing, ['skill audit-tracking']);
  assert.equal(statusOf({ actions: [], kept: [], failed: [] }, []).state, 'ok');
});

test('one repository under its https, ssh and scp origins', () => {
  assert.equal(sameOrigin('https://github.com/A/b.git'), sameOrigin('git@github.com:a/b'));
  assert.equal(sameOrigin('ssh://git@github.com/a/b.git'), 'github.com/a/b');
  assert.notEqual(sameOrigin('https://github.com/a/b'), sameOrigin('https://github.com/a/c'));
});
