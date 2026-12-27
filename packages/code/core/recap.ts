// omac — the recap of a task the autopilot merged (#960): what was merged and where, the agent's report, the tests, the
// QA verdict criterion by criterion, the screenshots and how often the task was sent back. Written from the artifacts
// the task already has, by no agent: what is missing is null, shown as « not reported », never filled in. Kept in
// omac.db (recaps) with its screenshots copied to STATE_DIR/recaps/, because the worktree's proof folder goes with the
// clean up.
//
// The loop's pass writes the recap of a merge and marks its comment posted (writeRecap, markPosted: packages/code/core/loopPass.ts).
//
//   node packages/code/core/recap.ts STATE_DIR keep ROOT NUMBER PROJECT PATH PROOF_DIR BRANCH OUTCOME KIND FILE
//     the task is about to be cleaned (#1027): its recap is kept or completed, with its transcript copied; never prints
//   node packages/code/core/recap.ts STATE_DIR purge DAYS    the recaps seen more than DAYS days ago are removed
//   node packages/code/core/recap.ts STATE_DIR list [ROOT]   the recaps as TSV (omac state done)

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { TranscriptReader, plansFallback, type Message } from '@omac/conversation/transcript.ts';

export type Criterion = { criterion: string; status: string; proof: string };
export type Recap = {
  pr: string | null;
  base: string | null;
  branch: string | null;
  commit: string | null;
  summary: string | null;
  tests: { command: string | null; ok: boolean | null } | null;
  qa: { route: string; summary: string | null; criteria: Criterion[] } | null;
  sentBack: { review: number; qa: number; ci: number };
  shots: string[];
  outcome?: Outcome;
  issue?: { number: number; title: string; url: string } | null;
  prUrl?: string | null;
  // When GitHub merged the PR, epoch seconds: a clean up may come days after (#2046).
  mergedAt?: number | null;
  startedAt?: number | null;
  seconds?: number | null;
  usage?: Usage | null;
  transcript?: { kind: string } | null;
};

export type Outcome = 'merged' | 'closed' | 'discarded' | 'cleaned';
export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number | null };

export type Artifacts = {
  report: unknown;
  qa: { route: string; verdict: string } | null;
  pr: string;
  base: string;
  branch: string;
  commit: string;
  fixes: string;
  notified: string;
  shots: string[];
};

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' && value.trim() !== '-' ? value.trim() : null);
const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

function criteriaOf(verdict: Record<string, unknown> | null): Criterion[] {
  if (!Array.isArray(verdict?.criteria)) return [];
  return verdict.criteria.flatMap((one) => {
    const entry = object(one);
    const criterion = text(entry?.criterion);
    return criterion ? [{ criterion, status: text(entry?.status) ?? 'unknown', proof: text(entry?.proof) ?? '' }] : [];
  });
}

// What omac writes as the report's summary when the agent said nothing (proof_deliver_prepare, packages/code/lib/proof.sh): not the
// agent's words, so not reported.
const DELIVERED_PLACEHOLDER = 'Work delivered';
const reported = (summary: string | null) => (summary === DELIVERED_PLACEHOLDER ? null : summary);

export function buildRecap(artifacts: Artifacts): Recap {
  const report = object(artifacts.report);
  const tests = object(report?.tests);
  let verdict: Record<string, unknown> | null = null;
  try {
    verdict = object(JSON.parse(artifacts.qa?.verdict ?? 'null'));
  } catch {}
  const notes = artifacts.notified.split(',');
  return {
    pr: text(artifacts.pr),
    base: text(artifacts.base),
    branch: text(artifacts.branch),
    commit: text(artifacts.commit),
    summary: reported(text(report?.summary)),
    tests: tests ? { command: text(tests.command), ok: typeof tests.ok === 'boolean' ? tests.ok : null } : null,
    qa: artifacts.qa ? { route: artifacts.qa.route, summary: text(verdict?.summary), criteria: criteriaOf(verdict) } : null,
    sentBack: {
      review: notes.filter((note) => note.startsWith('review-back-')).length,
      qa: notes.includes('qa-back') ? 1 : 0,
      ci: Math.min(Number(artifacts.fixes) || 0, 2),
    },
    shots: artifacts.shots,
  };
}

