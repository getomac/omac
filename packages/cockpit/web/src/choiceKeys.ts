import { useEffect, useRef } from 'react';
import { designSystemShown } from './demo.ts';

type KeyLike = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
};

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function choiceIndexForKey(event: KeyLike, count: number, dialogOpen: boolean): number {
  if (dialogOpen || event.metaKey || event.ctrlKey || event.altKey) return -1;
  if (event.target?.isContentEditable || TYPING_TAGS.has(event.target?.tagName ?? '')) return -1;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const index = /^[1-9]$/.test(key) ? Number(key) - 1 : /^[a-i]$/.test(key) ? key.charCodeAt(0) - 97 : -1;
  return index < count ? index : -1;
}

export function useChoiceKeys(count: number, pick: (index: number) => void) {
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    if (!count) return;
    const onKey = (event: KeyboardEvent) => {
      if (designSystemShown()) return;
      const index = choiceIndexForKey(event as KeyLike, count, document.querySelector('#ask-overlay, .decision-dialog') !== null);
      if (index < 0) return;
      event.preventDefault();
      latest.current(index);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [count]);
}
