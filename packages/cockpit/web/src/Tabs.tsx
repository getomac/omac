import { type ReactNode, useLayoutEffect, useRef } from 'react';
import './Tabs.css';

export type TabOption<T extends string> = { value: T; label: ReactNode; count?: number; tone?: 'warn'; dot?: string };

// What shows of the next tab beside the open one, so that the row says it goes on.
const BESIDE = 16;

// The open tab kept in sight when the row is too narrow for all of them: the row scrolls, never the page.
function useOpenInSight(value: string, shape: string) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = row.current;
    if (!box) return;
    const show = () => {
      const open = box.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!open) return;
      const left = open.getBoundingClientRect().left - box.getBoundingClientRect().left;
      const right = left + open.offsetWidth - box.clientWidth;
      if (left < 0) box.scrollLeft += left - BESIDE;
      else if (right > -BESIDE) box.scrollLeft += right + BESIDE;
    };
    show();
    const watch = new ResizeObserver(show);
    watch.observe(box);
    return () => watch.disconnect();
  }, [value, shape]);
  return row;
}

// Underlined tabs: they filter what the same view shows (the Agents' History, the Journal's sources,
// To do's kinds), or are the pages of a task's panel, each with how many or a DOT of its state. Going to
// another view is a switch, <Segmented>. In a `.view-bar` they reach its hairline.
export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: TabOption<T>[]; onChange: (value: T) => void; label: string }) {
  const row = useOpenInSight(value, options.map((option) => `${option.value}${option.count ?? ''}`).join('|'));
  return (
    <div className="tabs" role="tablist" aria-label={label} ref={row}>
      {options.map((option) => (
        <button key={option.value} type="button" role="tab" aria-selected={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
          {option.count !== undefined ? <span className={`tabs-count${option.tone ? ` ${option.tone}` : ''}`}>{option.count}</span> : null}
          {option.dot ? <span className={`dot ${option.dot}`} aria-hidden="true" /> : null}
        </button>
      ))}
    </div>
  );
}
