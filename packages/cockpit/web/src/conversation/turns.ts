// The snapshot of a checkout's files taken for a message of yours (packages/code/lib/checkpoint.sh): the
// nearest to the time the message was written, within a few seconds, as the shell picks it.
export const TURN_SLACK = 10;

export function turnOf(epochs: number[], time: number | undefined): number | undefined {
  if (!time) return undefined;
  let found: number | undefined;
  for (const epoch of epochs) {
    const gap = Math.abs(epoch - time);
    if (gap <= TURN_SLACK && (found === undefined || gap < Math.abs(found - time))) found = epoch;
  }
  return found;
}

export const parseEpochs = (text: string | null) =>
  (text ?? '').split('\n').map((line) => Number(line.trim())).filter((epoch) => Number.isInteger(epoch) && epoch > 0);

/** The turn each entry of the chat closes, and the turn left open at the end. A message of yours without a snapshot of its own
 *  (queued during the turn, its snapshot not read yet) and a ! command are no new turn: they never close the open one. */
export function turnBoundaries(kinds: { you: boolean; shell: boolean; time: number | undefined }[], epochs: number[]): { ends: (number | undefined)[]; open: number | undefined } {
  const ends: (number | undefined)[] = [];
  let open: number | undefined;
  kinds.forEach((entry, index) => {
    if (!entry.you || entry.shell) return;
    const at = turnOf(epochs, entry.time);
    if (at === undefined || at === open) return;
    ends[index] = open;
    open = at;
  });
  return { ends, open };
}
