import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const checkout = path.resolve(import.meta.dirname, '..');
const skillDir = path.join(checkout, 'skills', 'omac');
const limits = { description: 1024, index: 1200, page: 1800 };
const run = promisify(execFile);
const helpCommands = ['report', 'inbox post', 'check', 'dashboard', 'shot'];

function readSkill(dir) {
  const text = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return { description: '', body: text };
  const line = match[1].split('\n').find(entry => entry.startsWith('description:')) ?? '';
  const raw = line.slice('description:'.length).trim();
  return { description: raw.startsWith('"') ? JSON.parse(raw) : raw, body: match[2] };
}

function codeSnippets(text) {
  const snippets = [];
  const withoutBlocks = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, block) => { snippets.push(...block.split('\n')); return ''; });
  for (const [, span] of withoutBlocks.matchAll(/`([^`\n]+)`/g)) snippets.push(span);
  return snippets;
}

export function citations(text) {
  const commands = [];
  const bare = [];
  for (const snippet of codeSnippets(text)) {
    if (/^--[a-z]/.test(snippet.trim())) { bare.push(snippet.trim().match(/^--[a-z][a-z-]*/)[0]); continue; }
    for (const [, rest] of snippet.matchAll(/(?:^|[\s$(])omac\s+(.*)/g)) {
      const tokens = rest.split(/\s+/);
      const words = [];
      for (const token of tokens) { if (!/^[a-z][a-z-]*$/.test(token)) break; words.push(token); }
      const flags = [...rest.matchAll(/(?:^|\s)(--[a-z][a-z-]*)/g)].map(found => found[1]);
      if (words.length && flags.length) commands.push({ words, flags });
    }
  }
  return { commands, bare };
}

const flagDocumented = (help, flag) => help.split('\n')
  .some(line => !/^\s*Deprecated/.test(line) && new RegExp(`(^|[^a-z-])${flag}([^a-z-]|$)`).test(line));

export async function skillProblems(dir, helpOf) {
  const problems = [];
  const { description, body } = readSkill(dir);
  const files = fs.readdirSync(dir).filter(name => name.endsWith('.md') && name !== 'SKILL.md').sort();
  const indexed = [...new Set([...body.matchAll(/^\|[^\n]*\|\s*`?([\w-]+\.md)`?\s*\|\s*$/gm)].map(found => found[1]))].sort();
  for (const page of indexed) if (!files.includes(page)) problems.push(`the index names ${page}, which does not exist`);
  for (const page of files) if (!indexed.includes(page)) problems.push(`${page} is not in the index`);
  const described = [...description.matchAll(/\b([\w-]+\.md)\b/g)].map(found => found[1]);
  if (!described.length) problems.push('the description names no page');
  for (const page of described) if (!files.includes(page)) problems.push(`the description names ${page}, which does not exist`);
  for (const page of files) if (!described.includes(page)) problems.push(`the description never says when to read ${page}`);
  if (description.length > limits.description) problems.push(`the description is ${description.length} characters (at most ${limits.description})`);
  if (/worktree|~\/\.omac/i.test(description)) problems.push('the description triggers on the place (a worktree), not the topic');
  if (Buffer.byteLength(body) > limits.index) problems.push(`the index is ${Buffer.byteLength(body)} bytes (at most ${limits.index})`);
  for (const page of files) {
    const text = fs.readFileSync(path.join(dir, page), 'utf8');
    if (Buffer.byteLength(text) > limits.page) problems.push(`${page} is ${Buffer.byteLength(text)} bytes (at most ${limits.page})`);
    if (!/^Source: \S/m.test(text.split('\n').slice(0, 5).join('\n'))) problems.push(`${page} does not name its source at the top`);
  }
  for (const name of ['SKILL.md', ...files]) {
    const { commands, bare } = citations(fs.readFileSync(path.join(dir, name), 'utf8'));
    const helps = await Promise.all(commands.map(({ words }) => helpCommands.includes(words.join(' ')) ? helpOf(words) : ''));
    commands.forEach(({ words, flags }, at) => {
      if (!helpCommands.includes(words.join(' '))) { problems.push(`${name}: omac ${words.join(' ')} is not in helpCommands (a command whose --help prints its flags and does nothing else)`); return; }
      for (const flag of flags) if (flag !== '--help' && !flagDocumented(helps[at], flag)) problems.push(`${name}: omac ${words.join(' ')} has no ${flag} in its --help`);
    });
    for (const flag of bare) if (!helps.some(help => flagDocumented(help, flag))) problems.push(`${name}: ${flag} is in no --help of the commands it cites`);
  }
  return problems;
}

function omacHelp(root) {
  const home = path.join(root, 'home');
  const omacHome = path.join(root, 'omac');
  const stubs = path.join(root, 'stubs');
  for (const folder of [home, omacHome, stubs]) fs.mkdirSync(folder);
  for (const entry of fs.readdirSync(checkout)) {
    if (['config.sh', 'projects', 'agents.env', 'node_modules'].includes(entry)) continue;
    fs.symlinkSync(path.join(checkout, entry), path.join(omacHome, entry));
  }
  for (const tool of ['npm', 'pnpm', 'npx', 'tmux', 'gh', 'docker', 'curl', 'claude', 'open', 'xdg-open', 'osascript', 'tailscale']) {
    fs.writeFileSync(path.join(stubs, tool), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  }
  const env = { PATH: `${stubs}:${process.env.PATH}`, HOME: home, OMAC_HOME: omacHome, TMPDIR: root, LANG: 'C' };
  const cache = new Map();
  return words => {
    const key = words.join(' ');
    if (!cache.has(key)) {
      cache.set(key, run('bash', [path.join(checkout, 'bin', 'omac'), ...words, '--help'], { cwd: checkout, env, timeout: 20_000 })
        .then(({ stdout, stderr }) => stdout + stderr, error => `${error.stdout ?? ''}${error.stderr ?? ''}`));
    }
    return cache.get(key);
  };
}

test('the omac skill: index, pages, sizes, and every flag it cites in its command\'s --help', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-skills-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(await skillProblems(skillDir, omacHelp(root)), []);
});

test('an orphan page, a missing page, a deprecated or unknown flag and a place trigger are each found', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-skill-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: x\ndescription: "In a worktree, when asking, read ask.md. When stopping, read gone.md."\n---\n\n| Topic | Page |\n| --- | --- |\n| Asking | ask.md |\n| Gone | gone.md |\n');
  fs.writeFileSync(path.join(dir, 'ask.md'), '# Ask\n\nSource: lib/x.sh\n\n`omac report --status blocked --nope x`, then `--tests`.\n\n```sh\nomac inbox post --title t\n```\n');
  fs.writeFileSync(path.join(dir, 'orphan.md'), '# Orphan\n\nSource: lib/x.sh\n');
  const helps = { report: '  --status S\nDeprecated, still accepted: --tests CMD', 'inbox post': 'usage: omac inbox post --title TITLE' };
  assert.deepEqual(await skillProblems(dir, async words => helps[words.join(' ')] ?? ''), [
    'the index names gone.md, which does not exist',
    'orphan.md is not in the index',
    'the description names gone.md, which does not exist',
    'the description never says when to read orphan.md',
    'the description triggers on the place (a worktree), not the topic',
    'ask.md: omac report has no --nope in its --help',
    'ask.md: --tests is in no --help of the commands it cites',
  ]);
});
