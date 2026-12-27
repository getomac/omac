// The Journal's lines in plain words (#1576): an action's summary, written in English by `omac journal`
// (journal_actions, packages/base/lib/journal.sh: "VERB NAME: took 1.0 s[, follow-ups 2.3 s]"), cut into its parts so
// the row says it in the page's language; a kind's identifier (prim_agent_prompt) said as words when it has none.
export type ActionSummary = { verb: string; name: string; seconds: string; followUps: string };

export function actionSummary(summary: string): ActionSummary | null {
  const found = /^(\S+) (.+?): took ([0-9.]+ s)(?:, follow-ups ([0-9.]+ s))?$/.exec(summary);
  return found ? { verb: found[1], name: found[2], seconds: found[3], followUps: found[4] ?? '' } : null;
}

export const identifierWords = (identifier: string) => identifier.replace(/[_-]+/g, ' ').trim();
