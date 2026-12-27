import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { leaveDock, measureDock } from './dock.ts';
import './ChatDock.css';

// The foot of a chat (#2054): its field and what stands over it, laid on the conversation, which scrolls behind and
// dissolves there (ChatDock.css). Right after the box that scrolls, in the same column. As the keyboard opens, viewport.ts moves it.
export function ChatDock({ className = '', children }: { className?: string; children: ReactNode }) {
  const dock = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return undefined;
    const host = element.parentElement;
    const measure = () => measureDock(element);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (host) observer.observe(host);
    measure();
    return () => {
      observer.disconnect();
      leaveDock(host);
    };
  }, []);
  return (
    <div ref={dock} className={`chat-dock ${className}`.trimEnd()}>
      <div className="chat-ground" aria-hidden="true" />
      <div className="chat-fade" aria-hidden="true" />
      {children}
    </div>
  );
}
