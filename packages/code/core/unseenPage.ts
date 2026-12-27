// omac — a task that changed the interface and whose page nobody could see (#2059): one line on its merge card, with why.
// It informs, it never holds a merge. Said only when all three are known: a page, a component or a style changed; no
// capture was kept; and the front answered nothing good at the task's last omac check, or never did while its machine's
// environment is known not to start. What is not known (the files of a task, a check never made) says nothing.

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { tableRows } from '@omac/base/store.ts';
import { pageOf } from '@omac/conversation/activity.ts';
import { proofName, remoteCheck } from '@omac/workers/relay.ts';
import { HERE, leases } from '@omac/workers/workers.ts';
import { proofRow, proofSentence, provedState, resultOf } from './envProof.ts';

type Text = Record<string, string>;

const INTERFACE = /\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|html?|twig|hbs|ejs|liquid|blade\.php)$/i;
const APART = /(^|\/)(docs?|tests?|__tests__|fixtures|node_modules|dist|build)\/|\.(test|spec|stories)\.[^/]+$/i;

export const changesInterface = (files: string[]): boolean => files.some((file) => !APART.test(file) && (INTERFACE.test(file) || pageOf(file) !== null));

// The front in a report of omac check: up, down with the error it answers (http) or not at all; null when it says nothing of one.
export function frontSeen(check: string): { up: boolean; http?: string } | null {
  const lines = check.split('\n').filter((line) => /^(OK|KO) +front(-\S+)? /.test(line));
  if (!lines.length) return null;
  const down = lines.find((line) => line.startsWith('KO'));
  if (!down) return { up: true };
  const http = /→ (5[0-9][0-9])\b/.exec(down)?.[1];
  return { up: false, ...(http ? { http } : {}) };
}

export type Seen = { files: string[]; shots: string[]; check: string; why: string };
// Why the page was not seen, '' when it was or when nothing sure can be said. WHY: what is known to be missing on the
// machine (the last proof of its environment, a failure), '' when it starts.
export function unseenWhy({ files, shots, check, why }: Seen, text: Text): string {
  if (!changesInterface(files)) return '';
  const front = frontSeen(check);
  if (front?.up || (!front && !why)) return '';
  // omac captures what a front that errors shows (front-N.png): that is no page seen.
  if (shots.some((name) => !front?.http || !/^front-\d+\.png$/.test(name))) return '';
  if (why) return why;
  return front?.http ? (text['unseen.http'] ?? 'its front answers an error {http}.').replaceAll('{http}', front.http) : text['unseen.silent'] ?? 'its front never answered.';
}

const read = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return '';
  }
};
const shotsIn = (folder: string) => {
  try {
    return fs.readdirSync(folder).filter((name) => /\.(png|jpe?g|webp)$/i.test(name));
  } catch {
    return [];
  }
};

// The line of the task at PATH of ROOT, on this machine or on a worker (its files, check and captures relayed here).
export function unseenPage(db: DatabaseSync, state: string, root: string, taskPath: string, text: Text, now: number): string {
  const held = leases(db).find((one) => one.path === taskPath && one.worker !== HERE);
  const machine = held?.worker ?? HERE;
  const files = (held ? held.git.files : tableRows(db, 'task-facts').find((one) => one.path === taskPath)?.files) ?? '';
  const row = proofRow(db, root, machine);
  const why = row && provedState(row, now) === 'repair' ? proofSentence(resultOf(row), machine, text).why : '';
  return unseenWhy({
    files: files.split(',').filter((file) => file && file !== '-'),
    shots: shotsIn(path.join(state, 'proof', proofName(taskPath))),
    check: read(held ? remoteCheck(state, held.worker, taskPath) : path.join(state, 'check', `${taskPath.replace(/[^A-Za-z0-9]/g, '_')}.txt`)),
    why,
  }, text);
}
