// omac — what an action of a settings page did, said where it was asked (#1663): running (the agent's dots, the control
// held), saved (a check for a few seconds), failed (the reason, which stays until the next try), or changed and not
// saved yet. useSaving runs an action under its key and keeps its mark; SaveMark draws it.
import { useEffect, useRef, useState } from 'react';
import { type FieldWrite, writeConfirmed } from './confirmedWrite.ts';
import { Glyph } from './icons.tsx';
import { t } from './i18n.ts';
import { WorkDots } from './Loader.tsx';
import './SaveMark.css';

export type Saved = { state: 'busy' | 'saved' | 'failed' | 'dirty'; reason?: string };

const SAVED_MS = 3000;

export function SaveMark({ mark, saved = t('save.saved'), className = '' }: { mark?: Saved | null; saved?: string; className?: string }) {
  if (!mark) return null;
  const classes = `save-mark ${mark.state}${className ? ` ${className}` : ''}`;
  if (mark.state === 'busy') return <span className={classes} role="status"><WorkDots />{t('save.busy')}</span>;
  if (mark.state === 'saved') return <span className={classes} role="status"><Glyph name="check" />{saved}</span>;
  if (mark.state === 'dirty') return <span className={classes}>{t('save.dirty')}</span>;
  return <span className={classes} role="alert"><Glyph name="alert" />{mark.reason || t('save.failed')}</span>;
}

// The marks of a page's actions by key. `saving(key, run)` marks KEY busy, runs RUN with the function its failure says
// its reason to (settingCall's quiet), then marks it saved (cleared after a few seconds) or failed (kept): what RUN
// returns, null or false when it failed.
export function useSaving() {
  const [marks, setMarks] = useState<Record<string, Saved>>({});
  const [pending, setPending] = useState<Record<string, string>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      Object.values(timers.current).forEach(clearTimeout);
    };
  }, []);
  const put = (key: string, mark: Saved | null) => {
    if (!alive.current) return;
    clearTimeout(timers.current[key]);
    setMarks((known) => {
      const next = { ...known };
      if (mark) next[key] = mark;
      else delete next[key];
      return next;
    });
    if (mark?.state === 'saved') timers.current[key] = setTimeout(() => put(key, null), SAVED_MS);
  };
  async function saving<T>(key: string, run: (failed: { failed: (reason: string) => void }) => Promise<T>): Promise<T> {
    put(key, { state: 'busy' });
    let reason = '';
    let result: T;
    try {
      result = await run({ failed: (said) => (reason = said) });
    } catch (error) {
      put(key, { state: 'failed', reason: (error as Error).message });
      throw error;
    }
    put(key, result ? { state: 'saved' } : { state: 'failed', reason });
    return result;
  }
  // VALUE written in the field KEY then read back (#1690): saved only when the server holds it; a choice made while one
  // is written waits for it, and the last one chosen wins (QUEUE, KEY by default, names the field across the page's
  // remounts). Until it ends, `shown` gives VALUE, next to the spinner; then the value read back.
  async function savingValue(key: string, value: string, field: FieldWrite, queue = key): Promise<boolean> {
    put(key, { state: 'busy' });
    if (alive.current) setPending((known) => ({ ...known, [key]: value }));
    const end = await writeConfirmed(queue, value, field);
    if (!end) return false;
    if (alive.current) setPending(({ [key]: _done, ...rest }) => rest);
    if (end.ok) put(key, { state: 'saved' });
    else put(key, { state: 'failed', reason: t('save.not_saved', { reason: end.reason || t('save.kept', { value: end.value || t('save.empty') }) }) });
    return end.ok;
  }
  return {
    marks, saving, savingValue, shown: (key: string, real: string) => pending[key] ?? real,
    mark: (key: string): Saved | undefined => marks[key], clear: (key: string) => put(key, null), busy: (key: string) => marks[key]?.state === 'busy',
  };
}
