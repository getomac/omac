// The context at which Claude Code compacts a conversation by itself, as measured on its transcripts (compact_boundary's
// preTokens, 361,000 to 385,000 in December 2026).
export const COMPACT_TOKENS = 367_000;

// How full a companion's context is (its last contextTokens) on the way to that compaction, for the ring of its Fresh
// start: null without a measure, else 0 to 1.
export function contextFill(tokens: number | undefined): number | null {
  if (tokens === undefined) return null;
  return Math.min(1, tokens / COMPACT_TOKENS);
}
