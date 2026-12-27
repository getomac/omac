// omac — the rule that decides whether a plan is approved as it arrives (#958): in autopilot, a
// plan is approved only when its last « Open points » section says none. The plan rule of the agents brick (OMAC_PLAN_RULE,
// packages/code/lib/project.sh): its held and autopilot for the stream bridge (packages/agents/lib/stream.ts), `gate` for the TUI hook
// (sess_plan_approvable).
import fs from 'node:fs';
import { domainLines } from '@omac/base/store.ts';
import { planOpenPoints } from '@omac/conversation/conversation/openPoints.ts';
import { exitPlan, payloadPlan, type PlanDrafts } from '@omac/agents/planDraft.ts';

export { planOpenPoints };

export const planApprovable = (text: string) => planOpenPoints(text)?.length === 0;

// Whether a task starts in autopilot (#1121, #1128): only when its start chose it (on), never by its project.
// Read by `node packages/code/core/plan.ts autopilot CHOICE` (packages/code/lib/project.sh).
export const startsInAutopilot = (choice: string) => choice === 'on';

// The plan's text in an ExitPlanMode input: its plan, else the file it names, else the session's drafts (#1722); empty
// when unreadable, which is never approvable.
export const planText = (input: unknown, drafts?: PlanDrafts | null): string => exitPlan(input, drafts).text;

// Why the plan of an ExitPlanMode input is held: its open points, or its missing section; empty when it is approved.
export function held(input: unknown): string {
  const text = planText(input);
  if (planApprovable(text)) return '';
  return planOpenPoints(text) ? 'open points' : 'no Open points section';
}

// The plan of a session the loop runs in autopilot (#1357, loop_plan_autopilot of packages/code/lib/loop.sh): its worktree's row of
// the loop (omac.db) merges alone (merge auto), read when the plan comes, as the loop may have changed it since the start. Gated.
export function autopilot(state: string, cwd: string): boolean {
  let worktree = cwd;
  try {
    worktree = fs.realpathSync(cwd);
  } catch {}
  const [header = '', ...lines] = domainLines(state, 'loop');
  const columns = header.split('\t');
  const at = (name: string) => columns.indexOf(name);
  return lines.some((line) => {
    const fields = line.split('\t');
    const rowPath = fields[at('path')] ?? '';
    return rowPath !== '' && (rowPath === worktree || worktree.startsWith(`${rowPath}/`)) && fields[at('merge')] === 'auto';
  });
}

// `gate` reads a hook payload (tool_input) or a bridge input on stdin: exit 0 when the plan is
// approvable, else 1 with its open points (or « missing ») on stdout.
function gate() {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    process.exit(1);
  }
  const points = planOpenPoints(payloadPlan(payload).text);
  if (points?.length === 0) process.exit(0);
  process.stdout.write(points ? points.join('\n') + '\n' : 'missing\n');
  process.exit(1);
}

const runAsCommand = () => {
  try {
    return import.meta.filename === fs.realpathSync(process.argv[1] ?? '');
  } catch {
    return false;
  }
};

if (runAsCommand() && process.argv[2] === 'gate') gate();
if (runAsCommand() && process.argv[2] === 'autopilot') process.stdout.write(startsInAutopilot(process.argv[3] ?? '') ? 'on\n' : 'off\n');
