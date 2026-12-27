// What the cockpit's components read and how often, out of their rendering (#621).
import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';

// LOAD's answer for DEPS, null while it reads (and when it gave nothing); an answer for older
// DEPS never lands. The second value reads again.
export function useLoaded<T>(load: () => Promise<T | null | undefined>, deps: DependencyList): [T | null, () => void] {
  const [value, setValue] = useState<T | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    void load().then((answer) => alive && setValue(answer ?? null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, round]);
  return [value, useCallback(() => setRound((known) => known + 1), [])];
}

// LOAD at once, then EVERY ms after each answer while ON (once when EVERY is 0): never two at
// once, never an old one last.
export function usePoll(load: () => Promise<unknown>, every: number, on = true) {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!on) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      await latest.current();
      if (alive && every > 0) timer = setTimeout(() => void poll(), every);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [every, on, load]);
}

// A rendering again every MS while ON (a clock, an age that grows).
export function useTick(ms: number, on = true) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), ms);
    return () => clearInterval(timer);
  }, [ms, on]);
}
