// omac — the cockpit's verbs that only read (#1844): the server answers them at once, never journals them nor keeps their
// answer for a key (packages/cockpit/core/api.ts); the page reads them without a key nor a toast (packages/cockpit/web/src/api.ts).
// No import: the page bundles this file as the server runs it.

export const READ_VERBS: ReadonlySet<string> = new Set([
  'ask', 'diff', 'previews', 'activity', 'commit-proposal', 'checkpoints', 'turn-diff', 'turn-files', 'commit-diff', 'logs',
  'front-urls', 'front-hops', 'proof-summary', 'commands', 'details', 'start-options', 'pool-options',
]);
