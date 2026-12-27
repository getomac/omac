// omac — the plan of an ExitPlanMode call (#1722): its plan input, else the file it names, else the plan the agent wrote
// in its session. Claude Code accepts an ExitPlanMode with an empty input, reading the plan itself from the file the agent
// wrote just before under its plans folder (~/.claude/plans/NAME.md); that file is not on the Core's disk for a task on a
// worker, so the plan is rebuilt from the session's own tool calls: the last Write of a plan file, then the Edit and
// MultiEdit of that file in order. Nothing found: the plan is unreadable, never an empty plan approved unread.
//
// `node planDraft.ts readable` reads an ExitPlanMode hook payload (tool_input, transcript_path) on stdin: exit 0 when its
// plan has a text, else 1 (sess_plan_approvable, packages/agents/lib/sess.sh).
import fs from 'node:fs';

type Json = Record<string, any>;

// The plans the session wrote, by file, and the last one written.
export type PlanDrafts = { texts: Map<string, string | null>; last: string };

export type PlanSource = 'input' | 'file' | 'transcript' | 'unreadable';
export type ExitPlan = { text: string; source: PlanSource };

export const newDrafts = (): PlanDrafts => ({ texts: new Map(), last: '' });

// A file of a plans folder: NAME.md right under a folder named plans (the agent's machine may not be this one).
export const isPlanFile = (file: unknown): file is string => typeof file === 'string' && /(^|\/)plans\/[^/]+\.md$/.test(file);

const replaced = (text: string, edit: Json): string | null => {
  const from = edit?.old_string;
  const to = edit?.new_string;
  if (typeof from !== 'string' || typeof to !== 'string' || from === '' || !text.includes(from)) return null;
  return edit.replace_all ? text.split(from).join(to) : text.replace(from, () => to);
};

// The drafts after one tool call of the agent; a call that does not touch a plan file leaves them.
export function recordPlanCall(drafts: PlanDrafts, name: unknown, input: unknown): void {
  if (!input || typeof input !== 'object') return;
  const args = input as Json;
  const file = args.file_path;
  if (!isPlanFile(file)) return;
  if (name === 'Write') {
    drafts.texts.set(file, typeof args.content === 'string' ? args.content : null);
  } else if (name === 'Edit' || name === 'MultiEdit') {
    let text = drafts.texts.get(file) ?? null;
    for (const edit of name === 'Edit' ? [args] : Array.isArray(args.edits) ? args.edits : []) text = text === null ? null : replaced(text, edit);
    drafts.texts.set(file, text);
  } else {
    return;
  }
  drafts.last = file;
}

// The plan the drafts hold for an ExitPlanMode naming planFile (its own draft), else the last one written.
export function draftedPlan(drafts: PlanDrafts, planFile?: unknown): string {
  const named = typeof planFile === 'string' ? drafts.texts.get(planFile) : undefined;
  const text = named ?? drafts.texts.get(drafts.last) ?? '';
  return text.trim() ? text : '';
}

// The drafts of a Claude Code transcript (JSON lines): its assistant tool calls, in order.
export function draftsOfTranscript(lines: string): PlanDrafts {
  const drafts = newDrafts();
  for (const line of lines.split('\n')) {
    if (!line.includes('"tool_use"') || !line.includes('plans/')) continue;
    let entry: Json;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) if (block?.type === 'tool_use') recordPlanCall(drafts, block.name, block.input);
  }
  return drafts;
}

export function readText(file: unknown): string {
  if (typeof file !== 'string' || file === '') return '';
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// The plan of an ExitPlanMode input: its plan, else the file it names when this machine has it, else the session's drafts.
export function exitPlan(input: unknown, drafts?: PlanDrafts | null): ExitPlan {
  const body = (input && typeof input === 'object' ? input : {}) as Json;
  if (typeof body.plan === 'string' && body.plan.trim()) return { text: body.plan, source: 'input' };
  const read = readText(body.planFilePath);
  if (read.trim()) return { text: read, source: 'file' };
  const drafted = drafts ? draftedPlan(drafts, body.planFilePath) : '';
  return drafted ? { text: drafted, source: 'transcript' } : { text: '', source: 'unreadable' };
}

// The plan of a hook payload: its tool_input (or the payload itself, a bridge input), rebuilt from its transcript_path.
export function payloadPlan(payload: Json): ExitPlan {
  const input = payload?.tool_input ?? payload;
  const first = exitPlan(input);
  if (first.source !== 'unreadable') return first;
  return exitPlan(input, draftsOfTranscript(readText(payload?.transcript_path)));
}

const runAsCommand = () => {
  try {
    return import.meta.filename === fs.realpathSync(process.argv[1] ?? '');
  } catch {
    return false;
  }
};

if (runAsCommand() && process.argv[2] === 'readable') {
  let payload: Json = {};
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {}
  process.exit(payloadPlan(payload).source === 'unreadable' ? 1 : 0);
}
