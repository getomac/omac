// omac — the `transcript` command: an agent's transcript read as messages (JSON on stdout).
// The reader itself is core/conversation/ (no dependency on the rest of OMAC); this file
// gives it OMAC's plans folder and plan drafts and re-exports it for the rest of core/.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAsCommand } from '@omac/base/main.ts';
import { draftedPlan, newDrafts, recordPlanCall, type PlanDrafts } from '@omac/agents/planDraft.ts';
import { isSilent } from '@omac/agents/silent.ts';
import { TranscriptReader, hideAgentText, lastLines, planDrafter, showsInChat } from './conversation/index.ts';

export * from './conversation/index.ts';

hideAgentText(isSilent);
planDrafter({
  start: newDrafts,
  record: (drafts, name, input) => recordPlanCall(drafts as PlanDrafts, name, input),
  drafted: (drafts, planFile) => draftedPlan(drafts as PlanDrafts, planFile),
});

const CLAUDE_LINES_BYTES = 2_000_000;

export const plansFallback = () =>
  `${process.env.OMAC_CLAUDE_DEFAULT_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')}/plans`;

async function main(args: string[]) {
  if (args[0] === '--lines') {
    const lines = fs.readFileSync(args[1], 'utf8').split('\n').filter((line) => line !== '');
    console.log(`lines read: ${lastLines(lines.filter(showsInChat), CLAUDE_LINES_BYTES).length} of ${lines.length}`);
    return;
  }
  const [file, kind, root = ''] = args;
  const { data } = await new TranscriptReader(file, kind, root, false, plansFallback()).read();
  process.stdout.write(JSON.stringify(data) + '\n');
}

if (runAsCommand(import.meta)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