const NOT_REPORTED = 'not reported';

export function recapMarkdown(number: number, recap: Recap): string {
  const lines = [`## Autopilot recap — #${number}`, ''];
  lines.push(`- **Merged**: ${recap.pr ? `#${recap.pr}` : NOT_REPORTED} into \`${recap.base ?? NOT_REPORTED}\` (branch \`${recap.branch ?? NOT_REPORTED}\`, commit ${recap.commit ? `\`${recap.commit}\`` : NOT_REPORTED})`);
  lines.push(`- **Report**: ${recap.summary ?? NOT_REPORTED}`);
  const tests = recap.tests;
  lines.push(`- **Tests**: ${tests ? `${tests.command ? `\`${tests.command}\` ` : ''}${tests.ok === true ? 'passed' : tests.ok === false ? 'failed' : 'result ' + NOT_REPORTED}` : NOT_REPORTED}`);
  const sent = recap.sentBack;
  lines.push(`- **Sent back**: review ${sent.review}, QA ${sent.qa}, CI ${sent.ci}`);
  lines.push(`- **Screenshots**: ${recap.shots.length ? recap.shots.length : 'none'}`);
  lines.push('', `**QA verdict**: ${recap.qa ? recap.qa.route + (recap.qa.summary ? ` — ${recap.qa.summary}` : '') : NOT_REPORTED}`);
  for (const one of recap.qa?.criteria ?? []) lines.push(`- ${one.status === 'ok' ? '✅' : one.status === 'ko' ? '❌' : '❔'} ${one.criterion}${one.proof ? ` — ${one.proof}` : ''}`);
  return lines.join('\n') + '\n';
}

const SHOT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.png$/;

export const recapFolder = (stateDir: string, root: string, number: number) => path.join(stateDir, 'recaps', `${root.replace(/^\/+/, '').replaceAll('/', '-').replaceAll(':', '-')}-${number}`);

function copyShots(proofDir: string, target: string): string[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(proofDir).filter((name) => SHOT.test(name)).sort();
  } catch {}
  const kept: string[] = [];
  for (const name of names) {
    const from = path.join(proofDir, name);
    if (fs.lstatSync(from).isSymbolicLink() || !fs.statSync(from).isFile()) continue;
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(from, path.join(target, name));
    kept.push(name);
  }
  return kept;
}

// A screenshot of a recap, by its name: only a PNG copied there for a recap that exists, never a link.
export function recapShot(db: DatabaseSync, stateDir: string, root: string, number: number, name: string): Buffer | null {
  if (!SHOT.test(name) || !listRecaps(db, root).some((row) => row.number === number && row.recap.shots.includes(name))) return null;
  try {
    const base = fs.realpathSync(recapFolder(stateDir, root, number));
    const file = path.join(base, name);
    if (fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).isFile() || path.dirname(fs.realpathSync(file)) !== base) return null;
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export const transcriptFile = (stateDir: string, root: string, number: number) => path.join(recapFolder(stateDir, root, number), 'transcript.jsonl');

// What a transcript says of the task (Claude Code's lines): when it began and what its assistant calls consumed,
// each call (message id) counted once. Nothing it does not say: no usage read, so null.
export function transcriptFigures(file: string): { startedAt: number | null; usage: Usage | null } {
  let startedAt: number | null = null;
  const calls = new Map<string, Record<string, any>>();
  let lines: string[] = [];
  try {
    lines = fs.readFileSync(file, 'utf8').split('\n');
  } catch {}
  for (const line of lines) {
    let entry: Record<string, any> | null = null;
    try {
      entry = object(JSON.parse(line));
    } catch {}
    if (!entry) continue;
    const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) / 1000 : typeof entry.timestamp === 'number' ? entry.timestamp : NaN;
    if (Number.isFinite(at) && (startedAt === null || at < startedAt)) startedAt = at;
    const message = object(entry.message);
    const usage = object(message?.usage);
    if (entry.type === 'assistant' && usage) {
      const id = String(message?.id ?? entry.uuid ?? calls.size);
      const kept = calls.get(id);
      if (!kept || Number(usage.output_tokens ?? 0) >= Number(kept.output_tokens ?? 0)) calls.set(id, usage);
    }
  }
  if (!calls.size) return { startedAt, usage: null };
  const sum = (key: string) => [...calls.values()].reduce((total, one) => total + (Number(one[key]) || 0), 0);
  const costs = [...calls.values()].map((one) => one.costUsd);
  return { startedAt, usage: { input: sum('input_tokens'), output: sum('output_tokens'), cacheRead: sum('cache_read_input_tokens'), cacheWrite: sum('cache_creation_input_tokens'), costUsd: costs.every((cost) => typeof cost === 'number') ? costs.reduce((total: number, cost) => total + (cost as number), 0) : null } };
}

