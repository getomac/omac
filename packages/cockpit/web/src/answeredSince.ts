import type { Message } from './types.ts';

// Your answer is in the transcript but the proof summary has not been read again yet: a report
// older than that answer is answered already (the rule of board_proof_summary, packages/code/lib/proof.sh).
export function answeredSince(report: { at?: number } | undefined, messages: Pick<Message, 'role' | 'time'>[]) {
  const said = messages.filter((message) => message.role === 'user' || message.role === 'omac');
  const asked = said[said.length - 1];
  return !!report && !!asked && typeof asked.time === 'number' && (report.at ?? 0) < asked.time - 2;
}

// The suggestion Claude predicted before your last message is not for the answer you got since.
export function suggestionStale(suggestion: { at: number } | null, messages: Pick<Message, 'role' | 'time'>[]) {
  const said = messages.filter((message) => message.role === 'user' || message.role === 'omac');
  const asked = said[said.length - 1];
  return !suggestion || (!!asked && typeof asked.time === 'number' && suggestion.at < asked.time - 2);
}
