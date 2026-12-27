// omac — the choices an agent made without the user (omac report --decided): an agent decides what is reversible itself
// (skills/omac/ask.md) and names each choice; the morning recap tells them in one inbox message, at OMAC_MORNING_RECAP (HH:MM,
// the machine's time; empty: never), the choices made before that hour and not told yet. The scheduler's `morning` pass runs
// morningPass. The only writer of agent_choices.
//
//   node packages/conversation/core/choices.ts STATE_DIR add JSON_FILE   records the choice the file describes ({root, path, number, text})

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { postMessage } from './inbox.ts';

export const MAX_CHARS = 500;
// The recap is posted from its hour for WINDOW_HOURS at most: a server down at that hour does not post it in the afternoon.
const WINDOW_HOURS = 3;

export class Refused extends Error {}

export type NewChoice = { root: string; path?: string; number?: number | null; text: string };
export type Choice = { id: number; root: string; path: string; number: number | null; text: string; at: number };
export type RecapTexts = { title: (count: number) => string };

export function recordChoice(db: DatabaseSync, choice: NewChoice, at: number): number {
  const text = String(choice.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Refused('--decided: an empty choice');
  if (text.length > MAX_CHARS) throw new Refused(`--decided: ${MAX_CHARS} characters at most`);
  if (!choice.root) throw new Refused('--decided: no project');
  return Number(db.prepare('INSERT INTO agent_choices (root, path, number, text, at) VALUES (?, ?, ?, ?, ?)')
    .run(choice.root, choice.path ?? '', choice.number ?? null, text, at).lastInsertRowid);
}

/** OMAC_MORNING_RECAP as config.sh sets it last (a comment is not a setting): HH:MM; unset: 07:00; empty or invalid: ''. */
export function recapSetting(config: string): string {
  let value = '07:00';
  for (const line of config.split('\n')) {
    const match = /^\s*(?:export\s+)?OMAC_MORNING_RECAP=["']?([^"'#\s]*)["']?\s*(?:#.*)?$/.exec(line);
    if (match) value = match[1];
  }
  const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  return time ? `${time[1].padStart(2, '0')}:${time[2]}` : '';
}

/** When the recap of NOW opened (epoch seconds): today's AT when NOW is within its window, else null. */
export function recapOpened(now: Date, at: string): number | null {
  if (!at) return null;
  const [hours, minutes] = at.split(':').map(Number);
  const opens = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes);
  const since = now.getTime() - opens.getTime();
  return since >= 0 && since < WINDOW_HOURS * 3_600_000 ? opens.getTime() / 1000 : null;
}

const taskName = (choice: Choice) => {
  const name = path.basename(choice.path || choice.root);
  return choice.number ? `#${choice.number} (${name})` : name;
};

/** The recap's body: the choices grouped by task, the tasks in the order of their first choice. */
export function recapBody(choices: Choice[]): string {
  const tasks = new Map<string, string[]>();
  for (const choice of choices) tasks.set(taskName(choice), [...(tasks.get(taskName(choice)) ?? []), choice.text]);
  return [...tasks].map(([task, texts]) => `**${task}**\n${texts.map((text) => `- ${text}`).join('\n')}`).join('\n\n');
}

/** The morning pass: within the recap's window, the choices made before it opened and not told yet, in one inbox message
 * per project, then marked told. Returns how many messages it posted. */
export function morningPass(options: { db: DatabaseSync; config: string; now: Date; texts: RecapTexts }): number {
  const { db, now, texts } = options;
  const opened = recapOpened(now, recapSetting(options.config));
  if (opened === null) return 0;
  const choices = db.prepare('SELECT id, root, path, number, text, at FROM agent_choices WHERE recapped_at IS NULL AND at < ? ORDER BY at, id').all(opened) as Choice[];
  const roots = new Map<string, Choice[]>();
  for (const choice of choices) roots.set(choice.root, [...(roots.get(choice.root) ?? []), choice]);
  const seconds = now.getTime() / 1000;
  const told = db.prepare('UPDATE agent_choices SET recapped_at = ? WHERE id = ?');
  for (const [root, list] of roots) {
    postMessage(db, { authorKind: 'omac', root, title: texts.title(list.length), body: recapBody(list) }, seconds);
    for (const choice of list) told.run(seconds, choice.id);
  }
  return roots.size;
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, file] = process.argv.slice(2);
  if (!stateDir || action !== 'add' || !file) {
    process.stderr.write('usage: node packages/conversation/core/choices.ts STATE_DIR add JSON_FILE\n');
    process.exit(2);
  }
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    recordChoice(db, JSON.parse(fs.readFileSync(file, 'utf8')), Date.now() / 1000);
  } catch (error) {
    process.stdout.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  } finally {
    db.close();
  }
}