export type Input = { root: string; number: number; project: string; worktree: string; proofDir: string; pr: string; base: string; branch: string; commit: string; fixes: string; notified: string };

export function writeRecap(stateDir: string, input: Input, at: number): string {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const real = fs.existsSync(input.worktree) ? fs.realpathSync(input.worktree) : input.worktree;
    const found = db.prepare('SELECT route, verdict FROM qa_verdicts WHERE path = ? ORDER BY ts DESC, id DESC LIMIT 1').get(real) as { route: string; verdict: string } | undefined;
    const shots = copyShots(input.proofDir, recapFolder(stateDir, input.root, input.number));
    const recap = buildRecap({ report: readJson(path.join(input.proofDir, 'report.json')), qa: found ?? null, shots, ...input });
    db.prepare(`INSERT INTO recaps (root, number, project, pr, base, recap, shots, posted, ts) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT (root, number) DO UPDATE SET project = excluded.project, pr = excluded.pr, base = excluded.base, recap = excluded.recap, shots = excluded.shots, ts = excluded.ts, seen_at = NULL`)
      .run(input.root, input.number, input.project, input.pr, input.base, JSON.stringify(recap), JSON.stringify(shots), at);
    return recapMarkdown(input.number, recap);
  } finally {
    db.close();
  }
}

// The recap's comment was posted on its PR.
export function markPosted(stateDir: string, root: string, number: number): void {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    db.prepare('UPDATE recaps SET posted = 1 WHERE root = ? AND number = ?').run(root, number);
  } finally {
    db.close();
  }
}

export type Keep = { root: string; number: number; project: string; worktree: string; proofDir: string; branch: string; outcome: Outcome | ''; transcriptKind: string; transcriptFile: string };

// The recap of a task about to be cleaned (#1027), whatever way it goes: the autopilot's merge (the recap is there, it is
// completed), a Clean up by hand, a discard. The PR, the issue and the repository come from the GitHub caches, never from
// a call; what is missing stays null; the recap of an earlier PR of the same issue is replaced. Called before the worktree and its proof folder go, it must stay short.
export const keepRecap = (stateDir: string, input: Keep, at: number): void => prepareRecap(stateDir, input, at)();

