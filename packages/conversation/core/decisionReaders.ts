// omac — how the Core reads the points that wait on the user (decisions.ts): the menu a task's agent waits on (the verb
// ask), the plan it waits on (its chat), its report, the Supervisor's Bash deny rules. Shared by the companion's tools
// (mcp.ts: decisions, relay_decision, decision_opinion) and the cards of its chat (the cockpit's /api/decisions, #1513).

import fs from 'node:fs';
import path from 'node:path';
import { agentAsk } from '@omac/agents/agentActs.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { REPO, STATE, db, type Row } from '@omac/base/state.ts';
import { bashDenies, parseMenu, readPoints, sourcePoints, undecided, type Point, type Readers } from './decisions.ts';

export const READERS: Readers = {
  menu: async (target) => parseMenu(agentAsk(STATE, target).out),
  plan: async (taskPath) => {
    const { TRANSCRIPTS } = await import('./chat.ts');
    const last = (await TRANSCRIPTS.read(taskPath)).messages.at(-1);
    return last?.text === 'ExitPlanMode' && typeof last.plan === 'string' ? last.plan : '';
  },
  project: (checkout) => projectOf(db(), checkout),
  report: (taskPath) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(STATE, 'proof', taskPath.replace(/^\/+/, '').replaceAll('/', '-').replaceAll(':', '-'), 'report.json'), 'utf8'));
    } catch {
      return null;
    }
  },
};

export const decisionDenies = () => bashDenies([path.join(REPO, 'supervise', 'rules.default'), path.join(process.env.OMAC_HOME ?? REPO, 'supervise.local')]);

// The points that wait on the user in the project of ROOT, from the tasks' and loop's rows, those already decided aside.
export const projectPoints = async (tasks: Row[], loop: Row[], root: string): Promise<Point[]> => {
  const denies = decisionDenies();
  return undecided(db(), await readPoints(tasks as Record<string, string>[], loop as Record<string, string>[], root, READERS, denies, sourcePoints(db(), denies)));
};
