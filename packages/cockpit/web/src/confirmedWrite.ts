// omac — a settings field written then read back (#1690): "saved" only when the server, read again after the write,
// holds the value chosen. Writes of one field go one after the other; a choice made while one is written waits for it,
// and those chosen meanwhile but no longer the last are not written at all: the last choice wins.

// WRITE says why it failed ('' when it did not); READ gives the value the server holds, read after the write.
export type FieldWrite = { write: (value: string) => Promise<string>; read: () => Promise<string> };
// Saved when ok; else the reason the server gave, or none and the value it kept instead.
export type WriteEnd = { ok: true; value: string } | { ok: false; reason: string; value: string };

const queues = new Map<string, { tail: Promise<unknown>; last: string; asked: number }>();

// VALUE written in the field KEY, after the writes of KEY asked before; null when a later choice of KEY took its place
// (before or during its write: the later one says how it ended).
export function writeConfirmed(key: string, value: string, { write, read }: FieldWrite): Promise<WriteEnd | null> {
  const queue = queues.get(key) ?? { tail: Promise.resolve(), last: '', asked: 0 };
  const turn = queue.asked + 1;
  queue.asked = turn;
  queue.last = value;
  const run = queue.tail.then(async (): Promise<WriteEnd | null> => {
    if (queue.asked !== turn) return null;
    const reason = await write(value).catch((error: Error) => error.message || 'failed');
    const kept = await read().catch(() => '');
    if (queue.asked !== turn) return null;
    if (reason) return { ok: false, reason, value: kept };
    return kept === value ? { ok: true, value } : { ok: false, reason: '', value: kept };
  });
  queue.tail = run.catch(() => undefined);
  queues.set(key, queue);
  void queue.tail.then(() => {
    if (queues.get(key)?.asked === turn) queues.delete(key);
  });
  return run;
}

// The value being written in KEY, when a write of it is under way: what the field shows next to its spinner.
export const writing = (key: string): string | undefined => queues.get(key)?.last;
