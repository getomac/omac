// omac — the merge card in a chat, compact (MergeProposal.tsx): its tests on one line, the passed over the total and the
// names of those that failed.
export type MergeTest = { name: string; ok: boolean; detail?: string };

export function testsSummary(tests: MergeTest[]): { passed: number; total: number; failed: string[] } {
  const failed = tests.filter((one) => !one.ok).map((one) => one.name);
  return { passed: tests.length - failed.length, total: tests.length, failed };
}
