import { useEffect, useRef, useState } from 'react';
import { link } from './data.ts';
import { createStore } from './store.ts';
import type { Task } from './types.ts';

export const MOMENT_MS = 1600;

export type Played = { moment: string; at: number };

export const moments = createStore({ played: {} as Record<string, Played> });

let signatures: Record<string, string> | null = null;

const signatureOf = (task: Task) => [task.stage, task.agent_status, task.ci, task.asks ? 'asks' : ''].join('|');

function momentFor(before: string, task: Task) {
  const [stage, status, ci, asks] = before.split('|');
  if (task.agent_status === 'done' && status !== 'done') return 'finished';
  if ((task.agent_status === 'blocked' && status !== 'blocked') || (task.asks && !asks)) return 'asks';
  if (task.ci === 'fail' && ci !== 'fail') return 'failed';
  if (task.ci === 'pass' && ci === 'pending') return 'finished';
  return task.stage !== stage ? 'moved' : '';
}

export function playMoment(key: string, moment: string) {
  const at = Date.now();
  moments.set({ played: { ...moments.get().played, [key]: { moment, at } } });
  setTimeout(() => {
    const { [key]: played, ...rest } = moments.get().played;
    if (played && played.at === at) moments.set({ played: rest });
  }, MOMENT_MS);
}

export function noticeMoments(tasks: Task[]) {
  const next: Record<string, string> = {};
  for (const task of tasks) {
    next[task.path] = signatureOf(task);
    if (!signatures) continue;
    const before = signatures[task.path];
    const moment = before == null ? 'arrived' : before !== next[task.path] ? momentFor(before, task) : '';
    if (moment) playMoment(`task|${task.path}`, moment);
  }
  signatures = next;
}

export const momentClass = (played: Played | undefined) => (played && Date.now() - played.at < MOMENT_MS ? ` moment ${played.moment}` : '');

export const momentStyle = (played: Played | undefined) =>
  played && Date.now() - played.at < MOMENT_MS ? ({ '--moment-ago': `-${Date.now() - played.at}ms` } as React.CSSProperties) : undefined;

export function useBump(value: number, growsOnly = false) {
  const loaded = link.get().loaded;
  const previous = useRef<number | null>(null);
  const [bumping, setBumping] = useState(false);
  useEffect(() => {
    if (!loaded) {
      previous.current = null;
      return;
    }
    const before = previous.current;
    previous.current = value;
    if (before === null || before === value || (growsOnly && value < before)) return;
    setBumping(true);
    const timer = setTimeout(() => setBumping(false), MOMENT_MS);
    return () => clearTimeout(timer);
  }, [value, loaded, growsOnly]);
  return bumping;
}