// The same in two times (#2046), for a task a worker runs: its proof folder here goes with its worktree there, so its
// captures and its transcript are copied before; the recap is written by the function returned, once the worktree is gone.
// NUMBER 0, a session without an issue (#2046): under its merged PR's number, GitHub's issues and PRs sharing theirs; none
// when no PR of it was merged.
export function prepareRecap(stateDir: string, given: Keep, at: number): () => void {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    const pr = db.prepare("SELECT number, state, url, title, merged_at FROM prs WHERE root = ? AND branch = ? ORDER BY (state = 'merged') DESC, (state = 'open') DESC, number DESC LIMIT 1").get(given.root, given.branch) as { number: number; state: string; url: string; title: string; merged_at: string } | undefined;
    const input = { ...given, number: given.number || (pr?.state === 'merged' ? pr.number : 0) };
    if (!input.number) return () => undefined;
    const folder = recapFolder(stateDir, input.root, input.number);
    const issue = db.prepare('SELECT title FROM issues WHERE root = ? AND number = ?').get(input.root, input.number) as { title: string } | undefined;
    const repo = db.prepare('SELECT repo FROM repos WHERE root = ?').get(input.root) as { repo: string } | undefined;
    const outcome: Outcome = input.outcome || (pr?.state === 'merged' ? 'merged' : pr?.state === 'closed' ? 'closed' : 'cleaned');
    let archived: { kind: string } | null = null;
    if (input.transcriptFile && fs.existsSync(input.transcriptFile) && fs.statSync(input.transcriptFile).isFile()) {
      fs.mkdirSync(folder, { recursive: true });
      fs.copyFileSync(input.transcriptFile, transcriptFile(stateDir, input.root, input.number));
      archived = { kind: input.transcriptKind || 'claude' };
    }
    const figures = archived ? transcriptFigures(transcriptFile(stateDir, input.root, input.number)) : { startedAt: null, usage: null };
    const known = db.prepare('SELECT recap, shots FROM recaps WHERE root = ? AND number = ?').get(input.root, input.number) as { recap: string; shots: string } | undefined;
    const knownPr = known ? (JSON.parse(known.recap) as Recap).pr : null;
    const before = knownPr && pr && knownPr !== String(pr.number) ? undefined : known;
    const real = fs.existsSync(input.worktree) ? fs.realpathSync(input.worktree) : input.worktree;
    const found = db.prepare('SELECT route, verdict FROM qa_verdicts WHERE path = ? ORDER BY ts DESC, id DESC LIMIT 1').get(real) as { route: string; verdict: string } | undefined;
    const shots = [...new Set([...(before ? (JSON.parse(before.shots) as string[]) : []), ...copyShots(input.proofDir, folder)])].sort();
    const base = before ? (JSON.parse(before.recap) as Recap) : buildRecap({ report: readJson(path.join(input.proofDir, 'report.json')), qa: found ?? null, shots, pr: pr ? String(pr.number) : '-', base: '', branch: input.branch, commit: '', fixes: '0', notified: '' });
    const recap: Recap = {
      ...base,
      shots,
      outcome,
      issue: !given.number ? null : { number: input.number, title: issue?.title || pr?.title || '', url: repo ? `https://github.com/${repo.repo}/issues/${input.number}` : '' },
      prUrl: pr?.url || null,
      mergedAt: outcome === 'merged' && pr?.merged_at ? Date.parse(pr.merged_at) / 1000 || null : null,
      startedAt: figures.startedAt,
      seconds: figures.startedAt === null ? null : Math.max(0, Math.round(at - figures.startedAt)),
      usage: figures.usage,
      transcript: archived,
    };
    return () => storeRecap(stateDir, input, recap, at);
  } finally {
    db.close();
  }
}

function storeRecap(stateDir: string, input: Keep, recap: Recap, at: number): void {
  const db = openDatabase(`${stateDir}/omac.db`);
  try {
    db.prepare(`INSERT INTO recaps (root, number, project, pr, base, recap, shots, posted, ts, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
      ON CONFLICT (root, number) DO UPDATE SET pr = excluded.pr, recap = excluded.recap, shots = excluded.shots, ts = excluded.ts, seen_at = NULL`)
      .run(input.root, input.number, input.project, recap.pr ?? '-', recap.base ?? '', JSON.stringify(recap), JSON.stringify(recap.shots), at);
  } finally {
    db.close();
  }
}

export function markSeen(db: DatabaseSync, at: number, root?: string, number?: number): number {
  const result = root && number !== undefined
    ? db.prepare('UPDATE recaps SET seen_at = ? WHERE root = ? AND number = ? AND seen_at IS NULL').run(at, root, number)
    : db.prepare('UPDATE recaps SET seen_at = ? WHERE seen_at IS NULL').run(at);
  return Number(result.changes);
}

// The recaps seen more than DAYS days ago go, with their folder (captures and transcript). An unseen one never does.
export function purgeRecaps(db: DatabaseSync, stateDir: string, days: number, now: number): number {
  const old = db.prepare('SELECT root, number FROM recaps WHERE seen_at IS NOT NULL AND seen_at < ?').all(now - days * 86400) as { root: string; number: number }[];
  for (const row of old) {
    fs.rmSync(recapFolder(stateDir, row.root, row.number), { recursive: true, force: true });
    db.prepare('DELETE FROM recaps WHERE root = ? AND number = ?').run(row.root, row.number);
  }
  return old.length;
}

