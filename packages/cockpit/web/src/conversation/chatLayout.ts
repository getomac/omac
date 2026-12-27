import { turnBoundaries } from './turns.ts';
export type Placeholder = 'loading' | 'empty' | 'error';

export type LayoutInput = {
  entries: number;
  messages: number;
  pending: number;
  loaded: boolean;
  error: string;
  busy: boolean;
};

export const chatLayout = ({ entries, messages, pending, loaded, error, busy }: LayoutInput): { placeholder: Placeholder | null; now: boolean } => {
  const placeholder: Placeholder | null =
    entries || pending ? null : error && !messages ? 'error' : busy ? null : loaded ? 'empty' : 'loading';
  return { placeholder, now: busy };
};

/** The blocks of the journal in order, by key: each entry, and the card of a turn's files just before the message that closes it or
 *  after the last entry. A new block only ever arrives at the end; the card of the turn in progress stays last. */
export function journalKeys(entries: { key: string; you: boolean; shell: boolean; time: number | undefined }[], epochs: number[]): string[] {
  const { ends, open } = turnBoundaries(entries, epochs);
  const keys: string[] = [];
  entries.forEach((entry, index) => {
    if (ends[index]) keys.push(`files-${ends[index]}`);
    keys.push(entry.key);
  });
  if (open) keys.push(`files-${open}`);
  return keys;
}
