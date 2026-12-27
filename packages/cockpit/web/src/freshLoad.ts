// omac — a read that is never older than its call (#1690): a call made while a read runs waits for one begun after it
// (shared by every call made meanwhile), so "saved" is said on what the server holds, not on the read before the write.
export function freshLoad(load: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const start = (): Promise<void> => {
    running = load().finally(() => {
      running = null;
    });
    return running;
  };
  return () => {
    if (!running) return start();
    if (!next) {
      next = running.catch(() => undefined).then(() => {
        next = null;
        return start();
      });
    }
    return next;
  };
}
