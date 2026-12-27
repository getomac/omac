// omac — QA calibration (#811): what the user did with each QA verdict (qa_outcomes), the verdicts the user overruled
// handed back to the QA prompt as examples, and how often the QA and the user agree.
//
//   node packages/code/core/calibration.ts STATE_DIR outcome PATH OUTCOME BY [NOTE]   the last verdict of PATH, its first decision kept
//   node packages/code/core/calibration.ts STATE_DIR examples ROOT COUNT              the prompt's calibration block, nothing without one
//   node packages/code/core/calibration.ts STATE_DIR stats ROOT [DAYS]                the agreement as JSON

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';

export type Outcome = 'approved' | 'sent_back' | 'merged';
export type By = 'user' | 'loop';
export type Agreement = 'agreed' | 'overruled_pass' | 'overruled_back' | 'resolved' | 'uncounted';

const OUTCOMES: Outcome[] = ['approved', 'sent_back', 'merged'];
const NOTE_MAX = 400;

// A verdict and what the user did with it. A decision of the loop's own counts for nothing; an unclear or ignored
// verdict the user settled is a lesson, never a disagreement.
export function agreementOf(route: string, outcome: Outcome, by: By): Agreement {
  if (by !== 'user') return 'uncounted';
  if (route === 'pass') return outcome === 'sent_back' ? 'overruled_pass' : 'agreed';
  if (route === 'back') return outcome === 'sent_back' ? 'agreed' : 'overruled_back';
  return 'resolved';
}

export function recordOutcome(db: DatabaseSync, worktree: string, outcome: Outcome, by: By, note: string, at: number): boolean {
  const last = db.prepare('SELECT id FROM qa_verdicts WHERE path = ? ORDER BY ts DESC, id DESC LIMIT 1').get(worktree) as { id: number } | undefined;
  if (!last) return false;
  const result = db.prepare('INSERT OR IGNORE INTO qa_outcomes (verdict_id, outcome, by, note, ts) VALUES (?, ?, ?, ?, ?)')
    .run(last.id, outcome, by, note.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX), at);
  return result.changes > 0;
}

type Judged = { number: number; route: string; verdict: string; outcome: Outcome; by: By; note: string; ts: number };

const judged = (db: DatabaseSync, root: string, since: number) =>
  db.prepare(`SELECT v.number, v.route, v.verdict, o.outcome, o.by, o.note, o.ts FROM qa_outcomes o JOIN qa_verdicts v ON v.id = o.verdict_id
    WHERE v.root = ? AND o.ts >= ? ORDER BY o.ts DESC, o.verdict_id DESC`).all(root, since) as Judged[];

const parsed = (text: string): { summary?: string; criteria?: { criterion: string; status: string; proof: string }[] } => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

// The COUNT latest verdicts of ROOT's project the user overruled, as the QA prompt's examples.
export function calibrationExamples(db: DatabaseSync, root: string, count: number): string {
  if (count <= 0) return '';
  const overruled = judged(db, root, 0).filter((row) => ['overruled_pass', 'overruled_back'].includes(agreementOf(row.route, row.outcome, row.by))).slice(0, count);
  if (!overruled.length) return '';
  const lines = overruled.map((row) => {
    const verdict = parsed(row.verdict);
    const looked = (verdict.criteria ?? []).map((one) => `${one.criterion} (${one.status})`).join('; ') || verdict.summary || '-';
    const said = row.route === 'pass' ? 'fixed' : 'not fixed';
    const did = row.outcome === 'sent_back' ? 'sent it back to its agent' : row.outcome === 'approved' ? 'approved it' : 'merged it';
    return `- #${row.number}: you said ${said} on ${looked}. The user ${did}${row.note ? `: "${row.note}"` : '.'}`;
  });
  return ['Your past verdicts the user overruled on this project, latest first. Do not repeat these mistakes:', ...lines].join('\n');
}

export type Stats = { days: number; agreed: number; overruled_pass: number; overruled_back: number; resolved: number; rate: number | null;
  overruled: { number: number; route: string; outcome: Outcome; note: string; ts: number }[] };

export function qaStats(db: DatabaseSync, root: string, now: number, days = 30): Stats {
  const stats: Stats = { days, agreed: 0, overruled_pass: 0, overruled_back: 0, resolved: 0, rate: null, overruled: [] };
  for (const row of judged(db, root, now - days * 86400)) {
    const agreement = agreementOf(row.route, row.outcome, row.by);
    if (agreement === 'uncounted') continue;
    stats[agreement] += 1;
    if (agreement === 'overruled_pass' || agreement === 'overruled_back') stats.overruled.push({ number: row.number, route: row.route, outcome: row.outcome, note: row.note, ts: row.ts });
  }
  const decided = stats.agreed + stats.overruled_pass + stats.overruled_back;
  stats.rate = decided ? stats.agreed / decided : null;
  return stats;
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, target, ...rest] = process.argv.slice(2);
  const usage = () => {
    console.error('usage: calibration.ts STATE_DIR outcome PATH OUTCOME BY [NOTE] | examples ROOT COUNT | stats ROOT [DAYS]');
    process.exitCode = 2;
  };
  if (!stateDir || !target) usage();
  else {
    const db = openDatabase(path.join(stateDir, 'omac.db'));
    try {
      if (action === 'outcome') {
        const [outcome, by, note = ''] = rest;
        if (!OUTCOMES.includes(outcome as Outcome) || (by !== 'user' && by !== 'loop')) usage();
        else recordOutcome(db, fs.existsSync(target) ? fs.realpathSync(target) : target, outcome as Outcome, by, note, Date.now() / 1000);
      } else if (action === 'examples') {
        const text = calibrationExamples(db, target, Number(rest[0] ?? 3) || 0);
        if (text) console.log(text);
      } else if (action === 'stats') {
        console.log(JSON.stringify(qaStats(db, target, Date.now() / 1000, Number(rest[0] ?? 30) || 30)));
      } else usage();
    } finally {
      db.close();
    }
  }
}
