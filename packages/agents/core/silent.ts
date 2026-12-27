// omac — the answer an agent gives omac's notices when it has nothing to tell the user (#1613): exactly `[rien]`, spaces and
// punctuation around allowed, nothing else. Such a turn is shown nowhere (the chat, the phone, Slack); it stays in the
// transcript for diagnosis.

export const SILENT_MARK = '[rien]';
const SILENT = /^[\s\p{P}]*\[rien\][\s\p{P}]*$/iu;

export const isSilent = (text: unknown): boolean => typeof text === 'string' && SILENT.test(text);

// A text the agent is still writing that may end as `[rien]` (its start, or all of it): not streamed to the chat, where
// the transcript never shows it and the streamed text would stay on screen (packages/agents/lib/stream.ts).
const SILENT_START = /^[\s\p{P}]*(\[(r(i(e(n(\][\s\p{P}]*)?)?)?)?)?)?$/iu;
export const mayBeSilent = (text: string): boolean => SILENT_START.test(text) || isSilent(text);

// What a notice of omac tells the agent, at its end.
export const SILENT_HINT = `If you have nothing to tell the user, answer exactly ${SILENT_MARK}.`;
