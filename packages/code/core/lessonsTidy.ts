// omac — the companion asked to tidy its project's lessons near their budget (#2086, tidyDue in
// packages/conversation/core/lessonsProposal.ts): one message to its main conversation, which waits for a companion asleep
// rather than wake it. A project without a companion is not asked: its Lessons tab says which lessons are left out.

import fs from 'node:fs';
import { db, now, omac, statePath } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { tidyAsked, tidyDue, tidyText } from '@omac/conversation/lessonsProposal.ts';
import { holdNotice } from './threadsPass.ts';

export async function lessonsPass(): Promise<number> {
  let sent = 0;
  for (const companion of tableRows(db(), 'tasks').filter((task) => task.orchestrator === '1' && task.path)) {
    const due = tidyDue(db(), String(companion.root));
    if (!due) continue;
    const prompt = await omac(['prompts', '--text', 'lessons-tidy'], { timeout: 30 });
    if (prompt.code !== 0) throw new Error(`prompt lessons-tidy: ${prompt.out || `exit ${prompt.code}`}`);
    await holdNotice(String(companion.path), `[omac] ${tidyText(prompt.out, due)}`, now(), '');
    tidyAsked(db(), String(companion.root), now());
    sent++;
  }
  if (sent) fs.writeFileSync(statePath('held.request'), '');
  return sent;
}
