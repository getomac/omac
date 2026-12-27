// omac — what the recaps of the finished tasks show (#1027), without React: the unseen ones first, the length of a task.

type Card = { seen: boolean; ts: number };

// The unseen cards first, each group the most recent first.
export const orderRecaps = <T extends Card>(rows: T[]): T[] => [...rows].sort((a, b) => Number(a.seen) - Number(b.seen) || b.ts - a.ts);

// 45 s, 12 min, 2 h 05.
export function lengthOf(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const minutes = Math.round((seconds % 3600) / 60);
  return `${Math.floor(seconds / 3600)} h ${String(minutes).padStart(2, '0')}`;
}

export const tokensOf = (usage: { input: number; output: number; cacheRead: number; cacheWrite: number }) => usage.input + usage.output + usage.cacheRead + usage.cacheWrite;

export const compactCount = (value: number) => (value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${Math.round(value / 1e3)}k` : String(value));