// The conversation of a task, read from the transcript kept with its recap: only for a recap that has one.
export async function recapTranscript(db: DatabaseSync, stateDir: string, root: string, number: number): Promise<{ source: string; messages: Message[] } | null> {
  const row = listRecaps(db, root).find((one) => one.number === number);
  const kind = row?.recap.transcript?.kind;
  const file = transcriptFile(stateDir, root, number);
  if (!kind || !fs.existsSync(file)) return null;
  const { data } = await new TranscriptReader(file, kind, root, false, plansFallback()).read();
  return { source: data.source, messages: data.messages };
}

export type RecapRow = { root: string; number: number; project: string; pr: string; base: string; recap: Recap; posted: boolean; ts: number; seen: boolean };

// The recaps, the latest first. A title the caches did not have when the recap was written is read again from them (the
// issue, else its PR), and omac's placeholder summary of a recap written before it was set aside reads as not reported.
export function listRecaps(db: DatabaseSync, root?: string): RecapRow[] {
  const rows = db.prepare(`SELECT * FROM recaps ${root ? 'WHERE root = ?' : ''} ORDER BY ts DESC`).all(...(root ? [root] : [])) as { root: string; number: number; project: string; pr: string; base: string; recap: string; posted: number; ts: number; seen_at: number | null }[];
  const issueTitle = db.prepare('SELECT title FROM issues WHERE root = ? AND number = ?');
  const prTitle = db.prepare('SELECT title FROM prs WHERE root = ? AND number = ?');
  const titleOf = (row: { root: string; number: number }, recap: Recap) => {
    const cached = (statement: typeof issueTitle, number: number) => ((statement.get(row.root, number) as { title: string } | undefined)?.title ?? '');
    return cached(issueTitle, row.number) || (Number(recap.pr) ? cached(prTitle, Number(recap.pr)) : '');
  };
  return rows.map((row) => {
    const recap = JSON.parse(row.recap) as Recap;
    const title = recap.issue?.title || titleOf(row, recap);
    const read: Recap = { ...recap, summary: reported(recap.summary), issue: recap.issue ? { ...recap.issue, title } : title ? { number: row.number, title, url: '' } : recap.issue };
    return { root: row.root, number: row.number, project: row.project, pr: row.pr, base: row.base, recap: read, posted: row.posted === 1, ts: row.ts, seen: row.seen_at !== null };
  });
}

if (runAsCommand(import.meta)) {
  const [stateDir, action, root, number, project, worktree, proofDir, pr, base, branch, commit] = process.argv.slice(2);
  try {
    if (action === 'keep' && stateDir && root && number) {
      keepRecap(stateDir, { root, number: Number(number), project, worktree, proofDir, branch: pr ?? '', outcome: (base ?? '') as Outcome | '', transcriptKind: branch ?? '', transcriptFile: commit ?? '' }, Date.now() / 1000);
    } else if (action === 'purge' && stateDir && root) {
      const db = openDatabase(`${stateDir}/omac.db`);
      try {
        purgeRecaps(db, stateDir, Number(root), Date.now() / 1000);
      } finally {
        db.close();
      }
    } else if (action === 'list' && stateDir) {
      const db = openDatabase(`${stateDir}/omac.db`);
      try {
        const clean = (value: unknown) => String(value ?? '').replace(/[\t\n]+/g, ' ');
        const lines = [['project', 'root', 'number', 'title', 'outcome', 'pr', 'seen', 'seconds', 'ts', 'summary'].join('\t')];
        for (const row of listRecaps(db, root || undefined)) lines.push([row.project, row.root, row.number, row.recap.issue?.title, row.recap.outcome ?? 'merged', row.pr, row.seen ? 1 : 0, row.recap.seconds ?? '-', Math.round(row.ts), row.recap.summary ?? '-'].map(clean).join('\t'));
        process.stdout.write(lines.join('\n') + '\n');
      } finally {
        db.close();
      }
    } else {
      console.error('usage: recap.ts STATE_DIR keep ROOT NUMBER PROJECT PATH PROOF_DIR BRANCH OUTCOME KIND FILE | purge DAYS | list [ROOT]');
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(`omac recap: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
