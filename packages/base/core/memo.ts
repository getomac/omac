// omac — a value computed again only when its stamp changed: the snapshot of
// every request reads it without spawning `omac` each time, and concurrent
// readers share the one computation in flight.

export function memoByStamp<T>(stamp: () => string, compute: () => Promise<T>): () => Promise<T> {
  let computedStamp: string | null = null;
  let value: T;
  let inflight: { stamp: string; promise: Promise<T> } | null = null;
  return async () => {
    const current = stamp();
    if (computedStamp === current) return value;
    if (inflight?.stamp !== current) {
      const promise = compute().then((result) => {
        if (inflight?.promise === promise) {
          computedStamp = current;
          value = result;
          inflight = null;
        }
        return result;
      }, (error) => {
        if (inflight?.promise === promise) inflight = null;
        throw error;
      });
      inflight = { stamp: current, promise };
    }
    return inflight.promise;
  };
}

// A slow read kept KEEP ms per key, read once at a time per key (concurrent readers share it). Past KEEP, without
// STALE the next reader waits for a new read; with STALE it gets the old value at once while one read in the
// background replaces it (a failed one keeps it, the next reader tries again). A failed read keeps nothing.
export function keptFor<T>(keepMs: number, { stale = false, now = Date.now }: { stale?: boolean; now?: () => number } = {}) {
  const entries = new Map<string, { at: number; value: T }>();
  const reading = new Map<string, Promise<T>>();
  let round = 0;
  const read = (key: string, load: () => Promise<T>): Promise<T> => {
    const running = reading.get(key);
    if (running) return running;
    const started = round;
    const promise = load().then(
      (value) => {
        if (reading.get(key) === promise) reading.delete(key);
        if (started === round) entries.set(key, { at: now(), value });
        return value;
      },
      (error) => {
        if (reading.get(key) === promise) reading.delete(key);
        throw error;
      },
    );
    reading.set(key, promise);
    return promise;
  };
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const hit = entries.get(key);
      if (hit && now() - hit.at < keepMs) return Promise.resolve(hit.value);
      if (!hit || !stale) return read(key, load);
      read(key, load).catch(() => {});
      return Promise.resolve(hit.value);
    },
    // Nothing kept any more, and a read under way when it was said does not keep its answer.
    forget() {
      round++;
      entries.clear();
      reading.clear();
    },
  };
}
