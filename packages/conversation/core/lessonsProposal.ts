// omac — the tidying of a project's lessons (#2086, the kind lessons): near the budget (lessonsBudget, lessons.ts), its
// companion gets the active ones once (tidyDue, packages/code/core/lessonsTidy.ts) and proposes on ONE card which to
// archive and which to merge, a reason for each. The user applies it, without the lines they unticked. An archived lesson is
// restored from the project's Lessons tab as any other.
// The only writer of `lesson_tidies`.

import type { DatabaseSync } from 'node:sqlite';
import { Refused, registerProposalKind, runsAgain, type Fields } from './agentProposals.ts';
import { Refused as LessonRefused, archiveLesson, checkLesson, lessonsBudget, mergeLessons, projectLessons, type LessonsBudget, type ProjectLesson } from './lessons.ts';

// From this share of the budget on, the companion is asked to tidy.
export const TIDY_FROM = 0.8;

// A line of the card. lessons: what the ids say, read from omac.db when the card is made, never the agent's words.
export type TidyLine = { op: 'archive' | 'merge'; ids: number[]; text?: string; why: string; lessons: { id: number; text: string; repo: string }[] };

const parsed = (name: string, text: string): unknown[] => {
  try {
    const value = JSON.parse(text) as unknown;
    if (Array.isArray(value)) return value;
  } catch {}
  throw new Refused(`${name}: a JSON list`);
};

const LINE = 'items: each {"op": "archive", "ids": [12], "why": "…"} or {"op": "merge", "ids": [3, 9], "text": "the one sentence", "why": "…"}';

// LINES as the agent wrote them, or as the card keeps them (their lessons already read: one archived since is let through,
// the run skips it).
function checkedLines(lines: unknown[], known: Map<number, ProjectLesson>, root: string): TidyLine[] {
  const seen = new Set<number>();
  return lines.map((given) => {
    const line = (given ?? {}) as Partial<TidyLine>;
    const why = String(line.why ?? '').trim();
    const ids = Array.isArray(line.ids) ? line.ids.map(Number) : [];
    if ((line.op !== 'archive' && line.op !== 'merge') || !ids.length) throw new Refused(LINE);
    if (!why) throw new Refused(`why: the reason for lesson ${ids.join(', ')}`);
    if (line.op === 'merge' && ids.length < 2) throw new Refused('merge: two lessons at least');
    const lessons = ids.map((id) => {
      const lesson = known.get(id);
      if (!lesson || (!line.lessons && lesson.state !== 'active')) throw new Refused(`no active lesson ${id} in this project`);
      if (seen.has(id)) throw new Refused(`lesson ${id} is on two lines`);
      seen.add(id);
      return lesson;
    });
    const shown = lessons.map(({ id, text, repo }) => ({ id, text, repo }));
    if (line.op === 'archive') return { op: 'archive', ids, why, lessons: shown };
    if (new Set(lessons.map((lesson) => lesson.scope)).size > 1) throw new Refused(`merge: lessons ${ids.join(', ')} are not for the same agents`);
    try {
      const { text } = checkLesson({ root, text: String(line.text ?? ''), source: 'agent' });
      return { op: 'merge', ids, text, why, lessons: shown };
    } catch (error) {
      if (error instanceof LessonRefused) throw new Refused(`merge of ${ids.join(', ')}: ${error.message}`);
      throw error;
    }
  });
}

function checkTidy(fields: Fields, { root, db }: { root: string; db: DatabaseSync }): Fields {
  const lines = checkedLines(parsed('items', fields.items), new Map(projectLessons(db, root).map((lesson) => [lesson.id, lesson])), root);
  if (!lines.length) throw new Refused(LINE);
  const skip = [...new Set(parsed('skip', fields.skip || '[]').map(Number))].filter((index) => index in lines).sort((a, b) => a - b);
  if (skip.length === lines.length) throw new Refused('skip: no line is left to apply');
  return { items: JSON.stringify(lines), ...(skip.length ? { skip: JSON.stringify(skip) } : {}) };
}

