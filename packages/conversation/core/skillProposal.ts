// omac — a skill proposed to the user (#2062, the kind skill): what they ask again and again, written down once with what
// they said of it each time, so that a short sentence is enough the next time. Accepted, it is
// ROOT/.claude/skills/<name>/SKILL.md, read by the project's companion, whose folder ROOT is; an agent that works in another
// checkout does not see it. A skill of that name, the project's or the Claude account's (which wins over the project's), is
// never written over: refused while the card waits, so that the user changes the name, and again as it runs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parse, stringify } from 'yaml';
import { folderWritten } from '@omac/base/folderGit.ts';
import { projectSetting } from '@omac/base/projects.ts';
import { Refused, registerProposalKind, type Fields } from './agentProposals.ts';

const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const BODY_MAX = 8000;
const HEADER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export type Skill = { name: string; description: string };

const projectSkills = (root: string) => path.join(root, '.claude', 'skills');

function accountSkills(db: DatabaseSync | undefined, root: string): string {
  const own = db ? projectSetting(db, root, 'PROJECT_CLAUDE_CONFIG_DIR').replace(/^~(?=\/|$)/, os.homedir()) : '';
  return path.join(own || process.env.OMAC_CLAUDE_DEFAULT_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'skills');
}

// A skill's folder name: lower case letters, digits and dashes, whatever was written (« Résumé du pipeline » → resume-du-pipeline).
export const skillName = (text: string): string =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, NAME_MAX).replace(/^-+|-+$/g, '');

function skillsIn(folder: string): Skill[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(folder).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const header = parse(HEADER.exec(fs.readFileSync(path.join(folder, name, 'SKILL.md'), 'utf8'))?.[1] ?? '') as { description?: unknown } | null;
      return [{ name, description: String(header?.description ?? '') }];
    } catch {
      return [];
    }
  });
}

// The skills the companion of ROOT already has: the project's, then its Claude account's.
export function installedSkills(db: DatabaseSync, root: string): Skill[] {
  const found = new Map<string, Skill>();
  for (const skill of [...skillsIn(projectSkills(root)), ...skillsIn(accountSkills(db, root))]) if (!found.has(skill.name)) found.set(skill.name, skill);
  return [...found.values()];
}

const present = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
const taken = (name: string) => `name: a skill ${name} already exists, choose another name`;

export const skillFile = (fields: Fields): string => `---\n${stringify({ name: fields.name, description: fields.description }, { lineWidth: 0 })}---\n\n${fields.body.trim()}\n`;

const fileOf = (root: string, name: string) => path.join(projectSkills(root), name, 'SKILL.md');

registerProposalKind('skill', {
  title: 'skill',
  key: 'proposal.kind.skill',
  retry: true,
  checkAgain: true,
  quiet: true,
  fields: {
    name: { label: 'name', key: 'proposal.field.skill.name', editable: true, required: true },
    description: { label: 'when it is used', key: 'proposal.field.skill.description', editable: true, required: true },
    body: { label: 'text', key: 'proposal.field.skill.body', editable: true, multiline: true, required: true },
    request: { label: 'request', key: 'proposal.field.skill.request' },
  },
  check: (fields, { root, db }) => {
    const name = skillName(fields.name);
    const description = fields.description.replace(/\s+/g, ' ').trim();
    const body = fields.body.replace(HEADER, '').trim();
    if (!name) throw new Refused('name: letters or digits');
    if (!body) throw new Refused('skill needs body');
    if (description.length > DESCRIPTION_MAX) throw new Refused(`description: ${DESCRIPTION_MAX} characters at most`);
    if (body.length > BODY_MAX) throw new Refused(`body: ${BODY_MAX} characters at most`);
    if (present(path.join(projectSkills(root), name)) || present(path.join(accountSkills(db, root), name))) throw new Refused(taken(name));
    return { ...fields, name, description, body };
  },
  interrupted: async (fields, { root }) => {
    try {
      if (fs.readFileSync(fileOf(root, fields.name), 'utf8') === skillFile(fields)) return { how: 'done', result: created(fields.name) };
    } catch {}
    return { how: 'again' };
  },
  run: async (fields, { root }) => {
    if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) return { ok: false, result: `no folder ${root}` };
    const file = fileOf(root, fields.name);
    fs.mkdirSync(projectSkills(root), { recursive: true });
    try {
      fs.mkdirSync(path.dirname(file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, result: taken(fields.name) };
      throw error;
    }
    try {
      fs.writeFileSync(file, skillFile(fields), { flag: 'wx' });
    } catch (error) {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
      throw error;
    }
    void folderWritten(root, `Add the skill ${fields.name}`, [path.relative(root, path.dirname(file))]);
    return { ok: true, result: created(fields.name) };
  },
});

function created(name: string): string {
  return `skill ${name} created: .claude/skills/${name}/SKILL.md`;
}