// The lines kept, one after the other; what the user archived by hand meanwhile is left alone.
function runTidy(fields: Fields, root: string, db: DatabaseSync, at: number): string {
  const skip = new Set(JSON.parse(fields.skip || '[]') as number[]);
  const active = () => new Set(projectLessons(db, root).filter((lesson) => lesson.state === 'active').map((lesson) => lesson.id));
  let archived = 0;
  let merged = 0;
  for (const [index, line] of (JSON.parse(fields.items) as TidyLine[]).entries()) {
    if (skip.has(index)) continue;
    const ids = line.ids.filter((id) => active().has(id));
    if (!ids.length) continue;
    if (line.op === 'merge') {
      mergeLessons(db, root, ids, line.text ?? '', at);
      merged++;
    } else for (const id of ids) {
      archiveLesson(db, id, at);
      archived++;
    }
  }
  return `${archived} archived, ${merged} merged, ${skip.size} left as they were`;
}

registerProposalKind('lessons', {
  title: 'lessons to tidy',
  key: 'proposal.kind.lessons',
  fields: {
    items: { label: 'items, [{"op": "archive", "ids": [12], "why"} or {"op": "merge", "ids": [3, 9], "text", "why"}]', key: 'proposal.field.lessons.items', required: true },
    skip: { label: 'lines unticked by the user', key: 'proposal.field.lessons.skip', editable: true },
  },
  check: checkTidy,
  quiet: true,
  retry: true,
  interrupted: runsAgain,
  outdated: (proposal, db) => {
    const newer = db.prepare("SELECT id FROM agent_proposals WHERE kind = 'lessons' AND root = ? AND id > ? ORDER BY id DESC LIMIT 1").get(proposal.root, proposal.id) as { id: number } | undefined;
    if (newer) return `replaced by proposal ${newer.id}`;
    const ids = new Set((JSON.parse(proposal.fields.items) as TidyLine[]).flatMap((line) => line.ids));
    return projectLessons(db, proposal.root).some((lesson) => lesson.state === 'active' && ids.has(lesson.id)) ? '' : 'its lessons were already archived';
  },
  run: async (fields, { root, db }) => (db ? { ok: true, result: runTidy(fields, root, db, Date.now() / 1000) } : { ok: false, result: 'no state to write the lessons in' }),
});

// What the companion of the project at ROOT is to tidy now, null for nothing: near the budget, no card waiting, and a lesson
// accepted since omac last asked or the last card was answered (a refusal is not asked again while nothing changed).
export function tidyDue(db: DatabaseSync, root: string): { budget: LessonsBudget; lessons: ProjectLesson[] } | null {
  const budget = lessonsBudget(db, root);
  if (budget.used < budget.max * TIDY_FROM) return null;
  const card = db.prepare("SELECT state, MAX(created, COALESCE(answered, 0), COALESCE(ran_at, 0)) AS at FROM agent_proposals WHERE kind = 'lessons' AND root = ? ORDER BY id DESC LIMIT 1").get(root) as { state: string; at: number } | undefined;
  if (card && ['pending', 'accepted', 'modified'].includes(card.state)) return null;
  const asked = db.prepare('SELECT asked_at FROM lesson_tidies WHERE root = ?').get(root) as { asked_at: number } | undefined;
  const lessons = projectLessons(db, root).filter((lesson) => lesson.state === 'active');
  const since = Math.max(card?.at ?? 0, asked?.asked_at ?? 0);
  return lessons.some((lesson) => (lesson.decidedAt ?? lesson.at) > since) ? { budget, lessons } : null;
}

export function tidyAsked(db: DatabaseSync, root: string, at: number): void {
  db.prepare('INSERT INTO lesson_tidies (root, asked_at) VALUES (?, ?) ON CONFLICT (root) DO UPDATE SET asked_at = excluded.asked_at').run(root, at);
}

// The message: TEMPLATE (prompts/lessons-tidy.md) with the budget and each lesson, its id, where it is kept and its use.
export function tidyText(template: string, { budget, lessons }: { budget: LessonsBudget; lessons: ProjectLesson[] }): string {
  const lines = lessons.map((lesson) => `- [${lesson.id}] (${[lesson.repo || 'project', lesson.scope ? `for the ${lesson.scope}` : '', `given to ${lesson.injections} briefs`].filter(Boolean).join(', ')}) ${lesson.text}`);
  const filled = { used: String(budget.used), max: String(budget.max), lessons: lines.join('\n') };
  return template.replace(/\{(used|max|lessons)\}/g, (_, name: keyof typeof filled) => filled[name]).trim();
}
